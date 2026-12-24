/**
 * GEO's MatrixMarket samples and gzipped R files:
 *
 * - which matrix goes with which lists, by name (`data/matrix-market-files.js`):
 *   a sample prefix, a shorter shared one, mixed `features`/`genes` naming,
 *   and every case that cannot be paired, each with what to do;
 * - the GEO provider grouping a series' listings (its folder and its
 *   `filelist.txt`) into samples with no request beyond the two listings,
 *   reading `_RAW.tar` members from their samples' folders, each probed
 *   when it opens for its size and the validators that version it (the
 *   listings name no file's content), and refusing an incomplete sample by
 *   the file it lacks;
 * - a sample's files, prefixed and read from a host, opening exactly as the
 *   same files in a folder on this computer;
 * - `.rds.gz` (saveRDS's gzip stream gzipped again, or a plain one gzipped
 *   once) told apart by content, whatever the name says, streamed through
 *   gunzip into the parser in pieces.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';

import { cellTablesByMatrix, datasetsOf, matrixMarketFileSets, prefixesOf } from '../assets/js/data/matrix-market-files.js';
import geo, { geoDatasets, geoSupplementaryUrl, parseGeoFileList } from '../assets/js/data/sources/providers/geo.js';
import { getProviderRegistry } from '../assets/js/data/sources/registry.js';
import { sampleLayout } from '../assets/js/data/anndata/folder-samples.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { matrixMarketSetIdentity } from '../assets/js/data/anndata/transcode/matrix-market.js';
import { readerSourceOfLink } from '../assets/js/data/link-source.js';
import { readRFile } from '../assets/js/formats/rds/index.js';
import { decompressed, readInOrder } from '../assets/js/formats/rds/stream.js';
import { ReadActivity } from '../assets/js/formats/io/activity.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';

const CACHE_BYTES = 64 * 1024 * 1024;
const archive = await openZipArchive(createByteReader(bytesByteSource(
  new Uint8Array(readFileSync(new URL('./fixtures/rds/corpus.zip', import.meta.url))),
  { name: 'corpus.zip' }
)));
const corpus = async path => (await archive.entry(path).read()).slice();

test('a matrix takes the lists of its own sample prefix, whatever the producer named them', () => {
  const { sets, problems } = matrixMarketFileSets([
    'GSM1_RNA_3P-barcodes.tsv.gz', 'GSM1_RNA_3P-features.tsv.gz', 'GSM1_RNA_3P-matrix.mtx.gz',
    // Mixed naming across samples: Cell Ranger 2's genes beside Cell Ranger 3's features.
    'GSM2_genes.tsv.gz', 'GSM2_matrix.mtx.gz', 'GSM2_barcodes.tsv.gz',
    'GSM4_matrix.mtx', 'GSM4_genes.tsv', 'GSM4_barcodes.tsv',
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(sets.map(set => [set.matrix, set.features, set.cells, set.prefix]), [
    ['GSM1_RNA_3P-matrix.mtx.gz', 'GSM1_RNA_3P-features.tsv.gz', 'GSM1_RNA_3P-barcodes.tsv.gz', 'GSM1_RNA_3P-'],
    ['GSM2_matrix.mtx.gz', 'GSM2_genes.tsv.gz', 'GSM2_barcodes.tsv.gz', 'GSM2_'],
    ['GSM4_matrix.mtx', 'GSM4_genes.tsv', 'GSM4_barcodes.tsv', 'GSM4_'],
  ]);
  assert.deepEqual(prefixesOf('gsm1_rna_3p-'), ['gsm1_rna_3p-', 'gsm1_rna_', 'gsm1_', '']);
  // Cell Ranger's own folders: no prefix at all.
  const plain = matrixMarketFileSets(['outs/filtered_feature_bc_matrix/matrix.mtx.gz', 'outs/filtered_feature_bc_matrix/features.tsv.gz', 'outs/filtered_feature_bc_matrix/barcodes.tsv.gz']);
  assert.equal(plain.sets[0].features, 'outs/filtered_feature_bc_matrix/features.tsv.gz');
});

test('lists under the names R users, Python users and the Single Cell Expression Atlas give them are found', () => {
  const lists = paths => {
    const { sets, problems } = matrixMarketFileSets(paths);
    assert.deepEqual(problems, []);
    return sets.map(set => [set.matrix, set.features, set.cells]);
  };
  // The atlas continues the matrix's own name.
  assert.deepEqual(lists(['E-GEOD-1.aggregated_filtered_counts.mtx.gz', 'E-GEOD-1.aggregated_filtered_counts.mtx_rows.gz', 'E-GEOD-1.aggregated_filtered_counts.mtx_cols.gz']),
    [['E-GEOD-1.aggregated_filtered_counts.mtx.gz', 'E-GEOD-1.aggregated_filtered_counts.mtx_rows.gz', 'E-GEOD-1.aggregated_filtered_counts.mtx_cols.gz']]);
  assert.deepEqual(lists(['CRC_counts.mtx', 'CRC_genes.csv', 'CRC_barcodes.csv', 'CRC_meta_data.csv']), [['CRC_counts.mtx', 'CRC_genes.csv', 'CRC_barcodes.csv']]);
  // The word first, then what the sample's files share.
  assert.deepEqual(lists(['counts_day3.mtx', 'genes_day3.tsv', 'cells_day3.tsv', 'counts_day7.mtx', 'genes_day7.tsv', 'cells_day7.tsv']),
    [['counts_day3.mtx', 'genes_day3.tsv', 'cells_day3.tsv'], ['counts_day7.mtx', 'genes_day7.tsv', 'cells_day7.tsv']]);
  // The word inside the name (GEO GSE337748): the sample's name is what stands before it.
  const ended = ['GSM1_matrix_S4.mtx.gz', 'GSM1_features_S4.tsv.gz', 'GSM1_barcodes_S4.tsv.gz', 'GSM2_matrix_S5.mtx.gz', 'GSM2_features_S5.tsv.gz', 'GSM2_barcodes_S5.tsv.gz'];
  assert.deepEqual(lists(ended), [ended.slice(0, 3), ended.slice(3)]);
  assert.deepEqual(matrixMarketFileSets(ended).sets.map(set => set.prefix), ['GSM1_', 'GSM2_']);
  assert.deepEqual(sampleLayout(['GSM1_matrix_S4.mtx.gz', 'GSM2_matrix_S5.mtx.gz']).names, ['GSM1_S4', 'GSM2_S5'], 'the word for a matrix is none of a name');
  // Another sample's lists are not taken.
  assert.deepEqual(matrixMarketFileSets(['GSM1_matrix_S4.mtx.gz', 'GSM1_features_S5.tsv.gz', 'GSM1_barcodes_S5.tsv.gz']).sets, []);
  // Two matrices of the same cells and genes are a set each.
  assert.deepEqual(lists(['pb1.emat.mtx', 'pb1.nmat.mtx', 'pb1.var_names.txt', 'pb1.obs_names.txt', 'pb1.obs.csv']),
    [['pb1.emat.mtx', 'pb1.var_names.txt', 'pb1.obs_names.txt'], ['pb1.nmat.mtx', 'pb1.var_names.txt', 'pb1.obs_names.txt']]);
});

test('lists R writes are read as they are meant: row numbers and quotes are no names, a table of cells keeps its columns, a table that names no cell is said', async () => {
  const text = '%%MatrixMarket matrix coordinate integer general\n3 4 4\n1 1 5\n2 2 1\n3 3 2\n1 4 7\n';
  const open = async files => {
    const opened = await openDatasetStore({ source: { files: new Map(Object.entries({ 's_counts.mtx': text, ...files }).map(([name, body]) => [name, new File([body], name)])), rootName: 's' } },
      { decodedChunkCacheBytes: CACHE_BYTES, transcoding: { memory: true } });
    const read = async path => [...await path.split('/').reduce((group, key) => group.get(key), opened.root).read()].sort();
    return { genes: await read('var/_index'), cells: await read('obs/_index'), obs: [...await opened.root.get('obs').keys()], notes: opened.conversion.notes };
  };
  const named = { genes: ['ACE', 'HLA-A,B', 'MS4A1'], cells: ['c1', 'c2', 'c3', 'c4'] };
  // write.csv(rownames(x)): a header, and the rows counted in a column without a name.
  const csv = values => `"","x"\n${values.map((value, i) => `"${i + 1}","${value}"\n`).join('')}`;
  const { obs: _, notes, ...lists } = await open({ 's_genes.csv': csv(named.genes), 's_barcodes.csv': csv(named.cells), 's_meta.csv': 'cluster,batch\n1,a\n2,b\n1,a\n2,b\n' });
  assert.deepEqual(lists, named);
  assert.deepEqual(notes, ['s_meta.csv was not read: none of its rows names a cell of the matrix.']);
  // write.table(rownames(x), row.names = FALSE, col.names = FALSE): quoted, a name a line.
  const quoted = values => values.map(value => `"${value}"\n`).join('');
  const table = await open({ 's_gene_names.txt': quoted(named.genes), 's_cells.tsv': `cell_id\tcluster\n${named.cells.map(cell => `${cell}\tB\n`).join('')}` });
  assert.deepEqual({ genes: table.genes, cells: table.cells }, named);
  assert.ok(table.obs.includes('cluster'), table.obs.join());
});

test('kb-python\'s genes are named by the list of names beside their ids, one without a name by its id', async () => {
  const open = async names => {
    const files = {
      'cells_x_genes.mtx': '%%MatrixMarket matrix coordinate integer general\n2 4 2\n1 1 5\n2 4 1\n',
      'cells_x_genes.genes.txt': 'E1\nE2\nE3\nE4\n', 'cells_x_genes.barcodes.txt': 'AAACCCAA\nAAACCCAC\n',
      ...(names === null ? {} : { 'cells_x_genes.genes.names.txt': names }),
    };
    const opened = await openDatasetStore({ source: { files: new Map(Object.entries(files).map(([name, body]) => [name, new File([body], name)])), rootName: 'counts_unfiltered' } },
      { decodedChunkCacheBytes: CACHE_BYTES, transcoding: { memory: true } });
    const genes = opened.root.get('var');
    const ids = genes.get('gene_ids');
    const [categories, codes] = [[...await ids.get('categories').read()], [...await ids.get('codes').read()]];
    return { names: [...await genes.get('_index').read()], ids: codes.map(code => categories[code]), notes: opened.conversion.notes };
  };
  const ids = ['E1', 'E2', 'E3', 'E4'];
  assert.deepEqual(await open('ACE\n\nMS4A1\n\n'), { names: ['ACE', 'E2', 'MS4A1', 'E4'], ids, notes: [] });
  assert.deepEqual(await open(null), { names: ids, ids, notes: [] });
  assert.deepEqual(await open('ACE\nCD3D\nMS4A1\nCD8A\nCD4\n'),
    { names: ids, ids, notes: ['cells_x_genes.genes.names.txt was not read: it holds 5 names, and cells_x_genes.genes.txt 4 genes.'] });
});

test('a square matrix whose files do not say which are the cells is asked about at every opening, and each answer has a store of its own', async () => {
  // Lists larger than the matrix: it is read with them.
  const genes = [1, 2, 3].map(i => `gene-number-${i}`);
  const files = {
    'matrix.mtx': '%%MatrixMarket matrix coordinate integer general\n3 3 2\n1 2 5\n3 1 7\n',
    'features.tsv': `${genes.join('\n')}\n`, 'barcodes.tsv': 'cell-number-1\ncell-number-2\ncell-number-3\n',
  };
  const { environment } = opfsOnDisk();
  const source = { files: new Map(Object.entries(files).map(([name, body]) => [name, new File([body], name, { lastModified: 1 })])), rootName: 'square' };
  const open = async (answer, given = source) => {
    const questions = [];
    const opened = await openDatasetStore({ source: given }, {
      decodedChunkCacheBytes: CACHE_BYTES,
      transcoding: { environment, choose: async ({ question }) => { questions.push(question); return answer; } },
    });
    const [X, cells] = [opened.root.get('X'), [...await opened.root.get('obs').get('_index').read()]];
    const [pointers, rows, values] = await Promise.all(['indptr', 'indices', 'data'].map(async key => Array.from(await X.get(key).read())));
    // Every stored value by its gene and cell (the store is by gene).
    const held = genes.flatMap((gene, g) => rows.slice(pointers[g], pointers[g + 1]).map((row, i) => `${gene} ${cells[row]} ${values[pointers[g] + i]}`));
    return { held, asked: questions.length, reused: opened.conversion.reused, readAs: opened.conversion.readAs };
  };
  const way = (rows, columns) => `matrix.mtx: its rows as ${rows}, its columns as ${columns} (it has as many of both: open it again to say otherwise)`;
  const wrong = { held: ['gene-number-1 cell-number-3 7', 'gene-number-2 cell-number-1 5'], asked: 1, readAs: way('cells', 'genes') };
  const right = { held: ['gene-number-1 cell-number-2 5', 'gene-number-3 cell-number-1 7'], asked: 1, readAs: way('genes', 'cells') };
  assert.deepEqual(await open(1), { ...wrong, reused: false });
  assert.deepEqual(await open(0), { ...right, reused: false });
  assert.deepEqual(await open(0), { ...right, reused: true });
  assert.deepEqual(await open(1), { ...wrong, reused: true });
  // Barcodes say it: nothing is asked, and nothing is said.
  const told = new Map([...source.files, ['barcodes.tsv', new File(['AAACCCAA\nAAACCCAC\nAAACCCAG\n'], 'barcodes.tsv', { lastModified: 1 })]]);
  const { asked, readAs } = await open(1, { ...source, files: told });
  assert.deepEqual([asked, readAs], [0, undefined]);
});

test('a shorter shared prefix serves several matrices, but never one that is another matrix\'s', () => {
  // CITE-seq: one barcode list for the RNA and the antibody matrices.
  const citeseq = matrixMarketFileSets([
    'GSE1_RNA_matrix.mtx.gz', 'GSE1_ADT_matrix.mtx.gz', 'GSE1_barcodes.tsv.gz', 'GSE1_RNA_features.tsv.gz', 'GSE1_ADT_features.tsv.gz',
  ]);
  assert.deepEqual(citeseq.problems, []);
  assert.deepEqual(citeseq.sets.map(set => [set.matrix, set.cells, set.shared.cells]), [
    ['GSE1_ADT_matrix.mtx.gz', 'GSE1_barcodes.tsv.gz', ['GSE1_RNA_matrix.mtx.gz']],
    ['GSE1_RNA_matrix.mtx.gz', 'GSE1_barcodes.tsv.gz', ['GSE1_ADT_matrix.mtx.gz']],
  ]);
  // `matrix.mtx.gz` owns the unprefixed lists: GSM9's matrix may not take them.
  const owned = matrixMarketFileSets(['x/GSM9_matrix.mtx.gz', 'x/matrix.mtx.gz', 'x/barcodes.tsv.gz', 'x/features.tsv.gz']);
  assert.deepEqual(owned.sets.map(set => set.matrix), ['x/matrix.mtx.gz']);
  assert.deepEqual(owned.problems.map(item => [item.matrix, item.missing.length]), [['x/GSM9_matrix.mtx.gz', 2]]);
  assert.match(owned.problems[0].message, /GSM9_matrix\.mtx\.gz has no GSM9_features\.tsv\.gz \(or GSM9_genes\.tsv\.gz\) and no GSM9_barcodes\.tsv\.gz beside it.*under other names, rename them to these; else download them/);
});

test('matrices of the same two lists are one dataset: what it opens on, and what its layers are called', () => {
  const datasets = paths => {
    const { sets, problems } = matrixMarketFileSets(paths);
    return datasetsOf(sets, problems).map(({ matrices }) => matrices.map(({ name, matrix }) => `${name}: ${matrix}`));
  };
  // The Single Cell Portal: normalized values beside the counts they were made from.
  assert.deepEqual(datasets(['a.scp.matrix.mtx', 'a.scp.raw.mtx', 'a.scp.barcodes.tsv', 'a.scp.features.tsv']), [['matrix: a.scp.matrix.mtx', 'raw: a.scp.raw.mtx']]);
  // Spliced and unspliced counts, as STARsolo and kb-python write them.
  assert.deepEqual(datasets(['raw/ambiguous.mtx', 'raw/spliced.mtx', 'raw/unspliced.mtx', 'raw/barcodes.tsv', 'raw/features.tsv']), [
    ['spliced: raw/spliced.mtx', 'ambiguous: raw/ambiguous.mtx', 'unspliced: raw/unspliced.mtx'],
  ]);
  assert.deepEqual(datasets(['cells_x_genes.mature.mtx', 'cells_x_genes.nascent.mtx', 'cells_x_genes.barcodes.txt', 'cells_x_genes.genes.txt']), [
    ['mature: cells_x_genes.mature.mtx', 'nascent: cells_x_genes.nascent.mtx'],
  ]);
  // Lists named after one of them only: the others may be of the same cells (their size tells).
  assert.deepEqual(datasets(['raw/matrix.mtx', 'raw/UniqueAndMult-EM.mtx', 'raw/barcodes.tsv', 'raw/features.tsv']), [['matrix: raw/matrix.mtx', 'UniqueAndMult-EM: raw/UniqueAndMult-EM.mtx']]);
  assert.deepEqual(datasets(['GSM1_counts.mtx.gz', 'GSM1_norm_counts.mtx.gz', 'GSM1_genes.tsv.gz', 'GSM1_barcodes.tsv.gz']), [
    ['norm_counts: GSM1_norm_counts.mtx.gz', 'counts: GSM1_counts.mtx.gz'],
  ]);
  // Other cells, or other genes: a dataset each.
  assert.equal(datasets(['raw/matrix.mtx', 'raw/barcodes.tsv', 'raw/features.tsv', 'filtered/matrix.mtx', 'filtered/barcodes.tsv', 'filtered/features.tsv']).length, 2);
  assert.equal(datasets(['S_RNA_matrix.mtx', 'S_ADT_matrix.mtx', 'S_barcodes.tsv', 'S_RNA_features.tsv', 'S_ADT_features.tsv']).length, 2);
});

test('a sample that cannot be paired says which file is missing or which two compete', () => {
  const { sets, problems } = matrixMarketFileSets([
    'GSM3_matrix.mtx.gz', 'GSM3_genes.tsv.gz',
    'GSM5_matrix.mtx.gz', 'GSM5_features.tsv.gz', 'GSM5_genes.tsv.gz', 'GSM5_barcodes.tsv.gz',
    'GSM6_matrix.mtx', 'GSM6_matrix.mtx.gz', 'GSM6_features.tsv.gz', 'GSM6_barcodes.tsv.gz',
  ]);
  assert.deepEqual(sets, []);
  const [missing, ambiguous, twice] = problems;
  assert.deepEqual(missing.missing, ['GSM3_barcodes.tsv.gz']);
  assert.match(missing.message, /GSM3_matrix\.mtx\.gz has no GSM3_barcodes\.tsv\.gz beside it, so its cells are not named\. If it is here under another name, rename it to this; else download it/);
  assert.deepEqual(ambiguous.ambiguous, ['GSM5_features.tsv.gz', 'GSM5_genes.tsv.gz']);
  assert.match(ambiguous.message, /both GSM5_features\.tsv\.gz and GSM5_genes\.tsv\.gz.*the one feature list you mean/);
  assert.deepEqual(twice.ambiguous, ['GSM6_matrix.mtx', 'GSM6_matrix.mtx.gz']);
  assert.match(twice.message, /two matrices of one sample/);
});

test('a cell table is of the matrices nearest to it by place, then by name, and of all of them when it names none', () => {
  // Every matrix with its lists; `tables` by the matrices they are of.
  const listOf = matrix => ['features.tsv.gz', 'barcodes.tsv.gz'].map(list => matrix.replace(/matrix\.mtx\.gz$/, list));
  const given = (matrices, tables) => {
    const paths = [...tables, ...matrices.flatMap(matrix => [matrix, ...listOf(matrix)])];
    const found = cellTablesByMatrix(paths, new Set(matrixMarketFileSets(paths).sets.flatMap(set => [set.features, set.cells])));
    return matrices.map(matrix => found.get(matrix));
  };
  const cases = {
    'side by side, no other sample\'s lists or tables': [
      ['GSM1_matrix.mtx.gz', 'GSM2_matrix.mtx.gz'], [['GSM1_cell_metadata.csv.gz'], ['GSM2_umap.csv']], []],
    'two names that begin alike': [
      ['GSE9_ctrl_matrix.mtx.gz', 'GSE9_stim_matrix.mtx.gz'], [['GSE9_ctrl_metadata.csv.gz'], ['GSE9_stim_metadata.csv.gz']], ['GSE9_cells.csv']],
    'a name that begins another': [
      ['GSM1_a1.matrix.mtx.gz', 'GSM1_a10.matrix.mtx.gz'], [['GSM1_a1.meta.csv'], ['GSM1_a10_meta.csv']], ['GSM1_all.csv']],
    'a sample named with a word of tables': [
      ['cell_line_A_matrix.mtx.gz', 'treated_B_matrix.mtx.gz'], [['cell_line_A_metadata.csv'], ['treated_B_metadata.csv']], ['cell_metadata.csv']],
    'a folder each, one table above them, one above that names its folder': [
      ['S1/matrix.mtx.gz', 'S2/matrix.mtx.gz'], [['S1/meta.csv', 'S1_qc.csv'], ['S2/meta.csv', 'S2_qc.csv']], ['metadata.csv']],
    'a folder of samples and a folder of tables': [
      ['counts/S1/matrix.mtx.gz', 'counts/S2/matrix.mtx.gz'], [['tables/S1_umap.csv'], ['tables/S2_umap.csv']], ['tables/umap.csv']],
    'two Cell Ranger runs': [
      ['S1/outs/filtered_feature_bc_matrix/matrix.mtx.gz', 'S2/outs/filtered_feature_bc_matrix/matrix.mtx.gz'],
      [['S1/outs/analysis/umap/2_components/projection.csv'], ['S2/outs/analysis/umap/2_components/projection.csv']], []],
    'one Cell Ranger run, filtered and raw': [
      ['outs/filtered_feature_bc_matrix/matrix.mtx.gz', 'outs/raw_feature_bc_matrix/matrix.mtx.gz'], [[], []], ['outs/analysis/clustering/graphclust/clusters.csv']],
    'one sample\'s cells measured twice': [
      ['GSE1_ADT_matrix.mtx.gz', 'GSE1_RNA_matrix.mtx.gz'], [[], []], ['GSE1_metadata.csv.gz']],
  };
  for (const [what, [matrices, own, shared]] of Object.entries(cases)) {
    assert.deepEqual(given(matrices, [...own.flat(), ...shared]), own.map(tables => [...tables, ...shared]), what);
  }
  // The sample's word after the matrix's own.
  const ending = ['counts_day3.mtx', 'genes_day3.tsv', 'barcodes_day3.tsv', 'counts_day5.mtx', 'genes_day5.tsv', 'barcodes_day5.tsv', 'metadata_day5.csv', 'metadata.csv'];
  const found = cellTablesByMatrix(ending, new Set(ending.slice(0, 6)));
  assert.deepEqual([...found], [['counts_day3.mtx', ['metadata.csv']], ['counts_day5.mtx', ['metadata_day5.csv', 'metadata.csv']]]);
});

test('a sample of several opens with its own tables, from a folder and from a GEO listing, though every sample names its cells alike', async () => {
  const matrix = '%%MatrixMarket matrix coordinate integer general\n2 3 2\n1 1 5\n2 2 1\n';
  const sample = (prefix, letter) => ({
    [`${prefix}matrix.mtx`]: matrix,
    [`${prefix}features.tsv`]: 'g1\ng2\n',
    [`${prefix}barcodes.tsv`]: 'AAAC-1\nAAAG-1\nAAAT-1\n',
    [`${prefix}metadata.csv`]: `cell,stage\nAAAC-1,${letter}1\nAAAG-1,${letter}2\nAAAT-1,${letter}3\n`,
  });
  const stagesOf = async (files, answer) => {
    const opened = await openDatasetStore(
      { source: { files: new Map(files.map(([name, body]) => [name, new File([body], name.split('/').pop())])), rootName: 'both' } },
      { decodedChunkCacheBytes: CACHE_BYTES, transcoding: { memory: true, choose: async () => answer } }
    );
    // The rows are in priority order: by cell.
    const [obs, stage] = [opened.root.get('obs'), opened.root.get('obs').get('stage')];
    const [cells, categories, codes] = [[...await obs.get('_index').read()], [...await stage.get('categories').read()], await stage.get('codes').read()];
    return ['AAAC-1', 'AAAG-1', 'AAAT-1'].map(cell => categories[codes[cells.indexOf(cell)]] ?? null);
  };
  for (const [first, second] of [['S1/', 'S2/'], ['GSE9_ctrl_', 'GSE9_stim_']]) {
    const files = Object.entries({ ...sample(first, 'a'), ...sample(second, 'b') });
    // Two of the same cells are not offered as one dataset: the answers are the samples.
    assert.deepEqual(await stagesOf(files, 0), ['a1', 'a2', 'a3'], first);
    assert.deepEqual(await stagesOf(files, 1), ['b1', 'b2', 'b3'], second);
  }
  // GEO: what a sample's opening downloads; a table of the series is not each sample's.
  const names = [...Object.keys(sample('GSE9_ctrl_', 'a')), ...Object.keys(sample('GSE9_stim_', 'b'))];
  const listed = [...names, 'GSE9_all_metadata.csv.gz'].map(name => ({ name, path: `GSE9/${name}` }))
    .concat(Object.keys(sample('GSM1_x_', 'c')).map(name => ({ name, path: `GSM1/${name}` })));
  assert.deepEqual(geoDatasets(listed).samples.map(item => [item.matrix.name, item.tables.map(table => table.name)]), [
    ['GSE9_ctrl_matrix.mtx', ['GSE9_ctrl_metadata.csv', 'GSE9_all_metadata.csv.gz']],
    ['GSE9_stim_matrix.mtx', ['GSE9_stim_metadata.csv', 'GSE9_all_metadata.csv.gz']],
    ['GSM1_x_matrix.mtx', ['GSM1_x_metadata.csv']],
  ]);
});

/**
 * A folder of one matrix of `cells` and other `files`, opened: each named obs column by the cells' order, what was not read, and
 * how the rest was. `at`: what the matrix's own files' paths begin with, where there are others (the sample's name first); `beside`: the matrices of a listing;
 * `rootName`: the folder's own name.
 */
async function openedTables(cells, files, columns, cellList = null, { at = '', beside = [], rootName = 's' } = {}) {
  const own = {
    'matrix.mtx': `%%MatrixMarket matrix coordinate integer general\n2 ${cells.length} ${cells.length}\n${cells.map((_, i) => `1 ${i + 1} ${i + 1}\n`).join('')}`,
    // Lists larger than the matrix: it is read with the cells.
    'features.tsv': `g1\ng${'2'.repeat(400)}\n`,
    ...(cellList ?? { 'barcodes.tsv': cells.map(cell => `${cell}\n`).join('') }),
  };
  const all = [...Object.entries(own).map(([name, body]) => [`${at}${name}`, body]), ...Object.entries(files)];
  const opened = await openDatasetStore(
    { source: { files: new Map(all.map(([name, body]) => [name, new File([body], name.split('/').at(-1))])), rootName, beside } },
    { decodedChunkCacheBytes: CACHE_BYTES, transcoding: { memory: true, choose: async ({ options }) => options.findIndex(option => option === at.replace(/[/_]$/, '')) } }
  );
  const obs = opened.root.get('obs');
  // The rows are in priority order: g1's value is the cell's place in the list.
  const X = opened.root.get('X');
  const place = Array.from(await X.get('data').read(), value => value - 1);
  const rows = Array.from(await X.get('indices').read());
  const inOrder = values => { const out = []; rows.forEach((row, i) => { out[place[i]] = values[row]; }); return out; };
  const read = {};
  for (const name of columns.filter(column => obs.has(column))) {
    const node = obs.get(name);
    if (!node.has?.('codes')) read[name] = inOrder(Array.from(await node.read()));
    else {
      const categories = [...await node.get('categories').read()];
      read[name] = inOrder(Array.from(await node.get('codes').read(), code => categories[code] ?? null));
    }
  }
  return { columns: read, names: inOrder([...await obs.get('_index').read()]), notes: opened.conversion.notes, readAs: opened.conversion.readAs };
}

test('a table finds its cells in the column that holds their names, whatever another column is called', async () => {
  const cells = ['AAAC-1', 'AAAG-1', 'AAAT-1', 'AACA-1'];
  const columns = ['index', 'Cell', 'stage'];
  // write.csv(meta) and obs.to_csv(): the names in a column without one, first; `index` is a sample's.
  const rowNames = await openedTables(cells, { 'meta.csv': `,index,stage\n${cells.map((cell, i) => `${cell},${i % 2},s${i}\n`).join('')}` }, columns);
  assert.deepEqual(rowNames.columns, { index: [0, 1, 0, 1], stage: ['s0', 's1', 's2', 's3'] });
  assert.deepEqual(rowNames.notes, []);
  // write.table(): no name at all for that column, the header one shorter.
  const shorter = await openedTables(cells, { 'meta.tsv': `index\tstage\n${cells.map((cell, i) => `${cell}\t${i % 2}\ts${i}\n`).join('')}` }, columns);
  assert.deepEqual(shorter.columns, rowNames.columns);
  // `Cell` is the cells' type, their names are in `id`.
  const typed = await openedTables(cells, { 'meta.csv': `id,Cell,score\n${cells.map((cell, i) => `${cell},T${i % 2},${i}\n`).join('')}` }, columns);
  assert.deepEqual(typed.columns, { Cell: ['T0', 'T1', 'T0', 'T1'] });
  // The list of the cells itself, as such a table.
  const listed = await openedTables(cells, {}, columns, { 'cell_metadata.csv': `,index,stage\n${cells.map((cell, i) => `${cell},${i % 2},s${i}\n`).join('')}` });
  assert.deepEqual(listed.names, cells);
  assert.deepEqual(listed.columns, rowNames.columns);
  const typedList = await openedTables(cells, {}, columns, { 'cell_metadata.csv': `id,Cell,score\n${cells.map((cell, i) => `${cell},T${i % 2},${i}\n`).join('')}` });
  assert.deepEqual([typedList.names, typedList.columns], [cells, typed.columns]);
  // pandas' count of the rows is no name: repeated barcodes stay what the list names.
  const counted = await openedTables(cells, {}, columns, { 'cell_metadata.csv': `,barcode,stage\n${cells.map((_, i) => `${i},${cells[i % 2]},s${i}\n`).join('')}` });
  assert.deepEqual([counted.names, counted.columns], [[0, 1, 0, 1].map(i => cells[i]), { stage: ['s0', 's1', 's2', 's3'] }]);
});

test('a name several cells have takes the rows of it in order, where the table has as many and stands in the cells\' order, and else no value', async () => {
  // Two samples put together, their barcodes as each named them.
  const cells = ['AAAC-1', 'AAAG-1', 'AAAT-1', 'AAAC-1', 'AAAG-1', 'AACA-1'];
  const table = rows => `cell,stage,score\n${rows.map(([cell, stage], i) => `${cell},${stage},${i}\n`).join('')}`;
  const same = await openedTables(cells, { 'meta.csv': table(cells.map((cell, i) => [cell, `s${i}`])) }, ['stage', 'score']);
  assert.deepEqual(same.columns, { stage: ['s0', 's1', 's2', 's3', 's4', 's5'], score: [0, 1, 2, 3, 4, 5] });
  assert.deepEqual(same.notes, []);
  // AAAC-1 once for its two cells, AACA-1 twice for its one.
  const uneven = await openedTables(cells, { 'meta.csv': table([['AAAG-1', 'x0'], ['AAAC-1', 'x1'], ['AAAT-1', 'x2'], ['AAAG-1', 'x3'], ['AACA-1', 'x4'], ['AACA-1', 'x5']]) }, ['stage']);
  assert.deepEqual(uneven.columns.stage, [null, 'x0', 'x2', null, 'x3', null]);
  assert.deepEqual(uneven.notes, ['meta.csv gives 2 cell names no value: it holds each another number of times than the matrix does, so which row is which cell\'s cannot be told.']);
  const none = await openedTables(['a', 'b'], { 'meta.csv': table([['a', 'x0'], ['a', 'x1'], ['b', 'x2'], ['b', 'x3']]) }, ['stage']);
  assert.deepEqual(none.columns, {});
  assert.deepEqual(none.notes, ['meta.csv was not read: it holds the cells\' names another number of times than the matrix does, so which row is which cell\'s cannot be told.']);
  // The samples the other way round, and the table sorted by its names: only the names one cell has say whose a row is.
  const whole = cells.map((cell, i) => [cell, `s${i}`]);
  const another = 'the matrix holds each more than once, and the table\'s rows are in another order than its cells, so which row is which cell\'s cannot be told.';
  for (const rows of [[...whole.slice(3), ...whole.slice(0, 3)], whole.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]) {
    const moved = await openedTables(cells, { 'meta.csv': table(rows) }, ['stage']);
    assert.deepEqual(moved.columns.stage, [null, null, 's2', null, null, 's5']);
    assert.deepEqual(moved.notes, [`meta.csv gives 2 cell names no value: ${another}`]);
  }
  const sorted = await openedTables(['a', 'b', 'a', 'b'], { 'meta.csv': table([['a', 'x0'], ['a', 'x1'], ['b', 'x2'], ['b', 'x3']]) }, ['stage']);
  assert.deepEqual(sorted.columns, {});
  assert.deepEqual(sorted.notes, [`meta.csv was not read: ${another.replace('each', 'the cells\' names')}`]);
});

test('of one table above several samples, the rows are read that a column says are the opened one\'s; where none does, it is said', async () => {
  // Unfiltered: each sample's list holds every barcode, so a name alone says nothing.
  const cells = ['AAAC-1', 'AAAG-1', 'AAAT-1', 'AACA-1', 'AACC-1'];
  const list = cells.map(cell => `${cell}\n`).join('');
  const others = (...samples) => Object.fromEntries(samples.flatMap(at => [
    [`${at}matrix.mtx`, `%%MatrixMarket matrix coordinate integer general\n2 5 1\n1 1 1\n`], [`${at}features.tsv`, 'g1\ng2\n'], [`${at}barcodes.tsv`, list],
  ]));
  const table = (header, rows) => `cell,${header}\n${rows.map(row => `${row}\n`).join('')}`;
  const stageOf = async (at, samples, metadata, options = {}) => {
    const { columns, notes, readAs } = await openedTables(options.cells ?? cells, { ...others(...samples), 'metadata.csv': metadata }, ['stage'], null, { at, beside: options.beside });
    return { stage: columns.stage, notes, readAs };
  };
  const unsaid = why => [`metadata.csv is of 2 matrices, ${why}: if they are different samples, a cell may have the values of another sample's cell of the same name.`];

  // AAAG-1 is a cell of both; AACC-1 of a sample that is not here. The table keeps the samples in another order than the folder.
  const rows = ['AAAG-1,S10,b1', 'AAAT-1,S10,b2', 'AACC-1,S3,c1', 'AAAC-1,S1,a1', 'AAAG-1,S1,a2'];
  assert.deepEqual(await stageOf('S1/', ['S10/'], table('sample,stage', rows)),
    { stage: ['a1', 'a2', null, null, null], notes: [], readAs: 'metadata.csv: the rows of S1 in its column sample' });
  assert.deepEqual(await stageOf('S10/', ['S1/'], table('sample,stage', rows)),
    { stage: [null, 'b1', 'b2', null, null], notes: [], readAs: 'metadata.csv: the rows of S10 in its column sample' });
  // The same from a listing, which names the other sample and does not hand its files over.
  const besides = await stageOf('GSM1_ctrl_1_', [], table('sample,stage', rows.map(row => row.replace('S10', 'ctrl_2').replace('S1,', 'ctrl_1,'))), { beside: ['GSM2_ctrl_2_matrix.mtx'] });
  assert.deepEqual(besides, { stage: ['a1', 'a2', null, null, null], notes: [], readAs: 'metadata.csv: the rows of ctrl_1 in its column sample' });

  // Two columns that name the samples and pick the same rows, and two that do not; one that names a sample by more of its name comes first.
  const twice = (other, sample) => table('sample,sample_name,stage', [`AAAC-1,${sample('S1')},${other('S1')},a1`, `AAAT-1,${sample('S1')},${other('S2')},a2`, `AAAT-1,${sample('S2')},${other('S2')},b1`]);
  assert.deepEqual((await stageOf('S1/', ['S2/'], twice(() => 'one', name => name))).stage, ['a1', null, 'a2', null, null]);
  const same = table('sample,library,stage', ['AAAC-1,S1,s1,a1', 'AAAT-1,S1,s1,a2', 'AAAT-1,S2,s2,b1']);
  assert.deepEqual((await stageOf('S1/', ['S2/'], same)).stage, ['a1', null, 'a2', null, null]);
  const contrary = await stageOf('S1/', ['S2/'], twice(name => name, name => name));
  assert.equal(contrary.readAs, undefined);
  assert.equal(contrary.stage[0], 'a1');
  assert.deepEqual(contrary.notes.slice(0, 1), unsaid('and its columns sample and sample_name do not name the same rows for them'));
  const more = table('condition,sample,stage', ['AAAC-1,ctrl,ctrl_1,a1', 'AAAT-1,ctrl,ctrl_3,c1', 'AAAT-1,stim,stim_1,b1']);
  assert.deepEqual((await stageOf('ctrl_1/', ['stim_1/'], more)).stage, ['a1', null, null, null, null]);

  // A cell type called as one folder is, and a clustering of numbers as both are: every row is read, and what that may do is said.
  const typed = await stageOf('T/', ['S2/'], table('cell_type,stage', ['AAAC-1,T,a1', 'AAAG-1,B,a2', 'AAAT-1,T,a3']));
  assert.deepEqual(typed, { stage: ['a1', 'a2', 'a3', null, null], notes: unsaid('and no column of it names them'), readAs: undefined });
  const clustered = await stageOf('1/', ['2/'], table('leiden,stage', ['AAAC-1,1,a1', 'AAAG-1,2,a2', 'AAAT-1,3,a3']));
  assert.deepEqual([clustered.stage, clustered.notes], [['a1', 'a2', 'a3', null, null], unsaid('and no column of it names them')]);
  // Cells that carry their sample's name are no other's.
  const own = await stageOf('S1/', ['S2/'], table('stage', ['S1_AAAC-1,a1', 'S2_AAAC-1,b1']), { cells: ['S1_AAAC-1', 'S1_AAAG-1', 'S1_AAAT-1'] });
  assert.deepEqual(own, { stage: ['a1', null, null], notes: [], readAs: undefined });
});

test('a column that is a sample by its name says which rows are a folder\'s, were it the only one, and by a number; where none does, that the table lists other cells is said', async () => {
  const cells = ['AAACCCAA-1', 'AAACCCAC-1', 'AAACCCAG-1', 'AAACCCAT-1'];
  const [a, c, g] = cells;
  const alone = async (rootName, metadata, options = {}) => {
    const { columns, notes, readAs } = await openedTables(options.cells ?? cells, { ...options.files, 'metadata.csv': metadata }, ['stage'], null, { rootName, at: options.at });
    return { stage: columns.stage, notes, readAs };
  };
  const table = (header, rows) => `cell,${header}\n${rows.map(row => `${row}\n`).join('')}`;
  const strangers = (sample, ...rest) => ['TTTG', 'TTTC', 'TTTA'].map(end => [`GGGG${end}-1`, sample, ...rest].join(','));

  // One sample's folder with the table of the whole study: the folder's own name, or its only subfolder's, is the sample.
  const study = table('orig.ident,stage', [`${a},S1,a1`, `${c},S2,b1`, `${g},S1,a2`, ...strangers('S2', 'b2')]);
  const own = { stage: ['a1', null, 'a2', null], notes: [], readAs: 'metadata.csv: the rows of S1 in its column orig.ident' };
  assert.deepEqual(await alone('S1', study), own);
  assert.deepEqual(await alone('study', study, { at: 'S1/' }), own);
  // Every row is the sample's: nothing was left out, and nothing is said.
  assert.deepEqual(await alone('S1', table('sample,stage', [`${a},S1,a1`])), { stage: ['a1', null, null, null], notes: [], readAs: undefined });

  // Numbers, where the folder is called by one: whole columns of them, the sample's before a replicate's, or beside labels.
  const matrixOf = at => ({ [`${at}matrix.mtx`]: '%%MatrixMarket matrix coordinate integer general\n2 1 1\n1 1 1\n', [`${at}features.tsv`]: 'g1\ng2\n', [`${at}barcodes.tsv`]: `${a}\n` });
  const numbered = table('replicate,sample,stage', [`${a},1,1,a1`, `${c},1,2,b1`, `${c},2,1,a2`]);
  const first = { stage: ['a1', 'a2', null, null], notes: [], readAs: 'metadata.csv: the rows of 1 in its column sample' };
  assert.deepEqual(await alone('study', numbered, { at: '1/', files: matrixOf('2/') }), first);
  assert.deepEqual((await alone('01', table('sample,stage', [`${a},1,a1`, `${c},2,b1`, `${c},1,a2`, `${g},pool,c1`]))).stage, first.stage);

  // What is no sample by its name says nothing of one folder, called as a cell type or a cluster is; nor does a folder no column names.
  const lists = (count, rows, why = 'and no column of it names this matrix') => [
    `metadata.csv lists other cells too${count === null ? '' : ` (${count} rows of ${rows})`}, ${why}: if they are of different samples, a cell may have the values of another sample's cell of the same name.`,
  ];
  const typed = table('cell_type,leiden,stage', [`${a},T,1,a1`, `${c},B,2,a2`, ...strangers('T', '1', 'b1')]);
  for (const rootName of ['T', '1', 'pbmc']) {
    assert.deepEqual(await alone(rootName, typed), { stage: ['a1', 'a2', null, null], notes: lists(3, 5), readAs: undefined }, rootName);
  }
  // Two samples by their names that differ on which rows are the folder's.
  const differ = await alone('S1', table('sample,sample_name,stage', [`${a},S1,S1,a1`, `${c},S1,S2,a2`]));
  assert.deepEqual([differ.stage, differ.notes], [['a1', 'a2', null, null], lists(null, 2, 'and its columns sample and sample_name do not name the same rows for this matrix')]);
  // Few other cells, or names that are no bare barcode, which no other sample's cell has: nothing to say.
  assert.deepEqual((await alone('pbmc', table('stage', [`${a},a1`, `${c},a2`, 'GGGGTTTG-1,b1']))).notes, []);
  assert.deepEqual((await alone('pbmc', table('stage', ['x_AAACCCAA,a1', 'y_AAACCCAA,b1', 'y_AAACCCAC,b2']), { cells: ['x_AAACCCAA', 'x_AAACCCAC', 'x_AAACCCAG', 'x_AAACCCAT'] })).notes, []);
});

/** Replace fetch with one answering from `routes(url, init)`. */
function installFetch(t, routes) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', range: init.headers?.Range ?? init.headers?.range ?? null });
    const answer = routes(String(url), init) ?? { status: 404 };
    const bodiless = init.method === 'HEAD' || [204, 304].includes(answer.status);
    const response = new Response(bodiless ? null : (answer.body?.slice() ?? answer.text ?? ''), { status: answer.status, headers: answer.headers ?? {} });
    Object.defineProperty(response, 'url', { value: String(url) });
    return response;
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

/** A host serving `bytes` with HEAD and ranged GET. */
function bytesRoute(bytes) {
  return (url, init) => {
    if (init.method === 'HEAD') return { status: 200, headers: { 'Content-Length': String(bytes.length), 'Accept-Ranges': 'bytes' } };
    const range = /bytes=(\d+)-(\d*)/.exec(init.headers?.Range ?? init.headers?.range ?? '');
    if (range === null) return { status: 200, body: bytes, headers: { 'Content-Length': String(bytes.length) } };
    const start = Number(range[1]);
    const end = range[2] === '' ? bytes.length - 1 : Math.min(Number(range[2]), bytes.length - 1);
    return {
      status: 206,
      body: bytes.subarray(start, end + 1),
      headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': String(end - start + 1) },
    };
  };
}

/**
 * A host stating a file of `size` bytes, written at `modified`: the probe's
 * HEAD and range reads answered with zeros, each saying its size and date.
 */
function statedRoute(size, modified) {
  return (url, init) => {
    const headers = { 'Last-Modified': modified, 'Accept-Ranges': 'bytes' };
    if (init.method === 'HEAD') {
      return { status: 206, headers: { ...headers, 'Content-Length': String(size), 'Content-Range': `bytes 0-${size - 1}/${size}` } };
    }
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(init.headers?.Range ?? '');
    const last = Math.min(size - 1, Number(end));
    return { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${last}/${size}` }, body: new Uint8Array(last + 1 - Number(start)) };
  };
}

const SERIES = 'https://ftp.ncbi.nlm.nih.gov/geo/series/GSE164nnn/GSE164378/suppl/';
const sampleFolder = sample => `https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM5008nnn/${sample}/suppl/`;
const SERIES_LISTING = `<pre><a href="/geo/series/GSE164nnn/GSE164378/">Parent Directory</a>
<a href="GSE164378_RAW.tar">GSE164378_RAW.tar</a> 2021-01-17 06:19  1.4G
<a href="GSE164378_sc.meta.data_3P.csv.gz">GSE164378_sc.meta.data_3P.csv.gz</a> 2021-01-07 09:42  3.0M
<a href="filelist.txt">filelist.txt</a></pre>`;
const FILE_LIST = [
  '#Archive/File\tName\tTime\tSize\tType',
  'Archive\tGSE164378_RAW.tar\t01/17/2021 06:19:10\t1467842560\tTAR',
  'File\tGSM5008737_RNA_3P-barcodes.tsv.gz\t01/04/2021 09:05:23\t683095\tTSV',
  'File\tGSM5008737_RNA_3P-features.tsv.gz\t01/04/2021 09:05:23\t233354\tTSV',
  'File\tGSM5008737_RNA_3P-matrix.mtx.gz\t01/04/2021 09:05:23\t1125353463\tMTX',
  'File\tGSM5008738_ADT_3P-barcodes.tsv.gz\t01/04/2021 09:07:42\t683095\tTSV',
  'File\tGSM5008738_ADT_3P-genes.tsv.gz\t01/04/2021 09:07:42\t1373\tTSV',
  'File\tGSM5008738_ADT_3P-matrix.mtx.gz\t01/04/2021 09:07:42\t104745344\tMTX',
  'File\tGSM5008739_HTO_3P-features.tsv.gz\t01/06/2021 21:08:18\t173\tTSV',
  'File\tGSM5008739_HTO_3P-matrix.mtx.gz\t01/06/2021 21:08:18\t9134\tMTX',
  'File\tGSM5008740_seurat.rds.gz\t01/06/2021 21:08:18\t5550\tRDS',
].join('\n');

test('GEO groups a series\' samples from its two listings alone, and opens one from its sample folder, each file probed for its version', async t => {
  assert.equal(geoSupplementaryUrl('GSM5008737'), sampleFolder('GSM5008737'));
  assert.deepEqual(parseGeoFileList(FILE_LIST).map(file => [file.name, file.size, file.sample]).slice(0, 2), [
    ['GSM5008737_RNA_3P-barcodes.tsv.gz', 683095, 'GSM5008737'],
    ['GSM5008737_RNA_3P-features.tsv.gz', 233354, 'GSM5008737'],
  ]);
  const stated = new Map(parseGeoFileList(FILE_LIST).map(file => [`${sampleFolder(file.sample)}${file.name}`, file.size]));
  let matrixWritten = 'Mon, 04 Jan 2021 09:05:23 GMT';
  const calls = installFetch(t, (url, init) => {
    if (url === SERIES) return { status: 200, text: SERIES_LISTING };
    if (url === `${SERIES}filelist.txt`) return { status: 200, text: FILE_LIST };
    if (stated.has(url)) return statedRoute(stated.get(url), url.endsWith('-matrix.mtx.gz') ? matrixWritten : 'Mon, 04 Jan 2021 09:05:23 GMT')(url, init);
    return null;
  });
  // No link names a dataset: the choices, the incomplete sample named apart.
  await assert.rejects(geo.open('GSE164378'), error => error.code === 'geo-several-datasets'
    && isDeepStrictEqual([...error.details.files].sort(), ['GSM5008737_RNA_3P-matrix.mtx.gz', 'GSM5008738_ADT_3P-matrix.mtx.gz', 'GSM5008740_seurat.rds.gz'])
    && ['geo:GSE164378/GSM5008740_seurat.rds.gz', 'geo:GSE164378/GSM5008737_RNA_3P-matrix.mtx.gz', 'geo:GSE164378/GSM5008738_ADT_3P-matrix.mtx.gz'].every(link => error.message.includes(link))
    && !error.message.includes('geo:GSE164378/GSM5008739') && error.message.includes('GSM5008739_HTO_3P-matrix.mtx.gz'));
  assert.deepEqual(calls.map(call => call.url), [SERIES, `${SERIES}filelist.txt`], 'the two listings, asked for together, and nothing else');

  calls.length = 0;
  const opened = await geo.open('GSE164378/GSM5008737_RNA_3P-matrix.mtx.gz');
  // The listings name no file's content: every file of the sample is probed
  // for its version, all at once, the listed sizes notwithstanding.
  assert.deepEqual(calls.slice(0, 2).map(call => call.url), [SERIES, `${SERIES}filelist.txt`]);
  assert.deepEqual(
    [...new Set(calls.slice(2).map(call => call.url))].sort(),
    [...opened.files.files.values()].map(file => file.url).sort(),
    'one round of probes, one per file'
  );
  assert.equal(opened.files.id, 'geo:GSE164378:GSM5008737_RNA_3P-matrix.mtx.gz');
  assert.deepEqual(opened.files.format, { format: 'mtx', layout: 'folder' });
  assert.deepEqual([...opened.files.files].map(([name, file]) => [name, file.url, file.size, file.identity]), [
    ['GSM5008737_RNA_3P-matrix.mtx.gz', `${sampleFolder('GSM5008737')}GSM5008737_RNA_3P-matrix.mtx.gz`, 1125353463,
      { kind: 'remote', key: 'geo:GSE164378:GSM5008737_RNA_3P-matrix.mtx.gz:GSM5008737_RNA_3P-matrix.mtx.gz', version: 'written:1125353463 modified:Mon, 04 Jan 2021 09:05:23 GMT' }],
    ['GSM5008737_RNA_3P-features.tsv.gz', `${sampleFolder('GSM5008737')}GSM5008737_RNA_3P-features.tsv.gz`, 233354,
      { kind: 'remote', key: 'geo:GSE164378:GSM5008737_RNA_3P-matrix.mtx.gz:GSM5008737_RNA_3P-features.tsv.gz', version: 'written:233354 modified:Mon, 04 Jan 2021 09:05:23 GMT' }],
    ['GSM5008737_RNA_3P-barcodes.tsv.gz', `${sampleFolder('GSM5008737')}GSM5008737_RNA_3P-barcodes.tsv.gz`, 683095,
      { kind: 'remote', key: 'geo:GSE164378:GSM5008737_RNA_3P-matrix.mtx.gz:GSM5008737_RNA_3P-barcodes.tsv.gz', version: 'written:683095 modified:Mon, 04 Jan 2021 09:05:23 GMT' }],
  ]);
  assert.equal(opened.title, 'GSE164378 / GSM5008737_RNA_3P-matrix.mtx.gz');
  // Opened again unchanged: the same versions. The matrix replaced on GEO
  // (the same size, written later): its version changes, the lists' do not.
  const versionsOf = set => [...set.files.files.values()].map(file => file.identity.version);
  const again = await geo.open('GSE164378/GSM5008737_RNA_3P-matrix.mtx.gz');
  assert.deepEqual(versionsOf(again), versionsOf(opened));
  matrixWritten = 'Tue, 05 Jan 2021 10:00:00 GMT';
  const replaced = await geo.open('GSE164378/GSM5008737_RNA_3P-matrix.mtx.gz');
  assert.notEqual(versionsOf(replaced)[0], versionsOf(opened)[0]);
  assert.deepEqual(versionsOf(replaced).slice(1), versionsOf(opened).slice(1));
  assert.equal(replaced.files.files.get('GSM5008737_RNA_3P-matrix.mtx.gz').lastModified, matrixWritten,
    'every read of it must say the date its version names');

  // Mixed naming: the antibody sample's list is genes.tsv.gz.
  const adt = await geo.open('GSE164378/GSM5008738_ADT_3P-matrix.mtx.gz');
  assert.equal([...adt.files.files.keys()][1], 'GSM5008738_ADT_3P-genes.tsv.gz');

  // An incomplete sample names the file it lacks.
  await assert.rejects(
    geo.open('GSE164378/GSM5008739_HTO_3P-matrix.mtx.gz'),
    { code: 'geo-files-incomplete' }
  );
  // A list opens through its matrix.
  await assert.rejects(
    geo.open('GSE164378/GSM5008737_RNA_3P-barcodes.tsv.gz'),
    { code: 'geo-file-not-a-dataset' }
  );
  // A gzipped R object in the archive opens from its sample folder, probed for its version.
  calls.length = 0;
  const rds = await geo.open('GSE164378/GSM5008740_seurat.rds.gz');
  assert.equal(rds.file.resource.url, `https://ftp.ncbi.nlm.nih.gov/geo/samples/GSM5008nnn/GSM5008740/suppl/GSM5008740_seurat.rds.gz`);
  assert.equal(rds.file.resource.size, 5550);
  assert.equal(rds.file.resource.identity.version, 'written:5550 modified:Mon, 04 Jan 2021 09:05:23 GMT');
  assert.deepEqual(rds.file.format, { format: 'rds', layout: 'file' });
  assert.ok(calls.slice(2).every(call => call.url === rds.file.resource.url), 'the listings, then its probe');
});

test('GEO pairs a series folder\'s own triplet, probing the three sizes together when it opens', async t => {
  const listing = ['GSE9_matrix.mtx.gz', 'GSE9_genes.tsv.gz', 'GSE9_barcodes.tsv.gz', 'GSE9_metadata.csv.gz', 'GSE9_RAW.tar']
    .map(name => `<a href="${name}">${name}</a>`).join('\n');
  const folder = geoSupplementaryUrl('GSE9');
  const calls = installFetch(t, (url, init) => {
    if (url === folder) return { status: 200, text: listing };
    if (url.startsWith(folder) && url !== `${folder}filelist.txt`) return bytesRoute(new Uint8Array(77))(url, init);
    return null;
  });
  const opened = await geo.open('GSE9');
  assert.deepEqual([...opened.files.files.keys()], ['GSE9_matrix.mtx.gz', 'GSE9_genes.tsv.gz', 'GSE9_barcodes.tsv.gz', 'GSE9_metadata.csv.gz']);
  assert.ok([...opened.files.files.values()].every(file => file.size === 77));
  // The two listings, then one probe per file.
  assert.equal(calls.filter(call => call.url === folder || call.url.endsWith('filelist.txt')).length, 2);
});

test('a GEO sample opens with the names of the others that a table of its folder is of too, and is kept apart by them', async t => {
  const sample = name => [`GSE9_${name}_matrix.mtx.gz`, `GSE9_${name}_genes.tsv.gz`, `GSE9_${name}_barcodes.tsv.gz`];
  let names = [...sample('ctrl'), ...sample('stim'), 'GSE9_stim_metadata.csv.gz', 'GSE9_metadata.csv.gz'];
  const folder = geoSupplementaryUrl('GSE9');
  installFetch(t, (url, init) => {
    if (url === folder) return { status: 200, text: names.map(name => `<a href="${name}">${name}</a>`).join('\n') };
    return names.some(name => url === `${folder}${name}`) ? bytesRoute(new Uint8Array(77))(url, init) : null;
  });
  const { source } = await readerSourceOfLink('GSE9/GSE9_ctrl_matrix.mtx.gz');
  assert.deepEqual([...source.files.keys()], [...sample('ctrl'), 'GSE9_metadata.csv.gz']);
  assert.deepEqual(source.beside, ['GSE9_stim_matrix.mtx.gz']);
  // What is read of the table follows the samples it is of: with another list of them, another store is kept.
  const kept = matrixMarketSetIdentity(source);
  names = [...names, ...sample('late')];
  assert.notDeepEqual(matrixMarketSetIdentity((await readerSourceOfLink('GSE9/GSE9_ctrl_matrix.mtx.gz')).source), kept);
  names = names.filter(name => name !== 'GSE9_metadata.csv.gz');
  assert.deepEqual((await readerSourceOfLink('GSE9/GSE9_ctrl_matrix.mtx.gz')).source.beside, []);
});

test('a GEO sample of several matrices of the same cells opens with all of them; one of them named opens alone', async t => {
  const listing = ['GSE9_spliced.mtx.gz', 'GSE9_unspliced.mtx.gz', 'GSE9_genes.tsv.gz', 'GSE9_barcodes.tsv.gz'].map(name => `<a href="${name}">${name}</a>`).join('\n');
  const folder = geoSupplementaryUrl('GSE9');
  installFetch(t, (url, init) => {
    if (url === folder) return { status: 200, text: listing };
    return url.startsWith(folder) && url !== `${folder}filelist.txt` ? bytesRoute(new Uint8Array(77))(url, init) : null;
  });
  const filesOf = async link => [...(await geo.open(link)).files.files.keys()];
  const lists = ['GSE9_genes.tsv.gz', 'GSE9_barcodes.tsv.gz'];
  assert.deepEqual(await filesOf('GSE9'), ['GSE9_spliced.mtx.gz', 'GSE9_unspliced.mtx.gz', ...lists]);
  assert.deepEqual(await filesOf('GSE9/GSE9_spliced.mtx.gz'), ['GSE9_spliced.mtx.gz', 'GSE9_unspliced.mtx.gz', ...lists]);
  assert.deepEqual(await filesOf('GSE9/GSE9_unspliced.mtx.gz'), ['GSE9_unspliced.mtx.gz', ...lists]);
});

test('a GEO sample accession lists its own folder', async t => {
  const registry = getProviderRegistry();
  assert.equal(registry.resolve('GSM5008737').locator, 'geo:GSM5008737');
  assert.equal(registry.resolve('https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM5008737').locator, 'geo:GSM5008737');
  assert.equal(
    registry.resolve(`${sampleFolder('GSM5008737')}GSM5008737_RNA_3P-matrix.mtx.gz`).locator,
    'geo:GSM5008737/GSM5008737_RNA_3P-matrix.mtx.gz'
  );
  const listing = ['GSM5008737_RNA_3P-barcodes.tsv.gz', 'GSM5008737_RNA_3P-features.tsv.gz', 'GSM5008737_RNA_3P-matrix.mtx.gz']
    .map(name => `<a href="${name}">${name}</a>`).join('\n');
  const calls = installFetch(t, (url, init) => {
    if (url === sampleFolder('GSM5008737')) return { status: 200, text: listing };
    if (url.startsWith(sampleFolder('GSM5008737'))) return bytesRoute(new Uint8Array(5))(url, init);
    return null;
  });
  const opened = await geo.open('GSM5008737');
  assert.equal(opened.files.files.size, 3);
  assert.ok(!calls.some(call => call.url.endsWith('filelist.txt')), 'a sample has no file list');
});

test('grouping a large series listing is a single pass over its names', () => {
  // 20,000 samples' files, as GEO's largest file lists hold.
  const files = [];
  for (let i = 0; i < 20000; i++) {
    for (const kind of ['matrix.mtx.gz', i % 2 ? 'genes.tsv.gz' : 'features.tsv.gz', 'barcodes.tsv.gz']) {
      const name = `GSM${1000000 + i}_s${i}_${kind}`;
      files.push({ name, url: `https://x/${name}`, size: 1, path: `GSM${1000000 + i}/${name}` });
    }
  }
  const started = performance.now();
  const { samples, incomplete } = geoDatasets(files);
  const ms = performance.now() - started;
  assert.equal(samples.length, 20000);
  assert.equal(incomplete.length, 0);
  // Not a performance gate: it says how long a large listing takes.
  console.log(`[geo] grouped ${files.length} files into ${samples.length} samples in ${ms.toFixed(0)} ms`);
});

/** A served copy of the corpus' Cell Ranger 3 folder, renamed as a GEO sample. */
async function geoSample() {
  const names = {
    'filtered_feature_bc_matrix/matrix.mtx.gz': 'GSM7_PBMC-matrix.mtx.gz',
    'filtered_feature_bc_matrix/features.tsv.gz': 'GSM7_PBMC-features.tsv.gz',
    'filtered_feature_bc_matrix/barcodes.tsv.gz': 'GSM7_PBMC-barcodes.tsv.gz',
    'cell_metadata.csv': 'GSM7_PBMC-cell_metadata.csv',
  };
  const local = new Map();
  const served = new Map();
  for (const [inside, name] of Object.entries(names)) {
    const bytes = await corpus(`mtx/cellranger3/${inside}`);
    local.set(inside, new File([bytes], inside.split('/').pop()));
    served.set(name, bytes);
  }
  return { local, served };
}

async function valuesOf(opened) {
  const X = opened.root.get('X');
  const umap = opened.root.get('obsm').get('X_umap');
  const index = opened.root.get('obs').get(opened.root.get('obs').attrs._index);
  return {
    indptr: Array.from(await X.get('indptr').read()),
    data: Array.from(await X.get('data').read()),
    umap: Array.from(await umap.read()),
    cells: [...await index.read()],
  };
}

test('a GEO sample read from the host opens as the same files in a folder on this computer', async t => {
  const { local, served } = await geoSample();
  const host = sampleFolder('GSM7');
  installFetch(t, (url, init) => {
    const name = decodeURIComponent(url.slice(host.length));
    return served.has(name) ? bytesRoute(served.get(name))(url, init) : null;
  });
  const remote = new Map([...served].map(([name, bytes]) => [name, {
    url: `${host}${encodeURIComponent(name)}`,
    size: bytes.length,
    name,
    identity: { kind: 'remote', key: `geo:GSE7:${name}`, version: `size:${bytes.length}` },
  }]));
  const fromHost = await openDatasetStore(
    { source: { files: remote, rootName: 'GSE7 GSM7_PBMC' }, expect: { format: 'mtx', layout: 'folder' } },
    { decodedChunkCacheBytes: CACHE_BYTES }
  );
  const fromDisk = await openDatasetStore({ source: { files: local, rootName: 'cellranger3' } }, { decodedChunkCacheBytes: CACHE_BYTES });
  assert.equal(fromHost.format, 'mtx');
  assert.deepEqual(await valuesOf(fromHost), await valuesOf(fromDisk));
  // The prefixed names alone make it a MatrixMarket folder.
  const prefixedLocal = new Map([...served].map(([name, bytes]) => [name, new File([bytes], name)]));
  const named = await openDatasetStore({ source: { files: prefixedLocal, rootName: 'GSM7' } }, { decodedChunkCacheBytes: CACHE_BYTES });
  assert.equal(named.format, 'mtx');
  assert.deepEqual(await valuesOf(named), await valuesOf(fromDisk));
});

test('a folder of several samples asks which one opens, side by side or each in its own subfolder, and is called after it', async () => {
  const { served } = await geoSample();
  // The same matrix again and again, of cells of its own in the second sample.
  const barcodes = gunzipSync(served.get('GSM7_PBMC-barcodes.tsv.gz')).toString();
  const bytesOf = (name, bytes, prefix) => (name.includes('barcodes') && /GSM8|S2/.test(prefix) ? gzipSync(barcodes.replace(/-1$/gm, '-2')) : bytes);
  const folderOf = prefixes => new Map(prefixes.flatMap(prefix => [...served].map(([name, bytes]) => (
    [name.replace('GSM7_PBMC-', prefix), new File([bytesOf(name, bytes, prefix)], name)]
  ))));
  const openAt = async (files, answer, rootName) => {
    const asked = [];
    const opened = await openDatasetStore({ source: { files, rootName } }, {
      decodedChunkCacheBytes: CACHE_BYTES,
      transcoding: { choose: async choice => { asked.push(choice); return answer; } },
    });
    assert.equal(opened.format, 'mtx');
    return { asked, name: opened.name, matrixPath: opened.matrixPath };
  };
  const question = 'GSE7_RAW holds 2 samples. Open all of them, or one?';
  const cells = barcodes.trim().split('\n').length;
  const both = `Both as one dataset · ${2 * cells} cells`;
  assert.deepEqual(await openAt(folderOf(['GSM7_PBMC-', 'GSM8_PBMC-']), 2, 'GSE7_RAW'), {
    asked: [{ question, options: [both, 'GSM7', 'GSM8'], preferred: 0, facts: [] }],
    name: 'GSE7_RAW GSM8', matrixPath: 'GSM8_PBMC-matrix.mtx.gz',
  });
  // Cell Ranger's own folder of each sample: the raw matrices beside them are not asked about.
  const runs = ['S1', 'S2'].flatMap(run => [`${run}/raw_feature_bc_matrix/`, `${run}/filtered_feature_bc_matrix/`]);
  assert.deepEqual(await openAt(folderOf(runs), 2, 'GSE7_RAW'), {
    asked: [{ question, options: [both, 'S1', 'S2'], preferred: 0, facts: [] }],
    name: 'GSE7_RAW S2', matrixPath: 'S2/filtered_feature_bc_matrix/matrix.mtx.gz',
  });
  // One sample, filtered and not: the filtered one opens, and nobody is asked.
  assert.deepEqual(await openAt(folderOf(['counts_unfiltered/', 'counts_filtered/']), 1, 'run'), {
    asked: [], name: 'run', matrixPath: 'counts_filtered/matrix.mtx.gz',
  });
});

/** Every decompressed byte of an R file's pieces. */
async function drain(pieces) {
  const parts = [];
  for await (const piece of pieces) parts.push(piece);
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

test('an .rds.gz is told single- or double-gzipped by its content, and streams into the parser in pieces', async () => {
  const once = await corpus('rds/seurat5_gzip.rds');
  const plain = new Uint8Array(gunzipSync(once));
  const twice = new Uint8Array(gzipSync(once));
  const pieces = [];
  const fileOf = bytes => ({
    size: bytes.length,
    read: async (offset, length) => {
      pieces.push(length);
      return bytes.subarray(offset, offset + length);
    },
  });
  for (const [bytes, wraps] of [[once, ['gzip']], [twice, ['gzip', 'gzip']]]) {
    pieces.length = 0;
    const unwrapped = await decompressed(readInOrder(fileOf(bytes), { pieceBytes: 4099 }));
    assert.deepEqual(unwrapped.compressions, wraps);
    const out = await drain(unwrapped.pieces);
    assert.deepEqual(out, plain, 'the same serialized object, however often it was gzipped');
    assert.ok(pieces.every(length => length <= 4099), 'read in pieces, never whole');
    const parsed = await readRFile(fileOf(bytes));
    assert.deepEqual(parsed.compressions, wraps);
    assert.equal(parsed.container, 'rds');
  }
  // The name does not decide: a doubly gzipped file named .rds, a singly
  // gzipped one named .rds.gz, both open as the same object.
  const cells = async (bytes, name) => {
    const opened = await openDatasetStore({ source: { file: new File([bytes], name) } }, { decodedChunkCacheBytes: CACHE_BYTES });
    assert.equal(opened.format, 'rds');
    const obs = opened.root.get('obs');
    return [...await obs.get(obs.attrs._index).read()];
  };
  const expected = await cells(once, 'pbmc.rds');
  assert.deepEqual(await cells(twice, 'GSM1_pbmc.rds.gz'), expected);
  assert.deepEqual(await cells(once, 'GSM1_pbmc.rds.gz'), expected);
  assert.deepEqual(await cells(twice, 'pbmc.rds'), expected);
});

test('a MatrixMarket matrix of several feature types opens as one modality per type, as a 10x file does', async () => {
  const { AnnDataReader } = await import('../assets/js/data/anndata/reader.js');
  // A multiome matrix: genes and peaks interleaved in features.tsv, 4 cells.
  const features = [
    ['ENSG1', 'GENE1', 'Gene Expression'],
    ['chr1:1-100', 'chr1:1-100', 'Peaks'],
    ['ENSG2', 'GENE2', 'Gene Expression'],
    ['chr1:200-300', 'chr1:200-300', 'Peaks'],
    ['chr2:5-50', 'chr2:5-50', 'Peaks'],
  ];
  const entries = [[1, 1, 3], [2, 1, 4], [3, 2, 5], [5, 3, 6], [3, 4, 7], [1, 4, 8]];
  const text = rows => new TextEncoder().encode(rows.map(row => row.join('\t')).join('\n') + '\n');
  const matrix = new TextEncoder().encode(
    '%%MatrixMarket matrix coordinate integer general\n' +
    `5 4 ${entries.length}\n` + entries.map(row => row.join(' ')).join('\n') + '\n'
  );
  const files = new Map([
    ['x/matrix.mtx', new File([matrix], 'matrix.mtx')],
    ['x/features.tsv', new File([text(features)], 'features.tsv')],
    ['x/barcodes.tsv', new File([text([['A'], ['B'], ['C'], ['D']])], 'barcodes.tsv')],
    ['x/umap.csv', new File([text([['barcode', 'UMAP_1', 'UMAP_2'], ['A', 0, 1], ['B', 1, 0], ['C', 2, 2], ['D', 3, 1]].map(row => [row.join(',')]))], 'umap.csv')],
  ]);
  // What its reading says of itself: every pass over the entries is counted, and none is left at the end.
  const said = [];
  const createActivity = options => new ReadActivity({ ...options, onUpdate: activity => said.push(activity.snapshot()) });
  const opened = await openDatasetStore({ source: { files, rootName: 'x' } }, { decodedChunkCacheBytes: CACHE_BYTES, transcoding: { memory: true, createActivity } });
  const passes = said.filter(({ step }) => step !== null);
  assert.deepEqual([...new Set(passes.map(({ step }) => step))], ['Sorting it by cell', 'Laying it out by gene']);
  assert.ok(said.some(({ passes }) => passes?.total > 0 && passes.done === 0), 'they are announced before they run');
  const { done, total } = said.at(-1).passes;
  assert.ok(total > 0 && Math.abs(done - total) < 1e-6 * total, `${done} of ${total} done`);
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name });
  const probe = await reader.probeMapping();
  assert.deepEqual(probe.modalities.map(item => item.name), ['Gene Expression', 'Peaks'], 'gene expression first, the default');
  const peaks = opened.root.get('mod/Peaks/X');
  const genes = opened.root.get('mod/Gene Expression/X');
  const peakVar = opened.root.get('mod/Peaks/var');
  assert.deepEqual([...await peakVar.get(peakVar.attrs._index).read()], ['chr1:1-100', 'chr1:200-300', 'chr2:5-50']);
  // The store keeps its cells in priority order: row r is cell positions[r].
  const positions = await opened.root.get('obs/cellucid_original_position').read();
  const dense = async (node, nFeatures) => {
    const indptr = await node.get('indptr').read();
    const indices = await node.get('indices').read();
    const data = await node.get('data').read();
    const out = Array.from({ length: 4 }, () => new Array(nFeatures).fill(0));
    if (node.attrs['encoding-type'] === 'csr_matrix') {
      for (let row = 0; row < 4; row++) for (let k = indptr[row]; k < indptr[row + 1]; k++) out[positions[row]][indices[k]] = data[k];
    } else {
      for (let f = 0; f < nFeatures; f++) for (let k = indptr[f]; k < indptr[f + 1]; k++) out[positions[indices[k]]][f] = data[k];
    }
    return out;
  };
  // Features 1 and 3 are the genes, 2, 4 and 5 the peaks, each in its own
  // modality's columns in order.
  assert.deepEqual(await dense(genes, 2), [[3, 0], [0, 5], [0, 0], [8, 7]]);
  assert.deepEqual(await dense(peaks, 3), [[4, 0, 0], [0, 0, 0], [0, 0, 6], [0, 0, 0]]);
  reader.close();
});

test('a third column of a feature list that names no feature type is a column of the genes: every gene stays in the one list', async () => {
  const matrix = '%%MatrixMarket matrix coordinate integer general\n3 2 3\n1 1 5\n2 2 1\n3 1 2\n';
  const genesOf = async features => {
    const opened = await openDatasetStore({ source: { files: new Map(Object.entries({ 'matrix.mtx': matrix, 'barcodes.tsv': 'AAAC-1\nAAAG-1\n', 'features.tsv': features })
      .map(([name, body]) => [name, new File([body], name)])), rootName: 's' } }, { decodedChunkCacheBytes: CACHE_BYTES, transcoding: { memory: true } });
    const var_ = opened.root.get('var');
    const labels = async name => {
      const node = var_.get(name);
      const categories = [...await node.get('categories').read()];
      return Array.from(await node.get('codes').read(), code => categories[code] ?? null);
    };
    const columns = [...var_.keys()].filter(name => name !== '_index');
    return { modalities: opened.root.has('mod'), genes: [...await var_.get('_index').read()], columns: Object.fromEntries(await Promise.all(columns.map(async name => [name, await labels(name)]))) };
  };
  const ids = ['E1', 'E2', 'E3'];
  const biotypes = ['protein_coding', 'lincRNA', null];
  assert.deepEqual(await genesOf('E1\tG1\tprotein_coding\nE2\tG2\tlincRNA\nE3\tG3\t\n'),
    { modalities: false, genes: ['G1', 'G2', 'G3'], columns: { gene_ids: ids, column_3: biotypes } });
  assert.deepEqual(await genesOf('gene_id\tgene_type\tgene_short_name\nE1\tprotein_coding\tG1\nE2\tlincRNA\tG2\nE3\t\tG3\n'),
    { modalities: false, genes: ['G1', 'G2', 'G3'], columns: { gene_ids: ids, gene_type: biotypes } });
  // Cell Ranger's own word for every gene.
  assert.deepEqual(await genesOf('E1\tG1\tGene Expression\nE2\tG2\tGene Expression\nE3\tG3\tGene Expression\n'),
    { modalities: false, genes: ['G1', 'G2', 'G3'], columns: { gene_ids: ids, feature_types: Array(3).fill('Gene Expression') } });
});

test('a cell table\'s clustering columns are categories even when their labels are numbers', async () => {
  const { isClusteringColumn, joinTable } = await import('../assets/js/data/anndata/transcode/tables.js');
  for (const name of ['Cluster', 'clusters', 'seurat_clusters', 'leiden', 'louvain_r1', 'kmeans_10_clusters', 'graphclust', 'RNA_snn_res.0.8_clusters']) {
    assert.ok(isClusteringColumn(name), name);
  }
  for (const name of ['n_counts', 'percent.mt', 'clustered_score_x', 'UMAP_1']) assert.ok(!isClusteringColumn(name), name);
  const { readTable } = await import('../assets/js/data/anndata/transcode/tables.js');
  const bytes = new TextEncoder().encode('barcode,Cluster,leiden,n_counts\nA,2,0,100\nB,10,1,250\nC,2,1,75\n');
  const table = await readTable({ size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) }, { cells: ['A', 'B', 'C'] });
  const { columns } = joinTable(table, 3);
  const byName = Object.fromEntries(columns.map(entry => [entry.name, entry.column]));
  assert.equal(byName.Cluster.kind, 'categorical');
  assert.deepEqual(byName.Cluster.categories, ['2', '10'], 'numeric labels in numeric order');
  assert.deepEqual(Array.from(byName.Cluster.codes), [0, 1, 0]);
  assert.equal(byName.leiden.kind, 'categorical');
  assert.equal(byName.n_counts.kind, 'numbers');
});

test('a cell table longer than the engine\'s argument limit is read whole', async () => {
  // Math.max(...rows) over a 500,000-cell projection.csv would exceed the
  // argument limit, so the table would be dropped and the folder refused as
  // having no embedding.
  const { readTable } = await import('../assets/js/data/anndata/transcode/tables.js');
  const rows = 300_000;
  const lines = ['Barcode,UMAP-1,UMAP-2'];
  for (let i = 0; i < rows; i++) lines.push(`C${i}-1,${i % 97},${-(i % 89)}`);
  const bytes = new TextEncoder().encode(`${lines.join('\n')}\n`);
  const reader = { size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) };
  const cells = Array.from({ length: rows }, (_, i) => `C${i}-1`);
  const table = await readTable(reader, { cells });
  assert.equal(table.rows, rows);
  assert.deepEqual(table.names, ['Barcode', 'UMAP-1', 'UMAP-2']);
  assert.equal(table.numbers[1][rows - 1], (rows - 1) % 97);
  assert.equal(table.rowOf[rows - 1], rows - 1);
});

test('a GEO matrix stored as text, or an archive, is refused saying what to do, a named one before anything is read', async t => {
  // GSE131907: a 208k-cell matrix written out as text, and a data-frame .rds.
  const series = 'https://ftp.ncbi.nlm.nih.gov/geo/series/GSE131nnn/GSE131907/suppl/';
  const listing = `<pre><a href="GSE131907_Lung_Cancer_raw_UMI_matrix.txt.gz">GSE131907_Lung_Cancer_raw_UMI_matrix.txt.gz</a> 2019-06-01 10:00  1.1G
<a href="GSE131907_Lung_Cancer_cell_annotation.txt.gz">GSE131907_Lung_Cancer_cell_annotation.txt.gz</a> 2019-06-01 10:00  2.0M
<a href="GSE131907_TCR_clones.tar.gz">GSE131907_TCR_clones.tar.gz</a> 2019-06-01 10:00  9.0M</pre>`;
  const calls = installFetch(t, url => {
    if (url === series) return { status: 200, text: listing };
    return null;
  });
  await assert.rejects(geo.open('GSE131907'), error => error.code === 'geo-nothing-openable'
    && error.message.includes('GSE131907_Lung_Cancer_raw_UMI_matrix.txt.gz is a matrix stored as text')
    && error.message.includes('GSE131907_TCR_clones.tar.gz is an archive')
    && !error.message.includes('cell_annotation.txt.gz is a matrix'));
  calls.length = 0;
  await assert.rejects(geo.open('GSE131907/GSE131907_Lung_Cancer_raw_UMI_matrix.txt.gz'), { code: 'geo-file-unread' });
  assert.deepEqual(calls, [], 'refused from its name: nothing asked of the host');
});
