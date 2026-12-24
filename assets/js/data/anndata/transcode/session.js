/**
 * One transcoding, from a source to the store of what it holds (or of the
 * arrays of it that cannot be read in parts: `large-chunks.js`), kept across
 * visits (`space.js` says for how long): the store of the same source
 * opened before (in this tab, another one, or an earlier visit) is reused,
 * and where nothing is kept in the storage, the one a listing of this page
 * converted in memory and handed over; otherwise a space is opened, the
 * format's `build` writes one store per object the source holds, the
 * manifest is written last, and the person picks among several objects.
 *
 * @module data/anndata/transcode/session
 */

import { THIS_TAB, findKeptStore, handedStore, isSilentStorage, sayOpened, takeHandedStore, transcodeSpaceInTime } from './space.js';
import { makeRoom } from '../../kept/room.js';
import { entriesFromJson, entriesToJson, keptStore } from './kept-store.js';
import { RObjectRefusal } from './refusals.js';
import { MATRIX_KIND } from './r-bare-matrix.js';
import { askStorage } from '../../../utils/storage-wait.js';

/** What several objects of one source are together: matrices alone, or objects that hold cells (a source offers no matrix beside them). */
const objectsOf = objects => (objects.every(object => object.kind === MATRIX_KIND) ? 'matrices' : 'single-cell objects');

/**
 * Pick one of several kept objects: the only one, the one `expect.object`
 * names, or the person's choice.
 */
async function pickObject(objects, fileName, { expect = null, choose = null } = {}) {
  if (objects.length === 1) return objects[0];
  const named = expect?.object === undefined ? null : objects.find(object => object.name === expect.object);
  if (named) return named;
  const labels = objects.map(object => object.label);
  if (typeof choose !== 'function') {
    throw new RObjectRefusal(
      `${fileName} holds ${objects.length} ${objectsOf(objects)}: ${labels.join(' · ')}. ` +
      'Open it in Cellucid and choose one, or save the one to open on its own (in R, saveRDS(object, file)).',
      { reason: 'several-objects' }
    );
  }
  const index = await choose({ question: `${fileName} holds ${objects.length} ${objectsOf(objects)}. Open which one?`, options: labels });
  const chosen = objects[index];
  if (chosen === undefined) throw new RObjectRefusal('No object was chosen.', { reason: 'not-chosen' });
  return chosen;
}

/**
 * @typedef {Object} BuiltObject
 * @property {string} name - Its name in the source (`''` for the only one)
 * @property {string} label - How the person is offered it
 * @property {string} kind
 * @property {string|null} version
 * @property {string[]} notes - What was not read, and why
 * @property {string} [readAs] - How it was read, where the source does not
 *   say it (which way round a matrix saved alone is)
 * @property {{entries: Map<string, Object>, used: Set<string>}} written
 * @property {Object} [stream] - What the store's later part is read from
 *   (a MatrixMarket matrix read after its map: `matrix-market.js`), kept
 *   with it in its manifest
 * @property {MatrixFile[]} [matrices] - Which file each matrix is of, where
 *   the source holds several
 */

/**
 * @param {Object} options
 * @param {Object|null} options.identity - The source's identity (reuse key)
 * @param {(() => Promise<Object|null>)|null} [options.decide] - Asked when nothing is kept under `identity`: what the store
 *   is filed under, the person's answer to a question about how it is read in it where there is one (`identity` itself
 *   without). Such a source is asked about at every opening, and an answer finds the store made with it
 * @param {string} options.fileName - How messages name the source
 * @param {{name: string|null, host: string|null}} options.about - What the
 *   source is, for the Session panel's list of what is kept (`space.js`
 *   `keptAbout`: its name and host, never a link)
 * @param {number|null} [options.bytes] - The bytes a pass reads (the file's
 *   size; a folder's: the files it reads), told to `onWholeRead`
 * @param {() => Promise<boolean>} [options.readsWhole] - Whether a pass reads
 *   the source whole (an uncompressed R file is read by its structure, its
 *   arrays in place); asked only when a pass is made
 * @param {{paths: string[], bytes: number}|null} [options.arrays] - The arrays the store is made of, by
 *   path, and their bytes in it, when it is some arrays of a file whose every other part is read in place
 *   (`large-chunks.js`)
 * @param {Object|null} options.link - The link the source is read over
 * @param {Map<string, {read: Function}>} [options.sourceBlobs] - Blobs that
 *   are the source's own files (`file`: an uncompressed R file read in place)
 * @param {Object} options.context - The transcoder context (`choose`,
 *   `onStore`, `expect`; `format`: the input format id;
 *   `onWholeRead({format, bytes, kept, persistent, reused, arrays})`: told before
 *   the pass reads anything, or when a kept store is opened instead, so the
 *   person hears it up front (`data/whole-read-notice.js`);
 *   `memory`: keep the store in memory; `tab`: the page's tab
 *   (`space.js` `THIS_TAB`, handed to the reader worker), which alone opens
 *   again a store kept for one tab only; `handed`: the stores a listing of
 *   this page converted in memory (`space.js` `handedStore`), one of which
 *   is this source's own read where nothing is kept in the storage;
 *   `onHanded(store)`: a listing's, told the store a pass converted in
 *   memory, to hand to the opening that follows;
 *   `environment`: whose `navigator.storage` and `navigator.locks`, the
 *   worker's own by default)
 * @param {(space: Object) => Promise<BuiltObject[]>} options.build
 * @returns {Promise<{store: Object, name: string, link: Object|null, conversion: Readonly<Conversion>, object: Object,
 *   entries: Map<string, Object>, blobs: Map<string, Object>}>} `object`: the object opened (its `stream` when it
 *   has one); `entries` and `blobs`: its store's own, for a store made of it and another (`matrix-market.js`)
 */
export function transcodeOnce(options) {
  const { context } = options;
  // What the person answered holds for the pass made again.
  let decided = null;
  const decide = options.decide ? () => (decided ??= options.decide()) : null;
  return passKept(memory => transcodeOnceIn({ ...options, decide, context: { ...context, memory } }), context);
}

/**
 * What `pass` makes of its source in this browser's storage, made again
 * from the source's start where the storage ended it part way:
 *
 * - refused for the site's quota: once more, after the kept stores nobody
 *   holds made room;
 * - without an answer (`isSilentStorage`): in memory, as where the storage
 *   gives none when the pass begins.
 *
 * @template T
 * @param {(memory: boolean) => Promise<T>} pass
 * @param {{environment?: Object, memory?: boolean}} where - `memory`: nothing is kept in the storage to begin with
 * @returns {Promise<T>}
 */
export async function passKept(pass, { environment = globalThis, memory = false }) {
  let inMemory = memory;
  let roomMade = false;
  for (;;) {
    try {
      return await pass(inMemory);
    } catch (error) {
      if (inMemory) throw error;
      if (isSilentStorage(error)) {
        inMemory = true;
        continue;
      }
      if (roomMade || error?.details?.reason !== 'storage-full') throw error;
      const deficit = Number.isFinite(error.details.written) ? error.details.written : Infinity;
      if (await makeRoom(environment, Math.max(1, deficit)) === 0) throw error;
      roomMade = true;
    }
  }
}

async function transcodeOnceIn({ identity: known, decide = null, fileName, about, bytes = null, readsWhole = async () => true, arrays = null, link, sourceBlobs = new Map(), context, build }) {
  const {
    choose = null, onStore = null, onWholeRead = null, expect = null, memory = false, environment = globalThis, tab = THIS_TAB,
    handed = [], onHanded = null,
  } = context;
  const format = context.format ?? expect?.format ?? null;
  const said = arrays === null ? {} : { arrays };
  const keptOf = async filed => (memory ? null : (await findKeptStore(filed, environment, { tab })) ?? (await takeHandedStore(handed, filed)));
  let identity = known;
  let kept = await keptOf(identity);
  if (kept === null && decide !== null) {
    identity = await decide();
    if (identity !== known) kept = await keptOf(identity);
  }
  if (kept !== null) {
    // Handed by this page's listing (in memory: nothing is kept in the
    // storage here): the listing's read is this opening's own, not an earlier one.
    const handedOver = kept.directory === null;
    if (!handedOver) onStore?.({ directory: kept.directory, state: 'complete' });
    if (!handedOver && kept.manifest.about?.listing === true && about?.listing !== true) await askStorage(environment, () => sayOpened(kept.directory, about, environment), undefined);
    const persistent = !handedOver && kept.manifest.persist === true;
    if (kept.manifest.whole !== false || arrays !== null) {
      onWholeRead?.({ format, bytes, kept: handedOver ? 'memory' : 'opfs', persistent, reused: !handedOver, ...said });
    }
    for (const [name, blob] of sourceBlobs) kept.blobs.set(name, blob);
    const chosen = await pickObject(kept.manifest.objects, fileName, { expect, choose });
    const entries = entriesFromJson(chosen.entries);
    return {
      store: keptStore(entries, kept.blobs, fileName),
      name: fileName,
      link,
      conversion: conversionOf(handedOver ? 'memory' : 'opfs', !handedOver, persistent, kept.manifest.whole !== false, chosen, arrays),
      object: { name: chosen.name, kind: chosen.kind, version: chosen.version, stream: chosen.stream ?? null },
      entries,
      blobs: kept.blobs,
    };
  }
  const space = await transcodeSpaceInTime(identity, {
    memory,
    environment,
    tab,
    onDirectory: directory => onStore?.({ directory, state: 'writing' }),
  });
  let whole;
  try {
    whole = await readsWhole();
  } catch (error) {
    await space.discard();
    throw error;
  }
  if (whole || arrays !== null) onWholeRead?.({ format, bytes, kept: space.kind, persistent: space.persistent, reused: false, ...said });
  let objects;
  let blobs;
  try {
    objects = await build(space);
    const used = new Set();
    for (const object of objects) for (const blob of object.written.used) if (!sourceBlobs.has(blob)) used.add(blob);
    const manifest = {
      whole,
      about,
      objects: objects.map(object => ({
        name: object.name,
        label: object.label,
        kind: object.kind,
        version: object.version,
        notes: object.notes,
        ...(object.readAs === undefined ? {} : { readAs: object.readAs }),
        entries: entriesToJson(object.written.entries),
        ...(object.stream === undefined ? {} : { stream: object.stream }),
        ...(object.matrices === undefined ? {} : { matrices: object.matrices }),
      })),
    };
    blobs = await space.finish(manifest, used);
    // Nowhere to keep it here: a listing hands it to the opening that follows.
    if (space.kind === 'memory' && onHanded !== null && (identity ?? null) !== null) onHanded(await handedStore(space, identity, manifest));
  } catch (error) {
    await space.discard();
    throw error;
  }
  for (const [name, blob] of sourceBlobs) blobs.set(name, blob);
  // Complete: kept (for later visits, or the tab's life), whichever object
  // is opened (or none, yet).
  if (space.directory !== null) onStore?.({ directory: space.directory, state: 'complete' });
  const chosen = await pickObject(objects, fileName, { expect, choose });
  return {
    store: keptStore(chosen.written.entries, blobs, fileName),
    name: fileName,
    link,
    conversion: conversionOf(space.kind, false, space.persistent, whole, chosen, arrays),
    object: { name: chosen.name, kind: chosen.kind, version: chosen.version, stream: chosen.stream ?? null },
    entries: chosen.written.entries,
    blobs,
  };
}

/**
 * @typedef {Object} Conversion - What reading a single-stream format once
 *   made of it, as the Dataset box says it
 * @property {'opfs'|'memory'} kept - Where the store is kept: this
 *   browser's storage (the origin-private file system), or memory where
 *   there is none (a Firefox private window), for the tab's life
 * @property {boolean} persistent - Kept in this browser's storage for later
 *   visits (the source's identity names its version), not only this tab
 * @property {boolean} whole - The source was read whole (false: an
 *   uncompressed R file, whose structure was read and whose arrays are read
 *   in place, or a file `arrays` are of)
 * @property {boolean} reused - Opened from what an earlier opening of the
 *   same source kept (in this tab, another one, or an earlier visit),
 *   without reading it again
 * @property {readonly string[]} notes - What was not read, and why
 * @property {string} [readAs] - How it was read, where the source does not
 *   say it
 * @property {Readonly<{paths: readonly string[], bytes: number}>} [arrays] - The arrays that were read once, by
 *   path, and the bytes kept of them, of a file whose every other part is read in place (`large-chunks.js`);
 *   absent otherwise
 * @property {readonly MatrixFile[]} [matrices] - Which file each matrix is of, where the source holds several
 *   (`matrix-market.js`); absent otherwise
 *
 * @typedef {{matrix: string, file: string}} MatrixFile - `matrix` as the data mapping names it (`X`, `layer:raw`)
 */

/** @returns {Readonly<Conversion>} */
function conversionOf(kept, reused, persistent, whole, { notes = [], readAs, matrices }, arrays) {
  return Object.freeze({
    kept, persistent, whole, reused, notes: Object.freeze([...notes]), ...(readAs === undefined ? {} : { readAs }),
    ...(arrays === null ? {} : { arrays: Object.freeze({ paths: Object.freeze([...arrays.paths]), bytes: arrays.bytes }) }),
    ...(matrices === undefined ? {} : { matrices: Object.freeze(matrices.map(({ matrix, file }) => Object.freeze({ matrix, file }))) }),
  });
}

