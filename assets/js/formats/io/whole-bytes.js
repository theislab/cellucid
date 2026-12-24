/**
 * The whole of a file, a slice of one or a body, read without the page's
 * thread.
 *
 * In Firefox the readers a `Blob` and a `Response` have of their own
 * (`arrayBuffer()`, `bytes()`, `text()`, `json()`, `blob()`) go through the
 * page's thread, a worker's too: while the page draws or compiles, whatever a
 * worker reads so waits for it. A `FileReader` and a stream's reader do not,
 * and the other engines read as fast with them (developer docs 22, "Reading a
 * local file": what they cost while a worker is at work itself). So a module a
 * worker loads reads with these alone
 * (`tests/worker-bundles-contract.test.mjs`).
 *
 * A stream's reader is never released (`inflate.js`).
 *
 * @module formats/io/whole-bytes
 */

import { allocateTypedArray } from '../../utils/large-arrays.js';

/**
 * The bytes of `blob`, one `ArrayBuffer`. A read the browser refuses fails
 * with its own error (`refused-reads.js`).
 *
 * @param {Blob} blob
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
export async function wholeBytes(blob) {
  // Node, where the contract suite runs these modules, has no FileReader.
  if (typeof globalThis.FileReader !== 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Uint8Array(await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(/** @type {ArrayBuffer} */ (reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  }));
}

/**
 * The text of `blob`, as `Blob.text()` decodes it (UTF-8).
 *
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
export async function wholeText(blob) {
  return new TextDecoder().decode(await wholeBytes(blob));
}

/**
 * The bytes of `stream`, read to its end; none of a body that is null.
 * `onPiece(length)` hears of every piece as it arrives; what it throws ends
 * the reading.
 *
 * @param {ReadableStream<Uint8Array>|null} stream
 * @param {(length: number) => void} [onPiece]
 * @returns {Promise<Uint8Array>}
 */
export async function streamBytes(stream, onPiece = () => {}) {
  if (stream === null) return new Uint8Array(0);
  const reader = stream.getReader();
  const pieces = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      total += value.length;
      onPiece(value.length);
    }
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error;
  }
  if (pieces.length === 1) return pieces[0];
  const bytes = allocateTypedArray(Uint8Array, total, 'Bytes read to the end of a stream');
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return bytes;
}
