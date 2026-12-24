/**
 * The run of a kernel's example (`kernel.examples`) changed in a way that
 * must change nothing: its cells or its genes in another order, the
 * categories of its labelings in another order, its counts at another scale,
 * every cell twice, or some of its cells left out (how a failing run is made
 * smaller). What each input holds by cell and by gene is read from its kind
 * (`define-method.js` `inputs`), so a method is changed by its own
 * declaration; and all a run made, said by cell, by gene and by name,
 * whatever order they were in.
 */
import { inMemoryMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { computeInline } from './compute-inline.mjs';
import { exampleEntry } from './kernel-examples.mjs';
import { inverse, shuffled } from './properties.mjs';

/** The kinds of an input that hold something of each gene, beside a matrix and the loadings of a reference. */
const BY_GENE = new Set(['families', 'genes', 'geneList', 'library']);

/**
 * What a library laid over the genes of the data it holds says of them, by what its option accepts: `rows` by gene, the
 * `places` of its genes among those, and their `positions` in the data. A network says its edges of every gene instead,
 * and raw droplets are read for a run's sizes alone (`sizing`): `sums` by gene, the cells' `barcodes` by cell.
 */
const ON_ITS_GENES = {
  'ligand-receptor': { rows: [], places: ['parts'], positions: ['genes'] },
  'celltypist-model': { rows: ['weights', 'mean', 'scale'], places: [], positions: [] },
  'gene-positions': { rows: [], places: ['order'], positions: ['genes'] },
};

/** The declared input a role of a run is of: `labels.0` is the first of the labelings `labels`. */
const inputOf = (method, role) => method.inputs.find(input => input.role === role || role.startsWith(`${input.role}.`));

/** Rows `order` of an array of `n` rows. */
function rowsOf(array, order, n) {
  const width = array.length / n;
  const out = new array.constructor(order.length * width);
  for (let row = 0; row < order.length; row++) out.set(array.subarray(order[row] * width, (order[row] + 1) * width), row * width);
  return out;
}

/** A matrix's cells and genes in the orders given (null: as they are), every value `scale` times as large. */
function matrixOf(matrix, { cells = null, genes = null, scale = 1 }) {
  const { byRows } = matrix;
  const placeOfGene = genes === null ? null : inverse(genes);
  const [indptr, indices, data] = [[0], [], []];
  const rows = cells === null ? matrix.rows : cells.length;
  for (let row = 0; row < rows; row++) {
    const from = cells === null ? row : cells[row];
    const entries = [];
    for (let entry = byRows.indptr[from]; entry < byRows.indptr[from + 1]; entry++) {
      entries.push([placeOfGene === null ? byRows.indices[entry] : placeOfGene[byRows.indices[entry]], byRows.values[entry] * scale]);
    }
    entries.sort((one, other) => one[0] - other[0]);
    for (const [gene, value] of entries) {
      indices.push(gene);
      data.push(value);
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows, matrix.genes], indptr, indices, data });
}

/**
 * A graph's cells in the order given. A cell taken twice is two cells, the
 * edges of each copy to the copies of its own turn; the edges to a cell left
 * out go with it.
 */
function graphOf({ indptr, indices, data, diagonal, ...rest }, cells, n) {
  const copies = Array.from({ length: n }, () => []);
  const turn = Array.from(cells, (from, to) => copies[from].push(to) - 1);
  const out = { indptr: [0], indices: [], data: [] };
  cells.forEach((from, to) => {
    const row = [];
    for (let edge = indptr[from]; edge < indptr[from + 1]; edge++) {
      const at = copies[indices[edge]];
      if (at.length > 0) row.push([at[Math.min(turn[to], at.length - 1)], data?.[edge]]);
    }
    row.sort((one, other) => one[0] - other[0]);
    for (const [cell, weight] of row) {
      out.indices.push(cell);
      out.data.push(weight);
    }
    out.indptr.push(out.indices.length);
  });
  return {
    ...rest, indptr: indptr.constructor.from(out.indptr), indices: indices.constructor.from(out.indices),
    ...(data === undefined ? {} : { data: data.constructor.from(out.data) }), ...(diagonal === undefined ? {} : { diagonal: rowsOf(diagonal, cells, n) }),
  };
}

/** What an input holds of each gene, with the genes in the order given. */
function geneParts({ kind, accepts }, { parts, answers, ...input }, genes) {
  const place = inverse(genes);
  if (kind === 'families') return parts.bits === undefined ? { ...input, answers, parts } : { ...input, answers, parts: { ...parts, bits: rowsOf(parts.bits, genes, genes.length) } };
  if (kind === 'genes') return { ...input, answers, parts: parts.positions === undefined ? parts : { ...parts, positions: Int32Array.from(parts.positions, gene => place[gene]).sort() } };
  if (kind === 'geneList') {
    const listed = parts.listed.map(gene => place[gene]);
    const positions = parts.positions === undefined ? {} : { positions: Int32Array.from(listed).sort() };
    const order = parts.order === undefined ? {} : { order: listed.map(gene => positions.positions.indexOf(gene)) };
    return { ...input, parts: { ...parts, ...positions, ...order, listed }, ...(answers === undefined ? {} : { answers: { listed: { names: Array.from(genes, gene => answers.listed.names[gene]) } } }) };
  }
  if (input.sizing?.rowOf !== undefined) {
    const { names, rowOf, isotypes } = input.sizing;
    return { ...input, answers, parts, sizing: { ...input.sizing, names: Array.from(genes, gene => names[gene]), rowOf: rowsOf(rowOf, genes, genes.length), isotypes: isotypes.map(gene => place[gene]).sort((a, b) => a - b) } };
  }
  if (input.sizing !== undefined) return { ...input, answers, parts, sizing: { ...input.sizing, sums: rowsOf(input.sizing.sums, genes, genes.length) } };
  if (Object.hasOwn(ON_ITS_GENES, accepts)) return onItsGenes(ON_ITS_GENES[accepts], { parts, answers, ...input }, place);
  // A network: its edges listed by gene.
  const [geneStart, edgeSource, edgeWeight] = [[0], [], []];
  for (const gene of genes) {
    for (let edge = parts.geneStart[gene]; edge < parts.geneStart[gene + 1]; edge++) {
      edgeSource.push(parts.edgeSource[edge]);
      edgeWeight.push(parts.edgeWeight[edge]);
    }
    geneStart.push(edgeSource.length);
  }
  return { ...input, answers, parts: { ...parts, geneStart: Int32Array.from(geneStart), edgeSource: Int32Array.from(edgeSource), edgeWeight: Float64Array.from(edgeWeight) } };
}

/** A library laid over the genes of the data it holds, these standing at other places of the data (`place`). */
function onItsGenes(holds, { parts, answers, ...input }, place) {
  // Those its pass reads alone, else those it names among every gene.
  const held = parts.positions ?? parts[holds.positions[0]];
  const order = Int32Array.from(held.keys()).sort((one, other) => place[held[one]] - place[held[other]]);
  const positions = Int32Array.from(order, at => place[held[at]]);
  const now = inverse(order);
  const names = said => (Array.isArray(said.genes) ? { ...said, genes: Array.from(order, at => said.genes[at]) } : said);
  return {
    ...input,
    parts: {
      ...parts, ...(parts.positions === undefined ? {} : { positions }),
      ...Object.fromEntries(holds.rows.map(name => [name, rowsOf(parts[name], order, order.length)])),
      ...Object.fromEntries(holds.places.map(name => [name, parts[name].map(at => now[at])])),
      ...Object.fromEntries(holds.positions.map(name => [name, positions])),
    },
    answers: Object.fromEntries(Object.entries(answers).map(([part, said]) => [part, names(said)])),
  };
}

/** The genes a run names, its own, its reference's and its reference's decomposition's, in the order given. */
function namedIn(shape, genes) {
  const place = inverse(genes);
  const decompositions = Object.values(shape.reference?.decompositions ?? {});
  for (const named of [shape.genes, shape.reference?.genes, ...decompositions.map(basis => basis.genes)]) {
    if (named) for (const list of ['ids', 'names']) if (named[list]) named[list] = Array.from(genes, gene => named[list][gene]);
  }
  for (const basis of decompositions) basis.rows = basis.rows.constructor.from(basis.rows, gene => place[gene]).sort((one, other) => one - other);
}

/** The sizes a run says of itself, for the inputs it now has. */
function shapeOf(method, shape, inputs, { cells = null, genes = null }) {
  const out = structuredClone(shape);
  if (genes !== null) namedIn(out, genes);
  if (cells !== null) out.cells = cells.length;
  for (const [role, facts] of Object.entries(out.beside ?? {})) facts.entries = inputs[role].parts.matrix.byRows.indices.length;
  if (out.expression !== undefined && out.expression !== null) out.expression.entries = Object.entries(inputs).find(([role, input]) => input.parts.matrix !== undefined && inputOf(method, role).source !== 'reference')[1].parts.matrix.byRows.indices.length;
  if (out.entriesMost !== undefined) out.entriesMost = Math.max(...Object.values(inputs).map(input => input.parts.indices?.length ?? 0));
  if (cells !== null && out.cell?.row >= 0) out.cell.row = Math.max(0, cells.indexOf(out.cell.row));
  const codes = out.categories === undefined || out.categories === null ? undefined : inputs[method.inputs.find(input => input.kind === 'categories')?.role]?.parts.codes;
  if (codes?.length > 0) out.categories.cells = out.categories.codes.map(category => codes.reduce((count, code) => count + (code === category), 0));
  if (method.kernel.sizedBy && shape.sized) {
    const [read, names] = [{}, {}];
    for (const role of method.kernel.sizedBy.roles) {
      const many = inputOf(method, role).kind === 'labelings';
      const roles = Object.keys(inputs).filter(name => (many ? name.startsWith(`${role}.`) : name === role));
      const [columns, categories] = [roles.map(name => inputs[name].sizing ?? (inputs[name].key === null ? null : Object.values(inputs[name].parts)[0])), roles.map(name => inputs[name].answers?.codes?.categories)];
      read[role] = many ? columns : columns[0] ?? null;
      names[role] = many ? categories : categories[0];
    }
    const sizes = method.kernel.sizedBy.sizes(out, read, names);
    let step = typeof sizes?.next === 'function' ? sizes.next() : { done: true, value: sizes };
    while (!step.done) step = sizes.next();
    out.sized = step.value;
  }
  return out;
}

/** The run with its cells and its genes in the orders given (null: as they are) and its counts `scale` times as large. */
export function changed(method, run, { cells = null, genes = null, scale = 1 }) {
  const n = run.shape.cells;
  const inputs = {};
  for (const [role, input] of Object.entries(run.inputs)) {
    const { kind, source, option } = inputOf(method, role);
    const { parts } = input;
    if (parts.matrix !== undefined) {
      const ofReference = source === 'reference';
      inputs[role] = { ...input, parts: { ...parts, matrix: matrixOf(parts.matrix, { cells: ofReference ? null : cells, genes, scale: ofReference ? 1 : scale }) } };
      if (parts.totals !== undefined) inputs[role].parts.totals = (cells === null ? parts.totals : rowsOf(parts.totals, cells, n)).map(total => total * scale);
    } else if (cells !== null && input.sizing !== undefined) inputs[role] = { ...input, sizing: { ...input.sizing, barcodes: rowsOf(input.sizing.barcodes, cells, n) } };
    else if (BY_GENE.has(kind)) inputs[role] = genes === null ? input : geneParts({ kind, accepts: method.options.entries.find(({ key }) => key === option)?.accepts }, input, genes);
    else if (source === 'reference') inputs[role] = genes === null || parts.loadings === undefined ? input : { ...input, parts: { ...parts, loadings: rowsOf(parts.loadings, genes, genes.length) } };
    else if (cells === null) inputs[role] = input;
    else if (kind === 'graph') inputs[role] = { ...input, parts: graphOf(parts, cells, n) };
    else inputs[role] = { ...input, parts: Object.fromEntries(Object.entries(parts).map(([name, array]) => [name, ArrayBuffer.isView(array) && array.length > 0 && name !== 'evals' ? rowsOf(array, cells, n) : array])) };
  }
  return { shape: shapeOf(method, run.shape, inputs, { cells, genes }), inputs };
}

/** The run of a matrix the reader says holds estimated counts. */
export const estimated = run => ({ ...run, shape: { ...run.shape, expression: { ...run.shape.expression, estimated: true } } });

/** The run with what `held` gives in place of an input's parts (undefined: as they are), by its declaration, and its sizes read again. */
export function heldAs(method, run, held) {
  const inputs = {};
  let any = false;
  for (const [role, input] of Object.entries(run.inputs)) {
    const parts = held(inputOf(method, role), input, role);
    any ||= parts !== undefined;
    inputs[role] = parts === undefined ? input : { ...input, parts: { ...input.parts, ...parts } };
  }
  return any ? { shape: shapeOf(method, run.shape, inputs, {}), inputs } : null;
}

/** The run with the categories of each labeling of the open cells listed in another order, or null where it has none. */
export function relisted(method, run, rng) {
  const inputs = { ...run.inputs };
  let any = false;
  for (const [role, input] of Object.entries(run.inputs)) {
    const { kind, source } = inputOf(method, role);
    const categories = input.answers?.codes?.categories;
    if (!['labeling', 'labelings'].includes(kind) || source === 'reference' || categories === undefined || input.parts.codes === undefined) continue;
    const order = shuffled(rng, categories.length);
    const place = inverse(order);
    inputs[role] = { ...input, parts: { ...input.parts, codes: input.parts.codes.map(code => (code < 0 || code >= categories.length ? code : place[code])) }, answers: { ...input.answers, codes: { categories: Array.from(order, category => categories[category]) } } };
    any = true;
  }
  return any ? { shape: shapeOf(method, run.shape, inputs, {}), inputs } : null;
}

/** What the example's kernel makes of a run. */
export function madeFrom(method, example, run) {
  const [made] = computeInline([exampleEntry(method, { ...example, run: () => run })]);
  return made;
}

/**
 * All a run made, in the order of the run it was changed from: lists of
 * numbers and names by what they are of. What lies by cell or by gene is
 * `<slot>/<key>`; a graph, its edges as `[cell, cell, weight]`; a table, each
 * column by its rows' names; a record, each list and number in it by its path;
 * a matrix made of what is computed, the names of what makes it.
 * `cells` and `genes`: the orders the run was made in. `records`: whether the
 * records are said that list no categories (one that does is said by their
 * names).
 */
export function said(made, { cells = null, genes = null, records = true } = {}) {
  const out = {};
  for (const element of made.elements ?? []) {
    const name = `${element.slot}/${element.key}`;
    if (element.slot === 'obsp') out[name] = edgesOf(element.sparse, cells);
    else if (element.table !== undefined) rowsByName(name, element, out);
    else if (element.matrix !== undefined) out[name] = [element.matrix.share, element.matrix.groups, element.matrix.ratio];
    else if (element.cell !== undefined || element.cells !== undefined) out[name] = Array.from(element.cells ?? [element.cell], cell => cells?.[cell] ?? cell).sort((one, other) => one - other);
    else if (element.value !== undefined) {
      const categories = element.labeling?.categories;
      const byName = categories === undefined ? null : Array.from(categories.keys()).sort((one, other) => (categories[one] < categories[other] ? -1 : 1));
      if (byName !== null || records) leavesOf(name, element.value, length => (length === categories?.length ? byName : length === genes?.length ? inverse(genes) : null), out);
    } else {
      const order = element.slot.startsWith('var') ? genes : cells;
      const holds = element.column ?? element.array ?? element.frame;
      const values = holds.codes === undefined ? holds.values : Array.from(holds.codes, code => (code < 0 ? null : holds.categories[code]));
      const rows = order === null ? Array.from(values) : reordered(values, [order.length, values.length / order.length], [inverse(order), null]);
      const masked = holds.mask === undefined || holds.mask === null ? null : order === null ? holds.mask : inverse(order).map(at => holds.mask[at]);
      out[name] = masked === null ? rows : rows.map((value, i) => (masked[i] ? null : value));
    }
  }
  return out;
}

/** The values of an array of any axes, each axis in the order given (null: as it is). */
function reordered(values, sizes, orders) {
  return Array.from({ length: values.length }, (_, i) => {
    let [from, left, stride] = [0, i, 1];
    for (let axis = sizes.length - 1; axis >= 0; axis--) {
      const at = left % sizes[axis];
      from += (orders[axis]?.[at] ?? at) * stride;
      left = (left - at) / sizes[axis];
      stride *= sizes[axis];
    }
    return values[from];
  });
}

/**
 * The entries of a sparse square, `[row, column, value]` one after another by
 * row and column, whose place `i` is of `names[i]`. Not `directed`: a tree
 * that writes each edge once, from the end listed first.
 */
function edgesOf({ indptr, indices, data }, names, { directed = true } = {}) {
  const edges = [];
  for (let row = 0; row + 1 < indptr.length; row++) {
    for (let entry = indptr[row]; entry < indptr[row + 1]; entry++) {
      const ends = [names?.[row] ?? row, names?.[indices[entry]] ?? indices[entry]];
      edges.push([...(directed ? ends : ends.sort((one, other) => one - other)), data[entry]]);
    }
  }
  return edges.sort((one, other) => one[0] - other[0] || one[1] - other[1]).flat();
}

/** A table's columns of numbers, its rows in the order of their names: its columns of labels and texts, joined. */
function rowsByName(name, { table, labeling }, out) {
  const named = table.columns.filter(({ kind }) => kind !== 'numbers').map(({ kind, codes, texts }) => Array.from(codes, code => (kind === 'labels' ? labeling.categories : texts)[code]));
  const rows = named[0].map((_, row) => named.map(column => column[row]).join(' '));
  const order = Array.from(rows.keys()).sort((one, other) => (rows[one] < rows[other] ? -1 : rows[one] > rows[other] ? 1 : 0));
  out[`${name} rows`] = order.map(row => rows[row]);
  for (const column of table.columns) if (column.kind === 'numbers') out[`${name}.${column.name}`] = order.map(row => column.values[row]);
}

/** Each list and each number of a record by its path, every axis in the order `orderOf` gives for its length. */
function leavesOf(path, value, orderOf, out) {
  if (value === null || typeof value !== 'object') out[path] = [value];
  else if (value.$sparse !== undefined) {
    const order = orderOf(value.$sparse.shape[0]);
    out[path] = edgesOf(value.$sparse, order === null ? null : inverse(order), { directed: false });
  } else if (value.$array !== undefined) out[path] = reordered(value.$array, value.shape, value.shape.map(orderOf));
  else if (ArrayBuffer.isView(value) || (Array.isArray(value) && value.every(item => item === null || typeof item !== 'object'))) out[path] = reordered(value, [value.length], [orderOf(value.length)]);
  else for (const [key, held] of Object.entries(value)) leavesOf(`${path}.${key}`, held, orderOf, out);
}
