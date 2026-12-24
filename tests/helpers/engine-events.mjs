/**
 * What a test of the engine waits for instead of a length of time
 * (`numerics-engine-contract`, `kernel-run-contract`).
 *
 * A pause of a set length proves nothing about the state a test names: on a
 * fast machine the work it covered is long over, on a loaded one it has not
 * started, and the test then checks another order of events than its name
 * says. So each wait here ends on the event itself:
 *
 * - `promiseJobsRun()`: every promise continuation this thread has queued has
 *   run. Code that waits on nothing but this thread's promises (a sender
 *   waiting for credit, a stream's writer waiting for a free slot) has then
 *   done everything it can without a new event, so what it has not done by
 *   then it will not do: a test that checks an absence asserts after it.
 * - `stallingFill(source)`: a stream's fill that writes block 0 and then
 *   nothing, and the gang's own word that it waits for block 1.
 * - `closesSettled()`: no chain's close is under way. A closed chain's gang
 *   is held while its workers are ended and new ones start in their place,
 *   and meanwhile a price counts what is left of that start, less at each
 *   moment: prices compared with each other are taken with none under way.
 *
 * @module tests/helpers/engine-events
 */
import { getWorkerPool, poolStartWaitMs } from '../../assets/js/app/worker-pool/worker-pool.js';
import { fillStream } from '../../assets/js/numerics/engine/handoff.js';
import { onAbort } from '../../assets/js/utils/abort.js';
import { promiseWithResolvers } from '../../assets/js/utils/promise-resolvers.js';
import { until } from './until.mjs';

/**
 * Resolves once every promise continuation queued so far, and every one
 * those queue in turn, has run: it waits for the next turn of the event loop
 * (`setImmediate`), which comes only after them, however fast or slow the
 * machine. Work on other threads, timers and I/O are not waited for.
 *
 * @returns {Promise<void>}
 */
export function promiseJobsRun() {
  return new Promise(resolve => setImmediate(resolve));
}

/**
 * Resolves once no chain's close is under way: no pool, or no gang held
 * (`WorkerPool#startWaitMs`).
 *
 * @returns {Promise<void>}
 */
export async function closesSettled() {
  await until(() => poolStartWaitMs() === null || getWorkerPool().getStats().gangWorkers === 0, 'the last chain\'s workers started again');
}

/**
 * A fill of a stream that writes block 0 and then nothing until its signal
 * stops it.
 *
 * `named` resolves once the gang names block 1 (its release reaches the
 * target's `free`: member 0 says every block before 1 is free just before it
 * waits for block 1). Block 1 never comes, so from then on no member of the
 * gang can go on: the gang waits for a block, and only a stop ends it.
 * `stopped()` says whether the fill has settled on its signal.
 *
 * @param {import('../../assets/js/numerics/engine/handoff.js').BlockSource} source
 * @returns {{fill: (target: Object, signal: AbortSignal) => Promise<never>, named: Promise<void>, stopped: () => boolean}}
 */
export function stallingFill(source) {
  const named = /** @type {{promise: Promise<void>, resolve: () => void}} */ (promiseWithResolvers());
  let stopped = false;
  return {
    named: named.promise,
    stopped: () => stopped,
    async fill(target, signal) {
      // The gang's release and landings reach the target it was handed; block 0's writer is handed a copy whose wire
      // ends there, and hears the landings.
      const writer = { ...target, wire: { ...target.wire, blocks: 1 } };
      target.free = () => named.resolve();
      target.landed = upTo => writer.landed?.(upTo);
      await fillStream(writer, source, signal);
      return new Promise((resolve, reject) => {
        onAbort(signal, () => {
          stopped = true;
          reject(signal.reason);
        });
      });
    },
  };
}
