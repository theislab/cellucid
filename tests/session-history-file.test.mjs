/**
 * Session format 4 (`assets/js/app/session/history-file.js`): a history in
 * one file, in the history model's shape (`app/session/README.md`, "The file").
 *
 * - The golden history (every kind of record the model has) round-trips
 *   exactly through the writer and the reader, whole and in two stages.
 * - The active head's values are eager; every other value, the journal, the
 *   conversations, their figures' pictures and the arrays only steps'
 *   parameters name are lazy, and such a step's parameters come joined with
 *   the rest.
 * - A figure's picture belongs to a conversation the file holds, to one of
 *   its figures, once, and is an image of its type; else the file is refused,
 *   as Python and R refuse it.
 * - JSON chunks are cut into bounded pieces; a chunk is gzip'd only where
 *   that pays; a sub-value values share is stored once (parts).
 * - Damaged, forged, bombed, truncated and foreign files are refused before
 *   anything is applied; a file of a newer Cellucid says so, naming what it
 *   does not know.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { goldenSession } from '../scripts/generate-history-golden.mjs';
import { computedOf,
  CHUNK_TEXT_CHARS, assembleHistory, assertHistoryManifest, openHistoryFile, readHistoryFile, readHistoryFileManifest,
  writeHistoryFile,
} from '../assets/js/app/session/history-file.js';
import { foreignActions } from '../assets/js/app/session/app-stamp.js';
import { MAX_VALUE_TEXT, PART_MIN_CHARS, joinValue, partJoiner, splitValue } from '../assets/js/app/history/value-parts.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { readBundle } from '../assets/js/app/session/bundle/reader.js';
import { writeBundle } from '../assets/js/app/session/bundle/writer.js';
import {
  NOT_A_SESSION_FILE_MESSAGE, SESSION_BUNDLE_MAGIC_BYTES, SESSION_FORMAT_VERSION, otherSessionFormatMessage,
} from '../assets/js/app/session/bundle/format.js';
import { gzipCompress } from '../assets/js/app/session/codecs/gzip.js';

async function golden() {
  const session = await goldenSession();
  const write = (overrides = {}) => writeHistoryFile({
    header: session.header, app: session.app, actions: session.actions, scope: session.scope,
    history: { activeTracker: session.activeTracker, trackers: session.trackers }, stale: session.stale, valueOf: hash => session.values.get(hash),
    figures: session.figures,
    ...overrides,
  });
  return { ...session, write };
}

async function chunksOf(blob) {
  const { manifest, chunkStream } = await readBundle(blob, { signal: null, onProgress: null });
  const chunks = [];
  for await (const chunk of chunkStream) chunks.push(chunk);
  return { manifest, chunks };
}

function reframe(manifest, chunks) {
  return writeBundle({ manifest, chunks: chunks.map(chunk => chunk.bytes ?? chunk) });
}

async function refusal(blob) {
  try {
    await readHistoryFile(blob);
  } catch (error) {
    return error;
  }
  throw new Error('A damaged session file was read.');
}

/** A chunk's payload, replaced (gzip'd, the manifest's sizes made to match). */
async function replaceChunk(manifest, chunks, id, payload) {
  const index = manifest.chunks.findIndex(chunk => chunk.id === id);
  const stored = await gzipCompress(payload, { signal: null });
  const changed = structuredClone(manifest);
  changed.chunks[index] = { ...changed.chunks[index], codec: 'gzip', storedBytes: stored.byteLength, uncompressedBytes: payload.byteLength };
  return reframe(changed, chunks.map((chunk, i) => (i === index ? stored : chunk.bytes)));
}

test('the golden history round-trips exactly: every tracker, step, journal entry, conversation, figure and value', async () => {
  const session = await golden();
  const read = await readHistoryFile(await session.write());
  assert.deepEqual(read.history.trackers, session.trackers);
  assert.ok(session.figures.length > 0, 'the golden carries a figure\'s picture');
  assert.deepEqual(read.figures, session.figures);
  assert.equal(read.history.activeTracker, session.activeTracker);
  for (const [hash, value] of read.values) {
    assert.equal(await hashValue(value), hash);
    assert.equal(await hashValue(session.values.get(hash)), hash);
  }
  const { app, actions, scope, createdAt } = read.manifest;
  assert.deepEqual({ app, actions, scope, createdAt }, { app: session.app, actions: session.actions, scope: session.scope, createdAt: session.header.createdAt });
});

test('the active head is eager; the rest, the journal, the conversations and their pictures are lazy, in the order of their kinds', async () => {
  const session = await golden();
  const blob = await session.write();
  const { manifest } = await chunksOf(blob);
  const order = [...new Set(manifest.chunks.map(chunk => `${chunk.priority}:${chunk.kind}`))];
  assert.deepEqual(order, [
    'eager:steps', 'eager:parts', 'eager:array', 'eager:values', 'lazy:parts', 'lazy:array', 'lazy:values', 'lazy:journal', 'lazy:chat', 'lazy:figure',
  ]);
  assert.deepEqual(manifest.chunks.filter(chunk => chunk.kind === 'figure').map(({ id, tracker, conversation, figure, mimeType }) => ({ id, tracker, conversation, figure, mimeType })),
    [{ id: 'figure/0/0/f1', tracker: session.activeTracker, conversation: 'conv-1', figure: 'f1', mimeType: 'image/jpeg' }]);
  const file = await openHistoryFile(blob, { signal: null, onProgress: null });
  const eager = await file.readEager();
  assert.ok(eager.history.trackers.every(tracker => tracker.journal.length === 0 && tracker.chats.length === 0));
  const rest = await file.readRest();
  assert.deepEqual(rest.journals.map(entry => entry.tracker), session.trackers.filter(tracker => tracker.journal.length > 0).map(tracker => tracker.id));
  assert.deepEqual(assembleHistory(eager, rest).history.trackers, session.trackers);
  assert.deepEqual(rest.figures, session.figures);
});

test('a figure\'s picture is of a conversation the file holds, of one of its figures, once, and an image of its type', async () => {
  const session = await golden();
  const [picture] = session.figures;
  // The writer takes only what the reader accepts.
  const writes = [
    [{ ...picture, conversation: 'conv-9' }, /of a conversation the file does not hold/],
    [{ ...picture, figure: 'f2' }, /is of figure f2, which its conversation does not keep/],
    [{ ...picture, mimeType: 'image/png' }, /is of type image\/png; a file carries image\/jpeg/],
    [{ ...picture, bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47) }, /is not an image of type image\/jpeg/],
  ];
  for (const [figure, pattern] of writes) await assert.rejects(session.write({ figures: [figure] }), pattern, String(pattern));
  await assert.rejects(session.write({ figures: [picture, picture] }), /is given twice/);
  // Without its conversations a file carries no picture of them.
  const without = session.trackers.map(tracker => ({ ...tracker, chats: [] }));
  await assert.rejects(session.write({ history: { activeTracker: session.activeTracker, trackers: without } }), /a conversation the file does not hold/);

  // The reader refuses a file that breaks any of it, before or once its conversation is read.
  const { manifest, chunks } = await chunksOf(await session.write());
  const at = manifest.chunks.findIndex(chunk => chunk.kind === 'figure');
  const cases = [
    [m => { m.chunks[at].conversation = 'conv-9'; }, /is a figure of a conversation it does not hold/],
    [m => { m.chunks[at].tracker = m.trackers[1].id; }, /is a figure of a conversation it does not hold/],
    [m => { m.chunks[at].figure = 'figure-1'; }, /figure must be a figure id/],
    [m => { m.chunks[at].mimeType = 'image/png'; }, /mimeType must be one of image\/jpeg/],
    [m => { m.chunks[at].priority = 'eager'; }, /out of order|is read last/],
    [m => { m.chunks[at].figure = 'f2'; }, /is of figure f2, which its conversation does not keep/],
    [(m, list) => { m.chunks.push({ ...m.chunks[at], id: 'figure/0/0/again' }); list.push(list[at]); }, /holds the picture of figure f1 of a conversation twice/],
  ];
  for (const [mutate, pattern] of cases) {
    const changed = structuredClone(manifest);
    const list = [...chunks];
    mutate(changed, list);
    assert.match((await refusal(reframe(changed, list))).message, pattern, String(mutate));
  }
  const notAnImage = structuredClone(manifest);
  notAnImage.chunks[at] = { ...notAnImage.chunks[at], codec: 'none', storedBytes: 16, uncompressedBytes: 16 };
  assert.match((await refusal(reframe(notAnImage, chunks.map((chunk, i) => (i === at ? new Uint8Array(16) : chunk.bytes))))).message,
    /its chunk "figure\/0\/0\/f1" is not an image of type image\/jpeg/);
});

test('a step whose parameters name an array only the lazy chunks hold comes joined with the rest', async () => {
  const session = await golden();
  // A brush whose cells no value shows at the head: its parameters' array is lazy.
  const tracker = structuredClone(session.trackers[0]);
  const cells = Uint32Array.from({ length: 5000 }, (_, i) => i * 3);
  const step = tracker.steps.find(candidate => candidate.kind === 'action' && candidate.id !== tracker.headId);
  step.params = { ...step.params, extra: cells };
  const trackers = [tracker, ...session.trackers.slice(1)];
  const blob = await session.write({ history: { activeTracker: session.activeTracker, trackers } });
  const file = await openHistoryFile(blob, { signal: null, onProgress: null });
  const eager = await file.readEager();
  const late = eager.history.trackers[0].steps.find(candidate => candidate.id === step.id);
  assert.ok(Object.hasOwn(late.params.extra, '$array'), 'still a skeleton before the rest is read');
  const rest = await file.readRest();
  const joined = rest.params.find(entry => entry.step === step.id);
  assert.deepEqual(joined.params.extra, cells);
  assert.deepEqual(assembleHistory(eager, rest).history.trackers[0], tracker);
});

test('JSON chunks are cut into bounded pieces and read back as one', async () => {
  const session = await golden();
  // Steps long enough to pass one piece: a tracker of many steps, each with a long label.
  const tracker = structuredClone(session.trackers[0]);
  const long = 'x'.repeat(4096);
  for (const step of tracker.steps) step.label = `${step.label} ${long}`;
  const pieces = Math.ceil((tracker.steps.length * long.length) / CHUNK_TEXT_CHARS);
  assert.ok(pieces >= 1);
  const blob = await session.write({ history: { activeTracker: session.activeTracker, trackers: [tracker, ...session.trackers.slice(1)] } });
  const read = await readHistoryFile(blob);
  assert.deepEqual(read.history.trackers[0], tracker);
  // The writer's cut, forced small: a steps list across chunks, as a reader must take it.
  const { manifest, chunks } = await chunksOf(blob);
  const id = manifest.trackers[0].steps[0];
  const index = manifest.chunks.findIndex(chunk => chunk.id === id);
  const all = JSON.parse(new TextDecoder().decode(await (await import('../assets/js/app/session/codecs/gzip.js')).gzipDecompress(chunks[index].bytes, { maxOutputBytes: manifest.chunks[index].uncompressedBytes, signal: null })));
  const halves = [all.slice(0, 5), all.slice(5)].map(list => new TextEncoder().encode(JSON.stringify(list)));
  const split = structuredClone(manifest);
  const metas = halves.map((payload, k) => ({ ...manifest.chunks[index], id: `${id}-${k}`, codec: 'none', storedBytes: payload.byteLength, uncompressedBytes: payload.byteLength }));
  split.chunks.splice(index, 1, ...metas);
  split.trackers[0].steps = metas.map(meta => meta.id);
  const list = chunks.map(chunk => chunk.bytes);
  list.splice(index, 1, ...halves);
  assert.deepEqual((await readHistoryFile(reframe(split, list))).history.trackers[0], tracker);
  // Named in another order than the file holds them: refused, never read as another list.
  const swapped = structuredClone(split);
  swapped.trackers[0].steps.reverse();
  assert.match((await refusal(reframe(swapped, list))).message, /names its steps chunks in another order than the file holds them/);
});

test('a chunk is gzip\'d only where that saves a sixteenth; stored as it is it reads the same', async () => {
  const session = await golden();
  const { manifest } = await chunksOf(await session.write());
  for (const chunk of manifest.chunks) {
    if (chunk.codec === 'none') assert.equal(chunk.storedBytes, chunk.uncompressedBytes);
    else assert.ok(chunk.storedBytes * 16 <= chunk.uncompressedBytes * 15, `${chunk.id} gzip'd for too little`);
  }
  assert.ok(manifest.chunks.some(chunk => chunk.codec === 'none'));
  assert.ok(manifest.chunks.some(chunk => chunk.codec === 'gzip'));
});

test('a sub-value values share is a part stored once; a part that names itself or expands past a page is refused', async () => {
  const genes = Array.from({ length: 300 }, (_, i) => `GENE${i}`);
  const arrays = new Map();
  const parts = new Map();
  const a = await splitValue({ result: { genes, run: 1 } }, arrays, parts);
  const b = await splitValue({ result: { genes, run: 2 } }, arrays, parts);
  assert.equal(parts.size, 1);
  assert.ok(JSON.stringify(parts.values().next().value).length >= PART_MIN_CHARS);
  const joiner = partJoiner({ skeletonOf: name => parts.get(name), arrayOf: digest => arrays.get(digest) });
  const joinedA = joiner.join(a);
  assert.equal(joinedA.result.genes, joiner.join(b).result.genes, 'one value joined once, shared');
  assert.equal(await hashValue(joinedA), await hashValue({ result: { genes, run: 1 } }));
  // A part naming itself through another.
  const p = 'a'.repeat(64);
  const q = 'b'.repeat(64);
  const cyclic = new Map([[p, [{ $part: q }]], [q, [{ $part: p }]]]);
  const loop = partJoiner({ skeletonOf: name => cyclic.get(name), arrayOf: () => null });
  assert.throws(() => loop.join({ $part: p }), /part inside itself/);
  // Parts that double each level: 2^40 copies of a short list, refused before anything is expanded.
  const bomb = new Map();
  const names = Array.from({ length: 41 }, (_, i) => i.toString(16).padStart(64, '0'));
  bomb.set(names[0], ['x'.repeat(100)]);
  for (let i = 1; i < names.length; i++) bomb.set(names[i], [{ $part: names[i - 1] }, { $part: names[i - 1] }]);
  const bombed = partJoiner({ skeletonOf: name => bomb.get(name), arrayOf: () => null });
  assert.throws(() => bombed.join({ $part: names[40] }), new RegExp(`more than a page can hold \\(${MAX_VALUE_TEXT}\\)`));
  await assert.rejects(splitValue({ $part: p }, new Map(), new Map()), /reserved key .*"\$part"/);
  // A malformed part is said as malformed, before anything is looked for.
  assert.throws(() => partJoiner({ skeletonOf: () => { throw new Error('looked for'); }, arrayOf: () => null }).join({ a: { $part: 'x' } }), /names a part wrongly/);
  assert.throws(() => joinValue({ $part: p }, () => null), /names a part where none may be/);
});

test('a part is named by the SHA-256 of its text with the names of the parts inside it; any own key round-trips', async () => {
  const { createHash } = await import('node:crypto');
  const inner = Array.from({ length: 200 }, (_, i) => `G${i}`);
  // A part inside a part, the same sub-value twice, an array, and keys a plain assignment would mishandle.
  const value = JSON.parse(`{"outer": ${JSON.stringify({ inner, again: inner, note: 'x'.repeat(600) })}, "__proto__": {"kept": true}, "constructor": 1}`);
  value.outer.cells = Uint32Array.of(1, 5, 9);
  const arrays = new Map();
  const parts = new Map();
  const skeleton = await splitValue(value, arrays, parts);
  assert.equal(parts.size, 2, 'the shared inner list once, and the outer object');
  const textOf = node => JSON.stringify(node);
  for (const [name, part] of parts) assert.equal(name, createHash('sha256').update(textOf(part)).digest('hex'));
  const joined = partJoiner({ skeletonOf: name => parts.get(name), arrayOf: digest => arrays.get(digest) }).join(skeleton);
  assert.equal(Object.getPrototypeOf(joined), Object.prototype);
  assert.ok(Object.hasOwn(joined, '__proto__') && Object.hasOwn(joined, 'constructor'));
  assert.equal(await hashValue(joined), await hashValue(value));
});

test('a part nothing refers to, a value no step refers to and a step whose value is missing are refused', async () => {
  const session = await golden();
  const { manifest, chunks } = await chunksOf(await session.write());
  const lazyParts = manifest.chunks.find(chunk => chunk.kind === 'parts' && chunk.priority === 'lazy');
  const index = manifest.chunks.indexOf(lazyParts);
  const { gzipDecompress } = await import('../assets/js/app/session/codecs/gzip.js');
  const payload = chunks[index].bytes;
  const text = new TextDecoder().decode(lazyParts.codec === 'gzip' ? await gzipDecompress(payload, { maxOutputBytes: lazyParts.uncompressedBytes, signal: null }) : payload);
  const record = JSON.parse(text);
  record['f'.repeat(64)] = ['an orphan'];
  const orphan = await replaceChunk(manifest, chunks, lazyParts.id, new TextEncoder().encode(JSON.stringify(record)));
  assert.match((await refusal(orphan)).message, /a part nothing refers to/);
  const lazyValues = manifest.chunks.findIndex(chunk => chunk.kind === 'values' && chunk.priority === 'lazy');
  const dropped = structuredClone(manifest);
  dropped.chunks.splice(lazyValues, 1);
  assert.match((await refusal(reframe(dropped, chunks.filter((_, i) => i !== lazyValues)))).message, /refers to a value the file does not hold/);
});

test('a forged value, a forged array and a chunk that inflates past its size are refused', async () => {
  const session = await golden();
  const { manifest, chunks } = await chunksOf(await session.write());
  const eagerValues = manifest.chunks.find(chunk => chunk.kind === 'values' && chunk.priority === 'eager');
  const read = await readHistoryFile(await session.write());
  const forged = {};
  const arrays = new Map();
  const parts = new Map();
  const file = await openHistoryFile(await session.write(), { signal: null, onProgress: null });
  const eager = await file.readEager();
  await file.cancel('read');
  for (const [hash, value] of eager.values) forged[hash] = await splitValue(value, arrays);
  const [first] = Object.keys(forged);
  forged[first] = { forged: true };
  assert.match((await refusal(await replaceChunk(manifest, chunks, eagerValues.id, new TextEncoder().encode(JSON.stringify(forged))))).message, /does not match its hash/);
  const raw = manifest.chunks.find(chunk => chunk.kind === 'array' && chunk.encoding === 'raw' && chunk.uncompressedBytes > 8);
  assert.match((await refusal(await replaceChunk(manifest, chunks, raw.id, new Uint8Array(raw.uncompressedBytes).fill(7)))).message, /does not match its digest/);
  const bomb = await gzipCompress(new Uint8Array(1 << 20), { signal: null });
  const bombed = structuredClone(manifest);
  const at = bombed.chunks.findIndex(chunk => chunk.id === eagerValues.id);
  bombed.chunks[at] = { ...bombed.chunks[at], codec: 'gzip', storedBytes: bomb.byteLength, uncompressedBytes: 64 };
  assert.ok(await refusal(reframe(bombed, chunks.map((chunk, i) => (i === at ? bomb : chunk.bytes)))));
  assert.equal(parts.size, 0);
  assert.ok(read.values.size > 0);
});

test('a manifest that is not exactly a history is refused before any chunk is read', async () => {
  const session = await golden();
  const { manifest, chunks } = await chunksOf(await session.write());
  const cases = [
    [m => { m.activeTracker = m.trackers[1].id.replace(/.$/, '0'); }, /active tracker is not one it holds/],
    [m => { m.trackers.push(structuredClone(m.trackers[0])); }, /holds the tracker .* twice/],
    [m => { m.trackers = []; }, /holds no tracker/],
    [m => { m.trackers[0].steps = m.trackers[1].steps; }, /names a steps chunk that is not its own/],
    [(m, list) => { m.chunks.reverse(); list.reverse(); }, /out of order/],
    [m => { m.chunks.find(c => c.kind === 'chat').priority = 'eager'; }, /out of order|is read last/],
    [m => { m.chunks.find(c => c.kind === 'values').kind = 'pictures'; }, /kind must be one of/],
    [m => { m.chunks.find(c => c.kind === 'array').encoding = 'zip'; }, /encoding must be raw/],
    [m => { m.trackers[0].extra = true; }, /must contain exactly/],
    [m => { m.extra = true; }, /must contain exactly/],
    [m => { m.chunks.find(c => c.kind === 'array').digest = 'Map:1:00'; }, /is not the digest of an array/],
    [m => { const chunk = m.chunks.find(c => c.codec === 'none'); chunk.uncompressedBytes += 1; }, /stored as it is, at another size/],
  ];
  for (const [mutate, pattern] of cases) {
    const changed = structuredClone(manifest);
    const list = [...chunks];
    mutate(changed, list);
    assert.match((await refusal(reframe(changed, list))).message, pattern, String(mutate));
  }
  assert.deepEqual(assertHistoryManifest(structuredClone(manifest)), manifest);
  assert.deepEqual(await readHistoryFileManifest(await session.write()), manifest);
  // Written here with no computed result named: the file holds no `computed`, as a file did before computed
  // results existed, and reads as naming none; one that says so in full reads the same.
  assert.equal(Object.hasOwn(manifest, 'computed'), false);
  assert.deepEqual(computedOf(manifest), { results: [], scopes: {} });
  assertHistoryManifest({ ...structuredClone(manifest), computed: { results: [], scopes: {} } });
  // A file written before a share chose its intermediates says nothing of them, and is a session all the same.
  const { intermediates: _left, ...before } = manifest.scope;
  assertHistoryManifest({ ...structuredClone(manifest), scope: before });
});

test('the model\'s rules are the writer\'s and the reader\'s: a broken tree is refused, naming the rule', async () => {
  const session = await golden();
  const cases = [
    [t => { t[0].headId = 's999'; }, /head/],
    [t => { t[0].steps[1].parent = 's7'; }, /disagree|numbered before its parent/],
    [t => { t[0].branches[1].name = t[0].branches[0].name; }, /share the name/],
    [t => { t[0].nextStep = 2; }, /numbered past nextStep/],
  ];
  for (const [mutate, pattern] of cases) {
    const trackers = structuredClone(session.trackers);
    mutate(trackers);
    await assert.rejects(session.write({ history: { activeTracker: session.activeTracker, trackers } }), pattern);
  }
});

test('a file of another Cellucid is read part by part: a state part or a tracker this version lacks is left for the history to leave out', async () => {
  const session = await golden();
  const { manifest, chunks } = await chunksOf(await session.write());
  const { gzipDecompress } = await import('../assets/js/app/session/codecs/gzip.js');
  const stepsOf = async index => {
    const meta = manifest.chunks[index];
    return JSON.parse(new TextDecoder().decode(meta.codec === 'gzip' ? await gzipDecompress(chunks[index].bytes, { maxOutputBytes: meta.uncompressedBytes, signal: null }) : chunks[index].bytes));
  };
  const newer = structuredClone(manifest);
  newer.app.version = '0.9.9';
  // A state domain this version does not have, holding values the file holds: read, kept on the step as written.
  const id = manifest.trackers[1].steps[0];
  const index = manifest.chunks.findIndex(chunk => chunk.id === id);
  const steps = await stepsOf(index);
  const held = steps[1].after[steps[1].touches[0]];
  steps[1].touches = [...steps[1].touches, 'holograms'];
  steps[1].before.holograms = held;
  steps[1].after.holograms = held;
  const read = await readHistoryFile(await replaceChunk(newer, chunks, id, new TextEncoder().encode(JSON.stringify(steps))));
  const step = read.history.trackers[1].steps[1];
  assert.equal(step.after.holograms, held, 'the history leaves the part out, naming it (history.js readSaved)');
  // A tracker whose records this version refuses (a field it does not know): the others are read, it is kept for the history to name.
  const other = manifest.trackers.find(tracker => tracker.id !== manifest.activeTracker);
  const otherId = other.steps[0];
  const otherIndex = manifest.chunks.findIndex(chunk => chunk.id === otherId);
  const otherSteps = await stepsOf(otherIndex);
  otherSteps[1].sparkle = true;
  const partly = await readHistoryFile(await replaceChunk(newer, chunks, otherId, new TextEncoder().encode(JSON.stringify(otherSteps))));
  assert.equal(partly.history.trackers.length, manifest.trackers.length);
  assert.equal(partly.history.trackers.find(tracker => tracker.id === other.id).steps[1].sparkle, true);
  // The header and how the trackers agree are checked whole: the scope naming a tracker the file lacks refuses it.
  const scoped = structuredClone(newer);
  scoped.scope.trackers = [...scoped.scope.trackers, 't-00000000-0000-4000-8000-0000000000aa'];
  assert.match((await refusal(await replaceChunk(scoped, chunks, otherId, new TextEncoder().encode(JSON.stringify(otherSteps))))).message, /scope must name exactly the trackers it holds/);
});

test('steps of an action this catalogue lacks, or of parameters it cannot upgrade, are shown and not replayable', async () => {
  const session = await golden();
  const steps = session.trackers.flatMap(tracker => tracker.steps);
  const named = foreign => steps.filter(step => foreign(step) !== null).map(step => [step.type, step.v, foreign(step)]);
  assert.deepEqual(named(await foreignActions({ app: session.app, actions: session.actions }, session.catalog)), []);
  const [stamp] = session.actions;
  const other = 'Recorded with another version (0.9.8): shown, not replayable.';
  // Another parameters shape at the version this catalogue is at: each step of that action and version.
  const changed = { app: { ...session.app, version: '0.9.8' }, actions: [{ ...stamp, params: 'f'.repeat(64) }, ...session.actions.slice(1)] };
  const ofStamp = steps.filter(step => step.type === stamp.type && step.v === stamp.version);
  assert.ok(ofStamp.length > 0);
  assert.deepEqual(named(await foreignActions(changed, session.catalog)), ofStamp.map(step => [step.type, step.v, other]));
  // An action and version the file did not stamp.
  assert.deepEqual(named(await foreignActions({ ...changed, actions: session.actions.slice(1) }, session.catalog)), ofStamp.map(step => [step.type, step.v, other]));
  // A type this catalogue lacks, a newer version; never a step of no action.
  const foreign = await foreignActions({ ...changed, actions: session.actions }, session.catalog);
  assert.equal(foreign({ type: 'hologram.show', v: 1 }), other);
  assert.equal(foreign({ type: stamp.type, v: 99 }), 'Recorded with a newer Cellucid (0.9.8): shown, not replayable.');
  assert.equal(foreign({ type: null, v: null }), null);
  assert.equal(foreign({ type: 'history.outside-change', v: 1 }), null);
  // A saved state of this browser stamps no action: only what this catalogue itself cannot replay is named.
  const unstamped = await foreignActions({ app: session.app, actions: null }, session.catalog);
  assert.equal(unstamped({ type: stamp.type, v: stamp.version }), null);
  assert.equal(unstamped({ type: 'hologram.show', v: 1 }), 'Recorded with another version (0.9.6): shown, not replayable.');
});

test('other formats, other files, truncation, trailing bytes and cancellation', async () => {
  assert.equal(SESSION_FORMAT_VERSION, 4);
  for (const version of [1, 2, 3]) {
    const bytes = new TextEncoder().encode(`CELLUCID_SESSION/${version}\n${'{"chunks":[]}'.padEnd(40)}`);
    assert.equal((await refusal(new Blob([bytes]))).message, otherSessionFormatMessage(version));
  }
  for (const text of ['', 'PNG', 'CELLUCID_SESSION\n not a version, long enough']) {
    assert.equal((await refusal(new Blob([new TextEncoder().encode(text)]))).message, NOT_A_SESSION_FILE_MESSAGE);
  }
  const session = await golden();
  const blob = await session.write();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.match((await refusal(new Blob([bytes.subarray(0, bytes.byteLength - 7)]))).message, /truncated|Unexpected end/);
  assert.match((await refusal(new Blob([bytes, Uint8Array.of(0)]))).message, /trailing bytes/);
  const longManifest = new Uint8Array(bytes);
  new DataView(longManifest.buffer).setUint32(SESSION_BUNDLE_MAGIC_BYTES.byteLength, 0x7fff_ffff, true);
  assert.match((await refusal(new Blob([longManifest]))).message, /more than the session file holds/);
  const controller = new AbortController();
  const file = await openHistoryFile(blob, { signal: controller.signal, onProgress: null });
  controller.abort(new Error('stop'));
  await assert.rejects(file.readEager(), /stop/);
  const progress = [];
  const again = await openHistoryFile(blob, { signal: null, onProgress: loaded => progress.push(loaded) });
  await again.readEager();
  await again.readRest();
  assert.equal(progress.at(-1), blob.size);
});

test('the page chrome outside the history is checked: a map of pressed-button groups to their pressed button', async () => {
  const { assertPageChrome, NO_PAGE_CHROME } = await import('../assets/js/app/session/history-file.js');
  assert.deepEqual(assertPageChrome({ pressed: { 'highlight-mode': 'highlight-mode-lasso' } }), { pressed: { 'highlight-mode': 'highlight-mode-lasso' } });
  assert.deepEqual(NO_PAGE_CHROME, { pressed: {} });
  for (const bad of [null, [], { pressed: [] }, { pressed: {}, extra: 1 }, { pressed: { '': 'x' } }, { pressed: { g: '' } }, { pressed: { g: 3 } }, { pressed: { g: ' b' } }, { pressed: { ' g': 'b' } }]) {
    assert.throws(() => assertPageChrome(bad), /This session file is damaged: its page chrome/, JSON.stringify(bad));
  }
  const session = await golden();
  const blob = await session.write({ chrome: { pressed: { 'highlight-mode': 'highlight-mode-polygon' } } });
  assert.deepEqual((await readHistoryFileManifest(blob)).chrome, { pressed: { 'highlight-mode': 'highlight-mode-polygon' } });
});
