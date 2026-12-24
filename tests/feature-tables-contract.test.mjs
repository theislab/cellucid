/**
 * An AnnData's table of surface proteins (or hashtags) is a modality of it
 * (`data/anndata/views/feature-tables.js`), end to end below the page: each
 * place such a table is kept in (an `obsm` data frame, an `obsm` array whose
 * columns `uns` names, a matrix in `uns` with its features' frame) opens
 * with the genes as `rna` and the table as `prot`, read by the same routes a
 * MuData's modality is, on every cell and on a subsample's; what is no such
 * table (an embedding, scores, an array nothing names, a model's estimate)
 * leaves the file one feature space.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { presentStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { BaseAnnDataAdapter } from '../assets/js/data/base-anndata-adapter.js';
import { expressionAxisRoute } from '../assets/js/data/data-mapping-candidates.js';
import { GENES_MODALITY, modalityRole, tableRole } from '../assets/js/data/modality-roles.js';
import { withObsmPayloads } from './helpers/anndata-mapping-mocks.mjs';
import { annData, array, categorical, dataFrame, dense, mapping, nullable, openStore, sparse, stringFrame, strings } from './helpers/anndata-store.mjs';

const N = 9;
const NAMES = Array.from({ length: N }, (_, i) => `cell-${i}`);
const PROTEINS = ['CD3', 'CD4', 'CD8a', 'IgG1_control'];
/** The count of protein `j` in cell `p`: whole numbers, some zero. */
const count = (p, j) => ((p * 7 + j * 3) % 5) * (j + 1);
const gene = (p, j) => (p + j) % 3;

/** A matrix of the cells × `width` as a sparse one, its zeros left out. */
function sparseOf(at, width, format = 'csr') {
  const [lines, across] = format === 'csr' ? [N, width] : [width, N];
  const indptr = new Int32Array(lines + 1);
  const indices = [];
  const data = [];
  for (let line = 0; line < lines; line++) {
    for (let k = 0; k < across; k++) {
      const value = format === 'csr' ? at(line, k) : at(k, line);
      if (value === 0) continue;
      indices.push(k);
      data.push(value);
    }
    indptr[line + 1] = indices.length;
  }
  return sparse({ format, shape: [N, width], indptr, indices: Int32Array.from(indices), data: Float32Array.from(data) });
}
const denseOf = (at, width, Type = Float32Array) => dense(Type.from({ length: N * width }, (_, i) => at(Math.floor(i / width), i % width)), [N, width]);

/** Text in pandas' own string type, as pandas 3 writes an index. */
const nullableText = values => nullable('nullable-string-array', values, new Uint8Array(values.length));

/** An AnnData of three genes, a UMAP and what `obsm` and `uns` add; `cells`: its obs index, plain text by default. */
const fileWith = ({ obsm = {}, uns = {}, cells = strings(NAMES) } = {}) => annData({
  X: denseOf(gene, 3),
  obs: dataFrame({ _index: cells, leiden: categorical(Int8Array.from({ length: N }, (_, p) => p % 2), ['a', 'b']) }),
  var: stringFrame(['CD3E', 'CD4', 'MS4A1']),
  obsm: mapping({ X_umap: denseOf((p, j) => p + j / 2, 2), ...obsm }),
  uns: mapping({ log1p: mapping({}), ...uns }),
});

/** Each way a file keeps the four proteins; `beside`: more of its `uns`. */
const KEPT = {
  'an obsm data frame, its columns the proteins': beside => fileWith({ uns: beside, obsm: {
    protein_expression: dataFrame({ _index: strings(NAMES), ...Object.fromEntries(PROTEINS.map((name, j) => [name, array(Int32Array.from({ length: N }, (_, p) => count(p, j)))])) }),
  } }),
  'an obsm array totalVI names in uns': beside => fileWith({ obsm: { protein_expression: denseOf(count, 4, Int32Array) }, uns: { protein_names: strings(PROTEINS), ...beside } }),
  'a sparse obsm array with its columns\' names beside it': beside => fileWith({ obsm: { ADT: sparseOf(count, 4) }, uns: { ADT_columns: strings(PROTEINS), ...beside } }),
  'the raw counts of uns, its other matrix a layer': beside => fileWith({ uns: {
    ...beside,
    antibody_features: stringFrame(PROTEINS, { target: strings(['CD3E', 'CD4', 'CD8A', '']) }),
    'antibody_raw.X': sparseOf(count, 4),
    antibody_X: sparseOf((p, j) => count(p, j) / 4, 4, 'csc'),
  } }),
  'an obsm data frame of a file whose names are nullable text': beside => fileWith({ uns: beside, cells: nullableText(NAMES), obsm: {
    protein_expression: dataFrame({ _index: nullableText(NAMES), ...Object.fromEntries(PROTEINS.map((name, j) => [name, array(Int32Array.from({ length: N }, (_, p) => count(p, j)))])) }),
  } }),
  'the raw counts of uns, their features\' names nullable text': beside => fileWith({ cells: nullableText(NAMES), uns: {
    ...beside, antibody_features: dataFrame({ _index: nullableText(PROTEINS), target: nullableText(['CD3E', 'CD4', 'CD8A', '']) }), 'antibody_raw.X': sparseOf(count, 4),
  } }),
};

async function openTree(tree, options = {}) {
  const { root } = await openStore(tree);
  const presented = await presentStore(root, { container: 'zarr', layout: 'folder', name: 'fixture.zarr' });
  const reader = new AnnDataReader();
  await reader.open(presented.root, { format: ZARR_FORMAT, name: 'fixture.zarr', ...options });
  const adapter = new BaseAnnDataAdapter(withObsmPayloads(reader));
  await adapter.initialize();
  return { root: presented.root, reader, adapter };
}

/** The mapping catalog with what each matrix holds. */
async function listed(adapter) {
  await adapter.completeMappingCandidates();
  return adapter.getMappingCandidates();
}
const valuesOf = values => Array.from(ArrayBuffer.isView(values) ? values : new Float32Array(values.data ?? values));

for (const [how, tree] of Object.entries(KEPT)) {
  test(`proteins kept as ${how} are the modality prot`, async () => {
    const { reader, adapter, root } = await openTree(tree());
    const candidates = await listed(adapter);
    assert.deepEqual(candidates.modalities.map(({ name, n_cells: cells, var: { n_vars: width } }) => [name, cells, width]), [[GENES_MODALITY, N, 3], ['prot', N, 4]]);
    assert.equal(candidates.defaults.modality, GENES_MODALITY);
    assert.equal(candidates.modalities[1].X.counts, true, 'its values are known to be counts');
    // The genes and every per-cell element are where they were.
    assert.deepEqual((await adapter.getGeneList('var')).fields.map(field => field.key), ['CD3E', 'CD4', 'MS4A1']);
    assert.deepEqual(root.get('obsm').keys(), ['X_umap']);
    // The proteins are read by their names, value by value.
    const route = `var/${expressionAxisRoute(candidates, 'X', 'prot')}/index`;
    const list = await adapter.getGeneList(route);
    assert.deepEqual(list.fields.map(field => field.key), PROTEINS);
    for (let j = 0; j < 4; j++) {
      assert.deepEqual(valuesOf(await adapter.getGeneValues(`${route}/${j}`)), NAMES.map((_, p) => count(p, j)), PROTEINS[j]);
    }
    await reader.close?.();
  });
}

test('the values a file made of the counts are a layer of the modality, and what moved is in no other place', async () => {
  const { root, adapter } = await openTree(KEPT['the raw counts of uns, its other matrix a layer']());
  const prot = (await listed(adapter)).modalities[1];
  assert.deepEqual(prot.layers.map(layer => layer.key), ['antibody_X']);
  assert.deepEqual(prot.var.columns.map(column => column.key), ['target']);
  assert.deepEqual(root.get('uns').keys(), ['log1p']);
});

test('a table\'s matrices are known whole once the store is presented, as every expression matrix is, so an opening can price them', async () => {
  for (const [how, tree] of Object.entries(KEPT)) {
    const { root } = await openStore(tree());
    const presented = await presentStore(root, { container: 'zarr', layout: 'folder', name: 'fixture.zarr' });
    const prot = presented.root.get('mod').get('prot');
    const layers = prot.has('layers') ? prot.get('layers').keys().map(key => prot.get('layers').get(key)) : [];
    for (const matrix of [prot.get('X'), ...layers]) assert.equal(matrix.kind === 'array' || matrix.get('indices').shape.length === 1, true, how);
  }
});

test('hashtags beside the proteins are a modality of their own', async () => {
  const { reader } = await openTree(fileWith({
    obsm: { hashtags: denseOf(count, 2), protein_expression: denseOf(count, 4) },
    uns: { protein_names: strings(PROTEINS), hashtags_columns: strings(['HTO_A', 'HTO_B']) },
  }));
  assert.deepEqual((await reader.probeMapping()).modalities.map(({ name, nVars }) => [name, nVars]), [[GENES_MODALITY, 3], ['prot', 4], ['hto', 2]]);
});

test('what the packages wrote of the proteins beside their table is the modality\'s own var, varm and layers', async () => {
  const written = names => ({
    'prot_var': stringFrame(names, { dsb_mean: array(Float64Array.from({ length: 4 }, (_, j) => j / 2)) }),
    'prot_varm': mapping({ PCs: dense(Float32Array.from({ length: 8 }, (_, i) => i), [4, 2]) }),
    'prot_layers': mapping({ dsb: denseOf((cell, protein) => cell - protein / 2, 4), other: dense(new Float32Array(6), [3, 2]) }),
  });
  for (const [how, tree] of Object.entries(KEPT)) {
    const { root, adapter } = await openTree(tree(written(PROTEINS)));
    const prot = (await listed(adapter)).modalities[1];
    assert.deepEqual(prot.var.columns.map(column => column.key), how.startsWith('the raw') ? ['target', 'dsb_mean'] : ['dsb_mean'], how);
    assert.deepEqual(root.get('mod').get('prot').get('varm').get('PCs').shape, [4, 2]);
    assert.deepEqual(prot.layers.filter(({ key }) => key !== 'antibody_X').map(({ key, counts }) => [key, counts]), [['dsb', false]], 'a matrix of other cells or proteins is none');
    assert.equal(['prot_var', 'prot_varm', 'prot_layers'].some(key => root.get('uns').has(key)), false, 'and in no other place');
  }
  // Written of other proteins (the table was changed since): the dataset's own record, of no modality.
  const { root, adapter } = await openTree(KEPT['an obsm array totalVI names in uns'](written(['CD3', 'CD4', 'CD8a', 'CD19'])));
  assert.deepEqual((await listed(adapter)).modalities[1].var.columns, []);
  assert.equal(root.get('uns').has('prot_var'), true);
});

test('a table that is no measured feature space leaves the file one', async () => {
  const cases = {
    'an array nothing names': { obsm: { protein_expression: denseOf(count, 4) } },
    'a model\'s estimate': { obsm: { denoised_proteins: denseOf(count, 4) }, uns: { totalVI_proteins: strings(PROTEINS) } },
    'components of the proteins': { obsm: { protein_pca: denseOf(count, 4) }, uns: { protein_pca_columns: strings(PROTEINS) } },
    'scores by name': { obsm: { fates: dataFrame({ _index: strings(NAMES), Alpha: array(new Float32Array(N)) }) } },
    'a frame with a column of text': { obsm: { protein_info: dataFrame({ _index: strings(NAMES), batch: strings(NAMES) }) } },
    'a names list of another length': { obsm: { protein_expression: denseOf(count, 4) }, uns: { protein_names: strings(PROTEINS.slice(1)) } },
  };
  for (const [what, parts] of Object.entries(cases)) {
    const { reader } = await openTree(fileWith(parts));
    assert.equal((await reader.probeMapping()).modalities, null, what);
  }
});

test('what a modality measures is told by the words of its name', () => {
  const { roles, tables } = JSON.parse(readFileSync(new URL('./fixtures/modality-roles.json', import.meta.url), 'utf8'));
  for (const { name, role } of roles) assert.equal(modalityRole(name), role, name);
  for (const { key, role } of tables) assert.equal(tableRole(key), role, key);
});
