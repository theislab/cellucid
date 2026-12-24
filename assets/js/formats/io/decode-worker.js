/**
 * A decode worker: decodes the chunks `decode-pool.js` sends it.
 *
 * A message is `{id, kind, description, input}`; the reply is `{id, output,
 * ms, ready}` (the decoded bytes, transferred) or `{id, error}` (the error as
 * data). A message of small chunks is `{id, items: [{kind, description, start,
 * end}], input}`, each item's bytes `input[start, end)`; the reply is `{id,
 * results}`, one `{output, ms, ready}` or `{error}` per item, every output
 * transferred. `ms` is the time this worker spent decoding the chunk: from its
 * decode's start to its end, a span shared with other chunks decoding at once
 * divided among them (`DecodeTimes`), never the wait before it began. `ready`
 * says its decoders had decoded a chunk here before it began: `ms` is then of
 * decoding alone, and otherwise of loading and compiling them too
 * (`decode-pool.js` `noteDecoded`: how fast one chunk decodes here).
 *
 * - `'zarr'`: `description` is `{codecs, sizes}`, the bytes-to-bytes codecs
 *   of a Zarr chunk in decode order and the size each must produce
 *   (`codecs/pipeline.js`). The decoders of a codec list are rebuilt once
 *   and kept for the next chunk with the same list.
 * - `'hdf5'`: `description` is `{filters, mask, chunkBytes, label}`, the
 *   dataset's filter pipeline, the chunk's filter mask, its decoded size and
 *   what it is for messages (`hdf5/filters.js`).
 *
 * A message may name decoders (`choices`, by key: `decoder-choice.js`) for
 * a family with several. With `check`, its first chunk is also
 * decoded with each family's reference decoder and the bytes compared; a
 * named decoder that gives other bytes, or throws where the reference
 * decodes, is reported (`dropped`, its keys) and the reference's bytes are
 * used.
 *
 * Work on decoded values (`runOnDecodeWorker`) is `{id, kind: 'run', module,
 * name, args, context}`: the reply is `{id, output}`, `output` the value the
 * module's function returned, every typed array in it transferred. A context
 * comes before the first task that names it, as `{context, data}`, and is
 * kept until `{release}` names it.
 *
 * @module formats/io/decode-worker
 */

// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../../workers/worker-script.js';
import { postAnswer } from '../../workers/worker-answer.js';
import { decodeWithCodecs } from '../zarr/codecs/pipeline.js';
import { unfilter } from '../hdf5/filters.js';
import { toWire } from '../../utils/error-wire.js';
import { DECODERS, familyOfKey } from './decoder-choice.js';
import { ContractError } from '../../utils/errors.js';
import { ANSWER_NOT_MOVED } from '../../utils/large-arrays.js';

/** @param {{kind: string, description: Object, input: Uint8Array}} task */
function decode({ kind, description, input }, choices) {
  if (kind === 'zarr') return decodeWithCodecs(input, description.codecs, description.sizes, choices);
  if (kind === 'hdf5') return unfilter(input, description.filters, description.mask, description.chunkBytes, description.label, choices);
  throw new ContractError('decode-worker-kind', `A decode worker cannot decode '${kind}' chunks.`);
}

/** `choices` with every key's family reference decoder in its place, or null when they are those already. */
function referenceOf(choices) {
  if (choices === null || choices === undefined) return null;
  let differs = false;
  const reference = {};
  for (const [key, decoder] of Object.entries(choices)) {
    reference[key] = DECODERS[familyOfKey(key)]?.[0] ?? decoder;
    differs ||= reference[key] !== decoder;
  }
  return differs ? reference : null;
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Decode one task with the decoders `choices` names: a decoder that throws
 * where the reference decodes, or (with `check`) gives other bytes, has its
 * keys added to `dropped`, and the reference's bytes are returned.
 */
async function decodeChosen(task, choices, check, dropped) {
  const reference = referenceOf(choices);
  if (reference === null) return decode(task, choices);
  let output;
  try {
    output = await decode(task, choices);
  } catch (error) {
    // The reference's own error, when it fails too, is the chunk's.
    const referenceBytes = await decode(task, reference);
    for (const key of Object.keys(choices)) if (choices[key] !== reference[key]) dropped.add(key);
    return referenceBytes;
  }
  if (!check) return output;
  const expected = await decode(task, reference);
  if (sameBytes(output, expected)) return output;
  for (const key of Object.keys(choices)) if (choices[key] !== reference[key]) dropped.add(key);
  return expected;
}

/**
 * This worker's time, given to the chunks decoding in it: each span between
 * one decode starting or ending and the next is shared equally among the
 * decodes under way in it (a decoder that awaits, the platform's stream,
 * lets another begin), so their times add up to the time it was decoding.
 */
class DecodeTimes {
  constructor() {
    /** @type {Set<{ms: number}>} */
    this.running = new Set();
    this.since = 0;
  }

  /** Give the span since the last start or end to the decodes under way. */
  _share() {
    const now = performance.now();
    const each = this.running.size === 0 ? 0 : (now - this.since) / this.running.size;
    for (const own of this.running) own.ms += each;
    this.since = now;
  }

  /** Decode with `work`, answering its value and this worker's time for it (its share up to its end). */
  async timed(work) {
    const own = { ms: 0 };
    this._share();
    this.running.add(own);
    let value;
    try {
      value = await work();
    } finally {
      this._share();
      this.running.delete(own);
    }
    return { value, ms: own.ms };
  }
}

/** This thread, as a failure it raises names it on the page (`utils/error-wire.js`). */
const DECODE_THREAD = 'a decode worker';

const times = new DecodeTimes();

/** The decoders that have decoded a chunk here to its end, as `decodersOf` names them. */
const readyDecoders = new Set();

/** The decoders `task` takes, by name: its codecs or filters, and those chosen for them. */
function decodersOf({ kind, description }, choices) {
  return JSON.stringify([kind, (kind === 'zarr' ? description.codecs : description.filters).map(({ id }) => id), choices]);
}

/** `task` decoded (`decodeChosen`), as its reply says it: a chunk checked against the reference is decoded twice, and says no time of decoding alone. */
async function decodeTimed(task, choices, check, dropped) {
  const decoders = decodersOf(task, choices);
  const ready = !check && readyDecoders.has(decoders);
  const { value: output, ms } = await times.timed(() => decodeChosen(task, choices, check, dropped));
  readyDecoders.add(decoders);
  return { output, ms, ready };
}

/** Contexts of work tasks, by key. */
const contexts = new Map();

/** The buffers of every typed array in `value` that spans its buffer: what goes back transferred. */
function transferablesOf(value, found = new Set()) {
  if (ArrayBuffer.isView(value)) {
    if (value.byteOffset === 0 && value.byteLength === value.buffer.byteLength) found.add(value.buffer);
  } else if (Array.isArray(value)) {
    for (const item of value) transferablesOf(item, found);
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) transferablesOf(item, found);
  }
  return found;
}

async function run({ module, name, args, context }) {
  // The context as the task arrived: a release behind it may come while the module loads.
  const data = context === null ? undefined : contexts.get(context);
  const exported = (await import(module))[name];
  if (typeof exported !== 'function') throw new ContractError('decode-worker-export', `${module} exports no function '${name}'.`);
  return exported(args, data);
}

self.addEventListener('message', async event => {
  const task = event.data;
  if (task.context !== undefined && task.data !== undefined && task.id === undefined) {
    contexts.set(task.context, task.data);
    return;
  }
  if (task.release !== undefined) {
    contexts.delete(task.release);
    return;
  }
  if (task.kind === 'run') {
    try {
      const output = await run(task);
      self.postMessage({ id: task.id, output }, [...transferablesOf(output)]);
    } catch (error) {
      self.postMessage({ id: task.id, error: toWire(error, { thread: DECODE_THREAD, request: task.kind ?? 'decode' }) });
    }
    return;
  }
  const choices = task.choices ?? null;
  const dropped = new Set();
  if (Array.isArray(task.items)) {
    const transfer = [];
    const results = await Promise.all(task.items.map(async (item, index) => {
      try {
        const { output, ms, ready } = await decodeTimed({ ...item, input: task.input.subarray(item.start, item.end) }, choices, task.check === true && index === 0, dropped);
        // A view of the shared input cannot go back alone: it is copied out.
        const own = output.buffer === task.input.buffer ? output.slice() : output;
        transfer.push(own.buffer);
        return { output: own, ms, ready };
      } catch (error) {
        return { error: toWire(error, { thread: DECODE_THREAD, request: 'decode' }) };
      }
    }));
    postAnswer(
      (message, moved = []) => self.postMessage(message, moved), { id: task.id, results, dropped: [...dropped] }, transfer,
      refusal => ({ id: task.id, error: toWire(refusal, { thread: DECODE_THREAD, request: 'decode' }) })
    );
    return;
  }
  try {
    const { output, ms, ready } = await decodeTimed(task, choices, task.check === true, dropped);
    // A view of a buffer this worker owns (it was made here, or is the input
    // the reader transferred): the whole buffer goes back with it. One larger
    // than the engine moves between threads is said as such (`refusedForSize`).
    postAnswer(
      (message, moved = []) => self.postMessage(message, moved), { id: task.id, output, ms, ready, dropped: [...dropped] }, [output.buffer],
      refusal => ({ id: task.id, error: { ...toWire(refusal, { thread: DECODE_THREAD, request: task.kind ?? 'decode' }), code: ANSWER_NOT_MOVED } })
    );
  } catch (error) {
    self.postMessage({ id: task.id, error: toWire(error, { thread: DECODE_THREAD, request: task.kind ?? 'decode' }) });
  }
});
