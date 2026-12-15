// Field conditions for game-plan rules ("When" conditions about the battlefield), shared by the plain-English parser,
// the rule builder, rule labels and the battle AI (which reads them from the real Showdown Battle object at decision time).
//
//   {kind: 'weather', value: 'rain'|'sun'|'sand'|'snow', not?}
//   {kind: 'terrain', value: 'electric'|'grassy'|'psychic'|'misty', not?}
//   {kind: 'tailwind', side: 'ours'|'theirs', not?}
//   {kind: 'trick_room', not?}                         Trick Room active (not: not active)
//   {kind: 'trick_room_left', n}                       Trick Room active with at most n turns left (this turn included)
//   {kind: 'screen', screen: 'reflect'|'lightscreen'|'auroraveil'|'any', side, not?}
//   {kind: 'safeguard', side, not?}
// They combine with every other condition of the rule (all must hold).

export const FIELD_KINDS = ['weather', 'terrain', 'tailwind', 'trick_room', 'trick_room_left', 'screen', 'safeguard'];
export const isFieldCond = (w) => !!w && FIELD_KINDS.includes(w.kind);
export const WEATHERS = { rain: 'Rain', sun: 'Sun', sand: 'Sandstorm', snow: 'Snow' };
export const TERRAINS = { electric: 'Electric Terrain', grassy: 'Grassy Terrain', psychic: 'Psychic Terrain', misty: 'Misty Terrain' };
export const SCREENS = { reflect: 'Reflect', lightscreen: 'Light Screen', auroraveil: 'Aurora Veil', any: 'any screen' };
export const SIDES = { ours: 'our', theirs: 'the opponent’s' };
export const FIELD_KEYS = ['value', 'side', 'screen', 'n', 'not'];

const WEATHER_IDS = { raindance: 'rain', primordialsea: 'rain', sunnyday: 'sun', desolateland: 'sun', sandstorm: 'sand', snowscape: 'snow', snow: 'snow', hail: 'snow' };
const TERRAIN_IDS = { electricterrain: 'electric', grassyterrain: 'grassy', psychicterrain: 'psychic', mistyterrain: 'misty' };
const toID = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const emptySide = () => ({ tailwind: false, reflect: false, lightscreen: false, auroraveil: false, safeguard: false });
export const emptyField = () => ({ weather: null, terrain: null, trick_room: false, trick_room_left: 0, ours: emptySide(), theirs: emptySide() });

function sideState(side) {
  const c = (side && side.sideConditions) || {};
  return { tailwind: !!c.tailwind, reflect: !!c.reflect, lightscreen: !!c.lightscreen, auroraveil: !!c.auroraveil, safeguard: !!c.safeguard };
}

/** The field as seen by side `sideId` ('p1'|'p2'), read from a Showdown Battle (sim/battle.ts) at decision time. */
export function fieldFromBattle(battle, sideId) {
  const f = battle.field;
  const mine = battle.sides.find((s) => s.id === sideId) || battle.sides[0];
  const foe = mine.foe || battle.sides.find((s) => s !== mine);
  const tr = f.pseudoWeather && f.pseudoWeather.trickroom;
  return {
    weather: WEATHER_IDS[toID(f.weather)] || null,
    terrain: TERRAIN_IDS[toID(f.terrain)] || null,
    trick_room: !!tr,
    trick_room_left: tr ? (tr.duration || 0) : 0,
    ours: sideState(mine), theirs: sideState(foe),
  };
}

/** Fallback when no Battle object is reachable: the AI's protocol tracker (weather/terrain/Trick Room/side conditions). */
export function fieldFromTracker(t, mySide, foeSide) {
  const fs = emptyField();
  fs.weather = WEATHER_IDS[toID(t.weather)] || (/rain/i.test(t.weather || '') ? 'rain' : /sun/i.test(t.weather || '') ? 'sun' : /sand/i.test(t.weather || '') ? 'sand' : /snow|hail/i.test(t.weather || '') ? 'snow' : null);
  fs.terrain = TERRAIN_IDS[toID(t.terrain)] || null;
  fs.trick_room = !!t.trickRoom;
  fs.trick_room_left = t.trickRoom ? Math.max(1, 5 - (t.turn - (t.trickRoomSince || t.turn))) : 0;
  for (const [k, sid] of [['ours', mySide], ['theirs', foeSide]]) {
    const c = (t.sideConds && t.sideConds[sid]) || {};
    for (const name of Object.keys(c)) { const id = toID(name); if (id in fs[k]) fs[k][id] = true; }
  }
  return fs;
}

/** Does field condition w hold in field state fs? (Non-field kinds -> null.) */
export function fieldHolds(w, fs) {
  if (!isFieldCond(w)) return null;
  fs = fs || emptyField();
  const side = fs[w.side === 'theirs' ? 'theirs' : 'ours'];
  let ok;
  switch (w.kind) {
    case 'weather': ok = fs.weather === w.value; break;
    case 'terrain': ok = fs.terrain === w.value; break;
    case 'tailwind': ok = side.tailwind; break;
    case 'trick_room': ok = fs.trick_room; break;
    case 'trick_room_left': ok = fs.trick_room && fs.trick_room_left <= (w.n || 1); break;
    case 'screen': ok = w.screen === 'any' || !w.screen ? (side.reflect || side.lightscreen || side.auroraveil) : !!side[w.screen]; break;
    case 'safeguard': ok = side.safeguard; break;
    default: ok = true;
  }
  return w.not ? !ok : ok;
}

/** Rule-label text for a field condition. */
export function fieldText(w) {
  const neg = !!w.not;
  const sideWord = w.side === 'theirs' ? 'the opponent has' : 'we have';
  const sideNeg = w.side === 'theirs' ? "the opponent doesn't have" : "we don't have";
  switch (w.kind) {
    case 'weather': return `${neg ? 'when it isn’t' : 'in'} ${(WEATHERS[w.value] || w.value || '?').toLowerCase()}`;
    case 'terrain': return `${neg ? 'without' : 'on'} ${TERRAINS[w.value] || w.value || '?'}`;
    case 'tailwind': return `when ${neg ? sideNeg : sideWord} Tailwind`;
    case 'trick_room': return neg ? 'when Trick Room is not up' : 'under Trick Room';
    case 'trick_room_left': return `when Trick Room has ${w.n || 1} turn${(w.n || 1) === 1 ? '' : 's'} or fewer left`;
    case 'screen': return `when ${neg ? sideNeg : sideWord} ${w.screen === 'any' || !w.screen ? 'a screen' : SCREENS[w.screen]}`;
    case 'safeguard': return `when ${neg ? sideNeg : sideWord} Safeguard`;
    default: return w.kind;
  }
}

// ---------------------------------------------------------------- plain English
const THEY = String.raw`(?:they|the opponents?|opponents?|the foes?|foes?|the enemy|enemy|the other side)`;
const WE = String.raw`(?:we|i)`;
const SETV = String.raw`(?:set|sets|setting|set up|sets up|use|uses|used|have|has|get|gets|got|put up|puts up)`;
const THEIR = String.raw`(?:their|the opponent'?s|opponents'?|the foe'?s|foe'?s|enemy)`;
const SCREEN_RE = String.raw`(reflect|light screen|aurora veil|screens?|dual screens)`;
const screenId = (s) => (/^reflect/.test(s) ? 'reflect' : /^light/.test(s) ? 'lightscreen' : /^aurora/.test(s) ? 'auroraveil' : 'any');
const NUMW = { one: 1, two: 2, three: 3, four: 4, a: 1 };

const PATTERNS = [
  // Trick Room turns left / not active / active (order matters: the specific phrases first)
  [new RegExp(String.raw`\btrick room\s+(?:has|with)\s+(\d|one|two|three|four|a)\s+turns?\s+left\b`), (m) => ({ kind: 'trick_room_left', n: /^\d$/.test(m[1]) ? +m[1] : NUMW[m[1]] })],
  [/\b(?:(?:the )?(?:last|final) turn of trick room|when trick room is (?:about to end|ending))\b/, () => ({ kind: 'trick_room_left', n: 1 })],
  [/\b(?:outside(?: of)?|without|no)\s+trick room\b/, () => ({ kind: 'trick_room', not: true })],
  [/\b(?:when|if|once|after|while)\s+trick room\s+(?:is\s+)?(?:down|over|gone|not up|not active|ends|ended|wears off|runs out)\b/, () => ({ kind: 'trick_room', not: true })],
  [new RegExp(String.raw`\b(?:(?:under|in|during|inside|while(?: in)?)\s+trick room|trick room\s+is\s+(?:up|active|set|on)|(?:${THEY}|${WE})\s+${SETV}\s+(?:up\s+)?trick room|(?:if|when|once)\s+trick room)\b`), () => ({ kind: 'trick_room' })],
  // Tailwind: theirs first, then ours
  [new RegExp(String.raw`\b(?:${THEY}\s+${SETV}\s+(?:up\s+)?tailwind|${THEIR}\s+tailwind|tailwind\s+(?:is\s+)?(?:up\s+)?on\s+their\s+side)\b`), () => ({ kind: 'tailwind', side: 'theirs' })],
  [new RegExp(String.raw`\b(?:(?:our|my)\s+tailwind|${WE}\s+(?:set|have|has|get|got|set up)\s+(?:up\s+)?tailwind|(?:under|in|during|with|while(?: in)?)\s+tailwind|tailwind\s+is\s+(?:up|active))\b`), () => ({ kind: 'tailwind', side: 'ours' })],
  // weather
  [/\b(?:(?:in|under|during|while in)\s+(?:the\s+)?rain|(?:when|if|while|once)\s+it'?s\s+raining|(?:when|if|while|once)\s+(?:the\s+)?rain\s+is\s+(?:up|active|on|falling)|if\s+it\s+rains)\b/, () => ({ kind: 'weather', value: 'rain' })],
  [/\b(?:(?:in|under|during|while in)\s+(?:the\s+)?(?:harsh\s+)?(?:sun|sunlight)|(?:when|if|while|once)\s+it'?s\s+sunny|(?:when|if|while|once)\s+(?:the\s+)?sun\s+is\s+(?:up|active|out|on))\b/, () => ({ kind: 'weather', value: 'sun' })],
  [/\b(?:(?:in|under|during|while in)\s+(?:the\s+|a\s+)?sand(?:storm)?|(?:when|if|while|once)\s+(?:the\s+)?sand(?:storm)?\s+is\s+(?:up|active|on))\b/, () => ({ kind: 'weather', value: 'sand' })],
  [/\b(?:(?:in|under|during|while in)\s+(?:the\s+)?(?:snow|hail|snowstorm)|(?:when|if|while|once)\s+it'?s\s+snowing|(?:when|if|while|once)\s+(?:the\s+)?snow\s+is\s+(?:up|active|on))\b/, () => ({ kind: 'weather', value: 'snow' })],
  // terrain
  [new RegExp(String.raw`\b(?:(?:in|on|under|during|with|while in|while on)\s+(?:the\s+)?(electric|grassy|psychic|misty)\s+terrain|(?:when|if|once|while)\s+(?:the\s+)?(electric|grassy|psychic|misty)\s+terrain\s+is\s+(?:up|active|on)|(?:when|if|once)\s+(?:${THEY}|${WE})\s+${SETV}\s+(?:up\s+)?(electric|grassy|psychic|misty)\s+terrain)\b`), (m) => ({ kind: 'terrain', value: m[1] || m[2] || m[3] })],
  // screens / Safeguard: theirs first, then ours
  [new RegExp(String.raw`\b(?:${THEY}\s+${SETV}\s+(?:up\s+)?${SCREEN_RE}|${THEIR}\s+${SCREEN_RE})\b`), (m) => ({ kind: 'screen', screen: screenId(m[1] || m[2]), side: 'theirs' })],
  [new RegExp(String.raw`\b(?:(?:our|my)\s+${SCREEN_RE}|(?:behind|under)\s+(?:our\s+)?${SCREEN_RE}|${WE}\s+(?:have|set|set up|got|put up)\s+(?:up\s+)?${SCREEN_RE})\b`), (m) => ({ kind: 'screen', screen: screenId(m[1] || m[2] || m[3]), side: 'ours' })],
  [new RegExp(String.raw`\b(?:${THEY}\s+${SETV}\s+(?:up\s+)?safeguard|${THEIR}\s+safeguard)\b`), () => ({ kind: 'safeguard', side: 'theirs' })],
  [new RegExp(String.raw`\b(?:(?:our|my)\s+safeguard|(?:behind|under)\s+(?:our\s+)?safeguard|${WE}\s+(?:have|set|set up|got)\s+(?:up\s+)?safeguard)\b`), () => ({ kind: 'safeguard', side: 'ours' })],
];

/**
 * Find field conditions in a (lower-cased) clause. Returns {conds, text}: the matched phrases are blanked out in `text`
 * (same length, so positions stay valid) so "trick room" / "tailwind" / "reflect" aren't read as moves to use.
 */
export function extractField(clause) {
  let text = clause;
  const conds = [];
  for (const [re, mk] of PATTERNS) {
    const g = new RegExp(re.source, 'g');
    let m;
    while ((m = g.exec(text))) {
      const c = mk(m);
      if (!conds.some((x) => JSON.stringify(x) === JSON.stringify(c))) conds.push(c);
      text = text.slice(0, m.index) + ' '.repeat(m[0].length) + text.slice(m.index + m[0].length);
      g.lastIndex = m.index + m[0].length;
    }
  }
  return { conds, text };
}

/** Field conditions in a plan that suggest a playstyle (used by team auto-fill). */
export function planFieldNeeds(plan) {
  const need = new Set();
  for (const r of (plan && plan.rules) || []) {
    for (const w of r.when || []) {
      if (w.not) continue;
      if (w.kind === 'trick_room' || w.kind === 'trick_room_left') need.add('trickroom');
      if (w.kind === 'tailwind' && w.side !== 'theirs') need.add('tailwind');
      if (w.kind === 'weather') need.add('weather:' + w.value);
      if (w.kind === 'terrain') need.add('terrain:' + w.value);
      if (w.kind === 'screen' && w.side !== 'theirs') need.add('screens');
    }
    for (const m of r.moves || []) {
      const id = toID(m);
      if (id === 'trickroom') need.add('trickroom');
      if (id === 'tailwind') need.add('tailwind');
    }
  }
  const t = String((plan && plan.text) || '').toLowerCase();
  if (/trick room|\btr\b/.test(t)) need.add('trickroom');
  if (/tailwind/.test(t)) need.add('tailwind');
  if (/\brain\b/.test(t)) need.add('weather:rain');
  if (/\bsun\b|sunny/.test(t)) need.add('weather:sun');
  if (/\bsand/.test(t)) need.add('weather:sand');
  if (/\bsnow|\bhail/.test(t)) need.add('weather:snow');
  return need;
}
