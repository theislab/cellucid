/**
 * The options that name a file of the library (`option-schema.js` kind
 * `library`), or a gene set of one (kind `gene-sets`), where an action gives
 * them: an agent, Python or R may write an entry's id alone, a version of it,
 * its own file or its own sets, and a gene set by its name and its file. The
 * step holds the full name it came to, and of a set its genes too, so making
 * it again reads the same whatever the library offers by then. A form lists
 * the entries of the organism the open dataset looks to be of first.
 */

import { ActionRefused } from '../../actions/dispatcher.js';
import { geneSetNamed } from '../../../data/library/gene-sets.js';
import { isLibraryValue, libraryValueName } from '../../../data/library/library-value.js';
import { completeLibraryValue, describeLibraryFile, getLibraryFile } from '../../../data/library/store.js';
import { LIBRARY_REFUSALS, LibraryRefused } from '../../../data/library/library-refused.js';
import { organismOfGenes } from '../../../data/library/gene-tables.js';
import { NO_ANSWER } from '../../../utils/storage-wait.js';
import { fileBeside, readBeside } from './beside-file.js';
import { geneIdentities } from './gene-sets.js';

/** The line of a status where the library, or a file of it, is out of reach. */
export const OUT_OF_REACH_LINE = 'The library cannot be reached';

/** That line for what is out of reach by `error`: a person's own file is in this browser alone. @param {any} error */
export const outOfReachLine = error => (error?.code === LIBRARY_REFUSALS.silent ? NO_ANSWER : OUT_OF_REACH_LINE);

/**
 * An action's refusal for the library's (`LibraryRefused`), by the same code
 * and words; any other error as it is.
 *
 * @param {unknown} error
 * @param {string} type - The action
 * @returns {unknown}
 */
export function libraryRefusal(error, type) {
  return error instanceof LibraryRefused ? new ActionRefused(error.message, { code: error.code, type, cause: error }) : error;
}

/**
 * The organism the genes of the open dataset look to be of, for the order of
 * a list (`renderOptionsForm`'s `geneOrganism`).
 *
 * @param {Parameters<typeof geneIdentities>[0]} varData - The state's
 * @returns {'human'|'mouse'|null}
 */
export function organismOfDataset(varData) {
  const identities = geneIdentities(varData);
  if (!organisms.has(identities)) organisms.set(identities, organismOfGenes({ names: [...identities.ids.values()], identities }).looks);
  return organisms.get(identities) ?? null;
}

/** By a gene list's identities (`geneIdentities`, one a list), the organism its names look to be of. */
const organisms = new WeakMap();

/**
 * The entry of the library an option's null reads, by the organism the data
 * look to be of: the human one where nothing tells.
 *
 * @param {{automatic?: {human: string, mouse: string}}} entry
 * @param {'human'|'mouse'|null} organism - `organismOfDataset`
 * @returns {string|null} Null where null means none is chosen, or the file beside the dataset
 */
export function automaticLibraryEntry(entry, organism) {
  return entry.automatic?.[organism ?? 'human'] ?? null;
}

/** Whether a method or an analysis has an option that can name a library file, or a gene set of one: a step of it holds them in full. */
export const namesLibrary = ({ options }) => options.entries.some(({ kind }) => kind === 'library' || kind === 'gene-sets');

/** The gene sets of an option's value: one set, several, or none. */
const setsOf = value => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]);

/** Whether a gene set is still to be read from the library file it names: it holds no genes, or its file is not named in full. */
const isNamedSet = set => set?.library !== undefined && !(isLibraryValue(set.library) && Array.isArray(set.genes));

/** A gene set by its full form: one named in a library file with the genes it has there; any other as it is. */
async function completeGeneSet(set, ask) {
  if (!isNamedSet(set)) return set;
  const library = await completeLibraryValue(set.library, ask);
  const { name, genes } = geneSetNamed(await getLibraryFile(/** @type {import('../../../data/library/library-value.js').LibraryValue} */ (library), ask), set.name);
  return { name, genes: [...genes], library };
}

/** An option's value by its full form. */
async function completeOption(entry, value, ask) {
  if (entry.kind === 'library') return completeLibraryValue(value, { ...ask, kind: entry.accepts });
  const sets = [];
  for (const set of setsOf(value)) sets.push(await completeGeneSet(set, { ...ask, kind: 'gene-sets' }));
  return Array.isArray(value) ? sets : sets[0];
}

/**
 * The library files the gene sets of `values` were taken from, each once, as
 * a result cites them (`library-words.js` `libraryCredit`); by its name alone
 * where neither this browser nor the library can say more of it now.
 *
 * @param {{entries: ReadonlyArray<Object>}} options - The options' schema
 * @param {Record<string, any>} values
 * @param {{signal?: AbortSignal|null, address?: string|null, environment?: Object}} [ask]
 * @returns {Promise<Array<import('../../../data/library/store.js').LibraryFileSaid|{value: import('../../../data/library/library-value.js').LibraryValue, name: string, facts: undefined}>>}
 */
export async function geneSetSources(options, values, { signal = null, address = undefined, environment = globalThis } = {}) {
  const files = new Map(options.entries.filter(entry => entry.kind === 'gene-sets').flatMap(({ key }) => setsOf(values[key]))
    .flatMap(({ library }) => (library === undefined ? [] : [[library.sha256, library]])));
  const said = [];
  for (const value of files.values()) {
    try {
      said.push(await describeLibraryFile(value, { kind: 'gene-sets', signal, address, environment }));
    } catch (error) {
      if (!(error instanceof LibraryRefused)) throw error;
      said.push({ value, name: libraryValueName(value), facts: undefined });
    }
  }
  return said;
}

/**
 * `given` with every library option in it by its full name, and every gene
 * set named in a library file with its genes. What names a version is read
 * from the library's list, so this waits for it once; a file is downloaded
 * only for the genes of a set named in it.
 *
 * A null an option has an `automatic` entry for is completed to that entry
 * only for a caller that runs the options and says the data's `organism`: a
 * form's record keeps it null, so it follows the dataset open. An option that
 * does not apply (`when`) is left as it is. One whose `automatic` is `beside`
 * is completed the same way to the file beside the open dataset, read now
 * (`beside-file.js`), and to its explicit none, `false`, where there is
 * none: a step says which it was. One without an explicit none stays null
 * then, and its method says what it needs.
 *
 * @param {{entries: ReadonlyArray<Object>}} options - The options' schema
 * @param {Record<string, any>} given - Some of its options, as the action's parameters hold them; every one of them
 *   where `organism` is given
 * @param {{type: string, organism?: 'human'|'mouse'|null, adapter?: Object|null, context?: Object, onNotes?: (notes: string[]) => void, signal?: AbortSignal|null, address?: string|null,
 *   environment?: Object}} ask - `type`: the action, for its refusal; `adapter`: the open dataset's, for the file beside it; `context`: what the options' `when` reads; `onNotes`: told
 *   what was left out of a person's own file or sets, or taken as said
 * @returns {Promise<Record<string, any>>} `given` itself when it holds none to complete
 */
export async function completeLibraryOptions(options, given, { type, organism = undefined, adapter = null, context = undefined, onNotes = undefined, signal = null, address = undefined, environment = globalThis }) {
  const named = options.entries.flatMap(entry => {
    if (!Object.hasOwn(given, entry.key)) return [];
    const value = given[entry.key];
    if (entry.kind === 'gene-sets') return setsOf(value).some(isNamedSet) ? [{ entry, value }] : [];
    if (entry.kind !== 'library' || value === false) return [];
    if (value !== null) return [{ entry, value }];
    if (organism === undefined || (entry.when !== undefined && entry.when(given, context) !== true)) return [];
    if (entry.automatic === 'beside') return [{ entry, value: null }];
    const automatic = automaticLibraryEntry(entry, organism);
    return automatic === null ? [] : [{ entry, value: automatic }];
  });
  if (named.length === 0) return given;
  const completed = { ...given };
  try {
    for (const { entry, value } of named) {
      const beside = value === null ? fileBeside(adapter, entry.accepts) : null;
      if (value !== null) completed[entry.key] = await completeOption(entry, value, { onNotes, signal, address, environment });
      else completed[entry.key] = beside === null ? (entry.explicitNone === undefined ? null : false) : await readBeside(beside, { kind: entry.accepts, signal, environment });
    }
  } catch (error) {
    throw libraryRefusal(error, type);
  }
  return completed;
}
