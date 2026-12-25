/**
 * Gene signature, end to end: typing and pasting genes never runs (Run
 * does); a pasted list split on newlines and commas; a gene the dataset
 * lacks shown as "not found" and left out; two sets scored together; the
 * module score (scanpy score_genes) and UCell. On Pancreas, the scores are
 * Compute's: Run scores each set as a computed field named after it (a
 * step of its own, grouped with the run), the analysis compares those
 * fields at each group's cells in its five flavours, the field colors the
 * cells, a set scored again with the same options computes nothing, scored
 * otherwise replaces its field, and Undo brings the earlier one back. An
 * agent's run is asked about with the price of the scores it takes first.
 */

import { expect, test } from './helpers/test.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { pressAcross } from './helpers/press-across.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';

const DATASET = 'analysis-signature';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-signature/');
const GROUPS = ['A', 'B', 'C', 'D', 'tiny', 'small'];
const SIZES = [120, 100, 80, 60, 4, 9];
const CELLS = SIZES.reduce((sum, size) => sum + size, 0);
const GENES = Array.from({ length: 12 }, (_, gene) => `G${gene}`);

/** Gene g marks group floor(g / 2); every other value is low with zeros. */
function fixture() {
  const codes = new Int8Array(CELLS);
  let cell = 0;
  SIZES.forEach((size, group) => { for (let i = 0; i < size; i++) codes[cell++] = group; });
  const X = new Float32Array(CELLS * GENES.length);
  for (let c = 0; c < CELLS; c++) {
    for (let g = 0; g < GENES.length; g++) {
      const marker = Math.floor(g / 2) === codes[c];
      X[c * GENES.length + g] = marker
        ? (c % 5 === 0 ? 0 : 2 + (c % 7) / 4)
        : (c % 3 === 0 ? 0.25 * ((c + g) % 4) : 0);
    }
  }
  return anndataZarrZip({
    cells: CELLS,
    genes: [...GENES],
    X,
    obs: { cluster: { categories: [...GROUPS], codes } },
    obsm: {
      X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, i) => Math.sin(i * 0.37) * 4), columns: 2 },
    },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Gene signature fixture' } },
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

function observeProductErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function openSignature(page) {
  await serve(page);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await page.waitForFunction(count => window._comparisonModule?.state?.pointCount === count, CELLS);
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  const header = page.locator('#analysis-header-signature');
  await header.scrollIntoViewIfNeeded();
  await header.click();
  const panel = page.locator('#analysis-panel-signature');
  await expect(panel).toBeVisible();
  return panel;
}

/** A page of the A and B cells, selected for the signature. */
async function pageOfAandB(page) {
  return page.evaluate(async () => {
    const cm = window._comparisonModule;
    const state = cm.state;
    await cm.dataLayer.ensureObsFieldLoaded('cluster');
    const fieldIndex = state.obsData.fields.findIndex(field => field.key === 'cluster');
    const created = state.createHighlightPage('A and B');
    state.switchToPage(created.id);
    state.addHighlightFromCategory(fieldIndex, 0, 'obs');
    state.addHighlightFromCategory(fieldIndex, 1, 'obs');
    return created.id;
  });
}

function lastRaw(page) {
  return page.evaluate(() => {
    const result = window._comparisonModule.getUI('signature')._lastResult;
    if (result === null) return null;
    return {
      method: result.raw.method,
      sets: result.raw.sets.map(set => ({
        name: set.name,
        genes: set.genes,
        unmatched: set.unmatched,
        controls: set.controlGenes.length,
        cells: set.pages[0].scores.length,
        min: Math.min(...set.pages[0].scores),
        max: Math.max(...set.pages[0].scores),
        meanA: set.pages[0].scores.slice(0, 120).reduce((sum, value) => sum + value, 0) / 120,
        meanB: set.pages[0].scores.slice(120).reduce((sum, value) => sum + value, 0) / 100,
      })),
    };
  });
}

async function run(panel) {
  await runForItsResult(panel, 'Run gene signature');
  await expect(panel.locator('.js-plotly-plot')).toBeVisible();
}

// One opening and one page of cells: the second step gives the analysis its own gene sets.
test('gene signature: typing and pasting never run and Run names what it lacks; then two sets with the module score and UCell', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openSignature(page);
  const pageId = await pageOfAandB(page);

  await test.step('typing and pasting never run; Run scores the found genes and names the rest', async () => {
    await page.evaluate(id => window._comparisonModule.openAnalysis('signature', { selectedPages: [id] }), pageId);
    const run_ = panel.getByRole('button', { name: 'Run gene signature' });
    await expect(run_).toBeDisabled();
    await expect(panel.locator('.analysis-run-reason')).toHaveText('Add genes to a set');

    const input = panel.getByRole('combobox', { name: 'Add genes to Set 1' });
    await input.fill('g0');
    await input.press('Enter');
    // A pasted list: newlines and commas, a gene the dataset lacks.
    await input.evaluate(element => {
      // A paste as the browser delivers it. The clipboard text is given to the
      // event directly: Firefox leaves a script-made DataTransfer empty.
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', {
        value: { getData: type => (type === 'text/plain' ? 'G1,\nNOPE1\n' : '') },
      });
      element.dispatchEvent(event);
    });
    await expect(panel.locator('.gene-chip')).toHaveCount(3);
    await expect(panel.locator('.gene-chip-missing')).toHaveText(/NOPE1/);
    expect(await page.evaluate(() => window._comparisonModule.getUI('signature')._lastResult)).toBeNull();
    // By keys the genes are one stop of Tab: the arrows go from gene to gene, and a gene removed hands on to the next.
    const remove = gene => panel.getByRole('button', { name: `Remove ${gene}`, exact: true });
    await remove('G0').focus();
    await page.keyboard.press('ArrowDown');
    await expect(remove('G1')).toBeFocused();
    expect(await panel.locator('.gene-chip button').evaluateAll(all => all.map(button => button.tabIndex))).toEqual([-1, 0, -1]);
    await page.keyboard.press('Enter');
    await expect(remove('G1')).toHaveCount(0);
    await expect(remove('NOPE1')).toBeFocused();
    await input.fill('G1');
    await input.press('Enter');
    await expect(panel.locator('.gene-chip')).toHaveCount(3);

    await run(panel);
    const raw = await lastRaw(page);
    expect(raw.sets).toHaveLength(1);
    expect(raw.sets[0].genes).toEqual(['G0', 'G1']);
    expect(raw.sets[0].unmatched).toEqual(['NOPE1']);
    expect(raw.sets[0].cells).toBe(220);
    // G0 and G1 mark A: the A cells score higher.
    expect(raw.sets[0].meanA).toBeGreaterThan(raw.sets[0].meanB);
    // One line says what was scored, amber for a gene not found, which its (i) names.
    await expect(resultLine(panel)).toHaveText('2 genes · 1 set');
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'warning');
    const said = await resultFacts(page, panel);
    expect(said.facts['1 not found']).toContain('NOPE1');
    await said.close();

    // Editing the genes leaves the result out of date; nothing runs.
    await input.fill('G2');
    await input.press('Enter');
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'true');
    expect((await lastRaw(page)).sets[0].genes).toEqual(['G0', 'G1']);
    expect(errors).toEqual([]);
  });

  await test.step('pages made, named and colored elsewhere leave the form where it stands: a gene half typed, its box, a press and a color being picked hold', async () => {
    const act = (type, params) => page.evaluate(([name, given]) => window._cellucidActions.dispatch(name, given).then(() => null), [type, params]);
    const chip = panel.locator(`.chip[data-page-id="${pageId}"]`);
    const input = panel.getByRole('combobox', { name: 'Add genes to Set 1' });
    await input.fill('G');
    await act('highlight.page.create', { name: 'Another' });
    await expect(panel.getByRole('button', { name: 'Another, no cells, cannot be selected' })).toBeVisible();
    await expect(input).toHaveValue('G');
    await expect(input).toBeFocused();
    await input.fill('');

    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await pressAcross(page, chip, () => act('highlight.page.rename', { page: 'A and B', name: 'Both' }));
    await expect(chip).toHaveAttribute('aria-label', 'Both, 220 cells');
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    // A color is picked in many small changes: each recolors the page, and the next is made in the same box.
    const picked = panel.getByLabel('Highlight color for Both');
    const color = await picked.elementHandle();
    for (const value of ['#112233', '#445566']) await color.evaluate((element, next) => { element.value = next; element.dispatchEvent(new Event('input', { bubbles: true })); }, value);
    expect(await color.evaluate(element => element.isConnected)).toBe(true);
    await expect.poll(() => page.evaluate(id => window._comparisonModule.dataLayer.getPageColor(id), pageId)).toBe('#445566');
    await expect(picked).toHaveValue('#445566');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(errors).toEqual([]);
  });

  await test.step('two sets with the module score, then UCell', async () => {
    await page.evaluate(id => window._comparisonModule.openAnalysis('signature', {
      selectedPages: [id],
      options: {
        geneSets: [{ name: 'A genes', genes: ['G0', 'G1'] }, { name: 'B genes', genes: ['G2', 'G3'] }],
        method: 'module',
        controlSize: 4,
        bins: 3,
      },
    }), pageId);
    await run(panel);
    let raw = await lastRaw(page);
    expect(raw.method).toBe('module');
    expect(raw.sets.map(set => set.name)).toEqual(['A genes', 'B genes']);
    expect(raw.sets.every(set => set.controls > 0)).toBe(true);
    expect(raw.sets[0].meanA).toBeGreaterThan(raw.sets[0].meanB);
    expect(raw.sets[1].meanB).toBeGreaterThan(raw.sets[1].meanA);

    await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('signature');
      ui.setOptions({ method: 'ucell', maxRank: 6 });
    });
    await run(panel);
    raw = await lastRaw(page);
    expect(raw.method).toBe('ucell');
    for (const set of raw.sets) {
      expect(set.min).toBeGreaterThanOrEqual(0);
      expect(set.max).toBeLessThanOrEqual(1);
    }
    expect(raw.sets[0].meanA).toBeGreaterThan(raw.sets[0].meanB);
    expect(errors).toEqual([]);
  });

  await test.step('an agent\'s run is asked about with the price of each set\'s score it computes first; declined, nothing runs', async () => {
    await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('signature');
      ui.setOptions({ method: 'mean', geneSets: [{ name: 'A again', genes: ['G0', 'G1'] }, { name: 'C genes', genes: ['G4', 'G5'] }] });
    });
    const asked = await page.evaluate(async () => {
      const actions = window._cellucidActions;
      const steps = () => window._cellucidHistories.current().active.steps.size;
      const before = steps();
      let question = null;
      // The person declines: what the run would have cost is what they were asked about.
      actions.setConfirmer(request => { question = { type: request.definition.type, estimate: request.estimate }; return false; });
      const refused = await actions.dispatch('analysis.run', { analysis: 'signature' }, { origin: 'agent', agent: 'Claude', turn: 'priced' }).then(() => null, error => error.code);
      return { question, refused, added: steps() - before };
    });
    expect(asked.refused).toBe('action-declined');
    expect(asked.added).toBe(0);
    expect(asked.question.type).toBe('analysis.run');
    // One gene score a set, each by the method's own price (its cells and time), added into the run's.
    expect(asked.question.estimate.what.match(/Compute gene score \(/g)).toHaveLength(2);
    expect(asked.question.estimate.what).toContain(`${CELLS} cells`);
    expect(Number.isFinite(asked.question.estimate.ms)).toBe(true);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('genes are added by touch typing and the editor fits the width', async ({ page }) => {
    const errors = observeProductErrors(page);
    await serve(page);
    await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await page.waitForFunction(count => window._comparisonModule?.state?.pointCount === count, CELLS);
    // Closed: on a phone the panel waits as its peek bar, elsewhere behind its toggle.
    if (await page.locator('#sidebar').evaluate(sidebar => sidebar.classList.contains('hidden'))) {
      await page.locator((await page.locator('#phone-sheet-bar').isVisible()) ? '#phone-sheet-bar' : '#sidebar-toggle').click();
    }
    const pageId = await pageOfAandB(page);
    await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
    const header = page.locator('#analysis-header-signature');
    await header.scrollIntoViewIfNeeded();
    await header.click();
    const panel = page.locator('#analysis-panel-signature');
    await page.evaluate(id => window._comparisonModule.openAnalysis('signature', { selectedPages: [id] }), pageId);
    const input = panel.getByRole('combobox', { name: 'Add genes to Set 1' });
    await input.tap();
    await input.fill('G0, G1, NOPE1');
    await input.press('Enter');
    await expect(panel.locator('.gene-chip')).toHaveCount(3);
    const overflowing = await panel.evaluate(root => {
      const right = root.getBoundingClientRect().right;
      return [...root.querySelectorAll('*')]
        .filter(element => element.getClientRects().length > 0 && element.getBoundingClientRect().right > right + 1)
        .map(element => element.className || element.localName);
    });
    expect(overflowing).toEqual([]);
    await run(panel);
    expect((await lastRaw(page)).sets[0].genes).toEqual(['G0', 'G1']);
    expect(errors).toEqual([]);
  });
});

/** Pancreas's cells, its clusters and a set of its endocrine genes, one of them not a gene of it. */
const PANCREAS_CELLS = 3696;
const ENDOCRINE = { name: 'Endocrine', genes: ['Ins2', 'Gcg', 'Sst', 'Ppy', 'Ghrl', 'Pyy', 'Chga', 'Iapp', 'Pcsk2', 'Neurog3', 'NOTAGENE'] };
const FLAVOURS = ['mean', 'median', 'mean_z', 'module', 'ucell'];

const act = (page, type, params = {}) => page.evaluate(async ([t, p]) => {
  const { outcome, step } = await window._cellucidActions.dispatch(t, p);
  return { outcome, step: step === null ? null : step.id };
}, [type, params]);

/** The computed results mounted now that score `field`, each its id and its flavour. */
const scoresUnder = (page, field) => page.evaluate(key => window._cellucidComputed.value().results
  .filter(result => result.method === 'score-genes' && result.elements.some(element => element.slot === 'obs' && element.key === key))
  .map(result => ({ id: result.id, flavor: result.recipe.params.flavor })), field);

/** What the shown result compared: each group's scores, and the field's values at its cells. */
const compared = page => page.evaluate(async () => {
  const ui = window._comparisonModule.getUI('signature');
  const [set] = ui._lastResult.raw.sets;
  const { values } = await window._comparisonModule.dataLayer.ensureObsFieldLoaded(set.field);
  return {
    field: set.field,
    genes: set.genes,
    unmatched: set.unmatched,
    groups: set.pages.map(group => group.pageName),
    sameAsField: set.pages.every(group => Array.from(group.cellIndices).every((cell, at) => Object.is(group.scores[at], values[cell]))),
    drawn: ui._lastResult.data.length,
  };
});

test('on Pancreas, every flavour scores its set as a computed field the analysis compares; scored again it is kept or replaced, and Undo brings it back', async ({ page }) => {
  skipWithoutSample(test, 'pancreas');
  test.setTimeout(240_000);
  const errors = observeProductErrors(page);
  const opened = await openPancreas(page, 'signature-scores', PANCREAS_CELLS);
  try {
    await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
    const header = page.locator('#analysis-header-signature');
    await header.scrollIntoViewIfNeeded();
    await header.click();
    const panel = page.locator('#analysis-panel-signature');
    await expect(panel).toBeVisible();

    const ids = {};
    for (const method of FLAVOURS) {
      await test.step(`${method}: Run scores the set as a field, compared at each cluster's cells`, async () => {
        await page.evaluate(options => window._comparisonModule.openAnalysis('signature', { options }), { geneSets: [ENDOCRINE], groupBy: 'clusters', method });
        await run(panel);
        await whenActionsDone(page);
        const result = await compared(page);
        expect(result.field).toBe('Endocrine');
        expect(result.unmatched).toEqual(['NOTAGENE']);
        expect(result.groups).toHaveLength(8);
        expect(result.drawn).toBe(8);
        expect(result.sameAsField, 'the plot draws the field\'s values at each group\'s cells').toBe(true);
        // One score under the set's name: this flavour's, the earlier one replaced.
        const scores = await scoresUnder(page, 'Endocrine');
        expect(scores.map(score => score.flavor)).toEqual([method]);
        ids[method] = scores[0].id;
        await expect(resultLine(panel)).toHaveText('10 genes · 1 set');
      });
    }

    let again = 0;
    await test.step('Run again with the same options computes nothing: the field is the one it made', async () => {
      const count = () => page.evaluate(() => window._cellucidHistories.current().active.steps.size);
      const before = await count();
      const { outcome } = await act(page, 'analysis.run', { analysis: 'signature' });
      await whenActionsDone(page);
      expect(outcome.rows).toBe(8);
      expect(await scoresUnder(page, 'Endocrine')).toEqual([{ id: ids.ucell, flavor: 'ucell' }]);
      // No gene score step: the set's score was there.
      const labels = await page.evaluate(from => [...window._cellucidHistories.current().active.steps.values()].slice(from).map(step => step.label), before);
      expect(labels.every(label => !/^Scored/.test(label)), labels.join(' | ')).toBe(true);
      again = (await count()) - before;
    });

    await test.step('Undo of the runs and of the score that replaced the module score brings the module score back', async () => {
      // The run just made (when it was a step), the UCell run, and the UCell score it required.
      for (let undo = 0; undo < again + 2; undo++) expect((await act(page, 'history.undo')).outcome.moved).toBe(true);
      await whenActionsDone(page);
      expect(await scoresUnder(page, 'Endocrine')).toEqual([{ id: ids.module, flavor: 'module' }]);
      // The analysis shows the module score's result again, its plot from the field.
      await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('signature')._lastResult?.raw.method ?? null)).toBe('module');
      expect((await compared(page)).sameAsField).toBe(true);
    });

    await test.step('the field is one of the cells\' fields: it colors them', async () => {
      await act(page, 'color.by', { field: { source: 'obs', key: 'Endocrine' } });
      expect(await page.evaluate(() => window._cellucidState.getActiveField()?.key)).toBe('Endocrine');
    });
    expect(errors).toEqual([]);
  } finally {
    await opened.close();
  }
});
