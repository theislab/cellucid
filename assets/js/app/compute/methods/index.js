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
import { STRUCTURES } from '../structures.js';
import {
  COMPUTED_HELP, COMPUTED_TIP, INPUT_KINDS, INPUT_KIND_WORDS, METHODS_GUIDE_PAGE, METHOD_FAMILIES, SHARED_OPTIONS, STATUS_HELP, STATUS_TIP, methodTipKey,
} from './define-method.js';
import { LEIDEN } from './leiden.js';
import { NEIGHBORS } from './neighbors.js';
import { UMAP } from './umap.js';

export { METHOD_FAMILIES };

/** Every method, in the order its family's row offers it. */
export const METHODS = Object.freeze([NEIGHBORS, UMAP, LEIDEN]);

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

/** Whether a method of that id is offered. */
export const isMethod = id => BY_ID.has(id);

/**
 * The method of a result nobody computed here: an embedding or a graph a
 * notebook pushed (`embedding.push`, `graph.push`,
 * `app/compute/pushes.js`). It has no kernel, no options, no action of
 * Compute, no row and no scanpy function, so it is no entry of `METHODS`;
 * it says only what a reader of a result asks of its method: its id and
 * title, the outputs a result of it may hold (a result holds one of them),
 * a label for each value its recipe records, the numbers it answers, and
 * that nothing is to be known before relying on it or differs from scanpy
 * (its values are the notebook's own).
 */
export const PUSHED_METHOD = Object.freeze({
  id: 'pushed',
  title: 'pushed array',
  family: null,
  scanpy: null,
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
  outputs: Object.freeze([
    Object.freeze({ role: 'embedding', slot: 'obsm', structure: 'obsm.embedding', final: true }),
    Object.freeze({ role: 'graph', slot: 'obsp', structure: 'obsp.connectivities', final: true }),
  ]),
  recorded: Object.freeze({ dimensions: 'Dimensions', arrays: 'Pushed arrays (their digests)' }),
  summary: Object.freeze([
    Object.freeze({ key: 'cells', label: 'Cells', type: 'integer', unit: null }),
    Object.freeze({ key: 'edges', label: 'Stored entries', type: 'integer', unit: null }),
  ]),
  /** @returns {string[]} */
  diagnostics: () => [],
  /** The scanpy line of a result: none, a pushed array stands for no scanpy call. @returns {string} */
  code: () => '',
  differsFromScanpy: Object.freeze([]),
  cite: Object.freeze([]),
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

// What one method says of another holds: the method that makes an input exists, writes the output
// named in the slot the input is read from, and has every option handed on to it.
for (const method of METHODS) {
  for (const input of method.inputs) {
    if (input.makes === null) continue;
    const maker = BY_ID.get(input.makes.method);
    const output = maker?.outputs.find(entry => entry.role === input.makes.output);
    if (output === undefined || STRUCTURES[output.structure].slot !== INPUT_KINDS[input.kind]) {
      throw new TypeError(`Method '${method.id}': its input '${input.role}' is made by '${input.makes.method}' as its output '${input.makes.output}', which is no ${input.kind} that method writes.`);
    }
    const unknown = input.makes.pass.find(key => !maker.options.keys.includes(key));
    if (unknown !== undefined) throw new TypeError(`Method '${method.id}': its input '${input.role}' hands the option '${unknown}' on to '${maker.id}', which has none of that name.`);
  }
}

/** The families that have a method, in order, each with its methods. */
export function familiesWithMethods() {
  return METHOD_FAMILIES
    .map(family => ({ ...family, methods: METHODS.filter(method => method.family === family.id) }))
    .filter(family => family.methods.length > 0);
}

/** What a method needs first, in words: "Computes neighbors first when there is no neighbor graph.", or '' when it needs nothing. */
export function requiresSentence(method) {
  return method.inputs
    .filter(input => input.makes !== null)
    .map(input => `Computes ${methodOf(input.makes.method).title} first when there is no ${INPUT_KIND_WORDS[input.kind]}.`)
    .join(' ');
}

/** What to cite for a method, as one line: each reference with its DOI. What a step's outcome holds as `cite`. */
export function citeText(method) {
  return method.cite.map(entry => `${entry.text} doi:${entry.doi}`).join(' ');
}

/** One line of what a method is, for an agent's tool and a list: what it computes, the scanpy function, what it writes, what it needs first. */
export function methodSentence(method) {
  const needs = requiresSentence(method);
  return `${upperFirst(method.does)} (sc.${method.scanpy}): ${method.writes}.${needs === '' ? '' : ` ${needs}`}`;
}

/** The heading the options every method has stand under in the guide. */
export const SHARED_OPTIONS_HEADING = 'Options every method has';

/** The headings of the guide a family's row and the Computed row link to. */
export const FAMILY_ROWS_HEADING = 'Running a method';
export const COMPUTED_HEADING = 'The Computed list';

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
