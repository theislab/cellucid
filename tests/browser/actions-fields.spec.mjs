/**
 * The field, color, filter and data actions in the real app
 * (`assets/js/app/actions/definitions/{fields,coloring,filters,mapping}.js`):
 * every control of the area dispatches exactly the action it stands for,
 * naming fields, categories and genes; each action dispatched directly
 * changes exactly what it says; the legend follows a change made by an
 * action from anywhere; and a category keeps exactly the N cells the seeded
 * sample names (filter by cell count).
 *
 * The fixture (`current-ui`): 120 cells, `cell_type` (alpha, beta, gamma: 40
 * each), a continuous `score`, six genes, a latent space.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { applyUndoRedo, waitForHistory } from './helpers/state-history.mjs';
import { expectStarted } from './helpers/start.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { newFieldFrom } from './helpers/new-field.mjs';
import { pressAcross } from './helpers/press-across.mjs';
import { rankOf } from '../../assets/js/data/subsample.js';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=actions-fields-ci`;
const CELL_TYPE = Object.freeze({ source: 'obs', key: 'cell_type' });
const SCORE = Object.freeze({ source: 'obs', key: 'score' });

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function openFixture(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
  // Every action dispatched from now on, as the dispatcher reports it.
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    window.__dispatched = [];
    getActions().subscribe(event => {
      if (event.kind === 'start') window.__dispatched.push({ type: event.type, params: event.params, origin: event.meta.origin });
    });
  });
}

/** The actions dispatched since the last call, and forget them. */
function takeDispatched(page) {
  return page.evaluate(() => window.__dispatched.splice(0).map(entry => ({
    ...entry,
    params: JSON.parse(JSON.stringify(entry.params)),
  })));
}

/** Dispatch an action in the page (origin as given) and return its outcome, or the refusal's words and its code. */
function dispatch(page, type, params, meta = {}) {
  return page.evaluate(async ({ type, params, meta }) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    try {
      const { outcome } = await getActions().dispatch(type, params, meta);
      return { outcome };
    } catch (error) {
      return { refused: `${error.name}: ${error.message}`, code: error.code ?? null };
    }
  }, { type, params, meta });
}

/** What the state shows: the coloring, the cell_type field's filter and colors, the visible count. */
function shown(page) {
  return page.evaluate(() => {
    const state = window._cellucidState;
    const active = state.getActiveField();
    const cellType = state.getFields().find(field => field.key === 'cell_type' && field._isDeleted !== true) ?? null;
    return {
      active: active === null ? null : { source: state.activeFieldSource, key: active.key },
      // Read through the state (the legend's model), never the field's own arrays.
      visible: cellType?.codes == null ? null : [...state.getLegendModel(cellType).visible],
      missingVisible: cellType?._missingVisible ?? null,
      limits: cellType?._categoryCellLimits === undefined ? [] : cellType._categoryCellLimits.map(limit => ({ ...limit })),
      shown: state.getFilteredCount().shown,
      categories: cellType === null ? null : [...cellType.categories],
      // The columns of obs and the person's own fields, which the field actions edit (a column of obsm is read only).
      fields: state.getFields().filter(field => field._isDeleted !== true && (field.obsm ?? null) === null).map(field => field.key),
    };
  });
}

/** The cells of a category, all of them or the ones shown now, by original position. */
function cellsOf(page, category, { shownOnly = true } = {}) {
  return page.evaluate(({ code, shownOnly }) => {
    const state = window._cellucidState;
    const field = state.getFields().find(candidate => candidate.key === 'cell_type' && candidate._isDeleted !== true);
    const out = [];
    for (let i = 0; i < state.pointCount; i++) {
      if (field.codes[i] === code && (!shownOnly || state.categoryTransparency[i] === 1)) out.push(state.cellIdentity.originalAt(i));
    }
    return out.sort((a, b) => a - b);
  }, { code: category, shownOnly });
}

/**
 * The `count` cells of beta (category 1) a sample under `seed` keeps: its
 * cells with the lowest rank, by original position (`data/subsample.js`
 * `rankOf`, the uniform subsample's rule), worked out here from the rule.
 */
async function expectedBetaSample(page, count, seed) {
  const beta = await cellsOf(page, 1, { shownOnly: false });
  expect(beta).toHaveLength(40);
  return beta.sort((a, b) => rankOf(seed, a) - rankOf(seed, b)).slice(0, count).sort((a, b) => a - b);
}

function legendRow(page, label) {
  return page.locator('.legend-item', { has: page.locator('.legend-label-main', { hasText: new RegExp(`^${label}$`) }) });
}

/** One of a legend row's count and actions, shown as a person reaches it: the pointer over the row. */
async function legendTool(page, label, selector) {
  await legendRow(page, label).hover();
  return legendRow(page, label).locator(selector);
}

/** The field shown renamed in its menu's place, as a person does. */
async function renameField(page, button, menu, name) {
  await page.locator(button).click();
  const editor = page.locator('.inline-rename-input');
  await editor.fill(name);
  await editor.press('Enter');
  // A field of the file under another name is marked with a star.
  await expect(page.locator(`${menu} option:checked`)).toHaveText(new RegExp(`^${name}( \\*)?$`));
}

test('every control of the categories shown dispatches the action it stands for, naming what it changes', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);

  // Coloring by a field, then a gene, then clearing: color.by, one step each.
  await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
  await expect(page.locator('.legend-item')).toHaveCount(3);
  // The fixture opens colored by cell_type already (`first-coloring.js`), so
  // the legend's three rows are there before the choice and say nothing of
  // it: the control's action is waited for as itself (read at once, it may
  // not have been dispatched yet).
  await expect.poll(() => page.evaluate(() => window.__dispatched.length)).toBeGreaterThan(0);
  await whenActionsDone(page);
  expect(await takeDispatched(page)).toEqual([{ type: 'color.by', params: { field: CELL_TYPE }, origin: 'user' }]);
  expect((await shown(page)).active).toEqual(CELL_TYPE);

  // A category hidden from the legend.
  await legendRow(page, 'alpha').locator('.legend-checkbox').uncheck();
  await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');
  expect(await takeDispatched(page)).toEqual([{
    type: 'filter.category.visibility', params: { field: CELL_TYPE, categories: ['alpha'], visible: false }, origin: 'user',
  }]);

  // The count keeps 10 of beta's 40 cells: typed in place of the count.
  const betaCount = legendRow(page, 'beta').locator('.legend-count');
  await expect(betaCount).toHaveText('40 cells');
  await (await legendTool(page, 'beta', '.legend-count')).click();
  const editor = legendRow(page, 'beta').getByRole('textbox', { name: 'Cells of beta to keep shown: a number, or all', exact: true });
  await expect(editor).toHaveValue('all');
  await editor.fill('10');
  await editor.press('Enter');
  await expect(page.locator('#filter-count')).toHaveText('Showing 50 of 120 cells');
  expect(await takeDispatched(page)).toEqual([{
    type: 'filter.category.cell-count', params: { field: CELL_TYPE, category: 'beta', count: 10, seed: 0 }, origin: 'user',
  }]);
  await expect(betaCount).toHaveText('10 / 40 cells');
  await expect(betaCount).toHaveClass(/is-limited/);
  await expect(betaCount).toHaveAttribute('title', 'Keeps a random 10 cells of beta (seed 0); click to change, or type all');
  await expect(page.locator('#active-filters')).toContainText('cell_type: hiding alpha; keeping 10 of beta');
  expect(await cellsOf(page, 1)).toEqual(await expectedBetaSample(page, 10, 0));
  // "all" shows every cell of it again, by the keyboard alone: with no pointer on the row, its tools show only while
  // it has the focus, so the box must have it before the count it stands for goes, and give it back.
  await page.mouse.move(0, 0);
  await legendRow(page, 'beta').locator('.legend-label').focus();
  await page.keyboard.press('Tab');
  await expect(betaCount).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(editor).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(betaCount).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('all');
  await page.keyboard.press('Enter');
  await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');
  expect(await takeDispatched(page)).toEqual([{
    type: 'filter.category.cell-count', params: { field: CELL_TYPE, category: 'beta', count: null, seed: 0 }, origin: 'user',
  }]);
  await expect(betaCount).not.toHaveClass(/is-limited/);
  await expect(betaCount).toBeFocused();

  // Show all: one step, every category.
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
  expect(await takeDispatched(page)).toEqual([{ type: 'filter.category.all', params: { field: CELL_TYPE, visible: true }, origin: 'user' }]);
  await expect(legendRow(page, 'alpha').locator('.legend-checkbox')).toBeChecked();

  // A category renamed in place.
  await (await legendTool(page, 'gamma', '.legend-rename-btn')).click();
  const rename = name => page.locator('#legend').getByRole('textbox', { name: `Rename ${name}`, exact: true });
  expect(await rename('gamma').evaluate(box => {
    const { right, top, height } = box.getBoundingClientRect();
    return document.elementFromPoint(right - 6, top + height / 2) === box;
  }), 'nothing lies over the end of the box, where a longer name is typed').toBe(true);
  await rename('gamma').fill('Gamma cells');
  await rename('gamma').press('Enter');
  await expect(legendRow(page, 'Gamma cells')).toHaveCount(1);
  expect(await takeDispatched(page)).toEqual([{
    type: 'category.rename', params: { field: CELL_TYPE, category: 'gamma', name: 'Gamma cells' }, origin: 'user',
  }]);
  // The field's own category order, whatever the labels: a rename
  // keeps a category in its place, as the Group dialog and the figure legend.
  await expect(page.locator('#legend .legend-label-main')).toHaveText(['alpha', 'beta', 'Gamma cells']);
  await (await legendTool(page, 'Gamma cells', '.legend-rename-btn')).click();
  await rename('Gamma cells').fill('beta 10');
  await rename('Gamma cells').press('Enter');
  // The legend is drawn again as a rename lands, which closes the box of another being typed.
  await expect(legendRow(page, 'beta 10')).toHaveCount(1);
  await (await legendTool(page, 'alpha', '.legend-rename-btn')).click();
  await rename('alpha').fill('beta 9');
  await rename('alpha').press('Enter');
  await expect(page.locator('#legend .legend-label-main')).toHaveText(['beta 9', 'beta', 'beta 10']);
  for (const [from, to] of [['beta 9', 'alpha'], ['beta 10', 'Gamma cells']]) {
    await (await legendTool(page, from, '.legend-rename-btn')).click();
    await rename(from).fill(to);
    await rename(from).press('Enter');
    await expect(legendRow(page, to)).toHaveCount(1);
  }
  await takeDispatched(page);

  // The field renamed: its legend stays as it is, and names the field as it is called now.
  await renameField(page, '#rename-categorical-field', '#categorical-field', 'cell types');
  await legendRow(page, 'alpha').locator('.legend-checkbox').uncheck();
  await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
  await renameField(page, '#rename-categorical-field', '#categorical-field', 'cell_type');
  const renamedCellType = { source: 'obs', key: 'cell types' };
  expect(await takeDispatched(page)).toEqual([
    { type: 'field.rename', params: { field: CELL_TYPE, name: 'cell types' }, origin: 'user' },
    { type: 'filter.category.visibility', params: { field: renamedCellType, categories: ['alpha'], visible: false }, origin: 'user' },
    { type: 'filter.category.all', params: { field: renamedCellType, visible: true }, origin: 'user' },
    { type: 'field.rename', params: { field: renamedCellType, name: 'cell_type' }, origin: 'user' },
  ]);

  // A color picked: the drag is one action of the last color.
  await legendRow(page, 'alpha').locator('.legend-color-input').fill('#00ff00');
  await expect.poll(async () => (await takeDispatched(page)).map(entry => entry.type)).toContain('color.category');
  // The log holds an action as it starts: its color is read once it is done.
  await whenActionsDone(page);
  expect(await page.evaluate(() => {
    const state = window._cellucidState;
    return state.getColorForCategory(state.getActiveField(), 0);
  })).toEqual([0, 1, 0]);

  // A palette chosen in the legend: one action, every category in its colors
  // (Okabe–Ito's first three), the one picked by hand too; Default gives back
  // the colors the field opens with.
  const palette = page.getByLabel('Palette', { exact: true });
  await expect(palette).toHaveValue('default');
  const swatches = () => page.locator('#legend .legend-color-input').evaluateAll(inputs => inputs.map(input => input.value));
  const opening = await swatches();
  await palette.selectOption({ label: 'Okabe–Ito' });
  await whenActionsDone(page);
  expect(await takeDispatched(page)).toEqual([{ type: 'color.category.palette', params: { field: CELL_TYPE, palette: 'okabe-ito' }, origin: 'user' }]);
  await expect.poll(swatches).toEqual(['#e69f00', '#56b4e9', '#009e73']);
  await palette.selectOption({ label: 'Default' });
  await whenActionsDone(page);
  expect(await takeDispatched(page)).toEqual([{ type: 'color.category.palette', params: { field: CELL_TYPE, palette: 'default' }, origin: 'user' }]);
  expect(opening[0]).toBe('#00ff00');
  await expect.poll(swatches).toEqual([(await page.evaluate(async () => {
    const { defaultCategoryColor } = await import('/assets/js/data/palettes.js');
    const { hexOfRgb01 } = await import('/assets/js/utils/hex-color.js');
    return hexOfRgb01(defaultCategoryColor(window._cellucidState.getActiveField(), 0));
  })), ...opening.slice(1)]);

  expect(productErrors).toEqual([]);
});

test('every control that filters a range, makes a field or colors by a gene dispatches the action it stands for, naming what it changes', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);

  // Group categories: one row a category, a group typed for each; Group is one action, one step.
  await newFieldFrom(page, 'categorical', 'Group categories');
  const groupDialog = page.locator('#group-categories-dialog');
  await expect(groupDialog).toBeVisible();
  await expect(groupDialog.locator('.group-categories-row')).toHaveCount(3);
  await expect(page.locator('#group-categories-status')).toHaveText('Type a group for the categories it holds.');
  await expect(page.locator('#group-categories-apply')).toBeDisabled();
  await groupDialog.getByRole('combobox', { name: 'The group alpha joins' }).fill('Early');
  await groupDialog.getByRole('combobox', { name: 'The group beta joins' }).fill('Early');
  await expect(page.locator('#group-categories-status')).toHaveText('1 group from 2 categories; 1 other keeps its name.');
  await expect(page.locator('#group-categories-name')).toHaveValue('cell_type (grouped)');
  // A group called as a kept category is refused in the dialog, which stays open.
  await groupDialog.getByRole('combobox', { name: 'The group beta joins' }).fill('gamma');
  await page.locator('#group-categories-apply').click();
  await expect(page.locator('#group-categories-status')).toHaveText(/^"gamma" is kept as it is \(no group lists it\), and a group is called "gamma"/);
  await expect(groupDialog).toBeVisible();
  await groupDialog.getByRole('combobox', { name: 'The group beta joins' }).fill('Early');
  await page.locator('#group-categories-rest-on').check();
  await expect(page.locator('#group-categories-status')).toHaveText('1 group from 2 categories; 1 other into Other.');
  await takeDispatched(page);
  await page.locator('#group-categories-apply').click();
  await expect(groupDialog).toBeHidden();
  expect((await takeDispatched(page)).filter(entry => entry.type === 'field.group')).toEqual([{
    type: 'field.group',
    params: { field: CELL_TYPE, groups: [{ label: 'Early', categories: ['alpha', 'beta'] }], rest: 'Other', name: 'cell_type (grouped)' },
    origin: 'user',
  }]);
  await expect.poll(async () => (await shown(page)).active).toEqual({ source: 'obs', key: 'cell_type (grouped)' });
  // The menu names the field shown.
  await expect(page.locator('#categorical-field option:checked')).toHaveText('cell_type (grouped)');
  await expect(page.locator('.legend-item')).toHaveCount(2);
  await expect(legendRow(page, 'Early')).toHaveCount(1);
  await expect(legendRow(page, 'Other')).toHaveCount(1);
  // Back to cell_type for the rest of the walk.
  await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
  await expect(page.locator('.legend-item')).toHaveCount(3);
  await takeDispatched(page);

  // A continuous field: the range typed, the log switch, Reset.
  await page.locator('#continuous-field').selectOption({ label: 'score' });
  await expect(page.locator('#legend .slider-row input[type="range"]')).toHaveCount(2);
  expect(await takeDispatched(page)).toEqual([{ type: 'color.by', params: { field: SCORE }, origin: 'user' }]);
  const minBox = page.locator('#legend .legend-range-bounds input[type="text"]').first();
  await minBox.fill('0.5');
  await minBox.press('Enter');
  await expect(page.locator('#active-filters')).toContainText('score:');
  const ranged = await takeDispatched(page);
  expect(ranged.map(entry => entry.type)).toEqual(['filter.continuous.range']);
  expect(ranged[0].params.field).toEqual(SCORE);
  expect(ranged[0].params.min).toBe(0.5);
  await page.getByRole('switch', { name: 'Log color scale' }).click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()._useLogScale)).toBe(true);
  expect(await takeDispatched(page)).toEqual([{ type: 'color.continuous.log', params: { field: SCORE, enabled: true }, origin: 'user' }]);
  await page.locator('#legend').getByRole('button', { name: 'Reset' }).click();
  await expect(page.locator('#active-filters')).not.toContainText('score:');
  expect((await takeDispatched(page)).map(entry => entry.type)).toEqual(['filter.continuous.reset']);
  await renameField(page, '#rename-continuous-field', '#continuous-field', 'quality');
  await page.getByRole('switch', { name: 'Log color scale' }).click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()._useLogScale)).toBe(false);
  await renameField(page, '#rename-continuous-field', '#continuous-field', 'score');
  expect((await takeDispatched(page))[1]).toEqual({
    type: 'color.continuous.log', params: { field: { source: 'obs', key: 'quality' }, enabled: false }, origin: 'user',
  });

  // Cut into ranges: what each range will hold is shown before it is made, and Cut is one action.
  const scores = await page.evaluate(() => Array.from(window._cellucidState.getActiveField().values));
  await newFieldFrom(page, 'continuous', 'Cut into ranges');
  const cutDialog = page.getByRole('dialog', { name: 'Cut into ranges' });
  const cutStatus = page.locator('#cut-field-status');
  const rangeCells = cutDialog.locator('.order-categories-cells');
  await expect(cutStatus).toHaveText('Type the values to cut at, a space between them.');
  await expect(page.locator('#cut-field-apply')).toBeDisabled();
  await cutDialog.getByRole('combobox', { name: 'Cut' }).selectOption({ label: 'into quantiles' });
  await expect(cutStatus).toHaveText('4 ranges.');
  await expect(rangeCells).toHaveText(['30', '30', '30', '30']);
  await cutDialog.getByRole('combobox', { name: 'Cut' }).selectOption({ label: 'at the values' });
  const cutValues = cutDialog.getByRole('textbox', { name: 'The values to cut at' });
  // What is no number is refused on its box once it is left, until it is typed in again.
  await cutValues.fill('0,75 high');
  await cutValues.blur();
  await expect(cutValues).toHaveAttribute('aria-invalid', 'true');
  await expect(cutValues).toHaveValue('0,75 high');
  // Alone, a comma can be a decimal comma or part two values: both ways to type it are said, neither is taken.
  await cutValues.fill('0,75');
  await expect(cutStatus).toHaveText(/0\.75 or 0 75/);
  await expect(page.locator('#cut-field-apply')).toBeDisabled();
  await cutValues.fill('0,75 0.25');
  await expect(cutValues).not.toHaveAttribute('aria-invalid');
  await expect(cutStatus).toHaveText('3 ranges.');
  const heldAt = (low, high) => [score => score <= low, score => score > low && score <= high, score => score > high]
    .map(within => String(scores.filter(within).length));
  const held = heldAt(0.25, 0.75);
  await expect(rangeCells).toHaveText(held);
  // The label boxes stand in one line, though the counts before them differ in length.
  await cutValues.fill('0.05 0.75');
  const uneven = heldAt(0.05, 0.75);
  expect(new Set(uneven.map(count => count.length)).size).toBeGreaterThan(1);
  await expect(rangeCells).toHaveText(uneven);
  const boxes = await cutDialog.locator('#cut-field-rows input').evaluateAll(inputs => inputs.map(input => Math.round(input.getBoundingClientRect().left)));
  expect(new Set(boxes).size).toBe(1);
  await cutValues.fill('0,75 0.25');
  await expect(rangeCells).toHaveText(held);
  await cutDialog.getByRole('textbox', { name: 'The label of ≤ 0.25' }).fill('low');
  // A name a field has is refused in the dialog, which stays open.
  const cutName = cutDialog.getByRole('textbox', { name: 'New field' });
  await expect(cutName).toHaveValue('score (cut)');
  await cutName.fill('cell_type');
  await page.locator('#cut-field-apply').click();
  await expect(cutStatus).toContainText('cell_type');
  await expect(cutDialog).toBeVisible();
  await cutName.fill('score level');
  await takeDispatched(page);
  await page.locator('#cut-field-apply').press('Enter');
  await expect(cutDialog).toBeHidden();
  expect(await takeDispatched(page)).toEqual([{
    type: 'field.cut', params: { field: SCORE, edges: [0.25, 0.75], labels: ['low', '> 0.25 to 0.75', '> 0.75'], name: 'score level' }, origin: 'user',
  }]);
  // The view is colored by the new field: Cut has nothing to act on, and the keyboard goes on from the field made.
  await expect(page.locator('#categorical-field option:checked')).toHaveText('score level');
  await expect(page.locator('#new-field-from-continuous')).toBeDisabled();
  await expect(page.locator('#categorical-field')).toBeFocused();
  await expect(page.locator('#legend .legend-label-main')).toHaveText(['low', '> 0.25 to 0.75', '> 0.75']);

  // Combine: what cells have in this field and in another is shown with their number, then made by one action.
  const pairs = await page.evaluate(() => {
    const fields = window._cellucidState.getFields();
    const [level, type] = ['score level', 'cell_type'].map(key => fields.find(field => field.key === key));
    const cells = new Map();
    for (const levelName of level.categories) for (const typeName of type.categories) cells.set(`${levelName} · ${typeName}`, 0);
    level.codes.forEach((code, cell) => {
      const name = `${level.categories[code]} · ${type.categories[type.codes[cell]]}`;
      cells.set(name, cells.get(name) + 1);
    });
    return [...cells].filter(([, count]) => count > 0);
  });
  await newFieldFrom(page, 'categorical', 'Combine with another field');
  const combineDialog = page.getByRole('dialog', { name: 'Combine categories' });
  const combineName = combineDialog.getByRole('textbox', { name: 'New field' });
  await expect(page.locator('#combine-fields-status')).toHaveText('Choose a field to combine with.');
  await expect(page.locator('#combine-fields-apply')).toBeDisabled();
  await combineDialog.getByRole('combobox', { name: 'Combine with' }).selectOption({ label: 'cell_type' });
  await expect(page.locator('#combine-fields-status')).toHaveText(`${pairs.length} categories.`);
  await expect(combineDialog.locator('.group-categories-category')).toHaveText(pairs.map(([name]) => name));
  await expect(combineDialog.locator('.order-categories-cells')).toHaveText(pairs.map(([, count]) => String(count)));
  await expect(combineName).toHaveValue('score level · cell_type');
  await combineName.fill('cell_type');
  await page.locator('#combine-fields-apply').click();
  await expect(page.locator('#combine-fields-status')).toContainText('cell_type');
  await expect(combineDialog).toBeVisible();
  await combineName.fill('level and type');
  await takeDispatched(page);
  await combineName.press('Enter');
  await expect(combineDialog).toBeHidden();
  expect(await takeDispatched(page)).toEqual([{
    type: 'field.combine', params: { fields: [{ source: 'obs', key: 'score level' }, CELL_TYPE], name: 'level and type' }, origin: 'user',
  }]);
  await expect(page.locator('#categorical-field option:checked')).toHaveText('level and type');
  await expect(page.locator('#legend .legend-label-main')).toHaveText(pairs.map(([name]) => name));
  await page.locator('#continuous-field').selectOption({ label: 'score' });
  await whenActionsDone(page);
  await takeDispatched(page);

  // The filter list removes cell_type's... none left; clear the coloring.
  await page.locator('#clear-continuous-field').click();
  await expect.poll(async () => (await shown(page)).active).toBe(null);
  expect(await takeDispatched(page)).toEqual([{ type: 'color.by', params: { field: null }, origin: 'user' }]);

  // A gene chosen in the search box.
  await page.locator('#gene-expression-search').fill('CD3E');
  await page.locator('#gene-expression-search').press('Enter');
  await expect.poll(async () => (await shown(page)).active).toEqual({ source: 'var', key: 'CD3E' });
  expect(await takeDispatched(page)).toEqual([{ type: 'color.by', params: { field: { source: 'var', key: 'CD3E' } }, origin: 'user' }]);

  // The gene's Cut starts at 0: the cells that express it, and those that do not.
  const geneButton = await newFieldFrom(page, 'gene', 'Cut into ranges');
  await expect(cutDialog.getByRole('textbox', { name: 'The values to cut at' })).toHaveValue('0');
  await expect(cutDialog.locator('.group-categories-category').first()).toHaveText('≤ 0');
  await page.keyboard.press('Escape');
  await expect(cutDialog).toBeHidden();
  await expect(geneButton).toBeFocused();

  // The gene's Duplicate: field.duplicate of that gene, and the copy colors the view.
  await newFieldFrom(page, 'gene', 'Duplicate');
  await expect.poll(async () => (await shown(page)).active?.key ?? null).not.toBe('CD3E');
  await whenActionsDone(page);
  expect(await takeDispatched(page)).toEqual([{ type: 'field.duplicate', params: { field: { source: 'var', key: 'CD3E' } }, origin: 'user' }]);

  expect(productErrors).toEqual([]);
});

test('each action dispatched directly changes exactly what it names, and the controls follow it', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);

  // Coloring, from anywhere: the field selector's own choice, so the selects follow.
  expect((await dispatch(page, 'color.by', { field: CELL_TYPE })).outcome).toEqual({ field: 'cell_type', source: 'obs', kind: 'category' });
  await expect(page.locator('#categorical-field option:checked')).toHaveText('cell_type');
  await expect(page.locator('.legend-item')).toHaveCount(3);
  expect((await dispatch(page, 'color.by', { field: { source: 'obs', key: 'nope' } })).code)
    .toBe('no-such-field');

  // Categories by label; the legend's boxes follow.
  await dispatch(page, 'filter.category.visibility', { field: CELL_TYPE, categories: ['alpha', 'gamma'], visible: false });
  expect(await shown(page)).toMatchObject({ visible: [0, 1, 0], shown: 40 });
  await expect(legendRow(page, 'alpha').locator('.legend-checkbox')).not.toBeChecked();
  expect((await dispatch(page, 'filter.category.visibility', { field: CELL_TYPE, categories: ['delta'], visible: false })).code)
    .toBe('no-such-category');
  await dispatch(page, 'filter.category.all', { field: CELL_TYPE, visible: true });
  expect(await shown(page)).toMatchObject({ visible: [1, 1, 1], shown: 120 });
  await dispatch(page, 'filter.category.missing', { field: CELL_TYPE, visible: false });
  expect((await shown(page)).missingVisible).toBe(false);
  await dispatch(page, 'filter.category.missing', { field: CELL_TYPE, visible: true });

  // N cells of a category, a seeded sample: exactly the cells the rule names.
  await dispatch(page, 'filter.category.cell-count', { field: CELL_TYPE, category: 'beta', count: 10, seed: 5 });
  expect(await shown(page)).toMatchObject({ limits: [{ category: 1, count: 10, seed: 5 }], shown: 90 });
  const sample = await expectedBetaSample(page, 10, 5);
  expect(await cellsOf(page, 1)).toEqual(sample);
  await expect(legendRow(page, 'beta').locator('.legend-count')).toHaveText('10 / 40 cells');
  // A larger count keeps every cell the smaller one did.
  await dispatch(page, 'filter.category.cell-count', { field: CELL_TYPE, category: 'beta', count: 25, seed: 5 });
  const larger = await cellsOf(page, 1);
  expect(larger).toEqual(await expectedBetaSample(page, 25, 5));
  expect(sample.every(cell => larger.includes(cell))).toBe(true);
  // Turned off with the field's category filter, removed with it.
  await dispatch(page, 'filter.enable', { field: CELL_TYPE, kind: 'category', enabled: false });
  expect((await shown(page)).shown).toBe(120);
  await dispatch(page, 'filter.enable', { field: CELL_TYPE, kind: 'category', enabled: true });
  expect((await shown(page)).shown).toBe(105);
  await dispatch(page, 'filter.remove', { field: CELL_TYPE, kind: 'category' });
  expect(await shown(page)).toMatchObject({ limits: [], shown: 120 });

  // A category's color; the legend's swatch follows (no visibility change).
  await dispatch(page, 'color.category', { field: CELL_TYPE, category: 'beta', color: '#ff0000' });
  await expect(legendRow(page, 'beta').locator('.legend-color-input')).toHaveValue('#ff0000');
  // A palette by its id; the legend's menu and swatches follow. The same
  // palette again changes nothing; a palette no one has is refused, and so is a field of numbers.
  expect((await dispatch(page, 'color.category.palette', { field: CELL_TYPE, palette: 'tol-bright' })).outcome).toEqual({ palette: 'tol-bright' });
  await expect(page.getByLabel('Palette', { exact: true })).toHaveValue('tol-bright');
  await expect(legendRow(page, 'beta').locator('.legend-color-input')).toHaveValue('#ee6677');
  expect((await dispatch(page, 'color.category.palette', { field: CELL_TYPE, palette: 'tol-bright' })).outcome).toBe(null);
  expect((await dispatch(page, 'color.category.palette', { field: CELL_TYPE, palette: 'viridis' })).code).toBe('param-not-listed');
  expect((await dispatch(page, 'color.category.palette', { field: SCORE, palette: 'tol-bright' })).code).toBe('field-not-categorical');
  // Small groups on top, asked for and asked for again; the legend's switch follows.
  const smallOnTop = page.getByRole('switch', { name: 'Small groups on top' });
  await expect(smallOnTop).toHaveAttribute('aria-checked', 'false');
  expect((await dispatch(page, 'color.category.small-on-top', { field: CELL_TYPE, enabled: true })).outcome).toEqual({ enabled: true });
  await expect(smallOnTop).toHaveAttribute('aria-checked', 'true');
  expect((await dispatch(page, 'color.category.small-on-top', { field: CELL_TYPE, enabled: true })).outcome).toBe(null);
  expect((await dispatch(page, 'color.category.small-on-top', { field: SCORE, enabled: true })).code).toBe('field-not-categorical');
  await dispatch(page, 'color.category.small-on-top', { field: CELL_TYPE, enabled: false });
  await dispatch(page, 'color.category', { field: CELL_TYPE, category: 'beta', color: '#ff0000' });

  // Labels: rename, merge, delete into unassigned, by label.
  await dispatch(page, 'category.rename', { field: CELL_TYPE, category: 'alpha', name: 'A' });
  expect((await shown(page)).categories).toEqual(['A', 'beta', 'gamma']);
  await expect(legendRow(page, 'A')).toHaveCount(1);
  expect((await dispatch(page, 'category.rename', { field: CELL_TYPE, category: 'beta', name: 'gamma' })).code)
    .toBe('category-name-taken');

  // Fields: rename and its revert, duplicate (colored by the copy), delete, restore, purge.
  await dispatch(page, 'field.rename', { field: SCORE, name: 'quality' });
  expect((await shown(page)).fields).toEqual(['quality', 'cell_type']);
  expect((await dispatch(page, 'field.revert-name', { field: { source: 'obs', key: 'quality' } })).outcome).toEqual({ name: 'score' });
  expect((await shown(page)).fields).toEqual(['score', 'cell_type']);
  // A copy stopped while its source field is read makes nothing: the action hands its signal to the state's copy
  // (`action-stop-reaches-work-contract` holds that the copy's read ends with it).
  expect(await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const { cancelled } = await import('/assets/js/utils/abort.js');
    const state = window._cellucidState;
    const copy = state.duplicateField;
    let given;
    state.duplicateField = (_source, _index, options) => {
      given = options?.signal ?? null;
      if (given === null) return Promise.reject(new Error('the copy is given no signal'));
      return new Promise((_resolve, reject) => given.addEventListener('abort', () => reject(given.reason), { once: true }));
    };
    try {
      const fields = state.getFields().length;
      const stop = new AbortController();
      const acting = getActions().dispatch('field.duplicate', { field: { source: 'obs', key: 'score' }, name: 'score_stopped' }, { signal: stop.signal })
        .then(() => 'made', error => error.name);
      let ended = false;
      void acting.then(() => { ended = true; });
      while (given === undefined && !ended) await new Promise(resolve => setTimeout(resolve, 0));
      stop.abort(cancelled('user', 'The person stopped Claude.'));
      return { given: given instanceof AbortSignal, ended: await acting, made: state.getFields().length - fields };
    } finally {
      state.duplicateField = copy;
    }
  })).toEqual({ given: true, ended: 'AbortError', made: 0 });
  expect((await dispatch(page, 'field.duplicate', { field: CELL_TYPE, name: 'cell_type_v2' })).outcome).toEqual({ name: 'cell_type_v2' });
  expect((await shown(page)).active).toEqual({ source: 'obs', key: 'cell_type_v2' });
  await expect(page.locator('#categorical-field option:checked')).toHaveText('cell_type_v2');
  await dispatch(page, 'category.merge', { field: { source: 'obs', key: 'cell_type_v2' }, category: 'beta', into: 'gamma' });
  expect(await page.evaluate(() => [...window._cellucidState.getActiveField().categories].sort())).toEqual(['A', 'beta + gamma']);
  // A label names the merged category: "into A" keeps A; a name another category holds is refused.
  expect((await dispatch(page, 'category.merge', { field: { source: 'obs', key: 'cell_type_v2' }, category: 'beta + gamma', into: 'A', label: 'beta + gamma ' })).code)
    .toBe('category-label-form');
  expect((await dispatch(page, 'category.merge', { field: { source: 'obs', key: 'cell_type_v2' }, category: 'beta + gamma', into: 'A', label: 'A' })).outcome)
    .toMatchObject({ merged: 'A', in_place: true, cells: 120 });
  expect(await page.evaluate(() => window._cellucidState.getActiveField().categories)).toEqual(['A']);
  // Grouped into a new field: its codes by group, the field it is made from untouched, shown at once.
  const before = await page.evaluate(() => {
    const field = window._cellucidState.getFields().find(each => each.key === 'cell_type_v2' && each._isDeleted !== true);
    return { categories: [...field.categories], codes: [...field.codes] };
  });
  expect((await dispatch(page, 'field.group', { field: { source: 'obs', key: 'cell_type_v2' }, groups: [{ label: 'All of it', categories: ['A'] }], name: 'grouped v2' })).outcome)
    .toEqual({ name: 'grouped v2', categories: 1, kept: 0, cells: { 'All of it': 120 } });
  const grouped = await page.evaluate(() => {
    const state = window._cellucidState;
    const field = state.getFields().find(each => each.key === 'grouped v2');
    const source = state.getFields().find(each => each.key === 'cell_type_v2' && each._isDeleted !== true);
    return { active: state.getActiveField().key, categories: [...field.categories], codes: [...field.codes], source: { categories: [...source.categories], codes: [...source.codes] } };
  });
  expect(grouped.active).toBe('grouped v2');
  expect(grouped.categories).toEqual(['All of it']);
  expect(grouped.codes).toEqual(before.codes);
  expect(grouped.source).toEqual(before);
  await dispatch(page, 'field.delete', { field: { source: 'obs', key: 'cell_type_v2' } });
  // The list of deleted fields stands while others come and go: pressed while one is deleted it opens, and Restore,
  // pressed while another is deleted for good, restores its own.
  const deleted = page.locator('#deleted-fields-accordion-item');
  await expect(deleted.locator('.disclosure-desc')).toHaveText('1 restorable item');
  await pressAcross(page, deleted.locator('.disclosure-header'), () => dispatch(page, 'field.delete', { field: { source: 'obs', key: 'grouped v2' } }));
  await expect(deleted.locator('.disclosure-header')).toHaveAttribute('aria-expanded', 'true');
  await expect(deleted.locator('.disclosure-desc')).toHaveText('2 restorable items');
  await expect(deleted.locator('.deleted-field-name')).toHaveText(['cell_type_v2', 'grouped v2']);
  expect((await shown(page)).fields).toEqual(['score', 'cell_type']);
  await pressAcross(page, deleted.getByRole('button', { name: 'Restore cell_type_v2', exact: true }), () => dispatch(page, 'field.purge', { field: { source: 'obs', key: 'grouped v2' } }));
  await expect.poll(async () => (await shown(page)).fields).toEqual(['score', 'cell_type', 'cell_type_v2']);
  await expect(deleted).toHaveCount(0);
  await dispatch(page, 'field.delete', { field: { source: 'obs', key: 'cell_type_v2' } });
  await dispatch(page, 'field.purge', { field: { source: 'obs', key: 'cell_type_v2' } });
  expect((await dispatch(page, 'field.restore', { field: { source: 'obs', key: 'cell_type_v2' } })).code)
    .toBe('no-such-deleted-field');

  // A continuous field's colors and range, on the field shown.
  await dispatch(page, 'color.by', { field: SCORE });
  expect((await dispatch(page, 'color.category', { field: SCORE, category: 'x', color: '#000000' })).code)
    .toBe('field-not-categorical');
  await dispatch(page, 'color.continuous.colormap', { field: SCORE, colormap: 'magma' });
  await dispatch(page, 'color.continuous.log', { field: SCORE, enabled: true });
  await dispatch(page, 'color.continuous.rescale', { field: SCORE, enabled: true });
  await dispatch(page, 'filter.continuous.range', { field: SCORE, min: 0.25, max: 0.75 });
  const score = await page.evaluate(() => {
    const field = window._cellucidState.getActiveField();
    return { colormap: field._colormapId, log: field._useLogScale, rescale: field._useFilterColorRange, filter: { ...field._continuousFilter }, colors: { ...field._continuousColorRange } };
  });
  expect(score).toEqual({ colormap: 'magma', log: true, rescale: true, filter: { min: 0.25, max: 0.75 }, colors: { min: 0.25, max: 0.75 } });
  await expect(page.locator('#legend .section-title').first()).toHaveText('Color scale (Magma)');
  await expect(page.locator('#legend .legend-range-bounds input[type="text"]').first()).toHaveValue('0.25');
  await dispatch(page, 'filter.continuous.reset', { field: SCORE });
  expect((await shown(page)).shown).toBe(120);
  expect((await dispatch(page, 'color.continuous.log', { field: CELL_TYPE, enabled: true })).code)
    .toBe('field-not-numeric');

  // Cells hidden one by one, by original position.
  expect((await dispatch(page, 'cells.visibility.set', { cells: [0, 1, 2], visible: false })).outcome).toEqual({ cells: 3, not_open: 0 });
  expect((await shown(page)).shown).toBe(117);
  await dispatch(page, 'cells.visibility.set', { cells: null, visible: true });
  expect((await shown(page)).shown).toBe(120);

  // A notebook's column and gene set, from a host: named by the host.
  const pushed = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const values = new Float32Array(120).map((_, cell) => cell / 120);
    const { outcome } = await getActions().dispatch('field.push', {
      key: 'pseudotime', kind: 'continuous', categories: null, n_obs: 120, cells: null, values,
    }, { origin: 'host', host: 'python' });
    const field = window._cellucidState.getFields().find(candidate => candidate.key === 'pseudotime');
    return { outcome: { name: outcome.name, kind: outcome.kind }, last: field.values[119] };
  });
  expect(pushed).toEqual({ outcome: { name: 'pseudotime', kind: 'continuous' }, last: Math.fround(119 / 120) });
  // A color setting names the field it is for: another than the one shown is refused.
  expect((await dispatch(page, 'color.continuous.log', { field: { source: 'obs', key: 'pseudotime' }, enabled: true })).code)
    .toBe('field-not-colored');
  // A range filter of a field or gene the view is not colored by applies to it; the view keeps its colors and legend.
  const colorsNow = () => page.evaluate(() => {
    const state = window._cellucidState;
    return { active: state.getActiveField().key, colors: Array.from(state.colorsArray), legend: document.querySelector('#legend .legend-range-bounds input[type="text"]')?.value ?? null };
  });
  const colored = await colorsNow();
  expect((await dispatch(page, 'filter.continuous.range', { field: { source: 'obs', key: 'pseudotime' }, min: 0, max: 0.5 })).outcome)
    .toEqual({ min: 0, max: 0.5, at_end: 'min', shown: 61, hid: 59 });
  expect(await colorsNow()).toEqual(colored);
  const gene = await dispatch(page, 'filter.continuous.range', { field: { source: 'var', key: 'CD3E' }, min: 1e-6, max: 1e9 });
  expect(gene.refused).toBeUndefined();
  expect(gene.outcome.shown).toBeLessThan(61);
  expect(await colorsNow()).toEqual(colored);
  expect((await dispatch(page, 'filter.continuous.reset', { field: { source: 'var', key: 'CD3E' } })).outcome).toEqual({ shown: 61 });
  expect((await dispatch(page, 'filter.continuous.reset', { field: { source: 'obs', key: 'pseudotime' } })).outcome).toEqual({ shown: 120 });
  expect(await colorsNow()).toEqual(colored);
  expect((await dispatch(page, 'gene-set.save', { name: 'T cells', genes: ['CD3E'] }, { origin: 'host', host: 'r' })).outcome)
    .toMatchObject({ name: 'T cells', genes: 1 });

  // A data mapping group, by itself.
  await dispatch(page, 'mapping.set', { latent: null });
  expect(await page.evaluate(() => window._cellucidState.getDataMapping().latent)).toBe(null);
  await dispatch(page, 'mapping.set', { latent: 'latent_space' });
  expect(await page.evaluate(() => window._cellucidState.getDataMapping().latent)).toBe('latent_space');

  // A share of the cells, then every cell again.
  await dispatch(page, 'cells.open', { mode: 'subsample', count: 60, method: 'uniform', seed: 1 });
  await expect(page.locator('#filter-count')).toHaveText('Showing all 60 of 120 cells');
  expect(await page.evaluate(() => window._cellucidState.pointCount)).toBe(60);
  await dispatch(page, 'cells.open', { mode: 'all' });
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
  // No gene sample here (genes read for every open cell): nothing to read.
  expect((await dispatch(page, 'cells.read-genes', { cells: 120 })).outcome).toBe(null);

  expect(productErrors).toEqual([]);
});

test('a dialog closed while its action runs and opened again keeps what is in it as that action ends; a refusal is told where it is seen', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
  await whenActionsDone(page);
  // The columns the actions read arrive when the test lets them; what a dialog reads for its preview arrives as ever.
  await page.evaluate(() => {
    const state = window._cellucidState;
    const read = state.ensureFieldLoaded;
    window.__letRead = () => {};
    window.__holdReads = () => {
      const held = new Promise(resolve => { window.__letRead = resolve; });
      state.ensureFieldLoaded = async (index, options) => {
        if (options?.silent !== true) await held;
        return read.call(state, index, options);
      };
    };
    window.__readAtOnce = () => { delete state.ensureFieldLoaded; };
  });
  const typed = (dialog, name, value) => dialog.getByRole('textbox', { name }).fill(value);
  const showsCellType = async () => {
    await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
    await whenActionsDone(page);
  };
  /** Start `fill`'s action, leave the dialog, open it again with `refill`, and let the action end. */
  const leaveAndReopen = async ({ dialog, open, fill, apply, refill }) => {
    await open();
    await expect(dialog).toBeVisible();
    await fill();
    await expect(apply).toBeEnabled();
    await page.evaluate(() => window.__holdReads());
    await apply.click();
    await expect(apply).toBeDisabled();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await open();
    await refill();
    await expect(apply).toBeEnabled();
    await page.evaluate(() => { window.__letRead(); window.__readAtOnce(); });
    await whenActionsDone(page);
    await expect(dialog).toBeVisible();
    await expect(apply).toBeEnabled();
  };
  const leave = async dialog => {
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  };
  const fields = async () => (await shown(page)).fields;

  const group = page.locator('#group-categories-dialog');
  const groupOf = value => group.getByRole('combobox', { name: 'The group alpha joins' }).fill(value);
  await leaveAndReopen({
    dialog: group,
    open: () => newFieldFrom(page, 'categorical', 'Group categories'),
    fill: async () => { await groupOf('Early'); await typed(group, 'New field', 'first groups'); },
    apply: page.locator('#group-categories-apply'),
    refill: async () => { await groupOf('Late'); await typed(group, 'New field', 'second groups'); },
  });
  await expect(group.getByRole('combobox', { name: 'The group alpha joins' })).toHaveValue('Late');
  await expect(group.getByRole('textbox', { name: 'New field' })).toHaveValue('second groups');
  expect(await fields()).toContain('first groups');
  expect(await fields()).not.toContain('second groups');
  await leave(group);

  await showsCellType();
  const combine = page.locator('#combine-fields-dialog');
  const combineWith = () => combine.getByRole('combobox', { name: 'Combine with' }).selectOption({ label: 'first groups' });
  await leaveAndReopen({
    dialog: combine,
    open: () => newFieldFrom(page, 'categorical', 'Combine with another field'),
    fill: async () => { await combineWith(); await typed(combine, 'New field', 'first pair'); },
    apply: page.locator('#combine-fields-apply'),
    refill: async () => { await combineWith(); await typed(combine, 'New field', 'second pair'); },
  });
  await expect(combine.getByRole('textbox', { name: 'New field' })).toHaveValue('second pair');
  expect(await fields()).toContain('first pair');
  await leave(combine);

  await showsCellType();
  const order = page.locator('#order-categories-dialog');
  const listed = order.locator('.order-categories-row .group-categories-category');
  await leaveAndReopen({
    dialog: order,
    open: () => page.locator('#legend').getByLabel('Order', { exact: true }).selectOption('choose'),
    fill: async () => { await page.locator('#order-categories-as-text').click(); await page.locator('#order-categories-text').fill('gamma'); },
    apply: page.locator('#order-categories-apply'),
    refill: () => expect(listed).toHaveText(['alpha', 'beta', 'gamma']),
  });
  await leave(order);
  await expect(page.locator('#legend .legend-label-main')).toHaveText(['gamma', 'alpha', 'beta']);

  await page.locator('#continuous-field').selectOption({ label: 'score' });
  await whenActionsDone(page);
  const cut = page.locator('#cut-field-dialog');
  const cutAt = value => cut.getByRole('textbox', { name: 'The values to cut at' }).fill(value);
  await leaveAndReopen({
    dialog: cut,
    open: () => newFieldFrom(page, 'continuous', 'Cut into ranges'),
    fill: async () => { await cutAt('0.25'); await typed(cut, 'New field', 'first cut'); },
    apply: page.locator('#cut-field-apply'),
    refill: async () => { await cutAt('0.75'); await typed(cut, 'New field', 'second cut'); },
  });
  await expect(cut.getByRole('textbox', { name: 'The values to cut at' })).toHaveValue('0.75');
  expect(await fields()).toContain('first cut');
  await leave(cut);

  // Refused once its dialog was left: said in a notification, not in the opening that came since.
  await page.locator('#continuous-field').selectOption({ label: 'score' });
  await whenActionsDone(page);
  await leaveAndReopen({
    dialog: cut,
    open: () => newFieldFrom(page, 'continuous', 'Cut into ranges'),
    fill: async () => { await cutAt('0.5'); await typed(cut, 'New field', 'cell_type'); },
    apply: page.locator('#cut-field-apply'),
    refill: async () => { await cutAt('0.75'); await typed(cut, 'New field', 'second cut'); },
  });
  await expect(page.locator('#notification-center')).toContainText('cell_type');
  await expect(page.locator('#cut-field-status')).not.toContainText('cell_type');
  await leave(cut);
  expect(productErrors).toEqual([]);
});

test('the categories are put in order from the legend: by a rule, by hand with the pointer or the keys, or as text; a shown plot follows', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  const rows = page.locator('#legend .legend-label-main');
  const menu = page.locator('#legend').getByLabel('Order', { exact: true });
  const dialog = page.locator('#order-categories-dialog');
  const listed = dialog.locator('.order-categories-row .group-categories-category');
  const steps = () => takeDispatched(page).then(done => done.filter(({ type }) => type === 'category.order').map(({ params }) => params.order));
  await expect(rows).toHaveText(['alpha', 'beta', 'gamma']);
  await expect(menu).toHaveValue('default');

  // A dot plot over the field, drawn before.
  await dispatch(page, 'analysis.dotplot.set', { options: { groupBy: 'cell_type', groups: { mode: 'all' }, geneSets: [{ name: 'Set', genes: ['CD3E'] }] } });
  const ran = await dispatch(page, 'analysis.run', { analysis: 'dotplot' });
  expect(ran.refused).toBeUndefined();
  const groups = () => page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const { outcome } = await getActions().dispatch('analysis.result', { analysis: 'dotplot' });
    const at = outcome.columns.indexOf('group');
    return [...new Set(outcome.rows.map(row => row[at]))];
  });
  expect(await groups()).toEqual(['alpha', 'beta', 'gamma']);

  // By hand: the last dragged onto the first, then the second past its neighbor by its grip's keys.
  await menu.selectOption('choose');
  await expect(dialog).toBeVisible();
  await expect(listed).toHaveText(['alpha', 'beta', 'gamma']);
  // Beside each name its color, as the legend draws it.
  const swatches = place => place.evaluateAll(all => all.map(each => ({ color: getComputedStyle(each).backgroundColor, shown: each.getBoundingClientRect().width > 0 })));
  expect(await swatches(dialog.locator('.order-categories-row .group-swatch'))).toEqual(await swatches(page.locator('#legend .legend-swatch')));
  await dialog.locator('.order-categories-row').nth(2).dragTo(dialog.locator('.order-categories-row').nth(0));
  await expect(listed).toHaveText(['gamma', 'alpha', 'beta']);
  await dialog.getByRole('button', { name: 'Move alpha' }).focus();
  for (const key of ['Enter', 'Enter']) await page.keyboard.press(key);
  await expect(listed).toHaveText(['gamma', 'beta', 'alpha']);
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toBeHidden();
  await expect(rows).toHaveText(['gamma', 'beta', 'alpha']);
  await expect(menu).toBeFocused();
  expect(await steps()).toEqual([['gamma', 'beta', 'alpha']]);
  await expect(menu).toHaveValue('hand');
  await expect.poll(groups).toEqual(['gamma', 'beta', 'alpha']);
  // Each row is its own category still: the same color, the same cells.
  await legendRow(page, 'gamma').locator('.legend-checkbox').uncheck();
  await expect.poll(async () => (await shown(page)).visible).toEqual([1, 1, 0]);

  // As text: a name the field does not have is said, those left out follow as they stood.
  await menu.selectOption('choose');
  await dialog.getByRole('button', { name: 'As text' }).click();
  await dialog.getByRole('textbox').fill('alpha\ndelta');
  await expect(dialog.locator('#order-categories-status')).toHaveText('Not in "cell_type": "delta".');
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await dialog.getByRole('textbox').fill('alpha');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(rows).toHaveText(['alpha', 'gamma', 'beta']);

  // By name, which is this file's own order, as the menu says; and one step back.
  await menu.selectOption('name');
  await expect(rows).toHaveText(['alpha', 'beta', 'gamma']);
  await expect(menu).toHaveValue('default');
  expect(await steps()).toEqual([['alpha', 'gamma', 'beta'], 'name']);
  await dispatch(page, 'history.undo', {});
  await expect(rows).toHaveText(['alpha', 'gamma', 'beta']);
  await expect.poll(groups).toEqual(['alpha', 'gamma', 'beta']);
  await menu.selectOption('default');
  await expect(rows).toHaveText(['alpha', 'beta', 'gamma']);
  expect(productErrors).toEqual([]);
});

test('a change of what is shown recounts the legend once its panel is open, not while it is closed', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  await dispatch(page, 'color.by', { field: CELL_TYPE });
  const betaCount = legendRow(page, 'beta').locator('.legend-count');
  await dispatch(page, 'filter.category.cell-count', { field: CELL_TYPE, category: 'beta', count: 10, seed: 5 });
  await expect(betaCount).toHaveText('10 / 40 cells');
  const twoFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  // The panel closed: the cells shown change, the legend is not recounted.
  await page.locator('#coloring-filtering-section > summary').click();
  await expect(page.locator('#coloring-filtering-section')).not.toHaveAttribute('open', '');
  await dispatch(page, 'filter.category.cell-count', { field: CELL_TYPE, category: 'beta', count: 25, seed: 5 });
  expect((await shown(page)).shown).toBe(105);
  await twoFrames();
  await expect(betaCount).toHaveText('10 / 40 cells');
  // Opened, it shows the counts of now.
  await page.locator('#coloring-filtering-section > summary').click();
  await expect(betaCount).toHaveText('25 / 40 cells');
  // Open, a change is counted at once.
  await dispatch(page, 'filter.category.cell-count', { field: CELL_TYPE, category: 'beta', count: 30, seed: 5 });
  await expect(betaCount).toHaveText('30 / 40 cells');
  expect(productErrors).toEqual([]);
});

test('a legend color picked shows the state once committed, the focus still on it, and is left alone while it is picked', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  await waitForHistory(page);
  // The fixture opens colored by cell_type (`first-coloring.js`).
  await expect(page.locator('.legend-item')).toHaveCount(3);
  const input = legendRow(page, 'alpha').locator('.legend-color-input');
  const swatch = legendRow(page, 'alpha').locator('.legend-swatch');
  const swatchColor = () => swatch.evaluate(element => element.style.getPropertyValue('--legend-swatch-color'));
  const stateHex = () => page.evaluate(() => {
    const state = window._cellucidState;
    const rgb = state.getColorForCategory(state.getActiveField(), 0);
    return `#${rgb.map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
  });
  const before = await input.inputValue();
  const beforeSwatch = await swatchColor();
  expect(await stateHex()).toBe(before);

  // A color picked and committed: the input keeps the focus, as a picker closed or a value filled in leaves it.
  await input.fill('#00ff00');
  await expect.poll(stateHex).toBe('#00ff00');
  await expect(input).toBeFocused();
  await whenActionsDone(page);
  // Undone by the keyboard, the focus still on the input: the input and its swatch show the color the state holds.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(stateHex).toBe(before);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(before);
  await expect.poll(swatchColor).toBe(beforeSwatch);

  // A color being picked (the picker open: an input, no commit yet) is left alone while the color is changed through
  // its action (as an agent's or a notebook's is); the commit ends the pick, and the input shows the state from then on.
  await input.evaluate(element => {
    element.value = '#123456';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(stateHex).toBe('#123456');
  await whenActionsDone(page);
  expect((await dispatch(page, 'color.category', { field: CELL_TYPE, category: 'alpha', color: '#ff00ff' })).refused).toBeUndefined();
  expect(await stateHex()).toBe('#ff00ff');
  await expect(input).toHaveValue('#123456');
  await input.evaluate(element => element.dispatchEvent(new Event('change', { bubbles: true })));
  await expect(input).toHaveValue('#ff00ff');
  expect(productErrors).toEqual([]);
});

test('apply then undo puts every state domain back exactly, action by action, on the page\'s own history', async ({ page }) => {
  await openFixture(page);
  await waitForHistory(page);
  const field = { source: 'obs', key: 'cell_type' };
  const score = { source: 'obs', key: 'score' };
  const steps = [
    // The fixture opens colored by cell_type (`first-coloring.js`): the
    // score first, so coloring by cell_type is a step again.
    ['color.by', { field: score }],
    ['color.by', { field }],
    ['filter.category.visibility', { field, categories: ['alpha'], visible: false }],
    ['filter.category.cell-count', { field, category: 'beta', count: 7, seed: 3 }],
    ['filter.category.missing', { field, visible: false }],
    ['filter.enable', { field, kind: 'category', enabled: false }],
    ['filter.remove', { field, kind: 'category' }],
    ['filter.category.all', { field, visible: false }],
    ['color.category', { field, category: 'gamma', color: '#123456' }],
    ['color.category.palette', { field, palette: 'tol-muted' }],
    ['color.category.small-on-top', { field, enabled: true }],
    ['category.rename', { field, category: 'alpha', name: 'A' }],
    // By name: alpha shows as "A" now; gamma, left out, is pending.
    ['field.consensus', {
      key: 'consensus', field,
      mapping: [
        { category: 'A', status: 'consensus', label: 'Agreed', voters: 2 },
        { category: 'beta', status: 'disputed', label: null, voters: 1 },
      ],
      settings: { minAnnotators: 1, threshold: 0.5 },
      provenance: { repository: 'lab/annotations', branch: 'main', commit: null, pulledAt: null },
    }],
    ['field.rename', { field: score, name: 'quality' }],
    ['field.duplicate', { field, name: 'copy' }],
    // Groups of categories as a new field, the others kept, then into rest.
    ['field.group', { field, groups: [{ label: 'AB', categories: ['A', 'beta'] }] }],
    ['field.group', { field, groups: [{ label: 'G', categories: ['gamma'] }], rest: 'Other', name: 'lineage' }],
    ['category.merge', { field: { source: 'obs', key: 'copy' }, category: 'beta', into: 'gamma' }],
    // The merge made "beta + gamma"; alpha, renamed "A" before the copy, is still its own.
    ['category.delete', { field: { source: 'obs', key: 'copy' }, category: 'A' }],
    ['field.delete', { field: { source: 'obs', key: 'copy' } }],
    ['cells.visibility.set', { cells: [5, 6], visible: false }],
    ['color.by', { field: { source: 'obs', key: 'quality' } }],
    ['color.continuous.colormap', { field: { source: 'obs', key: 'quality' }, colormap: 'plasma' }],
    ['color.continuous.log', { field: { source: 'obs', key: 'quality' }, enabled: true }],
    ['color.continuous.zero-gray', { field: { source: 'obs', key: 'quality' }, enabled: true }],
    ['color.continuous.rescale', { field: { source: 'obs', key: 'quality' }, enabled: false }],
    ['filter.continuous.range', { field: { source: 'obs', key: 'quality' }, min: 0.2, max: 0.8 }],
    ['color.by', { field: { source: 'var', key: 'CD3E' } }],
    ['gene-set.save', { name: 'set', genes: ['CD3E'] }],
    ['mapping.set', { latent: null }],
  ];
  const report = await applyUndoRedo(page, steps);
  for (const entry of report) {
    expect(entry.refused, `${entry.type} applies`).toBeNull();
    expect(entry.step, `${entry.type} is a step`).toBe(true);
    expect(entry.untouched, `${entry.type}: changes only the domains it touches`).toEqual([]);
    expect(entry.differs, `${entry.type}: undo puts back every domain`).toEqual([]);
    expect(entry.redone, `${entry.type}: redo gives it again`).toEqual([]);
  }
});
