/**
 * What the app says it keeps and for how long is one account, in every place
 * a person reads it: the privacy policy Google and Microsoft link to
 * (`privacy.html`), the in-app tips (`info-tips.js`) and the console's
 * transfer lines (`transfer-log.js`). Read is held in the tab; downloaded
 * parts, gene indexes and converted copies are also kept in this browser's
 * storage under the file's version (never for data served from this computer
 * or a notebook) until removed under Stored or with the site's data; sign-ins
 * are short-lived access tokens in the tab's session storage, revoked on Sign
 * out where the provider allows it. A sentence that says otherwise ("memory
 * only", "nothing is saved to disk", "until the tab closes" for a sign-in)
 * fails here.
 *
 * The documentation's privacy model (`02_privacy_model.md`, cellucid-python)
 * names what is stored by its name in the browser, so that a person can find
 * and remove it. Every such name in the code is held to that page, and so are
 * the cookies, with the time both pages say they last. A name that is new, or
 * whose version moved, fails here until the page has it; what it is for is
 * then also said in plain words in `privacy.html`.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import signInService from '../annotation-worker/worker.js';
import { toPublishedViewKey, toSessionStorageKey } from '../assets/js/app/community-annotations/cache-scope.js';
import { SIGN_IN_STATE_PARAM, SIGN_IN_STATE_STORAGE_KEY } from '../assets/js/app/community-annotations/github-auth.js';
import { signInStorageKey } from '../assets/js/data/sources/auth/token-store.js';
import { TransferLog, WHERE_READ_BYTES_GO } from '../assets/js/data/transfer-log.js';
import { APPROVAL_SECONDS, APPROVER_COOKIE } from '../relay/approval.js';
import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { runAnalyticsBootstrap } from './helpers/head-script.mjs';
import { parsePage } from './helpers/parsed-page.mjs';
import { withoutComments } from './helpers/refusal-phrase-checks.mjs';
import { sourceFiles } from './helpers/source-files.mjs';

const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

const PRIVACY_MODEL = path.join(pythonDocsRoot(), 'user_guide/web_app/o_accessibility_privacy_security/02_privacy_model.md');

/** The documentation's privacy model, or null where cellucid-python is not there (the test is then skipped, or fails where siblings are required). */
async function privacyModel(t) {
  if (skipAbsentSibling(t, existsSync(PRIVACY_MODEL), `documentation page not present at ${PRIVACY_MODEL}`)) return null;
  return readFile(PRIVACY_MODEL, 'utf8');
}

/** What a module that keeps something in the page's web storage writes with. */
const WEB_STORAGE = /\bwebStorage\(|\b(?:local|session)Storage\b|\b[gs]etItem\(/;
/** Names of the web storage's shape that are no stored item: an event, the probe `webStorageKeeps` removes at once, and a sign-in's field in the address. */
const NOT_KEPT = new Set(['cellucid:theme-change', 'cellucid:storage-probe', SIGN_IN_STATE_PARAM]);
/** The constants that name an IndexedDB database, or a folder or file prefix of the private file system. */
const PLACE = /\bconst (?:\w*DB_NAME|\w*DATABASE|\w*DIRECTORY|SPOOL_PREFIX) = '(cellucid[^']*)'/g;

/** Every name the app keeps something under in this browser, with the module that says it; a name made from a value by its fixed start. */
async function namesKept() {
  const names = new Map([
    [SIGN_IN_STATE_STORAGE_KEY, 'app/community-annotations/github-auth.js'],
    ...['github-app', 'google', 'microsoft'].map(name => [signInStorageKey(name), 'data/sources/auth/token-store.js']),
  ]);
  for (const { path: file, relative } of sourceFiles('assets/js', { enter: name => name !== 'dev' })) {
    const code = withoutComments(await readFile(file, 'utf8'));
    for (const [, name] of code.matchAll(PLACE)) names.set(name, relative);
    if (!WEB_STORAGE.test(code)) continue;
    for (const [, name] of code.matchAll(/['`](cellucid[:_.][\w:.-]+)(?=['`]|\$\{)/g)) if (!NOT_KEPT.has(name)) names.set(name, relative);
  }
  return names;
}

test('the console says where read bytes go: the tab, and this browser\'s storage under the file\'s version', () => {
  const lines = [];
  const log = new TransferLog({ console: { info: line => lines.push(line) } });
  log.begin({ key: 'https://data.example.org/a.h5ad', label: 'a.h5ad', why: 'reading on demand' });
  assert.equal(lines.length, 1);
  assert.ok(lines[0].endsWith(`; ${WHERE_READ_BYTES_GO}.`));
  assert.match(WHERE_READ_BYTES_GO, /this tab's memory/);
  assert.match(WHERE_READ_BYTES_GO, /kept in this browser's storage for the next visit/);
  assert.match(WHERE_READ_BYTES_GO, /never for a server on this computer, a notebook or a Python or R viewer/);
  assert.match(WHERE_READ_BYTES_GO, /Session › Stored lists and removes them/);
});

test('the documentation names every place the app keeps something in this browser', async t => {
  const page = await privacyModel(t);
  if (page === null) return;
  const names = await namesKept();
  // One of each kind, so a scan that finds nothing of a kind is no pass.
  for (const name of ['cellucid_theme', 'cellucid.agent-calls.seen.', 'cellucid-history', 'cellucid-computed', 'cellucid-export-']) {
    assert.ok(names.has(name), `the scan of the code finds ${name}`);
  }
  assert.deepEqual([...names].filter(([name]) => !page.includes(`\`${name}`)), [], 'names 02_privacy_model.md leaves out');
  // The two entries of an annotation scope differ by their end.
  const scope = { datasetId: 'synthetic', repoRef: 'owner/repo@main', userId: 1 };
  for (const key of [toSessionStorageKey(scope), toPublishedViewKey(scope)]) {
    assert.ok(page.includes(`…${key.slice(key.lastIndexOf(':'))}\``), key);
  }
});

test('the privacy pages name the cookies there are, and those of Cellucid\'s services last ten minutes', async t => {
  const page = await privacyModel(t);
  if (page === null) return;
  // Google Analytics names its second cookie after the measurement id the public site's page loads its tag with.
  const [tag] = runAnalyticsBootstrap('https://app.cellucid.com/').scripts;
  const measurement = new URL(tag.src).searchParams.get('id').replace(/^G-/, '');
  const policy = parsePage(await read('privacy.html'));
  assert.ok(page.includes(`\`_ga_${measurement}\``));
  assert.ok(policy.querySelectorAll('code').some(name => name.textContent === `_ga_${measurement}`));

  const login = await signInService.fetch(
    new Request(`https://service.example/auth/login?return_to=${encodeURIComponent('https://app.example/')}`),
    { ALLOWED_ORIGINS: 'https://app.example', GITHUB_CLIENT_ID: 'client-id', GITHUB_CLIENT_SECRET: 'client-secret' }
  );
  const state = new URL(login.headers.get('location')).searchParams.get('state');
  const [cookie, ...others] = login.headers.getSetCookie();
  assert.deepEqual(others, []);
  assert.ok(page.includes(`\`${cookie.slice(0, cookie.indexOf('=')).replace(state, '<state>')}\``), cookie);
  assert.match(cookie, /; Max-Age=600;/);

  assert.ok(page.includes(`\`${APPROVER_COOKIE}\``), APPROVER_COOKIE);
  assert.equal(APPROVAL_SECONDS, 600);
});
