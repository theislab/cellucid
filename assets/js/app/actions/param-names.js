/**
 * @fileoverview What an action's parameters name, read from its parameter
 * schema where it stands: a field of the cells (`{source, key}`), a gene,
 * an embedding (`{key, columns}`), a variable of an analysis (`{type,
 * key}`), a category label beside its field or annotated with the option
 * that names its field (`x-category-of`, `schema.js`), and a string its
 * schema annotates with the slot of the stored array it names (`x-array`).
 * One walk (`namesMapped`) serves a replay, which puts the names of another
 * dataset in place of the recorded ones (`app/history/replay.js`
 * `mapParams`), and the history, which asks which stored arrays a step names
 * (`arraysNamed`). The owner of a schema says what its values name with no
 * line here, and no action is listed.
 *
 * Pure: importable in Node, no app state.
 *
 * @module app/actions/param-names
 */

import { CATEGORY_LABEL, OTHER_CATEGORY_LABEL } from './definitions/params.js';
import { ARRAY_BY_SLOT, forCallers } from './schema.js';
import { MATRIX_PATTERN } from '../analysis/options/option-schema.js';
import { geneSlotOfMatrix, matrixRef, namedMatrix } from '../../data/anndata/element-slots.js';
import { parseGeneText } from '../../data/gene-sets/gene-set-files.js';

/** Whether a schema allows values of JSON type `type` (`type` alone, or in a list: `['object', 'null']`). */
function allows(schema, type) {
  return Array.isArray(schema?.type) ? schema.type.includes(type) : schema?.type === type;
}

/** Whether a schema names a field or a gene (`params.js` FIELD and its forms: `{source, key}`, nullable ones too). */
function isFieldSchema(schema) {
  return allows(schema, 'object') && schema.properties?.source !== undefined && schema.properties?.key?.type === 'string';
}

/**
 * Whether a schema is the label of a category there is (`params.js` CATEGORY_LABEL, OTHER_CATEGORY_LABEL and their
 * forms, which keep the examples). A label a step gives (a rename's new name) has examples of its own.
 */
function isCategorySchema(schema) {
  return allows(schema, 'string') && [CATEGORY_LABEL.examples, OTHER_CATEGORY_LABEL.examples].includes(schema.examples);
}

/** Whether a schema names an embedding (`params.js` EMBEDDING and its forms: an obsm key and the columns of it plotted). */
function isEmbeddingSchema(schema) {
  return allows(schema, 'object') && schema.properties?.source === undefined && schema.properties?.key?.type === 'string'
    && schema.properties?.columns !== undefined;
}

/**
 * The slot of the stored array a string schema names by its key
 * (`'x-array'`: `obs`, `obsm`, `obsp`, …), or null. The annotation is read
 * where it stands, as `x-cells` is (`namesCells`), so the owner of a schema
 * says what its string names with no line here.
 */
function arraySlotOf(schema) {
  return allows(schema, 'string') && typeof schema['x-array'] === 'string' ? schema['x-array'] : null;
}

/**
 * Whether a schema names a variable of an analysis (`definitions/analysis.js`, the option kind `variable`:
 * `{type, key}`, a column of the cells or a gene by its key; null for none).
 */
function isVariableSchema(schema) {
  const variable = (schema?.oneOf ?? []).find(option => allows(option, 'object') && Array.isArray(option.properties?.type?.enum) && option.properties?.key?.type === 'string');
  return variable !== undefined && variable.properties.type.enum.includes('gene_expression');
}

const MATRIX = new RegExp(MATRIX_PATTERN, 'u');

/**
 * The field a label annotated with `x-category-of` is a category of: what the
 * option it names holds, in the innermost of the objects `around` the label
 * that has it, the step's `of` last (a step that sets the groups alone says
 * there which field they are of). Null where none names a field: the groups
 * are highlight pages, or none is chosen.
 *
 * @param {string} option
 * @param {ReadonlyArray<Record<string, unknown>>} around - Innermost first
 * @returns {string|null}
 */
function labelField(option, around) {
  const field = around.find(each => each[option] !== undefined)?.[option];
  return typeof field === 'string' && field !== '' ? field : null;
}

/** Whether a schema names an expression matrix (the option kind `expression`: `X`, `raw`, `layer:<name>`, or null). */
function isMatrixSchema(schema) {
  return allows(schema, 'string') && schema.pattern === MATRIX_PATTERN;
}

/**
 * The stored array a matrix's name says, of `modality` or the one its name
 * says (`prot:layer:<name>`): a layer, which a computation may have made. None for `X` and
 * `raw`, which no result writes, for no matrix, and for a word that leaves
 * it to the data mapping (`mapped`).
 *
 * @param {unknown} matrix
 * @param {string|null} [modality]
 * @returns {Array<{slot: string, key: string|null, modality: string|null}>}
 */
export function layerNamed(matrix, modality = null) {
  if (typeof matrix !== 'string' || !MATRIX.test(matrix)) return [];
  const ref = namedMatrix(matrix, modality);
  return ref.slot === 'layers' ? [ref] : [];
}

/** The parameters of a step that name matrices of its own (a `compute.*` action's `matrix`, the two layers of a velocity), by name. */
const ownMatricesOf = definition => Object.entries(definition.params?.properties ?? {}).filter(([, schema]) => isMatrixSchema(schema)).map(([name]) => name);

/** The matrix a step names whose gene axis it reads: the first of its own; null for one left to Automatic, and for a step with none. */
const ownMatrix = (definition, params) => {
  const named = params?.[ownMatricesOf(definition)[0]];
  return typeof named === 'string' ? named : null;
};

/** The modality of the matrices a step names by their names alone: its own `modality` parameter's, else the data mapping's as the step found it. */
function stepModality(definition, params, before) {
  const own = definition.params?.properties?.modality;
  if (own !== undefined && allows(own, 'string') && typeof params?.modality === 'string') return params.modality;
  const mapping = before('mapping');
  const modality = mapping !== null && typeof mapping === 'object' ? /** @type {{modality?: unknown}} */ (mapping).modality : null;
  return typeof modality === 'string' ? modality : null;
}

/**
 * The slot of the gene-axis columns of the matrix a data mapping maps
 * (`element-slots.js` `geneSlotOfMatrix`): `raw.var` when it maps `raw.X`,
 * else `var`; null when it maps no expression matrix, or is not at hand.
 *
 * @param {unknown} mapping - A data mapping (`{expression?: string|null}`)
 * @returns {'var'|'raw.var'|null}
 */
export function mappedGeneSlot(mapping) {
  const expression = mapping !== null && typeof mapping === 'object' ? /** @type {{expression?: unknown}} */ (mapping).expression : null;
  return typeof expression === 'string' ? geneSlotOfMatrix(matrixRef(expression)) : null;
}

/**
 * The slot of the genes a step's `x-array: 'var'` parameter names a column
 * of: the gene axis the step reads. That is `raw.var` for a step on
 * `raw.X`, whose genes may be more than `var`'s, else `var`. A step with a
 * matrix of its own (a `compute.*` action's `matrix`) reads that one, the
 * mapped matrix when it is left to Automatic; any other step reads the
 * mapped matrix (`before('mapping')`, the data mapping as the step found
 * it; `var` when it maps none or is not at hand).
 *
 * @param {{params: object}} definition
 * @param {object|null} params
 * @param {(domain: string) => unknown} [before]
 * @returns {'var'|'raw.var'}
 */
export function geneAxisSlot(definition, params, before = () => undefined) {
  const named = ownMatrix(definition, params);
  if (named !== null) return geneSlotOfMatrix(namedMatrix(named));
  return mappedGeneSlot(before('mapping')) ?? 'var';
}

/**
 * The modality of the genes a step's `x-array: 'var'` parameter names a
 * column of, in a dataset of several: the modality of the matrix it names
 * (`prot:X`), else the step's own `modality` parameter where its schema has
 * one and it names one, else the data mapping's as the step found it; null
 * in a dataset of one feature space.
 *
 * @param {{params: object}} definition
 * @param {object|null} params
 * @param {(domain: string) => unknown} [before]
 * @returns {string|null}
 */
export function geneAxisModality(definition, params, before = () => undefined) {
  const named = ownMatrix(definition, params);
  return (named === null ? null : namedMatrix(named).modality) ?? stepModality(definition, params, before);
}

/**
 * The stored arrays an action's parameters name, each `{slot, key}` once,
 * in the order the parameters name them: a field of the cells (`{source:
 * 'obs', key}`: slot `obs`), an embedding (`{key, columns}`: slot `obsm`)
 * and a string its schema annotates with its slot (`'x-array'`, the slot
 * and the key in one string included; a modality's own element there as
 * `{slot, key, modality}`). A column of the genes is named in the slot of
 * the gene axis the step reads (`geneAxisSlot`), of its modality in a
 * dataset of several (`geneAxisModality`). Read from the schema where it stands
 * (the walk `mapParams` maps names by), so an action with such a parameter
 * is found with no list of actions: a step that names a computed array
 * reads that part of the computed data (`history.js`, `parts.js`).
 *
 * An action that runs on what earlier steps chose (an analysis run on its
 * settings) names arrays its own parameters do not hold: its definition
 * says them (`names(params, before)`, `catalog.js`), from the state it runs
 * on, and of a column it reads some categories of and no other, which
 * (`among`). `before(domain)`: that domain's value as the step found it, or
 * undefined when it is not at hand.
 *
 * @param {{params: object, names?: ((params: object, before: (domain: string) => unknown) => Array<{slot: string, key: string, modality?: string|null, among?: string[]}>)|null}} definition
 * @param {object|null} params
 * @param {(domain: string) => unknown} [before]
 * @returns {Array<{slot: string, key: string, modality?: string, among?: string[]}>}
 */
export function arraysNamed(definition, params, before = () => undefined) {
  /** @type {Array<{slot: string, key: string, modality?: string, among?: string[]}>} */
  const named = [];
  if (params === null || params === undefined) return named;
  const name = (slot, key, modality = null, among = null) => {
    const known = named.find(each => each.slot === slot && each.key === key && (each.modality ?? null) === modality);
    if (known === undefined) named.push({ slot, key, ...(modality === null ? {} : { modality }), ...(among === null ? {} : { among }) });
    // Named twice, it is read by both: whole, where one takes all of it.
    else if (known.among !== undefined && among !== null) known.among = [...new Set([...known.among, ...among])];
    else delete known.among;
    return null;
  };
  // What a step alone holds (`x-step`) is said by the action's `names`, where the step reads it.
  namesMapped({ params: forCallers(definition.params) }, params, { mapGene: () => null, mapCategory: (field, label) => label, mapArray: name, before });
  // The matrices it reads by their names, and what it names through the state it runs on (an analysis run on the settings an earlier step chose).
  const matrices = ownMatricesOf(definition).flatMap(own => layerNamed(params[own], stepModality(definition, params, before)));
  for (const { slot, key, modality } of matrices) name(slot, key, modality);
  for (const { slot, key, modality = null, among = null } of definition.names?.(params, before) ?? []) name(slot, key, modality, among);
  return named;
}

/** A typed list of genes with some of its names changed, as one text; itself where none is. */
function geneTextMapped(text, mapGene) {
  const names = parseGeneText(text);
  const mapped = names.map(name => mapGene(name) ?? name);
  return mapped.some((name, at) => name !== names[at]) ? [...new Set(mapped)].join(', ') : text;
}

/**
 * `params` with each name its schema says is one put through the mapper of
 * its kind (`mapArray(slot, key, modality)` and `mapGene(key)` answer the
 * name to use, or null to keep it; `mapCategory(field, label)` the label):
 * the one walk of a parameter schema by what its values name. `before` is
 * the state the step found (`arraysNamed`), which says the gene axis a
 * column of the genes is on (`geneAxisSlot`). A gene in a list (`x-gene`:
 * a gene set's, a typed text's) is matched by a run and may be missing from
 * the data, so it is a name only to who asks for those (`mapListedGene`).
 *
 * @param {{params: object}} definition
 * @param {object} params
 * @param {{mapArray: (slot: string, key: string, modality?: string|null) => (string|null), mapGene: (key: string) => (string|null),
 *   mapCategory: (field: string|null, label: string) => string, mapListedGene?: ((key: string) => (string|null))|null,
 *   before?: (domain: string) => unknown}} mappers
 */
export function namesMapped(definition, params, { mapArray, mapGene, mapCategory, mapListedGene = null, before = () => undefined }) {
  const geneSlot = geneAxisSlot(definition, params, before);
  const geneModality = geneAxisModality(definition, params, before);
  /**
   * `value` with the names in it mapped, itself where it names none that changes (`oneOf` takes the first form that
   * maps a name). `field`: the field a label beside it is of; `around`: the objects the value is in, innermost first.
   */
  const walk = (schema, value, field, around) => {
    if (value === null || value === undefined || schema === undefined || schema === null) return value;
    if (isFieldSchema(schema) && typeof value === 'object' && typeof value.key === 'string') {
      const to = value.source === 'var' ? mapGene(value.key) : mapArray('obs', value.key);
      return to === null ? value : { ...value, key: to };
    }
    if (isEmbeddingSchema(schema) && typeof value === 'object' && typeof value.key === 'string') {
      const to = mapArray('obsm', value.key);
      return to === null ? value : { ...value, key: to };
    }
    if (isVariableSchema(schema) && typeof value === 'object' && typeof value.key === 'string') {
      const to = value.type === 'gene_expression' ? mapGene(value.key) : mapArray('obs', value.key);
      return to === null ? value : { ...value, key: to };
    }
    if (schema['x-gene'] !== undefined && typeof value === 'string') {
      if (mapListedGene === null) return value;
      return schema['x-gene'] === 'list' ? geneTextMapped(value, mapListedGene) : mapListedGene(value) ?? value;
    }
    if (typeof schema['x-category-of'] === 'string' && typeof value === 'string') return value === '' ? value : mapCategory(labelField(schema['x-category-of'], around), value);
    if (isCategorySchema(schema) && typeof value === 'string') return mapCategory(field, value);
    if (arraySlotOf(schema) === ARRAY_BY_SLOT && typeof value === 'string') {
      // A result named by its slot and key together (`obs/leiden`, `rna:var/highly_variable`): the key is mapped in its own slot, of its modality.
      const cut = value.indexOf('/');
      if (cut === -1) return value;
      const head = value.slice(0, cut);
      const colon = head.indexOf(':');
      const [modality, slot] = colon === -1 ? [null, head] : [head.slice(0, colon), head.slice(colon + 1)];
      const to = mapArray(slot, value.slice(cut + 1), modality);
      return to === null ? value : `${head}/${to}`;
    }
    if (arraySlotOf(schema) === 'var' && typeof value === 'string') return mapArray(geneSlot, value, geneModality) ?? value;
    // An analysis's option left at no field holds an empty name, which names no array.
    if (arraySlotOf(schema) !== null && typeof value === 'string') return (value === '' ? null : mapArray(arraySlotOf(schema), value)) ?? value;
    if (allows(schema, 'array') && Array.isArray(value)) {
      const items = value.map(item => walk(schema.items, item, field, around));
      return items.some((item, at) => item !== value[at]) ? items : value;
    }
    if (allows(schema, 'object') && typeof value === 'object' && !Array.isArray(value)) {
      // The field a category beside it belongs to: the sibling that names a column of the cells, by its recorded key.
      const sibling = Object.entries(schema.properties ?? {}).find(([key, child]) => (isFieldSchema(child) && value[key]?.source === 'obs')
        || (arraySlotOf(child) === 'obs' && typeof value[key] === 'string'));
      const context = sibling === undefined ? field : typeof value[sibling[0]] === 'string' ? value[sibling[0]] : value[sibling[0]].key;
      const out = {};
      for (const [key, child] of Object.entries(value)) out[key] = walk(schema.properties?.[key], child, context, [value, ...around]);
      return Object.entries(value).some(([key, child]) => out[key] !== child) ? out : value;
    }
    if (Array.isArray(schema.oneOf)) {
      for (const option of schema.oneOf) {
        const mapped = walk(option, value, field, around);
        if (mapped !== value) return mapped;
      }
    }
    return value;
  };
  return walk(definition.params, params, null, params.of === undefined ? [] : [params.of]);
}
