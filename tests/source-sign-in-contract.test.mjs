/**
 * The sign-ins of Google Drive and OneDrive, and the token rules every
 * sign-in of the app keeps (GitHub's too):
 *
 * - a token lives in the tab's `sessionStorage`, through one module
 *   (`data/sources/auth/token-store.js`), and nowhere else: no other module
 *   touches a storage API, and none logs;
 * - Google's token model and Microsoft's PKCE flow, each in a window of its
 *   own that hands its answer back over a link (`sign-in-window-link-contract`
 *   holds the link), against a browser's rules of windows and channels
 *   (`helpers/sign-in-windows.mjs`), fake Google Identity Services and
 *   Picker, and a fake Microsoft authorize page and token endpoint: no
 *   client secret, the verifier kept in memory, the code carried by the
 *   return page only, Google's scripts in Google's window only;
 * - the sign-in steps: one per account, its action run inside the click,
 *   waiting reads resumed, a failed attempt offered again, and nothing
 *   claimed about a window the person closed.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  TokenStoreError,
  readSignIn,
  readSignInRecord,
  removeSignIn,
  signInStorageKey,
  writeSignIn,
} from '../assets/js/data/sources/auth/token-store.js';
import { codeChallengeOf, createPkce } from '../assets/js/data/sources/auth/pkce.js';
import { SignInSteps } from '../assets/js/data/sources/auth/sign-in.js';
import { waitingOnPerson } from './helpers/person-wait.mjs';
import { GOOGLE_ADMIN_HELP, REVOKE_URL, createGoogleAuth } from '../assets/js/data/sources/auth/google.js';
import { DRIVE_FILE_SCOPE, GOOGLE_WINDOW_PATH } from '../assets/js/data/sources/auth/google-window.js';
import { GAPI_SCRIPT_URL, GIS_SCRIPT_URL, serveGoogleWindow } from '../assets/js/data/sources/auth/google-window-page.js';
import { createLinkNonce, isLinkNonce, pageEnd } from '../assets/js/data/sources/auth/window-link.js';
import {
  CALLBACK_PATH,
  FILES_READ_ALL,
  MICROSOFT_ADMIN_HELP,
  createMicrosoftAuth,
  grantsScope,
} from '../assets/js/data/sources/auth/microsoft.js';
import { callbackMessage, serveCallback } from '../assets/js/data/sources/auth/callback-page.js';
import { embeddedInOtherSite, embeddingOrigin } from '../assets/js/data/sources/auth/page-context.js';

import { parsePage } from './helpers/parsed-page.mjs';
import { SITE, fakeBrowser } from './helpers/sign-in-windows.mjs';
import { until } from './helpers/until.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOKEN = 'TOKEN-MARKER-91c2';

function installSessionStorage(t) {
  const values = new Map();
  const storage = {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { value: storage, configurable: true, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else delete globalThis.sessionStorage;
  });
  return values;
}

function jsFiles(dir) {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => {
    const relative = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return jsFiles(relative);
    return entry.name.endsWith('.js') ? [relative] : [];
  });
}

test('only the token store touches storage; no sign-in module logs or writes elsewhere', async () => {
  const files = [
    ...jsFiles('assets/js/data/sources/auth'),
    'assets/js/data/sources/access.js',
    'assets/js/data/sources/provider-config.js',
    'assets/js/data/sources/api-request.js',
    'assets/js/data/sources/providers/gdrive.js',
    'assets/js/data/sources/providers/onedrive.js',
    'assets/js/data/sources/providers/figshare.js',
    'assets/js/app/source-sign-in-view.js',
    'assets/js/app/community-annotations/github-auth.js',
  ];
  for (const file of files) {
    const source = await readFile(path.join(ROOT, file), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\blocalStorage\b|\bindexedDB\b|document\.cookie|caches\.open/, file);
    if (file !== 'assets/js/data/sources/auth/token-store.js') {
      assert.doesNotMatch(code, /\bsessionStorage\b/, `${file} stores through token-store.js only`);
    }
    if (file !== 'assets/js/data/sources/auth/sign-in.js' && !file.endsWith('github-auth.js')) {
      assert.doesNotMatch(code, /\bconsole\./, `${file} logs nothing`);
    }
    // No secret is ever configured or sent.
    assert.doesNotMatch(code, /client_secret|clientSecret/, file);
  }
});

test('one store holds every sign-in for the tab: GitHub keeps its key, Google and Microsoft have theirs', async t => {
  const values = installSessionStorage(t);
  assert.equal(signInStorageKey('github-app'), 'cellucid:github-app-auth:session');
  assert.equal(signInStorageKey('google'), 'cellucid:google-auth:session');
  assert.equal(signInStorageKey('microsoft'), 'cellucid:microsoft-auth:session');
  writeSignIn('google', '{"x":1}');
  assert.equal(readSignIn('google'), '{"x":1}');
  removeSignIn('google');
  assert.equal(values.size, 0);
  // A record that is not what its reader accepts is forgotten.
  writeSignIn('google', '{"accessToken": 1}');
  assert.equal(readSignInRecord('google', record => typeof record.accessToken === 'string'), null);
  assert.equal(values.size, 0);
});

test('a browser that refuses storage is said as a storage failure, never a crash', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() {
      throw new Error('blocked');
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else delete globalThis.sessionStorage;
  });
  assert.throws(() => readSignIn('google'), TokenStoreError);
  assert.equal(readSignInRecord('google', () => true), null);
});

test('PKCE: the S256 challenge of RFC 7636\'s example, and a fresh verifier per sign-in', async () => {
  assert.equal(await codeChallengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const [a, b] = await Promise.all([createPkce(), createPkce()]);
  assert.match(a.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a.verifier, b.verifier);
  assert.notEqual(a.state, b.state);
});

test('the callback page carries the code and state only', () => {
  assert.deepEqual(callbackMessage('#code=abc&state=s1&session_state=x'), { state: 's1', code: 'abc' });
  assert.deepEqual(
    callbackMessage('#error=access_denied&error_description=AADSTS65004&state=s2'),
    { state: 's2', error: 'access_denied', errorDescription: 'AADSTS65004', errorSubcode: null }
  );
  // Microsoft's answer to "Return to the application without granting consent".
  assert.deepEqual(
    callbackMessage('#error=access_denied&error_subcode=cancel&state=s3&error_description=AADSTS65004%3a+User+declined+to+consent+to+access+the+app.'),
    { state: 's3', error: 'access_denied', errorDescription: 'AADSTS65004: User declined to consent to access the app.', errorSubcode: 'cancel' }
  );
  assert.equal(callbackMessage('#nothing=1'), null);
});

test('sign-in steps: one per account and kind, run inside the click, a failed attempt offered again', async () => {
  const steps = new SignInSteps();
  const seen = [];
  steps.subscribe(list => seen.push(list));
  let attempts = 0;
  let finish;
  const act = () => {
    attempts += 1;
    if (attempts === 1) return Promise.reject(new Error('The window was closed.'));
    return new Promise(resolve => {
      finish = resolve;
    });
  };
  const first = steps.request({ account: 'google', kind: 'expired', text: 'Google sign-in expired.', action: 'Sign in again', act });
  const second = steps.request({ account: 'google', kind: 'expired', text: 'Google sign-in expired.', action: 'Sign in again', act });
  assert.equal(steps.list().length, 1, 'parallel reads share one step');
  const [step] = steps.list();
  steps.run(step.id);
  assert.equal(attempts, 1, 'the action runs inside the click, before any await');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(steps.list()[0].problem, 'The window was closed.');
  steps.run(step.id);
  finish(TOKEN);
  assert.deepEqual(await Promise.all([first, second]), [TOKEN, TOKEN]);
  assert.equal(steps.list().length, 0);
  for (const list of seen) assert.ok(!JSON.stringify(list).includes(TOKEN), 'a step never carries its token');
});

test('the page waits on the person while a sign-in step is open', async () => {
  const steps = new SignInSteps();
  assert.equal(waitingOnPerson(), false);
  let finish;
  const act = () => new Promise(resolve => {
    finish = resolve;
  });
  const pending = steps.request({ account: 'google', kind: 'expired', text: 'Google sign-in expired.', action: 'Sign in again', act });
  assert.equal(waitingOnPerson(), true, 'a step waits on the person');
  steps.run(steps.list()[0].id);
  finish(TOKEN);
  assert.equal(await pending, TOKEN);
  await Promise.resolve();
  assert.equal(waitingOnPerson(), false, 'the wait ends with the step');
});

test('sign-in steps: an attempt reported unfinished offers the button again and still ends the step when it signs in', async () => {
  const steps = new SignInSteps();
  const attempts = [];
  const act = attempt => new Promise(resolve => {
    attempts.push({ ...attempt, resolve });
  });
  const waiting = steps.request({ account: 'microsoft', kind: 'sign-in', text: 't', action: 'Sign in', act });
  const [step] = steps.list();
  steps.run(step.id);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].signal.aborted, false);
  attempts[0].report(Object.assign(new Error('The window was closed.'), { retryAction: 'Sign in again' }));
  assert.equal(steps.list()[0].problem, 'The window was closed.');
  assert.equal(steps.list()[0].working, false);
  assert.equal(steps.list()[0].action, 'Sign in again');
  // A second attempt; the first one's late report is not shown over it.
  steps.run(step.id);
  attempts[0].report(new Error('stale'));
  assert.equal(steps.list()[0].problem, null);
  assert.equal(steps.list()[0].working, true);
  // The first attempt signs in after all: the step ends, and every attempt is told.
  attempts[0].resolve(TOKEN);
  assert.equal(await waiting, TOKEN);
  assert.equal(steps.list().length, 0);
  assert.equal(attempts[0].signal.aborted, true);
  assert.equal(attempts[1].signal, attempts[0].signal);
  // A dismissed step tells its attempts too.
  const dismissed = steps.request({ account: 'google', kind: 'sign-in', text: 't', action: 'a', act });
  steps.run(steps.list()[0].id);
  steps.dismiss(steps.list()[0].id);
  await assert.rejects(dismissed, { name: 'AbortError', kind: 'user' });
  assert.equal(attempts.at(-1).signal.aborted, true);
});

test('sign-in steps: a step nobody waits for goes; a final failure ends it; a subject keeps steps apart', async () => {
  const steps = new SignInSteps();
  const controller = new AbortController();
  const waiting = steps.request({ account: 'microsoft', kind: 'sign-in', text: 't', action: 'a', act: async () => 1, signal: controller.signal });
  controller.abort(new DOMException('cancelled', 'AbortError'));
  await assert.rejects(waiting, error => error === controller.signal.reason);
  assert.equal(steps.list().length, 0);
  // (A step under way goes with its last waiter too: cancellation-and-errors-contract.)
  const finalError = Object.assign(new Error('Your organization must approve Cellucid.'), { final: true });
  const ended = steps.request({ account: 'microsoft', kind: 'more-access', text: 't', action: 'a', act: () => Promise.reject(finalError) });
  steps.run(steps.list()[0].id);
  await assert.rejects(ended, /must approve/);
  // What a step's action resolves with may be about one file: a request for
  // another file is another step, a request for the same file joins.
  const acts = [];
  const about = subject => steps.request({
    account: 'google', kind: 'sign-in', subject, text: 't', action: 'a',
    act: async () => {
      acts.push(subject);
      return `opened ${subject}`;
    },
  });
  const [first, same, other] = [about('FILE-A'), about('FILE-A'), about('FILE-B')];
  assert.equal(steps.list().length, 2);
  for (const step of steps.list()) steps.run(step.id);
  assert.deepEqual(await Promise.all([first, same, other]), ['opened FILE-A', 'opened FILE-A', 'opened FILE-B']);
  assert.deepEqual(acts, ['FILE-A', 'FILE-B']);
});

/**
 * A page at `origin`, in its own tab, or embedded in a page at `top`: its
 * address unreadable when it is another origin, named by `ancestorOrigins`
 * (Chromium, WebKit) or only by the referrer (Firefox).
 */
function placePage(win, { origin, top = null, named = 'ancestors' }) {
  win.location = { origin };
  win.self = win;
  if (top === null) {
    win.top = win;
    return win;
  }
  win.top = top === origin
    ? { location: { origin } }
    : { location: { get origin() { throw new DOMException('Blocked a frame', 'SecurityError'); } } };
  if (named === 'ancestors') win.location.ancestorOrigins = [top];
  win.document = { ...(win.document ?? {}), referrer: named === 'referrer' ? `${top}/lab/tree/analysis.ipynb` : '' };
  return win;
}

const GOOGLE_CONFIG = Object.freeze({
  clientId: 'client.apps.googleusercontent.com',
  apiKey: 'AIza-key',
  projectNumber: '123456',
  registeredOrigins: Object.freeze(['https://app.cellucid.com', 'http://127.0.0.1:8765', 'http://localhost:8765']),
});

const SIGNED_IN = Object.freeze({ access_token: TOKEN, expires_in: 3599, scope: DRIVE_FILE_SCOPE });

/** Google's revocation endpoint, answering that it revoked: a test that signs out asks no real host. */
const revokes = async () => new Response(null, { status: 200 });

/**
 * Google's own scripts as its window finds them once loaded: Identity
 * Services' token client and the Picker. `answers`: what Google answers each
 * sign-in with, in order (`{response}` or `{error}`); `picks`: what the
 * person does in each picker (`select`, `cancel`, `empty`, or the id of
 * another file), `select` when none is left.
 */
function installFakeGoogle(win, { answers = [], picks = [] } = {}) {
  const log = { requested: 0, prompts: [], clientOptions: null, fileIds: null, built: null, visible: false };
  const picker = {
    Response: { ACTION: 'action', DOCUMENTS: 'docs' },
    Action: { PICKED: 'picked', CANCEL: 'cancel' },
    Document: { ID: 'id' },
    ViewId: { DOCS: 'all' },
    DocsViewMode: { LIST: 'list' },
    DocsView: class {
      setFileIds(ids) {
        log.fileIds = ids;
        return this;
      }

      setMode() {
        return this;
      }
    },
    PickerBuilder: class {
      constructor() {
        this.options = {};
      }

      addView() { return this; }

      setOAuthToken(token) { this.options.token = token; return this; }

      setDeveloperKey(key) { this.options.key = key; return this; }

      setAppId(id) { this.options.appId = id; return this; }

      setTitle() { return this; }

      setCallback(callback) { this.callback = callback; return this; }

      build() {
        log.built = this.options;
        const callback = this.callback;
        return {
          setVisible(visible) {
            log.visible = visible;
            if (!visible) return;
            const pick = picks.shift() ?? 'select';
            queueMicrotask(() => callback(
              pick === 'cancel' ? { action: 'cancel' }
                : pick === 'empty' ? { action: 'picked', docs: [] }
                  : { action: 'picked', docs: [{ id: pick === 'select' ? log.fileIds : pick }] }
            ));
          },
        };
      }
    },
  };
  win.google = {
    picker,
    accounts: {
      oauth2: {
        initTokenClient: options => {
          log.clientOptions = options;
          return {
            requestAccessToken: (request = {}) => {
              log.requested += 1;
              log.prompts.push(request.prompt);
              const next = answers.shift() ?? { response: SIGNED_IN };
              queueMicrotask(() => (next.error ? options.error_callback(next.error) : options.callback(next.response)));
            },
          };
        },
      },
    },
  };
  win.gapi = { load: (name, { callback }) => callback() };
  return log;
}

/**
 * Google's window's page, loaded in the window `win` a page opened (its
 * address names the link): what it shows, in order, and its one button.
 */
function loadGoogleWindow(win, { config = GOOGLE_CONFIG, ...google } = {}) {
  const log = installFakeGoogle(win, google);
  const views = [];
  const served = serveGoogleWindow({ win, nonce: win.location.hash.slice(1), config, show: view => views.push(view) });
  return { log, views, served, button: () => views.at(-1)?.action ?? null };
}

/**
 * The person's part of one sign-in: the step's button in the app, then
 * **Continue to Google** in the window it opened, once that is offered.
 */
async function clickThrough(steps, page, google = {}) {
  steps.run(steps.list()[0].id);
  const win = page.children.at(-1);
  const helper = loadGoogleWindow(win, google);
  await until(() => helper.button() !== null, 'Google\'s window offering its button');
  assert.equal(helper.button().label, 'Continue to Google');
  assert.equal(helper.log.requested, 0, 'Google is asked nothing before the click in its window');
  helper.button().run();
  return { win, helper };
}

test('Google: not configured, or on an origin Google does not know, says so before any read or window', () => {
  const steps = new SignInSteps();
  const browser = fakeBrowser();
  const empty = createGoogleAuth({ config: { ...GOOGLE_CONFIG, clientId: '', apiKey: '' }, steps, win: browser.window() });
  assert.equal(empty.whyNoPublicAccess(), 'Google Drive is not configured on this site yet.');
  assert.equal(empty.whyNoSignIn(), 'Signing in to Google is not configured on this site yet.');
  const at = (origin, top = null) => createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: browser.window({ origin, top }) });
  // The registered origins: a public file and a sign-in both work, in a tab
  // or framed in a notebook widget (the app from app.cellucid.com, or a copy
  // on port 8765).
  for (const google of [at('https://app.cellucid.com'), at('http://localhost:8765'), at('http://127.0.0.1:8765', 'http://localhost:8888')]) {
    assert.equal(google.whyNoPublicAccess(), null);
    assert.equal(google.whyNoSignIn(), null);
  }
  // The API key's website restriction is the same list: a public file is
  // refused, with what to do, wherever a sign-in is.
  const refusals = new Map([
    [at('http://127.0.0.1:9000'),
      'Google Drive works on a local Cellucid server only on its default port, 8765 (this page is http://127.0.0.1:9000). ' +
      'Start it without --port, or open app.cellucid.com.'],
    [at('http://127.0.0.1:53124', 'http://localhost:8888'),
      'Google Drive works in a notebook viewer that loads the app from app.cellucid.com (the default web_source_url), ' +
      'or from a copy served at port 8765; this one loads it from http://127.0.0.1:53124.'],
    [at('http://192.168.1.20:8765'), 'Google Drive works on app.cellucid.com, not on http://192.168.1.20:8765.'],
    [at('https://hub.example.org', 'https://hub.example.org'), 'Google Drive works on app.cellucid.com, not on https://hub.example.org.'],
  ]);
  for (const [google, text] of refusals) {
    assert.equal(google.whyNoPublicAccess(), text);
    assert.equal(google.whyNoSignIn(), text);
  }
  assert.equal(browser.log.opens.length, 0);
});

test('the page context: where an embedded page sits, and when another site holds it', () => {
  const page = options => placePage({}, options);
  assert.equal(embeddingOrigin(page({ origin: 'https://app.cellucid.com' })), null);
  assert.equal(embeddedInOtherSite(page({ origin: 'https://app.cellucid.com' })), false);
  // JupyterLab at localhost embeds a viewer at 127.0.0.1: another site, by
  // ancestorOrigins or, in Firefox, by the referrer.
  for (const named of ['ancestors', 'referrer']) {
    const viewer = page({ origin: 'http://127.0.0.1:53124', top: 'http://localhost:8888', named });
    assert.equal(embeddingOrigin(viewer), 'http://localhost:8888');
    assert.equal(embeddedInOtherSite(viewer), true);
  }
  // The same host on another port is the same site; so is the same origin.
  assert.equal(embeddedInOtherSite(page({ origin: 'http://127.0.0.1:53124', top: 'http://127.0.0.1:8888' })), false);
  assert.equal(embeddedInOtherSite(page({ origin: 'https://hub.example.org', top: 'https://hub.example.org' })), false);
  // Another scheme is another site; two domain names cannot be told apart
  // without the public suffix list, nor a parent the browser does not name.
  assert.equal(embeddedInOtherSite(page({ origin: 'https://app.cellucid.com', top: 'http://app.cellucid.com' })), true);
  assert.equal(embeddedInOtherSite(page({ origin: 'https://app.cellucid.com', top: 'https://lab.example.org' })), null);
  assert.equal(embeddedInOtherSite(page({ origin: 'https://app.cellucid.com', top: 'https://lab.example.org', named: 'none' })), null);
});

test('Google: one click opens its window, one more there asks Google for drive.file only; the token is kept for the tab and revoked on sign-out', async t => {
  const values = installSessionStorage(t);
  const steps = new SignInSteps();
  const browser = fakeBrowser();
  // A cross-origin isolated tab: its window has no opener, and its handle says nothing true.
  const page = browser.window({ opens: 'cut-off' });
  let now = 1_000_000;
  const revocations = [];
  const fetchImpl = async (url, init) => {
    revocations.push({ url, init });
    return new Response(null, { status: 200 });
  };
  const google = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: page, fetchImpl, now: () => now });
  const authorized = google.authorize({ kind: 'sign-in', text: 'Private file on Google Drive.' });
  const [step] = steps.list();
  assert.deepEqual({ account: step.account, action: step.action, working: step.working }, { account: 'google', action: 'Sign in to Google', working: false });
  assert.equal(browser.log.opens.length, 0, 'nothing opens before the click');
  const { win, helper } = await clickThrough(steps, page);
  // The window opened inside the click, on this site, a new one for each attempt, its link's nonce in the fragment.
  assert.equal(browser.log.opens.length, 1);
  const address = new URL(browser.log.opens[0].url);
  assert.equal(`${address.origin}${address.pathname}`, `${SITE}${GOOGLE_WINDOW_PATH}`);
  assert.equal(isLinkNonce(address.hash.slice(1)), true);
  assert.equal(address.search, '');
  assert.equal(browser.log.opens[0].name, '_blank');
  assert.equal(await authorized, TOKEN);
  assert.equal(helper.log.requested, 1);
  // Google is asked with the site's client, for the one scope.
  assert.equal(helper.log.clientOptions.scope, DRIVE_FILE_SCOPE);
  assert.equal(helper.log.clientOptions.client_id, GOOGLE_CONFIG.clientId);
  const stored = JSON.parse(values.get('cellucid:google-auth:session'));
  const { connection } = stored;
  assert.deepEqual(stored, { accessToken: TOKEN, expiresAt: 1_000_000 + 3_599_000, scope: DRIVE_FILE_SCOPE, connection });
  // The sign-in has a name of its own, which says nothing of the account or the token.
  assert.equal(google.connection(), connection);
  assert.ok(connection.length >= 16 && !connection.includes(TOKEN));
  // The window is told to close, and closes; nothing of the sign-in was in an address or a window message.
  await until(() => win.closed, 'Google\'s window closed');
  assert.equal(browser.log.opens[0].url.includes(TOKEN), false);
  assert.deepEqual(browser.log.targets, [], 'an isolated tab and its window speak on the channel only');
  assert.equal(steps.list().length, 0);
  // A reload of the tab finds it; an expired one is not used.
  const reloaded = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: page, fetchImpl, now: () => now });
  assert.equal(reloaded.validToken(), TOKEN);
  assert.equal(reloaded.connection(), connection, 'the same sign-in after a reload');
  assert.equal(await reloaded.authorize(), TOKEN, 'signed in, no step and no window');
  assert.equal(browser.log.opens.length, 1);
  now += 3_599_000;
  assert.equal(reloaded.validToken(), null);
  assert.equal(reloaded.connection(), null, 'none once it expired');
  now -= 10;
  assert.equal(await reloaded.signOut(), true, 'revoked at Google');
  assert.equal(values.has('cellucid:google-auth:session'), false);
  // Revoked at Google's endpoint (RFC 7009), and sent even when the page closes.
  assert.equal(revocations.length, 1);
  assert.equal(revocations[0].url, REVOKE_URL);
  assert.equal(revocations[0].init.method, 'POST');
  assert.equal(revocations[0].init.body, `token=${TOKEN}`);
  assert.equal(revocations[0].init.keepalive, true);
  assert.equal(revocations[0].init.headers['Content-Type'], 'application/x-www-form-urlencoded');
});

test('Google: the same window signs in and then shows the picker on the one file, with the key, the project number and the token', async t => {
  installSessionStorage(t);
  const browser = fakeBrowser();
  const page = browser.window();
  const steps = new SignInSteps();
  const google = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: page });
  const work = async googleWindow => {
    const token = await googleWindow.signIn();
    return { token, picked: await googleWindow.pick('FILE-ID-1234') };
  };
  const granted = google.inWindow({ kind: 'sign-in', text: 'Private file on Google Drive.', subject: 'FILE-ID-1234' }, work);
  const { win, helper } = await clickThrough(steps, page);
  assert.deepEqual(await granted, { token: TOKEN, picked: 'FILE-ID-1234' });
  assert.equal(browser.log.opens.length, 1, 'one window for both');
  assert.equal(helper.log.fileIds, 'FILE-ID-1234');
  assert.deepEqual(helper.log.built, { token: TOKEN, key: GOOGLE_CONFIG.apiKey, appId: GOOGLE_CONFIG.projectNumber });
  await until(() => win.closed, 'Google\'s window closed');
  // Signed in already: the picker alone, in a window that asks for no second click.
  const again = google.inWindow({ kind: 'pick', text: 'Choose this file in Google\'s picker.', subject: 'FILE-ID-5678' },
    googleWindow => googleWindow.pick('FILE-ID-5678'));
  assert.equal(steps.list()[0].action, 'Open Google\'s picker');
  steps.run(steps.list()[0].id);
  const second = loadGoogleWindow(page.children.at(-1));
  assert.equal(await again, 'FILE-ID-5678');
  assert.equal(second.log.requested, 0, 'no sign-in is asked for');
  assert.equal(second.views.some(view => view.action), false);
  // The picker closed without the file, and a picker that returns none, are said; the step stays.
  for (const [pick, words] of [['cancel', /was closed without choosing the file/], ['empty', /returned no file/]]) {
    const refused = google.inWindow({ kind: 'pick', text: 't', subject: 'FILE-ID-5678' }, googleWindow => googleWindow.pick('FILE-ID-5678'));
    refused.catch(() => {});
    steps.run(steps.list()[0].id);
    loadGoogleWindow(page.children.at(-1), { picks: [pick] });
    await until(() => steps.list()[0].problem !== null, 'the picker\'s answer');
    assert.match(steps.list()[0].problem, words);
    steps.dismiss(steps.list()[0].id);
    await assert.rejects(refused, { name: 'AbortError', kind: 'user' });
  }
});

test('Google: where the page stands decides the route: the channel in a tab, its window\'s messages when embedded', async t => {
  const values = installSessionStorage(t);
  const cases = [
    // [what, the page, whether the sign-in arrives]
    ['a tab', { opens: 'window' }, true],
    ['an isolated tab', { opens: 'cut-off' }, true],
    ['a notebook viewer in a page of another site', { top: 'http://localhost:8888', partition: 'http://localhost:8888', opens: 'window' }, true],
    ['a page embedded in a page of its own site', { top: SITE, opens: 'window' }, true],
  ];
  for (const [what, place, arrives] of cases) {
    values.clear();
    const browser = fakeBrowser();
    const page = browser.window(place);
    const steps = new SignInSteps();
    const google = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: page });
    const authorized = google.authorize({ text: 'Private file on Google Drive.' });
    await clickThrough(steps, page);
    assert.equal(arrives && await authorized, TOKEN, what);
    const embedded = place.top !== undefined;
    // Embedded, every word goes between the page and its window, addressed to this origin; in a tab, none does
    // after the window's hello (which it says on every route it has, not knowing its page).
    assert.equal(browser.log.targets.every(target => target === SITE), true, what);
    assert.equal(browser.log.channelPosts.some(post => post.data.type === 'request'), !embedded, what);
    assert.equal(page.messageListeners, 0, `${what}: nothing listens once the step ended`);
  }
});

test('Google: no window, a window that never answers, and a page nothing can reach each say what happened and what to do', async t => {
  installSessionStorage(t);
  const steps = new SignInSteps();
  const attempt = place => {
    const browser = fakeBrowser();
    const page = browser.window(place);
    const google = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: page });
    const waiting = google.authorize();
    waiting.catch(() => {});
    steps.run(steps.list()[0].id);
    return { browser, page, waiting };
  };
  const dismiss = async waiting => {
    steps.dismiss(steps.list()[0].id);
    await assert.rejects(waiting, { name: 'AbortError', kind: 'user' });
  };
  // A pop-up blocker gives no window.
  let tried = attempt({ opens: 'blocked' });
  await tried.browser.idle();
  assert.equal(steps.list()[0].problem, 'The browser blocked Google\'s sign-in window. Allow pop-ups for this site and try again.');
  assert.equal(steps.list()[0].working, false);
  assert.equal(tried.page.messageListeners, 0);
  await dismiss(tried.waiting);
  // Embedded in an isolated page, the browser gives the page no window either, while one opens that cannot reach it.
  tried = attempt({ top: 'https://lab.example.org', partition: 'https://lab.example.org', opens: 'unreachable' });
  await tried.browser.idle();
  assert.equal(
    steps.list()[0].problem,
    'No sign-in window opened for Cellucid inside this page (https://lab.example.org). ' +
    'Allow pop-ups, or open Cellucid in its own tab, such as app.cellucid.com.'
  );
  await dismiss(tried.waiting);
  // A window that opened and never says hello: said once the wait is over, and the page keeps listening.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  tried = attempt({ opens: 'cut-off' });
  await tried.browser.idle();
  assert.equal(steps.list()[0].problem, null);
  assert.equal(steps.list()[0].working, true);
  t.mock.timers.tick(10_000);
  assert.equal(steps.list()[0].problem, 'Google\'s sign-in window did not answer. Close it and click the button again.');
  assert.equal(steps.list()[0].working, false);
  // The window's page arrives after all: its hello still links, and the sign-in ends the step.
  const late = loadGoogleWindow(tried.page.children.at(-1));
  await tried.browser.idle();
  late.button().run();
  assert.equal(await tried.waiting, TOKEN);
  assert.equal(steps.list().length, 0);
  // An embedded page whose window cannot reach it (the page it is embedded in is isolated, or its
  // own site's and isolated): the words name the page and say where it works.
  const embedded = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: tried.page, fetchImpl: revokes });
  await embedded.signOut();
  tried = attempt({ top: 'https://lab.example.org', partition: 'https://lab.example.org', opens: 'cut-off' });
  loadGoogleWindow(tried.page.children.at(-1));
  await tried.browser.idle();
  t.mock.timers.tick(10_000);
  assert.equal(
    steps.list()[0].problem,
    'Google\'s sign-in window did not reach Cellucid inside this page (https://lab.example.org). ' +
    'Open Cellucid in its own tab, such as app.cellucid.com.'
  );
  t.mock.timers.reset();
  await dismiss(tried.waiting);
});

test('Google: a refused scope and Google\'s own window closed are said, and the step stays to try again', async t => {
  installSessionStorage(t);
  const steps = new SignInSteps();
  const browser = fakeBrowser();
  const page = browser.window();
  const google = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: page });
  const problemAfter = async answers => {
    const waiting = google.authorize();
    waiting.catch(() => {});
    const { win } = await clickThrough(steps, page, { answers });
    await until(() => steps.list()[0].problem !== null, 'the window\'s answer');
    await until(() => win.closed, 'the window closed with its attempt');
    const [step] = steps.list();
    steps.dismiss(step.id);
    await assert.rejects(waiting, { name: 'AbortError', kind: 'user' });
    return step;
  };
  assert.match(
    (await problemAfter([{ response: { access_token: TOKEN, expires_in: 10, scope: 'email' } }])).problem,
    /did not grant access to the files you choose/
  );
  assert.match((await problemAfter([{ response: { expires_in: 10, scope: DRIVE_FILE_SCOPE } }])).problem, /did not return a sign-in/);
  assert.match(
    (await problemAfter([{ error: { type: 'popup_failed_to_open' } }])).problem,
    /blocked Google's sign-in window\. Allow pop-ups/
  );
  // Google's own window closed without a token (its script says so): the attempt ends, the step stays.
  const closed = await problemAfter([{ error: { type: 'popup_closed' } }]);
  assert.match(closed.problem, /^Google's sign-in window was closed before it finished\. If Google said "Access blocked", your organization's administrator does not allow Cellucid/);
  assert.equal(closed.help.url, GOOGLE_ADMIN_HELP.url);
  assert.equal(closed.action, 'Sign in to Google');
  assert.equal(closed.working, false);
});

test('Google: each sign-in error is said for what it is, with what to do next and the next attempt it offers', async t => {
  const values = installSessionStorage(t);
  const cases = [
    { error: 'access_denied', message: /^You declined Cellucid's request to read the Google Drive files you choose for it\. Sign in again and allow it\.$/, action: 'Sign in again', help: null, prompt: '' },
    { error: 'admin_policy_enforced', message: /^Your Google Workspace administrator does not allow Cellucid for this account\. Ask them to allow it .*or sign in with a personal Google account\.$/, action: 'Use another account', help: GOOGLE_ADMIN_HELP.url, prompt: 'select_account' },
    { error: 'org_internal', final: /Google does not accept this site's sign-in \(org_internal\)\. The problem is the site's, not your account's/ },
    { error: 'redirect_uri_mismatch', final: /\(redirect_uri_mismatch\)/ },
  ];
  for (const item of cases) {
    // Each case starts signed out.
    values.clear();
    const steps = new SignInSteps();
    const browser = fakeBrowser();
    const page = browser.window();
    const google = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: page });
    const authorized = google.authorize({ text: 'Private file on Google Drive.' });
    // Its outcome is asserted below; a final failure arrives before that.
    authorized.catch(() => {});
    const first = await clickThrough(steps, page, { answers: [{ response: { error: item.error } }] });
    if (item.final) {
      await assert.rejects(authorized, { code: 'sign-in-site-refused', message: item.final });
      assert.equal(steps.list().length, 0, 'a site problem ends the step: trying again would fail again');
      continue;
    }
    await until(() => steps.list()[0].problem !== null, 'Google\'s answer');
    const [step] = steps.list();
    assert.match(step.problem, item.message);
    assert.equal(step.action, item.action);
    assert.equal(step.help?.url ?? null, item.help);
    // The second attempt signs in, in a window of its own.
    const second = await clickThrough(steps, page);
    assert.equal(await authorized, TOKEN);
    assert.deepEqual([...first.helper.log.prompts, ...second.helper.log.prompts], ['', item.prompt],
      'an account that cannot sign in is followed by the account chooser');
  }
});

test('Google: taking the step again opens a new window and closes the first; a step that ends closes its window', async t => {
  installSessionStorage(t);
  const steps = new SignInSteps();
  const browser = fakeBrowser();
  const page = browser.window();
  const google = createGoogleAuth({ config: GOOGLE_CONFIG, steps, win: page, fetchImpl: revokes });
  const authorized = google.authorize();
  steps.run(steps.list()[0].id);
  const first = page.children.at(-1);
  loadGoogleWindow(first);
  await browser.idle();
  // The person lost the window, or closed it: nothing says so, and the button is still there.
  assert.equal(steps.list()[0].working, true);
  assert.equal(steps.list()[0].problem, null);
  const { win: second } = await clickThrough(steps, page);
  assert.notEqual(second, first);
  await until(() => first.closed, 'the first window told to close');
  assert.equal(await authorized, TOKEN);
  await until(() => second.closed, 'the second window closed');
  // A step dismissed, or one nobody waits for any more, closes the window it has open.
  await google.signOut();
  for (const leave of ['dismiss', 'withdraw']) {
    const stopped = new AbortController();
    const waiting = google.authorize({ signal: stopped.signal });
    steps.run(steps.list()[0].id);
    const win = page.children.at(-1);
    loadGoogleWindow(win);
    await browser.idle();
    if (leave === 'dismiss') steps.dismiss(steps.list()[0].id);
    else stopped.abort(new DOMException('The opening was cancelled.', 'AbortError'));
    await assert.rejects(waiting, { name: 'AbortError' });
    await until(() => win.closed, `the window closed (${leave})`);
    assert.equal(steps.list().length, 0);
  }
});

test('Google\'s window: nothing of Google loads before a request; it takes the two requests only, and asks Google what the site asks', async t => {
  const browser = fakeBrowser();
  const page = browser.window();
  const scripts = [];
  const serve = (google = null) => {
    const nonce = createLinkNonce();
    const link = pageEnd({ win: page, nonce, route: 'channel' });
    const win = browser.opened(page, { opener: false, hash: `#${nonce}` });
    win.document = {
      head: { appendChild: script => scripts.push(script) },
      createElement: () => ({}),
    };
    const views = [];
    const log = google === null ? null : installFakeGoogle(win, google);
    serveGoogleWindow({ win, nonce, config: GOOGLE_CONFIG, show: view => views.push(view) });
    return { link, win, views, log };
  };
  // Opened, and asked nothing: it says hello and waits; no script is asked for.
  let helper = serve();
  await helper.link.hello;
  await browser.idle();
  assert.deepEqual(scripts, []);
  assert.deepEqual(helper.views.map(view => view.status), ['Connecting to Cellucid…']);
  // A request it does not know, or one whose fields are not what they must be, is refused before anything loads.
  for (const ask of [
    { ask: 'token' },
    { ask: 'sign-in', prompt: 'consent' },
    { ask: 'sign-in' },
    { ask: 'pick', fileId: 'x', accessToken: TOKEN },
    { ask: 'pick', fileId: '../../etc/passwd', accessToken: TOKEN },
    { ask: 'pick', fileId: 'FILE-ID-1234', accessToken: '' },
    'sign-in',
    null,
  ]) {
    assert.deepEqual(await helper.link.request(ask), { error: 'bad_request' });
  }
  assert.deepEqual(scripts, []);
  // A sign-in loads Google's sign-in script, and only that one; a script that does not load is said.
  const blocked = helper.link.request({ ask: 'sign-in', prompt: '' });
  await until(() => scripts.length === 1, 'Google\'s sign-in script asked for');
  assert.equal(scripts[0].src, GIS_SCRIPT_URL);
  scripts[0].onerror();
  assert.deepEqual(await blocked, { error: 'script_blocked' });
  const pickBlocked = helper.link.request({ ask: 'pick', fileId: 'FILE-ID-1234', accessToken: TOKEN });
  await until(() => scripts.length === 2, 'Google\'s picker loader asked for');
  assert.equal(scripts[1].src, GAPI_SCRIPT_URL);
  scripts[1].onerror();
  assert.deepEqual(await pickBlocked, { error: 'script_blocked' });
  helper.link.close();
  await until(() => helper.win.closed, 'the window closed when told');
  // A request cannot widen what Google is asked: the client and the scope are the site's, whatever it carries.
  helper = serve({});
  const asked = helper.link.request({ ask: 'sign-in', prompt: 'select_account', scope: 'https://www.googleapis.com/auth/drive', client_id: 'other' });
  await until(() => helper.views.at(-1).action, 'the button');
  helper.views.at(-1).action.run();
  assert.deepEqual(await asked, { accessToken: TOKEN, expiresIn: 3599, scope: DRIVE_FILE_SCOPE });
  assert.equal(helper.log.clientOptions.client_id, GOOGLE_CONFIG.clientId);
  assert.equal(helper.log.clientOptions.scope, DRIVE_FILE_SCOPE);
  assert.deepEqual(helper.log.prompts, ['select_account']);
  helper.link.close();
  // No page answers: the window says so once its wait is over, and loads nothing.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const alone = browser.window({ hash: `#${createLinkNonce()}` });
  const said = [];
  const served = serveGoogleWindow({ win: alone, nonce: alone.location.hash.slice(1), config: GOOGLE_CONFIG, show: view => said.push(view.status) });
  t.mock.timers.tick(10_000);
  assert.equal(said.at(-1), 'This window cannot reach the Cellucid page that opened it. Close it, and open the file in Cellucid in its own tab (app.cellucid.com).');
  served.close();
  t.mock.timers.reset();
});

/**
 * The steps once `holds(steps.list())` is true: at once, or at the change of
 * the steps that makes it so (`subscribe`). A Microsoft step is shown once
 * its sign-in was looked for (an awaited check): the test waits for that,
 * not for a while.
 */
function stepsWhen(steps, holds) {
  return new Promise(resolve => {
    let stop = null;
    const check = list => {
      if (stop === null || !holds(list)) return;
      stop();
      resolve(list);
    };
    stop = steps.subscribe(check);
    check(steps.list());
  });
}

const shownStep = list => list.length > 0;

/**
 * The query of the `count`-th address the sign-in window was sent to: the
 * window opens inside the click, and goes to Microsoft once the attempt's
 * PKCE challenge is made (`crypto.subtle`, which answers when it answers).
 */
async function microsoftAddress(fake, count) {
  await until(() => fake.log.opened.length >= count, 'the sign-in window sent to Microsoft');
  assert.equal(fake.log.opened.length, count, 'the sign-in window went to Microsoft');
  return Object.fromEntries(fake.log.opened[count - 1].searchParams);
}

/** Take a Microsoft step's next attempt and return the address its window went to. */
async function nextMicrosoftWindow(steps, fake) {
  const sent = fake.log.opened.length;
  steps.run(steps.list()[0].id);
  return microsoftAddress(fake, sent + 1);
}

/**
 * A fake Microsoft: the page, the popup it opens, the return page in it and
 * the token endpoint. `log.windows` holds what each `open()` asked for,
 * `log.popups` the windows (a name still open is the same window, as in a
 * browser), `log.opened` every address a window was sent to, `log.said` what
 * the return page showed. `returns(answer)` is Microsoft sending the latest
 * popup back to the return page, with `answer` in its address (`{state, code}`
 * or `{state, error, errorDescription, errorSubcode}`, or the fragment
 * itself).
 */
function fakeMicrosoftWindow(t, { tokenAnswers = [], origin = 'https://app.cellucid.com', top = null, secure = true } = {}) {
  const browser = fakeBrowser();
  const win = browser.window({ origin, top, secure, ...(top === null || top === origin ? {} : { partition: top }) });
  const log = {
    posts: [],
    said: [],
    windows: browser.log.opens,
    popups: win.children,
    get opened() {
      return win.children.flatMap(popup => popup.navigations);
    },
  };
  const returns = answer => {
    const fields = new URLSearchParams();
    if (typeof answer !== 'string') {
      for (const [name, value] of [['state', answer.state], ['code', answer.code], ['error', answer.error],
        ['error_description', answer.errorDescription], ['error_subcode', answer.errorSubcode]]) {
        if (value !== undefined && value !== null) fields.set(name, value);
      }
    }
    return serveCallback({
      win: win.children.at(-1),
      hash: typeof answer === 'string' ? answer : `#${fields}`,
      show: text => log.said.push(text),
    });
  };
  const fetchImpl = async (url, init) => {
    log.posts.push({ url, body: Object.fromEntries(new URLSearchParams(init.body)), headers: init.headers });
    const answer = tokenAnswers.shift() ?? { status: 400, json: { error: 'invalid_grant' } };
    return new Response(JSON.stringify(answer.json), { status: answer.status });
  };
  return { browser, win, log, returns, fetchImpl };
}

test('Microsoft: PKCE in a popup, the code redeemed in the page with the verifier, no secret', async t => {
  const values = installSessionStorage(t);
  const steps = new SignInSteps();
  const tokenAnswers = [{ status: 200, json: { access_token: TOKEN, refresh_token: `R-${TOKEN}`, expires_in: 3600, scope: 'Files.Read openid' } }];
  const fake = fakeMicrosoftWindow(t, { tokenAnswers });
  let now = 5_000_000;
  const microsoft = createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fake.win, fetchImpl: fake.fetchImpl, now: () => now });
  const authorized = microsoft.authorize({ kind: 'sign-in' });
  const [step] = await stepsWhen(steps, shownStep);
  steps.run(step.id);
  // The popup opens inside the click, on this site, and only then goes to
  // Microsoft: Safari hands a window opened at Microsoft's address to a Mac's
  // single sign-on extension, which shows Microsoft's answer nowhere.
  assert.deepEqual(fake.log.windows, [{ url: '', name: 'cellucid-microsoft-sign-in', features: 'popup=yes,width=520,height=680' }]);
  assert.equal(fake.log.opened.length, 0);
  const query = await microsoftAddress(fake, 1);
  const [opened] = fake.log.opened;
  assert.equal(opened.origin + opened.pathname, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
  assert.equal(query.response_type, 'code');
  assert.equal(query.response_mode, 'fragment');
  assert.equal(query.code_challenge_method, 'S256');
  assert.equal(query.redirect_uri, `https://app.cellucid.com${CALLBACK_PATH}`);
  assert.deepEqual(query.scope.split(' '), ['openid', 'offline_access', 'https://graph.microsoft.com/Files.Read']);
  // The attempt's `state` names its link: 128 random bits, new for each attempt.
  assert.equal(isLinkNonce(query.state), true);
  // The answer of another sign-in, or an address that names none, reaches nobody; this one's code is redeemed.
  fake.returns({ state: createLinkNonce(), code: 'wrong' });
  fake.returns({ state: 'someone-else', code: 'wrong' });
  assert.equal(fake.log.said.at(-1), 'There is no sign-in to finish here. You can close this window.');
  await fake.browser.idle();
  assert.equal(fake.log.posts.length, 0);
  fake.returns({ state: query.state, code: 'CODE-1' });
  assert.equal(await authorized, TOKEN);
  // The return page closes its window once the page has its answer, and not before.
  await until(() => fake.log.popups[0].closed, 'the return page\'s window closed');
  assert.equal(fake.log.said.at(-1), 'Signed in. You can close this window.');
  // The code travelled on the link's channel only: never to a window's opener.
  assert.deepEqual(fake.browser.log.targets, []);
  assert.equal(fake.browser.log.channelPosts.every(post => post.name.endsWith(query.state) || post.data.answer?.code !== 'CODE-1'), true);
  const [post] = fake.log.posts;
  assert.equal(post.url, 'https://login.microsoftonline.com/common/oauth2/v2.0/token');
  assert.equal(post.body.grant_type, 'authorization_code');
  assert.equal(post.body.code, 'CODE-1');
  assert.equal(await codeChallengeOf(post.body.code_verifier), query.code_challenge);
  assert.equal('client_secret' in post.body, false);
  assert.equal(post.headers['Content-Type'], 'application/x-www-form-urlencoded');
  // The tab keeps the short-lived access token only; the refresh token is
  // held in this page's memory, never stored.
  const stored = JSON.parse(values.get('cellucid:microsoft-auth:session'));
  const { connection } = stored;
  assert.deepEqual(stored, { accessToken: TOKEN, expiresAt: 5_000_000 + 3_600_000, scope: 'Files.Read openid', connection });
  assert.equal(microsoft.connection(), connection);
  assert.ok(!values.get('cellucid:microsoft-auth:session').includes(`R-${TOKEN}`), 'no refresh token is stored');
  // A reload of the tab finds the access token while it lasts, and cannot
  // renew it: after its hour, a click is needed.
  const reloaded = createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fake.win, fetchImpl: fake.fetchImpl, now: () => now });
  assert.equal(await reloaded.silentToken(), TOKEN);
  // An hour on, within the page, the token renews without a click, once for every caller.
  now += 3_600_000;
  const posted = fake.log.posts.length;
  assert.equal(await reloaded.silentToken(), null);
  assert.equal(fake.log.posts.length, posted, 'nothing to renew it with after a reload');
  tokenAnswers.push({ status: 200, json: { access_token: `${TOKEN}-2`, refresh_token: 'R2', expires_in: 3600, scope: 'Files.Read' } });
  assert.deepEqual(await Promise.all([microsoft.silentToken(), microsoft.silentToken()]), [`${TOKEN}-2`, `${TOKEN}-2`]);
  assert.equal(fake.log.posts.at(-1).body.grant_type, 'refresh_token');
  assert.equal(fake.log.posts.length, posted + 1);
  assert.ok(!values.get('cellucid:microsoft-auth:session').includes('R2'), 'nor a renewed one');
  assert.equal(microsoft.connection(), connection, 'a renewal is the same sign-in');
  // Past the 24 hours of the first sign-in, a click is needed.
  now = 5_000_000 + 24 * 3600 * 1000 + 3_600_001;
  assert.equal(await microsoft.silentToken(), null);
  // Sign out forgets the access token and the refresh token; Microsoft offers
  // no revocation, which the sign-out answers (the caller says so).
  assert.equal(await microsoft.signOut(), false);
  assert.equal(microsoft.connection(), null, 'none after a sign-out');
  assert.equal(values.has('cellucid:microsoft-auth:session'), false);
  assert.equal(await microsoft.signOut(), true, 'nothing left to revoke');
});

test('Microsoft: an organization that requires an administrator: the step says so, links the steps, and offers another account', async t => {
  installSessionStorage(t);
  const steps = new SignInSteps();
  const fake = fakeMicrosoftWindow(t, {
    tokenAnswers: [{ status: 200, json: { access_token: TOKEN, refresh_token: 'R', expires_in: 3600, scope: 'Files.Read Files.Read.All' } }],
  });
  const microsoft = createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fake.win, fetchImpl: fake.fetchImpl });
  const authorized = microsoft.authorize({ kind: 'more-access', more: true });
  await stepsWhen(steps, shownStep);
  assert.equal(steps.list()[0].action, 'Ask for access');
  const query = await nextMicrosoftWindow(steps, fake);
  assert.ok(query.scope.split(' ').includes(FILES_READ_ALL));
  assert.equal(query.prompt, undefined);
  fake.returns({ state: query.state, error: 'consent_required', errorDescription: 'AADSTS90094: Admin consent is required.' });
  const [step] = await stepsWhen(steps, list => list[0]?.problem != null);
  assert.equal(fake.log.said.at(-1), 'The sign-in did not finish; Cellucid says why. You can close this window.');
  assert.match(step.problem, /^Your organization lets only an administrator approve Cellucid\. Ask your IT administrator to approve it/);
  assert.match(step.problem, /or sign in with a personal Microsoft account\.$/);
  // Not the same sign-in again: another account, and where the administrator reads how.
  assert.equal(step.action, 'Use another account');
  assert.equal(step.help.url, MICROSOFT_ADMIN_HELP.url);
  const second = await nextMicrosoftWindow(steps, fake);
  assert.equal(second.prompt, 'select_account');
  assert.notEqual(second.state, query.state);
  fake.returns({ state: second.state, code: 'CODE-2' });
  assert.equal(await authorized, TOKEN);
  assert.equal(grantsScope('Files.Read Files.Read.All', FILES_READ_ALL), true);
  assert.equal(grantsScope('Files.Read', FILES_READ_ALL), false);
});

test('Microsoft: each sign-in error, from the callback to the message and the action offered', async t => {
  const values = installSessionStorage(t);
  const ADMIN = /\(the Cellucid documentation, "Work and school accounts: administrator approval", says how\)/;
  const cases = [
    {
      // As Helmholtz Zentrum München's tenant answers.
      hash: '#error=access_denied&state=STATE&error_description=AADSTS90094%3a+An+administrator+of+Helmholtz+Zentrum+M%c3%bcnchen+has+set+a+policy+that+prevents+you+from+granting+Cellucid+the+permissions+it+is+requesting.',
      message: /^Your organization \(Helmholtz Zentrum München\) lets only an administrator approve Cellucid\./, also: ADMIN,
      action: 'Use another account', help: true, prompt: 'select_account',
    },
    {
      hash: '#error=access_denied&state=STATE&error_description=AADSTS90095%3a+Admin+consent+is+required.',
      message: /lets only an administrator approve Cellucid\..*If you sent Microsoft's approval request, sign in again once it is approved\.$/,
      action: 'Use another account', help: true, prompt: 'select_account',
    },
    {
      // A decline, and the way back from "Need admin approval", answer the same.
      hash: '#error=access_denied&error_subcode=cancel&state=STATE&error_description=AADSTS65004%3a+User+declined+to+consent+to+access+the+app.',
      message: /^Microsoft sign-in ended without Cellucid's permission\. If you declined it, sign in again and accept\. If Microsoft said "Need admin approval"/, also: ADMIN,
      action: 'Sign in again', help: true, prompt: 'select_account',
    },
    {
      hash: '#error=access_denied&state=STATE&error_description=AADSTS50105%3a+Your+administrator+has+configured+the+application+Cellucid+to+block+users+unless+they+are+specifically+granted+access.',
      message: /^Your organization lets only the people it assigned use Cellucid, and this account is not one of them\./,
      action: 'Use another account', help: true, prompt: 'select_account',
    },
    {
      hash: '#error=access_denied&state=STATE&error_description=AADSTS53003%3a+Access+has+been+blocked+by+Conditional+Access+policies.',
      message: /^Your organization's sign-in policy does not let this browser or device sign in to Cellucid\./,
      action: 'Use another account', help: true, prompt: 'select_account',
    },
    {
      hash: '#error=temporarily_unavailable&state=STATE&error_description=AADSTS90033%3a+A+transient+error+has+occurred.',
      message: /^Microsoft could not finish the sign-in just now \(AADSTS90033\)\. Try again\.$/,
      action: 'Sign in with Microsoft', help: false, prompt: undefined,
    },
    {
      hash: '#error=invalid_request&state=STATE&error_description=AADSTS50011%3a+The+redirect+URI+does+not+match.',
      final: /Microsoft does not accept this site's sign-in \(AADSTS50011\)\. The problem is the site's, not your account's/,
    },
  ];
  for (const item of cases) {
    // Each case starts signed out.
    values.clear();
    const steps = new SignInSteps();
    const fake = fakeMicrosoftWindow(t, {
      tokenAnswers: [{ status: 200, json: { access_token: TOKEN, refresh_token: 'R', expires_in: 3600, scope: 'Files.Read' } }],
    });
    const microsoft = createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fake.win, fetchImpl: fake.fetchImpl });
    const authorized = microsoft.authorize({ kind: 'sign-in', text: 'OneDrive files open after a sign-in.' });
    // Its outcome is asserted below; a final failure arrives before that.
    authorized.catch(() => {});
    await stepsWhen(steps, shownStep);
    const query = await nextMicrosoftWindow(steps, fake);
    // The return page reads Microsoft's answer from its address and hands it on.
    fake.returns(item.hash.replace('STATE', query.state));
    if (item.final) {
      await assert.rejects(authorized, { code: 'sign-in-site-refused', message: item.final });
      assert.equal(steps.list().length, 0, 'a site problem ends the step: trying again would fail again');
      continue;
    }
    const [step] = await stepsWhen(steps, list => list[0]?.problem != null);
    assert.match(step.problem, item.message);
    if (item.also) assert.match(step.problem, item.also);
    assert.equal(step.action, item.action);
    assert.equal(step.help?.url ?? null, item.help ? MICROSOFT_ADMIN_HELP.url : null);
    // The next attempt: another account where this one cannot sign in.
    const second = await nextMicrosoftWindow(steps, fake);
    assert.equal(second.prompt, item.prompt);
    fake.returns({ state: second.state, code: 'CODE' });
    assert.equal(await authorized, TOKEN);
  }
});

test('Microsoft: not configured says so; a blocked popup is said', async t => {
  installSessionStorage(t);
  const steps = new SignInSteps();
  const fake = fakeMicrosoftWindow(t);
  await assert.rejects(
    createMicrosoftAuth({ config: { clientId: '', authority: 'common' }, steps, win: fake.win }).authorize(),
    { name: 'MicrosoftSignInError', code: 'sign-in-not-offered' }
  );
  // A blocker answers with no window, or with one already closed.
  for (const blocked of [() => null, () => ({ closed: true })]) {
    fake.win.open = blocked;
    const microsoft = createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fake.win, fetchImpl: fake.fetchImpl });
    const waiting = microsoft.authorize();
    await stepsWhen(steps, shownStep);
    steps.run(steps.list()[0].id);
    const [step] = await stepsWhen(steps, list => list[0]?.problem != null);
    assert.equal(step.problem, 'The browser blocked Microsoft\'s sign-in window. Allow pop-ups for this site, then click the button again.');
    assert.equal(step.working, false);
    assert.equal(step.action, 'Sign in with Microsoft');
    steps.dismiss(step.id);
    await assert.rejects(waiting, { name: 'AbortError', kind: 'user' });
  }
});

test('Microsoft: a plain http:// page of another host, and a page inside another site, say so before any popup', async t => {
  installSessionStorage(t);
  const steps = new SignInSteps();
  const at = options => createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fakeMicrosoftWindow(t, options).win });
  assert.equal(
    at({ origin: 'http://192.168.1.20:8765', secure: false }).whyNoSignIn(),
    'Microsoft sign-in needs https:// or this computer\'s own address (localhost), not http://192.168.1.20:8765. Open app.cellucid.com.'
  );
  const notebook = at({ origin: 'http://127.0.0.1:53124', top: 'http://localhost:8888' });
  assert.equal(
    notebook.whyNoSignIn(),
    'Microsoft sign-in cannot reach Cellucid inside another site\'s page (http://localhost:8888). Open Cellucid in its own tab, such as app.cellucid.com.'
  );
  await assert.rejects(notebook.authorize(), error => error.code === 'sign-in-not-offered' && /in its own tab/.test(error.message));
  assert.equal(steps.list().length, 0, 'no step offers a sign-in that cannot finish');
  // Same site (another port of 127.0.0.1), a tab of this computer, or a parent
  // whose site cannot be told: the popup is offered.
  assert.equal(at({ origin: 'http://127.0.0.1:53124', top: 'http://127.0.0.1:8888' }).whyNoSignIn(), null);
  assert.equal(at({ origin: 'http://localhost:9000' }).whyNoSignIn(), null);
  assert.equal(at({ origin: 'https://app.cellucid.com', top: 'https://lab.example.org' }).whyNoSignIn(), null);
});

test('Microsoft: nothing is claimed about a window that reads closed; the step keeps its button and the sign-in still counts', async t => {
  installSessionStorage(t);
  const signedIn = { status: 200, json: { access_token: TOKEN, refresh_token: 'R', expires_in: 3600, scope: 'Files.Read' } };
  // A window cut off from this page (a Cross-Origin-Opener-Policy of this page's, of Microsoft's or of
  // an organization's own sign-in) reads as closed while the person signs in there; so does one they closed.
  {
    const steps = new SignInSteps();
    const fake = fakeMicrosoftWindow(t, { tokenAnswers: [signedIn] });
    const microsoft = createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fake.win, fetchImpl: fake.fetchImpl });
    const waiting = microsoft.authorize();
    await stepsWhen(steps, shownStep);
    const { state } = await nextMicrosoftWindow(steps, fake);
    const seen = [];
    const stop = steps.subscribe(list => seen.push(list[0]?.problem ?? null));
    fake.log.popups[0].closed = true;
    await fake.browser.idle();
    assert.deepEqual(seen, [], 'the step says nothing new of the window');
    assert.equal(steps.list()[0].working, true);
    assert.equal(steps.list()[0].problem, null);
    // Cut off, not closed: its return page reaches this page on the channel, and the sign-in counts.
    fake.log.popups[0].closed = false;
    fake.returns({ state, code: 'LATE' });
    assert.equal(await waiting, TOKEN);
    assert.equal(fake.log.posts[0].body.code, 'LATE');
    assert.deepEqual(seen.filter(problem => problem !== null), []);
    stop();
    await microsoft.signOut();
  }
  // Closed for real, the button is still there: it opens the window again, and that one signs in.
  // A window still open is brought back instead, and sent to Microsoft again.
  {
    const steps = new SignInSteps();
    const fake = fakeMicrosoftWindow(t, { tokenAnswers: [signedIn] });
    const microsoft = createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fake.win, fetchImpl: fake.fetchImpl });
    const waiting = microsoft.authorize();
    await stepsWhen(steps, shownStep);
    await nextMicrosoftWindow(steps, fake);
    await nextMicrosoftWindow(steps, fake);
    assert.equal(fake.log.popups.length, 1, 'the window still open is the one the second click uses');
    assert.equal(fake.log.popups[0].focused, 2);
    fake.log.popups[0].closed = true;
    const again = await nextMicrosoftWindow(steps, fake);
    assert.equal(fake.log.popups.length, 2);
    fake.returns({ state: again.state, code: 'SECOND' });
    assert.equal(await waiting, TOKEN);
    assert.equal(fake.log.posts[0].body.code, 'SECOND');
    assert.equal(steps.list().length, 0);
    await microsoft.signOut();
  }
  // Once the step ends, nothing it started listens any more.
  const steps = new SignInSteps();
  const fake = fakeMicrosoftWindow(t);
  const microsoft = createMicrosoftAuth({ config: { clientId: 'app-id', authority: 'common' }, steps, win: fake.win, fetchImpl: fake.fetchImpl });
  const waiting = microsoft.authorize();
  await stepsWhen(steps, shownStep);
  const { state } = await nextMicrosoftWindow(steps, fake);
  steps.dismiss(steps.list()[0].id);
  await assert.rejects(waiting, { name: 'AbortError', kind: 'user' });
  fake.returns({ state, code: 'AFTER' });
  await fake.browser.idle();
  assert.equal(fake.log.posts.length, 0);
});

test('the provider config holds public identifiers only', async () => {
  const { PROVIDER_CONFIG } = await import('../assets/js/data/sources/provider-config.js');
  assert.deepEqual(Object.keys(PROVIDER_CONFIG.google).sort(), ['apiKey', 'clientId', 'projectNumber', 'registeredOrigins']);
  assert.deepEqual(Object.keys(PROVIDER_CONFIG.microsoft).sort(), ['authority', 'clientId']);
  assert.deepEqual([...PROVIDER_CONFIG.google.registeredOrigins], ['https://app.cellucid.com', 'http://127.0.0.1:8765', 'http://localhost:8765']);
  assert.equal(PROVIDER_CONFIG.microsoft.authority, 'common');
});

test('Google\'s window has a policy of its own: Google\'s two scripts by exact path, their frames, and no connection', async () => {
  const page = parsePage(await readFile(path.join(ROOT, GOOGLE_WINDOW_PATH), 'utf8'));
  const policy = page.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  const directives = new Map(policy.split(';').map(part => part.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]));
  assert.deepEqual(Object.fromEntries([...directives].map(([name, sources]) => [name, sources.filter(source => !source.startsWith("'sha256-"))])), {
    'default-src': ["'none'"],
    // By path, never a whole host: a Google host also serves scripts anyone can publish there.
    'script-src': ["'self'", 'https://accounts.google.com/gsi/', 'https://apis.google.com/js/api.js', 'https://apis.google.com/_/scs/'],
    'frame-src': ['https://accounts.google.com', 'https://docs.google.com', 'https://drive.google.com'],
    // Google's sign-in script and its picker loader each add a style element.
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'"],
    'font-src': ["'self'"],
    'connect-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  });
  // Each script the window loads from Google is one those paths allow.
  for (const url of [GIS_SCRIPT_URL, GAPI_SCRIPT_URL]) {
    assert.ok(
      directives.get('script-src').some(source => (source.endsWith('/') ? url.startsWith(source) : url === source)),
      `${url} is allowed by the policy`
    );
  }
  // The one inline script it allows is its import map: no code of the page's own is inline.
  const importMap = page.querySelector('script[type="importmap"]').rawText;
  assert.deepEqual(
    directives.get('script-src').filter(source => source.startsWith("'sha256-")),
    [`'sha256-${createHash('sha256').update(importMap, 'utf8').digest('base64')}'`]
  );
  // It runs the one module, and keeps the browser's default referrer policy (Google restricts the site's key by it).
  assert.deepEqual(
    page.querySelectorAll('script[type="module"]').map(script => script.getAttribute('src').split('?')[0]),
    ['/assets/js/data/sources/auth/google-window-page.js']
  );
  assert.equal(page.querySelector('meta[name="referrer"]'), null);
});

test('the privacy page keeps its canonical link and a policy without inline code or styles', async () => {
  const page = parsePage(await readFile(path.join(ROOT, 'privacy.html'), 'utf8'));
  assert.equal(page.querySelector('link[rel="canonical"]').getAttribute('href'), 'https://app.cellucid.com/privacy.html');
  const policy = page.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  for (const directive of policy.split(';')) {
    const sources = directive.trim().split(/\s+/).slice(1);
    assert.ok(!sources.includes("'unsafe-inline'") && !sources.includes("'unsafe-eval'"), directive);
  }
  assert.deepEqual(page.querySelectorAll('[style]'), []);
});
