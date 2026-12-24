/**
 * Session › Data mapping › Expression values: one transform of the mapped
 * matrix (normalize to 10,000 counts per cell or to the median of the cells'
 * totals, log1p) that the coloring, the
 * legend, a gene's filter, the agents' reads and the analyses follow
 * (`data/expression-transform.js`, `state/managers/expression-values.js`).
 *
 * The fixture's X holds whole counts (a matrix of counts). Without an obs
 * total the cells' totals are every gene summed; with `obs['total_counts']`
 * named by `uns['cellucid']['totalCounts']` they are that column (here three
 * times the genes' sum, as a panel's totals over the whole transcriptome are
 * larger), and no gene is read for them.
 *
 * An agent while the dataset is set to names and summaries only is told no
 * median target's sum (one cell's total, `app/agent/bridge/data-guard.js`)
 * by any read, history text or analysis; the person is told it everywhere.
 */
import { resultValueOf } from '../../assets/js/app/agent/bridge/mcp-content.js';
import { PLACES } from '../../assets/js/words/place-names.js';
import { expect, test } from './helpers/test.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { waitForDatasetReady, whenRecorded } from './helpers/dataset-ready.mjs';
import { openSessionSection } from './helpers/panels.mjs';
import { lookAt } from './helpers/walk.mjs';

const ROOT = appUrl('/tests/browser/fixtures/generated-expression-values/');
const CELLS = 120;
const GENES = ['CD3E', 'MS4A1', 'LYZ', 'NKG7'];
const GROUPS = ['T', 'B', 'Mono'];
const groupOf = cell => cell % 3;
const count = (cell, gene) => (gene === groupOf(cell) ? 5 + (cell % 9) * 3 : (cell % 4 === 0 ? 1 : 0)) + (gene === 3 ? cell % 2 : 0);
const sums = Array.from({ length: CELLS }, (_, cell) => GENES.reduce((sum, _, gene) => sum + count(cell, gene), 0));

/** `offset`: added to each stored total, so a median can be a number no count or id spells. */
function fixture(id, { storedTotals, offset = 0 }) {
  const X = new Float32Array(CELLS * GENES.length);
  for (let cell = 0; cell < CELLS; cell++) for (let gene = 0; gene < GENES.length; gene++) X[cell * GENES.length + gene] = count(cell, gene);
  return anndataZarrZip({
    cells: CELLS,
    genes: [...GENES],
    X,
    obs: {
      cluster: { categories: [...GROUPS], codes: Int8Array.from({ length: CELLS }, (_, cell) => groupOf(cell)) },
      ...(storedTotals ? { total_counts: Float32Array.from(sums, sum => sum * 3 + offset) } : {}),
    },
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, index) => Math.cos(index * 0.31) * 3), columns: 2 } },
    uns: {
      cellucid: {
        schema: 1, id, name: 'Expression values fixture',
        ...(storedTotals ? { totalCounts: { field: 'total_counts', over: 'all genes' } } : {}),
      },
    },
  });
}

async function open(page, id, bytes) {
  const file = `${id}.zarr.zip`;
  const catalog = JSON.stringify({ schema: 2, default: id, datasets: [{ id, path: file }] });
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
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${id}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await waitForDatasetReady(page, CELLS);
}

function dispatch(page, type, params = {}) {
  return page.evaluate(async ([type, params]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    try {
      const { outcome } = await getActions().dispatch(type, params);
      return { outcome };
    } catch (error) {
      return { error: error.message, code: error.code ?? null };
    }
  }, [type, params]);
}

function observeProductErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

/** The shown values of a gene, from the state (what coloring and filters read). */
function shownGene(page, gene) {
  return page.evaluate(gene => {
    const field = window._cellucidState.varData.fields.find(entry => entry.key === gene);
    return field?.loaded ? Array.from(field.values) : null;
  }, gene);
}

const normalizedLog = (cell, gene, total) => Math.log1p(count(cell, gene) * 10_000 / total);

for (const storedTotals of [false]) {
  test(`one switch shows and analyses the genes normalized and log1p (${storedTotals ? 'stored totals' : 'every gene summed'})`, async ({ page }, testInfo) => {
    const errors = observeProductErrors(page);
    const id = storedTotals ? 'expression-values-stored' : 'expression-values-summed';
    await open(page, id, fixture(id, { storedTotals }));
    const totalOf = cell => (storedTotals ? sums[cell] * 3 : sums[cell]);

    // The section: after Genes, collapsed, its header the values shown.
    await page.evaluate(() => { document.getElementById('session-data-mapping')?.closest('details')?.setAttribute('open', ''); });
    const section = page.locator('[data-mapping-section="expression-values"]');
    await expect(section).toHaveCount(1);
    await expect(section.locator('.disclosure-desc')).toHaveText('Raw values');
    await expect(section.locator('.disclosure-content')).toBeHidden();

    // Colored by a gene with a color range of counts, then normalized + log1p.
    expect((await dispatch(page, 'color.by', { field: { source: 'var', key: 'LYZ' } })).error).toBeUndefined();
    await expect.poll(() => shownGene(page, 'LYZ')).not.toBeNull();
    const raw = await shownGene(page, 'LYZ');
    raw.forEach((value, cell) => expect(value).toBe(count(cell, 2)));
    const summary = await dispatch(page, 'dataset.summary');
    expect(summary.outcome.genes.values).toMatchObject({
      normalize: false, log1p: false, shown: 'Raw values', offered: true, reason: null,
      totals: storedTotals
        ? { stored: true, field: 'total_counts', over: 'all genes', genes_summed: 0 }
        : { stored: false, field: null, over: null, genes_summed: GENES.length },
    });
    // Detailed plots the same gene, a box a cluster: its axis and its line name the values, counts here.
    expect((await dispatch(page, 'analysis.open', { analysis: 'detailed' })).error).toBeUndefined();
    expect((await dispatch(page, 'analysis.detailed.set', { variable: { type: 'gene_expression', key: 'LYZ' }, options: { groupBy: 'cluster' } })).error).toBeUndefined();
    const detailed = page.locator('#analysis-panel-detailed');
    // A plot drawn again stands beside the one it takes the place of until it is whole.
    const axes = () => detailed.locator('.ytitle').allTextContents();
    await expect.poll(axes).toEqual(['LYZ · raw counts']);
    await expect(detailed.locator('.analysis-values-line')).toHaveText('Values: raw counts');
    expect((await dispatch(page, 'expression.transform.set', {})).code).toBe('expression-transform-none');
    const set = await dispatch(page, 'expression.transform.set', { normalize: true, log1p: true });
    expect(set.error).toBeUndefined();
    expect(set.outcome.shown).toBe('normalized · log1p');

    // Every view of the gene follows: its values, the legend's units, the header.
    await expect.poll(() => shownGene(page, 'LYZ')).not.toBeNull();
    const shown = await shownGene(page, 'LYZ');
    shown.forEach((value, cell) => expect(Math.abs(value - normalizedLog(cell, 2, totalOf(cell)))).toBeLessThan(1e-5));
    await expect(section.locator('.disclosure-desc')).toHaveText('Normalized · log1p');
    await expect.poll(axes, 'the plot is drawn again in the values now shown').toEqual(['LYZ · log1p(norm.)']);
    await expect(detailed.locator('.analysis-values-line')).toHaveText('Values: Normalized · log1p');
    // The legend's line names the units, as the color scale's axis, on one line; its (i) says the values as the
    // section does.
    await expect(page.locator('.legend-values-note')).toContainText('log1p(norm.)');
    await lookAt(page, testInfo, 'legend-values', { subject: '#legend', oneLine: '.legend-values-note' });
    await expect(page.locator('.status-line-detailed:has(.legend-values-note) .status-line-detail')).toContainText(await section.locator('.disclosure-desc').textContent());

    // One step: undo puts the values as stored back (the gene read again), redo the transform.
    expect((await dispatch(page, 'history.undo')).error).toBeUndefined();
    await expect.poll(async () => (await dispatch(page, 'dataset.summary')).outcome.genes.values.shown).toBe('Raw values');
    await expect.poll(() => shownGene(page, 'LYZ')).toEqual(raw);
    // The counts as stored: the legend's line says so.
    await expect(page.locator('.legend-values-note')).toHaveText('Values: raw counts');
    await expect.poll(axes).toEqual(['LYZ · raw counts']);
    expect((await dispatch(page, 'history.redo')).error).toBeUndefined();
    await expect.poll(async () => (await dispatch(page, 'dataset.summary')).outcome.genes.values.shown).toBe('Normalized · log1p');
    await expect.poll(async () => Math.abs((await shownGene(page, 'LYZ'))[1] - normalizedLog(1, 2, totalOf(1)))).toBeLessThan(1e-5);

    // An agent's reads name the values; a summary per cluster is of them.
    const perCluster = await dispatch(page, 'field.summary', { fields: [{ source: 'var', key: 'LYZ' }], by: { source: 'obs', key: 'cluster' } });
    expect(perCluster.outcome.gene_values).toBe(storedTotals
      ? "ln(1 + x · 10,000 / cell total), cell totals from obs['total_counts'] (over all genes)"
      : 'ln(1 + x · 10,000 / cell total), cell totals from the sum of its 4 genes of X');
    const monoCells = Array.from({ length: CELLS }, (_, cell) => cell).filter(cell => groupOf(cell) === 2);
    const monoMean = monoCells.reduce((sum, cell) => sum + normalizedLog(cell, 2, totalOf(cell)), 0) / monoCells.length;
    expect(Math.abs(perCluster.outcome.summaries[0].groups.find(group => group.label === 'Mono').mean - monoMean)).toBeLessThan(1e-5);
    const values = await dispatch(page, 'cells.values', { cells: [0, 2], fields: [{ source: 'var', key: 'LYZ' }, { source: 'obs', key: 'cluster' }] });
    expect(values.outcome.gene_values).toBe(perCluster.outcome.gene_values);

    // Marker genes of the cluster test the same values: the mean in Mono is theirs.
    const markers = await dispatch(page, 'analysis.markers.set', { options: { groupBy: 'cluster' } });
    expect(markers.error).toBeUndefined();
    expect((await dispatch(page, 'analysis.run', { analysis: 'markers' })).error).toBeUndefined();
    const result = await dispatch(page, 'analysis.result', { analysis: 'markers' });
    expect(result.outcome.about.values).toBe(perCluster.outcome.gene_values);

    expect(errors).toEqual([]);
  });
}

test('the switches in the section make the change at once, naming where the totals come from in one line', async ({ page }, testInfo) => {
  const id = 'expression-values-switches';
  await open(page, id, fixture(id, { storedTotals: true }));
  // Session › Data mapping › Expression values, opened as a person opens them.
  await openSessionSection(page, 'dataMapping');
  const section = page.locator('[data-mapping-section="expression-values"]');
  const header = section.locator('.disclosure-header');
  // Headed with the name every message sends a person to it by.
  await expect(header).toContainText(PLACES.expressionValues.name);
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  const normalize = section.locator('[data-expression-switch="normalize"]');
  await expect(normalize).toHaveAttribute('aria-checked', 'false');
  await expect(section.locator('.expression-values-source')).toBeVisible();
  // Each of the section's lines is one line at the sidebar's narrowest and widest widths: what the totals
  // cover is said behind the line, not on it.
  await expect(section.locator('.expression-values-source')).toHaveText(/obs\['total_counts'\]/);
  await lookAt(page, testInfo, 'expression-values-source', {
    subject: '[data-mapping-section="expression-values"]',
    oneLine: '.expression-values-source, .expression-values-median, .expression-values-status, .disclosure-desc',
  });
  await expect(section.locator('.expression-values-source')).toHaveText("Totals: obs['total_counts']");
  await expect(section.locator('.expression-values-source')).toHaveAttribute('title', /every gene, before any was left out/);
  await normalize.evaluate(button => button.click());
  await expect(section.locator('.disclosure-desc')).toHaveText('Normalized');
  await expect(normalize).toHaveAttribute('aria-checked', 'true');
  const step = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return getActions().catalog.get('expression.transform.set').title;
  });
  expect(step).toBe('Set the expression values');
});

test('to the median: chosen in the section, taken over every cell once, frozen in the step; undo and redo put the number back', async ({ page }) => {
  const errors = observeProductErrors(page);
  const id = 'expression-values-median';
  await open(page, id, fixture(id, { storedTotals: true }));
  // The file's totals (three times the genes' sum here), every one above 0: numpy's median of them.
  const sorted = sums.map(sum => Math.fround(sum * 3)).sort((a, b) => a - b);
  const median = (sorted[CELLS / 2 - 1] + sorted[CELLS / 2]) / 2;
  // Session › Data mapping › Expression values, opened as a person opens them.
  await openSessionSection(page, 'dataMapping');
  const section = page.locator('[data-mapping-section="expression-values"]');
  await section.locator('.disclosure-header').click();
  const target = section.getByRole('group', { name: 'Normalized to' });
  await expect(target.getByRole('button', { name: 'To 10,000' })).toHaveAttribute('aria-pressed', 'true');
  await expect(section.locator('.expression-values-median')).toHaveText('');
  expect((await dispatch(page, 'color.by', { field: { source: 'var', key: 'LYZ' } })).error).toBeUndefined();
  await expect.poll(() => shownGene(page, 'LYZ')).not.toBeNull();

  // Chosen while Normalize is off: kept, changing no value; the line says the number and its cells.
  await target.getByRole('button', { name: 'To the median' }).click();
  await expect(target.getByRole('button', { name: 'To the median' })).toHaveAttribute('aria-pressed', 'true');
  const words = `Median ${median.toLocaleString('en-US', { maximumFractionDigits: 20 })} of ${CELLS} cells`;
  await expect(section.locator('.expression-values-median')).toHaveText(words);
  await expect(section.locator('.expression-values-retake')).toBeHidden();
  await expect(section.locator('.disclosure-desc')).toHaveText('Raw values');
  const asked = (await dispatch(page, 'dataset.summary')).outcome.genes.values;
  expect(asked.target).toEqual({ rule: 'median', sum: median, cells: CELLS });

  // Normalized: each cell scaled to the median.
  await section.locator('[data-expression-switch="normalize"]').click();
  await expect(section.locator('.disclosure-desc')).toHaveText(`Normalized to the median (${median.toLocaleString('en-US', { maximumFractionDigits: 20 })})`);
  await expect.poll(async () => {
    const values = await shownGene(page, 'LYZ');
    return values === null ? Infinity : Math.max(...values.map((value, cell) => Math.abs(value - count(cell, 2) * median / (sums[cell] * 3))));
  }).toBeLessThan(1e-4);

  // The two steps say the number every value is scaled to, as the methods text does: the one that took it (the
  // values not normalized yet) and the one that normalized to it.
  const number = median.toLocaleString('en-US', { maximumFractionDigits: 20 });
  await whenRecorded(page);
  const sentences = ((await dispatch(page, 'history.get', {})).outcome?.steps ?? []).map(step => step.sentence).filter(sentence => sentence?.startsWith('Expression values'));
  expect(sentences.slice(-2)).toHaveLength(2);
  for (const sentence of sentences.slice(-2)) expect(sentence).toContain(number);

  // The steps hold the number: undo goes back to it and to 10,000, redo puts the same number back, never taken anew.
  expect((await dispatch(page, 'history.undo')).error).toBeUndefined();
  await expect.poll(async () => (await dispatch(page, 'dataset.summary')).outcome.genes.values.shown).toBe('Raw values');
  expect((await dispatch(page, 'history.undo')).error).toBeUndefined();
  await expect(target.getByRole('button', { name: 'To 10,000' })).toHaveAttribute('aria-pressed', 'true');
  expect((await dispatch(page, 'history.redo')).error).toBeUndefined();
  await expect(section.locator('.expression-values-median')).toHaveText(words);
  expect((await dispatch(page, 'dataset.summary')).outcome.genes.values.target).toEqual({ rule: 'median', sum: median, cells: CELLS });

  // An agent's call names the rule; the step records it, and its value the number.
  const fixed = await dispatch(page, 'expression.transform.set', { target: 'fixed' });
  expect(fixed.error).toBeUndefined();
  await expect(target.getByRole('button', { name: 'To 10,000' })).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

/**
 * What an agent is sent by each call (the one tool call both ways in run), with the dataset set to names and
 * summaries only (`on`) or not: each call's words.
 */
function agentSent(page, calls, on) {
  return page.evaluate(async ([calls, on]) => {
    const { getActions, getActionCatalog } = await import('/assets/js/app/actions/index.js');
    const { runToolCall } = await import('/assets/js/app/agent/bridge/tool-call.js');
    const { toolIndexOf } = await import('/assets/js/app/agent/bridge/mcp-tools.js');
    const { toolNameOf } = await import('/assets/js/app/actions/catalog.js');
    const actions = getActions();
    const tools = toolIndexOf(getActionCatalog());
    const out = [];
    for (const [type, args] of calls) {
      const { result } = await runToolCall({
        actions, tools, name: toolNameOf(type), args, agent: 'Claude', turn: 'turn-guard', connection: { id: 'guard', kind: 'chat' }, signal: null,
        scopeOf: () => ({ summariesOnly: on }),
      });
      out.push({ type, isError: result.isError, text: result.content.filter(item => item.type === 'text').map(item => item.text).join('\n') });
    }
    return out;
  }, [calls, on]);
}

test('to the median, read by an agent set to names and summaries only: no read, history text, report or analysis says its number; the person is told it in each', async ({ page }) => {
  const errors = observeProductErrors(page);
  const id = 'expression-values-median-guarded';
  await open(page, id, fixture(id, { storedTotals: true, offset: 0.125 }));
  const sorted = sums.map(sum => Math.fround(sum * 3 + 0.125)).sort((a, b) => a - b);
  const number = ((sorted[CELLS / 2 - 1] + sorted[CELLS / 2]) / 2).toLocaleString('en-US', { maximumFractionDigits: 20 });
  expect(number).toContain('.');
  expect((await dispatch(page, 'expression.transform.set', { normalize: true, log1p: true, target: 'median' })).error).toBeUndefined();
  const medianStep = (await dispatch(page, 'history.get', {})).outcome.steps.at(-1).id;
  expect((await dispatch(page, 'analysis.markers.set', { options: { groupBy: 'cluster' } })).error).toBeUndefined();
  expect((await dispatch(page, 'analysis.run', { analysis: 'markers' })).error).toBeUndefined();

  const told = [
    ['dataset.summary', {}],
    ['field.summary', { fields: [{ source: 'var', key: 'LYZ' }], by: { source: 'obs', key: 'cluster' } }],
    ['analysis.result', { analysis: 'markers' }], ['analysis.list', {}], ['analysis.markers.get', {}],
    ['history.get', { all_branches: true, fields: ['params'] }], ['history.step', { step: medianStep }],
    ['history.methods', {}], ['history.report', { as: 'text', pictures: 'none' }],
  ];
  const check = async (calls, label) => {
    const person = await agentSent(page, calls, false);
    const agent = await agentSent(page, calls, true);
    for (const [index, [type]] of calls.entries()) {
      expect(person[index].isError, `${label} ${type}: ${person[index].text}`).toBe(false);
      expect(agent[index].isError, `${label} ${type}: ${agent[index].text}`).toBe(false);
      expect(person[index].text, `${label} ${type}, the switch off`).toContain(number);
      expect(agent[index].text, `${label} ${type}, names and summaries only`).not.toContain(number);
    }
  };
  await check(told, 'the median shown');
  // Matched as it is said: the number finds no step for such a reader.
  const [found, foundGuarded] = [await agentSent(page, [['history.search', { text: number }]], false), await agentSent(page, [['history.search', { text: number }]], true)];
  expect(resultValueOf(found[0].text).steps.length).toBeGreaterThan(0);
  expect(resultValueOf(foundGuarded[0].text).steps).toEqual([]);

  // Back to 10,000: the markers are out of date, and why says the values they were computed on; what differs between
  // the two steps says the median taken.
  expect((await dispatch(page, 'expression.transform.set', { target: 'fixed' })).error).toBeUndefined();
  const head = (await dispatch(page, 'history.get', {})).outcome.head;
  await check([['analysis.result', { analysis: 'markers' }], ['history.diff', { a: { step: medianStep }, b: { step: head } }]], 'the median left');
  expect(errors).toEqual([]);
});
