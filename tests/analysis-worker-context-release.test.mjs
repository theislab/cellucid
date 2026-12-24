/**
 * A run that leaves state in the analysis workers releases it however the
 * run ends: a marker context a worker keeps for a run is dropped on its
 * clear. And a context broadcast that is canceled while in flight leaves the
 * context in the workers that already took it, so its clear is owed from the
 * moment the broadcast is sent (DE, pseudobulk DE, the dot plot: the
 * broadcast sits inside the try whose finally clears it).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createWorkerTasks } from '../assets/js/app/analysis/operations/worker-tasks.js';

test('the worker answers MARKERS_CLEAR_CONTEXT by dropping its context', () => {
  const { runTask } = createWorkerTasks();
  assert.deepEqual(runTask('MARKERS_CLEAR_CONTEXT', {}), { released: false });
  runTask('MARKERS_SET_CONTEXT', { codes: new Uint8Array([0, 1, 1, 0]), codeToGroupIndex: new Int32Array([0, 1]), groupCount: 2, tested: new Uint8Array([1, 1]), reference: -1 });
  assert.deepEqual(runTask('MARKERS_CLEAR_CONTEXT', {}), { released: true });
  assert.deepEqual(runTask('MARKERS_CLEAR_CONTEXT', {}), { released: false });
  assert.throws(() => runTask('MARKERS_COMPUTE_GENES', { columns: [new Float32Array(4)] }), { code: 'marker-context-not-set' });
  // Each worker has its own: another worker's contexts are not this one's.
  const other = createWorkerTasks();
  runTask('MARKERS_SET_CONTEXT', { codes: new Uint8Array([0, 1]), codeToGroupIndex: new Int32Array([0, 1]), groupCount: 2, tested: new Uint8Array([1, 1]), reference: -1 });
  assert.deepEqual(other.runTask('MARKERS_CLEAR_CONTEXT', {}), { released: false });
});

test('every context broadcast is sent inside the try whose finally clears it', () => {
  const files = [
    '../assets/js/app/analysis/stats/summed-genes.js',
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
  // Differential expression by subset and by column, the sums of samples, and the dot plot.
  assert.equal(checked, 4);
});
