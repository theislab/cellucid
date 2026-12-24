import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { publishWebBuildVersion } from '../assets/js/app/ui/core/build-version.js';
import { parsePage } from './helpers/parsed-page.mjs';

const INDEX_URL = new URL('../index.html', import.meta.url);

function createDocument(buildIds, versions = ['0.9.6']) {
  const output = { textContent: '', title: '' };
  const versionOutput = { textContent: '', title: '' };
  const metas = {
    'meta[name="cellucid-web-build-id"]': buildIds,
    'meta[name="cellucid-version"]': versions,
  };
  return {
    output,
    versionOutput,
    querySelectorAll(selector) {
      assert.ok(selector in metas, selector);
      return metas[selector].map(value => ({
        getAttribute(name) {
          assert.equal(name, 'content');
          return value;
        },
      }));
    },
    getElementById(id) {
      if (id === 'web-build-version') return output;
      if (id === 'web-version') return versionOutput;
      assert.fail(`unexpected element ${id}`);
      return null;
    },
  };
}

test('footer publishes the one exact web build identity and the shared release version', () => {
  const documentOwner = createDocument(['2026-07-27.10'], ['1.2.3']);
  assert.equal(publishWebBuildVersion(documentOwner), '2026-07-27.10');
  assert.equal(documentOwner.output.textContent, '2026-07-27.10');
  assert.equal(documentOwner.output.title, 'Website build 2026-07-27.10');
  assert.equal(documentOwner.versionOutput.textContent, '1.2.3');
  assert.equal(documentOwner.versionOutput.title, 'Cellucid 1.2.3');
});

test('web build publication rejects missing, duplicate, and malformed identities', () => {
  assert.throws(
    () => publishWebBuildVersion(createDocument([])),
    { code: 'web-build-meta' },
  );
  assert.throws(
    () => publishWebBuildVersion(createDocument(['one', 'two'])),
    { code: 'web-build-meta' },
  );
  assert.throws(
    () => publishWebBuildVersion(createDocument(['bad build'])),
    { code: 'web-build-id' },
  );
  assert.throws(
    () => publishWebBuildVersion(createDocument(['2026-07-27.10'], [])),
    { code: 'web-build-meta' },
  );
  assert.throws(
    () => publishWebBuildVersion(createDocument(['2026-07-27.10'], ['v1'])),
    { code: 'web-build-version' },
  );
});

test('HTML owns visible build output and collapsed optional network/camera sections', async () => {
  const page = parsePage(await readFile(INDEX_URL, 'utf8'));
  // Empty in the page: `publishWebBuildVersion` writes both.
  for (const [id, label] of [['web-version', 'Cellucid version'], ['web-build-version', 'Website build version']]) {
    const output = page.getElementById(id);
    assert.deepEqual([output.tagName, output.getAttribute('aria-label'), output.textContent], ['span', label, ''], `#${id}`);
  }
  // The page declares the release version once, and the citation file declares the same one.
  const metas = page.querySelectorAll('meta[name="cellucid-version"]');
  assert.equal(metas.length, 1, 'the page declares the shared release version once');
  const citation = await readFile(new URL('../CITATION.cff', import.meta.url), 'utf8');
  const cited = citation.split('\n').find(line => line.startsWith('version:'))?.split(/\s+/)[1];
  assert.equal(metas[0].getAttribute('content'), cited);
  // Collapsed, and kept out of a session's state.
  for (const id of ['community-annotation-section', 'cinematic-camera-section']) {
    const section = page.getElementById(id);
    assert.ok(section.matches('details.accordion-section[data-state-serializer-skip="true"]') && !section.open, `#${id}`);
  }
});
