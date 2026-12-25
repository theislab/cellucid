/**
 * Detailed Analysis UI Component
 *
 * Provides the DETAILED analysis mode with full control over:
 * - Variable selection (categorical obs, continuous obs, gene expression)
 * - What is compared (`options/detailed-options.js`): highlight pages, or the
 *   categories of a field, split by a second one, each cell a value or each
 *   sample one (`data/sample-pages.js`)
 * - Plot type selection
 * - Plot options customization
 * - Preview and expanded view
 * - Export functionality
 *
 * It follows its settings (`base/following-analysis.js`: which cells it
 * draws, and when it draws them again) and adds detailed-specific features
 * like plot options.
 */

import { createDetailedStatusLine, createEmptyState, createStatusLine } from '../../../ui/components/controls.js';
import { writePerCellCSV } from '../base-analysis-ui.js';
import { sampleMeansCSV } from '../../operations/csv-export.js';
import { FollowingAnalysisUI } from './base/following-analysis.js';
// Import PlotRegistry from canonical shared directory
import { PlotRegistry, requirePlotOptions } from '../../shared/plot-registry-utils.js';
import { BasePlot } from '../../plots/plot-base.js';
import { withoutPlotNames } from '../../shared/plot-name-options.js';
import {
  createPlotTypeSelector,
  offerPanes,
  renderPlotOptions,
  preparePageStatistics,
  renderSummaryStats,
  renderStatisticalAnnotations
} from '../components/index.js';
import { createVariableSelectorComponent } from '../shared/variable-selector.js';
import { PageSelectorComponent } from '../shared/page-selector.js';
import { loadPlotly } from '../../plots/plotly-loader.js';
import { createLayoutEngine } from '../../plots/layout-engine.js';
import { DETAILED_OPTIONS } from '../../options/detailed-options.js';
import { SAMPLES_LABEL } from '../../options/samples-option.js';
import { scopeOptionOf } from '../../options/cells-option.js';
import { followed } from '../../options/followed-names.js';
import { bracketsRenamed } from '../../plots/sample-brackets.js';
import { choicesOf, reconcileChoices, sameOptionValue } from '../../options/option-schema.js';
import { goneSentence, goneWords, groupsOfField, pagesListed } from '../../options/named-groups.js';
import { createGroupsHeld, requireGroupsOf } from '../../shared/groups-held.js';
import { renderOptionsForm } from '../components/render-options-form.js';
import { createCellGroups, groupsCompared } from '../../data/cell-groups.js';
import { looksMoved } from '../../../utils/category-state.js';
import { pageGroupsOf } from '../../data/page-groups.js';
import { cautionOfCells, cautionOfSamples, donorsOfPages, pagesOfSamples } from '../../data/sample-pages.js';
import { cellsOfDonorsCaution } from '../../stats/replicate-words.js';
import { cellsToCount, createFieldGroups } from './field-groups.js';
import { createPlotPanel } from '../components/plot-panel.js';
import { createPlotRoom, previewRoom } from '../components/plot-room.js';
import { untilDrawnOrWaiting } from '../../shared/plot-render-slot.js';
import { setOwnDataProperty } from '../../../../utils/exact-record.js';
import { excludeMissingCategoricalValues } from '../../data/page-values.js';
import { categoryCounts } from '../../shared/category-counts.js';
import { meansSaid } from '../../stats/sample-means-words.js';
import { PLACES, placePath } from '../../../../words/place-names.js';
import { valuesNoteOfGenes } from '../../../../data/expression-words.js';
import { pageNamedBy } from '../../shared/cell-scope.js';
import { analysisCostKind, runProgressively } from '../../shared/progressive-cells.js';
import { runRefusal } from '../../shared/run-refusals.js';
import { sameJson } from '../../../utils/same-json.js';
import { combineErrors, failureDetails, joinFailure, sayFailure } from '../../../../utils/errors.js';
import { listNames, namedError, plainSentence, quoteName } from '../../../actions/targets/names.js';
import { promiseWithResolvers } from '../../../../utils/promise-resolvers.js';
import { VARIABLE_TYPE_WORDS } from '../../../../words/data-names.js';

function requireSavedPlotOptions(entries) {
  if (!Array.isArray(entries)) {
    throw new TypeError('Detailed Analysis savedPlotOptions must be an array');
  }
  const optionsByPlot = new Map();
  for (const entry of entries) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== 'string' ||
      entry[0].length === 0 ||
      entry[1] === null ||
      typeof entry[1] !== 'object' ||
      Array.isArray(entry[1])
    ) {
      throw new TypeError(
        'Detailed Analysis savedPlotOptions must contain [plotType, options] pairs'
      );
    }
    const [plotType, options] = entry;
    if (!PlotRegistry.get(plotType)) {
      throw new Error(
        `Detailed Analysis saved plot type "${plotType}" was not found`
      );
    }
    if (optionsByPlot.has(plotType)) {
      throw new TypeError(
        `Detailed Analysis saved plot type "${plotType}" is duplicated`
      );
    }
    optionsByPlot.set(plotType, structuredClone(options));
  }
  return optionsByPlot;
}

/**
 * The drawing of a committed view (`DetailedAnalysisUI._committedView`): its
 * plot type with its options, over the pages it read; the value label and what
 * the values are grouped by (`groupingOf`) ride with the committed plot for its
 * CSV. The preview, the expanded view and a
 * picture of the analysis draw it.
 * @param {{config: Object, options: Object, pageData: Object[], layoutEngine: Object}} committed
 * @returns {import('../../plots/plot-picture.js').FigureDrawing}
 */
function figureOf({ config, options, pageData, layoutEngine }) {
  return {
    plotType: config.plotType,
    pageData,
    options: config.plotOptions,
    layoutEngine,
    valueLabel: BasePlot.getValueLabel(pageData),
    grouping: groupingOf(options, pageData)
  };
}

/**
 * The fields a committed view's values are grouped by: the field, and the
 * one it is split by; none for pages.
 * @param {Object} options - `DETAILED_OPTIONS`'
 * @param {Object[]} pageData
 * @returns {string[]}
 */
function groupingOf(options, pageData) {
  if (options.groupBy === '') return [];
  return pageData[0]?.series === undefined ? [options.groupBy] : [options.groupBy, options.splitBy];
}

/** What names a row of a committed view's statistics: its page, or its group and split. */
function namedBy({ options, pageData }) {
  const fields = groupingOf(options, pageData);
  return fields.length === 0 ? ['Page'] : fields;
}

/**
 * Detailed Analysis UI Component
 * An analysis that follows its settings, with detailed-specific functionality.
 */
export class DetailedAnalysisUI extends FollowingAnalysisUI {
  /**
   * Get page requirements for detailed analysis
   * @static
   * @returns {{ minPages: number, maxPages: number|null, description: string }}
   */
  static getRequirements() {
    return {
      // It has its own page selector, and groups by a field without any page.
      minPages: 0,
      maxPages: null, // No limit
      description: 'Select pages, or group by a field'
    };
  }

  /**
   * @param {Object} options
   * @param {Object} options.comparisonModule - Reference to main comparison module
   * @param {Object} options.dataLayer - Enhanced data layer
   */
  constructor(options) {
    super(options);

    this._idPrefix = this._instanceId ? `${this._instanceId}-detailed` : 'detailed';
    this._plotTypeSelectId = this._instanceId ? `${this._instanceId}-analysis-plot-type` : 'analysis-plot-type';

    // UI element references (detailed-specific)
    this._variableSelector = null;
    this._variableBlock = null;
    this._pageSelector = null;
    this._pageSelectContainer = null;
    this._optionsForm = null;
    /** What stands in the plot's place while none of its cells is shown. @type {HTMLElement|null} */
    this._emptyState = null;
    /** The line on the values a gene is plotted in, under the variable (`_updateValuesLine`). */
    this._valuesLine = null;

    // What is compared (`DETAILED_OPTIONS`): pages, or the categories of a field.
    this._options = DETAILED_OPTIONS.defaults({});
    // The categories chosen as "Groups to show", held to those the field has.
    this._groups = this._holdGroups();
    /** Whether the line above the plot says that groups chosen are not there. */
    this._groupsSaidGone = false;
    /** Stops hearing the computed data's changes (`_watchComputed`), once heard. @type {(() => void)|null} */
    this._stopComputedWatch = null;
    // The categories offered as "Groups to show", counted once a field is chosen, and the cells of the ones compared.
    this._fieldGroups = createFieldGroups({
      dataLayer: this.dataLayer,
      onReady: () => this._refreshOptions(),
      onError: error => this._notifications.error(`Detailed analysis groups: ${sayFailure(error)}`, { ...failureDetails(error), category: 'analysis' })
    });
    this._cellGroups = createCellGroups(this.dataLayer);
    /** The open cells the groups' counts were taken of. */
    this._cellsSeen = this.dataLayer?.state?.cellIdentity ?? null;

    // Session-only saved options per plot type
    this._savedPlotOptions = new Map();

    // The last committed result: the exact config snapshot a run started from,
    // the data it fetched for that config, and its layout engine. The expanded
    // view draws from this snapshot, never from `_currentConfig`, which the
    // controls change before the debounced run fetches matching data.
    /** @type {{config: Object, options: Object, pageData: Object[], layoutEngine: Object, caution: import('../../stats/replicate-words.js').ReplicateCaution|null}|null} */
    this._committedView = null;
    /**
     * The committed plot: its preview, its expanded view and their exports
     * (`ui/components/plot-panel.js`). `_modal` is the expanded view while it is
     * open, from its opening to the start of its close.
     */
    this._plotPanel = createPlotPanel({
      notifications: this._notifications,
      fileName: () => (this._committedView === null ? 'Detailed analysis' : `Detailed analysis, ${this._titleOf(this._committedView.pageData)}`),
      table: () => this._committedTable(),
      toFigure: how => this.comparisonModule.addToFigure(this, how),
      whileBusy: (region, run) => this._whileBusy(region, run),
      track: (task, context, how) => this._trackInteractiveTask(task, context, how),
      onOpen: modal => {
        this._modal = modal;
        this._sayInExpanded(modal);
      },
      onClose: modal => {
        if (this._modal !== modal) return;
        this._modal = null;
        this._sayInExpanded(null);
      }
    });
    /** Keeps the preview as high as its plot asks, where it asks for a height. */
    this._previewRoom = createPlotRoom();
    this._destroyPromise = null;
    this._modalRenderGeneration = 0;

    // Genes read for more of the open cells (Genes read for): a gene's plot
    // is drawn again on the cells now read, once the growth ends (the
    // detailed view follows its inputs; it has no Run to go stale).
    const geneSampleState = this.dataLayer?.state ?? null;
    let geneCells = geneSampleState?.getGeneSample?.()?.cells ?? null;
    const onGeneSample = ({ sample = null, growth = null } = {}) => {
      const cells = sample?.cells ?? null;
      if (this._isDestroyed || growth != null || cells === geneCells) return;
      geneCells = cells;
      if (this._runReadsGenes() && this._committedView !== null) this._scheduleUpdate(undefined, { sameCells: true });
    };
    geneSampleState?.on?.('gene-sample:changed', onGeneSample);
    // Genes read again on the same cells, once they have their values.
    const drawGeneAgain = ({ read }) => {
      if (!read || this._isDestroyed) return;
      if (this._currentConfig?.dataSource?.type === 'gene_expression' && this._committedView !== null) this._scheduleUpdate();
    };
    geneSampleState?.on?.('gene-values:changed', drawGeneAgain);
    // Data mapping › Expression values changed: a gene's plot is drawn again in the values now shown.
    const onExpression = () => {
      if (this._isDestroyed) return;
      this._updateValuesLine();
      if (this._runReadsGenes() && this._committedView !== null) this._scheduleUpdate(undefined, { sameCells: true });
    };
    geneSampleState?.on?.('expression:changed', onExpression);
    this._stopGeneSampleWatch = () => {
      geneSampleState?.off?.('gene-sample:changed', onGeneSample);
      geneSampleState?.off?.('gene-values:changed', drawGeneAgain);
      geneSampleState?.off?.('expression:changed', onExpression);
    };

    // Bind methods
    this._handleVariableChange = this._handleVariableChange.bind(this);
    this._handlePlotTypeChange = this._handlePlotTypeChange.bind(this);
    this._handlePlotOptionChange = this._handlePlotOptionChange.bind(this);
    this._openExpandedView = this._openExpandedView.bind(this);
  }

  /**
   * Render the complete UI structure (implements abstract method from BaseAnalysisUI)
   * @override
   */
  _render() {
    this._container.innerHTML = '';
    // Use classList.add to preserve original classes (e.g., analysis-mode-content)
    this._container.classList.add('detailed-analysis-ui');

    // Controls container
    this._controlsContainer = document.createElement('div');
    this._controlsContainer.className = 'detailed-analysis-controls';
    this._container.appendChild(this._controlsContainer);

    // A variable the dataset no longer holds is said here, under the controls.
    this._container.appendChild(this._getGoneLine().root);

    // The one status line: the drawing under way, with Cancel, or how one
    // ended without a plot; else the cells the shown plot used and how the
    // open cells were chosen. The rest is behind its (i).
    this._container.appendChild(this._getResultLine().root);

    // Preview container
    this._previewContainer = document.createElement('div');
    this._previewContainer.className = 'analysis-preview-container empty';
    this._container.appendChild(this._previewContainer);

    // Actions container
    this._actionsContainer = document.createElement('div');
    this._actionsContainer.className = 'analysis-actions';
    this._actionsContainer.hidden = true;
    this._container.appendChild(this._actionsContainer);

    // Render controls
    this._renderControls();
  }

  /**
   * Render the control panel
   */
  _renderControls() {
    this._optionsForm?.destroy();
    this._optionsForm = null;
    this._pageSelector?.destroy();
    this._pageSelector = null;
    this._controlsContainer.innerHTML = '';
    this._sayGone();

    // No dataset open: said as every analysis says it (`validateDataRequirements`).
    const data = this.validateDataRequirements();
    if (!data.valid) {
      this._controlsContainer.replaceChildren(createStatusLine({ tone: 'muted', text: data.error }).root);
      const invalidationRequestId = this._invalidateAnalysisRequest();
      this._trackInteractiveTask(
        this._hidePreview(invalidationRequestId),
        'Detailed preview cleanup'
      );
      return;
    }

    let pages;
    try {
      pages = this.dataLayer.getPages();
    } catch (err) {
      console.error('[DetailedAnalysisUI] Failed to get pages:', err);
      this._controlsContainer.replaceChildren(createStatusLine({
        tone: 'danger',
        text: `${joinFailure(`The highlight pages could not be read`, sayFailure(err))}`
      }).root);
      return;
    }

    // Variable selectors, and the values a gene is plotted in
    this._renderVariableSelectors();
    this._updateValuesLine();

    // What is compared
    this._renderOptions();
    if (this._comparesPages()) this._renderPageSelector(pages);

    // Plot type selector (only if variable selected)
    if (this._currentConfig.dataSource.variable) {
      this._renderPlotTypeSelector();
    }
  }

  /**
   * The controls offer the fields and the pages there are now, where they
   * stand: the same elements, so that a press on them, the focus and a word
   * half typed hold. They are built where they open or close, and where the
   * page selector comes or goes.
   * @override
   */
  _renewControls() {
    const selects = this._comparesPages() && this.dataLayer.getPages().length > 0;
    if (this._optionsForm === null || selects !== (this._pageSelector !== null) || !this.validateDataRequirements().valid) {
      this._renderControls();
      return;
    }
    this._syncVariableSelectorToConfig();
    this._updateValuesLine();
    this._pageSelector?.showChoice(this.getSelectedPages());
    this._refreshOptions();
  }

  /**
   * The values a gene is plotted and compared in, said under it as an
   * analysis with a form says them (`FormBasedAnalysisUI` `_valuesNote`).
   * @private
   */
  _updateValuesLine() {
    if (this._valuesLine === null) return;
    const { type, variable } = this._currentConfig.dataSource;
    this._valuesLine.root.hidden = type !== 'gene_expression' || !variable;
    if (this._valuesLine.root.hidden) return;
    const note = valuesNoteOfGenes([{ gene: variable, ...this.dataLayer.valuesOfGene(variable) }], placePath(PLACES.dataMapping, PLACES.expressionValues));
    this._valuesLine.set(note.text, note.detail, note.tone ?? 'muted');
  }

  /**
   * What is plotted or compared and the dataset no longer holds: kept, and
   * said until another is chosen.
   * @private
   */
  _sayGone() {
    const line = this._getGoneLine();
    const gone = this._goneVariable();
    this._groupsSaidGone = false;
    if (gone !== null) {
      // A gene the person deleted, which they can restore, is said so; one deleted for good is no longer held.
      const deleted = this._currentConfig.dataSource.type === 'gene_expression' && this.dataLayer.geneDeletion(gone) === 'deleted';
      if (deleted) line.set(this._goneWords({ control: 'Variable', deleted }), this._deletedGeneText(gone));
      else line.set(this._goneWords({ control: 'Variable' }), `${this._currentConfig.dataSource.type === 'gene_expression' ? this._goneGeneText(gone) : this._goneText([gone])} Choose another variable.`);
      return;
    }
    const option = this._goneOption();
    if (option === null) {
      line.set();
    } else if (option.groups === null) {
      line.set(this._goneWords({ control: option.label }), `${this._goneText([option.name])} Choose another field.`);
    } else {
      this._groupsSaidGone = true;
      line.set(goneWords(option.label, option.groups), plainSentence(goneSentence(option.label, option.groups)));
    }
  }

  /** The cells the next drawing takes, for the groups listed to be counted on. @private */
  _cellsToCount() {
    const { cells, held } = this._cellsNow();
    return cellsToCount(cells, held);
  }

  /** What the options offer now (`options/detailed-options.js`). @private */
  _optionsContext() {
    return {
      categoricalFields: this.dataLayer.getAvailableVariables('categorical_obs').map(info => ({ key: info.key })),
      groupsFor: (entry, record) => this._groups.withEmpty(entry, record, this._fieldGroups.groups(record.groupBy, this._cellsToCount())),
      groupsGone: (entry, record) => this._groups.gone(entry, record)?.names ?? [],
      groupsChosen: (entry, record) => this._groups.choose(entry, record),
      pages: this.dataLayer.getPages().map(page => ({ id: page.id, name: page.name })),
      splits: this._currentConfig.dataSource.type !== 'categorical_obs',
      holdsArray: (_slot, key) => this._hasField('categorical_obs', key)
    };
  }

  /** The choice of what is compared, with the options that go with it. @private */
  _renderOptions() {
    const context = this._optionsContext();
    this._options = reconcileChoices(DETAILED_OPTIONS, this._options, context);
    this._optionsForm = renderOptionsForm({
      schema: DETAILED_OPTIONS,
      value: this._options,
      context,
      onChange: (record, key) => {
        const before = this._options;
        this._applyOptions(record);
        // Another field takes its groups back to all of them: the options that changed are one step.
        const changed = key === null ? Object.keys(record) : Object.keys(record).filter(each => each === key || !sameOptionValue(before[each], record[each]));
        this._recordPersonChange('detailed', { options: Object.fromEntries(changed.map(each => [each, structuredClone(record[each])])) });
      }
    });
    this._controlsContainer.appendChild(this._optionsForm.root);
  }

  /** Compare as a caution's button says: a person's step. @private */
  _useOptions(options) {
    const next = this._optionsWith(options, this._currentConfig.dataSource.type);
    this._applyOptions(next);
    this._optionsForm?.setValue(next);
    this._recordPersonChange('detailed', { options: structuredClone(options) });
  }

  /** What the options offer changed (a page, a field's counts): the choices the data still holds stay. @private */
  _refreshOptions() {
    if (this._optionsForm !== null) this._options = this._optionsForm.setContext(this._optionsContext());
    this._sayGone();
  }

  /** @override */
  onPagesOffered() {
    this._refreshOptions();
  }

  /**
   * Compare what `record` says (a person's change, or `setPlot`'s). The page
   * selector stands only while pages are compared.
   * @param {Object} record
   * @private
   */
  _applyOptions(record) {
    const byPages = this._options.groupBy === '';
    if (!sameJson(record, this._options)) this._takePlotNamesOff();
    this._options = record;
    // The next try at groups that could not be read.
    this._fieldGroups.askAgain();
    if (byPages !== (record.groupBy === '')) this._renderControls();
    else this._sayGone();
    this._scheduleUpdate();
  }

  /**
   * Attach the two-step variable selector, building it exactly once.
   *
   * The selector owns a state this panel's config cannot express: a type
   * chosen while its variable is still unchosen. Changing the type reports
   * `('', '')`, which this panel would read as "selection cleared": wiping
   * `dataSource.type` and rebuilding the selector from that empty config would
   * replace the type the user had just chosen by "None". The selector is
   * built once and re-attached across rebuilds instead, so the control that
   * raises a change is never destroyed by it.
   */
  _renderVariableSelectors() {
    if (this._variableBlock !== null) {
      this._syncVariableSelectorToConfig();
      this._controlsContainer.appendChild(this._variableBlock);
      return;
    }

    const variableBlock = document.createElement('div');
    variableBlock.className = 'control-block';
    const selectorContainer = document.createElement('div');
    variableBlock.appendChild(selectorContainer);
    this._controlsContainer.appendChild(variableBlock);

    try {
      this._variableSelector = createVariableSelectorComponent({
        dataLayer: this.dataLayer,
        container: selectorContainer,
        allowedTypes: ['categorical', 'continuous', 'gene'],
        idPrefix: this._idPrefix,
        typeLabel: 'Variable',
        initialSelection: this._currentConfig.dataSource.type ? {
          type: this._currentConfig.dataSource.type,
          variable: this._currentConfig.dataSource.variable
        } : undefined,
        onVariableChange: this._handleVariableChange
      });
    } catch (err) {
      console.error('[DetailedAnalysisUI] Failed to load variables:', err);
      variableBlock.appendChild(createStatusLine({
        tone: 'danger',
        text: 'Some variables could not be loaded.'
      }).root);
      // Leave the block unowned so the next render can try again.
      return;
    }

    this._valuesLine = createDetailedStatusLine({ tip: 'data-mapping-expression-values', label: 'About the values the gene is plotted in' });
    this._valuesLine.line.classList.add('analysis-values-line');
    variableBlock.appendChild(this._valuesLine.root);
    this._variableBlock = variableBlock;
  }

  /**
   * Push a config this panel owns — a restored session, a copied window — into
   * the live selector.
   *
   * A config that already agrees with what the selector reports is left alone:
   * re-rendering it would discard a type the user has chosen but not yet paired
   * with a variable, which is exactly the state `dataSource` cannot carry.
   */
  _syncVariableSelectorToConfig() {
    if (this._variableSelector === null) return;
    const shown = this._variableSelector.getSelectedVariable();
    const { type, variable } = this._currentConfig.dataSource;
    if (shown.type === type && shown.variable === variable) return;
    this._variableSelector.setSelectedVariable(type, variable);
  }

  /**
   * The variable plotted when the open dataset no longer holds it (a
   * computed column removed since, a state put back onto a dataset without
   * it), or a gene the person deleted, else null. A gene is judged once the
   * gene names are read.
   * @returns {string|null}
   * @private
   */
  _goneVariable() {
    const { type, variable } = this._currentConfig.dataSource;
    if (!type || !variable) return null;
    if (type === 'gene_expression' && this.dataLayer.state?.areGenesPending?.() === true) return null;
    if (!this._hasField(type, variable)) return variable;
    return type === 'gene_expression' && this.dataLayer.geneDeletion(variable) !== null ? variable : null;
  }

  /**
   * The first option naming a field the dataset no longer holds, or groups
   * that are not there (`groups`: categories its field does not have, clusters
   * computed again since, a page deleted), as an analysis with a form finds
   * it: its label and the name it holds, or null.
   * @returns {{label: string, name: string, groups: import('../../options/named-groups.js').GoneGroups|null}|null}
   * @private
   */
  _goneOption() {
    const context = this._optionsContext();
    for (const entry of DETAILED_OPTIONS.entries) {
      const value = this._options[entry.key];
      if (entry.when?.(this._options, context) === false) continue;
      if (entry.names === 'obs' && value !== '' && !context.holdsArray('obs', value)) return { label: entry.label, name: value, groups: null };
      const groups = this._groups.gone(entry, this._options);
      if (groups !== null) return { label: entry.label, name: groups.names[0], groups };
    }
    return null;
  }

  /** What holds the categories compared, and the page they are taken of, to those there are. @private */
  _holdGroups() {
    const fieldOf = (entry, options) => (entry.categoryOf === undefined ? '' : options[entry.categoryOf]);
    return createGroupsHeld({
      schema: () => DETAILED_OPTIONS,
      listed: (entry, options) => (entry.scope === true ? pagesListed(this.dataLayer) : groupsOfField(this.dataLayer, fieldOf(entry, options))),
      read: (entry, options) => this.dataLayer.ensureObsFieldLoaded(fieldOf(entry, options)),
      nameNow: (entry, options, label, of) => this._categoryNow(fieldOf(entry, options), label, of),
      onNumbered: () => this._watchComputed()
    });
  }

  /**
   * Read the categories the options `partial` sets name some of, so that
   * `setPlot` holds each name to those there are.
   * @param {Object} partial
   * @param {{signal?: AbortSignal|null}} [how]
   */
  async readCategoriesNamed(partial, { signal = null } = {}) {
    await this._groups.readNamed({ ...this._options, ...partial }, Object.keys(partial), { signal });
  }

  /** Which clusters a field shows may be known only once they are made. @override */
  _onComputedChanged() {
    if (!this._groups.numbered(this._options)) return;
    const said = this._groupsSaidGone;
    this._refreshOptions();
    if (this._groupsSaidGone !== said) this._scheduleUpdate();
  }

  /**
   * Whether there is something to plot: a variable the dataset holds, over
   * pages, or over the categories of a field it holds.
   * @override
   */
  _canRunAnalysis() {
    const { dataSource, plotType } = this._currentConfig;
    if (!dataSource.variable || !plotType || this._goneVariable() !== null) return false;
    if (this._goneOption() !== null) return false;
    return this._comparesPages() ? this.getSelectedPages().length > 0 : !(this._options.groups.mode === 'subset' && this._options.groups.ids.length === 0);
  }

  /** The groups chosen are held to the field's categories before anything is drawn, which reads them. @override */
  async _runAnalysisIfValid(scheduledRequestId = null) {
    if (!this._isDestroyed) {
      // A field that could not be read says so where the plot reads it.
      await this.readCategoriesNamed(this._options).catch(() => {});
      if (!this._isDestroyed) this._sayGone();
    }
    return super._runAnalysisIfValid(scheduledRequestId);
  }

  /**
   * The pages changed, or the open cells did (Apply in place). The categories
   * of a field are other cells only when the open cells are, or when they are
   * taken of a page's.
   * @override
   */
  _applyHighlightChange() {
    const cells = this.dataLayer.state?.cellIdentity ?? null;
    const othersOpen = cells !== this._cellsSeen;
    this._cellsSeen = cells;
    if (othersOpen) this._fieldGroups.reset();
    if (this._comparesPages()) this._updatePageSelectorCounts();
    else this._refreshOptions();
    if (this._canRunAnalysis() && (othersOpen || this._pagesDrawn().length > 0)) this._scheduleUpdate(undefined, { sameCells: this._pagesAsDrawn() });
  }

  /** @override */
  _analysisName() {
    return 'detailed';
  }

  /** @override */
  _pagesDrawn() {
    if (this._comparesPages()) return this.getSelectedPages();
    const page = pageNamedBy(this._options.cells);
    return page === null ? [] : [page];
  }

  /** @override */
  _cellsOption() {
    const entry = scopeOptionOf(DETAILED_OPTIONS, this._options);
    return entry === null ? null : { label: entry.label, every: choicesOf(entry, this._optionsContext(), this._options).find(choice => choice.value === 'all').label };
  }

  /** @override */
  _valuesRead() {
    return this._runReadsGenes() ? this.dataLayer.valuesOfGene(this._currentConfig.dataSource.variable).transform : null;
  }

  /** A feature of another modality has a sample of its own, known once it is a field. @override */
  async _genesReadFor() {
    const gene = this._currentConfig.dataSource.variable;
    await this.dataLayer.openGenes([gene]);
    return this.dataLayer.geneSampleOf([gene]);
  }

  /** @override */
  _drawNow() {
    this._modalRenderGeneration += 1;
    return this._runAnalysisIfValid();
  }

  /** What a caller who needs its plot does first. @override */
  resultNeeded() {
    return this._noCells ?? 'Detailed has nothing to plot yet: choose it first (analysis_detailed_set).';
  }

  /** Its variable, its options and the pairs its brackets compare, under the names of now. @override */
  followRenames() {
    const renamed = this._isDestroyed ? null : this._renamedSince();
    if (renamed === null) return;
    const { groupBy = '', splitBy = '' } = this._options;
    // The parts of a split are what is compared, else the groups, else the pages.
    const nameOf = groupBy === '' ? renamed.page
      : splitBy === '' ? name => renamed.category(renamed.lastingField(groupBy), name, this._groups.of('groups'))
        : name => renamed.category(renamed.lastingField(splitBy), name);
    this._currentConfig.plotOptions = bracketsRenamed(this._currentConfig.plotOptions, nameOf);
    for (const [plotTypeId, options] of this._savedPlotOptions) this._savedPlotOptions.set(plotTypeId, bracketsRenamed(options, nameOf));
    this._options = followed(DETAILED_OPTIONS, this._options, renamed, undefined, entry => this._groups.of(entry.key));
    const { dataSource } = this._currentConfig;
    dataSource.variable = renamed.field(dataSource.type === 'gene_expression' ? 'var' : 'obs', dataSource.variable);
  }

  /**
   * The fields changed: the selector offers the fields there are now, and a
   * field plotted is plotted again (another column may be under its key, or
   * none), where it can draw (`_runAnalysisIfValid`).
   * @override
   */
  onFieldsChanged() {
    if (this._isDestroyed) return;
    this.followRenames();
    if (!this._controlsContainer) return;
    this._variableSelector?.refresh();
    // Its categories may be others under the same key: counted again when next shown.
    this._fieldGroups.reset();
    this._renewControls();
    const { type, variable } = this._currentConfig.dataSource;
    if (variable && (type !== 'gene_expression' || this._options.groupBy !== '')) this._scheduleUpdate(undefined, { sameCells: true });
  }

  /** How the legends show the fields a view is drawn by. @private */
  _looksNow({ config: { dataSource }, options }) {
    return this.dataLayer.looksOf([dataSource.type === 'categorical_obs' ? dataSource.variable : '', options.groupBy, options.splitBy].filter(name => name !== ''));
  }

  /** Drawn again where a legend shows its categories in other colors than the plot does. @private */
  _followLooks() {
    const view = this._committedView;
    if (this._isDestroyed || view === null || !looksMoved(view.looks, this._looksNow(view))) return;
    this._refreshOptions();
    this._scheduleUpdate(undefined, { sameCells: true });
  }

  /** @override */
  onColorsChanged() {
    this._followLooks();
  }

  /** Another view in focus has colors of its own. @override */
  onCellVisibilityChanged() {
    super.onCellVisibilityChanged();
    this._followLooks();
  }

  /**
   * Render page selector using shared PageSelectorComponent
   */
  _renderPageSelector(pages) {
    if (pages.length === 0) {
      const none = document.createElement('p');
      none.className = 'empty-state';
      none.textContent = `Create highlight pages in ${PLACES.highlighting.name}, or group by a field.`;
      this._controlsContainer.appendChild(none);
      return;
    }

    // Create container for the component
    this._pageSelectContainer = document.createElement('div');
    this._controlsContainer.appendChild(this._pageSelectContainer);

    // Create PageSelectorComponent
    this._pageSelector = new PageSelectorComponent({
      dataLayer: this.dataLayer,
      container: this._pageSelectContainer,
      onSelectionChange: this._handlePageChange,
      onColorChange: this._handlePageColorChange,
      showColorPicker: true,
      showCellCounts: true,
      showSelectAll: true,
      initialSelection: this.getSelectedPages(),
      includeDerivedPages: true,
      getCellCountForPageId: (pageId) => this.dataLayer.getCellCountForPageId(pageId)
    });
  }

  /**
   * Render plot type selector
   */
  _renderPlotTypeSelector() {
    const dataKind = this._currentConfig.dataSource.type === 'categorical_obs'
      ? 'categorical' : 'continuous';

    // Auto-select first compatible plot type if none selected
    if (!this._currentConfig.plotType) {
      const compatiblePlots = PlotRegistry.getForDataType(dataKind);
      if (compatiblePlots.length > 0) {
        this._currentConfig.plotType = compatiblePlots[0].id;
      }
    }

    const plotTypeSelector = createPlotTypeSelector({
      dataType: dataKind,
      selectedId: this._currentConfig.plotType,
      onChange: this._handlePlotTypeChange,
      id: this._plotTypeSelectId
    });
    this._controlsContainer.appendChild(plotTypeSelector);
  }

  /** @override */
  _heldSettings() {
    return {
      ...super._heldSettings(),
      options: this._options,
      ...this._groups.settings(this._options),
      savedPlotOptions: Array.from(this._savedPlotOptions.entries())
    };
  }

  exportSettings() {
    requireSavedPlotOptions(Array.from(this._savedPlotOptions.entries()));
    return super.exportSettings();
  }

  importSettings(settings) {
    this._requireExactSettingsKeys(
      settings,
      ['config', ...(Object.hasOwn(settings ?? {}, 'groupsOf') ? ['groupsOf'] : []), 'options', 'savedPlotOptions', ...this._heldPageKeys()],
      'Detailed Analysis settings'
    );
    const base = this._requireBaseSettings(settings);
    const savedPlotOptions = requireSavedPlotOptions(settings.savedPlotOptions);
    // Held to its shape alone: a field, a category or a page the dataset does not hold is kept, and said (`_sayGone`).
    const options = DETAILED_OPTIONS.normalize(settings.options);
    if (settings.groupsOf !== undefined) requireGroupsOf(settings.groupsOf, DETAILED_OPTIONS, options, 'Detailed Analysis');

    this._savedPlotOptions = savedPlotOptions;
    this._options = options;
    this._groups.restore(settings.groupsOf);
    this._applyBaseSettings(base);
  }

  // ===========================================================================
  // Event Handlers
  // ===========================================================================

  /**
   * Handle variable selection change from two-step selector.
   *
   * `dataSource` mirrors a *complete* selection only. An incomplete one — the
   * type chosen, its variable not yet picked — belongs to the selector, and
   * `_renderVariableSelectors()` keeps that selector alive across the rebuilds
   * below so the mirror never overwrites it.
   *
   * @param {string} type - Variable type (categorical_obs, continuous_obs, gene_expression)
   * @param {string} variable - Variable key
   */
  _handleVariableChange(type, variable) {
    const before = { ...this._currentConfig.dataSource };
    this._applyVariable(type && variable ? { type, key: variable } : null);
    // A person's choice of what to plot: a step (`analysis.detailed.set`).
    const after = this._currentConfig.dataSource;
    if (after.type !== before.type || after.variable !== before.variable) {
      this._recordPersonChange('detailed', { variable: after.variable ? { type: after.type, key: after.variable } : null });
    }
  }

  /**
   * Plot `variable` (`{type, key}`), or nothing (null); the plot follows its
   * data kind. A type chosen without a variable changes nothing downstream.
   * @param {{type: string, key: string}|null} variable
   * @private
   */
  _applyVariable(variable) {
    const { type, variable: shown } = this._currentConfig.dataSource;
    if (variable?.type !== type || variable.key !== shown) this._takePlotNamesOff();
    if (variable !== null) {
      this._currentConfig.dataSource.type = variable.type;
      this._currentConfig.dataSource.variable = variable.key;

      // Update plot type based on data kind
      const dataKind = variable.type === 'categorical_obs' ? 'categorical' : 'continuous';
      this._updatePlotTypeForDataKind(dataKind);

      // Re-render so the plot type selector appears for the new data kind.
      this._renderControls();
      this._scheduleUpdate();
    } else if (this._currentConfig.dataSource.variable) {
      // The selection became incomplete: drop the plot type selector it fed.
      this._clearDataSource();
      this._renderControls();
      this._scheduleUpdate();
    }
  }

  /**
   * Set what the analysis plots (`analysis.detailed.set`), only the parts
   * given: the variable (a field or a gene by name, or null), what is
   * compared (`DETAILED_OPTIONS`), the plot (a plot type the variable's kind
   * offers) and plot options of that plot.
   * Everything is checked before anything changes; a name that does not
   * resolve is refused with a RangeError naming what there is.
   *
   * @param {{variable?: {type: string, key: string}|null, options?: Object, plot?: string,
   *   plotOptions?: Array<{option: string, value: unknown}>}} change
   * @returns {boolean} whether anything changed
   */
  setPlot({ variable, options, plot, plotOptions }) {
    if (variable !== undefined && variable !== null) {
      if (!this._hasField(variable.type, variable.key)) {
        const keys = (this.dataLayer.getAvailableVariables(variable.type) ?? []).map(entry => entry.key);
        const feature = variable.type === 'gene_expression' ? this.dataLayer.state.featuresAmong?.([variable.key])[0] : undefined;
        throw namedError(RangeError, 'variable-unknown', `There is no ${VARIABLE_TYPE_WORDS[variable.type] ?? variable.type} ${quoteName(variable.key)} to plot; ${feature === undefined ? `there are ${listNames(keys)}` : `${quoteName(feature.modality)} has it: name it ${quoteName(feature.name)}`}.`,
          { kind: variable.type === 'gene_expression' ? 'gene' : 'field', name: variable.key, field: null });
      }
    }
    const kindOf = type => (type === 'categorical_obs' ? 'categorical' : 'continuous');
    const nextType = variable === undefined ? this._currentConfig.dataSource.type : variable?.type ?? '';
    if ((plot !== undefined || plotOptions !== undefined) && !nextType) {
      throw namedError(RangeError, 'variable-not-chosen', 'Detailed has nothing to plot yet: choose its variable first.');
    }
    const compatible = nextType ? PlotRegistry.getForDataType(kindOf(nextType)).map(entry => entry.id) : [];
    if (plot !== undefined && !compatible.includes(plot)) {
      throw namedError(RangeError, 'plot-unsuited', `Detailed cannot draw ${quoteName(plot)} for this variable; it draws ${listNames(compatible)}.`);
    }
    const plotId = plot ?? (compatible.includes(this._currentConfig.plotType) ? this._currentConfig.plotType : compatible[0]);
    const schema = plotId ? PlotRegistry.get(plotId)?.optionSchema ?? {} : {};
    requirePlotOptions(schema, plotOptions ?? [], `The ${plotId} plot`);
    const nextOptions = options === undefined ? null : this._optionsWith(options, nextType);
    const shownNow = () => JSON.stringify([this._currentConfig, this._options]);
    const before = shownNow();
    if (nextOptions !== null) {
      for (const key of Object.keys(options)) this._groups.choose(DETAILED_OPTIONS.entry(key), nextOptions);
    }
    if (nextOptions !== null && !DETAILED_OPTIONS.keys.every(key => sameOptionValue(nextOptions[key], this._options[key]))) {
      this._applyOptions(nextOptions);
      this._optionsForm?.setValue(nextOptions);
    }
    if (variable !== undefined) {
      const applied = () => {
        const shown = this._currentConfig.dataSource;
        return variable === null ? !shown.variable : shown.type === variable.type && shown.variable === variable.key;
      };
      // The selector shows it (and may apply it, as a person's choice does); applied once either way.
      if (!applied()) this._variableSelector?.setSelectedVariable(variable?.type ?? '', variable?.key ?? '');
      if (!applied()) this._applyVariable(variable);
    }
    // Applied, not reported as the person's (the action's own step holds it): a person's change
    // is a step of its own even while an action runs (dispatcher `recordObserved`).
    if (plot !== undefined && plot !== this._currentConfig.plotType) {
      this._applyPlotType(plot);
      this._renderControls();
    }
    for (const { option, value } of plotOptions ?? []) this._applyPlotOption(option, value);
    return shownNow() !== before;
  }

  /**
   * The options with those `given` set, for a variable of `type`: checked
   * against the data, a group named among those its field has; another field
   * to group by takes back what was chosen of the one before.
   * @param {Object} given
   * @param {string} type
   * @returns {Object}
   * @private
   */
  _optionsWith(given, type) {
    const context = { ...this._optionsContext(), splits: type !== 'categorical_obs' };
    const keys = Object.keys(given);
    const next = this._groups.settled({ ...this._options, ...structuredClone(given) }, this._options, keys, context);
    if (given.splitBy === undefined && next.splitBy === next.groupBy) next.splitBy = '';
    if (given.samples === undefined && [next.groupBy, next.splitBy].includes(next.samples)) next.samples = '';
    return DETAILED_OPTIONS.normalize(next, context, keys);
  }

  _handlePageChange = (pageIds) => {
    this._takePersonsPages(pageIds);
    this._scheduleUpdate();
  };

  _handlePageColorChange = (pageId, color) => {
    this.dataLayer?.setPageColor?.(pageId, color);
    this._scheduleUpdate(undefined, { sameCells: true });
  };

  /** A person's choice of plot (the plot type selector): a step (`analysis.detailed.set`). */
  _handlePlotTypeChange(plotTypeId) {
    if (plotTypeId !== this._currentConfig.plotType) this._recordPersonChange('detailed', { plot: plotTypeId });
    this._applyPlotType(plotTypeId);
  }

  /** Draw `plotTypeId` with its saved options (a person's choice, or `setPlot`'s). */
  _applyPlotType(plotTypeId) {
    this._currentConfig.plotType = plotTypeId;
    this._currentConfig.plotOptions = this._getSavedOptionsForPlotType(plotTypeId);
    this._scheduleUpdate(undefined, { sameCells: true });
    this._renderModalOptions();
  }

  /** A person's plot option (the expanded view's options): a step (`analysis.detailed.set`). */
  _handlePlotOptionChange(key, value) {
    if (this._currentConfig.plotOptions[key] !== value) {
      this._recordPersonChange('detailed', { plotOptions: [{ option: key, value }] });
    }
    this._applyPlotOption(key, value);
  }

  /** Set one plot option and keep it for its plot type (a person's change, or `setPlot`'s). */
  _applyPlotOption(key, value) {
    setOwnDataProperty(this._currentConfig.plotOptions, key, value);
    this._saveOptionsForPlotType(this._currentConfig.plotType, this._currentConfig.plotOptions);
    this._scheduleUpdate(undefined, { sameCells: true });
    this._renderModalOptions();
  }

  // ===========================================================================
  // Helper Methods
  // ===========================================================================

  /**
   * Clear data source selection
   */
  _clearDataSource() {
    this._currentConfig.dataSource.type = '';
    this._currentConfig.dataSource.variable = '';
    this._currentConfig.plotType = '';
    this._currentConfig.plotOptions = {};
  }

  /**
   * Update plot type based on data kind (categorical vs continuous)
   * @param {string} kind - 'categorical' or 'continuous'
   */
  _updatePlotTypeForDataKind(kind) {
    const compatiblePlots = PlotRegistry.getForDataType(kind);
    const currentPlotCompatible = compatiblePlots.find(p => p.id === this._currentConfig.plotType);

    if (!currentPlotCompatible && compatiblePlots.length > 0) {
      this._currentConfig.plotType = compatiblePlots[0].id;
      this._currentConfig.plotOptions = {};
    }
  }

  /** @override */
  _scheduleUpdate(delay, how) {
    this._modalRenderGeneration += 1;
    super._scheduleUpdate(delay, how);
  }

  // _canRunAnalysis(), _scheduleUpdate(), _runAnalysisIfValid() - inherited from BaseAnalysisUI

  // ===========================================================================
  // Analysis Execution
  // ===========================================================================

  /** @override */
  _canDraw() {
    return this._canRunAnalysis();
  }

  /** A gene's values are read when the variable is a gene's. @override */
  _runReadsGenes() {
    return this._currentConfig?.dataSource?.type === 'gene_expression';
  }

  /**
   * Run the analysis (implements abstract method from BaseAnalysisUI)
   * @override
   */
  _runAnalysis(requestId, job) {
    return this._whileBusy(this._previewContainer, () => this._drawPasses(requestId, job));
  }

  /** Take the cells it draws and draw them, a first pass before the whole where that answers sooner. @private */
  async _drawPasses(requestId, job) {
    if (!this._isCurrentAnalysisRequest(requestId)) return;
    const openCells = this.dataLayer.state?.pointCount ?? 0;
    const isCurrent = () => this._isCurrentAnalysisRequest(requestId);
    const progress = { shown: null };
    const taken = await this._takeCells();
    if (!isCurrent()) return;
    const noCells = this._noCellReason(taken);
    if (noCells !== null) {
      if (!(await this._hidePreview(requestId))) return;
      this._drewNothing(noCells);
      this._emptyState = createEmptyState(noCells);
      this._previewContainer.before(this._emptyState);
      return;
    }
    try {
      // A first pass on a uniform sample of the open cells, when it answers
      // sooner by enough to be worth its cost (measured on this device);
      // each pass draws its plot.
      const done = await runProgressively({
        kind: analysisCostKind(this._getJobTitle(), this._runReadsGenes() ? 'gene' : 'column'),
        dataLayer: this.dataLayer,
        job,
        isCurrent,
        progress,
        pass: async sample => {
          await this._runPreviewAnalysis(requestId, job, taken, {
            sample,
            onDrawn: () => {
              if (sample === null) return;
              progress.shown = sample;
              this._showCellsUsed(sample, openCells, 'refining');
              // Canceled or superseded while refining: the first pass stays
              // on screen, saying it is one.
              this._registerAnalysisInvalidationCleanup(requestId, () => {
                if (progress.shown === sample) this._showCellsUsed(sample, openCells, 'stopped');
              });
            },
          });
          return isCurrent() ? true : null;
        },
        onFirstPass: async (_drawn, sample) => progress.shown === sample,
      });
      if (done !== null && isCurrent()) {
        progress.shown = null;
        this._showCellsUsed(null, openCells, null, true);
      }
      else if (progress.shown !== null && isCurrent()) this._showCellsUsed(progress.shown, openCells, 'stopped');
    } catch (error) {
      if (progress.shown !== null && isCurrent()) this._showCellsUsed(progress.shown, openCells, 'stopped');
      throw error;
    }
  }

  /** @override */
  _getJobTitle() {
    return 'Detailed analysis';
  }

  /**
   * Pages of a field's categories, each carrying the field's key of the
   * categories they hold (`DataLayer.categoryKeyOf`): a plot coloring marks
   * by category draws each as the legend shows it. The labels are the pages'
   * kept counts' (`category-counts.js`), read without a pass over the cells.
   * @private
   */
  _withCategoryKey(variable, pages) {
    const labels = new Set();
    for (const page of pages) for (const label of categoryCounts(page.values).keys()) labels.add(label);
    const categoryKey = this.dataLayer.categoryKeyOf(variable, labels);
    return pages.map(page => ({ ...page, categoryKey }));
  }

  /**
   * The pages as the plot, the summary table and the tests take them: a category's without the cells that have none, with
   * its key; refused where not one cell of them has a value.
   * @private
   * @param {'categorical_obs'|'continuous_obs'|'gene_expression'} type
   * @param {string} variable
   * @param {Object[]} fetched - `DataLayer.getDataForPages`
   * @param {string} [groupBy] - The field whose groups they are, empty: highlight pages
   */
  _pagesWithValues(type, variable, fetched, groupBy = '') {
    const categories = type === 'categorical_obs';
    const pages = categories ? this._withCategoryKey(variable, excludeMissingCategoricalValues(fetched)) : fetched;
    const hasValue = categories ? page => page.values.length > 0 : page => page.values.some(Number.isFinite);
    if (!pages.some(hasValue)) throw runRefusal('variable-no-values', { variable, groupBy });
    return pages;
  }

  /**
   * @param {number} requestId
   * @param {import('../../../jobs/cancellable-job.js').CancellableJob} job
   * @param {import('./base/following-analysis.js').DrawnCells} taken - The cells it draws
   * @param {{sample: Object|null, onDrawn: () => void}} pass - `sample`: a first pass's cells
   *   (`progressive-cells.js`), taken of each group's; `onDrawn`: called as its plot takes the panel's place, before
   *   the expanded view shows any of it
   * @private
   */
  async _runPreviewAnalysis(requestId, job, taken, { sample, onDrawn }) {
    const config = structuredClone(this._currentConfig);
    const options = structuredClone(this._options);
    const byPages = options.groupBy === '';
    // A split and samples chosen stay while a variable that has neither is shown.
    for (const key of ['splitBy', 'samples']) if (DETAILED_OPTIONS.entry(key).when(options, this._optionsContext()) === false) options[key] = '';
    // Every page in its swatch's color, whatever order the pages were picked in.
    const pageColors = new Map((byPages ? this._pageSelector?.getPageColors?.() : null) || []);

    if (!this._isCurrentAnalysisRequest(requestId)) return;
    this._emptyState?.remove();
    this._previewContainer.classList.remove('empty');
    this._previewContainer.classList.add('loading');

    try {
      await loadPlotly();
      if (!this._isCurrentAnalysisRequest(requestId)) return;

      // Fetch data
      job.step(`Reading ${config.dataSource.variable}`);
      const held = taken.held.inPass(sample);
      const cellGroups = byPages
        ? pageGroupsOf(held, this.getSelectedPages())
        : await this._cellGroups.read({ ...options, cells: taken.cells }, held, { signal: job.signal });
      if (cellGroups.groups.length === 0) throw runRefusal('analysis-groups-empty', { field: options.groupBy });
      const fetchedPageData = await this.dataLayer.getDataForPages({
        type: config.dataSource.type,
        variableKey: config.dataSource.variable,
        cellGroups,
        silent: true,
        signal: job.signal,
        owner: job.id
      });
      job.step('Drawing the plot');
      const pageDataOfCells = this._pagesWithValues(config.dataSource.type, config.dataSource.variable, fetchedPageData, options.groupBy);
      // Of two pages, groups or parts of a group, the one the tests are over.
      const sides = [...new Set(cellGroups.groups.map(({ name, series = name }) => series))];
      const reference = sides[this.dataLayer.referenceAmong(byPages ? null : options.splitBy || options.groupBy, sides)];
      const looks = this._looksNow({ config, options });
      // Values kept from an earlier read: the groups are named and colored as they are now.
      const pagesOfCells = pageDataOfCells.map((page, at) => {
        const { id, name, color = pageColors.get(id), series } = cellGroups.groups[at];
        return { ...page, pageName: name, isReference: (series ?? name) === reference, ...(color === undefined ? {} : { pageColor: color }), ...(series === undefined ? {} : { series }) };
      });
      const pageData = options.samples === '' ? pagesOfCells : await pagesOfSamples(held.inputs, pagesOfCells, options.samples, { signal: job.signal });

      if (!this._isCurrentAnalysisRequest(requestId)) return;
      // Create layout engine with custom colors from page selector
      const layoutEngine = createLayoutEngine({
        pageCount: pageData.length,
        pageIds: pageData.map(pd => pd.pageId),
        // The engine takes the colors of the pages it draws, no other.
        customColors: new Map(pageData.filter(pd => pageColors.has(pd.pageId)).map(pd => [pd.pageId, pageColors.get(pd.pageId)]))
      });
      // What the tests between the groups take for granted, said above them.
      const compared = groupsCompared(pagesOfCells);
      const geneSample = config.dataSource.type === 'gene_expression' ? this.dataLayer.geneSampleOf([config.dataSource.variable]) : null;
      const caution = await this._cautionOf(pageData, compared, { sample: geneSample, signal: job.signal, inputs: held.inputs });
      if (!this._isCurrentAnalysisRequest(requestId)) return;

      // Get plot type
      if (!PlotRegistry.get(config.plotType)) {
        throw Object.assign(new Error(`Unknown plot type: ${config.plotType}`), { code: 'analysis-plot-type-unknown' });
      }

      await this._afterPress();
      if (!this._isCurrentAnalysisRequest(requestId)) return;
      if (!(this._previewContainer instanceof HTMLElement)) {
        throw new TypeError('Detailed preview requires an initialized container');
      }
      const figure = figureOf({ config, options, pageData, layoutEngine });
      const room = previewRoom(this._previewContainer, figure);
      const { waits, drawing } = await untilDrawnOrWaiting(onWaiting => this._plotPanel.render({
        host: this._previewContainer,
        height: room?.height ?? null,
        minWidth: room?.minWidth || null,
        isCurrent: () => this._isCurrentAnalysisRequest(requestId),
        onWaiting,
        drawing: { ...figure, run: { signal: job.signal } }
      }));
      if (waits) {
        // Closed while it ran: it runs when it is shown, as one asked for while it is closed does.
        this._invalidateAnalysisRequest();
        this._runOnceShown();
        return;
      }
      if (await drawing === null) return;
      onDrawn();
      this._previewRoom.stand(this._previewContainer, figure);

      this._previewContainer.classList.remove('loading');
      this._previewContainer.classList.remove('empty');
      this._currentPageData = pageData;
      this._committedView = Object.freeze({ config, options, pageData, layoutEngine, caution, looks });
      this._drew(taken);
      const leftOut = byPages ? cellGroups.leftOut : [];
      const facts = [
        ...(options.samples === '' ? [] : [{ label: SAMPLES_LABEL, value: meansSaid(pageData) }]),
        ...(leftOut.length === 0 ? [] : [{ label: 'Left out', value: `${listNames(leftOut)}: ${leftOut.length === 1 ? 'no cell of it was shown' : 'no cell of them was shown'}.` }]),
      ];
      this._showResultSummary(facts.length === 0 ? null : { facts });
      // A gene read for a sample of the open cells is summarized on its
      // cells with a value (NaN elsewhere): the result line's (i) says which.
      this._showCellChoice(this.dataLayer.state?.cellIdentity ?? null, geneSample === null ? null : { cells: geneSample.cells, of: geneSample.of, groups: [] });

      // Show actions
      this._renderActions();

      // Update modal if open
      if (this._modal?._plotContainer) {
        await this._updateModal(requestId);
      }

    } catch (err) {
      if (!this._isCurrentAnalysisRequest(requestId)) return;
      this._previewContainer.classList.remove('loading');
      this._previewContainer.classList.add('empty');
      throw err;
    }
  }

  /**
   * What the tests between the pages drawn take for granted, of samples, of a
   * number's cells, whose samples can be compared, or of a category's.
   * @private
   */
  async _cautionOf(pageData, { names, cells }, { sample, signal, inputs }) {
    const [{ samples, variableInfo }] = pageData;
    if (samples !== undefined) return cautionOfSamples(await donorsOfPages(this.dataLayer, pageData, { signal, inputs }), samples.field);
    const donors = await this.dataLayer.readDonorsOfGroups(cells, { sample, signal, inputs });
    return variableInfo.kind === 'category' ? cellsOfDonorsCaution(donors, { names, compare: null }) : cautionOfCells(donors, names);
  }

  async _updateModal(requestId) {
    if (!this._isCurrentAnalysisRequest(requestId)) return;
    const modal = this._modal;
    const plotContainer = modal?._plotContainer;
    if (!plotContainer) return;
    const committed = this._committedView;
    await this._plotPanel.redrawExpanded({
      fill: () => this._whileBusy(
        modal._body,
        () => this._redrawModal(modal, committed, requestId)
      )
    });
  }

  /** @private */
  async _redrawModal(modal, committed, requestId) {
    const { config, pageData, caution } = committed;
    this._renderModalHeading(modal, pageData);

    // An export of the plot shown finishes before the plot is replaced.
    await this._plotPanel.slotOf('expanded').waitForCommittedLeases();
    if (
      !this._isCurrentAnalysisRequest(requestId) ||
      this._modal !== modal
    ) {
      return false;
    }
    const candidate = await this._plotPanel.paint('expanded', figureOf(committed), {
      isCurrent: () => (
        this._isCurrentAnalysisRequest(requestId) &&
        this._modal === modal
      )
    });
    if (candidate === null) return false;

    // Large pages' summary and tests are computed by the analysis workers.
    if (modal._statsContent || modal._annotationsContent) {
      await preparePageStatistics(pageData, config.dataSource.type);
      // Made anew once a press that began on them has ended.
      await this._afterPress();
      if (
        !this._isCurrentAnalysisRequest(requestId) ||
        this._modal !== modal
      ) {
        return false;
      }
    }

    const modalAfter = this._modal;
    if (!modalAfter) return false;

    if (modalAfter._statsContent) {
      renderSummaryStats(
        modalAfter._statsContent,
        pageData,
        BasePlot.getValueLabel(pageData),
        namedBy(committed)
      );
    }

    if (modalAfter._annotationsContent) {
      renderStatisticalAnnotations(
        modalAfter._annotationsContent,
        pageData,
        config.dataSource.type,
        caution,
        options => this._useOptions(options)
      );
    }
    return true;
  }

  // ===========================================================================
  // Preview & Actions
  // ===========================================================================

  async _hidePreview(requestId = null) {
    const publicationCurrent =
      await this._cleanupPreviousAnalysis(requestId);
    if (!publicationCurrent) return false;

    this._emptyState?.remove();
    if (this._previewContainer) {
      for (const child of [...this._previewContainer.children]) {
        if (
          child.classList.contains('status-line') ||
          child.classList.contains('empty-state')
        ) {
          child.remove();
        }
      }
      this._previewContainer.classList.add('empty');
      this._previewContainer.classList.remove('loading');
    }
    if (this._actionsContainer) {
      this._actionsContainer.hidden = true;
    }
    this._showCellsUsed(null);
    this._showCellChoice(null);
    this._showResultSummary(null);
    this._drewNothing();
    return true;
  }

  async _cleanupPreviousAnalysis(requestId = null) {
    const modal = this._modal;
    const errors = [];
    try {
      await this._plotPanel.invalidate();
    } catch (error) {
      errors.push(error);
    }
    const publicationCurrent = (
      requestId === null ||
      this._isCurrentAnalysisIntent(requestId)
    );
    if (publicationCurrent) {
      this._currentPageData = null;
      this._committedView = null;
      if (this._modal === modal && modal !== null) {
        for (const content of [
          modal._statsContent,
          modal._annotationsContent
        ]) {
          if (content === null || content === undefined) continue;
          try {
            content.innerHTML = '';
          } catch (error) {
            errors.push(error);
          }
        }
      }
    }
    const failure = combineErrors(
      errors,
      'Detailed plot cleanup failed'
    );
    if (failure) throw failure;
    return publicationCurrent;
  }

  /**
   * Render action buttons (expand, etc.)
   */
  _renderActions() {
    this._actionsContainer.hidden = false;
    // Drawn with every result: the Expand already there stays, so a press on
    // it as a result lands keeps its click (`ui/core/press-hold.js`).
    if (this._actionsContainer.querySelector('button') !== null) return;
    this._actionsContainer.appendChild(this._plotPanel.expandButton(opener => this._openExpandedView(opener)));
  }

  // ===========================================================================
  // Modal / Expanded View
  // ===========================================================================

  /**
   * The expanded view's options: those of the plot asked for, with the values
   * asked for, which the plot shows once it is drawn. An option that another
   * one offers comes and goes with it; a control still offered keeps its
   * focus (`renderPlotOptions`).
   * @private
   */
  _renderModalOptions(modal = this._modal) {
    const { plotType, plotOptions } = this._currentConfig;
    if (!modal?._optionsContent || plotType === '') return;
    renderPlotOptions(modal._optionsContent, plotType, plotOptions, this._handlePlotOptionChange, { pageData: this._currentPageData });
  }

  /** What the drawing is of, as its expanded view is headed and its files are named: its values, and its cells where they are not every open one. @private */
  _titleOf(pageData) {
    const cells = this.resultCells()?.name ?? null;
    return `${BasePlot.getValueLabel(pageData)}${cells === null ? '' : ` in ${cells}`}`;
  }

  /**
   * Title of the committed result the modal shows, and the options panel.
   * @private
   */
  _renderModalHeading(modal, pageData) {
    if (modal._title) {
      modal._title.textContent = `Detailed analysis: ${this._titleOf(pageData)}`;
    }
    if (!modal._optionsContent) return;
    this._renderModalOptions(modal);
    // The options column stands or goes before the plot is laid out in the room it leaves.
    offerPanes(modal, ['options']);
  }

  /**
   * The plot of the committed view (a picture of this analysis,
   * `analysis.picture`); null when nothing is drawn. Its size is its plot
   * type's to lay out.
   * @param {{width: number, height: number}} _size - In CSS px
   * @returns {import('../../plots/plot-picture.js').FigureDrawing|null}
   */
  figure(_size) {
    return this._committedView === null ? null : figureOf(this._committedView);
  }

  /** @override */
  showsResult() {
    return this._committedView !== null;
  }

  /** @override */
  colorsDrawn() {
    if (this._committedView === null) return [];
    const { config: { plotType, plotOptions, dataSource }, options: { groupBy, splitBy }, pageData } = this._committedView;
    const plot = PlotRegistry.get(plotType);
    if (plot.categoriesDrawn !== undefined) return [{ field: dataSource.variable, names: plot.categoriesDrawn(pageData, PlotRegistry.mergeOptions(plotType, plotOptions)) }];
    if (groupBy === '') return [];
    if (pageData[0].series === undefined) return [{ field: groupBy, names: pageData.map(({ pageName }) => pageName) }];
    // Where each part of a group is a mark of its own, it has a color of the palette's.
    return plot.drawsSeries === true ? [{ field: splitBy, names: [...new Set(pageData.map(({ series }) => series))] }] : [];
  }

  /** @param {HTMLElement} opener - The control that opens it */
  async _openExpandedView(opener) {
    const committed = this._committedView;
    if (committed === null) return;
    const generation = ++this._modalRenderGeneration;
    await this._plotPanel.expand({
      opener,
      fill: modal => {
        this._renderModalHeading(modal, committed.pageData);
        return this._whileBusy(
          modal._body,
          () => this._drawExpandedView(modal, committed, generation)
        );
      }
    });
  }

  /**
   * Draw the committed view into the open expanded view: whether it drew
   * (`plot-panel.js`'s `fill`), false when closed or superseded meanwhile.
   * @private
   */
  async _drawExpandedView(modal, committed, generation) {
    const { config, pageData } = committed;
    try {
      await loadPlotly();
      // Closed while Plotly loaded: its close took its plot owner, and a
      // slot made now would hold a plot nothing purges.
      if (
        this._isDestroyed ||
        this._modal !== modal ||
        generation !== this._modalRenderGeneration
      ) {
        return false;
      }

      if (!PlotRegistry.get(config.plotType)) {
        throw Object.assign(new RangeError(`Unknown plot type: ${config.plotType}`), { code: 'analysis-plot-type-unknown' });
      }
      const candidate = await this._plotPanel.paint('expanded', figureOf(committed), {
        isCurrent: () => (
          !this._isDestroyed &&
          this._modal === modal &&
          generation === this._modalRenderGeneration
        )
      });
      if (candidate === null) return false;

      // Large pages' summary and tests are computed by the analysis workers.
      if (modal._statsContent || modal._annotationsContent) {
        await preparePageStatistics(pageData, config.dataSource.type);
        if (
          this._isDestroyed ||
          this._modal !== modal ||
          generation !== this._modalRenderGeneration
        ) {
          return false;
        }
      }

      if (modal._statsContent) {
        renderSummaryStats(
          modal._statsContent,
          pageData,
          BasePlot.getValueLabel(pageData),
          namedBy(committed)
        );
      }

      if (modal._annotationsContent) {
        renderStatisticalAnnotations(
          modal._annotationsContent,
          pageData,
          config.dataSource.type,
          committed.caution,
          options => this._useOptions(options)
        );
      }
      return true;
    } catch (err) {
      if (
        this._modal !== modal ||
        generation !== this._modalRenderGeneration
      ) {
        return false;
      }
      console.error('[DetailedAnalysisUI] Modal render failed:', err);
      await this._plotPanel.invalidate('expanded');
      modal._plotContainer.innerHTML = '';
      modal._plotContainer.appendChild(createStatusLine({
        tone: 'danger',
        text: `${joinFailure(`The plot could not be drawn`, sayFailure(err))} Run the analysis again to redraw it.`
      }).root);
      return true;
    }
  }

  // ===========================================================================
  // Export
  // ===========================================================================

  /**
   * The committed plot's values, one row a cell or a sample: the expanded view's CSV.
   * @private
   */
  _committedTable() {
    return this._plotPanel.withCommittedPlot(async (_candidate, renderResult) => {
      const payload = renderResult?.payload;
      if (
        !Array.isArray(payload?.pageData) ||
        typeof payload.valueLabel !== 'string' ||
        payload.valueLabel.length === 0
      ) {
        throw new Error(
          'Detailed CSV export requires exact committed plot data'
        );
      }
      if (payload.pageData.length === 0) return null;
      const layout = ['page-data', 'group-data', 'split-data'][payload.drawing.grouping.length];
      return {
        name: this._plotPanel.fileName(),
        csv: payload.pageData[0].samples !== undefined
          ? sampleMeansCSV(layout, payload.pageData, payload.valueLabel)
          : await writePerCellCSV(layout, payload.pageData, payload.valueLabel, this.dataLayer.state.cellIdentity)
      };
    });
  }

  // ===========================================================================
  // Options Persistence (Session Only)
  // ===========================================================================

  _getSavedOptionsForPlotType(plotTypeId) {
    const saved = this._savedPlotOptions.get(plotTypeId) || {};
    return PlotRegistry.mergeOptions(plotTypeId, saved);
  }

  /**
   * Take off what was written on the plots (`plot-name-options.js`): it says
   * what they showed, and they are about to show something else.
   */
  _takePlotNamesOff() {
    this._currentConfig.plotOptions = withoutPlotNames(this._currentConfig.plotOptions);
    for (const [plotTypeId, options] of this._savedPlotOptions) this._savedPlotOptions.set(plotTypeId, withoutPlotNames(options));
  }

  _saveOptionsForPlotType(plotTypeId, options) {
    // One entry per plot type: the registry bounds it, so every plot type
    // the user configured keeps its options.
    this._savedPlotOptions.set(plotTypeId, { ...options });
  }

  // ===========================================================================
  // Cleanup & Lifecycle
  // ===========================================================================

  // _cleanupPreviousAnalysis(), onPagesChanged(), onHighlightChanged(),
  // setConfig() - inherited from BaseAnalysisUI

  /**
   * Destroy and cleanup
   * @override
   */
  destroy() {
    if (this._destroyPromise != null) return this._destroyPromise;

    const { promise: destroyTask, resolve: resolveDestroy, reject: rejectDestroy } = promiseWithResolvers();
    this._destroyPromise = destroyTask;

    const errors = [];
    const selectorTasks = [];
    this._isDestroyed = true;
    this._stopGeneSampleWatch?.();
    this._stopComputedWatch?.();
    this._stopComputedWatch = null;
    this._modalRenderGeneration += 1;
    try {
      this._invalidateAnalysisRequest();
    } catch (error) {
      errors.push(error);
    }
    this._pendingUpdate.cancel();
    // The update that will not run now is settled, so nothing waits for it.
    this._settleScheduledUpdate?.();
    this._settleScheduledUpdate = null;
    for (const [label, owner] of [
      ['variable selector', this._variableSelector],
      ['page selector', this._pageSelector]
    ]) {
      if (owner === null || owner === undefined) continue;
      if (typeof owner.destroy !== 'function') {
        errors.push(
          new TypeError(`Detailed Analysis ${label} must implement destroy()`)
        );
        continue;
      }
      try {
        const result = owner.destroy();
        if (result !== null && result !== undefined &&
            typeof result.then === 'function') {
          selectorTasks.push(result);
        }
      } catch (error) {
        errors.push(error);
      }
    }
    this._variableSelector = null;
    this._variableBlock = null;
    this._pageSelector = null;
    this._pageSelectContainer = null;
    this._optionsForm?.destroy();
    this._optionsForm = null;

    // Clean up detailed-specific state
    this._savedPlotOptions.clear();
    this._previewRoom.stop();
    void Promise.resolve().then(async () => {
      // The panel destroys the preview and closes the expanded view after
      // every close still running.
      const cleanupTasks = [
        ...selectorTasks,
        this._plotPanel.destroy()
      ];
      const outcomes = await Promise.allSettled(cleanupTasks);
      errors.push(
        ...outcomes
          .filter(outcome => outcome.status === 'rejected')
          .map(outcome => outcome.reason)
      );
      this._modal = null;
      this._committedView = null;
      try {
        await super.destroy();
      } catch (error) {
        errors.push(error);
      }
      const failure = combineErrors(
        errors,
        'Detailed Analysis destruction failed'
      );
      if (failure) throw failure;
    }).then(resolveDestroy, rejectDestroy);
    void destroyTask.catch(() => {});
    return destroyTask;
  }
}

/**
 * Create detailed analysis UI instance
 */
export function createDetailedAnalysisUI(options) {
  const ui = new DetailedAnalysisUI(options);
  ui.init(options.container);
  return ui;
}
