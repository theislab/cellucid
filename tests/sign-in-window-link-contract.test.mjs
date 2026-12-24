/**
 * The link between a sign-in window and the page that opened it
 * (`data/sources/auth/window-link.js`): what carries a sign-in back to the
 * app. Pinned here, against a browser that keeps a browser's rules of
 * channels, storage partitions and window messages
 * (`helpers/sign-in-windows.mjs`):
 *
 * - the page listens on the one route its caller names, and is reached on
 *   that route or not at all;
 * - only the window the page opened is heard: its nonce, its origin, the one
 *   window that spoke first; and the window hears its opener alone;
 * - a request has one answer, and after `close` neither end hears or says
 *   anything;
 * - no message is ever sent to a target of another origin, or to `*`.
 *
 * Without these a sign-in could be handed to a page that did not ask for it,
 * or a page could take a token from a window it did not open.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LINK_ROUTES,
  createLinkNonce,
  isLinkNonce,
  linkChannelName,
  pageEnd,
  windowEnd,
} from '../assets/js/data/sources/auth/window-link.js';
import { cancellationKind } from '../assets/js/utils/abort.js';

import { SITE, fakeBrowser } from './helpers/sign-in-windows.mjs';
import { staysPending } from './helpers/settles.mjs';

/** A window end that answers each request with what it was asked, and counts. */
function echoWindow(win, nonce, routes = LINK_ROUTES) {
  const seen = { asks: [], closed: 0 };
  const end = windowEnd({
    win,
    nonce,
    routes,
    serve: ask => {
      seen.asks.push(ask);
      return { echo: ask };
    },
    closed: () => {
      seen.closed += 1;
    },
  });
  return { end, seen };
}

test('a nonce is 128 random bits of URL-safe text, new for every window, and names the link\'s channel', () => {
  const [a, b] = [createLinkNonce(), createLinkNonce()];
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(a, b);
  assert.equal(isLinkNonce(a), true);
  for (const short of ['', 'abc', 'a'.repeat(21), `${'a'.repeat(21)}!`, null, 42]) assert.equal(isLinkNonce(short), false);
  assert.equal(linkChannelName(a).endsWith(a), true);
  const browser = fakeBrowser();
  const page = browser.window();
  assert.throws(() => pageEnd({ win: page, nonce: 'short', route: 'channel' }), TypeError);
  assert.throws(() => pageEnd({ win: page, nonce: a, route: 'both' }), RangeError);
  assert.throws(() => windowEnd({ win: page, nonce: a, routes: [], serve: () => null }), TypeError);
});

test('a page in its own tab and its window talk over the channel, and the window gives up its opener', async () => {
  const browser = fakeBrowser();
  const nonce = createLinkNonce();
  const page = browser.window();
  const link = pageEnd({ win: page, nonce, route: 'channel' });
  // A window of a page that is not isolated has an opener too; it is not the route.
  const win = browser.opened(page);
  const { end, seen } = echoWindow(win, nonce);
  await link.hello;
  assert.deepEqual(await link.request({ ask: 'sign-in' }), { echo: { ask: 'sign-in' } });
  assert.equal(end.route, 'channel');
  assert.equal(win.opener, null, 'served over the channel, the window holds no handle to the page');
  assert.equal(page.messageListeners, 0, 'a page on the channel route listens to no window message');
  link.close();
  await browser.idle();
  assert.equal(seen.closed, 1, 'the window is told to close');
  // Nothing the window's hello was sent to on the way had another origin's target.
  assert.deepEqual([...new Set(browser.log.targets)], [SITE]);
});

test('a cross-origin isolated page has no opener to its window: the channel alone carries the link', async () => {
  const browser = fakeBrowser();
  const nonce = createLinkNonce();
  const page = browser.window();
  const link = pageEnd({ win: page, nonce, route: 'channel' });
  const win = browser.opened(page, { opener: false });
  echoWindow(win, nonce);
  await link.hello;
  assert.deepEqual(await link.request({ n: 1 }), { echo: { n: 1 } });
  assert.deepEqual(browser.log.targets, [], 'no window message was sent at all');
});

test('an embedded page is answered over its window\'s opener, by that window alone, from its own origin', async () => {
  const browser = fakeBrowser();
  const nonce = createLinkNonce();
  // Embedded in another site's page: its channels are in a partition of their own.
  const page = browser.window({ partition: 'http://localhost:8888', top: 'http://localhost:8888' });
  const link = pageEnd({ win: page, nonce, route: 'opener' });
  const win = browser.opened(page);
  const { end, seen } = echoWindow(win, nonce);
  await link.hello;
  assert.equal(link.greeted, true);
  // Another window of this origin that knows the nonce is not the window that spoke first.
  const other = browser.window();
  page.heldBy(other).postMessage({ link: nonce, type: 'answer', id: 1, answer: { accessToken: 'FORGED' } }, SITE);
  // A window of another origin is not heard, whatever it carries.
  const outsider = browser.window({ origin: 'https://attacker.example' });
  page.heldBy(outsider).postMessage({ link: nonce, type: 'answer', id: 1, answer: { accessToken: 'FORGED' } }, SITE);
  assert.deepEqual(await link.request({ ask: 'pick' }), { echo: { ask: 'pick' } });
  assert.equal(end.route, 'opener');
  assert.notEqual(win.opener, null, 'the opener is the route: the window keeps it');
  // The window hears its opener alone: the same request from another window is not served.
  win.heldBy(other).postMessage({ link: nonce, type: 'request', id: 7, ask: { ask: 'sign-in' } }, SITE);
  win.heldBy(outsider).postMessage({ link: nonce, type: 'request', id: 8, ask: { ask: 'sign-in' } }, SITE);
  await browser.idle();
  assert.deepEqual(seen.asks, [{ ask: 'pick' }]);
  // Every message either end sent was addressed to this origin.
  assert.equal(browser.log.targets.includes('*'), false);
  assert.deepEqual([...new Set(browser.log.targets)], [SITE]);
  link.close();
  await browser.idle();
  assert.equal(seen.closed, 1);
  assert.equal(page.messageListeners, 0, 'the page stops listening with the link');
  assert.equal(win.messageListeners, 0, 'and so does the window');
});

test('a page is reached on the route its caller names, or not at all', async () => {
  // An embedded page whose window lost its opener (the page it is embedded in is isolated):
  // its channel is partitioned and it does not listen there, so no hello arrives.
  {
    const browser = fakeBrowser();
    const nonce = createLinkNonce();
    const page = browser.window({ partition: 'https://lab.example.org', top: 'https://lab.example.org' });
    const link = pageEnd({ win: page, nonce, route: 'opener' });
    echoWindow(browser.opened(page, { opener: false }), nonce);
    await browser.idle();
    assert.equal(link.greeted, false);
    link.close();
  }
  // An embedded page of the same site shares the channel, and still listens on the opener route
  // only: which route a sign-in takes never depends on which hello arrived first.
  {
    const browser = fakeBrowser();
    const nonce = createLinkNonce();
    const page = browser.window({ top: SITE });
    const link = pageEnd({ win: page, nonce, route: 'opener' });
    const win = browser.opened(page);
    const { end } = echoWindow(win, nonce);
    await link.hello;
    await link.request({});
    assert.equal(end.route, 'opener');
    link.close();
  }
  // A window that may speak on the channel only (one that comes back from another site, which
  // may have cut it off from its opener) reaches a page on the channel, never by its opener.
  {
    const browser = fakeBrowser();
    const nonce = createLinkNonce();
    const page = browser.window();
    const link = pageEnd({ win: page, nonce, route: 'channel' });
    const win = browser.opened(page);
    const { end } = echoWindow(win, nonce, ['channel']);
    await link.hello;
    await link.request({});
    assert.equal(end.route, 'channel');
    assert.deepEqual(browser.log.targets, [], 'it never posts to its opener');
    link.close();
  }
});

test('a request has one answer: a second answer, another link\'s message and a malformed one are dropped', async () => {
  const browser = fakeBrowser();
  const nonce = createLinkNonce();
  const page = browser.window();
  const link = pageEnd({ win: page, nonce, route: 'channel' });
  // The window's end, played by hand on the link's channel.
  const raw = new page.BroadcastChannel(linkChannelName(nonce));
  const requests = [];
  raw.onmessage = event => requests.push(event.data);
  raw.postMessage({ link: nonce, type: 'hello' });
  await link.hello;
  const asked = link.request({ ask: 'sign-in' });
  await browser.idle();
  assert.equal(requests.length, 1);
  const { id } = requests[0];
  assert.deepEqual(requests[0], { link: nonce, type: 'request', id, ask: { ask: 'sign-in' } });
  // Not this link's, not a message, no id: none of them answers the request.
  raw.postMessage({ link: createLinkNonce(), type: 'answer', id, answer: 'another link' });
  raw.postMessage({ link: nonce, type: 'token', id, answer: 'not a word of the link' });
  raw.postMessage({ link: nonce, type: 'answer', answer: 'no id' });
  raw.postMessage('text');
  raw.postMessage(null);
  await browser.idle();
  assert.equal(await staysPending(asked), true);
  raw.postMessage({ link: nonce, type: 'answer', id, answer: 'first' });
  raw.postMessage({ link: nonce, type: 'answer', id, answer: 'second' });
  assert.equal(await asked, 'first');
  // A window asked the same request twice serves it once.
  const win = browser.opened(page, { opener: false });
  const { seen } = echoWindow(win, nonce);
  raw.postMessage({ link: nonce, type: 'request', id: 41, ask: 'again' });
  raw.postMessage({ link: nonce, type: 'request', id: 41, ask: 'again' });
  await browser.idle();
  assert.deepEqual(seen.asks, ['again']);
  link.close();
  raw.close();
});

test('a request waits for the window\'s hello, and ends with its own signal or with the link', async () => {
  const browser = fakeBrowser();
  const nonce = createLinkNonce();
  const page = browser.window();
  const link = pageEnd({ win: page, nonce, route: 'channel' });
  const raw = new page.BroadcastChannel(linkChannelName(nonce));
  const heard = [];
  raw.onmessage = event => heard.push(event.data);
  const stopped = new AbortController();
  const withdrawn = link.request({ ask: 'first' }, { signal: stopped.signal });
  const kept = link.request({ ask: 'second' });
  await browser.idle();
  assert.deepEqual(heard, [], 'nothing is asked of a window that has not spoken');
  stopped.abort(new DOMException('The opening was cancelled.', 'AbortError'));
  await assert.rejects(withdrawn, error => error === stopped.signal.reason);
  raw.postMessage({ link: nonce, type: 'hello' });
  await link.hello;
  await browser.idle();
  assert.deepEqual(heard.map(message => message.ask), [{ ask: 'second' }], 'a request withdrawn before the hello is never sent');
  // The link ends: what still waits is cancelled, never left pending, and the window is told.
  link.close();
  await assert.rejects(kept, error => cancellationKind(error) === 'closed');
  await assert.rejects(link.request({ ask: 'late' }), error => cancellationKind(error) === 'closed');
  await browser.idle();
  assert.deepEqual(heard.at(-1), { link: nonce, type: 'close' });
  // After close neither end hears anything: an answer and a hello change nothing.
  raw.postMessage({ link: nonce, type: 'answer', id: heard[0].id, answer: 'late' });
  await browser.idle();
  link.close();
  raw.close();
});

test('a link closed before its window spoke rejects its hello as a cancellation, and a closed window end is silent', async () => {
  const browser = fakeBrowser();
  const nonce = createLinkNonce();
  const page = browser.window();
  const link = pageEnd({ win: page, nonce, route: 'channel' });
  link.close();
  await assert.rejects(link.hello, error => cancellationKind(error) === 'closed');
  // A window end closed by its own page answers no request that arrives after.
  const second = createLinkNonce();
  const link2 = pageEnd({ win: page, nonce: second, route: 'channel' });
  const win = browser.opened(page, { opener: false });
  const { end, seen } = echoWindow(win, second);
  await link2.hello;
  end.close();
  const asked = link2.request({ ask: 'after' });
  await browser.idle();
  assert.deepEqual(seen.asks, []);
  assert.equal(await staysPending(asked), true);
  link2.close();
  await assert.rejects(asked, error => cancellationKind(error) === 'closed');
});

test('a request the window fails is answered as failed, never left without an answer', async () => {
  const browser = fakeBrowser();
  const nonce = createLinkNonce();
  const page = browser.window();
  const link = pageEnd({ win: page, nonce, route: 'channel' });
  windowEnd({
    win: browser.opened(page, { opener: false }),
    nonce,
    routes: LINK_ROUTES,
    serve: () => {
      throw new Error('Google\'s script threw.');
    },
  });
  assert.deepEqual(await link.request({ ask: 'sign-in' }), { error: 'failed' });
  link.close();
});
