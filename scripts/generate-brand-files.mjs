/**
 * Every file that shows the logo, drawn from `assets/brand/logo.json`.
 *
 *   node scripts/generate-brand-files.mjs                    # write what changed
 *   node scripts/generate-brand-files.mjs --check            # exit 1, naming each file that is stale
 *   node scripts/generate-brand-files.mjs --for-upload DIR   # the pictures the owner's forms ask for, into DIR
 *
 * The source holds:
 *
 * - `colors`: the cell (`mark`), and the lighter one it has on the dark theme's
 *   gray cards; the light in it; the letters on a light and on a dark ground;
 * - `mark`: a cell with light on it, on a square of 32, as curve points `[x, y,
 *   direction, before, after]` (`contourOf` in `lib/brand-pictures.mjs`). `full`
 *   is the mark; `small` is the same for 16 to 32 pixels, where the light is
 *   wider and ends sooner, or it blurs into a ring around a letter C, which
 *   reads as a copyright sign;
 * - `word`: the name's letters as outlines, 1000 to the em with the baseline at
 *   0, and how far each moves the next; how high a capital is, how many times
 *   that the mark is, and the gap between the mark and the name. The outlines
 *   are STIX Two Text's at weight 600 (SIL Open Font License 1.1,
 *   `assets/brand/STIXTwo-OFL.txt`): the name looks the same where the font is
 *   not there, and no page asks for it.
 *
 * The name stands with the middle of its capital at the mark's middle: by the
 * middle of its small letters it would seem to hang above it.
 *
 * The light is drawn, not cut out, so it is white on any ground. Where a system
 * cuts the icon itself, the whole square is the cell: a round icon is then the
 * mark, and a square one its color with the light on it.
 *
 * `--check` compares the vector files byte for byte and the pictures pixel for
 * pixel, since another zlib may pack the same pixels otherwise. The copies in
 * the other repositories are entries of `shared-files.mjs`.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  boxOf, contourOf, contoursOf, coverageOf, icoOf, pathData, pixelsOf, pixelsOfPng, placed, pngOf, pngsOfIco,
} from './lib/brand-pictures.mjs';
import { wasStarted } from './lib/started.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BRAND_SOURCE = 'assets/brand/logo.json';

const SOURCE = JSON.parse(readFileSync(path.join(ROOT, BRAND_SOURCE), 'utf8'));
const { colors, word } = SOURCE;

/** The mark's drawings, each the contours of its cell and of its light. */
const MARK = Object.fromEntries(Object.entries(SOURCE.mark).map(([name, parts]) => [
  name, Object.fromEntries(Object.entries(parts).map(([part, nodes]) => [part, [contourOf(nodes)]])),
]));

/** `mark` made `scale` times as large, then moved by `x` and `y`. */
const placedMark = (mark, scale, x, y) => ({ cell: placed(mark.cell, scale, x, y), light: placed(mark.light, scale, x, y) });

/** The mark's `drawing`, its cell as high as `height` and its middle at `x`, `y`. */
function centered(drawing, height, x, y) {
  const box = boxOf(MARK[drawing].cell);
  const scale = height / (box.bottom - box.top);
  return placedMark(MARK[drawing], scale, x - (box.left + box.right) / 2 * scale, y - (box.top + box.bottom) / 2 * scale);
}

/** The mark and the name beside it, the mark's left edge and top at 0: as high as the mark. */
const WORDMARK = (() => {
  const box = boxOf(MARK.full.cell);
  const height = word.capital * word.markToCapital;
  const scale = height / (box.bottom - box.top);
  const baseline = (height + word.capital) / 2;
  const mark = placedMark(MARK.full, scale, -box.left * scale, -box.top * scale);
  const letters = [];
  let x = (box.right - box.left) * scale + word.gap - boxOf(contoursOf(word.letters[word.text[0]].outline)).left;
  for (const letter of word.text) {
    letters.push(...placed(contoursOf(word.letters[letter].outline), 1, x, baseline));
    x += word.letters[letter].advance;
  }
  return { mark, letters, height, width: boxOf(letters).right };
})();

/** An SVG file named `label` for who hears it, `width` by `height` where the page gives it no room of its own. */
const svgFile = ({ width, height, label, body }) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">\n${body}</svg>\n`
);

const markPaths = ({ cell, light }, color) => (
  `  <path fill="${color}" d="${pathData(cell)}"/>\n  <path fill="${colors.light}" d="${pathData(light)}"/>\n`
);

/** The logo with its letters in `ink`, from edge to edge of a picture 60 high. */
function logoSvg(ink, mark = colors.mark) {
  const height = 60;
  const scale = height / WORDMARK.height;
  return svgFile({
    width: Math.round(WORDMARK.width * scale),
    height,
    label: 'Cellucid',
    body: markPaths(placedMark(WORDMARK.mark, scale, 0, 0), mark) + `  <path fill="${ink}" d="${pathData(placed(WORDMARK.letters, scale))}"/>\n`,
  });
}

function faviconSvg() {
  const side = 32;
  return svgFile({ width: side, height: side, label: 'Cellucid', body: markPaths(centered('small', side, side / 2, side / 2), colors.mark) });
}

/** The badge people paste beside a dataset: the mark, then the words in the letters other badges use. */
function badgeSvg() {
  const [width, height, name] = [130, 20, 74];
  const text = (x, value) => (
    `    <text x="${x}" y="15" fill="#010101" fill-opacity=".3">${value}</text>\n    <text x="${x}" y="14">${value}</text>\n`
  );
  return svgFile({
    width,
    height,
    label: 'Open in Cellucid',
    body: `  <title>Open in Cellucid</title>\n  <clipPath id="round"><rect width="${width}" height="${height}" rx="3"/></clipPath>\n`
      + `  <g clip-path="url(#round)">\n    <rect width="${name}" height="${height}" fill="#374151"/>\n`
      + `    <rect x="${name}" width="${width - name}" height="${height}" fill="#111827"/>\n  </g>\n`
      + markPaths(centered('small', 14, 12, height / 2), colors.markOnDark)
      + '  <g fill="#ffffff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">\n'
      + `${text(46.5, 'Open in')}${text((name + width) / 2, 'Cellucid')}  </g>\n`,
  });
}

/** A PNG file of `parts`, each its contours and its color, over one another. */
const pictureOf = (parts, size) => pngOf(pixelsOf(parts.map(([contours, color]) => ({ coverage: coverageOf(contours, size), color })), size), size);

/** The mark alone on a clear square, from edge to edge. */
function markPng(side) {
  const { cell, light } = centered(side > 32 ? 'full' : 'small', side, side / 2, side / 2);
  return pictureOf([[cell, colors.mark], [light, colors.light]], { width: side, height: side });
}

/** A square that is the cell to its corners, the light on it as large as on a cell of `share` of its width. */
function filledPng(side, share) {
  const square = [[[0, 0, side, 0], [side, 0, side, side], [side, side, 0, side], [0, side, 0, 0]].map(([x0, y0, x1, y1]) => [x0, y0, x0, y0, x1, y1, x1, y1])];
  return pictureOf([[square, colors.mark], [centered('full', side * share, side / 2, side / 2).light, colors.light]], { width: side, height: side });
}

/** The logo as a picture `width` pixels wide on a clear ground. */
function logoPng(width, ink, mark = colors.mark) {
  const scale = width / WORDMARK.width;
  const { cell, light } = placedMark(WORDMARK.mark, scale, 0, 0);
  const parts = [[cell, mark], [light, colors.light], [placed(WORDMARK.letters, scale), ink]];
  return pictureOf(parts, { width, height: Math.round(WORDMARK.height * scale) });
}

const ICO_SIDES = [16, 24, 32, 48];

/** Each file this script writes, by its path in this repository. */
export const BRAND_FILES = Object.freeze({
  // The app's two themes; the documentation's too.
  'assets/img/cellucid-logo.svg': () => logoSvg(colors.ink),
  'assets/img/cellucid-logo-dark.svg': () => logoSvg(colors.inkOnDark, colors.markOnDark),
  // For a page that does not say whether its ground is light or dark: the
  // READMEs, which GitHub, PyPI, npm and CRAN show. The mark's color is
  // legible on both.
  'assets/brand/cellucid-logo-any-ground.svg': () => logoSvg(colors.mark),
  'assets/img/open-in-cellucid.svg': badgeSvg,
  // A browser's tab; `favicon.ico` where a browser reads no SVG there.
  'assets/img/favicon.svg': faviconSvg,
  'favicon.ico': () => icoOf(ICO_SIDES.map(markPng), ICO_SIDES),
  // An installed app's window and dock, and the AI apps' lists of plugins.
  'assets/img/android-chrome-192x192.png': () => markPng(192),
  'assets/img/android-chrome-512x512.png': () => markPng(512),
  // A home screen, which cuts the icon: iOS its corners, Android as each phone
  // likes, but never within the circle of four fifths of its width, where the
  // light of a cell as wide as the icon just fits.
  'assets/img/apple-touch-icon.png': () => filledPng(180, 0.92),
  'assets/img/maskable-icon-512x512.png': () => filledPng(512, 1),
});

/** What the owner enters by hand: a form's picture, by the name of the form, and the logo for slides and posters. */
const FOR_UPLOAD = Object.freeze({
  'google-sign-in-120.png': () => filledPng(120, 0.92),
  'microsoft-sign-in-215.png': () => filledPng(215, 0.92),
  'github-app-200.png': () => filledPng(200, 0.92),
  'directories-512.png': () => markPng(512),
  'logo-on-light.svg': () => logoSvg(colors.ink),
  'logo-on-dark.svg': () => logoSvg(colors.inkOnDark, colors.markOnDark),
  'logo-on-light-2400.png': () => logoPng(2400, colors.ink),
  'logo-on-dark-2400.png': () => logoPng(2400, colors.inkOnDark, colors.markOnDark),
  'mark.svg': () => svgFile({ width: 512, height: 512, label: 'Cellucid', body: markPaths(centered('full', 512, 256, 256), colors.mark) }),
});

/** Whether `held` shows what `made` shows: an SVG byte for byte, a picture pixel for pixel. */
function same(file, held, made) {
  if (file.endsWith('.svg')) return held.equals(made);
  const pictures = bytes => (file.endsWith('.ico') ? pngsOfIco(bytes) : [bytes]).map(pixelsOfPng);
  const [before, after] = [held, made].map(pictures);
  return before.length === after.length && after.every((picture, index) => (
    before[index] !== null && before[index].width === picture.width && Buffer.compare(before[index].pixels, picture.pixels) === 0
  ));
}

/** Those of `files` that do not show what the source draws: `[{file, bytes}]`, `bytes` what they should be. */
export function staleBrandFiles(root = ROOT, files = Object.keys(BRAND_FILES)) {
  return files.flatMap(file => {
    const bytes = Buffer.from(BRAND_FILES[file]());
    let held = null;
    try {
      held = readFileSync(path.join(root, file));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return held !== null && same(file, held, bytes) ? [] : [{ file, bytes }];
  });
}

if (wasStarted(import.meta)) {
  const [option, folder, ...more] = process.argv.slice(2);
  if (option === '--for-upload' && folder !== undefined && more.length === 0) {
    mkdirSync(folder, { recursive: true });
    for (const [file, make] of Object.entries(FOR_UPLOAD)) writeFileSync(path.join(folder, file), make());
    console.log(`${Object.keys(FOR_UPLOAD).length} pictures in ${folder}`);
  } else if (option === '--check' && folder === undefined) {
    const stale = staleBrandFiles();
    for (const { file } of stale) console.error(`${file} is not what ${BRAND_SOURCE} draws: run \`node scripts/generate-brand-files.mjs\`.`);
    process.exitCode = stale.length === 0 ? 0 : 1;
  } else if (option === undefined) {
    for (const { file, bytes } of staleBrandFiles()) {
      writeFileSync(path.join(ROOT, file), bytes);
      console.log(`wrote ${file}`);
    }
  } else {
    console.error('usage: node scripts/generate-brand-files.mjs [--check | --for-upload DIR]');
    process.exitCode = 2;
  }
}
