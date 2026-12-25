/**
 * The web app's side of the AnnData round-trip matrix
 * (`tests/fixtures/anndata-round-trip.json`, `scripts/generate-round-trip-cases.mjs`):
 * its writers run as a person's page runs them, and its reader reads what
 * any writer wrote, each compared with what the case expects.
 *
 * - **A page** (`openPage`): the input opened by the reader worker (in this
 *   thread) and its adapter (`BaseAnnDataAdapter`), on the cells the case's
 *   slice opens; a golden session restored onto it: what the file carries of
 *   computed results kept in the dataset's computed store
 *   (`session-serializer.js` `keepCarried`), the step's computed value mounted.
 * - **The copy and the save into the folder** (`writeEntries`): each entry
 *   of the step, one after another, planned against the dataset as stored
 *   (`planAnnDataCopy` over `adapter.readCopyTarget`, as "Save AnnData with
 *   this state…" plans its head, with the entry's `overwrite`) and written
 *   (`adapter.writeAnnDataCopy`, `adapter.writeInPlace` into the folder);
 *   the next entry plans against what the last one wrote, opened again.
 * - **The highlighted cells' `.h5ad` export** (`exportEntries`,
 *   `cell-export-page.mjs`): the step's session put back on a page that
 *   publishes the input as the app does, and the page holding the case's
 *   highlight exported.
 * - **The web reader** (`readWritten`): the written file opened as the app
 *   opens it (a MatrixMarket folder with its matrix read for every cell),
 *   its canonical dump (`anndata-dump.mjs`), its `uns['cellucid']` as the
 *   reader checks it.
 * - **What an export or `prepare()` wrote of an input** (`preparedAgainstInput`):
 *   each element against the input's own, row by row by cell name.
 * - **The comparison** (`compareWithExpected`): each element the case
 *   expects read where the reader presents it and compared, values with the
 *   golden's (`history-golden*.expected.json`, the session's own values for
 *   a field and a highlight): every cell by its name, so a store in another
 *   cell order (a priority order, an R object's) is compared cell for cell;
 *   what an apply took off, and what the input holds none of, absent; a
 *   store of some of the cells (the export) on the cells it holds.
 * - **Open defects** (`heldOpen`): a case's `open` mark names what it holds
 *   back; each such element must fail, and one that passes fails the test
 *   as an unrecorded fix.
 *
 * The plan of a step is compared row for row with the golden's
 * (`apply.sequence[entry].rows`; a subsample's recounted rows the table
 * holds). "Save AnnData with this state…" plans the head alone; each entry
 * is planned here at the planner, against the same target the action
 * builds, with the entry's `overwrite` as the action takes it.
 */
import './anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { constants as fsConstants, cpSync, existsSync, openAsBlob, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { AnnDataFileSource } from '../../assets/js/data/anndata-file-source.js';
import { AnnDataReaderClient, onMatrixShare } from '../../assets/js/data/anndata-reader-client.js';
import { BaseAnnDataAdapter } from '../../assets/js/data/base-anndata-adapter.js';
import { setNextCellSubsetRequest } from '../../assets/js/data/cell-subset-policy.js';
import { openDatasetStore, openTranscodedStore } from '../../assets/js/data/anndata/open.js';
import { readUnsCellucid, readUnsCellucidRecords } from '../../assets/js/data/anndata/uns.js';
import { requireCellucidFileMetadata } from '../../assets/js/data/anndata-cellucid-metadata.js';
import { valuesName } from '../../assets/js/data/kept/computed-format.js';
import { isArrayNode, isGroup } from '../../assets/js/formats/store.js';
import { elementPath } from '../../assets/js/data/anndata/element-slots.js';
import { createCellIdentity } from '../../assets/js/data/cell-identity.js';
import { openHistoryFile } from '../../assets/js/app/session/history-file.js';
import { keepCarried } from '../../assets/js/app/session/session-serializer.js';
import { mountRequestsOf } from '../../assets/js/app/compute/computed-value.js';
import { pathTo, valuesAt } from '../../assets/js/app/history/tree.js';
import { highlightColumn } from '../../assets/js/app/history/model.js';
import {
  analysesApplied, chooseStep, computedApplied, geneSetFrame, historyApplied, planAnnDataCopy, unwritableName,
} from '../../assets/js/app/history/exports/anndata-copy.js';
import { requireElementKey } from '../../assets/js/data/anndata/write/names.js';
import { relativePath } from '../../scripts/lib/relative-path.mjs';
import { memorySink } from './anndata-copy.mjs';
import { dumpRows, dumpStore, elementRow } from './anndata-dump.mjs';
import { folderHandle, scratchFolder } from './folder-handle.mjs';
import { serveFixtureHost } from './fixture-web-host.mjs';
import { ETAG, SERVER, installServer } from './served-anndata-server.mjs';
import { opfsOnDisk } from './opfs-on-disk.mjs';
import { siblingRoot } from '../../scripts/shared-files.mjs';
import { exportHighlighted } from './cell-export-page.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

/** The case table (`scripts/generate-round-trip-cases.mjs`). */
export const TABLE = JSON.parse(readFileSync(path.join(FIXTURES, 'anndata-round-trip.json'), 'utf8'));

/** The cases one driver runs in one tier, in the table's order. */
export function casesOf(driver, tier) {
  return TABLE.cases.filter(each => each.driver === driver && each.tier === tier);
}

/**
 * Why the cross-language tests beside the matrix (`anndata-round-trip-cross-language-*`) do not run in the tier
 * asked for, or false: the heavy tier (`CELLUCID_ROUND_TRIP_TIER=heavy`) runs the Suo cases only.
 */
export const BESIDE_THE_MATRIX = process.env.CELLUCID_ROUND_TRIP_TIER === 'heavy' ? 'the heavy tier runs the Suo cases only' : false;

/** A fixture input's path (`tests/fixtures/<fixture>`), or null for an input reached another way. */
export function inputPath(id) {
  const { fixture } = TABLE.inputs[id];
  return fixture === undefined ? null : path.join(FIXTURES, fixture);
}

/**
 * What the reader opens for a file or a folder of this disk, as a person's
 * pick hands it over: each file read when the reader reads it, as a picked
 * file is (a folder's thousands of chunk files are not read to open it).
 */
export async function sourceOfPath(where) {
  const lazy = async (full, name) => new File([await openAsBlob(full)], name, { lastModified: Math.trunc(statSync(full).mtimeMs) });
  if (!statSync(where).isDirectory()) return { file: await lazy(where, path.basename(where)) };
  const files = new Map();
  const entries = readdirSync(where, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && !entry.name.endsWith('.crswap'))
    .map(entry => relativePath(where, path.join(entry.parentPath, entry.name)))
    .sort();
  for (const key of entries) files.set(key, await lazy(path.join(where, key), path.basename(key)));
  return { files, rootName: path.basename(where) };
}

// ---------------------------------------------------------------------------
// The goldens

const goldens = new Map();

/**
 * A golden of the table (`sessions[id]`): its expected reading, and its
 * session file read whole as the app reads it (`openHistoryFile`): the
 * histories, every value, and what it carries of computed results.
 */
export async function goldenOf(id) {
  if (!goldens.has(id)) {
    goldens.set(id, (async () => {
      const files = TABLE.sessions[id];
      const expected = JSON.parse(readFileSync(path.join(FIXTURES, files.expected), 'utf8'));
      const bytes = readFileSync(path.join(FIXTURES, files.session));
      const file = await openHistoryFile(new Blob([bytes]), { signal: null, onProgress: null });
      const eager = await file.readEager();
      const rest = await file.readRest();
      const values = new Map([...eager.values, ...(rest.values ?? new Map())]);
      const journals = new Map((rest.journals ?? []).map(entry => [entry.history, entry.journal]));
      const histories = eager.history.histories.map(history => ({ ...history, journal: journals.get(history.id) ?? history.journal ?? [] }));
      const carried = {
        scopes: eager.computed?.scopes ?? new Map(),
        results: [...(eager.computed?.results ?? []), ...(rest.computed?.results ?? [])],
      };
      return { id, expected, histories, activeHistory: eager.history.activeHistory, values, carried, said: resultsSaid(values) };
    })());
  }
  return goldens.get(id);
}

/** What the session's `computed` values say of each result (its method, recipe and summary), by id. */
function resultsSaid(values) {
  const said = new Map();
  for (const value of values.values()) {
    if (!Array.isArray(value?.results) || value.inputs === undefined) continue;
    for (const result of value.results) {
      if (typeof result?.id === 'string' && !said.has(result.id)) said.set(result.id, { method: result.method, recipe: result.recipe, summary: result.summary });
    }
  }
  return said;
}

/** The entry of a golden's apply sequence named `name`; `columns`: the MuData golden's branch of a modality's names. */
export function entryOf(golden, name) {
  const { sequence, columns } = golden.expected.apply;
  const entry = name === 'columns' && columns !== undefined ? { history: null, branch: columns.branch, step: null } : sequence.find(each => each.name === name);
  if (entry === undefined) throw new Error(`${golden.id} has no apply entry ${name}`);
  return entry;
}

// ---------------------------------------------------------------------------
// A page: the dataset open, the session restored

/**
 * The input `source` open as the page opens it, on the cells the slice
 * opens (`subsample`: the table's seed and count, as a subsample opens), its
 * computed store on a disk of its own.
 */
export async function openPage(t, source, { slice = 'whole' } = {}) {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const client = new AnnDataReaderClient();
  t.after(() => client.close());
  const sliced = TABLE.slices[slice];
  if (slice === 'subsample') setNextCellSubsetRequest({ mode: 'subsample', method: 'uniform', k: sliced.n, seed: sliced.seed, strict: true });
  // A matrix read after its map (a MatrixMarket folder): its pass begins with the opening, and a copy is saved once
  // every cell's values are in, as a person's waits for the genes to arrive.
  let arriving = false;
  let arrived;
  const done = new Promise((resolve, reject) => { arrived = { resolve, reject }; });
  const stop = onMatrixShare(message => {
    if (message.client !== client) return;
    if (message.event === 'genes-arriving') arriving = true;
    else if (message.error !== undefined) arrived.reject(message.error);
    else arrived.resolve();
  });
  t.after(stop);
  await client.open(source);
  if (arriving) await done;
  const adapter = new BaseAnnDataAdapter(client);
  await adapter.initialize();
  return { client, adapter, slice };
}

/** The golden's carried computed results kept in the page's computed store, as a restore keeps them. */
async function restore(page, golden) {
  if (page.restored === golden.id) return;
  await keepCarried(page.adapter, golden.carried, golden.said, null);
  page.restored = golden.id;
}

/** The golden's histories with the entry's step shown: what the page's history snapshot answers there. */
function shownAt(golden, entry) {
  const choice = chooseStep(golden.histories, { activeHistory: golden.activeHistory, history: entry.history, branch: entry.branch, step: entry.step });
  const histories = golden.histories.map(each => (each.id === choice.history.id ? { ...each, headId: choice.step, activeBranch: choice.branch } : each));
  return { histories, activeHistory: choice.history.id, choice: chooseStep(histories, { activeHistory: choice.history.id }) };
}

/**
 * The cells the page has open, as the state's cell identity says them
 * (`cell-identity.js`, over the reader's cell subset): the original position
 * of each open cell, and which are known (null: every cell).
 */
function openCells(page, nOriginal) {
  const subset = page.client.cellSubset;
  const identity = createCellIdentity({ nObs: nOriginal, kept: subset?.kept ?? null, openOrder: subset?.openOrder ?? null });
  const positions = Uint32Array.from({ length: identity.kept?.length ?? nOriginal }, (_, i) => identity.originalAt(i));
  return { kept: identity.kept, positions };
}

/**
 * The step's computed value as the page mounts it: what the file holds of
 * a result is the file's own (`computed-data.js` `presented`), the rest
 * mounted from the computed store.
 */
async function mountAt(page, value) {
  const stored = new Map(page.adapter.getFileMetadata().computed.map(({ id, code, keys }) => [valuesName(id, code), new Set(keys)]));
  const results = value.results.flatMap(result => {
    const held = stored.get(valuesName(result.id, result.code));
    const rest = held === undefined ? result.elements : result.elements.filter(element => !held.has(`${element.modality ? `${element.modality}:` : ''}${element.slot}/${element.key}`));
    return rest.length === 0 ? [] : [{ ...result, elements: rest }];
  });
  const answer = await page.adapter.mount(mountRequestsOf({ results, inputs: value.inputs }));
  return { stored, snapshot: answer.snapshot };
}

/**
 * The plan of `entry` against the dataset as the page reads it, as the
 * save action plans its head (`anndata-copy-save.js` `planHead`), with the
 * entry's `overwrite`.
 */
async function planEntry(page, golden, entry, { inPlace }) {
  const { adapter } = page;
  const shown = shownAt(golden, entry);
  const { choice } = shown;
  const hashes = valuesAt(choice.live, choice.step);
  const valueOf = domain => golden.values.get(hashes[domain]);
  const path = inPlace ? [...new Set(pathTo(choice.live, choice.step).map(step => step.after?.computed).filter(hash => typeof hash === 'string'))] : [];
  const mountedOnPath = new Set(path.flatMap(hash => (golden.values.get(hash)?.results ?? []).map(result => result.id)));
  const value = valueOf('computed') ?? { results: [], inputs: {} };
  const { stored: storedResults } = await mountAt(page, value);
  const mapping = valueOf('mapping');
  const refOf = ({ slot, key, modality }) => ({ slot, key, modality: modality ?? null });
  const mounted = value.results.flatMap(result => result.elements.map(element => ({ result, ...refOf(element) })));
  // A result is here when the store kept it (the session carried it) or the file holds it.
  const kept = new Set(golden.carried.results.map(result => valuesName(result.id, result.code)));
  const here = ({ id, code }) => kept.has(valuesName(id, code)) || storedResults.has(valuesName(id, code));
  const stored = await adapter.readCopyTarget([], { without: mounted.map(refOf) });
  const notMade = mounted.filter(element => !here(element.result)).map(refOf);
  const columns = new Map();
  const readColumn = async (column, without) => {
    const at = `${without === notMade ? 'computed' : 'stored'}\u0000${column}`;
    if (!columns.has(at)) columns.set(at, (await adapter.readCopyTarget([column], { without })).columns[column] ?? null);
    return columns.get(at);
  };
  const listed = new Set(analysesApplied(stored.cellucid).map(each => each.key));
  const { expected } = golden;
  const cells = openCells(page, stored.nObs);
  const target = {
    nObs: stored.nObs,
    modalities: stored.modalities,
    obsColumns: stored.obsColumns,
    keysOf: ({ slot, modality }) => stored.elements[slot]?.[modality ?? ''] ?? [],
    columnsOf: element => stored.tables[elementPath(element)] ?? null,
    carried: result => (here(result) ? result.code : null),
    computedColumn: element => readColumn(element.key, notMade),
    colors: async column => (await adapter.readCopyTarget([], { colors: [column], without: mounted.map(refOf) })).colors[column] ?? null,
    cellucid: stored.cellucid,
    inPlace: stored.inPlace ?? [],
    analysisRecord: async key => (listed.has(key) ? (await adapter.readCopyTarget([], { analyses: [key], without: mounted.map(refOf) })).analyses[key] ?? null : null),
    geneIdOf: () => name => name,
    known: cells.kept,
    column: column => readColumn(column, mounted.map(refOf)),
    geneNames: geneSetFrame(mapping) === null ? null : (geneSetFrame(mapping).varAxis === 'raw' ? expected.dataset.raw.var_names : expected.dataset.var_names),
  };
  const made = await planAnnDataCopy({
    choice, valueOf, target, sessionSha256: expected.sha256, version: '0.9.8', appliedAt: '2026-12-09T00:00:00.000Z',
    inPlace, mountedOnPath, overwrite: entry.overwrite === true,
  });
  const refusal = unwritableName(made.plan, requireElementKey);
  if (refusal !== null) throw new Error(refusal);
  return made;
}

const plain = value => JSON.parse(JSON.stringify(value));

/**
 * Each entry of `entries` applied one after another by `writer` (`copy`,
 * `in-place`) from `source`: each a copy (or a save into the folder) of what
 * the one before it wrote, opened again. Answers what the last wrote (a
 * `.zarr.zip`'s bytes, or the folder) and each entry's plan rows.
 *
 * @returns {Promise<{source: Object, bytes: Uint8Array|null, plans: Array<{entry: string, rows: Object[]}>}>}
 */
export async function writeEntries(t, { writer, source, folder = null, golden, entries, slice }) {
  if (writer === 'cell-export') return exportEntries(t, { source, golden, entries, slice });
  let from = source;
  let bytes = null;
  const plans = [];
  const steps = entries.length === 0 ? [null] : entries;
  for (const name of steps) {
    const page = await openPage(t, from, { slice });
    try {
      let made = null;
      if (name !== null) {
        await restore(page, golden);
        const entry = entryOf(golden, name);
        made = await planEntry(page, golden, entry, { inPlace: writer === 'in-place' });
        plans.push({ entry: name, rows: plain(made.plan.rows) });
      }
      if (writer === 'copy') {
        const sink = memorySink();
        const result = await page.adapter.writeAnnDataCopy(made?.changes ?? {}, { sink, without: made?.computed.left ?? null });
        bytes = sink.bytes();
        assert.equal(bytes.length, result.bytes, 'the copy is as long as it says');
        from = { file: new File([bytes], 'copy.zarr.zip', { lastModified: 1_700_000_000_000 }) };
      } else if (writer === 'in-place') {
        if (made !== null) await page.adapter.writeInPlace(grantedFolder(folder), made.save, { without: made.computed.left });
        from = await sourceOfPath(folder);
      } else {
        throw new Error(`The web's driver writes no ${writer}`);
      }
    } catch (error) {
      throw new StepRefused(`entry:${name ?? '(none)'}`, `${writer}, entry ${name ?? '(none)'}: ${error.message}`, error);
    } finally {
      await page.client.close();
    }
  }
  return { source: from, bytes, plans };
}

/**
 * The highlighted cells of `source` exported as `.h5ad` (`cell-export-page.mjs`), the page put back at the last of
 * `entries` first (none: no session, the slice's cells highlighted as a person's lasso does). Answers it as
 * `writeEntries` does; an export that fails is a refusal of that entry.
 */
async function exportEntries(t, { source, golden, entries, slice }) {
  const name = entries.at(-1) ?? null;
  const { cells, highlight } = TABLE.slices[slice];
  try {
    const values = name === null ? null : stepValues(golden, entryOf(golden, name));
    const made = await exportHighlighted(t, source, {
      values, carried: golden?.carried ?? null, said: golden?.said ?? null, highlight, cells,
    });
    return { source: { file: new File([made.bytes], 'cells.h5ad', { lastModified: 1_700_000_000_000 }) }, bytes: made.bytes, plans: [] };
  } catch (error) {
    throw new StepRefused(`entry:${name ?? '(none)'}`, `cell-export, entry ${name ?? '(none)'}: ${error.message}`, error);
  }
}

/** Every domain's value at the entry's step of the golden. */
function stepValues(golden, entry) {
  const { choice } = shownAt(golden, entry);
  const hashes = valuesAt(choice.live, choice.step);
  return Object.fromEntries(Object.entries(hashes).map(([domain, hash]) => [domain, golden.values.get(hash)]));
}

/** The folder's handle, the browser's leave to write it given. */
function grantedFolder(folder) {
  return { ...folderHandle(folder), queryPermission: async () => 'granted', requestPermission: async () => 'granted' };
}

// ---------------------------------------------------------------------------
// The web reader

/**
 * What the web app reads of a written file: its presented root, its dump, and its `uns['cellucid']` as checked. A
 * MatrixMarket folder opens as its map, its matrix read after it (`transcode/matrix-market.js`): its matrix is read
 * for every cell and the root is the store that makes, as the reader worker swaps onto it.
 */
export async function readWritten(source) {
  const opened = await openDatasetStore({ source }, { decodedChunkCacheBytes: 64 * 1024 * 1024, transcoding: { memory: true } });
  if (opened.matrixStream !== null && opened.matrixStream !== undefined) {
    const { store } = await opened.matrixStream.ensure(opened.matrixStream.nObs);
    ({ root: opened.root } = await openTranscodedStore(store, { name: opened.name, layout: opened.layout, decodedBudget: opened.decodedBudget }));
  }
  const { root } = opened;
  await root.load();
  const dump = await dumpStore(root);
  const node = root.get('uns/cellucid');
  const metadata = isGroup(node) ? requireCellucidFileMetadata(await readUnsCellucid(node), 'local-user') : null;
  // The packages' records as stored (`history_applied`, `computed`, `analyses`), read as an apply plan reads them.
  const records = isGroup(node) ? { ...await readUnsCellucidRecords(node, {}), ...await readUnsCellucidRecords(node, {}, ['analyses']) } : {};
  return { opened, root, dump, metadata, records };
}

// ---------------------------------------------------------------------------
// The comparison with the expected

/** A computed element of a golden as its expected reading holds it (`from`: which value of which result). */
function computedValue(expected, held) {
  if (held.from === 'computed.elements') return expected.computed.elements[held.key];
  return expected.computed[held.from.split('.')[1]][held.result][held.key];
}

/** The rows of the store in the golden's cell order: each stored row's position among the golden's cells. */
async function cellOrderOf(root, prefix, names) {
  const obs = root.get(`${prefix}obs`);
  const index = typeof obs.attrs._index === 'string' ? obs.attrs._index : '_index';
  const stored = Array.from(await obs.get(index).read(), String);
  const at = new Map(names.map((name, i) => [name, i]));
  return stored.map(name => at.get(name) ?? -1);
}

/** Values as the golden writes them (`scripts/generate-history-golden.mjs` `jsonNumbers`): NaN is null, and an infinity its name. */
const listed = values => Array.from(values, value => (typeof value === 'bigint' ? Number(value) : typeof value !== 'number' || Number.isFinite(value) ? value : Number.isNaN(value) ? null : String(value)));

/** A column of the store read into the golden's cell order: `[values by golden cell]`, a cell not stored undefined; a gene's column (no `order`) as stored. */
function inGoldenOrder(values, order, n) {
  if (order === null) return Array.from(values);
  const out = new Array(n);
  order.forEach((cell, row) => { if (cell >= 0) out[cell] = values[row]; });
  return out;
}

/**
 * What a column of the store holds, by golden cell: a categorical's labels
 * (each typed as stored: an integer category stays a number, so a writer
 * that turns it into text differs), numbers, booleans (masked as null).
 */
async function columnByCell(node, order, n) {
  const kind = node.attrs?.['encoding-type'];
  if (kind === 'categorical') {
    const [stored, codes] = await Promise.all([node.get('categories').read(), node.get('codes').read()]);
    // Categories in their own type: booleans read as booleans (a flag the cell export writes as a categorical).
    const categories = node.get('categories').dtype?.kind === 'bool' ? Array.from(stored, Boolean) : listed(stored);
    return { categories, labels: inGoldenOrder(Array.from(codes, code => (Number(code) < 0 ? null : categories[Number(code)])), order, n) };
  }
  if (kind?.startsWith('nullable-')) {
    const [values, mask] = await Promise.all([node.get('values').read(), node.get('mask').read()]);
    const boolean = kind === 'nullable-boolean';
    return { values: inGoldenOrder(Array.from(values, (value, i) => (mask[i] ? null : boolean ? Boolean(value) : Number(value))), order, n) };
  }
  const values = await node.read();
  return { dtype: values.constructor.name, values: inGoldenOrder(listed(values), order, n) };
}

/** An array's rows by golden cell (`cells` true: rows are cells), each a list (NaN as null). */
async function rowsByCell(node, order, n, cells) {
  const values = await node.read();
  const [rows, width] = Array.from(node.shape, Number);
  const out = Array.from({ length: rows }, (_, row) => listed(values.subarray(row * width, (row + 1) * width)));
  return cells ? inGoldenOrder(out, order, n) : out;
}

/** A record of `uns` as the golden's expected holds one (`computed-copy-contract.test.mjs`' reading). */
async function recordOf(node) {
  if (isGroup(node) && (node.attrs['encoding-type'] === 'csr_matrix')) {
    const [indptr, indices, data] = await Promise.all(['indptr', 'indices', 'data'].map(part => node.get(part).read()));
    return { $sparse: 'csr', shape: Array.from(node.attrs.shape, Number), indptr: listed(indptr), indices: listed(indices), data: listed(data) };
  }
  if (isGroup(node)) {
    const out = {};
    for (const child of node.keys()) out[child] = await recordOf(node.get(child));
    return out;
  }
  if (node.attrs['encoding-type'] === 'null') return null;
  const read = await node.read();
  const kind = node.attrs['encoding-type'];
  if (kind === 'string') return Array.isArray(read) ? read[0] : read;
  if (kind === 'numeric-scalar') return node.dtype.kind === 'bool' ? Boolean(ArrayBuffer.isView(read) ? read[0] : read) : Number(ArrayBuffer.isView(read) ? read[0] : read);
  if (kind === 'string-array') return Array.from(read);
  if (node.dtype.kind === 'bool') return Array.from(read, Boolean);
  return { shape: Array.from(node.shape, Number), values: listed(read) };
}

/**
 * A value by golden cell (each array of `n`, at any depth) on the cells a
 * store holds alone (`order`: each stored row's golden cell), in stored
 * order: a store of some of the cells (an export of the highlighted ones)
 * is compared on those.
 */
function onStored(value, order, n) {
  if (order === null || order.length === n) return value;
  if (Array.isArray(value)) return value.length === n ? order.map(cell => value[cell]) : value;
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, onStored(item, order, n)]));
  return value;
}

/** Two values as the golden writes them: an empty string when they are one, else each from a little before where they first differ. */
function againstGolden(name, actual, wanted) {
  const [one, other] = [actual, wanted].map(value => String(JSON.stringify(value)));
  if (one === other) return '';
  let at = 0;
  while (one[at] === other[at]) at++;
  const from = text => `${at > 40 ? '…' : ''}${text.slice(Math.max(0, at - 40), at + 120)}`;
  return `${name}: ${from(one)} where the golden holds ${from(other)}`;
}

/**
 * One element of a written store against the golden: an empty string when it
 * is as expected, else what differs (or that it is absent).
 */
async function elementAgainst(root, name, held, context) {
  const { expected, names, n, sessionValue } = context;
  const prefix = name.includes(':') ? `mod/${name.split(':')[0]}/` : '';
  const local = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
  const [slot, ...rest] = local.split('/');
  const key = rest.join('/');
  const frame = root.get(`${prefix}${slot === 'raw' ? 'raw/var' : slot}`);
  if (!isGroup(frame)) return `${name}: absent (no ${slot})`;
  const node = slot === 'raw' ? frame.get(key.slice('var/'.length)) : frame.get(key);
  if (node === null || node === undefined || (!isGroup(node) && !isArrayNode(node))) return `${name}: absent`;
  const computed = held.content === 'computed';
  const order = slot === 'obs' || slot === 'obsm' || slot === 'obsp' || (computed && slot === 'layers') ? await cellOrderOf(root, prefix, names) : null;
  const want = computed ? computedValue(expected, held) : null;
  // The golden's value of each cell of a modality, on the dataset's cells: a store of every cell holds none of the ones the modality did not measure.
  const measured = prefix === '' || order === null ? null : expected.dataset.mod[prefix.split('/')[1]].obs_names;
  const onCells = values => (measured === null || measured.length === n ? values : Array.from(inGoldenOrder(values, measured.map(cell => names.indexOf(cell)), n), value => value ?? null));
  const differs = (whole, wholeWanted) => {
    const [actual, wanted] = [onStored(whole, order, n), onStored(wholeWanted, order, n)];
    return againstGolden(name, actual, wanted);
  };
  if (held.content === 'own') return ownAgainst(node, name, held, { ...context, order });
  if (held.content === 'record') return isGroup(node) ? '' : `${name}: not a mapping`;
  // A result made again by the page that exports it (the session holds its recipe alone): its values no golden holds.
  if (held.content === 'made') return '';
  if (held.content === 'domain') return domainAgainst(node, name, held, { ...context, order, root });
  // A computed element: its values as the golden's expected holds them.
  if (want.categories !== undefined) {
    const column = await columnByCell(node, order, n);
    const categories = held.categories ?? want.categories;
    const labels = onCells(want.codes.map(code => (code < 0 ? null : categories[code])));
    return differs({ categories: column.categories, labels: column.labels }, { categories, labels });
  }
  // As a page holds it (`form: 'viewer'`, the cell export): flags as a categorical of booleans, numbers float32.
  if (want.encoding !== undefined) {
    const column = await columnByCell(node, order, n);
    return differs(held.form === 'viewer' && column.labels !== undefined ? column.labels.map(label => label ?? null) : column.values, want.values);
  }
  if (want.dtype !== undefined) {
    const column = await columnByCell(node, order, n);
    if (held.form === 'viewer' && column.labels !== undefined) return differs(column.labels.map(label => label ?? null), want.values);
    const values = want.dtype === 'bool' ? column.values.map(Boolean) : column.values.map(value => (value === undefined ? null : value));
    const wanted = held.form === 'viewer' && column.dtype === 'Float32Array' ? want.values.map(value => (value === null ? null : Math.fround(value))) : want.values;
    return differs(values, onCells(wanted));
  }
  if (want.columns !== undefined) {
    const columns = Array.from(node.attrs['column-order'], String);
    const read = await Promise.all(columns.map(column => node.get(column).read()));
    const rows = Array.from({ length: read[0].length }, (_, row) => {
      const of = listed(read.map(values => values[row]));
      return slot === 'obsm' && of.every(value => value === null) ? null : of;
    });
    const byCell = slot === 'obsm' ? inGoldenOrder(rows, order, n) : rows;
    return differs({ columns, rows: byCell }, { columns: want.columns, rows: want.rows });
  }
  if (want.table !== undefined) {
    // A table of rows of its own: its columns by name, each a row's value; a column's categories by the names an apply gave them.
    const columns = Array.from(node.attrs['column-order'], String);
    const read = await Promise.all(columns.map(column => node.get(column).read()));
    return differs(columns.map((column, at) => ({ name: column, values: listed(read[at]) })), want.table.map(({ name: column, values }) => ({ name: column, values: want.labels.includes(column) ? values.map(value => held.names?.[value] ?? value) : values })));
  }
  // Counts without their ambient RNA: a matrix of the cells by the genes, only its rows by cell.
  if (want.of !== undefined) return graphAgainst(node, name, want, order, context.doubles === true, false);
  if (want.nnz !== undefined) return graphAgainst(node, name, want, order, context.doubles === true);
  if (want.rows !== undefined) {
    const rows = (await rowsByCell(node, order, n, slot === 'obsm' || slot === 'layers')).map(row => (row.every(value => value === null) ? null : row));
    return differs(rows, onCells(want.rows));
  }
  if (held.structure === 'uns.cell') {
    // A cell by its row in the store's order (a store in priority order moves it with the cells): the golden's row of that cell.
    const rowOf = await cellOrderOf(root, prefix, names);
    const stored = await recordOf(node);
    const cell = row => (Number.isInteger(row) && row >= 0 && row < rowOf.length ? rowOf[row] : row);
    return differs(typeof stored === 'number' ? cell(stored) : { ...stored, values: stored.values.map(cell) }, want.value);
  }
  return differs(await recordOf(node), want.value);
}

/**
 * A sparse matrix against the golden's fingerprint of it: shape, nnz, sums, and the sampled rows, each cell by name
 * (of a graph, its columns too: `graph`; a matrix that is no graph is dense where the matrix it is made of is). Its
 * values are float32, or (`doubles`, an R object's) doubles each of which is a float32 value.
 */
async function graphAgainst(node, name, want, order, doubles, graph = true) {
  const dense = !graph && isArrayNode(node);
  if (!dense && (!isGroup(node) || !['csr_matrix', 'csc_matrix'].includes(node.attrs['encoding-type']))) return `${name}: not a sparse matrix`;
  const [indptr, indices, data] = dense ? [[], [], await node.read()] : await Promise.all(['indptr', 'indices', 'data'].map(part => node.get(part).read()));
  const shape = Array.from(dense ? node.shape : node.attrs.shape, Number);
  // Every entry by golden cell: (row, column, weight).
  const entries = [];
  const csr = !dense && node.attrs['encoding-type'] === 'csr_matrix';
  if (dense) data.forEach((value, at) => { if (value !== 0) entries.push([order[Math.floor(at / shape[1])], at % shape[1], value]); });
  for (let line = 0; line + 1 < indptr.length; line++) {
    for (let k = Number(indptr[line]); k < Number(indptr[line + 1]); k++) {
      const [r, c] = csr ? [line, Number(indices[k])] : [Number(indices[k]), line];
      entries.push([order[r], graph ? order[c] : c, data[k]]);
    }
  }
  const failures = [];
  if (JSON.stringify(shape) !== JSON.stringify(want.shape)) failures.push(`shape ${shape}`);
  if (entries.length !== want.nnz) failures.push(`nnz ${entries.length}`);
  const float32 = data instanceof Float32Array || (doubles && data instanceof Float64Array && data.every(value => Math.fround(value) === value));
  if (!float32) failures.push(`weights ${data.constructor.name}`);
  const sum = entries.reduce((total, entry) => total + entry[2], 0);
  if (Math.abs(sum - want.data_sum) > 1e-6 * Math.max(1, Math.abs(want.data_sum))) failures.push(`weights sum ${sum}`);
  const indexSum = entries.reduce((total, entry) => total + entry[1], 0);
  if (graph && indexSum !== want.index_sum) failures.push(`index sum ${indexSum}`);
  for (const [cell, row] of Object.entries(want.rows)) {
    const got = entries.filter(entry => entry[0] === Number(cell)).map(entry => [entry[1], entry[2]]).sort((a, b) => a[0] - b[0]);
    const wanted = row.indices.map((column, i) => [column, row.data[i]]).sort((a, b) => a[0] - b[0]);
    if (JSON.stringify(got) !== JSON.stringify(wanted)) failures.push(`row ${cell}`);
  }
  return failures.length === 0 ? '' : `${name}: ${failures.join(', ')}`;
}

/** An element of the dataset's own (its relabels applied) against the golden's dataset. */
async function ownAgainst(node, name, held, { expected, n, order }) {
  const { dataset } = expected;
  const differs = (whole, wholeWanted) => {
    const [actual, wanted] = [onStored(whole, order, n), onStored(wholeWanted, order, n)];
    return againstGolden(name, actual, wanted);
  };
  if (held.from !== 'dataset') {
    // A column an apply wrote as the object then holds it (the categoricals golden's own).
    const at = Number(/\[(\d+)\]/.exec(held.from)[1]);
    const want = expected.apply.sequence[at].obs[held.key.slice('obs/'.length)];
    const column = await columnByCell(node, order, n);
    return differs({ categories: column.categories, labels: column.labels }, { categories: want.categories, labels: want.codes.map(code => (code < 0 ? null : want.categories[code])) });
  }
  const [slot, key] = [held.key.split('/')[0], held.key.split('/').slice(1).join('/')];
  if (slot === 'obs') {
    const own = dataset.obs[key];
    const categories = held.categories ?? own.categories;
    const column = await columnByCell(node, order, n);
    // A relabel keeps each cell's code: the label at the code is the category the relabel left there.
    const labels = own.codes.map(code => (code < 0 ? null : categories[own.categories.indexOf(own.categories[code])]));
    return differs({ categories: column.categories, labels: column.labels }, { categories, labels });
  }
  if (slot === 'var') {
    const column = await columnByCell(node, null, null);
    return differs((column.labels ?? column.values).map(String), dataset.var[key].map(String));
  }
  if (slot === 'obsm') {
    const rows = await rowsByCell(node, order, n, true);
    return differs(rows.map(row => row.map(value => Math.fround(value))), dataset.obsm[key].map(row => row.map(value => Math.fround(value))));
  }
  return '';
}

/** An element a domain of the session wrote (a field, a highlight, a gene set's column, an analysis's record). */
async function domainAgainst(node, name, held, { expected, n, order, root, sessionValue }) {
  const differs = (whole, wholeWanted) => {
    const [actual, wanted] = [onStored(whole, order, n), onStored(wholeWanted, order, n)];
    return JSON.stringify(actual) === JSON.stringify(wanted) ? '' : `${name}: ${JSON.stringify(actual).slice(0, 160)} where the session holds ${JSON.stringify(wanted).slice(0, 160)}`;
  };
  if (held.kind === 'gene-set') {
    const at = Number(/\[(\d+)\]/.exec(held.from)[1]);
    const want = expected.apply.sequence[at].var_columns.find(each => each.name === name.slice(name.lastIndexOf('/') + 1));
    if (want === undefined) return '';
    return differs(Array.from(await node.read(), Boolean), want.values);
  }
  if (held.kind === 'analysis-result') return analysisAgainst(node, name, await analysisAsHeld(expected.apply.analyses[held.key], root, expected));
  const want = sessionValue(held);
  if (want === null) return '';
  const column = await columnByCell(node, order, n);
  if (want.labels !== undefined) return differs({ categories: column.categories, labels: column.labels }, want);
  if (want.flags !== undefined) return differs(column.values.map(value => (value === null ? null : Boolean(value))), want.flags);
  return differs(column.values.map(value => (value === null || value === undefined ? null : Math.fround(value))), want.values);
}

/**
 * The shared record (`apply.analyses[key]`) as the written object names its grouping column and that column's
 * categories. The record names them as the golden's sequence leaves them; a save into the folder renames no column of
 * its own and no category of one (its `column-renamed` and `categories-renamed` rows are not applied), so what it
 * writes names what the folder holds, the one the sequence renamed from. A record names a category as a field of a
 * record array or a column of a data frame, an enrichment's table in the values of its column `group`.
 */
async function analysisAsHeld(want, root, expected) {
  const groupby = want?.params?.groupby;
  const obs = root.get('obs');
  if (typeof groupby !== 'string' || !isGroup(obs)) return want;
  const renames = expected.apply.sequence.flatMap(entry => entry.rows ?? []).filter(row => row.status === 'write');
  const columns = Array.from(obs.attrs['column-order'] ?? [], String);
  const column = columns.includes(groupby) ? groupby
    : renames.filter(row => row.kind === 'column-renamed' && row.name === groupby).map(row => row.from[0]).find(name => columns.includes(name));
  if (column === undefined) return want;
  const categories = Array.from(await obs.get(column).get('categories').read(), String);
  const held = name => (categories.includes(name) ? name
    : renames.find(row => row.kind === 'categories-renamed' && row.column === groupby && row.name === name)?.from[0] ?? name);
  const named = list => list.map(each => (each.name === 'group' ? { ...each, values: each.values.map(held) } : { ...each, name: held(each.name) }));
  return Object.fromEntries(Object.entries(want).map(([part, value]) => {
    if (part === 'params') return [part, { ...value, groupby: column }];
    if (value?.$records !== undefined) return [part, { $records: { ...value.$records, fields: named(value.$records.fields) } }];
    if (value?.$frame !== undefined) return [part, { $frame: { ...value.$frame, columns: named(value.$frame.columns) } }];
    return [part, value];
  }));
}

/** A value as JSON with each mapping's keys sorted: a record read back in any key order is the same record. */
const keyed = value => JSON.stringify(value, (_, item) => (item !== null && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : item));

/**
 * An analysis's result against the shared record (`apply.analyses[key]`),
 * as an object keeps one: each record array's fields, each frame's index and
 * columns, every other part as `recordOf` reads it.
 */
async function analysisAgainst(node, name, want) {
  if (!isGroup(node)) return `${name}: not a record`;
  const failures = [];
  const valueOf = values => listed(Array.from(values, value => (typeof value === 'string' ? value : Number(value))));
  for (const [part, wanted] of Object.entries(want)) {
    const child = node.get(part);
    if (child === null || child === undefined) { failures.push(`${part} absent`); continue; }
    if (wanted?.$records !== undefined) {
      const fields = child.dtype?.fields?.map(field => field.name) ?? [];
      if (JSON.stringify(fields) !== JSON.stringify(wanted.$records.fields.map(field => field.name))) { failures.push(`${part}'s fields ${fields}`); continue; }
      for (const field of wanted.$records.fields) {
        if (JSON.stringify(valueOf(await child.readField(field.name))) !== JSON.stringify(field.values)) failures.push(`${part}[${field.name}]`);
      }
    } else if (wanted?.$frame !== undefined) {
      const index = typeof child.attrs._index === 'string' ? child.attrs._index : '_index';
      if (JSON.stringify(Array.from(await child.get(index).read(), String)) !== JSON.stringify(wanted.$frame.index)) failures.push(`${part}'s index`);
      for (const column of wanted.$frame.columns) {
        const at = child.get(column.name);
        if (at === null || at === undefined || JSON.stringify(valueOf(await at.read())) !== JSON.stringify(column.values)) failures.push(`${part}[${column.name}]`);
      }
    } else if (keyed(await recordOf(child)) !== keyed(wanted)) {
      failures.push(`${part}: ${JSON.stringify(await recordOf(child)).slice(0, 120)}`);
    }
  }
  return failures.length === 0 ? '' : `${name}: ${failures.join(', ')}`;
}

/**
 * The session's own value of a field or highlight at the case's last entry,
 * by golden cell over `known` (the open cells; every cell when null): a
 * categorical's labels, numbers (none as null), or a group's flags (a cell
 * not known as null).
 */
function sessionValues(golden, entryName, known) {
  const entry = entryOf(golden, entryName);
  const { choice } = shownAt(golden, entry);
  const hashes = valuesAt(choice.live, choice.step);
  const overlays = golden.values.get(hashes['field-overlays']);
  const highlights = golden.values.get(hashes.highlights);
  const n = golden.expected.dataset.n_obs;
  const open = known === null ? null : new Set(known);
  const isOpen = cell => open === null || open.has(cell);
  const cellsOf = cells => (cells === null ? Array.from({ length: n }, (_, i) => i) : Array.from(cells));
  return held => {
    if (held.kind === 'highlight') {
      for (const page of highlights?.pages ?? []) {
        for (const group of page.groups) {
          if (highlightColumn(page.name, page.id, group.label, group.id) !== held.row) continue;
          const members = new Set(group.cells);
          return { flags: Array.from({ length: n }, (_, cell) => (isOpen(cell) ? members.has(cell) : null)) };
        }
      }
      return null;
    }
    const field = (overlays?.userFields ?? []).find(each => !each.deleted && each.key === held.row);
    if (field === undefined) return null;
    if (field.kind === 'category') {
      const cells = cellsOf(field.codes.cells);
      const missing = 2 ** (8 * field.codes.values.BYTES_PER_ELEMENT) - 1;
      const labels = new Array(n).fill(null);
      cells.forEach((cell, i) => { if (isOpen(cell) && field.codes.values[i] !== missing) labels[cell] = field.categories[field.codes.values[i]]; });
      return { categories: [...field.categories], labels };
    }
    if (field.values === undefined) return null;
    const cells = cellsOf(field.values.cells);
    const values = new Array(n).fill(null);
    cells.forEach((cell, i) => { if (isOpen(cell) && !Number.isNaN(field.values.values[i])) values[cell] = Math.fround(field.values.values[i]); });
    return { values };
  };
}

/**
 * Each element the case expects of the written store, against the golden:
 * `{failures: Map<path, why>, compared: string[]}`. An element an apply took
 * off and one the input holds none of must be absent; an element held is
 * compared with its values. `uns['cellucid']`'s record of computed results
 * must name each computed element under its result.
 */
export async function compareWithExpected(reading, kase) {
  const failures = new Map();
  const compared = [];
  if (kase.expect === 'own') return { failures, compared };
  const expectation = TABLE.expectations[kase.expect];
  const golden = await goldenOf(expectation.session);
  const { expected } = golden;
  const names = expected.dataset.obs_names;
  const n = expected.dataset.n_obs;
  const known = TABLE.slices[expectation.slice]?.cells ?? null;
  // An R object holds no float32: what cellucid-r writes there is a double of each float32 value, and a copy of the
  // object writes what it read.
  const doubles = kase.steps.some(step => step.writer === 'r');
  const context = { expected, names, n, doubles, sessionValue: sessionValues(golden, expectation.through, known) };
  const notHeld = new Map((kase.notHeld ?? []).map(each => [each.element, each.why]));
  const { root } = reading;
  for (const [name, held] of Object.entries(expectation.elements)) {
    if (notHeld.has(name)) {
      const why = await elementAgainst(root, name, held, context).catch(error => `${name}: ${error.message}`);
      if (notHeld.get(name) === 'input' && !/absent/.test(why)) failures.set(name, `${name}: the input holds none of it, yet it is here`);
      continue;
    }
    compared.push(name);
    const why = await elementAgainst(root, name, held, context).catch(error => `${name}: ${error.stack ?? error.message}`);
    if (why !== '') failures.set(name, why);
  }
  for (const [name, held] of Object.entries(expectation.absent)) {
    const why = await elementAgainst(root, name, held, context).catch(() => 'absent');
    if (!/absent/.test(why) && why !== `${name}: absent`) {
      const present = await elementAgainst(root, name, { content: 'record' }, context).catch(() => 'absent');
      if (!/absent/.test(present)) failures.set(name, `${name}: still here after the apply took it off (${held.gone}${held.to ? ` to ${held.to}` : ''})`);
    }
  }
  // A store that keeps no record of what was applied (the cell export) is compared on its elements alone.
  if (expectation.records === false) return { failures, compared };
  // The record of computed results names every computed element held, under its result, and no element that is not.
  const record = new Map(computedApplied(reading.records).map(({ id, keys }) => [id, new Set(keys)]));
  for (const [id, keys] of record) {
    for (const key of keys) {
      if (expectation.elements[key] === undefined && !notHeld.has(key)) failures.set(key, `${key}: uns['cellucid']['computed'] names it under ${id}, yet the case holds no such element`);
    }
  }
  // The first apply that wrote is recorded as the golden says it (`history_applied`), stamped by the package that wrote.
  const [first] = historyApplied(reading.records);
  const writer = kase.steps[0].writer;
  const stamp = writer === 'python' ? 'python' : writer === 'r' ? 'r' : 'web';
  // A save into the folder records its own provenance (the expectation's), a copy the golden's.
  const provenance = expectation.provenance ?? expected.apply.provenance;
  if (provenance !== undefined && kase.steps.length === 1) {
    for (const [key, value] of Object.entries(provenance)) {
      if (keyed(first?.[key]) !== keyed(value)) failures.set(`provenance.${key}`, `history_applied's first apply: ${key} ${JSON.stringify(first?.[key])?.slice(0, 160)} where the golden says ${JSON.stringify(value).slice(0, 160)}`);
    }
    if (first?.package !== stamp) failures.set('provenance.package', `history_applied's first apply is by ${first?.package}, not ${stamp}`);
  }
  for (const [name, held] of Object.entries(expectation.elements)) {
    if (held.content !== 'computed' || notHeld.has(name) || failures.has(name)) continue;
    // The result the last apply left the element under (the cut's refinement holds `leiden_R` at the end).
    const result = held.result ?? expected.computed.record.findLast(each => each.keys.includes(held.key))?.id;
    if (!record.get(result)?.has(name)) failures.set(name, `${name}: held, yet uns['cellucid']['computed'] does not name it under its result`);
  }
  return { failures, compared };
}

/**
 * A case's open marks for `reader`, held: each element a mark names must
 * have failed, and is taken off the failures; one that passed is an
 * unrecorded fix. Answers the failures left and the fixes found.
 */
export function heldOpen(kase, reader, failures) {
  const left = new Map(failures);
  const fixed = [];
  for (const mark of kase.open ?? []) {
    if (mark.reader !== reader || mark.elements === undefined) continue;
    for (const name of mark.elements) {
      if (left.has(name)) left.delete(name);
      else fixed.push(`${name} (open ${mark.entry})`);
    }
  }
  return { left, fixed };
}

/** Whether a sibling's store a heavy case reads is here (`cellucid-datasets:suo`): its folder, or null. */
export function storeOf(id) {
  const [repository, name] = TABLE.inputs[id].store.split(':');
  // Found as every sibling is (its variable, else beside this checkout); the web's own drivers ask for no
  // interpreter, so the Python package's helper is not what finds it.
  const root = siblingRoot(repository);
  const folder = root === null ? null : path.join(root, 'anndata', `${name}.zarr`);
  return folder !== null && existsSync(folder) ? folder : null;
}

// ---------------------------------------------------------------------------
// One case of the web's writers, read by the web

/** Where a served input is answered (`served-anndata-server.mjs`, the Python server's twin) and a remote one is hosted. */
const REMOTE_HOST = 'https://data.example/';

/**
 * The input of a case as the page opens it: a fixture file or folder of
 * this disk (an in-place save's folder a copy of it in the scratch space,
 * since the save writes it), a store a server serves (`served-*`: a
 * Cellucid server's twin answering as `cellucid serve` does), or a file on
 * a web host (`remote`), read in place by ranges.
 */
export async function inputSource(t, id, { writer }) {
  const input = TABLE.inputs[id];
  if (input.source === 'served' || input.source === 'remote') {
    const of = TABLE.inputs[input.of];
    const where = path.join(FIXTURES, of.fixture);
    const name = path.basename(where);
    const bytes = new Uint8Array(readFileSync(where));
    if (input.source === 'served') {
      const kind = of.format === 'zarr' ? 'zarr' : of.format;
      const url = `_cellucid/anndata/${name}`;
      installServer(t, { file: { url, kind, layout: of.layout === 'zip' ? 'zip' : 'file', size: bytes.length, etag: ETAG }, bytes, type: kind, counts: of.format === 'rds' ? null : undefined });
      return { source: { file: { url: `${SERVER}/${url}`, size: bytes.length, name } }, folder: null };
    }
    serveFixtureHost(t, { prefix: REMOTE_HOST, root: pathToFileURL(`${FIXTURES}/`) });
    return { source: { file: { url: `${REMOTE_HOST}${of.fixture}`, size: bytes.length, name } }, folder: null };
  }
  const where = input.source === 'store' ? storeOf(id) : inputPath(id);
  if (where === null) throw new Error(`The input ${id} is not on this machine (${input.store ?? input.fixture}).`);
  if (writer !== 'in-place') return { source: await sourceOfPath(where), folder: null };
  const folder = path.join(scratchFolder(t, 'cellucid-round-trip-'), path.basename(where));
  // A copy-on-write clone where the disk makes one (APFS), so a large store is not written twice.
  cpSync(where, folder, { recursive: true, mode: fsConstants.COPYFILE_FICLONE });
  return { source: await sourceOfPath(folder), folder };
}

/** The plan rows a case's expectation says for each entry (`plan.entries`: the golden's own; `plan.rows`: recounted), or null. */
function expectedPlans(expectation, golden) {
  if (expectation?.plan === null || expectation?.plan === undefined) return null;
  if (expectation.plan.rows !== undefined) return new Map(expectation.plan.rows.map(each => [each.entry, each.rows]));
  return new Map(expectation.plan.entries.map(name => [name, entryOf(golden, name).rows]));
}

/** A sparse or dense matrix's values by row and column: `at(row, column)`. */
async function matrixValues(node) {
  if (isArrayNode(node)) {
    const values = await node.read();
    const width = Number(node.shape[1]);
    return (row, column) => Number(values[row * width + column]);
  }
  const shape = Array.from(node.attrs.shape, Number);
  const csr = node.attrs['encoding-type'] === 'csr_matrix';
  const [data, indices, indptr] = await Promise.all(['data', 'indices', 'indptr'].map(part => node.get(part).read()));
  const dense = new Float64Array(shape[0] * shape[1]);
  for (let line = 0; line + 1 < indptr.length; line++) {
    for (let k = Number(indptr[line]); k < Number(indptr[line + 1]); k++) {
      const [row, column] = csr ? [line, Number(indices[k])] : [Number(indices[k]), line];
      dense[row * shape[1] + column] += Number(data[k]);
    }
  }
  return (row, column) => dense[row * shape[1] + column];
}

/**
 * What an input is made to hold of its dataset (`holds`: X, the names, its
 * own columns, a loom's columns as labels, its embedding), read in what
 * was written and compared with the golden's dataset value for value, each
 * cell by its name; a graph it holds (`graph`) written.
 */
async function holdsAgainstDataset(reading, input) {
  const failures = new Map();
  const { dataset } = (await goldenOf(input.dataset)).expected;
  const { root } = reading;
  const obs = root.get('obs');
  const stored = Array.from(await obs.get(typeof obs.attrs._index === 'string' ? obs.attrs._index : '_index').read(), String);
  const at = new Map(dataset.obs_names.map((name, i) => [name, i]));
  const order = stored.map(name => at.get(name) ?? -1);
  const n = dataset.n_obs;
  const differs = (name, actual, wanted) => {
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) failures.set(name, `${name}: ${JSON.stringify(actual).slice(0, 160)} where the dataset holds ${JSON.stringify(wanted).slice(0, 160)}`);
  };
  const genes = root.get('var');
  const geneNames = Array.from(await genes.get(typeof genes.attrs._index === 'string' ? genes.attrs._index : '_index').read(), String);
  for (const held of input.holds) {
    const [name, as] = held.split(':');
    const node = root.get(name);
    if (name.startsWith('mod/')) continue;
    if (name === 'obs_names') { differs(name, [...stored].sort(), [...dataset.obs_names].sort()); continue; }
    if (name === 'var_names') { differs(name, geneNames, dataset.var_names); continue; }
    if (node === null || node === undefined) { failures.set(name, `${name}: the input holds it, yet it is not written`); continue; }
    if (name === 'X') {
      const value = await matrixValues(node);
      const want = dataset.X;
      const expectedAt = new Float64Array(n * want.shape[1]);
      for (let row = 0; row < n; row++) for (let k = want.indptr[row]; k < want.indptr[row + 1]; k++) expectedAt[row * want.shape[1] + want.indices[k]] = want.data[k];
      const gene = new Map(dataset.var_names.map((each, i) => [each, i]));
      const wrong = [];
      order.forEach((cell, row) => geneNames.forEach((each, column) => {
        if (value(row, column) !== expectedAt[cell * want.shape[1] + gene.get(each)] && wrong.length < 3) wrong.push(`${dataset.obs_names[cell]}/${each}`);
      }));
      if (wrong.length > 0 || stored.length !== n) failures.set(name, `X: other values at ${wrong.join(', ')}`);
    } else if (name.startsWith('obs/')) {
      const own = dataset.obs[name.slice('obs/'.length)];
      const column = await columnByCell(node, order, n);
      const labels = column.labels ?? column.values.map(value => (value === null ? null : String(value)));
      differs(name, as === 'labels' ? labels : { categories: column.categories, labels }, as === 'labels' ? own.codes.map(code => own.categories[code] ?? null) : { categories: own.categories, labels: own.codes.map(code => own.categories[code] ?? null) });
    } else if (name.startsWith('var/')) {
      const column = await columnByCell(node, null, null);
      differs(name, (column.labels ?? column.values).map(String), dataset.var[name.slice('var/'.length)].map(String));
    } else if (name.startsWith('obsm/')) {
      const rows = await rowsByCell(node, order, n, true);
      differs(name, rows.map(row => row?.map(value => Math.fround(value))), dataset.obsm[name.slice('obsm/'.length)].map(row => row.map(value => Math.fround(value))));
    }
  }
  const written = new Set(reading.dump.map(row => row.path));
  for (const name of input.graph ?? []) if (!written.has(name)) failures.set(name, `${name}: the input holds it, yet it is not written`);
  return failures;
}

/**
 * A case with no session (`expect: own`): what the input was made to hold,
 * against its dataset (`holdsAgainstDataset`); every other element the web
 * reads of the input (a store's own records and graphs, all of a sample
 * store), written as it is: the canonical dumps of both compared. A sparse
 * matrix's digest is its CSR form however it is stored (a copy writes X
 * gene-major); the copy's own record (`uns/cellucid`) is its own.
 */
async function ownAgainstInput(reading, source, input) {
  const failures = input.dataset === null ? new Map() : await holdsAgainstDataset(reading, input);
  const compared = new Set(input.dataset === null ? [] : input.holds.map(each => each.split(':')[0]));
  const before = await readWritten(source);
  const sparse = new Set(['csr_matrix', 'csc_matrix']);
  const written = dumpRows(reading.dump);
  for (const row of before.dump) {
    if (row.path === 'uns/cellucid' || compared.has(row.path)) continue;
    const other = written.get(row.path) ?? null;
    if (other === null) { failures.set(row.path, `${row.path}: the input holds it, yet it is not written`); continue; }
    const same = (a, b) => JSON.stringify({ ...a, encoding: sparse.has(a.encoding) ? 'sparse' : a.encoding }) === JSON.stringify({ ...b, encoding: sparse.has(b.encoding) ? 'sparse' : b.encoding });
    if (!same(row, other)) failures.set(row.path, `${row.path}: ${JSON.stringify(other)} where the input holds ${JSON.stringify(row)}`);
  }
  await before.opened.close?.();
  return failures;
}

/** Where an element of the table is held in a store: `<modality>:<path>` under `mod/<modality>`. */
const storePath = name => (name.includes(':') ? `mod/${name.split(':')[0]}/${name.split(':')[1]}` : name);

/** The names of a frame (`obs`, `var`, `raw/var`, a modality's), as text. */
async function frameNames(root, frame) {
  const node = root.get(frame);
  if (node === null || node === undefined) return null;
  return Array.from(await node.get(typeof node.attrs._index === 'string' ? node.attrs._index : '_index').read(), String);
}

/** A column as stored, its values typed as read: a categorical's categories (numbers stay numbers) and each row's label. */
async function typedColumn(node) {
  const kind = node.attrs?.['encoding-type'];
  if (kind === 'categorical') {
    const [categories, codes] = await Promise.all([node.get('categories').read(), node.get('codes').read()]);
    const listedCategories = listed(categories);
    return { categories: listedCategories, rows: Array.from(codes, code => (Number(code) < 0 ? null : listedCategories[Number(code)])) };
  }
  if (kind?.startsWith('nullable-')) {
    const [values, mask] = await Promise.all([node.get('values').read(), node.get('mask').read()]);
    return { rows: Array.from(values, (value, i) => (mask[i] ? null : typeof value === 'bigint' ? Number(value) : value)) };
  }
  return { rows: listed(await node.read()) };
}

/** Each entry of a sparse matrix (`[row, column, value]`), the value as stored. */
async function sparseEntries(node) {
  const csr = node.attrs['encoding-type'] === 'csr_matrix';
  const [indptr, indices, data] = await Promise.all(['indptr', 'indices', 'data'].map(part => node.get(part).read()));
  const entries = [];
  for (let line = 0; line + 1 < indptr.length; line++) {
    for (let k = Number(indptr[line]); k < Number(indptr[line + 1]); k++) entries.push(csr ? [line, Number(indices[k]), data[k]] : [Number(indices[k]), line, data[k]]);
  }
  return { entries, data };
}

/** A matrix's values as stored: the array a dense one reads, a sparse one's `data`. */
async function storedValues(node) {
  return isArrayNode(node) ? node.read() : node.get('data').read();
}

const TYPED = { float32: Float32Array, float64: Float64Array, uint32: Uint32Array };

/**
 * One element `prepare()` kept of the input, against the input's: by cell
 * (`cells`, each written row's row in the input) and by gene (`genes`, each
 * written column's in the input); an element of no cell or gene axis by its
 * dump row. Answers what differs, or an empty string.
 */
async function keptAgainst(name, written, input, held, { cells, genes, dumps }) {
  const slot = name.split('/').at(-2) ?? '';
  const last = name.split('/').at(-1);
  const wantType = held.dtype === undefined ? null : TYPED[held.dtype];
  if (last === 'X' && !name.includes('/obs')) {
    const values = await storedValues(written);
    const failures = [];
    if (wantType !== null && !(values instanceof wantType)) failures.push(`${values.constructor.name} where ${held.dtype} is written`);
    if (held.major === 'gene' && !isArrayNode(written) && written.attrs['encoding-type'] !== 'csc_matrix') failures.push(`${written.attrs['encoding-type']} where it is written gene-major`);
    if (held.major === 'cell' && !isArrayNode(written) && written.attrs['encoding-type'] !== 'csr_matrix') failures.push(`${written.attrs['encoding-type']} where it is written cell-major`);
    const [at, from] = await Promise.all([matrixValues(written), matrixValues(input)]);
    const cast = wantType === Float32Array ? Math.fround : value => value;
    const wrong = [];
    cells.forEach((cell, row) => genes.forEach((gene, column) => {
      if (at(row, column) !== cast(from(cell, gene)) && wrong.length < 3) wrong.push(`row ${row}, column ${column}`);
    }));
    if (wrong.length > 0) failures.push(`other values at ${wrong.join('; ')}`);
    return failures.join(', ');
  }
  if (slot === 'obs' || slot === 'var') {
    const order = slot === 'obs' ? cells : genes;
    const [a, b] = await Promise.all([typedColumn(written), typedColumn(input)]);
    // Each row's value as typed (an integer category is a number); the categories where both are categorical (an R
    // object's text column is read as one, and written as text).
    const both = a.categories !== undefined && b.categories !== undefined;
    const want = { ...(both ? { categories: b.categories } : {}), rows: order.map(index => b.rows[index]) };
    const got = { ...(both ? { categories: a.categories } : {}), rows: a.rows };
    return JSON.stringify(got) === JSON.stringify(want) ? '' : `${JSON.stringify(got).slice(0, 160)} where the input holds ${JSON.stringify(want).slice(0, 160)}`;
  }
  if (slot === 'obsm') {
    const values = await written.read();
    if (wantType !== null && !(values instanceof wantType)) return `${values.constructor.name} where ${held.dtype} is written`;
    const [got, from] = await Promise.all([rowsByCell(written, null, null, false), rowsByCell(input, null, null, false)]);
    const cast = wantType === Float32Array ? row => row.map(value => (value === null ? null : Math.fround(value))) : row => row;
    return JSON.stringify(got.map(cast)) === JSON.stringify(cells.map(cell => cast(from[cell]))) ? '' : 'other values';
  }
  if (slot === 'obsp') {
    if (held.encoding !== undefined && written.attrs['encoding-type'] !== held.encoding) return `${written.attrs['encoding-type']} where ${held.encoding} is written`;
    const [a, b] = await Promise.all([sparseEntries(written), sparseEntries(input)]);
    if (wantType !== null && !(a.data instanceof wantType)) return `${a.data.constructor.name} where ${held.dtype} is written`;
    const cast = wantType === Float32Array ? Math.fround : value => value;
    const key = ([row, column, value]) => `${row},${column},${cast(Number(value))}`;
    const got = a.entries.map(([row, column, value]) => key([cells[row], cells[column], value])).sort();
    const want = b.entries.map(key).sort();
    return JSON.stringify(got) === JSON.stringify(want) ? '' : `${got.length} entries, where the input's are ${want.length} (or other weights)`;
  }
  // A record kept less some of its entries (`without`: scanpy's `distances_key` of a graph whose distances are left
  // out): every other entry as the input holds it, and those not written.
  if (held.without !== undefined) {
    if (!isGroup(written)) return 'not a record';
    const left = [...input.keys()].filter(key => !held.without.includes(key)).sort();
    const keys = [...written.keys()].sort();
    if (JSON.stringify(keys) !== JSON.stringify(left)) return `entries ${JSON.stringify(keys)} where the input's less ${JSON.stringify(held.without)} are ${JSON.stringify(left)}`;
    const differ = [];
    for (const key of keys) {
      const [x, y] = await Promise.all([elementRow(written.get(key)), elementRow(input.get(key))]);
      if (JSON.stringify(x) !== JSON.stringify(y)) differ.push(key);
    }
    return differ.length === 0 ? '' : `entries ${JSON.stringify(differ)} differ from the input's`;
  }
  // No cell or gene axis (a record of `uns`): as the input holds it.
  const [x, y] = [dumps.written.get(storePathOf(name)), dumps.input.get(storePathOf(held.key))];
  return JSON.stringify(x) === JSON.stringify({ ...y, path: x?.path }) ? '' : `${JSON.stringify(x)} where the input holds ${JSON.stringify(y)}`;
}

/** A store path as the dump names it: `mod/<modality>/<path>` is `<modality>:<path>`. */
const storePathOf = name => (name.startsWith('mod/') ? `${name.split('/')[1]}:${name.split('/').slice(2).join('/')}` : name);

/**
 * What `prepare()` or `cellucid_prepare()` wrote of an input
 * (`prepared:<input>`, the Cellucid-ready AnnData specification, §1 and §5):
 * every element the expectation keeps, against the input's own, each written
 * row matched to its cell by name (`obs/cellucid_original_position` must say
 * the same) and each gene by name; the elements it adds (each cell's original
 * position, each cell's total count of the matrix it sums, the title and the
 * record); and nothing it leaves out (`absent`).
 */
async function preparedAgainstInput(reading, source, expectation, { cells: exported = null } = {}) {
  const failures = new Map();
  const before = await readWritten(source);
  const { root } = reading;
  const from = before.root;
  const dumps = { written: dumpRows(reading.dump), input: dumpRows(before.dump) };
  const fail = (name, why) => { if (why !== '') failures.set(name, `${name}: ${why}`); };
  /** Each written row's row in the input, by name, for the frame at `prefix` (the dataset's, or a modality's). */
  const axes = new Map();
  const axesOf = async prefix => {
    if (axes.has(prefix)) return axes.get(prefix);
    const position = (names, of) => { const at = new Map(of.map((each, i) => [each, i])); return names.map(each => at.get(each) ?? -1); };
    const [cellsWritten, cellsInput] = await Promise.all([frameNames(root, `${prefix}obs`), frameNames(from, `${prefix}obs`)]);
    const axis = { cells: cellsWritten === null || cellsInput === null ? [] : position(cellsWritten, cellsInput), cellsInput };
    axes.set(prefix, axis);
    return axis;
  };
  const genesOf = async (prefix, inputFrame) => {
    const [genesWritten, genesInput] = await Promise.all([frameNames(root, `${prefix}var`), frameNames(from, inputFrame)]);
    if (genesWritten === null || genesInput === null) return [];
    const at = new Map(genesInput.map((each, i) => [each, i]));
    return genesWritten.map(each => at.get(each) ?? -1);
  };
  const { cells, cellsInput } = await axesOf('');
  // Each written row's original position: an input the web presents in another order (an R object it opens in
  // priority order) says each of its rows' place in its own order by its position column.
  const positionColumn = from.get('obs/cellucid_original_position');
  const origin = positionColumn === null || positionColumn === undefined ? null : listed(await positionColumn.read());
  const original = origin === null ? cells : cells.map(row => origin[row] ?? -1);
  if (exported !== null) {
    // An export's rows: the cells it names, in ascending original position.
    if (JSON.stringify(original) !== JSON.stringify(exported)) fail('obs_names', `the written cells are ${JSON.stringify(original.slice(0, 8))}…, where the export names ${JSON.stringify(exported.slice(0, 8))}…`);
  } else if (cells.includes(-1) || cells.length !== cellsInput?.length) {
    fail('obs_names', 'the written cells are not the input\'s');
  }
  for (const [name, held] of Object.entries(expectation.elements)) {
    const path = storePath(name);
    if (held.content === 'prepared') {
      const node = root.get(path);
      if (node === null || node === undefined) { fail(name, 'absent'); continue; }
      if (name === 'uns/title') continue;
      const values = await node.read();
      if (held.dtype !== undefined && !(values instanceof TYPED[held.dtype])) { fail(name, `${values.constructor.name} where ${held.dtype} is written`); continue; }
      if (name.endsWith('obs/cellucid_original_position')) {
        const positions = listed(values);
        fail(name, JSON.stringify(positions) === JSON.stringify(original) ? '' : `${JSON.stringify(positions.slice(0, 6))}… where the rows' cells in the input are ${JSON.stringify(original.slice(0, 6))}…`);
      } else if (held.sums !== undefined) {
        const matrix = root.get(held.sums);
        const at = await matrixValues(matrix);
        const [rows, columns] = isArrayNode(matrix) ? Array.from(matrix.shape, Number) : Array.from(matrix.attrs.shape, Number);
        const sums = Array.from({ length: rows }, (_, row) => { let total = 0; for (let column = 0; column < columns; column++) total += at(row, column); return total; });
        fail(name, JSON.stringify(listed(values)) === JSON.stringify(sums) ? '' : 'not each cell\'s total of the matrix');
      }
      continue;
    }
    if (held.content === 'record') {
      if (!isGroup(root.get(path))) fail(name, 'absent');
      continue;
    }
    if (held.content === 'exported') {
      // The group the export names its cells by: every row of it in the group.
      const node = root.get(path);
      if (node === null || node === undefined) { fail(name, 'absent'); continue; }
      const flags = Array.from(await node.read(), Boolean);
      fail(name, flags.length === cells.length && flags.every(Boolean) ? '' : `${flags.filter(Boolean).length} of ${flags.length} rows in the group`);
      continue;
    }
    if (name === 'obs_names') continue;
    if (name === 'var_names') {
      const inputFrame = held.key === 'raw/var_names' ? 'raw/var' : 'var';
      const [a, b] = await Promise.all([frameNames(root, 'var'), frameNames(from, inputFrame)]);
      fail(name, JSON.stringify(a) === JSON.stringify(b) ? '' : `${JSON.stringify(a)?.slice(0, 120)} where the input holds ${JSON.stringify(b)?.slice(0, 120)}`);
      continue;
    }
    if (name.startsWith('mod/')) {
      // A modality kept whole: each element the input holds of it, by its own cells and genes.
      const prefix = `${path}/`;
      const { cells: modalityCells } = await axesOf(prefix);
      const modalityGenes = await genesOf(prefix, `${prefix}var`);
      const modality = name.split('/')[1];
      for (const [at] of dumps.input) {
        if (!at.startsWith(`${modality}:`)) continue;
        const inner = at.slice(modality.length + 1);
        if (inner === 'obs_names' || inner === 'var_names') {
          const frame = inner === 'obs_names' ? 'obs' : 'var';
          const [a, b] = await Promise.all([frameNames(root, `${prefix}${frame}`), frameNames(from, `${prefix}${frame}`)]);
          const same = inner === 'obs_names' ? JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort()) : JSON.stringify(a) === JSON.stringify(b);
          fail(at, same ? '' : 'other names');
          continue;
        }
        const node = root.get(`${prefix}${inner}`);
        if (node === null || node === undefined) { fail(at, 'the input holds it, yet it is not written'); continue; }
        fail(at, await keptAgainst(`${prefix}${inner}`, node, from.get(`${prefix}${inner}`), inner === 'X' ? { ...held.X, key: `${prefix}X` } : { key: `${prefix}${inner}` }, { cells: modalityCells, genes: modalityGenes, dumps }));
      }
      continue;
    }
    const node = root.get(path);
    const inputNode = from.get(storePath(held.key));
    if (node === null || node === undefined) { fail(name, 'the input holds it, yet it is not written'); continue; }
    if (inputNode === null || inputNode === undefined) { fail(name, `the input holds no ${held.key}`); continue; }
    const genes = await genesOf('', held.key === 'raw/X' ? 'raw/var' : 'var');
    fail(name, await keptAgainst(path, node, inputNode, held, { cells, genes, dumps }));
  }
  for (const name of Object.keys(expectation.absent)) {
    const node = root.get(storePath(name));
    if (node !== null && node !== undefined) fail(name, `written, where ${expectation.absent[name].gone} leaves it out`);
  }
  await before.opened.close?.();
  return failures;
}

/** Each entry's plan against the rows the expectation says, into `failures` (`plan:<entry>`). */
export function comparePlans(plans, expectation, golden, failures) {
  const wanted = expectedPlans(expectation, golden);
  for (const { entry, rows } of plans) {
    const want = wanted?.get(entry);
    if (want === undefined) continue;
    const extra = rows.filter(row => !want.some(each => JSON.stringify(each) === JSON.stringify(row)));
    const missing = want.filter(row => !rows.some(each => JSON.stringify(each) === JSON.stringify(row)));
    if (extra.length > 0 || missing.length > 0 || rows.length !== want.length) {
      failures.set(`plan:${entry}`, `the plan of "${entry}": ${extra.map(row => `+ ${JSON.stringify(row)}`).concat(missing.map(row => `- ${JSON.stringify(row)}`)).join('\n') || 'the rows in another order'}`);
    }
  }
}

/**
 * What the web reads of a written file or folder (`source`), against the
 * case's expectation (`expect`, else the case's own): a golden's projection
 * (`compareWithExpected`), what the input holds (`ownAgainstInput`), or what
 * `prepare()` writes of it (`preparedAgainstInput`).
 * Answers the reading and the failures, by element.
 */
export async function webReading(t, kase, source, expect = kase.expect) {
  const reading = await readWritten(source);
  const failures = new Map();
  if (expect === 'own') {
    for (const [at, why] of await ownAgainstInput(reading, (await inputSource(t, kase.input, { writer: 'copy' })).source, TABLE.inputs[kase.input])) failures.set(at, why);
  } else if (expect.startsWith('prepared:')) {
    const input = (await inputSource(t, kase.input, { writer: 'copy' })).source;
    for (const [at, why] of await preparedAgainstInput(reading, input, TABLE.expectations[expect])) failures.set(at, why);
  } else if (expect.startsWith('exported:')) {
    const input = (await inputSource(t, kase.input, { writer: 'copy' })).source;
    const cells = TABLE.slices[TABLE.expectations[expect].slice].cells;
    for (const [at, why] of await preparedAgainstInput(reading, input, TABLE.expectations[expect], { cells })) failures.set(at, why);
  } else {
    for (const [at, why] of (await compareWithExpected(reading, { ...kase, expect })).failures) failures.set(at, why);
  }
  return { reading, failures };
}

/**
 * One case of `cellucid:node` run as a person's page runs it: the input
 * opened, each entry planned and written by the step's writer, the plans
 * compared row for row, what was written read by the web and compared with
 * the case's expectation, the open marks held. Answers the failures the
 * marks do not hold and the marks that no longer fail.
 */
export async function runNodeCase(t, kase) {
  const golden = kase.session === null ? null : await goldenOf(kase.session);
  const [step] = kase.steps;
  const { source, folder } = await inputSource(t, kase.input, { writer: step.writer });
  const failures = new Map();
  let written;
  try {
    written = await writeEntries(t, { writer: step.writer, source, folder, golden, entries: step.entries, slice: kase.slice });
  } catch (error) {
    // An entry the writer refuses stops the case there: nothing after it is written to read.
    if (!(error instanceof StepRefused)) throw error;
    failures.set(error.key, error.message);
    return heldOpen(kase, 'web', failures);
  }
  comparePlans(written.plans, kase.expect === 'own' ? null : TABLE.expectations[kase.expect], golden, failures);
  const { reading, failures: read } = await webReading(t, kase, written.source);
  for (const [at, why] of read) failures.set(at, why);
  await reading.opened.close?.();
  // A folder saved into is opened again by a launch that names its columns: what the save wrote is listed beside them.
  if (step.writer === 'in-place') for (const [at, why] of await listedBesideLaunch(t, folder, kase)) failures.set(at, why);
  return heldOpen(kase, 'web', failures);
}

/**
 * The obs columns a launch that names one of the file's own columns lists
 * (`defaults.obsKeys`): that one, and every obs column the case's writer
 * wrote, as `uns['cellucid']` records them (`writtenObsKeys`); every other
 * own column stays out. `where` is the file or folder of this disk the last
 * step wrote, picked as a person picks it.
 */
export async function listedBesideLaunch(t, where, kase) {
  const expectation = TABLE.expectations[kase.expect];
  // A store the table describes by no `holds` (Suo) names no own column to launch with.
  const own = (TABLE.inputs[kase.input].holds ?? []).find(each => each.startsWith('obs/'))?.slice('obs/'.length);
  if (expectation === undefined || own === undefined) return new Map();
  const written = Object.entries(expectation.elements)
    .filter(([name, held]) => name.startsWith('obs/') && held.content !== 'own' && !(kase.notHeld ?? []).some(each => each.element === name))
    .map(([name]) => name.slice('obs/'.length));
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  const given = await sourceOfPath(where);
  const launch = { obsKeys: [own] };
  if (given.file) {
    await source.loadFile(given.file, { defaults: launch });
  } else {
    const files = [...given.files].map(([key, file]) => Object.defineProperty(file, 'webkitRelativePath', { value: `${given.rootName}/${key}` }));
    await source.loadFolder(files, { defaults: launch });
  }
  const listed = new Set((await source.getMetadata(source.datasetId)).obs_fields.map(field => field.key));
  const failures = new Map();
  for (const key of [own, ...written]) if (!listed.has(key)) failures.set(`listed:${key}`, `obs/${key}: written, yet not listed beside the launch's columns`);
  return failures;
}

/**
 * A step its writer refuses, which stops the case there: `key` is the failure
 * it is held as (`entry:<name>`, an entry of the web's; `write:<writer>`, a
 * package's write).
 */
export class StepRefused extends Error {
  constructor(key, message, cause) {
    super(message, { cause });
    this.name = 'StepRefused';
    this.key = key;
  }
}

/** A case's outcome asserted: nothing fails but what an open mark holds, and no mark holds what passes. */
export function assertHeld(kase, { left, fixed }) {
  assert.deepEqual(fixed, [], `${kase.id}: these pass, so their open mark is to be dropped from the case table`);
  assert.deepEqual([...left.values()], [], `${kase.id}: ${left.size} element(s) differ from what the case expects`);
}
