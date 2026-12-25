/**
 * Every file that shows the logo is what `assets/brand/logo.json` draws
 * (`scripts/generate-brand-files.mjs`), and every icon a page or the manifest
 * names is one of them. The copies the packages hold are compared by
 * `shared-files-contract.test.mjs`.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';

import { BRAND_FILES, BRAND_SOURCE, staleBrandFiles } from '../scripts/generate-brand-files.mjs';
import { ROOT } from '../scripts/shared-files.mjs';
import { decodePng } from './browser/helpers/png-pixels.mjs';
import { parsePage } from './helpers/parsed-page.mjs';

const read = file => readFileSync(path.join(ROOT, file));
const { colors } = JSON.parse(read(BRAND_SOURCE));

const PAGES = ['index.html', '404.html', 'privacy.html', 'terms.html', 'accessibility.html', ...readdirSync(path.join(ROOT, 'assets/auth')).filter(file => file.endsWith('.html')).map(file => `assets/auth/${file}`)];

/** How far two colors stand apart (WCAG's contrast ratio). */
function contrast(...pair) {
  const [low, high] = pair.map(color => {
    const [r, g, b] = [1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16) / 255)
      .map(value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }).sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

test('every file with the logo shows what the source draws', () => {
  assert.deepEqual(staleBrandFiles().map(({ file }) => file), [], 'run `node scripts/generate-brand-files.mjs`, then `node scripts/sync-shared-files.mjs`');
});

test('a picture packed otherwise is the same picture, and one other pixel is not', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'cellucid-brand-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const icon = 'assets/img/apple-touch-icon.png';
  const stale = () => staleBrandFiles(root, [icon]).map(({ file }) => file);
  mkdirSync(path.join(root, path.dirname(icon)), { recursive: true });
  const bytes = read(icon);
  const end = bytes.length - 12;
  const repacked = change => {
    const rows = change(inflateSync(bytes.subarray(41, end - 4)));
    const packed = deflateSync(rows, { level: 1 });
    const length = Buffer.alloc(4);
    length.writeUInt32BE(packed.length);
    return Buffer.concat([bytes.subarray(0, 33), length, bytes.subarray(37, 41), packed, bytes.subarray(end - 4)]);
  };
  writeFileSync(path.join(root, icon), repacked(rows => rows));
  assert.notDeepEqual(readFileSync(path.join(root, icon)), bytes);
  assert.deepEqual(stale(), []);
  writeFileSync(path.join(root, icon), repacked(rows => { rows[1] ^= 1; return rows; }));
  assert.deepEqual(stale(), [icon]);
  rmSync(path.join(root, icon));
  assert.deepEqual(stale(), [icon], 'a file that is not there is made');
});

test('every icon the pages, the manifest and the connector name is drawn from the source', () => {
  const named = PAGES.flatMap(file => {
    const icons = parsePage(read(file).toString('utf8')).querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]');
    assert.ok(icons.length > 0, `${file} has an icon`);
    return icons.map(icon => icon.getAttribute('href').replace(/^\//, ''));
  });
  const connector = JSON.parse(read('relay/server.json')).icons.map(icon => new URL(icon.src).pathname.slice(1));
  const manifest = JSON.parse(read('site.webmanifest')).icons.map(icon => icon.src);
  for (const file of [...named, ...connector, ...manifest]) assert.ok(Object.hasOwn(BRAND_FILES, file), file);
});

test('a page keeps the logo\'s own room free before it is there', () => {
  const drawing = parsePage(read('assets/img/cellucid-logo.svg').toString('utf8')).querySelector('svg');
  const size = element => ['width', 'height'].map(name => element.getAttribute(name));
  assert.deepEqual(size(parsePage(read('assets/img/cellucid-logo-dark.svg').toString('utf8')).querySelector('svg')), size(drawing), 'the dark theme puts one in the other\'s room');
  for (const file of PAGES) {
    const logos = parsePage(read(file).toString('utf8')).querySelectorAll('img').filter(image => image.getAttribute('src').includes('cellucid-logo'));
    assert.ok(logos.length > 0, `${file} shows the logo`);
    for (const logo of logos) assert.deepEqual(size(logo), size(drawing), file);
  }
});

test('a phone cuts nothing off the light, and finds no clear pixel behind it', () => {
  for (const [file, circle] of [['assets/img/maskable-icon-512x512.png', 0.8], ['assets/img/apple-touch-icon.png', 1]]) {
    const { width, height, channels, pixels } = decodePng(read(file));
    assert.equal(channels, 3, `${file} is opaque`);
    let outside = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        // The cell has little blue: a pixel with much of it is the light's.
        const isLight = pixels[(y * width + x) * 3 + 2] > 128;
        if (isLight && Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) > circle * width / 2) outside += 1;
      }
    }
    assert.equal(outside, 0, file);
  }
});

test('the logo is legible on the grounds it is drawn for', () => {
  const [white, night] = ['#ffffff', '#0d1117'];
  assert.ok(contrast(colors.ink, white) > 7 && contrast(colors.inkOnDark, night) > 7);
  // The cell, and the letters in its color on a page that names no ground.
  assert.ok(contrast(colors.mark, white) > 3 && contrast(colors.mark, night) > 3);
  for (const cell of [colors.mark, colors.markOnDark]) assert.ok(contrast(cell, colors.light) > 3, cell);
});
