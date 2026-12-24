/**
 * An analysis that runs nothing: it draws the table a method of Compute made.
 *
 * It follows the method's results (`compute/table-reads.js`): read when the
 * page is opened, when an option names another result, and when the results
 * change, wherever that change came from. So it has no Run and keeps no
 * result of its own: a session holds its settings, which say what it shows,
 * beside the result Compute keeps. Where there is no table to draw, the line
 * that would say why Run waits says what to do, with the way there beside it.
 *
 * An analysis says what it draws (`DRAWS`), makes the picture of what was
 * read (`_resultOf`), draws it (`_showResult`), and says which groups its
 * options name (`_groupsOfTable`).
 *
 * @module ui/analysis-types/base/computed-result-analysis
 */

import { nameOfMethod, rowOfMethod } from '../../../../compute/rows.js';
import { askFollowUp } from '../../../../compute/ui/follow-up.js';
import { isCancellation } from '../../../../../utils/abort.js';
import { reportActionFailure } from '../../../../actions/control-dispatch.js';
import { categoryDisplayName, listNames, plainSentence, quoteName } from '../../../../actions/targets/names.js';
import { createButton } from '../../../../ui/components/controls.js';
import { CELLS_APART } from '../../../shared/cells-taken.js';
import { refusedAsSet } from '../../../shared/run-refusals.js';
import { FormBasedAnalysisUI } from './form-based-analysis.js';

/**
 * What an analysis draws.
 *
 * @typedef {Object} DrawnResults
 * @property {string} method - The method of Compute that makes it
 * @property {'interactions'|'copyNumber'} reads - What reads it, of the page's computed data
 * @property {string} noun - What one is called, after "a"
 * @property {ReadonlyArray<string>} keys - The options that name one: `result`, and `beside` for a second
 * @property {string} set - The action that sets the options
 * @property {string} [orRead] - What else reads one, for an agent
 */

/** @typedef {{plotType: string, data: any, options: Object, shown: {sides: Array<{name: string, read: any}>}, title: string, subtitle: string}} DrawnResult */

/**
 * The groups an option of groups names of the results drawn.
 *
 * @typedef {Object} GroupsOfTable
 * @property {(row: any) => string[]} namesOf - Those of a result
 * @property {boolean} ofField - Whether they are categories of the field its table is of, called as they are now
 * @property {readonly [string, string]} noun - What one and several are called
 */

/** Names of groups as the choices of an option. @param {ReadonlyArray<string>} names */
export const choicesOf = names => names.map(id => ({ id, name: categoryDisplayName(id) }));

/** The one value every row has; null where they differ. */
function sameOf(values) {
  const each = [...new Set(values)];
  return each.length === 1 ? each[0] : null;
}

export class ComputedResultUI extends FormBasedAnalysisUI {
  /** @type {DrawnResults} */
  static DRAWS;

  constructor(options) {
    super(options);
    /** @type {DrawnResults} */
    this._draws = /** @type {typeof ComputedResultUI} */ (this.constructor).DRAWS;
    /** The method that makes what this page draws, as a person chooses it, and its row. */
    this._source = { name: nameOfMethod(this._draws.method), row: rowOfMethod(this._draws.method).id };
    /** What the results asked for were when they were last read: read again once that differs. @type {string|null} */
    this._followed = null;
    /** What the line without a table offers, beside its words. @type {HTMLButtonElement|null} */
    this._wayOut = null;
    /** What offers the runs the result shown is computed for. @type {HTMLButtonElement|null} */
    this._next = null;
    this._plotContainerIdBase = `${this._instanceId ? `${this._instanceId}-` : ''}${this._getClassName()}-plot`;
    const link = this._link();
    const stops = link === null ? [] : [link.subscribe(() => this._resultsChanged()), link.followed?.compute.followUps.subscribe(() => this._offerNext())];
    this._stopFollowing = () => { for (const stop of stops) stop?.(); };
  }

  static getRequirements() {
    // Its cells are the result's: no pages of its own.
    return { minPages: 0, maxPages: null, description: `Shows a ${nameOfMethod(this.DRAWS.method)} result` };
  }

  /**
   * The picture of what was read, by the options.
   *
   * @param {any[]} _reads - Of `_reads().read`, the first result's and a second's
   * @param {Object} _options
   * @param {{signal: AbortSignal}} _asked
   * @returns {DrawnResult|Promise<DrawnResult>}
   * @protected
   */
  _resultOf(_reads, _options, _asked) {
    throw new TypeError(`${this._getTitle()} says what its results look like`);
  }

  /** @override */
  _hasRun() {
    return false;
  }

  /** @override */
  runAgainWords() {
    return `Run ${this._source.name} again`;
  }

  // ===========================================================================
  // The results it draws
  // ===========================================================================

  /** The page's computed data (`ComparisonModule.computedResults`), null before there is any. @private */
  _link() {
    return this.comparisonModule?.computedResults?.() ?? null;
  }

  /** What reads the method's results (`compute/table-reads.js`), null before there are any. @protected */
  _reads() {
    return this._link()?.[this._draws.reads] ?? null;
  }

  /** The method's results as Compute's rows, the oldest first. @protected */
  _rows(options) {
    return this._reads()?.rows(options) ?? [];
  }

  /**
   * The rows the options ask for, or why they cannot be drawn: in a few
   * words, in a sentence that names what to call, and the way out beside
   * them. Left to the page, the first is the newest that is not the second.
   * @private
   */
  _asked(options) {
    const held = this._rows();
    const rowOf = name => held.find(row => row.result === name) ?? null;
    if (held.length === 0) {
      return {
        rows: [], blocker: `Run ${this._source.name} first`,
        needed: `${this._getTitle()} draws a ${this._draws.noun}, and none was computed on this dataset: compute one first (compute_${this._draws.method.replaceAll('-', '_')}).`,
        way: { label: `Open ${this._source.name}`, onClick: () => this._openSource() },
      };
    }
    for (const key of this._draws.keys) {
      if (options[key] === null || rowOf(options[key]) !== null) continue;
      const { label } = this._getOptionsSchema().entry(key);
      return { rows: [], blocker: `${label}: no longer here`, asSet: true, needed: `There is no computed result ${quoteName(options[key])} for ${this._getTitle()} to draw: choose another (${this._draws.set}).`, way: null };
    }
    const second = (options.beside ?? null) === null ? null : rowOf(options.beside);
    const first = options.result === null ? held.findLast(row => row !== second) ?? second : rowOf(options.result);
    const rows = second === null || first === second ? [first] : [first, second];
    const missing = rows.find(row => !this._reads().made(row));
    if (missing !== undefined) {
      return {
        rows: [], blocker: 'Not computed in this browser',
        needed: `${quoteName(missing.result)}'s values are not in this browser: make them first (compute_make).`,
        way: { label: 'Make', onClick: () => this._make(missing) },
      };
    }
    return { rows, blocker: null, needed: null, way: null };
  }

  /** Show the method in Compute's row, as a person opens it. @private */
  _openSource() {
    const { row } = this._source;
    this.comparisonModule.openMode(row, this._draws.method);
    this.comparisonModule.recordAnalysisChange(null, 'open', { mode: row });
  }

  /** Have a result's values made here, as its Make button does. @private */
  _make(row) {
    void this._link().make(row.id).catch(error => reportActionFailure(error, { category: 'analysis' }));
  }

  /** What the rows asked for are now: another text, and they are read again. @private */
  _stateOf({ rows, blocker }) {
    return JSON.stringify([blocker, ...rows.map(row => [row.id, this._link().statusOf(row.id)?.code ?? null])]);
  }

  /** The results changed: another may be the newest, one was made, removed or went out of date. @private */
  _resultsChanged() {
    if (this._isDestroyed || this._options === null) return;
    this._refreshOptionsContext();
    this._offerNext();
    if (this._stateOf(this._asked(this._options)) !== this._followed) this._follow();
    else if (this._lastResult !== null) void this._updateStale();
  }

  /**
   * Read what the options ask for and draw it. A newer call takes this one's
   * place, and a page hidden meanwhile holds what it read: its plot is drawn
   * once it is laid out, which nothing waits for (`_draw`).
   * @private
   */
  _follow() {
    if (this._isDestroyed || this._options === null) return;
    this._trackInteractiveTask(this._readAndDraw(), this._getTitle());
  }

  /** @private */
  async _readAndDraw() {
    const requestId = this._startAnalysisRequest();
    if (requestId === null) return;
    const stopped = new AbortController();
    this._registerAnalysisInvalidationCleanup(requestId, () => stopped.abort());
    const release = this._claimBusy();
    const end = () => {
      release();
      this._finishAnalysisRequest(requestId);
    };
    try {
      // A page made for one read and unmade in the same turn (`ComparisonModule.readPanelUI`) reads no table.
      await Promise.resolve();
      if (!this._isCurrentAnalysisRequest(requestId)) return end();
      const options = structuredClone(this._requireOptions());
      const asked = this._asked(options);
      this._followed = this._stateOf(asked);
      if (asked.rows.length === 0) {
        if (this._lastResult !== null) await this._discardFormResult();
        return end();
      }
      const { signal } = stopped;
      const reads = await Promise.all(asked.rows.map(row => this._reads().read(row.id, { signal })));
      if (!this._isCurrentAnalysisRequest(requestId)) return end();
      // The groups a table holds are known once it is read: nothing is drawn of one it does not have.
      this._refreshOptionsContext();
      if (this._goneReason(options) !== null) {
        if (this._lastResult !== null) await this._discardFormResult();
        return end();
      }
      const result = await this._resultOf(reads, options, { signal });
      if (!this._isCurrentAnalysisRequest(requestId)) return end();
      await this._afterPress();
      if (!this._isCurrentAnalysisRequest(requestId)) return end();
      await this._drawInShownLook(result, requestId);
      if (!this._isCurrentAnalysisRequest(requestId)) return end();
      await this._publishAnalysisResult(result, requestId);
      this._resultInputs = { options, provenance: null };
      // What is drawn says which field its rows are of.
      this._refreshOptionsContext();
      void this._updateStale();
      end();
      this._drawOnceShown();
    } catch (error) {
      end();
      if (isCancellation(error) || this._isDestroyed) return;
      if (this._activeAnalysisRequestId === null) await this._discardFormResult();
      throw error;
    }
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  /**
   * The results an option may name, for its form and an agent's check of it.
   *
   * @override
   * @returns {Object}
   */
  _getOptionsContext() {
    const rows = this._rows();
    // A run of one group or page is known by it.
    const choiceOf = row => {
      const cells = this._reads().cellsOf(row);
      return { value: row.result, label: cells.length === 1 ? `${cells[0]} · ${row.result}` : row.result };
    };
    return {
      resultChoices: (entry, record) => {
        const beside = record.beside ?? null;
        const newest = rows.findLast(row => row.result !== beside) ?? rows.at(-1);
        return entry.key === 'beside'
          ? { automatic: 'None', choices: rows.filter(row => row.result !== record.result).map(choiceOf) }
          : { automatic: newest === undefined ? 'None yet' : `Newest: ${newest.result}`, choices: rows.map(choiceOf) };
      },
      resultRefusal: name => (rows.some(row => row.result === name) ? null : `there is no ${this._draws.noun} ${quoteName(name)}`),
      groupsFor: (entry, record) => choicesOf(this._groupsAsked(this._groupsOfTable(entry, record), record)),
    };
  }

  /** Names of a field's groups in the order its legend lists them now. @protected */
  _listed(field, names) {
    return this.dataLayer.placesOf(field, names).map(place => names[place]);
  }

  /**
   * What an option of groups names of the results drawn; null for one whose
   * groups are of the field another option names.
   *
   * @param {{key: string}} _entry
   * @param {Object} _options
   * @returns {GroupsOfTable|null}
   * @protected
   */
  _groupsOfTable(_entry, _options) {
    return null;
  }

  /** Those of the results the options ask for, categories in the order the legend of the first's field lists them. @private */
  _groupsAsked({ namesOf, ofField }, options) {
    const { rows } = this._asked(options);
    const names = [...new Set(rows.flatMap(namesOf))];
    return ofField && rows.length > 0 ? this._listed(this._reads().fieldOf(rows[0]), names) : names;
  }

  /** The groups of the results drawn: categories of the field as their run read it. @override */
  _groupsListed(entry, options) {
    const groups = entry.kind === 'groups' ? this._groupsOfTable(entry, options) : null;
    if (groups === null) return super._groupsListed(entry, options);
    const { rows } = this._asked(options);
    if (rows.length === 0) return null;
    const reads = this._reads();
    return {
      // A group a result has too few cells of is none of its groups, which its table says.
      names: rows.every(row => reads.held(row) !== null) ? this._groupsAsked(groups, options) : null,
      of: groups.ofField ? sameOf(rows.map(row => reads.numberedOf(row))) : undefined,
      owner: listNames(rows.map(row => row.result)),
      field: groups.ofField ? sameOf(rows.map(row => reads.fieldOf(row))) : null,
      noun: groups.noun,
    };
  }

  /** The groups are called as their field's categories are now. @override */
  _fieldOfGroups(entry, options) {
    if (entry.kind !== 'groups' || this._groupsOfTable(entry, options)?.ofField !== true) return null;
    return sameOf(this._asked(options).rows.map(row => this._reads().lastingFieldOf(row)));
  }

  /** @override */
  async _readGroupsListed(entry, options) {
    if (entry.kind !== 'groups' || this._groupsOfTable(entry, options) === null) return super._readGroupsListed(entry, options);
    await Promise.all(this._asked(options).rows.map(row => this._reads().read(row.id)));
  }

  /** Every option says how a finished table is drawn. @override */
  _isDisplayOption() {
    return true;
  }

  /** @override */
  _handleOptionsChanged() {
    this._updateRunRow();
    this._follow();
  }

  /** Set the options a press on the page asks for, as a change in the form is. @protected */
  _setAsPressed(options) {
    const before = structuredClone(this._requireOptions());
    this._setOptions({ ...before, ...options }, Object.keys(options));
    this._recordOptionsChange(before);
  }

  /** @override */
  _getRunBlocker(options) {
    const { blocker, asSet = false } = this._asked(options);
    return asSet ? refusedAsSet(blocker) : blocker;
  }

  /** The way out stands beside the words that ask for it. @override */
  _updateRunRow() {
    super._updateRunRow();
    if (this._runRow === null || this._options === null) return;
    const way = this._isLoading ? null : this._asked(this._options).way;
    if (this._wayOut !== null && this._wayOut.textContent === way?.label && this._wayOut.isConnected) return;
    this._wayOut?.remove();
    this._wayOut = way === null ? null : createButton({ label: way.label, variant: 'secondary', onClick: () => this._asked(this._requireOptions()).way?.onClick() });
    if (this._wayOut !== null) this._runRow.line.popover.after(this._wayOut);
  }

  /** @override */
  _renderControls() {
    this._wayOut = null;
    super._renderControls();
  }

  // ===========================================================================
  // What it follows
  // ===========================================================================

  /** @override */
  init(container) {
    super.init(container);
    this._follow();
  }

  /** @override */
  importSettings(settings) {
    super.importSettings(settings);
    this._follow();
  }

  /** A field renamed, or its categories: the groups are called as they are now. @override */
  onFieldsChanged() {
    super.onFieldsChanged();
    this._follow();
  }

  /** A session and the history hold what it shows as its settings. @override */
  async importResult(envelope) {
    if (envelope !== null) throw Object.assign(new TypeError(`${this._getTitle()} keeps no result of its own: its settings say what it shows`), { code: 'analysis-keeps-no-result' });
  }

  /**
   * What `say` says of each result drawn as Compute has it now
   * (`compute/results.js`), after its name where two are drawn.
   * @private
   */
  _saidOfDrawn(say, how) {
    const rows = this._rows(how);
    const sides = this._lastResult?.shown.sides ?? [];
    return sides.flatMap(({ name, read }) => {
      const row = rows.find(each => each.result === read.result);
      const said = row === undefined ? [] : say(row);
      return sides.length === 1 ? said : said.map(words => `${name}: ${words}`);
    });
  }

  /** Of another version of Cellucid as the results drawn are. @override */
  otherVersion() {
    const said = key => this._saidOfDrawn(({ otherVersion }) => (otherVersion === null ? [] : [otherVersion[key]]));
    const reasons = said('reason');
    return reasons.length === 0 ? null : { words: said('words').join('; '), reason: reasons.join(' ') };
  }

  /** What changed since the results drawn were computed. @override */
  async getChanges(how) {
    return this._saidOfDrawn(({ stale, staleReasons, otherVersion }) => {
      const reasons = staleReasons.filter(reason => reason !== otherVersion?.reason);
      return stale && staleReasons.length === 0 ? ['What it was computed from changed since.'] : reasons;
    }, how);
  }

  /** Out of date as the results drawn are; no run of its own gives another. @override */
  async getStanding(how) {
    const other = this.otherVersion();
    const changes = await this.getChanges(how);
    return { reasons: other === null ? changes : [other.reason, ...changes], changes, another: false };
  }

  /** Of other cells than are shown as the results drawn are (`compute/results.js`), each said once. @override */
  otherCells() {
    const said = this._saidOfDrawn(({ otherCells }) => (otherCells === null ? [] : [otherCells]));
    return said.length === 0 ? null
      : { text: CELLS_APART, sentence: [...new Set(said.map(({ sentence }) => sentence))].join(' '), none: said.some(({ none }) => none) };
  }

  /** @override */
  resultNeeded() {
    const options = this._requireOptions();
    const { needed } = this._asked(options);
    return plainSentence(needed ?? this._goneReason(options) ?? `${this._getTitle()} was not opened yet: open it first (analysis_open)${this._draws.orRead === undefined ? '' : `, or ${this._draws.orRead}`}.`);
  }

  /** The groups of cells its numbers are of, as the results drawn name them. */
  groupsShown() {
    const all = key => [...new Set((this._lastResult?.shown.sides ?? []).flatMap(({ read }) => read.of[key]))];
    return { fields: all('fields'), pages: all('pages') };
  }

  // ===========================================================================
  // Result
  // ===========================================================================

  /** Draw a result in the panel, with the runs it is computed for. @protected */
  async _showPreview(result, requestId) {
    const rendered = await this._renderPreviewPlot({ result, requestId, containerId: this._plotContainerIdBase, expandable: true });
    if (rendered !== null && this._isCurrentAnalysisRequest(requestId)) this._offerNext();
    return rendered;
  }

  /** The runs a result shown is computed for, beside its Expand while any is left (`compute/follow-ups.js`). @private */
  _offerNext() {
    const actions = this._resultContainer?.querySelector('.analysis-actions') ?? null;
    if (actions === null) return;
    const { compute, getHistory } = this._link()?.followed ?? { compute: null };
    const shown = this._lastResult?.shown.sides.map(({ read }) => this._rows().find(row => row.result === read.result)?.id) ?? [];
    const id = compute === null ? undefined : shown.find(each => each !== undefined && compute.followUps.offered(each) !== null);
    this._next?.remove();
    this._next = id === undefined ? null : createButton({ label: compute.followUps.offered(id).title, variant: 'quiet-primary', onClick: () => { void askFollowUp(compute, id, { getHistory }); } });
    if (this._next !== null) actions.append(this._next);
  }

  /** What a mark of the plot does when it is pressed; `_plot`: the preview's, or the open view's. @protected */
  _pressedMark(_result, _point, _plot) {}

  /** @override */
  _marksOf(result) {
    return plot => {
      if (typeof plot?.on !== 'function') return null;
      const press = event => {
        const point = event?.points?.[0];
        if (point !== undefined && this._lastResult === result) this._pressedMark(result, point, plot);
      };
      plot.on('plotly_click', press);
      return () => plot.removeListener?.('plotly_click', press);
    };
  }

  destroy() {
    this._stopFollowing?.();
    this._stopFollowing = null;
    return super.destroy();
  }
}
