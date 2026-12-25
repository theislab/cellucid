/**
 * The content security policies of the app's page (`index.html`) and of
 * Google's sign-in window (`assets/auth/google.html`): each blocks nothing
 * its page loads, and allows another site's scripts only by their exact
 * paths.
 *
 * The app's page: a dataset is opened and shown (its modules, reader and
 * render workers, blob URLs, fonts, images, the sample catalog), then the
 * one script the app loads from another site is requested as the app
 * requests it, the analytics tag (`www.googletagmanager.com/gtag/js`, and
 * `/gtag/destination`, which it may load), answered by a stub, so nothing
 * reaches Google. None of these may raise a policy violation. Scripts anyone
 * can publish on the same host (a Tag Manager container), Google's sign-in
 * and its file picker's loader, which never run in this page, and a form
 * submission must be refused.
 *
 * The dataset is Blosc-compressed, so opening it compiles the WebAssembly
 * decoders (`assets/wasm/codecs.wasm`) in the reader and decode workers
 * under this policy (`'wasm-unsafe-eval'`); JavaScript evaluation stays
 * refused.
 *
 * Google's window: Google's sign-in (`accounts.google.com/gsi/client`) and
 * the file picker's loader (`apis.google.com/js/api.js`) with a module it
 * loads (`apis.google.com/_/scs/…`) load there, the picker's frame is
 * allowed, and anything else of those hosts, the analytics tag, a frame of
 * another site and any connection are refused.
 */
import { expect, test } from './helpers/test.mjs';
import { GOOGLE_SCRIPT_HEADERS } from './helpers/google-hosts.mjs';
import { APP_ORIGIN } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';

const ANALYTICS = [
  'https://www.googletagmanager.com/gtag/js?id=G-K4774ZWGEQ',
  'https://www.googletagmanager.com/gtag/destination?id=G-K4774ZWGEQ',
];
const SIGN_IN = [
  'https://accounts.google.com/gsi/client',
  'https://apis.google.com/js/api.js',
  'https://apis.google.com/_/scs/abc-static/_/js/k=gapi.lb.en/m=picker/cb=gapi.loaded_0',
];
const ANYONE_CAN_PUBLISH = [
  'https://www.googletagmanager.com/gtm.js?id=GTM-ATTACKER',
  'https://apis.google.com/js/plusone.js',
  'https://accounts.google.com/o/oauth2/jsonp',
];
// The app's page loads its analytics tag and nothing of Google's sign-in.
const ALLOWED = ANALYTICS;
const REFUSED = [...ANYONE_CAN_PUBLISH, ...SIGN_IN];

/** Ask for each script as a page asks for one: `loaded`, or `refused` by the page's policy. */
function loadScripts(page, addresses) {
  return page.evaluate(sources => Promise.all(sources.map(src => new Promise(resolve => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve('loaded');
    script.onerror = () => resolve('refused');
    document.head.appendChild(script);
  }))), addresses);
}

test('Google\'s sign-in window loads Google\'s sign-in and picker by their exact paths, frames the picker, and connects to nothing', async ({ page, context }) => {
  const loaded = [];
  await context.route(/https:\/\/(www\.googletagmanager\.com|accounts\.google\.com|apis\.google\.com)\//, route => {
    loaded.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/javascript', headers: GOOGLE_SCRIPT_HEADERS, body: '/* stub */' });
  });
  const framed = [];
  await context.route(/https:\/\/(docs\.google\.com|frames\.example)\//, route => {
    framed.push(new URL(route.request().url()).hostname);
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>frame</title>' });
  });
  await page.addInitScript(() => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.__violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI });
    });
  });
  // Opened by nobody, the window signs nobody in: its page and its own script load, and nothing else.
  await page.goto('/assets/auth/google.html', { waitUntil: 'load' });
  await expect(page.locator('#status')).toHaveText('There is no sign-in to finish here. You can close this window.');
  expect(await page.evaluate(() => window.__violations)).toEqual([]);
  expect(loaded).toEqual([]);

  const refused = [...ANYONE_CAN_PUBLISH, ...ANALYTICS];
  expect(await loadScripts(page, SIGN_IN)).toEqual(SIGN_IN.map(() => 'loaded'));
  expect(await loadScripts(page, refused)).toEqual(refused.map(() => 'refused'));
  expect(loaded.sort()).toEqual([...SIGN_IN].sort());

  // The picker's frame loads; a frame of another site does not; the page itself connects to nothing.
  const outcome = await page.evaluate(async () => {
    const frame = src => new Promise(resolve => {
      const element = document.createElement('iframe');
      element.onload = () => resolve('loaded');
      element.src = src;
      document.body.appendChild(element);
    });
    const picker = await frame('https://docs.google.com/picker?protocol=gadgets');
    void frame('https://frames.example/');
    let connection = 'connected';
    try {
      await fetch('https://www.googleapis.com/drive/v3/files/x');
    } catch {
      connection = 'refused';
    }
    return { picker, connection };
  });
  expect(outcome).toEqual({ picker: 'loaded', connection: 'refused' });
  // One refusal for each: by the directive that refused it (an engine may name the script one `script-src-elem`).
  await expect.poll(() => page.evaluate(() => window.__violations
    .map(violation => (violation.directive.startsWith('script-src') ? 'script-src' : violation.directive))
    .sort())).toEqual(['connect-src', 'frame-src', ...refused.map(() => 'script-src')].sort());
  expect(framed).toEqual(['docs.google.com']);
});

test('the policy blocks nothing the app loads, and another site\'s scripts only by their exact paths', async ({ page, context }) => {
  const loaded = [];
  await context.route(/https:\/\/(www\.googletagmanager\.com|accounts\.google\.com|apis\.google\.com)\//, route => {
    loaded.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/javascript', headers: GOOGLE_SCRIPT_HEADERS, body: '/* stub */' });
  });
  await page.addInitScript(() => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.__violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI });
    });
  });
  const url = new URL('/', APP_ORIGIN);
  url.searchParams.set('sampleCatalog', `${APP_ORIGIN}/tests/browser/fixtures/demo-catalog/`);
  url.searchParams.set('dataset', 'synthetic-cell-types-2d');
  await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
  await expect(page.locator('#dataset-name')).toHaveText('Synthetic cell-type islands — 2D');
  expect(await page.evaluate(() => window.__violations)).toEqual([]);

  expect(await loadScripts(page, ALLOWED)).toEqual(ALLOWED.map(() => 'loaded'));
  expect(await loadScripts(page, REFUSED)).toEqual(REFUSED.map(() => 'refused'));
  expect(loaded.sort()).toEqual([...ALLOWED].sort());

  // The browser reports a refusal in a task of its own, which may come after the script's `error`.
  await expect.poll(() => page.evaluate(() => window.__violations.length)).toBe(REFUSED.length);
  const violations = await page.evaluate(() => window.__violations);
  expect(violations.map(violation => violation.directive).every(directive => directive.startsWith('script-src'))).toBe(true);
  expect(violations.length).toBe(REFUSED.length);

  // No page submits a form: the submission is refused (Firefox throws on
  // it, every engine reports the violation or the throw) and the page stays.
  const submission = await page.evaluate(() => {
    const form = document.createElement('form');
    form.action = 'https://collector.example/';
    form.method = 'post';
    document.body.appendChild(form);
    try {
      form.submit();
      return 'submitted';
    } catch {
      return 'threw';
    }
  });
  await expect.poll(async () => submission === 'threw' || await page.evaluate(() => (
    window.__violations.some(violation => violation.directive === 'form-action')
  ))).toBe(true);
  expect(new URL(page.url()).origin).toBe(APP_ORIGIN);

  // WebAssembly compiles under the policy; JavaScript evaluation does not.
  const evaluation = await page.evaluate(async () => {
    const before = window.__violations.length;
    const response = await fetch('/assets/wasm/codecs.wasm');
    const module = await WebAssembly.compile(await response.arrayBuffer());
    let javascript = 'evaluated';
    try {
      new Function('return 1')();
    } catch {
      javascript = 'refused';
    }
    return { exports: WebAssembly.Module.exports(module).length, javascript, before };
  });
  expect(evaluation.exports).toBeGreaterThan(0);
  expect(evaluation.javascript).toBe('refused');
  await expect.poll(() => page.evaluate(before => (
    window.__violations.slice(before).some(violation => violation.directive.startsWith('script-src'))
  ), evaluation.before)).toBe(true);
});
