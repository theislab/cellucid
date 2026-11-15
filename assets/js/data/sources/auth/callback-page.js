/**
 * The page Microsoft's sign-in returns to (`assets/auth/callback.html`). It
 * hands Microsoft's answer, the authorization code or an error, to the
 * Cellucid tab that opened the sign-in, over the attempt's link
 * (`window-link.js`): the `state` in its address names the link, the tab
 * asks for the answer, and this window closes once the tab ends the link. It
 * speaks on the link's channel only: Microsoft's pages, or an organization's
 * own sign-in before them, may have cut this window off from its opener. It
 * removes the code and `state` from its own address, keeps nothing, loads
 * nothing else, and redeems nothing: the opener alone holds the verifier the
 * code is redeemed with.
 *
 * @module data/sources/auth/callback-page
 */

import { CALLBACK_ANSWER } from './microsoft.js';
import { isLinkNonce, windowEnd } from './window-link.js';

/**
 * The message a callback address carries, or null: `{state, code}` or
 * `{state, error, errorDescription, errorSubcode}` (`errorSubcode`: Microsoft's
 * `error_subcode`, such as `cancel`, or null).
 *
 * @param {string} hash - The address's fragment (`#code=…&state=…`)
 * @returns {Object|null}
 */
export function callbackMessage(hash) {
  const fields = new URLSearchParams(String(hash).replace(/^#/, ''));
  const state = fields.get('state');
  if (state === null) return null;
  const code = fields.get('code');
  if (code !== null) return { state, code };
  return {
    state,
    error: fields.get('error') ?? 'unknown',
    errorDescription: fields.get('error_description') ?? '',
    errorSubcode: fields.get('error_subcode'),
  };
}

/**
 * Hand the answer `hash` carries to the tab that started its sign-in.
 *
 * @param {{win: Object, hash: string, show: (status: string) => void}} options
 *   `win`: the return page's window; `show`: what the window says
 * @returns {{close: () => void}|null} The link's end here, or null when the
 *   address carries no sign-in to finish
 */
export function serveCallback({ win, hash, show }) {
  const message = callbackMessage(hash);
  // A `state` that names no link is not a sign-in this site started.
  if (message === null || !isLinkNonce(message.state)) {
    show('There is no sign-in to finish here. You can close this window.');
    return null;
  }
  const { state, ...answer } = message;
  // A tab embedded in another site's page cannot hear this window.
  show('Finishing sign-in… If this window stays open, close it and open Cellucid in its own tab.');
  return windowEnd({
    win,
    nonce: state,
    routes: ['channel'],
    serve: ask => (ask?.ask === CALLBACK_ANSWER.ask ? answer : { error: 'bad_request' }),
    closed: () => {
      show(answer.code === undefined
        ? 'The sign-in did not finish; Cellucid says why. You can close this window.'
        : 'Signed in. You can close this window.');
      win.close();
    },
  });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const { hash } = window.location;
  history.replaceState(null, '', window.location.pathname);
  const status = document.getElementById('status');
  serveCallback({
    win: window,
    hash,
    show: text => {
      if (status) status.textContent = text;
    },
  });
}
