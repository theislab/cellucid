/**
 * Every box and violin hands Plotly the calcdata entry its raw-value box calc
 * would build (assets/js/app/analysis/plots/plotly-box-statistics.js). The
 * browser spec tests/browser/analysis-box-statistics-identity.spec.mjs proves
 * the drawn box is Plotly's own raw-value box; this file pins the arithmetic it
 * relies on and what each trace carries.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COINCIDENT_OUTLIER_COPIES,
  plotlyBoxCalc,
  plotlyBoxPointRecords
} from '../assets/js/app/analysis/plots/plotly-box-statistics.js';
import { PlotFactory } from '../assets/js/app/analysis/plots/plot-factory.js';

/** Plotly 2.27.0 Lib.interp, Lib.findBin, Lib.mean, Lib.stdev and box calc, transcribed. */
function plotlyRawBox(values) {
  const C = values.map(v => ({ v })).sort((a, b) => a.v - b.v).map(p => p.v);
  const P = C.length;
  const interp = (t, e) => {
    e = e * t.length - 0.5;
    if (e < 0) return t[0];
    if (e > t.length - 1) return t[t.length - 1];
    const r = e % 1;
    return r * t[Math.ceil(e)] + (1 - r) * t[Math.floor(e)];
  };
  const findBin = (t, e, r) => {
    let h = 0, p = e.length, d = 0;
    const v = p > 1 ? (e[p - 1] - e[0]) / (p - 1) : 1;
    const o = v >= 0 ? (r ? (a, b) => a < b : (a, b) => a <= b) : (r ? (a, b) => a >= b : (a, b) => a > b);
    t += v * 1e-9 * (r ? -1 : 1) * (v >= 0 ? 1 : -1);
    while (h < p && d++ < 100) {
      const a = Math.floor((h + p) / 2);
      if (o(e[a], t)) h = a + 1; else p = a;
    }
    return h - 1;
  };
  const aggSum = (f, data) => { let r = 0; for (const x of data) r = f(+r, +x); return r; };
  const mean = aggSum((a, b) => a + b, C) / P;
  const squares = aggSum((a, b) => a + Math.pow(b - mean, 2), C);
  const sd = Math.sqrt(squares / P);
  const sampleSd = Math.sqrt(squares / (P - 1 || P));
  const med = interp(C, 0.5);
  const q1 = interp(C, 0.25);
  const q3 = interp(C, 0.75);
  const lf = Math.min(q1, C[Math.min(findBin(2.5 * q1 - 1.5 * q3, C, true) + 1, P - 1)]);
  const uf = Math.max(q3, C[Math.max(findBin(2.5 * q3 - 1.5 * q1, C), 0)]);
  const notch = 1.57 * (q3 - q1) / Math.sqrt(P);
  return {
    C, min: C[0], max: C[P - 1], med, q1, q3, mean, sd, sampleSd, lf, uf,
    lo: 4 * q1 - 3 * q3, uo: 4 * q3 - 3 * q1, ln: med - notch, un: med + notch
  };
}

/** Each run of equal values cut to its first `COINCIDENT_OUTLIER_COPIES` copies. */
function cappedRuns(sortedValues) {
  const kept = [];
  let run = 0;
  for (let i = 0; i < sortedValues.length; i++) {
    run = i > 0 && sortedValues[i] === sortedValues[i - 1] ? run + 1 : 0;
    if (run < COINCIDENT_OUTLIER_COPIES) kept.push(sortedValues[i]);
  }
  return kept;
}

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

test('a box calc is bit-identical to Plotly raw-value box calc', () => {
  const random = lcg(41);
  const samples = [
    [5],
    [2, -7],
    Array.from({ length: 999 }, () => Math.fround(random() * 10 - 3)),
    Array.from({ length: 5000 }, () => (random() < 0.7 ? 0 : Math.fround(Math.round(random() * 254) / 37))),
    Array.from({ length: 3001 }, (_, i) => (i % 3 === 0 ? -0 : i % 3 === 1 ? 0 : random() - 0.5)),
    Array.from({ length: 400 }, () => Math.exp(random() * 20)),
    // Every expressing cell an outlier, in runs far longer than the drawn copies.
    Array.from({ length: 40_000 }, () => (random() < 0.85 ? 0 : Math.fround(Math.round(random() * 12) / 4))),
    // Over the radix sort's length, with negative values and both zeros.
    Float32Array.from({ length: 140_000 }, (_, i) => (i % 97 === 0 ? -0 : Math.fround(random() * 40 - 20))),
  ];
  for (const values of samples) {
    const { sorted, box } = plotlyBoxCalc(values);
    const theirs = plotlyRawBox(Array.from(values));
    assert.equal(sorted.length, theirs.C.length);
    for (let i = 0; i < theirs.C.length; i++) {
      assert.ok(Object.is(sorted[i], theirs.C[i]), `sorted[${i}]`);
    }
    for (const key of ['min', 'max', 'med', 'q1', 'q3', 'mean', 'sd', 'sampleSd', 'lf', 'uf', 'lo', 'uo', 'ln', 'un']) {
      assert.ok(Object.is(box[key], theirs[key]), `${key}: ${box[key]} vs ${theirs[key]}`);
    }
    // The outliers' records: positions in the values the trace carries.
    const records = plotlyBoxPointRecords({ sorted, box }, 'outliers');
    const outsideFences = theirs.C.flatMap((v, i) => (v < theirs.lf || v > theirs.uf ? [{ v, i }] : []));
    const kept = cappedRuns(outsideFences.map(({ v }) => v));
    assert.deepEqual(records.map(({ v }) => v), kept);
    for (const { v, i } of records) assert.ok(Object.is(sorted[i], v));
    // Every value, and none: no records (the point layer reads the values).
    assert.deepEqual(plotlyBoxPointRecords({ sorted, box }, 'all'), []);
    assert.deepEqual(plotlyBoxPointRecords({ sorted, box }, 'none'), []);
  }
  assert.throws(() => plotlyBoxCalc([]), /at least one value/);
});

test('signed zeros keep their input order, as a stable comparator sort leaves them', () => {
  const { sorted } = plotlyBoxCalc([0, -1, -0, 0, 2, -0]);
  assert.deepEqual(Array.from(sorted, v => Object.is(v, -0) ? '-0' : String(v)), ['-1', '0', '-0', '0', '-0', '2']);
});

test('every box and violin carries its entry, the values in Plotly order at the page name, and only the drawn records', () => {
  const pd = { pageName: 'P', values: Float32Array.from([0, 0, 1, 2, 3, 40, -30]) };
  const boxCalc = plotlyBoxCalc(pd.values);
  const build = (type, options, kde = null) => PlotFactory.buildDistributionTrace({ type, pd, color: '#123456', options, boxCalc, kde });
  for (const [type, options, drawn] of [
    ['box', { showPoints: 'outliers' }, [-30, 40]],
    ['box', { showPoints: 'outliers', notched: true }, [-30, 40]],
    ['box', { showPoints: 'none' }, []],
    ['box', { showPoints: 'all' }, []],
    ['violin', { showPoints: 'outliers' }, [-30, 40]],
    ['violin', { showPoints: 'none' }, []],
  ]) {
    const label = `${type} ${JSON.stringify(options)}`;
    const trace = build(type, options);
    assert.equal(trace.q1, undefined, `${label}: no precomputed-statistics arrays`);
    assert.equal(trace.y, boxCalc.sorted, `${label}: the values in Plotly order`);
    assert.equal(trace.x0, 'P', `${label}: placed at its page name once`);
    assert.equal('x' in trace, false, `${label}: no per-value position array`);
    assert.equal(trace._precomputedBox.sorted, boxCalc.sorted);
    assert.equal(trace._precomputedBox.box, boxCalc.box);
    assert.deepEqual(trace._precomputedBox.pts.map(({ v }) => v), drawn, label);
  }
  // Each trace gets records of its own: Plotly writes drawing state onto them.
  assert.notEqual(build('box', { showPoints: 'outliers' })._precomputedBox.pts[0], build('box', { showPoints: 'outliers' })._precomputedBox.pts[0]);
  const horizontal = build('box', { showPoints: 'outliers', orientation: 'horizontal' });
  assert.equal(horizontal.x, boxCalc.sorted);
  assert.equal(horizontal.y0, 'P');
  assert.equal('y' in horizontal, false);
  const kde = { bandwidth: 1, count: 7, t: new Float64Array(2), v: new Float64Array(2) };
  assert.equal(build('violin', {}, kde)._precomputedKDE, kde);
  assert.equal('_precomputedKDE' in build('violin', {}), false);
  assert.throws(() => PlotFactory.buildDistributionTrace({ type: 'box', pd, color: '#123456', options: {} }), /box calc/);
});
