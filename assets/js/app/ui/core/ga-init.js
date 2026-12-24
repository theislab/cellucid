/**
 * Google Analytics bootstrap of the two public sites: the app
 * (www.cellucid.com) and its documentation (docs.cellucid.com), which loads a
 * copy of this file (`scripts/shared-files.mjs`).
 *
 * Analytics runs only where a person opened the site itself, in a tab of its
 * own. None of these loads it:
 *
 * - a page in a frame (the Share dialog's embed, a notebook widget): its
 *   visitors are those of the page that holds it, whose owner was not asked;
 * - a viewer page (any address with the `viewer` parameter: a notebook widget
 *   frames `?viewer=embedded`, a Python or R browser-tab viewer serves
 *   `?viewer=true…`; `data/viewer-protocol.js` `VIEWER_PAGE_MODE_PARAMETER`),
 *   whatever host serves it;
 * - any other host: a copy of the app or of the documentation, on this
 *   computer or a mirror's. The sites' other addresses (cellucid.com,
 *   theislab.github.io/cellucid, cellucid.readthedocs.io) only redirect here.
 *
 * What the page lets Google collect is fixed here, before the tag loads, so
 * a change in the Google Analytics property cannot widen it:
 *
 * - consent defaults deny advertising storage, advertising use of user data
 *   and ad personalization (only `analytics_storage` is granted), and Google
 *   signals and ad-personalization signals are off;
 * - the page location and referrer are origin and path only, set for every
 *   hit: the query string names what the page opens (`dataset`, `remote`,
 *   `data`, `sampleCatalog`, a subsample; in the documentation the words
 *   searched for) and can carry a private server address or a signed link, so
 *   it is never part of either.
 *
 * Every event the app sends is declared in `analytics/schema.js`; the
 * documentation sends none of its own.
 */
(() => {
  const MEASUREMENT_ID = 'G-K4774ZWGEQ';
  const SITE_HOSTS = new Set(['www.cellucid.com', 'docs.cellucid.com']);
  const VIEWER_PAGE_PARAMETER = 'viewer';
  const viewerPage = new URLSearchParams(window.location.search).has(VIEWER_PAGE_PARAMETER);
  const framed = window.top !== window;
  const enabled = SITE_HOSTS.has(window.location.hostname) && !framed && !viewerPage;
  Object.defineProperty(window, 'cellucidAnalyticsEnabled', {
    configurable: false,
    enumerable: false,
    value: enabled,
    writable: false,
  });
  if (!enabled) return;

  if (
    Object.hasOwn(window, 'dataLayer') ||
    Object.hasOwn(window, 'gtag')
  ) {
    throw new Error('Google Analytics was initialized more than once');
  }

  /** An address as origin and path, or '' for none or an unreadable one. */
  const withoutQuery = href => {
    try {
      const url = new URL(href);
      return `${url.origin}${url.pathname}`;
    } catch {
      return '';
    }
  };

  window.dataLayer = [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments);
  };
  window.gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
  });
  window.gtag('js', new Date());
  const page = {
    page_location: `${window.location.origin}${window.location.pathname}`,
    page_referrer: withoutQuery(document.referrer),
  };
  // Every hit, not only the first page view: an automatic page view after
  // the app rewrites its address carries the same two values.
  window.gtag('set', page);
  window.gtag('config', MEASUREMENT_ID, {
    ...page,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });

  const script = document.createElement('script');
  script.async = true;
  script.src =
    `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
  document.head.appendChild(script);
})();
