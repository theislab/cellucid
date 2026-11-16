/**
 * A run that leaves state in the analysis workers releases it however the
 * run ends. A UCell signature run keeps each worker's ranks of its range of
 * cells (about 18 bytes a cell per set gene: 1.8 GB at 2M cells and 50
 * genes); were the context released only by UCELL_FINISH, a run that was
 * canceled, superseded or failed before it would leave that memory in every
 * worker until the next UCell run. And a context broadcast that is canceled
 * while in flight leaves the context in the workers that already took it, so
 * its clear is owed from the moment the broadcast is sent (DE, pseudobulk DE,
 * the dot plot: the broadcast sits inside the try whose finally clears it).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { getWorkerPool } from '../assets/js/app/worker-pool/worker-pool.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { createWorkerTasks } from '../assets/js/app/analysis/operations/worker-tasks.js';

async function withPatchedWorkerPool(overrides, callback) {
  const pool = getWorkerPool();
  const previous = new Map();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, Object.getOwnPropertyDescriptor(pool, key));
    Object.defineProperty(pool, key, { configurable: true, writable: true, value });
  }
  try {
    return await callback(pool);
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor === undefined) delete pool[key];
      else Object.defineProperty(pool, key, descriptor);
    }
  }
}

function ucellRun() {
  const pointCount = 6;
  const dataLayer = {
    state: { pointCount },
    getAvailableVariables: () => [{ key: 'A' }, { key: 'B' }],
    async readGeneColumns(genes) {
      return genes.map(() => new Float32Array(pointCount).fill(1));
    },
  };
  return {
    analysis: new MultiVariableAnalysis(dataLayer),
    args: {
      sets: [{ name: 'set', genes: ['A', 'B'] }],
      pages: [{ pageId: 'p', pageName: 'P', cellIndices: Uint32Array.of(0, 1, 2) }],
      maxRank: 10,
      job: null,
      registerInvalidationCleanup: () => {},
    },
  };
}

test('a UCell run superseded after its contexts are set releases them in every worker', async () => {
  const { analysis, args } = ucellRun();
  const sent = [];
  let current = true;
  await withPatchedWorkerPool({
    async init() { return true; },
    getStats() { return { poolSize: 2 }; },
    async executeOnWorker(worker, type) {
      sent.push(`${type}@${worker}`);
      // Another run (or dataset) supersedes this one once its contexts are set.
      if (type === 'UCELL_SET_CONTEXT') current = false;
      return { cells: 3 };
    },
  }, async () => {
    const result = await analysis._ucellScores({ ...args, isCurrent: () => current });
    assert.equal(result, null);
  });
  assert.deepEqual(sent, [
    'UCELL_SET_CONTEXT@0', 'UCELL_SET_CONTEXT@1',
    'UCELL_CLEAR@0', 'UCELL_CLEAR@1',
  ]);
});

test('a UCell run that fails releases the contexts it set', async () => {
  const { analysis, args } = ucellRun();
  const sent = [];
  const failure = new Error('worker exploded');
  await withPatchedWorkerPool({
    async init() { return true; },
    getStats() { return { poolSize: 2 }; },
    async executeOnWorker(worker, type) {
      sent.push(`${type}@${worker}`);
      if (type === 'UCELL_SET_CONTEXT' && worker === 1) throw failure;
      return { cells: 3 };
    },
  }, async () => {
    await assert.rejects(analysis._ucellScores({ ...args, isCurrent: () => true }), error => error === failure);
  });
  assert.deepEqual(sent.filter(item => item.startsWith('UCELL_CLEAR')), ['UCELL_CLEAR@0', 'UCELL_CLEAR@1']);
});

test('the worker answers UCELL_CLEAR and MARKERS_CLEAR_CONTEXT by dropping its context', () => {
  const { runTask } = createWorkerTasks();
  assert.deepEqual(runTask('UCELL_CLEAR', {}), { released: false }, 'nothing held yet');
  runTask('UCELL_SET_CONTEXT', { cellCount: 3, setGeneCount: 2, geneCount: 5, sets: [[0, 1]], maxRank: 5 });
  assert.deepEqual(runTask('UCELL_CLEAR', {}), { released: true });
  assert.deepEqual(runTask('UCELL_CLEAR', {}), { released: false }, 'dropped');
  assert.throws(() => runTask('UCELL_FINISH', {}), /no UCell context is held/);

  assert.deepEqual(runTask('MARKERS_CLEAR_CONTEXT', {}), { released: false });
  runTask('MARKERS_SET_CONTEXT', { codes: new Uint8Array([0, 1, 1, 0]), codeToGroupIndex: new Int32Array([0, 1]), groupCount: 2, tested: new Uint8Array([1, 1]), reference: -1 });
  assert.deepEqual(runTask('MARKERS_CLEAR_CONTEXT', {}), { released: true });
  assert.deepEqual(runTask('MARKERS_CLEAR_CONTEXT', {}), { released: false });
  assert.throws(() => runTask('MARKERS_COMPUTE_GENES', { columns: [new Float32Array(4)] }), /marker context not set/);
  // Each worker has its own: another worker's contexts are not this one's.
  const other = createWorkerTasks();
  runTask('MARKERS_SET_CONTEXT', { codes: new Uint8Array([0, 1]), codeToGroupIndex: new Int32Array([0, 1]), groupCount: 2, tested: new Uint8Array([1, 1]), reference: -1 });
  assert.deepEqual(other.runTask('MARKERS_CLEAR_CONTEXT', {}), { released: false });
});

test('every context broadcast is sent inside the try whose finally clears it', () => {
  const files = [
    '../assets/js/app/analysis/stats/multi-variable-analysis.js',
    '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js',
  ];
  let checked = 0;
  for (const file of files) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const match of source.matchAll(/await computeManager\.broadcast\(\s*OperationType\.(\w+_SET_CONTEXT|SET_TWO_GROUP_CONTEXT)/g)) {
      const before = source.slice(Math.max(0, match.index - 400), match.index);
      assert.match(before, /try \{\s*$/, `${file}: ${match[1]} is sent inside its try`);
      checked++;
    }
  }
  // Differential expression by subset, by column and by sample (pseudobulk), and the dot plot.
  assert.equal(checked, 4);
});
