/**
 * Differential expression: every gene compared between two groups of cells,
 * among several groups, or along a number of the samples.
 *
 * The form is the DE options schema's (`options/de-options.js`): Compare,
 * what is compared (Group A and Group B with a swap; Groups; Number),
 * Replicates and the fields adjusted for, Run; cells, test, filters and
 * labels under More options. Groups are resolved to cells here (a "rest of"
 * page, categories, within a scope), then tested, each cell an observation
 * (`MultiVariableAnalysis.differentialExpression`) or each sample
 * (`differentialAcrossSamples`). A group smaller than the minimum runs and is
 * flagged low n; what cannot be tested disables Run with the reason. Filters
 * and labels re-draw the result without testing again.
 *
 * A run of several comparisons (within each category of a field, each group
 * over the reference: `stats/differential-parts.js`) shows how many genes
 * each has; one opened is shown as a run of it alone is. Which is open is the
 * view's `group`, a category, and `comparison`, a group or the one test of
 * them all (`options/analysis-views.js`).
 *
 * @module analysis-types/de-analysis-ui
 */

import { NO_VALUE, countNoun, formatCount, formatCountOf, formatNames, formatPValue, jsonNumber } from '../../../../utils/format-units.js';
import { FormBasedAnalysisUI } from './base/form-based-analysis.js';
import { fieldsOffered, isColumn, numberOffer, numbersMadeOf } from './fields-offered.js';
import { valuesOfSamples } from './sample-values.js';
import { foldOfLog2, numbersOfField, writeNumbers } from '../../shared/number-utils.js';
import { namesAmount } from '../../../utils/field-roles.js';
import { finishStepsInSlices } from '../../shared/concurrency-utils.js';
import { expandPagesWithDerived } from '../../shared/page-derivation-utils.js';
import { DE_DISPLAY_KEYS, DE_OPTIONS, twoResponses, withinCategories, withinEach } from '../../options/de-options.js';
import { GROUPS_LISTED_BY } from '../../options/analysis-views.js';
import { cellScopeParts, pageNamedBy } from '../../shared/cell-scope.js';
import { CORRECTION_LABELS } from '../../options/marker-options.js';
import { referenceOfTwo, referenceTaken, takesItAgain } from '../../options/reference-option.js';
import { DEFAULT_P_CONVENTION } from '../../shared/scanpy-names.js';
import { GenesPanelController } from '../../genes-panel/genes-panel-controller.js';
import { categoryOptionId, cellsByCategory, cellsOfCategories, cellsReadFor, cellsWithin, codesChosen, countCategories, groupOfEachCell, groupsChosen, markedAmong, restOfCells } from '../../shared/run-cells.js';
import { refusalSentence, refusedAsSet, runRefusal } from '../../shared/run-refusals.js';
import { parseGeneText } from '../../../../data/gene-sets/gene-set-files.js';
import { countGeneFamilies, createGeneIndex, geneIdentities, resolveGenes } from '../../shared/gene-sets.js';
import { PLAIN_QUOTE, categoryDisplayName, listNames, namedError, quoteName } from '../../../actions/targets/names.js';
import { ANY_DIFFERENCE, commonOfParts, comparisonOf, isDirected, partOf, partsListed, partsOf, testsOfAny } from '../../stats/differential-parts.js';
import { countOfTable, countShown, percentExpressing, sideShown } from '../../stats/differential-rows.js';
import { changesIn, differentialCSVSteps, namedGenesTable } from '../../stats/differential-table.js';
import {
  aboutComparison, changeCaution, changeNamesOf, changeTaken, changeWords, comparedWords, comparisonTitle, groupNames, leftOutWords, responseGroup, runTitle, runUnreadWords, samplesCompared,
  samplesComparedLines, samplesReadOf, samplesUnreadWords, significanceWords, statisticsOf, statisticsOfRun, testWords, valuesWords
} from '../../stats/differential-words.js';
import { forecastDonors, forecastWords, forecastsDonors } from '../../stats/donor-forecast.js';
import { quasiLikelihoodMs } from '../../stats/quasi-likelihood.js';
import { LEAST_SAMPLES, layOutSamples } from '../../stats/sample-design.js';
import { differsRefusal, donorsSaid, refusalOfRead, responsesNotice, takenAlikeWords } from '../../stats/sample-design-words.js';
import { READ_MORE, lacksSamples, samplesCounted, samplesRead } from '../../shared/gene-sample-cells.js';
import { LEFT_UNPAIRED, cellsOfDonorsCaution, fewDonorsCaution, leftUnpairedCaution, sharedDonorCaution, unequalDepthCaution, unusedPairsCaution } from '../../stats/replicate-words.js';
import { papersOfComparison } from '../../stats/test-papers.js';
import { RAW_VALUES } from '../../../../data/expression-transform.js';
import { missingCategoryCode } from '../../../../data/categorical-storage-contract.js';
import { createResultEnvelope, requireDatasetGenes } from '../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { saidOfCategories } from '../../shared/cells-taken.js';
import { chanceOfMany } from '../../shared/many-comparisons.js';
import { sharedCellCount } from '../../shared/page-overlap.js';
import { nameInResult } from '../../shared/result-names.js';
import { partName } from '../../enrichment/source-words.js';
import { failureDetails, joinFailure, sayFailure } from '../../../../utils/errors.js';
import { buttonClassName, createFactList, createField, createSelect } from '../../../ui/components/controls.js';
import { formatDecimal } from '../../../ui/components/display-format.js';
import { createResultTable } from '../../../ui/components/result-table.js';
import '../../plots/types/differential-counts.js';
import { firstSentence } from '../../../../utils/sentences.js';
import { upperFirst } from '../../../../utils/text-case.js';
import { overReference } from '../../../../words/over-reference.js';
import { timeSaid } from '../../../compute/price-said.js';
import { poolWorkerCount } from '../../../worker-pool/worker-pool.js';
import { setControlAvailability } from '../../../utils/control-availability.js';

/** A number of `digits` decimals. */
const decimals = digits => value => formatDecimal(value, digits);

/**
 * The columns of a gene as the expanded view lists them, after its name, by
 * the question: two groups have each side's share of cells, any difference
 * the groups highest and lowest, two responses the change in each (the
 * file's: `stats/differential-table.js`).
 * A group over the reference has beside its own p-value that of any
 * difference among all of them.
 *
 * @param {Object} summary - A comparison's (`differential-words.js`)
 * @returns {Array<import('../../../ui/components/result-table.js').ResultColumn<any>>}
 */
function geneColumns({ question, number, groups, responses, foldChange, replicates }) {
  const change = changeNamesOf({ question, foldChange }).short;
  const isOverReference = replicates?.beside !== undefined;
  // For one more of a number a change is as small as its unit: said to its own digits.
  const digits = number === null ? { text: decimals(2) } : {};
  const group = (key, title) => ({ key, title, words: row => groups[row[key]]?.name ?? NO_VALUE });
  const share = (key, title, of) => ({ key, title, hint: `Percent of ${of}${replicates === null ? '' : ' in the samples tested'} expressing the gene`, number: row => row[key] ?? NaN, text: decimals(0) });
  return [
    { key: 'score', title: question === 'any' ? 'F' : 'Score', number: row => row.score ?? NaN, text: decimals(2) },
    { key: 'change', title: number === null ? change : `${change} per 1`, number: row => row.log2FoldChange ?? NaN, ...digits },
    ...(question === 'responses' ? changesIn(responses).map(([, key], at) => ({ key, title: `In ${responses.categories[at]}`, hint: `The change in ${responses.categories[at]}`, number: row => row[key] ?? NaN, ...digits })) : []),
    { key: 'adjusted', title: 'Adj. p', ...(isOverReference ? { hint: 'Corrected within each comparison' } : {}), number: row => row.adjustedPValue, text: formatPValue, ascending: true },
    ...(isOverReference ? [{ key: 'any', title: 'p, any', hint: 'The adjusted p-value of any difference among all the groups', number: row => row.adjustedPValueOfAny ?? NaN, text: formatPValue, ascending: true }] : []),
    ...(question === 'any' ? [group('highest', 'Highest'), group('lowest', 'Lowest')] : []),
    ...(question === 'groups' ? [share('pctA', '% A', 'group A\'s cells'), share('pctB', '% B', 'group B\'s cells')] : [share('pct', '% cells', 'the cells')]),
  ];
}

/** What a forecast of more samples is called, as its options are. */
const ENOUGH_DONORS = DE_OPTIONS.groups.find(({ id }) => id === 'donors').title;

/** What each question needs Replicates for, where it is not chosen. */
const NEEDS_SAMPLES = Object.freeze({ any: 'A comparison of several groups', number: 'A number', each: 'Each category', against: 'One category against another' });

/** The groups a run compares with its reference, by name; none where it has no reference. */
const comparedWith = ({ reference, against, categories }) => (reference === undefined ? [] : (against ?? categories[0].against).map(({ name }) => name));

/** So many of a run's parts, by what they are: categories, or comparisons where several groups are each compared with a reference. */
const countedParts = (full, count) => (comparedWith(full).length < 2 ? formatCountOf(count, 'category', 'categories') : formatCountOf(count, 'comparison'));

/** A part of a run by the keys of the view that open it. @param {import('../../stats/differential-parts.js').PartKey} key */
const viewOf = ({ category, group }) => ({ group: category, comparison: group });

/** Every part of a run, whichever is opened. */
const EVERY_PART = Object.freeze({ category: null, group: null });

/** What is compared in what is shown of a run: one comparison, the same one in every category, or each group over the reference. */
function comparisonTitleOf(full, shown, group) {
  if (shown !== null) return comparisonTitle(shown.summary);
  if (group === ANY_DIFFERENCE) return comparisonTitle(full.summary);
  return group === null || comparedWith(full).length === 1 ? runTitle(full) : overReference(group, full.reference);
}

/** The options that name the pages compared. */
const GROUP_PAGES = Object.freeze(DE_OPTIONS.entries.filter(entry => entry.pages === true).map(entry => entry.key));

/** Those of them that settings hold as chosen by nobody (`_heldSettings`). */
const groupsUnchosen = settings => GROUP_PAGES.filter(key => settings?.options?.[key] === null);

/** Why a run cannot start, as the line at Run takes it (`_getRunBlocker`); null where it can. */
const sayBlocked = ({ reason = null, asSet = false }) => (asSet ? refusedAsSet(reason) : reason);

/** The options that choose categories of Within field, not of Field. */
const OF_WITHIN_FIELD = new Set(['withinCategories', 'responseIn', 'lessThatIn']);

/** Whether what is compared is kept to categories of Within field. */
const readsWithinField = options => withinCategories(options) || twoResponses(options);

/** The categories of Within field a run takes, as a choice of them; null while one of two responses is not chosen. */
function withinChosen(options) {
  if (!twoResponses(options)) return options.withinCategories;
  const { responseIn, lessThatIn } = options;
  return responseIn === '' || lessThatIn === '' ? null : { mode: 'subset', ids: [responseIn, lessThatIn] };
}

export class DEAnalysisUI extends FormBasedAnalysisUI {
  static getRequirements() {
    return {
      // DE chooses its own two groups.
      minPages: 0,
      maxPages: null,
      description: 'Select pages to compare',
      geneExpression: true
    };
  }

  constructor(options) {
    super(options);
    this._plotContainerIdBase = this._instanceId ? `${this._instanceId}-de-analysis-plot` : 'de-analysis-plot';
    /** Group A and Group B while nobody chose them: they follow the highlight pages (`_followPages`). */
    this._unchosen = new Set(GROUP_PAGES);
    /** The fields the form reads, by name: a categorical one's codes, categories and groups, a numeric one's values. */
    this._fields = new Map();
    /** The reads of a field under way. */
    this._fieldReads = new Set();
    /** Fields that could not be read, with the error. */
    this._fieldFailures = new Map();
    /** The last `_resolveGroups` answer and what it was resolved from. */
    this._resolvedGroups = null;
    /** What `_groupsCounted` counted last of each field and part of the cells, with the cells it was. @type {Map<string, {codes: ArrayLike<number>, cells: import('../../shared/held-cells.js').HeldCells, counts: ArrayLike<number>}>} */
    this._counted = new Map();
    /** The last `_samplesOf` answer and what it was laid out from. */
    this._laidOut = null;
    this._pendingFields = new Set();
    /** The button that swaps the two groups, once the form is drawn. */
    this._swap = null;
    /** What is shown of a run of several comparisons, as its view names it: a category, a group over the reference; null: every one. */
    this._opened = { group: null, comparison: null };
    /** The opened comparison, made of its result once. */
    this._openedComparison = null;
    /** The selects that open one, by the view key each sets, and the result they list. */
    this._pickers = null;
    this._helper = null;
    this._familyCounts = null;
  }

  _getTitle() {
    return 'Differential expression';
  }

  _getClassName() {
    return 'de-analysis';
  }

  _getOutcome(result) {
    const full = result?.full;
    if (!full) return null;
    const shown = this._comparisonShown(full);
    if (shown === null) {
      const counts = this._countedParts(full);
      const line = `${countedParts(full, counts.filter(({ up, down }) => up + down > 0).length)} with significant genes`;
      return { line, message: `${line} of ${countedParts(full, counts.length)}${full.byCategory === undefined ? '' : ` of ${full.byCategory.field}`}` };
    }
    const { up, down } = this._shownCounts(shown);
    const line = formatCountOf(up + down, 'significant gene');
    const { lowN } = shown.summary;
    return { line, ...(lowN.length > 0 ? { message: `${line} (low n: ${lowN.join(', ')})` } : {}) };
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return DE_OPTIONS;
  }

  _helperController() {
    this._helper ??= new GenesPanelController({ dataLayer: this.dataLayer });
    return this._helper;
  }

  /**
   * The settings as they are held: a group nobody chose is null, the page the
   * form shows for it being worked out from the pages there are
   * (`_followPages`). So no highlight changes them, but one that takes a page
   * that was chosen.
   * @override
   */
  _heldSettings() {
    const held = super._heldSettings();
    return this._unchosen.size === 0 ? held : { ...held, options: { ...held.options, ...Object.fromEntries([...this._unchosen].map(key => [key, null])) } };
  }

  /** @override */
  _requireSettings(settings) {
    const unchosen = groupsUnchosen(settings);
    if (unchosen.length === 0) return super._requireSettings(settings);
    const context = { pages: this._pageChoices() };
    const shown = Object.fromEntries(unchosen.map(key => [key, DE_OPTIONS.defaultOf(key, context)]));
    return super._requireSettings({ ...settings, options: { ...settings.options, ...shown } });
  }

  /** @override */
  importSettings(settings) {
    this._requireSettings(settings);
    this._unchosen = new Set(groupsUnchosen(settings));
    super.importSettings(settings);
  }

  /** A group an action or Swap names is chosen. @override */
  _setOptions(options, given) {
    super._setOptions(options, given);
    for (const key of given) this._unchosen.delete(key);
  }

  /** The groups a result was made with stay as they are, whoever chose them. @override */
  _holdWhatRan() {
    this._unchosen.clear();
  }

  /**
   * The pages changed: Group A and Group B follow them until they are chosen
   * or run on (highlight two groups, and they are the two). A page that is
   * gone leaves its group to be chosen (`''`): another page in its place
   * would answer another question.
   * @override
   */
  _followPages() {
    if (this._options === null) return;
    const schema = this._getOptionsSchema();
    const pages = this._pageChoices();
    const next = { ...this._options };
    const given = Object.fromEntries(GROUP_PAGES.map(key => [key, schema.defaultOf(key, { pages })]));
    for (const key of GROUP_PAGES) {
      if (this._unchosen.has(key)) {
        // The page a person chose for the other group is no choice for this one: it takes the other of the two.
        const other = key === 'pageA' ? 'pageB' : 'pageA';
        next[key] = !this._unchosen.has(other) && given[key] === next[other] ? given[other] : given[key];
      } else if (next[key] !== '' && !pages.some(({ id }) => id === next[key])) {
        next[key] = '';
      }
    }
    if (next.pageA === this._options.pageA && next.pageB === this._options.pageB) return;
    this._options = next;
    this._optionsForm?.setValue(next);
  }

  /** Every highlight page and the rest of each: those Within offers. @private */
  _cellPages() {
    return expandPagesWithDerived(this.dataLayer.getPages(), { includeRestOf: true }).map(page => ({ id: page.id, name: page.name }));
  }

  /** The pages Group A and Group B offer: those holding cells. @private */
  _pageChoices() {
    return this._cellPages().filter(page => this.dataLayer.getCellCountForPageId(page.id) > 0);
  }

  /**
   * A field as the form reads it, or null while it is read: a categorical
   * one's codes, categories and the groups its picker lists, or a numeric
   * one's values.
   *
   * @param {string} name
   * @returns {{codes: ArrayLike<number>, categories: unknown[], groups: Object[]}|{values: ArrayLike<number>, groups: []}|null}
   */
  _fieldNamed(name) {
    // A field the dataset no longer holds has nothing to read (Run says it is gone, `_goneReason`).
    if (!name || !this._datasetHolds('obs', name)) return null;
    const held = this._fields.get(name);
    if (held !== undefined) return held;
    // A field that could not be read is not read again on every redraw
    // (each posted its error): Run says why until an option changes.
    if (!this._pendingFields.has(name) && !this._fieldFailures.has(name)) {
      this._pendingFields.add(name);
      const cells = this._openCells();
      const reading = this._hasField('continuous_obs', name)
        ? this.dataLayer.ensureObsFieldLoaded(name).then(({ values }) => ({ values, groups: [] }))
        : this._helperController().describeGroups(name, null);
      const read = reading.then(value => {
        // Read for cells no longer open: read again when next asked for.
        if (this._isDestroyed || cells !== this._openCells()) return;
        this._pendingFields.delete(name);
        this._fields.set(name, value);
        this._refreshOptionsContext();
      }, error => {
        if (this._isDestroyed || cells !== this._openCells()) return;
        this._pendingFields.delete(name);
        this._fieldFailures.set(name, error);
        this._notifications.error(`Differential expression groups: ${sayFailure(error)}`, { ...failureDetails(error), category: 'analysis' });
        this._refreshOptionsContext();
      }).finally(() => this._fieldReads.delete(read));
      this._fieldReads.add(read);
    }
    return null;
  }

  /** The fields as the form has read them, which Run waits for. @override */
  _inputsHeld(options, signal) {
    return { ...super._inputsHeld(options, signal), described: this._fields };
  }

  /** A field as `_fieldNamed` has it, or as the run whose cells these are holds it. @private */
  _fieldRead(name, cells) {
    const described = cells?.inputs.described;
    return described === undefined ? this._fieldNamed(name) : described.get(name) ?? null;
  }

  /** The groups a field's picker lists; none while it is read. */
  _groupsOfField(name) {
    return this._fieldNamed(name)?.groups ?? [];
  }

  /** @override */
  _runInputsRead() {
    return this._fieldReads.size === 0 ? null : Promise.all(this._fieldReads);
  }

  /**
   * Another set of open cells: every field's categories and codes are read
   * again on them, and the groups resolved again.
   * @override
   */
  _onOpenCellsChanged() {
    // (A run under way holds the one of its press, `_inputsHeld`.)
    this._fields = new Map();
    this._fieldFailures.clear();
    this._pendingFields.clear();
    this._resolvedGroups = null;
    this._laidOut = null;
    this._counted.clear();
  }

  /**
   * A changed option is the user's next try: the fields whose categories
   * could not be read are read again when next asked for. A group changed is
   * chosen.
   * @override
   */
  _handleOptionsChanged(key) {
    this._unchosen.delete(key);
    this._fieldFailures.clear();
    super._handleOptionsChanged(key);
  }

  /** Why Run waits for a field: its read failed, or is under way. @private */
  _fieldBlocker(name) {
    const failure = this._fieldFailures.get(name);
    return failure === undefined ? { reason: 'Reading the field…' } : { reason: `The field was not read. ${joinFailure(`${name} could not be read`, sayFailure(failure))}`, asSet: true };
  }

  /**
   * The groups of a field as its legend lists them, each with how many of
   * the cells a run of these options takes it holds: null where those are not
   * known (a field of theirs is read, or their page is gone).
   * @param {string} field
   * @param {Object} options - As a run takes them
   * @returns {Array<{id: string, name: string, count: number|null, color: string}>}
   * @private
   */
  _groupsCounted(field, options) {
    const described = this._fieldNamed(field);
    if (described === null || !('codes' in described)) return [];
    const counts = this._pageGone(options) ? null : this._countsWithin(field, described, options);
    const { groups } = described;
    return this.dataLayer.placesOf(field, groups.map(group => categoryDisplayName(group.groupName))).map(place => {
      const { optionId, groupName, code, color } = groups[place];
      return { id: optionId, name: categoryDisplayName(groupName), count: counts?.[code] ?? null, color };
    });
  }

  /**
   * How many of those cells each category holds, by its code. A pass over
   * every cell, and the form asks at every change: what was counted is kept
   * while the cells are the same, of the two choices of cells it lists groups
   * for (what is compared, and the categories it is kept within). @private
   */
  _countsWithin(field, { codes, categories }, options) {
    const key = JSON.stringify([field, options.within, ...(readsWithinField(options) ? [options.withinField, withinChosen(options)] : [])]);
    const cells = this._cellsNow(options);
    const kept = this._counted.get(key);
    if (kept !== undefined && kept.codes === codes && kept.cells.isSame(cells)) return kept.counts;
    const within = this._withinMask(options, cells);
    if (within === undefined) return null;
    const counts = countCategories(codes, categories.length, within);
    this._counted.delete(key);
    this._counted.set(key, { codes, cells, counts });
    if (this._counted.size > 2) this._counted.delete(this._counted.keys().next().value);
    return counts;
  }

  /** The place of the reference among some groups, by their names. @private */
  _referenceAmong(field) {
    return names => this.dataLayer.referenceAmong(field, names);
  }

  /** Whether the form of a run applied again is to name the reference it took, `category` of `field` (`takesItAgain`). */
  takesReferenceAgain({ field, category }) {
    const options = super._optionsTaken();
    return options.reference === '' && options.compare === 'any' && options.field === field
      && takesItAgain(category, this._groupsCompared(options), this._referenceAmong(field), this._groupsCounted(field, options));
  }

  /** The groups a run of "Several groups" would compare, those holding cells, as they are listed; null while they are read. @private */
  _groupsCompared(options) {
    const chosen = this._categoriesChosen(options.groups);
    const groups = this._groupsCounted(options.field, options).filter(({ id }) => chosen === null || chosen.has(id));
    return groups.length === 0 || groups.some(({ count }) => count === null) ? null : groups.filter(({ count }) => count > 0);
  }

  /**
   * Of two groups one is the reference where none is chosen
   * (`reference-option.js`), and the rest that is one category goes by its
   * name. What was made against the rest of several is against the rest
   * still, once those are merged into one. @override
   */
  _optionsTaken(options = this._requireOptions(), made = null) {
    const taken = super._optionsTaken(options, made);
    if (taken.compare === 'any') return { ...taken, reference: referenceTaken(taken.reference, this._groupsCompared(taken), this._referenceAmong(taken.field), made?.reference) };
    if (taken.compare !== 'categories' || taken.categoriesB.mode !== 'all' || made?.categoriesB?.mode === 'all') return taken;
    if (this._fieldNamed(taken.field) === null) return { ...taken, categoriesB: made?.categoriesB ?? taken.categoriesB };
    const named = this._restNamed(taken);
    return named.mode === 'subset' && named.ids.length === 1 ? { ...taken, categoriesB: named } : taken;
  }

  _getOptionsContext() {
    const genes = this.dataLayer.getAvailableVariables('gene_expression');
    if (this._familyCounts?.of !== genes) {
      const { givenOf } = geneIdentities(this.dataLayer.state?.varData);
      this._familyCounts = { of: genes, counts: countGeneFamilies(genes.map(gene => givenOf(gene.key))) };
    }
    const categoricalFields = this._groupFields();
    const numbers = this.dataLayer.getAvailableVariables('continuous_obs').filter(isColumn).map(({ key }) => ({ key }));
    // A number kept as categories ("12", "18") is one once its categories are read.
    const writesNumbers = field => writeNumbers(this._fields.get(field.key)?.categories ?? field.categories ?? []);
    return {
      pages: this._pageChoices(),
      cellPages: this._cellPages(),
      categoricalFields,
      numberFields: [...numbers, ...categoricalFields.filter(writesNumbers).map(({ key }) => ({ key }))],
      labelingChoices: (_entry, record) => ({
        automatic: 'None', reads: null,
        choices: fieldsOffered({
          asked: record.adjustFor ?? [], samples: record.replicates, categoricalFields, numbers,
          refusal: key => this._covariateRefusal(key, record), page: this._pageFields(), apart: this._partedBy(record),
        }),
      }),
      labelingRefusal: (key, record) => this._covariateRefusal(key, record),
      besideOption: (entry, record) => (entry.key === 'number' ? numberOffer(categoricalFields.map(field => ({ key: field.key, categories: field.categories ?? (namesAmount(field.key) ? this._fieldNamed(field.key) : this._fields.get(field.key))?.categories ?? null })), record.replicates, numbersMadeOf(this.dataLayer.state)) : null),
      colorField: this.dataLayer.getColoringCategoricalField(),
      // Group B lists the categories Group A has not: every one of them is the rest (`allLabel`).
      groupsFor: (entry, record) => {
        const taken = super._optionsTaken(record);
        if (OF_WITHIN_FIELD.has(entry.key)) return this._groupsCounted(taken.withinField, { ...taken, within: cellScopeParts(taken.within).among });
        return this._groupsCounted(taken.field, taken).filter(({ id }) => entry.key !== 'categoriesB' || record.categoriesA.mode === 'all' || !record.categoriesA.ids.includes(id));
      },
      // While Within field's categories are read, those named are kept, not refused.
      groupsKnown: record => this._fieldNamed(record.withinField) !== null,
      referenceOfTwo: record => referenceOfTwo(this._groupsCompared(super._optionsTaken(record)) ?? [], this._referenceAmong(record.field)),
      minCellsFor: () => null,
      geneFamilyCounts: this._familyCounts.counts,
      hasHighlyVariable: this._highlyVariableAvailable(),
      expressionMatrices: this.dataLayer.getExpressionMatrices()
    };
  }

  /** Why a field cannot be adjusted for, whatever the samples hold, or null. @private */
  _covariateRefusal(key, record) {
    if (!this._datasetHolds('obs', key)) return this._goneText([key]);
    if (key === record.replicates) return `${key} is the samples: Pair samples compares each with itself`;
    if (key === this._comparedField(record)) return `${key} is what is compared`;
    if (withinEach(record) && key === record.withinField) return `each category of ${key} is tested by itself`;
    if (twoResponses(record) && key === record.withinField) return `two categories of ${key} are compared`;
    return null;
  }

  /** What parts a sample into several of the test's (`fields-offered.js` `apart`): the groups compared and each category tested by itself or against another; null of pages, and of a number followed within each sample. @private */
  _partedBy(record) {
    if (record.compare === 'pages' || (record.compare === 'number' && record.paired)) return null;
    return [...(record.compare === 'number' ? [] : [record.field]), ...(withinEach(record) || twoResponses(record) ? [record.withinField] : [])];
  }

  /** The field compared, or null of pages. @private */
  _comparedField({ compare, field, number }) {
    return compare === 'number' ? number : compare === 'pages' ? null : field;
  }

  _isDisplayOption(key) {
    return DE_DISPLAY_KEYS.includes(key);
  }

  _getRunNoun() {
    return 'differential expression';
  }

  /** The pages compared, where it compares pages. @override */
  _comparedPages({ compare, pageA, pageB }) {
    return compare === 'pages' ? [pageA, pageB].filter(id => id !== '') : [];
  }

  /** The cells "Within" keeps (null: every cell), or undefined while they are read. */
  _withinMask(options, cells) {
    if (options.within === 'all') return null;
    // Every open cell of it: the run takes those genes are read for, and says of how many.
    if (!readsWithinField(options)) return this._helperController().scopeOf(options.within, cells, null);
    const named = this._cellsNamed(options, cells);
    return named === null ? undefined : markedAmong(named.cells, options.within, cells, cells.pointCount);
  }

  /** Within a field's categories: the cells of those chosen, together, once they are read, and of one against another once both are chosen. @override */
  _cellsNamed(options, cells = null) {
    if (!readsWithinField(options)) return super._cellsNamed(options);
    const described = this._fieldRead(options.withinField, cells);
    const choice = withinChosen(options);
    if (described === null || choice === null) return null;
    const { ids, mode } = choice;
    const key = JSON.stringify([options.withinField, choice]);
    if (this._withinCells?.key !== key || this._withinCells.codes !== described.codes) {
      const chosen = codesChosen(described.categories, this._categoriesChosen(choice));
      this._withinCells = { key, codes: described.codes, cells: cellsOfCategories(described.codes, chosen, null) };
    }
    const one = mode === 'subset' && ids.length === 1;
    return { cells: this._withinCells.cells, kind: one ? 'category' : 'categories', name: one ? categoryDisplayName(ids[0]) : null };
  }

  /** Within a field's categories, or one against another: that field and those too. @override */
  _partNamed(options, pages) {
    const named = super._partNamed(options, pages);
    return readsWithinField(options) ? [...named, options.withinField, withinChosen(options)] : named;
  }

  /** Within a field's categories: together, each tested by itself, or one against another; those chosen by their names, else every one. @override */
  _cellsOfResult(provenance) {
    const { within, withinField } = provenance.options;
    const of = super._cellsOfResult(provenance);
    if (!readsWithinField(provenance.options)) return of;
    const { mode, ids } = withinChosen(provenance.options);
    return saidOfCategories({
      field: withinField, categories: mode === 'all' ? null : ids.map(categoryDisplayName), each: withinEach(provenance.options),
      shown: of !== null && cellScopeParts(within).among === 'visible' ? of.text : null,
    });
  }

  /** Its own title names them (`comparisonTitle`). @override */
  _cellsInTitle() {
    return null;
  }

  /**
   * The cells a run keeps its groups to, for its result to say; null: every
   * cell, every cell of each category by itself, or of one against another. @private
   */
  _scopeOf({ within, withinField, withinCategories: { mode, ids } }, cells) {
    const { named, among } = cellScopeParts(within);
    // While the view hides none, the visible ones are every one.
    const visible = among === 'visible' && cells.visible.n < cells.pointCount;
    const page = pageNamedBy(within);
    if (page !== null) return { visible, page: cells.getPageCells([page])[0].pageName };
    if (named === 'category' && mode === 'subset') return { visible, field: withinField, categories: ids.map(categoryDisplayName) };
    return visible ? { visible } : null;
  }

  /** The categories a groups option keeps, by name (null: every one). @private */
  _categoriesChosen(value) {
    return value.mode === 'all' ? null : new Set(value.ids);
  }

  /**
   * The groups' cells, or the reason they cannot be compared. Of two
   * responses, those of the first category, then of the second.
   *
   * Resolving is a pass over every cell, and Run's state asks for it on every
   * option, highlight and page change: the answer is kept while the options
   * that choose the groups, the cells and the fields they read are the same.
   *
   * @param {Object} options - As a run takes them
   * @param {import('../../shared/held-cells.js').HeldCells} [cells] - A run's; those the page has now without one
   * @returns {{groups: Array<{name: string, cells: Uint32Array}>, responses?: import('../../stats/across-samples.js').Responses}|{reason: string, asSet?: true}}
   *   Of several groups with a reference, that one first; `asSet`: the reason is of choices all made (`refusedAsSet`), not of one still to make or to read
   */
  _resolveGroups(options, cells = this._cellsNow(options)) {
    const key = JSON.stringify([
      options.compare, options.pageA, options.pageB, options.field, options.number,
      options.categoriesA, options.categoriesB, options.groups, options.reference,
      options.within, options.withinField, options.withinCategories, options.responseIn, options.lessThatIn,
    ]);
    // What the fields it reads hold, or why they hold nothing.
    const read = cells.inputs.described ?? this._fields;
    const field = read.get(options.field) ?? this._fieldFailures.get(options.field);
    const withinField = read.get(options.withinField) ?? this._fieldFailures.get(options.withinField);
    const kept = this._resolvedGroups;
    if (kept !== null && kept.key === key && kept.field === field && kept.withinField === withinField && kept.cells.isSame(cells)) {
      return kept.resolved;
    }
    const resolved = this._inEachCategory(options, this._resolveGroupsNow(options, cells));
    this._resolvedGroups = { key, field, withinField, cells, resolved };
    return resolved;
  }

  /** Of two responses, the groups resolved over both categories, in each of them; else as they are. @private */
  _inEachCategory(options, resolved) {
    if (!twoResponses(options) || resolved.reason !== undefined) return resolved;
    const { codes, categories } = this._fields.get(options.withinField);
    const names = [options.responseIn, options.lessThatIn];
    const chosen = names.map(name => codesChosen(categories, new Set([name])));
    const two = resolved.groups.length === 2;
    return {
      groups: names.flatMap((name, at) => resolved.groups.map(group => ({ name: two ? responseGroup(group.name, categoryDisplayName(name)) : categoryDisplayName(name), cells: group.cells.filter(cell => chosen[at][codes[cell]] === 1) }))),
      responses: { field: options.withinField, categories: names.map(categoryDisplayName), between: two ? resolved.groups.map(({ name }) => name) : null, sides: two ? resolved.groups.map(({ categories: side = null }) => side) : null },
    };
  }

  /** @private */
  _resolveGroupsNow(options, cells) {
    if (twoResponses(options)) {
      if (options.compare === 'any') return { reason: 'Compare two groups or a number. Several groups have no single change to compare between two categories.' };
      if (options.withinField === this._comparedField(options)) return { reason: 'Within field must differ from Field' };
      if (options.responseIn === '' || options.lessThatIn === '') return { reason: 'Choose Response in and Less that in' };
      if (options.responseIn === options.lessThatIn) return { reason: 'Choose two categories. Response in and Less that in are the same.' };
    }
    const within = this._withinMask(options, cells);
    if (within === undefined) return this._fieldBlocker(options.withinField);
    if (options.compare === 'number') {
      if (options.number === '') return { reason: 'Choose Number' };
      const every = restOfCells(new Uint32Array(0), cells.pointCount);
      return { groups: [{ name: 'The cells compared', cells: within === null ? every : cellsWithin(every, within) }] };
    }
    let groups;
    if (options.compare === 'pages') {
      // One page holding cells (none highlighted: only "Rest of Page 1")
      // cannot be compared with itself: say the two ways out, in one line.
      if (cells.inputs.described === undefined && this._pageChoices().length < 2) return { reason: 'Highlight cells, or compare Categories' };
      if (!options.pageA || !options.pageB) return { reason: 'Choose two pages' };
      if (options.pageA === options.pageB) return { reason: 'Group A and Group B are the same page', asSet: true };
      groups = cells.getPageCells([options.pageA, options.pageB]).map(({ pageName, cellIndices }) => ({ name: pageName, cells: cellsWithin(cellIndices, within) }));
    } else {
      const described = this._fieldRead(options.field, cells);
      if (described === null) return this._fieldBlocker(options.field);
      if (options.compare === 'any') {
        const { codeOfGroup } = groupsChosen(described.categories, this._categoriesChosen(options.groups));
        // The reference stands first, and is compared whether it is among the groups chosen or not.
        const [reference = null] = options.reference === '' ? [] : groupsChosen(described.categories, new Set([options.reference])).codeOfGroup;
        const cellsOf = cellsByCategory(described.codes, described.categories.length, within);
        const compared = (reference === null ? codeOfGroup : [reference, ...codeOfGroup.filter(code => code !== reference)]).filter(code => cellsOf[code].length > 0);
        if (options.reference !== '' && compared[0] !== reference) return { reason: refusalSentence('analysis-reference-no-cells', { field: options.field, reference: options.reference }), asSet: true };
        groups = compared.map(code => ({ name: categoryDisplayName(described.categories[code]), cells: cellsOf[code] }));
        return groups.length < 2 ? { reason: reference === null ? 'Choose two groups or more' : 'Choose a group beside the Reference' } : { groups };
      }
      const ids = described.groups.map(group => group.optionId);
      const idsA = this._categoriesChosen(options.categoriesA) ?? new Set(ids);
      // Group B of every category is the rest: every category not in Group A (one group against the rest).
      const rest = options.categoriesB.mode === 'all';
      const idsB = this._categoriesChosen(options.categoriesB) ?? new Set(ids.filter(id => !idsA.has(id)));
      if (idsA.size === 0 || idsB.size === 0) return { reason: 'Choose Group A and Group B' };
      const shared = [...idsA].filter(id => idsB.has(id));
      if (shared.length > 0) return { reason: `A category is in both groups. Take it out of one: ${shared.map(categoryDisplayName).join(', ')}`, asSet: true };
      groups = [idsA, idsB].map((chosen, side) => {
        const categories = [...chosen].map(categoryDisplayName);
        return {
          ...(side === 1 && rest ? { name: 'rest', categories: null } : { name: categories.join(' + '), categories }),
          cells: cellsOfCategories(described.codes, codesChosen(described.categories, chosen), within)
        };
      });
    }
    // Only pages can: a cell has one category of a field.
    const [a, b] = groups;
    const overlap = sharedCellCount(a.cells, b.cells);
    if (overlap > 0) return { reason: `The pages share ${formatCountOf(overlap, 'cell')}`, asSet: true };
    const short = groups.filter(group => group.cells.length < 2).map(({ name, cells: { length: used } }) => ({ name, used }));
    if (short.length > 0) return { reason: refusalSentence('de-too-few-cells', { short, sample: null }), asSet: true };
    return { groups };
  }

  /** The options of a test across samples that apply to the comparison asked for. @private */
  _asked(options) {
    const schema = this._getOptionsSchema();
    const applies = key => schema.isVisible(key, options, this._contextNow());
    const question = /** @type {import('../../stats/sample-design.js').Question} */ (twoResponses(options) ? 'responses'
      : options.compare === 'any' || options.compare === 'number' ? options.compare : 'groups');
    return {
      question,
      reference: options.compare === 'any' && options.reference !== '',
      paired: options.paired && applies('paired'),
      keepUnpaired: options.keepUnpaired && applies('keepUnpaired'),
      test: question === 'responses' ? 'quasi-likelihood' : applies('sampleTest') ? options.sampleTest : 'limma-trend',
      change: applies('minChange') ? options.minChange : 0,
      covariates: options.adjustFor ?? [],
    };
  }

  /**
   * What a run across samples reads of the cells beside the groups, or the
   * reason it cannot: the samples, the number, the fields adjusted for and
   * the categories tested by themselves.
   *
   * @returns {{replicates: Object, number: Object|null, covariates: Object[], categories: Object|null}|{reason: string}}
   * @private
   */
  _sampleFields(options, cells) {
    const { covariates } = this._asked(options);
    const each = withinEach(options);
    if (each && options.withinField === this._comparedField(options)) return { reason: 'Within field must differ from Field', asSet: true };
    const refused = covariates.map(name => [name, this._covariateRefusal(name, options)]).find(([, why]) => why !== null);
    if (refused !== undefined) return { reason: `Change Adjust for. ${refused[1]}.`, asSet: true };
    const named = [options.replicates, ...(options.compare === 'number' ? [options.number] : []), ...covariates];
    const missing = named.find(name => this._fieldRead(name, cells) === null);
    if (missing !== undefined) return this._fieldBlocker(missing);
    const held = cells.inputs.described ?? this._fields;
    const fieldOf = name => {
      const field = held.get(name);
      return 'values' in field ? { name, values: field.values }
        : { name, codes: field.codes, missingCode: missingCategoryCode(field.codes), categories: field.categories.map(categoryDisplayName) };
    };
    const kept = this._sampleFieldsKept;
    const key = JSON.stringify([named, each ? [options.withinField, options.withinCategories, cells.visible?.revision ?? null] : null]);
    const read = [...named, ...(each ? [options.withinField] : [])].map(name => held.get(name));
    if (kept !== undefined && kept.key === key && kept.read.every((field, at) => field === read[at])) return kept.fields;
    const fields = {
      replicates: fieldOf(options.replicates),
      number: options.compare === 'number' ? { name: options.number, values: numbersOfField(held.get(options.number)) } : null,
      covariates: covariates.map(fieldOf),
      categories: each ? this._categoriesTested(options, cells) : null,
    };
    this._sampleFieldsKept = { key, read, fields };
    return fields;
  }

  /** The categories each tested by itself, those with cells among the ones taken: each cell's place among them. @private */
  _categoriesTested(options, cells) {
    const { withinField } = options;
    const { codes, categories } = this._fieldRead(withinField, cells);
    const counts = countCategories(codes, categories.length, this._withinMask(options, cells));
    const present = new Set(categories.map(categoryOptionId).filter((_, code) => counts[code] > 0));
    const { groupOfCode, codeOfGroup } = groupsChosen(categories, present);
    return { field: withinField, names: codeOfGroup.map(code => categoryDisplayName(categories[code])), codes: groupOfEachCell(codes, groupOfCode, codeOfGroup.length) };
  }

  /**
   * What a run across samples would fit, before any gene is read, or the
   * reason it cannot. Laying the samples out is a pass over every cell: the
   * answer is kept for the groups, the fields and the options it was made
   * from.
   *
   * The run takes the cells genes are read for: what those hold of the samples
   * is told against what the groups' every open cell holds (`open`: how many
   * categories it would test; `samples`: by category, none where that could not be tested either).
   *
   * @param {Object} options
   * @param {import('../../shared/held-cells.js').HeldCells} [cells] - As `_resolveGroups`'
   * @returns {{fields: Object, tested: number, of: number, open: number, designs: Array<{design: Object|null}>, samples: import('../../shared/gene-sample-cells.js').SamplesRead[][]}|{reason: string}}
   * @private
   */
  _samplesOf(options, cells = this._cellsNow(options)) {
    const resolved = this._resolveGroups(options, cells);
    if (resolved.reason !== undefined) return resolved;
    const fields = this._sampleFields(options, cells);
    if (fields.reason !== undefined) return fields;
    const { question, reference, paired, keepUnpaired } = this._asked(options);
    const minCellsPerSample = options.minCellsPerSample;
    const sample = this._geneCells(options);
    const kept = this._laidOut;
    if (kept !== null && kept.sample === (sample?.cells ?? null) && kept.resolved === resolved && kept.fields === fields && kept.question === question && kept.paired === paired && kept.keepUnpaired === keepUnpaired && kept.minCellsPerSample === minCellsPerSample) {
      return kept.answer;
    }
    const laidOut = groups => layOutSamples({
      question, groups, samples: fields.replicates,
      categories: fields.categories === null ? null : { codes: fields.categories.codes, count: fields.categories.names.length },
      number: fields.number, covariates: fields.covariates, paired, keepUnpaired, reference, pointCount: this.dataLayer.state.pointCount, minCellsPerSample
    });
    const every = resolved.groups.map(group => group.cells);
    const read = every.map(cells => cellsReadFor(cells, sample));
    const open = laidOut(every);
    const among = read.every((cells, group) => cells === every[group]) ? open : laidOut(read);
    const { designs } = among;
    const { differs } = open;
    const testedOf = of => of.designs.filter(({ design }) => design !== null).length;
    const tested = testedOf(among);
    let answer;
    if (differs !== null) {
      const { code, facts } = differsRefusal(differs, fields.replicates.categories[differs.sample]);
      answer = { reason: refusalSentence(code, facts), asSet: true };
    } else if (designs.length === 0) answer = { reason: refusalSentence('analysis-groups-empty', { field: options.withinField }), asSet: true };
    else if (tested > 0) {
      answer = { fields, tested, of: designs.length, open: testedOf(open), designs, samples: designs.map((_, category) => (open.designs[category].design === null ? [] : samplesRead(among, open, fields.replicates.categories, category))) };
    } else {
      const why = refusalOfRead({ read: among, open }, {
        replicates: options.replicates, minCells: minCellsPerSample, groups: resolved.groups.map(group => group.name), compared: this._comparedField(options),
        asked: [...(fields.number === null ? [] : [fields.number]), ...fields.covariates].map(({ name }) => name)
      }, sample);
      answer = {
        asSet: true,
        reason: fields.categories === null ? refusalSentence(why.code, why.facts)
          : refusalSentence('samples-no-category', { field: options.withinField, name: fields.categories.names[0], why })
      };
    }
    this._laidOut = { sample: sample?.cells ?? null, resolved, fields, question, paired, keepUnpaired, minCellsPerSample, answer };
    return answer;
  }

  _getRunBlocker(options) {
    const resolved = this._resolveGroups(options);
    if (resolved.reason !== undefined) return sayBlocked(resolved);
    if (options.replicates === '') {
      const needs = NEEDS_SAMPLES[options.compare] ?? NEEDS_SAMPLES[cellScopeParts(options.within).named];
      return needs === undefined ? this._tooFewCells(options, resolved.groups) : `Choose Replicates. ${needs} is tested across samples: name the donor or sample field.`;
    }
    const matrix = this._matrixOf(options);
    if (twoResponses(options) && !this.dataLayer.matrixHoldsCounts(matrix)) {
      return refusedAsSet(refusalSentence('samples-responses-counts', { matrix: this.dataLayer.resolveExpressionMatrix(matrix).label }));
    }
    return sayBlocked(this._samplesOf(options));
  }

  /** Why two groups' cells cannot be tested where genes are read for too few of them, as the run would refuse it (`refusedAsSet`); null where they can. @private */
  _tooFewCells(options, groups) {
    const sample = this._geneCells(options);
    const short = groups.map(({ name, cells }) => ({ name, used: cellsReadFor(cells, sample).length, of: cells.length })).filter(({ used, of }) => used < 2 && of >= 2);
    return short.length === 0 ? null : refusedAsSet(refusalSentence('de-too-few-cells', { short, sample }));
  }

  /**
   * How many categories a run would test, where some have too few samples;
   * where genes are read for too few cells of some samples, how many of the
   * samples it would have: another question than the one asked, so it warns,
   * and says which and what to do; else how the donors of two responses are
   * compared, or how sure one of many comparisons with a reference is; and
   * what a test of counts takes, the one across samples that is not over in
   * seconds. @override
   */
  _getRunNotice(options) {
    if (options.replicates === '') return null;
    const { fields, tested, of, open, designs, samples, reason } = this._samplesOf(options);
    if (reason !== undefined) return null;
    const ms = this._countsFitMs(options);
    const time = ms === null ? null : timeSaid({ ms, upTo: true });
    const withTime = text => (time === null ? text : `${text} · ${upperFirst(time.line)}`);
    const lacking = samples.filter(lacksSamples).length;
    if (withinEach(options) && (lacking > 0 || tested !== of)) {
      const can = `${formatCount(tested)} of ${formatCountOf(of, 'category', 'categories')} can be tested`;
      if (lacking === 0) return { text: withTime(can), warning: null };
      return {
        text: open > tested ? can : `${formatCount(lacking)} of ${formatCountOf(of, 'category', 'categories')} ${countNoun(lacking, 'lacks samples', 'lack samples')}`,
        warning: `${open > tested ? `${can}, and ${formatCount(open)} could with every open cell read. ` : ''}In ${formatCountOf(lacking, 'category', 'categories')}, some samples have ${formatCountOf(options.minCellsPerSample, 'cell')} or more open, and fewer among the ${formatCountOf(this._geneCells(options).cells, 'cell')} that genes are read for: the test would be without them. ${READ_MORE} first.`,
      };
    }
    const { question, reference } = this._asked(options);
    const { groups } = this._resolveGroups(options);
    if (lacking === 0) {
      if (question === 'responses') return { text: responsesNotice(designs[0].design, time), warning: null };
      const chance = reference ? chanceOfMany(groups.length - 1) : null;
      if (chance !== null) return { text: chance.line, whole: [chance.sentence, ...(time === null ? [] : [`${upperFirst(time.words)} on this device.`])].join(' '), warning: null };
      return time === null ? null : { text: upperFirst(time.line), warning: null };
    }
    const { pairs, kept, comparedGroups } = designs[0].design;
    const run = {
      question, groups, groupAName: groups[0].name, groupBName: groups[1]?.name, geneSample: this._geneCells(options),
      replicates: {
        field: fields.replicates.name, minCellsPerSample: options.minCellsPerSample, pairs, kept, compared: comparedGroups,
        samples: samples[0].map(({ used }) => used), samplesOf: samples[0].map(whole => whole.of), samplesUnread: samples[0].map(({ unread }) => unread), unreadAt: samples[0].map(({ at }) => at),
      },
    };
    return { text: `${samplesCompared(run)} read`, warning: `${samplesUnreadWords(run)} The test would be without them. ${READ_MORE} first.` };
  }

  /** What the fits of a run by the quasi-likelihood take here at most: every gene of the matrix kept, on every worker; null of another run. @private */
  _countsFitMs(options) {
    if (options.replicates === '' || this._asked(options).test !== 'quasi-likelihood') return null;
    const { designs } = this._samplesOf(options);
    const genes = this._getRunUnits();
    return designs === undefined ? null
      : designs.reduce((sum, { design }) => (design === null ? sum : sum + quasiLikelihoodMs({ genes, samples: design.fitUnits.length, columns: design.columns })), 0) / poolWorkerCount();
  }

  /** What was measured of runs, and of a test of counts no less than its fits: they grow with the samples, not with the cells. @override */
  estimateRun() {
    const measured = super.estimateRun();
    const ms = this._options === null || this._getRunBlocker(this._optionsTaken()) !== null ? null : this._countsFitMs(this._optionsTaken());
    return ms === null || (measured !== null && measured.ms >= ms) ? measured : { ms, bytes: null, what: `${this._getTitle()} by quasi-likelihood` };
  }

  /**
   * Group B as Group A takes it in a swap: the rest (every category, `allLabel`) as the categories it is now, since
   * every category in Group A would hold Group B's too; else as it is.
   * @param {Object} options
   * @returns {{mode: 'all'}|{mode: 'subset', ids: string[]}}
   */
  _restNamed(options) {
    const { categoriesA: a, categoriesB: b } = options;
    if (b.mode !== 'all' || a.mode === 'all') return b;
    const ids = this._groupsOfField(options.field).map(group => group.optionId).filter(id => !a.ids.includes(id));
    return ids.length === 0 ? b : { mode: 'subset', ids };
  }

  /** A swap under Group A and Group B, shown where there are two. */
  _decorateOptionsForm(form) {
    const swap = document.createElement('button');
    swap.type = 'button';
    swap.className = buttonClassName('quiet', 'de-swap');
    swap.textContent = 'Swap A and B';
    swap.addEventListener('click', () => {
      const options = this._options;
      const before = this._requireOptions();
      this.setOptions(options.compare === 'pages'
        ? { pageA: options.pageB, pageB: options.pageA }
        : { categoriesA: this._restNamed(options), categoriesB: options.categoriesA });
      this._recordOptionsChange(before);
    });
    form.essentials.querySelector('[data-option="categoriesB"]').after(swap);
    this._swap = swap;
    this._syncSwap();
  }

  /** @private */
  _syncSwap() {
    if (this._swap === null || this._options === null) return;
    const { compare } = this._options;
    this._swap.hidden = compare === 'any' || compare === 'number';
    const gone = compare === 'categories' && ['categoriesA', 'categoriesB'].some(key => this._groups.gone(DE_OPTIONS.entry(key), this._options) !== null);
    setControlAvailability(this._swap, gone ? 'a group names categories that are not there' : null);
  }

  /** @override */
  _updateRunRow() {
    this._syncSwap();
    super._updateRunRow();
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  /** @override */
  _takesCellSample() {
    return true;
  }

  /** Cells: the expression values; samples (pseudobulk): the matrix as stored, whatever the setting. @override */
  _valuesRead(options) {
    return this._genesValues(options) === 'stored' ? valuesOfSamples(this.dataLayer, this._matrixOf(options)) : super._valuesRead(options);
  }

  /** Of samples, two groups' whose matrix holds no counts: counts have their model's, and several groups a difference. @override */
  _foldChangeOf(options, transform) {
    const matrix = this._matrixOf(options);
    if (options.replicates !== '' && (options.compare === 'any' || options.compare === 'number' || this.dataLayer.matrixHoldsCounts(matrix) !== false)) return null;
    return this.dataLayer.foldChangeOf(options.foldChange, matrix, transform);
  }

  /** Left to Automatic, the counts across samples. @override */
  _matrixOf(options) {
    return this.dataLayer.matrixToRead(options.matrix, options.replicates === '' ? 'mapped' : 'counts');
  }

  /** Its genes: a run reads every gene it tests (about the matrix's). @override */
  _getRunUnits() {
    return Math.max(1, this.dataLayer.state?.varData?.fields?.length ?? 1);
  }

  /** @override */
  _runComputes(options) {
    return options.replicates === '' ? `cells, ${options.method}` : `samples, ${options.sampleTest}`;
  }

  /** Samples are each donor's counts summed: never of a part of its cells. @override */
  _answersOnSample(options) {
    return options.replicates === '';
  }

  async _runAnalysisImpl(asked, requestId, job, cells) {
    const { sample } = cells;
    const options = { ...asked, matrix: this._matrixOf(asked) };
    const { groups: every, responses = null, reason } = this._resolveGroups(options, cells);
    if (reason !== undefined) throw runRefusal('analysis-run-blocked', { reason });
    // A first pass: each group's cells in the sample.
    const groups = sample === null ? every : every.map(group => ({ ...group, cells: sample.cells(group.cells) }));
    const helper = this._helperController();
    const geneList = await helper.genesToTest(options, this._getTitle(), cells.inputs);
    const across = options.replicates !== '';
    // Cells: tested in a test's values (counts normalized and log1p, `DataLayer.testTransformOf`); samples: their raw
    // counts summed.
    const transform = across ? RAW_VALUES : this.dataLayer.testTransformOf(options.matrix, cells.inputs.transform);
    const run = {
      held: cells.inputs.transform,
      geneList,
      correction: options.correction,
      foldChange: this.dataLayer.foldChangeOf(options.foldChange, options.matrix, transform),
      matrix: options.matrix,
      minCells: options.minCells,
      within: this._scopeOf(options, cells),
      job,
      isCurrent: () => this._isCurrentAnalysisRequest(requestId),
      registerInvalidationCleanup: cleanup => this._registerAnalysisInvalidationCleanup(requestId, cleanup)
    };
    const full = across ? await this._runAcrossSamples(options, groups, responses, run, cells)
      : await this.multiVariableAnalysis.differentialExpression({
        ...run,
        groupA: groups[0],
        groupB: groups[1],
        compared: this._comparedField(options),
        method: options.method,
        pConvention: options.method === 'wilcox' ? options.pConvention : DEFAULT_P_CONVENTION,
        donors: await this.dataLayer.readDonorsOfGroups(groups.map(group => group.cells), { sample: await this.dataLayer.geneCellsOf(options.matrix), signal: job?.signal ?? null, inputs: cells.inputs }),
      });
    if (full === null || !this._isCurrentAnalysisRequest(requestId)) return null;
    // Which categories each side is, whose names its own is made of (`shared/result-names.js`); null: a page, or the rest.
    if (full.summary.question === 'groups') full.summary.sides = groups.map(({ categories = null }) => categories);
    // What makes the p-values doubtful goes to the notification center once
    // per run; the result's line keeps it behind its (i).
    if (sample === null) {
      for (const caution of this._cautionsOf(full)) {
        if (caution.tone === 'warning') this._notifications.info(caution.value, { category: 'analysis' });
      }
    }
    return this._buildResult(full, options);
  }

  /**
   * The run across samples, with what it reads of the cells beside the
   * groups. Each sample's library size is its cells' stored totals of the
   * matrix summed, when the file has them (never a pass over the genes: null
   * sums each sample's counts over the genes fit, edgeR's default).
   * @private
   */
  async _runAcrossSamples(options, groups, responses, run, cells) {
    const { fields, reason } = this._samplesOf(options, cells);
    if (reason !== undefined) throw runRefusal('analysis-run-blocked', { reason });
    const signal = run.job?.signal ?? null;
    const cellTotals = this.dataLayer.matrixHoldsCounts(options.matrix) ? await this.dataLayer.storedCellTotals({ matrix: options.matrix, signal }) : null;
    return this.multiVariableAnalysis.differentialAcrossSamples({
      ...run,
      ...this._asked(options),
      groups,
      responses,
      compared: options.compare === 'number' ? null : this._comparedField(options),
      number: fields.number,
      covariates: fields.covariates,
      categories: fields.categories,
      replicates: {
        ...fields.replicates,
        minCellsPerSample: options.minCellsPerSample,
        filterByExpression: options.filterByExpression,
        mayShare: await this.dataLayer.readFieldsSamplesMayShare(options.replicates, { signal, inputs: cells.inputs }),
      },
      cellTotals,
    });
  }

  // ===========================================================================
  // What is shown of a result: every category, or one comparison
  // ===========================================================================

  /** The parts of a run of several comparisons, in the order the legends list their categories and their groups now. @private */
  _partsListed(full, parts = partsOf(full)) {
    return partsListed(parts, part => part, { within: full.byCategory?.field ?? null, compared: full.summary.compared }, (field, names) => this.dataLayer.placesOf(field, names));
  }

  /**
   * What is shown of a run of several comparisons: the category and the group
   * opened, each null for every one, and for one of another run. One group
   * over a reference is the one comparison there is, with the p-values of any
   * difference between the two: it is open whatever was chosen.
   * @returns {import('../../stats/differential-parts.js').PartKey}
   */
  _openedIn(full) {
    const { byCategory, categories } = full;
    const { group, comparison } = this._opened;
    const others = comparedWith(full);
    return {
      category: byCategory !== undefined && categories.some(({ name }) => name === group) ? group : null,
      group: others.length === 1 ? others[0] : others.length > 1 && (comparison === ANY_DIFFERENCE || others.includes(comparison)) ? comparison : null,
    };
  }

  /** The parts of a run that are shown: those of what is opened, every one of what is not. @private */
  _partsShown(full) {
    const { category, group } = this._openedIn(full);
    const parts = group === ANY_DIFFERENCE ? testsOfAny(full) : partsOf(full);
    return this._partsListed(full, parts.filter(part => (category === null || part.category === category) && (group === null || part.group === group)));
  }

  /**
   * The comparison shown: a run's own, or the opened one of several; null
   * while several are, or one that was not tested.
   * @returns {{results: Object[], summary: Object, metadata: Object}|null}
   */
  _comparisonShown(full) {
    if (full.results !== undefined) return full;
    const key = this._openedIn(full);
    if (partOf(full, key) === null) return null;
    const kept = this._openedComparison;
    if (kept?.full !== full || kept.key.category !== key.category || kept.key.group !== key.group) {
      this._openedComparison = { full, key, comparison: comparisonOf(full, key) };
    }
    return this._openedComparison.comparison;
  }

  /** How many genes of a comparison pass the shown cutoffs, by the side of their change. */
  _shownCounts({ results, summary }, options = this._options) {
    return countShown(results, summary, options);
  }

  /**
   * The parts shown of a run of several comparisons as the shown cutoffs count
   * them: why one was not tested, its samples by group where they were
   * counted, its genes, and the strongest that passes. `name` says which it
   * is among those shown: what they have in common is in the title.
   * @returns {Array<{name: string, category: string|null, comparison: string|null, key: import('../../stats/differential-parts.js').PartKey,
   *   refused: string|null, samples: Array<{used: number, of: number}>, tested: number, up: number, down: number, strongest: string|null}>}
   */
  _countedParts(full, options = this._options) {
    const opened = this._openedIn(full);
    return this._partsShown(full).map(({ category, group, refusal, summary, table }) => {
      const comparison = full.reference === undefined ? null : group === ANY_DIFFERENCE ? 'any difference' : group;
      const varying = [...(opened.category === null ? [category] : []), ...(opened.group === null ? [comparison] : [])].filter(name => name !== null);
      const part = {
        name: varying.length > 0 ? varying.join(' · ') : [category, comparison].filter(name => name !== null).join(' · '),
        category, comparison, key: { category, group: full.reference === undefined ? null : group },
      };
      if (table === null) {
        const counted = refusal.code === 'samples-few-samples' ? refusal.facts.groups.map(({ samples }) => ({ used: samples, of: samples })) : [];
        return { ...part, refused: refusalSentence(refusal.code, refusal.facts), samples: counted, tested: 0, up: 0, down: 0, strongest: null };
      }
      const { strongest, ...counts } = countOfTable(table, summary, options);
      return { ...part, refused: null, samples: samplesReadOf(summary.replicates), ...counts, strongest: strongest === null ? null : full.genes[strongest] };
    });
  }

  /**
   * The genes a person names, as the plot's rows name them: every gene of a
   * name that several have, each as it is shown. A name of no one gene of the
   * plot goes on as it is typed: the plot says which it does not draw.
   */
  _genesNamed(text, results) {
    const asked = parseGeneText(text);
    if (asked.length === 0) return [];
    const { resolved, unmatched, ambiguous, shared } = resolveGenes(asked, createGeneIndex(results.map(row => row.gene), geneIdentities(this.dataLayer.state?.varData)));
    return [...new Set([...resolved, ...shared.flatMap(({ genes }) => genes), ...unmatched, ...ambiguous.map(({ requested }) => requested)])];
  }

  /** The drawn result: the volcano of the comparison shown, over the genes passing the % filter, or how many genes each of several has. */
  _buildResult(full, options) {
    const shown = this._comparisonShown(full);
    const forecast = options.forecast ? this._forecastOf(shown, options, { curve: true }) : null;
    const results = shown === null ? [] : options.minPct > 0 ? shown.results.filter(row => percentExpressing(row) >= options.minPct) : shown.results;
    const drawn = shown === null
      ? {
          plotType: 'differential-counts',
          data: { summary: this._commonShown(full), rows: this._countedParts(full, options) },
          options: {}
        }
      : forecast !== null ? { plotType: 'donor-forecast', data: { forecast, asked: this._forecastAsked(options) }, options: {} } : {
          plotType: 'volcanoplot',
          data: { ...shown, results },
          options: {
            pValueThreshold: options.maxAdjP,
            foldChangeThreshold: shown.summary.number === null ? options.minLog2FC : 0,
            useAdjustedPValue: true,
            labelTopN: options.labels,
            highlightGenes: this._genesNamed(options.labelGenes, results),
            xLimit: options.foldChangeLimit
          }
        };
    return { type: 'differential', full, ...drawn, title: 'Differential expression', subtitle: this._subtitleOf(full, this._openedIn(full), shown) };
  }

  /**
   * What a result is of, with the comparisons of a category and of a group opened (each null: every one), `shown` where that is one:
   * "T cell: Salmonella over Control", "Each condition over Control, in each cell_type". @private
   */
  _subtitleOf(full, { category, group }, shown) {
    const compared = comparisonTitleOf(full, shown, group);
    if (category !== null) return `${category}: ${compared}`;
    return full.byCategory === undefined ? compared : `${compared}, in each ${full.byCategory.field}`;
  }

  /** What the shown comparisons of a run share: the summary of one that was tested. @private */
  _commonShown(full) {
    return this._partsShown(full).find(({ table }) => table !== null)?.summary ?? commonOfParts(full);
  }

  /** The run as it is shown: of any difference alone in each category, that of a run without a reference. @private */
  _runShown(full, { group } = this._openedIn(full)) {
    if (group !== ANY_DIFFERENCE) return full;
    const { reference: _reference, ...run } = full;
    return run;
  }

  /** @override */
  _resultHeldAt() {
    return 'full';
  }

  /** What is opened is open still. @override */
  _followInView(before, after) {
    const listsOf = ({ categories = [], against = categories[0]?.against ?? [] }) => ({ group: categories, comparison: against });
    const [were, are] = [listsOf(before), listsOf(after)];
    this._opened = /** @type {typeof this._opened} */ (Object.fromEntries(Object.entries(this._opened).map(([key, opened]) => {
      const at = were[key].findIndex(({ name }) => name === opened);
      return [key, at === -1 ? opened : are[key][at].name];
    })));
  }

  _rebuildForDisplay(options) {
    const full = this._lastResult?.full;
    return full ? this._buildResult(full, options) : null;
  }

  /** What a forecast is asked: the change to find, and the p it is found below. @private */
  _forecastAsked({ forecastChange, forecastP }) {
    return { change: forecastChange, threshold: forecastP };
  }

  /** What a comparison says more samples would find (`stats/donor-forecast.js`), or null where it cannot. @private */
  _forecastOf(shown, options, how) {
    return shown !== null && forecastsDonors(shown.summary) ? forecastDonors(shown, this._forecastAsked(options), how) : null;
  }

  /** The same in a sentence, as a list of one or none. @private */
  _forecastSaid(shown, options = this._requireOptions()) {
    const forecast = this._forecastOf(shown, options, { curve: false });
    return forecast === null ? [] : [forecastWords(forecast, this._forecastAsked(options))];
  }

  // ===========================================================================
  // Result view
  // ===========================================================================

  async _showResult(result, requestId) {
    const { full } = result;
    // The plot's place first: made anew, it empties what the result stands in.
    this._previewHostFor(this._plotContainerIdBase);
    this._offerParts(full);
    const rendered = await this._renderPreviewPlot({
      result,
      requestId,
      containerId: this._plotContainerIdBase,
      expandable: true
    });
    if (rendered !== null && this._isCurrentAnalysisRequest(requestId)) this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /** A press on a comparison's bars opens it. @override */
  _marksOf(result, plotType) {
    if (plotType !== 'differential-counts') return null;
    return plot => {
      if (typeof plot?.on !== 'function') return null;
      const press = event => {
        const row = result.data.rows[event?.points?.[0]?.customdata];
        if (row !== undefined && this._lastResult?.full === result.full) this._choose(viewOf(row.key));
      };
      plot.on('plotly_click', press);
      return () => plot.removeListener?.('plotly_click', press);
    };
  }

  /**
   * What can be opened of a run of several comparisons, a list a view key: with a reference and several others, each
   * one's comparison with it and the test of any difference among them all; by category, those with a test. @private
   */
  _partsOffered(full) {
    const { byCategory, reference } = full;
    const tested = this._partsListed(full).filter(({ table }) => table !== null);
    const names = key => [...new Set(tested.map(part => part[key]))];
    const several = comparedWith(full).length > 1;
    return [
      ...(!several ? [] : [{
        key: 'comparison', label: 'Show', of: `Comparison with ${reference} shown`,
        choices: [{ name: null, label: 'Every comparison' }, ...names('group').map(name => ({ name, label: overReference(name, reference) })), { name: ANY_DIFFERENCE, label: 'Any difference' }],
      }]),
      ...(byCategory === undefined ? [] : [{
        key: 'group', label: several ? 'Within' : 'Show', of: `Category of ${byCategory.field} shown`,
        choices: [{ name: null, label: 'Every category' }, ...names('category').map(name => ({ name, label: name }))],
      }]),
    ];
  }

  /** The selects over the plot of a run of several comparisons: every one, or one of those tested. @private */
  _offerParts(full) {
    const kept = this._pickers;
    if (full.results !== undefined) {
      kept?.rows.forEach(({ row }) => row.remove());
      this._pickers = null;
      return;
    }
    const offered = this._partsOffered(full);
    const said = JSON.stringify(offered);
    let pickers = kept?.full === full && kept.said === said && kept.rows.every(({ row }) => row.isConnected) ? kept : null;
    if (pickers === null) {
      kept?.rows.forEach(({ row }) => row.remove());
      const rows = offered.map(({ key, label, of, choices }) => {
        const select = createSelect({
          name: `differential-${key}`,
          options: choices.map((choice, at) => ({ value: String(at), label: choice.label })),
          onChange: value => this._choose({ [key]: choices[Number(value)].name })
        });
        const row = createField({ label, control: select, className: 'de-shown' });
        select.setAttribute('aria-label', of);
        return { key, choices, row, select };
      });
      this._resultContainer.prepend(...rows.map(({ row }) => row));
      pickers = { full, said, rows };
      this._pickers = pickers;
    }
    const opened = viewOf(this._openedIn(full));
    for (const { key, choices, select } of pickers.rows) select.value = String(Math.max(0, choices.findIndex(({ name }) => name === opened[key])));
  }

  /** Show one comparison's own result, or every one, as a person chose it: a step. @private */
  _choose(view) {
    const changed = Object.fromEntries(Object.entries(view).filter(([key, name]) => name !== this._opened[key]));
    if (Object.keys(changed).length === 0) return;
    this._recordPersonChange('view', { view: changed });
    this._followView(changed);
  }

  /** Show one comparison's own result, or every one. @private */
  _followView(view) {
    this._opened = { ...this._opened, ...view };
    const full = this._lastResult?.full;
    if (full !== undefined && full.results === undefined) this._trackInteractiveTask(this._redrawForDisplay(), `${this._getTitle()} display`);
  }

  /**
   * What a result's cells or samples hold that its p-values take for
   * granted: cells of several donors tested as so many observations, donors
   * with several samples, groups of very different depth, two responses
   * compared by few donors (`stats/replicate-words.js`); and what its change
   * is, where it may not be the fold change asked for (`changeCaution`). Of a run by category, the depths of every
   * category it tested.
   * @param {{summary: Object, categories?: Object[]}} result - A comparison, or a run by category
   * @returns {import('../../stats/replicate-words.js').ReplicateCaution[]}
   */
  _cautionsOf({ summary, categories = null }) {
    const { replicates, question } = summary;
    const names = groupNames(summary);
    const compare = {
      label: DE_OPTIONS.entry('replicates').label, leastPairs: LEAST_SAMPLES,
      options: (field, paired, without = []) => ({
        replicates: field, ...(paired && question !== 'responses' ? { paired: true } : {}),
        ...(without.length === 0 ? {} : { adjustFor: replicates.asked.filter(name => !without.includes(name)) }),
      }),
    };
    if (replicates === null) {
      const caution = cellsOfDonorsCaution(summary.donors, { names, compare });
      return [caution, changeCaution(summary)].filter(said => said !== null);
    }
    // A run by category holds the samples of each.
    const tested = categories === null ? [replicates] : categories.flatMap(({ table, summary: { replicates: held } }) => (table === null ? [] : [held]));
    const fits = categories === null ? [{ depths: replicates.model.medianLibrarySizes, category: null }]
      : categories.flatMap(({ name, table, summary: { replicates: held } }) => (table === null ? [] : [{ depths: held.model.medianLibrarySizes, category: name }]));
    return [
      sharedDonorCaution(replicates.sharedDonors, { ...compare, samples: replicates.field, mostGroups: Infinity, paired: replicates.paired, pairsItself: question === 'responses' }),
      question === 'number' || question === 'responses' ? null : unusedPairsCaution(tested.map(({ paired, samplesInBoth, samples }) => ({ paired, inBoth: samplesInBoth, samples })), {
        field: replicates.field, label: DE_OPTIONS.entry('paired').label, leastPairs: compare.leastPairs, options: { paired: true },
      }),
      question === 'number' ? null : unequalDepthCaution(fits, { names, test: replicates.test, options: { sampleTest: 'quasi-likelihood' } }),
      question === 'responses' ? fewDonorsCaution(replicates) : null,
      categories === null ? leftUnpairedCaution(replicates, { label: DE_OPTIONS.entry('keepUnpaired').label, options: { keepUnpaired: true }, number: summary.number }) : null,
      changeCaution(summary),
    ].filter(caution => caution !== null);
  }

  /**
   * What the result line says of a differential expression result: what was
   * compared, in words of a known length that fit the narrowest panel (the
   * groups' cells or samples, or how many categories were tested); behind its
   * (i), what was compared, the cautions (a group with fewer cells than the
   * minimum, samples that are not what the test takes them for: `_cautionsOf`)
   * with the options that answer them, and what the test left out, each with why. The test, the matrix and the values are the Expand
   * view's table (`_renderModalStats`).
   * @param {Object} result
   * @returns {import('../components/result-line.js').ResultSay}
   */
  _resultSay({ full }) {
    const shown = this._comparisonShown(full);
    const { summary } = shown ?? full;
    const { replicates } = summary;
    const run = this._runShown(full);
    const { reference } = run;
    const { category } = this._openedIn(full);
    const facts = [
      ...(full.byCategory === undefined ? [] : [{ label: 'Category', value: `${category ?? 'Each'} of ${full.byCategory.field}, tested by itself.` }]),
      { label: 'Compared', value: `${upperFirst(comparedWords(summary, undefined, shown === null ? reference : null))}.` },
      ...(shown === null ? this._anyDifferenceFacts(run) : (replicates?.beside ?? []).length === 0 ? [] : [{ label: 'In one model with', value: `${formatNames(replicates.beside)}.` }]),
      ...(reference === undefined || (full.byCategory === undefined && comparedWith(full).length === 1) ? [] : [{ label: 'Adjusted p', value: 'Corrected within each comparison.' }]),
      ...(summary.question === 'responses' ? [{ label: 'Donors', value: donorsSaid(replicates) }] : []),
      ...(replicates === null || replicates.asked.length === 0 ? [] : [{ label: 'Adjusted for', value: `${(replicates.adjusted ?? replicates.asked).join(', ')}.` }]),
    ];
    if (summary.lowN.length > 0) {
      facts.push({ label: 'Low n', value: `Fewer than ${formatCountOf(summary.minCells, 'cell')}: ${summary.lowN.join(', ')}. The test runs all the same, and its p-values are less certain.`, tone: 'warning' });
    }
    const cautions = this._cautionsOf(shown ?? full);
    const said = this._cautionsSay(cautions);
    const chance = this._chanceOf(run);
    if (chance !== null) facts.push({ label: 'By chance', value: chance.sentence });
    // A run by category holds its samples and their model a category.
    if (summary.question === 'number' && replicates.paired) facts.push({ label: 'Rates', value: `${upperFirst(takenAlikeWords(summary.number, replicates.field))}.` });
    facts.push(...said.facts, ...(shown === null ? this._untestedFacts(full) : []), ...(replicates?.model === undefined ? [] : this._leftOutFacts(summary, cautions)));
    facts.push(...this._forecastSaid(shown).map(value => ({ label: ENOUGH_DONORS, value })));
    return {
      text: shown === null ? this._partsLine(full)
        : this._comparisonLine(shown, replicates === null ? [`${formatCount(summary.groupASize)} vs ${formatCountOf(summary.groupBSize, 'cell')}`] : samplesComparedLines(summary)),
      facts,
      actions: [...said.actions, { label: 'Pathways in Enrichment', onClick: () => this._trackInteractiveTask(this._openEnrichment(full), 'Open Enrichment') }],
    };
  }

  /** What one comparison found, then what it read (`reads`, the fullest first): the genes past the cutoffs shown, as the volcano counts them. @private */
  _comparisonLine(shown, reads) {
    const { up, down } = this._shownCounts(shown);
    const found = formatCountOf(up + down, 'significant gene');
    return [...reads.flatMap(read => [`${found} · ${read}`, `${formatCount(up + down)} significant · ${read}`]), found];
  }

  /** What several comparisons found, then what was not tested, in the words the result's line has room for. @private */
  _partsLine(full) {
    const parts = this._countedParts(full);
    const tested = parts.filter(({ refused }) => refused === null);
    const of = count => countedParts(this._runShown(full), count);
    if (tested.length === 0) return `None of ${of(parts.length)} tested`;
    const found = formatCount(tested.filter(({ up, down }) => up + down > 0).length);
    const left = parts.length === tested.length ? '' : ` · ${formatCount(parts.length - tested.length)} not tested`;
    const line = `${found} of ${of(tested.length)} with significant genes`;
    return [`${line}${left}`, `${found} of ${of(tested.length)} differ${left}`, `${found} of ${of(tested.length)} differ`];
  }

  /** Go on to what the genes of the result have in common: Enrichment, set to read it, by a method that can where they go neither up nor down. @private */
  _openEnrichment(full) {
    return this.comparisonModule.openAnalysis('enrichment', { set: { source: 'differential', ...(isDirected(full) ? {} : { method: 'ora' }) } });
  }

  /** What the one test of any difference among the groups says beside each one's comparison, of a run over every cell. @private */
  _anyDifferenceFacts({ reference, byCategory, table }) {
    if (reference === undefined || byCategory !== undefined) return [];
    const { up, tested } = countOfTable(table, { question: 'any', number: null }, this._options);
    return [{ label: 'Any difference', value: `${formatCountOf(up, 'gene')} of ${formatCount(tested)} differ among the groups, in one test of them all.` }];
  }

  /** What many comparisons with one reference show by chance (`shared/many-comparisons.js`), or null. @private */
  _chanceOf({ reference, against, categories }) {
    return reference === undefined ? null : chanceOfMany((against ?? categories[0].against).length);
  }

  /** The parts shown without some of their samples, and those a run did not test, by the reason, and what to do of it: said of the first where its numbers differ from one to the next. @private */
  _untestedFacts(full) {
    const unread = this._unreadWords(full);
    const reasons = new Map();
    for (const { name, refused } of this._countedParts(full)) {
      if (refused === null) continue;
      const why = firstSentence(refused);
      if (!reasons.has(why)) reasons.set(why, { names: [], said: new Set() });
      reasons.get(why).names.push(name);
      reasons.get(why).said.add(refused.slice(why.length).trim());
    }
    return [...(unread === null ? [] : [{ label: 'Not read', value: unread, tone: 'warning' }]), ...(reasons.size === 0 ? [] : [{
      label: 'Not tested',
      value: [...reasons].map(([why, { names, said: [first, ...others] }]) =>
        `${why.replace(/\.$/, '')}: ${formatNames(names)}. ${others.length === 0 ? '' : `Of ${names[0]}: `}${first}`.trim()).join(' '),
    }])];
  }

  /** The samples what is shown is without because genes were read for too few of their cells, a sentence, or how many categories are; null where it has every one. @private */
  _unreadWords(full, listed, { shown, opened: { category } } = { shown: this._comparisonShown(full), opened: this._openedIn(full) }) {
    if (shown !== null) return samplesUnreadWords(shown.summary, listed);
    if (category === null) return runUnreadWords(full, listed);
    const { table, summary } = testsOfAny(full).find(test => test.category === category);
    return table === null ? null : samplesUnreadWords(summary, listed);
  }

  /** What a test across samples left out: samples genes were not read for, fields, samples, and samples of a gene. @private */
  _leftOutFacts(summary, cautions) {
    const { replicates, question } = summary;
    const unread = samplesUnreadWords(summary);
    const few = `fewer than ${formatCountOf(replicates.minCellsPerSample, 'cell')}`;
    const small = replicates.smallSamples.reduce((sum, count) => sum + count, 0);
    const names = groupNames(summary);
    const bySide = names.length === 0 ? '' : `${names.flatMap((name, group) => (replicates.smallSamples[group] === 0 ? [] : [`${formatCount(replicates.smallSamples[group])} of ${name}`])).join(', ')}; `;
    // Along a number each sample is its cells at one value.
    const [of, there] = names.length > 0 ? [' of a group', ' of that group'] : replicates.paired ? [` of one ${summary.number}`, ' there'] : ['', ''];
    const unmeasured = replicates.genesWithUnmeasuredSamples;
    return [
      ...(unread === null ? [] : [{ label: 'Not read', value: `${unread} The test is without them.`, tone: 'warning' }]),
      ...leftOutWords(summary, { unpaired: !cautions.some(({ label }) => label === LEFT_UNPAIRED) }).map(words => ({ label: 'Left out', value: `${upperFirst(words)}.` })),
      ...(small === 0 ? [] : [{
        label: `${formatCount(small)} small ${countNoun(small, 'sample')} left out`,
        value: `Samples of ${replicates.field} with ${few}${of} are left out${there} (${bySide}${formatCountOf(replicates.cellsInSmallSamples, 'cell')}): their values are mostly noise, and every sample weighs the same.`,
      }]),
      ...(unmeasured === 0 ? [] : [{
        label: `${formatCountOf(unmeasured, 'gene')} with fewer samples`,
        value: `For ${formatCountOf(unmeasured, 'gene')}, some samples of ${replicates.field} have ${few} with a value (cells without one were not measured: NaN), so those samples are left out of that gene's test. Each gene's samples tested are ${question === 'groups' ? 'n_a and n_b' : 'n'} in the CSV.`,
      }]),
    ];
  }

  _renderModalStats(container) {
    const full = this._lastResult?.full;
    if (!full) {
      container.replaceChildren();
      return;
    }
    const shown = this._comparisonShown(full);
    const rows = shown === null ? statisticsOfRun(this._runShown(full), this._options)
      : [
          ...(full.byCategory === undefined ? [] : [[full.byCategory.field, this._openedIn(full).category]]),
          ...statisticsOf(shown.summary, { counts: this._shownCounts(shown), cutoffs: this._options }),
          ...this._forecastSaid(shown).map(words => [ENOUGH_DONORS, words])
        ];
    container.replaceChildren(createFactList(rows.map(([label, value]) => ({ label, value }))));
  }

  _renderModalAnnotations(container) {
    const full = this._lastResult?.full;
    if (!full) {
      container.replaceChildren();
      return;
    }
    const shown = this._comparisonShown(full);
    if (shown === null) this._renderPartTable(container, full);
    else this._renderGeneTable(container, shown);
    const chance = this._chanceOf(this._runShown(full));
    if (chance === null) return;
    const said = document.createElement('p');
    said.className = 'analysis-modal-said';
    said.textContent = chance.sentence;
    container.prepend(said);
  }

  /** Every comparison shown, its samples, how many genes each has and its strongest, or why it was not tested. @private */
  _renderPartTable(container, full) {
    const { byCategory, reference } = full;
    const opened = this._openedIn(full);
    const common = this._commonShown(full);
    const { question } = common;
    const { up, down } = changeWords(common);
    /** A number of a comparison tested. */
    const samplesOf = ({ samples }) => (samples.length === 0 ? NO_VALUE : samplesCounted(samples, question === 'groups' ? ' vs ' : ', '));
    const count = (key, title) => ({ key, title, number: row => (row.refused === null ? row[key] : NaN), text: formatCount });
    // What is opened names every row alike: the title says it. The last name opens its row.
    const names = [
      ...(byCategory === undefined ? [] : [{ key: 'category', title: byCategory.field, opened: opened.category }]),
      ...(reference === undefined ? [] : [{ key: 'comparison', title: `Over ${reference}`, opened: opened.group }]),
    ].filter(({ opened: name }, at, every) => name === null || every.every(({ opened: other }) => other !== null)).map(({ key, title }, at, shown) => ({
      key, title, words: row => row[key], ...(at === shown.length - 1 ? { cell: row => this._partCell(row, row[key]) } : {}),
    }));
    container.replaceChildren(createResultTable({
      label: reference === undefined ? `Categories of ${byCategory.field}` : `Comparisons with ${reference}`,
      columns: [
        ...names,
        count('up', up), ...(down === null ? [] : [count('down', down)]),
        { key: 'strongest', title: 'Strongest', words: row => row.strongest ?? NO_VALUE, cell: row => (row.strongest === null ? NO_VALUE : this._createGeneButton(row.strongest)) },
        { key: 'samples', title: 'Samples', words: samplesOf },
        count('tested', 'Tested'),
      ],
      rows: this._countedParts(full),
    }).element);
  }

  /** A comparison by its name, which opens it; one not tested, with why in a few words under it, the whole its tooltip. @private */
  _partCell({ key, refused, name: whole }, name) {
    if (refused === null) {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'analysis-gene-link';
      open.textContent = name;
      open.title = `Show the genes of ${whole}`;
      open.addEventListener('click', () => this._choose(viewOf(key)));
      return open;
    }
    const said = document.createElement('span');
    const why = document.createElement('span');
    why.className = 'data-table-why';
    why.textContent = firstSentence(refused).replace(/\.$/, '');
    why.title = refused;
    said.append(name, why);
    return said;
  }

  /** The genes past the cutoffs, by the side of their change, strongest first. @private */
  _renderGeneTable(container, { results, summary }) {
    const options = this._options;
    const sideOf = row => sideShown({ adjustedP: row.adjustedPValue, change: row.log2FoldChange, percent: percentExpressing(row) }, summary, options);
    container.replaceChildren(createResultTable({
      label: 'Significant genes',
      columns: [{ key: 'gene', title: 'Gene', words: row => row.gene, cell: row => this._createGeneButton(row.gene) }, ...geneColumns(summary)],
      rows: results.filter(row => sideOf(row) !== null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)),
      tone: sideOf,
      empty: `No genes pass the filters (${significanceWords(summary, options)}).`,
    }).element);
  }

  /** Every gene of the run, whatever is shown of it, in scanpy's column names (`differential-table.js`). */
  async tableFile() {
    const full = this._lastResult?.full;
    if (!full) return null;
    // Genes by identifier, the shown name beside it.
    const { idOf } = geneIdentities(this.dataLayer.state?.varData);
    return { name: this._fileNameOf({ ...this._lastResult, subtitle: this._subtitleOf(full, { category: null, group: null }, null) }), csv: await finishStepsInSlices(differentialCSVSteps(full, idOf, parts => this._partsListed(full, parts))) };
  }

  /** Whether a gene of the result, or of a run now where there is none, goes up or down (Enrichment ranks by one). */
  hasDirection() {
    const full = this._lastResult?.full;
    if (full && !this.runGivesAnother()) return isDirected(full);
    const { question, reference } = this._asked(this._optionsTaken());
    return question !== 'any' || reference;
  }

  /** Every gene of the comparison, or of each of several (Enrichment ranks them). @override */
  testedGenes() {
    const full = this._lastResult?.full;
    return full ? { analysis: 'differential', result: full, options: this._resultInputs?.options ?? this._requireOptions(), matrix: full.summary.matrix } : null;
  }

  // ===========================================================================
  // Sessions
  // ===========================================================================

  /**
   * What an agent reads of the result (`describeResult`): the genes most up
   * in group A, then the most up in group B (top `top` each); those that rise
   * and those that fall with a number; the strongest of any difference; or,
   * of a run of several comparisons with none opened, a row a comparison.
   * @override
   */
  _resultTable(result, top, { withheld }) {
    const { full } = result;
    const shown = this._comparisonShown(full);
    const about = rows => this._resultAbout(full, shown, rows, withheld);
    if (shown === null) return this._partRows(full, about);
    const { question, groups, replicates } = shown.summary;
    const isOverReference = replicates?.beside !== undefined;
    const change = changeNamesOf(shown.summary).row;
    // An endless score (of cells or samples that do not vary) is the strongest there is; a gene not tested has none.
    const ranked = shown.results.filter(row => !Number.isNaN(row.score ?? NaN));
    // The fold itself stands beside its log2; a difference and a ratio of the means as stored are no fold change.
    const isFold = change === 'log2_fold_change';
    const changes = isFold ? [change, 'fold_change'] : [change];
    const numbers = row => [row.score, row.log2FoldChange, ...(isFold ? [foldOfLog2(row.log2FoldChange)] : []), row.adjustedPValue].map(jsonNumber);
    if (question === 'any') {
      const named = place => groups[place]?.name ?? null;
      const rows = ranked.slice(0, top).map(row => [row.gene, ...numbers(row), jsonNumber(row.pct), named(row.highest), named(row.lowest)]);
      return {
        columns: ['gene', 'f_statistic', ...changes, 'p_adjusted', 'percent_expressing', 'highest_in', 'lowest_in'], rows, total: ranked.length,
        about: about(`the ${formatCountOf(top, 'gene')} that differ most surely among the groups; ${change}: highest_in less lowest_in`),
      };
    }
    ranked.sort((a, b) => (a.score === b.score ? 0 : b.score - a.score));
    const up = ranked.slice(0, top).filter(row => row.score > 0);
    const down = ranked.slice(-top).reverse().filter(row => row.score < 0);
    if (question === 'number') {
      const row = (entry, direction) => [direction, entry.gene, ...numbers(entry), jsonNumber(entry.pct)];
      return {
        columns: ['direction', 'gene', 'score', ...changes, 'p_adjusted', 'percent_expressing'],
        rows: [...up.map(entry => row(entry, 'rises')), ...down.map(entry => row(entry, 'falls'))], total: ranked.length,
        about: about(`the top ${formatCountOf(top, 'gene')} by score that rise with ${shown.summary.number}, then the top ${formatCount(top)} that fall: top counts each direction`),
      };
    }
    if (question === 'responses') {
      const { responses } = shown.summary;
      const row = (entry, category) => [category, entry.gene, ...numbers(entry), jsonNumber(entry.changeFirst), jsonNumber(entry.changeSecond), jsonNumber(entry.pct)];
      return {
        columns: ['change_higher_in', 'gene', 'score', change, 'p_adjusted', ...changesIn(responses).map(([name]) => name), 'percent_expressing'],
        rows: [...up.map(entry => row(entry, responses.categories[0])), ...down.map(entry => row(entry, responses.categories[1]))], total: ranked.length,
        about: about(`the top ${formatCountOf(top, 'gene')} by score whose change is higher in ${responses.categories[0]}, then the top ${formatCount(top)} higher in ${responses.categories[1]}: top counts each`),
      };
    }
    const row = (entry, direction) => [
      direction, entry.gene, ...numbers(entry), ...(isOverReference ? [jsonNumber(entry.adjustedPValueOfAny)] : []), jsonNumber(entry.pctA), jsonNumber(entry.pctB), jsonNumber(entry.auroc),
    ];
    return {
      columns: ['higher_in', 'gene', 'score', ...changes, 'p_adjusted', ...(isOverReference ? ['p_adjusted_any'] : []), 'percent_a', 'percent_b', 'auroc'],
      rows: [...up.map(entry => row(entry, 'A')), ...down.map(entry => row(entry, 'B'))],
      total: ranked.length,
      // `top` counts each direction, not the rows' total: the wording says so.
      about: about(`the top ${formatCountOf(top, 'gene')} by score up in A, then the top ${formatCount(top)} up in B: top counts each direction${isOverReference ? '; p_adjusted_any: of any difference among all the groups' : ''}`),
    };
  }

  /** Named genes in the comparison, or in every one tested of a run of several, whichever is opened. @override */
  _namedTable({ full }, genes, { withheld }) {
    const listed = this._partsListed(full);
    const { columns, rows } = namedGenesTable(full, genes, listed);
    const untested = listed.filter(({ table }) => table === null);
    const every = full.results !== undefined ? '' : `, in every ${full.reference === undefined ? 'category' : 'comparison'} tested`;
    return {
      columns, rows, total: rows.length,
      about: {
        ...this._resultAbout(full, full.results === undefined ? null : full, `each gene named${every}; one with not_tested_because has no test there, which is not "no change"`, withheld, EVERY_PART),
        ...(untested.length === 0 ? {} : { nothing_tested_in: untested.map(({ category, group, refusal }) => ({ name: partName({ category, group }), because: refusalSentence(refusal.code, refusal.facts) })) }),
      },
    };
  }

  /** @override */
  _matrixOfResult() {
    return this._lastResult?.full.summary.matrix ?? null;
  }

  /** @private */
  _partRows(full, about) {
    const { question } = this._commonShown(full);
    const any = question === 'any';
    const which = [...(full.byCategory === undefined ? [] : ['category']), ...(full.reference === undefined ? [] : ['comparison'])];
    const rows = this._countedParts(full).map(({ refused, samples, tested, up, down, strongest, ...part }) => [
      ...which.map(key => part[key]), samples.length === 0 ? null : samplesCounted(samples, question === 'groups' ? ' vs ' : ', '), refused === null ? tested : null,
      ...(refused === null ? any ? [up] : [up, down] : any ? [null] : [null, null]), strongest, refused,
    ]);
    return {
      columns: [...which, 'samples', 'genes_tested', ...(any ? ['significant'] : ['significant_up', 'significant_down']), 'strongest_gene', 'not_tested_because'],
      rows, total: rows.length,
      about: about(full.reference === undefined
        ? 'a category a row, all of them; named genes in every category: this read with genes; one category\'s top genes: analysis.view.set with group, then this read again; every gene of every category: the CSV'
        : `a comparison with ${full.reference} a row${any ? ', here the one test of any difference among the groups' : ''}; named genes in every comparison: this read with genes; one's top genes: analysis.view.set with ${full.byCategory === undefined ? '' : 'group (the category) and '}comparison (the group; "" for any difference among them all), then this read again; every gene of every comparison: the CSV`),
    };
  }

  /** @override */
  _runWords({ full: { summary, reference, byCategory, categories } }) {
    const over = byCategory === undefined ? formatCountOf(summary.genesTested, 'gene') : 'each category\'s genes';
    return [
      `${comparedWords(summary, PLAIN_QUOTE, reference)}${byCategory === undefined ? '' : `, within each of ${formatCountOf(categories.length, 'category', 'categories')} of ${PLAIN_QUOTE(byCategory.field)}`}`,
      `${testWords(summary, reference)}, ${CORRECTION_LABELS[summary.correction]} ${reference === undefined ? `over ${over}` : 'within each comparison'}; a gene counts as changed at ${significanceWords(summary, this._options)}`,
      `${summary.matrixLabel}${byCategory === undefined ? `: ${valuesWords(summary, { withheld: true })}` : ''}`,
      ...changeTaken(summary.foldChange),
    ].join('; ');
  }

  /** What to cite for the shown result: the papers of the test across its samples. */
  resultCitation() {
    const full = this._lastResult?.full ?? null;
    return full === null ? null : papersOfComparison(full);
  }

  /**
   * How the result was tested, as its expanded view's header and Statistics
   * say it: what was compared with its cells and samples, the test, the
   * correction, the matrix (counts said so) and its values, and how many
   * genes pass the shown cutoffs, so the rows alone need no guess at the
   * groups' sizes or at the values being raw counts.
   */
  _resultAbout(full, shown, rows, withheld, opened = this._openedIn(full)) {
    const { summary } = shown ?? full;
    const { category, group } = opened;
    const run = this._runShown(full, opened);
    const chance = this._chanceOf(run);
    const unread = this._unreadWords(full, names => names.join(', '), { shown, opened });
    return {
      ...(full.byCategory === undefined ? {} : { category: category === null ? `every category of ${full.byCategory.field}` : `${category} (${full.byCategory.field})` }),
      ...(full.reference === undefined ? {} : {
        comparison: group === null ? `every group over ${full.reference}` : group === ANY_DIFFERENCE ? 'any difference among the groups' : overReference(group, full.reference),
      }),
      ...aboutComparison(summary, { counts: shown === null ? null : this._shownCounts(shown), cutoffs: this._options, withheld, run: shown === null ? run : null }),
      ...(shown !== null || unread === null ? {} : { samples_not_read: `${unread} ${READ_MORE}, then run again.` }),
      ...(chance === null ? {} : { by_chance: chance.sentence }),
      ...Object.fromEntries(this._forecastSaid(shown).map(words => ['enough_donors', words])),
      rows: shown === null || summary.replicates === null ? rows : `${rows}; percents are of the cells of the samples each gene was tested on`,
    };
  }

  /** @override */
  _keptParts() {
    return ['full'];
  }

  _exportResult() {
    const full = this._lastResult?.full;
    if (!full) return null;
    const { tuning: _tuning, ...metadata } = full.metadata;
    return createResultEnvelope('differential', { ...full, metadata });
  }

  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    const full = restoredResultPayload(envelope, 'differential');
    await requireDatasetGenes(
      this.dataLayer, full.results === undefined ? full.genes : full.results.map(row => row?.gene), 'The differential expression result', full.summary.matrix
    );
    await this._restoreAnalysisResult(this._buildResult(full, this._requireOptions()), envelope.provenance);
  }

  /** Which comparison's own result is shown, by its names. @override */
  _exportViewState() {
    return { ...this._opened };
  }

  /** @override */
  _importViewState(view) {
    const isName = value => value === null || typeof value === 'string';
    if (Object.keys(view).sort().join() !== 'comparison,group' || !isName(view.group) || !isName(view.comparison)) {
      throw new TypeError('Differential expression view must hold exactly its group and its comparison, each a name or null');
    }
    this._opened = { group: view.group, comparison: view.comparison };
  }

  /** @override */
  _viewParams() {
    return { ...this._opened };
  }

  /** @override */
  _prepareViewParams(rest) {
    this._refuseOtherViews(rest, ['group', 'comparison']);
    const full = this._lastResult?.full ?? null;
    const { byCategory, reference } = full ?? {};
    const names = this._resultInputs?.provenance?.names;
    /** What each key opens in this result: its field's groups there, and how a run has them. */
    const lists = {
      group: { field: byCategory?.field, there: byCategory === undefined ? null : full.categories.map(({ name }) => name), noun: 'category', plural: 'categories', needs: 'several categories: run it with within: "each", then name the category to show' },
      comparison: { field: full?.summary.compared, there: reference === undefined ? null : comparedWith(full), noun: 'comparison', plural: 'comparisons', needs: 'comparisons with a reference: run it with compare: "any" and a reference, then name the group to show' },
    };
    const view = Object.fromEntries(Object.entries(rest).map(([key, asked]) => {
      const { field, there } = lists[key];
      return [key, typeof asked !== 'string' || there === null || asked === '' ? asked : nameInResult(names, field, there, asked)];
    }));
    const changed = Object.entries(view).filter(([key, name]) => name !== this._opened[key]);
    if (changed.length === 0) return () => false;
    for (const [key, name] of changed) {
      const { there, noun, plural, needs } = lists[key];
      if (name === null) continue;
      if (there === null) throw namedError(RangeError, 'analysis-no-result', `Differential expression has no result of ${needs}.`);
      if (key === 'comparison' && name === ANY_DIFFERENCE) continue;
      if (!there.includes(name)) {
        throw namedError(RangeError, `differential-${noun}-unknown`, `There is no ${noun} ${quoteName(name)} in the differential expression result; its ${plural} are ${listNames(there)}.`, this._groupMissing(name, GROUPS_LISTED_BY.differential[key]));
      }
    }
    this._requireTested(full, { ...this._opened, ...view });
    return () => {
      this._followView(view);
      return true;
    };
  }

  /** Throw where nothing of what a view would show was tested: a comparison by itself, or every one of a category or a group. @private */
  _requireTested(full, { group: category, comparison: group }) {
    const parts = (group === ANY_DIFFERENCE ? testsOfAny(full) : partsOf(full)).filter(part => (category === null || part.category === category) && (group === null || part.group === group));
    if (parts.length === 0 || parts.some(({ table }) => table !== null)) return;
    const [{ refusal }] = parts;
    const name = [category, group].filter(part => part !== null && part !== ANY_DIFFERENCE).join(' · ');
    throw namedError(RangeError, 'differential-part-untested', `${quoteName(name)} was not tested. ${refusalSentence(refusal.code, refusal.facts)}`);
  }

  destroy() {
    const helper = this._helper;
    this._helper = null;
    if (helper !== null) this._registerFormDestroyTask(helper.close());
    return super.destroy();
  }
}

/**
 * Factory function to create the DE analysis UI
 * @param {Object} options
 * @returns {DEAnalysisUI}
 */
export function createDEAnalysisUI(options) {
  const ui = new DEAnalysisUI(options);
  ui.init(options.container);
  return ui;
}

