/**
 * A gzip (or zlib) stream decompressed on its own thread (`stream.js`): the reader
 * thread hands over the compressed pieces as it reads them and takes the
 * decompressed bytes back, so the decompression runs beside whatever the
 * reader thread does with the bytes (parse, write) instead of before it.
 *
 * Messages in: `{format, credit}` first (what the stream is, `gzip` or
 * `deflate`), `{input: Uint8Array}` (transferred), `{end: true}` after the
 * last input, `{credit: n}` (n more output messages may be sent). Out:
 * `{ready: true}` once, `{consumed: 1}` per input written into the
 * decompressor, `{output: Uint8Array[]}` (the decompressor's pieces as they
 * are, transferred, about `OUTPUT_BYTES` a message), `{done: true}`, or
 * `{error}` (on the one wire, `utils/error-wire.js`).
 *
 * @module formats/rds/gunzip-worker
 */

// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../../workers/worker-script.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { toWire } from '../../utils/error-wire.js';

/** Input bytes handed to the decompressor per write, as `stream.js` writes them in this thread. */
const INFLATE_SLICE_BYTES = 64 * 1024;

/**
 * Decompressed bytes gathered into one message (a scheduling choice): a
 * message a megabyte costs far less than the decompression it carries,
 * whatever piece size the engine's decompressor makes (16 KB in Firefox,
 * 64 KB in Chromium, 256 KB in WebKit).
 */
const OUTPUT_BYTES = 1 << 20;

const inputs = [];
let ended = false;
let wakeFeeder = null;
let credit = 0;
let wakeReader = null;
let failed = false;

function fail(error) {
  if (failed) return;
  failed = true;
  self.postMessage({ error: toWire(error, { thread: 'the gzip worker', request: 'decompressing' }) });
}

async function feed(writer) {
  for (;;) {
    while (inputs.length === 0 && !ended) {
      const woken = promiseWithResolvers();
      wakeFeeder = woken.resolve;
      await woken.promise;
    }
    if (inputs.length === 0) break;
    const input = inputs.shift();
    for (let offset = 0; offset < input.length; offset += INFLATE_SLICE_BYTES) {
      await writer.ready;
      await writer.write(input.subarray(offset, offset + INFLATE_SLICE_BYTES));
    }
    self.postMessage({ consumed: 1 });
  }
  await writer.close();
}

async function drain(reader) {
  let gathered = [];
  let bytes = 0;
  const send = async () => {
    while (credit === 0) {
      const woken = promiseWithResolvers();
      wakeReader = woken.resolve;
      await woken.promise;
    }
    credit--;
    // A piece that is a view of a larger buffer is copied, so each goes by transfer alone.
    const own = gathered.map(piece => (piece.byteOffset === 0 && piece.byteLength === piece.buffer.byteLength ? piece : piece.slice()));
    self.postMessage({ output: own }, own.map(piece => piece.buffer));
    gathered = [];
    bytes = 0;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length === 0) continue;
    gathered.push(value);
    bytes += value.length;
    if (bytes >= OUTPUT_BYTES) await send();
  }
  if (bytes > 0) await send();
  self.postMessage({ done: true });
}

self.onmessage = ({ data }) => {
  if (data.format !== undefined) {
    const stream = new DecompressionStream(data.format);
    feed(stream.writable.getWriter()).catch(fail);
    drain(stream.readable.getReader()).catch(fail);
  }
  if (data.input !== undefined) {
    inputs.push(data.input);
    wakeFeeder?.();
    wakeFeeder = null;
  } else if (data.end === true) {
    ended = true;
    wakeFeeder?.();
    wakeFeeder = null;
  } else if (data.credit !== undefined) {
    credit += data.credit;
    wakeReader?.();
    wakeReader = null;
  }
};

self.postMessage({ ready: true });
