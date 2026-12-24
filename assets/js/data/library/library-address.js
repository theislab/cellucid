/**
 * Where the library is read from: the folder of its `library.json`, named by
 * the page's one `cellucid-library` meta element (`index.html`). Whoever
 * serves the page can name another there (a test's server, a developer's),
 * as for the sample catalog. A page without the element has no library: a
 * person's own files still work.
 */

import { folderAddressOfPage } from '../folder-address.js';

/** The meta element that names the folder. */
const LIBRARY_META = 'cellucid-library';

function configurationError(message) {
  const error = new Error(`Library configuration: ${message}`);
  error.name = 'ConfigurationError';
  return error;
}

/**
 * The library's folder, ending in `/`, or null when the page names none.
 *
 * @param {Document|null} [doc]
 * @returns {string|null}
 */
export function libraryAddress(doc = globalThis.document ?? null) {
  return doc === null ? null : folderAddressOfPage(doc, LIBRARY_META, configurationError);
}
