// Node worker_threads entry used by the unit tests (bundled with esbuild by test/nodeSim.ts).
import './flag.js';
import { parentPort } from 'node:worker_threads';
import { handleMessage } from '../sim/workerCore.js';
parentPort.on('message', (msg) => { const r = handleMessage(msg); if (r) parentPort.postMessage(r); });
