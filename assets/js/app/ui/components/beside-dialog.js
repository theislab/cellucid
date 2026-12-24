/**
 * @fileoverview Where what is kept above dialogs stands while one is open,
 * and how much of it shows: the notification cards, and an agent's cards
 * while its question waits (`app-dialog.js` `keepAboveModals`).
 *
 * Nothing that comes by itself covers a dialog. Each of the kept stacks takes
 * a room of the window the dialog's card leaves free (`roomsBeside`), standing
 * against the window's edge there:
 *
 * - **whole**, in the first room that holds all of it: right of the card,
 *   left of it, below, above;
 * - else **in part**, in the room that shows most of what comes first (the
 *   stack says what does: `items`): as many items as fit, the rest folded
 *   into the stack's one line, which counts them (`whatFits`);
 * - else **its line alone**, in the widest room that holds a line. A dialog
 *   leaves one under it (`--dialog-foot-room`, `components/_modals.css`),
 *   where two lines stand side by side. The expanded analysis view may fill
 *   the window, and no message changes the size of what a person looks at: it
 *   keeps an empty part of its header for the line (`data-line-room`). Only
 *   with none of these (`over`: a window too small for the dialog and a line,
 *   a title as wide as the header) does the line lap over the window's foot,
 *   one row of it.
 *
 * The line opens what it folded: the whole stack, then over the dialog, as a
 * menu is, until the person closes it (the line again, Escape, a press
 * anywhere else). An item being read (its details open) that no longer fits
 * stays open the same way, never folded under the reader.
 *
 * On a phone the open panel or the open chat fills the screen as a dialog
 * does, and a stack that says so (`fill`) stands beside it the same way.
 *
 * A placement follows the dialog's size and place, the window's size and the
 * sizes of what is kept, one placement a frame. A stack in use (the pointer
 * over it: `holds`; opened by the person) keeps its room until it is let go.
 *
 * A folded item stays laid out at its stack's width, out of the flow and
 * hidden (`data-folded`), so its height is known without showing it.
 *
 * @module ui/components/beside-dialog
 */

/**
 * One item of a kept stack (a card, a question).
 *
 * @typedef {Object} KeptItem
 * @property {HTMLElement} element
 * @property {boolean} counts - Whether the line stands for it when it is folded (false: it is left out until the
 *   stack is home again)
 * @property {boolean} reading - Whether the person has its details open
 */

/**
 * What a stack kept above dialogs brings (`keepAboveModals`).
 *
 * @typedef {Object} KeptStack
 * @property {number} rank - Which stack takes its room first: the lowest
 * @property {() => KeptItem[]} items - What it shows now, what comes first at the front
 * @property {() => HTMLElement[]} leaving - What else takes height in it now (a card on its way out)
 * @property {() => {element: HTMLElement, toggle: HTMLElement, stands: boolean}} line - Its one line and the button
 *   in it; `stands`: shown with nothing folded too (it counts earlier messages already)
 * @property {(told: {folded: HTMLElement[], opened: boolean, room: number}|null) => void} word - Word the line for what
 *   it folds, in the longest words `room` px holds (the shortest when none fits); null: home again, on the page
 * @property {(folded: Set<HTMLElement>) => void} onFold - What is folded now, told after each placement
 * @property {() => void} close - Close what the person reads in it (the line folds it again)
 * @property {() => boolean} holds - Whether it is in use, so it keeps its place
 * @property {() => import('./phone-fill.js').Fill|null} [fill] - What it stands beside while no dialog is open
 */

/**
 * @typedef {{left: number, top: number, right: number, bottom: number}} Box
 * @typedef {'right'|'left'|'below'|'above'|'over'} Side
 * @typedef {{inline: number, block: number, shown: number, folded: number[], alone: boolean}} Fit - The size a stack
 *   takes, how many of its items show, which are folded (indices), and whether its line stands alone
 * @typedef {{least: number, line: {inline: number, block: number}, fit: (inline: number, block: number) => Fit}} Need -
 *   Its least width with an item in it, its line's size, and what shows in a room of a size
 * @typedef {Box & {side: Side, fit: Fit}} Room - A box of the viewport, in CSS pixels from its top left
 */

/**
 * Which of `items` show in `room` px of height, `gap` apart: each that still
 * fits, in the order given, so what comes first is folded last. Where one the
 * line `counts` is folded, or the line `stands` anyway, the line takes its
 * height first.
 *
 * @param {Array<{block: number, counts: boolean}>} items
 * @param {{room: number, gap: number, line: number, stands: boolean}} options
 * @returns {{folded: number[], block: number, line: boolean}} the folded items' indices, the height taken, and whether
 *   the line shows
 */
export function whatFits(items, { room, gap, line, stands }) {
  const fill = taken => {
    let block = taken;
    const folded = [];
    items.forEach((item, index) => {
      const next = block + (block > 0 ? gap : 0) + item.block;
      if (next <= room) block = next;
      else folded.push(index);
    });
    return { folded, block, line: taken > 0 };
  };
  if (stands) return fill(line);
  const all = fill(0);
  return all.folded.some(index => items[index].counts) ? fill(line) : all;
}

/** `box` less `gap` on every side, in whole pixels, so what is placed in it never reaches past it. */
function inset(box, gap) {
  return {
    side: box.side,
    left: Math.ceil(box.left + gap),
    top: Math.ceil(box.top + gap),
    right: Math.floor(box.right - gap),
    bottom: Math.floor(box.bottom - gap),
  };
}

/**
 * What `taken` leaves of a free box: the parts beside it, above it and below
 * it, each as large as it can be. The room beside a dialog and the one below
 * it share a corner, so what is taken of one is taken of the other.
 *
 * @template {Box} B
 * @param {B} box
 * @param {Box} taken
 * @returns {B[]}
 */
function leftOf(box, taken) {
  if (taken.left >= box.right || taken.right <= box.left || taken.top >= box.bottom || taken.bottom <= box.top) return [box];
  return [
    { ...box, left: taken.right }, { ...box, right: taken.left }, { ...box, bottom: taken.top }, { ...box, top: taken.bottom },
  ].filter(part => part.right > part.left && part.bottom > part.top);
}

/** Whether `fit` shows more than `other`: further down what comes first, else more items. */
function showsMore(fit, other) {
  return fit.folded[0] === other.folded[0] ? fit.shown > other.shown : fit.folded[0] > other.folded[0];
}

const widthOf = box => box.right - box.left;
const heightOf = box => box.bottom - box.top;

/**
 * The room each stack stands in, taken in their order: whole, in part, or its
 * line alone (the module's opening says which first). A room below, right or
 * left of the card is filled from its foot, one above it (or in its header)
 * from its top; a line alone stands at the room's left, so another stands
 * beside it.
 *
 * @param {Box} card - the dialog's card
 * @param {{width: number, height: number}} viewport
 * @param {Array<Need|{stood: Room, drawn: Box|null}>} needs - `stood`: a stack in use, which keeps the room it had;
 *   `drawn`: what it covers there now
 * @param {{gap: number, lineGap: number, lineRoom?: Box|null}} options - The gap around a stack, and around a line
 *   alone; the empty part of the card that takes a line where no room beside the card does
 * @returns {Room[]}
 */
export function roomsBeside(card, viewport, needs, { gap, lineGap, lineRoom = null }) {
  const { width, height } = viewport;
  /** @type {Array<Box & {side: Side}>} */
  let free = [
    { side: 'right', left: card.right, top: 0, right: width, bottom: height },
    { side: 'left', left: 0, top: 0, right: card.left, bottom: height },
    { side: 'below', left: 0, top: card.bottom, right: width, bottom: height },
    { side: 'above', left: 0, top: 0, right: width, bottom: card.top },
  ];
  /** @type {Array<Box & {side: Side}>} */
  let inside = lineRoom === null ? [] : [{ ...lineRoom, side: 'above' }];
  const take = taken => {
    free = free.flatMap(box => leftOf(box, taken));
    inside = inside.flatMap(box => leftOf(box, taken));
  };
  /** The widest of `boxes` that holds `line`, or null. */
  const widestFor = (line, boxes) => boxes.map(box => inset(box, lineGap))
    .filter(box => widthOf(box) >= line.inline && heightOf(box) >= line.block)
    .reduce((widest, box) => (widest === null || widthOf(box) > widthOf(widest) ? box : widest), null);
  const place = need => {
    const roomy = free.map(box => inset(box, gap)).filter(box => widthOf(box) >= need.least && heightOf(box) > 0);
    let most = null;
    for (const box of roomy) {
      const fit = need.fit(widthOf(box), heightOf(box));
      if (fit.folded.length === 0 && fit.block <= heightOf(box)) return { ...box, fit };
      if (!fit.alone && (most === null || showsMore(fit, most.fit))) most = { ...box, fit };
    }
    if (most !== null) return most;
    const fit = need.fit(0, 0);
    const beside = widestFor(need.line, free);
    if (beside !== null) return { ...beside, fit };
    const within = widestFor(need.line, inside);
    // In the middle of the header's height.
    if (within !== null) return { ...within, top: within.top + Math.floor((heightOf(within) - need.line.block) / 2), fit };
    return { ...inset({ side: 'over', left: 0, top: 0, right: width, bottom: height }, lineGap), fit };
  };
  // A stack in use stays where it is, so its place is taken before any other gets one, whichever comes first.
  for (const need of needs) if ('stood' in need && need.drawn !== null) take(need.drawn);
  return needs.map(need => {
    if ('stood' in need) return need.stood;
    const room = place(need);
    const at = room.side === 'above' ? room.top : room.bottom - room.fit.block;
    take({ left: room.left, right: room.fit.alone ? room.left + room.fit.inline : room.right, top: at, bottom: at + room.fit.block });
    return room;
  });
}

/** What a box covers of the viewport as drawn, or null when nothing of it is. */
function boxOf(element) {
  if (element.getClientRects().length === 0) return null;
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

/** The empty part `dialog` keeps in its card for a line (`data-line-room`), or null. */
const lineRoomOf = dialog => /** @type {HTMLElement|null} */ (dialog.querySelector('[data-line-room]'));

/**
 * The part of an open dialog a person sees and uses: the dialog's own box,
 * or, for a dialog drawn as a layer over the whole viewport with its card in
 * it (the welcome, the expanded analysis view, Community annotation's
 * dialogs), the box around what is drawn in it, leaving out what covers the
 * whole viewport too (a backdrop of its own) and what is kept above dialogs.
 * With nothing smaller drawn, the card itself fills the viewport (the
 * expanded analysis view on a phone).
 */
function cardOf(dialog, viewport, isKept) {
  const covers = box => box.left <= 0 && box.top <= 0 && box.right >= viewport.width && box.bottom >= viewport.height;
  const own = boxOf(dialog);
  if (own === null || !covers(own)) return own;
  const drawn = [...dialog.children]
    .filter(child => !isKept(child))
    .map(boxOf)
    .filter(box => box !== null && !covers(box));
  if (drawn.length === 0) return own;
  return {
    left: Math.min(...drawn.map(box => box.left)),
    top: Math.min(...drawn.map(box => box.top)),
    right: Math.max(...drawn.map(box => box.right)),
    bottom: Math.max(...drawn.map(box => box.bottom)),
  };
}

/** The room a stack stands in, as its stylesheet reads it (`components/_modals.css`): insets from the viewport's edges and its size. */
const ROOM_LENGTHS = Object.freeze(['--beside-dialog-left', '--beside-dialog-top', '--beside-dialog-right', '--beside-dialog-bottom', '--beside-dialog-width', '--beside-dialog-height']);

const px = length => `${Math.round(length)}px`;

const laidOut = element => element.getBoundingClientRect().height;

/**
 * The height an item takes in a stack `inline` px wide; no height holds one
 * whose own least width is more (a job's title is never cut, `_jobs.css`).
 */
function laidOutAt(element, inline) {
  const box = element.getBoundingClientRect();
  return Math.floor(box.width) > inline ? Infinity : box.height;
}

/**
 * The stacks kept above dialogs and where each stands: `place()` after
 * anything that changes which dialog is the topmost or what is kept, and by
 * itself after that as sizes change.
 *
 * @param {() => {dialog: HTMLDialogElement|null, stacks: Map<HTMLElement, KeptStack>}} current - The topmost open
 *   dialog, or null, and the stacks inside it (all of them without a dialog)
 */
export function createBesideDialog(current) {
  /**
   * What each stack was last given.
   *
   * @typedef {{room: Room|null, around: string|null, block: number, folded: KeptItem[], known: Set<HTMLElement>,
   *   opened: boolean}} Standing - Its room, the dialog's card and window it was made for, the height taken of it,
   *   what is folded, the items it was made for, and whether the person has it open
   * @type {WeakMap<HTMLElement, Standing>}
   */
  const standings = new WeakMap();
  const standingOf = element => {
    let state = standings.get(element);
    if (state === undefined) {
      state = { room: null, around: null, block: 0, folded: [], known: new Set(), opened: false };
      standings.set(element, state);
    }
    return state;
  };
  /** The dialog placed beside, and what tells of a change of it. */
  const watch = {
    dialog: /** @type {HTMLDialogElement|null} */ (null),
    view: /** @type {(Window & typeof globalThis)|null} */ (null),
    resize: /** @type {ResizeObserver|null} */ (null),
    mutation: /** @type {MutationObserver|null} */ (null),
    frame: /** @type {number|null} */ (null),
    events: /** @type {AbortController|null} */ (null),
  };
  /** A placement tells the stacks what it folds; what they change for it asks for no other. */
  let placing = false;

  const isKept = node => {
    for (const element of current().stacks.keys()) if (element.contains(node)) return true;
    return false;
  };

  function placeNextFrame() {
    if (watch.frame !== null || watch.view === null) return;
    watch.frame = watch.view.requestAnimationFrame(() => {
      watch.frame = null;
      place();
    });
  }

  /**
   * Hear what moves the dialog's card or changes what stands beside it: a
   * size of the dialog, of what it holds, of a stack or of its items, the
   * window's size, a style or class of the dialog or of what it holds (the
   * expanded analysis view dragged by its header), and the end of a
   * transition or an animation in it (a card that eases in).
   */
  function follow(dialog, stacks) {
    const view = dialog?.ownerDocument?.defaultView ?? null;
    if (watch.view === null && typeof view?.ResizeObserver === 'function' && typeof view.MutationObserver === 'function') {
      watch.view = view;
      watch.resize = new view.ResizeObserver(placeNextFrame);
      // A change inside a stack is its own (a card easing in, the room written to it): the stack asks for a placement.
      watch.mutation = new view.MutationObserver(records => {
        if (records.some(record => !isKept(record.target))) placeNextFrame();
      });
      view.addEventListener('resize', placeNextFrame);
    }
    if (watch.view === null) return;
    if (watch.dialog !== dialog) {
      watch.resize.disconnect();
      watch.mutation.disconnect();
      watch.events?.abort();
      watch.events = null;
      watch.dialog = dialog;
      for (const element of stacks.keys()) standingOf(element).opened = false;
      if (dialog === null) return;
      watch.events = new view.AbortController();
      const { signal } = watch.events;
      for (const type of ['transitionend', 'animationend']) {
        dialog.addEventListener(type, event => { if (!isKept(event.target)) placeNextFrame(); }, { signal });
      }
      // Heard on the document, and first (capture): Escape folds an opened stack, and only then closes the dialog. The
      // dialog itself would not hear it once a press on a card's words has left the focus on the body.
      dialog.ownerDocument.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || !closeOpened(() => true)) return;
        event.preventDefault();
        event.stopPropagation();
      }, { capture: true, signal });
      dialog.ownerDocument.addEventListener('pointerdown', event => {
        closeOpened(element => !element.contains(/** @type {Node} */ (event.target)));
      }, { capture: true, passive: true, signal });
    }
    if (dialog === null) return;
    const attributes = { attributes: true, attributeFilter: ['style', 'class', 'hidden'] };
    watch.mutation.observe(dialog, { ...attributes, childList: true });
    watch.resize.observe(dialog);
    for (const child of dialog.children) {
      watch.resize.observe(child);
      if (!isKept(child)) watch.mutation.observe(child, attributes);
    }
    // Its title worded again leaves the card its size, and the line another room.
    const lineRoom = lineRoomOf(dialog);
    if (lineRoom !== null) watch.resize.observe(lineRoom);
    for (const stack of stacks.values()) for (const { element } of stack.items()) watch.resize.observe(element);
  }

  /** Fold again the stacks the person opened that `which` names; whether there was one. */
  function closeOpened(which) {
    const opened = [...current().stacks].filter(([element]) => standingOf(element).opened && which(element));
    for (const [element, stack] of opened) {
      standingOf(element).opened = false;
      stack.close();
    }
    if (opened.length > 0) place({ force: true });
    return opened.length > 0;
  }

  /** What `stack` takes of a room, measured laid out as it would stand there. */
  function needOf(element, stack, viewport) {
    const { dataset } = element;
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    const items = stack.items();
    const line = stack.line();
    dataset.besideDialog ??= '';
    delete dataset.opened;
    delete dataset.lineAlone;
    const least = parseFloat(style.minWidth) || 0;
    const gap = parseFloat(style.rowGap) || 0;
    dataset.lineAlone = '';
    element.style.setProperty('--beside-dialog-width', px(viewport.width));
    line.element.removeAttribute('data-folded');
    stack.word({ folded: items.filter(item => item.counts).map(item => item.element), opened: false, room: 0 });
    const lineBox = line.element.getBoundingClientRect();
    const lineSize = { inline: Math.ceil(lineBox.width), block: lineBox.height };
    delete dataset.lineAlone;
    /** The heights at each width asked about. */
    const heights = new Map();
    const heightsAt = inline => {
      if (!heights.has(inline)) {
        element.style.setProperty('--beside-dialog-width', px(inline));
        heights.set(inline, {
          items: items.map(item => ({ block: laidOutAt(item.element, inline), counts: item.counts })),
          leaving: stack.leaving().reduce((sum, part) => sum + laidOut(part) + gap, 0),
        });
      }
      return heights.get(inline);
    };
    return {
      least,
      line: lineSize,
      fit(inline, block) {
        if (block <= 0) return { ...lineSize, shown: 0, folded: items.map((_, index) => index), alone: true };
        const at = heightsAt(inline);
        const chosen = whatFits(at.items, { room: block - at.leaving, gap, line: lineSize.block, stands: line.stands });
        const shown = items.length - chosen.folded.length;
        return { inline, block: chosen.block + at.leaving, shown, folded: chosen.folded, alone: shown === 0 };
      },
    };
  }

  /** Stand `element` in its room and fold what does not fit there; `null`: home, whole. */
  function stand(element, stack, room, viewport) {
    const state = standingOf(element);
    const { dataset, style } = element;
    state.room = room;
    if (room === null) {
      state.opened = false;
      state.folded = [];
      if (dataset?.besideDialog === undefined) return;
      delete dataset.besideDialog;
      delete dataset.lineAlone;
      delete dataset.opened;
      for (const name of ROOM_LENGTHS) style.removeProperty(name);
      for (const item of stack.items()) item.element.removeAttribute('data-folded');
      stack.line().element.removeAttribute('data-folded');
      stack.onFold(new Set());
      stack.word(null);
      return;
    }
    style.setProperty('--beside-dialog-left', px(room.left));
    style.setProperty('--beside-dialog-top', px(room.top));
    style.setProperty('--beside-dialog-right', px(viewport.width - room.right));
    style.setProperty('--beside-dialog-bottom', px(viewport.height - room.bottom));
    style.setProperty('--beside-dialog-width', px(widthOf(room)));
    style.setProperty('--beside-dialog-height', px(heightOf(room)));
    dataset.besideDialog = room.side;
    dataset.lineAlone = '';
    if (!room.fit.alone) delete dataset.lineAlone;
    const items = stack.items();
    state.block = room.fit.block;
    state.known = new Set(items.map(item => item.element));
    state.folded = room.fit.folded.map(index => items[index]);
    show(element, stack);
  }

  /**
   * Fold and unfold as the standing says, tell the stack, word its line and
   * keep the focus on what is seen: from an item folded to the line, from a
   * line that goes to the first item.
   */
  function show(element, stack) {
    const state = standingOf(element);
    const items = stack.items();
    const line = stack.line();
    const { activeElement } = element.ownerDocument;
    // What is read stays, over the dialog where its room is too small for it.
    const read = state.folded.filter(item => item.reading);
    const folded = new Set(state.opened ? [] : state.folded.filter(item => !item.reading).map(item => item.element));
    element.toggleAttribute('data-opened', state.opened || read.length > 0);
    for (const item of items) item.element.toggleAttribute('data-folded', folded.has(item.element));
    const counted = state.folded.filter(item => item.counts && (state.opened || !item.reading)).map(item => item.element);
    const lineShows = line.stands || counted.length > 0;
    line.element.toggleAttribute('data-folded', !lineShows);
    line.toggle.setAttribute('aria-expanded', String(state.opened));
    stack.onFold(folded);
    stack.word({
      folded: counted, opened: state.opened, room: state.opened ? element.getBoundingClientRect().width : widthOf(state.room),
    });
    if (activeElement === null || !element.contains(activeElement)) return;
    const holder = items.find(item => item.element.contains(activeElement));
    if (holder !== undefined && folded.has(holder.element)) line.toggle.focus({ preventScroll: true });
    else if (!lineShows && line.element.contains(activeElement)) {
      const first = items[0]?.element;
      /** @type {HTMLElement|null|undefined} */ (first?.matches('[tabindex]') ? first : first?.querySelector('button'))?.focus({ preventScroll: true });
    }
  }

  /**
   * A stack in use keeps its room and what it shows. What came meanwhile
   * shows where the room still holds it, else it is folded; one the person
   * opened shows all of it.
   */
  function keepStanding(element, stack) {
    const state = standingOf(element);
    const items = stack.items();
    state.folded = state.folded.filter(item => items.some(other => other.element === item.element));
    const gap = parseFloat(element.ownerDocument.defaultView.getComputedStyle(element).rowGap) || 0;
    for (const item of items) {
      if (state.known.has(item.element)) continue;
      state.known.add(item.element);
      const block = laidOutAt(item.element, widthOf(state.room)) + gap;
      if (!state.room.fit.alone && state.block + block <= heightOf(state.room)) state.block += block;
      else state.folded.push(item);
    }
    // A line that would come under the pointer now waits until the stack is let go.
    const waits = !state.opened && stack.line().element.hasAttribute('data-folded');
    show(element, stack);
    if (waits) stack.line().element.toggleAttribute('data-folded', true);
  }

  /** Whether `element` keeps its room now: in use, and the dialog and the window as they were. */
  function keeps(element, stack, around) {
    const state = standingOf(element);
    if (state.room === null || state.around !== around) return false;
    if (state.opened) return stack.items().length > 0 || stack.line().stands;
    return stack.holds();
  }

  /** What fills the screen for the stacks that stand beside such a thing, or null. */
  function fillOf(stacks) {
    for (const stack of stacks.values()) {
      const fill = stack.fill?.() ?? null;
      if (fill !== null) return fill;
    }
    return null;
  }

  /** @param {boolean} force - A stack in use is placed again too: the person acted on it */
  function placeAll(force) {
    const { dialog: modal, stacks: kept } = current();
    const fill = modal === null ? fillOf(kept) : null;
    const dialog = modal ?? fill?.element ?? null;
    const stacks = fill === null ? kept : new Map([...kept].filter(([, stack]) => stack.fill !== undefined));
    follow(dialog, stacks);
    const goHome = () => { for (const [element, stack] of stacks) stand(element, stack, null, null); };
    if (dialog === null) {
      goHome();
      return;
    }
    for (const [element, stack] of kept) if (!stacks.has(element)) stand(element, stack, null, null);
    // A dialog that is not laid out (a stand-in without boxes) has no rooms.
    if (stacks.size === 0 || typeof dialog.getBoundingClientRect !== 'function') return;
    const doc = dialog.ownerDocument;
    const viewport = { width: doc.documentElement.clientWidth, height: doc.documentElement.clientHeight };
    const card = fill === null ? cardOf(dialog, viewport, isKept) : fill.card;
    if (card === null) {
      goHome();
      return;
    }
    const inner = lineRoomOf(dialog);
    const lineRoom = fill === null ? (inner === null ? null : boxOf(inner)) : fill.lineRoom;
    const around = [card.left, card.top, card.right, card.bottom, viewport.width, viewport.height].map(Math.round).join(' ');
    const space = name => parseFloat(doc.defaultView.getComputedStyle(doc.documentElement).getPropertyValue(name)) || 0;
    const placed = [...stacks].sort(([, a], [, b]) => a.rank - b.rank)
      .map(([element, stack]) => ({ element, stack, kept: !force && keeps(element, stack, around) }));
    const inUse = (element, stack) => {
      const { room, opened } = standingOf(element);
      return { stood: room, drawn: boxOf(room.fit.alone && !opened ? stack.line().element : element) };
    };
    const rooms = roomsBeside(
      card,
      viewport,
      placed.map(({ element, stack, kept }) => (kept ? inUse(element, stack) : needOf(element, stack, viewport))),
      { gap: space('--space-4'), lineGap: space('--space-1'), lineRoom },
    );
    placed.forEach(({ element, stack, kept }, index) => {
      if (kept) {
        keepStanding(element, stack);
        return;
      }
      stand(element, stack, rooms[index], viewport);
      standingOf(element).around = around;
    });
  }

  /**
   * Stand every stack beside the topmost dialog's card, read from where the
   * card is now, or home on the page without one.
   *
   * @param {{force?: boolean}} [options]
   */
  function place({ force = false } = {}) {
    if (placing) return;
    placing = true;
    try {
      placeAll(force);
    } finally {
      placing = false;
    }
  }

  return Object.freeze({
    place,
    /**
     * The person pressed a stack's line: open what it folded, or fold it
     * again. False when the stack is not beside a dialog.
     */
    toggle(element) {
      const stack = current().stacks.get(element);
      const state = standingOf(element);
      if (stack === undefined || state.room === null) return false;
      if (closeOpened(other => other === element)) return true;
      closeOpened(() => true);
      state.opened = true;
      show(element, stack);
      return true;
    },
    /** `element` is kept no longer: it stands as on the page. */
    forget(element, stack) {
      stand(element, stack, null, null);
      standings.delete(element);
    },
  });
}
