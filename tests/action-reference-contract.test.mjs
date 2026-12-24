/**
 * The action reference page of the docs (`scripts/generate-action-reference.mjs`)
 * lists every action of the catalog, and the page in the docs tree is what
 * the generator writes from this checkout's catalog: an action added,
 * renamed or given another parameter fails here until the page is
 * regenerated. A step's action shows its timeline label; an action recorded
 * as another (`recordedAs`) makes no step of its own, so it names the action
 * it is recorded as, whose section shows the label its step has. The page
 * lives in the shared docs site (CELLUCID_PYTHON_DOCS,
 * else the sibling `cellucid-python/docs`); without that tree the comparison
 * is skipped, and fails where siblings are required.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import {
  actionReferencePath, renderActionReference,
} from '../scripts/generate-action-reference.mjs';
import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { defineAction } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { DOMAIN_IDS } from '../assets/js/app/actions/domains.js';
import { forCallers } from '../assets/js/app/actions/schema.js';

test('the reference lists every action of the catalogue once, each under its group, and every domain', () => {
  const text = renderActionReference();
  const headings = [...text.matchAll(/^### `([^`]+)`$/gm)].map(match => match[1]);
  const types = getActionCatalog().list().map(definition => definition.type);
  assert.deepEqual([...headings].sort(), [...types].sort(), 'one section per action type, no other');
  for (const type of types) {
    const definition = getActionCatalog().get(type);
    const section = text.slice(text.indexOf(`### \`${type}\``)).split(/\n### /)[0];
    const group = text.slice(0, text.indexOf(`### \`${type}\``)).match(/^## (.+)$/gm).at(-1);
    assert.equal(group, `## ${definition.group}`, `${type} is listed under its group`);
    for (const name of Object.keys(forCallers(definition.params).properties ?? {})) {
      assert.ok(section.includes(`| \`${name}\` |`), `${type}: its parameter ${name} is in its table`);
    }
    if (definition.effect === 'read') {
      for (const name of Object.keys(definition.result.properties ?? {})) {
        assert.ok(section.includes(`| \`${name}\` |`), `${type}: the field ${name} it returns is in its table`);
      }
    } else {
      assertStepShown(text, section, definition);
    }
  }
  for (const id of DOMAIN_IDS) assert.ok(text.includes(`| \`${id}\` |`), `the domain ${id} is listed`);
  assert.equal(renderActionReference(), text, 'the same catalogue gives the same page');
});

/** Its section names how its step reads: its own label, or the action it is recorded as and that one's label. */
function assertStepShown(text, section, definition) {
  const { type, recordedAs } = definition;
  assert.match(section, /^Pseudocode: `.+`$/m, `${type} shows its pseudocode`);
  if (recordedAs === null) {
    assert.match(section, /^Timeline label: \S.*$/m, `${type} shows its label`);
    return;
  }
  assert.ok(section.includes(`- Recorded as `) && section.includes(`(\`${recordedAs}\`): its step is that action's`), `${type} names the action it is recorded as`);
  assert.doesNotMatch(section, /^Timeline label:/m, `${type} makes no step of its own, so it shows no label of its own`);
  const target = text.slice(text.indexOf(`### \`${recordedAs}\``)).split(/\n### /)[0];
  assert.match(target, /^Timeline label: \S.*$/m, `${recordedAs}, which ${type} is recorded as, shows the label of its step`);
}

test('an action added to the catalogue is a new section of the reference', () => {
  const added = defineAction({
    type: 'example.added',
    title: 'An added action',
    summary: 'What a new area would add.',
    group: 'Example',
    params: { type: 'object', additionalProperties: false, properties: { name: { type: 'string', minLength: 1, examples: ['a'] } } },
    touches: ['settings'],
    reads: [], effect: 'view',
    describe: p => `Did ${p.name ?? 'it'}`,
    code: p => `do(${JSON.stringify(p.name ?? null)})`,
  });
  // One that names what it acts on in this page's terms, recorded as the first.
  const recorded = defineAction({
    type: 'example.added-by-name',
    title: 'An added action by a name',
    summary: 'What a new area would resolve into the first.',
    group: 'Example',
    recordedAs: 'example.added',
    params: { type: 'object', additionalProperties: false, properties: { ref: { type: 'integer', minimum: 1, examples: [1] } } },
    touches: ['settings'],
    reads: [], effect: 'view',
    describe: p => `Did the one named ${p.ref ?? 'here'}`,
    code: p => `do_named(${p.ref ?? 'null'})`,
  });
  const text = renderActionReference([...ACTION_DEFINITIONS, added, recorded]);
  assert.match(text, /^## Example\n\n### `example\.added`$/m);
  assert.notEqual(text, renderActionReference(), 'the page changes with the catalogue');
  for (const definition of [added, recorded]) {
    assertStepShown(text, text.slice(text.indexOf(`### \`${definition.type}\``)).split(/\n### /)[0], definition);
  }
});

test('the docs page is what the generator writes from this catalogue', t => {
  const target = actionReferencePath();
  if (skipAbsentSibling(t, existsSync(pythonDocsRoot()), `no docs tree at ${pythonDocsRoot()} (set CELLUCID_PYTHON_DOCS)`)) return;
  assert.equal(
    readFileSync(target, 'utf8'),
    renderActionReference(),
    `${target} is stale: run node scripts/generate-action-reference.mjs (an action was added, renamed or changed)`,
  );
});
