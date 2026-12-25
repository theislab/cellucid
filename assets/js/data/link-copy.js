/**
 * A link whose host does not answer, opened from what this browser keeps.
 *
 * Every opening of a link asks its provider or host first which file it is
 * and which version it has now (`sources/registry.js` `open`). `askOrCopy`
 * is that question, for every caller: when it gets no answer, and this
 * browser keeps what the link opened last (`kept/link-copies.js`), the
 * dataset opens as that version, unchecked.
 *
 * **No answer** (`noAnswerOf`): this computer is offline, the host cannot
 * be reached, or a web page stands in the way (a network that asks to sign
 * in). So is silence: none of the requests answered for as long as a link's
 * first answer may take (`formats/io/link.js` `ResponseClock.timeoutMs`);
 * the question then goes on, and its answer is the check. Lost while this
 * computer is offline, it is not waited for: the copy asks anew the moment
 * the connection is back, and where there is no copy the question is asked
 * again as any is (`byte-source.js` `withRetries`). Anything the host
 * says (a 401, 403, 404, a 5xx, a refusal of other websites) is an answer,
 * and the opening fails with it as it does without a copy.
 *
 * **An unchecked dataset** (`UncheckedCopy`) reads what is kept and asks its
 * host for nothing until its version was confirmed there. Its files' access
 * (`sources/access.js`) is what holds that: a read of what is not kept asks
 * for its address, which first makes the check. The same version: the read
 * goes on, at the address the check answered. No answer: the read fails at
 * once, saying what is held: a part, nothing, or that the storage does not
 * say (asked then, never remembered from the opening). A read whose bytes
 * the storage may still have waits for both, and goes on with the first that
 * answers (`confirmation`). Another version: no byte of it is
 * read into the dataset shown, which stays as it is until the person opens
 * the new one. So a copy is never of two versions, and what is computed on
 * it, kept and saved is of the version it says.
 *
 * It is checked when the computer is online again, when a read needs the
 * host, and when the person asks. A check waits for its host as long as an
 * opening does. After that silence the question goes on, asked again ever
 * more rarely, and its answer is still the check; a person who asks, or the
 * connection back, has it asked anew at once.
 *
 * A file read with a sign-in opens from its copy only under that same
 * sign-in (`auth.connection()`): never after a sign-out, nor under another.
 */

import { DataSourceError, alsoSaid, hostFaultOf, resolveUrl } from './data-source.js';
import { canonicalJson, fileFields, keptAbout } from './anndata/transcode/kept-format.js';
import { matrixMarketSetIdentity } from './anndata/transcode/matrix-market.js';
import { keptStoreManifest } from './anndata/transcode/space.js';
import { CATALOG_FILENAME } from './input-formats.js';
import { keepLinkCopy, keptLinkCopy, listLinkCopies } from './kept/link-copies.js';
import { accessesOf, confirmSourceUnreadable, confirmSourceVersion, registerSourceAccess, releaseSourceAccessesOf, resolveSourceAccess } from './sources/access.js';
import { storeIdentityOf } from './sources/store-identity.js';
import { keptCopyOf } from './whole-download.js';
import { isUnanswered } from '../formats/io/byte-source.js';
import { realmHosts } from '../formats/io/hosts.js';
import { persistsAcrossVisits } from '../formats/io/identity.js';
import { publicLink } from '../formats/io/link-credentials.js';
import { ResponseClock } from '../formats/io/link.js';
import { abortReason, cancel, isCancellation, onAbort, throwIfAborted } from '../utils/abort.js';
import { createListenerSet } from '../utils/listener-set.js';

/** Refusals of a host nothing was heard from, by their rule (`sources/remote-file.js` `hostRefusal`, `link-source.js`). */
const UNHEARD = new Set(['host-unreachable', 'host-unreachable-or-no-cors', 'host-no-answer', 'link-host-silent']);
/** Refusals of a host that answered, but lets no page of another website read the answer. */
const UNREADABLE = new Set(['host-no-cors', 'host-file-no-cors']);
/** Refusals of a web page in place of what was asked for. */
const WEB_PAGES = new Set(['link-web-page', 'fetch-web-page']);
/** Network Authentication Required (RFC 6585): what a network that asks to sign in answers, never the host. */
const SIGN_IN_TO_NETWORK = 511;

/**
 * @typedef {'offline'|'silent'|'page'} NoAnswer - Why nothing was heard from a host: this computer is offline, the host
 *   did not answer, or a web page answered in its place
 */

/**
 * Why a failure is no answer of the host, or null when the host answered.
 *
 * @param {any} error
 * @returns {NoAnswer|null}
 */
export function noAnswerOf(error) {
  const fault = hostFaultOf(error);
  const status = fault?.status ?? error?.details?.status ?? error?.status ?? null;
  if (status === SIGN_IN_TO_NETWORK || WEB_PAGES.has(error?.code)) return 'page';
  if (status !== null || UNREADABLE.has(error?.code)) return null;
  if (fault === null && !UNHEARD.has(error?.code) && !isUnanswered(error) && !isUnanswered(error?.details?.cause)) return null;
  return unheardNow();
}

/** Why nothing is heard from a host asked. @returns {NoAnswer} */
const unheardNow = () => (realmHosts.online() ? 'silent' : 'offline');

/** Why nothing is heard from the hosts asked, or null while no answer is owed. @returns {NoAnswer|null} */
function whyUnheard() {
  // On the clock of `heardAt`, read before it: it is now while no answer is owed.
  const at = performance.now();
  return realmHosts.heardAt() >= at ? null : unheardNow();
}

/**
 * Whether nothing is heard from any host, while `work` is still under way,
 * for as long as a link's first answer may take (`ResponseClock.timeoutMs`),
 * or every request was lost because this computer is offline.
 *
 * @param {Promise<unknown>} work - Never rejects
 * @param {number} [since] - The silence before it (`performance.now()`) is not counted
 * @returns {Promise<boolean>} False once the work is done
 */
async function silentWhile(work, since = -Infinity) {
  const clock = new ResponseClock();
  let watch = null;
  const silent = new Promise(resolve => {
    watch = clock.watchSilence({ allowedMs: () => (realmHosts.lostOffline() ? 0 : clock.timeoutMs), heardAt: () => Math.max(since, realmHosts.heardAt()), onSilent: () => resolve(true) });
  });
  const found = await Promise.race([work.then(() => false), silent]);
  watch.stop();
  return found;
}

/** A copy named by its record is not in this browser any more. */
class CopyGone extends Error {
  constructor(name) {
    super(`This browser no longer keeps a copy of ${name}.`);
  }
}

/** Said where the storage gave no answer to whether a copy is kept (`utils/storage-wait.js`). */
export const COPY_UNREAD = 'This browser\'s storage gives no answer yet: a copy kept here can be looked for once it does. If that lasts, restart the browser.';

/**
 * @template T
 * @typedef {{answer: Promise<T>, going: AbortController}} Asking - A question under way, which `going` stops
 */

/**
 * The answer of a question asked of a host, or, when none comes, what this
 * browser keeps of the last one.
 *
 * @template T
 * @param {{ask: (signal: AbortSignal) => Promise<T>, unheard?: (answer: T) => boolean,
 *   copy: (request: {why: NoAnswer, asking: Asking<T>|null}) => Promise<T|null|undefined>}} question
 *   `unheard`: whether an answer is one its asker made without the host's; `copy`: opens the copy kept (null:
 *   none; undefined: the storage does not say), which owns the question from then on: `asking`, still under way (null: it ended)
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<{value: T, copy: boolean}>}
 */
export async function askOrCopy({ ask, copy, unheard = () => false }, { signal = null } = {}) {
  throwIfAborted(signal);
  const going = new AbortController();
  const letGo = onAbort(signal, () => going.abort(signal?.reason));
  const asking = ask(going.signal);
  const outcome = asking.then(value => ({ value, error: null }), error => ({ value: null, error }));
  /** Why no copy opened, for the person: null where none was ever kept. @type {string|null} */
  let without = null;
  const opened = async (why, still) => {
    without = null;
    try {
      const value = await copy({ why, asking: still });
      if (value) return value;
      if (value === undefined) without = COPY_UNREAD;
    } catch (error) {
      if (!(error instanceof CopyGone)) throw error;
      without = error.message;
    }
    return null;
  };
  try {
    if (await silentWhile(outcome)) {
      const why = unheardNow();
      const value = await opened(why, why === 'offline' ? null : { answer: asking, going });
      if (value !== null) {
        // The question is the copy's now, and outlives the opening.
        letGo();
        if (why === 'offline') cancel(going, 'superseded', 'This browser\'s copy opened instead.');
        return { value, copy: true };
      }
    }
    const { value, error } = await outcome;
    const why = error !== null ? noAnswerOf(error) : unheard(value) ? whyUnheard() : null;
    if (why !== null && !isCancellation(error)) {
      const kept = await opened(why, null);
      if (kept !== null) {
        cancel(going, 'superseded', 'This browser\'s copy opened instead.');
        return { value: kept, copy: true };
      }
    }
    // What the answer still asks for beside it stops with the opening (`signal`).
    if (error === null) return { value, copy: false };
    throw without === null ? error : alsoSaid(error, without);
  } catch (error) {
    // So do the requests beside the one that failed.
    cancel(going, 'released', 'What it was asked for could not be opened.', error);
    throw error;
  }
}

/**
 * @typedef {{going: AbortController, heard: Promise<void>, overdue: boolean}} Question - What a
 *   copy's host is asked: `going` stops it; `heard` settles with its answer or its failure, or once the host was silent
 *   for as long as a link's first answer may take (`overdue`)
 */

/**
 * A dataset opened from what this browser keeps of it, until its host was
 * asked for its version.
 */
export class UncheckedCopy {
  /**
   * @param {{name: string, host: string, checkedAt: number, why: NoAnswer, held?: () => Promise<boolean|undefined>,
   *   ask: (signal: AbortSignal) => Promise<Object>, compare: (answer: Object) => boolean|null, asking?: Asking<Object>|null,
   *   release?: (answer: Object) => void, onSame?: (answer: Object) => void}} copy
   *   `host`: the host or provider, as a person knows it; `checkedAt`: when it last said this version;
   *   `held`: whether anything of it is kept now, undefined where the storage does not say; `ask`: the question an
   *   opening asks, asked again; `compare`: whether its answer names the version held (null: it names none); `asking`:
   *   the question still under way; `release`: lets go of an answer; `onSame`: hears the answer that confirmed the version
   */
  constructor({ name, host, checkedAt, why, held = async () => true, ask, compare, asking = null, release = () => {}, onSame = () => {} }) {
    this.name = name;
    this.host = host;
    this.checkedAt = checkedAt;
    /** @type {'unchecked'|'same'|'changed'} */
    this.state = 'unchecked';
    /**
     * Why it is not checked: no answer, the host's refusal (`answer`), or an answer that names no version
     * (`unversioned`). @type {NoAnswer|'answer'|'unversioned'}
     */
    this.why = why;
    /** @type {Error|null} The host's refusal */
    this.refusal = null;
    /** @type {Object|null} The answer that confirmed the version */
    this.confirmed = null;
    this._held = held;
    this._ask = ask;
    this._compare = compare;
    this._release = release;
    this._onSame = onSame;
    this._closing = new AbortController();
    /** The question under way. @type {Question|null} */
    this._question = null;
    this._changes = createListenerSet('an unchecked copy');
    globalThis.addEventListener?.('online', () => void this.check(), { signal: this._closing.signal });
    // Its host was silent for that long already: the copy opened for it.
    if (asking !== null) this._settle(asking, null);
    // Back online since the question was lost: no event says it any more.
    else if (why === 'offline' && realmHosts.online()) void this.check();
  }

  /** Whether the host's answer is waited for: it was asked, and was not silent for longer than its first answer may take. */
  get checking() {
    return this._question !== null && !this._question.overdue;
  }

  /** Hear each change; answers what stops it. @param {() => void} listener */
  subscribe(listener) {
    return this._changes.add(listener);
  }

  /**
   * Ask the host for its version, once at a time: a question it has been
   * silent on for too long is asked anew. Never throws. Settles once the host
   * answered, or was silent for as long as its first answer may take.
   *
   * @returns {Promise<void>}
   */
  async check() {
    if (this._question?.overdue === true && this.state === 'unchecked') {
      cancel(this._question.going, 'superseded', 'The host is asked anew.');
      this._question = null;
    }
    await this._questionNow()?.heard;
  }

  /** The question under way, else one asked now; null once the version is known or the dataset was let go. @returns {Question|null} */
  _questionNow() {
    if (this._question !== null) return this._question;
    if (this.state !== 'unchecked' || this._closing.signal.aborted) return null;
    const going = new AbortController();
    // Its host may owe answers to others from before: a silence of its own is waited for.
    const since = performance.now();
    return this._settle({ answer: this._ask(going.signal), going }, since);
  }

  /**
   * @param {Asking<Object>} asking
   * @param {number|null} since - When it was asked (`performance.now()`); null: its host was silent for too long already
   * @returns {Question}
   */
  _settle({ answer: asking, going }, since) {
    const stop = onAbort(this._closing.signal, () => going.abort(this._closing.signal.reason));
    const ended = asking.then(answer => {
      const same = going.signal.aborted ? null : this._compare(answer);
      if (same !== true) this._release(answer);
      if (going.signal.aborted) return;
      if (same === null) this.why = whyUnheard() ?? 'unversioned';
      else this.state = same ? 'same' : 'changed';
      if (same !== true) return;
      this.confirmed = answer;
      this._onSame(answer);
    }, error => {
      if (isCancellation(error)) return;
      this.why = noAnswerOf(error) ?? 'answer';
      this.refusal = this.why === 'answer' ? error : null;
    }).finally(() => {
      stop();
      // One asked anew has another in its place.
      if (this._question !== question) return;
      this._question = null;
      if (!this._closing.signal.aborted) this._changes.notify();
    });
    /** @type {Question} */
    const question = { going, heard: Promise.resolve(), overdue: since === null };
    if (since !== null) {
      question.heard = silentWhile(ended, since).then(silent => {
        if (!silent || this._question !== question || this._closing.signal.aborted) return;
        question.overdue = true;
        this.why = unheardNow();
        this.refusal = null;
        // Lost offline: asked anew when the connection is back, not after this question's wait.
        if (this.why === 'offline') cancel(going, 'superseded', 'This computer is offline.');
        this._changes.notify();
      });
    }
    this._question = question;
    this._changes.notify();
    return question;
  }

  /**
   * The answer that confirmed the version, for a read of what is not kept:
   * asked for now when it was not yet. Fails with what the person is told,
   * without waiting longer for a silent host than for its first answer.
   *
   * @returns {Promise<Object>}
   */
  async allow() {
    // One question for every read: each asking its own would keep a slow host's answer from ever coming.
    await this._questionNow()?.heard;
    if (this._question?.overdue === true) this.why = unheardNow();
    const held = this.state === 'unchecked' ? await this._held() : true;
    // The host may have answered while the storage was asked.
    if (this.confirmed !== null) return this.confirmed;
    if (this.state === 'changed') throw this._anotherVersion();
    const [code, holds] = held === undefined ? ['link-copy-unread', "This browser's storage gives no answer yet to what it holds of"]
      : held ? ['link-copy-part', 'This browser holds only part of'] : ['link-copy-none', 'This browser holds no copy of'];
    throw new DataSourceError(`${holds} ${this.name}${this._whyNotTheRest()}`, code, 'link', { explained: true });
  }

  /**
   * `allow` for a read whose bytes may still come from this browser's storage:
   * resolves with the answer that confirms the version, however late the host
   * is asked again (`check`; no more often for this), and rejects only once
   * none can come (another version, the dataset let go).
   *
   * @returns {Promise<Object>}
   */
  confirmation() {
    const { signal } = this._closing;
    /** @type {Array<() => void>} */
    const stops = [];
    return new Promise((resolve, reject) => {
      const hear = () => {
        if (this.confirmed !== null) resolve(this.confirmed);
        else if (this.state === 'changed') reject(this._anotherVersion());
      };
      stops.push(this.subscribe(hear), onAbort(signal, () => reject(abortReason(signal))));
      this._questionNow();
      hear();
    }).finally(() => { for (const stop of stops) stop(); });
  }

  _anotherVersion() {
    return new DataSourceError(`${this.name} changed at ${this.host} since this browser kept it. Open the new version to read more of it.`,
      'link-copy-changed', 'link', { explained: true });
  }

  _whyNotTheRest() {
    switch (this.why) {
      case 'offline': return ', and this computer is offline.';
      case 'page': return `, and a web page answered in place of ${this.host}, as on a network that asks you to sign in.`;
      case 'answer': return `. ${this.refusal?.message ?? `${this.host} refused the rest.`}`;
      case 'unversioned': return `, and ${this.host} does not say which version it has now. Open it again to read it from there.`;
      default: return `, and ${this.host} does not answer.`;
    }
  }

  /** The dataset was let go: nothing is asked any more. */
  close() {
    if (this._closing.signal.aborted) return;
    cancel(this._closing, 'closed', 'The dataset opened from this browser\'s copy was closed.');
    if (this.confirmed !== null) this._release(this.confirmed);
  }
}

/** The copies open, by the access of each of their files. @type {Map<string, UncheckedCopy>} */
const copies = new Map();

/**
 * The access of one file, or store folder, of a copy: what is not kept is
 * read as the file `now(answer)` of the answer that confirmed the version.
 *
 * @param {UncheckedCopy} copy
 * @param {Object|null} kept - What its own access said of it (`plainAccess`)
 * @param {(answer: Object) => {url: string, access?: Object}} now
 */
export function copyAccess(copy, kept, now) {
  const own = () => now(/** @type {Object} */ (copy.confirmed)).access;
  const access = registerSourceAccess({
    provider: kept?.provider ?? 'link-copy',
    stale: kept?.stale ?? [],
    changed: kept?.changed ?? [],
    limited: kept?.limited ?? null,
    signedIn: kept?.signedIn === true,
    copy: true,
    target: async request => {
      const file = now(await (request.patient ? copy.confirmation() : copy.allow()));
      return file.access == null ? { url: file.url } : resolveSourceAccess(file.access.ref, request);
    },
    // What is kept is of the version the copy is, whatever its host says now.
    version: kept?.versioned === true ? { confirm: async () => copy.confirmed === null || confirmSourceVersion(own().ref) } : null,
    unreadable: typeof kept?.unreadable === 'string'
      ? { text: kept.unreadable, confirm: async () => copy.confirmed !== null && confirmSourceUnreadable(own().ref) }
      : null,
    released: () => {
      copies.delete(access.ref);
      copy.close();
    },
  });
  copies.set(access.ref, copy);
  return access;
}

/**
 * The copy a reader's source is of, or null for one its host was asked for.
 *
 * @param {Object|null} source
 * @returns {UncheckedCopy|null}
 */
export function uncheckedCopyOf(source) {
  for (const access of accessesOf(source)) {
    const copy = copies.get(access.ref);
    if (copy !== undefined) return copy;
  }
  return null;
}

/** What of a file's access is kept: what it says of the file, never how it is reached. */
function plainAccess(access) {
  if (access == null) return null;
  const { provider, stale, changed, unreadable, limited, versioned, signedIn } = access;
  return { provider, stale: [...stale], changed: [...changed], unreadable, limited, versioned, signedIn };
}

/** One remote file as it is kept: without its first bytes, its access and what in its address grants access. */
function plainFile(file) {
  const { head, answeredMs, access, mirrors, ...said } = file;
  return { ...said, url: publicLink(file.url), access: plainAccess(access) };
}

/** What a provider opened, as plain data. */
function plainOpening(opening) {
  const said = { title: opening.title, attribution: opening.attribution, ...(typeof opening.locator === 'string' ? { locator: opening.locator } : {}) };
  if (opening.catalog) return { ...said, catalog: { baseUrl: opening.catalog.baseUrl } };
  if (opening.file) return { ...said, file: { ...opening.file, resource: plainFile(opening.file.resource) } };
  if (opening.store) return { ...said, store: { ...opening.store, url: publicLink(opening.store.url), access: null } };
  return { ...said, files: { ...opening.files, files: new Map([...opening.files.files].map(([name, file]) => [name, plainFile(file)])) } };
}

/** Whether an opening is read with a sign-in, of one of `providers` when they are named (their ids). */
const readSignedIn = (opening, providers = null) => accessesOf(sourcesOfOpening(opening)).some(access => {
  const { signedIn, provider } = /** @type {any} */ (access);
  return signedIn === true && (providers === null || providers.includes(provider));
});

/** The writes under way of what links opened: an opening waits for none of them. @type {Set<Promise<void>>} */
const writesUnderWay = new Set();

/** `write` begun, and one of them until it ends. */
function underWay(write) {
  const written = write().finally(() => writesUnderWay.delete(written));
  writesUnderWay.add(written);
  return written;
}

/** Settles once what every link opened so far is on record: what is read or removed of it from then on is all of it. */
export async function linksOnRecord() {
  await Promise.allSettled(writesUnderWay);
}

/**
 * The files something is kept of that were read with a sign-in of one of
 * `providers` when a link last opened them, the openings of a moment ago
 * among them (`linksOnRecord`). One read with no sign-in since
 * (a public file, once signed out) is not one of them.
 *
 * @param {readonly string[]} providers - Their ids
 * @param {Object} [environment]
 * @returns {Promise<Map<string, Set<string>>>} By the address of each file (`KeptItem` `address`), the ids its dataset
 *   was shown under
 */
export async function filesReadSignedIn(providers, environment = globalThis) {
  await linksOnRecord();
  const files = new Map();
  /** The files whose last opening was read. */
  const seen = new Set();
  for (const { address, opening, dataset } of await listLinkCopies(environment)) {
    if (!seen.has(address)) {
      seen.add(address);
      if (readSignedIn(opening, providers)) files.set(address, new Set());
    }
    if (dataset !== null) files.get(address)?.add(dataset);
  }
  return files;
}

/** What an opening's dataset is filed under, its version included; null when it has none to be filed under (a dataset list). */
function identityOfOpening(opening) {
  if (opening.file) return opening.file.resource.identity;
  if (opening.store) return storeIdentityOf(opening.store);
  return opening.files ? matrixMarketSetIdentity(opening.files) : null;
}

/** The files of an opening and their accesses, as `releaseSourceAccessesOf` takes them. */
export function sourcesOfOpening(opening) {
  return { file: opening?.file?.resource ?? null, files: opening?.files?.files ?? null, access: opening?.store?.access ?? null };
}

/** Whether a file an opening may not download is here whole; undefined where the storage does not say. */
async function heldWhole(file, format) {
  const kept = await keptCopyOf(file, { format });
  return kept === undefined ? undefined : kept !== null;
}

/**
 * Whether anything of a kept opening is here to open it from. A file read
 * in parts may turn out to hold too few of them, which its first read says;
 * one its host serves only whole is there or not. Undefined where the storage
 * does not say.
 */
async function isHeld(opening, beside) {
  if (!beside) return false;
  if (opening.file?.transport === 'download') return heldWhole(opening.file.resource, opening.file.format?.format ?? null);
  if (opening.files) {
    const store = await keptStoreManifest(/** @type {Object} */ (matrixMarketSetIdentity(opening.files)));
    if (store && store.whole !== false) return true;
    const coded = [...opening.files.files.values()].filter(file => file.contentCoded === true);
    const held = await Promise.all(coded.map(file => heldWhole(file, null)));
    if (held.every(Boolean)) return true;
    return store === undefined || held.includes(undefined) ? undefined : false;
  }
  return true;
}

/** The kept opening, its files read through `copy`. */
function openingOfCopy(kept, copy) {
  const gated = (file, now) => Object.freeze({ ...file, access: copyAccess(copy, file.access, now) });
  if (kept.file) return { ...kept, file: { ...kept.file, resource: gated(kept.file.resource, answer => answer.file.resource) } };
  if (kept.store) return { ...kept, store: gated(kept.store, answer => answer.store) };
  return { ...kept, files: { ...kept.files, files: new Map([...kept.files.files].map(([name, file]) => [name, gated(file, answer => answer.files.files.get(name))])) } };
}

/**
 * @typedef {(said?: import('./anndata/transcode/kept-format.js').DatasetSaid & {dataset?: string}) => Promise<void>} Keep -
 *   Keeps what a link opened, once it did; `said`: what its reader says of the dataset, `opensAs` by its key
 *   (`sources/registry.js` `keyOf`), and `dataset`, the id it is shown under. Never throws
 */

/**
 * What a link opens: its provider's answer, or, when there is none, what
 * this browser keeps of the last one.
 *
 * @param {{provider: {id: string, label?: string, auth?: Object}, locator: string,
 *   ask: (signal: AbortSignal, onStep: ((text: string) => void)|null) => Promise<Object>}} link -
 *   `locator`: the link's own, with any access key it carries (`sources/registry.js` `formatLocator`);
 *   `ask`: asks its provider for the opening (`provider.open`)
 * @param {{signal?: AbortSignal|null, onStep?: ((text: string) => void)|null}} [options]
 * @returns {Promise<{opening: Object, keep: Keep}>}
 */
export async function openingOrCopy({ provider, locator, ask }, { signal = null, onStep = null } = {}) {
  const connectionNow = () => provider.auth?.connection() ?? null;
  /** @type {Awaited<ReturnType<typeof keptLinkCopy>>} The copy opened */
  let held = null;
  let over = false;
  const { value: opening, copy } = await askOrCopy({
    ask: asked => ask(asked, text => { if (!over) onStep?.(text); }),
    // A store folder's provider asks nobody for it, or goes on without the version it could not ask for.
    unheard: answer => Boolean(answer.store) && identityOfOpening(answer) === null,
    async copy({ why, asking }) {
      const kept = await keptLinkCopy(locator);
      if (!kept) return kept;
      if (kept.connection !== null && kept.connection !== connectionNow()) return null;
      const data = kept.opening.file ?? kept.opening.store ?? kept.opening.files ?? null;
      if (data === null) return kept.opening;
      const here = await isHeld(kept.opening, kept.beside);
      if (here === undefined) return undefined;
      if (!here) throw new CopyGone(data.title);
      held = kept;
      const version = canonicalJson(identityOfOpening(kept.opening));
      return openingOfCopy(kept.opening, new UncheckedCopy({
        name: data.title,
        host: provider.id === 'url' ? new URL((kept.opening.file?.resource ?? kept.opening.store).url).host : provider.label,
        checkedAt: kept.checkedAt,
        why,
        ask: again => ask(again, null),
        asking,
        compare: answer => {
          const now = identityOfOpening(answer);
          return persistsAcrossVisits(now) ? canonicalJson(now) === version : null;
        },
        release: answer => releaseSourceAccessesOf(sourcesOfOpening(answer)),
        onSame: answer => void underWay(() => keepOpening(answer, { provider, locator, connection: connectionNow(), about: kept.about })),
      }));
    },
  }, { signal });
  over = true;
  if (!copy) {
    const link = () => ({ provider, locator, connection: connectionNow() });
    // What is read with a sign-in is known to be from its first byte kept, however the opening ends (`filesReadSignedIn`).
    const known = readSignedIn(opening) ? underWay(() => keepOpening(opening, link())) : Promise.resolve();
    return { opening, keep: said => underWay(async () => { await known; await keepOpening(opening, { ...link(), said }); }) };
  }
  return {
    opening,
    async keep(said = {}) {
      // Of what its record says, an opening with no answer changes one thing: a dataset only listed is an opened one.
      if (held === null || held.about?.listing !== true || said.listing === true) return;
      await underWay(() => keepOpening(held.opening, { provider, locator, connection: connectionNow(), said, checkedAt: held.checkedAt }));
    },
  };
}

/**
 * Keep what a link opened: a dataset known by its version, or the folder of
 * a dataset list; `about` what its record says it is, or what `said` and the
 * opening say. What was read with a sign-in is kept while there is one
 * (`connection`, the page's now): once its person signed out, the page has
 * asked what may stay of their files, and nothing is added to it.
 */
async function keepOpening(opening, { provider, locator, connection, said = {}, about = null, checkedAt = Date.now() }) {
  // What was asked for, and the name its provider gave it.
  const locators = [locator, ...(typeof opening.locator === 'string' ? [`${provider.id}:${opening.locator}`] : [])];
  if (opening.catalog) {
    await keepLinkCopy({ locators, url: resolveUrl(opening.catalog.baseUrl, CATALOG_FILENAME), opening: plainOpening(opening) });
    return;
  }
  const identity = identityOfOpening(opening);
  const signedIn = readSignedIn(opening);
  if (!persistsAcrossVisits(identity) || (signedIn && connection === null)) return;
  const file = opening.file?.resource ?? opening.store ?? { name: opening.files?.rootName, url: [...opening.files?.files.values() ?? []][0]?.url };
  const title = said.title ?? (opening.file ?? opening.store ?? opening.files)?.title ?? null;
  const opensAs = said.opensAs == null ? null : (await fileFields({ kind: 'remote', key: said.opensAs })).address;
  await keepLinkCopy({
    locators,
    url: file.url,
    identity,
    about: about ?? keptAbout({ name: file.name ?? null, url: file.url ?? null, title, listing: said.listing === true, opensAs }),
    opening: plainOpening(opening),
    dataset: said.dataset ?? null,
    connection: signedIn ? connection : null,
    checkedAt,
  });
}
