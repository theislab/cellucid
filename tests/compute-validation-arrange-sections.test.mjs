/**
 * The method `arrange-sections` (`assets/js/app/compute/methods/arrange-sections.js`,
 * `kernels/arrange-sections.js`, over `numerics/programs/section-grid.js`),
 * run as the page runs it. No package lays sections out as one function, so
 * it is held to what a person relies on, computed here from the coordinates
 * given and those made: every section moved as a whole and none turned or
 * scaled, no two sections' boxes meeting, and the record's shift taking a
 * coordinate of the file to the one shown; and to its lines in NumPy and
 * pandas, bit for bit, on the fixture they wrote
 * (`scripts/generate-trajectory-fixtures.py` `sections_side_by_side`).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { gridColumns } from '../assets/js/numerics/programs/section-grid.js';
import { sourceReader } from './helpers/compute-reads.mjs';
import { readCodes, readRows } from './helpers/dataset-folder.mjs';
import { elementAt, runAlone } from './helpers/graph-tools-reference.mjs';

const SECTIONS = methodOf('arrange-sections');
const names = (letter, count) => Array.from({ length: count }, (_, at) => `${letter}${at + 1}`);

/** Cells of `count` sections, each at an origin and of a size of its own, on top of each other. */
function planted({ count, dims, each = 40, withins = 1 }) {
  const { unit } = makeStream(count * 10 + dims);
  const sections = count * withins;
  const cells = sections * each;
  const codes = new Int32Array(cells);
  const within = new Int32Array(withins > 1 ? cells : 0);
  const places = new Float32Array(cells * dims);
  for (let cell = 0; cell < cells; cell++) {
    const section = (cell * 7) % sections;
    codes[cell] = section % count;
    if (withins > 1) within[cell] = Math.floor(section / count);
    const size = 3000 + 500 * (section % 5);
    places[cell * dims] = -2000 + (section % 3) * 700 + unit() * size;
    places[cell * dims + 1] = 9000 + unit() * size * 1.5;
    if (dims === 3) places[cell * dims + 2] = unit() * 40;
  }
  return { cells, places, codes, within };
}

function laid({ cells, places, codes, within }, { dims, count, withins = 1, key = 'spatial', first = { sections: [], within: [] } }) {
  const counted = within.length > 0;
  const labelingOf = (field, letter, categories, named) => ({ key: field, categories, first: { categories: named.map(code => names(letter, categories)[code]), codes: named } });
  const shape = {
    cells, embeddings: { embedding: { key, dims } },
    labelings: { sections: labelingOf('slice', 's', count, first.sections), within: counted ? labelingOf('donor', 'd', withins, first.within) : null },
  };
  const { made } = runAlone(SECTIONS, { section_key: 'slice', within_key: counted ? 'donor' : null }, shape, {
    embedding: { key, parts: { values: places } },
    sections: { key: 'slice', parts: { codes }, categories: names('s', count) },
    within: counted ? { key: 'donor', parts: { codes: within }, categories: names('d', withins) } : { key: null, parts: { codes: within } },
  });
  const { values, shape: size } = elementAt(made, `${key}_sections`, 'obsm').array;
  assert.deepEqual(size, [cells, dims]);
  return { made, values, record: elementAt(made, `${key}_sections`, 'uns').value };
}

test('sections side by side: each is moved as a whole, no two boxes meet, in 1, 2, 31 and 1,000 sections of two and three dimensions', () => {
  for (const count of [1, 2, 31, 1000]) {
    for (const dims of [2, 3]) {
      const what = `${count} sections, ${dims}D`;
      const given = planted({ count, dims });
      const { made, values, record } = laid(given, { dims, count });
      assert.deepEqual([made.summary.cells, made.summary.without, made.summary.sections], [given.cells, 0, count], what);
      assert.deepEqual(record.sections, names('s', count), `${what}: in the order of the categories`);
      assert.deepEqual([record.basis, record.section_key, record.within_key, record.columns], ['spatial', 'slice', null, made.summary.grid_columns]);
      assert.deepEqual(record.shift.shape, [count, 2]);

      const boxes = Array.from({ length: count }, () => [Infinity, -Infinity, Infinity, -Infinity]);
      for (let cell = 0; cell < given.cells; cell++) {
        const section = given.codes[cell];
        for (const axis of [0, 1]) {
          const at = cell * dims + axis;
          assert.equal(values[at], Math.fround(given.places[at] + record.shift.$array[section * 2 + axis]), `${what}: cell ${cell}`);
          boxes[section][axis * 2] = Math.min(boxes[section][axis * 2], values[at]);
          boxes[section][axis * 2 + 1] = Math.max(boxes[section][axis * 2 + 1], values[at]);
        }
        if (dims === 3) assert.equal(values[cell * 3 + 2], given.places[cell * 3 + 2], `${what}: the depth stays`);
      }
      // By their left edge, a box is compared with those it could still meet.
      const order = boxes.map((box, section) => ({ box, section })).sort((a, b) => a.box[0] - b.box[0]);
      for (let i = 0; i < count; i++) {
        for (let j = i + 1; j < count && order[j].box[0] <= order[i].box[1]; j++) {
          const [a, b] = [order[i].box, order[j].box];
          assert.ok(a[3] < b[2] || b[3] < a[2], `${what}: ${order[i].section} and ${order[j].section} meet`);
        }
      }
      // As near a square as it goes: a grid of one column more or fewer is no smaller on its longer side.
      const { grid_columns: columns, grid_rows: rows } = made.summary;
      assert.equal(rows, Math.ceil(count / columns), what);
    }
  }
  assert.deepEqual([[1, 1, 1], [6, 1, 1], [31, 1, 1], [4, 3, 1], [4, 1, 9]].map(of => gridColumns(...of)), [1, 2, 6, 1, 4]);
});

test('sections counted within a field stand in its order, and a cell of none or of no finite place has no place', () => {
  const given = planted({ count: 3, dims: 2, withins: 4 });
  given.codes[5] = -1;
  given.within[6] = -1;
  given.places[7 * 2 + 1] = NaN;
  // Slice s2 of donor d3 holds no cell.
  for (let cell = 0; cell < given.cells; cell++) if (given.codes[cell] === 1 && given.within[cell] === 2) given.codes[cell] = -1;
  const without = given.codes.filter((code, cell) => code < 0 || given.within[cell] < 0 || cell === 7).length;
  const { made, values, record } = laid(given, { dims: 2, count: 3, withins: 4 });
  assert.deepEqual([made.summary.sections, made.summary.without], [11, without]);
  assert.deepEqual(record.within.map((donor, at) => `${donor} ${record.sections[at]}`).slice(0, 8), ['d1 s1', 'd1 s2', 'd1 s3', 'd2 s1', 'd2 s2', 'd2 s3', 'd3 s1', 'd3 s3']);
  for (const cell of [5, 6, 7]) assert.ok(Number.isNaN(values[cell * 2]) && Number.isNaN(values[cell * 2 + 1]), `cell ${cell}`);
  assert.match(SECTIONS.notes(made.summary).join(' '), new RegExp(`^${without} cells have no place`));

});

test('the sections named first stand first, and the others follow as they are stored: the grid of the same sections stored in that order', () => {
  const [count, withins] = [5, 3];
  const given = planted({ count, dims: 2, withins });
  const [order, donors] = [[3, 0, 1, 2, 4], [1, 2, 0]];
  const first = { sections: [3], within: [1, 2] };
  const { values, record } = laid(given, { dims: 2, count, withins, first });
  // The same cells, their sections numbered in that order.
  const numbered = { ...given, codes: given.codes.map(code => order.indexOf(code)), within: given.within.map(code => donors.indexOf(code)) };
  const same = laid(numbered, { dims: 2, count, withins });
  assert.deepEqual(values, same.values);
  assert.deepEqual(record.shift, same.record.shift);
  assert.deepEqual(record.within.map((donor, at) => `${donor} ${record.sections[at]}`).slice(0, 7), ['d2 s4', 'd2 s1', 'd2 s2', 'd2 s3', 'd2 s5', 'd3 s4', 'd3 s1']);
  // Its lines take the categories so before their codes are read, and say nothing of an order that is the file's.
  const lines = asked => SECTIONS.code({ ...SECTIONS.options.defaults(), section_key: 'slice', ...asked });
  assert.match(lines({ section_order: { field: 'slice', categories: ['s4'] } }), /first = \["s4"\]\nsections = sorted\(.*\nsection = .*reorder_categories\(sections\)\.cat\.codes/);
  assert.equal(lines({ section_order: { field: 'slice', categories: [] } }), lines({}));
});

test('cells that leave nothing to lay are refused: none with a place, and sections of one point each', () => {
  const none = new Int32Array(0);
  const refused = (places, codes, expected) => assert.throws(
    () => laid({ cells: codes.length, places: Float32Array.from(places), codes: Int32Array.from(codes), within: none }, { dims: 2, count: 2 }),
    ({ code, facts }) => {
      assert.deepEqual([code, facts], expected);
      assert.ok(SECTIONS.refusals[code](facts).length > 0);
      return true;
    }
  );
  refused([1, 2, 3, 4, 5, 6], [-1, -1, -1], ['no-cell-placed', { cells: 3 }]);
  refused([NaN, 2, 3, Infinity], [0, 1], ['no-cell-placed', { cells: 2 }]);
  refused([1, 2, 1, 2, 7, 8], [0, 0, 1], ['sections-at-one-point', { cells: 3, sections: 2 }]);
  // One section with an extent gives the others a field.
  assert.deepEqual(laid({ cells: 3, places: Float32Array.of(1, 2, 5, 2, 7, 8), codes: Int32Array.of(0, 0, 1), within: none }, { dims: 2, count: 2 }).made.summary.sections, 2);
});

test('on the first-class fixture the coordinates are the bits its NumPy lines wrote', async t => {
  const name = 'compute-embeddings-first-class.h5ad';
  const reader = await sourceReader(t, { file: new File([readFileSync(new URL(`./browser/fixtures/${name}`, import.meta.url))], name) });
  const cells = 400;
  const places = await readRows(reader, 'X_umap', cells, 2);
  const { codes, categories } = await readCodes(reader, 'cell_type', cells);
  const { values } = laid({ cells, places, codes, within: new Int32Array(0) }, { dims: 2, count: categories.length, key: 'X_umap' });
  assert.deepEqual(values, await readRows(reader, 'X_umap_sections', cells, 2));
});

test('the result is named after its coordinates, and its lines write the same key', () => {
  for (const [basis, key] of [['spatial', 'spatial_sections'], ['X_spatial_coords', 'X_spatial_coords_sections'], ['rna:spatial', 'spatial_sections']]) {
    const params = { ...SECTIONS.options.defaults(), section_key: 'slice', basis };
    assert.equal(SECTIONS.name.base(params), key);
    assert.ok(SECTIONS.code(params).includes(`.obsm["${key}"] = `), basis);
  }
});
