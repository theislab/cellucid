import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  checkObsFields,
  checkGeneList,
  loadObsFieldData,
  loadVarFieldData,
} from '../assets/js/data/data-loaders.js';
import { BaseAnnDataAdapter } from '../assets/js/data/base-anndata-adapter.js';
import { isExplainedFailure } from '../assets/js/data/data-source.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { ZARR_FORMAT, valueKind } from '../assets/js/data/anndata/elements.js';
import { resolveCategoricalColumn } from '../assets/js/data/anndata/dataframe.js';
import { BOOL_DTYPE, numericDtype, stringDtype } from '../assets/js/formats/store.js';
import { storeDtype } from '../assets/js/formats/hdf5/datatype.js';
import { array, categorical, group, openStore, strings } from './helpers/anndata-store.mjs';

const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');

function contentSecurityPolicyDirectives(html) {
  const meta = html.match(
    /<meta\s+http-equiv="Content-Security-Policy"\s+content="([\s\S]*?)"\s*\/?>/i
  );
  assert.ok(meta, 'index.html must define its Content Security Policy');

  return new Map(
    meta[1]
      .split(';')
      .map(directive => directive.trim())
      .filter(Boolean)
      .map(directive => {
        const [name, ...values] = directive.split(/\s+/);
        return [name, values];
      })
  );
}

test('the page CSP lets the WebAssembly decoders compile and grants no JavaScript evaluation', () => {
  const scriptSources = contentSecurityPolicyDirectives(indexHtml).get('script-src');

  assert.ok(scriptSources, 'CSP must define script-src');
  assert.ok(
    scriptSources.includes("'wasm-unsafe-eval'"),
    "script-src must grant 'wasm-unsafe-eval': the readers compile the WebAssembly decoders (assets/wasm/codecs.wasm)"
  );
  assert.ok(
    !scriptSources.includes("'unsafe-eval'"),
    "script-src must not grant general JavaScript 'unsafe-eval'"
  );
});

test('the page CSP permits local HTTP and WebSocket development transports', () => {
  const connectSources =
    contentSecurityPolicyDirectives(indexHtml).get('connect-src');

  assert.ok(connectSources, 'CSP must define connect-src');
  assert.ok(
    connectSources.includes('http:'),
    'connect-src must permit local and IPv6 HTTP data/Worker endpoints'
  );
  assert.ok(
    connectSources.includes('ws:'),
    'connect-src must permit local and IPv6 WebSocket development traffic'
  );
});

test('store element types map to Cellucid observation kinds, whatever their byte order', () => {
  const node = dtype => ({ kind: 'array', shape: [1], dtype, read() {} });
  for (const bytes of [2, 4, 8]) {
    for (const littleEndian of [true, false]) {
      assert.equal(valueKind(node(numericDtype('float', bytes, littleEndian))), 'float', `float${bytes * 8}`);
    }
  }
  for (const bytes of [1, 2, 4, 8]) {
    for (const littleEndian of [true, false]) {
      assert.equal(valueKind(node(numericDtype('int', bytes, littleEndian))), 'int', `int${bytes * 8}`);
      assert.equal(valueKind(node(numericDtype('uint', bytes, littleEndian))), 'uint', `uint${bytes * 8}`);
    }
  }
  assert.equal(valueKind(node(stringDtype({ variable: false, encoding: 'ascii', bytes: 12 }))), 'string');
  assert.equal(valueKind(node(stringDtype({ variable: true, encoding: 'utf-8' }))), 'string');
  assert.equal(valueKind(node(BOOL_DTYPE)), 'bool');

  // HDF5 enums: FALSE = 0, TRUE = 1 is a boolean; a third state is not.
  const byte = { class: 'fixed-point', size: 1, signed: true, littleEndian: true, bitOffset: 0, precision: 8 };
  assert.equal(
    valueKind(node(storeDtype({ class: 'enum', size: 1, base: byte, names: ['FALSE', 'TRUE'], values: [0, 1] }))),
    'bool'
  );
  assert.equal(
    valueKind(node(storeDtype({ class: 'enum', size: 1, base: byte, names: ['FALSE', 'TRUE', 'UNKNOWN'], values: [0, 1, 2] }))),
    'unknown',
    'enums with a third state must not be collapsed to boolean'
  );
  assert.equal(valueKind(node({ kind: 'compound', name: 'compound', bytes: 8, littleEndian: null, fields: [] })), 'unknown');
  assert.equal(valueKind(node({ kind: 'opaque', name: 'opaque', bytes: 4, littleEndian: null })), 'unknown');
  assert.equal(valueKind(null), 'unknown');
});

test('AnnData categorical columns resolve only in the current AnnData layout', async () => {
  const { root } = await openStore(group({
    obs: group({
      label: categorical([0, 1], ['A', 'B']),
    }),
    legacy: group({
      label: array(new Int8Array([1, 0]), { dtype: '|i1', attrs: null }),
      __categories: group({ label: strings(['A', 'B'], { attrs: null }) }),
    }),
  }, null));
  const modern = resolveCategoricalColumn(root.get('obs'), 'label', ZARR_FORMAT);
  assert.equal(modern.codes.path, '/obs/label/codes');
  assert.equal(modern.categories.path, '/obs/label/categories');
  assert.equal(modern.ordered, false);

  assert.equal(
    resolveCategoricalColumn(root.get('legacy'), 'label', ZARR_FORMAT),
    null,
    'dataframe 0.1 __categories compatibility must not reinterpret legacy codes'
  );
});

/** The obs field list the AnnData adapter builds (`getObsFields`); `obsm`: the obsm column fields that follow, `[key, element, column]`. */
function currentObsFields({
  outlierQuantilesPath = 'outliers/0/1',
  continuous = ['score'],
  categorical = [{ key: 'cluster', categories: ['A', 'B'], codesDtype: 'uint8', codesMissingValue: 255 }],
  obsm = [],
} = {}) {
  return {
    n_points: 2,
    outlier_min_points: 10,
    stored_outlier_latent_key: null,
    latent_key: 'latent_space',
    fields: [
      ...continuous.map((key, fieldIndex) => ({ key, kind: 'continuous', fieldIndex, outlierQuantilesPath: null, obsm: null })),
      ...categorical.map((field, position) => ({
        kind: 'category',
        fieldIndex: continuous.length + position,
        categoryCount: field.categories?.length ?? null,
        palette: null,
        discovered: false,
        outlierQuantilesPath,
        obsm: null,
        ...field,
      })),
      ...obsm.map(([key, element, column], position) => ({
        key, kind: 'continuous', fieldIndex: continuous.length + categorical.length + position, outlierQuantilesPath: null, obsm: { key: element, column },
      })),
    ],
  };
}

/** The gene list the AnnData adapter builds (`getGeneList`). */
function currentGeneList({ names = ['Gene A'] } = {}) {
  return {
    n_points: 2,
    fields: names.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` })),
    geneNames: { source: null, filledFromIndex: 0, renamed: [], ids: null },
  };
}

test('the adapter\'s field lists check into one descriptor per field', () => {
  const obs = checkObsFields(currentObsFields());
  assert.deepEqual(obs.fields, [
    {
      key: 'score',
      kind: 'continuous',
      fieldIndex: 0,
      outlierQuantilesPath: null,
      obsm: null,
    },
    {
      key: 'cluster',
      kind: 'category',
      fieldIndex: 1,
      categories: ['A', 'B'],
      categoryCount: 2,
      codesDtype: 'uint8',
      codesMissingValue: 255,
      palette: null,
      discovered: false,
      outlierQuantilesPath: 'outliers/0/1',
      obsm: null,
    },
  ]);
  // A column of an obsm element says which: an array's by its number, a frame's by its name.
  const withObsm = checkObsFields(currentObsFields({ obsm: [['X_pca[3]', 'X_pca', 3], ['fates[Beta cells]', 'fates', 'Beta cells']] }));
  assert.deepEqual(withObsm.fields.slice(2).map(field => field.obsm), [{ key: 'X_pca', column: 3 }, { key: 'fates', column: 'Beta cells' }]);
  const genes = checkGeneList(currentGeneList());
  assert.deepEqual(genes.fields, [
    { key: 'Gene A', kind: 'continuous', path: 'var/0' },
  ]);
  assert.deepEqual(genes.geneNames.names, ['Gene A']);
});

test('field lists in any other form are refused: extra members, centroids, mis-indexed, other routes', () => {
  assert.throws(() => checkObsFields({ ...currentObsFields(), compression: null }), { code: 'record-keys', unexpectedKeys: ['compression'] });
  const centroids = currentObsFields();
  centroids.fields[1] = { ...centroids.fields[1], centroids: { X_umap: [] } };
  assert.throws(() => checkObsFields(centroids), { code: 'record-keys', unexpectedKeys: ['centroids'] });
  // An obsm column is the one its key names, and says nothing else.
  for (const [key, element, column] of [['X_pca[3]', 'X_pca', 2], ['X_pca[3]', 'X_umap', 3], ['X_pca[3]', 'X_pca', -3], ['X_pca[3]', '', 3]]) {
    assert.throws(() => checkObsFields(currentObsFields({ obsm: [[key, element, column]] })), { code: 'obs-field-obsm' }, `${element} ${column}`);
  }
  const extra = currentObsFields({ obsm: [['X_pca[3]', 'X_pca', 3]] });
  extra.fields[2] = { ...extra.fields[2], obsm: { key: 'X_pca', column: 3, width: 50 } };
  assert.throws(() => checkObsFields(extra), { code: 'record-keys', unexpectedKeys: ['width'] });
  const unsaid = currentObsFields();
  delete unsaid.fields[0].obsm;
  assert.throws(() => checkObsFields(unsaid), { code: 'record-keys', missingKeys: ['obsm'] });
  const misIndexed = currentObsFields();
  misIndexed.fields[0] = { ...misIndexed.fields[0], fieldIndex: 2 };
  assert.throws(() => checkObsFields(misIndexed), { code: 'field-indices' });
  assert.throws(
    () => checkObsFields(currentObsFields({ outlierQuantilesPath: 'outliers/0/0' })),
    { code: 'obs-field-outlier-path' }
  );
  assert.throws(() => checkGeneList({ ...currentGeneList(), quantization: null }), { code: 'record-keys', unexpectedKeys: ['quantization'] });
  const misplaced = currentGeneList({ names: ['Gene A', 'Gene B'] });
  misplaced.fields[1] = { ...misplaced.fields[1], path: 'var/X/index/1' };
  assert.throws(() => checkGeneList(misplaced), { code: 'gene-descriptor-route' });
  assert.throws(
    () => checkGeneList({ ...currentGeneList(), geneNames: { source: null, filledFromIndex: 1, renamed: [], ids: null } }),
    { code: 'gene-list-filled-from-index' }
  );
  assert.throws(
    () => checkObsFields(currentObsFields({
      categorical: [{ key: 'cluster', categories: ['A', 'B'], codesDtype: 'uint64', codesMissingValue: 0xffff_ffff }],
    })),
    { code: 'categorical-codes-dtype' }
  );
});

test('field loaders read only an AnnData dataset', async () => {
  const [, cluster] = checkObsFields(currentObsFields()).fields;
  await assert.rejects(
    loadObsFieldData('https://example.test/obs', cluster),
    { code: 'loader-anndata-url' }
  );
  const [gene] = checkGeneList(currentGeneList()).fields;
  await assert.rejects(
    loadVarFieldData('https://example.test/var', gene),
    { code: 'loader-anndata-url' }
  );
});

test('categorical field loading rejects codes outside labels or the exact sentinel', async t => {
  const manager = getDataSourceManager();
  const originalActiveSource = manager.activeSource;
  const originalActiveDatasetId = manager.activeDatasetId;
  manager.activeSource = {
    datasetId: 'bad-codes',
    getType: () => 'anndata',
    getAdapter: () => ({
      async getObsFieldData() {
        return {
          kind: 'category',
          data: Uint8Array.of(0, 2, 255).buffer,
          dtype: 'uint8',
          missingValue: 255,
          categories: ['A', 'B'],
        };
      },
    }),
  };
  manager.activeDatasetId = 'bad-codes';
  t.after(() => {
    manager.activeSource = originalActiveSource;
    manager.activeDatasetId = originalActiveDatasetId;
  });
  const [field] = checkObsFields(currentObsFields({
    continuous: [],
    outlierQuantilesPath: null,
  })).fields;
  await assert.rejects(
    loadObsFieldData('anndata://bad-codes/obs', field),
    { code: 'category-code-outside' }
  );
});

test('direct AnnData field lists use the exact explicit-absence outlier state', async () => {
  const adapter = Object.create(BaseAnnDataAdapter.prototype);
  adapter._loader = {
    nObs: 2,
    readVarNames: async () => ({ index: ['Gene A'], values: ['Gene A'] }),
  };
  // Opened with no launch defaults.
  adapter._defaults = Object.freeze({});
  adapter._closed = false;
  adapter._lifecycleGeneration = 0;
  adapter._geneNamesByRoute = new Map();
  // The file opens on X named by its var index.
  adapter._candidates = {
    defaults: { expression: 'X', geneNames: 'index' },
    X: { n_vars: 1 },
    raw: null,
    layers: [],
    var: { n_vars: 1, columns: [] },
  };
  adapter._obsFieldsMetadata = [
    { key: 'score', kind: 'continuous', obsm: null },
    { key: 'cluster', kind: 'category', categories: ['A', 'B'], palette: null, obsm: null },
  ];

  const rawObs = adapter.getObsFields();
  assert.deepEqual(rawObs, {
    n_points: 2,
    outlier_min_points: 10,
    stored_outlier_latent_key: null,
    latent_key: null,
    fields: [
      { key: 'score', kind: 'continuous', fieldIndex: 0, outlierQuantilesPath: null, obsm: null },
      {
        key: 'cluster',
        kind: 'category',
        fieldIndex: 1,
        categories: ['A', 'B'],
        categoryCount: 2,
        codesDtype: 'uint8',
        codesMissingValue: 255,
        palette: null,
        discovered: false,
        outlierQuantilesPath: null,
        obsm: null,
      },
    ],
  });

  const checkedObs = checkObsFields(rawObs);
  const categorical = checkedObs.fields[1];
  assert.equal(categorical.outlierQuantilesPath, null);
  assert.equal(
    Object.hasOwn(categorical, 'outlierMinValue'),
    false
  );

  assert.equal(Object.hasOwn(categorical, 'centroidsByEmbedding'), false, 'centroids are computed in the browser');

  const rawVar = await adapter.getGeneList();
  assert.equal(Object.hasOwn(rawVar, 'var_gene_id_column'), false);
  assert.deepEqual(rawVar.geneNames, { source: null, filledFromIndex: 0, renamed: [], ids: null });
  const checkedVar = checkGeneList(rawVar);
  assert.deepEqual(
    checkedVar.fields,
    [{
      key: 'Gene A',
      kind: 'continuous',
      path: 'var/0',
    }]
  );
  assert.deepEqual(checkedVar.geneNames.names, ['Gene A']);
});

test('direct AnnData categorical fields do not invent outlier statistics', async t => {
  const manager = getDataSourceManager();
  const originalActiveSource = manager.activeSource;
  const originalActiveDatasetId = manager.activeDatasetId;
  manager.activeSource = {
    datasetId: 'strict-current',
    getType: () => 'anndata',
    getAdapter: () => ({
      async getObsFieldData() {
        return {
          kind: 'category',
          data: Uint8Array.from([0, 1]).buffer,
          dtype: 'uint8',
          missingValue: 255,
          categories: ['A', 'B'],
        };
      },
    }),
  };
  manager.activeDatasetId = 'strict-current';
  t.after(() => {
    manager.activeSource = originalActiveSource;
    manager.activeDatasetId = originalActiveDatasetId;
  });

  const result = await loadObsFieldData(
    'anndata://strict-current/obs',
    checkObsFields(currentObsFields({
      continuous: [],
      outlierQuantilesPath: null,
      categorical: [{ key: 'label', categories: ['A', 'B'], codesDtype: 'uint8', codesMissingValue: 255 }],
    })).fields[0]
  );
  assert.deepEqual(Array.from(result.codes), [0, 1]);
  assert.equal(
    Object.hasOwn(result, 'outlierQuantiles'),
    false
  );
});

test('field names follow the display-text rule every DataState inventory read applies', async () => {
  const { validateFieldKey } = await import('../assets/js/data/field-key.js');
  for (const [name, rule] of [
    ['cell\u200btype', 'field-name-zero-width-character'],
    ['cell\ttype', 'field-name-control-character'],
  ]) {
    const refused = error => error.code === 'field-name-undisplayable' && error.details.cause?.code === rule &&
      isExplainedFailure(error) && error.message.includes(JSON.stringify(name));
    assert.throws(() => validateFieldKey(name), { code: rule });
    assert.throws(
      () => checkObsFields(currentObsFields({ continuous: [name] })),
      refused
    );
    assert.throws(
      () => checkGeneList(currentGeneList({ names: [name] })),
      refused
    );
  }
  // Drawable names stay accepted, however long, and with white space at an end as a table typed by hand has them.
  const long = 'g'.repeat(400);
  for (const name of ['chr1:100-200', long, 'cell_type ', ' cell_type']) {
    assert.equal(
      checkObsFields(currentObsFields({ continuous: [name] }))
        .fields[0].key,
      name
    );
    assert.equal(
      checkGeneList(currentGeneList({ names: [name] })).fields[0].key,
      name
    );
  }
});

test('category labels the writers publish are valid at any length', async () => {
  const { StateValidator } = await import('../assets/js/app/utils/state-validator.js');
  assert.equal(StateValidator.validateCategoryLabel('L'.repeat(300)), true);
});


test('a categorical coded by the categories its open cells hold carries how many its file stores', async t => {
  const manager = getDataSourceManager();
  const originalActiveSource = manager.activeSource;
  const originalActiveDatasetId = manager.activeDatasetId;
  let storedCategoryCount = 1_203_456;
  manager.activeSource = {
    datasetId: 'present-current',
    getType: () => 'anndata',
    getAdapter: () => ({
      async getObsFieldData() {
        return {
          kind: 'category',
          data: Uint8Array.from([0, 1]).buffer,
          dtype: 'uint8',
          missingValue: 255,
          categories: ['BC7', 'BC9'],
          palette: [[1, 0, 0], [0, 1, 0]],
          storedCategoryCount,
        };
      },
    }),
  };
  manager.activeDatasetId = 'present-current';
  t.after(() => {
    manager.activeSource = originalActiveSource;
    manager.activeDatasetId = originalActiveDatasetId;
  });
  const field = checkObsFields(currentObsFields({
    continuous: [],
    outlierQuantilesPath: null,
    categorical: [{ key: 'barcode', categories: null, codesDtype: null, codesMissingValue: null }],
  })).fields[0];
  const result = await loadObsFieldData('anndata://present-current/obs', field);
  assert.deepEqual([result.categories, result.storedCategoryCount], [['BC7', 'BC9'], 1_203_456]);
  storedCategoryCount = 1;
  await assert.rejects(loadObsFieldData('anndata://present-current/obs', field), { code: 'payload-categorical-stored-count' });
});
