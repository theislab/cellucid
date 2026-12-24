/**
 * Names longer than the sidebar is wide, as a person reads them
 * (`app/ui/components/full-text-reveal.js`): a field in Color by and in an
 * analysis's form, a gene in the search box and its open list, a category in
 * the legend. Pointed at and with the focus of the keyboard each shows whole
 * on top of the page and inside the window, an open list shows its names
 * whole itself, and a mark stands beside the select. At the sidebar's own
 * width, with the page magnified to 200 % and by a finger on a phone.
 * Which texts count as cut, and when they show, is held in
 * `tests/full-text-reveal.test.mjs`.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openCollapsedPanels, openPhoneSheet } from './helpers/panels.mjs';
import { anndataZarrZip } from './helpers/anndata-zarr-zip.mjs';
import { chooseCategoricalField, waitForPageAtRest, whenActionsShown } from './helpers/dataset-ready.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';

const CELLS = 120;
const FIELD = 'cell_type_annotation_harmonised_over_studies_level_2';
const CATEGORY = 'CD8-positive, alpha-beta memory T cell of the bronchoalveolar lavage';
// Fits its row of the legend, until the row's count and actions stand beside it.
const SHORTER = 'Alveolar macrophages (FABP4+)';
const GENES = ['ENSG00000211592.8_IGKC_immunoglobulin_kappa_constant', 'ENSG00000211592.8_IGKC_immunoglobulin_kappa_constant_copy', 'CD3E'];

const FILE = {
  name: 'long-names.zarr.zip',
  mimeType: 'application/zip',
  buffer: anndataZarrZip({
    cells: CELLS,
    genes: GENES,
    X: Float32Array.from({ length: CELLS * GENES.length }, (_, index) => index % 7),
    obs: {
      [FIELD]: { categories: ['B cell', SHORTER, CATEGORY], codes: Int8Array.from({ length: CELLS }, (_, cell) => cell % 3) },
      donor: { categories: ['d1', 'd2'], codes: Int8Array.from({ length: CELLS }, (_, cell) => (cell >> 1) % 2) },
    },
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, index) => Math.sin(index * 0.7) * 3), columns: 2 } },
    uns: { cellucid: { schema: 1, id: 'long-names', name: 'Long names' } },
  }),
};

async function open(page) {
  // Voting is offered as with a repository connected; no request is made.
  await page.addInitScript(() => { window._simulate_repo_connected = true; });
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=names-shown-whole`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openPhoneSheet(page);
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), FILE);
  await chooseCategoricalField(page, 'Long names', FIELD);
  await waitForPageAtRest(page);
}

const whole = page => page.locator('.full-text-popover');

/** The name shown whole: these words, not cut themselves, on top of the page and inside the window. */
async function expectWhole(page, text) {
  await expect(whole(page)).toHaveText(text);
  expect(await whole(page).evaluate(popover => {
    const { left, top, right, bottom } = popover.getBoundingClientRect();
    const middle = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return {
      inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight,
      onTop: popover.contains(middle),
      cut: popover.scrollWidth > popover.clientWidth || popover.scrollHeight > popover.clientHeight,
    };
  })).toEqual({ inside: true, onTop: true, cut: false });
}

/** Reach a control with the keyboard: from it back to what is before it, and to it with Tab. */
async function tabTo(page, control) {
  await control.evaluate(element => element.focus());
  const engine = test.info().project.name;
  await page.keyboard.press(tabKey(engine, { shift: true }));
  await expect(control).not.toBeFocused();
  await page.keyboard.press(tabKey(engine));
  await expect(control).toBeFocused();
}

async function look(page, name) {
  if (process.env.PLAYWRIGHT_LOOK_OUT) await page.screenshot({ path: `${process.env.PLAYWRIGHT_LOOK_OUT}/${name}.png` });
}

async function walk(page, at) {
  const field = page.locator('#categorical-field');

  await test.step('a select: pointed at, and with the focus', async () => {
    await field.hover();
    await expectWhole(page, FIELD);
    await look(page, `${at}-select-pointer`);
    await page.mouse.move(700, 300);
    await expect(whole(page)).toHaveCount(0);
    await tabTo(page, field);
    await expectWhole(page, FIELD);
    await page.keyboard.press('Escape');
    await expect(whole(page)).toHaveCount(0);
  });

  await test.step('a mark stands beside the select: the select shows what it did, as wide as it was', async () => {
    const width = async () => (await field.boundingBox()).width;
    const before = await width();
    const mark = page.locator('#categorical-field-mark');
    await expect(mark).toBeHidden();
    await page.evaluate(async key => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      getCommunityAnnotationSession().setFieldAnnotated(key, true);
    }, FIELD);
    await expect(mark).toBeVisible();
    await expect(field.locator('option:checked')).toHaveText(FIELD);
    await look(page, `${at}-mark`);
    expect(await width()).toBe(before);
    expect(await mark.evaluate(element => element.scrollWidth <= element.clientWidth || getComputedStyle(element).overflowX === 'visible')).toBe(true);
    await page.evaluate(async key => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      getCommunityAnnotationSession().setFieldAnnotated(key, false);
    }, FIELD);
    await expect(mark).toBeHidden();
  });

  await test.step('a category of the legend: its name pointed at, its checkbox with the focus', async () => {
    const row = page.locator('.legend-item', { hasText: CATEGORY });
    await row.locator('.legend-label-main').hover();
    await expectWhole(page, CATEGORY);
    await page.mouse.move(700, 300);
    await expect(whole(page)).toHaveCount(0);
    await tabTo(page, row.locator('.legend-checkbox'));
    await expectWhole(page, CATEGORY);
    await look(page, `${at}-legend-keyboard`);
    await page.keyboard.press('Escape');
    // Nothing covers a name: it gives room to the row's count and actions, and shows whole beside them.
    const shorter = page.locator('.legend-item', { hasText: SHORTER });
    const label = shorter.locator('.legend-label-main');
    const isCut = () => label.evaluate(element => element.scrollWidth > element.clientWidth);
    expect(await isCut()).toBe(false);
    const height = (await shorter.boundingBox()).height;
    await label.hover();
    expect(await isCut()).toBe(true);
    await expectWhole(page, SHORTER);
    await look(page, `${at}-legend-pointer`);
    expect((await shorter.boundingBox()).height).toBe(height);
    await page.mouse.move(700, 300);
  });

  await test.step('a gene: the open list shows each name whole, the box the one chosen', async () => {
    const box = page.locator('#gene-expression-search');
    await box.scrollIntoViewIfNeeded();
    await box.click();
    await box.pressSequentially('IGKC');
    const options = page.locator('#gene-expression-dropdown [role="option"]');
    await expect(options).toHaveText(GENES.slice(0, 2));
    expect(await options.evaluateAll(items => items.map(item => item.scrollWidth > item.clientWidth))).toEqual([false, false]);
    await look(page, `${at}-gene-list`);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await whenActionsShown(page);
    await expect(box).toHaveValue(GENES[0]);
    await expect(box).toHaveAttribute('aria-expanded', 'false');
    await expectWhole(page, GENES[0]);
    await page.mouse.move(700, 300);
    await expect(whole(page)).toHaveCount(0);
    await box.hover();
    await expectWhole(page, GENES[0]);
    await look(page, `${at}-gene-box`);
    await page.mouse.move(700, 300);
  });

  await test.step('a field in an analysis\'s form', async () => {
    const header = page.locator('#analysis-header-genesPanel');
    await header.click();
    const group = page.locator('#analysis-panel-genesPanel').getByRole('combobox', { name: 'Group by' });
    await group.selectOption({ label: FIELD });
    await group.hover();
    await expectWhole(page, FIELD);
    await look(page, `${at}-analysis`);
    await page.mouse.move(700, 300);
    await expect(whole(page)).toHaveCount(0);
    await header.click();
  });

  await test.step('no tooltip of the browser says again the name it is on', async () => {
    const names = [FIELD, CATEGORY, SHORTER, ...GENES];
    expect(await page.locator('#sidebar').evaluate((sidebar, long) => [...sidebar.querySelectorAll('[title]')]
      .filter(each => long.some(name => each.title.includes(name) && each.textContent.includes(name)))
      .map(each => each.title), names)).toEqual([]);
  });
}

test('at the sidebar\'s own width every long name is read whole, pointed at and by keyboard', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await walk(page, `${test.info().project.name}-wide`);
});

test('with the page magnified to 200 % every long name is still read whole', async ({ page }) => {
  test.setTimeout(180_000);
  // What a window of 1920 × 1080 px has room for at 200 %. (One narrower than 1536 px gives the sidebar its whole width.)
  await page.setViewportSize({ width: 960, height: 540 });
  await open(page);
  await walk(page, `${test.info().project.name}-200`);
});

test.describe('by a finger, on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a tap on a long name shows it whole, and another puts it away', async ({ page }) => {
    test.setTimeout(180_000);
    await open(page);
    const name = page.locator('.legend-item', { hasText: CATEGORY }).locator('.legend-label-main');
    // The panels were opened by a mouse, which a phone has not: where it rests, a name that scrolls under it is shown.
    await page.mouse.move(0, 0);
    await name.scrollIntoViewIfNeeded();
    await name.tap();
    await expectWhole(page, CATEGORY);
    await look(page, `${test.info().project.name}-phone`);
    await name.tap();
    await expect(whole(page)).toHaveCount(0);
  });
});
