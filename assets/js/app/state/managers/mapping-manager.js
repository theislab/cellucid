/**
 * @fileoverview Mapping Manager: the data mapping a loaded dataset is shown
 * with, the representations it enables, and the representation each view
 * shows.
 *
 * A data mapping (`data/data-mapping.js`) enables any number of embeddings
 * (representations) of any mix of dimensions, names each dimension's default,
 * binds vector fields to embeddings and, for an AnnData source, names the
 * neighbor graph, gene names, expression matrix and latent space. This
 * manager owns, per dataset:
 * - the current mapping and where it came from (`origin`: the default rule,
 *   the best guess, a session or the user);
 * - the AnnData candidate catalog (`data/data-mapping-candidates.js`), when
 *   the source has one;
 * - the embeddings that failed their load-time check this session, which stay
 *   unusable with their reason.
 *
 * The mapping is the single source of truth for the enabled representations:
 * publishing or applying one registers every enabled layout (metadata only)
 * and hands the enabled set and the defaults to the dimension manager. Views
 * read them from there.
 *
 * A mapping is applied as one transaction: every layout a view must move to
 * is loaded and checked first, and so is every other changed group
 * (neighbor graph, gene names, expression matrix, latent space, vector
 * bindings; see `mapping-groups.js`). Then the enabled set and defaults are
 * published, every view whose representation is disabled -- or that follows
 * a default that changed -- moves, and the other groups are published; any
 * failure restores the previous set, every moved view and every group.
 * Enabling a representation loads nothing.
 *
 * The manager emits `mapping:changed` with `{mapping, cause: 'apply', origin}`
 * after a changed mapping is applied. Publishing a dataset's mapping emits nothing: it
 * is one step of a larger publication, and the interface refreshes from the
 * dataset-publication path once the whole dataset is in place.
 *
 * A dataset is published before its gene list is read (`var-axis.js`
 * `listPublishedGenes`). A change waits for that list first
 * (`applyDataMapping`), so every change replaces, and rolls back to, an
 * installed gene list.
 *
 * @module state/managers/mapping-manager
 */

import {
  ANNDATA_KIND,
  DIMENSION_SLOTS,
  DataMappingError,
  compareCodePoints,
  compareEmbeddingRefs,
  slotDimension,
  validateDataMapping,
  vectorFieldKeys,
} from '../../../data/data-mapping.js';
import {
  MappingLoadError,
  defaultLog1pOf,
  log1pAsSaid,
  log1pOnceRead,
  log1pReadings,
  matrixLog1p,
  mappingLayoutDescriptor,
  modalityNames,
  modalityScope,
  obsmWidth,
  resolveCandidateRef,
  storedEmbeddingToShow,
} from '../../../data/data-mapping-candidates.js';
import { ownRef } from '../../../data/anndata/element-slots.js';
import { notices } from '../../../utils/notices.js';
import { unplacedCellsText } from '../../unplaced-cells-notice.js';
import { describeEmbeddingRef, describeLog1pSaid, layoutEmbeddingRef } from '../../../data/dataset-mapping.js';
import { representationComponentNames, representationName } from '../../../data/representation-names.js';
import { cellsSteady, trackCellWork } from '../../../data/open-cells-work.js';
import { sameJson } from '../../utils/same-json.js';
import { datasetKeyOf, isDatasetField } from '../../utils/field-identity.js';
import { awaitWithSignal, cancelled, isCancellation, throwIfAborted } from '../../../utils/abort.js';
import { STORED_SETTING } from '../../../data/expression-transform.js';
import { NO_DATASET_OPEN } from '../../../words/no-dataset.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';
import { ContractError } from '../../../utils/errors.js';
import { sayLosses } from './carried-choices.js';
import { untilGraphicsBack } from '../../../rendering/graphics-return.js';
import { beginViewsChange } from './views-change.js';

/** What `defaultLog1pOf` says of no catalog. */
const NO_DEFAULT_LOG1P = Object.freeze({ log1p: {}, refuted: [], shown: [], assumed: [], likeCounts: [] });

/** Nothing said of how the matrices are read (`getLog1pSaid`). */
const NOTHING_SAID = Object.freeze({});

/** The matrices `next` reads otherwise than `from` does, as said so (`Log1pSaid`). */
const saidOtherwise = (next, from) => Object.fromEntries([...new Set([...Object.keys(next), ...Object.keys(from)])]
  .filter(matrix => !sameJson(next[matrix] ?? null, from[matrix] ?? null))
  .sort(compareCodePoints).map(matrix => [matrix, next[matrix] ?? false]));

/** @typedef {import('../../../data/data-mapping-candidates.js').Log1pSaid} Log1pSaid */

/** Where the current mapping came from. */
export const MAPPING_ORIGINS = Object.freeze(['default', 'best_guess', 'session', 'user', 'notebook']);



function requireOrigin(origin) {
  if (!MAPPING_ORIGINS.includes(origin)) {
    throw new ContractError('mapping-origin', `Data mapping origin must be one of ${MAPPING_ORIGINS.join(', ')}.`);
  }
  return origin;
}

/**
 * Whether an error refuses one mapping choice (the AnnData adapter's load
 * check) rather than failing the transport.
 */
function isMappingLoadError(error) {
  return error instanceof MappingLoadError;
}

/**
 * The layout of every enabled reference and of every default, registering
 * AnnData layouts through the dimension manager's layout provider when none
 * plots them yet (metadata only).
 *
 * @param {Object} dimensionManager
 * @param {Object} mapping - A canonical DataMapping.
 * @returns {{enabled: string[], defaults: Map<number, string>}}
 */
function resolveMappingRepresentations(dimensionManager, mapping) {
  const enabled = mapping.embeddings.enabled.map(
    ref => dimensionManager.resolveRepresentation(ref)
  );
  const defaults = new Map();
  for (const slot of DIMENSION_SLOTS) {
    const ref = mapping.embeddings.defaults[slot];
    if (ref === null) continue;
    const layoutKey = dimensionManager.resolveRepresentation(ref);
    const dimension = slotDimension(slot);
    if (dimensionManager.getLayout(layoutKey).dimension !== dimension) {
      throw Object.assign(new RangeError(`The ${dimension}D default '${ref.key}' is not ${dimension}D.`), { code: 'mapping-default-dimension' });
    }
    defaults.set(dimension, layoutKey);
  }
  return { enabled, defaults };
}

function refsInclude(refs, ref) {
  return refs.some(candidate => compareEmbeddingRefs(candidate, ref) === 0);
}

export class DataStateMappingMethods {
  /**
   * Publish the data mapping a newly loaded dataset is shown with, or clear it
   * with `mapping: null` when no dataset is loaded: its enabled
   * representations and defaults go to the dimension manager, which must
   * already hold the dataset's layouts. Silent: see the module comment.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{
   *   mapping: Object|null,
   *   candidates: Object|null,
   *   origin: 'default'|'best_guess'
   * }} publication
   */
  publishDatasetMapping({ mapping, candidates, origin }) {
    // Each publication is another dataset (or none): a change asked of the
    // one before never lands on it (`applyDataMapping`).
    this._mappingPublication = (this._mappingPublication ?? 0) + 1;
    this._log1pSaid = NOTHING_SAID;
    // Its catalog is its own: a completion of the one before settles, adopting nothing (`beginMappingCompletion`).
    this._endMappingCompletion();
    // A dataset opens with its values as stored (its gene loader is the
    // matrix's own, `setVarFieldLoader`); one read again with other cells
    // gets its transform back with every other domain (`session/view-carry.js`).
    this._expressionTransform = STORED_SETTING;
    // Its matrices' cells' totals are its own (`expression-values.js`).
    this.resetCellTotals();
    if (mapping === null) {
      this.dataMapping = null;
      this._mappingCandidates = null;
      this._mappingOrigin = null;
      this._mappingPublicationOrigin = null;
      this._unusableEmbeddings = new Map();
      this._resetMappingGroups();
      this.tellUnplacedCells();
      return;
    }
    const canonical = Object.freeze(
      validateDataMapping(mapping, { label: 'Dataset data mapping' })
    );
    if (candidates !== null && candidates.kind !== ANNDATA_KIND) {
      throw new ContractError('mapping-catalog-kind', 'A data-mapping candidate catalog must be of kind "anndata".');
    }
    requireOrigin(origin);
    const dimensionManager = this.dimensionManager;
    if (dimensionManager === null) {
      throw Object.assign(new Error('A data mapping is published after its dimension manager.'), { code: 'mapping-before-dimension-manager' });
    }
    const { enabled, defaults } = resolveMappingRepresentations(dimensionManager, canonical);
    dimensionManager.setRepresentations(enabled, defaults);
    this.dataMapping = canonical;
    this._mappingCandidates = candidates;
    this._log1pSaid = Object.freeze(saidOtherwise(canonical.log1p, this._defaultLog1p(canonical.modality ?? null).log1p));
    this._mappingOrigin = origin;
    this._mappingPublicationOrigin = origin;
    this._unusableEmbeddings = new Map();
    this._resetMappingGroups();
    this.tellUnplacedCells();
  }

  /**
   * Say which cells an embedding does not place, once each, the first of
   * them named; views of it leave them out. Called when the dataset's
   * mapping is published (`publishDatasetMapping`): why a cell is left out
   * is told by its catalog, and what was counted of the opening's embedding
   * before waits for this (`DimensionManager.setUnplacedCellsListener`).
   *
   * @this {import('../core/data-state.js').DataState}
   */
  tellUnplacedCells() {
    const manager = this.dimensionManager;
    if (typeof manager?.setUnplacedCellsListener !== 'function') return;
    manager.setUnplacedCellsListener(({ layoutKey, label, count, names, added }) => {
      const layout = manager.getLayout(layoutKey);
      const key = layout.provenance?.key;
      const computed = typeof key === 'string' && this.isComputedArray('obsm', key);
      notices.info(unplacedCellsText({
        kind: 'layout', label, count, names, added, computed, modality: this.partialModalityOf(layout),
      }), { category: 'dimension' });
    });
  }

  /**
   * The modality whose array a layout plots, where it holds a part of the
   * open cells, and how many it is without: they have no row in it. Null for
   * an array of every cell. The vector notice asks it too (`view-manager.js`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{provenance: {key: string}|null}} layout
   * @returns {{name: string, without: number}|null}
   */
  partialModalityOf({ provenance }) {
    const candidates = this.getMappingCandidates();
    if (candidates === null || provenance === null) return null;
    const { modality } = ownRef({ slot: 'obsm', key: provenance.key }, modalityNames(candidates));
    const without = modality === null ? 0 : candidates.n_obs - candidates.modalities.find(item => item.name === modality).n_cells;
    return without > 0 ? { name: modality, without } : null;
  }

  /**
   * A new candidate catalog of the dataset shown, its choices the same: its
   * cells grown or cut in place (`app/open-cells-resize.js`: the same arrays,
   * listed at the cells open now, an `obsp` graph's shape the open count), or
   * the catalog completed after the first view with what the matrices'
   * values tell (whether each holds counts: `app/dataset/publication.js`
   * `completePublishedMapping`). The mapping in use and what was found
   * unusable stay; a choice made or restored is never changed by it. Where the
   * matrix mapped is now known to hold counts, or no longer is, the views
   * colored by its genes are drawn and described as such
   * (`redrawForCountsKnown`).
   *
   * One default follows what the values tell: how a matrix is read (log1p or
   * as stored), where nobody said it (`getLog1pSaid`), is what the
   * rule makes of its values from then on (`defaultLog1p`), as a person
   * setting Values would (`applyDataMapping`):
   * values that refute `uns['log1p']` are as stored, values that show a
   * log1p the file does not record are log1p, and so are those of which
   * neither says anything. A catalog that has not read the values (a
   * resize's, before it is completed) never sets it back. Resolves once that
   * change has settled (at once when there is none), so what waits for the
   * completion reads the mapping it leaves.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} candidates
   * @returns {Promise<void>}
   */
  adoptMappingCandidates(candidates) {
    if (this.dataMapping === null) return Promise.resolve();
    if (candidates === null || candidates.kind !== ANNDATA_KIND) {
      throw new ContractError('mapping-catalog-kind', 'A data-mapping candidate catalog must be of kind "anndata".');
    }
    // Not known is drawn as not counts, so only a matrix that starts or stops holding them is drawn again.
    const holdsCounts = () => this.mappingMatrixHoldsCounts(this.dataMapping) === true;
    const heldCounts = holdsCounts();
    this._mappingCandidates = candidates;
    if (holdsCounts() !== heldCounts) this.redrawForCountsKnown();
    const follows = this._followLog1pOfValues().catch(error => {
      if (!isCancellation(error)) console.warn('[DataState] The expression matrices could not be read as their values show:', error);
    });
    this.emit('mapping:choices-changed');
    return follows;
  }

  /**
   * Read the matrices nobody spoke of as the rule makes of their values. A
   * change of the mapping asked before this one is made first, and this one
   * then of the mapping it leaves.
   *
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  async _followLog1pOfValues() {
    for (;;) {
      const mapping = this.dataMapping;
      const said = this._log1pSaid;
      const scope = mapping === null ? null : modalityScope(this._mappingCandidates, mapping.modality ?? null)?.scope ?? null;
      if (scope === null) return;
      const log1p = log1pAsSaid(log1pOnceRead(mapping.log1p, scope), said);
      if (sameJson(log1p, mapping.log1p)) return;
      const { changed } = await this.applyDataMapping({ ...mapping, log1p }, { origin: this._mappingOrigin, followsValuesOf: { mapping, said } });
      if (changed) return;
    }
  }

  /**
   * What somebody said of how the matrices of the modality in use are read,
   * by matrix: chosen, or put back from a state where it was. Of the others
   * nobody did: they are read as the rule makes of the file
   * (`defaultLog1p`), and follow what their values tell once they are read
   * (`adoptMappingCandidates`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Readonly<Log1pSaid>}
   */
  getLog1pSaid() {
    return this._log1pSaid;
  }

  /**
   * What is said of the matrices of `modality` once `words` are: each in
   * place of what was said of its matrix before, null taking that back.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Record<string, {base: number|null}|false|null>} words
   * @param {string|null} modality
   * @returns {Log1pSaid}
   */
  log1pSaidWith(words, modality) {
    const before = modality === (this.dataMapping.modality ?? null) ? this._log1pSaid : NOTHING_SAID;
    return Object.fromEntries(Object.entries({ ...before, ...words }).filter(([, word]) => word !== null).sort(([a], [b]) => compareCodePoints(a, b)));
  }

  /**
   * How the matrices of `modality` are read (a mapping's `log1p`) with
   * `said` said of them: those nobody spoke of as they are read now where
   * that is so already, else as the rule makes of them (`defaultLog1p`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Log1pSaid} said
   * @param {string|null} modality
   * @returns {Record<string, {base: number|null}>}
   */
  log1pAsSaid(said, modality) {
    const known = this._defaultLog1p(modality).log1p;
    if (modality !== (this.dataMapping.modality ?? null)) return log1pAsSaid(known, said);
    const unsaid = { ...this.dataMapping.log1p };
    for (const matrix of Object.keys(this._log1pSaid)) {
      delete unsaid[matrix];
      if (known[matrix] !== undefined) unsaid[matrix] = known[matrix];
    }
    return log1pAsSaid(unsaid, said);
  }

  /**
   * `mapping` with `words` said of its modality's matrices, and all that is
   * then said of them (`log1pSaidWith`): what the panel's menus stage and
   * `mapping.set` applies.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} mapping
   * @param {Record<string, {base: number|null}|false|null>} words
   * @returns {{mapping: Object, said: Log1pSaid}}
   */
  withLog1pSaid(mapping, words) {
    const modality = mapping.modality ?? null;
    const said = this.log1pSaidWith(words, modality);
    return { mapping: { ...mapping, log1p: this.log1pAsSaid(said, modality) }, said };
  }

  /**
   * How the values of each matrix of `modality` are written with `said` said
   * of them (`log1pReadings`): what a computation takes them for, whoever or
   * whatever says it.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Log1pSaid} said
   * @param {string|null} modality
   */
  log1pReadings(said, modality) {
    return log1pReadings(this.getMappingCandidates(), { modality, said });
  }

  /** What the rule makes of the matrices of `modality`, as far as the catalog knows them (`defaultLog1pOf`). @private */
  _defaultLog1p(modality) {
    const candidates = this.getMappingCandidates();
    const scope = candidates === null ? null : modalityScope(candidates, modality)?.scope ?? null;
    return scope === null ? NO_DEFAULT_LOG1P : defaultLog1pOf(scope);
  }

  /**
   * What is said of the matrices `next` reads once it is the mapping in use:
   * what was said already, and what `next` reads otherwise than `asked`, the
   * mapping it was made of. Another modality's matrices are others: said is
   * what it reads otherwise than the rule makes of them.
   *
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _log1pSaidBy(next, asked) {
    const modality = next.modality ?? null;
    if ([asked, this.dataMapping].some(each => (each.modality ?? null) !== modality)) return saidOtherwise(next.log1p, this._defaultLog1p(modality).log1p);
    return this.log1pSaidWith(saidOtherwise(next.log1p, asked.log1p), modality);
  }

  /**
   * A completion of the catalog of the dataset shown starts
   * (`app/dataset/publication.js` `completePublishedMapping`): until it
   * settles, what a matrix's values tell (whether it holds counts, whether
   * they are log1p) is not known yet, and a reading
   * that depends on it waits (`whenMappingCompleted`). Its handle settles
   * it once, either way: `adopt(candidates)` adopts the completed catalog
   * (`adoptMappingCandidates`, with the mapping change its values call
   * for), `fail(error)` leaves the counts not known
   * and keeps why (`mappingCompletionFailure`). A completion started after
   * it, or another dataset published, takes its place: the handle then
   * settles its waiters and changes nothing.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{adopt: (candidates: Object) => void, fail: (error: unknown) => void}}
   */
  beginMappingCompletion() {
    this._endMappingCompletion();
    const completion = promiseWithResolvers();
    this._mappingCompletion = completion;
    const current = () => this._mappingCompletion === completion;
    const settle = () => {
      if (current()) this._mappingCompletion = null;
      completion.resolve();
    };
    return Object.freeze({
      adopt: candidates => {
        let follows = Promise.resolve();
        try {
          if (current()) follows = this.adoptMappingCandidates(candidates);
        } finally {
          void follows.finally(settle);
        }
      },
      fail: error => {
        if (current()) this._mappingCompletionFailure = { error };
        settle();
      },
    });
  }

  /**
   * Settle the completion under way, if any, and forget the last one's
   * failure: the catalog shown is another (`beginMappingCompletion`,
   * `publishDatasetMapping`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _endMappingCompletion() {
    const ending = this._mappingCompletion;
    this._mappingCompletion = null;
    this._mappingCompletionFailure = null;
    ending?.resolve();
  }

  /**
   * Whether a completion of the catalog shown is under way: what its matrices
   * hold is not known yet (`whenMappingCompleted`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {boolean}
   */
  mappingCompletes() {
    return this._mappingCompletion !== null;
  }

  /**
   * Once no completion of the catalog shown is under way: what it tells is
   * then the catalog's (each matrix's counts, or not known when it failed:
   * `mappingCompletionFailure`). At once when none is. Refused as closed
   * when another dataset is published meanwhile, so nothing goes on with
   * what a dataset no longer shown would have told.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<void>}
   */
  async whenMappingCompleted(signal = null) {
    const publication = this._mappingPublication;
    while (this._mappingCompletion !== null) {
      await awaitWithSignal(this._mappingCompletion.promise, signal);
      if (this._mappingPublication !== publication) throw cancelled('closed', 'Another dataset was opened while its matrices\' counts were read.');
    }
  }

  /**
   * Why the last completion of the catalog shown failed (`error`: what its
   * read ended with), or null: it succeeded, is under way, or was never
   * asked.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{error: unknown}|null}
   */
  mappingCompletionFailure() {
    return this._mappingCompletionFailure;
  }

  /**
   * Which of the arrays the catalog lists a computation made (mounted beside
   * the file's own): told after every mount (`app/compute/computed-data.js`).
   * The catalog lists both alike; what identifies the dataset itself (the
   * session fingerprint's cell order) is taken over what the file stores.
   *
   * An obs column a computation made is listed by the key the page lists it
   * under; it is never taken as the cells' totals the expression values are
   * normalized by, unless it is of the matrix a result made with it
   * (`expression-values.js` `libraryTotalCandidates`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{obs: Iterable<string>, obsm: Iterable<string>, obsp: Iterable<string>, vectors?: Iterable<string>, axes?: Iterable<[string, ReadonlyArray<string>]>}} arrays -
   *   `vectors`: those of `obsm` that are a vector field (`getVectorFieldKeys`); `axes`: what each column of an `obsm`
   *   array is, of those that are values of their own (`componentNamesOf`)
   */
  adoptComputedArrays({ obs, obsm, obsp, vectors = [], axes = [] }) {
    this._computedArrays = Object.freeze({ obs: new Set(obs), obsm: new Set(obsm), obsp: new Set(obsp), vectors: new Set(vectors), axes: new Map(axes) });
  }

  /**
   * The vector fields among the arrays of `obsm`, by key, each with the
   * embedding it is drawn over. Of what the file stores the name says it
   * (`velocity_umap` beside `X_umap`, `vectorFieldKeys`); of what a
   * computation made, the computation: a PCA written as `own_pca` is none.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Map<string, {field: string, basis: string, embeddingKey: string}>}
   */
  getVectorFieldKeys() {
    const fields = vectorFieldKeys((this.getMappingCandidates()?.obsm ?? []).map(item => item.key));
    for (const key of fields.keys()) if (this.isComputedArray('obsm', key) && !this._computedArrays.vectors.has(key)) fields.delete(key);
    return fields;
  }

  /**
   * Whether a computation made the array `key` of `slot` (`obs`, `obsm` or
   * `obsp`), not the file.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {'obs'|'obsm'|'obsp'} slot
   * @param {string} key
   * @returns {boolean}
   */
  isComputedArray(slot, key) {
    return this._computedArrays?.[slot]?.has(key) === true;
  }

  /**
   * Whether a computation made `field`, a field of the cells (a column of
   * its own, or of an embedding it made), not the file.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field
   * @returns {boolean}
   */
  isComputedField(field) {
    if (!isDatasetField(field)) return false;
    const element = field.obsm?.key ?? null;
    return element === null ? this.isComputedArray('obs', datasetKeyOf(field)) : this.isComputedArray('obsm', element);
  }

  /**
   * What the matrices' stored values decided of the default log1p, while the
   * mapping takes it (none otherwise): `refuted`, those read as stored
   * although the file records `uns['log1p']`, with what refutes it (the
   * largest value read and the cell total its log1p undone implies; `value`
   * null where the values show they are not log1p); `shown`, those read as
   * log1p by what their values show, not by the record; `assumed`, those
   * read as log1p though neither says it (`readingOfLog1p`); and `likeCounts`,
   * those taken for counts by first values that a log1p of small counts could
   * have too (`countsForSure`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{refuted: Array<{matrix: string, value: number|null, total: number|null}>, shown: Array<{matrix: string, base: number|null}>, assumed: ReadonlyArray<string>, likeCounts: ReadonlyArray<string>}}
   */
  getLog1pOfValues() {
    const { refuted, shown, assumed, likeCounts } = this.dataMapping === null ? NO_DEFAULT_LOG1P : this._defaultLog1p(this.dataMapping.modality ?? null);
    const unsaid = matrix => !Object.hasOwn(this._log1pSaid, matrix);
    return { refuted: refuted.filter(({ matrix }) => unsaid(matrix)), shown: shown.filter(({ matrix }) => unsaid(matrix)), assumed: assumed.filter(unsaid), likeCounts: likeCounts.filter(unsaid) };
  }

  /**
   * How the values of one matrix of the modality `mapping` reads are written,
   * and what says so (`matrixLog1p`): what a fold change of them undoes.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{mapping?: Object|null, expression?: string|null}} [of] - The mapping in use by default; `expression`: `X`,
   *   `raw` or `layer:<key>`, the matrix it maps by default
   * @returns {import('../../../data/data-mapping.js').Log1pReading}
   */
  getLog1pReading({ mapping = this.dataMapping, expression = mapping?.expression ?? null } = {}) {
    if (mapping === null || expression === null) return { log1p: null, by: null };
    const modality = mapping.modality ?? null;
    const said = modality === (this.dataMapping.modality ?? null) ? this._log1pSaid : NOTHING_SAID;
    return matrixLog1p(this.getMappingCandidates(), mapping, { modality, expression, said });
  }

  /**
   * @this {import('../core/data-state.js').DataState}
   * @returns {Object|null} The canonical DataMapping of the loaded dataset.
   */
  getDataMapping() {
    return this.dataMapping;
  }

  /**
   * The embedding the file stores that a view with nothing drawn offers to
   * show (`storedEmbeddingToShow`), or null: some embedding is on, or the
   * file stores none.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{key: string, columns: number[]}|null}
   */
  getStoredEmbeddingToShow() {
    const candidates = this.getMappingCandidates();
    if (candidates === null || this.dataMapping === null || this.dataMapping.embeddings.enabled.length > 0) return null;
    return storedEmbeddingToShow(candidates, { isComputed: key => this.isComputedArray('obsm', key) });
  }

  /**
   * @this {import('../core/data-state.js').DataState}
   * @returns {'default'|'best_guess'|'session'|'user'|null}
   */
  getDataMappingOrigin() {
    return this._mappingOrigin ?? null;
  }

  /**
   * What usage analytics may know about the loaded dataset's mapping: whether
   * it opened on its defaults or a best guess, how many embeddings it could
   * show, how many it enables, and how many vector-field bindings it draws.
   * Never a key name.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{origin: 'default'|'best_guess', embeddingCandidates: number, enabledRepresentations: number, vectorFields: number}|null}
   */
  getMappingAnalytics() {
    if (this.dataMapping === null) return null;
    const candidates = this.getMappingCandidates();
    const enabled = this.dataMapping.embeddings.enabled.length;
    const vectorKeys = candidates === null
      ? null
      : this.getVectorFieldKeys();
    const count = candidates !== null && this.canMapAnyEmbedding()
      ? candidates.obsm.filter(item => item.usable && !vectorKeys.has(item.key)).length
      : enabled;
    return {
      origin: this._mappingPublicationOrigin === 'best_guess' ? 'best_guess' : 'default',
      embeddingCandidates: Math.max(1, count),
      enabledRepresentations: enabled,
      vectorFields: this.dataMapping.vectorFields.length,
    };
  }

  /**
   * The short name of one representation, unique among the open dataset's
   * `obsm` arrays (`representationName`): what every menu, the Data mapping
   * checklist, the agents' reads and a figure's title call it.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{label: string, layoutKey: string, provenance: Object|null, width?: number}} layout
   * @returns {string}
   */
  representationNameOf(layout) {
    const arrays = this.getMappingCandidates()?.obsm?.map(entry => ({ key: entry.key, width: obsmWidth(entry) })) ?? [];
    return representationName(layout, { arrays });
  }

  /**
   * What the axes of one representation are, as a figure titles them: the
   * two values of a map of two values (`CD4`, `CD8a`), else its components
   * (`UMAP 1`: `representationComponentNames`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{label: string, dimension: number, provenance: {key: string, columns: readonly number[]|null}|null}} layout
   * @returns {string[]}
   */
  componentNamesOf(layout) {
    const named = this._computedArrays?.axes.get(layout.provenance?.key);
    return named === undefined ? representationComponentNames(layout) : (layout.provenance.columns ?? named.map((_, column) => column)).map(column => named[column]);
  }

  /**
   * The AnnData candidate catalog of the loaded dataset, or null when none
   * is loaded.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Object|null}
   */
  getMappingCandidates() {
    return this._mappingCandidates ?? null;
  }

  /**
   * The groups the current mapping took from the best guess and still shows:
   * embedding slots (`'embeddings.2d'`), for a file without `X` the
   * `'expression'` matrix chosen in its place, the matrices' `'log1p'`
   * (`defaultLog1p`) and the `'highlyVariable'` column, each until
   * it is changed.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {string[]}
   */
  getGuessedMappingGroups() {
    const candidates = this.getMappingCandidates();
    if (candidates === null || this.dataMapping === null) return [];
    return candidates.guessed.filter(group => {
      // Said of the matrix in use, it is no guess.
      if (group === 'log1p') return !Object.hasOwn(this._log1pSaid, this.dataMapping.expression ?? '');
      if (group === 'expression' || group === 'highlyVariable') {
        return sameJson(this.dataMapping[group], candidates.defaults[group]);
      }
      const slot = group.replace(/^embeddings\./, '');
      return (
        DIMENSION_SLOTS.includes(slot) &&
        sameJson(
          this.dataMapping.embeddings.defaults[slot],
          candidates.defaults.embeddings.defaults[slot]
        )
      );
    });
  }

  /**
   * Why the dataset reads genes from `raw` rather than `X`
   * (`defaultExpression`: `raw-more-genes`, `x-scaled`), while the mapping
   * still reads the default matrix; null otherwise.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {string|null}
   */
  getExpressionReason() {
    const candidates = this.getMappingCandidates();
    if (candidates === null || this.dataMapping === null) return null;
    return sameJson(this.dataMapping.expression, candidates.defaults.expression) ? (candidates.expressionReason ?? null) : null;
  }

  /**
   * Whether this dataset's source can plot any `obsm` array on request, so
   * any array can be enabled as a representation.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {boolean}
   */
  canMapAnyEmbedding() {
    return this.dimensionManager?.hasLayoutProvider?.() === true;
  }

  /**
   * Why an embedding key cannot be plotted this session, or null.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} key - An obsm key.
   * @returns {string|null}
   */
  getEmbeddingUnusableReason(key) {
    return this._unusableEmbeddings?.get(key) ?? null;
  }

  /**
   * The enabled representations, in the order every picker lists them: by
   * dimension, highest first; within a dimension its default first, then the
   * mapping's order.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Array<{
   *   layoutKey: string,
   *   dimension: number,
   *   name: string,
   *   label: string,
   *   ref: {key: string, columns: number[]}|null,
   *   isDefault: boolean
   * }>}
   */
  getEnabledRepresentations() {
    const dimensionManager = this.dimensionManager;
    if (dimensionManager === null) return [];
    // A synthetic (benchmark) scene enables layouts without a data mapping;
    // its representations have no embedding reference.
    const mapped = (this.dataMapping ?? null) !== null;
    return dimensionManager.getEnabledLayoutKeys()
      .map((layoutKey, order) => {
        const layout = dimensionManager.getLayout(layoutKey);
        return {
          layoutKey,
          dimension: layout.dimension,
          name: this.representationNameOf(layout),
          label: layout.label,
          ref: mapped ? layoutEmbeddingRef(dimensionManager, layoutKey) : null,
          isDefault: dimensionManager.getDefaultLayout(layout.dimension) === layoutKey,
          order,
        };
      })
      .sort((left, right) => (
        right.dimension - left.dimension ||
        Number(right.isDefault) - Number(left.isDefault) ||
        left.order - right.order
      ))
      .map(({ order, ...representation }) => Object.freeze(representation));
  }

  /**
   * Every embedding the mapper can enable, enabled or not: every `obsm` array
   * (unusable ones with their reason) with every column selection that is
   * enabled now. An array with none enabled is offered at all of its columns
   * when it is 1 to 3 wide (an embedding), and at its first two, in 2D, when
   * it is wider: a matrix of components or latent dimensions (`X_pca`, a
   * 3,136-column latent space) is not an embedding, and its first two columns
   * are how it is conventionally plotted (PC1 against PC2). Offered as 3D at
   * its first three, every such matrix read as a 3D embedding beside the
   * file's real 2D UMAP. Embeddings are listed before wider arrays. A wide
   * array can be enabled at any further selection of 1 to 3 columns.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Array<{
   *   ref: {key: string, columns: number[]|null},
   *   name: string,
   *   dimension: number|null,
   *   width: number|null,
   *   enabled: boolean,
   *   isDefault: boolean,
   *   usable: boolean,
   *   reason: string|null
   * }>}
   */
  getRepresentationChoices() {
    const mapping = this.dataMapping;
    const dimensionManager = this.dimensionManager;
    if (mapping === null || dimensionManager === null) return [];
    const enabledRefs = mapping.embeddings.enabled;
    const defaults = DIMENSION_SLOTS.map(slot => mapping.embeddings.defaults[slot])
      .filter(ref => ref !== null);
    const choice = (ref, extra) => {
      const loadReason = this.getEmbeddingUnusableReason(ref.key);
      return Object.freeze({
        ref,
        enabled: refsInclude(enabledRefs, ref),
        isDefault: refsInclude(defaults, ref),
        ...extra,
        ...(loadReason !== null ? { usable: false, reason: loadReason } : {}),
      });
    };
    const candidates = this.getMappingCandidates();
    if (candidates === null || !this.canMapAnyEmbedding()) {
      return enabledRefs.map(ref => {
        const layout = dimensionManager.getLayout(dimensionManager.resolveRepresentation(ref));
        return choice(ref, {
          name: this.representationNameOf(layout),
          dimension: layout.dimension,
          width: null,
          usable: true,
          reason: null,
        });
      });
    }
    const choices = [];
    const wideChoices = [];
    const vectorKeys = this.getVectorFieldKeys();
    for (const item of candidates.obsm) {
      if (vectorKeys.has(item.key)) continue;
      const width = item.usable ? obsmWidth(item) : null;
      if (!item.usable) {
        choices.push(choice({ key: item.key, columns: null }, {
          name: this.representationNameOf({ layoutKey: item.key, label: item.key, provenance: null }),
          dimension: null,
          width: null,
          usable: false,
          reason: item.reason,
        }));
        continue;
      }
      const selections = enabledRefs.filter(ref => ref.key === item.key);
      const shown = selections.length > 0
        ? selections
        : [{ key: item.key, columns: Array.from({ length: width > 3 ? 2 : width }, (_, index) => index) }];
      for (const ref of shown) {
        (width > 3 ? wideChoices : choices).push(choice(ref, {
          name: this.representationNameOf({
            layoutKey: item.key,
            label: item.key,
            provenance: { key: item.key, columns: ref.columns },
            width,
          }),
          dimension: ref.columns.length,
          width,
          usable: true,
          reason: null,
        }));
      }
    }
    return [...choices, ...wideChoices];
  }

  /**
   * The embedding reference of the representation a view shows; null for a
   * live view that shows none.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @returns {{key: string, columns: number[]}|null}
   */
  getViewEmbeddingRef(viewId) {
    const layoutKey = this.getViewLayoutKey(viewId);
    return layoutKey === null ? null : layoutEmbeddingRef(this.dimensionManager, layoutKey);
  }

  /**
   * What one view shows, for its badge and its Compare-views row.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @returns {{dimension: number, name: string, label: string, layoutKey: string, isDefault: boolean}|null}
   *   Null while no dataset layout is published for the view, and while the
   *   live view shows none.
   */
  describeViewEmbedding(viewId) {
    const dimensionManager = this.dimensionManager;
    if (dimensionManager === null || !dimensionManager.viewLayouts?.has(viewId)) return null;
    const layoutKey = dimensionManager.getViewLayout(viewId);
    if (layoutKey === null) return null;
    const layout = dimensionManager.getLayout(layoutKey);
    return {
      dimension: layout.dimension,
      name: this.representationNameOf(layout),
      label: layout.label,
      layoutKey,
      isDefault: dimensionManager.getDefaultLayout(layout.dimension) === layoutKey,
    };
  }

  /**
   * Show one enabled embedding in a view. An AnnData array that fails its
   * load-time check is marked unusable for the session and the view keeps
   * what it showed.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @param {{key: string, columns: number[]}} ref
   * @param {{signal?: AbortSignal|null}} [how] - What stops the change (`setViewRepresentation`)
   * @returns {Promise<string>} The layout key now shown.
   */
  async setViewEmbeddingRef(viewId, ref, { signal = null } = {}) {
    try {
      return await this.setViewEmbedding(viewId, ref, { signal });
    } catch (error) {
      if (isMappingLoadError(error)) this._unusableEmbeddings.set(error.key, error.reason);
      throw error;
    }
  }

  /**
   * Why the loaded dataset cannot show one embedding, as a clause ("this
   * dataset does not have", "this dataset cannot plot (NaN at cell 17)"), or
   * null when it can. A layout it names is registered on demand (metadata
   * only); nothing is loaded.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{key: string, columns: number[]}} ref
   * @returns {string|null}
   */
  describeEmbeddingRefusal(ref) {
    const candidates = this.getMappingCandidates();
    if (ref.columns !== null && candidates !== null) {
      if (!candidates.obsm.some(item => item.key === ref.key)) {
        return 'this dataset does not have';
      }
      const resolved = resolveCandidateRef(candidates, ref, ref.columns.length);
      if (!resolved.ok) return `this dataset cannot plot (${resolved.reason})`;
    }
    try {
      this.dimensionManager.resolveRepresentation(ref);
    } catch (error) {
      if (error?.code === 'layout-columns-unplottable') return 'this dataset does not have';
      throw error;
    }
    const unusable = this.getEmbeddingUnusableReason(ref.key);
    return unusable === null ? null : `this dataset cannot plot (${unusable})`;
  }

  /**
   * Explain why one mapping cannot be applied to the loaded dataset, or return
   * null when it can: it must be one `validateDataMapping` accepts, every
   * group this viewer cannot change must equal the current mapping, and every
   * enabled embedding must be one this dataset can plot. Layouts the
   * embeddings name are registered (metadata only); nothing is loaded.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} next - A DataMapping.
   * @returns {string|null}
   */
  describeDataMappingRefusal(next) {
    const current = this.dataMapping;
    if (current === null) return NO_DATASET_OPEN;
    // What the validator refuses is refused here first, so a mapping this
    // accepts is one `previewRepresentationMoves` and Apply accept too.
    try {
      validateDataMapping(next, { label: 'This data mapping' });
    } catch (error) {
      if (!(error instanceof DataMappingError)) throw error;
      return error.message;
    }
    const groupRefusal = this.describeMappingGroupRefusal(current, next);
    if (groupRefusal !== null) return groupRefusal;
    for (const ref of next.embeddings.enabled) {
      if (refsInclude(current.embeddings.enabled, ref)) continue;
      const refusal = this.describeEmbeddingRefusal(ref);
      // One sentence, as a group's: the clause says what of it this dataset lacks.
      if (refusal !== null) return `This mapping enables ${describeEmbeddingRef(ref)}, which ${refusal}.`;
    }
    for (const slot of DIMENSION_SLOTS) {
      const ref = next.embeddings.defaults[slot];
      if (ref === null) continue;
      const layoutKey = this.dimensionManager.resolveRepresentation(ref);
      if (this.dimensionManager.getLayout(layoutKey).dimension !== slotDimension(slot)) {
        return `The ${slot.toUpperCase()} default ${ref.key} is not ${slot.toUpperCase()}.`;
      }
    }
    return null;
  }

  /**
   * Where each view goes when `next` replaces the current representations,
   * the one rule for every change of them (a person's, a session's, an
   * agent's, a notebook's push, a computed embedding landing or leaving):
   * a view whose representation is disabled moves to its dimension's new
   * default (its first enabled representation when the mapping names no
   * default), else to the dataset's opening representation; a view that
   * follows its dimension's default moves with it. Other views stay.
   *
   * A live view that shows no layout (`from` null) moves to `next`'s
   * opening representation when it names one, else stays. When `next`
   * names none for a view whose layout leaves, the live view moves to no
   * layout (`to` null) and every kept view is retired (`to` null): they
   * need a layout.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{enabled: string[], defaults: Map<number, string>}} next
   * @returns {Array<{viewId: string, from: string|null, to: string|null, followsDefault: boolean}>}
   */
  planRepresentationMoves(next) {
    const dimensionManager = this.dimensionManager;
    const openingFor = dimension => next.defaults.get(dimension)
      ?? next.enabled.find(key => dimensionManager.getLayout(key).dimension === dimension)
      ?? null;
    // What the dataset opens on with these defaults; none when `next` names no default.
    const datasetOpening = next.defaults.get(dimensionManager.getDefaultDimension(next.defaults)) ?? null;
    const moves = [];
    for (const viewId of this.viewContexts.keys()) {
      const from = dimensionManager.getViewLayout(viewId);
      if (from === null) {
        if (datasetOpening !== null) moves.push({ viewId, from, to: datasetOpening, followsDefault: true });
        continue;
      }
      const dimension = dimensionManager.getLayout(from).dimension;
      if (!next.enabled.includes(from)) {
        const to = openingFor(dimension) ?? datasetOpening;
        moves.push({ viewId, from, to, followsDefault: true });
        continue;
      }
      if (!this.viewFollowsDefault(viewId)) continue;
      const to = next.defaults.get(dimension) ?? null;
      if (to !== null && to !== from) {
        moves.push({ viewId, from, to, followsDefault: true });
      }
    }
    return moves;
  }

  /**
   * How many views applying `next` would switch to another representation
   * (see `planRepresentationMoves`). Layouts it names are registered
   * (metadata only); nothing is loaded.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} next - A DataMapping that `describeDataMappingRefusal` accepts.
   * @returns {number} Views moved, a view taken to no layout and each kept
   *   view retired included
   */
  previewRepresentationMoves(next) {
    const canonical = validateDataMapping(next, { label: 'Previewed data mapping' });
    return this.planRepresentationMoves(
      resolveMappingRepresentations(this.dimensionManager, canonical)
    ).length;
  }

  /**
   * Apply a data mapping to the loaded dataset as one transaction.
   *
   * Every layout a view must move to is loaded and checked, and every other
   * changed group staged (`mapping-groups.js`), before anything is published
   * (enabling alone loads nothing); then the enabled set and defaults are
   * published, the views move (see `planRepresentationMoves`) and the other
   * groups are committed under the new mapping, which what they redraw reads.
   * A failure restores the previous mapping, set, every view already moved
   * and every committed group; `mapping:changed` tells only a change that
   * holds.
   *
   * The transaction belongs to the dataset it was asked of. Once another
   * dataset (or none) is published, at any await, it stops with the
   * a `superseded` cancellation (`utils/abort.js`): nothing more is published, and nothing is rolled back,
   * because everything it would restore belonged to the dataset that is gone,
   * and writing it now would land in the one that replaced it. It is work on
   * the open cells: it starts after a change of them under way (a
   * progressive opening's step), on the cells open then, and holds the next
   * one until it ends.
   *
   * Normalized expression values of a matrix whose cells' totals are not
   * kept read them while staging, asked for as heavy work by `heavy` (the
   * action's `ctx.heavy`; a person acting saw the price on the panel).
   * `expression`: the Expression values the new matrix is shown in, asked
   * with it (a restore's, put back with the mapping), else the ones asked
   * now: a matrix is summed only for the values it ends up shown in.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} next - A DataMapping of the loaded dataset's kind.
   * @param {{origin: 'session'|'user'|'notebook', heavy?: ((estimate: Object) => Promise<void>)|null,
   *   expression?: import('../../../data/expression-transform.js').ExpressionTransform,
   *   signal?: AbortSignal|null, log1pSaid?: Log1pSaid, followsValuesOf?: {mapping: Object, said: Log1pSaid}|null}} options -
   *   `signal`: the action's or the history move's
   *   Stop: every wait and read ends with it, nothing is published once it
   *   aborts, and a commit under way is rolled back; `log1pSaid`: what is said
   *   of the matrices with it (`getLog1pSaid`), all of it, so that a word that
   *   agrees with how they are read already is one too; by default what was
   *   said, and what `next` reads otherwise than the mapping in use;
   *   `followsValuesOf`: the mapping `next` only reads as its matrices' values
   *   show, and what was said of them (`_followLog1pOfValues`), nothing being
   *   changed once either is another
   * @returns {Promise<{changed: boolean, dropped: import('./carried-choices.js').DroppedChoice[], closed: number}>} Whether
   *   anything changed, what was chosen for genes that the change could not keep, and how many analysis results it
   *   closed: said in one line, unless `origin` is `session` (a state put back, whose own filters, colors and results follow)
   */
  async applyDataMapping(next, { origin, heavy = null, expression = undefined, signal = null, log1pSaid = undefined, followsValuesOf = null }) {
    requireOrigin(origin);
    const canonical = validateDataMapping(next, { label: 'Requested data mapping' });
    const asked = this.dataMapping;
    // The dataset it was asked of: one published meanwhile supersedes it.
    const publication = this._mappingPublication;
    const requirePublished = () => {
      if (this._mappingPublication !== publication) throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
    };
    // The gene list shown is installed first (`var-axis.js`): a change
    // replaces, and rolls back to, an installed list. A gene list that could
    // not be read can still be replaced by another one.
    await awaitWithSignal(this.whenGenesListed().catch(error => {
      if (error !== this.getGeneListFailure()) throw error;
    }), signal);
    requirePublished();
    const refusal = this.describeDataMappingRefusal(canonical);
    if (refusal !== null) throw Object.assign(new RangeError(refusal), { code: 'data-mapping-refused' });
    // A matrix said to be as stored is not in the mapping, which was refused above for the others.
    const stored = Object.fromEntries(Object.entries(log1pSaid ?? {}).filter(([, word]) => word === false));
    const unknown = Object.keys(stored).length === 0 ? null : this.describeMappingChoiceRefusal('log1p', stored, canonical);
    if (unknown !== null) throw Object.assign(new RangeError(`This mapping reads ${describeLog1pSaid(stored)}, which ${unknown}.`), { code: 'data-mapping-refused' });

    // A change reads what the cells open now hold (positions, a gene list,
    // a graph): it is work on the open cells (`data/open-cells-work.js`). It
    // starts once no change of the open cells is under way (a progressive
    // opening's step, which supersedes the loads of the cells before it),
    // and the next one waits for it to end.
    for (;;) {
      while (this._mappingChangeLock) {
        await awaitWithSignal(this._mappingChangeLock, signal);
      }
      const steady = cellsSteady();
      if (steady === null) break;
      await awaitWithSignal(steady, signal);
    }
    requirePublished();
    throwIfAborted(signal);
    // From here no change of the open cells commits until this one ends:
    // the generation names the dataset and the cells it reads.
    const generation = this.getDatasetGeneration();
    const requireCurrent = () => {
      if (this.getDatasetGeneration() !== generation) throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
    };
    const { promise: lock, resolve: unlock } = promiseWithResolvers();
    this._mappingChangeLock = lock;
    // What is said of the matrices once it is made. The others are read as they are now: their values may have been read since it was asked.
    const said = followsValuesOf !== null ? this._log1pSaid : Object.freeze(log1pSaid ?? this._log1pSaidBy(canonical, asked));
    return trackCellWork(this._applyLockedDataMapping(
      followsValuesOf !== null ? canonical : { ...canonical, log1p: this.log1pAsSaid(said, canonical.modality ?? null) },
      origin, requireCurrent, unlock, { heavy, expression, signal, said, followsValuesOf },
    ));
  }

  /**
   * The steps of `applyDataMapping`, holding its lock (released by `unlock`
   * when they end).
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  async _applyLockedDataMapping(canonical, origin, requireCurrent, unlock, { heavy, expression, signal, said, followsValuesOf }) {
    // Stopped: nothing more is read or published (a commit under way is rolled back below).
    const requireLive = () => {
      requireCurrent();
      throwIfAborted(signal);
    };
    const releases = [];
    try {
      const dimensionManager = this.dimensionManager;
      const current = this.dataMapping;
      const currentSaid = this._log1pSaid;
      if (followsValuesOf !== null && (current !== followsValuesOf.mapping || currentSaid !== followsValuesOf.said)) return { changed: false, dropped: [] };
      const currentOrigin = this._mappingOrigin;
      const embeddingsChanged = !sameJson(canonical.embeddings, current.embeddings);

      const previous = {
        enabled: [...dimensionManager.getEnabledLayoutKeys()],
        defaults: new Map(
          dimensionManager.getAvailableDimensions()
            .map(dimension => [dimension, dimensionManager.getDefaultLayout(dimension)])
            .filter(([, layoutKey]) => layoutKey !== null)
        ),
      };
      const planned = resolveMappingRepresentations(dimensionManager, canonical);
      const moves = this.planRepresentationMoves(planned);

      // Stage: every layout a view moves to is pinned and loaded first.
      for (const layoutKey of new Set(moves.map(move => move.to).filter(to => to !== null))) {
        releases.push(dimensionManager.pinLayout(layoutKey));
        try {
          await awaitWithSignal(dimensionManager.getPositions(layoutKey), signal);
        } catch (error) {
          requireCurrent();
          if (isMappingLoadError(error)) {
            this._unusableEmbeddings.set(error.key, error.reason);
          }
          throw error;
        }
        requireCurrent();
      }

      // Stage every other changed group (mapping-groups.js): their data is
      // loaded and checked before anything is published.
      const groups = await this._stageMappingGroups(current, canonical, { requireCurrent: requireLive, heavy, expression, signal });
      throwIfAborted(signal);
      if (!embeddingsChanged && !groups.changed) {
        if (sameJson(said, currentSaid)) return { changed: false, dropped: [] };
        // The matrices are read as they were, and somebody says so now, or no more: what names whose word it is follows.
        this._log1pSaid = said;
        this.emit('mapping:changed', { mapping: current, cause: 'apply', origin });
        return { changed: true, dropped: [] };
      }

      // Commit: publish the representations, then move the views, then the
      // other groups. A view leaving a disabled layout moves while that
      // layout is still drawn, so the new set is published before the moves
      // and restored after them on failure.
      // A move to no layout (nothing left the views could show) goes last,
      // once everything that can fail has: the kept views are retired (the
      // step's `views` value holds them, for Undo) and the live view shows
      // no layout.
      // The plot's graphics may be reset while it reads or between two steps:
      // each step begins with them here.
      await untilGraphicsBack(signal);
      requireLive();
      // From here until the last group is in, a view is of both mappings.
      releases.push(beginViewsChange());
      const moved = [];
      let closed = 0;
      const emptied = moves.some(move => move.to === null);
      dimensionManager.setRepresentations(planned.enabled, planned.defaults);
      try {
        for (const move of moves) {
          if (move.to === null) continue;
          const followed = this.viewFollowsDefault(move.viewId);
          await this.setViewRepresentation(move.viewId, move.to, {
            followsDefault: move.followsDefault,
            signal,
          });
          moved.push({ ...move, followed });
          requireLive();
        }
        // The groups recolor the views and refresh what reads the genes, by
        // the mapping they belong to (gray for zero, the legend's raw counts).
        this.dataMapping = Object.freeze(canonical);
        this._mappingOrigin = origin;
        this._log1pSaid = said;
        closed = await groups.commit();
        // Stopped as the last group committed: put back like any failure.
        throwIfAborted(signal);
        if (emptied) await this.clearViewRepresentation('live');
      } catch (error) {
        requireCurrent();
        // The groups are put back under the mapping they belong to.
        this.dataMapping = current;
        this._mappingOrigin = currentOrigin;
        this._log1pSaid = currentSaid;
        const restoreErrors = await groups.rollback();
        try {
          await untilGraphicsBack();
          dimensionManager.setRepresentations(previous.enabled, previous.defaults);
        } catch (restoreError) {
          restoreErrors.push(restoreError);
        }
        for (const move of moved.reverse()) {
          try {
            if (move.from === null) {
              await this.clearViewRepresentation(move.viewId);
            } else {
              await this.setViewRepresentation(move.viewId, move.from, {
                followsDefault: move.followed,
              });
            }
          } catch (restoreError) {
            restoreErrors.push(restoreError);
          }
        }
        if (restoreErrors.length > 0) {
          throw new AggregateError(
            [error, ...restoreErrors],
            'Applying the data mapping failed and the previous mapping could not be fully restored.'
          );
        }
        throw error;
      }

      this.emit('mapping:changed', { mapping: this.dataMapping, cause: 'apply', origin });
      this.emit('representations:changed', { enabled: this.getEnabledRepresentations() });
      if (origin !== 'session') sayLosses(groups.dropped, closed);
      return { changed: true, dropped: groups.dropped, closed };
    } finally {
      for (const release of releases) release();
      unlock();
      this._mappingChangeLock = null;
    }
  }

}

/**
 * The layout provider of an AnnData catalog, for the dimension manager: any
 * usable `obsm` array, read at the columns a reference names.
 *
 * @param {Object} candidates
 * @returns {(ref: {key: string, columns: number[]}) => Object}
 */
export function createMappingLayoutProvider(candidates) {
  return ref => mappingLayoutDescriptor(candidates, ref, ref.columns.length);
}
