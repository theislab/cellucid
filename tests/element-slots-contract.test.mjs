/**
 * Where a computed element may be (`data/anndata/element-slots.js`), and
 * the structure table that names those slots (`app/compute/structures.js`,
 * the shared `computed-structures.json`):
 *
 * - each slot's path, form and axis, and whether a modality holds its own;
 *   an element's path in a result and an AnnData, a modality's and raw's;
 * - a slot on the genes and its gene axis say each other, for every slot:
 *   the axis a slot is on, the slot a structure's slot is written in on an
 *   axis, and the gene-column slot of a matrix;
 * - an expression matrix's three spellings (an option's value, a recipe's
 *   reference, a store path) name the same matrix, both ways;
 * - every structure keeps the rules of the table (a value a cell says what a
 *   cell outside the scope holds, only a gene-axis element says what an
 *   unused gene holds, `with` names a latent of the cells), and the document
 *   the packages read writes each structure's form and axis as its slot's.
 *
 * Without it the store, the mount, the copy and the two packages would each
 * keep a slot list of their own, and a slot added in one would be written
 * wrong, or not at all, by the others.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ELEMENT_SLOTS, ELEMENT_SLOT_NAMES, elementGroupPath, elementPath, geneAxisOfSlot, geneSlotOfMatrix, isGeneColumnSlot, matrixPath, matrixRef, matrixValue,
  perCell, slotOf, slotOnGeneAxis, varAxisOf,
} from '../assets/js/data/anndata/element-slots.js';
import { STRUCTURES, STRUCTURE_SLOTS, checkStructure, structuresDocument, structuresJson } from '../assets/js/app/compute/structures.js';

test('each slot says where its elements are, the form they take, the axis of their rows and whether a modality holds its own', () => {
  assert.deepEqual(ELEMENT_SLOT_NAMES, ['obs', 'var', 'raw.var', 'obsm', 'varm', 'raw.varm', 'obsp', 'uns']);
  const table = Object.fromEntries(ELEMENT_SLOT_NAMES.map(slot => [slot, [slotOf(slot).form, slotOf(slot).axis, slotOf(slot).modality]]));
  assert.deepEqual(table, {
    obs: ['column', 'cells', true],
    var: ['column', 'genes', true],
    'raw.var': ['column', 'genes', true],
    obsm: ['array', 'cells', true],
    varm: ['array', 'genes', true],
    'raw.varm': ['array', 'genes', true],
    obsp: ['sparse', 'cells', false],
    uns: ['value', null, true],
  });
  assert.deepEqual(ELEMENT_SLOT_NAMES.filter(perCell), ['obs', 'obsm', 'obsp']);
  assert.ok(Object.isFrozen(ELEMENT_SLOTS) && ELEMENT_SLOT_NAMES.every(slot => Object.isFrozen(ELEMENT_SLOTS[slot])));
  for (const slot of ['layers', 'X', 'raw', 'obs/', '', null, 'toString']) assert.throws(() => slotOf(slot), TypeError, String(slot));
  assert.throws(() => perCell('layers'), TypeError);
});

test('an element\'s path is its slot\'s, below its modality when it is one\'s own; a gene-axis structure on raw.X is on raw\'s genes', () => {
  assert.equal(elementPath({ slot: 'obs', key: 'leiden' }), 'obs/leiden');
  assert.equal(elementPath({ slot: 'raw.var', key: 'highly_variable', modality: null }), 'raw/var/highly_variable');
  assert.equal(elementPath({ slot: 'raw.varm', key: 'PCs' }), 'raw/varm/PCs');
  assert.equal(elementPath({ slot: 'obsm', key: 'X_pca', modality: 'rna' }), 'mod/rna/obsm/X_pca');
  assert.equal(elementPath({ slot: 'raw.var', key: 'means', modality: 'rna' }), 'mod/rna/raw/var/means');
  assert.throws(() => elementPath({ slot: 'layers', key: 'counts' }), TypeError);
  // The group an element is mounted in and found in is the one its path names.
  for (const slot of ELEMENT_SLOT_NAMES) {
    for (const modality of [null, 'rna']) {
      assert.equal(`${elementGroupPath({ slot, modality })}/k`, elementPath({ slot, key: 'k', modality }), `${slot} ${modality}`);
    }
  }
  assert.equal(elementGroupPath({ slot: 'raw.var', modality: 'rna' }), 'mod/rna/raw/var');
  assert.throws(() => elementGroupPath({ slot: 'layers' }), TypeError);

  assert.deepEqual(['obs', 'var', 'obsm', 'varm', 'obsp', 'uns'].map(slot => slotOnGeneAxis(slot, 'raw')), ['obs', 'raw.var', 'obsm', 'raw.varm', 'obsp', 'uns']);
  assert.deepEqual(['var', 'varm'].map(slot => slotOnGeneAxis(slot, 'var')), ['var', 'varm']);
  assert.throws(() => slotOnGeneAxis('var', 'X'), TypeError);
  assert.throws(() => slotOnGeneAxis('layers', 'var'), TypeError);
});

test('a slot on the genes and its gene axis say each other, both ways, for every slot of the table', () => {
  const onGenes = ELEMENT_SLOT_NAMES.filter(slot => slotOf(slot).axis === 'genes');
  assert.deepEqual(onGenes, ['var', 'raw.var', 'varm', 'raw.varm']);
  for (const slot of ELEMENT_SLOT_NAMES) {
    assert.equal(isGeneColumnSlot(slot), slotOf(slot).form === 'column' && slotOf(slot).axis === 'genes', slot);
    if (!onGenes.includes(slot)) {
      // A slot whose rows are not genes has no gene axis, and is itself on either axis.
      assert.throws(() => geneAxisOfSlot(slot), TypeError, slot);
      assert.deepEqual(['var', 'raw'].map(axis => slotOnGeneAxis(slot, axis)), [slot, slot], slot);
      continue;
    }
    const axis = geneAxisOfSlot(slot);
    assert.equal(slotOf(slot).path.startsWith('raw/'), axis === 'raw', `${slot}: raw's gene axis is the slots under raw/`);
    // The structure's slot (`var`, `varm`) whose element on this axis is in this slot, and back.
    const structureSlot = ['var', 'varm'].find(other => slotOnGeneAxis(other, axis) === slot);
    assert.equal(slotOf(structureSlot).form, slotOf(slot).form, slot);
    assert.equal(geneAxisOfSlot(slotOnGeneAxis(structureSlot, axis)), axis, slot);
    const other = axis === 'var' ? 'raw' : 'var';
    assert.equal(geneAxisOfSlot(slotOnGeneAxis(structureSlot, other)), other, slot);
  }
  assert.deepEqual(onGenes.map(geneAxisOfSlot), ['var', 'raw', 'var', 'raw']);
  for (const slot of ['layers', 'X', null]) assert.throws(() => geneAxisOfSlot(slot), TypeError, String(slot));
  assert.throws(() => isGeneColumnSlot('layers'), TypeError);

  // A matrix's gene columns are in the column slot of its gene axis: `raw.var` for raw.X, `var` for X and the layers.
  for (const [value, modality] of [['X', null], ['raw', null], ['layer:counts', null], ['raw', 'rna'], ['layer:counts', 'rna']]) {
    const ref = matrixRef(value, modality);
    const slot = geneSlotOfMatrix(ref);
    assert.ok(isGeneColumnSlot(slot), value);
    assert.equal(geneAxisOfSlot(slot), varAxisOf(ref), value);
  }
  assert.deepEqual(['X', 'raw', 'layer:counts'].map(value => geneSlotOfMatrix(matrixRef(value))), ['var', 'raw.var', 'var']);
  assert.throws(() => geneSlotOfMatrix({ slot: 'obs', key: 'a' }), TypeError);
});

test('an expression matrix is one matrix in its three spellings, of the dataset or of a modality', () => {
  const cases = [
    ['X', null, { slot: 'X', key: null, modality: null }, 'X', 'var'],
    ['raw', null, { slot: 'raw', key: null, modality: null }, 'raw/X', 'raw'],
    ['layer:counts', null, { slot: 'layers', key: 'counts', modality: null }, 'layers/counts', 'var'],
    ['layer:counts', 'rna', { slot: 'layers', key: 'counts', modality: 'rna' }, 'mod/rna/layers/counts', 'var'],
    ['raw', 'rna', { slot: 'raw', key: null, modality: 'rna' }, 'mod/rna/raw/X', 'raw'],
    ['layer:a:b', null, { slot: 'layers', key: 'a:b', modality: null }, 'layers/a:b', 'var'],
  ];
  for (const [value, modality, ref, path, axis] of cases) {
    const made = matrixRef(value, modality);
    assert.deepEqual({ ...made }, ref, value);
    assert.equal(matrixValue(made), value);
    assert.equal(matrixPath(made), path);
    assert.equal(varAxisOf(made), axis);
  }
  for (const value of ['layer:', 'layers/counts', 'raw/X', 'x', '', null]) assert.throws(() => matrixRef(value), TypeError, String(value));
  assert.throws(() => matrixRef('X', ''), TypeError);
  for (const ref of [{ slot: 'X', key: 'counts' }, { slot: 'layers', key: null }, { slot: 'obs', key: 'a' }, null]) {
    assert.throws(() => matrixPath(ref), TypeError);
    assert.throws(() => matrixValue(ref), TypeError);
  }
});

test('every structure keeps the table\'s rules, and a structure that breaks one is refused with its reason', () => {
  assert.deepEqual(STRUCTURE_SLOTS, ['obs', 'var', 'obsm', 'varm', 'obsp', 'uns']);
  for (const [id, structure] of Object.entries(STRUCTURES)) {
    const { axis, form } = ELEMENT_SLOTS[structure.slot];
    assert.equal(axis === 'cells', structure.outside !== null, `${id}: a value a cell, and only it, says what a cell outside holds`);
    if (structure.unused !== null) assert.equal(axis, 'genes', id);
    if (structure.with !== null) assert.deepEqual([ELEMENT_SLOTS[STRUCTURES[structure.with].slot].axis, ELEMENT_SLOTS[STRUCTURES[structure.with].slot].form], ['cells', 'array'], id);
    assert.ok(form !== undefined && Object.isFrozen(structure), id);
  }
  const base = { slot: 'var', encoding: 'array', outside: null, unused: null, lands: null };
  // A latent of the cells, and a column of them: what a gene-axis structure may and may not be written with.
  const table = {
    'obsm.latent': { slot: 'obsm', encoding: 'array', outside: 'nan', unused: null, lands: 'latent' },
    'obs.numbers': { slot: 'obs', encoding: 'array', outside: 'nan', unused: null, lands: 'color' },
  };
  assert.equal(checkStructure('varm.loadings', { ...base, slot: 'varm', unused: 'zero', with: 'obsm.latent' }, table).with, 'obsm.latent');
  assert.equal(checkStructure('var.means', base, table).with, null);
  const refused = [
    ['var.means', { ...base, outside: 'nan' }, /a cell outside the scope holds exactly when it holds a value a cell/],
    ['obs.means', { ...base, slot: 'obs', outside: 'nan', unused: 'nan' }, /says what an unused gene holds, and is not on the genes/],
    ['obs.means', { ...base, slot: 'obs' }, /a cell outside the scope holds exactly when it holds a value a cell/],
    ['raw.var.means', { ...base, slot: 'raw.var' }, /is named by its slot/],
    ['obsm.means', { ...base }, /is named by its slot/],
    ['var.means', { ...base, encoding: 'nullable-integer' }, /has the encoding 'nullable-integer'/],
    ['var.means', { ...base, unused: 'one' }, /unknown rule 'one' for a gene the method did not use/],
    ['var.means', { ...base, lands: 'view' }, /lands as the unknown 'view'/],
    ['varm.loadings', { ...base, slot: 'varm', with: 'obs.numbers' }, /not a latent of the cells/],
    ['varm.loadings', { ...base, slot: 'varm', with: 'obsm.none' }, /not another structure/],
  ];
  for (const [id, structure, pattern] of refused) assert.throws(() => checkStructure(id, structure, table), pattern, id);
});

test('the document the packages read writes each structure\'s slot with its form and axis, and every rule\'s words', () => {
  const document = structuresDocument();
  assert.equal(document.schema, 2);
  assert.deepEqual(JSON.parse(structuresJson()), JSON.parse(JSON.stringify(document)));
  assert.deepEqual(Object.keys(document.structures), Object.keys(STRUCTURES));
  for (const [id, entry] of Object.entries(document.structures)) {
    const structure = STRUCTURES[id];
    assert.deepEqual(entry, { ...structure, form: ELEMENT_SLOTS[structure.slot].form, axis: ELEMENT_SLOTS[structure.slot].axis }, id);
    if (entry.outside !== null) assert.ok(Object.hasOwn(document.outside, entry.outside), id);
    if (entry.unused !== null) assert.ok(Object.hasOwn(document.unused, entry.unused), id);
    if (entry.lands !== null) assert.ok(Object.hasOwn(document.lands, entry.lands), id);
    assert.ok(Object.hasOwn(document.encodings, entry.encoding), id);
  }
});
