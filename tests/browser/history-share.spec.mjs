/**
 * Sharing a history, in the page, through the one
 * share action every caller uses (`history.share`: the Save dialog, an
 * agent, Python and R):
 *
 * - each form writes exactly what was chosen: the histories and branches, the
 *   current state only (one history of the opening and one squashed step),
 *   the steps only (no value, results run again), with or without notes and
 *   times;
 * - a file of steps only opens as a replay: a history of its own, its steps
 *   applied again here;
 * - a history file loads beside the person's histories, leaving each of them
 *   exactly as it was, and one Undo removes what it added to Recently deleted;
 * - Save file pressed while a session is still being put back writes that
 *   session whole, beside the person's histories or in place of them;
 * - the starting view of one's own catalog is saved from the dialog, with the
 *   entry to paste into its `datasets.json`, and the catalog given both opens
 *   the dataset on it.
 *
 * The receiver's workflow banner is the State panel's and is walked by
 * `history-replay-other-dataset.spec.mjs`.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { takeSteps, waitForHistory } from './helpers/state-history.mjs';
import { playAnthropic } from './helpers/agent-chat.mjs';
import { observeProductErrors } from './helpers/history-hunt.mjs';

import { clickLoadSession } from './helpers/session-buttons.mjs';
import { sessionManifest, shownDomainValue } from './helpers/session-files.mjs';
import { notificationsShown } from './helpers/what-pages-said.mjs';
import { lookAt } from './helpers/walk.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-share`;
const CELL_TYPE = Object.freeze({ source: 'obs', key: 'cell_type' });
/** What the steps color by: the dataset opens colored by cell_type (its first coloring), so score is a step. */
const SCORE = Object.freeze({ source: 'obs', key: 'score' });
const RESTORED = 'Session fully restored.';
const REPLAYED = 'Session steps replayed.';

async function open(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
}

/** A history worth sharing: two branches of the first history, a note, and a second history. */
async function buildHistory(page) {
  await takeSteps(page, [
    ['color.by', { field: SCORE }],
    ['filter.category.visibility', { field: CELL_TYPE, categories: ['gamma'], visible: false }],
  ]);
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const history = window._cellucidHistories.current();
    const tree = history.active;
    await getActions().dispatch('history.note.add', { target: { history: tree.id }, text: 'Why gamma is hidden' });
    const [first] = tree.steps.get(tree.rootId).children;
    await history.jump(first);
    await getActions().dispatch('setting.set', { setting: 'point-size', value: 21 });
    await history.startHistory({ name: 'Second' });
    await getActions().dispatch('setting.set', { setting: 'point-size', value: 9 });
    await history.idle();
  });
}

/** Share through the action; the file it downloads and what the action answered. */
async function share(page, params) {
  const downloadPromise = page.waitForEvent('download');
  const answer = await page.evaluate(async given => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch('history.share', given)).outcome;
  }, params);
  const download = await downloadPromise;
  return { answer, bytes: await readFile(await download.path()) };
}

async function load(page, name, bytes) {
  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooserPromise).setFiles({ name, mimeType: 'application/octet-stream', buffer: bytes });
}

/** What every notification on the page says now. */
async function messages(page) {
  return (await notificationsShown(page)).filter(notice => !notice.gone).map(notice => notice.message);
}

/** Every live history: its id, name, head and each step with its values. */
function histories(page) {
  return page.evaluate(() => window._cellucidHistories.current().histories().map(tree => ({
    id: tree.id, name: tree.name, head: tree.headId,
    steps: [...tree.steps.values()].map(step => `${step.id}<${step.parent}:${step.label}:${JSON.stringify(step.after)}`),
  })));
}

/** Every record of this browser's saved states (`cellucid-history`), as text: JSON, and the bytes each array holds. */
function historyDatabaseText(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('cellucid-history');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const names = [...db.objectStoreNames];
      const tx = db.transaction(names, 'readonly');
      const texts = [];
      const decoder = new TextDecoder('utf-8', { fatal: false });
      const asText = value => JSON.stringify(value, (key, item) => (ArrayBuffer.isView(item) ? decoder.decode(new Uint8Array(item.buffer, item.byteOffset, item.byteLength)) : item));
      for (const name of names) {
        const cursor = tx.objectStore(name).openCursor();
        cursor.onsuccess = () => {
          if (cursor.result === null) return;
          texts.push(asText(cursor.result.key), asText(cursor.result.value));
          cursor.result.continue();
        };
      }
      tx.oncomplete = () => { db.close(); resolve(texts.join('\n')); };
      tx.onerror = () => reject(tx.error);
    };
  }));
}

test('files shared and loaded: a history beside the person\'s histories, the steps only as a replay, and an API key in none of them', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = observeProductErrors(page);
  const KEY = 'sk-ant-api03-H2REVIEW-never-written-0123456789abcdef';
  // A key is sent to its provider to list its models, and nowhere else: the provider is played here.
  const api = await playAnthropic(page);
  await open(page);

  await test.step('a history file loads beside the person\'s histories, leaving each exactly as it was; one Undo removes what it added', async () => {
    await buildHistory(page);
    const { bytes } = await share(page, {});
    // The person goes on after sharing.
    await takeSteps(page, [['setting.set', { setting: 'point-size', value: 33 }]]);
    const own = await histories(page);
    await load(page, 'shared.cellucid-session', bytes);
    await expect.poll(() => messages(page), { timeout: 60_000 }).toContain(`Loaded "Second (shared)" beside yours. ${RESTORED}`);
    const loaded = await histories(page);
    expect(loaded).toHaveLength(own.length + 1);
    // The person's own histories are exactly as they were.
    for (const history of own) expect(loaded.find(each => each.id === history.id)).toEqual(history);
    const added = loaded.find(each => !own.some(history => history.id === each.id));
    expect(added.name).toBe('Second (shared)');
    // One Undo: what the load added goes to Recently deleted; the person's histories stay.
    const offer = page.locator('.notification').filter({ hasText: 'beside yours' });
    await offer.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await histories(page)).map(history => history.id)).toEqual(own.map(history => history.id));
    for (const history of own) expect((await histories(page)).find(each => each.id === history.id)).toEqual(history);
    const removed = await page.evaluate(id => window._cellucidHistories.current().allHistories().find(tree => tree.id === id)?.removed !== null, added.id);
    expect(removed).toBe(true);
  });

  await test.step('a file of the steps only opens as a replay: a history of its own, its steps applied again here', async () => {
    // A point size, then colored by a gene and by a field, each other than what the opening shows.
    const gene = await page.evaluate(() => window._cellucidState.varData.fields[0].key);
    await takeSteps(page, [
      ['setting.set', { setting: 'point-size', value: 17 }], ['color.by', { field: { source: 'var', key: gene } }], ['color.by', { field: SCORE }],
    ]);
    const { bytes } = await share(page, { content: 'steps' });
    // Back to the opening, then the plan replayed: a history of its own, its steps applied again from the opening.
    await page.evaluate(async () => {
      const history = window._cellucidHistories.current();
      await history.jump(history.active.rootId);
      await history.idle();
    });
    const own = await page.evaluate(() => window._cellucidHistories.current().active.id);
    await load(page, 'plan.cellucid-session', bytes);
    await expect.poll(() => messages(page), { timeout: 60_000 }).toContain(REPLAYED);
    const after = await page.evaluate(() => {
      const history = window._cellucidHistories.current();
      return {
        active: history.active.id, start: history.active.start.kind,
        steps: [...history.active.steps.values()].filter(step => step.kind === 'action').map(step => [step.type, step.status, step.reason]).slice(-3),
        colored: window._cellucidState.getActiveField()?.key,
        pointSize: document.querySelector('#point-size').value, histories: history.histories().map(history => history.id),
      };
    });
    expect(after.histories).toContain(own);
    expect(after.active).not.toBe(own);
    expect(after.start).toBe('replay');
    expect(after.steps).toEqual([['setting.set', 'applied', null], ['color.by', 'applied', null], ['color.by', 'applied', null]]);
    expect({ colored: after.colored, pointSize: after.pointSize }).toEqual({ colored: 'score', pointSize: '17' });
  });

  await test.step('an API key typed in the chat is in no file written and in no record this browser keeps', async () => {
    await page.locator('#agent-chat-toggle').click();
    await expect(page.locator('#agent-chat-settings')).toBeVisible();
    await page.locator('#agent-chat-key').fill(KEY);
    await page.locator('#agent-chat-key').dispatchEvent('change');
    await expect.poll(() => api.requests.map(request => [request.path, request.key])).toEqual([['/v1/models', KEY]]);
    await page.evaluate(async () => {
      await window._cellucidHistories.flush();
      await window._cellucidHistories.savedStates.saveAs('With a key typed');
    });
    const files = [];
    for (const params of [{}, { content: 'state' }, { content: 'steps' }, { chats: true }]) files.push((await share(page, params)).bytes);
    for (const bytes of files) expect(bytes.includes(Buffer.from(KEY))).toBe(false);
    const database = await historyDatabaseText(page);
    expect(database.length).toBeGreaterThan(0);
    expect(database.includes(KEY)).toBe(false);
    // The key is where the chat keeps it (this tab), and only there.
    expect(await page.evaluate(key => Object.values(sessionStorage).includes(key), KEY)).toBe(true);
  });
  expect(errors).toEqual([]);
});

test('Save file pressed while a session is being put back writes that session whole', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);
  await takeSteps(page, [
    ['color.by', { field: SCORE }],
    ['filter.category.visibility', { field: CELL_TYPE, categories: ['gamma'], visible: false }],
  ]);
  const { bytes } = await share(page, {});
  /** What a file shows of the two steps: the coloring and the filter. */
  const shownIn = async file => [await shownDomainValue(file, 'active-field'), await shownDomainValue(file, 'filters')];
  const whole = await shownIn(bytes);
  const { saved } = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch('history.save', { name: 'Kept here' })).outcome;
  });

  for (const [where, putBack, held] of [
    ['a file, beside the person\'s history', () => load(page, 'shared.cellucid-session', bytes), ['History 1 (shared)', 'History 1']],
    ['a saved state of this browser, in place of it', () => page.evaluate(id => {
      void import('/assets/js/app/actions/index.js').then(({ getActions }) => getActions().dispatch('history.saved.open', { saved: id }));
    }, saved), ['History 1']],
  ]) {
    await test.step(where, async () => {
      await open(page);
      // The session is colored by a field this page has not read: its reading waits here, and with it the rest of the session.
      await page.evaluate(() => {
        const state = window._cellucidState;
        const read = state.ensureFieldLoaded;
        window.puttingBack = new Promise(started => {
          const letGo = new Promise(resolve => { window.letGo = resolve; });
          state.ensureFieldLoaded = async (...given) => {
            started();
            await letGo;
            return read.apply(state, given);
          };
        });
      });
      await putBack();
      await page.evaluate(() => window.puttingBack);
      await page.locator('#history-share-btn').click();
      const downloadPromise = page.waitForEvent('download');
      await page.locator('#history-share-save').click();
      await expect(page.locator('#history-share-save')).toBeDisabled();
      await page.evaluate(() => window.letGo());
      const file = await readFile(await (await downloadPromise).path());
      expect((await sessionManifest(file)).histories.map(history => history.name)).toEqual(held);
      expect(await shownIn(file)).toEqual(whole);
      await expect(page.locator('#history-share-dialog')).toBeHidden();
    });
  }
  expect(errors).toEqual([]);
});

test('a starting view for one\'s own catalog: saved from the dialog with its entry, and the catalog given both opens the dataset on it', async ({ page }, testInfo) => {
  const errors = observeProductErrors(page);
  await open(page);
  await takeSteps(page, [['color.by', { field: SCORE }], ['setting.set', { setting: 'point-size', value: 17 }]]);

  const dialog = page.locator('#history-share-dialog');
  const keep = dialog.getByRole('group', { name: 'Keep' });
  const save = page.locator('#history-share-save');
  const look = name => lookAt(page, testInfo, name, { subject: '#history-share-dialog', box: '#history-share-dialog', widths: 'as-is', oneLine: '.segmented-btn, .field-label, .status-line', oneRow: '.segmented' });
  const choose = async () => {
    await page.locator('#history-share-btn').click();
    await expect(dialog).toBeVisible();
    await keep.getByRole('button', { name: 'Starting view' }).click();
  };

  // What a person made has no place in it: refused, said, and nothing is written.
  await takeSteps(page, [['highlight.category', { field: CELL_TYPE, categories: ['gamma'] }]]);
  await choose();
  await save.click();
  await expect.poll(() => messages(page)).toEqual([expect.stringContaining('highlights')]);
  await expect(page.locator('#history-share-entry-row')).toBeHidden();
  await expect(save).toBeEnabled();
  await dialog.locator('.app-dialog-close').click();
  await page.evaluate(() => window._cellucidHistories.current().undo());

  await choose();
  await expect(page.locator('#history-share-include')).toBeHidden();
  await expect(page.locator('#history-share-dataset')).toHaveValue('current-ui');
  // It is a file: this browser keeps the History, and the choice comes back with the file.
  const where = dialog.getByRole('group', { name: 'Save to' });
  await where.getByRole('button', { name: 'This browser' }).click();
  await expect(keep.getByRole('button', { name: 'Starting view' })).toBeDisabled();
  await expect(keep.getByRole('button', { name: 'History' })).toHaveAttribute('aria-pressed', 'true');
  await where.getByRole('button', { name: 'A file' }).click();
  await expect(keep.getByRole('button', { name: 'Starting view' })).toHaveAttribute('aria-pressed', 'true');
  // An id no catalog can list is not saved under.
  await page.locator('#history-share-dataset').fill('my atlas');
  await expect(save).toBeDisabled();
  await page.locator('#history-share-dataset').fill('current-ui');
  await look('starting-view');

  const downloading = page.waitForEvent('download');
  await save.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('current-ui.cellucid-session');
  await expect(page.locator('#history-share-entry-row')).toBeVisible();
  await look('starting-view-entry');
  const viewport = page.viewportSize();
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 780 });
    await look(`starting-view-entry-${width}`);
  }
  await page.setViewportSize(viewport);
  const entry = JSON.parse(`{${await page.locator('#history-share-entry').inputValue()}}`);
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
  // Another choice is another save: the entry goes with the one it was of.
  await keep.getByRole('button', { name: 'Current state' }).click();
  await expect(page.locator('#history-share-entry-row')).toBeHidden();

  // The catalog given the file and the entry: whoever opens the dataset there sees the view, with nothing said.
  const bytes = await readFile(await download.path());
  await page.route('**/fixtures/catalog/datasets.json*', route => route.fulfill({
    json: { schema: 2, default: 'current-ui', datasets: [{ id: 'current-ui', path: 'current-ui.h5ad', ...entry }] },
  }));
  await page.route('**/fixtures/catalog/current-ui.cellucid-session', route => route.fulfill({ body: bytes, contentType: 'application/octet-stream' }));
  await open(page);
  await expect(page.locator('#point-size')).toHaveValue('17');
  const opened = await page.evaluate(() => {
    const history = window._cellucidHistories.current();
    return { steps: history.active.steps.size, start: history.active.start.kind, colored: JSON.stringify(history.pool.get(history.shownHashes()['active-field'])) };
  });
  expect(opened).toEqual({ steps: 1, start: 'opened', colored: expect.stringContaining('"score"') });
  expect((await messages(page)).filter(message => /view/i.test(message))).toEqual([]);
  expect(errors).toEqual([]);
});
