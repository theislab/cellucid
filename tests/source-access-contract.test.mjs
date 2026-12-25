import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { REMOTE_POLICY, httpByteSource, statedLifetimeMs } from '../assets/js/formats/io/byte-source.js';
import { LinkMeter } from '../assets/js/formats/io/link.js';
import { createHostBook } from '../assets/js/formats/io/hosts.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import {
  confirmSourceUnreadable,
  onSourceAccessRevoked,
  registerSourceAccess,
  resolveSourceAccess,
  revokeSourceAccess,
} from '../assets/js/data/sources/access.js';

import { SignInSteps } from '../assets/js/data/sources/auth/sign-in.js';
import { awaitPerson, claimDatasetReads, claimWaitsOnPerson, datasetReadClaims } from '../assets/js/utils/person-wait.js';
import { defineAction } from '../assets/js/app/actions/catalog.js';
import { analysisActions } from '../assets/js/app/actions/definitions/analysis.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { deferred, makePage } from './history-fake-page.mjs';

import { until } from './helpers/until.mjs';
import { virtualTime } from './helpers/virtual-time.mjs';
import { undoLater } from './helpers/teardown.mjs';
import { runStages } from './helpers/run-form.mjs';

const SIZE = 1 << 20;
const DISPLAY = 'https://graph.microsoft.com/v1.0/drives/d1/items/i1/content';
const SECRET = 'SECRET-TOKEN-MARKER';

/**
 * A host answering ranges of a SIZE-byte file, deciding each answer with
 * `decide(url, headers)`, and a book of hosts of its own to read it through:
 * what the realm's book learns of a host (a pace, an address left unasked)
 * holds every later request to it (`hosts.js`), so a test reading through it
 * would wait for what an earlier test taught.
 */
function host(decide = () => 206) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const headers = { ...(init.headers ?? {}) };
    calls.push({ url: String(url), headers });
    const outcome = decide(String(url), headers, calls.length);
    const status = typeof outcome === 'object' ? outcome.status : outcome;
    const finalUrl = typeof outcome === 'object' && outcome.url ? outcome.url : String(url);
    let body = null;
    if (status === 206) {
      const [, start, end] = /bytes=(\d+)-(\d+)/.exec(headers.Range);
      body = new Uint8Array(Number(end) - Number(start) + 1).fill(7);
    }
    const response = new Response(body, { status });
    Object.defineProperty(response, 'url', { value: finalUrl });
    return response;
  };
  return { calls, fetchImpl, hosts: createHostBook({ channel: null }) };
}

test('without access a read sends only Range to the resource URL', async () => {
  const { calls, fetchImpl, hosts } = host();
  const source = httpByteSource({ url: 'https://files.example.org/a.h5ad', size: SIZE }, { fetch: fetchImpl, hosts });
  await source.read(0, 10);
  assert.deepEqual(calls, [{ url: 'https://files.example.org/a.h5ad', headers: { Range: 'bytes=0-9' } }]);
});

test('parallel reads share one target; the display URL is never fetched', async () => {
  const { calls, fetchImpl, hosts } = host();
  // The target is answered 5 ms later on a virtual clock: every read asks while it is pending.
  const time = virtualTime();
  let asked = 0;
  const access = {
    target: async ({ refresh }) => {
      asked += 1;
      assert.equal(refresh, false);
      await time.sleep(5);
      return { url: `https://dl.example.org/x?tempauth=${SECRET}`, headers: { Authorization: `Bearer ${SECRET}` } };
    },
  };
  const source = httpByteSource({ url: DISPLAY, size: SIZE, name: 'atlas.h5ad' }, { fetch: fetchImpl, access, hosts });
  await Promise.all(Array.from({ length: 20 }, (_, i) => source.read(i * 100, 50)));
  assert.equal(asked, 1);
  assert.equal(calls.length, 20);
  assert.ok(calls.every(call => call.url.startsWith('https://dl.example.org/') && call.headers.Authorization === `Bearer ${SECRET}`));
  assert.equal(source.url, DISPLAY);
});

test('a 401 renews the target once for every read that saw it, and is not a counted repeat', async () => {
  let token = 'old';
  const { calls, fetchImpl, hosts } = host((url, headers) => (headers.Authorization === 'Bearer old' ? 401 : 206));
  const refreshes = [];
  const access = {
    target: async ({ refresh }) => {
      refreshes.push(refresh);
      const answer = { url: 'https://www.googleapis.com/drive/v3/files/f?alt=media', headers: { Authorization: `Bearer ${token}` } };
      token = 'new';
      return answer;
    },
  };
  const source = httpByteSource({ url: 'https://www.googleapis.com/drive/v3/files/f?alt=media', size: SIZE }, { fetch: fetchImpl, access, hosts });
  const reads = await Promise.all(Array.from({ length: 20 }, (_, i) => source.read(i * 10, 10)));
  assert.equal(reads.length, 20);
  assert.deepEqual(refreshes, [false, true]);
  assert.equal(calls.filter(call => call.headers.Authorization === 'Bearer old').length, 20);
  assert.equal(calls.filter(call => call.headers.Authorization === 'Bearer new').length, 20);
});

test('a second stale answer fails with its status, naming the display link only', async () => {
  const { fetchImpl, hosts } = host(() => 403);
  const access = {
    target: async () => ({ url: `https://dl.example.org/x?tempauth=${SECRET}` }),
    isStale: status => status === 403,
  };
  const source = httpByteSource({ url: DISPLAY, size: SIZE }, { fetch: fetchImpl, access, hosts });
  await assert.rejects(source.read(0, 10), error => {
    assert.equal(error.code, 'http');
    assert.equal(error.status, 403);
    assert.match(error.message, /after its access was renewed/);
    assert.ok(!JSON.stringify({ m: error.message, d: error.details }).includes(SECRET));
    return true;
  });
});

test('a failed connection names the display link, never the target URL', async () => {
  const fetchImpl = async () => {
    throw new TypeError('Failed to fetch');
  };
  const access = { target: async () => ({ url: `https://dl.example.org/x?tempauth=${SECRET}` }) };
  const source = httpByteSource({ url: DISPLAY, size: SIZE }, { fetch: fetchImpl, access, hosts: createHostBook({ channel: null }) });
  // The repeats after a network failure wait, on the link's timers: here a
  // virtual clock's, which does not wait.
  const time = virtualTime();
  const link = new LinkMeter(REMOTE_POLICY, { clock: time.now, after: time.after });
  await assert.rejects(source.read(0, 10, { link }), error => {
    assert.equal(error.code, 'network');
    assert.ok(error.message.includes(DISPLAY));
    assert.ok(!JSON.stringify({ m: error.message, d: error.details }).includes(SECRET));
    return true;
  });
});

/**
 * A host that answers each request only after `ms` with a page this one is
 * not let read (Google Drive's held-back downloads: a 403 without CORS
 * headers about seven seconds later), on virtual time.
 */
function heldBackHost(time, ms = 7500) {
  const calls = [];
  const fetchImpl = (url, init = {}) => new Promise((resolve, reject) => {
    calls.push({ url: String(url), at: time.now() });
    const cancel = time.after(ms, () => reject(new TypeError('Failed to fetch')));
    init.signal?.addEventListener('abort', () => {
      cancel();
      reject(init.signal.reason);
    }, { once: true });
  });
  return { calls, fetchImpl };
}

/**
 * How long one read takes to fail, on virtual time, and how; `onTime` is
 * given the clock first. Each read is a page of its own: what a host lost
 * for one is not counted for the next (`hosts.js`).
 */
async function failureOf(access, onTime = () => {}) {
  const time = virtualTime();
  onTime(time);
  const { calls, fetchImpl } = heldBackHost(time);
  const hosts = createHostBook({ now: time.now, after: time.after, channel: null });
  const source = httpByteSource({ url: DISPLAY, size: SIZE, name: 'a.h5ad' }, { fetch: fetchImpl, access, hosts });
  const link = new LinkMeter(REMOTE_POLICY, { clock: time.now, after: time.after });
  const error = await source.read(0, 10, { link }).then(() => null, failure => failure);
  return { error, ms: time.now(), requests: calls.length, time };
}

const HELD_TEXT = 'The host holds back downloads without a sign-in for now.';

test('a read the provider confirms unreadable fails at once in its words, without the generic repeats', async () => {
  let checks = 0;
  let checkTime = null;
  const generic = await failureOf({ target: async () => ({ url: `https://dl.example.org/x?key=${SECRET}` }) });
  const confirmed = await failureOf({
    target: async () => ({ url: `https://dl.example.org/x?key=${SECRET}` }),
    unreadable: HELD_TEXT,
    confirmUnreadable: async () => {
      checks += 1;
      // The provider's own one-byte confirm waits as long as the host takes.
      await checkTime.sleep(7500);
      return true;
    },
  }, time => {
    checkTime = time;
  });
  assert.equal(checks, 1);
  assert.equal(confirmed.error.code, 'unreadable');
  assert.equal(confirmed.error.message, `a.h5ad: ${HELD_TEXT}`);
  assert.ok(!JSON.stringify({ m: confirmed.error.message, d: confirmed.error.details }).includes(SECRET));
  // The first request stalls (3 s, the link's timeout before its first
  // answer, `FIRST_ANSWER_TIMEOUT_MS`), the check then answers 7.5 s later;
  // the generic repeats run their whole course.
  assert.equal(confirmed.ms, 10500);
  assert.ok(generic.ms > 2 * confirmed.ms, `generic ${generic.ms} ms, confirmed ${confirmed.ms} ms`);
  assert.ok(confirmed.requests < generic.requests);
  assert.notEqual(generic.error.code, 'unreadable');
  assert.doesNotMatch(generic.error.message, /holds back/);
});

test('a read the provider does not confirm fails exactly as it would without the check', async () => {
  let checks = 0;
  let checkTime = null;
  const generic = await failureOf({ target: async () => ({ url: 'https://dl.example.org/x' }) });
  const unconfirmed = await failureOf({
    target: async () => ({ url: 'https://dl.example.org/x' }),
    unreadable: HELD_TEXT,
    confirmUnreadable: async () => {
      checks += 1;
      await checkTime.sleep(100);
      return false;
    },
  }, time => {
    checkTime = time;
  });
  assert.equal(checks, 1);
  assert.equal(unconfirmed.error.code, generic.error.code);
  assert.equal(unconfirmed.error.message, generic.error.message);
  assert.equal(unconfirmed.ms, generic.ms);
  assert.equal(unconfirmed.requests, generic.requests);
  // A check that fails confirms nothing either.
  const failedCheck = await failureOf({
    target: async () => ({ url: 'https://dl.example.org/x' }),
    unreadable: HELD_TEXT,
    confirmUnreadable: async () => {
      throw new Error('the check could not run');
    },
  });
  assert.equal(failedCheck.error.message, generic.error.message);
});

test('reads failing together share one check; an access naming an unreadable text must confirm it', async () => {
  const time = virtualTime();
  const { fetchImpl } = heldBackHost(time);
  let checks = 0;
  const source = httpByteSource({ url: DISPLAY, size: SIZE, name: 'a.h5ad' }, {
    fetch: fetchImpl,
    hosts: createHostBook({ now: time.now, after: time.after, channel: null }),
    access: {
      target: async () => ({ url: 'https://dl.example.org/x' }),
      unreadable: HELD_TEXT,
      confirmUnreadable: async () => {
        checks += 1;
        await time.sleep(7500);
        return true;
      },
    },
  });
  const link = new LinkMeter(REMOTE_POLICY, { clock: time.now, after: time.after });
  const failures = await Promise.all([0, 100, 200].map(offset => source.read(offset, 10, { link }).catch(error => error)));
  assert.deepEqual(failures.map(error => error.code), ['unreadable', 'unreadable', 'unreadable']);
  assert.equal(checks, 1);
  assert.throws(
    () => httpByteSource({ url: DISPLAY, size: SIZE }, { access: { target: async () => ({ url: 'https://x.test/' }), unreadable: HELD_TEXT } }),
    { code: 'http-source-confirm-unreadable' }
  );
});

test('a target past its expiresAt is replaced before a request is sent', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { calls, fetchImpl, hosts } = host();
  let issued = 0;
  const access = {
    target: async () => {
      issued += 1;
      return { url: `https://dl.example.org/${issued}`, expiresAt: Date.now() + 1000 };
    },
  };
  const source = httpByteSource({ url: DISPLAY, size: SIZE }, { fetch: fetchImpl, access, hosts });
  await source.read(0, 10);
  t.mock.timers.tick(999);
  await source.read(0, 10);
  t.mock.timers.tick(1);
  await source.read(0, 10);
  assert.deepEqual(calls.map(call => call.url), [
    'https://dl.example.org/1',
    'https://dl.example.org/1',
    'https://dl.example.org/2',
  ]);
});

test('a sign-out (generation change) drops the target held', async () => {
  const { calls, fetchImpl, hosts } = host();
  let issued = 0;
  const access = {
    generation: 0,
    target: async () => ({ url: `https://dl.example.org/${++issued}` }),
  };
  const source = httpByteSource({ url: DISPLAY, size: SIZE }, { fetch: fetchImpl, access, hosts });
  await source.read(0, 10);
  access.generation += 1;
  await source.read(0, 10);
  assert.deepEqual(calls.map(call => call.url), ['https://dl.example.org/1', 'https://dl.example.org/2']);
});

test('a redirect that states its lifetime is reused within it, then the original is asked again (no failed request)', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 5_000_000 });
  const ORIGINAL = 'https://ndownloader.figshare.com/files/26098397';
  let signed = 0;
  const { calls, fetchImpl, hosts } = host(url => (url === ORIGINAL
    ? { status: 206, url: `https://s3.example.org/f?X-Amz-Expires=10&n=${++signed}` }
    : 206));
  const source = httpByteSource({ url: ORIGINAL, size: SIZE }, { fetch: fetchImpl, hosts });
  await source.read(0, 10);
  t.mock.timers.tick(9_000);
  await source.read(10, 10);
  t.mock.timers.tick(1_000);
  await source.read(20, 10);
  assert.deepEqual(calls.map(call => call.url), [
    ORIGINAL,
    'https://s3.example.org/f?X-Amz-Expires=10&n=1',
    ORIGINAL,
  ]);
  assert.equal(statedLifetimeMs('https://s3.example.org/f?X-Amz-Expires=10'), 10_000);
  assert.equal(statedLifetimeMs('https://cdn.example.org/f'), null);
});

test('a redirect that states no lifetime is reused until it fails once', async () => {
  const ORIGINAL = 'https://huggingface.co/datasets/a/b/resolve/c/x.h5ad';
  let failNext = false;
  const { calls, fetchImpl, hosts } = host(url => {
    if (url === ORIGINAL) return { status: 206, url: 'https://cdn.example.org/x' };
    if (failNext) {
      failNext = false;
      return 403;
    }
    return 206;
  });
  const source = httpByteSource({ url: ORIGINAL, size: SIZE }, { fetch: fetchImpl, hosts });
  await source.read(0, 10);
  await source.read(0, 10);
  failNext = true;
  await source.read(0, 10);
  assert.deepEqual(calls.map(call => call.url), [ORIGINAL, 'https://cdn.example.org/x', 'https://cdn.example.org/x', ORIGINAL]);
});

test('the page owns each access; a sign-out reaches every listener by ref', async () => {
  const descriptor = registerSourceAccess({
    provider: 'onedrive',
    stale: [403, 404],
    target: async ({ refresh }) => ({ url: `https://dl.example.org/${refresh ? 'fresh' : 'first'}` }),
  });
  assert.deepEqual(Object.keys(descriptor).sort(), ['changed', 'copy', 'limited', 'provider', 'ref', 'signedIn', 'stale', 'unreadable', 'versioned']);
  assert.equal(descriptor.unreadable, null);
  assert.throws(() => registerSourceAccess({ provider: 'gdrive', target: async () => ({ url: 'https://x.test/' }), unreadable: { text: ' ', confirm: async () => true } }),
    { code: 'source-access-unreadable-text' });
  assert.throws(() => registerSourceAccess({ provider: 'gdrive', target: async () => ({ url: 'https://x.test/' }), unreadable: { text: 'Held back.' } }),
    { code: 'source-access-unreadable-confirm' });
  // The provider's check: one at a time, shared; a failed one confirms nothing.
  let release;
  const answer = new Promise(resolve => { release = resolve; });
  let checks = 0;
  const held = registerSourceAccess({
    provider: 'held-host',
    target: async () => ({ url: 'https://x.test/' }),
    unreadable: {
      text: 'Held back.',
      confirm: () => {
        checks += 1;
        return answer;
      },
    },
  });
  assert.equal(held.unreadable, 'Held back.');
  const asked = [confirmSourceUnreadable(held.ref), confirmSourceUnreadable(held.ref)];
  release(true);
  assert.deepEqual(await Promise.all(asked), [true, true]);
  assert.equal(checks, 1);
  assert.equal(await confirmSourceUnreadable(descriptor.ref), false);
  assert.equal(await confirmSourceUnreadable('unknown'), false);
  const failing = registerSourceAccess({
    provider: 'held-host',
    target: async () => ({ url: 'https://x.test/' }),
    unreadable: { text: 'Held back.', confirm: async () => { throw new Error('no answer'); } },
  });
  assert.equal(await confirmSourceUnreadable(failing.ref), false);
  assert.ok(!JSON.stringify(descriptor).includes('dl.example.org'));
  assert.equal((await resolveSourceAccess(descriptor.ref)).url, 'https://dl.example.org/first');
  assert.equal((await resolveSourceAccess(descriptor.ref, { refresh: true })).url, 'https://dl.example.org/fresh');
  const heard = [];
  const stop = onSourceAccessRevoked(ref => heard.push(ref));
  revokeSourceAccess('gdrive');
  revokeSourceAccess('onedrive');
  stop();
  assert.deepEqual(heard, [descriptor.ref]);
  await assert.rejects(resolveSourceAccess('unknown'), { code: 'source-access-released' });
});

test('the worker asks the page for targets and drops them on a revoke message', async () => {
  const posted = [];
  let asked;
  const asking = new Promise(resolve => { asked = resolve; });
  const handle = createAnnDataReaderHandler({
    post: message => {
      posted.push(message);
      if (message.event === 'source-access') asked(message);
    },
  });
  // An open of a remote file that names an access: the worker asks for its
  // target (the test waits for that message, not for a while).
  const opening = handle({
    id: 1,
    method: 'open',
    args: [{ source: { file: { url: DISPLAY, size: SIZE, name: 'a.h5ad', access: { provider: 'onedrive', ref: 'r1', stale: [403] } } } }],
  });
  const ask = await asking;
  assert.deepEqual({ ...ask, request: typeof ask.request }, {
    event: 'source-access', request: 'number', provider: 'onedrive', ref: 'r1', refresh: false,
  });
  // The page refuses: the open fails with the page's reason, never a target.
  assert.equal(await handle({ sourceAccess: ask.request, error: { name: 'Error', message: 'Sign in to OneDrive.', code: 'SIGN_IN' } }), null);
  const reply = await opening;
  assert.equal(reply.reply.error.code, 'SIGN_IN');
  assert.match(reply.reply.error.message, /Sign in to OneDrive/);
  assert.equal(await handle({ sourceAccessRevoked: 'r1' }), null);
});

test('the worker asks the page whether a read that got no answer is unreadable, by ref', async () => {
  const posted = [];
  let asked;
  const asking = new Promise(resolve => { asked = resolve; });
  const handle = createAnnDataReaderHandler({
    post: message => {
      posted.push(message);
      if (message.event === 'source-access') {
        // The page's target: a host that never answers this page.
        void handle({ sourceAccess: message.request, target: { url: 'https://dl.example.org/x' } });
      }
      if (message.event === 'source-unreadable') asked(message);
    },
  });
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  try {
    const opening = handle({
      id: 1,
      method: 'open',
      args: [{ source: { file: { url: DISPLAY, size: SIZE, name: 'a.h5ad', access: { provider: 'gdrive', ref: 'r2', stale: [], unreadable: HELD_TEXT } } } }],
    });
    const ask = await asking;
    assert.deepEqual({ ...ask, request: typeof ask.request }, {
      event: 'source-unreadable', request: 'number', provider: 'gdrive', ref: 'r2',
    });
    assert.equal(await handle({ sourceUnreadable: ask.request, unreadable: true }), null);
    const reply = await opening;
    assert.equal(reply.reply.error.code, 'unreadable');
    assert.match(reply.reply.error.message, /holds back downloads without a sign-in/);
  } finally {
    globalThis.fetch = original;
  }
});

test('a reader client answers the worker from the provider\'s check: an unanswered open fails in the provider\'s words', async t => {
  await import('./helpers/anndata-reader-in-process.mjs');
  const { AnnDataReaderClient } = await import('../assets/js/data/anndata-reader-client.js');
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  undoLater(t, () => {
    globalThis.fetch = original;
  });
  let checks = 0;
  const access = registerSourceAccess({
    provider: 'held-host',
    target: async () => ({ url: `https://dl.example.org/x?key=${SECRET}` }),
    unreadable: {
      text: HELD_TEXT,
      confirm: async () => {
        checks += 1;
        return true;
      },
    },
  });
  const client = new AnnDataReaderClient();
  undoLater(t, () => client.close());
  await assert.rejects(client.open({ file: { url: DISPLAY, size: SIZE, name: 'a.h5ad', access } }), error => {
    assert.equal(error.code, 'unreadable');
    assert.match(error.message, /holds back downloads without a sign-in/);
    assert.ok(!error.message.includes(SECRET));
    return true;
  });
  assert.equal(checks, 1);
});

test('a sign-in a reader\'s read meets is the wait of the actions reading through it, before any claim of the page', async t => {
  await import('./helpers/anndata-reader-in-process.mjs');
  const { AnnDataReaderClient } = await import('../assets/js/data/anndata-reader-client.js');
  // A Drive file whose sign-in expired: its target asks the step again, as `providers/gdrive.js` does, then fails.
  const steps = new SignInSteps();
  const access = registerSourceAccess({
    provider: 'gdrive',
    target: async ({ claims }) => {
      await steps.request({ account: 'google', kind: 'expired', text: 'Google sign-in expired.', action: 'Sign in again', act: async () => 'token', claims });
      throw new Error('Signed out meanwhile.');
    },
  });
  const waits = { reading: [], page: [], dispatch: [] };
  const waitOf = list => answer => {
    list.push(answer);
    return answer;
  };
  // Another action claims the page's waits meanwhile (an opening).
  undoLater(t, claimWaitsOnPerson(() => waitOf(waits.page)));
  // A dispatch's own code runs meanwhile: an opening's reads are not its.
  undoLater(t, claimDatasetReads(() => waitOf(waits.dispatch)));
  const signInOf = async (client, opening) => {
    await until(() => steps.list().length === 1, 'the sign-in step is asked');
    steps.run(steps.list()[0].id);
    await assert.rejects(opening, /Signed out meanwhile/);
    client.close();
  };
  const read = new AnnDataReaderClient();
  const unclaim = read.claimWaitsOnPerson(() => waitOf(waits.reading));
  await signInOf(read, read.open({ file: { url: DISPLAY, size: SIZE, name: 'a.h5ad', access } }));
  unclaim();
  assert.deepEqual([waits.reading.length, waits.page.length], [1, 0], 'the action reading through the reader waits for it');
  // A reader no action claims: its sign-in is the page's claim's, as any other question below an action.
  const unclaimed = new AnnDataReaderClient();
  await signInOf(unclaimed, unclaimed.open({ file: { url: DISPLAY, size: SIZE, name: 'a.h5ad', access } }));
  assert.deepEqual([waits.reading.length, waits.page.length, waits.dispatch.length], [1, 1, 0]);
});

test('once the page\'s dataset is open, a sign-in its reads meet is the wait of the dispatch whose own code runs; a reference\'s is not', async t => {
  const { createInProcessAnnDataReaderWorker } = await import('./helpers/anndata-reader-in-process.mjs');
  const { AnnDataReaderClient, setAnnDataReaderWorkerFactory } = await import('../assets/js/data/anndata-reader-client.js');
  const workers = [];
  setAnnDataReaderWorkerFactory(() => {
    const worker = createInProcessAnnDataReaderWorker();
    workers.push(worker);
    return worker;
  });
  undoLater(t, () => setAnnDataReaderWorkerFactory(createInProcessAnnDataReaderWorker));
  const steps = new SignInSteps();
  const access = registerSourceAccess({
    provider: 'gdrive',
    target: async ({ claims }) => {
      await steps.request({ account: 'google', kind: 'expired', text: 'Google sign-in expired.', action: 'Sign in again', act: async () => 'token', claims });
      return { url: 'https://dl.example.org/x' };
    },
  });
  const waits = { page: [], dispatch: [] };
  const waitOf = list => answer => {
    list.push(answer);
    return answer;
  };
  undoLater(t, claimWaitsOnPerson(() => waitOf(waits.page)));
  const bytes = readFileSync(new URL('./fixtures/cellucid-ready/ready.h5ad', import.meta.url));
  /** The worker of `client` asks for the access's target again (a read after a sign-out), as its reads do. */
  const signInOf = async client => {
    const worker = workers.at(-1);
    worker.onmessage({ data: { event: 'source-access', request: 1e6, provider: 'gdrive', ref: access.ref, refresh: true } });
    await until(() => steps.list().length === 1, 'the sign-in step is asked');
    steps.run(steps.list()[0].id);
    await until(() => steps.list().length === 0, 'the sign-in step is answered');
  };
  const shown = new AnnDataReaderClient();
  undoLater(t, () => shown.close());
  await shown.open({ file: new File([bytes], 'ready.h5ad') });
  // No dispatch's own code runs: the page's.
  await signInOf(shown);
  assert.deepEqual([waits.page.length, waits.dispatch.length], [1, 0]);
  const unclaim = claimDatasetReads(() => waitOf(waits.dispatch));
  undoLater(t, unclaim);
  await signInOf(shown);
  assert.deepEqual([waits.page.length, waits.dispatch.length], [1, 1], 'the dispatch reading the page\'s dataset waits for it');
  // A reference is read by the work holding it, which claims it itself (a computation's from its turn).
  const reference = new AnnDataReaderClient();
  undoLater(t, () => reference.close());
  await reference.open({ file: new File([bytes], 'ready.h5ad') }, { reference: {} });
  await signInOf(reference);
  unclaim();
  assert.deepEqual([waits.page.length, waits.dispatch.length], [2, 1]);
});

/** A read of the page's open dataset meeting a sign-in, asked with the claims its reader asks with (the test above's). */
function readsOfShownDataset() {
  const asked = [];
  return {
    asked,
    read() {
      const signIn = deferred();
      const answer = awaitPerson(signIn.promise, { claims: datasetReadClaims() });
      asked.push(signIn);
      return answer;
    },
  };
}

test('every action\'s own code claims the sign-ins its reads of the page\'s dataset meet, a run\'s long work never', async t => {
  const page = [];
  undoLater(t, claimWaitsOnPerson(() => answer => {
    page.push(answer);
    return answer;
  }));
  const shown = readsOfShownDataset();
  const NONE = { type: 'object', additionalProperties: false, properties: {} };
  const action = (type, effect, more = {}) => defineAction({
    type, title: type, summary: `${type}.`, group: 'T', params: NONE, touches: effect === 'outside' ? [] : ['analysis'], reads: [], effect,
    describe: () => type, code: () => `${type}()`, ...more,
  });
  const ui = {
    isShown: () => true,
    getOptions: () => ({}),
    getOptionsNotRead: () => [],
    getPlotOptions: () => [],
    describeRun: () => null,
    describeResult: () => ({ total: 3 }),
    ...runStages(() => shown.read()),
  };
  const { dispatcher } = await makePage({
    extra: [...analysisActions, action('w.save', 'outside'), action('w.change', 'state'), action('w.prepared', 'state', { prepares: true, reads: ['filters'] })],
    provide: actions => {
      installAnalysisActions({
        actions,
        comparisonModule: {
          dataLayer: { getPages: () => [], getAvailableVariables: () => [] },
          getPanelUI: () => ui, readPanelUI: (_id, read) => read(ui), isUntouched: () => false, getOpenMode: () => 'genesPanel', openMode() {}, closeOpenMode() {}, listPanelUIs: () => [],
          getAnalysisWindowManager: () => ({ listWindows: () => [] }), locateUI: () => ({ modeId: 'genesPanel', where: 'panel' }),
          setChangeRecorder() {}, setRunRequester() {}, setFigureAdder() {}, setComputedResults() {}, setOpenDatasetDescriber() {}, setHistoryReader() {},
        },
        dockable: { place() {} },
        section: null,
        describeOpenDataset: () => null,
      });
      // A save's copy and a cell export read in an action that records no step; a change reads in its handler.
      actions.provide('w.save', () => shown.read());
      actions.provide('w.change', () => shown.read());
      // A computation plans, then reads in its long work, which holds no state.
      actions.provide('w.prepared', () => null, { plan: () => ({}), prepare: () => shown.read() });
    },
  });
  const meta = { origin: 'agent', agent: 'Claude', turn: 'turn-1' };
  for (const [type, params] of [['analysis.run', { analysis: 'markers' }], ['w.save', {}], ['w.change', {}]]) {
    const before = shown.asked.length;
    const running = dispatcher.dispatch(type, params, meta);
    await until(() => shown.asked.length === before + 1, `${type} reads`);
    assert.equal(page.length, 0, `${type}: not the wait of the action claiming the page`);
    // Waiting on the person, the action holds no work: idle passes it.
    await dispatcher.idle();
    shown.asked.at(-1).resolve('token');
    await running;
    assert.equal(datasetReadClaims().length, 0, `${type}: its claim ends with its code`);
  }
  // The long work's reads are not the dispatch's own code's: it claims them from its turn itself (`compute/run.js`).
  const preparing = dispatcher.dispatch('w.prepared', {}, meta);
  await until(() => shown.asked.length === 4, 'the long work reads');
  assert.equal(page.length, 1);
  shown.asked.at(-1).resolve('token');
  await preparing;
});

test('a preflighted target with a lane: each request in flight its own stable URL under the HTTP cache, a lane freed when its request ends', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), cache: init.cache });
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
    const response = new Response(new Uint8Array(Number(end) - Number(start) + 1), { status: 206 });
    Object.defineProperty(response, 'url', { value: String(url) });
    return response;
  };
  const base = 'https://www.googleapis.com/drive/v3/files/F?alt=media&supportsAllDrives=true';
  const hosts = createHostBook({ channel: null });
  const source = httpByteSource({ url: base, size: SIZE }, {
    fetch: fetchImpl,
    hosts,
    access: { target: async () => ({ url: base, headers: { Authorization: `Bearer ${SECRET}` }, lane: 'lane' }) },
  });
  await Promise.all([0, 1, 2].map(index => source.read(index * 1000, 10)));
  assert.deepEqual(calls.map(call => call.url).sort(), [0, 1, 2].map(lane => `${base}&lane=${lane}`));
  assert.ok(calls.every(call => call.cache === 'default'), 'a lane URL keeps its preflight: the HTTP cache mode');
  // One at a time: lane 0 every time, its preflight asked for once.
  calls.length = 0;
  for (const index of [3, 4, 5]) await source.read(index * 1000, 10);
  assert.deepEqual(calls.map(call => call.url), [0, 0, 0].map(lane => `${base}&lane=${lane}`));
  // A lane is a query parameter's name, nothing else.
  const bad = httpByteSource({ url: base, size: SIZE }, {
    fetch: fetchImpl,
    hosts,
    access: { target: async () => ({ url: base, headers: { Authorization: 'Bearer x' }, lane: 'a&b=' }) },
  });
  await assert.rejects(bad.read(0, 10), { code: 'access-target-lane' });
  // Without a header beyond Range nothing is preflighted: one URL, past the HTTP cache.
  calls.length = 0;
  const plain = httpByteSource({ url: base, size: SIZE }, {
    fetch: fetchImpl,
    hosts,
    access: { target: async () => ({ url: base, lane: 'lane' }) },
  });
  await Promise.all([0, 1].map(index => plain.read(index * 1000, 10)));
  assert.deepEqual(calls, [{ url: base, cache: 'no-store' }, { url: base, cache: 'no-store' }]);
});
