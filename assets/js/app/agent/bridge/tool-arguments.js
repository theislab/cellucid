/**
 * @fileoverview The arguments of a tool call as the action's schema takes
 * them, whatever way a model wrote them down. Two ways of writing the same
 * call are read here, once, for every tool: a parameter that takes an object,
 * a list, a number or a switch, sent as the text of its JSON
 * (`"{\"groupBy\": …}"`), and an optional parameter sent as `null`, which is
 * how a caller that must name every parameter says it gives none. A text the
 * parameter takes as it is stays a text, and what the schema refuses either
 * way is left as it came, for the check to refuse by name.
 *
 * @module app/agent/bridge/tool-arguments
 */

import { schemaProblem, takesType } from '../../actions/schema.js';

/** The value a text is the JSON of, or undefined when it is none. */
function jsonOf(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * @param {object} schema - The parameter's
 * @param {unknown} value - As the call gave it
 * @returns {unknown} The same value where there is nothing to read
 */
export function readArguments(schema, value) {
  if (typeof value === 'string') {
    if (schemaProblem(schema, value) === null) return value;
    const said = jsonOf(value);
    return said === undefined || typeof said === 'string' || !takesType(schema, said) ? value : readArguments(schema, said);
  }
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  // The one form it can be: a value several forms take is read by none of them.
  const forms = schema.oneOf === undefined ? [schema] : schema.oneOf.filter(form => takesType(form, value));
  if (forms.length !== 1) return value;
  const [form] = forms;
  if (Array.isArray(value)) {
    return form.items === undefined ? value : value.map(item => readArguments(form.items, item));
  }
  const required = new Set(form.required ?? []);
  // From entries, so that every name stays the object's own and the check meets it, `__proto__` too.
  return Object.fromEntries(Object.entries(value).flatMap(([key, given]) => {
    const sub = Object.hasOwn(form.properties ?? {}, key) ? form.properties[key] : null;
    if (sub === null) return [[key, given]];
    return given !== null || required.has(key) || takesType(sub, null) ? [[key, readArguments(sub, given)]] : [];
  }));
}
