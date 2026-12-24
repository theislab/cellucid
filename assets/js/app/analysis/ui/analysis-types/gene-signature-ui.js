/**
 * Gene signature: score every cell by one or more gene sets and compare the
 * scores across pages, or across the categories of a field ("Group by": one
 * run scores a program per cell type, where pages needed one highlight
 * page per type), each cell a value or, with "Samples", each sample the mean
 * of its cells (`data/sample-pages.js`).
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
import { finiteOrNull, isFiniteNumber } from '../../../utils/number-utils.js';
import { PageSelectorComponent } from '../shared/page-selector.js';
import { pageGroupsOf } from '../../data/page-groups.js';
import {
  preparePageStatistics,
  prepareStatisticalTests,
  renderSummaryStats,
  renderStatisticalAnnotations,
  statisticalTestsOf
} from '../components/stats-display.js';
import { createSlicedYield } from '../../shared/concurrency-utils.js';
import { createResultEnvelope, isLeftOutResult, readResultEnvelope, requireDatasetGenes } from '../../shared/analysis-result-session.js';
import { categoryGroupId } from '../../shared/result-names.js';
import { refusedAsSet, runRefusal } from '../../shared/run-refusals.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { referenceOfTwo } from '../../options/reference-option.js';
import { SIGNATURE_DISPLAY_KEYS, SIGNATURE_OPTIONS, signatureComputes } from '../../options/signature-options.js';
import { createGeneIndex, geneIdentities, resolveGenes, sharedNamesFact } from '../../shared/gene-sets.js';
import { scoreElementsOf, scoreFieldIs, scoreResultOf } from '../../shared/signature-scores.js';
import { folderKey, portableNames } from '../../../../data/anndata/write/names.js';
import { writePerCellCSV } from '../base-analysis-ui.js';
import { PLAIN_QUOTE, categoryDisplayName, listNames, namedError, quoteName } from '../../../actions/targets/names.js';
import { meansSaid, samplesTestedSaid } from '../../stats/sample-means-words.js';
import { cautionOfCells, cautionOfSamples, donorsOfPages, pagesOfSamples } from '../../data/sample-pages.js';
import { sampleMeansCSV } from '../../operations/csv-export.js';
import { computeStats } from '../../shared/number-utils.js';
import { SAMPLES_LABEL } from '../../options/samples-option.js';
import { sharedCellsReason } from '../../shared/page-overlap.js';
import { bracketsRenamed } from '../../plots/sample-brackets.js';
import { createFieldGroups } from './field-groups.js';
import { categoryOptionId, cellScope, cellsByCategory, codesChosen } from '../../shared/run-cells.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';
import { RAW_VALUES, isRawValues, valuesRecord } from '../../../../data/expression-transform.js';
import { describeValues } from '../../../../data/expression-words.js';
import { throwIfAborted } from '../../../../utils/abort.js';
import { resultCode } from '../../../../data/kept/result-code.js';

/**
 * A set's groups, as they are listed, as the plot and the statistical tests read them: each its scores, and whose they are,
 * its cells' or its samples'; and which is the reference.
 */
const testedPages = (pages, reference) => pages.map(({ pageId, pageName, scores, cellIndices, samples }) => ({ pageName, isReference: pageId === reference, values: scores, ...(samples === undefined ? { cellIndices } : { samples }) }));

/** What a page's values are, as a plot names them. */
const SCORES = Object.freeze({ name: 'Signature score', kind: 'continuous' });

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
  }

  /** Another set of open cells: the categories' counts are counted again on them. @override */
  _onOpenCellsChanged() {
    this._fieldGroups.reset();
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
    if (this._genesValues(options) === 'stored') {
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

  /**
   * The values its flavours but UCell score (`signatureComputes`): a test's
   * of the mapped matrix, counts normalized and log1p, else as stored.
   * @param {import('../../shared/held-cells.js').Inputs['transform']} [held] - As a run holds it
   * @private
   */
  _scoreValues(held = null) {
    return isRawValues(this.dataLayer.testTransformOf('mapped', held)) ? 'stored' : 'normalized_log1p';
  }

  /** The matrix its scores read, by the name an option names it by. */
  _mappedMatrix() {
    return this.dataLayer.state.getDataMapping()?.expression ?? null;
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

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return SIGNATURE_OPTIONS;
  }

  _getOptionsContext() {
    return {
      categoricalFields: this.dataLayer.getAvailableVariables('categorical_obs').map(info => ({ key: info.key })),
      groupsFor: (_entry, record) => this._fieldGroups.groups(record.groupBy, this._cellsToCount(this._optionsTaken(record))),
      pages: this.dataLayer.getPages().map(page => ({ id: page.id, name: page.name }))
    };
  }

  _isDisplayOption(key) {
    return SIGNATURE_DISPLAY_KEYS.includes(key);
  }

  /** The dataset's gene names (shared with the gene index). @override */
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
    if (options.groupBy === '' && this.getSelectedPages().length === 0) return 'Select at least one page. Or group by a field.';
    if (options.groupBy !== '' && options.groups.mode === 'subset' && options.groups.ids.length === 0) return 'Choose at least one group';
    const resolved = this._resolveSets(options.geneSets);
    if (options.geneSets.every(set => set.genes.length === 0)) return 'Add genes to a set';
    if (resolved.every(set => set.resolved.length === 0)) return refusedAsSet(this._noGeneReason(resolved.flatMap(set => set.unmatched)));
    // Each set's score is a field named after it, as a store can name it: two sets of one name would be one field.
    const fieldOf = new Map();
    for (const set of resolved.filter(each => each.resolved.length > 0)) {
      const field = folderKey(portableNames([set.name], new Set())[0]);
      if (fieldOf.has(field)) return refusedAsSet(`Two sets would be one field. Rename ${PLAIN_QUOTE(fieldOf.get(field))} or ${PLAIN_QUOTE(set.name)}.`);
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
   * @param {(options: Object, scored: (set: {name: string, genes: string[]}) => boolean, values: 'normalized_log1p'|'stored') => Array<{type: string, params: Object}>} computes
   * @returns {Array<{type: string, params: Object}>}
   */
  requiredSteps(computes) {
    const options = this._optionsTaken();
    if (this._runBlockerNow(options) !== null) return [];
    return computes(options, set => this._resolveSets([set])[0].resolved.length > 0, this._scoreValues());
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
      onSelectionChange: pageIds => this._takePersonsPages(pageIds),
      onColorChange: (pageId, color) => this.dataLayer?.setPageColor?.(pageId, color),
      showColorPicker: true,
      showCellCounts: true,
      showSelectAll: true,
      initialSelection: this.getSelectedPages(),
      includeDerivedPages: true,
      getCellCountForPageId: pageId => this.dataLayer.getCellCountForPageId(pageId)
    });
    this._showPageSelector();
  }

  /** The pages are what is scored only while Group by names no field. */
  _showPageSelector() {
    if (this._pageSelectContainer) this._pageSelectContainer.hidden = (this._options?.groupBy ?? '') !== '';
  }

  /** A changed option is the next try at groups that could not be read. @override */
  _handleOptionsChanged(key) {
    this._fieldGroups.askAgain();
    this._showPageSelector();
    super._handleOptionsChanged(key);
  }

  /**
   * Each category of the Group by field with cells in the chosen cells (of
   * "Groups to score"), in the field's order: `{pageId, pageName,
   * cellIndices}`, the cells ascending.
   */
  async _categoryGroups(options, cells, signal) {
    const field = await cells.inputs.field(options.groupBy, { signal });
    const { codes, categories } = field;
    const scope = cellScope(options.cells, cells, codes.length);
    const shown = codesChosen(categories, options.groups.mode === 'subset' ? new Set(options.groups.ids) : null);
    const cellsOf = cellsByCategory(codes, categories.length, scope);
    const groups = [];
    categories.forEach((label, code) => {
      if (shown[code] === 0) return;
      if (cellsOf[code].length > 0) groups.push({ pageId: categoryGroupId(categoryOptionId(label)), pageName: categoryDisplayName(label), cellIndices: cellsOf[code] });
    });
    if (groups.length === 0) throw runRefusal('analysis-groups-empty', { field: options.groupBy });
    return groups;
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  /** Its scores are of every open cell of its scope, whatever sample genes are read for. @override */
  _geneCells() {
    return null;
  }

  /**
   * The scores the sets' steps made (`analysis.run` requires them), read at
   * the cells taken of each page, or of each category of the Group by
   * field, and compared. A set of which the dataset holds no gene is named, not scored.
   */
  async _runAnalysisImpl(options, requestId, job, cells) {
    const link = this.comparisonModule?.computedResults?.() ?? null;
    if (link === null) throw runRefusal('signature-no-scores-read');
    const { signal } = job;
    const byField = options.groupBy !== '';
    const groups = byField ? await this._categoryGroups(options, cells, signal)
      : pageGroupsOf(cells, this._comparedPages(options)).groups.map(({ id, name, cellIndices }) => ({ pageId: id, pageName: name, cellIndices }));
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const resolution = this._resolveSets(options.geneSets);
    const scoredNames = new Set(resolution.filter(set => set.resolved.length > 0).map(set => set.name));
    const steps = signatureComputes(options, set => scoredNames.has(set.name), this._scoreValues(cells.inputs.transform));
    job.step('Reading the scores');
    const value = link.value();
    const read = [];
    for (const step of steps) {
      const { name } = step.params.gene_list;
      const result = scoreResultOf(value, step, this._mappedMatrix());
      if (result === null) throw runRefusal('signature-not-scored', { set: name });
      const { record, field } = scoreElementsOf(result);
      const [column, said] = await Promise.all([
        cells.inputs.field(field, { signal }),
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
    const pagesOfSets = await Promise.all(compared.sets.map(set => this._pagesDrawnOf(set.pages, options.samples, cells.inputs, { signal })));
    const sharedDonors = options.samples === '' || pagesOfSets.length === 0 ? null : await donorsOfPages(this.dataLayer, pagesOfSets[0], { signal, inputs: cells.inputs });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const sets = compared.sets.map((set, at) => ({
      name: set.name,
      field: read[at].field,
      result: read[at].result,
      genes: set.genes,
      controlGenes: set.controlGenes,
      constantGenes: set.constantGenes,
      unmatched: [...read[at].unmatched],
      statistics: options.samples === '' ? set.pages.map(page => page.statistics) : pagesOfSets[at].map(page => computeStats(page.scores)),
      pages: pagesOfSets[at],
    }));
    // Sets with no gene of this dataset are named, not scored.
    const unscored = resolution
      .filter(set => set.resolved.length === 0)
      .map(set => ({ name: set.name, unmatched: [...set.unmatched, ...set.ambiguous.map(entry => entry.requested)] }));
    const shared = new Map(resolution.flatMap(set => set.shared).map(name => [name.genes[0], name]));
    const built = await this._buildResult({
      sets,
      unscored,
      shared: await this.dataLayer.countedSharedNames([...shared.values()]),
      method: options.method,
      // The field whose categories were scored, null for pages.
      groupBy: byField ? options.groupBy : null,
      // Whose means the scores compared are, null for every cell's own, and the donors they are of.
      samples: options.samples === '' ? null : { field: options.samples, sharedDonors },
      groups: groups.map(({ pageId, pageName, cellIndices }) => ({ pageId, pageName, cellIndices })),
      // Of two groups, the one the tests are over: by its name, else the first as they were listed at the press.
      reference: this._referenceOf(byField ? options.groupBy : null, groups, byField ? (await cells.inputs.field(options.groupBy, { signal })).field : null),
      donors: await this.dataLayer.readDonorsOfGroups(groups.map(group => group.cellIndices), { signal, inputs: cells.inputs }),
      counts: this.dataLayer.matrixHoldsCounts('mapped'),
      values: options.method === 'ucell' ? null : valuesOfRecipe(read[0].recipe, this.dataLayer.testTransformOf('mapped', cells.inputs.transform)),
    }, options);
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    return built;
  }

  /**
   * The pages of a set as they are drawn and tested: a score a cell, or, with
   * `field`, a mean a sample of its cells.
   * @param {Array<{pageId: string, pageName: string, scores: ArrayLike<number>, cellIndices: Uint32Array}>} pages
   * @param {string} field - "Samples"; empty for none
   * @param {import('../../shared/held-cells.js').Inputs} inputs - The run's
   * @param {{signal?: AbortSignal|null}} [options]
   * @private
   */
  async _pagesDrawnOf(pages, field, inputs, { signal = null } = {}) {
    if (field === '') return pages.map(({ pageId, pageName, scores, cellIndices }) => ({ pageId, pageName, scores, cellIndices }));
    const made = await pagesOfSamples(inputs, pages.map(({ pageId, pageName, scores, cellIndices }) => ({ pageId, pageName, values: scores, cellIndices, variableInfo: SCORES })), field, { signal });
    return made.map(({ pageId, pageName, values, samples }) => ({ pageId, pageName, scores: values, samples }));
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
    const pageColors = multiple ? new Map() : new Map(raw.groupBy === null
      ? this._pageSelector?.getPageColors?.() || []
      : this._categoryColors(raw));
    for (const set of shown) {
      for (const page of this._listedPages(raw, set)) {
        data.push({
          pageId: multiple ? `${page.pageId}::${set.name}` : page.pageId,
          ...(pageColors.has(page.pageId) ? { pageColor: pageColors.get(page.pageId) } : {}),
          pageName: multiple && layout === 'side' ? `${page.pageName} · ${set.name}` : page.pageName,
          isReference: page.pageId === raw.reference,
          values: page.scores.slice(),
          ...(page.samples === undefined ? { cellIndices: page.cellIndices } : { samples: page.samples }),
          setName: set.name,
          variableInfo: raw.samples === null ? SCORES : { ...SCORES, name: 'signature score', meanPer: raw.samples.field }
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
      options: { ...(raw.samples === null ? { showPoints: 'outliers' } : {}), showMean: true },
      title: 'Gene signature',
      subtitle: raw.sets.length === 1
        ? `${raw.sets[0].name} · ${formatCountOf(raw.sets[0].genes.length, 'gene')} · ${METHOD_LABELS[raw.method]}`
        : `${formatCountOf(raw.sets.length, 'set')} · ${formatCountOf(geneCount, 'gene')} · ${METHOD_LABELS[raw.method]}`,
      metadata: { method: raw.method }
    };
  }

  /** A set's pages, by their places, as they are shown and tabled: a field's categories as its legend lists them, pages in their own order. */
  _listedPlaces(raw, set) {
    return this.dataLayer.placesOf(raw.groupBy, set.pages.map(page => page.pageName));
  }

  /**
   * The id of the group the other is compared with, of a run of two groups;
   * null of more or fewer. `field`: theirs, as the run holds it.
   * @private
   */
  _referenceOf(groupBy, groups, field) {
    const listed = this.dataLayer.placesOf(groupBy, groups.map(({ pageName }) => pageName), field).map(place => ({ id: groups[place].pageId, name: groups[place].pageName }));
    return referenceOfTwo(listed, names => this.dataLayer.referenceAmong(groupBy, names, field))?.id ?? null;
  }

  /** The pages of `_listedPlaces`. */
  _listedPages(raw, set) {
    return this._listedPlaces(raw, set).map(place => set.pages[place]);
  }

  /** Each group's color, its category's in the legend now; none for one that is gone. */
  _categoryColors(raw) {
    const colors = this.dataLayer.colorsOf(raw.groupBy, raw.groups.map(({ pageName }) => pageName), raw.groups.map(() => null));
    return raw.groups.flatMap(({ pageId }, at) => (colors[at] === null ? [] : [[pageId, colors[at]]]));
  }

  /** @override */
  _resultHeldAt() {
    return 'raw';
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
   * What the result line says of a signature: the genes scored, in words of a
   * known length that fit the narrowest panel; behind its (i), the genes not
   * found and those constant in every cell, each left out.
   * @override
   */
  _resultSay({ raw }) {
    const notFound = [
      ...raw.sets.flatMap(set => set.unmatched),
      ...raw.unscored.flatMap(set => set.unmatched)
    ];
    const constant = raw.sets.flatMap(set => set.constantGenes);
    const facts = [];
    facts.push(...this._notFoundFacts(notFound, 'left out of the score'));
    if (raw.samples !== null && raw.sets.length > 0) facts.push({ label: SAMPLES_LABEL, value: meansSaid(testedPages(raw.sets[0].pages)) });
    if (raw.shared.length > 0) facts.push(sharedNamesFact(raw.shared));
    if (constant.length > 0) facts.push({ label: `${formatCount(constant.length)} constant`, value: `The same in every cell, so without a z-score; left out: ${constant.join(', ')}.` });
    const scored = raw.sets.reduce((sum, set) => sum + set.genes.length, 0);
    return { text: `${formatCountOf(scored, 'gene')} · ${formatCountOf(raw.sets.length, 'set')}`, facts };
  }

  /** What its tests take for granted is said beside them, in the expanded view. @override */
  _factsToWeigh(result) {
    const caution = sharedCellsReason(result.raw.groups) === null ? this._cautionOf(result.raw) : null;
    return [...super._factsToWeigh(result), ...(caution === null ? [] : this._cautionsSay([caution]).facts)];
  }

  /** The result's line, and above the plot the sets to show one by one when there are several. */
  _renderResultHeader(result) {
    const container = this._resultContainer;
    container.querySelector(':scope > .analysis-result-header')?.remove();
    const { raw } = result;
    this._showResultSummary(this._resultSay(result));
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
    renderSummaryStats(container, pageData, SCORES.name, [this._lastResult.raw.groupBy ?? 'Page']);
  }

  /** What the tests between its groups take for granted (`stats/replicate-words.js`). */
  _cautionOf(raw) {
    return raw.samples === null ? cautionOfCells(raw.donors, raw.groups.map(group => group.pageName)) : cautionOfSamples(raw.samples.sharedDonors, raw.samples.field);
  }

  _renderModalAnnotations(container) {
    const result = this._lastResult;
    const pageData = result?.data;
    container.innerHTML = '';
    if (pageData && pageData.length >= 2) {
      const stats = document.createElement('div');
      renderStatisticalAnnotations(stats, pageData, 'continuous_obs', this._cautionOf(result.raw), options => this._pressRun(options));
      container.appendChild(stats);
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
        [set.unmatched, 'gene-chip gene-chip-missing', 'Not among the genes read'],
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
        controls.className = 'field-help';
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
   * result's table names them); with Samples the sample and how many cells
   * its mean is of in place of the cell.
   */
  async tableFile() {
    const raw = this._lastResult?.raw;
    if (!raw) return null;
    const pages = raw.sets.flatMap(set => this._listedPages(raw, set).map(page => ({
      pageName: page.pageName,
      setName: set.name,
      values: page.scores,
      ...(page.samples === undefined ? { cellIndices: page.cellIndices } : { samples: page.samples })
    })));
    const per = raw.groupBy === null ? 'page' : 'group';
    return {
      name: this._fileNameOf(this._lastResult),
      csv: raw.samples !== null && pages.length > 0 ? sampleMeansCSV('signature-scores', pages, per) : await writePerCellCSV('signature-scores', pages, per, this.dataLayer.state.cellIdentity)
    };
  }

  /** The pairs its brackets compare are the same groups still, alone or beside those of other sets (`Group · Set`). @override */
  _followInView(before, after) {
    const names = new Map(before.sets.flatMap(({ name, pages }, set) => pages.flatMap(({ pageName: was }, at) => {
      const { pageName: now } = after.sets[set].pages[at];
      return [[was, now], [`${was} · ${name}`, `${now} · ${name}`]];
    })));
    this._lastResult.options = bracketsRenamed(this._lastResult.options ?? {}, name => names.get(name) ?? name);
  }

  // ===========================================================================
  // Sessions
  // ===========================================================================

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
    this._refuseOtherViews(rest, ['set']);
    if (rest.set === undefined) return () => false;
    const sets = this._resultSets();
    if (sets === null) throw namedError(RangeError, 'analysis-no-result', 'Gene signature has no result yet: run it, then choose the set it shows.');
    const index = sets.findIndex(set => set.name === rest.set);
    if (index < 0) {
      throw namedError(RangeError, 'gene-set-unknown', `There is no gene set ${quoteName(rest.set)} in the gene signature result; its sets are ${listNames(sets.map(set => set.name))}.`);
    }
    return () => {
      if (index === this._shownSet) return false;
      this._shownSet = index;
      void this._trackInteractiveTask(this._redrawForDisplay(), 'Gene signature set');
      return true;
    };
  }

  /**
   * Each gene set's score per page (cells scored, mean, median: the page's
   * statistics as the panel shows them; with Samples, of the samples' means,
   * and how many they are), as an agent reads the result
   * (`describeResult`). Its words are made when they are read (`about`):
   * their tests order every score, and a run asks only how many rows there
   * are.
   * @override
   */
  _resultTable(result, top, { withheld }) {
    const rows = (result?.raw?.sets ?? []).flatMap(set => this._listedPlaces(result.raw, set).map(place => {
      const { count, mean, median } = set.statistics[place];
      const { pageName, samples } = set.pages[place];
      const cells = samples === undefined ? [count] : [count, samples.cells.reduce((sum, of) => sum + of, 0)];
      return [String(set.name), String(pageName ?? ''), ...cells, finiteOrNull(mean), finiteOrNull(median)];
    }));
    const aboutResult = () => this._resultAbout(result, withheld);
    return {
      columns: ['gene_set', result?.raw?.groupBy === null ? 'page' : 'group', ...((result?.raw?.samples ?? null) === null ? [] : ['samples']), 'cells_scored', 'mean_score', 'median_score'],
      rows: rows.slice(0, top),
      total: rows.length,
      get about() {
        return aboutResult();
      }
    };
  }

  /** @override */
  _runWords({ raw }) {
    const of = raw.groupBy === null ? `${formatCountOf(raw.sets[0].pages.length, 'page')}` : `the groups of ${PLAIN_QUOTE(raw.groupBy)}`;
    // Each set's genes and controls are in its own step (`compute.score-genes`): a few are named, more are counted.
    const sets = raw.sets.length > 3 ? formatCountOf(raw.sets.length, 'gene set') : raw.sets.map(set => `${PLAIN_QUOTE(set.name)} (${formatCountOf(set.genes.length, 'gene')})`).join(', ');
    return `${sets} over ${of}; ${METHOD_LABELS[raw.method]}${raw.samples === null ? '' : `, the mean of each sample's cells (${raw.samples.field})`}`;
  }

  /**
   * The tests the result's words name, run on the analysis workers where the
   * scores are many: read next, they are there (`statisticalTestsOf`).
   * @override
   */
  async prepareDescription({ signal = null } = {}) {
    const raw = this._lastResult?.raw;
    for (const set of raw?.sets ?? []) await prepareStatisticalTests(testedPages(this._listedPages(raw, set), raw.reference), 'continuous_obs', { signal });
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
      const pages = testedPages(this._listedPages(raw, set), raw.reference);
      if (pages.length < 2) return raw.groupBy === null ? 'one page: nothing to compare' : 'one group: nothing to compare';
      const shared = sharedCellsReason(pages);
      if (shared !== null) return shared;
      return statisticalTestsOf(pages, 'continuous_obs').map(test => ({
        test: test.testName,
        statistic: finiteOrNull(test.statistic),
        p_value: finiteOrNull(test.pValue),
        effect_size: finiteOrNull(test.effectSize),
        effect_size_type: test.effectSizeType
      }));
    };
    return {
      method: METHOD_LABELS[raw.method] ?? raw.method,
      group_by: raw.groupBy === null ? 'pages (the highlight pages chosen)' : raw.groupBy,
      values: raw.method === 'ucell'
        ? 'as stored: UCell ranks the genes within each cell, which library-size scaling and log1p leave unchanged'
        : describeValues(raw.values, { counts: raw.counts, withheld }),
      ...(raw.samples === null || raw.sets.length === 0 ? {} : { samples: `${meansSaid(testedPages(raw.sets[0].pages))}${raw.groups.length < 2 ? '' : ` ${samplesTestedSaid([testedPages(raw.sets[0].pages)])}`}` }),
      sets: raw.sets.map(set => ({
        name: String(set.name),
        genes: set.genes.length,
        not_found: [...(set.unmatched ?? [])],
        constant: [...(set.constantGenes ?? [])],
        tests: testsOf(set)
      }))
    };
  }

  /** @override */
  _keptParts() {
    return ['raw'];
  }

  /**
   * The shown result for a session: what it compared and by what, not the
   * scores (they are the fields its sets were scored into), but the means of
   * samples, which are few and which no field holds: each set's
   * field and result, its genes, controls, constant genes and genes not
   * found, and its statistics a group; the groups' cells; the sets not
   * scored.
   * @returns {null|{kind: 'signature', version: number, payload: unknown}}
   */
  _exportResult() {
    const raw = this._lastResult?.raw;
    if (!raw) return null;
    const { sets, ...rest } = raw;
    const meansOf = pages => pages.map(({ scores, samples: { codes, names, cells, withoutSample } }) => ({ scores, codes, names, cells, withoutSample }));
    return createResultEnvelope('signature', { ...rest, sets: sets.map(({ pages, ...set }) => (raw.samples === null ? set : { ...set, means: meansOf(pages) })) });
  }

  /**
   * Restore a result: its scores read again from the fields its sets were
   * scored into, at the groups' cells it compared, or its samples' means as
   * it holds them: the samples' field is not read, which may not be computed here. A result whose fields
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
      this._watchComputed();
      this._showResultStale(gone.length > 0
        ? `The scores of ${namesWords(gone)} were removed or scored again since this result: run it again.`
        : `The scores of ${namesWords(away)} are not computed in this browser: Run computes them and shows the result.`);
      return;
    }
    const sets = [];
    for (const { means, ...set } of payload.sets) {
      if (payload.samples !== null) {
        const { field } = payload.samples;
        sets.push({ ...set, pages: payload.groups.map(({ pageId, pageName, cellIndices }, at) => {
          const { scores, ...of } = means[at];
          return { pageId, pageName, scores, samples: { field, ...of, cellIndices } };
        }) });
        continue;
      }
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
  }

  /** @override */
  colorsDrawn() {
    const raw = this._lastResult?.raw;
    return raw === undefined || raw.groupBy === null ? [] : [{ field: raw.groupBy, names: raw.groups.map(({ pageName }) => pageName) }];
  }

  /**
   * What changed since the shown result: what the form compares, and a
   * score it read that is no longer the one mounted (removed, or scored
   * again with other options since). @override
   */
  async getChanges(options) {
    const reasons = await super.getChanges(options);
    const sets = this._lastResult?.raw?.sets ?? [];
    const value = this.comparisonModule?.computedResults?.()?.value() ?? null;
    if (value === null || sets.length === 0) return reasons;
    const gone = sets.filter(set => !scoreFieldIs(value, set.field, set.result));
    return gone.length === 0 ? reasons : [...reasons, `The scores of ${namesWords(gone)} were removed or scored again since this result.`];
  }

  /**
   * The scores its sets' steps made, among what it reads; one not made yet,
   * which a run makes first, has the code of making it. @override
   */
  _arraysRead(options) {
    const link = this.comparisonModule?.computedResults?.() ?? null;
    if (link === null) return super._arraysRead(options);
    const scored = new Set(this._resolveSets(options.geneSets).filter(set => set.resolved.length > 0).map(set => set.name));
    const results = signatureComputes(options, set => scored.has(set.name), this._scoreValues()).map(step => scoreResultOf(link.value(), step, this._mappedMatrix()));
    const scores = results.filter(result => result !== null).map(result => scoreElementsOf(result).score);
    return [
      ...super._arraysRead(options), ...link.arraysOf(scores),
      ...(results.includes(null) ? [{ key: null, name: null, result: null, made: false, digest: null, own: null, among: null, code: resultCode('score-genes') }] : []),
    ];
  }

  /**
   * Out of date as every result is; a held one is shown once every score it
   * read is mounted and here again. Showing it changes no state: what it
   * gives a session is the record it was restored from. @override
   */
  _onComputedChanged(link) {
    super._onComputedChanged(link);
    const held = this._leftOutResult;
    if (this._lastResult !== null || held === null || isLeftOutResult(held)) return;
    const value = link.value();
    const { sets } = readResultEnvelope(held, 'signature');
    if (sets.every(set => scoreFieldIs(value, set.field, set.result) && link.statusOf(set.result)?.made === true)) {
      this._trackInteractiveTask(this.importResult(held), this._getTitle());
    }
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
  const field = totals?.source === 'stored' ? totals.key : null;
  const source = field !== null ? `obs['${field}']` : totals?.source === 'clr' ? 'the mean of ln(1 + x) over every protein of the matrix' : 'the sum of every gene of the matrix';
  return valuesRecord({ normalize, log1p, target: transform.target }, normalize ? { source, field } : null);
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
        if ((i & 0xffff) === 0) await pause();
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
        if ((i & 0xffff) === 0) await pause();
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
