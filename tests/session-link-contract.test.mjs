/**
 * A session behind a link (`?session=<address>`, the address box, an agent's
 * `session.open`): what is said of it before anything it names is read
 * (`session/linked-session.js`), and how it is opened
 * (`ui/modules/session-controls.js` `openLinkedSession`). It is somebody
 * else's file, so what a session chosen by hand does at once waits for a
 * press: data on this computer or its network, long computing, results it
 * left out, steps to run.
 */

import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { onVirtualTimeEach, settle } from './helpers/virtual-time.mjs';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { LINK_IS_A_SESSION, LinkDataSource } from '../assets/js/data/link-source.js';
import { getOpeningProgress } from '../assets/js/data/opening-progress.js';
import { localHostOf, openingTitleOf, readLinkedSession } from '../assets/js/app/session/linked-session.js';
import { downloadOfLink } from '../assets/js/app/ui/modules/linked-session-card.js';
import { initSessionControls } from '../assets/js/app/ui/modules/session-controls.js';

// A request with no answer is asked again after the link's back-off.
const onVirtualTime = onVirtualTimeEach(test);

const golden = await readFile(new URL('./fixtures/history-golden-state.cellucid-session', import.meta.url));

/** A host that serves `files` (path → bytes) in parts, and records what it was asked. */
function host(t, files) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input);
    const range = new Headers(init.headers).get('range');
    asked.push(url.href);
    const bytes = files[url.pathname];
    if (bytes === undefined) return new Response('', { status: 404 });
    const headers = { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', etag: '"1"' };
    if (init.method === 'HEAD') return new Response(null, { headers: { ...headers, 'content-length': String(bytes.length) } });
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(range ?? '') ?? [];
    if (from === undefined) return new Response(bytes, { headers: { ...headers, 'content-length': String(bytes.length) } });
    const end = to === '' ? bytes.length : Math.min(bytes.length, Number(to) + 1);
    return new Response(bytes.subarray(Number(from), end), {
      status: 206, headers: { ...headers, 'content-range': `bytes ${from}-${end - 1}/${bytes.length}`, 'content-length': String(end - Number(from)) },
    });
  });
  return asked;
}

test('a session\'s link says whose file it is and what it was saved on, asks for nothing it names, and is shown without its key', async t => {
  const asked = host(t, { '/files/islets.cellucid-session': golden });
  const session = await readLinkedSession('https://example.org/files/islets.cellucid-session?token=secret');
  assert.equal(session.name, 'islets');
  assert.match(session.from, /^From example\.org · [\d.]+ KB$/);
  assert.match(session.savedOn, /^Saved on .+ \([\d,]+ cells\)$/);
  assert.ok(session.locator.includes('secret') && !session.publicLocator.includes('secret') && !openingTitleOf(session).includes('secret'));
  assert.deepEqual([...new Set(asked.map(url => new URL(url).host))], ['example.org']);
  assert.equal((await new Response(session.source.stream()).arrayBuffer()).byteLength, golden.length);
  session.close();
});

test('a session\'s address given where data are asked for is told apart, so whoever asked opens it as the session it is; and data\'s where a session is', async t => {
  const asked = host(t, { '/files/islets.cellucid-session': golden, '/files/p.h5ad': golden });
  await assert.rejects(new LinkDataSource().connect('https://example.org/files/islets.cellucid-session'), { code: LINK_IS_A_SESSION });
  await assert.rejects(readLinkedSession('https://example.org/files/p.h5ad'), { code: 'link-not-a-session' });
  assert.ok(asked.every(url => new URL(url).host === 'example.org'));
});

test('an address that gives no session of this format is refused in one sentence that names it, before any data are asked for', async t => {
  const newer = Uint8Array.from(golden);
  const at = new TextDecoder('latin1').decode(newer.subarray(0, 64)).search(/\d/);
  if (at >= 0) newer[at] += 1;
  const asked = host(t, { '/a.cellucid-session': new TextEncoder().encode('<html>Sign in</html>'), '/b.cellucid-session': golden.subarray(0, 200), '/c.cellucid-session': newer });
  for (const [file, code] of [['a', 'link-session-unread'], ['b', 'link-session-unread'], ['c', 'link-session-unread'], ['gone', undefined]]) {
    await assert.rejects(readLinkedSession(`https://example.org/${file}.cellucid-session?token=secret`), error => {
      if (code !== undefined) assert.equal(error.code, code, file);
      assert.ok(error.message.includes('example.org') && !error.message.includes('secret'), `${file}: ${error.message}`);
      return true;
    });
  }
  assert.ok(asked.every(url => new URL(url).host === 'example.org'));
});

onVirtualTime('a host that lets no other site read it: the person\'s browser downloads it, to be opened from this computer', async t => {
  t.mock.method(globalThis, 'fetch', async (_input, init = {}) => {
    if (init.mode === 'no-cors') return new Response(null);
    throw new TypeError('Failed to fetch');
  });
  // A host of its own: one that answered before and is silent now is refusing for the moment.
  const link = 'https://closed.example.org/a.cellucid-session?token=secret';
  const failure = await readLinkedSession(link).then(() => null, error => error);
  assert.equal(failure.code, 'host-no-cors');
  assert.ok(failure.message.includes('Open a session file…') && !failure.message.includes('secret'), failure.message);
  const pressed = [];
  globalThis.document = { createElement: () => { const anchor = { click: () => pressed.push([anchor.href, anchor.rel]) }; return anchor; } };
  t.after(() => { delete globalThis.document; });
  downloadOfLink(link, failure).run();
  // The person's own link, with its key; the host does not learn which page it was pressed on.
  assert.deepEqual(pressed, [[link, 'noopener noreferrer']]);
  assert.equal(downloadOfLink(link, new Error('other')), null);
  assert.equal(downloadOfLink('javascript:alert(1)', failure), null);
});

test('where its data are is said when it is another place than its own; one on this computer or its network is told apart', () => {
  const header = { datasetFingerprint: { datasetId: 'd', name: 'Pancreas', cellCount: 12_345 } };
  const titled = (source, locator = 'https://example.org/a.cellucid-session') => openingTitleOf({ name: 'a', locator, described: { header, name: 'Pancreas', source } });
  const plain = 'the session "a", saved on Pancreas (12,345 cells)';
  assert.equal(titled(null), plain);
  assert.equal(titled({ kind: 'sample', dataset: 'pancreas' }), plain);
  assert.equal(titled({ kind: 'link', locator: 'https://example.org/p.h5ad', dataset: 'd' }), plain);
  assert.equal(titled({ kind: 'link', locator: 'https://data.example/p.h5ad', dataset: 'd' }), `${plain} at data.example`);
  assert.equal(titled({ kind: 'link', locator: 'gh:owner/repo/p.h5ad', dataset: 'd' }), `${plain} at gh:owner/repo/p.h5ad`);
  assert.equal(titled({ kind: 'remote', url: 'http://10.0.0.4:8765', dataset: 'd' }), `${plain} at 10.0.0.4:8765`);

  const from = 'https://example.org/a.cellucid-session';
  const page = 'https://www.cellucid.com';
  const local = { kind: 'remote', url: 'http://192.168.1.5:8765', dataset: 'd' };
  assert.equal(localHostOf(local, from, page), '192.168.1.5:8765');
  assert.equal(localHostOf({ kind: 'link', locator: 'http://localhost/p.h5ad', dataset: 'd' }, from, page), 'localhost');
  // The page or the session is from there itself.
  assert.equal(localHostOf(local, from, 'http://192.168.1.5:8765'), null);
  assert.equal(localHostOf(local, 'http://192.168.1.5:8765/a.cellucid-session', page), null);
  for (const source of [null, { kind: 'sample', dataset: 'd' }, { kind: 'link', locator: 'gh:owner/repo', dataset: 'd' }, { kind: 'link', locator: 'https://data.example/p.h5ad', dataset: 'd' }]) {
    assert.equal(localHostOf(source, from, page), null);
  }
});

/** A linked session as the controls take one. */
function linked({ source = { kind: 'link', locator: 'https://data.example/p.h5ad', dataset: 'd' }, stepsOnly = false } = {}) {
  const calls = [];
  return {
    calls,
    session: {
      name: 'islets', from: 'From example.org · 3 KB', savedOn: 'Saved on islets (4 cells)', locator: 'https://example.org/a.cellucid-session?token=secret', publicLocator: 'https://example.org/a.cellucid-session',
      source: { name: 'islets.cellucid-session', size: 7, stream: () => new Blob(['session']).stream() }, stepsOnly,
      described: { header: { datasetFingerprint: { datasetId: 'd', name: 'Pancreas', cellCount: 4 } }, name: 'Pancreas', source, cells: null, genes: null },
      close: () => calls.push('close'),
    },
  };
}

/** The session controls over a page that shows `shown`, and the card a person reads. */
function page(t, { shown = false, opens = true, kept = null, restores = { notRestored: null, leftOut: [] }, ownWork = null, restoring = null } = {}) {
  const calls = [];
  const card = { shown: null, waits: null, own: null };
  const state = { shown, identity: shown ? {} : null };
  let onDataset = () => {};
  let onWork = () => {};
  const controls = initSessionControls({
    dom: { loadBtn: { addEventListener() {} } },
    datasetChanges: { recordAction: () => 1, settled: true, whenSettled: async () => {} },
    isDatasetShown: async () => state.shown,
    localFiles: { kept: async () => kept, reopen: async () => { calls.push('reopen'); state.shown = opens; return opens; } },
    currentCellIdentity: () => state.identity,
    reopenDataset: async () => ({ shown: false, inPlace: false }),
    openDatasetSource: async record => { calls.push(['open', record.kind]); state.shown = opens; return opens; },
    sessionSerializer: {
      async restoreFromBlob(_source, { askFirst }) {
        await restoring?.(askFirst);
        calls.push('restore');
        return restores;
      },
      leftOutMs: async () => 90_000,
      computeLeftOut: async () => { calls.push('compute'); },
    },
    savedStates: { read: async () => ({ header: { datasetFingerprint: { name: 'Pancreas', cellCount: 4 }, source: null } }), load: async () => { calls.push('own'); } },
    linked: {
      card: {
        show: ({ name, from }) => { card.shown = `${name} · ${from}`; card.waits = card.own = null; },
        waits: line => { card.waits = line; },
        own: line => { card.own = line; },
        hide: () => { card.shown = card.waits = card.own = null; },
      },
      show: async (load, { keeps }) => {
        calls.push(['show', keeps]);
        return { loaded: await load(), ownWork, onWork: listener => { onWork = listener; return () => {}; } };
      },
      keeps: true,
      holdAddress: locator => { calls.push(['address', locator]); return () => {}; },
      clearAddress: () => calls.push('address cleared'),
      pickLocal: async () => 'my copy',
      openLocalPick: async () => { calls.push('open my copy'); state.shown = opens; return opens; },
      replay: async () => { calls.push('replay'); },
      onDatasetChange: listener => { onDataset = listener; },
    },
  });
  t.after(() => controls.destroy());
  return {
    calls, card, controls,
    press: async key => { card[key].run(); await settle(); },
    showDataset: async (is, identity = {}) => { state.shown = is; state.identity = identity; onDataset(); await settle(); },
    work: () => onWork(),
  };
}

test('a linked session opens its dataset, then itself, kept nowhere until the person adds to it; the address names it until then', async t => {
  const at = page(t, { ownWork: { id: 'mine', name: null, when: '12 Dec 2026, 14:05', day: '12 Dec', what: 'your history "Annotation"' } });
  const { session, calls } = linked();
  assert.deepEqual(await at.controls.openLinkedSession(session), { outcome: 'shown', waits: null, notRestored: null });
  assert.deepEqual(at.calls, [['address', session.locator], ['open', 'link'], ['show', true], 'restore']);
  assert.equal(at.card.shown, 'islets · From example.org · 3 KB');
  // Their own work on the dataset is kept, and one press away.
  assert.deepEqual([at.card.own.text, at.card.own.action], ['Your work of 12 Dec is kept', 'Continue']);
  // Their first own step: the page's address names the session no more, which stays shown.
  at.work();
  assert.deepEqual(at.calls.splice(4), ['address cleared']);
  assert.notEqual(at.card.shown, null);
  await at.press('own');
  assert.ok(at.calls.includes('own'));
  // Another dataset takes its place.
  await at.showDataset(false);
  assert.equal(at.card.shown, null);
  assert.deepEqual(calls, ['close']);
});

test('nothing of a linked session is read or computed unasked: data on the person\'s network, long work, results left out, steps', async t => {
  // Data on the person's own network, which a file from elsewhere names.
  const local = page(t);
  assert.deepEqual(await local.controls.openLinkedSession(linked({ source: { kind: 'remote', url: 'http://192.168.1.5:8765', dataset: 'd' } }).session),
    { outcome: 'waiting', waits: 'Its data: 192.168.1.5:8765', notRestored: null });
  assert.ok(!local.calls.some(call => call[0] === 'open'));
  assert.ok(local.card.waits.title.includes('192.168.1.5:8765'));
  await local.press('waits');
  assert.deepEqual(local.calls.slice(1), [['open', 'remote'], ['show', true], 'restore']);

  // Work before its first view: what is quick is done, what is long is asked for with its time.
  const long = page(t, { shown: true, restoring: async askFirst => { await askFirst({ ms: 100, what: 'computes a map' }); await askFirst({ ms: 600_000, what: 'computes a map' }); } });
  assert.equal((await long.controls.openLinkedSession(linked().session)).outcome, 'waiting');
  assert.match(long.card.waits.text, /^First view: about 10 min/);
  assert.ok(!long.calls.includes('restore'));
  await long.press('waits');
  assert.ok(long.calls.includes('restore') && long.card.waits === null);

  // Results it left out are named with their time, and it is shown without them.
  const left = page(t, { shown: true, restores: { notRestored: null, leftOut: [{ title: 'Markers', analysis: 'markers', in: 'panel' }] } });
  assert.deepEqual(await left.controls.openLinkedSession(linked().session), { outcome: 'shown', waits: '1 left out · about 1 min 30 s', notRestored: null });
  assert.ok(!left.calls.includes('compute'));
  await left.press('waits');
  assert.ok(left.calls.includes('compute'));

  // One saved as its steps only runs none of them.
  const steps = page(t, { shown: true });
  assert.equal((await steps.controls.openLinkedSession(linked({ stepsOnly: true }).session)).waits, 'It holds steps, to run here');
  assert.ok(!steps.calls.includes('restore'));
  await steps.press('waits');
  assert.ok(steps.calls.includes('restore'));
});

test('a linked session of a file on somebody\'s computer waits for the person\'s copy, opened any way; on other cells it offers its steps', async t => {
  const source = { kind: 'file', name: 'p.h5ad', dataset: 'd' };
  const at = page(t);
  assert.deepEqual(await at.controls.openLinkedSession(linked({ source }).session), { outcome: 'waiting', waits: 'Open your copy of its data', notRestored: null });
  await at.press('waits');
  assert.deepEqual(at.calls.slice(1), ['open my copy', ['show', true], 'restore']);

  // Opened another way meanwhile; first a dataset of other cells, then the one it was saved on.
  const other = page(t);
  const { session, calls } = linked({ source });
  await other.controls.openLinkedSession(session);
  await other.showDataset(false);
  assert.deepEqual([other.card.waits.text, other.card.waits.action], ['Saved on other cells', 'Replay its steps']);
  assert.ok(!other.calls.includes('replay') && !other.calls.includes('restore'));
  await other.showDataset(true);
  assert.ok(other.calls.includes('restore'));

  // Its steps, asked for on the other cells: it is spoken of no more.
  const steps = page(t);
  await steps.controls.openLinkedSession(session);
  await steps.showDataset(false);
  await steps.press('waits');
  assert.deepEqual(steps.calls.slice(-2), ['replay', 'address cleared']);
  assert.equal(steps.card.shown, null);
  assert.equal(calls.at(-1), 'close');

  // A copy this browser has a handle of is named.
  const kept = page(t, { kept: { name: 'my-p.h5ad', granted: false } });
  assert.equal((await kept.controls.openLinkedSession(linked({ source }).session)).waits, 'You opened its data here');
  await kept.press('waits');
  assert.deepEqual(kept.calls.slice(1), ['reopen', ['show', true], 'restore']);
});

test('a session\'s address that cannot be read is told once, to the person and to whoever asked, and leaves no opening behind', async t => {
  host(t, {});
  const told = [];
  t.mock.method(getNotificationCenter(), 'error', message => { told.push(message); return 'told'; });
  const at = page(t);
  const { outcome, problem } = await at.controls.openSessionAddress('https://example.org/gone.cellucid-session?token=secret');
  assert.equal(outcome, 'none');
  assert.ok(problem.includes('example.org') && !problem.includes('secret'), problem);
  assert.deepEqual(told, [problem]);
  assert.equal(at.card.shown, null);
  assert.equal(getOpeningProgress().snapshot()?.state, 'dismissed');
});
