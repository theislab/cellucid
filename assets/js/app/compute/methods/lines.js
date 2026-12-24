/**
 * @fileoverview The pieces of a method's lines (`code`): the cells, the
 * matrix, the graph and the root a run read, each written the one way, so
 * the lines run as they stand on the AnnData of the dataset (`adata`) with
 * what was computed before them in it. Of a MuData the lines before them
 * make that object (`codeOnFile`), so a method names every column and array
 * of the cells as Cellucid shows it, whatever the file is.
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

import { matrixValue, ownRef } from '../../../data/anndata/element-slots.js';
import { formatCount } from '../../../utils/format-units.js';
import { AUTOMATIC_CELLS, cellScopeParts, pageNamedBy } from '../../analysis/shared/cell-scope.js';
import { inputFormOf } from '../recipe.js';
import { inputOfRole, pythonLiteral, referenceLanguage, referenceOf } from './define-method.js';
import { neighborsNameOf } from './shared.js';

/**
 * An input a run read, as its recipe holds it (`recipe.js`), with whether
 * a graph's own neighbors record is in the dataset for sure (`recorded`).
 *
 * @typedef {{role: string, slot: string, key: string|null, modality: string|null, from: import('../recipe.js').InputFrom,
 *   columns: [number, number]|null, directed?: boolean, gene?: string, keys?: Record<string, string>, recorded?: boolean, without?: {names: string|null, patterns: Array<{family: string, source: string, flags: string}>}}} InputRead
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
 * method computed and they read. None where the file itself holds it, or a
 * field of the person's own does (`codeOnFile` says that one).
 *
 * @param {string} call - What computes it
 * @param {string} element - What is read of it (`obsm["X_diffmap"]`)
 * @param {InputRead|undefined} input
 * @returns {string[]}
 */
export function firstCode(call, element, input) {
  return input === undefined || inputFormOf(input.from) === 'result' ? [`# ${call} first: it reads ${element}`] : [];
}

/** The var column a method's lines mark the proteins of a panel in that are no isotype control and no hashtag. */
const MARKERS = 'marker';

/**
 * The genes a method's lines read: the var column that marks them (null:
 * every gene), the comment that asks for it where another method computed it
 * (`first`), and the line that writes it on `data` where the run left genes
 * out by their names (`marks`).
 *
 * @param {string|null} asked - The column the options name; null: every gene
 * @param {InputRead|undefined} input - The selection the run read
 * @param {string} data - The object the lines run on
 * @returns {{genes: string|null, first: string[], marks: string[]}}
 */
export function selectionCode(asked, input, data) {
  if (asked === null) return { genes: null, first: [], marks: [] };
  if (input?.without !== undefined) {
    const { names, patterns } = input.without;
    const source = patterns.map(pattern => pattern.source).join('|');
    const named = names === null ? `${data}.var_names` : `${data}.var[${pythonLiteral(names)}].astype(str)`;
    return { genes: MARKERS, first: [], marks: [`${data}.var[${pythonLiteral(MARKERS)}] = ~${named}.str.contains(r"${source}", case=False)`] };
  }
  const genes = input === undefined ? asked : input.key;
  return { genes, first: genes === null ? [] : firstCode('sc.pp.highly_variable_genes', `var[${pythonLiteral(genes)}]`, input), marks: [] };
}

/**
 * A run as its lines are said: the method, its options as they ran, and what it read, by the names the fields have now.
 *
 * @typedef {{method: Object, params: Record<string, any>, inputs: ReadonlyArray<InputRead>}} RunSaid
 */

/** What a run read of its own dataset, not of a reference. */
const ownInputs = ({ method, inputs }) => inputs.filter(({ role }) => inputOfRole(method, role).source !== 'reference');

/**
 * A MuData as a run's lines are said of it: its modalities, a method by its
 * id, the run that made a computed result (null: one let go), and the
 * computed result a column of the cells is of (null: of none).
 *
 * @typedef {{modalities: ReadonlyArray<string>, methodOf: (id: string) => Object, runOf: (id: string) => (RunSaid|null),
 *   madeBy: (key: string) => (string|null)}} MuDataSaid
 */

/**
 * What a run read of the cells and of the unstructured slot, by slot and the
 * name Cellucid shows, a graph first: its inputs, a result with each element
 * read of it (`keys`: a diffusion map's array and its eigenvalues), and the
 * columns its recipe names among its options (the one its cells are chosen
 * by, and the totals its values were divided by).
 *
 * @param {RunSaid} run
 * @param {MuDataSaid} file
 * @returns {Array<{slot: string, key: string, from?: import('../recipe.js').InputFrom, directed?: boolean, recorded?: boolean}>}
 */
function elementsRead(run, file) {
  const { cells, totals, x_values: x, y_values: y } = run.params;
  const columns = [cells?.field, totals?.source === 'stored' ? totals.key : null, x?.field, y?.field];
  const inputs = ownInputs(run).flatMap(input => {
    if (input.keys === undefined) return [input];
    const { superset } = file.methodOf(inputOfRole(run.method, input.role).of);
    return Object.entries(input.keys).map(([role, key]) => ({ slot: superset.find(output => output.role === role).slot, key, from: input.from }));
  });
  const read = [...inputs, ...columns.map(key => ({ slot: 'obs', key }))];
  return ['obsp', 'obsm', 'obs', 'uns'].flatMap(slot => read.filter(input => input.slot === slot && typeof input.key === 'string'));
}

/**
 * Where a MuData holds an element a run read: a modality's own by its
 * key there, and anything else on the whole object (`modality` null). What
 * another run made is where that run's lines wrote it, and on the whole
 * object in a copy Cellucid saved (`made`: in either).
 *
 * @param {{slot: string, key: string, from?: import('../recipe.js').InputFrom}} element - By the name Cellucid shows
 * @param {MuDataSaid} file
 * @returns {{key: string, modality: string|null, made: boolean}}
 */
function heldIn({ slot, key, from }, file) {
  const own = ownRef({ slot, key }, file.modalities);
  const result = own.modality !== null ? null : from === undefined ? file.madeBy(key) : 'result' in from ? from.result : null;
  const maker = result === null ? null : file.runOf(result);
  const modality = maker === null ? own.modality : modalityOfLines(maker, file);
  return { key: own.key, modality, made: maker !== null && modality !== null };
}

/**
 * The modality of a MuData a run's lines run on: the one its matrix, a
 * column of the genes or a record it read is of, else the one a graph or an
 * array of the cells it read is of, whose cells are the ones with a row
 * there (scanpy takes no cell without one). Null: the cells of the whole
 * object, as of a run that reads single genes (`gene`), each of its own
 * modality.
 *
 * @param {RunSaid} run
 * @param {MuDataSaid} file
 * @returns {string|null}
 */
function modalityOfLines(run, file) {
  const named = ownInputs(run).find(({ gene, modality }) => gene === undefined && typeof modality === 'string')?.modality ?? null;
  return named ?? elementsRead(run, file).filter(({ slot }) => slot === 'obsp' || slot === 'obsm').map(element => heldIn(element, file).modality).find(modality => modality !== null) ?? null;
}

/**
 * The lines that make the object a run's lines run on of a MuData: the
 * modality, or the whole object (scanpy takes a MuData where it reads no
 * genes), with what they read of its cells under the name Cellucid shows it
 * by. A modality's own column is `rna:n_counts` there and `n_counts` in the
 * modality, and a column of the MuData's own is in no modality. pandas puts
 * a column on the cells of the same names, and a cell its modality did not
 * measure is left without a value.
 *
 * @param {RunSaid} run
 * @param {MuDataSaid} file
 * @returns {string[]}
 */
function objectCode(run, file) {
  const main = modalityOfLines(run, file);
  const part = modality => (modality === null ? 'mdata' : `mdata.mod[${pythonLiteral(modality)}]`);
  const lines = [`adata = ${part(main)}`];
  for (const element of elementsRead(run, file)) {
    const { slot, key: name } = element;
    const { key, modality, made } = heldIn(element, file);
    if (!made && modality === main && key === name) continue;
    if (made) lines.push(`held = mdata if ${pythonLiteral(key)} in mdata.${slot} else ${part(modality)}  # a copy Cellucid saved holds it on the whole object`);
    const there = made ? 'held' : modality === main ? 'adata' : part(modality);
    const at = object => `${object}.${slot}[${pythonLiteral(key)}]`;
    let value = at(there);
    // mudata says which cells a modality measured in a mask of its own, which Cellucid shows as a column of yes and no.
    if (slot === 'obs' && key === MEASURED && modality !== null) value = `adata.obs_names.isin(${there}.obs_names)`;
    else if (slot === 'obsm' && there !== 'adata') value = `pd.DataFrame(${value}, ${there}.obs_names).reindex(adata.obs_names).to_numpy()`;
    else if (slot === 'obsp' && there !== 'adata') value = at(`${there}[adata.obs_names]`);
    lines.push(`adata.${slot}[${pythonLiteral(name)}] = ${value}`);
    // The neighbors record `graphCode` takes for there comes with its graph.
    const recordIn = element.directed === true ? recordOfDistances : element.recorded === true ? recordOf : () => null;
    if (slot === 'obsp' && recordIn(name) !== null) lines.push(`adata.uns[${pythonLiteral(recordIn(name))}] = ${there}.uns[${pythonLiteral(recordIn(key))}]`);
  }
  return [...new Set(lines)];
}

/** A modality's column of the cells it measured (`rna:measured`), which the reader makes of mudata's mask (`views/mudata.js`). */
const MEASURED = 'measured';

/** The comment that asks for what a method reads to be computed first (`firstCode`). */
export const SAYS_FIRST = /^# .+ first: it reads /;

/**
 * A result's lines as they run on the dataset's file: after a comment for
 * each field of the person's own it read, which the object they start from
 * does not hold until the session is applied to it, and, of a MuData, after
 * the lines that make that object (`objectCode`).
 *
 * @param {string} code - The method's lines
 * @param {RunSaid} run
 * @param {MuDataSaid|null} [file] - Null where the dataset is one AnnData
 * @returns {string}
 */
export function codeOnFile(code, run, file = null) {
  const own = new Set(run.inputs.filter(input => inputFormOf(input.from) === 'own').map(input => input.key));
  const said = [...own].map(key => `# obs[${pythonLiteral(key)}] is a field made in Cellucid: apply the session to your object first`);
  if (file === null || referenceLanguage(referenceOf(run.method, run.params)) === 'r') return [...said, code].join('\n');
  const lines = code.split('\n');
  return [...said, ...lines.filter(line => SAYS_FIRST.test(line)), ...objectCode(run, file), ...lines.filter(line => !SAYS_FIRST.test(line))].join('\n');
}

/** The variable a line holds the rows of `adata` it is computed on in. */
const SUBSET = 'subset';

/**
 * The cells of a method's lines: `adata`, or the rows of it a step was
 * computed on, held in a copy of their own first (`before`), since scanpy
 * writes what it computes into the object it is handed. Cells only the page
 * knows (the visible ones, those of categories among them, a page's) are the
 * caller's to say, and a comment asks for them. Options not run yet (Automatic, where no view says what it
 * stands for) are of every cell.
 *
 * @param {string|{field: string, categories: string[], among?: 'all'|'visible'}|undefined} cells - A `cells` option's value
 * @param {string} [from] - The object the cells are of
 * @returns {{before: string[], data: string, rows: string}} `rows`: the cells as an expression of `adata`, for lines of
 *   another language
 */
export function cellsCode(cells, from = 'adata') {
  if (cells === 'all' || cells === AUTOMATIC_CELLS || cells === undefined) return { before: [], data: from, rows: from };
  const { asked, which } = chosenCells(cells, from);
  const rows = `${from}[${which}]`;
  return { before: [...asked, `${SUBSET} = ${rows}.copy()`], data: SUBSET, rows };
}

/** The rows of `from` a `cells` option's value names, and the comment that asks for the ones only the page knows. */
function chosenCells(cells, from) {
  const { among } = cellScopeParts(cells);
  const visible = '# visible_cells: the names of the cells the view showed';
  if (cells === 'visible') return { asked: [visible], which: 'visible_cells' };
  const page = pageNamedBy(cells);
  if (page !== null) return { asked: [`# page_cells: the names of the cells of the page ${pythonLiteral(page)}${among === 'visible' ? ' the view showed' : ''}`], which: 'page_cells' };
  const chosen = `${from}.obs[${pythonLiteral(cells.field)}].isin(${pythonLiteral(cells.categories)})`;
  return among === 'visible' ? { asked: [visible], which: `${chosen} & ${from}.obs_names.isin(visible_cells)` } : { asked: [], which: chosen };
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
  const before = [];
  let from = 'adata';
  if (matrix === 'raw') {
    before.push('raw = adata.raw.to_adata()');
    from = 'raw';
  }
  const cells = cellsCode(params.cells, from);
  const layerName = typeof matrix === 'string' && matrix.startsWith('layer:') ? matrix.slice('layer:'.length) : null;
  return { ...cells, before: [...before, ...cells.before], layer: layerName === null ? [] : [`layer=${pythonLiteral(layerName)}`], layerName };
}

/** An R string. */
export const rString = value => JSON.stringify(String(value));

/**
 * A column of numbers, or of yes and no, for a function of `reader` that
 * takes a field and categories of it as text only: `field` and `categories`
 * as code, and the lines before them that make a column of text beside it on
 * the AnnData `data` names, its categories named as Python writes them. Null
 * for a column of text, which is given as it is.
 *
 * @param {{field: string, categories: ReadonlyArray<string|number|boolean>}} asked
 * @param {string} data
 * @param {string} reader - The package, by name
 * @returns {{before: string[], field: string, categories: string}|null}
 */
export function asTextCode({ field, categories }, data, reader) {
  if (categories.every(category => typeof category === 'string')) return null;
  const column = `${data}.obs[${pythonLiteral(field)}]`;
  const text = pythonLiteral(`${field}_text`);
  return {
    before: [
      `kinds = ${column}.cat.categories; named = [str(each) for each in kinds[kinds.get_indexer(${pythonLiteral(categories)})]]`,
      `${data}.obs[${text}] = ${column}.cat.rename_categories(str)  # ${reader} takes categories of text`,
    ],
    field: text,
    categories: 'named',
  };
}

/**
 * A category as an R literal of what its column holds, as `pythonLiteral` is
 * one in Python. A whole number is an integer (`100000L`): R compares a
 * factor's levels with the text of the number, and that of 100000 is "1e+05".
 */
export function rCategory(value) {
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return Number.isInteger(value) && Math.abs(value) < 2 ** 31 ? `${value}L` : String(value);
  return rString(value);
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
export const recordCode = (data, graph, distances) => `{"connectivities_key": ${pythonLiteral(graph)}, "distances_key": ${pythonLiteral(distances)}, "params": {"method": "umap", "n_neighbors": int(${data}.obsp[${pythonLiteral(graph)}].nnz / ${data}.n_obs)}}`;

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
    `cells = np.flatnonzero(${data}.obs[${pythonLiteral(root.field)}] == ${pythonLiteral(root.category)}); first = ${data}.obsm[${pythonLiteral(components)}][:, ${FIRST_COMPONENT}]`,
    // A cell with no edge has no coordinates (a row of NaN).
    'root = int(cells[np.nanargmin(first[cells])] if np.nanmean(first[cells]) <= np.nanmean(np.delete(first, cells)) else cells[np.nanargmax(first[cells])])',
  ];
}

/** The column of a diffusion map a root's end is taken on: the first after the stationary one. */
const FIRST_COMPONENT = 1;

/**
 * The root in words, as a step's sentence says it: the cell a run found as
 * the earliest of its category once it ran (its outcome's `root_cell`,
 * which the data guard may withhold), a cell named outright, by its original
 * position or its obs name as it was asked, or the rule.
 *
 * @param {{field: string, category: string, cell: number|string|null}|null} root
 * @param {{root_cell?: number}|null} outcome
 * @param {any} quote
 * @returns {string}
 */
export function rootWords(root, outcome, quote) {
  if (root === null || root === undefined) return '';
  const of = `${quote.bare(root.category)} (${quote.bare(root.field)})`;
  if (root.cell !== null && root.cell !== undefined) {
    return ` from cell ${typeof root.cell === 'string' ? quote.bare(root.cell) : formatCount(root.cell)} of ${of}`;
  }
  return typeof outcome?.root_cell === 'number' ? ` from cell ${formatCount(outcome.root_cell)}, the earliest of ${of}` : ` from the earliest cell of ${of}`;
}
