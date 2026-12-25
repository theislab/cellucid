/**
 * A browser, as far as a sign-in window and the page that opened it see one:
 * windows with an origin, the channels of a storage partition, messages
 * between a window and the handles others hold of it, and `open()`.
 *
 * It keeps the rules the sign-in code relies on, each as a browser does:
 *
 * - a `BroadcastChannel` reaches the other channels of its name in the same
 *   storage partition, never its own sender, never a closed one, and never
 *   another partition (a page embedded in another site's page has its own);
 * - `postMessage(data, targetOrigin)` on a handle delivers only when the
 *   window it names is of `targetOrigin`; the event carries the sender's
 *   origin and the handle the receiver holds of the sender (`event.source`),
 *   the same object every time, so `event.source === window.opener` holds
 *   exactly when the opener sent it;
 * - a message is delivered later, never inside the call that sent it;
 * - a message posted on a channel never arrives when the turn that posted it
 *   goes on to open a window: what Chromium does for a page and a window of
 *   one process (measured: 39_decisions_cross_origin_isolation.md), kept
 *   here by every page, so that code that relies on such a message fails in
 *   a contract test;
 * - `open()` answers as the page's place decides (`opens`): a window that
 *   keeps the page as its opener (`window`), one cut off from it, as a
 *   cross-origin isolated page's is (`cut-off`), none at all, as a pop-up
 *   blocker answers (`blocked`), or no handle while a window opens all the
 *   same, cut off, as for a page embedded in an isolated one (`unreachable`).
 *   A name still open is the same window, as in a browser.
 *
 * `idle()` resolves once every message sent so far, and every message those
 * led to, has been delivered: a test that asserts nothing arrived waits for
 * that first.
 *
 * @module tests/helpers/sign-in-windows
 */

export const SITE = 'https://app.cellucid.com';

export function fakeBrowser() {
  /** Every `postMessage` target origin, and every channel post, in order. */
  const log = { targets: [], channelPosts: [], opens: [] };
  /** @type {Map<string, Set<Object>>} */
  const channels = new Map();
  const windows = [];
  /** The channel messages posted in this turn and not yet delivered. */
  const inFlight = new Set();

  function channelClassOf(partition) {
    return class Channel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
        this.closed = false;
        const key = `${partition}\n${name}`;
        if (!channels.has(key)) channels.set(key, new Set());
        this.peers = channels.get(key);
        this.peers.add(this);
      }

      postMessage(data) {
        if (this.closed) throw new DOMException('The channel is closed.', 'InvalidStateError');
        log.channelPosts.push({ name: this.name, data });
        const flight = { lost: false };
        inFlight.add(flight);
        const peers = [...this.peers].filter(peer => peer !== this);
        queueMicrotask(() => {
          inFlight.delete(flight);
          if (flight.lost) return;
          for (const peer of peers) {
            if (!peer.closed) peer.onmessage?.({ data: structuredClone(data) });
          }
        });
      }

      close() {
        this.closed = true;
        this.peers.delete(this);
      }
    };
  }

  /**
   * A window at `origin`. `partition`: whose storage its channels share (its
   * own site's unless it is embedded in another site's page); `top`: the
   * origin of the page it is embedded in, null for a window of its own.
   */
  function window({ origin = SITE, partition = origin, top = null, hash = '', opens = 'window', secure = true } = {}) {
    const listeners = new Set();
    /** @type {Map<Object, Object>} */
    const handles = new Map();
    const win = {
      location: { origin, hash, pathname: '/', ...(top === null ? {} : { ancestorOrigins: [top] }) },
      opener: null,
      closed: false,
      isSecureContext: secure,
      /** The windows this one opened, in order. */
      children: [],
      /** Every address a handle sent this window to (`location.replace`). */
      navigations: [],
      focused: 0,
      BroadcastChannel: channelClassOf(partition),
      open(url, name, features) {
        log.opens.push({ url, name, features });
        // What a channel posted earlier in this turn is lost.
        for (const flight of inFlight) flight.lost = true;
        if (opens === 'blocked') return null;
        const reused = name === '_blank' ? undefined : win.children.find(child => child.name === name && !child.closed);
        if (reused !== undefined) return reused.heldBy(win);
        const address = url === '' ? null : new URL(url, origin);
        const child = window({ origin: address?.origin ?? origin, hash: address?.hash ?? '' });
        child.name = name;
        child.location.pathname = address?.pathname ?? 'blank';
        if (opens === 'window') child.opener = win.heldBy(child);
        win.children.push(child);
        return opens === 'unreachable' ? null : child.heldBy(win);
      },
      addEventListener(type, listener) {
        if (type === 'message') listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type === 'message') listeners.delete(listener);
      },
      /** How many `message` listeners this window holds. */
      get messageListeners() {
        return listeners.size;
      },
      close() {
        win.closed = true;
      },
      /** The handle `holder` has of this window: what it posts to it with. */
      heldBy(holder) {
        if (!handles.has(holder)) {
          handles.set(holder, {
            get closed() {
              return win.closed;
            },
            close() {
              win.closed = true;
            },
            focus() {
              win.focused += 1;
            },
            location: { replace: address => win.navigations.push(new URL(address)) },
            postMessage(data, targetOrigin) {
              log.targets.push(targetOrigin);
              if (targetOrigin !== origin || win.closed) return;
              const event = { data: structuredClone(data), origin: holder.location.origin, source: holder.heldBy(win) };
              queueMicrotask(() => {
                for (const listener of [...listeners]) listener(event);
              });
            },
          });
        }
        return handles.get(holder);
      },
    };
    win.self = win;
    win.top = top === null
      ? win
      : top === origin
        ? { location: { origin } }
        : { location: { get origin() { throw new DOMException('Blocked a frame', 'SecurityError'); } } };
    windows.push(win);
    return win;
  }

  /**
   * A window `page` opened. `opener`: whether the browser lets it keep the
   * page as its opener (it does not for a cross-origin isolated page, nor
   * once the window passed through a site that cuts it off); `partition`:
   * a window of its own shares its site's storage.
   */
  function opened(page, { opener = true, origin = page.location.origin, partition = origin, hash = '' } = {}) {
    const win = window({ origin, partition, hash });
    if (opener) win.opener = page.heldBy(win);
    return win;
  }

  /** Resolves once every message sent, and what each led to, was delivered. */
  async function idle() {
    for (let turn = 0; turn < 3; turn += 1) await new Promise(resolve => setImmediate(resolve));
  }

  return { log, window, opened, idle, windows };
}
