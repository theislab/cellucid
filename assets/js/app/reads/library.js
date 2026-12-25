/**
 * @fileoverview The library's list as a read (`library.list`): the entries of
 * its catalog and the person's own files, with what of them is in this
 * browser. The whole catalog is a hundred entries: each is listed by what one
 * is chosen by, and its terms, sources and versions are said of those named.
 *
 * @module app/reads/library
 */

import { readLibraryCatalog } from '../../data/library/catalog.js';
import { LIBRARY_KINDS } from '../../data/library/kinds.js';
import { LIBRARY_REFUSALS } from '../../data/library/library-refused.js';
import { KEPT_DATABASE } from '../../data/kept/catalog.js';
import { listLibraryFiles } from '../../data/kept/library-files.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { quoteName } from '../actions/targets/names.js';
import { libraryRefusal } from '../analysis/shared/library-options.js';
import { storageSilent } from '../../utils/indexed-db-open.js';

/**
 * @param {{kind?: string, organism?: string, ids?: string[]}} params
 * @param {{signal?: AbortSignal|null}} ctx
 * @param {{address?: string, environment?: Object}} [where] - The library's folder and the browser's storage: the page's, by default
 */
export async function listLibrary({ kind, organism, ids }, { signal = null }, { address, environment = globalThis } = {}) {
  const wanted = item => kind === undefined || item.kind === kind;
  const catalog = await readLibraryCatalog({ signal, address, environment }).catch(error => { throw libraryRefusal(error, 'library.list'); });
  const unknown = ids?.find(id => !catalog.entries.some(entry => entry.id === id));
  if (unknown !== undefined) throw new ActionRefused(`The library has no entry ${quoteName(unknown)}: library.list with a kind and an organism names what there is.`, { code: LIBRARY_REFUSALS.noSuchEntry, type: 'library.list' });
  const { files: kept, unread } = await listLibraryFiles(environment, null, { pressed: true });
  const files = kept.filter(wanted);
  const here = new Set(files.map(file => file.sha256));
  const versionOf = (entry, { version, counts, bytes, sha256 }) => ({ version, holds: LIBRARY_KINDS[entry.kind].size(counts), bytes, kept: here.has(sha256) });
  const named = ids === undefined ? null : new Set(ids);
  const listed = catalog.entries.filter(entry => wanted(entry) && (organism === undefined || entry.organism === organism) && (named === null || named.has(entry.id)));
  return {
    entries: listed.map(entry => ({
      id: entry.id,
      kind: entry.kind,
      title: entry.title,
      organism: entry.organism,
      ...versionOf(entry, entry.versions[0]),
      ...(named === null ? {} : termsOf(entry, versionOf)),
    })),
    own_files: files.filter(file => file.own !== null).map(file => ({ file: file.own, kind: file.kind, ...(file.counts === null ? {} : { holds: LIBRARY_KINDS[file.kind].size(file.counts) }), sha256: file.sha256 })),
    // No answer is not "none": which files are in this browser is not known then.
    ...(unread ? { own_files_unread: storageSilent(KEPT_DATABASE).message } : {}),
    offline: catalog.offline,
  };
}

/** An entry's terms, what to cite with a result made with it, what it was made from and its versions. */
function termsOf(entry, versionOf) {
  return {
    license: entry.license.name,
    license_url: entry.license.url,
    ...(entry.license.holder === undefined ? {} : { license_holder: entry.license.holder }),
    citation: entry.citation.text,
    citation_url: entry.citation.url,
    source: entry.source,
    ...(entry.facts === undefined ? {} : { about: entry.facts.about }),
    versions: entry.versions.map(version => ({ ...versionOf(entry, version), sha256: version.sha256 })),
  };
}
