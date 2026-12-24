/**
 * "Save AnnData with this state…" from the History ⋯ menu
 * (`app/history/anndata-copy-save.js`): after a category renamed, a field a
 * notebook pushed, a highlight and a gene set, the menu item, reached by the
 * keyboard, writes a new Cellucid-ready AnnData `.zarr.zip`, read back here
 * with the app's own opener:
 *
 * - obs: the category renamed in its column, the field as a column, the
 *   highlight as a boolean column (by original position: the copy keeps the
 *   file's rows);
 * - var: the gene set as a boolean column; uns: the gene set by name, and
 *   `history_applied` naming the step shown, `package: 'web'`;
 * - where the browser gives the page a save dialog (Chromium), the file is
 *   the one it names (a private file here, the dialog stubbed with it);
 *   elsewhere a download;
 * - read by anndata and cellucid-python's `history_applied` too, when this
 *   machine has the Python environment (`tests/helpers/anndata-copy-python.mjs`).
 *
 * And a cancel while the copy's bytes are being written (its job's Cancel):
 * the file's writable is aborted, never closed, and nothing is said to be
 * saved. A MuData dataset is saved as a Cellucid-ready MuData, the
 * highlight on its global obs and PAGA by a modality's own clusters in
 * that modality's `uns`, as scanpy run on the modality writes it. What Compute made (clusters and an embedding
 * computed here by the real actions) is in the copy under its keys, value
 * for value, with the record of each result, and nothing is computed for
 * the copy. Of a file whose text is pandas' own strings (as anndata writes
 * every index with pandas 3), the trajectory's results are written as of
 * its twin whose text is plain: the same values, indexed by the object's
 * own names.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './helpers/test.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openPhoneSheet, openCollapsedPanels } from './helpers/panels.mjs';
import { takeSteps, waitForHistory } from './helpers/state-history.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { removeUnpacked, unpackedCorpus } from './helpers/formats-corpus.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { act, installComputed } from './helpers/computed.mjs';
import { TRAJECTORY_FIXTURE, TRAJECTORY_NULLABLE_TEXT_FIXTURE, TRAJECTORY_RUNS } from './helpers/compute-first-class.mjs';
import { copyElements, nextSaveEnd, saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-anndata-copy`;

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function openDataset(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openPhoneSheet(page);
  await waitForHistory(page);
  await page.locator('#state-section').evaluate(section => { section.open = true; });
}

/** A categorical obs field of the open dataset, its first category, and two genes. */
async function datasetFacts(page) {
  return page.evaluate(async () => {
    const state = window._cellucidState;
    await state.whenGenesListed();
    const index = state.obsData.fields.findIndex(field => field?.kind === 'category' && field._isUserDefined !== true);
    const field = await state.ensureFieldLoaded(index, { silent: true });
    const two = state.varData.fields.filter(gene => gene?._isUserDefined !== true).slice(0, 2);
    // The genes as the viewer names them, and their var rows (the matrix column each reads).
    const genes = two.map(gene => gene.key);
    const rows = two.map(gene => Number(/\/(\d+)$/.exec(gene.path)[1]));
    return { field: field.key, category: String(field.categories[0]), nObs: state.cellIdentity.nOriginal, genes, rows };
  });
}

/** Rename a category, push a field, highlight cells, save a gene set: the state the copy holds. */
async function takeTheSteps(page, facts) {
  const score = Array.from({ length: facts.nObs }, (_, cell) => cell / 4);
  const picked = Array.from({ length: Math.min(40, facts.nObs) }, (_, i) => 2 * i);
  await takeSteps(page, [
    ['category.rename', { field: { source: 'obs', key: facts.field }, category: facts.category, name: 'Renamed in Cellucid' }],
    ['field.push', { key: 'pushed_score', kind: 'continuous', categories: null, n_obs: facts.nObs, cells: null, values: score }, { origin: 'host', host: 'python' }],
    ['highlight.cells', { cells: picked, label: 'Picked', page: 'QC' }],
    ['gene-set.save', { name: 'Markers', description: 'Two genes', genes: facts.genes }],
  ]);
  return { score, picked };
}

/** Open the History ⋯ menu, choose the item and Save in its dialog, with the keyboard. */
async function chooseSave(page) {
  const button = page.locator('#history-menu-btn');
  await expect(button).toBeEnabled();
  await button.focus();
  await page.keyboard.press('Enter');
  const item = page.getByRole('menuitem', { name: 'Save AnnData with this state…' });
  await expect(item).toBeVisible();
  await item.focus();
  await page.keyboard.press('Enter');
  // Where: a dataset that is no folder of this computer is saved as a new file, chosen already; Save has focus.
  const where = page.locator('dialog.save-anndata-dialog[open]');
  await expect(where.getByRole('radio', { name: 'As a new file (.zarr.zip)' })).toBeChecked();
  await expect(where.getByRole('button', { name: 'Save', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
}

/**
 * Stub the save dialog: it hands back a file of this origin's private
 * storage (`real`) or a writable that records what is done to it and holds
 * its first write until `window.__releaseCopyWrite()` is called.
 */
async function stubSaveDialog(page, { real }) {
  await page.evaluate(async useReal => {
    window.__copyWritable = [];
    window.showSaveFilePicker = async ({ suggestedName }) => {
      window.__copyWritable.push(['dialog', suggestedName]);
      if (useReal) {
        const directory = await navigator.storage.getDirectory();
        return directory.getFileHandle(suggestedName, { create: true });
      }
      let release = null;
      const held = new Promise(resolve => { release = resolve; });
      window.__releaseCopyWrite = () => release();
      return {
        name: suggestedName,
        isSameEntry: async () => false,
        createWritable: async () => ({
          write: async part => { window.__copyWritable.push(['write', part.size]); await held; },
          close: async () => { window.__copyWritable.push(['close']); },
          abort: async () => { window.__copyWritable.push(['abort']); },
        }),
      };
    };
  }, real);
}

/** Open a copy's bytes with the app's opener and read what the spec checks. */
async function readCopy(page, base64, facts) {
  return page.evaluate(async ({ base64, facts }) => {
    const { openDatasetStore } = await import('/assets/js/data/anndata/open.js');
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const { root } = await openDatasetStore({ source: { file: new File([bytes], 'copy.zarr.zip') } }, { decodedChunkCacheBytes: 64 * 1024 * 1024 });
    await root.load();
    const obs = root.get('obs');
    const position = obs.get('cellucid_original_position');
    const order = position === null ? null : Array.from(await position.read(), Number);
    const byOriginal = values => {
      const out = new Array(values.length);
      for (let row = 0; row < values.length; row++) out[order === null ? row : order[row]] = values[row];
      return out;
    };
    const renamed = obs.get(facts.field);
    const highlight = byOriginal(Array.from(await obs.get('cellucid_highlight__QC__Picked').read(), Number));
    const score = byOriginal(Array.from(await obs.get('pushed_score').read()));
    const varSet = Array.from(await root.get('var/cellucid_gene_set__Markers').read(), Number);
    const cellucid = root.get('uns/cellucid');
    const geneSet = cellucid.get('gene_sets/Markers');
    return {
      layout: root.attrs['encoding-type'],
      columns: obs.attrs['column-order'],
      categories: Array.from(await renamed.get('categories').read()),
      highlight,
      score,
      varSet,
      geneSet: { genes: Array.from(await geneSet.get('genes').read()), origin: await geneSet.get('origin').read(), pulled: await geneSet.get('pulled_from').read() },
      applied: JSON.parse(await cellucid.get('history_applied').read()),
      id: await cellucid.get('id').read(),
    };
  }, { base64, facts });
}

test('saved from the History menu: labels, a field, a highlight and a gene set in a new .zarr.zip, read back', async ({ page, browserName }, testInfo) => {
  const errors = observeProductErrors(page);
  await openDataset(page);
  const facts = await datasetFacts(page);
  const { score, picked } = await takeTheSteps(page, facts);
  const head = await page.evaluate(() => window._cellucidHistories.current().active.headId);

  // Chromium gives the page a save dialog: stubbed with a private file. The others download.
  const dialog = browserName === 'chromium';
  if (dialog) await stubSaveDialog(page, { real: true });
  const downloaded = dialog ? null : page.waitForEvent('download');
  const ended = await nextSaveEnd(page);
  await chooseSave(page);
  expect(await ended(), 'the save ended without a failure').toBeNull();
  const saved = page.locator('.notification', { hasText: /Saved .* with this state\.zarr\.zip/ });
  await expect(saved).toHaveCount(1);
  let base64;
  let name;
  if (dialog) {
    ({ base64, name } = await page.evaluate(async () => {
      const [, suggested] = window.__copyWritable[0];
      const directory = await navigator.storage.getDirectory();
      const file = await (await directory.getFileHandle(suggested)).getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await directory.removeEntry(suggested);
      return { base64: btoa(text), name: suggested };
    }));
  } else {
    const download = await downloaded;
    name = await expectDownloadNamed(download, / with this state\.zarr\.zip$/);
    base64 = (await readFile(await download.path())).toString('base64');
  }
  expect(name).toMatch(/ with this state\.zarr\.zip$/);
  const copy = await readCopy(page, base64, facts);
  expect(copy.layout).toBe('anndata');
  expect(copy.categories[0]).toBe('Renamed in Cellucid');
  expect(copy.columns.slice(-2)).toEqual(['pushed_score', 'cellucid_highlight__QC__Picked']);
  expect(copy.highlight).toEqual(Array.from({ length: facts.nObs }, (_, cell) => (picked.includes(cell) ? 1 : 0)));
  expect(copy.score).toEqual(score.map(value => Math.fround(value)));
  expect(copy.varSet.flatMap((value, row) => (value === 1 ? [row] : []))).toEqual([...facts.rows].sort((a, b) => a - b));
  expect(copy.geneSet).toEqual({ genes: facts.genes, origin: 'session', pulled: 'viewer' });
  expect(copy.applied).toHaveLength(1);
  expect(copy.applied[0]).toMatchObject({
    step: head, package: 'web', columns: ['pushed_score', 'cellucid_highlight__QC__Picked'], session: null,
    renamed: [{ kind: 'category', column: facts.field, from: facts.category, to: 'Renamed in Cellucid' }],
  });
  expect(copy.applied[0].session_sha256).toMatch(/^[0-9a-f]{64}$/);

  // The same bytes as anndata and cellucid-python read them.
  if (PYTHON_SKIP === false) {
    const file = testInfo.outputPath('copy.zarr.zip');
    await writeFile(file, Buffer.from(base64, 'base64'));
    const read = python(String.raw`
import json, sys
import anndata, zarr
from cellucid import history_applied
case = json.load(sys.stdin)
adata = anndata.read_zarr(zarr.storage.ZipStore(case["path"], mode="r"))
applied = history_applied(adata)
print(json.dumps({
  "n_obs": int(adata.n_obs),
  "categories": [str(c) for c in adata.obs[case["field"]].cat.categories],
  "picked": [int(i) for i, v in enumerate(adata.obs["cellucid_highlight__QC__Picked"].to_numpy()) if bool(v)],
  "score": [float(v) for v in adata.obs["pushed_score"].to_numpy()],
  "var_set": [i for i, v in enumerate(adata.var["cellucid_gene_set__Markers"].to_numpy()) if bool(v)],
  "gene_sets": {k: list(v["genes"]) for k, v in adata.uns["cellucid"]["gene_sets"].items()},
  "applied": [{"step": a["step"], "package": a["package"]} for a in applied],
}))
`, { path: file, field: facts.field });
    // anndata reads the file's rows: the copy keeps a priority-ordered file's order, so compare as sets.
    expect(read.n_obs).toBe(facts.nObs);
    expect(read.categories[0]).toBe('Renamed in Cellucid');
    expect(read.picked.length).toBe(picked.length);
    expect(read.score.slice().sort((a, b) => a - b)).toEqual(score.map(value => Math.fround(value)).sort((a, b) => a - b));
    expect(read.var_set).toEqual([...facts.rows].sort((a, b) => a - b));
    expect(read.gene_sets).toEqual({ Markers: facts.genes });
    expect(read.applied).toEqual([{ step: head, package: 'web' }]);
  }
  expect(errors).toEqual([]);
});

test('a MuData dataset is saved as a Cellucid-ready MuData, the highlight on its global obs, PAGA by a modality\'s clusters in the modality', async ({ page, browserName }) => {
  const errors = observeProductErrors(page);
  const made = [];
  try {
    await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
    await openCollapsedPanels(page);
    await chooseFiles(page.locator('#user-data-file-input'), await unpackedCorpus('mudata', 'mudata-0.4.1', 'citeseq-subset.h5mu', made));
    await expect(page.locator('#dataset-name')).toHaveText(/citeseq/i);
    // The MuData's own history (the sample's is retired once it is shown).
    await page.waitForFunction(() => /citeseq/i.test(window._cellucidHistories?.current()?.snapshot?.().dataset?.name ?? '')
      && window._cellucidHistories.current().active != null);
    await page.locator('#state-section').evaluate(section => { section.open = true; });
    const nObs = await page.evaluate(() => window._cellucidState.cellIdentity.nOriginal);
    const picked = [0, 3, 5];
    await takeSteps(page, [['highlight.cells', { cells: picked, label: 'Picked', page: 'QC' }],
      ['compute.neighbors', { use_rep: 'rna:X_umap', n_neighbors: 10 }], ['compute.paga', { groups: 'rna:leiden', graph: 'connectivities' }]]);
    const dialog = browserName === 'chromium';
    if (dialog) await stubSaveDialog(page, { real: true });
    const downloaded = dialog ? null : page.waitForEvent('download');
    const ended = await nextSaveEnd(page);
    await chooseSave(page);
    expect(await ended(), 'the save ended without a failure').toBeNull();
    await expect(page.locator('.notification', { hasText: /Saved .*\.zarr\.zip/ })).toHaveCount(1);
    let base64;
    if (dialog) {
      base64 = await page.evaluate(async () => {
        const [, suggested] = window.__copyWritable[0];
        const directory = await navigator.storage.getDirectory();
        const bytes = new Uint8Array(await (await (await directory.getFileHandle(suggested)).getFile()).arrayBuffer());
        await directory.removeEntry(suggested);
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      });
    } else {
      base64 = (await readFile(await (await downloaded).path())).toString('base64');
    }
    const copy = await page.evaluate(async base64 => {
      const { openDatasetStore } = await import('/assets/js/data/anndata/open.js');
      const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
      const { root } = await openDatasetStore({ source: { file: new File([bytes], 'copy.zarr.zip') } }, { decodedChunkCacheBytes: 64 * 1024 * 1024 });
      await root.load();
      const stored = await import('/assets/js/data/anndata/write/copy-target.js');
      const target = await stored.readCopyTarget(root, ['cellucid_highlight__QC__Picked']);
      const groups = await root.get('mod').get('rna').get('uns').get('paga').get('groups').read();
      return {
        mudata: root.modalities?.length > 0,
        highlight: Array.from(target.columns.cellucid_highlight__QC__Picked.values),
        applied: JSON.parse(target.cellucid.history_applied).map(record => record.package),
        paga: { rna: target.elements.uns.rna.filter(key => key === 'paga' || key.endsWith('_sizes')).sort(), root: target.elements.uns[''].includes('paga'), groups: String(groups) },
      };
    }, base64);
    expect(copy.mudata).toBe(true);
    expect(copy.paga).toEqual({ rna: ['leiden_sizes', 'paga'], root: false, groups: 'leiden' });
    expect(copy.highlight).toEqual(Array.from({ length: nObs }, (_, cell) => (picked.includes(cell) ? 1 : 0)));
    expect(copy.applied).toEqual(['web']);
    expect(errors).toEqual([]);
  } finally {
    await removeUnpacked(made);
  }
});

test('what Compute made is in the copy under its keys, with the record of each result, and nothing is computed for the copy', async ({ page, browserName }) => {
  const errors = observeProductErrors(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  // A file a person picks (300 cells; it stores a neighbor graph, `connectivities`).
  await chooseFiles(page.locator('#user-data-file-input'), path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'data-mapping-full.h5ad'));
  await waitForHistory(page, { dataset: 'data-mapping-full' });
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await installComputed(page);
  // Clusters and an embedding computed from the file's own graph, and what the page holds of each.
  const here = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const leiden = (await getActions().dispatch('compute.leiden', { graph: 'connectivities' })).outcome;
    const umap = (await getActions().dispatch('compute.umap', { graph: 'connectivities', maxiter: 30 })).outcome;
    const adapter = window.computedSpec.adapter;
    const keyIn = (outcome, slot) => outcome.arrays.find(array => array.slot === slot).key;
    const column = await adapter.computedRead(leiden.result, { slot: 'obs', key: keyIn(leiden, 'obs'), modality: null });
    const embedding = await adapter.computedRead(umap.result, { slot: 'obsm', key: keyIn(umap, 'obsm'), modality: null });
    // What is computed from now on (a result finished with how it was made), counted.
    window.computedFinished = 0;
    const finish = adapter.computedFinish.bind(adapter);
    adapter.computedFinish = (write, said) => {
      if (said?.made !== undefined) window.computedFinished += 1;
      return finish(write, said);
    };
    return {
      leiden: { id: leiden.result, key: keyIn(leiden, 'obs'), record: keyIn(leiden, 'uns'), arrays: leiden.arrays, categories: column.literals.categories, codes: Array.from(column.parts.codes) },
      umap: { id: umap.result, key: keyIn(umap, 'obsm'), record: keyIn(umap, 'uns'), arrays: umap.arrays, values: Array.from(embedding.parts.values) },
    };
  });
  await whenActionsDone(page);

  const bytes = await saveAnnDataCopy(page, browserName);
  const copy = await page.evaluate(async ({ base64, leiden, umap }) => {
    const { openDatasetStore } = await import('/assets/js/data/anndata/open.js');
    const stored = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const { root } = await openDatasetStore({ source: { file: new File([stored], 'copy.zarr.zip') } }, { decodedChunkCacheBytes: 64 * 1024 * 1024 });
    await root.load();
    const obs = root.get('obs');
    const position = obs.get('cellucid_original_position');
    const order = position === null ? null : Array.from(await position.read(), Number);
    const original = row => (order === null ? row : order[row]);
    const column = obs.get(leiden);
    const codes = Array.from(await column.get('codes').read(), Number);
    const embedding = root.get(`obsm/${umap}`);
    const coordinates = await embedding.read();
    return {
      encoding: column.attrs['encoding-type'],
      categories: Array.from(await column.get('categories').read()),
      // Each cell's cluster and coordinates, by original position.
      codes: codes.reduce((out, code, row) => { out[original(row)] = code; return out; }, []),
      shape: Array.from(embedding.shape),
      values: codes.reduce((out, _code, row) => { out[original(row) * 2] = coordinates[row * 2]; out[original(row) * 2 + 1] = coordinates[row * 2 + 1]; return out; }, []),
      record: JSON.parse(await root.get('uns/cellucid/computed').read()).map(({ id, method, keys }) => ({ id, method, keys })),
      finished: window.computedFinished,
    };
  }, { base64: bytes.toString('base64'), leiden: here.leiden.key, umap: here.umap.key });
  expect(copy.encoding).toBe('categorical');
  expect(copy.categories).toEqual(here.leiden.categories);
  expect(copy.codes).toEqual(here.leiden.codes);
  expect(copy.shape).toEqual([300, 2]);
  expect(copy.values).toEqual(here.umap.values);
  // Each result written, with every element of it the file holds (its column or array, and its uns record).
  const keysOf = result => result.arrays.map(array => `${array.slot}/${array.key}`).sort();
  expect(copy.record.map(entry => ({ ...entry, keys: [...entry.keys].sort() })).sort((a, b) => (a.method < b.method ? -1 : 1))).toEqual([
    { id: here.leiden.id, method: 'leiden', keys: keysOf(here.leiden) },
    { id: here.umap.id, method: 'umap', keys: keysOf(here.umap) },
  ]);
  const [leidenRecord, umapRecord] = await copyElements(page, bytes, [{ slot: 'uns', key: here.leiden.record }, { slot: 'uns', key: here.umap.record }]);
  expect(leidenRecord?.encoding).toBe('dict');
  expect(umapRecord?.encoding).toBe('dict');
  expect(copy.finished).toBe(0);
  expect(errors).toEqual([]);
});

/**
 * Open a trajectory file a person picks, run the trajectory's computations
 * on it, save the copy and read what each wrote: the values, and the names
 * its frames are indexed by and its waypoints are.
 */
async function trajectoryCopy(page, browserName, file) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', file));
  await waitForHistory(page, { dataset: file.replace(/\.h5ad$/, '') });
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  const keys = [];
  for (const run of TRAJECTORY_RUNS) {
    // The trends follow the pseudotime the file stores (one lineage) over X, which both files hold (one holds raw too).
    const outcome = await act(page, run.type, run.type === 'compute.gene-trends' ? { ...run.params, pseudotime: 'dpt_pseudotime', matrix: 'X' } : run.params);
    expect(outcome.refused, `${run.type} runs on ${file}`).toBeUndefined();
    keys.push(...outcome.arrays.map(({ slot, key }) => ({ slot, key })));
  }
  await whenActionsDone(page);
  const bytes = await saveAnnDataCopy(page, browserName);
  const elements = await page.evaluate(async ({ base64, keys }) => {
    const { openDatasetStore } = await import('/assets/js/data/anndata/open.js');
    const stored = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const { root } = await openDatasetStore({ source: { file: new File([stored], 'copy.zarr.zip') } }, { decodedChunkCacheBytes: 64 * 1024 * 1024 });
    await root.load();
    const textOf = async node => Array.from(await (node.kind === 'group' ? node.get('values') : node).read());
    const valuesOf = async node => {
      const read = await node.read();
      return ArrayBuffer.isView(read) || Array.isArray(read) ? Array.from(read, value => (typeof value === 'bigint' || Number.isNaN(value) ? String(value) : value)) : String(read);
    };
    /** Every array below a node, by its path; a data frame's index as its names, however its text is stored. */
    const below = async (node, at = '') => {
      if (node.kind === 'array') return [[at, await valuesOf(node)]];
      if (node.attrs['encoding-type'] === 'nullable-string-array') return [[at, await textOf(node)]];
      return (await Promise.all(node.keys().map(key => below(node.get(key), `${at}/${key}`)))).flat();
    };
    const out = { obs: await textOf(root.get('obs/_index')), var: await textOf(root.get('var/_index')), elements: {}, encodings: {} };
    for (const { slot, key } of keys) {
      const node = root.get(`${slot.replace('.', '/')}/${key}`);
      out.elements[`${slot}/${key}`] = await below(node);
      const index = node.kind === 'group' ? node.get('_index') : null;
      if (index !== null) out.encodings[`${slot}/${key}`] = index.attrs['encoding-type'];
    }
    return out;
  }, { base64: bytes.toString('base64'), keys });
  return { bytes, ...elements };
}

test('the trajectory of a file whose text is pandas\' own strings is computed and copied as of its twin of plain text', async ({ page, browserName }, testInfo) => {
  test.setTimeout(360_000);
  const errors = observeProductErrors(page);
  const plain = await trajectoryCopy(page, browserName, TRAJECTORY_FIXTURE);
  const nullable = await trajectoryCopy(page, browserName, TRAJECTORY_NULLABLE_TEXT_FIXTURE);
  expect(nullable.obs).toEqual(plain.obs);
  expect(nullable.var).toEqual(plain.var);
  expect(Object.keys(nullable.elements)).toEqual(Object.keys(plain.elements));
  for (const key of Object.keys(plain.elements)) expect(nullable.elements[key], key).toEqual(plain.elements[key]);
  // A data frame of the cells or of the genes is indexed as the object's own axis is.
  const frames = Object.keys(plain.encodings);
  expect(frames.some(key => key.startsWith('obsm/')) && frames.some(key => key.startsWith('varm/'))).toBe(true);
  for (const key of frames) expect([plain.encodings[key], nullable.encodings[key]], key).toEqual(['string-array', 'nullable-string-array']);
  const indexOf = (copy, key) => Object.fromEntries(copy.elements[key])['/_index'];
  for (const key of frames) expect(indexOf(nullable, key), key).toEqual(key.startsWith('obsm/') ? nullable.obs : nullable.var);
  const [waypoints] = Object.keys(plain.elements).filter(key => key.includes('waypoints'));
  expect(nullable.elements[waypoints][0][1].every(name => nullable.obs.includes(name))).toBe(true);
  expect(errors).toEqual([]);

  if (PYTHON_SKIP === false) {
    const file = testInfo.outputPath('nullable.zarr.zip');
    await writeFile(file, nullable.bytes);
    const read = python(`
import json, sys
import anndata, zarr
given = json.load(sys.stdin)
adata = anndata.read_zarr(zarr.storage.ZipStore(given["file"], mode="r"))
frames = [(slot, key) for slot in ("obsm", "varm") for key, value in getattr(adata, slot).items() if hasattr(value, "columns")]
print(json.dumps({"n": adata.n_obs, "frames": [[f"{slot}/{key}", bool(getattr(adata, slot)[key].index.equals(adata.obs_names if slot == "obsm" else adata.var_names))] for slot, key in frames]}))
`, { file });
    expect(read.n).toBe(nullable.obs.length);
    expect(read.frames.filter(([, same]) => !same)).toEqual([]);
    expect(read.frames.map(([key]) => key)).toEqual(expect.arrayContaining(frames));
  }
});
