/**
 * Examples of an action's parameters that together use every part of its
 * schema, for the cases that call every action of the catalogue.
 */
import { exampleOf } from '../../assets/js/app/actions/schema.js';

function typesOf(schema) {
  if (schema.type === undefined) return null;
  return Array.isArray(schema.type) ? schema.type : [schema.type];
}

/**
 * Examples that together use every part of a schema: every property of every
 * object (optional ones included), and one example for each branch of each
 * `oneOf` (the first example holds the first branch of each; every other
 * branch gets one example of its own). Each one is valid for `schema` when
 * the schema has no rule across properties.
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
