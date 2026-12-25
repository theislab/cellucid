/**
 * Google sign-in for Google Drive, with no server: Google Identity Services'
 * token model and the Google Picker, both Google's own scripts, run in a
 * window of their own (`assets/auth/google.html`, `google-window-page.js`)
 * and never in this page.
 *
 * Why a window: a cross-origin isolated page cannot see the window Google's
 * sign-in opens, nor frame Google's picker, so both live in a page of this
 * site that is served outside that isolation, and this page asks it over a
 * link (`window-link.js`). It is the one way Cellucid signs in to Google,
 * however the page is served (39_decisions_cross_origin_isolation.md).
 *
 * One click, one window: the step's button opens the window, which signs in
 * (the person clicks **Continue to Google** there, because Google opens its
 * own window from that one) and then, in the same window, shows the picker
 * when the file is not yet granted to Cellucid (`inWindow`).
 *
 * The route of the link follows where this page stands. In its own tab it
 * listens on the link's channel, which reaches it whether or not it is
 * isolated. Embedded in another page (a notebook's viewer) it listens for
 * its window's messages instead: its channel is partitioned away from the
 * window, and the window keeps it as its opener unless the page it is
 * embedded in is itself isolated, where no route is left and the step says
 * so.
 *
 * Nothing is claimed about a window the person closed: the step under way
 * keeps its button, and taking it again opens a new window and closes the
 * old one.
 *
 * Cellucid asks for one scope, `drive.file`: access to the files the person
 * chooses for Cellucid in Google's file picker, and to nothing else. A pasted
 * private link opens the picker already showing that one file
 * (`DocsView.setFileIds`), so one click on Select grants it. Google states
 * the scope as "see, edit, create and delete only the specific Google Drive
 * files you use with this app": no read-only form of it exists, and Cellucid
 * only ever reads.
 *
 * The access token (about an hour) is kept for the tab in the shared sign-in
 * store (`token-store.js`, the tab's `sessionStorage`: it survives a reload
 * of the tab until it expires). A token cannot be renewed without a click
 * (the token model has no refresh token), so an expired one shows the calm
 * "Sign in again" step and the reads waiting on it resume after the click.
 * Sign out revokes the token at Google's revocation endpoint
 * (`REVOKE_URL`).
 *
 * @module data/sources/auth/google
 */

import { PROVIDER_CONFIG } from '../provider-config.js';
import { DRIVE_FILE_SCOPE, GOOGLE_WINDOW_PATH, pickRequest, signInRequest } from './google-window.js';
import { embeddingOrigin, isLocalOrigin, pageOrigin } from './page-context.js';
import { finalSignInFailure, getSignInSteps } from './sign-in.js';
import { readSignInRecord, removeSignIn, setSignInExpiry, writeSignInRecord } from './token-store.js';
import { createLinkNonce, pageEnd } from './window-link.js';
import { awaitWithSignal } from '../../../utils/abort.js';
import { createOpaqueId } from '../../../utils/opaque-id.js';

/** Google's OAuth 2.0 token revocation endpoint (RFC 7009). */
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const STORE_NAME = 'google';
/** Google's window: a pop-up with room for Google's file picker. */
const WINDOW_FEATURES = 'popup=yes,width=960,height=720';
/**
 * How long the page waits for its window's hello before saying the window
 * did not answer, in milliseconds. The hello is the window's first act, sent
 * before anything of Google's loads, so this covers only the window's own
 * page arriving from this site. The page keeps listening: a later hello
 * still signs in.
 */
const HELLO_WAIT_MS = 10_000;

/** The button of each step Google's window takes. */
const STEP_ACTIONS = Object.freeze({
  'sign-in': 'Sign in to Google',
  expired: 'Sign in again',
  pick: 'Open Google\'s picker',
});

function validRecord(record) {
  return typeof record.accessToken === 'string' && record.accessToken !== '' &&
    Number.isFinite(record.expiresAt) && typeof record.scope === 'string' &&
    typeof record.connection === 'string' && record.connection !== '';
}

/** A refusal the person reads, with a code the UI and tests can name. */
class GoogleSignInError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'GoogleSignInError';
    this.code = code;
  }
}

/** Where a Google Workspace administrator reads how to allow Cellucid. */
export const GOOGLE_ADMIN_HELP = Object.freeze({
  url: 'https://docs.cellucid.com/en/latest/user_guide/web_app/b_data_loading/16_private_drive_onedrive.html#google-workspace-accounts-administrator-approval',
  label: 'How an administrator allows Cellucid',
});

function signInFailure(message, code, { final = false, retryAction = null, help = null, prompt = null } = {}) {
  const error = new GoogleSignInError(message, code);
  if (retryAction !== null) error.retryAction = retryAction;
  if (help !== null) error.help = help;
  // How the next sign-in asks Google (`prompt`): another account to choose.
  if (prompt !== null) error.prompt = prompt;
  return final ? finalSignInFailure(error) : error;
}

/**
 * What an error of Google's window means, for the person, and what is
 * offered next (`google-window.js` lists them): the OAuth error of a token
 * answer (`access_denied`, `admin_policy_enforced`, …), what Google's own
 * script said of the window it opened (`popup_closed`,
 * `popup_failed_to_open`), or `script_blocked`. Google shows "Access
 * blocked" (its administrator's policy) in its own window, which the person
 * may close instead: that comes back as a closed window, so its message
 * names both.
 *
 * @param {string} error
 * @returns {GoogleSignInError}
 */
function describeGoogleError(error) {
  switch (error) {
    case 'access_denied':
      return signInFailure(
        'You declined Cellucid\'s request to read the Google Drive files you choose for it. Sign in again and allow it.',
        'sign-in-declined',
        { retryAction: 'Sign in again' }
      );
    case 'admin_policy_enforced':
      return signInFailure(
        'Your Google Workspace administrator does not allow Cellucid for this account. Ask them to allow it ' +
        '(the Cellucid documentation, "Google Workspace accounts: administrator approval", says how), or sign ' +
        'in with a personal Google account.',
        'sign-in-admin-policy',
        { retryAction: 'Use another account', help: GOOGLE_ADMIN_HELP, prompt: 'select_account' }
      );
    case 'org_internal':
    case 'invalid_client':
    case 'unauthorized_client':
    case 'redirect_uri_mismatch':
    case 'origin_mismatch':
      return signInFailure(
        `Google does not accept this site's sign-in (${error}). The problem is the site's, not your account's: ` +
        'open Cellucid at app.cellucid.com.',
        'sign-in-site-refused',
        { final: true }
      );
    case 'popup_failed_to_open':
      return signInFailure(
        'The browser blocked Google\'s sign-in window. Allow pop-ups for this site and try again.',
        'sign-in-popup-blocked'
      );
    case 'script_blocked':
      return signInFailure(
        'Google\'s sign-in could not be loaded: the network or a browser extension blocked accounts.google.com or apis.google.com.',
        'sign-in-script-blocked'
      );
    case 'popup_closed':
      return signInFailure(
        'Google\'s sign-in window was closed before it finished. If Google said "Access blocked", your ' +
        'organization\'s administrator does not allow Cellucid: sign in with a personal Google account, or ask ' +
        'them (the Cellucid documentation, "Google Workspace accounts: administrator approval", says how).',
        'sign-in-popup-closed',
        { help: GOOGLE_ADMIN_HELP }
      );
    default:
      return signInFailure(`Google sign-in did not finish (${error}).`, 'sign-in-failed');
  }
}

/**
 * Google's window while an attempt has it open: what `inWindow`'s work asks
 * of it. `signIn()` resolves with the token, kept for the tab; `pick(fileId)`
 * with the id of the file the person selected in Google's picker. Either
 * fails as a sign-in does (`GoogleSignInError`).
 *
 * @typedef {{signIn: () => Promise<string>, pick: (fileId: string) => Promise<string>}} GoogleWindow
 */

/**
 * @param {{config?: Object, steps?: import('./sign-in.js').SignInSteps, win?: Object,
 *   fetchImpl?: typeof fetch, now?: () => number}} [options]
 */
export function createGoogleAuth({
  config = PROVIDER_CONFIG.google,
  steps = getSignInSteps(),
  win = globalThis,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
} = {}) {
  let session = readSignInRecord(STORE_NAME, validRecord);
  // The token model has no refresh token: the sign-in ends with its token.
  setSignInExpiry(STORE_NAME, session?.expiresAt ?? null, now);
  /** How the next sign-in asks Google: '' (as Google decides), or to choose an account after one that cannot sign in. */
  let nextPrompt = '';
  /** The link of the window an attempt has open, or null: the next attempt closes it. */
  let openLink = null;

  /**
   * Why Google refuses this page's origin, or null. The API key's website
   * restriction and the client ID's JavaScript origins list the same
   * registered origins, matched exactly, port included: a public file and a
   * sign-in work on the same pages.
   */
  function whyNotThisOrigin() {
    const here = pageOrigin(win);
    if (config.registeredOrigins.includes(here)) return null;
    if (!isLocalOrigin(here)) return `Google Drive works on app.cellucid.com, not on ${here}.`;
    // A notebook widget frames the app from its web_source_url (by default
    // app.cellucid.com, a registered origin); `cellucid serve` opens in a tab
    // of its own.
    return embeddingOrigin(win) === null
      ? `Google Drive works on a local Cellucid server only on its default port, 8765 (this page is ${here}). ` +
        'Start it without --port, or open app.cellucid.com.'
      : `Google Drive works in a notebook viewer that loads the app from app.cellucid.com (the default web_source_url), ` +
        `or from a copy served at port 8765; this one loads it from ${here}.`;
  }

  /** Why public Drive files cannot be read on this page, or null. */
  function whyNoPublicAccess() {
    if (!config.apiKey) return 'Google Drive is not configured on this site yet.';
    return whyNotThisOrigin();
  }

  /** Why this page cannot sign in to Google, or null. */
  function whyNoSignIn() {
    if (!config.clientId || !config.apiKey || !config.projectNumber) {
      return 'Signing in to Google is not configured on this site yet.';
    }
    return whyNotThisOrigin();
  }

  /** The stored token while it has not expired, else null. */
  function validToken() {
    if (session === null) return null;
    if (now() >= session.expiresAt) return null;
    return session.accessToken;
  }

  /** Keep the sign-in the window answered with (`google-window.js`), asked for at `askedAt`. */
  function adopt(answer, askedAt) {
    if (typeof answer?.accessToken !== 'string' || answer.accessToken === '' || !Number.isFinite(Number(answer.expiresIn))) {
      throw new GoogleSignInError('Google did not return a sign-in.', 'sign-in-no-token');
    }
    if (!String(answer.scope ?? '').split(' ').includes(DRIVE_FILE_SCOPE)) {
      throw new GoogleSignInError(
        'Google did not grant access to the files you choose for Cellucid. Sign in again and allow it.',
        'sign-in-scope-denied'
      );
    }
    // Counted from when the token was asked for: it cannot have been issued earlier.
    session = {
      accessToken: answer.accessToken,
      expiresAt: askedAt + Number(answer.expiresIn) * 1000,
      scope: String(answer.scope),
      connection: createOpaqueId(),
    };
    writeSignInRecord(STORE_NAME, session);
    setSignInExpiry(STORE_NAME, session.expiresAt, now);
    return session.accessToken;
  }

  /**
   * The route this page's link takes (`window-link.js`): the channel in a tab
   * of its own, its window's messages when it is embedded, where the channel
   * is partitioned away from the window.
   */
  function linkRoute() {
    return embeddingOrigin(win) === null ? 'channel' : 'opener';
  }

  /** The page this one is embedded in, in parentheses, or nothing when the browser does not name it. */
  function embedderWords() {
    const top = embeddingOrigin(win);
    return top === null || top === '' ? '' : ` (${top})`;
  }

  /** What the person reads when `open()` gave this page no window. */
  function noWindow() {
    // A pop-up blocker gives no window; so does a browser to a page embedded
    // in an isolated one, while opening a window that cannot reach it.
    return embeddingOrigin(win) === null
      ? describeGoogleError('popup_failed_to_open')
      : new GoogleSignInError(
        `No sign-in window opened for Cellucid inside this page${embedderWords()}. ` +
        'Allow pop-ups, or open Cellucid in its own tab, such as app.cellucid.com.',
        'sign-in-popup-blocked'
      );
  }

  /** What the person reads when the window that opened never said hello. */
  function noAnswer() {
    return new GoogleSignInError(
      embeddingOrigin(win) === null
        ? 'Google\'s sign-in window did not answer. Close it and click the button again.'
        : `Google's sign-in window did not reach Cellucid inside this page${embedderWords()}. ` +
          'Open Cellucid in its own tab, such as app.cellucid.com.',
      'sign-in-no-answer'
    );
  }

  /** Sign in through the window of `link`: the token, kept. */
  async function windowSignIn(link, signal) {
    const askedAt = now();
    const answer = await link.request(signInRequest(nextPrompt), { signal });
    if (typeof answer?.error === 'string') {
      const error = describeGoogleError(answer.error);
      // An account that cannot sign in: the next attempt chooses one.
      nextPrompt = typeof error.prompt === 'string' ? error.prompt : nextPrompt;
      throw error;
    }
    const token = adopt(answer, askedAt);
    nextPrompt = '';
    return token;
  }

  /** Show Google's picker on `fileId` in the window of `link`: the id the person selected. */
  async function windowPick(link, fileId, signal) {
    const token = validToken();
    if (token === null) throw new GoogleSignInError('Google sign-in expired.', 'sign-in-expired');
    const answer = await link.request(pickRequest(fileId, token), { signal });
    if (typeof answer?.picked === 'string') return answer.picked;
    if (answer?.picked === null) {
      throw new GoogleSignInError(
        'Google\'s file picker was closed without choosing the file, so Cellucid cannot read it. ' +
        'If the picker showed no file, your Google account has no access to it: ask its owner to share it with you.',
        'drive-no-file-picked'
      );
    }
    if (answer?.error === 'script_blocked') throw describeGoogleError('script_blocked');
    throw new GoogleSignInError('Google\'s file picker returned no file.', 'drive-no-file-picked');
  }

  /**
   * One attempt, from the step's button: Google's window opens inside the
   * click, before anything is awaited, and `work` runs once it has said
   * hello. The window closes when the attempt ends, however it ends.
   *
   * @param {(googleWindow: GoogleWindow, signal: AbortSignal) => Promise<unknown>} work
   * @param {import('./sign-in.js').SignInAttempt} attempt
   */
  function windowAttempt(work, { signal, report }) {
    const earlier = openLink;
    const nonce = createLinkNonce();
    const link = pageEnd({ win, nonce, route: linkRoute() });
    openLink = link;
    const release = () => {
      link.close();
      if (openLink === link) openLink = null;
    };
    // The nonce rides in the fragment, which is sent to no server.
    const opened = win.open(`${pageOrigin(win)}${GOOGLE_WINDOW_PATH}#${nonce}`, '_blank', WINDOW_FEATURES);
    // The window of an earlier attempt would wait on a page that moved on.
    // It is told once this turn has opened its window, not before: a channel
    // message posted in a turn that goes on to open a window can be lost
    // (measured: 39_decisions_cross_origin_isolation.md).
    earlier?.close();
    if (opened === null || opened === undefined || opened.closed === true) {
      release();
      return Promise.reject(noWindow());
    }
    const silent = setTimeout(() => {
      if (!link.greeted) report(noAnswer());
    }, HELLO_WAIT_MS);
    // An attempt waiting on its window keeps nothing running (Node's timers can say so).
    silent?.unref?.();
    /** @type {GoogleWindow} */
    const googleWindow = Object.freeze({
      signIn: () => windowSignIn(link, signal),
      pick: fileId => windowPick(link, fileId, signal),
    });
    return awaitWithSignal(link.hello, signal)
      .then(() => work(googleWindow, signal))
      .finally(() => {
        clearTimeout(silent);
        release();
      });
  }

  /**
   * Run `work` with Google's window open, as one step the person takes with
   * one click: `work` signs in, shows the picker, or both, in that one
   * window, and what it resolves with ends the step. A failure it throws
   * offers the button again, as a failed sign-in does.
   *
   * @param {{kind: 'sign-in'|'expired'|'pick', text: string, subject?: string|null, signal?: AbortSignal|null,
   *   claims?: Array<Function>|null}} step
   *   `subject`: the file the work is about, when it is about one (requests
   *   join a step only for the same file); `claims`: the asking reader's
   *   claims of the wait (`SignInSteps.request`)
   * @param {(googleWindow: GoogleWindow, signal: AbortSignal) => Promise<unknown>} work
   * @returns {Promise<unknown>} What `work` resolved with
   */
  function inWindow({ kind, text, subject = null, signal = null, claims = null }, work) {
    const refusal = whyNoSignIn();
    if (refusal !== null) return Promise.reject(new GoogleSignInError(refusal, 'sign-in-not-offered'));
    return steps.request({
      account: 'google',
      kind,
      subject,
      text,
      action: STEP_ACTIONS[kind],
      act: attempt => windowAttempt(work, attempt),
      signal,
      claims,
    });
  }

  /**
   * A valid token: the stored one, or one the person signs in for through
   * the step `kind` (`sign-in` or `expired`).
   *
   * @param {{kind?: 'sign-in'|'expired', text?: string, signal?: AbortSignal|null, claims?: Array<Function>|null}} [options]
   *   `claims`: the asking reader's claims of the wait (`SignInSteps.request`)
   * @returns {Promise<string>}
   */
  async function authorize({ kind = 'sign-in', text = 'Sign in to Google to open this file.', signal = null, claims = null } = {}) {
    const token = validToken();
    if (token !== null) return token;
    return /** @type {Promise<string>} */ (inWindow({ kind, text, signal, claims }, googleWindow => googleWindow.signIn()));
  }

  /**
   * Forget the sign-in, and revoke the token at Google.
   *
   * @returns {Promise<boolean>} Whether Google revoked it (true with nothing to revoke)
   */
  function signOut() {
    const token = session?.accessToken ?? null;
    session = null;
    try {
      removeSignIn(STORE_NAME);
    } catch {
      // Nothing stored that could be read back either.
    }
    if (token === null) return Promise.resolve(true);
    // A form body is a simple request (no preflight); sent even when the page
    // closes right after. A revocation that fails leaves a token that expires
    // within its hour, which the caller says.
    return (async () => {
      try {
        // Raw fetch: a keepalive revocation that outlives the page, never ended as stalled.
        const response = await fetchImpl(REVOKE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }).toString(),
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          keepalive: true,
        });
        return response.ok;
      } catch {
        return false;
      }
    })();
  }

  /** Signed in now (a token that has not expired). */
  function signedIn() {
    return validToken() !== null;
  }

  /** A name of this sign-in's own, made when the person signed in; null when not signed in now. */
  function connection() {
    return signedIn() ? session.connection : null;
  }

  /** The token Google refused (HTTP 401): it is forgotten, and the next read asks again. */
  function refused(token) {
    if (session?.accessToken === token) {
      session = null;
      try {
        removeSignIn(STORE_NAME);
      } catch {
        // as above
      }
    }
  }

  return Object.freeze({
    whyNoPublicAccess,
    whyNoSignIn,
    validToken,
    authorize,
    inWindow,
    signOut,
    signedIn,
    connection,
    refused,
    get apiKey() {
      return config.apiKey;
    },
  });
}

let google = null;

/** The page's Google sign-in. */
export function getGoogleAuth() {
  google ??= createGoogleAuth();
  return google;
}
