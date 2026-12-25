/**
 * The expanded view (`analysis/ui/components/modal.js`) has the window's room
 * until it is given a size, its statistics beside the plot in a wide view and
 * under it in another. It resizes from every edge and corner by mouse, finger
 * and keyboard, moves by its header with any pointer, maximizes on a header
 * double-click, keeps a content-derived least size, remembers what was given
 * of its size and splits per analysis, and fills a phone screen with a touch
 * grip on its split. A message that comes while the view fills
 * the window never changes its size: it is a line in the view's header
 * (`ui/components/beside-dialog.js`).
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { selectAllText } from './helpers/select-all.mjs';
import { clearNotices } from './helpers/what-pages-said.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=analysis-expanded-view-resize-ci';
const MODAL_URL = '/assets/js/app/analysis/ui/components/modal.js';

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
  // A card of the opening would be folded into the line a view shows of its messages, and its time waits there.
  await clearNotices(page);
}

/**
 * Open an expanded view the way an analysis does: a click on a control inside
 * the docked Detailed analysis, which names itself the view's opener, so its
 * sizes are Detailed's (a click leaves the control unfocused in WebKit).
 */
async function openView(page) {
  await page.evaluate(async url => {
    if (document.querySelector('.spec-opener') !== null) return;
    const { createAnalysisModal, openModal } = await import(url);
    const region = document.querySelector('.analysis-mode-content[data-mode="detailed"]');
    const opener = document.createElement('button');
    opener.type = 'button';
    opener.className = 'spec-opener';
    opener.textContent = 'Open';
    region.hidden = false;
    region.appendChild(opener);
    opener.addEventListener('click', () => {
      const modal = createAnalysisModal();
      window.__specModal = modal;
      openModal(modal, { opener });
    });
  }, MODAL_URL);
  await page.locator('.spec-opener').click();
  const content = page.locator('.analysis-modal.open .analysis-modal-content');
  await expect(content).toBeVisible();
  // The open transition scales the box; measure once it is over.
  await expect.poll(() => content.evaluate(element => getComputedStyle(element).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
  return content;
}

/** Close it as a person does; the focus is back on the control that opened it. */
async function closeView(page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('.analysis-modal')).toHaveCount(0);
  await expect(page.locator('.spec-opener')).toBeFocused();
}

function layout(content) {
  return content.evaluate(element => ({
    left: element.offsetLeft,
    top: element.offsetTop,
    width: element.offsetWidth,
    height: element.offsetHeight,
    options: element.querySelector('.analysis-modal-options').offsetWidth,
    footer: element.querySelector('.analysis-modal-footer-area').offsetHeight
  }));
}

/** What is remembered of the size of Detailed's expanded view: null until a person gave it one. */
const rememberedSize = page => page.evaluate(async () => {
  const { analysisViewSizes } = await import('/assets/js/app/analysis/shared/analysis-view-sizes.js');
  return analysisViewSizes.expandedViewSize('detailed');
});

/** Where the view stands in the window, and on which side of the plot its statistics do. */
function standing(content) {
  return content.evaluate(element => {
    const plot = element.querySelector('.analysis-modal-plot-section').getBoundingClientRect();
    const statistics = element.querySelector('.analysis-modal-footer-area').getBoundingClientRect();
    return {
      margins: [element.offsetLeft, element.offsetTop, window.innerWidth - element.offsetLeft - element.offsetWidth, window.innerHeight - element.offsetTop - element.offsetHeight],
      statistics: statistics.left >= plot.right ? 'beside' : statistics.top >= plot.bottom ? 'under' : 'over the plot',
      plotIsLarger: plot.width * plot.height > statistics.width * statistics.height,
      splitter: element.querySelector('.analysis-modal-resizer-statistics').getAttribute('aria-orientation'),
    };
  });
}

/**
 * A message comes while the view fills the window: its line stands in the header, over neither the title nor the
 * close button, opens inside the window, and the view keeps the one size it had throughout.
 */
async function messageOverFullView(page, content) {
  const before = await content.boundingBox();
  await content.evaluate(element => {
    window.__viewSizes = new Set();
    window.__viewSizeObserver = new ResizeObserver(() => window.__viewSizes.add(`${element.offsetWidth} by ${element.offsetHeight}`));
    window.__viewSizeObserver.observe(element);
  });
  const id = await page.evaluate(async () => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    return getNotificationCenter().error('Export failed: the disk is full.');
  });
  const line = page.locator('.notification-overflow');
  await expect(line).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const boxOf = selector => document.querySelector(selector).getBoundingClientRect();
    const [stands, header, title, close] = ['.notification-overflow', '.analysis-modal-header', '.analysis-modal-title', '.analysis-modal-close'].map(boxOf);
    return {
      inHeader: stands.top >= header.top && stands.bottom <= header.bottom,
      clearOfTitle: stands.left >= title.right,
      clearOfClose: stands.right <= close.left,
    };
  })).toEqual({ inHeader: true, clearOfTitle: true, clearOfClose: true });
  await expect(line).toContainText('1 failed');

  await line.locator('.notification-overflow-toggle').click();
  const card = page.locator('#notification-center .notification', { hasText: 'Export failed' });
  await expect(card).toBeVisible();
  const { width, height } = page.viewportSize();
  await expect.poll(async () => {
    const box = await card.boundingBox();
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height;
  }, { message: 'opened, the message is inside the window' }).toBe(true);
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await expect(content).toBeVisible();

  await page.mouse.move(5, height - 5);
  await page.evaluate(async cardId => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    getNotificationCenter().dismiss(cardId);
  }, id);
  await expect(line).toBeHidden();
  expect(await content.boundingBox()).toEqual(before);
  expect(await page.evaluate(() => {
    window.__viewSizeObserver.disconnect();
    return window.__viewSizes.size;
  }), 'the view had one size from before the message until after it').toBe(1);
}

// One opening. Each step opens the view, reads the size it starts from (the view opens at the
// size last given) and closes it again.
test('the expanded view is resized by mouse, finger and keyboard, opens again at the size given, and stays inside a smaller window', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openDataset(page);

  await test.step("given no size, it has the window's room and follows it: the statistics beside the plot where the view is wide, else under it", async () => {
    const own = page.viewportSize();
    const content = await openView(page);
    const margins = [24, 24, 24, 24];
    const under = { margins, statistics: 'under', plotIsLarger: true, splitter: 'horizontal' };
    const beside = { margins, statistics: 'beside', plotIsLarger: true, splitter: 'vertical' };
    for (const [width, height, stands] of [[1280, 720, under], [2560, 1440, beside], [1920, 1080, beside], [1080, 1920, under]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => standing(content), { message: `${width} × ${height}` }).toEqual(stands);
    }
    expect(await rememberedSize(page), 'nobody gave it a size').toBeNull();

    // Each side of the plot has a width of its own; one given is all that is kept, and the rest still follows the window.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect.poll(() => standing(content)).toEqual(beside);
    const column = () => content.locator('.analysis-modal-footer-area').evaluate(element => element.offsetWidth);
    const width = await column();
    await content.locator('> .analysis-modal-resizer-statistics').focus();
    await page.keyboard.press('ArrowLeft');
    expect(await column()).toBe(width + 16);
    expect(await rememberedSize(page)).toEqual({ columnWidth: width + 16 });
    await page.setViewportSize({ width: 2560, height: 1440 });
    await expect.poll(() => standing(content)).toEqual(beside);
    expect(await column()).toBe(width + 16);

    // Filling the window and back is no size given either.
    await content.locator('.analysis-modal-header').dblclick();
    expect((await standing(content)).margins).toEqual([8, 8, 8, 8]);
    await content.locator('.analysis-modal-header').dblclick();
    expect(await standing(content)).toEqual(beside);
    expect(await rememberedSize(page)).toEqual({ columnWidth: width + 16 });
    await closeView(page);
    await page.setViewportSize(own);
    expect(errors).toEqual([]);
  });

  await test.step('Cancel comes onto the line of the result and goes: the line and the plot under it keep their size, and the whole button takes a press', async () => {
    const content = await openView(page);
    await page.evaluate(async () => {
      const { createResultLine } = await import('/assets/js/app/analysis/ui/components/result-line.js');
      window.__specLine = createResultLine({ tip: 'analysis-result' });
      window.__specModal._status.replaceChildren(window.__specLine.root);
    });
    const say = label => page.evaluate(words => {
      window.__specLine.set({ text: 'Every open cell', facts: [], actions: [], press: words === null ? null : { label: words, onClick: () => {} } });
    }, label);
    const sizes = () => content.evaluate(element => ['.analysis-modal-status', '.analysis-modal-plot'].map(selector => element.querySelector(selector).getBoundingClientRect().toJSON()));
    await say(null);
    const without = await sizes();
    await say('Cancel');
    const cancel = content.getByRole('button', { name: 'Cancel', exact: true });
    await expect(cancel).toBeVisible();
    expect(await sizes()).toEqual(without);
    expect(await cancel.evaluate(button => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      return [top + 1, bottom - 1].map(y => document.elementFromPoint((left + right) / 2, y) === button);
    })).toEqual([true, true]);
    await say(null);
    await expect(cancel).toBeHidden();
    expect(await sizes()).toEqual(without);
    await closeView(page);
    expect(errors).toEqual([]);
  });

  await test.step("every edge, corner and splitter moves by mouse, with the page's text selected too; the header moves it; the least size is the content's", async () => {
    const content = await openView(page);
    await expect(content.locator('> .analysis-modal-edge-resize')).toHaveCount(8);

    const drag = async (part, dx, dy) => {
      const handle = await content.locator(part).boundingBox();
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 6 });
      await page.mouse.up();
    };
    await drag('> .analysis-modal-edge-resize-nw', 100, 80);
    const start = await layout(content);
    await selectAllText(page);
    await drag('> .analysis-modal-edge-resize-nw', -40, -30);
    const grown = await layout(content);
    expect(grown.left).toBe(start.left - 40);
    expect(grown.top).toBe(start.top - 30);
    expect(grown.width).toBe(start.width + 40);
    expect(grown.height).toBe(start.height + 30);

    await selectAllText(page);
    await drag('.analysis-modal-resizer-options', -30, 0);
    expect((await layout(content)).options).toBe(grown.options + 30);

    // Shrinking stops at the content's least size, not at a fixed 600 × 500.
    await drag('> .analysis-modal-edge-resize-se', -2000, -2000);
    const least = await layout(content);
    expect(least.width).toBeLessThan(600);
    expect(least.width).toBeGreaterThanOrEqual(450);
    expect(least.height).toBeLessThan(500);

    // The header moves it.
    const header = await content.locator('.analysis-modal-header').boundingBox();
    await selectAllText(page);
    await page.mouse.move(header.x + 40, header.y + header.height / 2);
    await page.mouse.down();
    await page.mouse.move(header.x + 140, header.y + header.height / 2 + 60, { steps: 6 });
    await page.mouse.up();
    const moved = await layout(content);
    expect(moved.left).toBe(least.left + 100);
    expect(moved.top).toBe(least.top + 60);

    // A double-click on the header fills the window; again restores.
    await content.locator('.analysis-modal-header').dblclick();
    const viewport = page.viewportSize();
    const full = await layout(content);
    expect([full.left, full.top, full.width, full.height]).toEqual([8, 8, viewport.width - 16, viewport.height - 16]);
    await messageOverFullView(page, content);
    await content.locator('.analysis-modal-header').dblclick();
    expect(await layout(content)).toEqual(moved);
    await closeView(page);
    expect(errors).toEqual([]);
  });

  await test.step('a finger moves the view and resizes it (pointer events)', async () => {
    const content = await openView(page);
    const start = await layout(content);
    await content.locator('> .analysis-modal-edge-resize-e').evaluate(element => {
      const rect = element.getBoundingClientRect();
      const fire = (type, dx) => element.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 21, pointerType: 'touch', isPrimary: true,
        button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
        clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height / 2,
      }));
      fire('pointerdown', 0);
      for (let step = 1; step <= 4; step++) fire('pointermove', step * 15);
      fire('pointerup', 60);
    });
    await expect.poll(async () => (await layout(content)).width).toBe(start.width + 60);
    await closeView(page);
    expect(errors).toEqual([]);
  });

  await test.step('keyboard: the corner and the splitters move by arrow keys and report their values', async () => {
    const content = await openView(page);
    const start = await layout(content);
    const corner = content.locator('> .analysis-modal-edge-resize-se');
    await expect(corner).toHaveAttribute('tabindex', '0');
    await expect(corner).toHaveAttribute('role', 'separator');
    await corner.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    const keyed = await layout(content);
    expect(keyed.width).toBe(start.width + 16);
    expect(keyed.height).toBe(start.height + 64);
    await expect(corner).toHaveAttribute('aria-valuetext', `${keyed.width} × ${keyed.height} pixels`);

    const splitter = content.locator('.analysis-modal-resizer-options');
    await expect(splitter).toHaveAttribute('aria-orientation', 'vertical');
    await splitter.focus();
    await page.keyboard.press('ArrowLeft');
    expect((await layout(content)).options).toBe(keyed.options + 16);
    await expect(splitter).toHaveAttribute('aria-valuenow', String(keyed.options + 16));
    const footer = content.locator('> .analysis-modal-resizer-statistics');
    await footer.focus();
    await page.keyboard.press('ArrowUp');
    expect((await layout(content)).footer).toBe(keyed.footer + 16);
    await closeView(page);
    expect(errors).toEqual([]);
  });

  await test.step('the next view of the same analysis opens at the size and splits last given', async () => {
    let content = await openView(page);
    const corner = content.locator('> .analysis-modal-edge-resize-se');
    await corner.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await content.locator('.analysis-modal-resizer-options').focus();
    await page.keyboard.press('Shift+ArrowLeft');
    const given = await layout(content);
    expect(await rememberedSize(page)).toMatchObject({ width: given.width, height: given.height, optionsWidth: given.options });
    await closeView(page);
    content = await openView(page);
    const reopened = await layout(content);
    expect([reopened.width, reopened.height, reopened.options, reopened.footer])
      .toEqual([given.width, given.height, given.options, given.footer]);
    await closeView(page);
    expect(errors).toEqual([]);
  });

  await test.step('a view sized on a large window stays inside a smaller one, and gets its size back', async () => {
    // A view given a size keeps a cap: in a smaller window it must not reach
    // past the screen's edges, with its header and close button out of reach.
    await page.setViewportSize({ width: 1440, height: 900 });
    const content = await openView(page);
    const corner = content.locator('> .analysis-modal-edge-resize-se');
    await corner.focus();
    await page.keyboard.press('End');
    const large = await layout(content);
    expect(large.left + large.width).toBeGreaterThan(1000);
    expect(large.top + large.height).toBeGreaterThan(700);

    for (const size of [{ width: 1000, height: 700 }, { width: 900, height: 520 }]) {
      await page.setViewportSize(size);
      await expect.poll(async () => {
        const box = await content.boundingBox();
        return box.x >= 8 - 0.5 && box.y >= 8 - 0.5
          && box.x + box.width <= size.width - 8 + 0.5 && box.y + box.height <= size.height - 8 + 0.5;
      }, { message: `the view is inside ${size.width} × ${size.height}` }).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(async () => {
      const { width, height } = await layout(content);
      return { width, height };
    }).toEqual({ width: large.width, height: large.height });
    expect(errors).toEqual([]);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the view fills the screen, edges hidden, with a 24 px grip on its split', async ({ page }) => {
    const errors = observeProductErrors(page);
    await openDataset(page);
    const content = await openView(page);
    const box = await content.boundingBox();
    expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, 390, 844]);
    await expect(content.locator('> .analysis-modal-edge-resize-se')).toBeHidden();
    const grip = content.locator('> .analysis-modal-resizer-statistics');
    await expect(grip).toBeVisible();
    expect(Math.round((await grip.boundingBox()).height)).toBe(24);
    await messageOverFullView(page, content);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  });
});
