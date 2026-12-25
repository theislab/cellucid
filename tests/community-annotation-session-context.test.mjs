import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CommunityAnnotationSession,
} from '../assets/js/app/community-annotations/session.js';
import {
  toSessionStorageKey,
} from '../assets/js/app/community-annotations/cache-scope.js';

function createMemoryStorage() {
  const values = new Map();
  return {
    getItem(key) {
      const exactKey = String(key);
      return values.has(exactKey) ? values.get(exactKey) : null;
    },
    setItem(key, value) {
      values.set(String(key), String(value));
    },
    removeItem(key) {
      values.delete(String(key));
    },
  };
}

test(
  'an empty authenticated scope is valid to synchronous listeners and cancels the prior scope save',
  () => {
    const previousLocalStorage = globalThis.localStorage;
    const previousSessionStorage = globalThis.sessionStorage;
    const storage = createMemoryStorage();
    globalThis.localStorage = storage;
    globalThis.sessionStorage = storage;

    const firstScope = {
      datasetId: 'scope-transition',
      repoRef: 'owner/first@main',
      userId: 42,
    };
    const secondScope = {
      datasetId: 'scope-transition',
      repoRef: 'owner/second@main',
      userId: 42,
    };
    const session = new CommunityAnnotationSession();
    const synchronousProfiles = [];
    let integrityErrors = 0;
    try {
      session.setCacheContext(firstScope);
      session.setProfile({
        username: 'ghid_42',
        login: 'researcher',
        githubUserId: 42,
        displayName: 'Repo-scoped profile',
      });
      assert.notEqual(session._saveTimer, null);

      session.on('integrity:error', () => {
        integrityErrors += 1;
      });
      session.on('changed', ({ reason }) => {
        if (
          reason !== 'load' ||
          session.getRepoRef() !== secondScope.repoRef
        ) {
          return;
        }
        synchronousProfiles.push(session.getProfile());
        session._saveNow();
      });

      assert.doesNotThrow(() => session.setCacheContext(secondScope));
      assert.equal(session._saveTimer, null);
      assert.equal(integrityErrors, 0);
      assert.deepEqual(synchronousProfiles, [{
        username: 'ghid_42',
        login: '',
        githubUserId: 42,
        displayName: '',
        title: '',
        orcid: '',
        linkedin: '',
      }]);

      const firstPersisted = JSON.parse(
        storage.getItem(toSessionStorageKey(firstScope))
      );
      const secondPersisted = JSON.parse(
        storage.getItem(toSessionStorageKey(secondScope))
      );
      assert.equal(firstPersisted.profile.displayName, 'Repo-scoped profile');
      assert.deepEqual(secondPersisted.profile, synchronousProfiles[0]);
    } finally {
      if (session._saveTimer !== null) {
        clearTimeout(session._saveTimer);
      }
      session._scopeLock.release();
      if (previousLocalStorage === undefined) {
        delete globalThis.localStorage;
      } else {
        globalThis.localStorage = previousLocalStorage;
      }
      if (previousSessionStorage === undefined) {
        delete globalThis.sessionStorage;
      } else {
        globalThis.sessionStorage = previousSessionStorage;
      }
    }
  }
);

test('a scheduled save that fails is said once: a broken state in memory as broken, a refused write as not saved', () => {
  const previous = { localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage };
  try {
    for (const [fail, wanted] of [
      [session => { session._state.lastSyncAt = 7; }, ['integrity:error']],
      [(_session, storage) => { storage.setItem = () => { throw new Error('quota denied'); }; }, ['persistence:error']],
      [session => { session._scopeLock.release(); }, ['persistence:error']],
    ]) {
      const storage = createMemoryStorage();
      globalThis.localStorage = storage;
      globalThis.sessionStorage = createMemoryStorage();
      const session = new CommunityAnnotationSession();
      const said = [];
      try {
        session.setCacheContext({ datasetId: 'scheduled-save', repoRef: 'owner/repo@main', userId: 42 });
        for (const event of ['integrity:error', 'persistence:error']) session.on(event, () => said.push(event));
        fail(session, storage);
        session._runScheduledSave();
        assert.deepEqual(said, wanted);
      } finally {
        if (session._saveTimer !== null) clearTimeout(session._saveTimer);
        session._scopeLock.release();
      }
    }
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});

test('a pending debounced save is written when the page is hidden or unloaded', () => {
  const previous = {
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    window: globalThis.window,
    document: globalThis.document,
  };
  const storage = createMemoryStorage();
  const windowListeners = new Map();
  const documentListeners = new Map();
  const addTo = registry => (type, listener) => {
    if (!registry.has(type)) registry.set(type, []);
    registry.get(type).push(listener);
  };
  globalThis.localStorage = storage;
  globalThis.sessionStorage = storage;
  globalThis.window = {
    addEventListener: addTo(windowListeners),
    removeEventListener(type, listener) {
      const list = windowListeners.get(type) ?? [];
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    },
  };
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: addTo(documentListeners),
    removeEventListener() {},
  };
  const scope = {
    datasetId: 'flush-on-hide',
    repoRef: 'owner/repo@main',
    userId: 42,
  };
  const key = toSessionStorageKey(scope);
  const session = new CommunityAnnotationSession();
  try {
    session.setCacheContext(scope);
    const profile = displayName => session.setProfile({
      username: 'ghid_42',
      login: 'researcher',
      githubUserId: 42,
      displayName,
    });
    const persistedName = () =>
      JSON.parse(storage.getItem(key)).profile.displayName;

    profile('Before hide');
    assert.notEqual(session._saveTimer, null);
    globalThis.document.visibilityState = 'hidden';
    for (const listener of documentListeners.get('visibilitychange')) listener();
    assert.equal(session._saveTimer, null);
    assert.equal(persistedName(), 'Before hide');

    globalThis.document.visibilityState = 'visible';
    profile('Before unload');
    assert.notEqual(session._saveTimer, null);
    // The session's listener precedes the scope lock's release listener, so
    // the write still holds the lock it requires.
    const pagehide = windowListeners.get('pagehide');
    assert.ok(pagehide.length >= 2);
    const heldScopeKey = session._lockScopeKey;
    assert.equal(session._scopeLock.isHolding(heldScopeKey), true);
    for (const listener of [...pagehide]) listener();
    assert.equal(session._saveTimer, null);
    assert.equal(persistedName(), 'Before unload');
    assert.equal(session._scopeLock.isHolding(heldScopeKey), false, 'the page hiding releases the lock');
  } finally {
    if (session._saveTimer !== null) clearTimeout(session._saveTimer);
    session._scopeLock.release();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});

test('an own file taken in is kept and read back whole, a suggestion without markers and a vote on a suggestion not read here, and the scope stays valid', () => {
  // A person's file may hold a suggestion with no markers (they are
  // optional on the wire). Taken in from the file, kept, and read back when
  // the page opens again, it gained a `markers` key holding undefined, which
  // failed the state and disconnected the repository.
  const previousLocalStorage = globalThis.localStorage;
  const previousSessionStorage = globalThis.sessionStorage;
  const storage = createMemoryStorage();
  globalThis.localStorage = storage;
  globalThis.sessionStorage = storage;
  const scope = { datasetId: 'markers-optional', repoRef: 'owner/repo@main', userId: 42 };
  const own = {
    version: 1,
    username: 'ghid_42',
    githubUserId: 42,
    login: 'researcher',
    updatedAt: '2026-07-30T01:02:03.456Z',
    suggestions: {
      'cell_type:Alpha': [{ id: 'ghid_42_alpha-1', label: 'Alpha (mine)', proposedBy: 'ghid_42', proposedAt: '2026-07-30T01:02:03.456Z' }],
    },
    votes: { 'ghid_42_alpha-1': 'up', 'ghid_7_alpha-2': 'down' },
  };
  const sessions = [];
  const open = () => {
    const session = new CommunityAnnotationSession();
    sessions.push(session);
    let integrityErrors = 0;
    session.on('integrity:error', () => { integrityErrors += 1; });
    session.setCacheContext(scope);
    session.setProfile({ username: 'ghid_42', login: 'researcher', githubUserId: 42 });
    session.setFieldCategories('cell_type', ['Alpha']);
    return { session, errors: () => integrityErrors };
  };
  try {
    const first = open();
    first.session.mergeFromUserFiles([own], { preferLocalVotes: true, hydrateFromOwnFile: true });
    first.session._saveNow();
    first.session._scopeLock.release();

    const again = open();
    assert.equal(again.errors(), 0);
    assert.equal(again.session.getMyVote('cell_type', 'Alpha', 'ghid_42_alpha-1'), 'up');
    const [kept] = again.session.getSuggestions('cell_type', 'Alpha');
    assert.equal(kept.label, 'Alpha (mine)');
    assert.equal(Object.hasOwn(kept, 'markers') && kept.markers === undefined, false);
    // What it publishes next is a valid file.
    assert.deepEqual(again.session.buildUserFileDocument({ githubUserId: 42 }).votes, own.votes);
  } finally {
    for (const session of sessions) {
      if (session._saveTimer !== null) clearTimeout(session._saveTimer);
      session._scopeLock.release();
    }
    if (previousLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousLocalStorage;
    if (previousSessionStorage === undefined) delete globalThis.sessionStorage;
    else globalThis.sessionStorage = previousSessionStorage;
  }
});
