/**
 * A dataset stored cell by cell (CSR) over a link too slow to read a gene
 * for every cell within the gene-time target opens every cell on the map,
 * and a gene is read for a stated sample of them (`subsample-plan.js`,
 * `genes`): the others are NaN (not read, drawn gray beneath, never 0), the
 * gene's legend says so in one line that links to Session › Subsampling:
 * Genes read for, whose slider at 100% (its cost said first) reads the
 * rest, after which the gene has a value on every cell and the lines go. A
 * file stored by donor has donors none of whose cells are among the sample:
 * what compares donors or groups says before Run and beside its result how
 * many of them it is of, and is of every one once their genes are read. The bounds of the legend
 * reach as far as the numbers read so far. The planner's arithmetic, the
 * reader's segments and the analyses' cells are held by
 * `tests/gene-sample-contract.test.mjs`; this is the app, in each engine.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, SAMPLE_ORIGIN } from './helpers/origins.mjs';
import { anndataZarrZip } from './helpers/anndata-zarr-zip.mjs';
import { whenStartupCodeLoaded } from './helpers/dataset-ready.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';

const CELLS = 2400;
const GENES = 1500;
const PER_CELL = 1200;
/** One shared link: a round trip, then the bytes at this rate (bytes a millisecond), every response after the one before. */
const LATENCY_MS = 40;
const BYTES_PER_MS = 400;

// The link is the first test's subject, and it is measured (`helpers/device.mjs`
// holds it for every other spec): the answers below are held back so the
// reader measures a slow link, and what it then plans is asserted only as
// far as any slow link gives it (genes for a sample of at least 2 cells and
// fewer than all; a runner that answers later measures a slower link and
// reads them for fewer, never for none or for all). The decoding rate, the
// order time and the opening cost stay held.
const MEASURED = { device: { link: 'measured' } };
/** A slow link held, for what depends on which cells genes are read for: the same ones on every runner and in every engine. */
const HELD = { device: { link: { latencyMs: 200, bytesPerMs: 100 } } };

/** Donors stored one after another, as many of each condition. */
const DONORS = 12;
const donorOf = cell => Math.floor(cell * DONORS / CELLS);

/** The rows with a peak of their own (`atlas`): each of a gene no other such row has. */
const PEAKS = { from: CELLS - GENES, to: GENES };

/** With `peaks`, the gene named as each row of `PEAKS` is 40 there, and 1 to 13 in every other cell; the field `row` says which cell is which. */
function atlas({ peaks = false } = {}) {
  const data = new Float32Array(CELLS * PER_CELL);
  const indices = new Int32Array(CELLS * PER_CELL);
  const indptr = new Int32Array(CELLS + 1);
  for (let cell = 0; cell < CELLS; cell++) {
    for (let j = 0; j < PER_CELL; j++) {
      indices[cell * PER_CELL + j] = (cell + j) % GENES;
      data[cell * PER_CELL + j] = 1 + ((cell * 7 + j) % 13);
    }
    // A row's genes ascend.
    const row = indices.subarray(cell * PER_CELL, (cell + 1) * PER_CELL).sort();
    if (peaks && cell >= PEAKS.from && cell < PEAKS.to) data[cell * PER_CELL + row.indexOf(cell)] = 40;
    indptr[cell + 1] = (cell + 1) * PER_CELL;
  }
  return anndataZarrZip({
    cells: CELLS,
    genes: Array.from({ length: GENES }, (_, g) => `g${g}`),
    X: { data, indices, indptr },
    obs: {
      donor_id: { categories: Array.from({ length: DONORS }, (_, donor) => `D${donor}`), codes: Int8Array.from({ length: CELLS }, (_, cell) => donorOf(cell)) },
      condition: { categories: ['well', 'ill'], codes: Int8Array.from({ length: CELLS }, (_, cell) => donorOf(cell) % 2) },
      ...(peaks ? { row: Float32Array.from({ length: CELLS }, (_, cell) => cell) } : {}),
    },
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, i) => Math.sin(i) * 10), columns: 2 } },
  });
}

/** The file over one link, slow and shared or as fast as it answers (`link.slow`, read at each request), standing still until `link.held` settles, with a version (ETag). */
function serve(bytes, link) {
  let free = 0;
  return async route => {
    const request = route.request();
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'ETag, Content-Range, Content-Length',
      'Accept-Ranges': 'bytes',
      'Content-Type': 'application/octet-stream',
      ETag: '"gene-sample-v1"',
    };
    if (request.method() === 'HEAD') return route.fulfill({ status: 200, headers: { ...headers, 'Content-Length': String(bytes.length) }, body: '' });
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range ?? '');
    const start = range === null ? 0 : Number(range[1]);
    const end = range === null ? bytes.length - 1 : Math.min(range[2] === '' ? bytes.length - 1 : Number(range[2]), bytes.length - 1);
    if (link.slow) {
      const now = performance.now();
      const at = Math.max(now + LATENCY_MS, free) + (end + 1 - start) / BYTES_PER_MS;
      free = at;
      await new Promise(resolve => setTimeout(resolve, Math.max(0, at - performance.now())));
    }
    await link.held;
    if (range === null) return route.fulfill({ status: 200, headers, body: bytes });
    return route.fulfill({ status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${bytes.length}` }, body: bytes.subarray(start, end + 1) });
  };
}

async function chooseGene(page, name) {
  const search = page.locator('#gene-expression-search');
  await search.click();
  await search.fill(name);
  await search.press('Enter');
  await expect.poll(() => page.evaluate(gene => {
    const state = window._cellucidState;
    const field = state.varData?.fields?.[state.activeVarFieldIndex];
    return state.activeFieldSource === 'var' && field?.key === gene && field.loaded === true;
  }, name), { timeout: 120_000 }).toBe(true);
}

test.describe('over a link as it is measured', () => {
  test.use(MEASURED);

  test('a CSR atlas over a slow link opens every cell, reads a gene for a stated sample, and reads the rest on request', async ({ page }) => {
    test.setTimeout(360_000);
    const errors = [];
    page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    const url = `${SAMPLE_ORIGIN}/gene-sample/atlas.zarr.zip`;
    await page.route(url, serve(atlas(), { slow: true }));
    await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });

    // Every cell on the map; genes for a sample of them.
    await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 120_000 }).toBe(CELLS);
    await expect.poll(() => page.evaluate(() => window._cellucidState.getGeneSample()?.cells ?? null)).not.toBeNull();
    const sample = await page.evaluate(() => window._cellucidState.getGeneSample());
    expect(sample.of).toBe(CELLS);
    expect(sample.cells).toBeGreaterThan(1);
    expect(sample.cells).toBeLessThan(CELLS);
    expect(sample.fit.limit).toBe('geneTime');
    await openCollapsedPanels(page);
    // Genes read for, under Cells to open: the share and its cells, compact (one line at the narrowest panel).
    await expect(page.locator('#gene-read-block')).toBeVisible();
    await expect(page.locator('#gene-read-status')).toHaveText(/^[\d.]+K? of 2\.4K cells$/);
    await expect(page.locator('#subsample-notice')).toBeHidden();
    await expect(page.locator('#reading-summary')).toHaveText(/^100% cells · genes read for [\d.]+%$/);

    // A gene: values on the sample's cells, NaN (not read) on the others.
    await chooseGene(page, 'g5');
    // What is left of the gene time after the first gene reads genes for more
    // cells (`topUpGeneSample`): the sample the gene time sized, measured.
    await expect.poll(() => page.evaluate(() => window._cellucidState.getGeneSampleGrowth()), { timeout: 60_000 }).toBeNull();
    const filled = await page.evaluate(() => window._cellucidState.getGeneSample());
    expect(filled.cells).toBeGreaterThanOrEqual(sample.cells);
    expect(filled.fit.limit).toBe('geneTime');
    const read = await page.evaluate(() => {
      const state = window._cellucidState;
      const values = state.varData.fields[state.activeVarFieldIndex].values;
      const cells = state.getGeneSample().cells;
      let unreadValues = 0;
      let readNaN = 0;
      for (let i = 0; i < values.length; i++) {
        if (i >= cells && !Number.isNaN(values[i])) unreadValues++;
        if (i < cells && Number.isNaN(values[i])) readNaN++;
      }
      return { unreadValues, readNaN };
    });
    expect(read).toEqual({ unreadValues: 0, readNaN: 0 });
    // The legend: one line naming the sample, a link to Genes read for; the states drawn beside their colors.
    const link = page.locator('#legend .legend-gene-read .gene-read-link');
    await expect(link).toHaveText(/^Gene read for [\d.]+K? of 2\.4K cells$/);
    await expect(link).toHaveAttribute('title', new RegExp(`^Gene read for ${filled.cells.toLocaleString('en-US')} of 2,400 cells\\. `));
    await expect(page.locator('#legend').getByRole('button', { name: /Read for/ })).toHaveCount(0);
    // A gene of a matrix of counts opens on a log scale, its zeros gray: the layer line names both states; both off, the faded cells only.
    await expect(page.locator('#legend .legend-zero-gray-switch')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#legend .legend-layer-note')).toHaveText('Faded: not read · gray: 0');
    await page.getByRole('switch', { name: 'Log color scale' }).click();
    await expect(page.locator('#legend .legend-layer-note')).toHaveText('Faded: not read · gray: 0');
    await page.locator('#legend .legend-zero-gray-switch').click();
    await expect(page.locator('#legend .legend-layer-note')).toHaveText('Faded: not read');
    // The link opens Subsampling (collapsed here) at Genes read for, its slider focused.
    await page.locator('#reading-toggle').click();
    await expect(page.locator('#reading-toggle')).toHaveAttribute('aria-expanded', 'false');
    await link.click();
    await expect(page.locator('#reading-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#gene-read-slider')).toBeFocused();

    // 100%, the top of the slider: its cost said before it is read.
    await page.keyboard.press('End');
    await expect(page.locator('#gene-read-percent')).toHaveValue('100');
    await expect(page.locator('#gene-read-status')).toHaveText(/^2\.4K of 2\.4K cells · \d[\d.,]* (KB|MB)(, ~\d.*)?$/);
    await expect(page.locator('#gene-read-action')).toHaveText('Read');

    // Read: the gene then has a value on every cell, and the lines go.
    await page.locator('#gene-read-action').press('Enter');
    await expect.poll(() => page.evaluate(() => window._cellucidState.getGeneSample()), { timeout: 240_000 }).toBeNull();
    await expect.poll(() => page.evaluate(() => {
      const state = window._cellucidState;
      return Array.from(state.varData.fields[state.activeVarFieldIndex].values).filter(Number.isNaN).length;
    }), { timeout: 60_000 }).toBe(0);
    await expect(page.locator('#legend .legend-gene-read')).toBeHidden();
    await expect(page.locator('#gene-read-block')).toBeHidden();
    // The button went with the block: the keyboard goes on from the section's header.
    await expect(page.locator('details:has(#gene-read-block) > summary')).toBeFocused();
    await expect(page.locator('#reading-summary')).toHaveText('100% cells');
    // A later gene is read for every cell.
    await chooseGene(page, 'g9');
    expect(await page.evaluate(() => {
      const state = window._cellucidState;
      return Array.from(state.varData.fields[state.activeVarFieldIndex].values).filter(Number.isNaN).length;
    })).toBe(0);
    expect(errors).toEqual([]);
  });

  test('a share chosen stays while genes are read for more cells by themselves, Read reads it, and the bounds of the legend then reach as far as the numbers do', async ({ page }) => {
    test.setTimeout(360_000);
    const errors = [];
    page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    const url = `${SAMPLE_ORIGIN}/gene-sample/further.zarr.zip`;
    const link = { slow: true };
    await page.route(url, serve(atlas({ peaks: true }), link));
    await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window._cellucidState?.getGeneSample()?.cells ?? null), { timeout: 120_000 }).not.toBeNull();
    await openCollapsedPanels(page);
    await whenStartupCodeLoaded(page);
    // Every cell chosen, not read yet.
    const share = page.locator('#gene-read-percent');
    const read = page.locator('#gene-read-action');
    await page.locator('#gene-read-slider').press('End');
    await expect(share).toHaveValue('100');
    await chooseGene(page, 'g5');
    await expect.poll(() => page.evaluate(() => window._cellucidState.getGeneSampleGrowth()), { timeout: 60_000 }).toBeNull();
    // The cells read come first: a gene whose peak is in the last ones.
    const peaking = await page.evaluate(async ({ from, to }) => {
      const { values } = await window._comparisonModule.dataLayer.ensureObsFieldLoaded('row');
      const unread = Array.from(values.subarray(window._cellucidState.getGeneSample().cells));
      return `g${unread.findLast(row => row >= from && row < to)}`;
    }, PEAKS);
    await chooseGene(page, peaking);
    const maximum = page.locator('#legend').getByRole('textbox', { name: 'Maximum', exact: true });
    await expect(maximum).toHaveValue('13');

    // More cells read by themselves, as the steps that fill the gene time read them (`topUpGeneSample`; how many it
    // makes is the link's to say): under way, the link standing still.
    let go;
    link.held = new Promise(resolve => { go = resolve; });
    await expect.poll(() => page.evaluate(() => {
      const state = window._cellucidState;
      if (state.getGeneSampleGrowth() === null) state.readGenesForMoreCells(state.pointCount, { topUp: true }).catch(() => {});
      return state.getGeneSampleGrowth() !== null;
    })).toBe(true);
    await expect(share).toHaveValue('100');
    await expect(read).toHaveText('Read');
    await read.click();
    link.slow = false;
    go();
    await expect(maximum).toHaveValue('40', { timeout: 60_000 });
    await expect(page.locator('#gene-read-block')).toBeHidden({ timeout: 60_000 });
    const range = () => page.evaluate(() => {
      const state = window._cellucidState;
      return state.getLegendModel(state.getActiveField()).filter;
    });
    // A bound past the range before is set as typed, and a slider's step goes from the end the values have now.
    const minimum = page.locator('#legend').getByRole('textbox', { name: 'Minimum', exact: true });
    await minimum.fill('30');
    await minimum.press('Enter');
    await expect(minimum).toHaveValue('30');
    await expect.poll(range).toEqual({ min: 30, max: 40 });
    await page.locator('#legend').getByRole('slider', { name: 'Maximum, slider' }).press('ArrowLeft');
    await expect.poll(async () => (await range()).max).toBeLessThan(40);
    expect((await range()).max).toBeGreaterThan(39);
    expect(errors).toEqual([]);
  });
});

test.describe('over a link held slow', () => {
  test.use(HELD);

  test('of a file stored by donor, what compares donors or groups says how many of them it is of, before Run and beside its result, and is of every one once their genes are read', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = [];
    page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    // A web host's address: a store on this machine is priced as this machine reads it.
    const url = 'https://example.org/gene-sample/by-donor.zarr.zip';
    await page.route(url, serve(atlas(), { slow: false }));
    await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window._cellucidState?.getGeneSample()?.cells ?? null), { timeout: 120_000 }).not.toBeNull();
    await openCollapsedPanels(page);
    await whenStartupCodeLoaded(page);

    // The donors read, by the file: every donor of whose cells some are among those genes are read for.
    const read = await page.evaluate(async () => {
      const state = window._cellucidState;
      const { codes } = await window._comparisonModule.dataLayer.ensureObsFieldLoaded('donor_id');
      const cells = new Map();
      for (let cell = 0; cell < state.getGeneSample().cells; cell++) cells.set(codes[cell], (cells.get(codes[cell]) ?? 0) + 1);
      return [...cells];
    });
    const donors = read.filter(([, cells]) => cells >= 10).map(([donor]) => donor);
    const [well, ill] = [0, 1].map(condition => donors.filter(donor => donor % 2 === condition).length);
    expect(donors.length, 'some donors are not read').toBeLessThan(DONORS);
    const each = DONORS / 2;

    const open = async (analysis, preset) => {
      await page.evaluate(([id, options]) => {
        document.getElementById('page-analysis-section').open = true;
        return window._comparisonModule.openAnalysis(id, { options });
      }, [analysis, preset]);
      return page.locator(`#analysis-panel-${analysis}`);
    };
    const compared = { compare: 'categories', field: 'condition', categoriesA: { mode: 'subset', ids: ['ill'] }, categoriesB: { mode: 'subset', ids: ['well'] }, replicates: 'donor_id' };
    const differential = await open('differential', compared);
    const before = differential.locator('.analysis-run-reason');
    await expect(before).toHaveText(`${ill} of ${each} vs ${well} of ${each} samples read`);
    await runForItsResult(differential, 'Run differential expression');
    await expect(resultLine(differential)).toHaveAttribute('data-tone', 'warning');
    // What it found, then the samples it had of those there are, in as many words as the panel has room for.
    await expect(resultLine(differential)).toHaveText(new RegExp(`^\\d+ significant(?: genes?)? · (?:${ill} of ${each} vs ${well} of ${each}|${ill + well} of ${DONORS}) samples$`));
    const unread = Array.from({ length: DONORS }, (_, donor) => donor).filter(donor => !donors.includes(donor)).map(donor => `D${donor}`);
    const { facts, tip } = await resultFacts(page, differential);
    for (const name of unread) expect(facts['Not read']).toContain(name);
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();

    // A group none of whose cells is read is one of the groups all the same, and named.
    const markers = await open('genesPanel', { groupBy: 'donor_id' });
    await expect(markers.locator('.analysis-run-reason')).toHaveText(`${donors.length} of ${DONORS} groups can be tested`);
    await runForItsResult(markers, 'Run marker genes');
    await expect(resultLine(markers)).toContainText(`${donors.length} of ${DONORS} groups tested`);

    // Genes read for every cell: every donor, and nothing more to say.
    await page.locator('#gene-read-slider').press('End');
    await page.locator('#gene-read-action').click();
    await expect.poll(() => page.evaluate(() => window._cellucidState.getGeneSample()), { timeout: 60_000 }).toBeNull();
    await open('differential', compared);
    await expect(before).toHaveText('');
    await runForItsResult(differential, 'Run differential expression');
    await expect(resultLine(differential)).toContainText(`${each} vs ${each} samples`);
  });
});
