/**
 * The link between a sign-in window and the page that opened it: how a page
 * of this site, opened in a window of its own to sign in, hands its answer
 * back. Both ends are here, so they cannot disagree.
 *
 * **Two routes, named by the caller.** No single route reaches every page
 * (measured in three engines: 39_decisions_cross_origin_isolation.md):
 *
 * - `channel`: a `BroadcastChannel` named by the link's nonce. It reaches
 *   every page that shares this site's storage with the window, which a page
 *   in its own tab does, whether or not either of them is cross-origin
 *   isolated. It does not reach a page embedded in another site's page: the
 *   browser gives that one storage of its own.
 * - `opener`: `postMessage` between the window and its `opener`. It reaches
 *   an embedded page, whose channel is cut off. It does not reach a
 *   cross-origin isolated page, nor a page whose window passed through a
 *   site that sets a `Cross-Origin-Opener-Policy`: the browser then gives the
 *   window no opener.
 *
 * The opening page listens on one route, the one its caller names, and says
 * why: so which route a sign-in takes never depends on which message arrived
 * first. The window speaks on every route its caller allows until the page's
 * first message fixes the one in use; a window may not know which kind of
 * page opened it.
 *
 * **The words.** The window says `hello`. The page sends requests, each
 * answered once (`request` → `answer`, paired by an id), and ends with
 * `close`, on which the window's caller closes it. Every message is
 * `{link: <nonce>, type, ...}`.
 *
 * **Who can speak.** The nonce is 128 random bits the opening page makes for
 * one window and hands it in its address. A channel is of this origin by
 * construction, and named by the nonce, so only the two ends are on it. On
 * the `opener` route every message is sent with this page's origin as its
 * target, never `*`, and is accepted only from this origin, carrying the
 * nonce, from the one window: the page takes the first window that speaks
 * and no other after it; the window takes its `opener` alone. After `close`
 * either end hears and says nothing, and the nonce is never used again.
 *
 * A window served over the channel gives up its `opener`: whatever script
 * runs in it afterwards has no handle to the page that opened it.
 *
 * **Say nothing in a turn that goes on to open a window.** A channel message
 * posted in such a turn can be lost (measured in one engine, for a page and
 * a window of one process: 39_decisions_cross_origin_isolation.md). A page
 * that ends one link and opens the window of the next in the same click
 * opens first, then ends the old link.
 *
 * @module data/sources/auth/window-link
 */

import { awaitWithSignal, cancelled } from '../../../utils/abort.js';
import { base64UrlOfBytes, randomBytes } from '../../../utils/byte-text.js';

/** The routes a link can take (module overview). */
export const LINK_ROUTES = Object.freeze(['channel', 'opener']);

/** A nonce: URL-safe text of at least 128 random bits. */
const NONCE = /^[A-Za-z0-9_-]{22,128}$/;

/** A fresh nonce for one window. */
export function createLinkNonce() {
  return base64UrlOfBytes(randomBytes(16));
}

/** Whether `value` has the shape of a link's nonce. */
export function isLinkNonce(value) {
  return typeof value === 'string' && NONCE.test(value);
}

/** The name of the channel of the link `nonce` names. */
export function linkChannelName(nonce) {
  return `cellucid-sign-in-window:${nonce}`;
}

function requireNonce(nonce) {
  if (!isLinkNonce(nonce)) throw Object.assign(new TypeError('A sign-in window\'s link is named by a nonce of at least 128 random bits.'), { code: 'sign-in-link-nonce' });
}

function requireRoute(route) {
  if (!LINK_ROUTES.includes(route)) throw Object.assign(new RangeError(`A sign-in window's link takes the route 'channel' or 'opener', not '${String(route)}'.`), { code: 'sign-in-link-route' });
}

const FROM_WINDOW = Object.freeze(['hello', 'answer']);
const FROM_PAGE = Object.freeze(['request', 'close']);
/** The kinds of message that pair a request with its answer, by an id. */
const NUMBERED = Object.freeze(['request', 'answer']);

/** A message of the link `nonce` names, of a kind (`types`) the other end may send. */
function isMessage(data, nonce, types) {
  if (data === null || typeof data !== 'object' || data.link !== nonce || !types.includes(data.type)) return false;
  return !NUMBERED.includes(data.type) || Number.isSafeInteger(data.id);
}

/**
 * The opening page's end of a link. Make it before the window is opened, so
 * the window's `hello` is never missed.
 *
 * @param {{win: Object, nonce: string, route: 'channel'|'opener'}} options
 *   `win`: the page's window; `route`: the one route this page listens on
 * @returns {{hello: Promise<void>, request: (ask: Object, options?: {signal?: AbortSignal|null}) => Promise<any>,
 *   close: () => void}}
 *   `hello` settles once the window has spoken; `request` asks the window
 *   and resolves with its one answer; `close` tells the window to close and
 *   ends the link: what still waited (`hello`, a request) is rejected as a
 *   cancellation
 */
export function pageEnd({ win, nonce, route }) {
  requireNonce(nonce);
  requireRoute(route);
  const origin = win.location.origin;
  let open = true;
  let greeted = false;
  /** The window, once it has spoken on the `opener` route. */
  let source = null;
  let nextId = 1;
  /** @type {Map<number, {resolve: (answer: any) => void, reject: (error: unknown) => void}>} */
  const waiting = new Map();
  /** @type {() => void} */
  let greet;
  /** @type {(error: unknown) => void} */
  let refuse;
  const hello = new Promise((resolve, reject) => {
    greet = () => resolve(undefined);
    refuse = reject;
  });
  // A link closed before its window spoke is nobody's failure to report.
  hello.catch(() => {});

  const receive = message => {
    if (!open) return;
    if (message.type === 'hello') {
      greeted = true;
      greet();
      return;
    }
    // An answer to no waiting request (a second one, or one of a request withdrawn) is dropped.
    const waiter = waiting.get(message.id);
    if (waiter === undefined) return;
    waiting.delete(message.id);
    waiter.resolve(message.answer);
  };

  /** @type {(message: Object) => void} */
  let post;
  /** @type {() => void} */
  let stopListening;
  if (route === 'channel') {
    const channel = new win.BroadcastChannel(linkChannelName(nonce));
    channel.onmessage = event => {
      if (isMessage(event.data, nonce, FROM_WINDOW)) receive(event.data);
    };
    post = message => channel.postMessage(message);
    stopListening = () => channel.close();
  } else {
    const listener = event => {
      if (event.origin !== origin || event.source === null || event.source === undefined) return;
      if (!isMessage(event.data, nonce, FROM_WINDOW)) return;
      if (source === null) source = event.source;
      else if (event.source !== source) return;
      receive(event.data);
    };
    win.addEventListener('message', listener);
    // A window that has not spoken has no address yet.
    post = message => source?.postMessage(message, origin);
    stopListening = () => win.removeEventListener('message', listener);
  }

  function request(ask, { signal = null } = {}) {
    if (!open) return Promise.reject(cancelled('closed', 'The sign-in window\'s link is closed.'));
    const id = nextId++;
    const answered = new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
    });
    // The window speaks first: a request waits for its hello.
    hello.then(() => {
      if (open && waiting.has(id)) post({ link: nonce, type: 'request', id, ask });
    }, () => {});
    return awaitWithSignal(answered, signal).finally(() => waiting.delete(id));
  }

  function close() {
    if (!open) return;
    post({ link: nonce, type: 'close' });
    open = false;
    stopListening();
    const ended = cancelled('closed', 'The sign-in window\'s link was closed.');
    refuse(ended);
    for (const waiter of waiting.values()) waiter.reject(ended);
    waiting.clear();
  }

  return Object.freeze({
    hello,
    request,
    close,
    /** Whether the window has spoken (its `hello` arrived). */
    get greeted() {
      return greeted;
    },
  });
}

/**
 * The window's end of a link: says `hello`, answers each request once with
 * what `serve` resolves to, and calls `closed` when the page ends the link.
 *
 * @param {{win: Object, nonce: string, routes: ReadonlyArray<'channel'|'opener'>,
 *   serve: (ask: any) => Promise<any>|any, closed?: (() => void)|null}} options
 *   `win`: the window; `routes`: the routes it may speak on, of which the
 *   page's first message fixes one; `serve`: the answer to one request (a
 *   request it fails is answered `{error: 'failed'}`); `closed`: called once,
 *   when the page said `close`
 * @returns {{close: () => void, readonly route: 'channel'|'opener'|null}}
 *   `route`: the route in use, null until the page's first message
 */
export function windowEnd({ win, nonce, routes, serve, closed = null }) {
  requireNonce(nonce);
  if (!Array.isArray(routes) || routes.length === 0) throw Object.assign(new TypeError('A sign-in window speaks on at least one route.'), { code: 'sign-in-link-routes' });
  routes.forEach(requireRoute);
  if (typeof serve !== 'function') throw Object.assign(new TypeError('A sign-in window answers its requests with serve().'), { code: 'sign-in-link-serve' });
  const origin = win.location.origin;
  let open = true;
  /** @type {'channel'|'opener'|null} */
  let route = null;
  /** The ids of the requests taken: each is answered once. */
  const taken = new Set();
  const channel = routes.includes('channel') ? new win.BroadcastChannel(linkChannelName(nonce)) : null;
  const opener = routes.includes('opener') ? win.opener ?? null : null;

  /** Say `message` on the route in use, or on every route this window has until one is. */
  const say = message => {
    if (route !== 'opener') channel?.postMessage(message);
    if (route !== 'channel') opener?.postMessage(message, origin);
  };

  function end() {
    if (!open) return;
    open = false;
    channel?.close();
    win.removeEventListener?.('message', listener);
  }

  const receive = (message, from) => {
    if (!open) return;
    if (route === null) {
      route = from;
      // Served over the channel: nothing that runs here later reaches the opening page.
      if (route === 'channel' && win.opener !== null && win.opener !== undefined) win.opener = null;
    } else if (from !== route) {
      return;
    }
    if (message.type === 'close') {
      end();
      closed?.();
      return;
    }
    if (taken.has(message.id)) return;
    taken.add(message.id);
    Promise.resolve().then(() => serve(message.ask)).then(
      answer => answer,
      () => ({ error: 'failed' })
    ).then(answer => {
      if (open) say({ link: nonce, type: 'answer', id: message.id, answer });
    });
  };

  if (channel !== null) {
    channel.onmessage = event => {
      if (isMessage(event.data, nonce, FROM_PAGE)) receive(event.data, 'channel');
    };
  }
  function listener(event) {
    if (event.origin !== origin || event.source !== opener) return;
    if (isMessage(event.data, nonce, FROM_PAGE)) receive(event.data, 'opener');
  }
  if (opener !== null) win.addEventListener('message', listener);

  say({ link: nonce, type: 'hello' });

  return Object.freeze({
    close: end,
    get route() {
      return route;
    },
  });
}
