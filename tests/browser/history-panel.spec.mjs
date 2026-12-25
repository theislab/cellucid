/**
 * The State panel on the page's own history with the
 * page's own actions (`helpers/state-history.mjs`): steps as rows, Undo and
 * Redo from the buttons, a branch made by acting after going back (the stub
 * where the steps left part, the undone ones kept), a group from a
 * Shift-selection and Ctrl/⌘+G, the recording paused and resumed with the
 * Keep / Discard / Cancel card before going back, and the branch picker.
 * Every state change is the page's own; every history operation is the
 * panel's dispatch of a `history.*` action. A stale step offers Run again
 * only when its action brings the result up to date (`rerun`): a highlight
 * then takes the cells the view shows now, and is no longer stale.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openPhoneSheet } from './helpers/panels.mjs';
import { takeSteps, turnedCamera, waitForHistory } from './helpers/state-history.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-panel`;
const CELL_TYPE = Object.freeze({ source: 'obs', key: 'cell_type' });
const SCORE = Object.freeze({ source: 'obs', key: 'score' });
const hide = categories => ['filter.category.visibility', { field: CELL_TYPE, categories, visible: false }];
const show = categories => ['filter.category.visibility', { field: CELL_TYPE, categories, visible: true }];

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function open(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openPhoneSheet(page);
  await waitForHistory(page);
  await page.locator('#state-section').evaluate(section => { section.open = true; });
  await page.locator('#history-block').scrollIntoViewIfNeeded();
}

/** The history in use as plain facts. */
function facts(page) {
  return page.evaluate(async () => {
    const history = window._cellucidHistories.current();
    await history.idle();
    const t = history.active;
    return { head: t.headId, steps: t.steps.size, branches: t.branches.size, groups: t.groups.size, active: t.activeBranch, paused: t.paused !== null };
  });
}

const labels = page => page.locator('#history-graph .hg-label').allTextContents();
const row = (page, label) => page.locator('#history-graph .hg-row', { has: page.locator('.hg-label', { hasText: new RegExp(`^${label}$`) }) });

test('steps, undo and redo, a branch made by acting after going back, a group, the recording paused and resumed', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);
  await expect(page.locator('#history-status')).toContainText('Every change you make appears here');
  // The fixture opens colored by cell_type (its first coloring, part of "Opened"): color by score is a step.
  await expect(page.locator('#categorical-field option:checked')).toHaveText('cell_type');
  await takeSteps(page, [['color.by', { field: SCORE }], hide(['alpha']), hide(['beta']), hide(['gamma'])]);
  await expect.poll(() => labels(page)).toEqual(['Opened', 'Color: score', 'Hid alpha', 'Hid beta', 'Hid gamma']);
  await expect(page.locator('#history-status')).toHaveText('4 steps');

  await page.locator('#history-undo-btn').click();
  await expect.poll(async () => (await facts(page)).head).toBe('s3');
  await expect(page.locator('#history-status')).toHaveText('4 steps · 1 undone');
  await page.locator('#history-redo-btn').click();
  await expect.poll(async () => (await facts(page)).head).toBe('s4');

  // A click selects; a double-click shows; acting there starts a branch, and Main stays as a stub.
  await row(page, 'Hid alpha').click();
  expect((await facts(page)).head).toBe('s4');
  await row(page, 'Hid alpha').locator('.hg-line').dblclick();
  await expect.poll(async () => (await facts(page)).head).toBe('s2');
  await takeSteps(page, [hide(['gamma'])]);
  await expect.poll(async () => (await facts(page)).branches).toBe(2);
  await expect(page.locator('#history-graph .hg-row[data-kind="fork"]')).toHaveCount(1);
  await expect(page.locator('#history-graph .hg-row[data-kind="fork"] .hg-label')).toHaveText('Main');
  await expect(page.locator('#history-branch-btn')).toContainText('Branch 1');

  // Group the first two steps: Shift+click, then Ctrl/⌘+G.
  await row(page, 'Color: score').click();
  await row(page, 'Hid alpha').click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+g');
  await page.locator('dialog.confirm-dialog .confirm-dialog-textarea').fill('QC');
  await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Group', exact: true }).click();
  await expect.poll(async () => (await facts(page)).groups).toBe(1);
  await expect(row(page, 'QC')).toHaveAttribute('data-kind', 'group');

  // Paused: a change applies without a step; going back asks first; Keep makes it one step.
  await page.locator('#history-recording').click();
  await expect.poll(async () => (await facts(page)).paused).toBe(true);
  const before = await facts(page);
  await takeSteps(page, [show(['alpha'])]);
  expect((await facts(page)).steps).toBe(before.steps);
  await page.locator('#history-undo-btn').click();
  const ask = page.locator('dialog.confirm-dialog');
  await expect(page.locator('.confirm-dialog h2')).toHaveText('Keep your changes first?');
  await ask.getByRole('button', { name: 'Keep and go' }).click();
  await expect.poll(async () => (await facts(page)).steps).toBe(before.steps + 1);
  await page.locator('#history-recording').click();
  await expect.poll(async () => (await facts(page)).paused).toBe(false);
  await expect(page.locator('#history-graph .hg-label', { hasText: /^While paused: / })).toHaveCount(1);

  await test.step('Save script (.py): the cells hidden on the branch shown are a condition of the file saved', async () => {
    await page.locator('#history-menu-btn').click();
    const saving = page.waitForEvent('download');
    await page.locator('#history-menu [data-history-command="script-file"]').click();
    const saved = await saving;
    // WebKit on Linux names a download with underscores in place of its spaces.
    expect(saved.suggestedFilename()).toMatch(/[ _]Branch[ _]1[ _]script\.py$/);
    const text = await readFile(await saved.path(), 'utf8');
    expect(text).toMatch(/^adata = whole\[~whole\.obs\["cell_type"\]\.isin\(\["alpha", "gamma"\]\)\]\.copy\(\)/m);
  });
  expect(errors).toEqual([]);
});

test('the History ⋯ menu shows whole above the page, wherever its section ends, and goes back in place when it closes', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);
  await takeSteps(page, [['color.by', { field: SCORE }], hide(['alpha']), hide(['beta']), hide(['gamma'])]);
  await expect(page.locator('#history-status')).toHaveText('4 steps');
  await waitForPageAtRest(page);
  const button = page.locator('#history-menu-btn');
  await expect(button).toBeEnabled();
  // The section's last row at the bottom of the sidebar: a menu inside it would overflow the section.
  await page.locator('#state-section').evaluate(section => section.scrollIntoView({ block: 'end' }));
  await button.click();
  const menu = page.locator('#history-menu');
  await expect(menu).toBeVisible();
  const items = menu.getByRole('menuitem');
  const count = await items.count();
  expect(count).toBeGreaterThan(3);
  const expectEveryItemShownWhole = async () => {
    for (let index = 0; index < count; index++) {
      const item = items.nth(index);
      if (!await item.isVisible()) continue;
      // What a press at the item's center reaches is the item: nothing clips or covers it.
      const reached = await item.evaluate(element => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return element.contains(hit) && box.bottom <= window.innerHeight && box.top >= 0;
      });
      expect(reached, `${await item.textContent()} is shown whole`).toBe(true);
    }
  };
  await expectEveryItemShownWhole();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
  expect(await menu.evaluate(element => element.parentElement?.classList.contains('history-menu')), 'back in place').toBe(true);
  // Opened from the keyboard: a scroll event that did not move the button (as
  // the one of focusing it, told a frame later) leaves it open; a scroll that
  // moves the button closes it. The button in the middle of the sidebar, the
  // mouse away from it: the person is at the button alone.
  await button.evaluate(element => element.scrollIntoView({ block: 'center' }));
  const sidebar = await page.locator('#sidebar').boundingBox();
  const viewport = page.viewportSize();
  await page.mouse.move(sidebar.x > viewport.width / 2 ? 20 : viewport.width - 20, viewport.height / 2);
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  // The sidebar's scroller: the nearest box holding the button that scrolls.
  const scroller = await button.evaluateHandle(element => {
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (/(auto|scroll)/.test(style.overflowY) && node.scrollTop > 0) return node;
    }
    return null;
  });
  expect(await scroller.evaluate(node => node !== null), 'the sidebar is scrolled').toBe(true);
  await scroller.evaluate(node => node.dispatchEvent(new Event('scroll')));
  await expect(menu).toBeVisible();
  // The page above the button moves it with no scroll, and only then is the
  // scroll of focusing the button told (here in one task, before the
  // sidebar takes the move back; where nothing keeps the button in place, at
  // the next rendering update): nothing was scrolled since the menu opened,
  // and it stays open.
  await scroller.evaluate((node, section) => {
    const before = node.scrollTop;
    const filling = document.createElement('div');
    filling.className = 'spec-filling';
    filling.style.height = '40px';
    section.prepend(filling);
    if (node.scrollTop !== before) throw new Error('the page under the button scrolled');
    node.dispatchEvent(new Event('scroll'));
  }, await page.locator('#session-section').elementHandle());
  await expect(menu).toBeVisible();
  // The panel above the button fills in while its menu is open: the sidebar
  // keeps the button, and so its menu, where they are
  // (`ui/core/sidebar-anchor.js`; the focus is in the menu, above the page).
  const buttonTop = () => button.evaluate(element => element.getBoundingClientRect().top);
  const top = await buttonTop();
  await page.evaluate(() => {
    const filling = document.createElement('div');
    filling.className = 'spec-filling';
    filling.style.height = '40px';
    document.getElementById('history-block').before(filling);
  });
  expect(await buttonTop()).toBe(top);
  await expect(menu).toBeVisible();
  // A filling of a fractional height (a panel's line at a fractional line
  // height): a scroll offset is a whole pixel, so the sidebar scrolls to the
  // nearest one and carries the half pixel left into the next move. The
  // menu follows its button through that scroll, which is the sidebar's
  // own (placed again for the button's new place, measured in
  // `tests/sidebar-anchor.test.mjs`), and stays open, every item shown
  // whole; a second such filling puts the button back exactly where it was.
  for (const [filled, expected] of [[1, top - 0.5], [2, top]]) {
    await page.evaluate(async () => {
      const filling = document.createElement('div');
      filling.className = 'spec-filling';
      filling.style.height = '40.5px';
      document.getElementById('history-block').before(filling);
      // The sidebar's scroll is told at the next rendering update.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    expect(await buttonTop(), `the button after ${filled} fractional filling(s)`).toBe(expected);
    await expect(menu).toBeVisible();
    await expectEveryItemShownWhole();
  }
  await scroller.evaluate(node => { node.scrollTop -= 40; });
  await expect(menu).toBeHidden();
  await page.evaluate(() => {
    for (const filling of document.querySelectorAll('.spec-filling')) filling.remove();
  });
  expect(errors).toEqual([]);
});

test('the History ⋯ menu by the keyboard: an item that cannot be used is reached and says why, and the menu opened right after a step with its button out of view stays open', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);
  await expect(page.locator('#history-status')).toContainText('Every change you make appears here');
  const button = page.locator('#history-menu-btn');
  const menu = page.locator('#history-menu');
  await expect(button).toBeEnabled();
  const focusedLabel = () => page.evaluate(() => document.activeElement?.closest('[role="menuitem"]')?.querySelector('.open-menu-item-label')?.textContent ?? null);

  // A history with no steps: Enter opens the menu on its first item that can be used.
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await expect.poll(focusedLabel).toBe('Branch map…');
  const tour = menu.getByRole('menuitem', { name: 'Play as a tour' });
  await expect(tour).toHaveAttribute('aria-disabled', 'true');
  await expect(tour).toHaveAttribute('title', 'The history has no steps yet.');
  // The arrows reach every item listed, those that cannot be used too, and wrap.
  const listed = await menu.locator('[role="menuitem"]:visible .open-menu-item-label').allTextContents();
  expect(listed.length).toBeGreaterThan(5);
  const reached = [];
  for (let at = 0; at < listed.length; at++) {
    reached.push(await focusedLabel());
    await page.keyboard.press('ArrowDown');
  }
  const start = listed.indexOf('Branch map…');
  expect(reached, 'each listed item in turn').toEqual([...listed.slice(start), ...listed.slice(0, start)]);
  // Choosing an item that cannot be used does nothing: the menu stays open, on it.
  await tour.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await expect.poll(focusedLabel).toBe('Play as a tour');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();

  // The first step taken and the menu opened in the same task, before the panel's next frame (a key pressed
  // while the page is busy): the menu and the buttons say the history as it is, not as it was drawn.
  const sameTask = await page.evaluate(async step => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().dispatch(...step);
    const undo = document.getElementById('history-undo-btn');
    const undoNow = { disabled: undo.disabled, label: undo.getAttribute('aria-label') };
    const more = document.getElementById('history-menu-btn');
    more.focus();
    more.click();
    const item = document.querySelector('#history-menu [data-history-command="tour"]');
    return {
      steps: window._cellucidHistories.current().active.steps.size,
      undo: undoNow,
      tour: { disabled: item.getAttribute('aria-disabled'), title: item.title },
      focused: document.activeElement?.closest('[role="menuitem"]')?.dataset.historyCommand ?? document.activeElement?.id ?? null,
    };
  }, hide(['beta']));
  expect(sameTask.steps, 'the opening and the step').toBe(2);
  expect(sameTask.undo.disabled, 'Undo can undo the step').toBe(false);
  expect(sameTask.undo.label).toMatch(/^Undo “.+” \(/);
  expect(sameTask.tour.disabled, `the tour item can be used (${sameTask.tour.title})`).toBeNull();
  expect(sameTask.focused, 'the menu opens on its first item that can be used').toBe('tour');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  // A step taken, the sidebar scrolled so the button is out of view, then the button focused and Enter at once
  // (the browser reveals the focused button; WebKit after the layout the step left): the menu opens and stays.
  await takeSteps(page, [hide(['alpha'])]);
  // The button 100 px under the sidebar's lower edge: its nearest box that scrolls, scrolled.
  const outOfView = await button.evaluate(element => {
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) {
        node.scrollTop += element.getBoundingClientRect().top - (node.getBoundingClientRect().bottom + 100);
        break;
      }
    }
    return element.getBoundingClientRect().top > window.innerHeight;
  });
  expect(outOfView, 'the button is out of view').toBe(true);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  // Past the rendering updates in which a scroll is told (before the frame's callbacks).
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(menu).toBeVisible();
  await expect.poll(focusedLabel).toBe('Play as a tour');
  const shown = await button.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= window.innerHeight;
  });
  expect(shown, 'the button is in view, its menu under it').toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  expect(errors).toEqual([]);
});

test('choosing the field the view is colored by again keeps its legend: no element is built again or detached', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);
  await expect(page.locator('#categorical-field option:checked')).toHaveText('cell_type');
  await expect(page.locator('#legend .legend-item')).toHaveCount(3);
  await waitForPageAtRest(page);
  /**
   * Choose `label` in `select` again, the field the view is colored by: every
   * element of the legend is marked first, and every one it lets go of is
   * counted until the page is at rest.
   */
  const chooseAgain = async (select, label) => {
    await page.evaluate(() => {
      const legend = document.getElementById('legend');
      for (const element of legend.querySelectorAll('*')) element.dataset.specKept = 'true';
      window.__specLegendLetGo = 0;
      window.__specCountLetGo = records => {
        for (const record of records) window.__specLegendLetGo += [...record.removedNodes].filter(node => node.nodeType === 1).length;
      };
      window.__specLegendWatch = new MutationObserver(records => window.__specCountLetGo(records));
      window.__specLegendWatch.observe(legend, { childList: true, subtree: true });
    });
    await page.locator(select).selectOption({ label });
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    return page.evaluate(() => {
      window.__specCountLetGo(window.__specLegendWatch.takeRecords());
      window.__specLegendWatch.disconnect();
      const elements = [...document.querySelectorAll('#legend *')];
      return { elements: elements.length > 0, unmarked: elements.filter(element => element.dataset.specKept !== 'true').length, letGo: window.__specLegendLetGo };
    });
  };
  expect(await chooseAgain('#categorical-field', 'cell_type'), 'the categorical legend: the same elements, none let go')
    .toEqual({ elements: true, unmarked: 0, letGo: 0 });
  // A continuous field, chosen again: its color scale, switches and range stay too.
  await takeSteps(page, [['color.by', { field: SCORE }]]);
  await expect(page.locator('#legend .colorbar-gradient')).toBeVisible();
  await waitForPageAtRest(page);
  expect(await chooseAgain('#continuous-field', 'score'), 'the continuous legend: the same elements, none let go')
    .toEqual({ elements: true, unmarked: 0, letGo: 0 });
  // Another field, then this one again: its legend is built for it.
  await takeSteps(page, [['color.by', { field: CELL_TYPE }]]);
  await expect(page.locator('#legend .legend-item')).toHaveCount(3);
  expect(await page.evaluate(() => document.querySelectorAll('#legend [data-spec-kept]').length), 'built anew after another field').toBe(0);
  expect(errors).toEqual([]);
});

test('a stale step: Run again brings a highlight up to date; a keyframe holds the camera it captured and is never stale', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);
  const cellsOfGroup = () => page.evaluate(() => window._cellucidState.getActivePage().highlightedGroups.map(group => group.cellCount));
  await takeSteps(page, [['highlight.range', { field: SCORE, min: -1e9, max: 1e9 }], ['camera-path.keyframe.add', {}]]);
  const [all] = await cellsOfGroup();
  await takeSteps(page, [hide(['alpha']), ['camera.set', await turnedCamera(page, 30)]]);

  const keyframe = page.locator('#history-graph .hg-row', { has: page.locator('.hg-label', { hasText: /^Saved keyframe/ }) });
  // A row's tools show under the pointer.
  await keyframe.hover();
  await keyframe.locator('.hg-details-btn').click();
  // A keyframe holds the camera it captured (`captures: ['camera']`): the
  // camera moving on after it makes it no older.
  await expect(keyframe.locator('.hg-details')).toBeVisible();
  await expect(keyframe.locator('.history-detail-warning')).toHaveCount(0);
  await expect(keyframe.getByRole('button', { name: 'Run again' })).toHaveCount(0);
  const highlight = page.locator('#history-graph .hg-row', { has: page.locator('.hg-label', { hasText: /^Highlight: / }) });
  await highlight.hover();
  await highlight.locator('.hg-details-btn').click();
  // Each reason names its own input and the step that changed it.
  await expect(highlight.locator('.history-detail-warning')).toContainText(/Stale: Filters changed at step \d+ \(“Hid alpha”\)\./);
  // The details sit inside the list: every action is quiet (no pill, no
  // filled button), one line each, at the details' own text size.
  const detailButtons = await highlight.locator('.hg-details button').evaluateAll(buttons => buttons.map(button => {
    const style = getComputedStyle(button);
    return {
      text: button.textContent.trim(),
      quiet: button.classList.contains('btn-quiet'),
      filled: button.classList.contains('btn-primary'),
      oneLine: button.getBoundingClientRect().height <= parseFloat(style.lineHeight) * 1.5 + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + 2,
      sameSize: style.fontSize === getComputedStyle(button.closest('.hg-details')).fontSize,
    };
  }));
  expect(detailButtons.length).toBeGreaterThan(3);
  for (const each of detailButtons) expect(each, each.text).toEqual({ ...each, quiet: true, filled: false, oneLine: true, sameSize: true });
  expect(detailButtons.map(each => each.text)).toContain('More…');
  expect(detailButtons.map(each => each.text)).toContain('Add note');

  const steps = (await facts(page)).steps;
  await highlight.getByRole('button', { name: 'Run again' }).click();
  await expect.poll(async () => (await facts(page)).steps).toBe(steps + 1);
  const [now] = await cellsOfGroup();
  expect(now, 'the group holds the cells the view shows now').toBeLessThan(all);
  expect(await cellsOfGroup(), 'one group, brought up to date in its place').toHaveLength(1);
  await expect(page.locator('#history-graph .hg-label', { hasText: /^Updated / })).toHaveCount(1);
  const stale = await page.evaluate(() => window._cellucidHistories.current().stale().map(entry => entry.step.label));
  expect(stale, 'nothing is stale: the highlight is brought up to date, the keyframe never was').toEqual([]);
  expect(errors).toEqual([]);
});

test('a group says where the step shown is inside it; search by the part changed and the day; the (i) tip opens History settings, each on one line with its (i)', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);
  // The fixture opens colored by cell_type: score first, then back to cell_type, are both steps.
  await takeSteps(page, [['color.by', { field: SCORE }], hide(['alpha']), hide(['beta']), ['color.by', { field: CELL_TYPE }]]);
  // Group the three first steps, then show the second of them: the collapsed group says "at 2 of 3".
  await row(page, 'Color: score').click();
  await row(page, 'Hid beta').click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+g');
  await page.locator('dialog.confirm-dialog .confirm-dialog-textarea').fill('QC');
  await page.locator('dialog.confirm-dialog').getByRole('button', { name: 'Group', exact: true }).click();
  await expect(row(page, 'QC')).toHaveAttribute('data-kind', 'group');
  await expect(row(page, 'QC').locator('.hg-meta')).toHaveText('3 steps');
  await page.evaluate(() => window._cellucidHistories.current().jump('s2'));
  await expect(row(page, 'QC').locator('.hg-meta')).toHaveText('at 2 of 3');

  // Filter › Part changed… lists the parts the steps changed; Day… the days they were taken.
  await page.locator('#history-search-btn').click();
  await page.locator('#history-filter-btn').click();
  await page.getByRole('menuitem', { name: /^Part changed…/ }).click();
  const parts = page.getByRole('menu', { name: 'Steps that changed' });
  await expect(parts).toBeVisible();
  await parts.getByRole('menuitemcheckbox', { name: /^Filters/ }).click();
  await expect(page.locator('#history-status')).toHaveText('2 of 4 steps');
  await expect(page.locator('#history-filter-btn')).toHaveText('Filter · 1');
  await page.locator('#history-filter-btn').click();
  await page.getByRole('menuitem', { name: /^Day…/ }).click();
  await page.getByRole('menu', { name: 'Steps taken on' }).getByRole('menuitemcheckbox', { name: /^Today/ }).click();
  await expect(page.locator('#history-status')).toHaveText('2 of 4 steps');
  await expect(page.locator('#history-filter-btn')).toHaveText('Filter · 2');
  await page.locator('#history-search-input').press('Escape');
  await expect(page.locator('#history-status')).not.toContainText(' of ');

  // The History (i) tip links to History settings, so they are found without ⚙.
  await page.locator('#history-info-btn').click();
  const tip = page.locator('#history-info-tooltip');
  await expect(tip).toBeVisible();
  await tip.getByRole('button', { name: 'History settings…' }).click();
  await expect(tip).toBeHidden();
  await expect(page.locator('#history-settings')).toBeVisible();
  await expect(page.locator('#history-settings-btn')).toHaveAttribute('aria-expanded', 'true');
  // Each setting's label is one line; a switch's detail is behind its (i).
  const rows = await page.locator('#history-settings [data-history-setting-row]').evaluateAll(lines => lines.map(line => {
    const label = line.querySelector('.switch-label, label');
    const range = document.createRange();
    range.selectNodeContents(label);
    return {
      label: label.textContent,
      lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size,
      tip: line.querySelector('[role="switch"]') === null || line.querySelector('.info-btn') !== null,
    };
  }));
  expect(rows.length).toBeGreaterThan(4);
  expect(rows.filter(row => row.lines !== 1 || !row.tip)).toEqual([]);

  // The person's name is kept as its box is left, and taken away when it is emptied.
  const name = page.locator('#history-setting-personName');
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('cellucid:history-settings') ?? '{}').personName ?? null);
  for (const [typed, stored] of [['Ada Lovelace', 'Ada Lovelace'], ['', null]]) {
    await name.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await page.keyboard.type(typed);
    await page.keyboard.press('Tab');
    await expect.poll(kept).toBe(stored);
    await expect(name).toHaveValue(typed);
  }
  expect(errors).toEqual([]);
});

test('Show this step’s view puts the camera back where the step kept it, even while camera moves are not recorded', async ({ page }) => {
  const errors = observeProductErrors(page);
  await page.addInitScript(() => {
    try { localStorage.setItem('cellucid:history-settings', JSON.stringify({ recordCamera: false })); } catch { /* none kept */ }
  });
  await open(page);
  // A step (the fixture opens colored by cell_type, so coloring by it again would be none).
  await takeSteps(page, [['color.by', { field: SCORE }]]);
  const kept = await page.evaluate(() => window._cellucidViewer.getViewCameraState('live'));
  // The camera moves (not recorded), then a step: that step keeps the moved camera; the first keeps the first.
  await takeSteps(page, [['camera.set', await turnedCamera(page, 40)]]);
  await takeSteps(page, [hide(['alpha'])]);
  const steps = (await facts(page)).steps;
  const first = row(page, 'Color: score');
  await first.hover();
  await first.locator('.hg-details-btn').click();
  await first.getByRole('button', { name: 'Show this step’s view' }).click();
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getViewCameraState('live').orbit.theta)).toBeCloseTo(kept.orbit.theta, 6);
  // The history did not move, and no step was made (camera moves are not recorded).
  expect(await facts(page)).toMatchObject({ steps, head: `s${steps - 1}` });
  expect(errors).toEqual([]);
});

test('memory: once the history passes what the device has room for, the status line names the largest parts, with a way to act', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);
  await takeSteps(page, [['highlight.category', { field: CELL_TYPE, categories: ['gamma'] }], ['color.by', { field: SCORE }]]);
  const chip = page.locator('#history-memory-btn');
  await expect(chip).toBeHidden();
  // Something else takes all the room (as a very large dataset would): the history is now past what is left for it.
  await page.evaluate(async () => {
    const { memoryAllowanceBytes, setWorkingSet } = await import('/assets/js/data/memory-budget.js');
    setWorkingSet('spec', memoryAllowanceBytes());
  });
  await expect(chip).toBeVisible();
  // Its bytes after a warning mark, drawn as a shape: no character the page's font lacks.
  await expect(chip).toHaveText(/^\s*\d/);
  await expect(chip.locator('.shape[data-shape="warning"]')).toHaveCount(1);
  await expect(page.locator('.notification', { hasText: 'The history keeps' })).toContainText('Largest: Highlights at step 1');
  await chip.click();
  const dialog = page.locator('#history-memory-dialog');
  await expect(dialog).toBeVisible();
  const first = dialog.locator('.history-memory-item').first();
  await expect(first.locator('.history-memory-part')).toHaveText('Highlights at step 1 (“Highlighted gamma”)');
  await first.getByRole('button', { name: /^Show step 1/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#history-graph .hg-details')).toHaveCount(1);
  // Room again: the warning goes.
  await page.evaluate(async () => {
    const { setWorkingSet } = await import('/assets/js/data/memory-budget.js');
    setWorkingSet('spec', 0);
  });
  await expect(chip).toBeHidden();
  expect(errors).toEqual([]);
});
