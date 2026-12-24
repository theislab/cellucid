/**
 * @fileoverview View context and snapshot management helpers for DataState.
 *
 * Split out of `view-manager.js` to keep modules below the refactoring size
 * limit while preserving behavior and performance characteristics.
 *
 * @module state/managers/view-context-core
 */

import { FieldSource } from '../../utils/field-constants.js';
import { collectViewFilters } from './filter-manager.js';
import { saysOnlyTheName } from '../../utils/category-visibility-text.js';
import { showFieldAs } from '../../utils/field-names.js';
import { getFieldRegistry } from '../../utils/field-registry.js';
import {
  markSnapshotPublishedColors,
  publishInkColoring,
  recordViewerTransparency,
  transparencyEpoch,
} from './per-cell-array-ownership.js';
import { carryFieldCountMemos, carryFilterCounts } from './field/summary.js';
import { carryOverlayRevisions } from './field/overlay-internals.js';
import { carryCheckedFields } from './field/field-checks.js';
import { genesRead } from './field/genes-read.js';
import { requirePointTransparency } from '../../../rendering/alpha-visibility.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * Validate a kept view's point attributes and adopt them by reference.
 *
 * `colors` is the kept view's own array, which the viewer just published for
 * the snapshot by reference (it is frozen from here on), and `transparency`
 * is the source view's current array: the new context shares it until either
 * view's next visibility write, which copies first (see
 * per-cell-array-ownership.js). Centroid arrays are a few bytes per category
 * and are written in place, so they are copied.
 */
function adoptSnapshotPointAttributes(config, pointCount, ownTransparency) {
  if (
    config === null ||
    typeof config !== 'object' ||
    Array.isArray(config)
  ) {
    throw new ContractError('view-context-attributes',
      'Snapshot context attributes require one configuration object.'
    );
  }
  if (
    !(config.colors instanceof Uint8Array) ||
    config.colors.length !== pointCount * 4
  ) {
    throw new ContractError('view-context-colors',
      'Snapshot context colors must be an exact dataset-length Uint8 RGBA array.'
    );
  }
  if (
    config.transparency !== ownTransparency
    || !(ownTransparency instanceof Uint8Array)
    || ownTransparency.length !== pointCount
  ) {
    // The focused view's own transparency holds only 0 and 1 by construction
    // (every write is a visibility computation); anything else is proven.
    requirePointTransparency(
      config.transparency,
      pointCount,
      'Snapshot context transparency'
    );
  }

  const hasCentroidPositions = config.centroidPositions !== null;
  const hasCentroidColors = config.centroidColors !== null;
  if (hasCentroidPositions !== hasCentroidColors) {
    throw new ContractError('view-context-centroids-paired',
      'Snapshot context centroid positions and colors must be published together.'
    );
  }
  let centroidPositions = null;
  let centroidColors = null;
  if (hasCentroidPositions) {
    if (
      !(config.centroidPositions instanceof Float32Array) ||
      config.centroidPositions.length % 3 !== 0
    ) {
      throw new ContractError('view-context-centroid-positions',
        'Snapshot context centroids must contain complete Float32 XYZ triples.'
      );
    }
    const centroidCount = config.centroidPositions.length / 3;
    if (
      !(config.centroidColors instanceof Uint8Array) ||
      config.centroidColors.length !== centroidCount * 4
    ) {
      throw new ContractError('view-context-centroid-colors',
        'Snapshot context centroid colors must contain one Uint8 RGBA value per centroid.'
      );
    }
    for (
      let index = 0;
      index < config.centroidPositions.length;
      index += 1
    ) {
      if (!Number.isFinite(config.centroidPositions[index])) {
        throw Object.assign(new RangeError(
          `Snapshot context centroid position ${index} must be finite.`
        ), { code: 'view-context-centroid-finite' });
      }
    }
    centroidPositions = new Float32Array(config.centroidPositions);
    centroidColors = new Uint8Array(config.centroidColors);
  }
  markSnapshotPublishedColors(config.colors);
  return {
    colors: config.colors,
    transparency: config.transparency,
    centroidPositions,
    centroidColors,
  };
}

function exactTypedArrayEqual(left, right) {
  if (
    !ArrayBuffer.isView(left) ||
    !ArrayBuffer.isView(right) ||
    left?.constructor !== right?.constructor ||
    left.length !== right.length
  ) {
    return left === right;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * What a view shows, beside its name: the coloring field and the first filter.
 * A filter its name says already is left out: a view split off for its organ
 * is "Kidney", and "organ: showing only Kidney" would say it again.
 */
function composeViewLabel(field, filters, name) {
  const firstFilter = filters?.find(line => !saysOnlyTheName(line, name)) ?? null;
  const labelParts = [];
  const filterText = firstFilter && !/No filters active/i.test(firstFilter) ? firstFilter : null;
  // A filter of the colored field names it already ("cell_type: hiding B1 cells"): the field is
  // not said twice ("cell_type • cell_type: hiding …" would repeat it).
  // A gene's filter names it with its units ("Ins1 · log1p(norm.): 1 – 2", `geneValueLabel`).
  if (field && field.key && !(filterText !== null && (filterText.startsWith(`${field.key}:`) || filterText.startsWith(`${field.key} · `)))) labelParts.push(field.key);
  if (filterText !== null) labelParts.push(filterText);
  // The name's own white space at an end is no part of the sentence.
  const label = labelParts.join(' • ').trim() || 'All cells';
  return {
    label,
    fieldKey: field ? field.key : null,
    fieldKind: field ? field.kind : null,
    filtersText: filters || []
  };
}

/** The name a view was given (`view.rename`), or null. */
const nameOfView = (viewer, viewId) => viewer?.getViewName?.(String(viewId)) ?? null;

function publishViewLabel(viewer, viewId, { label, fieldKey, fieldKind, filtersText }) {
  if (viewId === 'live') {
    if (typeof viewer.setLiveViewLabel === 'function') viewer.setLiveViewLabel(label);
  } else if (typeof viewer.updateSnapshotAttributes === 'function') {
    viewer.updateSnapshotAttributes(viewId, { label, fieldKey, fieldKind, meta: { filtersText } });
  }
}

function activeFieldOfContext(ctx) {
  if (ctx.activeFieldSource === FieldSource.OBS) {
    return ctx.obsData?.fields?.[ctx.activeFieldIndex] ?? null;
  }
  if (ctx.activeFieldSource === FieldSource.VAR) {
    return ctx.varData?.fields?.[ctx.activeVarFieldIndex] ?? null;
  }
  return null;
}

function sameFieldIdentity(candidate, renamed) {
  if (candidate === null || typeof candidate !== 'object') return false;
  if (renamed._isUserDefined === true) {
    return candidate._isUserDefined === true
      && candidate._userDefinedId === renamed._userDefinedId;
  }
  if (candidate._isUserDefined === true) return false;
  const originalOf = (field) => (
    Object.hasOwn(field, '_originalKey') ? field._originalKey : field.key
  );
  return originalOf(candidate) === originalOf(renamed);
}

export const viewContextCoreMethods = {
  /** @this {import('../core/data-state.js').DataState} */
  _removeLabelsForView(viewId) {
    if (!this.labelLayer) return;
    const target = String(viewId ?? this.activeViewId ?? 'live');
    const nodes = Array.from(this.labelLayer.querySelectorAll(`[data-view-id="${target}"]`));
    nodes.forEach((node) => node.remove());
  },

  /** @this {import('../core/data-state.js').DataState} */
  _cloneFieldState(field) {
    if (!field) return null;
    const clone = { ...field };
    // Shared, because none is ever written in place (a change makes a new
    // one): category colors and visibility (`category-state.js`), the
    // category list and its originals (`renameCategory`, `_applyCategoryOverlay`)
    // and the centroid tables and their records (`_syncCentroidCategoryLabels`).
    // Codes and values are replaced, not written. What is written in place
    // below is copied.
    if (field._continuousStats) clone._continuousStats = { ...field._continuousStats };
    if (field._continuousFilter) clone._continuousFilter = { ...field._continuousFilter };
    if (field._continuousColorRange) clone._continuousColorRange = { ...field._continuousColorRange };
    if (field._positiveStats) clone._positiveStats = { ...field._positiveStats };
    if (field._useFilterColorRange != null) clone._useFilterColorRange = field._useFilterColorRange;
    if (field._useLogScale != null) clone._useLogScale = field._useLogScale;
    if (field._zeroGray != null) clone._zeroGray = field._zeroGray;
    if (field._smallGroupsOnTop != null) clone._smallGroupsOnTop = field._smallGroupsOnTop;
    if (field._filterEnabled != null) clone._filterEnabled = field._filterEnabled;
    if (field._categoryFilterEnabled != null) clone._categoryFilterEnabled = field._categoryFilterEnabled;
    if (field._missingVisible != null) clone._missingVisible = field._missingVisible;
    if (field._outlierFilterEnabled != null) clone._outlierFilterEnabled = field._outlierFilterEnabled;
    if (field._outlierThreshold != null) clone._outlierThreshold = field._outlierThreshold;
    if (field._categoryCounts) {
      // Copy the whole count record: every array (total/available/visible)
      // and every scalar total. A partial copy would leave `available` behind and the
      // Active filters row of a view would read "N / 0 cells" after a view switch.
      clone._categoryCounts = Object.fromEntries(
        Object.entries(field._categoryCounts).map(([key, value]) => [
          key,
          Array.isArray(value) ? [...value] : value
        ])
      );
    }
    clone._loadingPromise = null;
    // A kept view's first counts are the ones its source just answered.
    if (field.kind === 'category') carryFieldCountMemos(this, field, clone);
    return clone;
  },

  /** @this {import('../core/data-state.js').DataState} */
  _cloneObsData(obsData) {
    if (!obsData) return null;
    const fields = (obsData.fields || []).map((f) => this._cloneFieldState(f));
    carryOverlayRevisions(obsData.fields, fields);
    const clone = { ...obsData, fields };
    carryFilterCounts(obsData, clone);
    return clone;
  },

  /** @this {import('../core/data-state.js').DataState} */
  _cloneVarData(varData) {
    if (!varData) return null;
    // A gene not read is one bare object in every view (`field/genes-read.js`).
    const read = genesRead(varData);
    const fields = (varData.fields || []).slice();
    for (const { field, index } of read) fields[index] = this._cloneFieldState(field);
    carryOverlayRevisions(varData.fields, fields);
    carryCheckedFields(varData.fields, fields);
    return { ...varData, fields };
  },

  /** @this {import('../core/data-state.js').DataState} */
  _buildContextFromCurrent(id, { cloneArrays = true } = {}) {
    const ctx = {
      id: String(id),
      obsData: this._cloneObsData(this.obsData),
      varData: this._cloneVarData(this.varData),
      activeFieldIndex: this.activeFieldIndex,
      activeVarFieldIndex: this.activeVarFieldIndex,
      activeFieldSource: this.activeFieldSource,
      // A new context shows its dimension's default until a representation
      // is chosen for it.
      followsDefault: true
    };

    const wrap = (arr) => {
      if (!arr) return null;
      return cloneArrays ? arr.slice() : arr;
    };
    ctx.colorsArray = wrap(this.colorsArray);
    ctx.categoryTransparency = wrap(this.categoryTransparency);
    ctx.cellVisibilityMask = wrap(this.cellVisibilityMask);
    ctx.centroidPositions = wrap(this.centroidPositions);
    ctx.centroidColors = wrap(this.centroidColors);
    ctx.centroidLabels = this.centroidLabels ? [...this.centroidLabels] : [];
    ctx.filteredCount = this.filteredCount
      ? { ...this.filteredCount }
      : { shown: this.pointCount, total: this.pointCount };
    return ctx;
  },

  /**
   * A new context with the field state of `source`.
   *
   * The per-cell arrays (colors, transparency, cell mask) are shared, not
   * copied: whichever view writes one next copies it first
   * (per-cell-array-ownership.js), so
   * a kept view costs no per-cell bytes until it actually diverges. The
   * centroid arrays are a few bytes per category and are written in place, so
   * they are copied.
   * @this {import('../core/data-state.js').DataState}
   */
  _cloneViewContext(source, id) {
    if (
      source === null ||
      typeof source !== 'object' ||
      Array.isArray(source) ||
      typeof source.id !== 'string' ||
      source.id.length === 0 ||
      source.id.trim() !== source.id
    ) {
      throw new ContractError('view-context-source',
        'View-context cloning requires one exact published source context.'
      );
    }
    const exactBuffer = (value, Type, copy) => {
      if (value === null || value === undefined) return null;
      if (!(value instanceof Type)) {
        throw new ContractError('view-context-buffer-type',
          `View "${source.id}" contains a non-${Type.name} context buffer.`
        );
      }
      return copy ? new Type(value) : value;
    };
    return {
      id,
      obsData: this._cloneObsData(source.obsData),
      varData: this._cloneVarData(source.varData),
      activeFieldIndex: source.activeFieldIndex,
      activeVarFieldIndex: source.activeVarFieldIndex,
      activeFieldSource: source.activeFieldSource,
      // The representation itself is the dimension manager's (copyViewLayout);
      // whether it was chosen or followed is the view's.
      followsDefault: source.followsDefault === true,
      colorsArray: exactBuffer(source.colorsArray, Uint8Array, false),
      categoryTransparency: exactBuffer(source.categoryTransparency, Uint8Array, false),
      cellVisibilityMask: exactBuffer(source.cellVisibilityMask, Uint8Array, false),
      centroidPositions: exactBuffer(source.centroidPositions, Float32Array, true),
      centroidColors: exactBuffer(source.centroidColors, Uint8Array, true),
      centroidLabels: Array.isArray(source.centroidLabels)
        ? source.centroidLabels.map(label => (
            label === null || label === undefined
              ? label
              : { ...label }
          ))
        : [],
      filteredCount: source.filteredCount
        ? { ...source.filteredCount }
        : { shown: this.pointCount, total: this.pointCount },
    };
  },

  /**
   * Point the active view's context at the current state.
   *
   * The active context shares the state's per-cell arrays and its field
   * inventories instead of copying them: this runs after every coloring,
   * filtering and centroid change. A copy of four per-cell arrays each time
   * is hundreds of megabytes of transient memory while a large dataset
   * loads, and a copy of every field object costs milliseconds on every
   * gene pick on a dataset of thousands of genes. A context needs arrays and field objects of its own
   * only once its view stops being active, and `setActiveView` hands the
   * outgoing ones to it at exactly that point; no other view ever holds them.
   * @this {import('../core/data-state.js').DataState}
   */
  _syncActiveContext() {
    const ctx = this.viewContexts.get(String(this.activeViewId));
    if (!ctx) return;
    ctx.obsData = this.obsData;
    ctx.varData = this.varData;
    ctx.activeFieldIndex = this.activeFieldIndex;
    ctx.activeVarFieldIndex = this.activeVarFieldIndex;
    ctx.activeFieldSource = this.activeFieldSource;
    ctx.colorsArray = this.colorsArray ?? null;
    ctx.categoryTransparency = this.categoryTransparency ?? null;
    ctx.cellVisibilityMask = this.cellVisibilityMask ?? null;
    ctx.centroidPositions = this.centroidPositions ?? null;
    ctx.centroidColors = this.centroidColors ?? null;
    ctx.centroidLabels = this.centroidLabels ? [...this.centroidLabels] : [];
    ctx.filteredCount = this.filteredCount ? { ...this.filteredCount } : { shown: 0, total: 0 };
  },

  /** @this {import('../core/data-state.js').DataState} */
  _resetViewContexts() {
    this.viewContexts.clear();
    for (const viewId of this._viewerTransparency?.keys() ?? []) {
      if (viewId !== 'live') this._viewerTransparency.delete(viewId);
    }
    const liveCtx = this._buildContextFromCurrent('live', { cloneArrays: false });
    this.viewContexts.set('live', liveCtx);
    this.activeViewId = 'live';
  },

  /** @this {import('../core/data-state.js').DataState} */
  _computeActiveViewLabel(filtersOverride) {
    const field = this.getActiveField();
    const filters = Array.isArray(filtersOverride)
      ? filtersOverride
      : this.getFilterSummaryLines();
    return composeViewLabel(field, filters, nameOfView(this.viewer, this.activeViewId));
  },

  /**
   * Re-publish the label and filter text of every view that is not focused.
   *
   * Renames are dataset-wide, so a rename made from one view changes what
   * every other view's label and filter summary say. These are the same
   * strings the focused view publishes (`_computeActiveViewLabel`), which a
   * saved session replays and compares exactly.
   * @this {import('../core/data-state.js').DataState}
   */
  _refreshInactiveViewLabels() {
    if (!this.viewer || !(this.viewContexts instanceof Map)) return;
    for (const viewId of this.viewContexts.keys()) {
      if (viewId !== String(this.activeViewId)) this.refreshViewLabel(viewId);
    }
  },

  /**
   * Publish one view's label and filter text again: after a rename of what
   * they name, and once the view's own name changed (the label leaves out
   * what the name says).
   * @param {string} viewId
   * @this {import('../core/data-state.js').DataState}
   */
  refreshViewLabel(viewId) {
    if (viewId === String(this.activeViewId)) {
      this._pushActiveViewLabelToViewer();
      return;
    }
    const ctx = this.viewContexts.get(viewId);
    const rows = collectViewFilters(ctx, { geneSampled: field => this.geneSampleOfField(field) !== null, geneValues: field => this.valuesShownOf(field) });
    const filters = rows.length > 0
      ? rows.map((row) => row.text)
      : ['No filters active'];
    publishViewLabel(this.viewer, viewId, composeViewLabel(activeFieldOfContext(ctx), filters, nameOfView(this.viewer, viewId)));
  },

  /**
   * Carry a dataset-wide rename of one field into every stored view context.
   *
   * View contexts hold shallow clones of the field inventory, so a rename in
   * the focused view reaches only that view's objects: a kept view would go on
   * naming the field by its old key (and save it so), and lack the
   * original key/categories a later revert needs. The rename-owned
   * properties are copied from the renamed field onto the same field in every
   * other view, and those views' centroid tables and labels follow a
   * category rename.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {'obs'|'var'} source
   * @param {object} renamed - The focused view's renamed field.
   * @param {{previousLabel: unknown, newLabel: unknown}|null} categoryRename
   */
  _propagateRenameToViewContexts(source, renamed, categoryRename = null) {
    if (!(this.viewContexts instanceof Map)) return;
    const activeId = String(this.activeViewId);
    for (const [viewId, ctx] of this.viewContexts) {
      if (viewId === activeId) continue;
      const inventory = source === FieldSource.VAR ? ctx.varData : ctx.obsData;
      if (!inventory || !Array.isArray(inventory.fields)) continue;
      const fieldIndex = inventory.fields.findIndex(
        (candidate) => sameFieldIdentity(candidate, renamed)
      );
      if (fieldIndex < 0) continue;
      const target = inventory.fields[fieldIndex];
      showFieldAs(inventory.fields, target, renamed._originalKey ?? renamed.key, renamed.key);
      if (Array.isArray(renamed.categories)) {
        if (target.categories !== renamed.categories) {
          // Lists and centroid tables are never written in place, so the
          // view's copy shares the renamed list and relabels its own tables
          // from its own previous list (it may share them with a third view).
          const previous = target.categories;
          target.categories = renamed.categories;
          if (Array.isArray(previous) && previous.length === renamed.categories.length) {
            this._syncCentroidCategoryLabels(target, previous);
          }
        }
        if (Array.isArray(renamed._originalCategories)) {
          target._originalCategories = [...renamed._originalCategories];
        } else {
          delete target._originalCategories;
        }
        if (Object.hasOwn(renamed, '_categoryOrder')) target._categoryOrder = renamed._categoryOrder;
        else delete target._categoryOrder;
      }
      const showsField = source === FieldSource.OBS
        ? ctx.activeFieldSource === FieldSource.OBS
          && ctx.activeFieldIndex === fieldIndex
        : ctx.activeFieldSource === FieldSource.VAR
          && ctx.activeVarFieldIndex === fieldIndex;
      if (
        categoryRename !== null
        && showsField
        && Array.isArray(ctx.centroidLabels)
      ) {
        const previousText = String(categoryRename.previousLabel);
        let relabelled = false;
        for (const entry of ctx.centroidLabels) {
          if (entry?.el && entry.el.textContent === previousText) {
            entry.el.textContent = String(categoryRename.newLabel);
            relabelled = true;
          }
        }
        if (
          relabelled
          && typeof this.viewer?.setCentroidLabels === 'function'
        ) {
          this.viewer.setCentroidLabels(ctx.centroidLabels, viewId);
        }
      }
    }
  },

  /** @this {import('../core/data-state.js').DataState} */
  _pushActiveViewLabelToViewer(filtersOverride) {
    if (!this.viewer) return;
    publishViewLabel(this.viewer, String(this.activeViewId), this._computeActiveViewLabel(filtersOverride));
  },

  /** @this {import('../core/data-state.js').DataState} */
  setActiveView(viewId) {
    if (typeof viewId !== 'string' || viewId.trim().length === 0) {
      throw new ContractError('view-context-active-id', 'Active view id must be a non-empty string.');
    }
    if (!(this.viewContexts instanceof Map)) {
      throw new ContractError('view-context-map', 'Active view selection requires the exact view-context map.');
    }
    if (!this.viewContexts.has(viewId)) {
      throw Object.assign(new RangeError(`Active view "${viewId}" does not exist.`), { code: 'view-context-missing' });
    }
    const key = viewId;
    const ctx = this.viewContexts.get(key);
    if (
      ctx === null
      || typeof ctx !== 'object'
      || Array.isArray(ctx)
      || ctx.id !== key
    ) {
      throw new ContractError('view-context-invalid', `Active view "${key}" has an invalid context.`);
    }

    const prevKey = this.activeViewId;
    if (
      typeof prevKey !== 'string'
      || prevKey.trim().length === 0
      || !this.viewContexts.has(prevKey)
    ) {
      throw Object.assign(new Error('The current active view does not have an exact context.'), { code: 'view-context-current-missing' });
    }
    const prevCtx = this.viewContexts.get(prevKey);
    if (
      prevCtx === null
      || typeof prevCtx !== 'object'
      || Array.isArray(prevCtx)
      || prevCtx.id !== prevKey
    ) {
      throw new ContractError('view-context-invalid', `Current active view "${prevKey}" has an invalid context.`);
    }
    if (
      !(this.cellVisibilityMask instanceof Uint8Array)
      || this.cellVisibilityMask.length !== this.pointCount
      || !(ctx.cellVisibilityMask instanceof Uint8Array)
      || ctx.cellVisibilityMask.length !== this.pointCount
    ) {
      throw new ContractError('view-context-visibility-masks',
        'Active view selection requires complete per-view cell visibility masks.'
      );
    }
    if (prevKey === key) {
      return key;
    }
    // The arrays and field inventories move instead of being copied: the
    // outgoing context takes the state's, which the state stops writing to as
    // it adopts the incoming context's, and that context, now active, shares
    // them as `_syncActiveContext` would. Each field object therefore belongs
    // to exactly one view at a time, but a gene's that is not read, which holds
    // nothing of a view.
    prevCtx.obsData = this.obsData;
    prevCtx.varData = this.varData;
    prevCtx.activeFieldIndex = this.activeFieldIndex;
    prevCtx.activeVarFieldIndex = this.activeVarFieldIndex;
    prevCtx.activeFieldSource = this.activeFieldSource;
    prevCtx.colorsArray = this.colorsArray ?? null;
    prevCtx.categoryTransparency = this.categoryTransparency ?? null;
    prevCtx.cellVisibilityMask = this.cellVisibilityMask;
    prevCtx.centroidPositions = this.centroidPositions ?? null;
    prevCtx.centroidColors = this.centroidColors ?? null;
    prevCtx.centroidLabels = this.centroidLabels ? this.centroidLabels.map(c => c ? { ...c } : c) : [];
    prevCtx.filteredCount = this.filteredCount ? { ...this.filteredCount } : { shown: this.pointCount, total: this.pointCount };
    // The outgoing and incoming layouts, as their owner published them.
    const layoutOf = (viewKey) => (
      this.dimensionManager ? this.dimensionManager.getViewLayout(viewKey) : null
    );
    const previousActiveLayoutKey = layoutOf(prevKey);

    this.activeViewId = key;
    if (this.viewer && typeof this.viewer.setViewLayout === 'function') {
      // Only the focus is ours to change. The layout mode belongs to the
      // viewer, so it is read back rather than asserted: forcing "grid" here
      // would silently override the mode a restore had just set one line
      // earlier, and a session saved in "single" would reach the viewer as a
      // grid until a later refresh happened to correct it.
      const currentMode = typeof this.viewer.getViewLayout === 'function'
        ? this.viewer.getViewLayout().mode
        : 'grid';
      this.viewer.setViewLayout(currentMode, this.activeViewId);
    }
    this.obsData = ctx.obsData;
    this.varData = ctx.varData;
    this.activeFieldIndex = ctx.activeFieldIndex ?? -1;
    this.activeVarFieldIndex = ctx.activeVarFieldIndex ?? -1;
    this.activeFieldSource = ctx.activeFieldSource ?? null;
    this.colorsArray = ctx.colorsArray ?? null;
    this.categoryTransparency = ctx.categoryTransparency ?? null;
    this.cellVisibilityMask = ctx.cellVisibilityMask;
    this.centroidPositions = ctx.centroidPositions ?? null;
    this.centroidColors = ctx.centroidColors ?? null;
    this.centroidLabels = ctx.centroidLabels ? ctx.centroidLabels.map(c => c ? { ...c } : c) : [];
    this.filteredCount = ctx.filteredCount ? { ...ctx.filteredCount } : { shown: this.pointCount, total: this.pointCount };

    this._applyOverlaysToFields(
      this.obsData === null ? null : this.obsData.fields,
      FieldSource.OBS
    );
    this._applyOverlaysToFields(
      this.varData === null ? null : this.varData.fields,
      FieldSource.VAR
    );
    this._injectUserDefinedFields();
    this._ensureActiveSelectionNotDeleted();
    getFieldRegistry().invalidate();

    if (layoutOf(key) !== previousActiveLayoutKey) {
      this._notifyRepresentationChange(key, previousActiveLayoutKey);
    }

    this._reinitializeActiveField();
    // Genes were read for more cells while another view was focused
    // (`gene-sample.js` `_fillGeneRows`): the gene shown, or the category
    // cut from one, is drawn, and its range judged, on the values read.
    if (ctx.geneValuesRead === true) {
      ctx.geneValuesRead = false;
      const field = this.getActiveField();
      if (this.activeFieldSource === 'var' && field?.loaded === true && field.kind === 'continuous') {
        this.updateColorsContinuous(field);
        this.computeGlobalVisibility();
      } else if (field?.loaded === true && field.kind === 'category') {
        this.restoreActiveFieldColors();
      }
    }
    this._rebuildLabelLayerFromCentroids();
    this._pushColorsToViewer();
    this._pushTransparencyToViewer();
    this._pushCentroidsToViewer();
    this.updateFilterSummary();
    this._syncActiveContext();
    this._notifyVisibilityChange();
    return this.activeViewId;
  },

  /** @this {import('../core/data-state.js').DataState} */
  _reinitializeActiveField() {
    const field = this.getActiveField();
    if (!field || !field.loaded) return;

    if (field.kind === 'continuous') {
      this.ensureContinuousMetadata(field);
    } else if (field.kind === 'category') {
      this.ensureCategoryMetadata(field);
      const counts = this.computeCategoryCountsForField(field);
      if (counts) {
        field._categoryCounts = counts;
        this._activeCategoryCounts = counts;
      }
    }
  },

  /** @this {import('../core/data-state.js').DataState} */
  createViewFromSource(sourceViewId, viewId) {
    for (const [label, value] of [
      ['Snapshot source view id', sourceViewId],
      ['Snapshot view id', viewId],
    ]) {
      if (
        typeof value !== 'string' ||
        value.length === 0 ||
        value.trim() !== value
      ) {
        throw new ContractError('view-context-text',
          `${label} must be a non-empty, exactly trimmed string.`
        );
      }
    }
    if (!(this.viewContexts instanceof Map)) {
      throw new ContractError('view-context-map',
        'Snapshot context publication requires the exact view-context map.'
      );
    }
    if (viewId === 'live') {
      throw Object.assign(new RangeError('A snapshot context cannot replace the live view.'), { code: 'view-context-replaces-live' });
    }
    if (this.viewContexts.has(viewId)) {
      throw Object.assign(new RangeError(`View context "${viewId}" already exists.`), { code: 'view-context-exists' });
    }
    const source = this.viewContexts.get(sourceViewId);
    if (
      source === null ||
      typeof source !== 'object' ||
      source.id !== sourceViewId
    ) {
      throw Object.assign(new RangeError(
        `Snapshot source view "${sourceViewId}" does not exist.`
      ), { code: 'view-context-missing' });
    }
    const ctx = viewContextCoreMethods._cloneViewContext.call(
      this,
      source,
      viewId
    );
    this.viewContexts.set(viewId, ctx);
    return ctx;
  },

  /** @this {import('../core/data-state.js').DataState} */
  applySnapshotConfigToView(viewId, config) {
    if (
      typeof viewId !== 'string' ||
      viewId.length === 0 ||
      viewId.trim() !== viewId ||
      viewId === 'live'
    ) {
      throw new ContractError('view-context-snapshot-id',
        'Snapshot context configuration requires one exact snapshot id.'
      );
    }
    const context = this.viewContexts.get(viewId);
    if (
      context === null ||
      typeof context !== 'object' ||
      context.id !== viewId
    ) {
      throw Object.assign(new RangeError(
        `Snapshot context "${viewId}" does not exist.`
      ), { code: 'view-context-missing' });
    }
    if (
      !Number.isSafeInteger(this.pointCount) ||
      this.pointCount < 0
    ) {
      throw Object.assign(new RangeError(
        'Snapshot context publication requires a non-negative point count.'
      ), { code: 'view-context-point-count' });
    }
    const attributes = adoptSnapshotPointAttributes(
      config,
      this.pointCount,
      this.categoryTransparency
    );
    const centroidsUnchanged =
      exactTypedArrayEqual(
        context.centroidPositions,
        attributes.centroidPositions
      ) &&
      exactTypedArrayEqual(
        context.centroidColors,
        attributes.centroidColors
      );

    context.colorsArray = attributes.colors;
    context.categoryTransparency = attributes.transparency;
    // The viewer made its view of this very configuration.
    recordViewerTransparency(this, viewId, attributes.transparency);
    publishInkColoring(this.viewer, viewId, attributes.colors);
    // A view kept from the focused one shares its current transparency, whose
    // shown cells computeGlobalVisibility already counted.
    const counted = this._filteredCountMemo;
    let shown = 0;
    if (
      counted !== undefined
      && counted !== null
      && counted.transparency === attributes.transparency
      && attributes.transparency === this.categoryTransparency
      && counted.epoch === transparencyEpoch(this)
    ) {
      shown = counted.shown;
    } else {
      for (let index = 0; index < this.pointCount; index += 1) {
        shown += attributes.transparency[index];
      }
    }
    context.centroidPositions = attributes.centroidPositions;
    context.centroidColors = attributes.centroidColors;
    if (!centroidsUnchanged) {
      context.centroidLabels = [];
    }
    context.filteredCount = {
      shown,
      total: this.pointCount,
    };
    return context;
  },

  /** @this {import('../core/data-state.js').DataState} */
  removeView(viewId) {
    if (
      typeof viewId !== 'string' ||
      viewId.length === 0 ||
      viewId.trim() !== viewId
    ) {
      throw new ContractError('view-context-removed-id',
        'Removed view id must be a non-empty, exactly trimmed string.'
      );
    }
    const key = viewId;
    if (key === 'live') {
      throw Object.assign(new RangeError('The live view context cannot be removed.'), { code: 'view-context-live-removal' });
    }
    const failures = [];
    const attempt = operation => {
      try {
        return operation();
      } catch (error) {
        failures.push(error);
        return undefined;
      }
    };
    if (this.activeViewId === key) {
      attempt(() => this.setActiveView('live'));
    }
    const dimensionManager = this.dimensionManager;
    if (dimensionManager !== null && dimensionManager !== undefined) {
      if (typeof dimensionManager.removeView !== 'function') {
        failures.push(
          new ContractError('view-context-dimension-manager',
            'View removal requires DimensionManager.removeView().'
          )
        );
      } else {
        attempt(() => dimensionManager.removeView(key));
      }
    }
    let contextRemoved = false;
    attempt(() => {
      contextRemoved = this.viewContexts.delete(key);
      this._viewerTransparency?.delete(key);
    });
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(
        failures,
        `View "${key}" retirement was incomplete.`
      );
    }
    this.emit('view:removed', Object.freeze({ viewId: key }));
    return contextRemoved;
  },

  /** @this {import('../core/data-state.js').DataState} */
  clearSnapshotViews() {
    viewContextCoreMethods.syncSnapshotContexts.call(this, []);
  },

  /** @this {import('../core/data-state.js').DataState} */
  syncSnapshotContexts(snapshotIds) {
    const keep = new Set((snapshotIds || []).map((id) => String(id)));
    const failures = [];
    if (!keep.has(String(this.activeViewId)) && this.activeViewId !== 'live') {
      try {
        this.setActiveView('live');
      } catch (error) {
        failures.push(error);
      }
    }
    const keys = Array.from(this.viewContexts.keys());
    for (const key of keys) {
      if (key === 'live') continue;
      if (!keep.has(String(key))) {
        try {
          viewContextCoreMethods.removeView.call(this, key);
        } catch (error) {
          failures.push(error);
        }
      }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(
        failures,
        'Snapshot context reconciliation was incomplete.'
      );
    }
  },

  /** @this {import('../core/data-state.js').DataState} */
  getActiveViewId() {
    return this.activeViewId;
  },

  /** @this {import('../core/data-state.js').DataState} */
  _isLiveView() {
    return String(this.activeViewId) === 'live';
  }
};
