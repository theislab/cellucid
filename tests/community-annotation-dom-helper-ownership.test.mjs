/**
 * The community annotation interface's markup helpers have one home
 * (`app/ui/modules/community-annotation/dom.js`) and its string cleaner one
 * (`utils/clean-string.js`): no other module of the app declares one of them
 * again, nor does the community-annotation Worker (`annotation-worker/`), which
 * imports the app's helpers: copies could drift apart in silence. A rule over
 * the whole tree: the names are what the two modules export, and every module
 * is swept for a module-scope declaration of one of them.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import * as annotationDom from '../assets/js/app/ui/modules/community-annotation/dom.js';
import * as cleanString from '../assets/js/utils/clean-string.js';
import { sourceFiles } from './helpers/source-files.mjs';

/** For each of `names`, the modules that declare it at their top level, by path under `assets/js/` (one pass a module). */
function declaringModules(sources, names) {
  const alternatives = names.join('|');
  const declaration = new RegExp(`^(?:export )?(?:(?:async )?function\\*? (${alternatives})\\s*\\(|(?:const|let|var) (${alternatives})\\s*=)`, 'gm');
  const found = new Map(names.map(name => [name, new Set()]));
  for (const source of sources) {
    for (const match of source.text.matchAll(declaration)) found.get(match[1] ?? match[2]).add(source.file);
  }
  return found;
}

test('the annotation markup helpers and the string cleaner are each declared in their one home only', () => {
  const sources = [...sourceFiles('assets/js', { enter: name => name !== 'vendor' }), ...sourceFiles('annotation-worker')]
    .map(({ path, relative }) => ({ file: relative, text: readFileSync(path, 'utf8') }));
  const homes = [
    ['app/ui/modules/community-annotation/dom.js', Object.keys(annotationDom)],
    ['utils/clean-string.js', Object.keys(cleanString)],
  ];
  const copies = [];
  for (const [home, names] of homes) {
    assert.ok(names.length > 0, `${home} exports its helpers`);
    for (const [name, declaring] of declaringModules(sources, names)) {
      assert.ok(declaring.has(home), `${home} declares ${name}`);
      for (const file of declaring) if (file !== home) copies.push(`${file} declares ${name}() again (import it from ${home})`);
    }
  }
  assert.deepEqual(copies, []);
});
