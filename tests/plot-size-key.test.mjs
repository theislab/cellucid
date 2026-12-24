/**
 * The key of a plot of dots (`plots/size-key.js`) is to the scale of the dots
 * beside it, at every size and with any number of groups: a dot in the key
 * has the diameter the plot gives that value, and where the key has too
 * little room it shows fewer steps. Drawn, and measured from the pixels:
 * `browser/analysis-point-layer-identity.spec.mjs`.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { drawnAlone } from './helpers/dotplot-blocks.mjs';

// The plots measure their text before they draw (`plots/text-measure.js`): here a letter is half its size wide.
const canvas = { font: '', measureText: text => ({ width: String(text).length * Number.parseFloat(canvas.font.split(' ')[1]) * 0.5 }) };
const element = () => ({ style: {}, setAttribute() {}, appendChild() {}, getContext: () => canvas });
globalThis.document ??= /** @type {any} */ ({ createElement: element, createElementNS: element, querySelector: () => null, body: element() });

const { default: dotplot, dotDiameter } = await import('../assets/js/app/analysis/plots/types/dotplot.js');
const { default: enrichment } = await import('../assets/js/app/analysis/plots/types/enrichment-plot.js');
const { sizeKey } = await import('../assets/js/app/analysis/plots/size-key.js');

const names = (what, count) => Array.from({ length: count }, (_, i) => `${what} ${i + 1}`);

/** Six genes in `groups` groups, each dot one of the fractions the key may show. */
function dotplotData(groups, maxDotSize = 'auto') {
  const n = 6 * groups;
  return {
    ...drawnAlone(names('Gene', 6)), geneSets: [{ name: 'Set 1', start: 0, end: 6 }], groups: names('Group', groups), splits: null, cellCounts: Array(groups).fill(500),
    measured: new Uint32Array(n).fill(500), fraction: Float64Array.from({ length: n }, (_, i) => (1 + (i * 3) % 5) / 5), color: Float64Array.from({ length: n }, (_, i) => i), mean: new Float64Array(n),
    maxDotSize, layout: 'dot', bins: 0, range: new Float64Array(0), density: new Float64Array(0), swap: false, showSingleSetName: false,
  };
}

/** Six sets in `groups` groups, each dot one of the strengths the key may show. */
function enrichmentData(groups) {
  const n = 6 * groups;
  return {
    layout: 'dots', effectLabel: 'NES', signed: true, credit: '', strengthLabel: 'Adjusted p', strengthShort: 'adj. p', absentText: 'not tested', emptyText: '',
    sets: names('Set', 6).map(name => ({ name, label: name })), columns: names('Group', groups).map(name => ({ name, color: null })),
    effect: new Float64Array(n).fill(2), strength: Float64Array.from({ length: n }, (_, i) => [0.05, 1e-2, 1e-3, 1e-5, 1e-10][(i * 3) % 5]), facts: Array.from({ length: n }, () => []), pending: Array(n).fill(0),
  };
}

const closeTo = (one, other) => Math.abs(one - other) < 1e-9;

for (const [name, type, dataOf, box] of [['dot plot', dotplot, dotplotData, 28], ['enrichment plot', enrichment, enrichmentData, 18]]) {
  test(`the ${name}'s size key has the diameters of its dots at every size, its largest always, and no dot covers the next`, () => {
    let fewest = Infinity;
    let most = 0;
    for (const groups of [2, 9, 30]) {
      const data = dataOf(groups);
      for (const width of [212, 336, 692, 1100]) {
        for (const height of [120, 264, 420, 800]) {
          const least = type.leastSize(data, { width, height });
          const viewport = { width: Math.max(width, least.width), height: Math.max(height, least.height) };
          const at = `${groups} groups in ${viewport.width} by ${viewport.height}`;
          const [{ marker, _cellucidPoints: places }] = type.buildTraces(data, {}, null, viewport);
          const layout = type.buildLayout(data, {}, null, viewport);
          const dots = Array.from(new Set(marker.size)).sort((a, b) => a - b);
          const key = layout.shapes.filter(shape => shape.type === 'circle').map(shape => ({ size: shape.x1 - shape.x0, top: -shape.y1, bottom: -shape.y0, left: shape.x0, right: shape.x1 }));
          assert.ok(closeTo(Math.max(...key.map(({ size }) => size)), dots.at(-1)), `${at}: the largest dot of the key is the plot's`);
          for (const { size } of key) assert.ok(dots.some(dot => closeTo(dot, size)), `${at}: a key's dot of ${size} px is no dot of the plot's (${dots})`);
          assert.ok(dots.at(-1) <= box, `${at}: a dot of ${dots.at(-1)} px`);
          key.forEach((one, i) => key.slice(i + 1).forEach(other => assert.ok(one.right <= other.left || one.bottom <= other.top || other.bottom <= one.top, `${at}: the key's dots apart`)));
          // Down a column its last dot ends within the plot's box.
          assert.ok(key.every(({ bottom }) => bottom <= viewport.height - layout.margin.t), `${at}: the key ends in the box`);
          const across = (viewport.width - layout.margin.l - layout.margin.r) / Math.abs(layout.xaxis.range[1] - layout.xaxis.range[0]);
          const down = (viewport.height - layout.margin.t - layout.margin.b) / Math.abs(layout.yaxis.range[1] - layout.yaxis.range[0]);
          assert.ok(dots.at(-1) < Math.min(across, down), `${at}: dots of ${dots.at(-1)} px, ${across} by ${down} apart`);
          assert.equal(places.x.length, marker.size.length);
          // A dot's color is read off the color bar, which is opaque.
          assert.equal(marker.opacity, 1);
          fewest = Math.min(fewest, key.length);
          most = Math.max(most, key.length);
        }
      }
    }
    assert.equal(most, 5, 'every step where there is room');
    assert.ok(fewest >= 2, 'a scale is two steps at least');
  });
}

test('a largest dot that was asked for is the key\'s too, and a key short of room drops steps, never the size of one', () => {
  const [{ marker }] = dotplot.buildTraces(dotplotData(9, '32'), {}, null, { width: 336, height: 420 });
  assert.equal(Math.max(...marker.size), 32);
  const circles = dotplot.buildLayout(dotplotData(9, '32'), {}, null, { width: 336, height: 264 }).shapes.filter(shape => shape.type === 'circle');
  assert.ok(circles.every(circle => [1, 0.8, 0.6, 0.4, 0.2].some(step => closeTo(circle.x1 - circle.x0, dotDiameter(step, 1, 32)))));

  const fonts = { title: { size: 10, family: 'sans' }, label: { size: 9, family: 'sans' } };
  const steps = [4, 8, 12, 16, 20].map(diameter => ({ diameter, label: `${diameter}` }));
  const shownIn = (direction, room) => sizeKey(['Title'], steps, { direction, room, fonts }).entries.map(({ diameter }) => diameter);
  assert.deepEqual([400, 88, 60, 20].map(room => shownIn('down', room)), [[4, 8, 12, 16, 20], [4, 12, 20], [4, 20], [20]]);
  assert.deepEqual([400, 88, 50, 20].map(room => shownIn('across', room)), [[4, 8, 12, 16, 20], [4, 12, 20], [4, 20], [20]]);
});
