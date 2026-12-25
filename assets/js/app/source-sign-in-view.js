/**
 * Shows the sign-in steps a data source waits on (`data/sources/auth/
 * sign-in.js`) in two places, both calm and non-modal:
 *
 * - **One line under the address bar** in the Session panel: "Private file
 *   on Google Drive. [Sign in to Google] (i)". The (i) says what Cellucid
 *   gets, where the data goes, what is kept and how to revoke it.
 * - **A notification with the same button**, for when the panel is closed or
 *   the startup overlay covers the viewer.
 *
 * With no step waiting, the same line says which accounts are signed in in
 * this tab ("Signed in to Google") with **Sign out**, which forgets each
 * sign-in (`token-store.js`, through the account's own sign-out, which also
 * revokes a Google token) and drops every read that used it
 * (`revokeSourceAccess`), so the next read asks again. Then whoever shows
 * this is told which accounts were signed out (`onSignedOut`: the question
 * of what this browser keeps of their files, `sign-out-question.js`). The line follows the
 * token store (`onSignInChange`): it hides once a sign-in expires, and names
 * one made or renewed elsewhere.
 *
 * The button takes the step inside the click, so a sign-in window opens. A
 * step under way says so and keeps its button, in both places: taking it
 * again opens the window again, since nothing tells this page that a window
 * was closed. A step whose attempt did not finish (a pop-up blocked, a
 * sign-in declined) says why and offers the button again: labeled for what
 * the next attempt does ("Use another account" where this account's
 * organization lets only an administrator approve Cellucid), with a link to
 * what to do about it (`help`) beside the line's text.
 *
 * @module app/source-sign-in-view
 */

import { getSignInSteps } from '../data/sources/auth/sign-in.js';
import { onSignInChange } from '../data/sources/auth/token-store.js';
import { getGoogleAuth } from '../data/sources/auth/google.js';
import { getMicrosoftAuth } from '../data/sources/auth/microsoft.js';
import { revokeSourceAccess } from '../data/sources/access.js';
import { renderInfoTip } from './ui/components/info-tips.js';
import { writeText } from './utils/dom-utils.js';

/** The (i) tip of each account's step. */
const ACCOUNTS = Object.freeze({
  google: Object.freeze({ tip: 'sign-in-google' }),
  microsoft: Object.freeze({ tip: 'sign-in-microsoft' }),
});

/**
 * The accounts a signed-in line can name: what it is called, its sign-in,
 * the sources that read with it, and its (i).
 */
const SIGNED_IN = Object.freeze([
  Object.freeze({
    name: 'Google', auth: () => getGoogleAuth(), providers: ['gdrive'], tip: 'sign-in-google',
    notRevoked: 'Signed out of Google here, but Google could not be reached to revoke the sign-in: it stops working when it expires, within the hour.',
  }),
  Object.freeze({
    name: 'Microsoft', auth: () => getMicrosoftAuth(), providers: ['onedrive'], tip: 'sign-in-microsoft',
    notRevoked: 'Signed out of Microsoft here. Microsoft offers no way for Cellucid to revoke its sign-in: it stops working when it expires, within the hour.',
  }),
]);

function signedInAccounts() {
  return SIGNED_IN.filter(account => {
    try {
      return account.auth().signedIn();
    } catch {
      return false;
    }
  });
}

/** The one short line a step is said in: what is needed, or, under way, where to go on. */
function lineText(step) {
  if (step.problem !== null) return `${step.text} ${step.problem}`;
  if (step.working) return 'Finish in the window that opened.';
  return step.text;
}

/**
 * Show every sign-in step of the page.
 *
 * @param {{notifications: import('../utils/notices.js').NoticeCards, onSignedOut?: (accounts: import('./sign-out-question.js').SignedOutAccount[]) => void,
 *   documentRef?: Document, steps?: import('../data/sources/auth/sign-in.js').SignInSteps}} options
 * @returns {() => void} Stop showing them
 */
export function showSourceSignIn({ notifications, onSignedOut = () => {}, documentRef = document, steps = getSignInSteps() }) {
  const line = documentRef.getElementById('data-sign-in-step');
  const text = documentRef.getElementById('data-sign-in-text');
  const button = documentRef.getElementById('data-sign-in-btn');
  const tooltip = documentRef.getElementById('data-sign-in-info-tooltip');
  const help = documentRef.getElementById('data-sign-in-help');
  const hasLine = line !== null && text !== null && button !== null;
  let shown = null;
  /** The notification each step is shown in, the words it was shown with, and whether its button was taken. */
  const notices = new Map();

  const onClick = () => {
    if (shown !== null) {
      steps.run(shown.id);
      return;
    }
    // Sign out of every account the line names; a sign-in the provider did
    // not revoke is said, never left silent.
    const accounts = signedInAccounts();
    for (const account of accounts) {
      void account.auth().signOut().then(revoked => {
        if (!revoked) notifications.warning(account.notRevoked, { category: 'connectivity', duration: 8000 });
      });
      for (const provider of account.providers) revokeSourceAccess(provider);
    }
    renderLine(null);
    if (accounts.length > 0) onSignedOut(accounts);
  };
  button?.addEventListener('click', onClick);

  function renderHelp(link) {
    if (help === null) return;
    help.hidden = link === null;
    if (link === null) return;
    help.href = link.url;
    writeText(help, link.label);
  }

  function renderLine(step) {
    if (!hasLine) return;
    renderHelp(step?.help ?? null);
    if (step === null) {
      const accounts = signedInAccounts();
      line.hidden = accounts.length === 0;
      if (accounts.length === 0) return;
      text.textContent = `Signed in to ${accounts.map(account => account.name).join(' and ')}`;
      writeText(button, 'Sign out');
      if (tooltip !== null && tooltip.dataset.infoTip !== accounts[0].tip) renderInfoTip(tooltip, accounts[0].tip);
      return;
    }
    line.hidden = false;
    text.textContent = lineText(step);
    writeText(button, step.action);
    const tip = ACCOUNTS[step.account]?.tip ?? null;
    if (tooltip !== null && tip !== null && tooltip.dataset.infoTip !== tip) renderInfoTip(tooltip, tip);
  }

  function renderNotices(list) {
    const live = new Set(list.map(step => step.id));
    for (const [id, notice] of notices) {
      if (live.has(id)) continue;
      notices.delete(id);
      if (notifications.hasNotification(notice.id)) notifications.dismiss(notice.id);
    }
    for (const step of list) {
      // The line's words, shown again whenever they change, and again once
      // its own button was taken (which dismisses a notification): a step
      // under way stays one click away, since nothing tells this page that
      // its window was closed.
      const message = lineText(step);
      const notice = notices.get(step.id);
      if (notice !== undefined && notice.message === message && !notice.taken) continue;
      if (notice !== undefined && notifications.hasNotification(notice.id)) notifications.dismiss(notice.id);
      const shownNotice = {
        message,
        taken: false,
        id: notifications.info(message, {
          category: 'connectivity',
          duration: 0,
          action: {
            label: step.action,
            run: () => {
              shownNotice.taken = true;
              steps.run(step.id);
            },
          },
        }),
      };
      notices.set(step.id, shownNotice);
    }
  }

  const stop = steps.subscribe(list => {
    shown = list.at(-1) ?? null;
    renderLine(shown);
    renderNotices(list);
  });
  // A sign-in that expires, or one stored or removed elsewhere, changes what
  // the line says while no step is waiting.
  const stopSignIns = onSignInChange(() => {
    if (shown === null) renderLine(null);
  });
  const initial = steps.list();
  shown = initial.at(-1) ?? null;
  renderLine(shown);
  renderNotices(initial);

  return () => {
    stop();
    stopSignIns();
    button?.removeEventListener('click', onClick);
    for (const notice of notices.values()) {
      if (notifications.hasNotification(notice.id)) notifications.dismiss(notice.id);
    }
    notices.clear();
  };
}
