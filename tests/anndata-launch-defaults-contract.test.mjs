/**
 * Launch defaults: the choices a dataset opened from an AnnData file starts
 * with when a launch names them (`cellucid serve`, `serve_anndata`,
 * `show_anndata` pass the server options through). Every key is optional and
 * an absent key keeps the automatic choice; a named choice seeds the
 * data-mapping catalog's defaults, so the panel can still change it. Read
 * from a real `.h5ad` and Zarr ZIP through the reader worker's own handler.
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { mountedObsKeys, requireAnnDataLaunchDefaults } from '../assets/js/data/base-anndata-adapter.js';
import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { AnnDataReaderClient } from '../assets/js/data/anndata-reader-client.js';
import { storedObsm } from './helpers/stored-obsm.mjs';
import { normalizePositions } from '../assets/js/data/position-layout.js';

function silenceNotifications(t) {
  const notifications = getNotificationCenter();
  const names = ['startDownload', 'updateDownload', 'completeDownload', 'failDownload', 'dismissDownload', 'warning', 'error', 'info', 'loading', 'complete', 'fail', 'dismiss'];
  const originals = new Map(names.map(name => [name, notifications[name]]));
  let next = 0;
  for (const name of names) notifications[name] = () => `${name}-${++next}`;
  t.after(() => {
    for (const [name, method] of originals) {
      if (method === undefined) delete notifications[name];
      else notifications[name] = method;
    }
  });
}

async function open(t, format, defaults) {
  silenceNotifications(t);
  if (format === 'H5AD') {
    const file = new File([await readFile(new URL('./browser/fixtures/data-mapping-full.h5ad', import.meta.url))], 'data-mapping-full.h5ad');
    const source = new AnnDataFileSource();
    t.after(() => source.clear());
    await source.loadFile(file, { defaults });
    return source;
  }
  const file = new File([await readFile(new URL('./browser/fixtures/data-mapping-full.zarr.zip', import.meta.url))], 'data-mapping-full.zarr.zip');
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  await source.loadFile(file, { defaults });
  return source;
}

/** The files opened in `t` state `defaults` about themselves (`uns['cellucid']['defaults']`). */
function fileStates(t, defaults) {
  const original = AnnDataReaderClient.prototype.getDatasetMetadata;
  AnnDataReaderClient.prototype.getDatasetMetadata = async function (...args) {
    const metadata = await original.apply(this, args);
    return { ...metadata, cellucid: { ...metadata.cellucid, defaults } };
  };
  t.after(() => { AnnDataReaderClient.prototype.getDatasetMetadata = original; });
}

test('launch defaults are checked by name and type before anything is read', () => {
  assert.deepEqual(requireAnnDataLaunchDefaults({}), {});
  assert.throws(
    () => requireAnnDataLaunchDefaults({ knnKey: 'connectivities', embedding: 'X_umap' }),
    { code: 'launch-defaults-unknown' }
  );
  assert.throws(() => requireAnnDataLaunchDefaults({ expression: 'raw' }), { code: 'launch-default-expression' });
  assert.throws(() => requireAnnDataLaunchDefaults({ centroidOutlierQuantile: 0.9 }), { code: 'launch-defaults-unknown' });
  assert.throws(() => requireAnnDataLaunchDefaults({ centroidMinPoints: 0 }), { code: 'launch-default-centroid-min-points' });
  assert.throws(() => requireAnnDataLaunchDefaults({ obsKeys: [] }), { code: 'launch-default-obs-keys' });
  assert.throws(() => requireAnnDataLaunchDefaults({ normalizeEmbeddings: 'no' }), { code: 'launch-default-normalize' });
  assert.throws(() => requireAnnDataLaunchDefaults({ embedding2d: ['X_pca'] }), { code: 'launch-default-embedding' });
  assert.deepEqual(
    requireAnnDataLaunchDefaults({ embedding2d: { key: 'X_pca', columns: [2, 0] }, knn: null, embedding3d: null }),
    { embedding2d: { key: 'X_pca', columns: [2, 0] }, knn: null }
  );
  // Checked defaults check again unchanged (a source checks them before
  // reading, the adapter when it is made).
  const checked = requireAnnDataLaunchDefaults({ embedding1d: 'X_umap_1d', obsKeys: ['a'], latentKey: null });
  assert.deepEqual(requireAnnDataLaunchDefaults(checked), checked);
});

for (const format of ['H5AD', 'Zarr ZIP']) {
  test(`${format}: named launch defaults seed the catalog, the field lists and the reads`, async t => {
    const source = await open(t, format, {
      embedding2d: { key: 'X_pca', columns: [3, 1] },
      knn: 'scvi_connectivities',
      expression: 'layers/log1p',
      geneIdColumn: 'gene_symbols',
      latentKey: 'X_scVI',
      obsKeys: ['cell_type'],
      normalizeEmbeddings: false,
      centroidMinPoints: 3,
    });
    const adapter = source.getAdapter();
    const defaults = adapter.getMappingCandidates().defaults;
    assert.deepEqual(defaults.embeddings.defaults['2d'], { key: 'X_pca', columns: [3, 1] });
    assert.equal(defaults.knn, 'scvi_connectivities');
    assert.equal(defaults.expression, 'layer:log1p');
    assert.equal(defaults.geneNames, 'column:gene_symbols');
    assert.equal(defaults.latent, 'X_scVI');
    assert.ok(
      !defaults.embeddings.enabled.some(ref => ref.key === 'X_scVI'),
      'the latent space is not offered as an embedding'
    );
    assert.ok(!adapter.getMappingCandidates().guessed.includes('expression'));

    // The obs fields shown, and the latent space they open with. The columns of obsm are fields beside the obs
    // columns a launch names, as computed ones are; the dataset's identity lists the obs columns alone.
    const obs = adapter.getObsFields();
    assert.deepEqual(obs.fields.filter(field => field.obsm === null).map(field => [field.key, field.kind]), [['cell_type', 'category']]);
    assert.deepEqual(obs.fields.filter(field => field.obsm?.key === 'X_pca').map(field => field.key), ['X_pca[0]', 'X_pca[1]', 'X_pca[2]', 'X_pca[3]', 'X_pca[4]', 'X_pca[5]']);
    assert.equal(obs.latent_key, 'X_scVI');
    assert.equal(obs.outlier_min_points, 3);
    const latentIndex = adapter.getMappingCandidates().obsm.findIndex(item => item.key === 'X_scVI');
    assert.equal(obs.fields.find(field => field.key === 'cell_type').outlierQuantilesPath, `outliers/${latentIndex}/0`);
    const identity = source._metadata;
    assert.deepEqual(identity.obs_fields.map(field => field.key), ['cell_type']);
    assert.equal(identity.stats.n_obs_fields, 1);
    assert.equal(identity.stats.has_connectivity, true);

    // The gene list the dataset opens with is layers['log1p'] named by
    // var['gene_symbols'].
    const geneList = await adapter.getGeneList();
    assert.equal(geneList.geneNames.source, 'gene_symbols');
    const log1p = await adapter.getGeneValues('var/0');
    const fromLayer = await adapter._loader.getMatrixColumn('layers/log1p', 0);
    assert.deepEqual(Array.from(log1p), Array.from(fromLayer));

    // The 2D embedding is X_pca columns 3 and 1, at its own coordinates:
    // shown fitted to the view, with the transform that maps them.
    const shown = identity.embeddings.items[identity.embeddings.defaults['2d']];
    assert.deepEqual(shown.source, { key: 'X_pca', columns: [3, 1] });
    const payload = await adapter.getEmbeddingPayload(shown.path, 2);
    const name = format === 'H5AD' ? 'data-mapping-full.h5ad' : 'data-mapping-full.zarr.zip';
    const file = new File([await readFile(new URL(`./browser/fixtures/${name}`, import.meta.url))], name);
    const own = Float32Array.from(await storedObsm(file, 'X_pca', [3, 1]));
    const fit = normalizePositions(own, 2);
    assert.deepEqual(Array.from(payload.positions), Array.from(own));
    assert.deepEqual(payload.transform, fit);

    // The graph it opens with is the one named.
    const edges = await adapter.getConnectivityEdges({});
    assert.strictEqual(edges, await adapter.getConnectivityEdges({ key: 'scvi_connectivities' }));

    // Latent outlier quantiles count categories from the named minimum.
    const seen = [];
    const original = adapter._loader.latentOutlierQuantiles.bind(adapter._loader);
    adapter._loader.latentOutlierQuantiles = (key, width, fields, minPoints, options) => {
      seen.push([key, minPoints]);
      return original(key, width, fields, minPoints, options);
    };
    await adapter.getLatentOutlierQuantiles(`outliers/${latentIndex}/0`);
    assert.deepEqual(seen, [['X_scVI', 3]]);
  });

  test(`${format}: no graph, a selected vector field, and absent keys keep the automatic choices`, async t => {
    const automatic = (await open(t, format, {})).getAdapter();
    const chosen = await open(t, format, { knn: null, vectorFieldDefault: 'velocity' });
    const adapter = chosen.getAdapter();
    assert.equal(adapter.getMappingCandidates().defaults.knn, null);
    assert.equal(chosen._metadata.stats.has_connectivity, false);
    assert.equal(await adapter.getConnectivityEdges({}), null);
    assert.equal(chosen._metadata.vector_field_default, 'velocity');
    const { knn: _knn, ...rest } = adapter.getMappingCandidates().defaults;
    const { knn: automaticKnn, ...automaticRest } = automatic.getMappingCandidates().defaults;
    assert.equal(automaticKnn, 'connectivities');
    assert.deepEqual(rest, automaticRest);
  });

  test(`${format}: opening reads only the embedding its first view draws; the others when first shown`, async t => {
    const read = [];
    const original = AnnDataReaderClient.prototype.readEmbedding;
    AnnDataReaderClient.prototype.readEmbedding = function (key, columns, ...rest) {
      read.push(`${key}[${columns.join(',')}]`);
      return original.call(this, key, columns, ...rest);
    };
    t.after(() => {
      AnnDataReaderClient.prototype.readEmbedding = original;
    });
    const source = await open(t, format, {
      embedding1d: { key: 'X_pca', columns: [2] },
      embedding2d: { key: 'X_pca', columns: [3, 1] },
      embedding3d: { key: 'X_pca', columns: [0, 1, 2] },
    });
    assert.deepEqual(read, ['X_pca[3,1]'], 'only the 2D slot the first view shows is read at open');
    const identity = source._metadata;
    const shown = identity.embeddings.items[identity.embeddings.defaults['3d']];
    await source.getAdapter().getEmbeddingPayload(shown.path, 3);
    assert.deepEqual(read, ['X_pca[3,1]', 'X_pca[0,1,2]'], 'the 3D slot is read when it is first shown');
  });

  test(`${format}: a launch default the file cannot honour is refused at open, naming what it has`, async t => {
    for (const [defaults, refusal] of [
      [{ unknown: true }, { code: 'launch-defaults-unknown' }],
      [{ knn: 'missing' }, { code: 'launch-default-knn-missing' }],
      [{ expression: 'layers/none' }, { code: 'launch-default-expression-missing' }],
      [{ latentKey: 'X_none' }, { code: 'launch-default-latent-missing' }],
      // The file opens on raw (more genes than X: `defaultExpression`): its genes' columns are raw.var's.
      [{ geneIdColumn: 'symbol' }, { code: 'launch-default-gene-id-missing' }],
      [{ expression: 'X', geneIdColumn: 'dispersions' }, { code: 'launch-default-gene-id-unusable' }],
      [{ obsKeys: ['cell_type', 'nope'] }, { code: 'launch-default-obs-keys-missing' }],
      [{ embedding2d: 'X_none' }, { code: 'launch-default-embedding-missing' }],
      [{ embedding2d: 'X_broken' }, { name: 'EmbeddingLoadError', key: 'X_broken' }],
      [{ vectorFieldDefault: 'nope' }, { code: 'launch-default-vector-field-missing' }],
    ]) {
      await assert.rejects(open(t, format, defaults), refusal, JSON.stringify(defaults));
    }
  });

  // A column renamed, an embedding dropped in scanpy after the file was prepared: the file is the person's
  // all the same, and what it says it opens with is only out of date.
  test(`${format}: a default of the file's own that no longer fits it gives way to the automatic choice, and the dataset says which`, async t => {
    const automatic = (await open(t, format, {})).getAdapter();
    const listed = automatic.getObsFields().fields.filter(field => field.obsm === null).map(field => field.key);
    const stale = {
      embedding2d: 'X_none', embedding3d: 'X_pca', knn: 'missing', expression: 'layers/none', geneIdColumn: 'none',
      latentKey: 'X_none', vectorFieldDefault: 'nope', obsKeys: ['cell_type', 'renamed since'], centroidMinPoints: 3,
    };
    fileStates(t, stale);
    const source = await open(t, format, {});
    const adapter = source.getAdapter();
    const defaults = adapter.getMappingCandidates().defaults;
    const own = automatic.getMappingCandidates().defaults;
    for (const name of ['knn', 'expression', 'geneNames', 'latent']) assert.deepEqual(defaults[name], own[name], name);
    assert.deepEqual(defaults.embeddings.defaults['2d'], own.embeddings.defaults['2d']);
    assert.equal(defaults.embeddings.defaults['3d'].key, 'X_pca', 'a default the file still holds is kept');
    assert.equal(adapter.getObsFields().outlier_min_points, 3);
    assert.deepEqual(adapter.getObsFields().fields.filter(field => field.obsm === null).map(field => field.key), listed, 'the renamed column is among those listed');
    const notes = source.describeStorage().unmetDefaults;
    const named = ['embedding2d', 'knn', 'expression', 'latentKey', 'geneIdColumn', 'obsKeys', 'vectorFieldDefault'];
    assert.deepEqual(notes.map(note => named.filter(name => note.includes(`defaults.${name}`))), [['embedding2d'], ['obsKeys'], ['knn'], ['expression'], ['latentKey'], ['geneIdColumn'], ['vectorFieldDefault']]);
    assert.ok(notes[1].includes('renamed since') && !notes[1].includes('cell_type'), 'only the column that is gone is named');
    // The caller's word stands over the file's, and is not given up.
    const asked = await open(t, format, { knn: 'scvi_connectivities', obsKeys: ['cell_type'] });
    assert.equal(asked.getAdapter().getMappingCandidates().defaults.knn, 'scvi_connectivities');
    assert.deepEqual(asked.getAdapter().getObsFields().fields.filter(field => field.obsm === null).map(field => field.key), ['cell_type']);
    await assert.rejects(open(t, format, { knn: 'missing' }), { code: 'launch-default-knn-missing' });
  });
}

test('a launch that names the file\'s columns shows a mounted column of a modality beside them, by the name the cells show it by', () => {
  const results = [
    { elements: [{ slot: 'obs', key: 'leiden', modality: null }, { slot: 'obsm', key: 'X_umap', modality: null }] },
    { elements: [{ slot: 'obs', key: 'total_counts', modality: 'rna' }, { slot: 'obsm', key: 'X_pca', modality: 'rna' }, { slot: 'var', key: 'highly_variable', modality: 'rna' }] },
  ];
  assert.deepEqual(mountedObsKeys(results), ['leiden', 'rna:total_counts']);
});
