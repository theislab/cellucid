/**
 * The history's arrays in the browser's own storage (`app/history/value-pool.js`
 * over IndexedDB `cellucid-history` and the page's Web Lock): the cells of
 * earlier steps are moved out of page memory, an undo reads them back as they
 * were, and a page closed and reopened continues the history with only what
 * its head shows read; the earlier steps' cells come from storage when they
 * are shown, and a page that is gone leaves no holder behind.
 */
import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { continueOffer as offerCard, continueWhereLeftOff, dismissWelcome } from './helpers/welcome.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-pool-storage-ci`;

/** The cells each highlight step names (the fixture has 120): three groups a test can tell apart. */
const GROUPS = Object.freeze([
  { label: 'First', cells: Array.from({ length: 40 }, (_, i) => i) },
  { label: 'Second', cells: Array.from({ length: 25 }, (_, i) => 40 + 2 * i) },
  { label: 'Third', cells: Array.from({ length: 39 }, (_, i) => 1 + 3 * i) },
]);

function productErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function openDataset(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await expect.poll(() => page.evaluate(() => window._cellucidHistories.current()?.active != null)).toBe(true);
}

/** The highlight groups shown, each with its cells (original positions). */
function groupsShown(page) {
  return page.evaluate(() => {
    const state = window._cellucidState;
    return state.getHighlightPages().flatMap(each => each.highlightedGroups.map(group => ({
      label: group.label, cells: Array.from(group.cellIndices, index => state.cellIdentity.originalAt(index)),
    })));
  });
}

/** Where the history's arrays are (`pool.stats()`), once the pool has settled. */
function poolStats(page) {
  return page.evaluate(async () => {
    const { pool } = window._cellucidHistories.current();
    await pool.settled();
    return pool.stats();
  });
}

/** Ask the pool to keep in memory only what shown state uses, and wait for the writes that takes. */
function keepOnlyWhatIsShown(page) {
  return page.evaluate(async () => {
    const { pool } = window._cellucidHistories.current();
    pool.trim(0);
    await pool.settled();
    return pool.stats();
  });
}

/** The pools that hold arrays in this browser's store of saved states. */
function holders(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('cellucid-history');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = open.result.transaction('held', 'readonly').objectStore('held').getAllKeys();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        open.result.close();
        resolve([...new Set(request.result.map(key => key[0]))]);
      };
    };
  }));
}

test('earlier steps\' cells leave page memory for the browser\'s storage and come back with an undo; a reopened page continues with them still there', async ({ page, context }) => {
  const errors = productErrors(page);
  await openDataset(page);
  await page.evaluate(async groups => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    for (const group of groups) await getActions().dispatch('highlight.cells', group);
    await getActions().dispatch('highlight.clear-all', {});
    await window._cellucidHistories.current().reconcile();
  }, GROUPS);
  expect(await groupsShown(page)).toEqual([]);

  // Nothing shown uses the three groups' cells any more: they are written, then dropped from memory.
  const out = await keepOnlyWhatIsShown(page);
  expect(out.refused).toBe(0);
  expect(out.outOfMemory).toBeGreaterThanOrEqual(GROUPS.length);
  expect(out.heldInStorage).toBeGreaterThanOrEqual(GROUPS.length);
  expect(await holders(page)).toHaveLength(1);

  // Undo shows the three groups again, their cells read back from storage and checked.
  await page.evaluate(() => window._cellucidHistories.current().undo());
  expect(await groupsShown(page)).toEqual(GROUPS.map(group => ({ label: group.label, cells: group.cells })));
  expect((await poolStats(page)).read).toBeGreaterThan(0);
  await page.evaluate(() => window._cellucidHistories.current().redo());
  expect(await groupsShown(page)).toEqual([]);
  await page.evaluate(() => window._cellucidHistories.current().reconcile());
  await expect.poll(() => page.evaluate(async () => (await window._cellucidHistories.savedStates.list()).find(state => state.current)?.steps ?? 0)).toBeGreaterThanOrEqual(4);
  await keepOnlyWhatIsShown(page);

  // The tab goes; the dataset is opened again and its history continued.
  const reopened = await context.newPage();
  await closePageWithApplicationRetirement(page);
  const errorsAfter = productErrors(reopened);
  await openDataset(reopened);
  await expect(offerCard(reopened)).toBeVisible();
  await continueWhereLeftOff(reopened);
  await expect.poll(() => reopened.evaluate(() => window._cellucidHistories.current().active.steps.size), { timeout: 60_000 }).toBeGreaterThanOrEqual(5);
  expect(await groupsShown(reopened)).toEqual([]);
  const continued = await poolStats(reopened);
  expect(continued.read, 'continuing read none of the earlier steps\' arrays').toBe(0);
  expect(continued.outOfMemory).toBeGreaterThanOrEqual(GROUPS.length);
  expect(await holders(reopened), 'the closed page\'s pool holds nothing any more; this page\'s does').toHaveLength(1);

  // Each earlier step shows its own cells, from storage.
  await reopened.evaluate(() => window._cellucidHistories.current().undo());
  expect(await groupsShown(reopened)).toEqual(GROUPS.map(group => ({ label: group.label, cells: group.cells })));
  await reopened.evaluate(() => window._cellucidHistories.current().undo());
  expect(await groupsShown(reopened)).toEqual(GROUPS.slice(0, 2).map(group => ({ label: group.label, cells: group.cells })));
  expect((await poolStats(reopened)).read).toBeGreaterThan(0);
  expect([...errors, ...errorsAfter]).toEqual([]);
});
