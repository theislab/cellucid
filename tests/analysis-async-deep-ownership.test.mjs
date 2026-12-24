import assert from 'node:assert/strict';
import test from 'node:test';

import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { CancellableJob } from '../assets/js/app/jobs/cancellable-job.js';
import { pagesCompared } from './helpers/held-cells.mjs';

function deferred() {
  let reject;
  let resolve;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    reject = rejectPromise;
    resolve = resolvePromise;
  });
  return { promise, reject, resolve };
}

async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function pageData(pageId, values = [1, 2, 3], variableInfo = { name: 'v', kind: 'continuous' }) {
  return {
    pageId,
    pageName: `Page ${pageId}`,
    variableInfo,
    values: Float32Array.from(values),
    cellIndices: Uint32Array.from(values, (_value, index) => index),
    cellCount: values.length,
  };
}

/** A job as an analysis UI starts one, without a notification center or log. */
function quietJob(title) {
  return new CancellableJob({
    title,
    readKind: 'analysis',
    notifyAfterMs: Infinity,
    notifications: { error() {}, dismiss() {} },
    log: { subscribe: () => () => {} },
  });
}

/** A page a correlation is of, as a group of its cells (`analysis/data/page-groups.js`). */

/** A read that stops when its signal aborts, as the data layer's do. */
function readUntilAborted(signal, reads) {
  reads.push(signal);
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

test('a cancelled correlation job stops its reads and the run publishes nothing', async () => {
  const reads = [];
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis.dataLayer = {
    getDataForPages(options) {
      return readUntilAborted(options.signal, reads);
    },
  };
  analysis._computeManager = null;

  let current = true;
  const job = quietJob('Correlation');
  const run = analysis.correlationAnalysis({
    varX: { type: 'continuous_obs', key: 'x' },
    varY: { type: 'continuous_obs', key: 'y' },
    pages: pagesCompared('page-A'),
    job,
    isCurrent: () => current,
    registerInvalidationCleanup() {},
  });

  await waitFor(() => reads.length === 2, 'both variables to be read');
  assert.ok(reads.every(signal => signal === job.signal), 'the reads are the job\'s');
  assert.equal(job.stepText, 'Reading the variables');
  current = false;
  job.cancel();
  assert.equal(await run, null, 'a cancelled run settles as nothing, never as a failure');
  assert.equal(job.state, 'cancelled');
});

test('correlation snapshots variable records and its pages before its first await', async () => {
  const gate = deferred();
  const requests = [];
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis.dataLayer = {
    getDataForPages(request) {
      requests.push(request);
      return gate.promise.then(() => {
        const values = request.variableKey === 'color'
          ? ['A', 'B', 'A']
          : [1, 2, 3];
        return [pageData(request.cellGroups.groups[0].id, values, { name: request.variableKey, kind: 'continuous' })];
      });
    },
  };
  analysis._computeManager = {
    async init() {},
    async execute() {
      return {
        correlation: 1,
        pValue: 0,
        sampleSize: 3,
      };
    },
  };

  const varX = { type: 'continuous_obs', key: 'x' };
  const varY = { type: 'continuous_obs', key: 'y' };
  const colorBy = { type: 'categorical_obs', key: 'color' };
  const pages = pagesCompared('page-original');
  const run = analysis.correlationAnalysis({
    varX,
    varY,
    colorBy,
    pages,
    method: 'pearson',
  });

  varX.key = 'x-mutated';
  varY.key = 'y-mutated';
  colorBy.key = 'color-mutated';
  gate.resolve();

  const [result] = await run;

  assert.equal(requests.length, 3);
  for (const request of requests) assert.deepEqual(request.cellGroups.groups.map(page => page.id), ['page-original']);
  assert.equal(result.pageId, 'page-original');
  assert.equal(result.xVariable, 'x');
  assert.equal(result.yVariable, 'y');
  assert.equal(result.xLabel, 'x');
  assert.equal(result.yLabel, 'y');
  assert.equal(result.colorVariable, 'color');
});

function createDEMembershipProbe(indicesByPage) {
  const calls = {
    computeManager: 0,
    expressionRead: 0,
  };
  const computeProbe = new Error('compute manager reached');
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis.dataLayer = {
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    // Genes are read for every open cell (no gene sample).
    geneCellsOf: async () => null, geneCellsNow: () => null,
    matrixHoldsCounts: () => false,
    expressionTransformOf: () => ({ normalize: false, log1p: false }),
    runValues: async () => ({ transform: { normalize: false, log1p: false }, sizes: null, key: 'raw', record: null }),
    async getGeneKeys() { return this.getAvailableVariables('gene_expression').map(gene => gene.key); },
    state: { pointCount: 6 },
    getAvailableVariables() {
      return [{ key: 'Gene A', name: 'Gene A' }];
    },
    getPageInfo(pageId) {
      return { id: pageId, name: `Page ${pageId}` };
    },
    getCellIndicesForPage(pageId) {
      return indicesByPage[pageId];
    },
    async readGeneColumn() {
      calls.expressionRead += 1;
      throw new Error('gene expression read reached');
    },
  };
  analysis._getComputeManager = async () => {
    calls.computeManager += 1;
    throw computeProbe;
  };
  return { analysis, calls, computeProbe };
}

test('DE rejects overlapping explicit memberships before gene expression or worker access', async () => {
  const { analysis, calls } = createDEMembershipProbe({
    'page-A': Uint32Array.of(0, 1, 2),
    'page-B': Uint32Array.of(2, 3, 4),
  });

  const error = await analysis.differentialExpression({
    groupA: { name: 'A', cells: Uint32Array.of(0, 1, 2) },
    groupB: { name: 'B', cells: Uint32Array.of(2, 3, 4) },
    geneList: ['Gene A'],
    method: 'wilcox',
    minCells: 2,
  }).then(
    () => null,
    failure => failure,
  );

  assert.equal(error?.code, 'de-groups-share-cells');
  assert.equal(calls.expressionRead, 0);
  assert.equal(calls.computeManager, 0);
});

test('DE accepts a group versus its exact complement', async () => {
  const { analysis, calls, computeProbe } = createDEMembershipProbe({});

  await assert.rejects(
    analysis.differentialExpression({
      groupA: { name: 'A', cells: Uint32Array.of(0, 1, 2) },
      groupB: { name: 'Rest of A', cells: Uint32Array.of(3, 4, 5) },
      geneList: ['Gene A'],
      method: 'wilcox',
      minCells: 2,
    }),
    error => error === computeProbe,
  );
  assert.equal(calls.expressionRead, 0);
  assert.equal(calls.computeManager, 1);
});

