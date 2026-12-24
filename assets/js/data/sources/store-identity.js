/**
 * What a Zarr store folder on a web host is known by across visits: its
 * address (its provider's key when its link names the version read, as a
 * GitHub folder read at a commit, else its link without credentials) and the
 * version its provider or its catalog names of its content. A folder with no
 * such version has no identity that outlasts an opening: null.
 *
 * @module data/sources/store-identity
 */

import { linkIdentity } from '../../formats/io/link-credentials.js';

/**
 * @param {{url: string, key?: string|null, version?: string|null}} store
 * @returns {Readonly<{kind: 'remote', key: string, version: string}>|null}
 */
export function storeIdentityOf({ url, key = null, version = null }) {
  if (typeof version !== 'string' || version === '') return null;
  return Object.freeze({
    kind: 'remote',
    key: typeof key === 'string' && key !== '' ? key : `zarr:${linkIdentity(new URL(url).href)}`,
    version,
  });
}
