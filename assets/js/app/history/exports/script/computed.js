/**
 * @fileoverview A computed result as lines of a history's script: the lines
 * its method has (`code`, what "In scanpy" shows under Computed), written
 * for an object that already holds the result's cells and, where the method
 * normalizes, the values it reads.
 *
 * - The cells are the script's to take (`script/index.js`), so a method is
 *   asked for its lines on every cell of `adata`.
 * - A method that normalizes the counts first writes over them. The script
 *   makes those values once, in a layer of their own, and the method reads
 *   that layer: the counts stay for the steps after it.
 * - Lines that write over the matrix all the same (a matrix scaled, a tool
 *   that reads `X` alone) run on a copy, which is taken anew after them
 *   (`rewrites`).
 *
 * @module app/history/exports/script/computed
 */

import { matrixValue } from '../../../../data/anndata/element-slots.js';
import { isLibraryValue, isOwnFileValue } from '../../../../data/library/library-value.js';
import { isObjectRecord } from '../../../../utils/exact-record.js';
import { choosesCategories, renamedValue } from '../../../analysis/options/option-schema.js';
import { readsClr } from '../../../compute/kernels/facts/cell-totals.js';
import { keysAt, outputsOf, referenceLanguage, referenceOf, resolvedParams, withheldParams } from '../../../compute/methods/define-method.js';
import { SAYS_FIRST, inputsRead } from '../../../compute/methods/lines.js';
import { PUSHED_METHOD, methodOf } from '../../../compute/methods/index.js';
import { inputFormOf } from '../../../compute/recipe.js';
import { elementName, fieldName, tablesRead } from './names.js';
import { comment, ownFile, python } from './python.js';

/** The lines that make values of the counts in place: normalized to a total, then log1p; of proteins, their centered log ratio. */
const MAKES_VALUES = /^(?:(?:sc\.pp\.(?:normalize_total|log1p)|mu\.prot\.pp\.clr)\((?!adata_ref\b)|(?!adata_ref\b)\w+\.(?:X|layers\["[^"]*"\]) = (?:scipy\.sparse\.diags|mu\.prot\.pp\.clr)\(|import scipy\.sparse$)/;

/** The lines that write over the matrix of the object, or put another in its place. */
const REWRITES = /^adata(?:\.X|\.layers\["[^"]*"\])? = |^(?:sc\.pp\.(?:normalize_total|log1p|scale)|mu\.prot\.pp\.clr)\(adata\b/;

/** A method's call that reads a table: its file, as Python writes its name, and what separates its columns. */
const TABLE_READ = /\bpd\.read_csv\(("(?:[^"\\]|\\.)*"), sep="[^"]*"/;

/** The comment that asks for the reference cells are mapped onto: the script reads it from its file. */
const NAMES_REFERENCE = /^# adata_ref: /;

/**
 * The methods whose package gives other numbers than Cellucid by its nature,
 * each with why (of the run's params and its number of cells, where only some differ): what a person
 * comparing the two should know before they do.
 *
 * @type {Readonly<Record<string, string|((params: any, cells: number|null) => string|null)>>}
 */
export const OTHER_NUMBERS = Object.freeze({
  scrublet: 'the doublets it simulates are drawn at random, so a few cells near the threshold are called otherwise, as with another seed',
  harmony: 'it starts from clusters drawn at random, so the corrected values differ as with another seed',
  // scanpy compares every pair of fewer cells than this, as Cellucid does.
  neighbors: (params, cells) => (cells !== null && cells < 4096 ? null : 'scanpy searches the neighbors of 4,096 cells or more approximately, so a few of each cell\'s neighbors differ'),
  bbknn: 'the neighbors are searched approximately, so a few of each cell\'s neighbors differ',
  umap: 'a layout has no one answer: the same neighborhoods, drawn at other places',
  tsne: 'a layout has no one answer: the same neighborhoods, drawn at other places',
  'draw-graph': 'a layout has no one answer: the same neighborhoods, drawn at other places',
  leiden: 'the clusters are found by a random search, so their borders and their numbers differ as with another seed',
  palantir: 'its waypoints are drawn at random, so the values differ slightly',
  niches: 'the groups are found from random starts and numbered as they come, so their borders and their numbers differ as with another seed',
  'gene-programs': 'the programs are found from random starts, so they differ slightly, and two of nearly the same size may change places',
  edistance: 'the permutations are drawn at random, so the p-values differ slightly',
  mixscape: 'pertpy searches the most alike control cells approximately and starts from a random draw, so a few cells are classed otherwise',
  'neighborhood-enrichment': 'squidpy estimates what chance gives from shuffles, which Cellucid has from a formula, so the scores differ slightly',
  velocity: 'scVelo keeps as many neighbors of every cell as the cell with the fewest has, so the velocities differ slightly',
  'velocity-fates': 'the velocities they follow are scVelo\'s, which differ slightly',
  'label-propagation': 'cells at a border may take another label',
  ingest: params => (/umap/i.test(params.embedding ?? '') ? 'the reference\'s UMAP is drawn anew, so the cells mapped lie at other places on it' : null),
  liana: 'its shuffles are drawn from its own seed, and it finds a pair\'s genes by their names alone',
  'score-genes': params => ((params.flavor ?? 'module') !== 'module' ? null : 'the control genes are drawn at random, so the scores differ slightly'),
  'score-genes-cell-cycle': 'the control genes are drawn at random, so the scores differ slightly',
});

/** The methods that call the groups they find by numbers, which another run gives to other cells. */
export const NUMBERS_ITS_GROUPS = new Set(['leiden', 'niches']);

/** What a method writes of the cells and its lines do not, by output: its package has no such numbers, or only their median. */
const WITHOUT_LINES = Object.freeze({
  'batch-mixing': ['ilisi', 'clisi', 'ilisi_before', 'clisi_before'], velocity: ['spliced_counts', 'unspliced_counts'], 'copy-number': ['arms'],
});

/** The genes by binomial deviance, which no Python package selects: scry's rule. */
function devianceLines({ params, read, data, apart }) {
  const named = usual => python(apart.find(each => each.slot === 'var' && each.usual === usual)?.key ?? usual);
  const matrix = read.matrix === undefined ? 'X' : matrixValue(read.matrix);
  const counts = matrix.startsWith('layer:') ? `${data}.layers[${python(matrix.slice('layer:'.length))}]` : `${data}.X`;
  const batch = read.batches?.key ?? params.batch_key;
  const column = `${data}.obs[${python(batch)}]`;
  return [
    comment('The binomial deviance of the counts, as Bioconductor\'s scry selects genes; scanpy has no such selection'),
    ...(params.min_cells > 0 ? [`enough = np.asarray((${counts} > 0).sum(axis=0)).ravel() >= ${params.min_cells}`] : [`enough = np.full(${data}.n_vars, True)`]),
    batch === null ? `deviance = binomial_deviance(${counts}[:, enough])`
      : `deviance = sum(binomial_deviance(${counts}[np.flatnonzero(${column} == name)][:, enough]) for name in ${column}.dropna().unique())`,
    `${data}.var[${named('binomial_deviance')}] = pd.Series(deviance, index=${data}.var_names[enough])`,
    `${data}.var[${named('highly_variable')}] = ${data}.var_names.isin(${data}.var[${named('binomial_deviance')}].dropna().nlargest(${params.n_top_genes}).index)`,
  ];
}

/** What a run's options were, by the names its fields and their categories had then: the recipe's over what was asked. */
function paramsOf(method, result, withheld) {
  const asked = result.asked?.params ?? {};
  const recipe = { ...(withheld ? withheldParams(result.recipe.params) : result.recipe.params) };
  for (const [key, value] of Object.entries(asked)) {
    // A choice of categories: the recipe holds them as the file stores them, the step as they were called.
    if (isObjectRecord(value) && value.field !== undefined && isObjectRecord(recipe[key])) recipe[key] = { ...recipe[key], ...value, ...(recipe[key].cell === undefined ? {} : { cell: recipe[key].cell }) };
  }
  const params = Object.entries({ ...resolvedParams(method, asked, recipe), cells: 'all' });
  // The script calls every group by its text (`as_shown`).
  return Object.fromEntries(params.map(([key, value]) => [key, choosesCategories(value) ? renamedValue(value, value.field, String) : value]));
}

/**
 * The name a method is given so that its lines write what Cellucid wrote:
 * the asked one, or the one Cellucid numbered beside a result that had it
 * (`leiden_2`); and the elements its lines still write under another name
 * than Cellucid did, for a method that writes fixed names.
 *
 * @param {any} method
 * @param {any} params
 * @param {Array<{slot: string, key: string}>} elements - The result's, in the order of the method's outputs
 * @returns {{given: string|null, apart: Array<{slot: string, usual: string, key: string}>}}
 */
function namesOf(method, params, elements) {
  const outputs = outputsOf(method, params);
  const written = given => {
    const keys = keysAt(method, { params: { ...params, key_added: given } }).written;
    return outputs.map(({ role }) => keys[role]);
  };
  const same = keys => keys.length === elements.length && keys.every((key, at) => key === elements[at].key);
  const asked = params.key_added ?? null;
  if (same(written(asked)) && (asked === null || method.name.form === 'named')) return { given: asked, apart: [] };
  if (method.name.form === 'named') {
    const numbers = new Set(elements.flatMap(({ key }) => [...key.matchAll(/_(\d+)(?=_|$)/g)].map(found => found[1])));
    for (const number of numbers) {
      const name = `${asked ?? method.name.base(params)}_${number}`;
      if (same(written(name))) return { given: name, apart: [] };
    }
  }
  const usual = written(method.name.form === 'named' ? asked : null);
  if (usual.length !== elements.length) return { given: asked, apart: [] };
  return { given: asked, apart: elements.flatMap(({ slot, key }, at) => (usual[at] === key ? [] : [{ slot, usual: usual[at], key }])) };
}

/**
 * A result's lines, on `adata`.
 *
 * @param {{result: any, resultOf: (id: string) => any, overlays: any,
 *   layerOf: (of: {matrix: string, sum: number|null, normalize: boolean, log1p: boolean, totals: string|null, clr: boolean}) => string,
 *   library: (path: string) => string, main?: string|null, withheld?: boolean}} of - `overlays`: the fields as they were called when it ran; `layerOf`: the
 *   layer the script keeps some values in; `main`: the modality of a MuData the script holds
 * @returns {{reference?: string|null, lines: string[], rewrites: boolean, left: string[], notes: string[],
 *   held: Array<{slot: string, key: string}>, without?: Array<{slot: string, key: string}>}} `held`: what no line here computes, to
 *   be read from the session file; `without`: what the lines do not make, to be read from it where a later step reads it
 */
export function resultLines({ result, resultOf, overlays, layerOf, library, main = null, withheld = false }) {
  const elements = result.elements.map(element => ({ slot: element.slot, key: elementName(element) }));
  const held = elements;
  if (result.method === PUSHED_METHOD.id) return { lines: [], rewrites: false, left: ['an array a notebook handed over: it is read from the session file'], notes: [], held };
  const method = methodOf(result.method);
  const elsewhere = [...result.elements, ...result.recipe.inputs].find(({ slot, modality }) => typeof modality === 'string' && modality !== main && !['obs', 'obsm', 'obsp'].includes(slot))?.modality;
  if (elsewhere !== undefined) {
    return { lines: [], rewrites: false, left: [`${method.title} of the modality ${elsewhere}: the script holds ${main}, so what it gave the cells is read from the session file`], notes: [], held: held.filter(({ slot }) => ['obs', 'obsm', 'obsp'].includes(slot)) };
  }
  const recorded = paramsOf(method, result, withheld);
  const { given, apart } = namesOf(method, { ...recorded, cells: result.asked?.params?.cells }, elements);
  const params = { ...recorded, key_added: given };
  const inputs = result.recipe.inputs.map(input => {
    if (input.slot !== 'obs') return { ...input, modality: null };  // the script has taken the modality the matrix is of
    return typeof input.key === 'string' && inputFormOf(input.from) !== 'own' ? { ...input, key: fieldName(overlays, { source: 'obs', key: input.key }) } : input;
  });
  let read = inputsRead({ inputs }, resultOf);
  const written = () => method.code(params, read, result.summary ?? undefined).split('\n').filter(line => !SAYS_FIRST.test(line));
  let lines = written();
  if (referenceLanguage(referenceOf(method, params)) === 'r') {
    if (result.method === 'highly-variable-genes') return { lines: devianceLines({ params, read, data: 'adata', apart }), rewrites: false, left: [], notes: [], held: [] };
    return { lines: lines.map(line => (line.startsWith('#') ? line : `# ${line}`)), rewrites: false, left: [`${method.title}: its reference is an R package, so its lines are in R, as comments, and its result is read from the session file`], notes: [], held };
  }
  // The values it makes of the counts, read from the layer the script keeps them in. The raw matrix is an object of its own, made anew each time.
  const makes = result.method === 'normalize-total' ? [] : lines.filter(line => MAKES_VALUES.test(line));
  if (makes.length > 0 && read.matrix !== undefined && read.matrix.slot !== 'raw') {
    const layer = layerOf({
      matrix: matrixValue({ slot: read.matrix.slot, key: read.matrix.key, modality: null }), sum: params.target_sum ?? null,
      totals: params.totals?.source === 'stored' ? params.totals.key : null, clr: readsClr(params),
      normalize: makes.some(line => !line.startsWith('sc.pp.log1p')), log1p: makes.some(line => line.includes('log1p')),
    });
    read = { ...read, matrix: { ...read.matrix, slot: 'layers', key: layer } };
    lines = written().filter(line => !MAKES_VALUES.test(line));
  }
  // A table is read from where it is: one of the library from the library, one of the person's own from the session file, in the library's columns.
  const files = Object.values(params).filter(isLibraryValue);
  lines = lines.map(line => files.reduce((read, value) => (isOwnFileValue(value)
    ? read.replace(TABLE_READ, (call, name) => (name === python(value.file) ? `pd.read_csv(${ownFile(value)}, sep="\\t"` : call))
    : read.replace(python(`${value.entry}.tsv.gz`), () => python(library(`${value.entry}/${value.version}/${value.entry}.tsv.gz`)))), line));
  // A library file's genes by the names the data have for them, as Cellucid finds them.
  const tables = tablesRead(result.elements.map(({ about }) => about));
  const table = tables.names === null ? 'None' : python(library(tables.names));
  if (result.method === 'ulm') lines = lines.flatMap(line => (/^net = /.test(line) ? [line, `net = net.assign(target=names_here(net["target"], adata, ${table})).drop_duplicates(["source", "target"])`] : [line]));
  if (result.method === 'copy-number') lines = lines.flatMap(line => (/^places = pd\.read_csv/.test(line) ? [line, `places["symbol"] = names_here(places["symbol"].fillna(""), adata, ${table})`] : [line]));
  const model = result.method === 'celltypist' ? /\bmodel=("[^"]+")/.exec(lines.join('\n'))?.[1] ?? null : null;
  if (model !== null) {
    lines = [
      ...(params.model?.entry === undefined ? [] : [`celltypist.models.download_models(model=${model})`]), `model = model_here(${model}, adata, ${table})`, ...lines.map(line => line.replace(`model=${model}`, 'model=model')),
    ];
  }
  const other = OTHER_NUMBERS[result.method] ?? null;
  const note = typeof other === 'function' ? other(params, result.recipe.scope?.n ?? null) : other;
  if (apart.length > 0) {
    lines = [
      `names = {${apart.map(({ slot, usual, key }) => `(${python(slot)}, ${python(usual)}): ${python(key)}`).join(', ')}}`,
      'kept = set_aside(adata, names)', ...lines, 'name_apart(adata, names, kept)',
    ];
  }
  // The reference cells are mapped onto is another file, which the person names where the script opens.
  const reference = lines.some(line => NAMES_REFERENCE.test(line)) ? String(params.reference) : null;
  if (reference !== null) {
    const part = typeof params.reference_modality === 'string' ? `, ${python(params.reference_modality)}` : '';
    lines = lines.map(line => (NAMES_REFERENCE.test(line) ? `adata_ref = reference_of(${python(reference)}${part})` : line));
  }
  // The values ingest searched the neighbors in, which it leaves in the object.
  if (result.method === 'ingest') lines.push('adata.obsm.pop("rep", None)');
  const left = tables.orthologs === null ? [] : [`${method.title}: the genes of another organism, which Cellucid found by their orthologs`];
  if (reference !== null && typeof params.reference_cells === 'number') left.push(`${method.title}: Cellucid read a part of the reference's cells, drawn at random, and the script reads all`);
  const roles = outputsOf(method, params).map(({ role }) => role);
  const without = elements.filter((_, at) => WITHOUT_LINES[result.method]?.includes(roles[at]));
  return { reference, lines, rewrites: lines.some(line => REWRITES.test(line)), left, notes: note === null ? [] : [`${note}`], held: [], without };
}
