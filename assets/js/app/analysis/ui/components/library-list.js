/**
 * @fileoverview The files of one kind of the library as a menu lists them:
 * the entries under their organism, the data's first, then a person's own
 * files, each with how much it holds. An entry's licence, download and
 * citation are in its title. The control of an option that reads one
 * (`library-control.js`) and the gene-set editor's choice of a set of one
 * (`library-set-picker.js`) open it.
 *
 * @module analysis/ui/components/library-list
 */

import { readLibraryCatalog } from '../../../../data/library/catalog.js';
import { listLibraryFiles } from '../../../../data/kept/library-files.js';
import { LIBRARY_KINDS } from '../../../../data/library/kinds.js';
import { LibraryRefused } from '../../../../data/library/library-refused.js';
import { libraryEntryName } from '../../../../data/library/library-words.js';
import { realmHosts } from '../../../../formats/io/hosts.js';
import { formatBytes } from '../../../../utils/format-units.js';
import { upperFirst } from '../../../../utils/text-case.js';

/** @typedef {import('../../../ui/components/menu.js').MenuItem} MenuItem */

/** Entries past which the list has a field to find one by typing: more than stand in view at once. */
const FIND_FROM = 20;

/** What stands in the list for a person's own files while the browser's storage does not say which there are. */
const STORAGE_UNREAD = Object.freeze({
  label: 'This browser\'s storage gives no answer', disabled: true, title: 'Your files opened before are listed once it answers. If that lasts, restart the browser.',
});

/** How a file that is here is told of: stored in this browser, or downloaded and held by this page alone. */
export const hereWord = ({ stored }) => (stored ? 'stored' : 'downloaded');

/**
 * The menu's items, under a heading for each organism and one for a person's
 * own files, and the words of the field that finds one (`menu.js` `find`) for
 * a list longer than its view; with why the library's own are not among them,
 * where it cannot be read. Of a kind the library holds none of, a person's own
 * files are all there are, and need no heading.
 *
 * @param {object} ask
 * @param {string} ask.kind - `data/library/kinds.js` `LIBRARY_KINDS`
 * @param {'human'|'mouse'|null} ask.organism - What the dataset's genes look like
 * @param {string|null} [ask.shown] - The digest of the file chosen, checked in the list
 * @param {(value: import('../../../../data/library/library-value.js').LibraryValue) => void} ask.choose
 * @param {AbortSignal} ask.signal
 * @returns {Promise<{refused: LibraryRefused|null, items: MenuItem[], find: string|null}>}
 */
export async function libraryFileMenu({ kind, organism, shown = null, choose, signal }) {
  const { size, ownOnly = false } = LIBRARY_KINDS[kind];
  const { files: kept, unread } = await listLibraryFiles(globalThis, null, { pressed: true });
  const files = kept.filter(file => file.kind === kind);
  const here = new Map(files.map(file => [file.sha256, file]));
  let entries = /** @type {ReadonlyArray<import('../../../../data/library/catalog.js').LibraryEntry>} */ ([]);
  let refused = /** @type {LibraryRefused|null} */ (null);
  let offline = false;
  try {
    const catalog = ownOnly ? { entries: [], offline: false } : await readLibraryCatalog({ signal });
    entries = catalog.entries.filter(each => each.kind === kind);
    offline = catalog.offline || !realmHosts.online();
  } catch (error) {
    if (!(error instanceof LibraryRefused)) throw error;
    refused = error;
  }
  const groups = [...new Set(entries.map(each => each.organism))].sort((a, b) => Number(b === organism) - Number(a === organism));
  /** @type {MenuItem[]} */
  const items = groups.flatMap(group => [{ heading: upperFirst(group) }, ...entries.filter(each => each.organism === group).map(each => {
    const version = each.versions[0];
    const kept = here.get(version.sha256);
    const unreachable = offline && kept === undefined;
    const about = each.facts === undefined ? '' : each.facts.about;
    return {
      label: each.title,
      hint: `${size(version.counts)}${unreachable ? ' · needs a connection' : ''}`,
      words: about,
      checked: shown === version.sha256,
      disabled: unreachable,
      title: `${libraryEntryName(each)}, version ${version.version}${about === '' ? '' : `: ${about}`}. ${each.license.name}, ${kept === undefined ? formatBytes(version.bytes) : hereWord(kept)}. ${each.citation.text}`,
      run: () => choose({ entry: each.id, version: version.version, sha256: version.sha256 }),
    };
  })]);
  const mine = files.filter(file => file.own !== null);
  if (mine.length > 0 || unread) {
    items.push(...(ownOnly ? [] : [{ heading: 'Your files' }]), ...mine.map(file => ({
      label: /** @type {string} */ (file.own),
      hint: file.counts === null ? '' : size(file.counts),
      checked: shown === file.sha256,
      run: () => choose({ file: /** @type {string} */ (file.own), sha256: file.sha256 }),
    })), ...(unread ? [STORAGE_UNREAD] : []));
  }
  return { refused, items, find: entries.length + mine.length <= FIND_FROM ? null : entries.some(each => each.facts !== undefined) ? 'Find by name or tissue' : 'Find by name' };
}
