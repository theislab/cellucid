/** T and B cell receptors from a table of chains: which rows are read, what a clone is, its sizes, and which sample a file is of (`data/receptors.js`, `data/receptor-samples.js`). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { categoriesOfCells, valuesOfCells } from '../assets/js/data/cells-table.js';
import { readTable } from '../assets/js/data/anndata/transcode/tables.js';
import { tablesOfSamples } from '../assets/js/data/receptor-samples.js';
import { chainColumnsOf, clonesOf, columnsOfReceptors, receptorsOfCells, receptorsTogether } from '../assets/js/data/receptors.js';
import { blobReader } from '../assets/js/formats/zarr/stores/mapped.js';

const HEADER = 'barcode,is_cell,contig_id,high_confidence,chain,v_gene,d_gene,j_gene,c_gene,full_length,productive,cdr3,cdr3_nt,reads,umis,raw_clonotype_id';
/** A row of Cell Ranger's table: a cell's chain, told apart by one word that stands for its CDR3. */
const contig = (cell, chain, word, { clone = '', umis = 5, v = `${chain}V1`, productive = 'true' } = {}) => `${cell},true,${cell}_contig,true,${chain},${v},,${chain}J1,${chain}C,true,${productive},C${word}F,TGT${word}TTT,${umis * 100},${umis},${clone}`;
const tableOf = async (rows, header = HEADER) => readTable(blobReader(new Blob([[header, ...rows].join('\n')])), { cells: null, key: chainColumnsOf(header.split(',')).cell });

/** The receptors of cells named by a letter each, as a table's rows say. */
async function receptorsOf(cells, rows, header) {
  const table = await tableOf(rows, header);
  return receptorsOfCells(table, chainColumnsOf(table.names), Int32Array.from(table.cellNames, name => cells.indexOf(name)), cells.length);
}
const paired = (cell, alpha, beta, more) => [contig(cell, 'TRA', alpha, more), contig(cell, 'TRB', beta, more)];
/** The cells of each clone, as words. */
const grouped = (cells, { cloneOf, names }) => names.map((_, at) => cells.filter((_cell, cell) => cloneOf[cell] === at).join(''));

test('a table of chains is told by its columns: Cell Ranger and AIRR, and no other table', () => {
  assert.notEqual(chainColumnsOf(HEADER.split(',')), null);
  assert.notEqual(chainColumnsOf(['sequence_id', 'cell_id', 'productive', 'v_call', 'junction', 'junction_aa', 'locus']), null);
  for (const names of [['barcode', 'score'], ['clonotype_id', 'frequency', 'proportion', 'cdr3s_aa', 'cdr3s_nt'], ['donor', 'chain', 'age'], ['sequence_id', 'v_call', 'junction_aa']]) assert.equal(chainColumnsOf(names), null, names.join());
});

test('cells of a sample are one clone where the table says so, else where every productive chain is the same', async () => {
  const cells = [...'abcdef'];
  const own = await receptorsOf(cells, [...paired('a', 'AAA', 'GGG', { clone: 'clonotype1' }), contig('b', 'TRB', 'GGG', { clone: 'clonotype1' }), ...paired('c', 'AAA', 'CCC', { clone: 'clonotype2' })]);
  assert.deepEqual(grouped(cells, clonesOf(own)), ['ab', 'c']);
  assert.deepEqual(clonesOf(own).names, ['clonotype1', 'clonotype2'], 'the names another program shows');

  const equal = await receptorsOf(cells, [
    ...paired('a', 'AAA', 'GGG'), ...paired('b', 'AAA', 'GGG'),
    // Another V gene, another CDR3, one chain less; a chain that is not productive, or of parts of two loci, says nothing.
    contig('c', 'TRA', 'AAA'), contig('c', 'TRB', 'GGG', { v: 'TRBV2' }), ...paired('d', 'AAA', 'GGC'), contig('e', 'TRB', 'GGG'),
    ...paired('f', 'AAA', 'GGG'), contig('f', 'TRB', 'TTT', { productive: 'false' }), contig('f', 'TRB', 'CCC').replace(',TRB,', ',Multi,'),
  ]);
  assert.deepEqual(grouped(cells, clonesOf(equal)), ['abf', 'c', 'd', 'e']);
  assert.deepEqual([...clonesOf(equal).size], [3, 3, 1, 1, 1, 3]);
});

test('an alpha chain alone and the receptors of two cells in one droplet are no clone, unless more says that they are', async () => {
  const cells = [...'abcdefgh'];
  const receptors = await receptorsOf(cells, [
    contig('a', 'TRA', 'AAA'), contig('b', 'TRA', 'AAA'),
    // Two beta chains, or a T and a B cell's: two cells.
    ...paired('c', 'AAA', 'GGG'), contig('c', 'TRB', 'CCC'), ...paired('d', 'CCC', 'CCC'), contig('d', 'IGH', 'AAA'),
    // The very same two beta chains in two cells: a clone with both. Two alpha chains: one cell, as a third of T cells have.
    ...paired('e', 'GGG', 'AAA'), contig('e', 'TRB', 'TTT'), ...paired('f', 'GGG', 'AAA'), contig('f', 'TRB', 'TTT'),
    ...paired('g', 'GGG', 'GAG'), contig('g', 'TRA', 'TTT'),
    // A third: two cells again.
    ...paired('h', 'GGG', 'GAG'), contig('h', 'TRA', 'TTT'), contig('h', 'TRA', 'CCC'),
  ]);
  const clones = clonesOf(receptors);
  assert.deepEqual(grouped(cells, clones), ['ef', 'g']);
  assert.deepEqual([clones.oneChain, clones.twoCells, receptors.cells], [2, 3, 8]);
  // Both numbers stay with the clones, and only with them.
  const notes = columnsOfReceptors(receptors, clones).map(({ note }) => note ?? null);
  assert.match(notes[0], /^No clone: 3 doublets, 2 one chain\. /);
  assert.ok(notes.slice(1).every(note => note === null));
  // The table's own clone holds a cell with the beta chain: its cells of an alpha chain alone are of it.
  const own = await receptorsOf(cells, [...paired('a', 'AAA', 'GGG', { clone: 'clonotype1' }), contig('b', 'TRA', 'AAA', { clone: 'clonotype1' }), contig('c', 'TRA', 'AAA', { clone: 'clonotype2' })]);
  assert.deepEqual(grouped(cells, clonesOf(own)), ['ab']);
});

test('a clone is joined between the samples of a donor, never between donors, and its size is counted in each sample', async () => {
  const cells = [...'abcdefg'];
  // Cell Ranger numbers the clones of each sample from 1: clonotype1 of two samples are two clones.
  const first = await receptorsOf(cells, [...paired('a', 'AAA', 'GGG', { clone: 'clonotype1' }), contig('b', 'TRB', 'GGG', { clone: 'clonotype1' })]);
  const second = await receptorsOf(cells, [...paired('c', 'CCC', 'TTT', { clone: 'clonotype1' }), ...paired('d', 'AAA', 'GGG', { clone: 'clonotype2' })]);
  const third = await receptorsOf(cells, [...paired('e', 'AAA', 'GGG', { clone: 'clonotype1' }), contig('f', 'TRA', 'AAA', { clone: 'clonotype2' })]);
  const receptors = receptorsTogether([first, second, third]);
  const [sampleOf, sampleNames] = [[0, 0, 1, 1, 2, 2, 2], ['blood', 'tumor', 'other']];
  const donors = clonesOf(receptors, { sampleOf, sampleNames, donorOf: [0, 0, 0, 0, 1, 1, 1], donorNames: ['P1', 'P2'] });
  assert.deepEqual(grouped(cells, donors), ['abd', 'c', 'e']);
  assert.deepEqual(donors.names, ['P1 clone 1', 'P1 clone 2', 'P2 clone 1']);
  assert.deepEqual([[...donors.size], donors.joined], [[2, 2, 1, 1, 1, NaN, NaN], 1]);
  // No field says the donor: nothing says that two samples are one person's.
  const apart = clonesOf(receptors, { sampleOf, sampleNames });
  assert.deepEqual([grouped(cells, apart), apart.names, apart.joined], [['ab', 'c', 'd', 'e'], ['blood clone 1', 'tumor clone 1', 'tumor clone 2', 'other clone 1'], 0]);
});

test('an AIRR table says the same of a cell as Cell Ranger\'s', async () => {
  const cells = ['a', 'b'];
  const airr = await receptorsOf(cells, ['a_1,a,T,TRAV1*01,TRAJ1*01,TRAC,TGTAAATTT,CAAAF,5', 'a_2,a,T,TRBV1*01,TRBJ1*01,TRBC,TGTGGGTTT,CGGGF,5', 'b_1,b,F,TRBV1*01,TRBJ1*01,TRBC,TGTGGGTTT,CGGGF,9'],
    'sequence_id,cell_id,productive,v_call,j_call,c_call,junction,junction_aa,duplicate_count');
  const ranger = await receptorsOf(cells, paired('a', 'AAA', 'GGG'));
  const said = ({ ofCell }) => ofCell.map(chains => chains?.map(({ locus, v, same }) => [locus, v, same]) ?? null);
  assert.deepEqual(said(airr), said(ranger));
});

test('the columns: a clone\'s name in the order of its size, its size, its chains; the chain read most stands for a locus', async () => {
  const cells = [...'abcd'];
  const receptors = await receptorsOf(cells, [...paired('a', 'CCC', 'TTT'), contig('b', 'TRA', 'AAA', { umis: 2 }), contig('b', 'TRA', 'GAG', { umis: 9 }), contig('b', 'TRB', 'GGG'), contig('c', 'TRA', 'GAG'), contig('c', 'TRA', 'AAA'), contig('c', 'TRB', 'GGG')]);
  const columns = columnsOfReceptors(receptors, clonesOf(receptors));
  assert.deepEqual(columns.map(({ name }) => name), ['clone', 'clone_size', 'chains', 'TRA_cdr3', 'TRA_v', 'TRB_cdr3', 'TRB_v']);
  const said = name => {
    const column = columns.find(each => each.name === name);
    return Array.from(column.codes, code => column.labels[code] ?? null);
  };
  assert.deepEqual(said('chains'), ['TRA + TRB', '2 TRA + TRB', '2 TRA + TRB', null]);
  assert.deepEqual(said('TRA_cdr3').slice(0, 2), ['CCCCF', 'CGAGF']);
  const [clone] = columns;
  assert.deepEqual(categoriesOfCells(clone), ['clone 1', 'clone 2']);
  assert.deepEqual([...valuesOfCells(clone, 'categorical', { kind: 'categorical' }).values], [1, 0, 0, 255]);
});

/** Barcodes of ten cells a sample, one of them in both. */
const barcode = at => `AAACCTGAGG${[...at.toString(4).padStart(6, '0')].map(digit => 'ACGT'[digit]).join('')}`;
const range = (from, to) => Array.from({ length: to - from }, (_, at) => from + at);

test('a file\'s sample is the one whose cells it names, whatever the dataset has before or behind the barcodes', () => {
  const [one, two] = [range(0, 10), range(9, 19)];
  const sampleOf = [...one.map(() => 0), ...two.map(() => 1)];
  const file = two.map(at => `${barcode(at)}-1`);
  for (const [what, names] of Object.entries({
    'the sample before it': [...one.map(at => `S1_${barcode(at)}-1`), ...two.map(at => `S2_${barcode(at)}-1`)],
    'a number behind it': [...one.map(at => `${barcode(at)}-1-0`), ...two.map(at => `${barcode(at)}-1-1`)],
    'the number of its library': [...one.map(at => `${barcode(at)}-1`), ...two.map(at => `${barcode(at)}-2`)],
    'nothing': [...one, ...two].map(at => `${barcode(at)}-1`),
  })) {
    const found = tablesOfSamples(names, sampleOf)([...file, file[3]]);
    const rows = found.rowsOf(found.sample);
    assert.deepEqual([found.sample, rows.found, [...rows.cellOf]], [1, 10, [...range(10, 20), 13]], what);
  }
});

test('a table that names cells of several samples alike is all their table where each name is one cell\'s; else a person says whose it is', () => {
  const names = [...range(0, 4).map(at => `S1_${barcode(at)}`), ...range(0, 4).map(at => `S2_${barcode(at)}`)];
  const sampleOf = [0, 0, 0, 0, 1, 1, 1, 1];
  const whole = tablesOfSamples(names, sampleOf)(names);
  assert.deepEqual([whole.sample, [...whole.rowsOf(null).cellOf]], [null, range(0, 8)]);
  const bare = tablesOfSamples(names, sampleOf)(range(0, 4).map(barcode));
  assert.deepEqual([bare.sample, [...bare.samples].sort().reverse(), [...bare.rowsOf(1).cellOf], [...bare.rowsOf(null).cellOf]], [undefined, [1, 0], [4, 5, 6, 7], [-1, -1, -1, -1]]);
  // One sample open, or a table of other cells.
  assert.deepEqual([tablesOfSamples(names, null)(names).sample, tablesOfSamples(names, sampleOf)(['x', 'y']).rowsOf(null).found], [null, 0]);
});
