/**
 * FormBasedAnalysisUI - the one form mechanism of every analysis with
 * options: those with a Run button, and Communication, which draws a result
 * Compute keeps and has none (`_hasRun`).
 *
 * The form is drawn from the analysis's options schema
 * (`options/option-schema.js`, `ui/components/render-options-form.js`): its
 * essentials, then "More options" in collapsed groups, then the Run row (one
 * muted line saying why Run is disabled, when it is, and the Run button;
 * nothing under it). The options are one validated record
 * (`this._options`); sessions save `{options, view}`, and the highlight
 * pages chosen where it compares any (`selectedPages`). Typing
 * never runs anything. An option change re-applies a display option to the
 * shown result, or marks the result stale (dimmed, its line saying "Out of
 * date") until the next run. A result records what it was computed on, by
 * content (`shared/result-provenance.js`: the dataset, the open cells, the
 * genes read for, the data mapping, the pages' cells, the visible cells for
 * an analysis of them, the computed arrays it read, the deciding settings),
 * and by what code (`data/kept/result-code.js`). It is stale when what it was
 * computed on differs from the page now: another set of open cells (Apply in
 * place, a progressive opening's step), genes read for more cells, a
 * mapping change, a change of its pages' cells, a clustering computed again
 * and, for an analysis of the visible cells, a filter; and when a method
 * behind it is another version of Cellucid's (`app/compute/other-version.js`).
 * A stale result is never passed on as current: a session (and the history)
 * keeps it with its provenance, so it comes back stale; it is not
 * published to the derived results a notebook reads (its scores and gene
 * sets are withdrawn while it is stale). Its files (CSV, PNG, SVG, PDF, GMT) are
 * refused, saying why, where the page differs, which a file could not say;
 * one of another version is written as it was made, and a notice says so,
 * with the file itself where its format has a place for it.
 *
 * Subclasses implement:
 * - static getRequirements() - { minPages, maxPages, description }
 * - _getTitle()
 * - _getOptionsSchema() - the analysis's schema
 * - _runAnalysisImpl(options, requestId, job, cells, again) - the result
 *   `{ data, ... }`, or null when superseded. Which cells the view shows and
 *   which a page has it reads of `cells`, held as Run was pressed
 *   (`shared/held-cells.js`). `cells.sample` is null (every one of them)
 *   unless the analysis takes a first pass (`_takesCellSample`): then it is
 *   the first pass's cells (`shared/progressive-cells.js`), and the analysis
 *   runs exactly as it would on every cell, on each group's cells among them
 * - _showResult(result, requestId) - render the completed result
 *
 * Subclasses may implement:
 * - _getOptionsContext() - what the data offers the schema (default {})
 * - _renderFormLead(wrapper) - controls above the options (a page selector)
 * - _hasRun() - false where nothing is run: the Run row then holds its line alone
 * - _getRunNoun() - Run's accessible name is "Run <noun>"
 * - _getRunBlocker(options) - why Run is disabled, or null
 * - _comparedPages(options) - the highlight pages a run compares
 * - _groupsListed(entry, options), _readGroupsListed(entry, options) - the
 *   groups an option that names some lists, where they are not the
 *   categories of a field, and their reading
 * - _isDisplayOption(key) / _rebuildForDisplay(options) - options that
 *   re-render the shown result without recomputing it
 * - _exportViewState() / _importViewState(view) - what the result shows, saved
 *   as the settings' `view`
 * - _getOutcome(), _getClassName(), and the _renderModal* methods
 * - _figureOf(result, size) - the drawing of a shown result at a size (the
 *   expanded view's, a picture's), when it is not `figureOf`'s
 * - _runComputes(options) - what a run computes, where the options choose it
 * - _answersOnSample(options) - false when a sample of the cells answers another question
 * - _takesCellSample() - true when `_runAnalysisImpl` narrows its cells to
 *   `cells.sample`: a run then answers first on a uniform sample of the open cells
 *   when that pays (measured), and refines in place to every open cell
 * - _knownResult(options, requestId, job, cells) - the result of the run on every
 *   open cell when it is kept (a cache), drawn at once without a first pass
 *
 * @module analysis-types/base/form-based-analysis
 */

import { BaseAnalysisUI, PARTS_MISSING_FACT } from '../../base-analysis-ui.js';
import { cautionsOf } from '../../../shared/result-facts.js';
import { openCellFacts } from '../../../shared/open-cell-choice.js';
import { headOf } from '../../../shared/result-head.js';
import { createButton, createDetailedStatusLine, createStatusLine } from '../../../../ui/components/controls.js';
import { createRunLine } from '../../../../ui/components/run-line.js';
import { createCellsLine } from '../../components/cells-line.js';
import { REFUSED_VALUE_LINE, renderOptionsForm } from '../../components/render-options-form.js';
import { READING_NAMES_LINE } from '../../../../ui/components/common-names-lookup.js';
import { analysisModeNamed, analysisModeOfOptions } from '../../../options/analysis-modes.js';
import { COMPARED_ANALYSES } from '../../../options/compare-options.js';
import { resultShown, resultsIn, withAnother } from '../../../compare/held-comparisons.js';
import { scopeOptionOf, takesVisibleCells } from '../../../options/cells-option.js';
import { parseGeneText } from '../../../../../data/gene-sets/gene-set-files.js';
import { BUILT_IN_GENE_SETS, createGeneIndex, geneIdentities, notebookGeneSets, resolveGenes } from '../../../shared/gene-sets.js';
import { shownGenes } from '../../../../actions/genes-named.js';
import { targetSumWords, transformShortWords, transformWords, valuesNote } from '../../../../../data/expression-words.js';
import { transformKey } from '../../../../../data/expression-transform.js';
import { PLACES, placePath } from '../../../../../words/place-names.js';
import { choicesOf, reconcileChoices, sameOptionValue, subsetOptions } from '../../../options/option-schema.js';
import { AUTOMATIC_CELLS, cellScopeParts, pageNamedBy } from '../../../shared/cell-scope.js';
import { goneSentence, goneWords, groupsNamed, groupsOfField, pagesListed } from '../../../options/named-groups.js';
import { columnsAmong, followed, followedProvenance, labelNow, namesShown, renames } from '../../../options/followed-names.js';
import { ONLY_HIGHLY_VARIABLE } from '../../../options/marker-options.js';
import { createGroupsHeld, requireGroupsOf } from '../../../shared/groups-held.js';
import { looksMoved } from '../../../../utils/category-state.js';
import { createPagesNamed } from '../../../data/pages-named.js';
import {
  clearPlotOptions,
  closeModal,
  offerPanes,
  renderPlotOptions
} from '../../components/index.js';
import {
  applyFormControlAccessibility
} from '../../components/control-accessibility.js';
import { sameJson } from '../../../../utils/same-json.js';
import { expandPagesWithDerived, selectablePageIdSet } from '../../../shared/page-derivation-utils.js';
import { loadPlotly } from '../../../plots/plotly-loader.js';
import { PlotRegistry, requirePlotOptions } from '../../../shared/plot-registry-utils.js';
import { isPlotName, withoutPlotNames } from '../../../shared/plot-name-options.js';
import { createPlotPanel } from '../../components/plot-panel.js';
import { answerForFile, createFileRow, notSavedYet } from '../../components/press-answer.js';
import { createPlotRoom, previewRoom } from '../../components/plot-room.js';
import { untilDrawnOrWaiting } from '../../../shared/plot-render-slot.js';
import { isPlainRecord, requireExactKeys } from '../../../../../utils/exact-record.js';
import { sameValue } from '../../../../state/domains/same-value.js';
import { PLAIN_QUOTE, listNames, namedError, plainSentence, quoteName } from '../../../../actions/targets/names.js';
import { analysisCostKind, getAnalysisCostModel, runProgressively } from '../../../shared/progressive-cells.js';
import { formatCount, formatCountOf } from '../../../../../utils/format-units.js';
import { firstSentence } from '../../../../../utils/sentences.js';
import { lowerFirst } from '../../../../../utils/text-case.js';
import { oneModalityText, otherModalityOf } from '../../../../utils/other-modality.js';
import { refusalSentence } from '../../../shared/run-refusals.js';
import { cellsSteady } from '../../../../../data/open-cells-work.js';
import { ContractError, combineErrors, failureDetails, joinFailure, markReported, sayFailure, settleQuietly } from '../../../../../utils/errors.js';
import { createResultEnvelope, isLeftOutResult } from '../../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../../shared/analysis-result-checks.js';
import { followedResult, renamedWords } from '../../../shared/result-names.js';
import { changeAhead } from '../../../stats/differential-words.js';
import { organismOfDataset } from '../../../shared/library-options.js';
import { awaitWithSignal, cancel, cancelled, isCancellation, onAbort, throwIfAborted } from '../../../../../utils/abort.js';
import {
  captureProvenance,
  describePages,
  namesOfPages,
  requireProvenance,
  staleReasons
} from '../../../shared/result-provenance.js';
import { otherVersionOf } from '../../../../compute/other-version.js';
import { codesTogether, partsMissingIn, resultCode } from '../../../../../data/kept/result-code.js';
import { matrixRef } from '../../../../../data/anndata/element-slots.js';
import { ANALYSIS_MODES } from '../../../options/analysis-modes.js';
import { cellsCounted, cellsCountedRead, cellsLines, cellsOfResult, cellsTaken, noCellWords, resultCellsApart, visibleCellsNow, visibleTaken } from '../../../shared/cells-taken.js';
import { holdCells } from '../../../shared/held-cells.js';
import { cellsToCount } from '../field-groups.js';

/** How the options are held until they run: one a run needs (`required`) may be left unchosen (`_neededReason`). */
const DRAFT = Object.freeze({ draft: true });

/**
 * What a run is of, held from its press (`FormBasedAnalysisUI.takeRun`).
 * @typedef {Object} TakenRun
 * @property {Object} form - The options as the form had them
 * @property {Object} options - The options a run takes of them
 * @property {Object|null} makes - The provenance of the result it makes again
 * @property {import('../../../shared/held-cells.js').HeldCells} held
 * @property {{pages: import('../../../shared/result-provenance.js').DescribedPage[], visible: import('../../../shared/cells-taken.js').CellSet|null}} cellsSaid
 * @property {object} names - What the pages were called
 * @property {object|null} cells - The open cells
 * @property {number} openCells - How many of them a first pass samples
 * @property {Array<import('../../../../compute/results.js').ReadArray & {key: string|null}>} readFrom
 * @property {Promise<Object>} computedOn - Its result's provenance
 *
 * A run computed and not in the analysis yet (`computeRun`).
 * @typedef {Object} ComputedRun
 * @property {TakenRun} taken
 * @property {number} requestId
 * @property {import('../../../../jobs/cancellable-job.js').CancellableJob} job
 * @property {{shown: any}} progress
 * @property {Object} result
 * @property {Object} provenance
 */

/** The look of a plot in a saved view (`_plotLook`): what the plot is of, and the options a person or an agent changed on it. */
function requirePlotLook(plot) {
  requireExactKeys(plot, ['options', 'plotType', 'subtitle', 'title'], 'Form-based analysis view plot');
  const { plotType, title, subtitle, options } = plot;
  if (typeof plotType !== 'string' || [title, subtitle].some(words => words !== null && typeof words !== 'string') || !isPlainRecord(options)) {
    throw new ContractError('analysis-form-view', 'Form-based analysis view plot must be { plotType: string, title: string|null, subtitle: string|null, options: object }');
  }
}


/** What a result's plot is of, in words: its title and subtitle, null for none. */
const titleOf = result => result.title ?? null;
const subtitleOf = result => result.subtitle ?? null;

/**
 * The drawing of a shown result: its plot type over its data, with its plot
 * options. What the preview, the expanded view and a picture draw of every
 * analysis that does not draw otherwise (`_figureOf`).
 *
 * @param {{plotType: string, data: unknown, options?: Object}} result - A shown result (`_lastResult`)
 * @returns {import('../../../plots/plot-picture.js').FigureDrawing}
 */
export function figureOf(result) {
  return { plotType: result.plotType, pageData: result.data, options: result.options ?? {} };
}

/** An element's box, in CSS px: the size a plot drawn in it is laid out at. */
function sizeOf(element) {
  return { width: element.clientWidth, height: element.clientHeight };
}

async function throwAfterModalCleanup(owner, modal, primaryError, context) {
  if (owner._modal === modal) owner._modal = null;
  try {
    await closeModal(modal);
  } catch (cleanupError) {
    throw new AggregateError(
      [primaryError, cleanupError],
      `${context} failed and modal teardown also failed`
    );
  }
  throw primaryError;
}

/** The genes the value of an option lists by name (a gene set, a list typed or pasted), or null for an option that lists none. */
function genesListed(entry, value) {
  if (entry.kind === 'gene-sets' && value !== null && value !== undefined) return [value].flat().flatMap(set => set.genes);
  return entry.genes === true && typeof value === 'string' ? parseGeneText(value) : null;
}

/**
 * Abstract base class for form-based analysis UIs
 * @extends BaseAnalysisUI
 * @abstract
 */
export class FormBasedAnalysisUI extends BaseAnalysisUI {
  /**
   * @param {Object} options
   * @param {Object} options.comparisonModule - Reference to main comparison module
   * @param {Object} options.dataLayer - Enhanced data layer
   * @param {Object} [options.multiVariableAnalysis] - Multi-variable analysis module
   * @param {Function} [options.onResultChange] - Callback when results change
   */
  constructor(options) {
    super(options);

    this.multiVariableAnalysis = options.multiVariableAnalysis;
    this.onResultChange = options.onResultChange;

    // UI containers (form-specific)
    this._formContainer = null;
    this._resultContainer = null;
    /** The element the preview is drawn in (`_previewHostFor`). */
    this._previewPlotHost = null;

    /**
     * The result's plot: its preview, its expanded view and their exports
     * (`ui/components/plot-panel.js`). `_modal` is the expanded view while it is
     * open, from its opening to the start of its close.
     */
    this._modal = null;
    this._plotPanel = this._createPlotPanel();
    /** Keep the preview and the expanded view as high as their plot needs. */
    this._previewRoom = createPlotRoom();
    this._formDestroyTasks = new Set();
    this._destroyPromise = null;
    this._requestedPlotOptions = null;
    /** The display options' own form schema, made once (`_displayOptionsSchema`). */
    this._displaySchema = undefined;
    /** The display options' form in the expanded view, and the options column it stands in. */
    this._displayForm = /** @type {{container: HTMLElement, form: ReturnType<typeof renderOptionsForm>}|null} */ (null);

    // Bind methods
    this._openExpandedView = this._openExpandedView.bind(this);
    this._handlePlotOptionChange = this._handlePlotOptionChange.bind(this);

    // Prevent overlapping re-renders on rapid option changes
    this._optionRenderRevision = 0;

    /** @type {Object|null} The validated options record (the schema's). */
    this._options = null;
    /** The groups the options name, held to those there are (`shared/groups-held.js`). */
    this._groups = this._holdGroups();
    /** The fields whose categories are read because an option names some of them: the read, or null once it failed. @type {Map<string, Promise<void>|null>} */
    this._categoryReads = new Map();
    /** What of its options form is open, while it is not drawn and as it is drawn. @type {import('../../../options/form-folds.js').FormFolds} */
    this._folds = { more: false, groups: [] };
    /** @type {ReturnType<typeof renderOptionsForm>|null} */
    this._optionsForm = null;
    /**
     * The shown result's inputs: `options`, the options it is drawn with
     * (display options follow the form), and `provenance`, what it was
     * computed on (`shared/result-provenance.js`).
     */
    this._resultInputs = null;
    /** Whether the shown result is to be drawn again once the run under way has ended (`_redrawForDisplay`). */
    this._redrawOwed = false;
    /**
     * The record of a result a shared session left out
     * (`importLeftOutResult`), given back by `exportResult` until the
     * analysis has a result again or loses it; null otherwise.
     */
    this._leftOutResult = null;
    /**
     * The shown result's session envelope, made once a result and plot
     * options (`exportResult`): `{result, options, envelope}`, or null.
     */
    this._exportedResult = null;
    /**
     * The look of a plot put back before its result (`importSettings`), as `_plotLook` says it: the result put back
     * or run next has it; null otherwise.
     * @type {{plotType: string, title: string|null, subtitle: string|null, options: Record<string, unknown>}|null}
     */
    this._keptLook = null;
    /** A result on screen that its run still writes on (`_showProvisional`): not kept, saved or exported; else null. */
    this._provisional = null;
    /** The result whose plot stands in the panel, or null: not the current one while that waits for a place (`_draw`). */
    this._drawnResult = null;
    /**
     * The latest drawing: whose it is, whom its plot tells that it has no place, and whether it waits for one.
     * @type {{requestId: number|{display: number}, onWaiting: () => void, waits: boolean}|null}
     */
    this._drawing = null;
    /** Whether the shown result's derived results were withdrawn as stale. */
    this._publishedStale = false;
    /** Whether a run now gives another result than the one shown, as last checked (`runGivesAnother`). */
    this._runGivesAnother = false;
    /** Stops hearing the computed data's changes (`_watchComputed`), once heard. @type {(() => void)|null} */
    this._stopComputedWatch = null;
    /** The open cells what the analysis keeps of the data describes (`_onOpenCellsChanged`). */
    this._cellsSeen = this._openCells();
    /** Highlight changes heard (a key of what the analysis keeps of the groups). */
    this._highlightRevision = 0;
    /**
     * The revision of the visible cells (`visibleCellsNow`) the form was
     * last brought up to date for: the input of an analysis scoped to
     * "Visible cells" (`cells-option.js` `takesVisibleCells`), which moves only when the
     * set of visible cells does, not on every visibility pass (a recolor
     * runs one).
     */
    this._seenVisibleRevision = null;
    /** Which cells a run took when the form last looked (`_syncCellsTaken`): a choice stands for others as cells are hidden. */
    this._cellsTakenSeen = undefined;
    /** How many cells of the pages compared there are (`data/pages-named.js`), made on first use. @type {((pageIds: string[]) => import('../../../shared/cells-taken.js').NamedCells|null)|null} */
    this._pagesNamed = null;
    /** The latest staleness check (`_updateStale`): only its answer is shown. */
    this._staleCheck = 0;
    /** Changes recorded while another mode was shown (`noteHiddenChange`). */
    this._missedInputChange = false;
    /** Display redraws: the latest one's token is current. */
    this._displayRevision = 0;
    /** How the legends showed the fields of the shown result as it was drawn (`DataLayer.looksOf`); null once it is called by other names. @type {Map<string, any>|null} */
    this._drawnLooks = new Map();
    this._runRow = null;
    /** What the panel says of its run (`_sayRun`). @type {import('../../../../jobs/job-watch.js').RunningSaid|import('../../../../jobs/job-watch.js').EndedSaid|null} */
    this._runSaid = null;
    /** What stops a run the person started whose steps run first, from the press until it ends (`_pressRun`). @type {AbortController|null} */
    this._stepsRun = null;

    /** The gene loader last asked for highly variable genes, its answer, and the read of it while it is not there yet. @type {{loader: any, marked: boolean, read: Promise<void>|null}} */
    this._highlyVariable = { loader: null, marked: false, read: null };
    // Genes read for more of the open cells (Genes read for): a result
    // that read genes for fewer is stale (`getChanges`), as is one of the
    // values before genes were read again (`otherVersion`), and once they are
    // read, what the form counts on those cells (a marker run's groups) and
    // what Run says of it follow.
    const geneSampleState = this.dataLayer?.state ?? null;
    let genesReadFor = geneSampleState?.getGeneSample?.()?.cells ?? null;
    const onGeneSample = () => {
      if (this._isDestroyed) return;
      this._updateStale();
      const cells = geneSampleState.getGeneSample?.()?.cells ?? null;
      if (cells === genesReadFor || geneSampleState.getGeneSampleGrowth?.() != null) return;
      genesReadFor = cells;
      this._refreshOptionsContext();
    };
    const unsubscribe = typeof geneSampleState?.on === 'function' ? geneSampleState.on('gene-sample:changed', onGeneSample) : null;
    const stopGeneSample = typeof unsubscribe === 'function'
      ? unsubscribe
      : () => geneSampleState?.off?.('gene-sample:changed', onGeneSample);
    const unsubscribeGeneValues = typeof geneSampleState?.on === 'function' ? geneSampleState.on('gene-values:changed', onGeneSample) : null;
    // The expression values changed (Data mapping › Expression values): the
    // form's values line says the new ones, and a result of the old is stale.
    const onExpression = () => {
      if (this._isDestroyed) return;
      this._updateValuesLine();
      this._updateStale();
    };
    const unsubscribeExpression = typeof geneSampleState?.on === 'function' ? geneSampleState.on('expression:changed', onExpression) : null;
    // So do the values as the data mapping reads them now: logged, or as stored.
    const unsubscribeMapping = typeof geneSampleState?.on === 'function' ? geneSampleState.on('mapping:changed', onExpression) : null;
    // What the matrices hold is known now, or another set of them is there:
    // the matrices offered, what Automatic reads and how a test reads it follow.
    const onMatrices = () => {
      if (this._isDestroyed) return;
      this._refreshOptionsContext();
      onExpression();
    };
    const unsubscribeMatrices = typeof geneSampleState?.on === 'function' ? geneSampleState.on('mapping:choices-changed', onMatrices) : null;
    const onHighlyVariable = () => this._highlyVariableChanged();
    const unsubscribeHighlyVariable = typeof geneSampleState?.on === 'function' ? geneSampleState.on('highly-variable:changed', onHighlyVariable) : null;
    this._stopGeneSampleWatch = () => {
      stopGeneSample();
      if (typeof unsubscribeGeneValues === 'function') unsubscribeGeneValues();
      else geneSampleState?.off?.('gene-values:changed', onGeneSample);
      if (typeof unsubscribeExpression === 'function') unsubscribeExpression();
      else geneSampleState?.off?.('expression:changed', onExpression);
      if (typeof unsubscribeMapping === 'function') unsubscribeMapping();
      else geneSampleState?.off?.('mapping:changed', onExpression);
      if (typeof unsubscribeMatrices === 'function') unsubscribeMatrices();
      else geneSampleState?.off?.('mapping:choices-changed', onMatrices);
      if (typeof unsubscribeHighlyVariable === 'function') unsubscribeHighlyVariable();
      else geneSampleState?.off?.('highly-variable:changed', onHighlyVariable);
    };
    /** The form's read-only line of the values its genes are read in (`_valuesNote`). */
    this._valuesLine = null;
    // Note: _chosenPages, _lastResult, and _isLoading are inherited from BaseAnalysisUI
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  /**
   * The options schema of this analysis.
   * @abstract
   * @returns {ReturnType<import('../../../options/option-schema.js').defineOptions>}
   */
  _getOptionsSchema() {
    throw Object.assign(new Error('_getOptionsSchema() must be implemented by subclass'), { code: 'analysis-form-not-implemented' });
  }

  /**
   * What the data offers the options (fields, groups, genes, pages).
   * @returns {Object}
   */
  _getOptionsContext() {
    return {};
  }

  /**
   * What the options are judged against: what the data offers
   * (`_getOptionsContext`), whether the open dataset holds a stored array
   * an option names (`holdsArray`, `option-schema.js` `namesArrayGone`), the
   * categories one names that are gone (`shared/groups-held.js`), the organism
   * its genes look to be of (`geneOrganism`, for a library's list), the genes a
   * typed list is matched to (`shownGenes`), what a page
   * is called (`pageName`, by its id), what a gene set is made from (the
   * genes, where names no gene has are in the file, the markers shown, a
   * notebook's sets and Cellucid's own), and which cells Automatic stands for
   * now (`resolvedChoice`).
   * @returns {Object}
   * @protected
   */
  _contextNow() {
    const own = this._getOptionsContext();
    return {
      ...own,
      ...(own.groupsFor === undefined ? {} : { groupsFor: (entry, record) => this._groups.withEmpty(entry, record, own.groupsFor(entry, record)) }),
      groupsGone: (entry, record) => this._groups.gone(entry, record)?.names ?? [],
      groupsChosen: (entry, record) => this._groups.choose(entry, record),
      holdsArray: (slot, key) => this._datasetHolds(slot, key),
      geneOrganism: () => organismOfDataset(this.dataLayer.state?.varData),
      shownGenes: () => shownGenes(this.dataLayer.state),
      pageName: id => expandPagesWithDerived(this.dataLayer.getPages(), { includeRestOf: true }).find(page => page.id === id)?.name ?? id,
      getGenes: () => this._geneNames(),
      getGeneIdentities: () => geneIdentities(this.dataLayer.state?.varData),
      findGeneNames: (names, options) => this._findNamesElsewhere(names, options),
      ...(this._takesFeatures() ? {
        geneFeatures: {
          proteins: () => this.dataLayer.state?.measuresProteins?.() === true,
          list: () => this.dataLayer.state?.otherFeaturesRead?.() ?? [],
          read: () => this._readListedNames(this.getOptions().matrix),
          named: names => this._featuresNamed(names, this.getOptions().matrix),
        },
      } : {}),
      // Read without making the marker genes' analysis (a read makes no state).
      getMarkerSets: () => this.comparisonModule?.getUIManager?.()?.peekUI?.('genesPanel')?.getMarkerGeneSets?.() ?? null,
      getNotebookSets: () => notebookGeneSets(this.dataLayer.state),
      getBuiltInSets: () => BUILT_IN_GENE_SETS,
      resolvedChoice: entry => (entry.scope === true ? cellsTaken(AUTOMATIC_CELLS, this.dataLayer.state) : null),
    };
  }

  /** The page's fields of the cells, as what lists those of the samples asks for them (`fields-offered.js`). @protected */
  _pageFields() {
    return { state: this.dataLayer.state, fieldOf: key => this.dataLayer.obsFieldOf(key) };
  }

  /** Whether a list of genes may hold features of other modalities (`prot:CD3`), each drawn in values of its own. @protected */
  _takesFeatures() {
    return false;
  }

  /**
   * Those of `names` that no gene of the matrix read has and a feature of
   * another modality does, by the name that says which (`PDL1`:
   * `prot:PDL1`). Of the names already read (`_readListedNames`).
   *
   * @param {ReadonlyArray<string>} names
   * @param {string} [matrix] - The "Expression matrix" the genes are read from
   * @returns {Map<string, string>}
   * @protected
   */
  _featuresNamed(names, matrix) {
    const { state } = this.dataLayer;
    if ((state?.featureModalities?.() ?? []).length === 0 || state.otherFeaturesRead() === null) return new Map();
    const genes = this.dataLayer.geneIndexRead(matrix);
    if (genes === null) return new Map();
    const features = state.featuresAmong(resolveGenes([...names], genes).unmatched);
    return new Map(features.filter(({ asked, name }) => asked !== name).map(({ asked, name }) => [asked, name]));
  }

  /**
   * Options an action sets, with each gene named as its step records it, and
   * a sentence for each name taken for another; as they are, for an analysis
   * whose genes are of one modality (`_takesFeatures`).
   *
   * @param {Object} options - Those given
   * @param {{signal?: AbortSignal|null}} [how]
   * @returns {Promise<{options: Object, said: string[]}>}
   */
  async withFeaturesNamed(options, { signal = null } = {}) {
    if (!this._takesFeatures() || !Array.isArray(options.geneSets) || (this.dataLayer.state?.featureModalities?.() ?? []).length === 0) return { options, said: [] };
    await this.dataLayer.state.whenGenesListed();
    const matrix = options.matrix ?? this.getOptions().matrix;
    await this._readListedNames(matrix);
    throwIfAborted(signal);
    // A published set names genes: none of its names is taken for a protein's.
    const named = this._featuresNamed(options.geneSets.flatMap(({ genes, library }) => (library === undefined ? genes : [])), matrix);
    if (named.size === 0) return { options, said: [] };
    const read = this.dataLayer.resolveExpressionMatrix(matrix);
    return {
      options: { ...options, geneSets: options.geneSets.map(set => (set.library === undefined ? { ...set, genes: [...new Set(set.genes.map(gene => named.get(gene) ?? gene))] } : set)) },
      said: [...named].map(([asked, name]) => `No gene of ${read.read === null ? 'the mapped matrix' : read.label} is called ${quoteName(asked)}: ${quoteName(name)} was taken.`),
    };
  }

  /** The dataset's gene names. @protected */
  _geneNames() {
    return this.dataLayer.getAvailableVariables('gene_expression').map(({ key }) => key);
  }

  /**
   * Whether the open dataset holds the stored array of `slot` under `key`.
   * An analysis's options name columns of the cells (`obs`): one is held
   * while it is a field of either kind.
   * @param {string} slot
   * @param {string} key
   * @returns {boolean}
   * @protected
   */
  _datasetHolds(slot, key) {
    return slot !== 'obs' || this._hasField('categorical_obs', key) || this._hasField('continuous_obs', key);
  }

  /** The options record, created from the defaults on first use. */
  _requireOptions() {
    if (this._options === null) {
      this._options = this._getOptionsSchema().defaults(this._contextNow());
    }
    return this._options;
  }

  /**
   * The options as a run takes them now: which cells it is of as what the
   * form's choice of them stands for (`shared/cells-taken.js` `cellsTaken`:
   * the cells shown of it or every one), every other as the form holds it.
   * Whatever reads the data for the options reads these; a run is made and
   * recorded with these.
   *
   * @param {Object} [options] - The form's record
   * @param {Object|null} [made] - What a result was made with, for the options it is held against or made again
   *   with: a choice of the same part of the dataset is then of the cells that result took of it, shown or every one
   * @returns {Object}
   * @protected
   */
  _optionsTaken(options = this._requireOptions(), made = null) {
    const key = scopeOptionOf(this._getOptionsSchema(), options)?.key;
    if (key === undefined) return options;
    const asked = cellScopeParts(options[key]);
    if (asked.among !== null) return options;
    const before = cellScopeParts(made?.[key]);
    return { ...options, [key]: before.among !== null && before.named === asked.named ? made[key] : cellsTaken(options[key], this.dataLayer.state) };
  }

  /** The entry of the registry this analysis is, where it is one of it. @private */
  _mode() {
    return analysisModeOfOptions(this._getOptionsSchema());
  }

  /** @override */
  offersPages() {
    return this._mode()?.pages !== undefined;
  }

  /**
   * Whether the analysis compares the highlight pages chosen above its
   * options (`getSelectedPages`; `analysis-modes.js` `pages`): it is of their
   * cells, and its choice of cells says which of those. @protected
   */
  _comparesPages(options) {
    return this._mode()?.pages?.(options) === true;
  }

  /**
   * The part of the dataset the analysis is of (`shared/cells-taken.js`
   * `PartOf`): the cells of the pages it compares, or of the highlight page
   * its choice of cells names. An analysis whose choice names others too
   * says those.
   * @param {Object} options
   * @returns {import('../../../shared/cells-taken.js').NamedCells|null|undefined}
   * @protected
   */
  _cellsNamed(options) {
    const pageId = pageNamedBy(options[scopeOptionOf(this._getOptionsSchema(), options)?.key]);
    const pageIds = this._comparesPages(options) ? this.getSelectedPages() : pageId === null ? null : [pageId];
    if (pageIds === null) return undefined;
    this._pagesNamed ??= createPagesNamed(this.dataLayer);
    return this._pagesNamed(pageIds);
  }

  /**
   * Everything that says which part of the dataset the analysis is of: its
   * choice, without which of those cells it takes, or the pages it compares.
   * An analysis whose choice needs more settings to say it adds them.
   * @param {Object} options
   * @param {() => string[]} pages - The names of the pages chosen, or recorded with a result
   * @returns {unknown[]}
   * @protected
   */
  _partNamed(options, pages) {
    return this._comparesPages(options) ? pages() : [cellScopeParts(options[scopeOptionOf(this._getOptionsSchema(), options)?.key]).named];
  }

  /**
   * The highlight pages a run of these options compares, by their ids; none
   * where its groups are a field's. What it reads of them it reads of
   * `_cellsNow`, and its result is out of date once one of them changes.
   * @param {Object} options
   * @returns {string[]}
   * @protected
   */
  _comparedPages(options) {
    return this._comparesPages(options) ? this.getSelectedPages() : [];
  }

  /** @override */
  pagesCompared() {
    return this._comparedPages(this._requireOptions());
  }

  /**
   * What a run of these options (`_optionsTaken`) is of, as the page has it
   * now: the highlight pages, those compared, then the one whose cells its
   * Cells or Within names; and the cells the view shows, where it takes those.
   * @param {Object} options
   * @returns {{pageIds: string[], visible: import('../../../shared/cells-taken.js').VisibleCells|null}}
   * @private
   */
  _cellSources(options) {
    const schema = this._getOptionsSchema();
    const page = pageNamedBy(options[scopeOptionOf(schema, options)?.key]);
    return {
      pageIds: [...this._comparedPages(options), ...(page === null ? [] : [page])],
      visible: takesVisibleCells(schema, options) ? visibleCellsNow(this.dataLayer?.state ?? null) : null,
    };
  }

  /**
   * The cells an analysis of these options (`_optionsTaken`) is of, held as
   * the page has them now (`shared/held-cells.js`): a run's as Run is
   * pressed, and what the form reads of the groups before it.
   * @param {Object} options
   * @param {import('../../../shared/held-cells.js').Inputs} [inputs] - What a run holds of what it reads of them (`_inputsHeld`)
   * @returns {import('../../../shared/held-cells.js').HeldCells}
   * @protected
   */
  _cellsNow(options, inputs = undefined) {
    return holdCells(this.dataLayer, { ...this._cellSources(options), inputs });
  }

  /**
   * What a run of these options reads of its cells, held as it is now
   * (`DataLayer.holdInputs`).
   * @param {Object} options
   * @param {AbortSignal|null} signal
   * @returns {import('../../../shared/held-cells.js').Inputs}
   * @protected
   */
  _inputsHeld(options, signal) {
    return this.dataLayer.holdInputs({ fields: columnsAmong(this._arraysRead(options)), highlyVariable: options.onlyGenes === ONLY_HIGHLY_VARIABLE, signal });
  }

  /**
   * The same cells, for the form to count the groups it lists on (`field-groups.js`).
   * @param {Object} options - As a run takes them (`_optionsTaken`)
   * @returns {import('../field-groups.js').CellsToCount|null}
   * @protected
   */
  _cellsToCount(options) {
    return cellsToCount(options[scopeOptionOf(this._getOptionsSchema(), options)?.key] ?? 'all', this._cellsNow(options));
  }

  /** Whether the page whose cells these options are of was deleted: there is nothing to read of it, and Run says so. @protected */
  _pageGone(options) {
    const entry = scopeOptionOf(this._getOptionsSchema(), options);
    return entry !== null && this._groups.gone(entry, options) !== null;
  }

  /**
   * The same cells as a result says it was computed on them
   * (`shared/result-provenance.js`): the pages, and the visible cells it
   * takes, those of the part it is of (`visibleTaken`).
   * @private
   */
  _cellsSaid(options) {
    const state = this.dataLayer?.state ?? null;
    const schema = this._getOptionsSchema();
    return {
      pages: describePages(state, this._cellSources(options).pageIds),
      visible: takesVisibleCells(schema, options) ? visibleTaken(options[scopeOptionOf(schema, options).key], state, () => this._cellsNamed(options)) : null,
    };
  }

  /**
   * How many open cells the option that says which cells the analysis is of
   * takes, and of how many it names; null where it has none that applies, or
   * where that is not known yet.
   * @param {Object} options
   * @returns {import('../../../shared/cells-taken.js').CellCount|null}
   * @protected
   */
  _cellsCounted(options) {
    const entry = scopeOptionOf(this._getOptionsSchema(), options);
    return entry === null || this._pageGone(options) ? null : cellsCounted(options[entry.key], this.dataLayer.state, () => this._cellsNamed(options));
  }

  /**
   * How many cells a run would take, against the open ones ("10,084 of
   * 11,769 cells") or those of the page or categories it names; none where it
   * takes every one and none is hidden; and, where genes are read for fewer,
   * how many of them those are (`shared/cells-taken.js` `cellsLines`): the
   * line above Run, in full and in fewer words.
   * @returns {string[]}
   */
  cellsLines() {
    const options = this._requireOptions();
    const entry = scopeOptionOf(this._getOptionsSchema(), options);
    const sample = entry === null ? null : this._geneCells(options);
    return cellsLines(this._cellsCounted(options), this.dataLayer.state,
      sample === null ? null : cellsCountedRead(options[entry.key], this.dataLayer.state, () => this._cellsNamed(options), sample));
  }

  /**
   * The open cells genes are read for, where a run of these options reads
   * genes and not every open cell's: such a run takes no other cell
   * (`shared/gene-sample-cells.js`). Null otherwise, and while it is not
   * known: the form is drawn again once it is.
   * @param {Object} options
   * @returns {{cells: number, of: number}|null}
   * @protected
   */
  _geneCells(options) {
    if (this._genesValues(options) === null) return null;
    return this.dataLayer.geneCellsNow(this._matrixOf(options), () => { if (!this._isDestroyed) this._refreshOptionsContext(); }) ?? null;
  }

  /** The line above Run in full, as an agent reads it of a run before it starts one; null where there is none. */
  cellsWords() {
    return this.cellsLines()[0] ?? null;
  }

  /**
   * Replace the options (a preset, some options set by an action): validated
   * by the schema, shown in the form.
   * @param {Object} options
   * @param {readonly string[]} given - The options the caller set,
   *   the only ones held to what the data offers (the rest stay as they
   *   are: a field option the dataset lost refuses no other option), to the
   *   categories a field has too; what follows an option set here and was not
   *   set with it follows (`withFollowers`: a category of a field returns to
   *   its default)
   * @protected
   */
  _setOptions(options, given) {
    const schema = this._getOptionsSchema();
    const context = this._contextNow();
    const next = schema.normalize(this._groups.settled(options, this._options, given, context), context, given, DRAFT);
    this._options = next;
    for (const key of given) this._groups.choose(schema.entry(key), next);
    this._optionsForm?.setValue(next);
    this._handleOptionsChanged(null);
  }

  /** The options that name pages, set to what the pages now leave of them, before every other choice is reconciled. @protected */
  _followPages() {}

  /** A run ended with its result: what followed the page until then is held as it ran. @protected */
  _holdWhatRan() {}

  // ===========================================================================
  // The categories an option names (`options/named-groups.js`)
  // ===========================================================================

  /** What holds the groups this analysis's options name to those there are. @private */
  _holdGroups() {
    return createGroupsHeld({
      schema: () => this._getOptionsSchema(),
      listed: (entry, options) => this._groupsListed(entry, options),
      read: (entry, options) => this._readGroupsListed(entry, options),
      nameNow: (entry, options, label, of) => this._labelNow(entry, options, label, of),
      onNumbered: () => this._watchComputed(),
    });
  }

  /**
   * The groups an option lists now: the categories of the field another
   * option names (`categoryOf`), the highlight pages for the one that says
   * which cells the analysis is of; null where there is nothing to hold a name
   * to (no field chosen, or one that is gone, which is said as such).
   * @param {{key: string, categoryOf?: string, scope?: true}} entry
   * @param {Object} options
   * @returns {import('../../../options/named-groups.js').ListedGroups|null}
   * @protected
   */
  _groupsListed(entry, options) {
    if (entry.scope === true) return pagesListed(this.dataLayer);
    return groupsOfField(this.dataLayer, entry.categoryOf === undefined ? '' : options[entry.categoryOf] ?? '');
  }

  /** What the page calls the group an option's field has under `label` in the file. @private */
  _labelNow(entry, options, label, of) {
    if (entry.categoryOf !== undefined) return this._categoryNow(options[entry.categoryOf], label, of);
    const field = this._fieldOfGroups(entry, options);
    return field === null ? label : labelNow(this._pageNames, field, label, of);
  }

  /**
   * The reads of the fields whose categories these options name before they
   * are known, started here; null once none is under way. A field that could
   * not be read holds nothing back: the run reads it, and says why.
   * @param {Object} options
   * @returns {Promise<unknown>|null}
   * @private
   */
  _categoriesBeingRead(options) {
    const reads = [];
    for (const entry of this._getOptionsSchema().entries) {
      const named = groupsNamed(entry, options[entry.key], options);
      if (named === null || named.field === null || (entry.when !== undefined && entry.when(options) !== true)) continue;
      const listed = this._groupsListed(entry, options);
      if (listed === null || listed.names !== null) continue;
      const { field } = named;
      if (!this._categoryReads.has(field)) {
        const settled = failed => {
          if (this._isDestroyed || this._categoryReads.get(field) !== read) return;
          if (failed) this._categoryReads.set(field, null);
          else this._categoryReads.delete(field);
          this._refreshOptionsContext();
        };
        const read = this.dataLayer.ensureObsFieldLoaded(field).then(() => settled(false), () => settled(true));
        this._categoryReads.set(field, read);
      }
      const read = this._categoryReads.get(field);
      if (read !== null) reads.push(read);
    }
    return reads.length === 0 ? null : Promise.all(reads);
  }

  /**
   * Read what the options `partial` sets are judged by, so that `setOptions`
   * holds each to what there is: the categories they name some of, and, where
   * they choose the highly variable genes, whether the data mapping marks any.
   * @param {Object} partial
   * @param {{signal?: AbortSignal|null}} [how]
   */
  async readCategoriesNamed(partial, { signal = null } = {}) {
    await this._groups.readNamed({ ...this._requireOptions(), ...partial }, Object.keys(partial), { signal });
    if (partial.onlyGenes === ONLY_HIGHLY_VARIABLE) await this._whenHighlyVariableKnown(signal);
  }

  /** Read the groups `_groupsListed` does not know yet. @protected */
  async _readGroupsListed(entry, options) {
    await this.dataLayer.ensureObsFieldLoaded(options[entry.categoryOf]);
  }

  /** The data changed: dependent choices are reconciled and the form redrawn. @protected */
  _refreshOptionsContext() {
    this.followData(() => {
      this._followPages();
      if (this._optionsForm !== null) {
        this._options = this._optionsForm.setContext(this._contextNow());
      } else if (this._options !== null) {
        this._options = reconcileChoices(this._getOptionsSchema(), this._options, this._contextNow());
      }
    });
    this._updateRunRow();
  }

  /** @override */
  onPagesOffered() {
    this._refreshOptionsContext();
  }

  /**
   * Why these options cannot run for what the dataset holds now, in one
   * sentence, or null: an option that applies names a field or a variable
   * the dataset no longer holds (a computed column removed since, or a
   * state put back onto a dataset without it). Such an option is kept as
   * the state holds it and said here, on the Run row; the person chooses
   * another. So is one that names a category its field does not have,
   * numbered clusters computed again since, or a page deleted
   * (`options/named-groups.js`). A
   * field that is there and no longer fits the analysis (too few categories)
   * is the analysis's own reason (`_getRunBlocker`). A gene the person deleted is still tested with
   * every gene; an option that names it (a gene set, a gene list, an axis)
   * is refused so, until they restore it.
   * @param {Object} options
   * @returns {string|null}
   * @protected
   */
  _goneReason(options) {
    const gone = this._goneOption(options);
    if (gone === null) return null;
    if (gone.groups !== null) return plainSentence(goneSentence(gone.label, gone.groups));
    return `${gone.label}: ${gone.deleted ? this._deletedGeneText(gone.name) : gone.gene ? this._goneGeneText(gone.name) : this._goneText([gone.name])}`;
  }

  /**
   * The first option that applies and names a field or a variable the
   * dataset no longer holds, a gene the person deleted (`deleted`: they
   * can restore it; one deleted for good is no longer held), or categories
   * that are not there (`groups`), as `_goneReason` says it: its label and
   * the name it holds (`gene`: of a gene), or null.
   * @param {Object} options
   * @returns {{label: string, name: string, gene: boolean, deleted: boolean, groups: import('../../../options/named-groups.js').GoneGroups|null}|null}
   * @protected
   */
  _goneOption(options) {
    for (const entry of this._getOptionsSchema().entries) {
      const value = options[entry.key];
      let gone = null;
      // A gene the person deleted, which they can restore (one deleted for good is no longer held).
      let deleted = null;
      if (entry.kind === 'variable') {
        // A gene is judged once the gene names are read.
        const judged = value !== null && value !== undefined &&
          !(value.type === 'gene_expression' && this.dataLayer.state?.areGenesPending?.() === true);
        if (judged && !this._hasField(value.type, value.key)) gone = value.key;
        else if (judged && value.type === 'gene_expression') deleted = this._deletedGeneNamed([value.key]);
      } else if (entry.kind === 'fields' && Array.isArray(value)) {
        gone = value.find(key => !this._hasField('continuous_obs', key)) ?? null;
      } else if (entry.kind === 'labelings' && Array.isArray(value)) {
        gone = value.find(key => !this._datasetHolds('obs', key)) ?? null;
      } else if (genesListed(entry, value) !== null) {
        deleted = this._deletedGeneNamed(genesListed(entry, value));
      } else if (entry.names !== undefined && value !== '' && value !== null) {
        gone = (Array.isArray(value) ? value : [value]).find(name => typeof name === 'string' && !this._datasetHolds(entry.names, name)) ?? null;
      }
      gone ??= deleted;
      // An option that does not apply (its `when`) refuses nothing.
      if (entry.when !== undefined && entry.when(options) !== true) continue;
      if (gone !== null) return { label: entry.label, name: gone, gene: entry.kind === 'variable' && value.type === 'gene_expression', deleted: deleted !== null && this.dataLayer.geneDeletion(deleted) === 'deleted', groups: null };
      const groups = this._groups.gone(entry, options);
      if (groups !== null) return { label: entry.label, name: groups.names[0], gene: false, deleted: false, groups };
    }
    return null;
  }

  /**
   * The first gene of `names` the person deleted, by its key, or null: a
   * name of a gene shown is that gene; any other is matched among the
   * deleted genes as a run matches a name (its case, an identifier, the
   * current symbol: `shared/gene-sets.js` `resolveGenes`).
   * @param {string[]} names
   * @returns {string|null}
   * @private
   */
  _deletedGeneNamed(names) {
    if (names.length === 0 || this.dataLayer.state?.areGenesPending?.() === true) return null;
    const deleted = this.dataLayer.deletedGeneKeys();
    if (deleted.length === 0) return null;
    const asked = names.filter(name => this.dataLayer.geneDeletion(name) !== null || !this._hasField('gene_expression', name));
    if (asked.length === 0) return null;
    return resolveGenes(asked, createGeneIndex(deleted, geneIdentities(this.dataLayer.state?.varData))).resolved[0] ?? null;
  }

  /**
   * Why a run over a list of these genes, none of which the matrix read has,
   * is refused: they are of another modality, or no gene is called so. The
   * names of the other modalities are read to say it (`_readFeatureNames`).
   *
   * @param {ReadonlyArray<string>} names
   * @returns {string}
   * @protected
   */
  _noGeneReason(names) {
    this._readFeatureNames();
    const other = otherModalityOf(this.dataLayer.state, names, { title: this._getTitle() });
    return other.features.length === 0 ? 'None of the genes is in this dataset' : refusalSentence('genes-of-another-modality', other);
  }

  /**
   * What a result says behind its (i) of the genes asked for that the matrix
   * it read has not: those in no part of the dataset, and those of another
   * modality.
   *
   * @param {ReadonlyArray<string>} names
   * @param {string} left - What was done with them (`left out`)
   * @returns {import('../../../shared/result-facts.js').ResultFact[]}
   * @protected
   */
  _notFoundFacts(names, left) {
    if (names.length === 0) return [];
    const { features, reader } = otherModalityOf(this.dataLayer.state, names, { title: this._getTitle() });
    const elsewhere = new Set(features.map(({ asked }) => asked));
    const nowhere = names.filter(name => !elsewhere.has(name));
    return [
      ...(nowhere.length === 0 ? [] : [{ label: `${formatCount(nowhere.length)} not found`, value: `Not in this dataset, ${left}: ${nowhere.join(', ')}.`, tone: /** @type {'warning'} */ ('warning') }]),
      ...(features.length === 0 ? [] : [{ label: `${formatCount(features.length)} of another modality`, value: plainSentence(oneModalityText(features, reader)), tone: /** @type {'warning'} */ ('warning') }]),
    ];
  }

  /**
   * Read the names of the other modalities' features, once a dataset: what
   * says of a name no gene has that it is one of theirs. The Run row says it
   * when they are here.
   *
   * @returns {Promise<void>|null} While they are read; null when they are here, or could not be
   * @protected
   */
  _readFeatureNames() {
    const state = this.dataLayer?.state;
    if (state?.otherFeaturesRead?.() !== null) return null;
    const of = state.getMappingCandidates();
    if (this._featureNames?.of !== of) {
      const held = { of, reading: /** @type {Promise<void>|null} */ (null) };
      this._featureNames = held;
      held.reading = state.otherFeatures().catch(error => {
        if (!isCancellation(error)) console.warn('[Analysis] The names of the other modalities could not be read:', error);
      }).then(() => {
        held.reading = null;
        if (this._featureNames === held && !this._isDestroyed) this._updateRunRow();
      });
    }
    return this._featureNames.reading;
  }

  /**
   * Read the names a listed one is matched with: the genes of the matrix
   * read, where it is not the mapped one, and the features of the other
   * modalities (`_readFeatureNames`). A matrix whose genes cannot be read is
   * asked once: its run says why.
   *
   * @param {string} matrix
   * @returns {Promise<void>|null} While they are read; null when they are here, or could not be
   * @protected
   */
  _readListedNames(matrix) {
    const features = this._readFeatureNames();
    const { state } = this.dataLayer;
    if ((state?.featureModalities?.() ?? []).length === 0 || this.dataLayer.geneIndexRead(matrix) !== null) return features;
    const of = state.getMappingCandidates();
    if (this._matrixNames?.of !== of || this._matrixNames.matrix !== matrix) this._matrixNames = { of, matrix, failed: false, reading: /** @type {Promise<void>|null} */ (null) };
    const held = this._matrixNames;
    if (held.failed) return features;
    held.reading ??= this.dataLayer.geneIndexOf(matrix).then(() => {}, error => {
      held.failed = true;
      if (!isCancellation(error)) console.warn('[Analysis] The genes of the matrix chosen could not be read:', error);
    }).then(() => { held.reading = null; });
    return Promise.all([features, held.reading]).then(() => {});
  }

  /**
   * What is worth knowing of the genes these options list that are features
   * of another modality, which the run leaves out (`_getRunNotice`); null
   * where none is. Of the names already read: a gene the mapped matrix
   * lacks is mostly nowhere. An analysis that draws a result Compute keeps
   * reads no matrix: its options choose among the names of the result.
   *
   * @param {Object} options
   * @returns {{text: string, warning: string}|null}
   * @private
   */
  _otherModalityNotice(options) {
    const { state } = this.dataLayer;
    if (!this._hasRun() || this._takesFeatures() || (state?.featureModalities?.() ?? []).length === 0) return null;
    const listed = this._getOptionsSchema().entries.flatMap(entry =>
      (entry.when !== undefined && entry.when(options) !== true ? [] : genesListed(entry, options[entry.key]) ?? []));
    if (listed.length === 0) return null;
    const { features, reader } = otherModalityOf(state, resolveGenes(listed, this.dataLayer.mappedGeneIndex()).unmatched, { title: this._getTitle() });
    if (features.length === 0) return null;
    return { text: `${formatCountOf(features.length, 'name')} of another modality`, warning: plainSentence(oneModalityText(features, reader)) };
  }

  /**
   * Where names a gene set lists and no gene has are (`DataState`
   * `findNamesElsewhere`), as its editor says it; the Run row says it of
   * another modality's too.
   * @param {string[]} names
   * @param {{signal: AbortSignal}} options
   * @protected
   */
  async _findNamesElsewhere(names, options) {
    const { state } = this.dataLayer;
    // Features are taken as they are named: what is left is in another name source, or nowhere.
    if (this._takesFeatures()) return state.findGeneNamesChoice(names, options);
    const found = await state.findNamesElsewhere(names, options);
    if (found === null || !('features' in found)) return found;
    if (!this._isDestroyed) this._updateRunRow();
    return { ...found, reader: otherModalityOf(state, [], { title: this._getTitle() }).reader };
  }

  /**
   * The fields whose categories an option may take groups of: those of two
   * categories or more, and any the options name now. A choice a select no
   * longer offers reads as missing from the dataset, and a field of one
   * category is not: that it has too few is said on the Run row.
   * @returns {Array<{key: string, categories: string[]|null, categoryCount: number|null, obsm: Object|null}>} `categories` once read
   * @protected
   */
  _groupFields() {
    const named = new Set(this._options === null ? [] : this._getOptionsSchema().entries.filter(entry => entry.names === 'obs' || entry.kind === 'labelings')
      .flatMap(entry => this._options[entry.key] ?? []));
    return this.dataLayer.getAvailableVariables('categorical_obs')
      .map(({ key, categoryCount, categories = null, obsm }) => ({ key, categories, categoryCount: categoryCount ?? categories?.length ?? null, obsm: obsm ?? null }))
      .filter(field => named.has(field.key) || field.categoryCount === null || field.categoryCount >= 2);
  }

  /** Why Run is refused for the cells these options are of: there are none, and what to do. Null while there are some. @private */
  _noCellReason(options) {
    const counted = this._cellsCounted(options);
    if (counted === null || counted.cells !== 0) return null;
    const entry = scopeOptionOf(this._getOptionsSchema(), options);
    const every = choicesOf(entry, this._contextNow(), options).find(choice => choice.value === 'all').label;
    return noCellWords(entry.label, every, counted.group);
  }

  /**
   * Why Run is refused for these options now: what the dataset lost first,
   * that no cell is left, the categories they name while those are read, an
   * option not chosen yet, then the analysis's own reason. `asSet`: they
   * cannot run as they are, with nothing left to choose, read or run first
   * (`refusedAsSet`). @returns {{sentence: string, asSet: boolean}|null} @protected
   */
  _runBlockerNow(options) {
    const asSet = this._goneReason(options) ?? this._noCellReason(options);
    if (asSet !== null) return { sentence: asSet, asSet: true };
    const why = (this._categoriesBeingRead(options) === null ? null : 'Reading the groups…')
      ?? this._neededReason(options)
      ?? this._getRunBlocker(options);
    if (why === null) return null;
    return typeof why === 'string' ? { sentence: why, asSet: false } : { sentence: why.asSet, asSet: true };
  }

  /** What to choose first: an option these ones need (`required`) that is not chosen yet, or null. @private */
  _neededReason(options) {
    const schema = this._getOptionsSchema();
    const needed = schema.entries.find(entry => entry.required === true && (entry.when === undefined || entry.when(options) === true)
      && schema.refuse(entry.key, options[entry.key], options) !== null);
    return needed === undefined ? null : `Choose the ${lowerFirst(needed.label)}`;
  }

  /**
   * Whether the data mapping marks highly variable genes (the "Only genes
   * in: Highly variable" choice). Asked of each gene loader once, and again
   * when the column it reads is another one (`'highly-variable:changed'`):
   * the call that asks starts the read and answers what was last known, or
   * null where none was marked and that may change with the read: the choice a
   * session or a step holds stays meanwhile. An answer that differs redraws
   * the form. A changed mapping makes a new loader, which is asked again.
   * @protected
   * @returns {boolean|null}
   */
  _highlyVariableAvailable() {
    const loader = this.dataLayer.state?.varFieldLoader ?? null;
    if (loader !== this._highlyVariable.loader) {
      const asked = this._highlyVariable = { loader, marked: loader === null ? false : this._highlyVariable.marked, read: null };
      if (loader !== null) {
        asked.read = loader.highlyVariableGenes().then(genes => {
          if (this._isDestroyed || this._highlyVariable !== asked) return;
          const marked = Array.isArray(genes) && genes.length > 0;
          // None marked after all, the choice kept meanwhile goes.
          const changed = marked !== asked.marked || (!marked && this._options?.onlyGenes === ONLY_HIGHLY_VARIABLE);
          this._highlyVariable = { loader, marked, read: null };
          if (changed) this._refreshOptionsContext();
        }, error => {
          if (this._isDestroyed || this._highlyVariable !== asked) return;
          asked.read = null;
          this._notifications.error(`${joinFailure(`Highly variable genes could not be read`, sayFailure(error))}`, { ...failureDetails(error), category: 'analysis' });
        });
      }
    }
    return this._highlyVariable.marked || (this._highlyVariable.read === null ? false : null);
  }

  /** Once it is known whether the data mapping marks highly variable genes (`_highlyVariableAvailable`), or that this cannot be read. @private */
  async _whenHighlyVariableKnown(signal) {
    for (this._highlyVariableAvailable(); !this._isDestroyed && this._highlyVariable.read !== null; this._highlyVariableAvailable()) {
      await awaitWithSignal(this._highlyVariable.read, signal);
    }
  }

  /**
   * The mapped highly variable column is another one under its key (a gene
   * selection made again, `'highly-variable:changed'`): its genes are asked
   * again, and the "Only genes in: Highly variable" choice follows what it
   * marks.
   * @private
   */
  _highlyVariableChanged() {
    if (this._isDestroyed) return;
    this._highlyVariable = { ...this._highlyVariable, loader: null };
    this._highlyVariableAvailable();
  }

  /** Whether an option only changes how the shown result is drawn. @protected */
  _isDisplayOption(key) {
    return false;
  }

  /**
   * The shown result rebuilt for new display options (filters, ranking,
   * rescaling), or for the names, the order and the colors its fields have
   * now (`placesOf`, `colorsOf`), from what the shown result holds
   * (`_keptParts`): nothing is read or computed again.
   * Null when there is nothing to redraw.
   * @param {Object} options
   * @returns {Promise<Object|null>|Object|null}
   * @protected
   */
  _rebuildForDisplay(options) {
    return null;
  }

  /**
   * Redraw the shown result for the current display options. Render only: it
   * never starts an analysis request, so it cannot supersede a run; while a
   * run is in progress it waits (the run applies the latest display options
   * when it publishes; one that ends without a result leaves this one shown,
   * drawn then). Its own token (`{display}`) is current until the next
   * redraw or run.
   * @returns {Promise<void>}
   * @protected
   */
  async _redrawForDisplay() {
    this._redrawOwed = this._isLoading;
    if (this._isDestroyed || this._isLoading || this._lastResult === null) return;
    const token = { display: ++this._displayRevision };
    this._drawnLooks = this._looksNow();
    const rebuilt = await this._rebuildForDisplay(structuredClone(this._options));
    if (rebuilt === null || rebuilt === undefined || !this._isCurrentAnalysisRequest(token)) return;
    await this._afterPress();
    if (!this._isCurrentAnalysisRequest(token)) return;
    await this._drawInShownLook(rebuilt, token);
    if (!this._isCurrentAnalysisRequest(token)) return;
    await this._publishAnalysisResult(rebuilt, token);
    this._updateStale();
  }

  /**
   * Draw a result (`_showResult`) and wait for it, but not for a place on
   * the page: in a closed row, a folded window or a hidden sidebar a plot is
   * drawn once a person shows it, which may be never. So a run is done, and
   * its result kept, saved and recorded, wherever the person went meanwhile.
   * A drawing that waits goes on while its request is current; one whose
   * request has ended is started again by `_drawOnceShown`.
   *
   * @param {Object} result
   * @param {number|{display: number}} requestId
   * @param {{called?: string, onDrawn?: (() => void)|null}} [options] - `called`: what a drawing that fails while
   *   nobody waits for it says could not be drawn; `onDrawn`: called once the plot stands, now or later
   * @returns {Promise<void>} Resolved once it is drawn, or waits for a place
   * @protected
   */
  async _draw(result, requestId, { called = 'The result', onDrawn = null } = {}) {
    const mine = { requestId, onWaiting: () => {}, waits: false };
    this._drawing = mine;
    const { waits, drawing } = await untilDrawnOrWaiting(onWaiting => {
      mine.onWaiting = onWaiting;
      return this._showResult(result, requestId);
    });
    const stands = () => {
      mine.waits = false;
      if (this._drawing !== mine || !this._isCurrentAnalysisRequest(requestId)) return;
      this._drawnResult = result;
      onDrawn?.();
    };
    if (!waits) {
      stands();
      return;
    }
    mine.waits = true;
    void drawing.then(stands).catch(error => this._withdrawUndrawn(requestId, called, error));
  }

  /**
   * Draw a result made anew in the look of the one on screen
   * (`_withShownLook`), and again where a person changed that look while it
   * was drawn: published, its options are what the plot is shown with, so
   * they must be the last ones chosen.
   *
   * @param {Object} result
   * @param {number|{display: number}} requestId
   * @param {{called?: string}} [options] - `_draw`'s
   * @returns {Promise<void>} As `_draw`'s
   * @protected
   */
  async _drawInShownLook(result, requestId, options = {}) {
    let drawnAt;
    do {
      drawnAt = this._optionRenderRevision;
      await this._draw(this._withShownLook(result), requestId, options);
    } while (drawnAt !== this._optionRenderRevision && this._isCurrentAnalysisRequest(requestId));
  }

  /**
   * Draw the current result as soon as the panel has a place for it, when
   * its plot does not stand and no drawing of it waits any more. The drawing
   * is a display redraw's, no request of the analysis: while it waits the
   * analysis is free, and a run or a change of how the result is shown draws
   * in its place.
   * @param {string} [called] - As `_draw`'s
   * @protected
   */
  _drawOnceShown(called = 'The result') {
    const result = this._lastResult;
    if (result === null || result === this._drawnResult || this._isLoading || this._isDestroyed) return;
    if (this._drawing?.waits && this._isCurrentAnalysisRequest(this._drawing.requestId)) return;
    const token = { display: ++this._displayRevision };
    void this._drawInShownLook(result, token, { called }).catch(error => this._withdrawUndrawn(token, called, error));
  }

  /** A result that cannot be drawn is said and leaves the panel. @private */
  async _withdrawUndrawn(token, called, error) {
    if (!this._isCurrentAnalysisRequest(token)) return;
    this._notifications.error(
      joinFailure(`${called} could not be drawn`, sayFailure(error)),
      { ...failureDetails(error), category: 'analysis', title: 'Analysis error' }
    );
    this._invalidateAnalysisRequest();
    await this._discardFormResult();
  }

  /**
   * A result made anew (a run's, a display redraw's) drawn as the one on
   * screen is: each option its plot offers (`optionSchema`) keeps what a
   * person or an agent set, while the plot is of the same type. What they
   * wrote on it (its title, its axes' names and ends) says what it showed: it
   * stays while the result is of the same thing (`_isOfSame`).
   * The other options are the result's own, which the form decides.
   *
   * @template {Record<string, any>|null|undefined} R
   * @param {R} result - Its `options` are written
   * @returns {R}
   * @protected
   */
  _withShownLook(result) {
    const shown = this._lastResult ?? this._keptLook;
    if (result === null || result === undefined || !shown?.plotType || shown.plotType !== result.plotType) return result;
    const ofSame = shown === this._keptLook ? shown.title === titleOf(result) && shown.subtitle === subtitleOf(result) : this._isOfSame(shown, result);
    return this._giveLook(result, this._requestedPlotOptions ?? shown.options ?? {}, key => ofSame || !isPlotName(key));
  }

  /** Give a result those options of a look its plot offers and `takes` allows. @private */
  _giveLook(result, look, takes = _key => true) {
    const given = this._lookOptions(result.plotType, look).filter(([key]) => takes(key));
    if (given.length > 0) result.options = { ...result.options, ...structuredClone(Object.fromEntries(given)) };
    return result;
  }

  /** The options of a look that are the plot's own to keep: offered by its type, and not held by the analysis. @private */
  _lookOptions(plotType, look) {
    const offered = Object.keys(PlotRegistry.get(plotType)?.optionSchema ?? {});
    return offered.filter(key => Object.hasOwn(look, key) && !this._holdsPlotOption(key)).map(key => [key, look[key]]);
  }

  /**
   * How the shown plot looks where a person or an agent changed it, for a
   * session and the history: the options that differ from its type's
   * defaults, with what the plot is of (`_withShownLook`). Null for a plot as
   * it was drawn; what was put back, while no result is shown.
   * @private
   */
  _plotLook() {
    const result = this._lastResult;
    if (!result?.plotType) return this._keptLook;
    const own = PlotRegistry.get(result.plotType)?.defaultOptions ?? {};
    const changed = this._lookOptions(result.plotType, this._requestedPlotOptions ?? result.options ?? {}).filter(([key, value]) => !sameJson(value, own[key]));
    return changed.length === 0 ? null : { plotType: result.plotType, title: titleOf(result), subtitle: subtitleOf(result), options: Object.fromEntries(changed) };
  }

  /** Whether the plot of a result made anew is of what the shown one's is, by its title and subtitle. @protected */
  _isOfSame(shown, result) {
    return shown.title === result.title && shown.subtitle === result.subtitle;
  }

  /**
   * Take off what was written on the plot (`plot-name-options.js`): the plot is
   * about to show something else of the same result.
   * @protected
   * @returns {boolean} Whether anything was
   */
  _takePlotNamesOff() {
    const result = this._viewedResult();
    const bare = withoutPlotNames(result?.options ?? {});
    if (result === null || sameJson(bare, result.options ?? {})) return false;
    result.options = bare;
    this._requestedPlotOptions = null;
    return true;
  }

  /** Whether the analysis holds an option of its plot itself and gives it to each result it makes. @protected */
  _holdsPlotOption(key) {
    return false;
  }

  /**
   * A display redraw's token is current until the next redraw or run; an
   * analysis request id, as the base class says.
   * @override
   */
  _isCurrentAnalysisRequest(requestId) {
    if (requestId !== null && typeof requestId === 'object' && Number.isSafeInteger(requestId.display)) {
      return (
        !this._isDestroyed &&
        requestId.display === this._displayRevision &&
        this._activeAnalysisRequestId === null
      );
    }
    return super._isCurrentAnalysisRequest(requestId);
  }

  /**
   * Why Run is disabled for these options, or null: a sentence, where
   * something is still to choose, to read or to run first; `refusedAsSet`
   * (`shared/run-refusals.js`) of it, where what is chosen cannot run.
   * @returns {string|{asSet: string}|null}
   * @protected
   */
  _getRunBlocker(options) {
    return null;
  }

  /**
   * What Run's reason is waiting for: the reads under way that it names
   * ("Reading the groups…"), to be awaited, or null when no read is under way.
   * A person sees that reason on the Run row until it goes; a caller who runs
   * right after setting the options waits for it (`takeRun`). @protected
   */
  _runInputsRead() {
    return null;
  }

  /**
   * The read of the names of the genes that what a person gave in the form waits for (`renderOptionsForm` `naming`), or
   * null: Run waits with it, for the options are not what the form shows until then. @private
   */
  _namesGiven() {
    return this._optionsForm?.naming()?.read ?? null;
  }

  /** What Run's reason is waiting for, the form's own names with it, or null. */
  inputsBeingRead() {
    return this._namesGiven() ?? this._runInputsRead();
  }

  /**
   * Why Run is refused (`runBlocker`), once what says so has been read: what
   * the matrices hold (in which values it would read its genes), and what is
   * being read for its options (`form`; the form's as it is by then, when not given).
   */
  async readyToRun(signal = null, form = undefined) {
    const named = form === undefined ? this._whenNamesGiven(signal) : null;
    if (named !== null) await named;
    const known = this._whenMatricesKnown(form ?? this._requireOptions(), signal);
    if (known !== null) await awaitWithSignal(known, signal);
    for (;;) {
      const options = this._optionsTaken(form);
      const blocker = this._runBlockerNow(options);
      const reading = blocker === null ? null : this._categoriesBeingRead(options) ?? this._runInputsRead() ?? this._featureNames?.reading ?? null;
      if (reading === null) return blocker?.sentence ?? null;
      await awaitWithSignal(reading, signal);
      // Unmade meanwhile (made for a read alone, or closed), it keeps nothing of what was read: nothing known stops the run.
      if (this._isDestroyed) return null;
    }
  }

  /**
   * Once what a person gave in the form is taken by the names of the genes (`_namesGiven`); null when nothing waits, so
   * that a run takes the place of the one before it no later than it must.
   * @private
   * @returns {Promise<void>|null}
   */
  _whenNamesGiven(signal) {
    const read = this._namesGiven();
    return read === null ? null : awaitWithSignal(read, signal).then(() => this._whenNamesGiven(signal) ?? undefined);
  }

  /** Whether the form ends in a Run button. @protected */
  _hasRun() {
    return true;
  }

  /** Run's accessible name is "Run <noun>". @protected */
  _getRunNoun() {
    return this._getTitle().toLowerCase();
  }

  /** Controls drawn above the options (a page selector). @protected */
  _renderFormLead(wrapper) {}

  /** Add to the rendered options form (a swap beside two choices). @protected */
  _decorateOptionsForm(form) {}

  /** The subclass's own viewer state, saved in the session `view` record. @protected */
  _exportViewState() {
    return {};
  }

  /** Restore what `_exportViewState` saved. @protected */
  _importViewState(view) {
    requireExactKeys(view, [], `${this._getTitle()} view`);
  }

  /**
   * An option changed (key null: several at once). A display option is
   * re-applied to the shown result; anything else marks it stale.
   * @protected
   */
  _handleOptionsChanged(key) {
    // A changed option is the next try at categories that could not be read.
    for (const [field, read] of this._categoryReads) if (read === null) this._categoryReads.delete(field);
    // How the run before ended was of the form as it was.
    this._forgetRun();
    this._updateRunRow();
    if (this._lastResult === null || this._resultInputs === null) return;
    // Display options that changed are re-applied to the shown result; any
    // other change leaves it stale until the next run.
    const shown = this._resultInputs.options;
    const displayChanged = this._getOptionsSchema().keys.filter(name =>
      this._isDisplayOption(name) && !sameOptionValue(shown[name], this._options[name]));
    if (displayChanged.length > 0) {
      this._resultInputs.options = {
        ...shown,
        ...Object.fromEntries(displayChanged.map(name => [name, this._options[name]]))
      };
      this._trackInteractiveTask(this._redrawForDisplay(), `${this._getTitle()} display`);
    }
    this._updateStale();
  }

  /** Whether parts of the values the shown result was computed from were missing. @private */
  _lacksParts() {
    return partsMissingIn(this.getResultProvenance()?.code ?? '').length > 0;
  }

  /** The cells open now: replaced whenever they change (`state.cellIdentity`). @protected */
  _openCells() {
    return this.dataLayer?.state?.cellIdentity ?? null;
  }

  /**
   * The gene sample a result read its genes for (`shared/gene-sample-cells.js`
   * `geneSampleUse`), as the run recorded it: a differential expression's
   * summary, a signature's, a marker run's metadata; else, for an analysis
   * that reads genes (`_genesValues`), the open cells' gene sample now. Null
   * when genes were read for every open cell, or none were read.
   *
   * @param {Object|null} result
   * @returns {{cells: number, of: number, groups?: Array}|null}
   * @protected
   */
  _resultGeneSample(result) {
    const recorded = result?.geneSample ?? result?.summary?.geneSample ?? result?.metadata?.geneSample
      ?? result?.data?.geneSample ?? result?.data?.summary?.geneSample ?? undefined;
    if (recorded !== undefined) return recorded;
    if (this._genesValues(result?.options ?? null) === null) return null;
    const sample = this._geneSampleNow(result?.options ?? null);
    return sample === null ? null : { cells: sample.cells, of: sample.of, groups: [] };
  }

  /**
   * The open cells a run with these options reads its genes for now: the
   * mapped matrix's gene sample; null for every one.
   *
   * @param {Object|null} _options
   * @returns {{cells: number, of: number}|null}
   * @protected
   */
  _geneSampleNow(_options) {
    return this.dataLayer?.state?.getGeneSample?.() ?? null;
  }

  /**
   * In which values a run with these options reads its genes, as its analysis
   * declares it (`ANALYSIS_MODES` `values`): `'test'`, `'stored'`, `'shown'`,
   * or null when it reads none.
   *
   * @param {Object|null} options
   * @returns {'test'|'stored'|'shown'|null}
   * @protected
   */
  _genesValues(options) {
    const mode = analysisModeOfOptions(this._getOptionsSchema());
    return mode === undefined ? 'shown' : mode.values(options);
  }

  /**
   * The open cells changed (Apply in place, a progressive opening's step):
   * what the analysis keeps of the data (a field's codes, its groups and
   * their counts) describes the cells open before, and is read again. A
   * description still being read for those cells is dropped when it
   * arrives. @protected
   */
  _onOpenCellsChanged() {}

  /** Call `_onOpenCellsChanged` once for each new set of open cells. @private */
  _syncOpenCells() {
    const cells = this._openCells();
    if (cells === this._cellsSeen) return;
    this._cellsSeen = cells;
    this._categoryReads.clear();
    this._onOpenCellsChanged();
    // A blocker may depend on how the open cells were chosen.
    this._updateRunRow();
  }

  /** The analysis this form is of, as the actions name it (`analysis-modes.js`). @private */
  _analysisName() {
    const schema = this._getOptionsSchema();
    return ANALYSIS_MODES.find(mode => mode.options === schema).name;
  }

  /**
   * The arrays of the dataset a run of these options reads by name, each as
   * the page holds it now (`ComparisonModule.computedResults` `arraysRead`):
   * the grouping, a field of a scope, the highly variable genes. None
   * before the page reads computed data.
   *
   * @param {Object} options
   * @returns {Array<import('../../../../compute/results.js').ReadArray & {key: string|null}>}
   * @protected
   */
  _arraysRead(options) {
    return this.comparisonModule?.computedResults?.()?.arraysRead(this._analysisName(), options) ?? [];
  }

  /**
   * What a result computed now would be computed on
   * (`shared/result-provenance.js`), with `genesReadFor` the gene sample it
   * read genes for. The inputs are taken when it is called; their digests
   * follow (SHA-256, the history's).
   *
   * @param {Object} options
   * @param {{cells: number, of: number}|null} genesReadFor
   * @param {ReturnType<FormBasedAnalysisUI['_cellsSaid']>} [cells] - Those a run holds (`_cellsNow`), taken with them
   * @returns {Promise<Object>}
   * @protected
   */
  _currentProvenance(options, genesReadFor, { pages, visible } = this._cellsSaid(options)) {
    const schema = this._getOptionsSchema();
    const deciding = {};
    for (const key of schema.keys) if (!this._isDisplayOption(key)) deciding[key] = options[key];
    const state = this.dataLayer?.state ?? null;
    // The matrix read, by its own name: left to Automatic, mapped or named, the same one gives the same result.
    if (Object.hasOwn(deciding, 'matrix')) deciding.matrix = this._matrixNamed(options);
    return captureProvenance({
      analysis: this._analysisName(),
      state,
      dataset: this.comparisonModule?.describeOpenDataset?.() ?? null,
      pages,
      options: deciding,
      arrays: this._arraysRead(options),
      matrixCode: this._codeOfMatrix(options),
      genesReadFor,
      visible,
      values: this._valuesRead(options)?.transform ?? null,
      mixed: this._valuesMixed(options) !== null,
    });
  }

  /**
   * A computed result's values may be made only when they are first read, by
   * the run itself: what it read of those is named once it has. The result
   * is the one there was when the run started (`readFrom`): another put
   * under its name since leaves this one stale.
   *
   * @param {{arrays: Array<{key: string, digest: string|null}>}} provenance
   * @param {ReturnType<FormBasedAnalysisUI['_arraysRead']>} readFrom - As the run started
   * @param {Object} options
   * @protected
   */
  _nameArraysMade(provenance, readFrom, options) {
    const now = this._arraysRead(options);
    for (const { key, result } of readFrom.filter(array => !array.made)) {
      const made = now.find(array => array.key === key && array.result === result);
      const named = provenance.arrays.find(array => array.key === key);
      if (made !== undefined && named !== undefined) named.digest = made.digest;
    }
  }

  /** Which of the open cells a result of this provenance is of (`shared/cells-taken.js` `cellsOfResult`). @protected */
  _cellsOfResult(provenance) {
    const entry = scopeOptionOf(this._getOptionsSchema(), provenance.options);
    return cellsOfResult(entry === null ? null : provenance.options[entry.key], provenance, { ofPages: this._comparesPages(provenance.options) });
  }

  /**
   * Which of the open cells the shown result is of (`cellsOfResult`); null
   * where it is every one, or there is no result.
   * @returns {{text: string, words: string}|null}
   */
  resultCells() {
    const provenance = this.getResultProvenance();
    return provenance === null ? null : this._cellsOfResult(provenance);
  }

  /**
   * What is said of the shown result where a run of the form would take
   * other cells now than it is of (`shared/cells-taken.js`
   * `resultCellsApart`: the view shows others); null where it would take the
   * same, or there is no result. It is no reason the result is stale
   * (`getStanding`): it stays, and its exports are of the cells it says.
   * @returns {(import('../../../shared/cells-taken.js').CellsApart & {again?: string})|null}
   */
  otherCells() {
    const provenance = this.getResultProvenance();
    const entry = provenance === null ? null : scopeOptionOf(this._getOptionsSchema(), provenance.options);
    if (entry === null) return null;
    const asked = this._requireOptions();
    const { cells, visible } = provenance;
    const made = this._partNamed(provenance.options, () => provenance.pages.map(page => page.name));
    if (!sameOptionValue(made, this._partNamed(asked, () => namesOfPages(this.dataLayer.state, this.getSelectedPages())))) return null;
    return resultCellsApart({
      made: provenance.options[entry.key], asked: asked[entry.key],
      visible: visible === null ? null : { n: visible.cells, digest: visible.digest },
      every: cells === null ? null : { n: cells.open, digest: cells.open === cells.of ? null : cells.digest },
    }, this.dataLayer.state, () => this._cellsNamed(asked));
  }

  /** With a way to Compare results, for an analysis whose results it reads. @override */
  _showResultSummary(say) {
    const compares = say !== null && COMPARED_ANALYSES.includes(this._analysisName());
    super._showResultSummary(compares ? { ...say, actions: [...say.actions ?? [], { label: 'Compare with another', onClick: () => this._trackInteractiveTask(this._compare(), 'Compare results') }] } : say);
  }

  /** Open Compare results on this result, with the one before it where it is a single comparison, and run it where there are two to compare. @private */
  async _compare() {
    const module = this.comparisonModule;
    const history = module.history();
    const shown = history === null ? null : resultShown(history, { analysis: this._analysisName(), in: module.locateUI(this)?.where ?? 'panel' }, this._pageNames);
    const read = shown === null ? [] : withAnother(resultsIn(history, this._pageNames), shown);
    await module.openAndRun(analysisModeNamed('compare').id, { results: read.length === 0 ? null : read.map(({ step, analysis }) => ({ step, analysis })) });
  }

  /** The result on screen: one its run still writes on, else the published one. @protected */
  _viewedResult() {
    return this._provisional ?? this._lastResult;
  }

  /** The shown result's provenance (null without a result). */
  getResultProvenance() {
    return this._lastResult === null || this._resultInputs === null ? null : this._resultInputs.provenance;
  }

  /**
   * What is said of the shown result where a method behind it is another
   * version now (`app/compute/other-version.js`); null for one of today's
   * code, and without one.
   * @returns {{words: string, reason: string}|null}
   */
  otherVersion() {
    const provenance = this.getResultProvenance();
    return provenance === null ? null : otherVersionOf(provenance.code, this._arraysRead(this._requireOptions()), this.comparisonModule?.computedResults?.()?.partsMissing() ?? null);
  }

  /**
   * What differs between what the shown result was computed on and the page
   * now, one sentence each; empty when nothing does (or there is no result).
   * `withheld`: said for an agent while the dataset is set to names and
   * summaries only (`result-provenance.js` `staleReasons`).
   * @param {{withheld?: boolean}} [options]
   * @returns {Promise<string[]>}
   */
  async getChanges({ withheld = false } = {}) {
    if (this._lastResult === null || this._resultInputs === null) return [];
    return this._changesSince(this._resultInputs.provenance, this._requireOptions(), withheld);
  }

  /** @private */
  async _changesSince(recorded, options, withheld) {
    const known = this._whenMatricesKnown(options);
    if (known !== null) await known;
    const sample = this._geneSampleNow(this._requireOptions());
    const now = await this._currentProvenance(
      this._optionsTaken(options, recorded.options),
      sample === null ? null : { cells: sample.cells, of: sample.of }
    );
    return staleReasons(recorded, now, { withheld });
  }

  /**
   * What differs between what any result of this analysis was computed on and
   * the page now, one sentence each: of a run whose result is no longer the
   * one shown, by its own settings and pages (Compare results reads such).
   * @param {Object} recorded - Its provenance
   * @param {{withheld?: boolean}} [options]
   * @returns {Promise<string[]>}
   */
  async changesSince(recorded, { withheld = false } = {}) {
    const options = { ...this._requireOptions(), ...recorded.options };
    // The cells it is of may be those of a field the form has not read.
    await this._categoriesBeingRead(options);
    return this._changesSince(recorded, options, withheld);
  }

  /**
   * How the shown result stands to the page now, taken when it is called:
   * `reasons`, why it is stale, one sentence each (a method behind it is
   * another version now, `otherVersion`; what changed since, `getChanges`),
   * those changes alone (`changes`), and `another`, whether a run now gives
   * another result: what it was computed on changed, or the code a run now
   * has. A result of another version only by an array it read, which is
   * shown as it was made, is stale, and a run gives it again: the array is
   * made again first.
   * @param {{withheld?: boolean}} [how]
   * @returns {Promise<{reasons: string[], changes: string[], another: boolean}>}
   */
  async getStanding(how) {
    const provenance = this.getResultProvenance();
    if (provenance === null) return { reasons: [], changes: [], another: false };
    const other = this.otherVersion();
    const recoded = other !== null && this._codeNow() !== provenance.code;
    const changes = await this.getChanges(how);
    return { reasons: other === null ? changes : [other.reason, ...changes], changes, another: recoded || changes.length > 0 };
  }

  /** The code of a result computed now (`data/kept/result-code.js`): the analysis's and that of the arrays and the matrix it reads. @protected */
  _codeNow() {
    const options = this._requireOptions();
    return resultCode(this._analysisName(), [...this._arraysRead(options).map(each => each.code), this._codeOfMatrix(options)]);
  }

  /** The matrix a run of these options reads, by its own name: X where none is mapped. @private */
  _matrixNamed(options) {
    const read = this._matrixOf(options);
    return read === 'mapped' ? this.dataLayer?.state?.getDataMapping?.()?.expression ?? 'X' : read;
  }

  /**
   * The code behind the matrix a run of these options reads its genes from,
   * as the file is read now: empty, but while parts of the matrix are missing
   * (`app/compute/computed-value.js` `codeOfStored`), and for a run that
   * reads no gene values.
   * @param {Object} options
   * @returns {string}
   * @protected
   */
  _codeOfMatrix(options) {
    if (this._genesValues(options) === null) return '';
    return this.comparisonModule?.computedResults?.()?.codeOfMatrix(matrixRef(this._matrixNamed(options))) ?? '';
  }

  /** Why the shown result is stale, in one line. @private */
  _staleReasonOf(reasons) {
    return reasons.join(' ') || 'The settings, pages or cells changed since this result.';
  }

  /**
   * Why the result shown is not saved as a file now, as the answer of the
   * press that asked for it; null when it is. A file is read as the result
   * of the settings and cells shown, so one the page no longer matches is not
   * written.
   * @param {string} format
   * @returns {Promise<import('../../components/press-answer.js').PressAnswer|null>}
   * @private
   */
  async _whyNotSaved(format) {
    if (this._provisional !== null) return notSavedYet(format, `${this._getTitle()} is still running: save its result once it is whole.`);
    const changes = await this.getChanges();
    return changes.length === 0 ? null : notSavedYet(format, `${this._staleReasonOf(changes)} ${this.runAgainWords()} to save it.`);
  }

  /**
   * The buttons of the expanded view that write files beside the plot's and
   * its table's, in one row that answers for them.
   *
   * @param {Array<{label: string, title: string, format: string, write: () => Promise<string[]|null>|string[]|null}>} files - `write`: as `answerForFile` takes it
   * @returns {{root: HTMLDivElement, line: import('../../components/press-answer.js').PressLine}}
   * @protected
   */
  _fileRow(files) {
    return createFileRow(files.map(({ label, title, format, write }) => ({
      label, title, press: () => this._trackInteractiveTask(this._saveFile(format, write), label),
    })), (answer, line) => this._plotPanel.sayAt(line, answer));
  }

  /** Write such a file and answer for it. @private */
  _saveFile(format, write) {
    return answerForFile(format, write, { refusal: of => this._whyNotSaved(of), otherVersion: () => this.otherVersion() });
  }

  /**
   * A stale result's scores and gene sets leave the derived results (a
   * notebook would read them as current); they come back when it is current
   * again (a setting changed back). @private
   */
  _syncStalePublication(stale) {
    if (this._lastResult === null || stale === this._publishedStale) return;
    this._publishedStale = stale;
    this._publishDerivedResultsSafely(stale ? null : this._lastResult);
  }

  /**
   * Dim the shown result and say on its line that it is out of date, with
   * why behind the line's (i), when it no longer matches the form (Run is
   * the way to bring it up to date), and withdraw a stale result from the
   * derived results. That it is of other cells than are shown is said at
   * once, and dims nothing. Asked again before an answer arrives, only the
   * latest answer is applied.
   * @returns {Promise<void>}
   * @protected
   */
  async _updateStale() {
    const check = ++this._staleCheck;
    // A first pass on screen says its own cells until its run is whole.
    if (this._provisional === null) this._showCellsOf(this.resultCells());
    this._showOtherCells(this.otherCells());
    this._showPartsMissing(this._lacksParts());
    let standing;
    try {
      standing = await this.getStanding();
    } catch (error) {
      // Another dataset was opened meanwhile.
      if (isCancellation(error)) return;
      console.error(`[Analysis] ${this._getTitle()}: whether the result is stale could not be checked:`, error);
      return;
    }
    if (check !== this._staleCheck || this._isDestroyed) return;
    const { reasons, another } = standing;
    const stale = reasons.length > 0;
    this._runGivesAnother = another;
    this._syncStalePublication(stale);
    this._showResultStale(stale ? this._staleReasonOf(reasons) : null);
    const container = this._resultContainer;
    if (container instanceof HTMLElement) container.classList.toggle('analysis-result-stale', stale);
    this._announceResult();
  }

  /** @override */
  _onComputedChanged(_link) {
    // Which clusters a field shows may be known only once they are made.
    if (this._options !== null && this._groups.numbered(this._options)) this._refreshOptionsContext();
    if (this._lastResult !== null) void this._updateStale();
  }

  /** Tell what reads this analysis's result that it, or whether it is current, may be another (`ComparisonModule.onResultChange`). @private */
  _announceResult() {
    this.comparisonModule?.announceResult?.(this);
  }

  /**
   * The options with what they leave to the page by name where a run reads
   * one of several (a result of Compute, the newest), which the run names in
   * them first; the options themselves by default.
   * @returns {Object}
   */
  optionsRead() {
    return structuredClone(this._requireOptions());
  }

  /**
   * What the shown result says of every gene it tested, for an analysis that
   * reads it (Enrichment): the result as a session keeps it, the options it
   * is shown with and the matrix tested; null without a result, and for an
   * analysis that tests no genes.
   * @returns {{analysis: 'markers'|'differential', result: any, options: Object, matrix: string}|null}
   */
  testedGenes() {
    return null;
  }

  /** Whether a run now gives another result than the one shown (`getStanding`), as last checked (`_updateStale`). */
  runGivesAnother() {
    return this._lastResult !== null && this._runGivesAnother;
  }

  /** Why Run is refused now, as the Run row says it, or null. */
  runBlocker() {
    if (this._namesGiven() !== null) return READING_NAMES_LINE;
    return this._runBlockerNow(this._optionsTaken())?.sentence ?? null;
  }

  /**
   * The shown result for a session or the history, with what it was
   * computed on; without one, the record of a result a shared session left
   * out (`importLeftOutResult`), or null. A stale one is kept too: its
   * provenance makes it stale again where it is restored. Subclasses encode
   * what the run made (`_exportResult`), never what is drawn of it, which
   * follows the page; once for what is kept (`_keptParts`) and the plot
   * options: the history captures the analyses with every step, and the same
   * encoded arrays each time let it compare and hash an unchanged result
   * without reading it.
   * @returns {null|{kind: string, version: number, payload: unknown, provenance: Object}|{kind: string, leftOut: true, provenance: Object|null}}
   */
  exportResult() {
    if (this._lastResult === null || this._resultInputs === null) {
      return this._leftOutResult === null ? null : structuredClone(this._leftOutResult);
    }
    const result = this._lastResult;
    const exported = this._exportedResult;
    if (exported === null || exported.options !== result.options || this._keptParts().some(part => exported.result[part] !== result[part])) {
      this._exportedResult = { result, options: result.options, envelope: this._exportResult() };
    }
    const { envelope } = this._exportedResult;
    return envelope === null ? null : { ...envelope, provenance: structuredClone(this._resultInputs.provenance) };
  }

  /**
   * Restore the record of a result a shared session left out
   * (`shared/analysis-result-session.js`): no result is shown, and the
   * record is what the analysis gives a session and the history until it
   * has a result again, so the state restored is the state shown. Opening
   * the file runs it again (`session/recompute-results.js`).
   * @param {{kind: string, leftOut: true, provenance: Object|null}} record
   * @returns {Promise<void>}
   */
  async importLeftOutResult(record) {
    if (!isLeftOutResult(record)) throw new ContractError('analysis-form-left-out', `${this._getTitle()}: a result left out must be {kind, leftOut: true, provenance}`);
    await this._discardFormResult();
    this._leftOutResult = structuredClone(record);
  }

  /** The shown result as a session envelope, or null of an analysis that keeps none. @protected */
  _exportResult() {
    return null;
  }

  /**
   * The parts of a shown result that its run made: what a session keeps of
   * it and a rename names anew (`shared/result-names.js`). The rest is drawn
   * of them, with the names, the order and the colors its fields have now.
   * @returns {ReadonlyArray<string>}
   * @protected
   */
  _keptParts() {
    return [];
  }

  /**
   * The expression values a run of these options reads its genes in: the
   * one declaration its provenance records (a result goes stale only when
   * they would change, `_currentProvenance`), its values line says
   * (`_valuesNote`) and an agent reads (`computed_on.values`).
   * `{transform, note}`: the transform the matrix it reads is shown in
   * (`DataLayer.expressionTransformOf`, the "Expression matrix" option's,
   * else the mapped one's), `note` null; for an analysis that tests its
   * genes (`_genesValues`), the test's (`DataLayer.testTransformOf`: counts
   * normalized and log1p), `note` saying so when that is not what is shown;
   * or, for an analysis that reads its
   * genes as stored whatever the setting (pseudobulk, UCell: an override),
   * the values as stored and its values line (`{text, detail}`: a few words,
   * and the sentence saying why). Null for a run that reads no gene values
   * (`_genesValues`).
   *
   * @param {Object} options
   * @returns {{transform: import('../../../../../data/expression-transform.js').ExpressionTransform, note: {text: string, detail: string}|null}|null}
   * @protected
   */
  _valuesRead(options) {
    const values = this._genesValues(options);
    if (values === null || typeof this.dataLayer?.expressionTransformOf !== 'function') return null;
    const matrix = this._matrixOf(options);
    const shown = this.dataLayer.expressionTransformOf(matrix);
    if (values !== 'test') return { transform: shown, note: null };
    const transform = this.dataLayer.testTransformOf(matrix);
    if (transformKey(transform) === transformKey(shown)) return { transform, note: null };
    const to = transform.target.rule === 'fixed' ? `, each cell to ${targetSumWords(transform.target.sum)}` : '';
    const read = transform.target.rule === 'clr' ? 'the counts of proteins' : 'counts';
    return {
      transform,
      note: {
        text: `Values: ${transformShortWords(transform)}`,
        detail: `${transformWords(transform)}${to}: a test of ${read} takes them so, as scanpy's and Seurat's do. ${placePath(PLACES.dataMapping, PLACES.expressionValues)} (${transformWords(shown)}) sets what the plots show.`,
      },
    };
  }

  /**
   * What the samples of the matrix a run reads hold, where that is not of
   * one kind and the run compares their values (one that says of itself how
   * it reads them, as UCell its ranks, does not); null otherwise.
   *
   * @param {Object} options
   * @returns {import('../../../../../data/anndata/probe.js').MixedValues|null}
   * @protected
   */
  _valuesMixed(options) {
    const read = this._valuesRead(options);
    return read === null || read.note !== null ? null : this.dataLayer?.matrixMixes?.(this._matrixOf(options)) ?? null;
  }

  /**
   * The "Expression matrix" a run of these options reads (`mapped`, or a
   * matrix by its name): the mapped one for an analysis without the option.
   * One that may leave it to Automatic says what that is.
   *
   * @param {Object} options
   * @returns {string}
   * @protected
   */
  _matrixOf(options) {
    return this._getOptionsSchema().keys.includes('matrix') ? options.matrix : 'mapped';
  }

  /**
   * Once what the matrices hold is known (`DataLayer.whenMatricesKnown`),
   * which decides the matrix read and the values a test reads it in; null
   * when it is, and for a run that reads no gene values.
   *
   * @param {Object} options
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<void>|null}
   * @protected
   */
  _whenMatricesKnown(options, signal = null) {
    return this._genesValues(options) === null ? null : this.dataLayer?.whenMatricesKnown?.(signal) ?? null;
  }

  /**
   * Once genes are read for some open cell (`DataLayer.whenGenesHeld`); null when they are, and for a run that reads no
   * gene values.
   *
   * @param {Object} options
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<void>|null}
   * @protected
   */
  _whenGenesHeld(options, signal = null) {
    return this._genesValues(options) === null ? null : this.dataLayer?.whenGenesHeld?.(signal) ?? null;
  }

  /**
   * Whether the form says the values its genes are read in (the values
   * line): an analysis with an "Expression matrix" option does.
   * @returns {boolean}
   * @protected
   */
  _showsValuesLine() {
    return this._getOptionsSchema().keys.includes('matrix');
  }

  /**
   * The values line under the form, as `{text, detail}`: "Values:
   * Normalized · log1p", words of a known length that fit the narrowest
   * panel, and in its (i) the values in full (the median target's number)
   * and where they are set, or an override's sentence (`_valuesRead`); then
   * what a fold change makes of them (`changeAhead`), which the line itself
   * says where the values are log1p ones, or are taken for such.
   * Null when the form has no values line or the run reads no gene values.
   * @param {Object} options
   * @returns {{text: string, detail: string, tone?: 'warning'}|null}
   * @protected
   */
  _valuesNote(options) {
    if (!this._showsValuesLine()) return null;
    const read = this._valuesRead(options);
    if (read === null) return null;
    const note = read.note ?? valuesNote(read.transform, {
      counts: this.dataLayer.matrixHoldsCounts(this._matrixOf(options)),
      mixed: this._valuesMixed(options),
      place: placePath(PLACES.dataMapping, PLACES.expressionValues),
    });
    const foldChange = this._foldChangeOf(options, read.transform);
    const change = foldChange === null ? null : changeAhead(foldChange);
    if (change === null) return note;
    // Values that are not of one kind are said before what a fold change makes of them.
    const own = read.note !== null || note.tone === 'warning' || change.short === null;
    return { ...note, text: own ? note.text : `Values: ${change.short}`, detail: `${note.detail} ${change.detail}` };
  }

  /**
   * The fold change of means a run of these options would report
   * (`DataLayer.foldChangeOf`), its genes read as `transform`; null for one
   * that reports none.
   *
   * @param {Object} options
   * @param {import('../../../../../data/expression-transform.js').ExpressionTransform} transform
   * @returns {import('../../../operations/gene-statistics.js').FoldChange|null}
   * @protected
   */
  _foldChangeOf(options, transform) {
    return null;
  }

  /** `_valuesNote` of the options now, null when it cannot be said. @private */
  _valuesNoteNow() {
    if (this._options === null) return null;
    try {
      return this._valuesNote(this._options);
    } catch {
      // A matrix the dataset no longer offers: the options reconcile first.
      return null;
    }
  }

  /** Show the values line for the options now (a status line stays while empty). @private */
  _updateValuesLine() {
    if (this._valuesLine == null) return;
    const note = this._valuesNoteNow();
    this._valuesLine.set(note?.text ?? '', note?.detail ?? '', note?.tone ?? 'muted');
  }

  /**
   * A request ended: the Run row says again whether these options can run.
   * It says nothing of them while a request is under way, and a request can
   * be under way for long with no run (a result put back into a closed row
   * waits there to be drawn), so what changed meanwhile (a field the
   * dataset lost) is said when it ends.
   * @override
   */
  _finishAnalysisRequest(requestId) {
    const loading = this._isLoading;
    super._finishAnalysisRequest(requestId);
    if (loading && !this._isLoading) this._updateRunRow();
  }

  /** A run goes: this analysis's, or what it needs first (`_pressRun`). @private */
  _runGoes() {
    return this._stepsRun !== null || this.isRunning();
  }

  /** The line at Run says the run while it goes, and how it ended without a result. @override */
  _sayRun(said) {
    const turned = said?.state !== this._runSaid?.state;
    this._runSaid = said;
    this._runRow?.line.show(said?.state === 'running' ? said : null);
    if (turned) this._updateRunRow();
  }

  /**
   * What the line at Run says while no run goes, and whether Run is on. A
   * reason the options cannot run turns it off: the line says its first
   * sentence, which names nothing and fits the narrowest sidebar, the whole
   * is behind the line's (i) and in Run's tooltip. An option that names a
   * field the dataset no longer holds is said in as few words (`_goneWords`).
   * What needs correcting is a warning; what is still to choose, to read or
   * to run first is muted.
   * @protected
   */
  _updateRunRow() {
    this._updateValuesLine();
    if (this._runRow === null || this._options === null) return;
    const { button, line } = this._runRow;
    const goes = this._runGoes();
    const options = this._optionsTaken();
    this._runRow.cells.set(this.cellsLines());
    const refusal = this._isLoading ? null : this._namesGiven() !== null ? { sentence: READING_NAMES_LINE, asSet: false } : this._runBlockerNow(options);
    const blocker = refusal?.sentence ?? null;
    const gone = this._isLoading ? null : this._goneOption(this._options);
    // A box that shows what its option refuses holds Run once pressed (`_pressRun`), which takes the person there.
    const refused = this._isLoading ? null : this._optionsForm?.refused()?.reason ?? null;
    // What is worth knowing before a run; it never disables Run.
    const notice = gone !== null || blocker !== null || refused !== null || this._isLoading ? null : this._getRunNotice(options) ?? this._otherModalityNotice(options);
    const warning = notice?.warning ?? null;
    // The line has room for a few words; the whole is behind its (i).
    const whole = blocker ?? refused ?? warning ?? notice?.whole ?? notice?.text ?? '';
    const words = gone !== null ? gone.groups !== null ? goneWords(gone.label, gone.groups) : this._goneWords({ control: gone.label, deleted: gone.deleted })
      : blocker === null && refused !== null ? REFUSED_VALUE_LINE
        : warning !== null || notice?.whole !== undefined ? notice.text : firstSentence(whole);
    // A run that ended without a result says so until the form changes or it runs again.
    const ended = blocker === null && refused === null && !this._isLoading && this._runSaid !== null && this._runSaid.state !== 'running' ? this._runSaid : null;
    // A run that has just started leaves the line as it is until it is said (`jobs/job-watch.js`): one that is over at once changes nothing.
    if (ended !== null) line.say(ended.words, ended.tone, { sentence: ended.sentence });
    else if (!goes) line.say(words === whole ? words : words.replace(/\.$/, ''), gone !== null || refusal?.asSet === true || refused !== null || warning !== null ? 'warning' : 'muted', { sentence: words === whole ? null : whole });
    if (button === null) return;
    button.disabled = goes || blocker !== null;
    // For who waits for it to be over: a run that goes, not a reason, holds Run.
    if (goes) button.dataset.running = 'true';
    else delete button.dataset.running;
    if (blocker === null) button.removeAttribute('title');
    else button.title = blocker;
  }

  /**
   * What is worth knowing before these options run (memory a result would
   * hold beyond this device's share for analyses, how many of a file's genes
   * the data hold), or null. Never a refusal: `_getRunBlocker` refuses.
   * @param {Object} _options
   * @returns {{text: string, warning: string|null, whole?: string}|null} `warning`: the sentence behind the line where it
   *   warns; `whole`: the one behind it where it does not
   * @protected
   */
  _getRunNotice(_options) {
    return null;
  }

  /**
   * Export a settings-only snapshot for cloning/copying and sessions.
   * Results are exported by `exportResult`.
   * @override
   */
  exportSettings() {
    return structuredClone(this._heldSettings());
  }

  /** @override */
  _heldSettings() {
    const options = this._requireOptions();
    const plot = this._plotLook();
    return {
      options,
      ...this._groups.settings(options),
      ...this._heldPages(),
      view: { ...(plot === null ? {} : { plot }), ...this._exportViewState() },
    };
  }

  /**
   * Validate a settings record (exactly `{options, view}`, with
   * `selectedPages` where pages are chosen in it (`_heldPages`) and
   * `groupsOf` where an option names numbered clusters,
   * `shared/groups-held.js`) without applying it. The options are held to
   * their shape, never to what the dataset offers now: a state is put back
   * as it was, and a field or a category it names that the dataset lacks is
   * said on the Run row (`_goneReason`), where the person chooses another.
   * @protected
   */
  _requireSettings(settings) {
    requireExactKeys(
      settings,
      ['options', 'view', ...this._heldPageKeys(), ...(isPlainRecord(settings) && Object.hasOwn(settings, 'groupsOf') ? ['groupsOf'] : [])],
      `${this._getTitle()} settings`
    );
    this._requireHeldPages(settings, 'Form-based analysis selectedPages');
    if (!isPlainRecord(settings.view)) throw new ContractError('analysis-form-view', `${this._getTitle()} settings must hold its view`);
    if (settings.view.plot !== undefined) requirePlotLook(settings.view.plot);
    const schema = this._getOptionsSchema();
    const options = schema.normalize(settings.options, undefined, null, DRAFT);
    if (settings.groupsOf !== undefined) requireGroupsOf(settings.groupsOf, schema, options, this._getTitle());
    return { ...settings, options };
  }

  /**
   * A person's change of the options made outside the options form (Swap A
   * and B, Relax filters, the expanded view's display options): one step
   * (`analysis.<name>.set`) of the options that differ from `before`, as a
   * change in the form is.
   * @param {Object} before - The options before the change
   * @protected
   */
  _recordOptionsChange(before) {
    const after = this._requireOptions();
    const changed = Object.keys(after).filter(key => !sameOptionValue(before[key], after[key]));
    if (changed.length === 0) return;
    this._recordPersonChange('set', { options: Object.fromEntries(changed.map(key => [key, structuredClone(after[key])])) });
  }

  /**
   * How this analysis is shown, named as `analysis.view.set` names it
   * (`analysis/options/analysis-views.js`): whether "More options" of its
   * options form is open (`more`), the option groups open in it (`groups`,
   * in the schema's order), and what a subclass's result shows
   * (`_viewParams`).
   * @returns {Object}
   */
  getView() {
    const { more, groups } = this._optionsForm?.getView() ?? this._folds;
    return { more, groups: [...groups], ...this._viewParams() };
  }

  /** @override */
  getFolds() {
    const { more, groups } = this.getView();
    return more || groups.length > 0 ? { more, groups } : null;
  }

  /** A group the form no longer has is left out. @override */
  setFolds(folds) {
    const { more, groups } = folds ?? { more: false, groups: [] };
    this._folds = { more, groups: this._getOptionsSchema().groups.map(group => group.id).filter(id => groups.includes(id)) };
    this._optionsForm?.setView(this._folds);
  }

  /**
   * Change how this analysis is shown (`analysis.view.set`): only the keys
   * given. The whole of `partial` is checked before anything changes; a key
   * this analysis does not take, or a value it does not offer, is refused
   * with a TypeError or RangeError naming it. Nothing runs.
   *
   * @param {Object} partial
   * @returns {boolean} whether anything changed
   */
  setView(partial) {
    return this.prepareView(partial)();
  }

  /**
   * Check a `setView` whole and return what applies it (resolving whether
   * anything changed), so a caller can refuse for another reason (the
   * analysis is not shown) after the view is checked and before anything
   * changes.
   *
   * @param {Object} partial
   * @returns {() => boolean}
   */
  prepareView(partial) {
    if (!isPlainRecord(partial)) throw new ContractError('analysis-form-view', `${this._getTitle()} view must be an object`);
    const { more, groups, plot, ...rest } = partial;
    const applyPlot = this._preparePlotView(plot);
    const schema = this._getOptionsSchema();
    const groupIds = schema.groups.map(group => group.id);
    if (more !== undefined && typeof more !== 'boolean') throw new ContractError('analysis-form-view-more', `${this._getTitle()}'s "more" must be true or false`);
    if (groups !== undefined) {
      if (!Array.isArray(groups)) throw new ContractError('analysis-form-view-groups', `${this._getTitle()}'s "groups" must be a list of option groups`);
      for (const id of groups) {
        if (!groupIds.includes(id)) {
          throw namedError(RangeError, 'analysis-option-group-unknown', `${this._getTitle()} has no option group ${quoteName(id)}; its groups are ${listNames(groupIds)}.`);
        }
      }
    }
    const applyRest = this._prepareViewParams(rest);
    return () => {
      const before = this.getFolds();
      const current = this.getView();
      this.setFolds({ more: more ?? current.more, groups: groups ?? current.groups });
      const foldsChanged = !sameValue(before, this.getFolds());
      const restChanged = applyRest();
      const plotChanged = applyPlot();
      return foldsChanged || restChanged || plotChanged;
    };
  }

  /**
   * Check the `plot` part of a `setView` (options of the plot the expanded
   * view draws, by name) against the shown result's plot, and return what
   * applies it. An option the plot does not have, or a value it does not
   * take, is refused naming the options it has.
   * @protected
   * @param {Array<{option: string, value: unknown}>|undefined} plot
   * @returns {() => boolean}
   */
  _preparePlotView(plot) {
    if (plot === undefined) return () => false;
    const result = this._lastResult;
    if (!result?.plotType) throw Object.assign(new RangeError(this.resultNeeded()), { code: 'analysis-no-result' });
    const { optionSchema: schema = {}, moreOptionsIn } = PlotRegistry.get(result.plotType) ?? {};
    if (!Array.isArray(plot) || plot.length === 0) throw new ContractError('analysis-form-plot-options', `${this._getTitle()}'s "plot" must list options`);
    requirePlotOptions(schema, plot, `The plot of ${this._getTitle()}`, moreOptionsIn);
    return () => {
      const before = JSON.stringify(this._requestedPlotOptions ?? result.options ?? {});
      for (const { option, value } of plot) void this._applyPlotOptionChange(option, value);
      return JSON.stringify(this._requestedPlotOptions ?? result.options ?? {}) !== before;
    };
  }

  /**
   * A subclass's part of `getView()` (what its result shows), by name. @protected
   * @returns {Object}
   */
  _viewParams() {
    return {};
  }

  /**
   * Check a subclass's part of a `setView` (every key but `more` and
   * `groups`) and return what applies it (resolving whether anything
   * changed). A key the analysis does not take is refused here. @protected
   * @param {Object} rest
   * @returns {() => boolean}
   */
  _prepareViewParams(rest) {
    this._refuseOtherViews(rest, []);
    return () => false;
  }

  /**
   * Refuse a part of a `setView` that is none of the analysis's `own`. @protected
   * @param {Object} rest
   * @param {string[]} own - What this analysis takes beside what every form does
   */
  _refuseOtherViews(rest, own) {
    const other = Object.keys(rest).find(key => !own.includes(key));
    if (other === undefined) return;
    throw namedError(RangeError, 'analysis-form-view-unknown', `${this._getTitle()} has no view ${quoteName(other)}; it takes ${listNames(['more', 'groups', 'plot', ...own])}.`);
  }

  /**
   * Import a settings snapshot produced by exportSettings().
   * @override
   */
  importSettings(settings) {
    const validated = this._requireSettings(settings);
    const { plot = null, ...viewState } = validated.view;
    this._keptLook = plot;
    this._options = validated.options;
    // A state's names are those of its own renames, put back before it.
    this._pageNames = namesShown(this.dataLayer?.state ?? null);
    this._groups.restore(validated.groupsOf);
    this._importViewState(viewState);
    this._choosePages(validated.selectedPages ?? null);
    this._renderControls();
    this._updateStale();
  }

  /**
   * Open with what another analysis sends (`ComparisonModule.openAnalysis`):
   * the defaults with its `options` over them, every one chosen now; or
   * those it `set`s alone, the rest left as the person has them, with what
   * is said of them (clusters computed again since); and its pages if it
   * names them.
   * @param {{options?: Object, set?: Object, selectedPages?: string[]}} preset
   */
  async applyPreset(preset) {
    if (!isPlainRecord(preset)) throw new ContractError('analysis-form-preset', `${this._getTitle()} preset must be an object`);
    for (const key of Object.keys(preset)) {
      if (!['options', 'set', 'selectedPages'].includes(key)) {
        throw new ContractError('analysis-form-preset-key', `${this._getTitle()} preset has no "${key}"`);
      }
    }
    if (preset.options !== undefined && preset.set !== undefined) {
      throw new ContractError('analysis-form-preset-both', `${this._getTitle()} preset has options or set, not both`);
    }
    const options = preset.set === undefined ? this._getOptionsSchema().withDefaults(preset.options ?? {}, this._contextNow()) : null;
    if (preset.selectedPages !== undefined) this.onPageSelectionChange(preset.selectedPages);
    if (options === null) this.setOptions(preset.set);
    else this._setOptions(options, this._getOptionsSchema().keys);
  }

  /**
   * Which cells the shown result is of, as the option that says so holds it:
   * Automatic as what it stood for when it ran. Undefined for an analysis with
   * no such option.
   * @returns {string|undefined}
   */
  resultScope() {
    const options = this._resultInputs?.options ?? {};
    return options[scopeOptionOf(this._getOptionsSchema(), options)?.key];
  }

  /**
   * Go on from the shown result in another analysis ("Score as signature",
   * "Dot plot"): opened on genes of it, by the field its groups are of and on
   * the cells it is of, whatever that analysis was last set to. Refused where
   * those are a deleted page's: on any others it would be of other cells.
   * @param {string} modeId
   * @param {{geneSets: Array<{name: string, genes: string[]}>, groupBy: string|null, cells?: string}} of - `groupBy`:
   *   null for groups of no field, whose cells no option names
   * @protected
   */
  async _goOnIn(modeId, { geneSets, groupBy, cells = this.resultScope() }) {
    const page = groupBy === null ? null : pageNamedBy(cells);
    if (page !== null && !selectablePageIdSet(this.dataLayer.getPages()).has(page)) {
      throw namedError(RangeError, 'analysis-page-gone', 'the highlight page this result is of was deleted. Undo that, or run this analysis on other cells first.');
    }
    await this.comparisonModule.openAnalysis(modeId, { options: { geneSets, ...(groupBy === null ? {} : { groupBy, cells }) } });
  }

  // ===========================================================================
  // Abstract Methods - MUST be implemented by subclasses
  // ===========================================================================

  /**
   * Get page requirements for this analysis type
   * @static
   * @abstract
   * @returns {{ minPages: number, maxPages?: number, description?: string }}
   */
  static getRequirements() {
    throw Object.assign(new Error('static getRequirements() must be implemented by subclass'), { code: 'analysis-form-not-implemented' });
  }

  /**
   * Get the analysis title for display
   * @abstract
   * @returns {string}
   */
  _getTitle() {
    throw Object.assign(new Error('_getTitle() must be implemented by subclass'), { code: 'analysis-form-not-implemented' });
  }

  /**
   * Run the analysis implementation
   * @abstract
   * @param {Object} options - The validated options record
   * @param {number} requestId - Current analysis request generation
   * @param {import('../../../../jobs/cancellable-job.js').CancellableJob} job
   * @param {import('../../../shared/held-cells.js').HeldCells} cells - Every cell the run reads is one of these, taken as
   *   Run was pressed; their `sample`, of a run made in passes, is the first pass's
   * @param {Object|null} [again] - What the result this run makes again was computed on (its provenance), null for a new one
   * @returns {Promise<Object|null>} Analysis result object; `genesBy`: the table of gene names it found its genes by (`shared/result-provenance.js`)
   */
  async _runAnalysisImpl(options, requestId, job, cells, again) {
    throw Object.assign(new Error('_runAnalysisImpl() must be implemented by subclass'), { code: 'analysis-form-not-implemented' });
  }

  // ===========================================================================
  // Default and Optional Override Methods
  // ===========================================================================

  /**
   * Get CSS class prefix for this analysis type
   * Override for custom class names
   * @returns {string}
   */
  _getClassName() {
    return 'form-analysis';
  }


  /**
   * What a finished run's card says came of it: `line`, a few words on its
   * one line (`412 significant genes`), and `message`, the whole of it
   * behind its (i), where that is more. Null: how long it took.
   * @param {Object} [_result] - The result shown
   * @returns {{line: string, message?: string}|null}
   */
  _getOutcome(_result) {
    return null;
  }

  /**
   * Show analysis result
   * @abstract
   * @param {Object} result - Analysis result from _runAnalysisImpl()
   * @param {number} requestId - Current analysis request generation
   */
  async _showResult(result, requestId) {
    throw Object.assign(new Error('_showResult() must be implemented by subclass'), { code: 'analysis-form-not-implemented' });
  }

  /**
   * What a result is of, as its expanded view is headed and its files are
   * named: the analysis, what it compared or read, and its cells where they
   * are not every open one, which tell two results of the same groups apart.
   * @param {Object|null} result
   * @returns {string}
   * @private
   */
  _titleOf(result) {
    const title = result?.title || this._getTitle();
    const cells = this._cellsInTitle();
    const within = cells === null ? '' : ` in ${cells}`;
    return result?.subtitle ? `${title}: ${result.subtitle}${within}` : `${title}${within}`;
  }

  /**
   * The name a file of a result is written under, without its extension:
   * what the result is of, as its expanded view is headed, so a table lies
   * beside its picture and two results' files are told apart.
   * @param {Object|null} result - The result as it is shown; of a file that holds more than its picture shows, under the
   *   subtitle of all of it
   * @param {string|null} [part] - What of the result the file holds, where it is not the picture nor the table of it
   * @returns {string}
   * @protected
   */
  _fileNameOf(result, part = null) {
    return `${this._titleOf(result).replaceAll(': ', ', ')}${part === null ? '' : `, ${part}`}`;
  }

  /**
   * The name of the cells the result on screen is of (`cellsOfResult`), for
   * its title; null of every open cell, and where its own words name them.
   * @returns {string|null}
   * @protected
   */
  _cellsInTitle() {
    return this._cellsOf?.name ?? null;
  }

  /** The expanded view's title names them too. @override */
  _showCellsOf(of) {
    super._showCellsOf(of);
    if (this._modal !== null) this._modal._title.textContent = this._titleOf(this._viewedResult());
  }

  /**
   * The result's plot panel: exports named by what the result is of, its table as
   * the CSV, a stale result's exports refused, and `_modal` following the
   * expanded view.
   * @private
   */
  _createPlotPanel() {
    return createPlotPanel({
      notifications: this._notifications,
      fileName: () => this._fileNameOf(this._viewedResult()),
      table: () => this.tableFile(),
      toFigure: how => this.comparisonModule.addToFigure(this, how),
      whileBusy: (region, run) => this._whileBusy(region, run),
      track: (task, context, how) => this._trackInteractiveTask(task, context, how),
      whyNotSaved: format => this._whyNotSaved(format),
      otherVersion: () => this.otherVersion(),
      onOpen: modal => {
        this._modal = modal;
        this._sayInExpanded(modal);
      },
      onClose: modal => {
        if (this._modal !== modal) return;
        this._modal = null;
        this._sayInExpanded(null);
        this._dropDisplayForm();
      }
    });
  }

  /**
   * The element the preview of `containerId` is drawn in: the one drawn in
   * last while it is still in the result container, else a new one there
   * (the container emptied first).
   */
  _previewHostFor(containerId) {
    if (!(this._resultContainer instanceof HTMLElement)) {
      throw new ContractError('analysis-preview-container',
        'Analysis preview requires an initialized result container'
      );
    }
    if (
      typeof containerId !== 'string' ||
      containerId.length === 0 ||
      containerId.trim() !== containerId
    ) {
      throw new ContractError('analysis-preview-container', 'Analysis preview container ID must be exact text');
    }
    const kept = this._previewPlotHost;
    if (
      kept instanceof HTMLElement &&
      kept.isConnected !== false &&
      kept.parentNode?.parentNode === this._resultContainer
    ) {
      return kept;
    }
    this._resultContainer.innerHTML = '';
    const previewContainer = document.createElement('div');
    previewContainer.className = 'analysis-preview-container';
    const host = document.createElement('div');
    host.className = 'analysis-preview-plot-host';
    host.id = containerId;
    previewContainer.appendChild(host);
    this._resultContainer.appendChild(previewContainer);
    this._previewPlotHost = host;
    return host;
  }

  /**
   * Render an analysis preview and, once it has a plot, the control that opens
   * the full view.
   *
   * The expand affordance belongs to the preview, so it is rendered here,
   * once, for every mode: the preview container's `clickable` shortcut is a
   * bare click listener on a `<div>` with `tabindex="-1"` and no role, which
   * leaves the expanded view unreachable by keyboard and unannounced.
   *
   * @param {Object} options
   * @param {Object} options.result - Analysis result to plot: the result
   *   itself (its Expand opens once this very result is published).
   * @param {number} options.requestId - Owning analysis request.
   * @param {string} options.containerId - Exact id for the plot host.
   * @param {boolean} [options.expandable=false] - Offer the full-view control.
   * @param {number|null} [options.height=null] - Fixed preview height in px, of
   *   a plot that does not say its own (`ui/components/plot-room.js`).
   * @returns {Promise<HTMLElement|null>} The rendered candidate, or null.
   */
  async _renderPreviewPlot({
    result,
    requestId,
    containerId,
    expandable = false,
    height = null
  }) {
    if (typeof expandable !== 'boolean') {
      throw new ContractError('analysis-preview-expandable', 'Analysis preview expandable must be a boolean');
    }
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    if (
      result === null ||
      typeof result !== 'object' ||
      Array.isArray(result) ||
      typeof result.plotType !== 'string' ||
      result.plotType.length === 0
    ) {
      throw new ContractError('analysis-preview-result',
        'Analysis preview requires an exact result and plot type'
      );
    }
    const host = this._previewHostFor(containerId);
    this._resultContainer.hidden = false;
    const drawing = this._previewDrawing(result, result.options);
    const room = previewRoom(host, drawing);
    const candidate = await this._plotPanel.render({
      host,
      height: room === null ? height : room.height,
      minWidth: room?.minWidth || null,
      isCurrent: () => this._isCurrentAnalysisRequest(requestId),
      onWaiting: () => {
        if (this._drawing?.requestId === requestId) this._drawing.onWaiting();
      },
      drawing: this._withMarks(drawing, result)
    });
    if (candidate === null) return null;
    if (this._isCurrentAnalysisRequest(requestId)) {
      this._previewRoom.stand(host, drawing);
      if (expandable) this._renderPreviewExpandAction(result);
    }
    return candidate;
  }

  /**
   * Draw the preview again, in the room its plot takes now.
   * @protected
   * @param {Object} result
   * @param {Object} options - Its plot's
   * @param {() => boolean} isCurrent
   */
  _paintPreview(result, options, isCurrent) {
    const drawing = this._previewDrawing(result, options);
    this._previewRoom.stand(this._previewPlotHost, drawing);
    return this._paint('preview', drawing, result, { isCurrent });
  }

  /** What the preview draws of a result with the options of its plot. @private */
  _previewDrawing(result, options) {
    return figureOf({ ...result, options: structuredClone(this._previewOptions(result, options ?? {})) });
  }

  /**
   * The options the preview draws the plot with: those of the result, unless
   * the analysis leaves something out of the narrow panel.
   * @protected
   * @param {Object} _result
   * @param {Object} options
   * @returns {Object}
   */
  _previewOptions(_result, options) {
    return options;
  }

  /**
   * Put the full-view control below the preview it opens.
   *
   * `.analysis-actions` already carries the row's layout, so nothing here sets
   * geometry inline.
   *
   * @returns {HTMLButtonElement} The rendered expand button.
   * @protected
   */
  _renderPreviewExpandAction(result) {
    if (!(this._resultContainer instanceof HTMLElement)) {
      throw new ContractError('analysis-preview-container',
        'Analysis preview requires an initialized result container'
      );
    }
    // A result that lands while the last one is shown keeps its Expand: the
    // same button follows the new result, so a press on it as a result
    // lands keeps its click (`ui/core/press-hold.js`).
    const kept = this._previewExpand ?? null;
    if (kept !== null && kept.button.parentElement?.parentElement === this._resultContainer) {
      kept.result = result;
      this._syncPreviewExpand();
      return kept.button;
    }
    const priorActions = this._resultContainer.querySelector('.analysis-actions');
    if (priorActions !== null) priorActions.remove();

    const actions = document.createElement('div');
    actions.className = 'analysis-actions';
    const expandBtn = this._plotPanel.expandButton(opener => this._openExpandedView(opener));
    this._previewExpand = { button: expandBtn, result };
    this._syncPreviewExpand();
    actions.appendChild(expandBtn);
    this._resultContainer.appendChild(actions);
    return expandBtn;
  }

  /**
   * The full view shows the result on screen (`_viewedResult`): its preview
   * is drawn first and the result is published once its drawing has
   * committed, so Expand waits for that (a click in between would say
   * "Expanded analysis view requires a completed analysis result").
   * @private
   */
  _syncPreviewExpand() {
    const { button, result } = this._previewExpand;
    const shown = this._viewedResult() === result;
    button.disabled = !shown;
    button.title = shown ? 'Open in full view with statistics and export options' : 'Opens once the result is drawn';
  }

  _registerFormDestroyTask(task) {
    if (!task || typeof task.then !== 'function') {
      return Promise.resolve(task);
    }
    this._formDestroyTasks ??= new Set();
    const ownedTask = Promise.resolve(task);
    this._formDestroyTasks.add(ownedTask);
    void ownedTask.catch(() => {});
    return ownedTask;
  }

  // ===========================================================================
  // The expanded view
  // ===========================================================================

  /**
   * Open the expanded view of the result on screen: its options, plot,
   * statistics and annotations (the `_renderModal*` methods), through the
   * plot panel.
   *
   * @param {HTMLElement} opener - The control that opens it
   */
  async _openExpandedView(opener) {
    const result = this._viewedResult();
    if (!result) {
      throw Object.assign(new Error(
        'Expanded analysis view requires a completed analysis result'
      ), { code: 'analysis-expanded-no-result' });
    }
    const rendered = await this._plotPanel.expand({
      opener,
      fill: modal => this._renderExpandedViewContent(modal, result)
    });
    // An unrendered view is closed only when its result was discarded and
    // nothing replaced it. A newer result supersedes this render but owns
    // the same overlay: `_publishAnalysisResult()` is drawing it right now.
    if (!rendered && this._modal !== null && this._viewedResult() === null) {
      await this._plotPanel.closeExpanded();
    }
  }

  /**
   * Draw one result into an already-open expanded view.
   *
   * Everything the overlay shows comes from the result it is given: title,
   * options panel, plot, summary statistics and annotations. Keeping them in
   * one place is what lets the overlay be *re-drawn* when a new result arrives,
   * instead of only when it is first opened.
   *
   * The overlay body is `aria-busy` for the whole render, Plotly loading
   * included.
   *
   * @param {Object} modal - The open analysis modal.
   * @param {Object} result - The result to draw.
   * @returns {Promise<boolean>} False when ownership changed mid-render.
   * @protected
   */
  async _renderExpandedViewContent(modal, result) {
    return this._whileBusy(
      modal._body,
      () => this._drawExpandedViewContent(modal, result)
    );
  }

  /** @private */
  async _drawExpandedViewContent(modal, result) {
    modal._title.textContent = this._titleOf(result);

    // The options column, decided before the plot is laid out in the room it leaves.
    this._renderModalOptions(modal._optionsContent);
    offerPanes(modal, ['options']);
    // An option of the shown result's plot changed from here on draws the plot itself, and what stands beside it.
    const optionsShown = this._optionRenderRevision;
    const isCurrent = () => (
      !this._isDestroyed &&
      this._modal === modal &&
      this._viewedResult() === result &&
      (this._lastResult !== result || this._optionRenderRevision === optionsShown)
    );

    await loadPlotly();
    if (!isCurrent()) return false;

    await this._renderModalPlot(modal._plotContainer, { isCurrent, modal, result });
    return this._drawBesidePlot(modal, isCurrent);
  }

  /**
   * What stands beside the expanded view's plot: its facts and files, and its
   * table. The plot before them took its time, so a press may have begun on
   * them meanwhile: they are made anew once it has ended (`_afterPress`).
   * @param {Object} modal
   * @param {() => boolean} isCurrent - Whether they are still wanted
   * @returns {Promise<boolean>} False when they are not
   * @protected
   */
  async _drawBesidePlot(modal, isCurrent) {
    await this._afterPress();
    if (!isCurrent()) return false;
    this._renderModalStats(modal._statsContent);
    this._renderModalAnnotations(modal._annotationsContent);
    return true;
  }

  /**
   * Show a result restored from a session through the same render path a
   * fresh run takes, so the two draw identically.
   *
   * The result is this UI's current one once this resolves; its plot is
   * drawn as soon as its panel can draw (`_drawOnceShown`), which nothing
   * waits for.
   *
   * @param {Object} result - The decoded result, shaped as `_runAnalysisImpl`
   *   returns it.
   * @param {Object} provenance - What it was computed on, as saved with it
   *   (`shared/result-provenance.js`): compared with the page now, it says
   *   whether the restored result is current.
   * @returns {Promise<void>}
   * @protected
   */
  async _restoreAnalysisResult(result, provenance) {
    if (this._isDestroyed) {
      throw Object.assign(new Error(`${this.constructor.name} was destroyed before its result was restored`), { code: 'analysis-form-destroyed' });
    }
    if (!isPlainRecord(result) || !Object.hasOwn(result, 'data')) {
      throw new ContractError('analysis-result-object', 'A restored analysis result must be an object with data');
    }
    requireProvenance(provenance);
    const look = this._keptLook?.plotType === result.plotType ? this._keptLook.options : {};
    requirePlotOptions(PlotRegistry.get(result.plotType)?.optionSchema ?? {}, Object.entries(look).map(([option, value]) => ({ option, value })), `The plot of ${this._getTitle()}`);
    this._giveLook(result, look);
    await this._discardFormResult();
    const requestId = this._startAnalysisRequest();
    if (requestId === null) {
      throw Object.assign(new Error(`${this.constructor.name} could not start restoring its result`), { code: 'analysis-form-not-restored' });
    }
    const releaseBusy = this._claimBusy();
    try {
      this._showCellsOf(this._cellsOfResult(provenance));
      await this._publishAnalysisResult(result, requestId);
      // A restored result is drawn with the options restored with it, and
      // is current exactly when what it was computed on is the page's now.
      this._resultInputs = {
        options: structuredClone(this._optionsTaken(this._requireOptions(), provenance.options)),
        provenance: structuredClone(provenance)
      };
      this._drawnLooks = this._looksNow();
      this._updateStale();
      if (this.onResultChange !== null && this.onResultChange !== undefined) {
        this.onResultChange(result);
      }
    } finally {
      releaseBusy();
      this._finishAnalysisRequest(requestId);
    }
    this._drawOnceShown('The restored result');
  }

  /**
   * Publish a completed analysis as this UI's current result.
   *
   * The overlay follows the result: changing the inputs with it open draws it
   * again, so the sidebar preview and the overlay never show different
   * results at the same time. Detailed analysis refreshes its open modal
   * through `_updateModal`; this is the counterpart for every form-based
   * mode.
   *
   * @param {Object} result - The newly completed result.
   * @param {number|null} [requestId] - Owning analysis request, when there is one.
   * @returns {Promise<void>}
   * @protected
   */
  async _publishAnalysisResult(result, requestId = null) {
    this._provisional = null;
    this._redrawOwed = false;
    this._lastResult = result;
    this._keptLook = null;
    this._runGivesAnother = false;
    this._watchComputed();
    if (this._previewExpand?.result === result) this._syncPreviewExpand();
    this._leftOutResult = null;
    this._publishedStale = false;
    // Every result is of the open cells: say how they were chosen, and on
    // which of them genes were read (`_resultGeneSample`).
    this._showCellChoice(this._openCells(), this._resultGeneSample(result));
    this._publishDerivedResultsSafely(result);
    this._currentPageData = result.data || result;
    this._requestedPlotOptions = structuredClone(result.options || {});
    await this._followInExpandedView(result, requestId);
  }

  /**
   * Draw the result now on screen into the expanded view, when it is open.
   * @param {Object} result
   * @param {number|{display: number}|null} requestId - Its request, when there is one
   * @returns {Promise<void>}
   * @private
   */
  async _followInExpandedView(result, requestId) {
    const modal = this._modal;
    if (modal === null || modal === undefined) return;
    if (requestId !== null && !this._isCurrentAnalysisRequest(requestId)) return;

    try {
      await this._renderExpandedViewContent(modal, result);
    } catch (error) {
      // A stale overlay is worse than no overlay: it shows a result the user
      // has already replaced. Close it and say why, rather than reporting the
      // analysis — which succeeded — as failed. A teardown failure on top of
      // the render failure is reported alongside it, never in place of it.
      if (this._modal === modal) this._modal = null;
      let cleanupError = null;
      try {
        await closeModal(modal);
      } catch (closeFailure) {
        cleanupError = closeFailure;
      }
      const reported = cleanupError === null
        ? combineErrors([error], '')
        : new AggregateError(
          [error, cleanupError],
          'Expanded view refresh and its teardown both failed'
        );
      this._notifications.error(
        `Expanded view could not follow the new result: ${reported.message}`,
        { category: 'analysis', title: 'Analysis error' }
      );
    }
  }

  /**
   * Show a result its run still writes on (Enrichment's, while its smallest
   * p-values settle): drawn as a finished one is, in the panel and in the
   * expanded view, and nothing else. It is not published: a session, the
   * history, an export and an agent have the result before it until the run
   * ends. A run that ends without a result takes it off the screen
   * (`_withdrawProvisional`).
   *
   * @param {Object} result - What the run gives when it is done
   * @param {number} requestId - The run's
   * @returns {Promise<void>}
   * @protected
   */
  async _showProvisional(result, requestId) {
    await this._afterPress();
    if (!this._isCurrentAnalysisRequest(requestId)) return;
    this._provisional = this._withShownLook(result);
    await this._draw(result, requestId);
    if (this._provisional === result) await this._followInExpandedView(result, requestId);
  }

  /** The run of the result on screen left none: the result before it is drawn again, or nothing is. @private */
  async _withdrawProvisional() {
    this._provisional = null;
    if (this._lastResult === null) await this._hideResult();
    else await this._redrawForDisplay();
  }

  /**
   * A gene of a result as a button: choosing it colors the cells by the
   * gene, through the sidebar's gene selector (`ComparisonModule.colorByGene`).
   *
   * @param {string} gene
   * @param {import('../../components/press-answer.js').PressLine} [line] - Of the files of the table it stands in (`PlotPanel.colorMap`)
   * @returns {HTMLButtonElement}
   * @protected
   */
  _createGeneButton(gene, line) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'analysis-gene-link';
    button.textContent = gene;
    button.title = `Color cells by ${gene}`;
    button.addEventListener('click', () => {
      void this._plotPanel.colorMap(button, gene, how => this.comparisonModule.colorByGene(gene, how), line);
    });
    return button;
  }

  /**
   * Draw the result's plot in the open expanded view. An analysis that
   * draws it otherwise overrides this.
   * @param {HTMLElement} container - The view's plot container
   * @param {{isCurrent?: () => boolean, modal?: HTMLElement, result?: Object, options?: Object}} [context] - `options`:
   *   the plot's, where they are not the result's yet
   * @returns {Promise<HTMLElement|null>} The committed plot, or null when superseded
   */
  async _renderModalPlot(
    container,
    {
      isCurrent = () => true,
      result = this._viewedResult(),
      options = result?.options
    } = {}
  ) {
    if (!result?.plotType || !result?.data) {
      throw Object.assign(new Error('Modal plot rendering requires exact plotType and data'), { code: 'analysis-plot-request' });
    }
    return this._paint('expanded', this._figureOf({ ...result, options }, sizeOf(container)), result, { isCurrent });
  }

  /**
   * What the marks of a shown result's plot do when they are pressed, put on
   * the plot each time it is drawn (a slot's `onRendered`, which returns what
   * takes it off again); null for a plot whose marks do nothing. What a mark
   * says when pointed at is the plot type's own label, never a listener.
   * @protected
   * @param {Object} _result - A shown result
   * @param {string} _plotType - The plot drawn of it, which `_figureOf` may choose
   * @returns {((plot: HTMLElement) => (() => void)|null)|null}
   */
  _marksOf(_result, _plotType) {
    return null;
  }

  /** A figure of a result with what its marks do (`_marksOf`). @private */
  _withMarks(figure, result) {
    const onRendered = this._marksOf(result, figure.plotType);
    return onRendered === null ? figure : { ...figure, onRendered };
  }

  /**
   * Draw a figure of a result again into a view already drawn, with what its
   * marks do: every redraw goes this way, whatever asked for it.
   * @protected
   * @param {'preview'|'expanded'} view
   * @param {import('../../../plots/plot-picture.js').FigureDrawing} figure
   * @param {Object} result - The shown result it is of
   * @param {{isCurrent?: () => boolean}} [how] - As the panel's `paint`
   */
  _paint(view, figure, result, how) {
    return this._plotPanel.paint(view, this._withMarks(figure, result), how);
  }

  /**
   * The drawing of a shown result at `size`, in CSS px: what the expanded
   * view draws, and a picture of the analysis (`figure`). `figureOf` unless
   * the analysis draws otherwise.
   * @protected
   * @param {Object} result - A shown result (`_lastResult`)
   * @param {{width: number, height: number}} _size
   * @returns {import('../../../plots/plot-picture.js').FigureDrawing|null} Null when the result draws no plot
   */
  _figureOf(result, _size) {
    return figureOf(result);
  }

  /**
   * The plot of the shown result as it is drawn at `size` (a picture of
   * this analysis, `analysis.picture`); null when no result is shown or it
   * draws no plot.
   * @param {{width: number, height: number}} size - In CSS px
   * @returns {import('../../../plots/plot-picture.js').FigureDrawing|null}
   */
  figure(size) {
    const result = this._lastResult;
    return result === null || result === undefined ? null : this._figureOf(result, size);
  }

  /**
   * The expanded view's options: the analysis's display options (those that
   * only change how its result is drawn, `_isDisplayOption`) as a form of
   * their own, then the plot's own options; nothing when there is neither,
   * and the view then offers no options column (`modal.js` `offerPanes`).
   * Every change shows them again: a control still offered stays, with its
   * focus.
   * @param {HTMLElement} container - Modal options container
   * @param {Object} [plotOptions] - The plot options to show
   */
  _renderModalOptions(container, plotOptions = this._viewedResult()?.options ?? {}) {
    const plotType = this._viewedResult()?.plotType ?? null;
    const display = this._options === null ? null : this._displayOptionsSchema();
    if (plotType !== null) {
      renderPlotOptions(container, plotType, plotOptions, this._handlePlotOptionChange, { pageData: this._viewedResult().data });
    } else {
      clearPlotOptions(container);
    }
    if (display === null || this._displayForm?.container !== container) this._dropDisplayForm();
    if (display === null) return;
    const value = Object.fromEntries(display.keys.map(key => [key, this._options[key]]));
    if (this._displayForm !== null) {
      const { form: shown } = this._displayForm;
      shown.setContext(this._contextNow());
      if (!sameJson(shown.getValue(), value)) shown.setValue(value);
      return;
    }
    const form = renderOptionsForm({
      schema: display,
      value,
      context: this._contextNow(),
      onChange: (record, key) => {
        const before = this._requireOptions();
        this._options = { ...this._options, ...record };
        this._optionsForm?.setValue(this._options);
        this._handleOptionsChanged(key);
        // The display options are the analysis's options: a step, as in the panel.
        this._recordOptionsChange(before);
      }
    });
    form.root.classList.add('analysis-modal-display');
    container.prepend(form.root);
    this._displayForm = { container, form };
  }

  /** Take the display options' form out of the expanded view: the view closed, or its result offers none. */
  _dropDisplayForm() {
    this._displayForm?.form.destroy();
    this._displayForm = null;
  }

  /**
   * The expanded view's plot options as a step names them, as the options
   * column labels them ("Transform set to z-score", "Show values set to on"):
   * `entries` are `analysis.view.set`'s `plot` (`{option, value}`), named by the
   * shown result's plot type; an option it does not declare keeps its name.
   *
   * @param {Array<{option: string, value: *}>} entries
   * @returns {string[]}
   */
  plotOptionWords(entries) {
    const plotType = this._lastResult?.plotType ?? null;
    const schema = plotType === null ? {} : (PlotRegistry.get(plotType)?.optionSchema ?? {});
    return entries.map(({ option, value }) => {
      const entry = Object.hasOwn(schema, option) ? schema[option] : null;
      const label = entry?.label ?? option;
      const valueText = entry?.type === 'checkbox'
        ? (value ? 'on' : 'off')
        : entry?.type === 'pairs' ? (value.length === 0 ? 'none' : value.map(pair => pair.join(' – ')).join(', '))
        : (Array.isArray(entry?.options) ? entry.options.find(choice => choice.value === value)?.label : undefined)
          ?? (value === null || value === '' ? 'automatic' : String(value));
      return `${label} set to ${valueText}`;
    });
  }

  /**
   * The display options as their own form for the expanded view, or null
   * when the analysis has none. @private
   */
  _displayOptionsSchema() {
    if (this._displaySchema === undefined) {
      const schema = this._getOptionsSchema();
      const keys = schema.keys.filter(key => this._isDisplayOption(key));
      this._displaySchema = keys.length === 0
        ? null
        : subsetOptions(schema, { id: `${schema.id}Display`, keys, outer: () => this._requireOptions() });
    }
    return this._displaySchema;
  }

  /**
   * Publish one requested option intent without choosing how its dependent
   * scientific state is recomputed. Specialized analyses can own that
   * recomputation before starting a plot render.
   * @param {string} key
   * @param {*} value
   * @returns {{revision: number, requestedOptions: Object}|null}
   */
  _preparePlotOptionChange(key, value) {
    if (!this._lastResult) return;
    const requestedOptions = {
      ...(
        this._requestedPlotOptions ??
        this._lastResult.options ??
        {}
      ),
      [key]: value
    };
    this._requestedPlotOptions = structuredClone(requestedOptions);

    // Re-render the options (the display options with them) to respect showWhen conditions
    if (this._modal?._optionsContent && this._lastResult.plotType) {
      this._renderModalOptions(this._modal._optionsContent, requestedOptions);
    }

    const revision = ++this._optionRenderRevision;
    return {
      revision,
      requestedOptions: structuredClone(requestedOptions)
    };
  }

  /**
   * Handle plot option changes from the modal options panel.
   * Keeps the result as source of truth and re-renders modal + preview.
   * @protected
   * @param {string} key
   * @param {*} value
   * @returns {Promise<void>|undefined}
   */
  _handlePlotOptionChange(key, value) {
    const task = this._applyPlotOptionChange(key, value);
    // An option of the plot the expanded view draws is part of how the result
    // is shown: a step (`analysis.view.set` with `plot`), recorded once it settles.
    this._recordPersonChange('view', { view: { plot: [{ option: key, value }] } });
    return task;
  }

  /**
   * Apply one option of the expanded view's plot and draw again, recording
   * nothing (a person's change records through `_handlePlotOptionChange`,
   * an action's through the dispatcher).
   * @protected
   * @param {string} key
   * @param {*} value
   * @returns {Promise<void>|undefined}
   */
  _applyPlotOptionChange(key, value) {
    const prepared = this._preparePlotOptionChange(key, value);
    if (prepared === null || prepared === undefined) return;
    return this._trackInteractiveTask(
      this._rerenderAfterOptionChange(
        prepared.revision,
        prepared.requestedOptions
      ),
      'Plot option update'
    );
  }

  /** Re-render plots and dependent panels after option changes. */
  async _rerenderAfterOptionChange(
    revision,
    requestedOptions = this._requestedPlotOptions
  ) {
    if (this._isDestroyed) return;
    if (revision !== this._optionRenderRevision) return;

    const result = this._lastResult;
    if (result === null || result === undefined) return;
    if (!result.plotType || !result.data) {
      throw Object.assign(new Error('Plot option updates require exact plotType and data'), { code: 'analysis-plot-request' });
    }

    if (!PlotRegistry.get(result.plotType)) {
      throw Object.assign(new Error(`Unknown plot option update type: ${result.plotType}`), { code: 'analysis-plot-type-unknown' });
    }

    if (requestedOptions === null || requestedOptions === undefined) {
      requestedOptions = structuredClone(result.options || {});
    }
    if (
      typeof requestedOptions !== 'object' ||
      Array.isArray(requestedOptions)
    ) {
      throw new ContractError('analysis-form-plot-options', 'Plot option update requires an exact options object');
    }

    // Update modal plot (if open)
    if (this._modal !== null) {
      const modal = this._modal;
      const isCurrent = () => (
        !this._isDestroyed &&
        this._modal === modal &&
        this._lastResult === result &&
        revision === this._optionRenderRevision
      );
      try {
        const committed = await this._renderModalPlot(modal._plotContainer, { modal, result, options: requestedOptions, isCurrent });
        if (committed === null) return;
        if (!(modal._statsContent instanceof HTMLElement)) {
          throw new ContractError('analysis-modal-element', 'Analysis modal must provide the _statsContent element');
        }
        if (!(modal._annotationsContent instanceof HTMLElement)) {
          throw new ContractError('analysis-modal-element', 'Analysis modal must provide the _annotationsContent element');
        }
        if (!await this._drawBesidePlot(modal, isCurrent)) return;
      } catch (error) {
        await throwAfterModalCleanup(
          this,
          modal,
          error,
          `${this.constructor.name} modal plot update`
        );
      }
    }

    // Update the preview (if drawn)
    if (this._plotPanel.hasPreview) {
      const previewCommitted = await this._paintPreview(result, requestedOptions, () => (
        !this._isDestroyed &&
        this._lastResult === result &&
        revision === this._optionRenderRevision
      ));
      if (previewCommitted === null) return;
    }
    if (revision !== this._optionRenderRevision) return;
    result.options = structuredClone(requestedOptions);
    this._requestedPlotOptions = structuredClone(requestedOptions);
  }

  /**
   * The expanded view's summary statistics; an analysis with none leaves the
   * pane empty, and the view does not offer it (`modal.js` `offerPanes`).
   * @param {HTMLElement} container - Modal stats container
   */
  _renderModalStats(container) {
    container.replaceChildren();
  }

  /**
   * The expanded view's statistical analysis; an analysis with none leaves
   * the pane empty, and the view does not offer it.
   * @param {HTMLElement} container - Modal annotations container
   */
  _renderModalAnnotations(container) {
    container.replaceChildren();
  }

  /**
   * The result's table as the file its expanded view's CSV button writes, and
   * the action `analysis.export` writes the same way: `{name, csv}` (the
   * file's name without `.csv`, `_fileNameOf`; its text or a Blob), or null with no result.
   * Each analysis gives its own table.
   * @param {{all?: boolean}} [_choice] - Marker genes: every gene of every group instead of the shown markers
   * @returns {Promise<{name: string, csv: string|Blob}|null>|{name: string, csv: string|Blob}|null}
   */
  tableFile(_choice) {
    throw Object.assign(new Error('tableFile() must be implemented by subclass'), { code: 'analysis-form-not-implemented' });
  }

  // ===========================================================================
  // Implemented Methods (from BaseAnalysisUI)
  // ===========================================================================

  /**
   * Initialize the analysis UI
   * @param {HTMLElement} container - Container for the UI
   */
  init(container) {
    this._standIn(container);
    this._render();
  }

  /**
   * Render the complete UI structure
   * @override
   */
  _render() {
    if (!this._container) return;

    this._container.innerHTML = '';
    // Use classList.add to preserve original classes (e.g., analysis-mode-content)
    this._container.classList.add(`${this._getClassName()}-panel`);

    // Form container
    this._formContainer = document.createElement('div');
    this._formContainer.className = `${this._getClassName()}-form-container`;
    this._container.appendChild(this._formContainer);

    // The shown result's one status line: what it says, the cells it used,
    // how the open cells were chosen and whether it is stale, the rest behind
    // its (i).
    this._container.appendChild(this._getResultLine().root);

    // Result container (hidden initially)
    this._resultContainer = document.createElement('div');
    this._resultContainer.className = `${this._getClassName()}-result-container`;
    this._resultContainer.hidden = true;
    this._container.appendChild(this._resultContainer);

    // Render form controls
    this._renderControls();
  }

  /**
   * Render the form: the lead (a page selector), the options, the Run row.
   * The options record lives on the UI, so a rebuild (collapsing and opening
   * the accordion) keeps every choice.
   * @override
   */
  _renderControls() {
    // Before the form goes: what a person gave stays theirs.
    this._optionsForm?.handOn();
    this._optionsForm?.destroy();
    this._optionsForm = null;
    this._pageSelector?.destroy();
    this._pageSelector = null;
    this._dropRunRow();
    this._formContainer.innerHTML = '';

    const validation = this.validateRequirements(this.getSelectedPages());
    if (!validation.valid) {
      this._formContainer.appendChild(createStatusLine({
        // Genes still being read is no problem: the form opens once they
        // are; no dataset open is a state, not a fault of this analysis.
        tone: validation.pending === true || validation.noDataset === true ? 'muted' : 'warning',
        text: validation.error || this.getRequirementText()
      }).root);
      return;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'analysis-form';
    this._renderFormLead(wrapper);

    const context = this._contextNow();
    const schema = this._getOptionsSchema();
    if (this._options === null) {
      this._requireOptions();
    } else {
      this._followPages();
      this._options = reconcileChoices(schema, this._options, context);
    }
    this._optionsForm = renderOptionsForm({
      schema,
      value: this._options,
      context,
      view: this._folds,
      onChange: (record, key) => {
        this._options = record;
        this._handleOptionsChanged(key);
        this._recordPersonChange('set', {
          options: key === null ? structuredClone(record) : { [key]: structuredClone(record[key]) }
        });
      },
      onRefused: () => this._updateRunRow(),
      onNaming: () => this._updateRunRow(),
      onViewChange: view => {
        // What the person opened or folded (`analysis.view.set`), the keys that changed.
        const before = this._folds;
        this._folds = view;
        const changed = {};
        if (before.more !== view.more) changed.more = view.more;
        if (JSON.stringify(before.groups) !== JSON.stringify(view.groups)) changed.groups = [...view.groups];
        if (Object.keys(changed).length > 0) this._recordPersonChange('view', { view: changed });
      }
    });
    wrapper.appendChild(this._optionsForm.root);
    this._decorateOptionsForm(this._optionsForm);

    // The values the genes are read in: the app's one setting, said here,
    // never an option of the analysis.
    this._valuesLine = null;
    if (this._showsValuesLine()) {
      this._valuesLine = createDetailedStatusLine({ tip: 'data-mapping-expression-values', label: 'About the values the genes are read in' });
      this._valuesLine.line.classList.add('analysis-values-line');
      wrapper.appendChild(this._valuesLine.root);
    }

    const runRow = document.createElement('div');
    runRow.className = 'analysis-run-row';
    const cells = createCellsLine();
    runRow.append(cells.root);
    let button = null;
    if (this._hasRun()) {
      button = createButton({
        label: 'Run',
        variant: 'primary',
        className: 'analysis-run-btn',
        onClick: () => this._pressRun()
      });
      button.setAttribute('aria-label', `Run ${this._getRunNoun()}`);
      button.setAttribute('aria-describedby', cells.root.id);
    }
    const line = createRunLine({ tip: 'analysis-before-run', label: 'About this run', run: button, onCancel: () => { this.cancelRun(); } });
    line.said.classList.add('analysis-run-reason');
    runRow.append(line.line, line.popover);
    if (button !== null) runRow.append(line.actions);
    wrapper.appendChild(runRow);
    this._runRow = { button, cells, line };
    if (this._runSaid?.state === 'running') line.show(this._runSaid);

    applyFormControlAccessibility(wrapper, this._controlScope);
    this._formContainer.appendChild(wrapper);
    this._updateRunRow();
  }

  /** @private */
  _dropRunRow() {
    this._runRow?.line.destroy();
    this._runRow = null;
  }

  /**
   * Run pressed, or a result's own advice taken (`options`: set first): the analysis's actions, as anyone's
   * (`ComparisonModule.requestRun`). A run of a form is started by nothing
   * else, so each is a step, and what it was set to is one before it, taken
   * back with it. Not while a box of the form shows what its option refuses, which gets the
   * keyboard (`renderOptionsForm` `holdRun`); the Run row says why. Its line
   * says the run from the press on, and Cancel stops what goes: a step the
   * run needs first, or its own job.
   * @param {Object|null} [options]
   * @protected
   */
  _pressRun(options = null) {
    if (this._isDestroyed || (options === null && this._optionsForm?.holdRun() === true)) return;
    const steps = new AbortController();
    this._stepsRun = steps;
    this._watchOfJob().begin(this._getTitle());
    this._updateRunRow();
    settleQuietly(Promise.resolve(this.comparisonModule.requestRun(this, options, { signal: steps.signal })).finally(() => {
      if (this._stepsRun === steps) this._stepsRun = null;
      if (this._isDestroyed) return;
      this._watchOfJob().ended();
      this._updateRunRow();
    }), `running ${this._getTitle()}`);
  }

  /** @override */
  cancelRun() {
    if (super.cancelRun()) return true;
    return this._stepsRun !== null && cancel(this._stepsRun, 'user', `${this._getTitle()} was canceled.`);
  }

  /**
   * The facts and the buttons of a result's cautions
   * (`stats/replicate-words.js`), for its line's (i).
   * @param {import('../../../stats/replicate-words.js').ReplicateCaution[]} cautions
   * @returns {{facts: import('../../../shared/result-facts.js').ResultFact[], actions: import('../../components/result-line.js').ResultAction[]}}
   * @protected
   */
  _cautionsSay(cautions) {
    return {
      facts: cautions.map(({ label, value, tone }) => ({ label, value, tone })),
      actions: cautions.filter(({ use }) => use !== null).map(({ use }) => ({
        label: use.label, onClick: () => this._pressRun(use.options)
      })),
    };
  }

  // ===========================================================================
  // Actions (`analysis/actions.js`): what an agent, a notebook or a replay does
  // ===========================================================================

  /** The options record (a copy). */
  getOptions() {
    return structuredClone(this._requireOptions());
  }

  /** The keys of the options a run does not read as the others stand now: the form does not show them. */
  getOptionsNotRead() {
    const schema = this._getOptionsSchema();
    const options = this._requireOptions();
    const context = this._contextNow();
    return schema.keys.filter(key => !schema.isVisible(key, options, context));
  }

  /**
   * What the plot of the shown result can be drawn as, as its expanded view
   * offers it: each option by the name `setView`'s `plot` takes, its value,
   * and its choices (each value with the view's words for it) or its range. What the
   * analysis holds of its plot itself is its view's, not the plot's.
   *
   * @returns {Array<{option: string, value: unknown, choices?: Array<{value: string|number|boolean, label: string}>, range?: [number, number]}>}
   */
  getPlotOptions() {
    const result = this._lastResult;
    if (!result?.plotType) return [];
    const { optionSchema = {}, defaultOptions = {} } = PlotRegistry.get(result.plotType) ?? {};
    const shown = { ...defaultOptions, ...(this._requestedPlotOptions ?? result.options) };
    return Object.entries(optionSchema).filter(([option]) => !this._holdsPlotOption(option)).map(([option, entry]) => ({
      option, value: shown[option] ?? null,
      ...(Array.isArray(entry.options) ? { choices: entry.options.map(({ value, label }) => ({ value, label })) } : {}),
      ...(entry.type === 'range' ? { range: [entry.min, entry.max] } : {}),
    }));
  }

  /**
   * Set some options, as the form would: the record with `partial` over it
   * is checked by the schema (a TypeError naming every refusal; the options
   * given against what the data offers, the others as they are), shown in
   * the form; a display option redraws the result, any other leaves it
   * stale. Nothing runs. A category named is held to those of its field once
   * they are read (`readCategoriesNamed`).
   * @param {Object} partial
   * @returns {string[]} The options of `partial` that are another choice now: another value, or clusters of the
   *   same numbers computed again since
   */
  setOptions(partial) {
    const schema = this._getOptionsSchema();
    const keys = Object.keys(partial);
    for (const key of keys) schema.entry(key);
    const before = this._requireOptions();
    const of = Object.fromEntries(keys.map(key => [key, this._groups.of(key)]));
    this._setOptions({ ...structuredClone(before), ...structuredClone(partial) }, keys);
    return keys.filter(key => !sameOptionValue(before[key], this._options[key]) || of[key] !== this._groups.of(key));
  }

  /**
   * How long a run would take on the open cells now, from what runs of this
   * analysis over the same genes measured on this device
   * (`AnalysisCostModel`), or null when it reads no cells, before any was
   * measured, or when only one run was measured on fewer cells than are open
   * now (its time but its reads of whole genes counted per cell would grow
   * with the cells, though more of a small run is paid once: its start, its
   * workers): `{ms, bytes: null, what}`.
   * The agent presence judges heavy work by it.
   * @returns {{ms: number, bytes: null, what: string}|null}
   */
  estimateRun() {
    if (this._options === null || this._options === undefined || !this._takesCellSample()) return null;
    const cells = this.dataLayer?.state?.pointCount ?? 0;
    const model = getAnalysisCostModel();
    const kind = this._costKind(this._optionsTaken());
    const units = this._getRunUnits(this._optionsTaken());
    const cost = model.cost(kind, units);
    if (cost === null || !(cells > 0)) return null;
    if (model.passCount(kind, units) === 1 && cells > model.measuredCells(kind, units)) return null;
    return { ms: cost.fixedMs + cost.perCellMs * cells, bytes: null, what: `${this._getTitle()} on ${formatCountOf(cells, 'open cell')}` };
  }

  /** What a caller who needs this analysis's result does first, in a sentence; read while there is none. */
  resultNeeded() {
    return `${this._getTitle()} has no result yet; run it first (analysis_run).`;
  }

  /**
   * The shown result as a table an agent reads: the top `top` rows (per
   * group where the result has groups; null: its head, `headOf`), with the
   * number of rows in all, and how it was computed (`about`), with every
   * caution a person reads of it (`_factsToWeigh`). Null without a result.
   * `withheld`: read while the dataset is set to names and summaries only,
   * its words name no median target's sum (`describeValues`). `about` is
   * made when it is read: a caller that counts the rows runs no test for it.
   * @param {number|null} top
   * @param {{withheld?: boolean}} [options]
   * @returns {{columns: string[], rows: Array<Array<string|number|boolean|null>>, total: number, about: Object|null}|null}
   */
  describeResult(top, { withheld = false } = {}) {
    const result = this._lastResult ?? null;
    if (result === null) return null;
    const read = of => this._resultTable(result, of, { withheld });
    return this._withCautions(result, top === null ? headOf(read) : read(top));
  }

  /** `table` of `result`, its `about` with what the page says to weigh the numbers by. @private */
  _withCautions(result, table) {
    const aboutIt = () => {
      const cautions = cautionsOf(this._factsToWeigh(result));
      const renamed = this._renamedSaid(PLAIN_QUOTE);
      const about = { ...table.about, ...(cautions.length === 0 ? {} : { cautions }), ...(renamed.length === 0 ? {} : { renamed_since: renamed }) };
      return Object.keys(about).length === 0 ? null : about;
    };
    return {
      columns: table.columns, rows: table.rows, total: table.total,
      get about() {
        return aboutIt();
      },
    };
  }

  /**
   * What the result line says of a result and, behind its (i), what it was
   * made of and what to weigh it by: a fact with a tone is a caution, which
   * colors the line and which an agent reads with the rows. Null for an
   * analysis whose plot says it all.
   * @param {Object} _result
   * @returns {import('../../components/result-line.js').ResultSay|null}
   * @protected
   */
  _resultSay(_result) {
    return null;
  }

  /**
   * The facts a result's numbers are weighed by, wherever the page says them:
   * its line's, and those of every analysis alike (values that were missing,
   * a first pass stopped before every cell, open cells that are no random
   * sample, genes read for some of them).
   * @param {Object} result
   * @returns {import('../../../shared/result-facts.js').ResultFact[]}
   * @protected
   */
  _factsToWeigh(result) {
    return [
      ...(this._resultSay(result)?.facts ?? []),
      ...(this._lacksParts() ? [PARTS_MISSING_FACT] : []),
      ...[this._firstPassFact()].filter(fact => fact !== null),
      ...openCellFacts(this._cellChoice ?? null),
    ];
  }

  /** What the shown result says by another name than its run did, each with the run's (`shared/result-names.js`). @override */
  _renamedSaid(quote = undefined) {
    return renamedWords(this._resultInputs?.provenance?.names, quote);
  }

  /**
   * The genes or sets somebody names, as the shown result knows them
   * (`options/analysis-modes.js` `named`): what `describeNamed` takes. Genes
   * are found among those of the matrix the result was computed on, by name
   * or identifier (`shared/gene-sets.js` `resolveGenes`), so one the run did
   * not test is told from one the data do not have.
   * @param {ReadonlyArray<string>} asked
   * @returns {Promise<{names: string[], unmatched: string[], ambiguous: Array<{requested: string, candidates: string[]}>}>} None of any without a result
   */
  async placeNames(asked) {
    const matrix = this._matrixOfResult();
    if (matrix === null) return { names: [], unmatched: [], ambiguous: [] };
    const [genes, identities] = await Promise.all([this.dataLayer.getGeneKeys(matrix), this.dataLayer.getGeneIdentities(matrix)]);
    const { resolved, unmatched, ambiguous, shared } = resolveGenes(asked, createGeneIndex(genes, identities));
    return { names: [...new Set([...resolved, ...shared.flatMap(named => named.genes)])], unmatched, ambiguous };
  }

  /**
   * The shown result's rows of the genes or sets named (`placeNames`), in
   * every group of it at once; null without a result.
   * @param {ReadonlyArray<string>} names
   * @param {{withheld?: boolean}} [options]
   * @returns {{columns: string[], rows: Array<Array<string|number|boolean|null>>, total: number, about: Object|null}|null}
   */
  describeNamed(names, { withheld = false } = {}) {
    if (this._lastResult === null || this._lastResult === undefined) return null;
    return this._withCautions(this._lastResult, this._namedTable(this._lastResult, names, { withheld }));
  }

  /**
   * Before `describeResult` is read whole, by somebody who can wait: makes
   * what its words need of every cell off this thread. Nothing by default.
   * @param {{signal?: AbortSignal|null}} [_options]
   * @returns {Promise<void>}
   */
  async prepareDescription(_options) {}

  /**
   * The result's table (`describeResult`), without its cautions, which are
   * its line's (`_resultSay`). Every analysis with a Run button implements it.
   * @abstract
   * @protected
   * @param {unknown} _result
   * @param {number} _top
   * @param {{withheld: boolean}} _options
   */
  _resultTable(_result, _top, _options) {
    throw Object.assign(new Error(`${this.constructor.name} must implement _resultTable()`), { code: 'analysis-form-not-implemented' });
  }

  /**
   * The rows of `describeNamed`: an analysis that has them (`named`)
   * implements it, and says the matrix of its result's genes.
   * @protected
   * @param {unknown} _result
   * @param {ReadonlyArray<string>} _names
   * @param {{withheld: boolean}} _options
   */
  _namedTable(_result, _names, _options) {
    throw Object.assign(new Error(`${this.constructor.name} must implement _namedTable()`), { code: 'analysis-form-not-implemented' });
  }

  /**
   * The option value of the matrix the shown result's genes are of, null without a result.
   * @protected
   * @returns {string|null}
   */
  _matrixOfResult() {
    throw Object.assign(new Error(`${this.constructor.name} must implement _matrixOfResult()`), { code: 'analysis-form-not-implemented' });
  }

  /**
   * What the shown result was run on and by what, in one line without its
   * title: what the methods text says of the step that made it, and that
   * step's answer. Null without a result.
   * @returns {string|null}
   */
  describeRun() {
    if (this._lastResult === null || this._lastResult === undefined) return null;
    const of = this.resultCells();
    return `${this._runWords(this._lastResult)}${of === null ? '' : `; on ${of.words}`}`;
  }

  /**
   * The result's line (`describeRun`): its groups with their cells or
   * samples, the test, the correction and over how many genes, the values
   * read. It names no median target's sum, which is one cell's total
   * (`describeValues` `withheld`). Every analysis with a Run button
   * implements it.
   * @abstract
   * @protected
   * @param {unknown} _result
   * @returns {string}
   */
  _runWords(_result) {
    throw Object.assign(new Error(`${this.constructor.name} must implement _runWords()`), { code: 'analysis-form-not-implemented' });
  }

  /** @override */
  _getJobTitle() {
    return this._getTitle();
  }

  /**
   * What a run of the form as it is now is of, taken and held: its options,
   * the cells Automatic stands for, the pages' and the visible ones, the
   * arrays its options name, and what its result will say of them. What
   * changes afterwards is none of the run's own, and leaves its result out
   * of date. Throws what stops it from running (Run's own reason).
   *
   * The plan of `analysis.run` (`actions/dispatcher.js`): computed by
   * `computeRun` while the page goes on, landed by `landRun`.
   *
   * @param {{signal?: AbortSignal|null, again?: Object|null, given?: Object|null}} [how] - `again`: the provenance of
   *   the result a step applied again recorded, whose tables and whose cells it takes and not today's. A result a
   *   shared session left out is made again by any run. `given`: options the form gets when the run lands
   * @returns {Promise<TakenRun>}
   */
  async takeRun({ signal = null, again = null, given = null } = {}) {
    const refused = why => Object.assign(new RangeError(why), { code: 'analysis-run-blocked' });
    const named = this._whenNamesGiven(signal);
    if (named !== null) await named;
    const form = { ...structuredClone(this._requireOptions()), ...given };
    const waiting = await this.readyToRun(signal, form);
    if (waiting !== null) throw refused(waiting);
    // The open cells being changed in place: the run is of the cells after it (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await awaitWithSignal(steady, signal);
    // Parts of the dataset known to be missing are asked for again: what was
    // read without them answers no run once they are there.
    const link = this.comparisonModule?.computedResults?.() ?? null;
    if ((link?.partsMissing() ?? null) !== null) await link.askForMissing({ signal });
    // Genes read for more cells in the background (the first gene's top-up): stopped and settled, so the run reads on
    // the sample that stays.
    const holding = this.dataLayer?.holdGeneSample?.() ?? null;
    if (holding !== null) await awaitWithSignal(holding, signal);
    throwIfAborted(signal);
    if (this._isDestroyed) throw this._runEnded();
    const makes = again ?? this._leftOutResult?.provenance ?? null;
    const options = this._optionsTaken(form, again?.options);
    const blocker = this._runBlockerNow(options);
    if (blocker !== null) {
      this._updateRunRow();
      throw refused(blocker.sentence);
    }
    const cellsSaid = this._cellsSaid(options);
    const readFrom = this._arraysRead(options);
    return {
      form, options, makes,
      held: this._cellsNow(options, this._inputsHeld(options, signal)),
      cellsSaid,
      names: this._pageNames,
      looks: this._looksNow(readFrom),
      cells: this._openCells(),
      openCells: this._takesCellSample() ? (this.dataLayer.state?.pointCount ?? 0) : 0,
      readFrom,
      // Its digests follow.
      computedOn: this._currentProvenance(options, null, cellsSaid),
    };
  }

  /**
   * Compute a run as a cancellable job: its status view shows what it is
   * doing with Cancel, a first pass may be drawn meanwhile, and nothing of
   * the analysis changes. Throws why it failed (said by the job), or that it
   * was stopped: by the caller (`signal`), by a person (Cancel) or by a newer
   * run.
   *
   * @param {TakenRun} taken
   * @param {{signal: AbortSignal, onEnd: (end: () => void) => void}} how - `onEnd`: what to call once the run's
   *   action has ended, however it ends
   * @returns {Promise<ComputedRun>}
   */
  async computeRun(taken, { signal, onEnd }) {
    const { options, held, cells, openCells, makes } = taken;
    const requestId = this._startAnalysisRequest();
    if (requestId === null) throw this._runEnded();
    const releaseBusy = this._claimBusy();
    const job = this._startAnalysisJob(requestId, { title: this._getJobTitle() });
    // The caller stopped: its run is canceled, as Cancel does.
    const stopWithCaller = onAbort(signal, () => job.cancel());
    // Run is off while it goes, and on again once it is over or no longer wanted.
    this._updateRunRow();
    this._registerAnalysisInvalidationCleanup(requestId, () => this._updateRunRow());
    // The first pass on screen, if any (`runProgressively`).
    const progress = { shown: null };
    const run = { taken, requestId, job, progress, result: null, provenance: null };
    onEnd(() => {
      stopWithCaller();
      // Ended before it landed.
      if (job.running) job.cancel();
      releaseBusy();
      this._finishAnalysisRequest(requestId);
      // A run under way has a first table of its own to come, or takes this one away when it ends.
      if (this._provisional !== null && !this._isLoading && !this._isDestroyed) {
        this._trackInteractiveTask(this._withdrawProvisional(), this._getTitle());
      } else if (this._redrawOwed && progress.shown === null && !this._isLoading && !this._isDestroyed) {
        this._trackInteractiveTask(this._redrawForDisplay(), `${this._getTitle()} display`);
      } else if (progress.shown === null) {
        this._drawOnceShown();
      }
    });
    return this._ofRun(run, async () => {
      const isCurrent = () => this._isCurrentAnalysisRequest(requestId);
      // The genes themselves are there before it reads them.
      const genes = this._whenGenesHeld(taken.form, job.signal);
      if (genes !== null) {
        job.step('Reading the matrix');
        await genes;
        if (!isCurrent()) throw this._runEnded();
      }
      const pass = sample => this._runAnalysisImpl(options, requestId, job, held.inPass(sample), makes);
      // A first pass on a uniform sample of the open cells, when it answers
      // sooner by enough to be worth its cost (measured on this device).
      const result = this._takesCellSample()
        ? await runProgressively({
            kind: this._costKind(options),
            units: this._getRunUnits(options),
            answersOnSample: this._answersOnSample(options),
            dataLayer: this.dataLayer,
            job,
            isCurrent,
            pass,
            known: () => this._knownResult(options, requestId, job, held),
            progress,
            onFirstPass: async (first, sample) => {
              this._requireFormResult(this._withShownLook(first));
              job.step('Drawing the first pass');
              const started = await taken.computedOn;
              await this._afterPress();
              if (!isCurrent()) return false;
              await this._draw(first, requestId, {
                onDrawn: () => {
                  progress.shown = sample;
                  // The gene sample first: the line says it with the cells used.
                  this._showCellChoice(cells, this._resultGeneSample(first));
                  this._showCellsOf(this._cellsOfResult(started));
                  this._showCellsUsed(sample, openCells, 'refining');
                  // Canceled or superseded while refining: the first pass
                  // stays on screen, saying it is one.
                  this._registerAnalysisInvalidationCleanup(requestId, () => {
                    if (progress.shown === sample) this._showCellsUsed(sample, openCells, 'stopped');
                  });
                }
              });
              return progress.shown === sample;
            }
          })
        : await pass(null);
      if (result === null || !isCurrent()) throw this._runEnded();
      this._requireFormResult(this._withShownLook(result));
      return Object.assign(run, { result, provenance: await taken.computedOn });
    });
  }

  /**
   * Put a computed run's result in the analysis: drawn, or kept to be drawn
   * once it has a place on the page, then published with what it was
   * computed on.
   *
   * @param {ComputedRun} run
   */
  async landRun(run) {
    const { taken, requestId, job, progress, result, provenance } = run;
    const { options, cells, openCells } = taken;
    await this._ofRun(run, async () => {
      const requireCurrent = () => {
        if (!this._isCurrentAnalysisRequest(requestId)) throw this._runEnded();
      };
      job.step('Drawing the result');
      await this._afterPress();
      requireCurrent();
      await this._drawInShownLook(result, requestId);
      requireCurrent();
      progress.shown = null;
      this._showCellsOf(this._cellsOfResult(provenance));
      if (this._takesCellSample()) {
        // The gene sample the result read genes for first: the line says it
        // (never "every cell" for a moment); publishing says it again.
        this._showCellChoice(cells, this._resultGeneSample(result));
        this._showCellsUsed(null, openCells, null, true);
      }

      // Publish result/data only after the owned render transaction commits, or waits for a place on the page.
      this._holdWhatRan();
      await this._publishAnalysisResult(result, requestId);
      const genesReadFor = this._resultGeneSample(result);
      requireCurrent();
      provenance.genesReadFor = genesReadFor === null ? null : { cells: genesReadFor.cells, of: genesReadFor.of };
      provenance.genesBy = result.genesBy ?? null;
      this._nameArraysMade(provenance, taken.readFrom, options);
      // Its own reads may have found parts of the matrix missing.
      provenance.code = codesTogether([provenance.code, this._codeOfMatrix(options)]);
      // What was renamed while it ran is called so.
      const renamed = renames(taken.names, this._pageNames);
      this._resultInputs = { options, provenance };
      const says = renamed !== null && this._followInResult(renamed, entry => this._fieldOfGroups(entry, options));
      const schema = this._getOptionsSchema();
      this._drawnLooks = new Map([...this._looksNow()].map(([key, look]) => [key, taken.looks.get(key) ?? look]));
      // Display options, names, an order or colors changed while the run went: drawn now, once.
      const ran = this._resultInputs.options;
      const displayChanged = schema.keys.filter(name => this._isDisplayOption(name) && !sameOptionValue(ran[name], this._options[name]));
      if (says || displayChanged.length > 0 || this._looksMoved()) {
        this._resultInputs.options = { ...ran, ...Object.fromEntries(displayChanged.map(name => [name, this._options[name]])) };
        this._finishAnalysisRequest(requestId);
        await this._redrawForDisplay();
      }
      this._updateStale();
      const outcome = this._getOutcome(this._lastResult ?? result);
      job.succeed(outcome?.message ?? outcome?.line, { line: outcome?.line });

      if (this.onResultChange !== null && this.onResultChange !== undefined) {
        if (typeof this.onResultChange !== 'function') {
          throw new ContractError('analysis-form-result-callback', 'onResultChange must be a function');
        }
        this.onResultChange(this._lastResult ?? result);
      }
    });
  }

  /** A run that ended without a result: canceled, or a newer one started. Said as such, never as a run that changed nothing. @private */
  _runEnded() {
    return cancelled('user', `${this._getTitle()} was canceled before it finished; nothing was kept.`);
  }

  /**
   * Do a part of a run: why it could not be done is said by its job (its
   * status view and its notification), once, and thrown.
   * @template T
   * @param {{requestId: number, job: import('../../../../jobs/cancellable-job.js').CancellableJob, progress: {shown: any}, taken: TakenRun}} run
   * @param {() => Promise<T>} part
   * @returns {Promise<T>}
   * @private
   */
  async _ofRun({ requestId, job, progress, taken }, part) {
    try {
      return await part();
    } catch (error) {
      const current = this._isCurrentAnalysisRequest(requestId);
      // A first pass stays on screen, saying it is one.
      if (progress.shown !== null && current) this._showCellsUsed(progress.shown, taken.openCells, 'stopped');
      if (!current || !this._failAnalysisJob(job, error)) {
        job.cancel();
        throw isCancellation(error) ? error : this._runEnded();
      }
      throw markReported(Object.assign(new Error(job.message, { cause: job.error }), { code: 'analysis-run-failed' }));
    }
  }

  /** @private */
  _requireFormResult(result) {
    if (!isPlainRecord(result)) {
      throw new ContractError('analysis-result-object', 'Form-based analysis must return an exact result object');
    }
    if (!Object.hasOwn(result, 'data')) {
      throw new ContractError('analysis-result-object', 'Form-based analysis result must contain data');
    }
  }

  /**
   * Whether `_runAnalysisImpl` narrows its cells to a first pass's `cells.sample`
   * (see the module comment). An analysis that cannot answer on a sample
   * keeps the default and always runs once on every open cell.
   * @returns {boolean}
   * @protected
   */
  _takesCellSample() {
    return false;
  }

  /**
   * The result of a run of `options` on every open cell when it is had
   * without a run (an identical run's, kept), or null. A run that takes a
   * first pass returns it at once instead (`runProgressively` `known`). An
   * analysis that keeps no results keeps the default.
   * @param {Object} _options
   * @param {number} _requestId
   * @param {Object} _job
   * @param {import('../../../shared/held-cells.js').HeldCells} _cells - The run's
   * @returns {Promise<Object|null>|null}
   * @protected
   */
  _knownResult(_options, _requestId, _job, _cells) {
    return null;
  }

  /**
   * The units of work a run of `options` scales with, for the cost model a
   * first pass is judged by (`shared/progressive-cells.js`): the genes it
   * reads, for an analysis that reads genes; 1 otherwise.
   * @param {Object} _options
   * @returns {number}
   * @protected
   */
  _getRunUnits(_options) {
    return 1;
  }

  /**
   * What a run of `options` computes, for the cost model beside the
   * analysis's name: what is tested and with which test, where the options
   * choose it. A run's cost foretells only a run that computes the same. ''
   * where every run of the analysis does.
   * @param {Object} _options
   * @returns {string}
   * @protected
   */
  _runComputes(_options) {
    return '';
  }

  /** What the cost of a run of `options` is kept under. @private */
  _costKind(options) {
    return analysisCostKind(this._getTitle(), this._runComputes(options));
  }

  /**
   * Whether a run of `options` on a sample of the cells is a rougher answer
   * to the same question, so a first pass may show it (an analysis that takes
   * one: `_takesCellSample`). Sums per donor are not: a sample leaves donors
   * out, and is another set of them.
   * @param {Object} _options
   * @returns {boolean}
   * @protected
   */
  _answersOnSample(_options) {
    return true;
  }

  // ===========================================================================
  // Page Selection
  // ===========================================================================

  /**
   * Remove result state and render owners that no longer match the form.
   * @protected
   */
  _discardFormResult() {
    this._forgetRun();
    // A drawing of the result still under way draws nothing.
    this._displayRevision += 1;
    this._resultInputs = null;
    this._provisional = null;
    this._lastResult = null;
    this._exportedResult = null;
    this._leftOutResult = null;
    this._publishDerivedResultsSafely(null);
    this._currentPageData = null;
    this._requestedPlotOptions = null;
    this._announceResult();
    return this._hideResult();
  }

  /**
   * Take the result off the screen: its line, its preview and its expanded
   * view. What the line at Run says stays (Canceled).
   * @returns {Promise<void>|undefined} Settles once their plots are gone; undefined when there is none
   * @private
   */
  _hideResult() {
    this._optionRenderRevision += 1;
    this._drawnResult = null;
    this._showCellsUsed(null);
    this._showCellsOf(null);
    this._showOtherCells(null);
    this._showPartsMissing(false);
    this._showCellChoice(null);
    this._showResultSummary(null);
    this._showResultStale(null);
    const cleanupTasks = [];
    if (this._plotPanel.hasPreview) {
      cleanupTasks.push(this._plotPanel.invalidate('preview'));
    } else if (this._resultContainer) {
      this._resultContainer.innerHTML = '';
    }
    if (this._resultContainer) {
      const actions = this._resultContainer.querySelector?.(
        '.analysis-actions'
      );
      if (actions) actions.remove();
      this._resultContainer.classList.remove('analysis-result-stale');
      this._resultContainer.hidden = true;
    }
    if (this._modal) cleanupTasks.push(this._plotPanel.closeExpanded());
    if (cleanupTasks.length === 0) return;
    return Promise.allSettled(cleanupTasks).then(results => {
      const failure = combineErrors(
        results
          .filter(result => result.status === 'rejected')
          .map(result => result.reason),
        'Analysis result cleanup failed'
      );
      if (failure) throw failure;
    });
  }

  /** The shown result is kept, and marked stale where it is of other pages; nothing runs. @override */
  showPages() {
    this._renewControls();
    this._updateStale();
  }

  /**
   * The form is of the pages and the genes there are now. It follows them
   * where it stands, its elements the same, so that a press in it, the focus
   * and a word half typed hold; it is built only where it opens or closes
   * (`validateRequirements`), and where its pages come or go.
   * @override
   */
  _renewControls() {
    const leads = this.offersPages() && this.dataLayer.getPages().length > 0;
    if (this._optionsForm === null || leads !== (this._pageSelector != null) || !this.validateRequirements(this.getSelectedPages()).valid) {
      this._renderControls();
      return;
    }
    this._pageSelector?.showChoice(this.getSelectedPages());
    this._refreshOptionsContext();
  }

  /** @override */
  _takePersonsPages(pageIds) {
    super._takePersonsPages(pageIds);
    this._updateRunRow();
    this._updateStale();
  }

  /**
   * Highlight membership is scientific input for every form-based analysis:
   * a change marks the shown result stale; nothing runs.
   * @override
   */
  onHighlightChanged() {
    this._syncOpenCells();
    this._updatePageSelectorCounts();
    this._highlightRevision += 1;
    this._refreshOptionsContext();
    this._updateStale();
  }

  /**
   * The revision of the cells the view shows (`visibleCellsNow`): it moves
   * exactly when the set of visible cells does. A key of what an analysis
   * scoped to them keeps. Null without a view.
   * @protected
   */
  _visibleCellsRevision() {
    return visibleCellsNow(this.dataLayer?.state ?? null)?.revision ?? null;
  }

  /**
   * Whether the set of visible cells changed since the form last caught up
   * with it. @returns {boolean}
   * @private
   */
  _syncVisibleCells() {
    const revision = this._visibleCellsRevision();
    if (revision === this._seenVisibleRevision) return false;
    this._seenVisibleRevision = revision;
    return true;
  }

  /**
   * Whether a run takes other cells now than when the form last looked:
   * its choice stands for others, or the visible ones a run takes moved. The
   * visible cells are compared only for a run that takes them.
   * @returns {boolean}
   * @private
   */
  _syncCellsTaken() {
    const schema = this._getOptionsSchema();
    const options = this._optionsTaken();
    const taken = options[scopeOptionOf(schema, options)?.key];
    const another = taken !== this._cellsTakenSeen;
    this._cellsTakenSeen = taken;
    const moved = takesVisibleCells(schema, options) && this._syncVisibleCells();
    return another || moved;
  }

  /**
   * A visibility pass ran (a filter, or a recolor). How many cells a run
   * takes is said anew, and whether the result is of other cells than are
   * shown; where a run takes other cells for it, the groups of an analysis
   * that says which cells it is of are read again. The result itself stands:
   * which cells the view shows is none of its inputs.
   */
  onCellVisibilityChanged() {
    if (this._options === null) return;
    const scoped = scopeOptionOf(this._getOptionsSchema(), this._options) !== null;
    if (scoped && this._syncCellsTaken()) this._refreshOptionsContext();
    else this._runRow?.cells.set(this.cellsLines());
    this._showOtherCells(this.otherCells());
    // Another view in focus says so too, and has colors of its own.
    this._followLooks();
  }

  /**
   * An input changed while another mode is shown: recorded now (so nothing
   * cached from before is reused), brought up to date when shown (`onShown`).
   *
   * @param {'highlight'|'cell-visibility'} kind
   */
  noteHiddenChange(kind) {
    if (kind === 'highlight') this._highlightRevision += 1;
    else if (kind !== 'cell-visibility') throw Object.assign(new RangeError(`Unknown analysis input change: ${String(kind)}`), { code: 'analysis-form-input-change' });
    this._missedInputChange = true;
    // Hidden, a result made stale is withdrawn at once all the same.
    if (kind === 'highlight') this._updateStale();
  }

  /**
   * The gene list was read after the first view (or could not be): a form
   * that waited for the genes opens, and every gene choice lists them.
   * @override
   */
  onGenesListed() {
    if (this._isDestroyed || this._formContainer === null) return;
    this._renewControls();
  }

  /**
   * A field was created, renamed, deleted or had its categories edited: the
   * categories read of every field are read again (as for other open cells,
   * `_onOpenCellsChanged`) and the form offers the fields there are now. Heard
   * while the action that changed the field runs, so a choice that follows a
   * rename, and one the change takes away (a deleted field), are settled
   * inside that action's step. The shown result is drawn by the names and in
   * the order the fields have now (`_followLooks`).
   * @override
   */
  onFieldsChanged() {
    if (this._isDestroyed) return;
    this.followRenames();
    this._categoryReads.clear();
    this._onOpenCellsChanged();
    this._refreshOptionsContext();
    this._updateStale();
    this._followLooks();
  }

  /** The colors of a field changed, or the view whose legend says them: the shown result is drawn in those of now. @override */
  onColorsChanged() {
    if (this._isDestroyed) return;
    // The groups a form lists have the colors of their legend.
    this._refreshOptionsContext();
    this._followLooks();
  }

  /**
   * How the legends show now the fields of the cells among `arrays`, by
   * their names of now (`DataLayer.looksOf`): what a drawing of them follows.
   * @param {ReadonlyArray<{key: string|null}>} [arrays] - What a result was made by; the shown one's
   * @private
   */
  _looksNow(arrays = this._resultInputs?.provenance?.arrays ?? []) {
    const fields = columnsAmong(arrays);
    return fields.length === 0 ? new Map() : this.dataLayer.looksOf(fields);
  }

  /**
   * The shown result drawn again where the legend of a field it was made by
   * shows other names, another order or other colors than the drawing does
   * (`DataLayer.looksOf`). A field that is not there any more changes nothing
   * of it: the result says so (`shared/result-provenance.js`).
   * @private
   */
  _followLooks() {
    if (this._looksMoved()) this._trackInteractiveTask(this._redrawForDisplay(), `${this._getTitle()} display`);
  }

  /** @private */
  _looksMoved() {
    if (this._lastResult === null || this._resultInputs === null) return false;
    const drawn = this._drawnLooks;
    return drawn === null || looksMoved(drawn, this._looksNow());
  }

  /**
   * The settings under the names the person gave since: the same choices.
   * What the shown result was computed on, and what it says, are called so
   * too: it stays current, and is drawn again where it says a name.
   * @override
   */
  followRenames() {
    if (this._isDestroyed) return;
    const renamed = this._renamedSince();
    if (renamed === null || this._options === null) return;
    const schema = this._getOptionsSchema();
    const before = this._options;
    const groupsOf = entry => this._fieldOfGroups(entry, before);
    const next = followed(schema, before, renamed, groupsOf, entry => this._groups.of(entry.key));
    if (this._leftOutResult?.provenance) this._leftOutResult = this._heldUnderNames(this._leftOutResult, renamed, groupsOf);
    if (this._resultInputs !== null && this._followInResult(renamed, groupsOf)) {
      this._trackInteractiveTask(this._redrawForDisplay(), `${this._getTitle()} display`);
    }
    if (schema.keys.every(key => sameOptionValue(before[key], next[key]))) return;
    this._options = next;
    this._optionsForm?.setValue(next);
  }

  /**
   * A group a view names that the result does not list, as its refusal's
   * `missing`: a category of the field the result was grouped by.
   * @param {string} name
   * @param {string|null} option - The option that names that field (`options/analysis-views.js` `GROUPS_LISTED_BY`); null where no one field names it
   * @returns {{kind: 'category', name: string, field: string}|null}
   * @protected
   */
  _groupMissing(name, option) {
    const field = option === null ? undefined : this.getResultProvenance()?.options[option];
    return field === undefined ? null : { kind: 'category', name, field };
  }

  /**
   * The shown result, what it was computed on and what is shown of it, under
   * the names of now; what its run called them is kept in its provenance.
   * @param {import('../../../options/followed-names.js').Renames} renamed
   * @param {import('../../../options/followed-names.js').GroupsOf} groupsOf
   * @returns {boolean} Whether it says one of the names, and is to be drawn again
   * @protected
   */
  _followInResult(renamed, groupsOf) {
    const schema = this._getOptionsSchema();
    const { provenance: ran } = this._resultInputs;
    const clustersOf = (_entry, field) => (ran === null ? undefined : this._numberedGroupsOf(field, ran));
    const options = followed(schema, this._resultInputs.options, renamed, groupsOf, clustersOf);
    if (this._resultInputs.provenance === null) {
      this._resultInputs = { options, provenance: null };
      return false;
    }
    const at = this._resultHeldAt();
    const result = this._lastResult;
    const before = at === null ? result : result[at];
    const after = followedResult(this._analysisName(), before, ran.names ?? {}, renamed, field => this._numberedGroupsOf(field, ran));
    this._resultInputs = { options, provenance: this._provenanceUnder(ran, after, renamed, groupsOf) };
    if (after === null) return false;
    if (at === null) this._lastResult = { ...result, ...after.result };
    else this._holdReworded(at, after.result);
    this._followInView(before, after.result);
    return true;
  }

  /**
   * The shown result with what it was run for under other names: the same result, published once.
   * @param {string} at - The key of it that holds that (`_resultHeldAt`)
   * @param {Object} reworded
   * @protected
   */
  _holdReworded(at, reworded) {
    this._lastResult = { ...this._lastResult, [at]: reworded };
  }

  /**
   * What a result was computed on under the names of now, with what its run
   * called what it says (`after`: `followedResult`, null where it says none
   * of the names).
   * @private
   */
  _provenanceUnder({ names, ...ran }, after, renamed, groupsOf) {
    const kept = after === null ? names : Object.keys(after.names).length === 0 ? undefined : after.names;
    const followed = followedProvenance(this._getOptionsSchema(), ran, renamed, groupsOf, (_entry, field) => this._numberedGroupsOf(field, ran));
    return { ...followed, ...(kept === undefined ? {} : { names: kept }) };
  }

  /**
   * A result kept and not shown (`_leftOutResult`) under the names of now:
   * one that waits for what it is drawn from is shown by them then.
   * @private
   */
  _heldUnderNames(held, renamed, groupsOf) {
    const ran = held.provenance;
    const name = this._analysisName();
    const after = isLeftOutResult(held) ? null : followedResult(name, restoredResultPayload(held, name), ran.names ?? {}, renamed, field => this._numberedGroupsOf(field, ran));
    return { ...held, ...(after === null ? {} : createResultEnvelope(name, after.result)), provenance: this._provenanceUnder(ran, after, renamed, groupsOf) };
  }

  /**
   * Where a drawn result holds what it was run for, which it is drawn from
   * and saved as (`shared/result-names.js` says its names): a key of it, or
   * null for the result itself.
   * @returns {string|null}
   * @protected
   */
  _resultHeldAt() {
    return null;
  }

  /**
   * The digest of the numbered groups of a field that a result of this provenance is of; undefined for a field of groups with
   * names of their own.
   * @param {string|null} field - As the result calls it; null for the groups of an option that names no field (`_fieldOfGroups`)
   * @param {{arrays: Array<{key: string, digest: string|null}>}} provenance
   * @returns {string|undefined}
   * @protected
   */
  _numberedGroupsOf(field, { arrays }) {
    return arrays.find(({ key }) => key === `obs/${field}`)?.digest ?? undefined;
  }

  /**
   * What is shown of the result, where it is chosen by a name, under the
   * names of now: the same result before and after (`_resultHeldAt`), in the
   * same order.
   * @protected
   */
  _followInView(_before, _after) {}

  /**
   * The lasting name (`options/followed-names.js`) of the field an option's
   * groups are of, where no other option names it; null for groups of none.
   * @param {{key: string}} _entry
   * @param {Object} _options
   * @returns {string|null}
   * @protected
   */
  _fieldOfGroups(_entry, _options) {
    return null;
  }

  /** Shown again: catch up with the changes recorded while hidden. */
  onShown() {
    this._syncOpenCells();
    if (!this._missedInputChange) return;
    this._missedInputChange = false;
    if (this._options !== null) this._syncCellsTaken();
    this._updatePageSelectorCounts();
    this._refreshOptionsContext();
    this._updateStale();
    this._followLooks();
  }

  // ===========================================================================
  // Public API - Note: getLastResult(), getSelectedPages(), isLoading() are inherited from BaseAnalysisUI
  // ===========================================================================

  // ===========================================================================
  // Cleanup
  // ===========================================================================

  /**
   * Destroy and cleanup
   * @override
   */
  destroy() {
    if (this._destroyPromise != null) return this._destroyPromise;
    this._isDestroyed = true;
    this._stopGeneSampleWatch?.();
    this._stopComputedWatch?.();
    this._stopComputedWatch = null;
    this._invalidateAnalysisRequest();
    this._optionRenderRevision += 1;
    this._previewRoom.stop();

    this._destroyPromise = Promise.resolve().then(async () => {
      const errors = [];
      // The panel destroys the preview and closes the expanded view after
      // every close still running.
      const tasks = [
        ...(this._formDestroyTasks ?? []),
        this._plotPanel.destroy()
      ];

      const outcomes = await Promise.allSettled(tasks);
      errors.push(
        ...outcomes
          .filter(outcome => outcome.status === 'rejected')
          .map(outcome => outcome.reason)
      );

      this._optionsForm?.destroy();
      this._optionsForm = null;
      this._dropDisplayForm();
      this._dropRunRow();
      this._previewPlotHost = null;
      this._modal = null;
      this._formContainer = null;
      this._resultContainer = null;
      this._requestedPlotOptions = null;

      try {
        await super.destroy();
      } catch (error) {
        errors.push(error);
      }

      const failure = combineErrors(
        errors,
        'Form analysis teardown failed'
      );
      if (failure) throw failure;
    });
    void this._destroyPromise.catch(() => {});
    return this._destroyPromise;
  }
}
