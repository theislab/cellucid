/**
 * Where analytics runs: the bootstrap in the head (`app/ui/core/ga-init.js`)
 * decides from the page's address and its frame, before any module, whether
 * Google's tag loads and what it may collect; the tracker
 * (`analytics/tracker.js`) sends only where the bootstrap turned analytics on
 * and keeps nothing it did not send. That the page loads no Google script
 * other than through the bootstrap is walked in
 * `browser/analytics-production.spec.mjs` (a local origin asks Google for
 * nothing at all).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { VIEWER_PAGE_MODE_PARAMETER } from '../assets/js/data/viewer-protocol.js';
import { runAnalyticsBootstrap } from './helpers/head-script.mjs';

const MEASUREMENT_ID = 'G-K4774ZWGEQ';
const SITE = 'https://www.cellucid.com/';
const DOCUMENTATION = 'https://docs.cellucid.com/en/latest/';

/** The page asked Google for nothing and holds nothing of its tag. */
function assertSilent(page, where) {
  assert.deepEqual(page.scripts, [], where);
  assert.equal(Object.hasOwn(page.window, 'gtag'), false, where);
  assert.equal(Object.hasOwn(page.window, 'dataLayer'), false, where);
  assert.equal(page.window.cellucidAnalyticsEnabled, false, where);
}

test('analytics is loaded exactly once on the public site', () => {
  const production = runAnalyticsBootstrap(
    `${SITE}?data=https%3A%2F%2Flab.example%2Fa.h5ad%3FX-Amz-Signature%3DSECRET`,
    { referrer: 'https://www.cellucid.com/?data=https%3A%2F%2Flab.example%2Fb.h5ad%3Ftoken%3DSECRET' }
  );
  assert.deepEqual(production.scripts, [
    { src: `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`, async: true },
  ]);
  assert.equal(production.window.cellucidAnalyticsEnabled, true);
  assert.equal(typeof production.window.gtag, 'function');
  const calls = JSON.parse(JSON.stringify(Array.from(production.window.dataLayer, call => [...call])));
  assert.deepEqual(calls.map(call => call[0]), ['consent', 'js', 'set', 'config']);
  // What the page lets Google collect is fixed before the tag loads, so a
  // change in the property cannot widen it: no advertising storage, no
  // advertising use of user data (user-provided data), no personalization,
  // no Google signals.
  assert.deepEqual(calls[0], ['consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
  }]);
  // Every hit names the page by origin and path: never what it was asked to
  // open (a signed link, a private server), neither its own address nor the
  // address it came from.
  const page = {
    page_location: 'https://www.cellucid.com/',
    page_referrer: 'https://www.cellucid.com/',
  };
  assert.deepEqual(calls[2], ['set', page]);
  assert.deepEqual(calls[3], ['config', MEASUREMENT_ID, {
    ...page,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  }]);
  assert.doesNotMatch(JSON.stringify(calls), /SECRET|data=|lab\.example/);
});

test('the documentation is counted as the app is, and never the words searched for there', () => {
  const page = runAnalyticsBootstrap(`${DOCUMENTATION}search.html?q=SECRET+gene`, { referrer: `${DOCUMENTATION}index.html?highlight=SECRET` });
  assert.deepEqual(page.scripts.map(script => script.src), [`https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`]);
  const calls = JSON.parse(JSON.stringify(Array.from(page.window.dataLayer, call => [...call])));
  assert.deepEqual(calls[2], ['set', { page_location: `${DOCUMENTATION}search.html`, page_referrer: `${DOCUMENTATION}index.html` }]);
  assert.doesNotMatch(JSON.stringify(calls), /SECRET/);
});

test('the tracker sends only where the bootstrap turned analytics on, and keeps nothing it did not send', async () => {
  const tracker = await import('../assets/js/analytics/tracker.js?host-decides');
  const previous = { window: globalThis.window, document: globalThis.document, reportError: globalThis.reportError };
  const violations = [];
  try {
    // The bootstrap's decision on a local host: no tag, analytics off.
    const local = runAnalyticsBootstrap('http://localhost:8765/');
    globalThis.window = local.window;
    globalThis.document = { querySelectorAll: () => [], addEventListener() {} };
    globalThis.reportError = error => violations.push(error);
    tracker.trackStartupFailure({ phase: 'catalog', error: new TypeError('Failed to fetch') });
    tracker.trackWebVital('LCP', 1200, { navigationType: 'navigate', sourceType: null });
    // Only a page whose bootstrap said exactly so is one that sends (the bootstrap's flag cannot be changed).
    const sent = [];
    globalThis.window = { ...local.window, cellucidAnalyticsEnabled: 'true', gtag: (...call) => sent.push(call) };
    tracker.trackWebVital('CLS', 0.1, { navigationType: 'navigate', sourceType: null });
    assert.deepEqual(sent, []);
    // On the production page the next event is sent, and nothing the tracker did not send before goes with it.
    const production = runAnalyticsBootstrap(SITE);
    globalThis.window = production.window;
    const configured = production.window.dataLayer.length;
    tracker.trackWebVital('FCP', 900, { navigationType: 'navigate', sourceType: null });
    const delivered = Array.from(production.window.dataLayer, call => [...call]).slice(configured);
    assert.deepEqual(delivered.map(([command, name, params]) => [command, name, params.metric_name]), [['event', 'web_vital', 'FCP']]);
    assert.deepEqual(violations, []);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('analytics never runs in a frame, on a viewer page or on another host', () => {
  // The Share dialog's embed in a lab's page: the site's own address, framed.
  assertSilent(runAnalyticsBootstrap(`${SITE}?dataset=pancreas&source=local-demo`, {
    referrer: 'https://lab.example/', framed: true,
  }), 'an embed');
  assertSilent(runAnalyticsBootstrap(DOCUMENTATION, { referrer: 'https://lab.example/', framed: true }), 'a page of the documentation in a frame');
  for (const href of [
    // Addresses that redirect to the sites.
    'https://cellucid.com/', 'https://theislab.github.io/cellucid/', 'https://cellucid.readthedocs.io/en/latest/',
    // A copy of the documentation: a pull request's preview, a build on this computer.
    'https://cellucid--42.org.readthedocs.build/en/42/', 'file:///home/me/cellucid-python/docs/_build/html/index.html',
    // A copy of it: this computer's, a mirror's, a saved page.
    'http://localhost:8765/', 'http://127.0.0.1:8765/', 'http://[::1]:8765/', 'https://cellucid.lab.example/', 'file:///home/me/Cellucid.html',
  ]) {
    assertSilent(runAnalyticsBootstrap(href), href);
  }
  // The parameter is the viewer protocol's, which the bootstrap (a classic script) cannot import.
  const parameter = VIEWER_PAGE_MODE_PARAMETER;
  for (const search of [
    // A notebook widget's page (Python and R), were it opened outside its frame.
    `?${parameter}=embedded`,
    // A Python or R browser-tab viewer.
    `?${parameter}=true&viewerId=v1&viewerToken=t1`,
    `?${parameter}=true&viewerId=v1&viewerToken=t1&anndata=true`,
    // Any other spelling is still a viewer page, never a reporting one.
    `?${parameter}=`,
    `?dataset=x&${parameter}=embedded`,
  ]) {
    assertSilent(runAnalyticsBootstrap(`${SITE}${search}`), search);
  }
});
