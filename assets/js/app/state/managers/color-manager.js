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
  SIGNED_COLORMAP_ID
} from '../../../data/palettes.js';
import { colormapOnBackground } from '../../../rendering/scale-on-background.js';
import { NEUTRAL_GRAY_UINT8, UNTICKED_GRAY_UINT8 } from '../../../rendering/neutral-gray.js';
import { requireCategoryCodesInInventory } from '../../../data/category-codes.js';
import { isReadFromFile } from '../../utils/field-identity.js';
import { checkCategoryState, labelsChecked, markLabelsChecked } from '../../utils/category-state.js';
import { categoryOrderOf } from '../../utils/category-order.js';
import { smallGroupLayers } from '../../utils/small-groups.js';
import {
  computeCentroidsForDimension,
  computeCentroidsForDimensionInSlices,
} from '../../registries/user-defined-fields/centroids.js';
import { categoryTotals, prepareCategoryTotals, tallyVisibleByCode } from './field/summary.js';
import { genesRead } from './field/genes-read.js';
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
import { isRawValues, proteinValuesOf } from '../../../data/expression-transform.js';
import { countsAntibodies } from '../../../data/modality-roles.js';
import { colorOutlierMethods } from './color-outliers.js';
import {
  holdsPublishedCategoryColors,
  recordCategoryColors,
  recordInkColoring,
  writableColors,
} from './per-cell-array-ownership.js';
import { isCategoricalCodes, missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { BENEATH_ALPHA_BYTE } from '../../../rendering/alpha-visibility.js';
import { isColumnForm } from '../../../data/column-forms.js';
import { CATEGORICAL_INK_COLORING } from '../../../rendering/ink/ink-coloring.js';
import { ContractError } from '../../../utils/errors.js';
import { requireDisplayTransform, shownCoordinate } from '../../../data/display-transform.js';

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
  return isRawValues(transform) && proteinValuesOf(transform) === 'raw' ? null : transform;
}

function requireBoolean(value, context) {
  if (typeof value !== 'boolean') {
    throw new ContractError('color-flag', `${context} must be exactly true or false.`);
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
    throw new ContractError('color-field-kind', 'Continuous color operations require a continuous field.');
  }
  if (
    !(field.values instanceof Float32Array)
    && !(field.values instanceof Float64Array)
    && !isColumnForm(field.values)
  ) {
    throw new ContractError('color-field-values', 'Continuous field values must be a Float32Array or Float64Array.');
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
    throw new ContractError('color-range', `${context} must contain exactly finite min and max values.`);
  }
  if (range.min > range.max) {
    throw Object.assign(new RangeError(`${context} min must not exceed max.`), { code: 'color-range-order' });
  }
  if (
    bounds !== null
    && (range.min < bounds.min || range.max > bounds.max)
  ) {
    throw Object.assign(new RangeError(`${context} must stay within the field data range.`), { code: 'color-range-outside-data' });
  }
  return range;
}

export function requireColormap(colormapId) {
  if (typeof colormapId !== 'string' || colormapId.length === 0) {
    throw new ContractError('colormap-id', 'Continuous colormap id must be a nonempty string.');
  }
  const colormap = CONTINUOUS_COLORMAPS.find(entry => entry.id === colormapId);
  if (!colormap) {
    throw Object.assign(new RangeError(`Continuous colormap "${colormapId}" is not supported.`), { code: 'colormap-unknown' });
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
  ) {
    throw new ContractError('color-field-kind', 'Category color operations require a category field.');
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
      throw new ContractError('category-value-type',
        `Category ${index} must be a string, finite number, or boolean.`
      );
    }
    if (categories.has(category)) {
      throw new ContractError('category-value-twice', `Category ${index} duplicates an existing category label.`);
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
 * 0 and not the midpoint of the range (`centered`). A signed column's is
 * (`signed`: 0 says something of it) whatever its domain spans.
 */
function computeContinuousDomain(field, meta, useLog, { diverging = false, signed = false } = {}) {
  const useFilterRange = field._useFilterColorRange;
  const baseDomain = useFilterRange ? meta.colorRange : meta.stats;
  let domainMin = baseDomain.min;
  let domainMax = baseDomain.max;
  let centered = false;

  if (useLog) {
    const positive = meta.positiveStats;
    if (positive === null) {
      throw Object.assign(new RangeError('Log color scale requires at least one positive field value.'), { code: 'color-log-no-positive' });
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
  } else if (diverging && (signed || (domainMin < 0 && domainMax > 0))) {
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
      throw Object.assign(new RangeError('Continuous field values must match the current point count.'), { code: 'color-values-length' });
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
        throw Object.assign(new RangeError('Continuous field statistics do not match its values.'), { code: 'color-statistics-differ' });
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
        throw Object.assign(new RangeError('Continuous positive statistics do not match its values.'), { code: 'color-statistics-differ' });
      }
      positiveStats = null;
    } else {
      requireFiniteRange(field._positiveStats, 'Continuous positive statistics');
      if (
        field._positiveStats.min <= 0
        || field._positiveStats.min !== computedPositiveStats?.min
        || field._positiveStats.max !== computedPositiveStats?.max
      ) {
        throw Object.assign(new RangeError('Continuous positive statistics do not match its values.'), { code: 'color-statistics-differ' });
      }
      positiveStats = field._positiveStats;
    }

    // A log scale and gray for zero are a person's settings only
    // (`setContinuousLogScale`, `setContinuousZeroGray`, a session's): unset,
    // the colors pass reads the field's default (`_logScaleOn`,
    // `_zeroGrayOn`), which follows the data mapping, so it is never
    // written here, where a filter pass would need the mapping too.
    if (field._useLogScale !== undefined) requireBoolean(field._useLogScale, 'Continuous log scale');
    if (field._zeroGray !== undefined) requireBoolean(field._zeroGray, 'Continuous gray for zero');

    // So is the color map: unset, it is the field's default (`colormapOf`).
    if (field._colormapId !== undefined) requireColormap(field._colormapId);

    let filterEnabled;
    if (field._filterEnabled === undefined) {
      filterEnabled = true;
    } else {
      filterEnabled = requireBoolean(field._filterEnabled, 'Continuous filter enabled');
    }

    if (field._useLogScale === true) {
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
    return computeContinuousDomain(field, meta, this._logScaleOn(field, meta.positiveStats), {
      diverging: this.colormapOf(field).diverging === true, signed: this._isSignedColumn(field),
    });
  }

  /**
   * The computed columns whose numbers have a sign that says something (0 is
   * no change, no activity, as the control genes), by the key the page lists
   * each under, with what is above 0 and below it of one that compares two
   * groups, told after every mount (`app/compute/computed-data.js`
   * `signedColumnsOf`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyMap<string, () => {above: string, below: string}|null>} columns
   */
  adoptSignedColumns(columns) {
    this._signedColumns = columns;
  }

  /** What is above 0 and below it in a signed column of two groups, or null. @this {import('../core/data-state.js').DataState} @param {any} field */
  _signedEnds(field) {
    return this._isSignedColumn(field) ? this._signedColumns.get(field._originalKey || field.key)() : null;
  }

  /** @this {import('../core/data-state.js').DataState} @param {any} field @returns {boolean} */
  _isSignedColumn(field) {
    return this._signedColumns?.has(field?._originalKey || field?.key) === true && field._isUserDefined !== true && !this._isGeneField(field);
  }

  /**
   * The color map `field` is drawn in: the one set (the legend, a session, a
   * copy's source), else its default, which is a diverging one for a signed
   * column, whose middle is 0, and Viridis for every other field. A default
   * is never written on the field: it is as true in every view, after an undo
   * and in a session opened again.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {any} field
   * @returns {(typeof CONTINUOUS_COLORMAPS)[number]}
   */
  colormapOf(field) {
    return requireColormap(field._colormapId ?? this._defaultColormapId(field));
  }

  /** @this {import('../core/data-state.js').DataState} */
  _defaultColormapId(field) {
    return this._isSignedColumn(field) ? SIGNED_COLORMAP_ID : DEFAULT_COLORMAP_ID;
  }

  /**
   * Whether `field` is colored on a log scale: a person's setting, else its
   * default, which is on for a gene shown as the counts its matrix holds
   * (Data mapping › Genes, "· counts", its values as stored) where a cell has
   * one. A few cells hold most of the range of a gene's counts, so on a
   * linear scale nearly every cell that expresses it is drawn in the lowest
   * colors. Logged and normalized values are spread already, and every other
   * field is linear. So is a gene whose zeros a person asked to see colored
   * (`_zeroGray`), for a log scale has no color for a 0. A copy of a gene
   * takes it as it stands (`duplicateField`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {any} field
   * @param {{min: number, max: number}|null} positiveStats - Its values above 0 (`ensureContinuousMetadata`)
   */
  _logScaleOn(field, positiveStats) {
    return field._useLogScale ?? (
      positiveStats !== null && field._zeroGray !== false && this._isCountsGene(field) && isRawValues(this.valuesShownOf(field))
    );
  }

  /**
   * Gray for zero as it stands for `field`: a person's setting, else its
   * default, which is on for a gene of the data, where most cells are 0 and,
   * drawn in the scale's lowest color over the cells that express the gene,
   * would hide them, and off for every other field, whose 0 is a value as any
   * other. A copy of a gene takes it as it stands (`duplicateField`).
   * @this {import('../core/data-state.js').DataState}
   */
  _zeroGrayOn(field) {
    return field._zeroGray ?? (isReadFromFile(field) && this._isGeneField(field));
  }

  /**
   * Whether `field` is a gene of the mapped matrix, or a feature of another
   * modality (not a field made in the app), and its matrix holds counts.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _isCountsGene(field) {
    return isReadFromFile(field)
      && this._isGeneField(field)
      && this.mappingMatrixHoldsCounts(this.mappingOfGeneField(field)) === true;
  }

  /**
   * The legend's word on a gene's raw counts (`updateLegendState`): shown as
   * counts, and the totals field that normalizing them would divide by
   * when the file has one (null otherwise: no one-click offer; a column only
   * named like one is asked of the file, and the legend told once it answers,
   * `redrawForTotalsKnown`); of a protein, whether its centered log ratio is
   * one click away (`clr`), and
   * its values by dsb, where they are computed or stored (`dsb`): each
   * unless it is what the protein is shown in.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _rawCountsOfLegend(field) {
    const mapping = this.mappingOfGeneField(field);
    const rawCounts = this._isCountsGene(field) && isRawValues(this.valuesShownOf(field));
    const modality = mapping?.modality ?? null;
    if (countsAntibodies(modality) && this._isGeneField(field)) {
      const { offered, now, dsb } = this.proteinValuesOf(/** @type {string} */ (modality));
      return { rawCounts, normalizeTotals: null, clr: offered && now !== 'clr', dsb: dsb === null && now !== 'dsb' };
    }
    const offered = rawCounts && this.expressionTransformOffer(mapping).offered;
    const plan = offered && mapping === this.dataMapping ? this.cellTotalsPlan() : null;
    // Unanswered, the legend offers nothing; the next one drawn asks again.
    if (plan !== null && plan.unasked !== null) void this.settledTotalsPlan().catch(() => {});
    return { rawCounts, normalizeTotals: plan?.field ?? null, clr: false, dsb: false };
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
   * Gray for zero as it is drawn for `field` on a color range of `scale`:
   * the switch as it stands (`enabled`, `_zeroGrayOn`), whether it changes
   * this field (`applies`, `_zeroGrayApplies`), and whether the field's zeros
   * are gray now (`drawn`: the switch on, or a log scale, where 0 has no
   * logarithm).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} field
   * @param {boolean} expression
   * @param {'linear'|'log'} scale
   * @private
   */
  _zeroGrayOf(field, expression, scale) {
    const enabled = this._zeroGrayOn(field);
    const applies = this._zeroGrayApplies(field, expression);
    return Object.freeze({ enabled, applies, drawn: applies && (scale === 'log' || enabled) });
  }

  /**
   * The colors `field` is drawn in on `background`, lowest to highest: its
   * color map (`colormapOf`), which while the field's zeros are gray starts
   * where it stands out more than they do
   * (`rendering/scale-on-background.js`). With the zeros in the scale, and
   * for a field whose 0 is a value as any other, it is the whole map.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {any} field
   * @param {{background?: ArrayLike<number>, expression?: boolean}} [options]
   * @returns {(typeof CONTINUOUS_COLORMAPS)[number]}
   */
  drawnColormapOf(field, { background = this._cellBackground, expression = this._isGeneField(field) } = {}) {
    const colormap = this.colormapOf(field);
    const { scale } = this.getContinuousColorDomain(field);
    return this._zeroGrayOf(field, expression, scale).drawn ? colormapOnBackground(colormap, background) : colormap;
  }

  /**
   * Write every cell's color for a continuous field: RGB from the field's
   * colormap and domain, opaque, in one pass (visibility is the
   * transparency's alone). While its zeros are gray, the colormap is the part
   * of it that stands out more on the background (`drawnColormapOf`).
   *
   * A gene's 0 is a value: with gray for zero off it takes the color
   * scale's lowest color, as every other value takes its own. With it on
   * (`_zeroGrayOn`: on by default for a gene), a gene's cells that do not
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
    const n = this.pointCount;
    if (
      !(this.colorsArray instanceof Uint8Array)
      || this.colorsArray.length !== n * 4
    ) {
      throw new ContractError('color-buffer', 'Continuous coloring requires a complete color buffer.');
    }
    const domain = this._continuousCellsOf(field, { expression, readRows });
    const colormap = this.drawnColormapOf(field, { expression });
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
   * How `writeContinuousColors` reads the cells of `field`: its color range,
   * the value its gray cells lie at or below, and the cells it is read for.
   *
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _continuousCellsOf(field, { expression, readRows = null }) {
    const scale = this.getContinuousColorDomain(field);
    // On a log scale the non-positive cells are gray already: no floor
    // beyond that.
    const floored = scale.scale === 'linear' && this._zeroGrayOf(field, expression, scale.scale).drawn
      ? { ...scale, neutralAtOrBelow: 0 }
      : scale;
    // A gene read for a sample of the open cells has no value on the others
    // (`geneSampleOfField`): they are drawn as not read, whatever the column
    // holds there (a dense column cannot tell them from a missing value).
    const sample = this._isGeneField(field) ? this.geneSampleOfField(field) : null;
    const read = Math.min(sample === null ? this.pointCount : sample.cells, readRows ?? this.pointCount);
    return read === this.pointCount ? floored : { ...floored, readRows: read };
  }

  /**
   * How view `viewId` is colored on another background than the screen's, a
   * figure's own paper: there its scale starts elsewhere (`drawnColormapOf`).
   * Null where that changes nothing.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @param {ArrayLike<number>} background - sRGB, channels 0..1
   * @returns {{colorMap: number[][], colorsOf: (colors: Uint8Array, cells?: ArrayLike<number>|null) => Uint8Array}|null}
   *   The scale's colors, lowest to highest, and what the cells `colors`
   *   (RGBA8) holds are drawn in: every cell, or those `cells` names
   */
  coloringOnBackground(viewId, background) {
    const field = this._continuousFieldOf(viewId);
    if (field === null) return null;
    const colormap = this.drawnColormapOf(field, { background });
    if (colormap === this.drawnColormapOf(field)) return null;
    return {
      colorMap: colormap.colors,
      colorsOf: (colors, cells = null) => {
        const { readRows: _every, ...domain } = this._continuousCellsOf(field, { expression: this._isGeneField(field) });
        const values = cells === null ? field.values : field.values.constructor.from(cells, cell => field.values[cell]);
        const own = new Uint8Array(colors.length);
        writeContinuousColors(own, values, domain, colormap);
        // A cell stays in the layer it is drawn in: one not read holds no value to say so.
        for (let at = 3; at < own.length; at += 4) own[at] = colors[at];
        return own;
      },
    };
  }

  /**
   * The continuous field a view is colored by, once it is read; else null.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _continuousFieldOf(viewId) {
    const view = viewId === this.activeViewId ? this : this.viewContexts.get(viewId);
    const shown = view?.activeFieldSource === 'var'
      ? view.varData?.fields?.[view.activeVarFieldIndex]
      : view?.obsData?.fields?.[view.activeFieldIndex];
    return shown?.loaded === true && shown.kind === 'continuous' ? shown : null;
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
      throw new ContractError('color-buffer', 'Category coloring requires complete category, color, and transparency buffers.');
    }
    this.ensureCategoryMetadata(field);
    this._writeCategoryColors(field);
  }

  /**
   * Write every cell's category color and, in its alpha byte, the layer it is
   * drawn in: the missing value's gray beneath (`BENEATH_ALPHA_BYTE`), and
   * while small groups are on top each group over every larger one
   * (`smallGroupLayers`). A category unchecked in the
   * legend is gray only while its filter is off, when its cells are drawn:
   * with the filter on they are not, so a legend click changes no color, and
   * nothing is written where the view's colors are already these
   * (`holdsPublishedCategoryColors`).
   * Visibility is not written: every caller recomputes it next
   * (`computeGlobalVisibility`), which publishes the transparency from the
   * mask and every filter, so a transparency written here would be
   * overwritten before anything read it (and would withdraw the visibility
   * result the pass can reuse).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field Category field with resolved colors and visibility.
   * @returns {boolean} Whether the colors were written: they are to be
   *   published then (`_pushColorsToViewer`).
   */
  _writeCategoryColors(field) {
    const n = this.pointCount;
    const codes = field.codes;
    const numCats = field.categories.length;
    const catColors = field._categoryColors;
    const grayed = field._categoryFilterEnabled === false ? field._categoryVisible : null;
    const groupLayers = field._smallGroupsOnTop === true ? smallGroupLayers(categoryTotals(codes, numCats, n)) : null;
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
      } else if (grayed !== null && grayed[code] === 0) {
        r = g = b = UNTICKED_GRAY_UINT8;
      } else {
        r = catColors[code * 3];
        g = catColors[code * 3 + 1];
        b = catColors[code * 3 + 2];
        if (groupLayers !== null) layer = groupLayers[code];
      }
      const j = code * 4;
      rgbaBytes[j] = r;
      rgbaBytes[j + 1] = g;
      rgbaBytes[j + 2] = b;
      rgbaBytes[j + 3] = layer;
    }
    // Byte-identical words in both views, so platform byte order is moot.
    const rgbaWords = new Uint32Array(rgbaBytes.buffer);
    if (holdsPublishedCategoryColors(this.colorsArray, codes, rgbaWords)) return false;
    const colors = writableColors(this);
    recordInkColoring(colors, CATEGORICAL_INK_COLORING);
    recordCategoryColors(colors, codes, rgbaWords);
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
      return true;
    }
    const colorWords = new Uint32Array(colors.buffer, colors.byteOffset, n);
    if (codes instanceof Uint32Array) {
      for (let i = 0; i < n; i++) {
        const code = codes[i];
        colorWords[i] = rgbaWords[code === missingCode ? numCats : code];
      }
      return true;
    }
    // Uint8 and Uint16 codes index tables spanning their whole dtype, the
    // missing code's entry holding the missing-value slot, so each cell is
    // one table read and no comparison.
    const wordBySpan = new Uint32Array(missingCode + 1);
    wordBySpan.set(rgbaWords.subarray(0, numCats));
    wordBySpan[missingCode] = rgbaWords[numCats];
    for (let i = 0; i < n; i++) colorWords[i] = wordBySpan[codes[i]];
    return true;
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
   * Let go of every category field's centroids in layouts whose coordinates
   * are others from now on (another array is under the layout's key, or a
   * tissue is turned over): each field's are measured again from the
   * coordinates it is next shown at.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<string>} layoutKeys
   */
  dropLayoutCentroids(layoutKeys) {
    const inventories = [this, ...this.viewContexts.values()].flatMap(owner => [owner.obsData?.fields ?? [], owner.varData?.fields ?? []]);
    for (const field of [...inventories.flat(), ...this._userDefinedFields.getAllFields()]) {
      if (!(field?.centroidsByLayout instanceof Map)) continue;
      for (const layoutKey of layoutKeys) {
        field.centroidsByLayout.delete(layoutKey);
        field._normalizedLayouts?.delete(layoutKey);
      }
    }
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
      throw new ContractError('centroid-view',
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
      throw new ContractError('centroid-dimension-manager', 'Centroid construction requires the current DimensionManager.');
    }
    // Centroids belong to the layout they are built for, and carry exactly
    // its dimension's coordinates.
    const layoutKey = options.layoutKey;
    const currentDim = this.dimensionManager.getLayout(layoutKey).dimension;
    const centroidsByLayout = field.centroidsByLayout;
    if (!(centroidsByLayout instanceof Map)) {
      throw new ContractError('centroid-layouts', 'Category field centroidsByLayout must be a Map.');
    }

    // A field without centroids for this layout (an embedding the data
    // mapping enabled or a method computed after the field was made, a
    // synthetic representation) gets them from its codes and the layout's
    // resident normalized positions, once; they are cached on the field like
    // the dataset's own.
    if (
      !centroidsByLayout.has(layoutKey) &&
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
      throw new ContractError('centroid-layouts', `Category centroids for layout "${layoutKey}" must be an array.`);
    }
    const categories = field.categories;
    this.ensureCategoryMetadata(field);
    const catColors = field._categoryColors;
    const catIndexByName = new Map();
    categories.forEach((category, index) => {
      if (catIndexByName.has(category)) {
        throw new ContractError('centroid-category-twice', 'Centroid category inventory must not contain duplicates.');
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
        throw new ContractError('centroid-record',
          `Centroid ${centroidIndex} must contain an exact ${currentDim}D position and a positive point count.`
        );
      }
      for (let coordinate = 0; coordinate < centroid.position.length; coordinate++) {
        if (!Number.isFinite(centroid.position[coordinate])) {
          throw new ContractError('centroid-coordinate',
            `Centroid ${centroidIndex} coordinate ${coordinate} must be finite.`
          );
        }
      }
      if (!catIndexByName.has(centroid.category)) {
        throw Object.assign(new RangeError(`Centroid ${centroidIndex} references an unknown category.`), { code: 'centroid-category-unknown' });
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
        throw new ContractError('centroid-normalized-set', 'Centroid normalization state must be a Set.');
      }

      // Check if this centroid array needs normalization
      if (!field._normalizedLayouts.has(layoutKey)) {
        const transform = requireDisplayTransform(this.dimensionManager.getNormTransform(layoutKey), 'The transform of the centroids');

        // Each centroid's position, in place, to where its cells are shown.
        for (const { position } of centroids) {
          for (let axis = 0; axis < position.length; axis++) position[axis] = shownCoordinate(position[axis], axis, transform);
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

    // A name and a point stand only where the view draws a cell of the
    // category. The active view's counts are the field's, kept with it; the
    // state's transparency and filters are that view's, so another view's
    // cells are tallied from its own.
    /** @type {ArrayLike<number>|null} */
    let visible = null;
    if (viewKey === String(this.activeViewId)) {
      const counts = this.computeCategoryCountsForField(field);
      if (counts) {
        field._categoryCounts = counts;
        this._activeCategoryCounts = counts;
        visible = counts.visible;
      }
    } else {
      const transparency = this.viewContexts?.get(String(viewKey))?.categoryTransparency ?? null;
      if (transparency !== null) visible = tallyVisibleByCode(field.codes, transparency, categories.length, transparency.length);
    }

    const cells = allowLabels ? categoryTotals(field.codes, field.categories.length, Math.min(this.pointCount, field.codes.length)) : null;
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
      const shown = visible === null || visible[idx] > 0;
      // RGBA bytes: the category's color, opaque where a cell of it is drawn.
      const colBase = i * 4;
      this.centroidColors[colBase] = catColors[idx * 3];
      this.centroidColors[colBase + 1] = catColors[idx * 3 + 1];
      this.centroidColors[colBase + 2] = catColors[idx * 3 + 2];
      this.centroidColors[colBase + 3] = shown ? 255 : 0;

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
        if (!shown) el.style.display = 'none';
        this.labelLayer.appendChild(el);
        this.centroidLabels.push({ el, position: pos3D, alpha: shown ? 1 : 0, cells: cells[idx] });
      }
    }
    if (typeof this.viewer.setCentroidLabels === 'function') {
      this.viewer.setCentroidLabels(this.centroidLabels, viewKey);
    }
  }

  /**
   * Whether `field` is a gene: one of the var fields of the state or of a
   * kept view. A whole gene list is looked through only for a gene not read.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _isGeneField(field) {
    const views = [this, ...(this.viewContexts?.values?.() ?? [])];
    if (views.some(view => genesRead(view?.varData).some(gene => gene.field === field))) return true;
    if (views.some(view => (view?.obsData?.fields ?? []).includes(field))) return false;
    return views.some(view => (view?.varData?.fields ?? []).includes(field));
  }

  /**
   * @this {import('../core/data-state.js').DataState}
   * @param {any} field
   * @param {{background?: ArrayLike<number>}} [options] - What it is drawn on
   *   (sRGB, 0..1), where not the views' own background: a figure's paper
   */
  updateLegendState(field, { background = this._cellBackground } = {}) {
    if (
      field === null
      || typeof field !== 'object'
      || (field.kind !== 'continuous' && field.kind !== 'category')
    ) {
      throw new ContractError('legend-field', 'Legend state requires a category or continuous field.');
    }
    if (field.kind === 'continuous') {
      const meta = this.ensureContinuousMetadata(field);
      const colorDomain = this.getContinuousColorDomain(field);
      const colorbarMin = colorDomain.min;
      const colorbarMax = colorDomain.max;
      const colormap = this.drawnColormapOf(field, { background });
      return {
        kind: 'continuous',
        stats: meta.stats,
        // The smallest and largest positive values: a log scale's domain,
        // and the range a log-spaced filter slider covers.
        positiveStats: meta.positiveStats,
        filter: meta.filter,
        scale: colorDomain.scale,
        logEnabled: colorDomain.scale === 'log',
        colorStops: colormap.cssStops,
        colormap: {
          id: colormap.id,
          label: colormap.label
        },
        colorbar: {
          min: colorbarMin,
          max: colorbarMax,
          usingFilter: colorDomain.usingFilter,
          scale: colorDomain.scale,
          centered: colorDomain.centered,
          // What is above 0 and below it, where the numbers compare two groups; a log scale draws none below.
          ends: field._useLogScale === true ? null : this._signedEnds(field)
        },
        // A gene read for a sample of the open cells (`field/gene-sample.js`):
        // the others are gray, not read; a legend (and a figure's) says so.
        geneSample: this._isGeneField(field) ? geneSampleOfLegend(this.geneSampleOfField(field)) : null,
        // What a gene's values are in (Data mapping › Expression values):
        // the transform shown, `{normalize, log1p}`; null as stored and for an
        // obs field. The legend names them with `geneValueLabel` /
        // `transformUnits`.
        values: this._isGeneField(field)
          ? shownValuesOrNull(this.valuesShownOf(field))
          : null,
        // A gene shown as the counts its matrix holds (`rawCounts`), which
        // the legend says, and the obs field of each cell's total that the
        // file names when one click normalizes and logs it for free
        // (`normalizeTotals`: no gene is read for it, `cellTotalsPlan`); of
        // a protein, whether one click shows its CLR (`clr`) or its values
        // by dsb (`dsb`) in place of those shown.
        ...this._rawCountsOfLegend(field),
        zeroGray: this._zeroGrayOf(field, this._isGeneField(field), colorDomain.scale)
      };
    }
    this.ensureCategoryMetadata(field);
    const counts = field._categoryCounts || null;
    const prediction = this.predictionOf(field);
    return {
      kind: 'category',
      categories: field.categories,
      // The order its rows are listed in (`utils/category-order.js`), on the page and in a figure.
      order: categoryOrderOf(field),
      colors: field._categoryColors,
      visible: field._categoryVisible,
      // Whether its filter is on: off, the unticked categories' cells are drawn, in gray (`_writeCategoryColors`).
      filterOn: field._categoryFilterEnabled !== false,
      picker: COLOR_PICKER_PALETTE,
      counts,
      // The model that gave the labels, by its name, and what weakens them; null for labels no model gave.
      predictedBy: prediction?.by ?? null,
      predictionLimit: prediction?.limit ?? null
    };
  }

  /**
   * Show only the cells whose value of `field`, a continuous column of the
   * cells or a gene read for the open cells, lies in [min, max], whatever the
   * view is colored by (`filter-manager.js` applies every field's range).
   * Colors rescaled to the field's range follow it; the view's colors change
   * only when they are of this field.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} field
   * @param {number} newMin
   * @param {number} newMax
   */
  applyContinuousFilter(field, newMin, newMax) {
    requireContinuousField(field);
    const meta = this.ensureContinuousMetadata(field);
    const next = requireFiniteRange(
      { min: newMin, max: newMax },
      'Continuous filter range',
      meta.stats
    );
    field._continuousFilter.min = next.min;
    field._continuousFilter.max = next.max;
    this.computeGlobalVisibility();
    if (field._useFilterColorRange) this._setContinuousColorRangeOf(field, next);
  }

  /**
   * Show every value of `field` again (`applyContinuousFilter`'s field).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} field
   */
  resetContinuousFilter(field) {
    requireContinuousField(field);
    const meta = this.ensureContinuousMetadata(field);
    field._continuousFilter.min = meta.stats.min;
    field._continuousFilter.max = meta.stats.max;
    this.computeGlobalVisibility();
    if (field._useFilterColorRange) this._setContinuousColorRangeOf(field, { min: meta.stats.min, max: meta.stats.max });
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

  /**
   * The values the color map spans: the colors are rescaled to them, whether
   * or not they were rescaled before.
   *
   * @this {import('../core/data-state.js').DataState}
   */
  setContinuousColorRange(fieldIndex, min, max) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    const meta = this.ensureContinuousMetadata(field);
    this._setContinuousColorRangeOf(field, requireFiniteRange({ min, max }, 'Continuous color range', meta.stats), { rescale: true });
  }

  /**
   * Set `field`'s color range (checked within its values); colors rescaled
   * to the range are drawn again when the view is colored by it.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} field
   * @param {{min: number, max: number}} nextRange
   * @param {{rescale?: boolean}} [options] - whether the colors are rescaled to
   *   the range from now on (as they were)
   */
  _setContinuousColorRangeOf(field, nextRange, { rescale = field._useFilterColorRange } = {}) {
    const meta = this.ensureContinuousMetadata(field);
    if (rescale && field._useLogScale) {
      computeContinuousDomain(
        { ...field, _continuousColorRange: nextRange, _useFilterColorRange: rescale },
        { ...meta, colorRange: nextRange },
        true
      );
    }
    field._continuousColorRange = nextRange;
    field._useFilterColorRange = rescale;
    if (rescale && field === this.getActiveField()) {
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
   * cells; off, in the color scale's lowest color (`updateColorsContinuous`).
   * Until it is set, the field's default holds (`_zeroGrayOn`).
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

  /**
   * Draw again what follows whether the mapped matrix holds counts, once that
   * is known or known otherwise: in each view colored by one of its genes, the
   * gene where its color scale is at its default (`_logScaleOn`), and the
   * legend (its switch, "raw counts", Normalize + log).
   *
   * @this {import('../core/data-state.js').DataState}
   */
  redrawForCountsKnown() {
    this._redrawContinuous(field => (
      isReadFromFile(field) && field._useLogScale === undefined && this._isGeneField(field)
    ));
    const shown = this._continuousFieldOf(this.activeViewId);
    if (shown !== null && isReadFromFile(shown) && this._isGeneField(shown)) this._notifyColorChange(shown);
  }

  /**
   * The views are drawn on another background: each one whose color scale
   * starts elsewhere on it (`drawnColormapOf`) is drawn again, with its legend.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<number>} background - sRGB, channels 0..1
   */
  followCellBackground(background) {
    const before = this._cellBackground;
    this._cellBackground = background;
    this._redrawContinuous(field => (
      this.drawnColormapOf(field, { background: before }) !== this.drawnColormapOf(field)
    ), { announced: true });
  }

  /**
   * Color again every view whose continuous field `differs` says is drawn
   * otherwise now, and tell so (`announced`) of the focused one. Any other
   * view is focused in turn, and focus returns at the end.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {(field: any) => boolean} differs
   * @param {{announced?: boolean}} [options]
   * @private
   */
  _redrawContinuous(differs, { announced = false } = {}) {
    const redraw = field => {
      this.updateColorsContinuous(field);
      this._pushColorsToViewer();
      this._syncActiveContext();
    };
    const differing = viewId => {
      const field = this._continuousFieldOf(viewId);
      return field !== null && differs(field) ? field : null;
    };
    const focused = this.activeViewId;
    for (const viewId of this.viewContexts.keys()) {
      if (viewId === focused || differing(viewId) === null) continue;
      this.setActiveView(viewId);
      redraw(this._continuousFieldOf(viewId));
    }
    if (this.activeViewId !== focused) this.setActiveView(focused);
    const field = differing(focused);
    if (field === null) return;
    redraw(field);
    if (announced) this._notifyColorChange(field);
  }

  /**
   * Tell the view in focus, where it is colored by a gene shown as raw counts, that the obs field its cells' totals
   * would come from is known now: its legend offers to normalize by it (`_rawCountsOfLegend`).
   *
   * @this {import('../core/data-state.js').DataState}
   */
  redrawForTotalsKnown() {
    const field = this.activeFieldSource === 'var' ? this.varData?.fields?.[this.activeVarFieldIndex] : undefined;
    if (field?.loaded === true && this._isCountsGene(field)) this._notifyColorChange(field);
  }

  /** @this {import('../core/data-state.js').DataState} */
  setContinuousColormap(fieldIndex, colormapId) {
    const { field } = this.getContinuousFieldRef(fieldIndex);
    requireContinuousField(field);
    const colormap = requireColormap(colormapId);
    this.ensureContinuousMetadata(field);
    // The default chosen by hand is the default: it leaves nothing to save.
    if (colormap.id === this._defaultColormapId(field)) delete field._colormapId;
    else field._colormapId = colormap.id;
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
