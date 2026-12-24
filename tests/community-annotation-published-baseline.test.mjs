// What the person has published, what is not published yet, and an agent's
// votes and suggestions published alone: they write the file as published plus
// them, never the person's drafts; votes that change nothing write nothing.
// One call is one composed file, so one commit. What refuses such a call, and
// the vote it leaves in this browser.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearPublishedBaseline,
  differingMerges,
  ownUserFilePath,
  pendingChangesOf,
  pendingDetail,
  pendingLine,
  publishedBaseline,
  refusedTogether,
  repositoryBaseline,
  sameJson,
  setMyVote,
  setPublishedBaseline,
  setRepositoryBaseline,
  withChanges,
} from '../assets/js/app/ui/modules/community-annotation/published-baseline.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { assertUserDocument, composeUserFile } from '../assets/js/app/community-annotations/wire-contract.js';

const AT = '2026-07-29T00:00:00.000Z';
const NOW = '2026-11-05T12:00:00.000Z';
const SCOPE = { datasetId: 'pancreas', repoRef: 'team/labels@main', userId: 42 };

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}

function view(extra = {}) {
  return {
    version: 1, username: 'ghid_42', githubUserId: 42, login: 'tester', displayName: 'Tess', updatedAt: AT,
    suggestions: {
      'cell_type:alpha': [{ id: 'ghid_42_own', label: 'Alpha cell', proposedBy: 'ghid_42', proposedAt: AT, ontologyId: null, evidence: null, editedAt: null, markers: null }],
    },
    votes: { 'ghid_42_own': 'up', 'ghid_7_other': 'down' },
    ...extra,
  };
}

test('a vote alone is the published view plus that vote, nothing else', () => {
  const published = view();
  const who = { githubUserId: 42, login: 'tester', now: NOW };
  const up = withChanges(published, { ...who, votes: [{ suggestionId: 'ghid_7_other', direction: 'up' }] });
  assert.deepEqual(up.votes, { 'ghid_42_own': 'up', 'ghid_7_other': 'up' });
  assert.equal(up.updatedAt, NOW);
  assert.deepEqual(up.suggestions, published.suggestions, 'the suggestions stay as published');
  assert.equal(up.displayName, 'Tess', 'the profile stays as published');
  assertUserDocument(up, { path: '$ vote', filename: 'ghid_42.json' });

  const withdrawn = withChanges(published, { ...who, votes: [{ suggestionId: 'ghid_7_other', direction: null }] });
  assert.deepEqual(withdrawn.votes, { 'ghid_42_own': 'up' });

  // Already so: the view comes back unchanged, updatedAt included, so the
  // composed file equals the published one and nothing is written.
  const same = withChanges(published, { ...who, votes: [{ suggestionId: 'ghid_42_own', direction: 'up' }] });
  assert.equal(same, published);
  assert.equal(withChanges(published, { ...who }), published, 'no changes: unchanged');
});

test('many votes and suggestions are one composed file: the published view plus all of them, nothing else', () => {
  const published = view();
  const gamma = { id: 'ghid_42_g', label: 'Gamma cell', proposedBy: 'ghid_42', proposedAt: NOW, ontologyId: 'CL:0000173', evidence: 'Sst+', editedAt: null, markers: null };
  const delta = { id: 'ghid_42_d', label: 'Delta cell ✓ δ-Zelle', proposedBy: 'ghid_42', proposedAt: NOW, ontologyId: null, evidence: null, editedAt: null, markers: null };
  const next = withChanges(published, {
    githubUserId: 42, login: 'tester', now: NOW,
    votes: [
      { suggestionId: 'ghid_7_other', direction: 'up' },
      { suggestionId: 'ghid_42_own', direction: null },
      { suggestionId: 'ghid_9_third', direction: 'down' },
      // Already so: changes nothing, the rest still applies.
      { suggestionId: 'ghid_9_fourth', direction: null },
    ],
    suggestions: [{ bucket: 'cell_type:gamma', suggestion: gamma }, { bucket: 'cell_type:delta', suggestion: delta }],
  });
  assert.deepEqual(next.votes, { 'ghid_7_other': 'up', 'ghid_9_third': 'down', 'ghid_42_g': 'up', 'ghid_42_d': 'up' });
  assert.deepEqual(next.suggestions['cell_type:gamma'], [gamma]);
  assert.deepEqual(next.suggestions['cell_type:delta'], [delta]);
  assert.deepEqual(next.suggestions['cell_type:alpha'], published.suggestions['cell_type:alpha']);
  assert.equal(next.updatedAt, NOW);
  assert.equal(next.displayName, 'Tess', 'the profile stays as published');
  assertUserDocument(next, { path: '$ publication', filename: 'ghid_42.json' });
  // The input is never changed (the published view stays what GitHub holds).
  assert.deepEqual(published, view());
  // Composed again on the result (a retry after a conflict Pull): the same file, so no second write.
  assert.equal(withChanges(next, {
    githubUserId: 42, login: 'tester', now: '2027-01-01T00:00:00.000Z',
    votes: [{ suggestionId: 'ghid_7_other', direction: 'up' }, { suggestionId: 'ghid_42_own', direction: null }, { suggestionId: 'ghid_9_third', direction: 'down' }],
    suggestions: [{ bucket: 'cell_type:gamma', suggestion: gamma }, { bucket: 'cell_type:delta', suggestion: delta }],
  }), next);
});

test('a first vote of a person with no file makes a file of that vote and their login only', () => {
  const first = withChanges(null, { githubUserId: 42, login: 'tester', now: NOW, votes: [{ suggestionId: 'ghid_7_other', direction: 'down' }] });
  assert.deepEqual(first, {
    version: 1, username: 'ghid_42', githubUserId: 42, login: 'tester', updatedAt: NOW, suggestions: {}, votes: { 'ghid_7_other': 'down' },
  });
  const file = composeUserFile(null, 'pancreas', first, { path: 'annotations/users/ghid_42.json', filename: 'ghid_42.json' });
  assert.deepEqual(file.datasets.pancreas.votes, { 'ghid_7_other': 'down' });
});

test('what is not published is counted item by item against the published view', () => {
  const published = view();
  const local = view({
    displayName: 'Tess T.',
    votes: { 'ghid_42_own': 'up', 'ghid_7_other': 'up', 'ghid_42_new': 'down' },
    suggestions: {
      'cell_type:alpha': published.suggestions['cell_type:alpha'],
      'cell_type:gamma': [{ id: 'ghid_42_draft', label: 'Draft', proposedBy: 'ghid_42', proposedAt: NOW, ontologyId: null, evidence: null, editedAt: null, markers: null }],
    },
    comments: { 'ghid_7_other': [{ id: 'c1', text: 'why?', createdAt: NOW }] },
    deletedSuggestions: { 'cell_type:beta': ['ghid_7_gone'] },
  });
  const counts = pendingChangesOf({ local, published, settingsChanged: true, mergesChanged: 2 });
  assert.deepEqual(counts, { votes: 2, suggestions: 1, comments: 1, deletions: 1, profile: 1, settings: 1, merges: 2, total: 9 });
  assert.equal(pendingLine(counts), '9 changes not published');
  assert.equal(pendingDetail(counts), '2 votes, 1 suggestion, 1 comment, 1 deletion, 1 profile change, 1 repository setting change, 2 merges');

  assert.equal(pendingChangesOf({ local: published, published }).total, 0);
  assert.equal(pendingLine(pendingChangesOf({ local: published, published })), null);
  // Not known (no Pull since the cache was cleared): no count at all, never a wrong one.
  assert.equal(pendingChangesOf({ local, published: undefined }), null);
  // Nothing published yet: everything of the person's counts (1 suggestion, 2 votes, the profile).
  assert.equal(pendingChangesOf({ local: view(), published: null }).total, 4);
});

test('key order never makes two equal values differ', () => {
  assert.equal(sameJson({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }), true);
  assert.equal(sameJson({ a: 1 }, { a: 2 }), false);
  const merge = { bucket: 'cell_type:alpha', fromSuggestionId: 'x', intoSuggestionId: 'y', by: 'ghid_1', at: AT, note: null };
  assert.equal(differingMerges([merge], [{ ...merge }]), 0);
  assert.equal(differingMerges([merge], []), 1);
  assert.equal(differingMerges([{ ...merge, note: 'n' }], [merge]), 1);
});

test('the published view counts only while its SHA is the one the session knows', () => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = memoryStorage();
  try {
    const path = ownUserFilePath(42);
    assert.equal(path, 'annotations/users/ghid_42.json');
    assert.equal(publishedBaseline(SCOPE, {}), undefined, 'nothing kept: not known');
    setPublishedBaseline(SCOPE, { sha: 'a'.repeat(40), view: view() });
    assert.deepEqual(publishedBaseline(SCOPE, { [path]: 'a'.repeat(40) }), view());
    // Published from another device (a newer SHA), or the cache cleared (no SHA): not known.
    assert.equal(publishedBaseline(SCOPE, { [path]: 'b'.repeat(40) }), undefined);
    assert.equal(publishedBaseline(SCOPE, {}), undefined);
    // Nothing published yet is known too.
    setPublishedBaseline(SCOPE, { sha: null, view: null });
    assert.equal(publishedBaseline(SCOPE, {}), null);
    // Another scope keeps its own.
    assert.equal(publishedBaseline({ ...SCOPE, repoRef: 'team/other@main' }, {}), undefined);
  } finally {
    globalThis.localStorage = previous;
  }
});

test('the repository\'s settings and merges are kept beside the published view, each under its own SHA', () => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = memoryStorage();
  try {
    const [own, config, merges] = [ownUserFilePath(42), 'annotations/config.json', 'annotations/moderation/merges.json'];
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(letter => letter.repeat(40));
    const document = { version: 1, supportedDatasets: [] };
    const list = [{ bucket: 'cell_type:alpha', fromSuggestionId: 'x', intoSuggestionId: 'y', by: 'ghid_1', at: AT, note: null }];
    assert.deepEqual(repositoryBaseline(SCOPE, {}), { config: undefined, merges: undefined }, 'nothing kept: not known');
    setPublishedBaseline(SCOPE, { sha: a, view: view() });
    setRepositoryBaseline(SCOPE, { config: { sha: b, document }, merges: { sha: c, list } });
    assert.deepEqual(repositoryBaseline(SCOPE, { [config]: b, [merges]: c }), { config: document, merges: list });
    assert.deepEqual(repositoryBaseline(SCOPE, { [config]: d, [merges]: c }), { config: undefined, merges: list }, 'published since: that one is not known');
    assert.deepEqual(publishedBaseline(SCOPE, { [own]: a }), view(), 'the own file is not touched');
    // The person's own file could not be read: that alone is forgotten.
    clearPublishedBaseline(SCOPE);
    assert.equal(publishedBaseline(SCOPE, { [own]: a }), undefined);
    assert.deepEqual(repositoryBaseline(SCOPE, { [config]: b, [merges]: c }).merges, list);
    // A Publish writes one after the other: the one not given stays as kept.
    setRepositoryBaseline(SCOPE, { merges: { sha: d, list: [] } });
    assert.deepEqual(repositoryBaseline(SCOPE, { [config]: b, [merges]: d }), { config: document, merges: [] });
    // No merges file is known too; one that could not be read is not.
    setRepositoryBaseline(SCOPE, { config: { sha: b, document }, merges: { sha: null, list: [] } });
    assert.deepEqual(repositoryBaseline(SCOPE, { [config]: b }).merges, []);
    setRepositoryBaseline(SCOPE, { config: { sha: b, document }, merges: null });
    assert.equal(repositoryBaseline(SCOPE, { [config]: b }).merges, undefined);
  } finally {
    globalThis.localStorage = previous;
  }
});

test('a suggestion alone is the published view plus that suggestion and its upvote', () => {
  const published = view();
  const added = { id: 'ghid_42_new', label: 'Gamma cell', proposedBy: 'ghid_42', proposedAt: NOW, ontologyId: null, evidence: null, editedAt: null, markers: null };
  const next = withChanges(published, { githubUserId: 42, login: 'tester', suggestions: [{ bucket: 'cell_type:gamma', suggestion: added }], now: NOW });
  assert.deepEqual(next.suggestions['cell_type:gamma'], [added]);
  assert.deepEqual(next.suggestions['cell_type:alpha'], published.suggestions['cell_type:alpha']);
  assert.deepEqual(next.votes, { ...published.votes, 'ghid_42_new': 'up' });
  assertUserDocument(next, { path: '$ suggestion', filename: 'ghid_42.json' });
  assert.equal(withChanges(next, { githubUserId: 42, login: 'tester', suggestions: [{ bucket: 'cell_type:gamma', suggestion: added }], now: '2027-01-01T00:00:00.000Z' }), next, 'already there: unchanged');
  const first = withChanges(null, { githubUserId: 42, login: 'tester', suggestions: [{ bucket: 'cell_type:gamma', suggestion: added }], now: NOW });
  assert.deepEqual(Object.keys(first.suggestions), ['cell_type:gamma']);
});

test('changes refused for one kind of reason are refused by that kind, every one said', () => {
  const type = 'annotation.publish';
  const of = (what, code) => ({ what, error: new ActionRefused(`${code} here.`, { code, type }) });
  const exists = of('suggestion 1', 'community-suggestion-exists');
  const twice = of('suggestion 2', 'community-suggested-twice');
  const closed = of(null, 'community-voting-closed');
  assert.equal(exists.error.kind, twice.error.kind);
  assert.notEqual(exists.error.kind, closed.error.kind);

  const alike = refusedTogether([exists, twice], { type, changes: 2 });
  assert.deepEqual([alike.code, alike.kind, alike.type], [exists.error.code, exists.error.kind, type]);
  assert.equal(alike.message, 'suggestion 1: community-suggestion-exists here. suggestion 2: community-suggested-twice here. Nothing of this call was published.');

  const mixed = refusedTogether([closed, exists], { type, changes: 2 });
  assert.equal(mixed.code, 'community-several-refusals');
  assert.match(mixed.message, /^community-voting-closed here\. suggestion 1: /);

  assert.equal(refusedTogether([closed], { type, changes: 1 }).message, 'community-voting-closed here.');
});

test('a vote is set to what was asked whatever it is by then', () => {
  for (const standing of ['up', 'down', null]) {
    for (const direction of ['up', 'down', null]) {
      let mine = standing;
      // As the session's: the same direction again takes the vote back.
      const session = {
        getMyVoteDirect: () => mine,
        vote: (_field, _category, _id, given) => { mine = mine === given ? null : given; },
      };
      setMyVote(session, { fieldKey: 'cell_type', category: 'alpha', suggestionId: 'ghid_7_other', direction });
      assert.equal(mine, direction, `${standing} to ${direction}`);
    }
  }
});
