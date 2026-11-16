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
 * - **A row opens its details**: what it was computed from as a table, the
 *   numbers its method answers, the scanpy line that asks for the same, where
 *   it differs from scanpy, and what to know before relying on it.
 * - **Its buttons** stand on one line that never wraps (quiet buttons, as a
 *   list row's actions are everywhere) and dispatch actions, so each is a
 *   step like any other: the action that shows each of its elements
 *   (`compute.showActions`), Run again (the action it was asked by; for a
 *   result whose values are not here yet, Make, which computes those values
 *   and records nothing), Remove (which asks first when other results were
 *   computed from it, naming them). A refusal is said as any control's is.
 *
 * The list is drawn again from `compute.results()` and the queue's state
 * whenever the computed data, the history or the queue says something
 * changed; reading them costs nothing.
 *
 * @module app/compute/ui/computed-list
 */

import { dispatchFromControl, reportActionFailure } from '../../actions/control-dispatch.js';
import { showConfirmDialog } from '../../ui/components/confirm-dialog.js';
import { ICONS, createButton, createEmptyState, createIconButton, renderFactList } from '../../ui/components/controls.js';
import { createDomId } from '../../ui/components/dom-id.js';
import { authorOf } from '../../ui/modules/state/model.js';
import { formatCount, formatSignificant } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { queueLine } from './family-row.js';

/** A result's state as a person reads it. */
export const STATE_WORDS = Object.freeze({
  ready: 'ready',
  'not-made': 'not made yet',
  'out-of-date': 'out of date',
  'values-changed': 'values changed',
  'input-changed': 'input changed',
});

/** What a pushed array is, by what landing does with it (`structures.js` `LANDINGS`). */
const PUSHED_KINDS = Object.freeze({ embedding: 'Embedding', graph: 'Neighbor graph' });

/**
 * From this many characters a value of a details table stands under its label, across the table: what the value's
 * column has room for in the narrowest sidebar beside the longest label of a method's own options. A longer value
 * beside its label would be broken in the middle of a number or a name.
 */
const LONG_VALUE = 16;

/** A summary number as text: a count whole, a measure to four figures, a truth as yes or no. */
function numberWords(value) {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return Number.isInteger(value) ? formatCount(value) : formatSignificant(value, 4);
}

/**
 * @param {object} options
 * @param {{queue: any, results: Function, result: Function, showActions: Function, make: Function}} options.compute
 * @param {{dispatch: Function}} options.actions
 * @param {{subscribe: Function}} options.computed
 * @param {() => ({subscribe: Function, active?: {steps: Map<string, any>}}|null)} options.getHistory - The open dataset's history, whose steps and moves change what is out of date and whose steps say who added an array
 * @returns {{mount: (container: HTMLElement) => void, shown: (inSight: boolean) => void, unmount: () => void}}
 */
export function createComputedList({ compute, actions, computed, getHistory }) {
  /** The results whose details are open, by id: kept while the page lives. */
  const open = new Set();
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

    function remove(row) {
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
      const step = steps === undefined ? undefined : [...steps.values()].find(each => each.outcome?.result === row.id);
      if (step !== undefined) rows.push({ label: 'Pushed by', value: authorOf(step.by, step.type).name });
      rows.push({ label: 'Written as', value: `${element.slot}['${element.key}']` });
      return rows.map(entry => (entry.value.length > LONG_VALUE ? { label: entry.label, lines: [entry.value] } : entry));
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
      table('Numbers', details.summaryRows.map(entry => ({ label: entry.label, value: entry.unit === null ? numberWords(entry.value) : `${numberWords(entry.value)} ${entry.unit}` })));
      if (row.asked === null) {
        // An array handed over (a notebook's embedding or graph) was computed from nothing here: its details say
        // what it is, how large and who handed it over. The digests its recipe records are for the store and for
        // an agent (`compute.result`), not for a person.
        table('Pushed array', pushedRows(row, details));
      } else {
        // A long value (the keys a result was written as) takes the table's whole width under its label; beside
        // it, it would stand in a column a few letters wide in the narrowest sidebar.
        table('Computed from', details.recipe.map(entry => (entry.value.length > LONG_VALUE ? { label: entry.name, lines: [entry.value] } : { label: entry.name, value: entry.value })));
      }
      // A pushed array stands for no scanpy call: it has no line.
      if (details.scanpy !== '') {
        const heading = document.createElement('p');
        heading.className = 'compute-detail-title';
        heading.textContent = 'In scanpy';
        const code = document.createElement('code');
        code.className = 'compute-scanpy';
        code.textContent = details.scanpy;
        body.append(heading, code);
      }
      sentences('Where it differs from scanpy', details.differsFromScanpy);
      return body;
    }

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
        compute.showActions(row).forEach((shows, at) => {
          // Asked again at the click: what shows an element names the view in focus then.
          const now = () => compute.showActions(row)[at] ?? shows;
          buttons.append(createButton({ label: shows.label, variant: at === 0 ? 'quiet-primary' : 'quiet', ariaLabel: `${shows.label}: ${row.result}`, onClick: () => act(now().type, now().params) }));
        });
        if (row.state === 'not-made') {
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

    let drawn = '';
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
      const now = JSON.stringify(rows.map(row => [row.id, row.result, row.state, row.cells, row.keys, row.staleReasons, row.dependants]));
      if (now !== drawn) {
        drawn = now;
        const focused = /** @type {HTMLElement|null} */ (list.contains(document.activeElement) ? document.activeElement : null);
        const heldItem = /** @type {HTMLElement|null} */ (focused?.closest('.compute-result') ?? null);
        const held = heldItem?.dataset.result ?? null;
        const heldAt = heldItem === null ? -1 : [...list.children].indexOf(heldItem);
        for (const id of [...open]) if (!rows.some(row => row.id === id)) open.delete(id);
        list.replaceChildren(...rows.map(resultItem));
        // A list drawn again keeps the keyboard where it was: on its row, or, when that row is gone (removed
        // from its own button), on the row that took its place, the last row, or the Computed row's header.
        if (held !== null) {
          const items = /** @type {HTMLElement[]} */ ([...list.children]);
          const next = items.find(item => item.dataset.result === held) ?? items[Math.min(heldAt, items.length - 1)] ?? null;
          const target = next?.querySelector('.compute-result-header') ?? root.closest('.analysis-mode')?.querySelector('.disclosure-header') ?? null;
          /** @type {HTMLElement|null} */ (target)?.focus({ preventScroll: true });
        }
      }
      list.hidden = rows.length === 0;
      empty.hidden = rows.length > 0 || runs.length > 0;
    }

    // What is out of date changes with the history (a step, a move, an edit): the list follows the history of the
    // dataset shown, which exists from the dataset's first step on and is another one after another dataset.
    let followed = null;
    let unfollow = () => {};
    const follow = () => {
      const history = getHistory();
      if (history === followed) return;
      unfollow();
      followed = history;
      unfollow = history === null ? () => {} : history.subscribe(() => draw());
    };
    const stops = [computed.subscribe(draw), compute.queue.subscribe(draw)];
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
