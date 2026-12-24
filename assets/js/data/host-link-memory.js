/**
 * What each host delivered on earlier visits, kept in this browser: the
 * round trip and the rate its link was measured at, by origin, so that an
 * opening's sizing starts from what the host really delivered, not from
 * the few small requests of the opening itself.
 *
 * **Why.** An opening measures its link on the requests that open the file
 * (its structure: small reads, mostly a round trip each), so its rate is a
 * lower bound of the host's. Sized from that lower bound, the gene-time
 * auto-fit (`anndata/subsample-plan.js` `geneTimeFit`) would open several
 * times fewer cells than the link reads within its target (measured:
 * 22_decisions_link_model_and_request_planning.md).
 *
 * **What is kept.** For each origin (`hostOf`: a remote source's scheme,
 * host and port; nothing for a file on this computer), the round trip and
 * the rate the reads sustained (bytes delivered over the time any request
 * was in flight: `formats/io/link.js` `deliveredBytes`, `busyMs`; never the
 * fastest moment, which overstates what a long read gets), which every
 * visit measures, and two measures a visit may not make: the round trip
 * under load (`formats/io/link.js` `loadedLatencyMs`: what a read's time is
 * priced at: a host answers a small request far more slowly with many in
 * flight than idle) and the time a request of a pass took the host
 * (`passRequestMs`: what a matrix pass's requests are priced at, measured
 * only once a pass kept the background concurrency under way). Each
 * measure is kept with the bytes of the visits that measured it
 * (`evidenceBytes` for the round trip and the rate, `loadedEvidenceBytes`,
 * `passEvidenceBytes`). A visit's measures are blended into the record's by
 * one rule (`blendedMeasure`): each weighed by the bytes it rests on, the
 * kept one at half its weight, so older visits fade and a visit of a few
 * requests barely moves a record of a long read; a visit that measured
 * none of a measure leaves it, and its weight, as they are (its bytes say
 * nothing of it, and counted they would hold the kept value against the
 * next visit that measures it; nor does it fade it, having nothing to
 * weigh it against). A convenience across visits in
 * `localStorage` (never required): an origin (scheme, host and port: never
 * a path, a dataset, a query or a token) and eight numbers (the round trip,
 * the rate and the bytes they rest on, the round trip under load and the
 * time a request of a pass with the bytes each rests on, when it was last
 * measured). At most `HOST_LINK_RECORDS` hosts are kept, the least recently
 * measured dropped first; `forgetHostLinks` removes them all (the Session
 * panel's Stored dialog).
 *
 * **A host's pace** (`formats/io/hosts.js`: the time between two requests
 * a host that blocked this network is sent at) is kept here too, per
 * origin, only when the host gave evidence that it limits requests (its
 * block came back after the pace relaxed, or it states a limit), and only
 * as a starting point: an opening seeds the visit with it (`visitPace`),
 * the visit halves it as the host keeps answering, and what is kept
 * follows every change (`keepHostPace`, which the page wires to the book's
 * `watchPace`), down to nothing once it relaxed to none. Each kept pace is
 * listed with its own Forget (`rememberedHostPaces`, `forgetHostPace`: the
 * Stored dialog, the opening's progress and the Dataset box, where it
 * acts).
 *
 * **How it prices** (`pricingLink`): the opening's own measurement, unless
 * it rests on fewer bytes than the record and has not yet measured its
 * bandwidth with a delivery that kept the link full (`formats/io/link.js`
 * `bandwidthMeasured`: before that its rate is only a lower bound); then the record's rate, scaled
 * down by how much longer the opening's round trip is than the record's
 * (a window-limited transfer delivers about its window per round trip: a
 * longer path, another network, delivers less), and never below the
 * opening's own rate; and the record's round trip under load, scaled the
 * same way and never below the opening's own (an opening's few requests
 * barely load a link). So a record can raise the rate only on the same path
 * and only until the opening has read as much as the record rests on; a
 * record from a faster network is scaled down by its shorter round trip.
 * A record only seeds the first guess: a path with the same round trip
 * whose bandwidth fell since (a congested link, a slow day) is priced at the
 * record's rate only until the visit's first reads that fill the link
 * measure it (a few requests: the link's window, `RECENT_REQUESTS`), and
 * from then on as the link is now, slower or faster than remembered.
 * The time a request of a pass took the host on earlier visits prices the
 * visit's passes until one of its own measures it (`rememberedPassPace`),
 * whatever else the visit measured: the opening's reads cannot measure it
 * (`formats/io/link.js` `passRequestMs`), so a revisit's first pass is
 * priced at the host's pace, where a host never visited has none and its
 * first pass is priced at its round trips (measured: developer doc 40, the matrix pass).
 * It is kept as measured, never scaled by the round trips: it is a floor
 * of what a request of a pass costs, and binds only where the host's own
 * pace is slower than its round trips over the requests under way (a
 * server answering one request at a time), which a shorter round trip
 * does not change; where the round trips bind they price the pass.
 *
 * **A host on this machine** (`onThisMachine`: a loopback address --
 * `cellucid serve`, Python's and R's served stores, a web server run here)
 * delivers bytes that never cross a network, from this machine's disk or
 * memory, and so does a local file (its link's prior is a disk:
 * `formats/io/link.js` `snapshot().onThisMachine`). Either is priced as
 * this machine at rest, whatever its reads measured (`thisMachinePricing`):
 * at no less than a disk's rate (`LOCAL_POLICY`), at its shortest round
 * trip (never its round trip under load) and at no time a request beyond
 * it. What its reads measure past that is this machine's own load, not a
 * network: its opening's small reads, each mostly its fixed cost, measure
 * a fraction of the disk's rate; a read slowed by the machine's work (another
 * browser starting or ending beside it) counts as one that kept the link
 * full (`bandwidthMeasured`) at a rate far below it; and requests waiting on
 * it measure a round trip under load far above the usual. Priced at any of
 * these, genes would be read for only a sample of a file whose every cell
 * reads within the gene time (measured:
 * 22_decisions_link_model_and_request_planning.md). What a pass's requests
 * took the host (`formats/io/link.js` `passRequestMs`, measured over the
 * requests of background work alone) stays as measured: it is the host's own
 * pace for such work (a server answering one request at a time, the reader
 * thread taking each answer in), not a moment of the machine, and it holds
 * from a pass's first block to its last (measured: developer doc 40, the matrix pass).
 * A tunnel to a remote server (`ssh -L`) is a loopback
 * address too and is priced so: its first gene is read for every open cell
 * unless that is past the gene time even at a disk's rate. The time said for
 * reading genes for more cells is the tunnel's own, once measured
 * (`reader/gene-sample.js` `geneSampleCost`). A notebook kernel's host (the widget's,
 * `host-fetch.js` `EMBEDDED_HOST_ORIGIN`) is not one: the kernel may run
 * across the internet (Colab, a JupyterHub), and is priced as measured.
 *
 * @module data/host-link-memory
 */

import { isLoopbackUrl } from '../utils/loopback.js';
import { LOCAL_POLICY } from '../formats/io/byte-source.js';
import { realmHosts } from '../formats/io/hosts.js';
import { isHeld } from '../utils/machine.js';
import { webStorage } from '../utils/web-storage.js';
import { formatDuration } from '../utils/format-units.js';

/** Where the records are kept. */
export const HOST_LINK_STORAGE_KEY = 'cellucid:host-link:v1';

/**
 * Where each host's pace is kept (`formats/io/hosts.js` `paceMs`: the time
 * between two requests a host that limits them is sent at), by origin:
 * `{paceMs, at}` -- the pace the last visit ended at, and when it was
 * written. Nothing else: a record says where a visit starts, and nothing in
 * it can hold a pace longer than the host's own answers do.
 */
const HOST_PACE_STORAGE_KEY = 'cellucid:host-pace:v1';

/** The weight an earlier record keeps when a visit is blended in (each visit's bytes count fully; older ones fade). */
const FADE = 0.5;

/**
 * The hosts kept, at most: the ones a person opens data from (a few:
 * CELLxGENE, a lab server, a notebook) with room to spare, so the record
 * of hosts visited stays short. The least recently measured go first.
 */
export const HOST_LINK_RECORDS = 32;

/**
 * The origin a source is read from, or null for a file on this computer: a
 * remote file's, a folder on a web host's, the first file of remote files
 * of one dataset.
 *
 * @param {Object|null} source
 * @returns {string|null}
 */
export function hostOf(source) {
  const url = source?.files instanceof Map
    ? source.files.values().next().value?.url
    : source?.file?.url ?? source?.url;
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Whether `origin` (`hostOf`) is a host on this machine: a loopback address
 * (`localhost` and its subdomains, `127.0.0.0/8`, `[::1]`). Its bytes never
 * cross a network (module doc).
 *
 * @param {string|null} origin
 * @returns {boolean}
 */
export function onThisMachine(origin) {
  return typeof origin === 'string' && isLoopbackUrl(origin);
}

/** `value` as a record keeps it: a finite number above 0 (`orZero`: or 0), else null (not measured). */
function keptNumber(value, orZero = false) {
  return Number.isFinite(value) && (value > 0 || (orZero && value === 0)) ? value : null;
}

/**
 * A record as stored, when it is one: `{latencyMs, bytesPerMs,
 * evidenceBytes, loadedLatencyMs, loadedEvidenceBytes, passRequestMs,
 * passEvidenceBytes, at}` (module doc). `loadedLatencyMs` and
 * `passRequestMs` are null, and the bytes they rest on 0, where no visit
 * measured them; a time a request of a pass may be 0 (its requests' time
 * was all their bytes' transfer).
 */
function recordOf(value) {
  if (value === null || typeof value !== 'object') return null;
  const latencyMs = keptNumber(value.latencyMs);
  const bytesPerMs = keptNumber(value.bytesPerMs);
  const evidenceBytes = keptNumber(value.evidenceBytes);
  if (latencyMs === null || bytesPerMs === null || evidenceBytes === null) return null;
  const at = Number.isFinite(value.at) ? value.at : 0;
  const loadedEvidenceBytes = keptNumber(value.loadedEvidenceBytes);
  const loaded = loadedEvidenceBytes === null ? null : keptNumber(value.loadedLatencyMs);
  const passEvidenceBytes = keptNumber(value.passEvidenceBytes);
  const passRequestMs = passEvidenceBytes === null ? null : keptNumber(value.passRequestMs, true);
  return {
    latencyMs, bytesPerMs, evidenceBytes,
    loadedLatencyMs: loaded === null ? null : Math.max(loaded, latencyMs),
    loadedEvidenceBytes: loaded === null ? 0 : loadedEvidenceBytes,
    passRequestMs,
    passEvidenceBytes: passRequestMs === null ? 0 : passEvidenceBytes,
    at,
  };
}

/**
 * A measure of a visit blended into the record's: the one rule every kept
 * measure follows (module doc). `kept` rests on `keptBytes`, `visit` on
 * `visitBytes`; each is weighed by its bytes, the kept one at `FADE` of its
 * weight. A side that measured none (null) leaves the other as it is, with
 * the bytes it rests on: there is nothing to weigh it against.
 *
 * @param {number|null} kept
 * @param {number} keptBytes
 * @param {number|null} visit
 * @param {number} visitBytes
 * @returns {{value: number|null, bytes: number}}
 */
function blendedMeasure(kept, keptBytes, visit, visitBytes) {
  if (visit === null) return { value: kept, bytes: kept === null ? 0 : keptBytes };
  if (kept === null) return { value: visit, bytes: visitBytes };
  const before = keptBytes * FADE;
  return { value: (kept * before + visit * visitBytes) / (before + visitBytes), bytes: before + visitBytes };
}

/** Only well-formed records of origins (`scheme://host[:port]`), the most recently measured `HOST_LINK_RECORDS`. */
function bounded(all) {
  const kept = Object.entries(all)
    .filter(([origin, value]) => /^https?:\/\/[^/?#\s]+$/.test(origin) && recordOf(value) !== null)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, HOST_LINK_RECORDS);
  return Object.fromEntries(kept);
}

function readAll(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(HOST_LINK_STORAGE_KEY) ?? 'null');
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The page's storage, when it has one it may use. */
function pageStorage() {
  return webStorage('localStorage');
}

/**
 * What `origin` delivered on earlier visits, or null when nothing is kept.
 *
 * @param {string|null} origin
 * @param {Storage|null} [storage]
 * @returns {{latencyMs: number, bytesPerMs: number, evidenceBytes: number, loadedLatencyMs: number|null, loadedEvidenceBytes: number,
 *   passRequestMs: number|null, passEvidenceBytes: number, at: number}|null}
 */
export function rememberedHostLink(origin, storage = pageStorage()) {
  if (typeof origin !== 'string') return null;
  return recordOf(readAll(storage)[origin]);
}

/**
 * This browser's own downlink, as far as the page's own downloads show it:
 * the fastest of the page's resources fetched over the network (its
 * document, scripts, styles and modules; the browser's Resource Timing,
 * `transferSize` over the whole fetch, round trip included: a lower bound
 * of each), in bytes a millisecond, or null when none was (every asset
 * from the browser's cache, a context with no timeline). A host across the
 * internet delivers at most about this to many requests at once, and on a
 * first visit to it the opening's own small reads measure far less (measured:
 * 22_decisions_link_model_and_request_planning.md): what a `blocks` order's
 * rung is sized at until the link is measured (`subsample-plan.js` `blockRung`). Never stored.
 *
 * @param {{getEntriesByType?: (type: string) => Array<{transferSize?: number, duration?: number}>}|null} [timeline]
 * @returns {number|null}
 */
export function pageDownlinkBytesPerMs(timeline = globalThis.performance ?? null) {
  if (typeof timeline?.getEntriesByType !== 'function') return null;
  let best = 0;
  for (const type of ['navigation', 'resource']) {
    let entries;
    try {
      entries = timeline.getEntriesByType(type);
    } catch {
      continue;
    }
    for (const entry of entries ?? []) {
      const bytes = entry?.transferSize;
      const ms = entry?.duration;
      if (bytes > 0 && ms > 0 && Number.isFinite(bytes / ms)) best = Math.max(best, bytes / ms);
    }
  }
  return best > 0 ? best : null;
}

/**
 * What an opening of a file at `origin` is sized from before its own reads
 * measure the link (sent to the reader with the opening): what the host
 * delivered on earlier visits (`rememberedHostLink`, its fields; none when
 * nothing is kept), this browser's downlink (`downlinkBytesPerMs`,
 * `pageDownlinkBytesPerMs`), the pace its requests are spaced at in this
 * visit (`pace`, `visitPace`; null when the visit knows none), and whether
 * the host is on this machine (`thisMachine`, `onThisMachine`). Null for a
 * file on this computer.
 *
 * @param {string|null} origin
 * @param {{storage?: Storage|null, timeline?: Object|null, hosts?: ReturnType<import('../formats/io/hosts.js').createHostBook>}} [where] -
 *   `hosts`: this realm's book of hosts (the page's), which a kept pace seeds
 * @returns {Object|null}
 */
export function hostLinkSeed(origin, { storage = pageStorage(), timeline = globalThis.performance ?? null, hosts = realmHosts } = {}) {
  if (typeof origin !== 'string') return null;
  return {
    ...rememberedHostLink(origin, storage),
    origin,
    downlinkBytesPerMs: pageDownlinkBytesPerMs(timeline),
    pace: visitPace(origin, storage, hosts),
    thisMachine: onThisMachine(origin),
  };
}

/**
 * The seed the reader plans with (`AnnDataReader`): `seed` (`hostLinkSeed`)
 * as it is, or, while the machine's link is held (`utils/machine.js`
 * `link`), only where the host is (`thisMachine`, which is no measurement):
 * what earlier visits measured of it and what the page's own downloads
 * measured of this browser's downlink are measurements of the link too, and
 * a held link is planned on as held.
 *
 * @param {Object|null} seed
 * @returns {Object|null}
 */
export function plannedHostLink(seed) {
  if (seed === null || seed === undefined || !isHeld('link')) return seed ?? null;
  return { origin: seed.origin, thisMachine: seed.thisMachine === true };
}

function readPaces(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(HOST_PACE_STORAGE_KEY) ?? 'null');
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The records of `all` that are a pace of a host that may have one, as `[origin, {paceMs, at}]`, the most recently written first. */
function pacesOf(all) {
  return Object.entries(all)
    // A host on this machine never keeps a pace (`rememberedHostPace`).
    .filter(([key, value]) => /^https?:\/\/[^/?#\s]+$/.test(key) && !onThisMachine(key) && value?.paceMs > 0 && Number.isFinite(value.paceMs))
    .map(([key, value]) => /** @type {[string, {paceMs: number, at: number}]} */ ([key, { paceMs: value.paceMs, at: Number.isFinite(value.at) ? value.at : 0 }]))
    .sort((a, b) => b[1].at - a[1].at);
}

/** Keep `all` (origin -> record), the most recently written `HOST_LINK_RECORDS`; no key when none is left. Never throws. */
function writePaces(all, storage) {
  const kept = pacesOf(all).slice(0, HOST_LINK_RECORDS);
  try {
    if (kept.length === 0) storage.removeItem(HOST_PACE_STORAGE_KEY);
    else storage.setItem(HOST_PACE_STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage refused: the pace is learned again on the next block.
  }
}

/**
 * The pace an opening of a file at `origin` starts from (`hostLinkSeed`):
 * the pace of this visit as `hosts` (the page's book) knows it, which the
 * pace an earlier visit kept starts when the visit knows none yet. Null
 * when the visit knows nothing of the host's pace.
 */
function visitPace(origin, storage, hosts) {
  const keptMs = rememberedHostPace(origin, storage);
  // Taken only by a book that knows nothing of the host's pace yet: what this visit learnt stands.
  if (keptMs > 0) hosts.seedPace(origin, { paceMs: keptMs, kept: true, earlier: true });
  return hosts.paceState(origin);
}

/**
 * The time between two requests `origin` was last kept at
 * (`keepHostPace`), in milliseconds; 0 when none is kept.
 *
 * @param {string|null} origin
 * @param {Storage|null} [storage]
 * @returns {number}
 */
export function rememberedHostPace(origin, storage = pageStorage()) {
  // A host on this machine blocks no network: silence from it is a server restarting or down.
  if (typeof origin !== 'string' || onThisMachine(origin)) return 0;
  const paceMs = readPaces(storage)[origin]?.paceMs;
  return paceMs > 0 && Number.isFinite(paceMs) ? paceMs : 0;
}

/**
 * Every pace kept, the most recently written first: what the Stored dialog
 * lists, a row each.
 *
 * @param {Storage|null} [storage]
 * @returns {Array<{origin: string, paceMs: number, at: number}>}
 */
export function rememberedHostPaces(storage = pageStorage()) {
  return pacesOf(readPaces(storage)).slice(0, HOST_LINK_RECORDS).map(([origin, { paceMs, at }]) => ({ origin, paceMs, at }));
}

/**
 * Follow a change of `origin`'s pace in this visit (`hosts.js` `watchPace`:
 * `state` as the book tells it). A pace the host gave evidence for
 * (`state.kept`) is written as it is now, and its record goes once it
 * relaxed to none; a pace of this visit only writes nothing; a person's
 * Forget (`state.forgotten`) removes the record. Never throws.
 *
 * @param {string|null} origin
 * @param {{paceMs: number, kept?: boolean, forgotten?: boolean}} state
 * @param {Storage|null} [storage]
 * @param {number} [now]
 */
export function keepHostPace(origin, state, storage = pageStorage(), now = Date.now()) {
  if (typeof origin !== 'string' || !/^https?:\/\/[^/?#\s]+$/.test(origin) || storage === null) return;
  if (state?.kept !== true && state?.forgotten !== true) return;
  const paceMs = state.forgotten === true ? 0 : state.paceMs;
  if (!(paceMs >= 0) || !Number.isFinite(paceMs)) return;
  const all = readPaces(storage);
  // The pace as it is kept already (a visit seeded with it tells it back): its record says when it was written.
  if (paceMs > 0 && all[origin]?.paceMs === paceMs) return;
  if (paceMs > 0) all[origin] = { paceMs, at: now };
  else if (origin in all) delete all[origin];
  else return;
  writePaces(all, storage);
}

/**
 * A pace in words, for where it acts (the opening's progress, the Dataset
 * box) and where it is kept (the Stored dialog): `line` names the host
 * ("Requests to zenodo.org are spaced 1.2 s apart"), `short` is the same
 * where the host is said beside it, `why` what a person may want to know
 * before pressing Forget.
 *
 * @param {string} origin
 * @param {number} paceMs
 * @returns {{host: string, apart: string, line: string, short: string, why: string}}
 */
export function describeHostPace(origin, paceMs) {
  let host = origin;
  try {
    host = new URL(origin).host;
  } catch {
    // Named as it was given.
  }
  const apart = `${formatDuration(paceMs)} apart`;
  return {
    host,
    apart,
    line: `Requests to ${host} are spaced ${apart}`,
    short: `Requests spaced ${apart}`,
    why: `${host} stopped answering this site for a while, so requests to it are spaced apart. `
      + 'The spacing halves as it keeps answering; Forget sends them unspaced again.',
  };
}

/**
 * The pace the requests to the host of `url` are spaced at now, with its
 * words (`describeHostPace`), or null while there is none: what the
 * opening's progress and the Dataset box show.
 *
 * @param {string|null} url - A URL of the host, or its origin
 * @param {ReturnType<import('../formats/io/hosts.js').createHostBook>} [hosts]
 * @returns {{origin: string, paceMs: number, host: string, apart: string, line: string, short: string, why: string}|null}
 */
export function hostPaceNow(url, hosts = realmHosts) {
  if (typeof url !== 'string') return null;
  const paceMs = hosts.pace(url);
  if (!(paceMs > 0)) return null;
  const origin = new URL(url).origin;
  return { origin, paceMs, ...describeHostPace(origin, paceMs) };
}

/**
 * Forget the pace of `origin`: the record kept, and the pace of this visit
 * in every realm of this site (`hosts.js` `forgetPace`), so its requests
 * go out unspaced again at once. A person's Forget. Never throws.
 *
 * @param {string} origin
 * @param {{storage?: Storage|null, hosts?: ReturnType<import('../formats/io/hosts.js').createHostBook>}} [where]
 */
export function forgetHostPace(origin, { storage = pageStorage(), hosts = realmHosts } = {}) {
  // The book tells whoever keeps the pace (`keepHostPace`); the record goes here too, for a book nobody watches.
  hosts.forgetPace(origin);
  keepHostPace(origin, { paceMs: 0, forgotten: true }, storage);
}

/** Each origin's record as it was when this page first read it: what this visit's measurements are blended into. */
const baselines = new Map();

/**
 * Keep what `origin` delivered in this visit (`measurement`, a link
 * measurement: `latencyMs`, `loadedLatencyMs`, `passRequestMs`,
 * `deliveredBytes`, `busyMs`; `anndata-reader-worker.js`
 * `linkMeasurementOf`), blended into the record as it was when the page
 * first read it, measure by measure (`blendedMeasure`): called again as
 * the measurement grows, the record follows it without counting the visit
 * twice. Never throws.
 *
 * @param {string|null} origin
 * @param {{latencyMs?: number|null, loadedLatencyMs?: number|null, passRequestMs?: number|null, deliveredBytes?: number|null,
 *   busyMs?: number|null}|null} measurement
 * @param {Storage|null} [storage]
 */
export function rememberHostLink(origin, measurement, storage = pageStorage()) {
  if (typeof origin !== 'string' || storage === null) return;
  // The rate the visit's reads sustained (bytes over the time any request
  // was in flight), not the link's best moment (`bytesPerMs`, the fastest
  // delivery seen): what the next opening's reads can count on. Sized from
  // the fastest, a later opening's first gene would take several times its
  // target (measured: 22_decisions_link_model_and_request_planning.md).
  const sustained = measurement?.busyMs > 0 && measurement?.deliveredBytes > 0 ? measurement.deliveredBytes / measurement.busyMs : null;
  const bytes = measurement?.deliveredBytes;
  const visit = recordOf({
    latencyMs: measurement?.latencyMs, bytesPerMs: sustained, evidenceBytes: bytes,
    loadedLatencyMs: measurement?.loadedLatencyMs, loadedEvidenceBytes: bytes,
    passRequestMs: measurement?.passRequestMs, passEvidenceBytes: bytes,
    at: Date.now(),
  });
  if (visit === null) return;
  const all = readAll(storage);
  if (!baselines.has(origin)) baselines.set(origin, recordOf(all[origin]));
  const before = baselines.get(origin);
  let record = visit;
  if (before !== null) {
    const latency = blendedMeasure(before.latencyMs, before.evidenceBytes, visit.latencyMs, visit.evidenceBytes);
    const rate = blendedMeasure(before.bytesPerMs, before.evidenceBytes, visit.bytesPerMs, visit.evidenceBytes);
    const loaded = blendedMeasure(before.loadedLatencyMs, before.loadedEvidenceBytes, visit.loadedLatencyMs, visit.loadedEvidenceBytes);
    const pass = blendedMeasure(before.passRequestMs, before.passEvidenceBytes, visit.passRequestMs, visit.passEvidenceBytes);
    record = {
      latencyMs: latency.value, bytesPerMs: rate.value, evidenceBytes: latency.bytes,
      loadedLatencyMs: loaded.value, loadedEvidenceBytes: loaded.bytes,
      passRequestMs: pass.value, passEvidenceBytes: pass.bytes,
      at: visit.at,
    };
  }
  all[origin] = record;
  try {
    storage.setItem(HOST_LINK_STORAGE_KEY, JSON.stringify(bounded(all)));
  } catch {
    // Storage refused (full, or a private window): sizing measures afresh.
  }
}

/**
 * The hosts whose speed is kept, most recently measured first: what the
 * Session panel's Stored dialog lists.
 *
 * @param {Storage|null} [storage]
 * @returns {Array<{origin: string, latencyMs: number, bytesPerMs: number, at: number}>}
 */
export function rememberedHosts(storage = pageStorage()) {
  return Object.entries(bounded(readAll(storage)))
    .map(([origin, value]) => {
      const { latencyMs, bytesPerMs, at } = recordOf(value);
      return { origin, latencyMs, bytesPerMs, at };
    });
}

/**
 * Forget every host's kept speed (the Session panel's Stored dialog): the
 * next opening of each sizes from its own measurement. Never throws.
 *
 * @param {Storage|null} [storage]
 */
export function forgetHostLinks(storage = pageStorage()) {
  baselines.clear();
  try {
    storage?.removeItem(HOST_LINK_STORAGE_KEY);
  } catch {
    // Storage refused: nothing to remove.
  }
}

/**
 * The link an opening's sizing prices reads at: `fresh` (a `LinkMeter`
 * snapshot) as measured, or, while it rests on fewer bytes than the
 * record `seed` carries (`hostLinkSeed`: `rememberedHostLink`'s fields), the
 * remembered rate scaled by the two round trips and never below the fresh
 * rate, and the remembered round trip under load likewise, never below the
 * fresh one (module doc); and, while the visit has measured no time a
 * request of a pass (`passRequestMs` null), the one the record keeps
 * (`rememberedPassPace`). `remembered`: true when the record raised any.
 * A source on this machine -- a host (`seed.thisMachine`) or a local file
 * (`fresh.onThisMachine`, `LinkMeter.snapshot`) -- is priced as this
 * machine at rest, whatever its link measured (`thisMachinePricing`;
 * `thisMachine`: true when that changed a price). Only the primitives
 * (`latencyMs`, `bytesPerMs`, `loadedLatencyMs`, `requestCostMs`,
 * `passRequestMs`) are lifted: what a `LinkMeter` derives from them
 * (`mergeGapBytes`, `roundTripBytes`, `maxRequestBytes`) stays the fresh
 * link's.
 *
 * @param {Object|null} fresh
 * @param {{latencyMs?: number, bytesPerMs?: number, evidenceBytes?: number, passRequestMs?: number|null, passEvidenceBytes?: number,
 *   thisMachine?: boolean}|null} seed
 * @returns {Object|null}
 */
export function pricingLink(fresh, seed) {
  if (fresh === null || fresh === undefined) return null;
  const record = recordOf(seed);
  const lifted = rememberedPassPace(rememberedPricing(fresh, record), record);
  return seed?.thisMachine === true || fresh.onThisMachine === true ? thisMachinePricing(lifted) : lifted;
}

/**
 * `link` with the time a request of a pass the host took on earlier visits
 * (`record.passRequestMs`) where this visit has measured none: what its
 * passes are priced at until one of them measures the host again
 * (`reader/matrix-pass.js` `passLinkOf`). Kept as measured (module doc).
 */
function rememberedPassPace(link, record) {
  if (record === null || record.passRequestMs === null || (link.passRequestMs ?? null) !== null) return link;
  return { ...link, passRequestMs: record.passRequestMs, remembered: true };
}

/**
 * `link` priced as a source on this machine (module doc): a rate below a
 * disk's (`LOCAL_POLICY.bytesPerMs`) raised to it, a round trip under load
 * priced as the shortest measured (`latencyMs`), and no time a request on
 * top of it (`requestCostMs`, a remote host's budget or its time a request
 * under load) -- measured or not: what this machine's reads measure past
 * its rest is its own load (another browser starting beside it: a rate far
 * below a disk's, or a round trip under load far above the usual), never a
 * network. What a pass's requests took the host (`passRequestMs`) stays, the
 * host's own pace. Prices already as good are kept.
 */
function thisMachinePricing(link) {
  const rate = !(link.bytesPerMs >= LOCAL_POLICY.bytesPerMs);
  const roundTrip = Number.isFinite(link.latencyMs) && link.loadedLatencyMs > link.latencyMs;
  const perRequest = link.requestCostMs > 0;
  if (!rate && !roundTrip && !perRequest) return link;
  return {
    ...link,
    ...(rate ? { bytesPerMs: LOCAL_POLICY.bytesPerMs, measured: link.measured === true || Number.isFinite(link.latencyMs) } : {}),
    ...(roundTrip ? { loadedLatencyMs: link.latencyMs } : {}),
    ...(perRequest ? { requestCostMs: 0 } : {}),
    thisMachine: true,
  };
}

/** `fresh` priced with the host's `record` (`pricingLink`), or as it is with none. */
function rememberedPricing(fresh, record) {
  if (record === null) return fresh;
  // The visit has measured the link itself (a delivery that kept it full),
  // or read as much as the record rests on: the link as it is now.
  if (fresh.bandwidthMeasured === true || (fresh.deliveredBytes ?? 0) >= record.evidenceBytes) return fresh;
  // Round trips compared like with like: the fresh link's on a connection
  // already made (`warmLatencyMs`), never its first requests, whose time
  // holds the connection's set-up (a revisit priced from one cold HEAD and
  // one GET reads at a fraction of the rate; measured:
  // 22_decisions_link_model_and_request_planning.md). Until it has one,
  // the remembered rate stands as it was measured.
  const warm = fresh.warmLatencyMs > 0 && Number.isFinite(fresh.warmLatencyMs) ? fresh.warmLatencyMs : null;
  const latencyMs = warm ?? record.latencyMs;
  const scaled = record.bytesPerMs * Math.min(1, record.latencyMs / latencyMs);
  const own = fresh.bytesPerMs > 0 ? fresh.bytesPerMs : 0;
  // The round trip under load (`link.js` `loadedLatencyMs`): an opening's
  // few requests barely load the link, so the remembered one stands, on
  // this path's round trip (the same excess under load), never below the
  // opening's own.
  const ownLoaded = fresh.loadedLatencyMs > 0 && Number.isFinite(fresh.loadedLatencyMs) ? fresh.loadedLatencyMs : 0;
  const rememberedLoaded = record.loadedLatencyMs === null ? 0 : record.loadedLatencyMs * latencyMs / record.latencyMs;
  const raisesRate = scaled > own;
  const raisesLoaded = rememberedLoaded > ownLoaded;
  if (!raisesRate && !raisesLoaded) return fresh;
  return {
    ...fresh,
    ...(raisesRate ? { latencyMs, bytesPerMs: scaled } : {}),
    ...(raisesLoaded ? { loadedLatencyMs: rememberedLoaded } : {}),
    measured: fresh.measured === true || raisesRate,
    remembered: true,
  };
}
