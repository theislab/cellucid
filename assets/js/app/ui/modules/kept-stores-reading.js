/**
 * @fileoverview What this browser keeps for later visits, read as one: the
 * kept items (`data/anndata/transcode/space.js`), the saved states of
 * histories, My datasets and the files of this computer kept to reopen, the
 * connection speeds and request spacings remembered per host, the decoder
 * choices, and where all of it lives. The Stored line
 * (`kept-stores-line.js`), its dialog's rows and `stored.list`
 * (`kept-stores-dialog.js`) read it here, and whether there is anything to
 * list is asked of it here (`keepsAnything`), so the line's Manage… is on
 * whenever the dialog has a row.
 *
 * A storage that gives no answer (`utils/storage-wait.js`) is read as far as
 * it said: a part it did not answer is empty, and `place` is null, so that
 * neither shows an empty browser as one that keeps nothing.
 *
 * @module ui/modules/kept-stores-reading
 */

import { keptStoragePlace, listKeptStores } from '../../../data/anndata/transcode/space.js';
import { rememberedHostPaces, rememberedHosts } from '../../../data/host-link-memory.js';
import { countDecoderDecisions } from '../../../formats/io/decoder-memory.js';
import { readSavedStates } from '../../history/autosave.js';
import { listLocalFiles } from '../../library/local-file-handles.js';
import { listMyDatasets } from '../../library/my-datasets.js';
import { STORAGE_SILENT } from '../../../utils/indexed-db-open.js';
import { askDatabase, askStorage, readParts } from '../../../utils/storage-wait.js';

/** Said in a row's one line while the browser's storage gives no answer. */
export const NO_ANSWER = 'No answer from storage';
/** Said of a list of what is kept meanwhile, and what comes of it. */
export const NO_ANSWER_YET = 'This browser\'s storage gives no answer, so what it keeps cannot be listed.';
/** Said under a list of the parts that did answer. */
export const NOT_ALL_YET = 'This browser\'s storage gives no answer, so not all it keeps is listed.';
export const UNTIL_IT_ANSWERS = 'It is listed once it answers; if that lasts, restart the browser.';

/**
 * @typedef {{
 *   kept: Array<import('../../../data/anndata/transcode/space.js').KeptItem>,
 *   place: Awaited<ReturnType<typeof keptStoragePlace>>|null,
 *   saved: Array, local: Array, listed: Array, decoders: number, hosts: Array, paces: Array,
 * }} StoredReading - `kept`: the kept items; `place`: where they live, null when a part of the storage gave no answer;
 *   `saved`: the saved states; `listed`: My datasets, `local`: the files
 *   among them kept to reopen; `decoders`: how many decoder choices;
 *   `hosts`: the connection speeds; `paces`: the request spacings
 */

/**
 * @param {{list?: () => Promise<Array>, place?: () => Promise<Object>, savedStates?: (options: {late: (states: Array) => void}) => Promise<Array>,
 *   localFiles?: () => Promise<Array>, library?: () => Promise<Array>, decoders?: () => Promise<number>,
 *   hosts?: () => Array, paces?: () => Array, late?: ((reading: StoredReading) => void)|null}} [sources] - Who answers
 *   each part; `late`: given the reading again whenever a part of it answers after all
 * @returns {Promise<StoredReading>}
 */
export async function readStored({
  list = listKeptStores, place = keptStoragePlace, savedStates = options => readSavedStates(undefined, { ...options, leaving: true }), localFiles = listLocalFiles,
  library = listMyDatasets, decoders = countDecoderDecisions, hosts = rememberedHosts, paces = rememberedHostPaces, late = null,
} = {}) {
  /** @returns {StoredReading} */
  const reading = parts => ({
    kept: parts.kept ?? [], saved: parts.saved ?? [], local: parts.local ?? [], listed: parts.listed ?? [], decoders: parts.decoders ?? 0,
    place: Object.values(parts).includes(null) ? null : parts.place,
    hosts: hosts(), paces: paces(),
  });
  // A part with no answer is null.
  return reading(await readParts({
    place: late => askStorage(globalThis, place, null, late),
    kept: late => askStorage(globalThis, list, null, late),
    saved: late => savedStates({ late }).catch(error => (error?.code === STORAGE_SILENT ? null : [])),
    local: late => askDatabase(globalThis, localFiles, null, late),
    listed: late => askDatabase(globalThis, library, null, late),
    decoders: late => askDatabase(globalThis, decoders, null, late),
  }, late === null ? null : parts => late(reading(parts))));
}

/**
 * Whether the Stored dialog has a row for `reading`.
 *
 * @param {Omit<StoredReading, 'place'>} reading
 * @returns {boolean}
 */
export function keepsAnything({ kept, saved, local, listed, decoders, hosts, paces }) {
  return decoders > 0 || [kept, saved, local, listed, hosts, paces].some(kind => kind.length > 0);
}
