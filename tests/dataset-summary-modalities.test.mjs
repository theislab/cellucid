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

test('a dataset of several modalities names them, and which one the genes come from', () => {
  const reads = createDatasetReads({
    state: stateWith([
      { value: 'prot', label: 'prot · 5 features · 36 of 44 cells', usable: true, reason: null },
      { value: 'rna', label: 'rna · 28 features', usable: true, reason: null },
    ]),
    viewer: {}, dataSourceManager: null,
  });
  const out = reads.summary();
  assert.equal(out.genes.modality, 'rna');
  assert.deepEqual(out.genes.modalities, [
    { name: 'prot', about: 'prot · 5 features · 36 of 44 cells', usable: true, reason: null },
    { name: 'rna', about: 'rna · 28 features', usable: true, reason: null },
  ]);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, out), null);
});

test('one modality (or none to choose) is nulls', () => {
  for (const choices of [null, [{ value: 'rna', label: 'rna', usable: true, reason: null }]]) {
    const out = createDatasetReads({ state: stateWith(choices), viewer: {}, dataSourceManager: null }).summary();
    assert.equal(out.genes.modality, null);
    assert.equal(out.genes.modalities, null);
  }
});

// An agent asked to show a 1D embedding must not have to guess obsm keys for mapping_set ("X_umap",
// "UMAP") from a summary that names the embeddings shown by their label only ("UMAP", 2): mapping_set
// and view_embedding_set both name {key, columns}, so a read names a stored array and its columns.
// Every embedding the data mapping offers is listed, on or off, with what those actions take.
test('the summary lists every embedding the data mapping offers, on or off, by the key and columns the actions take', () => {
  const state = {
    ...stateWith(null),
    getRepresentationChoices: () => [
      { ref: { key: 'X_umap_2d', columns: [0, 1] }, enabled: true, isDefault: true, name: 'UMAP', dimension: 2, width: 2, usable: true, reason: null },
      { ref: { key: 'latent_space', columns: [0, 1] }, enabled: false, isDefault: false, name: 'latent_space · 0, 1', dimension: 2, width: 50, usable: true, reason: null },
      { ref: { key: 'X_broken', columns: null }, enabled: false, isDefault: false, name: 'X_broken', dimension: null, width: null, usable: false, reason: 'NaN at cell 17' },
    ],
  };
  const out = createDatasetReads({ state, viewer: {}, dataSourceManager: null }).summary();
  assert.deepEqual(out.embeddings, [
    { name: 'UMAP', dimension: 2, key: 'X_umap_2d', columns: [0, 1], width: 2, enabled: true, usable: true, reason: null },
    { name: 'latent_space · 0, 1', dimension: 2, key: 'latent_space', columns: [0, 1], width: 50, enabled: false, usable: true, reason: null },
    { name: 'X_broken', dimension: null, key: 'X_broken', columns: null, width: null, enabled: false, usable: false, reason: 'NaN at cell 17' },
  ]);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, out), null);
});

// An agent on a file that stores no embedding must not say the dataset is empty or broken: its cells
// and fields are all there, and no view draws them until an embedding is computed.
test('the summary says when no embedding is on, and nothing when one is', () => {
  const empty = createDatasetReads({ state: stateWith(null, mappingOf({ enabled: [] })), viewer: {}, dataSourceManager: null }).summary();
  assert.deepEqual(empty.embeddings, []);
  assert.deepEqual(empty.mapping_notes, ['no_embedding']);
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, empty), null);
  const shown = createDatasetReads({ state: stateWith(null), viewer: {}, dataSourceManager: null }).summary();
  assert.deepEqual(shown.mapping_notes, []);
});

// An agent's field listing must not grow by a key a column for a latent space of thousands of columns: the columns
// of an obsm element that are fields are said once an element (and kind), an array's as runs of numbers, a frame's
// by name, and the counts say how many there are apart from the columns of obs.
test('the columns of obsm elements that are fields are listed once an element, never a key a column', () => {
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
  });
  assert.equal(schemaProblem(getActionCatalog().get('fields.list').result, listed), null);
  // What the agent asked for narrows both.
  assert.deepEqual(reads.listFields({ query: 'X_pca[4' }).obsm_columns, [{ obsm: 'X_pca', kind: 'continuous', count: 11, columns: '4, 40-49' }]);
  assert.deepEqual(reads.listFields({ kind: 'categorical' }).obsm_columns, [{ obsm: 'fates', kind: 'categorical', count: 1, columns: ['stage'] }]);
  const summary = reads.summary();
  assert.deepEqual(summary.fields, { categorical: 2, continuous: 1, user_defined: 1, obsm_columns: 57 });
  assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, summary), null);
});
