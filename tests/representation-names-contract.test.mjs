/**
 * The short names embeddings are listed by (Data mapping's checklist, the
 * View N shows picker, view rows, the Dataset box): a MuData modality's
 * arrays are named as the dataset's own are, their modality after them
 * (never by their raw keys, `rna:X_phate3`, beside `UMAP` and `t-SNE`), and a
 * Seurat key with dots is split at them. Two arrays a menu would list the
 * same way are named by their keys (else Garcia, He and Kanemaru would list
 * `X_umap` and `X_umap_2d` both as "UMAP 2D").
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { mapsInTwoDimensions, representationComponentNames, representationName } from '../assets/js/data/representation-names.js';

/** The name of a layout of every column of the array `key`, as the menus name it. */
const keyName = (key, options) => representationName({ label: key, layoutKey: key, provenance: { key, columns: null } }, options);

test('a modality\'s array is named as its own, its modality after it', () => {
  assert.equal(keyName('rna:X_umap'), 'UMAP (rna)');
  assert.equal(keyName('prot:X_umap'), 'UMAP (prot)');
  assert.equal(keyName('rna:spatial'), 'Spatial (rna)');
  assert.equal(keyName('rna:X_tsne_3d'), 't-SNE (rna)');
  assert.equal(
    representationName({ label: 'rna:X_pca', layoutKey: 'rna:X_pca[2,3]', provenance: { key: 'rna:X_pca', columns: [2, 3] }, width: 50 }),
    'PCA 3,4 (rna)'
  );
  assert.equal(
    representationName({ label: 'rna:X_umap', layoutKey: 'rna:X_umap', provenance: { key: 'rna:X_umap', columns: [0, 1] }, width: 2 }),
    'UMAP (rna)'
  );
});

test('a Seurat reduction key with dots is split at them; the dataset\'s own keys are named as before', () => {
  assert.equal(keyName('X_wnn.umap'), 'WNN UMAP');
  assert.equal(keyName('X_ref.umap'), 'ref UMAP');
  assert.equal(keyName('X_umap_3d'), 'UMAP');
  assert.equal(keyName('X_draw_graph_fa'), 'ForceAtlas2');
  assert.equal(keyName('UMAP_harmony'), 'UMAP Harmony');
  // A key of several words (SCope's names) is a key; a name a person gave stays as it was given.
  assert.equal(keyName('X_Scanpy tSNE'), 'Scanpy t-SNE');
  assert.equal(keyName('X_SCENIC t-SNE AUC 298 regulons (50PCs, 50 perplexity)'), 'SCENIC t-SNE AUC 298 regulons (50PCs, 50 perplexity)');
  assert.equal(representationName({ label: 'X_mine, as I drew it', layoutKey: 'X_umap', provenance: { key: 'X_umap', columns: null } }), 'X_mine, as I drew it');
  assert.equal(
    representationName({ label: 'X_pca', layoutKey: 'X_pca[0,1]', provenance: { key: 'X_pca', columns: [0, 1] }, width: 50 }),
    'PCA 1,2'
  );
});

test('arrays a menu would list the same way are named by their keys; ones the dimension tells apart are not', () => {
  // The Garcia, He and Kanemaru samples' obsm.
  const arrays = [['scvi', 10], ['X_pca', 50], ['X_umap', 2], ['X_umap_1d', 1], ['X_umap_2d', 2], ['X_umap_3d', 3]]
    .map(([key, width]) => ({ key, width }));
  const named = key => representationName({ label: key, layoutKey: key, provenance: { key, columns: null } }, { arrays });
  assert.equal(named('X_umap'), 'UMAP (X_umap)');
  assert.equal(named('X_umap_2d'), 'UMAP (X_umap_2d)');
  assert.equal(named('X_umap_1d'), 'UMAP');
  assert.equal(named('X_umap_3d'), 'UMAP');
  assert.equal(named('X_pca'), 'PCA');
  assert.equal(keyName('X_umap', { arrays }), 'UMAP (X_umap)');
  // A column selection keeps its columns before the key; a modality's twins are named by theirs.
  assert.equal(
    representationName({ label: 'X_umap', layoutKey: 'X_umap[1]', provenance: { key: 'X_umap', columns: [1] }, width: 2 }, { arrays }),
    'UMAP 2 (X_umap)'
  );
  const mudata = [{ key: 'rna:X_umap', width: 2 }, { key: 'rna:X_umap_2d', width: 2 }, { key: 'prot:X_umap', width: 2 }];
  assert.equal(keyName('rna:X_umap', { arrays: mudata }), 'UMAP (rna:X_umap)');
  assert.equal(keyName('prot:X_umap', { arrays: mudata }), 'UMAP (prot)');
  // Without the dataset's arrays (a name read alone), the short name.
  assert.equal(keyName('X_umap'), 'UMAP');
});

test('a figure names the components a layout shows as the method names them, numbered from 1', () => {
  const components = (label, dimension, provenance) => representationComponentNames({ label, dimension, provenance });
  assert.deepEqual(components('X_umap', 2, { key: 'X_umap', columns: null }), ['UMAP 1', 'UMAP 2']);
  assert.deepEqual(components('X_umap_3d', 3, { key: 'X_umap_3d', columns: null }), ['UMAP 1', 'UMAP 2', 'UMAP 3']);
  assert.deepEqual(components('X_pca', 2, { key: 'X_pca', columns: [0, 2] }), ['PC 1', 'PC 3']);
  assert.deepEqual(components('X_pca[1,2]', 2, null), ['PC 2', 'PC 3']);
  assert.deepEqual(components('X_diffmap', 2, { key: 'X_diffmap', columns: [1, 2] }), ['DC 2', 'DC 3']);
  assert.deepEqual(components('rna:X_tsne', 2, { key: 'rna:X_tsne', columns: null }), ['t-SNE 1', 't-SNE 2']);
  assert.deepEqual(components('X_Scanpy UMAP', 2, { key: 'X_Scanpy UMAP', columns: null }), ['Scanpy UMAP 1', 'Scanpy UMAP 2']);
  assert.deepEqual(components('X_draw_graph_fa', 2, { key: 'X_draw_graph_fa', columns: null }), ['ForceAtlas2 1', 'ForceAtlas2 2']);
  assert.deepEqual(components('spatial', 2, { key: 'spatial', columns: null }), ['Spatial 1', 'Spatial 2']);
  assert.deepEqual(components('My layout', 2, null), ['My layout 1', 'My layout 2']);
});

test('a map on in 2D and in 3D is one map, named without what tells its two arrays apart', () => {
  const of = (key, dimension, name, { columns = Array.from({ length: dimension }, (_, index) => index), isDefault = false } = {}) => (
    { layoutKey: `${key}:${columns}`, dimension, name, isDefault, ref: { key, columns } }
  );
  const read = representations => mapsInTwoDimensions(representations).map(({ text, flat, deep }) => [text, flat.layoutKey, deep.layoutKey]);
  assert.deepEqual(read([
    of('X_umap_3d', 3, 'UMAP'), of('X_umap', 2, 'UMAP (X_umap)'), of('X_umap_2d', 2, 'UMAP (X_umap_2d)', { isDefault: true }),
    of('X_pca', 3, 'PCA 1,2,3'), of('X_pca', 2, 'PCA 1,3', { columns: [0, 2] }), of('X_pca', 2, 'PCA 1,2'),
    of('X_tsne', 2, 't-SNE'), of('X_phate', 3, 'PHATE'), of('X_umap_1d', 1, 'UMAP'),
  ]), [
    ['UMAP', 'X_umap_2d:0,1', 'X_umap_3d:0,1,2'],
    ['PCA', 'X_pca:0,1', 'X_pca:0,1,2'],
  ]);
  // Each modality's is its own; a name both share, a person's among them, is kept.
  assert.deepEqual(read([
    of('rna:X_umap_2d', 2, 'UMAP (rna)'), of('rna:X_umap_3d', 3, 'UMAP (rna)'), of('prot:X_umap_3d', 3, 'UMAP (prot)'),
  ]), [['UMAP (rna)', 'rna:X_umap_2d:0,1', 'rna:X_umap_3d:0,1,2']]);
});
