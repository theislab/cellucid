/**
 * Gene signature: score every cell by one or more gene sets and compare the
 * scores across pages, or across the categories of a field ("Group by": one
 * run scores a program per cell type, where pages needed one highlight
 * page per type).
 *
 * The form is the options schema's (`options/signature-options.js`): the
 * gene sets (`ui/components/gene-set-editor.js`), the pages, Run; scoring
 * and display under More options. Typing never runs: a change after a run
 * dims the result and its line says "Out of date". Genes the dataset does
 * not have are left out of the score and named behind the result line's (i)
 * ("2 not found").
 *
 * **The scores are Compute's.** Run dispatches `analysis.run`, which first
 * scores each set with the method `score-genes` over every open cell
 * (`signatureComputes`: one step a set, a field named after the set, found
 * kept when its recipe is mounted, replaced when the set is scored
 * otherwise), then this analysis reads those fields at its pages' or
 * groups' cells and compares them. Its result holds each set's field and
 * result, the genes it was scored by (the result's record) and the
 * statistics, not the scores: a restored result reads the fields again, and
 * one whose fields were removed or computed again since is kept, unshown,
 * as out of date.
 *
 * @module analysis-types/gene-signature-ui
 */

import { PLACES, placePath } from '../../../../words/place-names.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { FormBasedAnalysisUI } from './base/form-based-analysis.js';
import { isFiniteNumber } from '../../shared/number-utils.js';
import { PageSelectorComponent } from '../shared/page-selector.js';
import {
  preparePageStatistics,
  renderSummaryStats,
  renderStatisticalAnnotations
} from '../components/stats-display.js';
import { createSlicedYield } from '../../shared/concurrency-utils.js';
import { createResultEnvelope, readResultEnvelope, requireDatasetGenes } from '../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { SIGNATURE_DISPLAY_KEYS, SIGNATURE_OPTIONS, signatureComputes } from '../../options/signature-options.js';
import { BUILT_IN_GENE_SETS, createGeneIndex, geneIdentities, notebookGeneSets, resolveGenes } from '../../shared/gene-sets.js';
import { scoreElementsOf, scoreFieldIs, scoreResultOf } from '../../shared/signature-scores.js';
import { folderKey, portableNames } from '../../../../data/anndata/write/names.js';
import { writePerCellCSV } from '../base-analysis-ui.js';
import { PLAIN_QUOTE, listNames, namedError, quoteName } from '../../../actions/targets/names.js';
import { runStatisticalTests } from '../../stats/statistical-tests.js';
import { sharedCellsReason } from '../../shared/page-overlap.js';
import { createFieldGroups } from './field-groups.js';
import { missingCategoryCode } from '../../../../data/categorical-storage-contract.js';
import { fieldCategoryCss } from '../../../utils/category-state.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';
import { RAW_VALUES, describeValues } from '../../../../data/expression-transform.js';
import { throwIfAborted } from '../../../../utils/abort.js';

/** A category's group id in a result scored by a field ("Group by"). */
const categoryGroupId = name => `category:${name}`;

const METHOD_LABELS = Object.freeze({
  mean: 'mean',
  median: 'median',
  mean_z: 'mean z-score',
  module: 'module score',
  ucell: 'UCell'
});

/**
 * Gene signature UI
 * @extends FormBasedAnalysisUI
 */
export class GeneSignatureUI extends FormBasedAnalysisUI {
  constructor(options) {
    super(options);
    this._pageSelector = null;
    this._pageSelectContainer = null;
    /** Which set "One at a time" shows. */
    this._shownSet = 0;
    this._geneIndex = null;
    this._geneIndexOf = null;
    this._fieldGroups = createFieldGroups({
      dataLayer: this.dataLayer,
      onReady: () => this._refreshOptionsContext(),
      onError: error => this._notifications.error(`Gene signature groups: ${sayFailure(error)}`, { ...failureDetails(error), category: 'analysis' })
    });
    /** Stops hearing the computed data's changes (`_watchComputed`), once heard. */
    this._stopComputedWatch = null;
    /** A restored result held unshown while its scores cannot be read (`importResult`), or null. */
    this._heldEnvelope = null;
  }

  /** Another set of open cells: the categories' counts are counted again on them. @override */
  _onOpenCellsChanged() {
    this._fieldGroups.reset();
  }

  /** Scored by a field's categories, the result does not depend on the pages chosen. @override */
  _currentProvenance(options, pageIds, genesReadFor) {
    return super._currentProvenance(options, options.groupBy === '' ? pageIds : [], genesReadFor);
  }

  static getRequirements() {
    return {
      // Gene signature has its own page selector.
      minPages: 0,
      maxPages: null,
      description: 'Select pages to analyze',
      geneExpression: true
    };
  }

  /** The mapped matrix's values; UCell ranks within each cell, which they leave unchanged. @override */
  _valuesRead(options) {
    if (options.method === 'ucell') {
      return {
        transform: RAW_VALUES,
        note: {
          text: 'Values: as stored',
          detail: `As stored: UCell ranks the genes within each cell, and normalizing and log1p change no rank, whatever ${placePath(PLACES.dataMapping, PLACES.expressionValues)} says.`,
        },
      };
    }
    return super._valuesRead(options);
  }

  /** Its values line, though it has no "Expression matrix" option (it reads the mapped one). @override */
  _showsValuesLine() {
    return true;
  }

  _getTitle() {
    return 'Gene signature';
  }

  _getClassName() {
    return 'gene-signature';
  }

  _getSuccessMessage() {
    return 'Signature scoring complete';
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return SIGNATURE_OPTIONS;
  }

  _getOptionsContext() {
    return {
      categoricalFields: this.dataLayer.getAvailableVariables('categorical_obs').map(info => ({ key: info.key })),
      groupsFor: (_entry, record) => this._fieldGroups.groups(record.groupBy),
      pages: this.dataLayer.getPages().map(page => ({ id: page.id, name: page.name })),
      getGenes: () => this._geneNames(),
      getGeneIdentities: () => geneIdentities(this.dataLayer.state?.varData),
      getMarkerSets: () => {
        // Read without making the marker genes' analysis (a read makes no state).
        const sets = this.comparisonModule?.getUIManager?.()?.peekUI?.('genesPanel')?.getMarkerGeneSets?.() ?? [];
        return sets.length > 0 ? sets : null;
      },
      getNotebookSets: () => notebookGeneSets(this.dataLayer.state),
      // The sets Cellucid ships (the cell-cycle genes), as Compute's Scores row offers them.
      getBuiltInSets: () => BUILT_IN_GENE_SETS
    };
  }

  _isDisplayOption(key) {
    return SIGNATURE_DISPLAY_KEYS.includes(key);
  }

  /** The dataset's gene names (shared with the gene index). */
  _geneNames() {
    const variables = this.dataLayer.getAvailableVariables('gene_expression');
    if (this._geneIndexOf !== variables) {
      this._geneIndexOf = variables;
      this._names = variables.map(variable => variable.key);
      this._geneIndex = createGeneIndex(this._names, geneIdentities(this.dataLayer.state?.varData));
    }
    return this._names;
  }

  /** Each set's genes matched to the dataset. */
  _resolveSets(geneSets) {
    this._geneNames();
    return geneSets.map(set => ({ name: set.name, ...resolveGenes(set.genes, this._geneIndex) }));
  }

  _getRunBlocker(options) {
    if (options.groupBy === '' && this._selectedPages.length === 0) return 'Select at least one page, or group by a field';
    if (options.groupBy !== '' && options.groups.mode === 'subset' && options.groups.ids.length === 0) return 'Choose at least one group';
    const resolved = this._resolveSets(options.geneSets);
    if (options.geneSets.every(set => set.genes.length === 0)) return 'Add genes to a set';
    if (resolved.every(set => set.resolved.length === 0)) return 'None of the genes are in this dataset';
    // Each set's score is a field named after it, as a store can name it: two sets of one name would be one field.
    const fieldOf = new Map();
    for (const set of resolved.filter(each => each.resolved.length > 0)) {
      const field = folderKey(portableNames([set.name], new Set())[0]);
      if (fieldOf.has(field)) return `Sets ${PLAIN_QUOTE(fieldOf.get(field))} and ${PLAIN_QUOTE(set.name)} would be one field: rename one`;
      fieldOf.set(field, set.name);
    }
    return null;
  }

  /**
   * The steps a run takes first (`analysis-modes.js` `computes`, Gene
   * signature's `signatureComputes`): one score a set of which the dataset
   * holds a gene; none while Run is refused, so a run refused computes
   * nothing.
   *
   * @param {(options: Object, scored: (set: {name: string, genes: string[]}) => boolean) => Array<{type: string, params: Object}>} computes
   * @returns {Array<{type: string, params: Object}>}
   */
  requiredSteps(computes) {
    const options = this._requireOptions();
    if (this._runBlockerNow(options) !== null) return [];
    return computes(options, set => this._resolveSets([set])[0].resolved.length > 0);
  }

  /**
   * A person's Run (Run, Run again): `analysis.run`, which scores the sets
   * first (`ComparisonModule.requestRun`); Run says it runs until that ends.
   * @override
   */
  async _runFromPerson() {
    const button = this._runRow?.button ?? null;
    const hold = () => {
      if (button === null) return;
      button.disabled = true;
      button.dataset.running = 'true';
      button.textContent = 'Running…';
    };
    hold();
    try {
      await this.comparisonModule.requestRun(this);
    } finally {
      if (button !== null && !this._isDestroyed && !this.isRunning()) {
        delete button.dataset.running;
        button.textContent = 'Run';
        button.disabled = false;
        this._updateRunRow();
      }
    }
  }

  // ===========================================================================
  // Form
  // ===========================================================================

  _renderFormLead(wrapper) {
    const pages = this.dataLayer.getPages();
    if (!Array.isArray(pages) || pages.length === 0) return;
    this._pageSelectContainer = document.createElement('div');
    wrapper.appendChild(this._pageSelectContainer);
    this._pageSelector?.destroy();
    this._pageSelector = new PageSelectorComponent({
      dataLayer: this.dataLayer,
      container: this._pageSelectContainer,
      onSelectionChange: (pageIds, { byPerson }) => {
        this._assignPages(pageIds || []);
        // A page the selector let go as the pages changed is part of that change, not a step.
        if (byPerson) this._recordPersonChange('pages', { pageIds: [...this._selectedPages] });
        this._updateRunRow();
        this._updateStale();
      },
      onColorChange: (pageId, color) => this.dataLayer?.setPageColor?.(pageId, color),
      showColorPicker: true,
      showCellCounts: true,
      showSelectAll: true,
      initialSelection: this._pageSelectionToShow(),
      includeDerivedPages: true,
      getCellCountForPageId: pageId => this.dataLayer.getCellCountForPageId(pageId),
      label: 'Pages'
    });
    this._adoptSelectorDefault();
    this._showPageSelector();
  }

  /** The pages are what is scored only while Group by names no field. */
  _showPageSelector() {
    if (this._pageSelectContainer) this._pageSelectContainer.hidden = (this._options?.groupBy ?? '') !== '';
  }

  /** @override */
  _handleOptionsChanged(key) {
    this._showPageSelector();
    super._handleOptionsChanged(key);
  }

  /**
   * Each category of the Group by field with cells in the chosen cells (of
   * "Groups to score"), in the field's order: `{id, name, cellIndices}`,
   * the cells ascending; a first pass's sample of them.
   */
  async _categoryGroups(options, sample, signal) {
    const field = await this.dataLayer.ensureObsFieldLoaded(options.groupBy, { signal });
    const { codes } = field;
    const categories = field.categories.map(String);
    const scope = this._scopeMask(options.cells, codes.length);
    const shown = options.groups.mode === 'subset' ? new Set(options.groups.ids) : null;
    const missing = missingCategoryCode(codes);
    const counts = new Uint32Array(categories.length);
    for (let cell = 0; cell < codes.length; cell++) {
      const code = codes[cell];
      if (code !== missing && code < categories.length && (scope === null || scope[cell] !== 0)) counts[code] += 1;
    }
    const cellsOf = categories.map((_, code) => new Uint32Array(counts[code]));
    const filled = new Uint32Array(categories.length);
    for (let cell = 0; cell < codes.length; cell++) {
      const code = codes[cell];
      if (code !== missing && code < categories.length && (scope === null || scope[cell] !== 0)) cellsOf[code][filled[code]++] = cell;
    }
    const groups = [];
    categories.forEach((name, code) => {
      if (counts[code] === 0 || (shown !== null && !shown.has(name))) return;
      const cellIndices = sample === null ? cellsOf[code] : sample.cells(cellsOf[code]);
      if (cellIndices.length > 0) groups.push({ id: categoryGroupId(name), name, cellIndices });
    });
    if (groups.length === 0) throw new Error(`No cells of the chosen groups of ${options.groupBy} are in the chosen cells`);
    return groups;
  }

  /** A cell scope (All, Visible, a page) as one byte a cell; null for every cell. */
  _scopeMask(cells, cellCount) {
    if (cells === 'all') return null;
    if (cells === 'visible') return this.dataLayer.getVisibleCellMask();
    if (!cells.startsWith('page:')) throw new RangeError(`Unknown cell scope "${cells}"`);
    const mask = new Uint8Array(cellCount);
    for (const index of this.dataLayer.getCellIndicesForPage(cells.slice('page:'.length))) mask[index] = 1;
    return mask;
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  /**
   * The scores the sets' steps made (`analysis.run` requires them), read at
   * each page's cells, or each category's of the Group by field, and
   * compared. A set of which the dataset holds no gene is named, not scored.
   */
  async _runAnalysisImpl(options, requestId, job) {
    const link = this.comparisonModule?.computedResults?.() ?? null;
    if (link === null) throw new Error('Gene signature reads the scores Compute makes, and this page reads none yet');
    const { signal } = job;
    const byField = options.groupBy !== '';
    const groups = byField
      ? (await this._categoryGroups(options, null, signal)).map(group => ({ pageId: group.id, pageName: group.name, cellIndices: group.cellIndices }))
      : this.dataLayer.getPageCells([...this._selectedPages]);
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const resolution = this._resolveSets(options.geneSets);
    const scoredNames = new Set(resolution.filter(set => set.resolved.length > 0).map(set => set.name));
    const steps = signatureComputes(options, set => scoredNames.has(set.name));
    job.step('Reading the scores');
    const value = link.value();
    const read = [];
    for (const step of steps) {
      const { name } = step.params.gene_list;
      const result = scoreResultOf(value, step);
      if (result === null) throw namedError(RangeError, `${quoteName(name)} has no score in this dataset: run Gene signature, which scores it first.`);
      const { record, field } = scoreElementsOf(result);
      const [column, said] = await Promise.all([
        this.dataLayer.ensureObsFieldLoaded(field, { signal }),
        link.read(result, record, { signal }),
      ]);
      throwIfAborted(signal);
      const scoredBy = said.value;
      read.push({
        name, field, result: result.id, recipe: result.recipe,
        genes: scoredBy.genes, controlGenes: scoredBy.control_genes, constantGenes: scoredBy.constant_genes, unmatched: scoredBy.missing_genes,
        scores: column.values,
      });
    }
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const compared = await this.multiVariableAnalysis.signatureOfScores({
      sets: read, groups, signal, isCurrent: () => this._isCurrentAnalysisRequest(requestId),
    });
    if (compared === null || !this._isCurrentAnalysisRequest(requestId)) return null;
    const sets = compared.sets.map((set, at) => ({
      name: set.name,
      field: read[at].field,
      result: read[at].result,
      genes: set.genes,
      controlGenes: set.controlGenes,
      constantGenes: set.constantGenes,
      unmatched: [...read[at].unmatched],
      statistics: set.pages.map(page => page.statistics),
      pages: set.pages.map(({ pageId, pageName, scores, cellIndices }) => ({ pageId, pageName, scores, cellIndices })),
    }));
    // Sets with no gene of this dataset are named, not scored.
    const unscored = resolution
      .filter(set => set.resolved.length === 0)
      .map(set => ({ name: set.name, unmatched: [...set.unmatched, ...set.ambiguous.map(entry => entry.requested)] }));
    const built = await this._buildResult({
      sets,
      unscored,
      method: options.method,
      // The field whose categories were scored, null for pages.
      groupBy: byField ? options.groupBy : null,
      groups: groups.map(({ pageId, pageName, cellIndices }) => ({ pageId, pageName, cellIndices })),
      counts: this.dataLayer.matrixHoldsCounts('mapped'),
      values: options.method === 'ucell' ? null : valuesOfRecipe(read[0].recipe, this.dataLayer.expressionTransformOf('mapped')),
    }, options);
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    this._watchComputed();
    return built;
  }

  /**
   * The drawn result from the raw scores: rescaled, laid out per the display
   * options. The raw scores are kept, so a display change redraws from them.
   */
  async _buildResult(raw, options) {
    const { plotType, rescale, layout } = options;
    const multiple = raw.sets.length > 1;
    const shown = layout === 'each' && multiple
      ? [raw.sets[Math.min(this._shownSet, raw.sets.length - 1)]]
      : raw.sets;
    const data = [];
    // One set: each page in its swatch's color (each category in its
    // field's); several: each page and set its own color.
    const pageColors = multiple ? new Map() : raw.groupBy === null
      ? new Map(this._pageSelector?.getPageColors?.() || [])
      : this._categoryColors(raw.groupBy);
    for (const set of shown) {
      for (const page of set.pages) {
        data.push({
          pageId: multiple ? `${page.pageId}::${set.name}` : page.pageId,
          ...(pageColors.has(page.pageId) ? { pageColor: pageColors.get(page.pageId) } : {}),
          pageName: multiple && layout === 'side' ? `${page.pageName} · ${set.name}` : page.pageName,
          values: page.scores.slice(),
          cellIndices: page.cellIndices,
          setName: set.name,
          variableInfo: { name: 'Signature score', kind: 'continuous' }
        });
      }
    }
    await rescaleScores(data, rescale);
    await preparePageStatistics(data, 'continuous_obs');
    const geneCount = raw.sets.reduce((sum, set) => sum + set.genes.length, 0);
    return {
      type: 'signature',
      plotType,
      data,
      raw,
      // The scores are of every open cell (Compute reads every cell of its scope), never of a gene sample.
      geneSample: null,
      options: { showPoints: 'outliers', showMean: true },
      title: 'Gene signature',
      subtitle: raw.sets.length === 1
        ? `${raw.sets[0].name} · ${formatCountOf(raw.sets[0].genes.length, 'gene')} · ${METHOD_LABELS[raw.method]}`
        : `${formatCountOf(raw.sets.length, 'set')} · ${formatCountOf(geneCount, 'gene')} · ${METHOD_LABELS[raw.method]}`,
      metadata: { method: raw.method }
    };
  }

  /** Each category group's color, the field's own (by group id). */
  _categoryColors(fieldKey) {
    const field = this.dataLayer.state?.obsData?.fields?.find(candidate => candidate.key === fieldKey);
    if (!field || !Array.isArray(field.categories)) return new Map();
    return new Map(field.categories.map((category, index) => [categoryGroupId(String(category)), fieldCategoryCss(field, index)]));
  }

  _rebuildForDisplay(options) {
    const raw = this._lastResult?.raw;
    return raw === undefined ? null : this._buildResult(raw, options);
  }

  // ===========================================================================
  // Result
  // ===========================================================================

  async _showResult(result, requestId) {
    const plotContainerId = this._instanceId ? `${this._instanceId}-signature-analysis-plot` : 'signature-analysis-plot';
    const rendered = await this._renderPreviewPlot({
      result,
      requestId,
      containerId: plotContainerId,
      expandable: true
    });
    if (rendered !== null && this._isCurrentAnalysisRequest(requestId)) this._renderResultHeader(result);
    return rendered;
  }

  /**
   * What the result line says of a signature (`_showResultSummary`): the
   * genes scored, in words of a known length that fit the narrowest panel,
   * amber when a gene asked for is not in the dataset; behind its (i), the
   * genes not found and those constant in every cell, each left out. Above
   * the plot, the sets to show one by one when there are several.
   */
  _renderResultHeader(result) {
    const container = this._resultContainer;
    container.querySelector(':scope > .analysis-result-header')?.remove();
    const { raw } = result;
    const notFound = [
      ...raw.sets.flatMap(set => set.unmatched),
      ...raw.unscored.flatMap(set => set.unmatched)
    ];
    const constant = raw.sets.flatMap(set => set.constantGenes);
    const facts = [];
    if (notFound.length > 0) facts.push({ label: `${formatCount(notFound.length)} not found`, value: `Not in this dataset, left out of the score: ${notFound.join(', ')}.` });
    if (constant.length > 0) facts.push({ label: `${formatCount(constant.length)} constant`, value: `The same in every cell, so without a z-score; left out: ${constant.join(', ')}.` });
    const scored = raw.sets.reduce((sum, set) => sum + set.genes.length, 0);
    this._showResultSummary({
      text: `${formatCountOf(scored, 'gene')} · ${formatCountOf(raw.sets.length, 'set')}`,
      tone: notFound.length > 0 ? 'warning' : 'muted',
      facts,
    });
    const header = document.createElement('div');
    header.className = 'analysis-result-header';
    // The sets, one button each, in one wrapping row.
    const sets = document.createElement('div');
    sets.className = 'analysis-result-sets';
    if (raw.sets.length > 1 && this._options?.layout === 'each') {
      raw.sets.forEach((set, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'analysis-flag';
        button.textContent = set.name;
        button.setAttribute('aria-pressed', String(index === this._shownSet));
        button.addEventListener('click', () => {
          this._shownSet = index;
          // Which set is shown is how the result is shown: a step (`analysis.view.set`).
          this._recordPersonChange('view', { view: { set: set.name } });
          this._trackInteractiveTask(this._redrawForDisplay(), 'Gene signature set');
        });
        sets.appendChild(button);
      });
    }
    if (sets.childElementCount > 0) header.appendChild(sets);
    if (header.childElementCount > 0) container.prepend(header);
  }

  _renderModalStats(container) {
    const pageData = this._lastResult?.data;
    if (!pageData || pageData.length === 0) {
      container.replaceChildren();
      return;
    }
    renderSummaryStats(container, pageData, 'Signature score');
  }

  _renderModalAnnotations(container) {
    const result = this._lastResult;
    const pageData = result?.data;
    container.innerHTML = '';
    if (pageData && pageData.length >= 2) {
      const section = document.createElement('div');
      section.className = 'modal-statistical-analysis';
      const title = document.createElement('h5');
      title.textContent = 'Statistical analysis';
      section.appendChild(title);
      const stats = document.createElement('div');
      renderStatisticalAnnotations(stats, pageData, 'continuous_obs');
      section.appendChild(stats);
      container.appendChild(section);
    }
    for (const set of result?.raw?.sets ?? []) {
      const section = document.createElement('div');
      section.className = 'modal-gene-section';
      const title = document.createElement('h5');
      title.textContent = `${set.name} (${formatCountOf(set.genes.length, 'gene')})`;
      section.appendChild(title);
      const chips = document.createElement('div');
      chips.className = 'gene-chips modal-gene-chips';
      for (const [genes, className, hint] of [
        [set.genes, 'gene-chip', null],
        [set.unmatched, 'gene-chip gene-chip-missing', 'Not in this dataset'],
        [set.constantGenes, 'gene-chip gene-chip-missing', 'Constant: no z-score']
      ]) {
        for (const gene of genes) {
          const chip = document.createElement('span');
          chip.className = className;
          chip.textContent = gene;
          if (hint !== null) chip.title = hint;
          chips.appendChild(chip);
        }
      }
      section.appendChild(chips);
      if (set.controlGenes.length > 0) {
        const controls = document.createElement('p');
        controls.className = 'analysis-run-reason';
        controls.textContent = `Controls: ${formatCountOf(set.controlGenes.length, 'gene')}`;
        controls.title = set.controlGenes.join(', ');
        section.appendChild(controls);
      }
      container.appendChild(section);
    }
  }

  /**
   * CSV: `page,set,cell_index,score`, every finite score of every set; with
   * a Group by field `group,…` (its rows are categories, not pages, as the
   * result's table names them).
   */
  async tableFile() {
    const raw = this._lastResult?.raw;
    if (!raw) return null;
    const pages = raw.sets.flatMap(set => set.pages.map(page => ({
      pageName: page.pageName,
      setName: set.name,
      values: page.scores,
      cellIndices: page.cellIndices
    })));
    return { name: 'gene_signature_scores', csv: await writePerCellCSV('signature-scores', pages, raw.groupBy === null ? 'page' : 'group', this.dataLayer.state.cellIdentity) };
  }

  // ===========================================================================
  // Sessions
  // ===========================================================================

  _getExtraSettingKeys() {
    return ['customPageColors'];
  }

  _exportExtraSettings() {
    return {
      customPageColors: this._pageSelector === null
        ? []
        : Array.from(this._pageSelector.getCustomColors().entries())
    };
  }

  _importExtraSettings(settings) {
    if (this._pageSelector !== null) {
      this._applyCustomPageColors(this._requireCustomPageColors(settings.customPageColors));
    }
  }

  _exportViewState() {
    return { shownSet: this._shownSet };
  }

  _importViewState(view) {
    const keys = Object.keys(view);
    if (keys.length !== 1 || !Number.isSafeInteger(view.shownSet) || view.shownSet < 0) {
      throw new TypeError('Gene signature view must hold exactly shownSet');
    }
    this._shownSet = view.shownSet;
  }

  /** The gene sets of the shown result, as scored. */
  _resultSets() {
    return this._lastResult?.raw?.sets ?? null;
  }

  /** The set a result of one score per set shows, by its name (null with no result). @override */
  _viewParams() {
    const sets = this._resultSets();
    return { set: sets === null || sets.length === 0 ? null : sets[Math.min(this._shownSet, sets.length - 1)].name };
  }

  /** @override */
  _prepareViewParams(rest) {
    for (const key of Object.keys(rest)) {
      if (key !== 'set') throw new TypeError(`Gene signature has no view "${key}"; it takes "more", "groups", "plot" and "set".`);
    }
    if (rest.set === undefined) return () => false;
    const sets = this._resultSets();
    if (sets === null) throw new RangeError('Gene signature has no result yet: run it, then choose the set it shows.');
    const index = sets.findIndex(set => set.name === rest.set);
    if (index < 0) {
      throw namedError(RangeError, `There is no gene set ${quoteName(rest.set)} in the gene signature result; its sets are ${listNames(sets.map(set => set.name))}.`);
    }
    return () => {
      if (index === this._shownSet) return false;
      this._shownSet = index;
      void this._trackInteractiveTask(this._redrawForDisplay(), 'Gene signature set');
      return true;
    };
  }

  /**
   * Each gene set's score per page (cells scored, mean, median), as an agent
   * reads the result (`describeResult`).
   * @override
   */
  _resultTable(result, top, { withheld }) {
    const sets = result?.raw?.sets ?? [];
    const rows = [];
    for (const set of sets) {
      for (const page of set.pages) {
        const scores = Array.from(page.scores ?? []).filter(Number.isFinite).sort((a, b) => a - b);
        const m = scores.length;
        const mean = m === 0 ? null : scores.reduce((sum, value) => sum + value, 0) / m;
        const median = m === 0 ? null : (m % 2 === 1 ? scores[(m - 1) / 2] : (scores[m / 2 - 1] + scores[m / 2]) / 2);
        rows.push([String(set.name), String(page.pageName ?? ''), m, mean, median]);
      }
    }
    return {
      columns: ['gene_set', result?.raw?.groupBy === null ? 'page' : 'group', 'cells_scored', 'mean_score', 'median_score'],
      rows: rows.slice(0, top),
      total: rows.length,
      about: this._resultAbout(result, withheld)
    };
  }

  /**
   * How the scores were made and compared: the method, each set's genes used
   * and left out, and the expanded view's tests between the pages (t-test
   * and Mann–Whitney for two, ANOVA and Kruskal–Wallis for more; none when
   * the pages share cells), so a reader can say whether a difference between
   * pages holds, not only compare means.
   */
  _resultAbout(result, withheld) {
    const raw = result?.raw;
    if (!raw) return null;
    const testsOf = set => {
      const pages = set.pages.map(page => ({ pageName: page.pageName, values: page.scores, cellIndices: page.cellIndices }));
      if (pages.length < 2) return raw.groupBy === null ? 'one page: nothing to compare' : 'one group: nothing to compare';
      const shared = sharedCellsReason(pages);
      if (shared !== null) return shared;
      return runStatisticalTests(pages, 'continuous_obs').map(test => ({
        test: test.testName,
        statistic: Number.isFinite(test.statistic) ? test.statistic : null,
        p_value: Number.isFinite(test.pValue) ? test.pValue : null,
        effect_size: Number.isFinite(test.effectSize) ? test.effectSize : null,
        effect_size_type: test.effectSizeType
      }));
    };
    return {
      method: METHOD_LABELS[raw.method] ?? raw.method,
      group_by: raw.groupBy === null ? 'pages (the highlight pages chosen)' : raw.groupBy,
      values: raw.method === 'ucell'
        ? 'as stored: UCell ranks the genes within each cell, which library-size scaling and log1p leave unchanged'
        : describeValues(raw.values, { counts: raw.counts, withheld }),
      sets: raw.sets.map(set => ({
        name: String(set.name),
        genes: set.genes.length,
        not_found: [...(set.unmatched ?? [])],
        constant: [...(set.constantGenes ?? [])],
        tests: testsOf(set)
      }))
    };
  }

  /**
   * The shown result for a session: what it compared and by what, not the
   * scores (they are the fields its sets were scored into): each set's
   * field and result, its genes, controls, constant genes and genes not
   * found, and its statistics a group; the groups' cells; the sets not
   * scored.
   * @returns {null|{kind: 'signature', version: number, payload: unknown}}
   */
  _exportResult() {
    const raw = this._lastResult?.raw;
    if (!raw) return null;
    const { sets, ...rest } = raw;
    return createResultEnvelope('signature', { ...rest, sets: sets.map(({ pages, ...set }) => set) });
  }

  /**
   * Restore a result: its scores read again from the fields its sets were
   * scored into, at the groups' cells it compared. A result whose fields
   * are gone or hold another result's scores now (removed, or scored again
   * since) is kept as it was, unshown and out of date, until it is run
   * again: drawn from the fields now, it would show other scores than its
   * statistics. So is one whose scores are not in this browser (a session
   * opened elsewhere): a restore computes nothing, and reading the field
   * would (`compute/computed-data.js`); Run computes them. A held result
   * is shown once its scores can be read again (a move of the history puts
   * the computed data back after the analyses, `_watchComputed`).
   */
  async importResult(envelope) {
    this._heldEnvelope = null;
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    const payload = restoredResultPayload(envelope, 'signature');
    for (const set of payload.sets) {
      await requireDatasetGenes(this.dataLayer, [...set.genes, ...set.controlGenes], 'The gene signature result');
    }
    const link = this.comparisonModule?.computedResults?.() ?? null;
    const value = link?.value() ?? null;
    const gone = value === null ? payload.sets : payload.sets.filter(set => !scoreFieldIs(value, set.field, set.result));
    const away = payload.sets.filter(set => !gone.includes(set) && link.statusOf(set.result)?.made !== true);
    if (gone.length > 0 || away.length > 0) {
      await this._discardFormResult();
      // Given back as it was (`exportResult`) until a run replaces it, or shown once its scores are here again.
      this._leftOutResult = structuredClone(envelope);
      this._heldEnvelope = envelope;
      this._watchComputed();
      this._showResultStale(gone.length > 0
        ? `The scores of ${namesWords(gone)} were removed or scored again since this result: run it again.`
        : `The scores of ${namesWords(away)} are not computed in this browser: Run computes them and shows the result.`);
      return;
    }
    const sets = [];
    for (const set of payload.sets) {
      const { values } = await this.dataLayer.ensureObsFieldLoaded(set.field);
      sets.push({
        ...set,
        pages: payload.groups.map(({ pageId, pageName, cellIndices }) => {
          const scores = new Float32Array(cellIndices.length);
          for (let at = 0; at < cellIndices.length; at++) {
            if (cellIndices[at] >= values.length) throw new RangeError(`The gene signature result names cell ${cellIndices[at]} of "${pageName}", which is not open`);
            scores[at] = values[cellIndices[at]];
          }
          return { pageId, pageName, scores, cellIndices };
        }),
      });
    }
    const result = await this._buildResult({ ...payload, sets }, this._requireOptions());
    await this._restoreAnalysisResult(result, envelope.provenance);
    this._watchComputed();
  }

  /**
   * Why the shown result is out of date: what the form compares, and a
   * score it read that is no longer the one mounted (removed, or scored
   * again with other options since). @override
   */
  async getStaleReasons(options) {
    const reasons = await super.getStaleReasons(options);
    const sets = this._lastResult?.raw?.sets ?? [];
    const value = this.comparisonModule?.computedResults?.()?.value() ?? null;
    if (value === null || sets.length === 0) return reasons;
    const gone = sets.filter(set => !scoreFieldIs(value, set.field, set.result));
    return gone.length === 0 ? reasons : [...reasons, `The scores of ${namesWords(gone)} were removed or scored again since this result.`];
  }

  /**
   * Hear the computed data's changes once a result reads it: a score removed
   * or replaced makes the shown result stale, and a held one is shown once
   * every score it read is mounted and here again. Showing it changes no
   * state: what it gives a session is the record it was restored from.
   * @private
   */
  _watchComputed() {
    if (this._stopComputedWatch !== null) return;
    const link = this.comparisonModule?.computedResults?.() ?? null;
    if (link === null) return;
    this._stopComputedWatch = link.subscribe(() => {
      if (this._isDestroyed) return;
      if (this._lastResult !== null) {
        void this._updateStale();
        return;
      }
      const held = this._heldEnvelope;
      if (held === null || this._leftOutResult === null) return;
      const value = link.value();
      const { sets } = readResultEnvelope(held, 'signature');
      if (sets.every(set => scoreFieldIs(value, set.field, set.result) && link.statusOf(set.result)?.made === true)) {
        this._trackInteractiveTask(this.importResult(held), this._getTitle());
      }
    });
  }

  // ===========================================================================
  // Cleanup
  // ===========================================================================

  destroy() {
    if (this._destroyPromise != null) return this._destroyPromise;
    this._isDestroyed = true;
    const errors = [];
    try {
      this._pageSelector?.destroy();
    } catch (error) {
      errors.push(error);
    }
    this._pageSelector = null;
    this._pageSelectContainer = null;
    this._stopComputedWatch?.();
    this._stopComputedWatch = null;
    const parentTask = super.destroy();
    if (errors.length === 0) return parentTask;
    const destruction = Promise.resolve(parentTask).then(
      () => {
        throw errors.length === 1 ? errors[0] : new AggregateError(errors, 'Gene signature UI cleanup failed');
      },
      parentError => {
        throw new AggregateError([...errors, parentError], 'Gene signature UI cleanup failed');
      }
    );
    this._destroyPromise = destruction;
    void destruction.catch(() => {});
    return destruction;
  }
}

/** Sets by name in a sentence a person and an agent read alike (as a result's out-of-date reasons name pages). */
function namesWords(sets) {
  const names = sets.map(set => PLAIN_QUOTE(set.name));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * The values a score read, as an analysis's result records them
 * (`data/expression-transform.js` `valuesRecord`), from the score's recipe:
 * as stored (null), log1p, or normalised to the target Expression values
 * names (`transform.target`) by the cells' totals the recipe read (an obs
 * field, or summed over every gene of the matrix).
 *
 * @param {{params: {values: string, totals?: {source: string, key?: string}}}} recipe
 * @param {import('../../../../data/expression-transform.js').ExpressionTransform} transform - The mapped matrix's
 */
function valuesOfRecipe(recipe, transform) {
  const { values, totals } = recipe.params;
  const normalize = values === 'normalized' || values === 'normalized_log1p';
  const log1p = values === 'log1p' || values === 'normalized_log1p';
  if (!normalize && !log1p) return null;
  if (!normalize) return { normalize: false, log1p: true, totals: null, target: null };
  const source = totals.source === 'stored' ? `obs['${totals.key}']` : 'the sum of every gene of the matrix';
  const { rule, sum, cells } = transform.target;
  return { normalize: true, log1p, totals: source, target: { rule, sum, cells } };
}

/**
 * Rescale the drawn scores: z-score (population sd) or 0–1, per set over
 * every page it was scored on, sliced so a large page does not hold the
 * thread.
 */
async function rescaleScores(data, method) {
  if (method === 'none') return;
  const yieldIfSliceSpent = createSlicedYield();
  const pause = async () => {
    const pending = yieldIfSliceSpent();
    if (pending !== undefined) await pending;
  };
  // Each set on its own scale, over every page it was scored on: pages stay
  // comparable, and two sets' scores are not mixed into one mean.
  const pagesBySet = new Map();
  for (const page of data) {
    const pages = pagesBySet.get(page.setName) ?? [];
    pages.push(page);
    pagesBySet.set(page.setName, pages);
  }
  for (const pages of pagesBySet.values()) {
    let count = 0;
    let mean = 0;
    let m2 = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const page of pages) {
      const values = page.values;
      for (let i = 0; i < values.length; i++) {
        if ((i & 0xffff) === 0xffff) await pause();
        const x = values[i];
        if (!isFiniteNumber(x)) continue;
        count++;
        const delta = x - mean;
        mean += delta / count;
        m2 += delta * (x - mean);
        if (x < min) min = x;
        if (x > max) max = x;
      }
    }
    if (count === 0) continue;
    const scale = method === 'zscore' ? (Math.sqrt(m2 / count) || 1) : ((max - min) || 1);
    const shift = method === 'zscore' ? mean : min;
    for (const page of pages) {
      const values = page.values;
      for (let i = 0; i < values.length; i++) {
        if ((i & 0xffff) === 0xffff) await pause();
        const x = values[i];
        values[i] = isFiniteNumber(x) ? (x - shift) / scale : NaN;
      }
    }
  }
}

/**
 * Factory function to create the gene signature UI
 * @param {Object} options
 * @returns {GeneSignatureUI}
 */
export function createGeneSignatureUI(options) {
  const ui = new GeneSignatureUI(options);
  ui.init(options.container);
  return ui;
}
