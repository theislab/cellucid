/**
 * What a stand-in page needs to be the page a server of the working tree
 * serves: its own origin, and a document that answers the sources mark with
 * it (`SOURCES_MARK`, `scripts/lib/working-tree-page.mjs`). The app's code
 * then starts its workers from their sources, as the test server's page does.
 *
 * A test that gives `globalThis` a `document` gives it this too. Without the
 * mark a page is a deployed site's, so the test would run the built bundles
 * instead of the sources it is about.
 */
import { SOURCES_MARK } from '../../assets/js/workers/worker-script.js';

/**
 * @param {string} [origin]
 * @returns {{ location: { origin: string }, querySelector: (selector: string) => ({ getAttribute: (name: string) => string | null } | null) }}
 *   `location` for the page's globals, `querySelector` for its document (nothing but the mark is in it)
 */
export function sourcesPage(origin = 'http://127.0.0.1:4173') {
  const mark = { getAttribute: name => (name === 'content' ? origin : null) };
  return {
    location: { origin },
    querySelector: selector => (selector === `meta[name="${SOURCES_MARK}"]` ? mark : null),
  };
}
