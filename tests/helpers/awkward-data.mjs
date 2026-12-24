/**
 * Data that leaves a method little or nothing to compute from, each made of
 * the run of a kernel's example (`kernel.examples`) by what the method's
 * inputs declare: too few cells, a latent space that tells no cells apart or
 * has no numbers, a labeling of one category or none, a matrix with nothing
 * in it, no gene left, a graph that joins no cells. `change` answers the run
 * so changed, or null where the method reads nothing of what it changes.
 */
import { inMemoryMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { changed, heldAs } from './kernel-properties.mjs';

const CODES = ['labeling', 'labelings', 'categories'];

/** The first `count` cells of a run. */
const cells = count => (method, run) => changed(method, run, { cells: Int32Array.from({ length: Math.min(count, run.shape.cells) }, (_, cell) => cell) });

/** Each value of a latent space or an embedding of the cells computed on as `at(row, value)`. */
const positions = at => (method, run) => heldAs(method, run, ({ kind, source }, { parts }) => {
  if (!['latent', 'embedding'].includes(kind) || source === 'reference') return undefined;
  const width = parts.values.length / run.shape.cells;
  return { values: parts.values.map((value, i) => at(Math.floor(i / width), value)) };
});

/** Each number a method reads of a result or a pseudotime as `at(value)`. */
const numbers = at => (method, run) => heldAs(method, run, ({ kind }, { parts }) => (['result', 'pseudotime'].includes(kind)
  ? Object.fromEntries(Object.entries(parts).filter(([, array]) => array instanceof Float32Array || array instanceof Float64Array).map(([name, array]) => [name, array.map(at)]))
  : undefined));

/** Each cell's category of every labeling as `at(code, cell, first)`: `first`, its category of the first of them. */
const categories = at => (method, run) => {
  let first = null;
  return heldAs(method, run, ({ kind, source }, { parts }) => {
    if (!CODES.includes(kind) || source === 'reference' || !(parts.codes?.length > 0)) return undefined;
    first ??= parts.codes;
    return { codes: parts.codes.map((code, cell) => at(code, cell, first[cell], parts.codes === first)) };
  });
};

/** Whether a method reads two labelings of its cells: a batch beside a cell type, a condition beside a sample. */
const twoLabelings = run => Object.values(run.inputs).filter(input => input?.parts?.codes?.length === run.shape.cells).length > 1;

/** Each value of the matrix as `at(value, row, gene)`, and the cells' totals of what it then holds. */
const values = at => (method, run) => heldAs(method, run, ({ kind, source }, { parts }) => {
  if (kind !== 'expression' || source === 'reference') return undefined;
  const { rows, genes, byRows } = parts.matrix;
  const dense = new Float32Array(rows * genes);
  const [indptr, indices, data, totals] = [[0], [], [], []];
  for (let row = 0; row < rows; row++) {
    for (let entry = byRows.indptr[row]; entry < byRows.indptr[row + 1]; entry++) dense[row * genes + byRows.indices[entry]] = byRows.values[entry];
    let total = 0;
    for (let gene = 0; gene < genes; gene++) {
      const value = at(dense[row * genes + gene], row, gene);
      if (value === 0) continue;
      indices.push(gene);
      data.push(value);
      total += value;
    }
    indptr.push(indices.length);
    totals.push(total);
  }
  return { matrix: inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data }), ...(parts.totals === undefined ? {} : { totals: parts.totals.map((_, row) => totals[row]) }) };
});

/** A gene selection that marks no gene. */
const noGene = (method, run) => {
  const none = heldAs(method, run, ({ kind }, { parts }) => (kind === 'genes' && parts.positions !== undefined ? { positions: new Int32Array(0) } : undefined));
  return none === null ? null : { ...none, shape: { ...none.shape, genesSelected: 0 } };
};

/** A graph that joins no two cells. */
const noEdge = (method, run) => heldAs(method, run, ({ kind }, { parts }) => (kind !== 'graph'
  ? undefined
  : { indptr: new parts.indptr.constructor(parts.indptr.length), indices: parts.indices.slice(0, 0), ...(parts.data === undefined ? {} : { data: parts.data.slice(0, 0) }) }));

/** `unreadable`: what is wrong is one value, which is what a run that cannot leave it out must say. @type {ReadonlyArray<{says: string, unreadable?: boolean, change: (method: Object, run: Object) => Object|null}>} */
export const AWKWARD = Object.freeze([
  { says: 'one cell', change: cells(1) },
  { says: 'two cells', change: cells(2) },
  { says: 'five cells', change: cells(5) },
  { says: 'every cell at one point', change: positions(() => 1) },
  { says: 'every cell at the origin', change: positions(() => 0) },
  { says: 'the cells at two points', change: positions(row => row % 2) },
  { says: 'no cell with a position', change: positions(() => NaN) },
  { says: 'one cell with a position', change: positions((row, value) => (row === 1 ? value : NaN)) },
  { says: 'a cell without a position, another past every number', change: positions((row, value) => [NaN, Infinity][row] ?? value) },
  { says: 'positions past what a float32 squares', change: positions((row, value) => value * 1e30) },
  { says: 'positions whose squares a float32 takes for 0', change: positions((row, value) => value * 1e-30) },
  { says: 'no number in the result read', change: numbers(() => NaN) },
  { says: 'one number throughout the result read', change: numbers(() => 0.5) },
  { says: 'the result read 0 throughout', change: numbers(() => 0) },
  { says: 'one category left', change: categories(() => 0) },
  { says: 'no cell in a category', change: categories(() => -1) },
  { says: 'one cell in a category', change: categories((code, cell) => (cell === 0 ? 0 : -1)) },
  { says: 'a category of one cell', change: categories((code, cell) => (cell === 0 ? 0 : 1)) },
  { says: 'the first category without a cell', change: categories(code => (code === 0 ? 1 : code)) },
  { says: 'a category of the second labeling in one category of the first', change: (method, run) => (twoLabelings(run) ? categories((code, cell, first, own) => (own ? code : first === 0 ? 0 : Math.max(1, code)))(method, run) : null) },
  { says: 'two labelings that say the same', change: (method, run) => (twoLabelings(run) ? categories((code, cell, first, own) => (own ? code : Math.min(first, 1)))(method, run) : null) },
  { says: 'a matrix of no value', change: values(() => 0) },
  { says: 'a constant matrix', change: values(() => 1) },
  { says: 'one gene with values', change: values((value, row, gene) => (gene === 0 ? 1 + (row % 3) : 0)) },
  { says: 'one cell with values', change: values((value, row) => (row === 0 ? value : 0)) },
  { says: 'each second cell without a value', change: values((value, row) => (row % 2 === 0 ? value : 0)) },
  { says: 'a value that is no number', unreadable: true, change: values((value, row, gene) => (row === 1 && gene === 1 ? NaN : value)) },
  { says: 'an infinite value', unreadable: true, change: values((value, row, gene) => (row === 1 && gene === 1 ? Infinity : value)) },
  { says: 'a negative value', unreadable: true, change: values((value, row, gene) => (row === 1 && gene === 1 ? -3 : value)) },
  { says: 'every gene filtered out', change: noGene },
  { says: 'a graph that joins no cells', change: noEdge },
]);
