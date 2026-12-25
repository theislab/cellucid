/**
 * Undo and redo from the keys (`ui/modules/state/keyboard.js`), with the
 * focus where a person leaves it: a slider just dragged, a checkbox just
 * clicked. Only text fields keep their own undo; a slider, a checkbox and a
 * select have none, so Ctrl/⌘+Z undoes the step they made (History tip:
 * "except while you type in a field"). A section opened or closed is no step
 * by default, nor is a row of Analysis or its options, so Ctrl/⌘+Z after it undoes the
 * change before it. A press on
 * what a person drags (a section's header, a window's edge, the sidebar's
 * edge, the plot) takes the focus from a field typed in before, so the key
 * after it is the history's; a theme change is no step while the panels and
 * the theme are not recorded, and the background it moves follows it. Ctrl/⌘+A
 * selects the page's text, and what is pressed after it (the plot, a slider,
 * an edge, a button) does what it always does.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { selectAllText } from './helpers/select-all.mjs';
import { takeSteps, waitForHistory } from './helpers/state-history.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-keys`;

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function open(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  await openCollapsedPanels(page);
  await waitForPageAtRest(page);
}

/** The step shown, how many steps there are, and every domain's fingerprint, once nothing is under way. */
function settled(page) {
  return page.evaluate(async () => {
    const { getStateDomains } = await import('/assets/js/app/actions/index.js');
    const { stateFingerprint } = await import('/assets/js/app/state/domains/fingerprint.js');
    const history = window._cellucidHistories.current();
    await history.idle();
    const { steps, headId } = history.active;
    return { head: headId, steps: steps.length ?? steps.size, domains: (await stateFingerprint(getStateDomains())).domains };
  });
}

/** The panel's text fields but the find field, which empties itself when it is left. */
const TEXT_FIELDS = '#sidebar input:is([type="search"], [type="text"]):not(#find-field):visible';

test('Ctrl/⌘+Z with a control focused: a slider, a checkbox, a section\'s header after a highlight, a text field', async ({ page, browserName }) => {
  const errors = observeProductErrors(page);
  await open(page);

  // WebKit does not focus a slider it drags, so there the key never meets a focused slider.
  if (browserName !== 'webkit') {
    await test.step('a slider dragged, then Ctrl/⌘+Z with the slider focused, undoes the drag exactly', async () => {
      const slider = page.locator('#point-size');
      await slider.scrollIntoViewIfNeeded();
      const before = await settled(page);
      const box = await slider.boundingBox();
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width * 0.3, y);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.width * 0.3 + i * 8, y);
      await page.mouse.up();
      await expect.poll(async () => (await settled(page)).steps).toBe(before.steps + 1);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('point-size');
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(async () => (await settled(page)).head).toBe(before.head);
      expect((await settled(page)).domains).toEqual(before.domains);
    });
  }

  await test.step('a checkbox clicked, then Ctrl/⌘+Z with the checkbox focused, undoes it', async () => {
    const before = await settled(page);
    const box = page.locator('#sidebar input[type="checkbox"]:visible').first();
    await box.scrollIntoViewIfNeeded();
    await box.click();
    await expect.poll(async () => (await settled(page)).steps).toBe(before.steps + 1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await settled(page)).head).toBe(before.head);
    expect((await settled(page)).domains).toEqual(before.domains);
  });

  await test.step('a section closed and opened by its header after a highlight is no step: Ctrl/⌘+Z then undoes the highlight', async () => {
    const before = await settled(page);
    const [highlighted] = await takeSteps(page, [['highlight.cells', { cells: [1, 2, 3], label: 'Three' }]]);
    expect(highlighted).not.toBeNull();
    // Panels and theme are not recorded by default (History settings). A press on a docked header focuses it.
    const section = page.locator('#navigation-section');
    const header = section.locator(':scope > summary');
    await header.scrollIntoViewIfNeeded();
    for (const open of [false, true]) {
      await header.click();
      await expect.poll(() => section.evaluate(details => details.open)).toBe(open);
    }
    expect((await settled(page)).head).toBe(highlighted);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await settled(page)).head).toBe(before.head);
    expect((await settled(page)).domains).toEqual(before.domains);
    await expect(section).toHaveAttribute('open', '');
  });

  await test.step('a text field keeps its own undo: Ctrl/⌘+Z while typing in it makes no history move', async () => {
    const before = await settled(page);
    const field = page.locator(TEXT_FIELDS).first();
    await field.scrollIntoViewIfNeeded();
    await field.click();
    await page.keyboard.type('ab');
    await page.keyboard.press('ControlOrMeta+z');
    // The key is the field's: the history did not move (settled reads it once nothing is under way).
    expect((await settled(page)).head).toBe(before.head);
    // The field is emptied again, as it was found.
    await field.fill('');
    expect((await settled(page)).head).toBe(before.head);
  });

  expect(errors).toEqual([]);
});

test('rows of Analysis and their options opened and closed are no step; what is chosen in one is: Ctrl/⌘+Z takes that back and leaves what is open open', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);

  const before = await settled(page);
  const [highlighted] = await takeSteps(page, [['highlight.cells', { cells: [4, 5], label: 'Two' }]]);
  const looking = await settled(page);
  const row = mode => page.locator(`#analysis-header-${mode}`);
  const press = async (mode, opened) => {
    await row(mode).scrollIntoViewIfNeeded();
    await row(mode).click();
    await expect(row(mode)).toHaveAttribute('aria-expanded', String(opened));
  };
  for (const mode of ['simple', 'genesPanel', 'computed', 'detailed', 'genesPanel']) await press(mode, true);
  await press('genesPanel', false);
  await press('genesPanel', true);
  const markers = page.locator('#analysis-panel-genesPanel');
  const fold = name => markers.locator('.disclosure-header').filter({ hasText: name }).first();
  const more = fold('More options');
  const test = fold(/^Test/);
  for (const header of [more, test]) {
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'true');
  }
  const looked = await settled(page);
  expect([looked.head, looked.steps], 'looking through the rows and their options is no step').toEqual([highlighted, looking.steps]);
  expect(looked.domains.analysis, 'and changes nothing of the analyses').toEqual(looking.domains.analysis);

  // An option chosen there, then another row opened.
  const against = name => markers.getByRole('button', { name, exact: true });
  await expect(against('Rest')).toHaveAttribute('aria-pressed', 'true');
  await against('Group').click();
  await expect.poll(async () => (await settled(page)).steps).toBe(looking.steps + 1);
  await press('computed', true);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await settled(page)).head).toBe(highlighted);
  expect((await settled(page)).domains.analysis).toEqual(looking.domains.analysis);
  await expect(row('computed'), 'the open row stays open').toHaveAttribute('aria-expanded', 'true');
  await press('genesPanel', true);
  await expect(against('Rest')).toHaveAttribute('aria-pressed', 'true');
  for (const header of [more, test]) await expect(header, 'the open options stay open').toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await settled(page)).head).toBe(before.head);
  const { layout, ...rest } = (await settled(page)).domains;
  const { layout: layoutBefore, ...restBefore } = before.domains;
  expect(rest).toEqual(restBefore);
  expect(layout, 'only the page is arranged otherwise').not.toEqual(layoutBefore);
  await more.click();
  await press('genesPanel', false);

  expect(errors).toEqual([]);
});

test('a field typed in, then a press on a section\'s header, a window\'s header or edge, the sidebar\'s edge or the plot: Ctrl/⌘+Z undoes the history, not the typing', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);

  const field = page.locator(TEXT_FIELDS).first();
  const drag = async (locator, dx, dy, modifier = null) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    if (modifier !== null) await page.keyboard.down(modifier);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
    if (modifier !== null) await page.keyboard.up(modifier);
  };
  // The panels are not recorded (History settings): floating one is no step.
  expect((await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return getActions().dispatch('layout.panel.float', { panel: 'Navigation', left: 420, top: 160, width: 320, height: 260 });
  })).outcome).toEqual({ panel: 'Navigation' });
  const docked = page.locator('#visualization-section > summary');
  const floating = page.locator('#navigation-section > summary');
  const presses = [
    // Closed and opened again: the Theme and Background below are in it.
    ['a docked section\'s header', async () => { await docked.click(); await docked.click(); }],
    ['a floating window\'s header', () => floating.click()],
    ['a floating window\'s edge', () => drag(page.locator('.accordion-resize-handle[data-edge="e"]').filter({ visible: true }).first(), 16, 0)],
    ['the sidebar\'s edge', () => drag(page.locator('#sidebar-resize-handle'), -12, 0)],
  ];
  const typeInField = async () => {
    await field.scrollIntoViewIfNeeded();
    await field.click();
    await page.keyboard.type('ab');
    return field.inputValue();
  };
  const fieldFocused = () => field.evaluate(element => element === element.ownerDocument.activeElement);
  for (const [what, press] of presses) {
    const before = await settled(page);
    const [highlighted] = await takeSteps(page, [['highlight.cells', { cells: [4, 5], label: 'Two' }]]);
    expect(highlighted, what).not.toBeNull();
    const typed = await typeInField();
    await press();
    expect(await fieldFocused(), `${what} takes the focus`).toBe(false);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await settled(page)).head, `${what}: the key undoes the highlight`).toBe(before.head);
    await expect(field, `${what}: the typing stays`).toHaveValue(typed);
    await field.fill('');
  }

  // A box drawn on the plot: the keys after it are the plot's, and the typing stays.
  await page.locator('.highlight-mode-btn[data-mode="box"]').click();
  await expect(page.locator('.highlight-mode-btn[data-mode="box"]')).toHaveAttribute('aria-pressed', 'true');
  const typed = await typeInField();
  await drag(page.locator('#glcanvas'), 80, 60, 'Alt');
  expect(await fieldFocused(), 'the plot takes the focus').toBe(false);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(field).toHaveValue(typed);
  await page.keyboard.press('Escape');
  await field.fill('');
  await page.locator('.highlight-mode-btn[data-mode="annotation"]').click();
  expect((await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return getActions().dispatch('layout.panel.dock', { panel: 'Navigation' });
  })).outcome).toEqual({ panel: 'Navigation' });

  expect(errors).toEqual([]);
});

test('Ctrl/⌘+A selects the page\'s text: the plot still moves, the sidebar\'s edge and a slider follow, and a click that slips still presses', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);

  // A drag is two moves, each of which waits for a frame: the first is far enough that a browser may drag the selected text
  // instead, and the second then never reaches the app.
  const steps = 2;
  const move = async (locator, dx, dy = 0) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    await selectAllText(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps });
    await page.mouse.up();
  };
  // A 2D view goes as far as with nothing selected, read with the button held: a quick release lets it coast.
  const target = () => page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve([...window._cellucidViewer.getCameraState().orbit.target])));
  }));
  const plot = await page.locator('#glcanvas').boundingBox();
  const carried = async () => {
    await page.mouse.move(plot.x + plot.width / 2, plot.y + plot.height / 2);
    await page.mouse.down();
    const from = await target();
    await page.mouse.move(plot.x + plot.width / 2 + 120, plot.y + plot.height / 2 + 40, { steps });
    const to = await target();
    await page.mouse.up();
    return to.map((value, axis) => value - from[axis]);
  };
  const free = await carried();
  await selectAllText(page);
  const selected = await carried();
  expect(Math.hypot(...free)).toBeGreaterThan(0);
  expect(Math.hypot(...selected.map((value, axis) => value - free[axis]))).toBeLessThan(Math.hypot(...free) / 1000);

  const width = () => page.evaluate(() => document.getElementById('sidebar').offsetWidth);
  const wide = await width();
  await move(page.locator('#sidebar-resize-handle'), 60);
  expect(await width()).toBe(wide + 60);

  const slider = page.locator('#point-size');
  const value = Number(await slider.inputValue());
  // Past where it stood: the press itself, in the slider's middle, sets it lower.
  await move(slider, 60);
  expect(Number(await slider.inputValue())).toBeGreaterThan(value);

  const lasso = page.locator('.highlight-mode-btn[data-mode="lasso"]');
  await move(lasso, 5);
  await expect(lasso).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.highlight-mode-btn[data-mode="annotation"]').click();

  expect(errors).toEqual([]);
});

test('Ctrl/⌘+Z after the theme changed and a background was chosen, and undo then redo back to back', async ({ page }) => {
  const errors = observeProductErrors(page);
  await open(page);

  await test.step('the theme changed by hand is no step, and the background never chosen follows it; one chosen is a step Ctrl/⌘+Z takes back to following', async () => {
    const before = await settled(page);
    const [highlighted] = await takeSteps(page, [['highlight.cells', { cells: [6, 7], label: 'Pair' }]]);
    const themeSelect = page.locator('#theme-select');
    const background = page.locator('#background-select');
    await themeSelect.scrollIntoViewIfNeeded();
    await themeSelect.selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(background).toHaveValue('studio-dark');
    expect((await settled(page)).head).toBe(highlighted);
    // A background picked is the setting, a step of its own; its undo is the theme's own again.
    await background.selectOption('nebula');
    await expect.poll(async () => (await settled(page)).steps).toBe(before.steps + 2);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await settled(page)).head).toBe(highlighted);
    await expect(background).toHaveValue('studio-dark');
    await themeSelect.selectOption('light');
    await expect(background).toHaveValue('studio');
    expect((await settled(page)).head).toBe(highlighted);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await settled(page)).head).toBe(before.head);
    expect((await settled(page)).domains).toEqual(before.domains);
  });

  await test.step('undo then redo pressed back to back lands on the step it started from', async () => {
    // The dataset opens colored by cell_type (its first coloring): score is the step.
    const ids = await takeSteps(page, [
      ['color.by', { field: { source: 'obs', key: 'score' } }],
      ['filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: ['gamma'], visible: false }],
    ]);
    const before = await settled(page);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await settled(page)).head).toBe(ids[1]);
    expect((await settled(page)).domains).toEqual(before.domains);
  });

  expect(errors).toEqual([]);
});
