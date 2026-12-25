/**
 * Names with no room in their row, in every list of the page
 * (`ui/components/name-list.js`), and over the map and in its figure
 * (`utils/label-places.js` `nameRoom`): each is drawn cut where it is like the
 * others, so that no two rows read the same, while its whole text stays in
 * the page. What is cut of a name is held in Node (`tests/short-names.test.mjs`).
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForDatasetReady, whenStartupCodeLoaded } from './helpers/dataset-ready.mjs';
import { newFieldFrom } from './helpers/new-field.mjs';
import { act } from './helpers/compute-rows.mjs';

const ROOT = appUrl('/tests/browser/fixtures/generated-long-names/');
const FILE = 'long-names.zarr.zip';
const CELLS = 240;
const TYPES = ['B1 cells', 'CD4 T', 'CD5- mature B', 'CD8 T', 'CMP', 'Cycling B cells', 'Cycling DC', 'Cycling MEMP', 'Cycling MEP', 'Cycling NK', 'HSC_MPP', 'Quiescent double-negative thymocytes'];
const NAMES = TYPES.map(type => `Haematopoietic lineage, ${type} (annotated by consensus of three annotators, 2026)`);

async function openNames(page) {
  const bytes = anndataZarrZip({
    cells: CELLS,
    genes: ['G0', 'G1'],
    X: Float32Array.from({ length: CELLS * 2 }, (_, at) => at % 5),
    obs: { cell_type: { categories: NAMES, codes: Int8Array.from({ length: CELLS }, (_, cell) => cell % NAMES.length) } },
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, at) => Math.sin(at * 0.37) * 4), columns: 2 } },
    uns: { cellucid: { schema: 1, id: 'long-names', name: 'Long names' } },
  });
  await page.route(`${ROOT}**`, route => (route.request().url().endsWith('datasets.json')
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ schema: 2, default: 'long-names', datasets: [{ id: 'long-names', path: FILE }] }) })
    : fulfillFile(route, bytes)));
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=long-names`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, CELLS);
  await whenStartupCodeLoaded(page);
}

/** Of each name of a list: its whole text, what is drawn of it, and how far that stands past its element, in px. */
const drawn = rows => rows.evaluateAll(elements => elements.map((element) => {
  const inside = document.createRange();
  inside.selectNodeContents(element);
  return {
    text: element.textContent,
    drawn: [...element.childNodes].map(node => (node.nodeType === Node.TEXT_NODE ? node.textContent : '…')).join(''),
    past: Math.max(...[...inside.getClientRects()].map(({ right }) => right)) - element.getBoundingClientRect().right,
  };
}));

/** Every row reads as itself, and stands in its element. */
async function expectToldApart(rows, names) {
  await expect(async () => {
    const all = await drawn(rows);
    expect(all.map(({ text }) => text).sort()).toEqual([...names].sort());
    expect(new Set(all.map(row => row.drawn)).size, all.map(row => row.drawn).join(' | ')).toBe(names.length);
    for (const row of all) {
      expect(row.drawn, 'no name of these has room whole').toContain('…');
      expect(row.past, row.drawn).toBeLessThan(0.5);
    }
  }).toPass();
  return drawn(rows);
}

test('long names of a list are told apart in every row, follow its width, and stay whole in the page', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  await openNames(page);
  await page.evaluate(() => { document.getElementById('coloring-filtering-section').open = true; });
  await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
  const legend = page.locator('#legend .legend-label-main');

  await test.step('the legend, and a wider sidebar', async () => {
    const before = await expectToldApart(legend, NAMES);
    const handle = await page.locator('#sidebar-resize-handle').boundingBox();
    const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 90, y, { steps: 4 });
    await page.mouse.up();
    await expect(async () => {
      const after = await drawn(legend);
      after.forEach((row, at) => expect(row.drawn.length, row.drawn).toBeGreaterThan(before[at].drawn.length));
    }).toPass();
    await expectToldApart(legend, NAMES);
  });

  await test.step('the names over the map, no wider than its pane has room for, and the same names in a figure', async () => {
    await page.getByRole('checkbox', { name: 'Show labels' }).check();
    const onMap = () => page.evaluate(() => [...document.querySelectorAll('.centroid-label')].filter(label => label.style.display === 'block').map((label) => {
      const pieces = [...label.childNodes].filter(node => node.className !== 'centroid-label-line');
      return {
        text: label.textContent,
        drawn: pieces.map(node => (node.nodeType === Node.TEXT_NODE ? node.textContent : '…')).join(''),
        rooms: label.getBoundingClientRect().width / Number.parseFloat(getComputedStyle(label).fontSize),
      };
    }));
    await expect.poll(async () => (await onMap()).filter(({ drawn: name }) => name.includes('…')).length).toBeGreaterThan(2);
    const shown = await onMap();
    expect(shown.filter(({ text }) => !NAMES.includes(text)), 'whole in the page').toEqual([]);
    expect(new Set(shown.map(({ drawn: name }) => name)).size, shown.map(({ drawn: name }) => name).join(' | ')).toBe(shown.length);
    for (const { drawn: name, rooms } of shown) expect(rooms, name).toBeLessThan(24.1);

    await page.locator('#figure-export-section > summary').click();
    await page.getByRole('button', { name: /^Download\b/ }).click();
    await page.getByLabel('Download format').selectOption('svg');
    const downloaded = page.waitForEvent('download');
    await page.locator('#figure-export-btn').click();
    const svg = await readFile(await (await downloaded).path(), 'utf8');
    // A name over the map is written with its halo first.
    const written = [...svg.matchAll(/<text [^>]*stroke-linejoin="round"[^>]*>([^<]*)</g)].map(([, text]) => text).filter(text => text.includes('…'));
    expect(written.length).toBeGreaterThan(2);
    expect(new Set(written).size, written.join(' | ')).toBe(written.length);
    await page.getByRole('checkbox', { name: 'Show labels' }).uncheck();
  });

  await test.step('a cut name pointed at shows whole', async () => {
    const name = legend.nth(1);
    await name.hover();
    await expect(page.locator('.full-text-popover')).toHaveText(await name.textContent());
    await page.keyboard.press('Escape');
  });

  await test.step('the window that groups the categories', async () => {
    await newFieldFrom(page, 'categorical', 'Group categories');
    await expectToldApart(page.locator('#group-categories-rows .group-categories-category'), NAMES);
    await page.keyboard.press('Escape');
    await expect(page.locator('#group-categories-rows')).toBeHidden();
  });

  await test.step('the groups to choose from, and a search among them', async () => {
    await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
    await page.locator('#analysis-header-differential').click();
    const panel = page.locator('#analysis-panel-differential');
    await panel.getByLabel('Compare', { exact: true }).selectOption({ label: 'Categories' });
    await panel.locator('[data-option="categoriesA"] button.obs-select').click();
    const picker = panel.locator('[data-option="categoriesA"] .group-picker-panel');
    await expectToldApart(picker.locator('.group-picker-name'), NAMES);
    await picker.locator('input[type=search]').fill('Cycling');
    await expectToldApart(picker.locator('.group-picker-name'), NAMES.filter(name => name.includes('Cycling')));
    await picker.getByRole('button', { name: 'Done' }).click();
  });

  await test.step('highlight pages, each as wide as its name asks and its row allows', async () => {
    await page.evaluate(() => { document.getElementById('highlighted-cells-section').open = true; });
    await act(page, 'highlight.page.rename', { page: 'Page 1', name: NAMES[1] });
    await act(page, 'highlight.page.create', { name: NAMES[3] });
    const tabs = page.locator('#highlight-pages-tabs .highlight-page-tab');
    await expect(tabs).toHaveCount(2);
    await expectToldApart(page.locator('#highlight-pages-tabs .highlight-page-tab-name'), [NAMES[1], NAMES[3]]);
    const row = await page.locator('#highlight-pages-tabs').boundingBox();
    for (const tab of await tabs.all()) expect((await tab.boundingBox()).width).toBeGreaterThan(row.width - 1);
  });

  expect(errors).toEqual([]);
});
