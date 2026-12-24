/**
 * The method `tissue-neighbors` (`assets/js/app/compute/methods/tissue-neighbors.js`,
 * `kernels/tissue-neighbors.js`, over `numerics/programs/tissue-neighbors.js`),
 * run as the page runs it and held to squidpy's graphs of a planted tissue
 * of four sections that lie on top of each other, and of a planted grid of
 * spots (`scripts/generate-spatial-reference.py`): the same cells joined, at
 * the same distances in float32. What the program answers on larger and
 * odder tissues is `numerics-tissue-neighbors.test.mjs`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { readGraph } from './helpers/dataset-folder.mjs';
import { elementAt, runAlone } from './helpers/graph-tools-reference.mjs';
import { CELLS, REFERENCE, plantedTissue, tissueRead } from './helpers/spatial-reference.mjs';

const NEIGHBORS = methodOf('tissue-neighbors');

/** A run's graph and record, held to be one graph under two values. */
function joined(options, read) {
  const { shape, inputs } = tissueRead(read);
  const { made, resolved } = runAlone(NEIGHBORS, options, shape, inputs);
  const [edges, distances] = ['spatial_connectivities', 'spatial_distances'].map(key => elementAt(made, key, 'obsp').sparse);
  assert.deepEqual([edges.format, edges.shape, distances.shape], ['csr', [shape.cells, shape.cells], [shape.cells, shape.cells]]);
  assert.deepEqual([distances.indptr, distances.indices], [edges.indptr, edges.indices]);
  assert.ok(edges.data.every(weight => weight === 1));
  assert.equal(made.summary.edges, edges.indices.length);
  return { made, params: resolved.params, graph: { indptr: edges.indptr, indices: edges.indices, distances: distances.data }, record: elementAt(made, 'spatial_neighbors', 'uns').value };
}

/** The same cells joined, at squidpy's distances rounded to float32. */
function sameGraph(ours, theirs, what) {
  assert.deepEqual(Array.from(ours.indptr), Array.from(theirs.indptr), `${what}: the rows`);
  assert.deepEqual(Array.from(ours.indices), Array.from(theirs.indices), `${what}: the neighbors`);
  assert.deepEqual(Array.from(ours.distances), Array.from(theirs.distances, Math.fround), `${what}: the distances`);
}

test('the 6 nearest cells of each section are squidpy\'s, as the file stores them, under squidpy\'s keys and with its record', async t => {
  const { reader, places, sections } = await plantedTissue(t);
  const { made, graph, record } = joined({ section_key: 'section' }, { places, sections });
  const [edges, distances] = [await readGraph(reader, 'spatial_connectivities', { directed: true }), await readGraph(reader, 'spatial_distances', { directed: true })];
  sameGraph(graph, { indptr: edges.indptr, indices: edges.indices, distances: distances.data }, 'nearest');
  assert.deepEqual([made.summary.cells, made.summary.sections, made.summary.edges, made.summary.neighbors_median, made.summary.alone, made.summary.without], [CELLS, 4, 6 * CELLS, 6, 0, 0]);
  const middle = Float32Array.from(graph.distances).sort();
  assert.ok(Math.abs(made.summary.distance - (middle[3 * CELLS - 1] + middle[3 * CELLS]) / 2) < 1e-4);
  assert.deepEqual(record, {
    connectivities_key: 'spatial_connectivities', distances_key: 'spatial_distances',
    params: { coord_type: 'generic', n_neighbors: 6, spatial_key: 'spatial', library_key: 'section' },
  });
});

test('one section, a distance, and a distance in micrometers are squidpy\'s too', async t => {
  const { places, sections } = await plantedTissue(t);
  sameGraph(joined({ section_key: false }, { places }).graph, REFERENCE.whole, 'one section');
  const near = joined({ section_key: 'section', rule: 'radius', radius: REFERENCE.radius }, { places, sections });
  sameGraph(near.graph, REFERENCE.within, 'within a distance');
  assert.equal(near.record.params.radius, REFERENCE.radius);
  // A unit of a quarter of a micrometer: the same distance is a quarter as many micrometers.
  const scaled = joined({ section_key: 'section', rule: 'radius', radius: REFERENCE.radius / 4 }, { places, sections, micrometers: 0.25 });
  sameGraph(scaled.graph, REFERENCE.within, 'in micrometers');
  assert.deepEqual([scaled.params.radius, scaled.params.micrometers, scaled.record.params.radius], [REFERENCE.radius / 4, 0.25, REFERENCE.radius]);
  assert.equal(near.params.micrometers, null);
});

test('the spots of a grid: one ring and two are squidpy\'s; Automatic takes the grid where the file says how wide a spot is, and says what a spot is', () => {
  const places = Float32Array.from(REFERENCE.spots.places);
  const sections = { codes: Int32Array.from(REFERENCE.spots.sections), categories: ['a', 'b'] };
  for (const rings of [1, 2]) {
    sameGraph(joined({ section_key: 'section', rule: 'grid', n_rings: rings }, { places, sections }).graph, REFERENCE.spots[`rings${rings}`], `${rings} rings`);
  }
  const taken = joined({ section_key: 'section' }, { places, sections, spot: 55 });
  sameGraph(taken.graph, REFERENCE.spots.rings1, 'Automatic, of spots');
  assert.deepEqual([taken.params.rule, taken.params.n_rings, taken.record.params.coord_type], ['grid', 1, 'grid']);
  assert.match(NEIGHBORS.notes(taken.made.summary).join(' '), /spot holds several cells/);
  assert.equal(joined({ section_key: 'section' }, { places, sections }).params.rule, 'nearest');
});

test('its lines ask squidpy for the rule that ran, of the sections that were read', () => {
  const lines = (asked, read = {}) => NEIGHBORS.code({ ...NEIGHBORS.options.defaults(), ...asked }, read);
  const one = key => ({ slot: 'obs', key, modality: null, from: { file: 'x' }, columns: null });
  assert.equal(lines({ rule: 'nearest', section_key: 'slice' }), 'sq.gr.spatial_neighbors_knn(adata, spatial_key="spatial", library_key="slice", n_neighs=6)');
  assert.equal(lines({ rule: 'radius', radius: 30, micrometers: 0.25, section_key: false }), 'sq.gr.spatial_neighbors_radius(adata, spatial_key="spatial", radius=120)');
  const both = lines({ rule: 'grid', n_rings: 2 }, { places: one('spatial'), sections: one('slice'), within: one('donor') }).split('\n');
  assert.match(both[0], /^adata\.obs\["tissue_section"\] = .*"donor".*"slice"/);
  assert.equal(both[1], 'sq.gr.spatial_neighbors_grid(adata, spatial_key="spatial", library_key="tissue_section", n_neighs=6, n_rings=2)');
});

test('cells with no place are left out and counted, and none with one is refused in words', async t => {
  const { places, sections } = await plantedTissue(t);
  const codes = Int32Array.from(sections.codes);
  codes.fill(-1, 0, 7);
  const { made, graph } = joined({ section_key: 'section' }, { places, sections: { ...sections, codes } });
  assert.deepEqual([made.summary.cells, made.summary.without, made.summary.alone], [CELLS - 7, 7, 0]);
  assert.ok(graph.indptr[7] === 0 && graph.indices.every(cell => cell >= 7));
  assert.match(NEIGHBORS.notes(made.summary)[0], /^7 cells have no place/);
  let refusal = null;
  assert.throws(() => joined({ section_key: 'section' }, { places, sections: { ...sections, codes: new Int32Array(CELLS).fill(-1) } }), error => { refusal = error; return error.code === 'no-cell-placed'; });
  assert.match(NEIGHBORS.refusals[refusal.code](refusal.facts), /^None of the cells here \(480 cells\) has a place/);
});
