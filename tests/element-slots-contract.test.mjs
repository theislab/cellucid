/**
 * Where a computed element may be (`data/anndata/element-slots.js`), and
 * the structure table that names those slots (`app/compute/structures.js`,
 * the shared `computed-structures.json`):
 *
 * - each slot's path, forms and axis, and whether a modality holds its own;
 *   the form an element takes (its slot's first unless its structure names
 *   another of the slot's); an element's path in a result and an AnnData, a
 *   modality's and raw's;
 * - a slot on the genes and its gene axis say each other, for every slot:
 *   the axis a slot is on, the slot a structure's slot is written in on an
 *   axis, and the gene-column slot of a matrix;
 * - an expression matrix's three spellings (an option's value, a recipe's
 *   reference, a store path) name the same matrix, both ways;
 * - a modality's per-cell element as the cells present it
 *   (`obs['rna:cell_type']`) and as it is (the modality's `cell_type`) say
 *   each other, both ways;
 * - every structure keeps the rules of the table (a value a cell says what a
 *   cell outside the scope holds, only a gene-axis element says what an
 *   unused gene holds, `with` names an array of the cells, a form is written
 *   in its own encodings, only an `uns` element follows a labeling), every
 *   form a slot takes is some structure's, and the document the packages
 *   read (schema 5) writes each structure's form and its slot's axis, and
 *   the records that name a column (`groupings`), the one rule of what
 *   follows a renamed column.
 *
 * Without it the store, the mount, the copy and the two packages would each
 * keep a slot list of their own, and a slot added in one would be written
 * wrong, or not at all, by the others.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ELEMENT_FORMS, ELEMENT_SLOTS, ELEMENT_SLOT_NAMES, elementGroupPath, elementPath, formOf, geneAxisOfSlot, geneSlotOfMatrix, isGeneColumnSlot, matrixPath, matrixRef,
  matrixValue, ownRef, perCell, presentedRef, slotOf, slotOnGeneAxis, varAxisOf,
} from '../assets/js/data/anndata/element-slots.js';
import { STRUCTURES, STRUCTURE_SLOTS, checkStructure, structuresDocument } from '../assets/js/app/compute/structures.js';
import { categoryNamesAfter, renamedGrouping as renamedRecord } from '../assets/js/data/anndata/grouping-names.js';
import { CONSUMERS, GROUPINGS, STRUCTURE_HOMES, groupingOf, movedGroupingKey, renamedColumnNote } from '../assets/js/data/anndata/structure-homes.js';

test('each slot says where its elements are, the form they take, the axis of their rows and whether a modality holds its own', () => {
  assert.deepEqual(ELEMENT_SLOT_NAMES, ['obs', 'var', 'raw.var', 'obsm', 'varm', 'raw.varm', 'obsp', 'layers', 'uns']);
  const table = Object.fromEntries(ELEMENT_SLOT_NAMES.map(slot => [slot, [slotOf(slot).form, slotOf(slot).axis, slotOf(slot).modality]]));
  assert.deepEqual(table, {
    obs: ['column', 'cells', true],
    var: ['column', 'genes', true],
    'raw.var': ['column', 'genes', true],
    obsm: ['array', 'cells', true],
    varm: ['array', 'genes', true],
    'raw.varm': ['array', 'genes', true],
    obsp: ['sparse', 'cells', false],
    layers: ['matrix', null, true],
    uns: ['value', null, true],
  });
  assert.deepEqual(ELEMENT_SLOT_NAMES.filter(perCell), ['obs', 'obsm', 'obsp']);
  assert.ok(Object.isFrozen(ELEMENT_SLOTS) && ELEMENT_SLOT_NAMES.every(slot => Object.isFrozen(ELEMENT_SLOTS[slot]) && Object.isFrozen(ELEMENT_SLOTS[slot].forms)));
  for (const slot of ['varp', 'X', 'raw', 'obs/', '', null, 'toString']) assert.throws(() => slotOf(slot), TypeError, String(slot));
  assert.throws(() => perCell('varp'), TypeError);
});

test('a slot takes its forms, its first the form of an element whose structure names none; a form it does not take is refused', () => {
  const forms = Object.fromEntries(ELEMENT_SLOT_NAMES.map(slot => [slot, [...slotOf(slot).forms]]));
  assert.deepEqual(forms, {
    obs: ['column'],
    var: ['column'],
    'raw.var': ['column'],
    obsm: ['array', 'frame'],
    varm: ['array', 'frame'],
    'raw.varm': ['array', 'frame'],
    obsp: ['sparse'],
    layers: ['matrix'],
    uns: ['value', 'table', 'cell', 'cells'],
  });
  assert.deepEqual(Object.keys(ELEMENT_FORMS), ['column', 'array', 'frame', 'sparse', 'value', 'table', 'cell', 'cells', 'matrix']);
  for (const slot of ELEMENT_SLOT_NAMES) {
    const { form, forms: taken } = slotOf(slot);
    assert.equal(taken[0], form, slot);
    assert.equal(formOf(slot), form, slot);
    assert.equal(formOf({ slot }), form, slot);
    assert.equal(formOf({ slot, form: null }), form, slot);
    for (const each of taken) {
      assert.ok(Object.hasOwn(ELEMENT_FORMS, each), `${slot}: ${each}`);
      assert.equal(formOf({ slot, form: each }), each, `${slot}: ${each}`);
    }
    for (const other of Object.keys(ELEMENT_FORMS).filter(each => !taken.includes(each))) assert.throws(() => formOf({ slot, form: other }), TypeError, `${slot}: ${other}`);
    // A form never moves an element: its path is its slot's.
    assert.equal(elementPath({ slot, key: 'k' }), `${slotOf(slot).path}/k`);
  }
  // Raw's gene axis takes the forms of the slot it stands for.
  for (const structureSlot of ['var', 'varm']) assert.deepEqual(slotOf(slotOnGeneAxis(structureSlot, 'raw')).forms, slotOf(structureSlot).forms);
  for (const bad of ['varp', null, undefined, { slot: 'varp' }, { form: 'array' }]) assert.throws(() => formOf(/** @type {any} */ (bad)), TypeError, String(bad));
});

test('an element\'s path is its slot\'s, below its modality when it is one\'s own; a gene-axis structure on raw.X is on raw\'s genes', () => {
  assert.equal(elementPath({ slot: 'obs', key: 'leiden' }), 'obs/leiden');
  assert.equal(elementPath({ slot: 'raw.var', key: 'highly_variable', modality: null }), 'raw/var/highly_variable');
  assert.equal(elementPath({ slot: 'raw.varm', key: 'PCs' }), 'raw/varm/PCs');
  assert.equal(elementPath({ slot: 'obsm', key: 'X_pca', modality: 'rna' }), 'mod/rna/obsm/X_pca');
  assert.equal(elementPath({ slot: 'raw.var', key: 'means', modality: 'rna' }), 'mod/rna/raw/var/means');
  assert.equal(elementPath({ slot: 'layers', key: 'decontXcounts', modality: 'rna' }), 'mod/rna/layers/decontXcounts');
  assert.throws(() => elementPath({ slot: 'varp', key: 'counts' }), TypeError);
  // The group an element is mounted in and found in is the one its path names.
  for (const slot of ELEMENT_SLOT_NAMES) {
    for (const modality of [null, 'rna']) {
      assert.equal(`${elementGroupPath({ slot, modality })}/k`, elementPath({ slot, key: 'k', modality }), `${slot} ${modality}`);
    }
  }
  assert.equal(elementGroupPath({ slot: 'raw.var', modality: 'rna' }), 'mod/rna/raw/var');
  assert.throws(() => elementGroupPath({ slot: 'varp' }), TypeError);

  assert.deepEqual(['obs', 'var', 'obsm', 'varm', 'obsp', 'layers', 'uns'].map(slot => slotOnGeneAxis(slot, 'raw')), ['obs', 'raw.var', 'obsm', 'raw.varm', 'obsp', 'layers', 'uns']);
  assert.deepEqual(['var', 'varm'].map(slot => slotOnGeneAxis(slot, 'var')), ['var', 'varm']);
  assert.throws(() => slotOnGeneAxis('var', 'X'), TypeError);
  assert.throws(() => slotOnGeneAxis('varp', 'var'), TypeError);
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
  assert.throws(() => isGeneColumnSlot('varp'), TypeError);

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

test('a modality\'s per-cell element and the name the cells present it by say each other, both ways; any other element is where it is', () => {
  const modalities = ['rna', 'rna:x', 'adt'];
  for (const element of [
    { slot: 'obs', key: 'cell_type', modality: 'rna' }, { slot: 'obsm', key: 'X_pca', modality: 'adt' }, { slot: 'obsp', key: 'connectivities', modality: 'rna' },
    { slot: 'obs', key: 'y', modality: 'rna:x' }, { slot: 'obs', key: 'leiden', modality: null },
  ]) {
    assert.deepEqual(ownRef(presentedRef(element), modalities), element, JSON.stringify(element));
  }
  // An element of no axis of the cells keeps its modality; a name of no modality is the dataset's.
  assert.deepEqual(ownRef({ slot: 'uns', key: 'paga', modality: 'rna' }, modalities), { slot: 'uns', key: 'paga', modality: 'rna' });
  assert.deepEqual(ownRef({ slot: 'uns', key: 'rna:paga' }, modalities), { slot: 'uns', key: 'rna:paga', modality: null });
  assert.deepEqual(ownRef({ slot: 'obs', key: 'prot:cd3' }, modalities), { slot: 'obs', key: 'prot:cd3', modality: null });
  assert.deepEqual(ownRef({ slot: 'obs', key: 'rna:' }, modalities), { slot: 'obs', key: 'rna:', modality: null });
  assert.deepEqual(ownRef({ slot: 'obs', key: 'rna:cell_type' }, null), { slot: 'obs', key: 'rna:cell_type', modality: null }, 'one feature space has no modality');
});

test('every structure keeps the table\'s rules, and a structure that breaks one is refused with its reason', () => {
  assert.deepEqual(STRUCTURE_SLOTS, ['obs', 'var', 'obsm', 'varm', 'obsp', 'layers', 'uns']);
  // The encodings each form is written in: one rule the table's rows are checked by.
  const encodingsOf = { column: ['categorical', 'array'], array: ['array'], frame: ['dataframe'], sparse: ['csr_matrix'], value: ['dict', 'array'], table: ['dataframe'], cell: ['numeric-scalar'], cells: ['string-array'], matrix: ['matrix'] };
  assert.deepEqual(Object.keys(encodingsOf), Object.keys(ELEMENT_FORMS));
  for (const [id, structure] of Object.entries(STRUCTURES)) {
    const { axis, forms } = ELEMENT_SLOTS[structure.slot];
    assert.equal(axis === 'cells', structure.outside !== null, `${id}: a value a cell, and only it, says what a cell outside holds`);
    if (structure.unused !== null) assert.equal(axis, 'genes', id);
    if (structure.with !== null) assert.deepEqual([ELEMENT_SLOTS[STRUCTURES[structure.with].slot].axis, STRUCTURES[structure.with].form], ['cells', 'array'], id);
    if (structure.follows !== null) assert.equal(structure.slot, 'uns', id);
    assert.ok(forms.includes(structure.form), id);
    assert.ok(encodingsOf[structure.form].includes(structure.encoding), `${id}: a ${structure.form} written as ${structure.encoding}`);
    assert.ok(Object.isFrozen(structure), id);
  }
  // Every form a slot takes is some structure's, so each writer of a form runs on a structure's values.
  for (const slot of STRUCTURE_SLOTS) {
    for (const form of ELEMENT_SLOTS[slot].forms) assert.ok(Object.values(STRUCTURES).some(structure => structure.slot === slot && structure.form === form), `${slot}: ${form}`);
  }
  const base = { slot: 'var', encoding: 'array', outside: null, unused: null, lands: null };
  // A latent of the cells, a column of them, and a frame of them: what a gene-axis structure may and may not be written with.
  const table = {
    'obsm.latent': { slot: 'obsm', encoding: 'array', outside: 'nan', unused: null, lands: 'latent' },
    'obs.numbers': { slot: 'obs', encoding: 'array', outside: 'nan', unused: null, lands: 'color' },
    'obsm.table': { slot: 'obsm', form: 'frame', encoding: 'dataframe', outside: 'nan', unused: null, lands: null },
  };
  assert.equal(checkStructure('varm.loadings', { ...base, slot: 'varm', unused: 'zero', with: 'obsm.latent' }, table).with, 'obsm.latent');
  assert.equal(checkStructure('var.means', base, table).with, null);
  // A form is the slot's first unless the structure names another; with, follows, parts and record are null unless said.
  const unsaid = { with: null, follows: null, parts: null, record: null };
  assert.deepEqual({ ...checkStructure('var.means', base, table) }, { ...base, form: 'column', ...unsaid });
  assert.deepEqual({ ...checkStructure('var.means', { ...base, form: null, ...unsaid }, table) }, { ...base, form: 'column', ...unsaid });
  const uns = { slot: 'uns', outside: null, unused: null, lands: null };
  assert.equal(checkStructure('uns.cell', { ...uns, form: 'cell', encoding: 'numeric-scalar' }, table).form, 'cell');
  assert.equal(checkStructure('uns.sizes', { ...uns, encoding: 'array', follows: 'labeling' }, table).follows, 'labeling');
  assert.deepEqual([checkStructure('uns.pairs', { ...uns, form: 'table', encoding: 'dataframe', follows: 'labeling' }, table)].map(({ form, follows }) => [form, follows]), [['table', 'labeling']]);
  assert.equal(checkStructure('varm.table', { ...base, slot: 'varm', form: 'frame', encoding: 'dataframe', unused: 'nan' }, table).form, 'frame');
  assert.equal(checkStructure('uns.values', { ...uns, encoding: 'array', with: 'obsm.latent' }, table).with, 'obsm.latent');
  // Read as parts: a record of uns, its arrays from itself as the reader of its record reads them (a graph of groups:
  // its upper triangle and its places), and each cell's group from the labeling it follows.
  const recordParts = { edgeA: 'uns', edgeB: 'uns', edgeW: 'uns', pos: 'uns' };
  const groups = { ...uns, encoding: 'dict', follows: 'labeling', parts: { codes: 'obs', ...recordParts }, record: 'paga-record' };
  assert.deepEqual({ ...checkStructure('uns.groups', groups, table).parts }, { codes: 'obs', ...recordParts });
  assert.equal(checkStructure('uns.groups', groups, table).record, 'paga-record');
  assert.ok(Object.isFrozen(checkStructure('uns.groups', groups, table).parts));
  assert.deepEqual({ ...checkStructure('uns.lists', { ...uns, encoding: 'dict', parts: recordParts, record: 'paga-record' }, table).parts }, recordParts);
  const refused = [
    ['var.means', { ...base, outside: 'nan' }, { code: 'structure-outside-cells-only' }],
    ['obs.means', { ...base, slot: 'obs', outside: 'nan', unused: 'nan' }, { code: 'structure-unused-genes-only' }],
    ['obs.means', { ...base, slot: 'obs' }, { code: 'structure-outside-cells-only' }],
    ['raw.var.means', { ...base, slot: 'raw.var' }, { code: 'structure-slot' }],
    ['obsm.means', { ...base }, { code: 'structure-slot' }],
    ['var.means', { ...base, encoding: 'nullable-integer' }, { code: 'structure-encoding-unknown' }],
    ['var.means', { ...base, unused: 'one' }, { code: 'structure-unused-rule' }],
    ['var.means', { ...base, lands: 'view' }, { code: 'structure-landing' }],
    ['varm.loadings', { ...base, slot: 'varm', with: 'obs.numbers' }, { code: 'structure-with-cells-array' }],
    ['varm.loadings', { ...base, slot: 'varm', with: 'obsm.table' }, { code: 'structure-with-cells-array' }],
    ['varm.loadings', { ...base, slot: 'varm', with: 'obsm.none' }, { code: 'structure-with-unknown' }],
    // A form the slot does not take, and a slot's first form said aloud, which has one spelling: unsaid.
    ['var.means', { ...base, form: 'frame' }, { code: 'structure-form' }],
    ['obsm.means', { ...base, slot: 'obsm', outside: 'nan', form: 'array' }, { code: 'structure-form' }],
    ['uns.cell', { ...uns, form: 'cells ', encoding: 'string-array' }, { code: 'structure-form' }],
    // Each form is written in its own encodings.
    ['obsm.table', { ...base, slot: 'obsm', outside: 'nan', form: 'frame', encoding: 'array' }, { code: 'structure-form-encoding' }],
    ['obsm.means', { ...base, slot: 'obsm', outside: 'nan', encoding: 'dataframe' }, { code: 'structure-form-encoding' }],
    ['uns.cell', { ...uns, form: 'cell', encoding: 'array' }, { code: 'structure-form-encoding' }],
    ['uns.cells', { ...uns, form: 'cells', encoding: 'dict' }, { code: 'structure-form-encoding' }],
    ['uns.record', { ...uns, encoding: 'string-array' }, { code: 'structure-form-encoding' }],
    ['uns.record', { ...uns, encoding: 'dataframe' }, { code: 'structure-form-encoding' }],
    ['uns.pairs', { ...uns, form: 'table', encoding: 'dict' }, { code: 'structure-form-encoding' }],
    ['obs.labels', { ...base, slot: 'obs', outside: 'missing', encoding: 'csr_matrix' }, { code: 'structure-form-encoding' }],
    ['layers.counts', { ...base, slot: 'layers', encoding: 'csr_matrix' }, { code: 'structure-form-encoding' }],
    // A matrix is on the cells and the genes both: what it says nothing of is the matrix it is made of, never a rule's.
    ['layers.counts', { ...base, slot: 'layers', encoding: 'matrix', outside: 'nan' }, { code: 'structure-outside-cells-only' }],
    ['var.means', { ...base, encoding: 'numeric-scalar' }, { code: 'structure-form-encoding' }],
    // Only an uns value follows a labeling, and only a rule the table has.
    ['obs.sizes', { ...base, slot: 'obs', outside: 'nan', follows: 'labeling' }, { code: 'structure-follows-uns-only' }],
    ['var.sizes', { ...base, follows: 'labeling' }, { code: 'structure-follows-uns-only' }],
    ['uns.sizes', { ...uns, encoding: 'array', follows: 'groups' }, { code: 'structure-follows-rule' }],
    // Read as parts: only a record of uns, by parts it names, each from uns or (each cell's group) the labeling it follows.
    ['uns.groups', { ...groups, encoding: 'array' }, { code: 'structure-parts-record' }],
    ['obs.groups', { ...base, slot: 'obs', outside: 'nan', parts: { codes: 'obs' } }, { code: 'structure-parts-record' }],
    ['uns.groups', { ...groups, parts: {} }, { code: 'structure-parts-none' }],
    ['uns.groups', { ...groups, parts: { codes: 'obsm' } }, { code: 'structure-part-slot' }],
    ['uns.groups', { ...groups, follows: null }, { code: 'structure-parts-labeling' }],
    // Its uns parts are its record reader's, named exactly when it is read as parts.
    ['uns.groups', { ...groups, record: null }, { code: 'structure-parts-reader' }],
    ['uns.groups', { ...groups, record: 'dendrogram-record' }, { code: 'structure-parts-reader-unknown' }],
    ['uns.groups', { ...groups, parts: { codes: 'obs', edges: 'uns' } }, { code: 'structure-parts-reader-differs' }],
    ['uns.groups', { ...groups, parts: { codes: 'obs', ...recordParts, more: 'uns' } }, { code: 'structure-parts-reader-differs' }],
    ['uns.record', { ...uns, encoding: 'dict', record: 'paga-record' }, { code: 'structure-reader-without-parts' }],
  ];
  for (const [id, structure, refusal] of refused) assert.throws(() => checkStructure(id, structure, table), refusal, id);
});

test('the document the packages read (schema 5) writes each structure with its form and its slot\'s axis, every rule\'s words, and scanpy\'s records that name a column', () => {
  const document = structuresDocument();
  assert.equal(document.schema, 5);
  assert.deepEqual(document.groupings, GROUPINGS);
  // Plain JSON: what the document holds is what its file holds.
  assert.deepEqual(JSON.parse(JSON.stringify(document)), document);
  assert.deepEqual(Object.keys(document.structures), Object.keys(STRUCTURES));
  assert.deepEqual(document.forms, ELEMENT_FORMS);
  for (const [id, entry] of Object.entries(document.structures)) {
    const structure = STRUCTURES[id];
    // Every property but how a step of the app reads it as parts, which no writer needs.
    const { parts: _parts, record: _record, ...written } = structure;
    assert.deepEqual(entry, { ...written, axis: ELEMENT_SLOTS[structure.slot].axis, ...STRUCTURE_HOMES[id] }, id);
    // A writer keys by (form, axis): the form is the structure's own, which a slot of several forms does not say.
    assert.equal(entry.form, formOf(structure), id);
    assert.ok(Object.hasOwn(document.forms, entry.form), id);
    if (entry.outside !== null) assert.ok(Object.hasOwn(document.outside, entry.outside), id);
    if (entry.unused !== null) assert.ok(Object.hasOwn(document.unused, entry.unused), id);
    if (entry.lands !== null) assert.ok(Object.hasOwn(document.lands, entry.lands), id);
    if (entry.follows !== null) assert.ok(Object.hasOwn(document.follows, entry.follows), id);
    assert.ok(Object.hasOwn(document.encodings, entry.encoding), id);
  }
});

test('the records that name a column follow its rename by one rule: each kind told by its members, named in its form, keyed ones moved, any other record as it is', () => {
  const names = new Map([['leiden', 'cluster'], ['batch', 'donor']]);
  const renamedGrouping = (record, columns) => renamedRecord(record, { columns, categoriesOf: () => null });
  // A record of each kind, as scanpy writes it, naming a column renamed.
  const markers = { params: { groupby: 'leiden', reference: 'rest' }, names: ['a'] };
  assert.deepEqual(renamedGrouping(markers, names), { params: { groupby: 'cluster', reference: 'rest' }, names: ['a'] });
  assert.deepEqual(renamedGrouping({ params: { groupby: 'leiden', method: 'gsea' }, table: ['a'] }, names), { params: { groupby: 'cluster', method: 'gsea' }, table: ['a'] });
  assert.deepEqual(renamedGrouping({ groupby: ['leiden'], linkage: [0.5] }, names), { groupby: ['cluster'], linkage: [0.5] });
  assert.deepEqual(renamedGrouping({ groups: 'leiden', connectivities: [1] }, names), { groups: 'cluster', connectivities: [1] });
  assert.deepEqual(renamedGrouping({ covariate: 'leiden', components: [1, 2] }, names), { covariate: 'cluster', components: [1, 2] });
  assert.deepEqual(renamedGrouping({ batched_by: 'batch', batches: {} }, names), { batched_by: 'donor', batches: {} });
  // One that names no column renamed, of several columns, or of no kind scanpy has, as it is (the same object).
  for (const record of [markers, { covariate: null, components: [1, 2] }, { groupby: ['leiden', 'batch'], linkage: [0.5] }, { groupby: 'leiden', note: 'x' }, [1, 2]]) {
    const same = renamedGrouping(record, record === markers ? new Map() : names);
    assert.equal(same, record);
  }
  assert.equal(groupingOf(path => ['groupby'].includes(path.join('/'))), null);
  // A record scanpy keys by the column moves to the key of the new name; any other key stays.
  assert.equal(movedGroupingKey('dendrogram_leiden', names), 'dendrogram_cluster');
  assert.equal(movedGroupingKey('leiden_sizes', names), 'cluster_sizes');
  assert.equal(movedGroupingKey('leiden_nhood_enrichment', names), 'cluster_nhood_enrichment');
  for (const key of ['dendrogram_other', 'leiden_colors', 'paga', 'dendrogram_', '_sizes']) assert.equal(movedGroupingKey(key, names), null, key);
  // Every kind's readers are scanpy's calls the table names, at least one a kind of scanpy's own: an enrichment, of either kind, is
  // Cellucid's, a neighborhood enrichment squidpy's.
  for (const [id, row] of Object.entries(GROUPINGS)) {
    assert.equal(row.calls.length > 0, row.title !== 'enrichment' && id !== 'nhood_enrichment', id);
    for (const call of row.calls) assert.ok(Object.hasOwn(CONSUMERS.scanpy, call), call);
  }
  // The renamed column's note names the kinds the rule follows, each title once in the table's order: a kind
  // added to the table is named in it.
  const titled = { a: { title: 'marker genes' }, b: { title: 'PAGA' }, c: { title: 'PAGA' }, d: { title: 'a new kind' } };
  assert.equal(renamedColumnNote(titled), "Its colors and the records that name it (marker genes, PAGA, a new kind) name it anew; uns records of other structures are left as they are.");
});

test('a category renamed is named anew wherever a record names it, in the form the record holds the names in; one it finds by its place stays', () => {
  // The column's categories as the object holds them, as a run before an earlier rename had them, and after the apply.
  const categories = { lists: [['B', 'NK', 'T'], ['B', 'NK cell', 'T']], after: ['B', 'Natural killer', 'T'] };
  const renamed = (record, of = categories) => renamedRecord(record, { columns: new Map(), categoriesOf: column => (column === 'type' ? of : null) });
  const field = name => ({ name, values: [1, 2] });
  const records = (...names) => ({ $records: { rows: 2, fields: names.map(field) } });
  const frame = (...names) => ({ $frame: { index: ['g1', 'g2'], columns: names.map(field) } });
  const markers = (group, reference) => ({
    params: { groupby: 'type', reference }, names: records('T', group), scores: records('T', group), logfoldchanges: records('T', group),
    pvals: records('T', group), pvals_adj: records('T', group), pts: frame('T', group), pts_rest: frame('T', group),
  });
  const samples = name => ({ batched_by: 'type', batches: { B: { threshold: 0.5 }, [name]: { threshold: 0.25 } } });
  const tree = name => ({ groupby: ['type'], linkage: [0.5], categories_ordered: ['T', name, 'B'], categories_idx_ordered: [2, 1, 0], dendrogram_info: { ivl: ['T', name, 'B'], leaves: [2, 1, 0] } });
  // An enrichment's rows, a group's as many as its sets: a data frame, or a mapping of lists as another program may keep it.
  const sets = name => ({ params: { groupby: 'type', method: 'gsea' }, table: { $frame: { index: ['0', '1', '2'], columns: [{ name: 'group', values: [name, name, 'T'] }, { name: 'set', values: ['NK', 'b', 'NK'] }] } } });
  const listed = name => ({ params: { groupby: 'type' }, table: { group: ['T', name, name], set: ['NK', 'NK', 'b'] } });
  // By the names of now and by those of the run, each kind that names categories.
  for (const was of ['NK', 'NK cell']) {
    assert.deepEqual(renamed(markers(was, 'rest')), markers('Natural killer', 'rest'));
    assert.deepEqual(renamed(tree(was)), tree('Natural killer'));
    assert.deepEqual(renamed(samples(was)), samples('Natural killer'));
    assert.deepEqual(renamed(sets(was)), sets('Natural killer'));
    assert.deepEqual(renamed(listed(was)), listed('Natural killer'));
  }
  // A group compared with, which is no field of the record.
  assert.deepEqual(renamed({ params: { groupby: 'type', reference: 'NK' }, names: records('B', 'T') }), { params: { groupby: 'type', reference: 'Natural killer' }, names: records('B', 'T') });
  // "rest" is every other cell: a category called so does not rename it, nor does one renamed to it take its place.
  const others = { lists: [['a', 'rest']], after: ['a', 'others'] };
  assert.deepEqual(renamed({ params: { groupby: 'type', reference: 'rest' }, names: records('a', 'rest') }, others).params.reference, 'rest');
  assert.deepEqual(renamed({ params: { groupby: 'type', reference: 'a' }, names: records('b') }, { lists: [['a', 'b']], after: ['rest', 'b'] }).params.reference, 'a');
  // PAGA, its sizes and a density hold a group by its place, which a rename keeps: the same object.
  for (const record of [{ groups: 'type', connectivities: [1], pos: [0, 1] }, { covariate: 'type', components: [1, 2] }]) assert.equal(renamed(record), record);
  // Two categories that took each other's names are told by the order the record has them in, a tree's by the first list.
  assert.deepEqual([...categoryNamesAfter(['a', 'b'], { lists: [['a', 'b']], after: ['b', 'a'] })], [['a', 'b'], ['b', 'a']]);
  assert.deepEqual([...categoryNamesAfter(['b', 'a'], { lists: [['a', 'b'], ['b', 'a']], after: ['a', 'c'] })], [['b', 'a'], ['a', 'c']], 'the second list holds them in order');
  // Names no list holds, categories made one (no names to give), two groups that would take one name, and a name no
  // store holds as a path: the record as it is, whole.
  const same = (record, of) => assert.equal(renamed(record, of), record);
  same(tree('Myeloid'), { lists: [['x', 'y', 'z']], after: ['x', 'y', 'w'] });
  same(tree('NK'), { lists: [['B', 'NK', 'T']], after: [] });
  same({ groupby: ['type'], linkage: [0.5], categories_ordered: ['a', 'gone'] }, { lists: [['a', 'b']], after: ['gone', 'b'] });
  const slashed = { lists: [['T', 'NK']], after: ['T', 'NK/T'] };
  same(markers('NK', 'rest'), slashed);
  same(sets('gone'), { lists: [['B', 'NK', 'T']], after: ['B', 'NK', 'gone'] });
  // An enrichment names its groups in its rows, which hold any text.
  assert.deepEqual(renamed(sets('NK'), slashed), sets('NK/T'));
  // Doublet scores hold each sample under its category's name as a store can name it, whatever it is called: read by
  // that key or by the category's own name (as scanpy holds it in memory), and left as it is while the category is.
  const called = (was, now) => ({ lists: [['B', was, 'T']], after: ['B', now, 'T'] });
  assert.deepEqual(renamed(samples('NK'), called('NK', 'NK/T')), samples('NK_T'));
  assert.deepEqual(renamed(samples('NK_T'), called('NK/T', 'NKT')), samples('NKT'));
  assert.deepEqual(renamed(samples('NK/T'), called('NK/T', 'NKT')), samples('NKT'));
  assert.deepEqual(renamed(samples('NK_T'), called('NK/T', 'NK/T cells')), samples('NK_T cells'));
  assert.deepEqual(renamed(samples('NK'), called('NK', 'b')), samples('b_2'));
  for (const key of ['NK_T', 'NK/T']) {
    const plasma = renamed(samples(key), { lists: [['B', 'NK/T']], after: ['Plasma', 'NK/T'] });
    assert.deepEqual(Object.keys(plasma.batches), ['Plasma', key]);
  }
});
