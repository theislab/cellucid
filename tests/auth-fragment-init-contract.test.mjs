/**
 * A GitHub sign-in and the page's address (`github-auth.js`, and
 * `app/ui/core/auth-fragment-init.js`, a classic script in the head).
 *
 * The address names what is open, with any access key its link carries. It
 * stays in the tab: the sign-in service is told the page's site and path and
 * a random state, and nothing else. The answer comes back in the fragment and
 * is taken out of the address before anything else runs, so a startup that
 * fails never leaves the token there (a page whose code does not load:
 * `browser/code-load-failure.spec.mjs`), and the address the tab left takes
 * its place: only for the answer to the sign-in this tab started, whatever a
 * link says. The walk through the page: `browser/community-annotation-walk.spec.mjs`.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  GitHubAuthSession, SIGN_IN_STATE_PARAM, SIGN_IN_STATE_STORAGE_KEY,
} from '../assets/js/app/community-annotations/github-auth.js';
import {
  AUTH_ERROR_PARAM, AUTH_FLAG_PARAM, AUTH_TOKEN_EXPIRES_PARAM, AUTH_TOKEN_PARAM,
} from '../assets/js/app/community-annotations/worker-contract.js';
import { pageAt, runHeadScript } from './helpers/head-script.mjs';
import { parsePage } from './helpers/parsed-page.mjs';
import { repositoryPath } from './helpers/source-files.mjs';

/** A signed link open on a page deployed under a path, spelled as no URL parser would write it back, with a fragment of its own. */
const LEFT = 'https://app.example/cellucid/?data=https%3a%2f%2Fbucket.example%2Fatlas.h5ad%3FX-Amz-Signature%3DSECRET&x=%7E+a&&annotations=lab/atlas@main#view=2&lower=%2f&tail=%FF&&empty=';
const SENT = 'https://app.example/cellucid/';
const TOKEN = `&${AUTH_FLAG_PARAM}=1&${AUTH_TOKEN_PARAM}=TOKEN&${AUTH_TOKEN_EXPIRES_PARAM}=28800`;
const refusal = message => `&${AUTH_FLAG_PARAM}=1&${AUTH_ERROR_PARAM}=${encodeURIComponent(message)}`;

/**
 * One browser tab: its `sessionStorage` (`refuses`: the browser keeps
 * nothing), and the page it opens at an address, on which the head script has
 * run. The page is the one the modules see until the next is opened.
 */
function openTab(t, { refuses = false } = {}) {
  const values = new Map();
  const refuse = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
  const sessionStorage = {
    getItem: refuses ? refuse : key => values.get(key) ?? null,
    setItem: refuses ? refuse : (key, value) => { values.set(key, String(value)); },
    removeItem: refuses ? refuse : key => { values.delete(key); },
  };
  const assigned = [];
  const previous = { window: globalThis.window, sessionStorage: globalThis.sessionStorage };
  t.after(() => Object.assign(globalThis, previous));
  return {
    values,
    assigned,
    open(href) {
      const page = pageAt(href);
      Object.assign(page.window, { sessionStorage });
      Object.assign(page.window.location, { assign: url => assigned.push(url) });
      runHeadScript('app/ui/core/auth-fragment-init.js', { window: page.window, URLSearchParams });
      Object.assign(globalThis, { window: page.window, sessionStorage });
      return page;
    },
  };
}

/** A sign-in session whose Worker answered as it should, and who GitHub was asked about. */
function authSession(t) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    asked.push(new Headers(init?.headers).get('Authorization'));
    return new Response('{"id":42,"login":"researcher"}', { status: 200 });
  });
  const auth = new GitHubAuthSession();
  auth._verifiedWorkerOrigin = auth.getWorkerOrigin();
  return { auth, asked };
}

/** Sign in from the page `tab` shows; the return address the service is given (its Worker adds the answer to it). */
async function leaveForGitHub(auth, tab) {
  await auth.signIn();
  return new URL(tab.assigned.at(-1)).searchParams.get('return_to');
}

test('signing in tells the service the page\'s site and path only, and the tab keeps the address', async t => {
  const { auth } = authSession(t);
  const tab = openTab(t);
  const page = tab.open(LEFT);
  const returnTo = await leaveForGitHub(auth, tab);
  const { state, address } = JSON.parse(tab.values.get(SIGN_IN_STATE_STORAGE_KEY));
  assert.match(state, /^[0-9a-f]{32}$/);
  assert.equal(returnTo, `${SENT}#${SIGN_IN_STATE_PARAM}=${state}`);
  assert.deepEqual([...new URL(tab.assigned[0]).searchParams.keys()], ['return_to']);
  assert.equal(address, LEFT);
  // The Back button from GitHub finds the entry it left as it was.
  assert.deepEqual(page.replaced, []);

  // A tab that can keep nothing does not leave: it could not find its way back.
  const closed = openTab(t, { refuses: true });
  closed.open(LEFT);
  await assert.rejects(auth.signIn(), { code: 'github-sign-in-storage-failed' });
  assert.deepEqual(closed.assigned, []);
});

test('back from GitHub, signed in or not, the page is at the address the tab left, byte for byte, in the same history entry', async t => {
  const { auth, asked } = authSession(t);
  const tab = openTab(t);
  for (const [answer, outcome] of [
    [TOKEN, null],
    [refusal('GitHub error: The user has denied your application access.'), 'GitHub error: The user has denied your application access.'],
    [refusal('bad_verification_code'), 'bad_verification_code'],
  ]) {
    tab.open(LEFT);
    const returnTo = await leaveForGitHub(auth, tab);
    const { window, replaced } = tab.open(`${returnTo}${answer}`);
    assert.equal(window.location.href, LEFT);
    // The token leaves first, and the entry keeps its state: nothing is added to the history.
    assert.deepEqual(replaced, [{ state: { kept: true }, url: '/cellucid/' }, { state: { kept: true }, url: LEFT }]);
    assert.equal(Object.keys(window).includes('cellucidGitHubSignIn'), false, 'not enumerable');
    assert.equal(tab.values.has(SIGN_IN_STATE_STORAGE_KEY), false, 'one answer per sign-in');
    if (outcome === null) assert.equal((await auth.completeSignInFromRedirect()).token, 'TOKEN');
    else await assert.rejects(auth.completeSignInFromRedirect(), { code: 'github-sign-in-refused', message: outcome });
    assert.equal(await auth.completeSignInFromRedirect(), null, 'read once');
    assert.equal(window.location.href, LEFT);
  }
  assert.deepEqual(asked, ['Bearer TOKEN']);
});

test('two tabs signing in at once each come back to their own address', async t => {
  const { auth } = authSession(t);
  const tabs = ['one', 'two'].map(name => ({ tab: openTab(t), address: `https://app.example/?dataset=${name}` }));
  for (const entry of tabs) {
    entry.tab.open(entry.address);
    entry.returnTo = await leaveForGitHub(auth, entry.tab);
  }
  for (const { tab, address, returnTo } of tabs.toReversed()) {
    assert.equal(tab.open(`${returnTo}${TOKEN}`).window.location.href, address);
  }
});

/**
 * Login CSRF, and a link that would choose where the page goes: the answer is
 * in the address fragment, which anyone can write into a link. A token is
 * adopted, and an address put back, only when the answer names the state of a
 * sign-in this tab started, so a link carrying someone else's token cannot
 * sign the person in as them (their votes and annotations would then be
 * written as that account).
 */
test('an answer to a sign-in this tab did not start signs nobody in, says nothing of its own and puts no address back', async t => {
  const { auth, asked } = authSession(t);
  const tab = openTab(t);
  const forged = async (href, why, opened = tab) => {
    const { window, replaced } = opened.open(href);
    assert.deepEqual(replaced.map(entry => entry.url), ['/cellucid/?dataset=x'], `${why}: only the answer leaves the address`);
    assert.equal(window.location.href, `${SENT}?dataset=x`, why);
    await assert.rejects(auth.completeSignInFromRedirect(), error => {
      assert.equal(error.code, 'github-sign-in-not-started-here', why);
      assert.doesNotMatch(error.message, /THEIRS/, why);
      return true;
    });
    assert.equal(auth.isAuthenticated(), false, why);
  };
  for (const answer of [TOKEN.replace('TOKEN', 'THEIRS'), refusal('THEIRS: sign in at https://elsewhere.example')]) {
    let state = null;
    const start = async () => {
      tab.open(LEFT);
      await auth.signIn();
      ({ state } = JSON.parse(tab.values.get(SIGN_IN_STATE_STORAGE_KEY)));
    };
    const link = named => `${SENT}?dataset=x#view=umap${named}${answer}`;
    await start();
    await forged(link(''), 'no state (a link someone made)');
    await start();
    await forged(link(`&${SIGN_IN_STATE_PARAM}=0123`), 'another state');
    await start();
    await forged(link(`&${SIGN_IN_STATE_PARAM}=${state}&${SIGN_IN_STATE_PARAM}=${state}`), 'the state twice');
    // The sign-in was answered once: the same link again is no answer, and neither is one in a tab that started none.
    await forged(link(`&${SIGN_IN_STATE_PARAM}=${state}`), 'the state is spent');
    await forged(link(`&${SIGN_IN_STATE_PARAM}=null`), 'nothing was started');
    await forged(link(`&${SIGN_IN_STATE_PARAM}=${state}`), 'the browser keeps nothing', openTab(t, { refuses: true }));
  }
  assert.deepEqual(asked, [], 'GitHub was never asked who the refused token is');
});

test('each field of an answer is the sign-in\'s wherever it stands, and any other fragment is left alone', t => {
  // The script cannot import the names of the Worker's contract.
  for (const field of [AUTH_FLAG_PARAM, AUTH_TOKEN_PARAM, AUTH_TOKEN_EXPIRES_PARAM, AUTH_ERROR_PARAM]) {
    for (const fragment of [`${field}=x`, `view=umap&${field}=x`]) {
      const { window } = openTab(t).open(`${SENT}?dataset=x#${fragment}`);
      assert.equal(window.location.href, `${SENT}?dataset=x`);
      assert.deepEqual({ ...window.cellucidGitHubSignIn }, { answer: fragment, startedHere: false });
    }
  }
  // The state a sign-in names travels with its answer; alone, it is none.
  for (const hash of [
    '', '#view=umap', '#payload=cellucid_github_token%3Dnot-a-field', '#xcellucid_github_token=1', `#${SIGN_IN_STATE_PARAM}=S1`,
  ]) {
    const { window, replaced } = openTab(t).open(`${SENT}?dataset=x${hash}`);
    assert.deepEqual(replaced, [], hash);
    assert.equal(Object.hasOwn(window, 'cellucidGitHubSignIn'), false, hash);
  }
});

test('the scripts that take an answer out of the address run before every other script file of the page', async () => {
  const page = parsePage(await readFile(repositoryPath('index.html'), 'utf8'));
  assert.deepEqual(
    page.querySelectorAll('script[src]').slice(0, 2).map(script => script.getAttribute('src').split('?')[0]),
    ['assets/js/app/agent/bridge/connect-fragment.js', 'assets/js/app/ui/core/auth-fragment-init.js'],
  );
});
