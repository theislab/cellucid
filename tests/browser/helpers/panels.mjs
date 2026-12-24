import { takeSplitClicksOn } from './split-clicks.mjs';
import { expect } from './test.mjs';

/**
 * Visualization, Navigation and Compare views start collapsed. A spec that
 * drives their controls opens them first, as a user does.
 */
export const COLLAPSED_BY_DEFAULT = Object.freeze([
  'visualization-section',
  'navigation-section',
  'compare-views-section',
]);

/**
 * The Session panel's collapsible sections (`ui/modules/session-sections.js`),
 * collapsed by default: Subsampling (Cells to open, Genes read for) and Data
 * mapping, by their header buttons.
 */
export const SESSION_SECTION_TOGGLES = Object.freeze({
  subsampling: 'reading-toggle',
  dataMapping: 'data-mapping-toggle',
});

/**
 * Opens one Session section, as a person does with a click on its header,
 * and returns once it is open.
 *
 * The header is bound with the rest of the interface (`initUI`, after which
 * the page keeps `window._cellucidUi`): a click before that reaches nothing,
 * so the helper waits for it. From then on a click toggles the section, and
 * the header is clicked until it says it is open, for two things can happen
 * between the look and the click that a person would answer the same way,
 * by clicking again:
 * - the page opens the section itself when it has something to show there
 *   (`expandSessionSection`: genes read for a sample of the open cells),
 *   and a click that lands just after closes it again;
 * - the header sits under the Dataset box, which fills in while the start
 *   dataset opens and moves it: a click whose press and release fell on
 *   either side of such a move is no click (`split-clicks.mjs`). It is
 *   reported as one, and taken here as answered.
 *
 * @param {import('@playwright/test').Page} page
 * @param {keyof typeof SESSION_SECTION_TOGGLES} name
 */
export async function openSessionSection(page, name) {
  const id = SESSION_SECTION_TOGGLES[name];
  const toggle = page.locator(`#${id}`);
  await page.waitForFunction(() => window._cellucidUi !== undefined, null, { timeout: 0 });
  await expect.poll(async () => {
    if (await toggle.getAttribute('aria-expanded') !== 'true') {
      await toggle.click();
      await takeSplitClicksOn(page, id);
    }
    return toggle.getAttribute('aria-expanded');
  }).toBe('true');
}

/**
 * Has every page of `page`'s context start with the Session sections open,
 * as a viewer who opened them before does (the open state is this browser's
 * preference, `localStorage`): for a spec that drives Cells to open, Genes
 * read for or the data mapping across openings and reloads, and is not
 * about the sections themselves.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function openSessionSectionsOnLoad(page) {
  await page.context().addInitScript(() => {
    try {
      localStorage.setItem('cellucid_session_sections', JSON.stringify({ subsampling: true, dataMapping: true }));
    } catch {
      // A page that keeps nothing: the spec opens the sections itself.
    }
  });
}

/** Opens Subsampling (Cells to open, Genes read for). */
export function openReadingSection(page) {
  return openSessionSection(page, 'subsampling');
}

/** Opens Data mapping. */
export function openDataMapping(page) {
  return openSessionSection(page, 'dataMapping');
}

/**
 * Opens the panels and returns once each one opened has dispatched its
 * `toggle`. That event is queued as a task, so returning right after setting
 * `open` would leave it pending: a listener a spec attaches next (the toggle
 * counter of `panel-header-controls.spec.mjs`) could still receive it, and
 * macOS WebKit delivers it, counting a toggle no control had caused.
 *
 * A section's open state is the layout domain's: one opened while a dataset
 * opens is either in the state the dataset's history starts from or a step of
 * it ("Opened Visualization"), by which comes first, which is the engine's
 * timing (and one opened while the history's first state is read can be
 * neither, then a change made outside it). So the sections open as a person
 * opens them, once no opening is under way: startup has ended (its dataset
 * and that dataset's starting view included, `data-startup-phase`), no
 * dataset a person chose is opening (the Dataset box is busy), and the history
 * of the dataset shown has begun (`app/history/dataset-history.js`), checked
 * in the task that opens them. Every engine then records the same history.
 * An opening the spec holds (a request it lets go later) or one that waits on
 * the person (a sign-in) ends only once they answer, so the panels open at
 * once, while it is under way, and are part of the state its history starts
 * from; while it waits on the person the Session panel's sections are left as
 * they are: Cellucid is still starting and their headers do not open.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{opening?: 'ended'|'held'|'waits-on-person'}} [options] - `opening`: the
 *   opening under way, if any: to be waited for (`ended`), held by the spec
 *   (`held`), or waiting on the person (`waits-on-person`)
 */
export async function openCollapsedPanels(page, { opening = 'ended' } = {}) {
  if (!OPENINGS.includes(opening)) throw new RangeError(`An opening is ${OPENINGS.join(', ')}, not ${opening}.`);
  await openPhoneSheet(page);
  if (opening !== 'waits-on-person') {
    await openReadingSection(page);
    await openDataMapping(page);
  }
  await page.evaluate(async ([ids, waitForOpening]) => {
    const opening = () => {
      if (document.documentElement.dataset.startupPhase !== 'ready') return true;
      if (document.getElementById('dataset-info')?.getAttribute('aria-busy') === 'true') return true;
      const history = window._cellucidHistories?.current() ?? null;
      return history !== null && history.active === null;
    };
    while (waitForOpening && opening()) await new Promise(resolve => requestAnimationFrame(resolve));
    await Promise.all(ids.map(id => {
      const section = document.getElementById(id);
      if (!(section instanceof HTMLDetailsElement)) {
        throw new Error(`#${id} is not a panel`);
      }
      if (section.open) return null;
      const toggled = new Promise(resolve => {
        section.addEventListener('toggle', resolve, { once: true });
      });
      section.open = true;
      return toggled;
    }));
    // Where History settings record panels (off by default), each section opened is a step of the history, drawn
    // as a row of the History panel a frame after it is recorded; the row moves every panel below it, so the helper
    // ends once it is drawn (as `whenRecorded`, then `whenActionsShown`'s two frames, `dataset-ready.mjs`): a click
    // right after would land on a moving panel.
    await window._cellucidHistories?.current()?.idle();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, [COLLAPSED_BY_DEFAULT, opening === 'ended']);
}

/** How a spec stands to a dataset's opening under way when it opens the panels (`openCollapsedPanels`). */
const OPENINGS = Object.freeze(['ended', 'held', 'waits-on-person']);

/**
 * On a phone the panel starts as its peek bar (the plot comes first); a
 * spec that drives the panel's controls opens it, as a person does, with a
 * tap on the bar. Elsewhere, or once open, nothing happens.
 */
export async function openPhoneSheet(page) {
  const bar = page.locator('#phone-sheet-bar');
  if (!(await bar.isVisible())) return;
  await bar.click();
  await expect(page.locator('#sidebar')).not.toHaveClass(/\bhidden\b/);
  // The sheet rises from the bar: what it shows, and where, is final once
  // that is over.
  await expect.poll(() => page.locator('#sidebar').evaluate(sidebar => sidebar.getAnimations().length)).toBe(0);
}

/**
 * Waits until `frame` floats and its lift is over. Undocking plays a lift
 * (`floating-enter`, `_accordion.css`): the frame scales up from 0.96 and its
 * card's shadow grows. A box or shadow read while it runs is neither what the
 * window settles to nor what is on the screen a moment later.
 *
 * @param {import('@playwright/test').Locator} frame
 */
export async function expectFloatingSettled(frame) {
  await expect(frame).toHaveClass(/\baccordion-floating\b/);
  await expect(frame).not.toHaveClass(/\bfloating-enter\b/);
}
