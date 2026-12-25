/**
 * Agents › Your AI app (`app/agent/connect/`): the app a person has and what it
 * takes, and this page's link to the Cellucid relay, against a relay played by
 * the spec (`helpers/relay-play.mjs`: `page.routeWebSocket` on the deployed
 * relay's `/tab`, so nothing leaves the machine).
 *
 * - The app chosen has its one press and its question, and is chosen again on
 *   the next visit; what is the relay's shows with an app that works in this
 *   tab, and with whichever app a connection comes from.
 * - The approval link (`#cellucid_connect=…`): its code leaves the address
 *   before anything runs, the browser pairs, the dialog says who asks and
 *   the code; Allow answers the relay, the panel says who is connected.
 * - Manage… lists the connection, Remove ends it; Forget this browser asks
 *   in place, ends them all and deletes the pairing.
 * - A code typed in this browser: a wrong one is said under the box; a
 *   typed code warns; one started in another browser is refused with the
 *   relay's sentence; Deny, and closing the dialog, deny. Every claim is the
 *   credentialed request (`/oauth/claim`) with this browser's tab secret.
 * - The status line follows the link: offline, retrying, back.
 * - A tool call through the relay runs as the agent: a dataset opened by
 *   name, a refusal naming what exists, a picture of the view and one of a
 *   plot, each as image content with the card's metadata.
 * - Of two apps that ask, a press answers the one it began on.
 * - A phone's width: the panel and the dialog fit without scrolling sideways.
 */
import { expect, test } from './helpers/test.mjs';
import { NONE, START, TRAJECTORY, expectSettledOn, observePage, startUrl } from './helpers/dataset-loading.mjs';
import { startOver, expectStarted } from './helpers/start.mjs';
import { installClipboard } from './helpers/clipboard.mjs';
import { whenNotified } from './helpers/what-pages-said.mjs';
import { answerByKey, tabKey, whenQuestionDrawn } from './helpers/dialog-keys.mjs';
import { openPhoneSheet } from './helpers/panels.mjs';
import { fingerAcross, middleOf, nextFrames, pressAcross } from './helpers/press-across.mjs';
import { SECRET_KEY, callTool, playRelay, received } from './helpers/relay-play.mjs';
import { resultJson } from './helpers/agent-chat.mjs';
import { plainText } from '../../assets/js/app/agent/bridge/mcp-content.js';

const UNKNOWN_APP = Object.freeze({
  // As the relay names an app no host vouches for: as an app on this computer, its own name only quoted.
  agent: 'An app on this computer', name: 'Notes helper', host: null, redirectHost: '127.0.0.1', loopback: true, known: false, registration: 'registered',
});

const status = page => page.locator('#agent-connect-status');
const dialog = page => page.locator('#agent-approval-dialog');

test('the approval link: its code leaves the address, Allow connects, Manage… removes it, Forget ends all', async ({ page, browserName }) => {
  const errors = await observePage(page);
  const relay = await playRelay(page);
  await page.goto(`${startUrl()}#cellucid_connect=ABCD-EFGH`, { waitUntil: 'domcontentloaded' });
  await expect(dialog(page)).toBeVisible();
  // Taken out of the address before any module ran: a reload or a bookmark never carries it.
  expect(new URL(page.url()).hash).toBe('');
  await expect(page.locator('#agent-approval-title')).toHaveText('Connect Claude?');
  await expect(page.locator('#agent-approval-who')).toHaveText(/^Claude \(claude\.ai\) asks to work in Cellucid in this browser/);
  await expect(page.locator('#agent-approval-where')).toHaveText('The answer goes to claude.ai.');
  await expect(page.locator('#agent-approval-code')).toHaveText('ABCD-EFGH');
  await expect(page.locator('#agent-approval-warnings li')).toHaveText([
    'Allow only if you asked Claude to connect just now, never for a link someone sent you.',
  ]);
  // It opens on its words, Deny next: Enter, pressed as it comes, answers nothing.
  await expect(page.locator('#agent-approval-who')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press(tabKey(browserName));
  await expect(page.locator('#agent-approval-deny')).toBeFocused();
  await expect(dialog(page)).toBeVisible();
  const claim = await received(relay, 'claim');
  expect(claim.code).toBe('ABCDEFGH');
  // Claiming paired the browser: its tab secret is kept, and named the pairing in the claim.
  expect(await page.evaluate(key => localStorage.getItem(key), SECRET_KEY)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(claim.secret).toBe(await page.evaluate(key => localStorage.getItem(key), SECRET_KEY));
  expect(claim.origin).toBe(new URL(page.url()).origin);

  await page.locator('#agent-approval-allow').click();
  expect(await received(relay, 'decide')).toMatchObject({ code: 'ABCDEFGH', allow: true });
  await expect(dialog(page)).toBeHidden();
  await whenNotified(page, /Claude is connected\. Go back to Claude to continue\./);
  await expect(status(page)).toHaveText('Claude connected');
  await expect(status(page)).toHaveAttribute('data-tone', 'success');
  await expect(page.locator('#agents-section')).toHaveJSProperty('open', true);
  await expectSettledOn(page, START);
  // The relay hears which dataset the tab shows.
  await received(relay, 'state', message => message.dataset === START.name);
  // Starting over closes the dataset and leaves the connection, which hears that none is shown.
  const sent = relay.sent.length;
  await startOver(page);
  await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
  await expect.poll(() => relay.sent.slice(sent).findLast(message => message.type === 'state')?.dataset).toBeNull();
  await expect(status(page)).toHaveText('Claude connected');

  await page.locator('#agent-connections-open-btn').click();
  const rows = page.locator('#agent-connections-list .agent-connection-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('.agent-connection-title')).toHaveText('Claude');
  await expect(rows.locator('.agent-connection-meta')).toHaveText('claude.ai · connected now · used now');
  await rows.getByRole('button', { name: 'Remove Claude' }).click();
  expect((await received(relay, 'disconnect')).grant).toBe('g1');
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#agent-connections-empty')).toBeVisible();
  await expect(page.locator('#agent-connections-status')).toHaveText('Claude was removed: it must be approved again to work here.');

  await page.locator('#agent-forget-btn').click();
  await expect(page.locator('#agent-forget-confirm')).toBeVisible();
  await expect(page.locator('#agent-forget-no')).toBeFocused();
  await page.locator('#agent-forget-yes').click();
  await received(relay, 'forget');
  await whenNotified(page, /This browser was forgotten: every agent connection made through it has ended\./);
  await page.keyboard.press('Escape');
  await expect(status(page)).toHaveText('Not connected yet');
  expect(await page.evaluate(key => localStorage.getItem(key), SECRET_KEY)).toBeNull();
  expect(errors).toEqual([]);
});

test('a typed code: a wrong one is said, a typed one warns, Deny and closing the dialog deny', async ({ page }) => {
  const errors = await observePage(page);
  const relay = await playRelay(page, { client: UNKNOWN_APP });
  await page.goto(startUrl(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expectSettledOn(page, START);
  // Never paired: nothing is dialled until the person connects.
  await expect(status(page)).toHaveText('Not connected yet');
  expect(relay.opened).toBe(0);
  await page.locator('#agents-section > summary').click();
  await expect(page.locator('#agent-app-open')).toHaveAttribute('href', /^https:\/\/claude\.ai\/.*connectorUrl=https%3A%2F%2Fmcp\.cellucid\.com$/);

  await page.locator('#agent-connect-code').fill('XYZ');
  await page.locator('#agent-connect-code').press('Enter');
  await expect(page.locator('#agent-connect-code-status')).toHaveText('Codes look like ABCD-EFGH.');
  await expect(page.locator('#agent-connect-code-status')).toHaveAttribute('title', 'A connect code has eight letters and digits, like ABCD-EFGH.');
  await expect(page.locator('#agent-connect-code-status')).toHaveAttribute('data-tone', 'warning');

  // Case, spaces and look-alike letters are forgiven, as on the relay's page.
  await page.locator('#agent-connect-code').fill('abcd efgo');
  await page.locator('#agent-connect-code-btn').click();
  await expect(dialog(page)).toBeVisible();
  expect((await received(relay, 'claim')).code).toBe('ABCDEFG0');
  await expect(page.locator('#agent-approval-title')).toHaveText('Connect an app on this computer?');
  await expect(page.locator('#agent-approval-who')).toHaveText(/^An app on this computer, which calls itself “Notes helper”, asks to work/);
  await expect(page.locator('#agent-approval-where')).toHaveText('The answer goes to an app on this computer (127.0.0.1).');
  await expect(page.locator('#agent-approval-warnings li')).toHaveText([
    'Allow only if you started connecting Cellucid from this app yourself, just now.',
    'Allow only a code you see on your own screen now, never one someone sent you.',
  ]);
  await page.locator('#agent-approval-deny').click();
  expect(await received(relay, 'decide')).toMatchObject({ code: 'ABCDEFG0', allow: false });
  await expect(dialog(page)).toBeHidden();
  await whenNotified(page, /An app on this computer was not connected\./);
  await expect(status(page)).toHaveText('Ready · no agent yet');

  // A code the relay does not know: one short line, the relay's sentence in a notification.
  await page.locator('#agent-connect-code').fill('ZZZZ-ZZZZ');
  await page.locator('#agent-connect-code').press('Enter');
  await expect(page.locator('#agent-connect-code-status')).toHaveText('Code not accepted');
  await expect(page.locator('#notification-center')).toContainText('was not accepted: This connect code is unknown or has expired. Start connecting again from Claude or ChatGPT.');
  await expect(dialog(page)).toBeHidden();

  // A code started in another browser (a link or code someone sent): refused by the relay, said the same way.
  await page.locator('#agent-connect-code').fill('YYYY-YYYY');
  await page.locator('#agent-connect-code').press('Enter');
  await expect(page.locator('#agent-connect-code-status')).toHaveText('Code not accepted');
  await expect(page.locator('#notification-center')).toContainText('This connect code was started in another browser, so it cannot connect this one.');
  await expect(dialog(page)).toBeHidden();

  // Closing the question (Escape) denies it too.
  await page.locator('#agent-connect-code').fill('WXYZ-2345');
  await page.locator('#agent-connect-code').press('Enter');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await received(relay, 'decide', message => message.code === 'WXYZ2345')).toMatchObject({ allow: false });
  await expect(dialog(page)).toBeHidden();
  expect(relay.connections).toEqual([]);
  expect(errors).toEqual([]);
});

test('of two apps that ask, a press answers the one it began on: not the next, let go over it, nor with the same key pressed again', async ({ page, browserName }) => {
  const errors = await observePage(page);
  await page.goto(startUrl(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expectSettledOn(page, START);
  await page.evaluate(async () => {
    const { createApprovalDialog } = await import('/assets/js/app/agent/connect/approval-dialog.js');
    const part = name => document.getElementById(`agent-approval-${name}`);
    const parts = ['dialog', 'title', 'who', 'where', 'warnings', 'code', 'status', 'allow', 'deny'];
    window.__answers = [];
    window.__approvals = createApprovalDialog(Object.fromEntries(parts.map(name => [name, part(name)])), {
      decide: async (code, allow) => { window.__answers.push(`${code} ${allow ? 'allowed' : 'denied'}`); }, decided() {}, failed() {},
    });
  });
  const asked = codes => page.evaluate(list => {
    for (const code of list) window.__approvals.ask({ code, display: code, via: 'typed', client: { agent: 'Claude', name: 'Claude', host: 'claude.ai', redirectHost: 'claude.ai', loopback: false, known: true } });
  }, codes);
  const gone = code => page.evaluate(which => window.__approvals.expire(which), code);
  const answers = () => page.evaluate(() => window.__answers);
  const code = page.locator('#agent-approval-code');
  const allow = page.locator('#agent-approval-allow');

  // The first expires under the press; the second stands there when it is let go.
  await asked(['FIRST', 'SECOND']);
  await pressAcross(page, allow, () => gone('FIRST'));
  await expect(code).toHaveText('SECOND');
  if (browserName === 'chromium') {
    await gone('SECOND');
    await expect(dialog(page)).toBeHidden();
    await asked(['FIRST', 'SECOND']);
    await fingerAcross(page, await middleOf(allow), () => gone('FIRST'));
    await expect(code).toHaveText('SECOND');
  }
  await nextFrames(page);
  expect(await answers()).toEqual([]);
  await expect(dialog(page)).toBeVisible();

  // Enter twice, and held: the first alone is answered.
  await asked(['THIRD', 'FOURTH']);
  await whenQuestionDrawn(dialog(page));
  await allow.focus();
  await page.keyboard.press('Enter');
  await expect(code).toHaveText('THIRD');
  await whenQuestionDrawn(dialog(page));
  await page.keyboard.press('Enter');
  await allow.focus();
  await page.keyboard.down('Enter');
  await expect(code).toHaveText('FOURTH');
  await whenQuestionDrawn(dialog(page));
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await nextFrames(page);
  expect(await answers()).toEqual(['SECOND allowed', 'THIRD allowed']);
  await expect(dialog(page)).toBeVisible();
  await answerByKey(allow);
  await expect.poll(answers).toEqual(['SECOND allowed', 'THIRD allowed', 'FOURTH allowed']);
  await expect(dialog(page)).toBeHidden();
  expect(errors).toEqual([]);
});

test('the app a person has: one press, one question, chosen again on the next visit until another app connects', async ({ page }) => {
  const errors = await observePage(page);
  await playRelay(page);
  await page.addInitScript(installClipboard);
  await page.goto(startUrl(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expectSettledOn(page, START);
  await page.locator('#agents-section > summary').click();
  const app = page.locator('#agent-app');
  const relayOnly = [status(page), page.locator('#agent-connect-code-form'), page.locator('#agent-connections-open-btn')];
  for (const part of relayOnly) await expect(part).toBeVisible();

  await app.selectOption({ label: 'Claude Code' });
  for (const part of relayOnly) await expect(part).toBeHidden();
  await expect(page.locator('#agent-connect-permissions-change')).toBeVisible();
  await expect(page.locator('#agent-app-open')).toHaveAttribute('href', /^claude-cli:/);
  await page.locator('#agent-app-copy').click();
  await expect(page.locator('#agent-app-next')).toHaveText('Copied: paste it in Claude Code.');
  expect((await page.evaluate(() => window.__copied))[0]).toContain('https://app.cellucid.com/setup.md');
  // A sample is open, no file of the person's: the question names none.
  await expect(page.locator('#agent-app-question')).toHaveValue('Using Cellucid, analyze my file.');
  await page.locator('#agent-app-question-copy').click();
  await expect.poll(() => page.evaluate(() => window.__copied[1])).toBe('Using Cellucid, analyze my file.');
  // What was said of one app is not said of the next.
  await app.selectOption({ label: 'Codex' });
  await expect(page.locator('#agent-app-next')).toBeEmpty();
  await expect(page.locator('#agent-app-open')).toBeHidden();

  await page.goto('about:blank');
  await page.goto(`${startUrl()}#cellucid_connect=ABCD-EFGH`, { waitUntil: 'domcontentloaded' });
  await expect(dialog(page)).toBeVisible();
  await expect(app.locator('option:checked')).toHaveText('Claude (web, phone)');
  await page.locator('#agent-approval-allow').click();
  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveText('Claude connected');
  // Shown for the connection, not chosen by the person: theirs is there again on the next visit.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(app.locator('option:checked')).toHaveText('Codex');
  expect(errors).toEqual([]);
});

test('the status line follows the link: offline and retrying, then back by itself', async ({ page }) => {
  const errors = await observePage(page);
  // The relay is down until it has been seen to be: between two tries the line may say Offline for a moment only.
  const relay = await playRelay(page, { refuseFirst: Number.POSITIVE_INFINITY });
  // A browser paired on an earlier visit connects at once.
  await page.addInitScript(key => localStorage.setItem(key, 'A'.repeat(43)), SECRET_KEY);
  await page.goto(startUrl(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(status(page)).toHaveText(/^Offline · retrying (in ~\d+ s|now)$/);
  await expect(status(page)).toHaveAttribute('data-tone', 'warning');
  relay.refused = 0;
  await expect(status(page)).toHaveText('Ready · no agent yet');
  expect(relay.opened).toBeGreaterThan(1);
  await expectSettledOn(page, START);
  // The relay redeployed while connected: its sockets close (1012, service restart); the tab comes back by itself.
  relay.refused = Number.POSITIVE_INFINITY;
  relay.sockets.at(-1).close({ code: 1012, reason: 'service restart' });
  await expect(status(page)).toHaveText(/^Offline · retrying/);
  relay.refused = 0;
  await expect(status(page)).toHaveText('Ready · no agent yet');
  expect(relay.sockets).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('a tool call through the relay runs as the agent: a dataset opened by name, a refusal, pictures of the view and of a plot', async ({ page }) => {
  const errors = await observePage(page);
  const relay = await playRelay(page);
  await page.addInitScript(key => localStorage.setItem(key, 'B'.repeat(43)), SECRET_KEY);
  await page.goto(startUrl(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expectSettledOn(page, START);
  await expect(status(page)).toHaveText('Ready · no agent yet');

  const listed = await callTool(page, relay, 'datasets_list', {});
  expect(listed.result.isError, listed.result.content[0].text).toBe(false);
  const list = resultJson(listed.result.content[0].text);
  expect(list.open).toEqual({ name: START.name, kind: 'sample' });
  expect(list.samples.map(sample => sample.name)).toContain(TRAJECTORY.name);

  const refused = await callTool(page, relay, 'dataset_open', { name: 'zebrafish' });
  expect(refused.result.isError).toBe(true);
  // The names it quotes are marked as data (`refusalText`); as a person reads it, the sentence is whole.
  expect(refused.result.content[0].text.startsWith('There is no dataset <cellucid-data>"zebrafish"</cellucid-data>')).toBe(true);
  expect(plainText(refused.result.content[0].text)).toMatch(/^There is no dataset "zebrafish": the samples are .*"Synthetic trajectory — 1D"/);

  const opened = await callTool(page, relay, 'dataset_open', { name: 'trajectory' });
  expect(opened.result.isError, opened.result.content[0].text).toBe(false);
  expect(resultJson(opened.result.content[0].text)).toEqual({
    name: TRAJECTORY.name, kind: 'sample', cells: TRAJECTORY.cells, total_cells: TRAJECTORY.cells, genes: TRAJECTORY.genes,
    opening: null, saved_states: 0, already_open: false,
  });
  expect(opened.result._meta['cellucid/view'].dataset).toBe(TRAJECTORY.name);
  await expectSettledOn(page, TRAJECTORY);
  await received(relay, 'state', message => message.dataset === TRAJECTORY.name);

  const picture = await callTool(page, relay, 'view_picture', { width: 320, height: 240, legend: false });
  expect(picture.result.isError, picture.result.content[0].text).toBe(false);
  expect(picture.result.content.map(item => item.type)).toEqual(['text', 'image']);
  expect(picture.result.content[1].mimeType).toBe('image/png');
  const body = resultJson(picture.result.content[0].text);
  expect(body.png).toMatchObject({ image: 1, mimeType: 'image/png' });
  // The size asked for is the box the plot fits in (as in a figure export): one side fills it,
  // the other fits inside, and the plot keeps the shape of the view beside the sidebar.
  expect(body.plot.width).toBeLessThanOrEqual(320);
  expect(body.plot.height).toBeLessThanOrEqual(240);
  expect(body.plot.width === 320 || body.plot.height === 240).toBe(true);
  const seen = await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const pane = viewer.getPresentedLayout().panes.find(each => each.viewId === viewer.getFocusedViewId());
    return pane.visibleCssWidth / pane.visibleCssHeight;
  });
  expect(body.plot.width / body.plot.height).toBeCloseTo(seen, 2);
  expect(picture.result._meta['cellucid/view']).toMatchObject({ dataset: TRAJECTORY.name });
  // The agent's opening is no step of either history; its coloring is, labeled as Claude's, and the
  // history reads, undoes and shows steps through the same tools.
  // A field the cells are not colored by: the dataset opens colored by its first coloring
  // (`app/first-coloring.js`), and coloring by that again would be no step.
  const shownField = await page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);
  const categorical = resultJson((await callTool(page, relay, 'fields_list', { kind: 'categorical' })).result.content[0].text).fields;
  const field = categorical.find(each => each.key !== shownField);
  const colored = await callTool(page, relay, 'color_by', { field: { source: 'obs', key: field.key } });
  const stepId = resultJson(colored.result.content[0].text).step.id;
  expect(colored.result._meta).toBeUndefined();
  const history = resultJson((await callTool(page, relay, 'history_get', {})).result.content[0].text);
  expect(history.steps.map(step => step.type)).not.toContain('dataset.open');
  const step = history.steps.find(each => each.id === stepId);
  expect(step).toMatchObject({ origin: 'agent', agent: 'Claude', type: 'color.by' });
  expect(step.turn).toMatch(/^turn-/);
  const undone = resultJson((await callTool(page, relay, 'history_undo', {})).result.content[0].text);
  expect(undone.moved).toBe(true);
  expect(undone.head).not.toBe(stepId);
  const shown = resultJson((await callTool(page, relay, 'history_jump', { step: stepId })).result.content[0].text);
  expect(shown.head).toBe(stepId);
  // The card's picture says which step it is after, named as the chat's figure cards and the State panel name it.
  const after = await callTool(page, relay, 'view_picture', { width: 320, height: 240, legend: false });
  const stepNamed = await page.evaluate(async id => (await import('/assets/js/app/history/model.js')).stepName(id), stepId);
  expect(after.result._meta['cellucid/view'].step).toEqual({ name: stepNamed, label: step.label });

  // A plot's picture: a composition run as the agent (one categorical field's shares in each category of
  // another), then its plot at the size asked, with the card's metadata.
  const samples = categorical.find(each => each.key !== field.key);
  const composition = { cellTypes: field.key, samples: samples.key, condition: '' };
  expect((await callTool(page, relay, 'analysis_composition_set', { options: composition, show: true })).result.isError).toBe(false);
  expect((await callTool(page, relay, 'analysis_run', { analysis: 'composition' })).result.isError).toBe(false);
  const plot = await callTool(page, relay, 'analysis_picture', { analysis: 'composition', width: 400, height: 300 });
  expect(plot.result.isError, plot.result.content[0].text).toBe(false);
  expect(plot.result.content.map(item => item.type)).toEqual(['text', 'image']);
  expect(plot.result.content[1].mimeType).toBe('image/png');
  const png = Buffer.from(plot.result.content[1].data, 'base64');
  // The PNG's own header (IHDR) holds the size drawn.
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([400, 300]);
  const plotBody = resultJson(plot.result.content[0].text);
  expect(plotBody).toMatchObject({
    png: { image: 1, mimeType: 'image/png' }, width: 400, height: 300, of: { kind: 'analysis', analysis: 'composition', in: 'panel' }, stale: false,
  });
  expect(plotBody.title.length).toBeGreaterThan(0);
  expect(plot.result._meta['cellucid/view']).toMatchObject({ dataset: TRAJECTORY.name });
  expect(errors).toEqual([]);
});

test('at a phone\'s width the panel and the approval fit, and both read in the dark theme', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.addInitScript(() => localStorage.setItem('cellucid_theme', 'dark'));
  await playRelay(page);
  await page.goto(`${startUrl()}#cellucid_connect=ABCD-EFGH`, { waitUntil: 'domcontentloaded' });
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // Dark: light text on a dark dialog.
  const luminance = await dialog(page).evaluate(element => {
    const channels = colour => colour.match(/[\d.]+/g).slice(0, 3).map(Number);
    const [br, bg, bb] = channels(getComputedStyle(element).backgroundColor);
    const [tr, tg, tb] = channels(getComputedStyle(element.querySelector('#agent-approval-who')).color);
    return { background: (br + bg + bb) / 3, text: (tr + tg + tb) / 3 };
  });
  expect(luminance.background).toBeLessThan(80);
  expect(luminance.text).toBeGreaterThan(160);
  const fits = selector => page.locator(selector).evaluate(element => element.scrollWidth <= element.clientWidth + 1);
  expect(await fits('#agent-approval-dialog')).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('#agent-approval-allow').click();
  await expect(dialog(page)).toBeHidden();
  await expect(status(page)).toHaveText('Claude connected');
  await openPhoneSheet(page);
  await expect(page.locator('#agents-section')).toHaveJSProperty('open', true);
  await page.locator('#agent-connect-block').scrollIntoViewIfNeeded();
  await expect(status(page)).toBeVisible();
  expect(await fits('#agent-connect-block')).toBe(true);
  // One line: the status line does not wrap.
  const lines = await status(page).evaluate(element => Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)));
  expect(lines).toBe(1);
});
