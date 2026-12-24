/**
 * @fileoverview Replacing the var axis of a loaded dataset: the gene list a
 * data mapping names (`geneNames`, `expression`; `mapping-groups.js`).
 *
 * The obs axis, highlights, selections, obs filters and colors belong to
 * cells and are untouched. Per view, only what is tied to genes changes:
 * - a view keeps the gene it is colored by and every gene it filters by, with
 *   what was chosen for them (`carried-choices.js`). On the same var axis
 *   (other gene names, or `X` and a layer) a gene is the same column, so it is
 *   found by position and keeps its place whatever it is now called; on
 *   another axis (to or from `raw`) it is found by name. Its values are read
 *   before anything changes (from the new matrix, or carried over when the
 *   matrix is the same);
 * - when another modality is mapped, a gene in use stays the gene it is, shown
 *   beside the new modality's under its own modality's name (`rna:CD3E`,
 *   `modality-features.js`), and so does what a person's copy is a copy of;
 * - a copy the person made of a gene shows its gene's values
 *   (`field/loading.js`), so it is kept with its choices wherever its gene is
 *   on the new list, by the gene's name: that is what the copy names;
 * - a gene that is not on the new list, and a filter or color range in other
 *   units, are dropped, and the change says of which gene (`dropped`): each
 *   view's visible cells are always those of the filters it lists;
 * - every other gene is unloaded: the new list loads on demand.
 *
 * `getVarAxisGeneration()` counts replacements; anything computed from gene values
 * belongs to the generation it was computed in.
 *
 * A dataset is published before its gene list (`beginGeneListing`): the first
 * view never waits for gene names. Its gene list is pending until
 * `listPublishedGenes` -- run right after the first view -- has read the
 * names its mapping names the genes by (the var index unless a var column
 * was chosen) and installed the list. Everything that lists or names genes
 * shows that they are loading (`areGenesPending`) and updates on
 * `genes:listed`; everything that needs them (a session, an export, a
 * mapping change) waits (`whenGenesListed`).
 *
 * @module state/managers/var-axis
 */

import { FieldSource } from '../../utils/field-constants.js';
import { datasetKeyOf, fieldIdentity, isDatasetField, isModalityFeature, sourceKeyOf } from '../../utils/field-identity.js';
import { getFieldRegistry } from '../../utils/field-registry.js';
import { carriedGeneChoices, droppedChoice } from './carried-choices.js';
import { hasRangeFilter } from './filter-manager.js';
import { shownLoaderParts } from './expression-values.js';
import { datasetFieldCount, genesRead, noteGeneRead } from './field/genes-read.js';
import { noteCellsRead } from '../../../data/column-forms.js';
import { loadGeneList } from '../../../data/data-loaders.js';
import { cellsSteady, trackCellWork } from '../../../data/open-cells-work.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { cancelled, isCancellation } from '../../../utils/abort.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * Each gene field of a replaced gene list, any view's, to its gene's field on
 * the list that replaced it (`locateVarField`): a choice made on the old list
 * follows its gene to the new one.
 * @type {WeakMap<object, object>}
 */
const varFieldSuccessors = new WeakMap();

/**
 * Where the gene of `field`, a field of any view's gene list, is on `fields`,
 * the list of the view in focus; -1 when no view lists the field. Every view
 * holds field objects of its own (`_cloneVarData`): a gene of the matrix is at
 * one position in all of them, and a copy the person made is found by its id,
 * since a view takes the copies made in another as it is focused.
 */
function positionInFocus(state, fields, field) {
  const own = fields.indexOf(field);
  if (own >= 0) return own;
  for (const context of state.viewContexts.values()) {
    const position = context.varData?.fields.indexOf(field) ?? -1;
    if (position < 0) continue;
    return field._isUserDefined === true
      ? fields.findIndex(each => each._userDefinedId === field._userDefinedId)
      : position;
  }
  return -1;
}

function requireLoader(loader) {
  if (typeof loader !== 'function') {
    throw new ContractError('gene-axis-loader', 'A var axis requires its field loader.');
  }
  return loader;
}

export class DataStateVarAxisMethods {
  /**
   * Begin the gene list of a dataset just published (`hasGenes`), or say a
   * published dataset (or none) has no gene list to wait for. Called where
   * the dataset is published, with an empty var inventory: a listing of an
   * earlier dataset still under way is superseded (its waiters reject), and
   * the new one is pending until `listPublishedGenes` installs it.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {boolean} hasGenes
   */
  beginGeneListing(hasGenes) {
    const previous = this._geneListing ?? null;
    if (previous !== null && previous.state === 'pending') {
      previous.state = 'superseded';
      previous.reject(cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.'));
    }
    if (hasGenes !== true) {
      this._geneListing = null;
      return;
    }
    const { promise, resolve, reject } = promiseWithResolvers();
    // A failure is reported where it happens; waiting is optional.
    promise.catch(() => {});
    this._geneListing = { promise, resolve, reject, state: 'pending', failure: null, started: false };
  }

  /**
   * Whether the published dataset's gene names are still being read: its
   * gene list is empty until they are (`listPublishedGenes`).
   * @this {import('../core/data-state.js').DataState}
   * @returns {boolean}
   */
  areGenesPending() {
    return this._geneListing?.state === 'pending';
  }

  /**
   * Why the published dataset's gene list could not be read, or null.
   * @this {import('../core/data-state.js').DataState}
   * @returns {Error|null}
   */
  getGeneListFailure() {
    return this._geneListing?.failure ?? null;
  }

  /**
   * Resolves once the published dataset's gene list is installed (at once
   * when it is, or when the dataset has none); rejects with its failure, or
   * when the dataset is replaced first.
   * @this {import('../core/data-state.js').DataState}
   * @returns {Promise<void>}
   */
  whenGenesListed() {
    const listing = this._geneListing ?? null;
    if (listing === null || listing.state === 'listed') return Promise.resolve();
    return listing.promise;
  }

  /**
   * Read and install the gene list of the published dataset, once: the list
   * is read, checked against the gene count the identity published and
   * installed, and `genes:listed` is emitted (with `{failure}` when it
   * fails). It is work on the open cells
   * (`data/open-cells-work.js`): a change of the open cells waits for it,
   * and it waits for one under way. Resolves when installed (or superseded
   * by another dataset); rejects with the failure, which stays readable
   * (`getGeneListFailure`).
   *
   * A read stopped under it is no failure (`utils/abort.js`): the listing
   * stops, its waiters and its caller are handed the cancellation, and
   * nothing is listed, failed or emitted. Only the end of what the listing
   * belongs to stops its read while it is current (the page left, the
   * application torn down): a newer dataset supersedes the listing before
   * the reader of the one it replaced is closed
   * (`DataSourceManager.finalizeDatasetSelection`), and a change of the open
   * cells waits for it.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Promise<void>}
   */
  async listPublishedGenes() {
    const listing = this._geneListing ?? null;
    if (listing === null || listing.state !== 'pending' || listing.started) return this.whenGenesListed();
    listing.started = true;
    const current = () => this._geneListing === listing && listing.state === 'pending';
    const steady = cellsSteady();
    if (steady !== null) await steady;
    if (!current()) return undefined;
    const runtime = this._requireMappingRuntime();
    const expected = this.describeMappingVarCount({ ...this.dataMapping });
    const work = loadGeneList(`${runtime.getBaseUrl()}var`, {});
    trackCellWork(work);
    try {
      const geneList = await work;
      if (!current()) return undefined;
      if (geneList.n_points !== this.pointCount || geneList.fields.length !== expected) {
        throw Object.assign(new Error(
          `The gene list read has ${formatCountOf(geneList.fields.length, 'gene')} of ` +
          `${formatCountOf(geneList.n_points, 'cell')}; the dataset opened with ` +
          `${formatCountOf(expected, 'gene')} of ${formatCountOf(this.pointCount, 'cell')}.`
        ), { code: 'gene-list-shape' });
      }
      this._installListedGenes(geneList);
    } catch (error) {
      if (!current()) return undefined;
      if (isCancellation(error)) {
        listing.state = 'stopped';
        listing.reject(error);
        throw error;
      }
      listing.state = 'failed';
      listing.failure = error instanceof Error ? error : Object.assign(new Error(String(error)), { code: 'gene-list-failed' });
      listing.reject(listing.failure);
      this.emit('genes:listed', { failure: listing.failure });
      throw listing.failure;
    }
    listing.state = 'listed';
    listing.resolve();
    this.emit('genes:listed', { failure: null });
    return undefined;
  }

  /**
   * Install the read gene list of the published dataset. Nothing was
   * colored by a gene, renamed or restored while it was pending: no view
   * changes.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _installListedGenes(geneList) {
    this.initVarData(geneList);
    this.applyFieldOverlays();
    for (const viewId of this.viewContexts.keys()) {
      if (viewId === this.activeViewId) continue;
      this.viewContexts.get(viewId).varData = this._cloneVarData(this.varData);
    }
    getFieldRegistry().invalidate();
  }

  /**
   * Where the gene of `field` is on the gene list in use, in the view in
   * focus: `field`'s own position, also when it is a field of another open
   * view (the focus moved since it was taken), or -- when the list it was read
   * from was replaced since (a data mapping applied, by a person or because
   * the values refuted a default) -- the position of the same gene on the list
   * in use, found as a colored view's gene is (by position on the same var
   * axis, by name on another). -1 when the list in use has no such gene.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field - A gene field of an open view's list or of one it replaced
   * @returns {number}
   */
  locateVarField(field) {
    const fields = this.varData?.fields ?? [];
    for (let current = field; current !== undefined; current = varFieldSuccessors.get(current)) {
      const index = positionInFocus(this, fields, current);
      if (index >= 0) return index;
    }
    return -1;
  }

  /**
   * How many times the var axis was replaced since the dataset was published.
   * @this {import('../core/data-state.js').DataState}
   * @returns {number}
   */
  getVarAxisGeneration() {
    return this._varAxisGeneration ?? 0;
  }

  /**
   * The number of genes on the gene list in use (user-defined copies are not
   * counted).
   * @this {import('../core/data-state.js').DataState}
   * @returns {number}
   */
  getVarAxisGeneCount() {
    // The same count a session fingerprint's varCount records.
    return datasetFieldCount(this.varData?.fields ?? []);
  }

  /**
   * Each view's genes in use: the one it is colored by and every one it
   * filters by, with the view, the gene's name in the file (`geneNameOf`),
   * its field, where the field is, and the id of a copy the person made
   * (null for a gene of the file).
   * @this {import('../core/data-state.js').DataState}
   */
  _genesInUse() {
    const genes = [];
    for (const viewId of this.viewContexts.keys()) {
      const view = viewId === this.activeViewId ? this : this.viewContexts.get(viewId);
      const coloredBy = view.activeFieldSource === 'var' ? view.activeVarFieldIndex : -1;
      for (const { field, index: position } of genesRead(view.varData)) {
        const colored = position === coloredBy;
        if (!colored && !hasRangeFilter(field)) continue;
        genes.push({ viewId, field, key: sourceKeyOf(field), position, colored, copy: field._isUserDefined === true ? field._userDefinedId : null });
      }
    }
    return genes;
  }

  /**
   * Read everything a new var axis needs before it replaces the current one,
   * and return the steps that publish it and restore the current one.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{
   *   geneList: Object,
   *   varFieldLoader: Function|null,
   *   sameAxis: boolean,
   *   sameMatrix: boolean,
   *   transform: {normalize: boolean, log1p: boolean},
   *   lineage: Object|null,
   *   unitsChanged?: boolean,
   *   mapping?: Object,
   *   asked?: import('../../../data/expression-transform.js').ExpressionTransform,
   *   heavy?: ((estimate: Object) => Promise<void>)|null,
   *   again?: ReadonlyArray<string>
   * }} axis - The checked new gene list (`loadGeneList`) and its matrix's
   *   own loader; whether it is the same var axis (gene `i` is the same
   *   column), and whether its values are those of the current matrix. Its
   *   genes are shown in `transform` (`expression-values.js`
   *   `shownVarLoader`; `lineage`: the matrix's cells' totals,
   *   `matrixLineage`, null with no matrix); `unitsChanged`: the
   *   values are in other units than now (another transform, counts and
   *   log values), so a gene's color range and filter are dropped rather
   *   than carried. `mapping`, `asked`: the data mapping and the Expression
   *   values shown from here on (the ones shown now by default), by which a
   *   feature of another modality in use (`modality-features.js`) is read
   *   again where its own values change, and kept as it is where they do
   *   not; `heavy`: asks before its matrix's cells are summed for it;
   *   `again`: the modalities whose features are read again all the same,
   *   their matrix made anew.
   * @returns {Promise<{dropped: import('./carried-choices.js').DroppedChoice[], commit: () => void, rollback: () => void}>}
   */
  async stageVarAxisReplacement({
    geneList, varFieldLoader, sameAxis, sameMatrix, transform, lineage, unitsChanged = false,
    mapping = this.dataMapping, asked = this.getExpressionTransform(), heavy = null, again = [],
  }) {
    if (!Array.isArray(geneList?.fields)) {
      throw new ContractError('gene-axis-list', 'A var axis requires its gene list.');
    }
    // An empty gene list (no expression matrix) has nothing to load.
    const loader = geneList.fields.length === 0 && varFieldLoader === null
      ? null
      : this.shownVarLoader(requireLoader(varFieldLoader), transform, { lineage });
    if (sameMatrix && !sameAxis) {
      throw new ContractError('gene-axis-twice', 'One matrix has one var axis.');
    }
    const newIndexByKey = new Map(geneList.fields.map((field, index) => [field.key, index]));
    const geneCount = this.getVarAxisGeneCount();
    // Where a gene in use is on the new list, or undefined: no gene of one modality is one of another, whatever its name.
    const sameModality = (mapping?.modality ?? null) === (this.dataMapping?.modality ?? null);
    const resolve = gene => {
      if (!sameModality) return undefined;
      if (sameAxis && gene.position < geneCount && gene.copy === null) {
        return gene.position < geneList.fields.length ? gene.position : undefined;
      }
      return newIndexByKey.get(gene.key);
    };

    // Per view, what it is recolored by, and each gene it keeps with its
    // choices; per gene, what no view could keep. The values of every gene
    // kept are read now: with the same matrix, the view's own field already
    // holds them.
    const read = new Map();
    const staged = new Map();
    const lost = new Map();
    const plan = new Map([...this.viewContexts.keys()].map(viewId => [viewId, { color: 'keep', index: -1, copy: null, carried: [], filtered: false }]));
    const drop = (gene, what, why) => {
      const id = gene.copy ?? `gene ${gene.key}`;
      if (!lost.has(id)) lost.set(id, { gene: gene.field.key, lost: new Set(), why });
      for (const each of what) lost.get(id).lost.add(each);
    };
    const inUse = this._genesInUse();
    const copied = this._userDefinedFields.getAllFieldsForSource(FieldSource.VAR)
      .filter(field => !isModalityFeature(field) && typeof field._sourceField?.sourceKey === 'string');
    const left = await this.featuresLeft([...inUse.map(gene => gene.key), ...copied.map(field => field._sourceField.sourceKey)], mapping);
    for (const gene of inUse) {
      const { viewId, key, field, colored } = gene;
      const step = plan.get(viewId);
      const filtered = hasRangeFilter(field);
      step.filtered ||= filtered;
      const feature = this.featureOf(field) ?? left.get(key) ?? null;
      const copy = gene.copy ?? feature?._userDefinedId ?? null;
      if (feature !== null) {
        const after = await this._featureValuesAfter(feature, field, { mapping, asked, heavy, again });
        if (after === null) {
          if (colored) step.color = 'clear';
          drop(gene, [...(colored ? ['coloring'] : []), ...(filtered ? ['filter'] : [])], 'not-listed');
          continue;
        }
        const { values, changed } = after;
        if (!staged.has(copy)) staged.set(copy, { values, copies: new Set([copy]) });
        if (colored) Object.assign(step, { color: 'gene', index: null, copy });
        const { choices, lost: unkept } = carriedGeneChoices(field, values, { unitsChanged: changed });
        if (unkept.length > 0) drop(gene, unkept, 'values');
        if (colored || !unkept.includes('filter')) step.carried.push({ index: null, copy, choices });
        continue;
      }
      const index = resolve(gene);
      if (colored) Object.assign(step, index === undefined ? { color: 'clear' } : { color: 'gene', index, copy });
      if (index === undefined) {
        drop(gene, [...(colored ? ['coloring'] : []), ...(filtered ? ['filter'] : [])], 'not-listed');
        continue;
      }
      if (!colored && unitsChanged) {
        drop(gene, ['filter'], 'values');
        continue;
      }
      let values = read.get(index);
      if (values === undefined) {
        values = sameMatrix && field.loaded === true && field.values instanceof Float32Array
          ? field.values
          : (await loader(geneList.fields[index], { signal: null }))?.values;
        if (!(values instanceof Float32Array) || values.length !== this.pointCount) {
          throw Object.assign(new Error(`Gene "${key}" did not load one value per cell.`), { code: 'gene-values-length' });
        }
        read.set(index, values);
      }
      const { choices, lost: unkept } = carriedGeneChoices(field, values, { unitsChanged });
      if (unkept.length > 0) drop(gene, unkept, 'values');
      // A gene only filtered by is kept for its filter.
      if (!colored && unkept.includes('filter')) continue;
      if (!staged.has(index)) staged.set(index, { values, copies: new Set() });
      if (copy !== null) staged.get(index).copies.add(copy);
      step.carried.push({ index, copy, choices });
    }
    const dropped = Object.freeze([...lost.values()].map(({ gene, lost: what, why }) => droppedChoice(gene, what, why)));

    const previous = {
      varData: this.varData,
      descriptors: this._varFieldDescriptors,
      loader: this.varFieldLoader,
      cache: new Map(this._varFieldDataCache),
      generation: this.getVarAxisGeneration(),
      listing: this._geneListing ?? null,
      sources: new Map(copied.map(field => [field._userDefinedId, field._sourceField])),
      views: new Map([...this.viewContexts.keys()].map(viewId => {
        const view = viewId === this.activeViewId ? this : this.viewContexts.get(viewId);
        return [viewId, {
          varData: view.varData,
          activeFieldSource: view.activeFieldSource,
          activeFieldIndex: view.activeFieldIndex,
          activeVarFieldIndex: view.activeVarFieldIndex,
        }];
      })),
    };

    // What a person's copies are copies of, by the name it has beside the modality mapped.
    const renameSources = (sources, nameOf) => {
      for (const [id, source] of sources) {
        const name = nameOf(source);
        if (name !== undefined) this._userDefinedFields.updateField(id, { sourceField: { ...source, sourceKey: name } });
      }
    };
    return {
      dropped,
      commit: () => {
        renameSources(previous.sources, source => left.get(source.sourceKey)?.key);
        this._publishVarAxis({ geneList, loader, staged, plan });
        // A gene chosen on the replaced list and still being read (a choice
        // under way, for the view in focus or another) follows its gene to
        // this one, found as a gene in use is.
        const published = this.varData.fields;
        const publishedOwn = new Map(published.flatMap((field, index) => (isDatasetField(field) ? [] : [[fieldIdentity(field), index]])));
        for (const { varData } of previous.views.values()) {
          (varData?.fields ?? []).forEach((field, position) => {
            const feature = isDatasetField(field) ? left.get(datasetKeyOf(field)) ?? null : field;
            const index = feature === null
              ? resolve({ position, field, key: datasetKeyOf(field), copy: null })
              : publishedOwn.get(fieldIdentity(feature));
            if (index !== undefined && published[index] !== undefined) varFieldSuccessors.set(field, published[index]);
          });
        }
        this._varAxisGeneration = previous.generation + 1;
        // A gene list that could not be read is replaced by this one.
        if (previous.listing?.state === 'failed') this._geneListing = null;
        this.emit('var-axis:changed', { generation: this._varAxisGeneration });
      },
      rollback: () => {
        renameSources(previous.sources, source => source.sourceKey);
        this.setVarFieldLoader(previous.loader);
        this._varFieldDescriptors = previous.descriptors;
        this.varData = previous.varData;
        this._varFieldDataCache.clear();
        for (const [key, value] of previous.cache) this._varFieldDataCache.set(key, value);
        this._restoreViewsVarState(previous.views);
        this._varAxisGeneration = previous.generation;
        this._geneListing = previous.listing;
        this.emit('var-axis:changed', { generation: previous.generation });
      },
    };
  }

  /**
   * The values of a feature of another modality in use, as the data mapping
   * `mapping` and the Expression values `asked` show them: those `shown` (the
   * feature's field, or a copy of it) holds where they stay the same, else
   * read now (after asking for its matrix's cells' totals as heavy work where
   * it is normalized by totals not kept) or of a modality of `again`.
   * `changed`: whether they are of another matrix or in other values than are
   * shown now. Null when the matrix shown then does not hold the feature.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  async _featureValuesAfter(field, shown, { mapping, asked, heavy, again }) {
    const { modality, sourceKey } = field._sourceField;
    const reading = this.featureReading(await this.featureList(modality, mapping, asked), sourceKey, asked);
    if (reading === null) return null;
    const changed = reading.loader !== this.featureLoaderNow(field);
    if (!changed && !again.includes(modality) && shown.loaded === true && shown.values instanceof Float32Array) return { values: shown.values, changed };
    const { base, lineage } = shownLoaderParts(reading.loader) ?? {};
    if (reading.transform.normalize) await this.cellTotalsForChange({ base, lineage, heavy });
    const read = await reading.loader(reading.descriptor, { signal: null });
    if (!(read?.values instanceof Float32Array) || read.values.length !== this.pointCount) {
      throw Object.assign(new Error(`"${field.key}" did not load one value per cell.`), { code: 'gene-values-length' });
    }
    return { values: noteCellsRead(read.values, read.geneSample?.cells ?? this.pointCount), changed };
  }

  /**
   * Publish a staged var axis to the state and every view, as `plan` says
   * (`stageVarAxisReplacement`): per view, whether it is colored by a gene of
   * the new list (`gene`, at `index`, or the copy of it whose id is `copy`),
   * no more by one (`clear`) or as it was (`keep`), the genes it keeps with
   * their choices, and whether a gene filtered its cells. `staged`: the values
   * of each gene kept, by its place, with the copies of it that show them.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _publishVarAxis({ geneList, loader, staged, plan }) {
    this.setVarFieldLoader(loader);
    this.initVarData(geneList);
    // The copies the person made follow the genes of the list: from here a copy kept has its place there.
    this._injectUserDefinedFieldsForSource(FieldSource.VAR);
    const { fields } = this.varData;
    const placeOf = ({ index, copy }) => (copy === null ? index : fields.findIndex(field => field._userDefinedId === copy));
    for (const step of plan.values()) {
      step.index = placeOf(step);
      for (const kept of step.carried) kept.index = placeOf(kept);
    }
    // By a gene's place, with its copies; by its id a feature of another modality, no gene of the list.
    for (const [index, { values, copies }] of staged) {
      for (const place of [...(typeof index === 'number' ? [index] : []), ...[...copies].map(copy => placeOf({ index, copy }))]) {
        noteGeneRead(this, place);
        const field = fields[place];
        field.values = values;
        field.loaded = true;
        this._varFieldDataCache.set(fieldIdentity(field), { values });
      }
    }
    // The focused view's selection points into the new list before anything
    // reads it.
    const focusedStep = plan.get(this.activeViewId);
    this.activeVarFieldIndex = focusedStep.index;
    if (focusedStep.color === 'clear') this.activeFieldSource = null;
    // Renames, deletions and user-defined genes are keyed by name; they are
    // applied to the new list exactly as to a published one.
    this.applyFieldOverlays();
    this._applyVarAxisToViews(plan);
  }

  /**
   * Give every view the new list and the choices it keeps, then recolor each
   * view colored by a gene and show, in each view a gene filters, the cells
   * its filters keep now. The focused view changes in place; any other view is
   * focused in turn (the same switch a person makes), and focus returns at the
   * end.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _applyVarAxisToViews(plan) {
    const focused = this.activeViewId;
    const keepChoices = (fields, carried) => {
      for (const { index, choices } of carried) {
        const field = fields[index];
        for (const [name, value] of Object.entries(choices)) field[name] = value !== null && typeof value === 'object' ? { ...value } : value;
        // Its statistics: a filter hides cells, and is listed and saved, by them.
        this.ensureContinuousMetadata(field);
      }
    };
    for (const [viewId, step] of plan) {
      if (viewId === focused) continue;
      const context = this.viewContexts.get(viewId);
      context.varData = this._cloneVarData(this.varData);
      keepChoices(context.varData.fields, step.carried);
      // Its gene is gone (it is recolored below) or it is not colored by a
      // gene: no position on the new list is its own.
      if (step.color === 'clear') context.activeFieldSource = null;
      context.activeVarFieldIndex = step.index;
    }
    keepChoices(this.varData.fields, plan.get(focused).carried);
    // Each of these publishes the visibility of the view in focus too.
    const show = step => {
      if (step.color === 'gene') this.setActiveVarField(step.index);
      else if (step.color === 'clear') this.clearActiveField();
      else if (step.filtered) this.computeGlobalVisibility();
      else this._syncActiveContext();
    };
    show(plan.get(focused));
    for (const [viewId, step] of plan) {
      if (viewId === focused || (step.color === 'keep' && !step.filtered)) continue;
      this.setActiveView(viewId);
      show(step);
    }
    if (this.activeViewId !== focused) this.setActiveView(focused);
    getFieldRegistry().invalidate();
  }

  /**
   * Put back every view's var state as it was before a replacement, and
   * recolor the views that were colored by a gene.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _restoreViewsVarState(views) {
    const focused = this.activeViewId;
    for (const [viewId, saved] of views) {
      if (viewId === focused) continue;
      const context = this.viewContexts.get(viewId);
      context.varData = saved.varData;
      context.activeFieldSource = saved.activeFieldSource;
      context.activeFieldIndex = saved.activeFieldIndex;
      context.activeVarFieldIndex = saved.activeVarFieldIndex;
    }
    const recolor = () => {
      if (this.activeFieldSource === 'var' && this.activeVarFieldIndex >= 0) {
        this.setActiveVarField(this.activeVarFieldIndex);
      } else if (this.activeFieldSource === 'obs' && this.activeFieldIndex >= 0) {
        this.setActiveField(this.activeFieldIndex);
      } else {
        this.clearActiveField();
      }
    };
    const own = views.get(focused);
    this.varData = own.varData;
    this.activeFieldSource = own.activeFieldSource;
    this.activeFieldIndex = own.activeFieldIndex;
    this.activeVarFieldIndex = own.activeVarFieldIndex;
    recolor();
    for (const viewId of views.keys()) {
      if (viewId === focused) continue;
      this.setActiveView(viewId);
      recolor();
    }
    if (this.activeViewId !== focused) this.setActiveView(focused);
    getFieldRegistry().invalidate();
  }
}
