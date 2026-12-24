// The app's page as a server of the working tree serves it: marked as the
// page that runs its sources at the origin it is served at.
//
// The page's boot runs its sources (`assets/js/app/main.js` through the
// import map, every module as it is on disk) only where the page names its
// own origin in a `SOURCES_MARK` meta element, and the page bundle
// (`assets/page/`) everywhere else; its workers follow it
// (`assets/js/workers/worker-script.js`). No shipped page carries the mark:
// a deployed site and the Python and R packages' viewers, which serve a
// published build as it is, run the bundle. The web repository's own servers
// write it into the page they serve (`scripts/serve-browser-tests.mjs`, which
// is `npm run serve` and the browser tests' server, and the measuring
// scripts), so an edited module is live on the next reload with nothing
// built. The mark names an origin rather than saying "sources": a package's
// web cache filled from such a server (`--web-source-url`) holds the marked
// page, and serves it at an origin of its own, where it runs the bundle.

import { SOURCES_MARK } from '../../assets/js/workers/worker-script.js';

/** The import map's script tag, before which the mark goes: the boot reads it after the map. */
const IMPORT_MAP = /^([ \t]*)<script type="importmap">/m;

/**
 * `html`, the text of the app's `index.html`, marked as the page that runs
 * its sources at `origin` (`http://127.0.0.1:4173`): a `SOURCES_MARK` meta
 * element before its import map.
 *
 * @param {string} html
 * @param {string} origin the origin the page is served at, as `location.origin` spells it
 * @returns {string}
 */
export function workingTreePage(html, origin) {
  const exact = new URL(origin).origin;
  if (exact !== origin) throw new TypeError(`A page is marked with an origin as location.origin spells it, not ${JSON.stringify(origin)}.`);
  if (!IMPORT_MAP.test(html)) throw new Error('The page has no import map to mark it before: it is not the app\'s index.html.');
  return html.replace(IMPORT_MAP, (tag, indent) => `${indent}<meta name="${SOURCES_MARK}" content="${origin}" />\n${tag}`);
}
