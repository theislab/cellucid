/**
 * A category with no name, wherever the page names it (`actions/targets/names.js`
 * `categoryDisplayName`): `tissue` of `fixtures/integer-identifiers.h5ad` holds an
 * empty category and one of white space alone, shown `(empty)` and `(blank)` in the
 * legend, the hover card, the Group categories dialog, the highlight a category
 * makes, an analysis's groups and an agent's
 * reads of the categories and their framing. The surfaces that name a category
 * from the field alone (a figure's legend, a filter's summary and step, a group of
 * cells, the analyses' group lists, a vector field's summary) are held in Node:
 * `tests/category-display-names-contract.test.mjs`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { act } from './helpers/compute-rows.mjs';
import { newFieldFrom } from './helpers/new-field.mjs';
import { EMPTY_CATEGORY_NAME, BLANK_CATEGORY_NAME } from '../../assets/js/app/actions/targets/names.js';

const fixturePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'integer-identifiers.h5ad');
const SHOWN = [EMPTY_CATEGORY_NAME, BLANK_CATEGORY_NAME, 'lung'];
const TISSUE = Object.freeze({ source: 'obs', key: 'tissue' });

/** A canvas point over a cell whose tissue is the empty category, with its index. */
async function cellOfEmptyTissue(page) {
  const point = await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const field = window._cellucidState.getFieldForView('live');
    for (let y = 80; y < innerHeight - 220; y += 4) {
      for (let x = 20; x < innerWidth - 20; x += 4) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || hit.id !== 'glcanvas') continue;
        const record = viewer.pickCellRecordAtScreen(x, y);
        if (record !== null && field.categories[field.codes[record.cellIndex]] === '') return { x, y };
      }
    }
    return null;
  });
  expect(point, 'a cell of the empty category is on screen').not.toBeNull();
  return point;
}

test('a category with no name is (empty) or (blank) in the legend, the hover card, the dialog, the highlights, the analyses and an agent\'s reads', async ({ page }) => {
  test.setTimeout(150_000);
  const browserErrors = [];
  page.on('pageerror', error => browserErrors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') browserErrors.push(`console: ${message.text()}`);
  });

  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=category-display-names`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await chooseFiles(page.locator('#user-data-file-input'), fixturePath);
  await expect(page.locator('#dataset-name')).toHaveText('Integer identifiers');

  await test.step('the legend', async () => {
    await page.locator('#categorical-field').selectOption({ label: 'tissue' });
    await expect(page.locator('#legend .legend-label-main')).toHaveText(SHOWN);
  });

  await test.step('the hover card', async () => {
    await expect(page.locator('#cell-info-toggle')).toBeChecked();
    const { x, y } = await cellOfEmptyTissue(page);
    await page.mouse.move(x - 10, y - 10);
    await page.mouse.move(x, y, { steps: 3 });
    const card = page.locator('#cell-info-card');
    await expect(card.locator('.cell-info-value')).toHaveText(EMPTY_CATEGORY_NAME);
    await page.locator('#sidebar').hover();
    await expect(card).toBeHidden();
  });

  await test.step('the Group categories dialog', async () => {
    await newFieldFrom(page, 'categorical', 'Group categories');
    const dialog = page.locator('#group-categories-dialog');
    await expect(dialog.locator('.group-categories-category')).toHaveText(SHOWN);
    await expect(dialog.getByRole('combobox', { name: `The group ${EMPTY_CATEGORY_NAME} joins` })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  await test.step('what cannot be made of the field now stays in the menu, off, with why', async () => {
    const cellType = { source: 'obs', key: 'cell_type' };
    expect(await act(page, 'field.delete', { field: cellType })).not.toHaveProperty('refused');
    const button = page.locator('#new-field-from-categorical');
    await button.focus();
    await page.keyboard.press('Enter');
    const combine = page.getByRole('menuitem', { name: /^Combine/ });
    await expect(combine).toHaveAttribute('aria-disabled', 'true');
    await expect(combine).toContainText('There is no other categorical field');
    await expect(page.getByRole('menuitem', { name: /^Duplicate/ })).toBeFocused();
    // The keys reach it, and choosing it does nothing.
    await page.keyboard.press('c');
    await expect(combine).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(await act(page, 'field.restore', { field: cellType })).not.toHaveProperty('refused');
  });

  await test.step('a highlight of a category', async () => {
    expect(await act(page, 'highlight.category', { field: TISSUE, categories: [EMPTY_CATEGORY_NAME, BLANK_CATEGORY_NAME] })).not.toHaveProperty('refused');
    await expect(page.locator('#highlighted-groups-list [data-highlight-id]')).toContainText([`tissue: ${EMPTY_CATEGORY_NAME}`, `tissue: ${BLANK_CATEGORY_NAME}`]);
  });

  await test.step('an agent\'s reads of the categories and their framing', async () => {
    const read = await act(page, 'field.categories', { field: TISSUE });
    expect(read.categories.map(category => category.label)).toEqual(SHOWN);
    const framing = await act(page, 'camera.framing', { field: TISSUE });
    expect(framing.groups.map(group => group.label)).toEqual(SHOWN);
  });

  await test.step('an analysis\'s groups', async () => {
    await act(page, 'analysis.composition.set', { options: { cellTypes: 'tissue', samples: '', condition: '' } });
    await act(page, 'analysis.run', { analysis: 'composition' });
    const composition = await act(page, 'analysis.result', { analysis: 'composition' });
    expect(composition.rows.map(row => row[0])).toEqual(SHOWN);
    await act(page, 'analysis.dotplot.set', { options: { groupBy: 'tissue', geneSets: [{ name: 'Genes', genes: ['CD3E'] }] } });
    await act(page, 'analysis.run', { analysis: 'dotplot' });
    const dotplot = await act(page, 'analysis.result', { analysis: 'dotplot' });
    const groupColumn = dotplot.columns.indexOf('group');
    expect(groupColumn, dotplot.columns.join(', ')).toBeGreaterThanOrEqual(0);
    expect([...new Set(dotplot.rows.map(row => row[groupColumn]))]).toEqual(SHOWN);
  });

  expect(browserErrors).toEqual([]);
});
