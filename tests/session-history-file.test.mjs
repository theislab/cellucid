/**
 * Session format 5 (`assets/js/app/session/history-file.js`): a history in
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
 *   anything is applied, by the code of the rule they break; a file of a
 *   newer Cellucid says so, naming what it does not know.
 * - The damaged files of `fixtures/session-refusal-conformance.json`, which
 *   Python and R read too, are refused by the code each names.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { goldenSession } from '../scripts/generate-history-golden.mjs';
import { computedOf,
  CHUNK_TEXT_CHARS, assembleHistory, assertHistoryManifest, openHistoryFile, readHistoryFile, readHistoryFileManifest,
  writeHistoryFile,
} from '../assets/js/app/session/history-file.js';
import { foreignActions } from '../assets/js/app/session/app-stamp.js';
import { SAVED_STATE_SCHEMA } from '../assets/js/app/history/autosave-store.js';
import { LIBRARY_SIGNATURE } from '../assets/js/app/library/library-file.js';
import { PART_MIN_CHARS, joinValue, partJoiner, splitValue } from '../assets/js/app/history/value-parts.js';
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
    history: { activeHistory: session.activeHistory, histories: session.histories }, stale: session.stale, valueOf: hash => session.values.get(hash),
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

test('the golden history round-trips exactly: every history, step, journal entry, conversation, figure and value', async () => {
  const session = await golden();
  const read = await readHistoryFile(await session.write());
  assert.deepEqual(read.history.histories, session.histories);
  assert.ok(session.figures.length > 0, 'the golden carries a figure\'s picture');
  assert.deepEqual(read.figures, session.figures);
  assert.equal(read.history.activeHistory, session.activeHistory);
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
  assert.deepEqual(manifest.chunks.filter(chunk => chunk.kind === 'figure').map(({ id, history, conversation, figure, mimeType }) => ({ id, history, conversation, figure, mimeType })),
    [{ id: 'figure/0/0/f1', history: session.activeHistory, conversation: 'conv-1', figure: 'f1', mimeType: 'image/jpeg' }]);
  const file = await openHistoryFile(blob, { signal: null, onProgress: null });
  const eager = await file.readEager();
  assert.ok(eager.history.histories.every(history => history.journal.length === 0 && history.chats.length === 0));
  const rest = await file.readRest();
  assert.deepEqual(rest.journals.map(entry => entry.history), session.histories.filter(history => history.journal.length > 0).map(history => history.id));
  assert.deepEqual(assembleHistory(eager, rest).history.histories, session.histories);
  assert.deepEqual(rest.figures, session.figures);
});

test('a figure\'s picture is of a conversation the file holds, of one of its figures, once, and an image of its type', async () => {
  const session = await golden();
  const [picture] = session.figures;
  // The writer takes only what the reader accepts.
  const writes = [
    [{ ...picture, conversation: 'conv-9' }, 'session-figure-no-conversation'],
    [{ ...picture, figure: 'f2' }, 'session-figure-not-kept'],
    [{ ...picture, mimeType: 'image/png' }, 'session-figure-type'],
    [{ ...picture, bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47) }, 'session-figure-image'],
  ];
  for (const [figure, code] of writes) await assert.rejects(session.write({ figures: [figure] }), { code }, code);
  await assert.rejects(session.write({ figures: [picture, picture] }), { code: 'session-figure-twice' });
  // Without its conversations a file carries no picture of them.
  const without = session.histories.map(history => ({ ...history, chats: [] }));
  await assert.rejects(session.write({ history: { activeHistory: session.activeHistory, histories: without } }), { code: 'session-figure-no-conversation' });

  // The reader refuses a file that breaks any of it, before or once its conversation is read.
  const { manifest, chunks } = await chunksOf(await session.write());
  const at = manifest.chunks.findIndex(chunk => chunk.kind === 'figure');
  const cases = [
    [m => { m.chunks[at].conversation = 'conv-9'; }, 'session-figure-no-conversation'],
    [m => { m.chunks[at].history = m.histories[1].id; }, 'session-figure-no-conversation'],
    [m => { m.chunks[at].figure = 'figure-1'; }, 'session-figure-id'],
    [m => { m.chunks[at].mimeType = 'image/png'; }, 'session-figure-type'],
    [m => { m.chunks[at].priority = 'eager'; }, 'session-chunk-lazy'],
    [m => { m.chunks[at].figure = 'f2'; }, 'session-figure-not-kept'],
    [(m, list) => { m.chunks.push({ ...m.chunks[at], id: 'figure/0/0/again' }); list.push(list[at]); }, 'session-figure-twice'],
  ];
  for (const [mutate, code] of cases) {
    const changed = structuredClone(manifest);
    const list = [...chunks];
    mutate(changed, list);
    assert.equal((await refusal(reframe(changed, list))).code, code, String(mutate));
  }
  const notAnImage = structuredClone(manifest);
  notAnImage.chunks[at] = { ...notAnImage.chunks[at], codec: 'none', storedBytes: 16, uncompressedBytes: 16 };
  assert.equal((await refusal(reframe(notAnImage, chunks.map((chunk, i) => (i === at ? new Uint8Array(16) : chunk.bytes))))).code, 'session-figure-image');
});

test('a step whose parameters name an array only the lazy chunks hold comes joined with the rest', async () => {
  const session = await golden();
  // A brush whose cells no value shows at the head: its parameters' array is lazy.
  const history = structuredClone(session.histories[0]);
  const cells = Uint32Array.from({ length: 5000 }, (_, i) => i * 3);
  const step = history.steps.find(candidate => candidate.kind === 'action' && candidate.id !== history.headId);
  step.params = { ...step.params, extra: cells };
  const histories = [history, ...session.histories.slice(1)];
  const blob = await session.write({ history: { activeHistory: session.activeHistory, histories } });
  const file = await openHistoryFile(blob, { signal: null, onProgress: null });
  const eager = await file.readEager();
  const late = eager.history.histories[0].steps.find(candidate => candidate.id === step.id);
  assert.ok(Object.hasOwn(late.params.extra, '$array'), 'still a skeleton before the rest is read');
  const rest = await file.readRest();
  const joined = rest.params.find(entry => entry.step === step.id);
  assert.deepEqual(joined.params.extra, cells);
  assert.deepEqual(assembleHistory(eager, rest).history.histories[0], history);
});

test('JSON chunks are cut into bounded pieces and read back as one', async () => {
  const session = await golden();
  // Steps long enough to pass one piece: a history of many steps, each with a long label.
  const history = structuredClone(session.histories[0]);
  const long = 'x'.repeat(4096);
  for (const step of history.steps) step.label = `${step.label} ${long}`;
  const pieces = Math.ceil((history.steps.length * long.length) / CHUNK_TEXT_CHARS);
  assert.ok(pieces >= 1);
  const blob = await session.write({ history: { activeHistory: session.activeHistory, histories: [history, ...session.histories.slice(1)] } });
  const read = await readHistoryFile(blob);
  assert.deepEqual(read.history.histories[0], history);
  // The writer's cut, forced small: a steps list across chunks, as a reader must take it.
  const { manifest, chunks } = await chunksOf(blob);
  const id = manifest.histories[0].steps[0];
  const index = manifest.chunks.findIndex(chunk => chunk.id === id);
  const all = JSON.parse(new TextDecoder().decode(await (await import('../assets/js/app/session/codecs/gzip.js')).gzipDecompress(chunks[index].bytes, { maxOutputBytes: manifest.chunks[index].uncompressedBytes, signal: null })));
  const halves = [all.slice(0, 5), all.slice(5)].map(list => new TextEncoder().encode(JSON.stringify(list)));
  const split = structuredClone(manifest);
  const metas = halves.map((payload, k) => ({ ...manifest.chunks[index], id: `${id}-${k}`, codec: 'none', storedBytes: payload.byteLength, uncompressedBytes: payload.byteLength }));
  split.chunks.splice(index, 1, ...metas);
  split.histories[0].steps = metas.map(meta => meta.id);
  const list = chunks.map(chunk => chunk.bytes);
  list.splice(index, 1, ...halves);
  assert.deepEqual((await readHistoryFile(reframe(split, list))).history.histories[0], history);
  // Named in another order than the file holds them: refused, never read as another list.
  const swapped = structuredClone(split);
  swapped.histories[0].steps.reverse();
  assert.equal((await refusal(reframe(swapped, list))).code, 'session-history-steps-order');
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
  assert.throws(() => loop.join({ $part: p }), { code: 'value-part-cycle' });
  // Parts that double each level: 2^40 copies of a short list, refused before anything is expanded.
  const bomb = new Map();
  const names = Array.from({ length: 41 }, (_, i) => i.toString(16).padStart(64, '0'));
  bomb.set(names[0], ['x'.repeat(100)]);
  for (let i = 1; i < names.length; i++) bomb.set(names[i], [{ $part: names[i - 1] }, { $part: names[i - 1] }]);
  const bombed = partJoiner({ skeletonOf: name => bomb.get(name), arrayOf: () => null });
  assert.throws(() => bombed.join({ $part: names[40] }), { code: 'value-text-too-long' });
  await assert.rejects(splitValue({ $part: p }, new Map(), new Map()), { code: 'value-reserved-key' });
  // A malformed part is said as malformed, before anything is looked for.
  assert.throws(() => partJoiner({ skeletonOf: () => { throw new Error('looked for'); }, arrayOf: () => null }).join({ a: { $part: 'x' } }), { code: 'value-part-name' });
  assert.throws(() => joinValue({ $part: p }, () => null), { code: 'value-part-not-allowed' });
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
  assert.equal((await refusal(orphan)).code, 'session-part-unused');
  const lazyValues = manifest.chunks.findIndex(chunk => chunk.kind === 'values' && chunk.priority === 'lazy');
  const dropped = structuredClone(manifest);
  dropped.chunks.splice(lazyValues, 1);
  assert.equal((await refusal(reframe(dropped, chunks.filter((_, i) => i !== lazyValues)))).code, 'session-value-missing');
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
  assert.equal((await refusal(await replaceChunk(manifest, chunks, eagerValues.id, new TextEncoder().encode(JSON.stringify(forged))))).code, 'session-value-hash');
  const raw = manifest.chunks.find(chunk => chunk.kind === 'array' && chunk.encoding === 'raw' && chunk.uncompressedBytes > 8);
  assert.equal((await refusal(await replaceChunk(manifest, chunks, raw.id, new Uint8Array(raw.uncompressedBytes).fill(7)))).code, 'session-array-digest');
  const bomb = await gzipCompress(new Uint8Array(1 << 20), { signal: null });
  const bombed = structuredClone(manifest);
  const at = bombed.chunks.findIndex(chunk => chunk.id === eagerValues.id);
  bombed.chunks[at] = { ...bombed.chunks[at], codec: 'gzip', storedBytes: bomb.byteLength, uncompressedBytes: 64 };
  // Its trailer says how much it inflates to, which is refused before anything is inflated.
  assert.equal((await refusal(reframe(bombed, chunks.map((chunk, i) => (i === at ? bomb : chunk.bytes))))).code, 'gzip-isize');
  assert.equal(parts.size, 0);
  assert.ok(read.values.size > 0);
});

test('a manifest that is not exactly a history is refused before any chunk is read', async () => {
  const session = await golden();
  const { manifest, chunks } = await chunksOf(await session.write());
  const cases = [
    [m => { m.activeHistory = m.histories[1].id.replace(/.$/, '0'); }, 'session-active-history'],
    [m => { m.histories.push(structuredClone(m.histories[0])); }, 'session-history-twice'],
    [m => { m.histories = []; }, 'session-no-histories'],
    [m => { m.histories[0].steps = m.histories[1].steps; }, 'session-history-steps-chunk'],
    [(m, list) => { m.chunks.reverse(); list.reverse(); }, 'session-chunk-order'],
    [m => { m.chunks.find(c => c.kind === 'chat').priority = 'eager'; }, 'session-chunk-lazy'],
    [m => { m.chunks.find(c => c.kind === 'values').kind = 'pictures'; }, 'session-chunk-kind'],
    [m => { m.chunks.find(c => c.kind === 'array').encoding = 'zip'; }, 'session-chunk-array-encoding'],
    [m => { m.histories[0].extra = true; }, 'record-keys'],
    [m => { m.extra = true; }, 'record-keys'],
    [m => { m.fieldValues = {}; }, 'session-field-values'],
    [m => { m.fieldValues[0].kind = 'text'; }, 'session-field-values'],
    [m => { m.fieldValues[0].digest = 'abc'; }, 'session-digest'],
    [m => { m.fieldValues.push(m.fieldValues[0]); }, 'session-field-keys-order'],
    [m => { m.citation = ''; }, 'session-text-empty'],
    [m => { m.chunks.find(c => c.kind === 'array').digest = 'Map:1:00'; }, 'value-array-digest'],
    [m => { const chunk = m.chunks.find(c => c.codec === 'none'); chunk.uncompressedBytes += 1; }, 'session-chunk-raw-size'],
  ];
  for (const [mutate, code] of cases) {
    const changed = structuredClone(manifest);
    const list = [...chunks];
    mutate(changed, list);
    assert.equal((await refusal(reframe(changed, list))).code, code, String(mutate));
  }
  assert.deepEqual(assertHistoryManifest(structuredClone(manifest)), manifest);
  assert.deepEqual(await readHistoryFileManifest(await session.write()), manifest);
  // Written here with no computed result named: the file holds no `computed`, as a file did before computed
  // results existed, and reads as naming none; one that says so in full reads the same.
  assert.equal(Object.hasOwn(manifest, 'computed'), false);
  assert.deepEqual(computedOf(manifest), { results: [], scopes: {}, genes: {} });
  assertHistoryManifest({ ...structuredClone(manifest), computed: { results: [], scopes: {}, genes: {} } });
  // A file written before a share chose its intermediates says nothing of them, and is a session all the same.
  const { intermediates: _left, ...before } = manifest.scope;
  assertHistoryManifest({ ...structuredClone(manifest), scope: before });
});

test('the model\'s rules are the writer\'s and the reader\'s: a broken tree is refused, naming the rule', async () => {
  const session = await golden();
  const cases = [
    [t => { t[0].headId = 's999'; }, 'history-head-step'],
    [t => { t[0].steps[1].parent = 's7'; }, 'history-step-parent-order'],
    [t => { t[0].branches[1].name = t[0].branches[0].name; }, 'history-name-shared'],
    [t => { t[0].nextStep = 2; }, 'history-id-past-next'],
  ];
  for (const [mutate, code] of cases) {
    const histories = structuredClone(session.histories);
    mutate(histories);
    await assert.rejects(session.write({ history: { activeHistory: session.activeHistory, histories } }), { code }, code);
  }
});

test('a file of another Cellucid is read part by part: a state part or a history this version lacks is left for the history to leave out', async () => {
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
  const id = manifest.histories[1].steps[0];
  const index = manifest.chunks.findIndex(chunk => chunk.id === id);
  const steps = await stepsOf(index);
  const held = steps[1].after[steps[1].touches[0]];
  steps[1].touches = [...steps[1].touches, 'holograms'];
  steps[1].before.holograms = held;
  steps[1].after.holograms = held;
  const read = await readHistoryFile(await replaceChunk(newer, chunks, id, new TextEncoder().encode(JSON.stringify(steps))));
  const step = read.history.histories[1].steps[1];
  assert.equal(step.after.holograms, held, 'the history leaves the part out, naming it (history.js readSaved)');
  // A history whose records this version refuses (a field it does not know): the others are read, it is kept for the history to name.
  const other = manifest.histories.find(history => history.id !== manifest.activeHistory);
  const otherId = other.steps[0];
  const otherIndex = manifest.chunks.findIndex(chunk => chunk.id === otherId);
  const otherSteps = await stepsOf(otherIndex);
  otherSteps[1].sparkle = true;
  const partly = await readHistoryFile(await replaceChunk(newer, chunks, otherId, new TextEncoder().encode(JSON.stringify(otherSteps))));
  assert.equal(partly.history.histories.length, manifest.histories.length);
  assert.equal(partly.history.histories.find(history => history.id === other.id).steps[1].sparkle, true);
  // The header and how the histories agree are checked whole: the scope naming a history the file lacks refuses it.
  const scoped = structuredClone(newer);
  scoped.scope.histories = [...scoped.scope.histories, 't-00000000-0000-4000-8000-0000000000aa'];
  assert.equal((await refusal(await replaceChunk(scoped, chunks, otherId, new TextEncoder().encode(JSON.stringify(otherSteps))))).code, 'history-scope-histories');
});

test('steps of an action this catalogue lacks, or of parameters it cannot upgrade, are shown and not replayable', async () => {
  const session = await golden();
  const steps = session.histories.flatMap(history => history.steps);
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

test('the session format, a saved state\'s layout and the library file\'s format move together', () => {
  // One shape in a file, in this browser and in a library file: a number left behind lets another release's values in,
  // or calls its file damaged. Session formats 4 and 5 went with 2 and 3, and with 1 and 2.
  const library = Number(/\/(\d+)\n$/.exec(new TextDecoder().decode(LIBRARY_SIGNATURE.bytes))[1]);
  assert.deepEqual({ savedState: SAVED_STATE_SCHEMA, library }, { savedState: SESSION_FORMAT_VERSION - 2, library: SESSION_FORMAT_VERSION - 3 },
    'Raise SESSION_FORMAT_VERSION, SAVED_STATE_SCHEMA and LIBRARY_FORMAT_VERSION each by one (app/session/bundle/format.js says when).');
});

test('other formats, other files, truncation, trailing bytes and cancellation', async () => {
  assert.equal(SESSION_FORMAT_VERSION, 5);
  for (const version of [1, 2, 3, 4]) {
    const bytes = new TextEncoder().encode(`CELLUCID_SESSION/${version}\n${'{"chunks":[]}'.padEnd(40)}`);
    const refused = await refusal(new Blob([bytes]));
    assert.equal(refused.code, 'bundle-other-format');
    assert.equal(refused.message, otherSessionFormatMessage(version));
  }
  for (const text of ['', 'PNG', 'CELLUCID_SESSION\n not a version, long enough']) {
    const refused = await refusal(new Blob([new TextEncoder().encode(text)]));
    assert.equal(refused.code, 'bundle-signature');
    assert.equal(refused.message, NOT_A_SESSION_FILE_MESSAGE);
  }
  const session = await golden();
  const blob = await session.write();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // A file of another length than it says is refused by its header's reader too: its dataset is never opened in place of the one shown.
  for (const [damaged, code] of [[bytes.subarray(0, bytes.byteLength - 7), 'bundle-chunk-truncated'], [[...bytes, 0], 'bundle-trailing-bytes']]) {
    const file = new Blob([Uint8Array.from(damaged)]);
    const refused = await refusal(file);
    assert.equal(refused.code, code);
    await assert.rejects(readHistoryFileManifest(file), { code, message: refused.message });
  }
  const longManifest = new Uint8Array(bytes);
  new DataView(longManifest.buffer).setUint32(SESSION_BUNDLE_MAGIC_BYTES.byteLength, 0x7fff_ffff, true);
  assert.equal((await refusal(new Blob([longManifest]))).code, 'bundle-manifest-truncated');
  const controller = new AbortController();
  const file = await openHistoryFile(blob, { signal: controller.signal, onProgress: null });
  const stop = new Error('stop');
  controller.abort(stop);
  await assert.rejects(file.readEager(), error => error === stop);
  const progress = [];
  const again = await openHistoryFile(blob, { signal: null, onProgress: loaded => progress.push(loaded) });
  await again.readEager();
  await again.readRest();
  assert.equal(progress.at(-1), blob.size);
});

/** RFC 6902 JSON Patch (add, remove, replace, copy, move) applied to a copy of `document`. */
function applyPatch(document, operations) {
  const root = { document: structuredClone(document) };
  const locate = pointer => {
    const keys = ['document', ...pointer.split('/').slice(1).map(key => key.replaceAll('~1', '/').replaceAll('~0', '~'))];
    const key = keys.pop();
    return [keys.reduce((node, each) => node[each], root), key];
  };
  const remove = pointer => {
    const [parent, key] = locate(pointer);
    assert.ok(Object.hasOwn(parent, key), `nothing at ${pointer}`);
    const value = parent[key];
    if (Array.isArray(parent)) parent.splice(Number(key), 1);
    else delete parent[key];
    return value;
  };
  const add = (pointer, value) => {
    const [parent, key] = locate(pointer);
    if (Array.isArray(parent)) parent.splice(key === '-' ? parent.length : Number(key), 0, value);
    else parent[key] = value;
  };
  for (const { op, path, from, value } of operations) {
    if (op === 'add') add(path, structuredClone(value));
    else if (op === 'remove') remove(path);
    else if (op === 'replace') { remove(path); add(path, structuredClone(value)); }
    else if (op === 'copy') { const [parent, key] = locate(from); add(path, structuredClone(parent[key])); }
    else if (op === 'move') add(path, remove(from));
    else throw new Error(`JSON Patch has no operation "${op}".`);
  }
  return root.document;
}

/** A session file framed from its parts: signature, manifest, then each chunk, each after its length. */
function framed(signature, manifestBytes, chunks) {
  const length = count => { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, count, true); return bytes; };
  return new Blob([signature, length(manifestBytes.byteLength), manifestBytes, ...chunks.flatMap(chunk => [length(chunk.byteLength), chunk])]);
}

test('the damaged sessions Python and R read too are refused by the code of the rule each breaks', async () => {
  const text = await readFile(new URL('./fixtures/session-refusal-conformance.json', import.meta.url), 'utf8');
  const bytes = new Uint8Array(await readFile(new URL(`./fixtures/${JSON.parse(text).session}`, import.meta.url)));
  const { manifest, chunks } = await chunksOf(new Blob([bytes]));
  // The corpus names a chunk by its kind and its place among those of it, and a computed result by an element it
  // writes: here, its position in the golden session.
  const placed = { end: [manifest.chunks.length], result: {} };
  manifest.chunks.forEach(({ kind }, index) => (placed[kind] ??= []).push(index));
  manifest.computed.results.forEach(({ elements }, index) => { for (const { slot, key } of elements) placed.result[`${slot}/${key}`] = index; });
  const corpus = JSON.parse(text.replace(/\{([a-z]+)(?::([^{}]+))?\}/g, (_, kind, which = 0) => String(placed[kind][which])));
  const signature = bytes.subarray(0, SESSION_BUNDLE_MAGIC_BYTES.byteLength);
  const encode = text => new TextEncoder().encode(text);
  assert.equal((await readHistoryFile(framed(signature, encode(JSON.stringify(manifest)), chunks.map(chunk => chunk.bytes)))).history.histories.length, manifest.histories.length);
  const names = new Set();
  for (const entry of corpus.cases) {
    assert.ok(!names.has(entry.name), entry.name);
    names.add(entry.name);
    let file;
    if (entry.signature !== undefined) file = new Blob([encode(entry.signature), bytes.subarray(signature.byteLength)]);
    else if (entry.append !== undefined) file = new Blob([bytes, Uint8Array.from(entry.append)]);
    else if (entry.truncate !== undefined) file = new Blob([bytes.subarray(0, bytes.byteLength - entry.truncate)]);
    else {
      const manifestBytes = entry.manifestText !== undefined ? encode(entry.manifestText) : encode(JSON.stringify(applyPatch(manifest, entry.manifest ?? [])));
      const stored = applyPatch(chunks.map((_, index) => index), entry.chunks ?? []).map(index => chunks[index].bytes);
      file = framed(signature, manifestBytes, stored);
    }
    assert.equal((await refusal(file)).code, entry.code, entry.name);
  }
});

test('the page chrome outside the history is checked: a map of pressed-button groups to their pressed button', async () => {
  const { assertPageChrome, NO_PAGE_CHROME } = await import('../assets/js/app/session/history-file.js');
  assert.deepEqual(assertPageChrome({ pressed: { 'highlight-mode': 'highlight-mode-lasso' } }), { pressed: { 'highlight-mode': 'highlight-mode-lasso' } });
  assert.deepEqual(NO_PAGE_CHROME, { pressed: {} });
  for (const [bad, code] of [
    [null, 'session-chrome-keys'], [[], 'session-chrome-keys'], [{ pressed: {}, extra: 1 }, 'session-chrome-keys'],
    [{ pressed: [] }, 'session-chrome-pressed'],
    [{ pressed: { '': 'x' } }, 'session-chrome-button-id'], [{ pressed: { g: '' } }, 'session-chrome-button-id'],
    [{ pressed: { g: 3 } }, 'session-chrome-button-id'], [{ pressed: { g: ' b' } }, 'session-chrome-button-id'],
    [{ pressed: { ' g': 'b' } }, 'session-chrome-button-id'],
  ]) {
    assert.throws(() => assertPageChrome(bad), { code }, JSON.stringify(bad));
  }
  const session = await golden();
  const blob = await session.write({ chrome: { pressed: { 'highlight-mode': 'highlight-mode-polygon' } } });
  assert.deepEqual((await readHistoryFileManifest(blob)).chrome, { pressed: { 'highlight-mode': 'highlight-mode-polygon' } });
});
