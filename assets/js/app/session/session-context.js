/**
 * @fileoverview What a session says about its dataset, and how it is
 * checked: the dataset fingerprint (identity, counts, cell-order digest,
 * data mapping: `getDatasetFingerprint`, `verifySessionFingerprint`), the
 * fields its state uses (`collectRequiredFields`,
 * `describeMissingRequiredFields`), what the cells carry in them
 * (`fieldValuesOf`, `fieldsWithOtherValues`), and the refusals that name what differs.
 * Session files (`history-file.js`) and saved states (`app/history/autosave.js`)
 * carry them in their header.
 *
 * @module session/session-context
 */

import { datasetKeyOf, isReadFromFile } from '../utils/field-identity.js';
import { ContractError } from '../../utils/errors.js';
import { captureViewFilters } from '../state/domains/filters.js';
import { captureViewColors } from '../state/domains/colors.js';
import { captureViewActiveField } from '../state/domains/active-field.js';
import { fieldNamedIn, fieldRef, findField, isReadField, loadField } from '../state/domains/fields.js';
import { fieldsReadBy } from '../compute/methods/index.js';
import { useOpenCells } from '../../data/open-cells-work.js';
import {
  assertNonEmptyString,
  assertNullableString,
  assertSafeInteger,
} from './schema-contract.js';
import {
  compareEmbeddingRefs,
  validateDataMapping,
  validateEmbeddingRef
} from '../../data/data-mapping.js';
import {
  describeEmbeddingRef,
  layoutEmbeddingRef,
  describeMappingGroupValue,
  MAPPING_GROUP_LABELS,
  UNCHANGEABLE_GROUP_CLAUSE,
} from '../../data/dataset-mapping.js';
import { cellOrderHere } from './same-cells.js';
import { pageKey } from '../compute/computed-value.js';
import { mappedGeneSlot } from '../actions/param-names.js';
import { PLACES, placePath } from '../../words/place-names.js';
import { sameJson } from '../utils/same-json.js';
import { requireExactKeys, requirePlainRecord, requireMethod } from '../../utils/exact-record.js';
import { formatCountOf, countNoun } from '../../utils/format-units.js';
import { sha256Hex } from '../../utils/sha256.js';
import { throwIfAborted } from '../../utils/abort.js';
import { upperFirst } from '../../utils/text-case.js';

/**
 * The dataset fields a session uses: every observation field and gene that a
 * view shows or filters on, or that a highlight group is bound to, by the key
 * the dataset gives it (a field renamed in the session is listed by its
 * original key). Fields the session creates or carries itself are not
 * listed: a person's own field, a column a computation made, and a column of
 * an `obsm` element a computation made (`X_diffmap[1]`), all of the session's
 * `computed` value (its elements by the name the page gives them,
 * `pageKey`). A column of a stored `obsm` element (`X_pca[3]`) is listed as
 * any column of the dataset is: a dataset holds it when it lists it, by the
 * name rule (`data/obsm-column-fields.js`). Recorded as the manifest's
 * `requires`, so a dataset missing any of them is refused before anything is
 * applied, naming every missing key at once.
 *
 * @param {object} state
 * @param {{results: ReadonlyArray<{elements: ReadonlyArray<{slot: string, key: string, modality?: string|null}>}>}|null} [computed] -
 *   The `computed` value the session carries
 * @returns {{obs: string[], var: string[]}}
 */
export function collectRequiredFields(state, computed = null) {
  const required = { obs: new Set(), var: new Set() };
  const carries = carriedObsFields(state, computed);
  // A user field (`{source, user}`) is made by the session itself.
  const add = ref => {
    if (ref === null || ref.key === undefined) return;
    if (ref.source === 'obs' && carries(ref.key)) return;
    required[ref.source].add(ref.key);
  };
  // The focused view's state is the top level; every other view's is parked
  // in its context. Each names its fields as its domain values do.
  const visit = owner => {
    for (const entry of captureViewFilters(owner)) add(entry.field);
    for (const entry of captureViewColors(owner)) add(entry.field);
    add(captureViewActiveField(owner));
  };
  visit(state);
  const activeViewId = state.getActiveViewId();
  if (state.viewContexts instanceof Map) {
    for (const [viewId, context] of state.viewContexts) {
      if (viewId !== activeViewId) visit(context);
    }
  }
  for (const page of state.getHighlightPages?.() ?? []) {
    for (const group of page.highlightedGroups ?? []) {
      if (typeof group.fieldKey !== 'string') continue;
      const source = group.fieldSource === 'var' ? 'var' : 'obs';
      const field = (source === 'var' ? state.varData?.fields : state.obsData?.fields)?.[group.fieldIndex] ?? null;
      if (field !== null && typeof field === 'object') add(fieldRef(field, source));
    }
  }
  return { obs: [...required.obs].sort(), var: [...required.var].sort() };
}

/**
 * Whether the session carries the obs field of a key itself: a column a
 * computation made, or a column of an `obsm` element a computation made.
 *
 * @param {object} state
 * @param {{results: ReadonlyArray<{elements: ReadonlyArray<{slot: string, key: string, modality?: string|null}>}>}|null} computed
 * @returns {(key: string) => boolean}
 */
function carriedObsFields(state, computed) {
  const carried = new Set((computed?.results ?? []).flatMap(result => result.elements.map(pageKey)));
  const obsmOf = new Map();
  for (const field of state.obsData?.fields ?? []) if (field?.obsm != null) obsmOf.set(field._originalKey ?? field.key, field.obsm.key);
  return key => carried.has(pageKey({ slot: 'obs', key })) || (obsmOf.has(key) && carried.has(pageKey({ slot: 'obsm', key: obsmOf.get(key) })));
}

/** Every text a JSON value holds, at any depth. */
function* textsIn(value) {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const item of value) yield* textsIn(item);
  else if (value !== null && typeof value === 'object' && !ArrayBuffer.isView(value)) for (const item of Object.values(value)) yield* textsIn(item);
}

/**
 * The obs columns of the dataset whose values the state rests on, by the key
 * the dataset gives each: those it requires (`collectRequiredFields`), those
 * the person's own fields were made from (a merge, a copy), those a setting
 * of an analysis names (its groups, its samples), and those a computed
 * result was computed from. A session keeps a digest of each
 * (`fieldValuesOf`). Genes are not among them: a gene is one column of the
 * expression matrix, which may have to be read whole for it.
 *
 * @param {object} state
 * @param {{requires: {obs: string[]}, computed: object|null, analysis: object|null, overlays: object|null}} shown - The
 *   state's required fields and its `computed`, `analysis` and `field-overlays` values
 * @returns {string[]} sorted
 */
export function collectComparedFields(state, { requires, computed, analysis, overlays }) {
  const carries = carriedObsFields(state, computed);
  /** @type {Set<string>} Every name the state gives, a column of the dataset or not */
  const named = new Set();
  /** The dataset's column a name shown stands for, if it is one. */
  const addNamed = name => {
    const { key } = overlays === null ? { key: name } : fieldNamedIn(overlays, 'obs', name);
    if (key !== undefined) named.add(key);
  };
  for (const field of overlays?.userFields ?? []) {
    if (field.deleted === true) continue;
    // A source is a column or a gene of the dataset, by the dataset's name of it.
    if (typeof field.sourceField?.sourceKey === 'string' && field.sourceField.kind !== 'gene-expression') named.add(field.sourceField.sourceKey);
    // The columns a table's facts are about, or a combined one is of.
    for (const { key } of field.operation?.sources ?? []) if (key !== undefined) named.add(key);
  }
  for (const { settings } of [...(analysis?.windows ?? []), ...Object.values(analysis?.docked?.modes ?? {})]) {
    for (const name of textsIn(settings)) addNamed(name);
  }
  for (const result of computed?.results ?? []) {
    // A result of a method this version lacks says nothing of what it read.
    if (result.recipe !== undefined) for (const { key } of fieldsReadBy(result)) if (key !== undefined) named.add(key);
  }
  const held = [...datasetKeysAmong(state.obsData, named)].filter(key => !carries(key));
  return [...new Set([...requires.obs, ...held])].sort();
}

/**
 * What a session keeps of each column its state rests on, sorted by key: how
 * it was read (`kind`: some files' integers are labels) and the digest of
 * its values so read.
 *
 * @typedef {Array<{key: string, kind: 'category'|'continuous', digest: string}>} FieldValues
 */

/** The digests taken of the open cells' columns, by column: taken once for the cells open. */
const digestsOfCells = new WeakMap();

/**
 * One obs column of the dataset over the open cells, as a session keeps it
 * (`field-digest.js`); null for a column the dataset lacks, and, unless
 * `read`, for one whose values are not here.
 *
 * @returns {Promise<FieldValues[number]|null>}
 */
async function valuesOfField(state, key, { signal, read }) {
  const ref = { source: 'obs', key };
  const found = findField(state, ref);
  if (found === null) return null;
  const { field } = found;
  const identity = state.cellIdentity ?? null;
  let known = digestsOfCells.get(identity ?? state.obsData);
  if (known === undefined) digestsOfCells.set(identity ?? state.obsData, known = new Map());
  if (!known.has(key)) {
    if (!read && !isReadField(field)) return null;
    await loadField(state, ref, found, signal);
    const digest = state.fieldLoader.digest(
      field.kind === 'category' ? { codes: field.codes, labels: field._originalCategories ?? field.categories } : { values: field.values },
    );
    known.set(key, digest);
    // One that failed (the reader folding it ended) is taken anew when it is next asked for.
    digest.catch(() => known.delete(key));
  }
  return { key, kind: field.kind === 'category' ? 'category' : 'continuous', digest: await known.get(key) };
}

/**
 * What the open cells carry in the obs columns `keys` names: a digest of
 * each. A column that cannot be read (no connection) is left out: the
 * session is saved without it, and nothing is said of it when it is opened.
 *
 * @param {object} state
 * @param {string[]} keys
 * @param {{signal?: AbortSignal|null, read?: boolean}} [options] - `read`: whether a column whose values are not here is
 *   read for it (an autosave reads none)
 * @returns {Promise<FieldValues>}
 */
export function fieldValuesOf(state, keys, { signal = null, read = true } = {}) {
  return useOpenCells(async () => {
    const values = [];
    for (const key of keys) {
      const value = await valuesOfField(state, key, { signal, read }).catch(() => null);
      throwIfAborted(signal);
      if (value !== null) values.push(value);
    }
    return values;
  });
}

/**
 * The obs columns in which the open cells carry other values than the cells
 * of a session did when it was saved. A column the dataset lacks is not among
 * them: the load refuses one the view needs and says so
 * (`describeMissingRequiredFields`), and one only an earlier result was made
 * from is that result's.
 *
 * @param {object} state
 * @param {FieldValues} saved - The session's
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<string[]>}
 */
export async function fieldsWithOtherValues(state, saved, signal = null) {
  const now = new Map((await fieldValuesOf(state, saved.map(({ key }) => key), { signal })).map(value => [value.key, value]));
  return saved.filter(({ key, kind, digest }) => now.has(key) && (now.get(key).kind !== kind || now.get(key).digest !== digest)).map(({ key }) => key);
}

/** The most fields a sentence names; more are counted, and named under Details. */
const FIELDS_NAMED = 3;

/**
 * What a load says of fields whose cells carry other values than when the
 * session was saved: the sentences, and Details where they only count them.
 *
 * @param {string[]} keys - One or more
 * @returns {{message: string, details: string}}
 */
export function describeOtherValues(keys) {
  const one = keys.length === 1;
  const which = keys.length > FIELDS_NAMED ? `${formatCountOf(keys.length, 'field')} of this dataset have`
    : `the ${countNoun(keys.length, 'field')} ${quoteKeys(keys)} ${one ? 'has' : 'have'}`;
  return {
    message: `${upperFirst(which)} other values here than when this was saved. `
      + `Highlights, your own fields and results made from ${one ? 'it' : 'them'} are as they were saved; colors and filters follow the values here.`,
    details: keys.length > FIELDS_NAMED ? `Other values here: ${quoteKeys(keys)}` : '',
  };
}

/**
 * What a load says of `results` computed results whose values are of other
 * genes than this dataset lists (`session-serializer.js` `keepCarried`).
 *
 * @param {number} results
 * @returns {string}
 */
export function describeOtherGenes(results) {
  const one = results === 1;
  return `The genes of this dataset are others, or in another order, than when this was saved: ${formatCountOf(results, 'result')} `
    + `with a value for each gene ${one ? 'is' : 'are'} computed again here when you use ${one ? 'it' : 'them'}.`;
}

/**
 * Validate a manifest's `fieldValues` (untrusted input): `{key, kind,
 * digest}` a column, sorted by key and each once.
 *
 * @param {unknown} value
 * @param {string} context
 * @returns {FieldValues}
 */
export function assertFieldValues(value, context) {
  if (!Array.isArray(value)) throw new ContractError('session-field-values', `${context} must be an array.`);
  for (const [index, entry] of value.entries()) {
    requireExactKeys(entry, ['key', 'kind', 'digest'], `${context}[${index}]`);
    if (typeof entry.key !== 'string' || entry.key.length === 0) {
      throw new ContractError('session-text-empty', `${context}[${index}] key must be a non-empty text.`);
    }
    if (entry.kind !== 'category' && entry.kind !== 'continuous') {
      throw new ContractError('session-field-values', `${context}[${index}] kind must be category or continuous.`);
    }
    if (typeof entry.digest !== 'string' || !/^[0-9a-f]{16}$/.test(entry.digest)) {
      throw new ContractError('session-digest', `${context}[${index}] digest must be 16 lowercase hexadecimal characters.`);
    }
    if (index > 0 && !(value[index - 1].key < entry.key)) {
      throw new ContractError('session-field-keys-order', `${context} must be sorted by key and without duplicates.`);
    }
  }
  return value;
}

/**
 * Validate a manifest's `requires` record (untrusted input).
 * @param {unknown} value
 * @param {string} context
 * @returns {{obs: string[], var: string[]}}
 */
export function assertSessionRequires(value, context) {
  requireExactKeys(value, ['obs', 'var'], context);
  for (const source of ['obs', 'var']) {
    const keys = value[source];
    if (!Array.isArray(keys)) {
      throw new ContractError('session-field-keys', `${context} ${source} must be an array of field keys.`);
    }
    for (let index = 0; index < keys.length; index++) {
      // A key as the dataset has it, white space at an end included (`data/field-key.js`).
      if (typeof keys[index] !== 'string' || keys[index].length === 0) {
        throw new ContractError('session-text-empty', `${context} ${source}[${index}] must be a non-empty text.`);
      }
      if (index > 0 && !(keys[index - 1] < keys[index])) {
        throw new ContractError('session-field-keys-order', `${context} ${source} must be sorted and without duplicates.`);
      }
    }
  }
  return value;
}

function quoteKeys(keys) {
  return keys.map(key => `"${key}"`).join(', ');
}

/**
 * Which of `keys` a dataset's own fields have (`obsData` or `varData`), each
 * by the key the dataset gives it, the opened features of other modalities among
 * them (`prot:CD3`); a person's own field is none of them. The
 * few names asked are looked for: the set of every gene's name is not made.
 *
 * @param {{fields?: object[]}|null|undefined} data
 * @param {Iterable<string>} keys
 * @returns {Set<string>}
 */
function datasetKeysAmong(data, keys) {
  const wanted = new Set(keys);
  const held = new Set();
  if (!Array.isArray(data?.fields)) return held;
  for (const field of data.fields) {
    if (held.size === wanted.size) break;
    if (field === null || !isReadFromFile(field)) continue;
    const key = datasetKeyOf(field);
    if (wanted.has(key)) held.add(key);
  }
  return held;
}

/**
 * The refusal naming every field a session uses that the open dataset lacks,
 * or null when it has them all.
 *
 * @param {object} state
 * @param {{obs: string[], var: string[]}} requires
 * @returns {Promise<string|null>}
 */
export async function describeMissingRequiredFields(state, requires) {
  if (requires.var.length > 0) await state.openFeatures(requires.var);
  const obsKeys = datasetKeysAmong(state.obsData, requires.obs);
  const varKeys = datasetKeysAmong(state.varData, requires.var);
  const missingObs = requires.obs.filter(key => !obsKeys.has(key));
  const missingVar = requires.var.filter(key => !varKeys.has(key));
  if (missingObs.length === 0 && missingVar.length === 0) return null;
  const parts = [];
  if (missingObs.length > 0) {
    parts.push(`the observation ${countNoun(missingObs.length, 'field')} ${quoteKeys(missingObs)}`);
  }
  if (missingVar.length > 0) {
    parts.push(`the ${countNoun(missingVar.length, 'gene')} ${quoteKeys(missingVar)}`);
  }
  return (
    `This session uses ${parts.join(' and ')}, which the dataset that is open `
    + 'now does not have. The session was not opened. Open the dataset the '
    + 'session was saved on, then load the session again.'
  );
}

/**
 * What tells one category dictionary from another: how many categories it
 * has, and the digest of them (null for one that was not read whole: only
 * its count is known).
 *
 * @typedef {{count: number, digest: string|null}} DictionaryMark
 */

/** The digest of a category dictionary, by the dictionary the reader client keeps (it is read once). */
const dictionaryDigests = new WeakMap();

/** @returns {Promise<DictionaryMark>} */
async function dictionaryMark(dictionary) {
  const { categories } = dictionary;
  if (categories === undefined) return { count: dictionary.categoryCount, digest: null };
  let digest = dictionaryDigests.get(categories);
  if (digest === undefined) {
    digest = (await sha256Hex(new TextEncoder().encode(JSON.stringify(categories)))).slice(0, 16);
    dictionaryDigests.set(categories, digest);
  }
  return { count: categories.length, digest };
}

/**
 * Whether two marks of one field (null: not a stored categorical) are of
 * different dictionaries. How much of a very large one is read depends on
 * the cells open, so one known by its count alone is compared by its count.
 */
function otherDictionary(kept, shown) {
  if (kept === null || shown === null) return kept !== shown;
  return kept.count !== shown.count || (kept.digest !== null && shown.digest !== null && kept.digest !== shown.digest);
}

/**
 * The fields a state uses as a dataset holds them: each obs field, by key,
 * with the mark of its stored categories, and the genes.
 *
 * @typedef {{obs: Array<[string, DictionaryMark|null]>, var: string[]}} RequiredFields
 */

/**
 * What a saved state keeps of the dataset's fields its state uses, to tell
 * when it is offered again whether a dataset of the same id is the one it
 * was kept on (`history/autosave.js`, "Continue where you left off?"): of
 * the fields `requires` names, the obs fields the dataset has, each with the
 * mark of its stored categories (null: not a stored categorical), and the
 * genes it has. The dictionaries are read together, each without the column's
 * values, and the reader keeps it for the field's load (`getObsFieldDictionary`).
 *
 * @param {object} state
 * @param {{getObsFieldDictionary(key: string): Promise<object|null>}|null} adapter - the dataset's
 * @param {{obs: string[], var: string[]}} requires
 * @returns {Promise<RequiredFields>}
 */
export async function describeRequiredFields(state, adapter, requires) {
  if (requires.var.length > 0) await state.openFeatures(requires.var);
  const obsKeys = datasetKeysAmong(state.obsData, requires.obs);
  const varKeys = datasetKeysAmong(state.varData, requires.var);
  const held = { obs: requires.obs.filter(key => obsKeys.has(key)), var: requires.var.filter(key => varKeys.has(key)) };
  const obs = await Promise.all(held.obs.map(async key => {
    const dictionary = adapter === null ? null : await adapter.getObsFieldDictionary(key);
    return /** @type {[string, DictionaryMark|null]} */ ([key, dictionary === null ? null : await dictionaryMark(dictionary)]);
  }));
  return { obs, var: held.var };
}

/**
 * How the dataset shown differs, in the fields a saved state's state uses,
 * from the one it was kept on: `kept` is {@link describeRequiredFields} on
 * that dataset as it was kept, `shown` the same on the dataset shown. One
 * phrase for the fields with other categories, one for the fields and one
 * for the genes it lacks; none when they agree.
 *
 * @param {RequiredFields} kept
 * @param {RequiredFields} shown
 * @returns {string[]}
 */
export function describeRequiredFieldChanges(kept, shown) {
  const now = new Map(shown.obs);
  const recategorized = kept.obs.filter(([key, mark]) => now.has(key) && otherDictionary(mark, now.get(key))).map(([key]) => key);
  const missing = kept.obs.filter(([key]) => !now.has(key)).map(([key]) => key);
  const missingGenes = kept.var.filter(key => !shown.var.includes(key));
  const phrases = [];
  const one = (keys, noun, singular, plural) => `the ${countNoun(keys.length, noun)} ${quoteKeys(keys)} ${keys.length === 1 ? singular : plural}`;
  if (recategorized.length > 0) phrases.push(one(recategorized, 'field', 'has other categories here', 'have other categories here'));
  if (missing.length > 0) phrases.push(one(missing, 'field', 'is not here', 'are not here'));
  if (missingGenes.length > 0) phrases.push(one(missingGenes, 'gene', 'is not here', 'are not here'));
  return phrases;
}

/**
 * The dataset a session belongs to, whatever it was opened from: its identity
 * id (the id its file states in `uns['cellucid']['id']`, else the one its
 * source gives it), its
 * counts, the digest of its cells' coordinates (or, when the data mapping
 * enables no embedding the file stores, of their obs names), and its data
 * mapping. The cell-order digest is what proves two copies hold the same
 * cells in the same places, so a session saved on one host applies to the
 * same dataset opened from another.
 */
const DATASET_FINGERPRINT_KEYS = Object.freeze([
  'datasetId',
  'name',
  'cellCount',
  'varCount',
  'cellOrder',
  'dataMapping'
]);

/**
 * A `cellOrder` record: its digest over an embedding the file stores
 * (`embedding` and its `dimension`), or over the cells' obs names (both
 * null; `data/cell-order-digest.js`).
 */
function assertCellOrder(value, context) {
  requireExactKeys(value, ['embedding', 'dimension', 'digest'], context);
  const digest = assertNonEmptyString(value.digest, `${context} digest`);
  if (!/^[0-9a-f]{16}$/.test(digest)) {
    throw new ContractError('session-digest',
      `${context} digest must be 16 lowercase hexadecimal characters.`
    );
  }
  if ((value.embedding === null) !== (value.dimension === null)) {
    throw new ContractError('session-embedding-pair',
      `${context} names an embedding and its dimension, or neither (a digest over the obs names).`
    );
  }
  if (value.embedding === null) return value;
  const dimension = assertSafeInteger(
    value.dimension,
    `${context} dimension`,
    { minimum: 1, maximum: 3 }
  );
  try {
    validateEmbeddingRef(value.embedding, {
      dimension,
      label: `${context} embedding`,
    });
  } catch (error) {
    throw new ContractError('session-embedding', error.message, { cause: error });
  }
  return value;
}

/**
 * Validate one complete dataset fingerprint record from untrusted input.
 *
 * A file without the session signature never reaches this check: it is
 * refused first (`bundle/format.js`). A record that is malformed
 * in any way is a schema violation.
 *
 * @param {any} value
 * @param {string} context
 * @returns {object}
 */
export function assertDatasetFingerprint(value, context) {
  requireExactKeys(value, DATASET_FINGERPRINT_KEYS, context);
  assertNullableString(value.datasetId, `${context} datasetId`);
  assertNullableString(value.name, `${context} name`);
  assertSafeInteger(value.cellCount, `${context} cellCount`);
  assertSafeInteger(value.varCount, `${context} varCount`);
  let mapping;
  try {
    mapping = validateDataMapping(value.dataMapping, {
      label: `${context} dataMapping`,
    });
  } catch (error) {
    throw new ContractError('session-data-mapping', error.message, { cause: error });
  }
  if (JSON.stringify(mapping) !== JSON.stringify(value.dataMapping)) {
    throw new ContractError('session-data-mapping-canonical', `${context} dataMapping must be in canonical form.`);
  }
  assertCellOrder(value.cellOrder, `${context} cellOrder`);
  return value;
}

function requireCurrentDataMapping(state) {
  const mapping = requireMethod(
    state,
    'getDataMapping',
    'Dataset fingerprint DataState'
  ).call(state);
  if (mapping === null) {
    throw new ContractError('fingerprint-mapping', 'Dataset fingerprint requires the loaded data mapping.');
  }
  return mapping;
}

function currentFingerprintScalars(ctx) {
  requirePlainRecord(ctx, 'Session context');
  if (ctx.state === null || typeof ctx.state !== 'object') {
    throw new ContractError('fingerprint-state', 'Dataset fingerprint requires the current DataState.');
  }
  const manager = ctx.dataSourceManager;
  let datasetId = null;
  let name = null;
  if (manager !== null) {
    // The identity id, not the route's own id: a local copy of a published
    // dataset is the same dataset (`local-user:<id>` is only the route's key).
    requireMethod(manager, 'getCurrentIdentityId', 'Dataset fingerprint manager');
    datasetId = assertNullableString(
      manager.getCurrentIdentityId(),
      'Dataset fingerprint datasetId'
    );
    // The name the dataset gives itself, for the messages that ask the person
    // to open it; it is not part of the identity.
    const metadataName = manager.getCurrentMetadata?.()?.name;
    name = typeof metadataName === 'string' && metadataName.trim() !== ''
      ? metadataName.trim()
      : null;
  }
  const cellCount = assertSafeInteger(
    ctx.state.pointCount,
    'Dataset fingerprint cellCount'
  );
  return { datasetId, name, cellCount };
}

/**
 * The genes of the matrix a mapping of the dataset shows (a session's saved
 * one may name `raw.X`, which has its own), or null for a matrix it does not
 * have: by the file's metadata, since the list itself is read after the
 * first picture (`DataState.listPublishedGenes`) and a header is taken
 * before. Copies the person made are session content, never counted.
 */
function mappedVarCount(ctx, mapping) {
  return requireMethod(ctx.state, 'describeMappingVarCount', 'Dataset fingerprint DataState').call(ctx.state, mapping);
}

/**
 * The current dataset fingerprint without its cell-order digest, and what
 * the digest is taken over, which `cellOrder.embedding` names under the
 * dataset's data mapping: an embedding the file stores, the one the live
 * view shows when it is one, else the first enabled one that is (the
 * mapping's own order); when the mapping enables none the file stores, the
 * cells' obs names (`embedding`, `dimension` and `layoutKey` null). The
 * digest identifies the dataset, and an embedding a computation made is not
 * part of it: a session that carries only its recipe has no values of it to
 * digest when it opens. @private
 */
function describeCurrentFingerprint(ctx) {
  const state = ctx.state;
  const identity = currentFingerprintScalars(ctx);
  const dataMapping = requireCurrentDataMapping(state);
  const scalars = { ...identity, varCount: assertSafeInteger(mappedVarCount(ctx, dataMapping), 'Dataset fingerprint varCount') };
  const liveKey = requireMethod(
    state,
    'getViewLayoutKey',
    'Dataset fingerprint DataState'
  ).call(state, 'live');
  const computed = ref => typeof state.isComputedArray === 'function' && state.isComputedArray('obsm', ref.key);
  // A live view with no layout (a dataset shown with no embedding) holds no positions to check.
  if (liveKey !== null) {
    const positions = state.positionsArray;
    const liveDimension = assertSafeInteger(
      requireMethod(
        state,
        'getViewDimensionLevel',
        'Dataset fingerprint DataState'
      ).call(state, 'live'),
      'Dataset fingerprint live dimension',
      { minimum: 1, maximum: 3 }
    );
    if (
      !(positions instanceof Float32Array)
      || positions.length !== scalars.cellCount * liveDimension
    ) {
      throw new ContractError('fingerprint-positions',
        'Dataset fingerprint requires the exact live dataset positions in the live view dimension.'
      );
    }
    const live = layoutEmbeddingRef(state.dimensionManager, liveKey);
    if (!computed(live)) return { scalars, dataMapping, embedding: live, dimension: liveDimension, layoutKey: liveKey };
  }
  const stored = dataMapping.embeddings.enabled.find(ref => !computed(ref));
  if (stored === undefined) return { scalars, dataMapping, embedding: null, dimension: null, layoutKey: null };
  const layoutKey = state.dimensionManager.resolveRepresentation(stored);
  return { scalars, dataMapping, embedding: { key: stored.key, columns: [...stored.columns] }, dimension: stored.columns.length, layoutKey };
}

/**
 * Create the exact current dataset fingerprint.
 *
 * All five fields are mandatory; the dataset id may be explicitly null only
 * when no data-source manager owns the loaded state. The cell-order digest is
 * taken over the stored values of an embedding the file stores (the one the
 * live view shows when it is one, else the first enabled one that is), each
 * open cell named by its original position (`data/cell-order-digest.js`),
 * and `cellOrder.embedding` names that embedding under the dataset's data
 * mapping. When the mapping enables no embedding the file stores, it is
 * taken over the open cells' obs names as stored, and `cellOrder.embedding`
 * and `cellOrder.dimension` are null. The reader worker summed the values,
 * or read and summed the names, so this folds nothing on the page.
 *
 * @param {object} ctx
 * @returns {Promise<{
 *   datasetId: string|null,
 *   cellCount: number,
 *   varCount: number,
 *   cellOrder: { embedding: {key: string, columns: number[]}|null, dimension: number|null, digest: string },
 *   dataMapping: object
 * }>}
 */
export async function getDatasetFingerprint(ctx) {
  const { scalars, dataMapping, embedding, dimension, layoutKey } = describeCurrentFingerprint(ctx);
  const dimensionManager = ctx.state.dimensionManager;
  const digest = await requireMethod(
    dimensionManager,
    'getCellOrderDigest',
    'Dataset fingerprint DimensionManager'
  ).call(dimensionManager, layoutKey);
  return {
    ...scalars,
    cellOrder: Object.freeze({
      embedding: embedding === null ? null : Object.freeze(embedding),
      dimension,
      digest
    }),
    dataMapping
  };
}

/**
 * Whether the fingerprint of the open dataset is taken over the names of its
 * cells, which are read from the file: its mapping enables no embedding the
 * file stores. Over an embedding nothing is read.
 *
 * @param {object} ctx
 * @returns {boolean}
 */
export function fingerprintReadsNames(ctx) {
  return describeCurrentFingerprint(ctx).embedding === null;
}

/**
 * Whether `fingerprint` (taken with `getDatasetFingerprint`) still names the
 * open dataset: every field but the digest compared with the current ones.
 * The digest is a function of the cells open and the embedding shown, so
 * while those and the dataset generation stand, it stands too.
 *
 * @param {object} ctx
 * @param {object} fingerprint
 * @returns {boolean}
 */
export function datasetFingerprintStillCurrent(ctx, fingerprint) {
  const { scalars, dataMapping, embedding, dimension } = describeCurrentFingerprint(ctx);
  return datasetFingerprintMatches(fingerprint, {
    ...scalars,
    cellOrder: { embedding, dimension, digest: fingerprint.cellOrder.digest },
    dataMapping
  });
}

/**
 * Compare two dataset fingerprints.
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
export function datasetFingerprintMatches(a, b) {
  assertDatasetFingerprint(a, 'Saved dataset fingerprint');
  assertDatasetFingerprint(b, 'Current dataset fingerprint');
  return (
    a.datasetId === b.datasetId
    && a.cellCount === b.cellCount
    && a.varCount === b.varCount
    && sameJson(a.cellOrder.embedding, b.cellOrder.embedding)
    && a.cellOrder.dimension === b.cellOrder.dimension
    && a.cellOrder.digest === b.cellOrder.digest
    && sameJson(a.dataMapping, b.dataMapping)
  );
}

/**
 * Name one side of an identity mismatch the way the person reading it would:
 * by the name the Dataset box shows for it, quoted, never by its identity id
 * (an internal key: a link's is its encoded address); null when the dataset
 * gave no name.
 *
 * @param {{name?: string|null}} fingerprint
 * @returns {string|null}
 */
function describeDatasetIdentity(fingerprint) {
  return typeof fingerprint.name === 'string' && fingerprint.name !== '' ? `"${fingerprint.name}"` : null;
}

/** The mapping groups read within the modality, and on the var axis of the matrix, of their mapping. */
const EXPRESSION_CONTEXT_GROUPS = new Set(['expression', 'geneNames', 'log1p', 'highlyVariable']);

/**
 * The sentence naming the first way a saved data mapping cannot be restored
 * onto the open dataset, or null when it can.
 *
 * The embeddings may differ: a session restores every representation it
 * enables and its defaults, provided the dataset can plot each one
 * (`describeEmbeddingRefusal`). Every other group may differ too, provided
 * the dataset can use the saved choice (`describeChoiceRefusal`); a group the
 * dataset cannot change must be exactly the one it is shown with.
 *
 * @param {object} saved - A canonical DataMapping.
 * @param {object} current - A canonical DataMapping.
 * @param {{
 *   describeEmbeddingRefusal: (ref: {key: string, columns: number[]}) => string|null,
 *   describeChoiceRefusal: (group: string, value: unknown) => string|null
 * }} readers - Why the open dataset cannot show one embedding, or use one
 *   value of one group (in the context of `saved`: its modality and
 *   matrix), as a clause such as "this dataset does not have" (or
 *   {@link UNCHANGEABLE_GROUP_CLAUSE}), or null when it can.
 * @returns {string|null}
 */
export function describeDataMappingMismatch(saved, current, readers) {
  if (
    typeof readers?.describeEmbeddingRefusal !== 'function' ||
    typeof readers?.describeChoiceRefusal !== 'function'
  ) {
    throw new ContractError('mapping-comparison',
      'Data mapping comparison requires an embedding and a choice refusal reader.'
    );
  }
  const { describeEmbeddingRefusal, describeChoiceRefusal } = readers;
  if (sameJson(saved, current)) return null;
  for (const was of saved.embeddings.enabled) {
    if (current.embeddings.enabled.some(ref => compareEmbeddingRefs(ref, was) === 0)) continue;
    const refusal = describeEmbeddingRefusal(was);
    if (refusal === null) continue;
    return (
      `This session shows ${describeEmbeddingRef(was)}, `
      + `which ${refusal}. The session was not opened.`
      + ' Open the dataset version the session was saved on, then load the session again.'
    );
  }
  // A multimodal dataset's expression groups are its modality's: the modality first.
  // Gene names and highly variable genes are columns of the var axis of the
  // session's matrix, and every expression group is its modality's: one the
  // dataset shows too is checked again when the session reads it elsewhere.
  const contextMoved = !sameJson(saved.modality, current.modality) || !sameJson(saved.expression, current.expression);
  for (const group of ['knn', 'modality', 'geneNames', 'expression', 'log1p', 'highlyVariable', 'latent', 'vectorFields']) {
    const same = sameJson(saved[group], current[group]);
    if (same && !(contextMoved && EXPRESSION_CONTEXT_GROUPS.has(group))) continue;
    const refusal = describeChoiceRefusal(group, saved[group]);
    // A group shown as saved that the dataset cannot change is no difference:
    // the group that moved it (the matrix, the modality) is named instead.
    if (refusal === null || (same && refusal === UNCHANGEABLE_GROUP_CLAUSE)) continue;
    if (refusal !== UNCHANGEABLE_GROUP_CLAUSE) {
      return (
        `This session uses ${describeMappingGroupValue(group, saved[group])} as its `
        + `${MAPPING_GROUP_LABELS[group]}, which ${refusal}. The session was not opened.`
        + ' Open the dataset version the session was saved on, then load the session again.'
      );
    }
    return (
      `This session was saved with ${describeMappingGroupValue(group, saved[group])} `
      + `as its ${MAPPING_GROUP_LABELS[group]}, and this dataset is shown with `
      + `${describeMappingGroupValue(group, current[group])}. The session was not opened.`
      + ' Open the dataset version the session was saved on, then load the session again.'
    );
  }
  return null;
}

/** What of a session is of use on cells it is not of: its steps, by name (`history/replay.js`). */
const STEPS_REPLAY_HERE = ' To run its steps on the dataset open now, without those that name single cells: '
  + `${placePath(PLACES.state, PLACES.sessionFile)} › Open… › Replay a session file here….`;

/**
 * The refusal of a session that is of other data than what is open.
 *
 * The first sentence is what a card has room for (`app/jobs/job-card.js`
 * `failureLines`); then what the session was saved on, what is open, and
 * what to open, each by the name the Dataset box shows and its size. The
 * counts tell a renamed copy or a part of the dataset from another dataset.
 * Last, what is still of use on the dataset open.
 *
 * - Naming a cause the evidence does not establish would be its own
 *   integrity failure: of two datasets of one name and one size it says no
 *   more than that they are two.
 * - The genes are counted on the matrix the session shows. A dataset without
 *   that matrix (`varCount` null) has no count of them to quote.
 *
 * @param {any} saved
 * @param {object} current - The current scalars.
 * @returns {string}
 */
function describeOtherData(saved, current) {
  const sizeOf = ({ cellCount, varCount }) => (
    formatCountOf(cellCount, 'cell') + (current.varCount === null ? '' : ` and ${formatCountOf(varCount, 'gene')}`)
  );
  const [was, now] = [sizeOf(saved), sizeOf(current)];
  const [savedName, currentName] = [describeDatasetIdentity(saved), describeDatasetIdentity(current)];
  const savedOn = savedName === null ? `a dataset of ${was}` : `${savedName} (${was})`;
  const open = currentName === null ? `one of ${now} is open now`
    : currentName !== savedName ? `${currentName} (${now}) is open now`
      : was === now ? `another ${currentName} of the same size is open now`
        : `the ${currentName} open now has ${now}`;
  return `This session is of other data. It was saved on ${savedOn}, and ${open}. `
    + `Open ${savedName === null || savedName === currentName ? 'the dataset it was saved on' : savedName}, then load the session again.${STEPS_REPLAY_HERE}`;
}

/**
 * The refusal shown when a session's cell-order digest over an embedding
 * does not match.
 *
 * `cellOrder.digest` is a one-way hash of the embedding's stored values,
 * each cell named by its original position (`data/cell-order-digest.js`).
 * It changes when another cell sits at an original position (the cells
 * listed in another order) and when the coordinate values change, and a
 * hash cannot say which happened, so the message states the one thing that
 * is established and offers both causes. How the cells were opened (whole,
 * grown, cut, in priority order) never changes it.
 */
const CELL_ORDER_MISMATCH_MESSAGE =
  'This session does not fit this dataset. It was saved on one of the same '
  + 'name and the same number of cells and genes, but the cell coordinates '
  + 'differ from the ones the session was saved against, so Cellucid cannot '
  + 'confirm that a saved selection still marks the same cells. Either the '
  + 'cells are listed in a different order, or the same cells were exported '
  + 'again from a re-computed embedding. The session was not opened. Load '
  + 'the version of the dataset the session was saved on.'
  + STEPS_REPLAY_HERE;

/**
 * The refusal shown when a session's cell-order digest over the obs names
 * does not match (a session saved while the data mapping enabled no
 * embedding the file stores). The names, each by its original position,
 * are all the digest is over, so they are what differs: either the cells
 * are listed in another order, or they carry other names.
 */
const CELL_NAMES_MISMATCH_MESSAGE =
  'This session does not fit this dataset. It was saved on one of the same '
  + 'name and the same number of cells and genes, but the cell names differ '
  + 'from the ones the session was saved against, so Cellucid cannot confirm '
  + 'that a saved selection still marks the same cells. Either the cells are '
  + 'listed in a different order, or they were renamed. The session was not '
  + 'opened. Load the version of the dataset the session was saved on.'
  + STEPS_REPLAY_HERE;

/**
 * Verify a saved session fingerprint against the open dataset, without
 * changing anything the user sees.
 *
 * In order: the dataset's counts, the cells under another id, its data
 * mapping, then the cell-order digest of the very embedding the session names, over the open
 * cells, whichever layout the live view shows now, or of the open cells' obs
 * names when it names none (`same-cells.js` `cellOrderHere`).
 * Nothing is applied before all of them pass. The dataset's id is made by the
 * way it was opened, so another id refuses nothing; it only words what does
 * not pass: cells that differ under another id are other data, and under the
 * same id another version of this dataset.
 *
 * A session names the cells it was saved on, which are opened before it is
 * restored (`session-controls.js`): the digest of those cells is the same
 * however they are opened now -- whole, grown, cut in place from a larger
 * share, in priority order or as the file gives them.
 *
 * A dataset's published starting view (`profile` 'published-default') is
 * saved on every cell and holds no content a person made (one history of one
 * root, `published-default.js`): it applies to any subsample of its dataset --
 * fitted to the device, or named in the link -- as it does to every cell.
 * The cell count is then the dataset's (`nOriginal` of the open cells'
 * identity), and the cell-order digest, a sum over every cell, cannot be
 * taken from the cells a subsample holds: the catalog binds the view to its
 * dataset's generation by SHA-256 instead.
 *
 * A session carries the elements its computations made (`computed`: its
 * results, each with the elements it presents). A key of its data mapping
 * found there (an embedding, the neighbor graph, the latent space, a vector
 * field, the highly variable genes) is the session's own, mounted when it
 * is restored: it is not asked of the dataset. Each element is found by the
 * name the page gives it (`computed-value.js` `pageKey`: a modality's own
 * embedding as `<modality>:<key>`, the name a mapping uses), and a gene
 * column only on the gene axis and modality of the matrix the saved
 * mapping reads.
 *
 * @param {object} ctx
 * @param {any} saved - A validated `manifest.datasetFingerprint`.
 * @param {{profile?: 'published-default'|null,
 *   computed?: {results: ReadonlyArray<{elements: ReadonlyArray<{slot: string, key: string, modality?: string|null}>}>}|null}} [options]
 * @returns {Promise<string|null>} The refusal to show, or null when it matches.
 */
export async function verifySessionFingerprint(ctx, saved, { profile = null, computed = null } = {}) {
  assertDatasetFingerprint(saved, 'Saved dataset fingerprint');
  const carried = new Set();
  for (const result of computed?.results ?? []) for (const element of result.elements) carried.add(pageKey(element));
  const carries = (slot, key, modality = null) => carried.has(pageKey({ slot, key, modality }));
  const geneSlot = mappedGeneSlot(saved.dataMapping);
  // What a mapping group names that the session does not carry: the part the dataset is asked for (null: nothing).
  const askedOf = (group, value) => {
    if (group === 'knn') return carries('obsp', value) ? null : value;
    if (group === 'latent') return carries('obsm', value) ? null : value;
    if (group === 'highlyVariable') return geneSlot !== null && carries(geneSlot, value, saved.dataMapping.modality ?? null) ? null : value;
    if (group !== 'vectorFields' || !Array.isArray(value)) return value;
    const asked = value.filter(binding => !carries('obsm', binding.key) && !carries('obsm', binding.embedding.key));
    return asked.length === value.length ? value : asked.length === 0 ? null : asked;
  };
  const opened = currentFingerprintScalars(ctx);
  const cells = ctx.state.cellIdentity ?? null;
  const ontoSubsample = profile === 'published-default' && cells?.isSubset === true && cells.nOriginal === saved.cellCount;
  const scalars = ontoSubsample ? { ...opened, cellCount: cells.nOriginal } : opened;
  // Choosing None leaves a runtime of zero cells and no data mapping. That is
  // no dataset at all, so quoting its zero counts as "the one that is open
  // now" would be untrue.
  if (scalars.cellCount === 0) {
    const savedName = describeDatasetIdentity(saved);
    return (
      'No dataset is open. Open the dataset the session was saved on'
      + `${savedName === null ? '' : ` (${savedName})`}, then load the session again.`
    );
  }
  const dataMapping = requireCurrentDataMapping(ctx.state);
  // Of the matrix the saved mapping names: a session saved on raw restores
  // onto a file that opened on X.
  const varCount = mappedVarCount(ctx, saved.dataMapping);
  const current = { ...scalars, varCount, dataMapping };
  if (saved.cellCount !== current.cellCount || saved.varCount !== varCount) return describeOtherData(saved, current);
  let answer = null;
  if (saved.datasetId !== current.datasetId) {
    // A starting view on a subsample has no digest to compare: its dataset is the one its catalog names.
    if (!ontoSubsample) answer = await cellOrderHere(ctx.state, saved.cellOrder);
    if (answer?.same !== true) return describeOtherData(saved, current);
  }
  if (!sameJson(saved.dataMapping, current.dataMapping)) {
    const mapping = describeDataMappingMismatch(
      saved.dataMapping,
      current.dataMapping,
      {
        describeEmbeddingRefusal: ref => (carries('obsm', ref.key) ? null : requireMethod(
          ctx.state,
          'describeEmbeddingRefusal',
          'Session restore DataState'
        ).call(ctx.state, ref)),
        // Expression choices are those of the session's modality, and gene
        // names and highly variable genes those of its matrix's var axis.
        describeChoiceRefusal: (group, value) => {
          const asked = askedOf(group, value);
          return asked === null && value !== null ? null : requireMethod(
            ctx.state,
            'describeMappingChoiceRefusal',
            'Session restore DataState'
          ).call(ctx.state, group, asked, saved.dataMapping);
        },
      }
    );
    if (mapping !== null) return mapping;
  }

  if (ontoSubsample) return null;
  answer ??= await cellOrderHere(ctx.state, saved.cellOrder);
  if (answer.same) return null;
  if (answer.why === 'names') return CELL_NAMES_MISMATCH_MESSAGE;
  if (answer.why === 'map') return CELL_ORDER_MISMATCH_MESSAGE;
  return (
    `This session recorded its cell order on ${describeEmbeddingRef(saved.cellOrder.embedding)} `
    + `in ${saved.cellOrder.dimension}D, which this dataset does not have. `
    + 'The session was not opened.'
    + ' Open the dataset version the session was saved on, then load the session again.'
  );
}
