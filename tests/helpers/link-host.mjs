/**
 * This browser and one web host, for the contracts of links and of what is
 * kept of them (`link-copy-contract`, `sign-out-question-contract`): the storage a
 * later visit finds (`opfs-on-disk.mjs`), a host that answers as the test
 * says (`site.now`), a visit that opens a link, reads genes and leaves, and
 * a provider whose files are read with a sign-in.
 */
import './anndata-reader-in-process.mjs';

import { inProcessByteRangeCache } from './byte-range-cache-in-process.mjs';
import { createLocks, opfsOnDisk } from './opfs-on-disk.mjs';
import { until } from './until.mjs';
import { flushKeptParts } from '../../assets/js/data/kept/kept-parts.js';
import { keptCatalog } from '../../assets/js/data/kept/catalog.js';
import { resultCode } from '../../assets/js/data/kept/result-code.js';
import { linksOnRecord } from '../../assets/js/data/link-copy.js';
import { LinkDataSource } from '../../assets/js/data/link-source.js';
import { registerSourceAccess } from '../../assets/js/data/sources/access.js';
import { describeRemoteFile } from '../../assets/js/data/sources/remote-file.js';

const MODIFIED = 'Tue, 27 Oct 2026 10:00:00 GMT';
const PAGE = '<!DOCTYPE html><html><head><title>Guest network</title></head><body>Sign in</body></html>';

let hosts = 0;

/** This browser, and one web host of its own name: what it serves, and how it answers now. */
export function browser(t) {
  const disk = opfsOnDisk();
  const restore = disk.installAsGlobal();
  /** Each request the silent host has not answered. @type {Array<() => void>} */
  const waiting = [];
  const site = {
    disk,
    origin: `https://data${hosts++}.example.org`,
    /** Each path served: its bytes and its version. @type {Map<string, {bytes: Uint8Array, version: string}>} */
    files: new Map(),
    /** Whether the host serves parts of a file. */
    ranges: true,
    /** `up`, `offline` (this computer is), `unreachable`, `silent` (until it answers otherwise), `page` (a web page for every address), or a status. */
    answers: 'up',
    requests: [],
    put(path, bytes, version = '1') {
      site.files.set(path, { bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes, version });
      return `${site.origin}${path}`;
    },
    now(answers) {
      site.answers = answers;
      globalThis.navigator.onLine = answers !== 'offline';
      if (answers !== 'silent') for (const answer of waiting.splice(0)) answer();
    },
  };
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (init.signal?.aborted) throw init.signal.reason;
    site.requests.push(url.href);
    if (site.answers === 'silent') {
      await new Promise((resolve, reject) => {
        waiting.push(resolve);
        init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    }
    if (site.answers === 'offline' || site.answers === 'unreachable') throw new TypeError('Failed to fetch');
    const answer = response => Object.defineProperty(response, 'url', { value: url.href });
    if (site.answers === 'page') return answer(new Response(PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } }));
    if (Number.isInteger(site.answers)) return answer(new Response('no', { status: site.answers }));
    const file = site.files.get(decodeURIComponent(url.pathname));
    if (file === undefined) return answer(new Response('not found', { status: 404 }));
    const headers = { ETag: `"${file.version}"`, 'Last-Modified': MODIFIED, 'Accept-Ranges': 'bytes' };
    if (init.method === 'HEAD') return answer(new Response(null, { status: 200, headers: { ...headers, 'Content-Length': String(file.bytes.length) } }));
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers ?? {}).get('Range') ?? '');
    if (range === null || !site.ranges) return answer(new Response(file.bytes.slice(), { status: 200, headers: { ...headers, 'Content-Length': String(file.bytes.length) } }));
    const start = Number(range[1]);
    const end = Math.min(Number(range[2]), file.bytes.length - 1);
    return answer(new Response(file.bytes.slice(start, end + 1), {
      status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${file.bytes.length}`, 'Content-Length': String(end - start + 1) },
    }));
  };
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  t.after(() => {
    globalThis.fetch = original;
    Object.assign(console, { log, warn });
    restore();
    disk.cleanup();
  });
  return site;
}

export const linkRecords = async () => (await keptCatalog().list()).filter(record => record.kind === 'link' || record.kind === 'dataset-list');

/** End a visit: what it read is kept, and the page's own memory is gone. */
export async function leave(site, source) {
  source.disconnect?.();
  source.releaseExcept?.(null);
  await flushKeptParts();
  await until(() => ![...site.disk.environment.navigator.locks.held.keys()].some(name => name.endsWith('#writing')), 'the kept parts are written');
  site.disk.environment.navigator.locks = createLocks();
  inProcessByteRangeCache()?.clear();
}

export const adapterOf = source => source.getAnnDataSource(source.shownId).getAdapter();
/** The reader of the dataset shown ended, as of one no longer shown: its next read opens the file again. */
export const suspend = source => source.getAnnDataSource(source.shownId).suspend();
export const geneOf = async (source, gene) => Array.from(await adapterOf(source).getGeneValues(`var/${gene}`));
/** A computed result of the dataset, kept by its reader as a run keeps one; not `whole`: its run is still at it. */
export async function computeIn(source, { id = 'c'.repeat(64), whole = true } = {}) {
  const { write } = await adapterOf(source).computedClaim(id, resultCode('leiden'));
  await adapterOf(source).computedPut(write, { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'numbers', values: new Float32Array(4) } });
  if (whole) await adapterOf(source).computedFinish(write, { recipe: { method: 'leiden' }, method: 'leiden' });
}
export const copyOf = source => source.getAnnDataSource(source.shownId).getUncheckedCopy();

/** Open a link, on its own dataset. */
export async function open(url, registry = undefined) {
  const source = new LinkDataSource({ registry });
  const { defaultDatasetId } = await source.connect(url);
  source.shownId = defaultDatasetId;
  await source.getMetadata(defaultDatasetId);
  return source;
}

/** A first visit of `url` that reads the genes of `genes`, and what they are. */
export async function visited(site, url, genes = [3], registry = undefined) {
  const source = await open(url, registry);
  const values = new Map();
  for (const gene of genes) values.set(gene, await geneOf(source, gene));
  await linksOnRecord();
  await leave(site, source);
  return values;
}

/**
 * A provider of files on `site`'s host, by their names. `connection()`: the
 * sign-in the page has now, or null; a file is read with it where there is
 * one, and as anyone's where `isPublic(name)` says it may be. Signed out, no
 * more of a file is read with it.
 *
 * @param {ReturnType<typeof browser>} site
 * @param {{id?: string, connection: () => string|null, isPublic?: (name: string) => boolean, released?: (name: string) => void}} options
 */
export function driveOf(site, { id = 'drive', connection, isPublic = () => false, released = () => {} }) {
  return Object.freeze({
    id,
    label: 'The Drive',
    capabilities: { folders: false, private: 'sign-in', public: false, versions: false, write: false },
    match: input => input,
    publicValue: value => value,
    auth: { signIn() {}, signOut() {}, authorize: async () => 'token', connection },
    async open(value, { signal }) {
      const url = `${site.origin}/${value}`;
      const file = await describeRemoteFile({ url, id: `${id}:${value}`, name: value, attribution: { title: value, url }, signal });
      const signedIn = !isPublic(value);
      const access = registerSourceAccess({
        provider: id,
        signedIn,
        target: async () => {
          if (signedIn && connection() === null) throw new Error('Signed out.');
          return { url, headers: signedIn ? { Authorization: 'Bearer token' } : {} };
        },
        released: () => released(value),
      });
      return { title: file.title, attribution: file.attribution, file: { ...file, resource: { ...file.resource, access } } };
    },
  });
}
