/** Clones: how far each group's cells are expanded, compared between the conditions of the samples, and which groups share their clones (`analysis/stats/clones-run.js`). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { chanceExpanded, largestClones, runClones } from '../assets/js/app/analysis/stats/clones-run.js';

const near = (actual, expected, within = 1e-9) => assert.ok(Math.abs(actual - expected) <= within, `${actual} is not ${expected}`);

/** Cells written as a sample's clones by group: `{sample: [[group, [sizes]], …]}`; a clone by its place is the same in every group of its sample. */
function cellsOf(samples, conditions = null) {
  const cells = [];
  Object.values(samples).forEach((groups, sample) => {
    for (const [group, sizes] of groups) sizes.forEach((size, clone) => { for (let k = 0; k < size; k++) cells.push({ sample, group, clone: sample * 1000 + clone }); });
  });
  const clones = [...new Set(cells.map(({ clone }) => clone))];
  return {
    cloneOf: Int32Array.from(cells, ({ clone }) => clones.indexOf(clone)), cloneCount: clones.length,
    sampleOf: Int32Array.from(cells, ({ sample }) => sample), sampleCount: Object.keys(samples).length,
    groupOf: Int32Array.from(cells, ({ group }) => group), groupCount: Math.max(...cells.map(({ group }) => group)) + 1,
    conditionOf: conditions === null ? null : Int32Array.from(cells, ({ sample }) => conditions[sample]), conditionCount: conditions === null ? 0 : Math.max(...conditions) + 1,
    scope: null, minCells: 2, expandedFrom: 2,
  };
}

test('the chance that two cells are of one clone is counted without bias, in each sample', () => {
  const { units, test: none } = runClones(cellsOf({ a: [[0, [3, 1, 1]]], b: [[0, [1, 1]]] }));
  // Of the ten pairs of five cells, three are of the clone of three.
  assert.deepEqual([[...units.same], [...units.cells], [...units.clones]], [[0.3, 0], [5, 2], [3, 2]]);
  assert.equal(none, null, 'nothing is compared without conditions');
});

test('the share of expanded cells is what every way of drawing as many cells from each sample gives on average', () => {
  const sizes = [4, 2, 1, 1];
  const { units, readAt } = runClones(cellsOf({ a: [[0, sizes]], b: [[0, [1, 1, 1, 1]]] }));
  assert.equal(readAt, 4);
  // Every four of the eight cells.
  const owner = sizes.flatMap((size, clone) => new Array(size).fill(clone));
  let [sum, draws] = [0, 0];
  for (let drawn = 0; drawn < 1 << 8; drawn++) {
    const held = owner.filter((_, cell) => drawn & (1 << cell));
    if (held.length !== 4) continue;
    draws += 1;
    sum += held.filter(clone => held.filter(other => other === clone).length >= 2).length / 4;
  }
  near(units.expanded[0], sum / draws);
  assert.deepEqual([units.expanded[1], units.asRead[0], units.asRead[1]], [0, 0.75, 0]);
  // A clone counts from as many cells as asked; a sample read whole is what it is.
  assert.deepEqual([chanceExpanded(2, 100, 50, 3), chanceExpanded(3, 100, 100, 3), chanceExpanded(1, 9, 9, 2)], [0, 1, 0]);
});

test('a cell\'s clone is as large as it is in its whole sample, whatever its group and the cells looked at', () => {
  const cells = cellsOf({ a: [[0, [2, 1]], [1, [1, 1]]] });
  const { units } = runClones(cells);
  // The first clone has three cells in the sample, one of them in the second group.
  assert.deepEqual([[...units.asRead], [...units.same]], [[1, 1], [1 / 3, 0]]);
  // One cell of the sample is out of sight: the size of its clone stays.
  const { units: some } = runClones({ ...cells, scope: Uint8Array.of(1, 1, 1, 0, 1), minCells: 1 });
  assert.equal(some.asRead[0], 1);
});

test('groups share their clones as Morisita\'s index says: 0 with none in common, 1 for two halves of the same, in the samples that have both', () => {
  const [sizes, none] = [[6, 4, ...new Array(10).fill(2)], new Array(12).fill(0)];
  const { sharing } = runClones(cellsOf({ a: [[0, sizes], [1, sizes], [2, [...none, 5]]], b: [[0, [1, 1]]] }));
  const at = (one, other) => sharing.shared[one * 3 + other];
  // 2 (6·6 + 4·4 + 10 · 2·2) / ((62 + 62) / (30 · 29) · 30 · 30) of thirty cells each.
  near(at(0, 1), (2 * 92) / ((124 / 870) * 900));
  assert.deepEqual([at(0, 2), at(2, 0), at(0, 1) === at(1, 0), sharing.samples[1]], [0, 0, true, 1]);
  assert.ok(Number.isNaN(at(0, 0)), 'a group is not compared with itself');
  assert.equal(sharing.unsaid, 0);

  // One clone fewer with two cells in one of the groups, and chance could give any number: none is given, and it is counted.
  const few = runClones(cellsOf({ a: [[0, sizes.slice(0, 9)], [1, sizes.slice(0, 9)]] })).sharing;
  assert.deepEqual([[...few.shared].every(Number.isNaN), [...few.samples], few.unsaid], [true, [0, 0, 0, 0], 1]);
});

/** Samples of a donor each: some clones of `size` among single cells. */
const donors = sizes => Object.fromEntries(sizes.map(([size, singles], donor) => [`d${donor}`, [[0, [size, size, ...new Array(singles).fill(1)]]]]));

test('conditions are compared across their samples, by both numbers, and the reference is what the change is over', () => {
  const sizes = [[2, 40], [3, 44], [2, 46], [9, 40], [12, 45], [10, 38]];
  const run = runClones(cellsOf(donors(sizes), [0, 0, 0, 1, 1, 1]));
  for (const number of ['same', 'expanded']) {
    assert.ok(run.test[number].pValue[0] < 0.05 && run.test[number].change[0] > 1 && run.test[number].statistic[0] > 0, number);
  }
  // The other way round, the same p and the inverse change.
  const turned = runClones(cellsOf(donors(sizes), [1, 1, 1, 0, 0, 0]));
  near(turned.test.same.pValue[0], run.test.same.pValue[0]);
  near(turned.test.same.change[0] * run.test.same.change[0], 1);
  // Of two, the reference is the first, and asking for it says nothing more.
  assert.deepEqual(runClones({ ...cellsOf(donors(sizes), [0, 0, 0, 1, 1, 1]), reference: true }).test, run.test);
  // Three conditions and a reference: each other one over it.
  const three = runClones({ ...cellsOf(donors(sizes), [0, 0, 1, 1, 2, 2]), reference: true });
  assert.deepEqual(three.test.same.against.map(({ condition, change }) => [condition, change[0] > 1]), [[1, true], [2, true]]);
  assert.ok(Number.isNaN(three.test.same.change[0]));
});

test('a sample with too few cells is left out and named; too few samples are not tested, and it is said why', () => {
  const { units, few, designs, test: tested } = runClones({ ...cellsOf(donors([[2, 40], [3, 44], [9, 2], [12, 45]]), [0, 0, 1, 1]), minCells: 30 });
  assert.deepEqual([[...units.sample], few], [[0, 1, 3], [{ sample: 2, group: 0, condition: 1, cells: 20 }]]);
  assert.deepEqual([designs[0].refusal.code, Number.isNaN(tested.same.pValue[0])], ['few-samples', true]);
});

test('the largest clones, with the group most of their cells are of; a clone of single cells in several samples is not one', () => {
  const cells = cellsOf({ a: [[0, [2, 1]], [1, [3, 1]]], b: [[0, [1, 5]]] });
  const listed = largestClones(cells);
  assert.deepEqual([[...listed.cells], [...listed.group], [...listed.groupCells], [...listed.samples]], [[5, 5, 2], [1, 0, 0], [3, 5, 1], [1, 1, 1]]);
  assert.deepEqual([...largestClones({ ...cells, expandedFrom: 5 }).largest], [5, 5]);
});
