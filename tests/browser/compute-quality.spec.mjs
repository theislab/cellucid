/**
 * The methods of quality and the graph tools walked on real datasets, as a
 * person walks them: each run from its family's row with the form filled
 * as a person fills it (`helpers/compute-workflow.mjs` `runFromRow`), the
 * view colored by what it wrote (Show when done), its result read by
 * `compute.result` with `by` (each column it wrote, by the dataset's
 * samples or, on Pancreas, its coarse clusters), then the dataset saved
 * with that state and opened again, every column the walk wrote read back
 * cell by cell as it was computed, and read by anndata.
 *
 * - **He** (the developing human lung, 71,650 cells of 12 samples, each of
 *   one sex): Doublets by `sample_ID`; Layout quality of `X_umap_2d`
 *   against `X_umap_3d` with Split; Label purity of `cell_type`; Batch
 *   mixing over `sample_ID` with `cell_type`; Propagation of `cell_type`
 *   with its Macrophage cells read as unlabeled; Agreement of `cell_type`
 *   with `LVL2`; Enrichment of `sex` (F against M) by `sample_ID`. In
 *   Chromium He's folder is opened from this computer (the private file
 *   system, `helpers/private-folder.mjs`) and saved into in place; anndata
 *   then reads the folder with and without its consolidated metadata, and
 *   every file the folder held is as it was but the documents a save into
 *   it rewrites (the consolidated metadata, `obs`'s column order and
 *   Cellucid's records in `uns['cellucid']`). The folder reopens by its kept
 *   handle after a reload. Firefox and Safari cannot write into a folder of
 *   this computer: there He is opened by its link and saved as a copy
 *   (`.zarr.zip`), which the page opens again and anndata reads.
 * - **PBMC 10k** (one capture, no field of its cells): Doublets with the
 *   Sample field set to One sample (`batch_key: false`); saved as a copy and
 *   opened again. The file holds no labeling, so its result is read with no
 *   `by`.
 * - **Pancreas**: Layout quality of `X_umap` against `X_umap_3d`; Label
 *   purity, Propagation (its Delta cells unlabeled) and Agreement of
 *   `clusters`, the agreement's reference a Leiden computed from the
 *   Clustering row first; each read by `clusters_coarse`. Saved as a copy
 *   and opened again: Pancreas's launch defaults name its own columns, and
 *   the copy's computed ones are listed beside them.
 *
 * What each bar holds comes from the method's own definition, never from a
 * number made up here: a share is in [0, 1]; the difference of two layouts'
 * qualities is their float32 difference rounded once; an inverse Simpson
 * index lies between 1 and the categories present; no cell is propagated to
 * a category whose cells were all read as unlabeled, and every labelled cell
 * keeps its label; a cell agrees exactly where the summary counts it; the
 * doublets' rate by sample is the mean of its calls. The numbers' agreement
 * with their references is the validation tests' (`compute-validation-*`);
 * the same bytes in every engine, the determinism specs'; the times at Suo,
 * the scale spec's.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from './helpers/test.mjs';
import { act } from './helpers/compute-rows.mjs';
import { runFromRow, valuesByCell } from './helpers/compute-workflow.mjs';
import { DATASETS, SAMPLES, serveDatasets, skipWithoutSample } from './helpers/datasets-host.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { openStarted } from './helpers/dataset-loading.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { expectOwnFilesKept, openFolder, saveIntoFolder } from './helpers/private-folder.mjs';
import { answerFolderPicker, copyFolderOut, removeFolder, writeFolder } from './helpers/private-folder-page.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';

const HE = Object.freeze({ id: 'he', name: 'Developing human lung (He)', cells: 71_650, folder: SAMPLES.he, by: 'sample_ID' });
const PBMC = Object.freeze({ id: 'pbmc10k', name: '10k PBMCs, healthy donor (10x Genomics)', cells: 11_769, by: null });
const PANCREAS = Object.freeze({ cells: 3696, by: 'clusters_coarse' });

/** An option's select in the form set to `value` (a field's or a layout's key, or `{label}` of a choice). */
const choose = (region, label, value) => region.getByRole('combobox', { name: label, exact: true }).selectOption(value);

/**
 * A categories option set to `categories` of `field`, as a person sets it: Categories of…, the field, then in the list
 * it opens each category found by its name in the search (a field of many categories draws only the rows in view)
 * and ticked; Done.
 */
async function chooseCategories(region, key, label, field, categories) {
  await choose(region, label, 'categories');
  const option = region.locator(`[data-option="${key}"]`);
  await option.getByRole('combobox', { name: `${label}: field` }).selectOption(field);
  await option.locator('.group-picker-toggle').click();
  const list = region.page().getByRole('dialog', { name: `${label}: categories` });
  // The list opens with its search empty and the cursor in it: a person types there once it has the cursor.
  const search = list.getByRole('searchbox');
  await expect(search).toBeFocused();
  for (const category of categories) {
    await search.fill(category);
    // A row is named by its category and its cells: the one whose name is the category.
    const name = region.page().locator('.group-picker-name').filter({ hasText: new RegExp(`^${category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
    await list.locator('.group-picker-row').filter({ has: name }).getByRole('checkbox').check();
  }
  await list.getByRole('button', { name: 'Done' }).click();
  await expect(list).toBeHidden();
}

/** Whether `value` is a number of the cell (a column's missing value is null or NaN). */
const isValue = value => typeof value === 'number' && !Number.isNaN(value);

/** Whether a flag of a cell is set: a column of flags reads as the words true and false, null where a cell has none. */
const isSet = value => value === 'true';

/** A cell's value as a number: a flag's 1 or 0, null where it has none. */
const asNumber = value => (value === 'true' ? 1 : value === 'false' ? 0 : value);

/** The values of `column` (a Map by cell) that are numbers. */
const numbersOf = column => [...column.values()].filter(isValue);

/**
 * Doublets by the sample field `by` (or as one sample where it is null): every cell scored or named unscored, the
 * score in [0, 1], each sample's rate the mean of its calls.
 */
const doublets = by => ({
  family: 'quality', method: 'scrublet', type: 'compute.scrublet', lands: 'obs/doublet_score', picture: `doublets-${by ?? 'one-sample'}`,
  params: { batch_key: by ?? false },
  fill: region => choose(region, 'Sample field', by ?? { label: 'One sample' }),
  obs: ['doublet_score', 'predicted_doublet'],
  uns: ['scrublet'],
  check: ({ values, fields, summary, cells, answer }) => {
    const score = values.get('doublet_score');
    const scored = numbersOf(score);
    expect(scored.every(value => value >= 0 && value <= 1), 'every score is a share').toBe(true);
    expect(summary.scored + summary.unscored, 'every cell is scored or counted unscored').toBe(cells);
    expect(scored.length, 'the cells with a score are the summary\'s').toBe(summary.scored);
    const predicted = [...values.get('predicted_doublet').values()].filter(isSet).length;
    expect(predicted, 'the cells predicted are the summary\'s').toBe(summary.predicted);
    // The score distribution's table: a row a sample (one, every cell, as one sample), its cells called and its rate.
    const table = answer.tables.find(each => each.id === 'score-distribution');
    const at = name => table.columns.indexOf(name);
    const samples = by === null ? ['every cell'] : [...new Set(fields.get(by).values())];
    expect(table.rows.map(row => row[at('sample')]).sort(), 'a row a sample').toEqual(samples.sort());
    expect(table.rows.reduce((sum, row) => sum + row[at('called')], 0), 'the samples\' calls are the cells predicted').toBe(summary.predicted);
    for (const row of table.rows) expect(row[at('detected_rate')], `${row[at('sample')]}: its rate is its calls of its cells scored`).toBe(row[at('called')] / row[at('scored')]);
    if (by === null) return;
    // Read by sample, the calls' mean of a sample is its rate: its cells called of its cells with a call.
    const calls = answer.by.find(each => each.column === 'predicted_doublet');
    const rate = new Map(table.rows.map(row => [row[at('sample')], row[at('detected_rate')]]));
    for (const row of calls.rows) {
      const [group, mean] = [row[calls.columns.indexOf('group')], row[calls.columns.indexOf('mean')]];
      expect(mean, `${group}: the mean of its calls by sample is its rate`).toBe(rate.get(group));
    }
  },
});

/** Layout quality of `basis` against `basis2` with Split: each quality a share, their difference float32's. */
const layoutQuality = (basis, basis2) => {
  const [a, b] = [basis, basis2].map(key => key.replace(/^X_/, ''));
  return {
    family: 'quality', method: 'layout-quality', type: 'compute.layout-quality', lands: `obs/${a}_quality`, picture: 'layout-quality',
    params: { basis, basis2, split: true },
    fill: async region => {
      await choose(region, 'Layout', basis);
      await choose(region, 'Second layout', basis2);
      await region.getByRole('switch', { name: 'Split' }).click();
    },
    obs: [`${a}_quality`, `${a}_torn`, `${a}_crushed`, `${b}_quality`, `${a}_vs_${b}_quality`, `${b}_torn`, `${b}_crushed`],
    uns: [],
    check: ({ values }) => {
      for (const key of [`${a}_quality`, `${b}_quality`]) {
        expect(numbersOf(values.get(key)).every(value => value >= 0 && value <= 1), `${key} is a share`).toBe(true);
      }
      const [first, second, versus] = [`${a}_quality`, `${b}_quality`, `${a}_vs_${b}_quality`].map(key => values.get(key));
      const differing = [...versus.keys()].filter(cell => {
        const [x, y, v] = [first.get(cell), second.get(cell), versus.get(cell)];
        return isValue(x) && isValue(y) ? v !== Math.fround(x - y) : isValue(v);
      });
      expect(differing.slice(0, 5), 'each cell\'s difference is its two qualities\' float32 difference').toEqual([]);
    },
  };
};

/** Label purity of `labels`: a share of each cell. */
const purity = labels => ({
  family: 'quality', method: 'label-purity', type: 'compute.label-purity', lands: `obs/${labels}_purity`, picture: 'label-purity',
  params: { labels },
  fill: region => choose(region, 'Labeling', labels),
  obs: [`${labels}_purity`],
  uns: [],
  check: ({ values }) => {
    expect(numbersOf(values.get(`${labels}_purity`)).every(value => value >= 0 && value <= 1), 'every purity is a share').toBe(true);
  },
});

/** Batch mixing over `batch` with the cell types `labels`: each index between 1 and its field's categories. */
const batchMixing = (batch, labels) => ({
  family: 'quality', method: 'batch-mixing', type: 'compute.batch-mixing', lands: `obs/${batch}_lisi`, picture: 'batch-mixing',
  params: { batch_key: batch, label_key: labels },
  fill: async region => {
    await choose(region, 'Batch field', batch);
    await choose(region, 'Cell types', labels);
  },
  obs: [`${batch}_lisi`, `${labels}_lisi`],
  uns: [],
  fields: [batch, labels],
  check: ({ values, fields }) => {
    for (const field of [batch, labels]) {
      const categories = new Set(fields.get(field).values()).size;
      const lisi = numbersOf(values.get(`${field}_lisi`));
      expect(lisi.length, `${field}_lisi has values`).toBeGreaterThan(0);
      expect(lisi.every(value => value >= 1 && value <= categories), `${field}_lisi lies between 1 and its ${categories} categories`).toBe(true);
    }
  },
});

/**
 * Propagation of `labels` with the cells of `unlabeled` read as having none: no cell is given that category, every
 * other cell keeps its label (Keep the labels given), and each confidence is a share.
 */
const propagation = (labels, unlabeled) => ({
  family: 'clustering', method: 'label-propagation', type: 'compute.label-propagation', lands: `obs/${labels}_propagated`, picture: 'propagation',
  params: { labels, unlabeled: { field: labels, categories: [unlabeled] } },
  fill: async region => {
    await choose(region, 'Labeling', labels);
    await chooseCategories(region, 'unlabeled', 'Categories with no label', labels, [unlabeled]);
  },
  obs: [`${labels}_propagated`, `${labels}_propagated_confidence`],
  uns: [],
  fields: [labels],
  check: ({ values, fields, summary }) => {
    const given = fields.get(labels);
    const propagated = values.get(`${labels}_propagated`);
    const unlabeledCells = [...given.keys()].filter(cell => given.get(cell) === unlabeled);
    expect(unlabeledCells.length, `${unlabeled} has cells`).toBeGreaterThan(0);
    expect([...propagated.values()].filter(label => label === unlabeled).length, `no cell is propagated to ${unlabeled}`).toBe(0);
    const changed = [...given.keys()].filter(cell => given.get(cell) !== unlabeled && given.get(cell) !== null && propagated.get(cell) !== given.get(cell));
    expect(changed.slice(0, 5), 'every labelled cell keeps its label').toEqual([]);
    expect(unlabeledCells.filter(cell => propagated.get(cell) !== null).length, 'the unlabeled cells filled are the summary\'s').toBe(summary.filled);
    expect(numbersOf(values.get(`${labels}_propagated_confidence`)).every(value => value >= 0 && value <= 1), 'every confidence is a share').toBe(true);
  },
});

/** Agreement of `labels` with `reference`: a cell agrees where the summary counts it, and the indexes are ARI's and NMI's ranges. */
const agreement = (labels, reference) => ({
  family: 'clustering', method: 'label-agreement', type: 'compute.label-agreement', lands: `obs/${labels}_vs_${reference}_agreement`, picture: 'agreement',
  params: { labels, reference },
  fill: async region => {
    await choose(region, 'Labeling', labels);
    await choose(region, 'Reference', reference);
  },
  obs: [`${labels}_vs_${reference}_agreement`],
  uns: [`${labels}_vs_${reference}_agreement`],
  check: ({ values, summary }) => {
    const agreeing = [...values.get(`${labels}_vs_${reference}_agreement`).values()].filter(isSet).length;
    expect(agreeing, 'the cells that agree are the summary\'s').toBe(summary.matched_cells);
    expect(summary.ari).toBeGreaterThanOrEqual(-1);
    expect(summary.ari).toBeLessThanOrEqual(1);
    expect(summary.nmi).toBeGreaterThanOrEqual(0);
    expect(summary.nmi).toBeLessThanOrEqual(1);
  },
});

/** Enrichment of `condition`'s `test` against `reference` by the sample field `samples`: a cell significant has a change. */
const enrichment = (condition, reference, test, samples) => ({
  family: 'conditions', method: null, type: 'compute.condition-enrichment', lands: `obs/${condition}_enrichment_logfc`, picture: 'enrichment',
  params: { condition: { field: condition, categories: [reference, test] }, sample_key: samples },
  fill: async region => {
    await chooseCategories(region, 'condition', 'Condition', condition, [reference, test]);
    await choose(region, 'Sample field', samples);
  },
  obs: [`${condition}_enrichment_logfc`, `${condition}_enrichment_significant`],
  uns: [`${condition}_enrichment`, `${condition}_enrichment_index`],
  fields: [samples],
  check: ({ values, fields, summary }) => {
    const logfc = values.get(`${condition}_enrichment_logfc`);
    const significant = values.get(`${condition}_enrichment_significant`);
    const called = [...significant.keys()].filter(cell => isSet(significant.get(cell)));
    expect(called.length, 'the cells significant are the summary\'s').toBe(summary.cells_significant);
    expect(called.filter(cell => !isValue(logfc.get(cell))).slice(0, 5), 'a cell significant has a change').toEqual([]);
    expect(summary.samples, 'every sample is tested').toBe(new Set(fields.get(samples).values()).size);
    expect(summary.test_samples + summary.reference_samples, 'each sample is of one condition').toBe(summary.samples);
  },
});

/**
 * `compute.result`'s tables `by` the field `by`: one a column of the cells the result wrote, each group's cells the
 * field's, each group's cells with no value the column's, and each group's mean of its numbers that of the values
 * read here (summed in another order: within the rounding of as many additions).
 */
function checkTablesBy(answer, step, values, groups) {
  expect(answer.by.map(table => table.column), 'a table a column of the cells').toEqual(step.obs);
  const cellsOf = new Map();
  for (const [cell, group] of groups) {
    if (!cellsOf.has(group)) cellsOf.set(group, []);
    cellsOf.get(group).push(cell);
  }
  for (const table of answer.by) {
    const at = name => table.columns.indexOf(name);
    expect(table.of, `${table.column}: a row a group`).toBe(cellsOf.size);
    const column = values.get(table.column);
    for (const row of table.rows) {
      const members = cellsOf.get(row[at('group')]) ?? [];
      expect(row[at('cells')], `${table.column}: the cells of ${row[at('group')]}`).toBe(members.length);
      if (at('mean') < 0) {
        // A labeling: the group's cells of each category, then its cells of none.
        const crossed = new Map();
        for (const cell of members) crossed.set(column.get(cell), (crossed.get(column.get(cell)) ?? 0) + 1);
        const counted = table.columns.slice(at('cells') + 1, -1).map(name => crossed.get(name.slice(`${table.column}_`.length)) ?? 0);
        expect(row.slice(at('cells') + 1), `${table.column}: the cells of ${row[at('group')]} by category`).toEqual([...counted, crossed.get(null) ?? 0]);
        continue;
      }
      const numbers = members.map(cell => asNumber(column.get(cell))).filter(isValue);
      expect(row[at('without_value')], `${table.column}: the cells of ${row[at('group')]} with no value`).toBe(members.length - numbers.length);
      if (numbers.length === 0) continue;
      // The page shows each number in float32 (`getObsFieldData`); the table reads the result's own: each value within
      // float32's half unit, and the sums in another order within as many additions' rounding.
      const mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
      const rounding = (2 ** -24 + numbers.length * Number.EPSILON) * Math.max(...numbers.map(Math.abs));
      expect(Math.abs(row[at('mean')] - mean), `${table.column}: the mean of ${row[at('group')]}`).toBeLessThanOrEqual(rounding);
    }
  }
}

/**
 * Walk `steps` on the open dataset: each run from its row, the view colored by its main column, its result read by
 * `compute.result` (with `by` where the dataset has the field) and its columns read cell by cell. Answers every
 * column the walk wrote, by key, as a Map of each cell's value by original position.
 */
async function walk(page, testInfo, dataset, steps) {
  const written = new Map();
  for (const step of steps) {
    await test.step(`${step.type} ${JSON.stringify(step.params)}`, async () => {
      await runFromRow(page, testInfo, step);
      const lands = step.lands.slice('obs/'.length);
      expect(await page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null), 'the view is colored by what it wrote').toBe(lands);
      const answer = await act(page, 'compute.result', { result: step.lands, ...(dataset.by === null ? {} : { by: dataset.by }) });
      expect(answer.refused, `compute.result of ${step.lands}`).toBeUndefined();
      expect(answer.state).toBe('ready');
      expect(answer.elements.map(element => `${element.slot}/${element.key}`).sort(), 'what it wrote, by scanpy\'s keys').toEqual([
        ...step.obs.map(key => `obs/${key}`), ...step.uns.map(key => `uns/${key}`),
      ].sort());
      const fields = [...new Set([...step.obs, ...(dataset.by === null ? [] : [dataset.by]), ...(step.fields ?? [])])];
      const read = await valuesByCell(page, dataset.cells, fields);
      const values = new Map(step.obs.map(key => [key, read[key]]));
      step.check({ values, fields: new Map(Object.entries(read)), summary: answer.summary, cells: dataset.cells, answer });
      if (dataset.by !== null) checkTablesBy(answer, step, values, read[dataset.by]);
      for (const [key, column] of values) written.set(key, column);
    });
  }
  return written;
}

/** Each column of `written` read again on the page (the dataset opened anew): each cell's value as it was computed. */
async function expectReadAgain(page, cells, written) {
  const read = await valuesByCell(page, cells, [...written.keys()]);
  for (const [key, column] of written) {
    const differing = [...column.keys()].filter(cell => !Object.is(read[key].get(cell), column.get(cell)));
    expect(differing.slice(0, 5), `${key} reads back as it was computed`).toEqual([]);
  }
}

/**
 * anndata's reading of what was saved (a folder, or a `.zarr.zip` copy): each column of `obs` asked, each cell's
 * value by original position (`cellucid_original_position` where the file keeps one). A folder is read twice, with
 * and without its consolidated metadata, and both readings answered.
 */
const READ = String.raw`
import json, sys, zipfile
import numpy as np, pandas as pd, anndata as ad, zarr
asked = json.load(sys.stdin)

def opened(where, consolidated):
    if where.endswith('.zip'):
        names = zipfile.ZipFile(where).namelist()
        store = zarr.storage.ZipStore(where, mode='r')
        top = any(name in ('.zgroup', '.zmetadata', 'zarr.json') for name in names)
        return ad.read_zarr(store if top else zarr.open_group(store, mode='r', path=names[0].split('/')[0]))
    return ad.read_zarr(zarr.open_group(where, mode='r', use_consolidated=consolidated))

def cell(value):
    if value is None or value is pd.NA or (isinstance(value, float) and np.isnan(value)): return None
    if isinstance(value, (bool, np.bool_)): return bool(value)
    if isinstance(value, (int, float, np.integer, np.floating)): return float(value)
    return str(value)

out = {}
for consolidated in ([True, False] if not asked['where'].endswith('.zip') else [True]):
    adata = opened(asked['where'], consolidated)
    obs = adata.obs
    order = obs['cellucid_original_position'].to_numpy() if 'cellucid_original_position' in obs.columns else np.arange(adata.n_obs)
    columns = {}
    for key in asked['obs']:
        if key not in obs.columns:
            columns[key] = None
            continue
        values = [cell(value) for value in obs[key].astype(object).tolist()]
        by_cell = [None] * adata.n_obs
        for at, position in enumerate(order): by_cell[int(position)] = values[at]
        columns[key] = {'dtype': str(obs[key].dtype), 'values': by_cell}
    out['consolidated' if consolidated else 'listed'] = {'cells': adata.n_obs, 'obs': columns, 'uns': [key for key in asked['uns'] if key in adata.uns]}
print(json.dumps(out))
`;

/**
 * A page's value as anndata's reading answers it: a missing value null, a flag (the words true and false, of a column
 * anndata reads as booleans) a boolean, anything else as it is.
 */
const asAnndata = (value, flags) => {
  if (value === null || value === undefined || (typeof value === 'number' && Number.isNaN(value))) return null;
  return flags ? value === 'true' : value;
};

/** anndata reads `where` (the saved folder or copy) with each column of `written` as the page computed it, and each `uns` entry. */
function expectAnndataReads(testInfo, where, written, uns, cells) {
  if (PYTHON_SKIP !== false) {
    testInfo.annotations.push({ type: 'not run', description: `anndata's reading of what was saved: ${PYTHON_SKIP}` });
    return;
  }
  const read = python(READ, { where, obs: [...written.keys()], uns });
  for (const [reading, answer] of Object.entries(read)) {
    expect(answer.cells, `${reading}: the cells`).toBe(cells);
    expect(answer.uns.sort(), `${reading}: uns`).toEqual([...uns].sort());
    for (const [key, column] of written) {
      expect(answer.obs[key], `${reading}: obs['${key}']`).not.toBeNull();
      const { dtype, values } = answer.obs[key];
      const flags = dtype === 'bool' || dtype === 'boolean';
      // The page shows a number in float32 (`getObsFieldData`): the file's value rounded to it, whatever its width.
      const asShown = value => (typeof value === 'number' ? Math.fround(value) : value);
      const differing = [...column.keys()].filter(cell => !Object.is(asAnndata(column.get(cell), flags), asShown(values[cell])));
      expect(differing.slice(0, 5).map(cell => [cell, column.get(cell), values[cell]]), `${reading}: obs['${key}'] (${dtype}) as the page computed it`).toEqual([]);
    }
  }
}

/** A sample opened by its link from the datasets checkout's catalog, served as a host serves it, from memory. */
async function openByLink(page, { id, name, cells }) {
  const server = await serveDatasets({ held: [SAMPLES[id]] });
  await openSessionSectionsOnLoad(page);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=${id}&acceptance=compute-quality`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(name, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(cells);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await openCollapsedPanels(page);
  return { close: () => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); } };
}

/** The dataset saved as a copy (`.zarr.zip`, written beside the test's output) and that copy opened in the page. */
async function savedAsCopyAndOpened(page, browserName, testInfo, name, cells) {
  const copy = testInfo.outputPath(`${name} with this state.zarr.zip`);
  await writeFile(copy, await saveAnnDataCopy(page, browserName));
  const before = await page.evaluate(() => window._cellucidState.getDatasetGeneration());
  await chooseFiles(page.locator('#user-data-file-input'), copy);
  await expect.poll(() => page.evaluate(() => window._cellucidState.getDatasetGeneration()), { timeout: 120_000 }).toBeGreaterThan(before);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(cells);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  return copy;
}

/** The fields a select of Coloring & filtering offers, by the names it shows. */
const offered = select => select.locator('option').evaluateAll(options => options.map(option => option.textContent));

/** Each column of `written` offered by Coloring & filtering, the file's own now, and coloring the view when chosen there. */
async function coloredAgain(page, written) {
  const [categorical, continuous] = [page.locator('#categorical-field'), page.locator('#continuous-field')];
  const [labelings, numbers] = await Promise.all([offered(categorical), offered(continuous)]);
  expect([...written.keys()].filter(key => !labelings.includes(key) && !numbers.includes(key)), 'every column the walk wrote is offered').toEqual([]);
  for (const key of written.keys()) {
    await (labelings.includes(key) ? categorical : continuous).selectOption({ label: key });
    await whenActionsDone(page);
    expect(await page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null), `colored by ${key}`).toBe(key);
  }
}

test.describe('He', () => {
  skipWithoutSample(test, 'he');
  // Chromium opens the folder from the private file system of a window that keeps it on the disk, as a folder of this
  // computer lasts (`helpers/test.mjs` `persistentStorage`): a Chromium test context's own loses its files after ten
  // minutes in which nothing uses it.
  test.use({ persistentStorage: async ({ browserName }, use) => use(browserName === 'chromium') });

  test.afterEach(async ({ page }) => {
    await removeFolder(page, HE.folder);
  });

  test('doublets by sample, two layouts compared, purity, batch mixing, propagation, agreement and enrichment: each colored and read by sample, saved, opened again and read by anndata', async ({ page, browserName }, testInfo) => {
    test.setTimeout(30 * 60_000);
    // Chromium writes into a folder of this computer: He is opened from its folder there, and saved into it.
    const inPlace = browserName === 'chromium';
    let server = null;
    if (inPlace) {
      await answerFolderPicker(page, HE.folder);
      await openStarted(page);
      await writeFolder(page, path.join(DATASETS, HE.folder), HE.folder);
      await openFolder(page, HE);
    } else {
      server = await openByLink(page, HE);
    }
    try {
      const steps = [
        doublets(HE.by),
        layoutQuality('X_umap_2d', 'X_umap_3d'),
        purity('cell_type'),
        batchMixing(HE.by, 'cell_type'),
        propagation('cell_type', 'Macrophage'),
        agreement('cell_type', 'LVL2'),
        enrichment('sex', 'F', 'M', HE.by),
      ];
      const written = await walk(page, testInfo, HE, steps);
      const uns = steps.flatMap(step => step.uns);

      if (inPlace) {
        await saveIntoFolder(page, HE.folder, {
          inspect: async question => {
            const adds = question.locator('.save-anndata-group', { hasText: /^Adds \d+/ });
            await adds.locator('summary').click();
            for (const key of written.keys()) await expect(adds.getByRole('listitem').filter({ hasText: new RegExp(`^obs/${key}$`) })).toHaveCount(1);
          },
        });
        await expect(page.locator('.notification', { hasText: /Saved into he\.zarr: \d+ added/ })).toHaveCount(1, { timeout: 120_000 });
        expect(await page.evaluate(() => window.__folderAsked)).toEqual([{ mode: 'readwrite', inClick: true }]);
        const saved = testInfo.outputPath(HE.folder);
        await copyFolderOut(page, HE.folder, saved);
        await expectOwnFilesKept(path.join(DATASETS, HE.folder), saved);
        expectAnndataReads(testInfo, saved, written, uns, HE.cells);

        // A reload offers the folder back by its kept handle; it reopens with the walk's columns its own.
        await page.reload({ waitUntil: 'domcontentloaded' });
        await dismissWelcome(page);
        const reopen = page.locator('#notification-center .notification').filter({ hasText: `"${HE.folder}" was open in this tab before the page was reloaded.` });
        await expect(reopen).toHaveCount(1, { timeout: 60_000 });
        await reopen.getByRole('button', { name: `Reopen ${HE.folder}` }).click();
        await expect(page.locator('#dataset-name')).toHaveText(HE.name, { timeout: 120_000 });
        await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(HE.cells);
        await waitForHistory(page);
        await whenActionsDone(page);
        await waitForPageAtRest(page);
      } else {
        const copy = await savedAsCopyAndOpened(page, browserName, testInfo, 'he', HE.cells);
        expectAnndataReads(testInfo, copy, written, uns, HE.cells);
      }
      await expectReadAgain(page, HE.cells, written);
      await coloredAgain(page, written);
    } finally {
      if (server !== null) await server.close();
    }
  });
});

test.describe('PBMC 10k', () => {
  skipWithoutSample(test, 'pbmc10k');

  test('doublets of one capture as one sample: colored, read, saved as a copy, opened again and read by anndata', async ({ page, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const server = await openByLink(page, PBMC);
    try {
      const steps = [doublets(null)];
      const written = await walk(page, testInfo, PBMC, steps);
      const copy = await savedAsCopyAndOpened(page, browserName, testInfo, 'pbmc10k', PBMC.cells);
      expectAnndataReads(testInfo, copy, written, steps.flatMap(step => step.uns), PBMC.cells);
      await expectReadAgain(page, PBMC.cells, written);
      await coloredAgain(page, written);
    } finally {
      await server.close();
    }
  });
});

test.describe('Pancreas', () => {
  skipWithoutSample(test, 'pancreas');

  test('two layouts compared, purity, propagation and agreement with a Leiden of its graph: each colored and read by its coarse clusters, saved as a copy, opened again beside the columns its launch names', async ({ page, browserName }, testInfo) => {
    test.setTimeout(15 * 60_000);
    const opened = await openPancreas(page, 'compute-quality', PANCREAS.cells);
    try {
      // The reference of the agreement: a Leiden of Pancreas's graph, from the Clustering row as a person makes one.
      await runFromRow(page, testInfo, { family: 'clustering', method: 'leiden', type: 'compute.leiden', lands: 'obs/leiden', picture: 'leiden' });
      const steps = [
        layoutQuality('X_umap', 'X_umap_3d'),
        purity('clusters'),
        propagation('clusters', 'Delta'),
        agreement('clusters', 'leiden'),
      ];
      const written = await walk(page, testInfo, PANCREAS, steps);
      const copy = await savedAsCopyAndOpened(page, browserName, testInfo, 'pancreas', PANCREAS.cells);
      expectAnndataReads(testInfo, copy, written, steps.flatMap(step => step.uns), PANCREAS.cells);
      await expectReadAgain(page, PANCREAS.cells, written);
      await coloredAgain(page, written);
    } finally {
      await opened.close();
    }
  });
});
