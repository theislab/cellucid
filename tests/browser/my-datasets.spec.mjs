/**
 * My datasets (Session › Open data; `app/library/my-datasets.js`,
 * `ui/modules/my-datasets/`): the datasets the person opened in this browser, kept in its IndexedDB (`cellucid-library`), most recently
 * opened first.
 *
 * - Links, a file of this computer and samples are listed as they open,
 *   whether the address named them or the person chose them. The menu offers the five most recent, the one open now
 *   marked and not offered again, then All…, which lists every one with the
 *   facts behind it.
 * - One click opens each again: a link, and a file through its kept handle
 *   where Chromium gives one (the browser asks for leave to read it inside
 *   the click); elsewhere the click opens File… and says which file to
 *   choose.
 * - Continue opens a dataset with its latest saved state, at once: its
 *   history is back, nothing is offered.
 * - Forget asks first in its row, says what goes and what stays; its saved
 *   states stay unless ticked.

 * - Keyboard alone, a phone's width, both themes.
 */
import { settleStyleTransitions } from './helpers/style-transitions.mjs';
import { expect, test } from './helpers/test.mjs';
import {
  H5AD,
  H5AD_PATH,
  LINKS,
  START,
  DEVELOPMENT,
  expectNoFailureAnnounced,
  expectSettledOn,
  openLink,
  openStarted,
} from './helpers/dataset-loading.mjs';
import { appUrl } from './helpers/origins.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { act } from './helpers/compute-rows.mjs';
import { answerPickers, pickWithFileItem } from './helpers/local-file-pickers.mjs';
import { datasetIdOf, listedDatasets } from './helpers/my-datasets.mjs';
import { openCollapsedPanels, openPhoneSheet } from './helpers/panels.mjs';
import { continueOffer as offerCard, expectStarted } from './helpers/start.mjs';
import { whenHistoryKept } from './helpers/state-history.mjs';

const H5AD_NAME = 'current-ui-smoke.h5ad';

const button = page => page.locator('#my-datasets-btn');
const menu = page => page.locator('#my-datasets-menu');
const items = page => menu(page).locator('[role="menuitem"]');
const dialog = page => page.locator('#my-datasets-dialog');
const rows = page => page.locator('#my-datasets-list .library-row');
const row = (page, name) => rows(page).filter({ has: page.locator('.library-row-name', { hasText: name }) });

/** Wait until the list names `names`, most recent first, and the menu has drawn it. */
async function expectListed(page, names) {
  await expect.poll(() => listedDatasets(page)).toEqual(names);
  await expect(button(page)).toBeVisible();
  // Drawn after the list is written: a menu opened before that keeps the order it opened with.
  await expect(items(page).locator('.open-menu-item-label')).toHaveText([...names.slice(0, 5), 'All…']);
}

async function chooseSample(page, target) {
  await page.locator('#dataset-select').selectOption(target.select);
  await expectSettledOn(page, target);
}

/** Open the menu: its items are `labels`. */
async function expectMenu(page, labels) {
  if (await menu(page).isHidden()) await button(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(items(page).locator('.open-menu-item-label')).toHaveText(labels);
}

async function closeMenu(page) {
  if (await menu(page).isVisible()) {
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeHidden();
  }
}

async function chooseFromMenu(page, name) {
  if (await menu(page).isHidden()) await button(page).click();
  await items(page).filter({ has: page.locator('.open-menu-item-label', { hasText: name }) }).click();
}

async function openAll(page) {
  if (await menu(page).isHidden()) await button(page).click();
  await items(page).filter({ hasText: 'All…' }).click();
  await expect(dialog(page)).toBeVisible();
}

/** The dataset's saved states (`listSavedStates`): kind and steps. */
function savedStatesOf(page, datasetId) {
  return page.evaluate(async id => {
    const { listSavedStates } = await import('/assets/js/app/history/autosave.js');
    return (await listSavedStates()).filter(state => state.dataset.id === id).map(state => ({ id: state.id, kind: state.kind, steps: state.steps }));
  }, datasetId);
}

/** Color by a categorical field not shown now and wait until the step is kept in this browser. */
async function takeAStep(page, datasetId) {
  // Its options name fields by index; '-1' is None.
  const field = await page.evaluate(() => {
    const select = document.getElementById('categorical-field');
    const option = [...select.options].find(candidate => candidate.value !== '-1' && candidate.value !== select.value);
    return option === undefined ? null : { value: option.value, key: option.textContent.trim() };
  });
  expect(field).not.toBeNull();
  await page.locator('#categorical-field').selectOption(field.value);
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null)).toBe(field.key);
  const key = field.key;
  await page.evaluate(() => window._cellucidHistories.current().reconcile());
  await whenHistoryKept(page);
  await expect.poll(async () => (await savedStatesOf(page, datasetId)).reduce((sum, state) => sum + state.steps, 0)).toBeGreaterThan(0);
  return key;
}

test('what was opened is listed, most recent first; the menu offers five of six; each opens again with one click; All… lists every one', async ({ page, browserName }) => {
  test.setTimeout(240_000);
  const handles = browserName === 'chromium';
  if (handles) await answerPickers(page, { name: H5AD_NAME, url: appUrl('/tests/browser/fixtures/current-ui-smoke.h5ad') });
  const errors = await openStarted(page);
  await openCollapsedPanels(page);
  // A sample the address named, and one chosen (none of the links' datasets: two places of one are one row).
  await chooseSample(page, DEVELOPMENT);
  await expectListed(page, [DEVELOPMENT.name, START.name]);
  await openLink(page, LINKS.forms);
  await openLink(page, LINKS.mapping);
  await openLink(page, LINKS.currentUi);
  if (handles) {
    await pickWithFileItem(page);
  } else {
    await page.locator('#user-data-open-btn').click();
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#user-data-file-item').click();
    await (await chooser).setFiles(H5AD_PATH);
  }
  await expectSettledOn(page, H5AD);
  const order = [H5AD.name, LINKS.currentUi.name, LINKS.mapping.name, LINKS.forms.name, DEVELOPMENT.name, START.name];
  await expectListed(page, order);

  // The button names the dataset open now; the menu: the five most recent, then All….
  await expect(button(page)).toHaveText(H5AD.name);
  await expectMenu(page, [...order.slice(0, 5), 'All…']);
  await expect(items(page).first()).toHaveAttribute('aria-disabled', 'true');
  await expect(items(page).first().locator('.open-menu-item-hint')).toHaveText(handles ? 'File · open now' : 'File · choose it again');
  await expect(items(page).nth(1).locator('.open-menu-item-hint')).toHaveText(/^Link · 127\.0\.0\.1:\d+ · (just now|\d+ minutes? ago)$/);
  await expect(items(page).nth(4).locator('.open-menu-item-hint')).toHaveText(/^Sample · (just now|\d+ minutes? ago)$/);
  await expect(items(page).last().locator('.open-menu-item-hint')).toHaveText('6 datasets');
  // The one open now is not opened again (a click on it only closes the menu).
  await items(page).first().dispatchEvent('click');
  await expect(menu(page)).toBeHidden();
  await expectSettledOn(page, H5AD);

  // One click each: two links, the file.
  await chooseFromMenu(page, LINKS.mapping.name);
  await expectSettledOn(page, LINKS.mapping);
  await expectListed(page, [LINKS.mapping.name, H5AD.name, LINKS.currentUi.name, LINKS.forms.name, DEVELOPMENT.name, START.name]);
  await chooseFromMenu(page, LINKS.currentUi.name);
  await expectSettledOn(page, LINKS.currentUi);
  await expect(page.locator('#data-address')).toHaveValue(LINKS.currentUi.url);
  if (handles) {
    await chooseFromMenu(page, H5AD.name);
    await expectSettledOn(page, H5AD);
    // Opened in this page, the file may be read without asking.
    expect(await page.evaluate(() => window.__reopenAsked)).toEqual([]);
  } else {
    // No handle in this browser: the click opens the browser's file dialog.
    const chooser = page.waitForEvent('filechooser');
    await chooseFromMenu(page, H5AD.name);
    await (await chooser).setFiles(H5AD_PATH);
    await expectSettledOn(page, H5AD);
  }

  // All…: every one, with the facts behind it.
  await openAll(page);
  await expect(rows(page)).toHaveCount(6);
  await expect(rows(page).locator('.library-row-name')).toHaveText([H5AD.name, LINKS.currentUi.name, LINKS.mapping.name, LINKS.forms.name, DEVELOPMENT.name, START.name]);
  await expect(page.locator('#my-datasets-dialog-status')).toHaveText('6 datasets, most recently opened first.');
  await expect(row(page, H5AD.name)).toHaveAttribute('data-current', 'true');
  await expect(row(page, H5AD.name).locator('[data-library-action="open"]')).toBeDisabled();
  const link = row(page, LINKS.currentUi.name);
  await expect(link.locator('.history-badge')).toHaveText('Link');
  await expect(link.locator('.library-row-meta')).toHaveText(/^h5ad file · 120 cells · [\d,]+ genes?$/);
  const toggle = link.locator('[data-library-action="details"]');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const facts = link.locator('.library-row-details dl');
  // What is stored of it (downloaded parts) follows, when this browser keeps any.
  await expect.poll(async () => (await facts.locator('dt').allTextContents()).slice(0, 10))
    .toEqual(['Source', 'Address', 'Opens', 'Format', 'Size', 'Cells', 'Genes', 'Last opened', 'First opened', 'Saved states']);
  await expect(facts.locator('dt:text-is("Address") + dd')).toHaveText(LINKS.currentUi.url);
  await expect(facts.locator('dt:text-is("Opens") + dd')).toHaveText('With one click');
  await expect(facts.locator('dt:text-is("Format") + dd')).toHaveText('AnnData, h5ad file');
  await expect(facts.locator('dt:text-is("Cells") + dd')).toHaveText('Every cell (120)');
  // Opened from the bar, then again from the menu.
  await expect(facts.locator('dt:text-is("Last opened") + dd')).toHaveText(/\(2 times in all\)$/);
  const file = row(page, H5AD.name);
  await file.locator('[data-library-action="details"]').click();
  await expect(file.locator('dt:text-is("Source") + dd')).toHaveText('File on this computer');
  await expect(file.locator('dt:text-is("Name") + dd')).toHaveText(H5AD_NAME);
  await expect(file.locator('dt:text-is("Opens") + dd')).toHaveText(handles
    ? 'With one click; the browser may ask to read it first'
    : 'Choose it again with File… in Session › Open data');
  // The filter narrows by name.
  await page.locator('#my-datasets-filter').fill('current');
  await expect(rows(page)).toHaveCount(2);
  await expect(page.locator('#my-datasets-dialog-status')).toHaveText('2 of 6 datasets match "current".');
  await page.locator('#my-datasets-filter').fill('');
  // A dataset past the menu's five opens from its row.
  await row(page, START.name).locator('[data-library-action="open"]').click();
  await expect(dialog(page)).toBeHidden();
  await expectSettledOn(page, START);
  await expectListed(page, [START.name, H5AD.name, LINKS.currentUi.name, LINKS.mapping.name, LINKS.forms.name, DEVELOPMENT.name]);
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

test('a file reopened after a reload: the click asks the browser for leave to read it, inside the click', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium gives a page handles of the files it opens (the test above covers choosing it again)');
  await answerPickers(page, { name: H5AD_NAME, url: appUrl('/tests/browser/fixtures/current-ui-smoke.h5ad') });
  const errors = await openStarted(page);
  await pickWithFileItem(page);
  await expectSettledOn(page, H5AD);
  await expectListed(page, [H5AD.name, START.name]);
  // The handle is what the page after the reload reopens the file by.
  await expect.poll(() => page.evaluate(async () => (await (await import('/assets/js/app/library/local-file-handles.js')).listLocalFiles()).length)).toBe(1);
  await chooseSample(page, START);
  // A new browser session: leave to read the file is asked again.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expectSettledOn(page, START);
  await openCollapsedPanels(page);
  await chooseFromMenu(page, H5AD.name);
  await expectSettledOn(page, H5AD);
  expect(await page.evaluate(() => window.__reopenAsked)).toEqual([{ mode: 'read', inClick: true }]);
  await expectNoFailureAnnounced(page);
  expect(errors).toEqual([]);
});

test.describe('the list', () => {
  const { forms, formsZip, currentUi, outliers } = LINKS;

  test('Continue opens a dataset with its latest saved state at once: its history is back, nothing is offered', async ({ page }) => {
    const errors = await openStarted(page);
    await openCollapsedPanels(page);
    await openLink(page, forms);
    const formsId = await datasetIdOf(page, forms.name);
    const key = await takeAStep(page, formsId);
    const steps = await page.evaluate(() => window._cellucidHistories.current().active.steps.size);
    const [kept] = (await savedStatesOf(page, formsId)).filter(state => state.kind === 'autosave');
    await openLink(page, currentUi);
    await expect(offerCard(page)).toHaveCount(0);

    await openAll(page);
    const first = row(page, forms.name);
    await expect(first.locator('.library-row-meta')).toContainText('1 saved state');
    const resume = first.locator('[data-library-action="continue"]');
    await expect(resume).toBeEnabled();
    await expect(resume).toHaveAttribute('aria-label', /^Continue .+ where you left off: its latest saved state, \d+ steps? from /);
    // The dataset shown has no other saved state to continue into.
    await expect(row(page, currentUi.name).locator('[data-library-action="continue"]')).toBeDisabled();
    await resume.click();
    await expect(dialog(page)).toBeHidden();
    await expectSettledOn(page, forms);
    await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null), { timeout: 60_000 }).toBe(key);
    await expect.poll(() => page.evaluate(() => window._cellucidHistories.current()?.active?.steps.size ?? 0)).toBe(steps);
    // Continued, not offered: and the same saved state is written into.
    await expect(offerCard(page)).toHaveCount(0);
    expect((await savedStatesOf(page, formsId)).filter(state => state.kind === 'autosave').map(state => state.id)).toEqual([kept.id]);
    await expectNoFailureAnnounced(page);
    expect(errors).toEqual([]);
  });

  test('one dataset opened from two places is one row: Open takes the last, the other has an Open of its own, and the saved states are of both', async ({ page }) => {
    const errors = await openStarted(page);
    await openCollapsedPanels(page);
    for (const place of [forms, formsZip]) {
      await openLink(page, place);
      await takeAStep(page, await datasetIdOf(page, place.name));
    }
    await expectListed(page, [formsZip.name, START.name]);
    await openLink(page, currentUi);
    await openAll(page);
    const both = row(page, formsZip.name);
    await expect(both.locator('.history-badge')).toHaveText('2 places');
    await expect(both.locator('.library-row-meta')).toContainText(/ · 2 saved states$/);
    await both.locator('[data-library-action="details"]').click();
    const place = both.locator('.library-row-place');
    await expect(place).toHaveCount(1);
    await expect(place.locator('span')).toHaveText(/^Also opens from .+ · forms-h5ad\.h5ad · opened just now$/);
    await place.locator('[data-library-action="open-place"]').click();
    await expect(dialog(page)).toBeHidden();
    await expectSettledOn(page, forms);
    await expect(page.locator('#data-address')).toHaveValue(forms.url);
    await expectListed(page, [forms.name, currentUi.name, START.name]);
    expect(errors).toEqual([]);
  });

  test('Forget asks in its row and says what goes; saved states stay unless ticked', async ({ page }) => {
    const errors = await openStarted(page);
    await openCollapsedPanels(page);
    await openLink(page, outliers);
    const outliersId = await datasetIdOf(page, outliers.name);
    await takeAStep(page, outliersId);
    await openLink(page, forms);
    await expectListed(page, [forms.name, outliers.name, START.name]);
    const before = await savedStatesOf(page, outliersId);
    expect(before.length).toBeGreaterThan(0);

    await openAll(page);
    const other = row(page, outliers.name);
    await other.locator('[data-library-action="forget"]').click();
    const confirm = other.locator('.library-row-confirm');
    await expect(confirm).toBeVisible();
    await expect(confirm.locator('.library-row-question')).toHaveText(`Forget ${outliers.name}?`);
    await expect(confirm.locator('.field-help')).toHaveText('It leaves My datasets. Its saved states and stored data stay.');
    const also = confirm.locator('[data-library-also]');
    await expect(also).not.toBeChecked();
    await expect(confirm.locator('label')).toHaveText(new RegExp(`^Also delete its ${before.length} saved states? \\(`));
    // Keep: nothing changes, the focus is back on Forget.
    await expect(confirm.locator('[data-library-action="keep"]')).toBeFocused();
    await confirm.locator('[data-library-action="keep"]').click();
    await expect(confirm).toBeHidden();
    await expect(other.locator('[data-library-action="forget"]')).toBeFocused();
    // Forget, unticked: off the list, its saved states kept.
    await other.locator('[data-library-action="forget"]').click();
    await confirm.locator('[data-library-action="forget-confirmed"]').click();
    await expect(page.locator('#my-datasets-dialog-status')).toHaveText(`Forgot ${outliers.name}.`);
    await expect(rows(page)).toHaveCount(2);
    expect(await savedStatesOf(page, outliersId)).toEqual(before);
    await expect.poll(() => listedDatasets(page)).toEqual([forms.name, START.name]);
    await expect(dialog(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.getElementById('my-datasets-dialog').contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();

    // Opened again, it is listed again; forgotten with its saved states ticked, they go too.
    await openLink(page, outliers);
    await openLink(page, forms);
    await expectListed(page, [forms.name, outliers.name, START.name]);
    await openAll(page);
    await row(page, outliers.name).locator('[data-library-action="forget"]').click();
    await row(page, outliers.name).locator('[data-library-also]').check();
    await row(page, outliers.name).locator('[data-library-action="forget-confirmed"]').click();
    await expect(page.locator('#my-datasets-dialog-status')).toHaveText(new RegExp(`^Forgot ${outliers.name}\\. Deleted \\d+ saved states?\\.$`));
    await expect.poll(() => savedStatesOf(page, outliersId)).toEqual([]);
    await expect.poll(() => listedDatasets(page)).toEqual([forms.name, START.name]);
    await expectNoFailureAnnounced(page);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('the Stored dialog counts My datasets in one row, shows it in its own dialog, and Remove forgets the list', async ({ page }) => {
    const errors = await openStarted(page);
    await openCollapsedPanels(page);
    await openLink(page, forms);
    await openLink(page, currentUi);
    await expectListed(page, [currentUi.name, forms.name, START.name]);
    // A saved state makes the Stored row show.
    await page.evaluate(() => window._cellucidHistories.savedStates.saveAs('Probe'));
    const manage = page.locator('#kept-stores-manage-btn');
    await expect(manage).toBeVisible();
    await manage.click();
    const library = page.locator('#kept-stores-dialog .kept-library');
    await expect(library.locator('.kept-dataset-name')).toHaveText('My datasets');
    await expect(library.locator('.kept-dataset-facts')).toHaveText('3 datasets opened in this browser');
    // Listed in its own dialog, never twice: no row of its datasets here.
    await expect(library.locator('[data-item-id]')).toHaveCount(0);
    await expect(page.locator('#kept-stores-dialog .kept-local-files')).toHaveCount(0);
    await library.getByRole('button', { name: 'Show My datasets' }).click();
    await expect(page.locator('#kept-stores-dialog')).toBeHidden();
    await expect(dialog(page)).toBeVisible();
    await expect(rows(page)).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(manage).toBeFocused();
    await manage.click();
    await library.getByRole('button', { name: 'Forget every dataset of My datasets' }).click();
    // Nothing makes the list again: it goes once the question is answered.
    const question = page.getByRole('dialog', { name: 'Remove My datasets?' });
    await expect(question).toContainText('the list of 3 datasets you opened, not the files');
    await question.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.locator('#kept-stores-status')).toHaveText('Forgot 3 datasets of My datasets.');
    await expect(library).toHaveCount(0);
    await expect.poll(() => listedDatasets(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('#kept-stores-dialog')).toBeHidden();
    // Still shown, empty: its menu offers All… alone, for Import….
    await expect(page.locator('#my-datasets-block')).toBeVisible();
    await expectMenu(page, ['All…']);
    await closeMenu(page);
    expect(errors).toEqual([]);
  });
});

test('keyboard alone: the menu opens, moves and chooses; All… opens, its rows open their facts; Escape gives the focus back', async ({ page, browserName }) => {
  // WebKit's Tab skips buttons unless Option is held (Safari's own setting).
  const tab = tabKey(browserName);
  const errors = await openStarted(page);
  await openCollapsedPanels(page);
  await openLink(page, LINKS.forms);
  await openLink(page, LINKS.currentUi);
  await expectListed(page, [LINKS.currentUi.name, LINKS.forms.name, START.name]);
  await button(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu(page)).toBeVisible();
  // It opens on the first dataset that can be chosen; the one open now, listed first and not offered, is reached too.
  await expect(items(page).nth(1)).toBeFocused();
  await expect(items(page).nth(1)).toContainText(LINKS.forms.name);
  await page.keyboard.press('ArrowUp');
  await expect(items(page).first()).toBeFocused();
  await expect(items(page).first()).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(items(page).nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  await expectSettledOn(page, LINKS.forms);

  await button(page).focus();
  await page.keyboard.press('ArrowUp');
  await expect(items(page).last()).toBeFocused();
  await expect(items(page).last()).toContainText('All…');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  // The rows are drawn from what this browser keeps, after the dialog opens.
  await expect(rows(page)).toHaveCount(3);
  // Tab reaches the filter, Export… and Import…, then each row's name, Open, Continue and Forget.
  await page.locator('#my-datasets-filter').focus();
  await page.keyboard.press(tab);
  await expect(page.locator('#my-datasets-export-btn')).toBeFocused();
  await page.keyboard.press(tab);
  await expect(page.locator('#my-datasets-import-btn')).toBeFocused();
  await page.keyboard.press(tab);
  const first = rows(page).first().locator('[data-library-action="details"]');
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-expanded', 'true');
  await expect(rows(page).first().locator('.library-row-details')).toBeVisible();
  // Then its first action the person can take (the open dataset's Open is not one).
  await page.keyboard.press(tab);
  await expect.poll(() => page.evaluate(() => {
    const active = document.activeElement;
    return active?.closest('.library-row') === document.querySelector('#my-datasets-list .library-row') ? active.dataset.libraryAction : null;
  })).toMatch(/^(continue|forget)$/);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(button(page)).toBeFocused();

  // The list changes elsewhere while the menu is open: what is forgotten goes from it at once, and the keys go on from where they were.
  await expectListed(page, [LINKS.forms.name, LINKS.currentUi.name, START.name]);
  await page.keyboard.press('ArrowDown');
  await expect(items(page).nth(1)).toBeFocused();
  await act(page, 'my-datasets.forget', { name: START.name });
  await expect(items(page).locator('.open-menu-item-label')).toHaveText([LINKS.forms.name, LINKS.currentUi.name, 'All…']);
  await expect(items(page).nth(1)).toBeFocused();
  await act(page, 'my-datasets.forget', { name: LINKS.currentUi.name });
  await expect(items(page).locator('.open-menu-item-label')).toHaveText([LINKS.forms.name, 'All…']);
  await expect(items(page).last()).toBeFocused();
  const [opened, opener] = await Promise.all([menu(page).boundingBox(), button(page).boundingBox()]);
  const gap = opened.y >= opener.y ? opened.y - (opener.y + opener.height) : opener.y - (opened.y + opened.height);
  expect(gap, 'a shorter menu still stands at its button').toBeLessThan(8);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  expect(errors).toEqual([]);
});

test('at a phone\'s width, in the light theme and the dark: All… fits, its rows read, nothing scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openStarted(page);
  await openPhoneSheet(page);
  await openCollapsedPanels(page);
  await openLink(page, LINKS.forms);
  await openLink(page, LINKS.currentUi);
  await expectListed(page, [LINKS.currentUi.name, LINKS.forms.name, START.name]);
  for (const theme of ['light', 'dark']) {
    await test.step(`at a phone's width, in the ${theme} theme: All… fits, its rows read, nothing scrolls sideways`, async () => {
      await page.locator('#theme-select').selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await settleStyleTransitions(page);
      await button(page).scrollIntoViewIfNeeded();
      await expectMenu(page, [LINKS.currentUi.name, LINKS.forms.name, START.name, 'All…']);
      const menuBox = await menu(page).boundingBox();
      expect(menuBox.x).toBeGreaterThanOrEqual(0);
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(390);
      await items(page).last().click();
      await expect(dialog(page)).toBeVisible();
      const box = await dialog(page).boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      // The rows shown on opening are the last read's; the list is measured once it holds this opening's read.
      await expect(page.locator('#my-datasets-list')).not.toHaveAttribute('aria-busy', /./);
      // Nothing scrolls sideways, and three rows need no scrolling at all: every row is whole.
      await expect.poll(() => page.evaluate(() => {
        const element = document.getElementById('my-datasets-dialog');
        const list = document.getElementById('my-datasets-list');
        return {
          sideways: element.scrollWidth - element.clientWidth,
          dialog: element.scrollHeight - element.clientHeight,
          list: list.scrollHeight - list.clientHeight,
        };
      })).toEqual({ sideways: 0, dialog: 0, list: 0 });
      // A phone's row: the actions under the name, inside the row. Both are read from one row at
      // once: the list draws its rows again whenever what it lists changes (an autosave lands).
      const row = await page.evaluate(() => {
        const first = document.querySelector('#my-datasets-list .library-row');
        const box = selector => {
          const { top, bottom, right } = first.querySelector(selector).getBoundingClientRect();
          return { top, bottom, right };
        };
        return { toggle: box('.library-row-toggle'), actions: box('.library-row-actions') };
      });
      expect(row.actions.top).toBeGreaterThanOrEqual(row.toggle.bottom - 1);
      expect(row.actions.right).toBeLessThanOrEqual(box.x + box.width);
      // The theme's own colors, from its tokens.
      const colors = await page.evaluate(() => {
        const probe = document.createElement('div');
        document.body.append(probe);
        const resolve = token => {
          probe.style.color = `var(${token})`;
          return getComputedStyle(probe).color;
        };
        const name = document.querySelector('#my-datasets-list .library-row-name');
        const rowElement = document.querySelector('#my-datasets-list .library-row');
        const out = {
          text: getComputedStyle(name).color,
          textToken: resolve('--color-text-primary'),
          surface: getComputedStyle(rowElement).backgroundColor,
          surfaceToken: resolve('--color-surface-elevated'),
        };
        probe.remove();
        return out;
      });
      expect(colors.text).toBe(colors.textToken);
      expect(colors.surface).toBe(colors.surfaceToken);
      expect(colors.text).not.toBe(colors.surface);
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toBeHidden();
    });
  }
  expect(errors).toEqual([]);
});
