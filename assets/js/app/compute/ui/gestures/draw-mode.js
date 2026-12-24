/**
 * @fileoverview The drawing mode of a family row (`../family-row.js`): a
 * **Draw on the plot** toggle, shown while the method chosen declares
 * gestures (`define-method.js` `gestures`), the tools it declares (Cut,
 * Join, Separate, Scrub; one file each beside this one), one status line,
 * and what the plot is armed with.
 *
 * - **Armed.** Pressed, the toggle arms strokes on the plot
 *   (`viewer.armStrokes`): a line for Cut and Join, a region for Separate;
 *   Scrub arms none (its slider is in the row). One plot gesture is armed at
 *   a time, so a cell pick armed by any row ends the mode, as do a
 *   highlight tool or select mode chosen, another dataset, and Escape with
 *   no stroke under way (the viewer's ends; with Scrub, which arms none, Escape on
 *   the mode's own controls).
 *   The toggle again, the method changed, the row taken down or out of
 *   sight end it too.
 * - **The labeling a stroke acts on** is the categorical field its pane is
 *   colored by (each pane of a grid its own: `labelingOf`). A pane colored by
 *   nothing, a continuous field or a gene: the line says to color it by a
 *   labeling, and nothing runs.
 * - **Each tool only fills in a step** (`{type, params}`), dispatched here
 *   as the row's Run dispatches its own: an ordinary step, which Undo takes
 *   back and a replay repeats with no gesture. A step that shows a result in
 *   a view (a cut, a separation) is shown in the pane the stroke was drawn
 *   in: that view is selected first (`view.focus`), as a click on it does.
 * - **One at a time.** While a stroke's work runs (its hit test, a search,
 *   its step), the mode stays armed and takes no new stroke; the line says
 *   so. The search's progress and Cancel are the row's (the queue's line);
 *   the mode ending stops a search under way, never a step dispatched.
 * - **The status line** says what to draw next, what runs and what
 *   happened, in words of a known length; the sentence behind the toggle's
 *   (i) says the rest (the names of the data, the rungs a search tested). It
 *   is a polite live region; what a stroke came to is its `data-reason`
 *   (`words.js` `StrokeReason`), empty while it says what to draw or what runs.
 *
 * @module app/compute/ui/gestures/draw-mode
 */

import { ActionRefused } from '../../../actions/dispatcher.js';
import { reportActionFailure } from '../../../actions/control-dispatch.js';
import { viewNameOf } from '../../../actions/targets/views.js';
import { createButton, createInfoTip, createSegmented, createStatusLine, renderFactList } from '../../../ui/components/controls.js';
import { viewOwner } from '../../../state/domains/view-list.js';
import { isPageEscape } from '../../../../utils/key-ownership.js';
import { isCancellation } from '../../../../utils/abort.js';
import { lowerFirst } from '../../../../utils/text-case.js';
import { missingCategoryCode } from '../../../../data/categorical-storage-contract.js';
import { labelingCandidates } from '../../candidates.js';
import { datasetKeyOf, isDatasetField } from '../../../utils/field-identity.js';
import { GESTURES_TIP, gestureOptions } from '../../methods/define-method.js';
import { CUT } from './cut.js';
import { JOIN } from './join.js';
import { createSeparate } from './separate.js';
import { createScrub } from './scrub.js';
import { BUSY, CANCELLED, COMPUTING_LADDER, DRAW_TOGGLE, NEXT, TOOLS_LABEL, TOOL_LABELS, noLabeling, refused, running, searchRows } from './words.js';

/**
 * The categorical field `viewId` is colored by and its index among the
 * fields, or null: a view colored by nothing, a continuous field or a gene,
 * or a pane no longer open.
 *
 * @param {any} state
 * @param {string} viewId
 * @returns {{field: any, index: number}|null}
 */
function coloringOf(state, viewId) {
  let owner;
  try {
    owner = viewOwner(state, viewId);
  } catch {
    // The pane closed while its stroke was read.
    return null;
  }
  if (owner.activeFieldSource !== 'obs') return null;
  const field = owner.obsData?.fields?.[owner.activeFieldIndex];
  if (field === undefined || field === null || field.kind !== 'category') return null;
  return { field, index: owner.activeFieldIndex };
}

/**
 * The labeling `viewId` is colored by, as the gestures read it (`cut.js`
 * `Labeling`), its codes read first where the page let them go; null for a
 * view colored by no labeling.
 *
 * @param {any} state
 * @param {string} viewId
 * @param {AbortSignal|null} signal
 * @returns {Promise<import('./cut.js').Labeling|null>}
 */
async function labelingOf(state, viewId, signal) {
  const colored = coloringOf(state, viewId);
  if (colored === null) return null;
  await state.ensureFieldLoaded(colored.index, { silent: true, signal });
  const { field } = colored;
  if (!field.codes || !Array.isArray(field.categories)) return null;
  // The view's own copy of the field: known among the page's by what the dataset calls it, one of the person's own by its id.
  const isField = isDatasetField(field) ? each => isDatasetField(each) && datasetKeyOf(each) === datasetKeyOf(field) : each => each._userDefinedId === field._userDefinedId;
  const candidate = labelingCandidates(state).find(each => isField(each.field));
  return { name: field.key, runKey: candidate?.key ?? null, codes: field.codes, missing: missingCategoryCode(field.codes), categories: field.categories };
}

/** The obs key of the labeling `viewId` is colored by, as a computed column is keyed; null for none or a field made in the app. */
function coloredKeyOf(state, viewId) {
  const colored = coloringOf(state, viewId);
  if (colored === null || colored.field._isUserDefined === true) return null;
  return colored.field._originalKey ?? colored.field.key;
}

/**
 * @param {object} options
 * @param {any} options.method - The row's method; it declares gestures
 * @param {() => Record<string, unknown>} options.draft - The row's form as it stands
 * @param {any} options.viewer
 * @param {any} options.state
 * @param {any} options.actions - The dispatcher (`dispatch`, `recordObserved`, `addSettler`, `subscribe`, `catalog`)
 * @param {any} options.compute - Compute's handle: `search`, `priceRun`
 * @param {{value: Function}} options.computed - The computed data: its value's results are the ladders mounted
 * @param {() => void} options.refreshView - The page's surfaces of the view in focus drawn again
 * @param {(price: any) => string} options.priceWords - A price as the row's status line says it
 * @returns {{root: HTMLElement, refresh: () => void, end: () => void, destroy: () => void}}
 */
export function createDrawMode({ method, draft, viewer, state, actions, compute, computed, refreshView, priceWords }) {
  const options = gestureOptions(method);
  const tools = new Map();
  if (method.gestures.includes('cut')) tools.set('cut', CUT);
  if (method.gestures.includes('join')) tools.set('join', JOIN);
  if (method.gestures.includes('separate')) tools.set('separate', createSeparate());
  const offersScrub = method.gestures.includes('scrub');

  const root = document.createElement('div');
  root.className = 'compute-draw';
  const toggle = createButton({ label: DRAW_TOGGLE, variant: 'secondary', className: 'compute-draw-toggle' });
  toggle.setAttribute('aria-pressed', 'false');
  const info = createInfoTip({ tip: GESTURES_TIP, label: `About ${lowerFirst(DRAW_TOGGLE)}` });
  const why = document.createElement('p');
  why.className = 'info-tip-now compute-draw-why';
  why.dataset.infoTipLive = '';
  const rows = document.createElement('dl');
  rows.className = 'fact-list compute-draw-rungs';
  rows.dataset.infoTipLive = '';
  info.popover.querySelector('.info-tip-header')?.after(why, rows);
  const toggleRow = document.createElement('div');
  toggleRow.className = 'compute-draw-row';
  toggleRow.append(toggle, info.button);
  const toolIds = method.gestures;
  let tool = toolIds[0];
  // One tool needs no choice of tools.
  const picker = toolIds.length === 1 ? null
    : createSegmented({ label: TOOLS_LABEL, options: toolIds.map(id => ({ value: id, label: TOOL_LABELS[id] })), value: tool, onChange: next => choose(next) });
  picker?.root.classList.add('compute-draw-tools');
  const status = createStatusLine({ text: '' });
  status.root.classList.add('compute-draw-status');
  const panel = document.createElement('div');
  panel.className = 'compute-draw-panel';
  panel.hidden = true;
  if (picker !== null) panel.append(picker.root);
  panel.append(status.root);
  root.append(toggleRow, info.popover, panel);

  let on = false;
  /** What the plot is armed with while a stroke tool is chosen. */
  let handle = null;
  /** The work of the stroke under way (its hit test, search and step), stopped when the mode ends. */
  let work = null;
  /** Whether the line says what to draw next (so a change of the view may say it again), not what happened. */
  let resting = true;
  /** The price of the ladder asked last, for the Scrub's line. @type {AbortController|null} */
  let ladderPrice = null;
  const abort = new AbortController();

  /** Say `said` on the line (what a stroke came to as its `data-reason`), its sentence and `rungs` behind the (i). */
  function say(said, rungs = []) {
    status.set(said.line, said.tone ?? 'muted');
    status.root.dataset.reason = said.reason ?? '';
    status.root.title = said.detail;
    why.textContent = said.detail;
    renderFactList(rows, searchRows(rungs));
  }

  /** A failure no tool foresaw: reported as every control's is, and said on the line. */
  function fail(error) {
    reportActionFailure(error, { category: 'analysis' });
    say(refused(error?.message ?? String(error)));
  }

  /** What the chosen tool asks for, or that the view in focus is colored by no labeling. */
  function sayNext() {
    resting = true;
    if (tool === 'scrub') return;
    const next = tools.get(tool).next();
    say(coloringOf(state, state.getActiveViewId()) === null ? noLabeling(tool) : next);
  }

  const base = {
    method,
    options,
    state,
    actions,
    draft: () => ({ ...draft() }),
    labelingOf: viewId => labelingOf(state, viewId, null),
    coloredKey: viewId => coloredKeyOf(state, viewId),
    results: () => computed.value().results,
    /** The obs field of a computed column among the fields shown, by its key, or -1. */
    fieldIndexOf: key => state.getFields().findIndex(field => (field._originalKey ?? field.key) === key && field._isUserDefined !== true && field._isDeleted !== true),
    /** A mounted rung's codes, by its obs key, read first where the page let them go. */
    async rungCodes(key) {
      const index = base.fieldIndexOf(key);
      if (index < 0) throw new RangeError(`The ladder's column ${key} is not among the fields.`);
      await state.ensureFieldLoaded(index, { silent: true });
      const { codes } = state.getFields()[index];
      return { codes, missing: missingCategoryCode(codes) };
    },
    refreshView,
    say: said => { resting = false; say(said); },
    fail,
    /** Dispatch the ladder the method's sweep offers, for the Scrub. */
    computeLadder() {
      const params = { ...draft(), ...(options.restrict === null ? {} : { [options.restrict]: null }), [options.list]: [...options.ladder], key_added: null, if_exists: 'replace', show: true };
      // Landed, the Scrub draws its slider over it and says when the rungs are read.
      void dispatchStep({ type: method.action, params, view: null, value: null }, () => null).then(() => {
        if (on && tool === 'scrub') scrub.refresh();
      });
    },
    /** Say what computing the ladder would cost, as the row's line says a price. */
    sayLadderPrice() {
      say(NEXT.noLadder);
      const params = { ...draft(), ...(options.restrict === null ? {} : { [options.restrict]: null }), [options.list]: [...options.ladder], key_added: null };
      // The latest price is said: one asked before it answers nothing.
      ladderPrice?.abort();
      const asked = new AbortController();
      ladderPrice = asked;
      compute.priceRun(method.action, params, { signal: asked.signal }).then(price => {
        if (on && tool === 'scrub' && !asked.signal.aborted) say({ ...NEXT.noLadder, line: priceWords(price), reason: 'priced' });
      }, error => {
        if (isCancellation(error) || asked.signal.aborted || !on || tool !== 'scrub') return;
        if (error instanceof ActionRefused) say({ ...refused(error.message), tone: 'warning' });
        else fail(error);
      });
    },
  };
  const scrub = offersScrub ? createScrub(base) : null;
  if (scrub !== null) {
    scrub.root.hidden = true;
    panel.append(scrub.root);
  }

  /**
   * Dispatch a tool's step: in the stroke's pane (selected first where
   * another is), then said when it has landed.
   */
  async function dispatchStep(step, done) {
    try {
      if (step.view !== null && step.view !== state.getActiveViewId()) await actions.dispatch('view.focus', { view: viewNameOf(viewer, step.view) });
      if (step.type === method.action) base.say(step.value === null ? COMPUTING_LADDER : running(step.value));
      const { outcome } = await actions.dispatch(step.type, step.params);
      const said = done(outcome);
      if (on && said !== null) base.say(said);
    } catch (error) {
      if (!on) return;
      if (isCancellation(error)) base.say(CANCELLED);
      else if (error instanceof ActionRefused) base.say(refused(error.message));
      else fail(error);
    }
  }

  async function onStroke(stroke) {
    if (work !== null) {
      base.say(BUSY);
      return;
    }
    const asked = new AbortController();
    work = asked;
    const ctx = { ...base, signal: asked.signal, labelingOf: viewId => labelingOf(state, viewId, asked.signal), search: (params, searched) => compute.search.search(method.action, params, { ...searched, signal: asked.signal }) };
    try {
      const answer = await tools.get(tool).stroke(stroke, ctx);
      if (asked.signal.aborted) return;
      if (answer.keep !== undefined) handle?.keep(answer.keep);
      if (answer.step === undefined) {
        base.say(answer.say);
        if (answer.rungs !== undefined) renderFactList(rows, searchRows(answer.rungs));
        return;
      }
      await dispatchStep(answer.step, answer.done);
      if (answer.rungs !== undefined) renderFactList(rows, searchRows(answer.rungs));
    } catch (error) {
      if (!on) return;
      if (isCancellation(error)) base.say(CANCELLED);
      else if (error instanceof ActionRefused) base.say(refused(error.message));
      else fail(error);
    } finally {
      if (work === asked) work = null;
    }
  }

  /** Arm the plot for the tool chosen: strokes of its shape, or none for Scrub. */
  function arm() {
    const shape = tools.get(tool)?.mode ?? null;
    if (shape === null) {
      handle?.disarm();
      handle = null;
      return;
    }
    if (handle !== null) {
      handle.setMode(shape);
      handle.keep(null);
      return;
    }
    handle = viewer.armStrokes({
      mode: shape,
      onStroke: stroke => { void onStroke(stroke); },
      onCancel: () => {},
      // The viewer ended the strokes (Escape, a tool, a pick, another dataset): the mode ends with them.
      onEnd: () => {
        handle = null;
        void turnOff();
      },
    });
  }

  function choose(next) {
    if (next === tool) return;
    void scrub?.letGo();
    tools.get('separate')?.reset();
    tool = next;
    if (!on) return;
    if (scrub !== null) scrub.root.hidden = tool !== 'scrub';
    arm();
    if (tool === 'scrub') scrub.refresh();
    else sayNext();
  }

  // Scrub arms no stroke, so the viewer hears no Escape for it: Escape on the mode's own controls (its slider, its
  // tools) leaves the mode.
  panel.addEventListener('keydown', event => {
    if (!on || tool !== 'scrub' || !isPageEscape(event)) return;
    event.preventDefault();
    event.stopPropagation();
    void turnOff();
  }, { signal: abort.signal });

  function turnOn() {
    on = true;
    toggle.setAttribute('aria-pressed', 'true');
    panel.hidden = false;
    if (scrub !== null) scrub.root.hidden = tool !== 'scrub';
    arm();
    if (tool === 'scrub') scrub.refresh();
    else sayNext();
  }

  /** End the mode: what the plot is armed with, a search under way, a scrub let go first. */
  async function turnOff() {
    if (!on) return;
    on = false;
    work?.abort();
    work = null;
    handle?.disarm();
    handle = null;
    tools.get('separate')?.reset();
    if (scrub !== null) await scrub.letGo();
    // The keyboard on a control that hides goes to the toggle.
    if (panel.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    toggle.setAttribute('aria-pressed', 'false');
    panel.hidden = true;
    say({ line: '', detail: '' });
  }

  toggle.addEventListener('click', () => {
    if (on) void turnOff();
    else turnOn();
  }, { signal: abort.signal });

  return {
    root,
    /** The data or the history changed: the Scrub's ladder and what the line asks for follow it. */
    refresh() {
      if (!on) return;
      if (tool === 'scrub') scrub.refresh();
      else if (resting && work === null) sayNext();
    },
    end: () => { void turnOff(); },
    destroy() {
      abort.abort();
      ladderPrice?.abort();
      info.popover.remove();
      root.remove();
      // A scrub under way is let go first, so the coloring it showed is recorded before its listeners go.
      void turnOff().finally(() => scrub?.destroy());
    },
  };
}
