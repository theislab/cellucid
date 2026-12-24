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
 * with its answer; `pass` posts that worker a message, which it gives to
 * `deliverToMember` (an end whose worker is gone drops it). The page's
 * worker pool gives such ends (`app/worker-pool/worker-pool.js`
 * `holdGang`); so do threads in a test.
 *
 * **The arena is the gang's.** The members make it and hold it, kept for a
 * chain (`chain`) from one run to the next; this thread is never posted it.
 * On shared memory member 0 makes the one arena and posts it to each member
 * that does not hold it yet over a port made here (`holders`: the first
 * members hold it already); handed over, each member makes its own. Ending
 * the members' workers (`restart`, which the caller gives) is what stops a
 * run and what gives the arena back.
 *
 * - **What the run is fed** goes to member 0 on both transports. The caller
 *   gives one port an input that is not linked (`feeds`: the pieces arrive
 *   on its other end) and one an output (`drains`: member 0 posts the
 *   pieces to it as its receiver asks), and one an output stream the run
 *   spills (`spills`: member 0 posts each block's rows to it as the block is
 *   whole, while the run goes on).
 * - **A stream** the program reads is filled by whoever the caller hands its
 *   target to, beside the gang. The target's `deliver` (set here) passes each
 *   piece of a block to the member it is for (`to`: member 0 on shared
 *   memory; handed over, each member its own share, `share.js`), as a
 *   member's message for another is passed, its buffers transferred. Member
 *   0's release (`{ stream, at }`: every block before `at` is free) goes to
 *   the target's `free`; each member a block is delivered to says when its
 *   part of it is in its slot (`{ stream, landed }`), and once every one of
 *   them has, the block goes to the target's `landed`. Of a stream whose
 *   entries the run keeps (`../program.js` `keptOf`), member 0 says how many
 *   blocks it kept (`{ stream, kept }`), which goes to the target's `kept`.
 * - **Shared memory** (`transport: 'shared'`): the members meet in a control
 *   block made here (`control.js`).
 * - **Handed over** (`transport: 'handed'`): what one member posts for
 *   another (`member.js`) comes here as an event and is passed on to the
 *   other's end at once, its buffers transferred as they came.
 *
 * This thread reads nothing of what it passes on, copies nothing and keeps
 * nothing, so a message that comes once the run is over is dropped with its
 * buffers. Its senders cut what they send into pieces of at most
 * `handoff.js` `PASSED_PIECE_BYTES`: this thread counts each buffer it is
 * passed as its own memory until its collector runs. A stop, and a member that fails, end the gang's workers through
 * `restart`, which ends them and settles their runs.
 *
 * A run is one step of a chain (`layout.js` `chainLayout`); a run on its own
 * is a chain of one.
 *
 * @module numerics/engine/gang
 */

import { abortReason, onAbort } from '../../utils/abort.js';
import { ContractError, InternalError } from '../../utils/errors.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { callsKernels } from '../program.js';
import { makeControl } from './control.js';

let nextRun = 1;

/**
 * How far a run under way is.
 *
 * @typedef {Object} Progress
 * @property {string} phase - The phase called last
 * @property {{word: string, at: number, most: number, atMost: boolean, behind: number|null}|null} round - The round it
 *   is in now, `at` of `most` (`atMost`: it may stop sooner), one in the program's word, and the share of the rounds'
 *   work done when it began where the program says it (`../program.js` `Rounds`); null before the first and for a
 *   program that says none
 */

/**
 * The most the gang held at once of a stream: its members' shares together,
 * each member at a block at most `slots` before the newest any has reached
 * (a slot takes its next block once every member has passed the one it
 * held), so members that take turns at a stream's blocks are not counted as
 * if each held its most at the same moment.
 *
 * @param {number[][]} byMember - By member, the most it held as each block came (`member.js` `held.streams`); none for a
 *   block that is not read again, its entries kept (`../program.js` `keptOf`)
 * @param {number} slots - The stream's
 * @returns {number}
 */
function heldAtOnce(byMember, slots) {
  const blocks = byMember.reduce((most, each) => Math.max(most, each.length), 0);
  const mostOf = (each, from, to) => {
    let most = 0;
    for (let block = from; block < Math.min(to, each.length); block++) most = Math.max(most, each[block] ?? 0);
    return most;
  };
  let most = 0;
  // Slots for every block: each member holds more until the last one came.
  for (let newest = slots >= blocks ? blocks - 1 : 0; newest < blocks; newest++) {
    most = Math.max(most, byMember.reduce((sum, each) => sum + mostOf(each, Math.max(0, newest - slots), newest + 1), 0));
  }
  return most;
}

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
 * @param {(reason: unknown) => Promise<void>} run.restart - Ends the members' workers and settles their runs: how a run
 *   is stopped, and how its arena is given back
 * @param {boolean} [run.zero] - The arena holds an earlier run's bytes: the step's state, outputs and scratch are cleared first
 * @param {WebAssembly.Module|null} [run.module] - The kernels (their 64-bit build for a 64-bit memory), for a WebAssembly program
 * @param {{memory: boolean, wide: boolean}} [run.kind] - The arena the members make
 * @param {string} [run.chain] - The chain the members keep the arena for (none: a run that keeps nothing)
 * @param {number} [run.holders] - Shared memory: the first members that hold the chain's arena already (0: member 0 makes it)
 * @param {number} [run.step] - The run's step of its chain
 * @param {Record<string, MessagePort>} [run.feeds] - The port each input's pieces come from
 * @param {string[]} [run.links] - The inputs an earlier run of the chain left in the arena
 * @param {Record<string, MessagePort>} [run.drains] - The port each output's pieces go to
 * @param {string[]} [run.keep] - The earlier outputs (`step:name`) member 0 still hands out, and each member keeps its
 *   window of where they are held by rows: those the chain holds as their steps left them (`chain.js` `heldOutputsAt`)
 * @param {Record<string, MessagePort>} [run.spills] - By output stream: the port its rows go to as each block is whole
 *   (`member.js`), one for every output stream the run spills (its slots hold fewer blocks than it has)
 * @param {Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>} [run.streams] - The cut of each stream the program reads
 * @param {Record<string, {free?: (upTo: number) => void, landed?: (upTo: number) => void, kept?: (blocks: number) => void, deliver?: (message: Object, transfer: Transferable[]) => void}>} [run.targets] -
 *   By stream: what fills it hears of the gang (`free`, `landed`, `kept`) and how its pieces reach member 0 (`deliver`, set here)
 * @param {AbortSignal|null} [run.signal]
 * @param {((progress: Progress) => void)|null} [run.onProgress]
 * @returns {Promise<{summary: Record<string, number>, lengths: Record<string, number>, phaseMs: Record<string, number>, waitMs: Record<string, number>, exchanges: Record<string, {count: number, ms: number}>, held: {arena: number, scratch: number, streams: number, calls: number, feeds: number, rows: number}}>}
 *   Member 0's answer: `phaseMs` its time on each phase once a call's block was whole, `waitMs` its time waiting for
 *   each stream's blocks, `exchanges` each exchange of owned state it made (`<exchange>:<buffer>`) and its time on
 *   them; and `held`, what the gang's members held as they held it, summed: the arenas they made for this run, the
 *   scratch they made, the most they held at once of its streams' shares, the arrays each held for its calls, and the
 *   largest piece of an input one was fed, and the most each held by rows beside its arena (`member.js`): what a plan
 *   counts of them (`chain.js`)
 */
export async function runGang(program, {
  params, S, layout, ends, transport, restart, zero = false, module = null, kind = { memory: program.wasm, wide: false }, chain, holders = 0, step = 0,
  feeds = {}, links = [], drains = {}, keep = [], spills = {}, streams = {}, targets = {}, signal = null, onProgress = null,
}) {
  const members = ends.length;
  if (members < 1) throw Object.assign(new RangeError('A gang has at least one member.'), { code: 'gang-size' });
  if (transport !== 'shared' && transport !== 'handed') throw new ContractError('gang-transport', `A gang runs 'shared' or 'handed', not '${String(transport)}'.`);
  if (callsKernels(program) && !(module instanceof WebAssembly.Module)) throw new ContractError('program-needs-wasm', `Program '${program.id}' runs with the WebAssembly kernels' module.`);
  if (typeof restart !== 'function') throw new ContractError('gang-restart', 'A gang is stopped, and its arena given back, by ending its workers: it is handed how.');
  const shared = transport === 'shared';
  // A block of an output stream the run spills leaves its slot for the next: it goes somewhere, or the run is wrong.
  for (const [name, { source, held }] of Object.entries(layout.streams)) {
    if (source === 'output' && !held && spills[name] === undefined) throw new ContractError('gang-spill-port', `Program '${program.id}' spills its output stream '${name}' (its slots hold fewer blocks than it has), and is handed no port its blocks go to.`);
  }

  // Every member is told what the chain keeps: member 0 its outputs to hand out, each member its windows of outputs held by rows.
  const base = { run: nextRun++, program: program.id, params, S, layout, zero, members, transport, module, step, streams, memory: kind.memory, wide: kind.wide, chain, keep };
  const control = shared ? makeControl(program, S, members) : null;
  const { word = '', atMost = false } = program.rounds ?? {};
  const most = program.rounds?.most(S, params) ?? 0;
  /** Whether a member's message for another, or a stream's piece, is still passed on: until the run is over. */
  let passing = true;
  /** By stream: the last block each member it is delivered to said landed, and the last said to its target. */
  const landings = {};
  for (const [name, target] of Object.entries(targets)) {
    // A stream's piece reaches its member as a peer's message does; one that comes once the run is over goes nowhere.
    target.deliver = (message, transfer) => {
      if (passing) ends[/** @type {{to: number}} */ (message).to].pass({ run: base.run, from: -1, message }, transfer);
    };
    landings[name] = { by: new Array(shared ? 1 : members).fill(-1), said: -1 };
  }
  /** Member `member` says every block of `stream` up to `upTo` is in its slot: the target hears what every member holds. */
  const land = (stream, member, upTo) => {
    const landing = landings[stream];
    if (landing === undefined) return;
    landing.by[member] = Math.max(landing.by[member], upTo);
    const all = Math.min(...landing.by);
    if (all > landing.said) {
      landing.said = all;
      targets[stream].landed?.(all);
    }
  };
  const onEvent = (member, event) => {
    if (event?.to !== undefined) {
      if (passing) ends[event.to].pass({ run: base.run, from: member, message: event.message }, event.transfer);
    } else if (event?.progress !== undefined) {
      const { phase, round: at, behind } = event.progress;
      if (onProgress !== null) onProgress({ phase, round: at === null ? null : { word, at, most, atMost, behind } });
    } else if (event?.landed !== undefined) {
      land(event.stream, member, event.landed);
    } else if (event?.kept !== undefined) {
      targets[event.stream]?.kept?.(event.kept);
    } else if (event?.stream !== undefined) {
      targets[event.stream]?.free?.(event.at - 1);
    }
  };
  // Shared memory: a port from member 0 to each member that does not hold the chain's arena yet.
  const arenaPorts = Array.from({ length: members }, (_, member) => (shared && member > 0 && member >= holders ? new MessageChannel() : null));

  /** What ends the run early: a member's failure, or a stop. */
  const failure = /** @type {{promise: Promise<{error: unknown, answers?: undefined}>, resolve: (ended: {error: unknown}) => void}} */ (promiseWithResolvers());
  const runs = ends.map((end, member) => {
    /** @type {Record<string, any>} */
    const start = { ...base, member, ...(shared ? { control } : {}) };
    const transfer = [];
    if (member === 0) {
      const arenaTo = arenaPorts.filter(channel => channel !== null).map(channel => channel.port1);
      Object.assign(start, { feeds, links, drains, spills, arenaTo });
      transfer.push(...Object.values(feeds), ...Object.values(drains), ...Object.values(spills), ...arenaTo);
    } else if (arenaPorts[member] !== null) {
      start.arenaFrom = arenaPorts[member].port2;
      transfer.push(start.arenaFrom);
    }
    const answer = end.run(start, transfer, event => onEvent(member, event));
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
  // A member leaves its run early only when a unit failed in another, whose run then fails.
  if (outcome.answers.some(answer => answer.stopped === true)) throw new InternalError('gang-stopped-without-failure', `The gang of program '${program.id}' stopped though no member failed.`);
  // What the gang held, as its members held it: summed over them.
  const held = { arena: 0, scratch: 0, streams: 0, calls: 0, feeds: 0, rows: 0 };
  for (const answer of outcome.answers) {
    held.arena += answer.held.arena;
    held.scratch += answer.held.scratch;
    held.calls += answer.held.calls;
    held.feeds = Math.max(held.feeds, answer.held.feeds);
    held.rows += answer.held.rows;
  }
  for (const [name, { slots }] of Object.entries(layout.streams)) held.streams += heldAtOnce(outcome.answers.map(answer => answer.held.streams[name] ?? []), slots);
  return /** @type {any} */ ({ ...outcome.answers[0], held });
}
