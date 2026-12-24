/**
 * Action versions. Every action whose steps are recorded has a `version` of
 * its parameters (a read or a move of the history records no step and has
 * none); a step records the version it was made with (`Step.v`), and a step
 * of another version is shown, never applied again. Each recorded action
 * keeps the shape of its parameters at its version
 * (`tests/fixtures/action-versions/<type>@<version>.json`,
 * `scripts/generate-action-versions.mjs`): a params shape that changes
 * without a version bump fails here (rewording does not).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { catalogDocument, createActionCatalog, defineAction, isSteplessEffect, stepOfAnotherVersion } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { readVersionFiles, renderVersionFile, versionFileName, versionProblems } from '../scripts/generate-action-versions.mjs';

test('every recorded action keeps the shape of its parameters at its version, and no other file is kept', () => {
  const problems = versionProblems(ACTION_DEFINITIONS, readVersionFiles());
  assert.deepEqual(problems, [], problems.join('\n'));
  const files = readVersionFiles();
  const expected = createActionCatalog(ACTION_DEFINITIONS).list().filter(definition => definition.version !== null)
    .map(definition => versionFileName(definition.type, definition.version));
  assert.deepEqual(files.map(file => file.name).sort(), expected.sort(), 'one file per recorded action, at its version');
  for (const definition of createActionCatalog(ACTION_DEFINITIONS).list()) {
    assert.equal(definition.version === null, isSteplessEffect(definition.effect), `${definition.type}: versioned exactly when its steps are recorded`);
  }
});

const BASE = Object.freeze({
  type: 'test.color', title: 'Color', summary: 'Color by a field.', group: 'Test',
  params: { type: 'object', additionalProperties: false, required: ['field'], properties: { field: { type: 'string', minLength: 1 } } },
  touches: ['active-field'], reads: [], effect: 'view', describe: () => 'Colored', code: () => 'color()',
});

/** The same action, its `field` now `{source, key}`. */
const NEW_PARAMS = Object.freeze({
  type: 'object', additionalProperties: false, required: ['field'],
  properties: {
    field: {
      type: 'object', additionalProperties: false, required: ['source', 'key'],
      properties: { source: { enum: ['obs', 'var'] }, key: { type: 'string', minLength: 1 } },
    },
  },
});

function keptFile(definition) {
  const text = renderVersionFile(definition);
  return { name: versionFileName(definition.type, definition.version), type: definition.type, version: definition.version, record: JSON.parse(text), text };
}

test('a params schema changed without a version bump fails, naming what to do', () => {
  const v1 = defineAction(BASE);
  const kept = [keptFile(v1)];
  assert.deepEqual(versionProblems([v1], kept), []);
  // Rewording a description is no new version.
  const reworded = defineAction({ ...BASE, params: { ...BASE.params, properties: { field: { type: 'string', minLength: 1, description: 'The field.' } } } });
  assert.deepEqual(versionProblems([reworded], kept), []);
  // The parameters changed, the version did not.
  assert.deepEqual(versionProblems([defineAction({ ...BASE, params: NEW_PARAMS })], kept), [
    'The parameters of "test.color" changed at version 1: bump its version to 2 and run node scripts/generate-action-versions.mjs to keep the shape of the new version',
  ]);
  // Bumped: the new version needs its file, which takes the place of the old one's.
  const v2 = defineAction({ ...BASE, params: NEW_PARAMS, version: 2 });
  assert.deepEqual(versionProblems([v2], kept), [
    'test.color@2.json is missing: every recorded action keeps the shape of its parameters at its version (run node scripts/generate-action-versions.mjs)',
    'test.color@1.json is not the version "test.color" is at (2; run node scripts/generate-action-versions.mjs)',
  ]);
  assert.deepEqual(versionProblems([v2], [keptFile(v2)]), []);
  // Files of an action that is gone, of a version ahead of it, or holding more than its shape are named.
  assert.deepEqual(versionProblems([v1], [...kept, keptFile(v2)]), ['test.color@2.json is not the version "test.color" is at (1; run node scripts/generate-action-versions.mjs)']);
  assert.match(versionProblems([], kept)[0], /names an action whose steps the catalog does not record/);
  const padded = { ...kept[0], record: { ...kept[0].record, examples: [{ field: 'x' }] } };
  assert.deepEqual(versionProblems([v1], [padded]), ['test.color@1.json must hold its type, its version and its params shape, and nothing else']);
});

test('defineAction: version, checked; a step of another version is refused with one sentence', () => {
  assert.equal(defineAction(BASE).version, 1);
  assert.equal(defineAction(BASE).upgrade, undefined);
  assert.throws(() => defineAction({ ...BASE, upgrade: { 1: params => params } }), { code: 'action-unknown-field' });
  const read = { ...BASE, type: 'test.read', touches: [], effect: 'read', result: { type: 'object', additionalProperties: false, properties: {} } };
  assert.equal(defineAction(read).version, null, 'a read records no step: no version');
  assert.throws(() => defineAction({ ...read, version: 1 }), { code: 'action-version-stepless' });
  assert.throws(() => stepOfAnotherVersion(defineAction(read), 1), { code: 'action-version-stepless' });
  assert.throws(() => defineAction({ ...BASE, version: 0 }), { code: 'action-version' });
  const three = defineAction({ ...BASE, params: NEW_PARAMS, version: 3 });
  assert.equal(stepOfAnotherVersion(three, 3), null);
  assert.equal(stepOfAnotherVersion(three, 1),
    'It was recorded with an earlier Cellucid (version 1 of "test.color"; this one reads version 3), so it is shown and not applied again.');
  assert.equal(stepOfAnotherVersion(three, 4),
    'It was recorded with a newer Cellucid (version 4 of "test.color"; this one reads version 3), so it is shown and not applied again.');
  assert.equal(catalogDocument(createActionCatalog([three])).actions[0].version, 3, 'the catalogue (and its Python and R mirrors) carry the version');
});
