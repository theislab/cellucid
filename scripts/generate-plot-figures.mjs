#!/usr/bin/env node
/**
 * Writes `tests/fixtures/plot-figures.json`: the plain figures of the plot
 * types a caller can add drawings to (`tests/helpers/plot-figures.mjs`), as
 * the plot types of a tree draw them. `tests/plot-types-contract.test.mjs`
 * holds this tree's plot types to it, so a drawing option that changes what
 * a plot without it draws fails there.
 *
 *   node scripts/generate-plot-figures.mjs [--root <checkout>] [--check]
 *
 * `--root`: the checkout whose plot types draw the figures (this one by
 * default); the fixture was written from `main`'s, before the drawing options
 * were added, and is written again only when a plain figure is meant to
 * change. `--check` writes nothing and exits 1 when the fixture differs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { plainFigures } from '../tests/helpers/plot-figures.mjs';

const args = process.argv.slice(2);
const check = args.includes('--check');
const rootAt = args.indexOf('--root');
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = rootAt === -1 ? here : path.resolve(args[rootAt + 1]);
const fixture = path.join(here, 'tests/fixtures/plot-figures.json');

const text = `${JSON.stringify({
  about: 'The traces and layout of each plot type a caller adds drawings to, drawn with none (scripts/generate-plot-figures.mjs).',
  figures: await plainFigures(pathToFileURL(`${root}${path.sep}`)),
}, null, 1)}\n`;
if (check) {
  let held = null;
  try {
    held = readFileSync(fixture, 'utf8');
  } catch {
    held = null;
  }
  if (held !== text) {
    console.error(`${path.relative(here, fixture)} is not what ${root === here ? 'this tree' : root} draws: run node scripts/generate-plot-figures.mjs`);
    process.exit(1);
  }
} else {
  writeFileSync(fixture, text);
  console.log(`wrote ${path.relative(here, fixture)} from ${root}`);
}
