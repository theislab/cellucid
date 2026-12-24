/**
 * @fileoverview The parameter schemas of actions: a closed subset of JSON
 * Schema (draft 2020-12) that every consumer reads the same way.
 *
 * One schema is written per action and used five times: to check a dispatch
 * here, as the input schema of the agent tool (`app/agent/`), as the
 * protocol entry Python and R generate their methods from, in the docs
 * reference, and to make sample parameters for the round-trip tests. So the
 * subset is small on purpose, and a schema outside it is refused when the
 * action is defined, not when someone first calls it.
 *
 * Supported keywords: `type` (object, array, string, integer, number,
 * boolean, null, or a list of them), `properties`, `required`,
 * `additionalProperties: false` (required on every object), `items`,
 * `minItems`, `maxItems`, `uniqueItems`, `enum`, `const`, `minimum`,
 * `maximum`, `exclusiveMinimum`, `minLength`, `maxLength`, `pattern`,
 * `oneOf`, `description`, `title`, `default`, `examples`, `contentEncoding`
 * and `contentMediaType` (annotations of a string of bytes: a result's
 * picture is `contentEncoding: 'base64'`, `contentMediaType: 'image/png'`,
 * which an agent receives as an image rather than as text), and the Cellucid
 * annotation `x-cells: true` on an array of original cell positions (a
 * `Uint32Array` is accepted for it, so a binary protocol frame and a JSON
 * tool call land on the same check), `x-cell: true` on one integer (or
 * null) that is one cell by its original position (a root beside its
 * category: unlike `x-cells`, which keeps its whole step to the dataset it
 * was recorded on, a replay on another dataset leaves only this value out,
 * `app/history/replay.js` `withoutCellsElsewhere`), `x-values: true` on an array of
 * per-cell numbers (a column a notebook pushes: any numeric typed array is
 * accepted for it, as its binary frame carries it), and `x-array: '<slot>'`
 * on a string that names a stored or computed array of the dataset by its
 * key (`ARRAY_SLOTS`: a column of `obs`, an embedding or a latent space of
 * `obsm`, a graph of `obsp`), or, as `x-array: 'slot/key'`, by its slot
 * and its key in one string (`obs/leiden`: how a computed result is named).
 * It changes no accepted value: a replay on another dataset reads it to
 * name the array made there under another key (`app/history/replay.js`
 * `mapParams`). And `x-category-of: '<option>'` on a string that is a
 * category's label: the option beside it that names the field it is a
 * category of, or the step's own `of` where the step sets no such option
 * (`param-names.js` `labelField`), so a replay maps the label as that
 * field's. And `x-dataset: true` on a string that names a dataset as
 * `dataset.open` does: a server that reads files by their path asks the
 * person about one outside the folders they allowed (cellucid-python's
 * `cellucid mcp`). And `x-gene: 'name'` on a string that is a gene of a
 * list, or `x-gene: 'list'` on a typed list of them: a run finds the genes
 * the data have and says the others, and an agent's or a notebook's common
 * name (`PD-1`) is put as the data's own (`genes-named.js`). And `x-doc`:
 * what a parameter is, in words for a person
 * reading a generated Python docstring or R help page, where an agent's tool
 * is told the same once in its instructions and the parameter's own
 * `description` stays empty (the options every computation has). And
 * `x-tool: false` on a parameter with a default: an agent's tool leaves it
 * out, and a call takes its default (a computation's tuning, which the
 * form, the packages and the docs still offer), or on one of a parameter's
 * several forms, which an agent has no use for (a file's bytes). It changes
 * no value the action accepts. And `x-step: true` on a parameter a step alone
 * holds: the history fills it in as the step is recorded (a definition's
 * `completes`, `catalog.js`) and gives it back when the step is applied
 * again. No caller is offered it: it is left out of the agent tools, the
 * packages' methods and the shape a version is of (`forCallers`), and a step
 * without it is applied as it is. And `x-rounded: true` on a number of a result that was
 * computed from cells and that no action takes back (a mean, a p-value):
 * an agent is given six significant digits of it
 * (`agent/bridge/mcp-content.js`), a notebook the number. Never on a least
 * or a largest value, a median or a threshold: a filter that is given one
 * back keeps the cells at it only when it is exact. And `x-table: true` on a
 * list (or null) of what a person's table says of the categories of a field
 * (a donor's age): values of cells as a column of them is, so what leaves a
 * column's values out leaves the list out, null in its place (steps shared
 * alone, a step sent to an agent that sees names and summaries only), and a
 * report counts its rows.
 *
 * @module app/actions/schema
 */

import { ELEMENT_SLOT_NAMES, slotOf } from '../../data/anndata/element-slots.js';
import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';

/**
 * The slots of an AnnData a string parameter may name an array of
 * (`x-array`). `var` names a column of the gene axis the step reads, which
 * is `raw.var` for a step on `raw.X` (`param-names.js` `geneAxisSlot`).
 */
export const ARRAY_SLOTS = Object.freeze(['obs', 'var', 'obsm', 'varm', 'obsp', 'varp', 'layers', 'uns', 'raw.var', 'raw.varm']);

/** The value of `x-array` for a string that names an array by its slot and key together (`obs/leiden`). */
export const ARRAY_BY_SLOT = 'slot/key';

/**
 * A computed result as a parameter names it, by an element it wrote
 * (`slot/key`, its modality first for a modality's own element on the genes
 * or in uns: `rna:var/highly_variable`; a modality's element on the cells
 * is named as the page presents it, `obs/rna:total_counts`). A layer names
 * none: the elements it is made by do.
 */
export const RESULT_NAME_PATTERN = `^([^:/]+:)?(${ELEMENT_SLOT_NAMES.filter(slot => slotOf(slot).form !== 'matrix').map(slot => slot.replaceAll('.', '\\.')).join('|')})/.+$`;

/**
 * What a `pattern` in use asks for, in words: a refusal says it ("a name with
 * no space at its start or end"), never "does not have the expected form",
 * which leaves a person or an agent to guess. A pattern not listed is
 * said by its schema's first example; a contract test keeps every pattern of
 * the catalog said one way or the other.
 */
const PATTERN_WORDS = new Map([
  ['^\\S(?:.*\\S)?$', 'a name with no space at its start or end'],
  ['^#[0-9a-fA-F]{6}$', 'a color as #rrggbb'],
  ['^#[0-9a-f]{6}$', 'a color as #rrggbb'],
  ['^[0-9a-f]{64}$', 'a SHA-256 digest, 64 characters 0-9 and a-f'],
  ['^View [1-9][0-9]*$', 'a view name such as "View 2"'],
  ['^(auto|all|visible|((all|visible):)?page:.+)$', 'auto, all, visible or page:<page name>'],
  ['^(?:[^:]+:)?(X|raw|layer:.+)$', 'X, raw or layer:<layer name>, after another modality\'s name where it is that one\'s (prot:X)'],
  [RESULT_NAME_PATTERN, 'a computed result named by an element it wrote, as slot/key such as "obs/total_counts" (a layer names none)'],
]);

/** The words a refusal of `schema.pattern` says, or null when it has none. */
export function patternWords(schema) {
  const words = PATTERN_WORDS.get(schema.pattern);
  if (words !== undefined) return words;
  const example = Array.isArray(schema.examples) ? schema.examples.find(item => typeof item === 'string') : undefined;
  return example === undefined ? null : `like ${JSON.stringify(example)}`;
}

const KEYWORDS = new Set([
  'type', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems',
  'uniqueItems', 'enum', 'const', 'minimum', 'maximum', 'exclusiveMinimum', 'minLength',
  'maxLength', 'pattern', 'oneOf', 'description', 'title', 'default', 'examples', 'x-cells',
  'x-cell', 'x-values', 'x-table', 'x-array', 'x-category-of', 'x-dataset', 'x-gene', 'x-doc', 'x-tool', 'x-step', 'x-rounded', 'contentEncoding', 'contentMediaType',
]);
const TYPES = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean', 'null']);

/**
 * A parameter schema as whoever calls the action is offered it: without the
 * parameters a step alone holds (`x-step`).
 * @template {{properties?: Record<string, object>}} S
 * @param {S} schema
 * @returns {S}
 */
export function forCallers(schema) {
  const properties = Object.entries(schema.properties ?? {});
  const given = properties.filter(([, sub]) => sub?.['x-step'] !== true);
  return given.length === properties.length ? schema : { ...schema, properties: Object.fromEntries(given) };
}

/** Refuse the schema at `path`: `code` names the rule it breaks (`ContractError`). */
function fail(path, code, message) {
  throw new ContractError(code, `Action schema ${path}: ${message}`);
}

function typesOf(schema) {
  if (schema.type === undefined) return null;
  return Array.isArray(schema.type) ? schema.type : [schema.type];
}

/**
 * Check that `schema` stays inside the supported subset. Every object must
 * close its properties, so a misspelt parameter is refused by name instead of
 * being ignored.
 * @param {unknown} schema
 * @param {string} [path]
 * @param {{form?: boolean}} [of] - `form`: it is one of several forms (`oneOf`)
 */
export function assertActionSchema(schema, path = 'params', { form = false } = {}) {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
    fail(path, 'schema-object', 'must be an object');
  }
  for (const key of Object.keys(schema)) {
    if (!KEYWORDS.has(key)) fail(path, 'schema-keyword', `uses unsupported keyword "${key}"`);
  }
  const types = typesOf(schema);
  if (types === null && schema.oneOf === undefined && schema.const === undefined && schema.enum === undefined) {
    fail(path, 'schema-type-named', 'must name a type, an enum, a const or oneOf');
  }
  for (const type of types ?? []) {
    if (!TYPES.has(type)) fail(path, 'schema-type', `has unknown type "${type}"`);
  }
  if (types?.includes('object')) {
    if (schema.additionalProperties !== false) fail(path, 'schema-additional-properties', 'objects must set additionalProperties: false');
    const properties = schema.properties ?? {};
    if (properties === null || typeof properties !== 'object') fail(path, 'schema-properties', 'properties must be an object');
    for (const [name, sub] of Object.entries(properties)) assertActionSchema(sub, `${path}.${name}`);
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(properties, name)) fail(path, 'schema-required-declared', `requires undeclared "${name}"`);
      if (properties[name]['x-step'] === true) fail(path, 'schema-x-step', `requires "${name}", which a step alone holds`);
    }
  }
  if (types?.includes('array')) {
    if (schema.items === undefined) fail(path, 'schema-items', 'arrays must declare items');
    assertActionSchema(schema.items, `${path}[]`);
  }
  if (schema['x-cells'] === true) {
    if (!types?.includes('array') || schema.items?.type !== 'integer') {
      fail(path, 'schema-x-cells', 'x-cells must annotate an array of integers');
    }
  }
  if (schema['x-cell'] !== undefined) {
    if (schema['x-cell'] !== true || !types?.includes('integer') || types.some(type => type !== 'integer' && type !== 'null')
      || schema.minimum !== 0 || schema['x-cells'] === true || schema['x-values'] === true) {
      fail(path, 'schema-x-cell', 'x-cell is true on one integer from 0 (or null), a cell by its original position, never beside x-cells or x-values');
    }
  }
  if (schema['x-values'] === true) {
    if (!types?.includes('array') || !['integer', 'number'].includes(schema.items?.type) || schema['x-cells'] === true) {
      fail(path, 'schema-x-values', 'x-values must annotate an array of numbers that is not x-cells');
    }
  }
  if (schema['x-category-of'] !== undefined && (!types?.includes('string') || typeof schema['x-category-of'] !== 'string' || schema['x-category-of'] === '')) {
    fail(path, 'schema-x-category-of', 'x-category-of annotates a string with the option that names the field it is a category of');
  }
  if (schema['x-table'] !== undefined) {
    if (schema['x-table'] !== true || !types?.includes('array') || !types.includes('null')) {
      fail(path, 'schema-x-table', 'x-table is true on a list that may be null, which says that it was left out');
    }
  }
  if (schema['x-array'] !== undefined) {
    if (!types?.includes('string') || (!ARRAY_SLOTS.includes(schema['x-array']) && schema['x-array'] !== ARRAY_BY_SLOT)) {
      fail(path, 'schema-x-array', `x-array annotates a string with the slot its array is in, one of ${ARRAY_SLOTS.join(', ')}, or with ${ARRAY_BY_SLOT}`);
    }
  }
  if (schema['x-dataset'] !== undefined && (schema['x-dataset'] !== true || !types?.includes('string'))) {
    fail(path, 'schema-x-dataset', 'x-dataset is true on a string that names a dataset, as dataset.open takes its name');
  }
  if (schema['x-gene'] !== undefined && (!types?.includes('string') || !['name', 'list'].includes(schema['x-gene']))) {
    fail(path, 'schema-x-gene', 'x-gene annotates a string that is the name of a gene of a list ("name"), or a typed list of them ("list")');
  }
  if (schema['x-doc'] !== undefined && (typeof schema['x-doc'] !== 'string' || schema['x-doc'].trim() === '' || schema.description !== undefined)) {
    fail(path, 'schema-x-doc', 'x-doc is the words of a parameter that has no description of its own');
  }
  if (schema['x-tool'] !== undefined && (schema['x-tool'] !== false || (schema.default === undefined && !form))) {
    fail(path, 'schema-x-tool', 'x-tool is false on a parameter with a default, or on one of several forms, which an agent\'s tool leaves out');
  }
  if (schema['x-step'] !== undefined && (schema['x-step'] !== true || schema.default !== undefined)) {
    fail(path, 'schema-x-step', 'x-step is true on a parameter a step alone holds, which has no default');
  }
  if (schema['x-rounded'] !== undefined && (schema['x-rounded'] !== true || !types?.includes('number'))) {
    fail(path, 'schema-x-rounded', 'x-rounded is true on a number of a result');
  }
  if (schema.contentEncoding !== undefined || schema.contentMediaType !== undefined) {
    if (!types?.includes('string') || schema.contentEncoding !== 'base64'
      || typeof schema.contentMediaType !== 'string' || !/^[a-z]+\/[a-z0-9.+-]+$/.test(schema.contentMediaType)) {
      fail(path, 'schema-bytes', 'contentEncoding (base64) and contentMediaType (a media type) annotate a string of bytes together');
    }
  }
  if (schema.pattern !== undefined) new RegExp(schema.pattern, 'u');
  for (const [index, sub] of (schema.oneOf ?? []).entries()) {
    assertActionSchema(sub, `${path}.oneOf[${index}]`, { form: true });
  }
  if (schema.default !== undefined) {
    const problem = schemaProblem(schema, schema.default, `${path}.default`);
    if (problem !== null) fail(path, 'schema-default', `default does not match: ${problem.message}`);
  }
  for (const example of schema.examples ?? []) {
    const problem = schemaProblem(schema, example, `${path} example`);
    if (problem !== null) fail(path, 'schema-example', `example does not match: ${problem.message}`);
  }
  return schema;
}

function typeMatches(type, value) {
  switch (type) {
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value)
      && !ArrayBuffer.isView(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return Number.isSafeInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return false;
  }
}

/**
 * Whether `schema` takes a value of `value`'s type, in any of its forms;
 * whether it takes the value itself is `schemaProblem`'s to say.
 * @param {object} schema
 * @param {unknown} value
 * @returns {boolean}
 */
export function takesType(schema, value) {
  if (schema.oneOf !== undefined) return schema.oneOf.some(form => takesType(form, value));
  if (schema.const !== undefined) return typeof schema.const === typeof value && (schema.const === null) === (value === null);
  if (schema.enum !== undefined) return schema.enum.some(item => typeof item === typeof value && (item === null) === (value === null));
  return typesOf(schema)?.some(type => typeMatches(type, value)) ?? false;
}

function describeValue(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (ArrayBuffer.isView(value)) return value.constructor.name;
  if (typeof value === 'object') {
    // The object is written out: "[object Object]" would not show the model what it had sent.
    const text = JSON.stringify(value);
    return `the object ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`;
  }
  return typeof value === 'string' ? `"${value.length > 40 ? `${value.slice(0, 40)}…` : value}"` : String(value);
}

const GIVE = ': give ';

/** Whether a value is the empty stand-in a model sends for "the current one", or "none". */
const isStandIn = value => value === null || value === 'null' || value === ''
  || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);

/**
 * How to give a value of another type than the parameter's: the value
 * itself in the form it takes, where one is plain (a field by name or by
 * `{source, key}`: the analysis options name fields the one way, the other
 * tools the other; a number as text or a text as the number it reads; one
 * item as a list of one), else the parameters of the object asked for.
 */
function formHint(schema, types, value) {
  if (isStandIn(value)) return '';
  if (typeof value === 'string' && schema.properties?.source !== undefined && schema.properties.key !== undefined) {
    return `${GIVE}${JSON.stringify({ source: 'obs', key: value })}`;
  }
  if (types.includes('string') && typeof value === 'object' && typeof value.key === 'string' && value.key !== '') {
    return `${GIVE}the name itself, ${JSON.stringify(value.key)}`;
  }
  const others = [
    ...(types.includes('string') && typeof value === 'number' ? [String(value)] : []),
    ...(types.some(type => type === 'number' || type === 'integer') && typeof value === 'string' && value.trim() !== '' ? [Number(value)] : []),
    ...(types.includes('array') && !Array.isArray(value) ? [[value]] : []),
  ];
  const plain = others.find(other => schemaProblem(schema, other) === null);
  if (plain !== undefined) return `${GIVE}${JSON.stringify(plain)}`;
  if (types.includes('object') && schema.properties !== undefined) return `${GIVE}${formWords(schema)}`;
  return types.includes('array') && schema.items?.properties !== undefined ? `${GIVE}[${formWords(schema.items)}]` : '';
}

const LEAVE_OUT = 'leave it out';
/** The choices of a form's parameter are said where there are this many or fewer: a longer list hides the form. */
const SHORT_CHOICE = 3;

/** One form of a parameter, in a few words: its constant, its choices, its parameters by name, or its type. */
function formWords(form) {
  if (form.const !== undefined) return JSON.stringify(form.const);
  if (form.enum !== undefined) return form.enum.map(item => JSON.stringify(item)).join(' or ');
  const types = typesOf(form) ?? [];
  if (!types.includes('object')) return form.pattern === undefined ? types.join(' or ') : patternWords(form) ?? types.join(' or ');
  const required = new Set(form.required ?? []);
  return `{${Object.entries(form.properties ?? {}).map(([key, sub]) => `${key}${required.has(key) ? '' : '?'}${choicesOf(sub)}`).join(', ')}}`;
}

/** What a form's parameter may be, where that is one constant or a choice of two or three; else nothing, its name alone. */
function choicesOf(sub) {
  if (sub.const === undefined && !(sub.enum?.length <= SHORT_CHOICE)) return '';
  return `: ${formWords(sub)}`;
}

/**
 * How far an object is from a form of the type it has: the parameters it lacks and those the form has not. A constant
 * names the form, so an object with another value there is no near miss of it.
 */
function formDistance(form, value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 0;
  const properties = form.properties ?? {};
  let distance = 0;
  for (const key of form.required ?? []) if (!Object.hasOwn(value, key)) distance++;
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(properties, key)) distance++;
    else if (properties[key].const !== undefined && properties[key].const !== value[key]) return Infinity;
  }
  return distance;
}

/**
 * Why `value` is none of `forms`: what is wrong with it as the one form it is
 * nearest to, where it has the type of a form and is nearer to one than to
 * the others; else the forms there are, in words.
 */
function noFormProblem(forms, value, path) {
  const near = forms.filter(form => takesType(form, value)).map(form => ({ form, distance: formDistance(form, value) }))
    .filter(each => each.distance !== Infinity);
  const least = Math.min(...near.map(each => each.distance));
  const nearest = near.filter(each => each.distance === least);
  if (nearest.length === 1) return schemaProblem(nearest[0].form, value, path);
  return { code: 'param-no-form', message: `${path} must be ${forms.map(formWords).join(', or ')}, not ${describeValue(value)}` };
}

/**
 * How to fix an optional parameter given wrong: leave it out, and what is
 * used then (the description's "omitted, …" or "… when left out", or the
 * default). An empty list where null is taken is null: left out, a step that
 * sets options keeps the list there is.
 */
function leaveOutHint(key, schema, value) {
  if (Array.isArray(value) && value.length === 0 && typesOf(schema)?.includes('null')) return '; give null, not an empty list';
  const description = typeof schema.description === 'string' ? schema.description : '';
  const omitted = description.match(/[Oo]mitted, ([^.;]+)/)?.[1]
    ?? description.match(/;\s*([^.;]+?) when left out/)?.[1]
    ?? null;
  const then = omitted !== null
    ? ` for ${omitted.trim()}`
    : schema.default !== undefined ? ` for ${JSON.stringify(schema.default)}` : '';
  return `; ${key} is optional: ${LEAVE_OUT}${isStandIn(value) ? ' (send no value at all, not null, "null" or {})' : ''}${then}`;
}

/**
 * Parameters with `null` in place of every value whose schema `isMarked`
 * picks, at any depth. A value of one of several forms (`oneOf`) is read as
 * the form it is. The value itself where nothing is picked.
 *
 * @param {unknown} params
 * @param {object|null|undefined} schema
 * @param {(schema: object) => boolean} isMarked - By an annotation of it (`x-cells`, `x-table`)
 */
export function withoutMarked(params, schema, isMarked) {
  if (params === null || params === undefined || schema === null || typeof schema !== 'object') return params;
  if (isMarked(schema)) return null;
  if (Array.isArray(schema.oneOf)) {
    const form = schema.oneOf.find(each => schemaProblem(each, params) === null);
    if (form !== undefined) return withoutMarked(params, form, isMarked);
  }
  if (Array.isArray(params)) {
    if (schema.items === undefined) return params;
    const out = params.map(item => withoutMarked(item, schema.items, isMarked));
    return out.every((item, at) => item === params[at]) ? params : out;
  }
  if (typeof params !== 'object' || ArrayBuffer.isView(params)) return params;
  let out = params;
  for (const [key, inner] of Object.entries(schema.properties ?? {})) {
    if (!Object.hasOwn(params, key)) continue;
    const next = withoutMarked(params[key], inner, isMarked);
    if (next === params[key]) continue;
    if (out === params) out = { ...params };
    out[key] = next;
  }
  return out;
}

/**
 * The first way `value` breaks `schema`: `code` the rule (one a keyword:
 * `param-type`, `param-missing`, …) and `message` one sentence naming where;
 * null when it matches.
 * @param {object} schema
 * @param {unknown} value
 * @param {string} [path]
 * @returns {{code: string, message: string}|null}
 */
export function schemaProblem(schema, value, path = 'params') {
  if (schema['x-cells'] === true && value instanceof Uint32Array) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      return { code: 'param-too-few', message: `${path} needs at least ${formatCountOf(schema.minItems, 'cell')}` };
    }
    return null;
  }
  if (schema['x-values'] === true && ArrayBuffer.isView(value) && !(value instanceof DataView)
    && typeof value.BYTES_PER_ELEMENT === 'number' && !(value instanceof BigInt64Array) && !(value instanceof BigUint64Array)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      return { code: 'param-too-few', message: `${path} needs at least ${formatCountOf(schema.minItems, 'value')}` };
    }
    return null;
  }
  if (schema.const !== undefined && value !== schema.const) {
    return { code: 'param-const', message: `${path} must be ${JSON.stringify(schema.const)}, not ${describeValue(value)}` };
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    return { code: 'param-not-listed', message: `${path} must be one of ${schema.enum.map(v => JSON.stringify(v)).join(', ')}, not ${describeValue(value)}` };
  }
  if (schema.oneOf !== undefined) {
    const matches = schema.oneOf.filter(sub => schemaProblem(sub, value, path) === null).length;
    if (matches !== 1) {
      return matches === 0
        ? noFormProblem(schema.oneOf, value, path)
        : { code: 'param-several-forms', message: `${path} matches more than one of its forms` };
    }
  }
  const types = typesOf(schema);
  if (types !== null) {
    const type = types.find(t => typeMatches(t, value));
    if (type === undefined) return { code: 'param-type', message: `${path} must be ${types.join(' or ')}, not ${describeValue(value)}${formHint(schema, types, value)}` };
    if (type === 'string') {
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return { code: 'param-too-short', message: `${path} must have at least ${formatCountOf(schema.minLength, 'character')}` };
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return { code: 'param-too-long', message: `${path} must have at most ${formatCountOf(schema.maxLength, 'character')}` };
      }
      if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
        const words = patternWords(schema);
        return { code: 'param-pattern', message: `${path} ${describeValue(value)} must be ${words ?? `of the form ${schema.pattern}`}`, pattern: schema.pattern, value };
      }
    }
    if (type === 'integer' || type === 'number') {
      if (schema.minimum !== undefined && value < schema.minimum) return { code: 'param-too-small', message: `${path} must be at least ${schema.minimum}` };
      if (schema.maximum !== undefined && value > schema.maximum) return { code: 'param-too-large', message: `${path} must be at most ${schema.maximum}` };
      if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
        return { code: 'param-too-small', message: `${path} must be more than ${schema.exclusiveMinimum}` };
      }
    }
    if (type === 'array') {
      if (schema.minItems !== undefined && value.length < schema.minItems) {
        return { code: 'param-too-few', message: `${path} needs at least ${formatCountOf(schema.minItems, 'item')}` };
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        return { code: 'param-too-many', message: `${path} takes at most ${formatCountOf(schema.maxItems, 'item')}` };
      }
      for (let index = 0; index < value.length; index++) {
        const problem = schemaProblem(schema.items, value[index], `${path}[${index}]`);
        if (problem !== null) return problem;
      }
      if (schema.uniqueItems === true) {
        const seen = new Set(value.map(item => JSON.stringify(item)));
        if (seen.size !== value.length) return { code: 'param-item-twice', message: `${path} must not repeat an item` };
      }
    }
    if (type === 'object') {
      const properties = schema.properties ?? {};
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(properties, key)) {
          const known = Object.keys(properties);
          return { code: 'param-unknown', message: `${path} has no parameter "${key}"${known.length ? ` (known: ${known.join(', ')})` : ''}` };
        }
      }
      for (const key of schema.required ?? []) {
        if (!Object.hasOwn(value, key)) return { code: 'param-missing', message: `${path}.${key} is required` };
      }
      const required = new Set(schema.required ?? []);
      for (const [key, sub] of Object.entries(properties)) {
        if (!Object.hasOwn(value, key)) continue;
        const problem = schemaProblem(sub, value[key], `${path}.${key}`);
        if (problem === null) continue;
        // An optional parameter given wrong (null, "null", {} for "the
        // current one") is fixed by leaving it out: say so, and what then.
        // A field given in the other form: how to give it, not to leave it out.
        // One that holds something, wrong inside: what is wrong there, not to leave it all out.
        const { code, message } = problem;
        const inside = value[key] !== null && typeof value[key] === 'object' && Object.keys(value[key]).length > 0
          && !message.startsWith(`${path}.${key} must be `);
        return required.has(key) || inside || message.includes(LEAVE_OUT) || message.includes(GIVE) ? problem : { code, message: `${message}${leaveOutHint(key, sub, value[key])}` };
      }
    }
  }
  return null;
}

/**
 * `value` with every omitted parameter that has a default filled in, so a
 * recorded step names everything it was applied with (a replay on a later
 * version, whose defaults moved, does the same thing).
 * @param {object} schema
 * @param {unknown} value
 */
export function withDefaults(schema, value) {
  if (!typesOf(schema)?.includes('object') || value === null || typeof value !== 'object'
    || Array.isArray(value) || ArrayBuffer.isView(value)) {
    return value;
  }
  const out = {};
  for (const [key, sub] of Object.entries(schema.properties ?? {})) {
    if (Object.hasOwn(value, key)) out[key] = withDefaults(sub, value[key]);
    else if (sub.default !== undefined) out[key] = structuredClone(sub.default);
  }
  return out;
}

/**
 * One example value of `schema`: its first example, its default, or the
 * smallest value of its type. The round-trip tests apply every action with
 * this.
 * @param {object} schema
 */
export function exampleOf(schema) {
  if (schema.examples?.length) return structuredClone(schema.examples[0]);
  if (schema.default !== undefined) return structuredClone(schema.default);
  if (schema.const !== undefined) return schema.const;
  if (schema.enum !== undefined) return schema.enum[0];
  if (schema.oneOf !== undefined) return exampleOf(schema.oneOf[0]);
  const type = typesOf(schema)[0];
  switch (type) {
    case 'object': {
      const out = {};
      for (const key of schema.required ?? []) out[key] = exampleOf(schema.properties[key]);
      return out;
    }
    case 'array': return Array.from({ length: schema.minItems ?? 0 }, () => exampleOf(schema.items));
    case 'string': return 'x'.repeat(Math.max(1, schema.minLength ?? 1));
    case 'integer': case 'number': return schema.minimum ?? (schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum + 1 : 0);
    case 'boolean': return false;
    default: return null;
  }
}
