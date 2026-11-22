/**
 * The starting view of the dataset shown is restored one at a time
 * (`app/dataset/published-state.js`): the next dataset change stops the
 * restore under way before it publishes, and a restore begun after that (the
 * dataset it replaces still finishing its interface when the choice was made)
 * is stopped by the new publication and waited for by the new dataset's own
 * restore, which then runs; the earlier one ends as superseded.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createPublishedDatasetState } from '../assets/js/app/dataset/published-state.js';
import { cancelled } from '../assets/js/utils/abort.js';
import { promiseWithResolvers } from '../assets/js/utils/promise-resolvers.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';

test('a restore begun after the next change stopped the earlier ones is waited for by the next dataset\'s own, which then runs', async () => {
  const bytes = new TextEncoder().encode('a starting view');
  const descriptor = {
    datasetId: 'shown', identityId: 'shown', selectionRevision: 1, sessionBytes: bytes.length,
    sessionSha256: await sha256Hex(bytes), sessionUrl: 'https://example.test/shown.cellucid-session', sourceType: 'local-demo',
  };
  let revision = 1;
  const applied = [];
  const owner = createPublishedDatasetState({
    dataSourceManager: { getCurrentStateDescriptor: () => descriptor, getCurrentIdentityId: () => descriptor.identityId },
    sessionSerializer: {
      cancelRestoreAndWait: async () => {},
      restorePublishedDefaultState: async (blob, { signal }) => { applied.push({ bytes: blob.size, stopped: signal.aborted }); },
    },
    notifications: { error: () => assert.fail('a restore failed'), info() {} },
    getUi: () => ({ refreshUiAfterStateLoad: async () => {} }),
    getPublicationRevision: () => revision,
  });
  // The next change stops what is under way before it publishes: nothing is yet.
  await owner.cancelPublishedDatasetStateAndWait();
  // The dataset shown begins its restore after that; its read is slow to notice it was stopped.
  const read = promiseWithResolvers();
  const shownPublication = new AbortController();
  const shown = owner.restoreAdvertisedDatasetState({ requestStep: async () => { await read.promise; return bytes; }, signal: shownPublication.signal });
  // The next dataset is published, which ends the shown one's publication, and begins its own restore at once.
  revision = 2;
  descriptor.selectionRevision = 2;
  shownPublication.abort(cancelled('superseded', 'A newer dataset was published.'));
  const next = owner.restoreAdvertisedDatasetState({ requestStep: async () => bytes, signal: new AbortController().signal });
  read.resolve();
  assert.deepEqual(await shown, { status: 'superseded' });
  assert.deepEqual(await next, { status: 'ready-state-restored' });
  assert.deepEqual(applied, [{ bytes: bytes.length, stopped: false }], 'only the next dataset\'s view is applied');
});
