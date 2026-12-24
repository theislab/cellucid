/**
 * @fileoverview The figure page's window (`app/figure-page/` is the page):
 * a floating window of the page's own, so a view can be colored and added
 * while the page is seen to grow. It holds what the page is laid out by (its
 * width, its letters, a view or a text more), the sheet (`sheet.js`), and one
 * line of what the page is, with its files.
 *
 * It opens from the Figure export panel, and when a person adds a panel
 * anywhere (*Add to figure* at a plot). Which windows are open is not part
 * of the state; the page is.
 *
 * @module app/ui/modules/figure-page
 */

import { FIGURE_EXPORT_DPIS } from '../../../exports/figure/session-settings.js';
import { FIGURE_WIDTH_PRESETS, formatMm } from '../../../exports/figure/figure-size.js';
import { panelsOf } from '../../../figure-page/page.js';
import { getActions } from '../../../actions/index.js';
import { dispatchFromControl } from '../../../actions/control-dispatch.js';
import { getDockableAccordions } from '../../../dockable-accordions-registry.js';
import { FLOATING_MARGIN } from '../../../dockable-accordions/geometry.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { createButton, createDetailedStatusLine, createSelect } from '../../components/controls.js';
import { openMenu } from '../../components/menu.js';
import { createFigurePageSheet, panelWords } from './sheet.js';
import { debounce } from '../../../../utils/debounce.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { notices } from '../../../../utils/notices.js';

/** The size the window opens at, and the least it can be given (CSS pixels). */
const OPENS_AT = Object.freeze({ width: 640, height: 600 });
const LEAST = Object.freeze({ minWidth: 300, minHeight: 260 });
/** How long the page is still before what is out of date is looked up again (ms). */
const SETTLES_MS = 150;
const DPI = 300;
/** A journal's columns, in the word that fits beside their millimetres. */
const COLUMNS = Object.freeze({ 'single-column': 'single', 'one-and-half-column': '1.5', 'double-column': 'double' });

/**
 * @param {{
 *   figurePage: ReturnType<typeof import('../../../figure-page/index.js').createFigurePage>,
 *   documentRef?: Document,
 * }} options
 */
export function createFigurePageWindow({ figurePage, documentRef = document }) {
  /** The open window: its section and what ends it, or null. @type {{details: HTMLDetailsElement, close: () => void}|null} */
  let shown = null;

  function build() {
    const over = new AbortController();
    const { signal } = over;
    const make = (tag, className, parent = null) => {
      const element = documentRef.createElement(tag);
      element.className = className;
      parent?.append(element);
      return element;
    };
    const dockable = getDockableAccordions();
    if (dockable === null) return null;

    const details = /** @type {HTMLDetailsElement} */ (make('details', 'accordion-section window-panel figure-page-window'));
    details.open = true;
    // Its controls are the page's (a state domain of its own), not settings a session lists.
    details.dataset.stateSerializerSkip = 'true';
    const summary = make('summary', '', details);
    make('span', 'disclosure-title', summary).textContent = 'Figure page';
    const content = make('div', 'accordion-content figure-page-content', details);

    /** Run an action as the person's, the sheet marked busy while it draws. */
    let running = 0;
    async function act(type, params) {
      running += 1;
      sheet.root.setAttribute('aria-busy', 'true');
      try {
        return await dispatchFromControl(type, params, { failure: 'The figure page could not be changed', category: 'download' });
      } finally {
        running -= 1;
        if (running === 0) sheet.root.removeAttribute('aria-busy');
      }
    }
    const sheet = createFigurePageSheet({ figurePage, act, documentRef, signal });

    const top = make('div', 'figure-page-bar', content);
    const addView = createButton({
      label: 'Add view', title: 'Add a view as it is now, in the style of Figure export', className: 'btn-compact',
      onClick() {
        const views = figurePage.views();
        if (views.length === 1) void act('figure.panel.add', { view: views[0].view });
        else openMenu({ anchor: addView, label: 'Add a view', items: views.map(({ view, words }) => ({ label: words, run: () => { void act('figure.panel.add', { view }); } })) });
      },
    });
    const addText = createButton({ label: 'Add text', title: 'Write a text on the page', className: 'btn-compact', onClick: () => sheet.writeText(null) });
    const width = createSelect({ options: [], onChange: value => { void act('figure.page.set', { width: Number(value) }).then(done => { if (done === null) show(); }); } });
    width.setAttribute('aria-label', 'Width of the page');
    width.title = 'Width of the page, as printed: a journal\'s single, 1.5 or double column';
    const letters = createSelect({
      options: [{ value: 'lower', label: 'a, b, c' }, { value: 'upper', label: 'A, B, C' }, { value: 'none', label: 'No letters' }],
      onChange: value => { void act('figure.page.set', { letters: value }); },
    });
    letters.setAttribute('aria-label', 'Letters of the panels');
    letters.title = 'Letters of the panels: a, b as Nature prints them, A, B as Cell and Science do';
    top.append(addView, addText, make('span', 'figure-page-space'), width, letters);

    content.append(sheet.root);

    const foot = make('div', 'figure-page-bar', content);
    const status = createDetailedStatusLine({ tip: 'figure-page', label: 'About the figure page' });
    const dpi = createSelect({ options: FIGURE_EXPORT_DPIS.map(value => ({ value: String(value), label: `${value} dpi`, selected: value === DPI })) });
    dpi.setAttribute('aria-label', 'Resolution of the PNG');
    dpi.title = 'Resolution of the PNG';
    // Said in the window's own line, until the page changes: a notice would cover the buttons beside it.
    let saved = null;
    const save = async format => {
      const done = await dispatchFromControl('figure.page.export', { format, ...(format === 'png' ? { dpi: Number(dpi.value) } : {}) }, { failure: 'The figure page could not be saved', category: 'download' });
      if (done === null) return;
      saved = format.toUpperCase();
      void look();
    };
    const png = createButton({ label: 'PNG', title: 'Download the page as a PNG', className: 'btn-compact', onClick: () => save('png') });
    const svg = createButton({ label: 'SVG', title: 'Download the page as an SVG, in millimetres', className: 'btn-compact', onClick: () => save('svg') });
    const pdf = createButton({ label: 'PDF', title: 'Download the page as a PDF, its fonts in it', className: 'btn-compact', onClick: () => save('pdf') });
    const again = createButton({
      label: 'Update', title: 'Draw again every panel that is out of date', className: 'btn-compact',
      async onClick() {
        const done = await act('figure.page.set', { draw: true });
        for (const { letter, title, why } of /** @type {any} */ (done)?.outcome.left ?? []) notices.warning(`${panelWords(letter, title)}: ${why}`, { category: 'download' });
      },
    });
    again.hidden = true;
    foot.append(status.root, again, make('span', 'figure-page-space'), dpi, png, svg, pdf);

    /** The line under the sheet, and behind its (i) what to know of each panel. */
    function say(described) {
      const panels = described.rows.flatMap(row => row.panels);
      const wordsOf = panel => panelWords(panel.letter, panel.title);
      const stale = panels.filter(panel => panel.out_of_date.length > 0);
      const crowded = new Set(panelsOf(figurePage.value()).filter(panel => (panel.picture?.leftOut ?? null) !== null).map(panel => panel.id));
      const lettersOf = some => some.map(panel => panel.letter ?? panel.title).join(', ');
      const size = `${formatMm(described.width)} × ${formatMm(described.height)} mm`;
      const about = panels.flatMap(panel => {
        const said = [...(panel.out_of_date.length === 0 ? [] : [`Out of date: ${panel.out_of_date.join('; ')}.`]), ...panel.notes];
        return said.length === 0 ? [] : [`${wordsOf(panel)}: ${said.join(' ')}`];
      });
      if (panels.length === 0) status.set('Empty', 'It is saved with the state, and every change of it can be undone.', 'muted');
      else {
        status.set(
          `${formatCountOf(panels.length, 'panel')} · ${size}${stale.length === 0 ? '' : ` · ${stale.length === panels.length && panels.length > 1 ? 'all' : lettersOf(stale)} out of date`}${crowded.size === 0 ? '' : ` · names left out in ${lettersOf(panels.filter(panel => crowded.has(panel.panel)))}`}${saved === null ? '' : ` · saved as ${saved}`}`,
          about.length === 0 ? 'Every panel is up to date, and drawn at the size it has here.' : about.join('\n'),
          stale.length === 0 ? 'muted' : 'warning',
        );
      }
      again.hidden = stale.length === 0;
      sheet.setChanges(new Map(panels.map(panel => [panel.panel, panel.out_of_date])));
    }

    let asked = 0;
    /** What is out of date is asked of the history, so it follows the page a moment later. */
    async function look() {
      asked += 1;
      const mine = asked;
      const described = await figurePage.described();
      if (mine === asked && !signal.aborted) say(described);
    }
    const lookSoon = debounce(() => { void look(); }, SETTLES_MS);

    function show() {
      saved = null;
      const page = figurePage.value();
      const widths = [...new Set([...Object.values(FIGURE_WIDTH_PRESETS), page.width])].sort((a, b) => a - b);
      const named = new Map(Object.entries(FIGURE_WIDTH_PRESETS).map(([key, mm]) => [mm, COLUMNS[key]]));
      width.replaceChildren(...widths.map(mm => new Option(`${formatMm(mm)} mm${named.has(mm) ? `, ${named.get(mm)}` : ''}`, String(mm), false, mm === page.width)));
      letters.value = page.letters;
      for (const control of [png, svg, pdf]) setControlAvailability(control, page.rows.length === 0 ? 'Add a panel to the page first' : null);
      sheet.draw();
      void look();
    }

    const maximize = make('button', 'accordion-maximize-btn');
    const shut = make('button', 'accordion-close-btn');
    for (const [button, label, run] of /** @type {const} */ ([[maximize, 'Maximize window', () => dockable.toggleMaximize(details)], [shut, 'Close the figure page', () => close()]])) {
      /** @type {HTMLButtonElement} */ (button).type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.addEventListener('click', run, { signal });
    }
    maximize.setAttribute('aria-pressed', 'false');
    const chevron = make('span', 'disclosure-chevron');
    chevron.setAttribute('aria-hidden', 'true');

    dockable.floatingRoot.append(details);
    dockable.register(details, { dockable: false, sheet: true, actions: [maximize, shut, chevron] });
    const frame = /** @type {HTMLElement} */ (dockable.panelFrame(details));
    frame.classList.add('window-frame', 'figure-page-frame');
    const view = /** @type {Window} */ (documentRef.defaultView);
    dockable.float(details, {
      left: view.innerWidth - OPENS_AT.width - 4 * FLOATING_MARGIN, top: 8 * FLOATING_MARGIN,
      preferredSize: { width: OPENS_AT.width, height: Math.min(OPENS_AT.height, view.innerHeight - 16 * FLOATING_MARGIN) },
      constraints: LEAST, besideOpenWindows: true,
    });

    const stops = [
      figurePage.subscribe(show),
      // Any step can change the data under a panel, or put it back.
      getActions().subscribe(event => { if (/** @type {any} */ (event).kind === 'done') lookSoon(); }),
    ];
    show();

    const close = () => {
      lookSoon.cancel();
      for (const stop of stops) stop();
      over.abort();
      dockable.unregister(details);
      frame.remove();
      shown = null;
    };
    return { details, close };
  }

  /** Open the window, or bring the open one to the front. */
  function open() {
    if (shown === null) shown = build();
    else {
      shown.details.open = true;
      getDockableAccordions()?.raise(shown.details);
    }
  }

  // A person's Add to figure, wherever it was pressed, shows where the panel went.
  const stop = getActions().subscribe(event => {
    const { kind, type, meta } = /** @type {any} */ (event);
    if (kind === 'done' && type === 'figure.panel.add' && meta.origin === 'user' && !meta.internal) open();
  });

  return {
    open,
    destroy() {
      stop();
      shown?.close();
    },
  };
}
