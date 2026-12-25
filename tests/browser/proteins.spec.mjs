/**
 * Surface proteins of a CITE-seq dataset kept beside the genes in one
 * AnnData (`obsm['protein_expression']`), in the real page, on a cut of a
 * public one (`fixtures/compute-cite.h5ad`: 800 PBMCs, 400 genes, 32
 * antibodies):
 *
 * - the file opens on its genes; the gene search finds `CD3E` of the RNA and
 *   `CD3_TotalSeqB` of the proteins, each with its modality's name beside
 *   it, the antibody first when its name is what was typed;
 * - two views show the gene and the protein side by side, each in its own
 *   raw counts; a protein is filtered by, and duplicated, as a gene is, and
 *   read, never renamed;
 * - Data mapping offers the proteins as a modality, and mapping them keeps
 *   both views as they are;
 * - the session opens in another browser with both views as they were;
 * - a protein is compared over the clusters and correlated with its gene,
 *   chosen from the one list;
 * - genes and proteins are drawn in one dot plot, each on a color scale and
 *   above a cutoff of its own, and the figure page keeps both color bars;
 * - a protein's counts become their centered log ratio in one click at the
 *   legend, the genes staying raw; Data mapping says both, and the
 *   components of the proteins leave the isotype controls out;
 * - from a Cell Ranger folder (`fixtures/compute/droplets/proteins/`) the
 *   proteins are normalized by the raw droplets beside the cells (DSB), and
 *   shown so from the result, the legend and Data mapping, the genes staying
 *   raw;
 * - two proteins are the axes of a map, each cell at the values shown, and
 *   a lasso on it is a gate: the same cells are selected on the UMAP;
 * - the RNA and the proteins are joined in one neighbor graph, which the next
 *   UMAP and clusters read;
 * - antibodies named as hashtags tell the cells apart: the row says what it
 *   needs until they are, and each group is hidden at the legend.
 */
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { CITE_CELLS as CELLS, CITE_FIXTURE as FILE, act, expectPriced, look, openRows } from './helpers/compute-rows.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { openCollapsedPanels, openDataMapping, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { openStarted } from './helpers/dataset-loading.mjs';
import { openRow } from './helpers/compute-workflow.mjs';
import { clickLoadSession, clickSaveSession, whenSessionWhole } from './helpers/session-buttons.mjs';
import { sessionManifest } from './helpers/session-files.mjs';
import { altDraw, armSelection } from './helpers/selection-gesture.mjs';
import { historyFacts } from './helpers/state-history.mjs';
import { lookAt } from './helpers/walk.mjs';
import { whenNotified } from './helpers/what-pages-said.mjs';

const CD3 = { source: 'var', key: 'prot:CD3_TotalSeqB' };

const settled = async page => {
  await whenActionsDone(page);
  await waitForPageAtRest(page);
};

/** The Color by rows and the legend, held to the interface's rule. */
const lookAtFields = (page, testInfo, name, beside = null) => lookAt(page, testInfo, name, {
  subject: '#coloring-filtering-section', part: '#color-by-controls', beside,
  oneLine: '#legend .section-title', oneRow: '.field-selector-row',
});

/** The names a search lists, each with the modality beside it. */
const listed = page => page.locator('#gene-expression-dropdown .dropdown-item').allInnerTexts().then(items => items.map(text => text.replace(/\s+/g, ' ').trim()));

test('a person finds a gene and its protein in one search, sees them side by side, maps the proteins, and the session opens elsewhere as it was', async ({ page, browser }, testInfo) => {
  test.setTimeout(240_000);
  await openRows(page, 'proteins', { file: FILE, cells: CELLS });
  const search = page.locator('#gene-expression-search');
  await expect(search).toHaveAttribute('placeholder', 'Genes or proteins…');
  await expect(page.locator('#dataset-info')).toContainText('400 genes');

  // Typed, both are listed, the antibody first: its own name is what was typed.
  await search.click();
  await search.fill('CD3');
  await expect.poll(() => listed(page)).toEqual(expect.arrayContaining(['CD3_TotalSeqB prot', 'CD3E rna']));
  expect((await listed(page))[0]).toBe('CD3_TotalSeqB prot');
  await lookAtFields(page, testInfo, 'search');
  await search.press('Enter');
  await settled(page);
  await expect(page.locator('#legend')).toContainText('Values: raw counts');
  const protein = await page.evaluate(() => Array.from(window._cellucidState.getActiveField().values));
  expect(protein).toHaveLength(CELLS);
  expect(protein.every(Number.isInteger)).toBe(true);
  await lookAtFields(page, testInfo, 'colored-by-protein');

  // The gene in a second view.
  await act(page, 'view.keep');
  expect(await act(page, 'color.by', { field: { source: 'var', key: 'CD3E' } })).not.toHaveProperty('refused');
  await settled(page);
  expect(Object.values((await historyFacts(page)).labels)).toEqual(expect.arrayContaining(['Color: protein CD3_TotalSeqB', 'Color: gene CD3E']));

  // Read, never renamed; a copy of it is the person's own.
  expect(await act(page, 'field.rename', { field: CD3, name: 'CD3' })).toEqual({ refused: 'field-other-modality' });
  const copy = await act(page, 'field.duplicate', { field: CD3 });
  expect(copy).toEqual({ name: 'prot:CD3_TotalSeqB (copy)' });
  await act(page, 'color.by', { field: { source: 'var', key: 'CD3E' } });
  const above = protein.filter(count => count >= 300).length;
  const filtered = await act(page, 'filter.continuous.range', { field: CD3, min: 300, max: Math.max(...protein) });
  expect(filtered.shown).toBe(above);
  await settled(page);

  // Mapped, the proteins are the genes of the dataset, and both views keep what they show.
  await openDataMapping(page);
  const genes = page.locator('[data-mapping-section="genes"]');
  if (await genes.locator('.disclosure-header').getAttribute('aria-expanded') !== 'true') await genes.locator('.disclosure-header').click();
  await genes.locator('#data-mapping-modality').selectOption('prot');
  await lookAt(page, testInfo, 'data-mapping', { subject: '#data-mapping-controls' });
  await page.locator('#data-mapping-apply').click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getDataMapping().modality)).toBe('prot');
  await settled(page);
  expect(await page.evaluate(() => window._cellucidState.getActiveField().key)).toBe('rna:CD3E');
  expect(await page.evaluate(() => window._cellucidState.getFilteredCount().shown)).toBe(above);
  await act(page, 'history.undo');
  await settled(page);

  // The session asks the dataset for both by their names, and another browser shows them.
  const downloadPromise = page.waitForEvent('download');
  await clickSaveSession(page);
  const bytes = await readFile(await (await downloadPromise).path());
  expect((await sessionManifest(bytes)).requires.var).toEqual(['CD3E', CD3.key]);
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await openRows(other, 'proteins-elsewhere', { file: FILE, cells: CELLS });
    const chooserPromise = other.waitForEvent('filechooser');
    await clickLoadSession(other);
    await (await chooserPromise).setFiles({ name: 'proteins.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
    // The coloring is back before the filter is: both are read once the session is whole.
    await whenSessionWhole(other);
    await settled(other);
    expect(await other.evaluate(() => window._cellucidState.getActiveField()?.key ?? null)).toBe('CD3E');
    expect(await other.locator('#active-filters-container').innerText()).toContain(CD3.key);
    expect(await other.evaluate(() => window._cellucidState.getFilteredCount().shown)).toBe(above);
  } finally {
    await closeContextWithApplicationRetirement(context);
  }
});

test('a protein is compared over the clusters and correlated with its gene, chosen from the one list', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const rows = await openRows(page, 'proteins-analyses', { file: FILE, cells: CELLS });
  await act(page, 'expression.transform.set', { proteins: 'clr' });
  /** Choose in the list of genes and proteins of the row's variable `axis`. */
  const choose = async (row, axis, typed, name) => {
    await row.locator(`select[id$="${axis}-type"]`).selectOption({ label: 'Gene or protein' });
    const search = row.locator(`input[id$="${axis}-gene-search"]`);
    await search.click();
    await search.fill(typed);
    await expect(row.locator(`[id$="${axis}-gene-dropdown"] .dropdown-item`).nth(1)).toHaveText(name);
    await search.press('Enter');
    await expect(search).toHaveValue(name);
    await settled(page);
  };

  // Detailed: the protein over the clusters, in its own values.
  await rows.header('detailed').click();
  const detailed = rows.region('detailed');
  expect(await act(page, 'analysis.detailed.set', { options: { groupBy: 'louvain' } })).not.toHaveProperty('refused');
  await choose(detailed, 'detailed', 'CD3_', 'CD3_TotalSeqB · prot');
  await expect(detailed.locator('.js-plotly-plot')).toBeVisible();
  await expect(detailed.locator('.analysis-values-line')).toHaveText('Values: CLR');
  await look(page, testInfo, 'detailed-protein', 'detailed');
  await rows.header('detailed').click();

  // Correlation: the gene against its protein, each in its own values.
  await rows.header('correlation').click();
  const correlation = rows.region('correlation');
  await choose(correlation, '-x', 'CD3E', 'CD3E · rna');
  await choose(correlation, '-y', 'CD3_', 'CD3_TotalSeqB · prot');
  await expect(correlation.locator('.analysis-values-line')).toContainText('Values: each its own');
  await look(page, testInfo, 'correlation-form', 'correlation');
  await runForItsResult(correlation, 'Run correlation');
  await look(page, testInfo, 'correlation-of-a-gene-and-its-protein', 'correlation');
});

test('genes and proteins stand in one dot plot, each on a color scale and above a cutoff of its own, chosen from one list, the session opens elsewhere with it, and the figure page keeps both color bars', async ({ page, browser }, testInfo) => {
  test.setTimeout(300_000);
  const rows = await openRows(page, 'proteins-dotplot', { file: FILE, cells: CELLS });
  const plotOf = of => of.evaluate(() => {
    const { data, summary } = window._comparisonModule.getUI('dotplot')?._lastResult ?? {};
    return data === undefined ? null : { genes: summary.genes, labels: data.scales.map(({ label }) => label), maps: data.scales.map(({ map }) => map), sizes: data.sizeLabel, over: data.geneSets.map(({ name }) => name), cutoffs: summary.blocks.map(({ cutoff }) => cutoff) };
  });
  const settledPlot = () => plotOf(page);
  await rows.header('dotplot').click();
  const dotplot = rows.region('dotplot');
  expect(await act(page, 'analysis.dotplot.set', { options: { groupBy: 'louvain' } })).not.toHaveProperty('refused');
  await settled(page);

  // One list: a gene, then its protein, each chosen from what was typed; a protein's name alone, typed whole, is the protein.
  const input = dotplot.locator('.gene-set-input input').first();
  const choices = dotplot.locator('.gene-set-input .dropdown-item');
  const chips = () => dotplot.locator('.gene-chip').allInnerTexts().then(texts => texts.map(text => text.replace(/[\s×✕]+$/u, '').trim()));
  await input.click();
  await input.fill('CD3');
  await expect(choices.filter({ hasText: 'CD3_TotalSeqB · prot' })).toBeVisible();
  await look(page, testInfo, 'dotplot-choosing', 'dotplot');
  await choices.getByText('CD3E', { exact: true }).click();
  await input.fill('CD3');
  await choices.filter({ hasText: 'CD3_TotalSeqB · prot' }).click();
  await input.fill('CD19_TotalSeqB');
  await expect(choices.filter({ hasText: 'CD19_TotalSeqB · prot' })).toBeVisible();
  await input.press('Escape');
  await expect(choices.filter({ hasText: 'CD19_TotalSeqB · prot' })).toBeHidden();
  await input.press('Enter');
  await expect.poll(chips).toEqual(expect.arrayContaining(['CD3E', CD3.key, 'prot:CD19_TotalSeqB']));
  for (const gene of ['MS4A1', 'LYZ', 'NKG7']) {
    await input.fill(gene);
    await input.press('Enter');
  }
  await settled(page);
  await look(page, testInfo, 'dotplot-form', 'dotplot');
  await runForItsResult(dotplot, 'Run dot plot');
  expect(await settledPlot()).toEqual({
    genes: ['CD3E', 'MS4A1', 'LYZ', 'NKG7', CD3.key, 'prot:CD19_TotalSeqB'],
    labels: ['Mean of rna · log1p(norm.)', 'Mean of prot · CLR'], maps: ['Reds', 'Blues'], over: ['rna', 'prot'], cutoffs: [0, Math.LN2],
    sizes: 'Fraction of cells: rna expressing, prot above their own mean protein',
  });
  await expect(dotplot.locator('.js-plotly-plot .cbtitle')).toHaveCount(2);
  await look(page, testInfo, 'dotplot-of-genes-and-proteins', 'dotplot');
  await dotplot.getByRole('button', { name: /^About/ }).last().click();
  await look(page, testInfo, 'dotplot-facts', 'dotplot', { beside: '.info-popover, [role="dialog"]' });
  await page.keyboard.press('Escape');

  // The window, and a cutoff and a color map of the proteins' own.
  await dotplot.getByRole('button', { name: /Expand/ }).click();
  const modal = page.locator('.analysis-modal.open');
  await expect(modal.locator('.js-plotly-plot .cbtitle')).toHaveCount(2);
  await lookAt(page, testInfo, 'dotplot-expanded', { subject: '.analysis-modal.open', box: '.analysis-modal.open', widths: 'as-is' });
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  expect(await act(page, 'analysis.dotplot.set', { options: { proteinColorMap: 'Viridis' } })).not.toHaveProperty('refused');
  await expect.poll(async () => (await settledPlot()).maps).toEqual(['Reds', 'Viridis']);
  expect(await act(page, 'analysis.dotplot.set', { options: { proteinCutoff: 1, proteinColorMap: 'Blues' } })).not.toHaveProperty('refused');
  await runForItsResult(dotplot, 'Run dot plot');
  expect((await settledPlot()).cutoffs).toEqual([0, 1]);

  // An agent's name of a protein that no gene has: the step holds the protein's.
  const named = await act(page, 'analysis.dotplot.set', { options: { proteinCutoff: null, geneSets: [{ name: 'T cells', genes: ['CD3E', 'CD8A', 'CD8a_TotalSeqB', CD3.key] }] } });
  expect(named.notes.join(' ')).toContain('prot:CD8a_TotalSeqB');
  const recorded = await page.evaluate(() => [...window._cellucidHistories.current().active.steps.values()].at(-1).params);
  expect(recorded.options.geneSets).toEqual([{ name: 'T cells', genes: ['CD3E', 'CD8A', 'prot:CD8a_TotalSeqB', CD3.key] }]);
  await runForItsResult(dotplot, 'Run dot plot');
  await look(page, testInfo, 'dotplot-of-a-gene-set', 'dotplot');

  // The session opens in another browser with the plot as it is.
  const shown = await settledPlot();
  const saving = page.waitForEvent('download');
  await clickSaveSession(page);
  const session = testInfo.outputPath('proteins.cellucid-session');
  await (await saving).saveAs(session);
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await openRows(other, 'proteins-dotplot-elsewhere', { file: FILE, cells: CELLS });
    const choosing = other.waitForEvent('filechooser');
    await clickLoadSession(other);
    await (await choosing).setFiles(session);
    await expect.poll(() => plotOf(other), { timeout: 60_000 }).toEqual(shown);
    await settled(other);
    await expect(other.locator('#analysis-panel-dotplot .analysis-result-line')).toHaveAttribute('data-stale', 'false');
  } finally {
    await closeContextWithApplicationRetirement(context);
  }

  // A figure page of one and of two columns keeps both bars.
  for (const width of [180, 85]) {
    if (width === 180) expect(await act(page, 'figure.panel.add', { analysis: 'dotplot' })).not.toHaveProperty('refused');
    expect(await act(page, 'figure.page.set', { width })).not.toHaveProperty('refused');
    await settled(page);
    const [file] = await Promise.all([page.waitForEvent('download'), act(page, 'figure.page.export', { format: 'svg' })]);
    await file.saveAs(testInfo.outputPath(`figure-page-${width}.svg`));
    const svg = await readFile(await file.path(), 'utf8');
    for (const block of ['rna', 'prot']) expect(svg.replace(/<[^>]*>/g, ' '), `${width} mm`).toMatch(new RegExp(`Mean\\s+of\\s+${block}`));
  }
});

test('one click at the legend shows the proteins in their CLR and leaves the genes raw; Data mapping says so, and their components leave the isotype controls out', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const rows = await openRows(page, 'proteins-clr', { file: FILE, cells: CELLS });
  const shown = async key => {
    expect(await act(page, 'color.by', { field: { source: 'var', key } })).not.toHaveProperty('refused');
    await settled(page);
    return page.evaluate(() => Array.from(window._cellucidState.getActiveField().values));
  };
  const counts = { CD19: await shown('prot:CD19_TotalSeqB'), CD3: await shown(CD3.key) };
  const legend = page.locator('#legend');
  await legend.getByRole('button', { name: 'CLR' }).click();
  await settled(page);
  await expect(legend).toContainText('Values: CLR');
  await lookAtFields(page, testInfo, 'protein-clr');
  const ratios = { CD3: await shown(CD3.key), CD19: await shown('prot:CD19_TotalSeqB') };
  // ln(1 + x / g), one g a cell: the two proteins of a cell say the same g.
  const apart = counts.CD3.map((count, cell) => {
    const g = Math.expm1(ratios.CD3[cell]) / count;
    const other = Math.expm1(ratios.CD19[cell]) / counts.CD19[cell];
    return count === 0 || counts.CD19[cell] === 0 ? 0 : Math.abs(g / other - 1);
  });
  expect(Math.max(...apart)).toBeLessThan(1e-4);
  expect((await shown('CD3E')).every(Number.isInteger)).toBe(true);
  await expect(legend).toContainText('Values: raw counts');

  // Data mapping says the values of both, and changes either.
  await openDataMapping(page);
  const values = page.locator('[data-mapping-section="expression-values"]');
  await expect(values.locator('.disclosure-desc')).toHaveText('Raw values · proteins CLR');
  await values.locator('.disclosure-header').click();
  await expect(values.locator('[data-expression-proteins]').getByRole('button', { name: 'CLR' })).toHaveAttribute('aria-pressed', 'true');
  await lookAt(page, testInfo, 'data-mapping-values', { subject: '[data-mapping-section="expression-values"]', oneLine: '.disclosure-desc, .expression-values-source' });

  // The components of the proteins: every one but the isotype controls, with no gene selection to make first.
  expect(await act(page, 'mapping.set', { modality: 'prot' })).not.toHaveProperty('refused');
  await settled(page);
  await rows.header('prepare').click();
  const prepare = rows.region('prepare');
  await prepare.getByRole('combobox', { name: 'Method' }).selectOption('pca');
  await expectPriced(prepare.locator('.compute-status'));
  await expect(prepare.getByRole('combobox', { name: 'Gene selection' }).locator('option').first()).toHaveText('Automatic: the markers');
  await look(page, testInfo, 'pca-of-proteins', 'prepare');
  const made = await act(page, 'compute.pca', {});
  expect(made.genes).toBe(29);
  expect(made.arrays).toContainEqual({ slot: 'obsm', key: 'X_pca', modality: 'prot' });
});

test('the raw droplets in the folder normalize the proteins (DSB), which are then shown in it from the result, the legend and Data mapping, the genes as they were', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const droplets = fileURLToPath(new URL('../fixtures/compute/droplets/', import.meta.url));
  const { dsb: truth } = JSON.parse(readFileSync(`${droplets}truth.json`, 'utf8'));
  await openSessionSectionsOnLoad(page);
  await openStarted(page);
  await chooseFiles(page.locator('#user-data-folder-input'), `${droplets}proteins/outs`);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 60_000 }).toBe(truth.types.length);
  await settled(page);
  await openCollapsedPanels(page);
  const shown = async key => {
    expect(await act(page, 'color.by', { field: { source: 'var', key } })).not.toHaveProperty('refused');
    await settled(page);
    return page.evaluate(() => Array.from(window._cellucidState.getActiveField().values));
  };
  const protein = 'Antibody Capture:CD3_TotalSeqB';
  const counts = await shown(protein);
  const legend = page.locator('#legend');
  await expect(legend.getByRole('button', { name: 'CLR' })).toBeVisible();
  await expect(legend.getByRole('button', { name: 'DSB' }), 'offered once a run made it').toHaveCount(0);

  const prepare = await openRow(page, 'prepare');
  await prepare.getByRole('combobox', { name: 'Method' }).selectOption('dsb');
  const option = prepare.locator('[data-option="droplets"]');
  await expect(option.locator('.library-choice')).toHaveText('From the raw file');
  await expect(option.locator('.status-line')).toHaveText(`${truth.proteins.length} proteins`);
  await expectPriced(prepare.locator('.compute-status'));
  await look(page, testInfo, 'dsb-form', 'prepare');
  await prepare.getByRole('button', { name: /^Run/ }).click();
  await expect.poll(async () => Object.values((await historyFacts(page)).labels).at(-1)).toMatch(/^Normalized proteins by DSB/);
  await settled(page);
  await whenNotified(page, /Choose DSB in a protein's legend to see its values/);
  await look(page, testInfo, 'dsb-made', 'prepare');

  // From the result: its values take the place of the counts for the proteins alone.
  const computed = await openRow(page, 'computed');
  const result = computed.locator('.compute-result', { hasText: 'dsb' });
  await result.locator('.compute-result-header').click();
  await look(page, testInfo, 'dsb-result', 'computed');
  await result.getByRole('button', { name: /^Use / }).click();
  await page.locator('.popup-menu').getByText('Show the proteins as dsb').click();
  await shown(protein);
  await expect(legend).toContainText('Values: DSB');
  await lookAt(page, testInfo, 'protein-dsb', { subject: '#legend', oneLine: '.legend-values-note' });
  const read = await act(page, 'cells.values', { cells: truth.types.map((_, cell) => cell), fields: [{ source: 'var', key: protein }] });
  const values = truth.types.map((_, cell) => read.columns[0].values[read.cells.indexOf(cell)]);
  const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length;
  const has = truth.has.CD3_TotalSeqB;
  expect(mean(values.filter((_, cell) => has.includes(truth.types[cell]))), 'a cell of the protein stands standard deviations above the background').toBeGreaterThan(5);
  expect(Math.abs(mean(values.filter((_, cell) => !has.includes(truth.types[cell])))), 'any other lies at it').toBeLessThan(1);
  expect((await shown('GENE00')).every(Number.isInteger)).toBe(true);

  // Data mapping says so and goes back to the counts, whose legend offers both.
  await shown(protein);
  await openDataMapping(page);
  const mapping = page.locator('[data-mapping-section="expression-values"]');
  await expect(mapping.locator('.disclosure-desc')).toHaveText('Raw values · proteins DSB');
  await mapping.locator('.disclosure-header').click();
  const proteins = mapping.locator('[data-expression-proteins]');
  await expect(proteins.getByRole('button', { name: 'DSB' })).toHaveAttribute('aria-pressed', 'true');
  await lookAt(page, testInfo, 'data-mapping-values-dsb', { subject: '[data-mapping-section="expression-values"]', oneLine: '.disclosure-desc, .expression-values-source' });
  await proteins.getByRole('button', { name: 'Raw' }).click();
  await settled(page);
  expect(await page.evaluate(() => Array.from(window._cellucidState.getActiveField().values))).toEqual(counts);
  await expect(legend.getByRole('button', { name: 'CLR' })).toBeVisible();
  await lookAt(page, testInfo, 'protein-raw-of-three', { subject: '#legend', oneLine: '.legend-values-note' });
  // Each is one click from the other.
  await legend.getByRole('button', { name: 'CLR' }).click();
  await settled(page);
  await expect(legend).toContainText('Values: CLR');
  await legend.getByRole('button', { name: 'DSB' }).click();
  await settled(page);
  await expect(legend).toContainText('Values: DSB');
  await expect(legend.getByRole('button', { name: 'DSB' })).toHaveCount(0);
});

test('two proteins are the axes of a map, chosen from one list of genes and proteins, and a lasso on it is a gate whose cells the UMAP shows', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const rows = await openRows(page, 'proteins-gate', { file: FILE, cells: CELLS });
  await act(page, 'expression.transform.set', { proteins: 'clr' });
  await settled(page);
  await rows.header('neighbors').click();
  const row = rows.region('neighbors');
  await row.getByRole('combobox', { name: 'Method' }).selectOption('value-axes');
  const status = row.locator('.compute-status');
  await expect(status).toHaveAttribute('data-needs', 'x');
  await expect(row.locator('#compute-x-type')).toHaveValue('gene');

  // One list of the genes and the proteins, each with its modality.
  const choose = async (axis, typed, name) => {
    const search = row.locator(`#compute-${axis}-gene-search`);
    await search.click();
    await search.fill(typed);
    await expect(row.locator(`#compute-${axis}-gene-dropdown .dropdown-item`).nth(1)).toHaveText(name);
    await search.press('Enter');
    await expect(search).toHaveValue(name);
  };
  await choose('x', 'CD4_', 'CD4_TotalSeqB · prot');
  await expect(status).toHaveAttribute('data-needs', 'y');
  await look(page, testInfo, 'axes-form', 'neighbors');
  await choose('y', 'CD8a_', 'CD8a_TotalSeqB · prot');
  await expectPriced(status);
  await row.getByRole('button', { name: /^Run / }).click();
  const key = 'X_CD4_TotalSeqB_CD8a_TotalSeqB';
  await expect.poll(() => page.evaluate(() => window._cellucidState.getViewLayoutKey('live'))).toContain(key);
  await settled(page);
  await look(page, testInfo, 'axes-made', 'neighbors');
  expect(Object.values((await historyFacts(page)).labels)).toContain('Axes: prot:CD4_TotalSeqB, prot:CD8a_TotalSeqB');

  // The gate: every cell right of a line, by its CD4 as the legend's values say it.
  const box = await page.locator('#glcanvas').boundingBox();
  const at = (x, y) => /** @type {[number, number]} */ ([box.x + box.width * x, box.y + box.height * y]);
  await page.locator('.highlight-mode-btn[data-mode="lasso"]').click();
  await armSelection(page, 'lasso', () => altDraw(page, [at(0.6, 0.03), at(0.97, 0.03), at(0.97, 0.97), at(0.6, 0.97), at(0.6, 0.03)]));
  await page.locator('#lasso-confirm-btn').click();
  await settled(page);
  const gated = await page.evaluate(() => Array.from(window._cellucidState.cellIdentity.toOriginal(window._cellucidState._highlightedCellIndices)));
  expect(gated.length).toBeGreaterThan(20);
  expect(gated.length).toBeLessThan(CELLS - 20);
  expect(await act(page, 'color.by', { field: { source: 'var', key: 'prot:CD4_TotalSeqB' } })).not.toHaveProperty('refused');
  await settled(page);
  const cd4 = await page.evaluate(() => Array.from(window._cellucidState.getActiveField().values));
  const inside = new Set(gated);
  expect(Math.min(...gated.map(cell => cd4[cell]))).toBeGreaterThanOrEqual(Math.max(...cd4.filter((_, cell) => !inside.has(cell))));

  // On the UMAP in a view beside it, the same cells.
  const { view } = await act(page, 'view.keep');
  expect(await act(page, 'view.embedding.set', { view, embedding: { key: 'X_umap', columns: [0, 1] } })).not.toHaveProperty('refused');
  await settled(page);
  await expect(page.locator('#highlight-count')).toContainText(`${gated.length} cells highlighted`);
  await look(page, testInfo, 'gate-on-umap', 'neighbors');
});

test('one press joins the RNA and the proteins in one graph, the proteins\' components made first; the next UMAP and clusters read it, and each cell says how much it leans on its RNA', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const rows = await openRows(page, 'proteins-joined', { file: FILE, cells: CELLS });
  await rows.header('neighbors').click();
  const row = rows.region('neighbors');
  const method = row.getByRole('combobox', { name: 'Method' });
  await method.selectOption('weighted-neighbors');
  const status = row.locator('.compute-status');
  await expect(status).toHaveAttribute('data-first', 'pca');
  await expect(row.getByRole('combobox', { name: 'RNA space' }).locator('option').first()).toHaveText('Automatic: X_pca');
  await expect(row.getByRole('combobox', { name: 'Protein space' }).locator('option').first()).toHaveText('Automatic: computes one');
  await look(page, testInfo, 'joined-form', 'neighbors');
  await row.getByRole('button', { name: /^Run/ }).click();
  const said = await whenNotified(page, /RNA leads in \d+ cells, protein in \d+/);
  expect(said).toContain('Weighted neighbors');
  expect(said).toContain('The next UMAP and clusters read wnn_connectivities. RNA leads in');
  await settled(page);
  await expect(row.getByRole('combobox', { name: 'Protein space' }).locator('option').first()).toHaveText('Automatic: X_pca');
  await look(page, testInfo, 'joined-made', 'neighbors');
  expect(Object.values((await historyFacts(page)).labels).slice(-2)).toEqual(['PCA: 28 components', expect.stringMatching(/^Weighted neighbors/)]);

  // The view shows each cell's weight of the RNA; the mapping stays the genes', and its graph is the joined one.
  const shown = await page.evaluate(() => {
    const field = window._cellucidState.getActiveField();
    const { modality, knn } = window._cellucidState.getDataMapping();
    return { key: field.key, within: Array.from(field.values).every(value => value >= 0 && value <= 1), modality, knn };
  });
  expect(shown).toEqual({ key: 'RNA.weight', within: true, modality: 'rna', knn: 'wnn_connectivities' });

  await method.selectOption('umap');
  await expectPriced(status);
  await row.getByRole('button', { name: /^Run/ }).click();
  await settled(page);
  await expect.poll(() => page.evaluate(() => window._cellucidState.getViewLayoutKey('live'))).toContain('X_umap_2');
  await look(page, testInfo, 'joined-umap', 'neighbors');
  const clusters = await act(page, 'compute.leiden', {});
  expect(clusters.reads.graph).toMatchObject({ key: 'wnn_connectivities', of: ['X_pca', 'prot:X_pca'] });
});

test('hashtags are named where a panel has none by name; the cells are then colored by theirs, and those of two or none are hidden at the legend', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const rows = await openRows(page, 'hashtags', { file: FILE, cells: CELLS });
  await rows.header('quality').click();
  const row = rows.region('quality');
  await row.getByRole('combobox', { name: 'Method' }).selectOption('hashtags');
  const status = row.locator('.compute-status');
  await expect(status).toContainText('No hashtags by name');
  await look(page, testInfo, 'hashtags-needed', 'quality');

  // Three antibodies of three kinds of cell stand for hashtags, one a sample.
  const tags = row.getByRole('textbox', { name: 'Hashtags' });
  await tags.fill('CD3_TotalSeqB, CD19_TotalSeqB, CD14_TotalSeqB');
  await tags.press('Enter');
  await expectPriced(status, { time: /^(usual|ceiling)$/ });
  await row.getByRole('button', { name: /^Run/ }).click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null)).toBe('prot:hash.ID');
  await settled(page);
  await look(page, testInfo, 'hashtags-made', 'quality');
  const cells = await page.evaluate(() => {
    const { categories, codes } = window._cellucidState.getActiveField();
    return Object.fromEntries(categories.map((name, code) => [name, codes.filter(each => each === code).length]));
  });
  expect(Object.keys(cells)).toEqual(['CD3_TotalSeqB', 'CD14_TotalSeqB', 'CD19_TotalSeqB', 'Doublet', 'Negative']);
  const singlets = CELLS - cells.Doublet - cells.Negative;
  expect(singlets).toBeGreaterThan(CELLS / 2);
  const said = `${singlets} singlets · ${cells.Doublet} doublets · ${cells.Negative} negative`;
  expect(await whenNotified(page, new RegExp(said))).toContain('Hashtag samples');

  const legend = page.locator('#legend');
  for (const name of ['Doublet', 'Negative']) {
    await legend.locator('.legend-item', { hasText: name }).locator('.legend-checkbox').click();
  }
  await expect.poll(() => page.evaluate(() => window._cellucidState.getFilteredCount().shown)).toBe(singlets);
  await settled(page);
  await look(page, testInfo, 'singlets', 'quality');
});
