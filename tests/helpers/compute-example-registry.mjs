/**
 * Two examples of the family `integration` (`compute-example-method.mjs`)
 * put in the registry of Compute's methods (`app/compute/methods/index.js`),
 * for the contract tests that run a method of the family whole: planned,
 * computed, landed and read by the next steps, as any method the registry
 * lists. Import this module alone, then what reads the registry with
 * `await import()`: a module a test imports beside it is loaded before the
 * examples stand there, and `methodOf('example-correction')` then throws.
 *
 * @module tests/helpers/compute-example-registry
 */
import { registerHooks } from 'node:module';

import { listingExamples } from './compute-example-listing.mjs';

const REGISTRY = new URL('../../assets/js/app/compute/methods/index.js', import.meta.url).href;
const DEFINE = new URL('./define-example.mjs', import.meta.url).href;
const EXAMPLES = new URL('./compute-example-method.mjs', import.meta.url).href;

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== REGISTRY) return loaded;
    return { ...loaded, source: listingExamples(String(loaded.source), { examples: EXAMPLES, define: DEFINE }) };
  },
});
