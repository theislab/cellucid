/**
 * The Connect panel's words (`app/agent/connect/model.js`): one short status
 * line per state of the relay client, with the whole sentence beside it;
 * a connection's row; the approval's sentences and warnings. The AI apps a
 * person can use Cellucid from (`ai-apps.js`): what each takes, the same
 * list in the panel and in the guide. And what an
 * agent receives as a picture (`app/agent/bridge/mcp-content.js`): a
 * result's base64 image, marked so by its schema, as image content; one
 * larger than a chat takes, left out with a sentence.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { AI_APPS, APP_KINDS, SETUP_REQUEST, aiAppOf, appOfConnection, firstQuestion } from '../assets/js/app/agent/connect/ai-apps.js';
import { appName, describeApproval, describeConnection, describeConnectStatus } from '../assets/js/app/agent/connect/model.js';
import { hasPendingConnectCode, takeConnectCode } from '../assets/js/app/agent/bridge/connect-code.js';
import { pngSides, resultValueOf, toolResultOf } from '../assets/js/app/agent/bridge/mcp-content.js';
import { RESULT_IMAGE_MAX_BYTES, RESULT_IMAGE_MAX_SIDE, VIEW_APP } from '../assets/js/app/agent/bridge/relay-protocol.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { catalogDocument } from '../assets/js/app/actions/catalog.js';
import { mcpToolsOf } from '../assets/js/app/agent/bridge/mcp-tools.js';

const status = (state, extra = {}) => ({ state, error: null, retryAt: null, approvals: [], ...extra });

test('one short line per state, the whole sentence beside it', () => {
  const now = 1_000_000;
  const at = (s, context = {}) => describeConnectStatus(s, { paired: true, connections: null, now, ...context });
  assert.deepEqual(at(status('off'), { paired: false }), {
    text: 'Not connected yet',
    detail: 'Not connected. Add Cellucid to your Claude or ChatGPT, then approve the connection here.',
    tone: 'muted',
  });
  assert.equal(at(status('off')).text, 'Off');
  assert.equal(at(status('connecting')).text, 'Connecting…');
  assert.equal(at(status('connected')).text, 'Connected');
  assert.equal(at(status('connected'), { connections: [] }).text, 'Ready · no agent yet');
  assert.equal(at(status('connected'), { connections: [{ agent: 'Claude' }, { agent: 'Claude' }] }).text, 'Claude connected');
  assert.equal(at(status('connected'), { connections: [{ agent: 'Claude' }, { agent: 'ChatGPT' }] }).text, 'Claude and ChatGPT connected');
  assert.equal(at(status('connected'), { connections: [{ agent: 'Claude' }, { agent: 'ChatGPT' }, { agent: 'Goose' }] }).text, '3 agents connected');
  const offline = at(status('retrying', { retryAt: now + 12_000, error: 'The Cellucid relay cannot be reached.' }));
  assert.equal(offline.text, 'Offline · retrying in ~12 s');
  assert.equal(offline.tone, 'warning');
  assert.match(offline.detail, /^The Cellucid relay cannot be reached\. Trying again in ~12 s; it reconnects by itself/);
  assert.equal(at(status('retrying', { retryAt: now + 200 })).text, 'Offline · retrying now');
  assert.equal(at(status('refused')).text, 'Reload the page to reconnect.');
  assert.equal(at(status('unavailable')).text, 'Unavailable: site data is blocked.');
  // One line in the sidebar: every short text stays short.
  for (const state of ['off', 'connecting', 'connected', 'retrying', 'refused', 'unavailable']) {
    assert.ok(at(status(state, { retryAt: now + 3_600_000 })).text.length <= 34, state);
  }
});

const RELAY = 'https://relay.example';

test('every AI app takes Cellucid by one press, which carries the whole request or the connector\'s address', () => {
  for (const app of AI_APPS) {
    assert.ok(app.open !== null || app.copy !== null, app.name);
    assert.ok(APP_KINDS.some(kind => kind.works === app.works), app.name);
    const opened = app.open?.address(RELAY) ?? null;
    const given = app.copy?.text(RELAY) ?? null;
    if (app.works === 'tab') {
      const carried = given ?? new URL(opened).searchParams.get('connectorUrl');
      assert.equal(carried, RELAY, `${app.name} is given this page's relay`);
    } else if (given !== null) {
      assert.equal(given, SETUP_REQUEST, app.name);
      // The app's own link holds the request in its one parameter, as the app reads it.
      if (opened !== null) assert.deepEqual([...new URL(opened).searchParams.values()], [SETUP_REQUEST], app.name);
    }
    // One line in the sidebar.
    for (const press of [app.open, app.copy]) assert.ok((press?.next.length ?? 0) <= 52, `${app.name}: ${press?.next}`);
  }
  assert.equal(aiAppOf(null), AI_APPS[0]);
  assert.equal(aiAppOf('an app no longer listed'), AI_APPS[0]);
});

test('the question names the open file only to an app that opens files', () => {
  const [tab, files] = ['tab', 'files'].map(works => AI_APPS.find(app => app.works === works));
  assert.match(firstQuestion(files, 'pbmc.h5ad'), /pbmc\.h5ad/);
  assert.match(firstQuestion(files, null), /my file/);
  assert.equal(firstQuestion(tab, 'pbmc.h5ad'), firstQuestion(tab, null));
});

test('a connection is shown with the app that asks for it', () => {
  const desktop = aiAppOf('claude-desktop');
  const chatgpt = aiAppOf('chatgpt');
  assert.equal(appOfConnection(desktop, 'ChatGPT'), chatgpt);
  assert.equal(appOfConnection(chatgpt, 'Claude').agent, 'Claude');
  // An app no host vouches for: whatever shows the connection, the one chosen where it does.
  assert.equal(appOfConnection(chatgpt, 'notes.example'), chatgpt);
  assert.equal(appOfConnection(desktop, 'notes.example').works, 'tab');
});

test('the guide lists the apps of the panel by the same names, with the same buttons', async t => {
  const guide = path.join(pythonDocsRoot(), 'user_guide/web_app/g_agents/02_use_cellucid_in_your_ai_app.md');
  if (skipAbsentSibling(t, existsSync(guide), `no guide at ${guide}`)) return;
  const rows = (await readFile(guide, 'utf8'))
    .split('\n').filter(line => line.startsWith('| ')).map(line => line.split('|').map(cell => cell.trim()));
  for (const app of AI_APPS) {
    const row = rows.find(([, name]) => name === app.name);
    assert.ok(row, `${app.name} has a row`);
    assert.ok(row[2].includes(`**${(app.open ?? app.copy).label}**`), `${app.name}: ${row[2]}`);
  }
});

test('a connection says who, through which host, since when and when last used', () => {
  const now = Date.UTC(2026, 10, 3, 12);
  assert.deepEqual(describeConnection({
    agent: 'Claude', client: 'Claude', host: 'claude.ai', createdAt: now - 3 * 86_400_000, lastUsedAt: now - 120_000,
  }, now), { title: 'Claude', meta: 'claude.ai · connected 3 d · used 2 min' });
  assert.deepEqual(describeConnection({
    agent: 'Claude', client: 'Claude Code', host: 'claude.ai', known: true, createdAt: now, lastUsedAt: now,
  }, now), { title: 'Claude (Claude Code)', meta: 'claude.ai · connected now · used now' });
  // An app no host vouches for is named by its host (or as an app on this computer); its own name only in quotes.
  assert.deepEqual(describeConnection({
    agent: 'evil.example', client: 'Claude', host: 'evil.example', known: false, createdAt: now, lastUsedAt: now,
  }, now), { title: 'evil.example (calls itself “Claude”)', meta: 'evil.example · connected now · used now' });
  assert.deepEqual(describeConnection({
    agent: 'An app on this computer', client: 'Claude Code (cli)', host: null, known: false, createdAt: now, lastUsedAt: now,
  }, now), { title: 'An app on this computer (calls itself “Claude Code (cli)”)', meta: 'an app on this computer · connected now · used now' });
});

test('an app named "Claude" that no host vouches for is asked about by its host, its name only quoted', () => {
  const fake = describeApproval({
    display: 'ABCD-EFGH', via: 'link',
    client: { agent: 'evil.example', name: 'Claude', host: 'evil.example', redirectHost: 'evil.example', loopback: false, known: false },
  });
  assert.equal(fake.title, 'Connect evil.example?');
  assert.match(fake.who, /^evil\.example, which calls itself “Claude”, asks to work in Cellucid in this browser/);
  assert.doesNotMatch(fake.title, /Claude/);
  assert.deepEqual(fake.warnings, ['Allow only if you started connecting Cellucid from this app yourself, just now.']);
  assert.equal(appName('Claude', 'Claude', true), 'Claude');
  assert.equal(appName('An app on this computer', null, false), 'An app on this computer');
});

test('the approval says who asks, where the answer goes, and warns about an unknown app, a link or a typed code', () => {
  const known = describeApproval({
    display: 'ABCD-EFGH', via: 'link',
    client: { agent: 'Claude', name: 'Claude', host: 'claude.ai', redirectHost: 'claude.ai', loopback: false, known: true },
  });
  assert.equal(known.title, 'Connect Claude?');
  assert.match(known.who, /^Claude \(claude\.ai\) asks to work in Cellucid in this browser/);
  assert.equal(known.where, 'The answer goes to claude.ai.');
  // A link can come from anyone's Claude; the relay cannot tell whose.
  assert.deepEqual(known.warnings, ['Allow only if you asked Claude to connect just now, never for a link someone sent you.']);
  const typed = describeApproval({
    display: 'ABCD-EFGH', via: 'typed',
    client: { agent: 'An app on this computer', name: 'Notes app', host: null, redirectHost: '127.0.0.1', loopback: true, known: false },
  });
  assert.equal(typed.title, 'Connect an app on this computer?');
  assert.match(typed.who, /^An app on this computer, which calls itself “Notes app”, asks/);
  assert.equal(typed.where, 'The answer goes to an app on this computer (127.0.0.1).');
  assert.deepEqual(typed.warnings, [
    'Allow only if you started connecting Cellucid from this app yourself, just now.',
    'Allow only a code you see on your own screen now, never one someone sent you.',
  ]);
});

/** A PNG's first bytes (signature and IHDR) for a picture of `width` × `height`, as base64. */
function pngOf(width, height, extra = 0) {
  const bytes = new Uint8Array(33 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return Buffer.from(bytes).toString('base64');
}

test('a picture read reaches an agent as an image, not as text, and the text says where it was', async () => {
  const definition = getActionCatalog().get('view.picture');
  const png = pngOf(640, 480, 300);
  assert.deepEqual(pngSides(png), { width: 640, height: 480 });
  const result = await toolResultOf({
    definition, step: null,
    outcome: { png, width: 640, height: 480, plot: { width: 640, height: 480 }, view: 'live', notes: [] },
  });
  assert.equal(result.isError, false);
  assert.equal(result.content.length, 2);
  assert.deepEqual(result.content[1], { type: 'image', data: png, mimeType: 'image/png' });
  const body = resultValueOf(result.content[0].text);
  assert.deepEqual(body.png, { image: 1, mimeType: 'image/png', bytes: 333 });
  assert.equal(body.view, 'live');
  assert.ok(!result.content[0].text.includes(png));
});

test('a picture larger than a chat takes is left out with a sentence, never sent to be refused', async () => {
  const definition = getActionCatalog().get('view.picture');
  const huge = pngOf(RESULT_IMAGE_MAX_SIDE + 1, 600);
  const wide = await toolResultOf({
    definition, step: null,
    outcome: { png: huge, width: RESULT_IMAGE_MAX_SIDE + 1, height: 600, plot: { width: 100, height: 100 }, view: 'live', notes: [] },
  });
  assert.equal(wide.content.length, 1);
  assert.match(wide.content[0].text, /\[Cellucid: picture 1 is 8,001 × 600 pixels, more than a chat takes \(8,000 a side\), so it is left out\. Ask for a smaller one\.\]$/);
  const heavy = 'A'.repeat(RESULT_IMAGE_MAX_BYTES + 4);
  const big = await toolResultOf({
    definition, step: null,
    outcome: { png: heavy, width: 10, height: 10, plot: { width: 10, height: 10 }, view: 'live', notes: [] },
  });
  assert.equal(big.content.length, 1);
  assert.match(big.content[0].text, /more than a chat takes \(10,485,760 encoded\), so it is left out/);
  assert.ok(big.content[0].text.length < 1000);
});

test('the view card draws tools the catalogue has, and only those tools name it', () => {
  const tools = mcpToolsOf(catalogDocument(getActionCatalog()));
  const names = new Set(tools.map(tool => tool.name));
  assert.ok(names.has(VIEW_APP.pictureTool));
  for (const name of VIEW_APP.tools) assert.ok(names.has(name), `${name} is a tool of the catalogue`);
  assert.deepEqual(tools.filter(tool => tool._meta?.ui !== undefined).map(tool => tool.name).sort(), [...VIEW_APP.tools].sort());
});

test('a page opened with a connect code knows it before the code is taken (no welcome over the question)', () => {
  const win = { cellucidConnectFragment: 'abcd-efgh' };
  assert.equal(hasPendingConnectCode(win), true);
  assert.deepEqual(takeConnectCode(win), { code: 'ABCDEFGH', via: 'link' });
  assert.equal(hasPendingConnectCode(win), false);
  assert.equal(hasPendingConnectCode({ cellucidConnectFragment: 'nope' }), false);
  assert.equal(hasPendingConnectCode({}), false);
  assert.equal(hasPendingConnectCode(null), false);
});
