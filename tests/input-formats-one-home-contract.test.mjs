/**
 * The input format registry (`assets/js/data/input-formats.js`) is the one
 * module that tests a file or folder name against a format's ending: every
 * other module asks it (`fileFormatOfName`, `folderFormatOfName`, ...), so a
 * format added to the registry is known everywhere a name is read. The
 * container packages under `formats/` name their own stores and are not
 * entry points.
 *
 * The entry points the app has are held to the registry by their behaviour
 * (`tests/input-formats-registry.test.mjs`). A module that tested a name on
 * its own would be one no such test knows, so this file finds it by reading
 * the text of every module. It runs in `npm test`, not in the core tier,
 * which holds no file that only reads the text of other files
 * (`scripts/test-suites.mjs`).
 */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { INPUT_FORMATS } from '../assets/js/data/input-formats.js';
import { relativePath } from '../scripts/lib/relative-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Every `.js` file below `assets/js`, relative to the repository. */
async function appModules(directory = path.join(ROOT, 'assets/js')) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await appModules(full));
    else if (entry.name.endsWith('.js')) found.push(relativePath(ROOT, full));
  }
  return found;
}

test('no module but the registry tests a name against a format ending', async () => {
  // An ending by its last part when that part is an ending of its own
  // (`.zarr.zip`: `zip`), else whole (`.rds.gz`: `rds.gz`, not every `.gz`).
  const all = [...new Set(INPUT_FORMATS.flatMap(format => Object.values(format.names).flat()))];
  const endings = all.map(name => {
    const last = name.slice(name.lastIndexOf('.'));
    // A dot inside an ending, written plain or escaped in a regular expression.
    return (all.includes(last) ? last : name).slice(1).replace(/\./g, '\\\\?\\.');
  });
  const ending = `(${endings.join('|')})`;
  // A name test: an endsWith/includes/startsWith call on an ending, or a
  // regular expression matching one.
  const rule = new RegExp(
    `(endsWith|includes)\\(\\s*['"\`][^'"\`]*\\.${ending}\\b|\\\\\\.${ending}\\b`,
    'i'
  );
  const offenders = [];
  for (const file of await appModules()) {
    if (file === 'assets/js/data/input-formats.js' || file.startsWith('assets/js/formats/')) continue;
    const lines = (await readFile(path.join(ROOT, file), 'utf8')).split('\n');
    lines.forEach((line, index) => {
      const code = line.replace(/^\s*(\*|\/\/).*$/, '');
      if (rule.test(code)) offenders.push(`${file}:${index + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], 'Ask data/input-formats.js instead');
});
