/**
 * What the validation tests of Compute's graph tools (`layout-quality`,
 * `label-purity`, `label-propagation`, `label-agreement`) share: their
 * reference (`fixtures/compute/graph-tools-reference.json`, written by
 * `scripts/generate-graph-tools-reference.py`), a run of one method alone
 * computed in this thread as the page computes it, and Pancreas's stored
 * graph as a run is handed it.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { keysAt } from '../../assets/js/app/compute/methods/define-method.js';
import { computeInline } from './compute-inline.mjs';
import { datasetReader, readGraph } from './dataset-folder.mjs';

/** The reference, parsed. */
export const REFERENCE = JSON.parse(readFileSync(new URL('../fixtures/compute/graph-tools-reference.json', import.meta.url), 'utf8'));

/** The two values the same double (NaN equal to NaN). */
export const same = (a, b) => Object.is(a, b);

/**
 * A run of one method alone, computed in this thread as the page computes it: `inputs` by role, each `{key, parts,
 * categories?}` (a labeling's categories as its fill answers them).
 */
export function runAlone(method, options, shape, inputs) {
  const params = { ...method.options.defaults(), ...options };
  const resolved = method.kernel.resolve(params, shape);
  const [made] = computeInline([{
    method, params, resolved, shape,
    keys: keysAt(method, { params: { ...params, ...resolved.params } }).written,
    inputs: Object.fromEntries(Object.entries(inputs).map(([role, input]) => [role, { key: input.key, columns: null }])),
    arrays: Object.fromEntries(Object.entries(inputs).filter(([, input]) => input.parts !== undefined).map(([role, input]) => [role, input.parts])),
    answers: Object.fromEntries(Object.entries(inputs).filter(([, input]) => input.categories !== undefined).map(([role, input]) => [role, { codes: { categories: input.categories } }])),
  }]);
  return { made, resolved };
}

/** An element of a run by its key (and its slot, where two share a key). */
export function elementAt(made, key, slot = null) {
  const element = made.elements.find(each => each.key === key && (slot === null || each.slot === slot));
  assert.ok(element !== undefined, `no element ${key} among ${made.elements.map(each => each.key).join(', ')}`);
  return element;
}

/** What a kernel sized by what it reads is told of `read` (`kernel.sizedBy.sizes`, run to its end). */
export function sizedOf(method, shape, read) {
  const steps = method.kernel.sizedBy.sizes(shape, read);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

/** Pancreas's stored graph and a labeling of it, as a run is handed them. */
export async function pancreas(t) {
  const reader = await datasetReader(t, REFERENCE.folder);
  if (reader === null) return null;
  const graph = await readGraph(reader, 'connectivities');
  return { reader, graph: { indptr: graph.indptr, indices: graph.indices, data: graph.data }, entries: graph.indices.length };
}
