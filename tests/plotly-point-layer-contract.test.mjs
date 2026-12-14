/**
 * The point layer's side of Cellucid's Plotly (`_cellucidPointLayer`;
 * `scripts/plotly-patches/point-layer.mjs`): box and violin points, and a
 * scatter trace's markers, are handed to the layer instead of becoming SVG
 * paths; hover reads the positions the layer lays out (point-layout.js
 * mirrors Plotly's point loop, which the patch requires unchanged), and a
 * scatter whose layer drew its markers from their values asks the layer for
 * the hovered marker. The patch's functions run here in their module's
 * scope; tests/browser/analysis-point-layer-identity.spec.mjs compares the
 * positions and the hover with Plotly's SVG points in each engine.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plotlyPseudoRandom } from '../assets/js/app/analysis/plots/point-layout.js';
import {
  CLOSEST,
  NEAREST_POINT,
  POINT_LAYER,
  UPSTREAM_PSEUDO_RANDOM,
} from '../scripts/plotly-patches/point-layer.mjs';

const compile = (text, name) => new Function(`${text};return ${name};`)();
const nearestPoint = compile(NEAREST_POINT, 'cellucidNearestPoint');
const pointLayer = compile(POINT_LAYER, 'cellucidPointLayer');
const closest = compile(CLOSEST, 'cellucidClosest');

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** An axis whose calcdata-to-pixel map is linear or log10, either way round. */
function axis(type, offset, scale) {
  const c2p = type === 'log'
    ? value => (value > 0 ? offset + scale * Math.log10(value) : NaN)
    : value => offset + scale * value;
  return { type, c2p };
}

/**
 * Upstream's hover over a box's points: every point, by its hover distance,
 * the last of equals winning.
 */
function everyPoint(entry, trace, xa, ya, px, py, distance) {
  const vertical = trace.orientation !== 'h';
  const mrc = (trace.marker.size || 6) / 2;
  const reach = Math.max(3, mrc);
  let best = distance;
  let found = -1;
  for (let m = 0; m < entry._cellucidVals.length; m++) {
    const x = vertical ? entry._cellucidPos[m] : entry._cellucidVals[m];
    const y = vertical ? entry._cellucidVals[m] : entry._cellucidPos[m];
    const dx = Math.max(Math.abs(xa.c2p(x) - px) - reach, 1 - 3 / reach);
    const dy = Math.max(Math.abs(ya.c2p(y) - py) - reach, 1 - 3 / reach);
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d <= best) {
      best = d;
      found = m;
    }
  }
  return found < 0 ? null : { distance: best, index: found };
}

test('hover finds the point upstream\'s loop over every point finds', () => {
  const random = lcg(19);
  let compared = 0;
  let found = 0;
  for (const orientation of ['v', 'h']) {
    for (const valueType of ['linear', 'log']) {
      for (const valueScale of [-40, 25]) {
        // Values with ties (quantized) and, on a log axis, some not positive.
        const count = 400;
        const vals = new Float64Array(count);
        for (let k = 0; k < count; k++) vals[k] = Math.round((random() * 12 - (valueType === 'log' ? 2 : 6)) * 4) / 4;
        vals.sort();
        const pos = new Float64Array(count);
        for (let k = 0; k < count; k++) pos[k] = 2 + (random() - 0.5) * 0.6;
        const entry = { _cellucidVals: vals, _cellucidPos: pos };
        const trace = { orientation, marker: { size: random() < 0.5 ? 8 : undefined } };
        const valueAxis = axis(valueType, 300, valueScale);
        const positionAxis = axis('linear', 10, 90);
        const [xa, ya] = orientation === 'h' ? [valueAxis, positionAxis] : [positionAxis, valueAxis];
        for (let probe = 0; probe < 300; probe++) {
          const px = xa.c2p(orientation === 'h' ? vals[Math.floor(random() * count)] : 2) + (random() - 0.5) * 40;
          const py = ya.c2p(orientation === 'h' ? 2 : vals[Math.floor(random() * count)]) + (random() - 0.5) * 40;
          for (const distance of [2, 20, 200]) {
            const expected = everyPoint(entry, trace, xa, ya, px, py, distance);
            const actual = nearestPoint(entry, trace, xa, ya, px, py, distance);
            compared++;
            if (expected === null) {
              assert.equal(actual, null);
              continue;
            }
            found++;
            const k = expected.index;
            assert.equal(actual.distance, expected.distance);
            const value = vals[k];
            assert.deepEqual(actual.point, {
              v: value, i: k, mrc: (trace.marker.size || 6) / 2,
              x: orientation === 'h' ? value : pos[k], y: orientation === 'h' ? pos[k] : value,
            });
          }
        }
      }
    }
  }
  // Both answers are taken: a point in reach, and none.
  assert.ok(found > compared / 4 && found < compared, `${found} of ${compared}`);
});

test('a box\'s points are handed to the layer with everything the point loop reads', () => {
  const drawn = [];
  const layer = { draw: (element, args) => drawn.push({ element, args }) };
  const trace = { _input: { _cellucidPointLayer: layer }, jitter: 0.3, pointpos: -1.5 };
  const box = { bPos: 0.1, bdPos: 0.35 };
  const xa = { name: 'x' };
  const ya = { name: 'y' };
  const stats = { min: 1, max: 9, q1: 3, q3: 7, lf: 1, uf: 9, lo: -9, uo: 19, pos: 2 };
  const layout = { ...stats, jitter: 0.3, pointpos: -1.5, bPos: 0.1, bdPos: 0.35 };

  // The points it draws as records: their values become one array.
  const records = [{ v: -4, i: 0 }, { v: 12, i: 7 }];
  const outliers = { ...stats, pts2: records };
  assert.equal(pointLayer('group 1', outliers, trace, box, xa, ya, 'outliers', 5), 2);
  assert.equal(drawn[0].element, 'group 1');
  const first = drawn[0].args;
  assert.deepEqual(Object.keys(first).sort(), ['cd', 'layout', 'records', 'trace', 'vals', 'xa', 'ya']);
  assert.equal(first.cd, outliers);
  assert.equal(first.trace, trace);
  assert.equal(first.xa, xa);
  assert.equal(first.ya, ya);
  assert.equal(first.records, records);
  assert.deepEqual(first.vals, new Float64Array([-4, 12]));
  assert.deepEqual(first.layout, { ...layout, mode: 'outliers', drawsBefore: 5 });

  // Every value, kept as the ascending values: no records.
  const vals = new Float64Array([1, 2, 2, 9]);
  const all = { ...stats, pts2: [], _cellucidVals: vals };
  assert.equal(pointLayer('group 2', all, trace, box, xa, ya, 'all', 7), 4);
  const second = drawn[1].args;
  assert.equal(second.records, null);
  assert.equal(second.vals, vals);
  assert.deepEqual(second.layout, { ...layout, mode: 'all', drawsBefore: 7 });
});

test('a scatter marker drawn from its values is hovered by asking the layer', () => {
  const asked = [];
  const point = { i: 41, x: 1, y: 2 };
  const trace = {
    _cellucidNearest: (px, py, distance, mode) => {
      asked.push([px, py, distance, mode]);
      return px > 0 ? { point, distance: 3.5 } : null;
    },
  };
  const hover = { distance: 20, index: 0 };
  closest(trace, 10, 12, 'closest', hover);
  assert.deepEqual(asked, [[10, 12, 20, 'closest']]);
  assert.deepEqual(hover, { distance: 3.5, index: 41, _cellucidPoint: point });
  const missed = { distance: 20, index: 0 };
  closest(trace, -1, 12, 'x', missed);
  assert.deepEqual(missed, { distance: 20, index: false });
});

test('the layout draws Plotly\'s pseudo-random sequence', () => {
  const lib = {};
  new Function('f', UPSTREAM_PSEUDO_RANDOM)(lib);
  lib.seedPseudoRandom();
  const mine = plotlyPseudoRandom();
  for (let i = 0; i < 100000; i++) assert.equal(mine(), lib.pseudoRandom(), `draw ${i}`);
});
