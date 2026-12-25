/**
 * @fileoverview A kernel program: one numeric kernel written so that the
 * same text runs in one thread, as a gang of workers on shared memory, and
 * as a gang on buffers handed over between workers, with the same bytes out
 * (`engine/README.md` is the guide for whoever writes one).
 *
 * A program says what it holds (`buffers`), what its work is made of
 * (`phases`: each call of a phase is a number of units and one barrier) and
 * in which order the phases are called (`plan`). It never says how many
 * workers run it: a unit is a piece of the data, and any worker may run any
 * unit. What a unit may write is declared (`writes`), which is what lets the
 * engine hand the written ranges between workers that share no memory and
 * lets a test refuse a unit that writes anything else. What a run holds is
 * declared too, so the memory it is counted is the memory it holds: each
 * phase names the scratch buffers its units use (`scratch`: a worker makes
 * one only once it runs a unit of a phase that names it), and says the most
 * bytes one of its calls sends between workers that share no memory
 * (`sends`, a function of the shape), which every executor holds each call
 * to.
 *
 * A program may also read a **stream** (`streams`): an input the reader
 * delivers in blocks while the program runs, into a few fixed slots (of the
 * arena on shared memory; handed over, each member's share of a block, the
 * entries its units read, where the phases say what that is: `reads`,
 * `engine/share.js`), instead of once before the first phase (the matrix of a pass, read
 * block after block, traversal after traversal; or, where the run's slots
 * hold a whole traversal, read once and named again: `isResident`; or
 * where its units **keep** each block's entries in a form of their own,
 * in the room the run gives them: `keptOf`). And it may keep **owned**
 * state: a state buffer cut into parts, each written and read only by the
 * unit of that number in a call that owns it, which on handed-over buffers
 * stays with the worker that runs the unit until the plan gathers it on the
 * first worker (`['gather', name]`): each worker holds only its own parts
 * (`ownedOf`). It may hold a **pair** of state
 * buffers it writes in turn, each call that writes one reading the other
 * (`pairOf`): on handed-over buffers a worker holds the one written last
 * whole and of the other only its own units' parts. An input or an output may
 * be **held by rows** (`heldOf`): a graph's entries, which its units read
 * or write only at the rows they are about (`Phase.rows`), so on
 * handed-over buffers each worker holds only its own rows' entries, outside
 * the arena. A program may also **write** a stream
 * (`output`): a streamed output, a matrix of whole rows its phases write block
 * after block, which the run either holds in slots for every block (where
 * the room holds it) or hands on block by block as each is made, for a
 * later step of the chain to read as a stream (`engine/README.md`, "An
 * output stream"). A stream's block is read-only to every
 * unit but those of a phase that **overwrites** a part of it in place
 * (`overwrites`: each entry made once from itself, a value read again by
 * every later traversal of a stream held resident). A phase may also
 * **fold** into a state buffer (`folds`): every tile of the buffer is one
 * sum through the units in unit order, unit `u` adding to what units
 * `0 … u − 1` left, so a sum over the parts of owned state is made where
 * each part lives, in one order (`engine/README.md`).
 *
 * A program whose work goes in **rounds** a person knows the method by (an
 * iteration, an epoch) names one (`rounds`), and its plan says which it
 * begins (`['round', 4]`): what a run under way is told to be in, and
 * nothing any unit, or any byte of a result, depends on.
 *
 * This module holds the shape of a program and every check of it; a
 * malformed program fails here, by its name and the part that is wrong,
 * before any of it runs. The executors are `engine/inline.js` (one thread),
 * `engine/member.js` (a worker of a gang) and `engine/gang.js` (who starts
 * the workers).
 *
 * @module numerics/program
 */

import { ContractError } from '../utils/errors.js';
import { formatCountOf } from '../utils/format-units.js';

/**
 * The element types a buffer may have, by the name a program gives: the
 * typed array that views one, and the Zarr data type its bytes are (little
 * endian), for whoever stores a run's output as it is handed over
 * (`engine/handoff.js`).
 *
 * @type {Readonly<Record<string, Readonly<{Type: Float32ArrayConstructor|Float64ArrayConstructor|Int32ArrayConstructor|Uint32ArrayConstructor|Uint16ArrayConstructor|Uint8ArrayConstructor, dtype: string}>>>}
 */
export const ELEMENTS = Object.freeze({
  f32: Object.freeze({ Type: Float32Array, dtype: '<f4' }),
  f64: Object.freeze({ Type: Float64Array, dtype: '<f8' }),
  i32: Object.freeze({ Type: Int32Array, dtype: '<i4' }),
  u32: Object.freeze({ Type: Uint32Array, dtype: '<u4' }),
  u16: Object.freeze({ Type: Uint16Array, dtype: '<u2' }),
  u8: Object.freeze({ Type: Uint8Array, dtype: '|u1' }),
});

/**
 * What a buffer is to its program. A `stream` buffer is one part of a block
 * of a stream (`streams`): laid out once a slot, and read-only to every unit
 * but those of a phase that overwrites it (`Phase.overwrites`).
 */
const BUFFER_ROLES = Object.freeze(['input', 'state', 'output', 'scratch', 'stream']);

/**
 * The plan steps that are no phase: an owned buffer's parts brought to the
 * first worker (`gather`), which a call that runs there reads (`runsOnFirst`). No
 * step makes them visible to every worker: a sum over the parts is folded
 * where they live (`Fold`).
 */
const EXCHANGES = Object.freeze(['gather']);

/**
 * @param {unknown} name
 * @returns {name is 'gather'}
 */
const isExchange = name => /** @type {ReadonlyArray<unknown>} */ (EXCHANGES).includes(name);

/** The plan step that says which round the run begins (`Program.rounds`): no call, and no executor sees it (`startPlan`). */
const ROUND = 'round';

/** The plan step that says how many blocks of its stream a run keeps (`keptOf`): no phase, and nothing waits at it. */
const KEPT = 'kept';

/**
 * How a run's arrays cross threads: `shared` memory, or buffers `handed`
 * over. A program states what its phases cost under each (`rates`).
 */
const TRANSPORTS = Object.freeze(['shared', 'handed']);

const PROGRAM_KEYS = new Set(['id', 'wasm', 'tileKernels', 'shape', 'buffers', 'phases', 'plan', 'streams', 'workers', 'work', 'rates', 'warmup', 'rounds', 'examples']);
const PHASE_KEYS = new Set(['units', 'weight', 'writes', 'sends', 'scratch', 'reads', 'partial', 'merged', 'run', 'merge', 'stream', 'owns', 'overwrites', 'folds', 'tiles', 'tile', 'rows', 'first']);
const BUFFER_KEYS = new Set(['type', 'length', 'role', 'row', 'consumed', 'over', 'stream', 'owned', 'pair', 'held', 'keeps', 'forKernels', 'first', 'expected']);
const STREAM_KEYS = new Set(['traversals', 'fewest', 'keeps', 'output']);
const ROUNDS_KEYS = new Set(['word', 'most', 'atMost', 'behind']);
const EXAMPLE_KEYS = new Set(['name', 'params', 'inputs']);

/**
 * What a phase says of its writes when they are scattered elements of the
 * outputs (`Phase.writes`), in place of a function: said of the phase, so
 * where its calls run is known before any is made.
 */
export const SCATTERED = 'scattered';

/**
 * Whether a call of a phase runs whole on the first worker where no memory
 * is shared: one whose units write scattered elements of the outputs, or
 * one that says so (`Phase.first`).
 *
 * @param {Readonly<Phase>} phase
 * @returns {boolean}
 */
export const runsOnFirst = phase => phase.writes === SCATTERED || phase.first;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const isName = value => typeof value === 'string' && value.length > 0;

/**
 * @param {string} id - The program
 * @param {string} code - The rule broken
 * @param {string} words
 * @returns {never}
 */
function refuse(id, code, words) {
  throw new ContractError(code, `Program '${id}': ${words}`);
}

function requireKnownKeys(id, record, known, what) {
  for (const key of Object.keys(record)) {
    if (!known.has(key)) refuse(id, 'program-part-unknown', `${what} has no part named '${key}' (its parts: ${[...known].join(', ')}).`);
  }
}

function requireFunction(id, value, what) {
  if (typeof value !== 'function') refuse(id, 'program-part-function', `${what} must be a function.`);
}

/**
 * @typedef {Object} Phase
 * @property {(S: Readonly<Record<string, number>>) => number} units - How
 *   many units a call has: a function of the data, never of the workers
 * @property {((S: Object, a: readonly number[], u: number, P: StreamPlans) => number)} [weight] -
 *   A unit's work relative to the others' (1 when left out). Handed over, a call's units are dealt by weight
 *   (`engine/share.js` `unitRunsOf`), so a phase whose units are cut for the largest call it is given (every row of
 *   a graph, the most states) and whose calls can cover less weighs each unit by its part of the call, 0 past it.
 *   Of a phase that says what its units read, it follows from the block alone, as the read does.
 *   It is asked on every member before the call, and reads no buffer: what a call covers that only a buffer says (how
 *   many neighbourhoods an input names) an earlier phase's unit reads and answers, and the plan hands on as an argument
 * @property {((S: Object, a: readonly number[], u: number, P: StreamPlans, into: WritesInto) => void)|'scattered'} writes -
 *   Everything unit `u` may write, told to `into` (`into.write(buffer, from, to)`, element ranges `[from, to)`, as
 *   many as it writes); or, said of the phase, `'scattered'` (any elements of the outputs, each written by one unit:
 *   every call runs whole on the first worker, which holds the outputs). It answers nothing (`Declared`)
 * @property {(S: Readonly<Record<string, number>>, bytes: Readonly<Record<string, number>>) => number} sends - The most
 *   bytes one call's units write that cross to other workers where no memory is shared (`sendsOf`), from the shape and
 *   each buffer's bytes
 * @property {readonly string[]} scratch - The scratch buffers its units use, and no other (`engine/scratch.js`)
 * @property {number} partial - Float64 numbers a unit hands back (`c.part`)
 * @property {number} merged - Float64 numbers a call answers `plan`
 * @property {(c: UnitContext, u: number, a: readonly number[], t?: number) => (void|typeof AGAIN)} run -
 *   The unit (of a fold, unit `u` over tile `t`), or one step of it: answering `AGAIN`, it is run again for its next
 *   step (`c.step`) after a checkpoint (`unitStep`)
 * @property {((parts: Float64Array, units: number, out: Float64Array) => void)} [merge] -
 *   Every unit's partial (`units × partial`, in unit order) into what the
 *   call answers; column sums in unit order when left out
 * @property {string|null} stream - The stream whose block `a[0]` a call reads, or null
 * @property {((S: Object, a: readonly number[], u: number, P: StreamPlans, into: UnitRead) => void)} [reads] - What
 *   unit `u` reads of the block `a[0]` names, from that block alone, told to `into` (`UnitRead`: `into.majors(from,
 *   to)` or `into.minors(from, to)`, once); told nothing, it reads nothing. It answers nothing (`Declared`)
 * @property {readonly string[]} owns - The owned state buffers of which unit `u` writes part `u` and no other, and may
 *   read it: unit `u` runs on the worker that holds that part. A state buffer the shape leaves whole (`ownedOf`: one
 *   the other orientation's phases write by grains, say) is written as any state is
 * @property {readonly string[]} overwrites - The parts of its stream's block its units overwrite in place, and all
 *   they write: each entry a unit writes is made from that entry alone (its parts, its major and minor, and what the
 *   run holds that the call does not write), so on handed-over buffers every member runs every unit over its own
 *   share of the block and posts nothing (`engine/member.js`); empty for any other phase
 * @property {string|null} folds - The state buffer its units fold into (`Fold`), or null
 * @property {((S: Readonly<Record<string, number>>) => number)} [tiles] - A fold's tiles a call: a function of the data,
 *   never of the workers, the same for every call (a call that needs fewer leaves the rest empty)
 * @property {((S: Object, a: readonly number[], t: number, P: StreamPlans, into: FoldTile) => void)} [tile] - Tile
 *   `t` of a fold's call: the element range `[from, to)` of the buffer it folds into, told to `into`
 *   (`into.tile(from, to)`, once); told nothing, or an empty range, the tile is empty. The tiles of a call lie apart.
 *   It answers nothing (`Declared`)
 * @property {((S: Readonly<Record<string, number>>, u: number) => readonly [number, number])} [rows] - The rows
 *   `[from, to)` unit `u` is about, from the shape alone: of a buffer held by rows (`heldOf`) it reads, or writes, the
 *   entries of those rows and no other. A phase that says no rows touches no buffer held by rows. Its units have no
 *   weight, so every worker knows before the run which rows each holds (`engine/held.js`)
 * @property {boolean} first - Whether its calls run whole on the first worker where no memory is shared (`runsOnFirst`):
 *   what they read lies there alone, owned state gathered before the call, and so may what they write (`BufferSpec.first`).
 *   On shared memory its units are taken by every worker, as any phase's
 */

/**
 * How a phase **declares** what a unit writes (`writes`), what it reads of
 * a stream's block (`reads`) and a fold's tile (`tile`): it tells each range
 * to a sink the executor keeps for its run (`into`, its last argument), by
 * numbers, and answers nothing. A member asks these of every unit and every
 * tile it runs, a few million times in a run, and an answer made of arrays
 * would be garbage on a thread that may collect nothing while it holds its
 * arena (developer doc 40, the engine and the worker gang: the gang's garbage); told to a kept sink, a
 * declaration makes nothing. Every executor refuses a declaration that
 * answers a value.
 *
 * @typedef {Object} Declared
 */

/**
 * Where a phase's `writes` tells a unit's writes (`engine/layout.js`
 * `WrittenRanges` is the one the executors keep): `write(buffer, from, to)`
 * for each element range `[from, to)` of a buffer the unit may write.
 *
 * @typedef {{write: (buffer: string, from: number, to: number) => void}} WritesInto
 */

/**
 * What a phase that **folds** does (`Phase.folds`). Each tile of the buffer
 * it folds into (`tile`) is one sum through its units in unit order: unit
 * `u`, run over tile `t` (`run(c, u, a, t)`), adds to what units
 * `0 … u − 1` left there, and reads and writes nothing of the buffer outside
 * the tile, nor anything else a unit writes. So the tile's bytes are those
 * of every unit run over it one after the other, whichever workers run
 * them: in one thread, unit after unit; on shared memory, a worker takes a
 * tile and runs every unit over it; on handed-over buffers each member runs
 * its own units over each tile in turn, from the member before it to the
 * member after it, and the last sends the finished tiles round
 * (`engine/member.js`). A unit of a fold that owns a buffer (`owns`) reads
 * its own part of it, which on handed-over buffers lives where the unit
 * runs, so a sum over owned state is made with no member holding the
 * others' parts. A fold has no `writes` (its units write their tile), no
 * weight, partial, merge or overwrites.
 *
 * @typedef {Object} Fold
 */

/** The axes a unit reads a block along (`UnitRead`), by their number there: `READ_AXES[read.axis]`. */
export const READ_AXES = Object.freeze(['majors', 'minors']);

/** A `UnitRead` told nothing: the unit reads nothing of the block. */
const READS_NOTHING = -1;

/**
 * What a unit reads of a stream's block (`Phase.reads`), as a phase's
 * `reads` tells it: every entry of the majors `[from, to)` (`majors`), or of
 * every major of the block the entries whose minor is in `[from, to)`
 * (`minors`); told neither, nothing (`axis` is `READS_NOTHING`). On
 * handed-over buffers a member is delivered what its units read and nothing
 * else (`engine/share.js`). An executor keeps one for its run and asks each
 * unit's read into it (`unitReadOf`), so a read makes nothing (`Declared`).
 */
export class UnitRead {
  constructor() {
    /** The axis read (an index of `READ_AXES`), or `READS_NOTHING`. */
    this.axis = READS_NOTHING;
    this.from = 0;
    this.to = 0;
    /** How many ranges it was told since it was last cleared: a unit reads one or none. */
    this.told = 0;
  }

  /** Told nothing yet. */
  clear() {
    this.axis = READS_NOTHING;
    this.from = 0;
    this.to = 0;
    this.told = 0;
  }

  /** Every entry of majors `[from, to)` of the block. @param {number} from @param {number} to */
  majors(from, to) {
    this.tell(0, from, to);
  }

  /** Of every major of the block, its entries whose minor is in `[from, to)`. @param {number} from @param {number} to */
  minors(from, to) {
    this.tell(1, from, to);
  }

  /** @param {number} axis @param {number} from @param {number} to */
  tell(axis, from, to) {
    this.axis = axis;
    this.from = from;
    this.to = to;
    this.told++;
  }
}

/**
 * A fold's tile (`Phase.tile`), as a phase's `tile` tells it: the element
 * range `[from, to)` of the buffer the fold sums into; told nothing, the
 * tile is empty. An executor keeps one (or one a tile it holds, `engine/
 * layout.js` `FoldTiles`) and asks each tile into it (`foldTileOf`), so a
 * tile makes nothing (`Declared`).
 */
export class FoldTile {
  constructor() {
    this.from = 0;
    this.to = 0;
    /** How many ranges it was told since it was last cleared: a tile is one range or none. */
    this.told = 0;
  }

  /** Told nothing yet. */
  clear() {
    this.from = 0;
    this.to = 0;
    this.told = 0;
  }

  /** The tile is elements `[from, to)` of the buffer folded into. @param {number} from @param {number} to */
  tile(from, to) {
    this.from = from;
    this.to = to;
    this.told++;
  }
}

/**
 * The plan arrays of each stream a run reads, by stream: frozen records of
 * `Int32Array`s that say which majors and which units each block covers.
 * Integers only, read by `plan`, `writes`, `weight` and the units; no float
 * is computed from them.
 *
 * @typedef {Readonly<Record<string, Readonly<Record<string, Int32Array>>>>} StreamPlans
 */

/**
 * How one stream is cut for a run: `integers` (what `shape` is handed for
 * it: `blocks`, the blocks of one traversal, and whatever else the cut
 * made) and `plan` (its arrays, `StreamPlans`).
 *
 * @typedef {Object} StreamRun
 * @property {Readonly<Record<string, number>>} integers
 * @property {Readonly<Record<string, Int32Array>>} plan
 * @property {number} [keep] - The room in bytes for the entries the run keeps of it (`keptOf`); 0 unless said, and always
 *   a number once checked (`checkedStreams`)
 */

/**
 * @typedef {Object} UnitContext
 * @property {Readonly<Record<string, number>>} S - The run's shape
 * @property {Object} params - The run's parameters
 * @property {readonly number[]} a - The call's arguments
 * @property {Record<string, Float32Array|Float64Array|Int32Array|Uint32Array|Uint16Array|Uint8Array>} v -
 *   Every buffer as a typed array, by name (scratch: the phase's own, this worker's; a
 *   stream's parts: the slot of the block the call reads, only in a call
 *   that reads one)
 * @property {Record<string, Function>|null} x - The WebAssembly kernels'
 *   exports (in a test: their JavaScript twin), null for a JavaScript program
 * @property {Record<string, number>} at - Each buffer's byte offset in the
 *   kernels' memory (a pointer argument)
 * @property {Float64Array} part - The unit's partial: zero when the unit starts, kept through its steps
 * @property {number} step - The steps the unit has taken of this call before this one: 0 at its first (`AGAIN`)
 * @property {((count: number) => number)|null} keep - Takes room for `count` elements of the run's kept entries (`keptOf`):
 *   the first element of it in `v[name]`, or -1 where no room is left. Null in a run that keeps none
 * @property {Readonly<Record<string, readonly any[]>>} parts - By owned buffer declared `viewed` (`ownedOf`): a view of each
 *   part this worker holds, by unit, or of each of the runs a part is viewed in, one unit's after another; made once
 * @property {StreamPlans} streams - The plan arrays of the run's streams
 * @property {number} member - Which worker of the gang runs the unit (for
 *   nothing a result may depend on)
 * @property {Readonly<Record<string, number>>} from - By buffer: the element `v[name][0]` is (0 for a buffer held
 *   whole; a pair's buffer a member holds as its own parts only starts at its first part's: `pairOf`; so does owned
 *   state a member holds its own parts of: `ownedOf`; a buffer held by rows that a worker holds its own rows' entries
 *   of starts at the first of them: `heldOf`; a part of whole rows delivered by share at the first element of a row its
 *   units read: `engine/share.js`)
 * @property {Readonly<Record<string, number>>} row - By a stream's part of whole rows (`streamFormOf`'s `rows`): the
 *   elements from one row of it to the next as this worker holds it, a row's own where it holds the block whole. Element
 *   `i` of row `r` of the block is `v[name][(r − head[0]) · row[name] + i − from[name]]`
 */

/**
 * One entry of what a run states it costs (`Program.work`): a phase with its
 * count and how many times the plan calls it (`calls`, at most: each call
 * costs a part of its own beside its count, its barrier and what its
 * workers are handed, `worker-pool/kernel-run.js`); a phase's work done
 * inside the calls of another phase (`by`), with its count (a reader of a
 * stream that makes the values it reads where another run has a phase make
 * them once, `workWithinOf`), which makes no call of its own; or an
 * exchange of an owned buffer with how many times the plan makes it. A
 * phase whose calls the data decide (steps until a change falls under a
 * tolerance) says so (`atMost: true`): its work is the most a run does, a
 * price of it says "up to", and a run is measured at the work it did
 * (`Program.work`'s `done`). Where that most is far past what most runs do,
 * the phase says their count beside it (`expected`): a price then allows for
 * the most work or for a slow machine, not for both at once
 * (`worker-pool/kernel-run.js` `STATED_PACE_MOST`), and says what most runs
 * take beside its most (`usualOf`).
 *
 * @typedef {{phase: string, count: number, calls: number, atMost?: boolean, expected?: number}|{phase: string, count: number, by: string}|{exchange: 'gather', buffer: string, count: number}} StatedWork
 */

/**
 * A phase's stated rate (`Program.rates`): the nanoseconds one worker takes
 * for one count of its work. A number: as one of a gang of every worker the
 * pool runs (the gang's time a count times the workers the phase ran on,
 * its units at most the gang's), the same on any gang. `{alone, perOther}`:
 * for a phase whose units may run on fewer workers than the pool has, each
 * worker's rate slowed by the others running beside it (they share the
 * memory's bandwidth): `alone` on one worker, and `perOther` more for each
 * other worker the phase runs on (`rateOn`).
 *
 * @typedef {number|Readonly<{alone: number, perOther: number}>} StatedRate
 */

/**
 * The nanoseconds a count of a phase's work takes one of `workers` workers
 * running it at once, by its stated rate (`StatedRate`).
 *
 * @param {StatedRate} rate
 * @param {number} workers
 * @returns {number}
 */
export function rateOn(rate, workers) {
  return typeof rate === 'number' ? rate : rate.alone + rate.perOther * (workers - 1);
}

/** Whether a program's units call the WebAssembly kernels, on its arena or on a small memory outside it: it runs with their module. */
export const callsKernels = (/** @type {Program} */ program) => program.wasm || program.tileKernels;

/**
 * @typedef {Object} Program
 * @property {string} id
 * @property {boolean} wasm - Whether its units call the WebAssembly kernels on the run's arena
 * @property {boolean} tileKernels - Whether they call them on a small memory outside the arena instead, which holds the
 *   worker's scratch declared `forKernels`: a program whose arena may be of any size and whose buffers may be owned or streams,
 *   and whose units bring a tile of them there
 * @property {(params: Object, inputLengths: Record<string, number>, streams: Record<string, Readonly<Record<string, number>>>) => Record<string, number>} shape
 * @property {(S: Object) => Record<string, Object>} buffers
 * @property {Readonly<Record<string, Phase>>} phases
 * @property {(S: Object, params: Object, P: StreamPlans) => Generator<Array<string|number>, Object, Float64Array>} plan
 * @property {Readonly<Record<string, Readonly<{traversals: (S: Object, params: Object) => number, fewest: (S: Object, params: Object) => number, keeps: ((S: Object, params: Object) => {least: number, most: number, expected: number, whole?: boolean}|null)|null, byShare: boolean, output: boolean, extent: Readonly<{rows: (params: Object, lengths: Record<string, number>) => number, row: (params: Object, lengths: Record<string, number>) => number, type: string}>|null}>>>} streams -
 *   The streams it reads or writes, by name: how many traversals of each a run makes at most (`traversals`), and at
 *   least where a later one depends on what the earlier found (`fewest`; as many when left out; one of a stream it
 *   writes); `byShare`: its phases say what their units read, so a member on handed-over buffers is delivered only
 *   that (`engine/share.js`); `output`: the run writes it, an output stream (`isOutputStream`), whose
 *   `extent` says its rows, a row's elements and their type
 * @property {((transport: 'shared'|'handed', poolSize: number, S: Object) => number)} [workers]
 * @property {(S: Object, params: Object, done?: Record<string, number>) => Array<StatedWork>} work -
 *   By phase, its count of what the run's calls of it cost and how many calls it makes at most; the work of a phase
 *   its plan does inside another phase's calls (`workWithinOf`); and each exchange of owned state the plan makes,
 *   with how many times (`exchangesOf`). Handed a run's summary (`done`), the work that run did, where the data
 *   decide it (`atMost`); without, the most
 * @property {Readonly<Record<'shared'|'handed', Readonly<Record<string, StatedRate>>>>} rates - By transport, then by
 *   phase: the nanoseconds one worker takes for one count of `work` (`StatedRate`), beside the engine's parts a run
 *   and a call, where none was measured on this machine yet; on a machine of pace 1, so every program's hold to one
 *   another (`app/worker-pool/kernel-run.js` `kernelPace`; measured together: developer doc 40, the run queue and
 *   the price)
 * @property {Readonly<Record<string, number>>} warmup - By phase, the nanoseconds a run of it takes beside its calls
 *   and its count, once a run: its code coming up to speed on the workers of a fresh gang (each chain starts its
 *   workers anew), beside the engine's part a run; none for a phase it does not name
 * @property {Readonly<Rounds>|null} rounds - What a person counts of a run under way, or null: a program that goes in
 *   no rounds, or in rounds nobody is told of
 * @property {ReadonlyArray<{name: string, params: Object, inputs: (rng: Object) => Record<string, any>}>} examples
 */

/**
 * The rounds a program's work goes in, as a person counts them: the loop of
 * its plan that an option of the method sets or its result says. The plan
 * says each as it begins it, from 1 (`['round', round]`), at most `most` of
 * them; one whose work starts again (a graph's next connected part) says
 * its rounds from 1 again.
 *
 * @typedef {Object} Rounds
 * @property {string} word - One of them, in a person's word (`iteration`)
 * @property {(S: Object, params: Object) => number} most - How many a run makes, 0 where this run makes none
 * @property {boolean} atMost - Whether a run may stop sooner, where the data say so
 * @property {((S: Object, params: Object, round: number) => number)|null} behind - The share of the rounds' work done
 *   when round `round` begins, 0 to 1, or null: what is left of a run is then worked out from the time its rounds took
 *   so far (`app/compute/queue.js` `roundsLeft`). Only of a program whose rounds' work is known beforehand
 */

/** `definition.rounds`, checked, or null. */
function definedRounds(id, rounds) {
  if ((rounds ?? null) === null) return null;
  if (!isRecord(rounds) || !isName(rounds.word)) refuse(id, 'program-rounds-word', 'rounds names one of its rounds as a person counts them ({ word, most, atMost?, behind? }).');
  requireKnownKeys(id, rounds, ROUNDS_KEYS, 'rounds');
  requireFunction(id, rounds.most, 'rounds: most (how many rounds a run makes, from the shape)');
  if (rounds.atMost !== undefined && typeof rounds.atMost !== 'boolean') refuse(id, 'program-rounds-at-most', 'rounds: atMost says whether a run may stop before its most rounds: true or false.');
  if (rounds.behind !== undefined) requireFunction(id, rounds.behind, 'rounds: behind (the share of their work done when a round begins, from the shape)');
  if (rounds.behind !== undefined && rounds.atMost === true) refuse(id, 'program-rounds-behind-at-most', 'rounds: behind is said of rounds a run makes every one of, not of rounds it may stop before (atMost).');
  return Object.freeze({ word: rounds.word, most: rounds.most, atMost: rounds.atMost === true, behind: rounds.behind ?? null });
}

function definedPhase(id, name, phase, streams) {
  const what = `phase '${name}'`;
  if (EXCHANGES.includes(name) || name === ROUND || name === KEPT) refuse(id, 'program-phase-name-reserved', `${what}: '${name}' is a plan step that is no phase, not a name a phase may take.`);
  if (!isRecord(phase)) refuse(id, 'program-phase-record', `${what} must be a record of units, writes, sends, scratch, partial and run.`);
  requireKnownKeys(id, phase, PHASE_KEYS, what);
  requireFunction(id, phase.units, `${what}: units`);
  const folds = phase.folds ?? null;
  if (folds !== null) {
    if (!isName(folds)) refuse(id, 'program-folds-name', `${what}: folds names the state buffer its units fold into.`);
    requireFunction(id, phase.tiles, `${what}: tiles (how many tiles of '${folds}' a call folds, from the shape)`);
    requireFunction(id, phase.tile, `${what}: tile (tile t of a call as a range of '${folds}', or null)`);
    // Each tile is one sum through the units in their order: nothing of it is weighed, merged, declared or kept apart.
    const extras = ['writes', 'weight', 'merge', 'merged', 'overwrites'].filter(key => phase[key] !== undefined);
    if ((phase.partial ?? 0) > 0) extras.push('partial');
    if (extras.length > 0) {
      refuse(id, 'program-folds-extras', `${what} folds into '${folds}': each tile is one sum through its units in their order, and its units write the tile and nothing else, so it has no ${extras.join(', ')}.`);
    }
  } else {
    if (phase.tiles !== undefined || phase.tile !== undefined) refuse(id, 'program-tiles-without-folds', `${what}: tiles and tile cut the buffer a phase folds into, and it folds into none (folds).`);
    if (phase.writes !== SCATTERED) requireFunction(id, phase.writes, `${what}: writes (a function, or '${SCATTERED}')`);
  }
  requireFunction(id, phase.run, `${what}: run`);
  // A long unit runs in steps (`AGAIN`): a generator would make an object each time it is resumed.
  if (Object.prototype.toString.call(phase.run) === '[object GeneratorFunction]') refuse(id, 'program-run-generator', `${what}: run is a generator; a long unit runs in steps, answering AGAIN to be run again for its next (c.step).`);
  // What a run holds is counted from these two, so neither has a default: a phase that sends nothing says 0, and one
  // whose units use no scratch says so with an empty list.
  requireFunction(id, phase.sends, `${what}: sends (the most bytes one call sends between workers, from the shape)`);
  const { scratch } = phase;
  if (!Array.isArray(scratch) || scratch.some(buffer => !isName(buffer)) || new Set(scratch).size !== scratch.length) {
    refuse(id, 'program-scratch-names', `${what}: scratch names the scratch buffers its units use, each once (an empty list where they use none).`);
  }
  if (phase.weight !== undefined) requireFunction(id, phase.weight, `${what}: weight`);
  if (phase.rows !== undefined) {
    requireFunction(id, phase.rows, `${what}: rows (the rows [from, to) unit u is about, from the shape)`);
    // Every worker knows which rows it holds before the run: units of equal weight, assigned by their count.
    if (phase.weight !== undefined || phase.writes === SCATTERED || (phase.folds ?? null) !== null) refuse(id, 'program-rows-extras', `${what} says the rows its units are about, so it has no weight, writes no scattered elements and folds nothing: each worker's rows are known before the run.`);
  }
  if (phase.reads !== undefined) requireFunction(id, phase.reads, `${what}: reads`);
  if (phase.merge !== undefined) requireFunction(id, phase.merge, `${what}: merge`);
  const partial = phase.partial ?? 0;
  if (!isCount(partial)) refuse(id, 'program-partial-count', `${what}: partial is how many float64 numbers a unit hands back, 0 or more.`);
  if (phase.merged !== undefined && phase.merge === undefined) {
    refuse(id, 'program-merged-without-merge', `${what}: merged is the length of what its own merge answers; without a merge a call answers the column sums of its partials.`);
  }
  const merged = phase.merged ?? partial;
  if (!isCount(merged)) refuse(id, 'program-merged-count', `${what}: merged is how many float64 numbers a call answers, 0 or more.`);
  const stream = phase.stream ?? null;
  if (stream !== null && !Object.hasOwn(streams, stream)) refuse(id, 'program-stream-undeclared', `${what} reads stream '${String(stream)}', which the program does not declare.`);
  if (phase.reads !== undefined && stream === null) refuse(id, 'program-reads-without-stream', `${what}: reads says what a unit reads of its stream's block, and the phase reads no stream.`);
  const owns = phase.owns ?? [];
  if (!Array.isArray(owns) || owns.some(owned => !isName(owned)) || new Set(owns).size !== owns.length) {
    refuse(id, 'program-owns-names', `${what}: owns names the owned state buffers it writes, each once.`);
  }
  // Unit u of every call that owns a buffer runs on the same worker on handed-over buffers: equal weights, a count of the data.
  if (owns.length > 0 && phase.weight !== undefined) refuse(id, 'program-owns-weight', `${what} owns state, so its units have no weight: unit u must run on the same worker in every call that owns it.`);
  const overwrites = phase.overwrites ?? [];
  if (!Array.isArray(overwrites) || overwrites.some(part => !isName(part)) || new Set(overwrites).size !== overwrites.length) {
    refuse(id, 'program-overwrites-names', `${what}: overwrites names the parts of its stream's block it overwrites in place, each once.`);
  }
  if (phase.writes === SCATTERED && (owns.length > 0 || overwrites.length > 0)) {
    refuse(id, 'program-scattered-extras', `${what} writes scattered elements of the outputs, so it owns no state and overwrites no block: each of those is written by the unit that holds it.`);
  }
  const { first = false } = phase;
  if (typeof first !== 'boolean') refuse(id, 'program-first-flag', `${what}: first says whether its calls run on the first worker where no memory is shared, true or false.`);
  if (first && (phase.writes === SCATTERED || phase.weight !== undefined || phase.rows !== undefined || folds !== null || owns.length > 0 || overwrites.length > 0)) {
    refuse(id, 'program-first-extras', `${what} runs on the first worker where no memory is shared (first): it writes no scattered elements (such a call runs there as it is) and has no weight, rows, folds, owns or overwrites, each of which says where a unit runs.`);
  }
  if (overwrites.length > 0) {
    // Handed over, every member runs every unit of the call over its own share of the block: nothing it does may be
    // merged, posted, weighed or kept apart from the entries it overwrites.
    if (stream === null) refuse(id, 'program-overwrites-without-stream', `${what} overwrites ${overwrites.map(part => `'${part}'`).join(', ')}, and reads no stream: a phase overwrites the block its call reads.`);
    const extras = ['reads', 'weight', 'merge'].filter(key => phase[key] !== undefined);
    if (partial > 0 || owns.length > 0 || extras.length > 0) {
      refuse(id, 'program-overwrites-extras', `${what} overwrites its block in place, which is all it does: every member runs each of its units over the block it holds, so it hands back no partial, owns no state, and has no reads, weight or merge${extras.length > 0 ? ` (it has ${extras.join(', ')})` : ''}.`);
    }
  }
  return Object.freeze({
    ...phase, partial, merged, stream, owns: Object.freeze([...owns]), overwrites: Object.freeze([...overwrites]), scratch: Object.freeze([...scratch]), folds, first,
  });
}

/**
 * Each stream with whether it is delivered by share: where every phase that
 * reads it says what its units read (`reads`), a member on handed-over
 * buffers is delivered only that of each block; where none does, every
 * block whole. A phase that overwrites the block (`overwrites`) says
 * nothing: it reads the entries it makes, of whatever its member holds. A
 * program that says it for some of a stream's other phases and not for
 * others is refused, as is a WebAssembly program that reads a stream: on
 * handed-over buffers a member holds its share of a block in memory of its
 * own, outside the memory its kernels point into. An output stream lies in
 * the arena on both transports (`engine/member.js`), so a WebAssembly
 * program may write one.
 */
function streamsByShare(id, wasm, streams, phases) {
  const read = Object.keys(streams).filter(name => !streams[name].output);
  if (wasm && read.length > 0) refuse(id, 'program-wasm-reads-stream', `a WebAssembly program reads no stream (it reads ${read.map(name => `'${name}'`).join(', ')}): a member on handed-over buffers holds its share of a block outside the memory its kernels point into.`);
  return Object.freeze(Object.fromEntries(Object.entries(streams).map(([name, stream]) => {
    const readers = Object.entries(phases).filter(([, phase]) => phase.stream === name && phase.overwrites.length === 0);
    const saying = readers.filter(([, phase]) => phase.reads !== undefined);
    if (saying.length > 0 && saying.length < readers.length) {
      refuse(id, 'program-reads-partly-said', `stream '${name}': every phase that reads it says what its units read (reads), or none does; ${readers.filter(([, phase]) => phase.reads === undefined).map(([phase]) => `'${phase}'`).join(', ')} does not.`);
    }
    return [name, Object.freeze({ ...stream, byShare: saying.length > 0 })];
  })));
}

/** An output stream's blocks are each written once, in one traversal. */
const ONE_TRAVERSAL = () => 1;

function definedStreams(id, streams) {
  if (streams === undefined) return Object.freeze({});
  if (!isRecord(streams)) refuse(id, 'program-streams-record', 'streams names each stream it reads, with how many traversals a run makes, or writes ({ output: { rows, row, type } }).');
  const defined = {};
  for (const [name, stream] of Object.entries(streams)) {
    const what = `stream '${name}'`;
    if (!isRecord(stream)) refuse(id, 'program-stream-record', `${what} must be a record: { traversals, fewest?, keeps? } for a stream it reads, { output: { rows, row, type } } for one it writes.`);
    requireKnownKeys(id, stream, STREAM_KEYS, what);
    if (stream.output !== undefined) {
      // Written once, block after block: a traversal count would say it is read.
      if (stream.traversals !== undefined || stream.fewest !== undefined || stream.keeps !== undefined) {
        refuse(id, 'program-output-stream-traversals', `${what} is written by the run (output): each block is written once, in one traversal, so it has no traversals, fewest or keeps.`);
      }
      const { output } = stream;
      if (!isRecord(output) || typeof output.rows !== 'function' || typeof output.row !== 'function' || !Object.hasOwn(ELEMENTS, output.type) || Object.keys(output).some(key => !['rows', 'row', 'type'].includes(key))) {
        refuse(id, 'program-output-stream-extent', `${what}: output says what the run writes, { rows, row, type }: its rows and a row's elements, each from the parameters and the inputs' lengths, and their type (one of ${Object.keys(ELEMENTS).join(', ')}).`);
      }
      defined[name] = Object.freeze({ traversals: ONE_TRAVERSAL, fewest: ONE_TRAVERSAL, keeps: null, output: true, extent: Object.freeze({ rows: output.rows, row: output.row, type: output.type }) });
      continue;
    }
    requireFunction(id, stream.traversals, `${what}: traversals`);
    if (stream.fewest !== undefined) requireFunction(id, stream.fewest, `${what}: fewest`);
    if (stream.keeps !== undefined) requireFunction(id, stream.keeps, `${what}: keeps`);
    defined[name] = Object.freeze({ traversals: stream.traversals, fewest: stream.fewest ?? stream.traversals, keeps: stream.keeps ?? null, output: false, extent: null });
  }
  return Object.freeze(defined);
}

/**
 * The phases that write a block of an output stream (`stream` names it)
 * write its rows and nothing a block cannot hold: a block is whole once a
 * later block is named, and then leaves the run (spilled) or stays in its
 * slot (held), so what writes it reads nothing of it, overwrites nothing in place,
 * owns no state and folds nothing; and each unit's part of it is a range
 * of rows it declares (`writes`), never scattered elements.
 */
function requireOutputPhases(id, streams, phases) {
  for (const [name, phase] of Object.entries(phases)) {
    if (phase.stream === null || !streams[phase.stream].output) continue;
    const what = `phase '${name}' writes blocks of output stream '${phase.stream}'`;
    if (phase.reads !== undefined || phase.overwrites.length > 0 || phase.owns.length > 0 || phase.folds !== null || phase.writes === SCATTERED) {
      refuse(id, 'program-output-phase-extras', `${what}: its units write their rows of the block (writes), and it reads nothing of it, overwrites, owns or folds nothing, and writes no scattered elements.`);
    }
  }
}

/**
 * A program, checked and frozen. Throws a `ContractError` whose code is the
 * rule broken and whose words name the program and the part of it.
 *
 * @param {Object} definition - `{ id, wasm, shape, buffers, phases, plan,
 *   streams?, workers?, work, rounds?, examples? }` (`engine/README.md`, "Writing a program")
 * @returns {Readonly<Program>}
 */
export function defineProgram(definition) {
  if (!isRecord(definition) || !isName(definition.id)) throw new ContractError('program-id', 'A program has an id: a non-empty string.');
  const { id } = definition;
  requireKnownKeys(id, definition, PROGRAM_KEYS, 'a program');
  if (typeof definition.wasm !== 'boolean') refuse(id, 'program-wasm-flag', 'wasm says whether its units call the WebAssembly kernels: true or false.');
  const { tileKernels = false } = definition;
  if (typeof tileKernels !== 'boolean' || (tileKernels && definition.wasm)) refuse(id, 'program-tile-kernels', 'tileKernels is true for a program whose units call the WebAssembly kernels on a small memory outside the arena, and no program calls them there and on the arena (wasm).');
  requireFunction(id, definition.shape, 'shape');
  requireFunction(id, definition.buffers, 'buffers');
  requireFunction(id, definition.work, 'work');
  if (definition.workers !== undefined) requireFunction(id, definition.workers, 'workers');
  if (typeof definition.plan !== 'function' || definition.plan.constructor?.name !== 'GeneratorFunction') {
    refuse(id, 'program-plan-generator', 'plan must be a generator function: it yields each phase call and is answered the merged partials.');
  }
  const declaredStreams = definedStreams(id, definition.streams);
  if (!isRecord(definition.phases) || Object.keys(definition.phases).length === 0) refuse(id, 'program-phases-none', 'phases must name at least one phase.');
  const phases = {};
  for (const [name, phase] of Object.entries(definition.phases)) phases[name] = definedPhase(id, name, phase, declaredStreams);
  requireOutputPhases(id, declaredStreams, phases);
  const streams = streamsByShare(id, definition.wasm, declaredStreams, phases);
  // The same work costs another time where buffers are handed over (each worker holds the arrays, and what one
  // wrote reaches the others between calls), so a rate is stated for each transport.
  const stated = definition.rates ?? Object.fromEntries(TRANSPORTS.map(transport => [transport, {}]));
  if (!isRecord(stated) || Object.keys(stated).length !== TRANSPORTS.length || TRANSPORTS.some(transport => !isRecord(stated[transport]))) {
    refuse(id, 'program-rates-transports', `rates says, for each of ${TRANSPORTS.join(' and ')} and by phase, the nanoseconds one worker takes for one count of its work.`);
  }
  for (const transport of TRANSPORTS) {
    for (const [name, ns] of Object.entries(stated[transport])) {
      if (!Object.hasOwn(phases, name)) refuse(id, 'program-phase-unknown', `rates names '${name}', which is not one of its phases.`);
      const positive = value => typeof value === 'number' && value > 0 && Number.isFinite(value);
      const byGang = isRecord(ns) && Object.keys(ns).length === 2 && positive(ns.alone) && (ns.perOther === 0 || positive(ns.perOther));
      if (!positive(ns) && !byGang) {
        refuse(id, 'program-rate-value', `rates: '${name}' takes ${JSON.stringify(ns)} on ${transport}, not a number of nanoseconds above 0, nor {alone, perOther} (above 0, and 0 or more).`);
      }
      if (TRANSPORTS.some(other => !Object.hasOwn(stated[other], name))) refuse(id, 'program-rate-one-transport', `rates states '${name}' for ${transport} and not for the other transport.`);
    }
  }
  const frozen = rates => Object.freeze(Object.fromEntries(Object.entries(rates).map(([name, ns]) => [name, typeof ns === 'number' ? ns : Object.freeze({ ...ns })])));
  const rates = Object.freeze({ shared: frozen(stated.shared), handed: frozen(stated.handed) });
  const warmup = definition.warmup ?? {};
  if (!isRecord(warmup)) refuse(id, 'program-warmup-record', 'warmup says, by phase, the nanoseconds a run of it takes for its code to come up to speed.');
  for (const [name, ns] of Object.entries(warmup)) {
    if (!Object.hasOwn(phases, name)) refuse(id, 'program-phase-unknown', `warmup names '${name}', which is not one of its phases.`);
    if (typeof ns !== 'number' || !(ns > 0) || !Number.isFinite(ns)) refuse(id, 'program-warmup-value', `warmup: '${name}' takes ${String(ns)}, not a number of nanoseconds above 0.`);
  }
  const examples = definition.examples ?? [];
  if (!Array.isArray(examples)) refuse(id, 'program-examples-list', 'examples must be a list of small cases.');
  const names = new Set();
  for (const example of examples) {
    if (!isRecord(example) || !isName(example.name)) refuse(id, 'program-example-name', 'each example has a name.');
    requireKnownKeys(id, example, EXAMPLE_KEYS, `example '${example.name}'`);
    if (names.has(example.name)) refuse(id, 'program-example-twice', `two examples are named '${example.name}'.`);
    names.add(example.name);
    if (!isRecord(example.params)) refuse(id, 'program-example-params', `example '${example.name}': params must be a record.`);
    requireFunction(id, example.inputs, `example '${example.name}': inputs`);
  }
  return Object.freeze({
    id,
    wasm: definition.wasm,
    tileKernels,
    shape: definition.shape,
    buffers: definition.buffers,
    phases: Object.freeze(phases),
    plan: definition.plan,
    streams,
    workers: definition.workers,
    work: definition.work,
    rates,
    warmup: Object.freeze({ ...warmup }),
    rounds: definedRounds(id, definition.rounds),
    examples: Object.freeze(examples.map(example => Object.freeze({ ...example }))),
  });
}

/**
 * The cut of each stream a run of `program` reads, checked and frozen: one
 * `StreamRun` for every stream the program declares and none it does not.
 * Its integers are safe integers, `blocks` (the blocks of one traversal)
 * among them; its plan holds `Int32Array`s only; and `keep` is the room in
 * bytes the run gives for its kept entries (`keptOf`; 0 unless said).
 *
 * @param {Readonly<Program>} program
 * @param {Record<string, StreamRun>|undefined} streams
 * @returns {Readonly<Record<string, Readonly<StreamRun>>>}
 */
export function checkedStreams(program, streams = {}) {
  const { id } = program;
  if (!isRecord(streams)) refuse(id, 'program-cuts-record', 'a run is handed the cut of each stream it reads, by name.');
  for (const name of Object.keys(streams)) {
    if (!Object.hasOwn(program.streams, name)) refuse(id, 'program-cut-stream-unknown', `a run is handed stream '${name}', which the program does not read.`);
  }
  const checked = {};
  for (const name of Object.keys(program.streams)) {
    const what = `stream '${name}'`;
    const run = streams[name];
    if (!isRecord(run) || !isRecord(run.integers) || !isRecord(run.plan)) refuse(id, 'program-cut-record', `${what}: a run is handed its cut, { integers, plan }.`);
    for (const [key, value] of Object.entries(run.integers)) {
      if (!Number.isSafeInteger(value)) refuse(id, 'program-cut-integer', `${what}: its integer '${key}' is ${String(value)}, not an integer.`);
    }
    if (!isCount(run.integers.blocks)) refuse(id, 'program-cut-blocks', `${what}: its integers say how many blocks one traversal has (blocks), 0 or more.`);
    for (const own of ['resident', 'keep']) {
      if (Object.hasOwn(run.integers, own)) refuse(id, 'program-cut-resident', `${what}: its integers are the cut's, and '${own}' is not one: whether a run holds or keeps it is the run's (shapeOf).`);
    }
    if (program.streams[name].output) requireRowsCut(id, what, run.integers);
    for (const [key, value] of Object.entries(run.plan)) {
      if (!(value instanceof Int32Array)) refuse(id, 'program-cut-plan-array', `${what}: its plan's '${key}' is not an Int32Array.`);
    }
    const { keep = 0 } = run;
    if (!isCount(keep) || (keep > 0 && program.streams[name].keeps === null)) refuse(id, 'program-cut-keep', `${what}: keep is the room in bytes for the entries a run keeps of it, 0 or more, and 0 where the program keeps none; not ${String(keep)}.`);
    checked[name] = Object.freeze({ integers: Object.freeze({ ...run.integers }), plan: Object.freeze({ ...run.plan }), keep });
  }
  return Object.freeze(checked);
}

/**
 * The plan arrays of a run's streams, by stream (what `plan`, `writes`,
 * `weight` and the units are handed).
 *
 * @param {Readonly<Record<string, Readonly<StreamRun>>>} streams - `checkedStreams`
 * @returns {StreamPlans}
 */
export function streamPlansOf(streams) {
  return Object.freeze(Object.fromEntries(Object.entries(streams).map(([name, run]) => [name, run.plan])));
}

/**
 * Whether stream `name` is an **output stream** of the run (`{ output: {
 * rows, row, type } }`): a streamed output, a matrix of `rows` rows of `row`
 * elements of `type` (each from the parameters and the inputs' lengths),
 * written block after block by its phases, never read by them.
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @returns {boolean}
 */
export function isOutputStream(program, name) {
  return program.streams[name]?.output === true;
}

/**
 * The bytes one block of an output stream holds unless its cut says otherwise
 * (`rowsCut`): a scheduling choice, never a bound on what is made. A block
 * is the rows a call's units write together, and what the run hands on at
 * once where it spills the stream: larger blocks give a gang more units a
 * call and fewer barriers, smaller ones hold less in the slots
 * (measured: Compute's decision record).
 */
const OUTPUT_BLOCK_BYTES = 2 ** 26;

/**
 * The cut of a matrix of whole rows into blocks of `blockRows` rows (the
 * last may hold fewer): the cut of an output stream, and of every stream that
 * reads one. Integers only, no plan arrays: block `b` holds rows
 * `[b · blockRows, min(rows, (b + 1) · blockRows))`, each of `row`
 * elements. Which rows a block holds follows memory, never the data: no
 * byte of a result may depend on it, which the comparison holds by running
 * every example under several cuts.
 *
 * Unless said, a block holds as many rows as `OUTPUT_BLOCK_BYTES` holds,
 * rounded down to a multiple of the `workers` that write it (never fewer
 * than they are): a call's units are its block's rows, and a call ends when
 * its last unit does, so rows left over past a multiple keep a few workers
 * busy while the others wait. Where one block holds every row it is one
 * block, whatever the workers.
 *
 * @param {{rows: number, row: number, blockRows?: number, bytesPerElement?: number, workers?: number}} matrix - `rows`;
 *   `row`, the elements of one row (1 or more); `blockRows`, the rows of one block (unless said, the default above, at
 *   `bytesPerElement` bytes an element, 4 unless said, for `workers` workers, 1 unless said)
 * @returns {Readonly<StreamRun>} `integers`: `{ blocks, rows, row, blockRows }`
 */
export function rowsCut({ rows, row, blockRows, bytesPerElement = 4, workers = 1 }) {
  if (!Number.isSafeInteger(workers) || workers < 1) refuse('rowsCut', 'gang-size', `a cut of rows is written by one worker or more, not ${String(workers)}.`);
  const fits = Math.max(1, Math.floor(OUTPUT_BLOCK_BYTES / (Math.max(1, row) * bytesPerElement)));
  const asked = blockRows ?? (fits >= rows ? fits : Math.max(workers, fits - (fits % workers)));
  // A block never holds more rows than there are: one block of every row is the same cut whatever more was asked.
  const rowsABlock = Math.max(1, Math.min(asked, rows));
  const integers = { blocks: Math.ceil(rows / rowsABlock), rows, row, blockRows: rowsABlock };
  requireRowsCut('rowsCut', 'a cut of rows', integers);
  return Object.freeze({ integers: Object.freeze(integers), plan: Object.freeze({}) });
}

/**
 * The cut of output stream `name` of a run (`rowsCut`): its rows and a
 * row's elements as the program says them for these parameters and inputs,
 * `blockRows` a block (unless said, the default block for the `workers`
 * that write it).
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Object} params
 * @param {Record<string, number>} inputLengths
 * @param {{blockRows?: number, workers?: number}} [options]
 * @returns {Readonly<StreamRun>}
 */
export function outputCutOf(program, name, params, inputLengths, { blockRows, workers } = {}) {
  const { extent } = program.streams[name] ?? {};
  if (!isOutputStream(program, name) || extent === null || extent === undefined) refuse(program.id, 'program-stream-not-output', `stream '${name}' is no output stream of it.`);
  const rows = extent.rows(params, inputLengths);
  const row = extent.row(params, inputLengths);
  if (!isCount(rows) || !Number.isSafeInteger(row) || row < 1) refuse(program.id, 'program-output-stream-size', `output stream '${name}' is said to be ${String(rows)} by ${String(row)}: no matrix of whole rows.`);
  return rowsCut({ rows, row, blockRows, workers, bytesPerElement: ELEMENTS[extent.type].Type.BYTES_PER_ELEMENT });
}

/**
 * Every output stream of a run cut as the program's own rows say, the
 * default block a block (`outputCutOf`): what a run whose caller cut none
 * is handed, and what it is priced at.
 *
 * @param {Readonly<Program>} program
 * @param {Object} params
 * @param {Record<string, number>} inputLengths
 * @returns {Record<string, Readonly<StreamRun>>}
 */
export function outputCutsOf(program, params, inputLengths) {
  return Object.fromEntries(Object.keys(program.streams).filter(name => isOutputStream(program, name)).map(name => [name, outputCutOf(program, name, params, inputLengths)]));
}

/**
 * An output stream as an example or a test gives it: its cut, `blockRows`
 * rows a block, and any other cut a comparison asks for
 * (`cut({ slotEntries })`: as many rows a block as `slotEntries` elements
 * hold, at least one; `tests/helpers/compare-program.mjs`).
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Object} params
 * @param {Record<string, number>} inputLengths
 * @param {number} blockRows
 */
export function outputRows(program, name, params, inputLengths, blockRows) {
  const cutOf = rowsABlock => outputCutOf(program, name, params, inputLengths, { blockRows: rowsABlock });
  const { row } = cutOf(blockRows).integers;
  /** @param {{slotEntries?: number}} [asked] */
  const cut = ({ slotEntries } = {}) => cutOf(slotEntries === undefined ? blockRows : Math.max(1, Math.floor(slotEntries / row)));
  return { output: true, ...cutOf(blockRows), cut };
}

/**
 * A cut of rows, checked (`rowsCut`): its rows, its row's elements and its
 * rows a block are whole numbers (a row of at least one element, a block of
 * at least one row), and its blocks are what they cut the rows into.
 *
 * @param {string} id - The program, for a refusal
 * @param {string} what
 * @param {Readonly<Record<string, number>>} integers
 */
function requireRowsCut(id, what, integers) {
  const { blocks, rows, row, blockRows } = integers;
  if (!isCount(rows) || !Number.isSafeInteger(row) || row < 1 || !Number.isSafeInteger(blockRows) || blockRows < 1) {
    refuse(id, 'rows-cut-integers', `${what} is cut in whole rows: its integers say its rows (0 or more), its row's elements and its rows a block (1 or more each), not ${JSON.stringify({ rows, row, blockRows })}.`);
  }
  if (blocks !== Math.ceil(rows / blockRows)) refuse(id, 'rows-cut-blocks', `${what}: ${formatCountOf(rows, 'row')} in blocks of ${blockRows} are ${Math.ceil(rows / blockRows)} blocks, not ${String(blocks)}.`);
}

/**
 * The head of block `block` of a stream cut in rows (`rowsCut`), as every
 * executor writes it where the run writes the block and whoever fills a
 * stream that reads it writes it: `[first row, end row, rows, traversal]`.
 *
 * @param {Readonly<Record<string, number>>} integers - The cut's (`rowsCut`)
 * @param {number} block - Of one traversal
 * @param {number} traversal
 * @param {Int32Array} into - The head part (`STREAM_HEAD_LENGTH` elements)
 */
export function rowsHead(integers, block, traversal, into) {
  const first = Math.min(integers.rows, block * integers.blockRows);
  const end = Math.min(integers.rows, first + integers.blockRows);
  into[0] = first;
  into[1] = end;
  into[2] = end - first;
  into[3] = traversal;
}

/**
 * The part of an output stream that holds a block's rows: its one part
 * beside its head (`buffersOf` holds an output stream to it).
 *
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @param {string} stream
 * @returns {Readonly<BufferSpec>}
 */
export function outputPartOf(specs, stream) {
  const head = streamHeadOf(specs, stream);
  return /** @type {Readonly<BufferSpec>} */ (Object.values(specs).find(spec => spec.stream === stream && spec.name !== head));
}

/**
 * Each output stream of a run, checked against its cut: its rows part
 * holds one block (`blockRows × row` elements). Answers the output streams
 * by name, with that part.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @param {Readonly<Record<string, Readonly<StreamRun>>>} streams - `checkedStreams`
 * @returns {Readonly<Record<string, Readonly<BufferSpec>>>}
 */
export function outputStreamsOf(program, specs, streams) {
  const made = {};
  for (const [name, run] of Object.entries(streams)) {
    if (!isOutputStream(program, name)) continue;
    const part = outputPartOf(specs, name);
    const { blockRows, row } = run.integers;
    if (part.type !== program.streams[name].extent?.type) refuse(program.id, 'program-output-part-type', `output stream '${name}' writes ${program.streams[name].extent?.type} rows, and its part '${part.name}' is ${part.type}.`);
    if (part.length !== blockRows * row) refuse(program.id, 'program-output-part-length', `stream '${name}' is written in blocks of ${formatCountOf(blockRows, 'row')} of ${formatCountOf(row, 'element')}: its part '${part.name}' holds one block, ${formatCountOf(blockRows * row, 'element')}, not ${part.length}.`);
    made[name] = part;
  }
  return Object.freeze(made);
}

/**
 * How many blocks of stream `name` a run may name: its traversals times the
 * blocks of one traversal.
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @param {Readonly<StreamRun>} run
 * @returns {number}
 */
function streamBlocksOf(program, name, S, params, run) {
  const traversals = program.streams[name].traversals(S, params);
  if (!isCount(traversals)) refuse(program.id, 'program-stream-traversals', `stream '${name}': traversals is ${String(traversals)}, not a whole number.`);
  return traversals * run.integers.blocks;
}

/**
 * Whether a run holds a stream **resident**: its slots hold every block of
 * one traversal, so the blocks its first traversal was filled with stay in
 * them and a later traversal names them again instead of having them filled
 * again. Each traversal holds the same blocks, so no byte of a result
 * depends on it. Whoever plans the run chooses the slots
 * (`app/worker-pool/kernel-run.js`, as the memory room holds them); a
 * traversal of no more blocks than a run holds anyway is resident at no
 * cost.
 *
 * @param {Readonly<StreamRun>} run - The stream's cut
 * @param {number} slots - The blocks its slots hold at once
 * @returns {boolean}
 */
export function isResident(run, slots) {
  const whole = residentSlotsOf(run);
  return whole !== null && slots >= whole;
}

/**
 * The slots that hold a run's stream resident (`isResident`): every block of
 * one traversal. A stream of no blocks is filled with nothing and read on
 * no traversal, so it has nothing to hold: null, and a planner leaves it as
 * it is, in the one slot every stream holds at least
 * (`engine/chain.js`).
 *
 * @param {Readonly<StreamRun>} run - The stream's cut
 * @returns {number|null}
 */
export function residentSlotsOf(run) {
  const { blocks } = run.integers;
  return blocks > 0 ? blocks : null;
}

/**
 * The block whose filling holds what a call naming block `block` reads: the
 * block itself, or for a resident stream the same block of the first
 * traversal. A call reads slot `heldBlockOf(…) % slots`, and waits for that
 * block to be filled.
 *
 * @param {Readonly<StreamRun>} run
 * @param {number} slots
 * @param {number} block
 * @returns {number}
 */
export function heldBlockOf(run, slots, block) {
  return isResident(run, slots) ? block % run.integers.blocks : block;
}

/**
 * How many blocks whoever fills stream `name` of a run writes: every block
 * the run may name, or a resident stream's first traversal.
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @param {Readonly<StreamRun>} run
 * @param {number} slots - The blocks its slots hold at once
 * @returns {number}
 */
export function filledBlocksOf(program, name, S, params, run, slots) {
  const named = streamBlocksOf(program, name, S, params, run);
  return isResident(run, slots) ? Math.min(named, run.integers.blocks) : named;
}

/**
 * A run's shape: what `program.shape` makes of the parameters, the lengths
 * of the inputs and each stream's integers, checked (integers only: every
 * worker of a gang is handed the same record and lays out the same buffers
 * from it) and frozen.
 *
 * A stream's integers are its cut's, and `resident`: 1 where the run's slots
 * hold a whole traversal (`isResident`), so what a phase overwrites of a
 * block of the first traversal (`Phase.overwrites`) is what every later
 * traversal reads of it; 0 where each traversal's blocks are filled anew;
 * and `keep`: the room for its kept entries, in bytes (`keptOf`).
 * No byte of a result may follow it: a program reads it to choose whether
 * it makes a value once a run or where the value is read, and the
 * comparison runs every example both ways.
 *
 * @param {Readonly<Program>} program
 * @param {Object} params
 * @param {Record<string, number>} inputLengths - Elements of each input, by name
 * @param {Readonly<Record<string, Readonly<StreamRun>>>} [streams] - `checkedStreams`
 * @param {Readonly<Record<string, number>>} [slots] - By stream: the blocks its slots hold at once
 * @returns {Readonly<Record<string, number>>}
 */
export function shapeOf(program, params, inputLengths, streams = checkedStreams(program), slots = {}) {
  const records = Object.entries(streams).map(([name, run]) => {
    if (isOutputStream(program, name)) {
      // Its cut is of the matrix the run writes, as the program says it for these parameters and inputs.
      const { rows, row } = outputCutOf(program, name, params, inputLengths).integers;
      if (run.integers.rows !== rows || run.integers.row !== row) refuse(program.id, 'program-output-cut-size', `output stream '${name}' is ${formatCountOf(rows, 'row')} of ${formatCountOf(row, 'element')} here, and is cut as ${run.integers.rows} of ${run.integers.row}.`);
    }
    const count = slots[name];
    if (!isCount(count) || count < 1) refuse(program.id, 'stream-slots', `stream '${name}': a run's shape is made knowing the blocks its slots hold at once, one or more, not ${String(count)}.`);
    return [name, { ...run.integers, resident: isResident(run, count) ? 1 : 0, keep: run.keep }];
  });
  const S = program.shape(params, inputLengths, Object.fromEntries(records));
  if (!isRecord(S)) refuse(program.id, 'program-shape-record', 'shape must answer a record of integers.');
  for (const [name, value] of Object.entries(S)) {
    if (!Number.isSafeInteger(value)) refuse(program.id, 'program-shape-integer', `shape: '${name}' is ${String(value)}, not an integer.`);
  }
  return Object.freeze({ ...S });
}

/**
 * @typedef {Object} BufferSpec
 * @property {string} name
 * @property {string} type - A name of `ELEMENTS`
 * @property {Float32ArrayConstructor|Float64ArrayConstructor|Int32ArrayConstructor|Uint32ArrayConstructor|Uint16ArrayConstructor|Uint8ArrayConstructor} Type
 * @property {number} length - Elements (a stream part: of one slot)
 * @property {number} expected - Of an output with room for more than a run fills (a graph's entries), the elements a run
 *   is expected to fill; else its length. The work of a step that reads it is stated by them (`engine/chain.js`)
 * @property {number} row - Elements of one row: what crosses a thread in pieces is cut between rows
 * @property {number} bytes
 * @property {'input'|'state'|'output'|'scratch'|'stream'} role
 * @property {boolean} consumed - An input the program overwrites
 * @property {string|null} over - The buffer this one is laid over
 * @property {string|null} stream - The stream a `stream` part belongs to
 * @property {Readonly<{by: number, row: number, viewed: number}>|null} owned - Owned state: `by` parts of `row` elements,
 *   part `u` unit `u`'s; in how many runs of equal length a unit is handed views of each (`UnitContext.parts`; 0: none)
 * @property {Readonly<{entries: string}>|null} held - Held by rows (`heldOf`): the buffer of row pointers its rows'
 *   entries are found by (row `r`'s are elements `[entries[r], entries[r + 1])`)
 * @property {boolean} first - An output that only calls which run on the first worker write (`runsOnFirst`): on
 *   handed-over buffers no other worker holds it, where no later step reads it (`engine/held.js`)
 * @property {string|null} keeps - The stream whose entries the run keeps in it (`keptOf`)
 * @property {boolean} forKernels - Scratch in the kernels' memory outside the arena (`Program.tileKernels`)
 * @property {Readonly<{with: string, part: number, parts: number, whole: boolean}>|null} pair - One of a pair of
 *   state buffers (`pairOf`): its partner, the elements of a part (part `u`: `[u × part, (u + 1) × part)`, the last cut
 *   at its length), how many parts, and whether it is the one declared first (laid out whole on every transport; its
 *   partner, handed over, is held by each member as its own parts only: `engine/layout.js` `chainLayout`)
 */

/**
 * A pair of state buffers a program writes in turn, each call that writes
 * one reading the other anywhere (two snapshots: the one a step reads and
 * the one it writes). On handed-over buffers each member holds the last one
 * written whole and of the other only the parts its own units write
 * (`engine/member.js`, "A pair"), so a gang holds one buffer a member and
 * one buffer's parts between them, not two buffers a member. What it asks
 * of the program:
 *
 * - a call writes at most one of the pair; its unit `u` writes only part
 *   `u` of it, and nothing of the other; its phase has a unit a part and no
 *   weight, so unit `u` runs on the same member in every call that writes
 *   either (as owned state's parts do: `engine/share.js` `UnitRuns.even`);
 * - a unit reads of the pair only the one written last, anywhere (in a call
 *   that writes one, the other), and of the one its call writes nothing;
 * - a unit indexes either at `i − c.from[name]` (`UnitContext.from`): 0
 *   wherever a buffer is whole (one thread, shared memory, the one written
 *   last), the first element of the member's parts where it holds those.
 *
 * The write guard (`engine/inline.js`) holds a run to it: what is not held
 * whole on a member is poisoned in one thread, so a read of it gives other
 * bytes than the gangs do, and a comparison fails. A WebAssembly program's
 * kernels take whole buffers: it declares no pair.
 *
 * @param {string} id
 * @param {string} what
 * @param {Object} buffer
 * @returns {Readonly<{with: string, part: number, parts: number, whole: boolean}>|null} `whole` set by `buffersOf`
 */
function pairOf(id, what, buffer) {
  if (buffer.pair === undefined) return null;
  const { pair } = buffer;
  if (buffer.role !== 'state' || buffer.owned !== undefined || buffer.over !== undefined) refuse(id, 'pair-buffer-state', `${what}: a pair is two state buffers that are not owned and lie over nothing.`);
  if (!isRecord(pair) || !isName(pair.with) || !Number.isSafeInteger(pair.part) || pair.part < 1 || Object.keys(pair).some(key => key !== 'with' && key !== 'part')) {
    refuse(id, 'pair-record', `${what}: pair is { with, part }: the other buffer of the pair and the elements of one part.`);
  }
  return { with: pair.with, part: pair.part, parts: Math.ceil(buffer.length / pair.part), whole: true };
}

/**
 * An input or an output **held by rows**: a graph's entries (its columns,
 * its weights), whose row `r` is elements `[entries[r], entries[r + 1])`,
 * `entries` a buffer of row pointers of the same role (an input's are an
 * input, an output's an output; one 32-bit integer a row and one more). On
 * handed-over buffers each worker holds of it only the entries of the rows
 * its own units are about (`Phase.rows`), outside its arena, and the gang
 * holds it about once rather than once a worker (`engine/held.js`,
 * `engine/member.js`). So does an output no later step reads, which the
 * first worker holds whole and hands out. What it asks of the program:
 *
 * - every unit that reads the buffer, or writes it, is of a phase that says
 *   the rows each unit is about (`rows`), and reads or writes only those
 *   rows' entries; a phase that says no rows touches it nowhere;
 * - such a phase has no weight, and the phases that say rows hand each
 *   worker rows apart from every other worker's (`engine/held.js`
 *   `heldRowsOf`);
 * - a unit indexes it at `e − c.from[name]` (`UnitContext.from`): 0 where it
 *   is whole (one thread, shared memory, a gang of one), the first entry of
 *   the worker's rows where it holds those.
 *
 * A unit writes every entry of an output it declares: what a worker sends the
 * first of its window is what the window holds.
 *
 * The write guard (`engine/inline.js`) holds a run to it: each unit is
 * handed its own rows' entries alone, so a read of another's gives other
 * bytes than the gangs do, and a comparison fails. No kernel of a
 * WebAssembly program points into it (`engine/layout.js` `NO_POINTER`): a
 * unit copies the entries a kernel reads into its scratch.
 *
 * @param {string} id
 * @param {string} what
 * @param {Object} buffer
 * @returns {Readonly<{entries: string}>|null}
 */
function heldOf(id, what, buffer) {
  if (buffer.held === undefined) return null;
  const { held } = buffer;
  if (buffer.role !== 'input' && buffer.role !== 'output') refuse(id, 'held-buffer-role', `${what}: a buffer held by rows is an input or an output.`);
  if (buffer.over !== undefined || buffer.consumed !== undefined) refuse(id, 'held-buffer-plain', `${what}: a buffer held by rows lies over nothing and is not consumed.`);
  if (!isRecord(held) || !isName(held.entries) || Object.keys(held).some(key => key !== 'entries')) {
    refuse(id, 'held-record', `${what}: held is { entries }: the buffer of row pointers its rows' entries are found by.`);
  }
  return Object.freeze({ entries: held.entries });
}

/**
 * **Owned state**: a state buffer cut into `by` parts of `row` elements,
 * part `u` unit `u`'s in every call that owns it (`Phase.owns`). What it asks
 * of the program:
 *
 * - only a call that owns it writes it, unit `u` part `u` alone (the guard
 *   and the handed-over gang refuse any other write: `engine/layout.js`
 *   `WrittenRanges`); a buffer other calls write under some shape (the rows
 *   of a pass by cells, say) is plain state under it, which a phase that
 *   owns it under another shape writes as any state is;
 * - a unit reads it only in a call that owns it, its own part, or by a fold
 *   that owns it; else on the first worker after `['gather', name]`, in a
 *   call that runs there (`runsOnFirst`);
 * - a unit that copies its whole part does it by the browser's own copy,
 *   through the view made once for the run (`viewed: 1`, `c.parts[name][u]`),
 *   since a view of its own would be one more thing a unit makes; one that
 *   copies a run of its part, one of `viewed` of equal length, by that run's
 *   (`c.parts[name][u · viewed + run]`);
 * - a unit indexes it at `i − c.from[name]` (`UnitContext.from`): 0 wherever
 *   it is whole (one thread, shared memory, the first worker of a step that
 *   gathers it), the first element of the worker's parts where it holds
 *   those (handed over: `engine/layout.js` `chainLayout`, the arena's tail).
 *   A kernel's pointer to it (`UnitContext.at`) is that element's, so a
 *   WebAssembly program hands its kernels the same `i − c.from[name]`.
 *
 * No buffer lies over it.
 *
 * @param {string} id
 * @param {string} what
 * @param {Object} buffer
 * @returns {Readonly<{by: number, row: number, viewed: number}>|null}
 */
function ownedOf(id, what, buffer) {
  if (buffer.owned === undefined) return null;
  const { owned } = buffer;
  if (buffer.role !== 'state') refuse(id, 'owned-buffer-state', `${what}: only state is owned.`);
  const { viewed = 0 } = owned ?? {};
  if (!isRecord(owned) || !isCount(owned.by) || !Number.isSafeInteger(owned.row) || owned.row < 1 || !isCount(viewed) || (viewed > 0 && owned.row % viewed !== 0) || Object.keys(owned).some(key => !['by', 'row', 'viewed'].includes(key))) {
    refuse(id, 'owned-record', `${what}: owned is { by, row }: the parts it is cut into and the elements of one part; and viewed, the runs of equal length each part is viewed in.`);
  }
  if (owned.by * owned.row !== buffer.length) refuse(id, 'owned-buffer-length', `${what}: ${formatCountOf(owned.by, 'owned part')} of ${formatCountOf(owned.row, 'element')} are not its length (${buffer.length}).`);
  return Object.freeze({ by: owned.by, row: owned.row, viewed });
}

/**
 * The room a run **keeps** entries of stream `keeps` in: owned state of
 * bytes that its units fill as they need, not each its own part. A program
 * that reads a stream on many traversals may keep each block's entries as
 * its units need them, and read them there from then on. What it asks of
 * the program:
 *
 * - the stream says how many bytes every block's entries take so
 *   (`keeps: (S, params) => { least, most, expected }`, null where a run keeps
 *   none), and the run gives it room for the most, or what the memory has
 *   where that is less, or no room where that is less than is expected of
 *   one that says it is kept `whole` (`StreamRun.keep`, the shape's `keep`): the buffer's
 *   length follows from it, in as many parts as the units that own it. What
 *   is expected is said to a person and priced, and decides nothing: a
 *   buffer takes a machine's memory as it is written, not as it is made;
 * - how much room it is given changes no phase's units, nor what a unit reads
 *   of a stream: a planner that tries several makes the streams' shares once
 *   (`engine/chain.js` `sharesShape`);
 * - in the first traversal, a unit of a phase that owns the buffer takes the
 *   room it needs (`c.keep(count)`, elements of it, the first in `c.v`, or −1:
 *   none is left) and notes where in owned state of its own; it writes the
 *   buffer nowhere else, and reads there only what unit `u` wrote;
 * - the plan says once, before it names a block of a later traversal, how many
 *   blocks every unit kept, the first of the traversal
 *   (`['kept', stream, blocks]`). It names those no more, and whoever fills
 *   the stream leaves them out of every later traversal (`filledBlocksOf`
 *   counts them still: as many as are filled at most). A run that is given no
 *   room says nothing and names every block of every traversal.
 *
 * On handed-over buffers a member's room is its own units' parts, and on
 * shared memory every member takes from the one buffer (`engine/keep.js`).
 * Which blocks are kept follows memory and which worker ran which unit: no
 * byte of a result may. The buffer is not cleared when a run starts.
 *
 * @param {Readonly<Program>} program
 * @param {string} what
 * @param {Object} buffer
 * @returns {string|null}
 */
function keptOf(program, what, buffer) {
  if (buffer.keeps === undefined) return null;
  const { keeps } = buffer;
  if ((program.streams[keeps]?.keeps ?? null) === null) refuse(program.id, 'program-keeps-stream', `${what} keeps the entries of '${String(keeps)}', which is no stream that says what they take (keeps).`);
  if ((buffer.type !== 'u8' && buffer.type !== 'i32') || buffer.role !== 'state' || buffer.owned === undefined) refuse(program.id, 'program-keeps-buffer', `${what} keeps a stream's entries: it is owned state of bytes or words (u8, i32).`);
  return keeps;
}

/**
 * The bytes a run's entries of stream `name` take, kept (`keptOf`): `least` at
 * the least, `most` at the most, `expected` as far as is known before they are
 * read, `whole` where a room for a share of them is of no use; null for a
 * stream it keeps none of.
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @returns {{least: number, most: number, expected: number, whole: boolean}|null}
 */
export function keptBytesSaid(program, name, S, params) {
  const said = program.streams[name].keeps?.(S, params) ?? null;
  if (said !== null && !(isCount(said.least) && isCount(said.expected) && isCount(said.most) && said.expected > 0 && said.least <= said.expected && said.expected <= said.most && [undefined, true, false].includes(said.whole))) {
    refuse(program.id, 'program-keeps-bytes', `stream '${name}': keeps says the bytes its entries take, kept: { least, most, expected }, whole numbers in that order (least, expected, most), and whole: true where a share of them is not worth its room; or null.`);
  }
  return said === null ? null : { least: said.least, most: said.most, expected: said.expected, whole: said.whole === true };
}

/**
 * The buffer a run keeps a stream's entries in (`keptOf`), or null: it has
 * none, or no room was given for it.
 *
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @returns {Readonly<BufferSpec>|null}
 */
export function keepOf(specs) {
  return Object.values(specs).find(spec => spec.keeps !== null && spec.length > 0) ?? null;
}

/**
 * The rows `[from, to)` unit `u` of phase `name` is about (`Phase.rows`), checked.
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {number} u
 * @returns {readonly [number, number]}
 */
export function unitRowsOf(program, name, S, u) {
  const rows = program.phases[name].rows?.(S, u);
  if (!Array.isArray(rows) || rows.length !== 2 || !isCount(rows[0]) || !Number.isSafeInteger(rows[1]) || rows[1] < rows[0]) {
    refuse(program.id, 'program-unit-rows', `phase '${name}': rows of unit ${u} are ${JSON.stringify(rows)}, not [from, to), 0 <= from <= to.`);
  }
  return rows;
}

/**
 * The one of a pair (`pairOf`) call `call` writes, or null: what the first
 * of its units to write one of them writes (a call writes one at most), as
 * its phase's `writes` says, so every worker finds the same before any unit
 * runs.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @param {PhaseCall} call
 * @param {Readonly<Record<string, number>>} S
 * @param {StreamPlans} P
 * @returns {string|null}
 */
export function pairWrittenBy(program, specs, call, S, P) {
  const { writes } = call.phase;
  if (typeof writes !== 'function') return null;
  const probe = {
    found: /** @type {string|null} */ (null),
    write(name) {
      if (this.found === null && Object.hasOwn(specs, name) && specs[name].pair !== null) this.found = name;
    },
  };
  const units = unitsOf(program, call.name, S);
  for (let u = 0; u < units && probe.found === null; u++) writes(S, call.a, u, P, /** @type {any} */ (probe));
  return probe.found;
}

/** The buffers of each frozen shape asked for, by its program (`buffersOf`). @type {WeakMap<object, {program: object, specs: Readonly<Record<string, Readonly<BufferSpec>>>}>} */
const BUFFERS = new WeakMap();

/**
 * A run's buffers: what `program.buffers(S)` declares, checked and frozen,
 * in declaration order. They follow from the shape alone, so a frozen one
 * (`shapeOf`) is asked once: a planner that tries many plans, and each
 * question about a step's work, find them made.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @returns {Readonly<Record<string, Readonly<BufferSpec>>>}
 */
export function buffersOf(program, S) {
  const made = BUFFERS.get(S);
  if (made?.program === program) return made.specs;
  const specs = declaredBuffers(program, S);
  if (Object.isFrozen(S)) BUFFERS.set(S, { program, specs });
  return specs;
}

/**
 * What `program.buffers(S)` declares, checked (`buffersOf`).
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @returns {Readonly<Record<string, Readonly<BufferSpec>>>}
 */
function declaredBuffers(program, S) {
  const { id } = program;
  const declared = program.buffers(S);
  if (!isRecord(declared) || Object.keys(declared).length === 0) refuse(id, 'program-buffers-none', 'buffers must declare at least one buffer.');
  /** @type {Record<string, Readonly<BufferSpec>>} */
  const specs = {};
  for (const [name, buffer] of Object.entries(declared)) {
    const what = `buffer '${name}'`;
    if (!isRecord(buffer)) refuse(id, 'program-buffer-record', `${what} must be a record of type, length and role.`);
    requireKnownKeys(id, buffer, BUFFER_KEYS, what);
    const Type = Object.hasOwn(ELEMENTS, buffer.type) ? ELEMENTS[buffer.type].Type : undefined;
    if (Type === undefined) refuse(id, 'program-buffer-type', `${what}: type is one of ${Object.keys(ELEMENTS).join(', ')}, not '${String(buffer.type)}'.`);
    if (!isCount(buffer.length)) refuse(id, 'program-buffer-length', `${what}: length is ${String(buffer.length)}, not a whole number of elements.`);
    const { expected = buffer.length } = buffer;
    if (expected !== buffer.length && (!isCount(expected) || expected > buffer.length || buffer.role !== 'output')) {
      refuse(id, 'program-buffer-expected', `${what}: expected is ${String(expected)}: only an output says the elements a run is expected to fill, a whole number of its ${buffer.length} at most.`);
    }
    if (!BUFFER_ROLES.includes(buffer.role)) refuse(id, 'program-buffer-role', `${what}: role is one of ${BUFFER_ROLES.join(', ')}, not '${String(buffer.role)}'.`);
    if (buffer.consumed !== undefined && (buffer.consumed !== true || buffer.role !== 'input')) {
      refuse(id, 'program-buffer-consumed', `${what}: consumed is true, and only an input can be consumed.`);
    }
    if (buffer.over !== undefined && !isName(buffer.over)) refuse(id, 'program-over-name', `${what}: over names another buffer.`);
    if (buffer.first !== undefined && (buffer.first !== true || buffer.role !== 'output' || buffer.over !== undefined || buffer.held !== undefined)) {
      refuse(id, 'program-buffer-first', `${what}: first is true, of an output that lies over nothing and is not held by rows: only calls that run on the first worker write it.`);
    }
    if (buffer.forKernels !== undefined && (buffer.forKernels !== true || buffer.role !== 'scratch' || !program.tileKernels)) {
      refuse(id, 'program-buffer-for-kernels', `${what}: forKernels is true, of scratch of a program that calls the kernels on a small memory outside the arena (tileKernels).`);
    }
    const stream = buffer.stream ?? null;
    if ((stream !== null) !== (buffer.role === 'stream')) refuse(id, 'program-stream-part-role', `${what}: a stream part, and only one, names its stream (role 'stream', stream: name).`);
    if (stream !== null) {
      if (!Object.hasOwn(program.streams, stream)) refuse(id, 'program-stream-undeclared', `${what} is a part of stream '${String(stream)}', which the program does not declare.`);
      if (buffer.over !== undefined || buffer.row !== undefined) refuse(id, 'program-stream-part-place', `${what}: a stream part lies in its own slots, in no rows and over no other buffer.`);
    }
    const row = buffer.row ?? 1;
    if (!Number.isSafeInteger(row) || row < 1 || buffer.length % row !== 0) {
      refuse(id, 'program-buffer-row', `${what}: row is the elements of one of its rows, a whole number its length (${buffer.length}) is a multiple of, not ${String(row)}.`);
    }
    specs[name] = Object.freeze({
      name,
      type: buffer.type,
      Type,
      length: buffer.length,
      expected,
      row,
      bytes: buffer.length * Type.BYTES_PER_ELEMENT,
      role: buffer.role,
      consumed: buffer.consumed === true,
      over: buffer.over ?? null,
      stream,
      owned: ownedOf(id, what, buffer),
      keeps: keptOf(program, what, buffer),
      forKernels: buffer.forKernels === true,
      pair: pairOf(id, what, buffer),
      held: heldOf(id, what, buffer),
      first: buffer.first === true,
    });
  }
  // A buffer held by rows finds its rows' entries by row pointers of its own role, which are held whole.
  for (const spec of Object.values(specs)) {
    if (spec.held === null) continue;
    const what = `buffer '${spec.name}'`;
    const pointers = Object.hasOwn(specs, spec.held.entries) ? specs[spec.held.entries] : undefined;
    if (pointers === undefined || pointers.role !== spec.role || pointers.type !== 'i32' || pointers.row !== 1 || pointers.held !== null || pointers.length < 1) {
      refuse(id, 'held-buffer-pointers', `${what} is held by rows of '${spec.held.entries}', which is no buffer of row pointers (an ${spec.role} of 32-bit integers, one a row and one more, held whole).`);
    }
    if (Object.values(specs).some(under => under.over === spec.name)) refuse(id, 'program-over-kept-in-parts', `${what} is held by rows: no buffer lies over it.`);
    if (!Object.values(program.phases).some(phase => phase.rows !== undefined)) refuse(id, 'held-buffer-no-rows', `${what} is held by rows, and no phase says the rows its units are about (rows).`);
  }
  if (Object.values(specs).filter(spec => spec.keeps !== null).length > 1) refuse(id, 'program-keeps-twice', 'one buffer keeps the entries of one stream (keeps).');
  // A pair's two buffers name each other and are cut alike; the one declared first is laid out whole.
  for (const spec of Object.values(specs)) {
    if (spec.pair === null) continue;
    const what = `buffer '${spec.name}'`;
    const other = Object.hasOwn(specs, spec.pair.with) ? specs[spec.pair.with] : undefined;
    if (program.wasm) refuse(id, 'program-wasm-whole-buffers', `${what} is one of a pair, and a WebAssembly program's kernels take whole buffers: it declares no pair.`);
    if (other?.pair?.with !== spec.name || other.name === spec.name) refuse(id, 'pair-partner', `${what} is paired with '${spec.pair.with}', which is no buffer paired with it.`);
    if (other.type !== spec.type || other.length !== spec.length || other.pair.part !== spec.pair.part) refuse(id, 'pair-alike', `${what} and '${other.name}' are a pair: the same type, length and part.`);
    if (Object.values(specs).some(under => under.over === spec.name)) refuse(id, 'program-over-kept-in-parts', `${what} is one of a pair: no buffer lies over it.`);
  }
  // Owned state lies in the arena's tail on handed-over buffers, each worker holding its own parts from `c.from`: nothing
  // lies over it.
  for (const spec of Object.values(specs)) {
    if (spec.owned === null) continue;
    if (Object.values(specs).some(under => under.over === spec.name)) refuse(id, 'program-over-kept-in-parts', `buffer '${spec.name}' is owned state: no buffer lies over it.`);
  }
  // An output only the first worker holds lies in its tail alone: nothing lies over it.
  for (const spec of Object.values(specs)) {
    if (spec.first && Object.values(specs).some(under => under.over === spec.name)) refuse(id, 'program-over-kept-in-parts', `buffer '${spec.name}' is held by the first worker alone: no buffer lies over it.`);
  }
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.pair === null) continue;
    const first = Object.keys(specs).indexOf(spec.pair.with) > Object.keys(specs).indexOf(name);
    specs[name] = Object.freeze({ ...spec, pair: Object.freeze({ ...spec.pair, whole: first }) });
  }
  for (const spec of Object.values(specs)) {
    if (spec.over === null) continue;
    const what = `buffer '${spec.name}'`;
    const under = specs[spec.over];
    if (under === undefined) refuse(id, 'program-over-unknown', `${what} is laid over '${spec.over}', which is not a buffer.`);
    if (spec.role === 'scratch' || spec.role === 'input') refuse(id, 'program-over-role', `${what}: only a state or an output buffer can be laid over another.`);
    if (under.role === 'scratch') refuse(id, 'program-over-scratch', `${what} is laid over '${spec.over}', a scratch buffer: every worker has its own.`);
    if (under.role === 'stream') refuse(id, 'program-over-stream-part', `${what} is laid over '${spec.over}', a stream part: the reader fills its slots while the run goes on.`);
    if (under.over !== null) refuse(id, 'program-over-nested', `${what} is laid over '${spec.over}', which is itself laid over '${under.over}': name that buffer.`);
    if (spec.bytes > under.bytes) refuse(id, 'program-over-size', `${what} (${formatCountOf(spec.bytes, 'byte')}) does not fit over '${spec.over}' (${formatCountOf(under.bytes, 'byte')}).`);
  }
  for (const stream of Object.keys(program.streams)) {
    const head = specs.head?.stream === stream ? specs.head : Object.values(specs).find(spec => spec.stream === stream && spec.name === `${stream}Head`);
    if (!Object.values(specs).some(spec => spec.stream === stream)) refuse(id, 'program-stream-no-part', `stream '${stream}' has no part: its blocks are delivered into its parts.`);
    if (head === undefined || head.type !== 'i32' || head.length !== STREAM_HEAD_LENGTH) {
      refuse(id, 'program-stream-head', `stream '${stream}' has a head: an i32 part of ${STREAM_HEAD_LENGTH} named 'head' (one stream) or '${stream}Head', [first major, end major, entries, traversal].`);
    }
    if (program.streams[stream].output) {
      const parts = Object.values(specs).filter(spec => spec.stream === stream && spec.name !== head.name);
      if (parts.length !== 1) refuse(id, 'program-output-stream-one-part', `stream '${stream}' is an output stream: beside its head it has one part, the rows of a block (${parts.length} here).`);
    }
    if (program.streams[stream].byShare) {
      const form = streamFormOf(specs, stream);
      for (const part of form.rows === null ? [form.ptr, form.minor] : []) {
        if (specs[part]?.stream !== stream || specs[part].type !== 'i32') {
          refuse(id, 'program-stream-share-form', `stream '${stream}' is delivered by share (its phases say what their units read), so its block is whole rows, one part beside its head, or sparse: an i32 part '${form.ptr}' (each major's first entry, and the end) and an i32 part '${form.minor}' (each entry's minor, ascending within a major).`);
        }
      }
    }
  }
  const scratchUsed = new Set();
  for (const [name, phase] of Object.entries(program.phases)) {
    for (const buffer of phase.scratch) {
      if (specs[buffer]?.role !== 'scratch') refuse(id, 'program-scratch-not-scratch', `phase '${name}' names '${buffer}' among its scratch, which is no scratch buffer.`);
      scratchUsed.add(buffer);
    }
    if (phase.overwrites.length > 0) {
      // A block is found by its head, and where it is cut into shares by its majors' first entries and its minors.
      const form = streamFormOf(specs, phase.stream);
      const byShare = program.streams[phase.stream].byShare;
      if (byShare && form.rows !== null) refuse(id, 'program-overwrites-whole-rows', `phase '${name}' overwrites stream '${phase.stream}', whose blocks are whole rows delivered by share: every worker runs each of its units, and holds the elements its own read alone.`);
      const fixed = byShare ? [form.head, form.ptr, form.minor] : [form.head];
      for (const part of phase.overwrites) {
        if (specs[part]?.stream !== phase.stream || fixed.includes(part)) {
          refuse(id, 'program-overwrites-part', `phase '${name}' overwrites '${part}', which is no part of stream '${phase.stream}' it may overwrite: a part of the block it reads, never its head${byShare ? ', its majors\' first entries or its minors, by which a block is found and cut into shares' : ''}.`);
        }
      }
    }
    if (phase.folds !== null) {
      const spec = specs[phase.folds];
      // Every worker reads what the units before it left of a tile, so the buffer is state, and no part of it is owned.
      if (spec?.role !== 'state' || spec.owned !== null) refuse(id, 'program-folds-state', `phase '${name}' folds into '${phase.folds}', which is no state buffer that is not owned.`);
    }
    for (const owned of phase.owns) {
      const spec = specs[owned];
      if (spec?.role !== 'state') refuse(id, 'program-owns-state', `phase '${name}' owns '${owned}', which is no state buffer.`);
      if (spec.owned !== null && unitsOf(program, name, S) !== spec.owned.by) refuse(id, 'program-owns-units', `phase '${name}' owns '${owned}': its units (${unitsOf(program, name, S)}) are the buffer's parts (${spec.owned.by}).`);
    }
  }
  // A scratch buffer is made where a phase that names it runs, and counted there: one no phase names is used by none.
  for (const spec of Object.values(specs)) {
    if (spec.role === 'scratch' && !scratchUsed.has(spec.name)) refuse(id, 'program-scratch-unused', `scratch '${spec.name}' is named by no phase's scratch: no unit uses it.`);
  }
  return Object.freeze(specs);
}

/**
 * The bytes of each buffer of a run, by name: what a phase's `sends` is
 * handed beside the shape.
 *
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @returns {Readonly<Record<string, number>>}
 */
export function bytesOfBuffers(specs) {
  return Object.freeze(Object.fromEntries(Object.values(specs).map(spec => [spec.name, spec.bytes])));
}

/**
 * The most bytes one call of phase `name` sends between workers where no
 * memory is shared, as the phase says it (`Phase.sends`), checked: the
 * bytes its units' `writes` declare of state, outputs and consumed inputs,
 * apart from an owned buffer's parts in a call that owns it (they stay
 * with the unit's worker until the plan gathers them), and from the outputs
 * where the call runs on the first worker, which holds them (`runsOnFirst`);
 * none for a phase whose units write scattered elements, or that overwrites
 * its block (what it makes stays with each member). A fold's call sends its tiles twice: down
 * the members, each tile from one to the next, and then the finished tiles
 * round from the last. What one call sends is under way while
 * the next call's is made (`engine/chain.js`), so a gang's memory is
 * counted from it, and every executor holds each call to it
 * (`requireSent`).
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {Readonly<Record<string, number>>} bytes - `bytesOfBuffers`
 * @returns {number}
 */
export function sendsOf(program, name, S, bytes) {
  const sends = program.phases[name].sends(S, bytes);
  if (!isCount(sends)) refuse(program.id, 'program-sends-count', `phase '${name}': sends is ${String(sends)}, not a whole number of bytes, 0 or more.`);
  return sends;
}

/**
 * A call of phase `name` sent `sent` bytes between workers (what its units
 * declare of state and outputs, summed; or what a member saw arrive): no more than the
 * phase says (`sendsOf`), else the run fails here, naming the phase.
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {Readonly<Record<string, number>>} bytes - `bytesOfBuffers`
 * @param {number} sent
 */
export function requireSent(program, name, S, bytes, sent) {
  const most = sendsOf(program, name, S, bytes);
  if (sent > most) refuse(program.id, 'program-sends-exceeded', `phase '${name}': a call's units write ${formatCountOf(sent, 'byte')} that cross to other workers, more than the ${formatCountOf(most, 'byte')} its sends says; what a gang holds of them is counted from it.`);
}

/** Elements of a stream's head: `[first major, end major, entries, traversal]` of the block in a slot. */
export const STREAM_HEAD_LENGTH = 4;

/**
 * The name of the head part of stream `stream` among `specs`.
 *
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @param {string} stream
 * @returns {string}
 */
export function streamHeadOf(specs, stream) {
  return specs.head?.stream === stream ? 'head' : `${stream}Head`;
}

/**
 * The parts of a block of stream `stream` in one of the two forms a share is
 * cut from (`engine/share.js`). A sparse block: its `head`, `ptr` (each major's first entry, and the end: element `i` for
 * major `head[0] + i`) and `minor` (each entry's minor, ascending within a
 * major), named so beside a head named `head` and `<stream>Ptr`,
 * `<stream>Minor` beside `<stream>Head`; and `entries`, every part that
 * holds one element an entry (`minor` among them). A block of whole rows
 * (an output stream's, read again): its `head` and the one part beside it,
 * `rows`, a row a major and an element of it a minor; `ptr` and `minor` are
 * null.
 *
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @param {string} stream
 * @returns {{head: string, ptr: string|null, minor: string|null, rows: string|null, entries: string[]}}
 */
export function streamFormOf(specs, stream) {
  const head = streamHeadOf(specs, stream);
  const [ptr, minor] = head === 'head' ? ['ptr', 'minor'] : [`${stream}Ptr`, `${stream}Minor`];
  const entries = Object.values(specs).filter(spec => spec.stream === stream && spec.name !== head && spec.name !== ptr).map(spec => spec.name);
  if (entries.length === 1 && specs[ptr] === undefined && entries[0] !== minor) return { head, ptr: null, minor: null, rows: entries[0], entries };
  return { head, ptr, minor, rows: null, entries };
}

/**
 * By the part that holds a stream's rows (`streamFormOf`'s `rows`), the
 * elements of a row of it: what a unit steps by from one row of the block to
 * the next where the block is held whole (`UnitContext.row`).
 *
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @param {Readonly<Record<string, Readonly<StreamRun>>>} streams
 * @returns {Record<string, number>}
 */
export function rowLengthsOf(specs, streams) {
  /** @type {Record<string, number>} */
  const lengths = {};
  for (const [stream, { integers }] of Object.entries(streams)) {
    const { rows } = streamFormOf(specs, stream);
    if (rows !== null && integers.row !== undefined) lengths[rows] = integers.row;
  }
  return lengths;
}

/**
 * What unit `u` of a call of phase `name` reads of its block, told into
 * `into` and checked (`UnitRead`): whether it reads anything. It reads
 * nothing where the phase tells nothing, or says nothing of what its units
 * read (every block is then whole).
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {readonly number[]} a
 * @param {number} u
 * @param {StreamPlans} P
 * @param {UnitRead} into - Kept by the caller for its run, and cleared here
 * @returns {boolean}
 */
export function unitReadOf(program, name, S, a, u, P, into) {
  into.clear();
  const { reads } = program.phases[name];
  if (reads === undefined) return false;
  const answer = reads(S, a, u, P, into);
  if (answer !== undefined) refuse(program.id, 'program-reads-answer', `phase '${name}', unit ${u}: reads tells what the unit reads to its last argument (into.majors(from, to) or into.minors(from, to)) and answers nothing, not ${describedAnswer(answer)}.`);
  if (into.told === 0) return false;
  if (into.told !== 1 || !isCount(into.from) || !isCount(into.to) || into.to < into.from) {
    refuse(program.id, 'program-reads-range', `phase '${name}', unit ${u}: reads tells one range [from, to) with 0 ≤ from ≤ to, or none; not ${into.told} (the last [${into.from}, ${into.to})).`);
  }
  return true;
}

/**
 * What a declaration answered where it should have answered nothing, for a
 * refusal's words: an array (a range answered rather than told) is named so.
 *
 * @param {unknown} answer
 * @returns {string}
 */
function describedAnswer(answer) {
  return Array.isArray(answer) ? `an array (${JSON.stringify(answer)})` : String(answer);
}

/**
 * What a unit answers to be run again for its next step (`Phase.run`): a
 * long unit does its work in steps of milliseconds, each a run of it with
 * `c.step` one more than the last, and between two steps its worker reaches
 * a checkpoint, where a stop is noticed and the worker can do other work.
 * It keeps what a later step needs in its scratch or in what it writes
 * (no other unit runs on its worker before it is through). A step is a call
 * and makes nothing; a suspended function would make an object each time
 * it is resumed (`engine/README.md`, the rules a unit obeys).
 */
export const AGAIN = 1;

/**
 * One step of unit `u` of `call` (`AGAIN`, `c.step` its number): whether
 * the unit asks to be run again. An answer other than nothing or `AGAIN` is
 * refused, naming the unit: an iterator (a generator's) among them.
 *
 * @param {Readonly<Program>} program
 * @param {PhaseCall} call
 * @param {UnitContext} c
 * @param {number} u
 * @param {number} [t] - A fold's tile
 * @returns {boolean}
 */
export function unitStep(program, call, c, u, t) {
  /** @type {unknown} */
  const answer = call.phase.folds === null ? call.phase.run(c, u, call.a) : call.phase.run(c, u, call.a, t);
  if (answer === undefined) return false;
  if (answer === AGAIN) return true;
  const iterator = answer !== null && typeof answer === 'object' && typeof (/** @type {{next?: unknown}} */ (answer)).next === 'function';
  return refuse(program.id, 'program-unit-answer', `phase '${call.name}', unit ${u}: a unit answers nothing when it is through, or AGAIN to be run again for its next step (c.step), not ${iterator ? 'an iterator (a long unit runs in steps, not as a generator)' : String(answer)}.`);
}

/**
 * How many units a call of `phase` has, checked.
 *
 * @param {Readonly<Program>} program
 * @param {string} name - The phase's name
 * @param {Readonly<Record<string, number>>} S
 * @returns {number}
 */
export function unitsOf(program, name, S) {
  const units = program.phases[name].units(S);
  if (!isCount(units)) refuse(program.id, 'program-units-count', `phase '${name}': units is ${String(units)}, not a whole number.`);
  return units;
}

/**
 * The most float64 numbers a call of a run holds of its partials: every
 * unit's (`parts`, `units × partial`), one unit's (`partial`) and what it
 * answers (`merged`), over the program's phases. An executor holds these
 * once a run and hands each call views of them (`engine/inline.js`,
 * `engine/member.js`, `engine/control.js`), so no call makes an array of
 * its own.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @returns {{parts: number, partial: number, merged: number}}
 */
export function callWidthsOf(program, S) {
  let parts = 0;
  let partial = 0;
  let merged = 0;
  for (const [name, phase] of Object.entries(program.phases)) {
    parts = Math.max(parts, unitsOf(program, name, S) * phase.partial);
    partial = Math.max(partial, phase.partial);
    merged = Math.max(merged, phase.merged);
  }
  return { parts, partial, merged };
}

/**
 * How many tiles a call of fold `name` has (`Phase.tiles`), checked: 0 for a
 * phase that folds into nothing.
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @returns {number}
 */
export function tilesOf(program, name, S) {
  const phase = program.phases[name];
  if (phase.folds === null) return 0;
  const tiles = /** @type {(S: Readonly<Record<string, number>>) => number} */ (phase.tiles)(S);
  if (!isCount(tiles)) refuse(program.id, 'program-tiles-count', `phase '${name}': tiles is ${String(tiles)}, not a whole number.`);
  return tiles;
}

/**
 * Tile `t` of a call of fold `name` (`Phase.tile`), told into `into` and
 * checked: whether it holds elements, then `[into.from, into.to)` of the
 * buffer it folds into (of `length` elements).
 *
 * @param {Readonly<Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {readonly number[]} a
 * @param {number} t
 * @param {StreamPlans} P
 * @param {number} length - Elements of the buffer it folds into
 * @param {FoldTile} into - Kept by the caller (asked for every tile a member runs), and cleared here
 * @returns {boolean}
 */
export function foldTileOf(program, name, S, a, t, P, length, into) {
  into.clear();
  const answer = /** @type {NonNullable<Phase['tile']>} */ (program.phases[name].tile)(S, a, t, P, into);
  if (answer !== undefined) refuse(program.id, 'program-tile-answer', `phase '${name}', tile ${t}: tile tells its range to its last argument (into.tile(from, to)) and answers nothing, not ${describedAnswer(answer)}.`);
  if (into.told === 0) return false;
  if (into.told !== 1 || !isCount(into.from) || !isCount(into.to) || into.to < into.from || into.to > length) {
    refuse(program.id, 'program-tile-range', `phase '${name}', tile ${t}: tile tells one range [from, to) with 0 ≤ from ≤ to ≤ ${length}, or none; not ${into.told} (the last [${into.from}, ${into.to})).`);
  }
  return into.to > into.from;
}

/**
 * Every unit's partial into what a call answers: the phase's own `merge`, or
 * the column sums, units in order (so a float64 sum is the same sum whoever
 * ran the units).
 *
 * @param {Readonly<Phase>} phase
 * @param {Float64Array} parts - `units × phase.partial`, in unit order
 * @param {number} units
 * @param {Float64Array} out - `phase.merged` numbers; overwritten
 */
export function mergeParts(phase, parts, units, out) {
  out.fill(0);
  if (phase.merge !== undefined) {
    phase.merge(parts, units, out);
    return;
  }
  const width = phase.partial;
  for (let u = 0; u < units; u++) {
    const row = u * width;
    for (let column = 0; column < width; column++) out[column] += parts[row + column];
  }
}

/**
 * A unit of a call that reads a stream hands back integer counters only.
 * Its partials are merged once a block, and a float summed across blocks
 * this way would be cut where the blocks are (the cut follows memory, never
 * the data), so a float a program sums over cells or genes goes into its
 * state and is folded by a call that reads no stream.
 *
 * @param {Readonly<Program>} program
 * @param {PhaseCall} call
 * @param {Float64Array} part - The unit's partial, as it ran
 */
export function requireCounters(program, call, part) {
  if (call.stream === undefined) return;
  for (let i = 0; i < part.length; i++) {
    if (!Number.isSafeInteger(part[i])) {
      refuse(program.id, 'program-stream-counters', `phase '${call.name}' reads stream '${call.stream}', and its partial ${i} is ${String(part[i])}: a call that reads a stream hands back integer counters only; a float it sums goes into its state, folded by a call that reads no stream.`);
    }
  }
}

/**
 * @typedef {Object} PhaseCall
 * @property {string} name - The phase, or `gather`
 * @property {Readonly<Phase>|null} phase - Null for `gather`
 * @property {readonly number[]} a
 * @property {string} [stream] - The stream whose block the call reads
 * @property {number} [block] - That block, `traversal × blocks + block of the traversal` (`a[0]`)
 * @property {boolean} [fresh] - The first call naming this block: every block before it is released
 * @property {'gather'} [exchange] - A plan step of owned state
 * @property {string} [buffer] - The owned buffer it gathers
 * @property {{stream: string, blocks: number}} [kept] - The plan step that says how many blocks of a stream the run
 *   keeps (`keptOf`); its phase is null
 */

/**
 * A program's plan, stepped: `next()` answers its first phase call,
 * `next(merged)` hands the call just made its answer and gets the next, until
 * the plan ends with its result. Every worker of a gang steps its own copy;
 * they stay in step because each is handed the same answers.
 *
 * The order of a stream's blocks is checked here, so every executor refuses
 * the same plan at the same call: a call names a block of its stream in
 * non-decreasing order (naming block `b` releases every block before it),
 * and none past the run's last, nor one of a later traversal that the run
 * said it keeps, nor any of one before it said so where it was given room to
 * keep some (`keptOf`): whoever fills the stream waits for that word.
 *
 * A round the plan says it begins (`Program.rounds`) is kept as `round` and
 * stepped past here, so an executor sees calls alone: the round is that of
 * the call answered last.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @param {Readonly<Record<string, Readonly<StreamRun>>>} [streams] - `checkedStreams`
 * @returns {{next: (merged?: Float64Array) => ({call: PhaseCall, done?: undefined}|{done: {summary: Record<string, number>, lengths: Record<string, number>}, call?: undefined}), readonly round: number|null, readonly behind: number|null}}
 */
export function startPlan(program, S, params, streams = checkedStreams(program)) {
  const { id } = program;
  const steps = program.plan(S, params, streamPlansOf(streams));
  /** Per stream: the blocks a run may name, and the last one named. */
  const named = new Map(Object.entries(streams).map(([name, run]) => [name, { last: -1, total: streamBlocksOf(program, name, S, params, run), traversal: run.integers.blocks, kept: run.keep > 0 ? -1 : 0 }]));
  /** @type {Set<string>|null} */
  let owned = null;
  /** The buffers gathered since the last phase call: a run of exchanges names each once (`engine/chain.js` counts on it). */
  const exchanged = new Set();
  const roundsMost = program.rounds?.most(S, params) ?? 0;
  /** @type {number|null} */
  let round = null;
  return {
    /** The round the call answered last is of, or null before the first and in a program that says none. */
    get round() { return round; },
    /** The share of the rounds' work done when that round began, or null where the program does not say it. */
    get behind() {
      const share = round === null ? null : program.rounds?.behind?.(S, params, round) ?? null;
      if (share !== null && !(share >= 0 && share < 1)) refuse(id, 'program-rounds-behind', `rounds: behind says ${String(share)} of round ${round}: a share of the rounds' work, from 0 to under 1 while one is under way.`);
      return share;
    },
    next(merged) {
      let step = merged === undefined ? steps.next() : steps.next(merged);
      while (!step.done && Array.isArray(step.value) && step.value[0] === ROUND) {
        const [, begun] = step.value;
        if (step.value.length !== 2 || !isCount(begun) || begun < 1 || begun > roundsMost) {
          refuse(id, 'program-round', `plan begins ${JSON.stringify(step.value)}: a round is a whole number from 1 to the most the program says it makes (rounds: ${roundsMost}).`);
        }
        round = begun;
        step = steps.next();
      }
      if (step.done) {
        const result = step.value;
        if (!isRecord(result) || !isRecord(result.summary)) refuse(id, 'program-plan-end', 'plan must end with { summary, lengths? }: the numbers a person reads of the run.');
        for (const [name, value] of Object.entries(result.summary)) {
          if (typeof value !== 'number') refuse(id, 'program-summary-number', `plan: the summary's '${name}' is not a number.`);
        }
        const lengths = result.lengths ?? {};
        if (!isRecord(lengths)) refuse(id, 'program-lengths-record', 'plan: lengths says how many elements of an output were made, by its name.');
        // A later step reads every block of an output stream: one never named would be no block of it.
        for (const [name, order] of named) {
          if (isOutputStream(program, name) && order.last < order.total - 1) refuse(id, 'program-output-blocks-unwritten', `plan ended having written blocks 0 to ${order.last} of output stream '${name}', of ${order.total}: a run writes every block of an output stream.`);
        }
        return { done: { summary: { ...result.summary }, lengths: { ...lengths } } };
      }
      const call = step.value;
      if (!Array.isArray(call) || !isName(call[0])) refuse(id, 'program-plan-call', 'plan yields a phase call: [phase name, ...numbers].');
      const [name, ...a] = call;
      if (EXCHANGES.includes(name)) {
        owned ??= new Set(Object.values(buffersOf(program, S)).filter(spec => spec.owned !== null).map(spec => spec.name));
        if (a.length !== 1 || !owned.has(/** @type {string} */ (/** @type {unknown} */ (a[0])))) refuse(id, 'program-exchange-buffer', `plan: ['${name}', buffer] names one owned state buffer, not ${JSON.stringify(a)}.`);
        const buffer = /** @type {string} */ (/** @type {unknown} */ (a[0]));
        if (exchanged.has(buffer)) refuse(id, 'program-exchange-twice', `plan: ['${name}', '${buffer}'] follows an exchange of '${buffer}' with no phase call between, which moves nothing the first did not.`);
        exchanged.add(buffer);
        return { call: { name, phase: null, a: Object.freeze([]), exchange: /** @type {'gather'} */ (name), buffer } };
      }
      if (name === KEPT) {
        const [stream, blocks] = /** @type {[string, number]} */ (/** @type {unknown} */ (a));
        const order = named.get(stream);
        if (a.length !== 2 || order === undefined || order.kept >= 0 || order.last >= order.traversal || !isCount(blocks) || blocks > order.traversal) {
          refuse(id, 'program-kept', `plan: ['${KEPT}', stream, blocks] says once, in the stream's first traversal, how many of its blocks the run keeps in the room it was given; not ${JSON.stringify(call)}.`);
        }
        order.kept = blocks;
        return { call: { name, phase: null, a: Object.freeze([]), kept: Object.freeze({ stream, blocks }) } };
      }
      const phase = Object.hasOwn(program.phases, name) ? program.phases[name] : undefined;
      if (phase === undefined) refuse(id, 'program-phase-unknown', `plan calls '${name}', which is not one of its phases (${Object.keys(program.phases).join(', ')}).`);
      exchanged.clear();
      for (const value of a) {
        if (typeof value !== 'number' || !Number.isFinite(value)) refuse(id, 'program-call-arguments', `plan calls '${name}' with ${String(value)}: a call's arguments are finite numbers.`);
      }
      if (phase.stream === null) return { call: { name, phase, a: Object.freeze(a) } };
      const order = named.get(phase.stream);
      const block = a[0];
      if (!isCount(block) || block >= order.total) {
        refuse(id, 'program-call-block', `plan calls '${name}' on block ${String(block)} of stream '${phase.stream}': its first argument is a block, 0 to ${order.total - 1}.`);
      }
      if (block < order.last) refuse(id, 'program-call-block-order', `plan calls '${name}' on block ${block} of stream '${phase.stream}' after block ${order.last}: blocks are named in non-decreasing order, and naming one releases those before it.`);
      if (block >= order.traversal && (order.kept < 0 || block % order.traversal < order.kept)) {
        refuse(id, 'program-call-block-kept', `plan calls '${name}' on block ${block} of stream '${phase.stream}', of a later traversal, ${order.kept < 0 ? `before it said which blocks the run keeps ('${KEPT}')` : `whose first ${order.kept} blocks the run keeps`}.`);
      }
      const fresh = block > order.last;
      order.last = block;
      return { call: { name, phase, a: Object.freeze(a), stream: phase.stream, block, fresh } };
    },
  };
}

/**
 * How many elements of each output a run made: its declared length, or what
 * the plan's `lengths` says when the run made fewer (a graph's entries).
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @param {Record<string, number>} lengths - As the plan ended with
 * @returns {Record<string, number>} By output name
 */
export function outputLengths(program, specs, lengths) {
  /** @type {Record<string, number>} */
  const made = {};
  for (const [name, length] of Object.entries(lengths)) {
    const spec = specs[name];
    if (spec === undefined || spec.role !== 'output') refuse(program.id, 'program-lengths-output', `plan: lengths names '${name}', which is not an output.`);
    if (!isCount(length) || length > spec.length) refuse(program.id, 'program-lengths-count', `plan: output '${name}' is said to hold ${String(length)} of the ${formatCountOf(spec.length, 'element')} declared.`);
  }
  for (const spec of Object.values(specs)) {
    if (spec.role === 'output') made[spec.name] = lengths[spec.name] ?? spec.length;
  }
  return made;
}

/**
 * The work a run states, checked: its phases' counts, the work of a phase
 * done inside another's calls, and its exchanges of owned state
 * (`workOf`, `workWithinOf`, `exchangesOf`).
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 */
function statedWork(program, S, params, done) {
  const work = program.work(S, params, done);
  if (!Array.isArray(work)) refuse(program.id, 'program-work-list', 'work must answer a list of { phase, count, calls }, { phase, count, by } and { exchange, buffer, count }.');
  /** @type {Array<{phase: string, count: number, calls: number, expected?: number}>} */
  const phases = [];
  /** @type {Array<{phase: string, count: number, by: string}>} */
  const within = [];
  /** @type {Array<{exchange: 'gather', buffer: string, count: number}>} */
  const exchanges = [];
  /** @type {Readonly<Record<string, Readonly<BufferSpec>>>|null} */
  let specs = null;
  /** @type {(name: unknown) => name is string} */
  const isPhase = name => typeof name === 'string' && Object.hasOwn(program.phases, name);
  // Whether a phase of it has work the data decide.
  let decided = false;
  for (const stated of work) {
    if (!isRecord(stated)) refuse(program.id, 'program-work-entry', `work holds ${String(stated)}, not a { phase, count, calls }, a { phase, count, by } or an { exchange, buffer, count }.`);
    const { phase, by, exchange, buffer, count, calls, atMost, expected } = /** @type {{phase?: unknown, by?: unknown, exchange?: unknown, buffer?: unknown, count?: unknown, calls?: unknown, atMost?: unknown, expected?: unknown}} */ (stated);
    const name = exchange === undefined ? phase : exchange;
    if (typeof count !== 'number' || !(count >= 0)) refuse(program.id, 'program-work-count', `work: the count of '${String(name)}' is ${String(count)}, not a number of 0 or more.`);
    if (exchange === undefined) {
      if (!isPhase(phase)) refuse(program.id, 'program-phase-unknown', `work names '${String(phase)}', which is not one of its phases.`);
      if (by === undefined) {
        // A price counts each call of a phase beside its count: a phase says how many times its plan calls it at most.
        if (!isCount(calls)) refuse(program.id, 'program-work-calls', `work: the calls of '${phase}' are ${String(calls)}, not a whole number of 0 or more (how many times the plan calls it at most).`);
        if (atMost !== undefined && atMost !== true) refuse(program.id, 'program-work-at-most', `work: '${phase}' says its work is the most a run does with atMost: true, or says nothing of it.`);
        if (expected !== undefined && !(atMost === true && typeof expected === 'number' && expected >= 0 && expected <= count)) {
          refuse(program.id, 'program-work-expected', `work: '${phase}' is expected to do ${String(expected)}: a count of its most work (atMost: true, ${count}) at most, or it says nothing of it.`);
        }
        phases.push({ phase, count, calls: /** @type {number} */ (calls), ...(expected === undefined ? {} : { expected: /** @type {number} */ (expected) }) });
        if (atMost === true && count + /** @type {number} */ (calls) > 0) decided = true;
        continue;
      }
      // Work done inside the calls of another phase is that phase's time: it is priced at the workers that phase runs on.
      if (!isPhase(by) || by === phase) refuse(program.id, 'program-work-by', `work: '${phase}' is done by '${String(by)}', which is not another of its phases.`);
      if (calls !== undefined || atMost !== undefined || expected !== undefined) refuse(program.id, 'program-work-by-calls', `work: '${phase}' is done inside the calls of '${by}', so it makes no calls of its own and says nothing of them (calls, atMost, expected).`);
      within.push({ phase, count, by });
      continue;
    }
    if (!isExchange(exchange)) refuse(program.id, 'program-exchange-unknown', `work names the exchange '${String(exchange)}'; an exchange of owned state is ${EXCHANGES.map(known => `'${known}'`).join(' or ')}.`);
    specs ??= buffersOf(program, S);
    if (typeof buffer !== 'string' || (specs[buffer]?.owned ?? null) === null) refuse(program.id, 'program-exchange-buffer', `work: ${String(exchange)} names '${String(buffer)}', which is no owned state buffer.`);
    exchanges.push({ exchange, buffer, count });
  }
  return { phases, within, exchanges, decided };
}

/**
 * The work a run is made of, by phase, checked: its count and the calls of
 * it the plan makes at most, which a price multiplies by the measured time
 * of one count and of one call.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @param {Record<string, number>} [done] - A run's summary: the work it did, where the data decide it
 * @returns {Array<{phase: string, count: number, calls: number, expected?: number}>} `expected`: of a count that is the
 *   most (`StatedWork`), what most runs do
 */
export function workOf(program, S, params, done) {
  return statedWork(program, S, params, done).phases;
}

/**
 * The owned state buffers a run's plan gathers on the first worker, each
 * once (`exchangesOf`): handed over, the first worker holds each whole
 * (`engine/layout.js` `chainLayout`, `ChainStep.gathered`).
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @returns {ReadonlyArray<string>}
 */
export function gatheredOf(program, S, params) {
  const gathered = exchangesOf(program, S, params).filter(({ exchange, count }) => exchange === 'gather' && count > 0);
  return Object.freeze([...new Set(gathered.map(({ buffer }) => buffer))]);
}

/**
 * Whether the work a run states is the most it does, some of it the data
 * decide (`StatedWork`'s `atMost`): its price is then of the most, said as
 * "up to".
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @returns {boolean}
 */
export function workAtMost(program, S, params) {
  return statedWork(program, S, params).decided;
}

/**
 * The work of a phase a run does inside the calls of another phase (`by`),
 * checked: what a reader of a stream does where another run of the same
 * program has a phase do it once (PCA's readers make each value they read
 * where the stream is not held, `values` making each once where it is).
 * Its time is measured as part of the phase it is done by, so a price adds
 * it at its own phase's rate on the workers of that phase, and the measured
 * time of that phase less it is that phase's own (`kernel-run.js`): one
 * rate a phase whichever way a run goes.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @param {Record<string, number>} [done] - A run's summary: the work it did, where the data decide it
 * @returns {Array<{phase: string, count: number, by: string}>}
 */
export function workWithinOf(program, S, params, done) {
  return statedWork(program, S, params, done).within;
}

/**
 * The exchanges of owned state a run's plan makes (`gather`), each with how
 * many times at most, checked. On handed-over buffers each moves the owned
 * buffer's parts from the workers that hold them to the first, beside every
 * phase; on shared memory every part is in place already. A plan makes no
 * exchange its work does not state, and none more often (a guarded run in
 * one thread fails one that does, `engine/inline.js`).
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @returns {Array<{exchange: 'gather', buffer: string, count: number}>}
 */
export function exchangesOf(program, S, params) {
  return statedWork(program, S, params).exchanges;
}
