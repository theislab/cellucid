/**
 * Composition: do cell-type proportions differ between conditions,
 * accounting for samples?
 *
 * The cells (all, the visible ones, or a page) are counted per cell type and
 * per unit — a sample, split into one unit per condition when a sample spans
 * conditions — in one pass in a worker (`COMPOSITION_COUNTS`). With samples
 * and a condition, every type is tested across the samples of each
 * condition, other fields of the samples adjusted for, and with a reference
 * each other condition against it (`stats/composition-tests.js`); without samples the cells are the only
 * replicates, which the result says beside it. A condition that is a number
 * of the samples (their age, days) is followed: how each type's share changes
 * for one more of it, across the samples or, paired, within each, a unit then
 * being a sample's cells at one value. The result is the
 * stacked bars per sample or condition, the per-sample points per type (over
 * the number, with the test's line: a type at a time, or all of them), a
 * table per type and the counts and results as CSV.
 *
 * @module analysis-types/composition-ui
 */

import { FormBasedAnalysisUI } from './base/form-based-analysis.js';
import { compositionOptions, COMPOSITION_DISPLAY_OPTIONS, followsNumber } from '../../options/composition-options.js';
import { CORRECTION_LABELS } from '../../options/marker-options.js';
import { referenceOfTwo, referenceTaken, takesItAgain } from '../../options/reference-option.js';
import { ADJUSTED_P_SIGNIFICANT, MIN_PAIRS_WITH_CELLS, NO_CELLS, NO_VARIATION, ONLY_TYPE, TOO_FEW_PAIRS, comparisonsOf, isTested, lineAlong, samplesInSeveral, shareAlong, testComposition } from '../../stats/composition-tests.js';
import { MOST_MOVERS, movedByOthers } from '../../stats/composition-closure.js';
import {
  againstWords, amongWords, compositionLeftOut, compositionTestWords, describeShareModel, directionWords, fewLeftWords, inSeveral, lineBeside, lineWords, movedCautions, noTestWords, sharedVarianceWords, sidesWords, typesNotTested
} from '../../stats/composition-words.js';
import { donorsOfSamples } from '../../stats/replicate-checks.js';
import { designRefusal, differsRefusal, takenAlikeWords } from '../../stats/sample-design-words.js';
import { fieldOfUnits, sampleUnits, samplesAtValues } from '../../stats/sample-units.js';
import { sharedDonorCaution, unusedPairsCaution } from '../../stats/replicate-words.js';
import { papersOfComposition } from '../../stats/test-papers.js';
import { presentCompositionUnits } from '../../operations/composition-counts.js';
import { categoryOptionId, cellScope, cellsByCategory, groupsChosen } from '../../shared/run-cells.js';
import { log10 } from '../../../../numerics/det-math.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { createResultEnvelope } from '../../shared/analysis-result-session.js';
import { chanceOfMany } from '../../shared/many-comparisons.js';
import { nameInResult, unitLabel } from '../../shared/result-names.js';
import { foldOfLog2, numbersOfField, writeNumbers } from '../../shared/number-utils.js';
import { refusedAsSet, runRefusal } from '../../shared/run-refusals.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { describeOpenCellChoice } from '../../shared/open-cell-choice.js';
import { GROUPS_LISTED_BY } from '../../options/analysis-views.js';
import { namesShown } from '../../options/followed-names.js';
import { downloadCSV } from '../../shared/analysis-utils.js';
import { toCSVCell } from '../../operations/csv-export.js';
import { PLAIN_QUOTE, categoryDisplayName, listNames, namedError, quoteName } from '../../../actions/targets/names.js';
import { missingCategoryCode } from '../../../../data/categorical-storage-contract.js';
import { fieldsOffered, isColumn, numberOffer, numbersMadeOf } from './fields-offered.js';
import { createFieldGroups } from './field-groups.js';
import { namesAmount, namesCloneSize } from '../../../utils/field-roles.js';
import { NO_VALUE, formatCount, formatCountOf, formatNames, formatNamesTogether, formatPercent, formatPValue, countNoun, formatSignificant, jsonNumber } from '../../../../utils/format-units.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { showsAlong } from '../../plots/types/composition-bars.js';
import { failureDetails, joinFailure, sayFailure } from '../../../../utils/errors.js';
import { upperFirst } from '../../../../utils/text-case.js';
import { createEmptyState, createFactList, createField, createSelect } from '../../../ui/components/controls.js';
import { aboveZero, columnOverReference, comparedFirst, eachOverReference, overReference } from '../../../../words/over-reference.js';
import { createResultTable, createTableNote } from '../../../ui/components/result-table.js';
import { formatDecimal } from '../../../ui/components/display-format.js';
import { starsOf } from '../../stats/significance.js';

/**
 * The places of a composition's types, units and conditions in the order
 * they are shown and tabled, as the legends of their fields list them now
 * (`DataLayer.placesOf`), a unit by its sample, then its condition; and the
 * colors those legends give its types and conditions (`DataLayer.colorsOf`).
 *
 * @typedef {{types: ReadonlyArray<number>, units: ReadonlyArray<number>, conditions: ReadonlyArray<number>,
 *   typeColors: ReadonlyArray<string>, conditionColors: ReadonlyArray<string>}} Listed
 */

/** The view that shows every cell type over the number, beside those of one type. */
const EVERY_TYPE = 'Every cell type';
/** How many places a line over a number is drawn through. */
const LINE_PLACES = 61;

/** A sample's number as it is written under its bar; one without a value says so. */
const numberSaid = value => (Number.isFinite(value) ? String(value) : 'no value');

/** How many cells each unit has. */
function cellsOfUnits({ types, units, counts }) {
  return units.map((_, unit) => types.reduce((sum, _type, type) => sum + counts[type * units.length + unit], 0));
}

/** The type a number's result shows of itself: the one that changes most surely, else the one of most cells. */
function mostChanged({ types, units, counts, test }) {
  const cells = type => { let sum = 0; for (let unit = 0; unit < units.length; unit++) sum += counts[type * units.length + unit]; return sum; };
  const p = type => (Number.isFinite(test.pValue[type]) ? test.pValue[type] : Infinity);
  return types.map((_, type) => type).sort((a, b) => p(a) - p(b) || cells(b) - cells(a))[0];
}

/** The units along a number that its test took none of, each with why. */
function unitsLeftOut({ units, number, asked, test }) {
  const taken = new Set(test.along?.units ?? []);
  const values = new Map();
  units.forEach(({ sample }, unit) => { if (Number.isFinite(number.ofUnit[unit])) values.set(sample, (values.get(sample) ?? 0) + 1); });
  return units.flatMap((unit, at) => {
    if (test.along !== null ? taken.has(at) : Number.isFinite(number.ofUnit[at])) return [];
    const why = !Number.isFinite(number.ofUnit[at]) ? `no value of ${number.name}`
      : test.pairs !== null && values.get(unit.sample) < 2 ? `one value of ${number.name}`
        : `no value of ${formatNamesTogether(asked.filter(name => name !== number.name))}`;
    return [{ sample: unit.label, why }];
  });
}

/**
 * Some types' samples over the number followed, with the line the test
 * fitted: the shares as they are, or of `clr` the log-ratios it tests.
 *
 * @param {Object} composition
 * @param {ReadonlyArray<number>} shown - The types, in their order
 * @param {Pick<Listed, 'typeColors'>} listed
 * @returns {import('../../plots/sample-points.js').OverNumber}
 */
function overNumberData(composition, shown, { typeColors }) {
  const { types, units, counts, number, method, test } = composition;
  const { along } = test;
  const cells = cellsOfUnits(composition);
  const drawn = along === null ? units.flatMap((_, unit) => (Number.isFinite(number.ofUnit[unit]) ? [unit] : [])) : [...along.units];
  const share = method === 'logit' || along === null;
  const panels = shown.map(type => {
    // A pair without the type says nothing of it: its test took neither.
    const places = drawn.flatMap((unit, place) => (along === null || Number.isFinite(along.values[type * drawn.length + place]) ? [{ unit, place }] : []));
    const at = places.map(({ unit }) => number.ofUnit[unit]);
    const [low, high] = [Math.min(...at), Math.max(...at)];
    const over = Array.from({ length: LINE_PLACES }, (_, step) => low + ((high - low) * step) / (LINE_PLACES - 1));
    const line = along === null ? null : lineAlong(method, along, type, over);
    const fit = line === null ? null : lineAlong(method, along, type, at);
    return {
      name: types[type], color: typeColors[type],
      note: Number.isFinite(test.adjustedP[type]) ? `adj. p ${formatPValue(test.adjustedP[type])}` : 'not tested',
      line: line === null ? null : { at: over, ...line },
      points: places.map(({ unit, place }, k) => ({
        sample: units[unit].sample, donor: test.pairs === null ? '' : units[unit].sample, cells: cells[unit], at: at[k],
        value: share ? counts[type * units.length + unit] / cells[unit] : shareAlong(method, along.values[type * drawn.length + place]),
        fit: fit === null ? null : { line: fit.line[k], low: fit.low[k], high: fit.high[k] },
      })),
    };
  });
  return {
    number: number.name, line: lineBeside(composition), panels, leftOut: unitsLeftOut(composition),
    value: share ? { title: `Proportion of cells${amongWords(composition)} per sample`, format: '.1%', share: true } : { title: 'log2 ratio to the types\' center', format: '.2f', share: false },
  };
}

/** Each place's rank: the inverse of a list of places. */
function ranksOf(places) {
  const ranks = new Int32Array(places.length);
  places.forEach((index, rank) => { ranks[index] = rank; });
  return ranks;
}

/**
 * The marks of significance over the per-sample points: one a type, or with a
 * reference one a condition and type, of its comparison with the reference.
 *
 * @param {Object} composition
 * @param {ReadonlyArray<number>} order - The types drawn
 * @param {ReadonlyArray<number>} conditions - The conditions drawn
 * @returns {{significance: string[], against: {reference: number, marks: string[][]}|null}}
 */
function stripMarks({ test }, order, conditions) {
  if (test === null || test.against === null) {
    return { significance: order.map(type => (test === null ? '' : starsOf(test.adjustedP[type]))), against: null };
  }
  const marksOf = condition => {
    const compared = test.against.find(one => one.condition === condition);
    return order.map(type => (compared === undefined ? '' : starsOf(compared.adjustedP[type])));
  };
  return { significance: order.map(() => ''), against: { reference: conditions.indexOf(0), marks: conditions.map(marksOf) } };
}

/**
 * Bar and point data for the plots from a composition table and the display
 * options: types in the chosen order, bars per sample or per condition,
 * proportions or counts.
 *
 * @param {Object} composition - `result.composition`
 * @param {{barsBy: string, order: string, values: string}} display
 * @param {Listed} listed
 */
function compositionPlotData(composition, display, listed) {
  const { types, units, conditions, counts, conditionOfUnit, test } = composition;
  const { typeColors } = listed;
  const typeCount = types.length;
  const unitCount = units.length;
  const totals = new Float64Array(typeCount);
  for (let type = 0; type < typeCount; type++) {
    for (let unit = 0; unit < unitCount; unit++) totals[type] += counts[type * unitCount + unit];
  }
  const order = [...listed.types];
  if (display.order === 'abundance') order.sort((a, b) => totals[b] - totals[a]);
  if (display.order === 'change' && test !== null) {
    const strength = index => (Number.isFinite(test.adjustedP[index]) ? -log10(test.adjustedP[index]) : -1);
    order.sort((a, b) => strength(b) - strength(a));
  }

  const byCondition = display.barsBy === 'condition' || composition.samples === null;
  // A bar per unit stands under its condition: the units in the conditions'
  // order, then in sample order, as the axis groups them (a two-level axis
  // orders its groups by their first bar, so units in sample order would
  // order the conditions by their first sample).
  const conditionRank = ranksOf(listed.conditions);
  // Along a number the samples stand in its order, each under its value.
  const { number } = composition;
  const unitOrder = [...listed.units];
  if (conditions.length > 0) unitOrder.sort((a, b) => conditionRank[conditionOfUnit[a]] - conditionRank[conditionOfUnit[b]]);
  const placed = unit => (Number.isFinite(number.ofUnit[unit]) ? number.ofUnit[unit] : Infinity);
  if (number !== null) unitOrder.sort((a, b) => (placed(a) === placed(b) ? 0 : placed(a) - placed(b)));
  const bars = byCondition && conditions.length > 0
    ? listed.conditions.map(index => ({ label: conditions[index], group: '' }))
    // Under its condition a bar needs only its sample's name.
    : unitOrder.map(index => units[index]).map(unit => ({ label: unit.condition !== '' && unit.sample !== '' ? unit.sample : unit.label, group: unit.condition }));
  const barOfUnit = new Array(unitCount);
  if (byCondition && conditions.length > 0) conditionOfUnit.forEach((condition, unit) => { barOfUnit[unit] = conditionRank[condition]; });
  else unitOrder.forEach((unit, bar) => { barOfUnit[unit] = bar; });
  const barCount = bars.length;
  const raw = new Float64Array(typeCount * barCount);
  for (let type = 0; type < typeCount; type++) {
    for (let unit = 0; unit < unitCount; unit++) {
      raw[type * barCount + barOfUnit[unit]] += counts[type * unitCount + unit];
    }
  }
  const barTotals = new Float64Array(barCount);
  for (let type = 0; type < typeCount; type++) {
    for (let bar = 0; bar < barCount; bar++) barTotals[bar] += raw[type * barCount + bar];
  }
  const proportions = display.values === 'proportion';
  const values = new Float64Array(typeCount * barCount);
  order.forEach((type, row) => {
    for (let bar = 0; bar < barCount; bar++) {
      const value = raw[type * barCount + bar];
      values[row * barCount + bar] = proportions ? (barTotals[bar] > 0 ? value / barTotals[bar] : 0) : value;
    }
  });

  // One point per type and sample, for the per-sample view.
  const unitTotals = new Float64Array(unitCount);
  for (let type = 0; type < typeCount; type++) {
    for (let unit = 0; unit < unitCount; unit++) unitTotals[unit] += counts[type * unitCount + unit];
  }
  const pointCount = composition.samples === null ? 0 : typeCount * unitCount;
  const points = {
    type: new Int32Array(pointCount),
    condition: new Int32Array(pointCount),
    value: new Float64Array(pointCount),
    cells: new Uint32Array(pointCount),
    label: []
  };
  if (pointCount > 0) {
    let at = 0;
    order.forEach((type, row) => {
      for (let unit = 0; unit < unitCount; unit++) {
        points.type[at] = row;
        points.condition[at] = conditions.length > 0 ? conditionRank[conditionOfUnit[unit]] : 0;
        points.value[at] = unitTotals[unit] > 0 ? counts[type * unitCount + unit] / unitTotals[unit] : 0;
        points.cells[at] = unitTotals[unit];
        points.label.push(units[unit].label);
        at += 1;
      }
    });
  }

  return {
    order,
    bars: {
      among: amongWords(composition),
      types: order.map(index => types[index]),
      typeColors: order.map(index => typeColors[index]),
      bars,
      values,
      proportions
    },
    strips: {
      among: amongWords(composition),
      types: order.map(index => types[index]),
      conditions: conditions.length > 0 ? listed.conditions.map(index => conditions[index]) : ['All cells'],
      conditionColors: conditions.length > 0 ? listed.conditions.map(index => listed.conditionColors[index]) : [typeColors[0]],
      points,
      ...stripMarks(composition, order, listed.conditions)
    }
  };
}


/**
 * A composition result as one table, every cell type a row, the most
 * significant first (else the most abundant): its cells and pooled
 * proportion; when tested its mean proportion per condition, the ratio of
 * two, that ratio's log2 and the change their model finds (each column says of which
 * over which, or for one more of the number followed; a log2 of odds, which is no ratio of shares), test and p values, those of each condition's comparison with
 * a reference before those of any difference among all (`_any`); its proportion in each unit (sample, or
 * condition) when there are several. The agent's result table (`_resultTable`, its top rows)
 * and the CSV (`tableFile`, `file: true`) are this one table, so they cannot
 * disagree. Of a tested composition the agent reads the conditions' means and
 * not every sample's proportion (types × samples, most of the table's length:
 * `about` says where they are). The file adds the statistic, `n_samples_<condition>` (the
 * samples each condition's mean is over) and, for a paired test, `n_pairs`
 * (the samples in several conditions holding the type's cells, which its test took), which the agent
 * reads in the result's `about`.
 *
 * @param {object} composition
 * @param {{file: boolean, listed: Listed}} options
 * @returns {{columns: string[], rows: Array<Array<string|number|null>>, unitTotals: number[]}} A number a type has none of is NaN
 */
function compositionTable(composition, { file, listed }) {
  const { types, units, counts, conditions, number, test } = composition;
  const unitCount = units.length;
  const unitTotals = cellsOfUnits(composition);
  const typeCells = types.map((_, type) => {
    let sum = 0;
    for (let unit = 0; unit < unitCount; unit++) sum += counts[type * unitCount + unit];
    return sum;
  });
  const perUnit = unitCount > 1 && (file || test === null);
  const paired = test !== null && test.pairs !== null;
  const compared = test === null ? [] : listed.conditions.flatMap(condition => comparisonsOf(test, conditions.length).filter(one => one.condition === condition));
  // Of two conditions the one comparison is the test, whose numbers follow it.
  const several = test !== null && test.against !== null;
  const modeled = test !== null && test.model !== null;
  const columns = ['cell_type', 'cells', 'proportion'];
  if (test !== null) {
    columns.push(...(number === null ? listed.conditions.map(index => `mean_proportion_${conditions[index]}`) : ['mean_proportion', `model_log2_difference_per_1_of_${number.name}`]));
    for (const { condition } of compared) {
      const over = columnOverReference(conditions[condition], conditions[0]);
      columns.push(`ratio_${over}`, `log2_ratio_${over}`, ...(modeled ? [`model_log2_difference_${over}`] : []));
      if (several) columns.push(...(file ? [`test_${over}`, `statistic_${over}`] : []), `p_value_${over}`, `p_adjusted_${over}`);
    }
    const ofAny = several ? '_any' : '';
    columns.push(`test${ofAny}`, ...(file ? [`statistic${ofAny}`] : []), `p_value${ofAny}`, `p_adjusted${ofAny}`);
    if (file) columns.push(...(number === null ? listed.conditions.map(index => `n_samples_${conditions[index]}`) : ['n_samples']), ...(paired ? ['n_pairs'] : []));
  }
  if (perUnit) columns.push(...listed.units.map(unit => `proportion_${units[unit].label}`));
  const order = [...listed.types];
  if (test !== null) {
    const p = index => (Number.isFinite(test.adjustedP[index]) ? test.adjustedP[index] : Infinity);
    order.sort((a, b) => p(a) - p(b) || typeCells[b] - typeCells[a]);
  } else {
    order.sort((a, b) => typeCells[b] - typeCells[a]);
  }
  const share = (part, whole) => (whole > 0 ? part / whole : null);
  const rows = order.map(index => [
    String(types[index]),
    typeCells[index],
    share(typeCells[index], composition.totalCells),
    ...(test === null ? [] : [
      ...(number === null ? listed.conditions.map(condition => test.meanProportion[index * conditions.length + condition]) : [test.meanProportion[index], test.difference[index]]),
      ...compared.flatMap(one => [
        foldOfLog2(one.log2Ratio[index]) ?? NaN, one.log2Ratio[index], ...(modeled ? [one.difference[index]] : []),
        ...(several ? [...(file ? [one.typeTest[index], one.statistic[index]] : []), one.pValue[index], one.adjustedP[index]] : [])
      ]),
      test.typeTest[index],
      ...(file ? [test.statistic[index]] : []),
      test.pValue[index],
      test.adjustedP[index],
      ...(file ? [...(number === null ? listed.conditions.map(condition => test.unitsPerCondition[condition]) : [test.unitsPerCondition[0]]), ...(paired ? [test.pairsTested[index]] : [])] : [])
    ]),
    ...(perUnit ? listed.units.map(unit => share(counts[index * unitCount + unit], unitTotals[unit])) : [])
  ]);
  return { columns, rows, unitTotals };
}

/** Whether a method can compare each sample with itself over so many conditions: the signed ranks are of two. */
const pairsOf = (method, conditions) => (method === 'rank' ? conditions === 2 : conditions >= 2);

/** Whether a field's categories are sizes of clones: by its own name, or cut from a number of that name (`field.cut`). */
const sizesOfClones = (key, field) => namesCloneSize(key) || (field._operation?.type === 'cut' && namesCloneSize(field._sourceField?.sourceKey ?? ''));

export class CompositionUI extends FormBasedAnalysisUI {
  static getRequirements() {
    return {
      minPages: 0,
      maxPages: null,
      description: 'Choose the cell types, samples and condition'
    };
  }

  constructor(options) {
    super(options);
    this._plotContainerIdBase = this._instanceId
      ? `${this._instanceId}-composition-plot`
      : 'composition-plot';
    this._fieldGroups = createFieldGroups({
      dataLayer: this.dataLayer,
      onReady: () => this._refreshOptionsContext(),
      onError: error => this._notifications.error(`Composition cell types: ${sayFailure(error)}`, { ...failureDetails(error), category: 'analysis' })
    });
    /** Of a number: the cell type shown over it, or every one (`EVERY_TYPE`), by name; null: the one that changes most surely. */
    this._shown = { group: null };
    /** The selects that take another, over the preview and in the expanded view: each with the place it stands in. @type {Array<{within: HTMLElement, row: HTMLElement, select: HTMLSelectElement}>} */
    this._pickers = [];
  }

  /** Another set of open cells: the categories' counts are counted again on them. @override */
  _onOpenCellsChanged() {
    this._fieldGroups.reset();
  }

  /** A changed option is the next try at groups that could not be read. @override */
  _handleOptionsChanged(key) {
    this._fieldGroups.askAgain();
    super._handleOptionsChanged(key);
  }

  _getTitle() {
    return 'Composition';
  }

  _getClassName() {
    return 'composition';
  }

  _getOptionsSchema() {
    return compositionOptions;
  }

  /** Of two conditions one is the reference where none is chosen (`reference-option.js`). @override */
  _optionsTaken(options = this._requireOptions(), made = null) {
    const taken = super._optionsTaken(options, made);
    if (taken.condition === '' || this._followsNumber(taken)) return taken;
    return { ...taken, reference: referenceTaken(taken.reference, this._conditionsCompared(taken), this._referenceAmong(taken.condition), made?.reference) };
  }

  /** The place of the reference among some conditions, by their names. @private */
  _referenceAmong(condition) {
    return names => this.dataLayer.referenceAmong(condition, names);
  }

  /** Whether the form of a run applied again is to name the reference it took, `category` of `field` (`takesItAgain`). */
  takesReferenceAgain({ field, category }) {
    const options = super._optionsTaken();
    return options.reference === '' && options.condition === field && !this._followsNumber(options)
      && takesItAgain(category, this._conditionsCompared(options), this._referenceAmong(field), this._groupsCounted(field, options));
  }

  /** The conditions a run of these options would compare, those holding cells, as they are listed; null while they are counted. @private */
  _conditionsCompared(options) {
    const groups = this._groupsCounted(options.condition, options);
    return groups.length === 0 || groups.some(({ count }) => count === null) ? null : groups.filter(({ count }) => count > 0);
  }

  /** The categories of a field, counted on the cells a run of these options takes. @private */
  _groupsCounted(field, options) {
    return this._fieldGroups.groups(field, this._cellsToCount(options));
  }

  /** The categorical fields, the coloring field and the pages. */
  _getOptionsContext() {
    const categoricalFields = this.dataLayer.getAvailableVariables('categorical_obs').map(info => ({
      key: info.key,
      name: info.name ?? info.key,
      // Null until the field is read: its categories are not known yet.
      categoryCount: Array.isArray(info.categories) ? info.categories.length : (info.categoryCount ?? null),
      obsm: info.obsm ?? null
    }));
    /** The options with the cells a run would take, the reference as the form holds it. */
    const onItsCells = record => super._optionsTaken(record);
    const namesOf = key => { const names = this._fieldGroups.groups(key, null).map(({ name }) => name); return names.length === 0 ? null : names; };
    return {
      categoricalFields,
      ...this._numbersOffered(),
      colorField: this.dataLayer.getColoringCategoricalField(),
      pages: this.dataLayer.getPages().map(page => ({ id: page.id, name: page.name })),
      groupsFor: (entry, record) => this._groupsCounted(entry?.key === 'reference' ? record.condition : record.cellTypes, onItsCells(record)),
      referenceOfTwo: record => referenceOfTwo(this._conditionsCompared(onItsCells(record)) ?? [], this._referenceAmong(record.condition)),
      labelingChoices: (_entry, record) => ({
        automatic: 'None', reads: null,
        choices: fieldsOffered({
          asked: record.adjustFor ?? [], samples: record.samples, categoricalFields, numbers: this.dataLayer.getAvailableVariables('continuous_obs'),
          refusal: key => this._covariateRefusal(key, record), page: this._pageFields(),
          // A sample in two conditions, or followed along a number, is several of the test's.
          apart: record.condition === '' ? [] : !this._followsNumber(record) ? [record.condition] : record.paired ? null : []
        })
      }),
      labelingRefusal: (key, record) => this._covariateRefusal(key, record),
      // What is known of the samples and not in the file is put on them where it is missed.
      besideOption: (entry, record) => (entry.key !== 'condition' || record.condition !== '' ? null : numberOffer(
        categoricalFields.filter(({ key }) => key !== record.cellTypes).map(({ key }) => ({ key, categories: this._categoriesOf(key) ?? (namesAmount(key) ? namesOf(key) : null) })),
        record.samples, numbersMadeOf(this.dataLayer.state)
      ))
    };
  }

  /** A field's categories where they were read already. @private */
  _categoriesOf(key) {
    return this.dataLayer.getVariableInfo('categorical_obs', key)?.categories ?? null;
  }

  /** What Condition can follow as a number (`options/composition-options.js`). @private */
  _numbersOffered() {
    return {
      numbers: this.dataLayer.getAvailableVariables('continuous_obs').filter(isColumn).map(({ key }) => ({ key })),
      writesNumbers: key => {
        const names = this._categoriesOf(key) ?? this._fieldGroups.groups(key, null).map(({ name }) => name);
        return names.length === 0 ? null : writeNumbers(names);
      }
    };
  }

  /** Whether these options follow a number of the samples. @private */
  _followsNumber(options) {
    return followsNumber(options, this._numbersOffered());
  }

  /** Why a field cannot be adjusted for, whatever the samples hold, or null. @private */
  _covariateRefusal(key, record) {
    if (!this._datasetHolds('obs', key)) return this._goneText([key]);
    if (key === record.samples) return `${key} is the samples: Pair samples compares each with itself`;
    if (key === record.condition) return `${key} is what is compared`;
    if (key === record.cellTypes) return `${key} is the cell types counted`;
    return null;
  }

  validateDataRequirements() {
    const base = super.validateDataRequirements();
    if (!base.valid) return base;
    if (this.dataLayer.getAvailableVariables('categorical_obs').length === 0) {
      return { valid: false, error: 'Requires a categorical field of cell types.' };
    }
    return { valid: true };
  }

  _getRunNoun() {
    return 'composition';
  }

  _getRunBlocker(options) {
    if (options.cellTypes === '') return 'Choose the field of the cell types';
    if (options.onlyTypes.mode === 'subset' && options.onlyTypes.ids.length < 2) {
      return 'Choose at least two cell types';
    }
    if (options.samples === '' && this._followsNumber(options)) return 'Choose Samples. A number is followed across samples: name the field that says which sample or donor each cell is of.';
    const adjusted = this._adjustedFor(options);
    const refused = adjusted.map(key => this._covariateRefusal(key, options)).find(why => why !== null);
    if (refused !== undefined) return refusedAsSet(`Change Adjust for. ${refused}.`);
    // Ranks chosen first, then a field: the choice stands, drawn as one the form no longer offers.
    if (options.method === 'rank' && this._followsNumber(options)) return refusedAsSet('Ranks follow no number. Choose another Test.');
    if (options.method === 'rank' && adjusted.length > 0) return refusedAsSet('Ranks adjust for nothing. Choose another Test, or None in Adjust for.');
    // Cells drawn by the cell-type field at unequal shares: its proportions
    // are the subsample's design, not the data's.
    const choice = describeOpenCellChoice(this._openCells());
    if (choice !== null && choice.method === 'stratified' && !choice.representative
      && choice.field === (namesShown(this.dataLayer.state).lasting.obs.get(options.cellTypes) ?? options.cellTypes)) {
      return refusedAsSet(`The subsample set these shares. The open cells keep each ${options.cellTypes} at a chosen size, so its proportions are the subsample's, not the data's. Open every cell, or a uniform or proportional subsample.`);
    }
    // Whether two conditions are compared, and so which is the reference, is known once they are counted.
    if (options.condition !== '' && options.reference === '' && !this._followsNumber(options) && this._conditionsCompared(options) === null) {
      const failure = this._fieldGroups.failure(options.condition);
      return failure === null ? 'Reading the conditions…' : `The conditions were not read. ${joinFailure(`${options.condition} could not be read`, sayFailure(failure))}`;
    }
    return null;
  }

  /** @override */
  _runInputsRead() {
    return this._fieldGroups.underWay();
  }

  /** How sure one of many comparisons with the reference is. @override */
  _getRunNotice(options) {
    if (options.condition === '' || options.reference === '' || this._followsNumber(options)) return null;
    const compared = this._conditionsCompared(options);
    const chance = compared === null ? null : chanceOfMany(compared.length - 1);
    return chance === null ? null : { text: chance.line, whole: chance.sentence, warning: null };
  }

  /** What many comparisons with one reference show by chance (`shared/many-comparisons.js`), or null. @private */
  _chanceOf({ test }) {
    return test === null || test.against === null ? null : chanceOfMany(test.against.length);
  }

  /** The fields the test adjusts for: none without one across samples. @private */
  _adjustedFor({ samples, condition, adjustFor }) {
    return samples === '' || condition === '' ? [] : adjustFor ?? [];
  }

  _isDisplayOption(key) {
    return COMPOSITION_DISPLAY_OPTIONS.includes(key);
  }

  /** @override */
  colorsDrawn() {
    if (this._lastResult === null) return [];
    const { data: { bars, strips }, options, composition: { fields } } = this._lastResult;
    return options.view === 'strips' && strips !== null ? [{ field: fields.condition, names: strips.conditions }] : [{ field: fields.cellTypes, names: bars.types }];
  }

  /** @override */
  _rebuildForDisplay(options) {
    const composition = this._lastResult?.composition;
    return composition ? this._buildResult(composition, options) : null;
  }

  /** The result as shown: what the run counted and tested, drawn by the display options as the legends of its fields are now. */
  _buildResult(composition, options) {
    const { cellTypes, condition } = composition.fields;
    return {
      type: 'composition',
      plotType: 'composition-bars',
      title: 'Composition',
      subtitle: condition === '' ? cellTypes : `${cellTypes} ${composition.number === null ? 'by' : 'along'} ${condition}`,
      // Along a number the samples are what is looked at first, over it.
      options: composition.number === null ? {} : { view: 'strips' },
      data: this._plotData(composition, options),
      composition
    };
  }

  /** @override */
  _takesCellSample() {
    return true;
  }

  async _runAnalysisImpl(options, requestId, job, cells) {
    const signal = job.signal;
    const { sample, inputs } = cells;
    job.setPlan('Counts every cell once');
    job.step('Reading the fields');
    const load = key => (key === '' ? null : inputs.field(key, { signal }));
    const asked = this._adjustedFor(options);
    const follows = this._followsNumber(options);
    const [typeField, sampleField, compared, mayShare, covariateFields] = await Promise.all([
      load(options.cellTypes), load(options.samples), load(options.condition),
      options.samples === '' ? [] : this.dataLayer.readFieldsSamplesMayShare(options.samples, { signal, inputs }),
      Promise.all(asked.map(load))
    ]);
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const conditionField = follows ? null : compared;
    const samplesOfCells = sampleField === null ? null : { codes: sampleField.codes, missingCode: missingCategoryCode(sampleField.codes) };
    // Along a number: each cell's, and paired, each sample's cells at each value of it as a sample of their own.
    const numbers = follows ? { name: options.condition, values: numbersOfField(compared) } : null;
    const atValues = follows && options.paired ? samplesAtValues(samplesOfCells, numbers.values) : undefined;
    if (atValues === null) throw runRefusal('samples-number-of-cells', { name: options.condition });

    // Cell types: every category, or the chosen ones, renumbered so the
    // proportions are of the chosen types only.
    const { groupOfCode: typeIndexOfCode, codeOfGroup: typeCodes } =
      groupsChosen(typeField.categories, options.onlyTypes.mode === 'subset' ? new Set(options.onlyTypes.ids) : null);
    // Named as shown (`(empty)`, `(blank)` for a category with no name).
    const typeNames = typeCodes.map(code => categoryDisplayName(typeField.categories[code]));
    const typeColors = typeCodes.map(code => typeField.categoryCss(code));
    const typeCategories = typeField.categories.map(categoryDisplayName);
    const without = [...this.dataLayer.placesOf(options.cellTypes, typeCategories)].filter(code => typeIndexOfCode[code] < 0).map(code => typeCategories[code]);
    const sampleNames = sampleField === null ? null : sampleField.categories.map(categoryDisplayName);
    const sampleCount = atValues?.sampleOf.length ?? sampleNames?.length ?? 0;
    // The reference stands first, the condition the others are over; the others as they are listed. Of two the first is
    // the reference whether it was chosen or not.
    const referenceCode = conditionField === null || options.reference === '' ? -1 : conditionField.categories.findIndex(label => categoryOptionId(label) === options.reference);
    const listedCodes = conditionField === null ? [] : [...this.dataLayer.placesOf(options.condition, conditionField.categories.map(categoryDisplayName))];
    const conditionCodes = referenceCode < 0 ? listedCodes : [referenceCode, ...listedCodes.filter(code => code !== referenceCode)];
    const conditionNames = conditionCodes.map(code => categoryDisplayName(conditionField.categories[code]));
    const cellCount = typeField.codes.length;
    // A first pass (`shared/progressive-cells.js`): the scope's cells in the sample.
    const chosen = cellScope(options.cells, cells, cellCount);
    const scope = sample === null ? chosen : sample.mask(chosen);

    job.step('Counting cells');
    const counted = await getComputeManager().execute(
      OperationType.COMPOSITION_COUNTS,
      {
        typeCodes: typeField.codes,
        typeIndexOfCode,
        typeCount: Math.max(1, typeNames.length),
        sampleCodes: sampleField === null ? null : atValues?.codes ?? sampleField.codes,
        sampleIndexOfCode: sampleField === null ? null : Int32Array.from({ length: Math.max(1, sampleCount) }, (_, index) => index),
        sampleCount: sampleField === null ? 1 : Math.max(1, sampleCount),
        conditionCodes: conditionField === null ? null : conditionField.codes,
        conditionIndexOfCode: conditionField === null ? null : Int32Array.from(conditionCodes, (_, code) => conditionCodes.indexOf(code)),
        conditionCount: conditionField === null ? 1 : Math.max(1, conditionNames.length),
        scope
      },
      // The codes are the fields' own arrays: copied, never moved.
      { transfer: false, signal }
    );
    if (!this._isCurrentAnalysisRequest(requestId)) return null;

    // Keep the units that have cells; a sample in two conditions is two units.
    const conditionCount = conditionField === null ? 1 : Math.max(1, conditionNames.length);
    const typeCount = typeNames.length;
    const present = presentCompositionUnits(counted, conditionCount);
    // The sample each unit is of: along a number followed within each, several units are of one.
    const unitSample = atValues === undefined ? present.unitSample : present.unitSample.map(place => atValues.sampleOf[place]);
    const cellsOfConditions = () => this._cellsOfConditions({ typeField, typeIndexOfCode, sampleField, sampleNames, conditionField, codesOfConditions: present.conditions.map(index => conditionCodes[index]), scope });
    const fieldsOfUnits = (/** @type {Object[]} */ fields, compares = false) => (fields.length === 0 ? [] : this._fieldsOfSamples(fields, cellsOfConditions(), {
      samples: atValues ?? samplesOfCells, present, sampleOf: place => sampleNames[atValues === undefined ? place : atValues.sampleOf[place]],
      // Several values within a sample are followed there; a number of the cells is nowhere.
      useOf: compares ? () => (samplesAtValues(samplesOfCells, numbers.values) === null ? 'of cells' : 'compared') : null
    }));
    const number = numbers === null ? null : fieldsOfUnits([numbers], true)[0];
    const splitSamples = sampleNames === null || conditionField === null
      ? []
      : present.splitSamples.map(sample => sampleNames[sample]);
    const split = new Set(splitSamples);
    const units = Array.from(unitSample, (sample, unit) => {
      const sampleName = sampleNames === null ? '' : sampleNames[sample];
      const conditionName = number !== null ? numberSaid(number.ofUnit[unit])
        : conditionField === null ? '' : conditionNames[present.conditions[present.unitCondition[unit]]];
      return {
        sample: sampleName,
        condition: conditionName,
        label: unitLabel(sampleName, conditionName, atValues !== undefined || split.has(sampleName))
      };
    });
    const counts = present.counts;
    if (units.length === 0) throw runRefusal('composition-no-cells', { fields: [options.cellTypes, options.samples, options.condition].filter(field => field !== '') });
    const conditionOfUnit = present.unitCondition;
    const presentConditions = conditionField === null ? [] : present.conditions;
    if (conditionField !== null && options.reference !== '' && (referenceCode < 0 || presentConditions[0] !== 0)) {
      throw runRefusal('analysis-reference-no-cells', { field: options.condition, reference: options.reference });
    }
    job.step('Testing');
    // Samples with cells in several of the conditions: those a paired test
    // takes, counted unpaired too so the result says when one is possible.
    const several = presentConditions.length;
    const samplesInBoth = number !== null ? (options.paired ? samplesInSeveral(unitSample.filter((_, unit) => Number.isFinite(number.ofUnit[unit]))) : null)
      : sampleField !== null && several >= 2 ? samplesInSeveral(unitSample) : null;
    const paired = options.paired && sampleField !== null && (number !== null || conditionField !== null);
    if (paired && number !== null && samplesInBoth === 0) throw runRefusal('samples-number-of-donors', { field: options.samples, compared: number.name });
    if (paired && number === null && !pairsOf(options.method, several)) {
      throw runRefusal('composition-paired-conditions', { field: options.condition, conditions: several, ranks: compositionOptions.entry('method').choices.find(({ value }) => value === 'rank').label });
    }
    // A type is tested over the pairs holding its cells, at least
    // MIN_PAIRS_WITH_CELLS of them: with fewer pairs in all no type could be.
    if (paired && samplesInBoth < MIN_PAIRS_WITH_CELLS) {
      throw runRefusal('composition-paired-too-few-samples', { field: options.samples, least: MIN_PAIRS_WITH_CELLS, samples: samplesInBoth, conditions: several, number: number?.name ?? null });
    }
    // The samples' fields, and whose they are, are read of the cells counted.
    const covariates = covariateFields.map((field, at) => ('values' in field ? { name: asked[at], values: field.values }
      : { name: asked[at], codes: field.codes, missingCode: missingCategoryCode(field.codes), categories: field.categories.map(categoryDisplayName) }));
    const tests = number !== null || presentConditions.length >= 2;
    const tested = !tests ? null : {
      counts,
      typeCount,
      unitCount: units.length,
      conditionOfUnit,
      conditionCount: number === null ? presentConditions.length : 1,
      samples: sampleField !== null,
      unitSample,
      number,
      covariates: fieldsOfUnits(covariates),
      paired,
      reference: referenceCode >= 0,
      method: options.method,
      correction: options.correction
    };
    const test = tested === null ? null : testComposition(tested);
    // Too few samples leave the counts to be looked at; a field that cannot be adjusted for, or followed, is to be changed.
    if (test !== null && ['confounded', 'saturated', 'one-number'].includes(test.refusal?.code)) {
      const { code, facts } = designRefusal(test.refusal, {
        replicates: options.samples, minCells: 1, compared: options.condition, groups: presentConditions.map(index => conditionNames[index]), asked
      });
      throw runRefusal(code, facts);
    }

    let totalCells = 0;
    for (const value of counts) totalCells += value;
    const composition = {
      fields: { cellTypes: options.cellTypes, samples: options.samples, condition: options.condition },
      // The fields a sample must have a value of to be tested: the number's, and those adjusted for.
      asked: number === null ? asked : [number.name, ...asked],
      cells: options.cells,
      types: typeNames,
      typeColors,
      // The types left out, by name: the shares are of the others' cells.
      without,
      samples: sampleNames === null ? null : [...new Set(units.map(unit => unit.sample))],
      units,
      conditions: presentConditions.map(index => conditionNames[index]),
      // The first of them, where the others were compared with it.
      reference: presentConditions.length === 2 || referenceCode >= 0 ? conditionNames[presentConditions[0]] : null,
      number,
      conditionColors: presentConditions.map(index => conditionField.categoryCss(conditionCodes[index])),
      counts,
      conditionOfUnit,
      splitSamples,
      totalCells,
      method: options.method,
      correction: options.correction,
      samplesInBoth,
      ...(sizesOfClones(options.cellTypes, typeField) ? { ofCloneSizes: true } : {}),
      // Whether several of the samples tested are of one donor, by another field of the cells.
      sharedDonors: sampleField === null || !tests ? null : donorsOfSamples({
        question: number !== null ? 'number' : presentConditions.length === 2 ? 'groups' : 'any', cellsOfGroups: cellsOfConditions,
        replicates: { codes: sampleField.codes, categories: sampleNames, mayShare, minCellsPerSample: 1 },
        units: { unitSample, unitGroup: conditionOfUnit, unitCount: units.length }, number: numbers, covariates, pointCount: cellCount
      }),
      test,
      // The types called because another changed; not asked again of a result without such ones.
      moved: tested === null || (without.length > 0 && without.length <= MOST_MOVERS) ? [] : movedByOthers(tested, test)
    };
    // What limits the test goes to the notification center once per run;
    // the result's line keeps it behind its (i).
    for (const limit of this._resultLimits(composition)) {
      if (limit.tone === 'warning') this._notifications.info(limit.value, { category: 'analysis' });
    }
    return this._buildResult(composition, options);
  }

  /**
   * How the result's types, units and conditions are shown: their order, that
   * of their fields with the reference before the others, and their colors.
   * @returns {Listed}
   */
  _listed({ fields, types, typeColors, units, conditions, conditionColors, number, reference }) {
    /** The units' places by what `key` calls them in `field`. */
    const ranksIn = (field, key) => {
      const names = [...new Set(units.map(unit => unit[key]))];
      const ranks = new Map(this.dataLayer.placesOf(field, names).map((index, rank) => [names[index], rank]));
      return units.map(unit => ranks.get(unit[key]));
    };
    const bySample = ranksIn(fields.samples, 'sample');
    const placed = unit => (Number.isFinite(number.ofUnit[unit]) ? number.ofUnit[unit] : Number.MAX_VALUE);
    const byCondition = number === null ? ranksIn(fields.condition, 'condition') : units.map((_, unit) => placed(unit));
    const placesOfConditions = this.dataLayer.placesOf(fields.condition, conditions);
    return {
      types: this.dataLayer.placesOf(fields.cellTypes, types),
      conditions: reference === null ? placesOfConditions : [0, ...placesOfConditions.filter(place => place !== 0)],
      units: units.map((_, unit) => unit).sort((a, b) => bySample[a] - bySample[b] || byCondition[a] - byCondition[b]),
      typeColors: this.dataLayer.colorsOf(fields.cellTypes, types, typeColors),
      conditionColors: this.dataLayer.colorsOf(fields.condition, conditions, conditionColors),
    };
  }

  /** The cells counted of each condition compared; along a number, all of them. @private */
  _cellsOfConditions({ typeField, typeIndexOfCode, sampleField, sampleNames, conditionField, codesOfConditions, scope }) {
    const cells = typeField.codes.length;
    const counted = new Uint8Array(cells);
    for (let cell = 0; cell < cells; cell++) {
      const type = typeIndexOfCode[typeField.codes[cell]] ?? -1;
      if (type >= 0 && sampleField.codes[cell] < sampleNames.length && (scope === null || scope[cell] !== 0)) counted[cell] = 1;
    }
    if (conditionField === null) return [cellsByCategory(counted, 2, null)[1]];
    const ofCondition = cellsByCategory(conditionField.codes, conditionField.categories.length, counted);
    return codesOfConditions.map(code => ofCondition[code]);
  }

  /**
   * Each field's value in each unit of the counts; one that differs within a
   * sample is refused, the sample named. `useOf` says of the number followed
   * whether it could be within each sample (`compared`) or is one `of cells`;
   * null of a field adjusted for.
   * @private
   */
  _fieldsOfSamples(fields, groups, { samples, present, sampleOf, useOf }) {
    const units = sampleUnits({ groups, samples, pointCount: samples.codes.length, minCellsPerSample: 1 });
    const unitOf = new Map(Array.from(units.unitSample, (sample, unit) => [`${units.unitGroup[unit]} ${sample}`, unit]));
    return fields.map(field => {
      const { ofUnit, differsIn } = fieldOfUnits(units, field);
      if (differsIn >= 0) {
        const { code, facts } = differsRefusal({ name: field.name, use: useOf?.() ?? 'adjusted for' }, sampleOf(units.unitSample[differsIn]));
        throw runRefusal(code, facts);
      }
      return {
        name: field.name,
        ofUnit: ofUnit.map((_, at) => ofUnit[unitOf.get(`${present.unitCondition[at]} ${present.unitSample[at]}`)]),
        ...('categories' in field ? { categories: field.categories } : {})
      };
    });
  }

  /** Both plots' data: bars, and per-sample points when there are samples. */
  _plotData(composition, options) {
    const listed = this._listed(composition);
    const { order, bars, strips } = compositionPlotData(composition, options, listed);
    if (composition.number === null) return { bars, strips: composition.samples === null ? null : strips, along: null };
    const shown = this._typeShown(composition);
    return { bars, strips: null, along: overNumberData(composition, shown === null ? order : [shown], listed) };
  }

  /** The type shown over a number, by its place: the one asked for, else the one that changes most surely; null: every one. @private */
  _typeShown(composition) {
    const { group } = this._shown;
    if (group === EVERY_TYPE && !composition.types.includes(EVERY_TYPE)) return null;
    const asked = composition.types.indexOf(group);
    return asked < 0 ? mostChanged(composition) : asked;
  }

  _getOutcome(result = this._lastResult) {
    const composition = result?.composition;
    if (!composition) return null;
    if (composition.test === null) return { line: `${formatCountOf(composition.types.length, 'cell type')} in ${formatCountOf(composition.totalCells, 'cell')}` };
    const { differ, tested } = this._typesThatDiffer(composition);
    if (tested === 0) return { line: 'No cell type tested' };
    const line = `${formatCount(differ)} of ${formatCountOf(tested, 'cell type')} ${composition.number === null ? 'differ' : 'change'}`;
    return { line, message: `${line} (adj. p ≤ ${ADJUSTED_P_SIGNIFICANT})` };
  }

  /** How many samples a test read, as its result line says them: a paired one, those compared with themselves. @private */
  _samplesTested({ conditions, number, test }) {
    const of = [...test.unitsPerCondition];
    if (test.pairs !== null) return number === null && conditions.length === 2 ? formatCountOf(test.pairs, 'pair') : `${formatCount(test.pairs)} paired`;
    if (of.length === 2) {
      const [compared, reference] = comparedFirst(of);
      return `${formatCount(compared)} vs ${formatCountOf(reference, 'sample')}`;
    }
    return formatCountOf(of.reduce((sum, count) => sum + count, 0), 'sample');
  }

  /** What was compared, a sentence. @private */
  _comparedWords(composition) {
    const { conditions, fields, number, samples, test } = composition;
    const share = 'by each type\'s share of';
    const among = amongWords(composition);
    if (number !== null) {
      return test.pairs === null ? `Change with ${number.name}, ${share} a sample's cells${among} (${fields.samples}).`
        : `Change with ${number.name} within each of the ${formatCountOf(test.pairs, 'sample')} (${fields.samples}) ${inSeveral(composition)}, ${share} its cells${among} at each value.`;
    }
    const named = conditions.map((name, at) => (samples === null || test.pairs !== null ? name : `${name} (${formatCountOf(test.unitsPerCondition[at], 'sample')})`));
    const sides = sidesWords(named, composition);
    if (samples === null) return `${sides}, by the cells of each type${among === '' ? '' : `, among the cells${among}`}.`;
    if (test.pairs === null) return `${sides}, ${share} a sample's cells${among} (${fields.samples}).`;
    const single = samples.length - composition.samplesInBoth;
    return `${sides} within each of the ${formatCountOf(test.pairs, 'sample')} (${fields.samples}) with cells ${inSeveral(composition)}, ${share} its cells${among}.` +
      (single === 0 ? '' : ` ${formatCountOf(single, 'sample')} with one of them only ${single === 1 ? 'is' : 'are'} drawn, and left out of the test and the means.`);
  }

  /** How many cell types a test calls different, of those it could test: one it could not neither differs nor is alike. */
  _typesThatDiffer({ test }) {
    return { differ: test.adjustedP.filter(p => p <= ADJUSTED_P_SIGNIFICANT).length, tested: test.typeTest.filter(isTested).length };
  }

  /** The same of each condition compared with the reference, as the conditions are listed. @private */
  _againstCounts(composition) {
    return this._listed(composition).conditions.flatMap(condition => composition.test.against.filter(one => one.condition === condition)
      .map(one => ({ name: composition.conditions[condition], ...this._typesThatDiffer({ test: one }) })));
  }

  /**
   * What the result line says: with a test, how many types differ and between
   * how many samples of each condition, in words of a known length that fit
   * the narrowest panel, else what was counted. Behind its (i): what was
   * compared, then each limit of its test and why. The conditions' names and
   * the test are the Expand view's table (`_renderModalStats`).
   * @override
   */
  _resultSay({ composition }) {
    const { conditions, number, samples, test } = composition;
    const { facts, actions } = this._cautionsSay(this._resultLimits(composition));
    const cells = formatCountOf(composition.totalCells, 'cell');
    if (test === null) return { text: `${formatCountOf(composition.types.length, 'cell type')} · ${cells}`, facts, actions };
    const tested = samples === null ? cells : this._samplesTested(composition);
    const chance = this._chanceOf(composition);
    const types = this._typesThatDiffer(composition);
    return {
      text: `${types.tested === 0 ? 'No type tested' : `${formatCount(types.differ)} of ${formatCountOf(types.tested, 'type')} ${number === null ? 'differ' : 'change'}`} · ${tested}`,
      facts: [
        { label: 'Compared', value: this._comparedWords(composition) },
        ...(test.against === null ? [] : [{ label: `Against ${conditions[0]}`, value: `${this._againstCounts(composition).map(({ name, differ, tested: ofTypes }) => `${name}: ${formatCount(differ)} of ${formatCountOf(ofTypes, 'type')} differ`).join('; ')}.` }]),
        ...(chance === null ? [] : [{ label: 'By chance', value: chance.sentence }]),
        ...(types.tested === 0 ? [] : [{ label: 'Test', value: [`${compositionTestWords(composition)}.`, ...(againstWords(composition) === null ? [] : [`${upperFirst(againstWords(composition))}.`]), sharedVarianceWords(composition)].filter(words => words !== null).join(' ') }]),
        ...(number === null || types.tested === 0 ? [] : [{ label: 'Line', value: `${lineWords(composition)}. The band is its 95% interval.` }]),
        ...(number === null || test.pairs === null || types.tested === 0 ? [] : [{ label: 'Rates', value: `${upperFirst(takenAlikeWords(number.name, composition.fields.samples))}.` }]),
        ...compositionLeftOut(composition).map(value => ({ label: 'Left out', value: `${value}.` })),
        ...facts
      ],
      actions,
    };
  }

  /**
   * What limits the samples tested, said to a person and to an agent: clone sizes for cell types, donors with several
   * samples, or in both conditions and not paired (`stats/replicate-words.js`); and the types called because another
   * changed (`movedCautions`).
   */
  _cautionsOf(composition) {
    const { samples } = composition.fields;
    const schema = this._getOptionsSchema();
    /** @type {import('../../stats/replicate-words.js').ReplicateCaution|null} */
    const ofCloneSizes = composition.test === null || composition.samples === null || composition.ofCloneSizes !== true ? null : {
      label: 'Clone sizes', tone: 'warning', use: null,
      value: 'The more cells of a sample are read, the more of its clones look large, so samples read to different depths differ by that alone. The analysis Clones compares the share expanded at one number of cells.'
    };
    const shared = sharedDonorCaution(composition.sharedDonors, {
      samples, label: schema.entry('samples').label, leastPairs: MIN_PAIRS_WITH_CELLS, mostGroups: composition.method === 'rank' ? 2 : Infinity,
      paired: composition.test !== null && composition.test.pairs !== null,
      options: (field, paired, without = []) => ({
        samples: field, ...(paired ? { paired: true } : {}),
        ...(without.length === 0 ? {} : { adjustFor: composition.asked.filter(name => name !== composition.number?.name && !without.includes(name)) })
      }),
    });
    const { test, samplesInBoth } = composition;
    const unused = test === null || composition.number !== null || samplesInBoth === null || !pairsOf(composition.method, composition.conditions.length) ? null : unusedPairsCaution([{
      paired: test.pairs !== null, inBoth: samplesInBoth,
      samples: composition.conditions.map((_, condition) => composition.conditionOfUnit.reduce((count, of) => count + (of === condition ? 1 : 0), 0)),
    }], { field: samples, label: schema.entry('paired').label, leastPairs: MIN_PAIRS_WITH_CELLS, options: { paired: true } });
    return [...[ofCloneSizes, shared, unused].filter(caution => caution !== null), ...movedCautions(composition)];
  }

  /**
   * What the test could not do, each in a few words and why, with a tone
   * where it is a caution (the types not tested are no caution: each says so
   * in its own row).
   * @returns {Array<Omit<import('../../stats/replicate-words.js').ReplicateCaution, 'tone'> & {tone: 'warning'|'info'|null}>}
   */
  _resultLimits(composition) {
    const limits = [];
    if (composition.conditions.length >= 2 && composition.samples === null) {
      limits.push({ label: 'Cells as replicates', tone: 'warning', use: null, value: 'Without samples the tests treat every cell as a replicate, which overstates the evidence. Choose a samples field to test across samples.' });
    }
    if (composition.splitSamples.length > 0) {
      limits.push({
        label: `${composition.splitSamples.length} split ${countNoun(composition.splitSamples.length, 'sample')}`,
        // Paired, that is what the test is of.
        tone: composition.test !== null && composition.test.pairs !== null ? null : 'info',
        use: null,
        value: `Samples spanning conditions are counted once per condition: ${composition.splitSamples.join(', ')}`
      });
    }
    if (composition.test !== null) {
      if (composition.test.refusal !== null) limits.push({ label: 'Too few samples', tone: 'warning', use: null, value: noTestWords(composition) });
      const left = fewLeftWords(composition);
      if (left !== null) limits.push({ label: 'Few samples', tone: 'warning', use: null, value: left });
    }
    limits.push(...this._cautionsOf(composition));
    if (composition.test !== null) limits.push(...typesNotTested(composition).map(words => ({ ...words, tone: null, use: null })));
    return limits;
  }

  /** The preview leaves the legend out (the pointer names each type); the expanded view shows it. @override */
  _previewOptions(_result, options) {
    return { ...options, legendPosition: 'none' };
  }

  async _showResult(result, requestId) {
    // The plot's place first: made anew, it empties what the result stands in.
    this._previewHostFor(this._plotContainerIdBase);
    this._offerTypes(result, result.options, this._resultContainer);
    const rendered = await this._renderPreviewPlot({
      result,
      requestId,
      containerId: this._plotContainerIdBase,
      expandable: true
    });
    if (rendered === null || !this._isCurrentAnalysisRequest(requestId)) return rendered;
    this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /** Beside a plot along a number, at the top of `within`: the select of the cell type it shows. @private */
  _offerTypes({ composition, data }, options, within) {
    const kept = this._pickers.find(picker => picker.within === within && picker.row.isConnected);
    this._pickers = this._pickers.filter(picker => picker !== kept && picker.row.isConnected);
    if (!showsAlong(data, options)) {
      kept?.row.remove();
      return;
    }
    let picker = kept;
    if (picker === undefined) {
      const made = createSelect({ name: 'composition-type', options: [], onChange: value => this._choose(value) });
      made.setAttribute('aria-label', 'Cell type shown');
      picker = { within, select: made, row: createField({ label: 'Cell type', control: made }) };
      within.prepend(picker.row);
    }
    this._pickers.push(picker);
    const { select } = picker;
    const listed = this._listed(composition).types.map(place => composition.types[place]);
    const every = listed.includes(EVERY_TYPE) || listed.length < 2 ? [] : [EVERY_TYPE];
    select.replaceChildren(...[...every, ...listed].map(name => new Option(name, name)));
    const shown = this._typeShown(composition);
    select.value = shown === null ? EVERY_TYPE : composition.types[shown];
  }

  /** Show another cell type over the number, as a person chose it: a step. @private */
  _choose(group) {
    this._recordPersonChange('view', { view: { group } });
    this._followView({ group });
  }

  /** @private */
  _followView(view) {
    this._shown = { ...this._shown, ...view };
    if (this._lastResult?.composition) this._trackInteractiveTask(this._redrawForDisplay(), `${this._getTitle()} display`);
  }

  /**
   * A result along a number shows the samples over it first, and one of
   * conditions its bars: what was chosen for one is not the other's.
   * @override
   */
  _withShownLook(result) {
    const follows = of => (of?.composition?.number ?? null) !== null;
    return this._lastResult && follows(this._lastResult) !== follows(result) ? result : super._withShownLook(result);
  }

  /** Over a number, a plot of another cell type is of something else. @override */
  _isOfSame(shown, result) {
    const alone = ({ data }) => (data.along?.panels.length === 1 ? data.along.panels[0].name : null);
    return super._isOfSame(shown, result) && alone(shown) === alone(result);
  }

  /** The plot chosen in the expanded view is the preview's too, with its select. @override */
  async _rerenderAfterOptionChange(revision, requestedOptions) {
    await super._rerenderAfterOptionChange(revision, requestedOptions);
    const result = this._lastResult;
    if (this._isDestroyed || revision !== this._optionRenderRevision || !result?.composition || !this._plotPanel.hasPreview) return;
    this._offerTypes(result, result.options, this._resultContainer);
  }

  // ---------------------------------------------------------------- Expanded view

  /** @override */
  _renderModalOptions(container, plotOptions = this._viewedResult()?.options ?? {}) {
    super._renderModalOptions(container, plotOptions);
    const result = this._viewedResult();
    if (result?.composition) this._offerTypes(result, plotOptions, container);
  }

  _renderModalStats(container) {
    const composition = this._lastResult?.composition;
    if (!composition) return;
    const rows = [
      ['Cells', `${formatCount(composition.totalCells)}${amongWords(composition)}`],
      ['Cell types', formatCount(composition.types.length)],
      ['Samples', composition.samples === null ? 'None' : formatCount(composition.samples.length)],
      composition.number === null ? ['Conditions', composition.conditions.length === 0 ? 'None' : composition.conditions.join(', ')] : ['Compared', this._comparedWords(composition)]
    ];
    if (composition.test !== null) {
      rows.push(['Test', compositionTestWords(composition)]);
      if (againstWords(composition) !== null) rows.push(['Comparisons', upperFirst(againstWords(composition))]);
      const model = describeShareModel(composition);
      if (model !== null) rows.push(['Model', model]);
      for (const left of compositionLeftOut(composition)) rows.push(['Left out', left]);
      if (composition.number !== null) rows.push(['Samples tested', this._samplesTested(composition)]);
      else if (composition.samples !== null && composition.test.pairs === null) {
        rows.push(['Samples tested', composition.conditions.map((name, at) => `${name}: ${formatCount(composition.test.unitsPerCondition[at])}`).join(', ')]);
      }
      if (composition.number === null && composition.samplesInBoth !== null) {
        const single = composition.samples.length - composition.samplesInBoth;
        rows.push([`Samples ${inSeveral(composition)}`, `${formatCount(composition.samplesInBoth)}${composition.test.pairs !== null ? `, tested paired${single === 0 ? '' : `; ${formatCount(single)} with one only left out`}` : ''}`]);
      }
      rows.push(['Multiple testing', CORRECTION_LABELS[composition.correction]]);
      if (composition.test.overall !== null) {
        rows.push(['Type × condition χ²', `${composition.test.overall.statistic.toFixed(2)} (df ${composition.test.overall.df}), p ${formatPValue(composition.test.overall.pValue)}`]);
      }
    }
    /** A file beside the results' own (`tableFile`), written now. */
    const csv = (/** @type {() => ({name: string, csv: string}|null)} */ fileOf) => ({
      format: 'CSV',
      write: () => {
        const file = fileOf();
        if (file === null) return null;
        downloadCSV(file.csv, file.name);
        return [];
      },
    });
    container.replaceChildren(
      createFactList(rows.map(([label, value]) => ({ label, value }))),
      this._fileRow([
        { label: 'Counts CSV', title: 'Cells per cell type and sample, for other tools', ...csv(() => this._countsFile()) },
        ...(composition.number === null ? [] : [{ label: 'Points CSV', title: `Each cell type's share in each sample over ${composition.number.name}, with the line`, ...csv(() => this._pointsFile()) }]),
      ]).root,
    );
  }

  _renderModalAnnotations(container) {
    const composition = this._lastResult?.composition;
    if (!composition) return;
    const { types, conditions, number, test } = composition;
    if (number === null && conditions.length < 2) {
      container.replaceChildren(createEmptyState('Choose a condition to compare the proportions.'));
      return;
    }
    const listed = this._listed(composition);
    const adjusted = test?.model?.adjusted ?? [];
    const several = test !== null && test.against !== null;
    const compared = test === null ? [] : listed.conditions.flatMap(condition => comparisonsOf(test, conditions.length).filter(one => one.condition === condition));
    const marked = p => `${formatPValue(p)} ${starsOf(p)}`.trimEnd();
    /** A comparison's columns: its change, that with the fields adjusted for taken out, and of several its own p. */
    const columnsOf = one => {
      const name = conditions[one.condition];
      return [
        { key: `log2fc-${one.condition}`, title: several ? `log2 ${name}` : 'log2 ratio', hint: `The log2 ratio of the two means: ${aboveZero(name)}`, number: index => one.log2Ratio[index], text: change => formatDecimal(change, 2) },
        ...(adjusted.length === 0 ? [] : [{
          key: `adjusted-change-${one.condition}`, title: `Adjusted log2 ${composition.method === 'logit' ? 'odds' : 'ratio'}${several ? ` ${name}` : ''}`,
          hint: `The change with ${formatNames(adjusted)} taken out, as the test reads it: ${aboveZero(name)}`,
          number: index => one.difference[index], text: change => formatDecimal(change, 2),
        }]),
        ...(several ? [{
          key: `adjusted-${one.condition}`, title: `Adj. p ${name}`, hint: `Whether ${name} differs from ${conditions[0]}: corrected within each comparison`,
          number: index => one.adjustedP[index], text: marked, ascending: true,
        }] : []),
      ];
    };
    const changes = number === null ? compared.flatMap(columnsOf) : [{
      key: 'change', title: `log2 ${composition.method === 'logit' ? 'odds' : 'ratio'} per 1 of ${number.name}`,
      hint: `How much the share changes for 1 more of ${number.name}${adjusted.length === 0 ? '' : `, ${formatNames(adjusted)} taken out`}: above 0, it rises`,
      number: index => test.difference[index], text: change => formatSignificant(change, 2),
    }];
    const means = number !== null ? [
      { key: 'mean', title: 'Mean share', hint: 'Over the samples tested', number: index => test.meanProportion[index], text: mean => formatPercent(mean * 100, 1) },
    ] : listed.conditions.map(condition => ({
      key: `mean-${condition}`, title: `Mean ${conditions[condition]}`, number: index => (test === null ? NaN : test.meanProportion[index * conditions.length + condition]), text: mean => formatPercent(mean * 100, 1),
    }));
    /** Beside several comparisons, the columns of the one test of all the conditions say so. */
    const ofAny = title => (several ? { title: `${title}, any`, hint: 'Whether any of the conditions differs from the others: one test of them all' } : { title });
    /** Why a type has no test, in the few words its cell of the table has room for. */
    const untested = index => ({
      [NO_CELLS]: () => (test.pairs === null ? 'No cells in scope' : `No cells in the ${number === null ? 'pairs' : 'samples tested'}`),
      [TOO_FEW_PAIRS]: () => `Cells in ${formatCountOf(test.pairsTested[index], number === null ? 'pair' : 'sample')} of ${formatCount(test.pairs)}`,
      [NO_VARIATION]: () => 'No variation',
      [ONLY_TYPE]: () => 'Only cell type',
    }[test.typeTest[index]]?.() ?? NO_VALUE);
    const chance = this._chanceOf(composition);
    const said = chance === null ? [] : [Object.assign(document.createElement('p'), { className: 'analysis-modal-said', textContent: chance.sentence })];
    // What the ratios are over, said once: the conditions' names in every heading make it higher than the rows under it.
    if (number === null && compared.length > 0) {
      const over = several ? eachOverReference(composition.fields.condition, conditions[0]) : overReference(conditions[compared[0].condition], conditions[0]);
      said.push(createTableNote(`${adjusted.length === 0 ? 'log2 ratio' : 'Ratios'}: ${over}`));
    }
    container.replaceChildren(...said, createResultTable({
      label: 'Cell types',
      columns: [
        { key: 'type', title: 'Cell type', words: index => types[index], ...(number === null ? {} : { cell: index => this._typeCell(types[index]) }) },
        ...changes,
        ...(test === null ? [] : [{ key: 'adjusted', ...ofAny('Adj. p'), number: index => test.adjustedP[index], text: marked, missing: untested, ascending: true }]),
        ...means,
        ...(test === null ? [] : [
          { key: 'statistic', ...ofAny('Statistic'), number: index => test.statistic[index] },
          { key: 'p', ...ofAny('p'), number: index => test.pValue[index], text: formatPValue, ascending: true },
        ]),
      ],
      rows: listed.types,
    }).element);
  }

  /** A cell type by its name, which shows it over the number. @private */
  _typeCell(name) {
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'analysis-gene-link';
    open.textContent = name;
    open.title = `Show ${name}`;
    open.addEventListener('click', () => this._choose(name));
    return open;
  }

  /** The samples over the number followed: a row for each cell type and sample, with the test's line there, then those left out with why. @private */
  _pointsFile() {
    const composition = this._lastResult?.composition;
    if (!composition || composition.number === null) return null;
    const listed = this._listed(composition);
    const { columns, rows } = PlotRegistry.get('composition-bars').exportCSV({ along: overNumberData(composition, listed.types, listed) }, { view: 'strips' });
    return { name: this._fileNameOf(this._lastResult, 'points'), csv: [columns, ...rows.map(row => columns.map(column => row[column]))].map(cells => cells.map(toCSVCell).join(',')).join('\n') };
  }

  /** The counts table file: one row per cell type and one column per sample (or condition); null with no result. */
  _countsFile() {
    const composition = this._lastResult?.composition;
    if (!composition) return null;
    const { types, units, counts } = composition;
    const listed = this._listed(composition);
    const lines = [['cell_type', ...listed.units.map(unit => units[unit].label)].map(toCSVCell).join(',')];
    for (const type of listed.types) {
      lines.push([types[type], ...listed.units.map(unit => counts[type * units.length + unit])].map(toCSVCell).join(','));
    }
    return { name: this._fileNameOf(this._lastResult, 'counts'), csv: lines.join('\n') };
  }

  /**
   * The expanded view's CSV: the results per cell type when there is a
   * test, else the counts. Each click downloads one file (Safari keeps only
   * one download of a click); the counts beside results come from the
   * summary's own link. The rows are the agent's result table
   * (`compositionTable`) whole, with what a file read alone needs besides:
   * the statistic, the samples each condition's mean is over and, paired,
   * the pairs the test took, so the file reads without the screen.
   */
  tableFile() {
    const composition = this._lastResult?.composition;
    if (!composition) return null;
    if (composition.test === null) return this._countsFile();
    const { columns, rows } = compositionTable(composition, { file: true, listed: this._listed(composition) });
    const lines = [columns.map(toCSVCell).join(',')];
    for (const row of rows) lines.push(row.map(toCSVCell).join(','));
    return { name: this._fileNameOf(this._lastResult), csv: lines.join('\n') };
  }

  // ---------------------------------------------------------------- Sessions

  /**
   * As an agent reads the result (`describeResult`): each cell type's cells
   * and pooled proportion, and when tested its mean proportion per
   * condition, ratio, test and p values, the most significant first; not
   * tested, its proportion in each sample (or condition: each unit of the
   * bars), the most abundant first (top `top`).
   * @override
   */
  _resultTable(result, top) {
    const composition = result?.composition;
    if (!composition) return { columns: [], rows: [], total: 0, about: null };
    const { columns, rows, unitTotals } = compositionTable(composition, { file: false, listed: this._listed(composition) });
    const told = rows.slice(0, top).map(row => row.map(value => (typeof value === 'number' ? jsonNumber(value) : value)));
    return { columns, rows: told, total: composition.types.length, about: this._resultAbout(composition, unitTotals) };
  }

  /** @override */
  _runWords({ composition }) {
    const { fields, units, conditions, number, test } = composition;
    const counted = `${formatCountOf(composition.types.length, 'type')} of ${PLAIN_QUOTE(fields.cellTypes)} among ${formatCountOf(composition.totalCells, 'cell')}${amongWords(composition)}`;
    if (test === null) return `${counted}, counted in ${formatCountOf(units.length, 'bar')}; no test`;
    // Without samples a condition is its cells, which the test's name says.
    const sampled = composition.samples !== null;
    const sides = conditions.map((name, condition) => `${PLAIN_QUOTE(name)}${sampled ? ` (${formatCountOf(test.unitsPerCondition[condition], 'sample')})` : ''}`);
    return [
      counted,
      `${number === null ? sidesWords(sides, composition) : `change with ${PLAIN_QUOTE(number.name)}, ${formatCountOf(test.unitsPerCondition[0], 'sample')}`}${sampled ? `, samples of ${PLAIN_QUOTE(fields.samples)}` : ''}${test.pairs === null ? '' : ', paired'}`,
      `${compositionTestWords(composition)}${againstWords(composition) === null ? '' : `, and ${againstWords(composition)}`}, ${CORRECTION_LABELS[composition.correction]} over the types tested`,
    ].join('; ');
  }

  /** What to cite for the shown result: the paper its test of samples is after. */
  resultCitation() {
    const composition = this._lastResult?.composition ?? null;
    return composition === null ? null : papersOfComposition(composition);
  }

  /** What the composition counted and tested, as the expanded view's Statistics say it. */
  _resultAbout(composition, unitTotals) {
    const { fields, units, conditions, number, test } = composition;
    const { line, message = line } = this._getOutcome({ composition });
    const leftOut = test === null ? [] : compositionLeftOut(composition);
    const notTested = test === null ? [] : typesNotTested(composition).map(({ value }) => value);
    const where = inSeveral(composition);
    const chance = this._chanceOf(composition);
    const samplesOut = number === null ? [] : unitsLeftOut(composition);
    return {
      cell_types: fields.cellTypes,
      samples: fields.samples === '' ? null : fields.samples,
      condition: fields.condition === '' ? null : fields.condition,
      ...(number === null ? {} : { compared: `Change with ${number.name}` }),
      cells: composition.totalCells,
      ...(composition.without.length === 0 ? {} : { cells_are: `the cells${amongWords(composition)}: every share is of them alone` }),
      cells_per_unit: units.map((unit, index) => ({ name: unit.label, cells: unitTotals[index], ...(number === null ? {} : { value: jsonNumber(number.ofUnit[index]) }) })),
      ...(test === null ? { test: null } : {
        test: compositionTestWords(composition),
        ...(test.model === null ? {} : { model: describeShareModel(composition), adjusted_for: test.model.adjusted }),
        ...(leftOut.length === 0 ? {} : { left_out: leftOut }),
        ...(notTested.length === 0 ? {} : { not_tested: notTested }),
        ...(number !== null ? {
          samples_tested: test.unitsPerCondition[0],
          ...(samplesOut.length === 0 ? {} : { samples_left_out: samplesOut.map(({ sample, why }) => `${sample} (${why})`).join(', ') }),
        } : composition.samples === null ? {} : { samples_per_condition: conditions.map((name, condition) => ({ name, samples: test.unitsPerCondition[condition] })) }),
        ...(number !== null ? (test.pairs === null ? {} : {
          pairing: `paired: the number is followed within each of the ${formatCountOf(test.pairs, 'sample')} of ${fields.samples} ${where}, a sample's cells at each value one observation; each type tested over the samples holding its cells, a type in fewer than ${MIN_PAIRS_WITH_CELLS} not tested (test: too few pairs)`
        }) : composition.samplesInBoth === null ? {} : {
          pairing: test.pairs !== null
            ? `paired: ${formatCountOf(test.pairs, 'sample')} of ${fields.samples} ${where}; ${units.length - test.unitsPerCondition.reduce((sum, count) => sum + count, 0)} units of a sample in one condition only left out; each type tested over the pairs holding its cells, a type in fewer than ${MIN_PAIRS_WITH_CELLS} not tested (test: too few pairs); mean proportions and the log2 ratio are over the pairs' samples, as the test reads them`
            : composition.samplesInBoth >= MIN_PAIRS_WITH_CELLS
              ? `unpaired; ${formatCountOf(composition.samplesInBoth, 'sample')} of ${fields.samples} are ${where}: paired: true ${pairsOf(composition.method, conditions.length) ? 'tests them paired' : 'tests them paired with method logit or clr'}`
              : `unpaired; ${formatCountOf(composition.samplesInBoth, 'sample')} of ${fields.samples} ${where}, too few to pair`
        }),
        multiple_testing: CORRECTION_LABELS[composition.correction],
        // The result line's count, so that nobody counts the rows of a table that may be cut (`top`).
        significance: message,
        ...(test.overall === null ? {} : { overall: `type × condition χ² ${test.overall.statistic.toFixed(2)} (df ${test.overall.df}), p ${formatPValue(test.overall.pValue)}` })
      }),
      ...(composition.reference === null ? {} : { compared_with: composition.reference }),
      ...(test === null || test.against === null ? {} : {
        against_reference: {
          test: againstWords(composition),
          differ: this._againstCounts(composition).map(({ name, differ, tested }) => ({ name, types_differ: differ, types_tested: tested })),
          multiple_testing: `${CORRECTION_LABELS[composition.correction]} over the types of each comparison`,
        },
        ...(chance === null ? {} : { by_chance: chance.sentence })
      }),
      ...(test === null || (number === null && comparisonsOf(test, conditions.length).length === 0) ? {} : {
        direction: directionWords(composition),
      }),
      proportions: `of each unit's counted cells; ${number !== null ? 'mean_proportion is the mean over the samples tested' : 'mean_proportion_* is the mean over a condition\'s samples'}${number === null && test?.pairs != null ? ` ${where} (the pairs)` : ''}`
        + (test === null || fields.samples === '' ? '' : `; each sample's own are not listed: field_summary of ${fields.cellTypes} by ${fields.samples} counts its cells, and the CSV has them`)
    };
  }

  /** @override */
  _keptParts() {
    return ['composition'];
  }

  /** @override */
  _exportViewState() {
    return { ...this._shown };
  }

  /** @override */
  _importViewState(view) {
    if (Object.keys(view).join() !== 'group' || (view.group !== null && typeof view.group !== 'string')) {
      throw new TypeError('A Composition view must hold exactly the cell type it shows, a name or null');
    }
    this._shown = { group: view.group };
  }

  /** @override */
  _viewParams() {
    return { ...this._shown };
  }

  /** The cell type shown is shown still. @override */
  _followInView(before, after) {
    const at = before.composition.types.indexOf(this._shown.group);
    if (at >= 0) this._shown = { group: after.composition.types[at] };
  }

  /** @override */
  _prepareViewParams(rest) {
    this._refuseOtherViews(rest, ['group']);
    const composition = this._lastResult?.composition ?? null;
    if (rest.group === undefined) return () => false;
    if (composition === null || composition.number === null) {
      throw namedError(RangeError, 'composition-no-number', 'Composition shows one cell type only along a number: choose a number of the samples as Condition and run it.');
    }
    const group = rest.group === null ? null : nameInResult(this._resultInputs?.provenance?.names, composition.fields.cellTypes, composition.types, rest.group);
    if (group === this._shown.group) return () => false;
    if (group !== null && group !== EVERY_TYPE && !composition.types.includes(group)) {
      throw namedError(RangeError, 'composition-type-unknown', `There is no cell type ${quoteName(group)} in the Composition result; its cell types are ${listNames(composition.types)}, or ${quoteName(EVERY_TYPE)}.`,
        this._groupMissing(group, GROUPS_LISTED_BY.composition.group));
    }
    return () => {
      this._followView({ group });
      return true;
    };
  }

  _exportResult() {
    const { composition, options } = this._lastResult;
    return createResultEnvelope('composition', { composition, options });
  }

  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    // Checked as the data it is (`shared/analysis-result-checks.js`). Its cell types, samples and conditions are
    // the ones it counted: the fields it names are not asked for.
    const { composition, options } = restoredResultPayload(envelope, 'composition');
    await this._restoreAnalysisResult({ ...this._buildResult(composition, this._requireOptions()), options }, envelope.provenance);
  }
}

export function createCompositionUI(options) {
  const ui = new CompositionUI(options);
  ui.init(options.container);
  return ui;
}
