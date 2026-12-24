/**
 * @fileoverview An array handed between the engine and whoever fills a
 * run's inputs or stores its outputs (the AnnData reader worker), without
 * the page holding its bytes.
 *
 * A handoff names one array, `{ type, length, row, port }` (`type` a name of
 * `../program.js` `ELEMENTS`, which also gives its typed array and its Zarr
 * data type; `row` the elements of one row): one end of a `MessagePort` the
 * array crosses in pieces. The other end is held by the gang's first member,
 * which keeps the run's arena, on both transports: no other thread ever holds
 * an arena, so ending the gang's workers gives every byte of it back
 * (`member.js`).
 *
 * **The wire of a port.** The receiver grants credit, `{ credit: n }`
 * (pieces it will take), first `HANDOFF_WINDOW` and then one for each piece it
 * has finished with; the sender posts no piece it has no credit for, so at
 * most the window's pieces exist between the two threads. A piece is
 * `{ offset, values }`: whole rows, `values` in a buffer of its own
 * (transferred), `offset` its first element; pieces come in ascending
 * offset. A piece of an array whose rows arrive out of order carries `rows`
 * as well (a `Uint32Array`: the row each of its rows is) and no meaningful
 * offset. The sender ends with `{ end: true, length }`, the elements it sent
 * in all, which may be fewer than the handoff's `length` (an upper bound),
 * and the receiver answers `{ done: true }`. Each side closes its port only
 * then: a port closed while a message of its own is still on its way (the
 * other end not yet joined to it: a channel just made, a port just
 * transferred) loses that message in some engines.
 *
 * **An output's NaN.** Every NaN of a float output leaves the engine as the
 * quiet NaN, the bits the literal `NaN` is stored as (`quietNaNs`), made
 * where the first member copies each piece it hands out: a NaN's sign and
 * payload are kept by one engine's copy and dropped by another's
 * (developer doc 40, the numeric library: a NaN in an output), so only one
 * NaN gives every engine the same bytes.
 *
 * **A sender that stops before the end** (`sendArray` stopped by its signal
 * or failing, `openSender`'s `fail`) says so, `{ gone }`: why, on the one
 * wire (`utils/error-wire.js`: its words, a cancellation's kind, its stack).
 * Its receiver answers `{ done: true }` and fails at once with it rebuilt (a
 * cancellation of that kind, else the sender's failure): a read whose array
 * will never be whole does not wait for it. That is how a read of an output the
 * engine no longer holds fails (`member.js`).
 *
 * **A sender whose worker is ended** says nothing: no engine tells a port
 * that the other end's worker is gone. Whoever ends the worker knows, so it
 * gives the receiving port the sender's life (`holdSender`: a signal, aborted
 * with why), and a read of the port in this thread fails with it. A port
 * passed on to another thread is read under a signal joined with it
 * (`senderOf`).
 *
 * **A stream** (a program's input read in blocks while it runs,
 * `../program.js`) is filled through its wire (`StreamWire`), which the run
 * makes and whoever fills it is posted, and a writer of it
 * (`openStreamWriter`). Block `b` goes into slot `b % slots`, and never
 * before the gang has named block `b - slots + 1` (every block before it is
 * then free). The writer posts each block to each member it is delivered
 * to: on shared memory to the gang's first member, which copies it into its
 * slot of the one arena; on buffers handed over to every member, each its
 * share of the block (`share.js`: the entries its units read, or the block
 * whole where the program says nothing of its reads), which the member
 * holds in memory of its own. A member's part goes in pieces of about
 * `PASSED_PIECE_BYTES` of whole elements, `{ stream, block, part, offset,
 * values, length, to }` (`values` transferred; `length`: the part's
 * elements in that member's block), and then `{ stream, block, whole: true,
 * head, to }`, to whoever passes each on to member `to`. How far the gang
 * got comes as the release (`free`), and which blocks have reached every
 * member as `landed`: the pieces posted and not landed yet are the
 * writer's under way (`inFlightBytes`), counted where it is, and never more
 * than `STREAM_WINDOW` blocks, however many slots are free. A run that keeps
 * entries of the stream (`../program.js` `keptOf`) says after the first
 * traversal which blocks it will not name again (`kept`), and its writer
 * says which block to fill next (`next`). Whoever fills
 * never waits on a shared word, so a thread that serves other reads (the
 * reader worker) keeps serving them.
 *
 * `fillStream` fills a stream from blocks this thread holds (a test, a
 * script, a page's small run); the reader worker fills one from a file with
 * the same writer.
 *
 * @module numerics/engine/handoff
 */

import { abortReason, onAbort, throwIfAborted } from '../../utils/abort.js';
import { fromWire, toWire } from '../../utils/error-wire.js';
import { formatCountOf } from '../../utils/format-units.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { ELEMENTS, STREAM_HEAD_LENGTH, filledBlocksOf, rowsCut, rowsHead, streamFormOf, streamHeadOf } from '../program.js';
import { releasePiece } from './layout.js';
import { copyRanges, cutShare, shareRects, streamSharesOf } from './share.js';
import { ContractError } from '../../utils/errors.js';

/** Pieces a receiver lets the sender have under way (a scheduling choice: one being used, one arriving). */
export const HANDOFF_WINDOW = 2;

/**
 * Bytes of one piece, about (a scheduling choice): a piece is copied once on
 * each side, so it decides how much of an array exists twice at a time, and
 * how long a thread is held copying one.
 */
export const HANDOFF_PIECE_BYTES = 2 ** 24;

/**
 * @typedef {Object} ArrayHandoff
 * @property {string} type - A name of `ELEMENTS`
 * @property {number} length - Elements: of an output, how many were made; of a target to fill, how many it holds at most
 * @property {number} row - Elements of one row
 * @property {MessagePort} port - This thread's end of the port the array crosses
 */

/**
 * The ports an array is crossing now. A port whose only holder is its own
 * message handler can be collected by an engine with its messages still to
 * come, which would leave the other end waiting for ever: held here, a port
 * in use is never collected.
 * @type {Set<MessagePort>}
 */
const crossing = new Set();

/** By receiving port of this thread: the life of its sender (module overview). @type {WeakMap<MessagePort, AbortSignal>} */
const senders = new WeakMap();

/**
 * Give a receiving port the life of its sender: `life` aborts, with why,
 * once the sender's worker is gone.
 *
 * @param {MessagePort} port
 * @param {AbortSignal} life
 */
export function holdSender(port, life) {
  senders.set(port, life);
}

/**
 * The life of a receiving port's sender, where it was given one.
 *
 * @param {MessagePort} port
 * @returns {AbortSignal|null}
 */
export const senderOf = port => senders.get(port) ?? null;

/** The typed array constructor of a handoff's elements. */
export function handoffType(handoff) {
  const element = Object.hasOwn(ELEMENTS, handoff?.type) ? ELEMENTS[handoff.type] : undefined;
  if (element === undefined) throw new ContractError('handoff-type', `A handed array's type is one of ${Object.keys(ELEMENTS).join(', ')}, not '${String(handoff?.type)}'.`);
  return element.Type;
}

/**
 * Elements of one piece: whole rows, about `bytes` (`HANDOFF_PIECE_BYTES`
 * over a port, `PASSED_PIECE_BYTES` through whoever starts a gang), at
 * least one row.
 *
 * @param {any} Type - A typed array's constructor
 * @param {number} row
 * @param {number} [bytes]
 */
export function pieceLength(Type, row, bytes = HANDOFF_PIECE_BYTES) {
  return Math.max(1, Math.floor(bytes / Type.BYTES_PER_ELEMENT / row)) * row;
}

/**
 * What a receiver is told of a sender that stops before the end (module
 * overview): why, on the one wire (`utils/error-wire.js`: its words, its
 * cancellation's kind where it was one, its stack).
 *
 * @param {unknown} reason
 * @returns {{gone: Object}}
 */
function goneOf(reason) {
  return { gone: toWire(reason, { request: 'an array handed between threads' }) };
}

/**
 * What a receiver fails with when its sender stopped before the end: a
 * cancellation of the kind it was, else the sender's failure.
 *
 * @param {{gone: Object}} said
 */
function goneError({ gone }) {
  return fromWire(gone);
}

/**
 * The sending end of a port: `send` posts one piece once the receiver has
 * credit for it, `end` says the array is whole and waits for the receiver to
 * say it has it, `fail(reason)` says it never will be (module overview) and
 * closes the port once the receiver has answered, `close` closes it and
 * says nothing more.
 *
 * @param {MessagePort} port
 * @param {AbortSignal|null} [signal] - Stops a `send` or an `end` that waits
 * @returns {{ready: () => Promise<void>, send: (offset: number, values: ArrayBufferView, rows?: Uint32Array) => Promise<void>, end: (length: number) => Promise<void>, fail: (reason: unknown) => void, close: () => void}}
 */
export function openSender(port, signal = null) {
  let credit = 0;
  let done = false;
  /** The last word the receiver was told of the array: its end, or that it will not be whole. @type {'end'|'gone'|null} */
  let told = null;
  /** Why the array will not be whole, once `fail` said so. @type {{reason: unknown}|null} */
  let failed = null;
  /** What a `send` (for credit) or an `end` (for the receiver's answer) waits on. @type {{resolve: () => void, reject: (reason: unknown) => void}|null} */
  let waiting = null;
  let closed = false;
  const settle = (how, reason) => {
    if (waiting === null) return;
    const settled = waiting;
    waiting = null;
    settled[how](reason);
  };
  const wait = () => {
    throwIfAborted(signal);
    if (closed) throw Object.assign(new Error('The handed array\'s port was closed before the array was whole.'), { code: 'handoff-port-closed' });
    const next = /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */ (promiseWithResolvers());
    waiting = next;
    return next.promise;
  };
  crossing.add(port);
  port.onmessage = event => {
    if (event.data?.done === true) done = true;
    else if (Number.isSafeInteger(event.data?.credit) && event.data.credit >= 1) credit += event.data.credit;
    else return;
    settle('resolve');
  };
  const stopWaiting = onAbort(signal, () => settle('reject', abortReason(signal)));
  const close = () => {
    if (closed) return;
    closed = true;
    stopWaiting();
    crossing.delete(port);
    port.onmessage = null;
    port.close();
    settle('reject', Object.assign(new Error('The handed array\'s port was closed before the array was whole.'), { code: 'handoff-port-closed' }));
  };
  return {
    /** Once the receiver has credit for a piece: the piece may then be made, and is sent at once. */
    async ready() {
      while (credit === 0) await wait();
      if (failed !== null) throw failed.reason;
    },
    async send(offset, values, rows) {
      while (credit === 0) await wait();
      if (failed !== null) throw failed.reason;
      credit--;
      const piece = rows === undefined ? { offset, values } : { offset, values, rows };
      port.postMessage(piece, rows === undefined ? [values.buffer] : [values.buffer, rows.buffer]);
    },
    async end(length) {
      if (failed !== null) throw failed.reason;
      told = 'end';
      port.postMessage({ end: true, length });
      while (!done) await wait();
      close();
    },
    fail(reason) {
      if (closed || told === 'gone') return;
      if (told === 'end') {
        close();
        return;
      }
      told = 'gone';
      failed = { reason };
      port.postMessage(goneOf(reason));
      settle('reject', reason);
      // Closed once the receiver has the word (a port closed with it still on its way may lose it); until then it is
      // nobody's to keep: a receiver that never reads lets both ends be collected.
      stopWaiting();
      crossing.delete(port);
      port.onmessage = event => {
        if (event.data?.done === true) close();
      };
    },
    close,
  };
}

/**
 * Place a piece into the array it fills, the one rule for every receiver
 * that assembles an array (a run's first member, a thread reading a
 * handoff whole): at its offset, or, where its rows arrive out of order
 * (it carries `rows`), row `i` of `values` (`row` elements each) as row
 * `rows[i]` of `target`, a value at a time. A view and a copy a row cost
 * more than a row of a column or a latent space holds (measured:
 * developer doc 40, the reader's mounted view).
 *
 * @param {any} target - A typed array
 * @param {{offset: number, values: any, rows?: Uint32Array}} piece - `values` of the target's type; with `rows`,
 *   `rows.length · row` elements
 * @param {number} row
 */
export function placePiece(target, { offset, values, rows }, row) {
  if (rows === undefined) {
    target.set(values, offset);
    return;
  }
  for (let i = 0; i < rows.length; i++) {
    const from = i * row;
    const at = rows[i] * row;
    for (let j = 0; j < row; j++) target[at + j] = values[from + j];
  }
}

/** The NaN every output carries (module overview): a binding of this module's, which an engine reads as fast as a number. */
const QUIET_NAN = NaN;

/**
 * Make every NaN of `values` the quiet NaN (module overview), in place.
 * Only a float array holds a NaN; any other comes back as it is.
 *
 * @template T
 * @param {T} values - A typed array of this thread's own: an output's copy, never the arena
 * @returns {T} `values`
 */
export function quietNaNs(values) {
  if (values instanceof Float32Array) quietFloat32(values);
  else if (values instanceof Float64Array) quietFloat64(values);
  return values;
}

/** `quietNaNs` of a `Float32Array`: a loop of one element type, which every engine compiles to one load. @param {Float32Array} values */
function quietFloat32(values) {
  for (let i = 0; i < values.length; i++) if (values[i] !== values[i]) values[i] = QUIET_NAN;
}

/** `quietNaNs` of a `Float64Array`. @param {Float64Array} values */
function quietFloat64(values) {
  for (let i = 0; i < values.length; i++) if (values[i] !== values[i]) values[i] = QUIET_NAN;
}

/**
 * A piece of an output: its elements `[from, to)` of `view`, copied, every NaN the quiet NaN (module overview).
 *
 * @param {any} view - A typed array
 * @param {number} from
 * @param {number} to
 * @returns {any} A typed array of `view`'s type
 */
export function outputPiece(view, from, to) {
  return quietNaNs(view.slice(from, to));
}

/** A piece of an input: its elements `[from, to)` of `view`, copied as they are. @param {any} view @param {number} from @param {number} to @returns {any} */
function inputPiece(view, from, to) {
  return view.slice(from, to);
}

/**
 * Send `view` over `port`, whole: pieces of whole rows in ascending offset,
 * each a copy in a buffer of its own (`piece`), none before the receiver has
 * credit for it.
 *
 * @param {MessagePort} port
 * @param {ArrayBufferView & {length: number, slice: (from: number, to: number) => any}} view
 * @param {{row?: number, signal?: AbortSignal|null, sender?: ReturnType<typeof openSender>, piece?: (view: any, from: number, to: number) => any}} [options]
 *   `sender`: the port's, where whoever asks for the send may have to say it ends before the array is whole (`fail`);
 *   `piece`: how a piece is copied, an input's as it is, an output's by `outputPiece`
 * @returns {Promise<void>} Once the receiver has said it has the array whole; the port is then closed
 */
export async function sendArray(port, view, { row = 1, signal = null, sender = openSender(port, signal), piece = inputPiece } = {}) {
  try {
    const step = pieceLength(view.constructor, row);
    for (let offset = 0; offset < view.length; offset += step) {
      // The piece is made once it can go: none waits for credit, held by nobody's count.
      await sender.ready();
      await sender.send(offset, piece(view, offset, Math.min(view.length, offset + step)));
    }
    await sender.end(view.length);
  } catch (error) {
    // Its receiver is told, and fails at once rather than waiting for an array that will not come.
    sender.fail(error);
    throw error;
  }
}

/**
 * Receive an array over `port`: grant credit, hand each piece to `onPiece`
 * (awaited before the next credit is granted), and answer the elements the
 * sender says it sent. A piece is `onPiece`'s during its call only: its
 * buffers are given back once it returns (`releasePiece`), unless it passed
 * them on.
 *
 * @param {MessagePort} port
 * @param {(piece: {offset: number, values: any, rows?: Uint32Array}) => (void|Promise<void>)} onPiece
 * @param {AbortSignal|null} [signal] - Stops the wait (the sender is gone): the promise rejects with why
 * @returns {Promise<number>} The array's length; the port is then closed. It rejects at once where the sender says
 *   it stopped before the end (module overview)
 */
export function receiveArray(port, onPiece, signal = null) {
  const { promise, resolve, reject } = /** @type {{promise: Promise<number>, resolve: (length: number) => void, reject: (reason: unknown) => void}} */ (promiseWithResolvers());
  /** Pieces are handled one after the other, in the order they arrive. */
  let handled = Promise.resolve();
  const close = () => {
    stopWaiting();
    crossing.delete(port);
    port.onmessage = null;
    port.close();
  };
  /** @type {Array<() => void>} */
  let waits = [];
  const stopWaiting = () => {
    for (const end of waits) end();
    waits = [];
  };
  crossing.add(port);
  // Ended by its reader's signal, or by its sender's worker being gone.
  for (const ends of [signal, senderOf(port)]) {
    if (ends === null) continue;
    waits.push(onAbort(ends, () => {
      close();
      reject(abortReason(ends));
    }));
    if (ends.aborted) {
      stopWaiting();
      return promise;
    }
  }
  port.onmessage = event => {
    const piece = event.data;
    handled = handled.then(async () => {
      if (piece.end === true || piece.gone !== undefined) {
        port.postMessage({ done: true });
        close();
        if (piece.end === true) resolve(piece.length);
        else reject(goneError(piece));
        return;
      }
      await onPiece(piece);
      releasePiece(piece.values, piece.rows);
      port.postMessage({ credit: 1 });
    }).catch(error => {
      close();
      reject(error);
    });
  };
  port.postMessage({ credit: HANDOFF_WINDOW });
  return promise;
}

/**
 * Fill the array a handoff names from `view`, which this thread holds, in
 * pieces over its port.
 *
 * @param {ArrayHandoff} target
 * @param {ArrayBufferView & {length: number, slice: (from: number, to: number) => any}} view - Of the target's type, no longer than it
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<void>}
 */
export async function fillHandoff(target, view, signal = null) {
  if (!(view instanceof handoffType(target)) || view.length > target.length) {
    throw new ContractError('handoff-target', `An array handed over is a ${handoffType(target).name} of at most ${formatCountOf(target.length, 'element')}.`);
  }
  await sendArray(target.port, view, { row: target.row, signal });
}

/**
 * The array a handoff names, whole, as an array of this thread's own,
 * assembled from its port's pieces, each at its place (`placePiece`: a
 * priority-ordered file's rows come in its stored order, each named).
 *
 * @param {ArrayHandoff} handoff
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<any>} A typed array of the handoff's type
 */
export async function readHandoff(handoff, signal = null) {
  const whole = new (handoffType(handoff))(handoff.length);
  const length = await receiveArray(handoff.port, piece => placePiece(whole, piece, handoff.row), signal);
  return length === whole.length ? whole : whole.slice(0, length);
}

/**
 * Bytes of one piece passed on by whoever starts a gang (the page), at most:
 * each piece of a stream's block, and on buffers handed over each piece of
 * what a member sends its peers or of an input sent on down the gang. The
 * page holds each buffer it passes on as memory of its own until its
 * collector next runs, and one larger than the room the collector has left
 * starts a full collection on the page's thread: in pieces this long the
 * page passes as many bytes as a run exchanges without collecting for them
 * (measured: developer doc 40, the engine and the worker gang). It also decides how long one message
 * holds a thread.
 */
export const PASSED_PIECE_BYTES = 2 ** 20;

/**
 * The shortest piece of its writes a member sends round the gang itself
 * (`member.js` `Mesh`): a shorter one goes to the first member, which sends
 * it down the gang with the others'. A piece that goes round costs the page
 * as many messages as there are other members whatever its size, so only one
 * long enough is worth them.
 */
export const ROUND_PIECE_BYTES = PASSED_PIECE_BYTES / 2;

/**
 * The bytes of a call's pieces the first member of a gang on handed-over
 * buffers copies to send them to several members at once (`member.js` `Mesh`
 * `sendDown`), together at most: a scheduling choice. A copy more is a
 * member that does not wait for the one before it; past this many the
 * copying holds the first member up longer than the waits it saves. A plan
 * counts them (`chain.js` `meshBytesOf`).
 */
export const COPIED_DOWN_BYTES = 2 ** 23;

/**
 * Pieces of inputs a member has on their way to other members at once, on
 * handed-over buffers (`member.js` `Intake`): it sends the next once the
 * member a piece ends at says it has it, so what the gang holds of them is
 * this many pieces a sender, whatever the input's size (a scheduling
 * choice: one being copied, the rest on their way).
 */
export const PASSED_WINDOW = 4;

/**
 * Blocks of a stream on their way to the gang at once, at most: posted, and
 * not in the slot of every member they go to. It is what the slots of a
 * stream read block after block hold (`inline.js` `STREAM_SLOTS`), so one
 * held resident is posted as that one is. Every slot of a resident stream is
 * free from the start: with no bound a whole traversal could wait in the
 * members' messages beside the slots it goes into, and a plan would have to
 * count it twice (`chain.js` `postedBytes`). A block that has landed makes
 * way for the next whether or not the gang has read it, so the gang never
 * waits for a block this holds back.
 */
export const STREAM_WINDOW = 2;

/**
 * Blocks whoever fills a stream from a file reads at once, each into a
 * block of its own: the one it posts and the next, whose reads go out while
 * the first is made and waits for its slot (`data/anndata/reader/matrix-pass.js`).
 * What it holds grows with it: each block's parts and the slabs each read
 * keeps in flight, counted where it runs and in a pass's price
 * (`app/compute/price.js` `readerBytes`).
 */
export const READ_AHEAD = 2;

/**
 * @typedef {Object} StreamWire
 * @property {string} id - The stream of this run, for messages about it
 * @property {string} name - The stream's name in its program
 * @property {number} slots - Blocks the run holds at once
 * @property {number} blocks - Blocks whoever fills it writes: every block the run may name (its traversals times the
 *   blocks of one), or the first traversal's of a resident stream, which later traversals read again
 *   (`../program.js` `filledBlocksOf`)
 * @property {number} keeps - The blocks of a traversal, where the run says as the first ends how many of them it keeps
 *   and names in no later one (`../program.js` `keptOf`); 0 where it keeps none, or fills no later one
 * @property {string} head - The name of the head part
 * @property {Readonly<Record<string, {type: string, length: number}>>} parts - One slot's parts, the head among them
 * @property {number} to - The members a block is delivered to: the first alone on shared memory, every one handed over
 * @property {import('./share.js').StreamShares|null} shares - Handed over: what each member is delivered of each block
 * @property {{head: string, ptr: string|null, minor: string|null, rows: string|null, entries: string[]}|null} form - The
 *   block's form, where it is delivered by share (`../program.js` `streamFormOf`)
 */

/**
 * A block of a stream, as whoever fills it holds it: each part of the
 * stream's slot as a typed array of its type (no longer than the slot's
 * part), the head `[first major, end major, entries, traversal]` among them.
 *
 * @typedef {Record<string, Int32Array|Float32Array|Float64Array|Uint32Array|Uint16Array|Uint8Array>} StreamBlock
 */

/**
 * The wire of stream `name` of a run: its slots and parts, and whom each
 * block is delivered to, and what of it.
 *
 * @param {Object} run
 * @param {string} run.id - Names the stream of this run in messages about it
 * @param {Readonly<import('../program.js').Program>} run.program
 * @param {Readonly<Record<string, number>>} run.S
 * @param {Object} run.params
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} run.specs
 * @param {Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>} run.streams - The cut of each stream the run reads
 * @param {string} run.name
 * @param {Readonly<import('./layout.js').Layout>} run.layout
 * @param {'shared'|'handed'} run.transport
 * @param {number} run.members - The gang's members
 * @returns {StreamWire}
 */
export function streamWireOf({ id, program, S, params, specs, streams, name, layout, transport, members }) {
  const parts = Object.fromEntries(Object.values(specs).filter(spec => spec.stream === name).map(spec => [spec.name, { type: spec.type, length: spec.length }]));
  const { slots } = layout.streams[name];
  const { integers, keep } = streams[name];
  const blocks = filledBlocksOf(program, name, S, params, streams[name], slots);
  const handed = transport !== 'shared';
  const shares = handed ? streamSharesOf(program, S, params, streams, name, members) : null;
  return {
    id, name, slots, blocks, keeps: keep > 0 && blocks > integers.blocks ? integers.blocks : 0, head: streamHeadOf(specs, name), parts,
    to: handed ? members : 1, shares, form: shares?.byShare ? streamFormOf(specs, name) : null,
  };
}

/**
 * `block`'s parts, checked against one slot of `wire`'s stream.
 *
 * @param {Pick<StreamWire, 'name'|'head'|'parts'>} wire
 * @param {number} b - The block's number
 * @param {StreamBlock} block
 */
export function checkStreamBlock(wire, b, block) {
  const where = `Block ${b} of stream '${wire.name}'`;
  if (block === null || typeof block !== 'object') throw new ContractError('stream-parts-record', `${where} is a record of its parts.`);
  for (const [part, { type, length }] of Object.entries(wire.parts)) {
    const values = block[part];
    const Type = ELEMENTS[type].Type;
    if (!(values instanceof Type)) throw new ContractError('stream-part-type', `${where}: its part '${part}' is a ${Type.name}.`);
    if (part === wire.head ? values.length !== STREAM_HEAD_LENGTH : values.length > length) {
      throw Object.assign(new RangeError(`${where}: its part '${part}' holds ${formatCountOf(values.length, 'element')}, and a slot ${part === wire.head ? 'is' : 'holds at most'} ${formatCountOf(part === wire.head ? STREAM_HEAD_LENGTH : length, 'element')}.`), { code: 'stream-part-length' });
    }
  }
  for (const part of Object.keys(block)) {
    if (!Object.hasOwn(wire.parts, part)) throw new ContractError('stream-part-unknown', `${where} has a part '${part}', which the stream has not.`);
  }
}

/**
 * The writer of a stream: `write(b, block)` posts block `b` in pieces once
 * the gang has freed its slot and fewer than `STREAM_WINDOW` blocks are under
 * way, to each member the wire says, each its share where the wire cuts it;
 * `ready(b)` waits for that alone, for whoever times the posting apart from
 * the wait; `free(upTo)` says the gang freed every block up to
 * `upTo` (its release), `landed(upTo)` that every block up to `upTo` is in
 * every member it was posted to, `close()` ends a wait. `inFlightBytes()` is what it
 * posted and has not landed: buffers on their way to the gang, which
 * `onFlight` hears of whenever it changes. A block the gang freed has landed
 * in every member (each passed every call naming it), whichever of the two
 * words comes first. A write that waits is stopped by `signal`.
 *
 * `next(b)` is the first block from `b` on that the gang will name
 * (`wire.blocks`: none), and `nextKnown(b)` the same where that is known
 * already, else null: of a stream the run keeps entries of (`wire.keeps`),
 * the blocks past the first traversal wait for how many it kept (`kept`).
 *
 * @param {StreamWire} wire
 * @param {Object} options
 * @param {(message: Object, transfer: Transferable[]) => void} options.post - Where the pieces go: to whoever passes them
 *   on to the gang's first member
 * @param {AbortSignal|null} [options.signal]
 * @param {(() => void)|null} [options.onFlight] - Told when `inFlightBytes()` changes
 * @returns {{write: (b: number, block: StreamBlock) => Promise<void>, ready: (b: number) => Promise<void>, free: (upTo: number) => void,
 *   landed: (upTo: number) => void, kept: (blocks: number) => void, next: (b: number) => Promise<number>, nextKnown: (b: number) => number|null,
 *   inFlightBytes: () => number, close: () => void}}
 */
export function openStreamWriter(wire, { post, signal = null, onFlight = null }) {
  if (typeof post !== 'function') throw new ContractError('stream-writer-post', `Stream '${wire.name}': its writer posts each piece to whoever passes it on to the gang.`);
  /** Blocks before this one are free to fill again: the gang named it. */
  let freed = 0;
  /** By block posted and not landed: the bytes of its pieces. @type {Map<number, number>} */
  const flying = new Map();
  let inFlight = 0;
  /** What it waits for: `open` says whether that has come. @type {{open: () => boolean, resolve: () => void, reject: (reason: unknown) => void}|null} */
  let waiting = null;
  let closed = false;
  /** Of each traversal but the first, the blocks before this one are kept by the run; null until it says so. @type {number|null} */
  let kept = wire.keeps > 0 ? null : 0;
  /** Whether block `b` may be posted now: its slot is free, and the blocks under way leave room for it. */
  const open = b => freed >= b - wire.slots + 1 && flying.size < STREAM_WINDOW;
  const nextKnown = b => {
    if (!(wire.keeps > 0) || b < wire.keeps || b >= wire.blocks) return b;
    if (kept === null) return null;
    if (kept === wire.keeps) return wire.blocks;
    return Math.max(b, Math.floor(b / wire.keeps) * wire.keeps + kept);
  };
  const wake = () => {
    if (waiting !== null && (closed || waiting.open())) {
      const woken = waiting;
      waiting = null;
      woken.resolve();
    }
  };
  const stopWaiting = onAbort(signal, () => {
    if (waiting === null) return;
    const woken = waiting;
    waiting = null;
    woken.reject(abortReason(signal));
  });
  const until = async come => {
    while (!come()) {
      throwIfAborted(signal);
      if (closed) throw Object.assign(new Error(`Stream '${wire.name}' was closed before its block was written.`), { code: 'stream-closed' });
      const next = /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */ (promiseWithResolvers());
      waiting = { open: come, resolve: next.resolve, reject: next.reject };
      await next.promise;
    }
  };
  const ready = b => until(() => open(b));
  const pieceOf = Type => pieceLength(Type, 1, PASSED_PIECE_BYTES);
  /** Post one piece of part `part` of block `b` to member `to`, its part `length` elements in that member's block. */
  const send = (b, to, part, offset, piece, length) => {
    flying.set(b, (flying.get(b) ?? 0) + piece.byteLength);
    inFlight += piece.byteLength;
    post({ stream: wire.name, block: b, part, offset, values: piece, length, to }, [piece.buffer]);
  };
  /** Part `part` (`values`) of block `b`, whole, to member `to`. */
  const sendWhole = (b, to, part, values) => {
    const step = pieceOf(values.constructor);
    for (let offset = 0; offset < values.length; offset += step) {
      throwIfAborted(signal);
      send(b, to, part, offset, values.slice(offset, Math.min(values.length, offset + step)), values.length);
    }
  };
  /** Of part `part` (`values`) of block `b`, the elements at `ranges` (`entries` in all), to member `to`. */
  const sendCut = (b, to, part, values, ranges, entries) => {
    const step = pieceOf(values.constructor);
    for (let offset = 0; offset < entries; offset += step) {
      throwIfAborted(signal);
      const piece = new values.constructor(Math.min(step, entries - offset));
      copyRanges(values, ranges, offset, piece);
      send(b, to, part, offset, piece, entries);
    }
  };
  /** Every block up to `upTo` is in every member it was posted to: its pieces are under way no longer. */
  const land = upTo => {
    let changed = false;
    for (const [b, bytes] of flying) {
      if (b > upTo) continue;
      flying.delete(b);
      inFlight -= bytes;
      changed = true;
    }
    if (!changed) return;
    onFlight?.();
    wake();
  };
  return {
    ready,
    async write(b, block) {
      if (!Number.isSafeInteger(b) || b < 0 || b >= wire.blocks) throw Object.assign(new RangeError(`Stream '${wire.name}' has blocks 0 to ${wire.blocks - 1}, not ${String(b)}.`), { code: 'stream-block' });
      checkStreamBlock(wire, b, block);
      await ready(b);
      throwIfAborted(signal);
      for (let to = 0; to < wire.to; to++) {
        const head = Int32Array.from(block[wire.head]);
        if (wire.form === null) {
          for (const part of Object.keys(wire.parts)) if (part !== wire.head) sendWhole(b, to, part, block[part]);
        } else {
          const { shares, form } = wire;
          const { ptr, ranges, entries } = cutShare(block, form, shareRects(shares, b % shares.blocks, to), shares.row);
          if (ptr !== null) {
            sendWhole(b, to, /** @type {string} */ (form.ptr), ptr);
            head[2] = entries;
          }
          for (const part of form.entries) sendCut(b, to, part, block[part], ranges, entries);
        }
        post({ stream: wire.name, block: b, whole: true, head, to }, []);
      }
      onFlight?.();
    },
    free(upTo) {
      if (!Number.isSafeInteger(upTo)) return;
      if (upTo + 1 > freed) freed = upTo + 1;
      land(upTo);
      wake();
    },
    landed: land,
    kept(blocks) {
      if (!Number.isSafeInteger(blocks) || blocks < 0 || blocks > wire.keeps) return;
      kept = blocks;
      wake();
    },
    nextKnown,
    async next(b) {
      await until(() => nextKnown(b) !== null);
      return /** @type {number} */ (nextKnown(b));
    },
    inFlightBytes: () => inFlight,
    close() {
      closed = true;
      stopWaiting();
      wake();
    },
  };
}

/**
 * @typedef {Object} BlockSource
 * @property {true} stream
 * @property {Readonly<Record<string, number>>} integers - The cut's integers (`blocks`: of one traversal)
 * @property {Readonly<Record<string, Int32Array>>} plan - The cut's plan arrays
 * @property {(block: number) => StreamBlock} block - Block `block` of one traversal (0 to `integers.blocks - 1`)
 */

/**
 * @typedef {Object} StreamFill
 * @property {number} blocks - Blocks written
 * @property {number} entries - Entries in them (each block's head, element 2)
 * @property {number|null} readerMs - Time the filling thread spent on them itself, apart from fetching and decoding
 *   them elsewhere (null: they were in memory, and nothing was read)
 * @property {number|null} intakeMs - Time the filling thread spent on the bytes they were made from, apart from making
 *   them (`readerMs`): handing chunks to decoders and taking them back, placing and converting them, posting the blocks
 *   (null: they were in memory, or nothing counted it)
 * @property {number|null} readMs - Time their reads took, from asking for a block to holding it, without the waits for
 *   a free slot (null: they were in memory)
 * @property {number} fetchedBytes - Bytes downloaded for them
 * @property {number} decodedBytes - Bytes decoded for them
 * @property {number} rounded - Values that changed when stored as a part's type
 * @property {{entries: number, ms: number}} [packed] - Of a pass the filler holds (`data/anndata/reader/held-passes.js`):
 *   the entries it packed to hold, and its time on them; `entries` and the times above are of the blocks it read
 * @property {{entries: number, ms: number}} [again] - The entries it handed over again from what it holds, and its time
 *   unpacking and posting them
 * @property {number} [heldBytes] - What it holds of the pass when it ends
 */

/**
 * The blocks of a matrix of whole rows, cut in rows (`../program.js`
 * `outputCutOf`): a block source of a stream that reads an output stream,
 * block `b` its head and its rows (`[b · blockRows, …)`, as `read` answers
 * them: a view of an array this thread holds, or what a store reads of a
 * file), under the part names the reading program gives them.
 *
 * @param {(first: number, end: number) => (Float32Array|Float64Array|Int32Array|Uint32Array|Uint16Array|Uint8Array)} read - Rows `[first, end)`, `(end − first) × row` elements
 * @param {Readonly<import('../program.js').StreamRun>} cut - The output stream's (`outputCutOf`)
 * @param {{head?: string, rows: string}} parts - The reading stream's part names: its head (`head` unless said) and its rows
 * @returns {BlockSource}
 */
export function rowsSource(read, cut, { head = 'head', rows }) {
  const { integers } = cut;
  return {
    stream: true,
    integers: cut.integers,
    plan: cut.plan,
    block(b) {
      const into = new Int32Array(STREAM_HEAD_LENGTH);
      rowsHead(integers, b, 0, into);
      const values = read(into[0], into[1]);
      if (values.length !== into[2] * integers.row) throw Object.assign(new RangeError(`Rows ${into[0]} to ${into[1]} of ${formatCountOf(integers.row, 'element')} each are ${formatCountOf(into[2] * integers.row, 'element')}, not ${values.length}.`), { code: 'handoff-row-range' });
      return { [head]: into, [rows]: values };
    },
  };
}

/**
 * Rows `[first, end)` of `values`, rows of `row` elements: what
 * `rowsSource` reads of an array this thread holds.
 *
 * @param {any} values
 * @param {number} row
 * @returns {(first: number, end: number) => any}
 */
export const heldRows = (values, row) => (first, end) => values.subarray(first * row, end * row);

/**
 * A matrix of rows this thread holds as a stream that reads one is given
 * it (an output stream's rows, read again): its blocks (`rowsSource`, cut
 * `blockRows` a block), and any other cut a comparison asks for
 * (`cut({ slotEntries })`, as `../program.js` `outputRows` cuts).
 *
 * @param {any} values
 * @param {{rows: number, row: number, blockRows: number}} matrix
 * @param {{head?: string, rows: string}} parts
 */
export function rowsInput(values, { rows, row, blockRows }, parts) {
  const sourceOf = rowsABlock => rowsSource(heldRows(values, row), rowsCut({ rows, row, blockRows: rowsABlock }), parts);
  /** @param {{slotEntries?: number}} [asked] */
  const cut = ({ slotEntries } = {}) => sourceOf(slotEntries === undefined ? blockRows : Math.max(1, Math.floor(slotEntries / row)));
  return { ...sourceOf(blockRows), orientations: [0], cut };
}

/**
 * Fill a run's stream from blocks this thread holds: every block its wire
 * says (each the run may name, traversal after traversal; a resident
 * stream's first traversal; but those the run keeps), the head's last element
 * set to the traversal, each piece through the target's `deliver`. The
 * target's `free`, `landed` and `kept` are set here.
 *
 * @param {{wire: StreamWire, free?: (upTo: number) => void, landed?: (upTo: number) => void, kept?: (blocks: number) => void, deliver?: (message: Object, transfer: Transferable[]) => void}} target -
 *   What a run hands a stream's fill (`app/worker-pool/kernel-run.js`): its `deliver` is the gang's, set once the gang
 *   has started
 * @param {BlockSource} source
 * @param {AbortSignal|null} [signal] - Aborts when the run ends, fails or stops
 * @returns {Promise<StreamFill>}
 */
export async function fillStream(target, source, signal = null) {
  const { wire } = target;
  const perTraversal = source.integers.blocks;
  const writer = openStreamWriter(wire, { post: target.deliver, signal });
  target.free = upTo => writer.free(upTo);
  target.landed = upTo => writer.landed(upTo);
  target.kept = blocks => writer.kept(blocks);
  let blocks = 0;
  let entries = 0;
  try {
    for (let b = await writer.next(0); b < wire.blocks; b = await writer.next(b + 1)) {
      const block = source.block(b % perTraversal);
      const head = Int32Array.from(block[wire.head]);
      head[3] = Math.floor(b / perTraversal);
      entries += head[2];
      await writer.write(b, { ...block, [wire.head]: head });
      blocks++;
    }
  } finally {
    writer.close();
  }
  return { blocks, entries, readerMs: null, intakeMs: null, readMs: null, fetchedBytes: 0, decodedBytes: 0, rounded: 0 };
}
