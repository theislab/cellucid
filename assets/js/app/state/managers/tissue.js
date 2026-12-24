/**
 * @fileoverview The tissues of the open dataset: which embeddings are a
 * section of tissue, which way up each is shown, how long a unit is, and
 * whether the scale bar and the images of its sections are drawn.
 *
 * What a tissue is, and what the file says of it, is the dataset's
 * (`data/tissue.js`); the adapter that reads the dataset holds what the
 * person set, so another reading of it (more or fewer open cells) opens the
 * same way up and another dataset has none of it
 * (`BaseAnnDataAdapter.setTissueSettings`). Every
 * reader of the page asks here, by layout: the scale bar, the images, the
 * figures, the sidebar.
 *
 * Emits `tissue:changed` after a setting changed or what the file says of a
 * tissue was read.
 *
 * @module state/managers/tissue
 */

import { axisScale, shownCoordinate } from '../../../data/display-transform.js';
import { DEFAULT_TISSUE_SETTINGS, requireTissueSettings, tissueArray } from '../../../data/tissue.js';
import { NO_DATASET_OPEN } from '../../../words/no-dataset.js';
import { sameJson } from '../../utils/same-json.js';
import { untilGraphicsBack } from '../../../rendering/graphics-return.js';
import { beginViewsChange } from './views-change.js';

/**
 * Show again every view of an array turned over.
 *
 * @param {import('../core/data-state.js').DataState} state
 * @param {string[]} keys - the arrays
 * @param {AbortSignal|null} signal
 */
async function showTurned(state, keys, signal) {
  if (keys.length === 0 || state.dimensionManager === null) return;
  const reread = state.dimensionManager.rereadArrays(keys);
  state.dropLayoutCentroids(reread);
  const turned = new Set(keys);
  if (state.dataMapping?.vectorFields.some(binding => turned.has(binding.embedding.key))) await state.rebindMappedArrays({ vectorFields: true });
  for (const [viewId, layoutKey] of [...state.dimensionManager.viewLayouts]) {
    if (!reread.includes(layoutKey) || state.dimensionManager.getViewLayout(viewId) !== layoutKey) continue;
    await state.setViewRepresentation(viewId, layoutKey, { followsDefault: state.viewFollowsDefault(viewId), again: true, signal });
  }
}

export class DataStateTissueMethods {
  /**
   * Name who answers for the open dataset's tissue: its adapter.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {() => (object|null)} getAdapter
   */
  setTissueSource(getAdapter) {
    this._tissueSource = getAdapter;
  }

  /**
   * How a layout is shown as a tissue, or null when it is not one: the way
   * its y grows and the micrometers of a unit (null: not known).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string|null} layoutKey
   * @returns {{y: 'down'|'up', micrometers: number|null}|null}
   */
  getTissue(layoutKey) {
    const provenance = layoutKey === null ? null : this.dimensionManager?.getLayout(layoutKey).provenance ?? null;
    if (provenance === null || provenance.columns === null) return null;
    return this._tissueSource()?.tissueOf(provenance) ?? null;
  }

  /**
   * The tissue a view shows, with its array's key; null while the view shows
   * none.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @returns {{key: string, y: 'down'|'up', micrometers: number|null}|null}
   */
  getViewTissue(viewId) {
    const layoutKey = this.dimensionManager?.viewLayouts.get(viewId) ?? null;
    const tissue = this.getTissue(layoutKey);
    return tissue === null ? null : { key: this.dimensionManager.getLayout(layoutKey).provenance.key, ...tissue };
  }

  /**
   * What holds of one `obsm` array now: whether it is a tissue, its way up,
   * its unit's length as said; null for a key of no array a view can show in
   * two dimensions.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} key
   * @returns {(import('../../../data/tissue.js').TissueArray & {width: number})|null}
   */
  getTissueArray(key) {
    const width = this._tissueSource()?.tissueArrayWidth(key) ?? null;
    return width === null || width < 2 ? null : { ...tissueArray({ key, width }, this.getTissueSettings().arrays), width };
  }

  /**
   * What the person set of the tissues, whole; the defaults until they do.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {import('../../../data/tissue.js').TissueSettings}
   */
  getTissueSettings() {
    return this._tissueSource()?.tissueSettings ?? DEFAULT_TISSUE_SETTINGS;
  }

  /**
   * How long a micrometer is in the space a view draws, by the layout, for
   * each layout a view shows whose tissue carries a scale bar: one of two
   * dimensions whose unit's length is known. Empty while the bar is off.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Map<string, number>}
   */
  getScaleBarLengths() {
    /** @type {Map<string, number>} */
    const lengths = new Map();
    if (this.dimensionManager === null || !this.getTissueSettings().scaleBar) return lengths;
    for (const layoutKey of new Set(this.dimensionManager.viewLayouts.values())) {
      if (layoutKey === null) continue;
      const micrometers = this.getTissue(layoutKey)?.micrometers ?? null;
      const transform = this.dimensionManager.getNormTransform(layoutKey);
      if (micrometers === null || transform === null || this.dimensionManager.getLayout(layoutKey).dimension !== 2) continue;
      lengths.set(layoutKey, transform.scale / micrometers);
    }
    return lengths;
  }

  /**
   * How wide a spot is in the space a view draws, where a view shows a tissue
   * of spots whose width the file says: the narrowest of several arrays'.
   * Null where no view shows one.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {number|null}
   */
  getSpotWidth() {
    const widths = [];
    for (const layoutKey of new Set(this.dimensionManager?.viewLayouts.values() ?? [])) {
      if (layoutKey === null || this.getTissue(layoutKey) === null) continue;
      const spot = this._tissueSource().tissueSpotOf(this.dimensionManager.getLayout(layoutKey).provenance.key);
      const transform = this.dimensionManager.getNormTransform(layoutKey);
      if (spot !== null && transform !== null) widths.push(spot * transform.scale);
    }
    return widths.length === 0 ? null : Math.min(...widths);
  }

  /**
   * How many sections of the file have an image that can lie under
   * `obsm[key]`, and how many do now: images of several sections lie each at
   * an origin of its own until the sections are laid side by side.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} key
   * @returns {{stored: number, shown: number}}
   */
  countTissueImages(key) {
    const { stored = 0, under = [] } = this._tissueSource()?.tissueImagesOf(key) ?? {};
    return { stored, shown: under.length };
  }

  /**
   * The images under the cells, by the layout, for each layout a view shows
   * that is a tissue in the two columns its images lie in: each image's
   * stored sizes, and where it lies in the space the view draws. Empty while
   * they are hidden.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {Map<string, import('../../../rendering/tissue-images.js').ShownImages>}
   */
  getTissueImages() {
    /** @type {Map<string, import('../../../rendering/tissue-images.js').ShownImages>} */
    const shown = new Map();
    const strength = this.getTissueSettings().image;
    if (this.dimensionManager === null || strength === 0) return shown;
    for (const layoutKey of new Set(this.dimensionManager.viewLayouts.values())) {
      if (layoutKey === null || this.getTissue(layoutKey) === null) continue;
      const { key, columns } = this.dimensionManager.getLayout(layoutKey).provenance;
      const transform = this.dimensionManager.getNormTransform(layoutKey);
      if (columns.join() !== '0,1' || transform === null) continue;
      const images = this._tissueSource().tissueImagesOf(key).under.map(({ levels, corner: [x, y], stretch }) => ({
        levels,
        corner: [shownCoordinate(x, 0, transform), shownCoordinate(y, 1, transform)],
        unit: [axisScale(transform, 0), axisScale(transform, 1) * stretch],
      }));
      if (images.length > 0) shown.set(layoutKey, { images, strength });
    }
    return shown;
  }

  /**
   * Read what the file says of the shown tissue: how long a unit is, which
   * images its sections have, where sections were laid. Asked where a tissue
   * is shown; each is read once.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} key - of the `obsm` array shown
   * @returns {Promise<void>}
   */
  async readTissue(key) {
    const adapter = this._tissueSource();
    if (adapter === null || adapter.tissueKnown(key)) return;
    await adapter.readTissue(key);
    // What it says changes the plot, whose graphics may have been reset meanwhile.
    await untilGraphicsBack();
    if (this._tissueSource() === adapter) this.emit('tissue:changed');
  }

  /**
   * Show the tissues as `settings` says: an array turned over is read again
   * where a view shows it, with its centroids and its vectors. A failed
   * reading leaves everything as it was.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {import('../../../data/tissue.js').TissueSettings} settings
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async setTissueSettings(settings, { signal = null } = {}) {
    const next = requireTissueSettings(settings);
    const before = this.getTissueSettings();
    if (sameJson(next, before)) return;
    const adapter = this._tissueSource();
    if (adapter === null) throw Object.assign(new Error(NO_DATASET_OPEN), { code: 'no-dataset-open' });
    // Said before it is read and shown: until then no view is whole.
    const end = beginViewsChange();
    try {
      try {
        await showTurned(this, adapter.setTissueSettings(next), signal);
        await untilGraphicsBack(signal);
      } catch (error) {
        await showTurned(this, adapter.setTissueSettings(before), null);
        throw error;
      }
      this.emit('tissue:changed');
    } finally {
      end();
    }
  }
}
