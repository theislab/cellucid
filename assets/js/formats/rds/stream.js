/**
 * The bytes of an R file as one stream: read in order, the compression its
 * first bytes name taken off, the `save()` magic recognized.
 *
 * - gzip (`1f 8b`, `saveRDS` and `save` by default): the platform's
 *   `DecompressionStream`, fed in slices so a highly compressible stretch
 *   (a run of zeros) never expands past a bounded amount before its output
 *   is read (`inflated`, which an HDF5 chunk's zlib stream is read by too);
 * - bzip2 (`BZh`) and xz (`fd 37 7a 58 5a 00`): this package's own decoders
 *   (`bzip2.js`, `xz.js`);
 * - zstd (`28 b5 2f fd`, R >= 4.5 `compress = "zstd"`): zstd itself, in
 *   WebAssembly (`io/wasm-codecs.js` `zstdStream`), piece by piece, every
 *   frame's checksum verified when written;
 * - none (`X\n`, `RDX2\n`, `RDX3\n`): the bytes as they are; such a file
 *   also allows random access (`isUncompressed`).
 *
 * A compressed stream whose content is itself compressed (GEO's `.rds.gz`
 * of a gzip `.rds`) is unwrapped again, as many times as it is wrapped.
 *
 * @module formats/rds/stream
 */

import { RdsFormatError, RdsUnsupportedError } from './errors.js';
import { bunzip2 } from './bzip2.js';
import { unxz } from './xz.js';
import { WasmCodecError, zstdStream } from '../io/wasm-codecs.js';
import { gunzipWorkerScript } from '../../../workers/scripts.js';
import { startWorker, workerEndedUnheard } from '../../workers/worker-script.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { abortReason, cancel, onAbort, throwIfAborted } from '../../utils/abort.js';
import { fromWire } from '../../utils/error-wire.js';

/** Input bytes handed to the native decompressor per write (see `formats/io/inflate.js`). */
const INFLATE_SLICE_BYTES = 64 * 1024;

/** Bytes of a file read per request while it streams, and how many requests run ahead. */
export const STREAM_PIECE_BYTES = 4 * 1024 * 1024;
const STREAM_AHEAD = 3;

/**
 * The first request's bytes (a scheduling choice): each later one twice the
 * one before, up to `STREAM_PIECE_BYTES`, with as many requests run ahead
 * as pieces have arrived, up to `STREAM_AHEAD`. A reader that needs only a file's
 * start (a MatrixMarket size line, an R object's class, a table's header)
 * stops after one small request (the next, asked as it arrived, canceled),
 * not after `STREAM_AHEAD` large ones; one that reads on reaches full-size
 * pieces within six requests.
 */
const STREAM_FIRST_PIECE_BYTES = 64 * 1024;

/**
 * The compression one file's first bytes name.
 *
 * @param {Uint8Array} head
 * @returns {'gzip'|'bzip2'|'xz'|'zstd'|'none'}
 */
export function compressionOf(head) {
  if (head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b) return 'gzip';
  if (head.length >= 3 && head[0] === 0x42 && head[1] === 0x5a && head[2] === 0x68) return 'bzip2';
  if (head.length >= 6 && head[0] === 0xfd && head[1] === 0x37 && head[2] === 0x7a &&
      head[3] === 0x58 && head[4] === 0x5a && head[5] === 0x00) return 'xz';
  if (head.length >= 4 && head[0] === 0x28 && head[1] === 0xb5 && head[2] === 0x2f && head[3] === 0xfd) return 'zstd';
  return 'none';
}

/**
 * What uncompressed R bytes start with: an `.rds` stream (`X\n`, `A\n`,
 * `B\n`) or a `save()` file (`RDX2\n`, `RDX3\n`, and their ASCII and
 * native forms), else null.
 *
 * @param {Uint8Array} head
 * @returns {{container: 'rds'|'rda', streamOffset: number, saveVersion: number|null}|null}
 */
export function rContainerOf(head) {
  const text = String.fromCharCode(...head.subarray(0, 5));
  const save = /^RD([XAB])([23])\n$/.exec(text);
  if (save !== null) return { container: 'rda', streamOffset: 5, saveVersion: Number(save[2]) };
  if (/^[XAB]\n/.test(text)) return { container: 'rds', streamOffset: 0, saveVersion: null };
  return null;
}

/**
 * Whether a file's first bytes are an uncompressed R file (random access
 * possible).
 *
 * @param {Uint8Array} head
 */
export function isUncompressed(head) {
  return compressionOf(head) === 'none' && rContainerOf(head) !== null;
}

/**
 * Read a file in order, a few pieces ahead, the first ones small
 * (`STREAM_FIRST_PIECE_BYTES`, doubling up to `pieceBytes`). A reader that
 * stops early (returns, or fails) cancels the requests still on their way.
 * `head`, the file's first bytes where they are read already, comes first,
 * and the requests go on from its end.
 *
 * @param {{size: number, read: (offset: number, length: number, options?: Object) => Promise<Uint8Array>}} file
 * @param {{signal?: AbortSignal|null, activity?: Object|null, onBytes?: ((read: number) => void)|null,
 *   head?: Uint8Array|null, pieceBytes?: number, firstPieceBytes?: number}} [options]
 * @returns {AsyncGenerator<Uint8Array>}
 */
export async function* readInOrder(file, {
  signal = null, activity = null, onBytes = null, head = null, pieceBytes = STREAM_PIECE_BYTES, firstPieceBytes = STREAM_FIRST_PIECE_BYTES,
} = {}) {
  // Stopped before it began: nothing is asked of the file.
  throwIfAborted(signal);
  const pending = [];
  let next = head?.length ?? 0;
  let delivered = next;
  let size = Math.min(firstPieceBytes, pieceBytes);
  // The requests' own signal: the caller's, and this stream's end.
  const own = new AbortController();
  const stopRelay = onAbort(signal, () => own.abort(signal.reason));
  const request = () => {
    const offset = next;
    const length = Math.min(size, file.size - offset);
    size = Math.min(size * 2, pieceBytes);
    next += length;
    const promise = file.read(offset, length, { signal: own.signal, activity });
    // A request's failure is seen when it is awaited, in order.
    promise.catch(() => {});
    pending.push(promise);
  };
  // Requests run ahead: one per piece delivered so far, up to `STREAM_AHEAD`.
  let pieces = 0;
  try {
    if (next < file.size) request();
    // The first request is on its way before the head is worked on.
    if (head !== null && head.length > 0) {
      onBytes?.(delivered);
      yield head.slice();
    }
    while (pending.length > 0) {
      const bytes = await pending.shift();
      pieces++;
      while (next < file.size && pending.length < Math.min(STREAM_AHEAD, pieces)) request();
      delivered += bytes.length;
      onBytes?.(delivered);
      // A read is a view into a buffer the reader may reuse: copied once here.
      yield bytes.slice();
    }
  } finally {
    stopRelay();
    if (pending.length > 0) cancel(own, 'superseded', 'The stream was left before its end.');
    pending.length = 0;
  }
}

/**
 * Compressed bytes from which a DEFLATE stream is decompressed on a worker of
 * its own (a scheduling choice, measured: 21_decisions_decoders_and_codecs.md):
 * below it, starting the worker
 * costs about what decompressing them in this thread does.
 */
export const GUNZIP_WORKER_MIN_BYTES = 1 << 20;

/**
 * Decompressed messages (about a megabyte each) a gzip worker may send
 * before the first is taken, and compressed pieces (`STREAM_PIECE_BYTES`)
 * sent before one is written (scheduling choices): enough that the worker
 * keeps decompressing while this thread is busy elsewhere for some tens of
 * milliseconds (measured: 21_decisions_decoders_and_codecs.md).
 */
const GUNZIP_OUTPUT_AHEAD = 16;
const GUNZIP_INPUT_AHEAD = 2;

/** Set once a gzip worker could not start here: every stream is then decompressed in this thread. */
let gunzipWorkersUnavailable = false;

/**
 * A started gzip worker (its module loaded), or null
 * when none started: none can run here, or the browser ended this one
 * before it was ready (`workerEndedUnheard`: it had started, so the next
 * stream asks for one again).
 */
async function startGunzipWorker() {
  if (gunzipWorkersUnavailable || typeof globalThis.Worker !== 'function') return null;
  let worker;
  try {
    worker = startWorker(gunzipWorkerScript(), { type: 'module', name: 'cellucid-gunzip' });
  } catch {
    gunzipWorkersUnavailable = true;
    return null;
  }
  const started = await new Promise(resolve => {
    worker.onmessage = ({ data }) => resolve(data?.ready === true);
    worker.onerror = event => {
      event.preventDefault?.();
      resolve(workerEndedUnheard(event) ? 'ended' : false);
    };
    // A first message that cannot be read here is no `ready`.
    worker.onmessageerror = () => resolve(false);
  });
  if (started === true) return worker;
  worker.terminate();
  if (started !== 'ended') gunzipWorkersUnavailable = true;
  return null;
}

/**
 * The output of a stream of `format` decompressed on `worker` (`gunzip-worker.js`):
 * the compressed pieces are given to it as they are read, a few ahead, and
 * its decompressed pieces come back a megabyte a message, a few ahead, so
 * the decompression runs while this thread uses what came before.
 */
async function* inflatedOnWorker(worker, pieces, format, damaged, signal) {
  const outputs = [];
  let finished = false;
  let failure = null;
  let feedError = null;
  /** What failed is the worker, not the file's bytes: thrown as itself, never as a damaged file. */
  let lost = null;
  let stopped = false;
  let sent = 0;
  let consumed = 0;
  let waiters = [];
  const changed = () => new Promise(resolve => waiters.push(resolve));
  const notify = () => {
    const woken = waiters;
    waiters = [];
    for (const resolve of woken) resolve();
  };
  worker.onmessage = ({ data }) => {
    if (data.output !== undefined) outputs.push(data.output);
    else if (data.consumed !== undefined) consumed += data.consumed;
    else if (data.done === true) finished = true;
    else if (data.error !== undefined) failure ??= fromWire(data.error);
    notify();
  };
  worker.onerror = event => {
    event.preventDefault?.();
    lost ??= Object.assign(new Error(`The worker decompressing this file failed: ${event.message || 'it stopped'}. Open the file again.`), { code: 'gzip-worker-stopped' });
    notify();
  };
  // A piece that cannot be read here is lost from the stream, which fails rather than waits for it.
  worker.onmessageerror = () => {
    lost ??= Object.assign(new Error('A piece the gzip worker decompressed could not be read here; open the file again.'), { code: 'gzip-worker-piece' });
    notify();
  };
  const stopWaking = onAbort(signal, notify);
  worker.postMessage({ format, credit: GUNZIP_OUTPUT_AHEAD });
  const feeding = (async () => {
    try {
      for await (const piece of pieces) {
        if (signal?.aborted) throw abortReason(signal);
        while (sent - consumed >= GUNZIP_INPUT_AHEAD && failure === null && !stopped && !signal?.aborted) await changed();
        if (signal?.aborted) throw abortReason(signal);
        if (failure !== null || stopped) return;
        // A view of a larger buffer is copied, so the piece goes by transfer alone.
        const own = piece.byteOffset === 0 && piece.byteLength === piece.buffer.byteLength ? piece : piece.slice();
        worker.postMessage({ input: own }, [own.buffer]);
        sent++;
      }
      worker.postMessage({ end: true });
    } catch (error) {
      feedError = error;
      notify();
    }
  })();
  try {
    for (;;) {
      while (outputs.length === 0 && !finished && failure === null && feedError === null && lost === null && !signal?.aborted) await changed();
      if (feedError !== null) throw feedError;
      if (lost !== null) throw lost;
      if (signal?.aborted) throw abortReason(signal);
      if (failure !== null) throw damaged(failure);
      if (outputs.length === 0) break;
      const batch = outputs.shift();
      worker.postMessage({ credit: 1 });
      for (const piece of batch) yield piece;
    }
    await feeding;
    if (feedError !== null) throw feedError;
  } finally {
    // A reader that stops early: the feeding stops reading the file too.
    stopped = true;
    notify();
    stopWaking();
    worker.terminate();
  }
}

/** An R file's gzip stream that could not be decompressed. */
const gzipDamaged = cause => new RdsFormatError('rds-gzip-damaged',
  `The gzip stream could not be decompressed${inflateReason(cause)}; the file is damaged or truncated.`, { cause });

/** The decompressor's reason as a clause, where it names one (a browser's may name none). */
export function inflateReason(cause) {
  const said = String(cause?.message ?? cause ?? '').trim();
  return said === '' ? '' : ` (${said})`;
}

/**
 * The output of the native decompressor over the pieces of one DEFLATE
 * stream: on a worker of its own when the stream is large enough to be worth
 * one (`bytes`, the compressed size, when known) and a worker can run here,
 * else in this thread, written in slices.
 *
 * @param {AsyncIterable<Uint8Array>} pieces
 * @param {{format?: 'gzip'|'deflate', bytes?: number|null, signal?: AbortSignal|null, damaged?: (cause: any) => Error}} [options] -
 *   `format`: gzip, or zlib's wrapping (`deflate`: an HDF5 chunk's); `damaged`: the error of a stream that cannot be decompressed
 * @returns {AsyncGenerator<Uint8Array>}
 */
export async function* inflated(pieces, { format = 'gzip', bytes = null, signal = null, damaged = gzipDamaged } = {}) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new RdsUnsupportedError('gzip', 'This browser cannot decompress gzip data; a current browser is required.');
  }
  if (bytes >= GUNZIP_WORKER_MIN_BYTES) {
    const worker = await startGunzipWorker();
    if (worker !== null) {
      yield* inflatedOnWorker(worker, pieces, format, damaged, signal);
      return;
    }
  }
  const stream = new DecompressionStream(format);
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  let feedError = null;
  const feeding = (async () => {
    try {
      for await (const piece of pieces) {
        for (let offset = 0; offset < piece.length; offset += INFLATE_SLICE_BYTES) {
          if (signal?.aborted) throw abortReason(signal);
          await writer.ready;
          await writer.write(piece.subarray(offset, offset + INFLATE_SLICE_BYTES));
        }
      }
      await writer.close();
    } catch (error) {
      feedError = error;
      await writer.abort(error).catch(() => {});
    }
  })();
  // One read is always asked for ahead of the piece being used: a
  // decompressor that runs off this thread (Node's zlib) inflates the next
  // piece while this one is parsed, instead of waiting to be asked.
  let next = reader.read();
  next.catch(() => {});
  let ended = false;
  try {
    for (;;) {
      let result;
      try {
        result = await next;
      } catch (error) {
        ended = true;
        if (feedError !== null) throw feedError;
        throw damaged(error);
      }
      if (result.done) {
        ended = true;
        break;
      }
      next = reader.read();
      next.catch(() => {});
      yield result.value;
    }
    await feeding;
    if (feedError !== null) throw feedError;
  } finally {
    // A reader that stops early leaves the read asked for ahead: the stream
    // is canceled, which settles it. The reader is dropped, never released
    // (`formats/io/inflate.js` says why).
    if (!ended) await reader.cancel().catch(() => {});
  }
}

/** Peek at the first bytes of an async piece sequence without losing them. */
async function peek(pieces, count) {
  const iterator = pieces[Symbol.asyncIterator]();
  const held = [];
  let have = 0;
  while (have < count) {
    const { value, done } = await iterator.next();
    if (done) break;
    if (value.length === 0) continue;
    held.push(value);
    have += value.length;
  }
  const head = allocateTypedArray(Uint8Array, Math.min(have, count), 'The start of an R file');
  let offset = 0;
  for (const piece of held) {
    if (offset >= head.length) break;
    const take = Math.min(piece.length, head.length - offset);
    head.set(piece.subarray(0, take), offset);
    offset += take;
  }
  async function* rest() {
    let ended = false;
    try {
      for (const piece of held) yield piece;
      for (;;) {
        const { value, done } = await iterator.next();
        if (done) {
          ended = true;
          return;
        }
        yield value;
      }
    } finally {
      // Left before its end: what feeds it stops too (a decompressor, its reads).
      if (!ended) await close();
    }
  }
  async function close() {
    try {
      await iterator.return?.();
    } catch {
      // A failure of the stream itself is reported where it is read.
    }
  }
  return { head, pieces: rest(), close };
}

/**
 * A zstd stream's decompressed bytes, piece by piece (R's `zstdfile`
 * connection writes frames one after another, as any zstd writer may).
 *
 * @param {AsyncIterable<Uint8Array>} pieces
 * @param {AbortSignal|null} signal
 * @returns {AsyncGenerator<Uint8Array>}
 */
async function* unzstd(pieces, signal) {
  const stream = await zstdStream();
  try {
    for await (const piece of pieces) {
      if (signal?.aborted) throw abortReason(signal);
      yield* stream.push(piece);
    }
    stream.end();
  } catch (error) {
    if (error instanceof WasmCodecError) throw new RdsFormatError('rds-zstd-damaged', `This R file's zstd stream is damaged: ${error.message}`, { cause: error });
    throw error;
  }
}

/**
 * The decompressed bytes of an R file, unwrapped as many times as it is
 * compressed, and the compressions taken off (outermost first).
 *
 * @param {AsyncIterable<Uint8Array>} pieces
 * @param {{signal?: AbortSignal|null, bytes?: number|null}} [options] - `bytes`: the compressed size, when known
 * @returns {Promise<{pieces: AsyncIterable<Uint8Array>, compressions: string[], head: Uint8Array}>}
 */
export async function decompressed(pieces, { signal = null, bytes = null } = {}) {
  const compressions = [];
  let current = pieces;
  for (;;) {
    const peeked = await peek(current, 8);
    const compression = compressionOf(peeked.head);
    if (compression === 'none') return { pieces: peeked.pieces, compressions, head: peeked.head };
    compressions.push(compression);
    if (compression === 'gzip') current = inflated(peeked.pieces, { bytes, signal });
    else if (compression === 'bzip2') current = bunzip2(peeked.pieces, { signal });
    else if (compression === 'zstd') current = unzstd(peeked.pieces, signal);
    else current = unxz(peeked.pieces, { signal });
  }
}
