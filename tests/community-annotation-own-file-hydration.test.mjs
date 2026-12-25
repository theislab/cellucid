/**
 * Pulling hydrates local state from the user's own published file only when
 * that file holds something this device has not seen: a file whose SHA is the
 * one this session last published or pulled is already reflected locally, and
 * a vote retracted or a comment deleted since then must stay retracted.
 *
 * What a file says of a suggestion not read here yet is held with the rest:
 * only its proposer's deletion takes a vote or a comment away. So a new
 * device has the person's whole file from the moment it connects, whether it
 * Pulls or Publishes next.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { CommunityAnnotationSession } from '../assets/js/app/community-annotations/session.js';

const MY_PATH = 'annotations/users/ghid_42.json';
const OTHER_PATH = 'annotations/users/ghid_7.json';
const OTHERS_ID = 'ghid_7_remote-suggestion';
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_OTHER = 'c'.repeat(40);

function otherUserDocument(votes = {}) {
  return {
    version: 1,
    username: 'ghid_7',
    githubUserId: 7,
    login: 'reviewer',
    updatedAt: '2026-07-30T01:02:03.456Z',
    suggestions: {
      'cell_type:Alpha': [{
        id: 'ghid_7_remote-suggestion',
        label: 'T cell',
        proposedBy: 'ghid_7',
        proposedAt: '2026-07-30T01:02:03.456Z',
      }],
    },
    votes,
  };
}

/** One Pull's remote user files, folded for `session` as a Pull folds them. */
function remoteFiles(session, docs) {
  const files = session.createRemoteUserFiles();
  for (const doc of docs) files.add(doc);
  return files;
}

function pull(session, docs, remoteFileShas) {
  session.applyPulledRepositoryState({
    remoteUserFiles: remoteFiles(session, docs),
    moderationDocument: null,
    categoricalFieldKeys: ['cell_type'],
    fieldsToAnnotate: ['cell_type'],
    annotatableSettings: { cell_type: { minAnnotators: 1, threshold: 0.5 } },
    closedFields: [],
    datasetId: 'dataset',
    remoteFileShas,
  });
}

/** A browser nothing was pulled in yet. */
function newDevice(t) {
  const session = new CommunityAnnotationSession();
  session.setProfile({ username: 'ghid_42', githubUserId: 42, login: 'me' });
  session.setFieldCategories('cell_type', ['Alpha']);
  t?.after(() => dispose(session));
  return session;
}

function createSession() {
  const session = newDevice();
  pull(session, [otherUserDocument()], { [OTHER_PATH]: SHA_OTHER });
  return session;
}

function dispose(session) {
  if (session._saveTimer) clearTimeout(session._saveTimer);
}

/** Simulate a direct Publish: the file lands remotely at `sha`. */
function publish(session, sha) {
  const document = session.buildUserFileDocument({ githubUserId: 42 });
  session.setRemoteFileSha(MY_PATH, sha);
  return document;
}

test('a vote retracted after Publish stays retracted across the next Pull', (t) => {
  const session = createSession();
  t.after(() => dispose(session));

  session.vote('cell_type', 0, 'ghid_7_remote-suggestion', 'up');
  const published = publish(session, SHA_A);
  assert.deepEqual(published.votes, { 'ghid_7_remote-suggestion': 'up' });

  // Clicking the same arrow again removes the vote.
  session.vote('cell_type', 0, 'ghid_7_remote-suggestion', 'up');
  assert.equal(session.getMyVote('cell_type', 0, 'ghid_7_remote-suggestion'), null);

  pull(session, [otherUserDocument(), published], {
    [OTHER_PATH]: SHA_OTHER,
    [MY_PATH]: SHA_A,
  });

  assert.equal(session.getMyVote('cell_type', 0, 'ghid_7_remote-suggestion'), null);
  assert.deepEqual(session.getSuggestions('cell_type', 0)[0].upvotes, []);
  assert.deepEqual(
    session.buildUserFileDocument({ githubUserId: 42 }).votes,
    {}
  );
});

test('a comment deleted after Publish stays deleted across the next Pull', (t) => {
  const session = createSession();
  t.after(() => dispose(session));

  const created = session.addComment(
    'cell_type',
    0,
    'ghid_7_remote-suggestion',
    'oops, wrong cluster'
  );
  const commentId = typeof created === 'string' ? created : created.id;
  const published = publish(session, SHA_A);
  assert.equal(Object.keys(published.comments).length, 1);

  session.deleteComment('cell_type', 0, 'ghid_7_remote-suggestion', commentId);
  pull(session, [otherUserDocument(), published], {
    [OTHER_PATH]: SHA_OTHER,
    [MY_PATH]: SHA_A,
  });

  assert.deepEqual(session.getComments('cell_type', 0, 'ghid_7_remote-suggestion'), []);
  assert.deepEqual(
    session.buildUserFileDocument({ githubUserId: 42 }).comments,
    {}
  );
});

test('a file published from another device still hydrates this device', (t) => {
  const elsewhere = createSession();
  t.after(() => dispose(elsewhere));
  elsewhere.vote('cell_type', 0, 'ghid_7_remote-suggestion', 'down');
  const publishedElsewhere = publish(elsewhere, SHA_B);

  const session = createSession();
  t.after(() => dispose(session));
  pull(session, [otherUserDocument(), publishedElsewhere], {
    [OTHER_PATH]: SHA_OTHER,
    [MY_PATH]: SHA_B,
  });
  assert.equal(session.getMyVote('cell_type', 0, 'ghid_7_remote-suggestion'), 'down');

  // Once seen, that same file is no longer a source of new intent.
  session.vote('cell_type', 0, 'ghid_7_remote-suggestion', 'down');
  pull(session, [otherUserDocument(), publishedElsewhere], {
    [OTHER_PATH]: SHA_OTHER,
    [MY_PATH]: SHA_B,
  });
  assert.equal(session.getMyVote('cell_type', 0, 'ghid_7_remote-suggestion'), null);
});

test('the own-file hydration gate: a file this browser has not seen at its version is one to take in', () => {
  const session = createSession();
  try {
    session.setRemoteFileSha(MY_PATH, SHA_A);
    assert.equal(session.ownUserFileNeedsHydration({ [MY_PATH]: SHA_A }), false);
    assert.equal(session.ownUserFileNeedsHydration({ [MY_PATH]: SHA_B }), true);
    assert.equal(session.ownUserFileNeedsHydration({}), true);
  } finally {
    dispose(session);
  }
});

/** What of a file is the person's work: all of it but the time it was made. */
function workOf({ updatedAt: _made, datasets: _opened, ...work }) {
  return work;
}

/** The person's file from a device that worked: a vote and a comment on another's suggestion, one of their own voted, one deleted. */
function workedElsewhere(t) {
  const session = createSession();
  t.after(() => dispose(session));
  session.vote('cell_type', 0, OTHERS_ID, 'down');
  session.addComment('cell_type', 0, OTHERS_ID, 'Cd3e is absent');
  const own = session.addSuggestion('cell_type', 0, { label: 'NK cell' });
  const dropped = session.addSuggestion('cell_type', 0, { label: 'A slip' });
  session.deleteMySuggestion('cell_type', 0, dropped);
  return { file: publish(session, SHA_A), own };
}

test('a new device holds the whole of the person\'s file once connected: a Publish before any Pull loses nothing, and the first Pull shows it', (t) => {
  const { file, own } = workedElsewhere(t);
  const session = newDevice(t);
  session.takeInOwnFile({ doc: file, path: MY_PATH, sha: SHA_A });
  assert.deepEqual(workOf(session.buildUserFileDocument({ githubUserId: 42 })), workOf(file));
  // Taken back here before the Pull: the file's vote does not come back with it.
  session.vote('cell_type', 0, own, 'up');

  pull(session, [otherUserDocument(), file], { [OTHER_PATH]: SHA_OTHER, [MY_PATH]: SHA_A });
  const others = session.getSuggestions('cell_type', 0).find(entry => entry.id === OTHERS_ID);
  assert.deepEqual(others.downvotes, ['ghid_42']);
  assert.deepEqual(others.comments.map(comment => comment.text), ['Cd3e is absent']);
  assert.equal(session.getMyVote('cell_type', 0, OTHERS_ID), 'down');
  assert.equal(session.getMyVote('cell_type', 0, own), null);
  const { [own]: _takenBack, ...votes } = file.votes;
  assert.deepEqual(workOf(session.buildUserFileDocument({ githubUserId: 42 })), { ...workOf(file), votes });

  // Its place taken, it is a vote like any other: taken back, it stays so.
  session.vote('cell_type', 0, OTHERS_ID, 'down');
  pull(session, [otherUserDocument(), file], { [OTHER_PATH]: SHA_OTHER, [MY_PATH]: SHA_A });
  assert.equal(session.getMyVote('cell_type', 0, OTHERS_ID), null);
});

test('a newer version of the person\'s file says anew what waits for its suggestion', (t) => {
  const { file } = workedElsewhere(t);
  const session = newDevice(t);
  session.takeInOwnFile({ doc: file, path: MY_PATH, sha: SHA_A });
  session.takeInOwnFile({ doc: { ...file, votes: {} }, path: MY_PATH, sha: SHA_B });
  pull(session, [otherUserDocument(), { ...file, votes: {} }], { [OTHER_PATH]: SHA_OTHER, [MY_PATH]: SHA_B });
  assert.equal(session.getMyVote('cell_type', 0, OTHERS_ID), null);
});

test('a suggestion its proposer deleted takes the votes and comments on it along; one in a file that could not be read keeps them', (t) => {
  const { file } = workedElsewhere(t);
  const deletedThere = { ...otherUserDocument(), suggestions: {}, deletedSuggestions: { 'cell_type:Alpha': [OTHERS_ID] } };
  const held = session => {
    const { votes, comments } = session.buildUserFileDocument({ githubUserId: 42 });
    return [votes[OTHERS_ID] ?? null, comments[OTHERS_ID]?.length ?? 0];
  };
  for (const [device, start] of [
    ['new', () => { const session = newDevice(t); session.takeInOwnFile({ doc: file, path: MY_PATH, sha: SHA_A }); return session; }],
    ['pulled before', () => { const session = newDevice(t); pull(session, [otherUserDocument(), file], { [OTHER_PATH]: SHA_OTHER, [MY_PATH]: SHA_A }); return session; }],
  ]) {
    const session = start();
    // The other's file is left out of this Pull, or the kept files are gone: the suggestion is not known, not deleted.
    pull(session, [file], { [MY_PATH]: SHA_A });
    assert.deepEqual(held(session), ['down', 1], `${device}: left out of a Pull`);
    session.showLastPull(remoteFiles(session, []));
    assert.deepEqual(held(session), ['down', 1], `${device}: no kept files`);
    pull(session, [otherUserDocument(), file], { [OTHER_PATH]: SHA_OTHER, [MY_PATH]: SHA_A });
    assert.equal(session.getMyVote('cell_type', 0, OTHERS_ID), 'down', `${device}: read again`);
    pull(session, [deletedThere, file], { [OTHER_PATH]: SHA_B, [MY_PATH]: SHA_A });
    assert.deepEqual(held(session), [null, 0], `${device}: deleted by its proposer`);
  }
});

test('an own file a Pull left out is not recorded as taken in, so a Publish does not write over it', () => {
  const session = createSession();
  try {
    pull(session, [otherUserDocument()], { [OTHER_PATH]: SHA_OTHER, [MY_PATH]: SHA_A });
    assert.deepEqual(session.getRemoteFileShas(), {});
    assert.equal(session.ownUserFileNeedsHydration({ [MY_PATH]: SHA_A }), true);
  } finally {
    dispose(session);
  }
});
