/**
 * The GitHub sign-in client's requests to the Worker (contract 3):
 *
 * - a Worker of another contract version is named for what it is: an older
 *   one must be redeployed by its owner (`github-worker-outdated`), a newer
 *   one needs a reload (`github-worker-newer`), anything else is not this
 *   Cellucid's Worker (`github-worker-foreign`), all of one kind; a Worker
 *   not reached is unreachable and one that fails is failing, never
 *   "incompatible"; a web page in its place (a network that asks to sign in,
 *   a proxy that blocks it) is said as that, whatever its status;
 * - a request that waits (a rate limit GitHub names) says so while it waits;
 * - collections are read one GitHub page per request until `nextPage` is
 *   null (Cloudflare Free allows 50 subrequests per request), with no count
 *   cap of their own;
 * - every request goes through the app's transport on virtual time here.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { GitHubAuthSession, getGitHubWorkerOrigin } from '../assets/js/app/community-annotations/github-auth.js';
import { WORKER_ENDPOINTS } from '../assets/js/app/community-annotations/worker-contract.js';
import { createHostBook } from '../assets/js/formats/io/hosts.js';
import { ResponseClock } from '../assets/js/formats/io/link.js';
import { virtualTime } from './helpers/virtual-time.mjs';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    key: (index) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
}
globalThis.sessionStorage ??= memoryStorage();
globalThis.localStorage ??= memoryStorage();

const ORIGIN = getGitHubWorkerOrigin();

function rootDocument(overrides = {}) {
  return { status: 'ok', service: 'Cellucid GitHub Auth', contractVersion: 3, endpoints: [...WORKER_ENDPOINTS], ...overrides };
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

/** A signed-in session whose requests go to `route(url, init)` on virtual time. */
function signedInSession(route) {
  const time = virtualTime();
  const calls = [];
  const session = new GitHubAuthSession({
    transport: {
      fetch: async (url, init) => {
        calls.push({ url: String(url), method: init.method, body: init.body ?? null });
        return route(new URL(String(url)), init);
      },
      hosts: createHostBook({ now: time.now, after: time.after, epoch: () => 1_800_000_000_000 + time.now() }),
      clock: new ResponseClock({ clock: time.now, after: time.after }),
    },
  });
  session._token = 'ghu_test';
  return { session, calls, time };
}

test('an older Worker is named as one its owner must redeploy; nothing else is asked', async () => {
  const { session, calls } = signedInSession(() => json(rootDocument({ contractVersion: 2, endpoints: ['/auth/login'] })));
  await assert.rejects(session.listInstallations(), { code: 'github-worker-outdated', kind: 'github-worker-incompatible', workerContractVersion: 2 });
  assert.deepEqual(calls.map((call) => new URL(call.url).pathname), ['/']);
});

test('a newer Worker asks for a reload; a foreign service or a wrong inventory is no Worker of this Cellucid', async () => {
  for (const [answer, code, words, inner] of [
    [() => json(rootDocument({ contractVersion: 4 })), 'github-worker-newer', /Reload Cellucid/],
    [() => json(rootDocument({ endpoints: ['/auth/login'] })), 'github-worker-foreign', /not compatible/, 'github-worker-endpoints'],
    ...[200, 403, 404].map((status) =>
      [() => new Response('<!doctype html><title>Sign in</title>', { status }), 'github-worker-foreign', /is a web page, not the community-annotation service/]),
    [() => json({ hello: 'world' }), 'github-worker-foreign', /not compatible/, 'github-worker-identity'],
  ]) {
    const { session } = signedInSession(answer);
    await assert.rejects(session.listInstallations(), (error) => {
      assert.deepEqual([error.code, error.kind, error.cause?.code], [code, 'github-worker-incompatible', inner]);
      assert.match(error.message, words);
      return true;
    });
  }
});

test('a Worker that fails is failing on its side, with its status and its own words when it has some', async () => {
  for (const [status, body, words] of [
    [521, '<html>Web server is down</html>', /^The community-annotation service \([^)]+\) is not answering \(HTTP 521, a server error\) for GET \/: .*try again later\.$/],
    [500, '{"error":"Internal worker error"}', /HTTP 500, a server error.* It said: Internal worker error$/],
  ]) {
    const { session, time } = signedInSession(() => new Response(body, { status }));
    await assert.rejects(session.listInstallations(), (error) => {
      assert.deepEqual([error.code, error.kind, error.status], ['github-http-error', undefined, status]);
      assert.match(error.message, words);
      return true;
    });
  }
});

test('repositories that wait for GitHub\'s hourly limit say so, and are listed once it is over', async () => {
  let spent = true;
  const { session, time } = signedInSession((url) => {
    if (url.pathname === '/') return json(rootDocument());
    if (!spent) return json({ items: [], nextPage: null });
    spent = false;
    return new Response('{"error":"API rate limit exceeded for user ID 42."}', { status: 403, headers: {
      'X-RateLimit-Limit': '5000', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1800001500',
    } });
  });
  const waits = [];
  const { installations } = await session.listInstallations({ onWait: (wait) => waits.push(wait?.text ?? null) });
  assert.deepEqual(installations, []);
  assert.match(waits[0], /limits how many requests it answers|trying again/);
  assert.equal(waits.at(-1), null);
  assert.ok(time.now() >= 1_499_000, `asked again after ${time.now()} ms`);
});

test('a Worker never reached is unreachable, not incompatible', async () => {
  const { session } = signedInSession(() => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(session.listInstallations(), (error) => {
    assert.equal(error.code, 'github-worker-unreachable');
    assert.equal(error.answeredBefore, false);
    assert.match(error.message, /ALLOWED_ORIGINS/);
    return true;
  });
});

test('installations are read page by page until the Worker says there is none after', async () => {
  const pages = {
    1: { items: [{ id: 1, account: { login: 'alice' } }, { id: 2, account: { login: 'lab' } }], nextPage: 2 },
    // A listing that shifted while it was read: installation 2 again.
    2: { items: [{ id: 2, account: { login: 'lab' } }, { id: 3, account: { login: 'org' } }], nextPage: 3 },
    3: { items: [], nextPage: null },
  };
  const { session, calls } = signedInSession((url) => {
    if (url.pathname === '/') return json(rootDocument());
    assert.equal(url.pathname, '/auth/installations');
    return json(pages[url.searchParams.get('page')]);
  });
  const { installations } = await session.listInstallations();
  assert.deepEqual(installations.map((item) => item.id), [1, 2, 3]);
  assert.deepEqual(
    calls.slice(1).map((call) => new URL(call.url).search),
    ['?page=1', '?page=2', '?page=3'],
  );
});

test('more than ten thousand repositories are listed whole', async () => {
  const total = 10_250;
  const pageCount = Math.ceil(total / 100);
  const { session, calls } = signedInSession((url, init) => {
    if (url.pathname === '/') return json(rootDocument());
    assert.equal(url.pathname, '/auth/installation-repos');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), { installation_id: 7 });
    const page = Number(url.searchParams.get('page'));
    const items = [];
    for (let id = (page - 1) * 100 + 1; id <= Math.min(total, page * 100); id += 1) {
      items.push({ id, full_name: `owner/repo-${id}`, private: false });
    }
    return json({ items, nextPage: page < pageCount ? page + 1 : null });
  });
  const { repositories } = await session.listInstallationRepos(7);
  assert.equal(repositories.length, total);
  assert.equal(calls.length, 1 + pageCount);
});

test('a page that names any page but the next is refused', async () => {
  const { session } = signedInSession((url) => {
    if (url.pathname === '/') return json(rootDocument());
    return json({ items: [], nextPage: 1 });
  });
  await assert.rejects(session.listInstallations(), { code: 'github-list-next-page' });
});
