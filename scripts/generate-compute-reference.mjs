#!/usr/bin/env node
/**
 * Write the method reference page of Compute from the method registry
 * (`assets/js/app/compute/methods/`): every method with its options and
 * their defaults, what it reads and what is computed first when that is
 * missing, the keys it writes and when, the numbers it answers, what it
 * stands for and the lines that ask for the same, its diagnostics, where its
 * results differ from what it stands for, and what to cite.
 *
 *   node scripts/generate-compute-reference.mjs           # write it
 *   node scripts/generate-compute-reference.mjs --check   # exit 1 when it is stale or missing
 *   node scripts/generate-compute-reference.mjs --out <file>
 *
 * The page lives in the shared docs site (`cellucid-python/docs`, found
 * through CELLUCID_PYTHON_DOCS, else the sibling checkout):
 * `user_guide/web_app/h_analysis/15_compute_method_reference.md`.
 * `tests/compute-methods-contract.test.mjs` fails while it differs from what
 * this writes, so a method or an option added cannot leave the docs behind.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { pythonDocsRoot } from './shared-files.mjs';
import { toolNameOf } from '../assets/js/app/actions/catalog.js';
import { categoriesOfValue, optionValuesWords } from '../assets/js/app/analysis/options/option-schema.js';
import { cellsTaken } from '../assets/js/app/analysis/shared/cells-taken.js';
import '../assets/js/app/compute/kernels/index.js';
import { METHODS, METHOD_FAMILIES, SHARED_OPTIONS_HEADING, methodOf, referenceWords, requiresSentence } from '../assets/js/app/compute/methods/index.js';
import {
  ADVANCED_GROUP, INPUT_KINDS, SHOW_OPTION, findsControl, follower, instanceRole, isSharedOption, keysAt, parameterGrid, referenceLanguage, referenceName, referenceOf, supersetOf,
} from '../assets/js/app/compute/methods/define-method.js';
import { LANDINGS, OUTSIDE_RULES, STRUCTURES, STRUCTURE_ENCODINGS } from '../assets/js/app/compute/structures.js';
import { upperFirst } from '../assets/js/utils/text-case.js';
import { wasStarted } from './lib/started.mjs';

/** Where the page is, inside the docs tree. */
export const COMPUTE_REFERENCE_PAGE = path.join('user_guide', 'web_app', 'h_analysis', '15_compute_method_reference.md');

/** The page's path for `env`. */
export function computeReferencePath(env = process.env) {
  return path.join(pythonDocsRoot(env), COMPUTE_REFERENCE_PAGE);
}

/** The target a method's section of the page is found under. */
export const referenceTarget = id => `compute-reference-${id}`;

/**
 * The data the page writes each method at: what a run reads decides what
 * its Automatic choices resolve to (gene selection's flavour, PCA's
 * values), so a method is written as a run on a matrix of counts resolves
 * it and as one on a matrix that is not counts does, and the page says
 * which where the two differ.
 */
export const STATED_SHAPES = Object.freeze([
  Object.freeze({ id: 'counts', words: 'on counts', holdsCounts: true }),
  Object.freeze({ id: 'stored', words: 'on a matrix that is not counts', holdsCounts: false }),
]);

/** The cells, genes and latent columns of the dataset a stated shape is of: a dataset of the size of the PBMC's. */
const STATED_CELLS = 10_000;
const STATED_GENES = 20_000;
const STATED_LATENT = 50;
/** The view of it: every cell shown. */
const STATED_VIEW = Object.freeze({ getFilteredCount: () => ({ shown: STATED_CELLS, total: STATED_CELLS }) });

/** The layout of 2 dimensions a stated shape holds, and its other dimension. */
const STATED_LAYOUT = Object.freeze({ key: 'X_umap', dims: 2 });
const otherDimension = ({ dims }) => (dims === 2 ? { key: 'X_umap_3d', dims: 3 } : { key: 'X_umap', dims: 2 });

/**
 * The embeddings a plan of `method` reads at the options `asked`, by its
 * inputs' roles (`shape.embeddings`): the first `layout`, a second its
 * other dimension (`X_umap_3d` beside `X_umap`), none for one whose option
 * says none (`false`). What the method contract and the data guard's
 * checks hand a kernel too.
 *
 * @param {{inputs: ReadonlyArray<{role: string, kind: string, option: string|null}>}} method
 * @param {Object} asked
 * @param {{key: string, dims: number}} [layout]
 * @param {'open'|'reference'} [source] - The dataset whose inputs they are: the one open, or the reference
 * @returns {Record<string, {key: string, dims: number}|null>}
 */
export function embeddingsRead(method, asked, layout = STATED_LAYOUT, source = 'open') {
  return Object.fromEntries(method.inputs.filter(input => input.kind === 'embedding' && (input.source ?? 'open') === source)
    .map((input, at) => [input.role, asked[input.option] === false ? null : at === 0 ? layout : otherDimension(layout)]));
}

/** The labeling a stated shape groups the cells by: a batch field of two. */
const STATED_LABELING = Object.freeze({ key: 'clusters', categories: 2 });

/**
 * The labelings a plan of `method` reads at the options `asked`, by its
 * inputs' roles (`shape.labelings`): `labeling` for each, none for one whose
 * option says none (`false`) or is hidden at `asked`; a list of labelings
 * one a key it names (its Automatic one, unless Automatic is none), by its
 * instance's role (`labels.0`), and nothing where it says none or there is
 * no labeling. What the method contract and the data guard's checks hand a
 * kernel too.
 *
 * @param {{inputs: ReadonlyArray<{role: string, kind: string, option: string|null}>, options: {isVisible: Function, entry: Function}}} method
 * @param {Object} asked
 * @param {{key: string, categories: number|null}|null} [labeling]
 * @param {'open'|'reference'} [source] - The dataset whose inputs they are: the one open, or the reference
 * @returns {Record<string, {key: string, categories: number|null}|null>}
 */
export function labelingsRead(method, asked, labeling = STATED_LABELING, source = 'open') {
  return Object.fromEntries(method.inputs.filter(input => ['labeling', 'labelings'].includes(input.kind) && (input.source ?? 'open') === source)
    .flatMap(input => {
      const none = asked[input.option] === false || !method.options.isVisible(input.option, asked);
      if (input.kind === 'labeling') return [[input.role, none ? null : labeling]];
      if (none || labeling === null) return [];
      const keys = asked[input.option] ?? (method.options.entry(input.option).automatic === 'none' ? [] : [labeling.key]);
      return keys.map((key, at) => [instanceRole(input.role, at), { ...labeling, key }]);
    }));
}

/**
 * What each input of a value a cell reads where a run is asked `asked`, as a
 * plan hands it to a kernel (`shape.values`): a gene's values as stored,
 * nothing said of a number of the cells.
 *
 * @param {{inputs: ReadonlyArray<{role: string, kind: string, option: string|null}>}} method
 * @param {Object} asked
 * @returns {Record<string, {record?: null}>}
 */
export function valuesRead(method, asked) {
  return Object.fromEntries(method.inputs.filter(input => input.kind === 'value').map(input => [input.role, asked[input.option]?.type === 'gene_expression' ? { record: null } : {}]));
}

/**
 * The latent spaces of one modality each that a plan of `method` reads at
 * the options `asked`, by their inputs' roles (`shape.latents`): the one an
 * option names, else its modality's usual one, `width` columns each. Empty
 * for a method that reads one latent space of whatever was measured
 * (`shape.width`).
 *
 * @param {{inputs: ReadonlyArray<{role: string, kind: string, option: string|null, measures?: string|null}>}} method
 * @param {Object} asked
 * @param {number} [width]
 * @returns {{latents?: Record<string, {key: string, width: number}>}}
 */
export function latentsRead(method, asked, width = STATED_LATENT) {
  const read = method.inputs.filter(input => input.kind === 'latent' && (input.measures ?? null) !== null);
  if (read.length === 0) return {};
  return { latents: Object.fromEntries(read.map(input => [input.role, { key: asked[input.option] ?? (input.measures === 'proteins' ? 'prot:X_pca' : 'X_pca'), width }])) };
}

/** The control Automatic finds in a stated shape: one category of three. */
const STATED_CONTROL = Object.freeze({ field: 'gene_target', categories: Object.freeze(['NT']) });

/**
 * The categories a plan of `method` reads, as it places them on the cells
 * (`shape.categories`): those `asked` names, else the control Automatic
 * finds by its name (`automatic: 'control'`); in a field that holds two more,
 * an even share of the `cells` each. Nothing where none are read. What the
 * contracts of the methods and the data guard's checks hand a kernel too.
 *
 * @param {{inputs: ReadonlyArray<{kind: string, option: string|null}>, options: Object}} method
 * @param {Object} asked
 * @param {number} [cells]
 * @returns {{categories?: {field: string, categories: string[], codes: number[], cells: number[], all: string[]}}}
 */
export function categoriesRead(method, asked, cells = STATED_CELLS) {
  const input = method.inputs.find(each => each.kind === 'categories');
  const read = input === undefined ? null : asked[input.option] ?? (findsControl(method, input.option) ? STATED_CONTROL : null);
  if (read === null) return {};
  const categories = categoriesOfValue(read);
  const all = [...categories, 'STAT1', 'JAK2'];
  return { categories: { field: read.field, categories, codes: categories.map((_, at) => at), cells: categories.map(() => Math.floor(cells / all.length)), all } };
}

/** The decomposition a stated reference's latent space is of: scanpy's PCA of every gene, its record keeping no means. */
const STATED_DECOMPOSITION = Object.freeze({ key: 'PCs', origin: 'stored', zeroCenter: true, scale: false, values: null, rows: null, latent: true, mean: false, std: false });

/** Each method's usual recipes and every recipe, each resolved once (`usualRecipes`, `recipesOf`). */
const usualOf = new Map();
const recipesByMethod = new Map();

/** The genes of a stated shape by their ids, one list for every shape of a count. */
const statedGenes = (() => {
  const held = new Map();
  return count => held.get(count) ?? held.set(count, Object.freeze(Array.from({ length: count }, (_, gene) => `GENE${gene}`))).get(count);
})();

/**
 * What a plan of a method that reads another dataset hands its kernel of
 * the two datasets (`resolve.js`), beside `shape`, the dataset open's: the
 * genes of each by their ids (`shape.genes`, the same genes on both), and
 * the reference (`shape.reference`): of `shape`'s size, each embedding and
 * labeling it reads there (`embeddingsRead`, `labelingsRead`), and the
 * decomposition each latent space it reads there is of, of the latent's
 * columns and its loadings of the same genes (`STATED_DECOMPOSITION`).
 * Nothing for a method that reads one
 * dataset.
 *
 * @param {{inputs: ReadonlyArray<{role: string, kind: string, option: string|null, source: string}>, options: Object}} method
 * @param {Object} asked
 * @param {{cells: number, width?: number, target_sum: number, totals: Object, expression: {genes: number, holdsCounts: boolean|null}}} shape
 * @param {{labeling?: Object|null}} [read] - The labeling each labeling input reads (`labelingsRead`)
 * @returns {Object}
 */
export function referenceRead(method, asked, shape, { labeling = STATED_LABELING } = {}) {
  if (!method.options.entries.some(entry => entry.kind === 'dataset')) return {};
  const genes = { ids: statedGenes(shape.expression.genes), names: null };
  const decompositions = Object.fromEntries(method.inputs.filter(input => input.kind === 'latent' && input.source === 'reference')
    .map(input => [input.role, { ...STATED_DECOMPOSITION, components: shape.width ?? STATED_LATENT, genes }]));
  return {
    genes,
    reference: {
      cells: shape.cells, target_sum: shape.target_sum, totals: shape.totals, expression: shape.expression, genes,
      embeddings: embeddingsRead(method, asked, STATED_LAYOUT, 'reference'), labelings: labelingsRead(method, asked, labeling, 'reference'),
      decompositions, curve: null,
    },
  };
}

/**
 * The names of the features of a stated shape's matrix, as a plan hands them
 * to a kernel that finds what it reads by them (`readsNames`): those of a
 * modality of what the matrix is of. Nothing for any other.
 *
 * @param {{inputs: ReadonlyArray<{kind: string, measures?: string|null}>, kernel: {readsNames?: boolean}}} method
 * @param {number} genes
 * @returns {{genes?: {ids: ReadonlyArray<string>, names: null, role: string|null}}}
 */
export function namesRead(method, genes) {
  if (method.kernel.readsNames !== true) return {};
  return { genes: { ids: statedGenes(genes), names: null, role: method.inputs.find(input => input.kind === 'expression')?.measures ?? null } };
}

/**
 * What a plan hands a kernel of the data (`resolve.js`) at a stated shape:
 * a matrix by cells, every gene selected, normalised to 10,000 by totals
 * summed from it, a latent space, each embedding `method` reads at `asked`
 * (`embeddingsRead`; their rows not read: no sizes), a graph with its
 * distances, each labeling it reads a batch field of two
 * (`labelingsRead`), each value a cell it reads (`valuesRead`) and the
 * categories it reads (`categoriesRead`); of a method that reads another dataset, that dataset
 * (`referenceRead`), and of one that finds its features by name, their names (`namesRead`).
 *
 * @param {{holdsCounts: boolean}} stated - Of `STATED_SHAPES`
 * @param {{inputs: ReadonlyArray<{role: string, kind: string, option: string|null}>}} method
 * @param {Object} asked
 */
export function statedShape({ holdsCounts }, method, asked) {
  const shape = {
    cells: STATED_CELLS, width: STATED_LATENT, embeddings: embeddingsRead(method, asked), sized: null, entriesMost: STATED_CELLS * 15, distances: true,
    labelings: labelingsRead(method, asked), values: valuesRead(method, asked), ...categoriesRead(method, asked), log1p: null,
    target_sum: 10_000, totals: { source: 'summed' }, genesSelected: STATED_GENES,
    expression: { genes: STATED_GENES, selected: STATED_GENES, entries: STATED_CELLS * 2_000, orientation: 'cells', holdsCounts, varAxis: 'var' },
  };
  // A library file a run always reads is one of the run's, whatever it holds: only a kernel that may do without one asks.
  const files = method.inputs.filter(input => input.kind === 'library' && method.options.entry(input.option).automatic === 'beside' && method.options.entry(input.option).explicitNone === undefined);
  const libraries = files.length === 0 ? {} : { libraries: Object.fromEntries(files.map(input => [input.role, {}])) };
  return { ...shape, ...libraries, ...latentsRead(method, asked), ...namesRead(method, STATED_GENES), ...referenceRead(method, asked, shape) };
}

/**
 * The params of the recipe a run asked `asked` resolves to at `shape` (its
 * kernel's, over the asked), or null where such a run is refused (a flavour
 * that models counts, on a matrix of none). Only a recipe is written: what a
 * method stands for and its lines are of what a run resolved, never of an
 * Automatic choice: its cells are those of a view that hides none.
 *
 * @param {Object} method
 * @param {Object} asked
 * @param {Object} shape
 * @returns {Object|null}
 */
export function recipeAt(method, asked, shape) {
  let resolved;
  try {
    resolved = method.kernel.resolve(asked, shape);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  return { ...asked, cells: cellsTaken(asked.cells, STATED_VIEW), ...resolved.params };
}


/**
 * A method's recipe at its defaults on each stated shape where a run is not
 * refused, with what it stands for there. A method whose defaults leave an
 * option a person must name with nothing (a gene list to score) is written
 * at the first point of its grid that names one (`parameterGrid`).
 */
function usualRecipes(method) {
  let usual = usualOf.get(method);
  if (usual === undefined) usualOf.set(method, (usual = Object.freeze(usualRecipesResolved(method))));
  return usual;
}
function usualRecipesResolved(method) {
  const recipesAt = asked => STATED_SHAPES.flatMap(stated => {
    const params = recipeAt(method, asked, statedShape(stated, method, asked));
    return params === null ? [] : [{ stated, params, words: referenceWords(method, params) }];
  });
  for (const asked of parameterGrid(method)) {
    const usual = recipesAt(asked);
    if (usual.length > 0) return usual;
  }
  throw new TypeError(`Method '${method.id}': no point of its grid resolves to a recipe on a stated shape.`);
}

/** What a method stands for at its defaults, in words: one name, or each stated shape's where they differ. */
function usualWords(method) {
  const usual = usualRecipes(method);
  if (usual.every(each => each.words === usual[0].words)) return code(usual[0].words);
  return usual.map(each => `${code(each.words)} ${each.stated.words}`).join(', ');
}

/** Text safe in a Markdown table cell (and in MyST): no pipes, no tags, one line. */
function cell(text) {
  return String(text).replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('\n', ' ');
}

function code(text) {
  // A backtick inside inline code would end it: use a longer fence.
  const value = String(text);
  return value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``;
}

/** A fixed choice in words: its value, its label, and what rules it out when the data can. */
function optionRows(method, entries) {
  return entries.map(entry => `| ${code(entry.key)} | ${cell(entry.label)} | ${cell(method.options.describeDefault(entry.key))} | ${optionValuesWords(entry, { code })} | ${entry.group === ADVANCED_GROUP.id ? 'More options' : 'Shown'} | ${cell(entry.help)} |`);
}

const OPTION_HEAD = ['| Option | In the form | Default | Values | Where | What it does |', '|---|---|---|---|---|---|'];

/**
 * Every recipe of a method on the stated shapes where a run is not refused: its usual ones, then each of its options'
 * grid. Resolved once a method: what it stands for and the names of its references read the same recipes.
 */
function recipesOf(method) {
  let recipes = recipesByMethod.get(method);
  if (recipes !== undefined) return recipes;
  const defaults = method.options.defaults();
  recipes = usualRecipes(method).map(({ params }) => ({ asked: defaults, params }));
  for (const asked of parameterGrid(method)) {
    for (const stated of STATED_SHAPES) {
      const params = recipeAt(method, asked, statedShape(stated, method, asked));
      if (params !== null) recipes.push({ asked, params });
    }
  }
  recipesByMethod.set(method, (recipes = Object.freeze(recipes)));
  return recipes;
}

/**
 * What a method stands for, in words: at its defaults on each stated
 * shape, then each other reference one of its options moves a recipe to
 * (gene selection's flavours).
 */
function standsFor(method) {
  const defaults = method.options.defaults();
  const seen = new Set(usualRecipes(method).map(each => each.words));
  const others = [];
  for (const { asked, params } of recipesOf(method)) {
    const words = referenceWords(method, params);
    if (seen.has(words)) continue;
    seen.add(words);
    const moved = method.options.keys.find(key => JSON.stringify(asked[key]) !== JSON.stringify(defaults[key]));
    others.push(`with ${code(moved)} ${code(JSON.stringify(asked[moved]))}, ${code(words)}`);
  }
  return [usualWords(method), ...others].join('; ');
}

/** The names of what a method's recipes stand for, each once, the usual first: `scanpy`, `scry and scanpy`. */
function referenceNames(method) {
  const names = [...new Set(recipesOf(method).map(({ params }) => referenceName(referenceOf(method, params))))];
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * The lines that ask for the same as a method at its defaults: one fence
 * where every stated shape resolves the same recipe, else one a shape, each
 * in its reference's language.
 */
function usualLines(method) {
  const fences = [];
  for (const { stated, params } of usualRecipes(method)) {
    const fence = { stated, language: referenceLanguage(referenceOf(method, params)), body: method.code(params) };
    if (!fences.some(each => each.language === fence.language && each.body === fence.body)) fences.push(fence);
  }
  const scanpyOnly = usualRecipes(method).every(({ params }) => referenceOf(method, params)?.package === 'scanpy');
  const head = `**The ${scanpyOnly ? 'scanpy line' : 'lines'}** that ask${scanpyOnly ? 's' : ''} for the same, with every option at its default`;
  if (fences.length === 1) return [`${head}:`, '', `\`\`\`${fences[0].language}`, fences[0].body, '```'];
  return [`${head}:`, '', ...fences.flatMap(fence => [`${upperFirst(fence.stated.words)}:`, '', `\`\`\`${fence.language}`, fence.body, '```', ''])].slice(0, -1);
}

/**
 * The key of each output a method can write with no name given, as the
 * reference says it: at the defaults, with each list its recipe resolves as
 * one value `<list>` (a family over it reads `trend_<lineages>`), and a key
 * a set derives from an option said of `<option>` (`<groups>_sizes`), since
 * the defaults leave an Automatic choice unresolved.
 *
 * @returns {{said: Object, keyOf: (output: {role: string, family: string}) => string}}
 */
function keysInWords(method) {
  const lists = method.outputs.filter(output => output.each?.list !== undefined).map(output => output.each.list);
  const said = { ...method.options.defaults(), ...Object.fromEntries(lists.map(list => [list, [`<${list}>`]])) };
  // As the definition makes them: a template's `<` and `>` are no name a store holds, and are kept.
  const { superset, renamed } = keysAt(method, { params: said });
  const keys = { ...superset, ...renamed };
  const options = Object.fromEntries(method.options.keys.map(key => [key, `<${key}>`]));
  const derived = family => (method.name.form === 'set' && typeof method.name.keys[family]?.from === 'function' ? method.name.keys[family] : null);
  const keyOf = output => {
    // A key that follows another output's is said as that one's, with its ending.
    const key = method.name.form === 'set' ? method.name.keys[output.family] : null;
    if (follower(key)) return `${keyOf(method.outputs.find(other => other.role === key.follows))}${key.ending}`;
    return derived(output.family)?.from(options) ?? keys[output.role];
  };
  return { said, keyOf };
}

function methodSection(method) {
  const { said, keyOf } = keysInWords(method);
  const title = upperFirst(method.title);
  const needs = requiresSentence(method);
  const recorded = Object.values(method.recorded);
  const lines = [
    `(${referenceTarget(method.id)})=`,
    `### ${title}`,
    '',
    `${upperFirst(method.does)}. It stands for ${standsFor(method)}. As an action it is ${code(method.action)}: the agent tool ${code(toolNameOf(method.action))}, ${code(`viewer.${toolNameOf(method.action)}()`)} in Python and ${code(`cellucid_${toolNameOf(method.action)}()`)} in R.${needs === '' ? '' : ` ${needs}`}`,
    '',
    ...OPTION_HEAD,
    ...optionRows(method, method.options.entries.filter(entry => !isSharedOption(entry))),
    '',
    `It also takes the options methods share ({ref}\`compute-reference-shared\`)${method.options.keys.includes(SHOW_OPTION) ? '' : `, but ${code(SHOW_OPTION)}: no view draws what it writes`}.`,
    '',
    '**Reads**',
    '',
    ...method.inputs.map(input => {
      // Named by an option, the one another input was made from, or (the reference's matrix) the one Automatic reads.
      const named = input.option !== null ? `named by ${code(input.option)}`
        : input.from !== null ? `the one the ${INPUT_KINDS[method.inputs.find(other => other.role === input.from).kind].words} was made from`
          : 'the one Automatic reads';
      const of = `${input.of === null ? '' : ` of ${methodOf(input.of).title}`}${input.source === 'reference' ? ' of the reference' : ''}`;
      const passed = input.makes === null || input.makes.pass.length === 0 ? '' : `, with the same ${input.makes.pass.map(code).join(', ')}`;
      const made = input.makes === null ? '' : `; when the dataset has none, ${methodOf(input.makes.method).title} ${input.kind === 'result' ? 'is' : 'are'} computed first (its ${code(input.makes.output)})${passed}`;
      const every = input.orAll ? '; with none and nothing to compute it from, every gene' : '';
      return `- ${upperFirst(INPUT_KINDS[input.kind].words)}${of}${input.slot === null ? '' : ` (${code(input.slot)})`}: ${named}${made}${every}.`;
    }),
    '',
    '**Writes**',
    '',
    `With no name given: ${method.writes}.`,
    '',
    '| Element | Key with no name given | Structure | Asked for | Written |',
    '|---|---|---|---|---|',
    ...supersetOf(method, said).map(output => {
      const declared = method.outputs.find(entry => entry.role === output.family);
      // A family over a list is one row: its instances are the values a recipe resolves.
      const list = declared.each?.list;
      const each = declared.each === null ? null : list === undefined ? `for ${code(output.value)} in ${code(declared.each)}` : `for each value of ${code(list)} its recipe resolves`;
      const when = [each, declared.writtenWhen].filter(part => part !== null);
      return `| ${code(list === undefined ? output.role : `${output.family}.<i>`)} | ${code(`${output.slot}['${keyOf(output)}']`)} | ${code(output.structure)} | ${output.final ? 'Yes' : 'No: later steps are computed from it'} | ${when.length === 0 ? 'Always' : cell(upperFirst(when.join(', ')))} |`;
    }),
    '',
    '**Answers**',
    '',
    '| Number | Meaning | Type |',
    '|---|---|---|',
    ...method.summary.map(entry => `| ${code(entry.key)} | ${cell(entry.label)}${entry.unit === null ? '' : ` (${cell(entry.unit)})`} | ${entry.type === 'numbers' ? 'list of numbers' : entry.type === 'names' ? 'list of names' : entry.type}${entry.when === null ? '' : ', for some options'} |`),
    '',
    ...(method.diagnostics.length === 0 ? [] : [
      '**Diagnostics** in its details, each a plot with its numbers:',
      '',
      ...method.diagnostics.map(diagnostic => `- ${cell(diagnostic.title)} (${code(diagnostic.plot)})`),
      '',
    ]),
    `**What a result records beside its options:** ${recorded.length === 0 ? 'nothing' : recorded.map(label => cell(label).toLowerCase()).join(', ')}.`,
    '',
    ...usualLines(method),
    '',
    `**Where it differs from ${referenceNames(method)}**`,
    '',
    ...method.differsFromReference.map(sentence => `- ${sentence}`),
    '',
    ...(method.cite.length === 0 ? [] : ['**Cite**', '', ...method.cite.map(entry => `- ${entry.text} [doi:${entry.doi}](https://doi.org/${entry.doi})`), '']),
  ];
  return lines;
}

/** The page's text, as this checkout's registry makes it. */
export function renderComputeReference(methods = METHODS) {
  const families = METHOD_FAMILIES.filter(family => methods.some(method => method.family === family.id));
  // The method the shared options are written as: one that has them all.
  const every = methods.find(method => method.options.keys.includes(SHOW_OPTION)) ?? methods[0];
  const lines = [
    '# Compute: method reference',
    '',
    '<!-- Generated by scripts/generate-compute-reference.mjs in the `cellucid` repository from the method',
    '     registry (assets/js/app/compute/methods/). Do not edit: run that script.',
    '     tests/compute-methods-contract.test.mjs fails while this page differs from what it writes. -->',
    '',
    'This page answers: **"What exactly does each Compute method take, read, write and answer?"** It',
    'lists every method with its options and their defaults, the arrays it reads and what is computed',
    'first when one is missing, the keys it writes, the numbers its result answers, what it stands for',
    '(a function of scanpy or of another package, or a paper\'s rule) and the lines that ask it for the',
    'same, where its results differ from what it stands for, and what to cite. What each method is for,',
    'and how to read its result, is {doc}`14_compute_methods`.',
    '',
    `Compute offers ${methods.length} methods. Each is one action (\`compute.<method>\`): the same thing whether a`,
    'person runs it from the Analysis panel, an agent calls its tool, or a Python or R viewer calls its',
    'method, and one step of the history either way ({doc}`../p_developer_docs/30_action_reference`).',
    '',
    '| Family | Method | Stands for | Action |',
    '|---|---|---|---|',
    ...families.flatMap(family => methods.filter(method => method.family === family.id)
      .map(method => `| ${cell(family.title)} | {ref}\`${upperFirst(method.title)} <${referenceTarget(method.id)}>\` | ${cell(usualWords(method))} | ${code(method.action)} |`)),
    '',
    '(compute-reference-shared)=',
    `## ${SHARED_OPTIONS_HEADING}`,
    '',
    `Every method has each of these, but ${code(SHOW_OPTION)}: a method that writes nothing a view shows has no use for it.`,
    '',
    ...OPTION_HEAD,
    ...optionRows(every, every.options.entries.filter(isSharedOption)),
    '',
    '(compute-reference-structures)=',
    '## What a method writes',
    '',
    'An element a method writes is of one of these structures. A result holds a value for each cell',
    'it was computed on; the last column says what the other cells of the file hold where the result',
    'is written onto it (a saved AnnData, an object in Python or R).',
    '',
    '| Structure | In | Stored as | Once computed | A cell it was not computed on |',
    '|---|---|---|---|---|',
    ...Object.entries(STRUCTURES).map(([id, structure]) => `| ${code(id)} | ${code(structure.slot)} | ${cell(STRUCTURE_ENCODINGS[structure.encoding])} | ${structure.lands === null ? 'Nothing shown changes.' : cell(LANDINGS[structure.lands])} | ${structure.outside === null ? 'It holds no value a cell.' : cell(OUTSIDE_RULES[structure.outside])} |`),
    '',
  ];
  for (const family of families) {
    lines.push(`## ${family.title}`, '');
    for (const method of methods.filter(entry => entry.family === family.id)) lines.push(...methodSection(method));
  }
  while (lines.at(-1) === '') lines.pop();
  const text = `${lines.join('\n')}\n`;
  // A sentence or a line missing a value prints "undefined": the page is not written so.
  const broken = text.split('\n').filter(line => /\bundefined\b|\bNaN\b(?! )|\[object Object\]/.test(line) && !/row of NaN|rows of NaN/.test(line));
  if (broken.length > 0) throw new Error(`The method reference would print a missing value:\n${broken.slice(0, 10).join('\n')}`);
  return text;
}

async function main(argv) {
  // Strict: an argument it does not know stops it, where a misspelt --check would write.
  const { check, out } = parseArgs({ args: argv, options: { check: { type: 'boolean' }, out: { type: 'string' } } }).values;
  const target = out === undefined ? computeReferencePath() : path.resolve(out);
  const text = renderComputeReference();
  if (check) {
    const current = await readFile(target, 'utf8').catch(() => null);
    if (current !== text) {
      console.error(`${target} is ${current === null ? 'missing' : 'stale'}: run node scripts/generate-compute-reference.mjs`);
      process.exitCode = 1;
      return;
    }
    console.log(`${target} is current.`);
    return;
  }
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, text);
  console.log(`Wrote ${target}.`);
}

if (wasStarted(import.meta)) {
  await main(process.argv.slice(2));
}
