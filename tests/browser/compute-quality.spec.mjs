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
 *   one sex): Doublets by `sample_ID`; Ambient RNA by `sample_ID` in the
 *   clusters of `cell_type`; Layout quality of `X_umap_2d`
 *   against `X_umap`, the atlas's own map, with Split; Label purity of `cell_type`; Batch
 *   mixing over `sample_ID` with `cell_type`; Propagation of `cell_type`
 *   with its Macrophage cells read as unlabeled; Agreement of `cell_type`
 *   with `LVL2`; Enrichment of `sex` (F against M) by `sample_ID`,
 *   adjusted for `age`, a number. In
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
 * - **A Cell Ranger folder** (made for the tests, 240 cells whose ambient RNA
 *   is planted): Ambient RNA from the raw droplets in the folder, whose
 *   counts without it are read: a dot plot of the types' markers before and
 *   after, the whole page from the result's menu, and Undo; then from the
 *   clusters alone, and from a file the person opens; the session opened in
 *   another browser brings the file along. Its raw droplets opened alone,
 *   as one file and as the folder of three, ask which hold a cell, and
 *   Ambient RNA reads the empty ones they left.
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
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { act, headStep, look, undoTo } from './helpers/compute-rows.mjs';
import { choose, chooseCategories, openRow, runFromRow, saveSession, valuesByCell } from './helpers/compute-workflow.mjs';
import { DATASETS, SAMPLES, serveDatasets, skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { openStarted } from './helpers/dataset-loading.mjs';
import { clickLoadSession, whenSessionWhole } from './helpers/session-buttons.mjs';
import { expectStarted, publishSite, visitSite } from './helpers/start.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { lookAt } from './helpers/walk.mjs';
import { saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { expectOwnFilesKept, openFolder, saveIntoFolder } from './helpers/private-folder.mjs';
import { answerFolderPicker, copyFolderOut, removeFolder, writeFolder } from './helpers/private-folder-page.mjs';
import { whenNotified } from './helpers/what-pages-said.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';

const HE = Object.freeze({ id: 'he', name: 'Developing human lung (He)', cells: 71_650, folder: SAMPLES.he, by: 'sample_ID' });
const PBMC = Object.freeze({ id: 'pbmc10k', name: '10k PBMCs, healthy donor (10x Genomics)', cells: 11_769, by: null });
const PANCREAS = Object.freeze({ cells: 3696, by: 'clusters_coarse' });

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
  family: 'prepare', method: 'scrublet', type: 'compute.scrublet', lands: 'obs/doublet_score', picture: `doublets-${by ?? 'one-sample'}`,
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

/**
 * Ambient RNA by the sample field `by` in the clusters of `groups`: a share of each cell judged, its cluster its sample's
 * and its type's, and the genes of the ambient RNA of the sample drawn, as shares of the whole.
 */
const ambient = (by, groups) => ({
  family: 'quality', method: 'decontx', type: 'compute.decontx', lands: 'obs/decontX_contamination', picture: 'ambient-rna',
  params: { batch_key: by, groupby: groups },
  fill: async region => {
    await choose(region, 'Sample field', by);
    await choose(region, 'Clusters', groups);
  },
  obs: ['decontX_contamination', 'decontX_clusters', 'decontXcounts_total'],
  varm: ['decontX_ambient', 'decontX_ratio'], layers: ['decontXcounts'],
  uns: ['decontX'],
  fields: [by, groups],
  check: ({ values, fields, summary, cells, answer }) => {
    const contamination = numbersOf(values.get('decontX_contamination'));
    expect(contamination.every(value => value >= 0 && value <= 1), 'every contamination is a share').toBe(true);
    expect([contamination.length, summary.judged + summary.unjudged], 'every cell is judged or counted').toEqual([summary.judged, cells]);
    expect(contamination.filter(value => value > 0.1).length, 'the cells over 10% are the summary\'s').toBe(summary.high);
    const [sample, type] = [fields.get(by), fields.get(groups)];
    const differing = [...values.get('decontX_clusters')].filter(([cell, name]) => name !== null && name !== `${sample.get(cell)}-${type.get(cell)}`);
    expect(differing.slice(0, 5), 'a cell is judged by its sample\'s cluster').toEqual([]);
    const table = answer.tables.find(each => each.id === 'ambient-genes');
    const at = name => table.columns.indexOf(name);
    const shares = table.rows.map(row => row[at('share')]);
    expect(shares.every((share, place) => share > 0 && (place === 0 || share <= shares[place - 1])), 'the genes by their share, the largest first').toBe(true);
    expect(shares.reduce((sum, share) => sum + share, 0), 'the shares are of one whole').toBeLessThan(1 + 1e-5);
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

/**
 * Enrichment of `condition`'s `test` against `reference` by the sample field `samples`, adjusted for `number`, a number
 * of the samples, which the form offers beside their categories, and neither the samples nor what is compared: a cell
 * significant has a change.
 */
const enrichment = (condition, reference, test, samples, number) => ({
  family: 'conditions', method: null, type: 'compute.condition-enrichment', lands: `obs/${condition}_enrichment_logfc`, picture: 'enrichment',
  params: { condition: { field: condition, reference, test }, sample_key: samples, covariates: [number] },
  fill: async region => {
    await choose(region, 'Condition', condition);
    await choose(region, 'Reference', reference);
    await choose(region, 'Test', test);
    await choose(region, 'Sample field', samples);
    await region.getByRole('button', { name: 'More options' }).click();
    const adjust = region.getByRole('combobox', { name: 'Adjust for', exact: true });
    await expect(adjust.locator('optgroup[label="Numbers"] option').filter({ hasText: number })).toHaveCount(1);
    for (const taken of [condition, samples]) await expect(adjust.locator('option').filter({ hasText: new RegExp(`^${taken}$`) })).toHaveCount(0);
    await adjust.selectOption(number);
  },
  // The scale's two ends say which condition's cells are more there.
  ends: [`more ${reference}`, `more ${test}`],
  obs: [`${condition}_enrichment_logfc`, `${condition}_enrichment_significant`],
  uns: [`${condition}_enrichment`, `${condition}_enrichment_index`],
  fields: [samples],
  check: ({ values, fields, summary }) => {
    const logfc = values.get(`${condition}_enrichment_logfc`);
    const significant = values.get(`${condition}_enrichment_significant`);
    const called = [...significant.keys()].filter(cell => isSet(significant.get(cell)));
    expect(called.length, 'the cells significant are the summary\'s').toBe(summary.cells_significant);
    expect(called.filter(cell => !isValue(logfc.get(cell))).slice(0, 5), 'a cell significant has a change').toEqual([]);
    expect([summary.adjusted_for, summary.fields_left_out, summary.samples_without_value], 'every sample has the number, and it is in the model').toEqual([[number], [], 0]);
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
      if (step.ends !== undefined) await expect(page.locator('.colorbar-ends:visible span')).toHaveText(step.ends);
      const answer = await act(page, 'compute.result', { result: step.lands, ...(dataset.by === null ? {} : { by: dataset.by }) });
      expect(answer.refused, `compute.result of ${step.lands}`).toBeUndefined();
      expect(answer.state).toBe('ready');
      expect(answer.elements.map(element => `${element.slot}/${element.key}`).sort(), 'what it wrote, by scanpy\'s keys').toEqual([
        ...step.obs.map(key => `obs/${key}`), ...(step.varm ?? []).map(key => `varm/${key}`), ...(step.layers ?? []).map(key => `layers/${key}`), ...step.uns.map(key => `uns/${key}`),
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
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(name, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(cells);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await openCollapsedPanels(page);
  return { close: () => stopServing(server) };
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

  test('doublets and ambient RNA by sample, two layouts compared, purity, batch mixing, propagation, agreement and enrichment: each colored and read by sample, saved, opened again and read by anndata', async ({ page, browserName }, testInfo) => {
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
        ambient(HE.by, 'cell_type'),
        layoutQuality('X_umap_2d', 'X_umap'),
        purity('cell_type'),
        batchMixing(HE.by, 'cell_type'),
        propagation('cell_type', 'Macrophage'),
        agreement('cell_type', 'LVL2'),
        enrichment('sex', 'F', 'M', HE.by, 'age'),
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
        await whenNotified(page, /Saved into he\.zarr: \d+ added/);
        expect(await page.evaluate(() => window.__folderAsked)).toEqual([{ mode: 'readwrite', inClick: true }]);
        const saved = testInfo.outputPath(HE.folder);
        await copyFolderOut(page, HE.folder, saved);
        await expectOwnFilesKept(path.join(DATASETS, HE.folder), saved);
        expectAnndataReads(testInfo, saved, written, uns, HE.cells);

        // Coming back, the folder opens by itself by its kept handle, which the browser still lets the page read, with the
        // walk's columns its own.
        await publishSite(page);
        await visitSite(page);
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

test.describe('A Cell Ranger folder', () => {
  const DROPLETS = fileURLToPath(new URL('../fixtures/compute/droplets/', import.meta.url));
  const TRUTH = JSON.parse(readFileSync(`${DROPLETS}truth.json`, 'utf8'));
  const CELLS = TRUTH.share.length;
  const said = count => count.toLocaleString('en-US');
  const told = async page => (await act(page, 'compute.result', { result: 'obs/decontX_contamination' })).summary;

  /** The folder opened as a person opens it, and the page at rest. */
  const openOuts = async page => {
    await openSessionSectionsOnLoad(page);
    await openStarted(page);
    await chooseFiles(page.locator('#user-data-folder-input'), `${DROPLETS}outs`);
    await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 60_000 }).toBe(CELLS);
    await waitForHistory(page);
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    await openCollapsedPanels(page);
  };

  test('the raw file opened by itself asks which of its droplets hold a cell, opens those alone, and ambient RNA is told from the empty ones it left', async ({ page, browserName }, testInfo) => {
    test.setTimeout(5 * 60_000);
    await openSessionSectionsOnLoad(page);
    await openStarted(page);
    await chooseFiles(page.locator('#user-data-file-input'), `${DROPLETS}outs/raw_feature_bc_matrix.h5`);
    const panel = page.locator('.opening-panel');
    const amount = panel.getByRole('spinbutton', { name: 'With at least this many molecules' });
    await expect(amount).toBeFocused({ timeout: 60_000 });
    await expect(amount).toHaveValue('500');
    const [outs] = TRUTH.outs;
    await expect(panel.getByRole('button', { name: `Open ${said(CELLS)} droplets` })).toBeVisible();
    await expect(panel.getByRole('button', { name: /^Open all / })).toBeVisible();
    await lookAt(page, testInfo, 'raw-file-question', { subject: '.opening-panel', box: '.opening-panel', oneRow: '.opening-amount', widths: 'as-is' });

    // The button counts as a person types; a number no droplet reaches opens nothing.
    await amount.fill('99999999');
    await expect(panel.getByRole('button', { name: 'Open 0 droplets' })).toBeDisabled();
    await amount.fill('500');
    await amount.press('Enter');
    await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 60_000 }).toBe(CELLS);
    await expect(panel).toBeHidden();
    await waitForHistory(page);
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    await openCollapsedPanels(page);
    await expect(page.locator('#dataset-cells')).toHaveText(said(CELLS));
    const droplets = page.locator('#dataset-details-list').getByText('Droplets', { exact: true });
    await page.locator('#dataset-details .disclosure-header').click();
    await expect(droplets).toBeVisible();
    await expect(droplets.locator('xpath=following-sibling::*[1]')).toHaveText(new RegExp(`^${said(CELLS)} of [\\d,]+: those with at least 500 molecules$`));
    await lookAt(page, testInfo, 'raw-file-dataset', { subject: '#dataset-details' });

    // Its cells have no clusters yet: a person makes them, and Ambient RNA reads the empty droplets of the file.
    expect((await act(page, 'compute.leiden', {})).refused).toBeUndefined();
    await whenActionsDone(page);
    // Once a sample field is chosen the row asks for none, however long its time takes to work out: the droplets of a
    // raw file are read for it first.
    const row = await openRow(page, 'quality');
    await choose(row, 'Method', 'decontx');
    await expect(row.locator('.compute-status')).toHaveAttribute('data-needs', 'batch_key');
    // A price asks the dataset whether the run is computed already, and waits for the answer here.
    await page.evaluate(async () => {
      const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
      const manager = getDataSourceManager();
      const adapter = manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
      const read = adapter.computedRecord.bind(adapter);
      const answers = new Promise(resolve => { window.letPriceRun = resolve; });
      window.priceWaits = new Promise(resolve => {
        adapter.computedRecord = async (...asked) => {
          resolve();
          await answers;
          return read(...asked);
        };
      });
    });
    await choose(row, 'Sample field', { label: 'One sample' });
    await page.evaluate(() => window.priceWaits);
    await expect(row.locator('.compute-status')).toHaveText('Estimating its time…');
    await expect(row.locator('.compute-run')).toBeEnabled();
    await page.evaluate(() => window.letPriceRun());
    await runFromRow(page, testInfo, {
      family: 'quality', method: 'decontx', type: 'compute.decontx', lands: 'obs/decontX_contamination', picture: 'ambient-rna-raw-file',
      params: { batch_key: false, groupby: 'leiden' },
      fill: async region => {
        await choose(region, 'Sample field', { label: 'One sample' });
        await choose(region, 'Clusters', 'leiden');
        const option = region.locator('[data-option="droplets"]');
        await expect(option.locator('.library-choice')).toHaveText('From the raw file');
        await expect(option.locator('.status-line')).toHaveText(`${said(outs.droplets)} empty droplets`);
      },
    });
    expect((await told(page)).empty_droplets).toBe(outs.droplets);

    // A saved copy is a dataset of those droplets: nothing is asked of it.
    const written = new Map(Object.entries(await valuesByCell(page, CELLS, ['decontX_contamination', 'leiden'])));
    await savedAsCopyAndOpened(page, browserName, testInfo, 'raw', CELLS);
    await expectReadAgain(page, CELLS, written);
  });

  test('raw droplets of three text files ask the same question, opened as their folder; ambient RNA reads them there, and three files a person chooses', async ({ page }, testInfo) => {
    test.setTimeout(5 * 60_000);
    const raw = `${DROPLETS}outs/raw_feature_bc_matrix`;
    const [outs] = TRUTH.outs;
    await openSessionSectionsOnLoad(page);
    await openStarted(page);
    await chooseFiles(page.locator('#user-data-folder-input'), raw);
    const panel = page.locator('.opening-panel');
    await expect(panel.getByRole('spinbutton', { name: 'With at least this many molecules' })).toBeFocused({ timeout: 60_000 });
    await lookAt(page, testInfo, 'raw-text-question', { subject: '.opening-panel', box: '.opening-panel', oneRow: '.opening-amount', widths: 'as-is' });
    // The question goes with its answer, however long what it opens takes to read.
    expect(await panel.getByRole('button', { name: `Open ${said(CELLS)} droplets` }).evaluate(button => {
      button.click();
      return document.querySelector('.opening-overlay').hidden;
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 60_000 }).toBe(CELLS);
    await waitForHistory(page);
    await whenActionsDone(page);
    await openCollapsedPanels(page);
    expect((await act(page, 'compute.leiden', {})).refused).toBeUndefined();
    await whenActionsDone(page);
    const run = (picture, droplets) => runFromRow(page, testInfo, {
      family: 'quality', method: 'decontx', type: 'compute.decontx', lands: 'obs/decontX_contamination', picture,
      params: { batch_key: false, groupby: 'leiden' },
      fill: async region => {
        await choose(region, 'Sample field', { label: 'One sample' });
        await choose(region, 'Clusters', 'leiden');
        await droplets(region.locator('[data-option="droplets"]'));
      },
    });
    await run('ambient-rna-raw-text', async option => {
      await expect(option.locator('.library-choice')).toHaveText('From the raw file');
      await expect(option.locator('.status-line')).toHaveText(`${said(outs.droplets)} empty droplets`);
    });
    const opened = await told(page);
    expect(opened.empty_droplets).toBe(outs.droplets);
    await run('ambient-rna-own-text', async option => {
      await option.locator('.library-choice').click();
      const chooser = page.waitForEvent('filechooser');
      await page.locator('.popup-menu').getByText('Open raw droplets…').click();
      await (await chooser).setFiles(['matrix.mtx.gz', 'barcodes.tsv.gz', 'features.tsv.gz'].map(name => `${raw}/${name}`));
      await expect(option.locator('.status-line')).toHaveText(`${said(outs.droplets)} empty droplets`);
    });
    expect(await told(page), 'the same droplets, the same answer').toEqual(opened);
  });

  test('ambient RNA is told from the raw droplets of the folder opened, from the clusters alone where None is chosen, and from a person\'s own file, which the session brings to another browser', async ({ page, browser }, testInfo) => {
    test.setTimeout(5 * 60_000);
    await openOuts(page);
    const run = async (picture, params, droplets) => {
      await runFromRow(page, testInfo, {
        family: 'quality', method: 'decontx', type: 'compute.decontx', lands: 'obs/decontX_contamination', picture,
        params: { batch_key: false, groupby: 'gene_expression_graphclust', ...params },
        fill: async region => {
          await choose(region, 'Sample field', { label: 'One sample' });
          await choose(region, 'Clusters', 'gene_expression_graphclust');
          await droplets(region.locator('[data-option="droplets"]'));
        },
      });
      const { decontX_contamination: column } = await valuesByCell(page, CELLS, ['decontX_contamination']);
      return TRUTH.share.reduce((sum, share, cell) => sum + Math.abs(column.get(cell) - share), 0) / CELLS;
    };
    const [outs] = TRUTH.outs;

    const withDroplets = await run('ambient-rna-folder', {}, async option => {
      await expect(option.locator('.library-choice')).toHaveText('From the raw file');
      await expect(option.locator('.status-line')).toHaveText(`${said(outs.droplets)} empty droplets`);
    });
    expect((await told(page)).empty_droplets).toBe(outs.droplets);
    expect(withDroplets, 'each cell\'s share is near the one planted').toBeLessThan(0.02);

    // The types' markers with the soup and without it, in one dot plot whose own matrix is chosen; nothing else changes.
    const head = await headStep(page);
    const markers = [{ name: 'Monocytes', genes: ['LYZ', 'CD14', 'S100A8'] }, { name: 'T cells', genes: ['CD3E', 'CD3D', 'IL7R'] }];
    expect((await act(page, 'analysis.dotplot.set', { options: { groupBy: 'gene_expression_graphclust', geneSets: markers } })).refused).toBeUndefined();
    const plot = await openRow(page, 'dotplot');
    const drawn = async picture => {
      expect((await act(page, 'analysis.run', { analysis: 'dotplot' })).refused).toBeUndefined();
      await whenActionsDone(page);
      await look(page, testInfo, picture, 'dotplot', { at: '.analysis-preview-container' });
      return page.evaluate(() => {
        const { data, summary } = window._comparisonModule.getUI('dotplot')._lastResult;
        const groups = data.groups.length;
        // Each marker's means over the clusters, largest first: its own type's, then what the others show of it.
        const means = data.genes.map((_, gene) => Array.from({ length: groups }, (_, group) => summary.sum[gene * groups + group] / summary.measured[gene * groups + group]).sort((a, b) => b - a));
        return { matrix: summary.blocks[0].matrixLabel, own: means.map(([most]) => most), others: means.map(([, next]) => next), size: [...data.fraction] };
      });
    };
    const before = await drawn('ambient-rna-markers-before');
    expect(before.matrix).toBe('Mapped (X · counts)');
    await plot.locator('.analysis-more-options > .disclosure-header').click();
    await plot.locator('.analysis-options-group > .disclosure-header-row > .disclosure-header', { hasText: 'Values' }).click();
    await plot.getByRole('combobox', { name: 'Expression matrix', exact: true }).selectOption({ label: 'decontXcounts · corrected' });
    const after = await drawn('ambient-rna-markers-after');
    expect(after.matrix).toBe('decontXcounts · corrected');
    after.others.forEach((mean, gene) => expect(mean, 'the other types show less of a marker').toBeLessThan(before.others[gene] / 2));
    after.own.forEach((mean, gene) => expect(Math.abs(mean - before.own[gene]), 'its own type shows as much').toBeLessThan(0.1 * before.own[gene]));
    expect(after.size, 'a corrected count is never 0: the dots keep their size').toEqual(before.size);
    await expect(plot.locator('.analysis-result-line')).toHaveText('6 genes · 4 groups');

    // Made again another way they are other counts under the same name: what was drawn of the earlier ones says so.
    const plotted = await headStep(page);
    const again = () => act(page, 'compute.decontx', { matrix: 'X', batch_key: false, groupby: 'gene_expression_graphclust', droplets: false, max_iter: 3 });
    expect((await again()).refused).toBeUndefined();
    await expect(plot.locator('.analysis-result-line')).toHaveAttribute('data-stale', 'true');
    await look(page, testInfo, 'ambient-rna-made-again', 'dotplot', { at: '.analysis-result-line' });
    await undoTo(page, plotted);
    await expect(plot.locator('.analysis-result-line')).toHaveAttribute('data-stale', 'false');

    // The whole page on them, from the result's menu; Undo goes back to the counts as they were measured.
    const computed = await openRow(page, 'computed');
    const result = computed.locator('.compute-result', { hasText: 'obs/decontX_contamination' });
    await result.locator('.compute-result-header').click();
    await result.getByRole('button', { name: 'Use obs/decontX_contamination' }).click();
    await look(page, testInfo, 'ambient-rna-result-menu', 'computed', { with: '.popup-menu' });
    await page.getByRole('menuitem', { name: 'Use as expression matrix decontXcounts' }).click();
    await expect.poll(() => page.evaluate(() => window._cellucidState.getDataMapping().expression)).toBe('layer:decontXcounts');
    await whenActionsDone(page);
    expect((await act(page, 'color.by', { field: { source: 'var', key: 'LYZ' } })).refused).toBeUndefined();
    expect((await act(page, 'expression.transform.set', { normalize: true, log1p: true })).refused).toBeUndefined();
    await whenActionsDone(page);
    // The gene shown, and how far each cell's value is from its corrected count of the 10,000 its corrected counts are scaled to.
    const shown = async () => {
      const total = await valuesByCell(page, CELLS, ['decontXcounts_total']);
      const [values, counts] = await page.evaluate(async () => {
        const state = window._cellucidState;
        const matrix = await state.openExpressionMatrix('layer:decontXcounts');
        const read = await matrix.loader(matrix.fields.find(field => field.key === 'LYZ'));
        // By cell, in the file's order.
        const cells = state.cellIdentity.toOriginal(Uint32Array.from({ length: state.pointCount }, (_, position) => position));
        const byCell = values => { const sorted = new Array(cells.length); cells.forEach((cell, position) => { sorted[cell] = values[position]; }); return sorted; };
        return [byCell(state.varData.fields.find(field => field.key === 'LYZ').values), byCell(read.values ?? read)];
      });
      return { values, off: Math.max(...values.map((value, cell) => Math.abs(value - Math.log1p(counts[cell] * 10_000 / total.decontXcounts_total.get(cell))))) };
    };
    const mapped = await shown();
    expect(mapped.off).toBeLessThan(1e-4);
    // Made again, the gene shown is read again.
    expect((await again()).refused).toBeUndefined();
    await whenActionsDone(page);
    await expect.poll(async () => (await shown()).values.some((value, cell) => value !== mapped.values[cell])).toBe(true);
    expect((await shown()).off, 'by the totals of the counts there now').toBeLessThan(1e-4);
    await undoTo(page, head);
    expect(await page.evaluate(() => window._cellucidState.getDataMapping().expression)).toBe('X');

    const alone = await run('ambient-rna-no-droplets', { droplets: false }, async option => {
      await option.locator('.library-choice').click();
      await page.locator('.popup-menu').getByText('None', { exact: true }).click();
      await expect(option.locator('.library-choice')).toHaveText('None');
    });
    expect((await told(page)).empty_droplets).toBeUndefined();
    expect(alone, 'the clusters alone tell it less well').toBeGreaterThan(withDroplets);

    // A file of two captures, of which the first is of these cells.
    const [first, second] = TRUTH['two-captures'];
    await run('ambient-rna-own-file', {}, async option => {
      await option.locator('.library-choice').click();
      const chooser = page.waitForEvent('filechooser');
      await page.locator('.popup-menu').getByText('Open raw droplets…').click();
      await (await chooser).setFiles(`${DROPLETS}two-captures.h5ad`);
      await expect(option.locator('.library-choice')).toHaveText('two-captures.h5ad');
      await expect(option.locator('.status-line')).toHaveText('2 captures · 2K empty droplets');
    });
    expect((await told(page)).empty_droplets).toBe(first.droplets);

    const { path: session } = await saveSession(page, testInfo, 'ambient.cellucid-session', { intermediates: false });
    const context = await browser.newContext();
    try {
      const other = await context.newPage();
      await openOuts(other);
      const chooser = other.waitForEvent('filechooser');
      await clickLoadSession(other);
      await (await chooser).setFiles(session);
      // The result is there before the file it was computed with is among the row's choices: read once the session is whole.
      await whenSessionWhole(other);
      await whenActionsDone(other);
      expect((await act(other, 'compute.result', { result: 'obs/decontX_contamination' })).summary?.empty_droplets ?? null).toBe(first.droplets);
      const row = await openRow(other, 'quality');
      await choose(row, 'Method', 'decontx');
      const option = row.locator('[data-option="droplets"]');
      await option.locator('.library-choice').click();
      await expect(other.locator('.popup-menu').getByText('two-captures.h5ad')).toBeVisible();
    } finally {
      await closeContextWithApplicationRetirement(context);
    }
  });
});
