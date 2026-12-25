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
 * neither shows an empty browser as one that keeps nothing. An action's
 * reading (`pressed`) is whole or fails with that.
 *
 * @module ui/modules/kept-stores-reading
 */

import { keptStoragePlace, listKeptStores } from '../../../data/anndata/transcode/space.js';
import { rememberedHostPaces, rememberedHosts } from '../../../data/host-link-memory.js';
import { countDecoderDecisions } from '../../../formats/io/decoder-memory.js';
import { readSavedStates } from '../../history/autosave.js';
import { listLocalFiles } from '../../library/local-file-handles.js';
import { listMyDatasets } from '../../library/my-datasets.js';
import { KEPT_DATABASE } from '../../../data/kept/catalog.js';
import { STORAGE_SILENT, storageSilent } from '../../../utils/indexed-db-open.js';
import { askDatabase, askOnPress, askStorage, readParts } from '../../../utils/storage-wait.js';

/** Said in the place of a list of what is kept until it is read. */
export const READING = 'Reading what is stored…';
/** Said of a list of what is kept while the browser's storage gives no answer, and what comes of it. */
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
 * @param {{list?: () => Promise<Array>, place?: () => Promise<Object>, savedStates?: (options: {late: (states: Array) => void, pressed?: boolean}) => Promise<Array>,
 *   localFiles?: () => Promise<Array>, library?: () => Promise<Array>, decoders?: () => Promise<number>,
 *   hosts?: () => Array, paces?: () => Array, late?: ((reading: StoredReading) => void)|null, pressed?: boolean}} [sources] - Who
 *   answers each part; `late`: given the reading again whenever a part of it answers after all; `pressed`: it is waited
 *   for by itself, and rejects (`STORAGE_SILENT`) where a part gives no answer
 * @returns {Promise<StoredReading>}
 */
export async function readStored({
  list = listKeptStores, place = keptStoragePlace, savedStates = options => readSavedStates(undefined, { ...options, leaving: true }), localFiles = listLocalFiles,
  library = listMyDatasets, decoders = countDecoderDecisions, hosts = rememberedHosts, paces = rememberedHostPaces, late = null, pressed = false,
} = {}) {
  /** @returns {StoredReading} */
  const reading = parts => ({
    kept: parts.kept ?? [], saved: parts.saved ?? [], local: parts.local ?? [], listed: parts.listed ?? [], decoders: parts.decoders ?? 0,
    place: Object.values(parts).includes(null) ? null : parts.place,
    hosts: hosts(), paces: paces(),
  });
  const ofStorage = (question, late) => (pressed ? askOnPress(question, null) : askStorage(globalThis, question, null, late));
  const ofDatabase = (question, late) => (pressed ? askOnPress(question, null) : askDatabase(globalThis, question, null, late));
  // A part with no answer is null.
  const read = reading(await readParts({
    place: late => ofStorage(place, late),
    kept: late => ofStorage(list, late),
    saved: late => savedStates({ late, pressed }).catch(error => (error?.code === STORAGE_SILENT ? null : [])),
    local: late => ofDatabase(localFiles, late),
    listed: late => ofDatabase(library, late),
    decoders: late => ofDatabase(decoders, late),
  }, late === null ? null : parts => late(reading(parts))));
  if (pressed && read.place === null) throw storageSilent(KEPT_DATABASE);
  return read;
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
