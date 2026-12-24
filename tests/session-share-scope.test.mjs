/**
 * What a Save or a Share chose, written (`assets/js/app/session/share-scope.js`
 * through `history-file.js`): each file holds exactly what was chosen, and
 * reads back.
 *
 * - Share: the history shown with its main and shown branches; a branch it
 *   forks from comes along to its fork step; the head stays shown.
 * - Notes, conversations and Recently deleted only when chosen; times exact,
 *   rounded to the day, or none; the dataset's source or its name only.
 * - Current state: one history, the dataset as opened and one squashed
 *   step to what is shown, with nothing of who did what when.
 * - Steps only: no values, no cells, recompute.
 * - Results recomputed: every analysis result left out (marked so, with what
 *   it was computed on), its settings kept.
 * - A person's own gene-set file its steps name goes with it, steps only
 *   included, and is kept where it is opened; left out, its name stays.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { goldenComputedSource, goldenSession } from '../scripts/generate-history-golden.mjs';
import { SAVE_DEFAULTS, SHARE_DEFAULTS, STATE_DEFAULTS, TIMELESS_CREATED_AT, analysisResultsNamed, analysisWithoutResults, withoutCells, writeSharedHistory } from '../assets/js/app/session/share-scope.js';
import { readHistoryFile, valuesAtStep } from '../assets/js/app/session/history-file.js';
import { keepCarriedLibrary } from '../assets/js/app/session/own-files.js';
import { forgetLibraryFile } from '../assets/js/data/kept/library-files.js';
import { openOwnLibraryFile, ownLibraryFileContent } from '../assets/js/data/library/store.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { isLeftOutResult, readResultEnvelope } from '../assets/js/app/analysis/shared/analysis-result-session.js';

const NEW_HISTORY = 't-77777777-7777-4777-8777-777777777777';
const NOW = Date.UTC(2026, 10, 4, 15, 30);

/** Share the golden history with `choice`, write it and read it back. `edit`: a change to the history first. */
async function share(choice, { shown = null, edit = () => {} } = {}) {
  const session = await goldenSession();
  edit(session);
  const active = session.histories.find(history => history.id === session.activeHistory);
  const snapshot = { dataset: active.dataset, activeHistory: session.activeHistory, histories: session.histories };
  const { blob, shared } = await writeSharedHistory({
    snapshot, shown: shown ?? valuesAtStep(active.steps, active.headId), choice, valueOf: hash => session.values.get(hash),
    staleAt: session.staleAt, header: session.header, catalog: session.catalog, version: session.app.version,
    newHistoryId: () => NEW_HISTORY, now: NOW, computed: await goldenComputedSource(),
  });
  return { session, shared, read: await readHistoryFile(blob), bytes: blob.size, blob };
}

test('Save keeps the whole history: every history, branch, note, Recently deleted; no conversation unless chosen', async () => {
  const { session, read } = await share(SAVE_DEFAULTS);
  assert.deepEqual(read.history.histories.map(history => history.id), session.histories.map(history => history.id));
  assert.deepEqual(read.history.histories.map(history => history.chats), session.histories.map(() => []));
  // Without conversations, the turns name none either (their conversation and message).
  const unnamed = history => ({ ...history, turns: history.turns.map(turn => ({ ...turn, conversation: null, message: null })) });
  assert.deepEqual(read.history.histories.map(({ chats, ...history }) => history), session.histories.map(({ chats, ...history }) => unnamed(history)));
  const withChats = await share({ ...SAVE_DEFAULTS, chats: true });
  // The conversations whole, each naming the turns it brings as received (`transcriptForSave`).
  const received = transcript => [...new Set((transcript.messages ?? []).map(message => message.turn).filter(Boolean))];
  assert.deepEqual(withChats.read.history.histories, session.histories.map(history => ({
    ...history, chats: history.chats.map(([id, transcript]) => [id, { ...transcript, received: received(transcript) }]),
  })));
});

test('Share holds the history shown with its main and shown branches; a branch it forks from ends at its fork step', async () => {
  const { session, read } = await share(SHARE_DEFAULTS);
  const source = session.histories.find(history => history.id === session.activeHistory);
  assert.deepEqual(read.history.histories.map(history => history.id), [source.id]);
  const [history] = read.history.histories;
  assert.deepEqual(read.manifest.scope.branches, [{ history: source.id, branches: [...new Set([source.mainBranch, source.activeBranch])].sort() }]);
  assert.equal(history.headId, source.headId);
  assert.ok(history.steps.length <= source.steps.length);
  assert.equal(history.journal.length, 0);
  assert.equal(read.manifest.scope.journal, false);
  // Every step held is on the path of a branch chosen.
  const byId = new Map(history.steps.map(step => [step.id, step]));
  for (const branch of history.branches) {
    for (let step = byId.get(branch.tip); step !== undefined; step = byId.get(step.parent)) assert.ok(byId.has(step.id));
  }
  // One branch only: another branch's own steps after its fork are not held.
  const other = source.branches.find(branch => branch.id !== source.mainBranch && branch.id !== source.activeBranch && branch.base !== null);
  const one = await share({ ...SHARE_DEFAULTS, branches: [{ history: source.id, branches: [other.id] }] });
  const held = one.read.history.histories[0];
  assert.deepEqual(held.branches.find(branch => branch.id === other.id), source.branches.find(branch => branch.id === other.id));
  assert.equal(held.activeBranch, other.id);
  assert.ok(held.steps.every(step => step.branch === other.id || held.steps.some(child => child.parent === step.id) || step.id === other.base));
});

test('notes and bookmarks only when chosen; times rounded to the day or none; the dataset by its name only', async () => {
  const { read } = await share({ ...SAVE_DEFAULTS, notes: false, times: 'dates', source: 'name' });
  for (const history of read.history.histories) {
    assert.equal(history.notes.length, 0);
    assert.ok(history.steps.every(step => step.notes.length === 0 && step.bookmark === null));
    assert.ok(history.steps.every(step => step.at === null || step.at % 86_400_000 === 0));
  }
  assert.equal(read.manifest.source, null);
  assert.equal(Object.hasOwn(read.manifest, 'citation'), false);
  assert.equal(read.manifest.createdAt, '2026-11-04T00:00:00.000Z');
  const timeless = await share({ ...SAVE_DEFAULTS, times: 'none' });
  assert.equal(timeless.read.manifest.citation, timeless.session.header.citation);
  assert.ok(timeless.read.manifest.citation.length > 0, 'the golden has a citation to leave out');
  assert.equal(timeless.read.manifest.createdAt, TIMELESS_CREATED_AT);
  assert.ok(timeless.read.history.histories.every(history => history.createdAt === null && history.steps.every(step => step.at === null && step.until === null)));
});

test('without conversations, the turns name none: no conversation, no message; their label and who acted stay (review)', async () => {
  const kept = await share({ ...SAVE_DEFAULTS, chats: true });
  const left = await share(SAVE_DEFAULTS);
  const turns = read => read.history.histories.flatMap(history => history.turns);
  assert.ok(turns(kept.read).some(turn => turn.conversation !== null), 'the golden has a turn of a conversation');
  for (const turn of turns(left.read)) assert.deepEqual([turn.conversation, turn.message], [null, null], turn.id);
  assert.deepEqual(turns(left.read).map(turn => [turn.id, turn.label, turn.by]), turns(kept.read).map(turn => [turn.id, turn.label, turn.by]));
});

test('every value a shared step names is in the file, what it read included, whatever the form leaves out (review)', async () => {
  const { everyStep } = await import('../assets/js/app/history/step-records.js');
  const { stepHashes } = await import('../assets/js/app/history/tree.js');
  const session = await goldenSession();
  const reads = session.histories.flatMap(everyStep).filter(step => Object.keys(step.reads).some(key => key !== 'history'));
  assert.ok(reads.some(step => Object.hasOwn(step.reads, 'field-overlays') || Object.hasOwn(step.reads, 'analysis')), 'the golden has steps that read');
  for (const choice of [SAVE_DEFAULTS, { ...SAVE_DEFAULTS, results: 'recompute' }, { ...SAVE_DEFAULTS, times: 'none' }, STATE_DEFAULTS]) {
    const { read } = await share(choice);
    for (const history of read.history.histories) {
      for (const step of everyStep(history)) {
        for (const hash of stepHashes(step)) assert.ok(read.values.has(hash), `${choice.content} ${choice.results ?? ''} ${choice.times}: ${history.id} ${step.id} names ${hash.slice(0, 12)}`);
      }
    }
    // Results left out are in no value, the values steps read included.
    if (choice.results === 'recompute') for (const value of read.values.values()) assert.deepEqual(analysisWithoutResults(value), value);
  }
});

test('Current state: the dataset as opened and one squashed step to what is shown, nothing of who or when', async () => {
  const { session, read, bytes } = await share(STATE_DEFAULTS);
  assert.equal(read.manifest.scope.content, 'state');
  const [history] = read.history.histories;
  assert.equal(history.id, NEW_HISTORY);
  assert.equal(history.steps.length, 2);
  const [root, state] = history.steps;
  assert.equal(state.kind, 'squashed');
  assert.equal(state.squashed.cause, 'share');
  assert.equal(state.label, 'Shared state');
  assert.equal(history.headId, state.id);
  assert.equal(root.by.origin, 'startup');
  assert.equal(state.by.origin, 'user');
  assert.equal(state.at, null);
  // The dataset reference stays (where it opens from): the state is of that dataset.
  assert.deepEqual(read.manifest.source, session.header.source);
  const source = session.histories.find(candidate => candidate.id === session.activeHistory);
  // What is shown, value for value; the times values hold (a user field's creation) left out, as every time is.
  const shownNow = valuesAtStep(history.steps, history.headId);
  const shownThen = valuesAtStep(source.steps, source.headId);
  assert.deepEqual(Object.keys(shownNow).sort(), Object.keys(shownThen).sort());
  // An analysis result's time is in its encoded payload (`analysis-result-codec.js`): compared once decoded.
  const docked = value => {
    const { result, ...mode } = value.docked.modes.genesPanel;
    return { value: { ...value, docked: { ...value.docked, modes: { genesPanel: mode } } }, result: { ...result, payload: readResultEnvelope(result, 'markers') } };
  };
  for (const [domain, hash] of Object.entries(shownThen)) {
    const then = session.values.get(hash);
    if (domain === 'analysis') {
      const [now, before] = [docked(read.values.get(shownNow[domain])), docked(then)];
      assert.deepEqual(now, { ...before, result: { ...before.result, payload: { ...before.result.payload, stats: { ...before.result.payload.stats, computedAt: null } } } }, domain);
      continue;
    }
    const expected = domain === 'field-overlays'
      ? { ...then, userFields: then.userFields.map(item => ({ ...item, createdAt: item.createdAt === null ? null : null })) } : then;
    assert.deepEqual(read.values.get(shownNow[domain]), expected, domain);
  }
  assert.ok(session.values.get(shownThen['field-overlays']).userFields.some(item => item.createdAt !== null), 'the golden has a time to leave out');
  assert.ok(Number.isFinite(docked(session.values.get(shownThen.analysis)).result.payload.stats.computedAt), 'the golden\'s Marker genes result has a time to leave out');
  const full = await share(SAVE_DEFAULTS);
  assert.ok(bytes < full.bytes, `the state alone (${bytes} B) is smaller than the history (${full.bytes} B)`);
});

/** Every time a share's JSON says: ISO times and milliseconds since 1970 between 2001 and 2100 (a whole number on its own, not inside a digest). */
async function timesIn(blob) {
  const { readBundle } = await import('../assets/js/app/session/bundle/reader.js');
  const { gzipDecompress } = await import('../assets/js/app/session/codecs/gzip.js');
  const bundle = await readBundle(blob, { signal: null, onProgress: null });
  const texts = [JSON.stringify({ ...bundle.manifest, createdAt: null })];
  let index = 0;
  for await (const { bytes: stored } of bundle.chunkStream) {
    const meta = bundle.manifest.chunks[index++];
    if (meta.kind === 'array') continue;
    texts.push(new TextDecoder().decode(meta.codec === 'gzip' ? await gzipDecompress(stored, { maxOutputBytes: meta.uncompressedBytes, signal: null }) : stored));
  }
  const found = [];
  for (const text of texts) {
    found.push(...(text.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/g) ?? []));
    found.push(...(text.match(/(?<![\w.])(9[5-9]\d|[1-3]\d{3}|40\d\d)\d{9}(?![\w.])/g) ?? []).filter(number => Number(number) >= 978307200000));
  }
  return found;
}

test('a share without times holds none, in its records, its values or its conversations', async () => {
  for (const choice of [STATE_DEFAULTS, { ...SAVE_DEFAULTS, chats: true, times: 'none' }]) {
    const { read, blob } = await share(choice);
    assert.equal(read.manifest.createdAt, TIMELESS_CREATED_AT);
    assert.deepEqual(await timesIn(blob), [], `${choice.content} with times ${choice.times}`);
  }
  // Rounded to the day: every time that remains is a whole UTC day.
  const { blob } = await share({ ...SAVE_DEFAULTS, chats: true, times: 'dates' });
  for (const found of await timesIn(blob)) {
    if (found.includes('T')) assert.match(found, /T00:00$/, found);
    else assert.equal(Number(found) % 86_400_000, 0, found);
  }
  // Exact: the times are there (the scan sees them).
  assert.ok((await timesIn((await share({ ...SAVE_DEFAULTS, chats: true })).blob)).length > 0);
});

test('Current state from a paused tab holds what is shown, the paused changes included', async () => {
  const session = await goldenSession();
  const active = session.histories.find(history => history.id === session.activeHistory);
  const shown = { ...valuesAtStep(active.steps, active.headId) };
  // A color changed while paused: shown, in no step.
  const other = active.steps.find(step => step.touches.includes('colors') && step.after.colors !== shown.colors);
  shown.colors = other.after.colors;
  const { read } = await share(STATE_DEFAULTS, { shown });
  const [history] = read.history.histories;
  assert.equal(valuesAtStep(history.steps, history.headId).colors, shown.colors);
});

test('Steps only: no value, no cell, results recomputed; it reads as a replay plan', async () => {
  const { session, read } = await share({ ...SHARE_DEFAULTS, content: 'steps' });
  assert.equal(read.manifest.scope.content, 'steps');
  assert.equal(read.manifest.scope.results, 'recompute');
  assert.equal(read.values.size, 0);
  assert.ok(!read.manifest.chunks.some(chunk => chunk.kind === 'values'));
  let stripped = 0;
  const source = session.histories.find(history => history.id === session.activeHistory);
  for (const step of read.history.histories.flatMap(history => history.steps)) {
    if (step.params === null || !session.catalog.has(step.type)) continue;
    assert.deepEqual(step.params, withoutCells(step.params, session.catalog.get(step.type).params), `${step.id} names no cells`);
    if (JSON.stringify(step.params) !== JSON.stringify(source.steps.find(other => other.id === step.id).params)) stripped++;
  }
  assert.ok(stripped > 0, 'the golden names cells in some step, and they are gone');
  const schema = { type: 'object', properties: { label: { type: 'string' }, cells: { type: 'array', 'x-cells': true }, values: { type: 'array', 'x-values': true } } };
  assert.deepEqual(withoutCells({ label: 'T', cells: Uint32Array.of(1), values: [1] }, schema), { label: 'T', cells: null, values: null });
  // What a person's table says of donors is values of their cells: the columns it gave stay named, its rows go.
  const table = { field: { source: 'obs', key: 'donor_id' }, columns: [{ name: 'age', kind: 'continuous' }], rows: [{ category: 'D1', values: [63] }], from: 'patients.csv, Patient' };
  assert.deepEqual(withoutCells(table, session.catalog.get('field.from-table').params), { ...table, rows: null });
});

test('Steps only leaves out one cell (a root) and keeps its category, and cells under a parameter of several forms', () => {
  // A root: the cell by its position goes, its field and category stay (the step runs on the category's earliest cell).
  const root = {
    type: 'object',
    properties: {
      root: {
        type: ['object', 'null'],
        properties: { field: { type: 'string', 'x-array': 'obs' }, category: { type: 'string' }, cell: { type: ['integer', 'null'], minimum: 0, 'x-cell': true } },
      },
    },
  };
  assert.deepEqual(withoutCells({ root: { field: 'clusters', category: 'Ductal', cell: 1834 } }, root), { root: { field: 'clusters', category: 'Ductal', cell: null } });
  const earliest = { root: { field: 'clusters', category: 'Ductal', cell: null } };
  assert.equal(withoutCells(earliest, root), earliest, 'nothing names a cell: the same value');
  // Cells as one form of several (every cell, or a list of them): the list goes, every cell stays.
  const shown = { type: 'object', properties: { cells: { oneOf: [{ type: 'array', items: { type: 'integer', minimum: 0 }, 'x-cells': true }, { type: 'null' }] } } };
  assert.deepEqual(withoutCells({ cells: [0, 1, 2] }, shown), { cells: null });
  assert.deepEqual(withoutCells({ cells: null }, shown), { cells: null });
  // A form that names no cell leaves its value: only the form the value is decides.
  const either = { type: 'object', properties: { pick: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'integer' }, 'x-cells': true }] } } };
  assert.deepEqual(withoutCells({ pick: 'visible' }, either), { pick: 'visible' });
  assert.deepEqual(withoutCells({ pick: [4] }, either), { pick: null });
});

test('Results recomputed: each analysis result is left out, marked so with what it was computed on, its settings kept, under its own hash', async () => {
  const provenance = { dataset: 'd', cells: { open: 3 } };
  const value = {
    windows: [{ modeId: 'genesPanel', settings: { k: 1 }, result: { kind: 'markers', version: 2, payload: Float32Array.of(1), provenance } }],
    docked: { modes: { x: { settings: { a: 1 }, result: { kind: 'x', version: 2, payload: {}, provenance } }, never: { settings: { b: 1 }, result: null } } },
  };
  const left = analysisWithoutResults(value);
  assert.deepEqual(left, {
    windows: [{ modeId: 'genesPanel', settings: { k: 1 }, result: { kind: 'markers', leftOut: true, provenance } }],
    // A result left out is told apart from an analysis that never ran (null stays null).
    docked: { modes: { x: { settings: { a: 1 }, result: { kind: 'x', leftOut: true, provenance } }, never: { settings: { b: 1 }, result: null } } },
  });
  assert.ok(isLeftOutResult(left.windows[0].result));
  assert.equal(isLeftOutResult(value.windows[0].result), false);
  assert.equal(isLeftOutResult(null), false);
  // Leaving out what was left out changes nothing.
  assert.deepEqual(analysisWithoutResults(left), left);
  const { session, read } = await share({ ...SAVE_DEFAULTS, results: 'recompute' });
  assert.equal(read.manifest.scope.results, 'recompute');
  for (const history of read.history.histories) {
    for (const step of history.steps) {
      if (step.after.analysis === undefined) continue;
      assert.equal(await hashValue(analysisWithoutResults(read.values.get(step.after.analysis))), step.after.analysis);
    }
  }
  assert.equal(read.history.histories.length, session.histories.length);
});

test('the analysis results a file carries are counted from its values: one run is one result in every value it stands in, one left out is none', () => {
  const result = (kind, digest, computedAt = 1) => ({ kind, version: 2, payload: { computedAt }, provenance: { dataset: 'd', cells: { open: 3, digest } } });
  const markers = result('markers', 'a');
  const docked = (genes, settings = {}) => ({ windows: [], docked: { modes: { genesPanel: { settings, result: genes } } } });
  const values = new Map(Object.entries({
    opened: docked(null),
    run: docked(markers),
    // Its settings changed, a window of it opened, another analysis run beside it: the same result, in three more values.
    set: docked(markers, { shown: 'dotplot' }),
    copied: { ...docked(markers), windows: [{ modeId: 'genesPanel', settings: {}, result: markers }] },
    beside: { ...docked(markers), windows: [{ modeId: 'dotplot', settings: {}, result: result('dotplot', 'a') }] },
    // Run again on the same inputs, and on other cells.
    again: docked(result('markers', 'a', 2)),
    other: docked(result('markers', 'b')),
    left: analysisWithoutResults(docked(markers)),
  }));
  const count = (...names) => analysisResultsNamed(names, hash => values.get(hash)).size;
  assert.equal(count('opened'), 0);
  assert.equal(count('opened', 'run', 'set', 'copied', 'run', 'again'), 1);
  assert.equal(count('run', 'beside', 'other'), 3);
  assert.equal(count('left'), 0);
  assert.equal(count(undefined, 'gone'), 0, 'a step that changed no analysis names no value');
});

test('a person\'s own gene-set file goes with every share that names it, and is kept where it is opened; left out, its name stays', async () => {
  const words = 'T cells\t\tCD3D\tCD3E\nB cells\t\tMS4A1\n';
  const { value } = await openOwnLibraryFile('mine.gmt', new TextEncoder().encode(words), { kind: 'gene-sets' });
  const catalogued = { entry: 'signals-human', version: '2026.2', sha256: 'c'.repeat(64) };
  // A step of the branch shown is asked for with the file, another with one of the library's own.
  const edit = session => {
    const active = session.histories.find(history => history.id === session.activeHistory);
    const [first, second] = active.steps.filter(step => step.branch === active.mainBranch && step.kind === 'action' && step.params !== null);
    first.outcome = { ...first.outcome, sets: value };
    second.outcome = { ...second.outcome, sets: catalogued };
  };
  const namedIn = read => read.history.histories.flatMap(history => history.steps).filter(step => step.outcome?.sets?.file === 'mine.gmt').length;
  const none = await share(SAVE_DEFAULTS);
  assert.deepEqual([none.read.library, Object.hasOwn(none.read.manifest, 'library')], [[], false]);

  for (const choice of [SAVE_DEFAULTS, SHARE_DEFAULTS, { ...SHARE_DEFAULTS, content: 'steps' }]) {
    const { read } = await share(choice, { edit });
    assert.equal(namedIn(read), 1, choice.content);
    assert.deepEqual(read.library.map(({ content, ...file }) => ({ ...file, words: new TextDecoder().decode(content) })), [{ sha256: value.sha256, kind: 'gene-sets', file: 'mine.gmt', words }], choice.content);
  }
  const left = await share({ ...SHARE_DEFAULTS, library: 'leave-out' }, { edit });
  assert.deepEqual([left.read.library, left.read.manifest.scope.library, namedIn(left.read)], [[], 'leave-out', 1]);

  const { read } = await share(SHARE_DEFAULTS, { edit });
  await forgetLibraryFile(value.sha256);
  assert.equal(await ownLibraryFileContent(value.sha256), null);
  // No longer in this browser: a share names it, and carries nothing.
  assert.deepEqual((await share(SHARE_DEFAULTS, { edit })).read.library, []);
  await keepCarriedLibrary(read.library);
  assert.equal(new TextDecoder().decode((await ownLibraryFileContent(value.sha256)).content), words);
  await forgetLibraryFile(value.sha256);
});

test('a choice is checked: what it holds, a history or branch it names', async () => {
  await assert.rejects(share({ ...SHARE_DEFAULTS, content: 'pictures' }), { code: 'share-content' });
  await assert.rejects(share({ ...SHARE_DEFAULTS, times: 'hours' }), { code: 'share-times' });
  await assert.rejects(share({ ...SHARE_DEFAULTS, library: 'some' }), { code: 'share-library' });
  await assert.rejects(share({ ...SHARE_DEFAULTS, histories: ['t-00000000-0000-4000-8000-000000000000'] }), { code: 'share-history-unknown' });
  const session = await goldenSession();
  await assert.rejects(share({ ...SHARE_DEFAULTS, branches: [{ history: session.activeHistory, branches: ['b99'] }] }), { code: 'share-branch-unknown' });
});
