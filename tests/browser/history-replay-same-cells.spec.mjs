/**
 * A step that names cells by position (a selection, a pushed column) is
 * replayed only where the cells are those it was recorded on
 * (`assets/js/app/session/same-cells.js`), and the cells say so, not the
 * dataset's id: files that a person makes of one file keep its id.
 *
 * Steps taken on a file of 600 cells are replayed (Open… › Replay here), one
 * file after another in one page, on: a subset of it, the same file in
 * another order of its cells, the same with its UMAP computed again (all
 * three with the file's id), the same cells under another id, and the file
 * itself with half of its cells open. A step by name applies on each; the
 * selection and the pushed column only on the last two, on the very cells;
 * elsewhere they change nothing and the report says what differs. The offer
 * to continue is made on those two alone; on the other cells under the file's
 * id the page says what differs and offers the steps.
 */
import { expect, test } from './helpers/test.mjs';
import { anndataZarrZip } from './helpers/anndata-zarr-zip.mjs';
import { continueOffer, expectStarted } from './helpers/start.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { waitForDatasetReady, waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { takeSteps, waitForHistory, whenHistoryKept, savedStatesOnceSaid } from './helpers/state-history.mjs';

const N = 600;
const ID = 'cells-of-one-file';
const MARKED = [3, 5, 8, 13, 21, 34, 55, 89, 144, 233];

/** A file of the cells `rows` of the first one, in that order; `turn`: its map computed again, elsewhere. */
function fileOf(name, rows, { id = ID, turn = 0 } = {}) {
  const at = (cell, axis) => Math.cos(cell * 2.399963 + axis * Math.PI / 2 + turn) * Math.sqrt(cell + 1);
  return {
    name: `${name.toLowerCase().replaceAll(' ', '-')}.zarr.zip`, mimeType: 'application/zip',
    buffer: anndataZarrZip({
      cells: rows.length, names: rows.map(cell => `cell-${cell}`), genes: ['Gcg', 'Ins1'],
      obs: { cluster: { categories: ['Alpha', 'Beta', 'Ductal'], codes: Int8Array.from(rows, cell => cell % 3) } },
      obsm: { X_umap: { data: Float32Array.from({ length: rows.length * 2 }, (_, i) => at(rows[i >> 1], i & 1)), columns: 2 } },
      uns: { cellucid: { schema: 1, id, name } },
    }),
  };
}

const EVERY = Array.from({ length: N }, (_, cell) => cell);

async function open(page, name, file, cells) {
  await chooseFiles(page.locator('#user-data-file-input'), file);
  await expect(page.locator('#dataset-name')).toHaveText(name);
  await waitForDatasetReady(page, cells);
  await waitForHistory(page, { dataset: name });
  await waitForPageAtRest(page);
}

/** Replay the first file's kept history on the dataset shown: each step's outcome, and why it was not applied. */
async function replayHere(page) {
  await page.locator('#history-load-btn').click();
  await page.locator('.saved-state', { hasText: 'Whole file' }).getByRole('button', { name: /^Replay here: / }).click();
  await expect(page.locator('#saved-states-dialog')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window._cellucidHistories.current().active.start?.report?.length ?? 0), { timeout: 60_000 }).toBe(3);
  await waitForPageAtRest(page);
  const outcomes = await page.evaluate(() => window._cellucidHistories.current().active.start.report.map(entry => entry.outcome));
  const dialog = page.locator('#history-replay-dialog');
  if (outcomes.every(outcome => outcome === 'applied')) {
    await expect(dialog).toBeHidden();
    return { outcomes, reasons: [] };
  }
  await expect(dialog).toBeVisible();
  const reasons = await dialog.locator('.history-replay-item[data-outcome="unmatched"] .history-replay-reason').allTextContents();
  await dialog.locator('.app-dialog-close').click();
  await expect(dialog).toBeHidden();
  return { outcomes, reasons };
}

/** The cells highlighted, by original position, and whether the pushed column is a field here. */
function selected(page) {
  return page.evaluate(async () => {
    const { getActions, getStateDomains } = await import('/assets/js/app/actions/index.js');
    await getActions().idle();
    const { pages } = await getStateDomains().owner('highlights').capture();
    return {
      cells: pages.flatMap(each => each.groups.flatMap(group => [...group.cells])),
      pushed: window._cellucidState.obsData.fields.some(field => field.key === 'rank'),
    };
  });
}

/** Whether each saved state is told as one of the dataset shown, by the name it was kept under. */
async function ofThisDataset(page) {
  // A list asked of a storage that has not answered yet is refused.
  await savedStatesOnceSaid(page);
  return page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const { saved } = (await getActions().dispatch('history.saved.list', {})).outcome;
    return saved.find(state => state.dataset.name === 'Whole file').this_dataset;
  });
}

test('a selection and a pushed column replay on the cells they were made on, whatever the dataset is called, and nowhere else', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?acceptance=browser-ci', { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  const whole = fileOf('Whole file', EVERY);
  await open(page, 'Whole file', whole, N);
  await openCollapsedPanels(page);
  await takeSteps(page, [
    ['highlight.cells', { cells: MARKED, label: 'Mine' }],
    ['field.push', { key: 'rank', kind: 'continuous', categories: null, n_obs: N, cells: null, values: EVERY }],
    ['filter.category.visibility', { field: { source: 'obs', key: 'cluster' }, categories: ['Beta'], visible: false }],
  ]);
  await whenHistoryKept(page);
  expect(await ofThisDataset(page)).toBe(true);

  const changed = page.locator('.notification:not(.notification-exit)').filter({ hasText: 'Your work kept here from' });
  // `latest`: how the work kept last under this id, on the file opened before, differs from this one.
  for (const [name, file, cells, differs, latest = differs] of [
    ['A subset', fileOf('A subset', EVERY.filter(cell => cell % 2 === 1)), N / 2, /600 cells there and 300 here/],
    ['Another order', fileOf('Another order', [...EVERY].reverse()), N, /the map differs \(X_umap\)/, /300 cells there and 600 here/],
    ['A new map', fileOf('A new map', EVERY, { turn: 0.5 }), N, /the map differs \(X_umap\)/],
  ]) {
    await open(page, name, file, cells);
    await expect(changed, `${name}: the file's kept work is of other cells`).toHaveText(latest);
    await expect(changed.getByRole('button', { name: 'Replay its steps', exact: true })).toBeVisible();
    await expect(continueOffer(page), `${name}: no offer of the whole file's history`).toHaveCount(0);
    expect(await ofThisDataset(page), name).toBe(false);
    const { outcomes, reasons } = await replayHere(page);
    expect(outcomes, name).toEqual(['unmatched', 'unmatched', 'applied']);
    expect(reasons, name).toHaveLength(2);
    for (const reason of reasons) expect(reason, name).toMatch(differs);
    expect(await selected(page), name).toEqual({ cells: [], pushed: false });
    await whenHistoryKept(page);
  }

  // The cells and the genes are the first file's: it is the same dataset, and its work is offered whatever it is called.
  await open(page, 'Another id', fileOf('Another id', EVERY, { id: 'another-id' }), N);
  await expect(continueOffer(page)).toContainText('on Whole file, which has the same cells');
  expect((await replayHere(page)).outcomes).toEqual(['applied', 'applied', 'applied']);
  expect(await selected(page)).toEqual({ cells: MARKED, pushed: true });

  // The file itself, in a new visit, half of its cells open: the cells it was saved on are read from the file to compare.
  await whenHistoryKept(page);
  await page.goto('/?acceptance=browser-ci', { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await open(page, 'Whole file', whole, N);
  await expect(continueOffer(page)).toContainText('on this dataset');
  await continueOffer(page).getByRole('button', { name: 'Start fresh', exact: true }).click();
  await takeSteps(page, [['cells.open', { mode: 'subsample', count: N / 2, method: 'uniform', seed: 1 }]]);
  await waitForDatasetReady(page, N / 2);
  expect(await ofThisDataset(page)).toBe(true);
  await openCollapsedPanels(page);
  expect((await replayHere(page)).outcomes).toEqual(['applied', 'applied', 'applied']);
  const { cells, pushed } = await selected(page);
  expect(pushed).toBe(true);
  expect(cells.length).toBeGreaterThan(0);
  expect(MARKED).toEqual(expect.arrayContaining(cells));
});
