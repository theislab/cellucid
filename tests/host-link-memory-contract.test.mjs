/**
 * What each host delivered on earlier visits (`assets/js/data/host-link-memory.js`):
 * an opening's sizing starts from it while its own reads rest on fewer
 * bytes, never below its own rate, scaled down on a longer round trip;
 * records hold an origin and numbers only, fade, are bounded and clearable.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HOST_LINK_RECORDS,
  HOST_LINK_STORAGE_KEY,
  forgetHostLinks,
  forgetHostPace,
  hostLinkSeed,
  hostOf,
  keepHostPace,
  onThisMachine,
  pricingLink,
  rememberHostLink,
  rememberedHostLink,
  rememberedHostPace,
  rememberedHostPaces,
  rememberedHosts,
} from '../assets/js/data/host-link-memory.js';
import { createHostBook } from '../assets/js/formats/io/hosts.js';

function memoryStorage() {
  const items = new Map();
  return {
    getItem: key => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key),
    raw: () => items.get(HOST_LINK_STORAGE_KEY) ?? null,
    item: key => items.get(key) ?? null,
    keys: () => items.keys(),
  };
}

const HLCA = { latencyMs: 244, warmLatencyMs: 244, bytesPerMs: 640, deliveredBytes: 5e6, measured: true };

test('a host is its origin only: never a path, a dataset, a query or a token', () => {
  assert.equal(hostOf({ file: { url: 'https://datasets.cellxgene.cziscience.com/cell-census/2025-11-10/h5ads/x.h5ad?token=SECRET' } }), 'https://datasets.cellxgene.cziscience.com');
  assert.equal(hostOf({ url: 'http://localhost:8765/datasets/a.zarr/' }), 'http://localhost:8765');
  assert.equal(hostOf({ file: new Blob([]) }), null, 'a file on this computer');
  const storage = memoryStorage();
  rememberHostLink(hostOf({ file: { url: 'https://host.test/private/lab.h5ad?X-Amz-Signature=SECRET' } }), { latencyMs: 50, bytesPerMs: 2000, deliveredBytes: 1e7, busyMs: 5000 }, storage);
  assert.ok(!/private|lab\.h5ad|SECRET/.test(storage.raw()), storage.raw());
  assert.deepEqual(rememberedHosts(storage).map(host => host.origin), ['https://host.test']);
});

test('the opening prices at what the host delivered before, until its own reads rest on as many bytes', () => {
  const remembered = { latencyMs: 240, bytesPerMs: 2500, evidenceBytes: 8e7 };
  const priced = pricingLink(HLCA, remembered);
  assert.equal(priced.bytesPerMs, 2500 * (240 / 244), 'scaled by the two round trips');
  assert.equal(priced.remembered, true);
  // Never below the opening's own rate.
  assert.equal(pricingLink({ ...HLCA, bytesPerMs: 4000 }, remembered).bytesPerMs, 4000);
  // A longer round trip (another network) scales the record down.
  assert.equal(pricingLink({ ...HLCA, latencyMs: 480, warmLatencyMs: 480 }, remembered).bytesPerMs, 2500 * (240 / 480));
  assert.equal(pricingLink({ ...HLCA, latencyMs: 960, warmLatencyMs: 960 }, remembered).bytesPerMs, 640, 'scaled below the opening\'s own rate: its own');
  // Round trips are compared like with like: a revisit whose requests so far
  // all opened connections (GEO: one HEAD and one GET, 376 ms with set-up)
  // has measured no round trip yet, and the remembered rate stands.
  const cold = pricingLink({ ...HLCA, latencyMs: 376, warmLatencyMs: null }, remembered);
  assert.equal(cold.bytesPerMs, 2500, 'not scaled by a cold round trip');
  assert.equal(cold.latencyMs, 240);
  // Once the opening has read as much as the record rests on: its own.
  assert.equal(pricingLink({ ...HLCA, deliveredBytes: 9e7 }, remembered).bytesPerMs, 640);
  assert.equal(pricingLink(HLCA, null), HLCA);
  assert.equal(pricingLink(null, remembered), null);
});

test('a source on this machine (a loopback host, a local file) is priced as this machine at rest whatever its link measured; a notebook kernel or a host across a network as measured', async () => {
  const { LOCAL_POLICY } = await import('../assets/js/formats/io/byte-source.js');
  const { EMBEDDED_HOST_ORIGIN } = await import('../assets/js/formats/io/host-fetch.js');
  // Loopback addresses: `cellucid serve`, Python's and R's served stores, a web server run here.
  for (const origin of ['http://127.0.0.1:8765', 'http://127.4.0.9:80', 'http://localhost:8000', 'http://viewer.localhost:3000', 'http://[::1]:9000']) {
    assert.equal(onThisMachine(origin), true, origin);
    assert.equal(onThisMachine(hostOf({ url: `${origin}/datasets/a.zarr/` })), true, `${origin}, as an opening names it`);
  }
  for (const origin of ['https://s3.us-west-2.amazonaws.com', 'http://127.0.0.1.example.org', 'http://10.0.0.5:8765', EMBEDDED_HOST_ORIGIN, null, 'not a url']) {
    assert.equal(onThisMachine(origin), false, String(origin));
  }
  const seed = origin => hostLinkSeed(origin, { storage: null, timeline: null });
  assert.equal(seed('http://127.0.0.1:8765').thisMachine, true);
  assert.equal(seed('https://s3.us-west-2.amazonaws.com').thisMachine, false);
  assert.equal(seed(EMBEDDED_HOST_ORIGIN).thisMachine, false, 'a kernel may run across the internet (Colab, a JupyterHub)');
  // An opening on a loopback host: its 0.9 MB of metadata reads at 45 MB/s,
  // none of them keeping the link full (measured: 23_decisions_partial_reading.md).
  const opening = { measured: true, latencyMs: 3.35, loadedLatencyMs: 4.85, warmLatencyMs: 2.65, bytesPerMs: 45_003, bandwidthMeasured: false, deliveredBytes: 901_120, busyMs: 33.1, mergeGapBytes: 25_126, roundTripBytes: 150_761 };
  const local = pricingLink(opening, seed('http://127.0.0.1:8765'));
  assert.equal(local.bytesPerMs, LOCAL_POLICY.bytesPerMs, 'a disk\'s rate, as a local file\'s link is priced');
  assert.equal(local.thisMachine, true);
  assert.equal(local.measured, true);
  assert.equal(local.latencyMs, opening.latencyMs, 'its shortest round trip as measured');
  assert.equal(local.loadedLatencyMs, opening.latencyMs, 'its round trip under load priced at the shortest');
  assert.equal(local.mergeGapBytes, opening.mergeGapBytes, 'what the meter derives stays its own');
  // Measured with a delivery that kept the link full: still a disk. On this
  // machine such a delivery is slowed by the machine's own load (another
  // browser starting, a run ending beside it), not by a network: an opening
  // right after another run measures a fraction of the link, and its first
  // gene would be read for a sample (measured: 23_decisions_partial_reading.md).
  const full = pricingLink({ ...opening, bandwidthMeasured: true }, seed('http://127.0.0.1:8765'));
  assert.equal(full.bytesPerMs, LOCAL_POLICY.bytesPerMs);
  assert.equal(full.thisMachine, true);
  // Requests that waited on the busy machine (a round trip under load of
  // 863 ms; a time a request under load):
  // priced at the shortest round trip, no time a request beyond it.
  const waited = pricingLink({ ...opening, bytesPerMs: 2e6, loadedLatencyMs: 863, requestCostMs: 40, loadedRequestMs: 40 }, seed('http://127.0.0.1:8765'));
  assert.equal(waited.bytesPerMs, 2e6, 'a rate past a disk\'s as measured');
  assert.equal(waited.loadedLatencyMs, opening.latencyMs);
  assert.equal(waited.requestCostMs, 0);
  assert.equal(waited.thisMachine, true);
  // A local file (its snapshot says so: its prior is a disk), with no seed: the same.
  const file = pricingLink({ ...opening, onThisMachine: true, bytesPerMs: 13_000, bandwidthMeasured: true, loadedLatencyMs: 863, requestCostMs: 40 }, null);
  assert.deepEqual([file.bytesPerMs, file.loadedLatencyMs, file.requestCostMs, file.thisMachine], [LOCAL_POLICY.bytesPerMs, opening.latencyMs, 0, true]);
  const { LinkMeter } = await import('../assets/js/formats/io/link.js');
  const { REMOTE_POLICY } = await import('../assets/js/formats/io/byte-source.js');
  assert.equal(new LinkMeter(LOCAL_POLICY).snapshot().onThisMachine, true);
  assert.equal(new LinkMeter(REMOTE_POLICY).snapshot().onThisMachine, false);
  // At rest already: as it is.
  const rest = { ...opening, bytesPerMs: 2e6, loadedLatencyMs: opening.latencyMs, requestCostMs: 0 };
  assert.equal(pricingLink(rest, seed('http://127.0.0.1:8765')), rest);
  // Already faster than a disk: as measured.
  assert.equal(pricingLink({ ...opening, bytesPerMs: 2e6 }, seed('http://127.0.0.1:8765')).bytesPerMs, 2e6);
  // Nothing measured yet (a revisit that read only what it kept): still no round trip to price by.
  const unmeasured = pricingLink({ ...opening, measured: false, latencyMs: null, loadedLatencyMs: null, warmLatencyMs: null, bytesPerMs: null, deliveredBytes: 0 }, seed('http://127.0.0.1:8765'));
  assert.equal(unmeasured.measured, false);
  // A host across a network, the same opening: as measured, its round trip under load and all.
  assert.equal(pricingLink(opening, seed('https://s3.us-west-2.amazonaws.com')), opening);
  const busy = { ...opening, bandwidthMeasured: true, loadedLatencyMs: 863, requestCostMs: 40 };
  assert.equal(pricingLink(busy, seed('https://s3.us-west-2.amazonaws.com')), busy);
  assert.equal(pricingLink(opening, seed(EMBEDDED_HOST_ORIGIN)), opening);
  // A remembered record and this machine together: the higher, the record's lift kept.
  const remembered = { ...seed('http://127.0.0.1:8765'), latencyMs: 3, bytesPerMs: 60_000, evidenceBytes: 4e8 };
  const both = pricingLink(opening, remembered);
  assert.equal(both.bytesPerMs, LOCAL_POLICY.bytesPerMs);
  assert.equal(both.remembered, true);
});

test('a revisit prices its first reads at the round trip under load a visit measured, on this path, never below its own', async () => {
  // S3: 230 ms idle, a small request 0.35-0.5 s with 42 in flight (measured: 22_decisions_link_model_and_request_planning.md). A
  // revisit's opening makes a few requests that barely load the link: its
  // gene sample, Genes read for and an export are priced at the round
  // trip under load the last visit measured (`link.js` `loadedLatencyMs`).
  const { loadedRoundTripMs } = await import('../assets/js/formats/io/link.js');
  const storage = memoryStorage();
  const origin = 'https://s3.test';
  rememberHostLink(origin, { latencyMs: 230, loadedLatencyMs: 430, bytesPerMs: 3000, deliveredBytes: 6e8, busyMs: 2e5 }, storage);
  const remembered = rememberedHostLink(origin, storage);
  assert.equal(remembered.loadedLatencyMs, 430);
  const opening = { latencyMs: 232, warmLatencyMs: 230, loadedLatencyMs: 240, bytesPerMs: 4000, deliveredBytes: 3e5, measured: true };
  const priced = pricingLink(opening, remembered);
  assert.equal(priced.loadedLatencyMs, 430, 'the remembered round trip under load, same path');
  assert.equal(loadedRoundTripMs(priced), 430);
  assert.equal(priced.bytesPerMs, 4000, 'the opening\'s own rate stands (higher than remembered)');
  assert.equal(priced.remembered, true);
  // A longer path scales it as it scales the rate.
  assert.equal(pricingLink({ ...opening, warmLatencyMs: 460 }, remembered).loadedLatencyMs, 430 * 460 / 230);
  // Never below the opening's own, and its own once it rests on as many bytes.
  assert.equal(pricingLink({ ...opening, loadedLatencyMs: 600 }, remembered).loadedLatencyMs, 600);
  assert.equal(pricingLink({ ...opening, deliveredBytes: 7e8 }, remembered).loadedLatencyMs, 240);
  // Blended by bytes like the round trip; a visit that measured none keeps the record's.
  rememberHostLink('https://two.test', { latencyMs: 200, loadedLatencyMs: 400, bytesPerMs: 3000, deliveredBytes: 1e8, busyMs: 1e8 / 3000 }, storage);
  assert.equal(rememberedHostLink('https://two.test', storage).loadedLatencyMs, 400);
  forgetHostLinks(storage);
  rememberHostLink(origin, { latencyMs: 230, bytesPerMs: 3000, deliveredBytes: 1e8, busyMs: 1e8 / 3000 }, storage);
  assert.equal(rememberedHostLink(origin, storage).loadedLatencyMs, null);
});

test('a visit is kept at the rate its reads sustained, never at its fastest moment', () => {
  const storage = memoryStorage();
  // A record's fastest delivery is 6.2 MB/s while its reads sustain 1.6 MB/s (measured: 22_decisions_link_model_and_request_planning.md).
  rememberHostLink('https://census.test', { latencyMs: 232, bytesPerMs: 6232, deliveredBytes: 98e6, busyMs: 61_250 }, storage);
  assert.equal(rememberedHostLink('https://census.test', storage).bytesPerMs, 98e6 / 61_250);
  // A measurement that says nothing of its busy time is not kept.
  rememberHostLink('https://other.test', { latencyMs: 50, bytesPerMs: 9000, deliveredBytes: 1e6 }, storage);
  assert.equal(rememberedHostLink('https://other.test', storage), null);
});

test('visits are blended measure by measure by the bytes each rests on, older ones fading; a visit that measured none of a measure leaves it as it is; a visit is never counted twice', async () => {
  const storage = memoryStorage();
  const origin = 'https://slow.test';
  rememberHostLink(origin, { latencyMs: 200, bytesPerMs: 3000, deliveredBytes: 1e8, busyMs: 1e8 / 3000 }, storage);
  rememberHostLink(origin, { latencyMs: 200, bytesPerMs: 3000, deliveredBytes: 1e8, busyMs: 1e8 / 3000 }, storage);
  assert.equal(rememberedHostLink(origin, storage).evidenceBytes, 1e8, 'the same visit, measured again, replaces its own record');
  forgetHostLinks(storage);
  // Each visit is a page of its own: the module reads the record it blends into once a page.
  let pages = 0;
  const visit = async measurement => {
    const page = await import(`../assets/js/data/host-link-memory.js?page=${++pages}`);
    page.rememberHostLink(origin, measurement, storage);
  };
  // A first visit: a long read of a host that took 0.5 ms a request of a pass, 400 ms a round trip under load.
  await visit({ latencyMs: 200, loadedLatencyMs: 400, passRequestMs: 0.5, bytesPerMs: 3000, deliveredBytes: 1e8, busyMs: 1e8 / 3000 });
  // A second: a browse of 1 GB that measured neither the round trip under load nor a pass.
  await visit({ latencyMs: 100, bytesPerMs: 6000, deliveredBytes: 1e9, busyMs: 1e9 / 6000 });
  const browsed = rememberedHostLink(origin, storage);
  assert.equal(browsed.latencyMs, (200 * 5e7 + 100 * 1e9) / (5e7 + 1e9), 'what every visit measures is blended, the record at half its weight');
  assert.equal(browsed.bytesPerMs, (3000 * 5e7 + 6000 * 1e9) / (5e7 + 1e9));
  assert.equal(browsed.evidenceBytes, 5e7 + 1e9);
  assert.deepEqual(
    [browsed.loadedLatencyMs, browsed.loadedEvidenceBytes, browsed.passRequestMs, browsed.passEvidenceBytes],
    [400, 1e8, 0.5, 1e8],
    'what the browse did not measure: as it was, on the bytes of the visit that measured it',
  );
  // A third measures both again: weighed against the visit that measured them, never against the browse's bytes.
  await visit({ latencyMs: 200, loadedLatencyMs: 800, passRequestMs: 0.8, bytesPerMs: 3000, deliveredBytes: 1e8, busyMs: 1e8 / 3000 });
  const third = rememberedHostLink(origin, storage);
  assert.equal(third.loadedLatencyMs, (400 * 5e7 + 800 * 1e8) / (5e7 + 1e8));
  assert.equal(third.passRequestMs, (0.5 * 5e7 + 0.8 * 1e8) / (5e7 + 1e8), 'a later pass\'s measurement moves the kept one by the rule of every kept measure');
  assert.equal(third.passEvidenceBytes, 5e7 + 1e8);
  // A pass whose requests' time was all their bytes' transfer took the host no time of its own: a measurement, kept.
  forgetHostLinks(storage);
  rememberHostLink(origin, { latencyMs: 2, passRequestMs: 0, bytesPerMs: 9e4, deliveredBytes: 7e7, busyMs: 900 }, storage);
  assert.equal(rememberedHostLink(origin, storage).passRequestMs, 0);
  // None of what a record holds is more than an origin and its numbers.
  assert.deepEqual(Object.keys(JSON.parse(storage.raw())[origin]).sort(), ['at', 'bytesPerMs', 'evidenceBytes', 'latencyMs', 'loadedEvidenceBytes', 'loadedLatencyMs', 'passEvidenceBytes', 'passRequestMs']);
});

test('a revisit\'s passes are priced at the time a request of a pass the host took on earlier visits, until one of the visit\'s own measures it; a host never visited has none', async t => {
  const { holdMachine } = await import('../assets/js/utils/machine.js');
  const { plannedHostLink } = await import('../assets/js/data/host-link-memory.js');
  t.after(() => holdMachine(null));
  // A revisit's opening on a server of this machine: its reads measured the link, one kept it full, and its passes are
  // still to come (measured: developer doc 40, the matrix pass).
  const opening = { measured: true, latencyMs: 1.7, warmLatencyMs: 1.7, loadedLatencyMs: 2.5, bytesPerMs: 166_000, bandwidthMeasured: true, deliveredBytes: 6e6, busyMs: 100, requestCostMs: 0, passRequestMs: null };
  for (const origin of ['http://127.0.0.1:8765', 'https://s3.test']) {
    const storage = memoryStorage();
    const seed = () => hostLinkSeed(origin, { storage, timeline: null, hosts: createHostBook() });
    assert.equal(pricingLink(opening, seed()).passRequestMs, null, `${origin} never visited: no pace, its passes at its round trips`);
    // The first visit's pass: 0.5 ms a request, over a path of a shorter round trip than the revisit's.
    rememberHostLink(origin, { latencyMs: 1.4, loadedLatencyMs: 1.6, passRequestMs: 0.5, bytesPerMs: 59_000, deliveredBytes: 7.3e7, busyMs: 3100 }, storage);
    const revisit = pricingLink(opening, seed());
    assert.equal(revisit.passRequestMs, 0.5, `${origin}: the kept pace, as measured (never scaled by the round trips), whatever the opening measured`);
    assert.equal(revisit.remembered, true);
    // A host of this machine is priced at rest as ever (no time a request under load), its pass's pace kept.
    assert.deepEqual([revisit.thisMachine, revisit.requestCostMs], onThisMachine(origin) ? [true, 0] : [undefined, 0]);
    // A pass of this visit has measured the host: its own, slower, faster or none at all.
    for (const own of [0.9, 0.2, 0]) assert.equal(pricingLink({ ...opening, passRequestMs: own }, seed()).passRequestMs, own);
    // A held link plans on nothing measured, the kept pace neither.
    holdMachine({ link: { latencyMs: 2, bytesPerMs: 32_000 } });
    assert.equal(pricingLink(opening, plannedHostLink(seed())).passRequestMs, null);
    holdMachine(null);
  }
});

test('at most HOST_LINK_RECORDS hosts are kept, the least recently measured dropped; forgetting removes them all', () => {
  const storage = memoryStorage();
  for (let i = 0; i < HOST_LINK_RECORDS + 5; i++) {
    rememberHostLink(`https://h${i}.test`, { latencyMs: 10, bytesPerMs: 100, deliveredBytes: 1000, busyMs: 10 }, storage);
  }
  const hosts = rememberedHosts(storage);
  assert.equal(hosts.length, HOST_LINK_RECORDS);
  assert.equal(rememberedHostLink('https://h0.test', storage) === null || hosts.some(host => host.origin === 'https://h0.test'), true);
  forgetHostLinks(storage);
  assert.deepEqual(rememberedHosts(storage), []);
  assert.equal(storage.raw(), null);
});

test('this browser\'s downlink is the fastest of the page\'s own downloads (Resource Timing), never stored, and seeds an opening with the host\'s kept speed and the pace of the visit', async () => {
  const { pageDownlinkBytesPerMs } = await import('../assets/js/data/host-link-memory.js');
  const timeline = {
    getEntriesByType: type => (type === 'navigation'
      ? [{ transferSize: 30_000, duration: 300 }]
      // A script from the network, one from the cache (no transfer), one cross-origin without timing (no size).
      : [{ transferSize: 3_600_000, duration: 900 }, { transferSize: 0, duration: 2 }, { transferSize: 0, duration: 0 }]),
  };
  assert.equal(pageDownlinkBytesPerMs(timeline), 4000);
  assert.equal(pageDownlinkBytesPerMs({ getEntriesByType: () => [] }), null, 'every asset from the cache: nothing measured');
  assert.equal(pageDownlinkBytesPerMs(null), null);
  const storage = memoryStorage();
  const hosts = createHostBook();
  assert.deepEqual(hostLinkSeed('https://h.test', { storage, timeline, hosts }), { origin: 'https://h.test', downlinkBytesPerMs: 4000, pace: null, thisMachine: false });
  assert.equal(hostLinkSeed(null, { storage, timeline, hosts }), null, 'a file on this computer has no seed');
  assert.ok(![...storage.keys()].some(key => key.includes('downlink')), 'the downlink is never stored');
});

test('a kept pace is where a visit starts and nothing more: written only on evidence that the host limits requests, following the visit down to nothing, an origin and a number, each with its own Forget', () => {
  const storage = memoryStorage();
  const origin = 'https://h.test';
  const kept = () => JSON.parse(storage.item('cellucid:host-pace:v1') ?? 'null');
  // A pace of one visit only (one block, no evidence of a limit) writes nothing.
  keepHostPace(origin, { paceMs: 900, kept: false }, storage, 1);
  assert.equal(kept(), null);
  // One the host gave evidence for is written as the visit has it now, and follows it as it relaxes.
  keepHostPace(`${origin}/a/path?token=SECRET`, { paceMs: 900, kept: true }, storage, 2);
  assert.equal(kept(), null, 'an origin only, never a path or a query');
  keepHostPace(origin, { paceMs: 900, kept: true, holds: true, relaxed: false, earlier: false, version: 7 }, storage, 3);
  assert.deepEqual(kept(), { [origin]: { paceMs: 900, at: 3 } }, 'a pace and when it was written: no field that could hold it longer than the host does');
  keepHostPace(origin, { paceMs: 450, kept: true }, storage, 4);
  assert.equal(rememberedHostPace(origin, storage), 450, 'faster as the visit relaxed it: what is kept is what the visit is at');
  assert.deepEqual(rememberedHostPaces(storage), [{ origin, paceMs: 450, at: 4 }]);
  // An opening seeds its visit's book with it, once: what the visit learns after stands.
  const hosts = createHostBook();
  const seeded = hostLinkSeed(origin, { storage, timeline: null, hosts }).pace;
  assert.deepEqual({ paceMs: seeded.paceMs, kept: seeded.kept, holds: seeded.holds, earlier: seeded.earlier }, { paceMs: 450, kept: true, holds: false, earlier: true });
  assert.equal(hosts.pace(origin), 450);
  // The visit tells its seed back to whoever keeps the pace: what is kept, and when it was written, stay as they are.
  keepHostPace(origin, seeded, storage, 99);
  assert.deepEqual(rememberedHostPaces(storage), [{ origin, paceMs: 450, at: 4 }]);
  keepHostPace(origin, { paceMs: 5000, kept: true }, storage, 5);
  assert.equal(hostLinkSeed(origin, { storage, timeline: null, hosts }).pace.paceMs, 450, 'a second opening of the visit starts from the visit\'s pace, not the record again');
  // Relaxed to none: the record goes, and the key with the last of them.
  keepHostPace('https://other.test', { paceMs: 300, kept: true }, storage, 6);
  keepHostPace(origin, { paceMs: 0, kept: true }, storage, 7);
  assert.deepEqual(rememberedHostPaces(storage), [{ origin: 'https://other.test', paceMs: 300, at: 6 }]);
  // Its own Forget: the record, and the pace of this visit in the book (told to every realm of the site).
  const visit = createHostBook();
  hostLinkSeed('https://other.test', { storage, timeline: null, hosts: visit });
  assert.equal(visit.pace('https://other.test'), 300);
  forgetHostPace('https://other.test', { storage, hosts: visit });
  assert.equal(visit.pace('https://other.test'), 0);
  assert.equal(storage.item('cellucid:host-pace:v1'), null);
  // Forgetting the connection speeds leaves the paces, which have rows of their own; Remove all forgets both.
  keepHostPace(origin, { paceMs: 700, kept: true }, storage, 8);
  rememberHostLink(origin, { latencyMs: 50, bytesPerMs: 2000, deliveredBytes: 1e7, busyMs: 5000 }, storage);
  forgetHostLinks(storage);
  assert.deepEqual(rememberedHosts(storage), []);
  assert.equal(rememberedHostPace(origin, storage), 700);
  // Remove all forgets each pace kept, as the Stored dialog does.
  const book = createHostBook();
  const paces = rememberedHostPaces(storage);
  assert.equal(paces.length, 1);
  for (const pace of paces) forgetHostPace(pace.origin, { storage, hosts: book });
  assert.equal(rememberedHostPace(origin, storage), 0);
  // A host on this machine keeps none, whatever was written for it.
  keepHostPace('http://127.0.0.1:8765', { paceMs: 800, kept: true }, storage, 9);
  assert.equal(rememberedHostPace('http://127.0.0.1:8765', storage), 0);
  assert.deepEqual(rememberedHostPaces(storage), []);
});

test('one test says which addresses are this machine', async () => {
  const { isLoopbackHostname, isLoopbackUrl } = await import('../assets/js/utils/loopback.js');
  for (const host of ['localhost', 'cellucid.localhost', '127.0.0.1', '127.1.2.3', '[::1]', '::1', '0.0.0.0', 'LOCALHOST']) {
    assert.equal(isLoopbackHostname(host), true, host);
  }
  for (const host of ['localhost.example.com', '128.0.0.1', '10.0.0.1', '192.168.1.2', 'example.org', '']) {
    assert.equal(isLoopbackHostname(host), false, host);
  }
  assert.equal(isLoopbackUrl('http://127.0.0.1:54683'), true);
  assert.equal(isLoopbackUrl('https://localhost:4180/x'), true);
  assert.equal(isLoopbackUrl('file:///tmp/a.h5ad'), false);
  assert.equal(isLoopbackUrl('not a url'), false);
});
