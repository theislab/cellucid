/**
 * The history is kept in this browser as it is made (IndexedDB
 * `cellucid-history`, `app/history/autosave.js`): a page that crashes or is
 * closed loses nothing, and the same dataset opened again offers to continue
 * ("Continue where you left off?", Continue / Start fresh). Continue puts the
 * whole history back and keeps writing into it; Start fresh is not asked
 * again; named saves are listed beside it and stay as they were made. A
 * history kept on other data under the dataset's id is offered as such.
 */
import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { continueOffer as offerCard, continueWhereLeftOff, expectStarted } from './helpers/start.mjs';
import { savedStatesOnceSaid, stepsKept, waitForHistory } from './helpers/state-history.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-autosave-ci`;
const OFFER = /^Continue where you left off\? Kept in this browser from .* on this dataset: \d+ steps?\.$/;

function productErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/** Open the dataset and wait for its history. */
async function openDataset(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
}

function activeField(page) {
  return page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);
}

/** Color by `label` from the `select` of its kind and wait until the step is kept in this browser. */
async function colorAndKeep(page, select, label) {
  await page.locator(select).selectOption({ label });
  await expect.poll(() => activeField(page)).toBe(label);
  await page.evaluate(() => window._cellucidHistories.current().reconcile());
  await expect.poll(() => stepsKept(page)).toBeGreaterThan(0);
}

/**
 * The obs fields the kept history `id` names, once `shown`, the field its last
 * step colors by, is among them and its record holds every one its state uses:
 * which fields that state uses and what they hold are read beside the write of
 * the step, and the record is written again with them. Until then it names
 * those of the step before.
 */
async function keptFields(page, id, shown) {
  const read = () => page.evaluate(async key => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    const { header, fields } = (await defaultHistoryStore().list()).find(entry => entry.id === key);
    return { requires: header.requires.obs, obs: fields?.obs ?? [] };
  }, id);
  await expect.poll(async () => {
    const { requires, obs } = await read();
    return [shown, ...requires].filter(key => !obs.some(([known]) => known === key));
  }).toEqual([]);
  return (await read()).obs;
}

test('every step is written as it is made, so a closed page loses nothing: reopened, Continue puts the history back and keeps writing into it', async ({ page, context }) => {
  const errors = productErrors(page);
  await openDataset(page);
  // It opens colored by cell_type (its first coloring, part of the opening): score is the step.
  await expect.poll(() => activeField(page)).toBe('cell_type');
  // A view is kept and View 1 closed: opened again, the kept view alone fills the plot from the first frame,
  // while the closed one's filters and colors are put back too.
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().dispatch('view.keep', { name: 'Kept' });
    await getActions().dispatch('filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: [window._cellucidState.getActiveField().categories[0]], visible: false });
    await getActions().dispatch('view.remove', { view: 'View 1' });
  });
  const presented = target => target.evaluate(() => {
    const viewer = window._cellucidViewer;
    return viewer.getPresentedLayout().panes.map(pane => viewer.getViewName(pane.viewId));
  });
  await expect.poll(() => presented(page)).toEqual(['Kept']);
  await colorAndKeep(page, '#continuous-field', 'score');
  const [kept] = await savedStatesOnceSaid(page);
  const steps = await page.evaluate(() => window._cellucidHistories.current().active.steps.size);
  // What its offer compares with the dataset it is opened on.
  await keptFields(page, kept.id, 'score');

  // The tab goes (its step was written before: nothing is left to write on the way out).
  const crashed = await context.newPage();
  await closePageWithApplicationRetirement(page);
  const errorsAfter = productErrors(crashed);
  await openDataset(crashed);
  await expect(offerCard(crashed)).toBeVisible();
  await expect(offerCard(crashed).locator('.notification-message')).toHaveText(OFFER);
  expect(await activeField(crashed)).toBe('cell_type');
  await continueWhereLeftOff(crashed);
  await expect.poll(() => activeField(crashed), { timeout: 60_000 }).toBe('score');
  // The field is back as the head's values are restored, before the loaded history
  // takes the place of the one that opened (`history.js` `load`): the step made
  // those values, and it is its record that is waited for.
  await expect.poll(() => crashed.evaluate(() => window._cellucidHistories.current().active.steps.size)).toBe(steps);
  await expect.poll(() => presented(crashed)).toEqual(['Kept']);
  // It keeps writing into the same saved state: colored by the categorical field again now.
  await crashed.locator('#categorical-field').selectOption({ label: 'cell_type' });
  await expect.poll(() => activeField(crashed)).toBe('cell_type');
  await crashed.evaluate(() => window._cellucidHistories.current().reconcile());
  await expect.poll(async () => (await savedStatesOnceSaid(crashed)).find(state => state.id === kept.id)?.steps).toBe(kept.steps + 1);
  expect((await savedStatesOnceSaid(crashed)).filter(state => state.kind === 'autosave').map(state => state.id)).toEqual([kept.id]);
  expect([...errors, ...errorsAfter]).toEqual([]);
});

/**
 * Leave the app for a blank page of this site and make the kept history
 * `id` say its dataset held other categories of the field `key`, as when it
 * was kept on another object of this dataset's id.
 */
async function keptOnOtherData(page, id, key) {
  await page.route('**/kept-on-other-data', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Other data</title>' }));
  await page.goto('/kept-on-other-data');
  await page.evaluate(async ({ id, key }) => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    await defaultHistoryStore().update(id, entry => {
      const obs = entry.fields.obs.map(([name, mark]) => [name, name === key ? { ...mark, digest: '0000000000000000' } : mark]);
      return { ...entry, fields: { ...entry.fields, obs } };
    });
  }, { id, key });
}

test('a history kept on other data under this dataset\'s id is offered as such: the offer names the field whose categories differ', async ({ page }) => {
  const errors = productErrors(page);
  await openDataset(page);
  await colorAndKeep(page, '#continuous-field', 'score');
  await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
  await expect.poll(() => activeField(page)).toBe('cell_type');
  await page.evaluate(() => window._cellucidHistories.current().reconcile());
  await expect.poll(() => stepsKept(page)).toBe(2);
  const [kept] = await savedStatesOnceSaid(page);
  // It was written with the digest of cell_type's categories, read from the dataset without its values.
  expect(await keptFields(page, kept.id, 'cell_type')).toContainEqual(['cell_type', { count: expect.any(Number), digest: expect.stringMatching(/^[0-9a-f]{16}$/) }]);
  await keptOnOtherData(page, kept.id, 'cell_type');
  await openDataset(page);
  await expect(offerCard(page).locator('.notification-message')).toHaveText(
    /^Continue where you left off\? Kept in this browser from .+: 2 steps\. It was kept on other data: the field "cell_type" has other categories here\.$/,
  );
  expect(errors).toEqual([]);
});

test('Start fresh is not asked again; a named save is listed beside the autosave and stays as it was made', async ({ page }) => {
  const errors = productErrors(page);
  await openDataset(page);
  // It opens colored by cell_type (its first coloring): score is the step.
  await colorAndKeep(page, '#continuous-field', 'score');
  const [kept] = await savedStatesOnceSaid(page);
  await page.evaluate(() => window._cellucidHistories.savedStates.saveAs('Colored by score'));
  await openDataset(page);
  await expect(offerCard(page)).toBeVisible();
  await offerCard(page).getByRole('button', { name: 'Start fresh' }).click();
  await expect(offerCard(page)).toHaveCount(0);
  // The card goes at the press; the page is left once the choice is written beside the saved state.
  await expect.poll(() => page.evaluate(async id => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    return (await defaultHistoryStore().list()).find(entry => entry.id === id)?.offered;
  }, kept.id)).toBe(false);
  await openDataset(page);
  // Nothing is left to offer for this dataset (the offer a page makes is this decision).
  expect(await page.evaluate(() => window._cellucidHistories.currentAutosave().offerContinue({
    notifications: { show() { throw new Error('offered again'); } }, onContinue() {},
  }))).toBeNull();
  await expect(offerCard(page)).toHaveCount(0);
  const states = await savedStatesOnceSaid(page);
  expect(states.map(state => [state.kind, state.name]).sort()).toEqual([['autosave', null], ['named', 'Colored by score']]);
  // The named save opens to what it was.
  const named = states.find(state => state.kind === 'named');
  // It opened, with nothing to say (`{opened, problem, code}`: a refusal would name why).
  expect(await page.evaluate(id => window._cellucidHistories.savedStates.open(id), named.id)).toMatchObject({ opened: true, problem: null });
  await expect.poll(() => activeField(page)).toBe('score');
  expect(errors).toEqual([]);
});
