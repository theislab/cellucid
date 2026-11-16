/**
 * An array the reader worker takes from, or gives to, a kernel run
 * (`numerics/engine/handoff.js`: a region of shared memory read or written
 * in place, or a port the array crosses in pieces), a piece at a time, so
 * that the same code stores an array or fills one on either transport and
 * never holds it whole:
 *
 * - `readSource(source, onPiece)`: the values of a source (a handoff, or a
 *   typed array in hand) in ascending order, each piece handed over before
 *   the next is asked for;
 * - `openTarget(handoff)`: a handoff to fill, written a piece at a time
 *   (`write`), or by rows that arrive in another order than the target's
 *   (`writeRows`), then ended with the count written.
 *
 * An array that crosses a port is waited for, a piece at a time, so each
 * call takes the signal that says its other side is gone (a run stopped, a
 * dataset closed): without one a wait would never end.
 *
 * @module data/kept/handoff
 */

import { handoffType, handoffView, openSender, pieceLength, receiveArray } from '../../numerics/engine/handoff.js';
import { requireSignal, throwIfAborted } from '../../utils/abort.js';
import { formatCountOf } from '../../utils/format-units.js';

/**
 * The values of `source`, in order, a piece at a time: `onPiece(values,
 * offset)` is awaited before the next piece is taken (`offset`: the piece's
 * first element). A piece of an array in shared memory, or of a typed array
 * in hand, is a view of it, valid during the call; a piece that crossed a
 * port is the receiver's own. Pieces hold whole rows.
 *
 * @param {import('../../numerics/engine/handoff.js').ArrayHandoff|ArrayBufferView} source
 * @param {(values: any, offset: number) => (void|Promise<void>)} onPiece
 * @param {{signal?: AbortSignal|null, row?: number}} [options] - `signal`: stops the read (needed for an
 *   array over a port); `row`: the elements of one row of a typed array in hand (a handoff says its own)
 * @returns {Promise<number>} The elements read: a handoff's own count, which its `length` only bounds
 */
export async function readSource(source, onPiece, { signal = null, row = 1 } = {}) {
  if (ArrayBuffer.isView(source) || source.shared !== undefined) {
    const view = /** @type {any} */ (ArrayBuffer.isView(source) ? source : handoffView(source));
    const step = pieceLength(view.constructor, ArrayBuffer.isView(source) ? row : source.row ?? 1);
    for (let offset = 0; offset < view.length; offset += step) {
      throwIfAborted(signal);
      await onPiece(view.subarray(offset, Math.min(view.length, offset + step)), offset);
    }
    return view.length;
  }
  // Never waited for without the signal that ends the wait.
  requireSignal(signal, 'The signal an array is read over a port under');
  let next = 0;
  return receiveArray(source.port, async piece => {
    // What a run hands back comes in order; only an input's rows may come in another.
    if (piece.rows !== undefined || piece.offset !== next) throw new RangeError('An array handed over to be stored arrives in order, each piece after the one before it.');
    next += piece.values.length;
    await onPiece(piece.values, piece.offset);
  }, signal);
}

/**
 * A handoff to fill, a piece at a time.
 *
 * - `write(offset, values, {give})`: the elements from `offset` on (pieces
 *   in ascending order, whole rows);
 * - `writeRows(rows, values, {give})`: whole rows met in another order than
 *   the target's (`rows[i]`: the row the i-th row of `values` is);
 * - `end(length)`: the array is whole, `length` elements of it written
 *   (fewer than the handoff's `length` where that was an upper bound);
 *   resolves once the other side has it;
 * - `close()`: stop without ending (a failure): the other side is told
 *   nothing more.
 *
 * In shared memory each is a copy into the region. Over a port each piece
 * is posted once the receiver has credit for it, in a buffer of its own
 * that is transferred: a copy of `values` (and of `rows`), or with `give`
 * the caller's own arrays where each is the whole of its buffer (they are
 * then empty: a piece made for this call and not read again).
 *
 * @param {import('../../numerics/engine/handoff.js').ArrayHandoff} target
 * @param {AbortSignal|null} [signal] - Stops the fill (needed for a target over a port)
 */
export function openTarget(target, signal = null) {
  const Type = handoffType(target);
  const row = target.row ?? 1;
  const fits = (offset, values) => {
    if (!(values instanceof Type) || offset < 0 || offset + values.length > target.length || values.length % row !== 0) {
      throw new RangeError(`A piece of ${formatCountOf(values.length, 'element')} at ${offset} is not whole rows of a ${Type.name} of ${formatCountOf(target.length, 'element')}.`);
    }
  };
  if (target.shared !== undefined) {
    const view = handoffView(target);
    return {
      async write(offset, values) {
        throwIfAborted(signal);
        fits(offset, values);
        view.set(values, offset);
      },
      async writeRows(rows, values) {
        throwIfAborted(signal);
        fits(0, values);
        for (let i = 0; i < rows.length; i++) view.set(values.subarray(i * row, (i + 1) * row), rows[i] * row);
      },
      async end() {},
      close() {},
    };
  }
  requireSignal(signal, 'The signal an array is filled over a port under');
  const sender = openSender(target.port, signal);
  /** A buffer of its own for a piece: the array itself when it is given and is the whole of its buffer, else a copy. */
  const owned = (values, give) => (give && values.byteOffset === 0 && values.byteLength === values.buffer.byteLength &&
    !(typeof SharedArrayBuffer === 'function' && values.buffer instanceof SharedArrayBuffer) ? values : values.slice());
  return {
    async write(offset, values, { give = false } = {}) {
      fits(offset, values);
      await sender.send(offset, owned(values, give));
    },
    async writeRows(rows, values, { give = false } = {}) {
      fits(0, values);
      await sender.send(0, owned(values, give), rows instanceof Uint32Array ? owned(rows, give) : Uint32Array.from(rows));
    },
    end: length => sender.end(length),
    close: () => sender.close(),
  };
}
