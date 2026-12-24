/**
 * @fileoverview Clones: how far the T or B cells of each group are expanded,
 * whether that differs between conditions, and which groups share clones.
 *
 * A field says which clone each cell is of: the file's own, or the one made
 * of a file of receptors (`ui/modules/from-table-receptors.js`). A run counts
 * the clones of every group in every sample and tests two numbers of them
 * over the samples (`stats/clones-run.js`), neither of which moves with how
 * many cells were read. The result is those numbers per sample, a matrix of
 * what the groups share, a table of the groups and one of the largest clones
 * (`stats/clones-words.js` says and tables them).
 *
 * @module analysis-types/clones-ui
 */

import { FormBasedAnalysisUI } from './base/form-based-analysis.js';
import { CLONES_OPTIONS } from '../../options/clones-options.js';
import { CORRECTION_LABELS } from '../../options/marker-options.js';
import { pairsIn, PRIOR } from '../../stats/clones-run.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import {
  CLONE_NUMBERS, DIFFERS_AT, cellsWords, clonesRunWords, clonesTable, comparedWords, comparisonsIn, differWords, fewCellsWords, groupHolds, groupIn, groupTable, groupsCounted,
  isNumberedPerRun, notTestedWords, noteWords, numberWords, samplesTable, shareText, sharingTable, testWords,
} from '../../stats/clones-words.js';
import { starsOf } from '../../stats/significance.js';
import { LEAST_SAMPLES } from '../../stats/sample-design.js';
import { designLeftOutWords, designRefusal, differsRefusal } from '../../stats/sample-design-words.js';
import { donorsOfSamples } from '../../stats/replicate-checks.js';
import { sharedDonorCaution, unusedPairsCaution } from '../../stats/replicate-words.js';
import { categoryOptionId, cellScope } from '../../shared/run-cells.js';
import { createResultEnvelope } from '../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { downloadCSV } from '../../shared/analysis-utils.js';
import { describeOpenCellChoice } from '../../shared/open-cell-choice.js';
import { runRefusal } from '../../shared/run-refusals.js';
import { withoutPlotNames } from '../../shared/plot-name-options.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { toCSVCell } from '../../operations/csv-export.js';
import { clonesView, clonesViews } from '../../plots/types/clones-plot.js';
import { createFieldGroups } from './field-groups.js';
import { fieldsOffered, isColumn } from './fields-offered.js';
import { categoryDisplayName } from '../../../actions/targets/names.js';
import { missingCategoryCode } from '../../../../data/categorical-storage-contract.js';
import { fieldCategoryCss } from '../../../utils/category-state.js';
import { NO_VALUE, formatCount, formatCountOf, formatNamesTogether, formatPValue, formatSignificant, jsonNumber } from '../../../../utils/format-units.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';
import { upperFirst } from '../../../../utils/text-case.js';
import { openFactsDialog } from '../../../ui/modules/from-table-dialog.js';
import { createFactList, createField, createSelect } from '../../../ui/components/controls.js';
import { createResultTable } from '../../../ui/components/result-table.js';

/** The least samples in several conditions a paired test is offered with. */
const LEAST_PAIRS = 3;
/** The fields that say a clone's receptors, as Cellucid names them where it reads their file (`data/receptors.js`). */
const RECEPTOR_FIELDS = Object.freeze(['TRB_cdr3', 'TRA_cdr3', 'TRD_cdr3', 'TRG_cdr3', 'IGH_cdr3', 'IG_light_cdr3']);
/** How many of the largest clones an agent reads. */
const TOLD_CLONES = 10;

/** Codes with -1 for no value. */
const codesOf = ({ codes }) => {
  const missing = missingCategoryCode(codes);
  return Int32Array.from(codes, code => (code === missing ? -1 : code));
};

/** The categories of a field some cell has, renumbered in the order given: `{names, codes: their places in the field, of: each cell's}`. */
function presentOf(field, codes, order, has) {
  const counts = new Uint32Array(field.categories.length);
  codes.forEach((code, cell) => { if (code >= 0 && has(cell)) counts[code] += 1; });
  const present = order.filter(code => counts[code] > 0);
  const placeOf = new Int32Array(field.categories.length).fill(-1);
  present.forEach((code, place) => { placeOf[code] = place; });
  return { codes: present, names: present.map(code => categoryDisplayName(field.categories[code])), of: Int32Array.from(codes, code => (code < 0 ? -1 : placeOf[code])) };
}

/** What most of a clone's cells hold in each field of receptors. */
function receptorsOfClones(fields, cloneOf, clones) {
  const row = new Map(Array.from(clones, (clone, at) => [clone, at]));
  return fields.map(({ name, field }) => {
    const counts = Array.from(clones, () => new Map());
    const codes = codesOf(field);
    cloneOf.forEach((clone, cell) => {
      const at = codes[cell] < 0 ? undefined : row.get(clone);
      if (at !== undefined) counts[at].set(codes[cell], (counts[at].get(codes[cell]) ?? 0) + 1);
    });
    return { name, of: counts.map(held => (held.size === 0 ? '' : categoryDisplayName(field.categories[[...held].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]]))) };
  }).filter(({ of }) => of.some(text => text !== ''));
}

export class ClonesUI extends FormBasedAnalysisUI {
  static getRequirements() {
    return { minPages: 0, maxPages: null, description: 'Choose the clones, the groups and the samples' };
  }

  constructor(options) {
    super(options);
    this._plotContainerIdBase = this._instanceId ? `${this._instanceId}-clones-plot` : 'clones-plot';
    this._fieldGroups = createFieldGroups({
      dataLayer: this.dataLayer,
      onReady: () => this._refreshOptionsContext(),
      onError: error => this._notifications.error(`Clones: ${sayFailure(error)}`, { ...failureDetails(error), category: 'analysis' }),
    });
    /** The select over the panel's plot: which of the result's numbers it shows. */
    this._picker = null;
  }

  /** @override */
  _onOpenCellsChanged() {
    this._fieldGroups.reset();
  }

  /** A changed option is the next try at groups that could not be read. @override */
  _handleOptionsChanged(key) {
    this._fieldGroups.askAgain();
    super._handleOptionsChanged(key);
  }

  _getTitle() {
    return 'Clones';
  }

  _getClassName() {
    return 'clones';
  }

  _getOptionsSchema() {
    return CLONES_OPTIONS;
  }

  // ---------------------------------------------------------------- Options

  _getOptionsContext() {
    const categoricalFields = this.dataLayer.getAvailableVariables('categorical_obs').map(info => ({
      key: info.key, name: info.name ?? info.key,
      // Null until the field is read: its categories are not known yet.
      categoryCount: Array.isArray(info.categories) ? info.categories.length : (info.categoryCount ?? null),
      obsm: info.obsm ?? null,
    }));
    return {
      categoricalFields,
      colorField: this.dataLayer.getColoringCategoricalField(),
      pages: this.dataLayer.getPages().map(page => ({ id: page.id, name: page.name })),
      groupsFor: (_entry, record) => this._fieldGroups.groups(record.condition, this._cellsToCount(this._optionsTaken(record))),
      labelingChoices: (_entry, record) => ({
        automatic: 'None', reads: null,
        choices: fieldsOffered({
          asked: record.adjustFor ?? [], samples: record.samples, categoricalFields: categoricalFields.filter(({ key }) => key !== record.clones),
          numbers: this.dataLayer.getAvailableVariables('continuous_obs').filter(isColumn), refusal: key => this._covariateRefusal(key, record),
          // A sample in two conditions is two of the test's.
          page: this._pageFields(), apart: record.condition === '' ? [] : [record.condition],
        }),
      }),
      labelingRefusal: (key, record) => this._covariateRefusal(key, record),
      // Receptors come in a file of their own: it is asked for where they are missed.
      besideOption: (entry, record) => (entry.key !== 'clones' || record.clones !== '' ? null : {
        label: 'Add receptors from a file…', title: 'Give each cell its clone from Cell Ranger\'s filtered_contig_annotations.csv or an AIRR table',
        onPress: opener => openFactsDialog({ field: null, opener }),
      }),
    };
  }

  /** Why a field cannot be adjusted for, whatever the samples hold, or null. @private */
  _covariateRefusal(key, record) {
    if (!this._datasetHolds('obs', key)) return this._goneText([key]);
    if (key === record.samples) return `${key} is the samples: Pair samples compares each with itself`;
    if (key === record.condition) return `${key} is what is compared`;
    if (key === record.groups) return `${key} is the groups`;
    if (key === record.clones) return `${key} is the clones`;
    return null;
  }

  validateDataRequirements() {
    const base = super.validateDataRequirements();
    if (!base.valid) return base;
    if (this.dataLayer.getAvailableVariables('categorical_obs').length === 0) return { valid: false, error: 'Requires a categorical field of clones.' };
    return { valid: true };
  }

  _getRunBlocker(options) {
    if (options.clones === '') return 'Choose Clones. Name the field that says which clone each T or B cell is of, or add receptors from a file.';
    if (options.condition !== '' && options.samples === '') return 'Choose Samples. Conditions are compared across samples: name the field that says which sample or donor each cell is of.';
    const refused = this._adjustedFor(options).map(key => this._covariateRefusal(key, options)).find(why => why !== null);
    return refused === undefined ? null : `Change Adjust for. ${refused}.`;
  }

  /** @private */
  _adjustedFor({ condition, adjustFor }) {
    return condition === '' ? [] : adjustFor ?? [];
  }

  // ---------------------------------------------------------------- Run

  async _runAnalysisImpl(options, requestId, job, cells) {
    const { signal } = job;
    job.setPlan('Counts every cell once');
    job.step('Reading the fields');
    const load = key => (key === '' ? null : this.dataLayer.ensureObsFieldLoaded(key, { signal }));
    const asked = this._adjustedFor(options);
    const held = new Set(this.dataLayer.getAvailableVariables('categorical_obs').filter(isColumn).map(({ key }) => key));
    const receptorNames = RECEPTOR_FIELDS.filter(name => held.has(name));
    const [cloneField, groupField, sampleField, conditionField, covariateFields, receptorFields, mayShare] = await Promise.all([
      load(options.clones), load(options.groups), load(options.samples), load(options.condition), Promise.all(asked.map(load)), Promise.all(receptorNames.map(load)),
      options.condition === '' ? [] : this.dataLayer.readFieldsSamplesMayShare(options.samples, { signal }),
    ]);
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    job.step('Counting clones');
    const pointCount = cloneField.codes.length;
    const scope = cellScope(options.cells, cells, pointCount);
    const inScope = cell => scope === null || scope[cell] === 1;
    const cloneOf = codesOf(cloneField);
    /** Of a field, or every cell as one. */
    const whole = { codes: [0], names: [''], of: new Int32Array(pointCount) };
    const codesIn = field => [...field.categories.keys()];
    const samples = sampleField === null ? whole : presentOf(sampleField, codesOf(sampleField), codesIn(sampleField), cell => cloneOf[cell] >= 0);
    const counts = cell => cloneOf[cell] >= 0 && samples.of[cell] >= 0 && inScope(cell);
    const groupCodes = groupField === null ? null : codesOf(groupField);
    const groups = groupField === null ? whole : presentOf(groupField, groupCodes, codesIn(groupField), counts);
    // The reference stands first: the condition the others are over.
    let conditions = null;
    if (conditionField !== null) {
      const order = codesIn(conditionField);
      const at = options.reference === '' ? -1 : order.findIndex(code => categoryOptionId(conditionField.categories[code]) === options.reference);
      if (at > 0) order.unshift(...order.splice(at, 1));
      conditions = presentOf(conditionField, codesOf(conditionField), order, cell => counts(cell) && groups.of[cell] >= 0);
      if (options.reference !== '' && (at < 0 || conditions.codes[0] !== order[0])) throw runRefusal('analysis-reference-no-cells', { field: options.condition, reference: options.reference });
    }
    if (groups.names.length === 0 || samples.names.length === 0 || conditions?.names.length === 0) {
      throw runRefusal('clones-no-cells', { clones: options.clones, fields: [options.groups, options.samples, options.condition].filter(field => field !== '') });
    }
    const compares = conditions !== null && conditions.names.length > 1;
    const covariates = covariateFields.map((field, at) => ('values' in field ? { name: asked[at], values: field.values }
      : { name: asked[at], codes: field.codes, missingCode: missingCategoryCode(field.codes), categories: field.categories.map(categoryDisplayName) }));
    const counted = { cloneOf, cloneCount: cloneField.categories.length, sampleOf: samples.of, sampleCount: samples.names.length, groupOf: groups.of, groupCount: groups.names.length, scope, expandedFrom: options.expandedFrom };
    const { ran, largest } = await getComputeManager().execute(OperationType.COUNT_CLONES, {
      cells: counted,
      compared: {
        conditionOf: compares ? conditions.of : null, conditionCount: compares ? conditions.names.length : 0, covariates,
        paired: compares && options.paired, reference: compares && options.reference !== '', minCells: options.minCells, correction: options.correction,
      },
      // The codes may be the fields' own arrays: copied, never moved.
    }, { transfer: false, signal });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const { designs, differs, ...run } = ran;
    if (differs !== null) {
      const { code, facts } = differsRefusal({ name: differs.name, use: 'adjusted for' }, samples.names[differs.sample]);
      throw runRefusal(code, facts);
    }
    if (run.units.cells.length === 0) {
      const most = run.few.reduce((largest, one) => (largest === null || one.cells > largest.cells ? one : largest), null);
      if (most === null) throw runRefusal('clones-no-cells', { clones: options.clones, fields: [options.groups, options.samples, options.condition].filter(field => field !== '') });
      throw runRefusal('clones-few-cells', { least: options.minCells, most: most.cells, group: groupField === null ? null : groups.names[most.group], sample: sampleField === null ? null : samples.names[most.sample] });
    }
    const names = { replicates: options.samples, minCells: options.minCells, groups: conditions?.names ?? [], compared: options.condition, asked, label: CLONES_OPTIONS.entry('samples').label };
    const refusals = groups.names.map((_, group) => (designs[group]?.refusal ? designRefusal(designs[group].refusal, names) : null));
    // A field that goes with the conditions is to be changed; too few samples leave the numbers to be looked at.
    const wrong = !compares || designs.some(({ design }) => design !== null) ? undefined : refusals.find(why => why !== null && ['samples-confounded', 'samples-saturated'].includes(why.code));
    if (wrong !== undefined) throw runRefusal(wrong.code, wrong.facts);

    const theme = getPlotTheme();
    const inGroup = cell => (groupCodes === null || groupCodes[cell] >= 0) && inScope(cell);
    let [cellsCounted, cellsOfClone] = [0, 0];
    for (let cell = 0; cell < pointCount; cell++) {
      if (!inGroup(cell)) continue;
      cellsCounted += 1;
      if (counts(cell)) cellsOfClone += 1;
    }
    const cellsOfConditions = () => conditions.names.map((_, at) => Uint32Array.from(Array.from(cloneOf.keys()).filter(cell => counts(cell) && groups.of[cell] >= 0 && conditions.of[cell] === at)));
    const full = {
      fields: { clones: options.clones, groups: options.groups, samples: options.samples, condition: compares ? options.condition : '' }, asked: compares ? asked : [], cells: options.cells,
      expandedFrom: options.expandedFrom, minCells: options.minCells, correction: options.correction,
      groups: groups.names, samples: sampleField === null ? null : samples.names, conditions: compares ? conditions.names : [], reference: compares && options.reference !== '' ? conditions.names[0] : null,
      colors: compares ? conditions.codes.map(code => fieldCategoryCss(this.dataLayer.obsFieldOf(options.condition), code)) : [theme.text],
      cellsCounted, cellsOfClone, note: this.dataLayer.obsFieldOf(options.clones)?._operation?.note ?? null, clones: new Set(cloneOf.filter((_, cell) => counts(cell) && groups.of[cell] >= 0)).size,
      numberedPerRun: isNumberedPerRun(Array.from(largest.clone.subarray(0, TOLD_CLONES), clone => categoryDisplayName(cloneField.categories[clone]))) && samples.names.length > 1,
      run,
      designs: groups.names.map((_, group) => (designs[group]?.design == null ? null : (({ samples: of, pairs, kept, adjusted, saysNothing, withoutValue, unpaired }) => ({ samples: of, pairs, kept, adjusted, saysNothing, withoutValue, unpaired }))(designs[group].design))),
      refusals,
      largest: { ...largest, names: Array.from(largest.clone, clone => categoryDisplayName(cloneField.categories[clone])) },
      receptors: receptorsOfClones(receptorFields.map((field, at) => ({ name: receptorNames[at], field })), cloneOf, largest.clone),
      sharedDonors: !compares ? null : donorsOfSamples({
        question: conditions.names.length === 2 ? 'groups' : 'any', cellsOfGroups: cellsOfConditions,
        replicates: { codes: samples.of, categories: samples.names, mayShare, minCellsPerSample: options.minCells },
        units: this._samplesInConditions(run.units), number: null, covariates, pointCount,
      }),
    };
    for (const limit of this._limitsOf(full)) if (limit.tone === 'warning') this._notifications.info(limit.value, { category: 'analysis' });
    return this._buildResult(full, { view: 'same' });
  }

  /** What a run found as the plot draws it. @private */
  _buildResult(full, options) {
    return { type: 'clones', plotType: 'clones-plot', title: 'Clones', options, ...this._drawnAs({ full }), full };
  }

  /** Each sample in each condition once, over the groups. @private */
  _samplesInConditions({ sample, condition }) {
    const seen = new Map();
    sample.forEach((of, at) => seen.set(`${condition[at]} ${of}`, [of, condition[at]]));
    const units = [...seen.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    return { unitSample: Int32Array.from(units, ([of]) => of), unitGroup: Int32Array.from(units, ([, of]) => of), unitCount: units.length };
  }

  // ---------------------------------------------------------------- What is shown of a result

  /** The groups that have numbers, and the conditions, as their legends list them now. @private */
  _listed({ fields, groups, conditions, run }) {
    const counted = new Set(groupsCounted({ run }));
    return {
      groups: this.dataLayer.placesOf(fields.groups, groups).filter(group => counted.has(group)),
      conditions: conditions.length === 0 ? [0] : this.dataLayer.placesOf(fields.condition, conditions),
    };
  }

  /** @override */
  _drawnAs({ full }) {
    const { fields } = full;
    const of = fields.groups === '' ? fields.clones : fields.groups;
    return { subtitle: fields.condition === '' ? of : `${of} by ${fields.condition}`, data: this._plotData(full) };
  }

  /** @override */
  _rebuildForDisplay() {
    const result = this._lastResult;
    return result ? { ...result, ...this._drawnAs(result) } : null;
  }

  /** @private */
  _plotData(full) {
    const { run, groups, conditions, colors, reference } = full;
    const { units } = run;
    const listed = this._listed(full);
    const [groupAt, conditionAt] = [listed.groups, listed.conditions].map(places => new Map(places.map((of, place) => [of, place])));
    const order = Array.from(units.group.keys()).sort((a, b) => groupAt.get(units.group[a]) - groupAt.get(units.group[b]));
    const marksOf = test => {
      const over = test === null || conditions.length === 2 ? [] : comparisonsIn(full, test);
      return {
        significance: listed.groups.map(group => (test === null || over.length > 0 ? '' : starsOf(test.adjustedP[group]))),
        against: over.length === 0 ? null : {
          reference: listed.conditions.indexOf(0),
          marks: listed.conditions.map(condition => listed.groups.map(group => { const one = over.find(each => each.condition === condition); return one === undefined ? '' : starsOf(one.adjustedP[group]); })),
        },
      };
    };
    const name = group => (groups[group] === '' ? 'All cells' : groups[group]);
    return {
      groups: listed.groups.map(name),
      conditions: conditions.length === 0 ? ['Samples'] : listed.conditions.map(condition => (conditions[condition])),
      conditionColors: listed.conditions.map(condition => colors[condition]),
      points: {
        group: Int32Array.from(order, at => groupAt.get(units.group[at])), condition: Int32Array.from(order, at => conditionAt.get(units.condition[at])),
        cells: Uint32Array.from(order, at => units.cells[at]), label: order.map(at => full.samples?.[units.sample[at]] ?? 'Every cell'),
        // An axis of ratios has no 0: such a sample stands where its test takes it.
        same: Float64Array.from(order, at => (units.same[at] === 0 ? PRIOR / pairsIn(units.cells[at]) : units.same[at])), none: order.map(at => units.same[at] === 0),
        expanded: Float64Array.from(order, at => units.expanded[at]),
      },
      marks: { same: marksOf(run.test?.same ?? null), expanded: marksOf(run.test?.expanded ?? null) },
      expandedFrom: full.expandedFrom, readAt: run.readAt, reference,
      shared: this._sharedData(full, listed.groups, name),
    };
  }

  /** The groups that share with another in some sample, as rows and columns; null of none. @private */
  _sharedData({ run, groups }, listed, name) {
    if (run.sharing === null) return null;
    const { shared, samples } = run.sharing;
    const at = (one, other) => one * groups.length + other;
    const shown = listed.filter(one => listed.some(other => other !== one && samples[at(one, other)] > 0));
    if (shown.length < 2) return null;
    return {
      names: shown.map(name),
      values: shown.map(one => shown.map(other => (one === other || samples[at(one, other)] === 0 ? null : shared[at(one, other)]))),
      samples: shown.map(one => shown.map(other => samples[at(one, other)])),
    };
  }

  /** What limits the result, each in a few words, its tone and why. @private */
  _limitsOf(full) {
    const { fields, run, refusals, designs } = full;
    const limits = [];
    if (run.test !== null) {
      const untested = refusals.filter(why => why !== null);
      if (untested.length > 0 && untested.length === designs.length) limits.push({ label: 'Not tested', tone: 'warning', use: null, value: notTestedWords(full, refusals.findIndex(why => why !== null)) });
      const least = Math.min(...designs.flatMap(design => (design === null ? [] : design.samples.filter(count => count > 0))));
      if (least <= LEAST_SAMPLES) limits.push({ label: 'Few samples', tone: 'warning', use: null, value: `A group compared over ${formatCountOf(LEAST_SAMPLES, 'sample')} of a condition says little of what others would show: only a very large difference is found.` });
      const schema = this._getOptionsSchema();
      const shared = sharedDonorCaution(full.sharedDonors, {
        samples: fields.samples, label: schema.entry('samples').label, leastPairs: LEAST_PAIRS, mostGroups: Infinity, paired: designs.some(design => (design?.pairs ?? 0) > 0),
        options: (field, paired, without = []) => ({ samples: field, ...(paired ? { paired: true } : {}), ...(without.length === 0 ? {} : { adjustFor: full.asked.filter(name => !without.includes(name)) }) }),
      });
      if (shared !== null) limits.push(shared);
      const { unitSample, unitGroup } = this._samplesInConditions(run.units);
      const inOne = new Map();
      unitSample.forEach(sample => inOne.set(sample, (inOne.get(sample) ?? 0) + 1));
      const unused = unusedPairsCaution([{
        paired: designs.some(design => (design?.pairs ?? 0) > 0), inBoth: [...inOne.values()].filter(count => count > 1).length,
        samples: full.conditions.map((_, condition) => unitGroup.filter(of => of === condition).length),
      }], { field: fields.samples, label: schema.entry('paired').label, leastPairs: LEAST_PAIRS, options: { paired: true } });
      if (unused !== null) limits.push(unused);
    }
    if (full.numberedPerRun) limits.push({ label: 'Clone names', tone: 'info', use: null, value: `Cell Ranger numbers clonotypes anew in every run, so one name is another clone in each. ${fields.samples} must be the field of the runs; no clone is followed from one to the next.` });
    return limits;
  }

  /** @returns {import('../components/result-line.js').ResultSay} */
  _resultSay({ full, data, options }) {
    const { run } = full;
    const view = clonesView(data, options);
    const limits = this._limitsOf(full);
    const { facts, actions } = this._cautionsSay(limits);
    const samples = full.samples === null ? '' : ` · ${formatCountOf(new Set(run.units.sample).size, 'sample')}`;
    const text = run.test === null ? `${formatCountOf(full.largest.names.length, 'expanded clone')}${samples}` : `${differWords(run.test[view === 'expanded' ? 'expanded' : 'same'])}${samples}`;
    const choice = describeOpenCellChoice(this._openCells());
    const few = fewCellsWords(full);
    const without = run.test === null ? [] : [...new Set(full.designs.flatMap(design => (design === null ? [] : designLeftOutWords(design, full.asked))))];
    return {
      text,
      facts: [
        { label: 'Cells', value: `${cellsWords(full)}${choice === null ? '' : ` Of ${formatCount(choice.open)} open cells of ${formatCount(choice.of)}: a clone has more in the whole file.`}` },
        ...(full.note === null ? [] : [{ label: 'Clones', value: noteWords(full.note) }]),
        ...(run.test === null ? [] : [
          { label: 'Compared', value: comparedWords(full) },
          ...Object.entries(CLONE_NUMBERS).map(([key, { title }]) => ({ label: title, value: `${differWords(run.test[key])}.` })),
          ...(testWords(full) === null ? [] : [{ label: 'Test', value: `${upperFirst(testWords(full))}; ${CORRECTION_LABELS[full.correction]} over the groups, for each by itself.` }]),
        ]),
        { label: view === 'shared' ? 'Shared, how' : `${CLONE_NUMBERS[view].title}, how`, value: numberWords[view](full) },
        ...(few === null ? [] : [{ label: 'Left out', value: `${few}.` }]),
        ...without.map(value => ({ label: 'Left out', value: `${value}.` })),
        ...facts,
      ],
      actions,
    };
  }

  _getOutcome(result = this._lastResult) {
    const full = result?.full;
    if (!full) return null;
    if (full.run.test === null) return { line: `${formatCountOf(full.largest.names.length, 'expanded clone')} of ${formatCountOf(full.clones, 'clone')}` };
    const line = `Same clone: ${differWords(full.run.test.same).toLowerCase()}; expanded: ${differWords(full.run.test.expanded).toLowerCase()}`;
    return { line, message: `${line} (adj. p ≤ ${DIFFERS_AT})` };
  }

  /** The preview leaves the legend out (the pointer names each condition); the expanded view shows it. @override */
  _previewOptions(_result, options) {
    return { ...options, legendPosition: 'none' };
  }

  /** What a person wrote of one number (its name, its ends) says nothing of another. @override */
  _preparePlotOptionChange(key, value) {
    if (key === 'view' && this._lastResult) this._requestedPlotOptions = withoutPlotNames(this._requestedPlotOptions ?? this._lastResult.options);
    return super._preparePlotOptionChange(key, value);
  }

  async _showResult(result, requestId) {
    // The plot's place first: made anew, it empties what the result stands in.
    this._previewHostFor(this._plotContainerIdBase);
    this._offerViews(result);
    const rendered = await this._renderPreviewPlot({ result, requestId, containerId: this._plotContainerIdBase, expandable: true });
    if (rendered === null || !this._isCurrentAnalysisRequest(requestId)) return rendered;
    this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /** The select over the panel's plot: which of the result's numbers it shows, the plot's own option. @private */
  _offerViews({ data, options }) {
    if (this._picker === null || !this._picker.row.isConnected) {
      const select = createSelect({ name: 'clones-view', options: [], onChange: value => this._handlePlotOptionChange('view', value) });
      select.setAttribute('aria-label', 'What is shown');
      this._picker = { select, row: createField({ label: 'Show', control: select }) };
      this._resultContainer.prepend(this._picker.row);
    }
    const { select } = this._picker;
    select.replaceChildren(...clonesViews(data).map(({ value, label }) => new Option(label, value)));
    select.value = clonesView(data, options);
  }

  /** What is shown in one view is shown in the other, with its select and its line. @override */
  async _rerenderAfterOptionChange(revision, requestedOptions) {
    await super._rerenderAfterOptionChange(revision, requestedOptions);
    const result = this._lastResult;
    if (this._isDestroyed || revision !== this._optionRenderRevision || !result?.full || !this._plotPanel.hasPreview) return;
    this._offerViews(result);
    this._showResultSummary(this._resultSay(result));
  }

  // ---------------------------------------------------------------- Expanded view

  _renderModalStats(container) {
    const full = this._lastResult?.full;
    if (!full) return container.replaceChildren();
    const { run } = full;
    const few = fewCellsWords(full);
    /** A file beside the groups' own (`tableFile`), written now. */
    const save = (label, title, part, table) => ({
      label, title, format: 'CSV', write: () => {
        downloadCSV(csvOf(table()), this._fileNameOf(this._lastResult, part));
        return [];
      },
    });
    container.replaceChildren(
      createFactList([
        { label: 'Cells', value: cellsWords(full) },
        ...(full.note === null ? [] : [{ label: 'Clones', value: noteWords(full.note) }]),
        ...(run.test === null ? [] : [{ label: 'Compared', value: comparedWords(full) }, ...(testWords(full) === null ? [] : [{ label: 'Test', value: `${upperFirst(testWords(full))}; ${CORRECTION_LABELS[full.correction]}` }])]),
        { label: 'Same clone', value: numberWords.same(full) },
        { label: 'Expanded', value: numberWords.expanded(full) },
        ...(run.sharing === null ? [] : [{ label: 'Shared', value: numberWords.shared(full) }]),
        ...(few === null ? [] : [{ label: 'Left out', value: `${few}.` }]),
      ]),
      this._fileRow([
        save('Samples CSV', 'Both numbers of every group in every sample', 'samples', () => samplesTable(full)),
        save('Clones CSV', 'Every expanded clone: its cells, samples, group and receptors', 'clones', () => clonesTable(full)),
        ...(run.sharing === null ? [] : [save('Shared CSV', 'How alike the clones of every two groups are', 'shared', () => sharingTable(full))]),
      ]).root,
    );
    return undefined;
  }

  _renderModalAnnotations(container) {
    const full = this._lastResult?.full;
    if (!full) return container.replaceChildren();
    const { run, conditions, groups, largest, receptors } = full;
    const listed = this._listed(full);
    const sides = conditions.length === 0 ? [['', 0]] : listed.conditions.map(condition => [conditions[condition], condition]);
    const [holds, stands] = [new Map(listed.groups.map(group => [group, groupHolds(full, group)])), new Map(listed.groups.map(group => [group, sides.map(([, condition]) => groupIn(full, group, condition))]))];
    const why = group => notTestedWords(full, group) ?? '';
    /** What a test says of one number: how much it changes, how surely. */
    const comparedBy = key => {
      const { title, change } = CLONE_NUMBERS[key];
      const compared = comparisonsIn(full, run.test?.[key] ?? null);
      const several = conditions.length > 2;
      const pOf = (id, heading, hint, of) => ({ key: `${key}-${id}`, title: heading, hint, number: group => of[group], text: p => `${formatPValue(p)} ${starsOf(p)}`.trimEnd(), ascending: true });
      return [
        ...compared.flatMap(one => {
          const over = `${title}, ${conditions[one.condition]} / ${conditions[0]}`;
          return [
            { key: `${key}-change-${one.condition}`, title: over, hint: `${title}: ${change}, over 1 more in ${conditions[one.condition]}`, number: group => one.change[group], text: value => `${formatSignificant(value, 2)}×` },
            ...(several ? [pOf(`p-${one.condition}`, `${over}, adj. p`, `${title}: corrected within the comparison`, one.adjustedP)] : []),
          ];
        }),
        ...(run.test === null ? [] : [pOf('p', several && compared.length > 0 ? `${title}, adj. p, any` : `${title}, adj. p`, `${title}: ${several ? 'whether any condition differs' : 'whether the two differ'}`, run.test[key].adjustedP)]),
      ];
    };
    const sizeOf = key => sides.map(([name], at) => ({
      key: `${key}-${at}`, title: name === '' ? CLONE_NUMBERS[key].title : `${CLONE_NUMBERS[key].title}, ${name}`,
      hint: `${numberWords[key](full)} ${key === 'same' ? 'The geometric mean' : 'The mean'} over the samples`, number: group => stands.get(group)[at][key], text: shareText,
    }));
    const table = createResultTable({
      label: 'Groups',
      columns: [
        { key: 'group', title: 'Group', words: group => groups[group] || 'All cells', cell: group => this._groupCell(groups[group] || 'All cells', why(group)) },
        // What was asked first: seen before the table is scrolled.
        ...comparedBy('same'), ...comparedBy('expanded'), ...sizeOf('same'), ...sizeOf('expanded'),
        { key: 'cells', title: 'Cells', hint: 'With a clone, in the samples counted', number: group => holds.get(group).cells, text: formatCount },
        { key: 'samples', title: 'Samples', number: group => holds.get(group).units, text: formatCount },
      ],
      rows: listed.groups,
    });
    const clones = createResultTable({
      label: 'Largest clones',
      columns: [
        { key: 'clone', title: 'Clone', words: at => largest.names[at], cell: at => cloneCell(largest.names[at]) },
        { key: 'cells', title: 'Cells', number: at => largest.cells[at], text: formatCount },
        ...(full.samples === null ? [] : [
          { key: 'samples', title: 'Samples', hint: 'In how many samples it has a cell', number: at => largest.samples[at], text: formatCount },
          { key: 'most', title: 'Most in one', hint: 'Its cells in the sample that has most of it', number: at => largest.largest[at], text: formatCount },
        ]),
        ...(full.fields.groups === '' ? [] : [{ key: 'mostly', title: 'Mostly', hint: 'The group most of its cells are of, and how many', words: at => (largest.group[at] < 0 ? NO_VALUE : `${groups[largest.group[at]]} (${formatCount(largest.groupCells[at])})`) }]),
        ...receptors.map(({ name, of }) => ({ key: name, title: name.replace('_cdr3', ' CDR3').replace('IG_light', 'Light'), hint: 'As most of its cells have it', words: at => of[at] || NO_VALUE })),
      ],
      rows: Array.from(largest.names.keys()),
    });
    const heading = Object.assign(document.createElement('p'), { className: 'analysis-modal-said', textContent: `The largest clones, of ${formatCountOf(largest.names.length, 'expanded one')}` });
    container.replaceChildren(table.element, ...(largest.names.length === 0 ? [] : [heading, clones.element]));
    return undefined;
  }

  /** A group by its name, with why it has no test. @private */
  _groupCell(name, why) {
    const said = document.createElement('span');
    said.textContent = name;
    if (why === '') return said;
    const none = document.createElement('span');
    none.className = 'data-table-why';
    none.textContent = 'Not tested';
    none.title = why;
    said.append(none);
    return said;
  }

  /** The table of the groups: with a test its p-values, a row a group. */
  tableFile() {
    const full = this._lastResult?.full;
    return full ? { name: this._fileNameOf(this._lastResult), csv: csvOf(groupTable(full, this._listed(full).groups)) } : null;
  }

  // ---------------------------------------------------------------- Sessions and what an agent reads

  /** @override */
  _resultTable(result, top) {
    const full = result?.full;
    if (!full) return { columns: [], rows: [], total: 0, about: null };
    const { columns, rows } = groupTable(full, this._listed(full).groups);
    const told = row => row.map(value => (typeof value === 'number' ? jsonNumber(value) : value));
    const { run, fields, conditions } = full;
    const sharing = sharingTable(full).rows;
    const clones = clonesTable(full, TOLD_CLONES);
    const notes = [cellsWords(full), ...(full.note === null ? [] : [noteWords(full.note)]), `same_clone: ${numberWords.same(full)}`, `expanded: ${numberWords.expanded(full)}`, ...(run.sharing === null ? [] : [`shared: ${numberWords.shared(full)}`])];
    const few = fewCellsWords(full);
    const notTested = full.refusals.flatMap((why, group) => (why === null ? [] : [`${full.groups[group] || 'All cells'}: ${notTestedWords(full, group)}`]));
    const { line, message = line } = this._getOutcome(result);
    return {
      columns, rows: rows.slice(0, top).map(told), total: rows.length,
      about: {
        clones: fields.clones, ...(fields.groups === '' ? {} : { group_by: fields.groups }), samples: fields.samples === '' ? null : fields.samples, condition: fields.condition === '' ? null : fields.condition,
        cells: full.cellsOfClone, samples_tested: new Set(run.units.sample).size,
        ...(run.test === null ? { test: null } : {
          compared: comparedWords(full), test: testWords(full), multiple_testing: `${CORRECTION_LABELS[full.correction]}, over the groups, for each number by itself`, significance: message,
          ...(full.asked.length === 0 ? {} : { adjusted_for: [...new Set(full.designs.flatMap(design => design?.adjusted ?? []))] }),
          ...(full.reference === null ? {} : { compared_with: full.reference }),
          ...(notTested.length === 0 ? {} : { not_tested: notTested }),
          ...(conditions.length === 2 ? { direction: `over 1: more in ${conditions[1]} than in ${conditions[0]}` } : {}),
        }),
        ...(few === null ? {} : { left_out: [few] }),
        largest_clones: clones.rows.map(row => ({ name: row[0], cells: row[1], samples: row[2], most_in_a_sample: row[3], mostly_in: row[4], cells_there: row[5], receptor: formatNamesTogether(row.slice(6).filter(text => text !== '')) })),
        ...(sharing.length === 0 ? {} : { shared_clones: sharing.slice(0, top).map(([one, other, shared, samples]) => ({ groups: [one, other], shared: jsonNumber(shared), samples })) }),
        notes,
        rows: 'a group a row, as the legend lists them; with conditions each number per condition, then how many times larger it is (of the share: the odds) and its p-values; each sample\'s own numbers, every clone and all of the sharing: the CSVs',
      },
    };
  }

  /** @override */
  _runWords({ full }) {
    return clonesRunWords(full);
  }

  /** @override */
  _keptParts() {
    return ['full'];
  }

  _exportResult() {
    const { full, options } = this._lastResult;
    return createResultEnvelope('clones', { full, options });
  }

  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    const { full, options } = restoredResultPayload(envelope, 'clones');
    await this._restoreAnalysisResult(this._buildResult(full, options), envelope.provenance);
  }
}

/** How long a clone's name is that keeps to one line in the table; a program's own, a whole receptor, takes several. */
const ONE_LINE = 28;

/** A clone by its name. */
function cloneCell(name) {
  const said = document.createElement('span');
  said.textContent = name;
  if (name.length <= ONE_LINE) said.className = 'data-table-name';
  return said;
}

const csvOf = ({ columns, rows }) => [columns, ...rows].map(cells => cells.map(toCSVCell).join(',')).join('\n');

/** @param {Object} options */
export function createClonesUI(options) {
  const ui = new ClonesUI(options);
  ui.init(options.container);
  return ui;
}
