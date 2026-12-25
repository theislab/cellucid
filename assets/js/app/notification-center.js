/**
 * NotificationCenter - Centralized notification and status system for Cellucid
 *
 * Provides a professional, non-intrusive interface for:
 * - Data loading progress with download speed
 * - Calculation status (LOD, spatial index, smoke density)
 * - Success/error messages
 * - Session status updates
 *
 * Two kinds of card: a notice says its words (a title, a message, Details
 * folded under it); a job's card (work in progress and how it ended) is its
 * title, a bar and one short line, with the rest behind an (i)
 * (`jobs/job-card.js`).
 *
 * Design principles:
 * - GPU-accelerated animations (transform, opacity only)
 * - Non-blocking - never slows down the main application
 * - Follows the newspaper-inspired design of the website
 * - Auto-dismissing with configurable duration
 */

import { debug } from '../utils/debug.js';
import { NotificationType, CategoryIcons } from './notification-center/constants.js';
import { downloadTrackingMethods } from './notification-center/download-tracking.js';
import { escapeHtml, writeText } from './utils/dom-utils.js';
import { createShape, shapeMarkup } from './ui/components/shape.js';
import { closeInfoPopoversWithin, placeInfoPopover } from './ui/components/info-popovers.js';
import { createJobCard } from './jobs/job-card.js';
import { JOB_PARTS, endedLine, jobWords } from './jobs/job-parts.js';
import { ContractError, failureDetails, failureSentence, pointToDetails, sayFailure } from '../utils/errors.js';
import { keepAboveModals } from './ui/components/app-dialog.js';
import { watchPhoneFill } from './ui/components/phone-fill.js';
import { passFocusOn } from './ui/core/kept-focus.js';
import { isPlainRecord, requireKeys } from '../utils/exact-record.js';
import { countNoun } from '../utils/format-units.js';
import { NOTICE_AFTER_MS, receiveNotices } from '../utils/notices.js';
import { applyMixin } from '../utils/apply-mixin.js';
import { mediaMatches, onMediaChange } from '../utils/media-query.js';
import { PHONE_LAYOUT_QUERY } from './sidebar-metrics.js';

/** Cards on screen at once on the phone layout, where each covers the foot of the plot. */
const PHONE_CARDS = 2;

/** A window as short as a phone's on its side, which holds `PHONE_CARDS` too. */
const SHORT_SCREEN_QUERY = '(max-height: 500px)';

// Singleton instance
let instance = null;

const NOTIFICATION_TYPES = new Set(Object.values(NotificationType));
const ACTIVE_NOTIFICATION_TYPES = new Set([
  NotificationType.LOADING,
  NotificationType.PROGRESS
]);
/** How a job's card ended, by the type it ends as. */
const JOB_ENDS = Object.freeze({
  [NotificationType.SUCCESS]: 'done',
  [NotificationType.ERROR]: 'failed',
  [NotificationType.INFO]: 'cancelled'
});
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * How long each type stays on screen when its publisher names no duration.
 *
 * The type decides, not the method that published it. `error()` and `fail()`
 * produce the identical ERROR notification, so they give it the same time:
 * the longest, most actionable messages the app produces are the ones routed
 * through `fail()`, and need the longest time to be read.
 *
 * ERROR is 0: it stays until dismissed. An error names something the user has
 * to do about it, and a dismissed notification cannot be re-opened, so a timer
 * can only take the message away before it has been read. That is bounded, not
 * unbounded: an ERROR is not an active type, so `_evictNonActiveUntil` retires
 * the oldest one under capacity pressure as it retires a success (one that made
 * room for a card that leaves by itself comes back after it: `_bringBack`), and
 * a repeating failure can never publish more than `maxNotifications` at once.
 *
 * LOADING and PROGRESS are 0 because their work owns their lifecycle; `show()`
 * refuses to schedule a dismissal for them at all.
 */
const DEFAULT_DURATIONS_MS = Object.freeze({
  [NotificationType.INFO]: 4000,
  [NotificationType.SUCCESS]: 4000,
  [NotificationType.WARNING]: 5000,
  [NotificationType.ERROR]: 0,
  [NotificationType.LOADING]: 0,
  [NotificationType.PROGRESS]: 0
});

const NOTIFICATION_OPTION_KEYS = new Set([
  'action',
  'secondaryAction',
  'announce',
  'brief',
  'category',
  'details',
  'dismissible',
  'duration',
  'id',
  'line',
  'message',
  'onCancel',
  'reason',
  'shortTitle',
  'title',
  'type',
  ...JOB_PARTS
]);

/** The parts of a running job a card's options name (`JobParts`). */
function jobPartsOf(options) {
  return Object.fromEntries(JOB_PARTS.filter(part => Object.hasOwn(options, part)).map(part => [part, options[part]]));
}

/** Whether a card's options are a job's: work in progress, or an outcome with its `line`. */
function isJob(options) {
  return ACTIVE_NOTIFICATION_TYPES.has(options.type) || typeof options.line === 'string';
}

function requireNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractError('notification-text', `${name} must be a non-empty string.`);
  }
  return value;
}

function requireCategoryName(value, name) {
  requireNonEmptyString(value, name);
  if (!/^[a-z][a-z0-9-]*$/.test(value)) {
    throw new ContractError('notification-id-format',
      `${name} must use lowercase letters, digits, and hyphens.`
    );
  }
  return value;
}

function requireFiniteRange(value, name, minimum, maximum) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new ContractError('notification-number',
      `${name} must be a finite number between ${minimum} and ${maximum}.`
    );
  }
  return value;
}

function assertNotificationOptions(options, { partial = false } = {}) {
  requireKeys(options, [], NOTIFICATION_OPTION_KEYS, 'Notification options');
  if (Object.hasOwn(options, 'id')) {
    requireNonEmptyString(options.id, 'Notification id');
  }
  if (Object.hasOwn(options, 'type') && !NOTIFICATION_TYPES.has(options.type)) {
    throw new ContractError('notification-type', `Unknown notification type "${options.type}".`);
  }
  if (Object.hasOwn(options, 'category')) {
    requireCategoryName(options.category, 'Notification category');
    if (!Object.hasOwn(CategoryIcons, options.category)) {
      throw new ContractError('notification-category',
        `Unknown notification category "${options.category}".`
      );
    }
  }
  for (const key of ['title', 'message', 'details']) {
    if (Object.hasOwn(options, key) && typeof options[key] !== 'string') {
      throw new ContractError('notification-field-text', `Notification ${key} must be a string.`);
    }
  }
  for (const key of ['step', 'amount', 'state', 'notes', 'shortTitle', 'line', 'brief']) {
    if (Object.hasOwn(options, key) && options[key] !== null) requireNonEmptyString(options[key], `Notification ${key}`);
  }
  // What the card says, as a key beside its words (`data-reason`): the code of the failure it tells, or the outcome
  // it names, which a test or a tool finds the card by.
  if (Object.hasOwn(options, 'reason')) {
    requireNonEmptyString(options.reason, 'Notification reason');
  }
  // A part of null is one not known now: the share of a job that cannot say how far it is, the rate of one that
  // stopped reading bytes.
  for (const [key, most] of [['share', 100], ['rate', Number.MAX_VALUE], ['remainingMs', Number.MAX_VALUE]]) {
    if (Object.hasOwn(options, key) && options[key] !== null) {
      requireFiniteRange(options[key], `Notification ${key}`, 0, /** @type {number} */ (most));
    }
  }
  if (
    Object.hasOwn(options, 'dismissible') &&
    typeof options.dismissible !== 'boolean'
  ) {
    throw new ContractError('notification-dismissible', 'Notification dismissible must be a boolean.');
  }
  if (Object.hasOwn(options, 'announce') && typeof options.announce !== 'boolean') {
    throw new ContractError('notification-announce', 'Notification announce must be a boolean.');
  }
  if (
    Object.hasOwn(options, 'onCancel') &&
    options.onCancel !== null &&
    typeof options.onCancel !== 'function'
  ) {
    throw new ContractError('notification-on-cancel', 'Notification onCancel must be a function or null.');
  }
  if (Object.hasOwn(options, 'duration')) {
    requireFiniteRange(
      options.duration,
      'Notification duration',
      0,
      MAX_TIMER_DELAY_MS
    );
  }

  if (!partial) {
    const type = options.type ?? NotificationType.INFO;
    const active = ACTIVE_NOTIFICATION_TYPES.has(type);
    if (isJob(options)) requireNonEmptyString(options.title, 'The title of a job\'s notification');
    if (active && Object.hasOwn(options, 'message')) {
      throw new ContractError('notification-working-message', 'A notification of work in progress says its parts (step, share, rate, …), not a message.');
    }
    if (active && Object.hasOwn(options, 'line')) {
      throw new ContractError('notification-line-while-working', 'A notification\'s line is how its work ended; while it runs the line is made of its parts.');
    }
    if (!active && JOB_PARTS.some(part => part !== 'notes' && Object.hasOwn(options, part))) {
      throw new ContractError('notification-parts-type',
        'The parts of a job are only valid for loading or progress notifications.'
      );
    }
    if (options.onCancel !== undefined && options.onCancel !== null && !active) {
      throw new ContractError('notification-cancel-type',
        'Notification onCancel is only valid for loading or progress notifications.'
      );
    }
    if (Object.hasOwn(options, 'action') && active) {
      throw new ContractError('notification-action-type',
        'A notification action is only valid on a notification that is not in progress.'
      );
    }
  }
  for (const key of ['action', 'secondaryAction']) {
    if (!Object.hasOwn(options, key)) continue;
    const action = options[key];
    if (
      !isPlainRecord(action) ||
      Object.keys(action).sort().join(',') !== 'label,run' ||
      typeof action.label !== 'string' ||
      action.label.trim().length === 0 ||
      typeof action.run !== 'function'
    ) {
      throw new ContractError('notification-action-shape',
        'A notification action must be exactly { label, run } with a non-empty label.'
      );
    }
  }
  // The other choice beside an action ("Start fresh" beside "Continue"): never alone.
  if (Object.hasOwn(options, 'secondaryAction') && !Object.hasOwn(options, 'action')) {
    throw new ContractError('notification-secondary-action', 'A notification secondary action stands beside an action.');
  }
}

/**
 * How the line beside a dialog names the folded cards that wait for the
 * person: how many failed, and how many others are to answer (each offers a
 * choice) or to read. Nothing when none waits.
 *
 * @param {Array<{type: string, action?: object|null}>} waiting - Their options
 * @returns {string}
 */
function foldedWaitsText(waiting) {
  const others = waiting.filter(({ type }) => type !== NotificationType.ERROR);
  const failed = waiting.length - others.length;
  const verb = others.every(({ action }) => (action ?? null) !== null) ? 'answer' : 'read';
  return `${failed > 0 ? ` · ${failed} failed` : ''}${others.length > 0 ? ` · ${others.length} to ${verb}` : ''}`;
}

/** Whether `options` give a card Details: words read behind a click. */
function hasDetails(options) {
  return typeof options.details === 'string' && options.details !== '';
}

/**
 * Options whose message says a broken invariant's sentence, given Details:
 * the sentence says its words are there (`utils/errors.js` `pointToDetails`).
 * A card without Details says the sentence alone.
 *
 * @param {object} options
 * @returns {object}
 */
function withDetailsPointer(options) {
  if (typeof options.message !== 'string' || !hasDetails(options)) return options;
  const message = pointToDetails(options.message);
  return message === options.message ? options : { ...options, message };
}

/**
 * A notification's details: the technical text behind its message (the raw
 * error of a failure), folded so the message stays one short sentence.
 *
 * @param {string} details
 * @returns {string}
 */
function notificationDetailsHtml(details) {
  return '<details class="notification-details"><summary>Details</summary>'
    + `<div class="notification-details-text">${escapeHtml(details)}</div></details>`;
}

/** The same fold as an element, for a card or a row already drawn. */
function detailsElement(details) {
  const holder = document.createElement('div');
  holder.innerHTML = notificationDetailsHtml(details);
  return /** @type {Element} */ (holder.firstElementChild);
}

/**
 * What `show()` accepts for a notification it makes (not one it updates):
 * its options, and no `announce`, which names a completion
 * (`complete(id, message, { announce })`). A publisher's test doubles check
 * with it, so a notice the real center refuses is refused there too.
 *
 * @param {object} options
 */
export function assertNewNotificationOptions(options) {
  assertNotificationOptions(options, { partial: true });
  if (Object.hasOwn(options, 'announce')) {
    throw new ContractError('notification-announce-completion', 'Notification announce names a completion: complete(id, message, { announce }).');
  }
}

function assertMethodOptions(options, methodName, reservedKeys) {
  assertNotificationOptions(options, { partial: true });
  for (const key of reservedKeys) {
    if (Object.hasOwn(options, key)) {
      throw new ContractError('notification-owned-field',
        `${methodName} options cannot replace the owned "${key}" field.`
      );
    }
  }
}

/**
 * Add `node` to a card's content above its buttons (its action, Cancel),
 * which stay last under what the card says.
 *
 * @param {HTMLElement} content - The card's `.notification-content`
 * @param {Node} node
 */
function appendAboveButtons(content, node) {
  content.insertBefore(node, content.querySelector(':scope > .notification-action, :scope > .notification-actions, :scope > [data-role="cancel"]'));
}

class NotificationCenter {
  constructor() {
    this.container = null;
    this.notifications = new Map();
    // Notifications dismissed (a person's ×, or their owner): a later update
    // or completion of one by the work that made it changes nothing, as the
    // person closed it; an id never made is still an error. A field read
    // completing its progress notice after it was dismissed must not fail, or
    // the dataset would open uncolored.
    this._dismissed = new Set();
    /** Those of them whose work was under way: their owner gave it up, so its failure is not said (`fail`). */
    this._givenUp = new Set();
    this.notificationId = 0;
    // Cards on screen at once beside the plot: five; on the phone layout
    // `PHONE_CARDS` (`_cardsOnScreen`). A card retired early to make room is kept
    // in `overflowMessages` and listed behind the "earlier messages" control,
    // so no message is lost to the cap.
    this.maxNotifications = 5;
    // `card`: the card as it was published, where it comes back (`_bringBack`).
    /** @type {Array<{ id: string, type: string, title: string|null, message: string|null, details: string, action: {label: string, run: () => void}|null, secondaryAction: {label: string, run: () => void}|null, card: object|null }>} */
    this.overflowMessages = [];
    this._overflowElement = null;
    this._overflowParts = null;
    this._overflowExpanded = false;
    this.initialized = false;
    /** The stack over an open dialog (`_keptStack`): `refresh` after a change of it, `toggle` its line. */
    this._besideDialog = null;
    // What fills a phone's screen now, which the cards stand beside too (`ui/components/phone-fill.js`).
    this._phoneFill = null;
    /** How many cards the line stands for, folded beside an open dialog, and how it says that some of them wait. */
    this._foldedCount = 0;
    this._foldedWaits = '';
    // The places of cards that have left (`_retire`) and the cards whose
    // height is held (`_keepHeight`), kept while the pointer is over the
    // stack, and whether it is (`_followPointer`).
    /** @type {Set<HTMLElement>} */
    this._keptPlaces = new Set();
    /** @type {Set<HTMLElement>} */
    this._keptHeights = new Set();
    this._pointerOverStack = false;
    this._overflowWaiting = false;
    /** @type {HTMLElement|null} What had the focus last outside the cards. */
    this._cameFrom = null;
    this._followPointer = this._followPointer.bind(this);

    // Track active downloads for speed calculation
    this.downloadTrackers = new Map();

    // Bind methods
    this._init = this._init.bind(this);
    this.show = this.show.bind(this);
    this.dismiss = this.dismiss.bind(this);
  }

  /**
   * Place the cards on the page: their container, the live region a screen
   * reader announces them from (`placeNoticeCards`, or the first notice).
   */
  _init() {
    if (this.initialized) return;
    if (
      typeof document !== 'object' ||
      document === null ||
      typeof document.createElement !== 'function' ||
      document.body === null ||
      typeof document.body?.appendChild !== 'function'
    ) {
      throw new ContractError('notification-document',
        'NotificationCenter requires a document with an appendable body.'
      );
    }

    // Create container
    this.container = document.createElement('div');
    this.container.id = 'notification-center';
    this.container.className = 'notification-center';
    this.container.setAttribute('role', 'log');
    this.container.setAttribute('aria-live', 'polite');
    this.container.setAttribute('aria-label', 'Notifications');

    // Where the keyboard was before it came to the cards: the last card gives it back there. From a button that went
    // under it in a card (a job's Cancel) it comes to the next one from nothing, which is no place it was.
    this.container.addEventListener('focusin', event => {
      const from = /** @type {HTMLElement|null} */ (event.relatedTarget);
      if (from !== null && !this.container.contains(from)) this._cameFrom = from;
    });

    document.body.appendChild(this.container);
    this._followStackSize();
    this._holdStackUnderPointer();
    this._passPressesFromElsewhere();
    // A window made as small as a phone's keeps its cap at once, not at the next card.
    const view = document.defaultView;
    if (typeof view?.matchMedia === 'function') {
      for (const query of [PHONE_LAYOUT_QUERY, SHORT_SCREEN_QUERY]) {
        onMediaChange(view, query, small => {
          if (small) this._evictNonActiveUntil(this._cardsOnScreen());
        });
      }
    }
    try {
      // Over an open dialog the cards live inside it; outside it they would
      // be inert (`app-dialog.js`).
      this._besideDialog = keepAboveModals(this.container, this._keptStack());
      if (typeof view?.MutationObserver === 'function') {
        this._phoneFill = watchPhoneFill(document, () => this._besideDialog.refresh());
        this._besideDialog.refresh();
      }
      this.initialized = true;
    } catch (error) {
      this.container.remove();
      this.container = null;
      this._besideDialog = null;
      throw error;
    }

    debug.log('[NotificationCenter] Initialized');
  }

  /**
   * The stack as an open dialog holds it (`ui/components/beside-dialog.js`):
   * where the room beside the dialog is too small for every card, which come
   * first (`_cardsInOrder`), and the line that stands for the others.
   *
   * @returns {import('./ui/components/beside-dialog.js').KeptStack}
   */
  _keptStack() {
    return {
      // After an agent's question, which waits for an answer now.
      rank: 1,
      items: () => this._cardsInOrder().map(notification => ({
        element: notification.element, counts: true, reading: this._beingRead(notification),
      })),
      leaving: () => /** @type {HTMLElement[]} */ ([...this.container.children])
        .filter(child => child.classList.contains('notification-exit') || child.classList.contains('notification-spacer')),
      line: () => ({ ...this._overflowLine(), stands: this.overflowMessages.length > 0 }),
      word: told => this._wordOverflow(told),
      onFold: folded => this._foldCards(folded),
      close: () => {
        this.container.style.inlineSize = '';
        for (const { element } of this.notifications.values()) {
          closeInfoPopoversWithin(element);
          const details = /** @type {HTMLDetailsElement|null} */ (element.querySelector('.notification-details'));
          if (details !== null) details.open = false;
        }
      },
      holds: () => this._pointerOverStack,
      // With nothing to show there is nothing to place.
      fill: () => (this.notifications.size === 0 && this.overflowMessages.length === 0 ? null : this._phoneFill?.() ?? null),
    };
  }

  /**
   * The cards on screen, what comes first at the front: the one being read
   * or holding the focus; then those that wait for the person (`_waits`: a
   * failure, a choice, words under Details), which nothing else will say
   * again; then the others (work in progress, news that goes by itself).
   * Newest first in each.
   */
  _cardsInOrder() {
    const focused = this.container.ownerDocument.activeElement;
    const place = notification => {
      if (this._beingRead(notification) || (focused !== null && notification.element.contains(focused))) return 0;
      return this._waits(notification) ? 1 : 2;
    };
    return [...this.notifications.values()]
      .filter(notification => !notification.element.hidden)
      .reverse()
      .map(notification => ({ notification, place: place(notification) }))
      .sort((a, b) => a.place - b.place)
      .map(({ notification }) => notification);
  }

  /** Whether a card stays until the person dismisses it or answers it (`_lifetime`). */
  _waits(notification) {
    return this._staysUntilDismissed(notification)
      || (!ACTIVE_NOTIFICATION_TYPES.has(notification.options.type) && (notification.options.action ?? null) !== null);
  }

  /** Whether no time takes a card away: it is not work in progress, and it has none (`_lifetime`). */
  _staysUntilDismissed({ options }) {
    return !ACTIVE_NOTIFICATION_TYPES.has(options.type) && this._lifetime(options.type, options) === 0;
  }

  /**
   * The cards folded beside the dialog are these. A folded card is not seen:
   * its time waits, and starts again when it shows (`_scheduleDismiss`).
   *
   * @param {Set<HTMLElement>} folded
   */
  _foldCards(folded) {
    for (const [id, notification] of this.notifications) {
      const now = folded.has(notification.element);
      if (now === notification.folded) continue;
      notification.folded = now;
      if (now) closeInfoPopoversWithin(notification.element);
      else if (notification.dismissTimer !== null) this._scheduleDismiss(id, notification, notification.lifetime);
    }
  }

  /**
   * Word the line beside a dialog for what it folds there, in the longest
   * words its room holds; `null`: the stack is home, where the line stands
   * for the retired messages alone and the cap holds again: what came first
   * beside the dialog stays, so a failure folded there is not retired unseen
   * for a "Saved" that came after it.
   *
   * @param {{folded: HTMLElement[], opened: boolean, room: number}|null} told
   */
  _wordOverflow(told) {
    const cards = told === null ? [] : [...this.notifications.values()].filter(({ element }) => told.folded.includes(element));
    const waiting = cards.filter(card => this._waits(card));
    this._foldedCount = cards.length;
    this._foldedWaits = foldedWaitsText(waiting.map(({ options }) => options));
    this._overflowExpanded = told?.opened ?? false;
    this._renderOverflow(told?.room);
    if (told !== null) return;
    this._evictNonActiveUntil(this._cardsOnScreen(), null, this._cardsInOrder().reverse().map(({ element }) => element.id));
  }

  /**
   * What a card says and where an open tip stands follow the stack's size.
   * The observer reports the first size itself, after the next layout: a
   * measurement here would force that layout inside startup.
   */
  _followStackSize() {
    const View = document.defaultView;
    if (typeof View?.ResizeObserver !== 'function') return;
    const container = this.container;
    let width = 0;
    let frame = null;
    // In the next frame: changed inside the observer's own delivery, they would change the size it has just reported,
    // which the browser raises as an error of the page ("ResizeObserver loop completed with undelivered
    // notifications"; developer doc 35).
    const follow = () => {
      frame = null;
      const box = container.getBoundingClientRect();
      // Narrower or wider (a phone turned, a wider card beside it), a card may fit another title or line.
      if (box.width !== width) {
        width = box.width;
        for (const { card, element } of this.notifications.values()) if (!element.hidden) card?.fit();
      }
      // The (i) of a card that moved keeps its tip beside it.
      placeInfoPopover(document);
    };
    new View.ResizeObserver(() => { if (frame === null) frame = View.requestAnimationFrame(follow); }).observe(container);
  }

  /**
   * Keep the cards still on screen where they are while the pointer is over
   * the stack. The stack stands on the bottom edge, so a card leaving lets
   * every card above it fall by its height: a person aiming at a card's
   * Dismiss as another card left (an expiry, a dismissal, a card retired to
   * make room) would have the button move from under the pointer between
   * press and release, and the click would land on the plot behind it
   * (`empty-dataset-state.spec.mjs`). A card that has left keeps its place,
   * empty, until the pointer leaves the stack's area, gaps between cards
   * included; then the stack
   * closes up at once. A tap holds it until the next press elsewhere. The
   * earlier-messages control under the stack waits the same way
   * (`_evictNonActiveUntil`).
   *
   * The stack stands on the right edge too and is as wide as its widest
   * card, every card stretched to it, so a wider card arriving (a read's
   * "Retrying a read" beside a run's progress card) or a card's text growing
   * moves every card's buttons sideways. The stack keeps its width while the
   * pointer is over it: what arrives meanwhile wraps to it. And a card keeps
   * at least its height (`_keepHeight`): a job that ends loses its Cancel, and
   * the cards above it would fall by that row.
   */
  _holdStackUnderPointer() {
    this.container.addEventListener('pointerenter', () => {
      if (this.container.style.inlineSize === '') {
        this.container.style.inlineSize = `${this.container.getBoundingClientRect().width}px`;
      }
      if (this._pointerOverStack) return;
      this._pointerOverStack = true;
      for (const type of ['pointermove', 'pointerdown']) {
        document.addEventListener(type, this._followPointer, { capture: true, passive: true });
      }
      document.defaultView?.addEventListener('blur', this._followPointer);
    });
    // Out of the window, where no move is heard.
    this.container.addEventListener('pointerleave', this._followPointer);
  }

  /**
   * Let the pointer through the cards while a press that began elsewhere is
   * held. A card comes up by itself, also under a pointer that is pressed: it
   * would take the release of a lasso drawn to there, which then "ended
   * outside the view" and selects nothing, and of a click on what it covers,
   * which then is none.
   */
  _passPressesFromElsewhere() {
    /** The pointers pressed elsewhere. @type {Set<number>} */
    const pressed = new Set();
    const options = { capture: true, passive: true };
    const ENDS = ['pointerup', 'pointercancel', 'pointermove'];
    const ended = event => {
      // A release out of the page's hearing shows in the next move: no button is down.
      if (event.type === 'pointermove' && event.buttons !== 0) return;
      if (event.type === 'blur') pressed.clear();
      else pressed.delete(event.pointerId);
      if (pressed.size > 0) return;
      for (const type of ENDS) document.removeEventListener(type, ended, options);
      document.defaultView?.removeEventListener('blur', ended);
      // The `mouseup` and `click` of this release come right after it, and find the page as it was pressed.
      setTimeout(() => { if (pressed.size === 0) this.container.removeAttribute('data-pressed-elsewhere'); });
    };
    document.addEventListener('pointerdown', event => {
      if (this.container.contains(/** @type {Node} */ (event.target))) return;
      if (pressed.size === 0) {
        for (const type of ENDS) document.addEventListener(type, ended, options);
        document.defaultView?.addEventListener('blur', ended);
        this.container.setAttribute('data-pressed-elsewhere', '');
      }
      pressed.add(event.pointerId);
    }, options);
  }

  /**
   * Let go of the stack once `event`'s point is out of its area. The point
   * says so, not a `pointerleave`: the stack lets the pointer through between
   * its cards, so leaving a card is not yet leaving the stack, and where what
   * was under the pointer is gone (a card dismissed, the line under the stack,
   * a dialog closed that the stack stood over: `keepAboveModals`) no browser
   * is sure to send one.
   */
  _followPointer(event) {
    if (!this._pointerOverStack) return;
    const box = this.container.getBoundingClientRect();
    const inside = event.type === 'blur'
      ? this.container.matches(':hover')
      : event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (inside) return;
    this._pointerOverStack = false;
    for (const type of ['pointermove', 'pointerdown']) {
      document.removeEventListener(type, this._followPointer, { capture: true });
    }
    document.defaultView?.removeEventListener('blur', this._followPointer);
    for (const spacer of this._keptPlaces) spacer.remove();
    this._keptPlaces.clear();
    for (const element of this._keptHeights) element.style.minBlockSize = '';
    this._keptHeights.clear();
    this.container.style.inlineSize = '';
    if (this._overflowWaiting) this._renderOverflow();
    this._bringBack();
    this._besideDialog?.refresh();
  }

  /**
   * While the pointer is over the stack, a card about to change stays at least
   * as tall as it is, until the pointer leaves (`_holdStackUnderPointer`).
   */
  _keepHeight(element) {
    if (!this._pointerOverStack || element.hidden || this._keptHeights.has(element)) return;
    element.style.minBlockSize = `${element.getBoundingClientRect().height}px`;
    this._keptHeights.add(element);
  }

  /**
   * Take a card that has finished leaving off the stack. While the pointer is
   * over the stack an empty spacer of the card's height takes its place
   * (`_holdStackUnderPointer`, which holds the stack's width meanwhile).
   */
  _retire(element) {
    if (element.parentNode === null) return;
    if (this._pointerOverStack) {
      const { height } = element.getBoundingClientRect();
      const spacer = document.createElement('div');
      spacer.className = 'notification-spacer';
      spacer.setAttribute('aria-hidden', 'true');
      spacer.style.blockSize = `${height}px`;
      element.replaceWith(spacer);
      this._keptPlaces.add(spacer);
      return;
    }
    element.remove();
    this._bringBack();
    this._besideDialog?.refresh();
  }

  /**
   * Give a card that stays until dismissed its place on screen again, once there is one, when it had made room for a
   * card that does not stay: "This file has no default UMAP", with its Show, makes room on a phone for the two cards of
   * an opening, which are gone a moment later. Newest first, as the cards stand. Not while the earlier messages are
   * open: a row would go from under its reader.
   * @private
   */
  _bringBack() {
    if (this._overflowExpanded || this._pointerOverStack) return;
    const shown = [...this.notifications.values()].filter(({ element }) => !element.hidden).length;
    for (let room = this._cardsOnScreen() - shown; room > 0; room--) {
      const record = this.overflowMessages.findLast(({ card }) => card !== null);
      if (record === undefined) return;
      this.overflowMessages = this.overflowMessages.filter(each => each !== record);
      this._renderOverflow();
      // The same card, by the id its publisher takes it back by.
      this._dismissed.delete(record.id);
      this.show({ ...record.card, id: record.id });
    }
  }

  /**
   * Generate unique notification ID
   */
  _generateId() {
    return `notif-${++this.notificationId}`;
  }

  /**
   * Create a notification's element, and the job's card in it (null for a
   * notice that says words).
   *
   * @returns {{element: HTMLElement, card: import('./jobs/job-card.js').JobCard|null}}
   */
  _createNotificationElement(id, options) {
    assertNotificationOptions(options);
    const {
      type = NotificationType.INFO,
      category = 'default',
      title,
      message,
      dismissible = true,
      onCancel = null,
      action = null,
      secondaryAction = null,
      details = '',
      reason = null
    } = options;

    const el = document.createElement('div');
    el.className = `notification notification-${type}`;
    el.id = id;
    el.dataset.type = type;
    if (reason !== null) el.dataset.reason = reason;

    const job = isJob(options);
    if (job) el.classList.add('notification-job');

    // Build content
    let html = `
      <div class="notification-icon">${shapeMarkup(CategoryIcons[category])}</div>
      <div class="notification-content">
    `;
    if (!job) {
      if (title) html += `<div class="notification-title">${escapeHtml(title)}</div>`;
      if (message) html += `<div class="notification-message">${escapeHtml(message)}</div>`;
      // The technical text behind a short message, folded under it.
      if (details !== '') html += notificationDetailsHtml(details);
    }

    if (action !== null && secondaryAction !== null) {
      // Two choices side by side: the action, then the other one.
      html += '<div class="notification-actions">'
        + `<button type="button" class="btn btn-compact notification-action">${escapeHtml(action.label)}</button>`
        + `<button type="button" class="btn btn-compact notification-secondary-action">${escapeHtml(secondaryAction.label)}</button>`
        + '</div>';
    } else if (action !== null) {
      html += `<button type="button" class="btn btn-compact notification-action">${escapeHtml(action.label)}</button>`;
    }

    const active = ACTIVE_NOTIFICATION_TYPES.has(type);
    const cancelable = typeof onCancel === 'function' && active;

    // Work under way that can be stopped says so in words: its card and the
    // texts that point at it ("Cancel stops it") name the button Cancel.
    if (cancelable) {
      html += '<button type="button" class="btn btn-compact notification-cancel" data-role="cancel">Cancel</button>';
    }

    html += '</div>'; // Close notification-content

    // A settled card is dismissed (×); work under way never is.
    if (dismissible && !active) {
      html += '<button class="notification-dismiss" data-role="dismiss" aria-label="Dismiss">×</button>';
    }

    el.innerHTML = html;

    let card = null;
    if (job) {
      card = createJobCard({ title, shortTitle: options.shortTitle ?? null });
      el.querySelector('.notification-content').prepend(card.head, card.popover, card.bar, card.line, card.said);
      card.write(jobPartsOf(options));
      if (!active) card.end({ state: JOB_ENDS[type] ?? 'done', line: options.line, message: message ?? null, brief: options.brief ?? null, details });
    }

    const cancelBtn = /** @type {HTMLButtonElement|null} */ (el.querySelector('[data-role="cancel"]'));
    if (cancelBtn !== null) {
      cancelBtn.addEventListener('click', () => {
        void this._runCancelHandler(cancelBtn, onCancel);
      });
    }

    const dismissBtn = el.querySelector('.notification-dismiss[data-role="dismiss"]');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => this.dismiss(id));
    }

    // The action is the notification's one follow-up; taking it settles it.
    const actionBtn = el.querySelector('.notification-action');
    // A choice is about what its card says ("Show" of "UMAP computed"): the card's words are its description, read
    // after its name to someone who reached the button without reading the card.
    const secondaryBtn = el.querySelector('.notification-secondary-action');
    const said = card?.said ?? el.querySelector('.notification-message') ?? el.querySelector('.notification-title');
    if (actionBtn !== null && said !== null) {
      said.id = `${id}-said`;
      for (const choice of [actionBtn, secondaryBtn]) choice?.setAttribute('aria-describedby', said.id);
    }
    if (actionBtn !== null) {
      actionBtn.addEventListener('click', () => {
        this.dismiss(id);
        action.run();
      });
    }
    if (secondaryBtn !== null) {
      secondaryBtn.addEventListener('click', () => {
        this.dismiss(id);
        secondaryAction.run();
      });
    }

    return { element: el, card };
  }

  /**
   * Run a cancellation handler and publish its exact terminal outcome.
   * @param {HTMLButtonElement} cancelButton
   * @param {() => void|Promise<void>} onCancel
   * @returns {Promise<boolean>} true when cancellation was accepted
   */
  async _runCancelHandler(cancelButton, onCancel) {
    if (
      cancelButton === null ||
      typeof cancelButton !== 'object' ||
      typeof cancelButton.setAttribute !== 'function' ||
      typeof cancelButton.removeAttribute !== 'function'
    ) {
      throw new ContractError('notification-cancel-button', 'Cancel button must support DOM attributes.');
    }
    if (typeof onCancel !== 'function') {
      throw new ContractError('notification-cancel-handler', 'Cancel handler must be a function.');
    }

    cancelButton.disabled = true;
    cancelButton.setAttribute('aria-disabled', 'true');

    try {
      await onCancel();
      return true;
    } catch (error) {
      cancelButton.disabled = false;
      cancelButton.removeAttribute('aria-disabled');
      this.error(`Cancel failed: ${sayFailure(error)}`, {
        category: 'default',
        ...failureDetails(error),
      });
      return false;
    }
  }

  /**
   * Show a notification
   * @param {Object} options - Notification options
   * @returns {string} Notification ID for updates/dismissal
   */
  show(options) {
    assertNotificationOptions(options, { partial: true });
    options = withDetailsPointer(options);
    if (!this.initialized) this._init();

    const id = options.id ?? this._generateId();
    const existingNotif = this.notifications.get(id);

    // Update existing notification
    if (existingNotif) {
      this._updateNotification(id, options);
      return id;
    }
    assertNewNotificationOptions(options);
    const said = this._saidAlready(options);
    if (said !== null) return said;

    // Room is made when a card comes on screen (`_reveal`), not when it is
    // published: work in progress is held back (NOTICE_AFTER_MS) and most of
    // it ends unseen, so it must not retire a card the person is reading.

    // Create new notification
    const { element: el, card } = this._createNotificationElement(id, options);
    this.container.appendChild(el);

    // Store reference
    const storedOptions = {
      ...options,
      type: options.type ?? NotificationType.INFO,
      category: options.category ?? 'default',
      dismissible: options.dismissible ?? true
    };
    const notification = {
      element: el,
      card,
      options: storedOptions,
      startTime: performance.now(),
      dismissTimer: null,
      // How long the card stays (`_scheduleDismiss`), and whether it is folded beside an open dialog (`_foldCards`).
      lifetime: 0,
      folded: false,
      // Work in progress is held back until it has run NOTICE_AFTER_MS.
      revealTimer: null
    };
    this.notifications.set(id, notification);

    if (ACTIVE_NOTIFICATION_TYPES.has(storedOptions.type)) {
      el.hidden = true;
      notification.revealTimer = setTimeout(() => {
        notification.revealTimer = null;
        if (this.notifications.get(id) === notification) this._reveal(notification);
      }, NOTICE_AFTER_MS);
    } else {
      this._reveal(notification);
    }

    // Active work owns its own lifecycle; everything else lives as `_lifetime`
    // says. `_scheduleDismiss` treats 0 as "stays until dismissed".
    if (!ACTIVE_NOTIFICATION_TYPES.has(storedOptions.type)) {
      this._scheduleDismiss(id, notification, this._lifetime(storedOptions.type, options));
    }

    return id;
  }

  /**
   * The card on screen that says this error in the same words, or null. An
   * error stays until dismissed, so one that comes again and again (a pull
   * every few minutes with GitHub out of reach) keeps its one card, and one
   * that had retired to the earlier messages comes back from there. One with
   * something to press is a card of its own: its press is for its own work.
   *
   * @private
   * @param {object} options
   * @returns {string|null}
   */
  _saidAlready(options) {
    const offers = each => (each.action ?? null) !== null || (each.secondaryAction ?? null) !== null;
    if (options.type !== NotificationType.ERROR || options.id !== undefined || offers(options)) return null;
    const words = ({ title, message, details }) => JSON.stringify([title || null, message ?? null, details || null]);
    const same = each => each.type === NotificationType.ERROR && !offers(each) && words(each) === words(options);
    for (const [id, notification] of this.notifications) if (same(notification.options)) return id;
    const kept = this.overflowMessages.filter(record => !same(record));
    if (kept.length < this.overflowMessages.length) {
      this.overflowMessages = kept;
      this._renderOverflow();
    }
    return null;
  }

  /**
   * How many cards fit on screen now: `maxNotifications`, or `PHONE_CARDS` on
   * the phone layout and on a screen as short as a phone's on its side, asked
   * of the window when a card is placed
   * (`utils/media-query.js`: a kept list would say the width that was until
   * the browser's next rendering update).
   * @private
   */
  _cardsOnScreen() {
    const view = this.container?.ownerDocument?.defaultView ?? null;
    const small = typeof view?.matchMedia === 'function'
      && (mediaMatches(view, PHONE_LAYOUT_QUERY) || mediaMatches(view, SHORT_SCREEN_QUERY));
    return small ? Math.min(PHONE_CARDS, this.maxNotifications) : this.maxNotifications;
  }

  /**
   * Put a card on screen, with its enter animation, first making room for it
   * under the cap (`_cardsOnScreen` cards): the oldest settled
   * card on screen retires to the earlier messages; if every card on screen
   * is work in progress, the cap is exceeded for now rather than orphan the
   * work's id. Only cards on screen count: a held-back card of work in
   * progress (NOTICE_AFTER_MS) would take the place of the card a person was
   * reading, a best-guess notice with its Show, for a field read that ends
   * before it is seen.
   * @private
   */
  _reveal(notification) {
    if (notification.revealTimer !== null) {
      clearTimeout(notification.revealTimer);
      notification.revealTimer = null;
    }
    this._evictNonActiveUntil(this._cardsOnScreen() - 1, notification);
    const el = notification.element;
    el.hidden = false;
    // Shown, it has a width: what its title and line fit is chosen before it is drawn.
    notification.card?.fit();
    this._besideDialog?.refresh();
    requestAnimationFrame(() => {
      if (this.notifications.get(el.id) === notification) {
        el.classList.add('notification-enter');
      }
    });
  }

  /**
   * Show a held-back card now: its publisher has already waited
   * NOTICE_AFTER_MS for its work (a job that publishes its card only then:
   * `jobs/cancellable-job.js`).
   *
   * @param {string} id
   */
  reveal(id) {
    requireNonEmptyString(id, 'Notification id');
    const notification = this.notifications.get(id);
    if (notification !== undefined && notification.element.hidden) this._reveal(notification);
  }

  /**
   * How long a settled card stays, decided here for every publisher: until
   * dismissed when it is an error (it names something the person has to do)
   * or has Details (they are read on demand), whatever duration its
   * publisher named, since a card that went cannot be opened again (developer
   * doc 35, the notification cards); else that duration, else its type's.
   *
   * @param {string} type
   * @param {object} options
   * @returns {number} milliseconds, or 0 for "stays until dismissed"
   */
  _lifetime(type, options) {
    if (type === NotificationType.ERROR || hasDetails(options)) return 0;
    return options.duration ?? this._defaultDuration(type);
  }

  /**
   * The published lifetime of one notification type.
   *
   * @param {string} type
   * @returns {number} milliseconds, or 0 for "stays until dismissed"
   */
  _defaultDuration(type) {
    const duration = DEFAULT_DURATIONS_MS[type];
    if (duration === undefined) {
      throw new ContractError('notification-no-default-duration',
        `Notification type "${type}" declares no default duration.`
      );
    }
    return duration;
  }

  /**
   * Update an existing notification
   */
  _updateNotification(id, options) {
    requireNonEmptyString(id, 'Notification id');
    assertNotificationOptions(options, { partial: true });
    options = withDetailsPointer(options);
    const notif = this.notifications.get(id);
    if (!notif) {
      if (this._dismissed.has(id)) return null;
      throw Object.assign(new RangeError(`Notification "${id}" does not exist.`), { code: 'notification-missing' });
    }
    if (Object.hasOwn(options, 'id') && options.id !== id) {
      throw new ContractError('notification-update-id', 'Notification update id must equal its owner id.');
    }

    const currentType = notif.options.type;
    const nextType = options.type ?? currentType;
    const typeChanged = nextType !== currentType;
    const active = ACTIVE_NOTIFICATION_TYPES.has(nextType);
    if (
      typeChanged &&
      !(
        ACTIVE_NOTIFICATION_TYPES.has(currentType) &&
        (active || Object.hasOwn(JOB_ENDS, nextType))
      )
    ) {
      throw Object.assign(new Error(
        `Notification type cannot transition from "${currentType}" to "${nextType}".`
      ), { code: 'notification-transition' });
    }
    if (
      (
        JOB_PARTS.some(part => part !== 'notes' && Object.hasOwn(options, part)) ||
        (
          Object.hasOwn(options, 'onCancel') &&
          options.onCancel !== null
        )
      ) &&
      !active
    ) {
      throw new ContractError('notification-parts-type',
        'The parts of a job, and its cancellation, require an active notification type.'
      );
    }
    if (active && (Object.hasOwn(options, 'message') || Object.hasOwn(options, 'line'))) {
      throw new ContractError('notification-working-message', 'A notification of work in progress says its parts (step, share, rate, …), not a message.');
    }
    for (const key of ['action', 'secondaryAction', 'dismissible', 'onCancel']) {
      if (
        Object.hasOwn(options, key) &&
        options[key] !== notif.options[key]
      ) {
        throw new ContractError('notification-update-owner',
          `Notification updates cannot replace the "${key}" owner.`
        );
      }
    }

    const { element, card } = notif;
    const ends = typeChanged && !active;
    this._keepHeight(element);

    // Work that ends before its card was shown: success (unless announced)
    // and a cancellation end it without a card; a failure is shown now.
    if (element.hidden && ends && nextType !== NotificationType.ERROR && options.announce !== true) {
      notif.options = { ...notif.options, type: nextType };
      this.dismiss(id);
      return;
    }

    if (
      Object.hasOwn(options, 'category') &&
      options.category !== notif.options.category
    ) {
      const iconElement = element.querySelector('.notification-icon');
      if (iconElement === null) {
        throw Object.assign(new Error(`Notification "${id}" has no icon element.`), { code: 'notification-icon-element' });
      }
      iconElement.replaceChildren(createShape(CategoryIcons[options.category]));
    }
    if (options.reason !== undefined) element.dataset.reason = options.reason;

    const nextOptions = { ...notif.options, ...options };
    delete nextOptions.announce;
    if (card === null) this._writeNotice(element, options);
    else {
      if (options.title !== undefined || options.shortTitle !== undefined) {
        // A new title without a short one of its own has none.
        if (options.title !== undefined && options.shortTitle === undefined) delete nextOptions.shortTitle;
        card.name({ title: nextOptions.title, shortTitle: nextOptions.shortTitle ?? null });
      }
      card.write(jobPartsOf(options));
    }

    // Update type (e.g., loading -> success)
    if (typeChanged) {
      element.className = `notification notification-job notification-${nextType} notification-enter`;
      element.dataset.type = nextType;
    }
    if (ends) {
      nextOptions.line = options.line ?? endedLine(JOB_ENDS[nextType], performance.now() - notif.startTime);
      card.end({
        state: JOB_ENDS[nextType],
        line: nextOptions.line,
        message: options.message ?? null,
        brief: options.brief ?? null,
        details: options.details ?? ''
      });

      // Replace Cancel with a standard dismiss button: a settled card is always dismissible.
      element.querySelector('[data-role="cancel"]')?.remove();
      const dismissBtn = document.createElement('button');
      dismissBtn.className = 'notification-dismiss';
      dismissBtn.dataset.role = 'dismiss';
      dismissBtn.setAttribute('aria-label', 'Dismiss');
      dismissBtn.textContent = '×';
      dismissBtn.addEventListener('click', () => this.dismiss(id));
      element.appendChild(dismissBtn);

      for (const part of [...JOB_PARTS, 'onCancel']) delete nextOptions[part];
      nextOptions.dismissible = true;
    }
    notif.options = nextOptions;
    if (ends && element.hidden) this._reveal(notif);

    // Auto-dismiss on the same rule `show()` applies, so a failure reported
    // by completing a loading notification lives exactly as long as one
    // reported directly.
    if (ends) this._scheduleDismiss(id, notif, this._lifetime(nextType, options));
    else if (!active && (Object.hasOwn(options, 'duration') || Object.hasOwn(options, 'details'))) {
      this._scheduleDismiss(id, notif, this._lifetime(nextType, nextOptions));
    }
    if (ends) this._evictNonActiveUntil(this._cardsOnScreen());
    // What it says now, or that it waits for the person, may give it another place.
    if (!element.hidden) this._besideDialog?.refresh();
  }

  /**
   * Write what an update of a notice (a card of words, not a job's) names:
   * its title, its message and the Details folded under it.
   * @private
   */
  _writeNotice(element, { title, message, details }) {
    const content = element.querySelector('.notification-content');
    const written = (className, text, place) => {
      let part = element.querySelector(`.${className}`);
      if (part === null) {
        part = document.createElement('div');
        part.className = className;
        place(part);
      }
      part.textContent = text;
    };
    if (message !== undefined) written('notification-message', message, part => appendAboveButtons(content, part));
    if (title !== undefined) written('notification-title', title, part => content.prepend(part));
    if (details === undefined) return;
    const shown = element.querySelector('.notification-details');
    const text = shown?.querySelector('.notification-details-text') ?? null;
    if (details !== '' && text !== null) {
      // The same fold, its text changed: opened, it stays open, and a press
      // on its summary keeps its click (`ui/core/press-hold.js`).
      writeText(text, details);
      return;
    }
    shown?.remove();
    if (details === '') return;
    const said = content.querySelector('.notification-message');
    if (said === null) appendAboveButtons(content, detailsElement(details));
    else said.after(detailsElement(details));
  }

  /**
   * Whether a person is reading what a card holds behind a click: a job's
   * (i) open, or a notice's Details open. Its timer waits while they are
   * (`_scheduleDismiss`), and the cap passes it by (`_evictNonActiveUntil`):
   * a card taken away then cannot be opened again.
   * @private
   */
  _beingRead(notification) {
    const details = /** @type {HTMLDetailsElement|null} */ (notification.element.querySelector('.notification-details'));
    return notification.card?.isOpen() === true || details?.open === true;
  }

  /**
   * Whether a card's time waits: it is folded beside an open dialog, it is
   * being read (`_beingRead`), or the pointer is over the stack's area or the keyboard focus is in it. A card
   * leaving then would take the click aimed at it to the plot behind, or the
   * focus with it.
   * @private
   */
  _held(notification) {
    if (notification.folded || this._beingRead(notification)) return true;
    if (this._pointerOverStack) return true;
    const focused = this.container?.ownerDocument?.activeElement ?? null;
    // Of a button pressed with the pointer the focus is left behind (WebKit gives it none): the pointer alone says where the person is.
    return focused !== null && this.container.contains(focused) && focused.matches(':focus-visible');
  }

  /**
   * Retire the oldest settled cards on screen, other than `except` (the card
   * coming on screen) and one being read (`_beingRead`), until at most
   * `maximumSize` others are on screen. A card held back, or folded beside an
   * open dialog, is not on screen and takes no place. `turns`: their ids in
   * the order they retire (the oldest first).
   */
  _evictNonActiveUntil(maximumSize, except = null, turns = [...this.notifications.keys()]) {
    if (!Number.isSafeInteger(maximumSize) || maximumSize < 0) {
      throw Object.assign(new RangeError(
        'Notification capacity target must be a non-negative safe integer.'
      ), { code: 'notification-capacity' });
    }
    const onScreen = () => [...this.notifications.values()]
      .filter(notification => notification !== except && !notification.element.hidden && !notification.folded);
    for (let shown = onScreen(); shown.length > maximumSize; shown = onScreen()) {
      let candidateId = null;
      for (const id of turns) {
        const notification = this.notifications.get(id);
        if (
          notification !== undefined &&
          notification !== except &&
          !notification.element.hidden &&
          !notification.folded &&
          !ACTIVE_NOTIFICATION_TYPES.has(notification.options.type) &&
          !this._beingRead(notification)
        ) {
          candidateId = id;
          break;
        }
      }
      if (candidateId === null) return;
      const candidate = this.notifications.get(candidateId);
      const { options } = candidate;
      // What the card offered goes with it (its Show, its Retry): no follow-up
      // is lost to the cap. Its owner dismissing it later withdraws it
      // (`dismiss`), as it would the card.
      this.overflowMessages.push({
        id: candidateId,
        type: options.type,
        title: typeof options.title === 'string' ? options.title : null,
        message: options.message ?? options.line ?? null,
        details: options.details ?? '',
        action: options.action ?? null,
        secondaryAction: options.secondaryAction ?? null,
        // Its place is taken for a while only (`_bringBack`).
        card: except !== null && !this._staysUntilDismissed(except) && this._staysUntilDismissed(candidate) ? options : null,
      });
      this.dismiss(candidateId);
      // The control sits under the stack, so it appearing or its open list
      // growing lifts every card: it waits while the pointer is over the
      // stack (`_holdStackUnderPointer`).
      if (this._pointerOverStack) this._overflowWaiting = true;
      else this._renderOverflow();
    }
  }

  /**
   * The control under the card stack, made when it is first needed: the line
   * (its button, and Clear) and the list the button opens.
   */
  _overflowLine() {
    if (this._overflowElement === null) {
      const wrapper = document.createElement('div');
      wrapper.className = 'notification-overflow';
      const bar = document.createElement('div');
      bar.className = 'notification-overflow-bar';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'btn btn-compact notification-overflow-toggle';
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'btn btn-compact notification-overflow-clear';
      clear.textContent = 'Clear';
      const list = document.createElement('div');
      list.className = 'notification-overflow-list';
      list.setAttribute('role', 'list');
      bar.append(toggle, clear);
      wrapper.append(bar, list);
      toggle.addEventListener('click', () => {
        // The stack opens or folds: the width the pointer held (`_holdStackUnderPointer`) was the other one's.
        this.container.style.inlineSize = '';
        // Over a dialog the line opens the cards it folded too, over the dialog.
        if (this._besideDialog?.toggle()) return;
        this._overflowExpanded = !this._overflowExpanded;
        this._renderOverflow();
      });
      clear.addEventListener('click', () => {
        this.overflowMessages = [];
        this._overflowListed = 0;
        this._renderOverflow();
        this._besideDialog?.refresh();
      });
      // The stack is column-reversed: the first child sits at the bottom,
      // under the oldest card, where the retired messages came from.
      this.container.prepend(wrapper);
      this._overflowElement = wrapper;
      this._overflowParts = { toggle, clear, list };
    }
    return { element: this._overflowElement, toggle: this._overflowParts.toggle };
  }

  /**
   * Draw the control under the card stack: the messages retired early to make
   * room, the cards folded beside an open dialog, and the list of the retired
   * ones it opens.
   *
   * @param {number} [room] - The width its words may take beside a dialog
   */
  _renderOverflow(room = Infinity) {
    if (!this.initialized || this.container === null) return;
    this._overflowWaiting = false;
    const count = this.overflowMessages.length;
    if (count === 0 && this._foldedCount === 0 && this.container.dataset?.besideDialog === undefined) {
      this._overflowElement?.remove();
      this._overflowElement = null;
      this._overflowParts = null;
      this._overflowExpanded = false;
      this._overflowListed = 0;
      return;
    }
    this._overflowLine();
    const { toggle, clear, list } = this._overflowParts;
    this._writeOverflowWords(toggle, room);
    toggle.setAttribute('aria-expanded', this._overflowExpanded ? 'true' : 'false');
    // Clear empties the list of retired messages, never the cards a dialog folds.
    clear.hidden = this._foldedCount > 0 || count === 0;
    list.hidden = !this._overflowExpanded || count === 0;
    if (!this._overflowExpanded) {
      list.replaceChildren();
      this._overflowListed = 0;
      return;
    }
    // The open list is the log of a whole session: a message retired while
    // it is open adds its own row (newest first, at the top), instead of the
    // list being rebuilt from every message so far.
    const listed = this._overflowListed ?? 0;
    const fresh = listed > 0 && listed <= count && list.childElementCount === listed;
    const fragment = document.createDocumentFragment();
    // Newest first, like the cards above.
    for (let index = count - 1; index >= (fresh ? listed : 0); index--) {
      const record = this.overflowMessages[index];
      const item = document.createElement('div');
      item.className = `notification-overflow-item notification-${record.type}`;
      item.setAttribute('role', 'listitem');
      if (record.title) {
        const title = document.createElement('div');
        title.className = 'notification-title';
        title.textContent = record.title;
        item.append(title);
      }
      if (record.message) {
        const message = document.createElement('div');
        message.className = 'notification-message';
        message.textContent = record.message;
        item.append(message);
      }
      // A failure's own words stay behind the same fold as on its card.
      if (record.details !== '') item.append(detailsElement(record.details));
      const followUps = this._overflowFollowUps(record);
      if (followUps !== null) item.append(followUps);
      fragment.append(item);
    }
    if (fresh) list.prepend(fragment);
    else list.replaceChildren(fragment);
    this._overflowListed = count;
  }

  /**
   * What the control says: how many messages it stands for, and how many of
   * the cards folded in it wait for the person. In a narrow room it says the
   * same shorter, the longest of its forms that keeps to one line there.
   */
  _writeOverflowWords(toggle, room) {
    const count = this.overflowMessages.length + this._foldedCount;
    const noun = countNoun(count, 'message');
    const forms = [
      `${this._overflowExpanded ? 'Hide' : 'Show'} ${count} earlier ${noun}${this._foldedWaits}`,
      `${count} ${noun}${this._foldedWaits}`,
      `${count}${this._foldedWaits}`,
    ];
    const line = this._overflowElement;
    for (const form of forms) {
      writeText(toggle, form);
      if (room === Infinity) return;
      if (line.getBoundingClientRect().width <= room && line.scrollWidth <= line.clientWidth) return;
    }
  }

  /**
   * The buttons of a retired card's follow-ups in its row of the earlier
   * messages, or null when it offered none (or they were taken or
   * withdrawn). Taking one settles it, as on the card.
   */
  _overflowFollowUps(record) {
    record.followUps = null;
    if (record.action === null) return null;
    const actions = document.createElement('div');
    actions.className = 'notification-actions';
    for (const [follow, className] of [
      [record.action, 'notification-action'],
      [record.secondaryAction, 'notification-secondary-action'],
    ]) {
      if (follow === null) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn btn-compact ${className}`;
      button.textContent = follow.label;
      button.addEventListener('click', () => {
        this._withdrawOverflowFollowUps(record);
        follow.run();
      });
      actions.append(button);
    }
    record.followUps = actions;
    return actions;
  }

  /** A retired card's follow-ups go, and it does not come back: one was taken, or its owner dismissed it. */
  _withdrawOverflowFollowUps(record) {
    record.card = null;
    record.action = null;
    record.secondaryAction = null;
    record.followUps?.remove();
    record.followUps = null;
  }

  /**
   * Own the sole auto-dismiss timer for one notification generation.
   */
  _scheduleDismiss(id, notification, duration) {
    requireFiniteRange(
      duration,
      'Notification duration',
      0,
      MAX_TIMER_DELAY_MS
    );
    if (notification.dismissTimer !== null) {
      clearTimeout(notification.dismissTimer);
      notification.dismissTimer = null;
    }
    notification.lifetime = duration;
    if (duration === 0) return;
    notification.dismissTimer = setTimeout(() => {
      notification.dismissTimer = null;
      if (this.notifications.get(id) !== notification) return;
      // Held (folded, read, or under the pointer or the focus): it waits as long again.
      if (this._held(notification)) this._scheduleDismiss(id, notification, duration);
      else this.dismiss(id);
    }, duration);
  }

  /**
   * Return whether this exact notification generation is still published.
   * Async producers use this instead of coupling to the internal Map because
   * capacity pressure and manual dismissal may retire progress IDs at any time.
   */
  hasNotification(id) {
    requireNonEmptyString(id, 'Notification id');
    return this.notifications.has(id);
  }

  /**
   * The jobs under way, in the order they began (a save, a download, a
   * computation), each with its card's id and what the card says in one line
   * (`jobWords`). One too young for a card to be on screen is among them.
   *
   * @returns {Array<{id: string, words: string}>}
   */
  jobsUnderWay() {
    return [...this.notifications].filter(([, { options }]) => ACTIVE_NOTIFICATION_TYPES.has(options.type))
      .map(([id, { options }]) => ({ id, words: jobWords(options) }));
  }

  /**
   * Where the keyboard goes once no other card has it: to what had it before
   * it came to the cards. Where it came from nothing (a page just opened), or
   * that is gone, to the plot, the first stop of the page, never on to a card
   * that comes later.
   *
   * @returns {HTMLElement|null}
   * @private
   */
  _beforeTheCards() {
    const before = this._cameFrom;
    return before !== null && before.isConnected && !before.matches(':disabled') ? before : this.container.ownerDocument.getElementById('glcanvas');
  }

  /**
   * Dismiss a notification
   */
  dismiss(id) {
    requireNonEmptyString(id, 'Notification id');
    const notif = this.notifications.get(id);
    if (!notif) {
      // A card retired to the earlier messages: its owner's dismissal
      // withdraws what it offered (a Show for a dataset no longer open).
      for (const record of this.overflowMessages) {
        if (record.id === id) this._withdrawOverflowFollowUps(record);
      }
      return false;
    }

    const { element } = notif;
    if (notif.card?.isOpen() === true) closeInfoPopoversWithin(element);
    this.notifications.delete(id);
    this._dismissed.add(id);
    if (ACTIVE_NOTIFICATION_TYPES.has(notif.options.type)) this._givenUp.add(id);
    if (notif.dismissTimer !== null) {
      clearTimeout(notif.dismissTimer);
      notif.dismissTimer = null;
    }
    if (notif.revealTimer !== null) {
      clearTimeout(notif.revealTimer);
      notif.revealTimer = null;
    }
    // Before what the press asks for runs: a dialog it opens gives the focus back to where it finds it now.
    passFocusOn(element, { place: this.container, gone: '.notification-exit', otherwise: this._beforeTheCards() });

    // A card never shown, or folded beside a dialog, leaves at once.
    if (element.hidden || notif.folded) {
      element.remove();
      this._besideDialog?.refresh();
      return true;
    }

    // Trigger exit animation
    element.removeAttribute('id');
    element.classList.remove('notification-enter');
    element.classList.add('notification-exit');

    // Remove after animation
    setTimeout(() => this._retire(element), 300);
    return true;
  }

  /**
   * Dismiss all notifications
   */
  dismissAll() {
    // None that had made room comes back either (`_bringBack`).
    for (const record of this.overflowMessages) record.card = null;
    for (const id of this.notifications.keys()) {
      this.dismiss(id);
    }
  }

  // =========================================================================
  // Convenience methods for common notification types
  // =========================================================================

  /**
   * Show info notification
   */
  info(message, options = {}) {
    requireNonEmptyString(message, 'Info notification message');
    assertMethodOptions(options, 'info()', ['message', 'type']);
    return this.show({
      ...options,
      type: NotificationType.INFO,
      message
    });
  }

  /**
   * Show success notification
   */
  success(message, options = {}) {
    requireNonEmptyString(message, 'Success notification message');
    assertMethodOptions(options, 'success()', ['message', 'type']);
    return this.show({
      ...options,
      type: NotificationType.SUCCESS,
      message
    });
  }

  /**
   * Show error notification
   */
  error(message, options = {}) {
    return this._report(message, options, 'error()', ['message', 'type'], failure => this.show(failure));
  }

  /**
   * Publish a failure, which always shows: it is reported from a `catch`, so
   * a refusal thrown there would take the failure's place and reach whoever
   * catches next, with nothing said to the person. What a publisher asked
   * wrongly beside the message is told to the console, and the failure is
   * published without it.
   * @private
   * @template T
   * @param {string} message
   * @param {object} options
   * @param {string} methodName
   * @param {string[]} reservedKeys
   * @param {(failure: object) => T} publish
   * @returns {T}
   */
  _report(message, options, methodName, reservedKeys, publish) {
    try {
      requireNonEmptyString(message, 'Failure notification message');
      assertMethodOptions(options, methodName, reservedKeys);
      return publish({ ...options, type: NotificationType.ERROR, message });
    } catch (refusal) {
      console.error(`[NotificationCenter] ${methodName} was asked wrongly; the failure is shown without its options:`, refusal);
      const said = typeof message === 'string' && message !== ''
        ? { message }
        : { message: failureSentence(refusal), ...failureDetails(refusal) };
      return publish({ ...said, type: NotificationType.ERROR });
    }
  }

  /**
   * Show warning notification
   */
  warning(message, options = {}) {
    requireNonEmptyString(message, 'Warning notification message');
    assertMethodOptions(options, 'warning()', ['message', 'type']);
    return this.show({
      ...options,
      type: NotificationType.WARNING,
      message
    });
  }

  /**
   * Start a job's card, how far it is not known: `title` names the job
   * ("Save AnnData with this state") and stays its title to the end.
   *
   * @param {string} title
   * @param {Object} [options] - `shortTitle` (where the title holds a name that may be long), the job's parts
   *   (`JobParts`, `jobs/job-card.js`), `onCancel`, `category`
   * @returns {string}
   */
  loading(title, options = {}) {
    requireNonEmptyString(title, 'Loading notification title');
    assertMethodOptions(options, 'loading()', ['message', 'title', 'type']);
    return this.show({
      ...options,
      type: NotificationType.LOADING,
      title
    });
  }

  /**
   * Start a job's card with how far it has come (null: not known now)
   */
  progress(title, share = 0, options = {}) {
    requireNonEmptyString(title, 'Progress notification title');
    assertMethodOptions(
      options,
      'progress()',
      ['message', 'share', 'title', 'type']
    );
    return this.show({
      ...options,
      type: NotificationType.PROGRESS,
      title,
      share
    });
  }

  /**
   * How far a job has come now (null: not known), and its other parts that
   * changed (`JobParts`); a part left out keeps what it was.
   */
  updateProgress(id, share, parts = {}) {
    assertMethodOptions(
      parts,
      'updateProgress()',
      ['id', 'share', 'type']
    );
    this._updateNotification(id, {
      ...parts,
      share
    });
  }

  /**
   * A job finished: `message` is what came of it, in a sentence (behind its
   * card's (i), and told to a screen reader); `line` is the one line its
   * card says, `Done in <its time>` unless the publisher has a better one.
   */
  complete(id, message, options = {}) {
    requireNonEmptyString(message, 'Completion notification message');
    assertMethodOptions(
      options,
      'complete()',
      ['id', 'message', 'type']
    );
    this._updateNotification(id, {
      ...options,
      type: NotificationType.SUCCESS,
      message
    });
  }

  /**
   * A job failed: `message` says why, in a sentence, on the card's line when
   * it fits there and behind its (i); `brief` is the reason in the few words
   * a line has room for, `details` are the failure's own words.
   * A failure after the card has ended (something threw once the job had said
   * it was done) has a card of its own, under the job's title. A job whose
   * card its owner dismissed under way was given up: its failure is not said.
   * Returns the card it is said on, by which its owner takes it back once it
   * is answered (`dismiss`); null: it is not said.
   *
   * @returns {string|null}
   */
  fail(id, message, options = {}) {
    return this._report(message, options, 'fail()', ['id', 'message', 'type'], failure => {
      const job = this.notifications.get(id);
      if (job !== undefined && ACTIVE_NOTIFICATION_TYPES.has(job.options.type)) {
        this._updateNotification(id, failure);
        return id;
      }
      return this._givenUp.has(id) ? null : this.show({ title: job?.options.title ?? '', category: job?.options.category ?? 'default', ...failure });
    });
  }

  /**
   * The person canceled a job: its card says so for a moment and goes.
   * `message` adds what the cancel left as it was. A job stopped for any
   * other reason (a newer one took its place) has its card dismissed.
   */
  cancelled(id, message = null, options = {}) {
    if (message !== null) requireNonEmptyString(message, 'Cancellation notification message');
    assertMethodOptions(options, 'cancelled()', ['id', 'message', 'type']);
    this._updateNotification(id, {
      ...options,
      type: NotificationType.INFO,
      ...(message === null ? {} : { message })
    });
  }

}

applyMixin(NotificationCenter.prototype, downloadTrackingMethods);

// =========================================================================
// Singleton accessor
// =========================================================================

/**
 * Get the singleton NotificationCenter instance
 * @returns {NotificationCenter}
 */
export function getNotificationCenter() {
  if (!instance) {
    instance = new NotificationCenter();
  }
  return instance;
}

/**
 * Place the page's cards now, before anything publishes (`main.js`, as the
 * page starts): the live region a screen reader announces the cards from is
 * on the page before its first card, so the first is announced too.
 */
export function placeNoticeCards() {
  getNotificationCenter()._init();
}

// These cards show every notice of the page (`utils/notices.js`), from
// whichever layer publishes it: every public method of the center is one of
// the channel's (`NoticeCards`).
receiveNotices(getNotificationCenter);

// Export class for testing
export { NotificationCenter };
