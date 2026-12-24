/**
 * Small groups on top: the layers a categorical field's groups are drawn in
 * (`app/utils/small-groups.js`), written into its colors' alpha bytes, and
 * every reader that draws or finds a cell by them: the renderer's list of
 * slots (`high-perf/grouped-cell-index.js`), a figure's order, picking. The
 * setting is `state-domains-contract.test.mjs`'s, the pixels
 * `tests/browser/gene-expression-layering.spec.mjs`'s, the switch a person
 * turns `tests/browser/small-groups-on-top.spec.mjs`'s.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { smallGroupLayers } from '../assets/js/app/utils/small-groups.js';
import {
  BENEATH_ALPHA_BYTE, RAISED_ALPHA_BYTE, UNREAD_ALPHA_BYTE, cellLayerRank, cellLayerYield, colorLayersOf,
} from '../assets/js/rendering/alpha-visibility.js';
import { groupedCellSlots, groupedDraws } from '../assets/js/rendering/high-perf/grouped-cell-index.js';
import { drawnSequence } from '../assets/js/app/ui/modules/figure-export/utils/drawn-cells.js';
import { createDrawnDepth } from '../assets/js/app/ui/modules/figure-export/utils/point-size.js';
import { findScreenSpacePick } from '../assets/js/rendering/picking.js';

/** RGBA colors of cells whose layers are `layers`. */
const colorsOfLayers = layers => Uint8Array.from(layers.flatMap(layer => [10, 20, 30, layer]));

test('each group takes a layer over every larger one; the largest stays as it is, and a group of no cell takes none', () => {
  assert.deepEqual([...smallGroupLayers([50, 3, 0, 20, 7])], [255, 250, 255, 252, 251]);
  // Groups of one size: in the order of their categories.
  assert.deepEqual([...smallGroupLayers([5, 9, 5])], [252, 255, 251]);
  assert.deepEqual([...smallGroupLayers([4])], [255]);
  assert.deepEqual([...smallGroupLayers([])], []);
  // More groups than layers: every byte is used, the largest ones share the bottom.
  const many = smallGroupLayers(Array.from({ length: 1000 }, (_, code) => 1000 - code));
  assert.equal(many[999], 1);
  assert.equal(many[1000 - RAISED_ALPHA_BYTE], RAISED_ALPHA_BYTE);
  assert.ok(many.subarray(0, 1000 - RAISED_ALPHA_BYTE).every(layer => layer === 255));
});

test('the layers pile up as they are drawn, and with depth each yields to those over it', () => {
  const pile = [UNREAD_ALPHA_BYTE, BENEATH_ALPHA_BYTE, 255, 252, 251, 1];
  assert.deepEqual([...pile].sort((a, b) => cellLayerRank(a) - cellLayerRank(b)), pile);
  assert.deepEqual(colorLayersOf(colorsOfLayers([255, 252, 254, 250, 253])), { layered: true, beneath: 1, unread: 1, top: 250 });
  assert.deepEqual(colorLayersOf(colorsOfLayers([255, 255])), { layered: false, beneath: 0, unread: 0, top: 255 });
  // Alone, the gray yields a diameter; with raised groups the largest does, and the gray one more.
  assert.deepEqual([254, 255].map(layer => cellLayerYield(layer, 255)), [1, 0]);
  assert.deepEqual([254, 255, 250, 245].map(layer => cellLayerYield(layer, 245)), [2, 1, 0.5, 0]);
});

test('the list of slots holds every colored cell once, the largest group first, over any order and segments; a level is a prefix of each group', () => {
  //              cell 0    1    2    3    4    5    6    7    8    9
  const layers = [255, 251, 252, 254, 255, 252, 251, 255, 253, 255];
  const colors = colorsOfLayers(layers);
  const order = Uint32Array.of(9, 1, 5, 0, 2, 3, 6, 8, 4, 7);
  const segments = [{ first: 0, count: 6 }, { first: 6, count: 4 }];
  const cellsOf = (listed, draws, sources) => draws.flatMap(({ segment, begin, count }) => (
    Array.from(listed.slots.subarray(begin, begin + count), slot => (sources === null ? segments[segment].first + slot : sources[segments[segment].first + slot]))
  ));
  for (const sources of [null, order]) {
    const listed = groupedCellSlots(colors, sources, segments);
    const whole = cellsOf(listed, groupedDraws(listed, segments, 10, false), sources);
    // Every colored cell once: not the gray, not the one not read.
    assert.deepEqual([...whole].sort((a, b) => a - b), [0, 1, 2, 4, 5, 6, 7, 9]);
    const ranks = whole.map(cell => cellLayerRank(layers[cell]));
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), 'bottom first');
    // In a group, the store's order.
    const slotOf = cell => (sources === null ? cell : sources.indexOf(cell));
    for (const layer of [255, 252, 251]) {
      const slots = whole.filter(cell => layers[cell] === layer).map(slotOf);
      assert.deepEqual(slots, [...slots].sort((a, b) => a - b));
    }
    // A level of the first seven slots: exactly its colored cells, in the same order.
    const level = cellsOf(listed, groupedDraws(listed, segments, 7, false), sources);
    assert.deepEqual(level, whole.filter(cell => slotOf(cell) < 7));
    // A group at a time, for the depth each yields.
    const apart = groupedDraws(listed, segments, 10, true);
    assert.deepEqual([...new Set(apart.map(({ byte }) => byte))], [255, 252, 251]);
    for (const { byte, segment, begin, count } of apart) {
      for (const cell of cellsOf(listed, [{ segment, begin, count }], sources)) assert.equal(layers[cell], byte);
    }
  }
  // One segment at full detail is one draw.
  const one = [{ first: 0, count: 10 }];
  assert.deepEqual(groupedDraws(groupedCellSlots(colors, null, one), one, 10, false), [{ byte: 255, segment: 0, begin: 0, count: 8 }]);
});

test('a figure draws the groups in the view\'s order, and sorted by depth each layer behind its place as the view\'s is', () => {
  const colors = colorsOfLayers([251, 255, 252, 254, 255]);
  assert.deepEqual([...drawnSequence(Uint32Array.of(4, 3, 2, 1, 0), colors)], [3, 4, 1, 2, 0]);
  // A camera at z = 10 looking down -z, 90 degrees of view: near 1, far 100.
  const projectionMatrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -101 / 99, -1, 0, 0, -200 / 99, 0]);
  const viewMatrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1]);
  const mvpMatrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -101 / 99, -1, 0, 0, 1010 / 99 - 200 / 99, 10]);
  const renderState = {
    projectionMatrix, viewMatrix, mvpMatrix, modelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    lightDir: new Float32Array([0, 0, 1]), viewportHeight: 500, fov: Math.PI / 2, sizeAttenuation: 0, pointSizeMax: 64, pixelRatio: 1,
  };
  const depthAt = createDrawnDepth(renderState, colors);
  const ndcOf = eyeDepth => ((-101 / 99) * -eyeDepth - 200 / 99) / eyeDepth;
  // 10 pixels across at depth 10, of 500 pixels showing 20 units: 0.4 units.
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);
  close(depthAt(0, 0, 0, 0, 10, ndcOf(10)), ndcOf(10));
  close(depthAt(2, 0, 0, 0, 10, ndcOf(10)), ndcOf(10 + 0.4 / 4));
  close(depthAt(1, 0, 0, 0, 10, ndcOf(10)), ndcOf(10.4));
  close(depthAt(3, 0, 0, 0, 10, ndcOf(10)), ndcOf(10.8));
});

test('the cell found under the pointer is the one drawn on top: the smallest group\'s, in 3-D while no cell stands well in front', () => {
  const mvpMatrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -101 / 99, -1, 0, 0, 1010 / 99 - 200 / 99, 10]);
  const pick = (positions, layers) => {
    const dimension = positions.length / layers.length;
    const colors = colorsOfLayers(layers);
    return findScreenSpacePick({
      dimension, positions, transparency: new Uint8Array(layers.length).fill(1), mvpMatrix,
      cursor: { x: 250, y: 250 }, pane: { cssWidth: 500, cssHeight: 500, framebufferHeight: 500 },
      pointSize: 10, sizeAttenuation: 0, fov: Math.PI / 2, pointSizeMax: 64,
      pointLayers: { colors, top: colorLayersOf(colors).top, readEveryLevel: true, readPointSize: 10 },
      lastDrawn: dimension < 3 ? cells => cells.at(-1) : null,
    }).cellIndex;
  };
  // Three cells on one spot, the smallest group's in the middle of the order.
  assert.equal(pick(Float32Array.of(0, 0, 0, 0, 0, 0), [255, 251, 252]), 1);
  // 3-D: 0.4 units are a diameter; the largest group's cell just in front yields, well in front it does not.
  assert.equal(pick(Float32Array.of(0, 0, 0.3, 0, 0, 0), [255, 251]), 1);
  assert.equal(pick(Float32Array.of(0, 0, 0.5, 0, 0, 0), [255, 251]), 0);
  // The gray beneath yields in 3-D as it is drawn, whether any group is raised or not.
  assert.equal(pick(Float32Array.of(0, 0, 0.3, 0, 0, 0), [254, 255]), 1);
});
