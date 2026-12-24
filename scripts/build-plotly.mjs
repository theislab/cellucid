// Plotly as the app ships it: `assets/external/plotly.min.js`, the pristine
// upstream bundle with Cellucid's local patches applied. The file is
// generated; a change to it is a change to a patch.
//
// - The upstream bundle is `plotly.min.js` of the npm package
//   `plotly.js-dist-min`, at the exact version `package.json` pins.
//   `npm ci` installs it after checking the tarball against the integrity
//   `package-lock.json` records; this build refuses an installed package
//   whose version is not the one pinned and locked. It reads no network.
// - A patch is a module of `scripts/plotly-patches/` (every `.mjs` file
//   there). Its `edits` each name an upstream text and the text that replaces
//   it; its `requires` name upstream texts its code copies or mirrors (a
//   label, the loop a module of the app lays points out by). Every one is
//   found in the pristine bundle exactly once, or the build fails naming the
//   patch and the text; no edit may overlap another or a required text. So a
//   patch never edits another's output, their order is no choice, and an
//   upgrade of Plotly that moves a text a patch needs fails here, not in a
//   plot.
// - The result starts with a comment naming the upstream and what each patch
//   does (its `summary`), before upstream's own, and must compile as a
//   script.
// - `--check` builds and compares byte for byte with the committed bundle;
//   no digest of either is kept.
//
//   node scripts/build-plotly.mjs [--check]

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Script } from 'node:vm';
import { parseArgs } from 'node:util';

import { wasStarted } from './lib/started.mjs';

/**
 * @typedef {{ upstream: string, patched: string }} PlotlyEdit
 *   An upstream text, found exactly once in the pristine bundle, and the text
 *   that replaces it.
 * @typedef {{ summary: string, edits: readonly PlotlyEdit[], requires?: readonly string[] }} PlotlyPatch
 *   One local change to Plotly: what it does, its edits, and the upstream
 *   texts its code relies on unchanged.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PLOTLY_PACKAGE = 'plotly.js-dist-min';
export const PLOTLY_BUNDLE = 'assets/external/plotly.min.js';
export const PATCHES_DIR = 'scripts/plotly-patches';

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

/** Why the build refuses, as the `code` of the error it throws. */
export const PLOTLY_BUILD_REFUSAL = Object.freeze({
  /** `package.json` pins no exact version. */
  NOT_PINNED: 'plotly-not-pinned',
  /** `package-lock.json` locks another version, or no integrity. */
  NOT_LOCKED: 'plotly-not-locked',
  /** No upstream package is installed. */
  NOT_INSTALLED: 'plotly-not-installed',
  /** The installed upstream is another version. */
  OTHER_VERSION: 'plotly-other-version',
  /** A patch has no summary or no edits, or an edit lacks one of its texts. */
  MALFORMED: 'plotly-patch-malformed',
  /** A text a patch edits or requires is not in the upstream bundle. */
  MISSING: 'plotly-text-missing',
  /** A text a patch edits or requires is in the upstream bundle more than once. */
  AMBIGUOUS: 'plotly-text-ambiguous',
  /** Two edits, or an edit and a required text, cover the same upstream text. */
  OVERLAP: 'plotly-patches-overlap',
});

/** An error the build refuses with: its words, its code and what it names (`patches`). */
const refusal = (code, words, details = {}) => Object.assign(new Error(words), { code, ...details });

/**
 * The pinned upstream: its version (pinned in `package.json`, locked in
 * `package-lock.json` and installed alike) and its bundle's text.
 * @returns {{ version: string, text: string }}
 */
export function upstreamPlotly(root = ROOT) {
  const pinned = readJson(join(root, 'package.json')).devDependencies?.[PLOTLY_PACKAGE];
  const locked = readJson(join(root, 'package-lock.json')).packages?.[`node_modules/${PLOTLY_PACKAGE}`];
  if (!pinned || !/^\d+\.\d+\.\d+$/.test(pinned)) {
    throw refusal(PLOTLY_BUILD_REFUSAL.NOT_PINNED, `package.json must pin ${PLOTLY_PACKAGE} to one exact version (found ${pinned ?? 'none'}).`);
  }
  if (locked?.version !== pinned || !locked.integrity) {
    throw refusal(PLOTLY_BUILD_REFUSAL.NOT_LOCKED, `package-lock.json must lock ${PLOTLY_PACKAGE} ${pinned} with its integrity (found ${locked?.version ?? 'none'}); run npm install.`);
  }
  const require = createRequire(join(root, 'package.json'));
  let manifest;
  try {
    manifest = require.resolve(`${PLOTLY_PACKAGE}/package.json`);
  } catch {
    throw refusal(PLOTLY_BUILD_REFUSAL.NOT_INSTALLED, `${PLOTLY_PACKAGE} is not installed; run npm ci.`);
  }
  const installed = readJson(manifest).version;
  if (installed !== pinned) {
    throw refusal(PLOTLY_BUILD_REFUSAL.OTHER_VERSION, `${PLOTLY_PACKAGE} ${installed} is installed, ${pinned} is pinned; run npm ci.`);
  }
  return { version: pinned, text: readFileSync(join(dirname(manifest), 'plotly.min.js'), 'utf8') };
}

/**
 * Every patch of the patches folder, by file name.
 * @returns {Promise<{ name: string, patch: PlotlyPatch }[]>}
 */
export async function plotlyPatches(root = ROOT) {
  const dir = join(root, PATCHES_DIR);
  const names = readdirSync(dir).filter(name => name.endsWith('.mjs')).sort();
  return Promise.all(names.map(async name => ({
    name,
    patch: (await import(pathToFileURL(join(dir, name)).href)).default,
  })));
}

/** Where `text` is in `upstream`, which must hold it exactly once; `name` is the patch that needs it. */
function onlyPlace(upstream, text, name, what) {
  const at = upstream.indexOf(text);
  if (text.length === 0 || at === -1) {
    throw refusal(PLOTLY_BUILD_REFUSAL.MISSING, `${name}: ${what} is not in the upstream bundle.`, { patches: [name] });
  }
  if (upstream.indexOf(text, at + 1) !== -1) {
    throw refusal(PLOTLY_BUILD_REFUSAL.AMBIGUOUS, `${name}: ${what} is in the upstream bundle more than once.`, { patches: [name] });
  }
  return at;
}

const shortText = text => JSON.stringify(text.length > 80 ? `${text.slice(0, 77)}...` : text);

/**
 * The upstream text with every patch's edits applied, each found in the
 * pristine text; throws when a text is missing, found twice, or overlapped.
 * @param {string} upstream
 * @param {{ name: string, patch: PlotlyPatch }[]} patches
 */
export function applyPatches(upstream, patches) {
  const spans = [];
  for (const { name, patch } of patches) {
    if (!patch || typeof patch.summary !== 'string' || patch.summary.trim() === '') {
      throw refusal(PLOTLY_BUILD_REFUSAL.MALFORMED, `${name} says nothing of what it does (its summary).`, { patches: [name] });
    }
    if (!Array.isArray(patch.edits) || patch.edits.length === 0) {
      throw refusal(PLOTLY_BUILD_REFUSAL.MALFORMED, `${name} has no edits.`, { patches: [name] });
    }
    for (const { upstream: text, patched } of patch.edits) {
      if (typeof text !== 'string' || typeof patched !== 'string') {
        throw refusal(PLOTLY_BUILD_REFUSAL.MALFORMED, `${name} has an edit without its two texts.`, { patches: [name] });
      }
      const at = onlyPlace(upstream, text, name, `the edit of ${shortText(text)}`);
      spans.push({ name, at, end: at + text.length, patched, edit: true });
    }
    for (const text of patch.requires ?? []) {
      const at = onlyPlace(upstream, text, name, `the required ${shortText(text)}`);
      spans.push({ name, at, end: at + text.length, edit: false });
    }
  }
  spans.sort((a, b) => a.at - b.at || a.end - b.end);
  // Every pair, not only neighbours: a long required text can cover an edit
  // past the span that starts next.
  for (let k = 0; k < spans.length; k++) {
    for (let j = k + 1; j < spans.length && spans[j].at < spans[k].end; j++) {
      const [before, after] = [spans[k], spans[j]];
      if (before.edit || after.edit) {
        throw refusal(PLOTLY_BUILD_REFUSAL.OVERLAP, `${before.name} and ${after.name} change the same upstream text (at ${after.at}).`, {
          patches: [before.name, after.name],
        });
      }
    }
  }
  let out = '';
  let from = 0;
  for (const span of spans) {
    if (!span.edit) continue;
    out += upstream.slice(from, span.at) + span.patched;
    from = span.end;
  }
  return out + upstream.slice(from);
}

/** `text` as comment lines of at most `width` characters, each starting with `lead`, later ones with `indent`. */
function commentLines(text, lead, indent, width = 80) {
  const lines = [];
  const prefix = () => (lines.length === 0 ? lead : indent);
  let words = [];
  for (const word of text.trim().split(/\s+/)) {
    if (words.length > 0 && `${prefix()}${words.join(' ')} ${word}`.length > width) {
      lines.push(prefix() + words.join(' '));
      words = [];
    }
    words.push(word);
  }
  lines.push(prefix() + words.join(' '));
  return lines;
}

/**
 * The comment the shipped bundle starts with, before upstream's own: where
 * the bundle comes from, that it is built, and what each patch does.
 * @param {string} version
 * @param {{ name: string, patch: PlotlyPatch }[]} patches
 */
export function bundleHeader(version, patches) {
  return [
    '/**',
    ...commentLines(
      `Cellucid's Plotly: plotly.min.js of the npm package ${PLOTLY_PACKAGE} ${version} with the local patches below, `
      + `built by scripts/build-plotly.mjs from ${PATCHES_DIR}/. Change a patch and build again; do not edit this file.`,
      ' * ', ' * ',
    ),
    ...patches.flatMap(({ name, patch }) => commentLines(`${name}: ${patch.summary}`, ' * - ', ' *   ')),
    ' */',
  ].join('\n') + '\n';
}

/** The shipped bundle's text, built from the pinned upstream and every patch. */
export async function buildPlotlyBundle(root = ROOT) {
  const { version, text } = upstreamPlotly(root);
  const patches = await plotlyPatches(root);
  const bundle = bundleHeader(version, patches) + applyPatches(text, patches);
  // A patch's text that is not a script fails here, not in a page.
  new Script(bundle, { filename: PLOTLY_BUNDLE });
  return bundle;
}

async function main() {
  // An option it does not know is refused: a misspelt `--check` would build over the shipped bundle.
  const { check } = parseArgs({ options: { check: { type: 'boolean', default: false } } }).values;
  let bundle;
  try {
    bundle = await buildPlotlyBundle();
  } catch (error) {
    // A refusal says what to change; anything else is a defect, with its stack.
    if (!Object.values(PLOTLY_BUILD_REFUSAL).includes(error?.code)) throw error;
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  const path = join(ROOT, PLOTLY_BUNDLE);
  if (check) {
    if (!readFileSync(path).equals(Buffer.from(bundle, 'utf8'))) {
      console.error(`${PLOTLY_BUNDLE} is not what the patches in ${PATCHES_DIR} build from upstream; run node scripts/build-plotly.mjs.`);
      process.exitCode = 1;
      return;
    }
    console.log(`${PLOTLY_BUNDLE}: as built.`);
    return;
  }
  writeFileSync(path, bundle);
  console.log(`${PLOTLY_BUNDLE} (${Buffer.byteLength(bundle)} bytes)`);
}

if (wasStarted(import.meta)) await main();
