/** A table with a row for each cell: which cell a row is of, what a column says of it, and the values added (`data/cells-table.js`). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { categoriesOfCells, columnsOfCells, namesItsCells, placeRows, readCellColumn, valuesOfCells } from '../assets/js/data/cells-table.js';
import { columnsOfSamples, readTable } from '../assets/js/data/anndata/transcode/tables.js';
import { blobReader } from '../assets/js/formats/zarr/stores/mapped.js';

const CELLS = ['AAAAAAAA-1', 'CCCCCCCC-1', 'GGGGGGGG-1', 'TTTTTTTT-1'];
const read = (text, options = {}) => readTable(blobReader(new Blob([text])), { cells: null, ...options });
const said = ({ cellOf, ...counts }) => [[...cellOf], counts];

test('a row is of the cell it names as written; without the number a barcode ends in only where none is found so', () => {
  assert.deepEqual(said(placeRows(['CCCCCCCC-1', 'AAAAAAAA-1', 'xxx-1'], CELLS)), [[1, 0, -1], { found: 2, unknown: 1, others: 0, untold: 0, several: 0, spelled: false }]);
  assert.deepEqual(said(placeRows(['CCCCCCCC', 'AAAAAAAA', 'xxx'], CELLS)), [[1, 0, -1], { found: 2, unknown: 1, others: 0, untold: 0, several: 0, spelled: true }]);
  // One found as written: the others are not read another way beside it.
  assert.deepEqual([...placeRows(['CCCCCCCC-1', 'AAAAAAAA'], CELLS).cellOf], [1, -1]);
  assert.deepEqual([placeRows(['P1', 'P2'], CELLS).found, placeRows(['P1', 'P2'], CELLS).spelled], [0, false]);
  // Only a barcode ends in the number of its capture: cell-7 is not cell-1.
  assert.equal(placeRows(['cell-7', 'cell-8'], ['cell-1', 'cell-2']).found, 0);
});

test('a name several cells have is placed by order only where the whole table stands in it, else by none; several rows of one cell are its', () => {
  const cells = ['AAAAAAAA', 'CCCCCCCC', 'AAAAAAAA', 'GGGGGGGG'];
  assert.deepEqual(said(placeRows(['AAAAAAAA', 'CCCCCCCC', 'AAAAAAAA'], cells)), [[0, 1, 2], { found: 3, unknown: 0, others: 0, untold: 0, several: 0, spelled: false }]);
  // Sorted by name, or one row for two cells: which is whose cannot be told, and the names of one cell keep theirs.
  assert.deepEqual(said(placeRows(['AAAAAAAA', 'AAAAAAAA', 'CCCCCCCC'], cells)), [[-1, -1, 1], { found: 1, unknown: 0, others: 0, untold: 1, several: 0, spelled: false }]);
  assert.deepEqual([...placeRows(['GGGGGGGG', 'AAAAAAAA'], cells).cellOf], [3, -1]);
  assert.deepEqual([...placeRows(['AAAAAAAA', 'CCCCCCCC'], ['AAAAAAAA-1', 'AAAAAAAA-2', 'CCCCCCCC-1']).cellOf], [-1, 2]);
  assert.deepEqual(said(placeRows(['AAAAAAAA-1', 'AAAAAAAA-1', 'TTTTTTTT-1'], CELLS)), [[0, 0, 3], { found: 2, unknown: 0, others: 0, untold: 0, several: 1, spelled: false }]);
});

test('of a table of several samples a row is of the cell of its name in its own sample', async () => {
  const table = await read('barcode,sample,score\nGGGGGGGG,,8\nAAAAAAAA,S2,2\nCCCCCCCC,S2,3\nAAAAAAAA,S1,1\nCCCCCCCC,S3,9\n');
  // The dataset holds S1 and S2, in another order than the table, and both have AAAAAAAA.
  const cells = ['AAAAAAAA', 'AAAAAAAA', 'CCCCCCCC', 'GGGGGGGG'];
  const [sample] = columnsOfSamples(table, ['S1', 'S2']);
  assert.equal(sample.name, 'sample');
  const own = placeRows(table.cellNames, cells, { codes: sample.codes, label: null, cellCodes: [0, 1, 1, 0], labelOf: sample.labelOf });
  assert.deepEqual(said(own), [[-1, 1, 2, 0, -1], { found: 3, unknown: 0, others: 2, untold: 0, several: 0, spelled: false }]);
  assert.deepEqual([...placeRows(table.cellNames, cells).cellOf], [3, -1, 2, -1, 2], 'without it, which AAAAAAAA is whose cannot be told, and CCCCCCCC has two rows');
  // One sample open: the rows of its label alone.
  const one = placeRows(table.cellNames, ['AAAAAAAA', 'CCCCCCCC'], { codes: sample.codes, label: sample.labels.indexOf('S2'), cellCodes: null, labelOf: null });
  assert.deepEqual(said(one), [[-1, 0, 1, -1, -1], { found: 2, unknown: 0, others: 3, untold: 0, several: 0, spelled: false }]);
  // A number alone names no sample: clusters 1 and 2 are not samples 1 and 2.
  assert.deepEqual(columnsOfSamples(await read('cell,leiden\nAAAAAAAA,1\nCCCCCCCC,2\n'), ['1', '2']), []);
});

test('rows of a cell that agree, or of which one says nothing, are one; where they differ the cell has no value, which is counted', async () => {
  const table = await read('barcode,score,chain,umis,leiden,empty\nCCCCCCCC-1,0.5,TRA,3,1,\nCCCCCCCC-1,0.5,TRB,,1,\nAAAAAAAA-1,,TRB,7,0,\nzzz-1,9,TRB,9,2,\n');
  const columns = columnsOfCells(table, placeRows(table.cellNames, CELLS).cellOf, CELLS.length);
  assert.deepEqual(columns.map(({ name, held, differ }) => [name, held, differ]), [
    ['score', 1, null], ['chain', 1, { cells: 1, cell: 1, said: ['TRA', 'TRB'] }], ['umis', 2, null], ['leiden', 2, null],
  ]);
  const [score, chain, umis, leiden] = columns.map(column => readCellColumn(column, { separator: ',' }));
  assert.deepEqual([score.kind, chain.kind, umis.kind, leiden.kind, leiden.canBeNumbers], ['continuous', 'categorical', 'continuous', 'categorical', true]);
  assert.deepEqual([...valuesOfCells(columns[1], 'categorical', chain).values], [0, 255, 255, 255]);
  assert.deepEqual(categoriesOfCells(columns[3]), ['0', '1'], 'only what a cell here has');
});

test('decimal commas, clusters of numbers and labels get the values they stand for', async () => {
  const table = await read('cell;score;cluster;type;id\nAAAAAAAA-1;1,5;10;T;33554433\nCCCCCCCC-1;0,25;9;B;1\nTTTTTTTT-1;;10;T;2\n', { delimiter: ';' });
  const columns = columnsOfCells(table, placeRows(table.cellNames, CELLS).cellOf, CELLS.length);
  const values = (at, kind = null) => {
    const reading = readCellColumn(columns[at], { separator: ';' });
    const made = valuesOfCells(columns[at], kind ?? reading.kind, reading);
    return [made.kind, made.categories, [...made.values]];
  };
  assert.deepEqual(values(0), ['continuous', null, [1.5, 0.25, NaN, NaN]]);
  assert.deepEqual(values(1), ['categorical', ['9', '10'], [1, 0, 255, 1]]);
  assert.deepEqual(values(1, 'continuous'), ['continuous', null, [10, 9, NaN, 10]]);
  assert.deepEqual(values(2), ['categorical', ['B', 'T'], [1, 0, 255, 1]]);
  // A whole number longer than a value of the cells holds is a name.
  assert.deepEqual(values(3), ['categorical', ['1', '2', '33554433'], [2, 0, 255, 1]]);
  // A label for each cell names it; a few cells of two labels are two groups.
  assert.deepEqual([columns[3], columns[2], columns[1]].map(namesItsCells), [true, false, false]);
});
