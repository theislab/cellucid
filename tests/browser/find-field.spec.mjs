/**
 * The find field in the panel's head (`app/ui/find/find-field.js`), as a
 * person uses it: called by its key from the plot, it colors by a gene or a
 * field and gives the keyboard back; it opens an analysis by what people call
 * it, a method's form, a setting in a folded panel; it stays at the top while
 * the panel scrolls and covers nothing it leads to; a dialog keeps its keys.
 * What a query finds, and in which order, is `tests/find-field-contract.test.mjs`.
 */
import { expect, test } from './helpers/test.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { waitForDatasetReady, whenActionsDone } from './helpers/dataset-ready.mjs';
import { openPhoneSheet } from './helpers/panels.mjs';

const ROOT = appUrl('/tests/browser/fixtures/generated-find-field/');
const CELLS = 60;
const GENES = ['CD3E', 'CD300A', 'MS4A1'];

async function openFixture(page) {
  await serveSyntheticCatalog(page, ROOT, {
    id: 'find-field',
    name: 'Find field fixture',
    cells: CELLS,
    genes: GENES,
    X: Float32Array.from({ length: CELLS * GENES.length }, (_, index) => (index * 7) % 5),
    obs: { quality_score: Float32Array.from({ length: CELLS }, (_, cell) => cell / CELLS) },
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, index) => Math.cos(index * 0.37) * 4), columns: 2 } },
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=find-field`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await waitForDatasetReady(page, CELLS);
}

const field = page => page.locator('#find-field');
const options = page => page.locator('#find-list [role="option"]');
const coloredBy = page => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);
const focused = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName.toLowerCase());
/** Ctrl+K, or ⌘K on a Mac. */
const call = page => page.keyboard.press('ControlOrMeta+k');

/** The element lies in the panel's view, below the field that stays at its top. */
async function expectUncovered(page, element) {
  await expect.poll(async () => {
    const [head, box, panel] = [await field(page).boundingBox(), await element.boundingBox(), await page.locator('.sidebar-scroll').boundingBox()];
    return box !== null && box.y >= head.y + head.height - 1 && box.y + box.height <= panel.y + panel.height + 1;
  }).toBe(true);
}

test('called by its key, it finds a gene, a field, an analysis, a method and a setting, and gives the keyboard back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  await openFixture(page);
  const canvas = page.locator('#glcanvas');
  // A first visit opens the panel at the coloring: its heading stands below the field too.
  await expectUncovered(page, page.locator('#coloring-filtering-section > summary'));

  await test.step('a gene and a field color the view, and the plot has its keys again', async () => {
    await canvas.focus();
    await call(page);
    await expect(field(page)).toBeFocused();
    // Nothing is listed before something is asked for.
    await expect(page.locator('#find-list')).toBeHidden();
    await page.keyboard.type('cd3');
    await expect(options(page)).toHaveCount(2);
    await expect(options(page).first()).toHaveText(/^CD3E\s+Gene$/);
    await page.keyboard.press('Enter');
    await expect.poll(() => coloredBy(page)).toBe('CD3E');
    await expect(field(page)).toHaveValue('');
    expect(await focused(page)).toBe('glcanvas');
    // The gene's own box names it.
    await expect(page.locator('#gene-expression-search')).toHaveValue('CD3E');

    await call(page);
    await page.keyboard.type('quality score');
    await expect(options(page).first()).toHaveText(/^quality_score\s+Field$/);
    await page.keyboard.press('Enter');
    await expect.poll(() => coloredBy(page)).toBe('quality_score');
    await whenActionsDone(page);
  });

  await test.step('Escape gives it up: empty, closed, the focus where it was', async () => {
    await call(page);
    await page.keyboard.type('zzz');
    await expect(page.locator('#find-list')).toHaveText('Nothing found');
    await page.keyboard.press('Escape');
    await expect(page.locator('#find-list')).toBeHidden();
    await expect(field(page)).toHaveValue('');
    expect(await focused(page)).toBe('glcanvas');
  });

  await test.step('an analysis by what people call it, and a method at its form', async () => {
    await call(page);
    await page.keyboard.type('volcano');
    await page.keyboard.press('Enter');
    const row = page.locator('.analysis-mode[data-mode="differential"]');
    const header = row.locator('> .disclosure-header-row > .disclosure-header');
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(header).toBeFocused();
    await expectUncovered(page, header);
    await call(page);
    await page.keyboard.type('umap');
    await expect(options(page).first()).toHaveText(/^UMAP\s+Neighbors and embeddings$/);
    await page.keyboard.press('Enter');
    await expect(page.locator('.analysis-mode[data-mode="neighbors"] > .disclosure-header-row > .disclosure-header')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.analysis-mode[data-mode="neighbors"] :focus')).toHaveCount(1);
    await whenActionsDone(page);
  });

  await test.step('a setting in a folded panel, by its name and by what people call it', async () => {
    const panel = page.locator('#visualization-section');
    await expect(panel).not.toHaveAttribute('open', '');
    await call(page);
    await page.keyboard.type('dark mode');
    await expect(options(page).first()).toHaveText(/^Theme\s+Visualization$/);
    await page.keyboard.press('Enter');
    await expect(panel).toHaveAttribute('open', '');
    await expect(page.locator('#theme-select')).toBeFocused();
    await expectUncovered(page, page.locator('#theme-select'));
    // What the page does not show now is not offered: the smoke's settings while points are drawn.
    await call(page);
    await page.keyboard.type('turbulence');
    await expect(page.locator('#find-list')).toHaveText('Nothing found');
    await page.keyboard.press('Escape');
    await expect(page.locator('#theme-select')).toBeFocused();
  });

  await test.step('it stays at the panel\'s top, and a panel gone to stops below it', async () => {
    await page.locator('.sidebar-scroll').evaluate(box => { box.scrollTop = box.scrollHeight; });
    const [head, panel] = [await field(page).boundingBox(), await page.locator('.sidebar-scroll').boundingBox()];
    expect(Math.abs(head.y - panel.y)).toBeLessThanOrEqual(2);
    // Typing in it leaves the panel where it is.
    const scrolled = () => page.locator('.sidebar-scroll').evaluate(box => box.scrollTop);
    await page.locator('.sidebar-scroll').evaluate(box => { box.scrollTop = 400; });
    const before = await scrolled();
    await call(page);
    await page.keyboard.type('high');
    await expect(options(page).first()).toBeVisible();
    expect(await scrolled()).toBe(before);
    await field(page).click();
    await field(page).fill('highlighting');
    await options(page).first().click();
    const summary = page.locator('#highlighted-cells-section > summary');
    await expect(summary).toBeFocused();
    await expectUncovered(page, summary);
  });

  await test.step('a hidden panel is shown for it; a dialog keeps its keys', async () => {
    await canvas.focus();
    await page.keyboard.press('h');
    await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
    await call(page);
    await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await page.locator('.sidebar-scroll').evaluate(box => { box.scrollTop = 0; });
    await page.locator('#start-window-open').click();
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await call(page);
    await expect(field(page)).not.toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#welcome-modal')).toBeHidden();
  });
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('it stands in the open sheet, names no key and finds by touch', async ({ page }) => {
    await openFixture(page);
    await openPhoneSheet(page);
    await field(page).tap();
    await field(page).fill('ms4');
    const option = options(page).first();
    const box = await option.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await option.tap();
    await expect.poll(() => coloredBy(page)).toBe('MS4A1');
    await expect(page.locator('#find-list')).toBeHidden();
  });
});
