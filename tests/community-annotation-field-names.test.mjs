// Community annotation keys a field and its categories on the dataset's
// names, never on a local rename: a rename, a history jump, a session or the autosave never
// moves a vote or a suggestion in the shared repository. "Manage annotation" starts on a
// categorical obs column, never on a column of an obsm frame.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  annotationCategories, annotationFieldKey, fieldByAnnotationKey,
} from '../assets/js/app/community-annotations/field-names.js';
import { manageAnnotationDefault } from '../assets/js/app/ui/modules/community-annotation/controls-panel.js';

test('a renamed field and category are keyed on the dataset\'s names', () => {
  const plain = { key: 'cluster', categories: ['alpha', 'beta'] };
  assert.equal(annotationFieldKey(plain), 'cluster');
  assert.deepEqual(annotationCategories(plain), plain.categories);

  const renamed = { key: 'Cell type', _originalKey: 'cell_type', categories: ['Alpha renamed', 'beta'], _originalCategories: ['alpha', 'beta'] };
  assert.equal(annotationFieldKey(renamed), 'cell_type');
  assert.deepEqual(annotationCategories(renamed), ['alpha', 'beta']);

  const state = { getFields: () => [{ key: 'gone', _isDeleted: true }, plain, renamed] };
  assert.deepEqual(fieldByAnnotationKey(state, 'cell_type'), { field: renamed, index: 2 });
  assert.equal(fieldByAnnotationKey(state, 'Cell type'), null, 'a local name is no key in the repository');
});

test('"Manage annotation" starts on the obs column the view is colored by, else the first obs column; an obsm frame\'s column only when chosen', () => {
  const frame = column => ({ key: `meta[${column}]`, kind: 'category', categories: ['a', 'b'], obsm: { key: 'meta', column } });
  const renamed = { key: 'Cell type', _originalKey: 'cell_type', kind: 'category', categories: ['a'], obsm: null };
  const donor = { key: 'donor', kind: 'category', categories: ['d1', 'd2'], obsm: null };
  const score = { key: 'score', kind: 'continuous', obsm: null };
  const gone = { key: 'gone', kind: 'category', categories: ['x'], obsm: null, _isDeleted: true };
  // The frame's columns come first in the list, as a dataset whose obsm frame is read before obs lists them.
  const fields = [frame('cell_type'), frame('batch'), gone, score, renamed, donor];
  assert.equal(manageAnnotationDefault(fields, null), 'cell_type', 'the first obs column, by its key in the repository');
  assert.equal(manageAnnotationDefault(fields, donor), 'donor', 'the obs column the view is colored by');
  assert.equal(manageAnnotationDefault(fields, frame('batch')), 'cell_type', 'a view colored by a frame\'s column does not choose it');
  assert.equal(manageAnnotationDefault(fields, score), 'cell_type');
  // A dataset whose only categorical columns are a frame's: none is chosen, and the select says None.
  assert.equal(manageAnnotationDefault([frame('cell_type'), score, gone], null), null);
  assert.equal(manageAnnotationDefault([], null), null);
});
