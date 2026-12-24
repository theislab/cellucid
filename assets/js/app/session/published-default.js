/**
 * @fileoverview A dataset's published starting view, and the publish step
 * that makes one from a saved session.
 *
 * A starting view (the `session` a dataset catalog names, applied when the
 * dataset opens from it, `catalog-default-session.js`) is a format-5
 * session file with **one history of one root and no content a person
 * made**: the state the dataset opens in, not a history. Its profile
 * ({@link assertPublishedDefaultProfile}) is checked on the manifest before
 * any chunk is read:
 *
 * - one history of one branch, whose root is its head and its only step (no
 *   step was ever made: `nextStep` 1), with no journal and no conversation;
 * - every chunk eager (the root's values are all it holds);
 * - its page chrome (the selection tool) as the capture carried it;
 * - no `source` (it ships beside its dataset), no `cells` and no `genes`
 *   (it is captured on every cell and applies to any subsample of its
 *   dataset, `verifySessionFingerprint`);
 * - its root holds no `cells` (the cells open are the person's choice) and
 *   no `layout`: the person's own panels, sidebar and theme stay theirs; its
 *   viewer background is not applied either ({@link keepShownControls}).
 *
 * Making one ({@link startingViewFile}): the active history's head becomes
 * the one root, every step and conversation goes, and the fingerprint is
 * bound to the identity the catalog serves the dataset under
 * ({@link rebindPublishedDefaultFingerprint}). It refuses, naming it, a
 * history whose steps made content: highlights, gene sets, a camera path,
 * cells hidden one by one, or field and category edits (renames, deleted
 * fields, user-defined fields) — the domains of
 * {@link STARTING_VIEW_CONTENT_DOMAINS} must hold at the head the value they
 * held when the dataset opened. Dropping the steps is the point; dropping
 * content would lose it silently, so it is refused instead. The data mapping
 * is the file's own, with at most further embeddings shown
 * ({@link requireStartingViewMapping}).
 *
 * It is made in two places by these functions: of the open history, by the
 * page's Save (Keep: Starting view, `session-serializer.js`
 * `writeStartingView`), and of a saved session file
 * ({@link trimToPublishedDefault}), by the publishing repository
 * (`cellucid-datasets`, `scripts/publish_session_preset.mjs`), which imports
 * them rather than restating the rule. So what is published is what this app
 * accepts.
 *
 * @module session/published-default
 */

import { computedOf, readHistoryFile, valuesAtStep, writeHistoryFile } from './history-file.js';
import { assertDatasetFingerprint } from './session-context.js';
import { domainDescription, domainName } from '../actions/domains.js';
import { FIRST_BRANCH_ID, ROOT_STEP_ID, createBy, createHistory } from '../history/model.js';
import { compareEmbeddingRefs, validateDataMapping } from '../../data/data-mapping.js';
import { MAPPING_GROUP_LABELS, describeEmbeddingRef } from '../../data/dataset-mapping.js';
import { sameJson } from '../utils/same-json.js';
import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { PLACES } from '../../words/place-names.js';

/** The domains a starting view may not change from the dataset as it opened: what a person makes. */
export const STARTING_VIEW_CONTENT_DOMAINS = Object.freeze([
  'field-overlays', 'gene-sets', 'visibility', 'highlights', 'camera-path', 'figure',
]);

/**
 * The domains a starting view does not hold: which cells are open (the
 * person's or the link's choice; a starting view applies to any subsample of
 * its dataset), the Expression values the genes are shown in (the person's
 * setting, as stored until they choose: `app/state/domains/expression.js`),
 * the person's own workspace, and what was computed in the browser: a
 * starting view is a view of the file as published, and opening a published
 * dataset never starts a computation. So a starting view names no computed
 * result (`manifest.computed`), and none of its values names a computed
 * array ({@link computedArraysNamed}).
 */
export const STARTING_VIEW_OMITTED_DOMAINS = Object.freeze(['cells', 'expression', 'layout', 'computed']);

/**
 * The settings a starting view holds but leaves as shown: the viewer's
 * background, the person's own look as the theme is (its preference: the
 * background chosen, or `theme` while none is, which follows the theme,
 * `rendering/viewer-backgrounds.js` `BACKGROUND_FOLLOWS_THEME`). The settings
 * value lists every control, so the file still holds one; it is not applied.
 */
export const STARTING_VIEW_SHOWN_CONTROL_IDS = Object.freeze(['background-select']);

/**
 * The starting view's values with {@link STARTING_VIEW_SHOWN_CONTROL_IDS} as
 * shown now: the `keepShown` of `history.showValues`.
 *
 * @param {Record<string, unknown>} values the root's values, by domain
 * @param {(domainId: string) => any} shownOf a domain's value as shown now
 * @returns {Record<string, unknown>}
 */
export function keepShownControls(values, shownOf) {
  if (!Object.hasOwn(values, 'settings')) return values;
  const shown = shownOf('settings').controls;
  const controls = { ...values.settings.controls };
  for (const id of STARTING_VIEW_SHOWN_CONTROL_IDS) {
    if (Object.hasOwn(controls, id)) controls[id] = shown[id];
  }
  return { ...values, settings: { ...values.settings, controls } };
}

/** The name of a starting view's one history. */
const STARTING_VIEW_HISTORY_NAME = 'Starting view';

function refuse(code, what) {
  return new ContractError(code, `This is not a starting view: ${what}`);
}

/**
 * Check that a format-5 manifest (already checked as a session file,
 * `assertHistoryManifest`) is a starting view: what the app's starting-view
 * restore and the publish step both run.
 *
 * @param {object} manifest
 * @returns {object} the same manifest
 */
export function assertPublishedDefaultProfile(manifest) {
  if (manifest.source !== null) throw refuse('starting-view-source', 'it names a source; a starting view ships beside its dataset.');
  if (Object.hasOwn(manifest, 'cells') || Object.hasOwn(manifest, 'genes')) {
    throw refuse('starting-view-cells', 'it names the cells it was saved on; a starting view applies to every cell.');
  }
  if (Object.hasOwn(manifest, 'fieldValues')) {
    throw refuse('starting-view-field-values', 'it holds digests of the fields of the cells it was saved on; a starting view follows its dataset.');
  }
  if (Object.hasOwn(manifest, 'citation')) throw refuse('starting-view-citation', 'it holds a citation; a starting view ships beside its dataset, which names its own.');
  if (manifest.histories.length !== 1) throw refuse('starting-view-histories', `it holds ${formatCountOf(manifest.histories.length, 'history', 'histories')}, not one.`);
  const [history] = manifest.histories;
  if (history.headId !== ROOT_STEP_ID || history.nextStep !== 1 || history.branches.length !== 1) {
    throw refuse('starting-view-steps', 'it holds steps; a starting view is one state.');
  }
  if (history.chats.length !== 0) throw refuse('starting-view-conversation', 'it holds a conversation.');
  if (history.journal !== null) throw refuse('starting-view-journal', 'it holds Recently deleted.');
  if (manifest.chunks.some(chunk => chunk.priority !== 'eager')) throw refuse('starting-view-lazy-values', 'it holds values beyond its one state.');
  const computed = computedOf(manifest);
  if (computed.results.length > 0 || Object.keys(computed.scopes).length > 0) {
    throw refuse('starting-view-computed', 'it names computed results; a starting view shows what the file stores.');
  }
  return manifest;
}

/**
 * Check a starting view's one root, once its steps are read: it holds no
 * value of a domain a starting view leaves to the person.
 *
 * @param {{after: Record<string, string>}} root
 * @returns {object} the same root
 */
export function assertPublishedDefaultRoot(root) {
  const omitted = STARTING_VIEW_OMITTED_DOMAINS.filter(id => Object.hasOwn(root.after, id));
  if (omitted.length > 0) throw refuse('starting-view-person-settings', `it sets ${omitted.map(domainLabel).join('; ')}, which stay the person's own.`);
  return root;
}

/**
 * Bind a capture's fingerprint to the identity it will be published under.
 *
 * A starting view is authored by opening the dataset and framing a view,
 * often from a locally served or differently named copy. The published file
 * must name the dataset it ships beside, because the app compares the
 * dataset id: a starting view carrying another id would be refused every
 * time the sample is opened. Renaming is safe only because the fields that
 * describe the data are *verified* rather than replaced; a mismatch means
 * the capture was taken against other data, and is refused, naming the
 * field. `cellOrder.digest` is carried from the capture: the publishing
 * repository recomputes it from the published coordinates before calling
 * here.
 *
 * @param {object} captured - the capture's `datasetFingerprint`
 * @param {object} published - the fingerprint the dataset is served under
 * @returns {object} the fingerprint the starting view carries
 */
export function rebindPublishedDefaultFingerprint(captured, published) {
  assertDatasetFingerprint(captured, 'Captured dataset fingerprint');
  assertDatasetFingerprint(published, 'Published dataset fingerprint');
  if (typeof published.datasetId !== 'string' || published.datasetId === '') {
    throw new ContractError('starting-view-dataset', 'A starting view must name the dataset it ships beside.');
  }
  const describing = /** @type {const} */ ([
    [fingerprint => fingerprint.cellCount, 'cell count'],
    [fingerprint => fingerprint.varCount, 'gene count'],
    [fingerprint => JSON.stringify(fingerprint.cellOrder.embedding), 'cell-order embedding'],
    [fingerprint => fingerprint.cellOrder.dimension, 'embedding dimension'],
    [fingerprint => fingerprint.cellOrder.digest, 'cell-order digest'],
    [fingerprint => JSON.stringify(fingerprint.dataMapping), 'data mapping'],
  ]);
  for (const [read, label] of describing) {
    if (read(captured) !== read(published)) {
      throw Object.assign(new Error(
        `This session cannot be published as "${published.datasetId}": it was saved on data with a `
        + `${label} of ${JSON.stringify(read(captured))}, and that dataset publishes ${JSON.stringify(read(published))}. `
        + 'Save the view again on the dataset being published.'
      ), { code: 'starting-view-data-mismatch' });
    }
  }
  return {
    datasetId: published.datasetId,
    name: published.name,
    cellCount: captured.cellCount,
    varCount: captured.varCount,
    cellOrder: {
      embedding: structuredClone(captured.cellOrder.embedding),
      dimension: captured.cellOrder.dimension,
      digest: captured.cellOrder.digest,
    },
    dataMapping: structuredClone(captured.dataMapping),
  };
}

function domainLabel(id) {
  return domainDescription(id).replace(/\.$/, '').toLowerCase();
}

/** The slots whose arrays a state's values name by key: a column, an embedding, a graph. */
const NAMED_SLOTS = Object.freeze(['obs', 'obsm', 'obsp', 'var']);

/**
 * The computed arrays the values of a state name, each with the domains
 * that name it: one walk of every value for the key of an element the
 * `computed` value mounts, wherever a value holds it (an embedding a view
 * shows, the mapped graph, the field a view is colored by or a filter reads,
 * a column's colors, the field a highlight group was made from).
 *
 * @param {{results?: Array<{elements: Array<{slot: string, key: string}>}>}|null|undefined} computed - a `computed` state value
 * @param {Record<string, unknown>} values - the other domains' values, by domain id
 * @returns {Array<{slot: string, key: string, domains: string[]}>} in the order the results list them
 */
export function computedArraysNamed(computed, values) {
  const arrays = new Map();
  for (const result of computed?.results ?? []) {
    for (const { slot, key } of result.elements) {
      if (NAMED_SLOTS.includes(slot) && !arrays.has(key)) arrays.set(key, { slot, key, domains: [] });
    }
  }
  if (arrays.size === 0) return [];
  const walk = (node, domain) => {
    if (typeof node === 'string') {
      const named = arrays.get(node);
      if (named !== undefined && !named.domains.includes(domain)) named.domains.push(domain);
    } else if (Array.isArray(node)) {
      for (const item of node) walk(item, domain);
    } else if (node !== null && typeof node === 'object' && !ArrayBuffer.isView(node)) {
      for (const [name, item] of Object.entries(node)) {
        walk(name, domain);
        walk(item, domain);
      }
    }
  };
  for (const [domain, value] of Object.entries(values)) walk(value, domain);
  return [...arrays.values()].filter(named => named.domains.length > 0);
}

/**
 * The data mapping of a history, if a starting view may carry it: the
 * default mapping of its dataset's file, with any further embeddings enabled
 * beside the default ones.
 *
 * Every group but the enabled set must be the default — the embedding each
 * dimension opens on, the neighbor graph, the gene names, the expression,
 * the latent space and the vector fields — so the dataset opens as its file
 * says. Showing more is what a starting view may add (the first components of
 * a PCA, which is a latent space and so is not shown on its own): each an
 * `obsm` array the file stores, read at 1 to 3 of its columns.
 *
 * @param {unknown} mapping
 * @param {{defaults: unknown, widthOf: (key: string) => number|undefined}} file -
 *   the file's default mapping (`getMappingCandidates().defaults`), and the
 *   columns of an `obsm` array it stores (undefined: it stores none)
 * @returns {object} the canonical mapping
 */
export function requireStartingViewMapping(mapping, { defaults, widthOf }) {
  const given = validateDataMapping(mapping, { label: 'Starting view data mapping' });
  const file = validateDataMapping(defaults, { label: 'Default data mapping' });
  const refuseMapping = why => Object.assign(new Error(
    `A starting view opens its dataset as the file stores it, and this one ${why}. Set it back in ${PLACES.dataMapping.name}, then save it again.`
  ), { code: 'starting-view-mapping' });
  const changed = Object.entries(MAPPING_GROUP_LABELS).filter(([group]) => !sameJson(given[group], file[group])).map(([, label]) => label);
  if (!sameJson(given.embeddings.defaults, file.embeddings.defaults)) changed.unshift('default embedding');
  if (changed.length > 0) throw refuseMapping(`has another ${changed.join(', ')}`);
  const { enabled } = given.embeddings;
  const holds = (refs, ref) => refs.some(each => compareEmbeddingRefs(each, ref) === 0);
  const missing = file.embeddings.enabled.find(ref => !holds(enabled, ref));
  if (missing !== undefined) throw refuseMapping(`does not show ${describeEmbeddingRef(missing)}`);
  for (const ref of enabled.filter(each => !holds(file.embeddings.enabled, each))) {
    const width = widthOf(ref.key);
    if (width === undefined || ref.columns.some(column => column >= width)) {
      throw refuseMapping(`shows ${describeEmbeddingRef(ref)}, which the file does not store`);
    }
  }
  return given;
}

/**
 * Turn a Save of a dataset into its starting view, or refuse.
 *
 * @param {Blob} source - a `.cellucid-session` written by Save
 * @param {object} publishedIdentity - the fingerprint the dataset is served
 *   under, in the shape `getDatasetFingerprint()` produces
 * @returns {Promise<Blob>} the starting view
 */
export async function trimToPublishedDefault(source, publishedIdentity) {
  // Checked first, so a caller that omitted the identity is told so.
  assertDatasetFingerprint(publishedIdentity, 'Published dataset fingerprint');
  const { manifest: header, history, values } = await readHistoryFile(source);
  return startingViewFile({ header, app: header.app, chrome: header.chrome, history, valueOf: hash => values.get(hash) }, publishedIdentity);
}

/** The values the dataset opened with: the root of its first history, else (a file without it) of the history itself. */
function openedValues(histories, tree) {
  const first = histories.find(candidate => candidate.start.kind === 'opened') ?? tree;
  return first.steps.find(step => step.id === ROOT_STEP_ID).after;
}

/**
 * The starting view a history shows, as its file, or a refusal.
 *
 * @param {{
 *   header: {createdAt: string, datasetFingerprint: object, requires: object},
 *   app: object, chrome: object,
 *   history: {activeHistory: string, histories: Array<object>},
 *   valueOf: (hash: string) => any,
 * }} from - what is known of the dataset and the state (a session file's
 *   header, or `captureSessionHeader`'s), what wrote it, its page chrome, its
 *   histories and their values
 * @param {object} publishedIdentity - the fingerprint the dataset is served under
 * @returns {Promise<Blob>}
 */
export async function startingViewFile({ header, app, chrome, history, valueOf }, publishedIdentity) {
  const tree = history.histories.find(candidate => candidate.id === history.activeHistory);
  const opened = openedValues(history.histories, tree);
  const headValues = valuesAtStep(tree.steps, tree.headId);
  const made = STARTING_VIEW_CONTENT_DOMAINS.filter(id => headValues[id] !== opened[id]);
  if (made.length > 0) {
    throw Object.assign(new Error(
      `A starting view holds nothing a person made, and this one would lose: ${made.map(id => domainName(id).toLowerCase()).join(', ')}. `
      + 'Undo that first, or save the history as a session file.'
    ), { code: 'starting-view-made-content' });
  }
  const at = Date.parse(header.createdAt);
  const after = Object.fromEntries(Object.entries(headValues).filter(([id]) => !STARTING_VIEW_OMITTED_DOMAINS.includes(id)));
  // What was computed in the capture is not published, so nothing published may show it.
  const named = computedArraysNamed(
    headValues.computed === undefined ? null : valueOf(headValues.computed),
    Object.fromEntries(Object.entries(after).map(([id, hash]) => [id, valueOf(hash)])),
  );
  if (named.length > 0) {
    const [first] = named;
    throw Object.assign(new Error(
      `A starting view shows what the file stores, and this one shows ${named.map(({ slot, key }) => `${slot}['${key}']`).join(', ')}, computed here `
      + `(${first.slot}['${first.key}'] in: ${first.domains.map(id => domainName(id).toLowerCase()).join(', ')}). `
      + 'Choose stored data there, or undo the computation, then save it again.'
    ), { code: 'starting-view-computed-shown' });
  }
  const fingerprint = rebindPublishedDefaultFingerprint(header.datasetFingerprint, publishedIdentity);
  const view = createHistory({
    id: tree.id,
    name: STARTING_VIEW_HISTORY_NAME,
    dataset: { id: fingerprint.datasetId, name: fingerprint.name, cellOrder: fingerprint.cellOrder },
    createdAt: at,
    by: createBy({ origin: 'startup' }),
    rootValues: after,
  });
  return writeHistoryFile({
    header: { createdAt: header.createdAt, datasetFingerprint: fingerprint, source: null, requires: header.requires },
    // The page chrome of the history (its selection tool), as it was.
    chrome,
    // What wrote the history wrote this: the starting view holds no step, so no action.
    app,
    actions: [],
    scope: {
      histories: [view.id], branches: [{ history: view.id, branches: [FIRST_BRANCH_ID] }], content: 'history', results: 'include',
      notes: false, chats: false, journal: false, times: 'exact', source: 'name',
    },
    history: { activeHistory: view.id, histories: [view] },
    // One root and no step: nothing that read anything.
    stale: [],
    valueOf,
  });
}
