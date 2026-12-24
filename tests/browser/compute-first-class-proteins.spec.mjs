/**
 * The first-class row of proteins normalized by dsb, on a MuData whose `prot`
 * stores a layer of such values with what made them: the layer Compute makes
 * beside it is listed, mapped, shown, taken back and brought again, read
 * again with the cells, carried by a session and written by Save AnnData and
 * by cellucid-python as the file's own is.
 *
 * Its droplets are a file a person opens, and its elements are the
 * modality's own: `prot:layers/dsb_2`. The file holds the layer; a session
 * holds what makes it (each cell's noise, each protein's background and
 * slope), of which every reader makes the same values.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { fixturesOf } from './helpers/compute-first-class.mjs';
import { act, anotherPage, fixturePath, headStep, openFixture, openPicked, openSession, rowsOf, settled, undoTo } from './helpers/compute-first-class-walks.mjs';
import { openRow } from './helpers/compute-workflow.mjs';
import { RECIPES, WITH_VALUES, shared } from './helpers/history-share.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';

const [FILE] = fixturesOf(import.meta.url);
const [ROW] = rowsOf(FILE);
const RAW = fileURLToPath(new URL('../fixtures/compute/droplets/proteins/outs/raw_feature_bc_matrix.h5', import.meta.url));
const CELLS = 160;
const PROTEIN = { source: 'var', key: 'prot:CD3_TotalSeqB' };

/** DSB run as a person runs it: the raw file opened from its form, then Run. The result's id. */
async function normalized(page) {
  const row = await openRow(page, 'prepare');
  await row.getByRole('combobox', { name: 'Method' }).selectOption('dsb');
  const option = row.locator('[data-option="droplets"]');
  await option.locator('.library-choice').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.popup-menu').getByText('Open raw droplets…').click();
  await (await chooser).setFiles(RAW);
  await expect(option.locator('.library-choice')).toHaveText('raw_feature_bc_matrix.h5');
  await row.getByRole('button', { name: /^Run/ }).click();
  await expect.poll(async () => (await act(page, 'compute.list')).results.length).toBe(1);
  await settled(page);
  return (await act(page, 'compute.list')).results[0].result;
}

/**
 * The layer `key` of the proteins mapped, and every value of it read, a cell after a cell, whole; the mapping is put
 * back.
 */
async function valuesOf(page, key) {
  const head = await headStep(page);
  try {
    const mapped = await act(page, 'mapping.set', { modality: ROW.modality, expression: `layer:${key}` });
    if (mapped.refused !== undefined) return { refused: mapped.refused };
    await settled(page);
    return { refused: null, values: await page.evaluate(async () => {
      const state = window._cellucidState;
      const width = state.varData.fields.filter(field => field.path !== undefined).length;
      const values = new Array(state.pointCount * width).fill(0);
      await window.computedSpec.adapter.readMatrixRowsOf(state.varData.fields[0].path, Array.from({ length: state.pointCount }, (_, cell) => cell), {
        onPart: part => {
          for (let row = 0; row < part.count; row++) {
            for (let at = part.pointers[row]; at < part.pointers[row + 1]; at++) values[(part.first + row) * width + part.genes[at]] = part.values[at];
          }
        },
      });
      return values;
    }) };
  } finally {
    await undoTo(page, head);
  }
}

/** What a reader answers of a layer of dsb's values: whether every protein has one in each cell, and some lie below the background. */
const about = ({ refused, values }) => ({ refused, every: values?.filter(value => Number.isFinite(value) && value !== 0).length ?? 0, below: values?.some(value => value < -0.5) ?? false });

/** The correlation of two lists of numbers. */
function correlation(a, b) {
  const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length;
  const [p, q] = [mean(a), mean(b)];
  const of = (x, y, m, n) => x.reduce((sum, value, at) => sum + (value - m) * (y[at] - n), 0);
  return of(a, b, p, q) / Math.sqrt(of(a, a, p, p) * of(b, b, q, q));
}

/** The values the view in focus is colored by (null until they are read), and what its legend says they are. */
const colored = page => page.evaluate(() => {
  const state = window._cellucidState;
  const field = state.getActiveField();
  const { values, dsb } = state.getLegendModel(field);
  return { key: field.key, values: field.values ? Array.from(field.values) : null, rule: values?.target?.rule ?? null, offered: dsb };
});

test('what Compute makes of the raw droplets does what the file\'s own layer of dsb does', async ({ page }) => {
  test.setTimeout(240_000);
  await openFixture(page, FILE);
  await act(page, 'color.by', { field: PROTEIN });
  await settled(page);
  const counts = await colored(page);
  expect({ rule: counts.rule, offered: counts.offered }, 'a stored layer of dsb is offered').toEqual({ rule: null, offered: true });

  await act(page, 'expression.transform.set', { proteins: 'dsb' });
  await settled(page);
  const own = await colored(page);
  expect(own.rule).toBe('dsb');
  await act(page, 'history.undo');
  await settled(page);

  const start = await headStep(page);
  const made = await normalized(page);
  const says = id => ROW.walks.find(walk => walk.id === id).says;
  const [listed] = (await act(page, 'compute.list')).results;
  expect({ result: listed.result, held: listed.keys.includes(`${ROW.modality}:layers/${ROW.computed.key}`) }, says('result')).toEqual({ result: made, held: true });

  const [stored, computed] = [await valuesOf(page, ROW.stored.key), await valuesOf(page, ROW.computed.key)];
  expect(about(computed), says('mapped-values')).toEqual(about(stored));
  expect(about(computed), says('mapped-values')).toEqual({ refused: null, every: computed.values.length, below: true });
  expect(correlation(computed.values, stored.values), 'both say the same of the cells').toBeGreaterThan(0.95);

  // The run colored the cells by its own field, each cell's noise.
  await act(page, 'color.by', { field: PROTEIN });
  await act(page, 'expression.transform.set', { proteins: 'dsb' });
  await settled(page);
  const shown = await colored(page);
  expect({ key: shown.key, rule: shown.rule }, says('shown-values')).toEqual({ key: PROTEIN.key, rule: 'dsb' });
  expect(shown.values, 'the newest layer is the one shown').not.toEqual(own.values);
  expect(correlation(shown.values, own.values)).toBeGreaterThan(0.95);

  // Taken back and brought again; then the cells read again, fewer and all.
  const end = await headStep(page);
  await undoTo(page, start);
  expect((await act(page, 'compute.list')).results).toEqual([]);
  expect(await colored(page), says('shown-values')).toEqual(counts);
  while (await headStep(page) !== end) {
    await act(page, 'history.redo');
    await settled(page);
  }
  expect(await colored(page), says('undo')).toEqual(shown);
  await act(page, 'cells.open', { mode: 'subsample', fraction: 0.5 });
  await settled(page);
  const half = await colored(page);
  expect({ key: half.key, rule: half.rule, cells: half.values.length }, says('reread')).toEqual({ key: PROTEIN.key, rule: 'dsb', cells: CELLS / 2 });
  await act(page, 'cells.open', { mode: 'all' });
  await settled(page);
  expect(await colored(page), says('reread')).toEqual(shown);
});

/** What mudata reads of the layers of the copy, and of the same once cellucid-python applied the session onto the picked file, which it writes (`applied`). */
const READ_BY_MUDATA = String.raw`
import json, sys
import mudata, zarr
import numpy as np
import cellucid
case = json.load(sys.stdin)
copy = mudata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
picked = cellucid.restore_original_order(mudata.read_h5mu(case["fixture"]))
report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
def held(data):
    value = data.mod["prot"].layers[case["key"]]
    return np.asarray(value)[data.mod["prot"].obs_names.get_indexer(picked.obs_names)]
ours, theirs = held(copy), held(picked)
stored = picked.mod["prot"].layers["dsb"]
picked.write_h5mu(case["applied"])
print(json.dumps({
    "kinds": [[type(each).__name__, str(each.dtype), list(each.shape)] for each in (ours, theirs, stored)],
    "apart": float(np.max(np.abs(ours - theirs) / np.spacing(np.abs(theirs).astype(np.float32)))),
    "rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"}),
}))
`;

test('a session brings the values back, with what made them and from the recipe alone, and Save AnnData and cellucid-python write the layer, which opens again', async ({ page, browser, browserName }, testInfo) => {
  test.setTimeout(300_000);
  const contexts = [];
  try {
    await openFixture(page, FILE);
    const result = await normalized(page);
    for (const [type, params] of [['color.by', { field: PROTEIN }], ['expression.transform.set', { proteins: 'dsb' }]]) expect((await act(page, type, params)).refused, type).toBeUndefined();
    await settled(page);
    const shown = await colored(page);
    expect(shown.values, 'the protein is read').not.toBeNull();
    // Read while this page is in front: a browser draws no frame of a window another one covers, and the walk waits for the page to be drawn.
    const read = await valuesOf(page, ROW.computed.key);
    for (const [how, params] of [['a session with its values', WITH_VALUES], ['a session of its recipe', RECIPES]]) {
      const bytes = await shared(page, params);
      const other = await anotherPage(browser, contexts);
      await openFixture(other, FILE);
      await openSession(other, bytes, [result], how);
      await expect.poll(() => colored(other), how).toEqual(shown);
    }

    const copy = testInfo.outputPath('proteins.zarr.zip');
    await writeFile(copy, await saveAnnDataCopy(page, browserName));
    const opensAgain = async (file, how) => {
      const other = await anotherPage(browser, contexts);
      await openPicked(other, file, CELLS);
      expect((await act(other, 'compute.list')).results, `${how}: nothing is computed`).toEqual([]);
      expect(about(await valuesOf(other, ROW.computed.key)), how).toEqual(about(read));
    };
    await opensAgain(copy, 'the copy opened again');

    if (PYTHON_SKIP !== false) {
      testInfo.annotations.push({ type: 'not run', description: `mudata's reading of the copy and cellucid-python's apply: ${PYTHON_SKIP}` });
      return;
    }
    const session = testInfo.outputPath('proteins.cellucid-session');
    await writeFile(session, await shared(page, WITH_VALUES));
    const applied = path.join(path.dirname(copy), 'applied.h5mu');
    const answered = python(READ_BY_MUDATA, { copy, session, applied, fixture: fixturePath(FILE), key: ROW.computed.key });
    const dense = ['ndarray', 'float32', [CELLS, read.values.length / CELLS]];
    expect(answered.kinds, 'dense, as dsb gives it and as the file stores its own').toEqual([dense, dense, dense]);
    expect(answered.rows, 'every computed element of the session is written').toEqual(['write']);
    expect(answered.apart, 'cellucid-python makes the values the copy holds, but for the last bit of a logarithm').toBeLessThanOrEqual(1);
    await opensAgain(applied, 'the MuData cellucid-python wrote, opened again');
  } finally {
    for (const context of contexts) await closeContextWithApplicationRetirement(context);
  }
});
