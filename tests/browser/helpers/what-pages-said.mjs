/**
 * What the pages of a test said: every notification they published, each
 * state it went through and when, the opening shown over the empty viewer,
 * and every console error and uncaught error of the page and its workers. A
 * failed test names them all (`nameWhatPagesSaid`, from `test.mjs`), beside
 * the startup phase, and a spec about what was said reads the same record
 * (`notificationsShown`, `notificationsMark`, `whenNotified`): it is the one
 * record of the notifications a page published. A spec that counts what stands
 * on screen begins with none there (`clearNotices`).
 *
 * A notice dismisses itself after seconds, and a test fails at its timeout:
 * what the page said when things went wrong is often gone from the screen,
 * and from the failure's screenshot, by the time the failure is reported. And
 * a count of what is on screen is not a count of what was said: a retrying
 * on-screen count goes green once a second card has gone. So each
 * notification is recorded as it appears and kept past its removal, and each
 * change of what it says (a progress card that completes or fails is one
 * element, updated in place) is recorded as a state of it.
 *
 * Recorded for every context from its first page on (`watchWhatPagesSay`):
 * the test's own and each one a spec opens (`test.mjs`). The record is the
 * document's: a navigation starts a new one.
 *
 * @module tests/browser/helpers/what-pages-said
 */

import { expect } from '@playwright/test';

import { addInitScriptOnce } from './init-scripts.mjs';

/** Where a document keeps its record of the notifications it published. */
const RECORD = '__cellucidNotificationsShown';

/** Each watched context's console errors and page errors, with how often each was said. */
const consoleRecords = new WeakMap();

/**
 * What a gang's last member says where the engine stopped the WebAssembly kernels' warm-up
 * (`assets/js/numerics/engine/member.js` `warmKernels`). The run goes on without it, so nothing else shows it.
 */
export const WARM_UP_FAILED = 'the WebAssembly kernels\' warm-up failed';

/** What the pages of the running test said of a warm-up that failed. @type {string[]} */
const failedWarmUps = [];

/** The test each context was last named for: a context the test fixture and the spec both hold is named once. */
const namedFor = new WeakMap();

/**
 * One state of a notification: its type (`data-type`), title, message and
 * the words of its content (title, message, details and the labels of its
 * buttons, white space folded; a job's card, its title, its line and what
 * its (i) says of it), whether it was held back (a
 * card of work in progress is hidden for its first second, `NOTICE_AFTER_MS`
 * in `notification-center.js`) and whether it offered Cancel.
 *
 * @typedef {{type: string, title: string, message: string, text: string, held: boolean, cancel: boolean}} NoticeState
 */

/**
 * A notification a page published: the id it was published with (a card
 * leaving gives its id up), when it appeared (the page's `performance.now()`),
 * each state it went through with when (`states`), its state now, and
 * whether it is gone from the page.
 *
 * @typedef {NoticeState & {id: string, at: number, gone: boolean, states: Array<NoticeState & {at: number}>}} Notice
 */

/**
 * Where a page's record stands: the document and how many notifications it
 * held. A read since a mark of another document (the page navigated) reads
 * the new document's whole record.
 *
 * @typedef {{document: number, count: number}} NoticeMark
 */

/**
 * Record what the pages of `context` say from now on. Once a context: a
 * context met twice (a spec's own, then as the test's) is recorded once.
 *
 * @param {import('@playwright/test').BrowserContext} context
 */
export async function watchWhatPagesSay(context) {
  if (consoleRecords.has(context)) return;
  /** @type {Map<string, {kind: string, text: string, times: number}>} */
  const said = new Map();
  consoleRecords.set(context, said);
  const note = (kind, text) => {
    const key = `${kind}\u0000${text}`;
    const entry = said.get(key);
    if (entry === undefined) said.set(key, { kind, text, times: 1 });
    else entry.times += 1;
  };
  context.on('console', message => {
    if (message.type() !== 'error') return;
    note('console error', message.text());
    if (message.text().includes(WARM_UP_FAILED)) failedWarmUps.push(message.text());
  });
  context.on('weberror', webError => {
    const error = webError.error();
    note('page error', error?.stack || error?.message || String(error));
  });
  await addInitScriptOnce(context, RECORD, recordNotifications, { per: 'document' });
}

/**
 * The page's side of the record, run once in each document before its own
 * scripts (`addInitScriptOnce`): it returns the record, `{document,
 * notices}`, which is kept on the document. A notification is an element of
 * class `notification`. Each is watched from the moment it is added, and a
 * state is recorded whenever what it says changes. When it leaves the page
 * its last state is taken, its observer is disconnected and the element is
 * let go: the record holds only what was said, never a node, so a test of
 * what the app keeps alive (a card's buttons hold their listeners, and those
 * the work they report on) sees only the app's. A card put back on the page
 * is watched again as the notice it was.
 */
function recordNotifications() {
  const words = element => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  // A job's card (`app/jobs/job-card.js`): its whole title, which the (i) is named by, what it told a screen
  // reader last (its outcome, once it ended), and the words it shows, its line and the facts behind its (i).
  const jobSays = element => {
    const title = element.querySelector('.job-card-head .info-btn').getAttribute('aria-label').replace('About this job: ', '');
    const told = words(element.querySelector('.job-card-said'));
    const parts = [...element.querySelectorAll('.job-card-line, .job-card-facts > *, .notification-content > button')].map(words);
    return { title, message: told.replace(`${title}: `, ''), text: [title, ...parts].filter(Boolean).join(' ') };
  };
  const stateOf = element => ({
    type: element.dataset.type ?? 'untyped',
    ...(element.classList.contains('notification-job') ? jobSays(element) : {
      title: words(element.querySelector('.notification-title')),
      message: words(element.querySelector('.notification-message')),
      text: words(element.querySelector('.notification-content') ?? element),
    }),
    held: element.hidden === true,
    cancel: element.querySelector('[data-role="cancel"]') !== null,
  });
  const notices = [];
  /** The notices on the page now: each element with its notice and the observer watching it. */
  const shown = new Map();
  /** Every element recorded, weakly: a card put back is the notice it was. */
  const noticeOf = new WeakMap();
  const capture = (notice, element) => {
    const state = stateOf(element);
    const last = notice.states.at(-1);
    if (last !== undefined && Object.keys(state).every(key => state[key] === last[key])) return;
    notice.states.push({ ...state, at: performance.now() });
  };
  const watch = element => {
    let notice = noticeOf.get(element);
    if (notice === undefined) {
      notice = { id: element.id, at: performance.now(), gone: false, states: [] };
      noticeOf.set(element, notice);
      notices.push(notice);
    }
    notice.gone = false;
    capture(notice, element);
    const observer = new MutationObserver(() => capture(notice, element));
    observer.observe(element, { attributes: true, characterData: true, childList: true, subtree: true });
    shown.set(element, { notice, observer });
  };
  const letGo = (element, { notice, observer }) => {
    observer.takeRecords();
    observer.disconnect();
    capture(notice, element);
    notice.gone = true;
    shown.delete(element);
  };
  new MutationObserver(records => {
    let removed = false;
    for (const record of records) {
      removed ||= record.removedNodes.length > 0;
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const added = node.classList.contains('notification') ? [node] : [...(node.querySelectorAll?.('.notification') ?? [])];
        for (const element of added) if (!shown.has(element)) watch(element);
      }
    }
    // Taken off the page, by itself or with what held it (a card moved within the page is still on it).
    if (removed) for (const [element, watched] of shown) if (!element.isConnected) letGo(element, watched);
  }).observe(document, { childList: true, subtree: true });
  return Object.freeze({ document: Math.random(), notices });
}

/**
 * Every notification `page` published, in the order they appeared, since
 * `since` (a `notificationsMark` of the same document; else all of the
 * document's).
 *
 * @param {import('@playwright/test').Page} page
 * @param {{since?: NoticeMark|null}} [options]
 * @returns {Promise<Notice[]>}
 */
export function notificationsShown(page, { since = null } = {}) {
  return page.evaluate(([name, since]) => {
    const record = document[name];
    if (record === undefined) throw new Error('This page\'s context records no notification: its test opens it through `helpers/test.mjs`.');
    const from = since !== null && since.document === record.document ? since.count : 0;
    // What a notice says now is its last state: each change is recorded as it is made.
    return record.notices.slice(from).map(({ id, at, gone, states }) => {
      const now = { ...states.at(-1) };
      delete now.at;
      return { ...now, id, at, gone, states: states.map(state => ({ ...state })) };
    });
  }, [RECORD, since]);
}

/**
 * Where `page`'s record stands now: a read since this mark reads only what
 * the page published after it.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<NoticeMark>}
 */
export function notificationsMark(page) {
  return page.evaluate(name => {
    const record = document[name];
    if (record === undefined) throw new Error('This page\'s context records no notification: its test opens it through `helpers/test.mjs`.');
    return { document: record.document, count: record.notices.length };
  }, RECORD);
}

/**
 * Resolves with the words of the first notification of `page` that said
 * something `pattern` matches, in any of its states, whenever it is
 * published; it waits as long as the test does.
 *
 * @param {import('@playwright/test').Page} page
 * @param {RegExp} pattern
 * @returns {Promise<string>}
 */
export async function whenNotified(page, pattern) {
  const found = await page.waitForFunction(({ name, source, flags }) => {
    const said = new RegExp(source, flags);
    for (const { states } of document[name]?.notices ?? []) {
      const state = states.find(each => said.test(each.text));
      if (state !== undefined) return state.text;
    }
    return null;
  }, { name: RECORD, source: pattern.source, flags: pattern.flags }, { timeout: 0 });
  return found.jsonValue();
}

/**
 * For a screenshot whose pixels a test reads (`locator.screenshot(WITHOUT_NOTICES)`):
 * notices stand over the plot, and one can come at any time (a storage slow
 * to answer says so), so what is under them is pictured without them.
 */
export const WITHOUT_NOTICES = Object.freeze({ style: '#notification-center { visibility: hidden !important; }' });

/**
 * Dismiss every notice of `page` and clear its earlier messages, so that a test
 * which counts what comes next counts nothing of before. An opening's own cards
 * stand for some seconds after it, and one that made room for another stays
 * listed until it is cleared. A page that is still opening may publish one more:
 * `waitForPageAtRest` first.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function clearNotices(page) {
  await page.evaluate(async () => {
    const { getNotificationCenter } = await import('/assets/js/app/notification-center.js');
    getNotificationCenter().dismissAll();
    /** @type {HTMLButtonElement|null} */ (document.querySelector('#notification-center .notification-overflow-clear'))?.click();
  });
  // A dismissed card fades out before it leaves, and its button is not a control anyone can use meanwhile.
  await expect(page.locator('#notification-center .notification')).toHaveCount(0);
  // Beside an open dialog the line of earlier messages stays in the page, hidden while it stands for none.
  await expect(page.locator('#notification-center .notification-overflow')).toBeHidden();
}

/** Forget the warm-ups that failed (at a test's start). */
export function forgetFailedWarmUps() {
  failedWarmUps.length = 0;
}

/** Fail a test whose pages said that the kernels' warm-up failed: a person's run goes on, and the engine's fault is not hidden. */
export function expectNoFailedWarmUp() {
  if (failedWarmUps.length === 0) return;
  throw Object.assign(new Error(`The run went on, but its page said: ${failedWarmUps.join('; ')}`), { code: 'kernels-warm-up-failed' });
}

/**
 * What a page shows and showed: each notification (its type, title and
 * message now, whether it is on screen, held back or gone, when it appeared,
 * and what it said before when that differed), and the opening over the
 * empty viewer while one is shown.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
async function pageSaid(page) {
  // A page of no document of the app's (the context's first blank page) has no record.
  const recorded = await page.evaluate(name => document[name] !== undefined, RECORD);
  const lines = (recorded ? await notificationsShown(page) : []).map(notice => {
    const where = notice.gone ? 'gone' : notice.held ? 'held back' : 'on screen';
    const said = ({ title, message }) => [title, message].filter(Boolean).join(' — ');
    const now = said(notice);
    const before = [...new Set(notice.states.map(said))].filter(words => words !== now && words !== '');
    const earlier = before.length === 0 ? '' : ` (before: ${before.join('; ')})`;
    return `notification (${notice.type}, ${where}, shown at ${Math.round(notice.at)} ms): ${now}${earlier}`;
  });
  const opening = await page.evaluate(() => {
    const words = element => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const overlay = document.querySelector('.opening-overlay');
    if (overlay === null || overlay.hidden) return null;
    const part = selector => words(overlay.querySelector(selector));
    return `opening over the viewer (${overlay.dataset.state ?? 'unknown'}): ${['.opening-title', '.opening-step', '.opening-detail'].map(part).filter(Boolean).join(' — ')}`;
  });
  return opening === null ? lines : [...lines, opening];
}

/**
 * Name, for a failed test, what the pages of `context` said: as
 * annotations, and on the test's output, which the failure's report shows.
 * Once a test: the test's own context is also one the spec's browser opened.
 *
 * @param {import('@playwright/test').BrowserContext} context
 * @param {import('@playwright/test').TestInfo} testInfo
 */
export async function nameWhatPagesSaid(context, testInfo) {
  if (namedFor.get(context) === testInfo) return;
  namedFor.set(context, testInfo);
  const lines = [];
  for (const page of context.pages()) {
    if (page.isClosed()) continue;
    const said = await pageSaid(page).catch(error => [`(what it showed could not be read: ${error.message})`]);
    for (const line of said) lines.push(`${page.url()}: ${line}`);
  }
  for (const { kind, text, times } of consoleRecords.get(context)?.values() ?? []) {
    lines.push(`${kind}${times > 1 ? ` (${times} times)` : ''}: ${text}`);
  }
  for (const description of lines) {
    testInfo.annotations.push({ type: 'said', description });
    console.log(`[said] ${testInfo.title} -> ${description}`);
  }
}
