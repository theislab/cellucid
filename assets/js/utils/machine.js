/**
 * The machine as plans read it: every rate the app measures of the machine
 * and the link it runs on, and then weighs in a plan, is read through this
 * module under one name, so that a rate held here takes the measurement's
 * place wherever it is read -- on the page, in the reader worker and in the
 * workers that one starts.
 *
 * Why one place. The reader plans from what it measures: which cells genes
 * are read for from the link's round trip and rate and from how fast chunks
 * decode here; whether every cell opens in the file's order from how long
 * making another order took; whether a kept gene index is read or built
 * again from how fast kept copies were read; which pass indexes a share from
 * what a pass's work cost. A measurement follows how busy the machine is,
 * so the same file on the same link is planned otherwise on a loaded
 * machine: a request a busy machine answers itself late is a slow link to the
 * reader, which then reads genes for a sample in another order, so a larger
 * share is read anew where it is shown in place at rest
 * (`tests/browser/held-machine.spec.mjs`; measured:
 * 38_decisions_testing_and_hosted_runners/02_waiting_and_fixed_device.md).
 * Nothing can be asserted of a plan whose inputs the runner chooses. Held,
 * each input is a number a test or a benchmark names:
 * `holdMachine({decodeBytesPerMs: 1e6})`.
 *
 * Nothing is held unless `holdMachine` is called, and nothing in the app
 * calls it: every measure is then what its module measures. The callers are the tests
 * (`tests/helpers/machine-at-rest.mjs`; the browser specs' device,
 * `tests/browser/helpers/device.mjs`) and the benchmarks.
 *
 * **Workers.** A hold is a realm's: a worker has its own instance of this
 * module. What a thread holds when it starts a worker is handed to that
 * worker with its start, in the fragment of its address
 * (`workers/worker-script.js` `handToWorkers`), and the worker's instance
 * begins with it, before any of its code plans. A
 * hold changed later reaches the workers started after it.
 *
 * **The measures** (`MEASURES`): the name, what it is, and where the
 * measurement it stands in for is made.
 *
 * | Name | Held value | Measured by |
 * | --- | --- | --- |
 * | `link` | `{latencyMs, bytesPerMs}`: a round trip and a rate, at rest (the round trip under load is the round trip, a request costs nothing more) | `formats/io/link.js` `LinkMeter`; read by the reader as `plannedLink`. What earlier visits and the page's own downloads measured of the host is not weighed either (`data/host-link-memory.js` `plannedHostLink`) |
 * | `decodeBytesPerMs` | decoded bytes a millisecond, every decoder together | `formats/io/decode-pool.js` `decodePoolStats`, as `data/anndata/progressive-open.js` `decodingRate` |
 * | `orderMadeMs` | milliseconds making every cell's order takes | `data/anndata/subsample-plan.js` `geneSampleOf` |
 * | `keptReadBytesPerMs` | bytes a millisecond a kept gene index is read at, or null: not measured | `data/sparse-column-index.js` `keptReadMs` |
 * | `keptWriteBytesPerMs` | bytes a millisecond a piece fetched of a versioned remote file is written through to its kept parts at, or null: not measured | `data/kept/kept-parts.js` `keptWriteBytesPerMs`, read by the reader's facts of a pass (`data/anndata/reader/matrix-pass.js`) |
 * | `indexPassMs` | `{index, view, placeWhole, placeOwn}`, milliseconds an entry (each a number or left out), or null: none measured | `data/anndata/prefix-column-index.js` `PassRates` |
 * | `framePageMs` | milliseconds of a drawn frame the page's own code takes, from the frame's start to its last command: its share of the frame beside the GPU's | `rendering/full-detail-frame-cost.js`, from the clock |
 * | `shownCellMs` | milliseconds showing a cell adds to an opening, or null: not measured | `data/opening-cost.js` `shownMsPerCell` |
 * | `gangWorkers` | the most workers a kernel program runs on, as the page's frames taught, or null: not lowered | `app/worker-pool/frame-watch.js` `taughtGangWorkers`, read by `app/worker-pool/kernel-run.js` |
 * | `kernelRuns` | `{'<program>.<phase>@<workers>': [[calls, count, ms], …]}`: runs of a kernel program's phase on that many workers, each the calls and the count its work states and the milliseconds it took (an exchange of owned state: the times it was made, the bytes it moved), or null: none measured | `app/worker-pool/kernel-run.js` `measuredKernelRuns`, from each run's phase times |
 * | `kernelPace` | how long this machine takes over what the kernel programs and their engine state (1: as stated), or null: no program ran, and none was measured (`worker-pool/pace-measure.js`), in this browser on these cores (a price takes the stated time). Held, it is the pace of every phase, those that read a stream too | `app/worker-pool/kernel-run.js` `kernelPace`, from the short measure and each phase run here against its stated time, by its work, kept with the runs |
 * | `workerStartMs` | milliseconds starting a worker of the pool takes, or null: none measured (a price takes the stated one) | `app/worker-pool/worker-pool.js` `workerStartMs`, from each start of the pool's workers |
 * | `passEntryNs` | the nanoseconds the thread that fills a pass's stream spends on an entry (its filter, its canonical form, its copy into a block), held for passes by cells and by genes alike, or null: none measured (a price takes the stated one) | `app/worker-pool/kernel-run.js` `passEntryNs`, from what each stream's fill read and how long its reader took, by how the pass reads |
 * | `passIntakeNs` | the nanoseconds the thread that fills a pass's stream spends on a decoded byte it takes in (handing chunks to decoders and taking them back, placing and converting them, posting the blocks), or null: none measured (a price takes the stated one) | `app/worker-pool/kernel-run.js` `passIntakeNs`, from what each stream's fill took in and the time its reader counted on it (`formats/io/activity.js` `spent`) |
 * | `heldPassNs` | `{pack, again}`, the nanoseconds the thread that fills a pass's stream spends on an entry it packs to hold, and on one it hands over again from what it holds (unpacking and posting it), or null: none measured (a price takes the stated ones) | `app/worker-pool/kernel-run.js` `heldPassNs`, from what each stream's fill packed and handed over again |
 * | `storageAnswerMs` | milliseconds this browser's storage may go without an answer before what a person asked for goes on without it: no rate, but the limit the time its disk takes is held against, so a busy disk decides what is kept as a slow link decides a plan | `utils/indexed-db-open.js` `answerWithinMs` (`ANSWER_WITHIN_MS`, never measured) |
 * | `cores` | the cores a pool is sized by | `navigator.hardwareConcurrency`, read by `formats/io/decode-pool.js`, `formats/zarr/open.js`, `data/anndata/write/pool-encoder.js`, `formats/io/decoder-memory.js`, `app/analysis/shared/performance-config.js` |
 *
 * A new rate that feeds a plan gets a name here and is read with
 * `measureOf`; a pin of its own beside this module would not reach the
 * workers, and the tests' device would not know of it
 * (`tests/machine-seam-contract.test.mjs` holds the list to the app's
 * sources).
 *
 * @module utils/machine
 */

import { handToWorkers, handedByStarter } from '../workers/worker-script.js';
import { ContractError } from './errors.js';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const notNegative = value => finite(value) && value >= 0;

/** The keys a held `indexPassMs` may give. */
const INDEX_PASS_KINDS = Object.freeze(['index', 'view', 'placeWhole', 'placeOwn']);

/**
 * The measures a machine is held at: for each, whether a value may be held
 * (`holds`) and how it is said when it may not (`is`).
 */
const MEASURES = Object.freeze({
  link: Object.freeze({
    holds: value => value !== null && typeof value === 'object'
      && Object.keys(value).every(key => key === 'latencyMs' || key === 'bytesPerMs')
      && notNegative(value.latencyMs) && positive(value.bytesPerMs),
    is: '{latencyMs, bytesPerMs}: a round trip of 0 or more milliseconds and a rate above 0 bytes a millisecond',
  }),
  decodeBytesPerMs: Object.freeze({ holds: positive, is: 'a number of bytes a millisecond above 0' }),
  orderMadeMs: Object.freeze({ holds: notNegative, is: '0 or more milliseconds' }),
  keptReadBytesPerMs: Object.freeze({ holds: value => value === null || positive(value), is: 'a number of bytes a millisecond above 0, or null' }),
  keptWriteBytesPerMs: Object.freeze({ holds: value => value === null || positive(value), is: 'a number of bytes a millisecond above 0, or null' }),
  indexPassMs: Object.freeze({
    holds: value => value === null || (typeof value === 'object'
      && Object.keys(value).every(key => INDEX_PASS_KINDS.includes(key) && positive(value[key]))),
    is: `null, or milliseconds an entry above 0 under any of ${INDEX_PASS_KINDS.join(', ')}`,
  }),
  framePageMs: Object.freeze({ holds: notNegative, is: '0 or more milliseconds a frame' }),
  shownCellMs: Object.freeze({ holds: value => value === null || notNegative(value), is: '0 or more milliseconds a cell, or null' }),
  gangWorkers: Object.freeze({ holds: value => value === null || (Number.isInteger(value) && value >= 1), is: 'a whole number of workers, 1 or more, or null' }),
  kernelRuns: Object.freeze({
    holds: value => value === null || (typeof value === 'object' && Object.values(value).every(runs => Array.isArray(runs) && runs.length > 0
      && runs.every(run => Array.isArray(run) && run.length === 3 && run.every(notNegative) && run[0] + run[1] > 0))),
    is: 'null, or by program, phase and workers a list of runs [calls, count, ms], each 0 or more, calls and count not both 0',
  }),
  kernelPace: Object.freeze({ holds: value => value === null || positive(value), is: 'a number of times the stated time above 0, or null' }),
  workerStartMs: Object.freeze({ holds: value => value === null || positive(value), is: 'milliseconds a worker above 0, or null' }),
  passEntryNs: Object.freeze({ holds: value => value === null || positive(value), is: 'nanoseconds an entry above 0, or null' }),
  passIntakeNs: Object.freeze({ holds: value => value === null || positive(value), is: 'nanoseconds a decoded byte above 0, or null' }),
  heldPassNs: Object.freeze({ holds: value => value === null || (typeof value === 'object' && positive(value.pack) && positive(value.again)), is: '{pack, again}, nanoseconds an entry above 0, or null' }),
  storageAnswerMs: Object.freeze({ holds: positive, is: 'a number of milliseconds above 0' }),
  cores: Object.freeze({ holds: value => Number.isInteger(value) && value >= 1, is: 'a whole number of cores, 1 or more' }),
});

/** The names a machine is held under. */
export const MACHINE_MEASURES = Object.freeze(Object.keys(MEASURES));

/** The key a thread's holds are handed to the workers it starts under (`worker-script.js`). */
const HANDED_KEY = 'machine';

function checked(measures) {
  if (measures === null || measures === undefined) return null;
  if (typeof measures !== 'object' || Array.isArray(measures)) throw new ContractError('machine-record', 'A held machine is an object of measures, or null.');
  const held = {};
  for (const [name, value] of Object.entries(measures)) {
    const measure = MEASURES[name];
    if (measure === undefined) throw new ContractError('machine-measure-unknown', `Unknown machine measure "${name}" (the measures: ${MACHINE_MEASURES.join(', ')}).`);
    if (!measure.holds(value)) throw Object.assign(new RangeError(`A held ${name} is ${measure.is} (got ${JSON.stringify(value) ?? String(value)}).`), { code: 'machine-measure-value' });
    held[name] = value !== null && typeof value === 'object' ? Object.freeze({ ...value }) : value;
  }
  return Object.keys(held).length === 0 ? null : Object.freeze(held);
}

/**
 * What this realm holds: the measures named, each at its value; null when
 * every measure is measured. A worker begins with what the thread that
 * started it held then.
 * @type {Readonly<Object<string, unknown>>|null}
 */
let holds = checked(handedByStarter(HANDED_KEY) ?? null);

handToWorkers(HANDED_KEY, () => holds ?? undefined);

/**
 * Hold the measures named in `measures` at their values, in this realm and
 * in every worker it starts from now on; every measure left out is
 * measured. Null (or nothing) holds none: the machine as it measures
 * itself. Each call replaces the holds of the call before it.
 *
 * For tests and benchmarks (module doc).
 *
 * @param {Object<string, unknown>|null} [measures] - By name (`MACHINE_MEASURES`, module doc)
 */
export function holdMachine(measures = null) {
  holds = checked(measures);
}

/** What this realm holds (`holdMachine`), or null: frozen, by name. */
export function heldMachine() {
  return holds;
}

/** Whether the measure `name` is held in this realm. */
export function isHeld(name) {
  if (MEASURES[name] === undefined) throw new ContractError('machine-measure-unknown', `Unknown machine measure "${String(name)}".`);
  return holds !== null && Object.hasOwn(holds, name);
}

/**
 * The cores `environment` reports (`navigator.hardwareConcurrency`), or null
 * when it reports none: this realm's as held when they are (`cores`). A
 * stand-in environment (tests) is a machine of its own, never held.
 *
 * @param {{navigator?: {hardwareConcurrency?: number}}} [environment]
 * @returns {number|null}
 */
export function reportedCores(environment = globalThis) {
  if (environment === globalThis && isHeld('cores')) return holds.cores;
  const reported = environment?.navigator?.hardwareConcurrency;
  return Number.isSafeInteger(reported) && reported > 0 ? reported : null;
}

/**
 * The measure `name` as plans read it: what it is held at, else what
 * `measure()` measures now (called only when it is not held).
 *
 * @template T
 * @param {string} name - One of `MACHINE_MEASURES`
 * @param {() => T} measure
 * @returns {T}
 */
export function measureOf(name, measure) {
  return isHeld(name) ? holds[name] : measure();
}
