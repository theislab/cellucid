/**
 * Floating analysis windows resize from any edge or corner — by mouse, by
 * finger and by keyboard — snap to the lines around them, maximize, move by
 * Alt+Arrow, remember the size per analysis, and round-trip their box and
 * open state through the session (`app/dockable-accordions/*`,
 * `analysis/ui/analysis-window-manager.js`): what a window shows is the
 * `analysis` state domain's (`state/domains/analysis.js`), its box, its fold
 * and the sizes remembered per analysis are the `layout` domain's
 * (`layout.analysis`, `state/domains/layout.js`). No fabricated cap: a window
 * grows to the viewport.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { expectFloatingSettled, openCollapsedPanels } from './helpers/panels.mjs';
import { selectAllText } from './helpers/select-all.mjs';
import { waitForPageAtRest, whenRecorded } from './helpers/dataset-ready.mjs';
import { outsideSteps, recordLayoutSteps } from './helpers/state-history.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=analysis-window-resize-ci';
const WINDOW = '#floating-panels-root > .accordion-panel.analysis-window-frame';
const ACTIONS_URL = '/assets/js/app/actions/index.js';
const VALUE_PARTS_URL = '/assets/js/app/history/value-parts.js';

/**
 * A state domain's value (`analysis`, `layout`) as a session file keeps it:
 * its JSON skeleton and its arrays (`app/history/value-parts.js`), read back.
 */
function storedDomain(page, domain) {
  return page.evaluate(async ({ urls, domain: id }) => {
    const { getStateDomains } = await import(urls.actions);
    const { joinValue, splitValue } = await import(urls.parts);
    const arrays = new Map();
    const value = await getStateDomains().owner(id).capture();
    const skeleton = JSON.parse(JSON.stringify(await splitValue(value, arrays)));
    return joinValue(skeleton, digest => arrays.get(digest));
  }, { urls: { actions: ACTIONS_URL, parts: VALUE_PARTS_URL }, domain });
}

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
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForPageAtRest(page);
}

/**
 * Copy one analysis row into a window and wait for its lift to settle.
 *
 * A window opens beside the row it was copied from, so where that row is
 * when it is clicked decides whether a drag from the window's corner stays on
 * the page (a synthesized pointer off the page sends neither moves nor the
 * release: `dragHandle`). A click scrolls a row out of view only to the
 * nearest edge, and a click Playwright retries because its row moved (the
 * State panel drawing the opening's history above it) scrolls the row to the
 * foot of the sidebar. The page is at rest before the first copy
 * (`openDataset`), and the row is brought to the middle, so every window
 * opens with room around it.
 */
async function copyWindow(page, mode = 'simple') {
  const before = await page.locator(WINDOW).count();
  const copy = page.locator(`.analysis-mode[data-mode="${mode}"] .analysis-mode-copy-btn`);
  await copy.evaluate(button => button.scrollIntoView({ block: 'center' }));
  await copy.click();
  await expect(page.locator(WINDOW)).toHaveCount(before + 1);
  const frame = page.locator(WINDOW).nth(before);
  await expectFloatingSettled(frame);
  // The copy is a step once its window has settled: the next act follows it, as a person's next act does.
  await whenRecorded(page);
  return frame;
}

/** Dispatch an action as a person's step; a refusal fails the test with its message. */
async function act(page, type, params) {
  const refused = await page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    try {
      await getActions().dispatch(actionType, actionParams);
      return null;
    } catch (error) {
      return error?.message ?? String(error);
    }
  }, [type, params]);
  expect(refused, `${type} ${JSON.stringify(params)}`).toBeNull();
}

/** Closes every window, each a step of the history (`analysis.window.close`). */
async function closeWindows(page) {
  for (let open = await page.locator(WINDOW).count(); open > 0; open--) await act(page, 'analysis.window.close', { window: 1 });
  await expect(page.locator(WINDOW)).toHaveCount(0);
}

/**
 * Give the window numbered `number` (1 for the first open) a box, as a person
 * who moves and sizes it does (`analysis.window.place`, a step of the
 * history); the box it stands in, kept inside the area windows keep to.
 */
async function place(page, frame, number, rect) {
  await act(page, 'analysis.window.place', { window: number, ...rect });
  return box(frame);
}

function box(frame) {
  return frame.evaluate(element => {
    const read = name => Number.parseFloat(element.style.getPropertyValue(name));
    return { left: read('--pos-x'), top: read('--pos-y'), width: read('--pos-width'), height: read('--pos-height') };
  });
}

function handle(frame, edge) {
  return frame.locator(`> .accordion-resize-handle[data-edge="${edge}"]`);
}

async function dragHandle(page, frame, edge, dx, dy, { steps = 8 } = {}) {
  const target = await handle(frame, edge).boundingBox();
  const x = target.x + target.width / 2;
  const y = target.y + target.height / 2;
  // A synthesized pointer off the page sends no release: the drag would go
  // on into the next press (`copyWindow`). Say so instead.
  const { width, height } = page.viewportSize();
  if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) {
    throw new Error(`A drag of the ${edge} handle to (${x + dx}, ${y + dy}) leaves the ${width} x ${height} page.`);
  }
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps });
  await page.mouse.up();
}

/** The top of the floating area: 8 px below the sidebar's toggle (`dockable-accordions.js` `floatingArea`). */
async function belowToggle(page) {
  return page.evaluate(() => Math.round(document.getElementById('sidebar-toggle').getBoundingClientRect().bottom) + 8);
}

// One opening. Each step copies its own window, the windows of the step before closed first. A
// window opens at the size the last one of its analysis was given, so each later window is given the
// size the first one opened at, where it opened: every step starts from the same box.
test('a floating analysis window is resized by mouse, finger and keyboard, snaps to another window, and maximizes', async ({ page }) => {
  const errors = observeProductErrors(page);
  // A drag that snaps is one step undo takes back: History settings › Panels and theme on (off by default).
  await recordLayoutSteps(page);
  await openDataset(page);
  let firstSize = null;
  const copyAtFirstSize = async (mode = 'simple') => {
    const frame = await copyWindow(page, mode);
    const at = await box(frame);
    await place(page, frame, await page.locator(WINDOW).count(), { left: at.left, top: at.top, ...firstSize });
    return frame;
  };

  await test.step('eight handles resize by mouse; only the dragged edges move; no 500 px cap', async () => {
    const frame = await copyWindow(page);
    await expect(frame.locator('> .accordion-resize-handle')).toHaveCount(8);

    const start = await box(frame);
    firstSize = { width: start.width, height: start.height };
    // The page's text selected under the edge: the edge follows all the same.
    await selectAllText(page);
    await dragHandle(page, frame, 'se', 90, 70);
    const grown = await box(frame);
    expect(grown.left).toBe(start.left);
    expect(grown.top).toBe(start.top);
    expect(grown.width).toBeGreaterThan(start.width + 60);
    expect(grown.height).toBeGreaterThan(start.height + 40);

    // The left edge moves left; the right edge stays where it was.
    const right = grown.left + grown.width;
    await dragHandle(page, frame, 'w', -50, 0);
    const left = await box(frame);
    expect(left.left).toBeLessThan(grown.left - 30);
    expect(Math.abs(left.left + left.width - right)).toBeLessThanOrEqual(1);

    // Taller than 500 px: the only limit is the viewport. The window first
    // moves to the top (Alt+Shift+ArrowUp, 64 px a press); a pointer leaving
    // the page sends no moves, so the drag ends just inside it.
    await frame.locator('> details > summary').focus();
    for (let press = 0; press < 12; press++) await page.keyboard.press('Alt+Shift+ArrowUp');
    // The top of the area is below the sidebar's toggle (no window covers it).
    expect((await box(frame)).top).toBe(await belowToggle(page));
    const bottom = await handle(frame, 's').boundingBox();
    await dragHandle(page, frame, 's', 0, page.viewportSize().height - 2 - (bottom.y + bottom.height / 2));
    const tall = await box(frame);
    const viewport = page.viewportSize();
    expect(tall.height).toBeGreaterThan(500);
    expect(tall.top + tall.height).toBeLessThanOrEqual(viewport.height - 8);
    const drawn = await frame.boundingBox();
    expect(Math.abs(drawn.height - tall.height)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  await test.step('a finger resizes from an edge (pointer events, touch-action none)', async () => {
    await closeWindows(page);
    const frame = await copyAtFirstSize();
    const start = await box(frame);
    expect(await handle(frame, 'e').evaluate(element => getComputedStyle(element).touchAction)).toBe('none');
    await handle(frame, 'e').evaluate(element => {
      const rect = element.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const fire = (type, dx) => element.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 11, pointerType: 'touch', isPrimary: true,
        button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
        clientX: x + dx, clientY: y,
      }));
      fire('pointerdown', 0);
      for (let step = 1; step <= 5; step++) fire('pointermove', step * 13);
      fire('pointerup', 65);
    });
    await expect.poll(async () => (await box(frame)).width).toBeGreaterThan(start.width + 40);
    expect(errors).toEqual([]);
  });

  await test.step('keyboard: handles join the Tab order inside the window, arrows resize, Alt+Arrow moves', async () => {
    await closeWindows(page);
    const frame = await copyAtFirstSize();
    const east = handle(frame, 'e');
    await expect(east).toHaveAttribute('tabindex', '-1');
    await frame.locator('> details > summary').focus();
    await expect(east).toHaveAttribute('tabindex', '0');
    await expect(east).toHaveAttribute('role', 'separator');
    await expect(east).toHaveAttribute('aria-label', 'Resize window from its right edge');

    await east.focus();
    const start = await box(frame);
    await page.keyboard.press('ArrowRight');
    expect((await box(frame)).width).toBe(start.width + 16);
    await page.keyboard.press('Shift+ArrowRight');
    expect((await box(frame)).width).toBe(start.width + 80);
    await expect(east).toHaveAttribute('aria-valuenow', String(start.width + 80));
    await expect(east).toHaveAttribute('aria-valuetext', `${start.width + 80} × ${start.height} pixels`);
    // The size shows while it changes.
    await expect(frame.locator('> .floating-size-readout')).toHaveText(`${start.width + 80} × ${start.height}`);
    await page.keyboard.press('Home');
    const least = await box(frame);
    expect(least.width).toBe(Number(await east.getAttribute('aria-valuemin')));

    // Alt+Arrow moves the window, 16 px a press.
    await page.keyboard.press('Alt+ArrowDown');
    expect((await box(frame)).top).toBe(least.top + 16);
    expect(await page.evaluate(() => document.getElementById('keyboard-move-live-region')?.textContent))
      .toContain('Window moved');
    // Focus leaving the window takes the handles out of the Tab order again.
    await page.evaluate(() => document.activeElement.blur());
    await expect(east).toHaveAttribute('tabindex', '-1');
    expect(errors).toEqual([]);
  });

  await test.step('an edge snaps to another window and shows a guide; maximize and restore', async () => {
    await closeWindows(page);
    const first = await copyAtFirstSize();
    const second = await copyWindow(page, 'detailed');
    // Put the second window to the right of the first, apart from it.
    const a = await box(first);
    const opened = await box(second);
    const b = await place(page, second, 2, { left: a.left + a.width + 200, top: a.top, width: opened.width, height: opened.height });
    expect(b.top).toBe(a.top);
    expect(b.left).toBeGreaterThan(a.left + a.width + 7);

    // Drag the first window's right edge to 7 px short of the second's left.
    const target = await handle(first, 'e').boundingBox();
    const x = target.x + target.width / 2;
    const y = target.y + target.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + (b.left - (a.left + a.width)) - 7, y, { steps: 10 });
    await expect(page.locator('#floating-panels-root > .floating-snap-guide[data-axis="x"]')).toBeVisible();
    await page.mouse.up();
    await expect(page.locator('#floating-panels-root > .floating-snap-guide[data-axis="x"]')).toBeHidden();
    const snapped = await box(first);
    expect(snapped.left + snapped.width).toBe(b.left);
    // Each step holds its own change: undoing the drag puts the first window's edge back, and the second stays
    // where it was placed.
    await whenRecorded(page);
    await act(page, 'history.undo', {});
    await expect.poll(() => box(first)).toEqual(a);
    expect(await box(second)).toEqual(b);
    await act(page, 'history.redo', {});
    await expect.poll(() => box(first)).toEqual(snapped);

    // Maximize fills the free area beside the sidebar; again restores.
    const maximize = first.locator('> .accordion-panel-actions > .accordion-maximize-btn');
    await expect(maximize).toHaveAttribute('aria-pressed', 'false');
    await maximize.click();
    await expect(maximize).toHaveAttribute('aria-pressed', 'true');
    await expect(maximize).toHaveAttribute('aria-label', 'Restore window size');
    const sidebar = await page.locator('#sidebar').boundingBox();
    const viewport = page.viewportSize();
    const full = await box(first);
    expect(full.left).toBe(Math.round(sidebar.x + sidebar.width + 8));
    const top = await belowToggle(page);
    expect(full.top).toBe(top);
    expect(full.left + full.width).toBe(viewport.width - 8);
    expect(full.height).toBe(viewport.height - 8 - top);
    await maximize.click();
    await expect.poll(() => box(first)).toEqual(snapped);
    // A double-click on the header does the same.
    await first.locator('> details > summary').dblclick();
    await expect(maximize).toHaveAttribute('aria-pressed', 'true');
    await expect(first.locator('> details')).toHaveAttribute('open', '');
    await first.locator('> details > summary').dblclick();
    expect(await box(first)).toEqual(snapped);
    expect(errors).toEqual([]);
  });

  // Every window was placed, sized and closed by the person's own gestures and actions: the history recorded each.
  await whenRecorded(page);
  expect(await outsideSteps(page)).toEqual([]);
});

test('a new window opens at the size the last one of its analysis was given; sessions keep box, open state and sizes, in the order the windows opened', async ({ page }) => {
  // What each window shows is the analysis domain's; its place and the sizes, the layout's.
  const errors = observeProductErrors(page);
  await openDataset(page);
  const first = await copyWindow(page);
  await dragHandle(page, first, 'se', 70, 110);
  const given = await box(first);
  const second = await copyWindow(page);
  const opened = await box(second);
  expect([opened.width, opened.height]).toEqual([given.width, given.height]);

  // Collapse the first (a press also raises it); then save.
  await first.locator('> details > summary').click();
  await expect(first.locator('> details')).not.toHaveAttribute('open', '');
  const saved = await storedDomain(page, 'analysis');
  expect(Object.keys(saved).sort()).toEqual(['docked', 'windows']);
  expect(saved.windows).toHaveLength(2);
  expect(saved.windows.every(entry => !Object.hasOwn(entry, 'rect') && !Object.hasOwn(entry, 'open'))).toBe(true);
  const layout = await storedDomain(page, 'layout');
  const places = layout.analysis;
  expect(Object.keys(places).sort()).toEqual(['row', 'sizes', 'windows']);
  expect(places.sizes.window.simple).toEqual({ width: given.width, height: given.height });
  expect(places.windows).toHaveLength(2);
  const collapsed = places.windows.find(entry => entry.open === false);
  // The saved box is the window's own, not the header-high box it draws.
  expect(collapsed.rect).toEqual(given);
  // In the order they opened; which is in front is not state (a press raises a window).
  expect(places.windows.map(entry => entry.open)).toEqual([false, true]);
  expect(places.windows.every(entry => Object.keys(entry).sort().join() === 'open,rect')).toBe(true);

  // Close everything, forget the sizes, restore.
  await page.evaluate(async () => {
    const manager = window._comparisonModule.getAnalysisWindowManager();
    await manager.closeAll();
    manager.importViewSizes({ window: {}, expandedView: {} });
  });
  await expect(page.locator(WINDOW)).toHaveCount(0);
  // As the history restores them: the analyses first, then the layout puts each window back.
  await page.evaluate(async ({ url, analysis, layout: arranged }) => {
    const { getStateDomains } = await import(url);
    await getStateDomains().owner('analysis').restore(analysis);
    await getStateDomains().owner('layout').restore(arranged);
  }, { url: ACTIONS_URL, analysis: saved, layout });
  await expect(page.locator(WINDOW)).toHaveCount(2);
  expect((await storedDomain(page, 'analysis')).windows.map(({ modeId }) => modeId)).toEqual(saved.windows.map(({ modeId }) => modeId));
  expect((await storedDomain(page, 'layout')).analysis).toEqual(places);
  expect(errors).toEqual([]);
});
