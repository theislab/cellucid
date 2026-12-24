/**
 * Progressive analysis (`shared/progressive-cells.js`): a run answers first on
 * a uniform random sample of the open cells (the first cells of their
 * priority order, `data/cell-priority.js`), then on every open cell.
 *
 * - The final result is bit for bit what a single run on every cell gives:
 *   the first pass runs on groups of its own, so it shares no cache entry with
 *   the full pass, and takes of each page its cells in the priority prefix.
 * - The first pass is taken only when the recorded cost says it pays.
 * - A form analysis draws the first pass, says which cells it used, refines
 *   in place, keeps the first pass (saying so) when the refinement is
 *   canceled, and skips a first pass the sample cannot carry.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AnalysisCostModel,
  FIRST_ANSWER_TARGET_MS,
  createCellSample,
  describeCellsUsed,
  firstPassSize,
  getAnalysisCostModel,
  runProgressively,
} from '../assets/js/app/analysis/shared/progressive-cells.js';
import { describeGeneSampleUse } from '../assets/js/app/analysis/shared/open-cell-choice.js';
import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { formatCount } from '../assets/js/utils/format-units.js';
import { computeStats } from '../assets/js/app/analysis/shared/number-utils.js';
import { runStatisticalTests } from '../assets/js/app/analysis/stats/statistical-tests.js';
import { histogramSamples } from '../assets/js/app/analysis/plots/plotly-histogram-bins.js';
import { pageGroupsOf } from '../assets/js/app/analysis/data/page-groups.js';
import { holdCells } from '../assets/js/app/analysis/shared/held-cells.js';
import { DEFAULT_CELL_PRIORITY, OPEN_ORDER_PRIORITY, priorityPrefix } from '../assets/js/data/cell-priority.js';
import { priorityOrderOf } from './helpers/priority-order.mjs';
import { FormBasedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/base/form-based-analysis.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { SamplesUI } from '../assets/js/app/analysis/ui/analysis-types/samples-ui.js';
import { QuickInsights } from '../assets/js/app/analysis/ui/analysis-types/quick-insights-ui.js';
import { runLineParts, runLineWords } from '../assets/js/app/ui/components/run-line.js';
import { defineOptions } from '../assets/js/app/analysis/options/option-schema.js';
import { noticeCards } from './helpers/recorded-notices.mjs';
import { awaitWithSignal } from '../assets/js/utils/abort.js';
import { runForm } from './helpers/run-form.mjs';

globalThis.HTMLElement ??= class HTMLElement {};

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function page(id, cellIndices) {
  return {
    id,
    name: `Page ${id}`,
    highlightedGroups: [{ id: `${id}-g`, type: 'lasso', label: id, enabled: true, cellIndices, cellCount: cellIndices.length }],
  };
}

/** A data layer over `n` cells: a continuous field and two pages. */
function makeLayer(n, priority, seed = 5) {
  const random = lcg(seed);
  const values = Float32Array.from({ length: n }, (_, i) => (random() < 0.03 ? NaN : Math.fround((i % 3) + random() * 4)));
  const a = [];
  const b = [];
  for (let i = 0; i < n; i++) {
    const r = random();
    if (r < 0.45) a.push(i);
    else if (r < 0.8) b.push(i);
  }
  const colors = { a: '#112233', b: '#445566' };
  const state = {
    pointCount: n,
    cellPriority: priority,
    getHighlightPages: () => [page('a', a), page('b', b)],
    getHighlightPageColor: id => colors[id] ?? null,
    obsData: { fields: [{ key: 'score', kind: 'continuous', loaded: true, values }] },
    varData: { fields: [] },
    ensureFieldLoaded: async () => {},
    ensureVarFieldLoaded: async () => {},
  };
  const layer = new DataLayer(state, { enableNotifications: false, enablePrefetch: false, enableVersionTracking: true });
  return { layer, values, pages: { a, b } };
}

/** The pages' cells a pass takes. */
const groupsOf = (layer, pageIds, sample) => pageGroupsOf(holdCells(layer, { pageIds }).inPass(sample), pageIds);

/** The summary a detailed analysis draws: per-page statistics, tests and histogram bins. */
async function summarise(layer, sample = null) {
  const cellGroups = groupsOf(layer, ['a', 'b'], sample);
  const data = await layer.getDataForPages({ type: 'continuous_obs', variableKey: 'score', cellGroups });
  return {
    cells: data.map(pd => Array.from(pd.cellIndices)),
    stats: data.map(pd => computeStats(pd.values)),
    tests: runStatisticalTests(data.map(pd => ({ pageName: pd.pageName, values: pd.values })), 'continuous_obs'),
    histogram: histogramSamples(data.map(pd => pd.values), 30),
  };
}

test('the first pass is taken when it answers at least twice as soon, and sized to the target', () => {
  // Nothing measured: one run (a first pass of unknown cost could read every gene twice).
  assert.equal(firstPassSize(null, 1_000_000), null);
  assert.equal(firstPassSize(null, 1), null);
  // Fast enough in one run: no first pass.
  assert.equal(firstPassSize({ fixedMs: 10, perCellMs: 1e-4 }, 1_000_000), null);
  // Per-cell work dominates: as many cells as the target allows.
  const perCellMs = 1e-3;
  const m = firstPassSize({ fixedMs: 100, perCellMs }, 10_000_000);
  assert.equal(m, Math.floor((FIRST_ANSWER_TARGET_MS - 100) / perCellMs));
  // The fixed part dominates (genes read whatever the cells): one run.
  assert.equal(firstPassSize({ fixedMs: 30_000, perCellMs: 1e-5 }, 10_000_000), null);
  // A fixed part above the target still leaves a sqrt(n) first pass when cells dominate.
  assert.equal(firstPassSize({ fixedMs: 2_000, perCellMs: 1e-3 }, 10_000_000), Math.ceil(Math.sqrt(10_000_000)));
});

test('the cost model fits its last two passes, a single one\'s reads of whole genes paid once, and survives broken storage', () => {
  const stored = new Map();
  const storage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  const model = new AnalysisCostModel({ storage });
  assert.equal(model.cost('DE'), null);
  model.record('DE', 1_000, 150);
  assert.deepEqual(model.cost('DE'), { fixedMs: 0, perCellMs: 0.15 });
  model.record('DE', 101_000, 1_150);
  const cost = model.cost('DE');
  assert.ok(Math.abs(cost.perCellMs - 0.01) < 1e-12);
  assert.ok(Math.abs(cost.fixedMs - 140) < 1e-9);
  // Kept across visits.
  assert.deepEqual(new AnalysisCostModel({ storage }).cost('DE'), cost);
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };
  const fragile = new AnalysisCostModel({ storage: broken });
  fragile.record('DE', 10, 1);
  assert.deepEqual(fragile.cost('DE'), { fixedMs: 0, perCellMs: 0.1 });
  // One pass of a run that read whole genes: its reads are the part a sample does not shrink, the rest per cell.
  model.record('Marker genes', 500_000, 6_000, 30_000, 4_500);
  assert.deepEqual(model.cost('Marker genes', 30_000), { fixedMs: 4_500, perCellMs: 1_500 / 500_000 });
  assert.equal(firstPassSize(model.cost('Marker genes', 30_000), 500_000), null, 'a first pass would read every gene again: one run');
  assert.deepEqual(new AnalysisCostModel({ storage }).cost('Marker genes', 30_000), { fixedMs: 4_500, perCellMs: 1_500 / 500_000 });
  // Reads overlap what a pass computes, so they are never more than its time.
  model.record('Overlapped', 1_000, 100, 1, 250);
  assert.deepEqual(model.cost('Overlapped'), { fixedMs: 100, perCellMs: 0 });
});

test('a pass is recorded with the time its job read whole genes: a run mostly reading takes no first pass after its first run', async t => {
  const n = 200_000;
  const { layer } = makeLayer(n, DEFAULT_CELL_PRIORITY);
  // The page's clock, which only a pass moves: the time a pass takes is said here, whatever else the machine runs.
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  for (const [kind, readMs, firstPasses] of [['Reads whole genes', 2_400, 0], ['Computes per cell', 300, 1]]) {
    const model = new AnalysisCostModel({ storage: null });
    const job = { readingMs: 0, step() {} };
    const passes = [];
    const run = () => runProgressively({
      kind, units: 3_000, dataLayer: layer, job, isCurrent: () => true, model,
      pass: async sample => {
        // A pass of 3 s whatever its cells, with a read of whole genes under way for `readMs` of them.
        clock += 3_000;
        job.readingMs += readMs;
        passes.push(sample?.m ?? n);
        return sample === null ? 'all' : 'sample';
      },
      onFirstPass: async () => true,
    });
    assert.equal(await run(), 'all');
    assert.deepEqual(passes, [n], `${kind}: nothing measured, one run`);
    assert.deepEqual(model.cost(kind, 3_000), { fixedMs: readMs, perCellMs: (3_000 - readMs) / n }, `${kind}: the pass's reads are its part paid once`);
    // Two runs of one time: whether the next takes a first pass is the reads' share alone.
    passes.length = 0;
    await run();
    assert.equal(passes.length - 1, firstPasses, `${kind}: ${firstPasses} first pass`);
  }
});

test('a cost is known only for the genes it was measured with: a 6-gene run says nothing of a 3,691-gene one', () => {
  const stored = new Map();
  const storage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  const model = new AnalysisCostModel({ storage });
  // The live-agents fixture: 6 genes, 120 cells, 546 ms (a run's start and its first reads, nearly all of it).
  model.record('Differential expression · local-demo', 120, 546, 6);
  assert.deepEqual(model.cost('Differential expression · local-demo', 6), { fixedMs: 0, perCellMs: 546 / 120 });
  // A 3,691-gene run next: nothing recorded for that work, so no estimate scaled per gene (not "about 102 h").
  assert.equal(model.cost('Differential expression · local-demo', 3_691), null);
  assert.equal(model.measuredCells('Differential expression · local-demo', 3_691), null);
  // Its own runs fit its own line; the fixture's pass is kept for the fixture.
  model.record('Differential expression · local-demo', 363, 2_390, 3_691);
  model.record('Differential expression · local-demo', 131_636, 1_009, 3_691);
  const kanemaru = model.cost('Differential expression · local-demo', 3_691);
  assert.equal(kanemaru.perCellMs, 0);
  assert.equal(kanemaru.fixedMs, 2_390);
  assert.equal(model.passCount('Differential expression · local-demo', 3_691), 2);
  assert.equal(model.measuredCells('Differential expression · local-demo', 3_691), 131_636);
  assert.deepEqual(model.cost('Differential expression · local-demo', 6), { fixedMs: 0, perCellMs: 546 / 120 });
  // Kept across visits, each work's passes apart; another source is another kind.
  const again = new AnalysisCostModel({ storage });
  assert.deepEqual(again.cost('Differential expression · local-demo', 3_691), kanemaru);
  assert.deepEqual(again.cost('Differential expression · local-demo', 6), { fixedMs: 0, perCellMs: 546 / 120 });
  assert.equal(model.cost('Differential expression · local-user', 3_691), null);
});

test('a run is estimated from runs over its genes, never grown from one smaller run', () => {
  const n = 131_636;
  const ui = createHarness('Estimate progressive', n, async () => ({ data: { cells: n } }));
  ui.dataLayer.state.varData = { fields: Array.from({ length: 3_691 }, (_, i) => ({ key: `g${i}` })) };
  ui._getRunUnits = () => 3_691;
  ui._options = {};
  const kind = 'Estimate progressive';
  // Nothing measured: no estimate (the agent's permission card says no time).
  assert.equal(ui.estimateRun(), null);
  // Another work's pass (6 genes): still nothing for this one.
  getAnalysisCostModel().record(kind, 120, 546, 6);
  assert.equal(ui.estimateRun(), null);
  // One pass over these genes on fewer cells: how it grows with the cells is unknown.
  getAnalysisCostModel().record(kind, 1_000, 900, 3_691);
  assert.equal(ui.estimateRun(), null);
  // A second pass, on every open cell: the line through both, here that run's own time.
  getAnalysisCostModel().record(kind, n, 1_009, 3_691);
  assert.equal(Math.round(ui.estimateRun().ms), 1_009);
  assert.match(ui.estimateRun().what, /on 131,636 open cells/);
  // One pass alone on as many cells as are open (or more) says its time.
  ui.title = 'Estimate progressive single';
  getAnalysisCostModel().record('Estimate progressive single', n, 1_200, 3_691);
  assert.equal(Math.round(ui.estimateRun().ms), 1_200);
});

for (const [label, priority] of [['ranked', DEFAULT_CELL_PRIORITY], ['open order', OPEN_ORDER_PRIORITY]]) {
  test(`${label}: a first pass takes the cells of each page in the priority prefix`, async () => {
    const n = 30_000;
    const { layer, pages } = makeLayer(n, priority);
    const m = 3_000;
    const sample = createCellSample(layer, n, m);
    const prefix = priorityPrefix(priority, n, m);
    const [a, rest] = groupsOf(layer, ['a', 'restof__a'], sample).groups;
    assert.equal(a.name, 'Page a');
    assert.deepEqual(Array.from(a.cellIndices), pages.a.filter(cell => prefix.has(cell)));
    assert.equal(a.cellIndices.length + rest.cellIndices.length, sample.cells(Uint32Array.from({ length: n }, (_, i) => i)).length);
    assert.ok(rest.cellIndices.every(cell => prefix.has(cell)));
    // ... which are the page's cells among the first cells of the order.
    const order = priorityOrderOf(n, priority);
    const firstCells = new Set(order.subarray(0, prefix.filter(Uint32Array.from({ length: n }, (_, i) => i)).length));
    assert.ok(a.cellIndices.every(cell => firstCells.has(cell)));
    // The masks a field-grouped analysis narrows its scope with.
    const scope = new Uint8Array(n);
    for (const cell of pages.b) scope[cell] = 1;
    const masked = sample.mask(scope);
    for (let cell = 0; cell < n; cell++) assert.equal(masked[cell], scope[cell] === 1 && prefix.has(cell) ? 1 : 0);
    assert.equal(sample.mask(null).reduce((sum, bit) => sum + bit, 0), prefix.filter(Uint32Array.from({ length: n }, (_, i) => i)).length);
  });

  test(`${label}: the refined summary is bit for bit a direct run on every cell`, async () => {
    const n = 40_000;
    const direct = await summarise(makeLayer(n, priority).layer);
    const { layer } = makeLayer(n, priority);
    const model = new AnalysisCostModel({ storage: null });
    // Measured: a slow run, nearly all of it per cell.
    model.record('summary', n, 2_000);
    const firsts = [];
    const result = await runProgressively({
      kind: 'summary',
      dataLayer: layer,
      isCurrent: () => true,
      model,
      pass: sample => summarise(layer, sample),
      onFirstPass: async (first, sample) => { firsts.push({ first, sample }); },
    });
    assert.equal(firsts.length, 1, 'a run measured slow takes a first pass');
    const { first, sample } = firsts[0];
    assert.equal(sample.m, Math.floor(FIRST_ANSWER_TARGET_MS / (2_000 / n)));
    assert.ok(first.cells[0].length < direct.cells[0].length);
    assert.deepStrictEqual(result, direct);
    // The cache now holds both; a direct read of every cell is still the direct one.
    assert.deepStrictEqual(await summarise(layer), direct);
    assert.ok(model.cost('summary') !== null);
  });
}

test('a first pass the sample cannot carry is skipped; a cancel stops both passes', async () => {
  const n = 10_000;
  const { layer } = makeLayer(n, DEFAULT_CELL_PRIORITY);
  const model = new AnalysisCostModel({ storage: null });
  model.record('strict', n, 5_000);
  let calls = 0;
  const result = await runProgressively({
    kind: 'strict', dataLayer: layer, isCurrent: () => true, model,
    pass: async sample => {
      calls += 1;
      if (sample !== null) throw new Error('Each group needs at least 2 cells');
      return 'all';
    },
    onFirstPass: async () => assert.fail('nothing to draw'),
  });
  assert.equal(result, 'all');
  assert.equal(calls, 2);
  const controller = new AbortController();
  controller.abort(new Error('Cancelled'));
  await assert.rejects(runProgressively({
    kind: 'strict', dataLayer: layer, isCurrent: () => true, model,
    job: { signal: controller.signal },
    pass: async () => { throw controller.signal.reason; },
    onFirstPass: async () => {},
  }), /Cancelled/);
});

const SCHEMA = defineOptions({
  id: 'progressive',
  groups: [],
  options: [
    { key: 'size', kind: 'number', label: 'Size', tip: 'analysis-signature', group: 'essentials', default: 1 },
  ],
});

class ProgressiveHarness extends FormBasedAnalysisUI {
  static getRequirements() {
    return { minPages: 0 };
  }

  _getTitle() {
    return this.title;
  }

  _getOptionsSchema() {
    return SCHEMA;
  }

  // Its schema is no analysis's: a result is named as one.
  _analysisName() {
    return 'markers';
  }

  _takesCellSample() {
    return true;
  }

  async _showResult(result) {
    this.renders.push(result.data.cells);
  }
}

function createHarness(title, n, runImpl) {
  const { layer } = makeLayer(n, DEFAULT_CELL_PRIORITY);
  const ui = new ProgressiveHarness({ comparisonModule: {}, dataLayer: layer });
  ui.title = title;
  ui.renders = [];
  ui.used = [];
  ui._notifications = noticeCards({ loading: () => 'p' });
  const button = { disabled: false, textContent: 'Run', dataset: {}, removeAttribute() {}, setAttribute() {} };
  ui._runRow = { button, cells: { set() {} }, line: { say() {}, show() {} } };
  // What the result line says while shown, with the row of its (i) that says the cells used; set to nothing, it is
  // hidden.
  ui._resultLine = {
    root: { hidden: true },
    line: { dataset: {} },
    set: say => {
      ui._resultLine.root.hidden = say === null;
      if (say !== null) ui.used.push({ text: say.text, detail: say.facts.find(fact => fact.label === 'So far' || fact.label === 'Cells')?.value ?? null });
    },
  };
  ui._runAnalysisImpl = runImpl;
  return ui;
}

test('a form analysis draws its first pass, says so, and refines in place to every cell', async () => {
  const n = 1_000_000;
  // Measured: about 2 s on every cell, nearly all of it per cell.
  getAnalysisCostModel().record('Refines in place', n, 2_000);
  const passes = [];
  const ui = createHarness('Refines in place', n, async (_options, _requestId, _job, { sample }) => {
    passes.push(sample);
    return { data: { cells: sample === null ? n : sample.m } };
  });
  await runForm(ui);
  assert.equal(passes.length, 2);
  const m = Math.floor(FIRST_ANSWER_TARGET_MS / (2_000 / n));
  assert.equal(passes[0].m, m);
  assert.equal(passes[1], null);
  assert.deepEqual(ui.renders, [m, n]);
  assert.equal(ui.getLastResult().data.cells, n);
  assert.deepEqual(ui.used[0], describeCellsUsed({ m, n }, n, 'refining'));
  assert.deepEqual(ui.used.at(-1), describeCellsUsed(null, n));
  assert.match(ui.used[0].detail, /uniform sample of 50% of the open cells \(about 500,000 of 1,000,000\); refining/);
  assert.equal(ui._resultLine.line.dataset.cellsUsed, 'all');
});

test('a differential test between samples has one pass on every cell, whatever it costs, and a cost of its own; so has a map of the samples\' genes', async () => {
  const n = 1_000_000;
  // Measured: a test between cells, about 20 s and nearly all of it per cell.
  getAnalysisCostModel().record('Tests either: cells, wilcox', n, 20_000);
  const passes = [];
  const ui = createHarness('Tests either', n, async (options, _requestId, _job, { sample }) => {
    passes.push([options.replicates, sample === null ? n : sample.m]);
    return { data: { cells: sample === null ? n : sample.m } };
  });
  // Differential expression's own rules.
  ui._runComputes = DEAnalysisUI.prototype._runComputes;
  ui._answersOnSample = DEAnalysisUI.prototype._answersOnSample;
  let options = { replicates: 'donor', sampleTest: 'limma-trend' };
  ui._optionsTaken = () => options;
  ui._options = options;
  assert.equal(ui.estimateRun(), null, 'what a test between cells took says nothing of one between samples');
  // Twice: the second run knows what the first took, and takes no first pass either.
  getAnalysisCostModel().record('Tests either: samples, limma-trend', n, 30_000);
  await runForm(ui);
  await runForm(ui);
  assert.deepEqual(passes, [['donor', n], ['donor', n]]);
  assert.deepEqual(ui.renders, [n, n]);
  options = { replicates: '', method: 'wilcox' };
  assert.equal(Math.round(ui.estimateRun().ms), 20_000);
  passes.length = 0;
  await runForm(ui);
  assert.deepEqual(passes, [['', n / 20], ['', n]], 'a test between cells still draws its first pass');
  options = { replicates: '', method: 'ttest' };
  assert.equal(ui.estimateRun(), null, 'nor does one test between cells say what another takes');
  // Samples: a map of the genes sums each sample's counts; the samples' shares of cell types alone read no gene.
  ui._answersOnSample = SamplesUI.prototype._answersOnSample;
  for (const [readsGenes, sizes] of [[true, [n]], [false, [n / 20, n]]]) {
    ui.title = `Maps ${readsGenes}`;
    getAnalysisCostModel().record(`Maps ${readsGenes}: cells, ttest`, n, 20_000);
    ui._readsGenes = () => readsGenes;
    passes.length = 0;
    await runForm(ui);
    assert.deepEqual(passes.map(([, cells]) => cells), sizes);
  }
});

test('a run pressed while the matrices of the file are still read waits for what they hold, then takes what it is computed on', async () => {
  const n = 1_000;
  const known = Promise.withResolvers();
  const ran = [];
  const ui = createHarness('Early run', n, async () => {
    ran.push(ui.dataLayer.state.mappingCompletes());
    return { data: { cells: n } };
  });
  let completing = true;
  Object.assign(ui.dataLayer.state, {
    mappingCompletes: () => completing,
    whenMappingCompleted: signal => awaitWithSignal(known.promise, signal),
  });
  const provenance = ui._currentProvenance.bind(ui);
  const taken = [];
  ui._currentProvenance = (...inputs) => {
    taken.push(completing);
    return provenance(...inputs);
  };
  const running = runForm(ui);
  await new Promise(resolve => { setImmediate(resolve); });
  assert.deepEqual([ran, taken], [[], []], 'nothing is read, or taken of the page, before');
  completing = false;
  known.resolve();
  await running;
  assert.deepEqual([ran, taken[0]], [[false], false]);
  // Canceled while it waits: nothing runs.
  completing = true;
  const never = Promise.withResolvers();
  ui.dataLayer.state.whenMappingCompleted = signal => awaitWithSignal(never.promise, signal);
  const stop = new AbortController();
  const stopped = runForm(ui, { signal: stop.signal });
  await new Promise(resolve => { setImmediate(resolve); });
  stop.abort();
  await stopped;
  assert.equal(ran.length, 1);
});

test('a run an identical one left kept is drawn at once: no first pass, nothing run, no time recorded', async () => {
  const n = 1_000_000;
  getAnalysisCostModel().record('Kept run', n, 2_000);
  const cost = JSON.stringify(getAnalysisCostModel().cost('Kept run', 1));
  const passes = [];
  const ui = createHarness('Kept run', n, async (_options, _requestId, _job, { sample }) => {
    passes.push(sample);
    return { data: { cells: sample === null ? n : sample.m } };
  });
  ui._knownResult = async () => ({ data: { cells: n } });
  await runForm(ui);
  assert.deepEqual(passes, [], 'nothing is run');
  assert.deepEqual(ui.renders, [n], 'the kept result is drawn once');
  assert.equal(ui.getLastResult().data.cells, n);
  assert.deepEqual(ui.used.at(-1), describeCellsUsed(null, n));
  assert.equal(JSON.stringify(getAnalysisCostModel().cost('Kept run', 1)), cost, 'a run that read nothing teaches the cost model nothing');
  // Nothing kept: the first pass, then every cell.
  ui._knownResult = async () => null;
  await runForm(ui);
  assert.equal(passes.length, 2);
  assert.equal(passes[1], null);
});

test('a refinement that is cancelled leaves the first pass on screen, saying it is one', async () => {
  const n = 1_000_000;
  getAnalysisCostModel().record('Cancelled refinement', n, 2_000);
  const ui = createHarness('Cancelled refinement', n, async (_options, _requestId, job, { sample }) => {
    if (sample === null) {
      job.cancel();
      throw job.signal.reason ?? new Error('Cancelled');
    }
    return { data: { cells: sample.m } };
  });
  await runForm(ui);
  assert.equal(ui.renders.length, 1);
  assert.deepEqual(ui.used.at(-1), describeCellsUsed({ m: Math.floor(FIRST_ANSWER_TARGET_MS / (2_000 / n)), n }, n, 'stopped'));
  assert.match(ui.used.at(-1).detail, /Stopped before every cell/);
  assert.equal(ui._resultLine.line.dataset.cellsUsed, 'sample');
});

test('a panel that draws by itself says the first pass on screen before the step that refines it, and before that this was canceled', () => {
  const n = 1_000_000;
  const sample = { m: 10_000, n };
  const { layer } = makeLayer(n, DEFAULT_CELL_PRIORITY);
  const ui = new QuickInsights({ container: null, dataLayer: layer });
  let said = null;
  ui._resultLine = { root: {}, line: { dataset: {} }, set: say => { said = say; } };
  const parts = runLineParts({ doing: 'Drawing the plot', percent: null, remainingMs: null });
  const running = { state: 'running', title: 'Quick insights', parts, rows: [{ label: 'Step', value: 'Drawing the plot' }] };
  const reads = () => ({ text: said.text, press: said.press?.label ?? null, rows: said.facts.map(({ label }) => label) });
  const firstPass = state => describeCellsUsed(sample, n, state).text;

  ui._sayRun(running);
  assert.deepEqual(reads(), { text: runLineWords(parts), press: 'Cancel', rows: ['Step'] });
  ui._showCellsUsed(sample, n, 'refining');
  assert.deepEqual(reads(), { text: firstPass('refining'), press: 'Cancel', rows: ['Step', 'So far'] });
  assert.equal(said.announced, null, 'what is announced is what the line says');

  // Overtaken by another run, it is refined no more: that run's step is said, as over any result it takes the place of.
  ui._beginUpdateIntent();
  assert.deepEqual(reads(), { text: runLineWords(parts), press: 'Cancel', rows: ['Step', 'So far'] });
  assert.equal(said.facts.at(-1).value, describeCellsUsed(sample, n, 'stopped').detail);

  ui._sayRun({ state: 'cancelled', words: ['Canceled after 3 s'], tone: 'muted', sentence: 'Nothing was kept.' });
  assert.deepEqual(reads(), { text: firstPass('stopped'), press: 'Draw again', rows: ['Canceled', 'So far'] });
  ui._sayRun({ state: 'failed', words: ['Reading failed'], tone: 'danger', sentence: 'The file could not be read.' });
  assert.deepEqual(reads(), { text: ['Reading failed'], press: 'Draw again', rows: ['Failed', 'So far'] });
});

test('a first pass is said once its plot stands: a panel closed meanwhile refines all the same, and opened in the middle it says which cells it shows', async () => {
  const n = 1_000_000;
  const closedHarness = title => {
    getAnalysisCostModel().record(title, n, 2_000);
    const refine = Promise.withResolvers();
    const refining = Promise.withResolvers();
    const place = Promise.withResolvers();
    const ui = createHarness(title, n, async (_options, _requestId, _job, { sample }) => {
      if (sample === null) {
        refining.resolve();
        await refine.promise;
      }
      return { plotType: 'composition-bars', data: { cells: sample === null ? n : sample.m } };
    });
    ui._resultContainer = { classList: { add() {}, remove() {}, toggle() {} } };
    ui._previewHostFor = () => ({});
    ui._showResult = (result, requestId) => ui._renderPreviewPlot({ result, requestId, containerId: 'closed' });
    let latest = 0;
    ui._plotPanel = {
      async render({ isCurrent, onWaiting, drawing }) {
        const mine = ++latest;
        onWaiting();
        await place.promise;
        if (mine !== latest || !isCurrent()) return null;
        ui.renders.push(drawing.pageData.cells);
        return {};
      },
    };
    return { ui, refine, refining, place };
  };

  const closed = closedHarness('Closed while it refines');
  closed.refine.resolve();
  await runForm(closed.ui);
  assert.equal(closed.ui.getLastResult().data.cells, n);
  assert.deepEqual(closed.ui.used.at(-1), describeCellsUsed(null, n));
  closed.place.resolve();
  await new Promise(resolve => { setImmediate(resolve); });
  assert.deepEqual(closed.ui.renders, [n], 'only the result is drawn');

  const { ui, refine, refining, place } = closedHarness('Opened while it refines');
  const run = runForm(ui);
  await refining.promise;
  assert.deepEqual([ui.renders, ui.used], [[], []], 'nothing is on screen, and nothing is said of it');
  place.resolve();
  await new Promise(resolve => { setImmediate(resolve); });
  const m = Math.floor(FIRST_ANSWER_TARGET_MS / (2_000 / n));
  assert.deepEqual(ui.renders, [m]);
  assert.deepEqual(ui.used.at(-1), describeCellsUsed({ m, n }, n, 'refining'));
  refine.resolve();
  await run;
  assert.deepEqual(ui.renders, [m, n]);
  assert.deepEqual(ui.used.at(-1), describeCellsUsed(null, n));
});

// Differential expression on an atlas whose genes were read for 6,320 of its
// 584,944 cells does not say "Every cell: computed on all cells of its
// groups" above "Genes read for 6,320 of 584,944 cells" while it compares
// 108 vs 94 cells.
test('a result read on a gene sample says it used each group\'s cells among it, never every cell', async () => {
  const n = 584_944;
  const genes = { cells: 6_320, of: n, groups: [{ name: 'A', used: 108, of: 10_234 }, { name: 'B', used: 94, of: 9_503 }] };
  const ui = createHarness('Gene sample line', n, async () => ({ data: { cells: n, geneSample: genes } }));
  ui.dataLayer.state.getGeneSample = () => genes;
  await runForm(ui);
  // Neither the line nor its (i) says "every cell": the cells used are said by the gene sample
  // (`describeGeneSampleUse`), which this page, with no cell identity, has no line for.
  assert.equal(ui._resultLine.root.hidden, true);
  assert.deepEqual(ui.used.filter(said => said.text === describeCellsUsed(null, n).text || said.detail !== null), []);
  assert.equal(ui._resultLine.line.dataset.cellsUsed, 'genes');
  const note = describeGeneSampleUse(genes);
  assert.equal(note.text, 'Genes read for 6.3K of 585K cells');
  assert.match(note.detail, /^Genes are read for 6,320 of the 584,944 open cells, .* among them: 202 of its groups' 19,737 cells \(A: 108 of 10,234; B: 94 of 9,503\)\. .*Session › Subsampling: Genes read for, then run it again\.$/);
  // Discarded: the line goes, and the next result on every cell says so.
  ui._showCellsUsed(null);
  ui._showCellChoice(null);
  assert.equal(ui._resultLine.root.hidden, true);
  ui._showCellsUsed(null, n, null, true);
  ui._showCellChoice(null);
  assert.deepEqual(ui.used.at(-1), describeCellsUsed(null, n));
  assert.equal(ui._resultLine.line.dataset.cellsUsed, 'all');
});

test('the cells-used line: every cell, a gene sample, and a first pass on either, in a few words with the counts behind its (i)', () => {
  const n = 1_000_000;
  const genes = { cells: 40_000, of: n, groups: [] };
  const every = describeCellsUsed(null, n);
  assert.match(every.detail, /\(1,000,000 open cells\)/);
  assert.equal(describeCellsUsed(null, n, null, genes), null, 'the gene sample\'s own line says it');
  const first = { m: 10_000, n };
  const refining = describeCellsUsed(first, n, 'refining');
  assert.match(refining.detail, /uniform sample of 1% of the open cells \(about 10,000 of 1,000,000\); refining on every cell\.$/);
  assert.match(describeCellsUsed(first, n, 'refining', genes).detail, /; refining on the cells genes are read for\.$/);
  assert.match(describeCellsUsed(first, n, 'stopped', genes).detail, /\. Stopped before the cells genes are read for; run again for all of them\.$/);
  // The line holds no count: the open cells and the sample's are in the detail only, so its length does not grow
  // with the data (a browser walk holds it to one line at the narrowest panel).
  for (const said of [every, refining, describeCellsUsed(first, n, 'stopped'), describeCellsUsed(first, n)]) {
    for (const count of [n, first.m]) assert.ok(!said.text.includes(formatCount(count)), said.text);
  }
});
