/**
 * Compare results: the comparisons of results the app already has, two of
 * them against each other, a point a gene, or all of them in a heatmap.
 *
 * It reads results the history holds, each by the step that made it
 * (`compare/held-comparisons.js`), never the cells: any Marker genes,
 * Differential expression or Enrichment run on any branch, also one the
 * panel shows no more. A run keeps what it read, so the result stays as it is
 * whatever is run, undone or closed after it. Which comparisons are drawn and
 * how, and what counts as significant, are display options.
 *
 * What it shows is no test. That one list has a gene and the other does not
 * says nothing of a difference between them, which the result says beside
 * the plot, with the way to the test that does.
 *
 * @module analysis-types/compare-results-ui
 */

import { OVER_NOTHING, PAIR_KINDS, comparedPair, cellsShared, madeApart, turnedAround } from '../../compare/compared-pair.js';
import { comparedResults, joinedResults, kindOf } from '../../compare/compared-results.js';
import { comparisonsOf } from '../../compare/comparison.js';
import { comparedHeatmap, heatmapRefusal, inOrder, matrixOf } from '../../compare/compared-heatmap.js';
import { heatmapMethods, heatmapWords } from '../../compare/heatmap-words.js';
import { ClusteringEngine } from '../../genes-panel/clustering-engine.js';
import { residencyBudgetBytes } from '../../../../data/memory-budget.js';
import '../../plots/types/comparison-heatmap.js';
import { differenceAsked } from '../../compare/ask-difference.js';
import { comparedCSVSteps, namedInEach, strongestOfPair } from '../../compare/compare-table.js';
import {
  comparedTitle, kindsWords, namesApart, namesOfPair, noDifferenceWords, pairMethods, pairTitle, pairWords, resultNames, wholeName,
} from '../../compare/compare-words.js';
import { comparisonNamed, readsOthers, resultHeld, resultsIn, withAnother } from '../../compare/held-comparisons.js';
import { COMPARE_DISPLAY_KEYS, COMPARE_OPTIONS } from '../../options/compare-options.js';
import { analysisModeNamed } from '../../options/analysis-modes.js';
import { namesTogether, resultAsNow } from '../../shared/result-names.js';
import { heldNameKey, sameOptionValue } from '../../options/option-schema.js';
import { idNumber } from '../../../history/model.js';
import { finishStepsInSlices } from '../../shared/concurrency-utils.js';
import { createResultEnvelope } from '../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { createGeneIndex, geneIdentities, notebookGeneSets, resolveGenes } from '../../shared/gene-sets.js';
import { parseGeneText } from '../../../../data/gene-sets/gene-set-files.js';
import { runRefusal } from '../../shared/run-refusals.js';
import { formatCount, formatCountOf, formatNames, formatPValue } from '../../../../utils/format-units.js';
import { createButton, createDetailedStatusLine, createFactList } from '../../../ui/components/controls.js';
import { formatDecimal } from '../../../ui/components/display-format.js';
import { createResultTable } from '../../../ui/components/result-table.js';
import { FormBasedAnalysisUI } from './base/form-based-analysis.js';

/** The plot's height in the panel, in px: about as high as the panel is wide, so the two axes are alike. */
const PREVIEW_HEIGHT = 320;

const nameOf = ({ step, analysis, group }) => ({ step, analysis, group });

/** Where a gene is significant, in the table's column of a word or two (`PAIR_KINDS`). */
const WHERE = Object.freeze({ alike: 'Both', opposite: 'Opposite', first: 'First', second: 'Second' });

/** Of a heatmap: of all its comparisons, so no two are asked about. */
const OF_NO_TWO = Object.freeze({ options: null, lacking: 'Draw two against each other to test theirs.' });
const NO_DIFFERENCE_NOTE = 'Significant in one only is not a difference between the two: test it with differential expression, within "against".';

const isHeatmap = result => result?.plotType === 'comparison-heatmap';

export class CompareResultsUI extends FormBasedAnalysisUI {
  constructor(options) {
    super(options);
    this._stopFollowing = this.comparisonModule?.onResultChange?.(ui => {
      if (this._isDestroyed || this._options === null || ui === this) return;
      this._refreshOptionsContext();
      if (this._lastResult !== null) void this._updateStale();
    }) ?? null;
    this._plotContainerIdBase = this._instanceId ? `${this._instanceId}-compare-plot` : 'compare-plot';
  }

  static getRequirements() {
    // Its comparisons are the results' it reads: no pages of its own.
    return { minPages: 0, maxPages: null, description: 'Reads results of Marker genes, Differential expression and Enrichment', geneExpression: true };
  }

  _getTitle() {
    return 'Compare results';
  }

  _getClassName() {
    return 'compare-results';
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return COMPARE_OPTIONS;
  }

  _isDisplayOption(key) {
    return COMPARE_DISPLAY_KEYS.includes(key);
  }

  /** The results the history holds, the newest first. @private */
  _held() {
    const history = this.comparisonModule?.history?.() ?? null;
    return history === null ? [] : resultsIn(history, this._pageNames);
  }

  /**
   * The results a run of these options reads: those chosen, else the newest,
   * with the one before it of its kind where it is a single comparison, which
   * alone is compared with nothing.
   * @private
   */
  _read({ results }, held = this._held()) {
    if (results !== null) return results.flatMap(name => held.filter(result => result.step === name.step && result.analysis === name.analysis));
    return held.length === 0 ? [] : withAnother(held, held[0]);
  }

  /** The comparisons the two selects offer: the result's where there is one, else those of the results a run would read. @private */
  _offered(options) {
    const shown = this._lastResult?.compared ?? null;
    return shown !== null && sameOptionValue(this._resultInputs?.options.results ?? null, options.results) ? shown.comparisons : this._read(options).flatMap(({ comparisons }) => comparisons);
  }

  /** The two comparisons drawn: those named, else the first of them and the next. @private */
  _pairOf(comparisons, { first, second }) {
    const named = name => (name === null ? undefined : comparisonNamed(comparisons, name));
    const one = named(first) ?? comparisons.find(comparison => second === null || comparison !== named(second));
    return [one, named(second) ?? comparisons.find(comparison => comparison !== one)];
  }

  _getOptionsContext() {
    const held = this._held();
    const kindOf = name => held.find(result => result.step === name.step && result.analysis === name.analysis)?.of ?? null;
    const chosenKind = ({ results }) => (results === null ? null : results.map(kindOf).find(of => of !== null) ?? null);
    // The expanded view's form holds the display options alone: the results are the analysis's.
    const whole = record => ({ ...this._options, ...record });
    const several = comparisons => new Set(comparisons.map(({ step, analysis }) => `${step} ${analysis}`)).size > 1;
    return {
      heldResultChoices: (_entry, record) => {
        const read = this._read({ results: null }, held);
        const names = resultNames(held);
        const kind = Array.isArray(record.results) && record.results.length > 0 ? chosenKind(record) : null;
        return {
          automatic: read.length === 0 ? 'No result yet' : `Newest: ${read.map(result => names[held.indexOf(result)]).join(' and ')}`,
          reads: read.length === 0 ? null : heldNameKey({ step: read[0].step, analysis: read[0].analysis }),
          choices: held.map((result, at) => ({
            value: heldNameKey({ step: result.step, analysis: result.analysis }), label: names[at],
            ...(kind === null || result.of === kind ? {} : { unusable: result.of === 'sets' ? 'sets are not compared with genes' : 'genes are not compared with sets' }),
          })),
        };
      },
      heldResultRefusal: (name, record) => (kindOf(name) === null ? `the history holds no result of ${analysisModeNamed(name.analysis)?.title ?? name.analysis} made by step ${idNumber(name.step)}`
        : kindOf(name) !== chosenKind(record) ? 'genes are compared with genes, and sets with sets' : null),
      comparisonChoices: (entry, record) => {
        const comparisons = this._offered(whole(record));
        const names = namesApart(comparisons);
        const pair = this._pairOf(comparisons, { ...whole(record), [entry.key]: null });
        const reads = comparisons.indexOf(pair[entry.key === 'first' ? 0 : 1]);
        const headed = several(comparisons);
        // One named as it is called now is the choice of that name.
        const chosen = record[entry.key] === null ? undefined : comparisonNamed(comparisons, record[entry.key]);
        return {
          automatic: reads === -1 ? 'None yet' : names[reads],
          choices: comparisons.map((comparison, at) => ({
            value: heldNameKey(comparison === chosen ? record[entry.key] : nameOf(comparison)), label: names[at], ...(headed ? { group: `${comparison.run}, step ${idNumber(comparison.step)}` } : {}),
          })),
        };
      },
      comparisonRefusal: (name, record) => (comparisonNamed(this._offered(whole(record)), name) !== undefined ? null : 'it is none of the comparisons of these results'),
      heatmapRefusal: record => heatmapRefusal(this._offered(whole(record))),
      ofGenes: record => this._offered(whole(record))[0]?.of !== 'sets',
      // Those of the results compared, whichever matrix they read; before a run, those shown.
      getGenes: () => this._lastResult?.raw.names ?? this.dataLayer.getAvailableVariables('gene_expression').map(({ key }) => key),
      getGeneIdentities: () => geneIdentities(this.dataLayer.state?.varData),
      findGeneNames: (names, options) => this.dataLayer.state.findGeneNamesChoice(names, options),
      getMarkerSets: () => this.comparisonModule.getUIManager().peekUI('genesPanel')?.getMarkerGeneSets() ?? null,
      getNotebookSets: () => notebookGeneSets(this.dataLayer.state),
      // Without a result it is not known: the option stands.
      turns: record => {
        const shown = this._lastResult?.compared ?? null;
        return shown === null || (this._pairOf(shown.comparisons, whole(record))[1]?.directed ?? true);
      },
    };
  }

  _getRunBlocker(options) {
    const read = this._read(options);
    const count = read.reduce((sum, { comparisons }) => sum + comparisons.length, 0);
    if (read.length === 0) return 'No result to compare yet. Run Marker genes, Differential expression or Enrichment first.';
    return count < 2 ? 'Only one comparison so far. Run another one to compare it with, or choose more results.' : null;
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  /** Of the code each result it reads is of. @override */
  _arraysRead(options) {
    return [...new Set(this._read(options).map(({ code }) => code))].map(code => ({ key: null, name: null, result: null, made: true, digest: null, code }));
  }

  /** The results it reads are those of its press, whatever runs meanwhile. @override */
  _inputsHeld(options, signal) {
    return { ...super._inputsHeld(options, signal), results: this._read(options) };
  }

  async _runAnalysisImpl(options, requestId, job, cells) {
    const history = this.comparisonModule?.history?.() ?? null;
    const read = cells.inputs.results;
    const count = read.reduce((sum, { comparisons }) => sum + comparisons.length, 0);
    if (history === null || count < 2) throw runRefusal('compare-too-few', { count });
    job.step('Reading the results');
    const of = kindOf(read);
    const found = [];
    for (const [at, held] of read.entries()) {
      job.items(at, read.length, 'results');
      found.push(await resultHeld(history, held, this._pageNames));
      if (!this._isCurrentAnalysisRequest(requestId)) return null;
    }
    job.step('Matching genes');
    const matrixOf = ({ provenance }) => provenance.options.matrix ?? 'mapped';
    const identities = new Map();
    if (of === 'genes') for (const matrix of new Set(found.map(matrixOf))) identities.set(matrix, await this._identitiesOf(matrix));
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    return this._resultOf(joinedResults(of, found, result => (of === 'sets' ? name => name : identities.get(matrixOf(result)).idOf)), options);
  }

  /** How the genes of a matrix a result read are identified: of one that is not there now, by their names. @private */
  async _identitiesOf(matrix) {
    try {
      return await this.dataLayer.getGeneIdentities(matrix);
    } catch {
      return geneIdentities(null);
    }
  }

  /** The two comparisons drawn of a result, as the display options say, and what they say of each other. @private */
  _drawn(raw, compared, options) {
    const [first, asked] = this._pairOf(compared.comparisons, options);
    const second = options.turnSecond && asked.directed ? turnedAround(asked) : asked;
    const runs = [first, second].map(({ step, analysis }) => raw.sources.find(source => source.step === step && source.analysis === analysis));
    return {
      first, second, pair: comparedPair(compared, first, second, options), apart: madeApart(first, second), cells: cellsShared(first, second), difference: differenceAsked(first, second, runs),
    };
  }

  /** The result as it is shown, by the display options now. @private */
  async _resultOf(raw, options = this._requireOptions()) {
    const compared = comparedResults(raw, comparisonsOf);
    return options.draw === 'heatmap' ? this._heatmapResult(raw, compared, options) : this._pairResult(raw, compared, options);
  }

  /** Every comparison of the results, a column each. @private */
  async _heatmapResult(raw, compared, options) {
    const { top, maxAdjP, minChange, rowOrder, colorLimit } = options;
    const refused = heatmapRefusal(compared.comparisons);
    if (refused !== null) throw runRefusal('compare-many-numbers', { refused });
    const chosen = this._genesChosen(raw, options);
    let heatmap = comparedHeatmap(compared, { places: chosen?.places ?? null, top, maxAdjP, minChange, order: rowOrder, limit: colorLimit });
    let { comparisons } = compared;
    let trees = { rows: null, columns: null };
    if (rowOrder === 'tree' && heatmap.places.length > 0) {
      const { rowOrder: rows, colOrder: columns, rowDendrogram, colDendrogram } = await new ClusteringEngine().clusterMatrix({
        matrix: matrixOf(heatmap), clusterGenes: true, clusterGroups: true, distance: 'euclidean', linkage: 'average', memoryBudgetBytes: Math.max(1, Math.floor(residencyBudgetBytes('analysis'))),
      });
      heatmap = inOrder(heatmap, rows, columns);
      comparisons = columns.map(at => comparisons[at]);
      const treeOf = (root, order) => (root === null ? null : { root, order });
      trees = { rows: treeOf(rowDendrogram, rows), columns: treeOf(colDendrogram, columns) };
    }
    const names = heatmap.places.map(place => raw.names[place]);
    // Two genes may have one name, and an axis has one place for a name.
    const isTwice = new Set(names.filter((name, at) => names.indexOf(name) !== at));
    const { measure } = comparisons[0];
    const isSets = raw.of === 'sets';
    const drawn = { heatmap, comparisons, chosen };
    return {
      type: 'compare', plotType: 'comparison-heatmap', raw, compared, drawn, options: {},
      data: {
        heatmap, rows: names.map((name, at) => (isTwice.has(name) ? `${name} (${raw.ids?.[heatmap.places[at]] ?? at + 1})` : name)), columns: namesApart(comparisons),
        emptyText: chosen === null ? `No ${isSets ? 'set' : 'gene'} is significant in any of them` : 'None of these genes is in the results',
        axis: measure.axis, short: measure.short, trees, breaks: heatmap.order === 'shared' ? heatmap.shared.flatMap((count, at) => (at > 0 && count !== heatmap.shared[at - 1] ? [at] : [])) : [],
      },
      geneSample: null, title: this._getTitle(), subtitle: comparedTitle(compared),
    };
  }

  /**
   * The genes chosen for the heatmap, by their places among the results', and
   * those no result has; null: none chosen. Two results may call two genes by
   * one name: each is a row.
   * @private
   */
  _genesChosen(raw, { geneSets }) {
    const sets = geneSets.filter(set => set.genes.length > 0);
    if (sets.length === 0 || raw.of === 'sets') return null;
    const { names, unmatched, ambiguous } = this._namesIn(raw, [...new Set(sets.flatMap(set => set.genes))]);
    const placesOf = new Map(names.map(name => [name, []]));
    raw.names.forEach((name, place) => placesOf.get(name)?.push(place));
    return { name: formatNames(sets.map(set => set.name)), places: names.flatMap(name => placesOf.get(name)), absent: [...unmatched, ...ambiguous.map(({ requested }) => requested)] };
  }

  /** Two of the comparisons, against each other. @private */
  _pairResult(raw, compared, options) {
    const drawn = this._drawn(raw, compared, options);
    const { first, second, pair } = drawn;
    const { asked, absent } = this._genesNamed(raw, pair, options);
    const strongest = strongestOfPair(pair).filter(at => !asked.includes(at)).slice(0, options.labels);
    const names = namesOfPair(first, second);
    return {
      type: 'compare', plotType: 'comparison-pair', raw, compared, drawn, options: {},
      data: {
        pair, names, axes: { x: first.measure.axis, y: second.measure.axis }, short: { x: first.measure.short, y: second.measure.short },
        sameNumber: first.measure.id === second.measure.id, named: [...asked, ...strongest], absent, limit: options.changeLimit,
        farthest: [first, second].map(({ measure }) => (measure.low === 'far' ? OVER_NOTHING : Infinity)),
      },
      geneSample: null, title: this._getTitle(), subtitle: pairTitle(first, second),
    };
  }

  /** The genes a person names, as points of the pair, and those that are none of its points. @private */
  _genesNamed(raw, pair, { labelGenes }) {
    const typed = parseGeneText(labelGenes);
    if (typed.length === 0) return { asked: [], absent: [] };
    const pointOf = new Map(pair.places.map((place, at) => [place, at]));
    const { names, unmatched, ambiguous } = this._namesIn(raw, typed);
    const points = names.map(name => ({ name, at: pointOf.get(raw.names.indexOf(name)) }));
    return {
      asked: points.flatMap(({ at }) => (at === undefined ? [] : [at])),
      absent: [...points.filter(({ at }) => at === undefined).map(({ name }) => name), ...unmatched, ...ambiguous.map(({ requested }) => requested)],
    };
  }

  /** The genes, or sets, asked for as the result calls them, found by any name a gene has. @private */
  _namesIn(raw, asked) {
    const known = new Set(raw.names);
    if (raw.of === 'sets') return { names: asked.filter(name => known.has(name)), unmatched: asked.filter(name => !known.has(name)), ambiguous: [] };
    const { resolved, unmatched, ambiguous, shared } = resolveGenes(asked, createGeneIndex(raw.names, geneIdentities(this.dataLayer.state?.varData)));
    return { names: [...new Set([...resolved, ...shared.flatMap(({ genes }) => genes)])], unmatched, ambiguous };
  }

  /** What the runs it read called what was renamed since stands in its provenance too. @override */
  _nameArraysMade(provenance, readFrom, options) {
    super._nameArraysMade(provenance, readFrom, options);
    Object.assign(provenance, this._namesOfRuns());
  }

  /** @private */
  _namesOfRuns() {
    return namesTogether(this._lastResult.raw.sources.map(({ provenance }) => provenance.names));
  }

  /** Each result it read says the names of now, and so does what that was computed on. @override */
  _followInResult(renamed, groupsOf) {
    if (this._resultInputs.provenance === null) return super._followInResult(renamed, groupsOf);
    super._followInResult(renamed, groupsOf);
    const { raw } = this._lastResult;
    const sources = raw.sources.map(source => resultAsNow(analysisModeNamed(source.analysis).options, source, renamed));
    this._holdReworded('raw', { ...raw, sources });
    const { names: _before, ...provenance } = this._resultInputs.provenance;
    this._resultInputs = { ...this._resultInputs, provenance: { ...provenance, ...this._namesOfRuns() } };
    return sources.some((source, at) => source.result !== raw.sources[at].result);
  }

  _rebuildForDisplay(options) {
    const raw = this._lastResult?.raw;
    return raw === undefined ? null : this._resultOf(raw, options);
  }

  // ===========================================================================
  // Standing
  // ===========================================================================

  /**
   * What changed under it: which results a run would read, and, the ones it
   * read being kept as they were, what each was computed on, held against the
   * page by the analysis that made it.
   * @override
   */
  async getChanges(how) {
    const raw = this._lastResult?.raw ?? null;
    if (raw === null) return super.getChanges(how);
    const options = this._requireOptions();
    const others = readsOthers(raw.sources, options.results, this._read(options));
    const said = others === null ? [] : [others];
    for (const { step, analysis, provenance } of raw.sources) {
      const mode = analysisModeNamed(analysis);
      const ui = this.comparisonModule?.getUI?.(mode.id) ?? null;
      const changes = ui?.changesSince === undefined ? [] : await ui.changesSince(provenance, how);
      if (changes.length > 0) said.push(`${mode.title} of step ${idNumber(step)} is out of date: ${changes[0]}`);
    }
    return said;
  }

  // ===========================================================================
  // Result
  // ===========================================================================

  async _showResult(result, requestId) {
    const rendered = await this._renderPreviewPlot({ result, requestId, containerId: this._plotContainerIdBase, expandable: true, height: PREVIEW_HEIGHT });
    if (rendered === null || !this._isCurrentAnalysisRequest(requestId)) return rendered;
    this._showResultSummary(this._resultSay(result));
    this._showBelow(result);
    return rendered;
  }

  /** Under the plot: what it is no test of, and the way to the test, which a press opens filled in. @private */
  _showBelow(result) {
    const { compared, drawn: { difference = OF_NO_TWO } } = result;
    if (this._below?.root.parentElement !== this._resultContainer) {
      const line = createDetailedStatusLine({ tip: 'compare-no-test', label: 'About lists and differences' });
      const test = createButton({ label: 'Test the difference', onClick: () => this._testDifference() });
      this._below = { root: line.root, line, test };
      this._resultContainer.querySelector('.analysis-actions').append(test);
      this._resultContainer.append(line.root);
    }
    const { text, detail } = noDifferenceWords(compared, difference);
    this._below.line.set(text, detail);
    this._below.test.hidden = difference.options === null;
  }

  /** @private */
  _testDifference() {
    const { options } = this._lastResult.drawn.difference;
    this._trackInteractiveTask(this.comparisonModule.openAnalysis('differential', { options }), 'Differential expression');
  }

  _getOutcome(result = this._lastResult) {
    return result?.raw ? { line: this._resultSay(result).text } : null;
  }

  /** What the picture says in words (`pairWords`, `heatmapWords`). @private */
  _resultSay(result, options = this._requireOptions()) {
    return isHeatmap(result) ? heatmapWords(result.compared, result.drawn, options) : pairWords(result.compared, result.drawn);
  }

  _renderModalStats(container) {
    const result = this._viewedResult();
    if (result === null) {
      container.replaceChildren();
      return;
    }
    const { facts, text } = this._resultSay(result);
    container.replaceChildren(createFactList([{ label: isHeatmap(result) ? 'Drawn' : 'Alike', value: text }, ...facts]));
  }

  /** The genes significant in either, a row each, as the picture names them. @override */
  _renderModalAnnotations(container) {
    const result = this._viewedResult();
    if (result === null) {
      container.replaceChildren();
      return;
    }
    if (isHeatmap(result)) {
      container.replaceChildren(this._heatmapTable(result));
      return;
    }
    const { raw, drawn: { first, second, pair } } = result;
    const names = namesOfPair(first, second);
    const isSets = raw.of === 'sets';
    const change = (key, title, values, of) => ({ key, title, hint: `${of.axis}, ${key === 'first' ? names.first : names.second}`, number: at => values[at], text: value => formatDecimal(value, 2) });
    const adjusted = (key, values, name) => ({ key, title: 'Adj. p', hint: `Adjusted p, ${name}`, number: at => values[at], text: formatPValue, ascending: true });
    container.replaceChildren(createResultTable({
      label: `Significant ${isSets ? 'sets' : 'genes'}`,
      columns: [
        { key: 'name', title: isSets ? 'Set' : 'Gene', words: at => pair.names[at], ...(isSets ? {} : { cell: at => this._createGeneButton(pair.names[at]) }) },
        { key: 'where', title: 'Sig. in', hint: 'The comparisons it is significant in; opposite: in both, in opposite directions', words: at => WHERE[PAIR_KINDS[pair.kind[at]]] },
        change('first', 'First', pair.x, first.measure), adjusted('firstAdjusted', pair.adjustedX, names.first),
        change('second', 'Second', pair.y, second.measure), adjusted('secondAdjusted', pair.adjustedY, names.second),
      ],
      rows: strongestOfPair(pair),
      empty: `No ${isSets ? 'set' : 'gene'} is significant in either.`,
    }).element);
  }

  /** The rows of the heatmap, each with the comparison it changes most in, of those it is significant in where there is one. @private */
  _heatmapTable({ raw, data: { rows, columns }, drawn: { heatmap } }) {
    const isSets = raw.of === 'sets';
    const { places, change, adjustedP, shared } = heatmap;
    const { maxAdjP } = this._requireOptions();
    const most = change.map((row, r) => {
      const tested = [...row.keys()].filter(c => !Number.isNaN(row[c]));
      const significant = tested.filter(c => adjustedP[r][c] <= maxAdjP);
      return (significant.length > 0 ? significant : tested).reduce((best, c) => (best === -1 || Math.abs(row[c]) > Math.abs(row[best]) ? c : best), -1);
    });
    const at = (numbers, r) => (most[r] === -1 ? NaN : numbers[r][most[r]]);
    return createResultTable({
      label: isSets ? 'Sets drawn' : 'Genes drawn',
      columns: [
        { key: 'name', title: isSets ? 'Set' : 'Gene', words: r => rows[r], ...(isSets ? {} : { cell: r => this._createGeneButton(raw.names[places[r]]) }) },
        { key: 'shared', title: 'Sig. in', hint: `How many of the ${columns.length} comparisons it is significant in`, number: r => shared[r], text: formatCount },
        { key: 'largest', title: 'Largest in', hint: 'The comparison it changes most in', words: r => columns[most[r]] ?? 'Not tested' },
        { key: 'change', title: 'Change', hint: 'In that comparison', number: r => at(change, r), text: value => formatDecimal(value, 2) },
        { key: 'adjusted', title: 'Adj. p', hint: 'In that comparison', number: r => at(adjustedP, r), text: formatPValue, ascending: true },
      ],
      rows: rows.map((_, r) => r),
      empty: `No ${isSets ? 'set' : 'gene'} is significant in any of them.`,
    }).element;
  }

  // ===========================================================================
  // Table, sessions, agents
  // ===========================================================================

  /** Every gene of the results compared, a row each, in every comparison. @override */
  async tableFile() {
    const compared = this._lastResult?.compared;
    // Every comparison is in it, whichever two are drawn.
    return compared ? { name: this._fileNameOf({ ...this._lastResult, subtitle: comparedTitle(compared) }), csv: await finishStepsInSlices(comparedCSVSteps(compared)) } : null;
  }

  /** @override */
  _runWords(result) {
    return (isHeatmap(result) ? heatmapMethods : pairMethods)(result.compared, result.drawn, this._requireOptions());
  }

  /** @private */
  _resultAbout(result, rows) {
    const { compared, drawn: { first, second, pair } } = result;
    if (isHeatmap(result)) {
      return {
        compared: comparedTitle(compared), change: result.data.axis, notes: this._resultSay(result).facts.filter(({ tone }) => tone === null).map(({ label, value }) => `${label}: ${value}`),
        note: NO_DIFFERENCE_NOTE, rows,
      };
    }
    const names = namesOfPair(first, second);
    return {
      compared: comparedTitle(compared), first: wholeName(first), second: wholeName(second), up: { first: first.up, second: second.up },
      change: { first: first.measure.axis, second: second.measure.axis },
      spearman: Number.isNaN(pair.correlation) ? null : pair.correlation, tested_in_both: pair.names.length, kinds: kindsWords(pair, names),
      note: NO_DIFFERENCE_NOTE, rows,
    };
  }

  /** The genes the picture names first, with their change in both. @override */
  _resultTable(result, top) {
    if (isHeatmap(result)) {
      // A row a gene and comparison, whole genes: as many as the rows asked for hold, one at least.
      const { places } = result.drawn.heatmap;
      const shown = places.slice(0, Math.max(1, Math.floor(top / result.data.columns.length)));
      const { columns, rows } = namedInEach(result.compared, shown.map(place => result.raw.names[place]));
      return { columns, rows, total: places.length * result.data.columns.length, about: this._resultAbout(result, `the first ${formatCountOf(shown.length, 'row')} of the heatmap, each in every comparison`) };
    }
    const { pair } = result.drawn;
    const places = strongestOfPair(pair).slice(0, top);
    return {
      columns: [result.raw.of === 'sets' ? 'set' : 'gene', 'first_change', 'first_adjusted_p', 'second_change', 'second_adjusted_p'],
      rows: places.map(at => [pair.names[at], pair.x[at], pair.adjustedX[at], pair.y[at], pair.adjustedY[at]]),
      total: pair.names.length,
      about: this._resultAbout(result, `the ${formatCountOf(places.length, 'point')} that stand out most: significant in both first, then in one`),
    };
  }

  /** @override */
  async placeNames(asked) {
    const raw = this._lastResult?.raw ?? null;
    return raw === null ? { names: [], unmatched: [], ambiguous: [] } : this._namesIn(raw, asked);
  }

  /** Named genes in every comparison of the results. @override */
  _namedTable(result, names) {
    const { columns, rows } = namedInEach(result.compared, names);
    return { columns, rows, total: rows.length, about: this._resultAbout(result, 'each one named, in every comparison; one with not_tested_because has no test there') };
  }

  _exportResult() {
    const raw = this._lastResult?.raw;
    return raw ? createResultEnvelope('compare', raw) : null;
  }

  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    await this._restoreAnalysisResult(await this._resultOf(restoredResultPayload(envelope, 'compare')), envelope.provenance);
  }

  destroy() {
    this._stopFollowing?.();
    this._stopFollowing = null;
    return super.destroy();
  }
}

/**
 * @param {Object} options
 * @returns {CompareResultsUI}
 */
export function createCompareResultsUI(options) {
  const ui = new CompareResultsUI(options);
  ui.init(options.container);
  return ui;
}
