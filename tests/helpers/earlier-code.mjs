/**
 * What an earlier version of Cellucid computed, for the contract tests of
 * the code behind computed values (`data/kept/result-code.js`): work run
 * while a method's code is another (`byEarlier`). What differs between two
 * versions is the fingerprint of the method's code
 * (`scripts/kept-code-fingerprints.mjs`), so that is all that is changed:
 * the values are kept, saved and shared by the app itself.
 *
 * The fingerprints are constants of the app, so this module must be
 * evaluated before any module of the app is loaded: a test imports it
 * statically and everything else with `await import(…)`.
 *
 * @module tests/helpers/earlier-code
 */
import { registerHooks } from 'node:module';

const FINGERPRINTS = new URL('../../assets/js/data/anndata/transcode/kept-code-fingerprints.js', import.meta.url).href;

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    return url === FINGERPRINTS ? { ...loaded, source: String(loaded.source).replace('Object.freeze(', '(') } : loaded;
  },
});
const { KEPT_CODE_FINGERPRINTS } = await import(FINGERPRINTS);
if (Object.isFrozen(KEPT_CODE_FINGERPRINTS)) throw new Error('tests/helpers/earlier-code.mjs is imported before any module of the app.');

/** The fingerprint a method has in the earlier version. */
export const EARLIER = '0'.repeat(16);

/**
 * Run `work` as the app was when the code of each of `methods` was another.
 *
 * @template T
 * @param {string[]} methods
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function byEarlier(methods, work) {
  const now = methods.map(method => [`compute:${method}`, KEPT_CODE_FINGERPRINTS[`compute:${method}`]]);
  for (const [kind, fingerprint] of now) {
    if (fingerprint === undefined) throw new Error(`${kind} has no code of its own.`);
    KEPT_CODE_FINGERPRINTS[kind] = EARLIER;
  }
  try {
    return await work();
  } finally {
    Object.assign(KEPT_CODE_FINGERPRINTS, Object.fromEntries(now));
  }
}
