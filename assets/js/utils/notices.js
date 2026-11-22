/**
 * The page's notices: what any part of the app tells the person in a card
 * (a load under way, a failure, a file saved). Every publisher, in every
 * layer, publishes here (`notices`); the interface's notice cards
 * (`app/notification-center.js`) receive them (`receiveNotices`) and decide
 * how each is shown. So the data layer, the renderer and the state tell the
 * person without importing the interface, and a notice shows exactly as the
 * cards show it.
 *
 * A notice reaches the cards at once, in the publisher's call: what a call
 * answers (a card's id, whether it is still published) is the cards' answer,
 * and a notice the cards refuse (an unknown option) throws in the call that
 * made it. A realm whose cards are not loaded (a worker, a Node test that
 * loads no cards) has nothing to show a notice: a publication there throws,
 * naming that, rather than being lost.
 *
 * @module utils/notices
 */

/**
 * The one rule for work in progress: a loading or progress card appears only
 * once its work has run this long (about the longest wait that still feels
 * like the flow of using the app), and work that ends before then ends
 * without a card at all, the change on screen being its answer. A card the
 * person never saw is not followed by a success card either, unless its
 * publisher says the outcome is news the person asked for and cannot see
 * otherwise (`complete(id, message, { announce: true })`: a file saved, a
 * field created, a session file restored, a dataset opened over another). A
 * failure is always shown. The cards hold work in progress back by it, and
 * every publisher that waits before it publishes progress waits the same
 * (`app/read-progress-notifications.js`, `app/jobs/cancellable-job.js`).
 */
export const NOTICE_AFTER_MS = 1000;

/**
 * What the cards answer to: the notification center's publishing methods
 * (`app/notification-center.js` documents each), every method of the
 * center a publisher may call. The center is checked against this type
 * where it registers (`receiveNotices`), and the channel is made from its
 * names (`PUBLISHING_METHODS`).
 *
 * @typedef {Object} NoticeCards
 * @property {(options: Object) => string} show
 * @property {(id: string) => void} reveal - Show a held-back card now: its publisher has already waited `NOTICE_AFTER_MS`
 * @property {(id: string) => boolean} hasNotification
 * @property {(id: string) => boolean} dismiss
 * @property {() => void} dismissAll
 * @property {(message: string, options?: Object) => string} info
 * @property {(message: string, options?: Object) => string} success
 * @property {(message: string, options?: Object) => string} error
 * @property {(message: string, options?: Object) => string} warning
 * @property {(message: string, options?: Object) => string} loading
 * @property {(message: string, progress?: number, options?: Object) => string} progress
 * @property {(id: string, progress: number, options?: Object) => void} updateProgress
 * @property {(id: string, message: string, options?: Object) => void} complete
 * @property {(id: string, message: string, options?: Object) => void} fail
 * @property {(name: string, category?: string) => string} startCalculation
 * @property {(id: string, message: string, duration?: number|null) => void} completeCalculation
 * @property {(id: string, message: string, options?: {details?: string}) => void} failCalculation
 * @property {(category: string, icon: string) => void} registerCategory
 * @property {(name: string, totalBytes?: number|null, options?: Object) => string} startDownload
 * @property {(id: string, loadedBytes: number, totalBytes?: number|null) => void} updateDownload
 * @property {(id: string, doing: string) => void} phaseDownload
 * @property {(id: string, message?: string|null) => void} completeDownload
 * @property {(id: string, message: string, options?: {details?: string}) => void} failDownload
 * @property {(id: string) => void} dismissDownload
 * @property {(id: string, progress: number, stage?: string|null) => void} updateBenchmark
 * @property {(pattern: string, pointCount: number) => string} startDataGeneration
 * @property {(id: string, duration: number) => void} completeDataGeneration
 * @property {() => string} startReport
 * @property {(id: string, copiedToClipboard?: boolean) => void} completeReport
 */

/**
 * The name of every publishing method, once: the keys of `NoticeCards`
 * exactly, which the type check holds (a name the type lacks, or a member
 * of the type left out, fails it). The channel is made from these names,
 * so it can lack none of them.
 *
 * @type {{readonly [Method in keyof NoticeCards]: true}}
 */
const PUBLISHING_METHODS = {
  show: true,
  reveal: true,
  hasNotification: true,
  dismiss: true,
  dismissAll: true,
  info: true,
  success: true,
  error: true,
  warning: true,
  loading: true,
  progress: true,
  updateProgress: true,
  complete: true,
  fail: true,
  startCalculation: true,
  completeCalculation: true,
  failCalculation: true,
  registerCategory: true,
  startDownload: true,
  updateDownload: true,
  phaseDownload: true,
  completeDownload: true,
  failDownload: true,
  dismissDownload: true,
  updateBenchmark: true,
  startDataGeneration: true,
  completeDataGeneration: true,
  startReport: true,
  completeReport: true,
};

/** @type {(() => NoticeCards)|null} The cards of this realm, once they receive. */
let cardsOf = null;

/**
 * The interface's cards receive every notice of this realm from now on:
 * `cards` answers the one center that shows them (made on its first notice).
 * One center shows a realm's notices; a second is refused.
 *
 * @param {() => NoticeCards} cards
 */
export function receiveNotices(cards) {
  if (typeof cards !== 'function') throw new TypeError('The notice cards are received through a function that answers them.');
  if (cardsOf !== null && cardsOf !== cards) throw new Error('The notices of this page already have their cards.');
  cardsOf = cards;
}

/** @returns {NoticeCards} */
function cards() {
  if (cardsOf === null) {
    throw new Error('No notice cards are loaded in this realm (app/notification-center.js), so a notice has nowhere to show.');
  }
  return cardsOf();
}

/**
 * The call of one publishing method: the cards' method of that name, given
 * every argument as the publisher gave it, answering what it answers.
 *
 * @param {keyof NoticeCards} method
 * @returns {(...args: unknown[]) => unknown}
 */
const forwarding = method => (...args) => /** @type {(...args: unknown[]) => unknown} */ (cards()[method])(...args);

/**
 * Where every part of the app publishes its notices. Each call is the
 * cards' method of the same name, and answers what it answers.
 *
 * @type {Readonly<NoticeCards>}
 */
export const notices = /** @type {Readonly<NoticeCards>} */ (Object.freeze(Object.fromEntries(
  /** @type {Array<keyof NoticeCards>} */ (Object.keys(PUBLISHING_METHODS)).map(method => [method, forwarding(method)]),
)));
