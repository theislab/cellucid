/**
 * Progressive analysis in the app: a run predicted to be slow (this device's
 * measured cost, seeded here) answers first on a uniform sample of the open
 * cells, says so, then refines in place; the final result is exactly the one
 * a single run on every cell gives.
 */
import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';

const DATASET = 'analysis-progressive';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-progressive/');
const CELLS = 20_000;
const TYPES = ['T cell', 'B cell', 'Monocyte', 'NK cell'];
const SAMPLES = ['s1', 's2', 's3', 's4', 's5', 's6'];
const CONDITIONS = ['healthy', 'disease'];
const COST_KEY = 'cellucid:analysis-cost:v4';
/** The cost model's kind of a Composition run on a sample-catalog dataset (`analysisCostKind`). */
const COST_KIND = 'Composition · local-demo';

function fixture() {
  // Stored sorted by cell type, the way atlases often are.
  const type = new Int8Array(CELLS);
  const sample = new Int8Array(CELLS);
  const condition = new Int8Array(CELLS);
  for (let cell = 0; cell < CELLS; cell++) {
    type[cell] = Math.min(TYPES.length - 1, Math.floor((cell / CELLS) * TYPES.length * 1.3));
    sample[cell] = (cell * 7) % SAMPLES.length;
    condition[cell] = sample[cell] >= 3 ? 1 : 0;
  }
  return anndataZarrZip({
    cells: CELLS,
    genes: ['CD3E', 'MS4A1'],
    X: Float32Array.from({ length: CELLS * 2 }, (_, index) => index % 5),
    obs: {
      cell_type: { categories: [...TYPES], codes: type },
      sample_id: { categories: [...SAMPLES], codes: sample },
      condition: { categories: [...CONDITIONS], codes: condition },
    },
    obsm: {
      X_umap: {
        data: Float32Array.from({ length: CELLS * 2 }, (_, index) => Math.sin(index * 0.37) * 4),
        columns: 2,
      },
    },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Progressive fixture' } },
  });
}

async function serve(page) {
  const bytes = fixture();
  const file = `${DATASET}.zarr.zip`;
  const catalog = JSON.stringify({ schema: 2, default: DATASET, datasets: [{ id: DATASET, path: file }] });
  const prefix = new URL(ROOT).pathname;
  await page.route(`${ROOT}**`, async route => {
    const relative = new URL(route.request().url()).pathname.slice(prefix.length);
    if (relative === 'datasets.json') {
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: catalog });
      return;
    }
    if (relative !== file) {
      await route.fulfill({ status: 404, body: `Unexpected fixture request: ${relative}\n` });
      return;
    }
    await fulfillFile(route, bytes);
  });
}

/** Open the dataset and the panel of `analysis`. */
async function openAnalysis(page, analysis) {
  await serve(page);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await page.waitForFunction(count => window._comparisonModule?.state?.pointCount === count, CELLS);
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  const header = page.locator(`#analysis-header-${analysis}`);
  await header.scrollIntoViewIfNeeded();
  await header.click();
  const panel = page.locator(`#analysis-panel-${analysis}`);
  await expect(panel).toBeVisible();
  return panel;
}

/** Open Composition with this device's measured cost of it seeded. */
async function openComposition(page, cost) {
  await page.addInitScript(({ key, value }) => {
    try { localStorage.setItem(key, value); } catch { /* storage blocked: the default probe */ }
  }, { key: COST_KEY, value: JSON.stringify({ [COST_KIND]: cost }) });
  const panel = await openAnalysis(page, 'composition');
  await panel.locator('select[name="condition"]').selectOption('condition');
  // Every state of the cells the result used, in order, with the row of its line's (i) that says them: "So far" for a first pass.
  await page.evaluate(() => {
    const line = document.querySelector('#analysis-panel-composition .analysis-result-line');
    const facts = line.closest('.status-line-detailed').querySelector('.analysis-result-facts');
    const cellsRow = () => [...facts.querySelectorAll('dt')].find(term => ['So far', 'Cells'].includes(term.textContent))?.nextElementSibling?.textContent ?? null;
    window.__cellsUsed = [];
    new MutationObserver(() => {
      if (line.textContent && line.dataset.cellsUsed) window.__cellsUsed.push({ used: line.dataset.cellsUsed, detail: cellsRow() });
    }).observe(line, { childList: true, characterData: true, subtree: true, attributes: true });
  });
  return panel;
}

async function runAndRead(page, panel) {
  const button = panel.getByRole('button', { name: 'Run composition' });
  await expect(button).toBeEnabled();
  await button.click();
  await expect(panel.locator('.analysis-result-line')).toHaveAttribute('data-cells-used', 'all');
  return page.evaluate(() => ({
    composition: window._comparisonModule.getUI('composition')._lastResult.composition,
    lines: window.__cellsUsed,
  }));
}

test('a slow run answers on a uniform sample first, then refines to exactly the one-pass result', async ({ browser }) => {
  // Measured: 5 s for every cell, all of it per cell. A first pass then takes
  // the cells that fit in a second.
  const slowContext = await browser.newContext();
  const slowPage = await slowContext.newPage();
  const slow = await runAndRead(slowPage, await openComposition(slowPage, [{ cells: CELLS, units: 1, ms: 5_000, readMs: 0 }]));
  await closeContextWithApplicationRetirement(slowContext);
  // A share of 10% and above is a whole percent (`formatShare`, utils/format-units.js).
  expect(slow.lines[0].used).toBe('sample');
  expect(slow.lines[0].detail).toMatch(/uniform sample of 20% of the open cells \(about 4,000 of 20,000\); refining on every cell\.$/);
  expect(slow.lines.at(-1).used).toBe('all');
  expect(slow.lines.at(-1).detail).toContain('(20,000 open cells)');

  // Measured fast: one pass.
  const fastContext = await browser.newContext();
  const fastPage = await fastContext.newPage();
  const fast = await runAndRead(fastPage, await openComposition(fastPage, [{ cells: CELLS, units: 1, ms: 5, readMs: 0 }]));
  await closeContextWithApplicationRetirement(fastContext);
  expect(fast.lines.some(line => line.used === 'sample')).toBe(false);

  expect(slow.composition).toEqual(fast.composition);
  expect(slow.composition.totalCells).toBe(CELLS);
});

test('Detailed says that a first pass is on screen from the moment it is, in the panel and its expanded view, while it is refined and once that is canceled', async ({ page }) => {
  const panel = await openAnalysis(page, 'detailed');
  const set = params => page.evaluate(async given => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().dispatch('analysis.detailed.set', given);
  }, params);
  await set({ variable: { type: 'gene_expression', key: 'CD3E' }, options: { groupBy: 'condition' }, plot: 'boxplot' });
  await expect(resultLine(panel)).toHaveAttribute('data-cells-used', 'all');
  await panel.getByRole('button', { name: 'Expand' }).click();
  const view = page.locator('.analysis-modal.open');
  const groups = view.getByRole('table', { name: 'Statistics of each group' }).locator('tbody tr');
  await expect(groups).toHaveCount(CONDITIONS.length);

  // Measured: 5 s for every cell, all of it per cell. The pass over every cell waits until it is let go.
  await page.evaluate(async ({ cells, conditions }) => {
    const { getAnalysisCostModel, analysisCostKind } = await import('/assets/js/app/analysis/shared/progressive-cells.js');
    const kind = analysisCostKind('Detailed analysis', 'gene');
    getAnalysisCostModel().record(kind, cells / 2, 2_500);
    getAnalysisCostModel().record(kind, cells, 5_000);
    const { dataLayer } = window._comparisonModule.getUI('detailed');
    const read = dataLayer.getDataForPages.bind(dataLayer);
    const letGo = Promise.withResolvers();
    window.__everyCell = { letGo: letGo.resolve };
    dataLayer.getDataForPages = async asked => {
      const pages = await read(asked);
      if (pages.reduce((sum, { values }) => sum + values.length, 0) === cells) await letGo.promise;
      return pages;
    };
    // What the lines say each time the expanded view shows other numbers.
    window.__saidOver = [];
    const modal = document.querySelector('.analysis-modal.open');
    const says = root => root.querySelector('.analysis-result-line').textContent;
    let last = cells;
    new MutationObserver(() => {
      const numbers = [...window._comparisonModule.getUI('detailed')._modal._statsContent.querySelectorAll('tbody tr')].map(row => Number(row.querySelector('td').textContent.replaceAll(',', '')));
      const sum = numbers.reduce((all, one) => all + one, 0);
      if (numbers.length !== conditions || sum === last) return;
      last = sum;
      window.__saidOver.push({ cells: sum, panel: says(document.querySelector('#analysis-panel-detailed')), view: says(modal) });
    }).observe(modal, { childList: true, characterData: true, subtree: true });
  }, { cells: CELLS, conditions: CONDITIONS.length });

  const refining = 'First pass: 20% · refining…';
  const settled = set({ plot: 'violinplot' });
  const cancel = view.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel, 'the run is said').toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__saidOver)).toEqual([{ cells: expect.any(Number), panel: refining, view: refining }]);
  expect(await page.evaluate(() => window.__saidOver[0].cells)).toBeLessThan(CELLS);
  for (const place of [panel, view]) await expect(resultLine(place)).toHaveText(refining);
  const during = await resultFacts(page, view);
  expect(Object.keys(during.facts)).toEqual(expect.arrayContaining(['Step', 'So far']));
  await during.close();

  await cancel.click();
  for (const place of [panel, view]) await expect(resultLine(place)).toHaveText('First pass: 20% · stopped');
  const after = await resultFacts(page, view);
  expect(Object.keys(after.facts)).toEqual(expect.arrayContaining(['Canceled', 'So far']));
  await after.close();

  // What the canceled pass still reads changes nothing; drawn again, it is of every cell.
  await page.evaluate(() => { window.__everyCell.letGo(); });
  await settled;
  for (const place of [panel, view]) await expect(resultLine(place)).toHaveText('First pass: 20% · stopped');
  await view.getByRole('button', { name: 'Draw again' }).click();
  await expect(resultLine(view)).toHaveAttribute('data-cells-used', 'all');
  expect(await page.evaluate(() => window.__saidOver.at(-1).cells)).toBe(CELLS);
});
