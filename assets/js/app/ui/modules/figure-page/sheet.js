/**
 * @fileoverview The figure page's sheet: the page as it prints, as large as
 * its window lets it, and what a person does on it with the pointer or the
 * keyboard.
 *
 * Each panel is its own picture (the SVG the page keeps, as an image), where
 * `placePage` puts it; nothing is drawn for the screen that the file does not
 * hold but the marks over it: a panel's tools, the borders between two, the
 * line where a dragged panel would go. Whatever is done is an action
 * (`figure.*`), handed to `act`; the sheet shows the page again when its
 * value changes, never before.
 *
 * A panel is moved by dragging it (by touch: by its grip, so the sheet still
 * scrolls) or, from its grip, by the app's one keyboard move
 * (`ui/keyboard-move.js`); both aim at the same places (`placesToMove`,
 * `placeUnder`).
 *
 * @module app/ui/modules/figure-page/sheet
 */

import { FIGURE_EXPORT_SETTING_RANGES } from '../../../exports/figure/session-settings.js';
import { formatMm } from '../../../exports/figure/figure-size.js';
import { onAbort } from '../../../../utils/abort.js';
import { writeText } from '../../../utils/dom-utils.js';
import { LETTER_PT, PAGE_FONT, PANEL_GAP_MM, ROUNDING_MM, TEXT_LINE, TEXT_PT, markOf, panelsOf, placeUnder, placesToMove, rowsWithMoved, sharesWithBorder } from '../../../figure-page/page.js';
import { createEmptyState, createDecimalInput, createIconButton, ICONS, readDecimalInput, writeDecimalInput } from '../../components/controls.js';
import { shapeMarkup } from '../../components/shape.js';
import { keepsRefused, refuseEntry } from '../../core/focus-field.js';
import { announceKeyboardMove, createKeyboardMove } from '../../keyboard-move.js';
import { capturePointer, releasePointer } from '../../pointer-capture.js';
import { createRowGrip } from '../../row-reorder.js';

/** The least side of a picture, in millimetres. */
const LEAST_MM = FIGURE_EXPORT_SETTING_RANGES.sideMm[0];
/** CSS pixels of a printed millimetre, and how many times its printed size a page is shown at most. */
const PX_PER_MM = 96 / 25.4;
const LARGEST = 2;
const MM_PER_PT = 25.4 / 72;
/** How far the pointer goes before a press is a drag, and how near the sheet's edge it scrolls it (CSS pixels). */
const DRAG_FROM_PX = 5;
const SCROLL_EDGE_PX = 24;
/** What an arrow key moves a border by, with Shift too, in millimetres. */
const BORDER_STEP_MM = 1;
const BORDER_STRIDE_MM = 10;

/** What a panel is called: its letter, where it has one, and its title. */
export const panelWords = (letter, title) => (letter === null ? title : `${letter}, ${title}`);

/**
 * @param {{
 *   figurePage: ReturnType<typeof import('../../../figure-page/index.js').createFigurePage>,
 *   act: (type: string, params: object) => Promise<{outcome: any}|null>,
 *   documentRef: Document,
 *   signal: AbortSignal,
 * }} options - `act`: an action as the person's; null when it was refused (and said)
 */
export function createFigurePageSheet({ figurePage, act, documentRef, signal }) {
  const make = (tag, className, parent = null) => {
    const element = documentRef.createElement(tag);
    element.className = className;
    parent?.append(element);
    return element;
  };
  const root = make('div', 'figure-page-scroll');
  const board = make('div', 'figure-page-board', root);
  const heights = make('div', 'figure-page-heights', board);
  const sheet = make('div', 'figure-page-sheet', board);
  sheet.style.fontFamily = PAGE_FONT;
  const list = make('ol', 'figure-page-panels', sheet);
  list.setAttribute('aria-label', 'Panels of the figure');
  const mark = make('div', 'figure-page-mark', sheet);
  mark.hidden = true;
  const readout = make('span', 'figure-page-readout', mark);
  const empty = createEmptyState('No panels yet. Add the view shown here, or press Add to figure at a plot.');
  root.append(empty);

  /** The panels shown, by name. @type {Map<string, any>} */
  const shown = new Map();
  /** The borders between two panels of a row, by their names. @type {Map<string, HTMLElement>} */
  const borders = new Map();
  /** The rows' height boxes, by row. @type {HTMLInputElement[]} */
  const boxes = [];
  /** What each panel's data changed in, by name (`described`). @type {Map<string, string[]>} */
  let changes = new Map();
  let placed = figurePage.placed();
  /** CSS pixels a millimetre of the page takes. */
  let scale = 1;
  /** Ends the gesture under way, undone. @type {(() => void)|null} */
  let giveUp = null;
  /** Puts the text being written where it stands on the page; null while none is. @type {(() => void)|null} */
  let placeWriting = null;

  const px = mm => `${(mm * scale).toFixed(2)}px`;
  const placeAt = (element, { x, y, width, height }) => {
    element.style.left = px(x);
    element.style.top = px(y);
    element.style.width = px(width);
    element.style.height = px(height);
  };
  const lettered = id => placed.rows.flatMap(row => row.panels).find(panel => panel.id === id)?.letter ?? null;
  const wordsOf = id => panelWords(lettered(id), panelsOf(figurePage.value()).find(panel => panel.id === id)?.title ?? id);

  function showMark(at, words = '') {
    mark.hidden = at === null;
    if (at === null) return;
    placeAt(mark, at);
    mark.classList.toggle('is-row', at.width > 0);
    readout.textContent = words;
  }

  /** A place in words, for one moved by keys. */
  function wordsOfPlace({ row, at }) {
    if (at === null) return row === 0 ? 'a row of its own, first' : row === placed.rows.length ? 'a row of its own, last' : `a row of its own, between rows ${row} and ${row + 1}`;
    const { panels } = placed.rows[row];
    return at < panels.length ? `row ${row + 1}, before ${wordsOf(panels[at].id)}` : `row ${row + 1}, after ${wordsOf(panels[at - 1].id)}`;
  }

  /**
   * Follow a pointer from a press on `element` until it is let go: `move`
   * hears where it is, `end` that it was let go after a drag. Escape, or a
   * pointer the browser takes back, gives the drag up.
   */
  function follow(element, event, { start = () => {}, move, end, stop }) {
    giveUp?.();
    const from = { x: event.clientX, y: event.clientY };
    let dragging = false;
    // Its listeners go by this signal alone, which the sheet's end sets off too: Safari may collect a signal joined
    // of two (`AbortSignal.any`) while only listeners go by it, and those then stay for good.
    const over = new AbortController();
    const forgetSheet = onAbort(signal, () => over.abort());
    const finish = done => {
      forgetSheet();
      over.abort();
      giveUp = null;
      releasePointer(element, event.pointerId);
      showMark(null);
      stop?.();
      if (done && dragging) end();
    };
    giveUp = () => finish(false);
    const listening = { signal: over.signal };
    capturePointer(element, event.pointerId);
    element.addEventListener('pointermove', next => {
      if (next.pointerId !== event.pointerId) return;
      const by = { x: next.clientX - from.x, y: next.clientY - from.y };
      if (!dragging) {
        if (Math.hypot(by.x, by.y) < DRAG_FROM_PX) return;
        dragging = true;
        start();
      }
      move(next, by);
    }, listening);
    element.addEventListener('pointerup', next => { if (next.pointerId === event.pointerId) finish(true); }, listening);
    element.addEventListener('pointercancel', next => { if (next.pointerId === event.pointerId) finish(false); }, listening);
    documentRef.addEventListener('keydown', key => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      key.stopPropagation();
      finish(false);
    }, { ...listening, capture: true });
  }

  /** The point of the page under a pointer, in millimetres. */
  function pointOf(event) {
    const box = sheet.getBoundingClientRect();
    return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
  }

  function scrollNear(event) {
    const box = root.getBoundingClientRect();
    if (event.clientY < box.top + SCROLL_EDGE_PX) root.scrollTop -= SCROLL_EDGE_PX / 2;
    else if (event.clientY > box.bottom - SCROLL_EDGE_PX) root.scrollTop += SCROLL_EDGE_PX / 2;
  }

  function dragPanel(id, item, event) {
    let rows = null;
    follow(item, event, {
      start: () => item.classList.add('is-moving'),
      move(next, by) {
        item.style.translate = `${by.x}px ${by.y}px`;
        scrollNear(next);
        const to = placeUnder(placed, pointOf(next));
        rows = rowsWithMoved(figurePage.value(), id, to);
        showMark(rows === null ? null : markOf(placed, to));
      },
      end: () => { if (rows !== null) void act('figure.page.set', { rows }); },
      stop() {
        item.classList.remove('is-moving');
        item.style.translate = '';
      },
    });
  }

  /** The border after a panel, `by` millimetres from where it is: its line and both widths. */
  function aimBorder({ row, at }, by) {
    const shares = sharesWithBorder(figurePage.value(), { row, at, by, least: LEAST_MM });
    const { y, height, panels } = placed.rows[row];
    const both = panels[at].room + panels[at + 1].room;
    const left = (both * shares[row][at]) / (shares[row][at] + shares[row][at + 1]);
    showMark({ x: panels[at].x + left + PANEL_GAP_MM / 2, y, width: 0, height }, `${formatMm(left)} | ${formatMm(both - left)} mm`);
    return shares;
  }

  function borderBetween(place) {
    const border = make('div', 'figure-page-border');
    border.tabIndex = 0;
    border.setAttribute('role', 'separator');
    border.setAttribute('aria-orientation', 'vertical');
    border.title = 'Drag to share the width; arrow keys move it by 1 mm, with Shift by 10';
    border.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      border.focus({ preventScroll: true });
      let shares = null;
      follow(border, event, {
        move: (_next, by) => { shares = aimBorder(place(), by.x / scale); },
        end: () => { if (shares !== null) void act('figure.page.set', { shares }); },
      });
    }, { signal });
    // A key held or pressed again before it is let go is one move.
    let by = 0;
    let shares = null;
    border.addEventListener('keydown', event => {
      const way = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (way === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      by += way * (event.shiftKey ? BORDER_STRIDE_MM : BORDER_STEP_MM);
      shares = aimBorder(place(), by);
    }, { signal });
    const settle = keep => {
      const moved = shares;
      by = 0;
      shares = null;
      if (moved === null) return;
      showMark(null);
      if (keep) void act('figure.page.set', { shares: moved });
    };
    border.addEventListener('keyup', event => { if (event.key.startsWith('Arrow')) settle(true); }, { signal });
    border.addEventListener('blur', () => settle(false), { signal });
    return border;
  }

  /** A text written on the sheet: a panel's (`id`), or a new one's under the last row (null). */
  function editText(id) {
    const panel = id === null ? null : panelsOf(figurePage.value()).find(each => each.id === id);
    const area = /** @type {HTMLTextAreaElement} */ (make('textarea', 'figure-page-writing'));
    area.value = panel?.text ?? '';
    area.setAttribute('aria-label', id === null ? 'New text' : `Text of ${wordsOf(id)}`);
    area.placeholder = 'A text at 7 pt';
    area.title = 'A click elsewhere, or Ctrl or ⌘ with Enter, keeps it; Escape leaves it as it was';
    area.style.lineHeight = String(TEXT_LINE);
    sheet.append(area);
    placeWriting = () => {
      const at = id === null ? null : placed.rows.flatMap(row => row.panels).find(each => each.id === id);
      placeAt(area, { x: at?.x ?? 0, y: at?.y ?? placed.height + (placed.rows.length === 0 ? 0 : PANEL_GAP_MM), width: at?.room ?? placed.width, height: Math.max(at?.height ?? 0, 12) });
      area.style.fontSize = px(TEXT_PT * MM_PER_PT);
    };
    draw();
    area.scrollIntoView({ block: 'nearest' });
    area.focus();
    let left = false;
    const leave = keep => {
      if (left) return;
      left = true;
      const text = area.value.trim();
      placeWriting = null;
      area.remove();
      draw();
      if (!keep || text === (panel?.text ?? '')) return;
      if (text === '') void act('figure.panel.remove', { panel: id });
      else void act(id === null ? 'figure.panel.add' : 'figure.panel.set', id === null ? { text } : { panel: id, text });
    };
    area.addEventListener('blur', () => leave(true), { signal });
    area.addEventListener('keydown', event => {
      // What is typed is the text's: no key of the page acts on it.
      event.stopPropagation();
      const done = event.key === 'Enter' && (event.ctrlKey || event.metaKey);
      if (event.key !== 'Escape' && !done) return;
      event.preventDefault();
      leave(done);
    }, { signal });
  }

  function createItem(panel) {
    const { id } = panel;
    const item = /** @type {HTMLLIElement} */ (make('li', 'figure-page-panel'));
    item.dataset.panel = id;
    const letter = make('span', 'figure-page-letter', item);
    letter.setAttribute('aria-hidden', 'true');
    const text = panel.of.kind === 'text';
    const body = text ? make('p', 'figure-page-text', item) : /** @type {HTMLImageElement} */ (make('img', 'figure-page-picture', item));
    if (!text) /** @type {HTMLImageElement} */ (body).draggable = false;
    const tools = make('div', 'figure-page-tools', item);
    const grip = createRowGrip(documentRef, 'panel', panel.title);
    const change = text
      ? createIconButton({ label: 'Write the text', icon: ICONS.rename, onClick: () => editText(id) })
      : createIconButton({ label: 'Draw again', icon: shapeMarkup('refresh'), className: 'figure-page-again', onClick: () => { void act('figure.panel.set', { panel: id, draw: true }); } });
    const remove = createIconButton({ label: 'Take off the page', icon: ICONS.delete, tone: 'danger', onClick: () => { void act('figure.panel.remove', { panel: id }); } });
    tools.append(grip, change, remove);
    if (text) item.addEventListener('dblclick', () => editText(id), { signal });

    item.addEventListener('pointerdown', event => {
      const on = /** @type {Element} */ (event.target);
      if (event.button !== 0 || on.closest('button') !== null || (event.pointerType === 'touch' && on.closest('.reorder-grip') === null)) return;
      dragPanel(id, item, event);
    }, { signal });
    const keys = createKeyboardMove({
      ownerDocument: documentRef,
      describeSource: () => wordsOf(id),
      listTargets: () => placesToMove(figurePage.value(), id).map(place => ({ element: item, label: wordsOfPlace(place), place })),
      onAim: aimed => showMark(aimed === null ? null : markOf(placed, /** @type {any} */ (aimed).place)),
      onCommit(aimed) {
        const words = wordsOf(id);
        void act('figure.page.set', { rows: /** @type {any} */ (aimed).place.rows }).then(done => {
          if (done === null) return;
          announceKeyboardMove(documentRef, `${words} moved to ${aimed.label}. It is ${wordsOf(id)} now.`);
          shown.get(id)?.grip.focus();
        });
      },
      onPickStateChange: picked => { item.classList.toggle('is-picked', picked); },
      emptyMessage: 'There is no other panel to move this one past.',
    });
    grip.addEventListener('keydown', event => { keys.handleKeydown(event); }, { signal });
    grip.addEventListener('blur', () => keys.cancel(), { signal });
    return { item, letter, body, text, grip, change, remove, picture: null, url: null };
  }

  function letGo(entry) {
    if (entry.url !== null) documentRef.defaultView?.URL.revokeObjectURL(entry.url);
    entry.item.remove();
  }

  function drawPanel(panel, at, count) {
    let entry = shown.get(panel.id);
    if (entry !== undefined && entry.text !== (panel.of.kind === 'text')) {
      letGo(entry);
      entry = undefined;
    }
    if (entry === undefined) {
      entry = createItem(panel);
      shown.set(panel.id, entry);
    }
    const words = panelWords(at.letter, panel.title);
    placeAt(entry.item, { x: at.x, y: at.y, width: at.room, height: at.height });
    entry.letter.textContent = at.letter ?? '';
    entry.letter.style.fontSize = px(LETTER_PT * MM_PER_PT);
    entry.grip.setAttribute('aria-label', `Move ${words}`);
    entry.grip.hidden = count === 1;
    entry.remove.setAttribute('aria-label', `Take ${words} off the page`);
    if (entry.text) {
      entry.body.style.fontSize = px(TEXT_PT * MM_PER_PT);
      entry.body.style.lineHeight = String(TEXT_LINE);
      const lines = (at.lines ?? []).join('\n');
      writeText(entry.body, lines);
      entry.change.setAttribute('aria-label', `Write ${words}`);
      return;
    }
    if (entry.picture !== panel.picture) {
      if (entry.url !== null) URL.revokeObjectURL(entry.url);
      entry.url = URL.createObjectURL(new Blob([panel.picture.svg], { type: 'image/svg+xml' }));
      entry.picture = panel.picture;
      entry.body.src = entry.url;
    }
    entry.body.alt = `${words}, ${formatMm(at.width)} × ${formatMm(at.height)} mm`;
    entry.body.style.width = px(at.width);
    entry.body.style.height = px(at.height);
    const stale = changes.get(panel.id) ?? [];
    entry.item.classList.toggle('is-stale', stale.length > 0);
    entry.change.title = stale.length > 0 ? `Out of date: ${stale.join('; ')}. Draw it again` : 'Draw it again, as it is now';
    entry.change.setAttribute('aria-label', `Draw ${words} again${stale.length > 0 ? `; it is out of date: ${stale.join('; ')}` : ''}`);
  }

  function drawBorders() {
    const wanted = new Map();
    placed.rows.forEach((row, at) => row.panels.slice(0, -1).forEach((panel, place) => wanted.set(`${panel.id} ${row.panels[place + 1].id}`, { row: at, at: place })));
    for (const [key, border] of [...borders]) {
      if (wanted.has(key)) continue;
      border.remove();
      borders.delete(key);
    }
    for (const [key, where] of wanted) {
      let border = borders.get(key);
      if (border === undefined) {
        const names = key.split(' ');
        border = borderBetween(() => {
          const row = placed.rows.findIndex(each => each.panels.some(panel => panel.id === names[0]));
          return { row, at: placed.rows[row].panels.findIndex(panel => panel.id === names[0]) };
        });
        borders.set(key, border);
        sheet.append(border);
      }
      const { y, height, panels } = placed.rows[where.row];
      const [left, right] = [panels[where.at], panels[where.at + 1]];
      placeAt(border, { x: left.x + left.room, y, width: PANEL_GAP_MM, height });
      border.setAttribute('aria-label', `Border between ${wordsOf(left.id)} and ${wordsOf(right.id)}`);
      border.setAttribute('aria-valuemin', String(LEAST_MM));
      border.setAttribute('aria-valuemax', String(Math.round(left.room + right.room - LEAST_MM)));
      border.setAttribute('aria-valuenow', String(Math.round(left.room)));
      border.setAttribute('aria-valuetext', `${formatMm(left.room)} and ${formatMm(right.room)} mm`);
    }
  }

  /**
   * The height a row set to `height` has: the one set, or the one its
   * plots come to where they do not fill it (a view as wide as its place) or
   * need more (a plot's names).
   */
  function showHeight(box, at) {
    const { height } = figurePage.value().rows[at];
    const has = Math.max(...placed.rows[at].panels.map(panel => panel.height));
    const apart = height !== null && Math.abs(has - height) >= ROUNDING_MM;
    writeDecimalInput(box, apart ? Number(formatMm(has)) : height);
    box.title = `Height of this row in mm${apart ? `: its plots come to ${formatMm(has)}, with ${formatMm(height)} set` : ''}; empty: as high as its plots come`;
  }

  function heightBox(row) {
    const box = createDecimalInput({ placeholder: 'auto', ariaLabel: `Height of row ${row + 1} in mm` });
    box.addEventListener('change', async () => {
      const typed = box.value;
      const height = typed.trim() === '' ? null : readDecimalInput(box);
      if (height !== null && !(Number.isFinite(height) && height >= LEAST_MM)) {
        refuseEntry(box, `The height of a row must be a number of mm, ${LEAST_MM} or more, or empty: as high as its plots come.`);
        return;
      }
      await act('figure.page.set', { heights: figurePage.value().rows.map((each, at) => (at === row ? height : each.height)) });
      // The row's height now, unless another is being typed.
      if (box.isConnected && box.value === typed) showHeight(box, row);
    }, { signal });
    return box;
  }

  function drawHeights(page) {
    while (boxes.length > page.rows.length) /** @type {HTMLInputElement} */ (boxes.pop()).parentElement.remove();
    page.rows.forEach((row, at) => {
      if (boxes[at] === undefined) {
        boxes[at] = heightBox(at);
        make('div', 'figure-page-height', heights).append(boxes[at], 'mm');
      }
      const box = boxes[at];
      // A row of texts is as high as they are.
      box.parentElement.hidden = row.panels.every(panel => panel.of.kind === 'text');
      if (documentRef.activeElement !== box && !keepsRefused(box, row.height)) showHeight(box, at);
      box.parentElement.style.top = px(placed.rows[at].y + placed.rows[at].height / 2);
    });
  }

  /** Show the page as it is, at the size the window gives it. */
  function draw() {
    const page = figurePage.value();
    placed = figurePage.placed();
    const bare = page.rows.length === 0 && placeWriting === null;
    empty.hidden = !bare;
    board.hidden = bare;
    if (!bare) {
      const free = root.clientWidth - heights.offsetWidth - Number.parseFloat(getComputedStyle(board).paddingLeft || '0') - Number.parseFloat(getComputedStyle(board).paddingRight || '0') - Number.parseFloat(getComputedStyle(board).columnGap || '0');
      if (free > 0) scale = Math.min(free / page.width, PX_PER_MM * LARGEST);
    }
    sheet.style.width = px(placed.width);
    sheet.style.height = px(placed.height);
    const panels = panelsOf(page);
    for (const [id, entry] of [...shown]) {
      if (panels.some(panel => panel.id === id)) continue;
      letGo(entry);
      shown.delete(id);
    }
    const places = placed.rows.flatMap(row => row.panels);
    panels.forEach((panel, at) => {
      drawPanel(panel, places[at], panels.length);
      const { item } = shown.get(panel.id);
      // In the order they are read, which Tab follows; one in its place is left alone, focus and all.
      if (list.children[at] !== item) list.insertBefore(item, list.children[at] ?? null);
    });
    drawBorders();
    drawHeights(page);
    placeWriting?.();
  }

  const resized = new ResizeObserver(() => draw());
  resized.observe(root);
  onAbort(signal, () => {
    giveUp?.();
    resized.disconnect();
    for (const entry of shown.values()) letGo(entry);
    shown.clear();
  });

  return {
    root,
    draw,
    editText,
    /** Which panels are out of date, and why. @param {Map<string, string[]>} next */
    setChanges(next) {
      changes = next;
      draw();
    },
  };
}
