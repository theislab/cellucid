/**
 * The registry of Compute's methods (`app/compute/methods/index.js`) as a
 * source that lists two more: the example corrections for batches of
 * `compute-example-method.mjs`. One rewrite for the module a Node test loads
 * (`compute-example-registry.mjs`) and the one a page is served
 * (`tests/browser/helpers/example-corrections.mjs`).
 */
const LISTED = /export const METHODS = Object\.freeze\(\[([^\]]+)\]\);/;

/**
 * @param {string} source - The registry's
 * @param {{examples: string, define: string}} from - What its imports of the examples and of `define-example.mjs` name
 * @returns {string}
 */
export function listingExamples(source, { examples, define }) {
  if (!LISTED.test(source)) throw new Error('app/compute/methods/index.js lists its methods another way: say how in LISTED.');
  return [
    `import { EXAMPLE_BATCH_GRAPH_SPEC, EXAMPLE_CORRECTION_SPEC } from '${examples}';`,
    `import { defineExample } from '${define}';`,
    source.replace(LISTED, (_, listed) => `export const METHODS = Object.freeze([${listed}, defineExample(EXAMPLE_CORRECTION_SPEC), defineExample(EXAMPLE_BATCH_GRAPH_SPEC)]);`),
  ].join('\n');
}
