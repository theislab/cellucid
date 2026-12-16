/**
 * @fileoverview The Computed row of the Analysis panel: everything computed
 * for the open dataset, and what is being computed now.
 *
 * - **The queue** comes first, as an ordered list: the run under way, then
 *   the ones waiting in their order, each with a Cancel (an icon button)
 *   named for what it cancels.
 * - **One row a result**: its name (the element it is found by, `obs/leiden`)
 *   on one line, its method under it with its state in words beside it.
 *   State is always text, never color alone. The row holds nothing more:
 *   a method's title and a state fit the narrowest sidebar together, and a
 *   count of cells beside them would not (its cells are the first of its
 *   numbers, in its details).
 * - **A row opens its details**: what to know before relying on it, its
 *   diagnostics, the numbers its method answers (a list of numbers behind a
 *   click), every element it wrote, what it was computed from, the line
 *   that asks for the same in the package or paper its recipe stands for,
 *   titled by its name (`compute.result`'s `reference`), and where it
 *   differs from it.
 * - **Its diagnostics** (`../diagnostics.js`, through `compute.diagnostic`)
 *   are plots drawn from the result alone, one preview at a time (a Plot
 *   select when it has several), what can be chosen above it (the metric,
 *   the group) as page chrome, and Expand: the plot large with its numbers
 *   beside it, PNG, SVG and the numbers as CSV
 *   (`analysis/ui/components/plot-panel.js`, as the analyses draw). Plotly loads
 *   when the first diagnostic is drawn; a result whose values are not here
 *   says "Not made yet" where its plots would be (its buttons' Make makes
 *   it: one control an action), and nothing is computed to draw it. What
 *   a diagnostic holds is page memory only while its details are open, and
 *   counted while it is.
 * - **Its buttons** stand on one line that never wraps (quiet buttons, as a
 *   list row's actions are everywhere) and dispatch actions, so each is a
 *   step like any other: the action that shows each of its elements
 *   (`compute.showActions`; one that shows an element, Show or Color by, is
 *   a button, and a data mapping's use of an element or more than one action
 *   is the menu "Use", so the line holds three buttons whatever the method
 *   writes), Run again (the action it was
 *   asked by; for a result whose values are not here yet, Make, which
 *   computes those values and records nothing), Remove (which asks first
 *   when other results were computed from it, naming them). A refusal is said
 *   as any control's is. A show-action that needs the page in another state
 *   first (`landing.js` `showActions` `before`) dispatches those actions
 *   first, in order, each its own step, and the steps of one show are one
 *   group of the history (`dispatchShowAction`); one refused stops the rest.
 * - **A result with a root** (an element of one cell, `uns['iroot']`)
 *   marks its cell on the plot while its details are open
 *   (`ui/modules/cell-pick.js` `markCell`): the details opened last that
 *   have one say which. Page chrome: nothing is recorded.
 *
 * The list follows `compute.results()` and the queue's state whenever the
 * computed data, the history or the queue says something changed; reading
 * them costs nothing. Only a row whose own facts changed is drawn anew
 * (`rowDrawnFrom`): the others keep their node and their open details, so a
 * diagnostic of every cell is not drawn again because another result
 * landed. A diagnostic's draws go one at a time, each newer pick stopping
 * the read under way, and closing its details stops the last
 * (`diagnosticDraws`).
 *
 * @module app/compute/ui/computed-list
 */

import { dispatchFromControl, reportActionFailure } from '../../actions/control-dispatch.js';
import { createPlotPanel } from '../../analysis/ui/components/plot-panel.js';
import { notices } from '../../../utils/notices.js';
import { showConfirmDialog } from '../../ui/components/confirm-dialog.js';
import {
  ICONS, createButton, createDisclosure, createEmptyState, createField, createIconButton, createInfoTip, createSelect, renderFactList,
} from '../../ui/components/controls.js';
import { createDomId } from '../../utils/dom-id.js';
import { openMenu } from '../../ui/components/menu.js';
import { authorOf } from '../../ui/modules/state/model.js';
import { setWorkingSet, typedArrayBytes } from '../../../data/memory-budget.js';
import { cancel, isCancellation } from '../../../utils/abort.js';
import { countNoun, formatCount, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { markCell } from '../../ui/modules/cell-pick.js';
import { resultsMadeBy } from '../computed-value.js';
import { STATES } from '../results.js';
import { diagnosticFileName, tableCsv } from '../diagnostics.js';
import { STRUCTURES } from '../structures.js';
import { dispatchShowAction } from '../landing.js';
import { queueLine } from './family-row.js';
import { createPressHold } from '../../ui/core/press-hold.js';

/**
 * A diagnostic's preview height. Its width is the panel's at every sidebar width, as an analysis's preview is,
 * and each plot keeps room for the axes it draws (a second value axis too) within it.
 */
const DIAGNOSTIC_HEIGHT = 180;

/**
 * A heatmap diagnostic's preview height: the heatmap keeps its axes' names and its color bar under the cells
 * (`gene-heatmap.js` `buildLayout`, about 140 px of margins), and the cells need room of their own above them.
 */
const HEATMAP_DIAGNOSTIC_HEIGHT = 320;

/** A diagnostic's preview height, by the plot type it is drawn as. */
const previewHeight = plotType => (plotType === 'gene-heatmap' ? HEATMAP_DIAGNOSTIC_HEIGHT : DIAGNOSTIC_HEIGHT);

/** The rows of a long table drawn at a time, so a table of every gene does not hold the page. */
const TABLE_CHUNK_ROWS = 250;

/** A result's state as a person reads it. */
const STATE_WORDS = Object.freeze({
  [STATES.ready]: 'ready',
  [STATES.notMade]: 'not made yet',
  [STATES.outOfDate]: 'out of date',
  [STATES.valuesChanged]: 'values changed',
  [STATES.inputChanged]: 'input changed',
});

/** What a pushed array is, by what landing does with it (`structures.js` `LANDINGS`). */
const PUSHED_KINDS = Object.freeze({ embedding: 'Embedding', graph: 'Neighbor graph' });

/**
 * From this many characters a value of a details table stands under its label, across the table: what the value's
 * column has room for in the narrowest sidebar beside the longest label of a method's own options. A longer value
 * beside its label would be broken in the middle of a number or a name.
 */
const LONG_VALUE = 16;

/**
 * From this many characters of a label and its value together a row of a details table stands its value under its
 * label: the narrowest sidebar's row beside a long label ("Components the graph does not hold") leaves the value a
 * column too narrow for a number, which would break between its digits.
 */
const LONG_ROW = 30;

/** A row of a details table, its value under its label where the two are long together (`LONG_VALUE`, `LONG_ROW`). */
const factRow = (label, value) => (value.length > LONG_VALUE || label.length + value.length > LONG_ROW ? { label, lines: [value] } : { label, value });

/** A summary number as text: a count whole, a measure to four figures, a truth as yes or no, a list by its length. */
function numberWords(value) {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) return `${formatCount(value.length)} ${countNoun(value.length, 'value', 'values')}`;
  return Number.isInteger(value) ? formatCount(value) : formatSignificant(value, 4);
}

/** A table cell as text: a number to four figures (a whole one whole), nothing as blank. */
function cellWords(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? formatCount(value) : formatSignificant(value, 4);
  return String(value);
}

/** Who marks a cell on the plot for the Computed row (`cell-pick.js` `markCell`): a result's root while its details are open. */
const ROOT_MARKER = 'computed-details';

/**
 * The cell a mounted result names as one cell (an element whose structure
 * is one cell, `uns['iroot']`): its original position, as the store said it
 * of the element; null where it names none.
 *
 * @param {{elements: ReadonlyArray<{structure: string, about?: {value?: unknown}}>}|undefined} result
 * @returns {number|null}
 */
export function rootCellOf(result) {
  const element = result?.elements.find(each => STRUCTURES[each.structure]?.form === 'cell');
  const cell = element?.about?.value;
  return Number.isSafeInteger(cell) && /** @type {number} */ (cell) >= 0 ? /** @type {number} */ (cell) : null;
}


/**
 * Fill a table's body in chunks of rows (the first at once, so it is never
 * shown empty), the rest one task each; answers what stops it.
 */
function fillRows(tbody, rows) {
  let at = 0;
  let timer = null;
  const chunk = () => {
    const end = Math.min(rows.length, at + TABLE_CHUNK_ROWS);
    for (; at < end; at++) {
      const line = document.createElement('tr');
      for (const value of rows[at]) {
        const cell = document.createElement('td');
        cell.textContent = cellWords(value);
        line.append(cell);
      }
      tbody.append(line);
    }
    timer = at < rows.length ? setTimeout(chunk, 0) : null;
  };
  chunk();
  return () => { if (timer !== null) clearTimeout(timer); };
}

/** A table of a diagnostic's numbers (or a list of a result's), its header and its rows; `stop` ends a fill still going. */
function tableOf(columns, rows) {
  const table = document.createElement('table');
  table.className = 'analysis-stats-table compute-table';
  const head = document.createElement('thead');
  const line = document.createElement('tr');
  for (const column of columns) {
    const cell = document.createElement('th');
    cell.textContent = column;
    line.append(cell);
  }
  head.append(line);
  const body = document.createElement('tbody');
  table.append(head, body);
  return { table, stop: fillRows(body, rows) };
}

/**
 * The draws of one result's diagnostics, one at a time: a draw asked stops
 * the one under way (a newer pick supersedes it), and `stop` stops the last
 * (its details closed, or drawn anew), so no read of a diagnostic nobody
 * waits for is left running (`compute.diagnostic` takes the signal to the
 * reads and the selections it starts).
 *
 * @param {{diagnostic: (name: string, id: string, options: {choice: Record<string, string>, signal: AbortSignal}) => Promise<any>}} compute
 * @param {string} name - The result, as `compute.result` names it
 */
export function diagnosticDraws(compute, name) {
  /** @type {AbortController|null} */
  let reading = null;
  return {
    /**
     * One diagnostic drawn with these picks; `stopped` when a newer draw or `stop` stopped it.
     *
     * @param {string} id
     * @param {Record<string, string>} choice
     * @returns {Promise<{stopped: true}|{stopped: false, diagnostic: import('../diagnostics.js').Diagnostic|null}>}
     */
    async draw(id, choice) {
      cancel(reading, 'superseded', 'A newer pick of the diagnostic is drawn instead.');
      const controller = new AbortController();
      reading = controller;
      try {
        const diagnostic = await compute.diagnostic(name, id, { choice, signal: controller.signal });
        return controller.signal.aborted ? { stopped: true } : { stopped: false, diagnostic };
      } catch (error) {
        if (controller.signal.aborted && isCancellation(error)) return { stopped: true };
        throw error;
      } finally {
        if (reading === controller) reading = null;
      }
    },
    /** Stop the draw under way, if one is. */
    stop() {
      cancel(reading, 'closed', 'The diagnostic is no longer shown.');
      reading = null;
    },
  };
}

/**
 * What a result's row in the list is drawn from: its node and its open
 * details are kept while this is the same, and drawn anew when it changes.
 * It is the whole row (`results.js` `rowOf`: its name, state, title, cells,
 * keys, elements, stale reasons and what Run again asks), so nothing the row
 * shows can change without drawing it again, but what was computed from it:
 * a row reads that when asked (Remove), and only a diagnostic that reads it
 * (`reads.dependants`) is drawn again when it changes.
 *
 * @param {{dependants: unknown} & Record<string, unknown>} row
 * @returns {string}
 */
export function rowDrawnFrom(row) {
  const { dependants: _dependants, ...drawnFrom } = row;
  return JSON.stringify(drawnFrom);
}

/**
 * @param {object} options
 * @param {{queue: any, results: Function, result: Function, diagnostic: (name: string, id: string, options: {choice: Record<string, string>, signal: AbortSignal}) => Promise<any>,
 *   showActions: Function, make: Function}} options.compute
 * @param {{dispatch: Function}} options.actions
 * @param {{subscribe: Function, value: Function}} options.computed - The computed data: its value names each result's root
 * @param {() => ({subscribe: Function, active?: {steps: Map<string, any>, groups: Map<string, {name: string}>}}|null)} options.getHistory - The open dataset's history, whose steps and moves change what is out of date and whose steps say who added an array
 * @param {{setCellMarker: (key: string, cell: number|null) => void}} options.viewer - The plot, where a result's root is marked
 * @param {{cellIdentity: any}} options.state - The open cells, which a marked cell is found among
 * @returns {{mount: (container: HTMLElement) => void, shown: (inSight: boolean) => void, unmount: () => void}}
 */
export function createComputedList({ compute, actions, computed, getHistory, viewer, state }) {
  /**
   * The results whose details are open, by id: kept while the page lives, also while a move or a load leaves a
   * result out for a moment (it opens as it was when it is back).
   */
  const open = new Set();
  /**
   * What each result's diagnostics show, by its id: the plot chosen, the picks and their values, the notes. Page
   * chrome kept while the page lives, so details drawn again show their controls at once, before the plot is.
   * @type {Map<string, {chosen: string, choice: Record<string, string>, picks: Array<any>, notes: string[]}>}
   */
  const shownDiagnostics = new Map();
  let mounted = null;

  function mount(container) {
    const abort = new AbortController();
    const root = document.createElement('div');
    root.className = 'compute-computed';
    const queue = document.createElement('ol');
    queue.className = 'compute-queue';
    queue.setAttribute('aria-label', 'Computations under way');
    const list = document.createElement('ul');
    list.className = 'compute-results';
    list.setAttribute('aria-label', 'Computed results');
    const empty = createEmptyState('Nothing is computed yet.');
    root.append(queue, list, empty);
    container.append(root);

    /** Dispatch one action from a button, as every control does: a refusal is said once, in the app's own place. */
    const act = (type, params) => { void dispatchFromControl(type, params, { category: 'analysis' }); };

    /** Dispatch a show-action (`landing.js` `dispatchShowAction`); one refused is said once and stops the rest. */
    const actShows = shows => {
      void dispatchShowAction(shows, (type, params) => dispatchFromControl(type, params, { category: 'analysis' }), getHistory());
    };

    /** The roots of the results whose details are open, by id, the one opened last last: it is the one marked. */
    const roots = new Map();
    const markRoot = () => {
      const shown = [...roots.values()].at(-1) ?? null;
      markCell({ viewer, state }, ROOT_MARKER, shown);
    };
    /** Mark the root of `row` while its details are drawn, if it names one. */
    function rootPart(row) {
      const cell = rootCellOf(computed.value().results.find(result => result.id === row.id));
      if (cell === null) return;
      roots.delete(row.id);
      roots.set(row.id, cell);
      markRoot();
      holdFor(row.id, function release() {
        letGo(row.id, release);
        if (roots.get(row.id) !== cell) return;
        roots.delete(row.id);
        markRoot();
      });
    }

    /** Remove a result, asking first when others were computed from it as the list stands now. */
    function remove(drawnRow) {
      const row = compute.results().find(each => each.id === drawnRow.id) ?? drawnRow;
      if (row.dependants.length === 0) {
        act('compute.remove', { result: row.result });
        return;
      }
      showConfirmDialog({
        title: `Remove ${row.result}?`,
        message: `${row.dependants.length === 1 ? 'Another result was' : 'Other results were'} computed from it and ${row.dependants.length === 1 ? 'is' : 'are'} removed with it. Undo brings them back.`,
        details: row.dependants,
        confirmText: 'Remove all',
        onConfirm: () => act('compute.remove', { result: row.result, with_dependents: true }),
        onAlternative: undefined,
        onCancel: undefined,
      });
    }

    /** What a person can use of a pushed array: its kind, its size beside its cells, who pushed it, where it is. */
    function pushedRows(row, details) {
      const element = row.elements[0];
      const about = details.elementsAbout[0];
      const rows = [{ label: 'Kind', value: PUSHED_KINDS[element.lands] ?? upperFirst(row.title) }];
      if (element.lands === 'embedding' && about.shape.length === 2) rows.push({ label: 'Dimensions', value: formatCount(about.shape[1]) });
      // The step that added it says who did: a notebook by its language, an agent by its name.
      const steps = getHistory()?.active?.steps;
      const step = steps === undefined ? undefined : [...steps.values()].find(each => resultsMadeBy(each.outcome).includes(row.id));
      if (step !== undefined) rows.push({ label: 'Pushed by', value: authorOf(step.by, step.type).name });
      rows.push({ label: 'Written as', value: `${element.slot}['${element.key}']` });
      return rows.map(entry => factRow(entry.label, entry.value));
    }

    /**
     * What a diagnostic part drew and holds while its details are open: its
     * plot panels, the fills of its tables, the memory it counts.
     */
    const held = new Map();
    /** Hold `release` for the row `id` until it is called. */
    const holdFor = (id, release) => {
      if (!held.has(id)) held.set(id, new Set());
      held.get(id).add(release);
    };
    const letGo = (id, release) => held.get(id)?.delete(release);
    /** What each row's open details draw again when what was computed from it changes, by the row's id. */
    const followers = new Map();

    /**
     * A result's diagnostics: one preview at a time (a Plot select when it
     * has several), the picks above it, its notes, Expand. Nothing is
     * computed: a result whose values are not here says so, with Make.
     */
    function diagnosticsPart(row, details, body) {
      if (details.diagnostics.length === 0) return;
      const heading = document.createElement('div');
      heading.className = 'compute-detail-title compute-diagnostic-title';
      const title = document.createElement('span');
      const info = createInfoTip({ tip: 'compute-diagnostic', label: 'About diagnostics' });
      heading.append(title, info.button);
      body.append(heading, info.popover);
      if (!details.made) {
        title.textContent = details.diagnostics.length === 1 ? details.diagnostics[0].title : 'Diagnostics';
        const line = document.createElement('div');
        line.className = 'compute-diagnostic-missing';
        // The row's buttons hold Make, one control for the action: here only what stands where the plots would be.
        line.textContent = 'Not made yet';
        body.append(line);
        return;
      }
      const part = document.createElement('div');
      part.className = 'compute-diagnostic';
      const controls = document.createElement('div');
      controls.className = 'compute-diagnostic-controls';
      const notes = document.createElement('ul');
      notes.className = 'compute-detail-lines compute-diagnostic-notes';
      // The analyses' preview container, at the panel's width.
      const scroller = document.createElement('div');
      scroller.className = 'analysis-preview-container compute-diagnostic-scroll';
      const host = document.createElement('div');
      host.className = 'analysis-preview-plot-host compute-diagnostic-plot';
      scroller.append(host);
      part.append(controls, scroller, notes);
      body.append(part);

      const kept = shownDiagnostics.get(row.id);
      let chosen = details.diagnostics.find(each => each.id === kept?.chosen) ?? details.diagnostics[0];
      /** @type {Record<string, string>} */
      let choice = chosen.id === kept?.chosen ? { ...kept.choice } : {};
      /** @type {import('../diagnostics.js').Diagnostic|null} */
      let drawn = null;
      let asked = 0;
      let alive = true;
      const draws = diagnosticDraws(compute, row.result);
      const memoryPart = `compute diagnostic ${row.id}`;
      let stopSide = () => {};
      const panel = createPlotPanel({
        notifications: notices,
        fileName: () => diagnosticFileName(row.result, chosen.id),
        title: () => `${row.result} · ${chosen.title}`,
        // The preview has no room for a legend beside its points; the expanded view shows it.
        draw: ({ view }) => (drawn === null ? null : view === 'preview' ? { ...drawn.plot, options: { ...drawn.plot.options, legendPosition: 'none' } } : drawn.plot),
        controls: options => {
          options.replaceChildren(...picksOf(drawn?.picks ?? [], expandedPicks));
        },
        side: view => {
          const modal = /** @type {import('../../analysis/ui/components/plot-panel.js').ExpandedView} */ (view);
          stopSide();
          const table = drawn?.table ?? null;
          if (table === null) {
            modal._statsContent.replaceChildren();
            stopSide = () => {};
          } else {
            const made = tableOf(table.columns, table.rows);
            modal._statsContent.replaceChildren(made.table);
            stopSide = made.stop;
          }
          modal._annotationsContent.replaceChildren(...(drawn?.notes ?? []).map(note => Object.assign(document.createElement('p'), { textContent: note })));
        },
        table: () => (drawn?.table === null || drawn === null ? null : { name: diagnosticFileName(row.result, chosen.id), csv: tableCsv(drawn.table) }),
        isCurrent: () => alive,
        onClose: () => { stopSide(); stopSide = () => {}; },
      });
      // A diagnostic that marks what was computed from its result is drawn again when that changes; no other is.
      const follow = () => {
        if (chosen.dependants === true) void redraw();
      };
      if (!followers.has(row.id)) followers.set(row.id, new Set());
      followers.get(row.id).add(follow);
      const release = () => {
        alive = false;
        draws.stop();
        followers.get(row.id)?.delete(follow);
        stopSide();
        setWorkingSet(memoryPart, 0);
        letGo(row.id, release);
        return panel.destroy();
      };
      holdFor(row.id, release);

      /** The selects of the picks, by key, in the details and in the expanded view: kept while their pick is offered. */
      const inlinePicks = new Map();
      const expandedPicks = new Map();
      /**
       * The fields of what a diagnostic offers to choose (`picks`), each drawing it again when changed: a pick
       * offered again keeps its select, its options changed only where they differ.
       */
      function picksOf(picks, held) {
        for (const key of [...held.keys()]) if (!picks.some(pick => pick.key === key)) held.delete(key);
        return picks.map(pick => {
          let entry = held.get(pick.key);
          if (entry === undefined) {
            const select = createSelect({ name: `compute-diagnostic-${pick.key}`, options: pick.options });
            select.addEventListener('change', () => {
              choice = { ...choice, [pick.key]: select.value };
              void redraw();
            }, { signal: abort.signal });
            entry = { select, field: createField({ label: pick.label, control: select, className: 'field-select' }) };
            held.set(pick.key, entry);
          }
          const { select } = entry;
          const same = select.options.length === pick.options.length && pick.options.every((option, at) => select.options[at].value === option.value && select.options[at].textContent === option.label);
          if (!same) select.replaceChildren(...pick.options.map(option => Object.assign(document.createElement('option'), { value: option.value, textContent: option.label })));
          select.value = pick.value;
          return entry.field;
        });
      }

      /** The controls and notes above and under the preview, as `shown` says them. */
      function showControls(shown) {
        const fields = [...(details.diagnostics.length > 1 ? [plotChooser] : []), ...picksOf(shown.picks, inlinePicks)];
        if (fields.length !== controls.children.length || fields.some((field, at) => controls.children[at] !== field)) controls.replaceChildren(...fields);
        notes.replaceChildren(...shown.notes.map(note => Object.assign(document.createElement('li'), { textContent: note })));
        notes.hidden = shown.notes.length === 0;
      }

      /** The memory a drawn diagnostic holds: the arrays of its pages, or of its one page's matrix (a heatmap's). */
      const bytesOf = plot => {
        const pages = Array.isArray(plot.pageData) ? plot.pageData : [plot.pageData, plot.pageData.matrix ?? {}];
        return pages.reduce((sum, page) => sum + Object.values(page).reduce((part, value) => part + (ArrayBuffer.isView(value) ? typedArrayBytes(value) : 0), 0), 0);
      };

      async function redraw() {
        const at = ++asked;
        try {
          const read = await draws.draw(chosen.id, choice);
          if (read.stopped === true || at !== asked || !alive) return;
          const next = read.diagnostic;
          if (next === null) {
            // Let go since the details opened: drawn again, it offers Make.
            void release();
            panelOf(row)?.replaceChildren(detailsOf(row));
            return;
          }
          drawn = next;
          choice = Object.fromEntries(next.picks.map(pick => [pick.key, pick.value]));
          shownDiagnostics.set(row.id, { chosen: chosen.id, choice, picks: next.picks, notes: next.notes });
          showControls(next);
          setWorkingSet(memoryPart, bytesOf(next.plot));
          await panel.render({ host, height: previewHeight(next.plot.plotType), isCurrent: () => at === asked && alive });
          if (panel.modal !== null) await panel.redrawExpanded();
        } catch (error) {
          if (!alive || isCancellation(error)) return;
          reportActionFailure(error, { category: 'analysis' });
        }
      }

      const plotSelect = createSelect({ name: 'compute-diagnostic-plot', options: details.diagnostics.map(each => ({ value: each.id, label: each.title })) });
      plotSelect.value = chosen.id;
      plotSelect.addEventListener('change', () => {
        chosen = details.diagnostics.find(each => each.id === plotSelect.value) ?? chosen;
        title.textContent = chosen.title;
        choice = {};
        void redraw();
      }, { signal: abort.signal });
      const plotChooser = createField({ label: 'Plot', control: plotSelect, className: 'field-select' });
      title.textContent = chosen.title;
      // Drawn again (the list changed), its controls stand at once as they were; the plot follows.
      showControls(kept !== undefined && kept.chosen === chosen.id ? kept : { picks: [], notes: [] });
      // Expand under the preview, as an analysis's: beside the heading it would not leave the title its line.
      const expand = panel.expandButton();
      expand.classList.add('compute-diagnostic-expand');
      const below = document.createElement('div');
      below.className = 'compute-diagnostic-actions';
      below.append(expand);
      scroller.after(below);
      void redraw();
    }

    /** A result's numbers: each in the table, and a list of numbers also as a table of its own, opened by a click. */
    function numbersPart(row, details, body, table) {
      table('Numbers', details.summaryRows.map(entry => factRow(entry.label, entry.unit === null ? numberWords(entry.value) : `${numberWords(entry.value)} ${entry.unit}`)));
      for (const entry of details.summaryRows.filter(each => Array.isArray(each.value))) {
        const list = createDisclosure({ title: entry.label, description: numberWords(entry.value), className: 'disclosure-inline compute-numbers-list' });
        let stop = () => {};
        list.header.addEventListener('click', () => {
          if (list.content.childElementCount > 0) return;
          const made = tableOf(['', entry.label], entry.value.map((value, at) => [at + 1, value]));
          list.content.append(made.table);
          stop = made.stop;
        }, { signal: abort.signal });
        holdFor(row.id, function release() {
          stop();
          letGo(row.id, release);
        });
        body.append(list.root);
      }
    }

    function detailsOf(row) {
      const details = compute.result(row.result);
      const body = document.createElement('div');
      body.className = 'compute-result-details';
      const table = (title, rows) => {
        if (rows.length === 0) return;
        const heading = document.createElement('p');
        heading.className = 'compute-detail-title';
        heading.textContent = title;
        const facts = document.createElement('dl');
        facts.className = 'fact-list';
        renderFactList(facts, rows);
        body.append(heading, facts);
      };
      const sentences = (title, lines) => {
        if (lines.length === 0) return;
        const heading = document.createElement('p');
        heading.className = 'compute-detail-title';
        heading.textContent = title;
        const items = document.createElement('ul');
        items.className = 'compute-detail-lines';
        for (const line of lines) {
          const item = document.createElement('li');
          item.textContent = line;
          items.append(item);
        }
        body.append(heading, items);
      };
      sentences('Before relying on it', [...details.staleReasons, ...details.notes]);
      rootPart(row);
      diagnosticsPart(row, details, body);
      numbersPart(row, details, body, table);
      if (row.asked === null) {
        // An array handed over (a notebook's embedding or graph) was computed from nothing here: its details say
        // what it is, how large and who handed it over. The digests its recipe records are for the store and for
        // an agent (`compute.result`), not for a person.
        table('Pushed array', pushedRows(row, details));
      } else {
        // Every element it wrote, one a line: a QC result writes a dozen columns.
        table('Written as', [{ label: formatCountOf(details.elementsAbout.length, 'element'), lines: details.elementsAbout.map(about => `${about.modality === null ? '' : `${about.modality}:`}${about.slot}['${about.key}']`) }]);
        // A long value (the keys a result was written as) takes the table's whole width under its label; beside
        // it, it would stand in a column a few letters wide in the narrowest sidebar.
        table('Computed from', details.recipe.map(entry => factRow(entry.name, entry.value)));
      }
      // A pushed array stands for nothing: it has no line.
      if (details.reference !== null) {
        const heading = document.createElement('p');
        heading.className = 'compute-detail-title';
        heading.textContent = `In ${details.reference}`;
        const code = document.createElement('code');
        code.className = 'compute-reference-line';
        code.textContent = details.referenceLine;
        body.append(heading, code);
        sentences(`Where it differs from ${details.reference}`, details.differsFromReference);
      }
      return body;
    }

    /** The details panel of a row drawn now, or null. */
    const panelOf = row => /** @type {HTMLElement|null} */ ([...list.children].find(item => /** @type {HTMLElement} */ (item).dataset.result === row.result)?.querySelector('.compute-result-panel') ?? null);

    /** Let go of what a row's open details hold (its plots, its tables, its memory). */
    const releaseRow = id => Promise.all([...(held.get(id) ?? [])].map(release => release()));
    /** The same of every row. */
    const releaseAll = () => Promise.all([...held.keys()].map(releaseRow));

    function resultItem(row) {
      const item = document.createElement('li');
      item.className = 'compute-result';
      item.dataset.result = row.result;
      item.dataset.state = row.state;
      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'compute-result-header';
      const panelId = createDomId('compute-result');
      header.setAttribute('aria-controls', panelId);
      header.setAttribute('aria-expanded', String(open.has(row.id)));
      const name = document.createElement('span');
      name.className = 'compute-result-name';
      name.textContent = row.result;
      const state = document.createElement('span');
      state.className = 'compute-result-state';
      state.textContent = STATE_WORDS[row.state];
      const about = document.createElement('span');
      about.className = 'compute-result-about';
      about.textContent = upperFirst(row.title);
      header.append(name, about, state);
      const panel = document.createElement('div');
      panel.id = panelId;
      panel.className = 'compute-result-panel';
      panel.hidden = !open.has(row.id);
      const fill = () => {
        if (panel.childElementCount > 0) return;
        const buttons = document.createElement('div');
        buttons.className = 'compute-result-actions';
        // Asked again at the click: what shows an element names the view in focus then.
        const now = (shows, at) => compute.showActions(row)[at] ?? shows;
        const offered = compute.showActions(row);
        // What shows one element (Show, Color by) is its own button; a data mapping's use of one (as the latent space,
        // the graph, the highly variable genes) and more than one action are the Use menu: the line holds three
        // buttons at the narrowest sidebar whatever the method writes.
        if (offered.length === 1 && offered[0].type !== 'mapping.set') {
          const [shows] = offered;
          buttons.append(createButton({ label: shows.label, variant: 'quiet-primary', ariaLabel: `${shows.label}: ${row.result}`, onClick: () => actShows(now(shows, 0)) }));
        } else if (offered.length > 0) {
          const use = createButton({ label: 'Use', variant: 'quiet-primary', ariaLabel: `Use ${row.result}`, shape: 'caret-down' });
          use.setAttribute('aria-haspopup', 'menu');
          use.setAttribute('aria-expanded', 'false');
          use.addEventListener('click', () => {
            openMenu({
              anchor: use,
              label: `Use ${row.result}`,
              items: compute.showActions(row).map(shows => ({ label: `${shows.label} ${shows.name}`, run: () => actShows(shows) })),
            });
          }, { signal: abort.signal });
          buttons.append(use);
        }
        if (row.state === STATES.notMade) {
          // Its values are not in this browser: Make computes them from its recipe, where Run again would record a step.
          buttons.append(createButton({
            label: 'Make', variant: 'quiet', ariaLabel: `Make ${row.result}`,
            onClick: () => compute.make(row.id).catch(error => reportActionFailure(error, { category: 'analysis' })),
          }));
        } else if (row.asked !== null && row.asked !== undefined && String(row.asked.type).startsWith('compute.')) {
          // A result pushed from a notebook was asked for by no method: there is nothing to run again.
          buttons.append(createButton({ label: 'Run again', variant: 'quiet', ariaLabel: `Run ${row.result} again`, onClick: () => act(row.asked.type, row.asked.params) }));
        }
        buttons.append(createButton({ label: 'Remove', variant: 'quiet', ariaLabel: `Remove ${row.result}`, className: 'compute-result-remove', onClick: () => remove(row) }));
        panel.append(buttons, detailsOf(row));
      };
      if (!panel.hidden) fill();
      header.addEventListener('click', () => {
        const expanded = !open.has(row.id);
        if (expanded) open.add(row.id);
        else open.delete(row.id);
        header.setAttribute('aria-expanded', String(expanded));
        if (expanded) fill();
        else {
          // Closed, its details hold nothing: drawn again when it opens.
          void releaseRow(row.id);
          panel.replaceChildren();
        }
        panel.hidden = !expanded;
      }, { signal: abort.signal });
      item.append(header, panel);
      return item;
    }

    function queueItem(run) {
      const item = document.createElement('li');
      item.className = 'compute-queue-run';
      item.dataset.run = run.id;
      const line = document.createElement('span');
      line.className = 'compute-queue-line';
      line.textContent = queueLine(run);
      // An icon here: a run's line and a Cancel in words do not fit the narrowest sidebar together.
      item.append(line, createIconButton({ label: `Cancel ${run.title}`, icon: ICONS.close, className: 'compute-cancel', onClick: () => compute.queue.cancelRun(run.id) }));
      return item;
    }

    /** Each row's item as drawn, by the result's id, with what it was drawn from (`rowDrawnFrom`) and its dependants. */
    const items = new Map();
    function draw() {
      const rows = compute.results();
      const runs = compute.queue.state().runs;
      // The queue's line moves several times a second; the results are drawn again only when one of them changed.
      const lines = /** @type {NodeListOf<HTMLElement>} */ (queue.querySelectorAll('.compute-queue-run'));
      if (lines.length === runs.length && runs.every((run, at) => lines[at].dataset.run === run.id)) {
        runs.forEach((run, at) => { lines[at].querySelector('.compute-queue-line').textContent = queueLine(run); });
      } else {
        queue.replaceChildren(...runs.map(queueItem));
      }
      queue.hidden = runs.length === 0;
      // A row that did not change keeps its node and what its open details hold (a diagnostic drawn of every cell
      // is not drawn again because another result landed); a changed, new or gone row's details are let go.
      const changed = rows.length !== items.size || rows.some(row => items.get(row.id)?.from !== rowDrawnFrom(row));
      // A kept row whose dependants changed: the diagnostics that read them are drawn again, nothing else of it.
      for (const row of rows) {
        const item = items.get(row.id);
        const dependants = JSON.stringify(row.dependants);
        if (item === undefined || item.dependants === dependants) continue;
        item.dependants = dependants;
        if (item.from === rowDrawnFrom(row)) for (const follow of [...(followers.get(row.id) ?? [])]) follow();
      }
      if (changed) {
        const focused = /** @type {HTMLElement|null} */ (list.contains(document.activeElement) ? document.activeElement : null);
        const heldItem = /** @type {HTMLElement|null} */ (focused?.closest('.compute-result') ?? null);
        const held = heldItem?.dataset.result ?? null;
        const heldAt = heldItem === null ? -1 : [...list.children].indexOf(heldItem);
        const shownIds = new Set(rows.map(row => row.id));
        for (const [id, item] of [...items]) {
          const row = rows.find(each => each.id === id);
          if (shownIds.has(id) && item.from === rowDrawnFrom(row)) continue;
          void releaseRow(id);
          items.delete(id);
        }
        const wanted = rows.map(row => {
          if (!items.has(row.id)) items.set(row.id, { node: resultItem(row), from: rowDrawnFrom(row), dependants: JSON.stringify(row.dependants) });
          return items.get(row.id).node;
        });
        // In place: a kept row is not moved (it keeps the keyboard and its plot), the others go where the rows say.
        wanted.forEach((node, at) => { if (list.children[at] !== node) list.insertBefore(node, list.children[at] ?? null); });
        while (list.children.length > wanted.length) list.lastElementChild.remove();
        // A list drawn again keeps the keyboard where it was: on its row, or, when that row is gone (removed
        // from its own button), on the row that took its place, the last row, or the Computed row's header.
        if (held !== null && !list.contains(document.activeElement)) {
          const nodes = /** @type {HTMLElement[]} */ ([...list.children]);
          const next = nodes.find(item => item.dataset.result === held) ?? nodes[Math.min(heldAt, nodes.length - 1)] ?? null;
          const target = next?.querySelector('.compute-result-header') ?? root.closest('.analysis-mode')?.querySelector('.disclosure-header') ?? null;
          /** @type {HTMLElement|null} */ (target)?.focus({ preventScroll: true });
        }
      }
      list.hidden = rows.length === 0;
      empty.hidden = rows.length > 0 || runs.length > 0;
    }

    // The queue moves several times a second and a result lands at any
    // moment: a row or a queue entry drawn anew never lands under a press in
    // the list (`press-hold.js`).
    const holdForPress = createPressHold(root, abort.signal);
    const drawSoon = () => holdForPress(draw);
    // What is out of date changes with the history (a step, a move, an edit): the list follows the history of the
    // dataset shown, which exists from the dataset's first step on and is another one after another dataset.
    let followed = null;
    let unfollow = () => {};
    const follow = () => {
      const history = getHistory();
      if (history === followed) return;
      unfollow();
      followed = history;
      unfollow = history === null ? () => {} : history.subscribe(drawSoon);
    };
    const stops = [computed.subscribe(drawSoon), compute.queue.subscribe(drawSoon)];
    const show = () => {
      follow();
      draw();
    };
    show();
    mounted = {
      draw: show,
      unmount() {
        abort.abort();
        for (const stop of stops) stop();
        unfollow();
        void releaseAll();
        root.remove();
      },
    };
  }

  return {
    mount,
    shown: inSight => { if (inSight) mounted?.draw(); },
    unmount() {
      mounted?.unmount();
      mounted = null;
    },
  };
}
