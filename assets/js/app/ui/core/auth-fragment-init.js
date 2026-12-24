/**
 * Take a GitHub sign-in's answer out of the page address, and put back the
 * address the tab left for GitHub, before anything else runs.
 *
 * A sign-in goes through the Cellucid GitHub service with the page's site and
 * path only: the rest of the address (what is open, with any access key its
 * link carries) stays in the tab (`app/community-annotations/github-auth.js`
 * `signIn`: its `sessionStorage`, beside the sign-in's random state). The
 * service sends the browser back with the state and the token, or an error,
 * in the fragment
 * (`#cellucid_github_state=…&cellucid_github_auth=1&cellucid_github_token=…`).
 *
 * The answer moves into the page's memory (`window.cellucidGitHubSignIn`,
 * read once by `completeSignInFromRedirect`) and leaves the address first:
 * the module that adopts it runs only once the module graph has loaded, and a
 * startup that fails before would leave the token in the address bar and in
 * that history entry. Then the address the tab left takes its place in the
 * same history entry, with no reload.
 *
 * That address is put back only for the answer to the sign-in this tab
 * started, known by its state: a link can carry any answer, so nothing in it
 * chooses an address or a sign-in. The tab forgets both either way: one
 * answer per sign-in.
 *
 * It runs after `connect-fragment.js`, which takes its own part of a fragment
 * and leaves the rest, and before every script that reads what the address
 * opens (`preconnect-init.js`, `ga-init.js`, the app). The names are those of
 * `worker-contract.js` and `github-auth.js` (a classic script cannot import
 * them; a contract test keeps them equal).
 */
(() => {
  const { hash, pathname, search } = window.location;
  if (!/^#(?:.*&)?cellucid_github_(?:auth|token|token_expires_in|error)=/.test(hash)) return;
  const pending = 'cellucid:github-app-auth:pending';
  const answer = hash.slice(1);
  const states = new URLSearchParams(answer).getAll('cellucid_github_state');
  let started = null;
  try {
    const kept = window.sessionStorage.getItem(pending);
    window.sessionStorage.removeItem(pending);
    started = JSON.parse(kept);
  } catch {
    // The tab keeps nothing (any more): the answer is not one it can know.
  }
  const startedHere = typeof started?.state === 'string' && states.length === 1 && states[0] === started.state;
  Object.defineProperty(window, 'cellucidGitHubSignIn', {
    configurable: true,
    enumerable: false,
    value: Object.freeze({ answer, startedHere }),
    writable: false,
  });
  const show = address => window.history.replaceState(window.history.state, '', address);
  show(`${pathname}${search}`);
  if (startedHere) show(started.address);
})();
