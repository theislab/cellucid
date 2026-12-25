/**
 * The page's theme bootstrap (`app/ui/core/theme-init.js`), run as the page
 * runs it: a classic script, before any module, in a realm of its own whose
 * `document`, `localStorage` and computer (`computerScheme`) the test gives.
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const BOOTSTRAP_URL = new URL('../../assets/js/app/ui/core/theme-init.js', import.meta.url);
const BOOTSTRAP = new vm.Script(readFileSync(BOOTSTRAP_URL, 'utf8'), { filename: BOOTSTRAP_URL.href });

/**
 * The one media query the theme asks, `(prefers-color-scheme: dark)`, of a
 * computer the test sets light or dark.
 * @param {boolean} [dark]
 */
export function computerScheme(dark = false) {
  const listeners = new Set();
  return {
    matchMedia(query) {
      if (query !== '(prefers-color-scheme: dark)') throw new Error(`Unexpected media query: ${query}`);
      return {
        get matches() { return dark; },
        addEventListener(type, listener) { listeners.add(listener); },
        removeEventListener(type, listener) { listeners.delete(listener); },
      };
    },
    /** Set the computer light or dark, as a person or its clock does. */
    set(next) {
      if (next === dark) return;
      dark = next;
      for (const listener of [...listeners]) listener({ matches: dark });
    },
  };
}

/**
 * Run the bootstrap once.
 *
 * @param {object} options
 * @param {{ dataset: Record<string, string> }} options.root `<html>`, with the defaults it declares
 * @param {Record<string, string|null>} [options.stored] what the site keeps, by key
 * @param {Error|null} [options.getFailure] what a read of the site's storage throws (site data blocked)
 * @param {ReturnType<typeof computerScheme>} [options.computer] the computer's own scheme (light when left out)
 * @returns {{ root: object, body: { dataset: object }, getCount: number, failure: unknown, bootstrapFailure: unknown }}
 *   `failure`: what the script threw; `bootstrapFailure`: what it left for the app to report.
 */
export function runThemeBootstrap({ root, stored = {}, getFailure = null, computer = computerScheme() }) {
  const body = { dataset: {} };
  let getCount = 0;
  const context = vm.createContext({
    document: { documentElement: root, body },
    globalThis: null,
    matchMedia: computer.matchMedia,
    localStorage: {
      getItem(key) {
        getCount += 1;
        if (getFailure) throw getFailure;
        if (key !== 'cellucid_theme' && key !== 'cellucid_viewer_background') {
          throw new Error(`Unexpected storage key: ${key}`);
        }
        return stored[key] ?? null;
      },
    },
  });
  context.globalThis = context;
  let failure = null;
  try {
    BOOTSTRAP.runInContext(context);
  } catch (error) {
    failure = error;
  }
  return { root, body, getCount, failure, bootstrapFailure: context.__cellucidThemeBootstrapFailure };
}
