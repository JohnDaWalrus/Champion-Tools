/// <reference lib="webworker" />
// Coach Web Worker: one Showdown instance per worker. Same message protocol as the desktop worker
// (ctx / dropctx / task) plus 'api' messages for the simulator API (see sim/workerCore.js).
import { handleMessage } from './sim/workerCore.js';

const ctx: any = self;
ctx.onmessage = (ev: MessageEvent) => {
  const msg = ev.data;
  if (msg && msg.__init) return; // shared-pool style init message (unused)
  const reply = handleMessage(msg);
  if (reply) ctx.postMessage(reply);
};
