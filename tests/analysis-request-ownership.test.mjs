/**
 * A form analysis publishes only its newest run: an older completion or
 * failure never renders, an invalidated render is never adopted, the Run
 * button follows the newest run, and a highlight change marks a shown result
 * stale rather than discarding or re-running it
 * (`ui/analysis-types/base/form-based-analysis.js`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { FormBasedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/base/form-based-analysis.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { defineOptions } from '../assets/js/app/analysis/options/option-schema.js';
import { noticeCards } from './helpers/recorded-notices.mjs';
import { runForm } from './helpers/run-form.mjs';

globalThis.HTMLElement ??= class HTMLElement {};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

/** What a run is of is taken: it computes. */
const turn = () => new Promise(resolve => { setImmediate(resolve); });

const SCHEMA = defineOptions({
  id: 'manual',
  groups: [],
  options: [
    { key: 'size', kind: 'number', label: 'Size', tip: 'analysis-signature', group: 'essentials', default: 1 },
  ],
});

class ManualFormHarness extends FormBasedAnalysisUI {
  static getRequirements() {
    return { minPages: 0 };
  }

  _getTitle() {
    return 'Manual';
  }

  _getOptionsSchema() {
    return SCHEMA;
  }

  /** Its schema is no analysis's: a result is named as one. */
  _analysisName() {
    return 'markers';
  }

  async _showResult(result) {
    this.renders.push(result.data.owner);
  }
}

function createHarness(pending) {
  const ui = new ManualFormHarness({ comparisonModule: {}, dataLayer: { state: { pointCount: 3 } } });
  ui.renders = [];
  ui._notifications = noticeCards({ loading: () => 'manual' });
  const button = { disabled: false, textContent: 'Run', dataset: {}, removeAttribute() {}, setAttribute() {} };
  ui._runRow = { button, cells: { set() {} }, line: { say() {}, show() {} } };
  ui._runAnalysisImpl = () => pending.shift().promise;
  return { ui, button };
}

test('only the newest of two runs publishes, whichever completes first', async () => {
  const older = deferred();
  const newer = deferred();
  const { ui } = createHarness([older, newer]);
  const olderRun = runForm(ui);
  const newerRun = runForm(ui);
  older.resolve({ data: { owner: 'older' } });
  await olderRun;
  assert.deepEqual(ui.renders, [], 'an older completion never renders');
  assert.equal(ui.isLoading(), true, 'and does not end the newer run');
  newer.resolve({ data: { owner: 'newer' } });
  await newerRun;
  assert.deepEqual(ui.renders, ['newer']);
  assert.equal(ui.getLastResult().data.owner, 'newer');
  assert.equal(ui.isLoading(), false);
});

test('an older run\'s failure is not published', async () => {
  const older = deferred();
  const newer = deferred();
  const { ui } = createHarness([older, newer]);
  const olderRun = runForm(ui);
  await turn();
  const olderJob = ui._shownJob;
  const newerRun = runForm(ui);
  older.reject(new Error('older failure'));
  await olderRun;
  assert.notEqual(olderJob.state, 'failed', 'a superseded run is cancelled, never failed');
  newer.resolve({ data: { owner: 'newer' } });
  await newerRun;
  assert.deepEqual(ui.renders, ['newer']);
});

test('a run that still waits for names leaves the one before it in place: its failure is said', async () => {
  const older = deferred();
  const newer = deferred();
  const names = deferred();
  const { ui } = createHarness([older, newer]);
  const olderRun = runForm(ui);
  await turn();
  const olderJob = ui._shownJob;
  let naming = { key: 'size', read: names.promise };
  ui._optionsForm = { naming: () => naming, refused: () => null };
  const newerRun = runForm(ui);
  await turn();
  older.reject(new Error('older failure'));
  await olderRun;
  assert.equal(olderJob.state, 'failed', 'nothing had taken its place');
  naming = null;
  names.resolve();
  newer.resolve({ data: { owner: 'newer' } });
  await newerRun;
  assert.deepEqual(ui.renders, ['newer']);
  assert.equal(ui.isLoading(), false);
});

test('an invalidated render is never adopted as the result', async () => {
  const run = deferred();
  const renderStarted = deferred();
  const renderSettlement = deferred();
  const { ui } = createHarness([run]);
  ui._showResult = async () => {
    renderStarted.resolve();
    await renderSettlement.promise;
  };
  const running = runForm(ui);
  run.resolve({ data: { owner: 'older' } });
  await renderStarted.promise;
  ui._invalidateAnalysisRequest();
  renderSettlement.resolve();
  await running;
  assert.equal(ui.getLastResult(), null);
  assert.equal(ui._currentPageData, null);
  assert.equal(ui.isLoading(), false);
});

test('invalidating a run frees Run at once and cancels its job', async () => {
  const run = deferred();
  const { ui, button } = createHarness([run]);
  const running = runForm(ui);
  await turn();
  assert.equal(button.disabled, true);
  const job = ui._shownJob;
  ui._invalidateAnalysisRequest();
  assert.equal(button.disabled, false);
  assert.equal(job.state, 'cancelled');
  assert.equal(job.signal.aborted, true);
  run.reject(new Error('stale failure'));
  await running;
  assert.equal(job.state, 'cancelled', 'a stale failure never turns a cancel into a failure');
  assert.equal(ui.getLastResult(), null);
});

test('Run is free once the newest run has ended, whatever an older one still does', async () => {
  const older = deferred();
  const newer = deferred();
  const { ui, button } = createHarness([older, newer]);
  const olderRun = runForm(ui);
  const newerRun = runForm(ui);
  newer.resolve({ data: { owner: 'newer' } });
  await newerRun;
  assert.equal(button.disabled, false);
  older.resolve({ data: { owner: 'older' } });
  await olderRun;
  assert.equal(ui.getLastResult().data.owner, 'newer');
  assert.equal(button.disabled, false);
});

test('a highlight change marks a shown result stale; it neither discards nor re-runs it', async () => {
  const run = deferred();
  const { ui } = createHarness([run]);
  // The result's page: a change of its cells is a change of the result's input.
  const page = { id: 'page_1', name: 'Page 1', highlightedGroups: [{ id: 'g', enabled: true, cellIndices: Uint32Array.of(0, 1) }] };
  ui.dataLayer = {
    state: { pointCount: 3, getHighlightPages: () => [page], getHighlightedCellCountForPage: () => 2 }, getPages: () => [page],
    getPageCells: () => [{ pageId: 'page_1', pageName: 'Page 1', cellIndices: page.highlightedGroups[0].cellIndices }],
  };
  ui._comparedPages = () => ['page_1'];
  ui._updatePageSelectorCounts = () => {};
  run.resolve({ data: { owner: 'shown' } });
  await runForm(ui);
  assert.deepEqual(await ui.getChanges(), []);
  page.highlightedGroups = [{ id: 'g', enabled: true, cellIndices: Uint32Array.of(0, 1, 2) }];
  ui.onHighlightChanged();
  assert.equal(ui.getLastResult().data.owner, 'shown');
  assert.deepEqual(await ui.getChanges(), ['The cells of Page 1 changed since this result.']);
  assert.deepEqual(ui.renders, ['shown']);
});

test('differential expression stops before testing when its owner is stale', async () => {
  const analysis = new MultiVariableAnalysis({
    state: { pointCount: 10 },
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    // Genes are read for every open cell (no gene sample).
    geneCellsOf: async () => null, geneCellsNow: () => null,
    matrixHoldsCounts: () => false,
    expressionTransformOf: () => ({ normalize: false, log1p: false }),
    runValues: async () => ({ transform: { normalize: false, log1p: false }, sizes: null, key: 'raw', record: null }),
    async getGeneKeys() { return this.getAvailableVariables('gene_expression').map(gene => gene.key); },
    getAvailableVariables: () => [{ key: 'G' }],
  });
  analysis._getComputeManager = async () => {
    throw new Error('a stale run reached the compute threads');
  };
  const result = await analysis.differentialExpression({
    groupA: { name: 'A', cells: Uint32Array.of(0, 1, 2) },
    groupB: { name: 'B', cells: Uint32Array.of(5, 6, 7) },
    method: 'wilcox',
    isCurrent: () => false,
    registerInvalidationCleanup() {},
  });
  assert.equal(result, null);
});
