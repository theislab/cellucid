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
 *   (measured: developer doc 40, the engine and the worker gang).
 * - **A price** (`priceChainSteps`) is made of the same plan a run follows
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
 *   developer doc 40, the engine and the worker gang).
 * - **A stream held resident.** A stream a step reads on more than one
 *   traversal is read once where its copies fit: the plan gives its slots
 *   a whole traversal (`numerics/program.js` `isResident`), the reader fills
 *   the first traversal only and the later ones read those slots again. The
 *   plan takes it only when the chain, all of it counted (once on shared
 *   memory; handed over, every member's shares, `numerics/engine/chain.js`
 *   `streamBytes`), still fits the room the memory model leaves the run;
 *   otherwise the run reads the matrix on every
 *   traversal. The price says which (its `residentBytes`, and each step's
 *   `reads`); no byte of a result changes. On shared memory its slots are
 *   the arena's, given back with it; handed over, each member gives its
 *   shares back when the step ends. Either way it is counted while the
 *   chain is open: what was read of the matrix lives as long as the run.
 * - **Fewer workers, where that is sooner.** Every worker holds memory of its
 *   own, handed over nearly a whole arena. Where the most workers that fit
 *   would be over sooner with more of a stream held, the plan is tried on
 *   fewer, and the one whose time is least is taken (`roomPlan`): a worker
 *   more may cost more reading than it saves computing.
 * - **A pass held packed.** A pass of the matrix the run would read more
 *   than once (several steps read it, or one whose stream is not resident)
 *   is held by the reader as its first reading made it, packed in about a
 *   third of a resident stream's bytes (`numerics/pass/packed.js`), and
 *   handed over again from there: the blocks the gang is posted are the
 *   same. Holding it is the plan's, by the same room (`passesHeld`): after
 *   the workers and the output streams, before a resident stream, which is
 *   taken where the room holds both, and needs no packed copy beside it
 *   where the pass is then read once. Where the room holds a part of it,
 *   the first blocks are held and the rest read again. A pass read once is
 *   never held, nor one the reader reads again in less time than it takes
 *   to hold. What it holds is the reader's, counted there, for the steps
 *   that read the pass and no longer; the price says it (`residentBytes`).
 * - **A stream's entries kept.** A program may keep the entries of its
 *   stream itself, in a form its own units read again without the stream
 *   (`numerics/program.js` `keptOf`): PCA's, a byte or two each. The plan
 *   gives it room for the most they can take (`keptPlan`) before a pass is
 *   held packed or a stream resident, since nothing is unpacked, posted or
 *   waited for again. Where that is more than is left it has what is left,
 *   and what finds no room is read on every traversal. The room is in the
 *   run's arena; the price says what they are expected to take of it
 *   (`residentBytes`).
 * - **An output stream held or spilled.** A step may write an output stream
 *   (`numerics/program.js` `isOutputStream`: Palantir's waypoint × cell
 *   distances) that later steps read as a stream. The plan holds it in the
 *   arena, for every step that reads it to read in place, where the chain,
 *   all of it counted, still fits the room; otherwise it
 *   is spilled: each block, as it is written, goes to whoever the caller
 *   hands it to (the reader worker, which keeps it as scratch of the run in
 *   the computed store), and each later step that reads it is filled from
 *   there, traversal after traversal. The same bytes come out either way; the price says which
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
import { ARENA_PAGE_BYTES, ARENA_REFUSED } from '../../numerics/engine/layout.js';
import { BY_GENES } from '../../numerics/pass/cuts.js';
import { exchangesOf, isOutputStream, isResident, keptBytesSaid, outputPartOf, rateOn, residentSlotsOf, runsOnFirst, streamHeadOf, unitsOf, workAtMost, workOf, workWithinOf } from '../../numerics/program.js';
import { abortReason, cancel, cancelled, isCancellation, onAbort } from '../../utils/abort.js';
import { ContractError, InternalError } from '../../utils/errors.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { formatBytes } from '../../utils/format-units.js';
import { MEMORIES_A_PAGE, wideMemoryAvailable } from '../../utils/large-arrays.js';
import { isHeld, measureOf, reportedCores } from '../../utils/machine.js';
import { nearestMeasuredMs, usualOf } from '../../utils/measured-times.js';
import { webStorage } from '../../utils/web-storage.js';
import { numericsWasm, numericsWasm64 } from '../../../workers/scripts.js';
import { compileWasmModule } from '../../formats/io/wasm-module.js';
import { finishStepsInSlices } from '../analysis/shared/concurrency-utils.js';
import { learnFromFrames, taughtGangWorkers, watchFrames } from './frame-watch.js';
import { forgetWorkerStart, getWorkerPool, poolStartWaitMs, poolWorkerCount } from './worker-pool.js';

/** The working-set part a chain's memory is counted under while it is open, until its workers are ended. */
export const COMPUTE_PART = 'compute';

/**
 * Where the runs measured of each phase, and what each phase's latest run
 * took of its stated time (`kernelPace`), are kept across visits. Its
 * version moves with what a run of a phase keeps and what its calls and
 * counts are: what was kept as another is not read.
 */
export const KERNEL_RUNS_STORAGE_KEY = 'cellucid:kernel-runs:v2';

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

/**
 * How a gang larger than the programs' rates were stated on slows its
 * workers: past `workers` of them, each takes longer a count by the gang's
 * size over that, to the power `power` (they share the memory's bandwidth
 * and the processor's clock). One power fits the gangs measured of two
 * processors beside the one the rates are stated on (developer doc 40, the
 * price); a gang of `workers` or fewer is priced as stated.
 */
export const STATED_CROWDING = Object.freeze({ workers: 8, power: 0.3 });

/**
 * One worker's nanoseconds a count of a phase on a gang of `workers`, by the
 * program's stated rate: a rate that says how its workers slow each other
 * (`rateOn`) says it of any gang, any other is slowed past the gang it was
 * stated on (`STATED_CROWDING`).
 *
 * @param {import('../../numerics/program.js').StatedRate} rate
 * @param {number} workers
 * @returns {number}
 */
const crowdedRate = (rate, workers) => rateOn(rate, workers) * (typeof rate === 'number' ? Math.max(1, workers / STATED_CROWDING.workers) ** STATED_CROWDING.power : 1);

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

/**
 * What a run was stated to take and what it took, in milliseconds, how much
 * of the stated time is the program's own work rather than the engine's calls
 * and the code coming up to speed, and whether it read a stream: what it says
 * of the machine's pace (`kernelPace`).
 * @typedef {{statedMs: number, ms: number, workMs: number, stream: boolean}} Pace
 */

/**
 * By a measured run's key, what the latest run of that phase on this machine
 * says of its pace. Kept and forgotten with the runs measured
 * (`measuredKernelRuns`).
 * @type {Map<string, Pace>}
 */
let paces = new Map();

/**
 * What the short measure of this machine (`measureKernelPace`) says of its
 * pace, or null: none was made. Kept and forgotten with the runs measured.
 * @type {Pace|null}
 */
let measuredPace = null;

/** A measured run's key, read: the phase it is of and the workers it ran on. */
const RUN_KEY = /^(.+)@([1-9]\d*)$/;

/** A pace as it is kept in this browser (`recallKept`), and read again. */
const keptPace = (/** @type {Pace} */ { statedMs, ms, workMs, stream }) => [statedMs, ms, workMs, stream];
const readPace = ([statedMs, ms, workMs, stream]) => ({ statedMs, ms, workMs, stream });

const machineKey = () => `${String(globalThis.navigator?.userAgent ?? '')}|${reportedCores() ?? 0}`;

/**
 * The workers a phase of `step` runs on: the step's, as many as the phase has units at most; the first alone where no
 * memory is shared and its calls run there (`numerics/program.js` `runsOnFirst`).
 */
const phaseWorkers = (step, phase, transport) => (transport === 'handed' && runsOnFirst(step.program.phases[phase]) ? 1
  : Math.min(step.members, Math.max(1, unitsOf(step.program, phase, step.S))));

const finiteNotNegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isRun = run => Array.isArray(run) && run.length === 3 && run.every(finiteNotNegative);
const isPace = pace => Array.isArray(pace) && pace.length === 4 && pace.slice(0, 3).every(value => finiteNotNegative(value) && value > 0) && typeof pace[3] === 'boolean';

/**
 * Read what this browser kept of the runs and the paces measured, once a
 * page (`forgetKernelRuns` `recall`): what was kept under another browser or
 * core count, or in a shape not known, is not read.
 */
function recallKept() {
  if (runsRecalled) return;
  runsRecalled = true;
  try {
    const saved = JSON.parse(webStorage('localStorage')?.getItem(KERNEL_RUNS_STORAGE_KEY) ?? 'null');
    if (saved?.machine !== machineKey()) return;
    if (saved.runs !== null && typeof saved.runs === 'object') {
      for (const [key, runs] of Object.entries(saved.runs)) {
        if (RUN_KEY.test(key) && Array.isArray(runs) && runs.length > 0 && runs.every(isRun)) measuredRuns[key] = runs.slice(-RUNS_KEPT);
      }
    }
    if (saved.paces !== null && typeof saved.paces === 'object') {
      for (const [key, pace] of Object.entries(saved.paces)) if (RUN_KEY.test(key) && isPace(pace)) paces.set(key, readPace(pace));
    }
    if (isPace(saved.measured)) measuredPace = readPace(saved.measured);
  } catch {
    // Kept as a convenience: without it the runs are measured again.
  }
}

/** Keep the runs and the paces measured in this browser (`recallKept`). */
function keepMeasured() {
  try {
    const kept = Object.fromEntries([...paces].map(([key, pace]) => [key, keptPace(pace)]));
    webStorage('localStorage')?.setItem(KERNEL_RUNS_STORAGE_KEY, JSON.stringify({
      machine: machineKey(), runs: measuredRuns, paces: kept, measured: measuredPace === null ? null : keptPace(measuredPace),
    }));
  } catch {
    // As above.
  }
}

/**
 * What runs measured of each phase on this machine, or null: nothing yet.
 * Kept in memory and, as a convenience across visits, in this browser's
 * storage under the browser and its cores (`recallKept`).
 *
 * @returns {Record<string, Array<[number, number, number]>>|null} By `<program>.<phase>@<workers>`, each run
 *   `[calls, count, ms]`
 */
export function measuredKernelRuns() {
  recallKept();
  return Object.keys(measuredRuns).length === 0 ? null : measuredRuns;
}

/**
 * A step of a chain as the run lays it out (`app/compute/chain.js`
 * `runChain`): the engine's request, and, for a step of a method that makes
 * one result, that result's id and the step's place among the method's own
 * steps (`recipe`).
 * @typedef {import('../../numerics/engine/chain.js').StepRequest & {recipe?: StepRecipe, streams?: Record<string, RunStream>}} RunStep
 */

/**
 * A stream of a step as a run asks for it: how the engine cuts it, and of
 * a pass of the matrix what its filler takes for a traversal and what names
 * the pass (`StreamPass`).
 * @typedef {{readMs?: (traversal: number, atMost?: boolean, runBytes?: number) => number, pass?: StreamPass}} RunStream
 */

/**
 * The result a step's run makes part of: its id (`app/compute/recipe.js`
 * `recipeId`, which tells one run of a method from another by its params,
 * cells, seed, inputs and keys) and the step's place among its method's
 * own steps.
 * @typedef {{id: string, step: number}} StepRecipe
 */

/**
 * What a run of a step whose work the data decide did
 * (`numerics/program.js` `workAtMost`): its summary, by the result it made
 * part of (`StepRecipe`). A run of that same recipe is priced at that work,
 * not at the most; one on other cells, with another seed or other inputs is
 * another result, priced at the most. Kept in memory, as the page's own.
 * @type {Map<string, Record<string, number>>}
 */
let doneWork = new Map();

/** Where `doneWork` keeps a step's run: by its result's id and its place among its method's steps. */
const doneKey = (/** @type {StepRecipe} */ recipe) => `${recipe.id}#${recipe.step}`;

/**
 * The work a run of `recipe`'s step did, where the data decide it and a run
 * of that result was made; else undefined (the most, `workOf`).
 *
 * @param {StepRecipe|null} recipe
 * @returns {Record<string, number>|undefined}
 */
const doneOf = recipe => (recipe === null ? undefined : doneWork.get(doneKey(recipe)));

/**
 * The second part of a method's chain (`app/compute/chain.js` `part`) as a
 * run of a result opened it, by that result's id: each step's params and the
 * lengths of its inputs, which the first part decided (how many genes each
 * sample kept, how many waypoints were sampled). A run of that same recipe
 * decides the same, so it is priced at them, not at the most they can be;
 * `whole`: the same part of the dataset's every cell at those, which bounded
 * it (null: the run was of every cell). Kept in memory, as `doneWork` is.
 * @type {Map<string, {steps: ReadonlyArray<PartStepMade>, whole: ReadonlyArray<PartStepMade>|null}>}
 */
let partsMade = new Map();

/** @typedef {{params: Object, inputLengths: Record<string, number>}} PartStepMade */

/** A step's params and the lengths of its inputs, as `partsMade` keeps them. */
const madeOf = steps => steps.map(({ params, inputLengths }) => ({ params, inputLengths }));

/**
 * A run opened the second part of the chain that makes result `id` (null: it makes no one result) on `steps`, bounded
 * by `whole` (`app/compute/price.js` `secondPartOf`).
 *
 * @param {string|null} id
 * @param {ReadonlyArray<PartStepMade>} steps
 * @param {ReadonlyArray<PartStepMade>|null} whole
 */
export function notePartMade(id, steps, whole) {
  if (id !== null) partsMade.set(id, { steps: madeOf(steps), whole: whole === null ? null : madeOf(whole) });
}

/**
 * The second part as a run of result `id` opened it, and the whole's that bounded it (`notePartMade`); undefined
 * before one.
 *
 * @param {string|null} id
 */
export const partMadeOf = id => (id === null ? undefined : partsMade.get(id));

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
 * one of the workers running it (`crowdedRate`), for the most units one worker
 * takes: a unit is one worker's, so a phase of eight on six workers takes as
 * long as two. Work done inside another phase's calls (`by`) is its count alone
 * (`calls` 0), shared as that phase's units are.
 *
 * @typedef {(calls: number, count: number, workers: number) => number} StatedNs
 * @param {import('../../numerics/program.js').StatedRate} rate - The program's own rate of the phase, of one worker
 * @param {'shared'|'handed'} transport
 * @param {import('../../numerics/engine/chain.js').StepPlan} step
 * @param {string} phase
 * @param {string} [by] - The phase whose calls do the work, where another's do
 * @returns {StatedNs}
 */
function statedPhase(rate, transport, step, phase, by = phase) {
  const { partial } = STATED_PHASE_NS[transport];
  const run = STATED_PHASE_NS[transport].run + (step.program.warmup[phase] ?? 0);
  const callNs = statedCallNs(transport, step.members) + unitsOf(step.program, phase, step.S) * step.program.phases[phase].partial * partial;
  const units = Math.max(1, unitsOf(step.program, by, step.S));
  return (calls, count, workers) => (calls > 0 ? run : 0) + calls * callNs + count * crowdedRate(rate, workers) * (Math.ceil(units / workers) / units);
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
 * (`engine/member.js` `Mesh`). Developer doc 40, the price, has the measurement.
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
 * runs measured on one number of workers, in milliseconds: each run placed
 * by what `stated` says it costs, and priced from the runs nearest it in
 * stated time (`utils/measured-times.js` `nearestMeasuredMs`). A shape the page ran is priced at what
 * it took; a small run's parts that do not grow with its count price small
 * runs, a large run's rate a count large ones, never a small run's time
 * read as a rate a count.
 *
 * @param {ReadonlyArray<[number, number, number]>} runs - Each `[calls, count, ms]`
 * @param {number} calls
 * @param {number} count
 * @param {number} workers
 * @param {StatedNs} stated
 * @returns {number}
 */
function shapedMs(runs, calls, count, workers, stated) {
  return nearestMeasuredMs(runs.map(([each, counted, ms]) => [stated(each, counted, workers), ms]), stated(calls, count, workers), at => at);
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
 * @param {StepRecipe|null} recipe - The result the step's run makes part of, where it makes one
 */
function noteKernelRuns(step, { phaseMs, exchanges = {}, summary }, transport, recipe) {
  measuredKernelRuns();
  if (summary !== undefined && recipe !== null && workAtMost(step.program, step.S, step.params)) doneWork.set(doneKey(recipe), summary);
  const within = workWithinOf(step.program, step.expectedS, step.params, summary);
  const hosts = new Set(within.map(({ by }) => by));
  const own = workOf(step.program, step.expectedS, step.params, summary);
  const noteOwn = ({ phase, count, calls }, ms) => {
    const workers = phaseWorkers(step, phase, transport);
    const key = `${step.program.id}.${phase}@${workers}`;
    noteRun(key, calls, count, ms);
    const rate = step.program.rates[transport][phase];
    if (rate !== undefined) notePace(key, { ...statedPaceOf(statedPhase(rate, transport, step, phase), calls, count, workers), ms, stream: readsStream(step, phase) });
  };
  // The phases that host no other's work first: a phase done inside another's calls is then taken at what this run
  // measured of it, where it ran as a phase of its own.
  for (const entry of own) if (!hosts.has(entry.phase)) noteOwn(entry, phaseMs[entry.phase]);
  const measured = runsByPhase(measuredKernelRuns());
  for (const entry of own) {
    if (!hosts.has(entry.phase)) continue;
    const pace = kernelPace(readsStream(step, entry.phase));
    let ms = phaseMs[entry.phase];
    for (const { phase, count, by } of within) {
      if (by !== entry.phase || count === 0) continue;
      const rate = step.program.rates[transport][phase];
      // A phase with no rate at all leaves the time it is in unsplit: none is kept for that phase.
      ms = rate === undefined ? NaN : ms - priceOfRuns(measured.get(`${step.program.id}.${phase}`), 0, count, phaseWorkers(step, by, transport), statedPhase(rate, transport, step, phase, by), pace, paceOf(rate)).ms;
    }
    noteOwn(entry, Math.max(0, ms));
  }
  for (const [name, { count, ms }] of Object.entries(exchanges)) {
    const bytes = step.specs[name.slice(name.indexOf(':') + 1)]?.bytes ?? 0;
    if (count > 0 && bytes > 0) noteRun(`${step.program.id}.${name}@${step.members}`, count, count * bytes, ms);
  }
  keepMeasured();
}

/**
 * Forget the measured runs, the pace and what a start of the pool's workers
 * took (tests); with `recall`, read what this browser kept of them again at
 * the next price, as a new visit does.
 *
 * @param {{recall?: boolean}} [options]
 */
export function forgetKernelRuns({ recall = false } = {}) {
  forgetWorkerStart({ recall });
  measuredRuns = {};
  paces = new Map();
  measuredPace = null;
  doneWork = new Map();
  partsMade = new Map();
  measuredEntryNs = { cells: null, genes: null };
  measuredIntakeNs = null;
  measuredSpillNs = { write: null, read: null };
  runsRecalled = !recall;
}

/** What `stated` says of a run, in milliseconds: all of it, and the program's own work in it (`Pace`). */
const statedPaceOf = (/** @type {StatedNs} */ stated, calls, count, workers) => ({ statedMs: stated(calls, count, workers) / 1e6, workMs: stated(0, count, workers) / 1e6 });

/** Whether a phase of `step` reads a stream: its time is also how the stream's blocks fell to the workers (`kernelPace`). */
const readsStream = (step, phase) => step.program.phases[phase].stream !== null;

/**
 * A run of the phase of `key` says `pace` of the machine (`kernelPace`):
 * nothing of one with no work of its own, or that the clock could not tell
 * from no time.
 *
 * @param {string} key
 * @param {Pace} pace
 */
function notePace(key, pace) {
  if (pace.workMs > 0 && pace.ms > 0 && Number.isFinite(pace.ms)) paces.set(key, pace);
}

/**
 * The short measure ran its one program (`measureKernelPace`): what its
 * phases took in all of what they were stated to. No phase is priced by it:
 * a run so small says a machine's pace, not a phase's time on a dataset.
 *
 * @param {import('../../numerics/engine/chain.js').StepPlan} step
 * @param {{phaseMs: Record<string, number>, summary?: Record<string, number>}} measured
 * @param {'shared'|'handed'} transport
 */
function noteMeasuredPace(step, { phaseMs, summary }, transport) {
  const pace = { statedMs: 0, ms: 0, workMs: 0 };
  for (const { phase, count, calls } of workOf(step.program, step.expectedS, step.params, summary)) {
    const rate = step.program.rates[transport][phase];
    if (rate === undefined) continue;
    const stated = statedPaceOf(statedPhase(rate, transport, step, phase), calls, count, phaseWorkers(step, phase, transport));
    pace.statedMs += stated.statedMs;
    pace.workMs += stated.workMs;
    pace.ms += phaseMs[phase];
  }
  if (!(pace.workMs > 0 && pace.ms > 0)) return;
  measuredPace = { ...pace, stream: false };
  keepMeasured();
}

/**
 * How long this machine takes over what the programs and the engine state,
 * as plans read it (`utils/machine.js` `kernelPace`): 1 is as stated, 2
 * twice as long; null before a first run in this browser on these cores, or
 * a short measure of it (`measureKernelPace`).
 * What a run teaches of the phases that never ran here: the median of what
 * the short measure, and each phase's latest run here, took of its stated
 * time, kept with the runs (`recallKept`). Each weighs as the root of the
 * program's own work in its stated time, so many phases stated at a few
 * milliseconds do not outweigh one that carries a run, nor one phase all
 * the others, and a phase that is mostly the engine's calls, whose time is
 * how soon the workers answered, says next to nothing: runs on a small
 * dataset leave the pace to the short measure, and a large one's outweigh
 * it. Never as the time it took, by which a phase slow for a reason of its
 * own, or by a stall, would have the most say of the machine.
 * The phases that read a stream have a pace of their own (`stream`): a
 * matrix's blocks hold few of its longest genes or rows each, so a gang
 * waits for the worker that has the longest, which says how the matrix is
 * laid out and nothing of the machine. A kind no run has said takes the
 * other's.
 *
 * @param {boolean} [stream] - Of the phases that read a stream; else of the rest, which is the machine's own
 * @returns {number|null}
 */
export function kernelPace(stream = false) {
  return measureOf('kernelPace', () => {
    recallKept();
    const said = [...paces.values(), ...(measuredPace === null ? [] : [measuredPace])];
    const own = said.filter(pace => pace.stream === stream);
    const ratios = (own.length === 0 ? said : own).map(({ statedMs, ms, workMs }) => ({ ratio: ms / statedMs, weight: Math.sqrt(workMs) })).sort((left, right) => left.ratio - right.ratio);
    const half = ratios.reduce((sum, { weight }) => sum + weight, 0) / 2;
    let below = 0;
    for (const { ratio, weight } of ratios) {
      below += weight;
      if (below >= half) return ratio;
    }
    return null;
  });
}

/** Whether nothing is left for a short measure to say of this machine's pace: one was made, or the pace is held. */
export function paceMeasured() {
  recallKept();
  return isHeld('kernelPace') || measuredPace !== null;
}

/**
 * The pace of a machine that has run nothing here (`kernelPace` null) in a
 * time said as a ceiling: about what the slowest machines measured take of
 * what the programs state (developer doc 40, the price). An expected time
 * keeps the stated one. Of a phase that says what most runs do of its most
 * work (`numerics/program.js` `StatedWork`'s `expected`), it is the pace of
 * that, or the most at the stated pace, whichever is longer: a price allows
 * for one of the two, a slow machine or the most work.
 */
export const STATED_PACE_MOST = 2;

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
 * What an entry of a pass costs the reader where it holds the pass, in
 * nanoseconds, before this page measured one: packing it once, and handing
 * it over again (unpacking it into a block and posting the block).
 */
const STATED_HELD_PASS_NS = Object.freeze({ pack: 7.5, again: 5.5 });

/** The same as this page's passes measured it, half the weight on the newest; null until one did. @type {{pack: number|null, again: number|null}} */
let measuredHeldNs = { pack: null, again: null };

/** A stream's fill packed entries, or handed some over again (`reader/matrix-pass.js` `streamMatrix`): what one of each cost the reader. */
function noteHeldPassNs({ packed = null, again = null }) {
  for (const [kind, spent] of Object.entries({ pack: packed, again })) {
    if (spent === null || !(spent.entries > 0) || !(spent.ms > 0)) continue;
    const ns = (spent.ms * 1e6) / spent.entries;
    const before = measuredHeldNs[kind];
    measuredHeldNs[kind] = before === null ? ns : (before + ns) / 2;
  }
}

/** The nanoseconds of an entry of a pass held, as plans read them (`utils/machine.js` `heldPassNs`): stated until measured. */
function heldPassNs() {
  const { pack, again } = measureOf('heldPassNs', () => measuredHeldNs) ?? { pack: null, again: null };
  return { pack: pack ?? STATED_HELD_PASS_NS.pack, again: again ?? STATED_HELD_PASS_NS.again };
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

/** One worker's pace on a number of workers as phase rate `rate` states it (`crowdedRate`); even where it states none. */
const paceOf = rate => (rate === undefined ? evenPace : workers => crowdedRate(rate, workers));

/**
 * A time on `workers` workers, a number never run, from the times of the
 * same run priced on the numbers that were (`measured`, each `[workers,
 * ms]`): from two or more, a part every run has and a part divided among
 * the workers, fitted to them (least squares, neither part below 0); from
 * one, that time divided among the workers. Each worker's pace on a number
 * of workers is the phase's stated rate there (`crowdedRate`): a phase whose
 * workers slow each other is fitted at the pace of one alone, and its time
 * on `workers` slowed as they slow it.
 *
 * @param {Array<[number, number]>} measured
 * @param {number} workers
 * @param {(workers: number) => number} paceOn - One worker's nanoseconds a count on that many (`crowdedRate`)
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
 * (`acrossWorkers`); from none, as stated, at the pace this machine ran
 * other phases (`kernelPace`).
 *
 * @param {Array<[number, ReadonlyArray<[number, number, number]>]>|undefined} measured - Each `[workers, runs]`
 * @param {number} calls
 * @param {number} count
 * @param {number} workers
 * @param {StatedNs} stated
 * @param {number|null} pace - `kernelPace`
 * @param {(workers: number) => number} [paceOn] - One worker's pace on a number of workers (`acrossWorkers`)
 * @returns {{ms: number, estimated: boolean}}
 */
function priceOfRuns(measured, calls, count, workers, stated, pace, paceOn = evenPace) {
  if (measured === undefined) return { ms: ((pace ?? 1) * stated(calls, count, workers)) / 1e6, estimated: true };
  const own = measured.find(([ran]) => ran === workers);
  if (own !== undefined) return { ms: shapedMs(own[1], calls, count, workers, stated), estimated: false };
  return { ms: acrossWorkers(measured.map(([ran, runs]) => [ran, shapedMs(runs, calls, count, ran, stated)]), workers, paceOn), estimated: true };
}

/**
 * What one byte of a spilled output stream costs before this page measured
 * one, in nanoseconds: the store's writing it (`write`: into the
 * origin-private file system, through a synchronous access handle) and
 * reading it back for a stream (`read`: into blocks, posted on to the
 * gang), from a profile on disk (developer doc 40, the trajectory's numerics, has the measurement).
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

/** The bytes a planned step's entries of stream `name` would take, kept (`numerics/program.js` `keptOf`): none of one it keeps none of. */
const keepsOf = (step, name) => keptBytesSaid(step.program, name, step.S, step.params) ?? { least: 0, most: 0, expected: 0, whole: false };

/** The share of stream `name`'s first traversal a planned step is expected to keep in the room it is given, and its bytes. */
function keptShareOf(step, name) {
  const { keep } = step.streams[name];
  return keep === 0 ? 0 : Math.min(1, keep / keepsOf(step, name).expected);
}
const keptBytesIn = (step, name) => Math.min(step.streams[name].keep, keepsOf(step, name).expected);

/**
 * The traversals of each stream of a step that read it from whoever fills
 * it: every one, or the first of a stream its slots hold whole or whose
 * entries it keeps, every one. How much the entries it keeps take is known
 * once they are read: `reads` is of the most they can take, `fewestReads` of
 * the least, and the time between the two is of what is expected
 * (`keptShareOf`).
 *
 * @param {import('../../numerics/engine/chain.js').StepPlan} step
 * @returns {Record<string, {traversals: number, fewest: number, reads: number, fewestReads: number}>} `fewest`,
 *   `fewestReads`: as many where a later traversal depends on what the earlier found and is not made
 */
function streamReadsOf(step) {
  return Object.fromEntries(Object.keys(step.streams).filter(name => step.layout.streams[name].source !== 'output').map(name => {
    const stream = step.program.streams[name];
    const traversals = stream.traversals(step.S, step.params);
    const fewest = Math.min(traversals, stream.fewest(step.S, step.params));
    // Read in place, every block is in the arena already: no traversal reads it from anyone.
    if (step.layout.streams[name].source === 'linked') return [name, { traversals, fewest, reads: 0, fewestReads: 0 }];
    const resident = isResident(step.streams[name], step.streamSlots[name]);
    const { keep } = step.streams[name];
    const { least, most } = keepsOf(step, name);
    const once = (/** @type {number} */ bytes, /** @type {number} */ times) => (resident || (keep > 0 && keep >= bytes) ? Math.min(1, times) : times);
    return [name, { traversals, fewest, reads: once(most, traversals), fewestReads: once(least, fewest) }];
  }));
}

/**
 * The pass of a matrix a stream reads, as the run names it (`app/compute/chain.js` `runChain`), for the reader to hold
 * between its readings.
 *
 * @typedef {Object} StreamPass
 * @property {string} name - One for every stream of the run that reads the same blocks
 * @property {number} readers - Those streams: of this chain, and of another the run opens (a second part's)
 * @property {boolean} first - Whether no step before this one reads it
 * @property {number} entries
 * @property {number} packedBytes - What it holds packed whole, at most
 * @property {boolean} exact - Whether it holds just that
 * @property {boolean} fetches - Whether a reading after the first downloads it again
 */

/** The pass stream `name` of a step asked as `request` reads (`StreamPass`), or null: it is no pass of a matrix. */
const passOf = (/** @type {RunStep} */ request, /** @type {string} */ name) => request.streams?.[name]?.pass ?? null;

/** The share of `pass` the reader holds, at least, as `holds` gives it (0: a stream of no pass, or one not held). */
function heldShareOf(pass, holds) {
  const bytes = pass === null ? 0 : holds.get(pass.name) ?? 0;
  return bytes === 0 ? 0 : Math.min(1, bytes / pass.packedBytes);
}

/**
 * What the reader takes for traversal `t` of a stream it fills, in the order
 * its blocks come: those it holds, a share `held` of them, handed over again
 * in `heldMs`; then the rest, read in `readMs` as its request says, with the
 * packing of what it will hold beside a pass's first reading. The step keeps
 * `kept` of its own first traversal (`keptShareOf`), and no later one asks for
 * that. What the reader holds and what the step keeps are both the pass's
 * first blocks. `atMost`: for a time said as a ceiling; `runBytes`: what the
 * run holds, which leaves the page's memory less for what it fetched.
 *
 * @returns {{held: number, heldMs: number, readMs: number}}
 */
function passReads(stream, t, holds, atMost, runBytes, kept) {
  const readMs = stream?.readMs?.(t, atMost, runBytes) ?? 0;
  const pass = stream?.pass ?? null;
  const share = heldShareOf(pass, holds);
  const own = t === 0 ? 0 : kept;
  if (share === 0) return { held: 0, heldMs: 0, readMs: (1 - own) * readMs };
  const { pack, again } = heldPassNs();
  if (pass.first && t === 0) return { held: 0, heldMs: 0, readMs: readMs + (share * pass.entries * pack) / 1e6 };
  const over = Math.max(0, share - own);
  return { held: over === 0 ? 0 : over / (1 - own), heldMs: (over * pass.entries * again) / 1e6, readMs: (1 - Math.max(share, own)) * readMs };
}

/**
 * The traversals of a step's streams, together, that read one from its
 * source: those that read it from whoever fills it (`streamReadsOf`), but of
 * a pass the reader holds whole only the pass's first.
 */
function sourceReadsOf(step, request, holds) {
  let reads = 0;
  let fewestReads = 0;
  for (const [name, stream] of Object.entries(streamReadsOf(step))) {
    const pass = passOf(request, name);
    const most = heldShareOf(pass, holds) < 1 ? Infinity : pass.first ? 1 : 0;
    reads += Math.min(most, stream.reads);
    fewestReads += Math.min(most, stream.fewestReads);
  }
  return { reads, fewestReads };
}

/**
 * The time of one step on its workers, and whether any of it is an estimate
 * (a phase not measured here on the workers it would run on): null when a
 * phase has no rate at all.
 *
 * A step that reads a stream overlaps its kernels with the reader: each
 * traversal takes the longer of its share of the phases that read the
 * stream and the reader's time for it (what the step's request says of
 * its stream, `readMs`), and the phases that read no stream add their own,
 * as do its exchanges of owned state. Of a pass the reader holds in part,
 * the blocks held come first and the rest are read after them, so each of
 * the two takes the longer of its own (`passReads`). A
 * traversal of a stream the step holds resident reads nothing, nor one of
 * what the step keeps of it: its kernels' share alone. A phase is
 * priced from its runs measured, by its calls and its count
 * (`priceOfRuns`), each call's barrier among them, so a block costs nothing
 * beside its call. The work of a phase done inside another's calls
 * (`workWithinOf`) is that phase's count on the other's workers, part of
 * the other's time.
 *
 * @param {Object} step - A step of the plan
 * @param {RunStep} request - What the step was asked as
 * @param {Map<string, Array<[number, ReadonlyArray<[number, number, number]>]>>} measured - `runsByPhase`
 * @param {'shared'|'handed'} transport - How the run's arrays would cross threads: a program states its rates for each
 * @param {ReadonlyMap<string, number>} holds - The passes the reader holds for the run (`passesHeld`)
 * @param {boolean} atMost - Whether the run's time is said as a ceiling (`ChainPrice.upTo`)
 * @param {number} runBytes - The most the run holds (`ChainPrice.mostBytes`)
 * @param {boolean} [usual] - The time of what most runs do instead, where a phase says it beside its most work (`expected`)
 * @returns {{ms: number|null, estimated: boolean, traversals: number, reads: number, fewestReads: number, againShare: number}}
 *   `traversals`: of its streams, together, at most; `reads`: those that read a stream from its source (`sourceReadsOf`);
 *   `fewestReads`: as many, where a later traversal depends on what the earlier found and is not made; `againShare`: the
 *   share of its pass a traversal after the pass's first reads from there (0: the reader holds it all, or the step
 *   keeps it)
 */
function stepTime(step, request, measured, transport, holds, atMost, runBytes, usual = false) {
  let streamMs = 0;
  let otherMs = 0;
  let estimated = false;
  const streams = streamReadsOf(step);
  const names = Object.keys(streams);
  const traversals = names.reduce((sum, name) => sum + streams[name].traversals, 0);
  const { reads, fewestReads } = sourceReadsOf(step, request, holds);
  const againShare = Math.max(0, ...names.filter(name => passOf(request, name) !== null).map(name => 1 - Math.max(heldShareOf(passOf(request, name), holds), keptShareOf(step, name))));
  const answer = ms => ({ ms, traversals, reads, fewestReads, againShare });
  // Each phase's own calls and work on its own workers, and the work of a phase done inside another's calls on the
  // other's (it makes no call of its own); where the data decide it, what the latest run of the recipe did.
  const done = doneOf(request.recipe ?? null);
  /** @type {Array<{phase: string, count: number, calls: number, by: string, expected?: number}>} */
  const work = [
    ...workOf(step.program, step.expectedS, step.params, done).map(entry => ({ ...entry, by: entry.phase })),
    ...workWithinOf(step.program, step.expectedS, step.params, done).map(({ phase, count, by }) => ({ phase, count, calls: 0, by })),
  ];
  /** What this machine's runs say of a phase it has not run, and that in a time said as a ceiling. */
  const paceFor = stream => {
    const learnt = kernelPace(stream);
    return { learnt, pace: learnt ?? (atMost ? STATED_PACE_MOST : null) };
  };
  for (const { phase, count, calls, by, expected } of work) {
    // A phase with no work in this run (a branch the run does not take) costs nothing and asks for no rate.
    if (count === 0 && calls === 0) continue;
    const rate = step.program.rates[transport][phase];
    const runs = measured.get(`${step.program.id}.${phase}`);
    if (rate === undefined && runs === undefined) return { ...answer(null), estimated: true };
    const { learnt, pace } = paceFor(readsStream(step, by));
    const pricedAt = (counted, at) => priceOfRuns(runs, calls, counted, phaseWorkers(step, by, transport), rate === undefined ? countAlone : statedPhase(rate, transport, step, phase, by), at, paceOf(rate));
    // The most work at the stated pace, or what most runs do of it on a slow machine: one of the two (`STATED_PACE_MOST`).
    const priced = expected === undefined ? [pricedAt(count, pace)] : usual ? [pricedAt(expected, pace)] : [pricedAt(count, learnt), pricedAt(expected, pace)];
    const ms = Math.max(...priced.map(each => each.ms));
    if (priced[0].estimated) estimated = true;
    if (step.program.phases[by].stream === null) otherMs += ms;
    else streamMs += ms;
  }
  // An exchange of owned state is no phase and reads no stream: each time the plan makes it, and its bytes each time.
  // Nothing moves on shared memory, where every part is in place, nor in a gang of one.
  if (transport === 'handed' && step.members > 1) {
    for (const { exchange, buffer, count } of exchangesOf(step.program, step.S, step.params)) {
      if (count === 0) continue;
      const priced = priceOfRuns(measured.get(`${step.program.id}.${exchange}:${buffer}`), count, count * step.specs[buffer].bytes, step.members, statedExchange(transport), paceFor(false).pace);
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
  if (most === 0) return { ...answer(Math.max(streamMs + otherMs, writeMs)), estimated };
  let ms = otherMs;
  for (let t = 0; t < most; t++) {
    const reading = names.filter(name => t < streams[name].reads).map(name => (step.streamsFrom[name] !== undefined
      ? { held: 0, heldMs: 0, readMs: spillReadMs(name) }
      : passReads(request.streams?.[name], t, holds, atMost, runBytes, keptShareOf(step, name))));
    const sumOf = (/** @type {'held'|'heldMs'|'readMs'} */ part) => reading.reduce((sum, each) => sum + each[part], 0);
    const held = reading.length === 0 ? 0 : sumOf('held') / reading.length;
    const kernelMs = streamMs / most;
    ms += Math.max(held * kernelMs, sumOf('heldMs')) + Math.max((1 - held) * kernelMs, sumOf('readMs'));
  }
  return { ...answer(Math.max(ms, writeMs)), estimated };
}

// ---------------------------------------------------------------------------
// The price
// ---------------------------------------------------------------------------

/**
 * What starting one worker of the pool takes before this page started
 * them, in milliseconds: a pool waits for a frame of the page between two
 * starts (`worker-pool.js` `_startOneAFrame`; one due already comes at once),
 * and each worker loads its script (the bundle, one file) and answers, so a
 * start of the pool measures about a frame of a shown page a worker.
 * Developer doc 40, the price, has the measurement.
 */
export const STATED_WORKER_START_MS = 17.5;

/**
 * What a chain opened `opensAfterMs` from now waits for the pool's workers
 * to start (its first run, the first after its idle workers ended, or one
 * opened while the workers the chain before it ended at its close are
 * started again): nothing while they run; a start under way, what is left
 * of it by then; one not started, all of it. A start takes what this
 * page's latest such start took a worker, else what one took a worker on
 * this machine, else `STATED_WORKER_START_MS` a worker
 * (`worker-pool.js` `poolStartWaitMs`).
 *
 * @param {number} opensAfterMs
 */
function poolStartMs(opensAfterMs) {
  return poolStartWaitMs(opensAfterMs, STATED_WORKER_START_MS) ?? 0;
}

/**
 * @template T
 * @typedef {import('../analysis/shared/concurrency-utils.js').Steps<T>} Steps
 */

/** What of the allowance a chain may hold: what the rest of the working set leaves of it. */
export function roomBytes(ownBytes) {
  return Math.max(0, memoryAllowanceBytes() - (workingSetBytes() - ownBytes));
}

/**
 * What a rung of `heldPlan` answers: the plan with what it took, the steps
 * as they are then asked for, and whether it took all it may (`all`: the
 * room left nothing out).
 *
 * @typedef {{plan: ReturnType<typeof planChain>, steps: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>, all: boolean}} Rung
 */

/**
 * `steps` with room for the entries each step keeps of its streams
 * (`numerics/program.js` `keptOf`): the most they can take, or what the plan
 * leaves of the room where that is less; of a stream kept whole or not at all
 * (`whole`), no less than what is expected of them.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {ReturnType<typeof planChain>} plan - `steps` planned
 * @param {Parameters<typeof planChain>[1]} how
 * @param {(plan: ReturnType<typeof planChain>) => number} leftBy - What a plan leaves of the room (below 0: it may not be taken)
 * @param {ReadonlyMap<string, number>|null} allowed - The most of each stream's it may keep (`streamKey`; null: all of any)
 * @returns {Steps<Rung>}
 */
function* keptPlan(steps, plan, how, leftBy, allowed) {
  let kept = { plan, steps };
  let all = true;
  for (const [at, step] of plan.steps.entries()) {
    for (const name of filledStreamsOf(step)) {
      const { most: taken, expected, whole } = keepsOf(step, name);
      const most = Math.min(taken, allowed === null ? Infinity : allowed.get(streamKey(at, step, name)) ?? 0);
      const least = whole ? expected : 1;
      if (most < least || most === 0) continue;
      const base = kept.steps;
      const keeping = function* keeping(/** @type {number} */ keep) {
        const asked = base.map((each, k) => (k !== at ? each : { ...each, streams: { ...each.streams, [name]: { ...each.streams?.[name], keep } } }));
        const trial = planChain(asked, how);
        yield;
        return { left: trial === null ? -1 : leftBy(trial), kept: { plan: /** @type {ReturnType<typeof planChain>} */ (trial), steps: asked } };
      };
      let tried = yield* keeping(most);
      if (tried.left < 0) {
        all = false;
        // Beside what finds it again (a byte kept says its bytes), and what whole pages of the workers' arenas may add.
        const room = Math.min(most, (yield* keeping(1)).left - step.members * ARENA_PAGE_BYTES);
        if (room < least) continue;
        tried = yield* keeping(room);
      }
      if (tried.left >= 0) kept = tried.kept;
    }
  }
  return { ...kept, all };
}

/**
 * `steps` with each stream a step reads on more than one traversal held
 * resident (its slots holding a whole traversal) where the chain, with the
 * passes the reader then still holds for it, fits (`fits`) on `workers` workers: a
 * stream that saves more blocks read again first. The chain's held bytes
 * count all of it (once on shared memory; handed over, every member's
 * shares), the count the price and the memory model take too. A stream
 * whose slots the caller said is as said, and one `allowed` does not name
 * (`streamKey`) is read on every traversal.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {ReturnType<typeof planChain>} plan - `steps` planned
 * @param {Parameters<typeof planChain>[1]} how
 * @param {(plan: ReturnType<typeof planChain>, steps: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>) => boolean} fits -
 *   Whether a plan of those steps may be taken (`heldPlan`)
 * @param {ReadonlySet<string>|null} allowed - The streams it may hold (null: any)
 * @returns {Steps<Rung>}
 */
function* residentPlan(steps, plan, how, fits, allowed) {
  const candidates = [];
  plan.steps.forEach((step, at) => {
    for (const [name, { traversals, reads }] of Object.entries(streamReadsOf(step))) {
      // Read on one traversal, held already (its slots hold a traversal), or held as the caller said: as it is; and one
      // whose entries the step keeps, in less.
      // A stream read of an output stream the chain spills is cut as that stream is, and may still be held here.
      // A stream of no blocks has nothing to hold (`residentSlotsOf`).
      const slots = residentSlotsOf(step.streams[name]);
      if (traversals < 2 || reads < traversals || slots === null || steps[at].streams?.[name]?.slots !== undefined || step.streams[name].keep > 0) continue;
      if (allowed !== null && !allowed.has(streamKey(at, step, name))) continue;
      candidates.push({ at, name, slots, saved: (traversals - 1) * slots });
    }
  });
  candidates.sort((left, right) => right.saved - left.saved || left.at - right.at);
  let held = { plan, steps };
  let all = true;
  for (const { at, name, slots } of candidates) {
    const asked = held.steps.map((step, k) => (k !== at ? step : { ...step, streams: { ...step.streams, [name]: { ...step.streams[name], slots } } }));
    const trial = planChain(asked, how);
    yield;
    if (trial !== null && fits(trial, asked)) held = { plan: trial, steps: asked };
    else all = false;
  }
  return { ...held, all };
}

/**
 * The passes the reader holds packed for a plan (module overview), each in
 * `left` bytes at most, all together: those whose later readings would
 * download again, and those the run reads again in less time from there than
 * from their source, packing them included; the ones that save most first. A
 * share of the cells holds what every cell's plan does (`allowed`), whatever
 * its own times say. A pass another chain of the run reads too (a second
 * part's, `StreamPass.readers`) is read again there, once at least.
 *
 * @param {ReturnType<typeof planChain>} plan
 * @param {ReadonlyArray<RunStep>} steps - As it was planned
 * @param {number} left
 * @param {ReadonlyMap<string, number>|null} allowed - The most of each it may hold (null: as many bytes as it takes)
 * @returns {Map<string, number>} By pass (`StreamPass.name`), the bytes it may hold
 */
function passesHeld(plan, steps, left, allowed) {
  /** @type {Map<string, {pass: StreamPass, elsewhere: number, again: number, againMs: number, onceMs: number, first: boolean}>} */
  const read = new Map();
  plan.steps.forEach((step, at) => {
    for (const [name, { reads }] of Object.entries(streamReadsOf(step))) {
      const pass = passOf(steps[at], name);
      if (pass === null) continue;
      const own = read.get(pass.name) ?? { pass, elsewhere: pass.readers, again: 0, againMs: 0, onceMs: 0, first: false };
      read.set(pass.name, own);
      // Its first reading is of its source; every later one is priced as a reading after it, of what the step keeps none.
      const again = (pass.first || reads === 0 ? 0 : 1) + Math.max(0, reads - 1) * (1 - keptShareOf(step, name));
      own.onceMs = steps[at].streams?.[name]?.readMs?.(pass.first ? 1 : 0) ?? 0;
      own.elsewhere--;
      own.again += again;
      own.againMs += again * own.onceMs;
      own.first ||= pass.first;
    }
  });
  const ns = heldPassNs();
  const candidates = [...read.values()].map(({ pass, elsewhere, again, againMs, onceMs, first }) => ({
    pass, later: again + elsewhere, saved: againMs + elsewhere * onceMs - (pass.entries * ((again + elsewhere) * ns.again + (first ? ns.pack : 0))) / 1e6,
  })).filter(({ pass, later, saved }) => later > 0 && (allowed !== null || pass.fetches || saved > 0)).sort((one, other) => other.saved - one.saved);
  const holds = new Map();
  let free = left;
  for (const { pass: { name, packedBytes } } of candidates) {
    const bytes = Math.max(0, Math.min(packedBytes, free, allowed === null ? Infinity : allowed.get(name) ?? 0));
    if (bytes === 0) continue;
    holds.set(name, bytes);
    free -= bytes;
  }
  return holds;
}

/** The bytes of the passes held, together. */
const heldPassBytes = holds => [...holds.values()].reduce((sum, bytes) => sum + bytes, 0);

/**
 * `steps` with each output stream they spill held instead (its slots for
 * every block, read in place by every later step that reads it) where the
 * chain then still fits (`fits`) on `workers` workers: the largest first. An output stream whose slots the caller said
 * is as said, and one `allowed` does not name (`streamKey`) is spilled.
 * Handed over, its slots are in every member's arena, which the chain's
 * held bytes count.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {ReturnType<typeof planChain>} plan - `steps` planned
 * @param {Parameters<typeof planChain>[1]} how
 * @param {(plan: ReturnType<typeof planChain>) => boolean} fits - Whether a plan may be taken (`roomPlan`)
 * @param {ReadonlySet<string>|null} allowed - The output streams it may hold (null: any)
 * @returns {Steps<Rung>}
 */
function* outputsHeldPlan(steps, plan, how, fits, allowed) {
  const candidates = [];
  plan.steps.forEach((step, at) => {
    for (const [name, held] of Object.entries(step.outputStreams)) {
      // A step that reads it with slots of its own as the caller said reads it filled, so it stays spilled.
      const readersSaySlots = steps.some(later => Object.values(later.streams ?? {}).some(cut => 'from' in cut && cut.from.step === at && cut.from.stream === name && cut.slots !== undefined));
      // One of no blocks writes nothing to hold (`residentSlotsOf`).
      const slots = residentSlotsOf(step.streams[name]);
      if (!held && slots !== null && !readersSaySlots && steps[at].streams?.[name]?.slots === undefined && (allowed === null || allowed.has(streamKey(at, step, name)))) candidates.push({ at, name, slots, bytes: rowsBytesOf(step, name) });
    }
  });
  candidates.sort((left, right) => right.bytes - left.bytes || left.at - right.at);
  let held = { plan, steps };
  let all = true;
  for (const { at, name, slots } of candidates) {
    const asked = held.steps.map((step, k) => (k !== at ? step : { ...step, streams: { ...step.streams, [name]: { ...step.streams?.[name], slots } } }));
    const trial = planChain(asked, how);
    yield;
    if (trial !== null && fits(trial)) held = { plan: trial, steps: asked };
    else all = false;
  }
  return { ...held, all };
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

/** By stream (`streamKey`), the room a plan gives for the entries its steps keep (`keptPlan`), in bytes. */
const keepsByKey = plan => new Map(plan.steps.flatMap((step, at) => Object.entries(step.streams).filter(([, { keep }]) => keep > 0).map(([name, { keep }]) => [streamKey(at, step, name), keep])));

/**
 * What of the matrix and of the output streams a plan may hold: the choices of the largest share's plan, which bound a
 * smaller one's (`planFor`).
 *
 * @typedef {{streams: ReadonlySet<string>, keeps: ReadonlyMap<string, number>, passes: ReadonlyMap<string, number>}} Allowed -
 *   `streams`: those held (`heldKeysOf`); `keeps`: the room for what the steps keep (`keepsByKey`); `passes`: the bytes of
 *   each pass held (`passesHeld`)
 */

/**
 * A plan with what the run holds for it.
 *
 * @typedef {{plan: ReturnType<typeof planChain>, requests: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>,
 *   holds: Map<string, number>}} Held - `requests`: the steps as it was planned; `holds`: the passes the reader holds
 *   (`passesHeld`)
 */

/**
 * The plan of `steps` the room holds, on `most` workers at most: on the
 * most workers whose plan fits it, with what the room holds beside it
 * (`heldPlan`), in the same kind of memory, where `allowed` names it (null:
 * any). Where those workers would be over sooner with more held, fewer leave
 * more room (handed over, each holds an arena of its own): the plan is then
 * the one that is over soonest. Fewer are tried in the order of the least
 * time each may take (`leastMs`), as long as that is less than the soonest's.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {{transport: 'shared'|'handed', room: number, bytesOf: (plan: ReturnType<typeof planChain>) => number, most: number, allowed: Allowed|null, made: SharesMade, fitOnly?: boolean}} how -
 *   `bytesOf`: what a plan holds, with the reader's fills beside it; `made`: the streams' shares made for the plans tried before (`planFor`'s);
 *   `fitOnly`: asked only whether the room holds a plan, so the first that fits answers and none sooner is looked for
 * @returns {Steps<Held & {workers: number, fit: boolean}>}
 *   `workers`: the most any step may run on (a program may take fewer: `plan.members`); `fit`: whether the room holds it
 */
function* roomPlan(steps, { transport, room, bytesOf, most, allowed, made, fitOnly = false }) {
  const measured = runsByPhase(measureOf('kernelRuns', measuredKernelRuns));
  const msOf = (/** @type {Held} */ held) => timesOf(held, measured, transport).reduce((sum, step) => (sum === null || step.ms === null ? null : sum + step.ms), 0);
  /** The plan on `workers`, with what the room holds beside it, and its time (null: a program states no rate); null where it does not fit. */
  const planOn = function* planOn(/** @type {number} */ workers) {
    const how = { transport, workers, made, within: room };
    const plan = planChain(steps, how);
    yield;
    if (plan === null || bytesOf(plan) > room) return null;
    const held = yield* heldPlan(steps, plan, how, trial => (trial.wide === plan.wide ? room - bytesOf(trial) : -1), allowed);
    return { ...held, workers, fit: true, ms: msOf(held) };
  };
  /** The least time a plan on `workers` may take: with all that `within` bytes hold beside its arenas alone. */
  const leastMs = function* leastMs(/** @type {number} */ workers, within = Infinity) {
    const how = { transport, workers, sketch: true };
    const sketch = planChain(steps, how);
    yield;
    return sketch.heldBytes > within ? Infinity : msOf(yield* heldPlan(steps, sketch, how, trial => within - trial.heldBytes, allowed));
  };
  let workers = most;
  let soonest = yield* planOn(workers);
  while (soonest === null && workers > 1) soonest = yield* planOn(--workers);
  // On one worker it is planned whatever it holds: the plan of a run that fits on none.
  if (soonest === null) return { plan: planChain(steps, { transport, workers, made }), requests: steps, holds: new Map(), workers, fit: false };
  // Where the room left nothing out, fewer workers leave more of it for nothing.
  if (fitOnly || soonest.ms === null || soonest.all || soonest.ms <= (yield* leastMs(workers))) return soonest;
  const fewer = [];
  while (--workers >= 1) fewer.push({ workers, least: yield* leastMs(workers, room) });
  fewer.sort((one, other) => one.least - other.least || other.workers - one.workers);
  for (const { workers: on, least } of fewer) {
    if (least >= soonest.ms) break;
    const held = yield* planOn(on);
    if (held !== null && held.ms < soonest.ms) soonest = held;
  }
  return soonest;
}

/** The time of each step of a plan (`stepTime`), which holds `mostBytes`, or what it is planned at; `atMost`: said as a ceiling. */
function timesOf({ plan, requests, holds, bounded = false, mostBytes = plan.heldBytes + heldPassBytes(holds) }, measured, transport, atMost = ceilingsOf({ plan, requests, bounded }).some(Boolean)) {
  return plan.steps.map((step, at) => stepTime(step, requests[at], measured, transport, holds, atMost, mostBytes));
}

/**
 * `plan` with what the run holds for it, one ladder in the order of what
 * each rung saves a byte: each output stream it would spill
 * (`outputsHeldPlan`), the entries its steps keep of their streams
 * (`keptPlan`), each pass it reads more than once packed on the
 * reader (`passesHeld`), and each stream it reads more than once resident
 * (`residentPlan`), taken only where what is left holds the passes still
 * read more than once as well. `all`: the room left none of it out.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {ReturnType<typeof planChain>} plan
 * @param {Parameters<typeof planChain>[1]} how
 * @param {(plan: ReturnType<typeof planChain>) => number} leftBy - What a plan leaves of the room (below 0: it may not be taken)
 * @param {Allowed|null} allowed
 * @returns {Steps<Held & {all: boolean}>}
 */
function* heldPlan(steps, plan, how, leftBy, allowed) {
  const streams = allowed?.streams ?? null;
  const passes = allowed?.passes ?? null;
  const spills = yield* outputsHeldPlan(steps, plan, how, trial => leftBy(trial) >= 0, streams);
  const kept = yield* keptPlan(spills.steps, spills.plan, how, leftBy, allowed?.keeps ?? null);
  const held = yield* residentPlan(kept.steps, kept.plan, how, (trial, asked) => leftBy(trial) >= heldPassBytes(passesHeld(trial, asked, Infinity, passes)), streams);
  const holds = passesHeld(held.plan, held.steps, leftBy(held.plan), passes);
  const all = spills.all && kept.all && held.all && heldPassBytes(holds) === heldPassBytes(passesHeld(held.plan, held.steps, Infinity, passes));
  return { plan: held.plan, requests: held.steps, holds, all };
}

/**
 * The plan a price takes of steps whose lengths are the most they can be,
 * before a first part has made them: one no run of them does more work,
 * reads more or holds more than, whatever the lengths turn out to be.
 *
 * Planned at the lengths made, the run takes the most workers the room
 * then holds, or fewer where those are over sooner (`roomPlan`), and holds
 * its streams where the room is left: with shorter lengths it may take more
 * workers than at the most, so more bytes in all, and read again a stream
 * that fewer would have held. So
 *
 * - where the room holds even the largest plan at the most (every worker,
 *   every stream and pass held), the run opens on it whatever the lengths:
 *   it is the plan;
 * - else its time and reads are of the fewest workers the run opens on (the
 *   room's at the most) with no stream held, and its bytes (`mostBytes`)
 *   those of the largest plan, or the room where that is less, which no run
 *   passes. What the steps keep and a pass held count in what the room
 *   leaves only where those are every worker and the plan spills nothing:
 *   shorter lengths then leave them more, and in every other case they may
 *   leave them nothing.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {{transport: 'shared'|'handed', room: number, bytesOf: (plan: ReturnType<typeof planChain>) => number, most: number,
 *   allWorkers: number, made: SharesMade}} how - `most`: the most workers its time may count
 *   on; `allWorkers`: the most the run may open on
 * @returns {Steps<Held & {mostBytes: number, largest: Held}>}
 */
function* ceilingPlan(steps, { transport, room, bytesOf, most, allWorkers, made }) {
  const how = { transport, workers: allWorkers, made, within: Infinity };
  const top = yield* heldPlan(steps, planChain(steps, how), how, () => Infinity, null);
  const topBytes = bytesOf(top.plan) + heldPassBytes(top.holds);
  if (most === allWorkers && topBytes <= room) return { ...top, mostBytes: topBytes, largest: top };
  let plan = null;
  let workers = most + 1;
  while (workers > 1 && (plan === null || bytesOf(plan) > room)) {
    workers--;
    plan = planChain(steps, { transport, workers, made, within: workers > 1 ? room : Infinity });
    yield;
  }
  const spills = plan.steps.some(step => Object.values(step.outputStreams).includes(false));
  if (workers !== allWorkers || spills) return { plan, requests: steps, holds: new Map(), mostBytes: Math.max(bytesOf(plan), Math.min(room, topBytes)), largest: top };
  const { wide } = plan;
  const kept = yield* keptPlan(steps, plan, { transport, workers, made, within: room }, trial => (trial.wide === wide ? room - bytesOf(trial) : -1), null);
  const holds = passesHeld(kept.plan, kept.steps, room - bytesOf(kept.plan), null);
  return { plan: kept.plan, requests: kept.steps, holds, mostBytes: Math.max(bytesOf(kept.plan) + heldPassBytes(holds), Math.min(room, topBytes)), largest: top };
}

/**
 * The most workers a gang of `steps` runs on where each makes WebAssembly
 * memories of its own (`MEMORIES_A_PAGE`): handed over, its arena where a
 * step is a WebAssembly program, and the memory a JavaScript program's
 * kernels run on (`tileKernels`). On shared memory a gang has one of each,
 * whatever its size (`numerics/engine/layout.js`).
 */
function memoryWorkers(steps, transport) {
  const each = transport === 'shared' ? 0 : Number(steps.some(({ program }) => program.wasm)) + Number(steps.some(({ program }) => program.tileKernels));
  return each === 0 ? Infinity : Math.floor((2 * MEMORIES_A_PAGE) / 3 / each);
}

/**
 * The plan of `steps`, with why it may not fit. Some of its lengths may not
 * be what a step will make (a second part's, planned before its first has
 * run): `bounded`, they are the most it can, so it is planned as a ceiling
 * (`ceilingPlan`); `atLeast`, they are the least, so it is planned as a run
 * of those, which no run takes less than.
 *
 * **A share never holds more than a larger share.** On handed-over buffers
 * every worker holds an arena of its own, so a plan on more workers holds about
 * as many times the bytes; and a stream held (resident, or an output stream
 * not spilled) is bytes held for time saved. Each is taken where the room
 * holds it, so planned share by share against the room, a larger share
 * would take fewer of them and hold less than a smaller one. So the
 * choices are the plan's of the largest share, `whole` (the same chain on
 * every cell of the dataset): a share runs on the workers the whole's plan
 * runs on, at most, and holds only the streams and as much of a pass as it
 * holds (`Allowed`).
 * Under one set of choices every count grows with the cells, so a smaller
 * share's time, bytes and reads are never more than a larger one's; the
 * whole runs as it would alone. Without `whole` (the chain is of every
 * cell), the plan is the room's alone (`roomPlan`), and so it is where the
 * whole fits the room on no number of workers: a dataset too large to run
 * whole here has no plan to bound its shares by, and each share takes the
 * most workers and streams its own memory allows, so a smaller share may
 * hold more than a larger one there, or read its source more often where its
 * workers leave less room to keep it, and nowhere else.
 *
 * **The reader's fills beside it.** What the reader holds while it hands
 * a step its inputs is held beside the chain's arena, and follows from the
 * plan: the inputs each step is handed, and the members a stream's blocks
 * are posted to. So each plan tried is judged with the fills of that
 * plan itself (`beside`, `app/compute/price.js` `fillsBeside`), and the
 * plan of `whole` with its own (`wholeBeside`): a plan that fits is found
 * wherever there is one. The engine's own limit is of the chain alone.
 *
 * **In steps.** Planning a chain takes time that grows with its steps and
 * their streams' blocks, so it is written as steps of work, one for each
 * plan tried, and the page's thread runs it in slices.
 *
 * @param {ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>} steps
 * @param {{ownBytes?: number, bounded?: boolean, atLeast?: boolean, whole?: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>|null,
 *   beside?: FillsBeside|null, wholeBeside?: FillsBeside|null, fitOnly?: boolean}} [options] - `fitOnly`: as `roomPlan`'s
 */
function* planFor(steps, { ownBytes = 0, bounded = false, atLeast = false, whole = null, beside = null, wholeBeside = null, fitOnly = false } = {}) {
  const transport = chainTransport();
  const most = Math.min(taughtGangWorkers(poolWorkerCount()), memoryWorkers(steps, transport));
  const room = roomBytes(ownBytes);
  const bytesBeside = fills => plan => plan.heldBytes + (fills === null ? 0 : fills(plan.steps));
  // Every plan tried shares the streams' shares it makes: the same steps are planned on each gang and with each stream held.
  const made = new SharesMade();
  const wholePlan = whole === null ? null : yield* roomPlan(whole, { transport, room, bytesOf: bytesBeside(wholeBeside), most, allowed: null, made });
  const largest = wholePlan?.fit === true ? wholePlan : null;
  const how = { transport, room, bytesOf: bytesBeside(beside), most: largest?.workers ?? most, made, fitOnly };
  const ceiling = bounded ? yield* ceilingPlan(steps, { ...how, allWorkers: most }) : null;
  const held = ceiling ?? (yield* roomPlan(steps, { ...how, allowed: largest === null ? null : { streams: heldKeysOf(largest.plan), keeps: keepsByKey(largest.plan), passes: largest.holds } }));
  const { plan, requests, holds } = held;
  let limit = null;
  const needs = neededWords({ bounded, atLeast });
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
  return { plan, requests, holds, transport, room, limit, bounded, atLeast, mostBytes: ceiling?.mostBytes ?? how.bytesOf(plan) + heldPassBytes(holds), largest: ceiling?.largest ?? held };
}

/**
 * How what a chain needs is said (`ChainPrice`): planned at the least its
 * lengths can be, as no less; at the most, as what it may take.
 *
 * @param {{bounded: boolean, atLeast: boolean}} planned
 */
export const neededWords = ({ bounded, atLeast }) => (atLeast ? (bounded ? 'needs about' : 'needs at least') : bounded ? 'may need up to' : 'needs');

/**
 * What the reader holds at most beside a chain while it hands a step of it
 * its inputs, by the chain's steps as planned.
 *
 * @typedef {(steps: ReadonlyArray<import('../../numerics/engine/chain.js').StepPlan>) => number} FillsBeside
 */

/**
 * @typedef {Object} ChainPrice
 * @property {number|null} ms - The chain's time, `startMs` included; null when a program's phase has no rate yet
 * @property {number} startMs - What it waits for the pool's workers to start, where they are not running when it
 *   opens: what is left then of a start under way (part of its first step's time)
 * @property {number} peakBytes - What it holds at its peak, every worker's part counted
 * @property {number} mostBytes - The most it and what the reader holds beside it are together (the fills it hands a
 *   step, and the passes it holds packed); of a chain planned at the most its lengths can be (`bounded`), the most any
 *   run of it holds
 * @property {boolean} bounded - Whether it is planned at the most its lengths can be, before a first part made them
 *   (`ceilingPlan`): no run of it does more work, reads more or holds more than its price says
 * @property {boolean} atLeast - Whether it is planned at the least its lengths can be, before a first part made them:
 *   no run of it does less work than it is priced at
 * @property {number} workers
 * @property {'shared'|'handed'} transport
 * @property {32|64} memoryBits - The WebAssembly memory its kernels run in
 * @property {number} roomBytes - What this page may still use
 * @property {boolean} estimated - Whether a time rests on a rate not measured on this machine on the workers it would run on
 * @property {boolean} upTo - Whether its time is of the most a run does: a step's work the data decide
 *   (`numerics/program.js` `workAtMost`), such as steps until a change falls under a tolerance, of a recipe no run
 *   of which was made (one that was is priced at the work it did: `doneOf`); or a chain planned at the most its
 *   lengths can be (`bounded`)
 * @property {number|null} usualMs - The time most runs take, where its time is said with a ceiling's, its own or
 *   another chain's of the run, and every step whose time is one says what most runs do beside its most work
 *   (`numerics/program.js` `StatedWork`'s `expected`); else null
 * @property {{what: 'memory64'|'memory', words: string}|null} limit - Why the run may not finish here
 * @property {number} residentBytes - What the run holds of the matrix to read it again: the most a step holds of a stream
 *   it reads once and names again in every later traversal (its slots, every worker's copy counted; in `peakBytes`), or
 *   keeps of its entries (in `peakBytes`), and the passes the reader holds packed (in `mostBytes`), 0 where every
 *   traversal reads the source
 * @property {boolean} passesAtMost - Whether a pass the reader holds is counted at the most it can take packed, none of
 *   it packed yet
 * @property {Array<{step: number, stream: string, bytes: number, held: boolean}>} outputStreams - Each output stream
 *   a step writes, its rows' bytes, and whether the chain holds it (in the arena, every worker's copy counted in
 *   `peakBytes`, read in place by every later step that reads it) or spills it (to whoever takes it, and read back
 *   for every traversal of a later step that reads it)
 * @property {number} spilledBytes - The bytes of the output streams the chain spills: 0 where it holds every one
 * @property {Array<{ms: number|null, upTo: boolean, usualMs: number|null, atLeast: boolean, workers: number, traversals: number, reads: number, fewestReads: number, inputBytes: Record<string, number>,
 *   againShare: number, outputBytes: Record<string, number>, streamBytes: Record<string, number>}>} steps -
 *   `upTo`: its time is of the most a run does (`upTo` of the chain, for this step); `usualMs`: the time most runs take of it, as the chain's; `atLeast`: of the least (the
 *   chain's); `traversals`: of the streams a step reads, together, at most (0 for a step that reads none); `reads`: those that
 *   read a stream from its source (the rest read what a resident stream's slots or the reader hold); `fewestReads`: as many,
 *   where a later traversal depends on what the earlier found and is not made, or where a run on shorter lengths may
 *   hold the stream (`bounded`); `againShare`: the share of the matrix a traversal after the pass's first reads from its
 *   source; `inputBytes`: by input, its bytes at
 *   its declared length (what whoever fills it hands over, at most); `outputBytes`: by output, its bytes at its
 *   declared length; `streamBytes`: by stream, the most its gang holds of it at once (`chain.js`)
 */

/**
 * What the chains of steps a run opens one after another cost here, before it
 * starts, as steps of work (`app/analysis/shared/concurrency-utils.js`
 * `Steps`), one for each plan it tries: the page's thread is handed back
 * between them. A price each, their times said alike: as a ceiling's where
 * any of them is one (`ceilingsOf`).
 *
 * @param {ReadonlyArray<{steps: ReadonlyArray<RunStep>, bounded?: boolean, atLeast?: boolean, whole?: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>|null,
 *   beside?: FillsBeside|null, wholeBeside?: FillsBeside|null}>} chains - `beside`, `wholeBeside`: what the reader
 *   holds beside the chain as planned, and beside `whole`'s, which their plans leave room for (`planFor`);
 *   `bounded`: some lengths are the most a step can
 *   make (a method's second part, planned by the run at what its first made), so it is priced as a ceiling (`ceilingPlan`);
 *   `atLeast`: they are the least it can, so it is priced as no more than a run takes;
 *   `whole`: the same chain on every cell of the dataset, where the chain is of a share of them, whose plan's choices
 *   bound the share's (`planFor`)
 * @param {{ownBytes?: number, opensAfterMs?: number, fitOnly?: boolean}} [options] - `ownBytes`: what of the working
 *   set the run will have given back by then (a chain open now, priced for when it is closed: the remake of what it
 *   makes); `opensAfterMs`: what the run takes before it opens a chain (a start of the pool's workers under way goes
 *   on meanwhile, and the run waits for what is left of it then); `fitOnly`: asked only whether it fits (its `limit`),
 *   so its time may be of a plan slower than the run's (`roomPlan`)
 * @returns {Steps<ChainPrice[]>}
 */
export function* priceChainSteps(chains, { ownBytes = 0, opensAfterMs = 0, fitOnly = false } = {}) {
  const planned = [];
  for (const { steps, bounded = false, atLeast = false, whole = null, beside = null, wholeBeside = null } of chains) {
    planned.push(yield* planFor(steps, { ownBytes, bounded, atLeast, whole, beside, wholeBeside, fitOnly }));
  }
  const atMost = planned.some(each => ceilingsOf(each).some(Boolean));
  return planned.map(each => priceOf(each, opensAfterMs, atMost));
}

/**
 * Of each step of a planned chain, whether its time is of the most a run
 * does: work the data decide that no run of its recipe has done here, or
 * lengths that are the most an earlier step can make (`bounded`).
 *
 * @param {{plan: {steps: ReadonlyArray<Object>}, requests: ReadonlyArray<RunStep>, bounded: boolean}} planned - As `planFor` answers
 */
const ceilingsOf = ({ plan, requests, bounded }) => plan.steps.map((step, at) => bounded || (workAtMost(step.program, step.S, step.params) && doneOf(requests[at].recipe ?? null) === undefined));

/**
 * What a planned step holds of the streams it reads once (`heldStreams`):
 * their slots in the one arena on shared memory, handed over each member's
 * shares of their blocks (`chain.js` `streamBytes`); and what the entries
 * it keeps are expected to take.
 */
function residentBytesOf(plan) {
  return Math.max(0, ...plan.steps.map(step => heldStreams(step).reduce((sum, name) => sum + step.streamBytes[name], 0) + Object.keys(step.streams).reduce((sum, name) => sum + keptBytesIn(step, name), 0)));
}

/** By buffer of `role` of a step's specs, its bytes at its declared length. */
const bytesOfRole = (specs, role) => Object.fromEntries(Object.values(specs).filter(spec => spec.role === role).map(spec => [spec.name, spec.bytes]));

/** What a planned chain costs; `atMost`: its time is part of one said as a ceiling. @returns {ChainPrice} */
function priceOf(planned, opensAfterMs = 0, atMost = ceilingsOf(planned).some(Boolean)) {
  const { plan, requests, holds, transport, room, limit, bounded, atLeast, mostBytes, largest } = planned;
  const measured = runsByPhase(measureOf('kernelRuns', measuredKernelRuns));
  const upTo = ceilingsOf(planned);
  // Of a step whose most is its lengths' (`bounded`), most runs do what nothing says before they are made.
  const says = (step, at) => !upTo[at] || (!bounded && workOf(step.program, step.expectedS, step.params, undefined).some(({ expected }) => expected !== undefined));
  const times = timesOf(planned, measured, transport, atMost).map((time, at) => {
    const step = plan.steps[at];
    return {
      ...time, workers: step.members, upTo: upTo[at], atLeast,
      // At the pace of an estimate, which no step of a ceiling is said at (`stepTime`'s `atMost`).
      usualMs: atMost && says(step, at) ? stepTime(step, requests[at], measured, transport, holds, false, mostBytes, true).ms : null,
      // Where the run may hold a stream this plan reads on every traversal (`ceilingPlan`), its reads are at least that plan's.
      fewestReads: sourceReadsOf(largest.plan.steps[at], largest.requests[at], largest.holds).fewestReads,
      inputBytes: bytesOfRole(step.specs, 'input'),
      outputBytes: bytesOfRole(step.specs, 'output'),
      streamBytes: step.streamBytes,
    };
  });
  // The first step waits for the workers to start, where they are not running by the time the chain opens.
  const startMs = poolStartMs(opensAfterMs);
  if (times.length > 0 && times[0].ms !== null) times[0].ms += startMs;
  if (times.length > 0 && times[0].usualMs !== null) times[0].usualMs += startMs;
  return {
    ms: times.some(({ ms }) => ms === null) ? null : times.reduce((sum, { ms }) => sum + ms, 0),
    startMs,
    peakBytes: plan.heldBytes,
    mostBytes,
    bounded,
    atLeast,
    workers: plan.members,
    transport,
    memoryBits: /** @type {32|64} */ (plan.wide ? 64 : 32),
    roomBytes: room,
    estimated: times.some(({ estimated }) => estimated),
    upTo: upTo.some(Boolean),
    usualMs: usualOf(times),
    limit,
    residentBytes: residentBytesOf(plan) + heldPassBytes(holds),
    passesAtMost: requests.some(({ streams = {} }) => Object.values(streams).some(({ pass = null }) => pass !== null && holds.has(pass.name) && !pass.exact)),
    outputStreams: plan.steps.flatMap((step, at) => Object.entries(step.outputStreams).map(([stream, held]) => ({ step: at, stream, bytes: rowsBytesOf(step, stream), held }))),
    spilledBytes: plan.steps.reduce((sum, step) => sum + Object.entries(step.outputStreams).reduce((bytes, [stream, held]) => bytes + (held ? 0 : rowsBytesOf(step, stream)), 0), 0),
    steps: times.map(({ ms, upTo: stepUpTo, usualMs, atLeast: stepAtLeast, workers, traversals, reads, fewestReads, againShare, inputBytes, outputBytes, streamBytes }) => ({ ms, upTo: stepUpTo, usualMs, atLeast: stepAtLeast, workers, traversals, reads, fewestReads, againShare, inputBytes, outputBytes, streamBytes })),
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
    // Fetched as a dataset's bytes are: a silent request is made again, then fails naming the file (`wasm-module.js`).
    module = compileWasmModule(wide ? numericsWasm64() : numericsWasm());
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
 * @property {((blocks: number) => void)|undefined} kept - Set by the filler: the gang keeps the first `blocks` blocks of a
 *   traversal and names them in no later one (told once, of a stream given room for that)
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

/** How many chains are open or opening, the short measure's not among them: it starts beside none. */
let chainsHeld = 0;

/**
 * The short measure under way (`measureKernelPace`), or null: `stop` ends
 * it, and `ended` resolves once its gang is the pool's again.
 * @type {{stop: () => void, ended: Promise<void>}|null}
 */
let measuring = null;

/**
 * A chain of runs, open (module overview).
 */
class Chain {
  /**
   * @param {Object} opened - What `openChain` made for the chain
   */
  constructor({ plan, requests, holds, transport, price, gang, module, tileModule, releaseSamples, frames, measures }) {
    this.id = `chain-${nextChain++}`;
    /** Its steps as they were planned. @type {ReadonlyArray<RunStep>} */
    this._requests = requests;
    /** What the reader may hold of each pass it reads (`passesHeld`). @type {ReadonlyMap<string, number>} */
    this._holds = holds;
    /** What the chain costs, as it was planned when it opened. @type {ChainPrice} */
    this.price = price;
    this._plan = plan;
    this._transport = transport;
    this._gang = gang;
    this._module = module;
    /** The kernels for the steps that call them on a memory outside the arena (`numerics/program.js` `tileKernels`), or null. */
    this._tileModule = tileModule;
    this._releaseSamples = releaseSamples;
    this._frames = frames;
    /** Whether it is the short measure of the machine, no run (`measureKernelPace`). */
    this._measures = measures;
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
      life.abort(isCancellation(why) ? why : Object.assign(new Error(`The output '${output}' of step ${step} of this computation is held no longer: ${typeof words === 'string' ? words : String(why)}`, { cause: why }), { code: 'kernel-output-released' }));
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
   * @param {((progress: import('../../numerics/engine/gang.js').Progress) => void)|null} [run.onProgress]
   * @returns {Promise<{summary: Record<string, number>, outputs: Record<string, import('../../numerics/engine/handoff.js').ArrayHandoff>, streams: Record<string, import('../../numerics/engine/handoff.js').StreamFill|null>, spills: Record<string, unknown>, made: {ms: number, workers: number, transport: 'shared'|'handed', memoryBits: 32|64}}>}
   *   Each output's handoff can be read until the step after its
   *   `heldUntil` starts, or the chain closes; a read after that fails at
   *   once, saying so; `streams`: what each
   *   stream's fill read (null: it was stopped once the plan needed no more);
   *   `spills`: by output stream the chain spilled, what its taker answered
   */
  async run(i, { inputs = {}, signal = null, onProgress = null } = {}) {
    if (this._state !== 'open') throw new InternalError('chain-ended', `The chain is ${this._state}: it runs no further step.`);
    if (this._running || i !== this._next) throw new InternalError('chain-step-order', `A chain's steps run one after the other: step ${this._next} is next, not ${String(i)}.`);
    const step = this._plan.steps[i];
    const external = Object.values(step.specs).filter(spec => spec.role === 'input' && !Object.hasOwn(step.links, spec.name));
    for (const spec of external) {
      if (typeof inputs[spec.name] !== 'function') throw new ContractError('kernel-input-fill', `Step ${i} (${step.program.id}) is handed its input '${spec.name}' by a function that fills it.`);
    }
    // A stream read in place is in the arena already; an output stream is taken, where the chain spills it.
    const streamNames = filledStreamsOf(step);
    for (const name of streamNames) {
      if (typeof inputs[name] !== 'function') throw new ContractError('kernel-stream-fill', `Step ${i} (${step.program.id}) is handed its stream '${name}' by a function that fills it.`);
    }
    // An output stream is taken where the chain spills it, and where it holds it for no later step to read.
    const readLater = name => this._plan.steps.some((later, k) => k > i && Object.values(later.streamsFrom).some(from => from.step === i && from.stream === name));
    const takenNames = Object.keys(step.outputStreams).filter(name => !step.outputStreams[name] || !readLater(name));
    for (const name of Object.keys(step.outputStreams)) {
      if (typeof inputs[name] !== 'function') throw new ContractError('kernel-stream-take', `Step ${i} (${step.program.id}) is handed a function that takes its output stream '${name}' where the chain spills it or no later step reads it.`);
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
        zero: i > 0, module: step.program.wasm ? this._module : step.program.tileKernels ? this._tileModule : null, signal: stop.signal, onProgress, step: i, streams: step.streams, targets,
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
    if (this._measures) noteMeasuredPace(step, answer, this._transport);
    else noteKernelRuns(step, answer, this._transport, this._requests[i].recipe ?? null);
    for (const [name, fill] of Object.entries(streams)) {
      if (fill === null) continue;
      // A stream read of a spilled output stream is the store's reading, apart from a pass's.
      if (step.streamsFrom[name] !== undefined) {
        noteSpillNs('read', fill.blocks > 0 ? rowsBytesOf(step, name) * (fill.blocks / Math.max(1, step.streams[name].integers.blocks)) : 0, fill.readMs);
        continue;
      }
      notePassEntryNs(fill, step.streams[name].integers.orientation === BY_GENES ? 'genes' : 'cells');
      notePassIntakeNs(fill);
      noteHeldPassNs(fill);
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
    if (until === undefined) throw new InternalError('chain-output-missing', `Step ${String(step)} of the chain makes no output '${String(output)}'.`);
    return until;
  }

  /**
   * The bytes the reader may hold the pass in that stream `name` of step
   * `i` reads, as the chain is planned (`passesHeld`): 0 where it holds
   * none of it.
   *
   * @param {number} i
   * @param {string} name
   * @returns {number}
   */
  passBytes(i, name) {
    return passBytesOf({ requests: this._requests, holds: this._holds }, i, name);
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
    return { stream: true, wire, cut: step.streams[name], free: undefined, landed: undefined, kept: undefined, deliver: undefined };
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
    if (this._running) throw new InternalError('chain-close-under-way', 'A chain is closed once its step under way has ended: stop it by its signal first.');
    this._state = 'closed';
    if (!this._measures) chainsHeld--;
    this._endOutputs(Object.assign(new Error('the computation closed. An output is read before it does.'), { code: 'kernel-run-closed' }));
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

/** `Chain.passBytes` of a chain as it is planned (`planFor`). */
const passBytesOf = ({ requests, holds }, i, name) => holds.get(passOf(requests[i], name)?.name) ?? 0;

/**
 * Open a chain of steps: hold its workers, count its memory. The short
 * measure of the machine, where one is under way, is stopped for it.
 *
 * @param {ReadonlyArray<RunStep>} steps - Each `{ program, params, inputLengths, links, recipe }`: `inputLengths` the
 *   elements of each input the caller will hand over (an upper bound where the true count is not known yet), `links`
 *   the inputs an earlier step's output is read for in place, `recipe` the result its run makes part of
 * @param {{ownBytes?: number, whole?: ReadonlyArray<import('../../numerics/engine/chain.js').StepRequest>|null, beside?: FillsBeside|null, wholeBeside?: FillsBeside|null,
 *   bound?: ((passBytes: (i: number, name: string) => number) => Promise<void>)|null}} [options] -
 *   `ownBytes`: what of the working set the run holds now and bounds by this plan (the passes the reader holds for it);
 *   `bound`: bounds them, given what the plan leaves each (`Chain.passBytes`), before the chain's own memory is counted: the
 *   two are never held at once; `whole`: the same chain on every cell of the dataset, where the chain is of a share of them: the plan's choices are
 *   bounded by its plan's, as its price's were (`priceChainSteps`); `beside`, `wholeBeside`: what the reader holds
 *   beside it as planned, and beside `whole`'s, which their plans leave room for, as its price's did (`planFor`)
 * @returns {Promise<Chain>}
 */
export async function openChain(steps, { ownBytes = 0, bound = null, whole = null, beside = null, wholeBeside = null } = {}) {
  chainsHeld++;
  try {
    // Before the plan is made: the measure's memory is counted until its workers are ended.
    if (measuring !== null) {
      measuring.stop();
      await measuring.ended;
    }
    const planned = await finishStepsInSlices(planFor(steps, { ownBytes, whole, beside, wholeBeside }));
    await bound?.((i, name) => passBytesOf(planned, i, name));
    return await holdChain(planned);
  } catch (error) {
    chainsHeld--;
    throw error;
  }
}

/**
 * The chain of a plan made (`planFor`), its workers held once the chain
 * before it gave them back; `measures`: it is the short measure of the
 * machine, no run (`measureKernelPace`).
 *
 * @param {{plan: any, requests: any, holds: any, transport: 'shared'|'handed', limit: any}} planned
 * @param {{measures?: boolean}} [options]
 * @returns {Promise<Chain>}
 */
async function holdChain(planned, { measures = false } = {}) {
  const { plan, requests, holds, transport } = planned;
  if (planned.limit?.what === 'memory64') throw new RangeError(planned.limit.words);
  await lastClose;
  const gang = await getWorkerPool().holdGang(plan.members);
  let releaseSamples = () => {};
  try {
    const module = plan.memory ? await kernelsModule(plan.wide) : null;
    // A tile's kernels run on a small memory of each worker's own: the 32-bit build, whatever the arena is.
    const tileModule = plan.steps.some(({ program }) => program.tileKernels) ? await kernelsModule(false) : null;
    if (transport === 'shared') releaseSamples = holdMeasuredSamples();
    setWorkingSet(COMPUTE_PART, plan.heldBytes);
    return new Chain({ plan, requests, holds, transport, price: priceOf(planned), gang, module, tileModule, releaseSamples, frames: watchFrames(), measures });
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
 * @param {{params: Object, inputs: Record<string, any>, slots?: Record<string, number>, signal?: AbortSignal|null, onProgress?: ((progress: import('../../numerics/engine/gang.js').Progress) => void)|null}} run -
 *   `slots`: by stream, the blocks its slots hold at once (unless said, as the plan has them: `numerics/engine/chain.js`)
 * @returns {Promise<{summary: Record<string, number>, outputs: Record<string, any>, made: Object}>}
 */
export function runKernel(program, run) {
  return runOn(step => openChain([step]), program, run);
}

/** `runKernel` on the chain `open` answers for its one step. */
async function runOn(open, program, { params, inputs, slots = {}, signal = null, onProgress = null }) {
  const { arrays, sources, streams } = splitInputs(program, inputs, params);
  // Each output stream comes back among the outputs as one array of its rows, held or spilled, as one thread's run
  // and a test's gang answer it.
  const written = Object.keys(streams).filter(name => isOutputStream(program, name));
  const cuts = Object.fromEntries(Object.entries(streams).map(([name, cut]) => [name, slots[name] === undefined ? cut : { ...cut, slots: slots[name] }]));
  const chain = await open({ program, params, inputLengths: inputLengthsOf(arrays), streams: cuts });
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

/**
 * Measure this machine's pace (`kernelPace`) by a run of `program` on arrays
 * this thread holds, as short as its caller makes them, for the prices of
 * what never ran in this browser on these cores. It runs on the pool's own
 * workers, which are there for the run that follows, and is no run of a
 * computation: no phase is priced by it. Nothing is measured where one was
 * made or the pace is held, while a chain is open, or where the memory the
 * page may use does not hold it; a chain that opens meanwhile stops it.
 *
 * @param {Readonly<import('../../numerics/program.js').Program>} program
 * @param {{params: Object, inputs: Record<string, any>}} run
 * @returns {Promise<boolean>} Whether it was made
 */
export async function measureKernelPace(program, { params, inputs }) {
  if (paceMeasured() || chainsHeld > 0 || measuring !== null) return false;
  const stopped = new AbortController();
  const ended = /** @type {{promise: Promise<void>, resolve: () => void}} */ (promiseWithResolvers());
  measuring = { stop: () => { cancel(stopped, 'superseded', 'A computation started.'); }, ended: ended.promise };
  try {
    const open = async step => {
      const planned = await finishStepsInSlices(planFor([step]));
      if (planned.limit !== null) throw cancelled('released', 'The page has no memory to measure in.');
      return holdChain(planned, { measures: true });
    };
    await runOn(open, program, { params, inputs, signal: stopped.signal });
    return measuredPace !== null;
  } catch (error) {
    if (isCancellation(error)) return false;
    throw error;
  } finally {
    measuring = null;
    ended.resolve();
  }
}
