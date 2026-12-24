/**
 * @fileoverview Session format 5: a dataset's histories in one file.
 *
 * A `.cellucid-session` file holds what a Save or a Share chose of the
 * dataset's histories (`scope`), each a tree of steps with its
 * branches, groups, turns, notes and, when chosen, its journal and
 * conversations (`app/history/model.js`'s records), and every value of the
 * pool the steps refer to (`app/history/value-pool.js`). The
 * framing is `bundle/format.js` (signature `CELLUCID_SESSION/5\n`, u32
 * frames); this module is what the manifest and the chunks say. The layout is
 * written out in `app/session/README.md`; Python and R read the same.
 *
 * **Manifest** (JSON, keys in this order): `createdAt`, `app`, `actions`,
 * `scope`, `datasetFingerprint`, `source`, `requires`, `chrome` (the page
 * chrome it carries outside its history: `assertPageChrome`), `cells`?,
 * `genes`?, `fieldValues`? (a digest of each obs column its state rests on,
 * to say at a load which carry other values: `session-context.js`
 * `fieldValuesOf`), `citation`? (how the dataset is to be cited, one line, as
 * a methods paragraph written away from it quotes it), `computed`?,
 * `library`?, `activeHistory`, `histories`, `stale`?,
 * `chunks`. `computed` is there when the file names a computed result,
 * `scope.intermediates` when they are included, `library` when it carries a
 * person's own library file, and `scope.library` when those are
 * left out; a file without them reads as naming none and computing
 * them again. A manifest history is the model's `History` whose `steps` is the
 * list of its steps chunks, `journal` its journal chunk (or null) and `chats`
 * its conversation chunks. `stale` is there when a step is stale: the model's
 * `StaleStep` list, every step stale at its history's head as the history
 * that wrote the file read it (`provenance.js` `staleSteps`), for readers that
 * cannot compare values by part; a file without it names none (`staleOf`:
 * every file of a history no comparison makes stale, a starting view). The web app derives staleness again from
 * the steps.
 *
 * **Computed results** (`computed`, the model's `ComputedCarried`). A `computed`
 * state value is plain JSON and travels as any value; the values of the
 * results it names travel beside the history, never inside a value: each
 * result the file's values mount is listed by its id and the code behind its
 * values (`data/kept/result-code.js`: one made again by another version of a
 * method is listed once a code) with the scope it was
 * computed on and its elements (`{slot, key, modality, role, literals,
 * arrays}`). When the file carries its values, those are every element of
 * it as `data/kept/computed-store.js` `read` answers one: `literals`, and
 * each array named by the digest of an ordinary `array` chunk, on the
 * scope's rows. A result whose elements have `arrays: null` travels as its
 * recipe (which its state value holds) and is computed again when its
 * values are first needed. `scopes`
 * names the cells of every scope a recipe of the file was computed on, a
 * `Uint32Array` of ascending original positions (a `cell-set` chunk), by the
 * scope's digest (`data/cell-identity.js` `cellSetDigest`).
 *
 * **A person's own library files** (`library`, the model's `OwnLibraryFile`
 * list): the files its steps name, each once by the
 * SHA-256 of its content, with its kind, its name and the `array` chunk of
 * its bytes (lazy: what it made is shown without it). A file of the library
 * is in the steps by entry and version, and is downloaded where it is needed.
 *
 * **Chunks**, each stored with gzip where gzip saves at least a sixteenth of
 * its bytes (per chunk: skeletons shrink 5-8×, float arrays and
 * cell sets barely), else as they are; every eager chunk before any lazy one:
 *
 * - `steps` (eager; `history`): a run of one history's steps, JSON, in id
 *   order; `params` and `outcome` are skeletons (below).
 * - `parts` (eager or lazy): `{<name>: <skeleton>}`, sub-values stored once
 *   (`value-parts.js`).
 * - `array` (`digest`, `encoding`): one typed array, once by its digest:
 *   `raw`, or `cell-set` (a strictly increasing Uint32Array as a uvarint
 *   bound then the cell-set codec's bytes, `codecs/cell-set.js`).
 * - `values` (eager or lazy): `{<hash>: <skeleton>}`.
 * - `journal` (lazy; `history`): one history's journal entries, JSON.
 * - `chat` (lazy; `history`, `conversation`): one conversation, JSON.
 * - `figure` (lazy; `history`, `conversation`, `figure`, `mimeType`): the
 *   picture of one figure of a conversation the file holds (its id among the
 *   transcript's `figures`, `agent/chat/figures.js`), as the image's encoded
 *   bytes (`FIGURE_IMAGE_TYPES`). A conversation's figures are kept as their
 *   recipes; a file that carries its chats carries the pictures beside them,
 *   so a person who opens it sees what the author saw.
 *
 * JSON chunks (`steps`, `parts`, `values`) are cut where their text passes
 * {@link CHUNK_TEXT_CHARS}, so no single string nears the page's longest
 * (a 100k-step history held in one fails there) and a reader inflates one
 * piece at a time.
 *
 * **Eager and lazy.** The steps, the values the active head shows and the
 * parts and arrays those name are eager: once they are read the head is
 * shown. Everything else is lazy, read while the head is shown and before the
 * history accepts a step: every other value, the arrays and parts only steps'
 * parameters name (a step whose parameters need one comes with them still a
 * skeleton, and `readRest` gives them joined), the journal and the
 * conversations and their figures' pictures.
 *
 * **Untrusted input.** Every chunk is inflated to exactly its declared size;
 * every array is checked against its digest and every value against its hash
 * once joined; parts that name themselves or expand past what a page can
 * hold are refused before they are expanded; a figure's picture is of a
 * conversation the file holds, of one of that conversation's figures, and
 * starts as its image type does; the histories are checked whole
 * by the model's validators (`validateSession`); a value, an array or a part
 * nothing refers to, one a step needs that the file lacks, and trailing
 * bytes are refused. Nothing is applied before all of it passes.
 *
 * @module session/history-file
 */

import { everyStep, storedJournalEntry, storedStep } from '../history/step-records.js';
import { stepHashes } from '../history/tree.js';
import { isStableId } from '../utils/stable-id.js';
import { PUSHED_METHOD } from '../compute/methods/index.js';
import { readBundle } from './bundle/reader.js';
import { writeBundle } from './bundle/writer.js';
import { MAX_FRAME_BYTES, U32_BYTES } from './bundle/format.js';
import { gzipCompress, gzipDecompress } from './codecs/gzip.js';
import { decodeCellSet, encodeCellSet } from './codecs/cell-set.js';
import { decodeUvarint, uvarintLength, writeUvarint } from './codecs/varint.js';
import { assertFieldValues, assertDatasetFingerprint, assertSessionRequires } from './session-context.js';
import { assertDatasetSourceRecord } from './dataset-source-record.js';
import { decodeCellSubsetRecord, decodeGeneSampleRecord, recordedCells } from './cell-subset-record.js';
import {
  parseArrayDigest, partJoiner, skeletonArrays, skeletonParts, splitValue, verifyArray,
} from '../history/value-parts.js';
import { NUMBER_KEY, hashValue, specialNumberName, typedArrayDigest } from '../history/value-pool.js';
import {
  HISTORY_ID_PATTERNS, HistoryModelError, emptyPatch, knownDomainsOnly, recordFields, validateCarried, validateLibraryFiles, validateRecord,
  validateSession,
} from '../history/model.js';
import { ACTION_READ_INPUTS } from '../actions/catalog.js';
import { cellSetDigest } from '../../data/cell-identity.js';
import { valuesName } from '../../data/kept/computed-format.js';
import { HOST_LITTLE_ENDIAN } from '../../formats/io/byte-order.js';
import { isPlainRecord, requireExactKeys, requirePlainRecord } from '../../utils/exact-record.js';
import { formatCountOf } from '../../utils/format-units.js';
import { throwIfAborted } from '../../utils/abort.js';
import { ContractError, isDamagedFile, markDamaged } from '../../utils/errors.js';

if (!HOST_LITTLE_ENDIAN) {
  throw Object.assign(new Error('Session files require a little-endian platform.'), { code: 'session-little-endian' });
}

/**
 * The text, in characters, a JSON chunk is cut after. Far below V8's longest
 * string (2^29 - 24) and large enough that gzip's gain per chunk is the
 * same as over one piece; one skeleton longer than it is a chunk of its own.
 */
export const CHUNK_TEXT_CHARS = 16 * 1024 * 1024;

/** A chunk is kept gzip'd only when that saves at least a sixteenth of its bytes. */
const GZIP_KEEP_NUMERATOR = 15;
const GZIP_KEEP_DENOMINATOR = 16;

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const HEADER_KEYS = Object.freeze(['createdAt', 'app', 'actions', 'scope', 'datasetFingerprint', 'source', 'requires', 'chrome']);
/** The choices of a share a file leaves unsaid: `intermediates` is said when they are included, `library` when it is left out. */
const UNSAID_CHOICES = Object.freeze({ intermediates: 'recompute', library: 'include' });
/** The manifest keys that are not the dataset part (`sessionHeaderOf`). */
const NOT_DATASET = Object.freeze(['app', 'actions', 'scope', 'chrome']);
const HISTORY_RECORD_KEYS = Object.freeze(recordFields('History'));
const CHUNK_BASE_KEYS = Object.freeze(['id', 'kind', 'priority', 'codec', 'storedBytes', 'uncompressedBytes']);
const CHUNK_KEYS_BY_KIND = Object.freeze({
  steps: Object.freeze([...CHUNK_BASE_KEYS, 'history']),
  parts: CHUNK_BASE_KEYS,
  array: Object.freeze([...CHUNK_BASE_KEYS, 'digest', 'encoding']),
  values: CHUNK_BASE_KEYS,
  journal: Object.freeze([...CHUNK_BASE_KEYS, 'history']),
  chat: Object.freeze([...CHUNK_BASE_KEYS, 'history', 'conversation']),
  figure: Object.freeze([...CHUNK_BASE_KEYS, 'history', 'conversation', 'figure', 'mimeType']),
});

/**
 * The image types a figure's picture is carried as, each with the bytes its
 * encoding starts with: JPEG (`agent/chat/figure-image.js` `encodeFigure`
 * writes it in every engine). A picture of another type, or bytes that do
 * not start as its type's, is a damaged file.
 */
const FIGURE_IMAGE_TYPES = Object.freeze({ 'image/jpeg': Object.freeze([0xff, 0xd8, 0xff]) });

/** A figure's id in its conversation (`agent/chat/figures.js`: f1, f2, …). */
const FIGURE_ID_PATTERN = /^f[1-9][0-9]*$/;
/** No computed result: what a session of a dataset nothing was computed on names. */
export const NO_COMPUTED = Object.freeze({ results: Object.freeze([]), scopes: Object.freeze({}), genes: Object.freeze({}) });

/**
 * The computed results a manifest names: its `computed`, or none when the
 * file leaves the key out (a file of a history nothing was computed in).
 *
 * @param {{computed?: {results: object[], scopes: Record<string, string>}}} manifest
 */
export const computedOf = manifest => manifest.computed ?? NO_COMPUTED;

/** No library file of a person's own: what a file whose steps name none carries. */
const NO_LIBRARY = Object.freeze([]);

/**
 * The person's own library files a file carries: its manifest's `library`, or none
 * when the file leaves the key out (`computedOf`'s rule).
 *
 * @param {{library?: object[]}} manifest
 * @returns {ReadonlyArray<{sha256: string, kind: string, file: string, array: string}>}
 */
const libraryOf = manifest => manifest.library ?? NO_LIBRARY;

/** No stale step: what a file of a history no comparison makes stale names. */
const NO_STALE = Object.freeze([]);

/**
 * The steps stale at each history's head a manifest names: its `stale`, or
 * none when the file leaves the key out (`computedOf`'s rule).
 *
 * @param {{stale?: object[]}} manifest
 */
export const staleOf = manifest => manifest.stale ?? NO_STALE;
/**
 * The kinds in the order a file holds them within a priority. The golden
 * session holds a chunk of each, and the packages' readers compare their own
 * order with the golden's.
 */
export const KIND_ORDER = Object.freeze(['steps', 'parts', 'array', 'values', 'journal', 'chat', 'figure']);
const ARRAY_ENCODINGS = Object.freeze(['raw', 'cell-set']);

/**
 * A file that breaks the format by the rule `code` (a `session-…` code, or the
 * history model's `history-…` code for a record it refuses): its message says
 * what, for the console and the notification's Details; the person reads that
 * the file is damaged (`session-serializer.js` `describeLoadFailure`), never
 * the ids it names. The packages' readers refuse the same file by the same
 * code (`cellucid.session`, `R/session-file.R`).
 */
function invalid(code, what, cause = undefined) {
  return markDamaged(new ContractError(code, `This session file is damaged: ${what}`, cause === undefined ? undefined : { cause }));
}

function requireText(value, label) {
  if (typeof value !== 'string' || value.length === 0) throw invalid('session-text-empty', `${label} must be a non-empty text.`);
  return value;
}

/** The manifest keys a header (or a manifest) has, in order. */
function headerKeys(record) {
  return [
    ...HEADER_KEYS,
    ...(Object.hasOwn(record ?? {}, 'cells') ? ['cells'] : []),
    ...(Object.hasOwn(record ?? {}, 'genes') ? ['genes'] : []),
    ...(Object.hasOwn(record ?? {}, 'fieldValues') ? ['fieldValues'] : []),
    ...(Object.hasOwn(record ?? {}, 'citation') ? ['citation'] : []),
  ];
}

/**
 * Check the dataset part of a manifest or a saved state's header: when it
 * was written, the dataset it was saved on, where that opens from, the
 * fields its state uses, the cells and genes it was saved on, the digest
 * of each column its state rests on, and the dataset's citation.
 *
 * @param {unknown} header
 * @returns {object} the same record
 */
function assertSessionHeader(header) {
  requirePlainRecord(header, 'Session manifest');
  if (typeof header.createdAt !== 'string' || Number.isNaN(Date.parse(header.createdAt))
    || new Date(header.createdAt).toISOString() !== header.createdAt) {
    throw invalid('session-created-at', 'its manifest createdAt must be a canonical ISO time.');
  }
  assertDatasetFingerprint(header.datasetFingerprint, 'Session manifest datasetFingerprint');
  assertDatasetSourceRecord(header.source, 'Session manifest source');
  assertSessionRequires(header.requires, 'Session manifest requires');
  if (Object.hasOwn(header, 'chrome')) assertPageChrome(header.chrome);
  if (Object.hasOwn(header, 'cells')) {
    const cells = decodeCellSubsetRecord(header.cells, 'Session manifest cells');
    if (cells.spec.k !== header.datasetFingerprint.cellCount) {
      throw invalid('session-cells-count', 'its manifest cells must keep exactly the fingerprint cell count.');
    }
  }
  if (Object.hasOwn(header, 'genes')) {
    decodeGeneSampleRecord(header.genes, header.datasetFingerprint.cellCount, 'Session manifest genes');
  }
  if (Object.hasOwn(header, 'fieldValues')) assertFieldValues(header.fieldValues, 'Session manifest fieldValues');
  if (Object.hasOwn(header, 'citation')) requireText(header.citation, 'its manifest citation');
  return header;
}

/**
 * Check the page chrome a session carries outside its history (`chrome`):
 * `{pressed: {<group id>: <button id>}}`, the button pressed in each
 * pressed-button group of the sidebar (`data-state-serializer-pressed-group`,
 * today the selection tool `highlight-mode`), which decides what
 * the next drag does and which the history does not record. Kept in every
 * form a file takes (it is not private). The page puts back the groups and
 * buttons it has and says which it does not (`state-serializer/ui-controls.js`
 * `planPageChrome`).
 *
 * @param {unknown} chrome
 * @returns {object} the same record
 */
export function assertPageChrome(chrome) {
  if (!isPlainRecord(chrome) || Object.keys(chrome).length !== 1 || !Object.hasOwn(chrome, 'pressed')) {
    throw invalid('session-chrome-keys', 'its page chrome must be exactly {pressed}.');
  }
  if (!isPlainRecord(chrome.pressed)) throw invalid('session-chrome-pressed', 'its page chrome must map pressed-button groups to their pressed button.');
  for (const [group, button] of Object.entries(chrome.pressed)) {
    // The page's own rule for the ids it puts back (`ui-controls.js` `planPageChrome`).
    if (!isStableId(group) || !isStableId(button)) {
      throw invalid('session-chrome-button-id', `its page chrome must name the pressed button of the group "${group}" by its id.`);
    }
  }
  return chrome;
}

/** No page chrome: what a session written without a page carries. */
export const NO_PAGE_CHROME = Object.freeze({ pressed: Object.freeze({}) });

/** The dataset part of a manifest (or of a header record), and nothing else. */
export function sessionHeaderOf(record) {
  return Object.fromEntries(headerKeys(record).filter(key => !NOT_DATASET.includes(key)).map(key => [key, record[key]]));
}

/** A session as the model checks it (`validateSession`): the manifest's header with the histories. */
function sessionRecord(manifest, histories) {
  return {
    createdAt: manifest.createdAt, app: manifest.app, actions: manifest.actions, scope: manifest.scope,
    datasetFingerprint: manifest.datasetFingerprint, source: manifest.source, requires: manifest.requires,
    cells: manifest.cells ?? null, genes: manifest.genes ?? null, fieldValues: manifest.fieldValues ?? [], citation: manifest.citation ?? null,
    computed: computedOf(manifest),
    library: libraryOf(manifest), activeHistory: manifest.activeHistory, histories, stale: staleOf(manifest),
  };
}

/** Run a model check, saying a refusal as a damaged file. */
function modelCheck(check) {
  try {
    return check();
  } catch (error) {
    if (error instanceof HistoryModelError) throw invalid(error.code, `${error.message}.`, error);
    throw error;
  }
}

/**
 * Check the session as read, history by history (`validateSession`'s
 * `unreadable`): each history as this version holds it
 * (`knownDomainsOnly`: a state domain it does not have is left for the
 * history to leave out), one this version cannot read left for the history
 * to leave out (`history.js` `readSaved` names both). Returns the ids of the
 * histories it could not read. The header, and how the histories agree with
 * each other and the scope, are checked whole (a refusal says the file is
 * damaged).
 */
function checkSession(manifest, histories) {
  const unreadable = [];
  // A stale step naming an input of a domain this version does not have is another version's reading: the
  // history derives staleness again from the steps, so it is left unchecked, as the domain is left out.
  const stale = staleOf(manifest).filter(entry => !Array.isArray(entry?.inputs)
    || entry.inputs.every(input => typeof input?.input !== 'string' || ACTION_READ_INPUTS.includes(input.input)));
  modelCheck(() => validateSession(sessionRecord({ ...manifest, stale }, histories.map(history => knownDomainsOnly(history).history)), { unreadable }));
  return new Set(unreadable.map(each => each.id));
}

/** The value hash of every domain at `stepId` (the after-values on the path from the root). */
export function valuesAtStep(steps, stepId) {
  const byId = steps instanceof Map ? steps : new Map(steps.map(step => [step.id, step]));
  const path = [];
  for (let step = byId.get(stepId); step !== undefined; step = step.parent === null ? undefined : byId.get(step.parent)) {
    path.push(step);
  }
  const values = {};
  for (const step of path.reverse()) Object.assign(values, step.after);
  return values;
}

/** The state domain whose values name computed results. */
export const COMPUTED = 'computed';

/** The hash of every `computed` value the steps of `histories` name, those in Recently deleted included. */
export function computedHashes(histories) {
  const hashes = new Set();
  for (const step of histories.flatMap(everyStep)) {
    for (const side of [step.before, step.after, step.reads]) if (typeof side?.[COMPUTED] === 'string') hashes.add(side[COMPUTED]);
  }
  return hashes;
}

/**
 * The digest of every scope a `computed` value's recipes name: those of the
 * results it mounts, and of what they were computed from (`inputs`).
 *
 * @param {{results?: object[], inputs?: Record<string, object>}|null|undefined} value
 * @returns {string[]}
 */
export function scopesOfComputed(value) {
  const recipes = [...(value?.results ?? []), ...Object.values(value?.inputs ?? {})].map(({ recipe }) => recipe);
  return [...new Set(recipes.map(recipe => recipe?.scope?.cells ?? null).filter(cells => cells !== null))];
}

/**
 * The computed results the values of a history to write name
 * (`app/compute/computed-value.js`: every result a `computed` value of a
 * step mounts), by id and the code behind the values: the scope each was computed on, whether the file is
 * to carry its values (`carry`: a result with a `final` element as `results`
 * says, one of intermediates alone as `intermediates` says; an array a
 * notebook pushed always, since nothing computes it again), and whether the
 * step the file shows mounts it (`shown`), with the elements those values
 * mount of it. `scopes`: the digest of every
 * scope a recipe of those values names (the recipes of what a mounted result
 * was computed from, `inputs`, included).
 *
 * @param {{activeHistory: string, histories: object[]}} history
 * @param {(hash: string) => unknown} valueOf
 * @param {{content: string, results: string, intermediates: string}} scope
 * @returns {{results: Array<{id: string, code: string, scope: string|null, carry: boolean, shown: boolean,
 *   elements: Array<{slot: string, key: string, modality: string|null, role: string}>}>, scopes: string[]}}
 */
export function namedComputed(history, valueOf, scope) {
  if (scope.content === 'steps') return { results: [], scopes: [] };
  const active = history.histories.find(tree => tree.id === history.activeHistory);
  const shownValue = valueOf(valuesAtStep(active.steps, active.headId)[COMPUTED]);
  const shown = new Set((shownValue?.results ?? []).map(result => valuesName(result.id, result.code)));
  const results = new Map();
  const scopes = new Set();
  for (const hash of computedHashes(history.histories)) {
    const value = valueOf(hash);
    for (const cells of scopesOfComputed(value)) scopes.add(cells);
    for (const result of value?.results ?? []) {
      const cells = result.recipe?.scope?.cells ?? null;
      const name = valuesName(result.id, result.code);
      const entry = results.get(name) ?? { id: result.id, code: result.code, scope: cells, given: result.method === PUSHED_METHOD.id, elements: new Map() };
      // A result a later one took a key from is mounted with what it still presents: every element some value shows.
      for (const { slot, key, modality = null, role } of result.elements) {
        const at = `${modality ?? ''}\u0000${slot}\u0000${key}`;
        if (!entry.elements.has(at)) entry.elements.set(at, { slot, key, modality, role });
      }
      results.set(name, entry);
    }
  }
  return {
    results: [...results].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, { id, code, scope: cells, given, elements }]) => {
      const listed = [...elements.values()];
      const final = listed.some(element => element.role === 'final');
      return { id, code, scope: cells, carry: given || (final ? scope.results : scope.intermediates) === 'include', shown: shown.has(name), elements: listed };
    }),
    scopes: [...scopes].sort(),
  };
}

/** One key for a conversation of a history (and one of its figures). */
function figureKey(history, conversation, figure = '') {
  return `${history}\u0000${conversation}\u0000${figure}`;
}

/**
 * Check a figure's picture against the conversation it belongs to: one of
 * the transcript's figures (`figures: [{id, recipe}]`), its bytes starting
 * as its image type's do (`FIGURE_IMAGE_TYPES`).
 *
 * @param {unknown} transcript - the conversation as the file holds it
 * @param {{figure: string, mimeType: string, bytes: Uint8Array}} picture
 * @param {string} label
 */
function assertFigurePicture(transcript, { figure, mimeType, bytes }, label) {
  const figures = isPlainRecord(transcript) && Array.isArray(transcript.figures) ? transcript.figures : [];
  if (!figures.some(entry => isPlainRecord(entry) && entry.id === figure)) throw invalid('session-figure-not-kept', `${label} is of figure ${figure}, which its conversation does not keep.`);
  const signature = FIGURE_IMAGE_TYPES[mimeType];
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < signature.length || signature.some((byte, at) => bytes[at] !== byte)) {
    throw invalid('session-figure-image', `${label} is not an image of type ${mimeType}.`);
  }
}

function assertHistoryRecord(record, index) {
  const label = `Session manifest history ${index}`;
  requireExactKeys(record, HISTORY_RECORD_KEYS, label);
  if (!Array.isArray(record.steps) || record.steps.length === 0) throw invalid('session-history-steps', `history ${index} steps must list its steps chunks.`);
  record.steps.forEach((id, i) => requireText(id, `history ${index} steps[${i}]`));
  if (record.journal !== null) requireText(record.journal, `history ${index} journal`);
  if (!Array.isArray(record.chats)) throw invalid('session-history-chats', `history ${index} chats must be a list of chunk ids.`);
  record.chats.forEach((id, i) => requireText(id, `history ${index} chats[${i}]`));
}

function assertChunkRecord(entry, index) {
  const label = `chunk ${index}`;
  const keys = CHUNK_KEYS_BY_KIND[entry?.kind];
  if (keys === undefined) throw invalid('session-chunk-kind', `${label} kind must be one of ${KIND_ORDER.join(', ')}.`);
  requireExactKeys(entry, keys, `Session manifest ${label}`);
  requireText(entry.id, `${label} id`);
  if (entry.priority !== 'eager' && entry.priority !== 'lazy') throw invalid('session-chunk-priority', `${label} priority must be eager or lazy.`);
  if (entry.codec !== 'gzip' && entry.codec !== 'none') throw invalid('session-chunk-codec', `${label} codec must be gzip or none.`);
  if (!Number.isSafeInteger(entry.storedBytes) || entry.storedBytes < 0 || entry.storedBytes > MAX_FRAME_BYTES) {
    throw invalid('session-chunk-stored-bytes', `${label} storedBytes must be a frame length.`);
  }
  if (!Number.isSafeInteger(entry.uncompressedBytes) || entry.uncompressedBytes < 0) {
    throw invalid('session-chunk-uncompressed-bytes', `${label} uncompressedBytes must be a byte count.`);
  }
  if (entry.codec === 'none' && entry.storedBytes !== entry.uncompressedBytes) throw invalid('session-chunk-raw-size', `${label} is stored as it is, at another size.`);
  if (entry.kind === 'steps' && entry.priority !== 'eager') throw invalid('session-chunk-steps-eager', `${label}: steps are read first.`);
  if (['journal', 'chat', 'figure'].includes(entry.kind) && entry.priority !== 'lazy') throw invalid('session-chunk-lazy', `${label}: a ${entry.kind} is read last.`);
  if (['steps', 'journal', 'chat', 'figure'].includes(entry.kind) && !HISTORY_ID_PATTERNS.history.test(entry.history)) {
    throw invalid('session-chunk-history-id', `${label} history must be a history id.`);
  }
  if (entry.kind === 'chat' || entry.kind === 'figure') requireText(entry.conversation, `${label} conversation`);
  if (entry.kind === 'figure') {
    if (typeof entry.figure !== 'string' || !FIGURE_ID_PATTERN.test(entry.figure)) throw invalid('session-figure-id', `${label} figure must be a figure id (f1, f2, …).`);
    if (!Object.hasOwn(FIGURE_IMAGE_TYPES, entry.mimeType)) throw invalid('session-figure-type', `${label} mimeType must be one of ${Object.keys(FIGURE_IMAGE_TYPES).join(', ')}.`);
  }
  if (entry.kind === 'array') {
    const { type } = parseArrayDigest(entry.digest);
    if (!ARRAY_ENCODINGS.includes(entry.encoding) || (entry.encoding === 'cell-set' && type !== Uint32Array)) {
      throw invalid('session-chunk-array-encoding', `${label} encoding must be raw, or cell-set for a Uint32Array.`);
    }
  }
}

/**
 * Check a whole format-5 manifest (untrusted input) before any chunk is
 * read: its keys, its dataset part, its histories' records, and that its
 * chunks are exactly what the histories name, eager before lazy, in the
 * order of their kinds. The records themselves are checked once their
 * steps are read (`validateSession`).
 *
 * A file may leave out `computed` (it names no computed result:
 * `computedOf`), `library` (it carries no file of a person's own: `libraryOf`),
 * and its scope's `intermediates` (they are computed again) and `library`
 * (such files are carried).
 *
 * @param {unknown} manifest
 * @returns {object} the same manifest
 */
export function assertHistoryManifest(manifest) {
  requirePlainRecord(manifest, 'Session manifest');
  requireExactKeys(manifest, [
    ...headerKeys(manifest), ...(Object.hasOwn(manifest, 'computed') ? ['computed'] : []),
    ...(Object.hasOwn(manifest, 'library') ? ['library'] : []), 'activeHistory', 'histories',
    ...(Object.hasOwn(manifest, 'stale') ? ['stale'] : []), 'chunks',
  ], 'Session manifest');
  assertSessionHeader(manifest);
  modelCheck(() => validateRecord('ComputedCarried', computedOf(manifest), 'session.computed'));
  if (Object.hasOwn(manifest, 'library') && (!Array.isArray(manifest.library) || manifest.library.length === 0)) {
    throw invalid('session-library-list', 'its manifest lists the person\'s own library files it carries, at least one, or leaves the list out.');
  }
  modelCheck(() => validateLibraryFiles(libraryOf(manifest), manifest.scope ?? {}));
  if (!Array.isArray(manifest.histories) || manifest.histories.length === 0) throw invalid('session-no-histories', 'it holds no history.');
  if (!Array.isArray(manifest.chunks)) throw invalid('session-no-chunk-list', 'its manifest has no chunk list.');
  // A file says which steps are stale only when one is (`staleOf`).
  if (Object.hasOwn(manifest, 'stale') && (!Array.isArray(manifest.stale) || manifest.stale.length === 0)) {
    throw invalid('session-stale-list', 'its manifest names the steps stale at the head as a list of at least one, or leaves it out.');
  }
  manifest.histories.forEach(assertHistoryRecord);
  manifest.chunks.forEach(assertChunkRecord);
  const historyIds = new Set();
  for (const history of manifest.histories) {
    if (historyIds.has(history.id)) throw invalid('session-history-twice', `it holds the history "${history.id}" twice.`);
    historyIds.add(history.id);
  }
  if (!historyIds.has(manifest.activeHistory)) throw invalid('session-active-history', 'its active history is not one it holds.');
  const chunkById = new Map();
  let last = { priority: 0, kind: 0 };
  const digests = new Set();
  let eagerValues = 0;
  for (const entry of manifest.chunks) {
    if (chunkById.has(entry.id)) throw invalid('session-chunk-twice', `it lists the chunk "${entry.id}" twice.`);
    chunkById.set(entry.id, entry);
    const at = { priority: entry.priority === 'eager' ? 0 : 1, kind: KIND_ORDER.indexOf(entry.kind) };
    if (at.priority < last.priority || (at.priority === last.priority && at.kind < last.kind)) {
      throw invalid('session-chunk-order', `its chunk "${entry.id}" is out of order (eager before lazy; ${KIND_ORDER.join(', ')}).`);
    }
    last = at;
    if (entry.kind === 'values' && entry.priority === 'eager') eagerValues += 1;
    if (entry.kind === 'array') {
      if (digests.has(entry.digest)) throw invalid('session-array-twice', 'it stores one array twice.');
      digests.add(entry.digest);
    }
  }
  const stepsOnly = manifest.scope?.content === 'steps';
  if (stepsOnly ? manifest.chunks.some(entry => entry.kind === 'values') : eagerValues === 0) {
    throw stepsOnly
      ? invalid('session-steps-only-values', 'a file of steps only holds no values.')
      : invalid('session-no-head-values', 'it holds no values of the step it shows.');
  }
  const named = new Set();
  const position = new Map(manifest.chunks.map((entry, index) => [entry.id, index]));
  for (const history of manifest.histories) {
    for (const id of history.steps) {
      const steps = chunkById.get(id);
      if (steps?.kind !== 'steps' || steps.history !== history.id || named.has(id)) throw invalid('session-history-steps-chunk', `history "${history.id}" names a steps chunk that is not its own.`);
      named.add(id);
    }
    // A history's steps are read as one list, in the order it names its chunks: the file holds them in that order.
    if (history.steps.some((id, index) => index > 0 && position.get(id) < position.get(history.steps[index - 1]))) {
      throw invalid('session-history-steps-order', `history "${history.id}" names its steps chunks in another order than the file holds them.`);
    }
    if (history.journal !== null) {
      const journal = chunkById.get(history.journal);
      if (journal?.kind !== 'journal' || journal.history !== history.id || named.has(history.journal)) {
        throw invalid('session-history-journal-chunk', `history "${history.id}" names a journal chunk that is not its own.`);
      }
      named.add(history.journal);
    }
    const conversations = new Set();
    for (const id of history.chats) {
      const chat = chunkById.get(id);
      if (chat?.kind !== 'chat' || chat.history !== history.id || conversations.has(chat.conversation) || named.has(id)) {
        throw invalid('session-history-chat-chunk', `history "${history.id}" names a conversation chunk that is not its own.`);
      }
      conversations.add(chat.conversation);
      named.add(id);
    }
  }
  for (const entry of manifest.chunks) {
    if (['steps', 'journal', 'chat'].includes(entry.kind) && !named.has(entry.id)) throw invalid('session-chunk-no-history', `its chunk "${entry.id}" belongs to no history.`);
  }
  // A figure's picture belongs to a conversation the file holds, once.
  const held = new Set(manifest.chunks.filter(entry => entry.kind === 'chat').map(entry => figureKey(entry.history, entry.conversation)));
  const pictured = new Set();
  for (const entry of manifest.chunks.filter(each => each.kind === 'figure')) {
    if (!held.has(figureKey(entry.history, entry.conversation))) throw invalid('session-figure-no-conversation', `its chunk "${entry.id}" is a figure of a conversation it does not hold.`);
    const key = figureKey(entry.history, entry.conversation, entry.figure);
    if (pictured.has(key)) throw invalid('session-figure-twice', `it holds the picture of figure ${entry.figure} of a conversation twice.`);
    pictured.add(key);
  }
  // What it carries of computed results: arrays the file holds, the cells of a scope among its first chunks.
  const arrayChunk = new Map(manifest.chunks.filter(entry => entry.kind === 'array').map(entry => [entry.digest, entry]));
  for (const [scope, digest] of Object.entries(computedOf(manifest).scopes)) {
    const chunk = arrayChunk.get(digest);
    if (!/^[0-9a-f]{16}$/.test(scope) || chunk === undefined || chunk.priority !== 'eager' || parseArrayDigest(digest).type !== Uint32Array) {
      throw invalid('session-computed-scope-chunk', 'the cells of a scope its computed results name are not a Uint32Array among its first chunks.');
    }
  }
  for (const result of computedOf(manifest).results) {
    for (const element of result.elements) {
      for (const digest of Object.values(element.arrays ?? {})) {
        if (!arrayChunk.has(digest)) throw invalid('session-computed-array-missing', `its computed result ${result.id.slice(0, 12)}… names an array the file does not hold.`);
      }
    }
  }
  for (const { file, array } of libraryOf(manifest)) {
    if (!arrayChunk.has(array)) throw invalid('session-library-array-missing', `it names the content of "${file}" and does not hold it.`);
  }
  return manifest;
}

/**
 * The literals of a carried element (what names its arrays: categories, a
 * shape, the JSON of an `uns` record) as the manifest holds them: a number
 * JSON cannot hold is `{$number: name}`, as in a value's skeleton.
 */
function storedLiterals(value, path = 'literals') {
  if (typeof value === 'number') {
    const name = specialNumberName(value);
    return name === null ? value : { [NUMBER_KEY]: name };
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item, index) => storedLiterals(item, `${path}[${index}]`));
  if (!isPlainRecord(value) || Object.hasOwn(value, NUMBER_KEY)) throw new ContractError('session-write-literal', `A computed element holds what a session file cannot name at ${path}.`);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, storedLiterals(item, `${path}.${key}`)]));
}

const SPECIAL_NUMBERS = Object.freeze({ NaN: Number.NaN, Infinity: Infinity, '-Infinity': -Infinity, '-0': -0 });

/** The literals a manifest holds, as the computed store takes them (`storedLiterals` undone). */
function readLiterals(value) {
  if (Array.isArray(value)) return value.map(readLiterals);
  if (!isPlainRecord(value)) return value;
  if (Object.hasOwn(value, NUMBER_KEY)) {
    if (Object.keys(value).length !== 1 || !Object.hasOwn(SPECIAL_NUMBERS, value[NUMBER_KEY])) throw invalid('session-computed-number', 'a computed element names a number that is none.');
    return SPECIAL_NUMBERS[value[NUMBER_KEY]];
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    // Keys are the data's own (a category record named `__proto__` too): own properties, never the prototype.
    Object.defineProperty(out, key, { value: readLiterals(item), enumerable: true, writable: true, configurable: true });
  }
  return out;
}

function isStrictlyIncreasing(array) {
  for (let i = 1; i < array.length; i++) if (array[i] <= array[i - 1]) return false;
  return true;
}

/**
 * Each Uint32Array's cell-set bytes once measured (null: kept raw). An array
 * of the history's values is never changed (its digest is cached the same
 * way, `value-pool.js`), and the autosave, a named save and a session file
 * each store the same arrays: measuring the cell-set encodings was half of a
 * named save (measured: 33_decisions_actions_domains_and_history.md). Callers only read the bytes.
 */
const cellSetBytes = new WeakMap();

/** One array's stored bytes: a cell set where that is smaller, else its elements. */
export function encodeArray(array) {
  const raw = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  if (!(array instanceof Uint32Array) || array.length === 0) return { encoding: 'raw', bytes: raw };
  let cells = cellSetBytes.get(array);
  if (cells === undefined) {
    cells = cellSetEncoding(array, raw.byteLength);
    cellSetBytes.set(array, cells);
  }
  return cells === null ? { encoding: 'raw', bytes: raw } : { encoding: 'cell-set', bytes: cells };
}

/** A strictly increasing array's cell-set bytes (a uvarint bound, then the encoding), when smaller than `rawBytes`; else null. */
function cellSetEncoding(array, rawBytes) {
  if (!isStrictlyIncreasing(array)) return null;
  const bound = array[array.length - 1] + 1;
  const cells = encodeCellSet(array, { cellCount: bound });
  const head = uvarintLength(bound);
  if (head + cells.byteLength >= rawBytes) return null;
  const out = new Uint8Array(head + cells.byteLength);
  out.set(cells, writeUvarint(out, 0, bound));
  return out;
}

/**
 * An array from its stored bytes, checked against its digest.
 * @param {{digest: string, encoding: string}} entry
 * @param {Uint8Array} bytes
 * @param {AbortSignal|null} signal
 */
export async function decodeArray(entry, bytes, signal) {
  const { type, length } = parseArrayDigest(entry.digest);
  let array;
  if (entry.encoding === 'cell-set') {
    const { value: bound, nextOffset } = decodeUvarint(bytes, 0);
    array = await decodeCellSet(bytes.subarray(nextOffset), { cellCount: bound, signal });
  } else {
    if (bytes.byteLength !== length * type.BYTES_PER_ELEMENT) throw invalid('session-array-length', `the array ${entry.digest.slice(0, 40)}… has the wrong length.`);
    array = new type(length);
    new Uint8Array(array.buffer).set(bytes);
  }
  await verifyArray(array, entry.digest).catch(error => { throw invalid('session-array-digest', `the array ${entry.digest.slice(0, 40)}… does not match its digest.`, error); });
  return array;
}

const encoder = new TextEncoder();

/**
 * JSON text cut into pieces of about {@link CHUNK_TEXT_CHARS}: a list
 * (`kind: 'list'`, items) or a map (`kind: 'map'`, [key, value] entries).
 * One item is never split.
 */
function* jsonPieces(kind, items) {
  let texts = [];
  let length = 0;
  const open = kind === 'list' ? '[' : '{';
  const close = kind === 'list' ? ']' : '}';
  for (const item of items) {
    const text = kind === 'list' ? JSON.stringify(item) : `${JSON.stringify(item[0])}:${JSON.stringify(item[1])}`;
    if (texts.length > 0 && length + text.length > CHUNK_TEXT_CHARS) {
      yield encoder.encode(`${open}${texts.join(',')}${close}`);
      texts = [];
      length = 0;
    }
    texts.push(text);
    length += text.length + 1;
  }
  if (texts.length > 0) yield encoder.encode(`${open}${texts.join(',')}${close}`);
}

/** A chunk's frame: gzip'd where that saves at least a sixteenth, else as it is. */
async function storeChunk(meta, payload, signal) {
  throwIfAborted(signal);
  const zipped = await gzipCompress(payload, { signal });
  const keep = zipped.byteLength * GZIP_KEEP_DENOMINATOR <= payload.byteLength * GZIP_KEEP_NUMERATOR;
  const stored = keep ? zipped : payload;
  if (stored.byteLength > MAX_FRAME_BYTES) {
    // The format's only size limit (`bundle/format.js` `MAX_FRAME_BYTES`), said to the person as it is.
    throw Object.assign(new RangeError(
      `Session chunk "${meta.id}" holds ${formatCountOf(stored.byteLength, 'byte')}; `
      + 'a session chunk frame holds at most 4 GiB − 1 (its length is a u32).'
    ), { code: 'bundle-frame-too-large' });
  }
  return { meta: { ...meta, codec: keep ? 'gzip' : 'none', storedBytes: stored.byteLength, uncompressedBytes: payload.byteLength }, bytes: stored };
}

/** Every array and part a set of skeletons reaches, through the parts. */
function reachOf(skeletons, parts) {
  const arrays = new Set();
  const reached = new Set();
  const queue = [...skeletons];
  while (queue.length > 0) {
    const skeleton = queue.pop();
    for (const digest of skeletonArrays(skeleton)) arrays.add(digest);
    for (const name of skeletonParts(skeleton)) {
      if (reached.has(name)) continue;
      reached.add(name);
      queue.push(parts.get(name));
    }
  }
  return { arrays, parts: reached };
}

/**
 * The figures' pictures a file is given, each checked against the
 * conversation it belongs to (`assertFigurePicture`) and placed after the
 * conversations: by history, by conversation in the history's order, by
 * figure in the transcript's order.
 *
 * @param {Array<{id: string, chats: Array<[string, unknown]>}>} histories
 * @param {Array<{history: string, conversation: string, figure: string, mimeType: string, bytes: Uint8Array}>} figures
 * @returns {Array<{at: {history: number, conversation: number, figure: number}, picture: object}>}
 */
function placedFigures(histories, figures) {
  if (!Array.isArray(figures)) throw new ContractError('session-write-figures', 'A session file\'s figures are a list of pictures.');
  const conversations = new Map();
  histories.forEach((history, t) => history.chats.forEach(([conversation, transcript], c) => {
    conversations.set(figureKey(history.id, conversation), { at: { history: t, conversation: c }, transcript });
  }));
  const seen = new Set();
  const placed = figures.map(picture => {
    const held = conversations.get(figureKey(picture.history, picture.conversation));
    const label = `The picture of figure ${picture.figure}`;
    if (held === undefined) throw new ContractError('session-figure-no-conversation', `${label} is of a conversation the file does not hold ("${picture.conversation}").`);
    if (!Object.hasOwn(FIGURE_IMAGE_TYPES, picture.mimeType)) throw new ContractError('session-figure-type', `${label} is of type ${picture.mimeType}; a file carries ${Object.keys(FIGURE_IMAGE_TYPES).join(', ')}.`);
    const key = figureKey(picture.history, picture.conversation, picture.figure);
    if (seen.has(key)) throw new ContractError('session-figure-twice', `${label} is given twice.`);
    seen.add(key);
    assertFigurePicture(held.transcript, picture, label);
    const figure = held.transcript.figures.findIndex(entry => entry.id === picture.figure);
    return { at: { ...held.at, figure }, picture };
  });
  return placed.sort((a, b) => a.at.history - b.at.history || a.at.conversation - b.at.conversation || a.at.figure - b.at.figure);
}

/**
 * Write a history as a format-5 session file.
 *
 * The history is what the share or save chose (`app/session/share-scope.js`
 * makes it from the history's snapshot): it is checked whole against the
 * model and its scope before anything is written.
 *
 * @param {{
 *   header: {createdAt: string, datasetFingerprint: object, source: object|null, requires: object,
 *     cells?: object, genes?: object},
 *   app: {version: string, catalog: string},
 *   actions: Array<{type: string, params: string}>,
 *   scope: object,
 *   history: {activeHistory: string, histories: Array<object>},
 *   stale: Array<object>,
 *   valueOf: (hash: string) => unknown,
 *   computed?: {
 *     results: Array<{id: string, code: string, scope: string|null, shown: boolean, carry: boolean,
 *       elements: Array<{slot: string, key: string, modality: string|null, role: string}>}>,
 *     scopes: Record<string, Uint32Array>,
 *     read: ((id: string, element: {slot: string, key: string, modality: string|null}, code: string) => Promise<{parts: Record<string, ArrayBufferView>, literals: object}>)|null,
 *   },
 *   library?: Array<{sha256: string, kind: string, file: string, content: Uint8Array}>,
 *   chrome?: {pressed: Record<string, string>},
 *   figures?: Array<{history: string, conversation: string, figure: string, mimeType: string, bytes: Uint8Array}>,
 *   signal?: AbortSignal|null,
 * }} options - `app` and `actions`: `app-stamp.js`; `scope`: the model's `Scope`;
 *   `stale`: the model's `StaleStep` list, every step stale at its history's head as the history that
 *   holds these steps reads it (`provenance.js` `staleSteps`; none for a history of no step that reads);
 *   `valueOf`: the pool's value of a hash; `computed`: the computed results the values name
 *   (`share-scope.js` `shareHistory` says which), each with its elements, whether the file
 *   carries their values (`carry`; else its recipe only), whether the active head mounts it
 *   (`shown`: its arrays are read first), the cells of every scope, and `read`, which answers one element whole
 *   (`AnnDataReaderClient.computedRead`; asked once an element, one at a time); `library`: the
 *   person's own library files it carries (none by default); `chrome`: the
 *   page chrome it carries outside its history (`assertPageChrome`; none by default); `figures`:
 *   the pictures of figures of the conversations it holds, each an encoded image
 *   (`FIGURE_IMAGE_TYPES`), written after the conversations in their order (none by default)
 * @returns {Promise<Blob>}
 */
export async function writeHistoryFile({
  header, app, actions, scope, history, stale, valueOf, computed = { ...NO_COMPUTED, read: null }, library = NO_LIBRARY, chrome = NO_PAGE_CHROME,
  figures = [], signal = null,
}) {
  // What a reader that cannot compare by part is told is stale: the writer says it, always (no default says "none").
  if (!Array.isArray(stale)) throw new ContractError('session-write-stale', 'A session file names the steps stale at each head (stale: provenance.js staleSteps).');
  const keys = headerKeys(header).filter(key => !NOT_DATASET.includes(key));
  requireExactKeys(header, keys, 'Session header');
  const manifestHead = {
    createdAt: header.createdAt, app, actions, scope: Object.fromEntries(Object.entries(scope).filter(([key, choice]) => UNSAID_CHOICES[key] !== choice)),
    datasetFingerprint: header.datasetFingerprint,
    source: header.source, requires: header.requires, chrome: structuredClone(chrome),
    ...(Object.hasOwn(header, 'cells') ? { cells: header.cells } : {}),
    ...(Object.hasOwn(header, 'genes') ? { genes: header.genes } : {}),
    ...(Object.hasOwn(header, 'fieldValues') ? { fieldValues: header.fieldValues } : {}),
    ...(Object.hasOwn(header, 'citation') ? { citation: header.citation } : {}),
  };
  assertSessionHeader(manifestHead);
  // The histories are checked whole now; what the file carries of computed results once its arrays are read.
  validateSession(sessionRecord({ ...manifestHead, computed: NO_COMPUTED, activeHistory: history.activeHistory, stale }, history.histories));
  const withValues = scope.content !== 'steps';

  const arrays = new Map();
  const parts = new Map();
  const stored = [];
  const historySteps = [];
  for (const tree of history.histories) {
    const steps = [];
    for (const step of tree.steps) {
      throwIfAborted(signal);
      steps.push(await storedStep(step, arrays, parts));
    }
    const journal = [];
    for (const entry of tree.journal) journal.push(await storedJournalEntry(entry, arrays, parts));
    historySteps.push({ history: tree, steps, journal });
  }

  // Values: the active head's are eager, every other one a step or a journal patch names is lazy.
  const eagerValues = [];
  const lazyValues = [];
  if (withValues) {
    const active = history.histories.find(tree => tree.id === history.activeHistory);
    const eagerHashes = new Set(Object.values(valuesAtStep(active.steps, active.headId)));
    const referenced = new Set();
    for (const tree of history.histories) for (const step of everyStep(tree)) for (const hash of stepHashes(step)) referenced.add(hash);
    for (const hash of [...eagerHashes, ...[...referenced].filter(hash => !eagerHashes.has(hash))]) {
      throwIfAborted(signal);
      const value = valueOf(hash);
      if (value === undefined) throw new ContractError('session-value-missing', `The history does not hold the value ${hash.slice(0, 12)}… its steps refer to.`);
      (eagerHashes.has(hash) ? eagerValues : lazyValues).push([hash, await splitValue(value, arrays, parts)]);
    }
  }
  const eager = reachOf(eagerValues.map(([, skeleton]) => skeleton), parts);

  for (let index = 0; index < historySteps.length; index++) {
    const { history, steps } = historySteps[index];
    let piece = 0;
    for (const payload of jsonPieces('list', steps)) {
      stored.push(await storeChunk({ id: `steps/${index}/${piece++}`, kind: 'steps', history: history.id, priority: 'eager' }, payload, signal));
    }
  }
  const partChunks = async priority => {
    let piece = 0;
    const entries = [...parts].filter(([name]) => (priority === 'eager') === eager.parts.has(name));
    for (const payload of jsonPieces('map', entries)) {
      stored.push(await storeChunk({ id: `parts/${priority}/${piece++}`, kind: 'parts', priority }, payload, signal));
    }
  };
  // One array is stored once, in the first stage that names it.
  const storedArrays = new Set();
  const storeArray = async (digest, array, priority) => {
    if (storedArrays.has(digest)) return;
    storedArrays.add(digest);
    const { encoding, bytes } = encodeArray(array);
    stored.push(await storeChunk({ id: `array/${digest}`, kind: 'array', digest, encoding, priority }, bytes, signal));
  };
  // The computed results: the cells of every scope first, then each carried element, read once and let go.
  const named = ({ slot, key, modality = null, role }) => ({ slot, key, modality, role, literals: null, arrays: null });
  const carried = { results: computed.results.map(({ id, code, scope: of, carry, elements }) => ({ id, code, scope: of, elements: carry ? [] : elements.map(named) })), scopes: {}, genes: { ...computed.genes } };
  const computedChunks = async priority => {
    if (priority === 'eager') {
      for (const [name, cells] of Object.entries(computed.scopes).sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (!(cells instanceof Uint32Array)) throw new ContractError('session-write-scope-cells', `The cells of the scope ${name} must be a Uint32Array of original positions.`);
        carried.scopes[name] = await typedArrayDigest(cells);
        await storeArray(carried.scopes[name], cells, 'eager');
      }
    }
    for (let index = 0; index < computed.results.length; index++) {
      const result = computed.results[index];
      if (!result.carry || (priority === 'eager') !== (result.shown === true)) continue;
      for (const element of result.elements) {
        throwIfAborted(signal);
        const { parts, literals } = await computed.read(result.id, element, result.code);
        const digests = {};
        for (const [part, array] of Object.entries(parts)) {
          digests[part] = await typedArrayDigest(array);
          await storeArray(digests[part], array, priority);
        }
        carried.results[index].elements.push({ ...named(element), literals: storedLiterals(literals), arrays: digests });
      }
    }
  };
  const libraryFiles = [];
  for (const { sha256, kind, file, content } of [...library].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1))) {
    libraryFiles.push({ sha256, kind, file, array: await typedArrayDigest(content) });
  }
  const libraryChunks = async () => {
    for (const { content } of library) await storeArray(await typedArrayDigest(content), content, 'lazy');
  };
  const arrayChunks = async priority => {
    for (const [digest, array] of arrays) {
      if ((priority === 'eager') !== eager.arrays.has(digest)) continue;
      // A value or a step's parameters given as a shape (`value-pool.js`): its arrays are the pool's, which a writer takes whole.
      if (array === null) throw new ContractError('session-write-array-not-given', `A session file is written from the history whole (history.readWhole()): the array ${digest.slice(0, 40)}… was named, not given`);
      await storeArray(digest, array, priority);
    }
    await computedChunks(priority);
    if (priority === 'lazy') await libraryChunks();
  };
  const valueChunks = async (priority, entries) => {
    let piece = 0;
    for (const payload of jsonPieces('map', entries)) {
      stored.push(await storeChunk({ id: `values/${priority}/${piece++}`, kind: 'values', priority }, payload, signal));
    }
  };
  await partChunks('eager');
  await arrayChunks('eager');
  await valueChunks('eager', eagerValues);
  await partChunks('lazy');
  await arrayChunks('lazy');
  await valueChunks('lazy', lazyValues);
  const records = [];
  for (let index = 0; index < historySteps.length; index++) {
    const { history, journal } = historySteps[index];
    if (journal.length > 0) {
      stored.push(await storeChunk({ id: `journal/${index}`, kind: 'journal', history: history.id, priority: 'lazy' }, encoder.encode(JSON.stringify(journal)), signal));
    }
  }
  for (let index = 0; index < historySteps.length; index++) {
    const { history } = historySteps[index];
    for (let j = 0; j < history.chats.length; j++) {
      const [conversation, transcript] = history.chats[j];
      stored.push(await storeChunk({
        id: `chat/${index}/${j}`, kind: 'chat', history: history.id, conversation, priority: 'lazy',
      }, encoder.encode(JSON.stringify(transcript)), signal));
    }
  }
  for (const { at, picture } of placedFigures(history.histories, figures)) {
    throwIfAborted(signal);
    stored.push(await storeChunk({
      id: `figure/${at.history}/${at.conversation}/${picture.figure}`, kind: 'figure', history: picture.history,
      conversation: picture.conversation, figure: picture.figure, mimeType: picture.mimeType, priority: 'lazy',
    }, picture.bytes, signal));
  }
  for (let index = 0; index < historySteps.length; index++) {
    const { history, journal } = historySteps[index];
    const record = {};
    for (const key of HISTORY_RECORD_KEYS) record[key] = history[key];
    record.steps = stored.filter(chunk => chunk.meta.kind === 'steps' && chunk.meta.history === history.id).map(chunk => chunk.meta.id);
    record.journal = journal.length > 0 ? `journal/${index}` : null;
    record.chats = history.chats.map((_, j) => `chat/${index}/${j}`);
    records.push(record);
  }
  validateCarried(carried, scope);
  validateLibraryFiles(libraryFiles, scope);
  // A file that names no computed result holds no `computed`.
  const names = carried.results.length > 0 || Object.keys(carried.scopes).length > 0;
  const manifest = {
    ...manifestHead, ...(names ? { computed: carried } : {}), ...(libraryFiles.length > 0 ? { library: libraryFiles } : {}),
    activeHistory: history.activeHistory, histories: records,
    // A file that names no stale step holds no `stale`.
    ...(stale.length > 0 ? { stale } : {}), chunks: stored.map(chunk => chunk.meta),
  };
  // What is written is what the reader accepts.
  assertHistoryManifest(manifest);
  return writeBundle({ manifest, chunks: stored.map(chunk => chunk.bytes) });
}

/**
 * Open a format-5 session file: its manifest is read and checked, and its
 * chunks are read in two stages, eager then lazy, as a stream (the file is
 * never held whole).
 *
 * - `readEager()` resolves `{history, values, computed}` once the eager
 *   chunks are read: `history` is the model's `Histories` (`dataset` the active
 *   history's), each history with its steps, no journal and no conversation
 *   yet; a step whose parameters or outcome name an array or a part the lazy
 *   chunks hold has them as the stored skeleton. `values` holds every value
 *   the active head shows. `computed` is `{scopes, results}`: the cells of
 *   every scope by its digest (a `Map`), and each computed result whose
 *   values are read by now (those the head mounts), `{id, code, scope, elements:
 *   [{slot, key, modality, role, literals, parts}]}` as the computed store
 *   takes an element back (`data/kept/computed-format.js` `specOfRead`).
 * - `readRest()` resolves `{values, chats, figures, journals, params, computed, library}`:
 *   every other value, the conversations `{history, conversation,
 *   transcript}`, their figures' pictures `{history, conversation, figure,
 *   mimeType, bytes}` (none unless the file carries them), each history's journal `{history, journal}`, the joined
 *   parameters and outcomes of the steps that had skeletons `{history, step,
 *   params, outcome}` (journal patches' steps come joined), and every other
 *   computed result the file carries the values of (`computed.results`), and the
 *   person's own library files it carries `{sha256, kind, file, content}`. The
 *   whole session has then been checked by the model (`validateSession`).
 *
 * @param {Blob|ReadableStream<Uint8Array>} source
 * @param {{signal: AbortSignal|null, onProgress: ((loadedBytes: number) => void)|null}} options
 */
export async function openHistoryFile(source, { signal, onProgress }) {
  const bundle = await readBundle(source, { signal, onProgress });
  try {
    assertHistoryManifest(bundle.manifest);
  } catch (error) {
    await bundle.cancel(error);
    throw error;
  }
  const { manifest } = bundle;
  const iterator = bundle.chunkStream[Symbol.asyncIterator]();
  let pending = null;
  const arrays = new Map();
  const partSkeletons = new Map();
  const referencedArrays = new Set();
  const values = new Map();
  const valueSkeletons = new Map();
  /** history id → its steps as stored (skeleton params) */
  const storedSteps = new Map(manifest.histories.map(history => [history.id, []]));
  let histories = null;
  /** The steps whose params or outcome wait for the lazy chunks: `{history, stored, label}`. */
  let late = [];
  let stage = 'header';

  function arrayOf(digest) {
    const array = arrays.get(digest);
    if (array === undefined) throw invalid('session-array-missing', `a value names an array the file does not hold (${String(digest).slice(0, 40)}…).`);
    referencedArrays.add(digest);
    return array;
  }
  // The arrays the computed results name are theirs, whatever else names them.
  for (const digest of Object.values(computedOf(manifest).scopes)) referencedArrays.add(digest);
  for (const result of computedOf(manifest).results) {
    for (const element of result.elements) for (const digest of Object.values(element.arrays ?? {})) referencedArrays.add(digest);
  }
  for (const { array } of libraryOf(manifest)) referencedArrays.add(array);
  /** The carried results handed over already, by their values' name (`valuesName`). */
  const handed = new Set();

  /** Each carried result whose arrays are all read and that was not handed over yet. */
  function carriedResults() {
    const out = [];
    for (const result of computedOf(manifest).results) {
      if (result.elements[0].arrays === null || handed.has(valuesName(result.id, result.code))) continue;
      if (!result.elements.every(element => Object.values(element.arrays).every(digest => arrays.has(digest)))) continue;
      handed.add(valuesName(result.id, result.code));
      out.push({
        id: result.id,
        code: result.code,
        scope: result.scope,
        elements: result.elements.map(element => ({
          slot: element.slot, key: element.key, modality: element.modality, role: element.role,
          literals: readLiterals(element.literals),
          parts: Object.fromEntries(Object.entries(element.arrays).map(([part, digest]) => [part, arrays.get(digest)])),
        })),
      });
    }
    return out;
  }

  /** The person's own library files it carries the content of. */
  function carriedLibrary() {
    return libraryOf(manifest).map(({ sha256, kind, file, array }) => ({ sha256, kind, file, content: arrays.get(array) }));
  }

  /** The cells of every scope, each checked against the digest that names it. */
  function carriedScopes() {
    // Its scopes name cells of the file by original position, whichever were open.
    const nCells = recordedCells(manifest).nObs;
    const scopes = new Map();
    for (const [name, digest] of Object.entries(computedOf(manifest).scopes)) {
      const cells = arrays.get(digest);
      let ascending = cells instanceof Uint32Array && cells.length > 0 && cells[cells.length - 1] < nCells;
      for (let i = 1; ascending && i < cells.length; i++) ascending = cells[i] > cells[i - 1];
      if (!ascending || cellSetDigest(nCells, cells) !== name) throw invalid('session-computed-scope-cells', `the cells of the scope ${name} are not the cells its digest names.`);
      scopes.set(name, cells);
    }
    return scopes;
  }

  const joiner = partJoiner({
    skeletonOf: name => {
      if (!partSkeletons.has(name)) throw invalid('session-part-missing', `a value names a part the file does not hold (${name.slice(0, 12)}…).`);
      return partSkeletons.get(name);
    },
    arrayOf,
  });

  function join(skeleton, label) {
    try {
      return joiner.join(skeleton);
    } catch (error) {
      // A rule of the value's own format (`value-parts.js`) keeps its code; the file is damaged by it.
      throw isDamagedFile(error) ? error : invalid(error.code, `${label}: ${error.message}`, error);
    }
  }

  /** Whether every array and part a skeleton reaches is read already. */
  function readable(skeleton) {
    const queue = [skeleton];
    const seen = new Set();
    while (queue.length > 0) {
      const node = queue.pop();
      if (skeletonArrays(node).some(digest => !arrays.has(digest))) return false;
      for (const name of skeletonParts(node)) {
        // A malformed part's name is the join's to refuse, naming it as malformed.
        if (seen.has(name) || !HASH_PATTERN.test(name)) continue;
        if (!partSkeletons.has(name)) return false;
        seen.add(name);
        queue.push(partSkeletons.get(name));
      }
    }
    return true;
  }

  async function payloadOf({ meta, bytes }) {
    const raw = meta.codec === 'gzip'
      ? await gzipDecompress(bytes, { maxOutputBytes: meta.uncompressedBytes, signal })
      : bytes;
    if (raw.byteLength !== meta.uncompressedBytes) throw invalid('session-chunk-size', `the chunk "${meta.id}" holds another size than its manifest says.`);
    return raw;
  }

  function parseJson(bytes, label) {
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (error) {
      throw invalid('session-chunk-json', `${label} is not JSON.`, error);
    }
  }

  function takeMap(target, record, label, keyPattern) {
    if (!isPlainRecord(record)) throw invalid('session-chunk-skeleton-map', `${label} must map names to skeletons.`);
    for (const [key, skeleton] of Object.entries(record)) {
      if (!keyPattern.test(key) || target.has(key)) throw invalid('session-chunk-skeleton-name', `${label} holds a name twice or malformed.`);
      target.set(key, skeleton);
    }
  }

  /** Read chunks of `priority` and hand each to `take`, stopping before the first chunk of the next stage. */
  async function readStage(priority, take) {
    while (true) {
      const next = pending ?? await iterator.next();
      pending = null;
      if (next.done) return;
      if (next.value.meta.priority !== priority) {
        pending = next;
        return;
      }
      throwIfAborted(signal);
      await take(next.value.meta, await payloadOf(next.value));
    }
  }

  async function takeChunk(meta, bytes, rest) {
    if (meta.kind === 'steps') {
      const steps = parseJson(bytes, `the steps of history "${meta.history}"`);
      if (!Array.isArray(steps)) throw invalid('session-steps-list', `the steps of history "${meta.history}" must be a list.`);
      storedSteps.get(meta.history).push(...steps);
    } else if (meta.kind === 'parts') {
      takeMap(partSkeletons, parseJson(bytes, 'its parts'), 'its parts', HASH_PATTERN);
    } else if (meta.kind === 'array') {
      arrays.set(meta.digest, await decodeArray(meta, bytes, signal));
    } else if (meta.kind === 'values') {
      takeMap(valueSkeletons, parseJson(bytes, 'its values'), 'its values', HASH_PATTERN);
    } else if (meta.kind === 'journal') {
      const journal = parseJson(bytes, `the journal of history "${meta.history}"`);
      if (!Array.isArray(journal)) throw invalid('session-journal-list', `the journal of history "${meta.history}" must be a list.`);
      rest.journals.set(meta.history, journal);
    } else if (meta.kind === 'chat') {
      rest.chats.push({ history: meta.history, conversation: meta.conversation, transcript: parseJson(bytes, `the conversation "${meta.conversation}"`) });
    } else if (meta.kind === 'figure') {
      // Its conversation is read by now: every chat chunk comes before the figures (`KIND_ORDER`).
      const chat = rest.chats.find(entry => entry.history === meta.history && entry.conversation === meta.conversation);
      const picture = { history: meta.history, conversation: meta.conversation, figure: meta.figure, mimeType: meta.mimeType, bytes };
      assertFigurePicture(chat.transcript, picture, `its chunk "${meta.id}"`);
      rest.figures.push(picture);
    }
  }

  /** Join and hash every value read and not joined yet. */
  async function joinValues(label) {
    const added = new Map();
    for (const [hash, skeleton] of valueSkeletons) {
      if (values.has(hash)) continue;
      throwIfAborted(signal);
      const value = join(skeleton, label);
      if (await hashValue(value) !== hash) throw invalid('session-value-hash', `${label} holds a value that does not match its hash.`);
      values.set(hash, value);
      added.set(hash, value);
    }
    return added;
  }

  /** A step with its params and outcome joined where everything they name is read (else as stored, listed in `late`). */
  function stepRecord(step, label, { late, history = null }) {
    if (!isPlainRecord(step)) throw invalid('session-step-record', `${label} must be a step record.`);
    const ready = readable(step.params) && readable(step.outcome);
    if (!ready) {
      if (late === null) throw invalid('session-step-reference-missing', `${label} names an array or a part the file does not hold.`);
      late.push({ history, stored: step, label });
      return { ...step };
    }
    return { ...step, params: join(step.params, label), outcome: join(step.outcome, label) };
  }

  async function readEager() {
    if (stage !== 'header') throw new ContractError('session-read-order', 'A session file is read once, eager chunks first.');
    stage = 'eager';
    await readStage('eager', (meta, bytes) => takeChunk(meta, bytes, null));
    const eagerValues = await joinValues('its eager values');
    late = [];
    histories = manifest.histories.map(record => {
      const steps = storedSteps.get(record.id).map((step, i) => stepRecord(step, `history "${record.id}" step ${i}`, { late, history: record.id }));
      return { ...record, steps, journal: [], chats: [] };
    });
    // Checked whole now but for its journal, read last: a removed history keeps its removal there, so
    // it stands in for it here (by the journal entry the removal needs) and is checked whole after it.
    const unreadable = checkSession(manifest, histories.map(history => (history.removed === null ? history : {
      ...history,
      journal: [{
        id: `j${history.nextJournal - 1}`, op: 'remove', at: history.removed.at, by: history.removed.by, label: 'Removed',
        before: emptyPatch(), after: emptyPatch(), purged: false,
      }],
    })));
    const active = histories.find(history => history.id === manifest.activeHistory);
    // The values the head shows are first, as the file was written; one this version cannot read is put back as read.
    if (manifest.scope.content !== 'steps' && !unreadable.has(active.id)) {
      for (const hash of Object.values(valuesAtStep(active.steps, active.headId))) {
        if (!eagerValues.has(hash)) throw invalid('session-head-values-lazy', 'the values of the step it shows are not among its first chunks.');
      }
    }
    return {
      history: { dataset: active.dataset, activeHistory: manifest.activeHistory, histories },
      values: eagerValues,
      computed: { scopes: carriedScopes(), genes: computedOf(manifest).genes, results: carriedResults() },
    };
  }

  async function readRest() {
    if (stage !== 'eager') throw new ContractError('session-read-order', 'A session file\'s lazy chunks are read after its eager ones, once.');
    stage = 'rest';
    const rest = { journals: new Map(), chats: [], figures: [] };
    await readStage('lazy', (meta, bytes) => takeChunk(meta, bytes, rest));
    // The chunk stream ended where the manifest said, with no trailing bytes.
    const end = await iterator.next();
    if (!end.done) throw invalid('session-chunks-after-lazy', 'it holds chunks after its lazy ones.');
    const more = await joinValues('its other values');
    const params = late.map(({ history, stored, label }) => (
      { history, step: stored.id, params: join(stored.params, label), outcome: join(stored.outcome, label) }
    ));
    const journals = [];
    for (const [historyId, stored] of rest.journals) {
      const journal = stored.map((entry, i) => {
        if (!isPlainRecord(entry) || entry.purged !== false || !isPlainRecord(entry.before) || !isPlainRecord(entry.after)) return entry;
        const patch = (side, which) => ({
          ...side,
          steps: Array.isArray(side.steps)
            ? side.steps.map((step, j) => stepRecord(step, `history "${historyId}" journal ${i} ${which} step ${j}`, { late: null }))
            : side.steps,
        });
        return { ...entry, before: patch(entry.before, 'before'), after: patch(entry.after, 'after') };
      });
      journals.push({ history: historyId, journal });
    }
    // The session whole: every history with its steps joined, its journal and its conversations.
    const whole = histories.map(history => {
      const joined = new Map(params.filter(entry => entry.history === history.id).map(entry => [entry.step, entry]));
      return {
        ...history,
        steps: history.steps.map(step => (joined.has(step.id) ? { ...step, params: joined.get(step.id).params, outcome: joined.get(step.id).outcome } : step)),
        journal: journals.find(entry => entry.history === history.id)?.journal ?? [],
        chats: rest.chats.filter(chat => chat.history === history.id).map(chat => [chat.conversation, chat.transcript]),
      };
    });
    const unreadable = checkSession(manifest, whole);
    if (manifest.scope.content !== 'steps') {
      const referenced = new Set();
      for (const history of whole) {
        if (!unreadable.has(history.id)) for (const step of everyStep(history)) for (const hash of stepHashes(step)) referenced.add(hash);
      }
      for (const hash of referenced) if (!values.has(hash)) throw invalid('session-value-missing', 'a step refers to a value the file does not hold.');
      // A history this version cannot read names values it cannot list: each value is then held for it.
      if (unreadable.size === 0) for (const hash of values.keys()) if (!referenced.has(hash)) throw invalid('session-value-unused', 'it holds a value no step refers to.');
    }
    const used = joiner.used();
    for (const name of partSkeletons.keys()) if (!used.has(name)) throw invalid('session-part-unused', 'it holds a part nothing refers to.');
    for (const digest of arrays.keys()) if (!referencedArrays.has(digest)) throw invalid('session-array-unused', 'it holds an array nothing refers to.');
    stage = 'done';
    return { values: more, chats: rest.chats, figures: rest.figures, journals, params, computed: { genes: computedOf(manifest).genes, results: carriedResults() }, library: carriedLibrary() };
  }

  return { manifest, readEager, readRest, cancel: reason => bundle.cancel(reason) };
}

/**
 * Read only a session file's manifest (its header) and check it, and that
 * the file is as long as the manifest says, without reading any chunk.
 *
 * A session's dataset opens in place of the one shown once this has
 * answered, so a file cut short (a download that stopped) is refused here,
 * before anything changes. Its chunks are read only then, for the reader's
 * own refusal of where it breaks.
 *
 * @param {Blob} source
 * @returns {Promise<object>} the manifest
 */
export async function readHistoryFileManifest(source) {
  const bundle = await readBundle(source, { signal: null, onProgress: null });
  try {
    assertHistoryManifest(bundle.manifest);
    const end = bundle.manifest.chunks.reduce((at, chunk) => at + U32_BYTES + chunk.storedBytes, bundle.chunksAt);
    if (end !== bundle.totalBytes) for await (const chunk of bundle.chunkStream) void chunk;
  } finally {
    await bundle.cancel('Only the session manifest was needed.');
  }
  return bundle.manifest;
}

/**
 * Read a whole session file and give it as the model's `Session` (every
 * history with its steps, journal and conversations) with every value: what
 * a replay, the published-view step and a test read.
 *
 * @param {Blob} source
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<{manifest: object, history: {dataset: object, activeHistory: string, histories: object[]}, values: Map<string, unknown>,
 *   figures: Array<{history: string, conversation: string, figure: string, mimeType: string, bytes: Uint8Array}>,
 *   library: Array<{sha256: string, kind: string, file: string, content: Uint8Array}>, scopes: Map<string, Uint32Array>}>}
 *   `scopes`: the cells of every scope the computed results it names ran on, by the scope's digest
 */
export async function readHistoryFile(source, { signal = null } = {}) {
  const file = await openHistoryFile(source, { signal, onProgress: null });
  try {
    const eager = await file.readEager();
    const rest = await file.readRest();
    return {
      manifest: file.manifest, ...assembleHistory(eager, rest), values: new Map([...eager.values, ...rest.values]), figures: rest.figures,
      library: rest.library, scopes: eager.computed.scopes,
    };
  } catch (error) {
    await file.cancel(error);
    throw error;
  }
}

/**
 * The history a file's two stages give together: `readEager().history` with
 * `readRest()`'s parameters, journals and conversations in place.
 *
 * @param {{history: object}} eager
 * @param {{params: object[], journals: object[], chats: object[]}} rest
 */
export function assembleHistory(eager, rest) {
  const params = new Map(rest.params.map(entry => [`${entry.history}/${entry.step}`, entry]));
  return {
    history: {
      ...eager.history,
      histories: eager.history.histories.map(history => ({
        ...history,
        steps: history.steps.map(step => {
          const late = params.get(`${history.id}/${step.id}`);
          return late === undefined ? step : { ...step, params: late.params, outcome: late.outcome };
        }),
        journal: rest.journals.find(entry => entry.history === history.id)?.journal ?? [],
        chats: rest.chats.filter(chat => chat.history === history.id).map(chat => [chat.conversation, chat.transcript]),
      })),
    },
  };
}
