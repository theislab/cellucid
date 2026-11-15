/**
 * What the app and Google's sign-in window agree on: where the window's page
 * is, what the app may ask of it, and what it answers. The window
 * (`assets/auth/google.html`, `google-window-page.js`) is the only page of
 * the site that runs Google's scripts; the app (`google.js`) talks to it over
 * a link (`window-link.js`).
 *
 * Two requests:
 *
 * - `{ask: 'sign-in', prompt}` → `{accessToken, expiresIn, scope}`, or
 *   `{error}`: Google's own error (`access_denied`, …), `popup_closed` or
 *   `popup_failed_to_open` for Google's window, `script_blocked` when
 *   Google's script did not load.
 * - `{ask: 'pick', fileId, accessToken}` → `{picked: <id>}`, `{picked: null}`
 *   when the picker was closed without a choice, or `{error}`
 *   (`script_blocked`, `no_file`).
 *
 * The window asks Google for one scope with the site's own client, whatever
 * a request says: a request names only how to ask (`prompt`) and which file
 * to show.
 *
 * @module data/sources/auth/google-window
 */

/**
 * The window's page. A host that serves the site cross-origin isolated
 * leaves this one path out: Google's sign-in window must find its opener, and
 * Google's picker is a frame that carries no embedder policy
 * (39_decisions_cross_origin_isolation.md).
 */
export const GOOGLE_WINDOW_PATH = '/assets/auth/google.html';

/** The one permission Cellucid asks of Google: the files the person chooses for it. */
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

/** How a sign-in may ask Google: as Google decides, or to choose an account. */
const PROMPTS = Object.freeze(['', 'select_account']);

/** The shape of a Drive file id. */
const FILE_ID = /^[A-Za-z0-9_-]{10,}$/;

/**
 * The request to sign in.
 *
 * @param {string} prompt - '' or `select_account`
 * @returns {{ask: 'sign-in', prompt: string}}
 */
export function signInRequest(prompt) {
  return { ask: 'sign-in', prompt };
}

/**
 * The request to show Google's file picker on one file.
 *
 * @param {string} fileId
 * @param {string} accessToken - The sign-in the picker grants the file to
 * @returns {{ask: 'pick', fileId: string, accessToken: string}}
 */
export function pickRequest(fileId, accessToken) {
  return { ask: 'pick', fileId, accessToken };
}

/**
 * A request as the window takes it: one of the two above with every field of
 * the shape it must have, or null. The window acts on nothing else.
 *
 * @param {unknown} ask
 * @returns {{ask: 'sign-in', prompt: string}|{ask: 'pick', fileId: string, accessToken: string}|null}
 */
export function readGoogleRequest(ask) {
  if (ask === null || typeof ask !== 'object') return null;
  const request = /** @type {Record<string, unknown>} */ (ask);
  if (request.ask === 'sign-in') {
    return typeof request.prompt === 'string' && PROMPTS.includes(request.prompt)
      ? signInRequest(request.prompt)
      : null;
  }
  if (request.ask === 'pick') {
    const { fileId, accessToken } = request;
    return typeof fileId === 'string' && FILE_ID.test(fileId) && typeof accessToken === 'string' && accessToken !== ''
      ? pickRequest(fileId, accessToken)
      : null;
  }
  return null;
}
