/**
 * The decode pool (assets/js/formats/io/decode-pool.js), run over
 * `node:worker_threads` workers that load the real decode worker module:
 *
 * - every Zarr and HDF5 array of the conformance corpora reads the same,
 *   value for value and error for error, decoded on workers as decoded in
 *   this thread;
 * - small chunks, a missing `Worker` constructor and a worker that fails to
 *   start all decode in this thread;
 * - a damaged chunk fails with the same error class and message either way;
 * - a canceled decode stops waiting at once (a waiting task is never sent),
 *   and the pool keeps working; idle workers are terminated;
 * - the decoder probe: a read goes with the engine's prior or the decision,
 *   never an untested decoder; decoders are measured while the pool is
 *   idle, on copies of its chunks; decisions are kept by version.
 *
 * And the fast paths the decoders share (the LZ77 match copy, the byte
 * unshuffle, LZ4's eight- and sixteen-byte copies) against plain reference
 * implementations, at every offset, length and alignment that changes which
 * path runs.
 */
import './helpers/readers-at-rest.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { constants, deflateSync, zstdCompressSync } from 'node:zlib';

import {
  EXPLORE_AFTER_IDLE_MS,
  configureDecodePool,
  decodeChunkBytes,
  decodePoolStats,
  releaseDecodeContext,
  releaseIdleDecodeWorkers,
  retainDecodeContext,
  runOnDecodeWorker,
  warmDecodePool,
} from '../assets/js/formats/io/decode-pool.js';
import { ReadActivity } from '../assets/js/formats/io/activity.js';
import { copyMatch } from '../assets/js/formats/io/lz-match.js';
import { byteUnshuffle, byteUnshuffleInto } from '../assets/js/formats/io/shuffle.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { openHdf5 } from '../assets/js/formats/hdf5/index.js';
import { FILTER, reviveHdf5Error, unfilter } from '../assets/js/formats/hdf5/filters.js';
import { explainFormatError } from '../assets/js/data/anndata/open.js';
import { toWire } from '../assets/js/utils/error-wire.js';
import { ANSWER_NOT_MOVED, refusedForSize } from '../assets/js/utils/large-arrays.js';
import { directoryStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { decodeWithCodecs, reviveZarrError } from '../assets/js/formats/zarr/codecs/pipeline.js';
import { lz4DecodeBlocks } from '../assets/js/formats/zarr/codecs/lz4.js';
import { zstdDecompress } from '../assets/js/formats/zarr/codecs/zstd.js';
import {
  DecoderProbe, ENGINE_PRIORS, PHASE_MESSAGES_PER_WORKER, PROBE_PHASES, adoptDecidedDecoders, choiceKey, decoderFor,
  engineOf, forgetDecidedDecoders, priorDecoder, usePriorsOf,
} from '../assets/js/formats/io/decoder-choice.js';
import {
  DECODER_MEMORY_KEY, decoderMemoryVersion, forgetDecoderDecisions, keepDecoderDecisions, recallDecoderDecisions,
} from '../assets/js/formats/io/decoder-memory.js';
import { createNodeDecodeWorker } from './helpers/node-decode-worker.mjs';
import { until } from './helpers/until.mjs';
import { settle } from './helpers/virtual-time.mjs';
import { corpusFolder } from './helpers/zarr-corpus.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ZARR_STORES = ['v2/cases.zarr', 'v2/blosc-delta.zarr', 'v3/cases.zarr', 'anndata/v2.zarr', 'anndata/v3.zarr', 'anndata/v3-sharded.zarr', 'anndata/v3-sharded-shapes.zarr',
  'anndata/v2-uncompressed.zarr', 'anndata/v3-uncompressed.zarr'];
const HDF5_FILES = [
  ...readdirSync(path.join(HERE, 'fixtures', 'hdf5')).filter(name => name.endsWith('.h5')).map(name => path.join(HERE, 'fixtures', 'hdf5', name)),
  ...readdirSync(path.join(HERE, 'browser', 'fixtures')).filter(name => name.endsWith('.h5ad')).map(name => path.join(HERE, 'browser', 'fixtures', name)),
];

/**
 * A worker factory over worker_threads that counts the workers it made, those
 * alive, and the tasks they were sent. With `holdAnswers`, what the workers
 * post back reaches the pool only once `answers.release()` is called
 * (`answers.held` counts what waits): a test can tell what the pool does
 * before any worker has answered, however fast the worker decodes.
 */
function countingWorkers({ holdAnswers = false, ...options } = {}) {
  const counts = { made: 0, alive: 0, mostAlive: 0, tasks: 0 };
  const waiting = [];
  let holding = holdAnswers;
  const answers = {
    get held() {
      return waiting.length;
    },
    release() {
      holding = false;
      for (const deliver of waiting.splice(0)) deliver();
    },
  };
  const createWorker = () => {
    counts.made++;
    counts.alive++;
    counts.mostAlive = Math.max(counts.mostAlive, counts.alive);
    const worker = createNodeDecodeWorker(options);
    let terminated = false;
    return {
      ...worker,
      addEventListener(type, listener) {
        if (type !== 'message') return worker.addEventListener(type, listener);
        return worker.addEventListener(type, event => {
          if (holding) waiting.push(() => listener(event));
          else listener(event);
        });
      },
      postMessage(message, transfer) {
        counts.tasks++;
        worker.postMessage(message, transfer);
      },
      terminate() {
        if (!terminated) counts.alive--;
        terminated = true;
        worker.terminate();
      },
    };
  };
  return { counts, createWorker, answers };
}

/** A read of background work (a pass over the matrix): its chunks wait behind every other. */
const backgroundRead = () => new ReadActivity({ label: 'a pass', kind: 'matrix', background: true });

/** Decode in this thread only (the state Node starts in: no global Worker). */
function inThreadOnly() {
  configureDecodePool({ createWorker: null });
}

after(() => configureDecodePool());

/** A deterministic pseudo-random generator (mulberry32). */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Whole corpora, on workers and in this thread.

async function openZarrFolder(store) {
  return openZarr(directoryStore(await corpusFolder(store)));
}

async function openHdf5File(file) {
  return openHdf5(createByteReader(bytesByteSource(new Uint8Array(readFileSync(file)), { name: path.basename(file) })), { load: [''] });
}

/** Every array of a store read whole: its values, or its error's class and message. */
async function readEverything(root) {
  const results = new Map();
  // Groups by identity (an HDF5 object's address): hard links that lead back
  // up a tree are followed once.
  const seen = new Set();
  const visit = async (node, nodePath) => {
    if (node.kind === 'group') {
      const identity = node.info?.address ?? node.path;
      if (seen.has(identity)) return;
      seen.add(identity);
      for (const key of node.keys()) {
        let child;
        try {
          child = node.get(key);
        } catch (error) {
          // A link this reader does not follow (an external link).
          results.set(`${nodePath}/${key}`, { error: error.name, message: error.message, feature: error.feature });
          continue;
        }
        if (child !== null) await visit(child, `${nodePath}/${key}`);
      }
      return;
    }
    try {
      results.set(nodePath, await node.read());
    } catch (error) {
      results.set(nodePath, { error: error.name, message: error.message, feature: error.feature });
    }
  };
  await visit(root, '');
  return results;
}

test('every Zarr and HDF5 corpus array reads the same decoded on workers as in this thread', async () => {
  const opened = [
    ...ZARR_STORES.map(store => [store, () => openZarrFolder(store)]),
    ...HDF5_FILES.map(file => [path.basename(file), () => openHdf5File(file)]),
  ];
  inThreadOnly();
  const here = new Map();
  for (const [name, open] of opened) {
    const root = await open();
    here.set(name, await readEverything(root));
    root.close();
  }
  const { counts, createWorker } = countingWorkers();
  configureDecodePool({ createWorker, size: 3, minBytes: 0 });
  for (const [name, open] of opened) {
    const root = await open();
    const there = await readEverything(root);
    root.close();
    assert.deepEqual([...there.keys()], [...here.get(name).keys()], `${name}: the same arrays`);
    for (const [nodePath, value] of there) assert.deepEqual(value, here.get(name).get(nodePath), `${name}${nodePath}`);
  }
  assert.ok(counts.tasks > 100, `${counts.tasks} chunks were decoded on workers`);
  assert.ok(counts.mostAlive >= 1 && counts.mostAlive <= 3, `at most ${counts.mostAlive} workers at once`);
  // Closing a store terminated the workers it left with nothing to do.
  assert.equal(decodePoolStats().workers, 0);
  assert.equal(counts.alive, 0);
  configureDecodePool();
});

test('work on decoded values runs on the decode workers: each worker is sent a context once, results come back', async () => {
  // A module that depends on nothing: the sum of its arguments' values, scaled by the context.
  const module = `data:text/javascript,${encodeURIComponent(
    'export function scaledSum({ values }, scale) { let sum = 0; for (const v of values) sum += v; return { sum: new Float64Array([sum * scale]) }; }'
  )}`;
  const sent = [];
  configureDecodePool({
    createWorker: () => {
      const worker = createNodeDecodeWorker();
      const post = worker.postMessage;
      worker.postMessage = (message, transfer) => {
        sent.push(message.context !== undefined && message.id === undefined ? 'context' : message.release !== undefined ? 'release' : message.kind);
        post(message, transfer);
      };
      return worker;
    },
    size: 2,
    minBytes: 0,
  });
  retainDecodeContext('scale', 3);
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => {
    const values = new Float64Array([i, 1]);
    return runOnDecodeWorker({
      module, name: 'scaledSum', args: { values }, transfer: [values.buffer], context: 'scale', size: 16,
      inThread: () => ({ sum: new Float64Array([(i + 1) * 3]) }),
    });
  }));
  assert.deepEqual(results.map(result => result.sum[0]), [3, 6, 9, 12, 15, 18]);
  assert.equal(sent.filter(kind => kind === 'run').length, 6, 'every task went to a worker');
  assert.equal(sent.filter(kind => kind === 'context').length, 2, 'the context went to each of the two workers once');
  releaseDecodeContext('scale');
  assert.equal(sent.filter(kind => kind === 'release').length, 2);
  // Too small to be worth a message, or with no worker to take it: done here.
  configureDecodePool({ createWorker: null });
  const here = await runOnDecodeWorker({ module, name: 'scaledSum', args: { values: new Float64Array([1]) }, size: 8, inThread: () => ({ sum: new Float64Array([42]) }) });
  assert.equal(here.sum[0], 42);
  configureDecodePool();
});

// ---------------------------------------------------------------------------
// Where a chunk is decoded.

const ZSTD = [{ id: 'zstd', configuration: {} }];

function zstdTask(input, size, extra = {}) {
  return {
    kind: 'zarr',
    description: { codecs: ZSTD, sizes: [size] },
    input,
    size,
    revive: reviveZarrError,
    inThread: () => decodeWithCodecs(input, ZSTD, [size]),
    ...extra,
  };
}

function floats(count, seed) {
  const next = random(seed);
  return new Uint8Array(new Float32Array(Array.from({ length: count }, () => (next() < 0.7 ? 0 : Math.round(next() * 40)))).buffer);
}

test('a chunk smaller than the threshold is decoded in this thread, a larger one on a worker', async () => {
  const { counts, createWorker } = countingWorkers();
  configureDecodePool({ createWorker, size: 2, minBytes: 4096 });
  const small = floats(512, 1);
  const large = floats(64 * 1024, 2);
  let here = 0;
  const decode = (data, frame) => decodeChunkBytes(zstdTask(frame, data.length, {
    inThread: () => {
      here++;
      return zstdDecompress(frame, data.length);
    },
  }));
  assert.deepEqual(await decode(small, new Uint8Array(zstdCompressSync(small))), small);
  assert.equal(here, 1);
  assert.equal(counts.made, 0, 'no worker is made for a small chunk');
  // The input is a view inside a larger buffer: only its bytes are sent, and
  // the caller's buffer is left whole.
  const frame = new Uint8Array(zstdCompressSync(large));
  const padded = new Uint8Array(frame.length + 64);
  padded.set(frame, 32);
  const view = padded.subarray(32, 32 + frame.length);
  assert.deepEqual(await decode(large, view), large);
  assert.equal(here, 1);
  assert.equal(counts.tasks, 1);
  assert.equal(padded.buffer.byteLength, frame.length + 64, 'the caller\'s buffer is not transferred');
  assert.deepEqual(view, frame);
  configureDecodePool();
});

test('without a Worker constructor, or when a worker cannot start, every chunk is decoded in this thread; one the browser ended after it started is replaced', async () => {
  const data = floats(32 * 1024, 3);
  const frame = new Uint8Array(zstdCompressSync(data));
  inThreadOnly();
  assert.deepEqual(await decodeChunkBytes(zstdTask(frame, data.length)), data);
  assert.equal(decodePoolStats().inThreadOnly, true);
  assert.equal(decodePoolStats().workers, 0);

  configureDecodePool({ createWorker: () => { throw new Error('nested workers are not available'); }, minBytes: 0 });
  assert.deepEqual(await decodeChunkBytes(zstdTask(frame, data.length)), data);
  assert.equal(decodePoolStats().inThreadOnly, true);

  // A worker whose script fails to load: the chunks it took are decoded here
  // (from the caller's bytes, which were never transferred), and so is every
  // chunk after.
  const { counts, createWorker } = countingWorkers({ failToLoad: true });
  configureDecodePool({ createWorker, size: 2, minBytes: 0 });
  const results = await Promise.all(Array.from({ length: 6 }, () => decodeChunkBytes(zstdTask(frame, data.length))));
  for (const result of results) assert.deepEqual(result, data);
  assert.equal(decodePoolStats().inThreadOnly, true);
  assert.ok(counts.made >= 1);
  assert.deepEqual(await decodeChunkBytes(zstdTask(frame, data.length)), data);

  // A worker the browser ends (for memory) before it answered anything, as `startWorker` tells it
  // (`workerEndedUnheard`): it had started, so its chunks are decoded here and the next go to a new worker.
  const live = countingWorkers();
  let ended = 0;
  configureDecodePool({
    createWorker: () => {
      const worker = live.createWorker();
      if (live.counts.made > 1) return worker;
      const failures = [];
      return {
        ...worker,
        addEventListener(type, listener) {
          if (type === 'error') failures.push(listener);
          return worker.addEventListener(type, listener);
        },
        postMessage() {
          ended++;
          const error = Object.assign(new Error('it stopped without a word'), { code: 'worker-ended' });
          queueMicrotask(() => { for (const listener of failures) listener({ message: error.message, error, preventDefault() {} }); });
        },
      };
    },
    size: 1,
    minBytes: 0,
  });
  assert.deepEqual(await decodeChunkBytes(zstdTask(frame, data.length)), data);
  assert.ok(ended > 0, 'the first worker was sent the chunk');
  assert.deepEqual(await decodeChunkBytes(zstdTask(frame, data.length)), data);
  assert.equal(decodePoolStats().inThreadOnly, false, 'workers still run here');
  assert.equal(live.counts.made, 2, 'the next chunk went to a new worker');
  configureDecodePool();
});

// ---------------------------------------------------------------------------
// Errors.

/** The error of `promise`, as class name, message and feature. */
async function failure(promise) {
  try {
    await promise;
  } catch (error) {
    return { constructor: error.constructor.name, name: error.name, message: error.message, feature: error.feature };
  }
  assert.fail('expected a failure');
}

test('a damaged chunk fails with the same error class and message on a worker as in this thread', async () => {
  const data = floats(16 * 1024, 4);
  const frame = new Uint8Array(zstdCompressSync(data));
  const damaged = frame.slice();
  damaged[damaged.length - 3] ^= 0x5a;
  // A Blosc frame that names snappy (codec 2): valid, but not decodable.
  const blosc = new Uint8Array(16 + 4 + 8);
  const view = new DataView(blosc.buffer);
  blosc.set([2, 1, 0x01 | (2 << 5), 4]);
  view.setUint32(4, 64, true);
  view.setUint32(8, 64, true);
  view.setUint32(12, blosc.length, true);
  view.setUint32(16, 20, true);
  view.setInt32(20, 4, true);
  const bloscCodecs = [{ id: 'blosc', configuration: {} }];
  // An HDF5 chunk: deflate then Fletcher-32, with a damaged checksum; and
  // one whose stream inflates past its chunk.
  const filters = [
    { id: FILTER.DEFLATE, name: 'deflate', optional: false, clientData: [6] },
    { id: FILTER.FLETCHER32, name: 'fletcher32', optional: false, clientData: [] },
  ];
  const deflated = new Uint8Array(deflateSync(data));
  const checked = new Uint8Array(deflated.length + 4);
  checked.set(deflated);
  const bomb = new Uint8Array(deflateSync(new Uint8Array(data.length * 4)));
  const hdf5Task = (input, label) => ({
    kind: 'hdf5',
    description: { filters: filters.slice(0, 1), mask: 0, chunkBytes: data.length, label },
    input,
    size: data.length,
    revive: reviveHdf5Error,
    inThread: () => unfilter(input, filters.slice(0, 1), 0, data.length, label),
  });
  const checkedTask = {
    kind: 'hdf5',
    description: { filters, mask: 0, chunkBytes: data.length, label: 'Chunk [0] of /x' },
    input: checked,
    size: data.length,
    revive: reviveHdf5Error,
    inThread: () => unfilter(checked, filters, 0, data.length, 'Chunk [0] of /x'),
  };
  const tasks = [
    zstdTask(damaged, data.length),
    zstdTask(frame, data.length + 1),
    { ...zstdTask(blosc, 64), description: { codecs: bloscCodecs, sizes: [64] }, inThread: () => decodeWithCodecs(blosc, bloscCodecs, [64]) },
    checkedTask,
    hdf5Task(bomb, 'Chunk [1] of /x'),
  ];
  inThreadOnly();
  const here = [];
  for (const task of tasks) here.push(await failure(decodeChunkBytes(task)));
  configureDecodePool({ createWorker: countingWorkers().createWorker, size: 2, minBytes: 0 });
  const there = [];
  for (const task of tasks) there.push(await failure(decodeChunkBytes({ ...task, inThread: () => assert.fail('decoded on a worker') })));
  assert.deepEqual(there, here);
  assert.deepEqual(here.map(error => error.constructor), [
    'ZarrFormatError', 'ZarrFormatError', 'ZarrUnsupportedError', 'Hdf5FormatError', 'Hdf5FormatError',
  ]);
  assert.match(here[3].message, /Fletcher-32/);
  assert.match(here[4].message, /more than the [\d,]+ bytes it declares/);
  configureDecodePool();
});

test('a chunk its worker cannot hand over for its size is refused as the file\'s layout, naming the size; memory that was short is not', async () => {
  // A decoded chunk larger than the engine moves between threads: the worker's answer is the engine's refusal of it.
  configureDecodePool({
    createWorker: () => {
      const heard = [];
      return {
        addEventListener: (type, listener) => { if (type === 'message') heard.push(listener); },
        postMessage: message => queueMicrotask(() => {
          const error = { ...toWire(new RangeError('The ArrayBuffer/ArrayBufferView size exceeds the supported range.')), code: ANSWER_NOT_MOVED };
          for (const listener of heard) listener({ data: { id: message.id, error } });
        }),
        terminate: () => {},
      };
    },
    size: 1,
    minBytes: 0,
  });
  const bytes = new Uint8Array(readFileSync(path.join(HERE, 'fixtures', 'hdf5', 'default-format.h5')));
  const hdf5 = await openHdf5(createByteReader(bytesByteSource(bytes, { name: 'default-format.h5' })), { load: ['fletcher32'] });
  const zarr = await openZarrFolder('v2/cases.zarr');
  for (const [array, name, format] of [[hdf5.get('fletcher32/le_i4'), 'Hdf5UnsupportedError', '10x-h5'], [zarr.get('codecs/zlib'), 'ZarrUnsupportedError', 'zarr']]) {
    const refused = await array.read().then(() => null, error => error);
    assert.deepEqual([refused?.name, refused?.feature, refused?.cause?.code], [name, 'chunk-size', ANSWER_NOT_MOVED]);
    assert.match(refused.message, / is stored in chunks of [\d,.]+ [kKMG]?B, more than this browser holds in one piece\.$/);
    // Said to the person with what to do: it is the file's layout, not a passing fault.
    assert.match(explainFormatError(refused, format).message, /uses something the browser cannot read: .* in one piece\. .*(save|write)/i);
  }
  hdf5.close?.();
  configureDecodePool();
  // The engine is asked again: only what it still refuses is refused for its size. (A length past every engine's
  // limit: Node ends a thread whose allocation is tried and refused.)
  const short = new RangeError('Array buffer allocation failed');
  assert.deepEqual([refusedForSize(short, 1024), refusedForSize(short, 2 ** 53), refusedForSize(new Error('damaged'), 2 ** 53)], [false, true, false]);
});

test('a chunk whose bytes cannot be copied for its worker fails at once, and the pool goes on', async () => {
  const data = floats(16 * 1024, 4);
  const frame = new Uint8Array(zstdCompressSync(data));
  // The engine without memory for the copy: of a large chunk alone, and of small ones sent together.
  const refusing = bytes => {
    const input = bytes.slice();
    Object.defineProperty(input, 'slice', { value: () => { throw new RangeError('Array buffer allocation failed'); } });
    return input;
  };
  const live = countingWorkers();
  configureDecodePool({ createWorker: live.createWorker, size: 1, minBytes: 0 });
  await assert.rejects(decodeChunkBytes({ ...zstdTask(frame, data.length), input: refusing(frame) }), { name: 'RangeError', message: 'Array buffer allocation failed' });
  assert.equal(decodePoolStats().running, 0, 'no worker is counted busy with it');
  assert.deepEqual(await decodeChunkBytes(zstdTask(frame, data.length)), data);
  // Its copy kept to measure decoders on is the pool's own wish: without memory for it the read goes on.
  configureDecodePool({ createWorker: live.createWorker, size: 1, minBytes: 0 });
  const once = frame.slice();
  let copies = 0;
  Object.defineProperty(once, 'slice', { value: () => { if (++copies > 1) throw new RangeError('Array buffer allocation failed'); return frame.slice(); } });
  assert.deepEqual(await decodeChunkBytes({ ...zstdTask(frame, data.length), family: 'zstd', input: once }), data);
  configureDecodePool();
});

// ---------------------------------------------------------------------------
// Cancellation and lifetime.

test('a cancelled decode stops waiting at once; a waiting one is never sent; the pool keeps working', async () => {
  // The worker's answers are held until released: the canceled read must
  // have stopped waiting before the worker has answered anything.
  const { counts, createWorker, answers } = countingWorkers({ holdAnswers: true });
  // One worker, one task at a time in it: the second task waits in the pool.
  configureDecodePool({ createWorker, size: 1, minBytes: 0 });
  const big = floats(4 * 1024 * 1024, 5);
  const bigFrame = new Uint8Array(zstdCompressSync(big, { params: { [constants.ZSTD_c_compressionLevel]: 1 } }));
  const small = floats(64 * 1024, 6);
  const smallFrame = new Uint8Array(zstdCompressSync(small));

  const running = new AbortController();
  const waiting = new AbortController();
  const first = decodeChunkBytes(zstdTask(bigFrame, big.length, { signal: running.signal }));
  const second = decodeChunkBytes(zstdTask(bigFrame, big.length));
  const third = decodeChunkBytes(zstdTask(bigFrame, big.length, { signal: waiting.signal }));
  // The chunks asked for in one turn are sent together, after it.
  assert.equal(decodePoolStats().queued, 3);
  await null;
  // Two tasks fit in a worker; the third waits.
  assert.equal(decodePoolStats().queued, 1);
  waiting.abort();
  await assert.rejects(third, { name: 'AbortError' });
  assert.equal(decodePoolStats().queued, 0);
  let firstSettled = false;
  first.then(() => { firstSettled = true; }, () => { firstSettled = true; });
  running.abort(new DOMException('Gone.', 'AbortError'));
  await settle();
  assert.ok(firstSettled, 'the cancelled read did not wait for the worker');
  await assert.rejects(first, error => error === running.signal.reason);
  let secondSettled = false;
  second.then(() => { secondSettled = true; }, () => { secondSettled = true; });
  await settle();
  assert.equal(secondSettled, false, 'no worker has answered yet: the read still running waits for it');
  answers.release();
  assert.deepEqual(await second, big);
  assert.equal(counts.tasks, 2, 'the cancelled waiting task was never sent');
  assert.deepEqual(await decodeChunkBytes(zstdTask(smallFrame, small.length)), small);
  // An already-aborted signal never starts.
  await assert.rejects(decodeChunkBytes(zstdTask(smallFrame, small.length, { signal: AbortSignal.abort() })), { name: 'AbortError' });
  assert.equal(counts.tasks, 3);
  configureDecodePool();
});

test('small chunks asked for together go to a worker as one message; one alone is decoded here', async () => {
  const { counts, createWorker } = countingWorkers();
  configureDecodePool({ createWorker, size: 2, minBytes: 4096 });
  const chunks = Array.from({ length: 40 }, (_, index) => floats(256, 100 + index));
  let here = 0;
  const task = data => {
    const frame = new Uint8Array(zstdCompressSync(data));
    return zstdTask(frame, data.length, { inThread: () => { here++; return zstdDecompress(frame, data.length); } });
  };
  // 40 chunks of 1 KiB: 40 KiB together, worth 10 messages of 4 KiB; sent
  // as at most four messages' worth each, they take three messages.
  const results = await Promise.all(chunks.map(data => decodeChunkBytes(task(data))));
  results.forEach((result, index) => assert.deepEqual(result, chunks[index]));
  assert.equal(here, 0, 'none was decoded in this thread');
  assert.equal(counts.tasks, 3);
  // One small chunk alone costs less here than a message.
  assert.deepEqual(await decodeChunkBytes(task(chunks[0])), chunks[0]);
  assert.equal(here, 1);
  assert.equal(counts.tasks, 3);
  configureDecodePool();
});

test('a damaged chunk among small ones fails alone with its own error', async () => {
  const { createWorker } = countingWorkers();
  configureDecodePool({ createWorker, size: 1, minBytes: 4096 });
  const good = Array.from({ length: 8 }, (_, index) => floats(256, 200 + index));
  const frames = good.map(data => new Uint8Array(zstdCompressSync(data)));
  const damaged = frames[3].slice();
  damaged[damaged.length - 6] ^= 0xff;
  const settled = await Promise.allSettled(frames.map((frame, index) =>
    decodeChunkBytes(zstdTask(index === 3 ? damaged : frame, good[index].length))));
  settled.forEach((outcome, index) => {
    if (index === 3) assert.equal(outcome.status, 'rejected');
    else assert.deepEqual(outcome.value, good[index]);
  });
  configureDecodePool();
});

test('background chunks wait behind every other; bytes given up are transferred once a worker answers', async () => {
  const { createWorker } = countingWorkers();
  // One worker, one message at a time in it after the first two.
  configureDecodePool({ createWorker, size: 1, minBytes: 0 });
  const data = floats(64 * 1024, 300);
  const frame = new Uint8Array(zstdCompressSync(data));
  const order = [];
  const decode = (label, extra) => decodeChunkBytes(zstdTask(frame, data.length, extra)).then(result => {
    order.push(label);
    return result;
  });
  // The worker takes the first two background chunks; a foreground chunk
  // asked for later goes before the background ones still waiting.
  const pass = backgroundRead();
  const all = [1, 2, 3, 4].map(n => decode(`b${n}`, { activity: pass }));
  await null;
  all.push(decode('f1', {}));
  await Promise.all(all);
  assert.deepEqual(order, ['b1', 'b2', 'f1', 'b3', 'b4']);

  // Owned bytes spanning their buffer go as they are to a worker that has answered.
  const owned = frame.slice();
  assert.deepEqual(await decodeChunkBytes(zstdTask(owned, data.length, { owned: true })), data);
  assert.equal(owned.byteLength, 0, 'transferred, not copied');
  // A view of a larger buffer is copied whatever the caller says.
  const padded = new Uint8Array(frame.length + 8);
  padded.set(frame, 4);
  assert.deepEqual(await decodeChunkBytes(zstdTask(padded.subarray(4, 4 + frame.length), data.length, { owned: true })), data);
  assert.equal(padded.byteLength, frame.length + 8);
  configureDecodePool();
});

test('a chunk\'s rate is its decoder\'s own time on its worker: never the wait behind the worker\'s other task, nor the answer held on its way back', async () => {
  // Every answer the workers post, as the pool receives it.
  const replies = [];
  const { createWorker: counting, answers } = countingWorkers({ holdAnswers: true });
  const createWorker = () => {
    const worker = counting();
    const listen = worker.addEventListener;
    return { ...worker, addEventListener: (type, listener) => listen(type, type === 'message' ? event => { replies.push(event.data); listener(event); } : listener) };
  };
  // One worker, two tasks in it at once; small chunks travel together. Decoders fixed: no measuring message.
  configureDecodePool({ createWorker, size: 1, minBytes: 32 * 1024, memory: null, decoders: { zstd: 'js' } });
  const large = floats(64 * 1024, 302);
  const small = floats(2048, 303);
  const largeFrame = new Uint8Array(zstdCompressSync(large));
  const smallFrame = new Uint8Array(zstdCompressSync(small));
  const decoded = [
    ...Array.from({ length: 4 }, () => decodeChunkBytes(zstdTask(largeFrame, large.length))),
    ...Array.from({ length: 24 }, () => decodeChunkBytes(zstdTask(smallFrame, small.length))),
  ];
  // The first answers wait on their way back: a rate timed from the hand-off would count the wait.
  await until(() => answers.held >= 2, 'the worker to answer its first two tasks');
  answers.release();
  for (const [i, result] of (await Promise.all(decoded)).entries()) assert.deepEqual(result, i < 4 ? large : small);
  // Each chunk's own time, as its worker measured it, in the order the pool noted them: the rate is theirs alone
  // (timed from the hand-off, the first two chunks would count the time their answers were held).
  const timed = replies.flatMap(reply => (reply.results ?? [reply]).map(item => ({ bytes: item.output.length, ms: item.ms, ready: item.ready })));
  assert.equal(timed.length, decoded.length);
  for (const { ms } of timed) assert.ok(ms > 0, `a chunk decoded in ${ms} ms of its worker`);
  // The worker's first chunk began before its decoder had decoded one, so its time holds the decoder's start: it says
  // no rate once a later chunk does. The second began after it, for a module read from disk is made in one task.
  assert.deepEqual(timed.map(({ ready }) => ready), timed.map((_, i) => i >= 1));
  const last = { bytes: 0, ms: 0 };
  for (const { bytes, ms } of timed.filter(({ ready }) => ready)) {
    const kept = Math.exp(-bytes / 2 ** 21);
    last.bytes = last.bytes * kept + bytes;
    last.ms = last.ms * kept + ms;
  }
  assert.equal(decodePoolStats().decodedBytesPerMs, last.bytes / last.ms);
  // A small chunk alone is decoded in this thread, in a time that holds the thread's other work: the workers' rate stands.
  const sent = replies.length;
  assert.deepEqual(await decodeChunkBytes(zstdTask(new Uint8Array(zstdCompressSync(small.subarray(0, 64))), 64)), small.slice(0, 64));
  assert.equal(replies.length, sent, 'decoded in this thread');
  assert.equal(decodePoolStats().decodedBytesPerMs, last.bytes / last.ms);
  configureDecodePool();
});

test('background chunks (a pass over the matrix) take every decode worker the pool may run', async () => {
  const { answers, createWorker } = countingWorkers({ holdAnswers: true });
  configureDecodePool({ createWorker, size: 3, minBytes: 0 });
  const data = floats(64 * 1024, 301);
  const frame = new Uint8Array(zstdCompressSync(data));
  const pass = backgroundRead();
  const background = Array.from({ length: 8 }, () => decodeChunkBytes(zstdTask(frame, data.length, { activity: pass })));
  // Every answer is held: the pool reaches its fullest and stays there.
  await until(() => decodePoolStats().running + decodePoolStats().queued === 8 && decodePoolStats().running >= 3, 'the chunks to be handed out');
  const busy = decodePoolStats();
  assert.equal(busy.workers, 3, 'every worker the pool may run is made for them');
  assert.ok(busy.running >= 3, `each worker decodes one (${busy.running} under way)`);
  assert.equal(busy.runningBackground, busy.running, 'every task under way is background work');
  assert.equal(busy.running + busy.queued, 8);
  answers.release();
  for (const result of await Promise.all(background)) assert.deepEqual(result, data);
  assert.deepEqual([decodePoolStats().running, decodePoolStats().runningBackground], [0, 0], 'none under way once answered');
  configureDecodePool();
});

test('this thread\'s time sending a chunk and taking its answer is counted to its read; a message of several reads\' chunks shares it by their bytes', async () => {
  // Each message this thread posts holds it at least `POST_MS` (a stand-in for copying and posting a chunk).
  const POST_MS = 3;
  const { createWorker: counting } = countingWorkers();
  const createWorker = () => {
    const worker = counting();
    return {
      ...worker,
      postMessage(message, transfer) {
        const until = performance.now() + POST_MS;
        while (performance.now() < until);
        worker.postMessage(message, transfer);
      },
    };
  };
  configureDecodePool({ createWorker, size: 1, minBytes: 16 * 1024, memory: null, decoders: { zstd: 'js' } });
  const large = floats(64 * 1024, 304);
  const small = floats(2048, 305);
  const largeFrame = new Uint8Array(zstdCompressSync(large));
  const smallFrame = new Uint8Array(zstdCompressSync(small));
  // A chunk worth a message of its own: its send is its read's alone.
  const alone = new ReadActivity({ label: 'a gene', kind: 'genes' });
  assert.deepEqual(await decodeChunkBytes(zstdTask(largeFrame, large.length, { activity: alone })), large);
  assert.ok(alone.threadMs >= POST_MS, `its read counted ${alone.threadMs} ms`);
  const aloneMs = alone.threadMs;
  // Small chunks of two reads travel as one message: one chunk of the first, three of the second, the same bytes each.
  const one = new ReadActivity({ label: 'a field', kind: 'field' });
  const three = new ReadActivity({ label: 'a gene', kind: 'genes' });
  const decoded = [one, three, three, three].map(activity => decodeChunkBytes(zstdTask(smallFrame, small.length, { activity })));
  for (const result of await Promise.all(decoded)) assert.deepEqual(result, small);
  assert.ok(one.threadMs >= POST_MS / 4, `a quarter of the message's time at least: ${one.threadMs} ms`);
  assert.ok(Math.abs(three.threadMs - 3 * one.threadMs) <= 1e-9 * three.threadMs, `three times the bytes, three times the time: ${three.threadMs} and ${one.threadMs} ms`);
  assert.equal(alone.threadMs, aloneMs, 'nothing of the other reads\' messages');
  configureDecodePool();
});

test('warming makes one worker before the first chunk, the others as chunks need them', async () => {
  const { counts, createWorker } = countingWorkers();
  configureDecodePool({ createWorker, size: 3, minBytes: 0, idleMs: 30 });
  warmDecodePool();
  warmDecodePool();
  assert.equal(counts.made, 1);
  assert.equal(decodePoolStats().workers, 1);
  await until(() => decodePoolStats().workers === 0, 'unused warm workers to be let go when idle');
  inThreadOnly();
  warmDecodePool();
  assert.equal(decodePoolStats().workers, 0);
  configureDecodePool();
});

test('idle workers are terminated, after a while or at once', async () => {
  const { counts, createWorker } = countingWorkers();
  configureDecodePool({ createWorker, size: 2, minBytes: 0, idleMs: 30 });
  const data = floats(32 * 1024, 7);
  const frame = new Uint8Array(zstdCompressSync(data));
  await Promise.all([decodeChunkBytes(zstdTask(frame, data.length)), decodeChunkBytes(zstdTask(frame, data.length))]);
  assert.equal(decodePoolStats().workers, 2);
  await until(() => decodePoolStats().workers === 0, 'idle workers to be let go');
  // Made again for the next chunk; released at once when asked.
  assert.deepEqual(await decodeChunkBytes(zstdTask(frame, data.length)), data);
  assert.equal(counts.made, 3);
  assert.equal(decodePoolStats().workers, 1);
  releaseIdleDecodeWorkers();
  assert.equal(decodePoolStats().workers, 0);
  configureDecodePool();
});

// ---------------------------------------------------------------------------
// Fast paths against references.

test('the shared match copy repeats every offset and length exactly, writing nothing past the match', () => {
  const next = random(8);
  for (let offset = 1; offset <= 40; offset++) {
    for (const length of [0, 1, 3, 4, 5, 7, 8, 9, 15, 16, 17, 31, 33, 63, 64, 100, 255, 256, 257, 700]) {
      for (const at of [offset, offset + 1, offset + 3, 64]) {
        const size = at + length + 16;
        const out = Uint8Array.from({ length: size }, () => Math.floor(next() * 256));
        const expected = out.slice();
        for (let k = 0; k < length; k++) expected[at + k] = expected[at - offset + k];
        copyMatch(out, new DataView(out.buffer), at, offset, length);
        assert.deepEqual(out, expected, `offset ${offset}, length ${length}, at ${at}`);
      }
    }
  }
});

test('byte unshuffle matches the reference for every element size, count and alignment', () => {
  const next = random(9);
  const reference = (input, size) => {
    const count = Math.floor(input.length / size);
    const out = input.slice();
    for (let b = 0; b < size; b++) for (let i = 0; i < count; i++) out[i * size + b] = input[b * count + i];
    return out;
  };
  for (const size of [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 16]) {
    for (const count of [0, 1, 3, 4, 5, 7, 8, 13, 64, 257]) {
      for (const tail of [0, 1, size > 1 ? size - 1 : 0]) {
        const input = Uint8Array.from({ length: count * size + tail }, () => Math.floor(next() * 256));
        const expected = reference(input, size);
        assert.deepEqual(byteUnshuffle(input, size), expected, `size ${size}, count ${count}, tail ${tail}`);
        for (const at of [0, 4, 1, 2]) {
          const dest = new Uint8Array(at + input.length + 3).fill(0xee);
          byteUnshuffleInto(input, dest, at, input.length, size);
          assert.deepEqual(dest.subarray(at, at + input.length), expected, `into at ${at}: size ${size}, count ${count}`);
          assert.ok(dest.subarray(0, at).every(byte => byte === 0xee) && dest.subarray(at + input.length).every(byte => byte === 0xee));
        }
      }
    }
  }
});

/**
 * An LZ4 block built from random literal runs and matches (offsets from 1 to
 * far back, lengths with and without extension bytes), with its output.
 */
function lz4Block(seed, size) {
  const next = random(seed);
  const out = [];
  const block = [];
  const lengthBytes = extra => {
    while (extra >= 255) {
      block.push(255);
      extra -= 255;
    }
    block.push(extra);
  };
  while (out.length < size) {
    // Every sequence but the last has a match, so the first needs a literal.
    const literals = Math.max(out.length === 0 ? 1 : 0,
      next() < 0.5 ? Math.floor(next() * 4) : next() < 0.8 ? Math.floor(next() * 20) : Math.floor(next() * 400));
    const matchLength = 4 + (next() < 0.6 ? Math.floor(next() * 12) : Math.floor(next() * 600));
    const token = (Math.min(literals, 15) << 4) | Math.min(matchLength - 4, 15);
    block.push(token);
    if (literals >= 15) lengthBytes(literals - 15);
    for (let i = 0; i < literals; i++) {
      const byte = Math.floor(next() * 256);
      block.push(byte);
      out.push(byte);
    }
    const reach = Math.min(out.length, 65535);
    const offset = next() < 0.3 ? 1 + Math.floor(next() * Math.min(reach, 9)) : 1 + Math.floor(next() * reach);
    block.push(offset & 0xff, offset >> 8);
    if (matchLength - 4 >= 15) lengthBytes(matchLength - 4 - 15);
    for (let i = 0; i < matchLength; i++) out.push(out[out.length - offset]);
  }
  // The final run: literals only, at least 12 (LZ4's end-of-block rule,
  // which its decoder enforces: the last match ends 12 or more bytes before
  // the end of the block).
  const last = 12 + Math.floor(next() * 24);
  block.push(Math.min(last, 15) << 4);
  if (last >= 15) lengthBytes(last - 15);
  for (let i = 0; i < last; i++) {
    const byte = Math.floor(next() * 256);
    block.push(byte);
    out.push(byte);
  }
  return { block: Uint8Array.from(block), expected: Uint8Array.from(out) };
}

test('LZ4 blocks decode exactly into any part of one output, beside blocks stored as they are', async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const { block, expected } = lz4Block(seed, 200 + seed * 97);
    for (const start of [0, 1, 3, 4, 7]) {
      // `start` bytes stored as they are, then the block, read from a view inside a larger buffer.
      const raw = Uint8Array.from({ length: start }, (_, i) => 0xa0 + i);
      const padded = new Uint8Array(20 + start + block.length + 40).fill(0x11);
      padded.set(raw, 20);
      padded.set(block, 20 + start);
      const input = padded.subarray(20, 20 + start + block.length);
      const output = await lz4DecodeBlocks(input, [
        { at: 0, stored: start, start: 0, size: start },
        { at: start, stored: block.length, start, size: expected.length },
      ], start + expected.length);
      assert.deepEqual(output.subarray(0, start), raw, `seed ${seed}, start ${start}`);
      assert.deepEqual(output.subarray(start), expected, `seed ${seed}, start ${start}`);
    }
    // A block that does not fill its bytes exactly is refused.
    await assert.rejects(lz4DecodeBlocks(block, [{ at: 0, stored: block.length, start: 0, size: expected.length + 1 }], expected.length + 1), { code: 'lz4-block-size' });
  }
});

test('Zstandard: short-period repeats, long matches and unknown sizes decode exactly', async () => {
  const next = random(10);
  const parts = [];
  for (let period = 1; period <= 17; period++) {
    const pattern = Uint8Array.from({ length: period }, () => Math.floor(next() * 256));
    parts.push(Uint8Array.from({ length: 300 + period * 50 }, (_, i) => pattern[i % period]));
    parts.push(Uint8Array.from({ length: 1 + Math.floor(next() * 30) }, () => Math.floor(next() * 256)));
  }
  const data = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  for (const level of [1, 3, 19]) {
    const frame = new Uint8Array(zstdCompressSync(data, { params: { [constants.ZSTD_c_compressionLevel]: level } }));
    assert.deepEqual(await zstdDecompress(frame, data.length), data);
    assert.deepEqual(await zstdDecompress(frame, null), data);
    const unsized = new Uint8Array(zstdCompressSync(data, { params: { [constants.ZSTD_c_contentSizeFlag]: 0, [constants.ZSTD_c_compressionLevel]: level } }));
    const twice = new Uint8Array([...unsized, ...unsized]);
    const both = await zstdDecompress(twice, null);
    assert.deepEqual(both.subarray(0, data.length), data);
    assert.deepEqual(both.subarray(data.length), data);
  }
});

test('engines are told apart by user agent, and each starts from its measured prior', () => {
  const agents = {
    gecko: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:153.0) Gecko/20100101 Firefox/153.0',
    blink: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36',
    webkit: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15',
  };
  for (const [engine, agent] of Object.entries(agents)) assert.equal(engineOf(agent), engine);
  // Every browser on iOS is WebKit; Node and an unknown agent are no engine.
  assert.equal(engineOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/120.0 Mobile/15E148'), 'webkit');
  assert.equal(engineOf('Node.js/26'), null);
  assert.equal(engineOf(undefined), null);
  // Firefox's measured winners; every prior names a decoder of its family.
  usePriorsOf('gecko');
  assert.deepEqual(['deflate', 'zstd', 'lz4', 'blosc'].map(priorDecoder), ['fflate', 'js', 'js', 'js']);
  for (const priors of Object.values(ENGINE_PRIORS)) {
    for (const [family, decoder] of Object.entries(priors)) assert.ok(['native', 'fflate', 'wasm', 'js'].includes(decoder), `${family}: ${decoder}`);
  }
  // Undecided, this thread decodes with the prior; a stream of no known size with the reference.
  forgetDecidedDecoders();
  assert.equal(decoderFor('zstd', 1 << 19), 'js');
  assert.equal(decoderFor('deflate', null), 'native');
  // Chromium: JavaScript for Zstandard and Blosc (cold WebAssembly loses a gene's read), WebAssembly for LZ4.
  usePriorsOf('blink');
  assert.deepEqual(['deflate', 'zstd', 'lz4', 'blosc'].map(priorDecoder), ['native', 'js', 'wasm', 'js']);
  usePriorsOf('webkit');
  assert.deepEqual(['deflate', 'zstd', 'lz4', 'blosc'].map(priorDecoder), ['native', 'wasm', 'wasm', 'wasm']);
  usePriorsOf(null);
});

test('a read never goes with an untested decoder; the probe measures on its own messages, phase by phase, the prior first, and keeps the faster', () => {
  forgetDecidedDecoders();
  usePriorsOf('gecko');
  const decisions = [];
  const width = 2;
  const probe = new DecoderProbe(() => width, { onDecided: (key, decoder) => decisions.push([key, decoder]) });
  const size = 40_000;
  const key = choiceKey('deflate', size);
  const perPhase = PHASE_MESSAGES_PER_WORKER * width;
  // A read's chunk: the prior (fflate on Gecko), never decoded twice to check it on the read's path.
  assert.deepEqual(probe.assign('deflate', size), { key, decoder: 'fflate', check: false, phase: null });
  // One measuring phase: its messages sent, then answered, `bytes` in `busy` ms of worker time in all.
  const run = (bytes, busy) => {
    const sent = [];
    for (let i = 0; i < perPhase; i++) sent.push(probe.explore([key]));
    assert.equal(probe.explore([key]), null, 'a phase sends its own messages only');
    assert.ok(sent.every(choice => choice.decoder === sent[0].decoder), 'a phase is one decoder');
    for (const choice of sent) probe.answered(choice.phase, bytes / perPhase, busy / perPhase);
    return sent[0];
  };
  // Warm-up phases, the prior first: they count in the rate (a short read pays them).
  const prior = run(100_000_000, 1000);
  assert.equal(prior.decoder, 'fflate');
  assert.equal(prior.check, true, 'the first measuring message of a decoder other than the reference is checked');
  const warm = run(300_000_000, 1000);
  assert.equal(warm.decoder, 'native');
  assert.equal(warm.check, false, 'the reference is never checked');
  // A read's message voids the phase under way: it runs again, from the start.
  const first = probe.explore([key]);
  assert.equal(first.decoder, 'fflate');
  probe.disturbed();
  probe.answered(first.phase, 1e12, 1);
  // Then counted phases in turn, the prior first: native at 300 MB/s, fflate at 100 MB/s.
  for (let round = 0; round < PROBE_PHASES; round++) {
    assert.equal(run(100_000_000, 1000).decoder, 'fflate');
    if (round < PROBE_PHASES - 1) assert.equal(decoderFor('deflate', size), 'fflate', 'the prior until every decoder has its phases');
    assert.equal(run(300_000_000, 1000).decoder, 'native');
  }
  assert.equal(decoderFor('deflate', size), 'native');
  assert.deepEqual(decisions, [[key, 'native']]);
  assert.equal(probe.explore([key]), null, 'nothing left to measure');
  assert.deepEqual(probe.assign('deflate', size), { key, decoder: 'native', check: false, phase: null });
  assert.deepEqual(probe.summary()[key], { decided: 'native', prior: 'fflate', MBps: { native: 300, fflate: 100 } });
  // A task's own choice wins over this thread's; it holds for a part of its chunk in another size class.
  assert.equal(decoderFor('deflate', size, { [key]: 'fflate' }), 'fflate');
  assert.equal(decoderFor('deflate', 3000, { [key]: 'fflate' }), 'fflate');
  // Another size class starts from the prior.
  assert.equal(probe.assign('deflate', 4_000_000).decoder, 'fflate');
  // A prior found wrong is dropped: the reference, decided at once (one decoder left).
  probe.drop(choiceKey('deflate', 4_000_000), 'fflate');
  assert.equal(probe.assign('deflate', 4_000_000).decoder, 'native');
  assert.equal(decoderFor('deflate', 4_000_000), 'native');
  assert.deepEqual(decisions.at(-1), [choiceKey('deflate', 4_000_000), 'native']);
  // A family with one decoder is not chosen for.
  assert.equal(probe.assign('bitshuffle', 1000), null);
  assert.equal(decoderFor('bitshuffle', 1000), null);
  // Decisions kept from an earlier visit are taken (not over this page's own), a decoder no longer listed is not:
  // Gecko's priors are the JavaScript decoders.
  forgetDecidedDecoders();
  assert.equal(adoptDecidedDecoders({ 'zstd:19': 'wasm', 'lz4:20': 'gone', 'nofamily:3': 'js' }), 1);
  assert.equal(decoderFor('zstd', 2 ** 19), 'wasm');
  assert.equal(decoderFor('lz4', 2 ** 20), 'js');
  forgetDecidedDecoders();
  usePriorsOf(null);
});

test('a decision kept from an earlier visit is a starting point: chunks go with it from the first, its key is measured again once, and the slowest decoder kept gives way to the faster measured', () => {
  forgetDecidedDecoders();
  usePriorsOf('webkit');
  const width = 2;
  const size = 1 << 19;
  const key = choiceKey('zstd', size);
  // The record of an earlier visit names the slower decoder (JavaScript, where WebAssembly is the prior and the faster).
  assert.equal(adoptDecidedDecoders({ [key]: 'js' }), 1);
  const decisions = [];
  const probe = new DecoderProbe(() => width, { onDecided: (name, decoder) => decisions.push([name, decoder]) });
  assert.deepEqual(probe.assign('zstd', size), { key, decoder: 'js', check: false, phase: null }, 'a read\'s chunk goes with the kept decision: nothing is tried on a read');
  assert.equal(decoderFor('zstd', size), 'js');
  assert.equal(probe.undecided(key), true, 'and the key is still to be measured in this visit');
  const perPhase = PHASE_MESSAGES_PER_WORKER * width;
  const run = (bytes, busy) => {
    const sent = [];
    for (let i = 0; i < perPhase; i++) sent.push(probe.explore([key]));
    for (const choice of sent) probe.answered(choice.phase, bytes / perPhase, busy / perPhase);
    return sent[0].decoder;
  };
  // Measured as any key is: both warm-ups, then counted phases in turn; WebAssembly four times as fast.
  assert.equal(run(100e6, 250), 'wasm');
  assert.equal(run(100e6, 1000), 'js');
  for (let round = 0; round < PROBE_PHASES; round++) {
    assert.equal(decoderFor('zstd', size), 'js', 'the kept decision until the key is measured');
    assert.equal(run(100e6, 250), 'wasm');
    assert.equal(run(100e6, 1000), 'js');
  }
  assert.equal(decoderFor('zstd', size), 'wasm');
  assert.deepEqual(decisions, [[key, 'wasm']], 'told once, to whoever keeps the record');
  assert.equal(probe.undecided(key), false);
  assert.equal(probe.explore([key]), null, 'measured once a visit: nothing left to measure');
  assert.deepEqual(probe.assign('zstd', size), { key, decoder: 'wasm', check: false, phase: null });
  forgetDecidedDecoders();
  usePriorsOf(null);
});

const ZLIB = [{ id: 'zlib', configuration: {} }];

function zlibTask(data) {
  const input = new Uint8Array(deflateSync(data));
  return {
    kind: 'zarr', description: { codecs: ZLIB, sizes: [data.length] }, input, size: data.length, family: 'deflate',
    revive: reviveZarrError, inThread: () => decodeWithCodecs(input, ZLIB, [data.length]),
  };
}

/** A worker factory that records every message the pool sends (`sent`), and what each worker answered first. */
function recordingWorkers() {
  const sent = [];
  let made = 0;
  const createWorker = () => {
    const worker = createNodeDecodeWorker();
    const index = made++;
    return {
      ...worker,
      postMessage(message, transfer) {
        sent.push({ worker: index, message });
        worker.postMessage(message, transfer);
      },
    };
  };
  return { sent, createWorker };
}

/** A key-value store in memory (as `indexedDbKeyValueStore` answers). */
function memoryStore() {
  const map = new Map();
  return {
    map,
    get: async key => map.get(key),
    put: async (key, value) => { map.set(key, structuredClone(value)); },
    delete: async key => { map.delete(key); },
    entries: async () => [...map].map(([key, value]) => ({ key, value })),
  };
}

test('a decoder fast only once warm loses to one fast cold when its warm-up costs more than it gains', () => {
  forgetDecidedDecoders();
  usePriorsOf('webkit');
  const width = 2;
  const probe = new DecoderProbe(() => width);
  const size = 1 << 19;
  const key = choiceKey('zstd', size);
  const perPhase = PHASE_MESSAGES_PER_WORKER * width;
  const run = (bytes, busy) => {
    const sent = [];
    for (let i = 0; i < perPhase; i++) sent.push(probe.explore([key]));
    for (const choice of sent) probe.answered(choice.phase, bytes / perPhase, busy / perPhase);
    return sent[0].decoder;
  };
  // WebAssembly (the prior here) cold: 100 MB in 4 s; JavaScript cold 100 MB in 1 s.
  assert.equal(run(100e6, 4000), 'wasm');
  assert.equal(run(100e6, 1000), 'js');
  // Warm, WebAssembly is faster per phase (100 MB in 0.5 s against 0.8 s), but not by its cold cost.
  for (let round = 0; round < PROBE_PHASES; round++) {
    assert.equal(run(100e6, 500), 'wasm');
    assert.equal(run(100e6, 800), 'js');
  }
  assert.equal(decoderFor('zstd', size), 'js');
  assert.deepEqual(probe.summary()[key].MBps, { wasm: 60, js: 115 });
  forgetDecidedDecoders();
  usePriorsOf(null);
});

test('the pool measures the DEFLATE decoders while idle, on copies of its chunks: a read is only ever sent the prior or the decision, and a later visit starts from the kept decision and measures it again once', async () => {
  usePriorsOf('gecko');
  const { sent, createWorker } = recordingWorkers();
  const memory = memoryStore();
  configureDecodePool({ createWorker, size: 2, minBytes: 1024, memory });
  const key = choiceKey('deflate', 64 * 1024);
  const chunks = Array.from({ length: 12 }, (_, index) => floats(16 * 1024, 300 + index));
  const results = await Promise.all(chunks.map(data => decodeChunkBytes(zlibTask(data))));
  results.forEach((result, index) => assert.deepEqual(result, chunks[index]));
  await until(() => decodePoolStats().decoders[key]?.decided != null, 'decided');
  const summary = decodePoolStats().decoders[key];
  assert.ok(['native', 'fflate'].includes(summary.decided), JSON.stringify(summary));
  assert.deepEqual(Object.keys(summary.MBps).sort(), ['fflate', 'native']);
  // Every chunk of the read went with the prior; the measuring messages carried both decoders.
  const reads = new Set(Array.from({ length: chunks.length }, (_, i) => i + 1));
  const readChoices = sent.filter(entry => reads.has(entry.message.id)).map(entry => entry.message.choices[key]);
  assert.equal(readChoices.length, chunks.length);
  assert.ok(readChoices.every(decoder => decoder === 'fflate'), JSON.stringify(readChoices));
  const measuring = sent.filter(entry => entry.message.id > chunks.length);
  assert.deepEqual([...new Set(measuring.map(entry => entry.message.choices[key]))].sort(), ['fflate', 'native']);
  // What the pool decided, this thread decodes with too, and it is kept.
  assert.equal(decoderFor('deflate', 64 * 1024), summary.decided);
  await until(() => memory.map.get(DECODER_MEMORY_KEY)?.decided?.[key] === summary.decided, 'kept');
  assert.equal(memory.map.get(DECODER_MEMORY_KEY).version, decoderMemoryVersion());
  // A later visit (a new pool, the same browser) whose record names the other decoder, as a
  // record gone wrong would: every chunk of its read goes with what is kept, from the first.
  const other = summary.decided === 'native' ? 'fflate' : 'native';
  await keepDecoderDecisions(memory, decoderMemoryVersion(), { [key]: other });
  const written = memory.map.get(DECODER_MEMORY_KEY);
  sent.length = 0;
  configureDecodePool({ createWorker, size: 2, minBytes: 1024, memory });
  warmDecodePool();
  await until(() => decodePoolStats().decoders[key]?.decided === other, 'recalled');
  const again = await Promise.all(chunks.map(data => decodeChunkBytes(zlibTask(data))));
  again.forEach((result, index) => assert.deepEqual(result, chunks[index]));
  const recalledReads = sent.filter(entry => entry.message.choices !== undefined);
  assert.equal(recalledReads.length, chunks.length);
  assert.ok(recalledReads.every(entry => entry.message.choices[key] === other), 'the read went with the kept decision');
  // Idle, the pool measures the key again, both decoders, once: the decision and the record are then this visit's.
  await until(() => memory.map.get(DECODER_MEMORY_KEY) !== written, 'measured again and kept');
  assert.equal(memory.map.get(DECODER_MEMORY_KEY).decided[key], decodePoolStats().decoders[key].decided, 'the record follows what this visit measured');
  assert.deepEqual(Object.keys(decodePoolStats().decoders[key].MBps).sort(), ['fflate', 'native']);
  const measuredAgain = sent.slice(chunks.length).filter(entry => entry.message.choices !== undefined);
  assert.deepEqual([...new Set(measuredAgain.map(entry => entry.message.choices[key]))].sort(), ['fflate', 'native']);
  const messages = sent.length;
  // Once a visit: past the idle time again, nothing more is measured.
  await new Promise(resolve => setTimeout(resolve, EXPLORE_AFTER_IDLE_MS));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(sent.length, messages, 'no further measuring message');
  assert.equal(decoderFor('deflate', 64 * 1024), decodePoolStats().decoders[key].decided);
  // Without a store (tests, a browser that keeps nothing) a new pool starts from the prior.
  configureDecodePool({ createWorker, size: 2, minBytes: 1024, memory: null });
  assert.equal(decoderFor('deflate', 64 * 1024), 'fflate', 'a new pool measures afresh');
  configureDecodePool();
  usePriorsOf(null);
});

test('decisions are kept under their version only: another module, decoder list, browser or core count measures again', async () => {
  const memory = memoryStore();
  const version = decoderMemoryVersion({ navigator: { userAgent: 'A', hardwareConcurrency: 8 } });
  assert.notEqual(version, decoderMemoryVersion({ navigator: { userAgent: 'B', hardwareConcurrency: 8 } }));
  assert.notEqual(version, decoderMemoryVersion({ navigator: { userAgent: 'A', hardwareConcurrency: 4 } }));
  assert.ok(JSON.parse(version).module.length > 0, 'the module digest is named');
  await keepDecoderDecisions(memory, version, { 'zstd:19': 'js' }, 1);
  await keepDecoderDecisions(memory, version, { 'lz4:20': 'wasm' }, 2);
  assert.deepEqual(await recallDecoderDecisions(memory, version), { 'zstd:19': 'js', 'lz4:20': 'wasm' }, 'merged');
  assert.deepEqual(await recallDecoderDecisions(memory, `${version}x`), {}, 'another version is not used');
  await keepDecoderDecisions(memory, `${version}x`, { 'zstd:19': 'wasm' }, 3);
  assert.deepEqual(memory.map.get(DECODER_MEMORY_KEY), { version: `${version}x`, decided: { 'zstd:19': 'wasm' }, at: 3 }, 'replaced');
  // A damaged record, a store that fails, no store: nothing recalled, nothing thrown.
  memory.map.set(DECODER_MEMORY_KEY, 'damaged');
  assert.deepEqual(await recallDecoderDecisions(memory, version), {});
  const failing = { get: async () => { throw new Error('refused'); }, put: async () => { throw new Error('refused'); }, delete: async () => { throw new Error('refused'); } };
  assert.deepEqual(await recallDecoderDecisions(failing, version), {});
  await keepDecoderDecisions(failing, version, { 'zstd:19': 'js' });
  assert.deepEqual(await recallDecoderDecisions(null, version), {});
  // Forgotten (the Stored dialog's Remove all).
  await keepDecoderDecisions(memory, version, { 'zstd:19': 'js' });
  assert.equal(await forgetDecoderDecisions(memory), true);
  assert.equal(memory.map.has(DECODER_MEMORY_KEY), false);
  assert.equal(await forgetDecoderDecisions(memory), false);
  assert.equal(await forgetDecoderDecisions(failing), false);
});

test('a decoder its worker reports wrong is dropped for the size class, the reference kept', async () => {
  usePriorsOf('blink');
  const sent = new Map();
  const createWorker = () => {
    const worker = createNodeDecodeWorker();
    return {
      ...worker,
      postMessage(message, transfer) {
        sent.set(message.id, message.choices ?? {});
        worker.postMessage(message, transfer);
      },
      addEventListener(type, listener) {
        if (type !== 'message') return worker.addEventListener(type, listener);
        // As a worker reports a decoder that gave other bytes than the reference.
        return worker.addEventListener(type, event => {
          const wrong = Object.entries(sent.get(event.data?.id) ?? {}).filter(([, decoder]) => decoder === 'fflate').map(([key]) => key);
          listener(wrong.length > 0 ? { data: { ...event.data, dropped: wrong } } : event);
        });
      },
    };
  };
  configureDecodePool({ createWorker, size: 2, minBytes: 1024, memory: null });
  const chunks = Array.from({ length: 16 }, (_, index) => floats(16 * 1024, 400 + index));
  const results = await Promise.all(chunks.map(data => decodeChunkBytes(zlibTask(data))));
  results.forEach((result, index) => assert.deepEqual(result, chunks[index]));
  await until(() => decodePoolStats().decoders[choiceKey('deflate', 64 * 1024)]?.decided != null, 'decided');
  const summary = decodePoolStats().decoders[choiceKey('deflate', 64 * 1024)];
  assert.equal(summary.decided, 'native', JSON.stringify(summary));
  assert.ok(!('fflate' in summary.MBps), JSON.stringify(summary));
  configureDecodePool();
  usePriorsOf(null);
});
