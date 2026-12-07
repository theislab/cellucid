/**
 * @fileoverview Running kernel programs from the page: a **chain** of runs
 * (one program after another, each fed by what the caller hands it and by
 * what earlier steps made) on the workers of the page's pool, priced before
 * it starts.
 *
 * - **Transport.** A cross-origin isolated page shares memory with its
 *   workers: the gang's members work in one arena. Any other page (a
 *   notebook frame can never be isolated) runs the same programs on
 *   handed-over buffers: every worker of the gang holds an arena of its own,
 *   and what the gang's members post each other the page passes on, worker
 *   to worker, each buffer transferred as it came (`numerics/engine/gang.js`).
 *   On both an input or an output crosses in pieces over a port between the
 *   reader worker and the gang's first member, and a stream's blocks come in
 *   pieces, which the page passes to that member (`numerics/engine/handoff.js`).
 *   The page holds no array on either and reads none. The results are the
 *   same bytes.
 * - **The arena is the gang's** (`numerics/engine/member.js`): its members
 *   make it and hold it, and no other thread is ever posted it, so ending
 *   them gives it back at once and whole. A buffer the page or the reader
 *   worker had been posted would live on until that thread's collector came
 *   to it, which on an idle page is minutes away, while no ledger counted it
 *   (measured: 40_decisions_compute.md).
 * - **A price** (`priceChain`) is made of the same plan a run follows
 *   (`numerics/engine/chain.js`): the workers (every worker of the pool, as
 *   many as each program takes, as the page's frames taught and as the
 *   memory allowance holds; for a share of the cells, no more than the plan
 *   of every cell takes, so a share never holds more than a larger share,
 *   unless every cell fits the room on no number of workers: `planFor`),
 *   the bytes held at the peak, and the time of
 *   each program's phases on this machine on that many workers, by the
 *   calls and the count its work states (`kernelRuns`: priced from the
 *   runs this machine measured, a number of workers apart from another,
 *   placed by what the program and the engine state a run, a call and a
 *   count cost, and never less for a larger shape; on a number never run the time is an
 *   estimate from the numbers that were, and before any run as stated for
 *   the page's transport, and the price says so: `estimated`). Nothing is
 *   refused for its size: a price that names a `limit` says why the run may
 *   not finish here, and the run is still the person's to start.
 * - **A chain** (`openChain`) holds a gang of the pool's workers, its arena
 *   and the compiled kernels from its opening to its `close`, so the steps
 *   of one computation keep them warm; each `run(i, …)` is one step. Its
 *   memory is counted while it is open (the `'compute'` part of the working
 *   set, so every cache makes room), and while shared memory lives no
 *   measurement of the page's memory is taken (`holdMeasuredSamples`). The
 *   arena is laid out for the chain's peak and reused step after step.
 * - **After a chain** whose steps ran, its gang's workers are ended, on both
 *   transports: that gives the arena back, and the chain's memory is counted
 *   until they are ended and no longer. A computation's memory therefore
 *   lives exactly as long as its chain, and what the memory model counts is
 *   what the page and its workers hold.
 * - **A stream** (a step's input read in blocks while it runs: the matrix
 *   of a pass) is filled beside the gang through its target
 *   (`StreamTarget`): the filler posts each block in pieces, which this
 *   thread passes to the member each is for as it passes a member's
 *   message, holding nothing: on shared memory the gang's first member, which
 *   copies it into the one arena; handed over, each member its own share of
 *   the block, the entries its units read (`numerics/engine/share.js`). The
 *   gang is the one any step has, and the
 *   reader decodes the blocks on every decode worker it runs: the two
 *   together may ask for more threads than the machine has cores, which
 *   costs less than either waiting for the other (measured:
 *   40_decisions_compute.md).
 * - **A stream held resident.** A stream a step reads on more than one
 *   traversal is read once where its copies fit: the plan gives its slots
 *   a whole traversal (`numerics/program.js` `isResident`), the reader fills
 *   the first traversal only and the later ones read those slots again. The
 *   plan takes it only when the chain, all of it counted (once on shared
 *   memory; handed over, every member's shares, `numerics/engine/chain.js`
 *   `streamBytes`), still fits the room the memory model leaves the run at
 *   the same workers; otherwise the run reads the matrix on every
 *   traversal. The price says which (its `residentBytes`, and each step's
 *   `reads`); no byte of a result changes. On shared memory its slots are
 *   the arena's, given back with it; handed over, each member gives its
 *   shares back when the step ends. Either way it is counted while the
 *   chain is open: what was read of the matrix lives as long as the run.
 * - **An output stream held or spilled.** A step may write an output stream
 *   (`numerics/program.js` `isOutputStream`: Palantir's waypoint × cell
 *   distances) that later steps read as a stream. The plan holds it in the
 *   arena, for every step that reads it to read in place, where the chain,
 *   all of it counted, still fits the room on the same workers; otherwise it
 *   is spilled: each block, as it is written, goes to whoever the caller
 *   hands it to (the reader worker, which keeps it as scratch of the run in
 *   the computed store), and each later step that reads it is filled from
 *   there, traversal after traversal. It never lowers the workers to hold
 *   one. The same bytes come out either way; the price says which
 *   (`outputStreams`, `spilledBytes`) and counts what a spill costs: the
 *   store's writing beside the step that writes it, its reading beside each
 *   traversal of a step that reads it (`spillNs`).
 *
 * @module worker-pool/kernel-run
 */

import {
  holdMeasuredSamples, memoryAllowanceBytes, recordAllocationFailure, setWorkingSet, workingSetBytes,
} from '../../data/memory-budget.js';
import { heldOutputsAt, planChain } from '../../numerics/engine/chain.js';
import { SharesMade } from '../../numerics/engine/share.js';
import { runGang } from '../../numerics/engine/gang.js';
import { fillHandoff, fillStream, holdSender, readHandoff, streamWireOf } from '../../numerics/engine/handoff.js';
import { inputLengthsOf, splitInputs } from '../../numerics/engine/inline.js';
import { ARENA_REFUSED } from '../../numerics/engine/layout.js';
import { BY_GENES } from '../../numerics/pass/cuts.js';
import { exchangesOf, isOutputStream, isResident, outputPartOf, rateOn, streamHeadOf, unitsOf, workAtMost, workOf, workWithinOf } from '../../numerics/program.js';
import { abortReason, cancelled, isCancellation, onAbort } from '../../utils/abort.js';
import { InternalError } from '../../utils/errors.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { formatBytes } from '../../utils/format-units.js';
import { wideMemoryAvailable } from '../../utils/large-arrays.js';
import { measureOf, reportedCores } from '../../utils/machine.js';
import { webStorage } from '../../utils/web-storage.js';
import { numericsWasm, numericsWasm64 } from '../../../workers/scripts.js';
import { learnFromFrames, taughtGangWorkers, watchFrames } from './frame-watch.js';
import { getWorkerPool, poolStartWaitMs, poolWorkerCount } from './worker-pool.js';

/** The working-set part a chain's memory is counted under while it is open, until its workers are ended. */
export const COMPUTE_PART = 'compute';

/**
 * Where the runs measured of each phase are kept across visits. Its version
 * moves with what a run of a phase keeps and what its calls and counts are:
 * what was kept as another is not read.
 */
export const KERNEL_RUNS_STORAGE_KEY = 'cellucid:kernel-runs:v1';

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
 * What a phase costs beside its count before this machine measured it, in
 * nanoseconds, by transport: `run`, once in a run that calls it (its code
 * made ready on the gang's workers, which every chain starts anew, and its
 * first call's way through it); `call`, each call, and `member` more for
 * each member of the gang past the first (the gang's barrier at the call's
 * end; on handed-over buffers what each member is handed for it and posts
 * back); `partial`, each number of the call's partials (every unit's
 * partial values), merged on one thread after it. Stated from the phases
 * of Pancreas's runs, whose counts are small beside their calls, on gangs
 * of 2, 4 and 8 members (developer doc 40, the price).
 */
export const STATED_PHASE_NS = Object.freeze({
  shared: Object.freeze({ run: 450_000, call: 8_000, member: 10_500, partial: 4 }),
  handed: Object.freeze({ run: 1_050_000, call: 5_000, member: 65_000, partial: 6 }),
});

/** How many of a phase's latest runs on one number of workers are kept to price it by. */
const RUNS_KEPT = 16;

/**
 * What runs measured of each phase on this machine, by
 * `<program>.<phase>@<workers>` (an exchange of owned state by
 * `<program>.<exchange>:<buffer>@<workers>`): the latest runs, each
 * `[calls, count, ms]`: the calls and the count the run's work states, and
 * the time the phase took (an exchange: the times it was made, those times
 * its buffer's bytes, and the time). A phase's runs are kept apart for each
 * number of workers it ran on: how its time changes with them (what of it
 * is divided among the workers and what is not) differs by phase,
 * transport and machine, so one number's time says another's only as an
 * estimate.
 * @type {Record<string, Array<[number, number, number]>>}
 */
let measuredRuns = {};
let runsRecalled = false;

/** A measured run's key, read: the phase it is of and the workers it ran on. */
const RUN_KEY = /^(.+)@([1-9]\d*)$/;

const machineKey = () => `${String(globalThis.navigator?.userAgent ?? '')}|${reportedCores() ?? 0}`;

/** The workers a phase of `step` runs on: the step's, as many as the phase has units at most. */
const phaseWorkers = (step, phase) => Math.min(step.members, Math.max(1, unitsOf(step.program, phase, step.S)));

const finiteNotNegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isRun = run => Array.isArray(run) && run.length === 3 && run.every(finiteNotNegative);

/**
 * What runs measured of each phase on this machine, or null: nothing yet.
 * Kept in memory and, as a convenience across visits, in this browser's
 * storage under the browser and its cores.
 *
 * @returns {Record<string, Array<[number, number, number]>>|null} By `<program>.<phase>@<workers>`, each run
 *   `[calls, count, ms]`
 */
export function measuredKernelRuns() {
  if (!runsRecalled) {
    runsRecalled = true;
    try {
      const saved = JSON.parse(webStorage('localStorage')?.getItem(KERNEL_RUNS_STORAGE_KEY) ?? 'null');
      if (saved?.machine === machineKey() && saved.runs !== null && typeof saved.runs === 'object') {
        for (const [key, runs] of Object.entries(saved.runs)) {
          if (RUN_KEY.test(key) && Array.isArray(runs) && runs.length > 0 && runs.every(isRun)) measuredRuns[key] = runs.slice(-RUNS_KEPT);
        }
      }
    } catch {
      // Kept as a convenience: without it the runs are measured again.
    }
  }
  return Object.keys(measuredRuns).length === 0 ? null : measuredRuns;
}

/**
 * One run of a phase measured on the workers of `key`: kept among the
 * latest. A run that made no call and counted nothing says nothing of it.
 *
 * @param {string} key
 * @param {number} calls
 * @param {number} count
 * @param {number} ms
 */
function noteRun(key, calls, count, ms) {
  if (!(calls + count > 0) || !finiteNotNegative(ms)) return;
  const runs = (measuredRuns[key] ??= []);
  runs.push([calls, count, ms]);
  if (runs.length > RUNS_KEPT) runs.shift();
}

/**
 * What a phase of `step` states it costs, in nanoseconds, a run of `calls`
 * calls and `count` counts on `workers` workers: the engine's part a run
 * (where it calls it at all), and a call's for the step's gang and the
 * phase's partials (`STATED_PHASE_NS`: its units' partial values, every
 * call), the program's own part a run of the phase (`warmup`: its code
 * coming up to speed), and the program's rate of one worker a count as
 * one of the workers running it (`rateOn`), divided among the workers. Work
 * done inside another phase's calls is its count alone (`calls` 0).
 *
 * @typedef {(calls: number, count: number, workers: number) => number} StatedNs
 * @param {import('../../numerics/program.js').StatedRate} rate - The program's own rate of the phase, of one worker
 * @param {'shared'|'handed'} transport
 * @param {import('../../numerics/engine/chain.js').StepPlan} step
 * @param {string} phase
 * @returns {StatedNs}
 */
function statedPhase(rate, transport, step, phase) {
  const { partial } = STATED_PHASE_NS[transport];
  const run = STATED_PHASE_NS[transport].run + (step.program.warmup[phase] ?? 0);
  const callNs = statedCallNs(transport, step.members) + unitsOf(step.program, phase, step.S) * step.program.phases[phase].partial * partial;
  return (calls, count, workers) => (calls > 0 ? run : 0) + calls * callNs + (count * rateOn(rate, workers)) / workers;
}

/**
 * The engine's part of a call on a gang of `members` workers, in
 * nanoseconds, before its partials (`STATED_PHASE_NS`).
 *
 * @param {'shared'|'handed'} transport
 * @param {number} members
 * @returns {number}
 */
const statedCallNs = (transport, members) => STATED_PHASE_NS[transport].call + (members - 1) * STATED_PHASE_NS[transport].member;

/**
 * How a phase whose program states no rate for it scales between its runs:
 * by its count alone, as measured.
 *
 * @type {StatedNs}
 */
const countAlone = (calls, count) => count;

/**
 * What one byte of an owned buffer costs a gather of it on handed-over
 * buffers before this machine measured one, in nanoseconds, for a first
 * member that receives the whole buffer: every other member's parts come to
 * it through the page, and it writes them into its arena
 * (`engine/member.js` `Mesh`). Developer doc 40 has the measurement.
 */
const HANDED_EXCHANGE_NS = 0.16;

/**
 * What an exchange of owned state states it costs, in nanoseconds, made
 * `times` times moving `bytes` bytes in all on `members` workers: a call's
 * part each time, and `HANDED_EXCHANGE_NS` a byte the first member receives
 * (`(members - 1) / members` of the buffer: the other members' parts, which
 * it writes into its arena).
 *
 * @param {'shared'|'handed'} transport
 * @returns {StatedNs}
 */
const statedExchange = transport => (times, bytes, members) => times * statedCallNs(transport, members) + (bytes * HANDED_EXCHANGE_NS * (members - 1)) / members;

/**
 * The time of a run of `calls` calls and `count` counts priced from the
 * runs measured on one number of workers, in milliseconds: each measured
 * shape at the median of its times, the shapes in the order of what `stated`
 * says they cost, each no less than one stated cheaper (a running maximum,
 * so a larger shape never takes less); a shape between two measured ones
 * at its stated time times their ratios of time to stated time, interpolated
 * geometrically by its stated time, and one below or above them all at the
 * nearest one's ratio. A shape the page ran is priced at what it took; the
 * time follows the stated time wherever the measured times do, so a share
 * never costs more than a larger share; and a small run's parts that do not
 * grow with its count price small runs, a large run's rate a count large
 * ones, never a small run's time read as a rate a count.
 *
 * @param {ReadonlyArray<[number, number, number]>} runs - Each `[calls, count, ms]`
 * @param {number} calls
 * @param {number} count
 * @param {number} workers
 * @param {StatedNs} stated
 * @returns {number}
 */
function shapedMs(runs, calls, count, workers, stated) {
  /** By stated time, the times measured of the shapes stated so (shapes stated alike are one point). @type {Map<number, number[]>} */
  const byStated = new Map();
  for (const [each, counted, ms] of runs) {
    const at = stated(each, counted, workers);
    let times = byStated.get(at);
    if (times === undefined) byStated.set(at, times = []);
    times.push(ms);
  }
  const at = [...byStated.keys()].sort((left, right) => left - right);
  const ms = [];
  for (const point of at) ms.push(Math.max(ms.at(-1) ?? 0, medianOf(byStated.get(point))));
  const size = stated(calls, count, workers);
  const ratio = i => (at[i] > 0 ? ms[i] / at[i] : 0);
  if (size <= at[0]) return at[0] > 0 ? ratio(0) * size : ms[0];
  const last = at.length - 1;
  if (size >= at[last]) return ratio(last) * size;
  const above = at.findIndex(point => point >= size);
  const below = above - 1;
  if (at[above] === size) return ms[above];
  const [low, high] = [ratio(below), ratio(above)];
  // A ratio of 0 (a time under the clock's step) has no logarithm: the times themselves, a line between them.
  if (!(low > 0) || !(high > 0)) return ms[below] + ((ms[above] - ms[below]) * (size - at[below])) / (at[above] - at[below]);
  return size * low * (high / low) ** (Math.log(size / at[below]) / Math.log(at[above] / at[below]));
}

/** The median of some numbers (at least one): a measured time that one slow or quick run does not move. */
export function medianOf(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/**
 * A run measured its phases on its workers (`phaseMs`), and its exchanges
 * of owned state (`exchanges`), each kept by the workers it ran on with the
 * calls and the count of the work it did (`summary`: of a program whose
 * steps the data decide, the work it states of that run; of any other, the
 * work it states) (an exchange: the times it was made, and those times its
 * buffer's bytes). A time under the clock's step
 * reads 0 (a worker of a page that shares no memory ticks in tenths of a
 * millisecond), and is kept as measured: the phase took less than the clock
 * can tell. A phase that does the work of another inside its calls
 * (`workWithinOf`) is kept at its own time: what it took less that work as
 * the other phase's runs price it on its workers (as a price adds it,
 * `stepTime`), so each phase's runs are its own whichever way a run goes;
 * where that work took the whole time or more, its own is 0.
 *
 * @param {import('../../numerics/engine/chain.js').StepPlan} step
 * @param {{phaseMs: Record<string, number>, exchanges?: Record<string, {count: number, ms: number}>, summary?: Record<string, number>}} measured
 * @param {'shared'|'handed'} transport
 */
function noteKernelRuns(step, { phaseMs, exchanges = {}, summary }, transport) {
  measuredKernelRuns();
  const within = workWithinOf(step.program, step.S, step.params, summary);
  const hosts = new Set(within.map(({ by }) => by));
  const own = workOf(step.program, step.S, step.params, summary);
  const noteOwn = ({ phase, count, calls }, ms) => noteRun(`${step.program.id}.${phase}@${phaseWorkers(step, phase)}`, calls, count, ms);
  // The phases that host no other's work first: a phase done inside another's calls is then taken at what this run
  // measured of it, where it ran as a phase of its own.
  for (const entry of own) if (!hosts.has(entry.phase)) noteOwn(entry, phaseMs[entry.phase]);
  const measured = runsByPhase(measuredKernelRuns());
  for (const entry of own) {
    if (!hosts.has(entry.phase)) continue;
    let ms = phaseMs[entry.phase];
    for (const { phase, count, by } of within) {
      if (by !== entry.phase || count === 0) continue;
      const rate = step.program.rates[transport][phase];
      // A phase with no rate at all leaves the time it is in unsplit: none is kept for that phase.
      ms = rate === undefined ? NaN : ms - priceOfRuns(measured.get(`${step.program.id}.${phase}`), 0, count, phaseWorkers(step, by), statedPhase(rate, transport, step, phase), paceOf(rate)).ms;
    }
    noteOwn(entry, Math.max(0, ms));
  }
  for (const [name, { count, ms }] of Object.entries(exchanges)) {
    const bytes = step.specs[name.slice(name.indexOf(':') + 1)]?.bytes ?? 0;
    if (count > 0 && bytes > 0) noteRun(`${step.program.id}.${name}@${step.members}`, count, count * bytes, ms);
  }
  try {
    webStorage('localStorage')?.setItem(KERNEL_RUNS_STORAGE_KEY, JSON.stringify({ machine: machineKey(), runs: measuredRuns }));
  } catch {
    // As above.
  }
}

/**
 * Forget the measured runs (tests); with `recall`, read the runs this
 * browser kept again at the next price, as a new visit does.
 *
 * @param {{recall?: boolean}} [options]
 */
export function forgetKernelRuns({ recall = false } = {}) {
  measuredRuns = {};
  measuredEntryNs = { cells: null, genes: null };
  measuredIntakeNs = null;
  measuredSpillNs = { write: null, read: null };
  runsRecalled = !recall;
}

/**
 * What the thread that fills a stream from a file spent on an entry (its
 * filter, its canonical form, its copy into a block), in nanoseconds, by
 * how the pass reads (`cells`, `genes`: by genes the decode workers cut
 * each gene's run of the pass rows, so the thread does less an entry): an
 * average over the passes this page made, half the weight on the newest;
 * null until one was. Kept in memory: each visit measures it again.
 * @type {{cells: number|null, genes: number|null}}
 */
let measuredEntryNs = { cells: null, genes: null };

/**
 * A stream's fill read `entries` in `readerMs`, reading as `orientation`
 * says: what an entry costs the reader, as `passEntryNs` reads it (0 where
 * it took less than the reader's clock can tell, `noteKernelRuns`); nothing
 * of a fill that read nothing (`readerMs` null: blocks this thread held).
 */
function notePassEntryNs({ entries, readerMs }, orientation) {
  if (!(entries > 0) || readerMs === null || !(readerMs >= 0) || !Number.isFinite(readerMs)) return;
  const ns = (readerMs * 1e6) / entries;
  const before = measuredEntryNs[orientation];
  measuredEntryNs[orientation] = before === null ? ns : (before + ns) / 2;
}

/**
 * The nanoseconds the reader spends on an entry of a pass that reads as
 * `orientation` says, as plans read it (`utils/machine.js` `passEntryNs`):
 * measured by this page's passes, or null before its first.
 *
 * @param {'cells'|'genes'} orientation
 * @returns {number|null}
 */
export function passEntryNs(orientation) {
  return measureOf('passEntryNs', () => measuredEntryNs[orientation]);
}

/**
 * What the thread that fills a stream from a file spent on a byte it took
 * in (handing a chunk to a decode worker and taking it back, placing it,
 * converting it, posting the block), in nanoseconds a decoded byte,
 * whichever way the pass reads: an average over the passes this page made,
 * half the weight on the newest; null until one was. Kept in memory: each
 * visit measures it again.
 * @type {number|null}
 */
let measuredIntakeNs = null;

/**
 * A stream's fill took in `decodedBytes` in `intakeMs` of the reader's own
 * time (`reader/matrix-pass.js` `streamMatrix`): what a byte costs the
 * reader, as `passIntakeNs` reads it; nothing of a fill that took in
 * nothing or did not count it (`intakeMs` null: blocks this thread held).
 */
function notePassIntakeNs({ decodedBytes, intakeMs }) {
  if (!(decodedBytes > 0) || intakeMs === null || intakeMs === undefined || !(intakeMs >= 0) || !Number.isFinite(intakeMs)) return;
  const ns = (intakeMs * 1e6) / decodedBytes;
  measuredIntakeNs = measuredIntakeNs === null ? ns : (measuredIntakeNs + ns) / 2;
}

/**
 * The nanoseconds the reader spends on a decoded byte a pass takes in, as
 * plans read it (`utils/machine.js` `passIntakeNs`): measured by this page's
 * passes, or null before its first.
 *
 * @returns {number|null}
 */
export function passIntakeNs() {
  return measureOf('passIntakeNs', () => measuredIntakeNs);
}

/**
 * The measured runs by phase: `<program>.<phase>` to each `[workers, runs]`
 * it was measured on.
 *
 * @param {Record<string, Array<[number, number, number]>>|null} runs
 * @returns {Map<string, Array<[number, ReadonlyArray<[number, number, number]>]>>}
 */
function runsByPhase(runs) {
  const byPhase = new Map();
  for (const [key, kept] of Object.entries(runs ?? {})) {
    const read = RUN_KEY.exec(key);
    if (read === null || kept.length === 0) continue;
    let measured = byPhase.get(read[1]);
    if (measured === undefined) byPhase.set(read[1], measured = []);
    measured.push([Number(read[2]), kept]);
  }
  return byPhase;
}

/** One worker's pace the same on any number of workers: a phase with no rate of its own, an exchange. */
const evenPace = () => 1;

/** One worker's pace on a number of workers as phase rate `rate` states it (`rateOn`); even where it states none. */
const paceOf = rate => (rate === undefined ? evenPace : workers => rateOn(rate, workers));

/**
 * A time on `workers` workers, a number never run, from the times of the
 * same run priced on the numbers that were (`measured`, each `[workers,
 * ms]`): from two or more, a part every run has and a part divided among
 * the workers, fitted to them (least squares, neither part below 0); from
 * one, that time divided among the workers. Each worker's pace on a number
 * of workers is the phase's stated rate there (`rateOn`): a phase whose
 * workers slow each other is fitted at the pace of one alone, and its time
 * on `workers` slowed as they slow it.
 *
 * @param {Array<[number, number]>} measured
 * @param {number} workers
 * @param {(workers: number) => number} paceOn - One worker's nanoseconds a count on that many (`rateOn`)
 * @returns {number}
 */
function acrossWorkers(measured, workers, paceOn) {
  const alone = paceOn(1);
  return (paceOn(workers) / alone) * dividedAcross(measured.map(([ran, ms]) => [ran, (ms * alone) / paceOn(ran)]), workers);
}

/**
 * `acrossWorkers` at one pace on any number of workers: from one time, it
 * divided among the workers; from two or more, a fixed and a divided part
 * fitted to them.
 *
 * @param {Array<[number, number]>} measured
 * @param {number} workers
 * @returns {number}
 */
function dividedAcross(measured, workers) {
  if (measured.length === 1) return (measured[0][1] * measured[0][0]) / workers;
  // ms = fixed + divided / workers, fitted over x = 1 / workers.
  let sumX = 0;
  let sumY = 0;
  for (const [ran, ms] of measured) {
    sumX += 1 / ran;
    sumY += ms;
  }
  const meanX = sumX / measured.length;
  const meanY = sumY / measured.length;
  let over = 0;
  let under = 0;
  let throughOver = 0;
  let throughUnder = 0;
  for (const [ran, ms] of measured) {
    over += (1 / ran - meanX) * (ms - meanY);
    under += (1 / ran - meanX) * (1 / ran - meanX);
    throughOver += ms / ran;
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
  return fixed + divided / workers;
}

/**
 * The time of a run of a phase (or an exchange) of `calls` calls and
 * `count` counts on `workers` workers, in milliseconds, and whether that is
 * an estimate: from its runs measured on that many workers, placed between
 * them by its stated time (`shapedMs`). On a number never run it is estimated from
 * the numbers that were, each pricing the run on its own workers
 * (`acrossWorkers`); from none, as stated.
 *
 * @param {Array<[number, ReadonlyArray<[number, number, number]>]>|undefined} measured - Each `[workers, runs]`
 * @param {number} calls
 * @param {number} count
 * @param {number} workers
 * @param {StatedNs} stated
 * @param {(workers: number) => number} [paceOn] - One worker's pace on a number of workers (`acrossWorkers`)
 * @returns {{ms: number, estimated: boolean}}
 */
function priceOfRuns(measured, calls, count, workers, stated, paceOn = evenPace) {
  if (measured === undefined) return { ms: stated(calls, count, workers) / 1e6, estimated: true };
  const own = measured.find(([ran]) => ran === workers);
  if (own !== undefined) return { ms: shapedMs(own[1], calls, count, workers, stated), estimated: false };
  return { ms: acrossWorkers(measured.map(([ran, runs]) => [ran, shapedMs(runs, calls, count, ran, stated)]), workers, paceOn), estimated: true };
}

/**
 * What one byte of a spilled output stream costs before this page measured
 * one, in nanoseconds: the store's writing it (`write`: into the
 * origin-private file system, through a synchronous access handle) and
 * reading it back for a stream (`read`: into blocks, posted on to the
 * gang), from a profile on disk (developer doc 40 has the measurement).
 */
const STATED_SPILL_NS = Object.freeze({ write: 0.8, read: 0.5 });

/**
 * Measured nanoseconds a byte of a spill took the store, by `write` and
 * `read`: an average over this page's spills, half the weight on the
 * newest; null until one was. Kept in memory: each visit measures again.
 * @type {{write: number|null, read: number|null}}
 */
let measuredSpillNs = { write: null, read: null };

/**
 * A spill's writing or reading took `ms` for `bytes`: what a byte costs, as
 * `spillNs` reads it (nothing of one that moved no byte or did not time it).
 *
 * @param {'write'|'read'} way
 * @param {number} bytes
 * @param {number|null|undefined} ms
 */
function noteSpillNs(way, bytes, ms) {
  if (!(bytes > 0) || ms === null || ms === undefined || !(ms >= 0) || !Number.isFinite(ms)) return;
  const ns = (ms * 1e6) / bytes;
  measuredSpillNs[way] = measuredSpillNs[way] === null ? ns : (measuredSpillNs[way] + ns) / 2;
}

/**
 * What a byte of a spilled output stream costs the store to write or to
 * read back, as plans read it: measured by this page's spills, or stated
 * (`STATED_SPILL_NS`) before its first, and whether that is an estimate.
 *
 * @param {'write'|'read'} way
 * @returns {{ns: number, estimated: boolean}}
 */
function spillNs(way) {
  const measured = measuredSpillNs[way];
  return measured === null ? { ns: STATED_SPILL_NS[way], estimated: true } : { ns: measured, estimated: false };
}

/** The bytes of every row of stream `name` of a planned step (an output stream, or one that reads one). */
function rowsBytesOf(step, name) {
  const { rows, row } = step.streams[name].integers;
  const head = streamHeadOf(step.specs, name);
  const part = Object.values(step.specs).find(spec => spec.stream === name && spec.name !== head);
  return rows * row * part.Type.BYTES_PER_ELEMENT;
}

/**
 * The streams of a step its plan holds resident and names again: read once,
 * where they would be read on every traversal (`isResident`, on more than
 * one traversal).
 *
 * @param {import('../../numerics/engine/chain.js').StepPlan} step
 * @returns {string[]}
 */
function heldStreams(step) {
  return filledStreamsOf(step).filter(name => isResident(step.streams[name], step.streamSlots[name]) && step.program.streams[name].traversals(step.S, step.params) > 1);
}

/** The streams of a planned step that whoever fills them fills: not an output stream, nor one it reads in place. */
const filledStreamsOf = step => Object.keys(step.streams).filter(name => step.layout.streams[name].source === 'filled');

/**
 * The traversals of each stream of a step that read it from whoever fills
 * it: every one, or the first of a stream its slots hold whole.
 *
 * @param {import('../../numerics/engine/chain.js').StepPlan} step
 * @returns {Record<string, {traversals: number, fewest: number, reads: number, fewestReads: number}>} `fewest`,
 *   `fewestReads`: as many where a later traversal depends on what the earlier found and is not made
 */
function streamReadsOf(step) {
  return Object.fromEntries(Object.keys(step.streams).filter(name => step.layout.streams[name].source !== 'output').map(name => {
    const { traversals: most, fewest: least } = step.program.streams[name];
    const traversals = most(step.S, step.params);
    const fewest = Math.min(traversals, least(step.S, step.params));
    // Read in place, every block is in the arena already: no traversal reads it from anyone.
    if (step.layout.streams[name].source === 'linked') return [name, { traversals, fewest, reads: 0, fewestReads: 0 }];
    const resident = isResident(step.streams[name], step.streamSlots[name]);
    return [name, { traversals, fewest, reads: resident ? Math.min(1, traversals) : traversals, fewestReads: resident ? Math.min(1, fewest) : fewest }];
  }));
}

/**
 * The time of one step on its workers, and whether any of it is an estimate
 * (a phase not measured here on the workers it would run on): null when a
 * phase has no rate at all.
 *
 * A step that reads a stream overlaps its kernels with the reader: each
 * traversal takes the longer of its share of the phases that read the
 * stream and the reader's time for it (what the step's request says of
 * its stream, `readMs`), and the phases that read no stream add their
 * own, as do its exchanges of owned state. A traversal of a stream the
 * step holds resident reads nothing: its kernels' share alone. A phase is
 * priced from its runs measured, by its calls and its count
 * (`priceOfRuns`), each call's barrier among them, so a block costs nothing
 * beside its call. The work of a phase done inside another's calls
 * (`workWithinOf`) is that phase's count on the other's workers, part of
 * the other's time.
 *
 * @param {Object} step - A step of the plan
 * @param {import('../../numerics/engine/chain.js').StepRequest & {streams?: Record<string, {readMs?: (traversal: number) => number}>}} request -
 *   What the step was asked as
 * @param {Map<string, Array<[number, ReadonlyArray<[number, number, number]>]>>} measured - `runsByPhase`
 * @param {'shared'|'handed'} transport - How the run's arrays would cross threads: a program states its rates for each
 * @returns {{ms: number|null, estimated: boolean, traversals: number, reads: number, fewestReads: number}} `traversals`: of
 *   its streams, together, at most; `reads`: those that read a stream from whoever fills it; `fewestReads`: as many,
 *   where a later traversal depends on what the earlier found and is not made
 */
function stepTime(step, request, measured, transport) {
  let streamMs = 0;
  let otherMs = 0;
  let estimated = false;
  const streams = streamReadsOf(step);
  const names = Object.keys(streams);
  const traversals = names.reduce((sum, name) => sum + streams[name].traversals, 0);
  const reads = names.reduce((sum, name) => sum + streams[name].reads, 0);
  const fewestReads = names.reduce((sum, name) => sum + streams[name].fewestReads, 0);
  // Each phase's own calls and work on its own workers, and the work of a phase done inside another's calls on the
  // other's (it makes no call of its own).
  const work = [
    ...workOf(step.program, step.S, step.params).map(({ phase, count, calls }) => ({ phase, count, calls, by: phase })),
    ...workWithinOf(step.program, step.S, step.params).map(({ phase, count, by }) => ({ phase, count, calls: 0, by })),
  ];
  for (const { phase, count, calls, by } of work) {
    // A phase with no work in this run (a branch the run does not take) costs nothing and asks for no rate.
    if (count === 0 && calls === 0) continue;
    const rate = step.program.rates[transport][phase];
    const runs = measured.get(`${step.program.id}.${phase}`);
    if (rate === undefined && runs === undefined) return { ms: null, estimated: true, traversals, reads, fewestReads };
    const priced = priceOfRuns(runs, calls, count, phaseWorkers(step, by), rate === undefined ? countAlone : statedPhase(rate, transport, step, phase), paceOf(rate));
    if (priced.estimated) estimated = true;
    if (step.program.phases[by].stream === null) otherMs += priced.ms;
    else streamMs += priced.ms;
  }
  // An exchange of owned state is no phase and reads no stream: each time the plan makes it, and its bytes each time.
  // Nothing moves on shared memory, where every part is in place, nor in a gang of one.
  if (transport === 'handed' && step.members > 1) {
    for (const { exchange, buffer, count } of exchangesOf(step.program, step.S, step.params)) {
      if (count === 0) continue;
      const priced = priceOfRuns(measured.get(`${step.program.id}.${exchange}:${buffer}`), count, count * step.specs[buffer].bytes, step.members, statedExchange(transport));
      if (priced.estimated) estimated = true;
      otherMs += priced.ms;
    }
  }
  // What the store takes to write the output streams the step spills goes on beside its kernels.
  let writeMs = 0;
  for (const [name, held] of Object.entries(step.outputStreams)) {
    if (held) continue;
    const rate = spillNs('write');
    if (rate.estimated) estimated = true;
    writeMs += (rowsBytesOf(step, name) * rate.ns) / 1e6;
  }
  /** A traversal of a stream read of a spilled output stream: the store reads every row of it back. */
  const spillReadMs = name => {
    const rate = spillNs('read');
    if (rate.estimated) estimated = true;
    return (rowsBytesOf(step, name) * rate.ns) / 1e6;
  };
  const most = Math.max(0, ...names.map(name => streams[name].traversals));
  if (most === 0) return { ms: Math.max(streamMs + otherMs, writeMs), estimated, traversals, reads, fewestReads };
  let ms = otherMs;
  for (let t = 0; t < most; t++) {
    let readMs = 0;
    for (const name of names) {
      if (t >= streams[name].reads) continue;
      readMs += step.streamsFrom[name] !== undefined ? spillReadMs(name) : request.streams?.[name]?.readMs?.(t) ?? 0;
    }
    ms += Math.max(streamMs / most, readMs);
  }
  return { ms: Math.max(ms, writeMs), estimated, traversals, reads, fewestReads };
}

// ---------------------------------------------------------------------------
// The price
// ---------------------------------------------------------------------------

/**
 * What starting one worker of the pool takes before this page started
 * them, in milliseconds: a pool starts its workers together, one a task,
 * each loading its script (the bundle, one file) and answering. Developer
 * doc 40 has the measurement.
 */
export const STATED_WORKER_START_MS = 4.5;

/**
 * What a chain opened `opensAfterMs` from now waits for the pool's workers
 * to start (its first run, the first after its idle workers ended, or one
 * opened while the workers the chain before it ended at its close are
 * started again): nothing while they run; a start under way, what is left
 * of it by then; one not started, all of it. A start takes what this
 * page's latest such start took, or `STATED_WORKER_START_MS` a worker
 * before any (`worker-pool.js` `poolStartWaitMs`).
 *
 * @param {number} opensAfterMs
 */
function poolStartMs(opensAfterMs) {
  return poolStartWaitMs(opensAfterMs, STATED_WORKER_START_MS * poolWorkerCount()) ?? 0;
}

/** What of the allowance a chain may hold: what the rest of the working set leaves of it. */
function roomBytes(ownBytes) {
  return Math.max(0, memoryAllowanceBytes() - (workingSetBytes() - ownBytes));
}

/**
 * `steps` with each stream a step reads on more than one traversal held
 * resident (its slots holding a whole traversal) where the chain then still
 * fits `room` on `workers` workers and in the same kind of memory: a
 * stream that saves more blocks read again first. The chain's held bytes
 * count all of it (once on shared memory; handed over, every member's
 * shares), the count the price and the memory model take too. A stream
 * whose slots the caller said is as said, and one `allowed` does not name
 * (`streamKey`) is read on every traversal.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {ReturnType<typeof planChain>} plan - `steps` planned
 * @param {{transport: 'shared'|'handed', workers: number, made: SharesMade}} how
 * @param {number} room - What the rest of the working set leaves of the allowance (`roomBytes`)
 * @param {ReadonlySet<string>|null} allowed - The streams it may hold (null: any)
 * @returns {{plan: ReturnType<typeof planChain>, steps: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>}}
 */
function residentPlan(steps, plan, how, room, allowed) {
  const candidates = [];
  plan.steps.forEach((step, at) => {
    for (const [name, { traversals, reads }] of Object.entries(streamReadsOf(step))) {
      // Read on one traversal, held already (its slots hold a traversal), or held as the caller said: as it is.
      // A stream read of an output stream the chain spills is cut as that stream is, and may still be held here.
      if (traversals < 2 || reads < traversals || steps[at].streams?.[name]?.slots !== undefined) continue;
      if (allowed !== null && !allowed.has(streamKey(at, step, name))) continue;
      candidates.push({ at, name, blocks: step.streams[name].integers.blocks, saved: (traversals - 1) * step.streams[name].integers.blocks });
    }
  });
  candidates.sort((left, right) => right.saved - left.saved || left.at - right.at);
  let held = { plan, steps };
  for (const { at, name, blocks } of candidates) {
    const asked = held.steps.map((step, k) => (k !== at ? step : { ...step, streams: { ...step.streams, [name]: { ...step.streams[name], slots: blocks } } }));
    const trial = planChain(asked, how);
    if (trial.heldBytes <= room && trial.wide === plan.wide) held = { plan: trial, steps: asked };
  }
  return held;
}

/**
 * `steps` with each output stream they spill held instead (its slots for
 * every block, read in place by every later step that reads it) where the
 * chain then still fits `room` on `workers` workers and in the same kind of
 * memory: the largest first. An output stream whose slots the caller said
 * is as said, and one `allowed` does not name (`streamKey`) is spilled.
 * Handed over, its slots are in every member's arena, which the chain's
 * held bytes count.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {ReturnType<typeof planChain>} plan - `steps` planned
 * @param {{transport: 'shared'|'handed', workers: number, made: SharesMade}} how
 * @param {number} room
 * @param {ReadonlySet<string>|null} allowed - The output streams it may hold (null: any)
 * @returns {{plan: ReturnType<typeof planChain>, steps: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>}}
 */
function outputsHeldPlan(steps, plan, how, room, allowed) {
  const candidates = [];
  plan.steps.forEach((step, at) => {
    for (const [name, held] of Object.entries(step.outputStreams)) {
      // A step that reads it with slots of its own as the caller said reads it filled, so it stays spilled.
      const readersSaySlots = steps.some(later => Object.values(later.streams ?? {}).some(cut => 'from' in cut && cut.from.step === at && cut.from.stream === name && cut.slots !== undefined));
      if (!held && !readersSaySlots && steps[at].streams?.[name]?.slots === undefined && (allowed === null || allowed.has(streamKey(at, step, name)))) candidates.push({ at, name, blocks: step.streams[name].integers.blocks, bytes: rowsBytesOf(step, name) });
    }
  });
  candidates.sort((left, right) => right.bytes - left.bytes || left.at - right.at);
  let held = { plan, steps };
  for (const { at, name, blocks } of candidates) {
    const asked = held.steps.map((step, k) => (k !== at ? step : { ...step, streams: { ...step.streams, [name]: { ...step.streams?.[name], slots: Math.max(1, blocks) } } }));
    const trial = planChain(asked, how);
    if (trial.heldBytes <= room && trial.wide === plan.wide) held = { plan: trial, steps: asked };
  }
  return held;
}

/**
 * A stream of a planned step as the plan of a share and the plan of its
 * dataset's every cell both name it: the step, its program and the stream.
 * A share's chain has its whole's steps in the same order; a step whose
 * program differs (the exact search where the whole searches by trees)
 * reads and writes no stream of the other's.
 *
 * @param {number} at
 * @param {{program: {id: string}}} step
 * @param {string} name
 */
const streamKey = (at, step, name) => `${at}:${step.program.id}:${name}`;

/** The streams a plan holds: each output stream it holds, and each stream it reads once and names again (`heldStreams`). */
function heldKeysOf(plan) {
  const keys = new Set();
  plan.steps.forEach((step, at) => {
    for (const [name, held] of Object.entries(step.outputStreams)) if (held) keys.add(streamKey(at, step, name));
    for (const name of heldStreams(step)) keys.add(streamKey(at, step, name));
  });
  return keys;
}

/**
 * The plan of `steps` the room holds, on `most` workers at most: on the
 * most workers whose plan fits `room`, then each output stream it would
 * spill held (`outputsHeldPlan`) and each stream it reads more than once
 * held resident (`residentPlan`) where the room holds all of it too and
 * `allowed` names it (null: any).
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {{transport: 'shared'|'handed', room: number, most: number, allowed: ReadonlySet<string>|null, made: SharesMade}} how -
 *   `made`: the streams' shares made for the plans tried before (`planFor`'s)
 * @returns {{plan: ReturnType<typeof planChain>, requests: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>, workers: number}}
 *   `workers`: the most any step may run on (a program may take fewer: `plan.members`)
 */
function roomPlan(steps, { transport, room, most, allowed, made }) {
  let plan = null;
  let workers = most + 1;
  while (workers > 1 && (plan === null || plan.heldBytes > room)) {
    workers--;
    plan = planChain(steps, { transport, workers, made });
  }
  let requests = steps;
  if (plan.heldBytes <= room) ({ plan, steps: requests } = outputsHeldPlan(steps, plan, { transport, workers, made }, room, allowed));
  if (plan.heldBytes <= room) ({ plan, steps: requests } = residentPlan(requests, plan, { transport, workers, made }, room, allowed));
  return { plan, requests, workers };
}

/**
 * The plan of `steps`, with why it may not fit. `bounded`: some of its
 * lengths are the most a step can make, not what it will (a second part's,
 * planned once its first has run), so the memory it says is what it may
 * need at most.
 *
 * **A share never holds more than a larger share.** On handed-over buffers
 * every worker holds the whole arena, so a plan on more workers holds about
 * as many times the bytes; and a stream held (resident, or an output stream
 * not spilled) is bytes held for time saved. Each is taken where the room
 * holds it, so planned share by share against the room, a larger share
 * would take fewer of them and hold less than a smaller one. So the
 * choices are the plan's of the largest share, `whole` (the same chain on
 * every cell of the dataset): a share runs on the workers the whole's plan
 * runs on, at most, and holds only the streams it holds (`heldKeysOf`).
 * Under one set of choices every count grows with the cells, so a smaller
 * share's time, bytes and reads are never more than a larger one's; the
 * whole runs as it would alone. Without `whole` (the chain is of every
 * cell), the plan is the room's alone (`roomPlan`), and so it is where the
 * whole fits the room on no number of workers: a dataset too large to run
 * whole here has no plan to bound its shares by, and each share takes the
 * most workers and streams its own memory allows, so a smaller share may
 * hold more than a larger one there and nowhere else.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {number} [ownBytes]
 * @param {boolean} [bounded]
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>|null} [whole]
 */
function planFor(steps, ownBytes = 0, bounded = false, whole = null) {
  const transport = chainTransport();
  const most = taughtGangWorkers(poolWorkerCount());
  const room = roomBytes(ownBytes);
  // Every plan tried shares the streams' shares it makes: the same steps are planned on each gang and with each stream held.
  const made = new SharesMade();
  const wholePlan = whole === null ? null : roomPlan(whole, { transport, room, most, allowed: null, made });
  const largest = wholePlan !== null && wholePlan.plan.heldBytes <= room ? wholePlan : null;
  const { plan, requests } = roomPlan(steps, { transport, room, most: largest?.workers ?? most, allowed: largest === null ? null : heldKeysOf(largest.plan), made });
  let limit = null;
  const needs = bounded ? 'may need up to' : 'needs';
  if (plan.wide && !wideMemoryAvailable()) {
    limit = {
      what: 'memory64',
      words: `This ${needs} ${formatBytes(plan.arenaBytes)} in one WebAssembly memory. A 32-bit memory holds 4 GB, and this browser makes no 64-bit one.`,
    };
  } else if (plan.heldBytes > room) {
    limit = {
      what: 'memory',
      words: `This ${needs} ${formatBytes(plan.heldBytes)} of memory on one worker, and this page may use ${formatBytes(room)} more.`,
    };
  }
  return { plan, requests, transport, room, limit };
}

/**
 * @typedef {Object} ChainPrice
 * @property {number|null} ms - The chain's time, `startMs` included; null when a program's phase has no rate yet
 * @property {number} startMs - What it waits for the pool's workers to start, where they are not running when it
 *   opens: what is left then of a start under way (part of its first step's time)
 * @property {number} peakBytes - What it holds at its peak, every worker's part counted
 * @property {number} workers
 * @property {'shared'|'handed'} transport
 * @property {32|64} memoryBits - The WebAssembly memory its kernels run in
 * @property {number} roomBytes - What this page may still use
 * @property {boolean} estimated - Whether a time rests on a rate not measured on this machine on the workers it would run on
 * @property {boolean} upTo - Whether its time is of the most a run does: a step's work the data decide
 *   (`numerics/program.js` `workAtMost`), such as steps until a change falls under a tolerance
 * @property {{what: 'memory64'|'memory', words: string}|null} limit - Why the run may not finish here
 * @property {number} residentBytes - The most a step holds of a stream it reads once and names again in every later
 *   traversal (its slots, every worker's copy counted; in `peakBytes`), 0 when every stream is read on each traversal
 * @property {Array<{step: number, stream: string, bytes: number, held: boolean}>} outputStreams - Each output stream
 *   a step writes, its rows' bytes, and whether the chain holds it (in the arena, every worker's copy counted in
 *   `peakBytes`, read in place by every later step that reads it) or spills it (to whoever takes it, and read back
 *   for every traversal of a later step that reads it)
 * @property {number} spilledBytes - The bytes of the output streams the chain spills: 0 where it holds every one
 * @property {Array<{ms: number|null, workers: number, traversals: number, reads: number, fewestReads: number, inputBytes: Record<string, number>,
 *   outputBytes: Record<string, number>, streamBytes: Record<string, number>}>} steps -
 *   `traversals`: of the streams a step reads, together, at most (0 for a step that reads none); `reads`: those that
 *   read a stream from whoever fills it (the rest read what a resident stream's slots hold); `fewestReads`: as many,
 *   where a later traversal depends on what the earlier found and is not made; `inputBytes`: by input, its bytes at
 *   its declared length (what whoever fills it hands over, at most); `outputBytes`: by output, its bytes at its
 *   declared length; `streamBytes`: by stream, the most its gang holds of it at once (`chain.js`), so the most of it
 *   whoever fills it has posted and not landed
 */

/**
 * What a chain of steps costs here, before it starts.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {{ownBytes?: number, opensAfterMs?: number, bounded?: boolean, whole?: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>|null}} [options] - `ownBytes`: what of the working
 *   set the run will have given back by then (a chain open now, priced for when it is closed: the remake of what it
 *   makes); `opensAfterMs`: what the run takes before it opens the chain (a start of the pool's workers under way goes
 *   on meanwhile, and the run waits for what is left of it then); `bounded`: some lengths are the most a step can
 *   make (a method's second part, planned by the run at what its first made), so a limit says what it may need at most;
 *   `whole`: the same chain on every cell of the dataset, where the chain is of a share of them, whose plan's choices
 *   bound the share's (`planFor`)
 * @returns {ChainPrice}
 */
export function priceChain(steps, { ownBytes = 0, opensAfterMs = 0, bounded = false, whole = null } = {}) {
  return priceOf(planFor(steps, ownBytes, bounded, whole), opensAfterMs);
}

/**
 * What a planned step holds of the streams it reads once (`heldStreams`):
 * their slots in the one arena on shared memory, handed over each member's
 * shares of their blocks (`chain.js` `streamBytes`).
 */
function residentBytesOf(plan) {
  return Math.max(0, ...plan.steps.map(step => heldStreams(step).reduce((sum, name) => sum + step.streamBytes[name], 0)));
}

/** By buffer of `role` of a step's specs, its bytes at its declared length. */
const bytesOfRole = (specs, role) => Object.fromEntries(Object.values(specs).filter(spec => spec.role === role).map(spec => [spec.name, spec.bytes]));

function priceOf({ plan, requests, transport, room, limit }, opensAfterMs = 0) {
  const measured = runsByPhase(measureOf('kernelRuns', measuredKernelRuns));
  const times = plan.steps.map((step, at) => ({
    ...stepTime(step, requests[at], measured, transport), workers: step.members,
    inputBytes: bytesOfRole(step.specs, 'input'),
    outputBytes: bytesOfRole(step.specs, 'output'),
    streamBytes: step.streamBytes,
  }));
  // The first step waits for the workers to start, where they are not running by the time the chain opens.
  const startMs = poolStartMs(opensAfterMs);
  if (times.length > 0 && times[0].ms !== null) times[0].ms += startMs;
  return {
    ms: times.some(({ ms }) => ms === null) ? null : times.reduce((sum, { ms }) => sum + ms, 0),
    startMs,
    peakBytes: plan.heldBytes,
    workers: plan.members,
    transport,
    memoryBits: /** @type {32|64} */ (plan.wide ? 64 : 32),
    roomBytes: room,
    estimated: times.some(({ estimated }) => estimated),
    upTo: plan.steps.some(step => workAtMost(step.program, step.S, step.params)),
    limit,
    residentBytes: residentBytesOf(plan),
    outputStreams: plan.steps.flatMap((step, at) => Object.entries(step.outputStreams).map(([stream, held]) => ({ step: at, stream, bytes: rowsBytesOf(step, stream), held }))),
    spilledBytes: plan.steps.reduce((sum, step) => sum + Object.entries(step.outputStreams).reduce((bytes, [stream, held]) => bytes + (held ? 0 : rowsBytesOf(step, stream)), 0), 0),
    steps: times.map(({ ms, workers, traversals, reads, fewestReads, inputBytes, outputBytes, streamBytes }) => ({ ms, workers, traversals, reads, fewestReads, inputBytes, outputBytes, streamBytes })),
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

// ---------------------------------------------------------------------------
// A chain
// ---------------------------------------------------------------------------

/**
 * What a stream's fill is handed by a run (`Chain.run`).
 *
 * @typedef {Object} StreamTarget
 * @property {true} stream
 * @property {import('../../numerics/engine/handoff.js').StreamWire} wire - Cloneable: posted to the thread that fills it
 * @property {Readonly<import('../../numerics/program.js').StreamRun>} cut - The stream's cut (a stream read of a
 *   spilled output stream is filled with the writer's: `numerics/program.js` `outputCutOf`)
 * @property {((upTo: number) => void)|undefined} free - Set by the filler: the gang freed every block up to `upTo`
 * @property {((upTo: number) => void)|undefined} landed - Set by the filler: every block up to `upTo` reached its last
 *   slot, so its pieces are on their way no longer
 * @property {((message: Object, transfer: Transferable[]) => void)|undefined} deliver - Set by the run once its gang has
 *   started: passes one of the filler's pieces (`openStreamWriter`) to the gang's first member
 */

/**
 * How many blocks of its stream a fill has written, as this thread sees
 * it: the last whole block passed on to the gang (its `deliver`, wrapped
 * here once the gang has set it).
 *
 * @param {StreamTarget} target
 * @returns {() => number}
 */
function blocksWritten(target) {
  const deliver = target.deliver;
  if (deliver === undefined) return () => 0;
  let whole = 0;
  target.deliver = (message, transfer) => {
    if (/** @type {{whole?: boolean}} */ (message).whole === true) whole = Math.max(whole, /** @type {{block: number}} */ (message).block + 1);
    deliver(message, transfer);
  };
  return () => whole;
}

let nextChain = 1;

/**
 * The close under way of the last chain whose workers are being ended: the
 * gang is held until new workers have started in their place, and the next
 * chain holds its gang once that is over.
 */
let lastClose = Promise.resolve();

/**
 * A chain of runs, open (module overview).
 */
class Chain {
  /**
   * @param {Object} opened - What `openChain` made for the chain
   */
  constructor({ plan, transport, price, gang, module, releaseSamples, frames }) {
    this.id = `chain-${nextChain++}`;
    /** What the chain costs, as it was planned when it opened. @type {ChainPrice} */
    this.price = price;
    this._plan = plan;
    this._transport = transport;
    this._gang = gang;
    this._module = module;
    this._releaseSamples = releaseSamples;
    this._frames = frames;
    this._next = 0;
    this._state = 'open';
    this._running = false;
    /**
     * The first workers of the gang that hold the chain's arena: none until a step runs, then the most workers a
     * step ran on (a later step on more of them has it posted to the rest), and none again once they were ended.
     */
    this._holders = 0;
    /** The life of each output handed out, with its place: ended when the workers that hold the arena are. @type {Array<{step: number, output: string, life: AbortController}>} */
    this._handedOut = [];
    // The pool failed, or was ended, while the chain was open: its workers are gone.
    void gang.lost.then(error => this._endOutputs(error));
  }

  /**
   * The workers that hold the arena are ended: every output handed out ends,
   * and a read of one under way or still to come fails at once, with the
   * stop that ended them, or naming the output, its step and why.
   *
   * @param {unknown} why
   */
  _endOutputs(why) {
    for (const { step, output, life } of this._handedOut) {
      const words = /** @type {{message?: unknown}} */ (why)?.message;
      life.abort(isCancellation(why) ? why : new Error(`The output '${output}' of step ${step} of this computation is held no longer: ${typeof words === 'string' ? words : String(why)}`, { cause: why }));
    }
    this._handedOut = [];
  }

  /**
   * Run step `i`: the next step, once the one before it ended.
   *
   * A stream the step reads is filled beside the gang, by the function
   * handed for it, as are its other inputs. A fill that fails stops the
   * run, and its error is what the run throws; a run that ends (its plan
   * may end before the last block), fails or stops stops the fill. On every
   * path the run answers or throws only once each fill has settled: a filler
   * that wrote one more block after the run would write into the arena of
   * whatever runs next.
   *
   * @param {number} i
   * @param {Object} [run]
   * @param {Record<string, ((target: import('../../numerics/engine/handoff.js').ArrayHandoff, signal: AbortSignal|null) => Promise<unknown>)|((target: StreamTarget, signal: AbortSignal) => Promise<import('../../numerics/engine/handoff.js').StreamFill>)>} [run.inputs] -
   *   By input the caller hands over (every input of the step that is not
   *   linked): a function that has the array the handoff names filled (a
   *   port to send the pieces to), and resolves once it is. By stream the
   *   step reads: a function that fills it block by block through its
   *   target (`fillStream`, or the reader worker posted the target's wire),
   *   and resolves with what it read. A fill's signal aborts when the run
   *   stops or fails, and a stream's when the run ends before its fill
   *   wrote every block: whoever fills stops then. A fill that has handed
   *   over all it holds is waited for once the run ends, for its answer.
   *   By output stream the step writes: a function that takes its rows,
   *   called where the chain spills it, or holds it and no later step reads
   *   it (its rows would otherwise end with the arena), with a handoff its
   *   blocks come over as each is written (`handoff.js` `receiveArray`),
   *   and resolves with whatever names what it kept once they are all there.
   *   A stream the step reads in place (an earlier step holds it) is
   *   handed nothing
   * @param {AbortSignal|null} [run.signal]
   * @param {((progress: {phase: string, a: number[], calls: number}) => void)|null} [run.onProgress]
   * @returns {Promise<{summary: Record<string, number>, outputs: Record<string, import('../../numerics/engine/handoff.js').ArrayHandoff>, streams: Record<string, import('../../numerics/engine/handoff.js').StreamFill|null>, spills: Record<string, unknown>, made: {ms: number, workers: number, transport: 'shared'|'handed', memoryBits: 32|64}}>}
   *   Each output's handoff can be read until the step after its
   *   `heldUntil` starts, or the chain closes; a read after that fails at
   *   once, saying so; `streams`: what each
   *   stream's fill read (null: it was stopped once the plan needed no more);
   *   `spills`: by output stream the chain spilled, what its taker answered
   */
  async run(i, { inputs = {}, signal = null, onProgress = null } = {}) {
    if (this._state !== 'open') throw new InternalError(`The chain is ${this._state}: it runs no further step.`);
    if (this._running || i !== this._next) throw new InternalError(`A chain's steps run one after the other: step ${this._next} is next, not ${String(i)}.`);
    const step = this._plan.steps[i];
    const external = Object.values(step.specs).filter(spec => spec.role === 'input' && !Object.hasOwn(step.links, spec.name));
    for (const spec of external) {
      if (typeof inputs[spec.name] !== 'function') throw new TypeError(`Step ${i} (${step.program.id}) is handed its input '${spec.name}' by a function that fills it.`);
    }
    // A stream read in place is in the arena already; an output stream is taken, where the chain spills it.
    const streamNames = filledStreamsOf(step);
    for (const name of streamNames) {
      if (typeof inputs[name] !== 'function') throw new TypeError(`Step ${i} (${step.program.id}) is handed its stream '${name}' by a function that fills it.`);
    }
    // An output stream is taken where the chain spills it, and where it holds it for no later step to read.
    const readLater = name => this._plan.steps.some((later, k) => k > i && Object.values(later.streamsFrom).some(from => from.step === i && from.stream === name));
    const takenNames = Object.keys(step.outputStreams).filter(name => !step.outputStreams[name] || !readLater(name));
    for (const name of Object.keys(step.outputStreams)) {
      if (typeof inputs[name] !== 'function') throw new TypeError(`Step ${i} (${step.program.id}) is handed a function that takes its output stream '${name}' where the chain spills it or no later step reads it.`);
    }
    this._running = true;
    const startedAt = performance.now();
    // A fill that fails ends the run (the gang would wait for its input for ever), and a run that ends stops the fills.
    const stop = new AbortController();
    const unlink = onAbort(signal, () => stop.abort(abortReason(signal)));
    /** @type {Record<string, StreamTarget>} */
    const targets = Object.fromEntries(streamNames.map(name => [name, this._streamTarget(i, name)]));
    /** @type {Array<Promise<unknown>>} */
    const fills = [];
    const filling = (fill, target, signal = stop.signal) => {
      const running = (async () => fill(target, signal))().catch(error => {
        // A fill that was stopped ends nothing else (a stream's own stop leaves the others to finish).
        if (!signal.aborted) stop.abort(error);
        throw error;
      });
      // Settled with the others once the run is over (each is waited for there); until then a failure is the stop's.
      running.catch(() => {});
      fills.push(running);
      return running;
    };
    let answer;
    /** @type {unknown} */
    let failure;
    /** @type {Record<string, import('../../numerics/engine/handoff.js').ArrayHandoff>} */
    const outputs = {};
    /** @type {Array<Promise<unknown>>} */
    let streamFills = [];
    /** @type {Array<Promise<unknown>>} By output stream taken, in `takenNames`' order: what takes its rows. */
    const spillTakes = [];
    /** @type {Array<() => number>} By stream: the blocks its fill has written. */
    let written = [];
    /** By stream: what stops its fill, the run's stop or the blocks it holds being more than the run needed. */
    const closing = streamNames.map(() => new AbortController());
    for (const each of closing) onAbort(stop.signal, () => each.abort(abortReason(stop.signal)));
    try {
      const handoffOf = spec => ({ type: spec.type, length: spec.length, row: spec.row });
      /** @type {Record<string, MessagePort>} */
      const feeds = {};
      /** @type {Record<string, MessagePort>} */
      const drains = {};
      for (const spec of external) {
        const channel = new MessageChannel();
        feeds[spec.name] = channel.port2;
        filling(inputs[spec.name], { ...handoffOf(spec), port: channel.port1 });
      }
      for (const spec of Object.values(step.specs)) {
        if (spec.role !== 'output') continue;
        const channel = new MessageChannel();
        drains[spec.name] = channel.port2;
        outputs[spec.name] = { ...handoffOf(spec), port: channel.port1 };
        const life = new AbortController();
        holdSender(channel.port1, life.signal);
        this._handedOut.push({ step: i, output: spec.name, life });
      }
      /** @type {Record<string, MessagePort>} */
      const spills = {};
      for (const name of takenNames) {
        const channel = new MessageChannel();
        spills[name] = channel.port2;
        const { rows, row } = step.streams[name].integers;
        const part = step.specs[outputPartOf(step.specs, name).name];
        // Taken while the step runs, beside it: its blocks leave member 0 as they are written.
        spillTakes.push(filling(inputs[name], { type: part.type, length: rows * row, row, port: channel.port1 }));
      }
      const holders = this._holders;
      // From now the members hold the arena, until they are ended.
      this._holders = Math.max(holders, step.members);
      this._frames.running(true);
      const ran = runGang(step.program, {
        params: step.params, S: step.S, layout: step.layout, ends: this._gang.ends.slice(0, step.members), transport: this._transport,
        zero: i > 0, module: step.program.wasm ? this._module : null, signal: stop.signal, onProgress, step: i, streams: step.streams, targets,
        kind: { memory: this._plan.memory, wide: this._plan.wide }, chain: this.id, holders,
        feeds, links: Object.keys(step.links), drains, spills, keep: heldOutputsAt(this._plan.steps, i),
        // New workers hold nothing of the chain.
        restart: reason => {
          this._holders = 0;
          this._endOutputs(reason);
          return this._gang.restart(reason);
        },
      });
      ran.catch(error => stop.abort(error));
      written = streamNames.map(name => blocksWritten(targets[name]));
      // Started once the gang is: a block's pieces go to member 0 through the gang's own ends.
      streamFills = streamNames.map((name, at) => filling(inputs[name], targets[name], closing[at].signal));
      answer = await ran;
    } catch (error) {
      failure = error;
    }
    // A run that failed stops every fill. One that ran to its end was handed every input it reads, so a fill is only
    // sending its answer (what it read, which the run is answered with) and is waited for; but a stream's fill that has
    // blocks the plan did not need is stopped.
    if (failure !== undefined && !stop.signal.aborted) stop.abort(cancelled('closed', 'The run had ended.'));
    streamNames.forEach((name, at) => {
      if (!closing[at].signal.aborted && !(written[at]?.() >= targets[name].wire.blocks)) {
        closing[at].abort(cancelled('closed', 'The run had read the blocks it needed.'));
      }
    });
    unlink();
    const settled = await Promise.allSettled(fills);
    if (failure === undefined) {
      const failed = settled.find(outcome => outcome.status === 'rejected' && !isCancellation(outcome.reason));
      if (failed !== undefined) failure = /** @type {PromiseRejectedResult} */ (failed).reason;
    }
    this._frames.running(false);
    this._running = false;
    if (failure !== undefined) {
      // What the step left in the arena is no step's input: the chain ends here.
      this._state = 'broken';
      // The members were refused their arena: the page may use less than it took.
      if (/** @type {{code?: unknown}} */ (failure)?.code === ARENA_REFUSED) recordAllocationFailure(/** @type {{bytes: number}} */ (failure).bytes);
      throw failure;
    }
    /** @type {Record<string, import('../../numerics/engine/handoff.js').StreamFill|null>} */
    const streams = {};
    streamNames.forEach((name, at) => {
      const outcome = settled[fills.indexOf(streamFills[at])];
      streams[name] = outcome.status === 'fulfilled' ? /** @type {any} */ (outcome.value) : null;
    });
    for (const [name, handoff] of Object.entries(outputs)) handoff.length = answer.lengths[name];
    noteKernelRuns(step, answer, this._transport);
    for (const [name, fill] of Object.entries(streams)) {
      if (fill === null) continue;
      // A stream read of a spilled output stream is the store's reading, apart from a pass's.
      if (step.streamsFrom[name] !== undefined) {
        noteSpillNs('read', fill.blocks > 0 ? rowsBytesOf(step, name) * (fill.blocks / Math.max(1, step.streams[name].integers.blocks)) : 0, fill.readMs);
        continue;
      }
      notePassEntryNs(fill, step.streams[name].integers.orientation === BY_GENES ? 'genes' : 'cells');
      notePassIntakeNs(fill);
    }
    /** @type {Record<string, unknown>} */
    const spills = {};
    takenNames.forEach((name, at) => {
      const taken = settled[fills.indexOf(spillTakes[at])];
      spills[name] = taken.status === 'fulfilled' ? taken.value : null;
      // A held stream's rows were handed on from the arena, not written to the store: no spill to learn from.
      if (step.outputStreams[name]) return;
      const said = /** @type {{bytes?: number, writeMs?: number}|null} */ (spills[name]);
      noteSpillNs('write', said?.bytes ?? 0, said?.writeMs);
    });
    this._next = i + 1;
    return {
      summary: answer.summary,
      outputs,
      streams,
      spills,
      made: { ms: performance.now() - startedAt, workers: step.members, transport: this._transport, memoryBits: /** @type {32|64} */ (this._plan.wide ? 64 : 32) },
    };
  }

  /**
   * The last step of the chain that starts with step `step`'s output
   * `output` as that step left it (`numerics/engine/layout.js`
   * `heldUntil`): its handoff is read before the step after it starts.
   *
   * @param {number} step
   * @param {string} output
   * @returns {number}
   */
  heldUntil(step, output) {
    const until = this._plan.steps[step]?.layout.heldUntil[output];
    if (until === undefined) throw new InternalError(`Step ${String(step)} of the chain makes no output '${String(output)}'.`);
    return until;
  }

  /**
   * What the fill of stream `name` of step `i` is handed: the stream's wire
   * (its slots and parts) and the gang's release.
   *
   * @param {number} i
   * @param {string} name
   * @returns {StreamTarget}
   */
  _streamTarget(i, name) {
    const step = this._plan.steps[i];
    const wire = streamWireOf({
      id: `${this.id}:${i}:${name}`, program: step.program, S: step.S, params: step.params, specs: step.specs, streams: step.streams, name, layout: step.layout,
      transport: this._transport, members: step.members,
    });
    return { stream: true, wire, cut: step.streams[name], free: undefined, landed: undefined, deliver: undefined };
  }

  /**
   * Close the chain: its workers are the pool's again. A chain whose steps
   * ran has its gang's workers ended, which gives its arena back, and its
   * memory is counted until then and no longer, on whichever path the run
   * ended; the close answers once they are ended, and the next chain holds
   * its gang once new workers have started in their place. Closing twice is
   * closing once.
   */
  async close() {
    if (this._state === 'closed') return;
    if (this._running) throw new InternalError('A chain is closed once its step under way has ended: stop it by its signal first.');
    this._state = 'closed';
    this._endOutputs(new Error('the computation closed. An output is read before it does.'));
    learnFromFrames(this._frames.stop(), this._plan.members, poolWorkerCount());
    let counted = true;
    const given = () => {
      if (!counted) return;
      counted = false;
      this._releaseSamples();
      setWorkingSet(COMPUTE_PART, 0);
    };
    if (this._holders === 0) {
      this._gang.release();
      given();
      return;
    }
    const ended = /** @type {{promise: Promise<void>, resolve: () => void}} */ (promiseWithResolvers());
    const restarted = this._gang.restart(cancelled('released', 'The computation\'s workers were ended to give its memory back.'), () => {
      given();
      ended.resolve();
    }).finally(() => {
      this._gang.release();
      given();
    });
    // A failure of the pool meanwhile is the pool's, and the next chain meets it when it asks for workers.
    lastClose = restarted.then(() => {}, () => {});
    await Promise.race([ended.promise, restarted]);
  }
}

/**
 * Open a chain of steps: hold its workers, count its memory.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps - Each `{ program, params,
 *   inputLengths, links }`: `inputLengths` the elements of each input the caller will hand over (an upper bound
 *   where the true count is not known yet), `links` the inputs an earlier step's output is read for in place
 * @param {{whole?: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>|null}} [options] - `whole`: the
 *   same chain on every cell of the dataset, where the chain is of a share of them: the plan's choices are bounded by
 *   its plan's, as its price's were (`priceChain`)
 * @returns {Promise<Chain>}
 */
export async function openChain(steps, { whole = null } = {}) {
  const planned = planFor(steps, 0, false, whole);
  const { plan, transport } = planned;
  if (planned.limit?.what === 'memory64') throw new RangeError(planned.limit.words);
  await lastClose;
  const gang = await getWorkerPool().holdGang(plan.members);
  let releaseSamples = () => {};
  try {
    const module = plan.memory ? await kernelsModule(plan.wide) : null;
    if (transport === 'shared') releaseSamples = holdMeasuredSamples();
    setWorkingSet(COMPUTE_PART, plan.heldBytes);
    return new Chain({ plan, transport, price: priceOf(planned), gang, module, releaseSamples, frames: watchFrames() });
  } catch (error) {
    releaseSamples();
    gang.release();
    throw error;
  }
}

/**
 * Run one program on arrays this thread holds, and answer its outputs as
 * arrays of this thread: a chain of one step, for a kernel whose inputs and
 * outputs are small enough to be the page's. A stream is given as blocks
 * this thread holds (`handoff.js` `BlockSource`).
 *
 * @param {Readonly<import('../../numerics/program.js').Program>} program
 * @param {{params: Object, inputs: Record<string, any>, slots?: Record<string, number>, signal?: AbortSignal|null, onProgress?: ((progress: {phase: string, a: number[], calls: number}) => void)|null}} run -
 *   `slots`: by stream, the blocks its slots hold at once (unless said, as the plan has them: `numerics/engine/chain.js`)
 * @returns {Promise<{summary: Record<string, number>, outputs: Record<string, any>, made: Object}>}
 */
export async function runKernel(program, { params, inputs, slots = {}, signal = null, onProgress = null }) {
  const { arrays, sources, streams } = splitInputs(program, inputs, params);
  // Each output stream comes back among the outputs as one array of its rows, held or spilled, as one thread's run
  // and a test's gang answer it.
  const written = Object.keys(streams).filter(name => isOutputStream(program, name));
  const cuts = Object.fromEntries(Object.entries(streams).map(([name, cut]) => [name, slots[name] === undefined ? cut : { ...cut, slots: slots[name] }]));
  const chain = await openChain([{ program, params, inputLengths: inputLengthsOf(arrays), streams: cuts }]);
  try {
    const fills = {
      ...Object.fromEntries(Object.entries(arrays).map(([name, view]) => [name, (target, stop) => fillHandoff(target, /** @type {any} */ (view), stop)])),
      ...Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, (target, stop) => fillStream(target, source, stop)])),
      ...Object.fromEntries(written.map(name => [name, (handoff, stop) => readHandoff(handoff, stop)])),
    };
    const { summary, outputs, spills, made } = await chain.run(0, { inputs: fills, signal, onProgress });
    const read = {};
    await Promise.all(Object.entries(outputs).map(async ([name, handoff]) => {
      read[name] = await readHandoff(handoff, signal);
    }));
    for (const name of written) read[name] = spills[name];
    return { summary, outputs: read, made };
  } finally {
    await chain.close();
  }
}
