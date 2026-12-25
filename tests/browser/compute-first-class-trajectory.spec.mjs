/**
 * The first-class matrix on the trajectory's fixture (the diffusion map,
 * DPT, PAGA, Palantir, gene trends, on 400 cells stored in priority order):
 * a test a computation and the walks that leave the page
 * (`helpers/compute-first-class-walks.mjs`), and every computation taken
 * back and brought again, the cells read again under a view that wears what
 * was computed.
 *
 * Then what no row of the matrix holds:
 *
 * - RNA velocity's phase portrait, in the result's details: the gene typed,
 *   its cells in the view's colors, and again when the view wears others;
 * - a share of the cells: a trajectory computed on them holds nothing on the
 *   others, and its root is the same cell once every cell is open;
 * - a file with no embedding: the trajectory is computed there, and its
 *   diffusion components are the first thing a view shows; a column of `obs`
 *   that holds the name of a column of `obsm` keeps it; what needs a view to
 *   place the cells (the PAGA switch, the root's pick) comes on with the
 *   first embedding a view shows, the landing's Show or the person's mapping;
 * - a MuData: a trajectory of a modality's embedding, on the cells the
 *   modality measured, and PAGA by the modality's own grouping, the
 *   modality's own as scanpy run on it writes it, which mudata reads of the
 *   copy and cellucid-python's apply writes;
 * - a person's copy of a computed number, written by the packages with the
 *   result it was copied from;
 * - what scanpy does with the copy (a pseudotime from the root written, the
 *   PAGA drawn at the places written), and what an apply does not write: the
 *   eigenvalues beside a foreign diffusion map, a graph of groups whose
 *   groups are not the object's (written once its groups are only renamed).
 */
import { writeFile } from 'node:fs/promises';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';
import { anndataZarrZip, mudataZarrZip } from './helpers/anndata-zarr-zip.mjs';
import { saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { TRAJECTORY_CELLS, TRAJECTORY_FIXTURE, fixturesOf } from './helpers/compute-first-class.mjs';
import {
  act, field, firstClassTests, fixturePath, offered, openFixture, openPicked, rereadWearing, rowsOf, runFixture, settled, undoneAndRedone,
} from './helpers/compute-first-class-walks.mjs';
import { WITH_VALUES, shared } from './helpers/history-share.mjs';

firstClassTests(test, fixturesOf(import.meta.url));

/** Each action taken in order, none refused; what each answered. */
async function taken(page, actions) {
  const outcomes = [];
  for (const [type, params] of actions) {
    const outcome = await act(page, type, params);
    expect(outcome.refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
    await settled(page);
    outcomes.push(outcome);
  }
  return outcomes;
}

/** The open cells, as original positions in the order they are open. */
const openCells = page => page.evaluate(() => {
  const { cellIdentity, pointCount } = window._cellucidState;
  return Array.from(cellIdentity.toOriginal(Array.from({ length: pointCount }, (_, cell) => cell)));
});

/** The values the view in focus is colored by, by the key asked: a finite number a cell, null for none. */
async function valuesOf(page, key) {
  await taken(page, [['color.by', { field: field(key) }]]);
  return page.evaluate(() => Array.from(window._cellucidState.getActiveField().values, value => (Number.isFinite(value) ? value : null)));
}

test('every computation of the trajectory is taken back and brought again', async ({ page }) => {
  test.setTimeout(300_000);
  await openFixture(page, TRAJECTORY_FIXTURE);
  await undoneAndRedone(page, TRAJECTORY_FIXTURE);
});

test('the cells of the trajectory are read again under a view that wears what was computed', async ({ page }) => {
  test.setTimeout(300_000);
  await openFixture(page, TRAJECTORY_FIXTURE);
  await runFixture(page, TRAJECTORY_FIXTURE);
  const computedOf = key => rowsOf(TRAJECTORY_FIXTURE).find(row => row.computed.key === key).computed;
  await rereadWearing(page, TRAJECTORY_FIXTURE, {
    field: computedOf('palantir_fate_probabilities_2'), embedding: computedOf('X_diffmap_2'), overlay: computedOf('paga_2'),
  });
});

/** The path's steps, from its first cell to its two ends; what each writes is under the file's usual names unless it holds them. */
const trajectory = ({ groups, root, palantir = {} }) => [
  ['compute.diffmap', {}],
  ['compute.dpt', { root }],
  ['compute.paga', { groups }],
  ['compute.palantir', { root, terminal_states: { field: groups, categories: ['Alpha', 'Beta'] }, num_waypoints: 60, ...palantir }],
  ['compute.gene-trends', { use_mask: false }],
];

test('a trajectory of a share of the cells holds nothing on the others, and its root is the same cell once every cell is open', async ({ page, browserName }, testInfo) => {
  test.setTimeout(180_000);
  await openFixture(page, TRAJECTORY_FIXTURE);
  await taken(page, [['cells.open', { mode: 'subsample', fraction: 0.5 }]]);
  const open = await openCells(page);
  expect(open.length).toBe(TRAJECTORY_CELLS / 2);
  // The first open cell of the stem: the stem is the first 160 cells of the path.
  const root = { field: 'cell_type', category: 'Stem', cell: Math.min(...open) };
  const [diffmap, dpt, , palantir] = await taken(page, trajectory({ groups: 'cell_type', root }));
  expect([diffmap.cells, dpt.cells, palantir.cells, dpt.root_cell]).toEqual([open.length, open.length, open.length, root.cell]);
  // A value a cell the root reaches; none on the others once every cell is open, where the share holds what it held.
  const KEYS = ['dpt_pseudotime_2', 'X_diffmap_2[1]', 'palantir_fate_probabilities_2[Beta]'];
  const onShare = new Map();
  for (const key of KEYS) {
    const values = await valuesOf(page, key);
    onShare.set(key, new Map(open.map((original, at) => [original, values[at]])));
  }
  const reached = key => [...onShare.get(key).values()].filter(value => value !== null).length;
  expect([reached(KEYS[0]), reached(KEYS[1]), reached(KEYS[2])]).toEqual([dpt.reached, open.length, palantir.reached]);
  await taken(page, [['cells.open', { mode: 'all' }]]);
  const everyCell = await openCells(page);
  for (const key of KEYS) {
    const values = await valuesOf(page, key);
    const differ = everyCell.filter((original, at) => values[at] !== (onShare.get(key).get(original) ?? null));
    expect(differ, `${key}: the cells of the share hold what they held, the others nothing`).toEqual([]);
  }
  if (PYTHON_SKIP !== false) {
    testInfo.annotations.push({ type: 'not run', description: `anndata's reading of the copy: ${PYTHON_SKIP}` });
    return;
  }
  const copy = testInfo.outputPath('share.zarr.zip');
  await writeFile(copy, await saveAnnDataCopy(page, browserName));
  const read = python(String.raw`
import json, sys
import anndata, zarr
import numpy as np
case = json.load(sys.stdin)
copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
print(json.dumps({
    "root": str(copy.obs_names[int(copy.uns["iroot_2"])]),
    "pseudotime": int(copy.obs["dpt_pseudotime_2"].notna().sum()),
    "fates": int(copy.obsm["palantir_fate_probabilities_2"].notna().all(axis=1).sum()),
    "components": int(np.isfinite(np.asarray(copy.obsm["X_diffmap_2"])).all(axis=1).sum()),
}))
`, { copy });
  expect(read).toEqual({ root: `cell_${root.cell}`, pseudotime: dpt.reached, fates: palantir.reached, components: open.length });
});

test('a person\'s copy of a computed number is written by the packages with the result it was copied from', async ({ page }, testInfo) => {
  test.skip(PYTHON_SKIP !== false, PYTHON_SKIP || undefined);
  test.setTimeout(180_000);
  await openFixture(page, TRAJECTORY_FIXTURE);
  await runFixture(page, TRAJECTORY_FIXTURE, 'compute.palantir');
  const copied = ['dpt_pseudotime_2', 'X_diffmap_2[1]', 'palantir_fate_probabilities_2[Beta]'];
  const copies = await taken(page, copied.map(key => ['field.duplicate', { field: field(key) }]));
  const session = testInfo.outputPath('copies.cellucid-session');
  await writeFile(session, await shared(page, WITH_VALUES));
  expect(python(String.raw`
import json, sys
import anndata
import numpy as np
import cellucid
case = json.load(sys.stdin)
picked = cellucid.restore_original_order(anndata.read_h5ad(case["fixture"]))
cellucid.read_session(case["session"]).apply(picked, dry_run=False)
computed = [picked.obs["dpt_pseudotime_2"], picked.obsm["X_diffmap_2"][:, 1], picked.obsm["palantir_fate_probabilities_2"]["Beta"]]
print(json.dumps([bool(np.array_equal(np.asarray(picked.obs[key], dtype=np.float32), np.asarray(values, dtype=np.float32), equal_nan=True)) for key, values in zip(case["copies"], computed)]))
`, { session, fixture: fixturePath(TRAJECTORY_FIXTURE), copies: copies.map(copy => copy.name) })).toEqual(copied.map(() => true));
});

/** A branching path of 160 cells in eight dimensions, with counts of 24 genes along it: a stem, then the arms Alpha and Beta. */
function branchingPath() {
  const [cells, stem, arm, width, genes] = [160, 64, 48, 8, 24];
  // A place in [-0.5, 0.5) for each number, the same in every engine: integers alone.
  const spread = at => ((Math.imul(at + 1, 2654435761) >>> 0) % 1000) / 1000 - 0.5;
  const arms = Int8Array.from({ length: cells }, (_, cell) => (cell < stem ? 0 : cell < stem + arm ? 1 : 2));
  const time = Float32Array.from({ length: cells }, (_, cell) => (cell < stem ? 0.4 * cell / stem : 0.4 + 0.6 * ((cell - stem) % arm) / (arm - 1)));
  const latent = new Float32Array(cells * width);
  const X = new Float32Array(cells * genes);
  for (let cell = 0; cell < cells; cell++) {
    const past = Math.max(0, time[cell] - 0.4);
    const along = [time[cell] * 6, [0, past, -past][arms[cell]] * 8];
    for (let at = 0; at < width; at++) latent[cell * width + at] = (along[at] ?? 0) + 0.3 * spread(cell * width + at);
    const rates = [0.5 + 8 * time[cell], 8.5 - 8 * time[cell], 0.3 + (arms[cell] === 1 ? 9 * past : 0), 0.3 + (arms[cell] === 2 ? 9 * past : 0)];
    for (let gene = 0; gene < genes; gene++) X[cell * genes + gene] = Math.max(0, Math.round(rates[gene % 4] * (1 + 0.4 * spread(cell * genes + gene + 7919))));
  }
  return {
    cells, width, names: Array.from({ length: cells }, (_, cell) => `cell-${cell}`), genes: Array.from({ length: genes }, (_, gene) => `G${gene}`),
    types: { categories: ['Stem', 'Alpha', 'Beta'], codes: arms }, latent, X,
  };
}

test('scanpy goes on from the copy, and an apply leaves out what its object does not match', async ({ page, browserName }, testInfo) => {
  test.skip(PYTHON_SKIP !== false, PYTHON_SKIP || undefined);
  test.setTimeout(180_000);
  await openFixture(page, TRAJECTORY_FIXTURE);
  await runFixture(page, TRAJECTORY_FIXTURE, 'compute.paga');
  const copy = testInfo.outputPath('trajectory.zarr.zip');
  await writeFile(copy, await saveAnnDataCopy(page, browserName));
  const asComputed = testInfo.outputPath('trajectory.cellucid-session');
  await writeFile(asComputed, await shared(page, WITH_VALUES));
  // A group renamed after its graph was computed: the same groups under their new names.
  const [{ label }] = (await act(page, 'field.categories', { field: field('leiden') })).categories;
  await taken(page, [['category.rename', { field: field('leiden'), category: label, name: 'First' }]]);
  const renamed = testInfo.outputPath('renamed.cellucid-session');
  await writeFile(renamed, await shared(page, WITH_VALUES));
  const read = python(String.raw`
import json, sys
import matplotlib
matplotlib.use("Agg")
import anndata, zarr
import numpy as np
import cellucid
case = json.load(sys.stdin)
copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
answer = {"root": str(copy.obs_names[int(copy.uns["iroot_2"])])}
# Put back in their original order, the cells take their roots with them: the file's and the computed one.
restored = cellucid.restore_original_order(copy)
answer["restored"] = [str(restored.obs_names[int(restored.uns[key])]) for key in ("iroot", "iroot_2")]
try:
    import scanpy as sc
except ImportError:
    sc = None
if sc is not None:
    # The computed elements under scanpy's names: a pseudotime from the root as written, the graph where it is laid out.
    work = copy.copy()
    for slot, key in (("obsm", "X_diffmap"), ("uns", "diffmap_evals"), ("uns", "iroot"), ("uns", "paga"), ("uns", "leiden_sizes")):
        getattr(work, slot)[key] = getattr(copy, slot)[key + "_2"]
    del work.obs["dpt_pseudotime"]
    sc.tl.dpt(work, n_dcs=10)
    answer["pseudotime"] = float(np.corrcoef(work.obs["dpt_pseudotime"], copy.obs["dpt_pseudotime_2"])[0, 1])
    sc.pl.paga(work, pos=np.asarray(work.uns["paga"]["pos"]), threshold=0.01, show=False)
    answer["drawn"] = True
def rows(session, change=None):
    picked = cellucid.restore_original_order(anndata.read_h5ad(case["fixture"]))
    if change is not None:
        change(picked)
    report = cellucid.read_session(session).apply(picked, dry_run=False)
    return {row.name: row.status for row in report.plan.rows if row.kind == "computed"}, picked
def foreign(picked):
    picked.obsm["X_diffmap_2"] = np.zeros((picked.n_obs, 2), dtype=np.float32)
def merged(picked):
    groups = picked.obs["leiden"].astype(str).replace({"1": "0"})
    picked.obs["leiden"] = groups.astype("category")
answer["foreign"], _ = rows(case["session"], foreign)
answer["merged"], _ = rows(case["session"], merged)
answer["renamed"], object_renamed = rows(case["renamed"])
answer["groups"] = [str(one) for one in object_renamed.obs["leiden"].cat.categories]
print(json.dumps(answer))
`, { copy, session: asComputed, renamed, fixture: fixturePath(TRAJECTORY_FIXTURE) });
  expect(read.root).toBe('cell_0');
  expect(read.restored, 'the roots of the copy, its cells put back in their original order').toEqual(['cell_0', 'cell_0']);
  if (read.drawn !== undefined) expect(read.pseudotime, 'scanpy\'s pseudotime from the written root, against the one computed').toBeGreaterThan(0.9999);
  else testInfo.annotations.push({ type: 'not run', description: 'scanpy\'s tl.dpt and pl.paga on the copy: no scanpy in this Python' });
  const written = Object.keys(read.renamed);
  expect(written.sort()).toEqual(['obs/dpt_pseudotime_2', 'obsm/X_diffmap_2', 'uns/diffmap_evals_2', 'uns/iroot_2', 'uns/leiden_sizes_2', 'uns/paga_2']);
  const leftOut = rows => Object.entries(rows).filter(([, status]) => status !== 'write').map(([name]) => name).sort();
  // Over a diffusion map that is not the session's, the eigenvalues are not written either.
  expect(leftOut(read.foreign)).toEqual(['obsm/X_diffmap_2', 'uns/diffmap_evals_2']);
  // Where two groups are one, a graph of the groups there were is not written, nor their sizes.
  expect(leftOut(read.merged)).toEqual(['uns/leiden_sizes_2', 'uns/paga_2']);
  expect(leftOut(read.renamed)).toEqual([]);
  expect(read.groups[0]).toBe('First');
});

test('a gene\'s phase portrait is drawn in the view\'s colors, of the gene typed, and drawn again when the view wears others', async ({ page }) => {
  test.setTimeout(180_000);
  await openFixture(page, TRAJECTORY_FIXTURE);
  await taken(page, [['compute.velocity', {}], ['color.by', { field: field('leiden') }]]);
  await page.locator('#analysis-header-computed').click();
  const result = page.locator('#analysis-panel-computed .compute-result[data-result="obsm/velocity_2_umap"]');
  await result.locator('.compute-result-header').click();
  // The one shown: another is made behind it before it takes its place.
  await expect(result.locator('.compute-diagnostic .js-plotly-plot:not([aria-hidden="true"])')).toHaveCount(1);
  /** The plot's axis across, the categories its cells are drawn in, and how many cells a color bar is of: found and read in one step (`helpers/shown-plot.mjs`). */
  const drawn = () => result.evaluate(row => {
    const { data, layout } = row.querySelector('.compute-diagnostic .js-plotly-plot:not([aria-hidden="true"])');
    const cells = data.filter(trace => trace.mode === 'markers');
    return { across: layout.xaxis.title.text, named: cells.map(trace => trace.name), onScale: cells.map(trace => trace.marker).filter(marker => marker.showscale === true).map(marker => marker.color.length) };
  });
  const gene = result.locator('.compute-diagnostic').getByRole('combobox', { name: 'Gene' });
  const first = await gene.inputValue();
  expect(await drawn()).toEqual({ across: `${first} · spliced`, named: expect.arrayContaining(['0', '1']), onScale: [] });

  // Another gene, by its name.
  const { tables } = await act(page, 'compute.result', { result: 'obsm/velocity_2_umap', top: 5 });
  const [[best], [other]] = tables.find(table => table.id === 'phase-portrait').rows;
  expect(first, 'the best fitted gene is drawn first').toBe(best);
  await gene.click();
  await gene.fill(other);
  await gene.press('Enter');
  await expect.poll(async () => (await drawn()).across).toBe(`${other} · spliced`);

  // Other colors: the same gene, drawn again in them.
  await taken(page, [['color.by', { field: field('dpt_pseudotime') }]]);
  await expect.poll(async () => (await drawn()).onScale).toEqual([TRAJECTORY_CELLS]);
  expect((await drawn()).across).toBe(`${other} · spliced`);
  await expect(gene).toHaveValue(other);
});

test('on a file with no embedding a trajectory is computed and its components are the first thing a view shows, the PAGA switch and the root\'s pick coming on with them; a column of obs keeps the name of a column of obsm', async ({ page, browser, browserName }, testInfo) => {
  test.setTimeout(180_000);
  const path = branchingPath();
  const file = testInfo.outputPath('no-embedding.zarr.zip');
  // A column of obs under the name the first column of the PCA would have.
  await writeFile(file, anndataZarrZip({
    cells: path.cells, names: path.names, genes: path.genes, X: path.X, obs: { cell_type: path.types, 'X_pca[0]': new Float32Array(path.cells).fill(7) },
  }));
  await openPicked(page, file, path.cells);
  const shownNow = () => page.evaluate(() => window._cellucidState.getViewLayoutKey('live'));
  expect(await shownNow(), 'no view shows an embedding').toBeNull();
  const root = { field: 'cell_type', category: 'Stem', cell: 0 };
  await taken(page, [['compute.pca', { n_comps: 8, mask_var: null }], ['compute.paga', { groups: 'cell_type' }], ['compute.dpt', { root }]]);
  expect(await shownNow(), 'a computed latent space, graph of groups and pseudotime show nothing').toBeNull();
  // The graph of groups is offered, and drawn once there is a layout to draw it in.
  expect((await offered(page)).overlays).toEqual(['', 'uns/paga']);
  const overlaySwitch = page.locator('#paga-overlay-enabled');
  await expect(overlaySwitch).toBeDisabled();
  // The Trajectory row's root: no cell can be picked on the plot while no view places one.
  await page.locator('#analysis-header-trajectory').click();
  const pick = page.locator('#analysis-panel-trajectory [data-option="root"]').getByRole('button', { name: 'Pick on the plot' });
  await expect(pick).toBeDisabled();

  // Its diffusion components, shown: the first embedding a view shows, every cell placed.
  const [diffmap] = await taken(page, [['compute.diffmap', { show: true }]]);
  expect(await shownNow()).toBe('X_diffmap[1,2]');
  expect(await page.evaluate(() => Array.from(window._cellucidState.positionsArray.subarray(0, window._cellucidState.pointCount * window._cellucidState.positionsDimension)).every(Number.isFinite))).toBe(true);
  // What needs a view to place the cells follows the view taking its first embedding.
  await expect(overlaySwitch).toBeEnabled();
  await expect(pick).toBeEnabled();
  await taken(page, [['setting.set', { setting: 'paga-overlay-enabled', value: true }]]);
  await expect(page.locator('#paga-overlay-info .status-line')).toHaveText(/^3 groups · \d+ of \d+ edges$/);

  // The obs column is the field of its name; the PCA's other columns are listed, and the (i) says which is not.
  const listed = await offered(page);
  expect(listed.columns).toEqual([['X_pca', 7], ['X_diffmap', diffmap.components]]);
  expect(await valuesOf(page, 'X_pca[0]')).toEqual(Array.from({ length: path.cells }, () => 7));
  expect(new Set(await valuesOf(page, 'X_pca[1]')).size).toBeGreaterThan(path.cells / 2);
  await expect(page.locator('#color-by-unlisted')).toContainText('obsm[\'X_pca\'] column 0');

  // Saved: the copy opens on the components, with the elements the file had computed as its own.
  const copy = testInfo.outputPath('no-embedding-copy.zarr.zip');
  await writeFile(copy, await saveAnnDataCopy(page, browserName));
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await openPicked(other, copy, path.cells);
    const again = await offered(other);
    // The copy's own columns are listed as the file's, each kind in the copy's order.
    expect({ fields: [...again.fields].sort(), columns: again.columns, overlays: again.overlays, results: again.results }).toEqual({
      fields: [...listed.fields].sort(), columns: expect.arrayContaining(listed.columns), overlays: listed.overlays, results: [],
    });
    expect(await valuesOf(other, 'X_pca[0]')).toEqual(Array.from({ length: path.cells }, () => 7));
  } finally {
    await closeContextWithApplicationRetirement(context);
  }
  if (PYTHON_SKIP !== false) {
    testInfo.annotations.push({ type: 'not run', description: `cellucid-python's apply: ${PYTHON_SKIP}` });
    return;
  }
  const session = testInfo.outputPath('no-embedding.cellucid-session');
  await writeFile(session, await shared(page, WITH_VALUES));
  expect(python(String.raw`
import json, sys
import anndata, zarr
import cellucid
case = json.load(sys.stdin)
picked = anndata.read_zarr(zarr.storage.ZipStore(case["file"], mode="r"))
report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
print(json.dumps({
    "rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"}),
    "planted": sorted(set(picked.obs["X_pca[0]"].tolist())), "width": int(picked.obsm["X_pca"].shape[1]), "root": str(picked.obs_names[int(picked.uns["iroot"])]),
}))
`, { file, session })).toEqual({ rows: ['write'], planted: [7], width: 8, root: 'cell-0' });
});

test('on a MuData a trajectory of a modality\'s embedding is of the cells it measured, PAGA by its grouping is the modality\'s own and drawn, and mudata reads both of the copy', async ({ page, browserName }, testInfo) => {
  test.setTimeout(180_000);
  const path = branchingPath();
  // The RNA measured seven cells of eight, last first; the proteins every cell.
  const rows = Array.from({ length: path.cells }, (_, cell) => cell).filter(cell => cell % 8 !== 7).reverse();
  const of = (values, width) => Float32Array.from(rows.flatMap(row => Array.from(values.subarray(row * width, (row + 1) * width))));
  const plane = Float32Array.from({ length: path.cells * 2 }, (_, at) => path.latent[Math.floor(at / 2) * path.width + (at % 2)]);
  const file = testInfo.outputPath('modality.zarr.zip');
  await writeFile(file, mudataZarrZip({
    names: path.names,
    modalities: {
      rna: {
        rows, genes: path.genes, X: of(path.X, path.genes.length), obs: { cell_type: { categories: path.types.categories, codes: Int8Array.from(rows, row => path.types.codes[row]) } },
        obsm: { X_umap: { data: of(plane, 2), columns: 2 }, X_scVI: { data: of(path.latent, path.width), columns: path.width } },
      },
      prot: { rows: Array.from({ length: path.cells }, (_, cell) => cell), genes: ['CD3', 'CD19'], X: new Float32Array(path.cells * 2).fill(1) },
    },
  }));
  await openPicked(page, file, path.cells);
  const measured = { field: 'rna:cell_type', categories: path.types.categories };
  const root = { field: 'rna:cell_type', category: 'Stem', cell: 0 };
  const [palantir, trends, paga] = await taken(page, [
    ['compute.palantir', { pca_key: 'rna:X_scVI', cells: measured, root, terminal_states: { field: 'rna:cell_type', categories: ['Alpha', 'Beta'] }, num_waypoints: 60 }],
    ['compute.gene-trends', { use_mask: false }],
    ['compute.paga', { groups: 'rna:cell_type' }],
  ]);
  expect([palantir.cells, palantir.reached, trends.cells]).toEqual([rows.length, rows.length, rows.length]);
  // Its fates are fields of the cells, with a value on the cells measured alone; the trends are the modality's genes'.
  const isMeasured = await page.evaluate(() => Array.from({ length: window._cellucidState.pointCount }, (_, cell) => cell % 8 !== 7));
  expect((await valuesOf(page, 'palantir_fate_probabilities[Beta]')).map(value => value !== null)).toEqual(isMeasured);
  expect(trends.arrays.filter(array => array.slot === 'varm').map(array => [array.modality, array.key])).toEqual([['rna', 'gene_trends_Alpha'], ['rna', 'gene_trends_Beta']]);
  // PAGA by the modality's grouping is the modality's own, by its own column, as sc.tl.paga(mdata['rna'], groups='cell_type')
  // writes it: nothing renamed, and drawn over the cells.
  expect(paga.arrays).toEqual([{ slot: 'uns', key: 'paga', modality: 'rna' }, { slot: 'uns', key: 'cell_type_sizes', modality: 'rna' }]);
  expect(paga.notes.filter(note => note.includes('is named'))).toEqual([]);
  await taken(page, [['setting.set', { setting: 'paga-overlay-enabled', value: true }]]);
  await expect(page.locator('#paga-overlay-info .status-line')).toHaveText(new RegExp(`^${path.types.categories.length} groups · \\d+ of \\d+ edges$`));
  if (PYTHON_SKIP !== false) {
    testInfo.annotations.push({ type: 'not run', description: `mudata's reading of the copy and cellucid-python's apply: ${PYTHON_SKIP}` });
    return;
  }
  // Each type's cells the RNA measured: the sizes of its groups.
  const sizes = path.types.categories.map((_, type) => rows.filter(row => path.types.codes[row] === type).length);
  await copiedAndApplied(page, browserName, testInfo, { file, rows, sizes });
});

/**
 * The MuData's copy as mudata reads it and the session as cellucid-python applies it: the trajectory of the RNA's
 * cells, and PAGA by its cell types in the RNA's own uns (`sizes`: each type's cells), none at the root.
 */
async function copiedAndApplied(page, browserName, testInfo, { file, rows, sizes }) {
  const copy = testInfo.outputPath('modality-copy.zarr.zip');
  await writeFile(copy, await saveAnnDataCopy(page, browserName));
  const session = testInfo.outputPath('modality.cellucid-session');
  await writeFile(session, await shared(page, WITH_VALUES));
  const read = python(String.raw`
import json, sys
import mudata, zarr
import cellucid
case = json.load(sys.stdin)
def about(mdata):
    fates = mdata.obsm["palantir_fate_probabilities"]
    trends = mdata.mod["rna"].varm["gene_trends_Beta"]
    return {
        "fates": [list(map(str, fates.columns)), int(fates.notna().all(axis=1).sum()), list(fates.index) == list(mdata.obs_names)],
        "trends": [trends.shape[0] == mdata.mod["rna"].n_vars, all(0 <= float(column) <= 1 for column in trends.columns), list(trends.index) == list(mdata.mod["rna"].var_names)],
        "waypoints": sorted(set(map(str, mdata.uns["palantir_waypoints"])) - set(mdata.mod["rna"].obs_names)),
        "paga": [str(mdata.mod["rna"].uns["paga"]["groups"]), [int(size) for size in mdata.mod["rna"].uns["cell_type_sizes"]], "paga" in mdata.uns],
    }
copy = mudata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
picked = mudata.read_zarr(zarr.storage.ZipStore(case["file"], mode="r"))
report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
print(json.dumps({"copy": about(copy), "applied": about(picked), "rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"})}))
`, { copy, session, file });
  const expected = { fates: [['Alpha', 'Beta'], rows.length, true], trends: [true, true, true], waypoints: [], paga: ['cell_type', sizes, false] };
  expect(read).toEqual({ copy: expected, applied: expected, rows: ['write'] });
}

test('on a file with no embedding, a computed diffusion map the person maps as the default brings on the PAGA switch and the root\'s pick', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const path = branchingPath();
  const file = testInfo.outputPath('no-embedding.zarr.zip');
  await writeFile(file, anndataZarrZip({ cells: path.cells, names: path.names, genes: path.genes, X: path.X, obs: { cell_type: path.types } }));
  await openPicked(page, file, path.cells);
  await page.locator('#analysis-header-trajectory').click();
  const pick = page.locator('#analysis-panel-trajectory [data-option="root"]').getByRole('button', { name: 'Pick on the plot' });
  const overlaySwitch = page.locator('#paga-overlay-enabled');
  await taken(page, [['compute.pca', { n_comps: 8, mask_var: null }], ['compute.paga', { groups: 'cell_type' }], ['compute.diffmap', { show: false }]]);
  await expect(pick).toBeDisabled();
  await expect(overlaySwitch).toBeDisabled();
  // Data mapping: the components turned on as the default 2-D embedding, which the view then shows; nothing is computed.
  const ref = { key: 'X_diffmap', columns: [1, 2] };
  const embeddings = await page.evaluate(async layout => {
    const { compareEmbeddingRefs } = await import('/assets/js/data/data-mapping.js');
    const { enabled, defaults } = window._cellucidState.getDataMapping().embeddings;
    return { enabled: [...enabled, layout].sort(compareEmbeddingRefs), defaults: { ...defaults, '2d': layout } };
  }, ref);
  await taken(page, [['mapping.set', { embeddings }]]);
  expect(await page.evaluate(() => window._cellucidState.getViewLayoutKey('live'))).toBe('X_diffmap[1,2]');
  await expect(pick).toBeEnabled();
  await expect(overlaySwitch).toBeEnabled();
});
