/**
 * What a categorical field reads as, from its name (`app/utils/field-roles.js`),
 * the coloring a dataset opens with when nothing chose one
 * (`app/first-coloring.js`), the latent space, the matrix of counts and the
 * pseudotime a computation reads when told none.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { colorByFirstField } from '../assets/js/app/first-coloring.js';
import { defaultCellTypeField, defaultSampleField } from '../assets/js/app/analysis/options/composition-options.js';
import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import {
  countsMatrix,
  firstColoringCandidates,
  identityField,
  isNeverFirstColoring,
  latentRepresentation,
  modestCategoryCount,
  normalizedFieldName,
  pseudotimeFields,
  sampleField,
  unrankedLatents,
} from '../assets/js/app/utils/field-roles.js';
import { getCategoryColorSeedCount } from '../assets/js/data/palettes.js';

const unread = keys => keys.map(key => ({ key, categoryCount: null }));
const order = keys => firstColoringCandidates(unread(keys)).map(field => field.key);

test('one spelling for every naming convention', () => {
  for (const key of ['cell_type', 'Cell Type', 'cell.type', 'CellType', 'cell-type', '__cell_type__']) {
    assert.equal(normalizedFieldName(key), 'cell_type', key);
  }
  assert.equal(normalizedFieldName('RNA_snn_res.0.8'), 'rna_snn_res_0_8');
});

test('cell types first, then annotations, lineages, clusters, tissue, condition, cell cycle', () => {
  assert.deepEqual(
    order(['phase', 'condition', 'tissue', 'leiden', 'compartment', 'free_annotation', 'author_cell_type', 'cell_type']),
    ['cell_type', 'author_cell_type', 'free_annotation', 'compartment', 'leiden', 'tissue', 'condition', 'phase'],
  );
});

test('the wide conventions are recognised: CELLxGENE, Seurat and Azimuth, HLCA, Tabula Sapiens, CellTypist, SingleR, scanpy', () => {
  assert.deepEqual(order(['donor_id', 'assay', 'cell_type_ontology_term_id', 'is_primary_data', 'cell_type'])[0], 'cell_type');
  assert.deepEqual(
    order(['orig.ident', 'seurat_clusters', 'predicted.celltype.l1', 'predicted.celltype.l3', 'predicted.celltype.l2']),
    ['predicted.celltype.l2', 'predicted.celltype.l1', 'predicted.celltype.l3', 'seurat_clusters'],
    'the second level of a hierarchy reads best, then the first, then deeper',
  );
  assert.deepEqual(order(['ann_level_3', 'ann_level_1', 'ann_level_2']), ['ann_level_2', 'ann_level_1', 'ann_level_3']);
  assert.equal(order(['method', 'cell_ontology_class', 'free_annotation'])[0], 'cell_ontology_class');
  assert.equal(order(['majority_voting', 'leiden'])[0], 'majority_voting');
  assert.equal(order(['pruned.labels', 'louvain'])[0], 'pruned.labels');
  assert.equal(order(['RNA_snn_res.0.8', 'Phase'])[0], 'RNA_snn_res.0.8');
  assert.equal(order(['louvain', 'n_counts_bin'])[0], 'louvain');
  assert.equal(order(['CellType', 'leiden'])[0], 'CellType');
});

test('never first: samples and their kin, ids and barcodes, quality flags', () => {
  for (const key of [
    'sample', 'sample_id', 'donor', 'donor_id', 'patient', 'individual', 'subject', 'orig.ident', 'library',
    'batch', 'plate', 'well', 'lane', 'replicate', 'dataset', 'assay', 'suspension_type',
    'barcode', 'cell_id', 'obs_names', 'cell_type_ontology_term_id',
    'predicted_doublet', 'doublet', 'is_primary_data', 'pass_qc', 'outlier', 'keep_cell',
  ]) {
    assert.equal(isNeverFirstColoring(key), true, key);
  }
  for (const key of ['cell_type', 'leiden', 'tissue', 'organism', 'sex', 'disease']) {
    assert.equal(isNeverFirstColoring(key), false, key);
  }
  assert.deepEqual(order(['batch', 'sample', 'donor', 'barcode']), []);
});

test('a field only its order recommends opens with 2 to the palette\'s designed colors', () => {
  assert.equal(modestCategoryCount(), getCategoryColorSeedCount());
  const fields = [
    { key: 'sex', categoryCount: 1 },
    { key: 'clone', categoryCount: modestCategoryCount() + 1 },
    { key: 'sex2', categoryCount: 2 },
    { key: 'other', categoryCount: null },
  ];
  assert.deepEqual(firstColoringCandidates(fields).map(field => [field.key, field.ranked]), [['sex2', false], ['other', false]]);
  // A ranked name opens at any size above one category.
  assert.deepEqual(
    firstColoringCandidates([{ key: 'cell_type', categoryCount: 400 }, { key: 'cluster', categoryCount: 1 }]).map(f => f.key),
    ['cell_type'],
  );
});

test('the analyses default to the same ranks', () => {
  const categoricalFields = unread(['batch', 'donor', 'sample', 'tissue', 'leiden', 'cell_type']);
  assert.equal(defaultCellTypeField({ categoricalFields, colorField: null }), 'cell_type');
  assert.equal(defaultCellTypeField({ categoricalFields, colorField: 'tissue' }), 'tissue', 'the coloring field');
  assert.equal(defaultCellTypeField({ categoricalFields, colorField: 'donor' }), 'cell_type', 'never a sample');
  assert.equal(defaultSampleField({ categoricalFields, colorField: null }), 'donor', 'the person before the sample and the batch');
  assert.equal(identityField(unread(['batch', 'tissue'])), 'tissue');
  assert.equal(identityField(unread(['batch'])), 'batch', 'the first, when that is all there is');
  assert.equal(sampleField(unread(['batch', 'library_id', 'sample']), 'sample'), 'library_id');

  // A column of an obsm frame is offered beside the obs columns and is no default: launch defaults name obs columns.
  const frame = column => ({ key: `meta[${column}]`, categoryCount: null, obsm: { key: 'meta', column } });
  const withFrame = [frame('cell_type'), frame('donor'), ...unread(['batch', 'tissue']).map(field => ({ ...field, obsm: null }))];
  assert.equal(defaultCellTypeField({ categoricalFields: withFrame, colorField: null }), 'tissue');
  assert.equal(defaultSampleField({ categoricalFields: withFrame, colorField: null }), 'batch');
  assert.equal(defaultCellTypeField({ categoricalFields: withFrame, colorField: 'meta[cell_type]' }), 'meta[cell_type]', 'a coloring chosen by hand');
  assert.equal(DE_OPTIONS.defaultOf('withinField', { categoricalFields: withFrame }), 'batch');
  assert.ok(DE_OPTIONS.entry('withinField').choices({ categoricalFields: withFrame }).some(choice => choice.value === 'meta[cell_type]'), 'offered all the same');
});

function fakeState(fields) {
  const loaded = [];
  return {
    loaded,
    activeFieldSource: null,
    obsData: { fields },
    async ensureFieldLoaded(index) {
      loaded.push(fields[index].key);
      return { ...fields[index], categories: fields[index].read };
    },
  };
}

test('a dataset with no coloring opens colored by its best field, read only when its order alone recommends it', async () => {
  const signal = new AbortController().signal;
  const shown = [];
  const activateField = async index => { shown.push(index); };
  const named = fakeState([
    { key: 'score', kind: 'continuous' },
    { key: 'batch', kind: 'category', categoryCount: null },
    { key: 'cell_type', kind: 'category', categoryCount: null },
  ]);
  assert.equal(await colorByFirstField({ state: named, activateField, signal }), 'cell_type');
  assert.deepEqual(shown, [2]);
  assert.deepEqual(named.loaded, [], 'a ranked name is not read to be counted');

  shown.length = 0;
  const unnamed = fakeState([
    { key: 'barcodes_group', kind: 'category', categoryCount: null, read: Array.from({ length: 5000 }, (_, i) => String(i)) },
    { key: 'deleted', kind: 'category', categoryCount: 3, _isDeleted: true },
    { key: 'sex', kind: 'category', categoryCount: null, read: ['f', 'm'] },
  ]);
  assert.equal(await colorByFirstField({ state: unnamed, activateField, signal }), 'sex');
  assert.deepEqual(unnamed.loaded, ['barcodes_group', 'sex'], 'too many categories: the next');
  assert.deepEqual(shown, [2]);

  shown.length = 0;
  const chosen = { ...fakeState([{ key: 'cell_type', kind: 'category', categoryCount: null }]), activeFieldSource: 'obs' };
  assert.equal(await colorByFirstField({ state: chosen, activateField, signal }), null, 'a coloring already shown stays');
  assert.equal(await colorByFirstField({ state: fakeState([{ key: 'donor', kind: 'category', categoryCount: 4 }]), activateField, signal }), null);
  assert.deepEqual(shown, []);

  // A categorical column of an obsm frame is never the first coloring, however it is named.
  const framed = fakeState([
    { key: 'tissue', kind: 'category', categoryCount: 3, obsm: null },
    { key: 'meta[cell_type]', kind: 'category', categoryCount: 5, obsm: { key: 'meta', column: 'cell_type' } },
  ]);
  assert.equal(await colorByFirstField({ state: framed, activateField, signal }), 'tissue');
  assert.deepEqual(shown, [0]);
});

test('the latent space a computation reads when told none: an integrated latent, then PCA, then LSI, never an embedding; the arrays of no ranked name are the ones passed over', () => {
  const best = entries => latentRepresentation(entries.map(entry => (typeof entry === 'string' ? { key: entry, width: 30 } : { key: entry[0], width: entry[1] })));
  // The conventions: scvi-tools, Harmony, Scanorama, mutual nearest neighbors, before the components they were made from.
  for (const integrated of ['X_scVI', 'X_scANVI', 'X_totalVI', 'X_multiVI', 'X_peakVI', 'X_pca_harmony', 'X_harmony', 'X_scanorama', 'X_mnn', 'scvi']) {
    assert.equal(best(['X_lsi', 'X_pca', integrated, ['X_umap', 2]]), integrated, integrated);
  }
  assert.equal(best(['X_lsi', 'X_pca', ['X_umap', 2], ['X_tsne', 2]]), 'X_pca');
  assert.equal(best(['pca', 'X_lsi']), 'pca', 'a Seurat reduction\'s name');
  assert.equal(best(['X_lsi', ['X_umap', 2]]), 'X_lsi');
  assert.equal(best(['X_pca', 'X_pca_corrected']), 'X_pca', 'the plain name before one that only holds it');
  // Never an embedding: by its name, whatever it was made from, and by its three columns or fewer.
  assert.equal(best(['X_scVI_umap', 'X_pca_tsne', 'X_draw_graph_fa', 'X_umap', 'X_phate', 'spatial']), '');
  assert.equal(best([['X_pca', 2], ['X_scVI', 3]]), '');
  assert.equal(best([['X_pca', 4]]), 'X_pca');
  assert.equal(latentRepresentation([{ key: 'X_pca' }]), 'X_pca', 'an array whose width is not known is ranked by its name');
  // A name no convention holds is not guessed.
  assert.equal(best(['X_emb', 'X_custom', 'latent']), '');
  assert.equal(best([]), '');
  // Among equals the dataset's own array, then the smaller key: one answer whatever the order they are listed in.
  assert.equal(best(['rna:X_pca', 'X_pca']), 'X_pca');
  assert.equal(best(['rna:X_pca', 'atac:X_lsi']), 'rna:X_pca', 'a modality\'s array is ranked by its own name');
  assert.equal(best(['X_scVI_b', 'X_scVI_a']), best(['X_scVI_a', 'X_scVI_b']));
  assert.equal(best(['X_scVI_b', 'X_scVI_a']), 'X_scVI_a');
  // What the rule passes over without ruling it out is what a person may name instead: never an embedding, never a
  // ranked name, in the order given.
  const unranked = entries => unrankedLatents(entries.map(entry => (typeof entry === 'string' ? { key: entry, width: 30 } : { key: entry[0], width: entry[1] })));
  assert.deepEqual(unranked(['X_custom', ['X_umap', 2], 'X_scVI_umap', ['X_emb', 3], 'X_pca', 'rna:latent', 'X_lsi', 'X_emb']), ['X_custom', 'rna:latent', 'X_emb']);
  assert.deepEqual(unrankedLatents([{ key: 'X_custom' }]), ['X_custom'], 'an array whose width is not known is passed over by its name');
  assert.deepEqual(unranked([]), []);
});

test('the counts a computation reads when told none: a layer named as counts, then raw, then X, only a matrix that holds counts', () => {
  const of = list => countsMatrix(list.map(entry => (typeof entry === 'string' ? { key: entry, counts: true } : { key: entry[0], counts: entry[1] })));
  // scanpy's usual file: log-normalized X, the counts in a layer and in raw.
  assert.equal(of([['X', false], 'layer:counts', 'raw']), 'layer:counts');
  assert.equal(of([['X', false], 'raw']), 'raw');
  assert.equal(of(['X', 'raw']), 'raw', 'raw before X');
  assert.equal(of(['X']), 'X', 'Pancreas: X holds the counts');
  // The tiers, best first; equals by the smaller name in code-point order.
  assert.equal(of(['layer:counts_rna', 'layer:umi', 'layer:raw_counts', 'layer:counts']), 'layer:counts');
  assert.equal(of(['layer:counts_rna', 'layer:umi', 'layer:raw_counts']), 'layer:raw_counts');
  assert.equal(of(['layer:counts_rna', 'layer:UMIs']), 'layer:UMIs');
  assert.equal(of(['layer:spliced_counts', 'layer:counts_rna']), of(['layer:counts_rna', 'layer:spliced_counts']));
  assert.equal(of(['layer:spliced_counts', 'layer:counts_rna']), 'layer:counts_rna');
  assert.equal(of(['layer:Counts', 'X']), 'layer:Counts', 'one spelling for every naming convention');
  // scVelo: whole numbers in layers named otherwise are never the counts.
  assert.equal(of([['X', false], 'layer:spliced', 'layer:unspliced', 'layer:ambiguous']), '');
  assert.equal(of(['layer:spliced', 'X']), 'X');
  // A layer named as counts that does not hold them is passed over.
  assert.equal(of([['layer:counts', false], ['layer:logcounts', false], 'raw']), 'raw');
  assert.equal(of([]), '');
});

test('the pseudotime a computation reads when told none: Palantir\'s, scanpy\'s, scVelo\'s latent time and velocity pseudotime, a plain one, then any name holding the word', () => {
  const fields = keys => keys.map(key => ({ key }));
  assert.deepEqual(
    pseudotimeFields(fields(['pseudotime_monocle', 'pseudotime', 'velocity_pseudotime', 'latent_time', 'dpt_pseudotime', 'palantir_pseudotime', 'total_counts'])),
    ['palantir_pseudotime', 'dpt_pseudotime', 'latent_time', 'velocity_pseudotime', 'pseudotime', 'pseudotime_monocle'],
  );
  // One spelling for every convention; among equals the order given; a name that is no pseudotime is none.
  assert.deepEqual(pseudotimeFields(fields(['Slingshot Pseudotime', 'PseudoTime', 'Latent.Time'])), ['Latent.Time', 'PseudoTime', 'Slingshot Pseudotime']);
  assert.deepEqual(pseudotimeFields(fields(['dpt_pseudotime_2', 'dpt_pseudotime'])), ['dpt_pseudotime', 'dpt_pseudotime_2']);
  assert.deepEqual(pseudotimeFields(fields(['leiden', 'time_point', 'latent_time_std'])), []);
});
