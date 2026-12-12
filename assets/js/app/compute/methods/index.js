/**
 * @fileoverview Every method Compute offers, said once. A new method is one
 * file here (`defineMethod`, `./define-method.js`), its numbers in
 * `../kernels/<id>.js`, and one line in `METHODS`; everything that follows
 * from a method reads this list, and `tests/compute-methods-contract.test.mjs`
 * names what a method still lacks.
 *
 * Pure: importable in Node, where the action catalog, the kept kinds and
 * the docs' method reference are made.
 *
 * @module app/compute/methods
 */

import { upperFirst } from '../../../utils/text-case.js';
import { isObjectRecord } from '../../../utils/exact-record.js';
import { optionValuesWords } from '../../analysis/options/option-schema.js';
import { STRUCTURES, namingElement } from '../structures.js';
import {
  COMPUTED_HELP, COMPUTED_TIP, GESTURES_HELP, GESTURES_TIP, INPUT_KINDS, METHODS_GUIDE_PAGE, METHOD_FAMILIES, SHARED_OPTIONS, STATUS_HELP, STATUS_TIP, cellsNamedBy, citesOf, inputOfRole, isSharedOption, isToolOption, methodTipKey, parameterGrid,
  referenceCall, referenceOf, resolvedParams,
} from './define-method.js';
import { BATCH_MIXING } from './batch-mixing.js';
import { CONDITION_ENRICHMENT } from './condition-enrichment.js';
import { DENDROGRAM_METHOD } from './dendrogram.js';
import { DIFFMAP } from './diffmap.js';
import { DRAW_GRAPH } from './draw-graph.js';
import { DPT } from './dpt.js';
import { EMBEDDING_DENSITY_METHOD } from './embedding-density.js';
import { GENE_TRENDS } from './gene-trends.js';
import { HIGHLY_VARIABLE_GENES } from './highly-variable-genes.js';
import { INGEST } from './ingest.js';
import { LABEL_AGREEMENT_METHOD } from './label-agreement.js';
import { LABEL_PROPAGATION } from './label-propagation.js';
import { LABEL_PURITY_METHOD } from './label-purity.js';
import { LAYOUT_QUALITY } from './layout-quality.js';
import { LEIDEN } from './leiden.js';
import { NEIGHBORS } from './neighbors.js';
import { NORMALIZE_TOTAL } from './normalize-total.js';
import { PAGA_METHOD } from './paga.js';
import { PALANTIR_DIFFMAP } from './palantir-diffmap.js';
import { PALANTIR } from './palantir.js';
import { PCA } from './pca.js';
import { QC_FLAGS_METHOD } from './qc-flags.js';
import { QC_METRICS_METHOD } from './qc-metrics.js';
import { SCORE_GENES_CELL_CYCLE } from './score-genes-cell-cycle.js';
import { SCORE_GENES } from './score-genes.js';
import { SCRUBLET } from './scrublet.js';
import { TSNE } from './tsne.js';
import { UMAP } from './umap.js';

export { METHOD_FAMILIES };

/** Every method, in the order its family's row offers it. */
export const METHODS = Object.freeze([QC_METRICS_METHOD, QC_FLAGS_METHOD, NORMALIZE_TOTAL, HIGHLY_VARIABLE_GENES, PCA, NEIGHBORS, UMAP, TSNE, DRAW_GRAPH, EMBEDDING_DENSITY_METHOD, DIFFMAP, PALANTIR_DIFFMAP, LEIDEN, DENDROGRAM_METHOD, LABEL_PROPAGATION, LABEL_AGREEMENT_METHOD, DPT, PAGA_METHOD, PALANTIR, GENE_TRENDS, SCORE_GENES, SCORE_GENES_CELL_CYCLE, SCRUBLET, LAYOUT_QUALITY, LABEL_PURITY_METHOD, BATCH_MIXING, CONDITION_ENRICHMENT, INGEST]);

const BY_ID = new Map(METHODS.map(method => [method.id, method]));
if (BY_ID.size !== METHODS.length) throw new TypeError('Two methods of METHODS have one id.');

/**
 * The method of that id.
 *
 * @param {string} id
 */
export function methodOf(id) {
  const method = BY_ID.get(id);
  if (method === undefined) throw new RangeError(`There is no method '${id}' (app/compute/methods/index.js lists ${METHODS.map(entry => entry.id).join(', ')}).`);
  return method;
}

/**
 * The method of a result nobody computed here: an embedding or a graph a
 * notebook pushed (`embedding.push`, `graph.push`,
 * `app/compute/pushes.js`). It has no kernel, no options, no action of
 * Compute, no row and no scanpy function, so it is no entry of `METHODS`;
 * it says only what a reader of a result asks of its method: its id and
 * title, the outputs a result of it may hold (a result holds one of them),
 * a label for each value its recipe records, the numbers it answers, and
 * that nothing is to be known before relying on it, plotted or ranked, or
 * differs from a reference (its values are the notebook's own). It stands
 * for nothing (`reference`).
 */
const PUSHED_OUTPUTS = Object.freeze([
  Object.freeze({ role: 'embedding', slot: 'obsm', structure: 'obsm.embedding', final: true, when: null, writtenWhen: null, each: null, cellTotals: false }),
  Object.freeze({ role: 'graph', slot: 'obsp', structure: 'obsp.connectivities', final: true, when: null, writtenWhen: null, each: null, cellTotals: false }),
]);

export const PUSHED_METHOD = Object.freeze({
  id: 'pushed',
  title: 'pushed array',
  family: null,
  scanpy: null,
  reference: null,
  kernel: null,
  options: Object.freeze({
    keys: Object.freeze([]),
    entries: Object.freeze([]),
    /** @param {string} key @returns {never} */
    entry(key) { throw new RangeError(`A pushed array has no option '${key}'.`); },
    /** @returns {Record<string, unknown>} */
    defaults: () => ({}),
  }),
  inputs: Object.freeze([]),
  outputs: PUSHED_OUTPUTS,
  superset: Object.freeze(PUSHED_OUTPUTS.map(({ role, slot, structure, final }) => Object.freeze({ role, slot, structure, final, family: role, value: null }))),
  recorded: Object.freeze({ dimensions: 'Dimensions', arrays: 'Pushed arrays (their digests)' }),
  summary: Object.freeze([
    Object.freeze({ key: 'cells', label: 'Cells', type: 'integer', unit: null, length: null, when: null, cellValue: false }),
    Object.freeze({ key: 'edges', label: 'Stored entries', type: 'integer', unit: null, length: null, when: null, cellValue: false }),
  ]),
  /** @returns {string[]} */
  notes: () => [],
  diagnostics: Object.freeze([]),
  ranked: null,
  /** The scanpy line of a result: none, a pushed array stands for no scanpy call. @returns {string} */
  code: () => '',
  differsFromReference: Object.freeze([]),
  cite: Object.freeze([]),
  refusals: Object.freeze({}),
});

/** Every method a result may be of: the ones Compute offers, and a pushed array's. */
export const RESULT_METHODS = Object.freeze([...METHODS, PUSHED_METHOD]);

/**
 * The method a result names (`MountedResult.method`, a recipe's `method`):
 * one Compute offers, or the pushed arrays'.
 *
 * @param {string} id
 */
export function resultMethodOf(id) {
  return id === PUSHED_METHOD.id ? PUSHED_METHOD : methodOf(id);
}

/** The cells a maker's options set from a method's are checked at: enough for every rule of the cells to hold. */
const SETS_CHECKED_CELLS = 10_000;

/**
 * By maker, the names its results take where another method makes them for
 * its own use (`makes.sets` names each: t-SNE's neighbors are
 * `tsne_neighbors`), filled below from every point of each such method's
 * grid.
 *
 * @type {Map<string, Set<string>>}
 */
const OWN_NAMES = new Map();

// What one method says of another holds: a result read is of a method there is, by roles it writes at every
// parameter the reader takes; the method that makes an input exists, writes the output named in the slot the
// input is read from (for a result, the element the result is named by), and has every option handed on to it.
for (const method of METHODS) {
  for (const input of method.inputs) {
    if (input.kind === 'result') {
      const of = BY_ID.get(input.of);
      if (of === undefined) throw new TypeError(`Method '${method.id}': its input '${input.role}' reads a result of '${input.of}', which METHODS does not list.`);
      for (const params of parameterGrid(method)) {
        const { required = [], optional = [] } = input.reads(params) ?? {};
        const unknown = [...required, ...optional].find(role => !of.superset.some(output => output.role === role));
        if (unknown !== undefined) throw new TypeError(`Method '${method.id}': its input '${input.role}' reads the role '${unknown}' of a result of '${of.id}', which writes no output of that role.`);
      }
    }
    if (input.makes === null) continue;
    const maker = BY_ID.get(input.makes.method);
    const output = maker?.superset.find(entry => entry.role === input.makes.output);
    const fits = output !== undefined && (input.kind === 'result'
      ? namingElement(maker.superset).role === output.role
      : STRUCTURES[output.structure].slot === INPUT_KINDS[input.kind].slot);
    if (!fits) {
      throw new TypeError(`Method '${method.id}': its input '${input.role}' is made by '${input.makes.method}' as its output '${input.makes.output}', which is no ${INPUT_KINDS[input.kind].words} that method writes.`);
    }
    const unknown = input.makes.pass.find(key => !maker.options.keys.includes(key));
    if (unknown !== undefined) throw new TypeError(`Method '${method.id}': its input '${input.role}' hands the option '${unknown}' on to '${maker.id}', which has none of that name.`);
    if (input.makes.sets === undefined) continue;
    for (const params of parameterGrid(method)) {
      const set = input.makes.sets(params, SETS_CHECKED_CELLS);
      const unset = Object.keys(set).find(key => !maker.options.keys.includes(key) || input.makes.pass.includes(key));
      if (unset !== undefined) throw new TypeError(`Method '${method.id}': its input '${input.role}' sets the option '${unset}' of '${maker.id}', which ${maker.options.keys.includes(unset) ? 'it also hands on as it is' : 'has none of that name'}.`);
      const { errors } = maker.options.validate({ ...maker.options.defaults(), ...set });
      if (errors.length > 0) throw new TypeError(`Method '${method.id}': its input '${input.role}' sets options of '${maker.id}' it does not take: ${errors.join(' ')}`);
      // What is made for one method's use is under a name of its own: by it, it is never taken as the dataset's.
      if (typeof set.key_added !== 'string') throw new TypeError(`Method '${method.id}': its input '${input.role}' sets options of '${maker.id}' and no name (key_added): what a method makes for its own use is under a name of its own.`);
      if (!OWN_NAMES.has(maker.id)) OWN_NAMES.set(maker.id, new Set());
      OWN_NAMES.get(maker.id).add(set.key_added);
    }
  }
}

/**
 * The groups of cells a mounted result's numbers are of, by name: the
 * fields its recipe read whose categories group the cells (each input kind
 * says whether it does, `INPUT_KINDS` `groups`: a labeling, a root's field,
 * terminal states' field), and the field or the page its cells were named by
 * as its step asked them (the recipe keeps only their digest). What the data
 * guard checks a result's numbers, its tables, its pictures and the fields it
 * wrote against groups an agent shaped by naming cells
 * (`agent/bridge/data-guard.js` `SHAPED_INPUTS`, `agent/data-scope.js`
 * `createShapeTracker`).
 *
 * @param {{method: string, recipe: {inputs: Array<{role: string, key: string|null}>}, asked: {params?: Record<string, unknown>}|null}} result
 * @returns {{fields: string[], pages: string[]}}
 */
export function resultGroups(result) {
  const method = resultMethodOf(result.method);
  // Each labeling of a list of labelings is read under its own instance role (`inputOfRole`).
  const fields = result.recipe.inputs
    .filter(each => { const input = inputOfRole(method, each.role); return input !== undefined && INPUT_KINDS[input.kind].groups; })
    .map(each => each.key ?? null)
    .filter(key => typeof key === 'string');
  const { field, page } = cellsNamedBy(result.asked?.params?.cells);
  if (field !== null && !fields.includes(field)) fields.push(field);
  return { fields, pages: page === null ? [] : [page] };
}

/**
 * Whether a result was made for one method's own use: its method made it
 * under a name another method sets for its own input (`makes.sets`:
 * t-SNE's `tsne_neighbors`). Such a result is never taken as the dataset's
 * own on landing (`landing.js`): a graph of it is no mapped graph, whatever
 * is mapped, so no Automatic graph of another method reads it.
 *
 * @param {{method: string, asked: {params?: Record<string, unknown>}}} result - A mounted result
 */
export function isOwnResult(result) {
  const name = result.asked?.params?.key_added;
  return typeof name === 'string' && (OWN_NAMES.get(result.method)?.has(name) ?? false);
}

/** The families that have a method, in order, each with its methods. */
export function familiesWithMethods() {
  return METHOD_FAMILIES
    .map(family => ({ ...family, methods: METHODS.filter(method => method.family === family.id) }))
    .filter(family => family.methods.length > 0);
}

/**
 * What a method needs first, in words: "Computes neighbors first when there
 * is no neighbor graph.", or, of a maker whose options it sets, that it
 * computes its own, or, of an input of the reference, that it is computed
 * there; '' when it needs nothing. Inputs that one run of a maker
 * fills (a graph and its distances, both under the option `graph`) are said
 * once.
 */
export function requiresSentence(method) {
  return [...new Set(method.inputs
    .filter(input => input.makes !== null)
    .map(input => {
      const title = methodOf(input.makes.method).title;
      // An input of the reference is made there, where its maker's result is missing (a latent space's components).
      if (input.source === 'reference') return `Computes ${title} on the reference first when it holds none.`;
      return input.makes.sets === undefined
        ? `Computes ${title} first when there is no ${INPUT_KINDS[input.kind].words}.`
        : `Computes ${title} of its own first, and reuses them while they fit.`;
    }))]
    .join(' ');
}

/**
 * What a method stands for at a recipe's params, as code names it:
 * `sc.pp.neighbors`, `sc.experimental.pp.highly_variable_genes`,
 * `scry::devianceFeatureSelection`, `palantir.utils.run_diffusion_maps`
 * (`referenceCall`), or a paper's words; null for one that
 * stands for nothing (a pushed array).
 *
 * @param {Object} method
 * @param {Object} params - The recipe's
 * @returns {string|null}
 */
export function referenceWords(method, params) {
  const reference = referenceOf(method, params);
  if (reference === null) return null;
  return Object.hasOwn(reference, 'paper') ? reference.words : referenceCall(reference);
}

/**
 * What to cite for a recipe of a method, each reference with its DOI: the
 * cites of the recipe (`citesOf`), each a line (`compute.result`, the
 * Computed details).
 *
 * @param {Object} method
 * @param {Object} params - The recipe's (`resolvedParams`)
 * @returns {string[]}
 */
export function citeLines(method, params) {
  return citesOf(method, params).map(entry => `${entry.text} doi:${entry.doi}`);
}

/**
 * What to cite for a recipe of a method as one line, the references apart
 * by "; ": what a step's outcome holds as `cite`, which the methods text,
 * the pseudocode's `# Cite:` and the report say with the step.
 *
 * @param {Object} method
 * @param {Object} params - The recipe's (`resolvedParams`)
 */
export function citeText(method, params) {
  return citeLines(method, params).join('; ');
}

/**
 * What a method's step answers of the recipe it ran, beside its numbers:
 * the recipe's params (`resolved`: every Automatic choice as it was taken,
 * the total its values are normalized to; the choices, numbers and lists,
 * not a record such as the cells' totals source), which its label is said
 * from again, and what to cite for that recipe. The run's outcome and the
 * golden history's take it from here.
 *
 * @param {Object} method
 * @param {Object} asked - The step's params
 * @param {Object} recipe - The recipe's params (`kernel.resolve`)
 * @returns {{resolved: Record<string, unknown>, cite: string}}
 */
export function recipeOutcome(method, asked, recipe) {
  // A value of a record (the cells' totals source) is the recipe's to say: an answer holds choices, numbers and lists.
  const said = Object.entries(recipe).filter(([, value]) => !isObjectRecord(value));
  return { resolved: Object.fromEntries(said.map(([key, value]) => [key, structuredClone(value)])), cite: citeText(method, resolvedParams(method, asked, recipe)) };
}

/**
 * One line of what a method is, for an agent's tool and a list: what it
 * computes, what it stands for, what it writes, what it needs first. What
 * it stands for is the scanpy function it is declared against: what a run
 * stands for can follow the data (an Automatic choice is resolved by each
 * run), and this line is said before there is any. A method scanpy has no
 * function for names its reference at its defaults.
 */
export function methodSentence(method) {
  const needs = requiresSentence(method);
  const standsFor = method.scanpy === null ? referenceWords(method, method.options.defaults()) : `sc.${method.scanpy}`;
  return `${upperFirst(method.does)} (${standsFor}): ${method.writes}.${needs === '' ? '' : ` ${needs}`}`;
}

/**
 * One option of a method as `compute.options` answers it: its label, its
 * kind, the values it takes (in words, and where only some are taken, those;
 * a number's bounds), its default with what that stands for where it
 * follows the data, its (i) help, and whether the method's tool takes it.
 *
 * @param {Object} method - A method of `METHODS`
 * @param {Object} entry - One of its options
 */
function optionAnswer(method, entry) {
  const only = entry.values ?? entry.choices?.map(choice => choice.value);
  return {
    key: entry.key,
    label: entry.label,
    kind: entry.kind,
    takes: optionValuesWords(entry, { none: 'null' }),
    ...(only === undefined ? {} : { values: [...only] }),
    ...(entry.min === undefined ? {} : { min: entry.min }),
    ...(entry.above === undefined ? {} : { above: entry.above }),
    ...(entry.max === undefined ? {} : { max: entry.max }),
    default: entry.default,
    ...(entry.defaultText === undefined ? {} : { default_text: method.options.describeDefault(entry.key) }),
    help: entry.help,
    in_tool: isToolOption(entry),
    shared: isSharedOption(entry),
  };
}

/** Every option of `method`, in the form's order, as `compute.options` answers them. */
export const optionAnswers = method => method.options.entries.map(entry => optionAnswer(method, entry));

/** The heading the options every method has stand under in the guide. */
export const SHARED_OPTIONS_HEADING = 'Options every method has';

/** The headings of the guide a family's row and the Computed row link to. */
const FAMILY_ROWS_HEADING = 'Running a method';
const COMPUTED_HEADING = 'The Computed list';
const DRAWING_HEADING = 'Drawing on the plot';

/** The heading of a method's section in the guide (`METHODS_GUIDE_PAGE`): its title, as a heading. */
export const guideHeading = method => upperFirst(method.title);

/** The anchor the docs give a heading of plain words: lower case, each run of other characters one hyphen. */
export const headingAnchor = heading => heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * The (i) tips of the methods and their options, as the tip registry holds
 * a tip (`ui/components/info-tips.js`): a title, a body, and a link to the
 * method's section of the guide, by its heading. A method's tip is filed
 * under `compute-<id>`, an option's under its entry's `tip`.
 *
 * @returns {Record<string, {title: string, body: string[], links: Array<{label: string, page: string, anchor: string}>}>}
 */
export function methodTips() {
  /** @type {Record<string, {title: string, body: string[], links: Array<{label: string, page: string, anchor: string}>}>} */
  const tips = {};
  const link = heading => [{ label: heading, page: METHODS_GUIDE_PAGE, anchor: headingAnchor(heading) }];
  for (const shared of SHARED_OPTIONS) {
    tips[shared.tip] = { title: shared.label, body: [shared.help], links: link(SHARED_OPTIONS_HEADING) };
  }
  for (const family of familiesWithMethods()) {
    const offered = family.methods.map(method => upperFirst(method.title)).join(', ');
    tips[family.tip] = { title: family.title, body: [family.help, `${family.methods.length === 1 ? 'Method' : 'Methods'}: ${offered}.`], links: link(FAMILY_ROWS_HEADING) };
  }
  tips[COMPUTED_TIP] = { title: 'Computed', body: [COMPUTED_HELP], links: link(COMPUTED_HEADING) };
  tips[STATUS_TIP] = { title: 'What a run costs', body: [...STATUS_HELP], links: link(FAMILY_ROWS_HEADING) };
  tips[GESTURES_TIP] = { title: 'Draw on the plot', body: [...GESTURES_HELP], links: link(DRAWING_HEADING) };
  for (const method of METHODS) {
    const heading = guideHeading(method);
    tips[methodTipKey(method.id)] = { title: heading, body: [method.tip, requiresSentence(method)].filter(text => text !== ''), links: link(heading) };
    for (const entry of method.options.entries) {
      if (Object.hasOwn(tips, entry.tip)) continue;
      tips[entry.tip] = { title: entry.label, body: [entry.help], links: link(heading) };
    }
  }
  return tips;
}
