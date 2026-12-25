/**
 * A Zarr store on a web host fails loudly where it would otherwise read
 * wrong: a host that hides paths starting with `_` or `.` (Jekyll, GitHub
 * Pages without `.nojekyll`) is refused instead of reading anndata's
 * `obs/_index` as empty, at no round trip in sequence for a host that serves
 * everything; a host that serves nothing of the store any more (its sign-in
 * page, a 404 for everything) fails the read, and is asked once for many
 * absent chunks; and a canceled open or read leaves no unhandled rejection.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { httpStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { ZarrStoreWriter, v2Codecs } from '../assets/js/formats/zarr/writer.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { REMOTE_POLICY } from '../assets/js/formats/io/byte-source.js';
import { LinkMeter } from '../assets/js/formats/io/link.js';

import { until } from './helpers/until.mjs';
import { virtualTime } from './helpers/virtual-time.mjs';

import { corpusEntries } from './helpers/zarr-corpus.mjs';

const HIDDEN = /(^|\/)[_.]/;

/**
 * A fetch serving `entries` as a static host, `latencyMs` late on `time` (a
 * `virtualTime()`, `helpers/virtual-time.mjs`): `hides` answers 404 for a
 * key it matches (Jekyll hides `_` and `.` segments); `missing()` answers
 * for an object it does not hold. Records each request
 * with when it started and ended on that clock, so they count round trips in
 * a row whatever the load on the machine.
 */
function hostFetch(entries, { hides = null, latencyMs = 0, log = [], time = virtualTime(), missingStatus = 404, missing = () => new Response(null, { status: missingStatus }) } = {}) {
  return async (url, init = {}) => {
    const key = decodeURIComponent(new URL(url).pathname.replace(/^\/host\//, ''));
    const entry = { key, method: init.method ?? 'GET', start: time.now(), end: null };
    log.push(entry);
    if (latencyMs > 0) {
      await new Promise((resolve, reject) => {
        const cancel = time.after(latencyMs, resolve);
        init.signal?.addEventListener('abort', () => {
          cancel();
          reject(init.signal.reason);
        }, { once: true });
      });
    }
    if (init.signal?.aborted) throw init.signal.reason;
    entry.end = time.now();
    const bytes = hides?.test(key) ? undefined : entries.get(key);
    if (bytes === undefined) return missing();
    return new Response(entry.method === 'HEAD' ? null : bytes, { status: 200 });
  };
}

/** A site's own page, sent for any address it has nothing at (or while it asks for a sign-in). */
const sitePage = () => new Response('<!doctype html><title>Site</title>', { status: 200, headers: { 'Content-Type': 'text/html' } });

/** The chunks of `count` columns no writer wrote (every value the fill value), and one it did. */
const absentChunks = count => Array.from({ length: count }, (_, i) => `X/c/${i}/9999`);

test('an S3 or GCS bucket that answers 403 for a missing object: the root document a store lacks, and a chunk once the bucket served the store', async () => {
  for (const store of ['anndata/v2.zarr', 'anndata/v3.zarr']) {
    const entries = await corpusEntries(store);
    const chunkKey = [...entries.keys()].find(key => /^obs\/n_genes\/(c\/)?0$/.test(key));
    assert.ok(chunkKey, `${store}: a chunk to leave out`);
    // zarr-python leaves out a chunk that holds only the fill value.
    const withoutChunk = new Map([...entries].filter(([key]) => key !== chunkKey));
    for (const host of ['https://bucket.s3.us-west-2.amazonaws.com/host/', 'https://storage.googleapis.com/host/']) {
      const root = await openZarr(httpStore(host, { fetch: hostFetch(withoutChunk, { missingStatus: 403 }) }));
      const array = root.get('obs/n_genes');
      const values = await array.read();
      assert.equal(values.length, array.shape[0], `${store} on ${host}`);
      assert.ok(Array.from(values).every(value => Number(value) === Number(array.fillValue ?? 0)), `${store} on ${host}: the fill value`);
    }
    // Any other host's 403 is the host refusing, said as such (on opening, or on the read).
    await assert.rejects((async () => {
      const web = await openZarr(httpStore('https://pages.test/host/', { fetch: hostFetch(withoutChunk, { missingStatus: 403 }) }));
      await web.get('obs/n_genes').read();
    })(), { code: 'http', status: 403 });
    // A bucket that refuses its metadata is private: refused, never read as empty.
    await assert.rejects(openZarr(httpStore('https://bucket.s3.us-west-2.amazonaws.com/host/', { fetch: hostFetch(new Map(), { missingStatus: 403 }) })), { code: 'http', status: 403 });
  }
});

for (const [how, host, gone, refusal] of [
  ['answers everything with its page', 'https://pages.test/host/', sitePage, { code: 'unreadable', status: 200 }],
  ['answers everything 404', 'https://pages.test/host/', () => new Response(null, { status: 404 }), { code: 'http', status: 404 }],
  ['is a bucket made private (403)', 'https://bucket.s3.us-west-2.amazonaws.com/host/', () => new Response(null, { status: 403 }), { code: 'http', status: 404 }],
]) {
  test(`a host that ${how} once the store was opened: a read fails, no value is made of it, and the store reads on when it is served again`, async () => {
    for (const name of ['anndata/v2.zarr', 'anndata/v3.zarr']) {
      const entries = await corpusEntries(name);
      let serving = true;
      const served = hostFetch(entries);
      const root = await openZarr(httpStore(host, { fetch: (url, init) => (serving ? served(url, init) : gone()) }));
      const right = Array.from(await (await openZarr(httpStore(host, { fetch: served }))).get('obs/n_genes').read());
      serving = false;
      await assert.rejects(root.get('obs/n_genes').read(), refusal, name);
      await assert.rejects(root.get('obs/_index').read(), refusal, `${name}: a hidden path is not what the host is blamed for`);
      serving = true;
      assert.deepEqual(Array.from(await root.get('obs/n_genes').read()), right, `${name}: nothing was taken as absent`);
    }
  });
}

test('a web page in place of one chunk, at a host that says 404 for what it has nothing at: the read fails, and the next one reads the values', async () => {
  for (const name of ['anndata/v2.zarr', 'anndata/v3.zarr']) {
    const entries = await corpusEntries(name);
    const chunk = [...entries.keys()].find(key => /^obs\/n_genes\/(c\/)?0$/.test(key));
    const served = hostFetch(entries);
    const right = Array.from(await (await openZarr(httpStore('https://pages.test/host/', { fetch: served }))).get('obs/n_genes').read());
    let page = true;
    const root = await openZarr(httpStore('https://pages.test/host/', { fetch: (url, init) => (page && url.endsWith(`/${chunk}`) ? sitePage() : served(url, init)) }));
    await assert.rejects(root.get('obs/n_genes').read(), { code: 'unreadable', status: 200 }, name);
    page = false;
    assert.deepEqual(Array.from(await root.get('obs/n_genes').read()), right, name);
  }
});

test('absent chunks of a store that is served: read as absent whatever the host answers for them, its metadata asked about once a round trip, never once each', async () => {
  const entries = await corpusEntries('anndata/v3.zarr');
  for (const missing of [() => new Response(null, { status: 404 }), sitePage]) {
    const log = [];
    const latencyMs = 30;
    const time = virtualTime();
    const store = httpStore('https://pages.test/host/', { fetch: hostFetch(entries, { latencyMs, log, time, missing }), concurrency: 64 });
    await store.get('zarr.json');
    const from = log.length;
    const started = time.now();
    const keys = absentChunks(300);
    assert.ok((await store.getMany(keys)).every(bytes => bytes === null));
    const asked = log.slice(from).filter(entry => entry.key === 'zarr.json');
    assert.ok(asked.every(entry => entry.method === 'HEAD'), 'the metadata is asked about, not read again');
    const roundTrips = (time.now() - started) / latencyMs;
    assert.ok(asked.length >= 1 && asked.length <= roundTrips, `${asked.length} questions in ${roundTrips} round trips`);
    assert.ok(roundTrips <= Math.ceil(300 / 64) + 2, `${roundTrips} round trips for 300 chunks, 64 at once`);
    const after = log.length;
    await store.getMany(keys);
    assert.equal(log.length, after, 'known absent: nothing is asked again');
  }
});

test('an absence is believed by an object asked for after it, not by one asked for before', async () => {
  const entries = await corpusEntries('anndata/v3.zarr');
  let serving = true;
  const answers = [];
  const served = hostFetch(entries);
  // `slow` was asked for while the store was served, and arrives once it is not.
  const fetch = async (url, init) => {
    if (!url.endsWith('/slow')) return serving ? served(url, init) : sitePage();
    return new Promise(resolve => answers.push(() => resolve(new Response(new Uint8Array(8), { status: 200 }))));
  };
  const store = httpStore('https://pages.test/host/', { fetch });
  await store.get('zarr.json');
  const slow = store.get('slow');
  await until(() => answers.length === 1, 'the slow object asked for');
  serving = false;
  const absent = store.get('X/c/0/9999');
  answers[0]();
  assert.equal((await slow).length, 8);
  await assert.rejects(absent, { code: 'unreadable' });
});

for (const store of ['anndata/v2.zarr', 'anndata/v3.zarr']) {
  test(`${store}: a host hiding "_" paths is refused, not read as empty names`, async () => {
    const entries = await corpusEntries(store);
    // Dot files stay served: a v2 store needs its .zmetadata to get this far.
    const hides = store.includes('v3') ? HIDDEN : /(^|\/)_/;
    const root = await openZarr(httpStore('https://pages.test/host/', { fetch: hostFetch(entries, { hides }) }));
    await assert.rejects(root.get('obs/_index').read(), { code: 'zarr-host-hides-paths' });
    // Arrays on served paths read as before.
    assert.equal((await root.get('obs/n_genes').read()).length, root.get('obs/n_genes').shape[0]);
  });
}

test('a store whose writer stored every chunk asks a host nothing about hidden paths until a chunk is missing, and then says why it is', async () => {
  const written = new Map();
  const store = new ZarrStoreWriter({ put: async (key, bytes) => { written.set(key, bytes); } }, { format: 2 });
  store.group('');
  store.group('obs');
  for (const path of ['obs/_index', 'obs/kind']) {
    const array = store.array(path, { shape: [2], chunks: [2], dtype: '|O', ...v2Codecs('|O') });
    await array.appendRows(['one', 'two']);
    await array.end();
  }
  await store.finish();
  const log = [];
  const read = async fetch => (await openZarr(httpStore('https://pages.test/host/', { fetch }))).get('obs/_index').read();
  assert.deepEqual(await read(hostFetch(written, { log })), ['one', 'two']);
  assert.deepEqual(log.map(entry => entry.key), ['.zmetadata', 'obs/_index/0'], 'the read asks for its chunk alone');
  await assert.rejects(read(hostFetch(written, { hides: /(^|\/)_/ })), { code: 'zarr-host-hides-paths' });
  await assert.rejects(read(hostFetch(new Map([...written].filter(([key]) => key !== 'obs/_index/0')))), { code: 'zarr-chunk-missing', key: 'obs/_index/0' });
});

test('a host that serves everything costs no round trip in sequence for the check, and opening none', async () => {
  const entries = await corpusEntries('anndata/v3.zarr');
  const log = [];
  const latencyMs = 30;
  const time = virtualTime();
  // The store measures its link on the same clock, as the app's link meter does on the real one.
  const link = new LinkMeter(REMOTE_POLICY, { clock: time.now });
  const root = await openZarr(httpStore('https://host.test/host/', { fetch: hostFetch(entries, { latencyMs, log, time }), concurrency: link }));
  const opened = log.length;
  const started = time.now();
  const names = await root.get('obs/_index').read();
  const elapsed = time.now() - started;
  assert.equal(names.length, root.get('obs/_index').shape[0]);
  // Opening fetched no check; the read's check went out beside its chunk,
  // only for the hidden node it reads.
  assert.ok(log.slice(0, opened).every(entry => !/_index\/zarr\.json$/.test(entry.key)), 'opening fetches no check');
  const checks = log.filter(entry => /_index\/zarr\.json$/.test(entry.key));
  assert.deepEqual(checks.map(entry => entry.key), ['obs/_index/zarr.json']);
  const chunk = log.find(entry => entry.key.startsWith('obs/_index/c/'));
  assert.ok(checks.every(entry => entry.start <= chunk.start));
  // One round trip for the chunk, not two.
  assert.equal(elapsed, latencyMs, `the read took ${elapsed} ms at ${latencyMs} ms a request`);
});

test('a listed store (a picked folder, a ZIP) makes no such check', async () => {
  const entries = await corpusEntries('anndata/v3.zarr');
  const { memoryStore } = await import('../assets/js/formats/zarr/index.js');
  const keysAsked = [];
  const memory = memoryStore(entries);
  const store = { ...memory, get: (key, options) => { keysAsked.push(key); return memory.get(key, options); } };
  const root = await openZarr(store);
  await root.get('obs/_index').read();
  assert.ok(keysAsked.every(key => !key.endsWith('_index/zarr.json')));
});

test('cancelling remote opens and reads at any moment leaves no unhandled rejection', async () => {
  const unhandled = [];
  const onUnhandled = error => unhandled.push(error);
  process.on('unhandledRejection', onUnhandled);
  const platformFetch = globalThis.fetch;
  const controllers = [];
  try {
    for (const store of ['anndata/v2.zarr', 'anndata/v3.zarr', 'anndata/v3-sharded.zarr']) {
      const entries = await corpusEntries(store);
      // The host and the cancels on one virtual clock: each cancel comes at
      // the same moment of the opening on every machine.
      const time = virtualTime();
      const fetch = hostFetch(entries, { latencyMs: 2, time });
      for (const after of [0, 1, 3, 5, 8, 12]) {
        const controller = new AbortController();
        controllers.push(controller);
        time.after(after, () => controller.abort());
        const signal = controller.signal;
        globalThis.fetch = fetch;
        const open = openDatasetStore({ source: { url: 'https://host.test/host/', name: 'x.zarr' } },
          { decodedChunkCacheBytes: 1 << 20, signal });
        const opened = await open.catch(error => {
          assert.equal(error.name, 'AbortError');
          return null;
        });
        if (opened === null) continue;
        const reads = ['X/data', 'obs/_index', 'obsm/X_umap', 'obs/n_genes']
          .filter(path => opened.root.get(path) !== null)
          .map(path => opened.root.get(path).read(undefined, { signal }).catch(error => assert.equal(error.name, 'AbortError')));
        await Promise.all(reads);
        // A read asked for after the cancel fetches nothing and fails at once.
        await assert.rejects(opened.root.get('X/data').read(undefined, { signal: AbortSignal.abort() }), { name: 'AbortError' });
        opened.root.close();
      }
    }
    // Every cancel has come (an opening may end before its cancel does),
    // and what it rejects has been handed on, a task later: a rejection
    // nobody handles is reported by then.
    await until(() => controllers.every(controller => controller.signal.aborted), 'every cancel made');
    await new Promise(resolve => setTimeout(resolve, 0));
  } finally {
    process.off('unhandledRejection', onUnhandled);
    globalThis.fetch = platformFetch;
  }
  assert.deepEqual(unhandled.map(error => `${error?.name}: ${error?.message}`), []);
});

test('a store with mirrors spreads its requests over their hosts and drops a mirror that fails, reading every value', async () => {
  const entries = await corpusEntries('anndata/v3.zarr');
  const asked = [];
  const served = hostFetch(entries);
  const fetch = (url, init) => {
    const host = new URL(url).host;
    asked.push(host);
    if (host === 'broken.test') return Promise.reject(new TypeError('Failed to fetch'));
    // Each host serves the same folder under its own path.
    return served(url.replace(/^https:\/\/[^/]+\/(mirror|host)\//, 'https://own.test/host/'), init);
  };
  const plain = await openZarr(httpStore('https://own.test/host/', { fetch: hostFetch(entries) }));
  const store = httpStore('https://own.test/host/', {
    fetch,
    concurrency: 18,
    mirrors: ['https://other.test/mirror/', 'https://broken.test/mirror/'],
  });
  // Objects asked for at once go to each address in turn.
  const keys = [...entries.keys()].slice(0, 9);
  const objects = await store.getMany(keys);
  objects.forEach((bytes, i) => assert.deepEqual(bytes, entries.get(keys[i])));
  const burst = asked.length;
  // The failing mirror was given its share of the burst, and then no more.
  assert.equal(asked.filter(host => host === 'broken.test').length, 3);
  const mirrored = await openZarr(store);
  const expected = await plain.get('obs/_index').read();
  assert.deepEqual(await mirrored.get('obs/_index').read(), expected);
  const reads = ['X', 'obsm/X_umap'].filter(path => plain.get(path)?.kind === 'array');
  for (const path of reads) assert.deepEqual(await mirrored.get(path).read(), await plain.get(path).read());
  const hosts = new Set(asked);
  assert.ok(hosts.has('own.test') && hosts.has('other.test'), `requests went to ${[...hosts].join(', ')}`);
  assert.ok(!asked.slice(burst).includes('broken.test'), 'a dropped mirror is not asked again');
  assert.throws(() => httpStore('https://own.test/host/', { mirrors: ['ftp://x/'] }), { code: 'http-store-mirror' });
});

test('a mirror that serves nothing of the store any more is no evidence of an absent chunk: the store\'s own address is asked', async () => {
  const entries = await corpusEntries('anndata/v3.zarr');
  const served = hostFetch(entries);
  const asked = [];
  let mirrorServes = true;
  const fetch = (url, init) => {
    const mirror = new URL(url).host === 'other.test';
    asked.push(mirror);
    if (mirror && !mirrorServes) return Promise.resolve(sitePage());
    return served(url.replace(/^https:\/\/[^/]+\/(mirror|host)\//, 'https://own.test/host/'), init);
  };
  const store = httpStore('https://own.test/host/', { fetch, mirrors: ['https://other.test/mirror/'], concurrency: 18 });
  await store.get('zarr.json');
  const keys = [...entries.keys()].filter(key => key !== 'zarr.json');
  await store.getMany(keys.slice(0, 4));
  assert.ok(asked.includes(true), 'the mirror served its share');
  mirrorServes = false;
  const rest = keys.slice(4, 12);
  assert.deepEqual(await store.getMany(rest), rest.map(key => entries.get(key)));
  const before = asked.length;
  assert.deepEqual(await store.getMany(keys.slice(12, 16)), keys.slice(12, 16).map(key => entries.get(key)));
  assert.ok(!asked.slice(before).includes(true), 'and the mirror is not asked again');
});

test('a store refuses a range answered as another range', async () => {
  const bytes = new Uint8Array(64).map((_, i) => i);
  const fetch = async (url, init) => {
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
    return new Response(bytes.slice(Number(start) + 1, Number(end) + 2), {
      status: 206,
      headers: { 'Content-Range': `bytes ${Number(start) + 1}-${Number(end) + 1}/64` },
    });
  };
  const store = httpStore('https://own.test/host/', { fetch });
  await assert.rejects(store.getRanges('shard', [{ offset: 8, length: 8 }]), { code: 'range-ignored' });
});

test('cancelling one read of a merged range leaves the others waiting for it; the request stops once all withdrew', async () => {
  const data = new Uint8Array(100_000).map((_, i) => i & 255);
  let aborted = 0;
  const pending = [];
  const fetch = (url, init) => new Promise((resolve, reject) => {
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
    init.signal?.addEventListener('abort', () => {
      aborted++;
      reject(init.signal.reason);
    }, { once: true });
    pending.push(() => resolve(new Response(data.slice(Number(start), Number(end) + 1), { status: 206 })));
  });
  const store = httpStore('https://example.org/store.zarr/', { fetch });
  const a = new AbortController();
  const b = new AbortController();
  const readA = store.getRanges('X/0', [{ offset: 0, length: 100 }], { signal: a.signal });
  const readB = store.getRanges('X/0', [{ offset: 200, length: 100 }], { signal: b.signal });
  // The reads asked in one task are planned together, on the next: every
  // request of the plan is made at once.
  await until(() => pending.length > 0, 'the request made');
  assert.equal(pending.length, 1, 'the two ranges are one request');
  a.abort(new DOMException('gene A no longer wanted', 'AbortError'));
  await assert.rejects(readA, error => error === a.signal.reason);
  assert.equal(aborted, 0, 'the request goes on for B');
  pending[0]();
  assert.deepEqual((await readB)[0], data.subarray(200, 300));
  // Both withdraw: the request is canceled.
  const c = new AbortController();
  const d = new AbortController();
  const readC = store.getRanges('X/1', [{ offset: 0, length: 100 }], { signal: c.signal });
  const readD = store.getRanges('X/1', [{ offset: 200, length: 100 }], { signal: d.signal });
  await until(() => pending.length > 1, 'the second request made');
  c.abort();
  d.abort();
  await assert.rejects(readC);
  await assert.rejects(readD);
  await until(() => aborted > 0, 'the shared request stopped');
  assert.equal(aborted, 1, 'the shared request stopped once nobody waited');
});

test('a served store whose file changed on disk (409 from cellucid serve) is refused with the server\'s sentence, and every later read too', async () => {
  // A file written again while `cellucid serve` serves it: the server answers
  // 409 with what to do, not 500 with an HDF5 error said as the server failing
  // ("try again later"); the store says it as it is and reads nothing more of
  // either version.
  const entries = await corpusEntries('anndata/v2.zarr');
  const why = 'atlas.h5ad changed on disk since the server opened it: serve it again (restart the Cellucid server, or show the viewer again) to read it as it is now.';
  let changed = false;
  const base = hostFetch(entries);
  const fetchImpl = async (url, init = {}) => {
    if (changed) return new Response(why, { status: 409, headers: { 'Content-Type': 'text/plain', 'Content-Length': String(new TextEncoder().encode(why).length) } });
    return base(url, init);
  };
  const root = await openZarr(httpStore('http://127.0.0.1:8765/host/', { fetch: fetchImpl }));
  changed = true;
  await assert.rejects(root.get('obs/n_genes').read(), error => {
    assert.equal(error.code, 'changed');
    assert.equal(error.message, why);
    return true;
  });
  changed = false;
  // Nothing of the store is read any more, even where the host answers again.
  await assert.rejects(root.get('obsm/X_umap').read(), { code: 'changed', message: why });
  // A 409 without a sentence of its own is said in Cellucid's words.
  const { changedWhereServed } = await import('../assets/js/formats/io/byte-source.js');
  assert.equal(changedWhereServed('atlas.zarr', null).message,
    'atlas.zarr changed where it is served while it was open (HTTP 409): serve it again, or open it again, to read it as it is now.');
});
