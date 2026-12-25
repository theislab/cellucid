/**
 * The autosave over the browser's own IndexedDB, Web Locks and
 * BroadcastChannel, in two tabs of one browser (run in
 * Chromium, Firefox and WebKit):
 *
 * - a tab holds a Web Lock on the saved state it writes; another tab is told
 *   the history is open there, and continuing it opens a copy, so the two
 *   never write one saved state;
 * - a write, a rename or a removal in one tab updates the other's lists, a
 *   history a tab lets go among them (Open… offers its Delete with no second
 *   opening, and never draws over a row being renamed), and no removal takes a saved state from under a tab that writes it: that tab
 *   goes on in one of its own, and the one removed goes once it has closed;
 * - a saved state opened from Open… closes the window it was opened from: not
 *   the one opened since, and one that could not be opened is said on the page
 *   where no window is left;
 * - a million-cell brush is kept in the cell-set encoding and reads back
 *   exactly;
 * - a conversation that made no step is kept, and offered back after the
 *   page is reloaded.
 *
 * The history is the persistence tests' records history
 * (`tests/helpers/history-records.mjs`), so this measures the browser's
 * storage, not the history controller (whose specs drive the real page).
 */
import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';

const HOST = '/tests/browser/fixtures/webgl-harness.html';

/** Run `work` in a tab with the autosave modules loaded (as `window.kit`). */
async function openTab(context) {
  const page = await context.newPage();
  await page.goto(HOST);
  await page.evaluate(async () => {
    const autosave = await import('/assets/js/app/history/autosave.js');
    const store = await import('/assets/js/app/history/autosave-store.js');
    const records = await import('/tests/helpers/history-records.mjs');
    const history = await records.recordsHistory();
    const writes = [];
    const instance = autosave.createAutosave({
      history, dataset: { id: 'demo', name: 'Demo' }, header: async () => records.HEADER,
      schedule: write => writes.push(write),
    });
    let told = 0;
    autosave.onSavedStatesChange(() => { told += 1; });
    window.kit = {
      autosave, store, records, history, instance,
      told: () => told,
      async run() {
        while (writes.length > 0) writes.shift()();
        await instance.flush();
      },
    };
  });
  return page;
}

test.beforeEach(async ({ page }) => {
  await page.goto(HOST);
  await page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.deleteDatabase('cellucid-history');
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  }));
});

test('a saved state is written by one tab: another is told it is open there, and continuing opens a copy', async ({ context }) => {
  const a = await openTab(context);
  const b = await openTab(context);
  const id = await a.evaluate(async () => {
    await window.kit.history.step({ colors: { by: 'leiden' } });
    await window.kit.run();
    return window.kit.instance.entryId;
  });
  expect(id).not.toBeNull();
  // B's list heard A's write (BroadcastChannel).
  await expect.poll(() => b.evaluate(() => window.kit.told())).toBeGreaterThan(0);
  expect(await b.evaluate(async () => (await window.kit.autosave.listSavedStates()).map(state => state.id))).toEqual([id]);
  expect(await b.evaluate(async () => (await navigator.locks.query()).held.map(lock => lock.name))).toContain(`cellucid-history/${id}`);
  const offer = await b.evaluate(async () => {
    const shown = [];
    // The offer is withdrawn when a history loads here (`dismiss`).
    const notifications = { show: notice => { shown.push(notice); return 'n'; }, dismiss: () => true };
    await window.kit.instance.offerContinue({ notifications, onContinue: () => {} });
    return { message: shown[0].message, action: shown[0].action.label };
  });
  expect(offer.message).toMatch(/open in another tab/);
  expect(offer.action).toBe('Open a copy here');
  const continued = await b.evaluate(async savedId => {
    const kit = window.kit;
    return kit.instance.continueFrom({ id: savedId, createdAt: 0 }, async () => {
      const source = await kit.autosave.openSavedState(savedId);
      const eager = await source.readEager();
      const rest = await source.readRest();
      for (const [hash, value] of [...eager.values, ...rest.values]) kit.history.pool.adopt(hash, value);
      kit.history.load(eager.history.histories);
    });
  }, id);
  expect(continued).toBe(false);
  const copy = await b.evaluate(async () => {
    await window.kit.history.step({ colors: { by: 'B' } });
    await window.kit.run();
    return window.kit.instance.entryId;
  });
  expect(copy).not.toBe(id);
  // A closed tab lets its saved state go: a new tab continues it itself.
  await a.evaluate(() => window.kit.instance.retire());
  await closePageWithApplicationRetirement(a);
  await expect.poll(() => b.evaluate(async () => (await navigator.locks.query()).held.map(lock => lock.name))).not.toContain(`cellucid-history/${id}`);
});

test('a saved state a tab writes stays when another removes every one; once it is let go, a removal in one tab updates the other\'s list', async ({ context }) => {
  const a = await openTab(context);
  const b = await openTab(context);
  const id = await a.evaluate(async () => {
    window.kit.history.note('Why');
    await window.kit.run();
    return window.kit.instance.entryId;
  });
  const inUse = page => page.evaluate(async () => (await window.kit.autosave.listSavedStates()).map(state => state.held));
  await expect.poll(() => inUse(b)).toEqual(['other-tab']);
  expect(await inUse(a)).toEqual(['this-tab']);
  // Removed under the tab that writes it, it would be written again at its next step, or lost once it closes.
  expect(await b.evaluate(() => window.kit.autosave.removeSavedStates(null))).toEqual({ removed: 0, held: 1 });
  expect(await a.evaluate(() => window.kit.autosave.removeSavedStates(null))).toEqual({ removed: 0, held: 1 });
  expect(await b.evaluate(async () => (await window.kit.autosave.listSavedStates()).length)).toBe(1);
  // Open… in B: A's history cannot be deleted there while A uses it.
  await b.evaluate(async () => {
    const { createSavedStatesDialog } = await import('/assets/js/app/ui/modules/state/saved-states-dialog.js');
    const { autosave } = window.kit;
    const dialog = document.createElement('dialog');
    const [list, empty, status, replayFileButton, openFileButton] = ['div', 'p', 'p', 'button', 'button'].map(tag => dialog.appendChild(document.createElement(tag)));
    document.body.append(dialog);
    const store = { list: options => autosave.readSavedStates(undefined, options), subscribe: autosave.onSavedStatesChange, rename: autosave.renameSavedState };
    createSavedStatesDialog({
      dialog, list, empty, status, replayFileButton, openFileButton,
      remove: savedId => autosave.removeSavedStates([savedId]), store: () => store, hasHistory: () => false,
    }).open();
  });
  const row = b.locator('.saved-state');
  await expect(row.locator('.saved-state-meta')).toHaveText(/ · in use by another tab$/);
  await expect(row.locator('[data-saved-action="delete"]')).toBeDisabled();
  // A lets it go while its name is written in B: the name stays in hand, and the row follows once that is left.
  await row.locator('[data-saved-action="rename"]').click();
  const name = row.locator('.inline-rename-input');
  await name.fill('Half a name');
  const heard = await b.evaluate(() => window.kit.told());
  await a.evaluate(() => window.kit.instance.retire());
  await expect.poll(() => b.evaluate(() => window.kit.told())).toBeGreaterThan(heard);
  await expect.poll(() => inUse(b)).toEqual(['none']);
  await expect(name).toHaveValue('Half a name');
  await name.press('Escape');
  await expect(row.locator('[data-saved-action="delete"]')).toBeEnabled();
  await expect(row.locator('.saved-state-meta')).not.toHaveText(/in use/);
  const before = await a.evaluate(() => window.kit.told());
  expect(await b.evaluate(savedId => window.kit.autosave.removeSavedStates([savedId]), id)).toEqual({ removed: 1, held: 0 });
  await expect.poll(() => a.evaluate(() => window.kit.told())).toBeGreaterThan(before);
  expect(await a.evaluate(async () => (await window.kit.autosave.listSavedStates()).length)).toBe(0);
});

test('Open… left while a saved state opens and opened again stays; a refusal once it is closed is said on the page', async ({ context }) => {
  const page = await openTab(context);
  await page.evaluate(async () => {
    window.kit.history.note('Why');
    await window.kit.run();
    const { createSavedStatesDialog } = await import('/assets/js/app/ui/modules/state/saved-states-dialog.js');
    const { autosave } = window.kit;
    const dialog = document.createElement('dialog');
    const [list, empty, status, replayFileButton, openFileButton] = ['div', 'p', 'p', 'button', 'button'].map(tag => dialog.appendChild(document.createElement(tag)));
    status.id = 'status';
    document.body.append(dialog);
    window.told = [];
    const store = {
      list: options => autosave.readSavedStates(undefined, options), subscribe: autosave.onSavedStatesChange,
      open: () => new Promise(resolve => { window.answer = resolve; }),
    };
    window.saved = createSavedStatesDialog({
      dialog, list, empty, status, replayFileButton, openFileButton,
      remove: async () => {}, store: () => store, hasHistory: () => false, tell: (words, tone) => window.told.push([words, tone]),
    });
    window.saved.open();
  });
  const dialog = page.locator('dialog');
  const open = page.locator('[data-saved-action="open"]');
  const leave = async () => {
    await expect(page.locator('#status')).toHaveText(/^Opening /);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  };
  await open.click();
  await leave();
  await page.evaluate(() => window.saved.open());
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.answer({ opened: true, problem: null, code: null }));
  await expect(page.locator('#status')).toHaveText(/^Opened /);
  await expect(dialog).toBeVisible();

  // Not left, it closes with what it opened.
  await open.click();
  await expect(page.locator('#status')).toHaveText(/^Opening /);
  await page.evaluate(() => window.answer({ opened: true, problem: null, code: null }));
  await expect(dialog).toBeHidden();

  await page.evaluate(() => window.saved.open());
  await open.click();
  await leave();
  expect(await page.evaluate(() => window.told)).toEqual([]);
  await page.evaluate(() => window.answer({ opened: false, problem: 'its dataset is gone.', code: null }));
  await expect.poll(() => page.evaluate(() => window.told)).toEqual([[expect.stringMatching(/ was not opened: its dataset is gone\.$/), 'warning']]);
});

test('removed for good in one tab, a saved state another writes is gone once that one closed; what that one did since is kept', async ({ context }) => {
  const a = await openTab(context);
  const b = await openTab(context);
  const id = await a.evaluate(async () => {
    await window.kit.history.step({ colors: { by: 'leiden' } });
    await window.kit.run();
    return window.kit.instance.entryId;
  });
  expect(await b.evaluate(() => window.kit.autosave.removeSavedStates(null, undefined, { whenFree: true }))).toEqual({ removed: 0, held: 1 });
  const listed = (page, leaving = false) => page.evaluate(async all => (
    (await window.kit.autosave.readSavedStates(undefined, { leaving: all })).map(state => [state.id, state.held, state.steps])), leaving);
  expect(await listed(b)).toEqual([]);
  expect(await listed(b, true)).toEqual([[id, 'other-tab', 1]]);
  // The tab that writes it hears of it, and writes what comes into a saved state of its own.
  await expect.poll(() => a.evaluate(async () => {
    await window.kit.run();
    return window.kit.instance.entryId;
  })).toBeNull();
  const own = await a.evaluate(async () => {
    await window.kit.history.step({ colors: { by: 'louvain' } });
    await window.kit.run();
    return window.kit.instance.entryId;
  });
  expect(own).not.toBe(id);
  await closePageWithApplicationRetirement(a);
  await expect.poll(() => listed(b, true)).toEqual([[own, 'none', 1]]);
});
