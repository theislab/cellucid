/**
 * @fileoverview Genes read for (Session › Open data, below Cells to open):
 * how many of the open cells a gene of a matrix stored cell by cell is read
 * for (the gene sample: `data/anndata/subsample-plan.js`, `genes`), as a
 * share of the open cells, and the one place that changes it.
 *
 * It is a sibling of Cells to open: a slider and a percent box, one status
 * line under them and one action. The slider snaps to steps
 * (`geneReadSteps`): the share read now, then 1, 5, 10, 25, 50 and 100% of
 * the open cells above it, up to the most whose gene index this device
 * keeps. The status line says the chosen step's cells and, before it is
 * read, what reading it costs (bytes and, over a measured link, time:
 * `DataState.geneSampleCost`), priced again while it is shown so the time
 * follows the link as it changes. Read grows the sample to the chosen step
 * (`DataState.readGenesForMoreCells`): the cells already read are kept and
 * only the cells added are read, in doubling steps; 100% is what was Read
 * for all cells. While it reads, the line counts the cells read and the time
 * left (priced again after each step) and the action is Stop (what is read
 * stays); its notification says the same, with Cancel.
 *
 * Genes are read for more cells by themselves too, while a gene time is
 * filled (`DataState.topUpGeneSample`). That shows here as any read does,
 * unless the person is setting a share: the share chosen or being typed
 * stays as they set it while the sample grows below it, and its Read takes
 * over from the read under way.
 *
 * It applies to every gene read: the coloring, analyses and exports. What
 * shows a gene's sample elsewhere links here (`createGeneReadLink`: the
 * gene's legend, an analysis's result) through `revealGeneReadControl`;
 * nothing else changes it. Read is the action `cells.read-genes` (a step;
 * its implementation is here, whoever asks); Stop ends it, and what was read
 * is the step. A session records the sample read
 * (`session/cell-subset-record.js`, `genes`).
 *
 * @module ui/modules/gene-read-control
 */

import { createInfoTip } from '../components/controls.js';
import { watchEdits } from '../components/edits.js';
import { handFocus } from '../core/kept-focus.js';
import { createPressHold } from '../core/press-hold.js';
import { acceptField, keepsRefused, refuseEntry, refuseField } from '../core/focus-field.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { GENES_READ_PLACE, geneSampleCostText, geneSampleText } from '../../../data/gene-read-plan.js';
import { notices } from '../../../utils/notices.js';
import { countNoun, formatCount, formatCountOf, formatRemaining, formatShare, parseDecimalText, shareText, formatCompactCount } from '../../../utils/format-units.js';
import { isCancellation, onAbort } from '../../../utils/abort.js';
import { ContractError, failureDetails, failureSentence } from '../../../utils/errors.js';
import { writeText } from '../../utils/dom-utils.js';
import { revealInSidebar } from './sidebar-controls.js';
import { expandSessionSection } from './session-sections.js';
import { getActions } from '../../actions/index.js';

/** The shares of the open cells the slider offers above the sample (percent). */
export const GENE_READ_STEPS = Object.freeze([1, 5, 10, 25, 50, 100]);

/**
 * How often the chosen step is priced again while it is shown, so its time
 * follows the link as the reads measure it (a scheduling choice: a price is
 * a computation over the layout, no request).
 */
const REPRICE_MS = 5000;

/** What the share's box says of text that is no share. */
const SHARE_REFUSAL = 'The share must be a number from 0 to 100.';

const DOM_KEYS = Object.freeze(['root', 'slider', 'percent', 'status', 'actions', 'action']);

/**
 * The open cells the slider stops at, ascending: the sample read now
 * (`cells`), each of `GENE_READ_STEPS` of the `of` open cells above it, and
 * `most` (the most open cells whose gene index is kept here: every one, or
 * fewer, `geneSampleCost`'s `index.fits`) as the last.
 *
 * @param {number} cells
 * @param {number} of
 * @param {number} [most]
 * @returns {number[]}
 */
export function geneReadSteps(cells, of, most = of) {
  const top = Math.max(cells, Math.min(of, most));
  const steps = [cells];
  for (const percent of GENE_READ_STEPS) {
    const at = percent >= 100 ? of : Math.round((of * percent) / 100);
    if (at > steps.at(-1) && at < top) steps.push(at);
  }
  if (top > steps.at(-1)) steps.push(top);
  return steps;
}

/**
 * The step nearest a typed share (percent of `of`), among `steps`.
 *
 * @param {number[]} steps
 * @param {number} percent
 * @param {number} of
 * @returns {number} Its index
 */
export function nearestGeneReadStep(steps, percent, of) {
  const wanted = (of * percent) / 100;
  let best = 0;
  for (let index = 1; index < steps.length; index++) {
    if (Math.abs(steps[index] - wanted) < Math.abs(steps[best] - wanted)) best = index;
  }
  return best;
}

/**
 * The status line of the control (`initGeneReadControl`), as text and its
 * title: the chosen step's cells, and what reading them costs once priced
 * (`cost`: `geneSampleCost`); while genes are read for more cells, how far
 * that is and the time left (`left`, once priced).
 *
 * @param {{cells: number, of: number}} sample
 * @param {{chosen: number, cost?: {bytes: number, ms: number|null}|null, noRoom?: string|null,
 *   growth?: {cells: number, target: number}|null, left?: {bytes: number, ms: number|null}|null}} state
 * @returns {{text: string, title: string}}
 */
export function geneReadStatus(sample, { chosen, cost = null, noRoom = null, growth = null, left = null }) {
  const of = sample.of;
  if (growth !== null) {
    const remaining = left === null || !(left.ms > 0) ? '' : ` · ${formatRemaining(left.ms, { compact: true })} left`;
    return {
      text: `Reading ${formatCompactCount(growth.cells)} of ${formatCompactCount(growth.target)} ${countNoun(growth.target, 'cell')}${remaining}`,
      title: `Reading genes for ${formatCountOf(growth.target, 'open cell')}: ${formatCount(growth.cells)} read so far${left === null ? '' : `, ${geneSampleCostText(left)} to go`}. Every gene shown fills in as its cells are read; what is read stays if you stop.`,
    };
  }
  const cells = `${formatCompactCount(chosen)} of ${formatCompactCount(of)} ${countNoun(of, 'cell')}`;
  if (chosen <= sample.cells) {
    const room = noRoom === null ? '' : ' · no more fits here';
    return {
      text: `${cells}${room}`,
      title: `${geneSampleText({ cells: sample.cells, of }, { plural: true })}: the first of the open cells in their order, a sample of them.${noRoom === null ? '' : ` Genes cannot be read for more cells here: ${noRoom}.`}`,
    };
  }
  return {
    text: cost === null ? cells : `${cells} · ${geneSampleCostText(cost, { compact: true })}`,
    title: `Read genes for ${formatCountOf(chosen, 'open cell')} (${formatCount(chosen - sample.cells)} more; the ${formatCount(sample.cells)} read are kept)${cost === null ? '' : `: ${geneSampleCostText(cost)}`}.`,
  };
}

/**
 * Read genes for the first `target` open cells, with a notification of its
 * progress and Cancel; resolves once it ends (read, stopped or failed:
 * said). `what` names the cells in the notification ("every open cell",
 * "the session's cells").
 *
 * @param {Object} state - DataState
 * @param {number} target
 * @param {string|null} cost - The cost as said before it ran (`geneSampleCostText`)
 * @param {string} [what]
 * @param {{heavy?: ((estimate: Object) => Promise<void>)|null, signal?: AbortSignal|null}} [options] - An action's `ctx.heavy`:
 *   asked before the cells' totals of normalized values are summed (declined: nothing is read, said by the refusal);
 *   `signal`: what stops the action or the move that asked (its Stop), which stops the reading as Stop on its card
 *   does (what is read stays)
 * @returns {Promise<{ended: 'read'|'stopped'|'failed', error: Error|null}>} How it ended (said already)
 */
export async function readGenesForMoreCellsSaid(state, target, cost = null, what = 'every open cell', { heavy = null, signal = null } = {}) {
  const notifications = notices;
  const id = notifications.loading('Read genes for more cells', {
    category: 'data',
    step: `Reading genes for ${what}`,
    notes: cost,
    onCancel: () => state.stopReadingGenesForMoreCells(),
  });
  const said = () => {
    const left = state.getGeneSample();
    return left === null ? 'Genes are read for every open cell' : geneSampleText(left, { plural: true });
  };
  try {
    await state.readGenesForMoreCells(target, {
      heavy,
      signal,
      onStep: (_sample, cells) => {
        if (notifications.hasNotification(id)) {
          notifications.updateProgress(id, Math.min(100, (100 * cells) / target), { amount: `${formatCount(cells)} of ${formatCountOf(target, 'cell')} read` });
        }
      },
    });
    notifications.complete(id, said());
    return { ended: 'read', error: null };
  } catch (error) {
    if (isCancellation(error)) {
      notifications.cancelled(id, `${said()}.`);
      return { ended: 'stopped', error: null };
    }
    // Declined by the person (heavy work asked about): nothing failed; the refusal says why.
    if (error?.kind === 'declined') {
      notifications.dismiss(id);
      return { ended: 'failed', error };
    }
    notifications.fail(id, failureSentence(error), failureDetails(error));
    return { ended: 'failed', error: error instanceof Error ? error : Object.assign(new Error(String(error)), { code: 'gene-read-failed' }) };
  }
}

/**
 * Bring Genes read for into view and focus its slider: the sidebar opened
 * (the phone's sheet too), the Session panel and its Subsampling section
 * opened. False when there is no
 * gene sample to change (the control is hidden).
 *
 * @param {Document} [ownerDocument]
 * @returns {boolean}
 */
export function revealGeneReadControl(ownerDocument = document) {
  const block = ownerDocument.getElementById('gene-read-block');
  if (block === null || block.hidden) return false;
  // The sidebar first, then its Subsampling section and the slider's focus
  // (while hidden it is inert): the one order of `revealInSidebar`.
  void revealInSidebar(ownerDocument, () => {
    expandSessionSection(ownerDocument, 'subsampling');
    block.scrollIntoView({ block: 'center' });
    ownerDocument.getElementById('gene-read-slider')?.focus({ preventScroll: true });
  });
  return true;
}

/**
 * One line that names a gene sample and links to Genes read for
 * (`revealGeneReadControl`), with an (i) whose live line holds the exact
 * numbers: what the gene's legend and an analysis's result show. `set`
 * writes it (text, its exact words); `hidden` hides it.
 *
 * @param {{className: string, tip: string, label: string}} options - `tip`: the (i)'s tip (`info-tips.js`)
 * @returns {{root: HTMLElement, link: HTMLButtonElement, set: (text: string, detail: string) => void}}
 */
export function createGeneReadNote({ className, tip, label }) {
  const root = document.createElement('div');
  root.className = `gene-read-note ${className}`.trim();
  const row = document.createElement('div');
  row.className = 'checkbox-info-row gene-read-note-row';
  const link = document.createElement('button');
  link.type = 'button';
  link.className = 'gene-read-link';
  const info = createInfoTip({ tip, label });
  row.append(link, info.button);
  root.append(row, info.popover);
  // The exact words, first under the tip's title (`data-info-tip-live`).
  const live = document.createElement('p');
  live.className = 'info-tip-text gene-read-note-detail';
  live.dataset.infoTipLive = '';
  info.popover.querySelector('.info-tip-header')?.after(live);
  link.addEventListener('click', () => {
    revealGeneReadControl(link.ownerDocument);
  });
  return {
    root,
    link,
    set(text, detail) {
      writeText(link, text);
      link.title = `${detail} Change it in ${GENES_READ_PLACE}.`;
      link.setAttribute('aria-label', `${text}: change it in ${GENES_READ_PLACE}`);
      live.textContent = detail;
    },
  };
}

/**
 * The gene's legend's line (`legend-renderer.js`): the open cells its values
 * were read for, or how far they are while more are read, linked to Genes
 * read for; null for a field not a gene, and hidden for a gene read for
 * every open cell. It follows the values (`'gene-sample:changed'`) until
 * `signal` (the legend's render) ends, and `sync` shows those of the gene
 * shown now, in other values or another view.
 *
 * @param {Object} state - DataState
 * @param {AbortSignal} signal
 * @returns {{root: HTMLElement, sync: () => void}|null}
 */
export function createGeneReadLink(state, signal) {
  // The number is the shown gene's own: how many cells the values beside it were read for.
  const sampleOf = () => state.geneSampleOfField(state.getActiveField());
  const growthOf = () => state.getGeneSampleGrowth?.() ?? null;
  if (state.activeFieldSource !== 'var') return null;
  const note = createGeneReadNote({ className: 'legend-gene-read', tip: 'gene-sample', label: 'About the gene sample' });
  const sync = () => {
    const sample = sampleOf();
    const growth = growthOf();
    note.root.hidden = sample === null;
    if (sample !== null && growth !== null && sample.cells < growth.target) {
      note.set(
        `Reading ${formatCompactCount(sample.cells)} of ${formatCompactCount(growth.target)} ${countNoun(growth.target, 'cell')}`,
        `Reading genes for ${formatCountOf(growth.target, 'open cell')}: ${formatCount(sample.cells)} read so far.`
      );
    } else if (sample !== null) {
      note.set(
        geneSampleText(sample, { format: formatCompactCount }),
        `${geneSampleText(sample)}. The other ${formatCountOf(sample.of - sample.cells, 'cell')} are drawn faded: not read, which is not 0.`
      );
    }
  };
  const listener = () => { if (!signal.aborted) sync(); };
  state.on?.('gene-sample:changed', listener);
  onAbort(signal, () => state.off?.('gene-sample:changed', listener));
  sync();
  return { root: note.root, sync };
}

/**
 * Genes read for, in Session › Open data.
 *
 * The count of open cells genes were asked to be read for (the action
 * `cells.read-genes`) is kept here with the open cells it was asked on
 * (`openCellsKey`): the `cells` state domain reads and restores it
 * (`genesAsked`, `setGenesAsked`; `app/state/domains/cells.js`).
 *
 * @param {{dom: {root: HTMLElement, slider: HTMLInputElement, percent: HTMLInputElement, status: HTMLElement, actions: HTMLElement, action: HTMLButtonElement}, state: Object,
 *   openCellsKey: () => string}} options - `openCellsKey`: the open cells now (`cells.js` `openCellsKey`)
 * @returns {{refresh: () => void, destroy: () => void, genesAsked: () => (number|null), setGenesAsked: (cells: number|null) => void}}
 */
export function initGeneReadControl({ dom, state, openCellsKey }) {
  for (const key of DOM_KEYS) {
    if (!dom?.[key]) throw new ContractError('gene-read-control-part', `Genes read for needs its ${key}.`);
  }
  if (typeof openCellsKey !== 'function') throw new ContractError('gene-read-control-part', 'Genes read for needs openCellsKey().');
  /** The genes asked for: a count of open cells, on the open cells keyed `key`. */
  let asked = null;
  // Reading genes for more cells, whoever asks, is this control's (`readGenesAction`);
  // provided first, so a second control on the page fails before it starts anything.
  const unprovide = getActions().provide('cells.read-genes', (params, context) => readGenesAction(params, context));
  // What reading genes for more cells would take, priced at the link as measured now (the agent presence's heavy work).
  const unestimate = getActions().provideEstimate('cells.read-genes', async ({ cells }) => {
    const sample = sampleNow();
    if (sample === null) return null;
    const target = Math.min(cells, sample.of);
    if (target <= sample.cells) return null;
    const priced = await Promise.resolve(state.geneSampleCost(target)).catch(() => null);
    if (priced === null) return null;
    return { ms: priced.ms ?? null, bytes: priced.bytes ?? null, what: `Reads genes for ${formatCountOf(target, 'cell')} (${geneSampleCostText(priced)})` };
  });
  const lifecycle = new AbortController();
  onAbort(lifecycle.signal, unprovide);
  onAbort(lifecycle.signal, unestimate);
  const on = (element, event, handler) => element.addEventListener(event, handler, { signal: lifecycle.signal });
  // A share being typed shows what is typed until it is committed (`ui/components/edits.js`).
  const edits = watchEdits(dom.root, { signal: lifecycle.signal, onEnd: () => render() });
  // The sample the steps were made for, the steps, and the one chosen.
  let pricedFor = null;
  let steps = [];
  let chosen = 0;
  let noRoom = null;
  let roomAsked = false;
  // The chosen step's price, and the growth's time left; each asked by a
  // numbered request, so an answer for an earlier choice is dropped.
  let cost = null;
  let left = null;
  let request = 0;
  let repriceTimer = null;

  // The loading of the open cells the person chose the share on; null once it is read. On other cells it says nothing.
  let chosenOn = null;
  /** What a press on the action does: what it was drawn as when it was pressed. @type {'read'|'stop'} */
  let offers = 'read';

  const sampleNow = () => state.getGeneSample?.() ?? null;
  const loadingNow = () => state.getDatasetGeneration?.() ?? 0;
  /** Whether the person is setting a share now: one above the sample is chosen, or the box is being typed in. */
  const setting = sample => sample !== null && (edits.editing(dom.percent) || (chosen > sample.cells && chosenOn === loadingNow()));
  /** The growth this control shows and stops; one filling the gene time leaves the control to a person setting a share. */
  const growthShown = () => {
    const growth = state.getGeneSampleGrowth?.() ?? null;
    return growth?.topUp === true && setting(sampleNow()) ? null : growth;
  };

  function render() {
    const sample = sampleNow();
    const growth = growthShown();
    offers = growth === null ? 'read' : 'stop';
    dom.root.hidden = sample === null && growth === null;
    if (dom.root.hidden) {
      handFocus([dom.action], dom.slider);
      return;
    }
    const of = sample?.of ?? state.pointCount;
    const shown = sample ?? { cells: growth.cells, of };
    if (growth !== null) {
      const growing = 'genes are being read for more cells; Stop that first to choose another share';
      setControlAvailability(dom.slider, growing);
      setControlAvailability(dom.percent, growing);
      dom.slider.max = '1';
      dom.slider.value = '1';
      acceptField(dom.percent);
      dom.percent.value = shareText(growth.target, of);
      const status = geneReadStatus(shown, { chosen: growth.target, growth, left });
      dom.status.textContent = status.text;
      dom.status.title = status.title;
      writeText(dom.action, 'Stop');
      dom.action.title = 'Stop reading genes for more cells; what is read stays.';
      dom.actions.hidden = false;
      dom.action.disabled = false;
      return;
    }
    const noOtherShare = steps.length < 2
      ? 'genes are read for as many cells as can be read now; there is no other share to choose'
      : null;
    setControlAvailability(dom.slider, noOtherShare);
    setControlAvailability(dom.percent, noOtherShare);
    dom.slider.min = '0';
    dom.slider.max = String(Math.max(0, steps.length - 1));
    const index = Math.max(0, steps.indexOf(chosen));
    dom.slider.value = String(index);
    if (!edits.editing(dom.percent) && !keepsRefused(dom.percent, chosen)) dom.percent.value = shareText(chosen, of);
    dom.slider.setAttribute('aria-valuetext', `${formatShare(chosen, of)} of the open cells: ${formatCountOf(chosen, 'cell')}`);
    const status = geneReadStatus(sample, { chosen, cost, noRoom });
    dom.status.textContent = status.text;
    dom.status.title = status.title;
    writeText(dom.action, 'Read');
    dom.action.title = status.title;
    dom.actions.hidden = chosen <= sample.cells;
    dom.action.disabled = false;
    handFocus([dom.action], dom.slider);
  }

  /** Price the chosen step (bytes and time over the link as measured now). */
  function priceChosen() {
    const sample = sampleNow();
    const asked = ++request;
    if (sample === null || growthShown() !== null || chosen <= sample.cells) {
      cost = null;
      render();
      return;
    }
    const target = chosen;
    Promise.resolve(state.geneSampleCost(target)).then(priced => {
      if (asked !== request || lifecycle.signal.aborted) return;
      cost = priced === null ? null : { bytes: priced.bytes, ms: priced.ms };
      // More than the gene index is kept for here: the most that is, the last step.
      const fits = priced?.index?.refusal == null ? null : priced.index.fits;
      if (fits !== null && fits < target && sample.cells < fits) {
        steps = geneReadSteps(sample.cells, sample.of, fits);
        chosen = steps.at(-1);
        cost = null;
        render();
        priceChosen();
        return;
      }
      render();
    }, () => {});
  }

  /** The time left of a growth under way, priced from what is read now. */
  function priceLeft() {
    const growth = growthShown();
    const asked = ++request;
    if (growth === null) return;
    Promise.resolve(state.geneSampleCost(growth.target)).then(priced => {
      if (asked !== request || lifecycle.signal.aborted || growthShown() === null) return;
      left = priced === null ? null : { bytes: priced.bytes, ms: priced.ms };
      render();
    }, () => {});
  }

  /**
   * The steps for the sample now, before what this device keeps is asked:
   * every share up to every open cell. What is kept is asked once per
   * sample, when the control is first used (`askRoom`): pricing reads the
   * matrix's row pointers of the sample, which the first gene reads
   * anyway, so nothing is read for it while the dataset opens.
   *
   * A share the person is setting on these open cells stays chosen while
   * the sample grows below it, and is priced for what is left to read.
   */
  function stepsFor(sample) {
    const kept = setting(sample) ? chosen : sample.cells;
    pricedFor = sample;
    roomAsked = false;
    noRoom = null;
    steps = geneReadSteps(sample.cells, sample.of);
    const next = /** @type {number} */ (steps.find(step => step >= kept));
    if (next !== chosen) cost = null;
    chosen = next;
    if (chosen > sample.cells) priceChosen();
  }

  /** How many open cells the gene index is kept for here: the last step. */
  function askRoom() {
    const sample = sampleNow();
    if (roomAsked || sample === null || growthShown() !== null) return;
    roomAsked = true;
    Promise.resolve(state.geneSampleCost(sample.of)).then(every => {
      if (lifecycle.signal.aborted || pricedFor !== sample) return;
      const refusal = every?.index?.refusal ?? null;
      const most = refusal === null ? sample.of : every.index.fits;
      if (refusal !== null && most <= sample.cells) noRoom = refusal;
      steps = geneReadSteps(sample.cells, sample.of, most);
      if (!steps.includes(chosen)) {
        chosen = steps.at(-1);
        priceChosen();
      }
      render();
    }, () => {});
  }

  function sync() {
    const sample = sampleNow();
    const growth = growthShown();
    if (growth !== null) {
      // The share the person asked for is being read: what is read is the share once it ends.
      if (!growth.topUp) chosenOn = null;
      priceLeft();
      render();
      return;
    }
    left = null;
    if (sample === null) {
      pricedFor = null;
      render();
      return;
    }
    if (pricedFor?.cells !== sample.cells || pricedFor?.of !== sample.of) stepsFor(sample);
    render();
  }

  function choose(index) {
    const next = steps[Math.max(0, Math.min(steps.length - 1, index))] ?? chosen;
    if (next === chosen) return;
    chosen = next;
    chosenOn = loadingNow();
    cost = null;
    render();
    priceChosen();
  }

  for (const element of [dom.slider, dom.percent]) {
    on(element, 'focus', askRoom);
    on(element, 'pointerdown', askRoom);
  }
  on(dom.slider, 'input', () => {
    acceptField(dom.percent);
    choose(Number(dom.slider.value));
  });
  const commitPercent = () => {
    const sample = sampleNow();
    const typed = parseDecimalText(dom.percent.value, { reaches: 100 });
    if (sample === null) return;
    if (!(typed >= 0 && typed <= 100)) {
      refuseEntry(dom.percent, SHARE_REFUSAL);
      return;
    }
    choose(nearestGeneReadStep(steps, typed, sample.of));
    dom.percent.value = shareText(chosen, sample.of);
  };
  on(dom.percent, 'change', commitPercent);
  on(dom.percent, 'keydown', event => { if (event.key === 'Enter') commitPercent(); });
  /**
   * The action `cells.read-genes`: read genes for the first `cells` open
   * cells (never past what the gene index is kept for here), said while it
   * runs. Stopped, what was read is the step; a failure that read nothing is
   * refused (it was said).
   */
  async function readGenesAction({ cells }, { signal, heavy = null }) {
    const sample = sampleNow();
    if (sample === null) return null;
    // Priced now, at the link as measured now.
    const priced = await Promise.resolve(state.geneSampleCost(Math.min(cells, sample.of))).catch(() => null);
    const fits = priced?.index?.refusal == null ? Infinity : priced.index.fits;
    const target = Math.min(cells, sample.of, fits);
    // It takes over from a read filling the gene time (`readGenesForMoreCells`), which may have come this far meanwhile.
    const reached = sampleNow();
    const running = state.getGeneSampleGrowth?.() ?? null;
    if (reached === null || target <= reached.cells || (running !== null && !running.topUp)) return null;
    const what = target >= sample.of ? 'every open cell' : `${formatShare(target, sample.of)} of the open cells (${formatCountOf(target, 'cell')})`;
    const said = priced === null || target !== cells ? null : geneSampleCostText(priced);
    // Stopping the action stops the reading; what is read stays.
    const ended = await readGenesForMoreCellsSaid(state, target, said, what, { heavy, signal });
    const now = sampleNow();
    const read = now === null ? sample.of : now.cells;
    if (ended.ended === 'failed' && read <= sample.cells) throw ended.error;
    // What was read is what the step asked for (the `cells` state domain).
    asked = { cells: read, key: openCellsKey() };
    return { cells: read, stopped: read < target };
  }

  on(dom.action, 'click', () => {
    if (offers === 'stop') {
      // Ends the action reading them (`readGenesAction`): what is read stays.
      state.stopReadingGenesForMoreCells();
      return;
    }
    const sample = sampleNow();
    if (sample === null || chosen <= sample.cells) return;
    if (!dom.percent.validity.valid) {
      refuseField(dom.percent, SHARE_REFUSAL);
      return;
    }
    dom.action.disabled = true;
    // Its notification says how it went, a failure included.
    void getActions().dispatch('cells.read-genes', { cells: chosen }).catch(() => {}).finally(() => {
      if (!lifecycle.signal.aborted) render();
    });
  });

  // The chosen step priced again while it is shown: its time follows the
  // link as the reads measure it.
  repriceTimer = setInterval(() => {
    const sample = sampleNow();
    if (dom.root.hidden || sample === null || growthShown() !== null || chosen <= sample.cells || document.hidden) return;
    priceChosen();
  }, REPRICE_MS);
  onAbort(lifecycle.signal, () => clearInterval(repriceTimer));

  // A press on Read or Stop does what it was drawn as: neither turns into the other, nor goes, under it.
  const holdForPress = createPressHold(dom.actions, lifecycle.signal);
  const listener = () => holdForPress(() => { if (!lifecycle.signal.aborted) sync(); });
  state.on?.('gene-sample:changed', listener);
  onAbort(lifecycle.signal, () => state.off?.('gene-sample:changed', listener));
  sync();
  return {
    refresh: sync,
    /** The count of open cells genes were asked to be read for, on the cells open now; null when not asked on them. */
    genesAsked: () => (asked !== null && asked.key === openCellsKey() ? asked.cells : null),
    /** Put back a count asked for (a history step shown), for the cells open now. */
    setGenesAsked(cells) {
      if (cells !== null && (!Number.isSafeInteger(cells) || cells < 1)) throw Object.assign(new RangeError('Genes are asked for a whole number of cells.'), { code: 'gene-read-cells' });
      asked = cells === null ? null : { cells, key: openCellsKey() };
    },
    destroy() {
      lifecycle.abort();
    },
  };
}
