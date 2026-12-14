/**
 * @fileoverview Scrub: a slider over a ladder computed already recolors the
 * view in focus rung by rung; letting go records one `color.by`, of the rung
 * chosen.
 *
 * - **The ladder** (`mountedLadder`): the mounted results of the method
 *   that differ only in the value its sweep sets (`computed-value.js`
 *   `siblingsOf`), not restricted to some categories, of the rung the view
 *   is colored by when it is one, else of the newest ladder mounted. With
 *   none, one button computes the ladder the method's sweep offers
 *   (`gestureOptions` `ladder`), priced on the line; the slider appears when
 *   it lands. Scrub draws nothing on the plot: no stroke is armed.
 * - **Before the slider is on**, every rung's codes are read and what
 *   showing a rung does over every cell is done ahead, in slices
 *   (`prepareRung`: its per-category totals and its centroids for the
 *   view's layout), so a move never waits on a read or on that work.
 * - **A move** recolors the view by the rung with the coloring's own setter
 *   (the state's, as a step's restore and a landing color a view), at most
 *   once an animation frame, the latest move winning; nothing is recorded
 *   while the slider moves. The slider's input runs at the top of the
 *   viewer's frame (`rendering/frame-phases.js`), so a rung read already is
 *   shown there and that frame draws its colours; what only reflects the
 *   coloring (the legend, the Color by menus: `refreshView`) is drawn once
 *   that frame has ended, once however many rungs a drag passed in it
 *   (`reflect`). **Letting go** (the pointer released, the slider
 *   left, `SCRUB_SETTLE_MS` after a key, a move of the history, or another
 *   action on the coloring starting) records one step,
 *   `recordObserved('color.by', …)`, from the coloring before the scrub to
 *   the rung let go: the camera's pattern, one step a scrub however many
 *   rungs it passed. It is observed at the let-go and recorded once the
 *   view shows the rung, so the history's idle covers it from the let-go.
 *   A release first runs the move no frame has run yet (the slider's
 *   `flush`): a drag released before a frame is drawn ends on its last
 *   position. A key's move is observed at the key, with its let-go as the
 *   work it set off; a newer key's move takes over (the older records
 *   nothing), so keys resting are one step and the history's idle covers
 *   it from the first key.
 * - **Reduced motion** (read at each move): the readout follows every move,
 *   and the view is recolored once, when the scrub is let go.
 *
 * @module app/compute/ui/gestures/scrub
 */

import { createButton, createSliderField } from '../../../ui/components/controls.js';
import { runAfterNextFrame } from '../../../../rendering/frame-phases.js';
import { onNextMacrotask } from '../../../../utils/yield-macrotask.js';
import { prefersReducedMotion } from '../../../../utils/reduced-motion.js';
import { debounce } from '../../../../utils/debounce.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { isCancellation } from '../../../../utils/abort.js';
import { presentedRef } from '../../../../data/anndata/element-slots.js';
import { siblingsOf } from '../../computed-value.js';
import { COMPUTE_LADDER, NEXT, SCRUB_LABEL, rungWords } from './words.js';

/** Why the slider is off while the ladder's rungs are read. */
const READING = 'Reading the ladder\'s resolutions first, so the slider recolors without waiting';

/** How long after a key moves the slider it is let go: the camera's settle after a key. */
const SCRUB_SETTLE_MS = 120;

/**
 * @typedef {object} Rung
 * @property {number} value - The value the sweep sets (its resolution)
 * @property {string} key - Its labeling's obs key, as the page shows it
 * @property {number|null} clusters
 * @property {string} id - The result's id
 */

/**
 * The ladder the gestures read in a view, ascending: of the rung the view
 * is colored by (`coloredKey`) when it is one, else of the newest result of
 * a ladder mounted; null where none holds two rungs.
 *
 * @param {ReadonlyArray<import('../../computed-value.js').MountedResult>} results - The computed value's, in the order they joined
 * @param {{id: string}} method
 * @param {{each: string|null, restrict: string|null}} options - `define-method.js` `gestureOptions`
 * @param {string|null} coloredKey - The obs key the view is colored by
 * @returns {Rung[]|null}
 */
export function mountedLadder(results, method, options, coloredKey) {
  if (options.each === null) return null;
  const labelsOf = result => result.elements.find(element => element.structure === 'obs.labels') ?? null;
  const rungOf = result => {
    const params = result.recipe?.params ?? {};
    const labels = labelsOf(result);
    if (result.method !== method.id || labels === null || typeof params[options.each] !== 'number') return null;
    if (options.restrict !== null && (params[options.restrict] ?? null) !== null) return null;
    return { value: params[options.each], key: presentedRef(labels).key, clusters: Number.isSafeInteger(result.summary?.clusters) ? result.summary.clusters : null, id: result.id };
  };
  const ladderOf = result => {
    const rungs = siblingsOf(results, result, options.each).map(rungOf).filter(rung => rung !== null);
    return rungs.length >= 2 ? rungs : null;
  };
  const colored = coloredKey === null ? undefined : results.find(result => rungOf(result)?.key === coloredKey);
  if (colored !== undefined) return ladderOf(colored);
  for (let at = results.length - 1; at >= 0; at--) {
    if (rungOf(results[at]) === null) continue;
    const ladder = ladderOf(results[at]);
    if (ladder !== null) return ladder;
  }
  return null;
}

/**
 * The Scrub's controls in the drawing mode: the slider over the ladder, or
 * the button that computes one.
 *
 * @param {object} ctx - The drawing mode's (`draw-mode.js`)
 * @returns {{root: HTMLElement, refresh: () => void, letGo: () => Promise<void>, destroy: () => void}}
 */
export function createScrub(ctx) {
  const { state, actions } = ctx;
  const root = document.createElement('div');
  root.className = 'compute-draw-scrub';
  const compute = createButton({ label: COMPUTE_LADDER, variant: 'secondary', className: 'compute-draw-ladder' });
  /** @type {Rung[]} */
  let rungs = [];
  /** The ladder the slider is drawn for, by its rungs' ids. */
  let drawnFor = '';
  /** The rungs' codes read: the slider is on. */
  let ready = false;
  let reading = null;
  let slider = null;
  /** A scrub under way: moved since it was last let go. */
  let scrubbing = false;
  let dragging = false;
  /** The rung asked for last. */
  let wanted = -1;
  /** A recolor under way: showing `wanted` until the view shows it. */
  let recolorUnderWay = false;
  /** The surfaces that reflect the coloring are to be drawn again once the frame under way has ended (`reflect`). */
  let reflectAsked = false;
  /**
   * The step of the key moves not let go yet: observed at the last key, at its rung, with the let-go as its work
   * (`keyed`); null with none.
   * @type {{at: number, letGo: (shown: Promise<boolean>|boolean) => void, recorded: Promise<void>}|null}
   */
  let keyStep = null;
  /** The recolor in turn: settled once the view shows `wanted`. @type {Promise<void>} */
  let recoloring = Promise.resolve();
  const abort = new AbortController();

  const { fieldIndexOf } = ctx;

  /** Whether the view in focus is colored by `key` now (read from the view: a step or a restore may have colored it). */
  const isShown = key => key !== undefined && ctx.coloredKey(state.getActiveViewId()) === key;

  /**
   * Read the rung field at `index` and do ahead, in slices, what showing it
   * does over every cell (`prepareCategoryFieldActivation`): a move then
   * shows it in the frame it runs in.
   */
  async function prepareRung(index, signal) {
    await state.ensureFieldLoaded(index, { silent: true, signal });
    const field = state.getFields()[index];
    if (field.kind === 'category') await state.prepareCategoryFieldActivation(field, { signal });
  }

  /**
   * The surfaces that only reflect the coloring (`refreshView`: the legend,
   * the Color by menus) drawn again once the frame under way has drawn the
   * rung and ended: after the viewer's frame (`runAfterNextFrame`), on the
   * task after it, so the frame that recolors holds the recolor and its draw
   * alone. One a frame, however many rungs were shown in it.
   */
  function reflect() {
    if (reflectAsked) return;
    reflectAsked = true;
    runAfterNextFrame(() => onNextMacrotask(() => {
      reflectAsked = false;
      if (!abort.signal.aborted) ctx.refreshView();
    }));
  }

  /**
   * Color the view in focus by rung `at`, as a step's restore does: nothing
   * recorded. A rung the page holds is shown at once (`setActiveField`, in
   * the frame the move runs in); one the page let go since the slider turned
   * on is read and prepared first.
   */
  async function show(at) {
    const index = fieldIndexOf(rungs[at].key);
    if (index < 0) return;
    if (!state.getFields()[index].loaded) {
      await prepareRung(index, abort.signal);
      if (abort.signal.aborted) return;
    }
    state.setActiveField(index);
    reflect();
  }

  /** Show `wanted` until the view shows it: a move made while a rung is read is shown once that read ends. */
  async function showWanted() {
    recolorUnderWay = true;
    try {
      let asked = -1;
      while (asked !== wanted && !abort.signal.aborted) {
        asked = wanted;
        if (asked >= 0 && !isShown(rungs[asked]?.key)) await show(asked);
      }
    } catch (error) {
      if (!isCancellation(error)) ctx.fail(error);
    } finally {
      recolorUnderWay = false;
    }
  }

  /**
   * Have the view show rung `at`: now, where no recolor is under way (its
   * synchronous part runs before this returns), else once the one under way
   * has read its rung, which a newer ask makes the last.
   */
  function recolor(at) {
    wanted = at;
    if (!recolorUnderWay) recoloring = showWanted();
    return recoloring;
  }

  /**
   * Observe the step of a scrub: one `color.by`, of rung `at`, with `after` as the work it set off
   * (`recordObserved`'s `after`), so from now on the history's idle, a move and an action on the coloring wait for
   * the step; `after` resolving `false` records nothing.
   */
  function observe(at, after) {
    const { key } = rungs[at];
    return actions.recordObserved('color.by', { field: { source: 'obs', key } }, {}, { field: key, source: 'obs', kind: 'category' }, { person: true, after })
      .then(() => {}, error => ctx.fail(error));
  }

  /**
   * The step of a scrub, of the rung let go, recorded once the view shows it: observed here, at the let-go (or at the
   * key, `keyed`), with the recolor as its work; a recolor that ends without the rung shown (a newer move took over,
   * the mode closed) records nothing.
   */
  function letGo() {
    settle.cancel();
    if (!scrubbing) return Promise.resolve();
    scrubbing = false;
    const at = Number(slider.input.value);
    const { key } = rungs[at];
    const shown = recolor(at).then(() => !abort.signal.aborted && isShown(key));
    // The keys' step is this one while the slider stands at its rung; a drag after the keys moved it on, and the
    // let-go's own step takes over.
    const step = keyStep;
    keyStep = null;
    if (step !== null && step.at === at) {
      step.letGo(shown);
      return step.recorded;
    }
    step?.letGo(false);
    return observe(at, shown);
  }

  /** A key's move: its step observed now, let go once the keys rest; the one a newer key took over records nothing. */
  function keyed(at) {
    keyStep?.letGo(false);
    /** @type {(shown: Promise<boolean>|boolean) => void} */
    let letGoWith = () => {};
    const after = new Promise(resolve => { letGoWith = resolve; });
    keyStep = { at, letGo: letGoWith, recorded: observe(at, after) };
    settle();
  }

  function moved(at) {
    if (!ready) return;
    scrubbing = true;
    if (!prefersReducedMotion()) void recolor(at);
    if (!dragging) keyed(at);
  }

  /** A key's move is let go once the keys rest. */
  const settle = debounce(() => { void letGo(); }, SCRUB_SETTLE_MS);

  function drawSlider() {
    const colored = ctx.coloredKey(state.getActiveViewId());
    const start = Math.max(0, rungs.findIndex(rung => rung.key === colored));
    slider = createSliderField({
      label: SCRUB_LABEL,
      min: 0,
      max: rungs.length - 1,
      step: 1,
      value: start,
      format: at => {
        const rung = rungs[Math.round(at)];
        const words = rung === undefined ? '' : rungWords(rung.value, rung.clusters);
        slider?.input.setAttribute('aria-valuetext', words);
        return words;
      },
      onInput: at => moved(Math.round(at)),
    });
    slider.root.classList.add('compute-draw-slider');
    slider.input.setAttribute('aria-valuetext', rungWords(rungs[start].value, rungs[start].clusters));
    setControlAvailability(slider.input, ready ? null : READING);
    // A press lets go the keys' scrub first, at the rung the keys left (their move no frame has run yet included;
    // the press's own move comes after its `pointerdown` in every engine), so a drag started while they settle is
    // a step of its own.
    slider.input.addEventListener('pointerdown', () => {
      if (!dragging) {
        slider.flush();
        void letGo();
      }
      dragging = true;
    }, { signal: abort.signal });
    // Leaving the slider lets go, but not during a drag: WebKit blurs a focused slider at the press, after the
    // press's own move, and the release ends the drag.
    slider.input.addEventListener('blur', () => { if (!dragging) void letGo(); }, { signal: abort.signal });
    root.replaceChildren(slider.root);
  }

  /** Read every rung's codes, then turn the slider on. */
  function readRungs() {
    reading?.abort();
    const asked = new AbortController();
    reading = asked;
    ready = false;
    ctx.say({ line: `Reading ${rungs.length} resolutions`, detail: 'Each resolution of the ladder is read once, so the slider recolors without waiting.', tone: 'info' });
    const keys = rungs.map(rung => rung.key);
    (async () => {
      for (const key of keys) {
        const index = fieldIndexOf(key);
        if (index >= 0) await prepareRung(index, asked.signal);
      }
    })().then(() => {
      if (asked.signal.aborted || reading !== asked) return;
      ready = true;
      if (slider !== null) setControlAvailability(slider.input, null);
      ctx.say(NEXT.scrub);
    }, error => {
      if (!isCancellation(error) && !asked.signal.aborted) ctx.fail(error);
    });
  }

  compute.addEventListener('click', () => { ctx.computeLadder(); }, { signal: abort.signal });
  // A drag is let go where the pointer is released, on the slider or not (a press that moved nothing lets go nothing).
  // The release comes before the slider's `change`, and a drag's input and release can all land before a frame: the
  // move no frame has run yet runs first, while `dragging` still says it is the drag's, so the let-go sees the last
  // one.
  const released = () => {
    if (!dragging) return;
    slider.flush();
    dragging = false;
    void letGo();
  };
  globalThis.window.addEventListener('pointerup', released, { signal: abort.signal });
  globalThis.window.addEventListener('pointercancel', released, { signal: abort.signal });
  // A move of the history lets the scrub go first, so Undo undoes it (the camera's settler).
  const removeSettler = actions.addSettler(() => letGo());
  // So does another action on the coloring, started while the scrub is under way.
  const unsubscribe = actions.subscribe(event => {
    if (!scrubbing || event.kind !== 'start' || event.meta.internal || event.meta.rewrite !== null) return;
    if (actions.catalog.get(event.type).touches.includes('active-field')) void letGo();
  });

  return {
    root,
    /** Draw the slider over the view's ladder, or the button that computes one. */
    refresh() {
      if (scrubbing) return;
      const ladder = mountedLadder(ctx.results(), ctx.method, ctx.options, ctx.coloredKey(state.getActiveViewId()));
      if (ladder === null) {
        reading?.abort();
        rungs = [];
        drawnFor = '';
        slider = null;
        root.replaceChildren(compute);
        ctx.sayLadderPrice();
        return;
      }
      const ids = ladder.map(rung => rung.id).join(' ');
      rungs = ladder;
      if (ids !== drawnFor) {
        drawnFor = ids;
        drawSlider();
        readRungs();
        return;
      }
      // The same ladder: the slider follows the coloring a step or a restore set.
      const colored = rungs.findIndex(rung => rung.key === ctx.coloredKey(state.getActiveViewId()));
      if (colored >= 0 && slider !== null) slider.setValue(colored);
      if (ready) ctx.say(NEXT.scrub);
    },
    letGo,
    destroy() {
      abort.abort();
      reading?.abort();
      settle.cancel();
      keyStep?.letGo(false);
      keyStep = null;
      removeSettler();
      unsubscribe();
      root.remove();
    },
  };
}
