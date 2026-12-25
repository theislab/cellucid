/**
 * On a phone the sidebar fills the screen, so its close control must stay on
 * screen too.
 *
 * The mobile layout makes the sidebar the full viewport width, so an open-state
 * toggle placed beside it would sit one pixel past the right edge and a phone
 * user would see only the menu, with no way to reach the plot behind it.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { chooseCategoricalField, waitForPageAtRest, whenStartupCodeLoaded } from './helpers/dataset-ready.mjs';
import { expectFloatingSettled, openPhoneSheet } from './helpers/panels.mjs';
import { pressAcross } from './helpers/press-across.mjs';
import { clearNotices } from './helpers/what-pages-said.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}`
  + '&dataset=current-ui&acceptance=mobile-layout-ci';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

function topmostAt(page, selectorAtPoint) {
  return page.evaluate(({ selector, at }) => {
    const element = document.querySelector(selector);
    const box = element.getBoundingClientRect();
    const x = at === 'viewport-center' ? innerWidth / 2 : box.x + box.width / 2;
    const y = at === 'viewport-center' ? innerHeight / 2 : box.y + box.height / 2;
    const hit = document.elementFromPoint(x, y);
    return hit === element || element.contains(hit);
  }, selectorAtPoint);
}

test('on a phone the panel is a sheet behind a bar: before the first dataset has loaded, from the bar and back, by a swipe, with the selection bar and a notice beside it', async ({ page }) => {
  await test.step('the full-screen menu opens and closes before the first dataset has loaded', async () => {
    // Hold every export request, so the first dataset cannot finish loading
    // while the menu is tried: its ✕ is the only way to the plot on a phone.
    let releaseCatalog;
    const catalogHeld = new Promise(resolve => { releaseCatalog = resolve; });
    await page.route('**/tests/browser/fixtures/catalog/**', async route => {
      await catalogHeld;
      await route.continue().catch(() => {});
    });
    await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    const sidebar = page.locator('#sidebar');
    await expect(sidebar).toHaveClass(/\bhidden\b/);
    await expect(page.locator('#dataset-name')).not.toHaveText(
      'Current UI fixture',
    );
    await page.locator('#phone-sheet-bar').tap();
    await expect(sidebar).not.toHaveClass(/\bhidden\b/);
    await page.locator('#sidebar-toggle').tap();
    await expect(sidebar).toHaveClass(/\bhidden\b/);
    // The dataset lands, and is named on the bar, while the bar is pressed: the press still opens the menu.
    await pressAcross(page, page.locator('#phone-sheet-name'), async () => {
      releaseCatalog();
      await expect(page.locator('#phone-sheet-name')).toHaveText('Current UI fixture');
    }, { position: { x: 20, y: 8 } });
    await expect(sidebar).not.toHaveClass(/\bhidden\b/);
  });

  await test.step('a phone starts with the plot, and the panel opens from its peek bar and closes back to it', async () => {
    // The sheet the step above left open is closed with its own control.
    await page.locator('#sidebar-toggle').tap();

    // The plot comes first: the panel waits as one bar at the foot of the
    // screen, naming the dataset, and covers nothing of the first frame.
    const sidebar = page.locator('#sidebar');
    const toggle = page.locator('#sidebar-toggle');
    const bar = page.locator('#phone-sheet-bar');
    await expect(sidebar).toHaveClass(/\bhidden\b/);
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#phone-sheet-name')).toHaveText('Current UI fixture');
    const viewport = page.viewportSize();
    const barBox = await bar.boundingBox();
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(viewport.height + 0.5);
    expect(barBox.height).toBeGreaterThanOrEqual(44);
    expect(barBox.height).toBeLessThan(viewport.height / 8);
    await expect.poll(
      () => topmostAt(page, { selector: '#glcanvas', at: 'viewport-center' }),
      { message: 'the plot is reachable from the first frame' },
    ).toBe(true);
    expect(await topmostAt(page, { selector: '#phone-sheet-bar', at: 'element' }), 'nothing covers the bar').toBe(true);

    // A tap opens the panel full screen, with its close control on screen.
    await bar.click();
    await expect(sidebar).not.toHaveClass(/\bhidden\b/);
    await expect(bar).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-label', 'Hide sidebar');
    // The sheet rises from the bar: where its control and content sit is
    // final, and read at one moment, once that is over.
    await expect.poll(() => sidebar.evaluate(element => element.getAnimations().length)).toBe(0);
    const openBox = await toggle.boundingBox();
    expect(openBox.x).toBeGreaterThanOrEqual(0);
    expect(openBox.y).toBeGreaterThanOrEqual(0);
    expect(openBox.x + openBox.width).toBeLessThanOrEqual(viewport.width);
    expect(
      await topmostAt(page, { selector: '#sidebar-toggle', at: 'element' }),
      'the close control is not covered by the sidebar',
    ).toBe(true);

    // The control sits in its own strip and covers no sidebar content.
    const firstContentTop = await page.evaluate(() => {
      const rendered = [...document.querySelector('#sidebar').children].find(
        child => {
          const style = getComputedStyle(child);
          return style.display !== 'none' && style.position !== 'absolute';
        },
      );
      return rendered.getBoundingClientRect().top;
    });
    expect(firstContentTop).toBeGreaterThanOrEqual(openBox.y + openBox.height);

    // Closed, it is the peek bar again, and the tab remembers which (a reload
    // of the tab opens the panel as it was left; never in the address).
    await toggle.click();
    await expect(sidebar).toHaveClass(/\bhidden\b/);
    await expect(bar).toBeVisible();
    await bar.click();
    await expect(sidebar).not.toHaveClass(/\bhidden\b/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    // The panel, its bar and its control are in the page's markup, so they show before the code that makes them work
    // has run: until then the panel is as the markup has it, and a press reaches a control nobody listens to.
    await waitForPageAtRest(page);
    await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
    expect(new URL(page.url()).search).not.toMatch(/sheet|sidebar/);
  });

  await test.step('an upward swipe on the peek bar opens the panel', async () => {
    // The reload above opened the sheet as it was left: closed again, the bar is back.
    await page.locator('#sidebar-toggle').tap();
    await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
    const bar = await page.locator('#phone-sheet-bar').boundingBox();
    const x = bar.x + bar.width / 2;
    const y = bar.y + bar.height / 2;
    await page.locator('#phone-sheet-bar').dispatchEvent('pointerdown', { clientX: x, clientY: y, pointerType: 'touch', isPrimary: true });
    await page.locator('#phone-sheet-bar').dispatchEvent('pointerup', { clientX: x, clientY: y - 60, pointerType: 'touch', isPrimary: true });
    await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
  });

  await test.step('the selection bar hides while the full-screen menu is open', async () => {
    await openPhoneSheet(page);
    const bar = page.locator('#select-bar');
    await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
    await expect(bar).toBeHidden();
    await page.locator('#sidebar-toggle').tap();
    await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
    await expect(bar).toBeVisible();
    // With Select mode off it is only the switch, centered at the bottom.
    await expect(page.locator('#select-bar-hint')).toBeHidden();
    await expect(page.locator('#select-bar-combine')).toBeHidden();
    // The bar is placed from the viewer's presented layout, which is published
    // on the frame after the menu closes; until then the shown switch row may
    // still be growing to its final width.
    const viewport = page.viewportSize();
    let box;
    await expect.poll(async () => {
      box = await page.locator('.select-bar-card').boundingBox();
      return Math.abs(box.x + box.width / 2 - viewport.width / 2);
    }).toBeLessThan(2);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    expect(box.width).toBeLessThan(viewport.width / 2);
  });

  await test.step('a notice covers neither the open menu, a window nor the open chat: a line beside them opens it', async () => {
    await openPhoneSheet(page);
    // The opening's own cards would be counted beside it.
    await clearNotices(page);
    // An error stays until dismissed, so it is there for the whole check.
    await page.evaluate(async () => {
      const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
      getNotificationCenter().error('Mobile layout probe notification');
    });
    const card = page.locator('.notification', { hasText: 'Mobile layout probe notification' });
    const line = page.locator('.notification-overflow-toggle');
    /** What of the notices lies over the menu's scroll box, a window or the chat, over the close button or outside the screen. */
    const over = () => page.evaluate(() => {
      const shown = element => element !== null && element.checkVisibility({ visibilityProperty: true }) && element.getClientRects().length > 0;
      const notices = [...document.querySelectorAll('.notification, .notification-overflow')].filter(shown).map(node => node.getBoundingClientRect());
      const kept = ['.sidebar-scroll', '#sidebar-toggle', '.floating-sheet.sheet-active', '#agent-dock', '#phone-sheet-bar']
        .map(selector => document.querySelector(selector)).filter(node => shown(node) && node.closest('#sidebar.hidden') === null);
      const meets = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      return {
        notices: notices.length,
        over: kept.filter(node => notices.some(box => meets(box, node.getBoundingClientRect()))).map(node => node.id || node.className),
        inside: notices.every(box => box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight),
      };
    });
    await expect(line).toHaveText('Show 1 earlier message · 1 failed');
    await expect(card).toBeHidden();
    await expect.poll(over).toEqual({ notices: 1, over: [], inside: true });
    // The line opens the notice over the menu, until it is folded again.
    await line.tap();
    await expect(card).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await expect(page.locator('#sidebar')).not.toHaveClass(/hidden/);

    // A window as high as it goes, over the menu: the line stands above it, and so does the menu's close button.
    await page.locator('.analysis-mode[data-mode="simple"] .analysis-mode-copy-btn').dispatchEvent('click');
    const sheet = page.locator('#floating-panels-root > .floating-sheet.sheet-active');
    const grip = sheet.locator('> .floating-sheet-grip');
    await expect(grip).toHaveAttribute('aria-valuenow', '75');
    await grip.tap();
    await expect(grip).toHaveAttribute('aria-valuenow', '100');
    await expect.poll(over).toEqual({ notices: 1, over: [], inside: true });

    // The menu closed, nothing but the window fills the screen: still the line, until the window is low enough for the notice.
    await page.locator('#sidebar-toggle').tap();
    await expect(page.locator('#sidebar')).toHaveClass(/hidden/);
    await expect(line).toBeVisible();
    await expect.poll(over).toEqual({ notices: 1, over: [], inside: true });
    await grip.tap();
    await expect(grip).toHaveAttribute('aria-valuenow', '40');
    await expect(card).toBeVisible();
    await expect.poll(over).toEqual({ notices: 1, over: [], inside: true });

    // The window closed, the notice stands on the plot, and a finger on its words reaches what is under it.
    await sheet.locator('.accordion-close-btn').tap();
    await expect(sheet).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(card).toHaveClass(/notification-enter/);
    await expect.poll(() => card.evaluate(element => getComputedStyle(element).transform)).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    await expect.poll(over).toEqual({ notices: 1, over: [], inside: true });
    expect(await card.evaluate(element => {
      const hit = (box, along) => document.elementFromPoint(box.left + box.width * along, box.top + box.height / 2);
      const button = element.querySelector('button');
      return {
        wordsLetThrough: !element.contains(hit(element.getBoundingClientRect(), 1 / 3)),
        buttonHit: button.contains(hit(button.getBoundingClientRect(), 1 / 2)),
      };
    })).toEqual({ wordsLetThrough: true, buttonHit: true });

    // The chat open, too.
    await page.locator('#agent-chat-toggle').click();
    await expect(page.locator('#agent-chat-input')).toBeVisible();
    await expect.poll(over).toEqual({ notices: 1, over: [], inside: true });
  });
});

test('on a phone the controls are sized for a finger, shown without hover, and a floating panel fits the screen and moves under a finger', async ({ page }) => {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openPhoneSheet(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');

  await test.step('a phone gets fingertip-sized icon controls', async () => {
    // The icon-only controls are drawn for a cursor: 16px field actions and
    // legend buttons, 20px panel buttons, 10px page swatches. On a touch screen
    // they are drawn 36px square (swatches and checkboxes 16-20px), and the
    // boxed ones reach a 42px hit area past that (ui-type-and-touch.spec.mjs);
    // the desktop layout keeps its density, which `ui-visual-consistency.spec.mjs`
    // covers.
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches))
      .toBe(true);
    // The fixture opens colored by cell_type, so its three rows are there
    // before the choice; the legend the choice builds anew is measured once
    // the choice is done.
    await chooseCategoricalField(page, 'Current UI fixture', 'cell_type');
    await expect(page.locator('.legend-item')).toHaveCount(3);

    const sizes = await page.evaluate(() => {
      const measure = selector => [...document.querySelectorAll(selector)]
        .filter(element => element.getClientRects().length > 0)
        .map(element => {
          const box = element.getBoundingClientRect();
          return { selector, width: box.width, height: box.height };
        });
      return [
        ...measure('.field-actions > .icon-btn'),
        ...measure('.legend-rename-btn'),
        ...measure('.legend-delete-btn'),
        ...measure(
          '.accordion-panel:has(> #session-section) > .accordion-panel-actions'
          + ' > .accordion-undock-btn',
        ),
        ...measure('.disclosure-header-row > .accordion-copy-btn'),
        ...measure('.highlight-page-add-btn'),
      ];
    });
    expect(sizes.length).toBeGreaterThan(10);
    for (const size of sizes) {
      expect(size.width, size.selector).toBeGreaterThanOrEqual(36);
      expect(size.height, size.selector).toBeGreaterThanOrEqual(36);
    }

    const swatch = await page.locator('.legend-swatch').first().boundingBox();
    expect(swatch.width).toBeGreaterThanOrEqual(20);
    const pageSwatch = await page.locator('.highlight-page-color').first()
      .boundingBox();
    expect(pageSwatch.width).toBeGreaterThanOrEqual(16);

    // The larger tab buttons must not squeeze the page name out of its tab.
    await page.locator('#add-highlight-page').click();
    await expect(page.locator('.highlight-page-tab')).toHaveCount(2);
    for (const name of await page.locator('.highlight-page-tab-name').all()) {
      const fits = await name.evaluate(
        element => element.scrollWidth <= element.clientWidth + 1
          && element.clientWidth > 0,
      );
      expect(fits).toBe(true);
    }
    for (const control of await page.locator(
      '.highlight-page-tab-combine, .highlight-page-tab-delete',
    ).all()) {
      const box = await control.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
    }
  });

  await test.step('a screen without hover shows the controls that wait for one', async () => {
    // The analysis copy buttons (35% opacity), the page-tab buttons (50%) and the
    // plot toolbar (invisible) wait for a pointer to hover them, so on a phone they
    // would look disabled for good.
    await whenStartupCodeLoaded(page);
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches))
      .toBe(true);
    const opacities = await page.evaluate(() =>
      [...document.querySelectorAll(
        '.disclosure-header-row > .accordion-copy-btn,'
        + ' .highlight-page-tab-combine, .highlight-page-tab-delete',
      )].map(element => Number(getComputedStyle(element).opacity)));
    expect(opacities.length).toBeGreaterThan(5);
    for (const opacity of opacities) expect(opacity).toBeGreaterThanOrEqual(0.9);
    // It has no Alt key either: the tool's line names Select mode alone.
    const gesture = page.locator('#highlight-mode-description');
    expect(await gesture.locator('.combine-help-touch').evaluate(line => getComputedStyle(line).display)).toBe('inline');
    expect(await gesture.locator('.combine-help-keys').evaluate(line => getComputedStyle(line).display)).toBe('none');
  });

  await test.step('a floating panel as tall as a phone fits it, upright and turned, its content scrolling inside', async () => {
    // The Keyboard shortcuts list (with the history's and the
    // chat's keys) is about as tall as a phone's screen, and taller than a
    // turned one. A floating window is never taller than the area windows may
    // use — below the toggle, above the panel's bar — and what it cannot show
    // scrolls inside it, upright, turned and back.
    const panel = page.locator('.accordion-panel:has(> #shortcuts-section)');
    await panel.locator('> .accordion-panel-actions > .accordion-undock-btn').click();
    await expectFloatingSettled(panel);
    const fits = { inside: true, contentInside: true, scrollsWhenCut: true };
    const fitOf = async () => {
      const { cut: _cut, ...rest } = await floatingFit(page, 'shortcuts-section');
      return rest;
    };
    await expect.poll(fitOf).toEqual(fits);
    await page.locator('#sidebar-toggle').click();
    await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
    await expect.poll(fitOf).toEqual(fits);
    await page.setViewportSize({ width: 844, height: 390 });
    // Turned, the list is cut by the screen: it scrolls inside the window.
    await expect.poll(() => floatingFit(page, 'shortcuts-section'), { message: 'inside 844 × 390' })
      .toEqual({ ...fits, cut: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(fitOf, { message: 'inside 390 × 844 again' }).toEqual(fits);
    // The window is docked again and the sheet reopened, as the next step finds them.
    await panel.locator('> .accordion-panel-actions > .accordion-dock-btn').click();
    await expect(panel).not.toHaveClass(/\baccordion-floating\b/);
    await openPhoneSheet(page);
  });

  await test.step('a finger moves a floating panel by its header', async () => {
    // Floating panels take touch: once undocked on a touch screen a panel can be
    // moved and resized, not only docked back (the drag handlers do not return
    // early for a touch pointer). The panel is one shorter than the
    // screen (Navigation), so a drag has room to move it; one as tall as the
    // area (Keyboard shortcuts, above) is held at its top.
    const panel = page.locator('.accordion-panel:has(> #navigation-section)');
    await panel.locator('> .accordion-panel-actions > .accordion-undock-btn').click();
    // The start position is read once the lift, which scales the frame, is over.
    await expectFloatingSettled(panel);
    // Close the full-screen sidebar so the panel has room to move.
    await page.locator('#sidebar-toggle').click();
    await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
    // The panel's bar shows at the foot of the screen, and the floating panel
    // is moved clear of it: the way back to the panel stays in reach.
    const barTop = (await page.locator('#phone-sheet-bar').boundingBox()).y;
    await expect.poll(async () => {
      const box = await panel.boundingBox();
      return box.y + box.height <= barTop + 0.5;
    }).toBe(true);

    const before = await panel.boundingBox();
    await page.evaluate(() => {
      const summary = document.querySelector('#navigation-section > summary');
      const box = summary.getBoundingClientRect();
      const start = { x: box.left + 40, y: box.top + box.height / 2 };
      const fire = (type, dx, dy) => summary.dispatchEvent(new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: 'touch',
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: start.x + dx,
        clientY: start.y + dy,
      }));
      fire('pointerdown', 0, 0);
      for (let step = 1; step <= 6; step++) fire('pointermove', step * 4, step * -25);
      fire('pointerup', 24, -150);
    });
    // It moves up by the drag, as far as the top margin (8 px) lets it.
    expect(before.y).toBeGreaterThan(8 + 8);
    await expect.poll(async () => Math.round((await panel.boundingBox()).y))
      .toBe(Math.round(Math.max(8, before.y - 150)));
    expect(await page.evaluate(() => getComputedStyle(
      document.querySelector('#navigation-section > summary'),
    ).touchAction)).toBe('none');
  });
});

/**
 * Where a floating panel stands against the area windows may use: the screen
 * below the sidebar's toggle (while it shows) and above the panel's bar
 * (while it shows), and how its content scrolls inside it.
 */
function floatingFit(page, panelId) {
  return page.evaluate((id) => {
    const frame = document.querySelector(`.accordion-panel:has(> #${id})`);
    const content = frame.querySelector('.accordion-content');
    const shown = element => element !== null && element.getClientRects().length > 0;
    const bar = document.getElementById('phone-sheet-bar');
    const toggle = document.getElementById('sidebar-toggle');
    const box = frame.getBoundingClientRect();
    const areaTop = shown(toggle) ? toggle.getBoundingClientRect().bottom : 0;
    const areaBottom = shown(bar) ? bar.getBoundingClientRect().top : innerHeight;
    return {
      inside: box.left >= 8 - 0.5 && box.right <= innerWidth - 8 + 0.5
        && box.top >= areaTop + 8 - 0.5 && box.bottom <= areaBottom - 8 + 0.5,
      contentInside: content.getBoundingClientRect().bottom <= box.bottom + 0.5,
      // What does not fit scrolls inside the window.
      scrollsWhenCut: content.scrollHeight <= content.clientHeight + 1
        || getComputedStyle(content).overflowY === 'auto',
      cut: content.scrollHeight > content.clientHeight + 1,
    };
  }, panelId);
}
