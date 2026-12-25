/**
 * Microsoft sign-in for OneDrive and SharePoint, with no server and no
 * third-party library: the authorization code flow with PKCE for a
 * single-page application, in a popup.
 *
 * 1. The button's click opens the popup, empty and of this site, inside the
 *    click; this page then makes the attempt's PKCE verifier and sends the
 *    popup to Microsoft's sign-in page (the `common` authority: personal and
 *    work or school accounts). Opened straight at Microsoft's address, the
 *    popup would be Safari's to hand to a Mac's single sign-on extension
 *    (Microsoft's, which an organization's Company Portal installs): Safari
 *    then signs in with the Mac's work account in a window nobody sees,
 *    renders Microsoft's answer there ("Need admin approval") and closes it,
 *    before any page of Cellucid's is reached. A popup opened on this site
 *    and then sent to Microsoft is an ordinary window: Microsoft's sign-in
 *    page, for any account.
 * 2. Microsoft sends the popup back to `assets/auth/callback.html`, which
 *    hands Microsoft's answer over the attempt's link (`window-link.js`,
 *    named by the attempt's `state`): this page asks for it, and ends the
 *    link once it has it, on which the popup closes. The link takes the
 *    channel, always: the popup comes back from pages of Microsoft's, or of
 *    an organization's own sign-in, any of which may cut it off from its
 *    opener, and a channel reaches this page all the same.
 * 3. This page redeems the code with the verifier it kept in memory: a
 *    single-page application needs no client secret, and none exists.
 *
 * Nothing is claimed about a popup the person closed. What a page can read
 * of a window it opened (`closed`) says only that the page no longer sees
 * it, which is also what the browser reports of a window that is still open
 * and cut off: by this page when it is cross-origin isolated, or by any page
 * the sign-in passes through (39_decisions_cross_origin_isolation.md). The
 * step under way keeps its button, and the attempt listens until the step
 * ends.
 *
 * A channel reaches only pages that share storage. A page embedded in another
 * site (a notebook's viewer) has storage of its own, so the popup's answer
 * never reaches it: Cellucid says so before opening the popup when it can
 * tell, and the popup's own page says so otherwise. Microsoft accepts plain
 * `http://` only for this computer's own addresses, and the browser computes
 * PKCE only on a secure page, so a plain `http://` page on another host is
 * refused first.
 *
 * Cellucid asks for `Files.Read` first: enough for personal accounts and the
 * files shared with them, and for a work account's own files. Reading a file
 * a colleague shared needs `Files.Read.All`, asked for only then; in most
 * organizations an administrator approves that once for everyone.
 *
 * The access token (about an hour) is kept for the tab in the shared sign-in
 * store (`sessionStorage`: it survives a reload of the tab). The refresh token
 * (24 hours for a single-page application, Microsoft's rule) is held in this
 * page's memory only, never stored: within the page a token is renewed
 * without a click until the refresh token ends; after a reload the stored
 * access token serves until it expires, and then the calm "Sign in again"
 * step asks for one. Microsoft offers no way for a single-page application to
 * revoke its own token: Sign out forgets both here, and the access token
 * lapses within its hour.
 *
 * @module data/sources/auth/microsoft
 */

import { PROVIDER_CONFIG } from '../provider-config.js';
import { embeddedInOtherSite, embeddingOrigin, pageOrigin } from './page-context.js';
import { createPkce } from './pkce.js';
import { finalSignInFailure, getSignInSteps } from './sign-in.js';
import { readSignInRecord, removeSignIn, setSignInExpiry, writeSignInRecord } from './token-store.js';
import { pageEnd } from './window-link.js';
import { abortReason } from '../../../utils/abort.js';
import { createOpaqueId } from '../../../utils/opaque-id.js';

const GRAPH = 'https://graph.microsoft.com';
const FILES_READ = `${GRAPH}/Files.Read`;
export const FILES_READ_ALL = `${GRAPH}/Files.Read.All`;
export const CALLBACK_PATH = '/assets/auth/callback.html';
/** The one request this page makes of the popup's return page: Microsoft's answer. */
export const CALLBACK_ANSWER = Object.freeze({ ask: 'answer' });
/** The sign-in window: one, which a second click brings back and sends to Microsoft again. */
const SIGN_IN_WINDOW = 'cellucid-microsoft-sign-in';
const SIGN_IN_WINDOW_FEATURES = 'popup=yes,width=520,height=680';
/** A single-page application's refresh token lasts 24 hours and is not extended (Microsoft's rule). */
const SPA_REFRESH_LIFETIME_MS = 24 * 60 * 60 * 1000;
const STORE_NAME = 'microsoft';

/** What is stored for the tab: the short-lived access token only, never the refresh token. */
const STORED_KEYS = Object.freeze(['accessToken', 'connection', 'expiresAt', 'scope']);

function validRecord(record) {
  return Object.keys(record).sort().join(',') === STORED_KEYS.join(',') &&
    typeof record.accessToken === 'string' && record.accessToken !== '' &&
    Number.isFinite(record.expiresAt) && typeof record.scope === 'string' &&
    typeof record.connection === 'string' && record.connection !== '';
}

/** The stored part of a sign-in. */
function storedRecord(session) {
  return { accessToken: session.accessToken, connection: session.connection, expiresAt: session.expiresAt, scope: session.scope };
}

/** A sign-in read back from the tab's store: no refresh token, which was never stored. */
function restoredSession(record) {
  return record === null ? null : { ...record, refreshToken: null, refreshExpiresAt: record.expiresAt };
}

/**
 * When a sign-in ends: its access token, or the 24 hours its refresh token
 * renews it for, whichever is later. Null for no sign-in.
 */
function signedInUntil(session) {
  if (session === null) return null;
  return session.refreshToken === null
    ? session.expiresAt
    : Math.max(session.expiresAt, session.refreshExpiresAt);
}

/** A refusal the person reads, with a code the UI and tests can name. */
class MicrosoftSignInError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'MicrosoftSignInError';
    this.code = code;
  }
}

/** Whether a granted scope list holds `scope` (Microsoft may answer short names). */
export function grantsScope(granted, scope) {
  const short = scope.replace(`${GRAPH}/`, '').toLowerCase();
  return String(granted).split(/\s+/).some(item => {
    const name = item.toLowerCase();
    return name === scope.toLowerCase() || name === short;
  });
}

/** Where a work or school account's administrator reads how to approve Cellucid. */
export const MICROSOFT_ADMIN_HELP = Object.freeze({
  url: 'https://docs.cellucid.com/en/latest/user_guide/web_app/b_data_loading/16_private_drive_onedrive.html#work-and-school-accounts-administrator-approval',
  label: 'How an administrator approves Cellucid',
});

/** The next attempt's button when the same account would only fail again. */
const OTHER_ACCOUNT = 'Use another account';

/** Microsoft Entra's sign-in errors (`AADSTS<n>`), by what they leave the person to do. */
const ADMIN_APPROVAL_CODES = new Set([90094, 90095, 90099, 65001]);
const NOT_ASSIGNED_CODES = new Set([50105]);
const POLICY_CODES = new Set([53000, 53001, 53002, 53003, 530032, 50097]);
const SITE_CODES = new Set([50011, 50194, 70001, 70011, 700016, 700054, 500113, 9002326, 9002331, 7000218]);
const TRANSIENT_CODES = new Set([90033, 50196, 50058]);

/** The organization Microsoft names in its answer ("An administrator of <name> has set a policy …"), or null. */
function organizationOf(description) {
  const named = /administrator of (.+?) (?:has|have) /i.exec(String(description ?? ''));
  return named === null ? null : named[1].trim();
}

function failure(message, code, { final = false, retryAction = null, help = null, prompt = null } = {}) {
  const error = new MicrosoftSignInError(message, code);
  if (retryAction !== null) error.retryAction = retryAction;
  if (help !== null) error.help = help;
  // How the next sign-in asks Microsoft (`prompt`): another account to choose.
  if (prompt !== null) error.prompt = prompt;
  return final ? finalSignInFailure(error) : error;
}

/**
 * What an error answer of Microsoft's sign-in means, for the person, and
 * what is offered next. `error` is the OAuth error (`access_denied`,
 * `invalid_request`, …), `description` Microsoft's text, which names the
 * `AADSTS<n>` code, and `subcode` its `error_subcode` (`cancel`).
 *
 * Returning from Microsoft's "Need admin approval" page without granting
 * comes back as a decline (`access_denied`, `cancel`, AADSTS65004), the same
 * answer as a person who declined, so that message names both.
 *
 * @param {string|null} error
 * @param {string} [description]
 * @param {string|null} [subcode]
 * @returns {MicrosoftSignInError}
 */
function describeMicrosoftError(error, description = '', subcode = null) {
  const code = Number(/AADSTS(\d+)/.exec(`${error ?? ''} ${description ?? ''}`)?.[1] ?? NaN);
  const organization = organizationOf(description);
  const yours = organization === null ? 'Your organization' : `Your organization (${organization})`;
  if (ADMIN_APPROVAL_CODES.has(code)) {
    return failure(
      `${yours} lets only an administrator approve Cellucid. Ask your IT administrator to approve it ` +
      '(the Cellucid documentation, "Work and school accounts: administrator approval", says how), or ' +
      'sign in with a personal Microsoft account.' +
      (code === 90095 ? ' If you sent Microsoft\'s approval request, sign in again once it is approved.' : ''),
      'sign-in-admin-approval',
      { retryAction: OTHER_ACCOUNT, help: MICROSOFT_ADMIN_HELP, prompt: 'select_account' }
    );
  }
  if (NOT_ASSIGNED_CODES.has(code)) {
    return failure(
      `${yours} lets only the people it assigned use Cellucid, and this account is not one of them. Ask your ` +
      'IT administrator to assign you, or sign in with a personal Microsoft account.',
      'sign-in-not-assigned',
      { retryAction: OTHER_ACCOUNT, help: MICROSOFT_ADMIN_HELP, prompt: 'select_account' }
    );
  }
  if (POLICY_CODES.has(code)) {
    return failure(
      `${yours}'s sign-in policy does not let this browser or device sign in to Cellucid. Ask your IT ` +
      'administrator, or sign in with a personal Microsoft account.',
      'sign-in-policy',
      { retryAction: OTHER_ACCOUNT, help: MICROSOFT_ADMIN_HELP, prompt: 'select_account' }
    );
  }
  if (SITE_CODES.has(code) || error === 'unauthorized_client' || error === 'invalid_client') {
    return failure(
      `Microsoft does not accept this site's sign-in (${Number.isFinite(code) ? `AADSTS${code}` : error}). The ` +
      'problem is the site\'s, not your account\'s: open Cellucid at app.cellucid.com.',
      'sign-in-site-refused',
      { final: true }
    );
  }
  if (code === 65004 || error === 'access_denied' || subcode === 'cancel') {
    return failure(
      'Microsoft sign-in ended without Cellucid\'s permission. If you declined it, sign in again and accept. ' +
      'If Microsoft said "Need admin approval", your organization lets only an administrator approve ' +
      'Cellucid: ask your IT administrator (the Cellucid documentation, "Work and school accounts: ' +
      'administrator approval", says how), or sign in with a personal Microsoft account.',
      'sign-in-declined',
      { retryAction: 'Sign in again', help: MICROSOFT_ADMIN_HELP, prompt: 'select_account' }
    );
  }
  if (TRANSIENT_CODES.has(code) || error === 'temporarily_unavailable' || error === 'server_error') {
    return failure(`Microsoft could not finish the sign-in just now (${Number.isFinite(code) ? `AADSTS${code}` : error}). Try again.`, 'sign-in-failed');
  }
  return failure(`Microsoft sign-in did not finish (${Number.isFinite(code) ? `AADSTS${code}` : error}).`, 'sign-in-failed');
}

/**
 * @param {{config?: Object, steps?: import('./sign-in.js').SignInSteps, win?: Object,
 *   fetchImpl?: typeof fetch, now?: () => number}} [options]
 */
export function createMicrosoftAuth({
  config = PROVIDER_CONFIG.microsoft,
  steps = getSignInSteps(),
  win = globalThis,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
} = {}) {
  let session = restoredSession(readSignInRecord(STORE_NAME, validRecord));
  setSignInExpiry(STORE_NAME, signedInUntil(session), now);
  let renewing = null;
  /** How the next sign-in asks Microsoft: to choose an account, after one that cannot sign in. */
  let nextPrompt = null;

  const authority = () => config.authority || 'common';
  const redirectUri = () => `${win.location.origin}${CALLBACK_PATH}`;

  /** Why this page cannot sign in to Microsoft, or null. */
  function whyNoSignIn() {
    if (!config.clientId) return 'Signing in to Microsoft is not configured on this site yet.';
    if (win.isSecureContext === false) {
      return `Microsoft sign-in needs https:// or this computer's own address (localhost), not ${pageOrigin(win)}. ` +
        'Open app.cellucid.com.';
    }
    if (embeddedInOtherSite(win) === true) {
      return `Microsoft sign-in cannot reach Cellucid inside another site's page (${embeddingOrigin(win)}). ` +
        'Open Cellucid in its own tab, such as app.cellucid.com.';
    }
    return null;
  }

  function adopt(answer, askedAt, previous = null) {
    if (typeof answer?.access_token !== 'string' || !Number.isFinite(Number(answer.expires_in))) {
      throw new MicrosoftSignInError('Microsoft did not return a sign-in.', 'sign-in-no-token');
    }
    session = {
      accessToken: answer.access_token,
      expiresAt: askedAt + Number(answer.expires_in) * 1000,
      scope: String(answer.scope ?? ''),
      refreshToken: typeof answer.refresh_token === 'string' ? answer.refresh_token : null,
      // A renewal keeps the first sign-in's end: the 24 hours are not extended.
      refreshExpiresAt: previous?.refreshExpiresAt ?? askedAt + SPA_REFRESH_LIFETIME_MS,
      // A renewal is the same sign-in.
      connection: previous?.connection ?? createOpaqueId(),
    };
    writeSignInRecord(STORE_NAME, storedRecord(session));
    setSignInExpiry(STORE_NAME, signedInUntil(session), now);
    return session.accessToken;
  }

  async function tokenRequest(fields) {
    const askedAt = now();
    let response;
    try {
      // Raw fetch: a one-time code or a rotating refresh token, never abandoned as stalled nor sent twice.
      response = await fetchImpl(`https://login.microsoftonline.com/${authority()}/oauth2/v2.0/token`, {
        method: 'POST',
        // A form body is a simple request: no preflight.
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: config.clientId, ...fields }).toString(),
      });
    } catch {
      throw new MicrosoftSignInError('Microsoft\'s sign-in service could not be reached.', 'sign-in-unreachable');
    }
    let answer = null;
    try {
      answer = await response.json();
    } catch {
      answer = null;
    }
    if (!response.ok) {
      throw describeMicrosoftError(answer?.error ?? `HTTP ${response.status}`, answer?.error_description ?? '', answer?.error_subcode ?? null);
    }
    return { answer, askedAt };
  }

  function scopesFor(more) {
    return ['openid', 'offline_access', FILES_READ, ...(more ? [FILES_READ_ALL] : [])].join(' ');
  }

  /** Whether the stored sign-in grants the read of colleagues' files. */
  function hasWideAccess() {
    return session !== null && grantsScope(session.scope, FILES_READ_ALL);
  }

  /**
   * A valid access token without asking the person: the stored one, or one
   * renewed with the refresh token (one renewal for every caller at once).
   *
   * @param {{more?: boolean}} [options] - `more`: `Files.Read.All` is needed
   * @returns {Promise<string|null>}
   */
  async function silentToken({ more = false } = {}) {
    if (session === null) return null;
    if (more && !hasWideAccess()) return null;
    if (now() < session.expiresAt) return session.accessToken;
    if (session.refreshToken === null || now() >= session.refreshExpiresAt) return null;
    renewing ??= (async () => {
      const previous = session;
      try {
        const { answer, askedAt } = await tokenRequest({
          grant_type: 'refresh_token',
          refresh_token: previous.refreshToken,
          scope: scopesFor(grantsScope(previous.scope, FILES_READ_ALL)),
        });
        return adopt(answer, askedAt, previous);
      } catch {
        return null;
      }
    })().finally(() => {
      renewing = null;
    });
    return renewing;
  }

  /** Microsoft's sign-in address for one attempt. */
  function authorizeUrl(more, pkce) {
    const url = new URL(`https://login.microsoftonline.com/${authority()}/oauth2/v2.0/authorize`);
    url.search = new URLSearchParams({
      client_id: config.clientId,
      response_type: 'code',
      response_mode: 'fragment',
      redirect_uri: redirectUri(),
      scope: scopesFor(more),
      code_challenge: pkce.challenge,
      code_challenge_method: 'S256',
      state: pkce.state,
      ...(nextPrompt === null ? {} : { prompt: nextPrompt }),
    }).toString();
    return url.href;
  }

  /**
   * One attempt, from the step's button: the popup opens inside the click,
   * empty and of this site, before anything is awaited, then goes to
   * Microsoft; the code its return page hands over is redeemed here. The
   * attempt listens until the step ends (`signal`).
   *
   * @param {boolean} more
   * @param {import('./sign-in.js').SignInAttempt} attempt
   */
  function popupSignIn(more, { signal }) {
    const popup = win.open('', SIGN_IN_WINDOW, SIGN_IN_WINDOW_FEATURES);
    // A pop-up blocker answers with no window, or with one already closed.
    if (popup === null || popup === undefined || popup.closed === true) {
      return Promise.reject(new MicrosoftSignInError(
        'The browser blocked Microsoft\'s sign-in window. Allow pop-ups for this site, then click the button again.',
        'sign-in-popup-blocked'
      ));
    }
    // The window of an earlier attempt, still open, comes to the front.
    popup.focus?.();
    return createPkce().then(async pkce => {
      // The step ended while the verifier was made: the window has nothing to show.
      if (signal.aborted) {
        popup.close();
        throw abortReason(signal);
      }
      // The attempt's `state` names its link: the return page finds it in
      // the address Microsoft sends the popup back to. On the channel, which
      // reaches this page whatever the pages in between did to the popup.
      const link = pageEnd({ win, nonce: pkce.state, route: 'channel' });
      let answer;
      try {
        popup.location.replace(authorizeUrl(more, pkce));
        answer = await link.request(CALLBACK_ANSWER, { signal });
      } finally {
        // Ends the link, on which the return page closes its window.
        link.close();
      }
      try {
        if (typeof answer?.code !== 'string') {
          throw describeMicrosoftError(answer?.error ?? null, answer?.errorDescription ?? '', answer?.errorSubcode ?? null);
        }
        const redeemed = await tokenRequest({
          grant_type: 'authorization_code',
          code: answer.code,
          redirect_uri: redirectUri(),
          code_verifier: pkce.verifier,
          scope: scopesFor(more),
        });
        const token = adopt(redeemed.answer, redeemed.askedAt);
        nextPrompt = null;
        return token;
      } catch (error) {
        // An account that cannot sign in: the next attempt chooses one.
        nextPrompt = typeof error?.prompt === 'string' ? error.prompt : nextPrompt;
        throw error;
      }
    });
  }

  /**
   * A valid token: silently when possible, else through the step `kind`
   * (`sign-in`, `expired`, or `more-access` for colleagues' files).
   *
   * @param {{kind?: string, text?: string, more?: boolean, signal?: AbortSignal|null, claims?: Array<Function>|null}} [options]
   *   `claims`: the asking reader's claims of the wait (`SignInSteps.request`)
   * @returns {Promise<string>}
   */
  async function authorize({ kind = 'sign-in', text = 'Sign in with Microsoft to open this file.', more = false, signal = null, claims = null } = {}) {
    const token = await silentToken({ more });
    if (token !== null) return token;
    const refusal = whyNoSignIn();
    if (refusal !== null) throw new MicrosoftSignInError(refusal, 'sign-in-not-offered');
    return steps.request({
      account: 'microsoft',
      kind,
      text,
      action: kind === 'expired' ? 'Sign in again' : kind === 'more-access' ? 'Ask for access' : 'Sign in with Microsoft',
      act: attempt => popupSignIn(more, attempt),
      signal,
      claims,
    });
  }

  /** The token Microsoft refused (HTTP 401): renewed or asked for again next time. */
  function refused(token) {
    if (session?.accessToken === token) {
      session = { ...session, expiresAt: 0 };
      writeSignInRecord(STORE_NAME, storedRecord(session));
      setSignInExpiry(STORE_NAME, signedInUntil(session), now);
    }
  }

  /**
   * Forget the sign-in in this tab: the access token and the refresh token
   * held in memory. Microsoft offers a single-page application no revocation
   * of its own token; the access token lapses within its hour. Cellucid does
   * not sign the person out of Microsoft.
   *
   * @returns {Promise<boolean>} Whether the token was revoked: false whenever
   *   there was one (Microsoft cannot revoke it), which the caller says.
   */
  function signOut() {
    const hadToken = session !== null;
    session = null;
    try {
      removeSignIn(STORE_NAME);
    } catch {
      // Nothing stored that could be read back either.
    }
    return Promise.resolve(!hadToken);
  }

  /** Signed in now: a token that has not expired, or one that can be renewed. */
  function signedIn() {
    return session !== null && now() < signedInUntil(session);
  }

  return Object.freeze({
    whyNoSignIn,
    silentToken,
    authorize,
    hasWideAccess,
    refused,
    signOut,
    signedIn,
    /** A name of this sign-in's own, kept as it is renewed; null when not signed in now. */
    connection: () => (signedIn() ? session.connection : null),
  });
}

let microsoft = null;

/** The page's Microsoft sign-in. */
export function getMicrosoftAuth() {
  microsoft ??= createMicrosoftAuth();
  return microsoft;
}
