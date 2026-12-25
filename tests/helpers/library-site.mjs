/**
 * The library of the tests (`fixtures/library/`) as a page finds it: served
 * at an address the page's document names, each file read from the folder.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const FOLDER = fileURLToPath(new URL('../fixtures/library/', import.meta.url));

/** The fixture library's list of its entries. */
export const LIBRARY_CATALOG = JSON.parse(readFileSync(`${FOLDER}library.json`, 'utf8'));

let hosts = 0;

/**
 * The fixture library at an address of its own, which the page names as it
 * does the app's, until the test `t` ends. `files`: the files asked for, the
 * list aside; `online`: whether it answers; `hold()`: it answers nothing until
 * what it returns is called; `release(id, change)`: the page is
 * from now on one opened later, when the library has a newer version of its
 * entry `id`, `change` of the text of the one before.
 */
export function librarySite(t) {
  const newAddress = () => `https://compute-library-${++hosts}.example/library/`;
  let address = newAddress();
  const catalog = structuredClone(LIBRARY_CATALOG);
  const released = new Map();
  const before = { fetch: globalThis.fetch, document: Object.getOwnPropertyDescriptor(globalThis, 'document') };
  let held = null;
  const site = {
    files: [], online: true,
    hold() {
      const { promise, resolve } = Promise.withResolvers();
      held = promise;
      return () => {
        held = null;
        resolve();
      };
    },
    release(id, change) {
      const { versions } = catalog.entries.find(entry => entry.id === id);
      const text = change(gunzipSync(readFileSync(`${FOLDER}${versions[0].path}`)).toString());
      const bytes = gzipSync(text);
      const path = versions[0].path.replace(`/${versions[0].version}/`, '/later/');
      versions.unshift({ ...versions[0], version: 'later', path, bytes: bytes.length, sha256: createHash('sha256').update(text).digest('hex') });
      released.set(path, bytes);
      address = newAddress();
    },
  };
  globalThis.fetch = async url => {
    await held;
    if (!site.online) throw new TypeError('Failed to fetch');
    assert.ok(String(url).startsWith(address), `a request leaves the library: ${url}`);
    const path = String(url).slice(address.length);
    if (path === 'library.json') return new Response(JSON.stringify(catalog));
    site.files.push(path);
    return new Response(released.get(path) ?? readFileSync(`${FOLDER}${path}`));
  };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelector: () => null, querySelectorAll: () => [{ getAttribute: () => address }] } });
  t.after(() => {
    globalThis.fetch = before.fetch;
    if (before.document === undefined) delete globalThis.document;
    else Object.defineProperty(globalThis, 'document', before.document);
  });
  return site;
}
