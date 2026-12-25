/**
 * The browser specs that need the real packages or a published sample: those
 * that ask for an interpreter of cellucid-python or cellucid-r
 * (`tests/browser/helpers/viewer-interpreters.mjs`), in their own text or in
 * any module of `tests/` they import, and those that open a sample of the
 * datasets' catalog (`skipWithoutSample`). A machine without them skips such a
 * test, so these specs also run where all of it is installed
 * (`CELLUCID_BROWSER_SET=packages`, the test workflow's `viewers` job).
 *
 * A rule and not a list: a new spec that asks is in the set by itself.
 *
 * @module scripts/lib/package-specs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const TESTS = new URL('../../tests/', import.meta.url);

const sources = new Map();
/** A module's text, read once. */
function sourceOf(module) {
  if (!sources.has(module.href)) sources.set(module.href, readFileSync(module, 'utf8'));
  return sources.get(module.href);
}

/**
 * The variables of the interpreters `entry` asks for (`viewerInterpreter`): in its own text or in any module of
 * `tests/` it imports, followed import by import, since a spec reaches the packages through a helper as often as by
 * itself.
 */
function interpretersAskedBy(entry) {
  const variables = new Set();
  const seen = new Set();
  const waiting = [entry];
  while (waiting.length > 0) {
    const module = waiting.pop();
    if (seen.has(module.href)) continue;
    seen.add(module.href);
    const source = sourceOf(module);
    for (const [, variable] of source.matchAll(/\bviewerInterpreter\('([A-Z_]+)'/g)) variables.add(variable);
    // `from './x.mjs'`, `import './x.mjs'` and `import('./x.mjs')`. The app's modules lie outside `tests/` and ask for
    // none; a relative import the page runs (inside `page.evaluate`) names no file here.
    for (const [, , specifier] of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.\.?\/[^'"]+)\1/g)) {
      const imported = new URL(specifier, module);
      if (imported.href.startsWith(TESTS.href) && existsSync(imported)) waiting.push(imported);
    }
  }
  return [...variables].sort();
}

/**
 * The files of `folder` (under `tests/`) ending in `ending` that ask for an interpreter of the real Python or R
 * package, each with the variables it names.
 *
 * @param {string} folder - `browser/`, or '' for the contracts
 * @param {string} ending
 * @returns {{ file: string, variables: string[] }[]} `file` from the repository's root
 */
export function askingForPackages(folder, ending) {
  return readdirSync(new URL(folder, TESTS)).filter(name => name.endsWith(ending)).sort()
    .map(name => ({ file: `tests/${folder}${name}`, variables: interpretersAskedBy(new URL(`${folder}${name}`, TESTS)) }))
    .filter(({ variables }) => variables.length > 0);
}

/**
 * The browser specs that open a sample of the datasets' catalog: those that read it through one of its helpers, and
 * whether each says so by `skipWithoutSample`, the one way such a test may skip.
 *
 * @returns {{ file: string, says: boolean }[]}
 */
export function openingASample() {
  return readdirSync(new URL('browser/', TESTS)).filter(name => name.endsWith('.spec.mjs')).sort()
    .map(name => ({ name, source: sourceOf(new URL(`browser/${name}`, TESTS)) }))
    .filter(({ source }) => /from '\.\/helpers\/(?:datasets-host|pancreas-sample|suo-sample)\.mjs'/.test(source))
    .map(({ name, source }) => ({ file: `tests/browser/${name}`, says: /\bskipWithoutSample\(test, /.test(source) }));
}

/** Every spec of the set, from the repository's root, sorted. */
export const packageSpecs = () => [...new Set([...askingForPackages('browser/', '.spec.mjs'), ...openingASample()].map(({ file }) => file))].sort();
