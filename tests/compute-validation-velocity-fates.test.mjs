/**
 * Velocity fates (`assets/js/app/compute/methods/velocity-fates.js`), held
 * to CellRank and to what an end reached must be:
 *
 * - **CellRank** (`tests/fixtures/compute/velocity-reference/`: cells and
 *   genes of Pancreas, the stochastic model): each cell's fate for four cell
 *   types.
 * - **Planted**: along a line, every cell goes to the end its velocity
 *   points to, and to the other with the layers exchanged; by likeness alone
 *   to either, by its place; cells of a part of the graph that holds no end
 *   have no fate.
 * - **On a page**: a run as a person makes it, its fates fields from 0 to 1
 *   and their sum by cell type; and what it refuses, each with what to do.
 *
 * Bytes across gangs, transports and cuts are the determinism comparison's
 * (`numerics-programs.test.mjs`, the programs' examples).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { ABSORPTION } from '../assets/js/numerics/programs/absorption.js';
import { loadFieldsOf, openComputePage, readElement } from './helpers/compute-page.mjs';
import { apart, lineDataset, plantedLine } from './helpers/velocity-line.mjs';
import { fatesOf, velocityReference } from './helpers/velocity-reference.mjs';

test('against CellRank: each cell\'s fate for four types, by the stochastic model', () => {
  const reference = velocityReference();
  const { ends, fates, end_cells: standing } = reference.fates;
  const made = fatesOf({ ...reference, ends });
  assert.deepEqual([made.fates.columns, made.fates.shape], [ends, [reference.cells, ends.length]]);
  assert.ok(apart(made.fates.values, fates) < 1e-5);
  assert.deepEqual([made.summary.end_cells, made.summary.unreached, made.summary.settled], [standing, 0, true]);
});

test('planted: along a line every cell goes to the end its velocity points to, to the other with the layers exchanged, and to either by its place where none leads; a part of the graph with no end has no fate', () => {
  const line = plantedLine();
  const codes = Int32Array.from({ length: 200 }, (_, cell) => (cell < 10 ? 0 : cell >= 190 ? 1 : 2));
  const held = { ...line, pca: Float32Array.from({ length: 200 }, (_, cell) => cell), clusters: { categories: ['first', 'last', 'between'], codes }, ends: ['last', 'first'] };
  const settings = { n_cells: 5, connectivity_weight: 0 };
  const fate = (of, cell, at) => of.fates.values[2 * cell + at];
  const forth = fatesOf(held, settings);
  const back = fatesOf({ ...held, spliced: line.unspliced, unspliced: line.spliced }, settings);
  for (let cell = 20; cell < 180; cell++) {
    assert.ok(fate(forth, cell, 0) > 0.99 && fate(back, cell, 1) > 0.99, `cell ${cell}`);
    assert.ok(Math.abs(fate(forth, cell, 0) + fate(forth, cell, 1) - 1) < 1e-6, `cell ${cell}: its fates sum to 1`);
  }
  // By similarity alone the walk is as likely to go either way: its chance of the last end is its place on the line.
  const alike = fatesOf(held, { ...settings, connectivity_weight: 1 });
  for (let cell = 30; cell < 170; cell += 10) assert.ok(Math.abs(fate(alike, cell, 0) - cell / 200) < 0.05, `cell ${cell}: ${fate(alike, cell, 0)}`);

  // The same line with a second part of the graph beside it, which no end is in.
  const { indptr, indices } = line.graph;
  const cut = 150;
  const rows = Array.from({ length: 200 }, (_, cell) => Array.from(indices.subarray(indptr[cell], indptr[cell + 1])).filter(other => (other < cut) === (cell < cut)));
  const parted = { indptr: Int32Array.from([0, ...rows.map((sum => row => (sum += row.length))(0))]), indices: Int32Array.from(rows.flat()), data: new Float32Array(rows.flat().length).fill(1) };
  const apartCodes = Int32Array.from({ length: 200 }, (_, cell) => (cell < 10 ? 0 : cell >= 140 && cell < cut ? 1 : 2));
  const left = fatesOf({ ...held, graph: parted, clusters: { ...held.clusters, codes: apartCodes } }, settings);
  assert.equal(left.summary.unreached, 200 - cut);
  for (let cell = 0; cell < 200; cell++) assert.equal(Number.isNaN(fate(left, cell, 0)) && Number.isNaN(fate(left, cell, 1)), cell >= cut, `cell ${cell}`);
});

test('planted: a walk that takes a long way round to its ends settles: along thousands of cells in a line, stepping either way alike, a cell\'s chance of the last is its place', () => {
  const n = 3000;
  const beside = Array.from({ length: n }, (_, p) => [p - 1, p + 1].filter(other => other >= 0 && other < n));
  const column = Int32Array.from(beside.flat());
  const { outputs: { fates }, summary } = runInline(ABSORPTION, {
    params: { ends: 2, least: 1e-9, most: 500 },
    inputs: {
      rowStart: Int32Array.from([0, ...beside.map((sum => row => (sum += row.length))(0))]), column, weight: new Float32Array(column.length).fill(1),
      perm: Int32Array.from({ length: n }, (_, p) => p), endCells: Int32Array.from([0, n - 1]),
    },
  });
  assert.ok(summary.residual <= 1e-9, `${summary.residual} left after ${summary.steps} steps`);
  assert.ok(apart(fates, Float64Array.from({ length: 2 * n }, (_, at) => (at % 2 === 0 ? 1 : 0) + ((at % 2 === 0 ? -1 : 1) * Math.floor(at / 2)) / (n - 1))) < 1e-6);
});

test('on a page: the fates of two types are fields from 0 to 1, summed up by type, and what says no fate is refused', async t => {
  const page = await openComputePage(t, { dataset: lineDataset(plantedLine()) });
  loadFieldsOf(t, page);
  const outcome = await page.act('compute.velocity-fates', { terminal_states: { field: 'cell_type', categories: ['alpha', 'gamma'] }, n_cells: 10 });
  assert.deepEqual([outcome.terminal_states, outcome.end_cells], [2, 20]);
  const { result } = indexOf(page.computed.value()).byKey.get('obsm/velocity_fate_probabilities');
  const { parts: { values }, literals } = await readElement(page, result.id, 'obsm', 'velocity_fate_probabilities');
  assert.deepEqual(literals.columns, ['alpha', 'gamma']);
  // The page's graph joins no two types: the cells of the two that are no end have no fate, and the run says how many. The fates of a cell are shares of one.
  const fates = Array.from({ length: values.length / 2 }, (_, cell) => [values[2 * cell], values[2 * cell + 1]]);
  const reached = fates.filter(row => !row.every(Number.isNaN));
  assert.deepEqual([reached.length, outcome.unreached], [100, 100]);
  assert.deepEqual(reached.filter(([alpha, gamma]) => !(alpha >= 0 && gamma >= 0 && Math.abs(alpha + gamma - 1) < 1e-5)), []);
  const { table } = await page.compute.diagnostic('obsm/velocity_fate_probabilities', 'fates');
  assert.deepEqual([table.columns, table.rows.map(([group, cells]) => [group, cells])], [['group', 'cells', 'fate_alpha', 'fate_gamma'], [['alpha', 50], ['beta', 50], ['gamma', 50], ['delta', 50]]]);
  const refused = (params, message) => assert.rejects(page.act('compute.velocity-fates', params), { message }, JSON.stringify(params));
  await refused({}, /Terminal states are needed: a categorical field and its categories/);
  await refused({ terminal_states: { field: 'cell_type', categories: ['alpha'] } }, /names "alpha" alone.*name two or more/);
});
