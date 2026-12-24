/**
 * The cells open are part of the history (the `cells` state domain,
 * `app/state/domains/cells.js`): Cells to open is a step; undo reads the
 * dataset again on the cells shown before, redo on the share again, exactly
 * the same cells (a subsample's specification reproduces them, `strict`).
 * The same dataset read again is not another dataset: its history keeps its
 * history and every step (`app/history/dataset-history.js`, `main.js`
 * `keepHistory`), and what the person set up comes back with the cells, a
 * copy of a column by the file's name of it.
 */
import { expect, test } from './helpers/test.mjs';
import { act, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { openReadingSection } from './helpers/panels.mjs';
import { continueWhereLeftOff, dismissWelcome } from './helpers/welcome.mjs';
import { hiddenOf, historyFacts, takeSteps, waitForHistory, whenHistoryKept } from './helpers/state-history.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-open-cells-ci`;
const CELL_TYPE = Object.freeze({ source: 'obs', key: 'cell_type' });

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/** The cells open now: how many, and their original positions (null: every cell). */
function openCells(page) {
  return page.evaluate(() => {
    const identity = window._cellucidState.cellIdentity;
    return {
      count: window._cellucidState.pointCount,
      kept: identity.isSubset ? Array.from(identity.toOriginal(Uint32Array.from({ length: identity.n }, (_, i) => i))).sort((a, b) => a - b) : null,
    };
  });
}

/** The `cells` domain's value now. */
function cellsValue(page) {
  return page.evaluate(async () => {
    const { getStateDomains } = await import('/assets/js/app/actions/index.js');
    return getStateDomains().owner('cells').capture();
  });
}

test('Cells to open is a step: undo reads the cells shown before again, redo the share, on one history', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = observeProductErrors(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  const history = (await historyFacts(page)).history;

  // Set up before the share: colored by score, gamma hidden, a cell type named and listed first. (The dataset opens colored by
  // cell_type, its first coloring: score is a step.)
  await takeSteps(page, [
    ['color.by', { field: { source: 'obs', key: 'score' } }],
    ['filter.category.visibility', { field: CELL_TYPE, categories: ['gamma'], visible: false }],
    ['category.rename', { field: CELL_TYPE, category: 'beta', name: 'B cells' }],
    ['category.order', { field: CELL_TYPE, order: ['B cells', 'alpha', 'gamma'] }],
  ]);
  const cellTypes = () => page.evaluate(() => {
    const { categories, _categoryOrder: order } = window._cellucidState.obsData.fields.find(field => field.key === 'cell_type');
    return order.map(index => categories[index]);
  });
  const named = ['B cells', 'alpha', 'gamma'];
  expect(await cellTypes()).toEqual(named);
  expect(await cellsValue(page)).toEqual({ open: null, genes: null });
  const every = await openCells(page);
  expect(every).toEqual({ count: 120, kept: null });

  // A share of the cells: one step, on the same history.
  const historyBefore = await page.evaluate(() => {
    window.__historyBeforeReread = window._cellucidHistories.current();
    return window.__historyBeforeReread.active.id;
  });
  const [opened] = await takeSteps(page, [['cells.open', { mode: 'subsample', count: 60, method: 'uniform', seed: 1 }]]);
  expect(opened).not.toBeNull();
  const share = await openCells(page);
  expect(share.count).toBe(60);
  expect(share.kept).toHaveLength(60);
  expect(await page.evaluate(() => window._cellucidHistories.current() === window.__historyBeforeReread)).toBe(true);
  const facts = await historyFacts(page);
  expect(facts.history).toBe(history);
  expect(await page.evaluate(() => window._cellucidHistories.current().active.id)).toBe(historyBefore);
  expect(facts.labels[facts.head]).toBe('Opened 60 cells');
  expect(Object.values(facts.labels)).toEqual(['Opened', 'Color: score', 'Hid gamma', 'Renamed: B cells', 'Ordered cell_type', 'Opened 60 cells']);
  expect(await cellsValue(page)).toEqual({ open: { method: 'uniform', k: 60, seed: 1 }, genes: null });
  // What was set up came with the cells.
  expect(await hiddenOf(page, 'cell_type')).toEqual(['gamma']);
  expect(await cellTypes()).toEqual(named);
  expect(await page.evaluate(() => window._cellucidState.getActiveField()?.key)).toBe('score');

  // Undo: every cell is read again, and the history is the same one.
  await page.locator('#history-undo-btn').click();
  await expect.poll(async () => (await openCells(page)).count, { timeout: 60_000 }).toBe(120);
  await expect.poll(async () => (await historyFacts(page)).head).not.toBe(opened);
  expect(await openCells(page)).toEqual(every);
  expect(await cellsValue(page)).toEqual({ open: null, genes: null });
  expect(await page.evaluate(() => window._cellucidHistories.current() === window.__historyBeforeReread)).toBe(true);
  expect((await historyFacts(page)).steps).toBe(6);
  expect(await hiddenOf(page, 'cell_type')).toEqual(['gamma']);
  expect(await cellTypes()).toEqual(named);

  // Redo: exactly the same cells again.
  await page.locator('#history-redo-btn').click();
  await expect.poll(async () => (await openCells(page)).count, { timeout: 60_000 }).toBe(60);
  await expect.poll(async () => (await historyFacts(page)).head).toBe(opened);
  expect(await openCells(page)).toEqual(share);
  expect(await hiddenOf(page, 'cell_type')).toEqual(['gamma']);
  expect(await cellTypes()).toEqual(named);

  // The opening: every cell, nothing set up; then back to the share in one jump.
  await page.evaluate(() => window._cellucidHistories.current().jump(window._cellucidHistories.current().active.rootId));
  expect(await openCells(page)).toEqual(every);
  expect(await hiddenOf(page, 'cell_type')).toEqual([]);
  expect(await page.evaluate(() => window._cellucidState.getActiveField()?.key)).toBe('cell_type');
  await page.evaluate(id => window._cellucidHistories.current().jump(id), opened);
  expect(await openCells(page)).toEqual(share);
  expect(await hiddenOf(page, 'cell_type')).toEqual(['gamma']);
  expect(await page.evaluate(() => window._cellucidHistories.current() === window.__historyBeforeReread)).toBe(true);
  expect(errors).toEqual([]);
});

test('what a person said of computed clusters and the cells they highlighted by a category stay through a share, every cell again, and a saved state of the share', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = observeProductErrors(page);
  await openRows(page, 'history-open-cells-made');
  const done = async (type, params) => {
    const answer = await act(page, type, params);
    expect(answer.refused ?? null, `${type} runs`).toBeNull();
    await whenActionsDone(page);
    await idle(page);
  };
  await done('compute.leiden', { resolution: 2, show: false });
  const key = await page.evaluate(() => window._cellucidState.obsData.fields.find(field => /leiden/.test(field.key)).key);
  const CLUSTERS = { source: 'obs', key };
  await done('category.rename', { field: CLUSTERS, category: '0', name: 'Activated' });
  await done('color.category', { field: CLUSTERS, category: 'Activated', color: '#12ab34' });
  await done('highlight.category', { field: CELL_TYPE, categories: ['T cells'] });
  await done('highlight.category', { field: CLUSTERS, categories: ['Activated'] });
  await done('color.by', { field: CLUSTERS });

  /** What is shown of both: the clusters' first category, its color, and each group with whether it holds every open cell of its category. */
  const said = () => page.evaluate(async name => {
    const state = window._cellucidState;
    const { getStateDomains } = await import('/assets/js/app/actions/index.js');
    const fields = await Promise.all([name, 'cell_type'].map(async of => {
      const at = state.obsData.fields.findIndex(field => field.key === of);
      await state.ensureFieldLoaded(at);
      return state.obsData.fields[at];
    }));
    return {
      cells: state.pointCount,
      first: fields[0].categories[0],
      colored: JSON.stringify(getStateDomains().owner('colors').capture()).includes('"category":"Activated","color":"#12ab34"'),
      groups: state.getHighlightPages().flatMap(each => each.highlightedGroups).map(group => {
        const field = fields.find(each => each.key === group.fieldKey);
        const of = field?.categories.indexOf(group.categoryName);
        return { type: group.type, label: group.label, whole: field !== undefined && group.cellIndices.length === field.codes.reduce((sum, code) => sum + (code === of), 0) };
      }),
    };
  }, key);
  const every = await said();
  expect(every).toEqual({
    cells: 300, first: 'Activated', colored: true,
    groups: [{ type: 'category', label: 'cell_type: T cells', whole: true }, { type: 'category', label: `${key}: Activated`, whole: true }],
  });

  await done('cells.open', { mode: 'subsample', count: 150, method: 'uniform', seed: 1 });
  expect(await said()).toEqual({ ...every, cells: 150 });
  const saved = await page.evaluate(async () => (await window._cellucidHistories.savedStates.saveAs('the share')).id);
  await done('cells.open', { mode: 'all' });
  expect(await said()).toEqual(every);

  // The saved state opens the cells it was saved on: other ones than are shown.
  expect(await page.evaluate(async id => (await window._cellucidHistories.savedStates.open(id)).opened, saved)).toBe(true);
  await whenActionsDone(page);
  await idle(page);
  expect(await said()).toEqual({ ...every, cells: 150 });
  await expect(page.locator('.notification', { hasText: 'left out' })).toHaveCount(0);
  await done('cells.open', { mode: 'all' });
  expect(await said()).toEqual(every);
  expect(errors).toEqual([]);
});

/** What a person made that names a highlight page, as the state holds it: the pages, and the groups each Differential expression compares, with whether it holds a result. */
function pagesAndWhatNamesThem(page) {
  return page.evaluate(async () => {
    const { getStateDomains } = await import('/assets/js/app/actions/index.js');
    const [highlights, analysis, colored] = await Promise.all(['highlights', 'analysis', 'active-field'].map(id => getStateDomains().owner(id).capture()));
    const nameOf = new Map(highlights.pages.map(each => [each.id, each.name]));
    const compared = held => (held === undefined ? null : { pages: [held.settings.options.pageA, held.settings.options.pageB].map(id => nameOf.get(id) ?? id), result: held.result != null });
    return {
      pages: highlights.pages.map(({ id, name, color, groups }) => ({ id, name, color, groups: groups.map(group => group.label) })),
      shown: nameOf.get(highlights.active),
      panel: compared(analysis.docked?.modes?.differential),
      window: compared(analysis.windows?.[0]),
      colored: colored.views[0],
    };
  });
}

test('a highlight page is the same page through a share, and through a second share asked for while the first is still coming back: what compares it compares it still', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = observeProductErrors(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await waitForHistory(page);
  const gene = await page.evaluate(() => window._cellucidState.varData.fields[0].key);
  await takeSteps(page, [
    ['highlight.page.create', { name: 'Alpha', color: '#aa00bb' }],
    ['highlight.category', { field: CELL_TYPE, categories: ['alpha'], page: 'Alpha' }],
    ['highlight.page.create', { name: 'Beta', color: '#00bbaa' }],
    ['highlight.category', { field: CELL_TYPE, categories: ['beta'], page: 'Beta' }],
    // The pages no longer count from one.
    ['highlight.page.delete', { pages: ['Page 1'] }],
    ['analysis.differential.set', { options: { compare: 'pages', pageA: 'Alpha', pageB: 'Beta' }, show: true }],
    ['analysis.run', { analysis: 'differential' }],
    ['analysis.open', { analysis: 'differential', window: true }],
    ['analysis.differential.set', { options: { compare: 'pages', pageA: 'Beta', pageB: 'Alpha' }, in: 1 }],
    ['color.by', { field: { source: 'var', key: gene } }],
  ]);
  const made = await pagesAndWhatNamesThem(page);
  expect(made).toMatchObject({
    pages: [{ name: 'Alpha', color: '#aa00bb', groups: ['cell_type: alpha'] }, { name: 'Beta', color: '#00bbaa', groups: ['cell_type: beta'] }],
    panel: { pages: ['Alpha', 'Beta'], result: true }, window: { pages: ['Beta', 'Alpha'] }, colored: { source: 'var', key: gene },
  });

  await takeSteps(page, [['cells.open', { mode: 'subsample', count: 60, method: 'uniform', seed: 1 }]]);
  expect((await openCells(page)).count).toBe(60);
  expect(await pagesAndWhatNamesThem(page)).toEqual(made);
  await takeSteps(page, [['cells.open', { mode: 'all' }]]);
  expect(await pagesAndWhatNamesThem(page)).toEqual(made);

  // The gene the view is colored by takes as long to read for the new cells as on a large atlas; another share is applied meanwhile.
  const [first, second] = await page.evaluate(async () => {
    const state = window._cellucidState;
    const actions = window._cellucidActions;
    const read = state.ensureVarFieldLoaded;
    let end;
    const slow = new Promise(resolve => { end = resolve; });
    let reading;
    const asked = new Promise(resolve => { reading = resolve; });
    state.ensureVarFieldLoaded = async (...of) => {
      reading();
      await slow;
      return read.apply(state, of);
    };
    const settled = dispatched => dispatched.then(() => 'done', error => error.code ?? error.message);
    const one = settled(actions.dispatch('cells.open', { mode: 'subsample', count: 80, method: 'uniform', seed: 2 }));
    await asked;
    const two = settled(actions.dispatch('cells.open', { mode: 'subsample', count: 60, method: 'uniform', seed: 3 }));
    const ended = await one;
    end();
    state.ensureVarFieldLoaded = read;
    return [ended, await two];
  });
  expect(second).toBe('done');
  await whenActionsDone(page);
  expect((await openCells(page)).count).toBe(60);
  expect(await pagesAndWhatNamesThem(page), `the first ended: ${first}`).toEqual(made);
  expect(errors).toEqual([]);
});

test('a renamed column, the copy of its renamed copy and a pushed column of its former name each keep their numbers through a share and a reload', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = observeProductErrors(page);
  await page.goto(DATASET_URL.replace('open-cells-ci', 'open-cells-copies'), { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  const obs = key => ({ source: 'obs', key });
  /** Each field's number of each open cell, by the cell's place in the file; read as coloring by it reads it. */
  const numbersOf = keys => page.evaluate(async names => {
    const state = window._cellucidState;
    const places = state.cellIdentity.toOriginal(Uint32Array.from({ length: state.pointCount }, (_, i) => i));
    const out = {};
    for (const name of names) {
      const at = state.obsData.fields.findIndex(field => field.key === name);
      await state.ensureFieldLoaded(at);
      out[name] = Array.from(places, (place, cell) => [place, state.obsData.fields[at].values[cell]]).sort((a, b) => a[0] - b[0]);
    }
    return out;
  }, keys);
  const { score } = await numbersOf(['score']);
  const n = score.length;

  await takeSteps(page, [
    ['field.rename', { field: obs('score'), name: 'quality' }],
    ['field.push', { key: 'score', kind: 'continuous', categories: null, n_obs: n, cells: null, values: score.map(() => -1) }],
    ['field.duplicate', { field: obs('quality'), name: 'copy' }],
    ['field.rename', { field: obs('copy'), name: 'kept' }],
    ['field.duplicate', { field: obs('kept'), name: 'kept again' }],
    // A copy of the pushed column keeps what it copied: the column is pushed again.
    ['field.duplicate', { field: obs('score'), name: 'first push' }],
    ['field.push', { key: 'score', kind: 'continuous', categories: null, n_obs: n, cells: null, values: score.map(() => -2) }],
  ]);
  const all = value => score.map(([place]) => [place, value]);
  const expected = { quality: score, kept: score, 'kept again': score, 'first push': all(-1), score: all(-2) };
  expect(await numbersOf(Object.keys(expected))).toEqual(expected);

  // Session › Subsampling: half of each cell type, by the file's own columns alone.
  await openReadingSection(page);
  await page.locator('#subsample-percent').fill('50');
  await page.locator('#subsample-method').selectOption('stratified');
  await page.locator('#subsample-field').selectOption('cell_type');
  await page.locator('#subsample-apply').click();
  await expect.poll(async () => (await openCells(page)).count, { timeout: 60_000 }).toBe(60);
  await whenActionsDone(page);
  await idle(page);
  const { kept: places } = await openCells(page);
  const share = Object.fromEntries(Object.entries(expected).map(([key, rows]) => [key, rows.filter(([place]) => places.includes(place))]));
  expect(await numbersOf(Object.keys(share))).toEqual(share);

  await whenHistoryKept(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await continueWhereLeftOff(page);
  // The columns its steps made are there again once it is restored, which the offer's going does not say.
  await expect.poll(() => page.evaluate(() => window._cellucidState.obsData.fields.map(({ key }) => key)), { timeout: 60_000 })
    .toEqual(expect.arrayContaining(Object.keys(share)));
  await whenActionsDone(page);
  await idle(page);
  expect((await openCells(page)).kept).toEqual(places);
  expect(await numbersOf(Object.keys(share))).toEqual(share);
  expect(errors).toEqual([]);
});
