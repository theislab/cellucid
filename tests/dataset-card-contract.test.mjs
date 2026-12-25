/**
 * The Session panel's Dataset box describes the open dataset and nothing
 * else: every show rewrites it from that dataset alone, so nothing of an
 * earlier dataset is ever left in it, and nothing in it is cut mid-word.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  describeConversion,
  describeCopy,
  describeDetails,
  describeGraph,
  describeOrigin,
  describeRead,
  describeStorageFormat,
  initDatasetCard,
} from '../assets/js/app/ui/modules/dataset-card.js';
import { TransferLog } from '../assets/js/data/transfer-log.js';
import { describeAnnDataStorage } from '../assets/js/data/anndata-storage.js';
import { READ_IN_PARTS_INSTEAD } from '../assets/js/data/whole-read-notice.js';

/** A view whose timers wait to be run: the box redraws on its own clock. */
function fakeView() {
  return {
    performance,
    setTimeout: () => 1,
    clearTimeout() {},
    requestAnimationFrame: fn => fn(),
  };
}

function fakeDocument(view = fakeView()) {
  const documentOwner = {
    defaultView: view,
    createElement: tag => element(documentOwner, tag),
  };
  return documentOwner;
}

function element(ownerDocument, tag = 'div') {
  const listeners = new Map();
  const node = {
    tagName: tag.toUpperCase(),
    ownerDocument,
    hidden: false,
    dataset: {},
    attributes: new Map(),
    children: [],
    textContent: '',
    parentElement: null,
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    },
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    click() {
      listeners.get('click')?.();
    },
    appendChild(child) {
      this.children.push(child);
      child.parentElement = this;
      return child;
    },
    replaceChildren(...children) {
      this.children = [];
      for (const child of children) this.appendChild(child);
    },
    insertBefore(child, there) {
      child.remove();
      this.children.splice(this.children.indexOf(there), 0, child);
      child.parentElement = this;
      return child;
    },
    remove() {
      const siblings = this.parentElement?.children ?? [];
      if (siblings.includes(this)) siblings.splice(siblings.indexOf(this), 1);
      this.parentElement = null;
    },
    querySelector() {
      return header;
    },
  };
  const header = { attributes: new Map(), setAttribute(name, value) { this.attributes.set(name, value); } };
  return node;
}

/** No host is paced, and nothing is forgotten. */
const NO_PACE = { now: () => null, watch: () => () => {}, forget() {} };

function makeCard({ storage = null, mapping = null, log = new TransferLog({ console: null }), view = fakeView(), pace = NO_PACE, copyOf = () => null, openNewVersion = () => {} } = {}) {
  const documentOwner = fakeDocument(view);
  const make = () => element(documentOwner);
  const dom = {
    root: make(),
    spinner: make(),
    name: make(),
    summary: make(),
    cells: make(),
    genes: make(),
    maps: make(),
    origin: make(),
    conversion: make(),
    leftOut: make(),
    leftOutText: make(),
    leftOutNotes: make(),
    descriptionBlock: make(),
    description: make(),
    descriptionToggle: make(),
    copy: make(),
    copyText: make(),
    copyButton: make(),
    copyFacts: make(),
    read: make(),
    pace: make(),
    paceText: make(),
    paceForget: make(),
    details: make(),
    detailsList: make(),
  };
  const content = make();
  content.appendChild(dom.detailsList);
  const notices = [];
  const dismissed = [];
  const card = initDatasetCard({
    dom,
    describeStorage: () => storage,
    describeMapping: () => mapping,
    log,
    pace,
    copyOf,
    openNewVersion,
    notifications: {
      info: message => {
        notices.push(message);
        return `notice-${notices.length}`;
      },
      warning(message, options) {
        notices.push({ message, options });
        return `notice-${notices.length}`;
      },
      dismiss: notice => dismissed.push(notice),
    },
    opening: { active: false },
  });
  return { card, dom, notices, dismissed, log };
}

function identity(name, overrides = {}) {
  return {
    id: name.toLowerCase().replace(/\W+/g, '-'),
    name,
    description: '',
    stats: {
      n_cells: 560646,
      n_genes: 1800,
      n_obs_fields: 16,
      n_categorical_fields: 14,
      n_continuous_fields: 2,
      has_connectivity: true,
      n_edges: null,
    },
    embeddings: { default_dimension: 2, defaults: {}, items: {} },
    obs_fields: [],
    ...overrides,
  };
}

const ZARR_FOLDER = Object.freeze({
  format: 'zarr',
  zarrVersion: 2,
  layout: 'folder',
  remote: true,
  url: 'https://theislab.github.io/cellucid-datasets/anndata/suo.zarr/',
  name: 'suo.zarr',
  bytes: null,
  conversion: null,
});
const LOCAL_H5AD = Object.freeze({
  format: 'h5ad',
  zarrVersion: null,
  layout: 'file',
  remote: false,
  url: null,
  name: 'cells.h5ad',
  bytes: 1_260_000_000,
  conversion: null,
});
const NOT_READ = Object.freeze([
  'assays$RNA@scale.data (15 KB): Cellucid does not use it.',
  'commands (7.4 KB): Cellucid does not use it.',
]);
/** A Seurat object read once into this browser's storage (`describeAnnDataStorage`). */
const LOCAL_RDS = Object.freeze({
  format: 'rds',
  zarrVersion: null,
  layout: 'file',
  remote: false,
  url: null,
  name: 'pbmc_small.rds',
  bytes: 512_000,
  conversion: Object.freeze({ kept: 'opfs', persistent: true, whole: true, reused: false, notes: NOT_READ }),
});

test('where a dataset is read from is one short line', () => {
  assert.equal(describeStorageFormat(ZARR_FOLDER), 'Zarr v2 folder');
  assert.equal(describeStorageFormat({ ...ZARR_FOLDER, layout: 'zip', zarrVersion: 3 }), 'Zarr v3 ZIP');
  assert.equal(describeStorageFormat(LOCAL_H5AD), 'h5ad file');
  assert.equal(describeOrigin(ZARR_FOLDER), 'Zarr v2 folder · theislab.github.io');
  assert.equal(describeOrigin(LOCAL_H5AD), 'h5ad file · this computer');
  // A host program's viewer names the program, never its loopback address.
  assert.equal(describeOrigin({ ...LOCAL_H5AD, remote: true, url: 'http://127.0.0.1:8765/_cellucid/anndata/x.h5ad' }, 'R'), 'h5ad file · R');
  assert.equal(describeOrigin(null, 'Jupyter'), 'Jupyter');
  assert.equal(describeOrigin(null), '');
  assert.equal(describeRead({ bytes: 5_767_168, requests: 43 }, false), '5.5 MB read in 43 requests');
  assert.equal(describeRead({ bytes: 1024, requests: 1 }, true), 'Reading… 1.0 KB read in 1 request');
  // Against the file's size, when the host states it: what reading in parts saves.
  assert.equal(describeRead({ bytes: 12_582_912, requests: 90, total: 867_789_010 }, false), '12 MB of 828 MB read in 90 requests');
  assert.equal(describeRead({ bytes: 4096, requests: 2, total: 4096 }, false), '4.0 KB read in 2 requests', 'all of it: no "of"');
  assert.equal(describeGraph(null), 'None');
  assert.equal(describeGraph({ edges: null }), 'Present, counted when it is first drawn');
  assert.equal(describeGraph({ edges: 1234 }), '1.2K edges');
});

test('details list what the reader knows, links where there is an address', () => {
  const rows = describeDetails(
    identity('Suo', {
      source: { name: 'E-MTAB-11343', url: 'https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-11343' },
      citation: { text: 'Suo et al. 2022', url: 'https://doi.org/10.1126/science.abo0510' },
    }),
    ZARR_FOLDER,
    {
      genes: 1800,
      graph: { edges: null },
      embeddings: { shown: ['UMAP 2D', 'UMAP 3D'], dimensions: [2, 3], arrays: 5 },
      layers: [],
      raw: false,
      latent: 'scanvi',
      vectorFields: [],
    },
    2_000_000,
  );
  const byLabel = Object.fromEntries(rows.map(row => [row.label, row]));
  assert.deepEqual(Object.keys(byLabel), [
    'Source', 'Citation', 'File', 'Format', 'Read', 'Cells', 'Genes', 'Obs fields',
    'Embeddings', 'Layers', 'Raw', 'Neighbor graph', 'Latent space', 'Vector fields',
  ]);
  assert.equal(byLabel.Source.href, 'https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-11343');
  assert.equal(byLabel.Citation.href, 'https://doi.org/10.1126/science.abo0510');
  assert.equal(byLabel.File.href, ZARR_FOLDER.url);
  assert.equal(byLabel.Format.value, 'AnnData, Zarr v2 folder');
  assert.equal(byLabel.Cells.value, '560,646');
  assert.equal(byLabel['Obs fields'].value, '16 (14 categorical, 2 continuous)');
  assert.equal(byLabel.Embeddings.value, 'UMAP 2D, UMAP 3D (2 of 5 obsm arrays)');
  assert.equal(byLabel['Neighbor graph'].value, '2M edges');
  assert.equal(byLabel['Latent space'].value, 'scanvi');
  assert.equal(byLabel['Vector fields'].value, 'None');
});

test('details name the modality genes are read of, then the others, each with its cells where it does not hold every one', () => {
  const row = (modality, modalities) => describeDetails(identity('cells'), LOCAL_H5AD, {
    genes: 400, graph: null, embeddings: { shown: ['UMAP 2D'], arrays: 1 }, modality, modalities, layers: [], raw: false, latent: null, vectorFields: [],
  }).find(({ label }) => label === 'Modality')?.value;
  const sketch = { name: 'sketch', share: '300 of 2,000 cells' };
  const rna = { name: 'RNA', share: null };
  assert.equal(row('RNA', [sketch, rna]), 'RNA; also sketch (300 of 2,000 cells)');
  assert.equal(row('sketch', [sketch]), 'sketch (300 of 2,000 cells)');
  assert.equal(row(null, []), undefined, 'one feature space has none');
});

test('a file opened without a source of its own names no generic source', () => {
  const rows = describeDetails(identity('cells', { source: { name: 'AnnData (.h5ad)', filename: 'cells.h5ad' } }), LOCAL_H5AD, null);
  assert.equal(rows.some(row => row.label === 'Source'), false);
  assert.equal(rows.find(row => row.label === 'Size').value, '1.2 GB');
  assert.equal(rows.find(row => row.label === 'Read').value, 'From this computer; nothing is uploaded');
});

test('every show rewrites the box: nothing of an earlier dataset stays', () => {
  const log = new TransferLog({ console: null });
  const entry = log.begin({ key: ZARR_FOLDER.url, label: 'Suo', why: 'reading on demand' });
  log.record(ZARR_FOLDER.url, { bytes: 5_767_168, requests: 43, absolute: true });
  const harness = makeCard({ storage: ZARR_FOLDER, log });
  const { card, dom } = harness;
  assert.equal(dom.name.textContent, 'No dataset open');
  assert.equal(dom.root.dataset.state, 'empty');

  card.show(identity('Developing human immune system (Suo)', { description: 'Mapping the developing human immune system across organs' }), 'local-demo');
  assert.equal(dom.root.dataset.state, 'ready');
  assert.equal(dom.cells.textContent, '561K');
  assert.equal(dom.origin.textContent, 'Zarr v2 folder · theislab.github.io');
  assert.equal(dom.read.hidden, false);
  assert.match(dom.read.textContent, /(^|… )5\.5 MB read in 43 requests$/);
  assert.equal(dom.description.textContent, 'Mapping the developing human immune system across organs');
  log.finish(entry);

  card.showLoading('Opening cells.h5ad…');
  assert.equal(dom.root.dataset.state, 'loading');
  assert.equal(dom.spinner.hidden, false);
  assert.equal(dom.name.textContent, 'Opening cells.h5ad…');
  for (const part of ['summary', 'origin', 'conversion', 'descriptionBlock', 'read', 'details']) {
    assert.equal(dom[part].hidden, true, `${part} is hidden while a dataset opens`);
  }
  assert.equal(dom.detailsList.children.length, 0);

  card.showNone();
  assert.equal(dom.name.textContent, 'No dataset open');
  assert.equal(dom.spinner.hidden, true);
  assert.equal(dom.read.hidden, true);
});

test('a file read at an address with a query string (Google Drive) still has its read line', () => {
  const url = 'https://www.googleapis.com/drive/v3/files/1DDCowUuZ7PPFUSZsjvSqntWkYJMjf1Na?alt=media&supportsAllDrives=true';
  const storage = describeAnnDataStorage({ file: { url, size: 109_000_000 } }, { format: 'h5ad', layout: 'file', name: 'placenta_adata.h5ad' });
  // The box names the file by its address alone; the log keys it as read.
  assert.equal(storage.url, 'https://www.googleapis.com/drive/v3/files/1DDCowUuZ7PPFUSZsjvSqntWkYJMjf1Na');
  const log = new TransferLog({ console: null });
  log.begin({ key: url, label: 'placenta_adata', why: 'reading on demand' });
  log.record(url, { bytes: 1_900_000, requests: 22, absolute: true });
  const { card, dom } = makeCard({ storage, log });
  card.show(identity('placenta_adata'), 'link');
  assert.equal(dom.read.hidden, false);
  assert.match(dom.read.textContent, /(^|… )1\.8 MB read in 22 requests$/);
});

test('while the requests to the dataset\'s host are spaced apart the box says so on a line of its own, with Forget; the line keeps its room for that dataset once the spacing ends', () => {
  const url = 'https://zenodo.org/records/1/files/atlas.h5ad';
  const storage = { format: 'h5ad', layout: 'file', zarrVersion: null, name: 'atlas.h5ad', remote: true, url, bytes: 868e6, conversion: null, notes: [] };
  let paceMs = 0;
  let changed = () => {};
  const forgotten = [];
  const pace = {
    now: asked => (paceMs > 0 && asked === url
      ? { origin: 'https://zenodo.org', host: 'zenodo.org', paceMs, short: `Requests spaced ${paceMs} ms apart`, line: '', why: 'why it is spaced' }
      : null),
    watch: listener => { changed = listener; return () => {}; },
    forget: origin => { forgotten.push(origin); paceMs = 0; changed(); },
  };
  const { card, dom } = makeCard({ storage, pace });
  card.show(identity('Atlas'), 'remote');
  assert.equal(dom.pace.hidden, true, 'no pace, no line');
  // A pace learnt while the dataset is shown.
  paceMs = 700;
  changed();
  assert.equal(dom.pace.hidden, false);
  assert.equal(dom.paceText.textContent, 'Requests spaced 700 ms apart');
  assert.equal(dom.pace.title, 'why it is spaced');
  assert.equal(dom.pace.dataset.idle, 'false');
  // It follows the pace as it relaxes.
  paceMs = 350;
  changed();
  assert.equal(dom.paceText.textContent, 'Requests spaced 350 ms apart');
  // Forget: the host's pace is forgotten; the line stays in place, saying nothing.
  dom.paceForget.click();
  assert.deepEqual(forgotten, ['https://zenodo.org']);
  assert.equal(dom.pace.hidden, false);
  assert.equal(dom.pace.dataset.idle, 'true');
  // Pressed again with no pace, it forgets nothing.
  dom.paceForget.click();
  assert.deepEqual(forgotten, ['https://zenodo.org']);
  // Another dataset starts without the line.
  card.show(identity('Other'), 'remote');
  assert.equal(dom.pace.hidden, true);
  // A dataset on this computer never has one.
  paceMs = 700;
  const local = makeCard({ storage: { ...storage, remote: false, url: null }, pace });
  local.card.show(identity('Local'), 'file');
  assert.equal(local.dom.pace.hidden, true);
});

/** A copy as the box reads it (`data/link-copy.js` `UncheckedCopy`), whose host answers as a test says. */
function uncheckedCopy(more = {}) {
  const listeners = new Set();
  return {
    name: 'Atlas', host: 'zenodo.org', checkedAt: Date.now() - 3 * 86_400_000,
    state: 'unchecked', why: 'offline', refusal: null, checking: false, asked: 0,
    /** @type {Object} */ answer: {},
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    now(change) { Object.assign(this, change); for (const listener of [...listeners]) listener(); },
    async check() {
      this.asked++;
      this.now({ checking: true });
      await null;
      this.now({ checking: false, ...this.answer });
    },
    ...more,
    listeners,
  };
}

test('a dataset opened from this browser\'s copy says in one line that it was not checked against its host, with Check; once it is the same version the line goes and keeps its room', async () => {
  let copy = uncheckedCopy();
  const { card, dom, notices } = makeCard({ copyOf: () => copy });
  card.show(identity('Atlas'), 'link');
  assert.equal(dom.copy.hidden, false);
  assert.equal(dom.copyText.textContent, 'Not checked against zenodo.org');
  assert.equal(dom.copyButton.textContent, 'Check');
  // When it was checked last, and why it is not now, is behind the (i).
  assert.match(dom.copyFacts.textContent, /^This computer is offline, so this browser's copy is open: the version zenodo\.org had 3 days ago\./);
  assert.equal(dom.copy.title, dom.copyFacts.textContent);
  // Nothing was heard to a person's Check: it is answered, not left looking unpressed.
  dom.copyButton.click();
  assert.deepEqual([dom.copyButton.textContent, dom.copyButton.disabled], ['Checking…', true]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual([dom.copyButton.textContent, dom.copyButton.disabled], ['Check', false]);
  assert.deepEqual(notices, ['This computer is offline. This browser\'s copy stays open.']);
  // The host refuses it now: said behind the (i), with the host's own sentence.
  copy.now({ why: 'answer', refusal: new Error('zenodo.org has nothing at this address any more.') });
  assert.match(dom.copyFacts.textContent, /zenodo\.org has nothing at this address any more\./);
  assert.equal(dom.copyText.textContent, 'Not checked against zenodo.org');
  // The same version: nothing left to say, in silence.
  copy.now({ state: 'same' });
  assert.deepEqual([dom.copy.hidden, dom.copy.dataset.idle, dom.copyFacts.textContent, notices.length], [false, 'true', '', 1]);
  // Another dataset starts without the line, and the copy before is not heard any more.
  const before = copy;
  copy = null;
  card.show(identity('Other'), 'link');
  assert.deepEqual([dom.copy.hidden, dom.copyFacts.textContent, before.listeners.size], [true, '', 0]);
});

test('a host\'s new version is told once, and opened only when the person says so', () => {
  const copy = uncheckedCopy();
  let opened = 0;
  let shown = copy;
  const { card, dom, notices, dismissed } = makeCard({ copyOf: () => shown, openNewVersion: () => { opened++; } });
  card.show(identity('Atlas'), 'link');
  copy.now({ state: 'changed' });
  assert.equal(dom.copyText.textContent, 'Changed at zenodo.org');
  assert.equal(dom.copyButton.textContent, 'Open new version');
  assert.match(dom.copyFacts.textContent, /^zenodo\.org has another version now\. What is open, and all that is computed on it, is of this browser's copy/);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].message, 'Atlas changed at zenodo.org since this browser kept it. The earlier version stays open.');
  assert.equal(opened, 0);
  dom.copyButton.click();
  notices[0].options.action.run();
  assert.deepEqual([opened, copy.asked], [2, 0]);
  // Shown again (its facts refreshed), it is not told again; with another dataset shown, the notice goes.
  card.show(identity('Atlas'), 'link');
  assert.equal(notices.length, 1);
  shown = null;
  card.show(identity('Other'), 'link');
  assert.deepEqual(dismissed, ['notice-1']);
});

test('the copy\'s line stays in one row: where the host\'s name does not fit, the line says it without', () => {
  const copy = uncheckedCopy({ host: 'cellxgene-census-public-us-west-2.s3.amazonaws.com' });
  const { card, dom } = makeCard({ copyOf: () => copy });
  Object.defineProperties(dom.copy, { clientWidth: { value: 30 }, scrollWidth: { get: () => dom.copyText.textContent.length } });
  card.show(identity('Atlas'), 'link');
  assert.equal(dom.copyText.textContent, 'Kept copy, not checked');
  assert.match(dom.copy.title, /cellxgene-census-public-us-west-2\.s3\.amazonaws\.com/);
  assert.ok([copy, { ...copy, state: 'changed' }].every(each => describeCopy(each).short.length <= 22));
});

test('a long description folds to two lines with More', () => {
  const { card, dom } = makeCard({ storage: LOCAL_H5AD });
  card.show(identity('Atlas', { description: 'x '.repeat(100) }), 'local-user');
  assert.equal(dom.descriptionToggle.hidden, false);
  assert.equal(dom.description.dataset.folded, 'true');
  dom.descriptionToggle.click();
  assert.equal(dom.description.dataset.folded, 'false');
  assert.equal(dom.descriptionToggle.textContent, 'Less');
});

test('a dataset read once into this browser says it was read whole and where it is kept, in one line', () => {
  assert.equal(describeConversion(null), '');
  assert.equal(describeConversion(LOCAL_H5AD), '', 'an AnnData file has no such line');
  assert.equal(describeConversion(LOCAL_RDS), "Read whole once (it cannot be read in parts), kept in this browser's storage for next time");
  const tab = { ...LOCAL_RDS, conversion: { kept: 'opfs', persistent: false, whole: true, reused: false, notes: [] } };
  assert.equal(describeConversion(tab), "Read whole once (it cannot be read in parts), into this browser's storage for this tab");
  const reused = { ...LOCAL_RDS, conversion: { kept: 'opfs', persistent: true, whole: true, reused: true, notes: [] } };
  assert.equal(describeConversion(reused), "Opened from this browser's storage, read whole on an earlier open");
  const memory = { ...LOCAL_RDS, conversion: { kept: 'memory', persistent: false, whole: true, reused: false, notes: NOT_READ } };
  assert.equal(describeConversion(memory), 'Read whole once (it cannot be read in parts), into memory for this tab');
  const structure = { ...LOCAL_RDS, conversion: { kept: 'opfs', persistent: true, whole: false, reused: false, notes: [] } };
  assert.equal(describeConversion(structure), "Structure read once (arrays read in place), kept in this browser's storage for next time");
  // The format is named as it is; the line above says how it was read.
  assert.equal(describeStorageFormat(LOCAL_RDS), 'R object (.rds)');
  assert.equal(describeOrigin(LOCAL_RDS), 'R object (.rds) · this computer');
});

test('the details of a converted dataset say how it was read, where it is kept and what reads in parts', () => {
  const rows = describeDetails(identity('pbmc_small', { source: { name: 'R object (.rds)', filename: 'pbmc_small.rds' } }), LOCAL_RDS, null);
  const byLabel = Object.fromEntries(rows.map(row => [row.label, row]));
  assert.deepEqual(Object.keys(byLabel).slice(0, 7), ['File', 'Format', 'Size', 'Read', 'Kept', 'Read in parts', 'Cells']);
  assert.equal(byLabel.Format.value, 'R object (.rds)');
  assert.equal(byLabel.Read.value, 'Whole, once, from start to end (it cannot be read in parts), from this computer; nothing is uploaded');
  assert.equal(byLabel.Kept.value, "In this browser's storage (the origin-private file system) until it is removed (Session › Stored › Manage…) or the browser needs the room");
  assert.equal(byLabel['Read in parts'].value, READ_IN_PARTS_INSTEAD);

  const remote = { ...LOCAL_RDS, remote: true, url: 'https://ftp.ncbi.nlm.nih.gov/geo/series/pbmc_small.rds' };
  const remoteRows = describeDetails(identity('pbmc_small'), remote, null);
  assert.equal(remoteRows.find(row => row.label === 'Read').value, 'Whole, once, from start to end (it cannot be read in parts), from ftp.ncbi.nlm.nih.gov');

  const reused = describeDetails(identity('pbmc_small'), { ...LOCAL_RDS, conversion: { kept: 'opfs', persistent: true, whole: true, reused: true, notes: [] } }, null);
  assert.equal(reused.find(row => row.label === 'Kept').value, "In this browser's storage (the origin-private file system) until it is removed (Session › Stored › Manage…) or the browser needs the room; read when it was first opened, not again");

  const tab = describeDetails(identity('pbmc_small'), { ...LOCAL_RDS, conversion: { kept: 'opfs', persistent: false, whole: true, reused: false, notes: [] } }, null);
  assert.equal(tab.find(row => row.label === 'Kept').value, "In this browser's storage (the origin-private file system) until this tab closes");

  const memory = describeDetails(identity('pbmc_small'), { ...LOCAL_RDS, conversion: { kept: 'memory', persistent: false, whole: true, reused: false, notes: [] } }, null);
  assert.equal(memory.find(row => row.label === 'Kept').value, 'In memory until this tab closes: this browser gives this page no storage (as in a private window), or its storage gave no answer in time');

  // A folder of several matrices: which file each one is of, as Data mapping names it.
  const several = describeDetails(identity('study'), { ...LOCAL_RDS, conversion: { ...LOCAL_RDS.conversion, matrices: [{ matrix: 'X', file: 'x.matrix.mtx' }, { matrix: 'layer:raw', file: 'x.raw.mtx' }] } }, null);
  assert.equal(several.find(row => row.label === 'Matrices').value, "X is x.matrix.mtx; layers['raw'] is x.raw.mtx");

  // An uncompressed R file: its structure read, its arrays in place; nothing to read in parts instead.
  const structure = describeDetails(identity('pbmc_small'), { ...LOCAL_RDS, conversion: { kept: 'opfs', persistent: true, whole: false, reused: false, notes: [] } }, null);
  assert.equal(structure.find(row => row.label === 'Read').value, 'Its structure once, its arrays in place, from this computer; nothing is uploaded');
  assert.equal(structure.some(row => row.label === 'Read in parts'), false);

  // An AnnData file has none of these rows.
  const plain = describeDetails(identity('cells'), LOCAL_H5AD, null);
  assert.equal(plain.some(row => ['Kept', 'Read in parts', 'Matrices'].includes(row.label)), false);
});

test('the box shows the conversion line, and how much was not read with each part and its reason behind the (i), and drops both for the next dataset', () => {
  const harness = makeCard({ storage: LOCAL_RDS });
  const { card, dom } = harness;
  card.show(identity('pbmc_small'), 'local-user');
  assert.equal(dom.conversion.hidden, false);
  assert.equal(dom.conversion.textContent, "Read whole once (it cannot be read in parts), kept in this browser's storage for next time");
  assert.equal(dom.origin.textContent, 'R object (.rds) · this computer');
  const leftOut = () => [dom.leftOut.hidden, dom.leftOutText.textContent, dom.leftOutNotes.children.map(line => [line.tagName, line.textContent])];
  assert.deepEqual(leftOut(), [false, '2 parts not read', NOT_READ.map(note => ['LI', note])]);

  // Where it is kept, on the line's attributes (what tests and tools read, whatever the words).
  assert.deepEqual({ ...dom.conversion.dataset }, { kept: 'opfs', persistent: 'true', reused: 'false' });

  card.showLoading('Opening cells.h5ad…');
  assert.equal(dom.conversion.hidden, true);
  assert.equal(dom.conversion.textContent, '');
  assert.deepEqual({ ...dom.conversion.dataset }, {});
  assert.deepEqual(leftOut(), [true, '', []]);
});

test('a dataset kept in memory for its tab says so on the line\'s attributes', () => {
  const { card, dom } = makeCard({ storage: { ...LOCAL_RDS, conversion: Object.freeze({ ...LOCAL_RDS.conversion, kept: 'memory', persistent: false }) } });
  card.show(identity('pbmc_small'), 'local-user');
  assert.deepEqual({ ...dom.conversion.dataset }, { kept: 'memory', persistent: 'false', reused: 'false' });
});

/** A view whose timers and frames run when the test says. */
function steppedView() {
  const timers = [];
  const frames = [];
  return {
    performance,
    setTimeout(fn) { timers.push(fn); return timers.length; },
    clearTimeout(handle) { timers[handle - 1] = null; },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length; },
    cancelAnimationFrame(handle) { frames[handle - 1] = null; },
    runTimers() { for (const fn of timers.splice(0)) fn?.(); },
    runFrames() { for (const fn of frames.splice(0)) fn?.(); },
  };
}

test('a read redraw queued when the box is destroyed posts nothing', () => {
  const log = new TransferLog({ console: null });
  log.begin({ key: ZARR_FOLDER.url, label: 'Suo', why: 'reading on demand' });
  log.record(ZARR_FOLDER.url, { bytes: 1024, requests: 1, absolute: true });
  const view = steppedView();
  const { card, notices } = makeCard({ storage: ZARR_FOLDER, log, view });
  card.show(identity('Suo'), 'local-demo');
  // A read is retried: the box redraws on its next frame.
  log.retrying(ZARR_FOLDER.url, 'a request did not complete');
  view.runTimers();
  // The frame is queued; the box is destroyed before it runs.
  card.destroy();
  view.runFrames();
  assert.deepEqual(notices, [], 'no "Retrying a read" notice outlives the box');
});

/**
 * A view on a clock the test moves: a timer runs when the clock reaches it,
 * and the frame it asks for right after it, as a browser runs them.
 */
function clockedView() {
  let now = 0;
  const timers = [];
  const frames = [];
  return {
    performance: { now: () => now },
    setTimeout(fn, delay = 0) {
      timers.push({ fn, at: now + Math.max(0, delay) });
      return timers.length;
    },
    clearTimeout(handle) {
      if (timers[handle - 1] !== undefined) timers[handle - 1].fn = null;
    },
    requestAnimationFrame(fn) {
      frames.push(fn);
      return frames.length;
    },
    cancelAnimationFrame(handle) { frames[handle - 1] = null; },
    get now() { return now; },
    /** Move the clock to `time`, running each timer due by then, and its frame, in order. */
    advanceTo(time) {
      for (;;) {
        const due = timers.filter(timer => timer.fn !== null && timer.at <= time)
          .sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        now = due.at;
        const fn = due.fn;
        due.fn = null;
        fn();
        for (const frame of frames.splice(0)) frame?.();
      }
      now = time;
    },
  };
}

test('"Reading…" ends one window after the last bytes, wherever the redraws fall', () => {
  const RECEIVING = 1500;
  const log = new TransferLog({ console: null });
  log.begin({ key: ZARR_FOLDER.url, label: 'Suo', why: 'reading on demand' });
  const view = clockedView();
  const { card, dom } = makeCard({ storage: ZARR_FOLDER, log, view });
  card.show(identity('Suo'), 'local-demo');
  const arrive = (bytes, at) => {
    view.advanceTo(at);
    log.record(ZARR_FOLDER.url, { bytes, requests: 1, absolute: true });
    // The log stamps arrivals on the page's clock; here that is the view's.
    log.entryFor(ZARR_FOLDER.url).lastArrivalAt = at;
  };
  arrive(1024, 0);
  view.advanceTo(0);
  assert.match(dom.read.textContent, /^Reading… /);
  // Bytes arrive just after each redraw that leaves "Reading…" up.
  arrive(2048, 10);
  view.advanceTo(RECEIVING + 5);
  assert.match(dom.read.textContent, /^Reading… /, 'bytes arrived 1495 ms ago');
  arrive(4096, RECEIVING + 6);
  const last = RECEIVING + 6;
  view.advanceTo(last + RECEIVING - 1);
  assert.match(dom.read.textContent, /^Reading… /, 'within the window of the last bytes');
  view.advanceTo(last + RECEIVING);
  assert.equal(dom.read.textContent, '4.0 KB read in 1 request', 'the plain total once the last bytes are a window old');
  card.destroy();
});
