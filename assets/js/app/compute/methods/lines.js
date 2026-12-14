/**
 * @fileoverview The pieces of a method's lines (`code`): the cells, the
 * matrix, the graph and the root a run read, each written the one way, so
 * the lines run as they stand on the AnnData of the dataset (`adata`) with
 * what was computed before them in it.
 *
 * A method's lines are said of what its run read (`inputsRead`: the
 * recipe's inputs by role), not of the options asked alone: an input left
 * to Automatic is in the recipe only. Without a recipe (the method
 * reference, the options as asked) an input left to Automatic is scanpy's
 * own usual one.
 *
 * A root is also said in words here (`rootWords`), beside its lines: both
 * say the same three ways a root is named.
 *
 * @module app/compute/methods/lines
 */

import { matrixValue } from '../../../data/anndata/element-slots.js';
import { formatCount } from '../../../utils/format-units.js';
import { pythonLiteral } from './define-method.js';
import { neighborsNameOf } from './shared.js';

/**
 * An input a run read, as its recipe holds it (`recipe.js`), with whether
 * a graph's own neighbors record is in the dataset for sure (`recorded`).
 *
 * @typedef {{slot: string, key: string|null, modality: string|null, from: {file?: string, result?: string},
 *   columns: [number, number]|null, directed?: boolean, keys?: Record<string, string>, recorded?: boolean}} InputRead
 */

/**
 * What a run read, by input role. A graph a neighbors result made has the
 * record that result wrote beside it (`recorded`); one the file stores, or
 * a notebook pushed, may have none.
 *
 * @param {{inputs: Array<Object>}} recipe
 * @param {(id: string) => ({recipe: {keys: Record<string, string>}}|undefined)} resultOf - The mounted result of an id
 * @returns {Record<string, InputRead>}
 */
export function inputsRead(recipe, resultOf) {
  return Object.fromEntries(recipe.inputs.map(input => {
    const made = typeof input.from.result === 'string' ? resultOf(input.from.result) : undefined;
    return [input.role, { ...input, recorded: typeof made?.recipe.keys.neighbors === 'string' }];
  }));
}

/**
 * The comment that says what is run before a method's lines: what another
 * method computed and they read. None where the file itself holds it.
 *
 * @param {string} call - What computes it
 * @param {string} element - What is read of it (`obsm["X_diffmap"]`)
 * @param {InputRead|undefined} input
 * @returns {string[]}
 */
export function firstCode(call, element, input) {
  return typeof input?.from.file === 'string' ? [] : [`# ${call} first: it reads ${element}`];
}

/** The variable a line holds the rows of `adata` it is computed on in. */
const SUBSET = 'subset';

/**
 * The cells of a method's lines: `adata`, or the rows of it a step was
 * computed on, held in a copy of their own first (`before`), since scanpy
 * writes what it computes into the object it is handed. Cells only the page
 * knows (the visible ones, a page's) are the caller's to say, and a comment
 * asks for them.
 *
 * @param {string|{field: string, categories: string[]}|undefined} cells - A `cells` option's value
 * @param {string} [from] - The object the cells are of
 * @returns {{before: string[], data: string, rows: string}} `rows`: the cells as an expression of `adata`, for lines of
 *   another language
 */
export function cellsCode(cells, from = 'adata') {
  if (cells === 'all' || cells === undefined) return { before: [], data: from, rows: from };
  const { asked, which } = chosenCells(cells, from);
  const rows = `${from}[${which}]`;
  return { before: [...asked, `${SUBSET} = ${rows}.copy()`], data: SUBSET, rows };
}

/** The rows of `from` a `cells` option's value names, and the comment that asks for the ones only the page knows. */
function chosenCells(cells, from) {
  if (cells === 'visible') return { asked: ['# visible_cells: the names of the cells the view showed'], which: 'visible_cells' };
  if (typeof cells === 'string') return { asked: [`# page_cells: the names of the cells of the page ${pythonLiteral(cells.slice('page:'.length))}`], which: 'page_cells' };
  return { asked: [], which: `${from}.obs[${pythonLiteral(cells.field)}].isin(${JSON.stringify(cells.categories)})` };
}

/**
 * The cells and the matrix of the lines of a method that reads the
 * expression matrix: `data` whose X, or whose layer (`layer`, its argument;
 * `layerName`, its name), is the matrix read. `adata.raw` is an object of
 * its own in scanpy, on its own genes, and its lines run on it.
 *
 * @param {{cells?: any, matrix?: string|null}} params
 * @param {Record<string, InputRead>} [read]
 * @returns {{before: string[], data: string, rows: string, layer: string[], layerName: string|null}}
 */
export function matrixCode(params, read = {}) {
  const at = read.matrix;
  const matrix = at === undefined ? params.matrix ?? null : matrixValue(/** @type {any} */ ({ slot: at.slot, key: at.key, modality: at.modality }));
  const before = typeof at?.modality === 'string' ? [`adata = mdata.mod[${pythonLiteral(at.modality)}]`] : [];
  let from = 'adata';
  if (matrix === 'raw') {
    before.push('raw = adata.raw.to_adata()');
    from = 'raw';
  }
  const cells = cellsCode(params.cells, from);
  const layerName = typeof matrix === 'string' && matrix.startsWith('layer:') ? matrix.slice('layer:'.length) : null;
  return { ...cells, before: [...before, ...cells.before], layer: layerName === null ? [] : [`layer=${pythonLiteral(layerName)}`], layerName };
}

/** scanpy's usual graph, its distances and the neighbors record that says both, which a scanpy line names by nothing. */
const USUAL = Object.freeze({ connectivities: 'connectivities', distances: 'distances', record: 'neighbors' });

/** scanpy's suffix of a neighbors result's distances when the result has a name of its own. */
const DISTANCES_SUFFIX = '_distances';

/** The neighbors record of a graph's key, when the key names one (`K_connectivities` is `K`'s), else null. */
const recordOf = key => (key === USUAL.connectivities ? USUAL.record : neighborsNameOf(key));

/** The neighbors record of a distances' key, when the key names one (`K_distances` is `K`'s), else null. */
function recordOfDistances(key) {
  if (key === USUAL.distances) return USUAL.record;
  return key.endsWith(DISTANCES_SUFFIX) && key.length > DISTANCES_SUFFIX.length ? key.slice(0, -DISTANCES_SUFFIX.length) : null;
}

/** The argument that names a neighbors record; none for scanpy's usual one. */
const keyArgument = record => (record === USUAL.record ? [] : [`neighbors_key=${pythonLiteral(record)}`]);

/**
 * A neighbors record as scanpy's functions read one: where the graph and
 * its distances are, `method` (`tl.umap` reads it) and `n_neighbors`
 * (`Neighbors` reads it of every record with params, and `tl.umap` needs
 * the params): the graph's entries a cell, which no method here computes
 * from.
 */
const recordCode = (data, graph, distances) => `{"connectivities_key": ${pythonLiteral(graph)}, "distances_key": ${pythonLiteral(distances)}, "params": {"method": "umap", "n_neighbors": int(${data}.obsp[${pythonLiteral(graph)}].nnz / ${data}.n_obs)}}`;

/**
 * How a method's lines name the neighbor graph it read. scanpy's functions
 * name a graph by its neighbors record (`neighbors_key`), and refuse a
 * graph that has none, so a graph that may have none is given one first
 * (`before`):
 *
 * - a key that names a record (`connectivities`, `K_connectivities`): the
 *   record is added where the dataset has none (`setdefault`), unless a
 *   neighbors result wrote it;
 * - any other key, or a graph counted in place of its distances
 *   (`distances: true`, PAGA's, read undirected): a record of its own, of
 *   the graph's key, the graph standing for its distances.
 *
 * A graph read as distances (`directed`) was found by its record, which is
 * there: where no name says the record, the distances are given one.
 *
 * @param {{graph?: string|null}} params
 * @param {Record<string, InputRead>} read
 * @param {string} data - The object the lines run on
 * @param {{distances?: boolean}} [how] - `distances`: whether the method counts the graph's distances
 * @returns {{before: string[], args: string[]}}
 */
export function graphCode(params, read, data, { distances = false } = {}) {
  const input = read.graph;
  const key = input?.key ?? params.graph ?? null;
  if (key === null) return { before: [], args: [] };
  const own = () => ({ before: [`${data}.uns[${pythonLiteral(key)}] = ${recordCode(data, key, key)}`], args: keyArgument(key) });
  if (input?.directed === true) {
    const record = recordOfDistances(key);
    return record === null ? own() : { before: [], args: keyArgument(record) };
  }
  const record = recordOf(key);
  if (record === null || (distances && input !== undefined)) return own();
  const apart = record === USUAL.record ? USUAL.distances : `${record}${DISTANCES_SUFFIX}`;
  return {
    before: input?.recorded === true ? [] : [`${data}.uns.setdefault(${pythonLiteral(record)}, ${recordCode(data, key, apart)})`],
    args: keyArgument(record),
  };
}

/**
 * The lines that find a root's row (`root`) in `data`. A cell named
 * outright is the row of its original position, which a file prepared for
 * Cellucid says in a column and any other file's rows are in order of; the
 * earliest cell of a category is the end of the first diffusion component
 * inside it facing away from the other cells (`numerics/trajectory-rules.js`,
 * written for a connected graph, as a tutorial picks it).
 *
 * @param {{field: string, category: string, cell: number|null}|null|undefined} root
 * @param {string} data - The object the lines run on
 * @param {string} components - The obsm key of the diffusion components
 * @returns {string[]}
 */
export function rootCode(root, data, components) {
  if (root === null || root === undefined) return ['# root: the row of the cell the order starts from'];
  if (root.cell !== null && root.cell !== undefined) {
    const row = `int(np.flatnonzero(adata.obs.get("cellucid_original_position", np.arange(adata.n_obs)) == ${root.cell})[0])`;
    return [`root = ${row}  # cell ${formatCount(root.cell)}`, ...(data === 'adata' ? [] : [`root = ${data}.obs_names.get_loc(adata.obs_names[root])`])];
  }
  return [
    `cells = np.flatnonzero(${data}.obs[${pythonLiteral(root.field)}] == ${pythonLiteral(root.category)}); dc = ${data}.obsm[${pythonLiteral(components)}][:, ${FIRST_COMPONENT}]`,
    // A cell with no edge has no coordinates (a row of NaN).
    'root = int(cells[np.nanargmin(dc[cells])] if np.nanmean(dc[cells]) <= np.nanmean(np.delete(dc, cells)) else cells[np.nanargmax(dc[cells])])',
  ];
}

/** The column of a diffusion map a root's end is taken on: the first after the stationary one. */
const FIRST_COMPONENT = 1;

/**
 * The root in words, as a step's sentence says it: the cell a run found as
 * the earliest of its category once it ran (its outcome's `root_cell`,
 * which the data guard may withhold), a cell named outright, or the rule.
 *
 * @param {{field: string, category: string, cell: number|null}|null} root
 * @param {{root_cell?: number}|null} outcome
 * @param {any} quote
 * @returns {string}
 */
export function rootWords(root, outcome, quote) {
  if (root === null || root === undefined) return '';
  const of = `${quote.bare(root.category)} (${quote.bare(root.field)})`;
  if (root.cell !== null && root.cell !== undefined) return ` from cell ${formatCount(root.cell)} of ${of}`;
  return typeof outcome?.root_cell === 'number' ? ` from cell ${formatCount(outcome.root_cell)}, the earliest of ${of}` : ` from the earliest cell of ${of}`;
}
