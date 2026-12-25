/**
 * Enrichment: which gene sets, or which pathways and regulators, a Marker
 * genes or a Differential expression result, or a table of gene programs,
 * points to.
 *
 * It reads what that result says of every gene it tested, never the cells
 * (`enrichment/enrichment-source.js`), as the panel holds it: a run makes the
 * result first where it has none that is up to date (`analysis-modes.js`
 * `takes`), and this result is out of date once that one says other numbers.
 * Gene programs are Compute's (`compute/program-reads.js`): they take
 * minutes, so a run does not find them, and while there are none the line
 * over Run says so, with the way to them beside it.
 *
 * A ranking's result is on screen after its first draws, and its smallest
 * p-values are written into it as they come, in the rows and dots as they
 * stand (`_showProvisional`); it is published when all of them have.
 *
 * The expanded view shows the sets of a group with their numbers
 * (`ui/components/enrichment-sets.js`) and, of a set chosen there or by its
 * mark in a plot, its genes and the running score.
 *
 * @module analysis-types/enrichment-ui
 */

import { PROGRAMS_METHOD } from '../../../compute/program-reads.js';
import { methodOf } from '../../../compute/methods/index.js';
import { copyText } from '../../../utils/clipboard.js';
import { geneIdentities } from '../../shared/gene-sets.js';
import { completeLibraryOptions, organismOfDataset } from '../../shared/library-options.js';
import { createFrameThrottle, finishStepsInSlices } from '../../shared/concurrency-utils.js';
import { createResultEnvelope, requireDatasetGenes } from '../../shared/analysis-result-session.js';
import { refusedAsSet, runRefusal } from '../../shared/run-refusals.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { cellsOfOpen, cellsShown } from '../../shared/cells-taken.js';
import { analysisWorkerCount } from '../../shared/performance-config.js';
import { columnInResult } from '../../shared/result-names.js';
import { TASKS_PER_WORKER } from '../../shared/run-tuner.js';
import { analysisModeNamed } from '../../options/analysis-modes.js';
import { ENRICHMENT_DISPLAY_KEYS, ENRICHMENT_OPTIONS, enrichmentReadsPrograms, enrichmentTakes } from '../../options/enrichment-options.js';
import { groupsReadBy } from '../../options/analysis-views.js';
import { testedAgainst } from '../../enrichment/enrichment-library.js';
import { enrichmentInputs, enrichmentMs, noteEnrichmentMs, runEnrichment } from '../../enrichment/enrichment-run.js';
import { enrichmentColumns, enrichmentSourceOf, listFiltersOf, programColumnNamed, resultKey } from '../../enrichment/enrichment-source.js';
import {
  csvSteps, curveOf, genesBehind, namedSetsTable, numberNames, numbersOf, pictureOf, setLabels, setsNamed, strongestFirst,
} from '../../enrichment/enrichment-table.js';
import { comparedBy } from '../../enrichment/source-words.js';
import { citeWords, columnNoun, figureCredit, fileCredit, methodWords, readFromWords, testedSets, testedWords, wordsOf } from '../../enrichment/enrichment-words.js';
import { markerGroupName } from '../../genes-panel/expression-matrix-builder.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import '../../plots/types/enrichment-plot.js';
import { withoutPlotNames } from '../../shared/plot-name-options.js';
import { partsListed } from '../../stats/differential-parts.js';
import { reportActionFailure } from '../../../actions/control-dispatch.js';
import { listNames, namedError, quoteName } from '../../../actions/targets/names.js';
import { LIBRARY_KINDS } from '../../../../data/library/kinds.js';
import { describeLibraryFile, getLibraryFile, libraryValueOf } from '../../../../data/library/store.js';
import { downloadingText, fileTerms, fileTitle } from '../../../../data/library/library-words.js';
import { findLibraryGenes, libraryOverlap } from '../../../../data/library/library-genes.js';
import { LIBRARY_REFUSALS, isOutOfReach } from '../../../../data/library/library-refused.js';
import { onLibraryFilesChange } from '../../../../data/kept/library-files.js';
import { fewGenesSentence, genesHeldLine } from '../../../../data/gene-overlap.js';
import { resultCode } from '../../../../data/kept/result-code.js';
import { formatCount, formatCountOf, formatRemaining } from '../../../../utils/format-units.js';
import { changeNames } from '../../stats/differential-words.js';
import { upperFirst } from '../../../../utils/text-case.js';
import { PLACES } from '../../../../words/place-names.js';
import { FormBasedAnalysisUI, figureOf } from './base/form-based-analysis.js';
import { createButton, createFactList } from '../../../ui/components/controls.js';
import { createEnrichmentSets } from '../components/enrichment-sets.js';
import { REFUSED_RUN_LINE } from '../components/render-options-form.js';

/** The gene programs of Compute among what it reads, named as an analysis is. */
const PROGRAMS = Object.freeze({ name: 'programs', title: upperFirst(methodOf(PROGRAMS_METHOD).title) });

/** How often the numbers on screen follow a run's, in ms: often enough to see them settle, seldom enough to read them. */
const REFRESH_MS = 700;
/** A run shorter than this is not worth saying its time, in ms. */
const WORTH_SAYING_MS = 3000;
/** The genes an agent's table names of a set: the ones that weigh most. */
const GENES_NAMED = 10;
/** The part of a ranking's time its first draws take, about: how far a run has come counts both steps. */
const FIRST_DRAWS_SHARE = 0.1;

/** Whether two lists of numbers are the same, NaN the same as NaN. */
function sameNumbers(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a.length !== b.length) return false;
  for (let at = 0; at < a.length; at++) if (!Object.is(a[at], b[at])) return false;
  return true;
}

export class EnrichmentUI extends FormBasedAnalysisUI {
  constructor(options) {
    super(options);
    /** What the form reads as it chose it itself; null once it was put back with a choice (`_followSource`). @type {string|null} */
    this._sourceGiven = null;
    /** The group whose sets are listed and the set shown in full, by name; null: the first group, every set. @type {string|null} */
    this._listed = null;
    /** @type {string|null} */
    this._chosen = null;
    /** The expanded view's table, while it stands. @type {ReturnType<typeof createEnrichmentSets>|null} */
    this._sets = null;
    /**
     * What is known before a run of the file the options read (by their value, `key`): what the library says of it, and how
     * many of its genes the result read (`result`, its `resultKey`) has (null: there is no result yet). `refused`: why no run
     * can use the file, in the library's words.
     * @type {{key: string, result: Object|null|undefined, said: import('../../../../data/library/store.js').LibraryFileSaid|null, refused: string|null, overlap: import('../../../../data/gene-overlap.js').GeneOverlap|null}|null}
     */
    this._library = null;
    /** Whether the result read still says the numbers this result was made of, as last compared. */
    this._compared = null;
    /** The way to the analysis that has to be run first, beside the words that say so. @type {HTMLButtonElement|null} */
    this._openSource = null;
    /** What the analysis read is waiting for, once its end is followed. @type {Promise<unknown>|null} */
    this._followedRead = null;
    this._stopFollowingSource = this.comparisonModule?.onResultChange?.(ui => this._sourceChanged(ui)) ?? null;
    this._stopFollowingPrograms = this._link()?.subscribe(() => {
      if (!this._isDestroyed && this._options !== null) this._refreshOptionsContext();
    }) ?? null;
    this._stopHearingFiles = onLibraryFilesChange(() => this._libraryFilesChanged());
    this._plotContainerIdBase = this._instanceId ? `${this._instanceId}-enrichment-plot` : 'enrichment-plot';
  }

  static getRequirements() {
    // Its groups are the result's it reads: no pages of its own.
    return { minPages: 0, maxPages: null, description: `Reads a Marker genes, a Differential expression or a ${PROGRAMS.title} result`, geneExpression: true };
  }

  _getTitle() {
    return 'Enrichment';
  }

  _getClassName() {
    return 'enrichment';
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return ENRICHMENT_OPTIONS;
  }

  _isDisplayOption(key) {
    return ENRICHMENT_DISPLAY_KEYS.includes(key);
  }

  _getOptionsContext() {
    const heldBy = name => this._sourceUI(name)?.testedGenes() ?? null;
    const programs = this._programsHere();
    const [last = null] = ['markers', 'differential'].map(heldBy).filter(tested => tested !== null)
      .map(tested => ({ of: tested.analysis, at: this.comparisonModule.cameAt(tested) })).sort((a, b) => b.at - a.at);
    return {
      sourceWithResult: last?.of ?? (programs.length > 0 ? PROGRAMS.name : null),
      resultChoices: () => ({
        automatic: programs.length === 0 ? 'None yet' : `Newest: ${programs.at(-1).of}`, choices: programs.map(({ result, of }) => ({ value: result, label: of })),
      }),
      resultRefusal: name => (programs.some(({ result }) => result === name) ? null : `there are no gene programs ${quoteName(name)}`),
      groupsFor: (_entry, record) => {
        if (enrichmentReadsPrograms(record)) return this._programsAsked(record).held?.programs ?? [];
        const { stats, metadata } = (record.source === 'markers' ? heldBy('markers')?.result : null) ?? { stats: { groups: [] }, metadata: { groupBy: null } };
        return this.dataLayer.groupsListed(metadata.groupBy, stats.groups, markerGroupName)
          .filter(group => group.tested)
          .map(group => ({ id: String(group.groupName), name: markerGroupName(group), count: group.cellCount, color: group.color }));
      },
    };
  }

  // ===========================================================================
  // The result it reads
  // ===========================================================================

  /** The panel's analysis of that name; null while the panel has not made it. @private */
  _sourceUI(name) {
    return this.comparisonModule?.getUI?.(analysisModeNamed(name).id) ?? null;
  }

  /** The page's computed data (`ComparisonModule.computedResults`), null before there is any. @private */
  _link() {
    return this.comparisonModule?.computedResults?.() ?? null;
  }

  /** The gene programs computed, the oldest first, as `compute/program-reads.js` holds them. @private */
  _programsHere() {
    const reads = this._link()?.programs ?? null;
    return reads === null ? [] : reads.rows().map(row => reads.held(row)).filter(held => held !== null);
  }

  /**
   * The gene programs the options read, the newest where they name none, or
   * why they cannot be read, with the way out of it. The reason's first
   * sentence is the line over Run; the rest says what to do, to an agent too.
   * @returns {{held: import('../../../compute/program-reads.js').ProgramsHeld|null, blocker: string|null, way: {label: string, onClick: () => void}|null}}
   * @private
   */
  _programsAsked({ programs: name }) {
    const reads = this._link()?.programs ?? null;
    const rows = reads?.rows() ?? [];
    const blocked = (blocker, way = null) => ({ held: null, blocker, way });
    if (rows.length === 0) {
      return blocked(`Run ${PROGRAMS.title} first. None were computed on this dataset, and a run here does not start them, because they take minutes (compute_gene_programs).`, {
        label: `Open ${PROGRAMS.title}`, onClick: () => this._link()?.openMethod(PROGRAMS_METHOD),
      });
    }
    const row = name === null ? rows.at(-1) : rows.find(({ result }) => result === name);
    if (row === undefined) return blocked(`${ENRICHMENT_OPTIONS.entry('programs').label}: no longer here. There are no gene programs ${quoteName(name)}: choose others.`);
    if (!reads.made(row)) {
      return blocked(`Not computed in this browser. The values of ${quoteName(row.result)} are not here: make them first (compute_make).`, {
        label: 'Make', onClick: () => void this._link().make(row.id).catch(error => reportActionFailure(error, { category: 'analysis' })),
      });
    }
    const held = reads.held(row);
    if (held.open) return { held, blocker: null, way: null };
    return blocked(`Its genes are not the ones shown. ${quoteName(held.of)} is of ${quoteName(held.modality)}: choose that modality in ${PLACES.dataMapping.name}.`);
  }

  /** The way to the analysis that has to be run first. @private */
  _wayTo({ id, title }) {
    return {
      label: `Open ${title}`,
      onClick: () => {
        this.comparisonModule.openMode(id);
        this.comparisonModule.recordAnalysisChange(null, 'open', { mode: id });
      },
    };
  }

  /** The options with the gene programs they leave to the page by name. @override */
  optionsRead() {
    const options = super.optionsRead();
    const held = enrichmentReadsPrograms(options) ? this._programsAsked(options).held : null;
    return held === null ? options : { ...options, programs: held.result };
  }

  /**
   * The analysis whose result the options read, and that result as it is
   * now (`testedGenes`), null without one; of gene programs no analysis
   * (`ui` null), and what is known of them before their scores are read.
   * @private
   */
  _taken(options) {
    if (enrichmentReadsPrograms(options)) {
      const { held } = this._programsAsked(options);
      return { mode: PROGRAMS, ui: null, tested: held === null ? null : { result: held, options: {}, matrix: held.mapped ? 'mapped' : held.matrix } };
    }
    const mode = analysisModeNamed(enrichmentTakes(options));
    const ui = this._sourceUI(mode.name);
    return { mode, ui, tested: ui?.testedGenes() ?? null };
  }

  /** What the result read says of each gene (`enrichment-source.js`). @private */
  async _sourceOf({ mode, tested }, signal = null) {
    return mode === PROGRAMS
      ? enrichmentSourceOf(mode.name, await this._link().programs.scores(tested.result, { signal }), null)
      : enrichmentSourceOf(mode.name, tested.result, await this.dataLayer.getGenePlaces(tested.matrix));
  }

  /** What the form reads as it chose it itself is remembered (`_followSource`). @override */
  _requireOptions() {
    if (this._options === null) this._sourceGiven = super._requireOptions().source;
    return this._options;
  }

  /** The later result is what it reads while the form chose that itself and nothing was read of it. @private */
  _followSource() {
    if (this._options === null || this._lastResult !== null || this._options.source !== this._sourceGiven) return;
    const source = this._getOptionsSchema().defaultOf('source', this._contextNow());
    if (source === this._sourceGiven) return;
    this._options = { ...this._options, source };
    this._sourceGiven = source;
    this._optionsForm?.setValue(this._options);
  }

  /** @override */
  _refreshOptionsContext() {
    this.followData(() => this._followSource());
    super._refreshOptionsContext();
  }

  /** An analysis's result may be another, or out of date now: followed when it is the one read. @private */
  _sourceChanged(ui) {
    if (this._isDestroyed || this._options === null || ui === this) return;
    if (ui !== this._sourceUI('markers') && ui !== this._sourceUI('differential')) return;
    this._refreshOptionsContext();
    if (this._lastResult !== null) void this._updateStale();
  }

  /**
   * Whether the result read says other numbers than the ones `raw` was made
   * of, in a sentence, or null. Compared once for the same two results.
   * @private
   */
  async _movedSince(raw, mode, tested) {
    const { title } = mode;
    const source = await this._sourceOf({ mode, tested });
    const filters = raw.filters === null ? null : listFiltersOf(raw.source.analysis, tested.options, raw.parameters);
    const key = JSON.stringify(filters);
    const known = this._compared;
    if (known !== null && known.raw === raw && known.source === source && known.key === key) return known.reason;
    let reason = null;
    if (source.genes.length !== raw.genes.length || source.genes.some((gene, at) => gene !== raw.genes[at])) {
      reason = `${title} was run again since this result, on other genes.`;
    } else {
      const now = enrichmentColumns(source, raw.parameters, filters, raw.parameters.background === 'library' ? new Set(raw.sets.setGene) : null);
      const matches = same => now.length === raw.columns.length && now.every((column, at) => column.id === raw.columns[at].id && same(column, raw.columns[at]));
      if (!matches((a, b) => sameNumbers(a.values, b.values))) reason = `${title} was run again since this result, and says other numbers.`;
      else if (!matches((a, b) => sameNumbers(a.state, b.state))) reason = `The genes ${title} lists changed since this result: its filters are others.`;
    }
    this._compared = { raw, source, key, reason };
    return reason;
  }

  /**
   * What it read of the dataset is the result's it reads, and what that one
   * read, by the same names: a field merged under that result is merged
   * under this one. With the code that result is of, or a run of it now
   * would be where it is run first. Gene programs are an array of the
   * dataset, which the options name. @override
   */
  _arraysRead(options) {
    if (enrichmentReadsPrograms(options)) return super._arraysRead(options);
    const { mode, ui, tested } = this._taken(options);
    const source = code => ({ key: null, name: null, result: null, made: true, digest: null, own: null, among: null, code });
    if (ui === null) return [source(resultCode(mode.name))];
    // A result drawn and not yet known by what it was computed on counts as one of today's code.
    const made = ui.getResultProvenance();
    const held = tested === null || made === null || ui.runGivesAnother() ? ui._codeNow() : made.code;
    return [source(held), ...ui._arraysRead(ui._requireOptions())];
  }

  /**
   * What changed under it: what does under every result, and the result it
   * read once that says other numbers, lists other genes, or something
   * changed under it too. A result cleared since leaves this one as it is.
   * Other values under the name of the programs it read are a change of an
   * array it names.
   * @override
   */
  async getChanges(how) {
    const raw = this._lastResult?.raw ?? null;
    if (raw === null) return super.getChanges(how);
    // What changed under both is said once.
    const under = (own, changed, title) => (own.length === 0 && changed ? [`${title}, which it was read from, is out of date.`] : own);
    if (raw.source.analysis === PROGRAMS.name) {
      const row = this._link()?.programs?.rows(how).find(({ id }) => id === raw.source.result);
      return under(await super.getChanges(how), row?.stale === true, PROGRAMS.title);
    }
    const mode = analysisModeNamed(raw.source.analysis);
    const ui = this._sourceUI(raw.source.analysis);
    const tested = ui?.testedGenes() ?? null;
    const own = await super.getChanges(how);
    if (tested === null) return own;
    const moved = await this._movedSince(raw, mode, tested);
    if (moved !== null) return [...own, moved];
    return under(own, own.length === 0 && (await ui.getChanges(how)).length > 0, mode.title);
  }

  /** How many cells the result it reads is of, or the analysis it runs first would take. @override */
  cellsLines() {
    const { mode, ui, tested } = this._taken(this._requireOptions());
    if (mode === PROGRAMS) {
      const cells = tested === null ? null : this._cellsOfPrograms(tested.result);
      return cells === null ? [] : [cells.text];
    }
    if (ui === null) return [];
    if (tested === null || ui.runGivesAnother()) return ui.cellsLines();
    const read = ui.resultCells();
    return read === null ? [] : [read.text];
  }

  /** Which cells gene programs were found in, where not in every open one (`cellsOfResult`). @private */
  _cellsOfPrograms({ cells, of }) {
    const { open } = cellsShown(this.dataLayer.state);
    if (cells === open) return null;
    const text = cellsOfOpen(cells, open);
    return { name: null, text, words: `the cells of ${of}, ${text}` };
  }

  /** The cells of the result it was read from, as they were when it was. @override */
  resultCells() {
    return this._lastResult?.raw.source.within ?? null;
  }

  /** What it read from a comparison names the cells already (`source-words.js`). @override */
  _cellsInTitle() {
    return this._lastResult?.raw.source.analysis === 'differential' ? null : super._cellsInTitle();
  }

  /** Of other cells than are shown where the result it was read from is: that one is run again first. @override */
  otherCells() {
    const source = this._lastResult?.raw.source ?? null;
    const [title, apart] = source?.analysis === PROGRAMS.name
      ? [PROGRAMS.title, this._link()?.programs?.rows().find(({ id }) => id === source.result)?.otherCells ?? null]
      : [this._readFrom()?._getTitle(), this._readFrom()?.otherCells() ?? null];
    return apart === null ? null : { ...apart, again: `Run ${title} again, then this,` };
  }

  /** The analysis the shown result was read from; null without a result, for gene programs, and while the panel has not made it. @private */
  _readFrom() {
    const raw = this._lastResult?.raw ?? null;
    return raw === null || raw.source.analysis === PROGRAMS.name ? null : this._sourceUI(raw.source.analysis);
  }

  /**
   * The groups marker genes were tested of, which are clusters of the
   * field's as that run read it, or the gene programs, by the names their
   * run gave them. @override
   */
  _groupsListed(entry, options) {
    if (entry.key !== 'groups') return super._groupsListed(entry, options);
    if (enrichmentReadsPrograms(options)) {
      const { held } = this._programsAsked(options);
      return held === null ? null : { names: held.programs.map(({ id }) => id), of: held.numbered, owner: quoteName(held.of), field: null, noun: ['program', 'programs'] };
    }
    const { mode, ui, tested } = options.source === 'markers' ? this._taken(options) : { tested: null };
    if (tested === null) return null;
    // Of a result drawn and not yet known by what it was computed on, the settings say the field, and not which clusters.
    const made = ui.getResultProvenance();
    const { groupBy } = (made ?? tested).options;
    const field = this.dataLayer.getVariableInfo('categorical_obs', groupBy);
    const numbered = this.dataLayer.state?.obsData?.fields?.[field?._fieldIndex]?._groupsOf !== undefined;
    return {
      names: tested.result.stats.groups.filter(group => group.tested).map(group => String(group.groupName)),
      of: numbered ? made?.arrays.find(({ key }) => key === `obs/${groupBy}`)?.digest ?? null : undefined,
      owner: mode.title,
      field: groupBy,
      noun: ['group', 'groups'],
    };
  }

  _getRunBlocker(options) {
    const { mode, ui, tested } = this._taken(options);
    if (mode === PROGRAMS) {
      if (tested === null) return this._programsAsked(options).blocker;
    } else {
      if (ui === null) return `Run ${mode.title} first`;
      const blocked = tested === null || ui.runGivesAnother() ? ui.runBlocker() : null;
      if (blocked !== null) return ui.inputsBeingRead() === null ? `Run ${mode.title} first` : blocked;
      if (options.source === 'differential' && options.method !== 'ora' && !ui.hasDirection()) return refusedAsSet('Any difference ranks no gene up or down: choose Gene list, or a Reference in Differential expression');
    }
    if (options.source !== 'differential' && options.groups.mode === 'subset' && options.groups.ids.length === 0) return `Choose at least one ${mode === PROGRAMS ? 'program' : 'group'}`;
    const refused = this._library?.key === this._libraryKey(options) ? this._library.refused : null;
    return refused === null ? null : refusedAsSet(`${REFUSED_RUN_LINE}. ${refused}`);
  }

  /** The groups the result read has a column of, by their ids: those Marker genes tested, or the programs. @private */
  _groupsRead(mode, { result }) {
    return mode === PROGRAMS ? result.programs.map(({ id }) => id) : result.stats.groups.filter(group => group.tested).map(group => String(group.groupName));
  }

  /** What the analysis it reads is waiting for before it can run first. @override */
  _runInputsRead() {
    const { ui, tested } = this._taken(this._requireOptions());
    return ui !== null && (tested === null || ui.runGivesAnother()) && ui.runBlocker() !== null ? ui.inputsBeingRead() : null;
  }

  /** Shown again, it follows what its result's analysis became meanwhile. @override */
  onShown() {
    super.onShown();
    if (this._options !== null) this._refreshOptionsContext();
  }

  /** What a run does first; else how many of the file's genes the result has, and how long it takes when that is long. @override */
  _getRunNotice(options) {
    const { mode, ui, tested } = this._taken(options);
    if (tested === null || ui?.runGivesAnother() === true) {
      return { text: `${mode.title} ${tested === null ? 'will run first' : 'is out of date: it runs first'}`, warning: null };
    }
    const overlap = this._library?.key === this._libraryKey(options) && this._library.result === resultKey(mode.name, tested.result) ? this._library.overlap : null;
    const ms = this._runMs(options);
    const parts = [overlap === null ? null : genesHeldLine(overlap), ms === null || ms < WORTH_SAYING_MS ? null : `takes ${formatRemaining(ms)}`].filter(part => part !== null);
    return parts.length === 0 ? null : { text: upperFirst(parts.join(' · ')), warning: overlap === null ? null : fewGenesSentence(overlap) };
  }

  /** @override */
  _updateRunRow() {
    super._updateRunRow();
    if (this._runRow === null || this._options === null) return;
    this._describeLibrary();
    const reading = this._runInputsRead();
    if (reading !== null && reading !== this._followedRead) {
      this._followedRead = reading;
      const again = () => { if (!this._isDestroyed) this._updateRunRow(); };
      reading.then(again, again);
    }
    const way = this._wayNow();
    // One button for as long as it offers the same: a press on one that is made anew before the release sends no click.
    if (this._openSource !== null && this._openSource.isConnected && this._openSource.textContent === way?.label) return;
    this._openSource?.remove();
    this._openSource = way === null ? null : createButton({ label: way.label, variant: 'secondary', onClick: () => this._wayNow()?.onClick() });
    if (this._openSource !== null) this._runRow.line.actions.before(this._openSource);
  }

  /** The way to what has to be run or made first, beside the words at Run that say so; null while nothing has to be. @private */
  _wayNow() {
    if (this._isLoading) return null;
    const { mode, ui, tested } = this._taken(this._options);
    if (mode === PROGRAMS) return this._programsAsked(this._options).way;
    const asks = this._runInputsRead() === null && (ui === null || (tested === null && ui.runBlocker() !== null));
    return asks ? this._wayTo(mode) : null;
  }

  /** The library option's value as it is held: what the price is of. @private */
  _libraryKey(options) {
    return JSON.stringify([options.method, options[testedAgainst(options).option]]);
  }

  /**
   * Ask what is known of the file before a run (`_library`), once for each file and each result read. Nothing is
   * downloaded for it, and without an answer none is said.
   * @private
   */
  _describeLibrary() {
    const options = this._options;
    const key = this._libraryKey(options);
    const { mode, tested } = this._taken(options);
    const result = tested === null ? null : resultKey(mode.name, tested.result);
    if (this._library?.key === key && this._library.result === result) return;
    const { said = null, refused = null } = this._library?.key === key ? this._library : {};
    const held = { key, result, said, refused, overlap: null };
    this._library = held;
    void this._completed(options, null).then(async full => {
      const { option, kind } = testedAgainst(options);
      held.said = await describeLibraryFile(full[option], { kind });
      if (tested !== null) held.overlap = await this._overlapBefore(full[option], held.said, options, { mode, tested });
      return null;
    }).catch(error => (Object.values(LIBRARY_REFUSALS).includes(error?.code) && !isOutOfReach(error) ? error.message : null)).then(refused => {
      held.refused = refused;
      if (!this._isDestroyed && this._library === held) this._updateRunRow();
    });
  }

  /** A library file came or went: what is known of the one chosen, and why it cannot be used, is asked again. @private */
  _libraryFilesChanged() {
    if (this._library === null) return;
    this._library = { ...this._library, result: undefined };
    this._updateRunRow();
  }

  /** How many of the file's genes the result read has, as a run would find them; of a file not here yet, how many it names. @private */
  async _overlapBefore(value, said, options, { mode, tested }) {
    if (!said.kept) return libraryOverlap(said, null);
    const file = await getLibraryFile(value, { kind: testedAgainst(options).kind });
    const source = await this._sourceOf({ mode, tested });
    try {
      return libraryOverlap(said, await this._genesFound(file, source, options, tested.matrix, { fetches: false }));
    } catch (error) {
      if (error?.code !== LIBRARY_REFUSALS.noGenes) throw error;
      return { held: 0, of: said.counts.genes, from: said.name };
    }
  }

  /** The genes of a library file found among those the result read has. @private */
  async _genesFound(file, source, options, matrix, ask) {
    const identities = await this.dataLayer.getGeneIdentities(matrix);
    return findLibraryGenes(file, testedAgainst(options).genesOf(file.data), { names: source.genes, identities }, ask);
  }

  /** The options with the library file they read by its full name. @private */
  _completed(options, signal) {
    return completeLibraryOptions(ENRICHMENT_OPTIONS, options, {
      type: 'analysis.run', organism: organismOfDataset(this.dataLayer.state?.varData), context: this._contextNow(), signal,
    });
  }

  /** How long a run takes, in ms; null while the result or the library file is not known. @private */
  _runMs(options) {
    const { mode, tested } = this._taken(options);
    const sets = this._library?.key === this._libraryKey(options) ? this._library.said?.counts?.sets ?? null : null;
    if (options.method !== 'gsea') return 0;
    if (tested === null || sets === null) return null;
    const columns = options.source === 'differential' ? tested.result.categories?.filter(({ table }) => table !== null).length ?? 1
      : options.groups.mode === 'subset' ? options.groups.ids.length : this._groupsRead(mode, tested).length;
    return enrichmentMs({ method: options.method, sets, columns, threads: analysisWorkerCount() });
  }

  /** @override */
  estimateRun() {
    if (this._options === null) return null;
    const ms = this._runMs(this._options);
    const said = this._library?.key === this._libraryKey(this._options) ? this._library.said : null;
    return ms === null && said === null ? null : { ms, bytes: said?.bytes || null, what: said === null ? this._getTitle() : `${this._getTitle()} with ${said.name}` };
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  async _runAnalysisImpl(options, requestId, job, _cells, again) {
    const { signal } = job;
    const { mode, ui, tested } = this._taken(options);
    if (tested === null) throw runRefusal('enrichment-no-source', { title: mode.title });
    // Of the result taken: another may take its place while the file is read.
    const [within, scope] = mode === PROGRAMS ? [this._cellsOfPrograms(tested.result), null] : [ui.resultCells(), ui.resultScope() ?? null];
    const parameters = await this._completed(options, signal);
    const { option, kind, noun } = testedAgainst(options);
    const onDownload = said => job.step(downloadingText(said));
    job.step(`Reading the ${LIBRARY_KINDS[kind].noun}`);
    const file = await getLibraryFile(parameters[option], { kind, signal, onDownload });
    const source = await this._sourceOf({ mode, tested }, signal);
    job.step('Finding their genes');
    // A result of this file made again finds its genes by the table it was made with, or by none.
    const genesBy = again?.options[option]?.sha256 === file.value.sha256 ? again.genesBy : undefined;
    const names = genesBy ? /** @type {import('../../../../data/library/library-value.js').LibraryEntryValue} */ (await libraryValueOf(genesBy, { kind: 'gene-names', signal })) : genesBy;
    let found;
    try {
      found = await this._genesFound(file, source, options, tested.matrix, { names, signal, onDownload });
    } finally {
      // The file, and the tables its genes are found by, are here now: what is known before a run is asked again.
      this._library = null;
    }
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const { sets, columns, enrichmentOf: numbersOf } = enrichmentInputs({ source, within, scope, matrix: tested.matrix, shown: tested.options, options, parameters, file, found });
    const compared = mode === PROGRAMS ? null : comparedBy(mode.name, tested.result, this._sourceUI(mode.name)?.getResultProvenance()?.arrays ?? []);
    const enrichmentOf = tables => {
      const { source: read, ...numbers } = numbersOf(tables);
      return { ...numbers, source: { ...read, compared } };
    };

    const atOnce = analysisWorkerCount() * TASKS_PER_WORKER;
    const refresh = createFrameThrottle(({ shown, tables }) => this._writeOn(shown, enrichmentOf(tables)), REFRESH_MS);
    let first = null;
    /** @type {Promise<void>|null} */
    let drawing = null;
    job.step(options.method === 'gsea' ? 'First draws' : `Testing the ${noun}s`).items(0, columns.length, `${columnNoun({ source })}s`);
    let refiningSince = 0;
    const startedAt = performance.now();
    try {
      const tables = await runEnrichment({
        columns, library: sets, options, signal,
        compute: (operation, payload, how) => getComputeManager().execute(operation, payload, how), atOnce,
        onColumn: (done, total) => {
          job.items(done, total, `${columnNoun({ source })}s`);
          if (options.method === 'gsea') job.reached(100 * FIRST_DRAWS_SHARE * (done / total));
        },
        onFirst: tablesNow => {
          const shown = this._resultOf(enrichmentOf(tablesNow));
          refiningSince = performance.now();
          // The numbers refined while it is drawn are written once it stands: a plot asked for meanwhile would take its place.
          drawing = this._trackInteractiveTask(this._showProvisional(shown, requestId).then(() => {
            first = { shown, tables: tablesNow };
            refresh.push(() => first);
          }), this._getTitle());
        },
        onRefined: (done, total, share) => {
          // The pace shows once as many tasks have ended as run at a time: before that, most of the work done is not counted yet.
          const leftMs = done < atOnce ? null : ((performance.now() - refiningSince) * (1 - share)) / share;
          job.step('Refining').items(done, total, 'set sizes').reached(100 * (FIRST_DRAWS_SHARE + (1 - FIRST_DRAWS_SHARE) * share), leftMs);
          if (first !== null) refresh.push(() => first);
        },
      });
      noteEnrichmentMs({ method: options.method, sets: sets.names.length, columns: columns.length, threads: analysisWorkerCount() }, performance.now() - startedAt);
      // The first numbers are on screen before the last are drawn over them.
      await drawing;
      return this._isCurrentAnalysisRequest(requestId) ? { ...this._resultOf(enrichmentOf(tables)), genesBy: found.names?.sha256 ?? null } : null;
    } finally {
      refresh.cancel();
    }
  }

  /**
   * A result with its groups in the order the legends of their fields list
   * them now, and in their colors, and its programs by the names they have
   * now; one contrast is no field's.
   * @private
   */
  _asListed(raw) {
    const { columns, source } = raw;
    if (source.analysis === PROGRAMS.name) {
      const held = this._programsHere().find(({ id }) => id === source.result);
      const nameOf = new Map(held?.programs.map(({ id, name }) => [id, name]));
      const side = raw.method === 'ora' ? raw.parameters.direction : null;
      return { ...raw, columns: columns.map(column => programColumnNamed(column, nameOf.get(column.id) ?? column.name, side)) };
    }
    if (source.analysis === 'differential') return { ...raw, columns: partsListed(columns, ({ part }) => part, { within: source.field, compared: source.compared.compared }, (field, names) => this.dataLayer.placesOf(field, names)) };
    return { ...raw, columns: this.dataLayer.groupsListed(source.field, columns, column => column.name) };
  }

  /** The result as it is shown, by the display options now. @private */
  _resultOf(raw, options = this._requireOptions()) {
    const listed = this._asListed(raw);
    return {
      type: 'enrichment', plotType: 'enrichment', data: pictureOf(listed, options), raw, listed, options: {},
      // The result it reads says which cells its genes were read for.
      geneSample: null, title: this._getTitle(), subtitle: `${readFromWords(raw)} · ${raw.library.record.name}`,
    };
  }

  /** A program is shown by the name it is given, without another run. @override */
  onFieldsChanged() {
    super.onFieldsChanged();
    const shown = this._lastResult;
    if (shown?.raw?.source.analysis !== PROGRAMS.name || this._isDestroyed) return;
    const now = this._asListed(shown.raw);
    if (now.columns.every(({ name }, at) => name === shown.listed.columns[at].name)) return;
    this._followInView(shown.listed, now);
    this._trackInteractiveTask(this._redrawForDisplay(), `${this._getTitle()} display`);
  }

  /** @override */
  _resultHeldAt() {
    return 'raw';
  }

  /** The group listed is listed still. @override */
  _followInView(before, after) {
    const at = before.columns.findIndex(({ name }) => name === this._listed);
    if (at >= 0) this._listed = after.columns[at].name;
  }

  /** The groups are the ones of the result it was read from, those it was asked for of the field that was tested. @override */
  _numberedGroupsOf(field) {
    const source = this._lastResult?.raw.source;
    return source?.compared?.of[field ?? source.field];
  }

  /** What it reads is called so first: its groups are the ones this names. @override */
  followRenames() {
    for (const name of ['markers', 'differential']) this._sourceUI(name)?.followRenames();
    super.followRenames();
  }

  /** The groups its result was asked for are of the field that was tested, whatever Marker genes was run on since. @override */
  _followInResult(renamed, groupsOf) {
    const { analysis, field } = this._lastResult.raw.source;
    return super._followInResult(renamed, entry => (entry.key === 'groups' && analysis === 'markers' ? renamed.lastingField(field) : groupsOf(entry)));
  }

  /** The groups are those marker genes were tested on, which are called as their field's are now. @override */
  _fieldOfGroups(entry, options) {
    const of = entry.key === 'groups' && options.source === 'markers' ? this._taken(options).tested?.result.metadata.groupBy ?? null : null;
    return of === null ? null : this._pageNames.lasting.obs.get(of) ?? of;
  }

  _rebuildForDisplay(options) {
    const raw = this._lastResult?.raw;
    return raw === undefined ? null : this._resultOf(raw, options);
  }

  /** Write a run's numbers as they are now into the result on screen: its table, and its plots where they say one of them. @private */
  _writeOn(shown, raw) {
    if (this._provisional !== shown) return;
    const size = this._expandedSize();
    const before = this._drawnNumbers(shown, size);
    shown.raw = raw;
    shown.listed = this._asListed(raw);
    shown.data = pictureOf(shown.listed, this._requireOptions());
    this._updateSets(shown.listed);
    if (this._drawnNumbers(shown, size) === before) return;
    const isCurrent = () => this._provisional === shown;
    this._trackInteractiveTask(Promise.all([
      this._plotPanel.hasPreview ? this._paintPreview(shown, shown.options, isCurrent) : null,
      this._modal === null || this._modal === undefined ? null : this._paintExpanded(),
    ]), this._getTitle());
  }

  /** The p-values the plots on screen say, as one text: a plot is drawn again when they change. @private */
  _drawnNumbers(result, size) {
    const { strength, pending } = result.data;
    const curve = size === null ? null : this._chosenPlace(result.listed);
    return [strength, pending, ...(curve === null ? [] : [[curve.column.adjusted[curve.place], curve.column.pending?.[curve.place]]])].map(each => Array.from(each).join()).join(';');
  }

  // ===========================================================================
  // Result
  // ===========================================================================

  async _showResult(result, requestId) {
    const rendered = await this._renderPreviewPlot({ result, requestId, containerId: this._plotContainerIdBase, expandable: true });
    if (rendered === null || !this._isCurrentAnalysisRequest(requestId)) return rendered;
    this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /** What the result line says, with whose sets they are behind its (i). @override */
  _resultSay({ listed: raw }) {
    const { facts, ...line } = wordsOf(raw);
    return { ...line, facts: [{ label: 'Read from', value: `${readFromWords(raw)}.` }, ...facts] };
  }

  _getOutcome(result = this._lastResult) {
    return result?.raw ? { line: testedWords(result.raw) } : null;
  }

  /** The column listed: the one chosen by name, else the first. @private */
  _listedAt(raw) {
    return Math.max(0, raw.columns.findIndex(column => column.name === this._listed));
  }

  /** The set shown in full, as the library numbers it; null when none is chosen, or the sets are of a file without it. @private */
  _chosenSet(raw) {
    const at = this._chosen === null ? -1 : raw.sets.names.indexOf(this._chosen);
    return at < 0 ? null : at;
  }

  /** Where the set shown in full stands in the column listed; null when there is none, or that group did not test it. @private */
  _chosenPlace(raw) {
    const set = this._chosenSet(raw);
    const column = raw.columns[this._listedAt(raw)];
    const place = set === null ? -1 : column.set.indexOf(set);
    return place < 0 ? null : { column, place };
  }

  /** The set and group whose running score is drawn in the place of the strongest sets, as one text; null for none. @private */
  _curveShown(raw) {
    return raw.method === 'gsea' && this._chosenPlace(raw) !== null ? JSON.stringify([raw.columns[this._listedAt(raw)].name, this._chosen]) : null;
  }

  /** What is written on the plot is of the one in the expanded view: the preview goes on showing the strongest sets. @override */
  _previewOptions({ listed }, options) {
    return this._curveShown(listed) === null ? options : withoutPlotNames(options);
  }

  /** @override */
  _isOfSame(shown, result) {
    return super._isOfSame(shown, result) && this._curveShown(shown.listed) === this._curveShown(result.listed);
  }

  /**
   * What the expanded view and a picture draw: the running score of the set
   * chosen, for a ranking, else the strongest sets; with the library's
   * credit at its foot, as they leave the app.
   * @override
   */
  _figureOf(result, _size) {
    const { listed: raw } = result;
    const credit = figureCredit(raw);
    const chosen = raw.method === 'gsea' ? this._chosenPlace(raw) : null;
    if (chosen === null) return figureOf({ ...result, data: { ...result.data, credit } });
    const { column, place } = chosen;
    const set = column.set[place];
    return {
      plotType: 'running-score', options: result.options,
      pageData: {
        name: setLabels(raw)[set], column: column.name, up: column.up, down: column.down, credit,
        valueLabel: raw.parameters.rankBy === 'log2fc' ? changeNames(raw.source.foldChange).axis : 'Score',
        nes: column.nes[place], adjusted: column.adjusted[place], pending: column.pending?.[place] === 1, es: column.es[place], edge: column.edge[place],
        ...curveOf(raw, column, place),
      },
    };
  }

  /** The expanded plot's room as it is now, or null while it is closed. @private */
  _expandedSize() {
    const container = this._modal?._plotContainer ?? null;
    return container === null ? null : { width: container.clientWidth, height: container.clientHeight };
  }

  /** Draw the expanded view's plot again for the set chosen. @private */
  async _paintExpanded() {
    const modal = this._modal;
    const result = this._viewedResult();
    if (modal === null || modal === undefined || result === null) return;
    this._renderModalOptions(modal._optionsContent);
    await this._renderModalPlot(modal._plotContainer, { result, isCurrent: () => this._modal === modal && this._viewedResult() === result });
  }

  /**
   * "Score as signature": a set's genes, by the field the groups of marker genes are of; a contrast has none. What they
   * are of is asked of the result as it is now: the table the button is in stands on when their field is renamed.
   * @private
   */
  async _scoreAsSignature(name, genes) {
    const { source } = this._viewedResult().raw;
    await this._goOnIn('signature', { geneSets: [{ name, genes }], groupBy: source.grouping === null ? null : source.of, cells: source.scope });
  }

  /** A press on a set's mark opens the set in full, in its group. @override */
  _marksOf(result, plotType) {
    if (plotType !== 'enrichment') return null;
    return plot => {
      if (typeof plot?.on !== 'function') return null;
      const press = event => {
        const at = event?.points?.[0]?.pointNumber;
        if (!Number.isInteger(at) || this._viewedResult() !== result) return;
        const { sets, columns } = result.data;
        const set = sets[Math.floor(at / columns.length)];
        if (set === undefined) return;
        this._choose({ group: columns[at % columns.length].name, set: set.name });
        if (this._modal === null || this._modal === undefined) {
          this._trackInteractiveTask(this._openExpandedView(this._previewExpand?.button ?? null), 'Expanded analysis view');
        }
      };
      plot.on('plotly_click', press);
      return () => plot.removeListener?.('plotly_click', press);
    };
  }

  /** List a group or show a set in full, as a person chose it: what changed is a step. @private */
  _choose({ group = this._listed, set = this._chosen }) {
    const view = { ...(group === this._listed ? {} : { group }), ...(set === this._chosen ? {} : { set }) };
    if (Object.keys(view).length === 0) return;
    this._recordPersonChange('view', { view });
    this._followView({ group, set });
  }

  /** Take a view, and show it where the expanded view is open. What was written on the plot of another set goes. @private */
  _followView({ group, set }) {
    const result = this._viewedResult();
    const raw = result?.listed ?? null;
    const before = raw === null ? null : this._curveShown(raw);
    this._listed = group;
    this._chosen = set;
    if (raw === null) return;
    if (this._curveShown(raw) !== before && this._takePlotNamesOff() && before === null && this._plotPanel.hasPreview) {
      this._trackInteractiveTask(this._paintPreview(result, result.options, () => this._viewedResult() === result), this._getTitle());
    }
    if (this._modal === null || this._modal === undefined) return;
    this._sets?.show({ group: this._listedAt(raw), set: this._chosenSet(raw) });
    this._trackInteractiveTask(this._paintExpanded(), this._getTitle());
  }

  _renderModalStats(container) {
    const raw = this._viewedResult()?.raw ?? null;
    if (raw === null) {
      container.replaceChildren();
      return;
    }
    const { record } = raw.library;
    container.replaceChildren(createFactList([
      { label: 'Read from', value: readFromWords(raw) },
      { label: 'Test', value: methodWords(raw) },
      { label: testedAgainst(raw).title, value: fileTitle(record) },
      ...fileTerms(record),
      { label: 'Genes found', value: raw.found.text },
    ]));
  }

  /** Write a result's numbers into the table of its sets; false where the table that stands is of another run's, lists its groups in another order, or there is none. @private */
  _updateSets(raw) {
    if (this._sets === null || this._sets.sets !== raw.sets || this._sets.groups.some((name, at) => name !== raw.columns[at].name)) return false;
    this._sets.update(raw);
    return true;
  }

  /** The table of the sets: the one that stands goes on standing for a result of the same sets, its numbers written anew. @override */
  _renderModalAnnotations(container) {
    const raw = this._viewedResult()?.listed ?? null;
    if (raw !== null && this._sets?.root.parentElement === container && this._updateSets(raw)) return;
    this._sets = null;
    if (raw === null) {
      container.replaceChildren();
      return;
    }
    this._sets = createEnrichmentSets({
      enrichment: raw, group: this._listedAt(raw), set: this._chosenSet(raw),
      geneButton: gene => this._createGeneButton(gene),
      onGroup: at => this._choose({ group: raw.columns[at].name }),
      onSet: set => this._choose({ set: set === null ? null : raw.sets.names[set] }),
      actions: [
        {
          label: 'Copy genes', title: 'Copy these genes, one a line',
          run: (_name, genes, button) => {
            void copyText(genes.join('\n'), { what: formatCountOf(genes.length, 'gene'), button, category: 'analysis' });
          },
        },
        {
          label: 'Score as signature', title: 'Use these genes as a gene set of Gene signature',
          run: (name, genes) => {
            // Gene signature opens in the panel, which the expanded view would cover.
            this._trackInteractiveTask(this._plotPanel.closeExpanded().then(() => this._scoreAsSignature(name, genes)), 'Send to Gene signature');
          },
        },
      ],
    });
    container.replaceChildren(this._sets.root);
  }

  // ===========================================================================
  // Table, sessions, agents
  // ===========================================================================

  /** Every set of every group with its numbers and the genes behind them, under the credit that travels with them. @override */
  async tableFile() {
    const raw = this._lastResult?.listed;
    if (!raw) return null;
    const { idOf } = geneIdentities(this.dataLayer.state?.varData);
    const other = this.otherVersion();
    const credit = [...fileCredit(raw), ...(other === null ? [] : [`${other.words}.`])];
    return { name: this._fileNameOf(this._lastResult), csv: await finishStepsInSlices(csvSteps(raw, { idOf, credit })) };
  }

  /** What to cite for the shown result, for the step that made it (`analysis.run`). */
  resultCitation() {
    const raw = this._lastResult?.raw;
    return raw ? citeWords(raw) : null;
  }

  /** @override */
  _runWords({ raw }) {
    const { name, version } = raw.library.record;
    return `${readFromWords(raw)}; ${name}${version === undefined ? '' : `, version ${version}`}; ${methodWords(raw)}`.replace(/\.$/, '');
  }

  /**
   * The strongest sets of each group, as an agent reads the result
   * (`describeResult`).
   * @override
   */
  _resultTable({ listed: raw }, top) {
    const rows = raw.columns.flatMap(column => Array.from(strongestFirst(raw, column).subarray(0, top), place => [
      column.name, raw.sets.names[column.set[place]], ...numbersOf(raw, column, place), genesBehind(raw, column, place).slice(0, GENES_NAMED).join(', '),
    ]));
    return {
      columns: ['group', 'set', ...numberNames(raw), 'strongest_genes'], rows,
      total: raw.columns.reduce((sum, column) => sum + column.set.length, 0),
      about: this._resultAbout(raw, `each ${columnNoun(raw)}'s top ${formatCountOf(top, testedAgainst(raw).noun)}, strongest first`),
    };
  }

  /** How the sets were tested, and what the rows are. @private */
  _resultAbout(raw, rows) {
    return {
      read_from: readFromWords(raw), method: methodWords(raw), library: raw.library.credit, genes_found: raw.found.text,
      sets_tested: testedSets(raw), notes: wordsOf(raw).facts.filter(({ tone }) => tone === null).map(({ label, value }) => `${label}: ${value}`),
      rows: `${rows}; strongest_genes: the first ${formatCount(GENES_NAMED)} of the genes behind it (all of them in the CSV)`,
    };
  }

  /** The sets named, as the library's file does. @override */
  async placeNames(asked) {
    const raw = this._lastResult?.raw ?? null;
    return raw === null ? { names: [], unmatched: [], ambiguous: [] } : { ...setsNamed(raw, asked), ambiguous: [] };
  }

  /** Named sets in every group. @override */
  _namedTable({ listed: raw }, names) {
    const { columns, rows } = namedSetsTable(raw, names, { genes: GENES_NAMED });
    return { columns, rows, total: rows.length, about: this._resultAbout(raw, `each ${testedAgainst(raw).noun} named, in every group; one with not_tested_because has no test there`) };
  }

  /** @override */
  _keptParts() {
    return ['raw'];
  }

  _exportResult() {
    const raw = this._lastResult?.raw;
    return raw ? createResultEnvelope('enrichment', raw) : null;
  }

  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    const raw = restoredResultPayload(envelope, 'enrichment');
    await requireDatasetGenes(this.dataLayer, raw.genes, 'The enrichment result', raw.source.matrix);
    await this._restoreAnalysisResult(this._resultOf(raw), envelope.provenance);
  }

  _exportViewState() {
    return { group: this._listed, set: this._chosen };
  }

  _importViewState(view) {
    const isName = value => value === null || typeof value === 'string';
    if (Object.keys(view).sort().join() !== 'group,set' || !isName(view.group) || !isName(view.set)) {
      throw new TypeError('Enrichment view must hold exactly its group and its set, each a name or null');
    }
    this._listed = view.group;
    this._chosen = view.set;
  }

  /** @override */
  _viewParams() {
    return { group: this._listed, set: this._chosen };
  }

  /** @override */
  _prepareViewParams(rest) {
    this._refuseOtherViews(rest, ['group', 'set']);
    // By the names of now, which the drawing takes a moment later.
    const raw = this._lastResult === null ? null : this._asListed(this._lastResult.raw);
    const { set = this._chosen } = rest;
    const group = typeof rest.group !== 'string' || raw === null ? rest.group === undefined ? this._listed : rest.group
      : columnInResult(this._resultInputs?.provenance?.names, raw, rest.group);
    if (group === this._listed && set === this._chosen) return () => false;
    if (raw === null) throw namedError(RangeError, 'analysis-no-result', 'Enrichment has no result yet: run it, then choose the group and the set it shows.');
    // What is asked is held to the result; what was chosen of another result shows its first group, and every set.
    if (Object.hasOwn(rest, 'group') && group !== null && !raw.columns.some(column => column.name === group)) {
      const ui = this._readFrom();
      const read = ui?.getResultProvenance()?.options;
      throw namedError(RangeError, 'enrichment-group-unknown', `There is no ${columnNoun(raw)} ${quoteName(group)} in the enrichment result; its ${columnNoun(raw)}s are ${listNames(raw.columns.map(column => column.name))}.`,
        read === undefined ? null : ui._groupMissing(group, groupsReadBy({ source: raw.source.analysis, method: raw.method }, read)));
    }
    const at = !Object.hasOwn(rest, 'set') || set === null ? null : raw.sets.names.indexOf(set);
    if (at !== null && !raw.columns.some(column => column.set.includes(at))) {
      throw namedError(RangeError, 'gene-set-unknown', `There is no set ${quoteName(set)} in the enrichment result: name one as its table does (analysis.result).`);
    }
    return () => {
      this._followView({ group, set });
      return true;
    };
  }

  destroy() {
    this._stopFollowingSource?.();
    this._stopFollowingSource = null;
    this._stopFollowingPrograms?.();
    this._stopFollowingPrograms = null;
    this._stopHearingFiles();
    this._sets = null;
    return super.destroy();
  }
}

/**
 * @param {Object} options
 * @returns {EnrichmentUI}
 */
export function createEnrichmentUI(options) {
  const ui = new EnrichmentUI(options);
  ui.init(options.container);
  return ui;
}
