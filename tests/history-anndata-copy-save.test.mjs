/**
 * "Save AnnData with this state…" as an action (`history.anndata.save`,
 * `app/history/anndata-copy-save.js`): where the bytes go and what is left
 * when they do not all get there. The person's click names a new file in
 * the save dialog (its writable closed once every byte is in; aborted, never
 * closed, on a failure or a cancel, so no partial file stays under the
 * name); otherwise a spool downloaded once whole (its files removed on a
 * failure or a cancel, nothing downloaded). The dataset's own file is
 * never written over, and a name a file cannot hold is refused before a
 * byte is written. The copy itself is the reader's (`tests/anndata-copy-*`),
 * the plan `tests/history-anndata-copy.test.mjs`'s; here both are faked at
 * their boundary (`readCopyTarget`, `writeAnnDataCopy`).
 *
 * A save into the Zarr folder the dataset was opened from: offered only
 * where a browser can write into a folder, for a Zarr folder whose handle
 * the page holds (else one line says why); a person is asked where, then
 * what it does, then the browser's leave to write (asked inside that click,
 * a refusal said in one sentence); an agent is asked of the kind
 * `writes-dataset` with what it does; the writer gets the plan's save
 * (`writeInPlace`, faked at its boundary as the copy's writer is). While
 * the person is asked any of it, the page waits on them, not on work: the
 * dispatcher's `idle` resolves.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { HISTORY_GOLDEN_EXPECTED_PATH, goldenSession } from '../scripts/generate-history-golden.mjs';
import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { ActionRefused, createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { IN_PLACE_REASONS, copyFileName, copyFileNamed, folderOffer, provideAnnDataCopyAction } from '../assets/js/app/history/anndata-copy-save.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { onWaitingOnPerson } from '../assets/js/utils/person-wait.js';
import { liveTracker, valuesAt } from '../assets/js/app/history/tree.js';
import { ELEMENT_SLOTS } from '../assets/js/data/anndata/element-slots.js';

const expected = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));

/**
 * The page around the action: the golden history shown, a dataset as stored, and every outside call recorded.
 * `geneSets`, `mapping`: the head's values read as others; `genes`: the gene list the page opened (the golden's
 * var names); `stored`: keys the dataset stores, by slot, beside the golden's; `handle`: the dataset's own file
 * or folder; `opened`: what the reader opened; `ask`: the person's questions; `calls`: where calls are recorded.
 */
async function page({
  copy = async (changes, { sink }) => { await sink.write(new Blob(['PK'])); return copied(); }, geneSets = null, mapping = null,
  genes = expected.dataset.var_names, stored: storedMore = {}, handle = 'source-handle', ask = null,
  opened = { format: 'zarr', layout: 'folder', zarrVersion: 2, interruptedSave: false }, calls = [], here = true,
} = {}) {
  const session = await goldenSession();
  const values = new Map(session.values);
  const tracker = session.trackers.find(each => each.id === session.activeTracker);
  const head = valuesAt(liveTracker(tracker), tracker.headId);
  // The head's gene sets read as others: a name a file cannot hold.
  if (geneSets !== null) values.set(head['gene-sets'], { sets: geneSets });
  if (mapping !== null) values.set(head.mapping, mapping(values.get(head.mapping)));
  const history = {
    active: { id: session.activeTracker },
    snapshot: () => ({ trackers: session.trackers, activeTracker: session.activeTracker }),
    pool: { get: hash => values.get(hash), hold: () => () => {}, load: async () => () => {} },
    trackerRecord: id => session.trackers.find(each => each.id === id),
  };
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const spool = {
    parts: [],
    async write(part) { this.parts.push(part); calls.push(['spool.write', part.size]); },
    async finish() { calls.push(['spool.finish']); return new Blob(this.parts); },
    async discard() { this.parts = []; calls.push(['spool.discard']); },
  };
  const adapter = {
    async readCopyTarget(names) {
      calls.push(['readCopyTarget', names]);
      const columns = Object.fromEntries(names.map(name => [name, {
        kind: 'categorical', categories: [...expected.dataset.obs[name].categories], codes: Int8Array.from(expected.dataset.obs[name].codes), ordered: false,
      }]));
      // The keys the golden dataset stores in each slot, by modality (`copy-target.js` `readCopyTarget`): it has none.
      const stored = { obs: Object.keys(expected.dataset.obs), var: Object.keys(expected.dataset.var), obsm: Object.keys(expected.dataset.obsm), ...storedMore };
      return {
        nObs: expected.dataset.n_obs, obsColumns: Object.keys(expected.dataset.obs), modalityColumns: [], columns, unsKeys: [], colors: {}, cellucid: null,
        elements: Object.fromEntries(Object.keys(ELEMENT_SLOTS).map(slot => [slot, { '': stored[slot] ?? [] }])),
        analyses: {},
        inPlace: [],
      };
    },
    openedStore: () => opened,
    async writeInPlace(folder, save, options) {
      calls.push(['writeInPlace', folder.name, save.write.length, save.replace.length, save.remove.length, options.without.length]);
      return {
        written: save.write, replaced: save.replace, removed: save.remove, inPlace: [], changed: [], gone: [], files: new Map(), finishedEarlier: false,
        notes: [], mount: { saved: save.write.length },
      };
    },
    async writeAnnDataCopy(changes, options) {
      calls.push(['writeAnnDataCopy', changes.obs.map(change => change.name)]);
      calls.push(['geneSetColumns', changes.varAxis, changes.var.map(change => [change.name, [...change.column.values]])]);
      return copy(changes, options);
    },
  };
  const notices = [];
  const stop = provideAnnDataCopyAction({
    dispatcher,
    histories: { current: () => history },
    serializer: { writeShare: async () => ({ blob: new Blob(['a state file']) }) },
    state: { cellIdentity: null, varData: { fields: genes.map((key, i) => ({ key, path: `var/X/${i}` })) } },
    adapter: () => adapter,
    datasetFacts: () => ({ name: 'History golden', id: 'golden-id' }),
    sourceHandle: async () => handle,
    ask,
    // Keeping the folder's handle reads every file of it again: it ends a task later, after the save's last write.
    keepFolder: async (datasetId, folder) => {
      calls.push(['keepFolder', datasetId, folder.name]);
      await new Promise(resolve => setTimeout(resolve, 0));
      calls.push(['kept', notices.length]);
    },
    openedHere: () => here,
    // The page's computed data: no result's values here; it follows the file once a save changed it.
    computed: { statusOf: () => null, fileChanged: async (snapshot, { signal }) => calls.push(['fileChanged', snapshot, signal instanceof AbortSignal]) },
    createSpool: async () => { calls.push(['spool']); return spool; },
    download: (blob, name) => calls.push(['download', name, blob.size]),
    notifications: {
      warning: message => notices.push(['warning', message]),
      success: message => notices.push(['success', message]),
      error: message => notices.push(['error', message]),
      progress: () => 'n1', updateProgress: () => {}, complete: () => {}, fail: () => {}, dismiss: () => {}, reveal: () => {},
    },
    version: () => '0.9.7',
  });
  return { dispatcher, calls, notices, stop };
}

function copied() {
  return { bytes: 2, entries: 1, zip64: false, chunks: 1, layout: 'anndata', nObs: expected.dataset.n_obs, priorityOrder: false, notes: ['uns/odd was left out: a codec the browser lacks.'] };
}

/** A save dialog that hands back a writable recording what happens to it. */
function withDialog(calls, { pick = async () => null, same = false } = {}) {
  const writable = {
    async write(part) { calls.push(['file.write', part.size]); },
    async close() { calls.push(['file.close']); },
    async abort() { calls.push(['file.abort']); },
  };
  globalThis.showSaveFilePicker = async options => {
    calls.push(['dialog', options.suggestedName]);
    await pick();
    return { name: options.suggestedName, isSameEntry: async other => same && other === 'source-handle', createWritable: async () => writable };
  };
  return () => { delete globalThis.showSaveFilePicker; };
}

test('without a dialog (an agent, or a browser without one): a spool, downloaded once whole; the result says what was applied and left out', async () => {
  const { dispatcher, calls, notices, stop } = await page();
  const { outcome } = await dispatcher.dispatch('history.anndata.save', {}, { origin: 'host', host: 'python' });
  assert.equal(outcome.file, 'History golden with this state.zarr.zip');
  assert.equal(outcome.to, 'download');
  assert.equal(outcome.cells, expected.dataset.n_obs);
  assert.equal(outcome.step, 's13');
  assert.equal(outcome.applied, true);
  assert.deepEqual(outcome.rows.map(row => [row.name, row.status]), expected.apply.sequence[0].rows.map(row => [row.name, row.status]));
  assert.ok(outcome.left_out.includes('Active field: Presentation: not applied to the object.'));
  assert.ok(outcome.left_out.includes('uns/odd was left out: a codec the browser lacks.'));
  assert.deepEqual(calls.filter(([kind]) => kind.startsWith('spool') || kind === 'download'), [
    ['spool'], ['spool.write', 2], ['spool.finish'], ['download', 'History golden with this state.zarr.zip', 2],
  ]);
  assert.deepEqual(calls.find(([kind]) => kind === 'writeAnnDataCopy'),
    ['writeAnnDataCopy', ['cell_type', 'score', 'cell_type (merged)', 'cellucid_highlight__QC__Doublets']]);
  // Each row of the head the copy writes: its labels, fields, gene set and highlight, and its Marker genes result as scanpy keeps it.
  const written = expected.apply.sequence[0].rows.filter(row => row.status === 'write').length;
  assert.equal(written, 6);
  assert.match(notices.at(-1)[1], new RegExp(`^Saved History golden with this state\\.zarr\\.zip \\(2 B\\): ${written} changes applied, 3 items left out \\(see Details\\)\\.$`));
  stop();
});

test('a copy that fails: the spool\'s files are removed and nothing is downloaded', async () => {
  const { dispatcher, calls, stop } = await page({
    copy: async (changes, { sink }) => {
      await sink.write(new Blob(['partial']));
      throw new Error('The link failed.');
    },
  });
  await assert.rejects(dispatcher.dispatch('history.anndata.save', {}, { origin: 'host', host: 'r' }), /The link failed/);
  assert.deepEqual(calls.filter(([kind]) => kind.startsWith('spool') || kind === 'download'), [['spool'], ['spool.write', 7], ['spool.discard']]);
  stop();
});

test('the person\'s click: a new file in the save dialog, closed once whole; a cancel mid-copy aborts it, never closes it', async () => {
  {
    const { dispatcher, calls, stop } = await page();
    const restore = withDialog(calls);
    try {
      const { outcome } = await dispatcher.dispatch('history.anndata.save', { file: 'Annotated.zarr.zip' }, { origin: 'user' });
      assert.equal(outcome.to, 'file');
      assert.equal(outcome.file, 'Annotated.zarr.zip');
      assert.deepEqual(calls.filter(([kind]) => kind.startsWith('file') || kind === 'dialog' || kind.startsWith('spool')),
        [['dialog', 'Annotated.zarr.zip'], ['file.write', 2], ['file.close']]);
      assert.equal(calls[0][0], 'dialog', 'the dialog opens first, while the click lets the page open it');
    } finally {
      restore();
      stop();
    }
  }
  {
    const stopper = new AbortController();
    const { dispatcher, calls, notices, stop } = await page({
      copy: async (changes, { sink, signal }) => {
        await sink.write(new Blob(['first batch']));
        stopper.abort();
        await new Promise(resolve => setTimeout(resolve, 0));
        if (signal.aborted) throw signal.reason;
        return copied();
      },
    });
    const restore = withDialog(calls);
    try {
      await assert.rejects(dispatcher.dispatch('history.anndata.save', {}, { origin: 'user', signal: stopper.signal }), error => isCancellation(error));
      assert.deepEqual(calls.filter(([kind]) => kind.startsWith('file')), [['file.write', 11], ['file.abort']]);
      assert.deepEqual(notices, [], 'a cancel is no failure and no refusal');
    } finally {
      restore();
      stop();
    }
  }
});

test('the dialog closed without a name: nothing is written; the dataset\'s own file is refused', async () => {
  {
    const { dispatcher, calls, stop } = await page();
    globalThis.showSaveFilePicker = async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }); };
    try {
      await assert.rejects(dispatcher.dispatch('history.anndata.save', {}, { origin: 'user' }), error => isCancellation(error));
      assert.ok(!calls.some(([kind]) => kind === 'writeAnnDataCopy' || kind === 'spool'));
    } finally {
      delete globalThis.showSaveFilePicker;
      stop();
    }
  }
  {
    const { dispatcher, calls, notices, stop } = await page();
    const restore = withDialog(calls, { same: true });
    try {
      await assert.rejects(dispatcher.dispatch('history.anndata.save', {}, { origin: 'user' }), /That is the file this dataset is open from/);
      assert.ok(!calls.some(([kind]) => kind === 'writeAnnDataCopy' || kind.startsWith('file.')));
      assert.match(notices.at(-1)[1], /^That is the file this dataset is open from; a copy is always saved as a new file, so choose another name\.$/);
    } finally {
      restore();
      stop();
    }
  }
});

test('a gene set whose name a file cannot hold is refused in one sentence, before a byte is written', async () => {
  const { dispatcher, calls, notices, stop } = await page({ geneSets: [{ name: 'CD4+/CD8+ T', description: '', genes: ['CD3E'] }] });
  await assert.rejects(dispatcher.dispatch('history.anndata.save', {}, { origin: 'host', host: 'python' }), /The gene set "CD4\+\/CD8\+ T" cannot be saved in a file under that name/);
  assert.ok(!calls.some(([kind]) => kind === 'writeAnnDataCopy' || kind === 'download'));
  assert.deepEqual(calls.filter(([kind]) => kind.startsWith('spool')), [['spool'], ['spool.discard']]);
  assert.equal(notices.length, 1);
  stop();
});

test('the gene sets\' columns go to the frame of the gene axis the data mapping reads: var for X, raw.var for raw.X, marked by the gene list the page opened', async () => {
  const marks = (names, set) => names.map(gene => (set.includes(gene) ? 1 : 0));
  const onVar = await page();
  await onVar.dispatcher.dispatch('history.anndata.save', {}, { origin: 'host', host: 'python' });
  assert.deepEqual(onVar.calls.find(([kind]) => kind === 'geneSetColumns'),
    ['geneSetColumns', 'var', [['cellucid_gene_set__T_cell_markers', marks(expected.dataset.var_names, ['CD3E', 'NKG7'])]]]);
  onVar.stop();
  // The mapping reads raw.X: the page lists raw's genes, and the column is on raw.var.
  const rawGenes = expected.dataset.raw.var_names;
  const onRaw = await page({ mapping: value => ({ ...value, expression: 'raw' }), genes: rawGenes });
  const { outcome } = await onRaw.dispatcher.dispatch('history.anndata.save', {}, { origin: 'host', host: 'python' });
  assert.deepEqual(onRaw.calls.find(([kind]) => kind === 'geneSetColumns'),
    ['geneSetColumns', 'raw', [['cellucid_gene_set__T_cell_markers', marks(rawGenes, ['CD3E', 'NKG7'])]]]);
  assert.ok(!outcome.left_out.some(line => line.includes('gene_sets')));
  onRaw.stop();
  // A raw.var column of that name the dataset stores beside no set an apply wrote is its own; var's never counts there.
  const own = await page({ mapping: value => ({ ...value, expression: 'raw' }), genes: rawGenes, stored: { 'raw.var': ['cellucid_gene_set__T_cell_markers'] } });
  const kept = await own.dispatcher.dispatch('history.anndata.save', {}, { origin: 'host', host: 'python' });
  assert.deepEqual(own.calls.find(([kind]) => kind === 'geneSetColumns'), ['geneSetColumns', 'raw', []]);
  assert.ok(kept.outcome.left_out.includes('The gene set "T cell markers" has no raw.var column: the raw.var column "cellucid_gene_set__T_cell_markers" is the dataset\'s own.'));
  own.stop();
});

test('the file\'s name: the dataset\'s, ending .zarr.zip, nothing a file name cannot hold', () => {
  assert.equal(copyFileName('PBMC 3k'), 'PBMC 3k with this state.zarr.zip');
  assert.equal(copyFileName('a/b: c'), 'a_b_ c with this state.zarr.zip');
  assert.equal(copyFileName(null), 'Cellucid dataset with this state.zarr.zip');
  // A name given: kept when the input-format registry reads it as an AnnData Zarr in one ZIP, else the ending added.
  assert.equal(copyFileNamed('Annotated.zarr.zip'), 'Annotated.zarr.zip');
  assert.equal(copyFileNamed('Annotated'), 'Annotated.zarr.zip');
  assert.equal(copyFileNamed('Annotated.h5ad'), 'Annotated.h5ad.zarr.zip');
});

/** A browser that writes into a folder of this computer, as Chromium's page is (the pickers, a top frame, a file's move). */
function folderBrowser() {
  const given = { showOpenFilePicker: async () => [], showDirectoryPicker: async () => null, indexedDB: {}, FileSystemFileHandle: class { move() {} } };
  const before = Object.fromEntries(['top', ...Object.keys(given)].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, given, { top: globalThis });
  return () => {
    for (const [key, descriptor] of Object.entries(before)) {
      if (descriptor === undefined) delete globalThis[key];
      else Object.defineProperty(globalThis, key, descriptor);
    }
  };
}

/** The folder's handle: the browser's leave to write as `query` says, then as `request` answers. */
function folderHandle(calls, { query = 'prompt', request = 'granted' } = {}) {
  return {
    kind: 'directory',
    name: 'golden.zarr',
    queryPermission: async ({ mode }) => { calls.push(['queryPermission', mode]); return query; },
    requestPermission: async ({ mode }) => { calls.push(['requestPermission', mode]); return request; },
  };
}

test('a save into the folder is offered only where it can be: a browser that writes into a folder, a Zarr folder, its handle held', () => {
  const directory = { kind: 'directory', name: 'pbmc.zarr' };
  const source = opened => ({ openedStore: () => ({ format: 'zarr', layout: 'folder', zarrVersion: 3, interruptedSave: false, ...opened }) });
  // Firefox and Safari: no folder handles and no file move, a platform limit.
  const here = { here: true };
  assert.equal(folderOffer(source(), directory, here).reason, IN_PLACE_REASONS.browser);
  const restore = folderBrowser();
  try {
    assert.deepEqual(folderOffer(source(), directory, here), { reason: null, folder: directory, name: 'pbmc.zarr', interrupted: false });
    assert.equal(folderOffer(source({ format: 'mudata-zarr' }), directory, here).reason, null, 'a MuData Zarr folder too');
    assert.equal(folderOffer(source({ interruptedSave: true }), directory, here).interrupted, true);
    // A file, a ZIP, another format's folder, a served Zarr folder: no Zarr folder of this computer to add to.
    for (const opened of [{ format: 'h5ad', layout: 'file' }, { layout: 'zip' }, { format: 'tenx-outs' }]) {
      assert.equal(folderOffer(source(opened), directory, here).reason, IN_PLACE_REASONS.kind, JSON.stringify(opened));
    }
    assert.equal(folderOffer(source(), null, { here: false }).reason, IN_PLACE_REASONS.kind);
    // A folder given without its handle (a drop that gave none, a page in a frame).
    assert.equal(folderOffer(source(), null, here).reason, IN_PLACE_REASONS.handle);
    assert.equal(folderOffer(source(), { kind: 'file', name: 'pbmc.h5ad' }, here).reason, IN_PLACE_REASONS.handle);
  } finally {
    restore();
  }
});

test('a person saves into the folder: asked where, then what it does, then the browser\'s leave to write; the writer gets the plan\'s save', async () => {
  const restore = folderBrowser();
  try {
    const calls = [];
    const asked = [];
    const ask = {
      where: async offer => { asked.push(['where', offer]); return 'folder'; },
      intoFolder: async question => { asked.push(['intoFolder', question.folder, question.summary.adds.length]); },
    };
    const run = await page({ ask, handle: folderHandle(calls), calls });
    const { outcome } = await run.dispatcher.dispatch('history.anndata.save', {}, { origin: 'user' });
    assert.deepEqual(asked[0], ['where', { folder: 'golden.zarr', line: null, interrupted: false }]);
    assert.equal(asked[1][0], 'intoFolder');
    assert.ok(asked[1][2] > 0, 'it lists what it adds');
    const order = calls.map(([kind]) => kind).filter(kind => ['queryPermission', 'requestPermission', 'writeInPlace', 'fileChanged', 'keepFolder', 'writeAnnDataCopy'].includes(kind));
    assert.deepEqual(order, ['queryPermission', 'requestPermission', 'writeInPlace', 'fileChanged', 'keepFolder']);
    // The page follows the reader's mount as the save left it.
    const written = calls.find(([kind]) => kind === 'writeInPlace')[2];
    assert.deepEqual(calls.find(([kind]) => kind === 'fileChanged'), ['fileChanged', { saved: written }, true]);
    assert.deepEqual(calls.find(([kind]) => kind === 'requestPermission'), ['requestPermission', 'readwrite']);
    assert.deepEqual(calls.find(([kind]) => kind === 'keepFolder'), ['keepFolder', 'golden-id', 'golden.zarr']);
    // The handle is kept with what the folder holds now before the save says it is done: a reload then reopens it.
    assert.deepEqual(calls.find(([kind]) => kind === 'kept'), ['kept', run.notices.length - 1]);
    assert.equal(outcome.to, 'folder');
    assert.equal(outcome.file, 'golden.zarr');
    assert.equal(outcome.bytes, null);
    assert.equal(outcome.cells, expected.dataset.n_obs);
    // Said done naming the folder, how many it added and how many items were left out.
    const [, , writes, replaces] = calls.find(([kind]) => kind === 'writeInPlace');
    const [kind, said] = run.notices.at(-1);
    assert.equal(kind, 'success');
    assert.ok(writes - replaces > 0 && outcome.left_out.length > 0, 'the save adds and leaves out');
    assert.ok(['golden.zarr', `${writes - replaces} `, `${outcome.left_out.length} `].every(fact => said.includes(fact)), said);
    run.stop();
  } finally {
    restore();
  }
});

test('a save into the folder stops before it writes: the person cancels a question, or the browser does not allow writing', async () => {
  const restore = folderBrowser();
  try {
    // Cancel where: nothing is planned or written.
    {
      const calls = [];
      const run = await page({ ask: { where: async () => { throw cancelled('user', 'Nothing was saved.'); }, intoFolder: async () => {} }, handle: folderHandle(calls) });
      await assert.rejects(run.dispatcher.dispatch('history.anndata.save', {}, { origin: 'user' }), error => isCancellation(error));
      assert.ok(!run.calls.some(([kind]) => kind === 'readCopyTarget' || kind === 'writeInPlace' || kind === 'writeAnnDataCopy'));
      run.stop();
    }
    // Cancel what it does: nothing is written, no leave asked.
    {
      const calls = [];
      const run = await page({ ask: { where: async () => 'folder', intoFolder: async () => { throw cancelled('user', 'Nothing was saved.'); } }, handle: folderHandle(calls) });
      await assert.rejects(run.dispatcher.dispatch('history.anndata.save', {}, { origin: 'user' }), error => isCancellation(error));
      assert.deepEqual(calls, []);
      assert.ok(!run.calls.some(([kind]) => kind === 'writeInPlace'));
      assert.deepEqual(run.notices, [], 'a cancel is no failure and no refusal');
      run.stop();
    }
    // The browser refuses leave to write: refused in one sentence, nothing written.
    {
      const calls = [];
      const run = await page({ ask: { where: async () => 'folder', intoFolder: async () => {} }, handle: folderHandle(calls, { request: 'denied' }) });
      const refusal = await run.dispatcher.dispatch('history.anndata.save', {}, { origin: 'user' }).then(() => null, error => error);
      assert.ok(refusal instanceof ActionRefused && refusal.message.includes('golden.zarr'), String(refusal));
      assert.deepEqual(calls.map(([kind]) => kind), ['queryPermission', 'requestPermission']);
      assert.ok(!run.calls.some(([kind]) => kind === 'writeInPlace'));
      assert.equal(run.notices.at(-1)[1], refusal.message, 'the person is told the refusal');
      run.stop();
    }
    // Leave given already (asked on an earlier save): not asked again.
    {
      const calls = [];
      const run = await page({ ask: { where: async () => 'folder', intoFolder: async () => {} }, handle: folderHandle(calls, { query: 'granted' }) });
      await run.dispatcher.dispatch('history.anndata.save', {}, { origin: 'user' });
      assert.deepEqual(calls.map(([kind]) => kind), ['queryPermission']);
      run.stop();
    }
  } finally {
    restore();
  }
});

test('while the person is asked (where, the browser\'s file dialog, what a save into the folder does, its leave to write), the page waits on them, not on work: idle resolves', async () => {
  const restore = folderBrowser();
  const waits = [];
  const stopListening = onWaitingOnPerson(waiting => waits.push(waiting));
  try {
    for (const [into, expectedQuestions] of [['folder', ['where', 'into the folder', 'leave to write']], ['file', ['where', 'file dialog']]]) {
      const calls = [];
      // Each question is held open until the test answers it, as a person answers in their own time.
      const questions = [];
      let wake = () => {};
      const hold = (name, value) => new Promise(resolve => {
        questions.push({ name, answer: () => resolve(value) });
        wake();
      });
      const handle = { ...folderHandle(calls), requestPermission: () => hold('leave to write', 'granted') };
      const run = await page({ ask: { where: () => hold('where', into), intoFolder: () => hold('into the folder') }, handle, calls });
      const dialog = withDialog(calls, { pick: () => hold('file dialog') });
      try {
        const saved = run.dispatcher.dispatch('history.anndata.save', {}, { origin: 'user' });
        const ended = saved.then(() => null);
        const next = () => (questions.length > 0 ? Promise.resolve(questions.shift()) : Promise.race([
          new Promise(resolve => { wake = () => { wake = () => {}; resolve(questions.shift()); }; }),
          ended,
        ]));
        const asked = [];
        for (let question = await next(); question !== null; question = await next()) {
          // Asked: idle resolves in this turn of the page, the save not done.
          const idleNow = await Promise.race([run.dispatcher.idle().then(() => true), new Promise(resolve => setImmediate(() => resolve(false)))]);
          assert.equal(idleNow, true, `${into}: idle resolves while the person is asked ${question.name}`);
          assert.equal(waits.at(-1), true, `${into}: the page waits on the person while asked ${question.name}`);
          asked.push(question.name);
          question.answer();
        }
        assert.deepEqual(asked, expectedQuestions);
        assert.equal((await saved).outcome.to, into);
        assert.equal(waits.at(-1), false, `${into}: answered, the page waits on the person no more`);
      } finally {
        dialog();
        run.stop();
      }
    }
  } finally {
    stopListening();
    restore();
  }
});

test('an agent\'s save: asked of writes-file for a copy and of writes-dataset with what it does for the folder; in_place where it cannot be is refused with the line', async () => {
  const restore = folderBrowser();
  try {
    const questions = [];
    const confirmer = request => { questions.push([request.stage, request.confirm, request.detail]); return true; };
    {
      const run = await page({ handle: folderHandle([], { query: 'granted' }) });
      run.dispatcher.setConfirmer(confirmer);
      const { outcome } = await run.dispatcher.dispatch('history.anndata.save', { in_place: true }, { origin: 'agent', agent: 'Claude' });
      assert.equal(outcome.to, 'folder');
      const [stage, confirm, detail] = questions.at(-1);
      assert.deepEqual([stage, confirm], ['handler', 'writes-dataset']);
      // Asked naming the folder and how many elements it adds.
      const [, , writes, replaces] = run.calls.find(([kind]) => kind === 'writeInPlace');
      assert.ok(writes - replaces > 0 && detail.includes('golden.zarr') && detail.includes(`${writes - replaces} `), detail);
      run.stop();
    }
    {
      const run = await page({ handle: folderHandle([]) });
      run.dispatcher.setConfirmer(confirmer);
      const { outcome } = await run.dispatcher.dispatch('history.anndata.save', {}, { origin: 'agent', agent: 'Claude' });
      assert.equal(outcome.to, 'download');
      assert.deepEqual(questions.at(-1).slice(0, 2), ['handler', 'writes-file']);
      run.stop();
    }
    {
      const run = await page({ handle: 'source-handle', opened: { format: 'h5ad', layout: 'file', zarrVersion: null, interruptedSave: false } });
      run.dispatcher.setConfirmer(confirmer);
      await assert.rejects(run.dispatcher.dispatch('history.anndata.save', { in_place: true }, { origin: 'agent', agent: 'Claude' }), /Only a Zarr folder opened from this computer can be added to\./);
      assert.ok(!run.calls.some(([kind]) => kind === 'readCopyTarget'));
      run.stop();
    }
  } finally {
    restore();
  }
});

test('only an action that writes files and asks at its handler may ask of writes-dataset, with a sentence', async () => {
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const asked = [];
  dispatcher.setConfirmer(request => { asked.push(request.confirm); return true; });
  // Share writes a file, asked before it runs: it has nothing to ask at its handler.
  const stopShare = dispatcher.provide('history.share', async (params, ctx) => ctx.confirmDatasetWrite('It writes into a folder.'));
  await assert.rejects(dispatcher.dispatch('history.share', {}, { origin: 'agent', agent: 'Claude' }), /asks at its handler|writes no file it asks about at its handler/);
  stopShare();
  const stopSave = dispatcher.provide('history.anndata.save', async (params, ctx) => {
    await assert.rejects(ctx.confirmDatasetWrite(''), /one sentence/);
    await ctx.confirmDatasetWrite('It writes into the folder x.zarr.');
    return {};
  });
  await dispatcher.dispatch('history.anndata.save', { in_place: true }, { origin: 'agent', agent: 'Claude' });
  assert.equal(asked.at(-1), 'writes-dataset');
  // A person's own act is never asked.
  asked.length = 0;
  await dispatcher.dispatch('history.anndata.save', { in_place: true }, { origin: 'user' });
  assert.deepEqual(asked, []);
  stopSave();
});
