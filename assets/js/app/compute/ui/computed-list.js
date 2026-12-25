/**
 * @fileoverview The Computed row of the Analysis panel: everything computed
 * for the open dataset, and what is being computed now.
 *
 * - **The queue** comes first, as an ordered list: the run under way, then
 *   the ones waiting in their order, each with a Cancel (an icon button)
 *   named for what it cancels.
 * - **What is from before a correction for batches** is one line above the
 *   results ("3 from before Harmony") with its button, Carry over, which
 *   computes them again on what the correction made (`carry-over.js`): there
 *   while the next steps read the correction and any is left. The Use menu of
 *   a correction holds the same, also of one the next steps do not read.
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
 *   beside it, PNG, SVG, PDF and the numbers as CSV
 *   (`analysis/ui/components/plot-panel.js`, as the analyses draw). Plotly loads
 *   when the first diagnostic is drawn; a result whose values are not here
 *   says "Not made yet" where its plots would be (its buttons' Make makes
 *   it: one control an action), and nothing is computed to draw it. One
 *   drawn in the view's colors (`reads.colors`) is drawn again when those
 *   change; any other stays as it is. What a diagnostic holds is page memory
 *   only while its details are open, and counted while it is. A gene its table names colors the view in focus.
 * - **Its buttons** stand on one line that never wraps (quiet buttons, as a
 *   list row's actions are everywhere) and dispatch actions, so each is a
 *   step like any other: the action that shows each of its elements
 *   (`compute.showActions`; one that shows an element, Show or Color by, is
 *   a button, and a data mapping's use of an element or more than one action
 *   is the menu "Use", so the line holds three buttons whatever the method
 *   writes; it ends with what the result says of the cells,
 *   `compute.cellActions`: the unsure ones highlighted, the flagged ones
 *   hidden; a table of the cells has no button but the searchable Color by
 *   under the line, below), Run again (the action it was
 *   asked by; for a result whose values are not here yet, Make, which
 *   computes those values and records nothing), Remove (which asks first
 *   when other results were computed from it, naming them). A refusal is said
 *   as any control's is. A show-action that needs the page in another state
 *   first (`landing.js` `showActions` `before`) dispatches those actions
 *   first, in order, each its own step, and the steps of one show are one
 *   group of the history (`dispatchShowAction`); one refused stops the rest.
 * - **Color by** under the buttons chooses a column of a table of the cells
 *   (the activity of each pathway or factor, the probability of each fate)
 *   by typing its name, as a gene is chosen: a table can hold over a
 *   thousand. It shows the column the view in focus is colored by, whatever
 *   colored it, and None clears the coloring. Beside it, where the columns
 *   are only numbered (gene programs), a button names the one shown, for
 *   every place that shows it (`field.rename`).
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

import { dispatchChoice, dispatchFromControl, reportActionFailure } from '../../actions/control-dispatch.js';
import { requireNewName, resolveField } from '../../actions/targets/fields.js';
import { plainSentence } from '../../actions/targets/names.js';
import { createResultLine } from '../../analysis/ui/components/result-line.js';
import { createPlotPanel } from '../../analysis/ui/components/plot-panel.js';
import { createSearchableSelector } from '../../analysis/ui/components/selectors.js';
import { notices } from '../../../utils/notices.js';
import { showConfirmDialog } from '../../ui/components/confirm-dialog.js';
import {
  ICONS, createButton, createDisclosure, createEmptyState, createField, createIconButton, createFactList, createInfoTip, createSelect,
} from '../../ui/components/controls.js';
import { holdBusy } from '../../ui/components/busy.js';
import { createResultTable } from '../../ui/components/result-table.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { createDomId } from '../../utils/dom-id.js';
import { obsmColumnRenamed } from '../../../data/obsm-column-fields.js';
import { InlineEditor } from '../../ui/components/inline-editor.js';
import { openMenu } from '../../ui/components/menu.js';
import { authorOf } from '../../ui/modules/state/model.js';
import { fieldRef } from '../../state/domains/fields.js';
import { setWorkingSet, typedArrayBytes } from '../../../data/memory-budget.js';
import { cancel, isCancellation } from '../../../utils/abort.js';
import { countNoun, formatCount, formatCountOf, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { writeText } from '../../utils/dom-utils.js';
import { markCell } from '../../ui/modules/cell-pick.js';
import { resultsMadeBy } from '../computed-value.js';
import { STATES } from '../results.js';
import { CELLS_APART_SHORT, againWords } from '../../analysis/shared/cells-taken.js';
import { untilDrawnOrWaiting } from '../../analysis/shared/plot-render-slot.js';
import { diagnosticFileName } from '../diagnostic-marks.js';
import { tableCsv } from '../diagnostics.js';
import { sameColors, viewColorParts } from '../diagnostic-reads.js';
import { STRUCTURES } from '../structures.js';
import { dispatchShowAction } from '../landing.js';
import { askCarryOver } from './carry-over.js';
import { askFollowUp } from './follow-up.js';
import { sayComputedAlready } from './computed-already.js';
import { queueLine, queueLineParts } from './family-row.js';
import { createPressHold } from '../../ui/core/press-hold.js';

/**
 * A diagnostic's preview height. Its width is the panel's at every sidebar width, as an analysis's preview is,
 * and each plot keeps room for the axes it draws (a second value axis too) within it.
 */
const DIAGNOSTIC_HEIGHT = 180;

/**
 * The preview height of a diagnostic of named rows: a heatmap, which keeps its columns' names and its color bar
 * under the cells (`gene-heatmap.js` `matrixRoom`), and bars that lie under each other.
 */
const ROWS_DIAGNOSTIC_HEIGHT = 320;

/** A diagnostic's preview height, by the plot it is drawn as. */
const previewHeight = ({ plotType, options }) => (plotType === 'gene-heatmap' || options.orientation === 'horizontal' ? ROWS_DIAGNOSTIC_HEIGHT : DIAGNOSTIC_HEIGHT);

/** A result's state as a person reads it. */
const STATE_WORDS = Object.freeze({
  [STATES.ready]: 'ready',
  [STATES.notMade]: 'not made yet',
  [STATES.outOfDate]: 'out of date',
  [STATES.valuesChanged]: 'values changed',
  [STATES.inputChanged]: 'input changed',
});

/** What a result that is ready and goes with the visit is called in its place; its details say why. */
const VISIT_ONLY_WORDS = 'this visit only';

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

/**
 * The rows of a details table, a value under its label where the two are long together (`LONG_VALUE`, `LONG_ROW`): a
 * label counts as long as the longest that has its value beside it, which the values' column begins after.
 *
 * @param {ReadonlyArray<[string, string]>} facts - Each label and its value
 * @returns {Array<{label: string, value?: string, lines?: string[]}>} Rows of `renderFactList`
 */
function factRows(facts) {
  const long = (letters, value) => value.length > LONG_VALUE || letters + value.length > LONG_ROW;
  const widest = facts.reduce((most, [label, value]) => (long(label.length, value) ? most : Math.max(most, label.length)), 0);
  return facts.map(([label, value]) => (long(Math.max(label.length, widest), value) ? { label, lines: [value] } : { label, value }));
}

/** A summary number as text: a count whole, a measure to four figures, a truth as yes or no, a list by its length. */
function numberWords(value, type = 'number') {
  if (type === 'share') return formatPercent(100 * value, { figures: 3 });
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) return `${formatCount(value.length)} ${countNoun(value.length, 'value', 'values')}`;
  return Number.isInteger(value) ? formatCount(value) : formatSignificant(value, 4);
}

/** What a result answers under one key, with its unit; names as they are listed. */
const summaryWords = ({ type, value, unit }) => (type === 'names' ? value.join(', ') || 'none' : unit === null ? numberWords(value, type) : `${numberWords(value)} ${unit}`);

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

/** The column of a diagnostic's table that names genes. */
const GENE_COLUMN = 'gene';

/**
 * A table of a diagnostic's numbers, in the order it gives them: a column
 * is of numbers where every value it has is one; `geneCell`, what stands for
 * a gene of its `GENE_COLUMN`.
 */
function tableOf(label, columns, rows, geneCell = null) {
  return createResultTable({
    label,
    columns: columns.map((title, at) => (rows.every(row => row[at] === null || row[at] === undefined || typeof row[at] === 'number')
      ? { key: title, title, number: row => row[at] ?? NaN, text: numberWords }
      : {
        key: title, title, words: row => String(row[at] ?? ''),
        ...(title === GENE_COLUMN && geneCell !== null ? { cell: row => geneCell(String(row[at] ?? '')) } : {}),
      })),
    rows,
  }).element;
}

/**
 * A gene of a table as an analysis's table has it: a button that colors the
 * view in focus by it (`colorBy`), or its name alone where the genes shown
 * (`fields`) have none of the name.
 *
 * @param {ReadonlyArray<{key: string, _isDeleted?: boolean}>} fields
 * @param {(field: object, pressed: HTMLElement) => void} colorBy
 */
function geneCells(fields, colorBy) {
  const shown = new Map(fields.filter(field => field._isDeleted !== true).map(field => [field.key, field]));
  return name => {
    const field = shown.get(name);
    const cell = document.createElement(field === undefined ? 'span' : 'button');
    cell.textContent = name;
    if (field === undefined) return cell;
    cell.setAttribute('type', 'button');
    cell.className = 'analysis-gene-link';
    cell.title = `Color cells by ${name}`;
    cell.addEventListener('click', () => colorBy(fieldRef(field, 'var'), cell));
    return cell;
  };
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
 * (`reads.dependants`) is drawn again when it changes; that it is of other
 * cells than are shown, which a filter being dragged changes at every step;
 * and that it goes with the visit, which ends when the browser's storage
 * answers, whatever a person has open of it: the words of these two are
 * written in place. Beside it, the correction Carry over would compute it
 * again on.
 *
 * @param {{dependants: unknown, otherCells?: unknown, visitOnly?: unknown} & Record<string, unknown>} row
 * @param {string|null} [carriedTo] - What the correction made (`X_pca_harmony`); null: it carries this result nowhere
 * @returns {string}
 */
export function rowDrawnFrom(row, carriedTo = null) {
  const { dependants: _dependants, otherCells: _otherCells, visitOnly: _visitOnly, ...drawnFrom } = row;
  return JSON.stringify([drawnFrom, carriedTo]);
}

/**
 * @param {object} options
 * @param {{queue: any, results: Function, otherCells: (id: string) => ({sentence: string}|null), result: Function, diagnostic: (name: string, id: string, options: {choice: Record<string, string>, signal: AbortSignal}) => Promise<any>,
 *   showActions: Function, cellActions: Function, carryOver: ReturnType<typeof import('../carry-over.js').createCarryOver>,
 *   followUps: ReturnType<typeof import('../follow-ups.js').createFollowUps>, make: Function}} options.compute
 * @param {{dispatch: Function}} options.actions
 * @param {{subscribe: Function, onLastingChange: Function, value: Function}} options.computed - The computed data: its value names each result's root
 * @param {() => ({subscribe: Function, active?: {steps: Map<string, any>, groups: Map<string, {name: string}>}}|null)} options.getHistory - The open dataset's history, whose steps and moves change what is out of date and whose steps say who added an array
 * @param {{setCellMarker: (key: string, cell: number|null) => void}} options.viewer - The plot, where a result's root is marked
 * @param {{cellIdentity: any, getVarFields: () => Array<any>, getActiveField: () => any, getGeneSample: () => {cells: number}|null, on: (event: string, listener: () => void) => () => void}} options.state -
 *   The open cells, which a marked cell is found among, and which of them the view shows (`visibility:changed`), the genes
 *   shown, which a gene of a table is, and what the view in focus is colored by
 * @returns {{mount: (container: HTMLElement) => void, shown: (inSight: boolean) => void, unmount: () => void}}
 */
export function createComputedList({ compute, actions, computed, getHistory, viewer, state }) {
  /**
   * The results whose details are open, by name: kept while the page lives, also while a move or a load leaves a
   * result out for a moment (it opens as it was when it is back), and by the one Run again puts in its place.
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
    const carry = document.createElement('div');
    carry.className = 'compute-carry';
    const carryLine = document.createElement('p');
    carryLine.className = 'compute-carry-line';
    /** What the mapped correction carries over, as drawn last (`carryOver.offered`). */
    let carries = null;
    const carryButton = createButton({ label: 'Carry over', variant: 'quiet-primary', onClick: () => { void askCarryOver(compute, carries.id, { getHistory }); } });
    carry.append(carryLine, carryButton);
    root.append(queue, carry, list, empty);
    container.append(root);

    /** Dispatch one action from a button, as every control does: a refusal is said once, in the app's own place. */
    const act = (type, params) => { void dispatchFromControl(type, params, { category: 'analysis' }); };

    const runAgain = async row => {
      sayComputedAlready(await dispatchFromControl(row.asked.type, row.asked.params, { category: 'analysis' }), row.title);
    };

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
        ofDataset: true,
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
      return factRows(rows.map(entry => [entry.label, entry.value]));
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
    /** What shows, in each row's open details, the column of a table the view in focus is colored by, by the row's id. */
    const colorFields = new Map();

    /**
     * The button that names the column of a numbered table the view is
     * colored by: a box in place of its Color by, holding its name now. Off
     * while the view is colored by none of them.
     *
     * @param {{fields: Array<{key: string, label: string}>}} shows - The table, as `showActions` offers it
     * @returns {{button: HTMLButtonElement, show: (key: string|null) => void}}
     */
    function nameButton(shows) {
      /** @type {{key: string, label: string}|null} */
      let named = null;
      const button = createIconButton({
        label: 'Name', icon: ICONS.rename,
        onClick: () => {
          const { key, label } = /** @type {{key: string, label: string}} */ (named);
          const { field, index } = resolveField(state, { source: 'obs', key });
          InlineEditor.create(/** @type {HTMLElement} */ (button.previousElementSibling), label, {
            validate: name => {
              try {
                requireNewName(state, 'obs', obsmColumnRenamed(field, name), index);
                return true;
              } catch (error) {
                return plainSentence(error.message);
              }
            },
            onSave: name => act('field.rename', { field: { source: 'obs', key }, name }),
          });
        },
      });
      return {
        button,
        show(key) {
          named = shows.fields.find(each => each.key === key) ?? null;
          button.disabled = named === null;
          const words = named === null ? 'Color by one of these to name it' : `Name ${named.label}`;
          button.title = words;
          button.setAttribute('aria-label', words);
        },
      };
    }

    /**
     * The tables of the cells a row holds, each a Color by of its columns
     * (`landing.js` `showActions` `fields`); one table's is named by its
     * label alone, several by their keys too.
     */
    function colorPart(row, panel) {
      const tables = () => compute.showActions(row).filter(shows => shows.fields !== undefined);
      const offered = tables();
      if (offered.length === 0) return;
      const selectors = offered.map(shows => {
        const label = offered.length === 1 ? shows.label : `${shows.label} ${shows.name}`;
        const selector = createSearchableSelector({
          entries: shows.fields,
          selectedValue: shows.shown ?? '',
          label,
          ariaLabel: label,
          id: createDomId('compute-color-by'),
          onChange: key => {
            const field = key === '' ? null : { source: 'obs', key };
            const shown = () => (tables().find(each => each.name === shows.name)?.shown ?? null) === (field?.key ?? null);
            void dispatchChoice('color.by', { field }, shown, () => dispatchFromControl('color.by', { field }, { category: 'analysis' }));
          },
          nothingListed: `${shows.name} holds no column.`,
          nothingMatches: typed => `${typed} is not in ${shows.name}.`,
        });
        const nameIt = row.columns === null ? null : nameButton(shows);
        if (nameIt !== null) {
          // The box and its button on one line, as the field menus have theirs.
          const box = selector.root.querySelector('.searchable-dropdown');
          const line = document.createElement('div');
          line.className = 'field-selector-row';
          box.replaceWith(line);
          line.append(box, nameIt.button);
        }
        panel.append(selector.root);
        return {
          name: shows.name,
          show: key => {
            selector.select(key ?? '');
            nameIt?.show(key);
          },
        };
      });
      const show = () => {
        const now = tables();
        for (const each of selectors) each.show(now.find(({ name }) => name === each.name)?.shown ?? null);
      };
      show();
      colorFields.set(row.id, show);
      holdFor(row.id, function release() {
        letGo(row.id, release);
        colorFields.delete(row.id);
      });
    }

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
          const table = drawn?.table ?? null;
          const geneCell = table?.columns.includes(GENE_COLUMN) ? geneCells(state.getVarFields(), (field, pressed) => {
            void panel.colorMap(pressed, pressed.textContent ?? '', how => dispatchFromControl('color.by', { field }, { category: 'analysis', ...how }));
          }) : null;
          modal._statsContent.replaceChildren(...(table === null ? [] : [tableOf(chosen.title, table.columns, table.rows, geneCell)]));
          modal._annotationsContent.replaceChildren(...(drawn?.notes ?? []).map(note => Object.assign(document.createElement('p'), { textContent: note })));
        },
        table: () => (drawn?.table === null || drawn === null ? null : { name: diagnosticFileName(row.result, chosen.id), csv: tableCsv(drawn.table) }),
        toFigure: how => /** @type {Promise<{outcome: {letter: string|null, title: string}}|null>} */ (dispatchFromControl('figure.panel.add', {
          result: row.result, diagnostic: chosen.id, ...(Object.keys(choice).length === 0 ? {} : { pick: Object.entries(choice).map(([key, value]) => ({ key, value })) }),
        }, how)),
        isCurrent: () => alive,
        otherVersion: () => row.otherVersion,
        // A row that changes is drawn anew, its pictures with it, so what it says here holds while the view is open.
        onOpen: view => {
          if (row.staleReasons.length === 0) return;
          const modal = /** @type {import('../../analysis/ui/components/plot-panel.js').ExpandedView} */ (view);
          const said = createResultLine({ tip: 'compute-diagnostic' });
          said.set({ text: STATE_WORDS[row.state], tone: 'warning', facts: [{ label: STATE_WORDS[row.state], value: row.staleReasons.join(' ') }] });
          modal._status.replaceChildren(said.root);
        },
      });
      // A diagnostic that marks what was computed from its result is drawn again when that changes, and one in the
      // view's colors when they do; no other is.
      const follow = what => {
        if (chosen[what] === true) void redraw();
      };
      if (!followers.has(row.id)) followers.set(row.id, new Set());
      followers.get(row.id).add(follow);
      const release = () => {
        alive = false;
        draws.stop();
        followers.get(row.id)?.delete(follow);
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
          if (pick.search === true) return searchedPick(pick, held);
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

      /** The field of a pick of a long list, found by its name; made again when its options are other ones. */
      function searchedPick(pick, held) {
        const listed = pick.options.map(option => option.value).join('\n');
        let entry = held.get(pick.key);
        if (entry?.listed !== listed) {
          const selector = createSearchableSelector({
            entries: pick.options.map(option => ({ key: option.value, label: option.label })),
            selectedValue: pick.value,
            required: true,
            label: pick.label,
            ariaLabel: pick.label,
            id: createDomId('compute-diagnostic-pick'),
            onChange: key => {
              if (key === choice[pick.key]) return;
              choice = { ...choice, [pick.key]: key };
              void redraw();
            },
            nothingListed: `No ${pick.label.toLowerCase()} to choose.`,
            nothingMatches: typed => `${typed} is not among them.`,
          });
          entry = { listed, select: selector.select, field: selector.root };
          held.set(pick.key, entry);
        }
        entry.select(pick.value);
        return entry.field;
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

      /** Read and draw it anew, in the details and in the expanded view; the part is busy until what was read is drawn. */
      const redraw = () => holdBusy(part, readAndDraw);

      async function readAndDraw() {
        const at = ++asked;
        try {
          const read = await draws.draw(chosen.id, choice);
          if (read.stopped === true || at !== asked || !alive) return;
          const next = read.diagnostic;
          // Its values let go since the details opened: the list, which is told of it, draws the row anew with Make once no
          // press is under way.
          if (next === null) return;
          drawn = next;
          choice = Object.fromEntries(next.picks.map(pick => [pick.key, pick.value]));
          shownDiagnostics.set(row.id, { chosen: chosen.id, choice, picks: next.picks, notes: next.notes });
          showControls(next);
          setWorkingSet(memoryPart, bytesOf(next.plot));
          // Out of sight (its section or row closed meanwhile) the preview is drawn once it is shown, whenever that is: nothing
          // is under way until then, and the expanded view does not wait for it.
          const { waits, drawing } = await untilDrawnOrWaiting(onWaiting => panel.render({
            host, height: previewHeight(next.plot), isCurrent: () => at === asked && alive, onWaiting,
          }));
          if (waits) void drawing.catch(notDrawn);
          if (panel.modal !== null) await panel.redrawExpanded();
        } catch (error) {
          notDrawn(error);
        }
      }

      function notDrawn(error) {
        if (!alive || isCancellation(error)) return;
        reportActionFailure(error, { category: 'analysis' });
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
      table('Numbers', factRows(details.summaryRows.map(entry => [entry.label, summaryWords(entry)])));
      for (const entry of details.summaryRows.filter(each => each.type === 'numbers')) {
        const list = createDisclosure({ title: entry.label, description: numberWords(entry.value), className: 'disclosure-inline compute-numbers-list' });
        list.header.addEventListener('click', () => {
          if (list.content.childElementCount > 0) return;
          list.content.append(tableOf(entry.label, ['Place', 'Value'], entry.value.map((value, at) => [at + 1, value])));
        }, { signal: abort.signal });
        body.append(list.root);
      }
    }

    /** Lines under a heading of a result's details; nothing where there are none. */
    function sentences(title, lines) {
      if (lines.length === 0) return [];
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
      return [heading, items];
    }

    /** What to know before relying on a result, written into its part of the details. */
    function writeRelying(part, details, carriedTo) {
      part.replaceChildren(...sentences('Before relying on it', [
        ...details.staleReasons,
        ...(carriedTo === null ? [] : [`Carry over computes it again on ${carriedTo} and keeps this one; Run again puts the new one in its place.`]),
        ...details.notes,
      ]));
    }

    function detailsOf(row, carriedTo) {
      const details = compute.result(row.result);
      const body = document.createElement('div');
      body.className = 'compute-result-details';
      const table = (title, rows) => {
        if (rows.length === 0) return;
        const heading = document.createElement('p');
        heading.className = 'compute-detail-title';
        heading.textContent = title;
        body.append(heading, createFactList(rows));
      };
      const relying = document.createElement('div');
      relying.className = 'compute-result-relying';
      body.append(relying);
      writeRelying(relying, details, carriedTo);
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
        table('Computed from', factRows(details.recipe.map(entry => [entry.name, entry.value])));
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
        body.append(...sentences(`Where it differs from ${details.reference}`, details.differsFromReference));
      }
      return body;
    }

    /** Let go of what a row's open details hold (its plots, its tables, its memory). */
    const releaseRow = id => Promise.all([...(held.get(id) ?? [])].map(release => release()));
    /** The same of every row. */
    const releaseAll = () => Promise.all([...held.keys()].map(releaseRow));

    /**
     * A row's item, and `say(now)`, which writes in place what changes while the row stays (`rowDrawnFrom`). `otherCells`:
     * whether it is of other cells than are shown, said in place of its state where it is ready, and with how many each is
     * above its open details. `visitOnly`: why it goes with the visit, said in place of its state too, and in its details.
     */
    function resultItem(row, carriedTo) {
      const item = document.createElement('li');
      item.className = 'compute-result';
      item.dataset.result = row.result;
      item.dataset.state = row.state;
      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'compute-result-header';
      const panelId = createDomId('compute-result');
      header.setAttribute('aria-controls', panelId);
      header.setAttribute('aria-expanded', String(open.has(row.result)));
      const name = document.createElement('span');
      name.className = 'compute-result-name';
      name.textContent = row.result;
      const state = document.createElement('span');
      state.className = 'compute-result-state';
      const others = document.createElement('p');
      others.className = 'compute-result-others';
      const said = { otherCells: row.otherCells, visitOnly: row.visitOnly };
      const say = (now = said) => {
        const written = said.visitOnly;
        const { otherCells: apart, visitOnly } = Object.assign(said, now);
        item.dataset.otherCells = String(apart !== null);
        writeText(state, row.state !== STATES.ready ? STATE_WORDS[row.state]
          : apart !== null ? CELLS_APART_SHORT : visitOnly !== null ? VISIT_ONLY_WORDS : STATE_WORDS[row.state]);
        others.hidden = apart === null;
        others.textContent = apart === null ? '' : `${apart.sentence} ${againWords(apart, 'Run again takes those.')}`;
        const relying = visitOnly === written ? null : item.querySelector('.compute-result-relying');
        if (relying !== null) writeRelying(relying, compute.result(row.result), carriedTo);
      };
      say();
      const about = document.createElement('span');
      about.className = 'compute-result-about';
      about.textContent = upperFirst(row.title);
      header.append(name, about, state);
      const panel = document.createElement('div');
      panel.id = panelId;
      panel.className = 'compute-result-panel';
      panel.hidden = !open.has(row.result);
      const fill = () => {
        if (panel.childElementCount > 0) return;
        const buttons = document.createElement('div');
        buttons.className = 'compute-result-actions';
        // Asked again at the click: what shows an element names the view in focus then.
        const uses = () => [...compute.showActions(row).filter(shows => shows.fields === undefined), ...compute.cellActions(row)];
        const now = (shows, at) => uses()[at] ?? shows;
        const offered = uses();
        const carriesOver = () => compute.carryOver.offered(row.id);
        const follows = () => compute.followUps.offered(row.id);
        // What shows one element (Show, Color by) is its own button; a data mapping's use of one (as the latent space,
        // the graph, the highly variable genes) and more than one action are the Use menu: the line holds three
        // buttons at the narrowest sidebar whatever the method writes.
        if (offered.length === 1 && offered[0].type !== 'mapping.set' && carriesOver() === null && follows() === null) {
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
              items: [
                ...uses().map(shows => ({ label: `${shows.label} ${shows.name}`, run: () => actShows(shows) })),
                ...(carriesOver() === null ? [] : [{ label: 'Carry over earlier results', run: () => { void askCarryOver(compute, row.id, { getHistory }); } }]),
                ...(follows() === null ? [] : [{ label: follows().title, run: () => { void askFollowUp(compute, row.id, { getHistory }); } }]),
              ],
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
          const again = createButton({ label: 'Run again', variant: 'quiet', ariaLabel: `Run ${row.result} again`, onClick: () => runAgain(row) });
          setControlAvailability(again, row.notAgain);
          buttons.append(again);
        }
        buttons.append(createButton({ label: 'Remove', variant: 'quiet', ariaLabel: `Remove ${row.result}`, className: 'compute-result-remove', onClick: () => remove(row) }));
        panel.append(buttons, others);
        colorPart(row, panel);
        panel.append(detailsOf(row, carriedTo));
      };
      if (!panel.hidden) fill();
      header.addEventListener('click', () => {
        const expanded = !open.has(row.result);
        if (expanded) open.add(row.result);
        else open.delete(row.result);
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
      return { node: item, say };
    }

    function queueItem(run) {
      const item = document.createElement('li');
      item.className = 'compute-queue-run';
      item.dataset.run = run.id;
      const line = document.createElement('span');
      line.className = 'compute-queue-line';
      line.textContent = queueLine(run);
      line.dataset.fullText = queueLineParts(run).full;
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
      carries = compute.carryOver.offered();
      carry.hidden = carries === null;
      if (carries !== null) {
        // The rows below it: a graph of the file that is made again too has none, and the dialog names it.
        carryLine.textContent = `${formatCount(rows.filter(row => carries.ids.includes(row.id)).length)} from before ${carries.title}`;
        carryButton.setAttribute('aria-label', `Carry over to ${carries.title}`);
      }
      /** What a row is drawn from: its own facts, and whether Carry over computes it again. */
      const carriedTo = row => (carries?.ids.includes(row.id) === true ? carries.to : null);
      const drawnFrom = row => rowDrawnFrom(row, carriedTo(row));
      // A row that did not change keeps its node and what its open details hold (a diagnostic drawn of every cell
      // is not drawn again because another result landed); a changed, new or gone row's details are let go.
      const changed = rows.length !== items.size || rows.some(row => items.get(row.id)?.from !== drawnFrom(row));
      // A kept row whose dependants changed: the diagnostics that read them are drawn again, nothing else of it.
      for (const row of rows) {
        const item = items.get(row.id);
        const dependants = JSON.stringify(row.dependants);
        if (item === undefined || item.dependants === dependants) continue;
        item.dependants = dependants;
        if (item.from === drawnFrom(row)) for (const follow of [...(followers.get(row.id) ?? [])]) follow('dependants');
      }
      if (changed) {
        const focused = /** @type {HTMLElement|null} */ (list.contains(document.activeElement) ? document.activeElement : null);
        const heldItem = /** @type {HTMLElement|null} */ (focused?.closest('.compute-result') ?? null);
        const held = heldItem?.dataset.result ?? null;
        const heldAt = heldItem === null ? -1 : [...list.children].indexOf(heldItem);
        const shownIds = new Set(rows.map(row => row.id));
        for (const [id, item] of [...items]) {
          const row = rows.find(each => each.id === id);
          if (shownIds.has(id) && item.from === drawnFrom(row)) continue;
          void releaseRow(id);
          items.delete(id);
        }
        const wanted = rows.map(row => {
          if (!items.has(row.id)) items.set(row.id, { ...resultItem(row, carriedTo(row)), from: drawnFrom(row), dependants: JSON.stringify(row.dependants) });
          return items.get(row.id).node;
        });
        // In place: a kept row is not moved (it keeps the keyboard and its plot), the others go where the rows say.
        wanted.forEach((node, at) => { if (list.children[at] !== node) list.insertBefore(node, list.children[at] ?? null); });
        while (list.children.length > wanted.length) list.lastElementChild.remove();
        // A list drawn again keeps the keyboard where it was: on its button (Run again) or its row, or, when that row
        // is gone (removed from its own button), on the row that took its place, the last row, or the Computed row's
        // header.
        if (held !== null && !list.contains(document.activeElement)) {
          const nodes = /** @type {HTMLElement[]} */ ([...list.children]);
          const same = nodes.find(item => item.dataset.result === held) ?? null;
          const next = same ?? nodes[Math.min(heldAt, nodes.length - 1)] ?? null;
          const button = [...(same?.querySelectorAll('.compute-result-actions > button') ?? [])].find(each => each.getAttribute('aria-label') === focused.getAttribute('aria-label'));
          const target = button ?? next?.querySelector('.compute-result-header') ?? root.closest('.analysis-mode')?.querySelector('.disclosure-header') ?? null;
          /** @type {HTMLElement|null} */ (target)?.focus({ preventScroll: true });
        }
      }
      for (const { id, otherCells, visitOnly } of rows) items.get(id).say({ otherCells, visitOnly });
      for (const show of colorFields.values()) show();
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
    // What is drawn in the view's colors is drawn again once they are others: another field, another view in focus,
    // a category given a color. So is what draws a gene, once genes are read for more cells.
    const shownIn = () => [state.getGeneSample()?.cells ?? null, ...viewColorParts(state)];
    let shown = shownIn();
    const recolored = () => {
      const now = shownIn();
      if (sameColors(now, shown)) return;
      shown = now;
      for (const held of followers.values()) for (const follow of [...held]) follow('colors');
    };
    // The view shows other cells: beside its colors, nothing of a result changes but what is said of its cells.
    const sayAllOthers = () => { for (const [id, item] of items) item.say({ otherCells: compute.otherCells(id) }); };
    const stops = [
      ...['field:changed', 'visibility:changed', 'colors:changed', 'gene-sample:changed'].map(event => state.on(event, recolored)), state.on('visibility:changed', sayAllOthers),
      computed.subscribe(drawSoon), computed.onLastingChange(drawSoon), compute.queue.subscribe(drawSoon), compute.carryOver.subscribe(drawSoon), compute.followUps.subscribe(drawSoon),
    ];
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
