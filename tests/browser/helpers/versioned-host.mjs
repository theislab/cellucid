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

/**
 * Answer one request for `bytes`, counting it in `counter`
 * (`{heads, gets, bytes}`). A `HEAD` with a range is answered as S3 answers
 * it (206, `Content-Range`: the version and that ranges are read, no body);
 * a host that ignores the range on a `HEAD` costs the probe one 1-byte range
 * request more, at every opening.
 *
 * @param {import('@playwright/test').Route} route
 * @param {Uint8Array} bytes
 * @param {{heads: number, gets: number, bytes: number}} counter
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
  if (range === null) {
    counter.bytes += bytes.length;
    return route.fulfill({ status: 200, headers, body: Buffer.from(bytes) });
  }
  const start = Number(range[1]);
  const end = Math.min(range[2] === '' ? bytes.length - 1 : Number(range[2]), bytes.length - 1);
  counter.bytes += end - start + 1;
  return route.fulfill({ status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${bytes.length}` }, body: Buffer.from(bytes.subarray(start, end + 1)) });
}

/**
 * Wait until the page's reads have ended: the page at rest (startup over,
 * the gene list read, the viewer settled) and no read operation under way
 * (`data/read-activity-log.js`, the page's own module). A spec that sees
 * no request for a while sees only that none was made in that while.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function readsEnded(page) {
  await waitForPageAtRest(page, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(async () => {
    const { getReadActivityLog } = await import('/assets/js/data/read-activity-log.js');
    const reading = getReadActivityLog().entries().map(activity => activity.label);
    return reading.length === 0 ? 'ended' : `reading: ${reading.join(', ')}`;
  }), { timeout: 60_000 }).toBe('ended');
}

/**
 * Wait until what the page's reads fetched is kept: its reads ended, and no
 * journal of parts still written. A reader closes its journal once its
 * reads go quiet (`data/kept/kept-parts.js`), letting go of the journal's
 * `#writing` lock (`space.js` `openKeptJournal`), and a later visit reads
 * only a closed journal.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function readsKept(page) {
  await readsEnded(page);
  await expect.poll(() => page.evaluate(async () => {
    const writing = (await navigator.locks.query()).held
      .map(lock => lock.name)
      .filter(name => name.endsWith('#writing'));
    return writing.length === 0 ? 'kept' : `writing: ${writing.join(', ')}`;
  }), { timeout: 60_000 }).toBe('kept');
}
