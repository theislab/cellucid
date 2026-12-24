#!/usr/bin/env node
/**
 * Opens the PDFs the app writes in readers that are not ours, and holds what
 * they draw against the browser's drawing of the same figure's SVG.
 *
 * The figures are pairs of an SVG and a PDF in one folder, which the browser
 * specs that save one write there (`tests/browser/helpers/figure-files.mjs`):
 *
 *   CELLUCID_FIGURE_FILES=/tmp/figures npm run test:browser -- --project=chromium \
 *     analysis-picture.spec.mjs figure-export.spec.mjs figure-page.spec.mjs
 *   node scripts/check-figure-pdf.mjs /tmp/figures [--dpi 600] [--drawings]
 *
 * For each pair:
 *   - qpdf reads the whole file and finds no fault (`qpdf --check`);
 *   - Poppler, MuPDF and Ghostscript each draw it and say nothing on their
 *     error output;
 *   - Poppler reads every text of the SVG in it, as a person who searches or
 *     copies does;
 *   - each reader's picture is Chromium's of the SVG: of either picture, at
 *     most `APART` of the pixels have a color outside the range of colors the
 *     other has within `NEAR` of the same place. An edge between two colors is
 *     blended by one reader and set on whole pixels by another: a blend of the
 *     two is no other color. Where two fills touch, each reader blends the one
 *     row of pixels they share with what is under both: a row of one pixel is
 *     not counted. The thinnest line of a figure, half a px, is three at 600 dpi.
 *
 * It prints a line a figure and ends with 1 where any of them fails.
 * `--drawings` keeps the pictures beside the pairs. The readers are found on
 * `PATH`, or in the folder `CELLUCID_PDF_READERS` names (the server's layer
 * `figure-pdf-ref`); a reader that is not there is a failure, not a skip.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { chromium } from '@playwright/test';

import { decodePng } from '../tests/browser/helpers/png-pixels.mjs';
import { browserLaunchOptions } from './lib/browser-launch.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { dpi: { type: 'string', default: '600' }, drawings: { type: 'boolean', default: false } } });
const folder = positionals[0];
const dpi = Number(values.dpi);
if (folder === undefined || !(dpi > 0)) {
  console.error('Usage: node scripts/check-figure-pdf.mjs FOLDER [--dpi 600] [--drawings]');
  process.exit(2);
}

/** A channel's difference that is another color, not the rounding of a blend. */
const COLOR = 12;
/** How far a reader may put an edge from where the browser puts it, in millimetres: each rounds a letter's stems and a thin line to its own pixels. */
const NEAR = 0.15;
/** The share of a figure's pixels that may differ all the same: half of what one lost gridline makes. */
const APART = 0.0005;

/** Runs a reader: what it printed, and what is wrong with its run (`null`: nothing). */
function run(name, args) {
  const own = process.env.CELLUCID_PDF_READERS;
  const env = own === undefined ? process.env : { ...process.env, PATH: `${own}${path.delimiter}${process.env.PATH}` };
  const { status, stdout, stderr, error } = spawnSync(name, args, { encoding: 'utf8', maxBuffer: 1 << 28, env });
  const said = `${error?.message ?? ''}${stderr ?? ''}`.trim();
  return { stdout, fault: status === 0 && said === '' ? null : `${name}: ${said === '' ? `ended with ${status}` : said.split('\n')[0]}` };
}

/** Each reader's picture of a PDF as a PNG at `out`. */
const DRAWN_BY = Object.freeze({
  poppler: (pdf, out) => run('pdftoppm', ['-singlefile', '-png', '-r', String(dpi), pdf, out.replace(/\.png$/, '')]),
  mupdf: (pdf, out) => run('mutool', ['draw', '-q', '-r', String(dpi), '-o', out, pdf]),
  ghostscript: (pdf, out) => run('gs', ['-q', '-dNOPAUSE', '-dBATCH', '-dSAFER', '-sDEVICE=png16m', `-r${dpi}`, '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', `-sOutputFile=${out}`, pdf]),
});

/** The share of the squares of two by two pixels of `a` whose colors are all outside what `b` has within `NEAR` of the same place, in any channel. */
function apart(a, b) {
  const [width, height] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
  const near = Math.ceil(NEAR / 25.4 * dpi);
  const outsides = new Uint8Array(width * height);
  let count = 0;
  for (let y = near; y < height - near; y += 1) {
    for (let x = near; x < width - near; x += 1) {
      const at = (y * a.width + x) * a.channels;
      const same = (y * b.width + x) * b.channels;
      let outside = false;
      for (let channel = 0; channel < 3 && !outside; channel += 1) {
        const value = a.pixels[at + channel];
        if (Math.abs(value - b.pixels[same + channel]) <= COLOR) continue;
        let [low, high] = [255, 0];
        for (let dy = -near; dy <= near; dy += 1) {
          for (let dx = -near; dx <= near; dx += 1) {
            const other = b.pixels[same + (dy * b.width + dx) * b.channels + channel];
            if (other < low) low = other;
            if (other > high) high = other;
          }
        }
        outside = value < low - COLOR || value > high + COLOR;
      }
      if (!outside) continue;
      outsides[y * width + x] = 1;
      if (outsides[y * width + x - 1] + outsides[(y - 1) * width + x] + outsides[(y - 1) * width + x - 1] === 3) count += 1;
    }
  }
  return count / (width * height);
}

/** A text without the spaces between its words and the marks of its direction: readers put their own. */
const packed = text => text.normalize('NFC').replace(/[\s\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, '');
/** What of a text is read in one piece: the whole, or each word where some run from right to left, as readers put those words in an order of their own. */
const pieces = text => (/[\u0590-\u08ff]/.test(text) ? text.split(/[\s\p{P}]+/u) : [text]).map(packed).filter(piece => piece !== '');

async function main() {
  const names = (await readdir(folder)).filter(name => name.endsWith('.pdf')).map(name => name.slice(0, -4)).sort();
  if (names.length === 0) throw new Error(`${folder} holds no PDF`);
  const drawings = values.drawings ? folder : await mkdtemp(path.join(os.tmpdir(), 'figure-pdf-'));
  // Letters as a printer sets them: where the font's own widths put them, in one color, not in a screen's colored thirds of a pixel.
  const browser = await chromium.launch(browserLaunchOptions('chromium', { args: ['--font-render-hinting=none', '--enable-font-subpixel-positioning', '--disable-lcd-text'] }));
  let failed = 0;
  try {
    const page = await browser.newPage({ deviceScaleFactor: dpi / 96 });
    for (const name of names) {
      const pdf = path.join(folder, `${name}.pdf`);
      const svg = await readFile(path.join(folder, `${name}.svg`), 'utf8');
      const faults = [];
      const checked = run('qpdf', ['--check', pdf]);
      if (checked.fault !== null) faults.push(checked.fault);

      await page.setContent(`<body style="margin:0;background:#fff">${svg.replace(/^<\?xml[^>]*>/, '')}</body>`);
      const { box, texts } = await page.evaluate(() => {
        const root = document.querySelector('svg');
        root.style.display = 'block';
        const { width, height } = root.getBoundingClientRect();
        const seen = text => { const { fill, fillOpacity } = getComputedStyle(text); return fill !== 'none' && Number(fillOpacity) > 0; };
        return { box: { width: Math.ceil(width), height: Math.ceil(height) }, texts: [...root.querySelectorAll('text')].filter(seen).map(text => text.textContent) };
      });
      await page.setViewportSize(box);
      const drawn = await page.screenshot({ clip: { x: 0, y: 0, ...box } });
      if (values.drawings) await writeFile(path.join(folder, `${name}.browser.png`), drawn);
      const reference = decodePng(drawn);

      const read = run('pdftotext', ['-raw', '-enc', 'UTF-8', pdf, '-']);
      if (read.fault !== null) faults.push(read.fault);
      // Each text is found once for every time the figure holds it: a longer one first, or a short one would be found within it.
      let unread = packed(read.stdout ?? '');
      const missing = texts.flatMap(pieces).sort((a, b) => b.length - a.length).filter(text => {
        const at = unread.indexOf(text);
        if (at >= 0) unread = `${unread.slice(0, at)}\n${unread.slice(at + text.length)}`;
        return at < 0;
      });
      if (missing.length > 0) faults.push(`Poppler does not read ${missing.length} of ${texts.length} texts, "${missing[0]}" first`);

      const shares = [];
      for (const [reader, draw] of Object.entries(DRAWN_BY)) {
        const out = path.join(drawings, `${name}.${reader}.png`);
        const { fault } = draw(pdf, out);
        if (fault !== null) { faults.push(fault); continue; }
        const picture = decodePng(await readFile(out));
        // The browser's window is whole CSS px.
        const px = Math.ceil(dpi / 96);
        if (Math.abs(picture.width - reference.width) > px || Math.abs(picture.height - reference.height) > px) faults.push(`${reader} draws ${picture.width} × ${picture.height} pixels, the browser ${reference.width} × ${reference.height}`);
        const share = Math.max(apart(reference, picture), apart(picture, reference));
        shares.push(`${reader} ${(share * 100).toFixed(3)} %`);
        if (share > APART) faults.push(`${reader}'s picture is not the browser's: ${(share * 100).toFixed(2)} % of its pixels`);
      }
      console.log(`${faults.length === 0 ? 'ok  ' : 'FAIL'} ${name}: ${texts.length} texts; ${shares.join(', ')}${faults.map(fault => `\n     ${fault}`).join('')}`);
      if (faults.length > 0) failed += 1;
    }
  } finally {
    await browser.close();
  }
  console.log(`${names.length - failed} of ${names.length} figures pass at ${dpi} dpi${values.drawings ? `; their drawings are in ${folder}` : ''}`);
  return failed === 0 ? 0 : 1;
}

process.exitCode = await main();
