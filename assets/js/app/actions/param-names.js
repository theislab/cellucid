/**
 * @fileoverview What an action's parameters name, read from its parameter
 * schema where it stands: a field of the cells (`{source, key}`), a gene,
 * an embedding (`{key, columns}`), a variable of an analysis (`{type,
 * key}`), a category label beside its field, and a string its schema
 * annotates with the slot of the stored array it names (`x-array`,
 * `schema.js`). One walk (`namesMapped`) serves a replay, which puts the
 * names of another dataset in place of the recorded ones
 * (`app/history/replay.js` `mapParams`), and the history, which asks which
 * stored arrays a step names (`arraysNamed`). The owner of a schema says
 * what its values name with no line here, and no action is listed.
 *
 * Pure: importable in Node, no app state.
 *
 * @module app/actions/param-names
 */

import { CATEGORY_LABEL } from './definitions/params.js';
import { ARRAY_BY_SLOT } from './schema.js';

/** Whether a schema allows values of JSON type `type` (`type` alone, or in a list: `['object', 'null']`). */
function allows(schema, type) {
  return Array.isArray(schema?.type) ? schema.type.includes(type) : schema?.type === type;
}

/** Whether a schema names a field or a gene (`params.js` FIELD and its forms: `{source, key}`, nullable ones too). */
function isFieldSchema(schema) {
  return allows(schema, 'object') && schema.properties?.source !== undefined && schema.properties?.key?.type === 'string';
}

/** Whether a schema is a category label (`params.js` CATEGORY_LABEL and its forms, which keep its examples). */
function isCategorySchema(schema) {
  return allows(schema, 'string') && schema.examples === CATEGORY_LABEL.examples;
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

/**
 * The stored arrays an action's parameters name, each `{slot, key}` once,
 * in the order the parameters name them: a field of the cells (`{source:
 * 'obs', key}`: slot `obs`), an embedding (`{key, columns}`: slot `obsm`)
 * and a string its schema annotates with its slot (`'x-array'`, the slot
 * and the key in one string included). Read from the schema where it stands
 * (the walk `mapParams` maps names by), so an action with such a parameter
 * is found with no list of actions: a step that names a computed array
 * reads that part of the computed data (`history.js`, `parts.js`).
 *
 * An action that runs on what earlier steps chose (an analysis run on its
 * settings) names arrays its own parameters do not hold: its definition
 * says them (`names(params, before)`, `catalog.js`), from the state it runs
 * on. `before(domain)`: that domain's value as the step found it, or
 * undefined when it is not at hand.
 *
 * @param {{params: object, names?: ((params: object, before: (domain: string) => unknown) => Array<{slot: string, key: string}>)|null}} definition
 * @param {object|null} params
 * @param {(domain: string) => unknown} [before]
 * @returns {Array<{slot: string, key: string}>}
 */
export function arraysNamed(definition, params, before = () => undefined) {
  /** @type {Array<{slot: string, key: string}>} */
  const named = [];
  if (params === null || params === undefined) return named;
  const name = (slot, key) => {
    if (!named.some(each => each.slot === slot && each.key === key)) named.push({ slot, key });
    return null;
  };
  namesMapped(definition, params, { mapGene: () => null, mapCategory: (field, label) => label, mapArray: name });
  // What it names through the state it runs on (an analysis run on the settings an earlier step chose).
  for (const { slot, key } of definition.names?.(params, before) ?? []) name(slot, key);
  return named;
}

/**
 * `params` with each name its schema says is one put through the mapper of
 * its kind (`mapArray(slot, key)` and `mapGene(key)` answer the name to use,
 * or null to keep it; `mapCategory(field, label)` the label): the one walk
 * of a parameter schema by what its values name.
 */
export function namesMapped(definition, params, { mapArray, mapGene, mapCategory }) {
  const walk = (schema, value, field) => {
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
    if (isCategorySchema(schema) && typeof value === 'string') return mapCategory(field, value);
    if (arraySlotOf(schema) === ARRAY_BY_SLOT && typeof value === 'string') {
      // A result named by its slot and key together (`obs/leiden`): the key is mapped in its own slot.
      const cut = value.indexOf('/');
      const to = cut === -1 ? null : mapArray(value.slice(0, cut), value.slice(cut + 1));
      return to === null ? value : `${value.slice(0, cut)}/${to}`;
    }
    if (arraySlotOf(schema) !== null && typeof value === 'string') return mapArray(arraySlotOf(schema), value) ?? value;
    if (allows(schema, 'array') && Array.isArray(value)) return value.map(item => walk(schema.items, item, field));
    if (allows(schema, 'object') && typeof value === 'object' && !Array.isArray(value)) {
      // The field a category beside it belongs to: the sibling that names a column of the cells, by its recorded key.
      const sibling = Object.entries(schema.properties ?? {}).find(([key, child]) => (isFieldSchema(child) && value[key]?.source === 'obs')
        || (arraySlotOf(child) === 'obs' && typeof value[key] === 'string'));
      const context = sibling === undefined ? field : typeof value[sibling[0]] === 'string' ? value[sibling[0]] : value[sibling[0]].key;
      const out = {};
      for (const [key, child] of Object.entries(value)) out[key] = walk(schema.properties?.[key], child, context);
      return out;
    }
    if (Array.isArray(schema.oneOf)) {
      for (const option of schema.oneOf) {
        const mapped = walk(option, value, field);
        if (mapped !== value) return mapped;
      }
    }
    return value;
  };
  return walk(definition.params, params, null);
}
