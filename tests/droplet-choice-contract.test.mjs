/**
 * Which droplets of a file of every droplet are opened
 * (`data/anndata/droplet-choice.js`): the person is asked, of a matrix whose
 * values say it is one, however it is stored, how many molecules an opened
 * droplet has at least; what opens is a dataset of those droplets, every
 * value of it the file's own; and the choice is made once, whatever is read
 * again. And which files of a folder hold the droplets beside a matrix
 * (`data/raw-droplets-files.js`).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import './helpers/anndata-reader-in-process.mjs';
import { chosenDroplets, dropletLevels } from '../assets/js/data/anndata/droplet-choice.js';
import { holdsEveryDroplet, storedDroplets } from '../assets/js/data/anndata/droplets.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { AnnDataReaderClient } from '../assets/js/data/anndata-reader-client.js';
import { TENX_H5_FORMAT, isOfSlide, tenxView } from '../assets/js/data/anndata/views/tenx-h5.js';
import { valueArray, viewGroup } from '../assets/js/data/anndata/views/view-nodes.js';
import { rawDropletsAmong, rawDropletsBeside } from '../assets/js/data/raw-droplets-files.js';
import { fileBeside } from '../assets/js/app/analysis/shared/beside-file.js';
import { ReadActivity } from '../assets/js/formats/io/activity.js';
import { numericDtype, stringDtype } from '../assets/js/formats/store.js';
import { copyToMemory, openCopy } from './helpers/anndata-copy.mjs';
import { pickedDisk, readPass } from './helpers/dataset-folder.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/compute/droplets/', import.meta.url));
const OUTS = `${FIXTURES}outs/`;
const RAW = 'raw_feature_bc_matrix.h5';
const fileOf = name => new File([readFileSync(`${OUTS}${name}`)], name, { lastModified: 1_700_000_000_000 });
const raw = () => fileOf(RAW);
const cells = () => fileOf('filtered_feature_bc_matrix.h5');
/** A matrix of the fixture as its folder of three text files. */
const textFolder = name => ({ files: new Map(['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'].map(file => [file, fileOf(`${name}/${file}`)])), rootName: name });
const CACHE_BYTES = 1 << 24;

/** Someone to ask who answers `answer` each time, and what they were asked. */
function someone(answer) {
  const asked = [];
  return { asked, choose: async question => (asked.push(question), answer) };
}

/** A file or folder opened as the reader worker opens it: read by an `AnnDataReader` on every cell, or a share of them. */
async function readerOf(source, { choose = null, droplets = null, cellSubset = null, createActivity = null } = {}) {
  const opened = await openDatasetStore({ source: source instanceof File ? { file: source } : source, droplets }, { decodedChunkCacheBytes: CACHE_BYTES, transcoding: { ...(choose === null ? {} : { choose }), ...(createActivity === null ? {} : { createActivity }) } });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, decodedChunkBytes: CACHE_BYTES, link: opened.link, cellSubset });
  return { opened, reader };
}

/** Every gene of a matrix, on the cells open. */
async function genesOf(reader, element = 'X') {
  const { index } = await reader.readVarNames(element === 'X' ? 'X' : element.slice(0, -2), null);
  const columns = await reader.getMatrixColumns(element, index.map((_, gene) => gene));
  return { names: [...index], columns: columns.map(column => [...column]) };
}

test('a raw Cell Ranger file asks how many molecules a droplet has at least, counts the droplets that have as many, and opens those as a dataset of their own, every count the file’s', async () => {
  const { asked, choose } = someone({ amount: 500 });
  const { opened, reader } = await readerOf(raw(), { choose });
  assert.equal(asked.length, 1);
  const [{ question, options, amount }] = asked;
  assert.equal(question, 'It holds 4,748 droplets, most of them empty. Which ones should open?');
  assert.deepEqual([options, amount.value], [['Open all 4,748'], 500]);
  assert.deepEqual(opened.droplets, { atLeast: 500, kept: 240, of: 4748 });

  // The counts said beside the number are those of the file.
  const everything = await readerOf(raw(), { droplets: 'every' });
  const whole = await genesOf(everything.reader);
  const molecules = Array.from({ length: 4748 }, (_, droplet) => whole.columns.reduce((sum, column) => sum + column[droplet], 0));
  assert.deepEqual([...amount.levels], [...new Set(molecules)].sort((a, b) => a - b));
  assert.deepEqual([...amount.held], [...amount.levels].map(level => molecules.filter(count => count >= level).length));

  // The droplets that hold a cell, in the file's order: what Cell Ranger's own file of the cells holds.
  const filtered = await readerOf(cells());
  const place = new Map((await reader.readObsNames()).map((name, row) => [name, row]));
  const inFiltered = await filtered.reader.readObsNames();
  assert.deepEqual([reader.nObs, [...place.keys()].sort()], [240, [...inFiltered].sort()]);
  const [some, theirs] = [await genesOf(reader), await genesOf(filtered.reader)];
  assert.deepEqual(some.names, theirs.names);
  theirs.columns.forEach((column, gene) => column.forEach((value, cell) => assert.equal(some.columns[gene][place.get(inFiltered[cell])], value)));

  // A share of them is read as of any dataset.
  const kept = Uint32Array.from({ length: 240 }, (_, cell) => cell).filter(cell => cell % 5 !== 2);
  const share = await readerOf(raw(), { droplets: 500, cellSubset: { mode: 'kept', kept, spec: { method: 'uniform', nObs: 240, k: kept.length, seed: 3 } } });
  const order = share.reader.cellSubset.openOrder ?? kept;
  (await genesOf(share.reader)).columns.forEach((column, gene) => assert.deepEqual(column, [...order].map(cell => some.columns[gene][cell])));
  for (const each of [reader, everything.reader, filtered.reader, share.reader]) each.close();
});

test('a raw matrix asks the same however it is stored: a folder of three text files, an AnnData file by cell or by gene or of an older layout, a loom file; and what opens of it is the same', async () => {
  const filtered = await readerOf(cells());
  const theirs = await genesOf(filtered.reader);
  const inFiltered = await filtered.reader.readObsNames();
  const first = someone({ amount: 500 });
  (await readerOf(raw(), { choose: first.choose })).reader.close();
  const ofFile = name => new File([readFileSync(`${FIXTURES}${name}`)], name, { lastModified: 1 });
  const forms = [
    { source: textFolder('raw_feature_bc_matrix'), of: 4748, kept: 240, before: '' },
    { source: ofFile('by-gene.h5ad'), of: 1248, kept: 240, before: 'S1_' },
    { source: ofFile('one-capture.loom'), of: 1248, kept: 240, before: 'S1_' },
    { source: ofFile('anndata-0.6.h5ad'), of: 1248, kept: 240, before: 'S1_' },
    { source: ofFile('two-captures.h5ad'), of: 2496, kept: 480, before: 'S1_' },
  ];
  for (const { source, of, kept, before } of forms) {
    const what = source.rootName ?? source.name;
    const { asked, choose } = someone({ amount: 500 });
    const { opened, reader } = await readerOf(source, { choose });
    assert.deepEqual([asked.length, opened.droplets], [1, { atLeast: 500, kept, of }], what);
    if (of === 4748) assert.deepEqual([asked[0].question, [...asked[0].amount.levels], [...asked[0].amount.held]], [first.asked[0].question, [...first.asked[0].amount.levels], [...first.asked[0].amount.held]]);
    const place = new Map((await reader.readObsNames()).map((name, row) => [name, row]));
    const some = await genesOf(reader);
    assert.deepEqual([reader.nObs, some.names], [kept, theirs.names], what);
    theirs.columns.forEach((column, gene) => column.forEach((value, cell) => assert.equal(some.columns[gene][place.get(`${before}${inFiltered[cell]}`)], value, `${what}: gene ${gene} of ${inFiltered[cell]}`)));
    // A computation's pass, a share of the droplets and a copy of the dataset hold their values and no other droplet's.
    const { majors, blocks } = await readPass(reader, null);
    const byGene = majors.majorEntries.length === some.names.length;
    const sums = new Array(byGene ? kept : some.names.length).fill(0);
    for (const { head, minor, val } of blocks) for (let entry = 0; entry < head[2]; entry++) sums[minor[entry]] += val[entry];
    assert.deepEqual(sums, byGene ? sums.map((_, cell) => some.columns.reduce((sum, column) => sum + column[cell], 0)) : some.columns.map(column => column.reduce((sum, value) => sum + value, 0)), `${what}: a pass`);
    const cellsOfShare = Uint32Array.from({ length: kept }, (_, cell) => cell).filter(cell => cell % 5 !== 2);
    const share = await readerOf(source, { droplets: 500, cellSubset: { mode: 'kept', kept: cellsOfShare, spec: { method: 'uniform', nObs: kept, k: cellsOfShare.length, seed: 3 } } });
    const inShare = await share.reader.readObsNames();
    assert.deepEqual([share.reader.nObs, (await genesOf(share.reader)).columns], [cellsOfShare.length, some.columns.map(column => inShare.map(name => column[place.get(name)]))], `${what}: a share`);
    const copy = await openCopy((await copyToMemory(opened.root)).bytes);
    const copied = new AnnDataReader();
    await copied.open(copy.root, { format: copy.readerFormat, name: 'copy', decodedChunkBytes: CACHE_BYTES, link: null });
    const inCopy = await copied.readObsNames();
    assert.deepEqual([inCopy.length, (await genesOf(copied)).columns], [kept, some.columns.map(column => inCopy.map(name => column[place.get(name)]))], `${what}: a copy`);
    for (const each of [share.reader, copied]) each.close();
    // The files they were chosen from are at hand for the computation that reads the others.
    assert.deepEqual(opened.rawDroplets, { name: what, paths: source instanceof File ? null : [...source.files.keys()] });
    const every = await readerOf(source, { choose: () => assert.fail('asked'), droplets: 'every' });
    assert.deepEqual([every.reader.nObs, every.opened.droplets, every.opened.rawDroplets ?? null], [of, null, null], what);
    for (const each of [reader, every.reader]) each.close();
  }
  filtered.reader.close();

  // STARsolo's raw folder has several matrices of the same droplets: the others open as layers of the droplets chosen.
  const starsolo = textFolder('raw_feature_bc_matrix');
  const [comments, size, ...lines] = gunzipSync(readFileSync(`${OUTS}raw_feature_bc_matrix/matrix.mtx.gz`)).toString().trimEnd().split(/\n(?!%)/);
  const twice = lines.map(line => line.replace(/\d+$/, count => String(2 * Number(count))));
  starsolo.files.set('UniqueAndMult-EM.mtx', new File([[comments, size, ...twice, ''].join('\n')], 'UniqueAndMult-EM.mtx', { lastModified: 1 }));
  const { choose } = someone({ amount: 500 });
  const { opened, reader } = await readerOf(starsolo, { choose });
  assert.deepEqual(opened.droplets, { atLeast: 500, kept: 240, of: 4748 });
  const [layer] = [...opened.root.get('layers').keys()];
  const own = await genesOf(reader);
  const other = await reader.getMatrixColumns(`layers/${layer}`, own.names.map((_, gene) => gene));
  assert.deepEqual(other.map(column => [...column]), own.columns.map(column => column.map(count => 2 * count)));
  reader.close();
});

test('every droplet opens where a person says so or nobody can be asked, and a file of cells is never asked about', async () => {
  const all = someone(0);
  const chosen = await readerOf(raw(), { choose: all.choose });
  assert.deepEqual([all.asked.length, chosen.reader.nObs, chosen.opened.droplets], [1, 4748, { atLeast: null, kept: 4748, of: 4748 }]);

  // With no one to ask, or the choice made, the counts are not even read.
  const activities = [];
  const createActivity = said => (activities.push(said.kind), null);
  const nobody = await readerOf(raw(), { createActivity });
  const every = await readerOf(raw(), { droplets: 'every', createActivity, choose: () => assert.fail('asked') });
  assert.deepEqual([nobody.reader.nObs, every.reader.nObs, activities], [4748, 4748, []]);
  assert.deepEqual([nobody.opened.droplets, every.opened.droplets], [null, null]);

  // A read of text says at once what it reads, no more and no less, whether droplets were chosen, all of them, or none asked about.
  for (const [folder, choose] of [['raw_feature_bc_matrix', async () => ({ amount: 500 })], ['raw_feature_bc_matrix', async () => 0], ['filtered_feature_bc_matrix', () => assert.fail('asked')]]) {
    const reads = [];
    const text = await readerOf(textFolder(folder), { choose, createActivity: said => (reads.push(new ReadActivity(said)), reads.at(-1)) });
    for (const { kind, bytesExpected, bytesFetched } of reads) assert.equal(bytesExpected, bytesFetched, `${folder}: ${kind}`);
    assert.ok(reads.some(({ kind }) => kind === 'transcode'));
    text.reader.close();
  }

  const filtered = await readerOf(cells(), { createActivity, choose: () => assert.fail('asked') });
  assert.deepEqual([filtered.reader.nObs, filtered.opened.droplets], [240, null]);
  const filteredText = await readerOf(textFolder('filtered_feature_bc_matrix'), { createActivity, choose: () => assert.fail('asked') });
  assert.deepEqual([filteredText.reader.nObs, filteredText.opened.droplets], [240, null]);
  // What is kept of some droplets is never taken for the file's, nor for that of others.
  const some = await readerOf(raw(), { droplets: 500 });
  assert.deepEqual([some.opened.identity, every.opened.identity], [{ ...every.opened.identity, dropletsOf: 500 }, chosen.opened.identity]);
  for (const { reader } of [chosen, nobody, every, filtered, filteredText, some]) reader.close();
});

/** A Cell Ranger file held in memory: `counts[droplet][feature]`, by feature type in stored order. */
function tenxOf(counts, types, names = counts.map((_, droplet) => `${[...droplet.toString(4).padStart(16, '0')].map(digit => 'ACGT'[digit]).join('')}-1`)) {
  const text = (path, values) => valueArray({ path, dtype: stringDtype({ variable: true, encoding: 'utf-8' }), shape: [values.length], values });
  const numbers = (path, values, kind) => valueArray({ path, dtype: numericDtype(kind, 4), shape: [values.length], values });
  const group = (path, children) => viewGroup({ path, attrs: {}, children: new Map(Object.entries(children).map(([key, node]) => [key, () => node])) });
  const entries = counts.map(row => row.flatMap((count, feature) => (count === 0 ? [] : [[feature, count]])));
  const indptr = Int32Array.from([0, ...entries.map((_, droplet) => entries.slice(0, droplet + 1).flat().length)]);
  const features = types.map((_, feature) => `f${feature}`);
  return group('/', {
    matrix: group('/matrix', {
      barcodes: text('/matrix/barcodes', names),
      data: numbers('/matrix/data', Int32Array.from(entries.flat(), entry => entry[1]), 'int'),
      indices: numbers('/matrix/indices', Int32Array.from(entries.flat(), entry => entry[0]), 'int'),
      indptr: numbers('/matrix/indptr', indptr, 'int'),
      features: group('/matrix/features', { id: text('/matrix/features/id', features), name: text('/matrix/features/name', features), feature_type: text('/matrix/features/feature_type', types) }),
    }),
  });
}

test('of a file that measured proteins too, a droplet is told by the molecules of its genes, and its proteins open with it', async () => {
  const types = ['Gene Expression', 'Gene Expression', 'Gene Expression', 'Antibody Capture', 'Antibody Capture'];
  // Every droplet holds antibody that floats in the soup; three hold a cell.
  const counts = Array.from({ length: 40 }, (_, droplet) => (droplet % 13 === 5 ? [300 + droplet, 0, 250, 40, 700] : [droplet % 3, 1, 0, 400, 200 + droplet]));
  const root = await tenxView(tenxOf(counts, types), { name: RAW });
  const { asked, choose } = someone({ amount: 500 });
  const opened = await chosenDroplets(root, { name: RAW, format: TENX_H5_FORMAT, ofSlide: false, choice: null, choose, mergeGapBytes: () => 0 });
  assert.deepEqual([asked.length, opened.droplets], [1, { atLeast: 500, kept: 3, of: 40 }]);
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: TENX_H5_FORMAT, name: RAW, decodedChunkBytes: CACHE_BYTES });
  const rows = [5, 18, 31].map(droplet => counts[droplet]);
  assert.deepEqual((await genesOf(reader)).columns, [0, 1, 2].map(gene => rows.map(row => row[gene])));
  assert.deepEqual((await genesOf(reader, 'mod/Antibody Capture/X')).columns, [3, 4].map(protein => rows.map(row => row[protein])));
  reader.close();
});

test('rows that are named by no barcode, or most of which hold a cell, or whose values are no counts, are never asked about', async () => {
  const types = ['Gene Expression', 'Gene Expression'];
  const mostlyEmpty = Array.from({ length: 30 }, (_, droplet) => (droplet < 4 ? [900, 20] : [droplet % 2, 1]));
  const askedOf = async (counts, names) => {
    const { asked, choose } = someone(0);
    const chosen = await chosenDroplets(await tenxView(tenxOf(counts, types, names), { name: RAW }), { name: RAW, format: TENX_H5_FORMAT, ofSlide: false, choice: null, choose, mergeGapBytes: () => 0 });
    assert.equal(chosen === null, asked.length === 0);
    return asked.length;
  };
  assert.equal(await askedOf(mostlyEmpty), 1);
  assert.equal(await askedOf(mostlyEmpty, mostlyEmpty.map((_, bin) => `s_002um_00000_${String(bin).padStart(5, '0')}-1`)), 0, 'the bins of a slide');
  assert.equal(await askedOf(mostlyEmpty.map((row, droplet) => (droplet < 16 ? [900, 20] : row))), 0, 'more cells than empty droplets');
  assert.equal(await askedOf(mostlyEmpty.map(row => row.map(count => count * -1))), 0, 'no counts');
  // Spots under no tissue hold few molecules too, and their names are barcodes: the file says it is of a slide.
  const madeBy = attrs => viewGroup({ path: '/', attrs, children: new Map() });
  assert.deepEqual(["Spatial 3' v1", 'Visium V4 Slide - FFPE v2', "Single Cell 3' v3"].map(chemistry => isOfSlide(madeBy({ chemistry_description: chemistry }))), [true, true, false]);
  assert.equal(isOfSlide(madeBy({})), false);
  // Rows that lie somewhere are cells or spots, however little they hold.
  const root = await tenxView(tenxOf(mostlyEmpty, types), { name: RAW });
  const matrixOf = extra => storedDroplets(viewGroup({ path: '/', attrs: root.attrs, children: new Map([...root.keys().map(key => [key, () => root.get(key)]), ...extra]) }), { name: RAW, format: TENX_H5_FORMAT });
  const obsm = of => () => viewGroup({ path: '/obsm', attrs: {}, children: new Map([[of, () => null]]) });
  for (const [extra, may] of [[[], true], [[['obsm', obsm('X_umap')]], false], [[['obsm', obsm('spatial')]], false]]) assert.equal(await (await matrixOf(extra)).mayHoldEveryDroplet(), may);
});

test('rows are every droplet of a capture by what they hold: most next to nothing, and enough of those that hold anything too', () => {
  const of = (...parts) => Uint32Array.from(parts.flatMap(([rows, molecules]) => new Array(rows).fill(molecules)));
  assert.equal(holdsEveryDroplet(of([700, 0], [250, 4], [30, 60], [20, 5000])), true, 'a capture');
  assert.equal(holdsEveryDroplet(of([450, 4], [50, 60], [500, 5000])), false, 'as many cells as empty droplets');
  assert.equal(holdsEveryDroplet(of([800, 0], [200, 5000])), false, 'cells whose counts were left out');
  assert.equal(holdsEveryDroplet(of([600, 40], [400, 5000])), false, 'cells of few genes');
  assert.equal(holdsEveryDroplet(of([10, 0])), false, 'nothing at all');
});

test('a slide\'s files open as they are: its raw file whole, unasked, and its folder without a raw file for Ambient RNA to read by itself', async t => {
  const { files, rootName } = pickedDisk(OUTS.slice(0, -1));
  // The same files as Space Ranger names what made them, in as many letters.
  const ofSlide = file => {
    const bytes = readFileSync(`${OUTS}${file.name}`);
    const [says, slide] = ["Single Cell 3' v3", 'Visium Spatial V1'];
    bytes.write(slide, bytes.indexOf(says), 'latin1');
    return new File([bytes], file.name, { lastModified: file.lastModified });
  };
  const slide = new Map([...files].map(([path, file]) => [path, path.endsWith('_feature_bc_matrix.h5') ? ofSlide(file) : file]));
  const { asked, choose } = someone({ amount: 500 });
  // Its text files name nothing that made them: where its spots lie is a file beside them.
  const textOf = held => new Map([...held].filter(([path]) => !path.endsWith('.h5')));
  const places = new Map([['spatial/tissue_positions_list.csv', new File([''], 'tissue_positions_list.csv')]]);
  for (const [opened, beside] of [[files, RAW], [slide, null], [textOf(files), 'raw_feature_bc_matrix'], [new Map([...textOf(files), ...places]), null]]) {
    const client = new AnnDataReaderClient();
    t.after(() => client.close());
    await client.open({ files: opened, rootName }, { choose });
    assert.equal(client.nObs, 240);
    const found = fileBeside(client, 'droplets');
    assert.equal(found?.name ?? null, beside);
    assert.equal(fileBeside(client, 'droplets'), found, 'the same one each time: it is read once');
    if (beside === RAW) assert.equal(found.source.file, opened.get(RAW));
    else if (beside !== null) assert.deepEqual([...found.source.files.keys()].sort(), ['barcodes.tsv.gz', 'features.tsv.gz', 'matrix.mtx.gz'].map(name => `${beside}/${name}`));
  }
  const { reader } = await readerOf(slide.get(RAW), { choose });
  const rawSlide = textFolder('raw_feature_bc_matrix');
  const text = await readerOf({ ...rawSlide, files: new Map([...[...rawSlide.files].map(([name, file]) => [`raw_feature_bc_matrix/${name}`, file]), ...places]) }, { choose });
  assert.deepEqual([reader.nObs, text.reader.nObs, asked.length], [4748, 4748, 0]);
  for (const each of [reader, text.reader]) each.close();
});

test('the raw droplets of a capture are found by the names every producer gives them, one form of each', () => {
  const of = (before, ending = '.gz', lists = ['features.tsv', 'barcodes.tsv']) => ['matrix.mtx', ...lists].map(name => `${before}${name}${ending}`);
  const kb = folder => ['cells_x_genes.mtx', 'cells_x_genes.genes.txt', 'cells_x_genes.barcodes.txt'].map(name => `${folder}/${name}`);
  const old = folder => of(`${folder}/GRCh38/`, '', ['genes.tsv', 'barcodes.tsv']);
  const H5 = ['filtered_feature_bc_matrix.h5', RAW];
  const text = [...of('filtered_feature_bc_matrix/'), ...of('raw_feature_bc_matrix/')];
  /** The files, the matrix opened, what lies beside it, and what a person who picks the folder of a sample gets. */
  const folders = [
    [[...H5, ...text], H5[0], RAW, [RAW]],
    [[H5[0], ...text], H5[0], 'raw_feature_bc_matrix', ['raw_feature_bc_matrix']],
    [text, text[0], 'raw_feature_bc_matrix', ['raw_feature_bc_matrix']],
    [[...old('filtered_gene_bc_matrices'), ...old('raw_gene_bc_matrices')], 'filtered_gene_bc_matrices/GRCh38/matrix.mtx', 'raw_gene_bc_matrices/GRCh38', ['raw_gene_bc_matrices/GRCh38']],
    [['1', '2'].flatMap(sample => [...of(`GSM${sample}_filtered_`), ...of(`GSM${sample}_raw_`)]), 'GSM2_filtered_matrix.mtx.gz', 'GSM2_raw_matrix.mtx.gz', ['GSM1_raw_matrix.mtx.gz', 'GSM2_raw_matrix.mtx.gz']],
    [[...of('Solo.out/Gene/filtered/', ''), ...of('Solo.out/Gene/raw/', ''), ...of('Solo.out/GeneFull/raw/', '')], 'Solo.out/Gene/filtered/matrix.mtx', 'Solo.out/Gene/raw', ['Solo.out/Gene/raw']],
    [[...kb('counts_filtered'), ...kb('counts_unfiltered')], 'counts_filtered/cells_x_genes.mtx', 'counts_unfiltered', ['counts_unfiltered']],
    [['per_sample_outs/A/count/sample_filtered_feature_bc_matrix.h5', ...of('multi/count/raw_feature_bc_matrix/')], 'per_sample_outs/A/count/sample_filtered_feature_bc_matrix.h5', 'multi/count/raw_feature_bc_matrix', ['multi/count/raw_feature_bc_matrix']],
    // A folder that names nothing: the person says that it is raw.
    [of('S4/'), 'S4/matrix.mtx.gz', null, ['S4']],
    [of('filtered_feature_bc_matrix/'), 'filtered_feature_bc_matrix/matrix.mtx.gz', null, []],
  ];
  for (const [paths, matrix, beside, picked] of folders) {
    assert.equal(rawDropletsBeside(paths, matrix)?.name ?? null, beside, matrix);
    const parts = rawDropletsAmong(new Map(paths.map(path => [path, new File(['x'], path.split('/').at(-1))])), { folder: true });
    assert.deepEqual(parts.map(({ name }) => name), picked, matrix);
    for (const { source, size } of parts) assert.equal(size, 'file' in source ? 1 : 3);
  }
});

test('the levels of a file say how many droplets hold at least each number of molecules', () => {
  const { levels, held } = dropletLevels(Uint32Array.from([7, 0, 3, 0, 900, 3, 0]));
  assert.deepEqual([[...levels], [...held]], [[0, 3, 7, 900], [7, 4, 2, 1]]);
});

test('the droplets are chosen once: with other cells, and in a worker started anew, the same ones are read without asking; opened again, the person is asked again', async t => {
  const answers = [{ amount: 500 }, { amount: 2000 }];
  const asked = [];
  const choose = async question => (asked.push(question), answers[asked.length - 1]);
  const client = new AnnDataReaderClient();
  t.after(() => client.close());
  const file = raw();
  const opened = await client.open({ file }, { choose });
  assert.deepEqual([opened.droplets, client.droplets, client.nObs], [{ atLeast: 500, kept: 240, of: 4748 }, { atLeast: 500, kept: 240, of: 4748 }, 240]);
  // The empty droplets of the file opened are at hand: Ambient RNA reads them from it.
  assert.equal(fileBeside(client, 'droplets').source.file, file);

  await client.reopenCells({ cellSubset: { mode: 'subsample', method: 'uniform', k: 120, seed: 1 } });
  assert.deepEqual([client.sameVersion, client.cellSubset.kept.length, client.cellSubset.nObs], [true, 120, 240]);
  await client.reopenCells({ cellSubset: { mode: 'all' } });

  client.suspend();
  assert.equal((await client.readObsNames()).length, 240);
  assert.deepEqual([asked.length, client.droplets.atLeast], [1, 500]);

  const again = await client.open({ file }, { choose });
  assert.deepEqual([asked.length, again.droplets.atLeast, client.nObs], [2, 2000, again.droplets.kept]);
  assert.ok(client.nObs < 240);
});
