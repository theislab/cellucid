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
 * `mapParams`). And `x-doc`: what a parameter is, in words for a person
 * reading a generated Python docstring or R help page, where an agent's tool
 * is told the same once in its instructions and the parameter's own
 * `description` stays empty (the options every computation has). And
 * `x-tool: false` on a parameter with a default: an agent's tool leaves it
 * out, and a call takes its default (a computation's tuning, which the
 * form, the packages and the docs still offer). It changes no value the
 * action accepts.
 *
 * @module app/actions/schema
 */

import { ELEMENT_SLOT_NAMES } from '../../data/anndata/element-slots.js';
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
 * is named as the page presents it, `obs/rna:total_counts`).
 */
export const RESULT_NAME_PATTERN = `^([^:/]+:)?(${ELEMENT_SLOT_NAMES.map(slot => slot.replaceAll('.', '\\.')).join('|')})/.+$`;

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
  ['^View [1-9][0-9]*$', 'a view name such as "View 2"'],
  ['^(all|visible|page:.+)$', 'all, visible or page:<page name>'],
  ['^(X|raw|layer:.+)$', 'X, raw or layer:<layer name>'],
  [RESULT_NAME_PATTERN, 'a computed result named by an element it wrote, as slot/key such as "obs/total_counts"'],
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
  'x-cell', 'x-values', 'x-array', 'x-doc', 'x-tool', 'contentEncoding', 'contentMediaType',
]);
const TYPES = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean', 'null']);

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
 */
export function assertActionSchema(schema, path = 'params') {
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
  if (schema['x-array'] !== undefined) {
    if (!types?.includes('string') || (!ARRAY_SLOTS.includes(schema['x-array']) && schema['x-array'] !== ARRAY_BY_SLOT)) {
      fail(path, 'schema-x-array', `x-array annotates a string with the slot its array is in, one of ${ARRAY_SLOTS.join(', ')}, or with ${ARRAY_BY_SLOT}`);
    }
  }
  if (schema['x-doc'] !== undefined && (typeof schema['x-doc'] !== 'string' || schema['x-doc'].trim() === '' || schema.description !== undefined)) {
    fail(path, 'schema-x-doc', 'x-doc is the words of a parameter that has no description of its own');
  }
  if (schema['x-tool'] !== undefined && (schema['x-tool'] !== false || schema.default === undefined)) {
    fail(path, 'schema-x-tool', 'x-tool is false on a parameter with a default, which an agent\'s tool leaves out');
  }
  if (schema.contentEncoding !== undefined || schema.contentMediaType !== undefined) {
    if (!types?.includes('string') || schema.contentEncoding !== 'base64'
      || typeof schema.contentMediaType !== 'string' || !/^[a-z]+\/[a-z0-9.+-]+$/.test(schema.contentMediaType)) {
      fail(path, 'schema-bytes', 'contentEncoding (base64) and contentMediaType (a media type) annotate a string of bytes together');
    }
  }
  if (schema.pattern !== undefined) new RegExp(schema.pattern, 'u');
  for (const [index, sub] of (schema.oneOf ?? []).entries()) {
    assertActionSchema(sub, `${path}.oneOf[${index}]`);
  }
  if (schema.default !== undefined) {
    const problem = schemaProblem(schema, schema.default, `${path}.default`);
    if (problem !== null) fail(path, 'schema-default', `default does not match: ${problem}`);
  }
  for (const example of schema.examples ?? []) {
    const problem = schemaProblem(schema, example, `${path} example`);
    if (problem !== null) fail(path, 'schema-example', `example does not match: ${problem}`);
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

/**
 * A field given as `{source, key}` where its name alone is asked for: the
 * analysis options name fields by name, the other tools by `{source, key}`,
 * and a model sent the one form for the other.
 */
function nameFormHint(types, value) {
  if (!types.includes('string') || value === null || typeof value !== 'object' || Array.isArray(value)) return '';
  return typeof value.key === 'string' && value.key !== '' ? `: give the name itself, ${JSON.stringify(value.key)}` : '';
}

const LEAVE_OUT = 'leave it out';

/**
 * How to fix an optional parameter given wrong: leave it out, and what is
 * used then (the description's "omitted, …" or "… when left out", or the
 * default).
 */
function leaveOutHint(key, schema, value) {
  const description = typeof schema.description === 'string' ? schema.description : '';
  const omitted = description.match(/[Oo]mitted, ([^.;]+)/)?.[1]
    ?? description.match(/;\s*([^.;]+?) when left out/)?.[1]
    ?? null;
  const then = omitted !== null
    ? ` for ${omitted.trim()}`
    : schema.default !== undefined ? ` for ${JSON.stringify(schema.default)}` : '';
  // A model asked for "the current one" often sends an empty stand-in.
  const empty = value === null || value === 'null' || value === ''
    || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);
  return `; ${key} is optional: ${LEAVE_OUT}${empty ? ' (send no value at all, not null, "null" or {})' : ''}${then}`;
}

/**
 * The first way `value` breaks `schema`, as one sentence naming where, or
 * null when it matches.
 * @param {object} schema
 * @param {unknown} value
 * @param {string} [path]
 * @returns {string|null}
 */
export function schemaProblem(schema, value, path = 'params') {
  if (schema['x-cells'] === true && value instanceof Uint32Array) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      return `${path} needs at least ${formatCountOf(schema.minItems, 'cell')}`;
    }
    return null;
  }
  if (schema['x-values'] === true && ArrayBuffer.isView(value) && !(value instanceof DataView)
    && typeof value.BYTES_PER_ELEMENT === 'number' && !(value instanceof BigInt64Array) && !(value instanceof BigUint64Array)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      return `${path} needs at least ${formatCountOf(schema.minItems, 'value')}`;
    }
    return null;
  }
  if (schema.const !== undefined && value !== schema.const) {
    return `${path} must be ${JSON.stringify(schema.const)}, not ${describeValue(value)}`;
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    return `${path} must be one of ${schema.enum.map(v => JSON.stringify(v)).join(', ')}, not ${describeValue(value)}`;
  }
  if (schema.oneOf !== undefined) {
    const matches = schema.oneOf.filter(sub => schemaProblem(sub, value, path) === null).length;
    if (matches !== 1) {
      return matches === 0
        ? `${path} matches none of its ${schema.oneOf.length} forms`
        : `${path} matches more than one of its forms`;
    }
  }
  const types = typesOf(schema);
  if (types !== null) {
    const type = types.find(t => typeMatches(t, value));
    if (type === undefined) return `${path} must be ${types.join(' or ')}, not ${describeValue(value)}${nameFormHint(types, value)}`;
    if (type === 'string') {
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return `${path} must have at least ${formatCountOf(schema.minLength, 'character')}`;
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return `${path} must have at most ${formatCountOf(schema.maxLength, 'character')}`;
      }
      if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
        const words = patternWords(schema);
        return `${path} ${describeValue(value)} must be ${words ?? `of the form ${schema.pattern}`}`;
      }
    }
    if (type === 'integer' || type === 'number') {
      if (schema.minimum !== undefined && value < schema.minimum) return `${path} must be at least ${schema.minimum}`;
      if (schema.maximum !== undefined && value > schema.maximum) return `${path} must be at most ${schema.maximum}`;
      if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
        return `${path} must be more than ${schema.exclusiveMinimum}`;
      }
    }
    if (type === 'array') {
      if (schema.minItems !== undefined && value.length < schema.minItems) {
        return `${path} needs at least ${formatCountOf(schema.minItems, 'item')}`;
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        return `${path} takes at most ${formatCountOf(schema.maxItems, 'item')}`;
      }
      for (let index = 0; index < value.length; index++) {
        const problem = schemaProblem(schema.items, value[index], `${path}[${index}]`);
        if (problem !== null) return problem;
      }
      if (schema.uniqueItems === true) {
        const seen = new Set(value.map(item => JSON.stringify(item)));
        if (seen.size !== value.length) return `${path} must not repeat an item`;
      }
    }
    if (type === 'object') {
      const properties = schema.properties ?? {};
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(properties, key)) {
          const known = Object.keys(properties);
          return `${path} has no parameter "${key}"${known.length ? ` (known: ${known.join(', ')})` : ''}`;
        }
      }
      for (const key of schema.required ?? []) {
        if (!Object.hasOwn(value, key)) return `${path}.${key} is required`;
      }
      const required = new Set(schema.required ?? []);
      for (const [key, sub] of Object.entries(properties)) {
        if (!Object.hasOwn(value, key)) continue;
        const problem = schemaProblem(sub, value[key], `${path}.${key}`);
        if (problem === null) continue;
        // An optional parameter given wrong (null, "null", {} for "the
        // current one") is fixed by leaving it out: say so, and what then.
        // A field's name given in the other form: how to give it, not to leave it out.
        return required.has(key) || problem.includes(LEAVE_OUT) || problem.includes(': give the name itself') ? problem : `${problem}${leaveOutHint(key, sub, value[key])}`;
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

/**
 * Examples that together use every part of a schema: every property of every
 * object (optional ones included), and one example for each branch of each
 * `oneOf` (the first example holds the first branch of each; every other
 * branch gets one example of its own). What the action-version drift test
 * upgrades, so an upgrader that forgets an optional parameter, or a branch,
 * fails on the kept examples. Each one is valid for `schema` when the schema
 * has no rule across properties.
 * @param {object} schema
 * @returns {unknown[]}
 */
export function examplesOf(schema) {
  if (schema.oneOf !== undefined) {
    const { oneOf, ...rest } = schema;
    return oneOf.flatMap(branch => examplesOf({ ...rest, ...branch }));
  }
  if (schema.const !== undefined || schema.enum !== undefined) return [exampleOf(schema)];
  const type = typesOf(schema)?.[0];
  if (type === 'object' && schema.properties !== undefined) {
    const parts = Object.entries(schema.properties).map(([key, sub]) => [key, examplesOf(sub)]);
    const base = Object.fromEntries(parts.map(([key, values]) => [key, values[0]]));
    const out = [base];
    for (const [key, values] of parts) for (const value of values.slice(1)) out.push({ ...base, [key]: value });
    return out;
  }
  if (type === 'array' && schema.items !== undefined) {
    const items = examplesOf(schema.items);
    const length = Math.max(1, schema.minItems ?? 0);
    // Distinct items where they must be: the item's own values, else numbered texts or numbers.
    const nth = index => {
      if (schema.items.enum !== undefined) return schema.items.enum[index % schema.items.enum.length];
      const kind = typesOf(schema.items)?.[0];
      if (kind === 'string') return `${exampleOf(schema.items)}${index}`;
      if (kind === 'integer' || kind === 'number') return exampleOf(schema.items) + index;
      return exampleOf(schema.items);
    };
    const fill = value => (schema.uniqueItems && length > 1
      ? Array.from({ length }, (_, index) => (index === 0 ? value : nth(index)))
      : Array.from({ length }, () => structuredClone(value)));
    return items.map(fill);
  }
  return [exampleOf(schema)];
}
