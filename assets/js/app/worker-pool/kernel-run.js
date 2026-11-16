/**
 * @fileoverview Running kernel programs from the page: a **chain** of runs
 * (one program after another, each fed by what the caller hands it and by
 * what earlier steps made) on the workers of the page's pool, priced before
 * it starts.
 *
 * - **Transport.** A cross-origin isolated page shares memory with its
 *   workers: the chain's arena exists once, the reader worker fills inputs
 *   and reads outputs in place, and nothing is copied. Any other page (a
 *   notebook frame can never be isolated) runs the same programs on
 *   handed-over buffers: every worker of the gang holds an arena of its own.
 *   An input or an output crosses in pieces over a port between the reader
 *   worker and the gang's first member (`numerics/engine/handoff.js`); what
 *   the gang's members post each other the page passes on, worker to worker,
 *   each buffer transferred as it came (`numerics/engine/gang.js`). The page
 *   holds no array on either and reads none. The results are the same bytes.
 * - **A price** (`priceChain`) is made of the same plan a run follows
 *   (`numerics/engine/chain.js`): the workers (every worker of the pool, as
 *   many as each program takes, as the page's frames taught and as the
 *   memory allowance holds), the bytes held at the peak, and the time, from
 *   what each program's phases cost on this machine on that many workers
 *   (`kernelNs`: measured by earlier runs, a number of workers apart from
 *   another; on a number never run the time is an estimate from the numbers
 *   that were, and before any run from the rates the program states for
 *   the page's transport, and the price says so: `estimated`). Nothing is
 *   refused for its size: a price that names a `limit` says why the run may
 *   not finish here, and the run is still the person's to start.
 * - **A chain** (`openChain`) holds a gang of the pool's workers, its arena
 *   and the compiled kernels from its opening to its `close`, so the steps
 *   of one computation keep them warm; each `run(i, …)` is one step. Its
 *   memory is counted while it is open (the `'compute'` part of the working
 *   set, so every cache makes room), and while shared memory lives no
 *   measurement of the page's memory is taken (`holdMeasuredSamples`). The
 *   arena is laid out for the chain's peak and reused step after step, so
 *   no step waits for the collector to free the one before it.
 * - **After a chain** on shared memory its arena is kept for the next one
 *   that fits in it, as a holder of the `analysis` share (trimmed like any
 *   cache). On handed-over buffers the gang's workers are ended, which is
 *   what gives their arenas back.
 *
 * @module worker-pool/kernel-run
 */

import {
  holdMeasuredSamples, memoryAllowanceBytes, recordAllocationFailure, registerResidentHolder, setWorkingSet, workingSetBytes,
} from '../../data/memory-budget.js';
import { planChain } from '../../numerics/engine/chain.js';
import { runGang } from '../../numerics/engine/gang.js';
import { fillHandoff, readHandoff } from '../../numerics/engine/handoff.js';
import { inputLengthsOf } from '../../numerics/engine/inline.js';
import { makeArena } from '../../numerics/engine/layout.js';
import { unitsOf, workOf } from '../../numerics/program.js';
import { abortReason, cancelled, onAbort } from '../../utils/abort.js';
import { InternalError } from '../../utils/errors.js';
import { formatBytes } from '../../utils/format-units.js';
import { wideMemoryAvailable } from '../../utils/large-arrays.js';
import { measureOf, reportedCores } from '../../utils/machine.js';
import { webStorage } from '../../utils/web-storage.js';
import { numericsWasm, numericsWasm64 } from '../../../workers/scripts.js';
import { learnFromFrames, taughtGangWorkers, watchFrames } from './frame-watch.js';
import { getWorkerPool, poolWorkerCount } from './worker-pool.js';

/** The working-set part a chain's memory is counted under while it is open. */
export const COMPUTE_PART = 'compute';

/** The ledger label of the arena kept after a chain (`analysis` share). */
export const KEPT_ARENA_LABEL = 'the memory of the last computation';

/** Where the measured rates are kept across visits. */
export const KERNEL_NS_STORAGE_KEY = 'cellucid:kernel-ns:v1';

/**
 * How a chain's arrays cross threads here: `'shared'` on a cross-origin
 * isolated page, `'handed'` anywhere else.
 *
 * @param {typeof globalThis} [scope]
 * @returns {'shared'|'handed'}
 */
export function chainTransport(scope = globalThis) {
  return scope.crossOriginIsolated === true && typeof scope.SharedArrayBuffer === 'function' ? 'shared' : 'handed';
}

// ---------------------------------------------------------------------------
// What a phase costs on this machine
// ---------------------------------------------------------------------------

/**
 * Measured nanoseconds one count of a phase takes on a number of workers, by
 * `<program>.<phase>@<workers>`. A phase's time is kept apart for each number
 * of workers it ran on: how it changes with them (what of it is divided
 * among the workers and what is not) differs by phase, transport and
 * machine, so one count's time says another's only as an estimate.
 * @type {Record<string, number>}
 */
let measuredNs = {};
let ratesRecalled = false;

/** A measured rate's key, read: the phase it is of and the workers it ran on. */
const RATE_KEY = /^(.+)@([1-9]\d*)$/;

const machineKey = () => `${String(globalThis.navigator?.userAgent ?? '')}|${reportedCores() ?? 0}`;

/** The workers a phase of `step` runs on: the step's, as many as the phase has units at most. */
const phaseWorkers = (step, phase) => Math.min(step.members, Math.max(1, unitsOf(step.program, phase, step.S)));

/**
 * What runs measured of each phase on this machine, or null: nothing yet.
 * Kept in memory and, as a convenience across visits, in this browser's
 * storage under the browser and its cores.
 *
 * @returns {Record<string, number>|null} By `<program>.<phase>@<workers>`
 */
export function measuredKernelNs() {
  if (!ratesRecalled) {
    ratesRecalled = true;
    try {
      const saved = JSON.parse(webStorage('localStorage')?.getItem(KERNEL_NS_STORAGE_KEY) ?? 'null');
      if (saved?.machine === machineKey() && saved.rates !== null && typeof saved.rates === 'object') {
        for (const [key, ns] of Object.entries(saved.rates)) if (RATE_KEY.test(key) && typeof ns === 'number' && ns > 0) measuredNs[key] = ns;
      }
    } catch {
      // Kept as a convenience: without it the rates are measured again.
    }
  }
  return Object.keys(measuredNs).length === 0 ? null : measuredNs;
}

/** A run measured its phases on its workers: each earlier measurement on as many counts half as much as the one after it. */
function noteKernelNs(step, phaseMs) {
  measuredKernelNs();
  for (const { phase, count } of workOf(step.program, step.S, step.params)) {
    const ms = phaseMs[phase];
    if (!(count > 0) || !(ms > 0)) continue;
    const ns = (ms * 1e6) / count;
    const key = `${step.program.id}.${phase}@${phaseWorkers(step, phase)}`;
    measuredNs[key] = measuredNs[key] === undefined ? ns : (measuredNs[key] + ns) / 2;
  }
  try {
    webStorage('localStorage')?.setItem(KERNEL_NS_STORAGE_KEY, JSON.stringify({ machine: machineKey(), rates: measuredNs }));
  } catch {
    // As above.
  }
}

/** Forget the measured rates (tests). */
export function forgetKernelNs() {
  measuredNs = {};
  ratesRecalled = true;
}

/**
 * The measured rates by phase: `<program>.<phase>` to each `[workers, ns]`
 * it was measured on.
 *
 * @param {Record<string, number>|null} rates
 * @returns {Map<string, Array<[number, number]>>}
 */
function ratesByPhase(rates) {
  const byPhase = new Map();
  for (const [key, ns] of Object.entries(rates ?? {})) {
    const read = RATE_KEY.exec(key);
    if (read === null) continue;
    let measured = byPhase.get(read[1]);
    if (measured === undefined) byPhase.set(read[1], measured = []);
    measured.push([Number(read[2]), ns]);
  }
  return byPhase;
}

/**
 * The nanoseconds one count of a phase takes on `workers` workers, and
 * whether that is an estimate: measured on that many, it is the measurement.
 * On a number never run it is estimated from the numbers that were: from
 * two or more, a part every run has and a part divided among the workers,
 * fitted to them (least squares, neither part below 0); from one, that
 * measurement divided among the workers; from none, the rate the program
 * states for one worker, divided likewise. Null: no rate at all.
 *
 * @param {Array<[number, number]>|undefined} measured - Each `[workers, ns]` the phase was measured on
 * @param {number|undefined} stated - The program's own rate, of one worker
 * @param {number} workers
 * @returns {{ns: number, estimated: boolean}|null}
 */
function phaseNs(measured, stated, workers) {
  if (measured === undefined) return stated === undefined ? null : { ns: stated / workers, estimated: true };
  const own = measured.find(([ran]) => ran === workers);
  if (own !== undefined) return { ns: own[1], estimated: false };
  if (measured.length === 1) return { ns: (measured[0][1] * measured[0][0]) / workers, estimated: true };
  // ns = fixed + divided / workers, fitted over x = 1 / workers.
  let sumX = 0;
  let sumY = 0;
  for (const [ran, ns] of measured) {
    sumX += 1 / ran;
    sumY += ns;
  }
  const meanX = sumX / measured.length;
  const meanY = sumY / measured.length;
  let over = 0;
  let under = 0;
  let throughOver = 0;
  let throughUnder = 0;
  for (const [ran, ns] of measured) {
    over += (1 / ran - meanX) * (ns - meanY);
    under += (1 / ran - meanX) ** 2;
    throughOver += ns / ran;
    throughUnder += 1 / (ran * ran);
  }
  let divided = over / under;
  let fixed = meanY - divided * meanX;
  if (divided < 0) {
    // More workers took no less: nothing of it is divided.
    divided = 0;
    fixed = meanY;
  } else if (fixed < 0) {
    // All of it is divided.
    fixed = 0;
    divided = throughOver / throughUnder;
  }
  return { ns: fixed + divided / workers, estimated: true };
}

/**
 * The time of one step on its workers, and whether any of it is an estimate
 * (a phase not measured here on the workers it would run on): null when a
 * phase has no rate at all.
 *
 * @param {Object} step - A step of the plan
 * @param {Map<string, Array<[number, number]>>} measured - `ratesByPhase`
 * @param {'shared'|'handed'} transport - How the run's arrays would cross threads: a program states its rates for each
 */
function stepTime(step, measured, transport) {
  let ms = 0;
  let estimated = false;
  for (const { phase, count } of workOf(step.program, step.S, step.params)) {
    const rate = phaseNs(measured.get(`${step.program.id}.${phase}`), step.program.rates[transport][phase], phaseWorkers(step, phase));
    if (rate === null) return { ms: null, estimated: true };
    if (rate.estimated) estimated = true;
    ms += (count * rate.ns) / 1e6;
  }
  return { ms, estimated };
}

// ---------------------------------------------------------------------------
// The price
// ---------------------------------------------------------------------------

/** What of the allowance a chain may hold: what the rest of the working set leaves of it. */
function roomBytes(ownBytes) {
  return Math.max(0, memoryAllowanceBytes() - (workingSetBytes() - ownBytes));
}

/** The plan of `steps` on the most workers the pool, the frames and the room allow; with why it may not fit. */
function planFor(steps, ownBytes = 0) {
  const transport = chainTransport();
  const most = taughtGangWorkers(poolWorkerCount());
  const room = roomBytes(ownBytes);
  let plan = null;
  for (let workers = most; workers >= 1 && (plan === null || plan.heldBytes > room); workers--) {
    plan = planChain(steps, { transport, workers });
  }
  let limit = null;
  if (plan.wide && !wideMemoryAvailable()) {
    limit = {
      what: 'memory64',
      words: `This needs ${formatBytes(plan.arenaBytes)} in one WebAssembly memory. A 32-bit memory holds 4 GB, and this browser makes no 64-bit one.`,
    };
  } else if (plan.heldBytes > room) {
    limit = {
      what: 'memory',
      words: `This needs ${formatBytes(plan.heldBytes)} of memory on one worker, and this page may use ${formatBytes(room)} more.`,
    };
  }
  return { plan, transport, room, limit };
}

/**
 * @typedef {Object} ChainPrice
 * @property {number|null} ms - The chain's time; null when a program's phase has no rate yet
 * @property {number} peakBytes - What it holds at its peak, every worker's part counted
 * @property {number} workers
 * @property {'shared'|'handed'} transport
 * @property {32|64} memoryBits - The WebAssembly memory its kernels run in
 * @property {number} roomBytes - What this page may still use
 * @property {boolean} estimated - Whether a time rests on a rate not measured on this machine on the workers it would run on
 * @property {{what: 'memory64'|'memory', words: string}|null} limit - Why the run may not finish here
 * @property {Array<{ms: number|null, workers: number}>} steps
 */

/**
 * What a chain of steps costs here, before it starts.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @returns {ChainPrice}
 */
export function priceChain(steps) {
  return priceOf(planFor(steps));
}

function priceOf({ plan, transport, room, limit }) {
  const measured = ratesByPhase(measureOf('kernelNs', measuredKernelNs));
  const times = plan.steps.map(step => ({ ...stepTime(step, measured, transport), workers: step.members }));
  return {
    ms: times.some(({ ms }) => ms === null) ? null : times.reduce((sum, { ms }) => sum + ms, 0),
    peakBytes: plan.heldBytes,
    workers: plan.members,
    transport,
    memoryBits: /** @type {32|64} */ (plan.wide ? 64 : 32),
    roomBytes: room,
    estimated: times.some(({ estimated }) => estimated),
    limit,
    steps: times.map(({ ms, workers }) => ({ ms, workers })),
  };
}

// ---------------------------------------------------------------------------
// The kernels and the arena
// ---------------------------------------------------------------------------

/** The compiled kernels, by memory width, once each. @type {Map<boolean, Promise<WebAssembly.Module>>} */
const compiled = new Map();

/** The WebAssembly kernels, compiled: their 64-bit build for a 64-bit memory. */
function kernelsModule(wide) {
  let module = compiled.get(wide);
  if (module === undefined) {
    module = (async () => {
      const url = wide ? numericsWasm64() : numericsWasm();
      if (url.protocol === 'file:') {
        // Node (tests, measuring scripts): the module beside the sources.
        const { readFileSync } = globalThis.process.getBuiltinModule('node:fs');
        const { fileURLToPath } = globalThis.process.getBuiltinModule('node:url');
        return WebAssembly.compile(readFileSync(fileURLToPath(url)));
      }
      const response = await fetch(url);
      if (!response.ok) throw new Error(`The numeric kernels (${url.pathname}) could not be loaded: the server answered ${response.status}.`);
      return WebAssembly.compileStreaming(response);
    })();
    module.catch(() => compiled.delete(wide));
    compiled.set(wide, module);
  }
  return module;
}

/** The arena of the last chain on shared memory, kept for the next that fits. @type {{arena: import('../../numerics/engine/layout.js').Arena, bytes: number}|null} */
let kept = null;
/** Stops counting the kept arena (it is counted while it is kept). */
let stopCountingKept = () => {};

function keepArena(arena, bytes) {
  dropKeptArena();
  kept = { arena, bytes };
  stopCountingKept = registerResidentHolder('analysis', {
    label: KEPT_ARENA_LABEL,
    bytes: () => bytes,
    trim: budget => {
      if (bytes <= budget) return null;
      dropKeptArena();
      return KEPT_ARENA_LABEL;
    },
  });
}

/** The kept arena is kept no longer: a chain took it, or its memory is wanted. */
function dropKeptArena() {
  stopCountingKept();
  stopCountingKept = () => {};
  kept = null;
}

/** The arena of a chain on shared memory: the kept one when it fits, else a new one. */
function sharedArena(plan) {
  const reuse = kept !== null && kept.bytes >= plan.arenaBytes && (kept.arena.memory !== null) === plan.memory && kept.arena.wide === plan.wide;
  const before = kept;
  // Whether it is taken or too small: the kept arena is no longer kept.
  dropKeptArena();
  if (reuse) return { arena: before.arena, bytes: before.bytes, written: true };
  try {
    return { arena: makeArena(plan.arenaBytes, { shared: true, memory: plan.memory, wide: plan.wide }), bytes: plan.arenaBytes, written: false };
  } catch (refused) {
    if (refused instanceof RangeError) recordAllocationFailure(plan.arenaBytes);
    throw refused;
  }
}

// ---------------------------------------------------------------------------
// A chain
// ---------------------------------------------------------------------------

let nextChain = 1;

/**
 * A chain of runs, open (module overview).
 */
class Chain {
  /**
   * @param {Object} opened - What `openChain` made for the chain
   */
  constructor({ plan, transport, price, gang, home, module, releaseSamples, frames }) {
    this.id = `chain-${nextChain++}`;
    /** What the chain costs, as it was planned when it opened. @type {ChainPrice} */
    this.price = price;
    this._plan = plan;
    this._transport = transport;
    this._gang = gang;
    this._home = home;
    this._module = module;
    this._releaseSamples = releaseSamples;
    this._frames = frames;
    this._next = 0;
    this._state = 'open';
    this._running = false;
  }

  /**
   * Run step `i`: the next step, once the one before it ended.
   *
   * @param {number} i
   * @param {Object} [run]
   * @param {Record<string, (target: import('../../numerics/engine/handoff.js').ArrayHandoff, signal: AbortSignal|null) => Promise<unknown>>} [run.inputs] -
   *   By input the caller hands over (every input of the step that is not
   *   linked): a function that has the array the handoff names filled, and
   *   resolves once it is. On shared memory the handoff is the arena's
   *   region; elsewhere a port to send the pieces to. Its signal aborts
   *   when the run stops or fails: whoever fills stops then
   * @param {AbortSignal|null} [run.signal]
   * @param {((progress: {phase: string, a: number[], calls: number}) => void)|null} [run.onProgress]
   * @returns {Promise<{summary: Record<string, number>, outputs: Record<string, import('../../numerics/engine/handoff.js').ArrayHandoff>, made: {ms: number, workers: number, transport: 'shared'|'handed', memoryBits: 32|64}}>}
   *   Each output's handoff can be read until a later step that does not
   *   read the output starts, or the chain closes
   */
  async run(i, { inputs = {}, signal = null, onProgress = null } = {}) {
    if (this._state !== 'open') throw new InternalError(`The chain is ${this._state}: it runs no further step.`);
    if (this._running || i !== this._next) throw new InternalError(`A chain's steps run one after the other: step ${this._next} is next, not ${String(i)}.`);
    const step = this._plan.steps[i];
    const external = Object.values(step.specs).filter(spec => spec.role === 'input' && !Object.hasOwn(step.links, spec.name));
    for (const spec of external) {
      if (typeof inputs[spec.name] !== 'function') throw new TypeError(`Step ${i} (${step.program.id}) is handed its input '${spec.name}' by a function that fills it.`);
    }
    this._running = true;
    const startedAt = performance.now();
    const shared = this._transport === 'shared';
    const zero = shared ? this._home.written : i > 0;
    const common = {
      params: step.params, S: step.S, layout: step.layout, ends: this._gang.ends.slice(0, step.members), transport: this._transport,
      zero, module: step.program.wasm ? this._module : null, signal, onProgress, step: i,
    };
    try {
      let answer;
      /** @type {Record<string, import('../../numerics/engine/handoff.js').ArrayHandoff>} */
      const outputs = {};
      const handoffOf = spec => ({ type: spec.type, length: spec.length, row: spec.row });
      if (shared) {
        const { buffer } = this._home.arena;
        const regionOf = spec => ({ ...handoffOf(spec), shared: { buffer: /** @type {SharedArrayBuffer} */ (buffer), byteOffset: step.layout.at[spec.name] } });
        await Promise.all(external.map(spec => inputs[spec.name](regionOf(spec), signal)));
        this._home.written = true;
        this._frames.running(true);
        answer = await runGang(step.program, { ...common, arena: this._home.arena });
        for (const spec of Object.values(step.specs)) {
          if (spec.role === 'output') outputs[spec.name] = { ...regionOf(spec), length: answer.lengths[spec.name] };
        }
      } else {
        /** @type {Record<string, MessagePort>} */
        const feeds = {};
        /** @type {Record<string, MessagePort>} */
        const drains = {};
        const fills = [];
        // A fill that fails ends the run (the gang would wait for its input for ever), and a run that
        // ends early stops the fills (their receiver is gone).
        const stop = new AbortController();
        const unlink = onAbort(signal, () => stop.abort(abortReason(signal)));
        for (const spec of external) {
          const channel = new MessageChannel();
          feeds[spec.name] = channel.port2;
          fills.push((async () => inputs[spec.name]({ ...handoffOf(spec), port: channel.port1 }, stop.signal))().catch(error => {
            stop.abort(error);
            throw error;
          }));
        }
        for (const spec of Object.values(step.specs)) {
          if (spec.role !== 'output') continue;
          const channel = new MessageChannel();
          drains[spec.name] = channel.port2;
          outputs[spec.name] = { ...handoffOf(spec), port: channel.port1 };
        }
        this._home.written = true;
        this._frames.running(true);
        const ran = runGang(step.program, {
          ...common, signal: stop.signal, kind: { memory: this._plan.memory, wide: this._plan.wide }, chain: this.id,
          feeds, links: Object.keys(step.links), drains, keep: Object.values(step.links).map(link => `${link.step}:${link.output}`),
          // New workers hold nothing of the chain.
          restart: reason => {
            this._home.written = false;
            return this._gang.restart(reason);
          },
        });
        ran.catch(error => stop.abort(error));
        try {
          [answer] = await Promise.all([ran, ...fills]);
        } finally {
          unlink();
          await Promise.allSettled([ran, ...fills]);
        }
        for (const [name, handoff] of Object.entries(outputs)) handoff.length = answer.lengths[name];
      }
      this._frames.running(false);
      noteKernelNs(step, answer.phaseMs);
      this._next = i + 1;
      this._running = false;
      return {
        summary: answer.summary,
        outputs,
        made: { ms: performance.now() - startedAt, workers: step.members, transport: this._transport, memoryBits: /** @type {32|64} */ (this._plan.wide ? 64 : 32) },
      };
    } catch (error) {
      // What the step left in the arena is no step's input: the chain ends here.
      this._frames.running(false);
      this._running = false;
      this._state = 'broken';
      throw error;
    }
  }

  /**
   * Close the chain: its workers are the pool's again and its memory is no
   * longer counted. Closing twice is closing once.
   */
  async close() {
    if (this._state === 'closed') return;
    if (this._running) throw new InternalError('A chain is closed once its step under way has ended: stop it by its signal first.');
    this._state = 'closed';
    learnFromFrames(this._frames.stop(), this._plan.members, poolWorkerCount());
    try {
      if (this._transport === 'handed') {
        // Each worker holds its arena: ending the workers is what gives the memory back.
        if (this._home.written) await this._gang.restart(cancelled('released', 'The computation\'s workers were ended to free its memory.'));
      } else {
        keepArena(this._home.arena, this._home.bytes);
      }
    } finally {
      this._gang.release();
      this._releaseSamples();
      setWorkingSet(COMPUTE_PART, 0);
    }
  }
}

/**
 * Open a chain of steps: hold its workers, make its memory and count it.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps - Each `{ program, params,
 *   inputLengths, links }`: `inputLengths` the elements of each input the caller will hand over (an upper bound
 *   where the true count is not known yet), `links` the inputs an earlier step's output is read for in place
 * @returns {Promise<Chain>}
 */
export async function openChain(steps) {
  const planned = planFor(steps);
  const { plan, transport } = planned;
  if (planned.limit?.what === 'memory64') throw new RangeError(planned.limit.words);
  const pool = getWorkerPool();
  const gang = await pool.holdGang(plan.members);
  let releaseSamples = () => {};
  try {
    const module = plan.memory ? await kernelsModule(plan.wide) : null;
    let home;
    if (transport === 'shared') {
      releaseSamples = holdMeasuredSamples();
      home = sharedArena(plan);
    } else {
      home = { arena: null, bytes: plan.arenaBytes, written: false };
    }
    setWorkingSet(COMPUTE_PART, plan.heldBytes);
    return new Chain({ plan, transport, price: priceOf(planned), gang, home, module, releaseSamples, frames: watchFrames() });
  } catch (error) {
    releaseSamples();
    gang.release();
    throw error;
  }
}

/**
 * Run one program on arrays this thread holds, and answer its outputs as
 * arrays of this thread: a chain of one step, for a kernel whose inputs and
 * outputs are small enough to be the page's.
 *
 * @param {Readonly<import('../../numerics/program.js').Program>} program
 * @param {{params: Object, inputs: Record<string, ArrayBufferView>, signal?: AbortSignal|null, onProgress?: ((progress: {phase: string, a: number[], calls: number}) => void)|null}} run
 * @returns {Promise<{summary: Record<string, number>, outputs: Record<string, any>, made: Object}>}
 */
export async function runKernel(program, { params, inputs, signal = null, onProgress = null }) {
  const chain = await openChain([{ program, params, inputLengths: inputLengthsOf(inputs) }]);
  try {
    const fills = Object.fromEntries(Object.entries(inputs).map(([name, view]) => [name, (target, stop) => fillHandoff(target, /** @type {any} */ (view), stop)]));
    const { summary, outputs, made } = await chain.run(0, { inputs: fills, signal, onProgress });
    const arrays = {};
    await Promise.all(Object.entries(outputs).map(async ([name, handoff]) => {
      arrays[name] = await readHandoff(handoff, signal);
    }));
    return { summary, outputs: arrays, made };
  } finally {
    await chain.close();
  }
}
