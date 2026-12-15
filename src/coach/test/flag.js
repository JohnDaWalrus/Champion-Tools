import { workerData } from 'node:worker_threads';
if (workerData && workerData.noFastpath) globalThis.__SIM_NO_FASTPATH = true;
