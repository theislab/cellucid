/**
 * Several samples of a folder as one dataset (`data/anndata/transcode/joined-samples.js`), whatever they are stored as:
 * the cells of each under the other with names of their own and the column `sample`, the genes every one has at the same
 * place, every stored value where it was, what is left out said, what differs said in the question, and samples that do
 * not belong together not offered as one. The
 * expected matrices are stacked here, value by value, from what each sample was made of.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { DecodedBudget } from '../assets/js/formats/io/decoded-budget.js';
import { blobByteSource } from '../assets/js/formats/io/byte-source.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { embeddingHintOf } from '../assets/js/data/anndata/views/refusal.js';
import { geneRuns, genesOfRuns, stackedColumn } from '../assets/js/data/anndata/transcode/joined-samples.js';
import { openDatasetStore, openTranscodedStore } from '../assets/js/data/anndata/open.js';
import { tenxView } from '../assets/js/data/anndata/views/tenx-h5.js';
import { TENX_OUTS_VIEW } from '../assets/js/data/anndata/views/tenx-outs.js';
import { FACTS_LATER } from '../assets/js/data/anndata/transcode/sample-sheet.js';
import { lookAtSamples } from '../assets/js/data/anndata/transcode/samples-look.js';
import { firstValuesAttribute, firstValuesKind, storedValueFacts } from '../assets/js/data/anndata/probe.js';
import { valuesNote } from '../assets/js/data/expression-words.js';
import { RAW_VALUES } from '../assets/js/data/expression-transform.js';
import { openedStore, storeSampleSource, transcodeStoreSamples } from '../assets/js/data/anndata/transcode/store-samples.js';
import { filesBeside, folderFormatOfPaths, sampleFilesOf } from '../assets/js/data/input-formats.js';
import { annData, array, categorical, dense, group, mapping, openStore, sparse, stringFrame, strings } from './helpers/anndata-store.mjs';

const GENES = ['ENSG00000000001', 'ENSG00000000002', 'ENSG00000000003', 'ENSG00000000004'];
const NAMES = { ENSG00000000001: 'CD3D', ENSG00000000002: 'MS4A1', ENSG00000000003: 'LYZ', ENSG00000000004: 'NKG7', ENSG00000000009: 'ZNF9' };

/** A sample: its cells, its genes in its own order, and a value for each of them by cell. */
const D1 = { name: 'D1', cells: ['AAACCCAAGAAACACT-1', 'AAACCCAAGAAACCAT-1'], genes: GENES, rows: [[1, 0, 3, 0], [0, 2, 0, 5]] };
const D2 = { name: 'D2', cells: ['AAACCCAAGAAACACT-1', 'TTTGTTGTCTTTACAC-1', 'TTTGTTGTCTTTAGGA-1'], genes: ['ENSG00000000004', 'ENSG00000000009', 'ENSG00000000003', 'ENSG00000000001'], rows: [[7, 9, 0, 0], [0, 9, 4, 6], [0, 0, 0, 0]] };

/** What is said of the genes of these two before they are joined. */
const OTHER_GENES = {
  text: '3 of 5 genes in both: different references',
  detail: '2 of 5 genes are not in every sample and were left out: MS4A1 and ZNF9 (D1 lacks 1 and D2 lacks 1). That is more than one in ten: the samples were counted against different references.',
  tone: 'warning',
};

/** The MatrixMarket files of a sample, as Cell Ranger writes them, in `folder`. */
function matrixMarket({ cells, genes, rows, types = null }, folder) {
  const entries = [];
  rows.forEach((row, cell) => row.forEach((value, gene) => { if (value !== 0) entries.push(`${gene + 1} ${cell + 1} ${value}`); }));
  const file = (name, text) => [`${folder}/${name}`, new File([text], name, { lastModified: 1 })];
  return [
    file('matrix.mtx', `%%MatrixMarket matrix coordinate integer general\n${genes.length} ${cells.length} ${entries.length}\n${entries.join('\n')}\n`),
    file('features.tsv', genes.map((id, i) => `${id}\t${NAMES[id] ?? id}\t${types?.[i] ?? 'Gene Expression'}\n`).join('')),
    file('barcodes.tsv', cells.map(cell => `${cell}\n`).join('')),
  ];
}

/** A folder opened as the page opens it, answered with `answer`; what was asked, and what is read after the map. */
async function openedFolder(files, answer) {
  const asked = [];
  const opened = await openDatasetStore({ source: { files: new Map(files), rootName: 'study' } }, {
    decodedChunkCacheBytes: 1 << 24,
    transcoding: { memory: true, choose: async choice => { asked.push(choice); return answer; } },
  });
  assert.equal(opened.layout, 'folder', 'the page gave a folder, whichever file of it was read');
  return { ...opened, asked, root: await wholeRoot(opened) };
}

/** The store once every matrix row is in it. */
async function wholeRoot({ root, matrixStream }) {
  if (matrixStream == null) return root;
  await matrixStream.ensure(matrixStream.nObs);
  return (await openTranscodedStore(matrixStream.store(), { name: 'whole', layout: 'folder', decodedBudget: new DecodedBudget(1 << 24) })).root;
}

const textOf = async node => (node.has?.('codes')
  ? Promise.all([node.get('codes').read(), node.get('categories').read()]).then(([codes, categories]) => Array.from(codes, code => (code < 0 ? null : categories[code])))
  : Array.from(await node.read()));
const namesOf = async frame => Array.from(await frame.get(frame.attrs._index).read());

/** A stored matrix as `{cell: {gene: value}}`, by names, so no order of either is assumed. */
async function valuesOf(matrix, cells, genes) {
  const [data, indices, indptr] = await Promise.all(['data', 'indices', 'indptr'].map(key => matrix.get(key).read()));
  const out = Object.fromEntries(cells.map(cell => [cell, {}]));
  const byGene = matrix.attrs['encoding-type'] === 'csc_matrix';
  for (let line = 0; line + 1 < indptr.length; line++) {
    for (let k = Number(indptr[line]); k < Number(indptr[line + 1]); k++) {
      const [cell, gene] = byGene ? [Number(indices[k]), line] : [line, Number(indices[k])];
      out[cells[cell]][genes[gene]] = data[k];
    }
  }
  return out;
}

/** What `samples` are one under the other, the genes `kept` of them. */
function stacked(samples, kept, rowsOf = sample => sample.rows) {
  const out = {};
  for (const sample of samples) {
    sample.cells.forEach((cell, c) => {
      const row = out[`${cell}_${sample.name}`] = {};
      sample.genes.forEach((gene, g) => { if (kept.includes(gene) && rowsOf(sample)[c][g] !== 0) row[gene] = rowsOf(sample)[c][g]; });
    });
  }
  return out;
}

test('MatrixMarket samples open as one dataset: every value under its cell and gene, the sample of each cell beside it', async () => {
  const files = [...matrixMarket(D1, 'D1/outs/filtered_feature_bc_matrix'), ...matrixMarket(D2, 'D2/outs/filtered_feature_bc_matrix')];
  const { root, asked, name, conversion, samples } = await openedFolder(files, 0);
  assert.deepEqual(asked, [{ question: 'study holds 2 samples. Open all of them, or one?', options: ['Both as one dataset · 5 cells', 'D1', 'D2'], preferred: 0, facts: [OTHER_GENES] }]);
  assert.deepEqual([name, samples], ['study', 2]);
  const cells = await namesOf(root.get('obs'));
  const kept = ['ENSG00000000001', 'ENSG00000000003', 'ENSG00000000004'];
  const genes = await textOf(root.get('var/gene_ids'));
  assert.deepEqual([genes, await namesOf(root.get('var'))], [kept, ['CD3D', 'LYZ', 'NKG7']], "the genes both have, in the first sample's order");
  assert.deepEqual(await valuesOf(root.get('X'), cells, genes), stacked([D1, D2], kept));
  const sample = await textOf(root.get('obs/sample'));
  assert.deepEqual(sample, cells.map(cell => cell.split('_').at(-1)));
  assert.deepEqual(conversion.notes, ['2 of 5 genes are not in every sample and were left out: MS4A1 and ZNF9 (D1 lacks 1 and D2 lacks 1). That is more than one in ten: the samples were counted against different references.']);
  assert.equal(conversion.readAs, `2 samples as one dataset, told apart by the column sample, with the 3 of 5 genes every one of them has; ${FACTS_LATER}`);
});

test('one of the samples opens alone, under its own name', async () => {
  const { root, name, samples } = await openedFolder([...matrixMarket(D1, 'D1/outs/filtered_feature_bc_matrix'), ...matrixMarket(D2, 'D2/outs/filtered_feature_bc_matrix')], 2);
  assert.deepEqual([name, samples], ['study D2', 1]);
  assert.deepEqual((await namesOf(root.get('obs'))).sort(), [...D2.cells].sort(), 'its cells keep their names');
  assert.equal(root.get('obs').has('sample'), false);
});

test('samples are listed and stacked as a person counts them', async () => {
  const files = [...matrixMarket(D1, 'S10'), ...matrixMarket(D2, 'S2')];
  const { root, asked } = await openedFolder(files, 0);
  assert.deepEqual(asked[0].options.slice(1), ['S2', 'S10']);
  assert.deepEqual(Array.from(await root.get('obs/sample/categories').read()), ['S2', 'S10']);
  assert.equal((await openedFolder(files, 2)).name, 'study S10');
});

test('a sample with only its droplets is named in the question and is not among the samples', async () => {
  const files = [
    ...matrixMarket(D1, 'D1/outs/filtered_feature_bc_matrix'), ...matrixMarket(D1, 'D1/outs/raw_feature_bc_matrix'),
    ...matrixMarket(D2, 'D2/outs/filtered_feature_bc_matrix'), ...matrixMarket(D2, 'D3/outs/raw_feature_bc_matrix'),
  ];
  const { asked, root } = await openedFolder(files, 0);
  assert.deepEqual(asked, [{
    question: 'study holds 2 samples. Open all of them, or one? D3 has only raw droplets and is not among them.',
    options: ['Both as one dataset · 5 cells', 'D1', 'D2'],
    preferred: 0,
    facts: [OTHER_GENES],
  }]);
  assert.deepEqual([...new Set(await textOf(root.get('obs/sample')))].sort(), ['D1', 'D2']);
});

test('genes and antibodies of every sample stay two modalities', async () => {
  const types = ['Gene Expression', 'Gene Expression', 'Gene Expression', 'Antibody Capture'];
  const both = [D1, { ...D2, genes: D1.genes }].map(sample => ({ ...sample, types }));
  const { root } = await openedFolder(both.flatMap(sample => matrixMarket(sample, `${sample.name}/outs/filtered_feature_bc_matrix`)), 0);
  assert.deepEqual(root.modalities.map(modality => modality.name), ['Gene Expression', 'Antibody Capture']);
  const cells = await namesOf(root.get('obs'));
  for (const [modality, kept] of [['Gene Expression', GENES.slice(0, 3)], ['Antibody Capture', GENES.slice(3)]]) {
    const own = root.get(`mod/${modality}`);
    assert.deepEqual(await valuesOf(own.get('X'), cells, await textOf(own.get('var/gene_ids'))), stacked(both, kept), modality);
  }
});

test("the one table of a study is read once for all its samples, and its map and clusters, which are of all of them, stay", async () => {
  const both = [...matrixMarket(D1, 'D1/filtered_feature_bc_matrix'), ...matrixMarket(D2, 'D2/filtered_feature_bc_matrix')];
  // The two samples share a barcode: the column says whose a row is. D2's last cell is not in the table.
  const rows = [['D2', 1, 21], ['D1', 0, 10], ['D2', 0, 20], ['D1', 1, 11]].map(([sample, cell, at]) => ({ cell: `${(sample === 'D1' ? D1 : D2).cells[cell]}`, sample, at }));
  const text = ['barcode,sample,UMAP_1,UMAP_2,seurat_clusters,cell_type', ...rows.map(({ cell, sample, at }) => `${cell},${sample},${at},${-at},${at % 10},${at < 20 ? 'T' : 'B'}`)].join('\n');
  let reads = 0;
  class Counted extends File {
    arrayBuffer() { reads++; return super.arrayBuffer(); }
  }
  const { root, conversion } = await openedFolder([...both, ['metadata.csv', new Counted([`${text}\n`], 'metadata.csv', { lastModified: 1 })]], 0);
  assert.equal(reads, 2, 'its beginning, which tells whether it is a sheet of the samples, and once for all their cells');
  const cells = await namesOf(root.get('obs'));
  const said = Object.fromEntries(await Promise.all(['seurat_clusters', 'cell_type'].map(async key => [key, await textOf(root.get(`obs/${key}`))])));
  const umap = Array.from(await root.get('obsm/X_umap').read());
  const placed = Object.fromEntries(cells.map((cell, i) => [cell, [umap[2 * i], umap[2 * i + 1], said.seurat_clusters[i], said.cell_type[i]]]));
  assert.deepEqual(placed, {
    [`${D1.cells[0]}_D1`]: [10, -10, '0', 'T'], [`${D1.cells[1]}_D1`]: [11, -11, '1', 'T'],
    [`${D2.cells[0]}_D2`]: [20, -20, '0', 'B'], [`${D2.cells[1]}_D2`]: [21, -21, '1', 'B'], [`${D2.cells[2]}_D2`]: [NaN, NaN, null, null],
  });
  assert.ok(conversion.readAs.endsWith(`; metadata.csv by its column sample; ${FACTS_LATER}`), 'a cell type and a cluster are nothing known of a sample');
  assert.deepEqual([root.get('obs').has('sample_in_file'), conversion.notes.length], [false, 1], 'the column that names the samples is there once, and only the genes left out are said');

  // A table each: every sample's own map and clusters, which are none of the whole.
  const own = sample => [`${sample.name}/meta.csv`, new File([['barcode,UMAP_1,UMAP_2,seurat_clusters,cell_type', ...sample.cells.map((cell, i) => `${cell},${i},${i},0,T`)].join('\n')], 'meta.csv', { lastModified: 1 })];
  const apart = await openedFolder([...both, own(D1), own(D2)], 0);
  assert.deepEqual([apart.root.get('obs').has('cell_type'), apart.root.get('obs').has('seurat_clusters'), apart.root.has('obsm') ? apart.root.get('obsm').keys() : []], [true, false, []]);
  assert.match(apart.conversion.notes.at(-1), /^Left out, since each sample was given its own: the embedding X_umap, and the clusters seurat_clusters\./);
});

/** A table beside the samples' folders. */
const sheet = (name, text) => [name, new File([text], name, { lastModified: 1 })];
/** What each sample's cells say, one value a column where all of them say the same. */
async function factsBySample(root, columns) {
  const samples = await textOf(root.get('obs/sample'));
  const out = Object.fromEntries([...new Set(samples)].sort().map(sample => [sample, {}]));
  for (const column of columns) {
    const node = root.get(`obs/${column}`);
    const values = await textOf(node);
    for (const sample of Object.keys(out)) {
      const own = [...new Set(values.filter((_, row) => samples[row] === sample))];
      out[sample][column] = own.length === 1 ? own[0] : own;
    }
  }
  return out;
}

test('the sheet of the samples beside their folders says what each one is: words, numbers, and batches that stay words', async () => {
  const folders = [...matrixMarket(D1, 'GSM1_ctrl_a'), ...matrixMarket(D2, 'GSM2_stim_a'), ...matrixMarket({ ...D1, cells: ['CCCACCCAAGAAACCG-1', 'CCCACCCAAGAAACCT-1'] }, 'GSM3_stim_b')];
  // Its order is its own, a sample is spelled otherwise, one is not here, one is not in it.
  const { root, conversion } = await openedFolder([...folders,
    sheet('samples.csv', 'sample_id,condition,donor,age,batch,fastq\ngsm2-stim-a,stimulated,P2,41,2,/raw/2.fastq.gz\nGSM1_ctrl_a,control,P1,63.5,1,/raw/1.fastq.gz\nGSM9_ctrl_c,control,P9,20,1,/raw/9.fastq.gz\n')], 0);
  assert.deepEqual(await factsBySample(root, ['condition', 'donor', 'age', 'batch']), {
    GSM1_ctrl_a: { condition: 'control', donor: 'P1', age: 63.5, batch: '1' },
    GSM2_stim_a: { condition: 'stimulated', donor: 'P2', age: 41, batch: '2' },
    GSM3_stim_b: { condition: null, donor: null, age: NaN, batch: null },
  });
  assert.equal(root.get('obs').has('fastq'), false);
  assert.ok(conversion.readAs.endsWith('; samples.csv: condition, donor, age, batch of each sample, by its column sample_id (which calls GSM2_stim_a "gsm2-stim-a"; without fastq, where files lie)'));
  assert.deepEqual(conversion.notes.filter(note => note.startsWith('samples.csv') || note.startsWith('Not in')), [
    'samples.csv says nothing of GSM3_stim_b, whose cells have no value in its fields.',
    'samples.csv names 1 sample that is not here: GSM9_ctrl_c.',
  ]);
});

test("the sheet of `cellranger aggr` names each run by its folder in a file's path, and its further columns are the groups", async () => {
  const folders = [...matrixMarket(D1, 'run1/outs/filtered_feature_bc_matrix'), ...matrixMarket(D2, 'run2/outs/filtered_feature_bc_matrix')];
  const { root, conversion } = await openedFolder([...folders,
    sheet('aggr.csv', 'sample_id,molecule_h5,origin,dose\nHealthy,/data/run1/outs/molecule_info.h5,blood,1250\nTumor,/data/run2/outs/molecule_info.h5,tumor,2500\n')], 0);
  assert.deepEqual(await factsBySample(root, ['sample_id', 'origin', 'dose']), {
    run1: { sample_id: 'Healthy', origin: 'blood', dose: 1250 },
    run2: { sample_id: 'Tumor', origin: 'tumor', dose: 2500 },
  });
  assert.ok(conversion.readAs.endsWith('aggr.csv: sample_id, origin, dose of each sample, by its column molecule_h5 (which calls run1 "/data/run1/outs/molecule_info.h5" and run2 "/data/run2/outs/molecule_info.h5")'));
  // Pasted from a spreadsheet (tabs), 1,250 is one number or another: it stays a word, and that is said.
  const tabs = await openedFolder([...folders, sheet('sheet.txt', 'run\tdose\nrun1\t1,250\nrun2\t2,500\n')], 0);
  assert.deepEqual(await factsBySample(tabs.root, ['dose']), { run1: { dose: '1,250' }, run2: { dose: '2,500' } });
  assert.ok(tabs.conversion.readAs.endsWith('sheet.txt: dose of each sample, by its column run (the numbers of dose ("1,250") can be read in two ways and are kept as words)'));
});

test('a table that names no sample, repeats them, or says two things of one is taken for no more than it says', async () => {
  const folders = [...matrixMarket(D1, 'S1'), ...matrixMarket(D2, 'S2')];
  // A table of the cells, whose column says the sample of each, stays one of cells; a note about files is no table.
  const cells = [...D1.cells.map(cell => `${cell},S1,T`), ...D2.cells.map(cell => `${cell},S2,B`)];
  const both = await openedFolder([...folders, sheet('cells.csv', `barcode,sample,cell_type\n${cells.join('\n')}\n`), sheet('README.txt', 'S1 and S2, two samples\nof one study\n')], 0);
  assert.deepEqual(await factsBySample(both.root, ['cell_type']), { S1: { cell_type: 'T' }, S2: { cell_type: 'B' } });
  assert.ok(both.conversion.readAs.endsWith(FACTS_LATER), 'a cell type is nothing known of the sample');
  // Two rows of a sample that differ in a column, and a column the cells have already.
  const twice = await openedFolder([...folders, sheet('cells.csv', `barcode,sample,treatment\n${cells.join('\n')}\n`),
    sheet('samples.csv', 'sample,lane,treatment,site\nS1,1,x,Berlin\nS1,2,x,Berlin\nS2,1,y,Munich\n')], 0);
  assert.deepEqual(await factsBySample(twice.root, ['treatment', 'lane', 'site']), {
    S1: { treatment: 'T', lane: null, site: 'Berlin' },
    S2: { treatment: 'B', lane: '1', site: 'Munich' },
  });
  assert.ok(twice.conversion.notes.includes('samples.csv says several things of S1 in its column lane, which has no value of it.'));
  assert.ok(twice.conversion.notes.includes('samples.csv: the column treatment was not read: the cells have one of that name.'));
  // Samples called 1, 2 and 3 are named by a column that says so, and by no other of such numbers.
  const numbered = [...matrixMarket(D1, '1'), ...matrixMarket(D2, '2')];
  const clusters = await openedFolder([...numbered, sheet('clusters.csv', 'cluster,size\n1,310\n2,40\n')], 0);
  assert.equal(clusters.root.get('obs').has('size'), false);
  const said = await openedFolder([...numbered, sheet('samples.csv', 'sample,site\n1,Berlin\n2,Munich\n')], 0);
  assert.deepEqual(await factsBySample(said.root, ['site']), { 1: { site: 'Berlin' }, 2: { site: 'Munich' } });
  // One of the samples opened alone takes no sheet.
  const alone = await openedFolder([...folders, sheet('samples.csv', 'sample,site\nS1,Berlin\nS2,Munich\n')], 1);
  assert.equal(alone.root.get('obs').has('site'), false);
});

test('samples that do not belong together are not offered as one dataset, and the question says why', async () => {
  const joined = (...samples) => openedFolder(samples.flatMap(sample => matrixMarket(sample, `${sample.name}/outs/filtered_feature_bc_matrix`)), 0);
  const refusals = [
    ['Not one dataset: samples without a common gene', /D1 names its genes like ENSG00000000001, D2 like ENSMUSG00000000001/, D1, { ...D2, genes: GENES.map(id => id.replace('ENSG', 'ENSMUSG')) }],
    ['Not one dataset: a gene twice in one sample', /The features of D2 name ENSG00000000003 twice/, D1, { ...D2, genes: [GENES[2], GENES[1], GENES[2], GENES[0]] }],
    ['Not one dataset: samples of different kinds', /Only D2 has Antibody Capture features/, D1, { ...D2, types: ['Gene Expression', 'Gene Expression', 'Gene Expression', 'Antibody Capture'] }],
    ['Not one dataset: two files of the same cells', /hold the same cells, so they are not two samples/, D1, { ...D1, name: 'copy' }],
  ];
  for (const [text, says, ...samples] of refusals) {
    const { asked: [{ question, options, preferred, facts }], name } = await joined(...samples);
    assert.deepEqual([question, options.length, preferred, facts.map(fact => [fact.text, fact.tone])], ['study holds 2 samples. Which one should open?', 2, null, [[text, 'warning']]]);
    assert.match(facts[0].detail, says);
    assert.equal(name, `study ${options[0]}`, 'the first answer is one of them');
  }
});

/** A stored AnnData of a sample: `counts` as its X (sparse by cell or by gene, or dense), and what else is given. */
function stored({ cells, genes, rows }, { layout = 'csr', obs = {}, obsm = {}, var: columns = null, extra = {} } = {}) {
  const matrix = (values = rows, how = layout) => {
    if (how === 'dense') return dense(Float32Array.from(values.flat()), [cells.length, genes.length]);
    const lines = how === 'csr' ? values : genes.map((_, g) => values.map(row => row[g]));
    const held = lines.map(line => line.map((value, i) => [i, value]).filter(([, value]) => value !== 0));
    const indptr = Int32Array.from([0, ...held.map((_, i) => held.slice(0, i + 1).reduce((sum, line) => sum + line.length, 0))]);
    return sparse({ format: how, data: Float32Array.from(held.flat(), ([, value]) => value), indices: Int32Array.from(held.flat(), ([i]) => i), indptr, shape: [cells.length, genes.length] });
  };
  return annData({
    obs: stringFrame(cells, obs),
    var: stringFrame(genes.map(id => NAMES[id]), columns ?? { gene_ids: strings(genes) }),
    obsm: mapping(obsm),
    X: matrix(),
    ...(typeof extra === 'function' ? extra(matrix) : extra),
  });
}

/** Stored samples joined as the page joins them, with what was said of them before (`look`). */
async function joinedStores(samples) {
  const opened = [];
  for (const [name, tree] of samples) {
    const { root } = await openStore(tree, { name });
    opened.push({ name, path: `${name}.h5ad`, identity: { name }, link: null, format: ZARR_FORMAT, root: await openedStore(root, {}) });
  }
  const look = await lookAtSamples(opened.map(sample => storeSampleSource(sample, {})));
  const transcoded = await transcodeStoreSamples(opened, { name: 'study', kind: 'AnnData', format: 'h5ad', link: null, read: look.samples }, { memory: true });
  const { root } = await openTranscodedStore(transcoded.store, { name: 'study', layout: 'folder', decodedBudget: new DecodedBudget(1 << 24) });
  return { ...transcoded, look, root: await wholeRoot({ root, matrixStream: transcoded.matrixStream }) };
}

test('stored samples open as one dataset, whichever way each matrix lies, with the layers and columns they have', async () => {
  const twice = rows => rows.map(row => row.map(value => value * 2));
  const counts = sample => matrix => ({ layers: mapping({ counts: matrix(twice(sample.rows)) }) });
  const D3 = { name: 'D3', cells: ['GGGTTTGGGTTTGGGA-1'], genes: D1.genes, rows: [[0, 1, 1, 8]] };
  const { root, conversion, look } = await joinedStores([
    ['D1', stored(D1, { layout: 'csc', extra: counts(D1), obs: { cell_type: categorical([0, 1], ['T', 'B']), leiden: categorical([0, 1], ['0', '1']), age: array([31, 32], { dtype: '<i4' }), batch: strings(['x', 'y']) }, obsm: { X_umap: dense(new Float32Array(4), [2, 2]) } })],
    // Its genes' ids are in a column of another name: told by what it holds.
    ['D2', stored(D2, { extra: counts(D2), var: { Accession: strings(D2.genes) }, obs: { cell_type: categorical([1, 0, -1], ['Mono', 'T']), age: array([40, 41, 42], { dtype: '<i4' }), sample: strings(['p', 'q', 'q']) } })],
    ['D3', stored(D3, { layout: 'dense', extra: counts(D3), obs: { cell_type: categorical([0], ['B']), age: array([50], { dtype: '<i4' }) } })],
  ]);
  const cells = await namesOf(root.get('obs'));
  const kept = ['ENSG00000000001', 'ENSG00000000003', 'ENSG00000000004'];
  const genes = await textOf(root.get('var/gene_ids'));
  assert.deepEqual(genes, kept);
  assert.deepEqual(await valuesOf(root.get('X'), cells, genes), stacked([D1, D2, D3], kept));
  assert.deepEqual(await valuesOf(root.get('layers/counts'), cells, genes), stacked([D1, D2, D3], kept, sample => twice(sample.rows)));
  const said = Object.fromEntries(await Promise.all(['sample', 'cell_type', 'age', 'batch', 'sample_in_file'].map(async key => {
    const values = await textOf(root.get(`obs/${key}`));
    return [key, Object.fromEntries(cells.map((cell, i) => [cell, values[i]]))];
  })));
  const [a, b, c, d, e, f] = [D1, D2, D3].flatMap(sample => sample.cells.map(cell => `${cell}_${sample.name}`));
  assert.deepEqual(said, {
    sample: { [a]: 'D1', [b]: 'D1', [c]: 'D2', [d]: 'D2', [e]: 'D2', [f]: 'D3' },
    cell_type: { [a]: 'T', [b]: 'B', [c]: 'T', [d]: 'Mono', [e]: null, [f]: 'B' },
    age: { [a]: 31, [b]: 32, [c]: 40, [d]: 41, [e]: 42, [f]: 50 },
    batch: { [a]: 'x', [b]: 'y', [c]: null, [d]: null, [e]: null, [f]: null },
    sample_in_file: { [a]: null, [b]: null, [c]: 'p', [d]: 'q', [e]: 'q', [f]: null },
  });
  assert.equal(root.get('obs').has('leiden'), false);
  assert.deepEqual(root.has('obsm') ? root.get('obsm').keys() : [], []);
  assert.deepEqual(conversion.notes.slice(1), [
    "The files' own column sample is kept as sample_in_file.",
    'Not in D2 and D3, whose cells have no value there: the column batch.',
    'Not in D1 and D3, whose cells have no value there: the column sample.',
    'Left out, since each sample was given its own: the embedding X_umap, and the clusters leiden. Compute them on all the cells together.',
  ]);
});

/** Logged as scanpy does it: each cell to 10,000, then log1p. */
const logged = rows => rows.map(row => {
  const total = row.reduce((sum, value) => sum + value, 0);
  return row.map(value => (total === 0 ? 0 : Math.log1p((value / total) * 1e4)));
});
const factsOf = root => storedValueFacts(root.get('X'));

test('counts are joined with counts, wherever each file keeps them, and the question says where', async () => {
  const second = { ...D2, genes: GENES };
  const inRaw = matrix => ({ raw: annData({ X: matrix(second.rows), var: stringFrame(GENES.map(id => NAMES[id]), { gene_ids: strings(GENES) }) }) });
  const inLayer = matrix => ({ layers: mapping({ counts: matrix(second.rows) }) });
  for (const [extra, place] of [[inLayer, 'layer counts of D2'], [inRaw, 'raw of D2']]) {
    const { root, look, conversion } = await joinedStores([['D1', stored(D1)], ['D2', stored({ ...second, rows: logged(second.rows) }, { extra })]]);
    assert.deepEqual(look.differ.map(({ text }) => text), [`Counts: X of D1, ${place}`]);
    assert.match(look.differ[0].detail, /^D1 holds counts, D2 values that are not counts, which cannot be compared\. Every file has its counts, so these are read/);
    assert.deepEqual([look.comparable, look.cells], [true, 5]);
    assert.deepEqual(await valuesOf(root.get('X'), await namesOf(root.get('obs')), GENES), stacked([D1, second], GENES));
    assert.deepEqual([(await factsOf(root)).counts, root.has('layers') ? root.get('layers').keys() : []], [true, []], 'what is logged in one alone is not in the dataset');
    assert.match(conversion.readAs, new RegExp(`; the counts are X of D1, ${place};`));
  }
  // Logged in both, and the counts of each under a name of its own: the layer counts.
  const layer = (name, sample) => ({ extra: matrix => ({ layers: mapping({ [name]: matrix(sample.rows) }) }) });
  const both = await joinedStores([['D1', stored({ ...D1, rows: logged(D1.rows) }, layer('raw_counts', D1))], ['D2', stored({ ...second, rows: logged(second.rows) }, layer('umi', second))]]);
  assert.deepEqual(both.look.differ, []);
  assert.deepEqual(both.root.get('layers').keys(), ['counts']);
  assert.deepEqual(await valuesOf(both.root.get('layers/counts'), await namesOf(both.root.get('obs')), GENES), stacked([D1, second], GENES));
});

test('samples of counts and of other values, where one has no counts, are no default, and the dataset says of itself what they hold', async () => {
  const second = { ...D2, genes: GENES, rows: logged(D2.rows) };
  // So few values show that they are no counts, not that they are a log1p.
  const mixed = [{ samples: ['D1'], holds: 'counts' }, { samples: ['D2'], holds: 'other' }];
  const { root, look, conversion } = await joinedStores([['D1', stored(D1)], ['D2', stored(second)]]);
  assert.deepEqual([look.comparable, look.refused, look.differ.map(({ text, tone }) => [text, tone])], [false, false, [['Not comparable: counts in D1, other values in D2', 'warning']]]);
  assert.equal(conversion.notes[0], 'D1 holds counts, D2 values that are not counts: their genes cannot be compared.');
  assert.deepEqual(await factsOf(root), { counts: false, estimated: false, notLog1p: null, log1p: false, mixed }, 'whatever the first cells hold');
  const note = valuesNote(RAW_VALUES, { counts: false, place: '', mixed });
  assert.deepEqual([note.text, note.tone], ['Values: not of one kind', 'warning']);
  assert.match(note.detail, /^D1 holds counts, D2 values that are not counts\./);
  // In a folder: all of them as one is the last answer, and nobody's default; the store says the same before its matrix is read.
  const text = (rows, sample) => matrixMarket({ ...sample, genes: GENES, rows }, `${sample.name}/outs/filtered_feature_bc_matrix`).map(([path, file]) => [path, file]);
  const files = [...text(D1.rows, D1), ...text(second.rows, D2)];
  const { asked: [asked], root: fromText } = await openedFolder(files, 2);
  assert.deepEqual([asked.options, asked.preferred], [['D1', 'D2', 'Both as one dataset · 5 cells'], null]);
  assert.deepEqual((await factsOf(fromText)).mixed, mixed);
});

test('what a matrix holds is told by its first values', async () => {
  const rows = Array.from({ length: 16 }, (_, cell) => Array.from({ length: 40 }, (_, gene) => ((cell * 7 + gene * gene * 3) % 11) * ((gene + cell) % 3)));
  const kindOf = values => firstValuesKind(Float32Array.from(values.flat()), at => Math.floor(at / 40));
  const scaled = rows.map(row => row.map(value => value - 3));
  assert.deepEqual(await Promise.all([rows, logged(rows), scaled, rows.map(row => row.map(() => 0))].map(kindOf)), ['counts', 'log1p', 'scaled', null]);
  // Whole ones say how far they reach past 1, which shows that they are no log1p.
  assert.deepEqual(firstValuesAttribute(Float32Array.of(1, 3, 2, 0), at => at), { cellucid_first_values: { whole: true, smallest: 0, largest: 3, past_one: 3 } });
});

test('what only some files have is said before they are joined: a raw, columns under two names, their own maps and clusters', async () => {
  const second = { ...D2, genes: GENES };
  const raw = matrix => ({ raw: annData({ X: matrix(second.rows), var: stringFrame(GENES.map(id => NAMES[id]), { gene_ids: strings(GENES) }) }) });
  const { look, root, conversion } = await joinedStores([
    ['D1', stored(D1, { obs: { cell_type: strings(['T', 'B']) } })],
    ['D2', stored(second, { extra: raw, obs: { celltype: strings(['T', 'B', 'B']), leiden: categorical([0, 1, 1], ['0', '1']) }, obsm: { X_umap: dense(new Float32Array(6), [3, 2]) } })],
  ]);
  assert.deepEqual(look.differ.map(({ text }) => text), ['Left out: raw of D2', 'Not in both: cell_type, celltype', "Left out: each one's X_umap, leiden"]);
  assert.equal(look.differ[1].detail, 'Not in D2, whose cells have no value there: the column cell_type. Not in D1, whose cells have no value there: the column celltype.');
  assert.deepEqual([root.get('obs').has('cell_type'), root.get('obs').has('celltype')], [true, true], 'two names stay two columns');
  // The dataset says the same once it is open.
  for (const { detail } of look.differ) assert.equal(detail.split(/(?<=\.) (?=Not in )/).every(sentence => conversion.notes.includes(sentence)), true, detail);
});

test('a folder that holds Zarr stores, and is none, names them', async () => {
  const store = name => [`${name}/.zgroup`, `${name}/obs/.zgroup`].map(path => [path, new File(['{}'], '.zgroup')]);
  const opened = files => openDatasetStore({ source: { files: new Map(files), rootName: 'study' } }, { decodedChunkCacheBytes: 1 << 24, transcoding: { memory: true } });
  await assert.rejects(opened([...store('control.zarr'), ['treated.h5ad', new File(['x'], 'treated.h5ad')]]),
    { code: 'folder-of-stores', message: 'study is not a Zarr store: it holds control.zarr, which is one. Choose that folder with Open… › Folder…, or drop it alone.' });
  await assert.rejects(opened([...store('control.zarr'), ...store('treated.zarr')]),
    { code: 'folder-of-stores', message: 'study is not a Zarr store: it holds control.zarr, treated.zarr, each a store of its own. Choose one of these folders with Open… › Folder…, or drop it alone.' });
});

test('a file that opens on its own beside a matrix is one more answer', async () => {
  const beside = ['study/D1/matrix.mtx', 'study/D1/barcodes.tsv', 'study/reference.h5ad', 'study/old/object.rds', 'study/.hidden.h5ad', 'study/notes.txt', 'study/D1.h5seurat'];
  assert.deepEqual(filesBeside(beside, 'mtx'), ['study/old/object.rds', 'study/reference.h5ad']);
  // What Cell Ranger writes beside its matrix is the same matrix, or none.
  const outs = ['filtered_feature_bc_matrix/matrix.mtx.gz', 'filtered_feature_bc_matrix.h5', 'raw_feature_bc_matrix.h5', 'molecule_info.h5', 'analysis/analysis.h5', 'cloupe.cloupe'].map(name => `outs/${name}`);
  assert.deepEqual([filesBeside(outs, 'mtx'), filesBeside(outs, 'tenx-outs'), filesBeside(['cells.zarr/x.h5ad'], 'zarr')], [[], [], []]);
  assert.deepEqual(filesBeside([...outs, 'outs/cellbender_matrix.h5'], 'mtx'), ['outs/cellbender_matrix.h5']);
  // Asked for a single matrix too, which opens unasked where nothing lies beside it.
  const [[, h5]] = await tenxFiles('v3-gex.h5');
  const file = ['gex_matrix.h5', new File([h5], 'gex_matrix.h5')];
  const one = matrixMarket(D1, 'D1');
  const opened = await openedFolder([...one, file], 1);
  assert.deepEqual(opened.asked, [{ question: 'study holds D1/matrix.mtx and gex_matrix.h5. Which one should open?', options: ['D1/matrix.mtx', 'gex_matrix.h5'], preferred: null, facts: [] }]);
  assert.equal(opened.format, 'tenx-h5');
  assert.deepEqual((await openedFolder([...one, file], 0)).format, 'mtx');
  // As many molecules as a cell holds: of a few, its rows would be asked about as droplets.
  const cells = matrixMarket({ ...D1, rows: D1.rows.map(row => row.map(count => 1000 * count)) }, 'D1');
  assert.deepEqual((await openedFolder(cells, 0)).asked, []);
});

test("a raw of more genes than X is every sample's matrix, and one of the same genes is a layer", async () => {
  const raw = rows => matrix => ({ raw: annData({ X: matrix(rows), var: stringFrame(GENES.map(id => NAMES[id]), { gene_ids: strings(GENES) }) }) });
  const second = { ...D2, genes: GENES };
  const same = await joinedStores([['D1', stored(D1, { extra: raw([[1, 1, 1, 1], [0, 0, 0, 2]]) })], ['D2', stored(second, { extra: raw(D2.rows) })]]);
  const cells = await namesOf(same.root.get('obs'));
  assert.deepEqual(await valuesOf(same.root.get('X'), cells, GENES), stacked([D1, second], GENES));
  assert.deepEqual(await valuesOf(same.root.get('layers/raw'), cells, GENES), stacked([{ ...D1, rows: [[1, 1, 1, 1], [0, 0, 0, 2]] }, second], GENES));

  // X of the genes that vary, which are others in each sample: what they share is in raw.
  const few = (sample, at) => {
    const tree = stored({ ...sample, genes: at.map(g => GENES[g]), rows: sample.rows.map(row => at.map(g => row[g])) });
    const whole = stored(sample);
    tree.children.raw = annData({ X: whole.children.X, var: whole.children.var });
    return tree;
  };
  const wider = await joinedStores([['D1', few(D1, [0, 1])], ['D2', few(second, [2, 3])]]);
  assert.deepEqual(await valuesOf(wider.root.get('X'), await namesOf(wider.root.get('obs')), GENES), stacked([D1, second], GENES));
  assert.match(wider.conversion.notes[0], /^The matrix is each sample's raw, of all its genes: X holds only some of them in D1 and D2\./);
});

test('columns of several samples: numbers stay numbers, answers stay answers, and what is missing is no value', () => {
  const numbers = (...values) => ({ kind: 'numbers', values: Int32Array.from(values) });
  assert.deepEqual(stackedColumn([numbers(1, 2), numbers(3)], [2, 1]), { kind: 'numbers', values: Int32Array.of(1, 2, 3) });
  assert.deepEqual(stackedColumn([numbers(1, 2), null], [2, 1]), { kind: 'numbers', values: Float64Array.of(1, 2, NaN) });
  const answers = { kind: 'booleans', values: Uint8Array.of(1, 0) };
  assert.deepEqual(stackedColumn([answers, answers], [2, 2]), { kind: 'booleans', values: Uint8Array.of(1, 0, 1, 0) });
  assert.deepEqual(stackedColumn([answers, null], [2, 1]), { kind: 'nullable-boolean', values: Uint8Array.of(1, 0, 0), mask: Uint8Array.of(0, 0, 1) });
  const stage = (codes, categories, ordered = true) => ({ kind: 'categorical', codes: Int8Array.from(codes), categories, ordered });
  assert.deepEqual(stackedColumn([stage([1, 0], ['young', 'old']), stage([0], ['young', 'old'])], [2, 1]), stage([1, 0, 0], ['young', 'old']), 'an order all of them have is kept');
  assert.deepEqual(stackedColumn([numbers(1), stage([0], ['a'])], [1, 1]), stage([0, 1], ['1', 'a'], false), 'numbers beside text are text');
});

test('where a sample\'s genes are among the joined ones is kept as runs and comes back the same', () => {
  for (const genes of [null, Int32Array.of(), Int32Array.of(0, 1, 2, -1, -1, 5, 6, 3, -1, 4), Int32Array.of(-1, 0)]) assert.deepEqual(genesOfRuns(geneRuns(genes)), genes);
  assert.deepEqual(geneRuns(Int32Array.of(0, 1, 2, -1, -1, 5)), [[0, 3], [-1, 2], [5, 1]]);
});

test('a folder of files that open alone is a folder of samples: one format, the cells called before the droplets', () => {
  const geo = ['GSM1_A_filtered_feature_bc_matrix.h5', 'GSM1_A_raw_feature_bc_matrix.h5', 'GSM1_A_molecule_info.h5', 'GSM2_B_filtered_feature_bc_matrix.h5', 'GSM3_C_raw_feature_bc_matrix.h5'].map(name => `series/${name}`);
  assert.equal(folderFormatOfPaths(geo), null);
  assert.deepEqual(sampleFilesOf(geo), { format: 'tenx-h5', paths: [geo[0], geo[3]], rawOnly: ['series/GSM3_C_filtered_feature_bc_matrix.h5'] });
  assert.deepEqual(sampleFilesOf(['s/b.h5ad', 's/a.h5ad', 's/notes.txt', 's/.c.h5ad']), { format: 'h5ad', paths: ['s/a.h5ad', 's/b.h5ad'], rawOnly: [] });
  assert.equal(sampleFilesOf(['s/a.h5ad', 's/b.loom']), null, 'two formats are no samples of one study');
  assert.equal(sampleFilesOf(['s/a.h5ad']), null);
  assert.equal(sampleFilesOf(['s/a.rds', 's/b.rds']), null);
});

/** Cell Ranger's own files of the corpus, as a folder lists them. */
async function tenxFiles(...names) {
  const archive = await openZipArchive(createByteReader(blobByteSource(new Blob([readFileSync(new URL('./fixtures/tenx/tenx.zip', import.meta.url))]))), { name: 'tenx.zip' });
  return Promise.all(names.map(async name => [name, new File([(await archive.entry(name).read()).slice()], name, { lastModified: 1 })]));
}

test('10x files side by side in a folder are asked about, and one of them opens as that file', async () => {
  const files = await tenxFiles('v3-gex.h5', 'v3-citeseq.h5');
  const alone = await openedFolder(files, 1);
  assert.deepEqual(alone.asked[0].options, ['v3-citeseq', 'v3-gex']);
  assert.deepEqual([alone.format, alone.name, alone.samples ?? 1], ['tenx-h5', 'study v3-gex', 1]);
  assert.match(alone.asked[0].facts[0].detail, /Only v3-citeseq has Antibody Capture features|v3-gex has no Antibody Capture/);
});

test('the matrix of an aggregated run says whose each cell is, with what the sheet it was given says of each run', async () => {
  // As `cellranger aggr` writes it: the runs in the order of the number after each barcode, one of them of two wells.
  const barcodes = ['AAACCCAAGAAACACT-1', 'AAACCCAAGAAACACT-2', 'AAACCCAAGAAACCAT-3', 'TTTGTTGTCTTTACAC-2'];
  const matrix = (libraries, cells = barcodes) => openStore(group({
    matrix: group({
      barcodes: strings(cells), data: array([1, 2, 3, 4], { dtype: '<i4' }), indices: array([0, 1, 0, 1], { dtype: '<i8' }), indptr: array([0, 1, 2, 3, 4], { dtype: '<i8' }), shape: array([2, 4], { dtype: '<i4' }),
      features: group({ id: strings(GENES.slice(0, 2)), name: strings(['CD3D', 'MS4A1']), feature_type: strings(['Gene Expression', 'Gene Expression']) }),
    }),
  }, { filetype: 'matrix', library_ids: libraries, original_gem_groups: [1, 1, 2] })).then(({ root }) => root);
  const csv = 'sample_id,molecule_h5,condition,age\nTumor,/data/t/outs/molecule_info.h5,sick,63\nHealthy,/data/h/outs/molecule_info.h5,well,41\n';
  const files = new Map([sheet('aggregation.csv', csv), sheet('web_summary.html', '<p>Healthy</p>')]);
  const inFolder = root => TENX_OUTS_VIEW.view(root, { name: 'outs', files, base: 'count/', readerOf: file => createByteReader(blobByteSource(file)), decodedBudget: new DecodedBudget(1 << 20) });
  const view = await inFolder(await matrix(['Healthy', 'Tumor', 'Healthy']));
  const obs = view.get('obs');
  assert.deepEqual(await Promise.all(['sample', 'condition', 'age'].map(name => textOf(obs.get(name)))), [
    ['Healthy', 'Tumor', 'Healthy', 'Tumor'], ['well', 'sick', 'well', 'sick'], [41, 63, 41, 63],
  ]);
  assert.deepEqual([obs.has('molecule_h5'), view.notes], [false, []]);
  // The file alone names the runs; a run of one sample, or cells numbered past its libraries, says nothing of them.
  const samplesOfFile = async root => { const alone = (await tenxView(root, { name: 'a.h5' })).get('obs'); return alone.has('sample') ? textOf(alone.get('sample')) : null; };
  assert.deepEqual(await samplesOfFile(await matrix(['Healthy', 'Tumor', 'Healthy'])), ['Healthy', 'Tumor', 'Healthy', 'Tumor']);
  assert.equal(await samplesOfFile(await matrix(['Healthy', 'Healthy', 'Healthy'])), null);
  assert.equal(await samplesOfFile(await matrix(['Healthy', 'Tumor'])), null);
});

test('files of samples side by side take the sheet beside them, named by a word of each file', async () => {
  const stored = readFileSync(new URL('./fixtures/subsample/csr-contiguous-latest.h5ad', import.meta.url));
  // Two samples of the same genes: the cells of the second are named otherwise, in as many letters.
  const other = Buffer.from(stored.toString('latin1').replace(/cell(?=-\d)/g, 'kell'), 'latin1');
  const files = [['GSM11_young.h5ad', stored], ['GSM12_old.h5ad', other]].map(([name, bytes]) => [name, new File([bytes], name, { lastModified: 1 })]);
  const { root } = await openedFolder([...files, sheet('GSE1_samples.tsv', 'accession\tage\tsex\nGSM11\t3\tf\nGSM12\t24\tm\n')], 0);
  const facts = await factsBySample(root, ['age', 'sex']);
  assert.deepEqual(Object.values(facts), [{ age: 3, sex: 'f' }, { age: 24, sex: 'm' }]);
});

test('of many files, the one that cannot be read is named', async () => {
  const [good] = await tenxFiles('v3-gex.h5');
  const files = [good, ['donor2.h5', new File(['not HDF5'], 'donor2.h5', { lastModified: 1 })]];
  await assert.rejects(openedFolder(files, 0), error => error.code === 'file-not-hdf5' && /^donor2\.h5: /.test(error.message));
});

test('nothing advises to find an embedding for samples read as one: it is computed on all of them', () => {
  assert.notEqual(embeddingHintOf({ format: 'tenx-h5' }), null);
  assert.equal(embeddingHintOf({ format: 'tenx-h5', samples: 3 }), null);
});
