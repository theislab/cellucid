/**
 * Keyboard paths of menus, legend swatches and the shortcuts, held where they
 * show: in the running browser.
 *
 * - Tab in an open menu goes to the control after its opener (Shift+Tab to the
 *   one before it): an open menu is moved to the end of the page so no panel
 *   clips it, and the browser's Tab would go on from there to the page's first
 *   stop (the plot) unless the menu hands focus back to its opener first.
 * - Tab out of the gene search closes its list, which is no stop of its own.
 * - A button that turns itself off while what it started runs (Undo) has the
 *   focus again when it comes on; one that stays off (the last Redo) or is
 *   hidden (Clear views) leaves it with the control beside it, the trash of a
 *   deleted field with the list of fields, or the section where that was the
 *   last one. The tour gives it back to the button that started it. A question that takes something away opens on Cancel,
 *   and the Enter that opened it, held down, does not answer it.
 * - The history search's Filter says its menu is open while open; the shared
 *   menu owns its button's `aria-expanded` and `aria-controls`.
 * - The legend's color swatches show a visible focus ring (an invisible color
 *   input is laid over the swatch, so the swatch draws it).
 * - In a contrast theme (forced colors) the swatches keep their colors and the
 *   chosen selection tool is told from the others.
 * - A shortcut pressed right after an (i) tip went with its panel's redraw (the
 *   Community annotation panel draws itself again when the network drops) acts
 *   on the page: a tip no longer shown holds no focus and keeps no keys.
 * - A control pressed with the pointer has the focus, in an engine that gives it
 *   none too (Safari on macOS), and shows no ring: the keyboard goes on from it.
 * - `?` with the sidebar hidden shows the sidebar and moves focus to the panel,
 *   instead of opening the shortcuts inside the hidden, inert sidebar.
 * - On a page that runs none of Cellucid's code, WebKit gives the focus by the
 *   same rules on Linux (`helpers/focus-as-on-a-mac.mjs`) as on a Mac, where the
 *   engine does it itself.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { answerByKey, tabKey } from './helpers/dialog-keys.mjs';
import { pressWithoutFocus } from './helpers/press-without-focus.mjs';
import { goOffline } from './helpers/offline.mjs';
import { clearNotices } from './helpers/what-pages-said.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}` +
  '&dataset=current-ui&acceptance=keyboard-menus-and-focus-ci';

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function openApp(page) {
  const errors = observeProductErrors(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForPageAtRest(page);
  return errors;
}

const activeId = page => page.evaluate(() => document.activeElement?.id ?? '');

test('WebKit alone: Tab passes over a button, a checkbox and a link, Option+Tab does not, and a press gives them no focus, nor a ring to what a script focuses next', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'the other engines focus what is pressed, and Tab goes to every control');
  await page.route('**/bare-controls.html', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>bare controls</title><input id="first"><button id="button">Button</button>'
      + '<input id="box" type="checkbox"><a id="link" href="#there">Link</a>'
      + '<details><summary id="head">Head <button id="inside">Inside</button></summary></details><div id="stop" tabindex="0">Stop</div><input id="last">',
  }));
  await page.goto('/bare-controls.html');
  const pressed = async key => {
    await page.keyboard.press(key);
    return activeId(page);
  };
  await page.locator('#first').focus();
  expect([await pressed('Tab'), await pressed('Tab'), await pressed('Tab'), await pressed('Shift+Tab'), await pressed('Shift+Tab'), await pressed('Shift+Tab')])
    .toEqual(['head', 'stop', 'last', 'stop', 'head', 'first']);
  expect([await pressed(tabKey(browserName)), await pressed(tabKey(browserName)), await pressed(tabKey(browserName))]).toEqual(['button', 'box', 'link']);
  // A button in a summary leaves the focus to the summary.
  for (const [id, holder] of [['button', ''], ['box', ''], ['link', ''], ['inside', 'head'], ['head', 'head'], ['stop', 'stop']]) {
    await page.locator('#first').focus();
    await page.locator(`#${id}`).click();
    expect(await activeId(page), `pressed: ${id}`).toBe(holder);
  }
  const ringAfterAScript = () => page.locator('#box').evaluate(box => {
    box.focus();
    return box.matches(':focus-visible');
  });
  await page.keyboard.press('ArrowDown');
  await page.locator('#button').click();
  expect(await ringAfterAScript(), 'after a press').toBe(false);
  await page.locator('#stop').focus();
  await page.keyboard.press('ArrowDown');
  expect(await ringAfterAScript(), 'after a key').toBe(true);
});

test('keyboard menus and focus: Tab out of an open menu, a menu built for the moment, the legend swatch ring, a key after a tip went with its panel, ? over a hidden sidebar, and the legend by the arrows', async ({ page, browserName }) => {
  const errors = await openApp(page);

  await test.step('Tab and Shift+Tab leave an open menu to the controls beside its button', async () => {
    const open = page.locator('#user-data-open-btn');
    await expect(open).toBeEnabled();
    // The stops on either side of Open…, as the page orders them.
    await open.focus();
    await page.keyboard.press('Tab');
    const after = await activeId(page);
    await open.focus();
    await page.keyboard.press('Shift+Tab');
    const before = await activeId(page);
    expect(after).not.toBe('');
    expect(before).not.toBe('');

    for (const [key, expected] of [['Tab', after], ['Shift+Tab', before]]) {
      await open.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#user-data-open-menu')).toBeVisible();
      await expect(open).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('#user-data-open-menu [role="menuitem"]').first()).toBeFocused();
      await page.keyboard.press(key);
      await expect(page.locator('#user-data-open-menu')).toBeHidden();
      await expect(open).toHaveAttribute('aria-expanded', 'false');
      expect(await activeId(page), `${key} from the open menu`).toBe(expected);
    }
  });

  await test.step('a menu built for the moment states itself open on its button and returns focus', async () => {
    await page.evaluate(() => { document.getElementById('state-section').open = true; });
    const search = page.locator('#history-search-btn');
    await expect(search).toBeEnabled();
    await search.click();
    const filter = page.locator('#history-filter-btn');
    await expect(filter).toBeVisible();
    await filter.focus();
    await page.keyboard.press('Enter');
    const menu = page.locator('.popup-menu[role="menu"]');
    await expect(menu).toBeVisible();
    await expect(filter).toHaveAttribute('aria-expanded', 'true');
    const menuId = await menu.getAttribute('id');
    expect(menuId).toBeTruthy();
    await expect(filter).toHaveAttribute('aria-controls', menuId);
    await expect(menu.locator('.open-menu-item').first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(menu.locator('.open-menu-item').last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(filter).toBeFocused();
    await expect(filter).toHaveAttribute('aria-expanded', 'false');
    await expect(filter).not.toHaveAttribute('aria-controls', /./);

    // Tab: closed, and focus goes on from Filter, not to the top of the page.
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(menu).toHaveCount(0);
    expect(await activeId(page)).not.toBe('glcanvas');
    expect(await page.evaluate(() => document.getElementById('history-filter-btn')
      .compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  });

  await test.step('the gene list closes when Tab leaves its search', async () => {
    await page.evaluate(() => { document.getElementById('coloring-filtering-section').open = true; });
    const search = page.locator('#gene-expression-search');
    const list = page.locator('#gene-expression-dropdown');
    await search.focus();
    await expect(list).toBeVisible();
    await page.keyboard.press(tabKey(browserName));
    await expect(list).toBeHidden();
    await expect(search).not.toBeFocused();
    expect(await page.evaluate(() => document.activeElement !== document.body
      && !document.getElementById('gene-expression-dropdown').contains(document.activeElement))).toBe(true);
  });

  await test.step('a button that turns itself off keeps the keyboard; a red question opens on Cancel', async () => {
    const select = page.locator('#categorical-field');
    const trash = page.locator('#delete-categorical-field');
    await select.selectOption({ label: 'cell_type' });
    await expect(trash).toBeEnabled();
    // A step before the deletion, so Undo has one left after it.
    await page.locator('#legend-visibility').getByRole('button', { name: 'Hide all' }).click();
    await page.locator('#legend-visibility').getByRole('button', { name: 'Show all' }).click();
    await trash.focus();
    // Held: the key repeats after the question has opened.
    await page.keyboard.down('Enter');
    const cancel = page.locator('.confirm-dialog-cancel');
    await expect(cancel).toBeFocused();
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(cancel).toBeFocused();
    await answerByKey(page.locator('.confirm-dialog-confirm'));
    await expect(trash).toBeDisabled();
    // The dataset's one categorical field: its list is off too, and the section goes on.
    await expect(page.locator('#coloring-filtering-section > summary')).toBeFocused();

    await page.evaluate(() => { document.getElementById('state-section').open = true; });
    const undo = page.locator('#history-undo-btn');
    await undo.focus();
    await page.keyboard.press('Enter');
    await expect(select.locator('option', { hasText: 'cell_type' })).toHaveCount(1);
    await expect(undo).toBeEnabled();
    await expect(undo).toBeFocused();

    // One that stays off, or is hidden by its own press, hands the keyboard to the control beside it.
    const redo = page.locator('#history-redo-btn');
    await redo.focus();
    await page.keyboard.press('Enter');
    await expect(redo).toBeDisabled();
    await expect(undo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(select.locator('option', { hasText: 'cell_type' })).toHaveCount(1);

    await page.evaluate(() => { document.getElementById('compare-views-section').open = true; });
    const keep = page.locator('#split-keep-view-btn');
    await keep.focus();
    await page.keyboard.press('Enter');
    const clear = page.locator('#split-clear-btn');
    await expect(clear).toBeEnabled();
    await clear.focus();
    await page.keyboard.press('Enter');
    await expect(clear).toBeHidden();
    await expect(keep).toBeFocused();
  });

  await test.step('the tour gives the keyboard back to the button it was started with, however it ends', async () => {
    const more = page.locator('#history-menu-btn');
    const bar = page.locator('.history-tour-bar');
    for (const key of ['Escape', 'Enter']) {
      await more.focus();
      await page.keyboard.press('Enter');
      await page.getByRole('menuitem', { name: 'Play as a tour' }).press('Enter');
      await expect(bar.locator('[data-tour-action="pause"]')).toBeFocused();
      if (key === 'Enter') await bar.locator('[data-tour-action="stop"]').focus();
      await page.keyboard.press(key);
      await expect(bar).toHaveCount(0);
      await expect(more).toBeFocused();
    }
  });

  await test.step('a card that goes passes the keyboard on: to the next card, and from the last one back to where it was', async () => {
    // The cards of the steps before would be the next ones.
    await clearNotices(page);
    const before = page.locator('#shortcuts-section > summary');
    await before.focus();
    await page.evaluate(async () => {
      const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
      const center = getNotificationCenter();
      center.info('The first card.', { duration: 0, action: { label: 'Show the first', run: () => {} } });
      const job = center.loading('Card of a job', { onCancel: () => { center.complete(job, 'Stopped.'); } });
      center.reveal(job);
    });
    const card = text => page.locator('.notification:not(.notification-exit)', { hasText: text });
    // The job's Cancel goes as the job ends; the card stays, with its ×.
    await card('Card of a job').getByRole('button', { name: 'Cancel', exact: true }).focus();
    await page.keyboard.press('Enter');
    const dismiss = card('Card of a job').getByRole('button', { name: 'Dismiss', exact: true });
    await expect(dismiss).toBeFocused();
    await card('The first card.').getByRole('button', { name: 'Show the first' }).focus();
    await page.keyboard.press('Enter');
    await expect(card('The first card.')).toHaveCount(0);
    expect(await card('Card of a job').evaluate(element => element.contains(document.activeElement))).toBe(true);
    await dismiss.focus();
    await page.keyboard.press('Enter');
    await expect(card('Card of a job')).toHaveCount(0);
    await expect(before).toBeFocused();
    // What had it before is gone: it goes on from the plot, the page's first stop, not in the card what was chosen brings.
    await page.evaluate(async () => {
      const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
      const center = getNotificationCenter();
      center.info('A card that asks.', { duration: 0, action: { label: 'Go on', run: () => { center.info('What it brought.', { duration: 0 }); } } });
      const gone = document.body.appendChild(document.createElement('button'));
      gone.focus();
      // Not the one of a card still leaving.
      document.querySelector('.notification:not(.notification-exit) .notification-action').focus();
      gone.remove();
    });
    await page.keyboard.press('Enter');
    await expect(card('A card that asks.')).toHaveCount(0);
    await expect(card('What it brought.')).toBeVisible();
    await expect(page.locator('.notification')).toHaveCount(1);
    await expect(page.locator('#glcanvas')).toBeFocused();
    await clearNotices(page);
  });

  await test.step('a legend color swatch shows the focus ring its invisible input cannot', async () => {
    await page.evaluate(() => { document.getElementById('coloring-filtering-section').open = true; });
    await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
    // The legend is drawn again as the field is chosen, also where it stood: a control focused before would go with it.
    await whenActionsDone(page);
    const checkbox = page.locator('.legend-item').first().locator('input[type="checkbox"]');
    const input = page.locator('.legend-item').first().locator('.legend-color-input');
    await checkbox.focus();
    if (browserName === 'webkit') {
      // WebKit leaves an <input type="color"> out of the Tab order, Option held
      // or not (on macOS and Linux Tab goes from the checkbox to the
      // label): the key moves focus as the keyboard does, and the input is then
      // focused after it, still a keyboard focus (`:focus-visible`).
      await page.keyboard.press(tabKey(browserName));
      await input.focus();
    } else {
      await page.keyboard.press('Tab');
    }
    await expect(input).toBeFocused();
    const ring = await page.locator('.legend-item').first().locator('.legend-swatch').evaluate(swatch => {
      const style = getComputedStyle(swatch);
      return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
    });
    expect(ring).toEqual({ style: 'solid', width: 2 });
    // A pointer focus draws no ring (`:focus-visible` only).
    await page.locator('#glcanvas').focus();
    const idle = await page.locator('.legend-item').first().locator('.legend-swatch')
      .evaluate(swatch => getComputedStyle(swatch).outlineStyle);
    expect(idle).toBe('none');
  });

  await test.step('the legend is one row of the Tab order; the arrows go from category to category, F2 renames one', async () => {
    const rows = page.locator('.legend-item');
    const last = await rows.count() - 1;
    expect(last).toBeGreaterThan(0);
    const box = index => rows.nth(index).locator('input[type="checkbox"]');
    const stops = () => rows.evaluateAll(all => all.map(row => [...row.querySelectorAll('button, input, [tabindex]')]
      .filter(control => control.tabIndex >= 0).length > 0));
    const only = index => Array.from({ length: last + 1 }, (_, at) => at === index);
    await box(0).focus();
    expect(await stops()).toEqual(only(0));
    await page.keyboard.press('ArrowDown');
    await expect(box(1)).toBeFocused();
    expect(await stops()).toEqual(only(1));
    await page.keyboard.press('End');
    await expect(box(last)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(box(last)).toBeFocused();
    await page.keyboard.press('Home');
    await expect(box(0)).toBeFocused();
    // The same control of the next row, one a row shows only while it is used.
    await rows.nth(0).locator('.legend-rename-btn').focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1).locator('.legend-rename-btn')).toBeFocused();
    // Past the row's last control, Tab leaves the list.
    await rows.nth(1).locator('.legend-delete-btn').focus();
    await page.keyboard.press(tabKey(browserName));
    expect(await page.evaluate(() => document.activeElement.closest('.legend-item') === null)).toBe(true);

    const name = rows.nth(1).locator('.legend-label');
    const before = await name.locator('.legend-label-main').textContent();
    await name.focus();
    await page.keyboard.press('F2');
    const editor = rows.nth(1).locator('.inline-rename-input');
    await expect(editor).toBeFocused();
    await editor.fill(`${before} again`);
    await page.keyboard.press('Enter');
    await expect(rows.nth(1).locator('.legend-label-main')).toHaveText(`${before} again`);
    await expect(rows.nth(1).locator('.legend-label')).toBeFocused();
    // The name taken back: the list is drawn again, and the name in that place keeps the keyboard.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(rows.nth(1).locator('.legend-label-main')).toHaveText(before);
    await expect(rows.nth(1).locator('.legend-label')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(rows.nth(1).locator('.legend-label-main')).toHaveText(`${before} again`);
    await expect(rows.nth(1).locator('.legend-label')).toBeFocused();
    // A category deleted: the list, drawn again, keeps the keyboard at that place.
    await rows.nth(1).locator('.legend-delete-btn').focus();
    await page.keyboard.press('Enter');
    await answerByKey(page.locator('.confirm-dialog-confirm'));
    await expect(page.locator('.legend-label-main', { hasText: `${before} again` })).toHaveCount(0);
    await expect(rows.nth(1).locator('.legend-delete-btn')).toBeFocused();
  });

  await test.step('in a contrast theme a category keeps its color, a mark takes its words\' color, and what is chosen differs from its neighbors', async () => {
    // WebKit has no contrast themes (Playwright cannot ask it for one).
    if (browserName === 'webkit') return;
    const colorOf = selector => page.locator(selector).first().evaluate(element => getComputedStyle(element).backgroundColor);
    await page.evaluate(() => { document.getElementById('highlighted-cells-section').open = true; });
    const swatch = await colorOf('.legend-item .legend-swatch');
    await page.emulateMedia({ forcedColors: 'active' });
    expect(await colorOf('.legend-item .legend-swatch')).toBe(swatch);
    // A mark is drawn in the color the theme gives its words, not in the page's own.
    const toggle = page.locator('#sidebar-toggle');
    const words = await toggle.evaluate(element => getComputedStyle(element).color);
    expect(await colorOf('#sidebar-toggle > .shape')).toBe(words);
    const tools = '#highlighted-cells-section .btn[aria-pressed=';
    expect(await colorOf(`${tools}"true"]`)).not.toBe(await colorOf(`${tools}"false"]`));
    await page.emulateMedia({ forcedColors: 'none' });
  });

  await test.step('a shortcut pressed right after a tip went with its panel\'s redraw acts on the page', async () => {
    await page.evaluate(() => { document.getElementById('community-annotation-section').open = true; });
    const about = page.locator('#community-annotation-controls button.info-btn[aria-label="About community annotation"]');
    await about.click();
    const tip = page.locator(`#${await about.getAttribute('aria-controls')}`);
    await expect(tip).toBeFocused();
    // The network drops: the panel draws itself again, without the open tip.
    await goOffline(page.context());
    await expect(about).toHaveAttribute('aria-expanded', 'false');
    await page.context().setOffline(false);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await page.keyboard.press('h');
    await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
    await page.keyboard.press('h');
    await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
  });

  await test.step('what the pointer pressed has the focus where the engine gives it none, with no ring, and the keyboard goes on from it', async () => {
    await pressWithoutFocus(page);
    const holdsFocus = async control => {
      await expect(control).toBeFocused();
      expect(await control.evaluate(element => element.matches(':focus-visible')), 'a ring around what the pointer pressed').toBe(false);
    };
    await page.evaluate(() => {
      for (const id of ['session-section', 'highlighted-cells-section', 'state-section', 'visualization-section', 'shortcuts-section']) {
        document.getElementById(id).open = true;
      }
    });

    for (const pressed of ['#highlight-mode-lasso', '#highlight-mode-annotation', '#shortcuts-section > summary']) {
      await page.locator(pressed).click();
      await holdsFocus(page.locator(pressed));
    }

    // A slider let go beside its track goes on by the arrows.
    const slider = page.locator('#lighting-strength');
    // The sections just opened hold what they show: nothing moves the slider between the look at its place and the press.
    await waitForPageAtRest(page);
    await slider.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await slider.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width * 0.6, y + height * 4);
    await page.mouse.up();
    await holdsFocus(slider);
    const at = Number(await slider.inputValue());
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue(String(at + 1));

    // A checkbox by its words; then it is undone with the pointer, and the slider with Enter.
    const cellInfo = page.locator('#cell-info-toggle');
    await page.getByText('Show cell info', { exact: true }).click();
    await expect(cellInfo).not.toBeChecked();
    await holdsFocus(cellInfo);
    const undo = page.locator('#history-undo-btn');
    // The checkbox's step is the last one only once it is recorded.
    await whenActionsDone(page);
    await undo.click();
    await expect(cellInfo).toBeChecked();
    await expect(undo).toBeEnabled();
    await holdsFocus(undo);
    // An undo that takes longer than a frame: the engine takes the focus from the button that is off.
    expect(await undo.evaluate(async button => {
      const frame = () => new Promise(resolve => { requestAnimationFrame(resolve); });
      button.disabled = true;
      await frame();
      await frame();
      const taken = document.activeElement !== button;
      button.disabled = false;
      return taken;
    }), 'the focus of a button that is off').toBe(true);
    await holdsFocus(undo);
    await page.keyboard.press('Enter');
    await expect(slider).not.toHaveValue(String(at + 1));

    // A menu and a tip give the focus back to the button that opened them.
    for (const [opener, opened] of [['#user-data-open-btn', '#user-data-open-menu'], ['#cell-info-info-btn', '#cell-info-info-tooltip']]) {
      await page.locator(opener).click();
      await expect(page.locator(opened)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator(opened)).toBeHidden();
      await expect(page.locator(opener)).toBeFocused();
    }

    // A card's button has it by the time it acts.
    await page.evaluate(async () => {
      const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
      getNotificationCenter().info('A card to act on.', {
        duration: 0, action: { label: 'Act', run: () => { window.__focusedAsItActed = document.activeElement.textContent; } },
      });
    });
    await page.locator('.notification', { hasText: 'A card to act on.' }).getByRole('button', { name: 'Act', exact: true }).click();
    expect(await page.evaluate(() => window.__focusedAsItActed)).toBe('Act');

    // A press that was kept from moving the focus (as a list keeps it in its search) leaves it where it is.
    const search = page.locator('#gene-expression-search');
    await search.focus();
    await page.evaluate(() => document.getElementById('highlight-mode-annotation')
      .addEventListener('mousedown', event => event.preventDefault(), { once: true }));
    await page.locator('#highlight-mode-annotation').click();
    await expect(search).toBeFocused();
  });

  await test.step('? shows a hidden sidebar and moves focus to the keyboard shortcuts', async () => {
    await page.locator('#glcanvas').focus();
    await page.keyboard.press('h');
    await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
    await page.keyboard.press('?');
    await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
    await expect(page.locator('#shortcuts-section')).toHaveAttribute('open', '');
    await expect(page.locator('#shortcuts-section > summary')).toBeFocused();
    await expect(page.locator('#shortcuts-section > summary')).toBeInViewport();
  });
  expect(errors).toEqual([]);
});
