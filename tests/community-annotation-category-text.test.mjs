/**
 * Coloring by a Loom `ClusterID` (integer categories, as velocyto writes it)
 * works in every dataset, connected to a repository or not: a legend that
 * handed the annotation session the numbers would fail with "Could not load
 * the field: [CommunityAnnotationSession] category at index 0 must be
 * nonblank". The repository keys categories by their text, as the legend
 * shows them; a field whose categories it cannot key is not open to it and is
 * still shown.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { annotationCategories, annotationKeyable, keyFieldCategories, unvotableNameReason } from '../assets/js/app/community-annotations/field-names.js';
import { CommunityAnnotationSession } from '../assets/js/app/community-annotations/session.js';

test('categories are keyed by their text: numbers and booleans as the legend shows them', () => {
  assert.deepEqual(annotationCategories({ key: 'ClusterID', categories: [0, 1, 2, 3] }), ['0', '1', '2', '3']);
  assert.deepEqual(annotationCategories({ key: 'flag', categories: [true, false] }), ['true', 'false']);
  // A rename keeps the dataset's labels, as text.
  assert.deepEqual(annotationCategories({ key: 'c', categories: ['early', 'one'], _originalCategories: [0, 1] }), ['0', '1']);
});

test('the session takes them; what it cannot key is said before it is asked', () => {
  const session = new CommunityAnnotationSession();
  assert.equal(session.setFieldCategories('ClusterID', annotationCategories({ key: 'ClusterID', categories: [0, 1, 2] })), true);
  assert.equal(annotationKeyable(['0', '1']), true);
  for (const bad of [['', 'a'], [' a', 'b'], ['a', 'a']]) {
    assert.equal(annotationKeyable(bad), false, JSON.stringify(bad));
    assert.throws(() => session.setFieldCategories('f', bad));
  }
});

test('a field is opened to the session as the repository keys it, and only when it can key it', () => {
  const session = new CommunityAnnotationSession();
  // Numbers, as a Loom ClusterID holds them: keyed by their text, under the dataset's field key.
  assert.deepEqual(keyFieldCategories(session, { key: 'ClusterID', categories: [0, 1, 2] }), ['0', '1', '2']);
  assert.equal(session.toBucketKey('ClusterID', 1), session.toBucketKey('ClusterID', '1'), 'category 1 is keyed as "1"');
  // A local rename: keyed on the dataset's names.
  assert.deepEqual(keyFieldCategories(session, { key: 'cell type', _originalKey: 'cell_type', categories: ['early', 'late'], _originalCategories: ['a', 'b'] }), ['a', 'b']);
  assert.equal(session.toBucketKey('cell_type', 1), session.toBucketKey('cell_type', 'b'));
  // Categories the repository cannot key: the session is not asked, and nothing throws.
  for (const categories of [['', 'a'], [' a', 'b'], ['a', 'a']]) {
    assert.equal(keyFieldCategories(session, { key: 'f', categories }), null, JSON.stringify(categories));
  }
  assert.equal(session.toBucketKey('f', 0), null, 'the session holds no category of f');
});

test('a field whose name has a space at an end is asked for as any other and open to no voting; opening it is refused', () => {
  const session = new CommunityAnnotationSession();
  const field = { key: 'Cell type ', categories: ['a', 'b'] };
  assert.equal(session.isFieldAnnotated('Cell type '), false);
  assert.equal(session.isFieldClosed('Cell type '), false);
  assert.equal(keyFieldCategories(session, field), null);
  assert.notEqual(unvotableNameReason('Cell type '), null);
  assert.equal(unvotableNameReason('Cell type'), null);
  assert.throws(() => session.setFieldAnnotated('Cell type ', true));
});
