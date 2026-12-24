/**
 * @fileoverview The room Cellucid's own files take in this browser.
 *
 * The code cache (`service-worker.js`) keeps the app's files, and the page
 * they open with no network, in the Cache Storage, one cache a build. They
 * share the site's room with everything a person keeps here and are the one
 * kept thing that is nobody's work: the host has them, and a later visit
 * keeps them again. So they are the first to go when room is short
 * (`room.js` `makeRoom`; `app/history/autosave-store.js`).
 *
 * @module data/kept/code-cache
 */

import { streamBytes } from '../../formats/io/whole-bytes.js';

/** What the name of each build's cache begins with (`service-worker.js`, `CACHE_PREFIX`). */
const CODE_CACHE_PREFIX = 'cellucid-code-';

/** The names of the code caches; none where the browser gives no Cache Storage (a private window, an address without https). */
async function codeCaches(storage) {
  return (await storage?.keys() ?? []).filter(name => name.startsWith(CODE_CACHE_PREFIX));
}

/**
 * The bytes the kept files of the app hold, every build's; 0 where none are
 * kept or the browser does not say. Never throws.
 *
 * @param {{caches?: CacheStorage}} [environment]
 * @returns {Promise<number>}
 */
export async function codeCacheBytes(environment = globalThis) {
  try {
    const storage = environment.caches;
    let bytes = 0;
    for (const name of await codeCaches(storage)) {
      for (const response of await (await storage.open(name)).matchAll()) bytes += (await streamBytes(response.body)).length;
    }
    return bytes;
  } catch {
    return 0;
  }
}

/**
 * Remove the kept files of the app. The page shown goes on (what it has not
 * loaded yet comes from the host), and the next visit keeps them again.
 * Resolves to the bytes freed. Never throws.
 *
 * Each cache is emptied as well as deleted. A browser keeps the files of a
 * deleted cache while the page or the service worker still has it open, until
 * that is collected, and the room is wanted now. And Firefox, with no room
 * left at all, refuses to delete a cache, and the first of its files at times,
 * but not all of them. The start page is asked to go before the files it
 * needs, so a cache left half empty opens nothing.
 *
 * @param {{caches?: CacheStorage}} [environment]
 * @returns {Promise<number>}
 */
export async function removeCodeCaches(environment = globalThis) {
  const bytes = await codeCacheBytes(environment);
  try {
    const storage = environment.caches;
    for (const name of await codeCaches(storage)) {
      const cache = await storage.open(name);
      const deleted = await storage.delete(name).catch(() => false);
      const kept = await cache.keys();
      const isPage = request => new URL(request.url).pathname.endsWith('/');
      const remove = files => Promise.all(files.map(file => cache.delete(file).catch(() => false)));
      await remove(kept.filter(isPage));
      await remove(kept.filter(file => !isPage(file)));
      // One refused before there was room.
      await remove(await cache.keys());
      if (!deleted) await storage.delete(name);
    }
    return bytes;
  } catch {
    return 0;
  }
}
