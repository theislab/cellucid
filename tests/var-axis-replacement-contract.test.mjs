/**
 * Replacing the var axis (`state/managers/var-axis.js`), the gene list a data
 * mapping's gene names and expression matrix name, on a real DataState with a
 * kept view:
 * - a view colored by a gene keeps it by name, at its new position, with its
 *   filter, and shows the new values;
 * - a gene missing from the new list is dropped and reported, and that view
 *   loses its gene coloring;
 * - obs state, the cell mask and the highlight are untouched;
 * - on the same var axis a gene is its position (another name for the same
 *   column), and when the matrix is the same its values are carried;
 * - rollback restores the previous list and coloring exactly.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DataState } from '../assets/js/app/state/core/data-state.js';
import { createInMemoryDimensionManager } from '../assets/js/data/dimension-manager.js';
import { RAW_VALUES } from '../assets/js/data/expression-transform.js';
import { settle } from './helpers/virtual-time.mjs';

const N = 4;

function geneField(key, index) {
  return {
    key,
    kind: 'continuous',
    path: `var/${index}`,
  };
}

function geneList(keys) {
  return { n_points: N, fields: keys.map(geneField) };
}

function loaderFor(valuesByKey, reads) {
  return async field => {
    reads.push(field.key);
    return { loaded: true, values: Float32Array.from(valuesByKey[field.key]) };
  };
}

async function makeState() {
  const state = new DataState(null, null);
  state.viewer = new Proxy({ getViewLayout: () => ({ mode: 'grid' }) }, {
    get(target, property) {
      return Object.hasOwn(target, property) ? target[property] : () => {};
    },
  });
  state.pointCount = N;
  state.dimensionManager = createInMemoryDimensionManager({
    positions: new Float32Array(N * 2),
    dimension: 2,
  });
  state.activeDimensionLevel = 2;
  state.colorsArray = new Uint8Array(N * 4);
  state.categoryTransparency = new Uint8Array(N).fill(1);
  state.cellVisibilityMask = Uint8Array.from([1, 1, 0, 1]);
  state.obsData = {
    fields: [{
      key: 'leiden',
      kind: 'category',
      categories: ['a', 'b'],
      codes: Uint16Array.from([0, 1, 0, 1]),
      centroidsByLayout: new Map(),
      loaded: true,
    }],
  };
  const reads = [];
  state.setVarFieldLoader(loaderFor({
    A: [1, 2, 3, 4],
    B: [10, 20, 30, 40],
    C: [5, 6, 7, 8],
  }, reads));
  state.initVarData(geneList(['A', 'B', 'C']));
  state._resetViewContexts();

  // The live view is colored by B with a filter; a kept view by C.
  await state.ensureVarFieldLoaded(1, { silent: true });
  state.varData.fields[1]._continuousFilter = { min: 15, max: 35 };
  state.varData.fields[1]._useLogScale = true;
  state.setActiveVarField(1);
  state.createViewFromSource('live', 'snap_1');
  state.dimensionManager.copyViewLayout('live', 'snap_1');
  state.setActiveView('snap_1');
  await state.ensureVarFieldLoaded(2, { silent: true });
  state.setActiveVarField(2);
  state.setActiveView('live');
  reads.length = 0;
  return { state, reads };
}

const activeGene = (state, viewId) => {
  const view = viewId === state.activeViewId ? state : state.viewContexts.get(viewId);
  if (view.activeFieldSource !== 'var') return null;
  const field = view.varData.fields[view.activeVarFieldIndex];
  return { key: field.key, index: view.activeVarFieldIndex, values: [...field.values], field };
};

test('views keep their genes by name on a new gene list, with their filters', async () => {
  const { state, reads } = await makeState();
  const mask = state.cellVisibilityMask;
  const events = [];
  state.on('var-axis:changed', payload => events.push(payload));

  const nextReads = [];
  const step = await state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(['C', 'B', 'D']),
    varFieldLoader: loaderFor({ B: [11, 21, 31, 41], C: [50, 60, 70, 80], D: [0, 0, 0, 1] }, nextReads),
    sameAxis: false,
    sameMatrix: false,
  });
  // Staging read the two genes the views are colored by, and changed nothing.
  assert.deepEqual(nextReads.sort(), ['B', 'C']);
  assert.deepEqual(step.dropped, []);
  assert.equal(activeGene(state, 'live').key, 'B');
  assert.equal(activeGene(state, 'live').index, 1);
  assert.equal(state.getVarAxisGeneration(), 0);

  step.commit();
  assert.deepEqual(reads, []);
  const live = activeGene(state, 'live');
  assert.equal(live.key, 'B');
  assert.equal(live.index, 1);
  assert.deepEqual(live.values, [11, 21, 31, 41]);
  assert.deepEqual(live.field._continuousFilter, { min: 15, max: 35 });
  assert.equal(live.field._useLogScale, true);
  const kept = activeGene(state, 'snap_1');
  assert.equal(kept.key, 'C');
  assert.equal(kept.index, 0);
  assert.deepEqual(kept.values, [50, 60, 70, 80]);
  // Genes nobody is colored by are not read; they load on demand.
  assert.equal(state.varData.fields[2].key, 'D');
  assert.equal(state.varData.fields[2].loaded, false);
  // Cells belong to cells: the mask and the obs field are untouched.
  assert.equal(state.cellVisibilityMask, mask);
  assert.deepEqual([...state.obsData.fields[0].codes], [0, 1, 0, 1]);
  assert.equal(state.activeViewId, 'live');
  assert.equal(state.getVarAxisGeneration(), 1);
  assert.equal(state.getVarAxisGeneCount(), 3);
  assert.deepEqual(events, [{ generation: 1 }]);
});

test('a gene missing from the new list is dropped, and that view loses its gene coloring', async () => {
  const { state } = await makeState();
  const step = await state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(['B', 'D']),
    varFieldLoader: loaderFor({ B: [1, 1, 1, 1], D: [2, 2, 2, 2] }, []),
    sameAxis: false,
    sameMatrix: false,
  });
  // No new value of B lies within its filter, 15 to 35.
  assert.deepEqual(step.dropped, [
    { gene: 'B', lost: ['filter'], why: 'values' },
    { gene: 'C', lost: ['coloring'], why: 'not-listed' },
  ]);
  step.commit();
  assert.equal(activeGene(state, 'live').key, 'B');
  assert.equal(activeGene(state, 'live').index, 0);
  assert.equal(activeGene(state, 'snap_1'), null);
  assert.equal(state.viewContexts.get('snap_1').activeFieldSource, null);
  assert.equal(state.activeViewId, 'live');
});

test('a copy of a gene keeps its views and its choices, with the gene\'s new values, wherever its gene is on the new list', async () => {
  const { state } = await makeState();
  // The live view is colored by a copy of B, the kept view by a copy of that copy, which it filters by, too.
  const first = await state.duplicateField('var', 1, { newKey: 'My B' });
  await state.ensureVarFieldLoaded(first.newFieldIndex, { silent: true });
  state.varData.fields[first.newFieldIndex]._colormapId = 'magma';
  state.setActiveVarField(first.newFieldIndex);
  state.setActiveView('snap_1');
  const at = state.varData.fields.findIndex(field => field.key === 'My B');
  const second = await state.duplicateField('var', at, { newKey: 'My B again' });
  await state.ensureVarFieldLoaded(second.newFieldIndex, { silent: true });
  state.varData.fields[second.newFieldIndex]._continuousFilter = { min: 15, max: 35 };
  state.setActiveVarField(second.newFieldIndex);
  state.setActiveView('live');

  const replace = (keys, values) => state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(keys), varFieldLoader: loaderFor(values, []), sameAxis: false, sameMatrix: false });
  const step = await replace(['C', 'D', 'B'], { B: [11, 21, 31, 41], C: [5, 6, 7, 8], D: [0, 0, 0, 1] });
  assert.deepEqual(step.dropped, []);
  step.commit();
  const live = activeGene(state, 'live');
  assert.deepEqual([live.key, live.values, live.field._colormapId], ['My B', [11, 21, 31, 41], 'magma']);
  const kept = activeGene(state, 'snap_1');
  assert.deepEqual([kept.key, kept.values, kept.field._continuousFilter], ['My B again', [11, 21, 31, 41], { min: 15, max: 35 }]);

  // Its gene is not on the next list: each copy says so by its own name.
  const gone = await replace(['C'], { C: [5, 6, 7, 8] });
  assert.deepEqual(gone.dropped, [
    { gene: 'B', lost: ['filter'], why: 'not-listed' },
    { gene: 'My B', lost: ['coloring', 'filter'], why: 'not-listed' },
    { gene: 'My B again', lost: ['coloring', 'filter'], why: 'not-listed' },
  ]);
  gone.commit();
  assert.deepEqual([activeGene(state, 'live'), activeGene(state, 'snap_1')], [null, null]);
});

test('on the same var axis a gene is its position, whatever it is now called', async () => {
  const { state } = await makeState();
  const before = state.varData.fields[1].values;
  const reads = [];
  const step = await state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(['a1', 'b1', 'c1']),
    varFieldLoader: loaderFor({}, reads),
    sameAxis: true,
    sameMatrix: true,
  });
  // Same matrix: B and C are carried by position and nothing is read.
  assert.deepEqual(reads, []);
  assert.deepEqual(step.dropped, []);
  step.commit();
  const live = activeGene(state, 'live');
  assert.equal(live.key, 'b1');
  assert.equal(live.index, 1);
  assert.equal(state.varData.fields[1].values, before);
  assert.deepEqual(live.field._continuousFilter, { min: 15, max: 35 });
  assert.equal(activeGene(state, 'snap_1').key, 'c1');
});

test('the same axis with another matrix keeps positions and reads the new values', async () => {
  const { state } = await makeState();
  const reads = [];
  const step = await state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(['A', 'B', 'C']),
    varFieldLoader: loaderFor({ B: [0, 20, 25, 30], C: [1, 2, 3, 4] }, reads),
    sameAxis: true,
    sameMatrix: false,
  });
  assert.deepEqual(reads.sort(), ['B', 'C']);
  step.commit();
  // The filter is clamped into the new values' range.
  assert.deepEqual(activeGene(state, 'live').field._continuousFilter, { min: 15, max: 30 });
  await assert.rejects(
    state.stageVarAxisReplacement({ transform: RAW_VALUES,
      geneList: geneList(['A']),
      varFieldLoader: loaderFor({}, []),
      sameAxis: false,
      sameMatrix: true,
    }),
    { code: 'gene-axis-twice' }
  );
});

test('rollback restores the previous gene list and every view\'s coloring', async () => {
  const { state } = await makeState();
  const previousFields = state.varData.fields.map(field => field.key);
  const previousLoader = state.varFieldLoader;
  const step = await state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(['B', 'D']),
    varFieldLoader: loaderFor({ B: [9, 9, 9, 9] }, []),
    sameAxis: false,
    sameMatrix: false,
  });
  step.commit();
  step.rollback();
  assert.deepEqual(state.varData.fields.map(field => field.key), previousFields);
  assert.equal(state.varFieldLoader, previousLoader);
  assert.deepEqual(activeGene(state, 'live').values, [10, 20, 30, 40]);
  assert.equal(activeGene(state, 'snap_1').key, 'C');
  assert.equal(state.getVarAxisGeneration(), 0);
  assert.equal(state.activeViewId, 'live');
});

test('an empty gene list needs no loader', async () => {
  const { state } = await makeState();
  const step = await state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: { n_points: N, fields: [] },
    varFieldLoader: null,
    sameAxis: false,
    sameMatrix: false,
  });
  assert.deepEqual(step.dropped.map(({ gene, lost }) => [gene, ...lost]), [['B', 'coloring', 'filter'], ['C', 'coloring']]);
  step.commit();
  assert.equal(state.getVarAxisGeneCount(), 0);
  assert.equal(state.activeFieldSource, null);
  await assert.rejects(
    state.stageVarAxisReplacement({ transform: RAW_VALUES, geneList: geneList(['B']), varFieldLoader: null, sameAxis: false, sameMatrix: false }),
    { code: 'gene-axis-loader' }
  );
});

test('a gene field of a replaced list is located on the list in use: by position on the same axis, by name on another, -1 when gone', async () => {
  const { state } = await makeState();
  const [a, b, c] = state.varData.fields;
  assert.equal(state.locateVarField(b), 1);
  // Another view's fields are of the same genes; a copy is found by what it is, wherever each view lists it.
  const kept = [...state.viewContexts.get('snap_1').varData.fields];
  const locateKept = () => kept.slice(0, 3).map(field => state.locateVarField(field));
  assert.deepEqual(locateKept(), [0, 1, 2]);
  await state.duplicateField('var', 1, { newKey: 'B2' });
  const copy = state.varData.fields[3];
  state.setActiveView('snap_1');
  assert.equal(state.varData.fields[state.locateVarField(copy)].key, 'B2');
  state.setActiveView('live');

  // The same axis under other names (or the same matrix read another way):
  // the same column, whatever it is called now.
  const renamed = await state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(['a1', 'b1', 'c1']),
    varFieldLoader: loaderFor({ a1: [1, 1, 1, 1], b1: [2, 2, 2, 2], c1: [3, 3, 3, 3] }, []),
    sameAxis: true,
    sameMatrix: false,
  });
  renamed.commit();
  assert.deepEqual([a, b, c].map(field => state.locateVarField(field)), [0, 1, 2]);
  assert.deepEqual(locateKept(), [0, 1, 2]);
  assert.equal(state.varData.fields[state.locateVarField(c)].key, 'c1');

  // Another axis: by name, through every replacement since.
  const other = await state.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(['c1', 'x', 'a1']),
    varFieldLoader: loaderFor({ c1: [3, 3, 3, 3], x: [0, 0, 0, 0], a1: [1, 1, 1, 1] }, []),
    sameAxis: false,
    sameMatrix: false,
  });
  other.commit();
  assert.deepEqual([a, b, c].map(field => state.locateVarField(field)), [2, -1, 0]);
  assert.deepEqual(locateKept(), [2, -1, 0]);
  // A field of the list in use is where it is.
  assert.equal(state.locateVarField(state.varData.fields[1]), 1);
});

test('a gene and a field being read are read to their end when another view is selected, once for every view; a gene list replaced ends the read', async () => {
  const { state } = await makeState();
  const link = [];
  const slow = () => new Promise(resolve => { link.push(() => resolve({ loaded: true, values: Float32Array.from([1, 2, 3, 4]) })); });
  state.setVarFieldLoader(slow);
  state.setFieldLoader(slow);
  state._obsFieldDescriptors = Object.freeze([{ key: 'leiden' }, { key: 'score' }]);
  for (const view of [state, state.viewContexts.get('snap_1')]) view.obsData.fields.push({ key: 'score', kind: 'continuous', loaded: false });
  const [gene, score] = [state.varData.fields[0], state.obsData.fields[1]];
  const reading = [state.ensureVarFieldLoaded(0, { silent: true }), state.ensureFieldLoaded(1, { silent: true })];
  await settle();
  assert.equal(link.length, 2);
  state.setActiveView('snap_1');
  for (const answer of link) answer();
  assert.deepEqual(await Promise.all(reading), [gene, score]);
  assert.ok(gene.loaded && score.loaded);
  // The view selected has them without another read.
  await Promise.all([state.ensureVarFieldLoaded(0, { silent: true }), state.ensureFieldLoaded(1, { silent: true })]);
  assert.equal(link.length, 2);

  const { state: other } = await makeState();
  other.setVarFieldLoader(slow);
  const older = other.ensureVarFieldLoaded(0, { silent: true });
  const ended = assert.rejects(older, { name: 'AbortError' });
  await settle();
  assert.equal(link.length, 3);
  other.setActiveView('snap_1');
  const step = await other.stageVarAxisReplacement({ transform: RAW_VALUES,
    geneList: geneList(['A', 'B', 'C']), varFieldLoader: loaderFor({ A: [1, 1, 1, 1], B: [2, 2, 2, 2], C: [3, 3, 3, 3] }, []), sameAxis: true, sameMatrix: false });
  step.commit();
  link[2]();
  await ended;
});

test('a gene or a field with nothing to draw is refused before the active field changes: the view stays what it shows', async () => {
  // Refused only after the active gene was set, the refused gene would stay
  // chosen: the selector would show it, and a later fill of its values would
  // draw it after an error had said it could not be shown.
  const { state } = await makeState();
  const empty = state.varData.fields[0];
  empty.values = new Float32Array(N).fill(Number.NaN);
  empty.loaded = true;
  const shown = { gene: state.activeVarFieldIndex, field: state.activeFieldIndex, source: state.activeFieldSource };
  const colors = state.colorsArray.slice();
  assert.throws(() => state.setActiveVarField(0), { code: 'continuous-payload-empty' });
  assert.deepEqual({ gene: state.activeVarFieldIndex, field: state.activeFieldIndex, source: state.activeFieldSource }, shown);
  assert.deepEqual(state.colorsArray, colors);

  state.obsData.fields.push({ key: 'score', kind: 'continuous', values: new Float32Array(N).fill(Number.NaN), loaded: true });
  assert.throws(() => state.setActiveField(1), { code: 'continuous-payload-empty' });
  assert.deepEqual({ gene: state.activeVarFieldIndex, field: state.activeFieldIndex, source: state.activeFieldSource }, shown);
  assert.deepEqual(state.colorsArray, colors);
});
