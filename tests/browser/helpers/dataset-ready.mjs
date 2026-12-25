/**
 * The moment a spec may act on the dataset just opened.
 *
 * A dataset is shown before its opening has ended. Its gene list is read
 * after the first view (`DataState.listPublishedGenes`): its cells are open,
 * but a gene named through the app's internals (the data layer, an analysis
 * controller) is not found yet. Its history begins only once its starting
 * view and its first coloring are applied (`app/history/dataset-history.js`):
 * an action taken before is applied and not recorded, so a spec that reads
 * what its action recorded (a step, an undo) finds nothing, or the opening's
 * coloring lands over the spec's. The app's own surfaces wait for the same
 * (`whenGenesListed`; the analysis forms open once it is read; the State
 * panel draws the history once it begins), so a spec waits for the same
 * signals -- never a timeout.
 */
import { expect, test } from './test.mjs';
import { waitForHistory } from './state-history.mjs';

/**
 * Wait until `cells` cells are open, the gene list is read and the history
 * of the dataset has begun: its opening has ended.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number} cells
 * @param {{timeout?: number}} [options]
 */
export async function waitForDatasetReady(page, cells, { timeout } = {}) {
  await expect.poll(
    () => page.evaluate(() => window._cellucidState?.pointCount ?? 0),
    timeout === undefined ? undefined : { timeout },
  ).toBe(cells);
  await page.evaluate(() => window._cellucidState.whenGenesListed());
  await waitForHistory(page);
}

/**
 * Wait until the page has finished what it started by itself: startup
 * ended (`data-startup-phase` is `ready`), the code it loads after its
 * first view there (`whenStartupCodeLoaded`), the gene list read
 * (`whenGenesListed`), the history of the dataset shown begun (one opened
 * after startup, from the picker or by an agent, begins it once its own
 * opening ends: `waitForDatasetReady`), and the viewer at rest: its frame loop
 * settled, which holds while the opening's frame-cost measurement is armed
 * or reads a sample (`getFrameScheduleState().settled`,
 * `rendering/full-detail-frame-cost.js`), every presented view drawn
 * from its final geometry (`isPresentedGeometrySettled`: no tree still to
 * land, no draw order still to adopt), and none in the middle of a change
 * (`app/state/managers/views-change.js` `viewsSteady`: a graph of groups or
 * neighbor edges still read, a smoke cloud still built, which no frame and
 * no action waits for), with the sidebar not sliding (the
 * panes take their final centers when it stops) and the State panel, while it
 * is open, showing the history the dataset opened with (it is drawn a frame
 * after the history starts and moves every row below it down: a click aimed
 * at a row while it moves is retried by Playwright with the row scrolled to
 * the foot of the sidebar). What a spec does after it lands on a
 * page that changes nothing by itself until something asks; a wait that
 * times out names what was still under way. A pulsing highlight (the `full`
 * quality's ring), smoke that drifts, the vector field overlay's particles and
 * a backdrop's motion keep the loop drawing by themselves and change nothing
 * else: a scene that draws for one of them alone (`animationNeverEnds`,
 * nothing invalidated or resized, no measurement armed) is at rest too.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{timeout?: number, engineHeld?: boolean}} [options] - The bound of
 *   the wait: by default the suite's expect timeout, which Playwright keeps
 *   out of the test's project and config, read from the run's metadata
 *   (`expectTimeoutMs`, `playwright.config.mjs`). `engineHeld`: the test
 *   holds Compute's engine back, so the page rests without it.
 */
export async function waitForPageAtRest(page, { timeout, engineHeld = false } = {}) {
  // One question, which the page answers by itself (`page.waitForFunction`
  // looks in the page every `AT_REST_EVERY_MS`, never asking the driver
  // again): a spec that measures frames (`compute-run-measure.mjs`) waits
  // for rest inside them, and every question the driver asks costs the
  // page's thread a frame's share (Firefox evaluates each through its
  // debugger, parsing it again: 6 to 9 ms), so asking again and again from
  // here would put the measurement's own time into the frames it measures.
  const wait = { id: Math.random(), timeout: timeout ?? test.info().config.metadata.expectTimeoutMs };
  try {
    await page.waitForFunction(pageAtRest, { id: wait.id, engineHeld }, { polling: AT_REST_EVERY_MS, timeout: wait.timeout });
  } catch (error) {
    if (error?.name !== 'TimeoutError') throw error;
    // A wait that ran out names what was still under way.
    expect(await page.evaluate(id => window.__cellucidAtRest?.id === id ? window.__cellucidAtRest.said : 'never asked', wait.id), 'the page at rest').toBe('at rest');
    throw error;
  }
}

/** How often the page looks whether it is at rest while it is not (`pageAtRest`), in milliseconds. */
const AT_REST_EVERY_MS = 100;

/**
 * In the page (`page.waitForFunction`): whether it is at rest
 * (`waitForPageAtRest`), what is still under way kept beside the wait's
 * `id` for a wait that runs out. Every page's startup publishes its phases
 * and ends `ready` (`app/startup-phase.js`, `main.js`), but only once
 * `main.js` has reached its first network step, after the viewer exists: a
 * page asked right after `domcontentloaded` may not have published one yet,
 * so the attribute is waited for, never skipped when absent. The gene list
 * is asked for once a wait (`whenGenesListed`) and waited for whole, asked
 * again when the dataset it was asked of is replaced; a gene list that
 * could not be read fails the wait at once, saying why.
 *
 * @param {{id: number, engineHeld: boolean}} asked
 * @returns {boolean}
 */
function pageAtRest({ id, engineHeld }) {
  if (window.__cellucidAtRest?.id !== id) window.__cellucidAtRest = { id, genesListed: null, said: 'not looked' };
  const wait = window.__cellucidAtRest;
  // The gene list of the dataset shown could not be read: the page will not
  // come to rest, so the wait fails at once with why (a throw ends
  // `page.waitForFunction`).
  const geneListFailure = window._cellucidState?.getGeneListFailure?.() ?? null;
  if (geneListFailure !== null) throw new Error(`The gene list could not be read: ${geneListFailure.message ?? geneListFailure}`);
  const underWay = () => {
    if (document.documentElement.getAttribute('data-startup-phase') !== 'ready') return 'the page has not started';
    if (window._comparisonModule === undefined) return 'the analysis tools are loading';
    if (!engineHeld && document.documentElement.dataset.codeArrived === undefined) return 'the compute engine is loading';
    if (wait.genesListed === null) {
      wait.genesListed = false;
      // A listing that ends otherwise (its dataset replaced, or its failure,
      // said above) is asked again at the next look: of the dataset shown then.
      void Promise.resolve(window._cellucidState?.whenGenesListed?.()).then(
        () => { wait.genesListed = true; },
        () => { wait.genesListed = null; },
      );
    }
    if (!wait.genesListed) return 'the gene list is being read';
    const history = window._cellucidHistories?.current();
    if (history != null && history.active == null) return 'the history of the dataset shown has not begun';
    const viewer = window._cellucidViewer;
    const schedule = viewer.getFrameScheduleState();
    const onlyItsOwnMotion = schedule.animationNeverEnds && !schedule.invalidated
      && !schedule.canvasResized && schedule.frameCostPhase === null;
    // The frames drawn since the last cause, how long ago it came and the
    // display interval the page measured tell a page that keeps changing
    // from one whose frames come slowly (a browser ticking once a second);
    // each term of `settled` tells which one holds it, and whether the loop
    // is armed or paused, whether it will draw again by itself.
    if (!schedule.settled && !onlyItsOwnMotion) {
      return `drawing: ${JSON.stringify({
        lastCause: schedule.lastCause,
        framesDrawnSinceCause: schedule.framesDrawnSinceCause,
        msSinceCause: Math.round(schedule.msSinceCause),
        displayIntervalMs: schedule.ambientPacing.displayIntervalMs,
        frameArmed: schedule.frameArmed,
        paused: schedule.paused,
        invalidated: schedule.invalidated,
        canvasResized: schedule.canvasResized,
        animationCause: schedule.animationCause,
        frameCostPhase: schedule.frameCostPhase,
        frameCostOwesFrames: schedule.frameCostOwesFrames,
        deferredWebGLChecks: schedule.deferredWebGLChecks,
      })}`;
    }
    if (!viewer.isPresentedGeometrySettled()) return 'a view awaits its final geometry';
    // What an overlay reads or computes before it is drawn is no action and draws no frame: the change says it is under way.
    if (window._cellucidViewsSteady() !== null) return 'what the views show is still being changed';
    // The sidebar's slide counts as shown: the area beside it, and so each
    // pane's center, is published once it has stopped
    // (`sidebar-controls.js`). Until then a view is drawn, and picked, around
    // the center it had before, so a pick at the canvas center inside the
    // slide misses a cell drawn beside it (measured:
    // 38_decisions_testing_and_hosted_runners/02_waiting_and_fixed_device.md).
    if ((document.getElementById('sidebar')?.getAnimations().length ?? 0) > 0) return 'the sidebar is sliding';
    // The State panel draws its graph only while no closed section holds it (`visibility-gate.js`).
    const graph = document.getElementById('history-graph');
    const graphShown = graph !== null && graph.closest('details:not([open])') === null
      && !(document.getElementById('sidebar')?.classList.contains('hidden') ?? false);
    if (window._cellucidHistories?.current()?.active != null && graphShown && graph.hidden) return 'the State panel has not drawn the history yet';
    return 'at rest';
  };
  try {
    wait.said = underWay();
  } catch (error) {
    // A page in the middle of a change it makes by itself (its viewer not made yet) is not at rest.
    wait.said = `not at rest: ${error?.message ?? error}`;
  }
  return wait.said === 'at rest';
}

/**
 * Wait until every action asked of the page so far is done: a control's
 * change is dispatched as an action and applied when those before it have
 * finished, with whatever it reads on the way (a field's values), so the
 * state it leads to is there only then (`getActions().idle()`, the
 * dispatcher's own promise). A spec that goes on through the page's
 * internals (a domain restored directly, a pick, a selection gesture) waits
 * for it first: through the interface the dispatcher keeps the order itself.
 * The page is asked for its own dispatcher (`window._cellucidActions`): on a
 * page as deployed, which runs its bundle, the module imported by its path is
 * a second one that nothing was asked of. A page that has not started has
 * none, and nothing was asked of it.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function whenActionsDone(page) {
  await page.evaluate(() => window._cellucidActions?.idle());
}

/**
 * Wait until the history has recorded every change asked of the page so
 * far: each action dispatched (`whenActionsDone`) and each change it observes
 * rather than dispatches (a section opened or closed, an analysis row shown,
 * the theme chosen: `ui/modules/layout-actions.js` and `analysis/actions.js`
 * record a person's change after its event, each read when its turn comes),
 * which the dispatcher's `idle` does not wait for: the history's own `idle`.
 * A helper that changes by script what a recorded domain reads and puts it
 * back (the walk's sidebar width, `walk.mjs`) changes it only now and waits
 * again once it is back: a step read while the change stood would hold it,
 * and the history would then take the state put back for a change made
 * outside it ("Changed outside the history").
 *
 * @param {import('@playwright/test').Page} page
 */
export async function whenRecorded(page) {
  await page.evaluate(async () => {
    await window._cellucidActions?.idle();
    await window._cellucidHistories?.current()?.idle();
  });
}

/**
 * Choose the categorical field a file is colored by through the Color by
 * control, and wait until the legend it leads to is the one that stays.
 *
 * A file opens colored by its first coloring (`first-coloring.js`) before its
 * history begins, the choice is then applied as an action, and the legend is
 * built anew by each (and once more as the field's counts arrive): a list
 * read or scrolled before the last of them is a list the next draw replaces,
 * detached, so the scroll is lost (a third draw can follow the list by over
 * 100 ms; measured: 38_decisions_testing_and_hosted_runners/02_waiting_and_fixed_device.md). So:
 * the file's history has begun, the choice is made, and every action is done.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} datasetName - the name the opened file shows
 * @param {string} label - the field's label in the control
 */
export async function chooseCategoricalField(page, datasetName, label) {
  await waitForHistory(page, { dataset: datasetName });
  await page.locator('#categorical-field').selectOption({ label });
  await whenActionsDone(page);
}

/**
 * Choose the focused view's navigation mode through its select, and wait
 * until the viewer navigates by it. The select shows the choice at once; the
 * mode is applied by the `camera.navigation.set` it dispatches, in its turn
 * (`camera-controls.js`), so the select's value is no sign the viewer moved
 * by it yet.
 *
 * @param {import('@playwright/test').Page} page
 * @param {'orbit'|'planar'|'free'} mode
 */
export async function chooseNavigationMode(page, mode) {
  await page.locator('#navigation-mode').selectOption(mode);
  await whenActionsDone(page);
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getNavigationMode())).toBe(mode);
}

/**
 * Wait until the page shows every action asked of it so far: done
 * (`whenActionsDone`; the dispatcher's `idle` includes recording the step)
 * and drawn. The History panel draws a new step on a later frame, at most
 * once a frame (`ui/modules/state/index.js`), as do the controls that
 * follow a store; the History sits above every other panel of the sidebar,
 * so its new row moves each control below it. A spec that clicks again in
 * the sidebar right after a step (Save position, twice) clicks once the page
 * shows that step, or the press and the release land on either side of the
 * row (`split-clicks.mjs`); the row can come a frame or two after the click
 * returns (measured: 38_decisions_testing_and_hosted_runners/02_waiting_and_fixed_device.md).
 *
 * @param {import('@playwright/test').Page} page
 */
export async function whenActionsShown(page) {
  await whenActionsDone(page);
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
}

/**
 * Wait until the code the page imports by itself once its first view stands
 * is in: the analysis tools and Compute's engine (`main.js`, `comeBehind`),
 * hundreds of files that keep arriving long after it on a loaded machine.
 * The page publishes `window._comparisonModule` in the continuation of the
 * first import and `data-code-arrived` once every file of both has loaded
 * and run; nothing else is imported without being asked for (a panel
 * opened, a figure exported, a worker started). No time of its own bounds the wait: the files arrive as fast as the
 * machine serves them, and the test's timeout is the fence.
 */
export async function whenStartupCodeLoaded(page) {
  await page.waitForFunction(() => window._comparisonModule !== undefined && document.documentElement.dataset.codeArrived === 'true', null, { timeout: 0 });
}
