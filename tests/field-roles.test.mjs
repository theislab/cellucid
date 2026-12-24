/**
 * What a categorical field reads as, from its name (`app/utils/field-roles.js`, and `utils/field-names.js` for a sample's),
 * the coloring a dataset opens with when nothing chose one
 * (`app/first-coloring.js`), the latent space, the matrix of counts and the
 * pseudotime a computation reads when told none, and the columns that hold
 * each cell's total count.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { colorByFirstField } from '../assets/js/app/first-coloring.js';
import { defaultCellTypeField, defaultSampleField } from '../assets/js/app/analysis/options/composition-options.js';
import { SAMPLES_OPTIONS } from '../assets/js/app/analysis/options/samples-options.js';
import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import {
  controlCategories,
  countsMatrix,
  firstColoringCandidates,
  identityField,
  isIntegratedLatent,
  clonesField,
  isNeverFirstColoring,
  namesCloneSize,
  latentRepresentation,
  librarySizeFields,
  modestCategoryCount,
  perturbationFields,
  pseudotimeFields,
  referenceAmong,
  fieldsSamplesMayShare,
  sampleField,
  captureField,
  clusterField,
  sectionField,
  sectionsWithinField,
  splitField,
  unrankedLatents,
} from '../assets/js/app/utils/field-roles.js';
import { namesTheSample, normalizedFieldName } from '../assets/js/utils/field-names.js';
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
  // Cell Ranger's own first clustering, before its k-means of 2 to 10 clusters.
  assert.equal(order(['gene_expression_kmeans_10_clusters', 'gene_expression_graphclust'])[0], 'gene_expression_graphclust');
});

test('never first: samples and their kin, ids and barcodes, quality flags, clones', () => {
  for (const key of [
    'sample', 'sample_id', 'donor', 'donor_id', 'patient', 'individual', 'subject', 'orig.ident', 'library',
    'batch', 'plate', 'well', 'lane', 'replicate', 'dataset', 'assay', 'suspension_type',
    'barcode', 'cell_id', 'obs_names', 'cell_type_ontology_term_id',
    'predicted_doublet', 'doublet', 'decontX_clusters', 'is_primary_data', 'pass_qc', 'outlier', 'keep_cell',
    'clone', 'clonotype', 'clone_id_size', 'TRB_cdr3', 'CTstrict',
  ]) {
    assert.equal(isNeverFirstColoring(key), true, key);
  }
  for (const key of ['cell_type', 'leiden', 'tissue', 'organism', 'sex', 'disease']) {
    assert.equal(isNeverFirstColoring(key), false, key);
  }
  assert.deepEqual(order(['batch', 'sample', 'donor', 'barcode']), []);
});

test('the clusters of every cell come before those of some, by their names', () => {
  const file = ['clusters_coarse', 'louvain_Alpha', 'louvain_Beta', 'clusters', 'leiden_0.5'];
  assert.deepEqual(firstColoringCandidates(unread(file)).map(field => field.key), ['clusters', 'leiden_0.5', 'louvain_Alpha', 'louvain_Beta', 'clusters_coarse']);
  assert.equal(identityField(unread(file)), 'clusters');
  assert.equal(clusterField(unread(['leiden_T', 'leiden_res0_5', 'leiden'])), 'leiden');
});

test('the field of the clones is found by its name, and what says their size is known for that', () => {
  const chosen = (...keys) => clonesField(keys.map(key => ({ key })));
  assert.equal(chosen('cell_type', 'raw_clonotype_id', 'clone'), 'clone');
  assert.equal(chosen('CTaa', 'CTstrict', 'cloneSize'), 'CTstrict');
  assert.equal(chosen('IR_clonotype', 'sample'), 'IR_clonotype');
  assert.equal(chosen('cell_type', 'clone_size', 'TRB_cdr3', 'cyclone_phase'), '');
  for (const key of ['clone_size', 'cloneSize', 'clone_id_size', 'clonal_expansion', 'clonalProportion']) assert.equal(namesCloneSize(key), true, key);
  for (const key of ['clone', 'cell_size', 'expansion', 'clone_1']) assert.equal(namesCloneSize(key), false, key);
});

test('a sample under another name is told from what a sample has', () => {
  for (const key of ['donor', 'donor_id', 'Sample', 'orig.ident', 'library_uuid', 'sequencing_run', 'BatchID', 'libraries', 'studies', 'plate_2', 'sample_name', 'assay']) assert.equal(namesTheSample(key), true, key);
  for (const key of ['condition', 'sample_type', 'patient_status', 'donor_age', 'batch_of_drug', 'cell_type', 'sex', 'id']) assert.equal(namesTheSample(key), false, key);
});

test('the fields several samples of a field may share: the people, then the samples of a library or a batch, never what stands further from the person', () => {
  const fields = unread(['cell_type', 'patient_sex', 'pool_of_patients', 'patient_pool', 'batch', 'sample_id', 'biopsy', 'Patient ID', 'library', 'integration_donor']);
  const shared = field => fieldsSamplesMayShare(fields, field).map(({ field: { key }, of }) => `${key} (${of})`);
  const people = ['Patient ID (donor)', 'integration_donor (donor)'];
  assert.deepEqual(shared('sample_id'), people);
  assert.deepEqual(shared('library'), [...people, 'sample_id (sample)']);
  assert.deepEqual(shared('biopsy'), [...people, 'sample_id (sample)'], 'a field its name does not place');
  assert.deepEqual(shared('Patient ID'), people.filter(name => !name.startsWith('Patient ID')));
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
  // What a view is split by: a condition, else a sample, else another field than the coloring one.
  assert.equal(splitField(unread(['cell_type', 'donor', 'disease']), 'cell_type'), 'disease');
  assert.equal(splitField(unread(['cell_type', 'donor', 'sex']), 'cell_type'), 'donor');
  assert.equal(splitField(unread(['cell_type', 'sex']), 'cell_type'), 'sex');
  assert.equal(splitField(unread(['cell_type']), 'cell_type'), '');
  // What the samples are comes before what they have, whichever the file holds first; then the person, then the plainest name.
  assert.equal(sampleField(unread(['subject_type', 'sample', 'subject_ID'])), 'subject_ID');
  assert.equal(sampleField(unread(['donor_sex', 'batch'])), 'batch');
  assert.equal(sampleField(unread(['healthy_donor', 'library', 'donor_id'])), 'donor_id');
  assert.equal(sampleField(unread(['sample', 'integration_donor'])), 'integration_donor');
  assert.equal(sampleField(unread(['donor_sex'])), 'donor_sex', 'the only one');
  // Quality is judged within a capture: the two samples of one donor are two.
  assert.equal(captureField(unread(['batch', 'donor', 'condition', 'sample'])), 'sample');
  assert.equal(captureField(unread(['donor_id', 'library_id', 'batch'])), 'library_id');
  assert.equal(captureField(unread(['batch', 'donor', 'condition'])), 'donor', 'the person before the technical batch');
  assert.equal(captureField([{ key: 'sample', categoryCount: 1 }, { key: 'donor', categoryCount: 6 }]), 'donor', 'one category parts no cells');
  assert.equal(captureField([{ key: 'sample', categoryCount: 1 }]), 'sample');
  assert.equal(captureField(unread(['condition', 'leiden'])), '');
  // A map of the samples has a dot for each of them: a donor's two are two dots, or neither condition nor a stray sample shows.
  const samplesOf = (keys, colorField = null) => SAMPLES_OPTIONS.defaultOf('samples', { categoricalFields: unread(keys), colorField });
  assert.equal(samplesOf(['donor', 'condition', 'sample', 'cell_type']), 'sample');
  assert.equal(samplesOf(['donor', 'condition', 'cell_type']), 'donor');
  assert.equal(samplesOf(['condition', 'cell_type']), '');

  // A column of an obsm frame is offered beside the obs columns and is no default: launch defaults name obs columns.
  const frame = column => ({ key: `meta[${column}]`, categoryCount: null, obsm: { key: 'meta', column } });
  const withFrame = [frame('cell_type'), frame('donor'), ...unread(['batch', 'tissue']).map(field => ({ ...field, obsm: null }))];
  assert.equal(defaultCellTypeField({ categoricalFields: withFrame, colorField: null }), 'tissue');
  assert.equal(defaultSampleField({ categoricalFields: withFrame, colorField: null }), 'batch');
  assert.equal(defaultCellTypeField({ categoricalFields: withFrame, colorField: 'meta[cell_type]' }), 'meta[cell_type]', 'a coloring chosen by hand');
  assert.equal(DE_OPTIONS.defaultOf('withinField', { categoricalFields: withFrame, colorField: 'batch' }), 'tissue', 'whatever colors the view');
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
      const { read = ['a', 'b'], codes = [0, 1] } = fields[index];
      return { ...fields[index], categories: read, codes: Uint8Array.from(codes) };
    },
  };
}

test('a dataset with no coloring opens colored by its best field that groups most of its cells', async () => {
  const signal = new AbortController().signal;
  const shown = [];
  const activateField = async index => { shown.push(index); };
  const choosingColor = () => false;
  const named = fakeState([
    { key: 'score', kind: 'continuous' },
    { key: 'batch', kind: 'category', categoryCount: null },
    { key: 'cell_type', kind: 'category', categoryCount: null },
  ]);
  assert.equal(await colorByFirstField({ state: named, activateField, choosingColor, signal }), 'cell_type');
  assert.deepEqual(shown, [2]);
  assert.deepEqual(named.loaded, ['cell_type'], 'nothing but what is shown is read');

  // A clustering of one cell type leaves the others gray: the next that groups most cells, a better name or not.
  shown.length = 0;
  const partial = { read: ['a', 'b'], codes: [0, 1, 255, 255, 255] };
  const subclustered = [{ key: 'cell_type_t', kind: 'category', ...partial }, { key: 'donor', kind: 'category' }, { key: 'tissue', kind: 'category' }];
  assert.equal(await colorByFirstField({ state: fakeState(subclustered), activateField, choosingColor, signal }), 'tissue');
  assert.equal(await colorByFirstField({ state: fakeState(subclustered.slice(0, 2)), activateField, choosingColor, signal }), 'cell_type_t', 'the only one there is');
  assert.deepEqual(shown, [2, 0]);

  shown.length = 0;
  const unnamed = fakeState([
    { key: 'barcodes_group', kind: 'category', categoryCount: null, read: Array.from({ length: 5000 }, (_, i) => String(i)) },
    { key: 'deleted', kind: 'category', categoryCount: 3, _isDeleted: true },
    { key: 'sex', kind: 'category', categoryCount: null, read: ['f', 'm'] },
  ]);
  assert.equal(await colorByFirstField({ state: unnamed, activateField, choosingColor, signal }), 'sex');
  assert.deepEqual(unnamed.loaded, ['barcodes_group', 'sex'], 'too many categories: the next');
  assert.deepEqual(shown, [2]);

  shown.length = 0;
  const chosen = { ...fakeState([{ key: 'cell_type', kind: 'category', categoryCount: null }]), activeFieldSource: 'obs' };
  assert.equal(await colorByFirstField({ state: chosen, activateField, choosingColor, signal }), null, 'a coloring already shown stays');
  assert.equal(await colorByFirstField({ state: fakeState([{ key: 'donor', kind: 'category', categoryCount: 4 }]), activateField, choosingColor, signal }), null);
  // Chosen while the first one is read, and still being read itself.
  const picked = fakeState([{ key: 'cell_type', kind: 'category', categoryCount: null }]);
  assert.equal(await colorByFirstField({ state: picked, activateField, choosingColor: () => picked.loaded.length > 0, signal }), null, 'a coloring chosen meanwhile stays');
  assert.deepEqual(shown, []);

  // A categorical column of an obsm frame is never the first coloring, however it is named.
  const framed = fakeState([
    { key: 'tissue', kind: 'category', categoryCount: 3, obsm: null },
    { key: 'meta[cell_type]', kind: 'category', categoryCount: 5, obsm: { key: 'meta', column: 'cell_type' } },
  ]);
  assert.equal(await colorByFirstField({ state: framed, activateField, choosingColor, signal }), 'tissue');
  assert.deepEqual(shown, [0]);
});

test('the latent space a computation reads when told none: an integrated latent, then PCA, then LSI, never an embedding; the arrays of no ranked name are the ones passed over', () => {
  const best = entries => latentRepresentation(entries.map(entry => (typeof entry === 'string' ? { key: entry, width: 30 } : { key: entry[0], width: entry[1] })));
  // The conventions: scvi-tools, Harmony, Scanorama, mutual nearest neighbors, before the components they were made from.
  for (const integrated of ['X_scVI', 'X_scANVI', 'X_totalVI', 'X_multiVI', 'X_peakVI', 'X_pca_harmony', 'X_harmony', 'X_scanorama', 'X_mnn', 'scvi', 'X_pca_combat', 'integrated.cca', 'X_pca_integrated']) {
    assert.equal(best(['X_lsi', 'X_pca', integrated, ['X_umap', 2]]), integrated, integrated);
    assert.ok(isIntegratedLatent(integrated) && isIntegratedLatent(`rna:${integrated}`), `${integrated} is what an integration made`);
  }
  // What a correction may start from: components no name says are integrated, and never an embedding of such.
  for (const key of ['X_pca', 'pca', 'X_lsi', 'X_custom', 'X_pca_corrected', 'X_scVI_umap', 'harmony:X_pca']) assert.equal(isIntegratedLatent(key), false, key);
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
  // Copy number's windows and components say where the genome changed, not what a cell is: found and offered by name, never taken.
  assert.equal(best(['X_cnv', 'X_cnv_pca', 'cnv_pca']), '');
  assert.equal(best(['X_cnv_pca', 'X_lsi']), 'X_lsi');
  assert.deepEqual(unranked(['X_cnv_pca', 'X_custom']), ['X_custom']);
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
  assert.equal(of(['layer:counts_rna', 'layer:umi', 'layer:raw', 'layer:raw_counts', 'layer:counts']), 'layer:counts');
  assert.equal(of(['layer:counts_rna', 'layer:umi', 'layer:raw', 'layer:raw_counts']), 'layer:raw_counts');
  assert.equal(of(['layer:counts_rna', 'layer:UMIcounts', 'layer:raw']), 'layer:raw', 'x.raw.mtx beside the values made from it');
  assert.equal(of(['layer:counts_rna', 'layer:UMIcounts', 'X']), 'layer:UMIcounts');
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

test('a cell\'s total count is of one modality: its own column, or the assay\'s its name says; a name that says none only where there is no other', () => {
  const of = (keys, genes) => librarySizeFields(keys.map(key => ({ key })), genes);
  assert.deepEqual(of(['library_size', 'nUMI', 'nCount_RNA', 'nCount_ADT', 'n_counts', 'total_counts', 'size_factor']),
    ['total_counts', 'n_counts', 'nCount_RNA', 'nUMI', 'library_size'], 'a dataset of one matrix');
  assert.deepEqual(of(['UMI count', 'ncounts', 'ngenes', 'nperts', 'read count']), ['ncounts', 'UMI count'], 'a CRISPR screen as scPerturb keeps it');
  // A Seurat object of several assays keeps every assay's total in its one cell frame.
  const cite = ['nCount_RNA', 'nFeature_RNA', 'nCount_ADT', 'nCount_SCT', 'nUMI'];
  const assays = ['SCT', 'RNA', 'ADT', 'HTO'];
  assert.deepEqual(assays.map(modality => of(cite, { modality, modalities: assays })), [['nCount_SCT'], ['nCount_RNA'], ['nCount_ADT'], []]);
  // A MuData's modality has columns of its own; what the dataset's own column counts is not said.
  const multiome = ['total_counts', 'atac:n_counts', 'rna:nUMI', 'rna:total_counts', 'nCount_RNA'];
  assert.deepEqual(['rna', 'atac', 'prot'].map(modality => of(multiome, { modality, modalities: ['rna', 'atac', 'prot'] })),
    [['rna:total_counts', 'nCount_RNA', 'rna:nUMI'], ['atac:n_counts'], []]);
  assert.deepEqual(of(['nCount_RNA', 'total_counts', 'adt:n_counts'], { modality: 'adt', modalities: ['adt'] }), ['total_counts', 'adt:n_counts'], 'a dataset of one modality');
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

test('the sections of a tissue when told none: the best named after one, a sample where no field is, and what a numbered section is counted within', () => {
  const of = (...fields) => sectionField(fields.map(field => (typeof field === 'string' ? { key: field, categoryCount: null } : { key: field[0], categoryCount: field[1] })));
  assert.equal(of('cell_type', 'slide_id', 'brain_section_label', 'sample'), 'brain_section_label');
  assert.equal(of('leiden', 'donor_id', 'Puck'), 'Puck');
  assert.equal(of(['slice', 1], ['sample_id', 6]), 'sample_id', 'one category tells no sections apart');
  assert.equal(of('cell_type', 'leiden'), '');
  // A name that only holds the word, or says something of a section, names none.
  assert.equal(of('section_area', 'core_genes_score'), '');

  const within = (field, ...keys) => sectionsWithinField([field, ...keys].map(key => ({ key })), field);
  assert.equal(within('slice', 'cell_type', 'sample', 'donor_id'), 'donor_id');
  assert.equal(within('slice', 'cell_type'), '');
  assert.equal(within('sample', 'donor_id'), '', 'the names of samples are their own');
});

test('the field that says what was done to each cell: the gene targeted, then the perturbation or the drug, then the guide', () => {
  const fields = keys => perturbationFields(keys.map(key => ({ key })));
  assert.deepEqual(fields(['guide_ID', 'perturbation', 'gene_target', 'NT', 'replicate', 'cell_type']), ['gene_target', 'perturbation', 'guide_ID'], 'Papalexi\'s columns');
  assert.deepEqual(fields(['sgRNA', 'drug', 'Target Gene']), ['Target Gene', 'drug', 'sgRNA'], 'one spelling for every convention');
  // What a perturbation is of, and how many a cell has, name none.
  assert.deepEqual(fields(['perturbation_type', 'nperts', 'gene_id', 'transcript', 'tissue_type', 'cell_line', 'gem_group']), []);
});

test('the control of a screen by its categories\' names: guides that target nothing, else the carrier or no treatment, else a target no cell needs', () => {
  const alone = name => controlCategories(['STAT1', name]).length === 1;
  for (const name of [
    'NT', 'NTC', 'NTg4', 'non-targeting', 'non-targeting_00023|non-targeting_01205', 'NonTargeting', 'NO-TARGET', 'control', 'ctrl', 'ctrl+ctrl', 'NegCtrl10_NegCtrl0__NegCtrl10_NegCtrl0',
    'negative control', 'control_1', 'Control_g3', 'safe-targeting', 'sgNT', 'sgCtrl', 'sgControl-2', 'non-targeting guide', 'Non_Targeting_Human_CRi_0312', 'DMSO', 'DMSO_TF', 'Vehicle',
    'untreated', 'Unstimulated', 'PBS', 'WT', 'wild type', 'Mock', 'scramble', 'AAVS1', 'INTERGENIC1144216', 'LacZ',
  ]) assert.equal(alone(name), true, name);
  // A gene whose name begins like a control's, and a control beside a target, are perturbations.
  for (const name of ['AHR+ctrl', 'ctrl+AHR', 'CNTN1', 'NTRK1', 'NT5E', 'NTS', 'WT1', 'WTAP', 'CTLA4', 'CTRB1', 'DMSO+IFNG', 'CTRL_AHR']) assert.equal(alone(name), false, name);
  // Every guide of the best kind of control is the control; a lesser kind beside it is not.
  assert.deepEqual(controlCategories(['NTg1', 'STAT1', 'NTg2', 'AAVS1', 'untreated']), ['NTg1', 'NTg2']);
  assert.deepEqual(controlCategories(['untreated', 'IFNG']), ['untreated']);
  assert.deepEqual(controlCategories(['STAT1', 'JAK2']), []);
  // Healthy cells and those of before are no control of a screen, nor is a control's name among other words.
  for (const name of ['healthy', 'normal', 'before', 'baseline', 'rep2-ctrl', 'Unstimulated control cells of day 1']) assert.equal(alone(name), false, name);
});

test('the reference of groups nobody chose one of: the one whose name says control, untreated, healthy or before; else the first listed', () => {
  const reference = (names, of) => names[referenceAmong(names, of)];
  // Conditions of real datasets, as their files list them.
  for (const [names, expected] of [
    [['ctrl', 'stim'], 'ctrl'],
    [['control', 'IFN-beta'], 'control'],
    [['Stimulated with interferon-β (6 h)', 'Unstimulated control'], 'Unstimulated control'],
    [['stimulated', 'unstimulated'], 'unstimulated'],
    [['IFNb', 'IFNb+ IFNg', 'IFNg', 'No stimulation'], 'No stimulation'],
    [['Treated', 'Unknown', 'Untreated'], 'Untreated'],
    [['drug', 'placebo'], 'placebo'],
    [['COVID-19', 'normal'], 'normal'],
    [['Crohn disease', 'ulcerative colitis', 'normal'], 'normal'],
    [['diseased', 'healthy'], 'healthy'],
    [['Healthy', 'Inflamed', 'Non-inflamed'], 'Healthy'],
    [['Inflamed', 'Non-inflamed'], 'Non-inflamed'],
    [['pathological', 'Non-pathological'], 'Non-pathological'],
    [['Blood', 'NAT', 'Tumor'], 'NAT'],
    [['Tumor', 'Normal adjacent tissue', 'Blood'], 'Normal adjacent tissue'],
    [['ko/ko', 'ko/wt', 'wt/wt'], 'wt/wt'],
    [['after', 'before'], 'before'],
    [['On treatment', 'Post treatment', 'Pre treatment'], 'Pre treatment'],
    [['Post-chemo', 'Pre-chemo'], 'Pre-chemo'],
    [['24hr', '6hr'], '6hr'],
    [['day 7', 'day 14', 'day 0'], 'day 0'],
    [['82-year-old stage', '24-year-old stage'], '24-year-old stage'],
  ]) assert.equal(reference(names), expected, names.join(' | '));
  // The better name wins, whatever is listed first, and the word alone wins over the word among others.
  assert.equal(reference(['before', 'healthy', 'WT', 'untreated', 'control']), 'control');
  assert.equal(reference(['before', 'healthy', 'WT', 'untreated']), 'untreated');
  assert.equal(reference(['treated control', 'control']), 'control');
  // Two as good, or a name that only holds the letters or denies the word: no guess.
  for (const names of [
    ['treated control', 'healthy control'], ['D01_ctrl', 'D01_stim', 'D02_ctrl', 'D02_stim'], ['placebo_resp', 'placebo_nonresp', 'toci_resp'],
    ['abnormal', 'other'], ['disease', 'not healthy'], ['uncontrolled', 'other'], ['CTLA4', 'WT1'], ['stem cell', 'pre-B cell'], ['memory', 'naive'], ['guide', 'negative'],
  ]) assert.equal(referenceAmong(names), 0, names.join(' | '));
  for (const names of [['other', 'abnormal'], ['WT1', 'WAS'], ['classical', 'non-classical'], ['male', 'female']]) assert.equal(referenceAmong(names), 0, names.join(' | '));
  // A number is a time only where every category of the field is one.
  assert.equal(reference(['D7', 'D4'], { field: ['BS', 'D7', 'D4'] }), 'D7');
  assert.equal(reference(['sample 2', 'sample 1']), 'sample 2');
  // The order a person made is theirs: its first is the reference.
  assert.equal(reference(['stim', 'ctrl'], { byHand: true }), 'stim');
});
