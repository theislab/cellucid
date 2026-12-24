/**
 * @fileoverview gzip compress/decompress helpers for session chunks.
 *
 * Current runtime contract requires native stream-based gzip support.
 * - `DecompressionStream('gzip')` for decompression
 * - `CompressionStream('gzip')` for compression
 *
 * All functions support an AbortSignal and enforce output size guards to
 * mitigate zip-bomb style attacks on untrusted session files.
 *
 * @module session/codecs/gzip
 */

import {
  assertSafeInteger,
} from '../schema-contract.js';
import { createSlicedInputStream } from '../../../formats/io/inflate.js';

// A compression stream takes the bytes of any buffer that is not shared
// between threads, and the bytes given here never are: the streams below are
// typed by the chunks they are given (`Uint8Array`), which the platform's
// own declaration narrows to one kind of buffer.
import { requireExactKeys } from '../../../utils/exact-record.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { throwIfAborted, requireSignalOrNull } from '../../../utils/abort.js';
import { ContractError, markDamaged } from '../../../utils/errors.js';

/**
 * A stored chunk that is not the one gzip member its manifest declares, by
 * the rule `code`: the file that holds it is damaged. The packages' codecs
 * refuse the same chunk by the same code.
 */
function damagedGzip(code, message, options) {
  return markDamaged(new ContractError(code, message, options));
}

/** The output checks' own refusals, said as they are rather than as a malformed member. */
const OUTPUT_CODES = new Set(['gzip-output-over', 'gzip-output-short', 'gzip-output-allocation']);

const GZIP_FIXED_HEADER_BYTES = 10;
const GZIP_TRAILER_BYTES = 8;
const UINT32_MODULUS = 0x100000000;


function readUint32LE(bytes, offset) {
  return (
    bytes[offset]
    | (bytes[offset + 1] << 8)
    | (bytes[offset + 2] << 16)
    | (bytes[offset + 3] << 24)
  ) >>> 0;
}

/**
 * Check the constant-size parts of a gzip envelope against the exact output
 * contract before the native decompressor is constructed.
 *
 * Everything that requires decoding the DEFLATE stream (block structure, the
 * header and member CRCs, the trailer ISIZE against the real output, and the
 * rejection of trailing bytes or further members) is the native decoder's
 * job: every supported engine rejects each of those, which
 * `tests/browser/gzip-native-envelope.spec.mjs` pins per engine.
 *
 * @param {Uint8Array} compressed
 * @param {number} exactOutputBytes
 */
function requireSingleMemberEnvelope(compressed, exactOutputBytes) {
  if (compressed.byteLength < GZIP_FIXED_HEADER_BYTES + GZIP_TRAILER_BYTES) {
    throw damagedGzip('gzip-truncated', 'Gzip member is truncated before its header and trailer.');
  }
  if (compressed[0] !== 0x1f || compressed[1] !== 0x8b) {
    throw damagedGzip('gzip-magic', 'Gzip member has an invalid magic number.');
  }
  if (compressed[2] !== 8) {
    throw damagedGzip('gzip-method', `Gzip member uses unsupported compression method ${compressed[2]}.`);
  }
  if ((compressed[3] & 0xe0) !== 0) {
    throw damagedGzip('gzip-flags', 'Gzip member sets reserved header flag bits.');
  }
  const declaredSize = readUint32LE(
    compressed,
    compressed.byteLength - 4,
  );
  const expectedSize = exactOutputBytes % UINT32_MODULUS;
  if (declaredSize !== expectedSize) {
    throw damagedGzip(
      'gzip-isize',
      `Gzip ISIZE ${declaredSize} does not match `
      + `the exact ${exactOutputBytes}-byte contract modulo 2^32.`,
    );
  }
}

/**
 * Read an entire ReadableStream into a single Uint8Array with an optional
 * maximum byte limit.
 *
 * @param {ReadableStream<Uint8Array>} stream
 * @param {{ maxBytes: number | null, signal: AbortSignal | null }} options
 * @returns {Promise<Uint8Array>}
 */
async function streamToUint8Array(stream, options) {
  requireExactKeys(
    options,
    ['maxBytes', 'signal'],
    'Gzip stream reader options'
  );
  if (
    stream === null
    || typeof stream !== 'object'
    || typeof stream.getReader !== 'function'
  ) {
    throw new ContractError('gzip-stream', 'Gzip output must be a readable byte stream.');
  }
  const maxBytes = options.maxBytes === null
    ? null
    : assertSafeInteger(options.maxBytes, 'Gzip maximum output bytes');
  const signal = requireSignalOrNull(options.signal, 'Gzip stream signal');

  /** @type {Uint8Array[]} */
  const unboundedChunks = [];
  let firstBoundedChunk = null;
  let boundedOutput = null;
  let boundedOffset = 0;
  let total = 0;

  const reader = stream.getReader();
  try {
    while (true) {
      throwIfAborted(signal);
      const { value, done } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) {
        throw new ContractError('gzip-stream', 'Gzip byte stream must yield Uint8Array chunks.');
      }
      const chunk = value;
      if (!chunk.byteLength) continue;

      total += chunk.byteLength;
      if (maxBytes != null && total > maxBytes) {
        throw damagedGzip('gzip-output-over', `Decompressed data exceeds limit (${total} > ${formatCountOf(maxBytes, 'byte')}).`);
      }

      if (maxBytes === null) {
        unboundedChunks.push(chunk);
      } else if (firstBoundedChunk === null && boundedOutput === null) {
        firstBoundedChunk = chunk;
      } else {
        if (boundedOutput === null) {
          try {
            boundedOutput = new Uint8Array(maxBytes);
          } catch (allocationError) {
            if (!(allocationError instanceof RangeError)) throw allocationError;
            // Out of memory, not a malformed stream: keep it a RangeError.
            throw Object.assign(new RangeError(
              `Decompressed data needs ${formatCountOf(maxBytes, 'byte')}; the browser could not allocate them.`,
              { cause: allocationError },
            ), { code: 'gzip-output-allocation' });
          }
          boundedOutput.set(firstBoundedChunk, 0);
          boundedOffset = firstBoundedChunk.byteLength;
          firstBoundedChunk = null;
        }
        boundedOutput.set(chunk, boundedOffset);
        boundedOffset += chunk.byteLength;
      }
    }
  } catch (error) {
    // Any failure (overflow, abort, malformed output) stops the producer, so
    // no further input is inflated for a result nobody will read.
    await reader.cancel(error).catch(() => {});
    throw error;
  }

  if (maxBytes !== null) {
    if (boundedOutput !== null) {
      if (boundedOffset !== maxBytes) {
        throw damagedGzip('gzip-output-short', `Decompressed data produced ${formatCountOf(boundedOffset, 'byte')}; expected exactly ${maxBytes}.`);
      }
      return boundedOutput;
    }
    if (firstBoundedChunk !== null) {
      if (firstBoundedChunk.byteLength !== maxBytes) {
        throw damagedGzip(
          'gzip-output-short',
          `Decompressed data produced ${formatCountOf(firstBoundedChunk.byteLength, 'byte')}; `
          + `expected exactly ${maxBytes}.`,
        );
      }
      return firstBoundedChunk;
    }
    if (maxBytes !== 0) {
      throw damagedGzip('gzip-output-short', `Decompressed data produced 0 bytes; expected exactly ${maxBytes}.`);
    }
    return new Uint8Array(0);
  }

  // Fast path: single compression chunk.
  if (unboundedChunks.length === 1) return unboundedChunks[0];

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of unboundedChunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * gzip-decompress bytes with an exact expected output bound.
 *
 * `maxOutputBytes` is both the hard allocation ceiling and the exact
 * manifest-owned output length. Under- and over-declared chunks are terminal:
 * a trailer ISIZE that disagrees is rejected before inflation, and a stream
 * that inflates past the limit is canceled within one input slice.
 *
 * @param {Uint8Array} compressed
 * @param {{ maxOutputBytes: number, signal: AbortSignal | null }} options
 * @returns {Promise<Uint8Array>}
 */
export async function gzipDecompress(compressed, options) {
  if (!(compressed instanceof Uint8Array)) {
    throw new ContractError('gzip-input', 'Gzip compressed input must be a Uint8Array.');
  }
  requireExactKeys(
    options,
    ['maxOutputBytes', 'signal'],
    'Gzip decompression options'
  );
  const signal = requireSignalOrNull(options.signal, 'Gzip decompression signal');
  throwIfAborted(signal);

  const maxOutputBytes = assertSafeInteger(
    options.maxOutputBytes,
    'Gzip maximum output bytes'
  );

  requireSingleMemberEnvelope(compressed, maxOutputBytes);

  if (typeof DecompressionStream === 'undefined') {
    throw Object.assign(new Error('Gzip decompression requires DecompressionStream.'), { code: 'gzip-unsupported' });
  }

  const decompressedStream = createSlicedInputStream([compressed])
    .pipeThrough(/** @type {ReadableWritablePair<Uint8Array, Uint8Array>} */ (new DecompressionStream('gzip')));
  try {
    return await streamToUint8Array(decompressedStream, {
      maxBytes: maxOutputBytes,
      signal,
    });
  } catch (error) {
    throwIfAborted(signal);
    if (OUTPUT_CODES.has(error?.code)) throw error;
    throw damagedGzip(
      'gzip-member',
      'Gzip input is not exactly one well-formed member: '
      + `${error instanceof Error && error.message ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * gzip-compress bytes.
 *
 * @param {Uint8Array} uncompressed
 * @param {{ signal: AbortSignal | null }} options
 * @returns {Promise<Uint8Array>}
 */
export async function gzipCompress(uncompressed, options) {
  if (!(uncompressed instanceof Uint8Array)) {
    throw new ContractError('gzip-input', 'Gzip uncompressed input must be a Uint8Array.');
  }
  requireExactKeys(options, ['signal'], 'Gzip compression options');
  const signal = requireSignalOrNull(options.signal, 'Gzip compression signal');
  throwIfAborted(signal);

  if (typeof CompressionStream === 'undefined') {
    throw Object.assign(new Error('Gzip compression requires CompressionStream.'), { code: 'gzip-unsupported' });
  }

  // In slices that hand the thread back (`createSlicedInputStream`): a
  // chunk of hundreds of megabytes (an analysis's marker statistics) is
  // compressed over many tasks, not one that holds the page for seconds.
  const compressedStream = createSlicedInputStream([uncompressed])
    .pipeThrough(/** @type {ReadableWritablePair<Uint8Array, Uint8Array>} */ (new CompressionStream('gzip')));
  return streamToUint8Array(compressedStream, { maxBytes: null, signal });
}
