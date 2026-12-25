/**
 * Analysis on a phone: every analysis row is reachable at a finger's size,
 * the page never scrolls sideways, and a floating analysis window is a bottom
 * sheet (`app/dockable-accordions/sheets.js`) — full width, 40% / 75% / 100%
 * of the screen under its top strip by its 24 px grip, collapsed by a tap on its header, one
 * sheet shown with a tab strip for the others — that turns back into a
 * window, at its own place and size, when the screen is wider than 720 px.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { expectFloatingSettled, openCollapsedPanels } from './helpers/panels.mjs';
import { shownPlot } from './helpers/shown-plot.mjs';
import { clearNotices } from './helpers/what-pages-said.mjs';
import { rowsOf } from '../../assets/js/app/analysis/options/analysis-rows.js';
import { ACCORDION_SECTIONS } from '../../assets/js/app/compute/rows.js';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=analysis-mobile-ci';
const WINDOW = '#floating-panels-root > .accordion-panel.analysis-window-frame';
const SECTIONS = ACCORDION_SECTIONS;
const MODES = rowsOf(SECTIONS).map(row => row.id);

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

function observeProductErrors(page) {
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
  await waitForPageAtRest(page);
  // Beside a sheet a card of the opening is folded into a line, which stays and lies over the sheet's grip at full height.
  await clearNotices(page);
}

/** The height of the strip at the top of the screen that no sheet covers: the open panel's own. */
const topStrip = page => page.locator('#sidebar').evaluate(sidebar => Number.parseFloat(getComputedStyle(sidebar).paddingTop));

function noSidewaysScroll(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

/** The copy button may lie under an open sheet, so it is pressed directly. */
async function copy(page, mode) {
  await page.locator(`.analysis-mode[data-mode="${mode}"] .analysis-mode-copy-btn`).dispatchEvent('click');
}

/** Whether the plot under a finger keeps the touch for itself: one that is cancelled scrolls nothing. */
function plotTakesTouch(plot) {
  return plot.locator('.nsewdrag').first().evaluate(area => {
    const box = area.getBoundingClientRect();
    const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
    const touch = new Event('touchstart', { bubbles: true, cancelable: true });
    Object.assign(touch, { touches: [at], changedTouches: [at], ...at });
    area.dispatchEvent(touch);
    area.dispatchEvent(Object.assign(new Event('touchend', { bubbles: true, cancelable: true }), { touches: [], changedTouches: [at], ...at }));
    return touch.defaultPrevented;
  });
}

// One opening on the phone: the rows are measured before any window is copied.
test("on a phone: every analysis row at a finger's size, a plot a finger scrolls past, and a window as a bottom sheet with snap heights, a grip, a collapsing header and tabs", async ({ page }) => {
  const errors = observeProductErrors(page);
  await openDataset(page);

  await test.step("every analysis row is reachable at a finger's size, in its groups", async () => {
    const headings = await page.locator('.analysis-mode-section .section-title').allTextContents();
    expect(headings).toEqual(SECTIONS.map(section => section.title));
    for (const mode of MODES) {
      const header = page.locator(`#analysis-header-${mode}`);
      await header.scrollIntoViewIfNeeded();
      const box = await header.boundingBox();
      // Sub-pixel layout can draw 36 px as 35.99997.
      expect(Math.round(box.height), mode).toBeGreaterThanOrEqual(36);
      expect(box.x + box.width, mode).toBeLessThanOrEqual(390);
    }
    expect(await noSidewaysScroll(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  await test.step('a finger on a plot scrolls the panel; in the enlarged view it drags in the plot', async () => {
    await page.locator('#analysis-header-detailed').tap();
    const panel = page.locator('#analysis-panel-detailed');
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('analysis.detailed.set', { variable: { type: 'categorical_obs', key: 'cell_type' } });
    });
    await expect(shownPlot(panel).locator('.nsewdrag').first()).toBeVisible();
    expect(await plotTakesTouch(shownPlot(panel)), 'the touch is the panel\'s').toBe(false);
    await panel.getByRole('button', { name: 'Expand', exact: true }).tap();
    const enlarged = shownPlot(page.locator('.analysis-modal'));
    await expect(enlarged.locator('.nsewdrag').first()).toBeVisible();
    expect(await plotTakesTouch(enlarged), 'the touch is the plot\'s').toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('.analysis-modal')).toHaveCount(0);
    await page.locator('#analysis-header-detailed').tap();
    expect(errors).toEqual([]);
  });

  await test.step('a window is a bottom sheet with snap heights, a grip, a collapsing header and tabs', async () => {
    await copy(page, 'simple');
    const first = page.locator(WINDOW).first();
    await expect(first).toHaveClass(/\bfloating-sheet\b/);
    await expect(first).toHaveClass(/\bsheet-active\b/);
    await expectFloatingSettled(first);
    const sheet = await first.boundingBox();
    expect(sheet.x).toBe(0);
    expect(sheet.width).toBe(390);
    expect(Math.round(sheet.y + sheet.height)).toBe(844);
    expect(Math.abs(sheet.height - 844 * 0.75)).toBeLessThanOrEqual(2);
    await expect(first.locator('> .accordion-resize-handle').first()).toBeHidden();

    const grip = first.locator('> .floating-sheet-grip');
    expect(Math.round((await grip.boundingBox()).height)).toBe(24);
    await expect(grip).toHaveAttribute('aria-valuenow', '75');
    // A tap steps up; from the top it goes round to the smallest.
    await grip.tap();
    await expect(grip).toHaveAttribute('aria-valuenow', '100');
    const highest = 844 - await topStrip(page);
    await expect.poll(async () => Math.abs((await first.boundingBox()).height - highest)).toBeLessThanOrEqual(1);
    await grip.tap();
    await expect(grip).toHaveAttribute('aria-valuenow', '40');
    // Arrow keys on the grip.
    await grip.focus();
    await page.keyboard.press('ArrowUp');
    await expect(grip).toHaveAttribute('aria-valuenow', '75');

    // A drag on the grip settles on the nearest height.
    await grip.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const fire = (type, y) => element.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 5, pointerType: 'touch', isPrimary: true,
        button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
        clientX: rect.left + rect.width / 2, clientY: y,
      }));
      fire('pointerdown', rect.top + 5);
      for (let step = 1; step <= 5; step++) fire('pointermove', rect.top + 5 + step * 60);
      fire('pointerup', 844 * 0.62);
    });
    await expect(grip).toHaveAttribute('aria-valuenow', '40');

    // A tap on the header collapses the sheet to it.
    await first.locator('> details > summary').tap();
    await expect(first.locator('> details')).not.toHaveAttribute('open', '');
    const collapsed = await first.boundingBox();
    expect(collapsed.height).toBeLessThan(120);
    expect(Math.round(collapsed.y + collapsed.height)).toBe(844);
    await first.locator('> details > summary').tap();
    await expect(first.locator('> details')).toHaveAttribute('open', '');

    // A second window: one sheet shows, the tab strip names both.
    await copy(page, 'detailed');
    await expect(page.locator(WINDOW)).toHaveCount(2);
    const second = page.locator(WINDOW).nth(1);
    await expect(second).toHaveClass(/\bsheet-active\b/);
    await expect(first).toBeHidden();
    const tabs = second.locator('> .floating-sheet-tabs [role="tab"]');
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await tabs.nth(0).tap();
    await expect(first).toBeVisible();
    await expect(second).toBeHidden();
    await expect(first.locator('> .floating-sheet-tabs [role="tab"]').nth(0)).toHaveAttribute('aria-selected', 'true');
    // From the keyboard: an arrow moves to the next tab and shows its window,
    // and the focus follows the tab into the window now in front (the strip is
    // rebuilt there); End and Home reach the last and first.
    await first.locator('> .floating-sheet-tabs [role="tab"]').nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect(second).toBeVisible();
    await expect(first).toBeHidden();
    const focusedTab = () => page.evaluate(() => ({
      selected: document.activeElement?.getAttribute('aria-selected') ?? null,
      role: document.activeElement?.getAttribute('role') ?? null,
    }));
    await expect.poll(focusedTab).toEqual({ selected: 'true', role: 'tab' });
    await page.keyboard.press('Home');
    await expect(first).toBeVisible();
    await expect.poll(focusedTab).toEqual({ selected: 'true', role: 'tab' });
    expect(await noSidewaysScroll(page)).toBe(true);
    expect(errors).toEqual([]);
  });
});

/** Whether a tap at the center of the panel's bar lands on the bar. */
function barTakesTap(page) {
  return page.evaluate(() => {
    const bar = document.getElementById('phone-sheet-bar');
    const box = bar.getBoundingClientRect();
    return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('#phone-sheet-bar') === bar;
  });
}

test('the panel\'s bar stays in reach over every window: a sheet stands on it, a floating panel is kept above it', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openDataset(page);
  // A panel of the sidebar floated, as a window of its own (not a sheet).
  const floated = page.locator('.accordion-panel:has(> #coloring-filtering-section)');
  await floated.locator('> .accordion-panel-actions > .accordion-undock-btn').dispatchEvent('click');
  await expectFloatingSettled(floated);
  await copy(page, 'simple');
  const sheet = page.locator(WINDOW).first();
  await expectFloatingSettled(sheet);

  // The panel closed, its bar is the way back to it, at the foot of the screen.
  await page.locator('#sidebar-toggle').click();
  const bar = page.locator('#phone-sheet-bar');
  await expect(bar).toBeVisible();
  // On the panel's own paper, so its name reads over any cells under it.
  const paper = await page.evaluate(() => [
    getComputedStyle(document.getElementById('phone-sheet-bar')).backgroundColor,
    getComputedStyle(document.querySelector('#sidebar .sidebar-scroll')).backgroundColor,
  ]);
  expect(paper[0]).not.toBe('rgba(0, 0, 0, 0)');
  expect(paper[0]).toBe(paper[1]);
  const footOf = async () => Math.round((await bar.boundingBox()).y);

  // The sheet stands on the bar at each of its heights (shares of the
  // screen, no taller than the screen between the bar and the top strip), and
  // the bar takes a tap at every one. On a low screen the sheet's header comes
  // to stand where its grip was: the tap that moves it does not press the header.
  const grip = sheet.locator('> .floating-sheet-grip');
  for (const height of [568, 844]) {
    await page.setViewportSize({ width: 390, height });
    await expect.poll(async () => {
      const box = await bar.boundingBox();
      return Math.round(box.y + box.height);
    }).toBe(height);
    const foot = await footOf();
    const highest = foot - await topStrip(page);
    for (const share of [75, 100, 40]) {
      await expect(grip).toHaveAttribute('aria-valuenow', String(share));
      await expect.poll(async () => {
        const box = await sheet.boundingBox();
        return [Math.round(box.y + box.height), Math.abs(box.height - Math.min(height * share / 100, highest)) <= 2];
      }, { message: `${share}% of ${height} px` }).toEqual([foot, true]);
      expect(await barTakesTap(page)).toBe(true);
      await grip.tap();
    }
  }
  const foot = await footOf();

  // The floating panel moved down as far as it goes stops above the bar.
  await sheet.locator('> details > summary').tap();
  const header = floated.locator('> details > summary');
  await header.focus();
  for (let step = 0; step < 40; step++) await page.keyboard.press('Alt+Shift+ArrowDown');
  const box = await floated.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(foot);
  expect(await barTakesTap(page)).toBe(true);

  // And the bar opens the panel.
  await bar.tap();
  await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
  expect(errors).toEqual([]);
});

test('turning the phone to a screen wider than 720 px gives the window back its place and size', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openDataset(page);
  await copy(page, 'simple');
  const frame = page.locator(WINDOW).first();
  await expect(frame).toHaveClass(/\bfloating-sheet\b/);
  const own = await frame.evaluate(element => ({
    left: Number.parseFloat(element.style.getPropertyValue('--pos-x')),
    width: Number.parseFloat(element.style.getPropertyValue('--pos-width'))
  }));
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(frame).not.toHaveClass(/\bfloating-sheet\b/);
  await expect(frame.locator('> .floating-sheet-grip')).toBeHidden();
  // Measured once the frame has settled at its own box.
  await expect.poll(async () => {
    const drawn = await frame.boundingBox();
    return Math.abs(drawn.x - own.left) <= 1 && Math.abs(drawn.width - Math.min(own.width, 844 - 16)) <= 1;
  }).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(frame).toHaveClass(/\bfloating-sheet\b/);
  expect(errors).toEqual([]);
});
