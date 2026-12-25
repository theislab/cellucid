#!/usr/bin/env node
/**
 * Write the case table of the AnnData round-trip matrix,
 * `tests/fixtures/anndata-round-trip.json`: what every writer of an AnnData
 * (the browser's copy, the save into the opened folder, the highlighted
 * cells' `.h5ad`, cellucid-python's and cellucid-r's applies, both
 * `prepare` writers) must write from every input, and what every reader
 * (the web app, anndata, zarr-python, scanpy, mudata, a SingleCellExperiment's
 * and a Seurat object's accessors, anndataR) must read back. Each
 * repository's driver runs the cases its writers and readers can
 * (`driver`), in the tier the case names.
 *
 * The cases are a product of axes with the rules of which apply where, not a
 * list: the input formats are `data/input-formats.js`'s (every format a
 * reader opens; one that is refused has no case); the computed elements are
 * the golden history's (`history-golden.expected.json` `computed.elements`,
 * every element of every method and structure, which
 * `tests/compute-methods-contract.test.mjs` ties to `METHODS` and
 * `computed-structures.json`); the sessions are the three goldens
 * `scripts/generate-history-golden.mjs` makes. A method, structure or format
 * added later joins every case its axis takes with no edit here.
 *
 * Nothing a case expects is written by hand. A case applies a prefix of a
 * golden's apply sequence (each step one writer's share of it), and its
 * expectation (`expectations`) is the golden projected through that prefix:
 * each element the object then holds, where its values are in the golden's
 * expected (`from`), a categorical's categories after the prefix's relabels,
 * and the elements a later apply took off (`absent`); for a subsample, the
 * plan's rows with each user field's and highlight's cells counted over the
 * open cells. A drive reads values from the golden, never from this table.
 *
 * A case whose cell is an open defect names it (`open`: the known-regressions
 * entry or the finding, and what in the case it holds back); a driver runs
 * it and asserts that part fails, so a fix that turns it green says to drop
 * the mark.
 *
 *   node scripts/generate-round-trip-cases.mjs           # write the table
 *   node scripts/generate-round-trip-cases.mjs --check   # exit 1 when it is stale
 *
 * `node scripts/sync-shared-files.mjs` runs it and copies the table into
 * cellucid-python and cellucid-r. The input files it names are written by
 * `scripts/generate-round-trip-inputs.py` and `.R` (`made`).
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { INPUT_FORMATS } from '../assets/js/data/input-formats.js';
import { priorityPositions } from '../assets/js/data/anndata/priority-layout.js';
import { highlightColumn, uniqueColumnName } from '../assets/js/app/history/model.js';
import { categoryLabelText } from '../assets/js/app/history/model.js';
import { ANALYSIS_RECORDS } from '../assets/js/app/analysis/shared/analysis-records.js';
import { GROUPINGS } from '../assets/js/data/anndata/structure-homes.js';
import { valuesAtStep, openHistoryFile } from '../assets/js/app/session/history-file.js';
import { structuresDocument } from '../assets/js/app/compute/structures.js';
import { latentRepresentation, unrankedLatents } from '../assets/js/app/utils/field-roles.js';
import { relativePath } from './lib/relative-path.mjs';
import { wasStarted } from './lib/started.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROUND_TRIP_CASES_PATH = path.join(ROOT, 'tests', 'fixtures', 'anndata-round-trip.json');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures');

/** The goldens a case applies: each session and its expected reading (`generate-history-golden.mjs`). */
const SESSIONS = Object.freeze({
  golden: { session: 'history-golden.cellucid-session', expected: 'history-golden.expected.json' },
  mudata: { session: 'history-golden-mudata.cellucid-session', expected: 'history-golden-mudata.expected.json' },
  categoricals: { session: 'history-golden-categoricals.cellucid-session', expected: 'history-golden-categoricals.expected.json' },
});

/** What an input holds of its dataset: every element an AnnData file holds, and what each other layout can. */
const HOLDS = Object.freeze({
  anndata: dataset => ['X', 'obs_names', 'var_names', ...Object.keys(dataset.obs).map(key => `obs/${key}`), ...Object.keys(dataset.var ?? {}).map(key => `var/${key}`), ...Object.keys(dataset.obsm ?? {}).map(key => `obsm/${key}`)],
  // Loom keeps a column's labels as text: its categories' order is not kept.
  loom: dataset => ['X', 'obs_names', 'var_names', ...Object.keys(dataset.obs).map(key => `obs/${key}:labels`)],
  // Cell Ranger and Xenium keep the counts, the barcodes and the features.
  matrix: () => ['X', 'obs_names', 'var_names'],
  mudata: dataset => ['obs_names', ...Object.keys(dataset.obs).map(key => `obs/${key}`), ...Object.keys(dataset.obsm ?? {}).map(key => `obsm/${key}`), ...Object.keys(dataset.mod).map(name => `mod/${name}`)],
  r: dataset => ['X', 'obs_names', 'var_names', ...Object.keys(dataset.obs).map(key => `obs/${key}`), ...Object.keys(dataset.var ?? {}).map(key => `var/${key}`), ...Object.keys(dataset.obsm ?? {}).map(key => `obsm/${key}`)],
  rNoEmbedding: dataset => ['X', 'obs_names', 'var_names', ...Object.keys(dataset.obs).map(key => `obs/${key}`), ...Object.keys(dataset.var ?? {}).map(key => `var/${key}`)],
});

/** The cells of every chunk boundary a writer must cross: a matrix stored in chunks of 128 cells and 16 genes. */
const CHUNKS = Object.freeze({ cells: 128, genes: 16 });

/**
 * Every input, by the format of `input-formats.js` it is: the dataset it is
 * made of, its layout and how its matrix is stored, the file it is under
 * `tests/fixtures/round-trip/`, and who writes it (`made`: the Python or R
 * input generator). A source (served, a host with byte ranges) is a file
 * here reached another way. The large store is a sample dataset's, read
 * where its repository is.
 */
const INPUTS = Object.freeze({
  'h5ad': { format: 'h5ad', layout: 'file', dataset: 'golden', matrix: 'csr', holds: 'anndata', fixture: 'golden.h5ad', made: 'python' },
  'h5ad-raw': { format: 'h5ad', layout: 'file', dataset: 'golden', matrix: 'csr', raw: true, holds: 'anndata', fixture: 'golden-raw.h5ad', made: 'python' },
  'zarr2-folder': { format: 'zarr', layout: 'folder', zarr: 2, dataset: 'golden', matrix: 'dense', chunks: CHUNKS, holds: 'anndata', fixture: 'golden.v2.zarr', made: 'python' },
  'zarr3-folder': { format: 'zarr', layout: 'folder', zarr: 3, dataset: 'golden', matrix: 'csr', chunks: CHUNKS, holds: 'anndata', fixture: 'golden.v3.zarr', made: 'python' },
  'zarr2-zip': { format: 'zarr', layout: 'zip', zarr: 2, dataset: 'golden', matrix: 'csr', holds: 'anndata', fixture: 'golden.v2.zarr.zip', made: 'python' },
  'zarr3-zip': { format: 'zarr', layout: 'zip', zarr: 3, dataset: 'golden', matrix: 'csc', holds: 'anndata', fixture: 'golden.v3.zarr.zip', made: 'python' },
  'zarr-ready': { format: 'zarr', layout: 'zip', zarr: 2, dataset: 'golden', matrix: 'csr', order: 'priority', holds: 'anndata', prepared: ['obs/cellucid_original_position', 'obs/total_counts', 'uns/cellucid', 'uns/title'], fixture: 'golden-ready.zarr.zip', made: 'python', dataset_id: 'history_golden', dataset_name: 'History golden' },
  'h5ad-neighbors': { format: 'h5ad', layout: 'file', dataset: 'golden', matrix: 'csr', graph: ['obsp/connectivities', 'obsp/distances', 'uns/neighbors'], holds: 'anndata', fixture: 'golden-neighbors.h5ad', made: 'python' },
  'loom': { format: 'loom', layout: 'file', dataset: 'golden', holds: 'loom', fixture: 'golden.loom', made: 'python' },
  'tenx-h5': { format: 'tenx-h5', layout: 'file', dataset: 'golden', holds: 'matrix', fixture: 'golden.h5', made: 'python' },
  'tenx-outs': { format: 'tenx-outs', layout: 'folder', dataset: 'golden', holds: 'matrix', fixture: 'golden-outs', made: 'python' },
  'xenium-outs': { format: 'xenium-outs', layout: 'folder', dataset: 'golden', holds: 'matrix', fixture: 'golden-xenium', made: 'python' },
  'spatialdata-folder': { format: 'spatialdata', layout: 'folder', zarr: 3, dataset: 'golden', matrix: 'csr', holds: 'anndata', fixture: 'golden-spatialdata.zarr', made: 'python' },
  'mtx': { format: 'mtx', layout: 'folder', dataset: 'golden', holds: 'matrix', fixture: 'golden-mtx', made: 'python' },
  'h5mu': { format: 'h5mu', layout: 'file', dataset: 'mudata', holds: 'mudata', fixture: 'golden-mudata.h5mu', made: 'python' },
  'mudata-zarr-folder': { format: 'mudata-zarr', layout: 'folder', dataset: 'mudata', holds: 'mudata', fixture: 'golden-mudata.zarr', made: 'python' },
  'mudata-zarr-zip': { format: 'mudata-zarr', layout: 'zip', dataset: 'mudata', holds: 'mudata', fixture: 'golden-mudata.zarr.zip', made: 'python' },
  'categoricals-h5ad': { format: 'h5ad', layout: 'file', dataset: 'categoricals', matrix: 'csr', holds: 'anndata', fixture: 'golden-categoricals.h5ad', made: 'python' },
  'categoricals-zarr2-folder': { format: 'zarr', layout: 'folder', zarr: 2, dataset: 'categoricals', matrix: 'csr', holds: 'anndata', fixture: 'golden-categoricals.v2.zarr', made: 'python' },
  'rds-seurat': { format: 'rds', layout: 'file', dataset: 'golden', class: 'Seurat', holds: 'r', fixture: 'golden.seurat.rds', made: 'r' },
  'rds-sce': { format: 'rds', layout: 'file', dataset: 'golden', class: 'SingleCellExperiment', holds: 'r', fixture: 'golden.sce.rds', made: 'r' },
  'rds-se': { format: 'rds', layout: 'file', dataset: 'golden', class: 'SummarizedExperiment', holds: 'rNoEmbedding', fixture: 'golden.se.rds', made: 'r' },
  'rds-sce-neighbors': { format: 'rds', layout: 'file', dataset: 'golden', class: 'SingleCellExperiment', graph: ['obsp/connectivities', 'uns/neighbors'], holds: 'r', fixture: 'golden-neighbors.sce.rds', made: 'r' },
  'rda-sce': { format: 'rda', layout: 'file', dataset: 'golden', class: 'SingleCellExperiment', holds: 'r', fixture: 'golden.rda', made: 'r' },
  'rds-mudata-sce': { format: 'rds', layout: 'file', dataset: 'mudata', class: 'SingleCellExperiment', holds: 'mudata', fixture: 'golden-mudata.sce.rds', made: 'r' },
  'rds-mudata-seurat': { format: 'rds', layout: 'file', dataset: 'mudata', class: 'Seurat', holds: 'mudata', fixture: 'golden-mudata.seurat.rds', made: 'r' },
  'categoricals-rds-seurat': { format: 'rds', layout: 'file', dataset: 'categoricals', class: 'Seurat', holds: 'r', fixture: 'golden-categoricals.seurat.rds', made: 'r' },
  'categoricals-rds-sce': { format: 'rds', layout: 'file', dataset: 'categoricals', class: 'SingleCellExperiment', holds: 'r', fixture: 'golden-categoricals.sce.rds', made: 'r' },
  // The same files reached as a person reaches them otherwise.
  'served-python': { format: 'h5ad', layout: 'file', source: 'served', server: 'cellucid-python', of: 'h5ad' },
  'served-r': { format: 'rds', layout: 'file', source: 'served', server: 'cellucid-r', of: 'rds-sce' },
  'remote': { format: 'zarr', layout: 'zip', source: 'remote', of: 'zarr2-zip' },
  // A real size, once, alone: the largest sample dataset, cloned for the run.
  'suo': { format: 'zarr', layout: 'folder', zarr: 2, source: 'store', store: 'cellucid-datasets:suo', heavy: true },
});

/** The writers, each with its repository, whether it applies a golden's history (`applies`), the inputs it takes and the formats it writes. */
const WRITERS = Object.freeze({
  copy: { repository: 'cellucid', applies: true, writes: ['zarr2-zip'], takes: () => true },
  // An apply (in place, Python's, R's) runs a golden, so it takes the inputs a golden runs on; the large store is also
  // saved into in place, after a run the driver makes on it.
  'in-place': { repository: 'cellucid', applies: true, writes: ['same-folder'], takes: id => INPUTS[id].layout === 'folder' && ['zarr', 'mudata-zarr'].includes(INPUTS[id].format) && INPUTS[id].order !== 'priority' && (sessionOf(id) !== null || INPUTS[id].heavy === true) },
  'cell-export': { repository: 'cellucid', applies: false, writes: ['h5ad'], takes: id => INPUTS[id].dataset === 'golden' && INPUTS[id].source === undefined },
  // The packages' applies refuse an object whose cells are in a stored order (a Cellucid-ready store's priority order).
  python: { repository: 'cellucid-python', applies: true, writes: ['h5ad', 'zarr2', 'zarr3', 'h5mu'], takes: id => ['h5ad', 'zarr', 'h5mu', 'mudata-zarr'].includes(INPUTS[id].format) && INPUTS[id].source === undefined && INPUTS[id].order !== 'priority' && sessionOf(id) !== null },
  r: { repository: 'cellucid-r', applies: true, writes: ['rds'], takes: id => ['rds', 'rda'].includes(INPUTS[id].format) && INPUTS[id].source === undefined && sessionOf(id) !== null },
  'prepare-py': { repository: 'cellucid-python', applies: false, writes: ['h5ad', 'zarr2', 'zarr3', 'zarr-zip', 'h5mu'], takes: id => ['h5ad', 'zarr', 'h5mu', 'mudata-zarr'].includes(INPUTS[id].format) && INPUTS[id].source === undefined && INPUTS[id].order !== 'priority' },
  'prepare-r': { repository: 'cellucid-r', applies: false, writes: ['zarr2', 'mudata-zarr'], takes: id => ['rds', 'rda'].includes(INPUTS[id].format) && INPUTS[id].source === undefined && INPUTS[id].class !== 'SummarizedExperiment' },
});

function isMudataInput(id) {
  return INPUTS[id].dataset === 'mudata' || ['h5mu', 'mudata-zarr'].includes(INPUTS[id].format);
}

/** The readers, each with the repository whose driver runs it and what it is, concretely. */
const READERS = Object.freeze({
  web: { repository: 'cellucid', means: 'openDatasetStore presents every element; uns[\'cellucid\'] read; a restored session finds every result stored' },
  anndata: { repository: 'cellucid-python', means: 'read_h5ad / read_zarr / read_h5mu; each element equals the expected' },
  zarr: { repository: 'cellucid-python', means: 'zarr-python opens every array, with and without consolidated metadata' },
  scanpy: { repository: 'cellucid-python', means: 'each element\'s scanpy calls run (computed-structures.json consumers)' },
  mudata: { repository: 'cellucid-python', means: 'mudata reads each modality; each element equals the expected' },
  sce: { repository: 'cellucid-r', means: 'reducedDim, colPair, rowData, metadata, altExp give each element in its home (computed-structures.json r.sce); validObject' },
  seurat: { repository: 'cellucid-r', means: 'Embeddings, Loadings, Graphs, Misc, [[ give each element in its home (r.seurat); validObject; the Seurat calls run (consumers)' },
  anndataR: { repository: 'cellucid-r', means: 'anndataR::read_h5ad / read_zarr as SingleCellExperiment and as Seurat; each element in its home' },
});

/**
 * Which readers read what a writer writes from an input: the web reads
 * every file, anndata and scanpy every AnnData, mudata a MuData, zarr-python
 * a Zarr store, anndataR an AnnData file; an R object is read by its own
 * accessors (its class's) and by the web.
 */
function readersOf(writer, input) {
  const mudata = isMudataInput(input);
  const r = writer === 'r';
  if (r) return ['web', INPUTS[input].class === 'Seurat' ? 'seurat' : 'sce'];
  // anndataR reads an AnnData; a MuData it does not.
  const anndataReaders = ['web', 'anndata', 'scanpy', ...(mudata ? ['mudata'] : ['anndataR'])];
  if (writer === 'in-place' || writer === 'copy' || writer === 'prepare-r') return [...anndataReaders, 'zarr'];
  if (writer === 'cell-export') return ['web', 'anndata', 'scanpy'];
  return anndataReaders;
}

/** The driver that runs a case: the writer's repository when it reads what it wrote itself, else the web's cross-language driver. */
function driverOf(steps, readers) {
  const repositories = new Set([...steps.map(step => WRITERS[step.writer].repository), ...readers.map(reader => READERS[reader].repository)]);
  if (repositories.size === 1 && repositories.has('cellucid')) return 'cellucid:node';
  if (repositories.size === 1) return [...repositories][0];
  return 'cellucid:cross-language';
}

// ---------------------------------------------------------------------------
// Expectations: a golden projected through a prefix of its apply sequence

/** Each element of a golden's result keys, with the method and result that wrote it. */
function resultsByKey(expected) {
  const byKey = new Map();
  for (const result of expected.computed?.results ?? []) {
    for (const key of result.keys) byKey.set(key, [...(byKey.get(key) ?? []), result]);
  }
  return byKey;
}

/** A categorical column relabeled: each label in its place, two that read alike merged in the place of the first. */
function relabeled(categories, from, to) {
  const labels = categories.map(label => (label === from ? to : label));
  return [...new Set(labels)];
}

/**
 * The elements the object holds after each entry of `expected`'s apply
 * sequence, applied one after another on the dataset: `[{entry, elements,
 * absent}]`. Its own columns carry their relabels (`categories`), a column
 * renamed moves under its new name; a computed element is the golden's
 * value of the result that wrote it (`from`: `computed.elements`, or
 * `computed.replaced` / `computed.removed` of the result an apply replaced
 * or took off), its categories relabeled as the rows relabel the column, a
 * table's names of a column's categories with it (`names`, old to new);
 * the domains' elements name the row that writes them. Saved into the
 * folder it was opened from (`inPlace`), the object's own columns are never
 * renamed or relabeled: what a save into the folder never does.
 */
function projections(session, expected, { inPlace = false } = {}) {
  const { dataset } = expected;
  const own = new Set(Object.keys(dataset.obs ?? {}));
  const byKey = resultsByKey(expected);
  const replacedOf = key => Object.entries(expected.computed?.replaced ?? {}).find(([, elements]) => Object.hasOwn(elements, key))?.[0] ?? null;
  const removedOf = key => Object.entries(expected.computed?.removed ?? {}).find(([, elements]) => Object.hasOwn(elements, key))?.[0] ?? null;
  const elements = new Map();
  for (const key of Object.keys(dataset.obs ?? {})) elements.set(`obs/${key}`, { content: 'own', from: 'dataset', key: `obs/${key}`, categories: [...dataset.obs[key].categories] });
  for (const key of Object.keys(dataset.var ?? {})) elements.set(`var/${key}`, { content: 'own', from: 'dataset', key: `var/${key}` });
  for (const key of Object.keys(dataset.obsm ?? {})) elements.set(`obsm/${key}`, { content: 'own', from: 'dataset', key: `obsm/${key}` });
  const writes = new Map();
  const out = [];
  // Each element an apply took off, as the object held it last (`gone`: `removed`, or `renamed` to `to`).
  const absent = new Map();
  const categorical = name => {
    const held = elements.get(name);
    if (held === undefined) return null;
    if (held.categories !== undefined) return held;
    const value = held.content === 'computed' ? computedValue(expected, held) : null;
    return value?.categories === undefined ? null : Object.assign(held, { categories: [...value.categories] });
  };
  expected.apply.sequence.forEach((entry, at) => {
    for (const row of entry.rows) {
      if (row.status !== 'write' && row.status !== 'replace' && row.status !== 'remove') continue;
      if (row.kind === 'computed') {
        if (row.status === 'remove') {
          absent.set(row.name, { ...elements.get(row.name), gone: 'removed' });
          elements.delete(row.name);
          continue;
        }
        const count = (writes.get(row.name) ?? 0) + 1;
        writes.set(row.name, count);
        const [result] = byKey.get(row.name) ?? [];
        const replaced = replacedOf(row.name);
        const removed = removedOf(row.name);
        const from = replaced !== null && count === 1 ? { from: 'computed.replaced', result: replaced } : removed !== null ? { from: 'computed.removed', result: removed } : { from: 'computed.elements' };
        const structure = (from.from === 'computed.elements' ? expected.computed.elements[row.name] : expected.computed[from.from.split('.')[1]][from.result][row.name]).structure;
        elements.set(row.name, { content: 'computed', structure, method: result?.method ?? null, key: row.name, ...from });
        absent.delete(row.name);
      } else if (row.kind === 'column-renamed') {
        if (inPlace && own.has(row.from[0])) continue;
        const was = `obs/${row.from[0]}`;
        const held = elements.get(was);
        elements.delete(was);
        absent.set(was, { ...held, gone: 'renamed', to: `obs/${row.name}` });
        elements.set(`obs/${row.name}`, held);
        absent.delete(`obs/${row.name}`);
      } else if (row.kind === 'categories-renamed' || row.kind === 'categories-merged') {
        if (inPlace && own.has(row.column)) continue;
        const held = categorical(`obs/${row.column}`);
        if (held !== null) held.categories = relabeled(held.categories, row.from[0], row.name);
      } else if (row.kind === 'user-field' || row.kind === 'highlight') {
        elements.set(`obs/${row.name}`, { content: 'domain', domain: row.domain, kind: row.kind, row: row.name });
      } else if (row.kind === 'gene-set') {
        const column = entry.var_columns.find(each => each.name.endsWith(row.name.replaceAll(' ', '_')))?.name ?? null;
        if (column !== null) elements.set(`${entry.var_axis === 'raw' ? 'raw/var' : 'var'}/${column}`, { content: 'domain', domain: row.domain, kind: row.kind, row: row.name, from: `apply.sequence[${at}].var_columns` });
      } else if (row.kind === 'analysis-result') {
        const key = row.name.slice('uns/'.length);
        elements.set(row.name, { content: 'domain', domain: row.domain, kind: row.kind, row: row.name, from: 'apply.analyses', key, consumers: { scanpy: ANALYSIS_CALLS[ANALYSIS_KEY.exec(key)[1]] } });
      }
    }
    // A categoricals golden says each column it wrote as the object then holds it; a save into the folder writes
    // none of its own columns.
    for (const key of inPlace ? [] : Object.keys(entry.obs ?? {})) {
      elements.set(`obs/${key}`, { content: 'own', from: `apply.sequence[${at}].obs`, key: `obs/${key}` });
    }
    if (entry.applied) elements.set('uns/cellucid', { content: 'record', domain: null, kind: 'record' });
    out.push({ entry: entry.name, at, elements: new Map([...elements].map(([name, held]) => [name, { ...held, ...(held.categories === undefined ? {} : { categories: [...held.categories] }) }])), absent: new Map([...absent].map(([name, held]) => [name, { ...held }])) });
  });
  // An own column whose categories no apply changed reads as the dataset holds it: said once there.
  for (const each of out) {
    for (const [name, held] of [...each.elements, ...each.absent]) {
      if (held.content === 'own' && held.from === 'dataset' && held.categories !== undefined) {
        const own = dataset.obs[name.slice('obs/'.length)] ?? dataset.obs[held.key.slice('obs/'.length)];
        if (own !== undefined && JSON.stringify(own.categories) === JSON.stringify(held.categories)) delete held.categories;
      }
      if (held.content === 'computed' && held.categories !== undefined) {
        const value = computedValue(expected, held);
        if (JSON.stringify(value.categories) === JSON.stringify(held.categories)) delete held.categories;
      }
    }
    for (const held of each.elements.values()) {
      const names = held.content === 'computed' ? categoriesNamed(expected, each.elements, computedValue(expected, held).groups ?? null) : {};
      if (Object.keys(names).length > 0) held.names = names;
    }
  }
  return out;
}

/** The categories of a column (`groups`) an apply renamed, by the name a result knows each by: a table of the result follows them. */
function categoriesNamed(expected, elements, groups) {
  const column = elements.get(`obs/${groups}`);
  if (column?.categories === undefined) return {};
  const { categories } = column.content === 'computed' ? computedValue(expected, column) : expected.dataset.obs[groups];
  return Object.fromEntries(categories.flatMap((category, at) => (column.categories[at] === category ? [] : [[category, column.categories[at]]])));
}

function computedValue(expected, held) {
  return held.from === 'computed.elements' ? expected.computed.elements[held.key] : expected.computed[held.from.split('.')[1]][held.result][held.key];
}

/**
 * A subsample's open cells: the first `n` of the priority order drawn by
 * `seed` (as a subsample opens), ascending by original position.
 */
function subsampleCells(seed, n, of) {
  return Array.from(priorityPositions(seed, of)).slice(0, n).sort((a, b) => a - b);
}

/**
 * The cells each user field and highlight of a step covers, as the session
 * holds them: a categorical field's cells with a category, a field of
 * numbers' cells with a value, a highlight group's cells. By the row name
 * the copy writes each under.
 */
function coveredCells(values, n) {
  const covered = new Map();
  const listed = cells => (cells === null ? Array.from({ length: n }, (_, i) => i) : Array.from(cells));
  for (const field of values['field-overlays']?.userFields ?? []) {
    if (field.deleted) continue;
    if (field.kind === 'category') {
      const cells = listed(field.codes.cells);
      // The missing marker is the largest code the array's type holds (`data/categorical-storage-contract.js`).
      const missing = 2 ** (8 * field.codes.values.BYTES_PER_ELEMENT) - 1;
      covered.set(field.key, cells.filter((_, i) => field.codes.values[i] !== missing));
    } else if (field.values !== undefined) {
      const cells = listed(field.values.cells);
      covered.set(field.key, cells.filter((_, i) => !Number.isNaN(field.values.values[i])));
    }
  }
  for (const page of values.highlights?.pages ?? []) {
    for (const group of page.groups) covered.set(highlightColumn(page.name, page.id, group.label, group.id), Array.from(group.cells));
  }
  return covered;
}

/**
 * What the highlighted cells' `.h5ad` export writes of a golden at an entry: the page as that entry's step shows it,
 * not the copy's sum of the entries applied up to it (`elements`, the copy's elements, give each column's values).
 * Every obs field the page lists: the dataset's own columns (under the name the step gives one, a column it deletes
 * absent), each computed result's obs columns the step holds, and the person's fields; the embedding the page opens
 * on; and each enabled group of the page that holds `highlight`, under the name every writer gives it
 * (`cellucid_highlight__<page>__<group>`, `history/model.js` `highlightColumn`), made unique among the page's. A
 * computed column is written as the page holds it (`form: 'viewer'`: its numbers float32,
 * `data/continuous-values.js`; its flags a categorical of booleans), one made again by the page (`made`) as present.
 * The export writes the genes as its var index (no var column) and no `uns['cellucid']` record.
 */
async function exportedElements(session, expected, entry, elements, highlight) {
  const values = (await sessionSteps(session, expected))(entry);
  const page = (values.highlights?.pages ?? []).find(each => each.groups.some(group => highlightColumn(each.name, each.id, group.label, group.id) === highlight));
  if (page === undefined) throw new Error(`${session}: no page holds ${highlight} at ${entry}`);
  const overlays = values['field-overlays'];
  const renamed = new Map(overlays.renamedFields.filter(each => each.source === 'obs').map(each => [each.key, each.name]));
  const deleted = new Set(overlays.deletedFields.filter(each => each.source === 'obs').map(each => each.key));
  const out = new Map();
  const absent = new Map();
  const put = (key, held) => {
    if (deleted.has(key)) absent.set(`obs/${key}`, { ...held, gone: 'deleted' });
    else out.set(`obs/${renamed.get(key) ?? key}`, held);
  };
  // Each obs column the copy writes, by the key it has in the dataset (a renamed own column's is its old one).
  const copied = new Map([...elements].filter(([name]) => name.startsWith('obs/')).map(([name, held]) => [held.content === 'own' ? held.key : name, held]));
  const heldOf = key => {
    const held = copied.get(`obs/${key}`);
    if (held === undefined) throw new Error(`${session}: the step of ${entry} shows obs/${key}, which the copy does not write`);
    return held;
  };
  for (const key of Object.keys(expected.dataset.obs)) put(key, heldOf(key));
  for (const result of values.computed?.results ?? []) {
    for (const each of result.elements) {
      if (each.slot !== 'obs' || each.modality !== null) continue;
      // A result the session holds the recipe of and not the values (no copy writes it): the page makes it again
      // to export it, values no golden holds.
      put(each.key, copied.has(`obs/${each.key}`) ? { ...heldOf(each.key), form: 'viewer' } : { content: 'made', method: result.method, result: result.id });
    }
  }
  for (const field of overlays.userFields) if (!field.deleted) out.set(`obs/${field.key}`, heldOf(field.key));
  out.set('obsm/X_umap', elements.get('obsm/X_umap'));
  const taken = new Set();
  for (const group of page.groups.filter(each => each.enabled !== false)) {
    const row = highlightColumn(page.name, page.id, group.label, group.id);
    out.set(`obs/${uniqueColumnName(row, taken)}`, { content: 'domain', domain: 'highlights', kind: 'highlight', row });
  }
  return { elements: out, absent };
}

/** A session's value of every domain at each named entry of its apply sequence: `(name) => {[domain]: value}`. */
async function sessionSteps(session, expected) {
  const file = await openHistoryFile(new Blob([await readFile(path.join(FIXTURES, SESSIONS[session].session))]), { signal: null, onProgress: null });
  const eager = await file.readEager();
  const rest = await file.readRest();
  const pool = new Map([...eager.values, ...(rest.values ?? new Map())]);
  return name => {
    const entry = expected.apply.sequence.find(each => each.name === name);
    const history = eager.history.histories.find(each => each.id === entry.expect.history);
    const hashes = valuesAtStep(history.steps, entry.expect.step);
    return Object.fromEntries(Object.entries(hashes).map(([domain, hash]) => [domain, pool.get(hash)]));
  };
}

/** The plan's rows of each entry with each user field's and highlight's cells counted over the open cells `known`. */
async function subsampleRows(session, expected, entries, known) {
  const valuesAt = await sessionSteps(session, expected);
  const open = new Set(known);
  return entries.map(name => {
    const entry = expected.apply.sequence.find(each => each.name === name);
    const values = valuesAt(name);
    const covered = coveredCells(values, expected.dataset.n_obs);
    return {
      entry: name,
      rows: entry.rows.map(row => {
        if ((row.kind !== 'user-field' && row.kind !== 'highlight') || row.cells === null) return row;
        const cells = covered.get(row.name);
        if (cells === undefined) throw new Error(`${session}: the step of ${name} holds no cells of ${row.name}`);
        return { ...row, cells: cells.filter(cell => open.has(cell)).length };
      }),
    };
  });
}

// ---------------------------------------------------------------------------
// Open defects: what a case holds back, and why

/**
 * The limits of tools outside Cellucid a case meets: each the tool and version that has it, what it cannot do, and
 * what it says when it meets it. Marked so the matrix says what is true; a release that reads what this one does not
 * passes the elements a mark names, which fails the case until the mark is dropped.
 */
/**
 * The scanpy calls that read an analysis's record (`uns['rank_genes_groups']`, `uns['enrichment']` and their numbered
 * ones: records of the session, not computed results, so no structure holds them), by the record's first key: the
 * calls the structure table's grouping of that record names (`GROUPINGS`, names of its `CONSUMERS`; none of an
 * enrichment, Cellucid's own), in the form a structure's consumers take.
 */
const ANALYSIS_CALLS = Object.freeze(Object.fromEntries(Array.from(ANALYSIS_RECORDS.values(), ({ key }) => [key, GROUPINGS[key].calls.map(call => ({ call, key: GROUPINGS[key].key }))])));
/** An analysis's key in `uns`: its first, and the number of a later one. */
const ANALYSIS_KEY = /^(.+?)(?:_\d+)?$/;
/** Whether an element is an analysis's record that holds record arrays (a Marker genes result's names and statistics). */
const holdsRecordArrays = ([, held], golden) => held.content === 'domain' && held.domain === 'analysis'
  && Object.values(golden.apply.analyses[held.key]).some(part => part?.$records !== undefined);

const OUTSIDE = Object.freeze({
  shuffle: {
    tool: 'anndataR 1.2.3, Rarr 2.0.1',
    limit: 'Rarr decodes no array numcodecs\' shuffle filter encodes, which every Cellucid Zarr writer puts before the compressor; anndataR drops the element, and with an obs column the whole obs frame',
    evidence: 'Error reading element obs/<column> of type <array>: The following codecs are not supported: shuffle',
  },
  'zarr3-records': {
    tool: 'anndataR 1.2.3',
    limit: 'reads a Zarr v3 structured (record) array as NULL fields: a Marker genes record\'s rec-arrays',
    evidence: 'uns/rank_genes_groups read whole from .h5ad and Zarr v2, NULL from Zarr v3',
  },
  raw: {
    tool: 'anndataR 1.2.3',
    limit: 'reads no raw',
    evidence: 'raw/X and raw/var_names are not in what read_h5ad gives',
  },
  'null-fill': {
    tool: 'anndata 0.12.19, zarr-python 3.4.2, Rarr 2.0.1',
    limit: 'anndata declares a Zarr v2 number or boolean scalar with a null fill_value, and zarr-python leaves out the chunk of one equal to 0 or False: the store holds the value nowhere. Python and the web read the type\'s default, Rarr NA',
    evidence: 'anndataR reads a missing value (NA) as a value of type int64: params/random_state of an uns record; of type bool: params/use_raw of a Marker genes record',
  },
  'RunUMAP(graph=)': {
    tool: 'Seurat 6.0.1, umap-learn 0.5.12 and 0.6.0',
    limit: 'RunUMAP on a Graph passes approx_pow to umap.umap_.simplicial_set_embedding, which neither umap-learn release takes',
    evidence: 'RunUMAP(graph=) on connectivities: unused argument (approx_pow = FALSE)',
  },
  'neighbors-method': {
    tool: 'scanpy 1.12.6',
    limit: 'tl.umap reads uns[\'neighbors\'][\'params\'][\'method\'], which only a record sc.pp.neighbors wrote holds; a graph record an R user keeps beside the graph names no method',
    evidence: 'tl.umap(neighbors_key=) on prepare-r of golden-neighbors.sce.rds: KeyError: \'method\'',
  },
  'records-in-r': {
    tool: 'anndataR 1.2.3',
    limit: 'reads a structured (record) array as a list, not a table (an .h5ad\'s as a list of its fields, read_h5ad_rec_array: h5read(compoundAsDataFrame = FALSE); a Zarr v2 store\'s as a list of its records), and writes none; the R object an apply then writes holds a Marker genes record\'s names and statistics as mappings of arrays, which every reader of the object reads as such',
    evidence: 'metadata(as_SingleCellExperiment)$rank_genes_groups_2$names is a list of fields 0, 1, ...; the web reads names\'s fields as none, scanpy: pl.rank_genes_groups(key=): \'dict\' object has no attribute \'dtype\'',
  },
});

/**
 * The open defects a case meets, each by its known-regressions entry or
 * finding, said as the rule that finds them in a case so a case made later
 * carries its mark too: a limit of a tool outside Cellucid (`OUTSIDE`), whose
 * mark names the tool, its version and what it says, and falls when a release
 * of it reads what this one does not.
 */
function openDefects({ steps, readers, input, expectation, golden, notHeld = [], recordsRead = [] }) {
  const open = [];
  const outside = (limit, reader, elements) => {
    if (elements.length > 0) open.push({ entry: `outside:${limit}`, ...OUTSIDE[limit], reader, elements: [...new Set(elements)].sort() });
  };
  // The web's anndataR leg (the cross-language driver): what the last step wrote, read by anndataR.
  const last = steps.at(-1);
  const written = last.writer === 'copy' ? 2 : last.writer === 'in-place' ? INPUTS[input].zarr
    : ({ zarr2: 2, 'zarr-zip': 2, zarr3: 3 })[last.writes] ?? null;
  if (readers.includes('anndataR') && driverOf(steps, readers) === 'cellucid:cross-language') {
    // A Zarr v2 a Cellucid writer wrote holds arrays numcodecs' shuffle encodes: a copy's (its record's numbers), a
    // save into the folder that writes a computed result, prepare()'s. The driver folds what anndataR loses of them
    // into the one failure `outside:shuffle`.
    const shuffles = written === 2 && (last.writer === 'copy' || last.writer === 'prepare-py'
      || (last.writer === 'in-place' && [...expectation.elements.values()].some(held => held.content === 'computed')));
    if (shuffles) outside('shuffle', 'anndataR', ['outside:shuffle']);
    // Zarr v3 written by anndata or by the web: a Marker genes record's rec-arrays.
    if (written === 3 && (last.writer === 'python' || last.writer === 'in-place')) {
      outside('zarr3-records', 'anndataR', [...expectation.elements].filter(each => holdsRecordArrays(each, golden)).map(([name]) => name));
    }
    // A file an apply wrote keeps the input's raw. A copy's raw/X holds arrays numcodecs' shuffle encodes, which
    // `outside:shuffle` says.
    if (INPUTS[INPUTS[input].of ?? input].raw === true && (last.writer === 'python' || last.writer === 'copy')) {
      outside('raw', 'anndataR', [...(shuffles ? [] : ['raw/X']), 'raw/var_names', ...Object.keys(golden?.dataset.raw?.var ?? {}).map(key => `raw/var/${key}`)]);
    }
    // Zarr v2 anndata wrote: every uns record of a result or an analysis with a scalar 0 or false anywhere in it.
    if (written === 2 && last.writer === 'python' && golden !== null) {
      const zero = value => value !== null && typeof value === 'object' && !Array.isArray(value)
        && Object.values(value).some(each => each === 0 || each === false || zero(each));
      const recordOf = held => (held.content === 'computed' ? golden.computed.elements[held.key]?.value : held.domain === 'analysis' ? golden.apply.analyses[held.key] : null);
      outside('null-fill', 'anndataR', [...expectation.elements].filter(([name, held]) => name.startsWith('uns/') && zero(recordOf(held))).map(([name]) => name));
    }
  }
  // anndataR reads a Zarr store cellucid_prepare() wrote through Rarr, which drops every array the shuffle filter
  // encodes, and with an obs column the whole obs frame: nothing on the cell axis is read, nor a record's numbers,
  // and the object it makes has no X for Seurat.
  if (readers.includes('anndataR') && last.writer === 'prepare-r') {
    const cellAxis = [...expectation.elements].filter(([name, held]) => /^(X|obs_names|obs\/|obsm\/|obsp\/)/.test(name)
      || (name.startsWith('uns/') && held.content === 'own')).map(([name]) => name);
    outside('shuffle', 'anndataR', [...cellAxis, 'anndataR', 'as:Seurat']);
  }
  // A prepared file keeps the input's graph record as it is (spec 09 §1): the record an R user keeps
  // (`generate-round-trip-inputs.R` `NEIGHBORS_RECORD`) names no method, which scanpy's tl.umap reads.
  const source = INPUTS[INPUTS[input].of ?? input];
  if (readers.includes('scanpy') && last.writer.startsWith('prepare-') && source.made === 'r' && (source.graph ?? []).includes('uns/neighbors')) {
    outside('neighbors-method', 'scanpy', ['obsp/connectivities']);
  }
  // An R apply onto the object anndataR makes of an AnnData file keeps the Marker genes records that file held as
  // anndataR read them. The web reads the object (and scanpy the web's copy of it) against the golden; every other
  // reader compares with the web's reading.
  const records = steps.flatMap((step, index) => (step.writer === 'r' && index > 0 ? recordsRead[index] ?? [] : []));
  for (const reader of ['web', 'scanpy'].filter(each => readers.includes(each))) {
    outside('records-in-r', reader, records.filter(name => expectation.elements.has(name)
      && (reader === 'web' || (expectation.elements.get(name).consumers?.scanpy ?? []).length > 0)));
  }
  // Seurat lays the cells out by a Graph through umap-learn, which takes no `approx_pow`.
  if (readers.includes('seurat')) {
    const { structures } = structuresDocument();
    const unheld = new Set(notHeld.map(each => each.element));
    outside('RunUMAP(graph=)', 'seurat', [...expectation.elements].filter(([name, held]) => !unheld.has(name)
      && structures[held.structure]?.consumers?.seurat?.some(each => each.call === 'RunUMAP(graph=)')).map(([name]) => name));
  }
  return open;
}

/**
 * An entry's plan rows as a save into the folder plans them, from the
 * golden's (a copy's): the folder's own columns are never renamed or
 * relabeled, so each such row says why (on no cells), and a relabel is
 * planned on the column as the folder holds it, the input's at every entry
 * (merged where its target is a category beside it or another rename's,
 * by label text as `app/history/model.js` `categoryLabelText` names one);
 * an element an earlier save into the folder wrote is replaced as that
 * save's. `obs`: the input's columns, each with its categories.
 */
function inPlaceRows(rows, obs) {
  const never = (what, column) => `A save into the folder never ${what} its own column "${column}"; a copy does.`;
  const relabels = row => row.kind === 'categories-renamed' || row.kind === 'categories-merged';
  const own = column => Object.hasOwn(obs, column);
  return rows.map(row => {
    if (row.kind === 'column-renamed' && own(row.from[0])) return { ...row, cells: null, status: 'not-applied', note: never('renames', row.from[0]) };
    if (relabels(row) && own(row.column) && obs[row.column].categories !== undefined) {
      const labels = obs[row.column].categories.map(categoryLabelText);
      const [from] = row.from;
      const shared = rows.filter(each => relabels(each) && each.column === row.column && each.name === row.name).length > 1;
      const kind = shared || (labels.includes(from) && labels.includes(row.name) && from !== row.name) ? 'categories-merged' : 'categories-renamed';
      const note = labels.includes(from) ? never('relabels', row.column) : `The obs column "${row.column}" has no category "${from}".`;
      return { ...row, kind, cells: null, status: 'not-applied', note };
    }
    if (row.kind === 'computed' && row.status === 'replace') return { ...row, note: 'Written by an earlier save into this folder; replaced.' };
    return row;
  });
}

/**
 * The provenance a save into the folder records of its first apply: the
 * golden's, with no rename of the folder's own columns, and the rows it
 * did not apply in its plan's order.
 */
function inPlaceProvenance(expected, own) {
  const obs = expected.dataset.obs ?? {};
  const { provenance } = expected.apply;
  if (provenance === undefined) return undefined;
  const [first] = expected.apply.sequence;
  return {
    ...provenance,
    renamed: provenance.renamed.filter(each => !own.has(each.column ?? each.from)),
    skipped: inPlaceRows(first.rows, obs).filter(row => row.status === 'not-applied').map(({ kind, name, note }) => ({ kind, name, note })),
  };
}

// ---------------------------------------------------------------------------
// The table

/** A case's id: what it reads, how much of it, which session, who writes, who reads. */
const caseId = ({ input, slice, session, steps, readers }) => `${input}/${slice}/${session ?? 'none'}:${steps.map(step => `${step.writer}@${step.entries.at(-1) ?? 'open'}`).join('>')}>${readers.join(',')}`;

/** The tier a case runs in: the core run while working, every run, or alone. */
function tierOf({ input, slice, steps, readers }) {
  if (INPUTS[input].heavy) return 'heavy';
  const writer = steps[0].writer;
  const core = slice === 'whole' && steps.length === 1 && (
    (input === 'h5ad' && ['copy', 'python'].includes(writer))
    || (['zarr2-folder', 'zarr3-folder'].includes(input) && writer === 'in-place')
    || (['rds-sce', 'rds-seurat'].includes(input) && writer === 'r')
  ) && readers.every(reader => reader !== 'anndataR');
  return core ? 'core' : 'full';
}

/** Which golden an input's dataset applies, and how far: the whole sequence. */
function sessionOf(input) {
  const { dataset, holds } = INPUTS[input];
  if (dataset === undefined) return null;
  // An input that cannot hold the golden's columns (Cell Ranger, MatrixMarket) or their categories' order (loom)
  // is read for what it holds; the sessions run on the inputs that hold their dataset whole.
  // An input that holds a graph of its own under the golden's keys is read for what it holds and prepared, and so is
  // one that holds no embedding (a SummarizedExperiment): the sessions' views draw on the dataset's.
  return holds === 'matrix' || holds === 'loom' || holds === 'rNoEmbedding' || INPUTS[input].graph !== undefined ? null : dataset;
}

export async function roundTripCases() {
  const expected = {};
  for (const [name, files] of Object.entries(SESSIONS)) expected[name] = JSON.parse(await readFile(path.join(FIXTURES, files.expected), 'utf8'));
  const projected = Object.fromEntries(Object.entries(expected).map(([name, reading]) => [name, projections(name, reading)]));
  const projectedInPlace = Object.fromEntries(Object.entries(expected).map(([name, reading]) => [name, projections(name, reading, { inPlace: true })]));

  // Every format a reader opens has an input; a refused format has none.
  const openable = INPUT_FORMATS.filter(format => format.refusal === undefined).map(format => format.id);
  for (const id of openable) {
    if (!Object.values(INPUTS).some(input => input.format === id)) throw new Error(`The input format ${id} (data/input-formats.js) has no input of the round-trip matrix (INPUTS)`);
  }
  for (const [id, input] of Object.entries(INPUTS)) {
    if (!openable.includes(input.format)) throw new Error(`The input ${id} is of ${input.format}, which is no format data/input-formats.js opens`);
  }

  const inputs = Object.fromEntries(Object.entries(INPUTS).map(([id, input]) => {
    const source = INPUTS[input.of] ?? input;
    const dataset = source.dataset === undefined ? null : expected[source.dataset].dataset;
    const written = {
      format: input.format, layout: input.layout, source: input.source ?? 'file', ...(input.of === undefined ? {} : { of: input.of }),
      dataset: source.dataset ?? null, session: sessionOf(input.of ?? id),
      ...(source.zarr === undefined ? {} : { zarr: source.zarr }), ...(source.matrix === undefined ? {} : { matrix: source.matrix }),
      ...(source.chunks === undefined ? {} : { chunks: source.chunks }), order: source.order ?? 'original',
      ...(source.class === undefined ? {} : { class: source.class }), ...(source.raw ? { raw: true } : {}),
      ...(source.prepared === undefined ? {} : { prepared: source.prepared }),
      ...(source.graph === undefined ? {} : { graph: source.graph }),
      ...(source.dataset_id === undefined ? {} : { dataset_id: source.dataset_id, dataset_name: source.dataset_name }),
      holds: dataset === null ? null : HOLDS[source.holds](dataset),
      ...(input.fixture === undefined ? {} : { fixture: `round-trip/${input.fixture}`, made: input.made }),
      ...(input.server === undefined ? {} : { server: input.server }), ...(input.store === undefined ? {} : { store: input.store }),
      ...(input.heavy ? { heavy: true } : {}),
    };
    return [id, written];
  }));

  const known = subsampleCells(7, 300, expected.golden.dataset.n_obs);
  const doublets = expected.golden.values.doublets;
  const slices = {
    whole: { cells: null },
    // A share of the cells open, as a subsample opens them; the user fields and highlights are known on them only.
    subsample: { seed: 7, n: known.length, cells: known },
    // A dataset read in part (served, a host with byte ranges): what the copy has not read it reads to write.
    'partly-read': { cells: null, read: ['obs/cell_type', 'obsm/X_umap'] },
    // The highlighted cells (the golden head's "Doublets"): what the cell export writes.
    highlighted: { cells: doublets, highlight: 'cellucid_highlight__QC__Doublets' },
  };

  // Each expectation once: a golden through an entry of its sequence, on a slice, by a copy or a save into the folder.
  const expectations = {};
  const expectationOf = async (session, entry, slice, writer = 'copy') => {
    const inPlace = writer === 'in-place';
    const id = `${session}@${entry}${slice === 'whole' || slice === 'partly-read' ? '' : `/${slice}`}${inPlace ? '/in-place' : ''}`;
    if (expectations[id] !== undefined) return { id, value: expectations[id] };
    const reading = expected[session];
    const own = new Set(Object.keys(reading.dataset.obs ?? {}));
    const step = (inPlace ? projectedInPlace : projected)[session].find(each => each.entry === entry);
    const entries = reading.apply.sequence.slice(0, step.at + 1).map(each => each.name);
    let { elements, absent } = step;
    if (slice === 'highlighted') ({ elements, absent } = await exportedElements(session, reading, entry, elements, slices.highlighted.highlight));
    const plan = slice === 'subsample' ? { rows: await subsampleRows(session, reading, entries, known) }
      : slice === 'highlighted' ? null
        : inPlace ? { rows: reading.apply.sequence.slice(0, step.at + 1).map(each => ({ entry: each.name, rows: inPlaceRows(each.rows, reading.dataset.obs ?? {}) })) }
          : { entries };
    const provenance = inPlace ? inPlaceProvenance(reading, own) : undefined;
    const value = {
      session, through: entry, slice, ...(inPlace ? { writer } : {}),
      plan,
      ...(provenance === undefined ? {} : { provenance }),
      // The export keeps no record of what was applied (`uns['cellucid']`).
      ...(slice === 'highlighted' ? { records: false } : {}),
      elements: Object.fromEntries([...elements].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      absent: Object.fromEntries([...absent].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    };
    expectations[id] = value;
    return { id, value };
  };
  const ownOnly = { id: 'own', value: { elements: new Map() } };

  /**
   * What the highlighted cells' `.h5ad` export (`app/exports/cell-exports.js`) writes of an input no session ran on:
   * the highlighted cells' rows (`slice`), in ascending original position, of every obs column the input holds, of
   * the expression matrix (cell-major float32), and of the embedding the page opens on; and the highlight's group
   * under the name every writer gives it (the slice's `highlight`), every row of it in the group.
   */
  const exportedOf = input => {
    const id = `exported:${input}`;
    if (expectations[id] !== undefined) return { id, value: expectations[id] };
    const elements = new Map();
    for (const held of inputs[input].holds) {
      const name = held.split(':')[0];
      if (name === 'X') elements.set(name, { content: 'own', from: 'input', key: name, dtype: 'float32', major: 'cell' });
      else if (name.startsWith('obs/') || name === 'obsm/X_umap') elements.set(name, { content: 'own', from: 'input', key: name });
    }
    elements.set(`obs/${slices.highlighted.highlight}`, { content: 'exported', kind: 'highlight' });
    const sorted = map => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const value = { writer: 'cell-export', input, slice: 'highlighted', plan: null, records: false, elements: sorted(elements), absent: {} };
    expectations[id] = value;
    return { id, value };
  };

  /**
   * What `prepare()` and `cellucid_prepare()` write of an input, as the Cellucid-ready AnnData specification (§1, §5)
   * says: every element the input holds, its values kept, its rows in priority order (each row's original position in
   * `obs/cellucid_original_position`); `X` gene-major float32, from `raw.X` with `raw.var`'s genes where the data
   * mapping opens raw (it holds more genes than `X`); embeddings float32; one graph, `obsp/connectivities` as csr
   * float32 with its record kept (less its `distances_key`), its distances left out; `raw` left out; each cell's total count added where `X` holds
   * counts (every golden's does); `uns['title']` and `uns['cellucid']` at the root, a MuData's modalities without them.
   */
  /**
   * The structure (`computed-structures.json`) of an element of the input's own a prepared file keeps, so its readers
   * run the calls that read one of it: a categorical obs column a labeling; an obs column of numbers numbers; an obsm
   * array a latent space where the one ranked order takes it (`field-roles.js` `latentRepresentation`), a space where
   * that order passes it over, else (named as an embedding, or of three columns or fewer) an embedding; the graph and
   * its record. Any other (the gene ids, the names, the matrix) is no structure's.
   */
  const ownStructure = (name, dataset) => {
    const [slot, key] = [name.slice(0, name.indexOf('/')), name.slice(name.indexOf('/') + 1)];
    if (slot === 'obs' && dataset.obs?.[key] !== undefined) return dataset.obs[key].categories !== undefined ? 'obs.labels' : 'obs.numbers';
    if (slot === 'obsm' && dataset.obsm?.[key] !== undefined) {
      const entry = { key, width: dataset.obsm[key][0]?.length ?? null };
      if (latentRepresentation([entry]) === key) return 'obsm.latent';
      return unrankedLatents([entry]).includes(key) ? 'obsm.space' : 'obsm.embedding';
    }
    return { 'obsp/connectivities': 'obsp.connectivities', 'uns/neighbors': 'uns.record' }[name] ?? null;
  };
  const preparedOf = input => {
    const id = `prepared:${input}`;
    if (expectations[id] !== undefined) return { id, value: expectations[id] };
    const source = INPUTS[INPUTS[input].of ?? input];
    const { dataset } = expected[source.dataset];
    const holds = inputs[input].holds;
    const elements = new Map();
    const absent = new Map();
    const fromRaw = source.raw === true && dataset.raw.var_names.length > dataset.var_names.length;
    for (const name of holds) {
      const structure = ownStructure(name, dataset);
      const held = { content: 'own', from: 'input', key: name, ...(structure === null ? {} : { structure }) };
      if (name === 'X') Object.assign(held, { key: fromRaw ? 'raw/X' : 'X', dtype: 'float32', major: 'gene' });
      if (name === 'var_names' && fromRaw) held.key = 'raw/var_names';
      if (name.startsWith('obsm/') && !isMudataInput(input)) held.dtype = 'float32';
      if (name.startsWith('mod/')) Object.assign(held, { X: { dtype: 'float32', major: 'gene' } });
      if (name.startsWith('var/') && fromRaw) absent.set(name, { content: 'own', from: 'input', key: name, gone: 'prepared' });
      else elements.set(name, held);
    }
    elements.set('obs/cellucid_original_position', { content: 'prepared', dtype: 'uint32' });
    if (isMudataInput(input)) {
      for (const name of Object.keys(dataset.mod)) elements.set(`${name}:obs/total_counts`, { content: 'prepared', dtype: 'float64', sums: `mod/${name}/X` });
    } else if (!holds.includes('obs/total_counts')) {
      elements.set('obs/total_counts', { content: 'prepared', dtype: 'float64', sums: 'X' });
    }
    elements.set('uns/title', { content: 'prepared' });
    elements.set('uns/cellucid', { content: 'record', domain: null, kind: 'record' });
    for (const name of source.graph ?? []) {
      if (name === 'obsp/distances') absent.set(name, { content: 'own', from: 'input', key: name, gone: 'prepared' });
      else {
        elements.set(name, {
          content: 'own', from: 'input', key: name, structure: ownStructure(name, dataset),
          ...(name === 'obsp/connectivities' ? { dtype: 'float32', encoding: 'csr_matrix' } : {}),
          // Its record kept as the source has it, less the key of the distances, which are not written (spec 09 §1).
          ...(name === 'uns/neighbors' ? { without: ['distances_key'] } : {}),
        });
      }
    }
    if (source.raw === true) absent.set('raw', { content: 'own', from: 'input', key: 'raw', gone: 'prepared' });
    const sorted = map => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const value = { writer: 'prepare', input, order: 'priority', plan: null, elements: sorted(elements), absent: sorted(absent) };
    expectations[id] = value;
    return { id, value };
  };
  const { structures } = structuresDocument();
  // What an R object of a kind holds no home for (`structuresDocument` `r`): a structure, or one written only
  // with such a structure.
  const kindOf = input => ({ Seurat: 'seurat', SingleCellExperiment: 'sce', SummarizedExperiment: 'se' })[INPUTS[INPUTS[input].of ?? input].class];
  const unheld = (kind, structure) => {
    const { r, with: joined } = structures[structure];
    return r[kind] === null || (joined !== null && structures[joined].r[kind] === null);
  };
  /**
   * The expected elements a case cannot hold, each with why: its input holds none of an own element (`input`), or
   * the R object an R apply writes holds no home for its structure (`object`).
   */
  const notHeldOf = (input, steps, elements) => {
    const holds = inputs[input].holds ?? [];
    const kind = steps.some(step => step.writer === 'r') ? kindOf(input) : undefined;
    const out = [];
    for (const [name, held] of elements) {
      if (held.content === 'own' && held.from === 'dataset' && !holds.includes(held.key)) out.push({ element: name, why: 'input' });
      else if (kind !== undefined && held.content === 'computed' && unheld(kind, held.structure)) out.push({ element: name, why: 'object' });
    }
    return out;
  };

  const cases = [];
  const add = async ({ input, slice = 'whole', steps, readers, chain = null }) => {
    const session = inputs[input].session;
    let expectation = ownOnly;
    const last = steps.at(-1).entries.at(-1) ?? steps.flatMap(step => step.entries).at(-1);
    if (session !== null && last !== undefined) expectation = await expectationOf(session, last, slice, steps.at(-1).writer);
    else if (steps.length === 1 && steps[0].writer.startsWith('prepare-')) expectation = preparedOf(input);
    else if (steps.length === 1 && steps[0].writer === 'cell-export') expectation = exportedOf(input);
    const view = { ...expectation.value, elements: expectation.value.elements instanceof Map ? expectation.value.elements : new Map(Object.entries(expectation.value.elements)) };
    const driver = driverOf(steps, readers);
    const made = { id: '', tier: '', driver, chain, input, slice, session, steps, readers, expect: expectation.id };
    made.id = caseId(made);
    made.tier = chain === 'reduced' ? 'core' : tierOf(made);
    const notHeld = notHeldOf(input, steps, view.elements);
    if (notHeld.length > 0) made.notHeld = notHeld;
    // Each step of a chain is compared with what the golden holds after its share: nothing lost, nothing changed.
    if (chain !== null && session !== null) {
      for (const step of steps) if (step.entries.length > 0) step.expect = (await expectationOf(session, step.entries.at(-1), slice, step.writer)).id;
    }
    // The Marker genes records in the file each R step after another's reads through anndataR, by step, less those
    // the step's own entries write again (each entry's analysis rows: the apply writes the record it holds anew).
    const recordsRead = [];
    for (const [index, step] of steps.entries()) {
      const before = steps.slice(0, index).flatMap(each => each.entries).at(-1);
      if (step.writer !== 'r' || index === 0 || session === null || before === undefined) continue;
      const { elements } = (await expectationOf(session, before, slice, steps[index - 1].writer)).value;
      const written = new Set(expected[session].apply.sequence.filter(entry => step.entries.includes(entry.name))
        .flatMap(entry => entry.rows).filter(row => row.kind === 'analysis-result').map(row => row.name));
      recordsRead[index] = [...(elements instanceof Map ? elements : Object.entries(elements))]
        .filter(each => holdsRecordArrays(each, expected[session]) && !written.has(each[0])).map(([name]) => name);
    }
    const open = openDefects({ steps, readers, input, expectation: view, golden: session === null ? null : expected[session], notHeld, recordsRead });
    if (open.length > 0) made.open = open;
    cases.push(made);
  };

  // One writer from every input it takes: the whole sequence of the input's golden, read by every reader of what it
  // writes, one case a driver.
  for (const [writer, { takes, writes }] of Object.entries(WRITERS)) {
    for (const input of Object.keys(INPUTS).filter(takes)) {
      const session = inputs[input].session;
      const prepares = writer.startsWith('prepare-');
      const sequence = session === null || prepares ? [] : expected[session].apply.sequence.map(entry => entry.name);
      // A MuData is written as one: cellucid-python's writers as `.h5mu`, cellucid-r's prepare as MuData Zarr.
      const format = writer === 'python' || writer === 'prepare-py'
        ? (isMudataInput(input) ? 'h5mu' : INPUTS[input].format === 'zarr' ? `zarr${INPUTS[input].zarr ?? 2}` : 'h5ad')
        : writer === 'prepare-r' && isMudataInput(input) ? 'mudata-zarr' : writes[0];
      const slices = writer === 'copy' && input === 'h5ad' ? ['whole', 'subsample'] : writer === 'copy' && ['served-python', 'served-r', 'remote'].includes(input) ? ['partly-read'] : writer === 'cell-export' ? ['highlighted'] : ['whole'];
      // A session's computed element never takes a key the file holds of its own, and what `prepare()` wrote beside
      // the dataset is the file's own (no record names it a computed result's): the page refuses to show the step
      // whose result writes one (the reader's mount, `decideKeys`), so nothing of it is saved. A copy applies the
      // golden until the entry before it, and the highlighted cells are exported at the last entry the page shows.
      const prepared = new Set(INPUTS[INPUTS[input].of ?? input].prepared ?? []);
      const refused = name => expected[session].apply.sequence.find(entry => entry.name === name).rows
        .some(row => row.kind === 'computed' && prepared.has(row.name));
      const over = writer === 'copy' ? sequence.findIndex(refused) : -1;
      const shown = over < 0 ? sequence : sequence.slice(0, over);
      for (const slice of slices) {
        // A subsample's plan is counted over the cells the Annotation and the first computations know.
        const entries = slice === 'subsample' ? sequence.slice(0, sequence.indexOf('computed again') + 1)
          : slice === 'highlighted' ? (session === null ? [] : [sequence.findLast(name => !refused(name))]) : shown;
        const readers = readersOf(writer, input);
        const byDriver = new Map();
        for (const reader of readers) {
          const driver = driverOf([{ writer }], [reader]);
          byDriver.set(driver, [...(byDriver.get(driver) ?? []), reader]);
        }
        for (const group of byDriver.values()) await add({ input, slice, steps: [{ writer, entries, writes: format }], readers: group });
      }
    }
  }

  // The chains: what one language writes, the next applies on, each writer its share of the golden's sequence.
  const sequence = expected.golden.apply.sequence.map(entry => entry.name);
  const through = name => sequence.slice(0, sequence.indexOf(name) + 1);
  const after = (from, to) => sequence.slice(sequence.indexOf(from) + 1, sequence.indexOf(to) + 1);
  await add({
    input: 'h5ad', chain: 'web-first', readers: ['anndata', 'scanpy', 'web'], steps: [
      { writer: 'copy', entries: through('computed again'), writes: 'zarr2-zip' },
      { writer: 'python', entries: after('computed again', 'clustering again'), writes: 'h5ad' },
      { writer: 'r', entries: after('clustering again', 'quality again'), writes: 'rds', reads: 'anndataR' },
      { writer: 'copy', entries: [], writes: 'zarr2-zip' },
    ],
  });
  await add({
    input: 'rds-sce', chain: 'r-first', readers: ['anndataR', 'anndata', 'scanpy'], steps: [
      { writer: 'r', entries: through('computed again'), writes: 'rds' },
      { writer: 'copy', entries: after('computed again', 'clustering again'), writes: 'zarr2-zip' },
      { writer: 'python', entries: after('clustering again', 'quality again'), writes: 'h5ad' },
    ],
  });
  await add({
    input: 'h5ad', chain: 'reduced', readers: ['anndata'], steps: [
      { writer: 'copy', entries: through('computed again'), writes: 'zarr2-zip' },
      { writer: 'python', entries: after('computed again', 'prepare again'), writes: 'h5ad' },
    ],
  });

  const pairs = [];
  for (const [writer, { takes }] of Object.entries(WRITERS)) {
    for (const reader of Object.keys(READERS)) {
      const takenFrom = Object.keys(INPUTS).filter(input => takes(input) && readersOf(writer, input).includes(reader));
      if (takenFrom.length > 0) pairs.push({ writer, reader, inputs: takenFrom });
    }
  }

  return {
    about: 'What every writer of an AnnData must write and every reader read back (scripts/generate-round-trip-cases.mjs).',
    schema: 1,
    sessions: SESSIONS,
    inputs,
    slices,
    writers: Object.fromEntries(Object.entries(WRITERS).map(([id, { repository, applies, writes }]) => [id, { repository, applies, writes }])),
    readers: READERS,
    pairs,
    expectations: Object.fromEntries(Object.entries(expectations).map(([id, value]) => [id, value])),
    cases,
  };
}

/** The table as the exact bytes of `anndata-round-trip.json`. */
export async function roundTripCasesJson() {
  return `${JSON.stringify(await roundTripCases(), null, 1)}\n`;
}

async function main() {
  const flags = process.argv.slice(2);
  const unknown = flags.filter(flag => flag !== '--check');
  if (unknown.length > 0) throw new Error(`Unknown argument ${unknown[0]}; the only one is --check`);
  const text = await roundTripCasesJson();
  const current = await readFile(ROUND_TRIP_CASES_PATH, 'utf8').catch(error => (error?.code === 'ENOENT' ? null : Promise.reject(error)));
  const file = relativePath(ROOT, ROUND_TRIP_CASES_PATH);
  if (current === text) {
    console.log(`current ${file}`);
  } else if (flags.includes('--check')) {
    console.log(`stale   ${file}\nRun node scripts/generate-round-trip-cases.mjs.`);
    process.exitCode = 1;
  } else {
    await writeFile(ROUND_TRIP_CASES_PATH, text);
    console.log(`wrote   ${file}`);
  }
}

if (wasStarted(import.meta)) await main();
