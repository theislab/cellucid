/**
 * A gang member as a `node:worker_threads` thread (`node-gang.mjs`): it
 * answers each start it is posted with `runMember`, for the app's programs
 * and the toys.
 */
import { parentPort } from 'node:worker_threads';

import { deliverToMember, runMember } from '../../assets/js/numerics/engine/member.js';
import { programOf } from './program-of.mjs';
import { loadPrograms } from '../../assets/js/numerics/programs/index.js';
import { toWire } from '../../assets/js/utils/error-wire.js';
import { TOYS } from './toy-programs.mjs';

const programs = [...await loadPrograms(), ...TOYS];
const load = async id => programOf(programs, id);

parentPort.on('message', async ({ id, start, pass }) => {
  if (pass !== undefined) {
    deliverToMember(pass.run, pass.from, pass.message);
    return;
  }
  try {
    const result = await runMember(start, { load, post: (event, transfer = []) => parentPort.postMessage({ id, event }, transfer) });
    parentPort.postMessage({ id, result });
  } catch (error) {
    parentPort.postMessage({ id, error: toWire(error) });
  }
});
