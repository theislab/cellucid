import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { GOOGLE_SCRIPT_HEADERS } from './helpers/google-hosts.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { answerByKey } from './helpers/dialog-keys.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { APP_ORIGIN, ENCODED_SAMPLE_CATALOG_URL, SAMPLE_PORT } from './helpers/origins.mjs';
import { workersKeepFiles } from './helpers/origin-storage.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { lookAt } from './helpers/walk.mjs';
import { whenNotified } from './helpers/what-pages-said.mjs';

/**
 * The collapsed panels, but not the Session panel's sections: an opening that
 * waits for a sign-in leaves Cellucid starting, and its section headers do
 * not open until it is ready. Nothing here uses them.
 */
const openPanels = page => openCollapsedPanels(page, { opening: 'waits-on-person' });

// Google Drive and OneDrive against fake hosts (Figshare is held by the
// provider contract tests): Google's Drive API, Identity Services and Picker (small stubs in
// place of Google's scripts), and Microsoft's sign-in page, token endpoint,
// Graph and download host. Each answers as the real one does (its CORS and
// resource-policy headers included), from the same fixture file. The site's
// provider configuration is replaced by test values, which name this page's
// origin.
//
// Google's scripts run in Google's sign-in window (assets/auth/google.html),
// never in the app's page: a spec walks that window as a person does, with
// **Continue to Google** there and **Select** in the picker.

const FIXTURE = fileURLToPath(new URL('./fixtures/current-ui-smoke.h5ad', import.meta.url));
const PINNED = `sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&`;
const DRIVE_ID = '1AbCdEfGhIjKlMnOpQrStUv';
const TOKEN = 'ya29.TOKEN-MARKER';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,range,prefer', 'Access-Control-Expose-Headers': 'Content-Range' };

const CONFIG = `export const PROVIDER_CONFIG = Object.freeze({
  google: Object.freeze({ clientId: 'test.apps.googleusercontent.com', apiKey: 'test-key', projectNumber: '42', registeredOrigins: Object.freeze([${JSON.stringify(APP_ORIGIN)}]) }),
  microsoft: Object.freeze({ clientId: 'test-microsoft-client', authority: 'common' }),
});`;

// Google Identity Services: the token client answers the click with a token.
const GIS = `window.google = window.google || {};
window.google.accounts = { oauth2: {
  initTokenClient(options) {
    const client = { callback: options.callback, requestAccessToken() {
      setTimeout(() => client.callback({ access_token: ${JSON.stringify(TOKEN)}, expires_in: 3599, scope: 'https://www.googleapis.com/auth/drive.file' }), 0);
    } };
    return client;
  },
  revoke(token, done) { done(); },
} };`;

// The Picker: one button, **Select**, which selects the one file it was set to.
const GAPI = `window.gapi = { load(name, options) {
  let fileIds = null;
  window.google = window.google || {};
  window.google.picker = {
    Response: { ACTION: 'action', DOCUMENTS: 'docs' }, Action: { PICKED: 'picked', CANCEL: 'cancel' },
    Document: { ID: 'id' }, ViewId: { DOCS: 'all' }, DocsViewMode: { LIST: 'list' },
    DocsView: class { setFileIds(ids) { fileIds = ids; return this; } setMode() { return this; } },
    PickerBuilder: class {
      addView() { return this; } setOAuthToken() { return this; } setDeveloperKey() { return this; }
      setAppId() { return this; } setTitle() { return this; }
      setCallback(callback) { this.callback = callback; return this; }
      build() { const callback = this.callback; return { setVisible() {
        const select = document.createElement('button');
        select.id = 'google-picker-select';
        select.textContent = 'Select';
        select.dataset.file = fileIds;
        select.addEventListener('click', () => {
          select.remove();
          callback({ action: 'picked', docs: [{ id: fileIds }] });
        });
        document.body.append(select);
      } }; }
    },
  };
  options.callback();
} };`;


async function fixtureBytes() {
  return new Uint8Array(await readFile(FIXTURE));
}

/** Answer a ranged GET of the fixture, as a host that serves ranges does. */
function serveRange(route, bytes, extraHeaders = {}) {
  const range = route.request().headers().range ?? '';
  const match = /bytes=(\d+)-(\d+)/.exec(range);
  if (match === null) return route.fulfill({ status: 200, headers: { ...CORS, ...extraHeaders }, body: Buffer.from(bytes) });
  const start = Number(match[1]);
  const end = Math.min(Number(match[2]), bytes.length - 1);
  return route.fulfill({
    status: 206,
    headers: { ...CORS, ...extraHeaders, 'Content-Range': `bytes ${start}-${end}/${bytes.length}` },
    body: Buffer.from(bytes.subarray(start, end + 1)),
  });
}

async function useTestConfig(context) {
  // The page asks for it at the URL naming its bytes (index.html,
  // CELLUCID_MODULE_VERSIONS), a module worker at its plain path.
  await context.route('**/assets/js/data/sources/provider-config.js{,?v=*}', route => route.fulfill({
    status: 200,
    headers: { 'Content-Type': 'application/javascript; charset=utf-8' },
    body: CONFIG,
  }));
}

/**
 * Every error of `page`, and with `itsWindows` of each window it opens (a
 * sign-in window of the site: what its own policy refuses is an error
 * there), and any token in a console.
 */
function watchErrors(page, { expected404 = false, itsWindows = false } = {}) {
  const errors = [];
  const watch = watched => {
    watched.on('console', message => {
      // A private file answers the public attempt with 404, as Drive does.
      const expected = expected404 && /status of 404/.test(message.text());
      if (message.type() === 'error' && !expected) errors.push(message.text());
      if (message.text().includes(TOKEN)) errors.push(`token in console: ${message.text()}`);
    });
    watched.on('pageerror', error => errors.push(error.message));
  };
  watch(page);
  if (itsWindows) page.on('popup', watch);
  return errors;
}


/** How many lines the sign-in line's words take. */
function statusLines(page) {
  return page.locator('#data-sign-in-text').evaluate(element => (
    Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight))
  ));
}

/**
 * Drive's API: the item and the bytes, public (key) or for a token once the
 * picker granted it (`picked`, set when the person selects the file).
 * `heldBack`: the key's downloads fail as Google's answer to a network it
 * holds back does (an HTML 403 without CORS headers). `scripts`: the page
 * each of Google's scripts was loaded by.
 */
async function routeDrive(context, bytes, { isPublic, heldBack = false }) {
  const state = { picked: false, requests: [], scripts: [] };
  const script = body => route => {
    state.scripts.push(route.request().frame().url());
    return route.fulfill({ status: 200, headers: GOOGLE_SCRIPT_HEADERS, contentType: 'application/javascript', body });
  };
  await context.route('https://accounts.google.com/gsi/client', script(GIS));
  // Sign out takes the token back: answered here, as every host a spec reads from.
  await context.route('https://oauth2.googleapis.com/revoke', route => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '{}' }));
  await context.route('https://apis.google.com/js/api.js', script(GAPI));
  await context.route(`https://www.googleapis.com/drive/v3/files/${DRIVE_ID}?**`, route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
    const url = new URL(request.url());
    const headers = request.headers();
    state.requests.push({ url: request.url(), authorization: headers.authorization ?? null });
    const keyed = url.searchParams.get('key') === 'test-key';
    if (keyed && heldBack && url.searchParams.get('alt') === 'media') {
      // The browser lets the page read nothing of it: the request fails.
      return route.abort('failed');
    }
    const allowed = keyed ? isPublic : headers.authorization === `Bearer ${TOKEN}` && state.picked;
    if (!allowed) {
      return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: JSON.stringify({ error: { code: 404, errors: [{ reason: 'notFound' }] } }) });
    }
    if (url.searchParams.get('alt') === 'media') return serveRange(route, bytes);
    return route.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify({ id: DRIVE_ID, name: 'atlas.h5ad', size: String(bytes.length), md5Checksum: 'abc', mimeType: 'application/octet-stream', capabilities: { canDownload: true } }),
    });
  });
  return state;
}

/**
 * A sign-in walked both ways a host may serve the site: on a page that is
 * not cross-origin isolated, and on one that is (`helpers/isolation.mjs`).
 * Isolated, the browser gives the page no handle to a window it opened and
 * tells it nothing true of that window; the sign-in must not depend on
 * either. The sign-in window's own page is served outside the isolation
 * both ways, as a host's rule leaves it.
 */
function eachWay(title, body) {
  for (const isolated of [false, true]) {
    test(`${title}${isolated ? ' (cross-origin isolated page)' : ''}`, async ({ page }) => {
      await serveIsolated(page.context(), isolated);
      await body({ page, isolated });
    });
  }
}

/** Whether `page` is cross-origin isolated, as it finds itself. */
const isIsolated = page => page.evaluate(() => crossOriginIsolated);

/**
 * The person's part of a Google sign-in: the step's button in the app, then,
 * in the window it opens, **Continue to Google** and, when Google's picker
 * shows the file, **Select**. Resolves with the window, which closes by
 * itself once the app has what it asked for.
 */
async function signInToGoogle(page, drive, { select = true, button = page.locator('#data-sign-in-btn'), inWindow = null } = {}) {
  // The window is the context's next page whoever opened it: the page, or a frame of another site in it.
  const opened = page.context().waitForEvent('page');
  await button.click();
  const googleWindow = await opened;
  await expect(googleWindow.locator('#continue')).toBeVisible();
  await inWindow?.(googleWindow);
  await googleWindow.locator('#continue').click();
  if (select) await selectInPicker(googleWindow, drive);
  return googleWindow;
}

/** **Select** in Google's picker, which grants the one file it shows to Cellucid. */
async function selectInPicker(googleWindow, drive) {
  const button = googleWindow.locator('#google-picker-select');
  await expect(button).toHaveAttribute('data-file', DRIVE_ID);
  drive.picked = true;
  await button.click();
}

test('a public Google Drive file opens with the key, no sign-in and no header but Range', async ({ page }) => {
  const bytes = await fixtureBytes();
  await useTestConfig(page.context());
  const drive = await routeDrive(page.context(), bytes, { isPublic: true });
  const errors = watchErrors(page);
  await page.goto(`/?${PINNED}data=${encodeURIComponent(`https://drive.google.com/file/d/${DRIVE_ID}/view?usp=sharing`)}`, { waitUntil: 'domcontentloaded' });
  await openPanels(page);
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  await expect(page.locator('#data-link-connection-target')).toHaveAttribute('data-full-text', `gdrive:${DRIVE_ID}`);
  // The address names the file in Drive's form, not the sharing link pasted.
  await expect.poll(() => new URL(page.url()).searchParams.get('data')).toBe(`gdrive:${DRIVE_ID}`);
  expect(drive.requests.every(request => request.authorization === null && request.url.includes('key=test-key'))).toBe(true);
  // Google's scripts are never loaded for a public file.
  expect(await page.evaluate(() => typeof window.google)).toBe('undefined');
  await expect(page.locator('#data-sign-in-step')).toBeHidden();
  expect(errors).toEqual([]);
});

eachWay('a private Google Drive file: Sign in to Google, the picker on that file, then it opens; a reload keeps the sign-in', async ({ page, isolated }) => {
  const bytes = await fixtureBytes();
  await useTestConfig(page.context());
  const drive = await routeDrive(page.context(), bytes, { isPublic: false });
  const errors = watchErrors(page, { expected404: true, itsWindows: true });
  await page.goto(`/?${PINNED}data=gdrive:${DRIVE_ID}`, { waitUntil: 'domcontentloaded' });
  expect(await isIsolated(page)).toBe(isolated);
  await openPanels(page);
  const step = page.locator('#data-sign-in-step');
  await expect(step).toBeVisible();
  await expect(page.locator('#data-sign-in-text')).toHaveText('Private file on Google Drive.');
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Sign in to Google');
  await expect(page.locator('#data-sign-in-btn')).toBeEnabled();
  // One status line (beside its button it does not wrap into a column of two to four lines).
  expect(await statusLines(page)).toBe(1);
  // The same step as a notification, for a closed panel.
  await expect(page.locator('#notification-center .notification-action', { hasText: 'Sign in to Google' })).toHaveCount(1);
  // Nothing of Google's has loaded, and no window is open, before the click.
  expect(drive.scripts).toEqual([]);
  expect(page.context().pages()).toHaveLength(1);
  const googleWindow = await signInToGoogle(page, drive, {
    // Google's window is a page of this site that is never isolated, and neither its address nor the page it says
    // it came from, which Google's scripts there read, keeps anything of the link.
    inWindow: async opened => {
      expect(await isIsolated(opened)).toBe(false);
      expect(opened.url()).toBe(`${APP_ORIGIN}/assets/auth/google.html`);
      expect(await opened.evaluate(() => document.referrer)).toBe(`${APP_ORIGIN}/`);
    },
  });
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  // No step waits any more: the line says who is signed in, with Sign out.
  await expect(page.locator('#data-sign-in-text')).toHaveText('Signed in to Google');
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Sign out');
  // One window did both, and closed once the app had the file.
  await expect.poll(() => googleWindow.isClosed()).toBe(true);
  expect(page.context().pages()).toHaveLength(1);
  // Google's scripts ran in that window only, never in the app's page.
  expect(drive.scripts.length).toBeGreaterThan(0);
  expect(drive.scripts.every(address => new URL(address).pathname === '/assets/auth/google.html')).toBe(true);
  expect(await page.evaluate(() => typeof window.google)).toBe('undefined');
  // Signed requests go to googleapis.com only, without the key.
  const signed = drive.requests.filter(request => request.authorization !== null);
  expect(signed.length).toBeGreaterThan(0);
  expect(signed.every(request => !request.url.includes('key='))).toBe(true);
  // The token is the tab's: in sessionStorage, never in the address or localStorage.
  expect(page.url()).not.toContain(TOKEN);
  await expect(page.locator('#data-link-connection-target')).toHaveAttribute('data-full-text', `gdrive:${DRIVE_ID}`);
  const storage = await page.evaluate(() => ({
    session: Object.keys(sessionStorage),
    local: JSON.stringify({ ...localStorage }),
  }));
  expect(storage.session).toContain('cellucid:google-auth:session');
  expect(storage.local).not.toContain(TOKEN);

  // A reload of the tab opens it again with no step: signed in, and granted.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openPanels(page);
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  await expect(page.locator('#data-sign-in-text')).toHaveText('Signed in to Google');
  expect(errors).toEqual([]);
  // Sign out forgets it: the line goes.
  await page.locator('#data-sign-in-btn').click();
  await expect(step).toBeHidden();
  expect(await page.evaluate(() => Object.keys(sessionStorage))).not.toContain('cellucid:google-auth:session');
  expect(errors).toEqual([]);
});

/**
 * What this browser keeps, as the page's own lists say it: kinds of what is kept of files, saved states, My datasets.
 * Each says none while the storage gives no answer in time, so what is kept is polled for.
 */
const keptHere = page => page.evaluate(async () => {
  const [{ listKeptStores }, { listSavedStates }, { listMyDatasets }] = await Promise.all([
    import('/assets/js/data/anndata/transcode/space.js'), import('/assets/js/app/history/autosave.js'), import('/assets/js/app/library/my-datasets.js'),
  ]);
  const [stores, states, datasets] = await Promise.all([listKeptStores(), listSavedStates(), listMyDatasets()]);
  return { files: stores.filter(item => !item.listed && item.address !== null).length, states: states.length, datasets: datasets.length };
});

test.describe('what this browser keeps of a private file', () => {
  // A later visit finds what this one kept (`helpers/test.mjs` `persistentStorage`).
  test.use({ persistentStorage: true });

  test('signing out asks whether to remove it: Keep leaves it, unsaved work is named, Remove closes the file and takes it', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await useTestConfig(page.context());
    const drive = await routeDrive(page.context(), await fixtureBytes(), { isPublic: false });
    const errors = watchErrors(page, { expected404: true, itsWindows: true });
    const question = page.locator('dialog.confirm-dialog');
    const signOut = page.locator('#data-sign-in-btn');
    /** Open the private file as a visit of its own, signing in, and color its cells by a field: one step of work. */
    const visit = async () => {
      drive.picked = false;
      await page.goto(`/?${PINNED}data=gdrive:${DRIVE_ID}`, { waitUntil: 'domcontentloaded' });
      await openPanels(page);
      await signInToGoogle(page, drive);
      await expect(page.locator('#dataset-cells')).toHaveText('120');
      await waitForHistory(page);
      const field = await page.locator('#categorical-field option:not([value=""])').first().getAttribute('value');
      await page.locator('#categorical-field').selectOption(field);
      await whenActionsDone(page);
      await expect(signOut).toHaveText('Sign out');
    };
    const autosave = on => page.evaluate(async value => (await import('/assets/js/app/history/history-settings.js')).setHistorySetting('autosave', value), on);
    /** The question and the cards beside it: the rule of the interface, and neither over the other. */
    const look = async name => {
      await lookAt(page, testInfo, name, { subject: 'dialog.confirm-dialog', box: 'dialog.confirm-dialog', oneRow: 'dialog.confirm-dialog .app-dialog-actions', beside: '#notification-center', widths: 'as-is' });
      const over = await page.evaluate(() => {
        const box = document.querySelector('dialog.confirm-dialog').getBoundingClientRect();
        return [...document.querySelectorAll('#notification-center .notification')].map(card => card.getBoundingClientRect())
          .filter(card => card.left < box.right && card.right > box.left && card.top < box.bottom && card.bottom > box.top).length;
      });
      expect(over).toBe(0);
    };

    await test.step('signed out, the question says how much is kept and that the file shown closes; Escape keeps it all', async () => {
      await visit();
      test.skip(!(await workersKeepFiles(page)), 'this browser gives the page no storage a later visit finds');
      await expect.poll(async () => (await keptHere(page)).states).toBe(1);
      await signOut.click();
      await expect(question.getByRole('heading')).toHaveText('Remove your Google files from this browser?');
      await expect(question.locator('.confirm-dialog-message')).toHaveText(/^This browser keeps [\d.,]+ [KM]?B of 1 file opened with a Google sign-in\./);
      await expect(question.locator('.confirm-dialog-list')).toContainText('is open: removing closes it');
      await expect(question.locator('.confirm-dialog-list')).toContainText('Saved work stays: "atlas" (1 saved state, 1 step).');
      await expect(question.getByRole('button', { name: 'Keep' })).toBeFocused();
      expect(await page.evaluate(() => Object.keys(sessionStorage))).not.toContain('cellucid:google-auth:session');
      await look('sign-out-question');
      await page.keyboard.press('Escape');
      await expect(question).toHaveCount(0);
      await whenNotified(page, /Kept in this browser\. Remove it any time in Session › Stored\./);
      await expect(page.locator('#dataset-cells')).toHaveText('120');
      await expect.poll(() => keptHere(page)).toEqual({ files: 1, states: 1, datasets: 1 });
    });

    await test.step('work this browser is not keeping is named, and Save first… opens the Save dialog and removes nothing', async () => {
      await autosave(false);
      await visit();
      await signOut.click();
      await expect(question.locator('.confirm-dialog-list')).toContainText('not kept: Autosave in this browser is off');
      await page.setViewportSize({ width: 520, height: 800 });
      await look('sign-out-question-unsaved-narrow');
      await page.setViewportSize({ width: 1280, height: 720 });
      await question.getByRole('button', { name: 'Save first…' }).click();
      await expect(page.locator('#history-share-dialog')).toBeVisible();
      await expect(page.locator('#dataset-cells')).toHaveText('120');
      await expect.poll(() => keptHere(page)).toEqual({ files: 1, states: 1, datasets: 1 });
      await page.keyboard.press('Escape');
    });

    await test.step('Remove, by the keyboard, with the saved states: the file closes, and nothing of it is left', async () => {
      await visit();
      await signOut.click();
      const box = question.getByRole('checkbox', { name: 'Also remove the saved state' });
      await box.focus();
      await page.keyboard.press('Space');
      await expect(question.locator('.confirm-dialog-list')).toContainText('Saved work goes too, and there is no way back:');
      await look('sign-out-question-saved-too');
      await answerByKey(question.getByRole('button', { name: 'Remove' }));
      await whenNotified(page, /Removed what this browser kept of 1 file\./);
      await expect(page.locator('#dataset-select')).toHaveValue('__none__');
      await expect.poll(() => keptHere(page)).toEqual({ files: 0, states: 0, datasets: 0 });
      await lookAt(page, testInfo, 'signed-out-and-removed', { subject: '#data-address-block', beside: '#notification-center' });
    });
    expect(errors).toEqual([]);
  });
});

test('a public Google Drive file whose download Google holds back opens after Sign in to Google and the picker', async ({ page }) => {
  const bytes = await fixtureBytes();
  await useTestConfig(page.context());
  const drive = await routeDrive(page.context(), bytes, { isPublic: true, heldBack: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.text().includes(TOKEN)) errors.push(`token in console: ${message.text()}`);
  });
  await page.goto(`/?${PINNED}data=gdrive:${DRIVE_ID}`, { waitUntil: 'domcontentloaded' });
  await openPanels(page);
  await expect(page.locator('#data-sign-in-text')).toHaveText('Google Drive sends this file only with a Google sign-in for now.');
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Sign in to Google');
  await signInToGoogle(page, drive);
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  // The bytes came with the sign-in; the key's head was asked once, then confirmed with one byte.
  const keyedMedia = drive.requests.filter(request => request.authorization === null && request.url.includes('alt=media'));
  expect(keyedMedia).toHaveLength(2);
  expect(drive.requests.filter(request => request.authorization !== null && request.url.includes('alt=media')).length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('signed in to Google, a file not granted yet: Open Google\'s picker, Select, and it opens with no second sign-in', async ({ page }) => {
  const bytes = await fixtureBytes();
  await useTestConfig(page.context());
  const drive = await routeDrive(page.context(), bytes, { isPublic: false });
  const errors = watchErrors(page, { expected404: true, itsWindows: true });
  await page.goto(`/?${PINNED}data=gdrive:${DRIVE_ID}`, { waitUntil: 'domcontentloaded' });
  await openPanels(page);
  await signInToGoogle(page, drive);
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  // Signed in, and Google no longer reads the file with that sign-in (as for
  // any file the person has not chosen for Cellucid): the page asks for the
  // picker, never for a sign-in, and opens nothing by itself.
  drive.picked = false;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openPanels(page);
  await expect(page.locator('#data-sign-in-text')).toHaveText('Choose this file in Google\'s picker.');
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Open Google\'s picker');
  expect(await statusLines(page)).toBe(1);
  expect(page.context().pages()).toHaveLength(1);
  const opened = page.waitForEvent('popup');
  await page.locator('#data-sign-in-btn').click();
  const googleWindow = await opened;
  // The picker shows at once: the window asks for no click of its own, since Google opens no window.
  await expect(googleWindow.locator('#google-picker-select')).toBeVisible();
  await expect(googleWindow.locator('#continue')).toBeHidden();
  await selectInPicker(googleWindow, drive);
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  await expect.poll(() => googleWindow.isClosed()).toBe(true);
  await expect(page.locator('#data-sign-in-text')).toHaveText('Signed in to Google');
  expect(errors).toEqual([]);
});

test('taking the Google step again closes the window it had open and signs in through a new one', async ({ page }) => {
  const bytes = await fixtureBytes();
  await useTestConfig(page.context());
  const drive = await routeDrive(page.context(), bytes, { isPublic: false });
  const errors = watchErrors(page, { expected404: true, itsWindows: true });
  await page.goto(`/?${PINNED}data=gdrive:${DRIVE_ID}`, { waitUntil: 'domcontentloaded' });
  await openPanels(page);
  const opened = page.waitForEvent('popup');
  await page.locator('#data-sign-in-btn').click();
  const first = await opened;
  await expect(first.locator('#continue')).toBeVisible();
  // The person leaves that window where it is, lost behind others or forgotten: the step under way
  // says so and keeps its button, on the line and in its notification, and claims nothing else.
  await expect(page.locator('#data-sign-in-text')).toHaveText('Finish in the window that opened.');
  expect(await statusLines(page)).toBe(1);
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Sign in to Google');
  await expect(page.locator('#notification-center .notification-action', { hasText: 'Sign in to Google' })).toHaveCount(1);
  const second = await signInToGoogle(page, drive);
  expect(second).not.toBe(first);
  await expect.poll(() => first.isClosed()).toBe(true);
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  await expect.poll(() => second.isClosed()).toBe(true);
  await expect(page.locator('#data-sign-in-text')).toHaveText('Signed in to Google');
  expect(errors).toEqual([]);
});

test('a Cellucid embedded in another site\'s page signs in to Google through its window, which answers its opener', async ({ page }) => {
  const bytes = await fixtureBytes();
  const context = page.context();
  await useTestConfig(context);
  const drive = await routeDrive(context, bytes, { isPublic: false });
  // A page of another site that frames the app as a notebook widget does
  // (`fixtures/embedding-page.html`): served by the suite's own server on the
  // port that never sends the isolation headers, under a name that is not the
  // app's (every engine resolves `<name>.localhost` to this machine).
  const app = `${APP_ORIGIN}/?${PINNED}data=gdrive:${DRIVE_ID}`;
  const notebook = `http://notebook.localhost:${SAMPLE_PORT}/tests/browser/fixtures/embedding-page.html?src=${encodeURIComponent(app)}`;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(notebook, { waitUntil: 'domcontentloaded' });
  const viewer = page.frameLocator('#viewer');
  await expect(viewer.locator('#data-sign-in-text')).toHaveText('Private file on Google Drive.');
  // The step as a notification, which a person finds whatever panel is open.
  const signIn = viewer.locator('#notification-center .notification-action', { hasText: 'Sign in to Google' });
  await expect(signIn).toHaveCount(1);
  const googleWindow = await signInToGoogle(page, drive, {
    button: signIn,
    // A window of the site's own, in its own tab: the embedded page's storage is partitioned away
    // from it, so the page listens for its window's messages, and the window keeps it as its opener.
    inWindow: async opened => {
      expect(await opened.evaluate(() => window.top === window.self && window.opener !== null)).toBe(true);
    },
  });
  await expect(viewer.locator('#dataset-cells')).toHaveText('120');
  await expect.poll(() => googleWindow.isClosed()).toBe(true);
  expect(drive.scripts.every(address => new URL(address).pathname === '/assets/auth/google.html')).toBe(true);
  expect(errors).toEqual([]);
});

test('a sign-in that takes longer than the startup deadline: the opening waits for it, and signing in opens the file', async ({ page }) => {
  // The person's time in Google's sign-in window is not a request's
  // silence: the opening neither fails ("nothing arrived for 60 s") nor needs
  // a reload once the sign-in is done.
  const bytes = await fixtureBytes();
  await useTestConfig(page.context());
  const drive = await routeDrive(page.context(), bytes, { isPublic: true, heldBack: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install();
  await page.goto(`/?${PINNED}data=gdrive:${DRIVE_ID}`, { waitUntil: 'domcontentloaded' });
  await openPanels(page);
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Sign in to Google');
  // Three startup deadlines pass while the person reads the step.
  await page.clock.fastForward('03:00');
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Sign in to Google');
  await expect(page.locator('#cellucid-startup-failure')).toHaveCount(0);
  await expect(page.locator('.notification-error')).toHaveCount(0);
  await signInToGoogle(page, drive);
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  expect(errors).toEqual([]);
});

/**
 * Microsoft's sign-in page, token endpoint, Graph and download host for one
 * OneDrive file. The sign-in page sends its window back with a code
 * `returnAfterMs` after `signedIn` settles (the person signs in when the spec
 * says so), from a page that sets `headers` (a Cross-Origin-Opener-Policy
 * that cuts the window off from Cellucid).
 */
async function routeOneDrive(context, bytes, { signedIn = Promise.resolve(), returnAfterMs = 0, headers = {} } = {}) {
  const seen = { tokenBodies: [], downloads: [], graph: [], authorize: [] };
  await context.route('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?**', route => {
    const url = new URL(route.request().url());
    seen.authorize.push(url);
    const back = `${url.searchParams.get('redirect_uri')}#code=CODE-1&state=${encodeURIComponent(url.searchParams.get('state'))}`;
    return route.fulfill({
      status: 200,
      headers,
      contentType: 'text/html',
      body: `<!doctype html><script>fetch('/signed-in').then(() => setTimeout(() => location.replace(${JSON.stringify(back)}), ${returnAfterMs}));</script>`,
    });
  });
  await context.route('https://login.microsoftonline.com/signed-in', async route => {
    await signedIn;
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'yes' });
  });
  await context.route('https://login.microsoftonline.com/common/oauth2/v2.0/token', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
    seen.tokenBodies.push(Object.fromEntries(new URLSearchParams(route.request().postData() ?? '')));
    return route.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify({ access_token: TOKEN, refresh_token: 'REFRESH-MARKER', expires_in: 3600, scope: 'Files.Read openid' }),
    });
  });
  await context.route('https://graph.microsoft.com/v1.0/**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
    seen.graph.push({ url: route.request().url(), headers: route.request().headers() });
    const item = {
      id: 'ITEM!101', name: 'atlas.h5ad', size: bytes.length, file: {}, cTag: 'c1',
      parentReference: { driveId: 'drive1' }, webUrl: 'https://onedrive.live.com/?id=x',
      '@microsoft.graph.downloadUrl': 'https://dl.fake.test/download.aspx?tempauth=TEMPAUTH-MARKER',
    };
    // As Graph answers: a $select keeps only the plain fields it names, and
    // drops the download URL even when it names it.
    const select = new URL(route.request().url()).searchParams.get('$select');
    const body = select === null
      ? item
      : Object.fromEntries(Object.entries(item).filter(([key]) => select.split(',').includes(key) && !key.startsWith('@')));
    return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await context.route('https://dl.fake.test/**', route => {
    seen.downloads.push(route.request().headers());
    return serveRange(route, bytes);
  });
  return seen;
}

/** Record every `window.open` the page makes, and what it asked for. */
async function recordWindowOpens(page) {
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    window.__cellucidOpens = [];
    window.open = (...args) => {
      window.__cellucidOpens.push({ url: String(args[0] ?? ''), name: args[1] ?? '' });
      return open(...args);
    };
  });
  return () => page.evaluate(() => window.__cellucidOpens);
}

eachWay('a OneDrive share link: Sign in with Microsoft (PKCE popup), then read from its download URL by drive and item', async ({ page, isolated }) => {
  const bytes = await fixtureBytes();
  const context = page.context();
  await useTestConfig(context);
  // Microsoft's sign-in page sends the popup back with a code at once.
  const seen = await routeOneDrive(context, bytes);
  const opens = await recordWindowOpens(page);
  const errors = watchErrors(page);
  const share = 'https://1drv.ms/u/c/12a1b84edebf20f7/EVjJu5abc';
  await page.goto(`/?${PINNED}data=${encodeURIComponent(share)}`, { waitUntil: 'domcontentloaded' });
  expect(await isIsolated(page)).toBe(isolated);
  await openPanels(page);
  await expect(page.locator('#data-sign-in-text')).toHaveText('OneDrive files open after a sign-in.');
  expect(await statusLines(page)).toBe(1);
  await expect(page.locator('#data-sign-in-btn')).toBeEnabled();
  // The opening asks for the click; it opens nothing by itself.
  expect(await opens()).toEqual([]);
  const popup = page.waitForEvent('popup');
  await page.locator('#data-sign-in-btn').click();
  const signInWindow = await popup;
  // The sign-in window opens on this site inside the click, never before it,
  // then goes to Microsoft. Opened at no address of Microsoft's: Safari gives
  // a window opened at login.microsoftonline.com to a Mac's single sign-on
  // extension (Company Portal), which signs in where nobody sees and closes
  // the window.
  expect(await opens()).toEqual([{ url: '', name: 'cellucid-microsoft-sign-in' }]);
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  expect(seen.authorize).toHaveLength(1);
  // The return page closed once this page answered that it had the code.
  await expect.poll(() => signInWindow.isClosed()).toBe(true);
  // The code was redeemed in the page, with the verifier and no secret.
  expect(seen.tokenBodies).toHaveLength(1);
  expect(seen.tokenBodies[0].grant_type).toBe('authorization_code');
  expect(seen.tokenBodies[0].code).toBe('CODE-1');
  expect(seen.tokenBodies[0].code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect('client_secret' in seen.tokenBodies[0]).toBe(false);
  expect(seen.graph[0].headers.prefer).toBe('redeemSharingLink');
  expect(seen.graph[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
  // The download host gets no token.
  expect(seen.downloads.every(headers => headers.authorization === undefined)).toBe(true);
  // Named from now on by drive and item (sessions, Share), never by the
  // share link or a token.
  await expect(page.locator('#data-link-connection-target')).toHaveAttribute('data-full-text', 'onedrive:drive1/ITEM!101');
  await expect.poll(() => new URL(page.url()).searchParams.get('data')).toBe('onedrive:drive1/ITEM!101');
  expect(page.url()).not.toContain('TEMPAUTH');
  expect(page.url()).not.toContain(TOKEN);
  expect(errors).toEqual([]);
});

eachWay('a Microsoft sign-in window cut off from Cellucid (Cross-Origin-Opener-Policy) is never called closed, and signs in when it returns', async ({ page, isolated }) => {
  const bytes = await fixtureBytes();
  const context = page.context();
  await useTestConfig(context);
  // The sign-in page cuts its window off from the opener, and the person
  // takes a while: the browser then tells the opener its window is "closed",
  // though it is open and the person is signing in there.
  const { promise: signedIn, resolve: signIn } = Promise.withResolvers();
  const seen = await routeOneDrive(context, bytes, { signedIn, returnAfterMs: 2500, headers: { 'Cross-Origin-Opener-Policy': 'same-origin' } });
  // Every line the sign-in step shows, in order.
  await page.addInitScript(() => {
    window.__cellucidSignInLines = [];
    document.addEventListener('DOMContentLoaded', () => {
      const text = document.getElementById('data-sign-in-text');
      new MutationObserver(() => window.__cellucidSignInLines.push(text.textContent))
        .observe(text, { childList: true, characterData: true, subtree: true });
    });
  });
  const errors = watchErrors(page);
  await page.goto(`/?${PINNED}data=${encodeURIComponent('https://1drv.ms/u/c/12a1b84edebf20f7/EVjJu5abc')}`, { waitUntil: 'domcontentloaded' });
  // Isolated, the page's own policy cuts the window off as well, before Microsoft's page does.
  expect(await isIsolated(page)).toBe(isolated);
  await openPanels(page);
  await expect(page.locator('#data-sign-in-btn')).toBeEnabled();
  const popup = page.waitForEvent('popup');
  await page.locator('#data-sign-in-btn').click();
  await popup;
  await expect.poll(() => seen.authorize.length).toBe(1);
  // Under way, the step keeps its button on the line and in its notification.
  await expect(page.locator('#data-sign-in-text')).toHaveText('Finish in the window that opened.');
  expect(await statusLines(page)).toBe(1);
  await expect(page.locator('#data-sign-in-btn')).toBeEnabled();
  await expect(page.locator('#notification-center .notification-action', { hasText: 'Sign in with Microsoft' })).toHaveCount(1);
  // The window's return page reaches this page all the same.
  signIn();
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  await expect(page.locator('#data-sign-in-text')).toHaveText('Signed in to Microsoft');
  const lines = await page.evaluate(() => window.__cellucidSignInLines);
  // Nothing was said of the window, in any engine: only that the step was under way, then who is signed in.
  expect(lines.filter(line => /closed/i.test(line))).toEqual([]);
  expect(lines.at(-1)).toBe('Signed in to Microsoft');
  expect(seen.tokenBodies).toHaveLength(1);
  expect(seen.tokenBodies[0].code).toBe('CODE-1');
  await expect(page.locator('#data-sign-in-step')).toBeVisible();
  expect(errors).toEqual([]);
});

eachWay('a Microsoft sign-in window the person closes leaves the step with its button, and the next click signs in', async ({ page, isolated }) => {
  const bytes = await fixtureBytes();
  const context = page.context();
  await useTestConfig(context);
  const seen = await routeOneDrive(context, bytes);
  // The first window never reaches Microsoft's page, and the person closes it.
  // It never shows an http(s) page: macOS WebKit can end its browser process
  // when a window is closed moments after it showed one (its Screen Time
  // observer, `helpers/downloads.mjs`). What this page does is the same
  // either way: it is told nothing of a window that closes.
  let refused = 0;
  await context.route('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?**', route => {
    if (refused > 0) return route.fallback();
    refused += 1;
    return route.abort();
  });
  const errors = watchErrors(page);
  await page.goto(`/?${PINNED}data=${encodeURIComponent('https://1drv.ms/u/c/12a1b84edebf20f7/EVjJu5abc')}`, { waitUntil: 'domcontentloaded' });
  expect(await isIsolated(page)).toBe(isolated);
  await openPanels(page);
  await expect(page.locator('#data-sign-in-btn')).toBeEnabled();
  const opened = page.waitForEvent('popup');
  await page.locator('#data-sign-in-btn').click();
  const popup = await opened;
  const underWay = 'Finish in the window that opened.';
  await expect(page.locator('#data-sign-in-text')).toHaveText(underWay);
  await expect.poll(() => refused).toBe(1);
  await popup.close();
  // Nothing is claimed about the window: the step stays as it was, its button
  // one click away on the line and in its notification.
  await expect(page.locator('#data-sign-in-text')).toHaveText(underWay);
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Sign in with Microsoft');
  await expect(page.locator('#data-sign-in-btn')).toBeEnabled();
  await expect(page.locator('#notification-center .notification-action', { hasText: 'Sign in with Microsoft' })).toHaveCount(1);
  // The same button opens the window again, and this time Microsoft answers.
  const reopened = page.waitForEvent('popup');
  await page.locator('#data-sign-in-btn').click();
  const second = await reopened;
  await expect(page.locator('#dataset-cells')).toHaveText('120');
  await expect.poll(() => second.isClosed()).toBe(true);
  expect(seen.tokenBodies).toHaveLength(1);
  await expect(page.locator('#data-sign-in-text')).toHaveText('Signed in to Microsoft');
  expect(errors).toEqual([]);
});

test('a work account whose organization lets only an administrator approve Cellucid: the step says so, links the steps, offers another account', async ({ page }) => {
  const context = page.context();
  await useTestConfig(context);
  const prompts = [];
  // Microsoft answers as a tenant does that lets only an administrator approve an app.
  await context.route('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?**', route => {
    const url = new URL(route.request().url());
    prompts.push(url.searchParams.get('prompt'));
    const description = 'AADSTS90094: An administrator of Helmholtz Zentrum München has set a policy that prevents you from granting Cellucid the permissions it is requesting.';
    const back = `${url.searchParams.get('redirect_uri')}#error=access_denied&error_description=${encodeURIComponent(description)}&state=${encodeURIComponent(url.searchParams.get('state'))}`;
    return route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><script>location.replace(${JSON.stringify(back)});</script>` });
  });
  const errors = watchErrors(page);
  await page.goto(`/?${PINNED}data=${encodeURIComponent('https://hmgu-my.sharepoint.com/:u:/g/personal/x/EVjJu5abc')}`, { waitUntil: 'domcontentloaded' });
  await openPanels(page);
  await expect(page.locator('#data-sign-in-btn')).toBeEnabled();
  const first = page.waitForEvent('popup');
  await page.locator('#data-sign-in-btn').click();
  // The return page closes once this page answered that it had Microsoft's answer.
  const firstWindow = await first;
  await expect.poll(() => firstWindow.isClosed()).toBe(true);
  await expect(page.locator('#data-sign-in-text')).toContainText(
    'Your organization (Helmholtz Zentrum München) lets only an administrator approve Cellucid.'
  );
  await expect(page.locator('#data-sign-in-btn')).toHaveText('Use another account');
  const help = page.locator('#data-sign-in-help');
  await expect(help).toBeVisible();
  await expect(help).toHaveText('How an administrator approves Cellucid');
  await expect(help).toHaveAttribute('href', /16_private_drive_onedrive\.html#work-and-school-accounts-administrator-approval$/);
  // Beside a help link and "Use another account" the reason is not squeezed to a
  // column one letter wide; it takes the line's first row whole.
  const widths = await page.evaluate(() => ({
    line: document.getElementById('data-sign-in-step').getBoundingClientRect().width,
    text: document.getElementById('data-sign-in-text').getBoundingClientRect().width,
  }));
  expect(widths.text).toBeGreaterThan(widths.line * 0.9);
  // The opening waits for the person: no stall, no failure.
  await expect(page.locator('#cellucid-startup-failure')).toHaveCount(0);
  // Another account: Microsoft's account chooser.
  const second = page.waitForEvent('popup');
  await page.locator('#data-sign-in-btn').click();
  const secondWindow = await second;
  await expect.poll(() => secondWindow.isClosed()).toBe(true);
  await expect.poll(() => prompts.length).toBe(2);
  expect(prompts).toEqual([null, 'select_account']);
  expect(errors).toEqual([]);
});
