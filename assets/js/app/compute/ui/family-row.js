/**
 * @fileoverview A row of the Analysis panel's Compute section: one family
 * of methods, written once and filled from the method registry
 * (`../methods/index.js`).
 *
 * The row holds a Method select (hidden while its family has one method),
 * the method's options (`analysis/options/render-options-form.js`: the
 * essentials, then "More options", an (i) an option), one **status line**
 * and Run.
 *
 * - **The status line** is one line that never wraps, so it holds only
 *   words of a known length: at rest what a run would need first, its cells
 *   and about how long it takes ("Needs neighbors · about 12 s", "561,947
 *   cells · about 3 s"), or that Run would be refused; while a run of this
 *   family is running or waiting, that ("Leiden clusters · 42% · ~5 s",
 *   "Queued, 2nd · UMAP"), with a Cancel named for what it cancels beside
 *   Run. **Its (i)** holds the rest: the steps of the run as priced (what
 *   is made first, what is found computed already, each one's time, the
 *   memory) or as they run, and the whole sentence of a refusal or a
 *   failure.
 * - **What is announced** is the line as a polite live region hears it: a
 *   run's title, its step and each quarter of its way. The percent a
 *   person sees moves several times a second and is not read out.
 * - **The form is a draft**, page chrome: nothing is recorded while options
 *   change. Run dispatches the method's action with every option, and that
 *   is the step.
 * - **Nothing here waits for a computation.** Run returns at once; the
 *   queue's events move the line.
 *
 * @module app/compute/ui/family-row
 */

import { ActionRefused } from '../../actions/dispatcher.js';
import { reportActionFailure, isQuietFailure } from '../../actions/control-dispatch.js';
import { renderOptionsForm } from '../../analysis/options/render-options-form.js';
import { createFieldGroups } from '../../analysis/ui/analysis-types/field-groups.js';
import { createButton, createField, createInfoTip, createSelect, createStatusLine, renderFactList } from '../../ui/components/controls.js';
import { setControlAvailability } from '../../ui/core/control-availability.js';
import { isCancellation } from '../../../utils/abort.js';
import { debounce } from '../../../utils/debounce.js';
import { countNoun, formatBytes, formatCompactCount, formatCountOf, formatDuration, formatPercent, formatRemaining } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { automaticGraphKey, automaticLatentKey, graphCandidates, latentCandidates } from '../candidates.js';
import { STATUS_TIP, methodTipKey } from '../methods/define-method.js';

/** How long the form rests before its price is asked again: a person typing a number asks once. */
const PRICE_AFTER_MS = 150;

/** The line of a form Run would refuse; the refusal's own sentence is behind the line's (i) and on Run. */
const REFUSED_LINE = 'Cannot run as set';

/** "2nd", "3rd", "11th": a run's place in the queue. */
export function ordinal(place) {
  const tens = place % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][place % 10] ?? 'th';
  return `${place}${suffix}`;
}

/** The share of a run's way that is read out: each quarter passed, so a run is announced a few times and not at every change. */
const QUARTER = 25;

/**
 * The line of a run that is running or waiting, in its parts: what stays
 * for the run's step (`steady`), what moves with its progress (`moving`,
 * '' when nothing does), and the line as it is read out (`announced`).
 *
 * @param {{state: string, title: string, place: number, progress: number|null, remainingMs: number|null, phase: string|null}} run
 * @returns {{steady: string, moving: string, announced: string}}
 */
export function queueLineParts(run) {
  const title = upperFirst(run.title);
  if (run.state === 'queued') {
    const steady = `Queued, ${ordinal(run.place)} · ${title}`;
    return { steady, moving: '', announced: steady };
  }
  if (run.progress === null) {
    const steady = run.phase === null ? title : `${title} · ${run.phase}`;
    return { steady, moving: '', announced: steady };
  }
  const moving = [formatPercent(Math.floor(run.progress * 100))];
  if (run.remainingMs !== null) moving.push(formatRemaining(run.remainingMs));
  const quarters = Math.floor((run.progress * 100) / QUARTER) * QUARTER;
  return { steady: title, moving: moving.join(' · '), announced: quarters === 0 ? title : `${title} · ${formatPercent(quarters)}` };
}

/**
 * The line of a run that is running or waiting, as a person reads it.
 *
 * @param {Parameters<typeof queueLineParts>[0]} run
 * @returns {string}
 */
export function queueLine(run) {
  const { steady, moving } = queueLineParts(run);
  return moving === '' ? steady : `${steady} · ${moving}`;
}

const about = ms => (ms === null ? 'time not known yet' : `about ${formatDuration(ms)}`);

/**
 * The status line of a price: only words whose length is known (a method's
 * title, a count, a time), so the line fits the narrowest sidebar whatever
 * the dataset names its arrays. What it reads is in the form above it and
 * in the steps behind the (i).
 *
 * @param {{steps: ReadonlyArray<{title: string, why: string, reuse: boolean}>, cells: number, ms: number|null, limit: object|null}} price
 * @returns {string}
 */
export function priceLine(price) {
  if (price.limit !== null) return 'May not fit in this browser';
  const first = price.steps.slice(0, -1).filter(step => !step.reuse);
  const titles = steps => steps.map(step => step.title).join(' and ');
  const stale = first.filter(step => step.why === 'out of date');
  const needed = first.filter(step => step.why !== 'out of date');
  const parts = [];
  if (stale.length > 0) parts.push(`Updates ${titles(stale)} first`);
  if (needed.length > 0) parts.push(`Needs ${titles(needed)}`);
  if (first.length === 0) parts.push(formatCountOf(price.cells, 'cell'));
  parts.push(price.steps.every(step => step.reuse) ? 'computed already' : about(price.ms));
  return parts.join(' · ');
}

/** The steps of a price as the rows of the table behind the status line's (i). */
function priceRows(price) {
  const why = { needs: 'made first', 'out of date': 'out of date, made again first' };
  const rows = price.steps.map(step => ({
    label: upperFirst(step.title),
    value: step.reuse ? 'computed already' : [why[step.why], about(step.ms)].filter(part => part !== undefined).join(' · '),
  }));
  rows.push({ label: 'Cells', value: formatCountOf(price.cells, 'cell') });
  if (price.steps.some(step => !step.reuse)) {
    rows.push({ label: 'Time', value: price.ms !== null && price.estimated ? `${about(price.ms)} (an estimate)` : about(price.ms) });
    if (price.peakBytes > 0) rows.push({ label: 'Memory', value: `up to ${formatBytes(price.peakBytes)}` });
    if (price.downloadBytes > 0) rows.push({ label: 'Read from the file', value: formatBytes(price.downloadBytes) });
    rows.push({ label: 'Runs on', value: formatCountOf(price.workers, 'worker') });
  }
  return rows;
}

/** The steps of a run under way as the rows of the same table. */
function runRows(run) {
  const words = { waiting: 'waiting', done: 'done', reused: 'computed already' };
  return run.steps.map((step, at) => ({
    label: upperFirst(step.title),
    // What is being done now, where it says more than the step's own name.
    value: step.state !== 'running' ? words[step.state]
      : at === run.step && run.phase !== null && run.phase.toLowerCase() !== step.title.toLowerCase() ? `running · ${run.phase}` : 'running',
  }));
}

/**
 * @param {object} options
 * @param {{id: string, title: string, tip: string, methods: ReadonlyArray<any>}} options.family - Of `familiesWithMethods()`
 * @param {{queue: any, priceRun: Function}} options.compute - Compute's handle (`../actions.js`)
 * @param {{dispatch: Function}} options.actions
 * @param {any} options.state
 * @param {{subscribe: Function}} options.computed - The computed data (`../computed-data.js`)
 * @param {() => any} options.getDataLayer - The analyses' data layer, for a field's categories
 * @param {() => ({subscribe: Function}|null)} options.getHistory - The open dataset's history: a step or a move
 *   changes what a run would read (the cells shown, the data mapping), and so its price
 * @returns {{mount: (container: HTMLElement) => void, shown: (inSight: boolean) => void, unmount: () => void}}
 */
export function createFamilyRow({ family, compute, actions, state, computed, getDataLayer, getHistory }) {
  /** The options as the person left them, by method: kept while the page lives, never recorded. */
  const drafts = new Map();
  let method = family.methods[0];
  let mounted = null;

  const draftOf = each => {
    // "Show when done" is on in the form: a person who runs a method here wants to see it.
    if (!drafts.has(each.id)) drafts.set(each.id, { ...each.options.defaults(), show: true });
    return drafts.get(each.id);
  };

  function mount(container) {
    const abort = new AbortController();
    const root = document.createElement('div');
    root.className = 'compute-family';
    root.dataset.family = family.id;

    let form = null;
    let pricing = null;
    /**
     * The last word of a run of this family that failed or was refused, until the form or the queue changes.
     * @type {{line: string, sentence: string|null}|null}
     */
    let lastWord = null;
    let inSight = true;

    const fieldGroups = createFieldGroups({
      dataLayer: getDataLayer(),
      onReady: () => { form?.setContext(context); refreshPrice(); },
      onError: error => reportActionFailure(error, { category: 'analysis' }),
    });
    const context = {
      arrayChoices(entry) {
        if (entry.kind === 'latent') {
          const automatic = automaticLatentKey(state);
          return {
            automatic: automatic === null ? 'Automatic: none found' : `Automatic: ${automatic}`,
            choices: latentCandidates(state).map(({ key, width }) => ({ value: key, label: `${key} · ${formatCountOf(width, 'column')}` })),
          };
        }
        const automatic = automaticGraphKey(state);
        return {
          automatic: automatic === null ? 'Automatic: computes one' : `Automatic: ${automatic}`,
          choices: graphCandidates(state).map(({ key, entries }) => ({ value: key, label: entries === null ? key : `${key} · ${formatCompactCount(entries)} ${countNoun(entries, 'entry', 'entries')}` })),
        };
      },
      cellsChoices: () => ({
        pages: (state.getHighlightPages?.() ?? []).map(page => page.name),
        fields: getDataLayer().getAvailableVariables('categorical_obs').map(info => info.key),
      }),
      categoriesOf: field => fieldGroups.groups(field),
    };

    let methodSelect = null;
    if (family.methods.length > 1) {
      methodSelect = createSelect({ name: `compute-${family.id}-method`, options: family.methods.map(each => ({ value: each.id, label: upperFirst(each.title) })) });
      methodSelect.value = method.id;
      methodSelect.addEventListener('change', () => {
        method = family.methods.find(each => each.id === methodSelect.value);
        showForm();
      }, { signal: abort.signal });
      root.append(createField({ label: 'Method', control: methodSelect, tip: family.tip, className: 'field-select' }));
    }
    const formSlot = document.createElement('div');
    const status = createStatusLine({ text: '' });
    status.root.classList.add('compute-status');
    // The detail of the line: the tip's own words, and under its title what this row keeps current.
    const info = createInfoTip({ tip: STATUS_TIP, label: `About a run of ${family.title.toLowerCase()}` });
    const why = document.createElement('p');
    why.className = 'info-tip-now compute-status-why';
    why.dataset.infoTipLive = '';
    const steps = document.createElement('dl');
    steps.className = 'fact-list compute-status-steps';
    steps.dataset.infoTipLive = '';
    info.popover.querySelector('.info-tip-header')?.after(why, steps);
    const cancel = createButton({ label: 'Cancel', variant: 'secondary', className: 'compute-cancel' });
    cancel.hidden = true;
    const run = createButton({ label: 'Run', variant: 'primary', className: 'compute-run' });
    const statusRow = document.createElement('div');
    statusRow.className = 'compute-status-row';
    statusRow.append(status.root, info.button);
    const actionsRow = document.createElement('div');
    actionsRow.className = 'compute-actions';
    actionsRow.append(run, cancel);
    root.append(formSlot, statusRow, info.popover, actionsRow);
    container.append(root);

    const ownRun = () => compute.queue.state().runs.find(each => each.family === family.id) ?? null;

    /** The line and its detail: a short line, the sentence behind it (or none), the rows of the steps. */
    function say(line, tone, sentence, rows) {
      status.set(line, tone);
      status.root.title = sentence ?? '';
      why.textContent = sentence ?? '';
      renderFactList(steps, rows);
    }

    /**
     * The line of a run under way. What a person reads moves with the run; what is read out (the
     * line is a polite live region) changes with its step and each quarter of its way only.
     */
    function sayRun(running) {
      const { steady, moving, announced } = queueLineParts(running);
      const [heard, seen] = status.root.children.length === 2 ? status.root.children : (() => {
        const heardNow = document.createElement('span');
        heardNow.className = 'sr-only';
        const seenNow = document.createElement('span');
        seenNow.setAttribute('aria-hidden', 'true');
        status.root.replaceChildren(heardNow, seenNow);
        return [heardNow, seenNow];
      })();
      status.root.dataset.tone = 'info';
      status.root.title = '';
      if (heard.textContent !== announced) heard.textContent = announced;
      const line = moving === '' ? steady : `${steady} · ${moving}`;
      if (seen.textContent !== line) seen.textContent = line;
      why.textContent = '';
      renderFactList(steps, runRows(running));
    }

    function showStatus() {
      const running = ownRun();
      // A Cancel that leaves while the keyboard is on it hands the keyboard to Run.
      if (running === null && !cancel.hidden && document.activeElement === cancel) run.focus({ preventScroll: true });
      cancel.hidden = running === null;
      if (running !== null) {
        cancel.setAttribute('aria-label', `Cancel ${running.title}`);
        cancel.title = `Cancel ${running.title}`;
        cancel.dataset.run = running.id;
        sayRun(running);
        return true;
      }
      if (lastWord !== null) {
        say(lastWord.line, 'danger', lastWord.sentence, []);
        return true;
      }
      return false;
    }

    /** Ask what a run of the form as it stands would read and cost, and say it, once the form rests. */
    const refreshPrice = debounce(async () => {
        pricing?.abort();
        if (!inSight || state.getMappingCandidates?.() === null) return;
        const asked = new AbortController();
        pricing = asked;
        const of = method;
        try {
          const price = await compute.priceRun(of.action, draftOf(of), { signal: asked.signal });
          if (asked.signal.aborted || of !== method) return;
          setControlAvailability(run, null);
          if (showStatus()) return;
          const limit = price.limit === null ? null
            : price.smaller === null ? price.limit.words
              : `${price.limit.words} ${formatCountOf(price.smaller.cells, 'cell')} would fit: ${about(price.smaller.ms)}.`;
          say(priceLine(price), limit === null ? 'muted' : 'warning', limit, priceRows(price));
        } catch (error) {
          if (asked.signal.aborted || isCancellation(error)) return;
          if (!(error instanceof ActionRefused)) {
            reportActionFailure(error, { category: 'analysis' });
            return;
          }
          // What Run would be refused for is said where the price would be, and Run says why it is off.
          setControlAvailability(run, error.message);
          if (!showStatus()) say(REFUSED_LINE, 'warning', error.message, []);
        }
    }, PRICE_AFTER_MS);

    function showForm() {
      form?.destroy();
      lastWord = null;
      form = renderOptionsForm({
        schema: method.options,
        value: draftOf(method),
        context,
        onChange: record => {
          drafts.set(method.id, record);
          lastWord = null;
          refreshPrice();
        },
      });
      formSlot.replaceChildren(form.root);
      run.setAttribute('aria-label', `Run ${method.title}`);
      run.dataset.tip = methodTipKey(method.id);
      refreshPrice();
    }

    run.addEventListener('click', () => {
      const of = method;
      lastWord = null;
      // The dispatch ends when the result has landed, minutes from now: nothing here waits for it.
      actions.dispatch(of.action, { ...draftOf(of) }).then(() => refreshPrice(), error => {
        if (isQuietFailure(error)) return;
        if (error instanceof ActionRefused) {
          lastWord = { line: REFUSED_LINE, sentence: error.message };
          showStatus();
        } else {
          reportActionFailure(error, { category: 'analysis' });
        }
      });
    }, { signal: abort.signal });
    cancel.addEventListener('click', () => {
      if (cancel.dataset.run !== undefined) compute.queue.cancelRun(cancel.dataset.run);
    }, { signal: abort.signal });

    const stops = [
      compute.queue.subscribe(event => {
        if (event.run.family !== family.id) return;
        if (event.kind === 'ended' && event.outcome === 'failed') lastWord = { line: `${upperFirst(event.run.title)} failed`, sentence: event.message ?? null };
        else lastWord = null;
        if (!showStatus()) refreshPrice();
      }),
      // What a run would read changes with what is computed (a graph now exists) and with the data mapping.
      computed.subscribe(() => {
        form?.setContext(context);
        refreshPrice();
      }),
    ];

    // The history of the dataset shown exists from its first step on: followed from when the row is next in sight.
    let followed = null;
    let unfollow = () => {};
    const follow = () => {
      const history = getHistory();
      if (history === followed) return;
      unfollow();
      followed = history;
      unfollow = history === null ? () => {} : history.subscribe(() => {
        if (ownRun() === null && lastWord === null) refreshPrice();
      });
    };
    follow();
    showForm();
    mounted = {
      shown(visible) {
        inSight = visible;
        if (visible) {
          follow();
          form?.setContext(context);
          refreshPrice();
        }
      },
      unmount() {
        abort.abort();
        refreshPrice.cancel();
        pricing?.abort();
        for (const stop of stops) stop();
        unfollow();
        form?.destroy();
        fieldGroups.reset();
        // An open tip stands above the page, outside the row.
        info.popover.remove();
        root.remove();
      },
    };
  }

  return {
    mount,
    shown: inSight => mounted?.shown(inSight),
    unmount() {
      mounted?.unmount();
      mounted = null;
    },
  };
}
