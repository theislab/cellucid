/**
 * The address of a folder of files another site serves and the page is
 * configured to read, named by one meta element of `index.html`: the sample
 * catalog (`sample-catalog-config.js`) and the library of gene sets and
 * networks (`library/library-address.js`). One rule for both, so an address
 * that is not exactly a folder's is refused as it is read, before a request
 * is made of it.
 */

function requireCanonicalPathSegments(pathname, owner, fail) {
  const segments = pathname.split('/').slice(1);
  if (segments.at(-1) === '') segments.pop();
  for (const segment of segments) {
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw fail(`${owner} contains invalid percent encoding`);
    }
    if (
      segment.length === 0 ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      /[\u0000-\u001f\u007f]/.test(decoded) ||
      encodeURIComponent(decoded) !== segment
    ) {
      throw fail(`${owner} contains a non-canonical path segment`);
    }
  }
}

/**
 * `value` as the address of a folder: one canonical absolute HTTP(S) URL that
 * ends in `/`, with no sign-in, query or fragment.
 *
 * @param {unknown} value
 * @param {string} owner - What names it, first in every refusal
 * @param {(message: string) => Error} fail - The refusal to throw
 * @returns {string}
 */
export function requireFolderAddress(value, owner, fail) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value !== value.trim()
  ) {
    throw fail(`${owner} must contain one exact non-empty URL`);
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw fail(`${owner} must be an absolute HTTP(S) URL`);
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    !parsed.pathname.endsWith('/') ||
    parsed.href !== value
  ) {
    throw fail(`${owner} must be one canonical HTTP(S) folder URL with a trailing /`);
  }
  requireCanonicalPathSegments(parsed.pathname, owner, fail);
  return parsed.href;
}

/**
 * The folder the page's one meta element `name` names, or null when the page
 * has none.
 *
 * @param {Document} doc
 * @param {string} name
 * @param {(message: string) => Error} fail - The refusal to throw
 * @returns {string|null}
 */
export function folderAddressOfPage(doc, name, fail) {
  const metas = doc.querySelectorAll(`meta[name="${name}"]`);
  if (metas.length > 1) throw fail(`exactly one ${name} meta element is allowed`);
  return metas.length === 0 ? null : requireFolderAddress(metas[0].getAttribute('content'), `${name} meta content`, fail);
}
