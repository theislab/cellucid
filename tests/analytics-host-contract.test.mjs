/**
 * Where analytics runs: the bootstrap in the head (`app/ui/core/ga-init.js`)
 * decides from the host and the page's address, before any module, whether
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
import { runHeadScript } from './helpers/head-script.mjs';

const MEASUREMENT_ID = 'G-K4774ZWGEQ';

function executeGaInit(
  hostname,
  search = '?remote=http%3A%2F%2F10.1.2.3%3A8765&dataset=donor7',
  referrer = ''
) {
  const appendedScripts = [];
  const window = {
    location: {
      hostname,
      origin: `https://${hostname}`,
      pathname: '/',
      search,
    },
  };
  const document = {
    referrer,
    createElement(tagName) {
      assert.equal(tagName, 'script');
      return {};
    },
    head: {
      appendChild(node) {
        appendedScripts.push(node);
      },
    },
  };
  runHeadScript('app/ui/core/ga-init.js', {
    URL,
    URLSearchParams,
    console: {
      warn(message) {
        throw new Error(`unexpected analytics warning: ${message}`);
      },
    },
    document,
    window,
  });
  return { appendedScripts, window };
}

test('analytics is absent on localhost and loaded exactly once on production', () => {
  for (const hostname of ['localhost', '127.0.0.1', '::1']) {
    const local = executeGaInit(hostname);
    assert.deepEqual(local.appendedScripts, []);
    assert.equal(Object.hasOwn(local.window, 'gtag'), false);
    assert.equal(Object.hasOwn(local.window, 'dataLayer'), false);
    assert.equal(local.window.cellucidAnalyticsEnabled, false);
  }

  const production = executeGaInit(
    'www.cellucid.com',
    '?data=https%3A%2F%2Flab.example%2Fa.h5ad%3FX-Amz-Signature%3DSECRET',
    'https://www.cellucid.com/?data=https%3A%2F%2Flab.example%2Fb.h5ad%3Ftoken%3DSECRET'
  );
  assert.equal(production.appendedScripts.length, 1);
  assert.equal(
    production.appendedScripts[0].src,
    `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`
  );
  assert.equal(production.appendedScripts[0].async, true);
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

test('the tracker sends only where the bootstrap turned analytics on, and keeps nothing it did not send', async () => {
  const tracker = await import('../assets/js/analytics/tracker.js?host-decides');
  const previous = { window: globalThis.window, document: globalThis.document, reportError: globalThis.reportError };
  const violations = [];
  try {
    // The bootstrap's decision on a local host: no tag, analytics off.
    const local = executeGaInit('localhost');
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
    const production = executeGaInit('www.cellucid.com', '');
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

test('analytics never runs on a viewer page, whatever host serves it', () => {
  // The parameter is the viewer protocol's, which the bootstrap (a classic script) cannot import.
  const parameter = VIEWER_PAGE_MODE_PARAMETER;
  for (const hostname of ['www.cellucid.com', 'cellucid.com', 'theislab.github.io']) {
    for (const search of [
      // A notebook widget frames the production app (Python and R).
      `?${parameter}=embedded`,
      // A Python or R browser-tab viewer.
      `?${parameter}=true&viewerId=v1&viewerToken=t1`,
      `?${parameter}=true&viewerId=v1&viewerToken=t1&anndata=true`,
      // Any other spelling is still a viewer page, never a reporting one.
      `?${parameter}=`,
      `?dataset=x&${parameter}=embedded`,
    ]) {
      const viewer = executeGaInit(hostname, search);
      assert.deepEqual(viewer.appendedScripts, [], `${hostname}${search}`);
      assert.equal(Object.hasOwn(viewer.window, 'gtag'), false);
      assert.equal(Object.hasOwn(viewer.window, 'dataLayer'), false);
      assert.equal(viewer.window.cellucidAnalyticsEnabled, false);
    }
  }
});
