// Live spectate: tiny framework-free Pokémon Showdown client (guest only — it never logs in or asks for a password).
// Connects to the public websocket, finds a user's battle rooms (/cmd userdetails) or public battles (/cmd roomlist),
// joins battle rooms as a spectator and hands their protocol lines to the caller ('room-lines').
// Works with the browser WebSocket; tests inject a mock constructor.

export const DEFAULT_SERVER = 'wss://sim3.psim.us/showdown/websocket';
export const CHAMPIONS_FORMATS = ['gen9championsvgc2026regmd', 'gen9championsvgc2026regmdbo3', 'gen9championsbssregmd', 'gen9championsvgc2026regmc', 'gen9championsbssregmc'];

export type LiveStatus = 'idle' | 'connecting' | 'connected' | 'closed' | 'error';

export interface BattleRef {
  roomId: string; formatId: string; url: string;
  p1?: string; p2?: string; minElo?: number; isPrivate?: boolean;
}

export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: any) => void) | null;
  onclose: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
  onmessage: ((ev: { data: any }) => void) | null;
}
export type WebSocketCtor = new (url: string) => WebSocketLike;

export interface LiveClientOptions {
  url?: string;
  WebSocketImpl?: WebSocketCtor;
  /** Reconnect automatically after an unexpected close (default true). */
  reconnect?: boolean;
  /** Backoff delays in ms for successive reconnect attempts (last one repeats). */
  backoffMs?: number[];
  /** Timeout for /cmd queries (default 8000 ms). */
  queryTimeoutMs?: number;
  /** Which battle formats count (default: id contains "champions"). */
  formatFilter?: (formatId: string) => boolean;
  /** Injectable timers (tests). */
  timers?: { setTimeout: (fn: () => void, ms: number) => any; clearTimeout: (h: any) => void; setInterval: (fn: () => void, ms: number) => any; clearInterval: (h: any) => void };
}

export interface LiveEvents {
  status: (s: { state: LiveStatus; message: string }) => void;
  'room-lines': (roomId: string, lines: string[]) => void;
  /** A room's |init| arrived (joined, or re-joined after a reconnect: the full log follows in room-lines). */
  'room-init': (roomId: string) => void;
  /** The room doesn't exist / was closed / is private and needs the full URL (|noinit| or |deinit|). */
  'room-gone': (roomId: string, reason: string) => void;
  /** |win| or |tie| seen in a room. */
  'room-ended': (roomId: string, result: { winner: string | null; tie: boolean }) => void;
  battles: (username: string, battles: BattleRef[]) => void;
  roomlist: (battles: BattleRef[], format: string | null) => void;
  /** Follow-next found a new battle for the followed players (Bo3 next game / rematch). Already joined when autoJoin. */
  'next-battle': (prevRoomId: string, next: BattleRef) => void;
  popup: (message: string) => void;
}

type Handler = (...args: any[]) => void;

const cleanName = (s: any) => (s === undefined || s === null ? s : String(s).replace(/^[^a-z0-9]+/i, '').trim());
const toID = (s: any) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ROOM_RE = /(battle-[a-z0-9]+-\d+(?:-[a-z0-9]+pw)?)/i;

/** Room id from a battle URL ("https://play.pokemonshowdown.com/battle-gen9...-123"), "battle-..." or "gen9...-123". */
export function normalizeRoomId(input: string): string | null {
  const s = String(input || '').trim();
  if (!s) return null;
  const m = ROOM_RE.exec(s);
  if (m) return m[1].toLowerCase();
  const bare = /^([a-z0-9]+-\d+(?:-[a-z0-9]+pw)?)$/i.exec(s);
  if (bare && /^gen\d/i.test(bare[1])) return `battle-${bare[1].toLowerCase()}`;
  return null;
}

/** "battle-gen9championsvgc2026regmd-123" -> "gen9championsvgc2026regmd". */
export function formatOfRoom(roomId: string): string {
  const m = /^battle-([a-z0-9]+)-\d+/.exec(String(roomId || ''));
  return m ? m[1] : '';
}

export function isChampionsFormat(formatId: string): boolean { return toID(formatId).includes('champions'); }

export function battleUrl(roomId: string): string { return `https://play.pokemonshowdown.com/${roomId}`; }

interface Pending { kind: string; key: string; resolve: (v: any) => void; reject: (e: Error) => void; timer: any }

export class LiveClient {
  readonly url: string;
  status: LiveStatus = 'idle';
  private ws: WebSocketLike | null = null;
  private WS: WebSocketCtor;
  private opts: Required<Omit<LiveClientOptions, 'url' | 'WebSocketImpl' | 'timers'>>;
  private t: NonNullable<LiveClientOptions['timers']>;
  private handlers = new Map<string, Set<Handler>>();
  private rooms = new Set<string>();
  private ended = new Set<string>();
  private pending: Pending[] = [];
  private wantOpen = false;
  private attempt = 0;
  private reconnectTimer: any = null;
  private pollTimer: any = null;
  private pollUser: string | null = null;
  private outbox: string[] = [];
  private follow = new Map<string, { players: string[]; autoJoin: boolean; tries: number; timer: any }>();
  private seenBattles = new Set<string>();
  private roomPlayers = new Map<string, string[]>();

  constructor(opts: LiveClientOptions = {}) {
    this.url = opts.url || DEFAULT_SERVER;
    const g: any = globalThis as any;
    this.WS = opts.WebSocketImpl || g.WebSocket;
    this.opts = {
      reconnect: opts.reconnect !== false,
      backoffMs: opts.backoffMs && opts.backoffMs.length ? opts.backoffMs : [1000, 2000, 5000, 10000, 30000],
      queryTimeoutMs: opts.queryTimeoutMs ?? 8000,
      formatFilter: opts.formatFilter || isChampionsFormat,
    };
    this.t = opts.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (h) => clearTimeout(h), setInterval: (f, ms) => setInterval(f, ms), clearInterval: (h) => clearInterval(h) };
  }

  on<K extends keyof LiveEvents>(event: K, fn: LiveEvents[K]): () => void {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn as Handler);
    return () => this.off(event, fn);
  }
  off<K extends keyof LiveEvents>(event: K, fn: LiveEvents[K]) { this.handlers.get(event)?.delete(fn as Handler); }
  private emit(event: keyof LiveEvents, ...args: any[]) {
    for (const h of [...(this.handlers.get(event) || [])]) { try { h(...args); } catch (e) { console.error('[live]', event, e); } }
  }
  private setStatus(state: LiveStatus, message: string) { this.status = state; this.emit('status', { state, message }); }

  /** Open the connection (no-op if already open/connecting). Rooms joined earlier are re-joined automatically. */
  connect() {
    this.wantOpen = true;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    if (!this.WS) { this.setStatus('error', 'This browser has no WebSocket support.'); return; }
    this.setStatus('connecting', this.attempt ? `Reconnecting to Pokémon Showdown (attempt ${this.attempt + 1})…` : 'Connecting to Pokémon Showdown…');
    let ws: WebSocketLike;
    try { ws = new this.WS(this.url); } catch (e: any) { this.setStatus('error', `Could not open a connection to Pokémon Showdown (${e?.message || e}).`); this.scheduleReconnect(); return; }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.setStatus('connected', 'Connected to Pokémon Showdown as a guest.');
      for (const r of this.rooms) this.rawSend(`|/join ${r}`);
      const q = this.outbox; this.outbox = [];
      for (const m of q) this.rawSend(m);
    };
    ws.onmessage = (ev) => { if (this.ws === ws) this.handleMessage(typeof ev.data === 'string' ? ev.data : String(ev.data)); };
    ws.onerror = () => { if (this.ws === ws) this.setStatus('error', 'Connection problem talking to Pokémon Showdown.'); };
    ws.onclose = (ev: any) => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const p of this.pending.splice(0)) { this.t.clearTimeout(p.timer); p.reject(new Error('Disconnected from Pokémon Showdown.')); }
      if (!this.wantOpen) { this.setStatus('closed', 'Disconnected.'); return; }
      this.setStatus('closed', `Connection closed${ev && ev.code ? ` (code ${ev.code})` : ''}; retrying…`);
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (!this.wantOpen || !this.opts.reconnect || this.reconnectTimer) return;
    const b = this.opts.backoffMs;
    const delay = b[Math.min(this.attempt, b.length - 1)];
    this.attempt++;
    this.reconnectTimer = this.t.setTimeout(() => { this.reconnectTimer = null; if (this.wantOpen) this.connect(); }, delay);
  }

  /** Close for good (stops reconnecting, polling and follow-next). */
  close() {
    this.wantOpen = false;
    this.stopPolling();
    for (const f of this.follow.values()) if (f.timer) this.t.clearTimeout(f.timer);
    this.follow.clear();
    if (this.reconnectTimer) { this.t.clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    const ws = this.ws; this.ws = null;
    for (const p of this.pending.splice(0)) { this.t.clearTimeout(p.timer); p.reject(new Error('Live connection closed.')); }
    if (ws) { try { ws.close(); } catch { /* ignore */ } }
    this.setStatus('closed', 'Disconnected.');
  }

  private rawSend(msg: string) { try { this.ws!.send(msg); } catch { /* will be retried on reconnect for joins */ } }
  private send(msg: string) {
    if (this.ws && this.ws.readyState === 1) this.rawSend(msg);
    else { this.outbox.push(msg); if (!this.ws) this.connect(); }
  }

  /** Rooms currently joined (or being joined). */
  joinedRooms(): string[] { return [...this.rooms]; }

  /** Join a battle as a spectator. Accepts a URL, "battle-..." id or bare "format-123". Returns the room id. */
  join(roomOrUrl: string): string {
    const id = normalizeRoomId(roomOrUrl);
    if (!id) throw new Error('That is not a Pokémon Showdown battle link (expected something like https://play.pokemonshowdown.com/battle-gen9championsvgc2026regmd-123456).');
    this.seenBattles.add(id);
    if (!this.rooms.has(id)) { this.rooms.add(id); this.ended.delete(id); this.send(`|/join ${id}`); }
    return id;
  }

  leave(roomOrUrl: string) {
    const id = normalizeRoomId(roomOrUrl) || roomOrUrl;
    if (!this.rooms.delete(id)) return;
    const f = this.follow.get(id); if (f?.timer) this.t.clearTimeout(f.timer); this.follow.delete(id);
    if (this.ws && this.ws.readyState === 1) this.rawSend(`|/leave ${id}`);
  }

  private query(kind: 'userdetails' | 'roomlist', arg: string, key: string, timeoutMs?: number): Promise<any> {
    return new Promise((resolve, reject) => {
      const p: Pending = { kind, key, resolve, reject, timer: null };
      p.timer = this.t.setTimeout(() => {
        this.pending = this.pending.filter((x) => x !== p);
        reject(new Error(kind === 'userdetails' ? 'Pokémon Showdown did not answer the user lookup in time.' : 'Pokémon Showdown did not answer the battle list request in time.'));
      }, timeoutMs ?? this.opts.queryTimeoutMs);
      this.pending.push(p);
      this.send(`|/cmd ${kind}${arg ? ' ' + arg : ''}`);
    });
  }

  /** Battle rooms the user is in right now (public ones only), filtered to Champions formats. Emits 'battles'. */
  async findBattles(username: string, opts: { timeoutMs?: number; allFormats?: boolean } = {}): Promise<BattleRef[]> {
    const uid = toID(username);
    if (!uid) throw new Error('Enter your Pokémon Showdown username.');
    const data = await this.query('userdetails', uid, uid, opts.timeoutMs);
    const out: BattleRef[] = [];
    const rooms = data && typeof data.rooms === 'object' && data.rooms ? data.rooms : {};
    for (const [rawKey, info] of Object.entries<any>(rooms)) {
      const roomId = rawKey.replace(/^[^a-z0-9]+/i, '').toLowerCase();
      if (!roomId.startsWith('battle-')) continue;
      const formatId = formatOfRoom(roomId);
      if (!opts.allFormats && !this.opts.formatFilter(formatId)) continue;
      const ref: BattleRef = { roomId, formatId, url: battleUrl(roomId) };
      if (info && typeof info === 'object') { if (info.p1) ref.p1 = cleanName(info.p1); if (info.p2) ref.p2 = cleanName(info.p2); if (info.isPrivate) ref.isPrivate = true; }
      out.push(ref);
    }
    out.sort((a, b) => (b.roomId > a.roomId ? 1 : -1)); // newest (highest number) first
    this.emit('battles', username, out);
    return out;
  }

  /** Public battles in progress, optionally for one format id (e.g. "gen9championsvgc2026regmd"). Emits 'roomlist'. */
  async roomlist(format: string | null = null, opts: { timeoutMs?: number; minElo?: number } = {}): Promise<BattleRef[]> {
    const f = format ? toID(format) : '';
    const data = await this.query('roomlist', f, f, opts.timeoutMs);
    const out: BattleRef[] = [];
    for (const [roomId, info] of Object.entries<any>((data && data.rooms) || {})) {
      const formatId = formatOfRoom(roomId);
      if (f ? formatId !== f : !this.opts.formatFilter(formatId)) continue;
      if (opts.minElo && !(info?.minElo >= opts.minElo)) continue;
      out.push({ roomId, formatId, url: battleUrl(roomId), p1: cleanName(info?.p1), p2: cleanName(info?.p2), minElo: info?.minElo });
    }
    this.emit('roomlist', out, format);
    return out;
  }

  /** Re-check the user's battles every intervalMs (default 15 s) while connected; results arrive as 'battles'. */
  startPolling(username: string, intervalMs = 15000) {
    this.stopPolling();
    this.pollUser = username;
    const tick = () => { if (this.status === 'connected' && this.pollUser) this.findBattles(this.pollUser).catch(() => { /* status already reported */ }); };
    tick();
    this.pollTimer = this.t.setInterval(tick, intervalMs);
  }
  stopPolling() { if (this.pollTimer) this.t.clearInterval(this.pollTimer); this.pollTimer = null; this.pollUser = null; }

  /**
   * Bo3 / rematch: when `roomId` ends, look for the players' next battle (a new Champions battle room in their
   * userdetails) every `intervalMs` for up to `maxTries`, emit 'next-battle' and (by default) join it.
   */
  followNext(roomId: string, opts: { players?: string[]; autoJoin?: boolean; intervalMs?: number; maxTries?: number } = {}) {
    const id = normalizeRoomId(roomId) || roomId;
    const players = (opts.players && opts.players.length ? opts.players : this.roomPlayers.get(id) || []).map(toID).filter(Boolean);
    const entry = { players, autoJoin: opts.autoJoin !== false, tries: 0, timer: null as any };
    this.follow.set(id, entry);
    const interval = opts.intervalMs ?? 5000; const maxTries = opts.maxTries ?? 36;
    const check = async () => {
      entry.timer = null;
      if (!this.follow.has(id)) return;
      entry.tries++;
      const names = entry.players.length ? entry.players : (this.roomPlayers.get(id) || []).map(toID);
      const fmt = formatOfRoom(id).replace(/bo3$/, '');
      for (const name of names) {
        try {
          const list = await this.findBattles(name);
          const next = list.find((b) => !this.seenBattles.has(b.roomId) && b.formatId.replace(/bo3$/, '') === fmt);
          if (next) {
            this.follow.delete(id);
            if (entry.autoJoin) this.join(next.roomId);
            this.emit('next-battle', id, next);
            return;
          }
        } catch { /* try again */ }
      }
      if (entry.tries < maxTries && this.follow.has(id)) entry.timer = this.t.setTimeout(check, interval);
      else this.follow.delete(id);
    };
    if (this.ended.has(id)) entry.timer = this.t.setTimeout(check, 0);
  }
  unfollow(roomId: string) { const f = this.follow.get(roomId); if (f?.timer) this.t.clearTimeout(f.timer); this.follow.delete(roomId); }

  // ------------------------------------------------------------------ incoming
  /** Exposed for tests: process one websocket frame. */
  handleMessage(data: string) {
    let roomId = '';
    let lines = String(data).replace(/\r\n/g, '\n').split('\n');
    if (lines[0] && lines[0].startsWith('>')) { roomId = lines[0].slice(1).trim(); lines = lines.slice(1); }
    if (roomId && roomId !== 'lobby' && roomId.startsWith('battle-')) { this.handleRoom(roomId, lines); return; }
    for (const ln of lines) this.handleGlobal(ln);
  }

  private handleGlobal(ln: string) {
    if (!ln.startsWith('|')) return;
    const p = ln.split('|');
    const cmd = p[1];
    if (cmd === 'challstr') return; // we stay a guest: never /trn, never ask for a password
    if (cmd === 'queryresponse') {
      const kind = p[2]; const json = p.slice(3).join('|');
      let data: any = null;
      try { data = JSON.parse(json); } catch { data = null; }
      let idx = -1;
      if (kind === 'userdetails' && data && data.userid) idx = this.pending.findIndex((x) => x.kind === kind && x.key === toID(data.userid));
      if (idx < 0) idx = this.pending.findIndex((x) => x.kind === kind);
      if (idx < 0) return;
      const [pend] = this.pending.splice(idx, 1);
      this.t.clearTimeout(pend.timer);
      pend.resolve(data);
      return;
    }
    if (cmd === 'popup') {
      const msg = p.slice(2).join('|').replace(/\|\|/g, '\n');
      this.emit('popup', msg);
      return;
    }
  }

  private handleRoom(roomId: string, lines: string[]) {
    const out: string[] = [];
    for (const ln of lines) {
      const p = ln.split('|');
      const cmd = p[1];
      if (cmd === 'init') { this.rooms.add(roomId); this.emit('room-init', roomId); }
      if (cmd === 'noinit' || cmd === 'deinit') {
        this.rooms.delete(roomId);
        const reason = cmd === 'deinit' ? 'The battle room was closed.'
          : p[2] === 'nonexistent' ? 'That battle does not exist (it may have ended a while ago, or it is private — paste the full link including the password part).'
            : p[2] === 'joinfailed' ? (p.slice(3).join('|') || 'Could not join that battle (it may be private).')
              : (p.slice(3).join('|') || 'Could not join that battle.');
        this.emit('room-gone', roomId, reason);
        continue;
      }
      if (cmd === 'player' && (p[2] === 'p1' || p[2] === 'p2') && p[3]) {
        const cur = this.roomPlayers.get(roomId) || [];
        cur[p[2] === 'p1' ? 0 : 1] = p[3];
        this.roomPlayers.set(roomId, cur);
      }
      out.push(ln);
      if ((cmd === 'win' || cmd === 'tie') && !this.ended.has(roomId)) {
        this.ended.add(roomId);
        const result = { winner: cmd === 'win' ? (p[2] || null) : null, tie: cmd === 'tie' };
        // deliver lines so far before announcing the end
        if (out.length) { this.emit('room-lines', roomId, out.splice(0)); }
        this.emit('room-ended', roomId, result);
        const f = this.follow.get(roomId);
        if (f && !f.timer) { this.follow.delete(roomId); this.followNext(roomId, { players: f.players, autoJoin: f.autoJoin }); }
      }
    }
    if (out.length) this.emit('room-lines', roomId, out);
  }
}
