/**
 * What a computation's reads (`data/anndata/reader/compute-reads.js`) are
 * asked for in contract tests, through the reader worker's method table as
 * the page's client calls it: the arrays a kernel run would hand the reader
 * (over a port received the way a run's first member receives an input),
 * and the stores real writers made with what anndata,
 * mudata and scipy read from them (`tests/fixtures/graph-csr/`, made by its
 * `generate.py`).
 */
import './readers-at-rest.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MessageChannel } from 'node:worker_threads';

import { createAnnDataReaderHandler } from '../../assets/js/data/anndata-reader-worker.js';
import { AnnDataReader } from '../../assets/js/data/anndata/reader.js';
import { openDatasetStore } from '../../assets/js/data/anndata/open.js';
import { handoffType, placePiece, receiveArray } from '../../assets/js/numerics/engine/handoff.js';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'graph-csr');

/** What anndata, mudata and scipy read from the fixture stores (`generate.py`). */
export const EXPECTED = JSON.parse(readFileSync(path.join(FIXTURES, 'expected.json'), 'utf8'));

const TYPES = { '<f4': Float32Array, '<f8': Float64Array, '<i4': Int32Array };

/** An array of `expected.json` (`{dtype, shape, base64}`: its little-endian bytes) as a typed array. */
export function unpacked({ dtype, base64 }) {
  const bytes = Buffer.from(base64, 'base64');
  const Type = TYPES[dtype];
  return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** A typed array's bytes, to compare values bit for bit (NaN included). */
export const bitsOf = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength);

/** One file of the fixtures as a person picks it. */
const picked = file => new File([readFileSync(path.join(FIXTURES, file))], file);

/**
 * One fixture store open in a reader worker: `call(method, ...args)` asks
 * its method table as the page's client does (`request` answers the
 * request's id too, and `cancel(id)` stops one, as the client's signal
 * does); `opened` is what opening answered, `expected` what the reference
 * read from the file.
 *
 * @param {import('node:test').TestContext} t
 * @param {string} file - A file of `tests/fixtures/graph-csr/`, or the name of `source`
 * @param {Object|null} [cellSubset] - The cells to open (every cell when null)
 * @param {{post?: (message: Object) => void, source?: Object|null}} [options] - `post`: told what the worker posts before
 *   a reply (a pass's pieces); `source`: what is opened in place of the fixture file (a folder a person picked)
 */
export async function openFixture(t, file, cellSubset = null, { post = () => {}, source = null } = {}) {
  const handle = createAnnDataReaderHandler({ post });
  let next = 1;
  const request = (method, ...args) => {
    const id = next++;
    const answered = handle({ id, method, args }).then(({ reply }) => {
      if (reply.error) throw Object.assign(new Error(reply.error.message), { name: reply.error.name ?? 'Error', code: reply.error.code });
      return reply.result;
    });
    return { id, answered };
  };
  const call = (method, ...args) => request(method, ...args).answered;
  t.after(async () => {
    releaseTargets();
    await call('close');
  });
  const opened = await call('open', { source: source ?? { file: picked(file) }, cellSubset });
  return { call, request, cancel: id => handle({ cancel: id }), opened, expected: EXPECTED.stores[file] };
}

/**
 * A source (`openDatasetStore`'s: a file, or a folder of files as a person
 * picks it) open in a reader of this thread, which the caller closes.
 *
 * @param {Object} source
 * @param {{cacheBytes?: number}} [options] - The bytes of decoded chunks the store keeps at most
 * @returns {Promise<AnnDataReader>}
 */
export async function openReader(source, { cacheBytes = 1 << 26 } = {}) {
  const opened = await openDatasetStore({ source }, { decodedChunkCacheBytes: cacheBytes });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
  return reader;
}

/**
 * A source open in a reader of this thread (`openReader`), closed when the
 * test ends, with every array a fill left open.
 *
 * @param {import('node:test').TestContext} t
 * @param {Object} source
 * @param {{cacheBytes?: number}} [options]
 * @returns {Promise<AnnDataReader>}
 */
export async function sourceReader(t, source, options = {}) {
  const reader = await openReader(source, options);
  t.after(() => {
    releaseTargets();
    reader.close();
  });
  return reader;
}

/**
 * One fixture store open in a reader of this thread, for what only the
 * reader itself shows of a read: where it pauses, and what is counted while
 * it does.
 *
 * @param {import('node:test').TestContext} t
 * @param {string} file
 * @returns {Promise<AnnDataReader>}
 */
export function readerOf(t, file) {
  return sourceReader(t, { file: picked(file) }, { cacheBytes: 16 * 1024 * 1024 });
}

/** The digest of a scope of a fixture (`expected.scopes[name]`: its cells, or null), defined on its reader. */
export async function scopeOf({ call, expected }, name) {
  const cells = expected.scopes[name];
  return (await call('defineScope', cells === null ? null : Uint32Array.from(cells))).digest;
}

/** The ends of the channels made for arrays over a port and not yet closed: a fill that is refused leaves its array unended. */
const channels = new Set();

/** Close every channel a fill left open (an open port keeps a test's process from ending). */
export function releaseTargets() {
  for (const { stop, port } of channels) {
    stop.abort(new Error('The test is over.'));
    port.close();
  }
  channels.clear();
}

/**
 * An array for a read to fill, as a kernel run hands one over: one end of a
 * channel, the other received as a run's first member receives an input
 * (`numerics/engine/handoff.js` `placePiece`: a piece at its offset, or each
 * of its rows at the row it names). `taken()` resolves the array as filled,
 * at the length its sender ended with.
 *
 * @param {string} type - `f32`, `f64`, `i32`
 * @param {number} length
 * @param {number} [row]
 */
export function target(type, length, row = 1) {
  const Type = handoffType({ type });
  const { port1, port2 } = new MessageChannel();
  const whole = new Type(length);
  let pieces = 0;
  const channel = { stop: new AbortController(), port: port1 };
  channels.add(channel);
  const received = receiveArray(port2, piece => {
    pieces++;
    if (!(piece.values instanceof Type)) throw new TypeError('A piece is of the array\'s own type.');
    placePiece(whole, piece, row);
  }, channel.stop.signal);
  // A fill that fails never ends its array: nobody waits for it then.
  received.then(() => channels.delete(channel), () => {});
  return {
    handoff: { type, length, row, port: port1 },
    taken: async () => whole.subarray(0, await received),
    pieces: () => pieces,
  };
}

/** The four arrays of a graph for `fillGraph`, each with room for `entries` entries of a graph over `n` cells. */
export function graphTargets(n, entries, { diagonal = false } = {}) {
  const made = {
    indptr: target('i32', n + 1),
    indices: target('i32', entries),
    data: target('f32', entries),
    ...(diagonal ? { diagonal: target('f32', n) } : {}),
  };
  return {
    targets: Object.fromEntries(Object.entries(made).map(([name, { handoff }]) => [name, handoff])),
    /** The graph as filled: its pointers, and the `nnz` entries before the last of them. */
    async taken() {
      const indptr = await made.indptr.taken();
      const nnz = indptr[n];
      const out = { indptr, indices: (await made.indices.taken()).subarray(0, nnz), data: (await made.data.taken()).subarray(0, nnz) };
      if (diagonal) out.diagonal = await made.diagonal.taken();
      return out;
    },
  };
}
