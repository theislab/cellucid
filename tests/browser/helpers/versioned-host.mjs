/**
 * A file on a remote host that states its version, answered through a
 * page's or a context's route, and the waits for what a reader keeps of it.
 *
 * A server on this machine (the tests' own, on a loopback address) is read
 * in place and nothing of it is kept (`data/kept/kept-parts.js`
 * `sameMachine`), so a spec that holds what is kept of a remote file answers
 * it here, as the remote host would: at an address of its own, with a
 * version (ETag and Last-Modified), byte ranges, and every request and body
 * byte counted.
 */
import { expect } from './test.mjs';
import { waitForPageAtRest } from './dataset-ready.mjs';
import { workersKeepFiles } from './origin-storage.mjs';

/**
 * What a host sent of its files: the ranges, as `[address, start, end)`, in
 * the order it sent them (`readsKept`).
 *
 * @typedef {{sent?: Array<[string, number, number]>}} SendingHost
 */

/**
 * Answer one request for `bytes`, counting it in `counter`
 * (`{heads, gets, bytes}`, and in `sent` what was sent). A `HEAD` with a range is answered as S3 answers
 * it (206, `Content-Range`: the version and that ranges are read, no body);
 * a host that ignores the range on a `HEAD` costs the probe one 1-byte range
 * request more, at every opening.
 *
 * @param {import('@playwright/test').Route} route
 * @param {Uint8Array} bytes
 * @param {{heads: number, gets: number, bytes: number} & SendingHost} counter
 * @param {{etag?: string}} [options]
 */
export function serveVersioned(route, bytes, counter, { etag = '"kept-v1"' } = {}) {
  const request = route.request();
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'ETag, Last-Modified, Content-Range, Content-Length',
    'Accept-Ranges': 'bytes',
    'Content-Type': 'application/octet-stream',
    ETag: etag,
    'Last-Modified': 'Tue, 27 Oct 2026 10:00:00 GMT',
  };
  if (request.method() === 'HEAD') {
    counter.heads++;
    const ranged = /^bytes=0-$/.test(request.headers().range ?? '');
    return route.fulfill({
      status: ranged ? 206 : 200,
      headers: { ...headers, 'Content-Length': String(bytes.length), ...(ranged ? { 'Content-Range': `bytes 0-${bytes.length - 1}/${bytes.length}` } : {}) },
      body: '',
    });
  }
  counter.gets++;
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range ?? '');
  counter.sent ??= [];
  if (range === null) {
    counter.bytes += bytes.length;
    counter.sent.push([request.url(), 0, bytes.length]);
    return route.fulfill({ status: 200, headers, body: Buffer.from(bytes) });
  }
  const start = Number(range[1]);
  const end = Math.min(range[2] === '' ? bytes.length - 1 : Number(range[2]), bytes.length - 1);
  counter.bytes += end - start + 1;
  counter.sent.push([request.url(), start, end + 1]);
  return route.fulfill({ status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${bytes.length}` }, body: Buffer.from(bytes.subarray(start, end + 1)) });
}

/**
 * Wait until the page's reads have ended: the page at rest (startup over,
 * the gene list read, the viewer settled) and no read operation under way
 * (`window._cellucidReads`, the page's own log of them). A spec that sees
 * no request for a while sees only that none was made in that while.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function readsEnded(page) {
  await waitForPageAtRest(page, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => {
    const reading = window._cellucidReads.entries().map(activity => activity.label);
    return reading.length === 0 ? 'ended' : `reading: ${reading.join(', ')}`;
  }), { timeout: 60_000 }).toBe('ended');
}

/**
 * The bytes of downloaded parts kept in this browser, or null without an
 * origin-private file system. The app's own listing (`listKeptStores`): it
 * reads the catalog of kept data and no file of a kept directory. A kept
 * file read while its directory goes fails in WebKit, which says so on the
 * page's console ("Failed to load resource: ... WebKitBlobResource error
 * 1": a `File` read after its file or directory was removed; whoever reads
 * one holds its directory, `data/kept/locks.js`; measured:
 * 38_decisions_testing_and_hosted_runners/03_hosted_runners_and_engines.md).
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<number|null>}
 */
export async function keptPartBytes(page) {
  return page.evaluate(async () => {
    const { TRANSCODED_DIRECTORY, listKeptStores } = await import('/assets/js/data/anndata/transcode/space.js');
    try {
      await (await navigator.storage.getDirectory()).getDirectoryHandle(TRANSCODED_DIRECTORY);
    } catch {
      return null;
    }
    const kept = await listKeptStores();
    return kept.filter(item => item.kind === 'parts').reduce((bytes, item) => bytes + item.saves, 0);
  });
}

/**
 * How many bytes of its data files `host` sent at least once: of a range asked for again (by another reader, or after a
 * stall) one copy is enough, and the list of a catalog (JSON) is read by the page, which keeps no part of it.
 */
function sentOnce({ sent = [] }) {
  const reached = new Map();
  let bytes = 0;
  for (const [address, start, end] of [...sent].sort((a, b) => a[1] - b[1])) {
    const from = Math.max(start, reached.get(address) ?? 0);
    if (end <= from || address.endsWith('.json')) continue;
    bytes += end - from;
    reached.set(address, end);
  }
  return bytes;
}

/**
 * Wait until what the page's reads fetched of `host` is kept, where this
 * browser keeps files: its reads ended, every byte the host sent listed as
 * kept, and no journal of parts still written. A read never waits for its
 * write, so between the two no journal may be open yet, and none being
 * written says nothing alone. A reader closes its journal once its reads go
 * quiet (`data/kept/kept-parts.js`), letting go of the journal's `#writing`
 * lock (`space.js` `openKeptJournal`), and a later visit reads only a closed
 * journal.
 *
 * @param {import('@playwright/test').Page} page
 * @param {SendingHost} host - The counter of `serveVersioned`, or a host of `network-host.mjs`
 */
export async function readsKept(page, host) {
  await readsEnded(page);
  if (!(await workersKeepFiles(page))) return;
  await expect.poll(() => keptPartBytes(page), { message: 'the bytes kept of what the host sent', timeout: 60_000 }).toBeGreaterThanOrEqual(sentOnce(host));
  await expect.poll(() => page.evaluate(async () => {
    const writing = (await navigator.locks.query()).held
      .map(lock => lock.name)
      .filter(name => name.endsWith('#writing'));
    return writing.length === 0 ? 'kept' : `writing: ${writing.join(', ')}`;
  }), { timeout: 60_000 }).toBe('kept');
}
