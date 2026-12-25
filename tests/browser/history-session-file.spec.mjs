/**
 * A session file is the dataset's history (session format 5): Save… writes
 * every history with its steps and values, and Open…, in another page, puts
 * the whole history back at its active step: the state shown, every step to
 * undo to, a second history. The file names its dataset, holds no
 * conversation unless asked, and a format-3 file is refused naming its
 * version, changing nothing. Save… keeps the history in this browser under a
 * name instead (none of the file's choices shown), and Open… lists it; one
 * kept in another version's layout is listed as that and not opened.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { sessionManifest, shownDomainValue, withStatePartThisVersionLacks } from './helpers/session-files.mjs';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';
import { createDrag, dragAndDrop } from './helpers/dataset-drop.mjs';
import { SAMPLE_CATALOG, START, TRAJECTORY } from './helpers/dataset-loading.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { notificationsShown } from './helpers/what-pages-said.mjs';
import { lookAt } from './helpers/walk.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-session-file-ci`;
const RESTORED = 'Session fully restored.';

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
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  // The dataset's history begins once its starting view is applied.
  await waitForHistory(page);
}

/** The step labels of the history shown, root first, and its head. */
function shownSteps(page) {
  return page.evaluate(() => {
    const history = window._cellucidHistories.current().active;
    const labels = [];
    for (let step = history.steps.get(history.headId); step; step = step.parent === null ? null : history.steps.get(step.parent)) labels.unshift(step.label);
    return { labels, histories: window._cellucidHistories.current().histories().map(each => each.name) };
  });
}

function activeField(page) {
  return page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);
}

async function saveSession(page, testInfo, name) {
  const downloadPromise = page.waitForEvent('download');
  await clickSaveSession(page);
  const download = await downloadPromise;
  const sessionPath = testInfo.outputPath(name);
  await download.saveAs(sessionPath);
  return readFile(sessionPath);
}

async function loadSession(page, name, bytes) {
  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooserPromise).setFiles({ name, mimeType: 'application/octet-stream', buffer: bytes });
}

/** What every notification on the page says now. */
async function messages(page) {
  return (await notificationsShown(page)).filter(notice => !notice.gone).map(notice => notice.message);
}

test('a saved history loads in another page at its active step, with every step and history', async ({ page }, testInfo) => {
  const errors = productErrors(page);
  await openDataset(page);
  // It opens colored by cell_type (its first coloring, part of the opening): score is the step.
  await expect.poll(() => activeField(page)).toBe('cell_type');
  await page.locator('#continuous-field').selectOption({ label: 'score' });
  await expect.poll(() => activeField(page)).toBe('score');
  await page.evaluate(() => window._cellucidHistories.current().reconcile());
  const first = await shownSteps(page);
  expect(first.labels.length).toBeGreaterThan(1);
  // A second history, started on what is shown, then the first shown again.
  await page.evaluate(async () => {
    const history = window._cellucidHistories.current();
    const mine = history.active.id;
    await history.startHistory({ name: 'Second look' });
    await history.useHistory(mine);
  });
  const bytes = await saveSession(page, testInfo, 'history.cellucid-session');
  const manifest = await sessionManifest(bytes);
  expect(manifest.histories.map(history => history.name)).toEqual([...first.histories, 'Second look']);
  expect(manifest.histories.every(history => history.chats.length === 0)).toBe(true);
  expect(manifest.source).toEqual({ kind: 'sample', dataset: 'current-ui' });
  expect(JSON.stringify(await shownDomainValue(bytes, 'active-field'))).toContain('"score"');

  // Another page: the dataset as it opens, then the session loaded.
  await openDataset(page);
  expect(await activeField(page)).toBe('cell_type');
  await loadSession(page, 'history.cellucid-session', bytes);
  await expect.poll(() => messages(page), { timeout: 60_000 }).toContainEqual(expect.stringContaining(RESTORED));
  expect(await activeField(page)).toBe('score');
  // Its histories are added beside the page's own (named apart), the file's active one shown.
  expect(await shownSteps(page)).toEqual({ labels: first.labels, histories: [...first.histories, ...first.histories.map(name => `${name} (shared)`), 'Second look'] });
  // Its steps undo as they did where it was saved.
  await page.evaluate(() => window._cellucidHistories.current().undo());
  await expect.poll(() => activeField(page)).toBe('cell_type');
  await page.evaluate(() => window._cellucidHistories.current().redo());
  await expect.poll(() => activeField(page)).toBe('score');
  expect(errors).toEqual([]);
});

test('Save… keeps the history in this browser under a name, with none of the file\'s choices; Open… lists it', async ({ page }, testInfo) => {
  const errors = productErrors(page);
  await openDataset(page);
  await page.locator('#continuous-field').selectOption({ label: 'score' });
  await expect.poll(() => activeField(page)).toBe('score');
  await expect(page.locator('#history-share-btn')).toHaveText('Save…');
  await expect(page.locator('#history-load-btn')).toHaveText('Open…');

  // A file first: what it holds, and Save file.
  await page.locator('#history-share-btn').click();
  const dialog = page.locator('#history-share-dialog');
  await expect(dialog.getByRole('heading', { name: 'Save', exact: true })).toBeVisible();
  const where = dialog.getByRole('group', { name: 'Save to' });
  await expect(where.getByRole('button', { name: 'A file' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#history-share-include')).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'Times' })).toBeVisible();
  await expect(page.locator('#history-share-name')).toBeHidden();
  await expect(page.locator('#history-share-save')).toHaveText('Save file');
  await lookAt(page, testInfo, 'save-to-a-file', {
    subject: '#history-share-dialog', box: '#history-share-dialog', widths: 'as-is', oneLine: '.field-label, .segmented-btn',
  });

  // What a kind of save sets goes with it: the defaults are back after each, and what the person chose stays theirs.
  const group = name => dialog.getByRole('group', { name, exact: true });
  const chosen = name => group(name).locator('[aria-pressed="true"]');
  const passThrough = async kinds => {
    for (const kind of kinds) await group('Keep').getByRole('button', { name: kind }).click();
  };
  await passThrough(['Steps only']);
  await expect(chosen('Results')).toHaveText('Compute on open');
  await passThrough(['Current state']);
  await expect(chosen('Results')).toHaveText('Include');
  await expect(chosen('Times')).toHaveText('None');
  await passThrough(['History']);
  await expect(chosen('Results')).toHaveText('Include');
  await expect(chosen('Times')).toHaveText('Exact');
  await group('Results').getByRole('button', { name: 'Compute on open' }).click();
  await group('Times').getByRole('button', { name: 'Dates' }).click();
  await passThrough(['Steps only', 'Current state', 'History']);
  await expect(chosen('Results')).toHaveText('Compute on open');
  await expect(chosen('Times')).toHaveText('Dates');

  // This browser: a name, the file's choices gone, What's inside closed with them.
  const insideButton = page.locator('#history-share-inside-btn');
  await insideButton.click();
  await expect(insideButton).toHaveAttribute('aria-expanded', 'true');
  await where.getByRole('button', { name: 'This browser' }).click();
  await where.getByRole('button', { name: 'A file' }).click();
  await expect(page.locator('#history-share-inside')).toBeHidden();
  await expect(insideButton).toHaveAttribute('aria-expanded', 'false');
  await where.getByRole('button', { name: 'This browser' }).click();
  await expect(page.locator('#history-share-include')).toBeHidden();
  await expect(dialog.getByRole('group', { name: 'Times' })).toBeHidden();
  await expect(dialog.getByRole('group', { name: 'Results' })).toBeHidden();
  await expect(page.locator('#history-share-inside-btn')).toBeHidden();
  await expect(page.locator('#history-share-save')).toHaveText('Save');
  await lookAt(page, testInfo, 'save-in-this-browser', {
    subject: '#history-share-dialog', box: '#history-share-dialog', widths: 'as-is', oneLine: '.field-label, .segmented-btn, .status-line',
  });
  // On a phone too nothing of it wraps or is cut off, whatever is kept.
  const desktop = page.viewportSize();
  const phone = { subject: '#history-share-dialog', box: '#history-share-dialog', widths: 'as-is', oneLine: '.field-label, .segmented-btn, .status-line, .btn', oneRow: '.segmented, .history-share-actions' };
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await lookAt(page, testInfo, `save-in-this-browser-${width}`, phone);
    await where.getByRole('button', { name: 'A file' }).click();
    for (const kept of ['Starting view', 'Steps only', 'Current state', 'History']) {
      await dialog.getByRole('group', { name: 'Keep' }).getByRole('button', { name: kept }).click();
      await lookAt(page, testInfo, `save-to-a-file-${kept.split(' ')[0].toLowerCase()}-${width}`, phone);
    }
    await where.getByRole('button', { name: 'This browser' }).click();
  }
  await page.setViewportSize(desktop);
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Scored');
  // Pressed twice, as a person whose save does not answer at once does: one save.
  await dialog.getByRole('textbox', { name: 'Name' }).evaluate(input => {
    for (let press = 0; press < 2; press += 1) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await expect(dialog).toBeHidden();
  await expect.poll(() => messages(page)).toContainEqual('Saved Scored in this browser.');

  // Open… lists it; it saves nothing itself.
  await page.locator('#history-load-btn').click();
  const open = page.locator('#saved-states-dialog');
  await expect(open.getByRole('heading', { name: 'Open', exact: true })).toBeVisible();
  const listed = open.locator('.saved-state', { hasText: 'Scored' });
  await expect(listed).toHaveCount(1);
  await expect(listed.getByRole('button', { name: 'Open Scored' })).toBeEnabled();
  await expect(open.getByRole('textbox')).toHaveCount(0);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await lookAt(page, testInfo, `open-${width}`, {
      subject: '#saved-states-dialog', box: '#saved-states-dialog', widths: 'as-is', oneLine: '.saved-state-meta, .saved-state-name, .saved-state-only > *, .btn', oneRow: '.saved-state-head, .saved-state-only, .saved-state-actions',
    });
  }
  await page.setViewportSize(desktop);
  await lookAt(page, testInfo, 'open', { subject: '#saved-states-dialog', box: '#saved-states-dialog', widths: 'as-is', oneLine: '.saved-state-meta, .saved-state-only > *, .btn' });

  // It is nowhere else, and its row says so with the way to a file beside it: pressed, the file holds its history,
  // the row says it no longer, and the keyboard stays in the row.
  const toFile = listed.getByRole('button', { name: 'Save Scored to a file' });
  await expect(listed).toContainText('Only in this browser');
  const [download] = await Promise.all([page.waitForEvent('download'), toFile.press('Enter')]);
  expect(download.suggestedFilename()).toBe('Scored.cellucid-session');
  await expect(page.locator('#saved-states-status')).toHaveText('Saved to Scored.cellucid-session.');
  await expect(toFile).toHaveCount(0);
  await expect(listed).not.toContainText('Only in this browser');
  await expect(listed.getByRole('button', { name: 'Open Scored' })).toBeFocused();
  const kept = await readFile(await download.path());
  expect((await sessionManifest(kept)).histories.map(history => history.name)).toEqual((await shownSteps(page)).histories);

  // Open… closed while such a file is written, the file still comes, and the page says where it went. Both in one
  // task of the page: no file is written within it.
  await page.evaluate(async id => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    await defaultHistoryStore().update(id, entry => ({ ...entry, inFile: false }));
  }, await listed.getAttribute('data-saved-id'));
  await page.keyboard.press('Escape');
  await expect(open).toBeHidden();
  await page.locator('#history-load-btn').click();
  await expect(toFile).toBeEnabled();
  await Promise.all([page.waitForEvent('download'), toFile.evaluate(button => {
    button.click();
    button.closest('dialog').querySelector('[data-dialog-close]').click();
  })]);
  await expect(open).toBeHidden();
  await expect.poll(() => messages(page)).toContainEqual('Saved to Scored.cellucid-session.');
  await page.locator('#history-load-btn').click();
  await expect(open).toBeVisible();

  // The history shown goes by Save…, which has its results at hand; its row says no more once the file is written.
  const shownRow = open.locator('.saved-state[data-current="true"]');
  await shownRow.getByRole('button', { name: /^Save .* to a file$/ }).click();
  await expect(open).toBeHidden();
  await expect(dialog).toBeVisible();
  await where.getByRole('button', { name: 'A file' }).click();
  await Promise.all([page.waitForEvent('download'), page.locator('#history-share-save').click()]);
  await page.locator('#history-load-btn').click();
  await expect(open).toBeVisible();
  await expect(shownRow).toHaveCount(1);
  await expect(shownRow).not.toContainText('Only in this browser');

  // Kept in a layout this version does not read (another version's): listed as that, deleted, never opened or replayed.
  await page.keyboard.press('Escape');
  await expect(open).toBeHidden();
  await page.evaluate(async id => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    await defaultHistoryStore().update(id, entry => ({ ...entry, schema: entry.schema - 1 }));
  }, await listed.getAttribute('data-saved-id'));
  await page.locator('#history-load-btn').click();
  await expect(listed.locator('.saved-state-meta')).toHaveText('Current UI fixture · 1 step · kept by another version');
  await expect(listed.getByRole('button', { name: 'Open Scored' })).toBeDisabled();
  await expect(listed.getByRole('button', { name: /^Replay here: the steps of Scored/ })).toHaveCount(0);
  await expect(listed.getByRole('button', { name: 'Delete Scored', exact: true })).toBeEnabled();
  await lookAt(page, testInfo, 'kept-by-another-version', {
    subject: '#saved-states-dialog', box: '#saved-states-dialog', widths: 'as-is', oneLine: '.saved-state-meta, .saved-state-name, .btn',
  });
  expect(errors).toEqual([]);
});

test('a session file dropped on the page loads as the Session\'s Open… does: its dataset opens with it, its history beside', async ({ page }, testInfo) => {
  const errors = productErrors(page);
  const sample = id => `/?sampleCatalog=${encodeURIComponent(SAMPLE_CATALOG)}&dataset=${id}&acceptance=history-session-file-ci`;
  const pages = () => page.evaluate(() => window._cellucidState.getHighlightPages().map(each => each.name));
  await page.goto(sample(START.id), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(START.name, { timeout: 60_000 });
  await waitForHistory(page);
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().dispatch('highlight.page.create', { name: 'From a colleague' });
  });
  await openCollapsedPanels(page);
  const bytes = await saveSession(page, testInfo, 'colleague.cellucid-session');
  // Another dataset is shown, as a colleague's would be when the file arrives by email.
  await page.goto(sample(TRAJECTORY.id), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(TRAJECTORY.name, { timeout: 60_000 });
  await waitForHistory(page);
  expect(await pages()).not.toContain('From a colleague');
  await dragAndDrop(page, await createDrag(page, { files: [{ name: 'colleague.cellucid-session', base64: bytes.toString('base64') }] }));
  // Its dataset opens, then its history loads: no "open its dataset first", nothing refused.
  await expect(page.locator('#dataset-name')).toHaveText(START.name, { timeout: 60_000 });
  await expect.poll(() => messages(page), { timeout: 60_000 }).toContainEqual(expect.stringContaining(RESTORED));
  expect(await pages()).toContain('From a colleague');
  expect((await messages(page)).filter(text => /Cannot open|Open its dataset, then/.test(text))).toEqual([]);
  expect(errors).toEqual([]);
});

test('a format-3 session file is refused naming its version, and nothing changes', async ({ page }, testInfo) => {
  const errors = productErrors(page);
  await openDataset(page);
  const bytes = await saveSession(page, testInfo, 'current.cellucid-session');
  const before = await shownSteps(page);
  const format3 = Buffer.concat([Buffer.from('CELLUCID_SESSION/3\n'), bytes.subarray('CELLUCID_SESSION/5\n'.length)]);
  await loadSession(page, 'format3.cellucid-session', format3);
  await expect.poll(() => messages(page)).toContainEqual(expect.stringMatching(
    /^This is a Cellucid session file of format 3, and this version of Cellucid reads session format 5\. It was not opened\./,
  ));
  // Said once: the load's own progress said it, and the session controls, which log every failed load, do not
  // say it again.
  await expect.poll(() => errors.some(line => line.includes('Failed to load state'))).toBe(true);
  expect((await messages(page)).filter(message => message.includes('session file of format 3'))).toHaveLength(1);
  expect(await shownSteps(page)).toEqual(before);
  expect(errors.filter(line => !line.includes('session file of format 3'))).toEqual([]);
});

test('a file from a newer Cellucid with a part of the state this version lacks is restored but for that part, named', async ({ page }, testInfo) => {
  const errors = productErrors(page);
  await openDataset(page);
  await page.locator('#continuous-field').selectOption({ label: 'score' });
  await expect.poll(() => activeField(page)).toBe('score');
  await page.evaluate(() => window._cellucidHistories.current().reconcile());
  const saved = await shownSteps(page);
  const newer = await withStatePartThisVersionLacks(await saveSession(page, testInfo, 'mine.cellucid-session'));
  await openDataset(page);
  await loadSession(page, 'newer.cellucid-session', newer);
  await expect.poll(() => messages(page), { timeout: 60_000 }).toContainEqual(expect.stringMatching(
    /^Session restored but for 1 part\. A part of the state this version of Cellucid does not have \("holograms"\) is left out: it was saved by a newer version of Cellucid \(99\.0\.0\)\./,
  ));
  expect(await activeField(page)).toBe('score');
  expect((await shownSteps(page)).labels).toEqual(saved.labels);
  expect(await page.evaluate(() => [...window._cellucidHistories.current().active.steps.values()].some(step => step.touches.includes('holograms')))).toBe(false);
  // The notice is a warning, never "fully restored"; the console says it once as a warning, no error.
  expect(await messages(page)).not.toContainEqual(expect.stringContaining(RESTORED));
  expect(errors).toEqual([]);
});
