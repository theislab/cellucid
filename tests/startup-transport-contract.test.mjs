import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifySameOriginHealthAdvertisement,
  readExactTrueUrlFlag,
  readOptionalExactUrlParameter,
  resolveStartupUrlIntent,
  isRefusedLaunchLink,
  selectConnectedDatasetId,
  selectIntentDatasetId
} from '../assets/js/app/startup-url-intent.js';
import {
  normalizeStartupError,
  describeStartupFailure,
  publishStartupFailure,
  STARTUP_ISSUES_URL,
  STARTUP_REQUIREMENTS_URL,
  STARTUP_TROUBLESHOOTING_INDEX_URL,
  STARTUP_TROUBLESHOOTING_URL
} from '../assets/js/app/startup-failure.js';
import { DataSourceError } from '../assets/js/data/data-source.js';
import { STARTUP_STALL_CODE } from '../assets/js/app/startup-phase.js';
import { contextLostError } from '../assets/js/rendering/gl-errors.js';
import {
  DataSourceManager
} from '../assets/js/data/data-source-manager.js';
import { selectDataset } from './helpers/dataset-selection.mjs';
import { isExplainedFailure } from '../assets/js/data/data-source.js';
import { isSettledDataSourceFailure } from '../assets/js/app/ui/modules/dataset-connections.js';

function createFakeDocument() {
  const elements = new Map();
  const makeElement = tagName => ({
    tagName,
    id: '',
    textContent: '',
    style: {},
    dataset: {},
    attributes: new Map(),
    children: [],
    focusCalls: 0,
    focus() {
      this.focusCalls++;
    },
    setAttribute(name, value) {
      this.attributes.set(name, value);
    },
    append(...children) {
      this.children.push(...children);
    },
    appendChild(child) {
      this.children.push(child);
      if (child.id !== '') elements.set(child.id, child);
      return child;
    }
  });
  const body = makeElement('body');
  // The logo the page shows, at the address the build wrote.
  const logo = { getAttribute: name => (name === 'src' ? 'assets/img/cellucid-logo.svg?v=0123456789ab' : null) };
  return {
    body,
    querySelector: selector => (selector === '.sidebar-logo' ? logo : null),
    location: { pathname: '/', search: '?dataset=missing' },
    createElement: makeElement,
    getElementById(id) {
      return elements.get(id) ?? null;
    }
  };
}

/** The refusal of a link whose `name` parameter is written wrongly. */
const refusedParameter = name => error => error.code === 'launch-link-parameter' && error.details.parameter === name;

test('startup parameters reject duplicates, empty values, and boolean coercion', () => {
  assert.equal(
    readOptionalExactUrlParameter(
      new URLSearchParams('remote=https%3A%2F%2Fexample.test'),
      'remote'
    ),
    'https://example.test'
  );
  assert.equal(
    readOptionalExactUrlParameter(new URLSearchParams(''), 'remote'),
    null
  );
  assert.throws(
    () => readOptionalExactUrlParameter(
      new URLSearchParams('remote=a&remote=b'),
      'remote'
    ),
    refusedParameter('remote')
  );
  assert.throws(
    () => readOptionalExactUrlParameter(
      new URLSearchParams('remote='),
      'remote'
    ),
    refusedParameter('remote')
  );
  assert.throws(
    () => readOptionalExactUrlParameter(
      new URLSearchParams('remote=%20server'),
      'remote'
    ),
    refusedParameter('remote')
  );
  assert.equal(
    readExactTrueUrlFlag(
      new URLSearchParams('anndata=true'),
      'anndata'
    ),
    true
  );
  assert.throws(
    () => readExactTrueUrlFlag(
      new URLSearchParams('anndata=1'),
      'anndata'
    ),
    refusedParameter('anndata')
  );
});

test('whether an address names what to open is exact for catalog and user-served startup intents', async t => {
  const viewerHostConfig = {
    serverUrl: 'http://127.0.0.1:8765',
    viewerId: 'viewer-1',
    viewerToken: 'token-1'
  };

  for (const [name, search] of [
    ['bare catalog', ''],
    ['the samples of this site', 'source=local-demo'],
    ['remote lookalike', 'remotely=https%3A%2F%2Fserver.test'],
    ['data link lookalike', 'dataset_link=gh%3Aowner%2Frepo'],
    ['Viewer host lookalike', 'viewerHostMode=true'],
  ]) {
    await t.test(`${name} names nothing`, () => {
      const intent = resolveStartupUrlIntent(
        new URLSearchParams(search),
        null
      );
      assert.equal(intent.namesWhatToOpen, false);
    });
  }

  for (const [name, search, config] of [
    [
      'explicit remote URL',
      'remote=http%3A%2F%2F127.0.0.1%3A8765',
      null
    ],
    ['a catalog of its own', 'sampleCatalog=https%3A%2F%2Fdata.test%2Fanndata%2F', null],
    ['explicit Suo sample', 'dataset=suo', null],
    ['explicit local-demo sample', 'source=local-demo&dataset=suo', null],
    ['same-origin prepared server', 'source=remote', null],
    ['same-origin AnnData server', 'anndata=true', null],
    [
      'explicit data link',
      'data=gh%3Aowner%2Frepo%2Fexports',
      null
    ],
    [
      'authenticated Jupyter',
      'viewer=true&viewerId=viewer-1&viewerToken=token-1',
      viewerHostConfig
    ],
    [
      'authenticated Jupyter AnnData',
      'viewer=true&viewerId=viewer-1&viewerToken=token-1&anndata=true',
      viewerHostConfig
    ],
  ]) {
    await t.test(`${name} names what to open`, () => {
      const intent = resolveStartupUrlIntent(
        new URLSearchParams(search),
        config
      );
      assert.equal(intent.namesWhatToOpen, true);
    });
  }

  await t.test('Viewer host evidence is exact rather than truthy', () => {
    assert.throws(
      () => resolveStartupUrlIntent(
        new URLSearchParams(
          'viewer=true&viewerId=viewer-1&viewerToken=token-1'
        ),
        true
      ),
      { code: 'startup-host-evidence' }
    );
  });

  await t.test('a link Cellucid cannot read is refused as the link\'s, before anything is presented', () => {
    // Refused as the link's (said on its opening card, Cellucid running),
    // never as Cellucid failing to start.
    for (const [search, code, parameter] of [
      ['remote=http%3A%2F%2Fserver.test&source=local-demo', 'launch-link-conflict'],
      ['remote=http%3A%2F%2Fserver.test&data=x', 'launch-link-conflict'],
      ['data=x&source=local-demo', 'launch-link-conflict'],
      // The pair's own reason, before "an unknown source".
      ['data=x&source=link', 'launch-link-conflict'],
      ['anndata=true&source=local-demo', 'launch-link-conflict'],
      ['source=foo', 'launch-link-parameter', 'source'],
      ['source=jupyter', 'launch-link-parameter', 'source'],
      ['dataset=a&dataset=b', 'launch-link-parameter', 'dataset'],
    ]) {
      assert.throws(
        () => resolveStartupUrlIntent(new URLSearchParams(search), null),
        error => error.code === code && error.details.parameter === parameter && isRefusedLaunchLink(error) && isExplainedFailure(error)
          && isSettledDataSourceFailure(error),
        search
      );
    }
    // The address of a viewer a program opened, with other data added to it.
    assert.throws(
      () => resolveStartupUrlIntent(new URLSearchParams('viewer=true&viewerId=viewer-1&viewerToken=token-1&data=x'), viewerHostConfig),
      { code: 'launch-link-viewer' }
    );
  });
});

test('same-origin health advertisement has exact static and server identities', () => {
  assert.equal(
    classifySameOriginHealthAdvertisement({
      status: 'static',
      type: 'web',
      message: 'Cellucid web viewer (no same-origin Python server)'
    }),
    'static'
  );
  // The prepared-export server is gone; its health is no server identity.
  assert.throws(
    () => classifySameOriginHealthAdvertisement({
      status: 'ok',
      type: 'exported',
      version: '1.2.3'
    }),
    { code: 'startup-health-identity' }
  );
  assert.equal(
    classifySameOriginHealthAdvertisement({
      status: 'ok',
      type: 'anndata',
      version: '1.2.3',
      format: 'h5ad',
      n_cells: 3,
      n_genes: 2
    }),
    'server'
  );
  assert.throws(
    () => classifySameOriginHealthAdvertisement({
      status: 'static',
      type: 'web',
      message: 'old marker'
    }),
    { code: 'startup-health-static' }
  );
  assert.throws(
    () => classifySameOriginHealthAdvertisement({
      status: 'ok',
      type: 'other'
    }),
    { code: 'startup-health-identity' }
  );
});

test('explicit source selection never substitutes the first dataset', () => {
  const datasets = [{ id: 'alpha' }, { id: 'beta' }];
  assert.equal(
    selectIntentDatasetId(datasets, 'beta', 'Remote source'),
    'beta'
  );
  assert.throws(
    () => selectIntentDatasetId(datasets, null, 'The server this link names'),
    { code: 'launch-link-dataset' }
  );
  assert.throws(
    () => selectIntentDatasetId(datasets, 'missing', 'The server this link names'),
    { code: 'launch-link-dataset' }
  );
  assert.throws(
    () => selectIntentDatasetId(
      [{ id: 'alpha' }, { id: 'alpha' }],
      'alpha',
      'Remote source'
    ),
    { code: 'startup-dataset-id-unique' }
  );
  assert.throws(
    () => selectIntentDatasetId([], null, 'Remote source'),
    { code: 'launch-link-no-data' }
  );
  assert.equal(
    selectIntentDatasetId([{ id: 'only' }], null, 'Remote source'),
    'only'
  );
});

test('same-origin served catalogs auto-select only an exact unique dataset', () => {
  const datasets = [{ id: 'alpha' }, { id: 'beta' }];
  assert.equal(
    selectConnectedDatasetId(
      datasets,
      null,
      'The same-origin Cellucid source'
    ),
    null
  );
  assert.equal(
    selectConnectedDatasetId(
      datasets,
      'beta',
      'The same-origin Cellucid source'
    ),
    'beta'
  );
  assert.equal(
    selectConnectedDatasetId(
      [{ id: 'only' }],
      null,
      'The same-origin Cellucid source'
    ),
    'only'
  );
  assert.throws(
    () => selectConnectedDatasetId(
      datasets,
      'missing',
      'This Cellucid server'
    ),
    { code: 'launch-link-dataset' }
  );
});

test('terminal startup failure has one persistent accessible visible owner', () => {
  const documentOwner = createFakeDocument();
  const statsElement = { textContent: 'Loading' };
  const error = new Error('Remote health response is invalid.');
  const surface = publishStartupFailure({
    documentOwner,
    error,
    statsElement
  });

  assert.equal(surface.id, 'cellucid-startup-failure');
  assert.equal(surface.attributes.get('role'), 'alert');
  assert.equal(surface.attributes.get('aria-live'), 'assertive');
  // Onboarding is retracted as this surface is published, so focus has to land
  // somewhere: on the alert itself, not on a control that just disappeared.
  assert.equal(surface.attributes.get('tabindex'), '-1');
  assert.equal(surface.focusCalls, 1);
  // The brand card over everything, styled by the shared stylesheet: no
  // inline style of its own.
  assert.equal(surface.className, 'page-screen page-screen-fixed');
  assert.deepEqual(surface.style, {});
  assert.equal(surface.attributes.get('data-failure'), 'app');
  assert.equal(
    statsElement.textContent,
    'Startup failed: Remote health response is invalid.'
  );
  assert.equal(documentOwner.body.children.length, 1);
  const [card] = surface.children;
  assert.equal(card.className, 'brand-card');
  const [header, body] = card.children;
  assert.equal(header.children[0].attributes.get('src'), 'assets/img/cellucid-logo.svg?v=0123456789ab', 'the page\'s own logo, which this browser keeps');
  const [title, sentence, actions, details, links] = body.children;
  // What happened and what to do, for a person; the technical message only
  // under Details.
  assert.equal(title.textContent, 'Cellucid could not start');
  assert.equal(
    sentence.textContent,
    'Something went wrong while starting. Try again, or open Cellucid without this link\u2019s settings.'
  );
  assert.equal(details.tagName, 'details');
  assert.equal(details.children[0].textContent, 'Details');
  assert.equal(details.children[1].textContent, 'Remote health response is invalid.');
  // Never a dead end: the same address again, the app without the link's
  // settings, and where to read or report more.
  assert.deepEqual(
    actions.children.map(row => [row.attributes.get('href'), row.children[1].children[0].textContent]),
    [
      ['/?dataset=missing', 'Try again'],
      ['/', 'Open Cellucid without this link']
    ]
  );
  assert.deepEqual(
    links.children.map(item => [item.children[0].attributes.get('href'), item.children[0].textContent]),
    [
      [STARTUP_TROUBLESHOOTING_INDEX_URL, 'Troubleshooting'],
      [STARTUP_ISSUES_URL, 'Report a problem']
    ]
  );
  assert.match(STARTUP_TROUBLESHOOTING_URL, /^https:\/\/docs\.cellucid\.com\/en\/latest\//);
  assert.throws(
    () => publishStartupFailure({
      documentOwner,
      error,
      statsElement
    }),
    { code: 'startup-failure-shown' }
  );
});

test('a failed start is described by what failed, never by its technical message', () => {
  const withLink = { webgl2Available: true, hasLaunchSettings: true };
  const message = 'Failed to open 10.6084/x: https://ndownloader.example/files/1: the host answered HTTP 202.';
  const dataFailure = describeStartupFailure(new DataSourceError(message, 'fetch-failed', 'link'), withLink);
  assert.equal(dataFailure.kind, 'data');
  assert.equal(dataFailure.title, 'The data could not be opened');
  assert.equal(dataFailure.offerWithoutSettings, true);
  assert.deepEqual(dataFailure.links, [[STARTUP_TROUBLESHOOTING_URL, 'Troubleshooting data loading']]);

  const explained = new Error('missing.h5ad was not found at example.org (HTTP 404).');
  explained.details = { explained: true };
  assert.equal(describeStartupFailure(explained, withLink).kind, 'data');

  const stall = new Error('Startup stalled while checking the data server: /_cellucid/health did not answer within 60 s.');
  stall.code = STARTUP_STALL_CODE;
  assert.equal(describeStartupFailure(stall, withLink).kind, 'stall');

  // No WebGL2 is the browser, whatever was thrown, and a link cannot help.
  const browser = describeStartupFailure(
    new DataSourceError('WebGL2 is required but not supported in this browser.', 'link-open-failed', 'link'),
    { webgl2Available: false, hasLaunchSettings: true }
  );
  assert.equal(browser.kind, 'browser');
  assert.equal(browser.offerWithoutSettings, false);
  assert.deepEqual(browser.links, [[STARTUP_REQUIREMENTS_URL, 'System requirements']]);

  // The browser's graphics stopped working (its context lost as it was made,
  // or later while starting): reload, else restart the browser; a link
  // cannot help, and no shader or other inner reason is said.
  const graphics = describeStartupFailure(contextLostError('The viewer'), withLink);
  assert.equal(graphics.kind, 'graphics');
  assert.equal(graphics.title, 'The browser\u2019s graphics stopped working');
  assert.match(graphics.sentence, /Reload the page; if this happens again, restart the browser\./);
  assert.equal(graphics.offerWithoutSettings, false);
  assert.deepEqual(graphics.links, [[STARTUP_TROUBLESHOOTING_INDEX_URL, 'Troubleshooting']]);

  const plain = describeStartupFailure(new Error('x'), { webgl2Available: true, hasLaunchSettings: false });
  assert.equal(plain.kind, 'app');
  assert.equal(plain.offerWithoutSettings, false);
  assert.equal(plain.sentence, 'Something went wrong while starting. Try again in a moment.');

  for (const described of [dataFailure, browser, graphics, plain]) {
    assert.doesNotMatch(`${described.title} ${described.sentence}`, /https?:|HTTP \d|10\.6084/);
  }
  for (const url of [STARTUP_TROUBLESHOOTING_URL, STARTUP_REQUIREMENTS_URL, STARTUP_TROUBLESHOOTING_INDEX_URL]) {
    assert.match(url, /^https:\/\/docs\.cellucid\.com\/en\/latest\/user_guide\/web_app\//);
  }
});

test('startup thrown values normalize to one Error contract', () => {
  const exact = new Error('exact');
  assert.equal(normalizeStartupError(exact), exact);
  const noMessage = normalizeStartupError(new Error(''));
  assert.match(noMessage.message, /without an error message/);
  const nonError = normalizeStartupError('failure');
  assert.match(nonError.message, /non-Error value/);
  assert.equal(nonError.cause, 'failure');
});

function createManagerSource(type, {
  suspend = null
} = {}) {
  const source = {
    async getMetadata(datasetId) {
      return {
        id: datasetId,
        name: datasetId,
        description: '',
        stats: {
          n_cells: 1,
          n_genes: 0,
          n_obs_fields: 0,
          n_categorical_fields: 0,
          n_continuous_fields: 0,
          has_connectivity: false,
          n_edges: null
        },
        embeddings: {
          default_dimension: 2,
          defaults: { '2d': 'X_umap' },
          items: {
            X_umap: {
              label: 'X_umap',
              dimension: 2,
              path: 'obsm/0/0-1',
              source: { key: 'X_umap', columns: [0, 1] }
            }
          }
        },
        obs_fields: []
      };
    },
    getBaseUrl(datasetId) {
      return `https://example.test/${datasetId}/`;
    },
    getType() {
      return type;
    }
  };
  if (suspend !== null) source.getAnnDataSource = () => ({ suspend });
  return source;
}

test('DataSourceManager publishes exact source identity; a failing listener is reported, never the opening\'s failure', async () => {
  const manager = new DataSourceManager();
  manager.registerSource('alpha', createManagerSource('alpha'));
  const listenerFailure = new Error('dataset listener failed');
  const observed = [];
  manager.onDatasetChange(() => {
    throw listenerFailure;
  });
  manager.onDatasetChange(event => {
    observed.push(event);
  });

  const reported = [];
  const consoleError = console.error;
  console.error = (message, error) => reported.push(error);
  try {
    await selectDataset(manager, 'alpha', 'dataset-a');
  } finally {
    console.error = consoleError;
  }
  assert.deepEqual(reported, [listenerFailure]);
  assert.equal(manager.getCurrentSourceType(), 'alpha');
  assert.equal(manager.getCurrentDatasetId(), 'dataset-a');
  assert.equal(observed.length, 1);
  assert.equal(observed[0].previousSourceType, null);

  manager.activeSource = {
    getType() {
      return ' alpha ';
    }
  };
  assert.throws(
    () => manager.getCurrentSourceType(),
    { code: 'source-get-type-value' }
  );
  assert.throws(
    () => manager.onDatasetChange(null),
    { code: 'source-manager-function' }
  );
});

test('DataSourceManager cleanup failure retains the published new selection', async () => {
  const deactivationFailure = new Error('deactivation failed');
  const manager = new DataSourceManager();
  manager.registerSource(
    'alpha',
    createManagerSource('alpha', {
      suspend() {
        throw deactivationFailure;
      }
    })
  );
  manager.registerSource('beta', createManagerSource('beta'));
  await selectDataset(manager, 'alpha', 'dataset-a');

  await assert.rejects(
    selectDataset(manager, 'beta', 'dataset-b'),
    error => error === deactivationFailure
  );
  assert.equal(manager.getCurrentSourceType(), 'beta');
  assert.equal(manager.getCurrentDatasetId(), 'dataset-b');
});

test('a link\'s "remote" is spelled as the address bar spells a server', async () => {
  // `?remote=http://127.0.0.1:8765/` (a trailing slash, as people write a
  // server) is not refused as "not one canonical spelling".
  const { canonicalServerAddress } = await import('../assets/js/app/ui/modules/address-routing.js');
  const { validateRemoteServerUrl } = await import('../assets/js/data/remote-source.js');
  for (const [given, canonical] of [
    ['http://127.0.0.1:8765/', 'http://127.0.0.1:8765'],
    ['HTTP://Lab-Server:8765//', 'http://lab-server:8765'],
    ['https://data.example.org/cellucid/', 'https://data.example.org/cellucid'],
    ['http://127.0.0.1:8765', 'http://127.0.0.1:8765'],
  ]) {
    assert.equal(canonicalServerAddress(given), canonical, given);
    assert.equal(validateRemoteServerUrl(canonicalServerAddress(given)), canonical);
  }
  // Text that is no server address is left for the refusal to name.
  assert.equal(canonicalServerAddress('not a url'), 'not a url');
  assert.equal(canonicalServerAddress('http://h:1/?q=1'), 'http://h:1/?q=1');
});

test('a browser with WebGL2 that refuses the viewer a context is told about its graphics, not "Something went wrong"', async () => {
  // `getContext('webgl2')` null for the viewer only (a reset graphics
  // process, too many contexts) is not said as the app failing to start.
  const { contextRefusedError } = await import('../assets/js/rendering/gl-errors.js');
  const refused = contextRefusedError('The viewer');
  const graphics = describeStartupFailure(refused, { webgl2Available: true, hasLaunchSettings: true });
  assert.equal(graphics.kind, 'graphics');
  assert.equal(graphics.offerWithoutSettings, false);
  assert.match(graphics.sentence, /would not give Cellucid a graphics context/);
  // A browser with no WebGL2 at all is still told so.
  assert.equal(describeStartupFailure(refused, { webgl2Available: false, hasLaunchSettings: false }).kind, 'browser');
});
