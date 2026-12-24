// The interface font's second face, `assets/fonts/inter-symbols.woff2`: the
// characters beyond Latin that the interface writes (an arrow between two
// names, ≤ in a filter, χ² and log₂ in a test's table, ⌘ in a shortcut),
// drawn from the page's own Inter rather than searched for among the
// system's fonts inside a layout (`scripts/interface-text.mjs` says why).
//
// - The source is `variable/InterVariable.woff2` of the npm package
//   `inter-ui`, at the exact version `package.json` pins and
//   `package-lock.json` locks with its integrity: Inter 4.001, the release
//   Google Fonts builds `inter-latin.woff2` from. WOFF2 is read and written by
//   `woff2-encoder` (Google's woff2, pinned alike). Nothing is fetched.
// - It is subset with fontTools at the exact version `FONTTOOLS_VERSION`
//   names (the first of `CELLUCID_PYTHON`, the workspace's Python environment
//   and `python3` that holds it) to exactly the characters
//   `interfaceCharacters` finds outside the Latin face, its optical size
//   fixed at 14 as the Latin face's is (that face has only the weight axis),
//   and its Windows ascent and descent set to the Latin face's; its other
//   vertical metrics must already equal the Latin face's, or the build
//   refuses (a line holding a symbol would stand taller than one without).
//   The bytes are fontTools' work and its defaults', which change between
//   its releases (the naming records a subset keeps did): the same version,
//   inputs and options give the same bytes on every host, another version
//   other bytes, so a Python with another one is passed over. The options
//   the face depends on are set here rather than left to that version's
//   defaults.
// - A character Inter holds no glyph of refuses the build, naming where the
//   interface writes it: draw it as a shape (`components/_shapes.css`).
// - The face's `unicode-range` in `assets/css/base/_fonts.css` is written
//   from what the subset maps, so Latin text never touches the face.
// - `--check` builds and compares byte for byte with the committed face and
//   its range; no digest of either is kept.
//
//   node scripts/build-font-symbols.mjs [--check]

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import {
  FONT_FACES_CSS, interfaceCharacters, interfaceFontFaces, unicodeRangeOf, woff2CodePoints, woff2Tables,
} from './interface-text.mjs';
import { wasStarted } from './lib/started.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The face this build makes, from the repository's root. */
export const SYMBOLS_FACE = 'assets/fonts/inter-symbols.woff2';
/** The pinned packages it is made with: the font and the WOFF2 codec. */
export const FONT_PACKAGE = 'inter-ui';
export const WOFF2_PACKAGE = 'woff2-encoder';
/** The fontTools release the face is built with (the workspace's Python environment holds it). */
export const FONTTOOLS_VERSION = '4.69.1';
const SOURCE_FILE = 'variable/InterVariable.woff2';
/** The optical size the Latin face is an instance at (Inter's default). */
const OPTICAL_SIZE = 14;

/** The Python step: subset, fix the optical size, take the Latin face's metrics. */
const SUBSET = `
import json, sys
from fontTools.ttLib import TTFont
from fontTools import subset
from fontTools.varLib import instancer
source, target, wanted = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
font = TTFont(source, recalcTimestamp=False, lazy=False)
options = subset.Options()
options.recalc_timestamp = False
# The naming records 0 to 6 (copyright, family, style, identifier, full name, version, PostScript name); the subsetter
# keeps besides them every record the font's axes and instances name.
options.name_IDs = [0, 1, 2, 3, 4, 5, 6]
subsetter = subset.Subsetter(options)
subsetter.populate(unicodes=wanted["codes"])
subsetter.subset(font)
font = instancer.instantiateVariableFont(font, {"opsz": wanted["opsz"]})
metrics = wanted["metrics"]
hhea, os2 = font["hhea"], font["OS/2"]
have = {"ascender": hhea.ascent, "descender": hhea.descent, "lineGap": hhea.lineGap,
        "typoAscender": os2.sTypoAscender, "typoDescender": os2.sTypoDescender, "typoLineGap": os2.sTypoLineGap,
        "unitsPerEm": font["head"].unitsPerEm}
differ = {key: [have[key], metrics[key]] for key in have if have[key] != metrics[key]}
if differ:
    sys.exit("its vertical metrics are not the Latin face's: " + json.dumps(differ))
os2.usWinAscent, os2.usWinDescent = metrics["winAscent"], metrics["winDescent"]
font.save(target, reorderTables=True)
`;

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

/** The installed package `name`, checked against the version pinned and locked; its folder. */
function pinnedPackage(root, name) {
  const pinned = readJson(join(root, 'package.json')).devDependencies?.[name];
  const locked = readJson(join(root, 'package-lock.json')).packages?.[`node_modules/${name}`];
  if (!pinned || !/^\d+\.\d+\.\d+$/.test(pinned)) throw new Error(`package.json must pin ${name} to one exact version (found ${pinned ?? 'none'}).`);
  if (locked?.version !== pinned || !locked.integrity) throw new Error(`package-lock.json must lock ${name} ${pinned} with its integrity; run npm install.`);
  const folder = join(root, 'node_modules', ...name.split('/'));
  if (!existsSync(join(folder, 'package.json'))) throw new Error(`${name} is not installed; run npm ci.`);
  const installed = readJson(join(folder, 'package.json')).version;
  if (installed !== pinned) throw new Error(`${name} ${installed} is installed, ${pinned} is pinned; run npm ci.`);
  return folder;
}

/**
 * The Python this build runs fontTools with: the first of `CELLUCID_PYTHON`,
 * the workspace's Python environment and `python3` that imports fontTools at
 * `FONTTOOLS_VERSION`, or null when none does; `passedOver` says why each one
 * before it was not taken (not there, no fontTools in it, or another version
 * of it). Only those answers pass a candidate over: any other failure to ask
 * it (no child process can be started here, a signal) is thrown, never taken
 * for "no fontTools".
 *
 * @returns {{python: string|null, passedOver: string[]}}
 */
export function findFontToolsPython(root = ROOT) {
  const candidates = [process.env.CELLUCID_PYTHON, join(root, '..', '.environments', 'python', 'venv', 'bin', 'python'),
    join(root, '..', '..', '..', '.environments', 'python', 'venv', 'bin', 'python'), 'python3'].filter(Boolean);
  const passedOver = [];
  for (const candidate of candidates) {
    if (candidate.includes('/') && !existsSync(candidate)) {
      passedOver.push(`${candidate}: not there`);
      continue;
    }
    const run = spawnSync(candidate, ['-c', 'import fontTools, fontTools.subset, fontTools.varLib.instancer; print(fontTools.version)'],
      { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });
    if (/** @type {NodeJS.ErrnoException | undefined} */ (run.error)?.code === 'ENOENT') {
      passedOver.push(`${candidate}: not found`);
      continue;
    }
    if (run.error !== undefined) throw new Error(`${candidate} could not be asked whether it holds fontTools: ${run.error.message}`);
    if (run.signal !== null) throw new Error(`${candidate} ended on ${run.signal} when asked whether it holds fontTools`);
    if (run.status !== 0) {
      passedOver.push(`${candidate}: no fontTools`);
      continue;
    }
    const version = run.stdout.trim();
    if (version === FONTTOOLS_VERSION) return { python: candidate, passedOver };
    passedOver.push(`${candidate}: fontTools ${version}, not ${FONTTOOLS_VERSION}`);
  }
  return { python: null, passedOver };
}

/** The vertical metrics of a WOFF2 face, as fontTools names them. */
function verticalMetrics(bytes) {
  const tables = woff2Tables(bytes);
  const head = tables.get('head');
  const hhea = tables.get('hhea');
  const os2 = tables.get('OS/2');
  return {
    unitsPerEm: head.getUint16(18),
    ascender: hhea.getInt16(4), descender: hhea.getInt16(6), lineGap: hhea.getInt16(8),
    typoAscender: os2.getInt16(68), typoDescender: os2.getInt16(70), typoLineGap: os2.getInt16(72),
    winAscent: os2.getUint16(74), winDescent: os2.getUint16(76),
  };
}

/**
 * What the face must hold: every character the interface writes that the
 * other faces of the family do not, each with where it is written.
 *
 * @returns {{latin: Uint8Array, wanted: Map<number, string[]>}}
 */
export function symbolsWanted(root = ROOT) {
  const others = interfaceFontFaces(root).filter(face => face.file !== SYMBOLS_FACE);
  if (others.length !== 1) throw new Error(`${FONT_FACES_CSS} must declare one Latin face of the interface family beside ${SYMBOLS_FACE}.`);
  const latin = new Uint8Array(readFileSync(join(root, ...others[0].file.split('/'))));
  const held = woff2CodePoints(latin);
  const wanted = new Map([...interfaceCharacters(root)].filter(([code]) => !held.has(code)).sort((a, b) => a[0] - b[0]));
  return { latin, wanted };
}

/**
 * Build the face: its bytes and its `unicode-range`.
 *
 * @returns {Promise<{bytes: Uint8Array, unicodeRange: string}>}
 */
export async function buildSymbolsFace(root = ROOT) {
  const fontFolder = pinnedPackage(root, FONT_PACKAGE);
  const codec = await import(pathToFileURL(join(pinnedPackage(root, WOFF2_PACKAGE), 'dist', 'index.js')).href);
  const { python, passedOver } = findFontToolsPython(root);
  if (python === null) throw new Error(`No Python with fontTools ${FONTTOOLS_VERSION} (${passedOver.join('; ')}): set CELLUCID_PYTHON to one.`);
  const { latin, wanted } = symbolsWanted(root);
  const scratch = mkdtempSync(join(tmpdir(), 'cellucid-font-'));
  try {
    const source = join(scratch, 'source.ttf');
    const target = join(scratch, 'symbols.ttf');
    writeFileSync(source, await codec.decompress(readFileSync(join(fontFolder, SOURCE_FILE))));
    const codes = [...wanted.keys()];
    execFileSync(python, ['-c', SUBSET, source, target, JSON.stringify({ codes, opsz: OPTICAL_SIZE, metrics: verticalMetrics(latin) })], { stdio: ['ignore', 'inherit', 'pipe'] });
    const bytes = await codec.compress(readFileSync(target));
    const mapped = woff2CodePoints(bytes);
    const missing = codes.filter(code => !mapped.has(code));
    if (missing.length > 0) {
      const where = missing.map(code => `U+${code.toString(16).toUpperCase()} ${String.fromCodePoint(code)} (${wanted.get(code).join(', ')})`);
      throw new Error(`Inter holds no glyph for: ${where.join('; ')}. Draw it as a shape (assets/css/components/_shapes.css) or write it in words.`);
    }
    return { bytes, unicodeRange: unicodeRangeOf(codes) };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** `css` with the symbols face's `unicode-range` set to `range`. */
export function withSymbolsRange(css, range) {
  const face = /(@font-face\s*\{[^}]*inter-symbols\.woff2[^}]*\})/.exec(css);
  if (face === null) throw new Error(`${FONT_FACES_CSS} declares no face of ${SYMBOLS_FACE}.`);
  const block = face[1];
  if (!/unicode-range:[^;]*;/.test(block)) throw new Error(`The face of ${SYMBOLS_FACE} declares no unicode-range.`);
  return css.replace(block, block.replace(/unicode-range:[^;]*;/, `unicode-range: ${range};`));
}

async function main() {
  // Strict: an argument it does not know stops it, where a misspelt --check would write.
  const { check } = parseArgs({ options: { check: { type: 'boolean' } } }).values;
  const { bytes, unicodeRange } = await buildSymbolsFace();
  const facePath = join(ROOT, ...SYMBOLS_FACE.split('/'));
  const cssPath = join(ROOT, ...FONT_FACES_CSS.split('/'));
  const css = readFileSync(cssPath, 'utf8');
  const nextCss = withSymbolsRange(css, unicodeRange);
  if (check) {
    const same = existsSync(facePath) && Buffer.compare(readFileSync(facePath), Buffer.from(bytes)) === 0 && nextCss === css;
    if (!same) {
      console.error(`${SYMBOLS_FACE} or its unicode-range is not what the build makes from the interface's characters; run node scripts/build-font-symbols.mjs.`);
      process.exit(1);
    }
    console.log(`${SYMBOLS_FACE}: as built (${bytes.length} bytes).`);
    return;
  }
  writeFileSync(facePath, bytes);
  writeFileSync(cssPath, nextCss);
  console.log(`${SYMBOLS_FACE}: ${bytes.length} bytes, ${unicodeRange}`);
}

if (wasStarted(import.meta)) {
  main().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}
