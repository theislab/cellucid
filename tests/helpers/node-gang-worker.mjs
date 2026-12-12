/**
 * A gang member as a `node:worker_threads` thread (`node-gang.mjs`): it
 * answers each start it is posted with `runMember`, for the app's programs
 * and the toys.
 */
import { parentPort } from 'node:worker_threads';

import { deliverToMember, runMember } from '../../assets/js/numerics/engine/member.js';
import { programLoader } from './program-of.mjs';
import { toWire } from '../../assets/js/utils/error-wire.js';
import { TOYS } from './toy-programs.mjs';

const load = programLoader(TOYS);

parentPort.on('message', async ({ id, start, pass }) => {
  if (pass !== undefined) {
    deliverToMember(pass.run, pass.from, pass.message);
    // A piece of an input is copied (or passed on) by now: the thread that passes pieces on counts it landed.
    if (pass.message?.values !== undefined && (pass.message.feed !== undefined || pass.message.held !== undefined)) parentPort.postMessage({ landed: true });
    return;
  }
  try {
    const result = await runMember(start, { load, post: (event, transfer = []) => parentPort.postMessage({ id, event }, transfer) });
    parentPort.postMessage({ id, result });
  } catch (error) {
    parentPort.postMessage({ id, error: toWire(error) });
  }
});
