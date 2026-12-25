/**
 * Every request to a web host either completes, is made again, or fails
 * naming its URL; none is left hanging. The failures a static host really
 * produces are injected into a fake `fetch`: a 503 sent without CORS headers
 * (which a page sees only as a failed connection), a 429 with `Retry-After`,
 * a request that is never answered, a connection dropped mid-body, and a body
 * that stops arriving. Cancellation still ends a request at once, and the
 * bytes a range read planned are counted once whatever happened on the way.
 *
 * Waits (a stall's silence, a `Retry-After`, a trickling body) run on a
 * virtual clock and its timers (`helpers/virtual-time.mjs`), given to the
 * link as its `clock` and `after`: what is asserted on time is what the
 * requests waited for, never how fast the machine running the test is.
 */
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

import {
  BYTE_SOURCE_FAILURES,
  ByteSourceError,
  REMOTE_POLICY,
  RETRY_AT_LEAST,
  RETRY_FOR_MS,
  retryWaitMs,
  fetchOnce,
  httpByteSource,
  withRetries,
  worthAskingAgain,
} from '../assets/js/formats/io/byte-source.js';
import { LinkMeter, MIN_STALL_TIMEOUT_MS, ResponseClock } from '../assets/js/formats/io/link.js';
import { createHostBook } from '../assets/js/formats/io/hosts.js';
import { ReadActivity } from '../assets/js/formats/io/activity.js';
import { httpStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { fetchWhenNotBusy } from '../assets/js/data/data-source.js';

import { heldPage } from './helpers/held-page.mjs';
import { onTimers, onVirtualTimeEach, settle, virtualTime } from './helpers/virtual-time.mjs';
// A request that gets no answer, or a busy one, is asked again after the
// link's back-off, and a silent one ends at its stall timeout: every test
// here runs on virtual time, so those waits take no real time and end in the
// order their lengths say.
const test = onVirtualTimeEach(nodeTest);


const BASE = 'https://host.test/store.zarr/';

/** A consolidated Zarr v2 store with one int32 array `a` of four values. */
function storeFiles() {
  const zarray = { zarr_format: 2, shape: [4], chunks: [4], dtype: '<i4', compressor: null, fill_value: 0, filters: null, order: 'C' };
  const metadata = {
    zarr_consolidated_format: 1,
    metadata: { '.zgroup': { zarr_format: 2 }, 'a/.zarray': zarray, 'a/.zattrs': {} },
  };
  const text = value => new TextEncoder().encode(JSON.stringify(value));
  return new Map([
    ['.zmetadata', text(metadata)],
    ['.zgroup', text({ zarr_format: 2 })],
    ['a/.zarray', text(zarray)],
    ['a/0', new Uint8Array(Int32Array.of(1, 2, 3, 4).buffer)],
  ]);
}

/** A body that sends `bytes`, then fails as a dropped connection. */
function droppingBody(bytes) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 1));
      controller.error(new TypeError('network connection was lost'));
    },
  });
}

/** A body that sends its first byte, then nothing more until aborted. */
function stallingBody(bytes, signal) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 1));
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  });
}

/** An answer that never comes, until the request is aborted. */
function never(signal) {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

/**
 * A link measured on a virtual clock, its requests' timers on that clock,
 * and a book of hosts (`hosts.js`: request budgets, a host's named waits) on
 * the same clock.
 */
function virtualLink() {
  const time = virtualTime();
  const hosts = createHostBook({ now: time.now, after: time.after, epoch: () => 1_800_000_000_000 + time.now() });
  return { time, hosts, link: new LinkMeter(REMOTE_POLICY, { clock: time.now, after: time.after }) };
}

/**
 * Timers that never fire on their own (a clock that stands still), which
 * record the waits set and cancelled: what ends a wait on them is a cancel.
 */
function frozenTimers() {
  const set = [];
  const cancelled = [];
  const after = ms => {
    set.push(ms);
    return () => cancelled.push(ms);
  };
  return { set, cancelled, after, link: new LinkMeter(REMOTE_POLICY, { clock: () => 0, after }) };
}

/**
 * A static host serving `files`, failing the first requests of a key as
 * `faults` says: `{key: [kind, ...]}`, one kind per request.
 */
function faultyHost(files, faults = {}) {
  const log = [];
  const left = new Map(Object.entries(faults).map(([key, kinds]) => [key, [...kinds]]));
  const fetch = async (url, init = {}) => {
    const key = decodeURIComponent(new URL(url).pathname.replace('/store.zarr/', ''));
    const kind = left.get(key)?.shift() ?? null;
    log.push({ key, kind, init });
    const bytes = files.get(key);
    switch (kind) {
      case 'cors-503': throw new TypeError('Load failed (access control checks)');
      case '429': return new Response('slow down', { status: 429, headers: { 'Retry-After': '1' } });
      case '503': return new Response('busy', { status: 503, headers: { 'Retry-After': '0' } });
      case 'hang': return never(init.signal);
      case 'drop': return new Response(droppingBody(bytes), { status: 200 });
      case 'stall-body': return new Response(stallingBody(bytes, init.signal), { status: 200 });
      default: break;
    }
    if (bytes === undefined) return new Response('not found', { status: 404 });
    return new Response(bytes.slice(), { status: 200 });
  };
  return { fetch, log };
}

test('a consolidated Zarr v2 store on a web host opens with one request, and nothing answers 404', async () => {
  const host = faultyHost(storeFiles());
  const root = await openZarr(httpStore(BASE, { fetch: host.fetch }));
  assert.deepEqual(host.log.map(entry => entry.key), ['.zmetadata']);
  assert.deepEqual([...await root.get('a').read()], [1, 2, 3, 4]);
});

test('store requests go past the HTTP cache (WebKit never delivered cached bodies to the reader worker)', async () => {
  const host = faultyHost(storeFiles());
  const root = await openZarr(httpStore(BASE, { fetch: host.fetch }));
  await root.get('a').read();
  assert.ok(host.log.every(entry => entry.init.cache === 'no-store'));
});

test('a 503 without CORS headers, a 429 with Retry-After, a hung answer, a dropped connection and a stalled body are each asked again', async () => {
  const host = faultyHost(storeFiles(), {
    '.zmetadata': ['cors-503', '429'],
    'a/0': ['hang', 'drop', 'stall-body'],
  });
  const { time, link, hosts } = virtualLink();
  const started = time.now();
  const root = await openZarr(httpStore(BASE, { fetch: host.fetch, concurrency: link, hosts }));
  const opened = time.now();
  assert.ok(opened - started >= 1000, 'the 429 is waited out as long as its Retry-After asks');
  assert.deepEqual([...await root.get('a').read()], [1, 2, 3, 4]);
  assert.deepEqual(host.log.map(entry => entry.kind), ['cors-503', '429', null, 'hang', 'drop', 'stall-body', null]);
});

test('a request is not stalled while the link delivers bytes to other requests', async () => {
  const time = virtualTime();
  const clock = new ResponseClock({ clock: time.now, after: time.after });
  const slow = new Uint8Array(8);
  const fetch = async (url, init) => {
    if (url.endsWith('/waits')) {
      // Answered only after the other request's body has trickled for 2.4 s.
      await time.sleep(2500);
      return new Response(Uint8Array.of(7), { status: 200 });
    }
    let sent = 0;
    return new Response(new ReadableStream({
      async pull(controller) {
        await time.sleep(300);
        if (sent === slow.length) controller.close();
        else controller.enqueue(slow.subarray(sent, ++sent));
      },
    }), { status: 200 });
  };
  const [waits, trickles] = await Promise.all([
    fetchOnce('https://host.test/waits', {}, { fetchImpl: fetch, clock }),
    fetchOnce('https://host.test/trickles', {}, { fetchImpl: fetch, clock }),
  ]);
  assert.deepEqual([...waits.bytes], [7]);
  assert.equal(trickles.bytes.length, slow.length);
  assert.ok(time.now() >= 2500, 'the waiting request was silent for longer than the stall timeout');
});

/** A host whose body is `count` pieces, all there at once, then its end, or (`stops`) nothing more; and whether it was let go. */
function streamingHost(count, { stops = false } = {}) {
  const host = { asked: 0, letGo: false };
  host.fetch = async (_url, init) => {
    host.asked += 1;
    return new Response(new ReadableStream({
      start(controller) {
        for (let i = 0; i < count; i++) controller.enqueue(Uint8Array.of(i));
        if (!stops) controller.close();
        else init.signal.addEventListener('abort', () => controller.error(init.signal.reason), { once: true });
      },
      cancel() { host.letGo = true; },
    }), { status: 200 });
  };
  return host;
}

test('a streamed body is silent only while a piece of it is waited for, never while its taker is busy with the last one', async () => {
  const time = virtualTime();
  const streamed = async (host, busyMs) => {
    const clock = new ResponseClock({ clock: time.now, after: time.after });
    const { pieces } = await fetchOnce('https://host.test/whole', {}, { fetchImpl: host.fetch, clock, stream: true, hosts: createHostBook({ now: time.now, after: time.after }) });
    const taken = [];
    const began = time.now();
    // Storage made ready before the first piece, then written to: each takes far longer than a host may be silent.
    await time.sleep(busyMs);
    let failure = null;
    try {
      for await (const piece of pieces) {
        taken.push(...piece);
        await time.sleep(busyMs);
      }
    } catch (error) {
      failure = error;
    }
    return { taken, failure, tookMs: time.now() - began };
  };
  const slow = 60_000;
  const whole = await streamed(streamingHost(3), slow);
  assert.equal(whole.failure, null);
  assert.deepEqual(whole.taken, [0, 1, 2]);
  assert.equal(whole.tookMs, 4 * slow);

  // A host that does stop is found, its silence counted from when more was waited for.
  const stopped = await streamed(streamingHost(2, { stops: true }), slow);
  assert.deepEqual(stopped.taken, [0, 1]);
  assert.equal(stopped.failure?.code, BYTE_SOURCE_FAILURES.STALLED);
  assert.equal(stopped.failure.details.phase, 'body');
  assert.ok(stopped.failure.details.silentMs < slow, `silent for ${stopped.failure.details.silentMs} ms, the taker's own time not counted`);
});

test('a streamed body left before its first piece, or after it, lets its host go', async () => {
  for (const taken of [0, 1]) {
    const time = virtualTime();
    const host = streamingHost(2, { stops: true });
    const clock = new ResponseClock({ clock: time.now, after: time.after });
    const { pieces } = await fetchOnce('https://host.test/left', {}, { fetchImpl: host.fetch, clock, stream: true, hosts: createHostBook({ now: time.now, after: time.after }) });
    for (let i = 0; i < taken; i++) await pieces.next();
    await pieces.return();
    assert.equal(host.letGo, true, `${taken} taken`);
    assert.deepEqual(await pieces.next(), { done: true, value: undefined });
  }
});

test('an answer that reached the page by the end of the stall timeout is taken, not aborted and asked again', async () => {
  // The answer and the stall watch's last look are due at the same instant,
  // the look first: as on a page whose thread was busy past the timeout while
  // the answer arrived, the answer waits behind the look's tick.
  const time = virtualTime();
  const clock = new ResponseClock({ clock: time.now, after: time.after });
  let asked = 0;
  const fetch = (url, init) => {
    asked += 1;
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      time.after(clock.timeoutMs, () => resolve(new Response(Uint8Array.of(7), { status: 200 })));
    });
  };
  const answer = await fetchOnce('https://host.test/busy-page', {}, { fetchImpl: fetch, clock, hosts: createHostBook({ now: time.now, after: time.after }) });
  assert.deepEqual([...answer.bytes], [7]);
  assert.equal(asked, 1);
});

/**
 * One request of a worker whose page is held over `holds`, on a link whose
 * host answered in 40 ms before (its silence allowed: 1 s) and answers this
 * one in `answerMs`, and what its clock knows after.
 */
async function requestUnder(holds, answerMs = 40) {
  const time = virtualTime();
  const page = heldPage(time, holds);
  const clock = new ResponseClock({ clock: time.now, after: time.after, echo: page.echo });
  clock.answered(40);
  assert.equal(clock.timeoutMs, 1000);
  const host = page.host(answerMs);
  const hosts = createHostBook({ now: time.now, after: time.after });
  let failure = null;
  const answer = await fetchOnce('https://host.test/held', {}, { fetchImpl: host.fetch, clock, hosts })
    .catch(error => { failure = error; });
  return { answer, failure, asked: host.asked, tookMs: time.now(), clock, hosts, page };
}

test('a page that holds a worker\'s requests and their answers (WebKit) is no silent host: it is asked once, however long and whenever the page is held', async () => {
  for (const [what, holds] of Object.entries({
    'from before the request, past the timeout': [[0, 1500]],
    'let go just before the timeout': [[0, 999]],
    'let go just after it': [[0, 1001]],
    'for many timeouts': [[0, 20_000]],
    'once the request went out, its answer waiting': [[20, 1700]],
    'from after the first look': [[120, 3000]],
    'again and again, a frame of 480 ms after another': Array.from({ length: 20 }, (_, i) => [i * 490, i * 490 + 480]),
  })) {
    const { answer, failure, asked, clock, hosts } = await requestUnder(holds);
    assert.equal(failure, null, what);
    assert.deepEqual([...answer.bytes], [7], what);
    assert.equal(asked.length, 1, `held ${what}: the host is asked once`);
    // What the page held is not the host's answer time: a request that really stalls next is found as soon as before.
    assert.equal(clock.timeoutMs, 1000, `held ${what}: the link's timeout`);
    assert.ok((hosts.rememberedAnswer('https://host.test/held') ?? 0) <= 100, `held ${what}: the host's answer time`);
  }
  // A host that takes most of the time it is allowed: it has nine tenths of it from when its request went out, whatever
  // part of the wait the page was held.
  for (const hold of [[0, 95], [0, 300], [500, 2500]]) {
    const { failure, asked } = await requestUnder([hold], 880);
    assert.equal(failure, null);
    assert.equal(asked.length, 1, `a slow host under a page held ${hold}`);
  }
});

test('a host that says nothing is found silent when its timeout is up, and once a held page has let it answer for as long', async () => {
  const silentAfter = async holds => {
    const { failure, tookMs } = await requestUnder(holds, null);
    assert.equal(failure?.code, BYTE_SOURCE_FAILURES.STALLED);
    return tookMs;
  };
  // An echo takes a millisecond, and the looks before the last lengthen no wait.
  assert.equal(await silentAfter([]), 1001);
  // Held for 1.5 s from the start: the host has what is left of its second from when the request went out, the first look's tenth at most.
  const held = await silentAfter([[0, 1500]]);
  assert.ok(held >= 1500 + 900 && held <= 1500 + 1010, `${held} ms`);
  // A page that never rests: every frame is time it holds, and the silence is found all the same.
  const busy = await silentAfter(Array.from({ length: 1000 }, (_, i) => [i * 160, i * 160 + 150]));
  assert.ok(busy > 1000 && busy < 10_000, `${busy} ms`);
});

test('what another reader heard of a host is told before a page let go is judged', async () => {
  // Two readers of one host in two workers: this one's request waits in the browser's queue behind the other's, whose
  // body goes on arriving. The other tells what it hears on a channel that passes the page's thread, as its bytes do.
  const time = virtualTime();
  const page = heldPage(time, [[1400, 3000]]);
  const clock = new ResponseClock({ clock: time.now, after: time.after, echo: page.echo });
  clock.answered(40);
  const channel = { onmessage: null, postMessage() {} };
  const hosts = createHostBook({ now: time.now, after: time.after, channel });
  let asked = 0;
  const waits = fetchOnce('https://host.test/waits', {}, {
    clock,
    hosts,
    fetchImpl: async (_url, { signal }) => {
      asked++;
      await time.sleep(3500);
      if (signal.aborted) throw signal.reason;
      return new Response(Uint8Array.of(7), { status: 200 });
    },
  });
  const other = (async () => {
    // Its bytes come every 100 ms; it tells of them at most twice a second (`hosts.js`).
    let toldAt = -Infinity;
    while (time.now() < 3500) {
      await time.sleep(100);
      await page.passes();
      if (time.now() - toldAt < 500) continue;
      toldAt = time.now();
      await page.passes();
      await time.sleep(1);
      channel.onmessage({ data: { delivered: 'https://host.test' } });
    }
  })();
  assert.deepEqual([...(await waits).bytes], [7]);
  assert.equal(asked, 1);
  await other;
});

test('the requests of a link looked at together share one echo, and one answered before its first look sends none', async () => {
  const time = virtualTime();
  const page = heldPage(time);
  const clock = new ResponseClock({ clock: time.now, after: time.after, echo: page.echo });
  clock.answered(40);
  const hosts = createHostBook({ now: time.now, after: time.after });
  const read = (count, answerMs) => {
    const host = page.host(answerMs);
    return Promise.all(Array.from({ length: count }, (_, i) => fetchOnce(`https://host.test/${i}`, {}, { fetchImpl: host.fetch, clock, hosts })));
  };
  for (let round = 0; round < 10; round++) await read(50, 90);
  assert.equal(page.echoes, 0);
  await read(50, 150);
  assert.equal(page.echoes, 1);
});

test('the stall timeout follows the measured answers (RFC 6298), doubles on a stall and is computed afresh after an answer', () => {
  let now = 0;
  const clock = new ResponseClock({ clock: () => now });
  assert.equal(clock.timeoutMs, 3000, 'three seconds until the first answer, which waits for the connection to be made (RFC 6298 5.7)');
  clock.answered(100);
  assert.equal(clock.timeoutMs, 1000, 'never under one second');
  clock.answered(4000);
  // SRTT = 0.875 * 100 + 0.125 * 4000 = 587.5; RTTVAR = 0.75 * 50 + 0.25 * 3900 = 1012.5
  assert.equal(clock.timeoutMs, 587.5 + 4 * 1012.5);
  const before = clock.timeoutMs;
  clock.stalled();
  assert.equal(clock.timeoutMs, 2 * before);
  clock.answered(587.5);
  assert.ok(clock.timeoutMs < 2 * before);
  now = 42;
  clock.received();
  assert.equal(clock.lastActivityAt, 42);
});

test('a host that keeps failing a read it delivered to is reported naming the URL and how many times it was asked, once asked again for RFC 1122\'s 100 s', async () => {
  // The store answered its opening; its chunk is then busy every time,
  // saying "ask again now" (`Retry-After: 0`): asked again with waits that
  // double from the link's retransmission timeout, at least three times and
  // until they add up to 100 seconds.
  const host = faultyHost(storeFiles(), { 'a/0': Array(20).fill('503') });
  const { time, link, hosts } = virtualLink();
  const root = await openZarr(httpStore(BASE, { fetch: host.fetch, concurrency: link, hosts }));
  const started = time.now();
  await assert.rejects(root.get('a').read(), error => {
    assert.equal(error.code, BYTE_SOURCE_FAILURES.UNAVAILABLE);
    // Said for the person (the host failing on its side, its status, not the
    // link nor Cellucid); the requests under Details (its cause).
    assert.equal(error.message, 'host.test is not answering (HTTP 503, service unavailable) for store.zarr/a/0: a ' +
      'problem on host.test\'s side, not with the link or with Cellucid. It usually passes; try again later.');
    assert.equal(error.details.explained, true);
    assert.deepEqual(error.details.hostFault, { kind: 'failing', host: 'host.test', status: 503, what: 'store.zarr/a/0', service: null, retryAfterMs: 0 });
    assert.match(error.cause.message, /https:\/\/host\.test\/store\.zarr\/a\/0: the host could not answer \(HTTP 503\)(: busy)?\. Asked 8 times\./);
    return true;
  });
  // Waits of 1, 2, 4, …, 64 s (each stretched by up to a half): the seventh
  // brings them past 100 s, and the eighth failure is reported.
  assert.equal(host.log.filter(entry => entry.key === 'a/0').length, 8);
  const waited = time.now() - started;
  assert.ok(waited >= RETRY_FOR_MS && waited >= 127 * MIN_STALL_TIMEOUT_MS && waited < 1.5 * 127 * MIN_STALL_TIMEOUT_MS, `waited ${waited} ms`);
  assert.equal(RETRY_AT_LEAST, 3);
});

test('a host answering errors before it delivered anything is reported after RFC 1122\'s R1 (three repeats, a few seconds), not waited on', async () => {
  // An opening a person waits on with nothing on screen: the server's error
  // is theirs to see (with "Try again") once asked again three times.
  const host = faultyHost(storeFiles(), { '.zmetadata': Array(20).fill('503') });
  const { time, link, hosts } = virtualLink();
  const started = time.now();
  await assert.rejects(openZarr(httpStore(BASE, { fetch: host.fetch, concurrency: link, hosts })), error => {
    assert.equal(error.code, BYTE_SOURCE_FAILURES.UNAVAILABLE);
    assert.match(error.message, /^host\.test is not answering \(HTTP 503, service unavailable\) for store\.zarr\/\.zmetadata: a problem on host\.test's side/);
    assert.match(error.cause.message, /https:\/\/host\.test\/store\.zarr\/\.zmetadata: the host could not answer \(HTTP 503\)(: busy)?\. Asked 4 times\./);
    return true;
  });
  assert.equal(host.log.length, RETRY_AT_LEAST + 1);
  // Waits of 1, 2 and 4 s, each stretched by up to a half.
  const waited = time.now() - started;
  const least = (1 + 2 + 4) * MIN_STALL_TIMEOUT_MS;
  assert.ok(waited >= least && waited < 1.5 * least, `waited ${waited} ms`);

  // The same at the byte layer: a file's first range, and a request asked
  // without a caller that knows of earlier deliveries.
  let asked = 0;
  const busy = async () => {
    asked++;
    return new Response('busy', { status: 503 });
  };
  const file = httpByteSource({ url: 'https://host.test/x.h5ad', size: 100 }, { fetch: busy });
  const fresh = virtualLink();
  await assert.rejects(file.read(0, 10, { link: fresh.link }), error => {
    assert.equal(error.code, BYTE_SOURCE_FAILURES.UNAVAILABLE);
    assert.match(error.message, /^host\.test is not answering \(HTTP 503, service unavailable\) for x\.h5ad: a problem on host\.test's side/);
    assert.match(error.cause.message, /HTTP 503.*Asked 4 times\./);
    return true;
  });
  assert.equal(asked, 4);
});

test('cancelling ends a hung request and a wait to ask again at once, and nothing is asked after', async () => {
  // On timers that never fire, only the cancel can end the request or the wait.
  const hung = frozenTimers();
  const host = faultyHost(storeFiles(), { '.zmetadata': ['hang'] });
  const controller = new AbortController();
  const opening = openZarr(httpStore(BASE, { fetch: host.fetch, concurrency: hung.link }), { signal: controller.signal });
  await settle();
  assert.equal(host.log.length, 1, 'the request is out, unanswered');
  controller.abort(new DOMException('stop', 'AbortError'));
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(host.log.length, 1);
  assert.deepEqual(hung.cancelled, hung.set, 'the stall watch ended with the request');

  const timers = frozenTimers();
  const waiting = new AbortController();
  const asked = [];
  const retrying = withRetries(async attempt => {
    asked.push(attempt);
    throw new ByteSourceError(BYTE_SOURCE_FAILURES.RATE_LIMITED, 'busy', { retryAfter: '60' });
  }, { signal: waiting.signal, clock: timers.link.responses });
  await settle();
  assert.deepEqual(timers.set, [60_000], 'waiting as long as the Retry-After asks');
  waiting.abort(new DOMException('stop', 'AbortError'));
  await assert.rejects(retrying, { name: 'AbortError' });
  assert.deepEqual(timers.cancelled, [60_000], 'the 60 s wait ends with the cancel');
  assert.deepEqual(asked, [0]);
});

test('bytes a range read planned are counted once, however often its request was made', async () => {
  const files = new Map([['shard', new Uint8Array(64).map((_, i) => i)]]);
  let attempts = 0;
  const fetch = async (url, init) => {
    attempts++;
    if (attempts === 1) return never(init.signal);
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
    return new Response(files.get('shard').slice(Number(a), Number(b) + 1), { status: 206 });
  };
  const { link } = virtualLink();
  const store = httpStore('https://host.test/s/', { fetch, concurrency: link });
  const activity = new ReadActivity({ label: 'shard', kind: 'field' });
  const [bytes] = await store.getRanges('shard', [{ offset: 8, length: 16 }], { activity });
  assert.deepEqual([...bytes], Array.from({ length: 16 }, (_, i) => i + 8));
  assert.equal(attempts, 2);
  assert.equal(activity.bytesPlanned, 16);
  assert.equal(activity.bytesFetched, 16);
});

test('a connection that ends after a silence is made again within the silence\'s own measure: each doubling is counted once', async () => {
  // Three stalls of 3, 6 and 12 s, each asked again at once; then the host is back, and ends the connections it left waiting.
  const host = faultyHost(storeFiles(), { '.zmetadata': ['hang', 'hang', 'hang', 'cors-503'] });
  const { time, link, hosts } = virtualLink();
  await openZarr(httpStore(BASE, { fetch: host.fetch, concurrency: link, hosts }));
  assert.deepEqual(host.log.slice(0, 5).map(entry => entry.kind), ['hang', 'hang', 'hang', 'cors-503', null]);
  // The link's timeout, 24 s by then, stretched by up to a half.
  const waited = time.now() - 21_000;
  assert.ok(waited >= 24_000 && waited < 36_000, `asked again after ${waited} ms`);
});

test('a range read of a file is asked again after a stall, measured on its link', async () => {
  const bytes = new Uint8Array(100).map((_, i) => i);
  let attempts = 0;
  const fetch = async (url, init) => {
    attempts++;
    if (attempts === 1) return never(init.signal);
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
    return new Response(bytes.slice(Number(a), Number(b) + 1), { status: 206 });
  };
  const source = httpByteSource({ url: 'https://host.test/a.h5ad', size: 100 }, { fetch });
  const { link } = virtualLink();
  const retried = [];
  link.responses.onRetry = (error, count) => retried.push([error.code, count]);
  assert.deepEqual([...await source.read(10, 5, { link })], [10, 11, 12, 13, 14]);
  assert.deepEqual(retried, [[BYTE_SOURCE_FAILURES.STALLED, 1]]);
});

test('catalog and provider requests ride out a 503 without CORS headers', async t => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) throw new TypeError('Load failed (access control checks)');
    return new Response('{"schema":2}', { status: 200 });
  };
  const response = await fetchWhenNotBusy('https://owner.github.io/repo/datasets.json');
  assert.deepEqual(await response.json(), { schema: 2 });
  assert.equal(calls, 2);
});

test('a range asked for is given the time its bytes take at the measured bandwidth before it is stalled', () => {
  let bandwidth = 0;
  const clock = new ResponseClock({ bandwidth: () => bandwidth });
  assert.equal(clock.patienceMs(8_000_000), 3000, 'nothing added before the bandwidth is measured');
  bandwidth = 5000;
  assert.equal(clock.patienceMs(8_000_000), 3000 + 1600);
  assert.equal(clock.patienceMs(0), 3000, 'a whole object of unknown size gets the timeout alone');
});

test('a long request counts its bytes into the read\'s activity as they arrive, and a failed attempt takes them back', async () => {
  const { createByteReader } = await import('../assets/js/formats/io/byte-reader.js');
  const bytes = new Uint8Array(30_000).map((_, i) => i & 0xff);
  let attempts = 0;
  let seenMidway = null;
  const activity = new ReadActivity({ label: 'slow', kind: 'field' });
  // Each piece arrives 20 ms after the last on a virtual clock, which the
  // reader's link and its stall timers run on too.
  const time = virtualTime();
  const fetch = async (url, init) => {
    attempts++;
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
    const body = bytes.slice(Number(a), Number(b) + 1);
    const pieces = [body.subarray(0, 10_000), body.subarray(10_000, 20_000), body.subarray(20_000)];
    const first = attempts === 1;
    return new Response(new ReadableStream({
      async pull(controller) {
        await time.sleep(20);
        if (first && pieces.length === 2) {
          controller.error(new TypeError('network connection was lost'));
          return;
        }
        if (!first && pieces.length === 1) seenMidway = activity.bytesFetched;
        const next = pieces.shift();
        if (next === undefined) controller.close();
        else controller.enqueue(next);
      },
    }), { status: 206 });
  };
  const source = httpByteSource({ url: 'https://host.test/a.h5ad', size: bytes.length }, { fetch });
  const reader = createByteReader(source, { clock: time.now });
  const read = await onTimers(time, () => reader.read(0, bytes.length, { activity }));
  assert.equal(read.length, bytes.length);
  assert.equal(attempts, 2, 'the dropped attempt was asked again');
  assert.equal(seenMidway, 20_000, 'two pieces counted before the request completed');
  assert.equal(activity.bytesFetched, bytes.length, 'the dropped attempt\'s bytes were taken back');
  assert.equal(activity.requests, 1);
});

test('a failure that repeats exactly, or a host that never answers this site, is reported at once', async t => {
  // The same 500, the same length, every time (a record that does not exist):
  // asked a second time, then reported.
  const failing = faultyHost(storeFiles(), { '.zmetadata': Array(10).fill('500') });
  const fetch500 = async (url, init) => {
    const key = decodeURIComponent(new URL(url).pathname.replace('/store.zarr/', ''));
    failing.log.push({ key });
    return new Response('{"status":500}', { status: 500, headers: { 'Content-Length': '14' } });
  };
  const { time, link } = virtualLink();
  const started = time.now();
  await assert.rejects(openZarr(httpStore(BASE, { fetch: fetch500, concurrency: link })), error => {
    assert.equal(error.code, BYTE_SOURCE_FAILURES.UNAVAILABLE);
    assert.match(error.message, /^host\.test is not answering \(HTTP 500, a server error\) for store\.zarr\/\.zmetadata: a problem on host\.test's side/);
    assert.match(error.cause.message, /HTTP 500\)(: \{"status":500\})?\. Asked 2 times\./);
    return true;
  });
  assert.equal(failing.log.length, 2);
  const waited = time.now() - started;
  const first = link.responses.timeoutMs;
  assert.ok(waited >= first && waited < 1.5 * first, `reported after one wait of the link's timeout (${waited} ms)`);

  // No answer at all (CORS refused): asked once more, then reported.
  let corsAsked = 0;
  const fetchCors = async () => {
    corsAsked++;
    throw new TypeError('Load failed (access control checks)');
  };
  await assert.rejects(openZarr(httpStore(BASE, { fetch: fetchCors })),
    error => error.code === BYTE_SOURCE_FAILURES.NETWORK && error.details.attempts === 2);
  assert.equal(corsAsked, 2);

  // Through the catalog and provider path, the repeated answer is returned as it is.
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let apiAsked = 0;
  globalThis.fetch = async () => {
    apiAsked++;
    return new Response('{"status":500}', { status: 500, headers: { 'Content-Length': '14' } });
  };
  const response = await fetchWhenNotBusy('https://zenodo.org/api/records/1');
  assert.equal(response.status, 500);
  assert.equal(apiAsked, 2);
});

test('the signs of a host that will answer later are asked again for the whole schedule', () => {
  const failure = (code, details = {}) => new ByteSourceError(code, 'x', details);
  const busyNamed = failure(BYTE_SOURCE_FAILURES.UNAVAILABLE, { status: 503, retryAfter: '0', signature: '503:4' });
  assert.equal(worthAskingAgain(busyNamed, [busyNamed, busyNamed]), true, 'a Retry-After is the host saying when');
  const dropped = failure(BYTE_SOURCE_FAILURES.NETWORK, { phase: 'body' });
  assert.equal(worthAskingAgain(dropped, [dropped, dropped]), true, 'a connection dropped mid-body');
  const stalled = failure(BYTE_SOURCE_FAILURES.STALLED);
  assert.equal(worthAskingAgain(stalled, [stalled, stalled]), true, 'a stall');
  const unanswered = failure(BYTE_SOURCE_FAILURES.NETWORK, { phase: 'answer' });
  assert.equal(worthAskingAgain(unanswered, []), true, 'no answer: asked once more');
  assert.equal(worthAskingAgain(unanswered, [unanswered]), false, 'then reported');
  const first500 = failure(BYTE_SOURCE_FAILURES.UNAVAILABLE, { status: 500, retryAfter: null, signature: '500:14' });
  const other500 = failure(BYTE_SOURCE_FAILURES.UNAVAILABLE, { status: 500, retryAfter: null, signature: '500:90' });
  assert.equal(worthAskingAgain(other500, [first500]), true, 'a different answer may change again');
  assert.equal(worthAskingAgain(first500, [first500]), false, 'the same answer twice is reported');
  // A host or gateway that says it is busy keeps the whole schedule, however
  // alike its answers (S3's 503 SlowDown: the same body, no Retry-After).
  for (const status of [429, 502, 503, 504]) {
    const busy = failure(status === 429 ? BYTE_SOURCE_FAILURES.RATE_LIMITED : BYTE_SOURCE_FAILURES.UNAVAILABLE,
      { status, retryAfter: null, signature: `${status}:120` });
    assert.equal(worthAskingAgain(busy, [busy, busy, busy]), true, `HTTP ${status}`);
  }
});

test('S3 answering 503 SlowDown is asked again with growing, spread waits and read once it answers; the link runs fewer requests at once meanwhile', async () => {
  const body = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>SlowDown</Code><Message>Please reduce your request rate.</Message></Error>';
  const bytes = new Uint8Array(1000).map((_, i) => i & 255);
  let asked = 0;
  const fetch = async (url, init) => {
    asked++;
    if (asked >= 2 && asked <= 5) return new Response(body, { status: 503, headers: { 'Content-Length': String(body.length) } });
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
    return new Response(bytes.slice(Number(start), Number(end) + 1), { status: 206 });
  };
  const { time, link } = virtualLink();
  const source = httpByteSource({ url: 'https://bucket.s3.us-west-2.amazonaws.com/x.h5ad', size: 1000 }, { fetch });
  // The file's first range arrived: S3 sheds load part way through a read.
  assert.deepEqual(await source.read(0, 10, { link }), bytes.subarray(0, 10));
  link.concurrency = 24;
  const started = time.now();
  assert.deepEqual(await source.read(10, 10, { link }), bytes.subarray(10, 20));
  assert.equal(asked, 6, 'the first range, four busy answers, then the bytes');
  const waited = time.now() - started;
  // Waits doubling from the link's retransmission timeout (RFC 6298 5.5).
  const least = (1 + 2 + 4 + 8) * MIN_STALL_TIMEOUT_MS;
  assert.ok(waited >= least && waited < 1.5 * least, `waited ${waited} ms`);
  // Each busy answer halved what runs at once; answers earn it back.
  assert.ok(link.admitted < 24, `${link.admitted} requests at once after SlowDown`);
  assert.equal(retryWaitMs(2, 1000, () => 0), 4000);
  assert.equal(retryWaitMs(2, 1000, () => 0.999999), 4000 * 1.4999995);
});
