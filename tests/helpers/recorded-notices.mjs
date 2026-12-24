/**
 * The notice cards of a Node test's realm, stood in for: a realm that runs
 * code which tells the person something must have cards, as the app's page
 * does, or each notice is refused (`utils/notices.js`). These cards have
 * every publishing method of the channel (made from its members, so none
 * is missing), record each notice as `[method, ...arguments]` in order, and
 * answer as the cards answer: a card's id, and no card shown
 * (`hasNotification` is false). For a test that needs what the real cards do
 * with a notice (held back, revealed, dismissed), stand in their document
 * instead (`tests/notices-contract.test.mjs`).
 *
 * One realm, one set of cards: they are installed on the first call, and
 * each call starts a new record. Use it in a file that does not load
 * `app/notification-center.js`.
 *
 * @module tests/helpers/recorded-notices
 */
import { notices, receiveNotices } from '../../assets/js/utils/notices.js';

/** @type {Array<[string, ...unknown[]]>} */
let said = [];
/** @type {Record<string, (...args: unknown[]) => unknown>} */
let answers = {};
let nextId = 1;

/** @param {string} method */
const answering = method => (...args) => {
  said.push([method, ...args]);
  if (Object.hasOwn(answers, method)) return answers[method](...args);
  if (method === 'hasNotification') return false;
  return `notice-${nextId++}`;
};
const cards = Object.fromEntries(Object.keys(notices).map(method => [method, answering(method)]));
const cardsOfThisRealm = () => cards;

/**
 * Receive this realm's notices from now on, into a new record.
 *
 * @param {Record<string, (...args: unknown[]) => unknown>} [cardsAnswer] Answers
 *   a method as the test says (a card that throws, say) instead of as above.
 * @returns {Array<[string, ...unknown[]]>} Every notice published in this realm from now on.
 */
export function recordNotices(cardsAnswer = {}) {
  receiveNotices(/** @type {any} */ (cardsOfThisRealm));
  said = [];
  answers = cardsAnswer;
  return said;
}

/**
 * Notice cards of their own, for an object that is handed its cards (an
 * analysis view's `_notifications`): every publishing method of the channel,
 * answering as the cards above answer and recording nothing, but for the
 * methods `overrides` gives. Work that runs as long as work in progress waits
 * to be shown (`NOTICE_AFTER_MS`) publishes its progress, so cards that lack a
 * method would fail a test only on a machine slow enough to reach it.
 *
 * @param {Record<string, (...args: any[]) => unknown>} [overrides]
 * @returns {Record<string, (...args: any[]) => unknown>}
 */
export function noticeCards(overrides = {}) {
  const own = Object.fromEntries(Object.keys(notices).map(method => [
    method, method === 'hasNotification' ? () => false : () => `notice-${nextId++}`,
  ]));
  return { ...own, ...overrides };
}
