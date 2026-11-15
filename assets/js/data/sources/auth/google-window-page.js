/**
 * Google's sign-in window (`assets/auth/google.html`): the one page of the
 * site that runs Google's own scripts, Google Identity Services' token model
 * (`initTokenClient`) and the Google Picker. The app opens it in a window of
 * its own and asks it, over a link (`window-link.js`), to sign in and to
 * show the picker on one file (`google-window.js` has the two requests).
 *
 * Why a window of its own: a cross-origin isolated page cannot see the
 * window Google's sign-in opens, and cannot frame Google's picker. This page
 * is served outside that isolation, so both work here whichever way the app
 * is served (39_decisions_cross_origin_isolation.md).
 *
 * What it does, in order:
 *
 * 1. Says hello to the page that opened it and waits for a request. Nothing
 *    of Google loads before one arrives: a window opened by anything but a
 *    Cellucid page of this origin, which alone can answer on the link, loads
 *    nothing and does nothing.
 * 2. `sign-in`: loads Google's sign-in script and shows **Continue to
 *    Google**. Google opens its own window from this one, and a browser lets
 *    a page open a window only inside a click on that page, so the click
 *    that opened this window does not count: the person clicks once more
 *    here. Google's answer, a token or an error, goes back as it is.
 * 3. `pick`: loads Google's picker and shows it on the one file asked for;
 *    the file the person selects, or that they closed it, goes back.
 * 4. Closes when the page says so.
 *
 * It asks Google for `drive.file` with the site's own client and nothing a
 * request could change. It keeps nothing: no storage, no cookie of this
 * site, no token after it closes; the token it hands back is the app's to
 * keep (`token-store.js`).
 *
 * @module data/sources/auth/google-window-page
 */

import { PROVIDER_CONFIG } from '../provider-config.js';
import { DRIVE_FILE_SCOPE, readGoogleRequest } from './google-window.js';
import { LINK_ROUTES, isLinkNonce, windowEnd } from './window-link.js';

export const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
export const GAPI_SCRIPT_URL = 'https://apis.google.com/js/api.js';

/**
 * How long the window waits for the page that opened it before saying it
 * cannot reach it, in milliseconds: the page answers a hello at once, so
 * this is only ever the time a message takes. A request that arrives later
 * is still served.
 */
const PAGE_WAIT_MS = 10_000;

/** What the window says when no page answers it. */
export const NO_PAGE_TEXT =
  'This window cannot reach the Cellucid page that opened it. Close it, and open the file in Cellucid in its own tab (www.cellucid.com).';

/**
 * Serve one link's requests in `win`.
 *
 * @param {{win: Object, nonce: string, config?: Object,
 *   show: (view: {status: string, action?: {label: string, run: () => void}|null}) => void}} options
 *   `show`: what the window says, and the one button it offers (null: none)
 * @returns {{close: () => void}} `close` ends the link (the page going away)
 */
export function serveGoogleWindow({ win, nonce, config = PROVIDER_CONFIG.google, show }) {
  /** @type {Promise<void>|null} */
  let signInScript = null;
  /** @type {Promise<void>|null} */
  let pickerScript = null;

  function loadScript(url) {
    const documentRef = win.document;
    return new Promise((resolve, reject) => {
      const script = documentRef.createElement('script');
      script.src = url;
      script.async = true;
      script.onload = () => resolve(undefined);
      script.onerror = () => reject(new Error(`${url} did not load.`));
      documentRef.head.appendChild(script);
    });
  }

  /** Google's sign-in script, loaded once; a failed load is tried again by the next request. */
  function loadSignIn() {
    signInScript ??= win.google?.accounts?.oauth2 === undefined ? loadScript(GIS_SCRIPT_URL) : Promise.resolve();
    signInScript.catch(() => {
      signInScript = null;
    });
    return signInScript;
  }

  /** Google's picker, loaded once; a failed load is tried again by the next request. */
  function loadPicker() {
    pickerScript ??= (async () => {
      if (win.gapi === undefined) await loadScript(GAPI_SCRIPT_URL);
      if (win.google?.picker === undefined) {
        await new Promise((resolve, reject) => win.gapi.load('picker', {
          callback: () => resolve(undefined),
          onerror: () => reject(new Error('Google\'s file picker did not load.')),
        }));
      }
    })();
    pickerScript.catch(() => {
      pickerScript = null;
    });
    return pickerScript;
  }

  /** @param {{prompt: string}} request */
  async function signIn({ prompt }) {
    show({ status: 'Getting Google\'s sign-in ready…' });
    try {
      await loadSignIn();
    } catch {
      return { error: 'script_blocked' };
    }
    const answer = await new Promise(resolve => {
      const client = win.google.accounts.oauth2.initTokenClient({
        client_id: config.clientId,
        scope: DRIVE_FILE_SCOPE,
        prompt: '',
        callback: response => resolve(response?.error
          ? { error: String(response.error) }
          : { accessToken: response?.access_token, expiresIn: response?.expires_in, scope: response?.scope }),
        // Google's window did not open, or went away before an answer.
        error_callback: error => resolve({ error: error?.type === 'popup_failed_to_open' ? 'popup_failed_to_open' : 'popup_closed' }),
      });
      show({
        status: 'Cellucid signs in to Google from this window.',
        action: {
          label: 'Continue to Google',
          // Inside the click: Google opens its window at once.
          run: () => {
            show({ status: 'Finish signing in in Google\'s window.' });
            client.requestAccessToken({ prompt });
          },
        },
      });
    });
    show({ status: answer.error === undefined ? 'Signed in.' : 'The sign-in did not finish. Cellucid says why.' });
    return answer;
  }

  /** @param {{fileId: string, accessToken: string}} request */
  async function pick({ fileId, accessToken }) {
    show({ status: 'Getting Google\'s file picker ready…' });
    try {
      await loadPicker();
    } catch {
      return { error: 'script_blocked' };
    }
    const api = win.google.picker;
    const answer = await new Promise(resolve => {
      const view = new api.DocsView(api.ViewId.DOCS)
        .setFileIds(fileId)
        .setMode(api.DocsViewMode.LIST);
      const picker = new api.PickerBuilder()
        .addView(view)
        .setOAuthToken(accessToken)
        .setDeveloperKey(config.apiKey)
        .setAppId(config.projectNumber)
        .setTitle('Choose the file to open in Cellucid')
        .setCallback(data => {
          const action = data?.[api.Response.ACTION];
          if (action === api.Action.PICKED) {
            const picked = data[api.Response.DOCUMENTS]?.[0]?.[api.Document.ID] ?? null;
            resolve(picked === null ? { error: 'no_file' } : { picked });
          } else if (action === api.Action.CANCEL) {
            resolve({ picked: null });
          }
        })
        .build();
      picker.setVisible(true);
      show({ status: 'Choose the file in Google\'s file picker.' });
    });
    show({ status: typeof answer.picked === 'string' ? 'Chosen.' : 'No file was chosen. Cellucid says what to do.' });
    return answer;
  }

  /** @type {ReturnType<typeof setTimeout>|null} */
  let waiting = setTimeout(() => {
    waiting = null;
    show({ status: NO_PAGE_TEXT });
  }, PAGE_WAIT_MS);
  // A window waiting for its page keeps nothing running (Node's timers can say so).
  waiting?.unref?.();
  const heard = () => {
    if (waiting !== null) clearTimeout(waiting);
    waiting = null;
  };

  show({ status: 'Connecting to Cellucid…' });
  const link = windowEnd({
    win,
    nonce,
    routes: LINK_ROUTES,
    serve: ask => {
      heard();
      const request = readGoogleRequest(ask);
      if (request === null) return { error: 'bad_request' };
      return request.ask === 'sign-in' ? signIn(request) : pick(request);
    },
    closed: () => {
      heard();
      // Shown only where the browser refuses to close the window.
      show({ status: 'You can close this window.' });
      win.close();
    },
  });
  return Object.freeze({
    close: () => {
      heard();
      link.close();
    },
  });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const status = document.getElementById('status');
  const button = document.getElementById('continue');
  const label = document.getElementById('continue-label');
  /** @type {(() => void)|null} */
  let run = null;
  button?.addEventListener('click', () => run?.());
  const show = ({ status: text, action = null }) => {
    if (status !== null) status.textContent = text;
    run = action === null ? null : action.run;
    if (button !== null) button.hidden = action === null;
    if (label !== null && action !== null) label.textContent = action.label;
  };
  // The nonce names one link and leaves the address at once.
  const nonce = window.location.hash.replace(/^#/, '');
  history.replaceState(null, '', window.location.pathname);
  if (window.self !== window.top) {
    // Framed, a click here could be one the person meant for another page.
    show({ status: 'Google\'s sign-in runs in a window of its own. Open Cellucid and sign in from there.' });
  } else if (!isLinkNonce(nonce)) {
    show({ status: 'There is no sign-in to finish here. You can close this window.' });
  } else {
    const served = serveGoogleWindow({ win: window, nonce, show });
    window.addEventListener('pagehide', () => served.close());
  }
}
