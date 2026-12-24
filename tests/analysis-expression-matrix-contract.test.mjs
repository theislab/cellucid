/**
 * An analysis's "Expression matrix": the mapped
 * matrix, or another of the file read through `DataState.openExpressionMatrix`
 * without changing what is shown. The data layer lists the choices from the
 * data-mapping candidates, reads a non-mapped matrix's genes by their names on
 * that matrix's axis, refuses a gene the matrix lacks by name, and opens each
 * matrix once per dataset generation. Marker genes and Dot plot read the
 * mapped matrix unless told otherwise. Where samples are the observations
 * (Differential expression with Replicates, Samples) each one's cells are
 * summed, so the file's counts are read, by the rule of a method of Compute
 * left to Automatic.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { MARKER_OPTIONS } from '../assets/js/app/analysis/options/marker-options.js';
import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import { dotplotOptions } from '../assets/js/app/analysis/options/dotplot-options.js';
import { SAMPLES_OPTIONS } from '../assets/js/app/analysis/options/samples-options.js';
import { requireDatasetGenes } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { showFieldAs } from '../assets/js/app/utils/field-names.js';

const EXPRESSION_MENU = [
  { value: null, label: 'None', usable: true, reason: null },
  { value: 'X', label: 'X', usable: true, reason: null },
  { value: 'layer:counts', label: "layers['counts'] · counts", counts: true, usable: true, reason: null },
  { value: 'layer:decontXcounts', label: 'decontXcounts · corrected', counts: true, corrected: true, usable: true, reason: null },
  { value: 'layer:bad', label: "layers['bad']", usable: false, reason: 'not a matrix' },
  { value: 'raw', label: 'raw.X · 3 genes', usable: true, reason: null },
];

function createState({ menu = EXPRESSION_MENU, expression = 'X' } = {}) {
  const calls = { open: [], sparse: [], subset: [] };
  const rawHandle = Object.freeze({
    expression: 'raw',
    generation: 0,
    fields: Object.freeze([
      { key: 'CD3E', kind: 'continuous', path: 'var/raw/index/0' },
      { key: 'EXTRA', kind: 'continuous', path: 'var/raw/index/1' },
      { key: 'LYZ', kind: 'continuous', path: 'var/raw/index/2' },
    ]),
    loader: { readSparseColumn() {} },
  });
  const state = {
    pointCount: 4,
    varData: { fields: [{ key: 'CD3E', kind: 'continuous' }, { key: 'LYZ', kind: 'continuous' }] },
    getDataMapping: () => ({ expression, geneNames: 'index' }),
    getMappingGroupChoices: group => (group === 'expression' ? menu : null),
    async openExpressionMatrix(matrix) {
      calls.open.push(matrix);
      if (matrix !== 'raw') throw new RangeError(`no ${matrix} in this fixture`);
      return rawHandle;
    },
    async readMatrixSparseColumn(handle, gene, options) {
      calls.sparse.push({ handle, gene, priority: options.priority, owner: options.owner });
      return { length: 4, indices: Uint32Array.of(gene), values: Float32Array.of(gene + 1) };
    },
    async readMatrixCellSubset(handle, genes, cells) {
      calls.subset.push({ handle, genes, cells: [...cells] });
      return { pointers: Float64Array.of(0, 0), cellIndex: new Int32Array(0), values: new Float32Array(0) };
    },
  };
  return { state, calls, rawHandle };
}

function createLayer(state) {
  const layer = Object.create(DataLayer.prototype);
  layer.state = state;
  layer._datasetGeneration = 1;
  layer._destroyed = false;
  layer._matrixHandles = new Map();
  layer._fieldLoadLifecycle = new AbortController();
  return layer;
}

test('the choices are the mapped matrix, then every other usable matrix of the file', () => {
  const layer = createLayer(createState().state);
  assert.deepEqual(layer.getExpressionMatrices(), {
    choices: [
      { value: 'mapped', label: 'Mapped (X)', counts: false, corrected: false, aliases: ['X'] },
      { value: 'layer:counts', label: "layers['counts'] · counts", counts: true, corrected: false },
      { value: 'layer:decontXcounts', label: 'decontXcounts · corrected', counts: true, corrected: true },
      { value: 'raw', label: 'raw.X · 3 genes', counts: false, corrected: false },
    ],
    automatic: { counts: { value: 'layer:counts', name: "layers['counts']" }, mapped: { value: 'mapped', name: 'X' } },
    reason: null,
  });
});

test('left to Automatic, samples are read from the counts of the file and cells from the mapped matrix; a matrix chosen is the one read', () => {
  const reads = (menu, expression, automatic, matrix = 'auto') => createLayer(createState({ menu, expression }).state).matrixToRead(matrix, automatic);
  const usable = { usable: true, reason: null };
  // A CELLxGENE file: log values in X, the counts in raw.
  const cellxgene = [{ value: null, label: 'None', ...usable }, { value: 'X', label: 'X', ...usable }, { value: 'raw', label: 'raw.X · 3 genes · counts', counts: true, ...usable }];
  assert.equal(reads(cellxgene, 'X', 'counts'), 'raw');
  assert.equal(reads(cellxgene, 'X', 'mapped'), 'mapped');
  assert.equal(reads(cellxgene, 'X', 'counts', 'mapped'), 'mapped');
  assert.equal(reads(cellxgene, 'X', 'counts', 'X'), 'X');
  // The counts are what is mapped: read as the mapped matrix, by the genes shown.
  assert.equal(reads(cellxgene, 'raw', 'counts'), 'mapped');
  // A layer named counts before raw; no counts at all, or a dataset of one matrix: the mapped one.
  assert.equal(reads(EXPRESSION_MENU, 'X', 'counts'), 'layer:counts');
  assert.equal(reads(cellxgene.map(choice => ({ ...choice, counts: false })), 'X', 'counts'), 'mapped');
  assert.equal(reads(null, 'X', 'counts'), 'mapped');
});

test('a dataset that cannot change its expression matrix lists only the mapped one, saying why', () => {
  const layer = createLayer(createState({ menu: null }).state);
  assert.deepEqual(layer.getExpressionMatrices(), {
    choices: [{ value: 'mapped', label: 'Mapped (X)', counts: false, corrected: false, aliases: ['X'] }],
    automatic: { counts: { value: 'mapped', name: 'X' }, mapped: { value: 'mapped', name: 'X' } },
    reason: 'This dataset reads only its mapped expression matrix.',
  });
  const none = createLayer(createState({ expression: null }).state);
  assert.deepEqual(none.getExpressionMatrices().choices, [{ value: 'mapped', label: 'Mapped', counts: false, corrected: false }]);
  assert.match(none.getExpressionMatrices().reason, /no expression matrix/);
});

test('a choice resolves to what it reads: the mapped matrix through the shown genes, any other by itself', () => {
  const layer = createLayer(createState().state);
  assert.deepEqual(layer.resolveExpressionMatrix('mapped'), { matrix: 'X', read: null, label: 'Mapped (X)', corrected: false });
  assert.deepEqual(layer.resolveExpressionMatrix('X'), { matrix: 'X', read: null, label: 'Mapped (X)', corrected: false });
  assert.deepEqual(layer.resolveExpressionMatrix('raw'), { matrix: 'raw', read: 'raw', label: 'raw.X', corrected: false });
  assert.deepEqual(
    layer.resolveExpressionMatrix('layer:counts'),
    { matrix: 'layer:counts', read: 'layer:counts', label: "layers['counts'] · counts", corrected: false }
  );
  // Counts without their ambient RNA say so in a result; a menu, of one line, names the mapped one by its layer alone.
  assert.deepEqual(
    layer.resolveExpressionMatrix('layer:decontXcounts'),
    { matrix: 'layer:decontXcounts', read: 'layer:decontXcounts', label: 'decontXcounts · corrected', corrected: true }
  );
  const onCorrected = createLayer(createState({ expression: 'layer:decontXcounts' }).state);
  assert.equal(onCorrected.getExpressionMatrices().choices[0].label, 'Mapped (decontXcounts)');
  assert.equal(onCorrected.resolveExpressionMatrix('mapped').label, 'Mapped (decontXcounts · corrected)');
  assert.throws(() => layer.resolveExpressionMatrix('layer:bad'), RangeError);
  assert.throws(() => layer.resolveExpressionMatrix('layer:absent'), RangeError);
});

test('another matrix is read by its own gene names, opened once, every gene owned by the caller', async () => {
  const { state, calls, rawHandle } = createState();
  const layer = createLayer(state);
  assert.deepEqual(await layer.getGeneKeys('mapped'), ['CD3E', 'LYZ']);
  assert.deepEqual(await layer.getGeneKeys('raw'), ['CD3E', 'EXTRA', 'LYZ']);
  const extra = await layer.readGeneColumn('EXTRA', { matrix: 'raw', priority: 'bulk', owner: 'job-1' });
  assert.equal(extra.owned, true);
  assert.equal(extra.fieldIndex, 1);
  assert.deepEqual([...extra.values.values], [2]);
  const lyz = await layer.readGeneColumn('LYZ', { matrix: 'raw' });
  assert.equal(lyz.fieldIndex, 2, 'names on the raw axis, not the mapped one');
  assert.deepEqual(calls.open, ['raw'], 'the matrix is opened once');
  assert.deepEqual(
    calls.sparse.map(({ handle, gene, priority, owner }) => [handle === rawHandle, gene, priority, owner]),
    [[true, 1, 'bulk', 'job-1'], [true, 2, 'normal', null]]
  );
  const columns = await layer.readGeneColumns(['LYZ', 'CD3E'], { matrix: 'raw' });
  assert.deepEqual(columns.map(column => [...column.indices]), [[2], [0]]);
});

test('a gene renamed since is read by the name it had, and on another matrix by the name it has', async () => {
  const { state } = createState();
  const layer = createLayer(state);
  const [cd3e] = state.varData.fields;
  cd3e.path = 'var/0';
  await layer.getGeneIdentities('raw');
  showFieldAs(state.varData.fields, cd3e, 'CD3E', 'T marker');
  assert.deepEqual(['T marker', 'CD3E', 'LYZ', 'MS4A1'].map(gene => layer.getVariableInfo('gene_expression', gene)?.key ?? null), ['T marker', 'T marker', 'LYZ', null]);
  assert.equal((await layer.readGeneColumn('T marker', { matrix: 'raw' })).fieldIndex, 0);
  assert.deepEqual((await layer.readGeneColumns(['CD3E', 'LYZ'], { matrix: 'raw' })).map(column => [...column.indices]), [[0], [2]]);
  // A result that names it as before is still of genes the dataset has.
  await requireDatasetGenes(layer, ['CD3E', 'LYZ'], 'A result');
  await assert.rejects(requireDatasetGenes(layer, ['CD3E', 'MS4A1'], 'A result'), error => error.code === 'analysis-result-genes-missing' && !error.message.includes('CD3E'));
});

test('a gene the matrix lacks is refused by name', async () => {
  const layer = createLayer(createState().state);
  await assert.rejects(
    layer.readGeneColumn('MS4A1', { matrix: 'raw' }),
    error => error.code === 'analysis-gene-not-found' && error.gene === 'MS4A1' && /MS4A1 is not a gene of raw/.test(error.message)
  );
  await assert.rejects(
    layer.readGeneCellSubset(['CD3E', 'MS4A1'], [0, 1], { matrix: 'raw' }),
    error => error.code === 'analysis-gene-not-found' && error.gene === 'MS4A1'
  );
});

test('a cell subset of another matrix reads its genes at their positions on that matrix', async () => {
  const { state, calls } = createState();
  const layer = createLayer(state);
  await layer.readGeneCellSubset(['LYZ', 'EXTRA'], Uint32Array.of(0, 3), { matrix: 'raw' });
  assert.deepEqual(calls.subset.map(({ genes, cells }) => [genes, cells]), [[[2, 1], [0, 3]]]);
});

test('a new dataset generation opens the matrix again', async () => {
  const { state, calls } = createState();
  const layer = createLayer(state);
  await layer.getGeneKeys('raw');
  layer._datasetGeneration += 1;
  await layer.getGeneKeys('raw');
  assert.deepEqual(calls.open, ['raw', 'raw']);
});

test('the analyses share one Expression matrix option; one of samples leaves it to Automatic, which says what it reads', () => {
  const context = { expressionMatrices: createLayer(createState().state).getExpressionMatrices() };
  for (const [schema, automatic] of [[MARKER_OPTIONS, false], [DE_OPTIONS, true], [dotplotOptions, false], [SAMPLES_OPTIONS, true]]) {
    const entry = schema.entry('matrix');
    assert.equal(entry.label, 'Expression matrix');
    assert.equal(entry.tip, 'analysis-expression-matrix');
    assert.equal(entry.default, automatic ? 'auto' : 'mapped');
    assert.equal(schema.refuse('matrix', 'raw', {}, context), null);
    assert.equal(schema.refuse('matrix', 'auto', {}, context) === null, automatic);
    assert.match(schema.refuse('matrix', 'layer:bad', {}, context), /has no choice "layer:bad"/);
  }
  const first = (schema, record) => schema.entry('matrix').choices(context, { ...schema.defaults(context), ...record })[0];
  assert.deepEqual(first(DE_OPTIONS, { replicates: 'donor' }), { value: 'auto', label: "Automatic: layers['counts']", counts: true });
  assert.deepEqual(first(DE_OPTIONS, { replicates: '' }), { value: 'auto', label: 'Automatic: X', counts: false });
  assert.equal(first(SAMPLES_OPTIONS, {}).label, "Automatic: layers['counts']");
  // A dataset without expression names none.
  const none = { expressionMatrices: createLayer(createState({ expression: null }).state).getExpressionMatrices() };
  assert.equal(SAMPLES_OPTIONS.entry('matrix').choices(none, SAMPLES_OPTIONS.defaults(none))[0].label, 'Automatic');
  assert.equal(MARKER_OPTIONS.entry('matrix').group, 'test');
  assert.equal(DE_OPTIONS.entry('matrix').group, 'test');
  assert.equal(dotplotOptions.entry('matrix').group, 'values');
});

test('with replicates, the options the matrix rules out say so or are not shown', () => {
  const context = { expressionMatrices: createLayer(createState().state).getExpressionMatrices() };
  const record = matrix => ({ ...DE_OPTIONS.defaults(context), replicates: 'donor', matrix });
  const filter = DE_OPTIONS.entry('filterByExpression');
  // The filter counts reads: off, with its reason, where the matrix holds none.
  assert.equal(filter.off(context, record('mapped')), 'needs counts');
  assert.equal(filter.off(context, record('X')), 'needs counts');
  assert.equal(filter.off(context, record('layer:counts')), null);
  assert.equal(filter.off({}, record('mapped')), null, 'with no data to look in, nothing turns it off');
  // Left to Automatic, it is judged by the matrix that reads: the counts layer here, no counts in a file without.
  assert.equal(filter.off(context, record('auto')), null);
  const without = { expressionMatrices: createLayer(createState({ menu: null }).state).getExpressionMatrices() };
  assert.equal(filter.off(without, record('auto')), 'needs counts');
  // Of counts, the fold change is the model's own coefficient: Fold change from chooses nothing.
  assert.equal(DE_OPTIONS.isVisible('foldChange', record('auto'), context), false);
  assert.equal(DE_OPTIONS.isVisible('foldChange', record('layer:counts'), context), false);
  assert.equal(DE_OPTIONS.isVisible('foldChange', record('mapped'), context), true);
  assert.equal(DE_OPTIONS.isVisible('foldChange', { ...record('layer:counts'), replicates: '' }, context), true);
});
