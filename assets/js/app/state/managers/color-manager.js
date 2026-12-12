/**
 * @fileoverview Color Manager.
 *
 * Hosts color buffer updates, continuous/categorical color configuration,
 * and legend state computation.

 * ⚡ PERFORMANCE CRITICAL: color updates can touch millions of points.

 * @module state/managers/color-manager
 */

import {
  COLOR_PICKER_PALETTE,
  CONTINUOUS_COLORMAPS,
  DEFAULT_COLORMAP_ID,
  getCssStopsForColormap
} from '../../../data/palettes.js';
import { NEUTRAL_GRAY_UINT8 } from '../../../rendering/neutral-gray.js';
import { requireCategoryCodesInInventory } from '../../../data/category-codes.js';
import { checkCategoryState, labelsChecked, markLabelsChecked } from '../../utils/category-state.js';
import {
  computeCentroidsForDimension,
  computeCentroidsForDimensionInSlices,
} from '../../registries/user-defined-fields/centroids.js';
import { prepareCategoryTotals } from './field/summary.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';
import {
  UndrawableContinuousPayloadError,
  hasUndrawableValues,
} from '../../../data/continuous-payload-diagnosis.js';
import {
  scanContinuousColumn,
  writeContinuousColors,
  writeContinuousPositions,
} from './continuous-colors.js';
import { BaseManager } from '../core/base-manager.js';
import { RAW_VALUES, isRawValues } from '../../../data/expression-transform.js';
import { colorOutlierMethods } from './color-outliers.js';
import {
  recordInkColoring,
  writableColors,
} from './per-cell-array-ownership.js';
import { isCategoricalCodes, missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { BENEATH_ALPHA_BYTE } from '../../../rendering/alpha-visibility.js';
import { isColumnForm } from '../../../data/column-forms.js';
import { CATEGORICAL_INK_COLORING } from '../../../rendering/ink/ink-coloring.js';

/**
 * One range scan per continuous values array.
 *
 * `ensureContinuousMetadata` runs from coloring, filtering, the legend and the
 * color domain, several times per field switch, and a scan of every value
 * on each run is most of a switch's main-thread time on a large dataset.
 * A field's values are never written in place — loading new values produces a
 * new array — so the scan is a pure function of the array and is kept for as
 * long as the array is. An undrawable scan is kept too, so every caller gets
 * the same refusal.
 */
const CONTINUOUS_VALUE_SCANS = new WeakMap();

function scanContinuousValues(values) {
  let scan = CONTINUOUS_VALUE_SCANS.get(values);
  if (scan !== undefined) return scan;
  // The range scan is also the diagnosis scan. Reporting on the first
  // offending value would name one flat index and nothing else; counting them
  // here costs one pass that was already being made, and turns the refusal
  // into something the person looking at the screen can act on.
  const { tally, min, max, minPositive, maxPositive } = scanContinuousColumn(values);
  scan = Object.freeze({
    drawable: !hasUndrawableValues(tally) && min !== Infinity,
    tally,
    min,
    max,
    minPositive,
    maxPositive,
  });
  CONTINUOUS_VALUE_SCANS.set(values, scan);
  return scan;
}

/** A gene sample as a legend model carries it: its counts, or null. */
function geneSampleOfLegend(sample) {
  return sample === null ? null : Object.freeze({ cells: sample.cells, of: sample.of });
}

/** A transform shown, as a legend model keeps it: null for the values as stored. */
function shownValuesOrNull(transform) {
  return isRawValues(transform) ? null : transform;
}

/** The legend's gray for zero (`updateLegendState`). */
function zeroGrayOfLegend(field, stats, gene, scale) {
  const applies = gene && stats.min >= 0;
  const enabled = field._zeroGray === true;
  return Object.freeze({ enabled, applies, drawn: applies && (scale === 'log' || enabled) });
}

function requireBoolean(value, context) {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${context} must be exactly true or false.`);
  }
  return value;
}

/**
 * A continuous field as colors and statistics read it: its values a
 * Float32Array or Float64Array (a field's own values always are,
 * `field/loading.js`), or, for a gene shown on the cells read so far, the
 * sparse form of those cells (`showPartialVarField`, `data/column-forms.js`):
 * the color kernels read either.
 */
function requireContinuousField(field) {
  if (
    field === null
    || typeof field !== 'object'
    || Array.isArray(field)
    || field.kind !== 'continuous'
  ) {
    throw new TypeError('Continuous color operations require a continuous field.');
  }
  if (
    !(field.values instanceof Float32Array)
    && !(field.values instanceof Float64Array)
    && !isColumnForm(field.values)
  ) {
    throw new TypeError('Continuous field values must be a Float32Array or Float64Array.');
  }
  return field;
}

function requireFiniteRange(range, context, bounds = null) {
  if (
    range === null
    || typeof range !== 'object'
    || Array.isArray(range)
    || Object.keys(range).sort().join(',') !== 'max,min'
    || !Number.isFinite(range.min)
    || !Number.isFinite(range.max)
  ) {
    throw new TypeError(`${context} must contain exactly finite min and max values.`);
  }
  if (range.min > range.max) {
    throw new RangeError(`${context} min must not exceed max.`);
  }
  if (
    bounds !== null
    && (range.min < bounds.min || range.max > bounds.max)
  ) {
    throw new RangeError(`${context} must stay within the field data range.`);
  }
  return range;
}

function requireColormap(colormapId) {
  if (typeof colormapId !== 'string' || colormapId.length === 0) {
    throw new TypeError('Continuous colormap id must be a nonempty string.');
  }
  const colormap = CONTINUOUS_COLORMAPS.find(entry => entry.id === colormapId);
  if (!colormap) {
    throw new RangeError(`Continuous colormap "${colormapId}" is not supported.`);
  }
  return colormap;
}

function requireCategoryField(field) {
  if (
    field === null
    || typeof field !== 'object'
    || Array.isArray(field)
    || field.kind !== 'category'
    || !Array.isArray(field.categories)
    || field.categories.length === 0
  ) {
    throw new TypeError('Category color operations require a nonempty category field.');
  }
  // Checked once per list (`labelsChecked`): a list is replaced, or
  // forgotten when a label is renamed in place.
  if (labelsChecked(field.categories)) return field;
  const categories = new Set();
  for (let index = 0; index < field.categories.length; index++) {
    const category = field.categories[index];
    const type = typeof category;
    if (
      (type !== 'string' && type !== 'number' && type !== 'boolean')
      || (type === 'number' && !Number.isFinite(category))
    ) {
      throw new TypeError(
        `Category ${index} must be a string, finite number, or boolean.`
      );
    }
    if (categories.has(category)) {
      throw new TypeError(`Category ${index} duplicates an existing category label.`);
    }
    categories.add(category);
  }
  markLabelsChecked(field.categories);
  return field;
}

/**
 * The color domain of a continuous field: its values' range, or the color
 * range when it follows the filter; on a log scale the positive part of it.
 * A diverging colormap (RdBu, Seismic, …) on a linear scale whose domain
 * spans 0 is centered there, `±max(|min|, |max|)`, so its neutral middle is
 * 0 and not the midpoint of the range (`centered`).
 */
function computeContinuousDomain(field, meta, useLog) {
  const useFilterRange = field._useFilterColorRange;
  const baseDomain = useFilterRange ? meta.colorRange : meta.stats;
  let domainMin = baseDomain.min;
  let domainMax = baseDomain.max;
  let centered = false;

  if (useLog) {
    const positive = meta.positiveStats;
    if (positive === null) {
      throw new RangeError('Log color scale requires at least one positive field value.');
    }
    domainMin = Math.max(domainMin, positive.min);
    domainMax = Math.min(domainMax, positive.max);
    if (domainMin > domainMax) {
      // A slider-tracked range can lie entirely at or below zero (Max dragged
      // under the smallest positive value). Every cell in it is non-positive
      // and draws gray under a log scale, so the domain collapses onto the
      // smallest positive value instead of refusing a legitimate UI state.
      domainMin = positive.min;
      domainMax = positive.min;
    }
  } else if (domainMin < 0 && domainMax > 0 && requireColormap(field._colormapId).diverging) {
    const reach = Math.max(-domainMin, domainMax);
    domainMin = -reach;
    domainMax = reach;
    centered = true;
  }

  return {
    min: domainMin,
    max: domainMax,
    scale: useLog ? 'log' : 'linear',
    usingFilter: useFilterRange,
    centered
  };
}

/**
 * Main-thread time one slice of an activation's preparation takes before it
 * yields (`prepareCategoryFieldActivation`): well inside a 50 ms task, so
 * input and frames run between slices.
 */
const ACTIVATION_SLICE_MS = 8;

export class DataStateColorMethods {
  /** @this {import('../core/data-state.js').DataState} */
  _updateActiveCategoryCounts() {
    const field = this.getActiveField();
    if (!field || field.kind !== 'category') {
      this._activeCategoryCounts = null;
      return false;
    }
    const counts = this.computeCategoryCountsForField(field);
    field._categoryCounts = counts;
    this._activeCategoryCounts = counts;
    return this._applyCategoryCountsToCentroids(field, counts);
  }

  /**
   * Name the field in the words it is shown under, for a diagnosis.
   *
   * Gene or observation column is the only thing that changes the remedy — a
   * gene comes out of `adata.X` and a field out of `adata.obs` — so it has to be
   * a property of the field being described, not of the viewer.
   *
   * It is not `activeFieldSource`, which is what the viewer is *currently*
   * colored by: that is right only when the field being validated is also the
   * active one, and `computeGlobalVisibility()` (every obs field carrying a
   * filter) and `toggleFilterEnabled` / `removeFilter` (one obs field by
   * name) are the opposite case. While a gene is colored, an `obs` column that
   * could not be drawn would be reported as a gene, with `adata.X` repair
   * advice for a column that is not in `adata.X`.
   *
   * Membership answers it truthfully: this object owns both collections.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{key?: unknown}} field
   * @returns {{kind: 'gene'|'field', name: string}}
   */
  describeContinuousFieldSubject(field) {
    const name = typeof field?.key === 'string' && field.key.length > 0
      ? field.key
      : 'unnamed';
    const varFields = this.varData?.fields;
    const isGene = Array.isArray(varFields)
      ? varFields.includes(field)
      : false;
    return {
      kind: isGene ? 'gene' : 'field',
      name,
    };
  }

  /** @this {import('../core/data-state.js').DataState} */
  ensureContinuousMetadata(field) {
    requireContinuousField(field);
    if (field.values.length !== this.pointCount) {
      throw new RangeError('Continuous field values must match the current point count.');
    }

    const scan = scanContinuousValues(field.values);
    if (!scan.drawable) {
      throw new UndrawableContinuousPayloadError({
        subject: this.describeContinuousFieldSubject(field),
        tally: scan.tally,
      });
    }
    const { min, max, minPositive, maxPositive } = scan;

    const computedStats = { min, max };
    let stats;
    if (field._continuousStats === undefined) {
      stats = computedStats;
    } else {
      requireFiniteRange(field._continuousStats, 'Continuous field statistics');
      if (
        field._continuousStats.min !== computedStats.min
        || field._continuousStats.max !== computedStats.max
      ) {
        throw new RangeError('Continuous field statistics do not match its values.');
      }
      stats = field._continuousStats;
    }

    let filter;
    if (field._continuousFilter === undefined) {
      filter = {
        min: stats.min,
        max: stats.max
      };
    } else {
      filter = requireFiniteRange(
        field._continuousFilter,
        'Continuous filter range',
        stats
      );
    }

    let useFilterColorRange;
    if (field._useFilterColorRange === undefined) {
      useFilterColorRange = true;
    } else {
      useFilterColorRange = requireBoolean(
        field._useFilterColorRange,
        'Continuous color rescale'
      );
    }

    let colorRange;
    if (field._continuousColorRange === undefined) {
      colorRange = {
        min: filter.min,
        max: filter.max
      };
    } else {
      colorRange = requireFiniteRange(
        field._continuousColorRange,
        'Continuous color range',
        stats
      );
    }

    const computedPositiveStats = minPositive === Infinity
      ? null
      : { min: minPositive, max: maxPositive };
    let positiveStats;
    if (field._positiveStats === undefined) {
      positiveStats = computedPositiveStats;
    } else if (field._positiveStats === null) {
      if (computedPositiveStats !== null) {
        throw new RangeError('Continuous positive statistics do not match its values.');
      }
      positiveStats = null;
    } else {
      requireFiniteRange(field._positiveStats, 'Continuous positive statistics');
      if (
        field._positiveStats.min <= 0
        || field._positiveStats.min !== computedPositiveStats?.min
        || field._positiveStats.max !== computedPositiveStats?.max
      ) {
        throw new RangeError('Continuous positive statistics do not match its values.');
      }
      positiveStats = field._positiveStats;
    }

    let useLogScale;
    if (field._useLogScale === undefined) {
      useLogScale = false;
    } else {
      useLogScale = requireBoolean(field._useLogScale, 'Continuous log scale');
    }

    // Gray for zero: off unless a person turned it on (`setContinuousZeroGray`).
    let zeroGray;
    if (field._zeroGray === undefined) {
      zeroGray = false;
    } else {
      zeroGray = requireBoolean(field._zeroGray, 'Continuous gray for zero');
    }

    const colormapId = field._colormapId === undefined
      ? DEFAULT_COLORMAP_ID
      : field._colormapId;
    requireColormap(colormapId);

    let filterEnabled;
    if (field._filterEnabled === undefined) {
      filterEnabled = true;
    } else {
      filterEnabled = requireBoolean(field._filterEnabled, 'Continuous filter enabled');
    }

    if (useLogScale) {
      computeContinuousDomain(
        { _useFilterColorRange: useFilterColorRange },
        {
          stats,
          colorRange,
          positiveStats
        },
        true
      );
    }

    field._continuousStats = stats;
    field._continuousFilter = filter;
    field._useFilterColorRange = useFilterColorRange;
    field._continuousColorRange = colorRange;
    field._positiveStats = positiveStats;
    field._useLogScale = useLogScale;
    field._zeroGray = zeroGray;
    field._colormapId = colormapId;
    field._filterEnabled = filterEnabled;

    return {
      stats,
      filter,
      colorRange,
      positiveStats
    };
  }

  /** @this {import('../core/data-state.js').DataState} */
  getContinuousColorDomain(field) {
    const meta = this.ensureContinuousMetadata(field);
    return computeContinuousDomain(field, meta, field._useLogScale);
  }

  /**
   * Whether gray for zero (`_zeroGray`, the legend's switch) changes how
   * `field` is drawn: a gene (`expression`) with no negative value. Data
   * with negative values (scaled expression) has no such floor, nor has an
   * obs field: a zero there is a value.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} field
   * @param {boolean} expression
   * @returns {boolean}
   */
  _zeroGrayApplies(field, expression) {
    return expression && this.ensureContinuousMetadata(field).stats.min >= 0;
  }

  /**
   * Write every cell's color for a continuous field: RGB from the field's
   * colormap and domain, opaque, in one pass (visibility is the
   * transparency's alone).
   *
   * A gene's 0 is a value: by default it takes the color scale's lowest
   * color, as every other value takes its own. With gray for zero on
   * (`_zeroGray`, `setContinuousZeroGray`), a gene's cells that do not
   * express it -- its zeros, most cells of most genes -- are drawn in the
   * neutral no-value gray instead, beneath the colored cells, so the
   * colormap shows only where it is expressed. That floor is the gene's
   * zero, from the data, never the color range: a range moved up (to
   * follow a filter of "≥ 1") clamps the cells at and below its minimum to
   * the lowest color, as scanpy's `vmin` does, so the expressing cells at
   * the bound keep their color. It applies to genes with no negative value
   * only (`_zeroGrayApplies`). On a log scale a 0 has no logarithm and is
   * gray either way.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} field
   * @param {{expression?: boolean, readRows?: number|null}} [options] -
   *   `expression`: the field is a gene's (default: the shown field is one);
   *   `readRows`: its cells from there on are not read (a gene's cells read
   *   so far), beside the gene sample's
   */
  updateColorsContinuous(field, { expression = this.activeFieldSource === 'var', readRows = null } = {}) {
    const scale = this.getContinuousColorDomain(field);
    // On a log scale the non-positive cells are gray already: no floor
    // beyond that.
    const floored = field._zeroGray === true && scale.scale === 'linear' && this._zeroGrayApplies(field, expression)
      ? { ...scale, neutralAtOrBelow: 0 }
      : scale;
    // A gene read for a sample of the open cells has no value on the others
    // (`getGeneSample`): they are drawn as not read, whatever the column
    // holds there (a dense column cannot tell them from a missing value).
    const sample = this._isGeneField(field) ? this.getGeneSample?.() ?? null : null;
    const read = Math.min(sample === null ? this.pointCount : sample.cells, readRows ?? this.pointCount);
    const domain = read === this.pointCount ? floored : { ...floored, readRows: read };
    const colormap = requireColormap(field._colormapId);
    const n = this.pointCount;
    if (
      !(this.colorsArray instanceof Uint8Array)
      || this.colorsArray.length !== n * 4
    ) {
      throw new TypeError('Continuous coloring requires a complete color buffer.');
    }
    const colors = writableColors(this);
    const column = field.values;
    writeContinuousColors(colors, column, domain, colormap);
    // The ink's mix of values reads each cell's place on the map, made only
    // when it draws them.
    recordInkColoring(colors, {
      field: 'continuous',
      cells: n,
      colorMap: colormap.colors,
      readValues: () => {
        const positions = new Float32Array(n);
        writeContinuousPositions(positions, column, domain);
        return positions;
      },
    });
  }

  /**
   * Make a categorical field's colors, visibility and filter switch where
   * it has none (its default colors, every category shown, filtering on),
   * and check them: each array once (`category-state.js`).
   * @this {import('../core/data-state.js').DataState}
   */
  ensureCategoryMetadata(field) {
    requireCategoryField(field);
    checkCategoryState(field);
    if (field._categoryFilterEnabled === undefined) {
      field._categoryFilterEnabled = true;
    } else {
      requireBoolean(field._categoryFilterEnabled, 'Category filter enabled');
    }
  }

  /** @this {import('../core/data-state.js').DataState} */
  updateColorsCategorical(field) {
    const n = this.pointCount;
    requireCategoryField(field);
    const codes = field.codes;

    if (
      !isCategoricalCodes(codes)
      || codes.length !== n
      || !(this.colorsArray instanceof Uint8Array)
      || this.colorsArray.length !== n * 4
      || !(this.categoryTransparency instanceof Uint8Array)
      || this.categoryTransparency.length !== n
    ) {
      throw new TypeError('Category coloring requires complete category, color, and transparency buffers.');
    }
    this.ensureCategoryMetadata(field);
    this._writeCategoryColors(field);
  }

  /**
   * Write every cell's category color (hidden categories in gray), opaque but
   * for the missing value's gray, drawn beneath (`BENEATH_ALPHA_BYTE`).
   * Visibility is not written: every caller recomputes it next
   * (`computeGlobalVisibility`), which publishes the transparency from the
   * mask and every filter, so a transparency written here would be
   * overwritten before anything read it (and would withdraw the visibility
   * result the pass can reuse).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field Category field with resolved colors and visibility.
   */
  _writeCategoryColors(field) {
    const n = this.pointCount;
    const codes = field.codes;
    const numCats = field.categories.length;
    const catColors = field._categoryColors;
    const catVisible = field._categoryVisible;
    requireCategoryCodesInInventory(
      codes,
      numCats,
      index => `Category code ${index} is outside the category inventory.`
    );
    const missingCode = missingCategoryCode(codes);

    // One RGBA word per code, resolved once: every cell of a category gets
    // identical bytes, so the per-cell loop is one table read. Slot `numCats`
    // holds the missing-value color.
    const rgbaBytes = new Uint8Array((numCats + 1) * 4);
    for (let code = 0; code <= numCats; code++) {
      let r, g, b;
      // A missing value's gray is drawn beneath the categorized cells.
      let layer = 255;
      if (code === numCats) {
        r = NEUTRAL_GRAY_UINT8; g = NEUTRAL_GRAY_UINT8; b = NEUTRAL_GRAY_UINT8;
        layer = BENEATH_ALPHA_BYTE;
      } else if (catVisible[code] === 0) {
        r = g = b = 128; // gray in uint8
      } else {
        r = catColors[code * 3];
        g = catColors[code * 3 + 1];
        b = catColors[code * 3 + 2];
      }
      const j = code * 4;
      rgbaBytes[j] = r;
      rgbaBytes[j + 1] = g;
      rgbaBytes[j + 2] = b;
      rgbaBytes[j + 3] = layer;
    }
    // Byte-identical words in both views, so platform byte order is moot.
    const rgbaWords = new Uint32Array(rgbaBytes.buffer);
    const colors = writableColors(this);
    recordInkColoring(colors, CATEGORICAL_INK_COLORING);
    if (colors.byteOffset % 4 !== 0) {
      for (let i = 0; i < n; i++) {
        const code = codes[i];
        const slot = code === missingCode ? numCats : code;
        const j = i * 4;
        const k = slot * 4;
        colors[j] = rgbaBytes[k];
        colors[j + 1] = rgbaBytes[k + 1];
        colors[j + 2] = rgbaBytes[k + 2];
        colors[j + 3] = rgbaBytes[k + 3];
      }
      return;
    }
    const colorWords = new Uint32Array(colors.buffer, colors.byteOffset, n);
    if (codes instanceof Uint32Array) {
      for (let i = 0; i < n; i++) {
        const code = codes[i];
        colorWords[i] = rgbaWords[code === missingCode ? numCats : code];
      }
      return;
    }
    // Uint8 and Uint16 codes index tables spanning their whole dtype, the
    // missing code's entry holding the missing-value slot, so each cell is
    // one table read and no comparison.
    const wordBySpan = new Uint32Array(missingCode + 1);
    wordBySpan.set(rgbaWords.subarray(0, numCats));
    wordBySpan[missingCode] = rgbaWords[numCats];
    for (let i = 0; i < n; i++) colorWords[i] = wordBySpan[codes[i]];
  }

  /** @this {import('../core/data-state.js').DataState} */
  clearCentroids() {
    this.centroidCount = 0;
    this.centroidPositions = null;
    this.centroidColors = null; // RGBA uint8
    this.centroidLabels = [];
    this._removeLabelsForView(this.activeViewId);
    if (this.viewer && typeof this.viewer.setCentroidLabels === 'function') {
      this.viewer.setCentroidLabels([], this.activeViewId);
    }
    this._pushCentroidsToViewer();
    this._syncActiveContext();
  }

  /**
   * Do ahead, in slices, the dataset-length work activating a loaded
   * category field would otherwise do in one task: its per-category totals
   * and its centroids for the active view's layout (the ones
   * `buildCentroidsForField` computes when they are missing). Each slice
   * takes about `ACTIVATION_SLICE_MS` of main-thread time and a macrotask
   * runs between slices, so activating a field of any size never holds the
   * main thread for one long task. The results are the ones the activation
   * computes (the same additions in the same order), kept where it looks for
   * them; a result is kept only while its field, codes, layout and positions
   * are still the current ones.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field - A loaded category field of this dataset.
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<void>}
   */
  async prepareCategoryFieldActivation(field, { signal = null } = {}) {
    requireCategoryField(field);
    const codes = field.codes;
    if (!isCategoricalCodes(codes) || codes.length !== this.pointCount) return;
    const slices = { signal, sliceMs: ACTIVATION_SLICE_MS, yieldToMacrotask };
    const generation = this._datasetGeneration;
    await prepareCategoryTotals(codes, field.categories.length, slices);
    if (this._datasetGeneration !== generation || field.codes !== codes) return;

    // A view that shows no layout has no centroid to prepare.
    const layoutKey = this.getViewLayoutKey(this.activeViewId);
    const centroidsByLayout = field.centroidsByLayout;
    if (
      layoutKey === null ||
      !(centroidsByLayout instanceof Map) ||
      centroidsByLayout.has(layoutKey) ||
      field._isUserDefined === true ||
      typeof this.dimensionManager?.getResidentPositions !== 'function'
    ) {
      return;
    }
    const dimension = this.dimensionManager.getLayout(layoutKey).dimension;
    const positions = this.dimensionManager.getResidentPositions(layoutKey);
    if (!(positions instanceof Float32Array) || positions.length !== this.pointCount * dimension) return;
    const centroids = await computeCentroidsForDimensionInSlices(
      codes, field.categories, positions, dimension, slices
    );
    if (
      this._datasetGeneration !== generation ||
      field.codes !== codes ||
      field.centroidsByLayout !== centroidsByLayout ||
      centroidsByLayout.has(layoutKey) ||
      this.dimensionManager.getResidentPositions(layoutKey) !== positions
    ) {
      return;
    }
    centroidsByLayout.set(layoutKey, centroids);
    if (!(field._normalizedLayouts instanceof Set)) field._normalizedLayouts = new Set();
    field._normalizedLayouts.add(layoutKey);
  }

  /**
   * Build a category field's centroids for the layout a view shows, as the
   * active centroids. A view that shows no layout (`layoutKey` null) has no
   * centroid: the active ones are cleared.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field
   * @param {{viewId: string, layoutKey: string|null}} options
   */
  buildCentroidsForField(field, options) {
    requireCategoryField(field);
    if (
      options === null
      || typeof options !== 'object'
      || Array.isArray(options)
      || Object.keys(options).sort().join(',') !== 'layoutKey,viewId'
      || typeof options.viewId !== 'string'
      || options.viewId.length === 0
      || (options.layoutKey !== null
        && (typeof options.layoutKey !== 'string' || options.layoutKey.length === 0))
    ) {
      throw new TypeError(
        'Centroid construction requires exactly one nonempty viewId and a nonempty layoutKey or null.'
      );
    }
    if (options.layoutKey === null) {
      this.clearCentroids();
      return;
    }
    if (
      !this.dimensionManager
      || typeof this.dimensionManager.getLayout !== 'function'
      || typeof this.dimensionManager.getNormTransform !== 'function'
    ) {
      throw new TypeError('Centroid construction requires the current DimensionManager.');
    }
    // Centroids belong to the layout they are built for, and carry exactly
    // its dimension's coordinates.
    const layoutKey = options.layoutKey;
    const currentDim = this.dimensionManager.getLayout(layoutKey).dimension;
    const centroidsByLayout = field.centroidsByLayout;
    if (!(centroidsByLayout instanceof Map)) {
      throw new TypeError('Category field centroidsByLayout must be a Map.');
    }

    // A dataset field without centroids for this layout (an embedding the
    // data mapping enabled, a synthetic representation) gets them from its
    // codes and the layout's resident normalized positions, once; they are
    // cached on the field like the dataset's own. User-defined fields
    // recompute through their registry before this runs.
    if (
      !centroidsByLayout.has(layoutKey) &&
      field._isUserDefined !== true &&
      typeof this.dimensionManager.getResidentPositions === 'function'
    ) {
      const positions = this.dimensionManager.getResidentPositions(layoutKey);
      const codes = field.codes;
      if (
        positions instanceof Float32Array &&
        isCategoricalCodes(codes) &&
        codes.length === this.pointCount &&
        positions.length === this.pointCount * currentDim
      ) {
        centroidsByLayout.set(
          layoutKey,
          computeCentroidsForDimension(codes, field.categories, positions, currentDim)
        );
        if (!(field._normalizedLayouts instanceof Set)) field._normalizedLayouts = new Set();
        field._normalizedLayouts.add(layoutKey);
      }
    }

    // Get centroids for this layout
    const centroids = centroidsByLayout.has(layoutKey)
      ? centroidsByLayout.get(layoutKey)
      : [];
    if (!Array.isArray(centroids)) {
      throw new TypeError(`Category centroids for layout "${layoutKey}" must be an array.`);
    }
    const categories = field.categories;
    this.ensureCategoryMetadata(field);
    const catColors = field._categoryColors;
    const catIndexByName = new Map();
    categories.forEach((category, index) => {
      if (catIndexByName.has(category)) {
        throw new TypeError('Centroid category inventory must not contain duplicates.');
      }
      catIndexByName.set(category, index);
    });
    for (let centroidIndex = 0; centroidIndex < centroids.length; centroidIndex++) {
      const centroid = centroids[centroidIndex];
      if (
        centroid === null
        || typeof centroid !== 'object'
        || Array.isArray(centroid)
        || !Array.isArray(centroid.position)
        || centroid.position.length !== currentDim
        || !Number.isSafeInteger(centroid.n_points)
        || centroid.n_points < 1
      ) {
        // A centroid is the center of the cells of a category that holds
        // some; a category no cell holds has none.
        throw new TypeError(
          `Centroid ${centroidIndex} must contain an exact ${currentDim}D position and a positive point count.`
        );
      }
      for (let coordinate = 0; coordinate < centroid.position.length; coordinate++) {
        if (!Number.isFinite(centroid.position[coordinate])) {
          throw new TypeError(
            `Centroid ${centroidIndex} coordinate ${coordinate} must be finite.`
          );
        }
      }
      if (!catIndexByName.has(centroid.category)) {
        throw new RangeError(`Centroid ${centroidIndex} references an unknown category.`);
      }
    }

    // Lazy normalization: normalize this layout's centroids if not already
    // done. Each layout has its own normalization transform, so the record is
    // per layout. This keeps centroids correctly positioned regardless of
    // which layout was loaded first or when switching between layouts.
    if (centroids.length > 0) {
      if (field._normalizedLayouts === null || field._normalizedLayouts === undefined) {
        field._normalizedLayouts = new Set();
      } else if (!(field._normalizedLayouts instanceof Set)) {
        throw new TypeError('Centroid normalization state must be a Set.');
      }

      // Check if this centroid array needs normalization
      if (!field._normalizedLayouts.has(layoutKey)) {
        const normTransform = this.dimensionManager.getNormTransform(layoutKey);
        if (
          !normTransform
          || typeof normTransform !== 'object'
          || !Array.isArray(normTransform.center)
          || normTransform.center.length !== 3
          || normTransform.center.some((coordinate) => !Number.isFinite(coordinate))
          || !Number.isFinite(normTransform.scale)
          || normTransform.scale <= 0
        ) {
          throw new TypeError('Centroid normalization transform is unavailable or invalid.');
        }
        const { center, scale } = normTransform;
        const [cx, cy, cz] = center;

        // Normalize each centroid's position in-place
        for (const c of centroids) {
          const p = c.position;
          if (p.length >= 1) p[0] = (p[0] - cx) * scale;
          if (p.length >= 2) p[1] = (p[1] - cy) * scale;
          if (p.length >= 3) p[2] = (p[2] - cz) * scale;
        }

        field._normalizedLayouts.add(layoutKey);
      }
    }

    // Determine the native dimension of these centroids (from position array length)
    const nativeDim = currentDim;

    const viewKey = options.viewId;
    this.centroidCount = centroids.length;
    // A label element a category only while the view shows labels
    // (`_syncCentroidLabelsShown` makes them when they turn on): a field of a
    // million categories would make a million elements on every switch and
    // filter, shown or not (measured: 33_decisions_actions_domains_and_history.md).
    const allowLabels = this.viewer?.getCentroidFlags?.(String(viewKey))?.labels === true;

    this.centroidPositions = new Float32Array(this.centroidCount * 3);
    this.centroidColors = new Uint8Array(this.centroidCount * 4); // RGBA uint8

    this.centroidLabels = [];
    if (this.labelLayer) this._removeLabelsForView(viewKey);

    // Pre-compute counts so centroids/labels respect visibility immediately
    // Only compute and save counts when building for the active view, as
    // computeCategoryCountsForField uses active view's transparency/filters
    const isActiveView = viewKey === String(this.activeViewId);
    if (isActiveView) {
      const counts = this.computeCategoryCountsForField(field);
      if (counts) {
        field._categoryCounts = counts;
        this._activeCategoryCounts = counts;
      }
    }

    for (let i = 0; i < centroids.length; i++) {
      const c = centroids[i];
      const pos = c.position;

      // Pad lower-dimensional positions to 3D for rendering
      // 1D: [x] -> [x, 0, 0]
      // 2D: [x, y] -> [x, y, 0]
      // 3D: [x, y, z] -> [x, y, z]
      this.centroidPositions[3 * i] = pos[0];
      this.centroidPositions[3 * i + 1] = nativeDim >= 2 ? pos[1] : 0;
      this.centroidPositions[3 * i + 2] = nativeDim >= 3 ? pos[2] : 0;

      const idx = catIndexByName.get(c.category);
      // RGBA bytes: the category's color, opaque.
      const colBase = i * 4;
      this.centroidColors[colBase] = catColors[idx * 3];
      this.centroidColors[colBase + 1] = catColors[idx * 3 + 1];
      this.centroidColors[colBase + 2] = catColors[idx * 3 + 2];
      this.centroidColors[colBase + 3] = 255; // full alpha

      // Store 3D position for labels
      const pos3D = [
        this.centroidPositions[3 * i],
        this.centroidPositions[3 * i + 1],
        this.centroidPositions[3 * i + 2]
      ];

      if (allowLabels && this.labelLayer) {
        const el = document.createElement('div');
        el.className = 'centroid-label';
        el.dataset.viewId = viewKey;
        el.textContent = String(c.category);
        this.labelLayer.appendChild(el);
        this.centroidLabels.push({ el, position: pos3D });
      }
    }
    if (typeof this.viewer.setCentroidLabels === 'function') {
      this.viewer.setCentroidLabels(this.centroidLabels, viewKey);
    }
  }

  /**
   * Whether `field` is a gene: one of the var fields of the state or of a kept view.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _isGeneField(field) {
    if ((this.varData?.fields ?? []).includes(field)) return true;
    for (const context of this.viewContexts?.values?.() ?? []) {
      if ((context?.varData?.fields ?? []).includes(field)) return true;
    }
    return false;
  }

  /** @this {import('../core/data-state.js').DataState} */
  updateLegendState(field) {
    if (
      field === null
      || typeof field !== 'object'
      || (field.kind !== 'continuous' && field.kind !== 'category')
    ) {
      throw new TypeError('Legend state requires a category or continuous field.');
    }
    if (field.kind === 'continuous') {
      const meta = this.ensureContinuousMetadata(field);
      const colorDomain = this.getContinuousColorDomain(field);
      const colorbarMin = colorDomain.min;
      const colorbarMax = colorDomain.max;
      const colormap = requireColormap(field._colormapId);
      const colorStops = getCssStopsForColormap(colormap.id);
      return {
        kind: 'continuous',
        stats: meta.stats,
        // The smallest and largest positive values: a log scale's domain,
        // and the range a log-spaced filter slider covers.
        positiveStats: meta.positiveStats,
        filter: meta.filter,
        scale: colorDomain.scale,
        logEnabled: field._useLogScale === true,
        colorStops,
        colormap: {
          id: colormap.id,
          label: colormap.label
        },
        colorbar: {
          min: colorbarMin,
          max: colorbarMax,
          usingFilter: colorDomain.usingFilter,
          scale: colorDomain.scale,
          centered: colorDomain.centered
        },
        // A gene read for a sample of the open cells (`field/gene-sample.js`):
        // the others are gray, not read; a legend (and a figure's) says so.
        geneSample: this._isGeneField(field) ? geneSampleOfLegend(this.getGeneSample?.() ?? null) : null,
        // What a gene's values are in (Data mapping › Expression values):
        // the transform shown, `{normalize, log1p}`; null as stored, for an
        // obs field, and for a gene made in the app (it keeps its values).
        // The legend names them with `geneValueLabel` / `transformUnits`.
        values: this._isGeneField(field) && field._isUserDefined !== true
          ? shownValuesOrNull(this.getShownExpressionTransform?.() ?? RAW_VALUES)
          : null,
        // Gray for zero: the switch (`enabled`), whether it changes this
        // field (`applies`: a gene with no negative value), and whether its
        // zeros are drawn gray now (`drawn`: the switch on a linear scale,
        // or a log scale, where 0 has no logarithm).
        zeroGray: zeroGrayOfLegend(field, meta.stats, this._isGeneField(field), colorDomain.scale)
      };
    }
    this.ensureCategoryMetadata(field);
    const counts = field._categoryCounts || null;
    return {
      kind: 'category',
      categories: field.categories,
      colors: field._categoryColors,
      visible: field._categoryVisible,
      picker: COLOR_PICKER_PALETTE,
      counts
    };
  }

  /** @this {import('../core/data-state.js').DataState} */
  applyContinuousFilter(fieldIndex, newMin, newMax) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    const meta = this.ensureContinuousMetadata(field);
    const stats = meta.stats;
    const next = requireFiniteRange(
      { min: newMin, max: newMax },
      'Continuous filter range',
      stats
    );
    field._continuousFilter.min = next.min;
    field._continuousFilter.max = next.max;
    this.computeGlobalVisibility();
  }

  /** @this {import('../core/data-state.js').DataState} */
  resetContinuousFilter(fieldIndex) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    const meta = this.ensureContinuousMetadata(field);
    field._continuousFilter.min = meta.stats.min;
    field._continuousFilter.max = meta.stats.max;
    this.computeGlobalVisibility();
  }

  /** @this {import('../core/data-state.js').DataState} */
  setContinuousColorRescale(fieldIndex, enabled) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    requireBoolean(enabled, 'Continuous color rescale');
    this.ensureContinuousMetadata(field);
    if (field._useLogScale) {
      computeContinuousDomain(
        { ...field, _useFilterColorRange: enabled },
        {
          stats: field._continuousStats,
          colorRange: field._continuousColorRange,
          positiveStats: field._positiveStats
        },
        true
      );
    }
    field._useFilterColorRange = enabled;
    this.updateColorsContinuous(field);
    this._pushColorsToViewer();
    this._syncActiveContext();
    this._notifyColorChange(field);
  }

  /** @this {import('../core/data-state.js').DataState} */
  setContinuousColorRange(fieldIndex, min, max) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    const meta = this.ensureContinuousMetadata(field);
    const nextRange = requireFiniteRange(
      { min, max },
      'Continuous color range',
      meta.stats
    );
    if (field._useFilterColorRange && field._useLogScale) {
      computeContinuousDomain(
        { ...field, _continuousColorRange: nextRange },
        { ...meta, colorRange: nextRange },
        true
      );
    }
    field._continuousColorRange = nextRange;
    if (field._useFilterColorRange) {
      this.updateColorsContinuous(field);
      this._pushColorsToViewer();
      this._syncActiveContext();
    }
    this._notifyColorChange(field);
  }

  /** @this {import('../core/data-state.js').DataState} */
  setContinuousLogScale(fieldIndex, enabled) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    requireBoolean(enabled, 'Continuous log scale');
    const meta = this.ensureContinuousMetadata(field);
    if (enabled) computeContinuousDomain(field, meta, true);
    field._useLogScale = enabled;
    this.updateColorsContinuous(field);
    this._pushColorsToViewer();
    this._syncActiveContext();
    this._notifyColorChange(field);
  }

  /**
   * Gray for zero on or off for a continuous field (the legend's switch):
   * on, a gene's zeros are drawn in the theme's gray beneath the expressing
   * cells; off (the default), in the color scale's lowest color
   * (`updateColorsContinuous`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {number} fieldIndex
   * @param {boolean} enabled
   */
  setContinuousZeroGray(fieldIndex, enabled) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    requireBoolean(enabled, 'Continuous gray for zero');
    this.ensureContinuousMetadata(field);
    field._zeroGray = enabled;
    this.updateColorsContinuous(field);
    this._pushColorsToViewer();
    this._syncActiveContext();
    this._notifyColorChange(field);
  }

  /** @this {import('../core/data-state.js').DataState} */
  setContinuousColormap(fieldIndex, colormapId) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    const colormap = requireColormap(colormapId);
    this.ensureContinuousMetadata(field);
    field._colormapId = colormap.id;
    this.updateColorsContinuous(field);
    this._pushColorsToViewer();
    this._syncActiveContext();
    this._notifyColorChange(field);
  }

  /** @this {import('../core/data-state.js').DataState} */
  getContinuousColormaps() {
    return CONTINUOUS_COLORMAPS;
  }

  /**
   * A field's colors changed (a category recolored, a color scale set):
   * what draws them (the legend) follows, whoever changed them (a control,
   * an undo, an agent, a notebook).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field
   */
  _notifyColorChange(field) {
    this.emit('colors:changed', { field });
  }

}

Object.assign(DataStateColorMethods.prototype, colorOutlierMethods);

export class ColorManager extends BaseManager {
  constructor(coordinator) {
    super(coordinator);
  }
}
