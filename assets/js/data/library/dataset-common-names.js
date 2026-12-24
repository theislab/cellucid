/**
 * The common names of a dataset's genes, read when they are first wanted: a
 * search, a list of genes or an action that names a gene the data do not
 * have asks here. The organism is told from the data's own gene names
 * (`gene-tables.js`), its table is an entry of the library like any other
 * (its size said, its download checked and kept), and which gene a name is of
 * is decided in `common-names.js`.
 *
 * The table is read once a page, whoever asks first: one caller that goes
 * away (another letter typed) does not stop it for the next.
 */

import { awaitWithSignal } from '../../utils/abort.js';
import { ContractError } from '../../utils/errors.js';
import { formatBytes } from '../../utils/format-units.js';
import { ensemblStableId } from '../gene-sets/ensembl-id.js';
import { commonNamesIn, indexCommonNames } from './common-names.js';
import { organismOfGenes } from './gene-tables.js';
import { newestTable } from './library-genes.js';
import { getLibraryFile } from './store.js';

/** @typedef {import('./common-names.js').DatasetCommonNames} DatasetCommonNames */
/** @typedef {(said: import('./store.js').LibraryFileSaid) => void} OnDownload */

/** Each table asked for this page, by its digest: its names in an index, being made or made. @type {Map<string, Promise<import('./common-names.js').CommonNames>>} */
const indexes = new Map();
/** What each was found to say of a list of genes, by the identities of the genes: a dataset's lists are few. @type {WeakMap<object, Array<{names: ReadonlyArray<string>, index: object, here: DatasetCommonNames}>>} */
const datasets = new WeakMap();

const sameNames = (a, b) => a === b || (a.length === b.length && a.every((name, at) => name === b[at]));

/** The index of a table, read and made once a page; one that could not be read is asked for again. */
function indexOf(value, onDownload, ask) {
  const held = indexes.get(value.sha256);
  if (held !== undefined) return held;
  const made = getLibraryFile(value, { kind: 'gene-aliases', onDownload, ...ask }).then(({ data }) => indexCommonNames(data));
  indexes.set(value.sha256, made);
  made.catch(() => indexes.delete(value.sha256));
  return made;
}

/**
 * The organism's table of gene names, where the data name their genes by
 * Ensembl ids: it says which id a symbol is of. A few ids among symbols are
 * genes that have none.
 */
async function tableOfIds({ names }, organism, onDownload, ask) {
  if (names.filter(name => ensemblStableId(name) !== null).length * 2 <= names.length) return null;
  const table = await newestTable('gene-names', organism, ask);
  return table === null ? null : (await getLibraryFile(table, { kind: 'gene-names', onDownload, ...ask })).data;
}

/**
 * The common names of a dataset's genes, or null where the library has none
 * for them: the data's gene names say no organism, or one it does not list.
 *
 * @param {import('./gene-match.js').DatasetGenes} dataset - The genes there are to find: the names shown, and their identities
 * @param {{signal?: AbortSignal|null, onDownload?: OnDownload|null, address?: string|null, environment?: Object}} [ask] -
 *   `signal`: ends the waiting, not the reading; `onDownload`: told what is about to be downloaded
 * @returns {Promise<DatasetCommonNames|null>}
 */
export async function readCommonNames(dataset, { signal = null, onDownload = null, address = undefined, environment = globalThis } = {}) {
  if (!Array.isArray(dataset?.names)) throw new ContractError('common-names-genes', 'Common names are looked up among a list of gene names');
  const { known, looks } = organismOfGenes(dataset);
  const organism = known ?? looks;
  if (organism === null) return null;
  const ask = { address, environment };
  const reading = (async () => {
    const value = await newestTable('gene-aliases', organism, ask);
    if (value === null) return null;
    const index = await indexOf(value, onDownload, ask);
    const of = dataset.identities ?? dataset.names;
    const held = datasets.get(of) ?? [];
    const same = held.find(each => each.index === index && sameNames(each.names, dataset.names));
    if (same !== undefined) return same.here;
    const here = commonNamesIn(index, dataset, await tableOfIds(dataset, organism, onDownload, ask));
    datasets.set(of, [...held.slice(-1), { names: dataset.names, index, here }]);
    return here;
  })();
  return awaitWithSignal(reading, signal);
}

/** What a table's download is, as a line says it while it runs. @param {import('./store.js').LibraryFileSaid} said */
export const readingNamesText = ({ bytes }) => `Reading the common names of genes (${formatBytes(bytes)})…`;
