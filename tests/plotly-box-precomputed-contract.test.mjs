/**
 * The precomputed box calc of Cellucid's Plotly (`_precomputedBox`;
 * `scripts/plotly-patches/precomputed-box.mjs`), which every box and violin
 * trace takes: run in its module's scope, with Plotly's Lib, Axes and
 * localizer stood in for by recorders, on the entry the app builds
 * (plotly-box-statistics.js). The entry it returns must be the fields
 * Plotly's raw box calc sets, from the entry given: the statistics, the
 * points drawn, the autorange and the hover labels.
 * tests/browser/analysis-box-statistics-identity.spec.mjs and
 * tests/browser/analysis-violin-precomputed-identity.spec.mjs compare the two
 * calcs' output in each engine.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plotlyBoxCalc } from '../assets/js/app/analysis/plots/plotly-box-statistics.js';
import { PRECOMPUTED_BOX } from '../scripts/plotly-patches/precomputed-box.mjs';

/** The calc with recorders for what it calls of Plotly: `o` its Lib, `i` its Axes, `l` its localizer. */
function precomputedBox() {
  const calls = { distinctVals: [], findExtremes: [], tagSelected: [] };
  const Lib = {
    distinctVals(values, axis) {
      calls.distinctVals.push({ values, axis });
      return { vals: values.slice(), minDiff: 0.8 };
    },
    identity: value => value,
    isArrayOrTypedArray: value => Array.isArray(value) || ArrayBuffer.isView(value),
    tagSelected(points, trace, index) {
      calls.tagSelected.push({ points, trace, index });
    },
  };
  const Axes = {
    findExtremes(axis, values, options) {
      calls.findExtremes.push({ axis, values, options });
      return { axis: axis._id, values };
    },
  };
  const localize = (graph, text) => `${graph.locale}:${text}`;
  const calc = new Function('o', 'i', 'l', `${PRECOMPUTED_BOX};return cellucidPrecomputedBox;`)(Lib, Axes, localize);
  return { calc, calls };
}

/** A full trace as Plotly's box calc sees it, its input the trace the app builds. */
function fullTrace(values, { points = 'outliers', layer = false, ...rest } = {}) {
  const boxCalc = plotlyBoxCalc(values);
  const input = {
    _precomputedBox: { sorted: boxCalc.sorted, box: boxCalc.box },
    ...(layer ? { _cellucidPointLayer: {} } : {}),
  };
  return {
    boxCalc,
    trace: {
      _input: input, x0: 'page A', boxpoints: points, sdmultiple: 1, notched: false, _extremes: {}, _length: values.length,
      ...rest,
    },
  };
}

const VALUES = [5, 1, 2, 2, 3, 40, 2.5, -30, 4, 3.5, 2, 1.5];
const graph = { locale: 'en' };
const valueAxis = { _id: 'y' };
const positionAxis = { type: 'category', d2c: (value, _, calendar) => `${value}@${calendar}` };

test('the entry is the given statistics at the trace\'s position, with the points it draws', () => {
  const { calc, calls } = precomputedBox();
  const { boxCalc, trace } = fullTrace(VALUES, { sdmultiple: 2, xcalendar: 'gregorian' });
  const counts = { 'x-key': 3 };
  const result = calc(graph, trace, valueAxis, 'y', positionAxis, 'x', counts, 'x-key');
  assert.equal(result.length, 1);
  const [entry] = result;
  const { box, sorted } = boxCalc;
  // The position is the trace's `x0` in the position axis's coordinates.
  assert.deepEqual(calls.distinctVals, [{ values: ['page A@gregorian'], axis: positionAxis }]);
  assert.equal(entry.pos, 'page A@gregorian');
  assert.equal(entry.x, 'page A@gregorian');
  // The values, ascending, are the value letter's and the violin's (`_vals`).
  assert.equal(entry.y, sorted);
  assert.equal(entry._vals, sorted);
  for (const field of ['min', 'max', 'mean', 'med', 'q1', 'q3', 'lf', 'uf', 'lo', 'uo', 'ln', 'un']) {
    assert.equal(entry[field], box[field], field);
  }
  // Plotly multiplies the deviation by the trace's sdmultiple, as the raw
  // calc does; a violin's bandwidth takes the sample deviation.
  assert.equal(entry.sd, box.sd * 2);
  assert.equal(entry._sampleSd, box.sampleSd);
  // The points drawn are the outliers the entry places, a record each, made by this calc.
  assert.ok(entry.pts.length > 0);
  assert.deepEqual(entry.pts, Array.from(box.outliers, i => ({ v: sorted[i], i })));
  assert.deepEqual(entry.pts2, entry.pts.filter(point => point.v < box.lf || point.v > box.uf));
  assert.equal(entry.pts2.length, entry.pts.length);
  // The raw calc's autorange: the values the extremes reduce to.
  assert.deepEqual(calls.findExtremes, [{ axis: valueAxis, values: box.extremes, options: { padded: true } }]);
  assert.deepEqual(trace._extremes, { y: { axis: 'y', values: box.extremes } });
  // The calcdata's shared record, and the next box's count.
  assert.deepEqual({ ...entry.t, labels: undefined }, { num: 3, dPos: 0.4, posLetter: 'x', valLetter: 'y', labels: undefined });
  assert.equal(counts['x-key'], 4);
  assert.deepEqual(entry.t.labels, {
    med: 'en:median:', min: 'en:min:', q1: 'en:q1:', q3: 'en:q3:', max: 'en:max:', mean: 'en:mean:',
    lf: 'en:lower fence:', uf: 'en:upper fence:',
  });
  assert.equal(entry._cellucidVals, undefined);
  assert.equal(calls.tagSelected.length, 0);
});

test('a notched box spans its autorange over the notch too', () => {
  const { calc, calls } = precomputedBox();
  const { boxCalc, trace } = fullTrace(VALUES, { notched: true });
  calc(graph, trace, valueAxis, 'y', positionAxis, 'x', { k: 0 }, 'k');
  const { box } = boxCalc;
  assert.deepEqual(calls.findExtremes[0].values, [...box.extremes, box.ln, box.un]);
});

test('a horizontal trace has its letters swapped, and a multicategory axis is indexed', () => {
  const { calc, calls } = precomputedBox();
  const { boxCalc, trace } = fullTrace(VALUES, { x0: undefined, y0: ['group', 'page A'] });
  const axis = { type: 'multicategory', r2c_just_indices: value => `indices of ${value.join('/')}` };
  const [entry] = calc(graph, trace, { _id: 'x' }, 'x', axis, 'y', { k: 0 }, 'k');
  assert.deepEqual(calls.distinctVals[0].values, ['indices of group/page A']);
  assert.equal(entry.y, 'indices of group/page A');
  assert.equal(entry.x, boxCalc.sorted);
  assert.equal(entry.t.posLetter, 'y');
  assert.equal(entry.t.valLetter, 'x');
});

test('the mean\'s label names the deviation and its multiple when the box shows it', () => {
  const { calc } = precomputedBox();
  const { trace } = fullTrace(VALUES, { boxmean: 'sd', sdmultiple: 3 });
  const [entry] = calc(graph, trace, valueAxis, 'y', positionAxis, 'x', { k: 0 }, 'k');
  assert.equal(entry.t.labels.mean, 'en:mean ± 3σ:');
  const plain = fullTrace(VALUES, { boxmean: 'sd' }).trace;
  assert.equal(calc(graph, plain, valueAxis, 'y', positionAxis, 'x', { k: 0 }, 'k')[0].t.labels.mean, 'en:mean ± σ:');
});

test('each calc makes the records of its own outliers, and none for every value or no points', () => {
  const { calc } = precomputedBox();
  const { trace } = fullTrace(VALUES);
  const run = () => calc(graph, trace, valueAxis, 'y', positionAxis, 'x', { k: 0 }, 'k')[0].pts;
  // Plotly writes each drawing's state onto its records: a copy of the plot (an image) draws records of its own.
  const [first, second] = [run(), run()];
  assert.deepEqual(first, second);
  assert.notEqual(first[0], second[0]);
  for (const points of ['all', false]) {
    const { trace: other } = fullTrace(VALUES, { points });
    assert.deepEqual(calc(graph, other, valueAxis, 'y', positionAxis, 'x', { k: 0 }, 'k')[0].pts, []);
  }
});

test('every value drawn by the point layer rides as the ascending values, and only then', () => {
  const { calc } = precomputedBox();
  const all = fullTrace(VALUES, { points: 'all', layer: true });
  const [entry] = calc(graph, all.trace, valueAxis, 'y', positionAxis, 'x', { k: 0 }, 'k');
  assert.equal(entry._cellucidVals, all.boxCalc.sorted);
  assert.deepEqual(entry.pts2, []);
  // Without the layer, or drawing only the outliers, the records are the points.
  for (const options of [{ points: 'all' }, { points: 'outliers', layer: true }]) {
    const { trace } = fullTrace(VALUES, options);
    assert.equal(calc(graph, trace, valueAxis, 'y', positionAxis, 'x', { k: 0 }, 'k')[0]._cellucidVals, undefined);
  }
});

test('selected points are tagged by their place among the points drawn', () => {
  const { calc, calls } = precomputedBox();
  const { trace } = fullTrace(VALUES, { selectedpoints: [0, 5] });
  const [entry] = calc(graph, trace, valueAxis, 'y', positionAxis, 'x', { k: 0 }, 'k');
  assert.equal(calls.tagSelected.length, 1);
  const { points, index } = calls.tagSelected[0];
  assert.equal(points, entry.pts);
  assert.deepEqual(index, Object.fromEntries(entry.pts.map((point, k) => [point.i, k])));
});
