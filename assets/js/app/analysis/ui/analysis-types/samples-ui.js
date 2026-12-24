/**
 * Samples: how alike the samples of a study are, and which of their fields
 * explain it, before their groups are compared.
 *
 * One run makes a map of the samples by the expression of each cell type and
 * one by their shares of the types (`stats/samples-run.js`), and says which
 * fields of the samples explain each. The map shown and the field that
 * colors it are the view's (`group`, `color`): changing them reads nothing
 * again. A field that explains the samples is one press away from being
 * taken out of a comparison ("Adjust for it": Differential expression, with
 * the samples and the field set).
 *
 * @module analysis-types/samples-ui
 */

import { FormBasedAnalysisUI } from './base/form-based-analysis.js';
import { factsOffer, fieldsOffered, isColumn } from './fields-offered.js';
import { valuesOfSamples } from './sample-values.js';
import { SAMPLES_OPTIONS } from '../../options/samples-options.js';
import { GROUPS_LISTED_BY } from '../../options/analysis-views.js';
import { cellScopeParts } from '../../shared/cell-scope.js';
import { mapSamples, samplesReadOfTypes } from '../../stats/samples-run.js';
import { READ_MORE, describeSamplesUnread, samplesText } from '../../shared/gene-sample-cells.js';
import {
  colorShown, explainedCSV, explainers, factsOf, farSamples, goTogether, lineOf, mapSaid, mapShown, mapsDrawn, mapsUnreadWords, methodOf, rowsOf, samplesCSV, samplesFigure, samplesWords, weightsCSV, whyNone
} from '../../stats/samples-said.js';
import { categoryOptionId, cellScope, cellsWithin, countCategories, groupOfEachCell, groupsChosen } from '../../shared/run-cells.js';
import { refusalSentence, refusedAsSet } from '../../shared/run-refusals.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { createResultEnvelope } from '../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { downloadCSV } from '../../shared/analysis-utils.js';
import { fieldInResult, nameInResult } from '../../shared/result-names.js';
import '../../plots/types/samples-map.js';
import { PLAIN_QUOTE, categoryDisplayName, listNames, namedError, quoteName } from '../../../actions/targets/names.js';
import { missingCategoryCode } from '../../../../data/categorical-storage-contract.js';
import { NO_VALUE, countNoun, formatCount, formatCountOf, formatPercent } from '../../../../utils/format-units.js';
import { finiteOrNull } from '../../../utils/number-utils.js';
import { createButton, createFactList, createField, createSelect } from '../../../ui/components/controls.js';
import { createResultTable } from '../../../ui/components/result-table.js';

/** A share as a table writes it. */
const percent = share => formatPercent(share * 100, 0);

export class SamplesUI extends FormBasedAnalysisUI {
  static getRequirements() {
    return { minPages: 0, maxPages: null, description: 'Choose the samples and the cell types' };
  }

  constructor(options) {
    super(options);
    this._plotContainerIdBase = this._instanceId ? `${this._instanceId}-samples-plot` : 'samples-plot';
    /** The map shown and the field that colors it, by name (null: the run's own choice). */
    this._shown = { group: null, color: null };
    /** The selects over the plot, and the result they list. */
    this._pickers = null;
    /** The samples a run would have, as they were last counted (`_samplesRead`), and the fields read for that. */
    this._samplesCounted = null;
    this._fieldsAsked = null;
  }

  _getTitle() {
    return 'Samples';
  }

  _getClassName() {
    return 'samples';
  }

  _getOptionsSchema() {
    return SAMPLES_OPTIONS;
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  /** A run reads the fields: how many categories each has, by which it is offered or not, is known from then on. @override */
  _finishAnalysisRequest(requestId) {
    const loading = this._isLoading;
    super._finishAnalysisRequest(requestId);
    if (loading && !this._isLoading) this._refreshOptionsContext();
  }

  _getOptionsContext() {
    const categoricalFields = this.dataLayer.getAvailableVariables('categorical_obs').map(info => ({
      key: info.key,
      name: info.name ?? info.key,
      // Null until the field is read: its categories are not known yet.
      categoryCount: Array.isArray(info.categories) ? info.categories.length : (info.categoryCount ?? null),
      obsm: info.obsm ?? null,
    }));
    const offered = record => fieldsOffered({
      asked: record.fields ?? [], samples: record.samples, categoricalFields, numbers: this.dataLayer.getAvailableVariables('continuous_obs'),
      // Told by with at least two samples a category: with fewer a field would seem to explain anything.
      refusal: key => this._fieldRefusal(key, record), page: this._pageFields(), least: 2, perSample: 1 / 2,
    });
    return {
      categoricalFields,
      colorField: this.dataLayer.getColoringCategoricalField(),
      pages: this.dataLayer.getPages().map(page => ({ id: page.id, name: page.name })),
      labelingChoices: (_entry, record) => ({ automatic: 'Automatic', reads: null, choices: offered(record) }),
      labelingRefusal: (key, record) => this._fieldRefusal(key, record),
      // What is known of the samples and not in the file is put on them here, where it is missed.
      besideOption: (entry, record) => (entry.key === 'fields' ? factsOffer(record.samples) : null),
      expressionMatrices: this.dataLayer.getExpressionMatrices(),
    };
  }

  /** Why a field cannot be held against the samples, whatever it says of them, or null. @private */
  _fieldRefusal(key, record) {
    if (!this._datasetHolds('obs', key)) return this._goneText([key]);
    return key === record.samples ? `${key} is the samples` : null;
  }

  validateDataRequirements() {
    const base = super.validateDataRequirements();
    if (!base.valid) return base;
    if (this.dataLayer.getAvailableVariables('categorical_obs').length === 0) return { valid: false, error: 'Requires a categorical field of samples.' };
    return { valid: true };
  }

  _getRunBlocker(options) {
    if (options.samples === '') return 'Choose Samples. Name the field that says which sample or donor each cell is of.';
    const refused = (options.fields ?? []).map(key => this._fieldRefusal(key, options)).find(why => why !== null);
    if (refused !== undefined) return refusedAsSet(`Change Fields. ${refused}.`);
    if (options.cellTypes === '' && !this._readsGenes()) return refusedAsSet('Nothing to compare by. This dataset holds no genes: choose Cell types, for the samples\' shares of them.');
    return null;
  }

  /**
   * How many of the samples a map would have, or of how many types' maps
   * would be without some, where genes are read for too few of their cells:
   * a map of the others is another map, so it warns, names them and says
   * what to do. @override
   */
  _getRunNotice(options) {
    const sample = this._geneCells(options);
    if (sample === null) return null;
    const byType = this._samplesRead(options, sample);
    const lacking = byType?.filter(({ used, of }) => used < of) ?? [];
    if (lacking.length === 0) return null;
    return options.cellTypes === ''
      ? {
          text: `${samplesText(byType)} read`,
          warning: `${describeSamplesUnread(byType, { groups: [], field: options.samples, least: options.minCellsPerSample, sample })} The map would be without them. ${READ_MORE} first.`,
        }
      : {
          text: `${formatCount(lacking.length)} of ${formatCountOf(byType.length, 'type')} ${countNoun(lacking.length, 'lacks samples', 'lack samples')}`,
          warning: `In ${formatCount(lacking.length)} of ${formatCountOf(byType.length, 'cell type')}, some samples have ${formatCountOf(options.minCellsPerSample, 'cell')} or more open, and fewer among the ${formatCountOf(sample.cells, 'cell')} that genes are read for: the maps of their expression would be without them. ${READ_MORE} first.`,
        };
  }

  /** The samples a run would have of each type (`samplesReadOfTypes`), counted once for what is asked; null while its fields are read. @private */
  _samplesRead(options, sample) {
    const named = [options.samples, ...(options.cellTypes === '' ? [] : [options.cellTypes])];
    const [samples, types = null] = named.map(name => this.dataLayer.obsFieldOf(name));
    const unread = named.filter((_, at) => [samples, types][at]?.codes == null);
    if (unread.length > 0) {
      const asking = JSON.stringify(unread);
      if (this._fieldsAsked !== asking) {
        this._fieldsAsked = asking;
        // A field that cannot be read is said by the run, which reads it again.
        Promise.all(unread.map(name => this.dataLayer.ensureObsFieldLoaded(name, { silent: true }))).then(() => this._updateRunRow(), () => {});
      }
      return null;
    }
    const { named: page, among } = cellScopeParts(options.cells);
    const key = JSON.stringify([named, options.cells, options.minCellsPerSample, page === null ? null : this._highlightRevision, among === 'visible' ? this._visibleCellsRevision() : null, sample.cells]);
    const kept = this._samplesCounted;
    if (kept !== null && kept.key === key && kept.samples === samples.codes && kept.types === (types?.codes ?? null)) return kept.byType;
    const cells = this._cellsNow(options);
    const scope = cellScope(options.cells, cells, cells.pointCount);
    const byType = samplesReadOfTypes({
      cells: cellsWithin(Uint32Array.from({ length: cells.pointCount }, (_, cell) => cell), scope),
      samples: samplesOf(options.samples, samples), types: types === null ? null : typesOf(options.cellTypes, types, scope),
      pointCount: cells.pointCount, minCellsPerSample: options.minCellsPerSample,
    }, sample);
    this._samplesCounted = { key, samples: samples.codes, types: types?.codes ?? null, byType };
    return byType;
  }

  /** Whether the dataset has expression to read. @private */
  _readsGenes() {
    return (this.dataLayer.state?.varData?.fields?.length ?? 0) > 0;
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  /** @override */
  _takesCellSample() {
    return true;
  }

  /** Its genes: a run reads every one. @override */
  _getRunUnits() {
    return Math.max(1, this.dataLayer.state?.varData?.fields?.length ?? 1);
  }

  /** A map of the genes is of each sample's counts summed: never of a part of its cells. @override */
  _answersOnSample() {
    return !this._readsGenes();
  }

  /** @override */
  _valuesRead(options) {
    return this._readsGenes() ? valuesOfSamples(this.dataLayer, this._matrixOf(options)) : null;
  }

  /** Left to Automatic, the counts. @override */
  _matrixOf(options) {
    return this.dataLayer.matrixToRead(options.matrix, 'counts');
  }

  /** The fields looked at when none is named: every column of `obs` but the samples' and the cell types'. @private */
  _everyField({ samples, cellTypes }, inputs) {
    return [...inputs.available('categorical_obs'), ...inputs.available('continuous_obs')]
      .filter(field => isColumn(field) && field.key !== samples && field.key !== cellTypes).map(({ key }) => key);
  }

  async _runAnalysisImpl(options, requestId, job, cells) {
    const signal = job.signal;
    const { sample, inputs } = cells;
    const read = key => inputs.field(key, { signal });
    const [samples, types] = await Promise.all([read(options.samples), options.cellTypes === '' ? null : read(options.cellTypes)]);
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const pointCount = this.dataLayer.state.pointCount;
    const scope = cellScope(options.cells, cells, pointCount);
    const every = cellsWithin(Uint32Array.from({ length: pointCount }, (_, cell) => cell), scope);
    const readsGenes = this._readsGenes();
    const matrix = readsGenes ? this._matrixOf(options) : null;
    const counts = matrix !== null && this.dataLayer.matrixHoldsCounts(matrix);
    const full = await mapSamples({ dataLayer: this.dataLayer, computeManager: getComputeManager() }, {
      samples: samplesOf(options.samples, samples),
      cells: sample === null ? every : sample.cells(every),
      types: types === null ? null : typesOf(options.cellTypes, types, scope),
      fields: { names: options.fields ?? this._everyField(options, inputs), asked: options.fields !== null },
      readField: async name => {
        const field = await read(name);
        return field.kind === 'category'
          ? { name, codes: field.codes, missingCode: missingCategoryCode(field.codes), categories: field.categories.map(categoryDisplayName), colors: field.categories.map((_, code) => field.categoryCss(code)) }
          : { name, values: field.values };
      },
      matrix,
      cellTotals: counts ? await this.dataLayer.storedCellTotals({ matrix, signal }) : null,
      minCellsPerSample: options.minCellsPerSample,
      genesTaken: options.topGenes,
      components: options.components,
      job,
      isCurrent: () => this._isCurrentAnalysisRequest(requestId),
      registerInvalidationCleanup: cleanup => this._registerAnalysisInvalidationCleanup(requestId, cleanup),
    });
    return full === null || !this._isCurrentAnalysisRequest(requestId) ? null : this._buildResult(full);
  }

  // ===========================================================================
  // What is shown of a result
  // ===========================================================================

  /** The map shown, its rows and what colors it. @private */
  _read(full) {
    const map = mapShown(full, this._shown.group);
    const rows = rowsOf(full, map);
    return { map, rows, color: colorShown(rows, this._shown.color) };
  }

  /** The result with its maps in the order the legend lists their cell types now; the shares' follows them. @private */
  _listed(full) {
    return { ...full, maps: this.dataLayer.placesOf(full.summary.types, full.maps.map(({ name }) => name)).map(place => full.maps[place]) };
  }

  /** @private */
  _buildResult(full) {
    const { map, rows, color } = this._read(full);
    return {
      type: 'samples', full, geneSample: full.summary.expression?.geneSample ?? null, plotType: 'samples-map', options: {}, data: samplesFigure(full, map, { rows, color, listed: categories => this.dataLayer.placesOf(color.name, categories), colored: (categories, colors) => this.dataLayer.colorsOf(color.name, categories, colors) }),
      title: 'Samples', subtitle: map.of === 'shares' ? `${full.samples.field} by their shares of ${full.summary.types}` : full.summary.types === null ? full.samples.field : `${full.samples.field}, in ${map.name}`,
    };
  }

  /** The name of a file of every map, whichever is shown. @private */
  _fileNameOfAll(full, part = null) {
    const { samples, summary } = full;
    return this._fileNameOf({ ...this._lastResult, subtitle: summary.types === null ? samples.field : `${samples.field}, in each ${summary.types}` }, part);
  }

  /** @override */
  _resultHeldAt() {
    return 'full';
  }

  /** The map shown and the field that colors it are shown still. @override */
  _followInView(before, after) {
    const called = (key, name) => {
      const at = before[key].findIndex(each => each.name === name);
      return at < 0 ? name : after[key][at].name;
    };
    this._shown = { group: called('maps', this._shown.group), color: called('fields', this._shown.color) };
  }

  /** @override */
  colorsDrawn() {
    const color = this._lastResult?.data.color ?? null;
    return color === null || color.values !== null ? [] : [{ field: color.field, names: color.categories }];
  }

  /** @override */
  _rebuildForDisplay() {
    const full = this._lastResult?.full;
    return full ? this._buildResult(full) : null;
  }

  /** The panel's figure: the samples and what explains them; the names of the colors are in the dots' hover. @override */
  _previewOptions(_result, options) {
    return { view: 'all', names: 'far', ...options, legendPosition: 'none', glance: true };
  }

  async _showResult(result, requestId) {
    // The plot's place first: made anew, it empties what the result stands in.
    this._previewHostFor(this._plotContainerIdBase);
    this._offerViews(result.full);
    const rendered = await this._renderPreviewPlot({ result, requestId, containerId: this._plotContainerIdBase, expandable: true });
    if (rendered === null || !this._isCurrentAnalysisRequest(requestId)) return rendered;
    this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /** The selects over the plot: which map, and what colors it. @private */
  _offerViews(full) {
    const kept = this._pickers;
    let pickers = kept?.full === full && kept.rows.every(row => row.isConnected) ? kept : null;
    const { map, rows, color } = this._read(full);
    const drawn = mapsDrawn(this._listed(full));
    if (pickers === null) {
      kept?.rows.forEach(row => row.remove());
      const show = createSelect({ name: 'samples-map', options: [], onChange: value => this._choose({ group: value }) });
      const colors = createSelect({ name: 'samples-color', options: [], onChange: value => this._choose({ color: value }) });
      show.setAttribute('aria-label', 'Map shown');
      colors.setAttribute('aria-label', 'Field that colors the samples');
      const both = [createField({ label: 'Show', control: show }), createField({ label: 'Color', control: colors })];
      both[0].hidden = drawn.length < 2;
      this._resultContainer.prepend(...both);
      pickers = { full, rows: both, show, colors };
      this._pickers = pickers;
    }
    pickers.show.replaceChildren(...drawn.map(({ name }) => new Option(name, name)));
    // Each map has its own order of the fields, the one that explains most first.
    pickers.colors.replaceChildren(...rows.map(({ name }) => new Option(name, name)));
    pickers.show.value = map.name;
    pickers.colors.value = color?.name ?? '';
  }

  /** Show another map, or color it by another field, as a person chose it: a step. @private */
  _choose(view) {
    this._recordPersonChange('view', { view });
    this._followView(view);
  }

  /** @private */
  _followView(view) {
    this._shown = { ...this._shown, ...view };
    if (this._lastResult?.full) this._trackInteractiveTask(this._redrawForDisplay(), `${this._getTitle()} display`);
  }

  /** @override */
  _resultSay({ full }) {
    const { map, rows } = this._read(full);
    return {
      text: lineOf(full, map, rows),
      facts: [{ label: 'Map', value: methodOf(full, map) }, ...factsOf(full, map, rows)],
      actions: this._offers(rows),
    };
  }

  /** A field that explains the samples is one press from being taken out of a comparison. @private */
  _offers(rows) {
    return explainers(rows).filter(({ row }) => row.field !== null).map(({ row }) => ({
      label: `Adjust for ${row.name}`, onClick: () => this._trackInteractiveTask(this._adjustFor(row.name), 'Differential expression'),
    }));
  }

  /**
   * Open Differential expression with these samples as its replicates and a
   * field taken out as a term of its model; whatever else is set there stays as it is.
   * @private
   */
  async _adjustFor(field) {
    const samples = this._lastResult?.full?.samples.field;
    const { replicates, adjustFor } = this.comparisonModule.getUI('differential')?.getOptions?.() ?? {};
    const others = replicates === samples ? adjustFor ?? [] : [];
    await this.comparisonModule.openAnalysis('differential', { set: { replicates: samples, adjustFor: [...new Set([...others, field])] } });
  }

  _getOutcome(result = this._lastResult) {
    const full = result?.full;
    if (!full) return null;
    const { map, rows } = this._read(full);
    return { line: lineOf(full, map, rows) };
  }

  // ===========================================================================
  // Expanded view
  // ===========================================================================

  _renderModalStats(container) {
    const full = this._lastResult?.full;
    if (!full) return container.replaceChildren();
    const { map, rows } = this._read(full);
    const save = (label, title, part, csv) => ({
      label, title, format: 'CSV', write: () => {
        downloadCSV(csv(), this._fileNameOfAll(full, part));
        return [];
      },
    });
    container.replaceChildren(
      createFactList([
        { label: 'Samples', value: `${formatCount(map.samples.length)} of ${formatCount(full.samples.names.length)}` },
        { label: 'Components', value: [...map.share].map((share, at) => `${at + 1}: ${percent(share)}`).join(', ') },
        ...factsOf(full, map, rows, names => names.join(', ')).map(({ label, value }) => ({ label, value })),
        { label: 'Made of', value: methodOf(full, map) },
      ]),
      ...this._offers(rows).map(({ label, onClick }) => createButton({ label, variant: 'quiet', title: 'Open Differential expression with these samples and this field taken out', onClick })),
      this._fileRow([
        save('Explained CSV', 'How much of each component every field explains, of every map', 'explained', () => explainedCSV(this._listed(full))),
        save('Weights CSV', 'How much of each component every gene (or cell type) is, of every map', 'weights', () => weightsCSV(this._listed(full))),
      ]).root,
    );
    return undefined;
  }

  /** Every map in a row: which cell types a field tells apart most. */
  _renderModalAnnotations(container) {
    const full = this._lastResult?.full;
    if (!full) return container.replaceChildren();
    const rows = this._listed(full).maps.map(map => (map.refusal === null ? { ...mapSaid(full, map), refused: null } : { name: map.name, samples: NaN, share: NaN, explainedBy: null, told: NaN, far: [], refused: { few: whyNone(map), whole: refusalSentence(map.refusal.code, map.refusal.facts) } }));
    container.replaceChildren(createResultTable({
      label: 'Maps',
      columns: [
        { key: 'name', title: full.summary.types ?? 'Map', words: row => row.name, cell: row => this._mapCell(row) },
        { key: 'by', title: 'Explained by', hint: 'The field that tells most of component 1', words: row => row.explainedBy ?? NO_VALUE },
        { key: 'told', title: 'How much', hint: 'How much of component 1 that field tells (adjusted R²)', number: row => row.told, text: percent },
        { key: 'far', title: 'Far', words: row => (row.far.length === 0 ? NO_VALUE : row.far.join(', ')) },
        { key: 'share', title: 'Component 1', hint: 'The share of the variance between the samples along it', number: row => row.share, text: percent },
        { key: 'samples', title: 'Samples', number: row => row.samples, text: (_, row) => row.samplesSaid },
      ],
      rows,
    }).element);
    return undefined;
  }

  /** A map by its name, which shows it; one there is none of, with why. @private */
  _mapCell({ name, refused }) {
    if (refused === null) {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'analysis-gene-link';
      open.textContent = name;
      open.title = `Show the map of ${name}`;
      open.addEventListener('click', () => this._choose({ group: name }));
      return open;
    }
    const said = document.createElement('span');
    const why = document.createElement('span');
    why.className = 'data-table-why';
    why.textContent = refused.few;
    why.title = refused.whole;
    said.append(name, why);
    return said;
  }

  /** Every map's samples: where each lies, with its fields. */
  tableFile() {
    const full = this._lastResult?.full;
    return full ? { name: this._fileNameOfAll(full), csv: samplesCSV(this._listed(full)) } : null;
  }

  // ===========================================================================
  // Sessions and what an agent reads
  // ===========================================================================

  /** The fields of the shown map, by how much they explain, a column a component. @override */
  _resultTable(result, top) {
    const { full } = result;
    const { map, rows } = this._read(full);
    return {
      columns: ['field', ...Array.from({ length: map.count }, (_, c) => `component_${c + 1}`)],
      rows: rows.slice(0, top).map(({ title, told }) => [title, ...told.map(finiteOrNull)]),
      total: rows.length,
      about: {
        samples: full.samples.field, cell_types: full.summary.types ?? undefined, samples_tested: map.samples.length,
        ...(map.unread.length === 0 ? {} : { samples_not_read: map.unread }),
        map: map.name, maps: this._listed(full).maps.map(map => (map.refusal === null ? map.name : `${map.name} (none: ${whyNone(map)})`)),
        method: methodOf(full, map), variance: [...map.share],
        far_samples: farSamples(full, map),
        go_together: goTogether(rows, map).map(({ one, other, share }) => ({ fields: [one.name, other.name], share })),
        notes: factsOf(full, map, rows).filter(({ tone }) => tone === null).map(({ label, value }) => `${label}: ${value}`),
        rows: 'a field a row, the one that explains most first, molecules and cells last: how much of each component it tells (adjusted R², 0 to 1); another map: analysis.view.set with group, then this read again; where each sample lies: the CSV',
      },
    };
  }

  /** @override */
  _runWords({ full }) {
    const { summary } = full;
    return [
      samplesWords(full), summary.types === null ? 'every cell as one' : `within each of ${formatCountOf(full.types.length, 'category', 'categories')} of ${PLAIN_QUOTE(summary.types)}, and by their shares`,
      ...(summary.expression === null ? [] : [`${summary.expression.matrixLabel}, ${formatCountOf(summary.genesTaken, 'most variable gene')}`]),
      ...(mapsUnreadWords(full) === '' ? [] : [mapsUnreadWords(full)]),
    ].join('; ');
  }

  /** @override */
  _keptParts() {
    return ['full'];
  }

  _exportResult() {
    const full = this._lastResult?.full;
    return full ? createResultEnvelope('samples', { ...full, metadata: {} }) : null;
  }

  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    await this._restoreAnalysisResult(this._buildResult(restoredResultPayload(envelope, 'samples')), envelope.provenance);
  }

  /** @override */
  _exportViewState() {
    return { ...this._shown };
  }

  /** @override */
  _importViewState(view) {
    if (Object.keys(view).sort().join() !== 'color,group' || Object.values(view).some(name => name !== null && typeof name !== 'string')) {
      throw new TypeError('A Samples view must hold exactly its group and its color, each a name or null');
    }
    this._shown = { group: view.group, color: view.color };
  }

  /** @override */
  _viewParams() {
    return { ...this._shown };
  }

  /** @override */
  _prepareViewParams(rest) {
    this._refuseOtherViews(rest, ['group', 'color']);
    const full = this._lastResult?.full ?? null;
    const names = this._resultInputs?.provenance?.names;
    const asked = { ...rest };
    if (full !== null && typeof asked.group === 'string') asked.group = nameInResult(names, full.summary.types, full.maps.map(({ name }) => name), asked.group);
    if (full !== null && typeof asked.color === 'string') asked.color = fieldInResult(names, full.fields.map(({ name }) => name), asked.color);
    const next = { ...this._shown, ...asked };
    if (next.group === this._shown.group && next.color === this._shown.color) return () => false;
    if (full === null) throw namedError(RangeError, 'analysis-no-result', 'Samples has no result: run it, then name the map to show, or the field to color it by.');
    const map = full.maps.find(({ name }) => name === next.group);
    if (next.group !== null && map === undefined) {
      throw namedError(RangeError, 'samples-map-unknown', `There is no map ${quoteName(next.group)} in the Samples result; its maps are ${listNames(full.maps.map(({ name }) => name))}.`,
        this._groupMissing(next.group, GROUPS_LISTED_BY.samples.group));
    }
    if (map !== undefined && map.refusal !== null) throw namedError(RangeError, 'samples-map-none', `${quoteName(map.name)} has no map. ${refusalSentence(map.refusal.code, map.refusal.facts)}`);
    const rows = rowsOf(full, mapShown(full, next.group));
    if (next.color !== null && !rows.some(({ name }) => name === next.color)) {
      throw namedError(RangeError, 'samples-color-unknown', `There is no field ${quoteName(next.color)} in the Samples result; its fields are ${listNames(rows.map(({ name }) => name))}.`,
        { kind: 'field', name: next.color, field: null });
    }
    return () => {
      this._followView(asked);
      return true;
    };
  }

}

/** The samples a run compares: a field's categories, by their code, named as shown. */
const samplesOf = (name, { codes, categories }) => ({ name, codes, missingCode: missingCategoryCode(codes), categories: categories.map(categoryDisplayName) });

/** The types with cells in scope, each cell's place among them. */
function typesOf(field, { codes, categories }, scope) {
  const counts = countCategories(codes, categories.length, scope);
  const { groupOfCode, codeOfGroup } = groupsChosen(categories, new Set(categories.filter((_, code) => counts[code] > 0).map(categoryOptionId)));
  return { field, names: codeOfGroup.map(code => categoryDisplayName(categories[code])), codes: groupOfEachCell(codes, groupOfCode, codeOfGroup.length) };
}

/** @param {Object} options */
export function createSamplesUI(options) {
  const ui = new SamplesUI(options);
  ui.init(options.container);
  return ui;
}
