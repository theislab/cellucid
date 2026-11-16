/**
 * @fileoverview An array handed between the engine and whoever fills a
 * run's inputs or stores its outputs (the AnnData reader worker), without
 * the page holding its bytes.
 *
 * A handoff names one array, `{ type, length, row, … }` (`type` a name of
 * `../program.js` `ELEMENTS`, which also gives its typed array and its Zarr
 * data type; `row` the elements of one row), in one of two forms:
 *
 * - **shared** `{ shared: { buffer, byteOffset } }`: a region of the run's
 *   shared memory. Whoever is posted it reads or writes the region in place
 *   (`handoffView`): nothing is copied and nothing is transferred.
 * - **port** `{ port }`: one end of a `MessagePort` the array crosses in
 *   pieces, where no memory is shared. The other end is held by the worker
 *   that has, or wants, the array.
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
 * @module numerics/engine/handoff
 */

import { abortReason, onAbort, throwIfAborted } from '../../utils/abort.js';
import { formatCountOf } from '../../utils/format-units.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { ELEMENTS } from '../program.js';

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
 * @property {{buffer: SharedArrayBuffer, byteOffset: number}} [shared]
 * @property {MessagePort} [port]
 */

/**
 * The ports an array is crossing now. A port whose only holder is its own
 * message handler can be collected by an engine with its messages still to
 * come, which would leave the other end waiting for ever: held here, a port
 * in use is never collected.
 * @type {Set<MessagePort>}
 */
const crossing = new Set();

/** The typed array constructor of a handoff's elements. */
export function handoffType(handoff) {
  const element = Object.hasOwn(ELEMENTS, handoff?.type) ? ELEMENTS[handoff.type] : undefined;
  if (element === undefined) throw new TypeError(`A handed array's type is one of ${Object.keys(ELEMENTS).join(', ')}, not '${String(handoff?.type)}'.`);
  return element.Type;
}

/**
 * A shared handoff's region as a typed array: read or written in place.
 *
 * @param {ArrayHandoff} handoff
 * @returns {any} A typed array of `handoff.length` elements
 */
export function handoffView(handoff) {
  if (handoff.shared === undefined) throw new TypeError('Only an array in shared memory is viewed in place; one handed over a port arrives in pieces.');
  return new (handoffType(handoff))(/** @type {any} */ (handoff.shared.buffer), handoff.shared.byteOffset, handoff.length);
}

/** What to list for transfer when a handoff is posted to another thread: its port, when it has one. */
export function handoffTransfer(handoff) {
  return handoff.port === undefined ? [] : [handoff.port];
}

/** Elements of one piece: whole rows, about `HANDOFF_PIECE_BYTES`, at least one row. */
export function pieceLength(Type, row) {
  return Math.max(1, Math.floor(HANDOFF_PIECE_BYTES / Type.BYTES_PER_ELEMENT / row)) * row;
}

/**
 * The sending end of a port: `send` posts one piece once the receiver has
 * credit for it, `end` says the array is whole and waits for the receiver to
 * say it has it.
 *
 * @param {MessagePort} port
 * @param {AbortSignal|null} [signal] - Stops a `send` or an `end` that waits
 * @returns {{send: (offset: number, values: ArrayBufferView, rows?: Uint32Array) => Promise<void>, end: (length: number) => Promise<void>, close: () => void}}
 */
export function openSender(port, signal = null) {
  let credit = 0;
  let done = false;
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
    if (closed) throw new Error('The handed array\'s port was closed before the array was whole.');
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
    settle('reject', new Error('The handed array\'s port was closed before the array was whole.'));
  };
  return {
    async send(offset, values, rows) {
      while (credit === 0) await wait();
      credit--;
      const piece = rows === undefined ? { offset, values } : { offset, values, rows };
      port.postMessage(piece, rows === undefined ? [values.buffer] : [values.buffer, rows.buffer]);
    },
    async end(length) {
      port.postMessage({ end: true, length });
      while (!done) await wait();
      close();
    },
    close,
  };
}

/**
 * Send `view` over `port`, whole: pieces of whole rows in ascending offset,
 * each a copy in a buffer of its own, none before the receiver has credit
 * for it.
 *
 * @param {MessagePort} port
 * @param {ArrayBufferView & {length: number, slice: (from: number, to: number) => any}} view
 * @param {{row?: number, signal?: AbortSignal|null}} [options]
 * @returns {Promise<void>} Once the receiver has said it has the array whole; the port is then closed
 */
export async function sendArray(port, view, { row = 1, signal = null } = {}) {
  const sender = openSender(port, signal);
  try {
    const step = pieceLength(view.constructor, row);
    for (let offset = 0; offset < view.length; offset += step) {
      await sender.send(offset, view.slice(offset, Math.min(view.length, offset + step)));
    }
    await sender.end(view.length);
  } finally {
    sender.close();
  }
}

/**
 * Receive an array over `port`: grant credit, hand each piece to `onPiece`
 * (awaited before the next credit is granted), and answer the elements the
 * sender says it sent.
 *
 * @param {MessagePort} port
 * @param {(piece: {offset: number, values: any, rows?: Uint32Array}) => (void|Promise<void>)} onPiece
 * @param {AbortSignal|null} [signal] - Stops the wait (the sender is gone): the promise rejects with why
 * @returns {Promise<number>} The array's length; the port is then closed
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
  let stopWaiting = () => {};
  crossing.add(port);
  stopWaiting = onAbort(signal, () => {
    close();
    reject(abortReason(signal));
  });
  if (signal?.aborted) return promise;
  port.onmessage = event => {
    const piece = event.data;
    handled = handled.then(async () => {
      if (piece.end === true) {
        port.postMessage({ done: true });
        close();
        resolve(piece.length);
        return;
      }
      await onPiece(piece);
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
 * Fill the array a handoff names from `view`, which this thread holds: in
 * place in shared memory, in pieces over a port.
 *
 * @param {ArrayHandoff} target
 * @param {ArrayBufferView & {length: number, slice: (from: number, to: number) => any}} view - Of the target's type, no longer than it
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<void>}
 */
export async function fillHandoff(target, view, signal = null) {
  if (!(view instanceof handoffType(target)) || view.length > target.length) {
    throw new TypeError(`An array handed over is a ${handoffType(target).name} of at most ${formatCountOf(target.length, 'element')}.`);
  }
  if (target.shared !== undefined) handoffView(target).set(view);
  else await sendArray(target.port, view, { row: target.row, signal });
}

/**
 * The array a handoff names, whole, as an array of this thread's own: copied
 * out of shared memory, assembled from a port's pieces.
 *
 * @param {ArrayHandoff} handoff
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<any>} A typed array of the handoff's type
 */
export async function readHandoff(handoff, signal = null) {
  if (handoff.shared !== undefined) return handoffView(handoff).slice();
  const whole = new (handoffType(handoff))(handoff.length);
  const length = await receiveArray(handoff.port, ({ offset, values }) => whole.set(values, offset), signal);
  return length === whole.length ? whole : whole.slice(0, length);
}
