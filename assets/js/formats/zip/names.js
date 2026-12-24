/**
 * Entry names: decoding the stored bytes and refusing unsafe paths.
 *
 * A ZIP stores each name as bytes. With general-purpose flag 11 set they are
 * UTF-8. Without it the specification says IBM code page 437, but many
 * writers (macOS Finder, most Unix tools) store UTF-8 and leave the flag
 * clear, so bytes that are valid UTF-8 are read as UTF-8 and only the rest
 * as code page 437.
 *
 * A name becomes a store path only if it is relative, uses `/`, and has no
 * empty, `.` or `..` parts: an archive can never address anything outside
 * itself. Parts are normalized to Unicode NFC, so a name written on macOS
 * (decomposed) and one written elsewhere (composed) are the same path.
 *
 * @module formats/zip/names
 */

import { ZipFormatError } from './errors.js';

const UTF8_FLAG = 0x0800;
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Code page 437, bytes 0x80-0xff, by code point: the characters a name may
 * hold, written as numbers because they are a decoding table, not text the
 * interface draws (`scripts/interface-text.mjs` reads every string literal).
 */
const CP437_HIGH = Uint16Array.of(
  0x00c7, 0x00fc, 0x00e9, 0x00e2, 0x00e4, 0x00e0, 0x00e5, 0x00e7,
  0x00ea, 0x00eb, 0x00e8, 0x00ef, 0x00ee, 0x00ec, 0x00c4, 0x00c5,
  0x00c9, 0x00e6, 0x00c6, 0x00f4, 0x00f6, 0x00f2, 0x00fb, 0x00f9,
  0x00ff, 0x00d6, 0x00dc, 0x00a2, 0x00a3, 0x00a5, 0x20a7, 0x0192,
  0x00e1, 0x00ed, 0x00f3, 0x00fa, 0x00f1, 0x00d1, 0x00aa, 0x00ba,
  0x00bf, 0x2310, 0x00ac, 0x00bd, 0x00bc, 0x00a1, 0x00ab, 0x00bb,
  0x2591, 0x2592, 0x2593, 0x2502, 0x2524, 0x2561, 0x2562, 0x2556,
  0x2555, 0x2563, 0x2551, 0x2557, 0x255d, 0x255c, 0x255b, 0x2510,
  0x2514, 0x2534, 0x252c, 0x251c, 0x2500, 0x253c, 0x255e, 0x255f,
  0x255a, 0x2554, 0x2569, 0x2566, 0x2560, 0x2550, 0x256c, 0x2567,
  0x2568, 0x2564, 0x2565, 0x2559, 0x2558, 0x2552, 0x2553, 0x256b,
  0x256a, 0x2518, 0x250c, 0x2588, 0x2584, 0x258c, 0x2590, 0x2580,
  0x03b1, 0x00df, 0x0393, 0x03c0, 0x03a3, 0x03c3, 0x00b5, 0x03c4,
  0x03a6, 0x0398, 0x03a9, 0x03b4, 0x221e, 0x03c6, 0x03b5, 0x2229,
  0x2261, 0x00b1, 0x2265, 0x2264, 0x2320, 0x2321, 0x00f7, 0x2248,
  0x00b0, 0x2219, 0x00b7, 0x221a, 0x207f, 0x00b2, 0x25a0, 0x00a0,
);

function decodeCp437(bytes) {
  let text = '';
  for (const byte of bytes) text += byte < 0x80 ? String.fromCharCode(byte) : String.fromCharCode(CP437_HIGH[byte - 0x80]);
  return text;
}

/**
 * The text of a stored entry name.
 *
 * @param {Uint8Array} bytes
 * @param {number} flags - General-purpose bit flags
 * @returns {string}
 */
export function decodeEntryName(bytes, flags) {
  if (bytes.length === 0) throw new ZipFormatError('zip-entry-name-empty', 'The archive has an entry with an empty name.');
  try {
    return utf8.decode(bytes);
  } catch (cause) {
    if ((flags & UTF8_FLAG) !== 0) {
      throw new ZipFormatError('zip-entry-name-utf8', 'The archive has an entry name marked UTF-8 that is not valid UTF-8.', { cause });
    }
    return decodeCp437(bytes);
  }
}

/**
 * The store path of an entry name, or an error when the name could address
 * something outside the archive.
 *
 * @param {string} name
 * @returns {{path: string, isDirectory: boolean}}
 */
export function entryPath(name) {
  if (name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name) ||
      /[\u0000-\u001f\u007f]/.test(name)) {
    throw new ZipFormatError('zip-entry-path-unsafe', `The archive has an unsafe entry path '${name}'.`);
  }
  const isDirectory = name.endsWith('/');
  const parts = (isDirectory ? name.slice(0, -1) : name).split('/');
  if (parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new ZipFormatError('zip-entry-path-unsafe', `The archive has an unsafe entry path '${name}'.`);
  }
  return { path: parts.map(part => part.normalize('NFC')).join('/'), isDirectory };
}

/**
 * Whether a path is metadata macOS adds when it zips a folder (`__MACOSX/`
 * resource forks, Finder's `.DS_Store`): never part of what was zipped.
 *
 * @param {string} path
 * @returns {boolean}
 */
export function isMacOSMetadata(path) {
  return path === '__MACOSX' || path.startsWith('__MACOSX/') ||
    path === '.DS_Store' || path.endsWith('/.DS_Store');
}
