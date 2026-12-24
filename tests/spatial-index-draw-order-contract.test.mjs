/**
 * The draw order (`draw-order.js`): the order a geometry's points are stored
 * in on the GPU and drawn in. They are grouped by band (priority ranks), then
 * by draw unit (an area of a flat map, a leaf of a 3D tree), then by priority
 * rank, so that every reduced level is one prefix, every run of units is one
 * contiguous range per band, and which of two cells at one place is drawn over
 * the other is their priority's to say, never their rows'.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { SpatialIndex, nthLargest } from '../assets/js/rendering/high-perf/spatial-index.js';
import { DRAW_AREAS, drawBands, mapDrawOrder, forEachLeafRun, lastDrawnOf, lodLadder, slotsIn, treeDrawOrder } from '../assets/js/rendering/high-perf/draw-order.js';
import { buildSpatialTree, treeBounds } from '../assets/js/rendering/high-perf/spatial-tree.js';
import { DEFAULT_CELL_PRIORITY, OPEN_ORDER_PRIORITY, rankedCellPriority } from '../assets/js/data/cell-priority.js';
import { priorityOrderOf } from './helpers/priority-order.mjs';

function makePositions(pointCount, dimension, seed = 7) {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state / 2 ** 32;
  };
  const positions = new Float32Array(pointCount * dimension);
  for (let index = 0; index < positions.length; index++) {
    positions[index] = random() * 10 - 5;
  }
  return positions;
}

function leavesOf(index) {
  const leaves = [];
  const visit = node => {
    if (node.children === null) {
      leaves.push(node);
      return;
    }
    for (const child of node.children) if (child) visit(child);
  };
  visit(index.root);
  return leaves;
}

/**
 * The draw unit of every cell, by the definition: in 3D the leaf it is in (of
 * the same tree built again, since an index lets go of its leaves' ids); on a
 * flat map the area, its box halved again and again, the upper half in x
 * adding 1 and in y 2 at each halving. `undefined` for a cell in none.
 */
function unitOfEach(positions, dimension, maxPointsPerNode, maxDepth) {
  const count = positions.length / dimension;
  if (dimension === 3) {
    const units = new Array(count).fill(undefined);
    leavesOf(buildSpatialTree(positions, 3, maxPointsPerNode, maxDepth))
      .forEach((leaf, unit) => { for (const cell of leaf.indices) units[cell] = unit; });
    return units;
  }
  const { minX, maxX, minY, maxY } = treeBounds(positions, dimension);
  return Array.from({ length: count }, (_, cell) => {
    if (Number.isNaN(positions[cell * dimension])) return undefined;
    const box = dimension === 1 ? [[minX, maxX]] : [[minX, maxX], [minY, maxY]];
    let unit = 0;
    for (let level = 0; level < 6 / dimension; level++) {
      const upper = box.map((range, axis) => {
        const middle = (range[0] + range[1]) / 2;
        const inUpper = positions[cell * dimension + axis] >= middle;
        range[inUpper ? 0 : 1] = middle;
        return inUpper;
      });
      unit = unit * 2 ** dimension + (upper[0] ? 1 : 0) + (upper[1] ? 2 : 0);
    }
    return unit;
  });
}

const sorted = values => Array.from(values).sort((a, b) => a - b);

for (const dimension of [1, 2, 3]) {
  test(`${dimension}D: the draw order is a permutation and every level is the priority order's set`, () => {
    const pointCount = 6_000;
    const positions = makePositions(pointCount, dimension);
    const index = new SpatialIndex(positions, null, dimension, 64, 8);
    const order = index.drawOrder;
    const priorityOrder = priorityOrderOf(pointCount, DEFAULT_CELL_PRIORITY);

    assert.equal(order.pointCount, pointCount);
    assert.equal(order.indices.length, pointCount);
    assert.deepEqual(sorted(order.indices), Array.from({ length: pointCount }, (_, id) => id));
    assert.equal(order.bandCount, index.lodLevels.length);

    let previous = 0;
    for (let level = 0; level < index.lodLevels.length - 1; level++) {
      const { indices, pointCount: count } = index.lodLevels[level];
      // A level is a view of the draw order's prefix ...
      assert.equal(indices.buffer, order.indices.buffer);
      assert.equal(indices.byteOffset, order.indices.byteOffset);
      assert.equal(indices.length, count);
      // ... holding exactly the points the priority order admits.
      assert.deepEqual(sorted(indices), sorted(priorityOrder.subarray(0, count)));
      // Band b ends where level b's prefix ends.
      assert.equal(order.bandEnds[level], count);
      assert.ok(count >= previous);
      previous = count;
    }
    assert.equal(order.bandEnds[order.bandCount - 1], pointCount);
  });
}

for (const dimension of [1, 2, 3]) test(`${dimension}D: every node of the tree names the units its cells are in`, () => {
  const positions = makePositions(5_000, dimension, 11);
  const index = new SpatialIndex(positions, null, dimension, 20, 8);
  const units = unitOfEach(positions, dimension, 20, 8);
  const reference = buildSpatialTree(positions, dimension, 20, 8).root;
  const idsUnder = node => (node.indices !== null
    ? Array.from(node.indices)
    : node.children.filter(Boolean).flatMap(idsUnder));
  assert.deepEqual([index.root.leafStart, index.root.leafEnd], [0, index.drawOrder.leafCount]);
  let leavesUnderOneUnit = 0;
  const visit = (node, built) => {
    for (const cell of idsUnder(built)) {
      assert.ok(units[cell] >= node.leafStart && units[cell] < node.leafEnd, `cell ${cell}`);
    }
    if (node.drawUnit === true) {
      leavesUnderOneUnit += node.children === null ? 0 : 1;
      return;
    }
    let from = node.leafStart;
    node.children.forEach((child, slot) => {
      if (child === null) return;
      assert.ok(child.leafStart >= from, 'its children\'s units follow each other');
      from = child.leafEnd;
      visit(child, built.children[slot]);
    });
    assert.ok(from <= node.leafEnd);
  };
  visit(index.root, reference);
  // Drawn without depth, points are grouped into areas over many leaves, never by leaf.
  assert.equal(leavesUnderOneUnit > 0, dimension < 3);
  assert.equal(index.drawOrder.leafCount, dimension < 3 ? DRAW_AREAS : leavesOf(index).length);
});

test('writeDrawRanges covers exactly the points of the given leaves in every band up to the limit', () => {
  const pointCount = 4_000;
  const positions = makePositions(pointCount, 3, 23);
  const index = new SpatialIndex(positions, null, 3, 40, 8);
  const order = index.drawOrder;
  const units = unitOfEach(positions, 3, 40, 8);
  const admitted = level => new Set(
    level === order.bandCount - 1
      ? order.indices
      : index.lodLevels[level].indices,
  );
  const starts = new Int32Array(4096);
  const counts = new Int32Array(4096);

  for (const runs of [
    [0, order.leafCount],
    [0, 1],
    [2, 5, 9, 10],
    [1, Math.floor(order.leafCount / 2), Math.floor(order.leafCount / 2) + 1, order.leafCount],
  ]) {
    for (const lastBand of [0, Math.floor(order.bandCount / 2), order.bandCount - 1]) {
      const { rangeCount, elementCount } = index.writeDrawRanges(
        Uint32Array.from(runs), runs.length / 2, lastBand, starts, counts,
      );
      const drawn = [];
      for (let range = 0; range < rangeCount; range++) {
        assert.ok(counts[range] > 0, 'no empty range');
        if (range > 0) {
          assert.notEqual(starts[range], starts[range - 1] + counts[range - 1], 'touching ranges merge');
        }
        drawn.push(...order.indices.subarray(starts[range], starts[range] + counts[range]));
      }
      assert.equal(elementCount, drawn.length);
      const level = admitted(lastBand);
      const expected = [];
      for (let run = 0; run < runs.length; run += 2) {
        units.forEach((unit, id) => { if (unit >= runs[run] && unit < runs[run + 1] && level.has(id)) expected.push(id); });
      }
      assert.deepEqual(sorted(drawn), sorted(expected), `runs ${runs} band ${lastBand}`);
    }
  }

  // Every leaf at the last band is the whole cloud, one range.
  const all = index.writeDrawRanges(Uint32Array.of(0, order.leafCount), 1, order.bandCount - 1, starts, counts);
  assert.deepEqual([all.rangeCount, all.elementCount, starts[0], counts[0]], [1, pointCount, 0, pointCount]);
  // A band limit outside the order is refused.
  assert.throws(
    () => index.writeDrawRanges(Uint32Array.of(0, 1), 1, order.bandCount, starts, counts),
    { code: 'spatial-index-draw-band' },
  );
  assert.throws(
    () => index.writeDrawRanges(Uint32Array.of(0, order.leafCount), 1, order.bandCount - 1, new Int32Array(0), new Int32Array(0)),
    { code: 'spatial-index-range-capacity' },
  );
});

/** Of each cell, by its place in the priority order: the first reduced level that draws it, 255 for full detail only. */
function admissionOf(place) {
  const reduced = lodLadder(place.length).slice(0, -1);
  return Uint8Array.from(place, at => {
    const level = reduced.findIndex(count => at < count);
    return level === -1 ? 255 : level;
  });
}

test('a level that ends several bands admits the cells of each', () => {
  const pointCount = 3_000_000;
  assert.ok(drawBands(pointCount).bandEnds.length > lodLadder(pointCount).length);
  const { admissionLevels } = mapDrawOrder(new Float32Array(pointCount), 1, DEFAULT_CELL_PRIORITY);
  const place = new Uint32Array(pointCount);
  priorityOrderOf(pointCount, DEFAULT_CELL_PRIORITY).forEach((cell, at) => { place[cell] = at; });
  assert.ok(Buffer.from(admissionLevels.buffer).equals(Buffer.from(admissionOf(place).buffer)));
});

for (const dimension of [1, 2, 3]) {
  test(`${dimension}D: the draw order is its cells by band, then unit, then priority, the unplaced last in their band`, () => {
    for (const pointCount of [1, 40, 1_000, 1_001, 20_000]) {
      const positions = makePositions(pointCount, dimension, 53);
      // Cells the embedding does not place.
      for (let cell = 3; cell < pointCount; cell += 17) positions.fill(NaN, cell * dimension, (cell + 1) * dimension);
      const originals = Uint32Array.from({ length: pointCount }, (_, cell) => cell * 3 + 1);
      const priorities = [DEFAULT_CELL_PRIORITY, rankedCellPriority(9, originals), OPEN_ORDER_PRIORITY];
      // A 3D embedding has two: its tree's, and before it one of band and rank alone.
      for (const [priority, ofTree] of priorities.flatMap(each => (dimension === 3 ? [[each, true], [each, false]] : [[each, false]]))) {
        const units = dimension === 3 && !ofTree
          ? Array.from({ length: pointCount }, (_, cell) => (Number.isNaN(positions[cell * 3]) ? null : 0))
          : unitOfEach(positions, dimension, 64, 8);
        const root = ofTree ? buildSpatialTree(positions, 3, 64, 8).root : null;
        const order = root === null ? mapDrawOrder(positions, dimension, priority) : treeDrawOrder(root, pointCount, priority);
        const { bandEnds, levelBands } = drawBands(pointCount);
        assert.deepEqual([order.bandEnds, order.levelBands, order.ranked], [bandEnds, levelBands, priority.seed === null]);
        // By the definition: sorted by band, then unit (the unplaced after them), then place in the priority order.
        const unitOf = units.map(unit => unit ?? order.leafCount);
        const place = new Uint32Array(pointCount);
        priorityOrderOf(pointCount, priority).forEach((cell, at) => { place[cell] = at; });
        const bandOf = Uint32Array.from(place, at => bandEnds.findIndex(end => at < end));
        const expected = Array.from(place, (_, cell) => cell).sort((a, b) => bandOf[a] - bandOf[b] || unitOf[a] - unitOf[b] || place[a] - place[b]);
        assert.deepEqual(Array.from(order.indices), expected);
        // Each placed cell is found where the order put it.
        const slotOf = slotsIn(order, positions, dimension, priority, root);
        assert.ok(expected.every((cell, slot) => unitOf[cell] === order.leafCount || slotOf(cell) === slot));
        assert.deepEqual(order.admissionLevels, priority.seed === null ? null : admissionOf(place));
        const stride = order.leafCount + 1;
        for (let band = 0, slot = 0; band < bandEnds.length; band++) {
          for (let unit = 0; unit <= order.leafCount; unit++) {
            assert.equal(order.leafOffsets[band * stride + unit], slot);
            while (slot < bandEnds[band] && unitOf[expected[slot]] === unit) slot++;
          }
        }
      }
    }
  });
}

test('two samples on the same places are each seen at half of them, whichever is stored last, in 3D before its tree as after', () => {
  const each = 20_000;
  for (const dimension of [1, 2, 3]) {
    const places = makePositions(each, dimension, 5);
    // Every place twice: the first half of the file one sample, the second the other.
    const positions = new Float32Array(2 * each * dimension);
    positions.set(places);
    positions.set(places, each * dimension);
    const originals = Uint32Array.from({ length: 2 * each }, (_, cell) => 2 * each - 1 - cell);
    // The file as it is, and with its rows the other way round: a cell ranks by its row, here the one from the end.
    for (const priority of [DEFAULT_CELL_PRIORITY, rankedCellPriority(DEFAULT_CELL_PRIORITY.seed, originals)]) {
      const order = mapDrawOrder(positions, dimension, priority);
      const slotOf = new Uint32Array(2 * each);
      order.indices.forEach((cell, slot) => { slotOf[cell] = slot; });
      const root = dimension === 3 ? buildSpatialTree(positions, 3, 64, 8).root : null;
      const ofTree = root === null ? null : treeDrawOrder(root, 2 * each, priority);
      let second = 0;
      for (let place = 0; place < each; place++) {
        const pair = [place, place + each];
        const last = slotOf[pair[0]] > slotOf[pair[1]] ? pair[0] : pair[1];
        if (place % 97 === 0) {
          assert.equal(lastDrawnOf(order, positions, dimension, priority, null, pair), last, 'the one the pointer finds is the one seen');
          if (root !== null) assert.equal(lastDrawnOf(ofTree, positions, 3, priority, root, pair), last, 'the tree changes nothing of it');
        }
        if (last >= each) second++;
      }
      // Half, within five standard errors of a fair coin.
      assert.ok(Math.abs(second - each / 2) < 5 * Math.sqrt(each) / 2, `${dimension}D: the second sample at ${second} of ${each} places`);
    }
  }
});

test('a tree takes the order its map is drawn in, and refuses another\'s', () => {
  const positions = makePositions(3_000, 2, 31);
  const order = mapDrawOrder(positions, 2, DEFAULT_CELL_PRIORITY);
  const index = new SpatialIndex(positions, null, 2, 64, 8, { prebuiltOrder: order });
  assert.strictEqual(index.drawOrder, order);
  assert.equal(index.lodLevels.length, lodLadder(3_000).length);
  assert.equal(index.lodLevels[0].indices.buffer, order.indices.buffer);
  assert.throws(
    () => new SpatialIndex(positions, null, 2, 64, 8, { prebuiltOrder: mapDrawOrder(positions.subarray(2), 2, DEFAULT_CELL_PRIORITY) }),
    { code: 'spatial-index-order' },
  );
  // A 3D tree's order names its own leaves: it comes with the tree or not at all.
  const solid = makePositions(100, 3, 41);
  assert.throws(
    () => new SpatialIndex(solid, null, 3, 8, 8, { prebuiltOrder: order }),
    { code: 'spatial-index-order-without-tree' },
  );
});

test('a leaf outside the cloud never publishes a draw order', () => {
  const { root } = buildSpatialTree(makePositions(100, 3, 41), 3, 8, 8);
  leavesOf({ root })[0].indices[0] = 100;
  assert.throws(() => treeDrawOrder(root, 100, DEFAULT_CELL_PRIORITY), { code: 'draw-order-leaf-outside' });
});

test('a range budget is met by bridging the gaps that hide the fewest points', () => {
  const pointCount = 200_000;
  const positions = makePositions(pointCount, 3, 97);
  const index = new SpatialIndex(positions, null, 3, 16, 10);
  const order = index.drawOrder;
  const lastBand = order.bandCount - 1;
  // The units a zoomed frustum keeps: those whose first point is in a box.
  const units = [];
  const visit = node => {
    if (node.drawUnit) {
      units.push(node);
      return;
    }
    for (const child of node.children ?? []) if (child) visit(child);
  };
  visit(index.root);
  // A 3D unit is a leaf whose ids the draw order holds (`forEachLeafRun`).
  const firstId = node => {
    let current = node;
    while (current.children !== null) current = current.children.find(child => child);
    let first = Infinity;
    forEachLeafRun(current, order, (ids, start, end) => {
      for (let i = start; i < end; i++) first = Math.min(first, ids[i]);
    });
    return first;
  };
  const inBox = id => Math.abs(positions[id * 3] - 0.3) < 0.9
    && Math.abs(positions[id * 3 + 1] + 0.2) < 0.9;
  const runs = [];
  let open = -1;
  units.forEach((unit, ordinal) => {
    const inside = inBox(firstId(unit));
    if (inside && open < 0) open = ordinal;
    if (!inside && open >= 0) {
      runs.push(open, ordinal);
      open = -1;
    }
  });
  if (open >= 0) runs.push(open, units.length);
  const runArray = Uint32Array.from(runs);
  const runCount = runs.length / 2;
  const scratch = n => [new Int32Array(n), new Int32Array(n)];
  const exact = index.writeDrawRanges(runArray, runCount, lastBand, ...scratch(runCount * order.bandCount));

  // The gaps between runs inside each band, and the bands that hold points.
  const stride = order.leafCount + 1;
  const gaps = [];
  let bandsWithPoints = 0;
  for (let band = 0; band <= lastBand; band++) {
    let previousEnd = -1;
    for (let run = 0; run < runCount; run++) {
      const start = order.leafOffsets[band * stride + runArray[run * 2]];
      const end = order.leafOffsets[band * stride + runArray[run * 2 + 1]];
      if (end <= start) continue;
      if (previousEnd < 0) bandsWithPoints++;
      else if (start > previousEnd) gaps.push(start - previousEnd);
      previousEnd = end;
    }
  }
  gaps.sort((left, right) => left - right);

  for (const cap of [256, 1024]) {
    assert.ok(exact.rangeCount > cap, `the exact cut needs ${exact.rangeCount} ranges, over ${cap}`);
    const [starts, counts] = scratch(cap);
    const coarse = index.writeDrawRanges(runArray, runCount, lastBand, starts, counts, cap, {});
    assert.ok(coarse.rangeCount <= cap, `${coarse.rangeCount} ranges within ${cap}`);
    // Optimal for the budget: exactly the smallest gaps are bridged, so the
    // points added are the sum of the cheapest gaps the budget forces.
    const bridged = gaps.length - (cap - bandsWithPoints);
    const added = gaps.slice(0, bridged).reduce((sum, gap) => sum + gap, 0);
    assert.equal(coarse.elementCount, exact.elementCount + added);
    // Every exact range is inside a coarse one.
    const [exactStarts, exactCounts] = scratch(runCount * order.bandCount);
    index.writeDrawRanges(runArray, runCount, lastBand, exactStarts, exactCounts);
    for (let r = 0; r < exact.rangeCount; r += 37) {
      const start = exactStarts[r];
      const end = start + exactCounts[r];
      let inside = false;
      for (let c = 0; c < coarse.rangeCount && !inside; c++) {
        inside = starts[c] <= start && end <= starts[c] + counts[c];
      }
      assert.ok(inside, `exact range ${r} is drawn`);
    }
  }
});

test('nthLargest answers what a sort would, with ties, zeros and values of every byte', () => {
  const sets = [
    [7],
    [0, 0, 0],
    [5, 5, 1, 5, 2, 2, 9],
    [0xffffffff, 0x80000000, 0x7fffffff, 1, 0, 0x01020304, 0x01020305, 0x01030204, 256, 255],
    Array.from({ length: 3000 }, (_, i) => (Math.imul(i, 2654435761) >>> (i % 29))),
  ];
  for (const set of sets) {
    const values = Uint32Array.from(set);
    const sorted = values.slice().sort();
    const step = Math.max(1, Math.floor(values.length / 40));
    for (let rank = 1; rank <= values.length; rank += step) {
      const value = sorted[values.length - rank];
      const above = sorted.reduce((count, other) => count + (other > value ? 1 : 0), 0);
      assert.deepEqual(nthLargest(values, values.length, rank), { value, above }, `rank ${rank} of ${values.length}`);
    }
    assert.deepEqual([...values], set.map(value => value >>> 0), 'nothing is moved');
  }
});
