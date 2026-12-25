#!/usr/bin/env node
/**
 * Keep the shape of the parameters of every action whose steps are recorded
 * (effect `state`, `view` or `layout`; a read or a move of the history
 * records no step, so it has no version), at the version it is at:
 *
 *   tests/fixtures/action-versions/<type>@<version>.json
 *     {type, version, params: <the shape of that version's params schema>}
 *
 * The shape is the schema without its words (`actionParamsShape` in
 * `app/actions/catalog.js`): rewording a description changes no parameter,
 * while a new, renamed or retyped parameter, another enumeration, bound or
 * default does. A step records its action's version (`Step.v`), and a step of
 * another version is shown, never applied again, so a changed shape must
 * bump the version. The drift test (`tests/action-versions-contract.test.mjs`)
 * fails
 *
 * - when an action's params shape differs from its version's file: a change
 *   of the parameters without a version bump (bump `version` in its
 *   definition and run this script, which writes the new version's file in
 *   place of the old one's);
 * - when a recorded action has no file at its version, or a file names an
 *   action, or a version, the catalog is not at.
 *
 * This script never writes over a file of the version an action is at, so
 * that version's shape stays what it was when the version was made.
 *
 *   node scripts/generate-action-versions.mjs            # write the missing files, remove those of other versions and removed actions
 *   node scripts/generate-action-versions.mjs --check    # exit 1 when a file is missing, stale or orphaned
 *
 * The files are canonical JSON (keys sorted, two-space indent, one trailing
 * newline), as the catalog is.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { actionParamsShape, createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { sortedKeys } from './generate-action-catalog.mjs';
import { relativePath } from './lib/relative-path.mjs';
import { wasStarted } from './lib/started.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ACTION_VERSIONS_DIR = path.join(ROOT, 'tests', 'fixtures', 'action-versions');

const FILE_PATTERN = /^(.+)@([1-9][0-9]*)\.json$/;

/** The file name of a version of an action. */
export function versionFileName(type, version) {
  return `${type}@${version}.json`;
}

/** Canonical text of a shape (what two versions are compared by). */
function shapeText(schema) {
  return JSON.stringify(sortedKeys(actionParamsShape(schema)));
}

/** The canonical text of the file of a recorded action at the version it is at. */
export function renderVersionFile(definition) {
  const record = { type: definition.type, version: definition.version, params: actionParamsShape(definition.params) };
  return `${JSON.stringify(sortedKeys(record), null, 2)}\n`;
}

/** Every kept file: `{name, type, version, record, text}` (`record` null when it is not JSON). */
export function readVersionFiles(dir = ACTION_VERSIONS_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(name => name.endsWith('.json')).sort().map(name => {
    const match = FILE_PATTERN.exec(name);
    const text = readFileSync(path.join(dir, name), 'utf8');
    let record = null;
    try {
      record = JSON.parse(text);
    } catch {
      record = null;
    }
    return { name, type: match?.[1] ?? null, version: match === null ? null : Number(match[2]), record, text };
  });
}

/**
 * What is wrong between the definitions and the kept files, one sentence
 * each (empty when they agree).
 *
 * @param {object[]} definitions - `defineAction` results
 * @param {{name: string, type: string|null, version: number|null, record: object|null, text: string}[]} files
 * @returns {string[]}
 */
export function versionProblems(definitions, files) {
  const catalog = createActionCatalog(definitions);
  const recorded = catalog.list().filter(definition => definition.version !== null);
  const problems = [];
  const byName = new Map(files.map(file => [file.name, file]));
  for (const definition of recorded) {
    const name = versionFileName(definition.type, definition.version);
    const current = byName.get(name);
    if (current === undefined) {
      problems.push(`${name} is missing: every recorded action keeps the shape of its parameters at its version (run node scripts/generate-action-versions.mjs)`);
    } else if (current.record?.params !== undefined && JSON.stringify(sortedKeys(current.record.params)) !== shapeText(definition.params)) {
      problems.push(`The parameters of "${definition.type}" changed at version ${definition.version}: bump its version to ${definition.version + 1} `
        + 'and run node scripts/generate-action-versions.mjs to keep the shape of the new version');
    }
  }
  for (const file of files) {
    if (file.type === null) { problems.push(`${file.name} is not named <type>@<version>.json`); continue; }
    if (!catalog.has(file.type) || catalog.get(file.type).version === null) {
      problems.push(`${file.name} names an action whose steps the catalog does not record (run node scripts/generate-action-versions.mjs to remove it)`);
      continue;
    }
    const definition = catalog.get(file.type);
    if (file.version !== definition.version) {
      problems.push(`${file.name} is not the version "${file.type}" is at (${definition.version}; run node scripts/generate-action-versions.mjs)`);
      continue;
    }
    const { record } = file;
    if (record === null || record.type !== file.type || record.version !== file.version || record.params === undefined || Object.keys(record).length !== 3) {
      problems.push(`${file.name} must hold its type, its version and its params shape, and nothing else`);
    }
  }
  return problems;
}

function main() {
  const flags = process.argv.slice(2);
  const unknown = flags.filter(flag => flag !== '--check');
  if (unknown.length > 0) throw new Error(`Unknown argument ${unknown[0]}; the only one is --check`);
  const catalog = createActionCatalog(ACTION_DEFINITIONS);
  const recorded = catalog.list().filter(definition => definition.version !== null);
  if (!flags.includes('--check')) {
    mkdirSync(ACTION_VERSIONS_DIR, { recursive: true });
    for (const file of readVersionFiles()) {
      if (file.type !== null && (!catalog.has(file.type) || catalog.get(file.type).version !== file.version)) {
        rmSync(path.join(ACTION_VERSIONS_DIR, file.name));
        console.log(`removed ${file.name} (its action is at another version, records no step, or is gone)`);
      }
    }
    let written = 0;
    for (const definition of recorded) {
      const target = path.join(ACTION_VERSIONS_DIR, versionFileName(definition.type, definition.version));
      if (existsSync(target)) continue;
      writeFileSync(target, renderVersionFile(definition));
      written += 1;
      console.log(`wrote   ${relativePath(ROOT, target)}`);
    }
    console.log(`${written} written, ${recorded.length} recorded actions`);
  }
  const problems = versionProblems(ACTION_DEFINITIONS, readVersionFiles());
  for (const problem of problems) console.log(problem);
  if (problems.length > 0) process.exitCode = 1;
}

if (wasStarted(import.meta)) main();
