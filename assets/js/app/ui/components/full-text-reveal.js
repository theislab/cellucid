/**
 * @fileoverview The one rule for every text narrower than what it says: a
 * select, a search box, a menu's button, a row's name. Its box cuts it to a
 * line with "…", and the whole of it is read where the person is:
 *
 * - *pointed at*: the pointer rests on it, or a finger taps it;
 * - *with the focus*: the keyboard is on it, on the control that holds it, or
 *   on a control of its line that is of it (the checkbox of a cut name);
 * - *with its list open*: the list shows each name whole, by the browser for
 *   a select, by wrapping in the lists the app draws (`_forms.css`), so
 *   nothing is shown beside it then.
 *
 * Nothing is marked for it: a text is cut when its own style cuts it and it
 * does not fit, or when its list cut it where its names are alike
 * (`name-list.js`), asked only of what is pointed at or has the focus, once
 * that rests (`isTextCut`). So a new list keeps the rule by being a list. Only
 * a text the code wrote shorter than it is (an address without its middle)
 * says what it is short for, in `data-full-text`. A screen reader needs no
 * part of it: the page holds the whole text, which only its drawing is short
 * of. A `title` never repeats a name for this.
 *
 * The popover shows by a row's name over it, so the rows below stay in sight
 * while a list is read downwards; by a control under it. The pointer may go
 * into it (to read it magnified, or to copy it). Escape, a press, a scroll of
 * the person's or a resize closes it, a second press on the same text too;
 * the sidebar's own scroll to keep its place (`ui/core/sidebar-anchor.js`)
 * leaves it beside its element.
 *
 * @module ui/components/full-text-reveal
 */

import { computeInfoPopoverPosition } from './info-popovers.js';
import { scrolledToKeepPlace } from '../core/sidebar-anchor.js';

/** How long the pointer or the focus stays before what it is on says more. */
export const REST_MS = 400;
/** How long the pointer may be off a text and its popover, on its way from one to the other. */
const LEAVE_MS = 150;
/** How far up from the element pointed at the box that cuts it is looked for: a name's own markup is no deeper. */
const LEVELS = 4;
/** No row of a list is taller; what is, is the list. */
const ROW_MAX_PX = 96;

const CONTROL = 'button, a[href], input, select, textarea, summary, [role="button"], [role="option"], [role="tab"], [role="menuitem"], [tabindex]';

const isSelect = element => element.tagName === 'SELECT' && !element.multiple && element.size <= 1;
const isSearchBox = element => element.tagName === 'INPUT' && element.getAttribute('role') === 'combobox';
const textOf = element => (element.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The width the text a select shows needs, in the select's own type: a select says its own of neither. */
function selectTextWidth(select, style) {
  const doc = select.ownerDocument;
  const probe = doc.createElement('span');
  probe.className = 'full-text-probe';
  probe.style.font = style.font;
  probe.style.letterSpacing = style.letterSpacing;
  probe.textContent = fullTextOf(select);
  doc.body.appendChild(probe);
  const { width } = probe.getBoundingClientRect();
  probe.remove();
  return width;
}

/** Whether an element shows less than its text: its box ends it with an ellipsis, its list cut stretches of it (`data-name-cut`), or it was written short (`data-full-text`). */
export function isTextCut(element) {
  if (element.dataset.fullText) return element.dataset.fullText !== textOf(element);
  if (element.dataset.nameCut !== undefined) return true;
  if (isSearchBox(element)) return element.scrollWidth > element.clientWidth;
  const style = element.ownerDocument.defaultView.getComputedStyle(element);
  if (isSelect(element)) {
    const room = element.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
    return selectTextWidth(element, style) > room;
  }
  if (style.overflowX === 'visible') return false;
  if (style.textOverflow === 'ellipsis' && element.scrollWidth > element.clientWidth) return textOf(element) !== '';
  const lines = style.webkitLineClamp;
  return lines !== undefined && lines !== '' && lines !== 'none' && element.scrollHeight > element.clientHeight;
}

/** The whole of what an element shows. */
export function fullTextOf(element) {
  if (element.tagName === 'SELECT') return element.selectedOptions[0]?.text ?? '';
  return element.tagName === 'INPUT' ? element.value : element.dataset.fullText || textOf(element);
}

/** The outermost texts cut inside an element. */
function cutWithin(element) {
  const cut = [];
  for (const each of element.querySelectorAll('*')) {
    if (!cut.some(outer => outer.contains(each)) && isTextCut(each)) cut.push(each);
  }
  return cut;
}

/** Whether a control's list is open: it shows every name whole. */
const isListOpen = control => control.getAttribute('aria-expanded') === 'true' && (control.hasAttribute('aria-haspopup') || isSearchBox(control));
/** Whether an element is as tall as a row at most: the plot, a tree or a dialog that takes the focus is not. */
const isRowTall = element => element.getBoundingClientRect().height <= ROW_MAX_PX;

/** What a control shows cut: itself, or the texts in it. */
const cutOfControl = control => (isTextCut(control) ? [control] : cutWithin(control));

/** The texts cut under the pointer: the box that cuts what it is on, else what the control it is on shows cut. */
function cutPointedAt(target) {
  const control = target.closest(CONTROL);
  if (control !== null && isListOpen(control)) return [];
  for (let at = target, level = 0; at !== null && level < LEVELS; at = at.parentElement, level += 1) {
    if (isTextCut(at)) return [at];
  }
  return control !== null && isRowTall(control) ? cutOfControl(control) : [];
}

/**
 * The texts cut where the focus is: of the control that has it, else on its
 * line, those no other control holds (which shows them when it has the
 * focus) and those its own label names (a legend's "Show category …", whose
 * name is a control too): seen, the control says as much as it does read out.
 */
function cutWithFocus(control) {
  if (isListOpen(control) || !isRowTall(control)) return [];
  const own = cutOfControl(control);
  if (own.length > 0) return own;
  const line = control.getBoundingClientRect();
  const label = control.getAttribute('aria-label') ?? '';
  for (let row = control.parentElement; row !== null && isRowTall(row); row = row.parentElement) {
    const beside = cutWithin(row).filter(text => {
      const box = text.getBoundingClientRect();
      const holder = text.closest(CONTROL);
      return box.top < line.bottom && box.bottom > line.top
        && (holder === null || holder.contains(control) || label.includes(fullTextOf(text)));
    });
    if (beside.length > 0) return beside;
  }
  return [];
}

/**
 * Keep the rule on a document: one set of delegated listeners for every text
 * of it, now and later.
 *
 * @param {{root: Document}} options
 * @returns {{destroy: () => void}}
 */
export function initFullTextReveal({ root }) {
  const view = root.defaultView;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  /** The popover shown, the text it is of (the first, of several) and what it says. */
  let popover = null;
  let owner = null;
  let said = '';
  /** Where the pointer is, or a finger tapped last; null while it is off the page. @type {{x: number, y: number}|null} */
  let pointer = null;
  /** The text a person put away, until they go to another. */
  let dismissed = null;
  /** The text whose popover the press under way closed. */
  let pressed = null;
  /** Whether the keyboard was used last: the focus counts then, and a pointer that only lies there does not. */
  let byKeys = false;
  let finger = false;
  let timer = 0;

  function close() {
    popover?.remove();
    popover = null;
    owner = null;
    said = '';
  }

  function show(texts) {
    const words = texts.map(fullTextOf).filter(text => text !== '').join('\n');
    if (texts[0] === owner && words === said) return;
    close();
    if (words === '') return;
    popover = root.createElement('div');
    popover.className = 'full-text-popover';
    popover.setAttribute('role', 'tooltip');
    popover.setAttribute('popover', 'manual');
    popover.textContent = words;
    // In the top layer, over an open list; and a part of the dialog or the list its text is in, for which a press
    // elsewhere is a press outside.
    (texts[0].closest('dialog[open], [popover]') ?? root.body).appendChild(popover);
    popover.showPopover();
    owner = texts[0];
    said = words;
    placeAtOwner();
  }

  /** The popover beside its element, inside the window. */
  function placeAtOwner() {
    const position = computeInfoPopoverPosition({
      triggerRect: owner.getBoundingClientRect(),
      popoverRect: popover.getBoundingClientRect(),
      viewportWidth: view.innerWidth,
      viewportHeight: view.innerHeight,
      prefer: isSelect(owner) || owner.matches(CONTROL) ? 'below' : 'above',
    });
    popover.style.left = `${position.left}px`;
    popover.style.top = `${position.top}px`;
  }

  /** Show what is cut where the person is now, or nothing. */
  function look() {
    timer = 0;
    let texts = [];
    if (byKeys) {
      const at = root.activeElement;
      if (at !== null && at !== root.body && at.matches(':focus-visible')) texts = cutWithFocus(at);
    } else if (pointer !== null) {
      const at = root.elementFromPoint(pointer.x, pointer.y);
      if (at !== null && popover?.contains(at)) return;
      // A finger on a select opens its list, which shows every name whole.
      if (at !== null && !(finger && isSelect(at))) texts = cutPointedAt(at);
    }
    if (texts[0] !== dismissed) dismissed = null;
    if (texts.length === 0 || dismissed !== null) close();
    else show(texts);
  }

  function lookIn(delay) {
    view.clearTimeout(timer);
    timer = view.setTimeout(look, delay);
  }

  /** The pointer went somewhere: what is there is looked at once it rests. */
  function follow(event) {
    if (event.pointerType === 'touch') return;
    // A page that moves under a pointer that lies still says so too: the keyboard keeps its turn.
    if (byKeys && pointer?.x === event.clientX && pointer?.y === event.clientY) return;
    byKeys = false;
    finger = false;
    pointer = { x: event.clientX, y: event.clientY };
    if (dismissed !== null && !dismissed.contains(event.target) && !event.target.contains(dismissed)) dismissed = null;
    if (event.buttons === 0) lookIn(popover === null ? REST_MS : LEAVE_MS);
  }

  root.addEventListener('pointerover', follow, { signal, passive: true });
  // The place looked at is the one the pointer came to rest on, which a control turned off tells of by no event.
  root.addEventListener('pointermove', event => {
    if (pointer === null || byKeys) follow(event);
    else Object.assign(pointer, { x: event.clientX, y: event.clientY });
  }, { signal, passive: true });
  root.addEventListener('pointerout', event => {
    if (event.pointerType === 'touch' || event.relatedTarget !== null) return;
    pointer = null;
    if (!byKeys) lookIn(LEAVE_MS);
  }, { signal, passive: true });

  root.addEventListener('pointerdown', event => {
    if (popover?.contains(event.target)) return;
    byKeys = false;
    finger = event.pointerType === 'touch';
    pressed = owner;
    view.clearTimeout(timer);
    close();
  }, { signal, capture: true, passive: true });
  // After the click's own handlers: what it opened or drew again is what is looked at.
  root.addEventListener('click', event => {
    // A key's click has no place, nor has one a session sends to put a control back; a press in the popover is a person
    // taking its text.
    if (!(event.detail > 0) || popover?.contains(event.target)) return;
    pointer = { x: event.clientX, y: event.clientY };
    dismissed = pressed;
    pressed = null;
    if (!isSelect(event.target)) lookIn(0);
  }, { signal, capture: true });

  root.addEventListener('focusin', () => { if (byKeys) lookIn(REST_MS); }, { signal });
  root.addEventListener('focusout', () => { if (byKeys) lookIn(LEAVE_MS); }, { signal });
  // A value chosen, or typed: the name shown is another.
  root.addEventListener('change', () => lookIn(REST_MS), { signal });
  root.addEventListener('input', () => { close(); lookIn(REST_MS); }, { signal });
  // In the capture phase: a dialog keeps its keys from the page
  // (`app-dialog.js`), and a popover shown inside one closes on Escape too.
  root.addEventListener('keydown', event => {
    byKeys = true;
    if (event.key === 'Escape' && popover !== null) {
      dismissed = owner;
      close();
      return;
    }
    lookIn(REST_MS);
  }, { signal, capture: true });
  view.addEventListener('scroll', event => {
    if (popover === null || event.target === popover) return;
    if (event.target instanceof view.Element && scrolledToKeepPlace(event.target)) placeAtOwner();
    else {
      close();
      if (byKeys) lookIn(REST_MS);
    }
  }, { signal, capture: true, passive: true });
  view.addEventListener('resize', () => { if (popover !== null) close(); }, { signal, capture: true, passive: true });

  return {
    destroy() {
      lifecycle.abort();
      view.clearTimeout(timer);
      close();
    },
  };
}
