/**
 * A worker of the page's pool that runs the toy programs as well as the
 * app's (`node-gang.mjs` `installToyPoolWorkers`): the kernel half of
 * `assets/js/app/worker-pool/pool-worker.js` (its start, a member's run, a
 * message passed on), with the toys among the programs it can run. It
 * answers no analysis task. Started with `?grantsBelow=<bytes>`, its engine
 * refuses any buffer or WebAssembly memory of that many bytes or more; with
 * `?clock=virtual`, its `performance.now()` stands still until a toy's step
 * moves it (`advanceClock` in `toy-programs.mjs`), so what it measures of a
 * run is what the toy's steps say, on any machine.
 */
/* eslint-env worker */

import { KERNEL_PASS, KERNEL_RUN } from '../../assets/js/app/worker-pool/task-types.js';
import { deliverToMember, runMember } from '../../assets/js/numerics/engine/member.js';
import { programOf } from './program-of.mjs';
import { loadPrograms } from '../../assets/js/numerics/programs/index.js';
import { toWire } from '../../assets/js/utils/error-wire.js';
import { TOYS } from './toy-programs.mjs';

if (new URL(import.meta.url).searchParams.get('clock') === 'virtual') {
  let now = 0;
  Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
  globalThis[Symbol.for('cellucid.test.advanceClock')] = ms => {
    now += ms;
  };
}

const programs = [...await loadPrograms(), ...TOYS];
const load = async id => programOf(programs, id);

const grantsBelow = Number(new URL(import.meta.url).searchParams.get('grantsBelow') ?? Infinity);
if (grantsBelow < Infinity) {
  const refusing = (Granted, bytesOf) => class extends Granted {
    constructor(...args) {
      if (bytesOf(...args) >= grantsBelow) throw new RangeError('Array buffer allocation failed');
      super(...args);
    }
  };
  globalThis.ArrayBuffer = refusing(ArrayBuffer, length => length);
  globalThis.SharedArrayBuffer = refusing(SharedArrayBuffer, length => length);
  WebAssembly.Memory = refusing(WebAssembly.Memory, descriptor => Number(descriptor.initial) * 65536);
}

self.onmessage = event => {
  const { type, payload, requestId } = event.data;
  if (type === 'INIT') {
    self.postMessage({ type: 'INIT_ACK', workerId: payload.id });
    return;
  }
  if (type === KERNEL_PASS) {
    deliverToMember(payload.run, payload.from, payload.message);
    return;
  }
  if (type === KERNEL_RUN) {
    runMember(payload, { load, post: (message, transfer = []) => self.postMessage({ requestId, event: message }, transfer) }).then(
      result => self.postMessage({ requestId, success: true, result }),
      error => self.postMessage({ requestId, success: false, error: toWire(error) })
    );
    return;
  }
  self.postMessage({ requestId, success: false, error: toWire(new Error(`This worker runs kernel programs only, not '${String(type)}'.`)) });
};
