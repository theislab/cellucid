/**
 * An agent opening a CITE-seq `.h5mu` must not say "I have no tool that lists
 * the modalities or their features": `dataset.summary` names the modality
 * shown and every modality as Data mapping › Modality lists them (not the
 * genes of the modality shown only); one modality, nulls.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createDatasetReads } from '../assets/js/app/reads/dataset.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';

/** A data mapping of an AnnData file, `modality` its genes' modality, `enabled` its embeddings. */
function mappingOf({ modality = 'rna', enabled = [{ key: 'X_umap_2d', columns: [0, 1] }] } = {}) {
  return {
    kind: 'anndata', modality,
    embeddings: { enabled, defaults: { '1d': null, '2d': enabled[0] ?? null, '3d': null } },
    knn: null, geneNames: 'index', expression: 'X', log1p: {}, highlyVariable: null, latent: null, vectorFields: [],
  };
}

function stateWith(choices, mapping = mappingOf()) {
  return {
    pointCount: 44,
    cellIdentity: { n: 44, nOriginal: 44, isSubset: false, digest: 'abc' },
    obsData: { fields: [] },
    getVarAxisGeneCount: () => 28,
    getRepresentationChoices: () => [],
    getAvailableVectorFields: () => [],
    getMappingGroupChoices: group => (group === 'modality' ? choices : null),
    getDataMapping: () => mapping,
  };
}

test('a dataset of several modalities names them, and which one the genes come from', async () => {
  const reads = createDatasetReads({
    state: stateWith([
      { value: 'prot', label: 'prot · 5 features · 36 of 44 cells', usable: true, reason: null },
      { value: 'rna', label: 'rna · 28 features', usable: true, reason: null },
    ]),
    viewer: {}, dataSourceManager: null,
  });
  const out = await reads.summary();
  assert.equal(out.genes.modality, 'rna');
  assert.deepEqual(out.genes.modalities, [
    { name: 'prot', about: 'prot · 5 features · 36 of 44 cells', usable: true, reason: null },
    { name: 'rna', about: 'rna · 28 features', usable: true, reason: null },
  ]);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, out), null);
});

test('the matrices of the file are named as an option takes them, with which hold counts and why one cannot be read from', async () => {
  const state = {
    ...stateWith(null, { ...mappingOf(), expression: 'layer:counts' }),
    getMappingGroupChoices: group => (group !== 'expression' ? null : [
      { value: null, label: 'None', usable: true, reason: null },
      { value: 'X', label: 'X', counts: false, usable: true, reason: null },
      { value: 'layer:counts', label: 'counts', counts: true, usable: true, reason: null },
      { value: 'layer:spliced', label: 'spliced', counts: null, usable: false, reason: 'It has another shape.' },
    ]),
  };
  const out = await createDatasetReads({ state, viewer: {}, dataSourceManager: null }).summary();
  assert.equal(out.genes.matrix, 'layer:counts');
  assert.deepEqual(out.genes.matrices, [
    { name: 'X', counts: false }, { name: 'layer:counts', counts: true }, { name: 'layer:spliced', counts: null, reason: 'It has another shape.' },
  ]);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, out), null);
});

test('one modality (or none to choose) is nulls', async () => {
  for (const choices of [null, [{ value: 'rna', label: 'rna', usable: true, reason: null }]]) {
    const out = await createDatasetReads({ state: stateWith(choices), viewer: {}, dataSourceManager: null }).summary();
    assert.equal(out.genes.modality, null);
    assert.equal(out.genes.modalities, null);
  }
});

// An agent asked to show a 1D embedding must not have to guess obsm keys for mapping_set ("X_umap",
// "UMAP") from a summary that names the embeddings shown by their label only ("UMAP", 2): mapping_set
// and view_embedding_set both name {key, columns}, so a read names a stored array and its columns.
// Every embedding the data mapping offers is listed, on or off, with what those actions take.
test('the summary lists every embedding the data mapping offers, on or off, by the key and columns the actions take', async () => {
  const state = {
    ...stateWith(null),
    getRepresentationChoices: () => [
      { ref: { key: 'X_umap_2d', columns: [0, 1] }, enabled: true, isDefault: true, name: 'UMAP', dimension: 2, width: 2, usable: true, reason: null },
      { ref: { key: 'latent_space', columns: [0, 1] }, enabled: false, isDefault: false, name: 'latent_space · 0, 1', dimension: 2, width: 50, usable: true, reason: null },
      { ref: { key: 'X_broken', columns: null }, enabled: false, isDefault: false, name: 'X_broken', dimension: null, width: null, usable: false, reason: 'NaN at cell 17' },
    ],
  };
  const out = await createDatasetReads({ state, viewer: {}, dataSourceManager: null }).summary();
  assert.deepEqual(out.embeddings, [
    { name: 'UMAP', dimension: 2, key: 'X_umap_2d', columns: [0, 1], width: 2, enabled: true, usable: true, reason: null },
    { name: 'latent_space · 0, 1', dimension: 2, key: 'latent_space', columns: [0, 1], width: 50, enabled: false, usable: true, reason: null },
    { name: 'X_broken', dimension: null, key: 'X_broken', columns: null, width: null, enabled: false, usable: false, reason: 'NaN at cell 17' },
  ]);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, out), null);
});

// An agent on a file that stores no embedding must not say the dataset is empty or broken: its cells
// and fields are all there, and no view draws them until an embedding is computed.
test('the summary says when no embedding is on, and nothing when one is', async () => {
  const empty = await createDatasetReads({ state: stateWith(null, mappingOf({ enabled: [] })), viewer: {}, dataSourceManager: null }).summary();
  assert.deepEqual(empty.embeddings, []);
  assert.deepEqual(empty.mapping_notes, ['no_embedding']);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, empty), null);
  const shown = await createDatasetReads({ state: stateWith(null), viewer: {}, dataSourceManager: null }).summary();
  assert.deepEqual(shown.mapping_notes, []);
});

// An agent that asks where the cells' totals come from is answered once the file has said whether a column only named
// like one is: never a column that is not, and never one that was not asked about.
test('the summary says where the cells\' totals come from once the file was asked, and that it is not known where it could not be', async () => {
  const known = { field: 'n_counts', over: null, genes: 0, refused: [], unasked: null };
  let plan;
  const reads = settle => createDatasetReads({
    state: {
      ...stateWith(null),
      getExpressionTransform: () => ({ normalize: false, log1p: false, target: { rule: 'fixed', sum: 10_000, cells: null }, proteins: 'raw' }),
      getShownExpressionTransform: () => ({ normalize: false, log1p: false, target: { rule: 'fixed', sum: 10_000, cells: null }, proteins: 'raw' }),
      expressionTransformOffer: () => ({ offered: true, reason: null }), proteinValuesOffer: () => ({ offered: false, modality: null }),
      cellTotalsPlan: () => plan, settledTotalsPlan: settle,
    }, viewer: {}, dataSourceManager: null,
  });
  const totalsOf = async settle => {
    plan = { ...known, field: null, genes: 28, unasked: 'n_counts' };
    const out = await reads(settle).summary();
    assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, out), null);
    return out.genes.values.totals;
  };
  assert.deepEqual(await totalsOf(async () => { plan = known; }), { stored: true, field: 'n_counts', over: null, genes_summed: 0 });
  assert.deepEqual(await totalsOf(async () => { plan = { ...known, field: null, genes: 28 }; }), { stored: false, field: null, over: null, genes_summed: 28 });
  assert.equal(await totalsOf(async () => { throw new Error('The host closed the connection.'); }), null);
});

// An agent asked for a column of the file that is no field must not say the file lacks it.
test('the summary says what of the file was not read or not used, as the Dataset box does', async () => {
  const note = "obs column 'qc' uses an unsupported element type; the column was not read.";
  const unmet = ["defaults.knn names obsp['gone'], which this file does not have."];
  const manager = (notes, unmetDefaults = []) => ({
    getCurrentSourceType: () => 'local-user', getCurrentDatasetId: () => 'cells',
    getSource: () => ({ getAnnDataSource: () => ({ describeStorage: () => ({ conversion: null, notes, unmetDefaults }) }) }),
  });
  const summary = dataSourceManager => createDatasetReads({ state: stateWith(null), viewer: {}, dataSourceManager }).summary();
  const out = await summary(manager([note], unmet));
  assert.deepEqual([out.not_read, out.defaults_not_used], [[note], unmet]);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, out), null);
  for (const nothing of [await summary(manager([])), await summary(null)]) assert.deepEqual([nothing.not_read, nothing.defaults_not_used], [[], []]);
});

// A CELLxGENE file names its genes by Ensembl ids and holds the symbols in a column: an agent that is not told takes a
// symbol for a gene the file lacks.
test('the summary says what the genes are named by, and which of their columns could name them', async () => {
  const genes = ['ENSG00000165092', 'ENSG00000198851', 'ENSG00000177455', 'ENSG00000090382'];
  const choices = [['index', true], ['column:feature_name', true], ['column:feature_length', false], ['column:symbol', true]]
    .map(([value, usable]) => ({ value, label: value.replace('column:', ''), usable, reason: usable ? null : 'floating-point values cannot name genes' }));
  const readsOf = (geneNames, keys) => createDatasetReads({
    state: {
      ...stateWith(null, { ...mappingOf(), geneNames }), varData: { fields: keys.map(key => ({ key, kind: 'continuous' })), geneNames: { ids: null } },
      getMappingGroupChoices: group => (group === 'geneNames' ? choices : null),
    }, viewer: {}, dataSourceManager: null,
  });
  assert.deepEqual((await readsOf('index', genes).summary()).genes.named, { by: 'index', example: genes.slice(0, 3), columns: ['feature_name', 'symbol'] });
  // Named by the symbols: the other columns are still said, the one in use is not.
  assert.deepEqual((await readsOf('column:feature_name', ['ALDH1A1', 'CD3E']).summary()).genes.named, { by: 'column:feature_name', example: ['ALDH1A1', 'CD3E'], columns: ['symbol'] });
});

// An agent's field listing must not grow by a key a column for a latent space of thousands of columns: the columns
// of an obsm element that are fields are said once an element (and kind), an array's as runs of numbers, a frame's
// by name, and the counts say how many there are apart from the columns of obs.
test('the columns of obsm elements that are fields are listed once an element, never a key a column', async () => {
  const obsm = (key, column, kind = 'continuous') => ({ key: `${key}[${column}]`, kind: kind === 'continuous' ? 'continuous' : 'category', obsm: { key, column } });
  const fields = [
    { key: 'cell_type', kind: 'category', categories: ['a', 'b'], obsm: null },
    { key: 'score', kind: 'continuous', obsm: null },
    ...Array.from({ length: 50 }, (_, column) => obsm('X_pca', column)),
    obsm('X_diffmap', 0), obsm('X_diffmap', 1), obsm('X_diffmap', 2), obsm('X_diffmap', 5),
    obsm('fates', 'Alpha'), obsm('fates', 'Beta'), obsm('fates', 'stage', 'category'),
    { key: 'mine', kind: 'category', categories: ['x'], _isUserDefined: true },
  ];
  const state = { ...stateWith(null), obsData: { fields } };
  const reads = createDatasetReads({ state, viewer: {}, dataSourceManager: null });
  const listed = reads.listFields({});
  assert.deepEqual(listed, {
    fields: [
      { key: 'cell_type', kind: 'categorical', user_defined: false, categories: 2 },
      { key: 'score', kind: 'continuous', user_defined: false },
      { key: 'mine', kind: 'categorical', user_defined: true, categories: 1 },
    ],
    obsm_columns: [
      { obsm: 'X_pca', kind: 'continuous', count: 50, columns: '0-49' },
      { obsm: 'X_diffmap', kind: 'continuous', count: 4, columns: '0-2, 5' },
      { obsm: 'fates', kind: 'continuous', count: 2, columns: ['Alpha', 'Beta'] },
      { obsm: 'fates', kind: 'categorical', count: 1, columns: ['stage'] },
    ],
    deleted: [],
  });
  assert.equal(schemaProblem(getActionCatalog().get('fields.list').result, listed), null);
  // What the agent asked for narrows both.
  assert.deepEqual(reads.listFields({ query: 'X_pca[4' }).obsm_columns, [{ obsm: 'X_pca', kind: 'continuous', count: 11, columns: '4, 40-49' }]);
  assert.deepEqual(reads.listFields({ kind: 'categorical' }).obsm_columns, [{ obsm: 'fates', kind: 'categorical', count: 1, columns: ['stage'] }]);
  const summary = await reads.summary();
  assert.deepEqual(summary.fields, { categorical: 2, continuous: 1, user_defined: 1, obsm_columns: 57 });
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, summary), null);
});

// An agent asked where the data came from must not tell the person "a notebook" for a viewer
// `cellucid serve` or R opened: every viewer a package serves is one source type, so the summary
// names what serves it; any other source keeps its type.
test('the summary names what serves a viewer a package serves, and the source type of any other', async () => {
  const served = { getHostRuntime: () => 'cellucid-serve' };
  const managerOf = (type, source) => ({
    getCurrentSourceType: () => type,
    getCurrentDatasetId: () => 'd',
    getSource: asked => (asked === type ? source : null),
  });
  const summaryOf = manager => createDatasetReads({ state: stateWith(null), viewer: {}, dataSourceManager: manager }).summary();
  assert.equal((await summaryOf(managerOf('jupyter', served))).source, 'cellucid-serve');
  assert.equal((await summaryOf(managerOf('local-demo', {}))).source, 'local-demo');
  assert.equal((await summaryOf(managerOf('jupyter', { getHostRuntime: () => null }))).source, 'jupyter');
  assert.equal((await summaryOf(null)).source, null);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, await summaryOf(managerOf('jupyter', served))), null);
});
