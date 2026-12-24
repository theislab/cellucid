/**
 * Contract: what Detailed compares when it groups by a field
 * (`analysis/data/cell-groups.js`): each category with a cell, split by a
 * second field's, in the fields' orders and in the colors of their legends,
 * of all cells, a page's or a first pass's; the same cells are listed once,
 * so what is kept by their values is not computed again. And the pages an
 * analysis with a Run compares (`analysis/data/page-groups.js`), each as the
 * cells the run takes of it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createCellGroups, groupsCompared } from '../assets/js/app/analysis/data/cell-groups.js';
import { pageGroupsOf } from '../assets/js/app/analysis/data/page-groups.js';
import { heldCells } from './helpers/held-cells.mjs';

const MISSING = 255;

function dataLayer() {
  const field = (categories, codes, colors) => ({
    kind: 'category', categories, codes: Uint8Array.from(codes), order: categories.map((_, code) => code), categoryCss: code => colors[code],
  });
  const fields = {
    //                                         cells: 0  1  2  3  4  5  6        7
    type: field(['T', 'empty', '', 'B'],              [3, 0, 0, 2, 0, 3, MISSING, 0], ['#t', '#e', '#n', '#b']),
    sex: field(['F', 'unused', 'M'],                  [0, 2, 0, 2, 2, 0, 0, MISSING], ['#f', '#u', '#m']),
    age: { kind: 'continuous', values: new Float32Array(8) },
  };
  return { fields, ensureObsFieldLoaded: async key => fields[key] };
}

const OPTIONS = { groupBy: 'type', splitBy: '', groups: { mode: 'all' }, cells: 'all' };
const HELD = heldCells(8, { pages: { p1: [0, 1, 6] } });
/** A first pass of the cells before `m`. */
const firstOf = m => ({ m, prefix: {}, cells: cells => cells.filter(cell => cell < m) });
const said = ({ groups }) => groups.map(({ name, series, color, cellIndices }) => [name, series, color, [...cellIndices]]);

test('the categories of a field with a cell, in its order and colors; a cell without one is in none', async () => {
  const groups = createCellGroups(dataLayer());
  assert.deepEqual(said(await groups.read(OPTIONS, HELD)), [['T', undefined, '#t', [1, 2, 4, 7]], ['(empty)', undefined, '#n', [3]], ['B', undefined, '#b', [0, 5]]]);
  assert.deepEqual(said(await groups.read({ ...OPTIONS, groups: { mode: 'subset', ids: ['B'] } }, HELD)).map(([name]) => name), ['B']);
  assert.deepEqual(said(await groups.read({ ...OPTIONS, cells: 'page:p1' }, HELD)), [['T', undefined, '#t', [1]], ['B', undefined, '#b', [0]]]);
  await assert.rejects(groups.read({ ...OPTIONS, groupBy: 'age' }, HELD), { code: 'analysis-not-categorical' });
});

test('groups and splits are listed in the order their fields\' legends list them, each of its own cells and color', async () => {
  const layer = dataLayer();
  layer.fields.type.order = [3, 1, 2, 0];
  layer.fields.sex.order = [2, 1, 0];
  const groups = createCellGroups(layer);
  assert.deepEqual(said(await groups.read(OPTIONS, HELD)), [['B', undefined, '#b', [0, 5]], ['(empty)', undefined, '#n', [3]], ['T', undefined, '#t', [1, 2, 4, 7]]]);
  assert.deepEqual(said(await groups.read({ ...OPTIONS, splitBy: 'sex' }, HELD)).slice(0, 2), [['B', 'M', '#m', []], ['B', 'F', '#f', [0, 5]]]);
});

test('split by a second field: every group has a place for each of its categories shown, one without cells too, in the split\'s color', async () => {
  const groups = createCellGroups(dataLayer());
  assert.deepEqual(said(await groups.read({ ...OPTIONS, splitBy: 'sex' }, HELD)), [
    ['T', 'F', '#f', [2]], ['T', 'M', '#m', [1, 4]], ['(empty)', 'F', '#f', []], ['(empty)', 'M', '#m', [3]], ['B', 'F', '#f', [0, 5]], ['B', 'M', '#m', []],
  ]);
  const { groups: read } = await groups.read({ ...OPTIONS, splitBy: 'sex' }, HELD);
  assert.equal(new Set(read.map(({ id }) => id)).size, read.length);
});

test('the same cells are listed once, under one key; other codes, cells or another first pass are read again', async () => {
  const layer = dataLayer();
  const groups = createCellGroups(layer);
  const first = await groups.read(OPTIONS, HELD);
  layer.fields.type.categoryCss = () => '#new';
  const again = await groups.read(OPTIONS, HELD);
  assert.equal(again.key, first.key);
  assert.ok(again.groups.every((group, at) => group.cellIndices === first.groups[at].cellIndices));
  assert.equal(again.groups[0].color, '#new', 'the color is the field\'s now');
  const shown = heldCells(8, { pages: { p1: [0, 1, 6] }, shown: Uint8Array.of(0, 1, 1, 0, 0, 1, 1, 1) });
  assert.deepEqual(said(await groups.read({ ...OPTIONS, cells: 'visible' }, shown)).map(([name, , , cells]) => [name, cells]), [['T', [1, 2, 7]], ['B', [5]]]);
  assert.deepEqual(said(await groups.read({ ...OPTIONS, cells: 'visible:page:p1' }, shown)).map(([name, , , cells]) => [name, cells]), [['T', [1]]]);
  const pass = await groups.read(OPTIONS, HELD.inPass(firstOf(3)));
  assert.deepEqual(said(pass).map(([name, , , cells]) => [name, cells]), [['T', [1, 2]], ['B', [0]]]);
  layer.fields.type = { ...layer.fields.type, codes: layer.fields.type.codes.slice() };
  const keys = [first.key, pass.key, (await groups.read(OPTIONS, HELD)).key, (await groups.read({ ...OPTIONS, cells: 'page:p1' }, HELD)).key];
  assert.equal(new Set(keys).size, keys.length);
});

test('the pages a run compares are of every cell of them or of those the view shows; one with none shown is left out, one that holds none is not', () => {
  const pages = { p1: [0, 1, 6], p2: [2, 3], p3: [] };
  const ids = Object.keys(pages);
  const groupsOf = held => pageGroupsOf(held, ids);
  const listed = ({ groups }) => groups.map(({ id, cellIndices }) => [id, [...cellIndices]]);
  const held = heldCells(7, { pages });
  const every = groupsOf(held);
  assert.deepEqual(listed(every), [['p1', [0, 1, 6]], ['p2', [2, 3]], ['p3', []]]);
  assert.equal(every.groups[0].name, 'Page p1');
  assert.equal(groupsOf(held).key, every.key, 'the same cells, one key');
  const some = heldCells(7, { pages, shown: Uint8Array.of(1, 0, 0, 0, 1, 1, 1) });
  const visible = groupsOf(some);
  assert.deepEqual(listed(visible), [['p1', [0, 6]], ['p3', []]]);
  assert.deepEqual([visible.leftOut, every.leftOut], [['Page p2'], []]);
  assert.notEqual(visible.key, every.key);
  assert.equal(groupsOf(some).key, visible.key, 'the cells shown of a page are listed once');
  assert.deepEqual(listed(groupsOf(heldCells(7, { pages, shown: new Uint8Array(7).fill(1) }))), listed(every));
  const pass = groupsOf(held.inPass(firstOf(3)));
  assert.deepEqual(listed(pass), [['p1', [0, 1]], ['p2', [2]], ['p3', []]], 'a first pass\'s cells of each');
  assert.notEqual(pass.key, every.key);
});

test('split groups are compared by what they are split into, over all of them; pages and groups as they are', () => {
  const page = (pageName, cells, series) => ({ pageName, cellIndices: Uint32Array.from(cells), ...(series === undefined ? {} : { series }) });
  const said = pages => { const { names, cells } = groupsCompared(pages); return names.map((name, at) => [name, [...cells[at]]]); };
  assert.deepEqual(said([page('T', [1, 2]), page('B', [0])]), [['T', [1, 2]], ['B', [0]]]);
  assert.deepEqual(said([page('T', [2], 'F'), page('T', [1, 4], 'M'), page('B', [0, 5], 'F'), page('B', [], 'M')]), [['F', [2, 0, 5]], ['M', [1, 4]]]);
});
