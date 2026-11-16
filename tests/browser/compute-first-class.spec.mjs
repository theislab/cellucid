/**
 * The first-class matrix: whatever a stored column, embedding or graph can
 * do, a computed one can do too. One page, one fixture that stores a twin of
 * each structure Compute writes; each walk of the matrix
 * (`helpers/compute-first-class.mjs`) is done on the stored twin and on the
 * computed one, through the same actions, and must answer the same thing.
 * What each walk answers is made so that it does not depend on the values
 * (a stored clustering and a computed one have other clusters): a count of
 * every cell, a category's cells hidden, a name taken back.
 *
 * Two walks leave the page. `session`: the history is saved twice (with
 * every value, and as recipes only) and each file is opened in another
 * browser that computed nothing; there the row's first walk answers the
 * same of the computed twin as of the stored one. `anndata`: the dataset is
 * saved once with the state shown; the copy holds the computed twin as it
 * holds the stored one (the app's own reading of it, and anndata's where
 * this machine has it), and cellucid-python applies the saved session onto
 * the file a person picked, which then holds it too.
 *
 * A walk marked `waits` is skipped by name, so the report of a run lists
 * what is still owed and by which package.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';
import { copyElements, saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { clickLoadSession } from './helpers/session-buttons.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { FIRST_CLASS_CELLS, FIRST_CLASS_FIXTURE, FIRST_CLASS_MATRIX, FIRST_CLASS_RUNS } from './helpers/compute-first-class.mjs';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', FIRST_CLASS_FIXTURE);
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=compute-first-class`;

/** Dispatch an action in the page: its outcome, or `{refused: code}` when it is refused. */
const act = (page, type, params = {}) => page.evaluate(async ([actionType, actionParams]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  try {
    return (await getActions().dispatch(actionType, actionParams)).outcome ?? {};
  } catch (error) {
    // A refusal by its code; a failure of the data itself (a matrix that is no graph) by its kind.
    if (error?.name === 'ActionRefused') return { refused: error.code };
    if (typeof error?.name === 'string' && error.name !== 'Error' && error.name !== 'TypeError') return { refused: error.name };
    throw error;
  }
}, [type, params]);

const field = key => ({ source: 'obs', key });

/** The fixture's own obs fields in the order the page lists them, and the categorical ones among them. */
const CATEGORICAL = ['cell_type', 'batch'];
const FILE_FIELDS = CATEGORICAL;

/** The computed clustering of the matrix: the column the walks compute other clusters under and remove. */
const COMPUTED_LABELS = FIRST_CLASS_MATRIX.find(row => row.structure === 'obs.labels').computed.key;

/** Each walk: what it answers of one element, in a form that is the same for a stored and a computed twin. */
const WALKS = {
  async listed(page, { key }) {
    const { fields } = await act(page, 'fields.list', { kind: 'categorical' });
    const listed = fields.find(each => each.key === key);
    return { listed: listed !== undefined, kind: listed?.kind };
  },
  // Once the column is read (the view colored by it), the field list says as many categories as the column has,
  // for the file's and the computed one alike.
  async counted(page, { key }) {
    const colored = await act(page, 'color.by', { field: field(key) });
    const { categories } = await act(page, 'field.categories', { field: field(key) });
    const listed = (await act(page, 'fields.list', { kind: 'categorical' })).fields.find(each => each.key === key);
    return { refused: colored.refused ?? null, counted: Number.isInteger(listed?.categories) && listed.categories === categories.length };
  },
  async markers(page, { key }) {
    await act(page, 'analysis.open', { analysis: 'markers' });
    const set = await act(page, 'analysis.markers.set', { options: { groupBy: key } });
    const ran = await act(page, 'analysis.run', { analysis: 'markers' });
    const result = await act(page, 'analysis.result', { analysis: 'markers', top: 1 });
    const { categories } = await act(page, 'field.categories', { field: field(key) });
    // The run is a step that reads the column it ran on: up to date as it lands, on the stored twin and the computed one.
    const headStep = () => page.evaluate(() => window._cellucidHistories.current().active.headId);
    const run = await headStep();
    const outOfDate = async step => (await act(page, 'history.stale')).stale.some(entry => entry.step === step);
    const flagged = await outOfDate(run);
    // Asked of the computed twin alone (no computation replaces a column of the file): another result landing is
    // no reason, other clusters under its key are, and a run on those is up to date again.
    if ((await act(page, 'compute.list')).results.some(each => each.keys.includes(`obs/${key}`))) {
      const layout = FIRST_CLASS_RUNS.find(each => each.type === 'compute.umap');
      expect((await act(page, layout.type, { ...layout.params, key_added: 'X_beside' })).refused, 'another result lands').toBeUndefined();
      expect(await outOfDate(run), `Marker genes on ${key} stay up to date when another result lands`).toBe(false);
      await act(page, 'history.undo');
      const made = FIRST_CLASS_RUNS.find(each => each.type === 'compute.leiden');
      const again = await act(page, made.type, { ...made.params, key_added: key, resolution: 2 });
      expect(again.refused, 'other clusters are computed under the key').toBeUndefined();
      expect(await outOfDate(run), `Marker genes on ${key} are out of date once other clusters are under the key`).toBe(true);
      // Its result drawn another way and another analysis set since: it is still the result the run made, and
      // the run is still out of date.
      expect((await act(page, 'analysis.markers.set', { options: { topN: 4 } })).refused, 'a display option').toBeUndefined();
      expect((await act(page, 'analysis.dotplot.set', { options: { swapAxes: true } })).refused, 'another analysis set').toBeUndefined();
      expect(await outOfDate(run), `the run on ${key} is still compared after another analysis changed`).toBe(true);
      expect((await act(page, 'analysis.run', { analysis: 'markers' })).refused, 'run again on the clusters there now').toBeUndefined();
      expect(await outOfDate(run), 'the earlier run made a result that is shown no more').toBe(false);
      expect(await outOfDate(await headStep()), 'the run on the clusters there now is up to date').toBe(false);
    }
    await act(page, 'analysis.close');
    return {
      refused: set.refused ?? ran.refused ?? result.refused ?? null, columns: result.columns,
      everyGroup: new Set(result.rows.map(row => row[0])).size === categories.length, stale: result.stale, flagged,
    };
  },
  'markers-kept': (page, element) => resultKept(page, element, { analysis: 'markers', run: { groupBy: element.key }, change: { topN: 7 }, top: 1 }),
  'composition-kept': (page, element) => resultKept(page, element, { analysis: 'composition', run: { cellTypes: element.key }, change: { order: 'abundance' } }),
  'quick-set-kept': (page, element) => settingKept(page, element, {
    analysis: 'quick', mode: 'simple',
    set: ['analysis.quick.set', { categorical: [element.key, 'batch'] }],
    change: ['analysis.quick.set', { continuous: [] }],
    // The composition Quick shows of the field: its top categories, as the panel words them.
    shows: () => [...document.querySelectorAll('#analysis-panel-simple .insights-field')]
      .map(field => [field.querySelector('.insights-field-header').textContent, field.querySelector('.insights-category-labels').textContent]),
    gone: () => document.querySelector('#analysis-panel-simple .analysis-setting-gone').textContent !== '',
  }),
  'detailed-set-kept': (page, element) => settingKept(page, element, {
    analysis: 'detailed', mode: 'detailed',
    set: ['analysis.detailed.set', { variable: { type: 'categorical_obs', key: element.key } }],
    change: ['analysis.detailed.set', { plot: 'pieplot', plot_options: [{ option: 'maxCategories', value: 5 }] }],
    // The categories the plot draws.
    shows: () => (document.querySelector('#analysis-panel-detailed .js-plotly-plot')?.data ?? []).map(trace => [...(trace.x ?? trace.labels ?? [])]),
    gone: () => document.querySelector('#analysis-panel-detailed .analysis-setting-gone').textContent !== '',
  }),
  'markers-set-kept': (page, element) => settingKept(page, element, {
    analysis: 'markers', mode: 'genesPanel',
    set: ['analysis.markers.set', { options: { groupBy: element.key } }],
    change: ['analysis.markers.set', { options: { topN: 7 } }],
    // Never run: nothing is shown of the field.
    shows: () => null,
    // Run says why and is off.
    gone: () => document.querySelector('#analysis-panel-genesPanel .analysis-run-btn').disabled
      && document.querySelector('#analysis-panel-genesPanel .analysis-run-reason').textContent !== '',
    run: true,
  }),
  async composition(page, { key }) {
    await act(page, 'analysis.open', { analysis: 'composition' });
    const set = await act(page, 'analysis.composition.set', { options: { cellTypes: key } });
    const ran = await act(page, 'analysis.run', { analysis: 'composition' });
    const result = await act(page, 'analysis.result', { analysis: 'composition' });
    await act(page, 'analysis.close');
    return { refused: set.refused ?? ran.refused ?? result.refused ?? null, columns: result.columns, rows: (result.rows?.length ?? 0) > 0, stale: result.stale };
  },
  async figure(page, { key }) {
    const shown = await act(page, 'view.embedding.set', { view: 'View 1', embedding: { key, columns: [0, 1] } });
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    const picture = await act(page, 'view.picture', { source: 'export', width: 480, height: 360 });
    const { width, height, channels, pixels } = decodePng(Buffer.from(picture.png, 'base64'));
    // The points of the plot: pixels that are not the figure's background (its first pixel).
    let drawn = 0;
    for (let at = 0; at < width * height * channels; at += channels) {
      if (pixels[at] !== pixels[0] || pixels[at + 1] !== pixels[1] || pixels[at + 2] !== pixels[2]) drawn++;
    }
    return { refused: shown.refused ?? picture.refused ?? null, drawn: drawn / (width * height) > 0.01 };
  },
  async edges(page, { key }) {
    const before = await page.evaluate(() => window._cellucidState.getDataMapping().knn);
    const mapped = await act(page, 'mapping.set', { knn: key });
    const screen = async () => {
      await whenActionsDone(page);
      await waitForPageAtRest(page);
      return act(page, 'view.picture', { source: 'screen', width: 480, height: 360 });
    };
    const off = await screen();
    const on = await act(page, 'setting.set', { setting: 'toggle-connectivity', value: true });
    const withEdges = await screen();
    const info = await page.locator('#connectivity-info').textContent();
    await act(page, 'setting.set', { setting: 'toggle-connectivity', value: false });
    if (before !== key) await act(page, 'mapping.set', { knn: before });
    return { refused: mapped.refused ?? on.refused ?? off.refused ?? withEdges.refused ?? null, drawn: withEdges.png !== off.png, said: /[1-9]/.test(info) };
  },
  async color(page, { key }) {
    const colored = await act(page, 'color.by', { field: field(key) });
    const { categories, missing } = await act(page, 'field.categories', { field: field(key) });
    return { refused: colored.refused ?? null, counted: categories.reduce((sum, category) => sum + category.cells, missing), everyColor: categories.every(category => /^#[0-9a-f]{6}$/i.test(category.color)) };
  },
  async filter(page, { key }) {
    const before = (await act(page, 'field.categories', { field: field(key) })).categories;
    const first = before[0];
    await act(page, 'filter.category.visibility', { field: field(key), categories: [first.label], visible: false });
    const hidden = (await act(page, 'field.categories', { field: field(key) })).categories[0];
    await act(page, 'filter.category.visibility', { field: field(key), categories: [first.label], visible: true });
    const back = (await act(page, 'field.categories', { field: field(key) })).categories[0];
    return { wasVisible: first.visible === first.cells, hidden: hidden.visible === 0 && hidden.shown === false, back: back.visible === first.cells };
  },
  async rename(page, { key }) {
    const first = (await act(page, 'field.categories', { field: field(key) })).categories[0].label;
    const renamed = await act(page, 'category.rename', { field: field(key), category: first, name: 'first-class' });
    const now = (await act(page, 'field.categories', { field: field(key) })).categories[0].label;
    await act(page, 'history.undo');
    const again = (await act(page, 'field.categories', { field: field(key) })).categories[0].label;
    return { refused: renamed.refused ?? null, renamed: now === 'first-class', undone: again === first };
  },
  async summary(page, { key }) {
    const summary = await act(page, 'field.summary', { field: field('batch'), by: field(key) });
    return { refused: summary.refused ?? null, counted: summary.groups.reduce((sum, group) => sum + group.cells, summary.empty) };
  },
  async enabled(page, { key }) {
    return page.evaluate(name => ({ offered: window._cellucidState.getDataMapping().embeddings.enabled.some(each => each.key === name) }), key);
  },
  async shown(page, { key }) {
    const shown = await act(page, 'view.embedding.set', { view: 'View 1', embedding: { key, columns: [0, 1] } });
    await whenActionsDone(page);
    const placed = await page.evaluate(() => {
      const positions = window._cellucidState.positionsArray;
      let finite = 0;
      for (let i = 0; i < positions.length; i += 3) if (Number.isFinite(positions[i]) && Number.isFinite(positions[i + 1])) finite++;
      return finite;
    });
    return { refused: shown.refused ?? null, placed };
  },
  async record(page, { key }) {
    return page.evaluate(async name => {
      const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
      const manager = getDataSourceManager();
      const adapter = manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
      const said = await adapter.readUns([name]);
      const graphs = window._cellucidState.getMappingCandidates().obsp.map(each => each.key);
      return {
        read: said !== null && typeof said === 'object',
        graph: graphs.includes(said?.connectivities_key),
        made: ['method', 'metric', 'n_neighbors', 'use_rep'].every(option => Object.hasOwn(said?.params ?? {}, option)),
        latent: await adapter.readUns([name, 'params', 'use_rep']),
      };
    }, key);
  },
  async mapped(page, { key }) {
    const before = await page.evaluate(() => window._cellucidState.getDataMapping().knn);
    const mapped = await act(page, 'mapping.set', { knn: key });
    const now = await page.evaluate(() => window._cellucidState.getDataMapping().knn);
    if (mapped.refused === undefined && before !== key) await act(page, 'history.undo');
    return { refused: mapped.refused ?? null, mapped: mapped.refused === undefined ? now === key : null };
  },
  async read(page, { key }) {
    const made = await act(page, 'compute.leiden', { graph: key, key_added: `read_${key}`, resolution: 0.5 });
    const answer = { refused: made.refused ?? null, cells: made.cells, clustered: made.clusters > 0 };
    // The step it made is taken back: the next walk starts from the same state.
    if (made.refused === undefined) await act(page, 'history.undo');
    return answer;
  },
};

/**
 * An analysis run on a column keeps the result it has: the groups it ran on,
 * whatever the column under its key holds since. Asked of the computed twin
 * alone (no computation replaces or removes a column of the file), after
 * each of: other clusters computed under the key; Undo of that; the
 * clustering removed; the analysis changed while the column is gone and
 * that change undone (the result is put back on a dataset without its
 * column); Undo of the removal. `change`: options of the analysis that
 * differ from what it has (a step that changes the analyses).
 */
async function resultKept(page, { key }, { analysis, run, change, top }) {
  const rows = async () => {
    const result = await act(page, 'analysis.result', { analysis, ...(top === undefined ? {} : { top }) });
    return result.refused === undefined ? JSON.stringify(result.rows) : `refused: ${result.refused}`;
  };
  const refusals = [];
  const done = async (type, params = {}) => {
    const outcome = await act(page, type, params);
    if (outcome.refused !== undefined) refusals.push(`${type}: ${outcome.refused}`);
  };
  await done('analysis.open', { analysis });
  await done(`analysis.${analysis}.set`, { options: run });
  await done('analysis.run', { analysis });
  const ran = await rows();
  const kept = {};
  const computed = (await act(page, 'compute.list')).results.some(each => each.keys.includes(`obs/${key}`));
  expect(computed, `${key} is ${key === COMPUTED_LABELS ? 'a computed result' : 'the file\'s own'}`).toBe(key === COMPUTED_LABELS);
  if (computed) {
    const made = FIRST_CLASS_RUNS.find(each => each.type === 'compute.leiden');
    await done(made.type, { ...made.params, key_added: key, resolution: 0.4 });
    kept['other clusters under the key'] = await rows();
    await done('history.undo');
    kept['that undone'] = await rows();
    await done('compute.remove', { result: `obs/${key}` });
    kept['the clustering removed'] = await rows();
    await done(`analysis.${analysis}.set`, { options: change });
    await done('history.undo');
    kept['put back without its column'] = await rows();
    await done('history.undo');
    kept['the removal undone'] = await rows();
    const listed = (await act(page, 'fields.list', { kind: 'categorical' })).fields.some(each => each.key === key);
    if (!listed) refusals.push(`${key} is not a field again`);
  }
  await done('analysis.close');
  return { refused: refusals.length === 0 ? null : refusals.join('; '), ran: !ran.startsWith('refused'), changed: Object.keys(kept).filter(when => kept[when] !== ran) };
}

/**
 * An analysis set to a column keeps the setting it has, whatever the column
 * under its key holds since: what a person chose of the data is never
 * rewritten because the data changed under it. Asked of the computed twin
 * alone (no computation replaces or removes a column of the file), after
 * each of the moves `resultKept` makes. While the column is gone the
 * analysis says so (`gone`), a run of it is refused (`run`), and what it
 * shows of its other fields stays; once other clusters are under the key it
 * shows those (`shows`: what the panel shows of the field, null for an
 * analysis that shows nothing before it runs), and the history says the
 * step that set it is out of date.
 */
async function settingKept(page, { key }, { analysis, mode, set, change, shows, gone, run = false }) {
  const settings = () => page.evaluate(id => JSON.stringify(window._comparisonModule.exportSessionState().modes[id].settings), mode);
  const refusals = [];
  const done = async (type, params = {}) => {
    const outcome = await act(page, type, params);
    if (outcome.refused !== undefined) refusals.push(`${type}: ${outcome.refused}`);
    await whenActionsDone(page);
  };
  await act(page, 'highlight.category', { field: field('batch'), categories: ['b0'], page: 'Page 1' });
  await done('analysis.open', { analysis });
  await done(...set);
  const chosen = await settings();
  // The step that set it, and whether the history says it is out of date.
  const setStep = await page.evaluate(() => window._cellucidHistories.current().active.headId);
  const outOfDate = async () => (await act(page, 'history.stale')).stale.some(entry => entry.step === setStep);
  const shown = () => page.evaluate(shows).then(JSON.stringify);
  // What the panel shows of the field once it has drawn: the same before and after a move that changes nothing.
  await expect.poll(async () => JSON.parse(await shown()), `${analysis} shows ${key}`).not.toEqual([]);
  const first = await shown();
  const kept = {};
  const computed = (await act(page, 'compute.list')).results.some(each => each.keys.includes(`obs/${key}`));
  expect(computed, `${key} is ${key === COMPUTED_LABELS ? 'a computed result' : 'the file\'s own'}`).toBe(key === COMPUTED_LABELS);
  if (computed) {
    const made = FIRST_CLASS_RUNS.find(each => each.type === 'compute.leiden');
    // Many small clusters: the column under the key is another one.
    await done(made.type, { ...made.params, key_added: key, resolution: 20 });
    kept['other clusters under the key'] = await settings();
    if (first !== 'null') await expect.poll(shown, `${analysis} shows the clusters under ${key} now`).not.toBe(first);
    // The step that set the analysis to the column names it: out of date while another column is under the key.
    expect(await outOfDate(), `the step that set ${analysis} to ${key} is out of date once other clusters are under the key`).toBe(true);
    await done('history.undo');
    expect(await outOfDate(), `the step that set ${analysis} to ${key} is up to date with the clusters it named`).toBe(false);
    kept['that undone'] = await settings();
    await expect.poll(shown, `${analysis} shows the clusters ${key} had`).toBe(first);
    await done('compute.remove', { result: `obs/${key}` });
    kept['the clustering removed'] = await settings();
    await expect.poll(() => page.evaluate(gone), `${analysis} says ${key} is gone`).toBe(true);
    if (run) expect((await act(page, 'analysis.run', { analysis })).refused, `a run of ${analysis} while ${key} is gone`).toBe('refused');
    await done(...change);
    await done('history.undo');
    kept['put back without its column'] = await settings();
    await done('history.undo');
    kept['the removal undone'] = await settings();
    await expect.poll(() => page.evaluate(gone), `${analysis} says nothing is gone once ${key} is back`).toBe(false);
    await expect.poll(shown, `${analysis} shows ${key} again`).toBe(first);
    const listed = (await act(page, 'fields.list', { kind: 'categorical' })).fields.some(each => each.key === key);
    if (!listed) refusals.push(`${key} is not a field again`);
  }
  await done('analysis.close');
  return { refused: refusals.length === 0 ? null : refusals.join('; '), chosen: chosen.includes(JSON.stringify(key)), changed: Object.keys(kept).filter(when => kept[when] !== chosen) };
}

/** The walk a reopened session is asked of an element, by where the element is: is it there, as a stored one is. */
const REOPENED_WALK = Object.freeze({ obs: 'listed', obsm: 'enabled', obsp: 'mapped' });

/** What anndata reads of each element named, and of the same elements once cellucid-python applied a session onto the picked file. */
const READ_BY_ANNDATA = String.raw`
import json, sys
import anndata, zarr
import scipy.sparse as sparse
import cellucid
case = json.load(sys.stdin)
def about(adata, slot, key):
    if slot == "obs":
        return {"kind": str(adata.obs[key].dtype), "shape": [int(adata.obs[key].shape[0])]}
    if slot == "obsm":
        return {"kind": "array", "shape": [int(n) for n in adata.obsm[key].shape]}
    if slot == "obsp":
        return {"kind": "sparse" if sparse.issparse(adata.obsp[key]) else "dense", "shape": [int(n) for n in adata.obsp[key].shape]}
    return {"kind": type(adata.uns[key]).__name__, "shape": []}
copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
picked = anndata.read_h5ad(case["fixture"])
report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
print(json.dumps({
    "copy": [[about(copy, **element) for element in pair] for pair in case["pairs"]],
    "applied": [about(picked, **pair[1]) for pair in case["pairs"]],
    "rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"}),
}))
`;

async function openFixture(page) {
  await openSessionSectionsOnLoad(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), FIXTURE);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(FIRST_CLASS_CELLS);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
}

test('every structure Compute writes does on a computed element what it does on a stored one', async ({ page, browser, browserName }, testInfo) => {
  test.setTimeout(480_000);
  await openFixture(page);

  const made = [];
  for (const run of FIRST_CLASS_RUNS) made.push(...(await act(page, run.type, run.params)).arrays.map(array => `${array.slot}/${array.key}`));
  // The fixture's own fields come first in every list, a computed column after them.
  const { fields } = await act(page, 'fields.list', {});
  expect(fields.map(each => each.key)).toEqual([...FILE_FIELDS, 'leiden']);
  // A computed clustering says its count before anything read it: its result holds it. (A stored column of an
  // `.h5ad`, which this fixture is, says none until it is read: an HDF5 opening reads no dictionary. The walk
  // `counted` compares the twins once both are read.)
  const clusters = fields.find(each => each.key === 'leiden').categories;
  expect(Number.isInteger(clusters) && clusters > 1, `the field list says ${clusters} categories of leiden before it is read`).toBe(true);

  // Undo and Redo across the steps that made them: each computed element leaves every list and comes back.
  const listOf = async () => ({
    fields: (await act(page, 'fields.list', { kind: 'categorical' })).fields.map(each => each.key),
    results: (await act(page, 'compute.list')).results.map(result => result.result),
  });
  const whole = await listOf();
  expect(whole.results).toEqual(['obsp/neighbors_2_connectivities', 'obs/leiden', 'obsm/X_umap_2']);
  for (let step = 0; step < FIRST_CLASS_RUNS.length; step++) await act(page, 'history.undo');
  expect(await listOf()).toEqual({ fields: FILE_FIELDS.filter(key => CATEGORICAL.includes(key)), results: [] });
  for (let step = 0; step < FIRST_CLASS_RUNS.length; step++) await act(page, 'history.redo');
  expect(await listOf()).toEqual(whole);
  /** The history saved through the share action: the file's bytes. */
  const shared = async params => {
    const download = page.waitForEvent('download');
    await act(page, 'history.share', params);
    return readFile(await (await download).path());
  };
  // The history saved with every value and as recipes only, each opened in another browser that computed nothing.
  let reopened = null;
  const contexts = [];
  const reopenedPages = async () => {
    if (reopened !== null) return reopened;
    // The results as the state shared names them (a walk before this one computed other clusters under their key: they joined last).
    const sharedResults = (await listOf()).results;
    const files = {
      'with its values': await shared({ results: 'include', intermediates: 'include' }),
      'from its recipe alone': await shared({ results: 'recompute', intermediates: 'recompute' }),
    };
    reopened = { files, pages: {} };
    for (const [how, bytes] of Object.entries(files)) {
      const context = await browser.newContext();
      contexts.push(context);
      const other = await context.newPage();
      await openFixture(other);
      const chooser = other.waitForEvent('filechooser');
      await clickLoadSession(other);
      await (await chooser).setFiles({ name: 'first-class.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
      await expect.poll(async () => (await act(other, 'compute.list')).results.map(result => result.result), how).toEqual(sharedResults);
      await whenActionsDone(other);
      await waitForPageAtRest(other);
      reopened.pages[how] = other;
    }
    return reopened;
  };
  // The dataset saved with the state shown, read by the app and, where this machine has it, by anndata.
  let saved = null;
  const savedCopy = async () => {
    if (saved !== null) return saved;
    const copy = await saveAnnDataCopy(page, browserName);
    const pairs = FIRST_CLASS_MATRIX.map(row => [row.stored, row.computed]);
    const own = await copyElements(page, copy, pairs.flat());
    saved = { own: pairs.map((_, at) => [own[at * 2], own[at * 2 + 1]]), anndata: null };
    if (PYTHON_SKIP === false) {
      const file = testInfo.outputPath('first-class.zarr.zip');
      const session = testInfo.outputPath('first-class.cellucid-session');
      await writeFile(file, copy);
      await writeFile(session, (await reopenedPages()).files['with its values']);
      saved.anndata = python(READ_BY_ANNDATA, { copy: file, session, fixture: FIXTURE, pairs });
    } else {
      testInfo.annotations.push({ type: 'not run', description: `anndata's reading of the copy and cellucid-python's apply: ${PYTHON_SKIP}` });
    }
    return saved;
  };
  /** An element as a copy holds it, whatever the layout of a sparse matrix. */
  const held = element => (element === null ? null : { ...element, encoding: element.encoding.replace(/^cs[rc]_matrix$/, 'sparse') });

  const owed = [];
  for (const [at, row] of FIRST_CLASS_MATRIX.entries()) {
    expect(made, `${row.structure}: a run of the fixture makes its computed twin`).toContain(`${row.computed.slot}/${row.computed.key}`);
    for (const walk of row.walks) {
      if (walk.waits !== undefined) {
        owed.push(`${row.structure} › ${walk.id} (${walk.waits}): ${walk.says}`);
        continue;
      }
      if (walk.id === 'result') {
        const result = await act(page, 'compute.result', { result: `${row.computed.slot}/${row.computed.key}` });
        expect(result.elements.map(element => `${element.slot}/${element.key}`), `${row.structure}: ${walk.says}`).toContain(`${row.computed.slot}/${row.computed.key}`);
        continue;
      }
      if (walk.id === 'undo' || walk.id === 'reread') continue;
      if (walk.id === 'session') {
        const ask = REOPENED_WALK[row.computed.slot];
        for (const [how, other] of Object.entries((await reopenedPages()).pages)) {
          expect(await WALKS[ask](other, row.computed), `${row.structure} › session, ${how}: ${walk.says}`).toEqual(await WALKS[ask](other, row.stored));
        }
        continue;
      }
      if (walk.id === 'anndata') {
        const { own, anndata } = await savedCopy();
        const [storedOwn, computedOwn] = own[at];
        expect(computedOwn, `${row.structure} › anndata: the copy holds it`).not.toBeNull();
        // A computed element is written as its stored twin is.
        expect(held(computedOwn), `${row.structure} › anndata: ${walk.says}`).toEqual(held(storedOwn));
        if (anndata !== null) {
          const [storedRead, computedRead] = anndata.copy[at];
          expect(computedRead, `${row.structure} › anndata, as anndata reads the copy`).toEqual(storedRead);
          // cellucid-python applied the saved session onto the picked file: it holds the element as the copy does.
          expect(anndata.rows, 'every computed element of the session is written').toEqual(['write']);
          expect(anndata.applied[at], `${row.structure} › anndata, applied by cellucid-python`).toEqual(computedRead);
        }
        continue;
      }
      const stored = await WALKS[walk.id](page, row.stored);
      const computed = await WALKS[walk.id](page, row.computed);
      expect(computed, `${row.structure} › ${walk.id}: ${walk.says}`).toEqual(stored);
      expect((computed.refused ?? null) !== null, `${row.structure} › ${walk.id}: ${walk.says} (${computed.refused ?? 'answered'})`).toBe(walk.refused === true);
    }
  }

  // The cells read again, a share of them and then every one (the walks `reread`), while the view is colored by
  // the computed column, shows the computed embedding and has the computed graph mapped: the fields are listed
  // in the same order (the file's first, the computed column after them), the Computed list names the results
  // it named, the view shows what it showed on the cells open now, and each row's walk answers of the computed
  // twin what it answers of the stored one.
  const computedOf = structure => FIRST_CLASS_MATRIX.find(row => row.structure === structure).computed;
  const worn = { field: computedOf('obs.labels').key, embedding: computedOf('obsm.embedding').key, graph: computedOf('obsp.connectivities').key };
  /** The view wears the computed elements: colored by the column, showing the embedding, the graph mapped. */
  const wear = async () => {
    for (const [type, params] of [
      ['color.by', { field: field(worn.field) }],
      ['view.embedding.set', { view: 'View 1', embedding: { key: worn.embedding, columns: [0, 1] } }],
      ['mapping.set', { knn: worn.graph }],
    ]) expect((await act(page, type, params)).refused, type).toBeUndefined();
    await whenActionsDone(page);
    await waitForPageAtRest(page);
  };
  const wearing = () => page.evaluate(() => {
    const state = window._cellucidState;
    const positions = state.positionsArray;
    const dimension = state.positionsDimension;
    let placed = 0;
    for (let cell = 0; cell < state.pointCount; cell++) if (Number.isFinite(positions[cell * dimension]) && Number.isFinite(positions[cell * dimension + 1])) placed++;
    const colored = state.getActiveField();
    return {
      field: colored?.key ?? null, coloredCells: colored?.codes?.length ?? null, embedding: state.getViewEmbeddingRef('live').key, placed,
      graph: state.getDataMapping().knn, cells: state.pointCount,
    };
  });
  const REREAD_WALK = Object.freeze({ 'obs.labels': 'color', 'obsm.embedding': 'shown', 'obsp.connectivities': 'edges', 'uns.record': 'record' });
  const listedNow = async () => (await act(page, 'fields.list', {})).fields.map(each => each.key);
  const order = await listedNow();
  expect(order).toEqual([...FILE_FIELDS, 'leiden']);
  const namedBefore = (await listOf()).results;
  expect([...namedBefore].sort()).toEqual([...whole.results].sort());
  for (const params of [{ mode: 'subsample', fraction: 0.5 }, { mode: 'all' }]) {
    const how = `after ${JSON.stringify(params)}`;
    await wear();
    const opened = await act(page, 'cells.open', params);
    expect(opened.refused, how).toBeUndefined();
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    expect(await listedNow(), how).toEqual(order);
    expect((await listOf()).results, `${how}: the Computed list names the results it named`).toEqual(namedBefore);
    expect(await wearing(), `${how}: the view wears what it wore, on the cells open now`).toEqual({
      field: worn.field, coloredCells: opened.cells, embedding: worn.embedding, placed: opened.cells, graph: worn.graph, cells: opened.cells,
    });
    for (const row of FIRST_CLASS_MATRIX) {
      const walk = row.walks.find(each => each.id === 'reread');
      if (walk === undefined) continue;
      const ask = REREAD_WALK[row.structure];
      const computed = await WALKS[ask](page, row.computed);
      expect(computed, `${row.structure} › reread, ${how}: ${walk.says}`).toEqual(await WALKS[ask](page, row.stored));
      expect(computed.refused ?? null, `${row.structure} › reread, ${how}`).toBeNull();
    }
  }

  test.info().annotations.push(...owed.map(description => ({ type: 'owed', description })));
  for (const context of contexts) await closeContextWithApplicationRetirement(context);
});
