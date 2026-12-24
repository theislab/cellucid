/**
 * @fileoverview The keyboard stays with the button it pressed, or the pointer did.
 *
 * A control pressed with the pointer has the focus in every engine. Safari on
 * macOS gives a pressed button, checkbox, slider or link none: the page would
 * have it, and whoever asks what was pressed (a dialog that gives the focus
 * back, a list drawn again, the header an analysis opens under) would find
 * nothing. The focus is given as the pointer lets go, before the click acts,
 * unless the press was kept from moving it (a list's option, whose `mousedown`
 * is prevented) or put it somewhere itself.
 *
 * A button often turns itself off while what it started runs (Run, Undo,
 * Redo, Apply), and an engine takes the focus from a control that is off and
 * gives it to nothing. When the button comes on again nobody has gone
 * anywhere, so the focus returns to it: a second Enter undoes a second step.
 * A person who moved on meanwhile (Tab, a press elsewhere, another control
 * focused) keeps the place they chose. A control that stays off (the last
 * Redo) or is hidden by its own press (a form's Create, which closes it) names
 * the one to go on from with `handFocus`.
 *
 * A press may also take its own button away: the row that offered it is done
 * (Pull latest, Publish), its panel is drawn again, or a job's Cancel goes as
 * the job ends. The keyboard would start again at the top of the page. It goes
 * on from the same place instead: to the button itself where it was drawn
 * again, else to the next control still there. A row that has the focus itself
 * (a category's name, a grip, a plot's frame) is one of these as well: its list
 * is drawn again by an undo, or by anyone else at work. What hangs on the page itself (a
 * dialog, the tour's bar) stands beside nothing: no control is next to it, and
 * who shows it gives the focus back. What fades out before it leaves (a
 * notification card) passes the focus on at the press, with `passFocusOn`.
 *
 * Whoever gives the focus back itself (a dialog that closed, a list drawn
 * again) does it with `returnFocus`, which also reaches the tools a row shows
 * only while it is used.
 *
 * @module ui/core/kept-focus
 */

/** What a press acts on. Never a text field: its focus opens a list, or a phone's keyboard. */
const PRESSED = 'button, select, summary, a[href], input:is([type="checkbox"], [type="radio"], [type="range"])';

/** What Tab reaches without its being a control: a row that takes the keyboard itself. */
const ROW = '[tabindex="0"]';

/**
 * The control a press of the pointer works: the one it began on, or the one
 * named by the label it began and ended on.
 *
 * @param {Element} began
 * @param {EventTarget|null} ended
 * @returns {HTMLElement|null}
 */
function pressedControl(began, ended) {
  const part = /** @type {HTMLElement|null} */ (began.closest(`${PRESSED}, label`));
  if (!part?.matches('label')) return part;
  const { control } = /** @type {HTMLLabelElement} */ (part);
  return part.contains(/** @type {Node|null} */ (ended)) && control?.matches(PRESSED) ? control : null;
}

/** What a person takes for one place: beyond it nothing is "next". */
const PLACE = 'dialog, .notification, .notification-center, .accordion-section';

/** The controls under `root` that Tab reaches now, in its order. */
function reachable(root, kinds = PRESSED) {
  return [.../** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll(kinds))]
    .filter(control => !control.matches(':disabled') && control.tabIndex >= 0 && control.checkVisibility({ visibilityProperty: true }));
}

/** Whether two controls are one to a person: the same kind, under the same name. */
function sameControl(one, other) {
  const nameOf = control => control.getAttribute('aria-label') ?? control.textContent.trim();
  return one.tagName === other.tagName && nameOf(one) === nameOf(other);
}

/** The control that had the focus last in each document, until the person goes elsewhere: an engine takes it from one that is off or hidden. @type {WeakMap<Document, HTMLElement>} */
const lastHeld = new WeakMap();

const isUsable = control => !control.matches(':disabled') && control.checkVisibility({ visibilityProperty: true });

const follows = (place, control) => (place.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

/**
 * Where the keyboard goes on from a control its press took away: to the first
 * control, from that one on, that was drawn again, else, in a list drawn again
 * whole under other names, to what stands at its place there, else to what
 * follows its place, else to what is before it. Nowhere from a part that hung
 * on the page itself.
 *
 * @param {HTMLElement} gone
 * @param {MutationRecord} removal - What took it off the page
 * @returns {HTMLElement|undefined}
 */
function nextOf(gone, { target, removedNodes, previousSibling, nextSibling }) {
  const parent = /** @type {HTMLElement} */ (target);
  if (parent === parent.ownerDocument.body) return undefined;
  // From a row the focus goes to a row, or to a control; from a control to a control.
  const kinds = gone.matches(PRESSED) ? PRESSED : `${PRESSED}, ${ROW}`;
  const taken = [...removedNodes].filter(node => 'matches' in node)
    .flatMap(node => [node, ...node.querySelectorAll(kinds)]).filter(node => node.matches(kinds));
  const drawn = reachable(parent, kinds);
  for (const control of taken.slice(taken.indexOf(gone))) {
    const again = drawn.find(each => sameControl(each, control));
    if (again !== undefined) return again;
  }
  if (previousSibling === null && nextSibling === null && drawn.length > 0) return drawn[Math.min(taken.indexOf(gone), drawn.length - 1)];
  const isNext = nextSibling?.isConnected
    ? control => nextSibling.contains(control) || follows(nextSibling, control)
    : control => !parent.contains(control) && follows(parent, control);
  const controls = reachable(parent.closest(PLACE) ?? parent.ownerDocument.body, kinds);
  return controls.find(isNext) ?? controls.at(-1);
}

/**
 * Keep the focus of every control of a document, now and later.
 *
 * @param {{root: Document}} options
 * @returns {{destroy: () => void}}
 */
export function initKeptFocus({ root }) {
  const view = root.defaultView;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  /** The control that had the focus last, until the person goes elsewhere. */
  let last = null;
  /** Whether the keyboard was used since the pointer was last pressed: after a press of the pointer the focus stays as it falls. */
  let keyed = false;
  const byKey = () => { keyed = true; };
  const watch = new view.MutationObserver(() => {
    if (last.disabled) return;
    // With the ring it had: from a page without focus, Safari takes a script's focus for the keyboard's.
    if (last.isConnected && root.activeElement === root.body) last.focus({ preventScroll: true, focusVisible: keyed });
  });
  const watchGone = new view.MutationObserver(records => {
    if (last.isConnected) return;
    const removal = records.findLast(({ target, removedNodes }) => target.isConnected && [...removedNodes].some(node => node.contains(last)));
    const gone = last;
    forget();
    if (keyed && removal !== undefined && root.activeElement === root.body && gone.matches(`${PRESSED}, ${ROW}`)) nextOf(gone, removal)?.focus({ preventScroll: true, focusVisible: true });
  });

  function forget() {
    watch.disconnect();
    watchGone.disconnect();
    last?.removeEventListener('keydown', byKey);
    last = null;
    lastHeld.delete(root);
  }

  root.addEventListener('focusin', event => {
    forget();
    if (!('disabled' in event.target) && !event.target.matches(ROW)) return;
    last = event.target;
    lastHeld.set(root, last);
    // Kept from the control before: a focus a script moves on is not `:focus-visible` in every engine.
    keyed ||= last.matches(':focus-visible');
    last.addEventListener('keydown', byKey, { passive: true });
    watch.observe(last, { attributes: true, attributeFilter: ['disabled'] });
    // A control leaves with itself or with what holds it: each of those is a child of one of these.
    for (let holder = last.parentElement; holder !== null; holder = holder.parentElement) watchGone.observe(holder, { childList: true });
  }, { signal, capture: true });
  root.addEventListener('pointerdown', event => {
    keyed = false;
    if (last !== null && !last.contains(event.target)) forget();
  }, { signal, capture: true, passive: true });
  // Not at the press itself, whose default takes the focus away after every listener; nor at the click, which a
  // slider let go beside its track does not get.
  /** @type {MouseEvent|null} */
  let press = null;
  root.addEventListener('mousedown', event => {
    press = event.button === 0 && event.isTrusted ? event : null;
  }, { signal, capture: true, passive: true });
  root.addEventListener('mouseup', event => {
    if (press === null || press.defaultPrevented) return;
    const control = pressedControl(/** @type {Element} */ (press.target), event.target);
    press = null;
    const focused = root.activeElement;
    // Without a focused control, the page has the focus, or the dialog or panel the control is in.
    if (control === null || focused === control || focused?.contains(control) === false) return;
    control.focus({ preventScroll: true, focusVisible: false });
    // A browser that does not know `focusVisible` may take this for the keyboard's focus.
    keyed = false;
  }, { signal, capture: true, passive: true });

  return {
    destroy() {
      lifecycle.abort();
      forget();
    },
  };
}

/** The control the page is giving the focus to at this moment. @type {HTMLElement|null} */
let given = null;

/**
 * Whether the focus `control` takes now is given by the page (below), not
 * brought by a person: a box that opens its list for one who comes to it
 * leaves the list shut then. Asked in its `focus` listener.
 *
 * @param {HTMLElement} control
 */
export function isFocusGiven(control) {
  return given === control;
}

/** @param {HTMLElement} control @param {FocusOptions} options */
function giveFocus(control, options) {
  given = control;
  try {
    control.focus(options);
  } finally {
    given = null;
  }
}

/**
 * Go on to `next` when the control that has the focus, or had it until it was
 * turned off or hidden, is left with nothing to act on (the trash of a field
 * that is gone), or to its section's header while `next` cannot take it either
 * (that was the last field). Called once what the press started has ended.
 *
 * @param {HTMLElement[]} controls
 * @param {HTMLElement} next
 */
export function handFocus(controls, next) {
  const page = next.ownerDocument;
  const held = page.activeElement === page.body ? lastHeld.get(page) : page.activeElement;
  const left = controls.find(control => control === held);
  if (left === undefined || isUsable(left)) return;
  giveFocus(isUsable(next) ? next : next.closest('details').querySelector('summary'), { preventScroll: true });
}

/** What of a row can take the focus. */
const FOCUSABLE = ':is(button, input, select, textarea):not(:disabled), a[href], [tabindex], summary';

/**
 * Focus `control`. A row's tools are shown only while the row holds the focus
 * (`:focus-within`) or the pointer, and nothing that is not shown takes the
 * focus: such a tool is reached through the first control its row shows, where
 * the focus stays if the tool is not shown even then.
 *
 * @param {HTMLElement} control
 * @param {{preventScroll?: boolean}} [options] - False where the list is to scroll to it
 */
export function returnFocus(control, { preventScroll = true } = {}) {
  const page = control.ownerDocument;
  giveFocus(control, { preventScroll });
  if (page.activeElement === control) return;
  let row = control.parentElement;
  while (row !== null && !row.checkVisibility({ visibilityProperty: true })) row = row.parentElement;
  const shown = [.../** @type {NodeListOf<HTMLElement>} */ (row?.querySelectorAll(FOCUSABLE) ?? [])]
    .find(each => each.checkVisibility({ visibilityProperty: true }));
  if (shown === undefined) return;
  giveFocus(shown, { preventScroll });
  giveFocus(control, { preventScroll });
}

/**
 * Pass on the keyboard's focus from `leaving`, a part of `place` on its way
 * out: to the next control beside it there, else to `otherwise`, where the
 * keyboard was before it came to the place. A focus the pointer gave stays.
 *
 * @param {HTMLElement} leaving
 * @param {{place: HTMLElement, gone: string, otherwise: HTMLElement|null}} options - `gone`: the selector of the
 *   parts of the place that are on their way out already
 */
export function passFocusOn(leaving, { place, gone, otherwise }) {
  const focused = leaving.ownerDocument.activeElement;
  if (focused === null || !leaving.contains(focused) || !focused.matches(':focus-visible')) return;
  const beside = reachable(place).filter(control => !leaving.contains(control) && control.closest(gone) === null);
  const next = beside.find(control => follows(leaving, control)) ?? beside.at(-1) ?? otherwise;
  if (next?.isConnected && !next.matches(':disabled')) returnFocus(next);
}
