/**
 * @fileoverview Starting and stopping a gang: the workers that run one
 * program together (`member.js`). This module posts each worker its start,
 * hears progress, stops the gang when asked, and answers the run's summary;
 * it takes part in no phase call.
 *
 * It knows no worker pool. It is handed one **end** a member:
 * `{ run(start, transfer, onEvent) -> Promise<result>, pass(message,
 * transfer) }`. `run` posts `start` to a worker that answers with
 * `runMember(start, …)`, delivers the events that member posts, and settles
 * with its answer; `pass` posts that worker a peer's message, which it gives
 * to `deliverToMember` (an end whose worker is gone drops it). The page's
 * worker pool gives such ends (`app/worker-pool/worker-pool.js`
 * `holdGang`); so do threads in a test.
 *
 * - **Shared memory** (`transport: 'shared'`): the caller made the arena
 *   (`layout.js`), filled the program's inputs in it, and reads the outputs
 *   from it when the run ends. A stop is stored in the control block; every
 *   member leaves at the same barrier and the run rejects once all have
 *   answered, so the arena is no member's when this returns or throws.
 * - **Handed over** (`transport: 'handed'`): members keep arenas of their
 *   own. The caller gives one port an input that is not linked (`feeds`: the
 *   pieces arrive on its other end) and one an output (`drains`: member 0
 *   posts the pieces to it as its receiver asks). What one member posts for
 *   another (`member.js`) comes here as an event and is passed on to the
 *   other's end at once, its buffers transferred as they came: this thread
 *   reads nothing of them, copies nothing and keeps nothing, so a message
 *   that comes once the run is over is dropped with its buffers. A stop, and
 *   a member that fails, end the gang's workers through `restart`, which the
 *   caller gives: it ends them and settles their runs.
 *
 * A run is one step of a chain (`layout.js` `chainLayout`); a run on its own
 * is a chain of one.
 *
 * @module numerics/engine/gang
 */

import { abortReason, onAbort } from '../../utils/abort.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { STOP_ASKED, makeControl, storeStop } from './control.js';

let nextRun = 1;

/**
 * Run `program` on a gang.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Object} run
 * @param {Object} run.params
 * @param {Readonly<Record<string, number>>} run.S - The run's shape (`shapeOf`)
 * @param {Readonly<import('./layout.js').Layout>} run.layout - Where the run's buffers lie (`layoutOf`, a step of `chainLayout`)
 * @param {Array<{run: (start: Object, transfer: Transferable[], onEvent: (event: Object) => void) => Promise<Object>,
 *   pass: (message: Object, transfer: Transferable[]) => void}>} run.ends - One a member, member 0 first
 * @param {'shared'|'handed'} run.transport
 * @param {boolean} [run.zero] - The arena holds an earlier run's bytes: the step's state, outputs and scratch are cleared first
 * @param {import('./layout.js').Arena|null} [run.arena] - Shared memory: the run's arena, inputs in place
 * @param {WebAssembly.Module|null} [run.module] - The kernels (their 64-bit build for a 64-bit memory), for a WebAssembly program
 * @param {{memory: boolean, wide: boolean}} [run.kind] - Handed over: the arena each member makes
 * @param {string} [run.chain] - Handed over: the chain the members keep their arenas for
 * @param {number} [run.step] - The run's step of its chain
 * @param {Record<string, MessagePort>|null} [run.feeds] - Handed over: the port each input's pieces come from
 * @param {string[]} [run.links] - Handed over: the inputs an earlier run of the chain left in member 0's arena
 * @param {Record<string, MessagePort>|null} [run.drains] - Handed over: the port each output's pieces go to
 * @param {string[]} [run.keep] - Handed over: the earlier outputs (`step:name`) member 0 still hands out
 * @param {((reason: unknown) => Promise<void>)|null} [run.restart] - Handed over: ends the members' workers and settles their runs
 * @param {AbortSignal|null} [run.signal]
 * @param {((progress: {phase: string, a: number[], calls: number}) => void)|null} [run.onProgress]
 * @returns {Promise<{summary: Record<string, number>, lengths: Record<string, number>, phaseMs: Record<string, number>}>}
 */
export async function runGang(program, {
  params, S, layout, ends, transport, zero = false, arena = null, module = null, kind = { memory: program.wasm, wide: false }, chain, step = 0,
  feeds = null, links = [], drains = null, keep = [], restart = null, signal = null, onProgress = null,
}) {
  const members = ends.length;
  if (members < 1) throw new RangeError('A gang has at least one member.');
  if (transport !== 'shared' && transport !== 'handed') throw new TypeError(`A gang runs 'shared' or 'handed', not '${String(transport)}'.`);
  if (program.wasm && !(module instanceof WebAssembly.Module)) throw new TypeError(`Program '${program.id}' runs with the WebAssembly kernels' module.`);
  const shared = transport === 'shared';
  if (shared && arena === null) throw new TypeError('A gang on shared memory is handed its arena.');
  if (!shared && typeof restart !== 'function') throw new TypeError('A gang on handed-over buffers is stopped by ending its workers: it is handed how.');

  const base = { run: nextRun++, program: program.id, params, S, layout, zero, members, transport, module, step };
  const onEvent = event => {
    if (event?.progress !== undefined && onProgress !== null) onProgress(event.progress);
  };

  if (shared) {
    const control = makeControl(program, S, members);
    const runs = ends.map((end, member) => end.run({ ...base, member, arena, control }, [], onEvent));
    const stopWaiting = onAbort(signal, () => storeStop(control, STOP_ASKED));
    const settled = await Promise.allSettled(runs);
    stopWaiting();
    for (const outcome of settled) if (outcome.status === 'rejected') throw outcome.reason;
    const answers = settled.map(outcome => /** @type {PromiseFulfilledResult<any>} */ (outcome).value);
    if (answers.some(answer => answer.stopped === true)) {
      if (signal?.aborted) throw abortReason(signal);
      throw new Error(`The gang of program '${program.id}' stopped though no stop was asked and no member failed.`);
    }
    return answers[0];
  }

  /** What ends the run early: a member's failure, or a stop. */
  const failure = /** @type {{promise: Promise<{error: unknown, answers?: undefined}>, resolve: (ended: {error: unknown}) => void}} */ (promiseWithResolvers());
  /** Whether a member's message for another is still passed on: until the run is over. */
  let passing = true;
  const runs = ends.map((end, member) => {
    /** @type {Record<string, any>} */
    const start = { ...base, member, memory: kind.memory, wide: kind.wide, chain };
    const transfer = [];
    if (member === 0) {
      Object.assign(start, { feeds: feeds ?? {}, links, drains: drains ?? {}, keep });
      transfer.push(...Object.values(start.feeds), ...Object.values(start.drains));
    }
    const answer = end.run(start, transfer, event => {
      if (event?.to === undefined) onEvent(event);
      else if (passing) ends[event.to].pass({ run: base.run, from: member, message: event.message }, event.transfer);
    });
    answer.catch(error => failure.resolve({ error }));
    return answer;
  });
  const stopWaiting = onAbort(signal, () => failure.resolve({ error: abortReason(signal) }));
  /** @type {{error?: unknown, answers?: Object[]}} */
  const outcome = await Promise.race([Promise.all(runs).then(answers => ({ answers }), () => failure.promise), failure.promise]);
  stopWaiting();
  passing = false;
  if (outcome.error !== undefined) {
    await restart(outcome.error);
    await Promise.allSettled(runs);
    throw outcome.error;
  }
  return /** @type {any} */ (outcome.answers[0]);
}
