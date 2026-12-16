/**
 * A gang member as a `node:worker_threads` thread (`node-gang.mjs`): it
 * answers each start it is posted with `runMember`, for the app's programs
 * and the toys, and takes what it is passed as `node-gang-passes.mjs` says.
 *
 * Started with `?stall=<ms>`, it stalls that long after it takes each piece
 * of an input, before it says so (`memberPasses`).
 */
import { parentPort } from 'node:worker_threads';

import { runMember } from '../../assets/js/numerics/engine/member.js';
import { memberPasses } from './node-gang-passes.mjs';
import { programLoader } from './program-of.mjs';
import { toWire } from '../../assets/js/utils/error-wire.js';
import { TOYS } from './toy-programs.mjs';

const load = programLoader(TOYS);
const passes = memberPasses({ stallMs: Number(new URL(import.meta.url).searchParams.get('stall') ?? 0) });

parentPort.on('message', async ({ id, start, pass }) => {
  if (pass !== undefined) {
    passes.deliver(pass);
    return;
  }
  try {
    const result = await runMember(start, { load, post: (event, transfer = []) => passes.post({ id, event }, transfer) });
    parentPort.postMessage({ id, result });
  } catch (error) {
    parentPort.postMessage({ id, error: toWire(error) });
  }
});
