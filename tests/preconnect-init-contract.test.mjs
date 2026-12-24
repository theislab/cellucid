import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

import { parsePage } from './helpers/parsed-page.mjs';

const read = async relative => readFile(new URL(`../${relative}`, import.meta.url), 'utf8');

const SCRIPT_PATH = 'assets/js/app/ui/core/preconnect-init.js';
const SCRIPT = await read(SCRIPT_PATH);
const INDEX = await read('index.html');
const NOT_FOUND = await read('404.html');
const CATALOG = 'https://theislab.github.io/cellucid-datasets/anndata/';

/**
 * Run the bootstrap against one page: its address, its meta element, and a
 * head that records what is appended to it.
 */
function runPage({ href, meta = CATALOG }) {
  const appended = [];
  const location = new URL(href);
  const sandbox = {
    URL,
    URLSearchParams,
    window: { location: { search: location.search, href: location.href, origin: location.origin } },
    document: {
      querySelector(selector) {
        assert.equal(selector, 'meta[name="cellucid-sample-catalog"]');
        return meta === null ? null : { getAttribute: name => (name === 'content' ? meta : null) };
      },
      createElement(tag) {
        return { tag };
      },
      head: { appendChild: node => appended.push(node) },
    },
  };
  vm.runInNewContext(SCRIPT, sandbox, { filename: SCRIPT_PATH });
  return appended;
}

test('the page preconnects to the catalog origin it will fetch from', () => {
  assert.deepEqual(runPage({ href: 'https://www.cellucid.com/' }), [
    { tag: 'link', rel: 'preconnect', href: 'https://theislab.github.io', crossOrigin: 'anonymous' },
  ]);
  assert.deepEqual(runPage({ href: 'https://www.cellucid.com/?dataset=suo&data=gh:owner/repo' }), [
    { tag: 'link', rel: 'preconnect', href: 'https://theislab.github.io', crossOrigin: 'anonymous' },
  ]);
});

test('a page told another catalog opens no connection to the default one', () => {
  // The browser tests, `cellucid serve` and Jupyter all name a catalog on
  // their own origin; the default catalog is never fetched, so a preconnect
  // to it would be the page's only Internet traffic.
  const local = 'http://127.0.0.1:4173/?sampleCatalog=http%3A%2F%2F127.0.0.1%3A4173%2Ftests%2Fbrowser%2Ffixtures%2Fcatalog%2F&dataset=current-ui';
  assert.deepEqual(runPage({ href: local }), []);
  // Two fields are a configuration error the catalog loader reports; it
  // fetches nothing, so nothing is preconnected either.
  assert.deepEqual(runPage({ href: 'https://www.cellucid.com/?sampleCatalog=a&sampleCatalog=b' }), []);
});

test('a viewer page never reads the sample catalog and opens no connection to it', () => {
  for (const search of ['?viewer=embedded', '?viewer=true&viewerId=v&viewerToken=t', '?viewer=true&viewerId=v&viewerToken=t&anndata=true']) {
    assert.deepEqual(runPage({ href: `https://www.cellucid.com/${search}` }), [], search);
    assert.deepEqual(runPage({ href: `http://127.0.0.1:8765/${search}` }), [], search);
  }
});

test('no meta element, a same-origin catalog, or an unparsable one preconnects nothing', () => {
  assert.deepEqual(runPage({ href: 'https://www.cellucid.com/', meta: null }), []);
  assert.deepEqual(runPage({ href: 'https://lab.example.org/cellucid/', meta: 'https://lab.example.org/catalog/' }), []);
  assert.deepEqual(runPage({ href: 'https://lab.example.org/cellucid/', meta: '/catalog/' }), []);
  assert.deepEqual(runPage({ href: 'https://www.cellucid.com/', meta: 'http://[' }), []);
});

test('index.html loads the bootstrap from the head, after the catalog meta, asks for it before any stylesheet, and ships no static preconnect', () => {
  // The head as the page's reader builds it, in document order.
  const head = parsePage(INDEX).querySelector('head').descendants();
  const at = (predicate, what) => {
    const index = head.findIndex(predicate);
    assert.ok(index > -1, `the head holds ${what}`);
    return index;
  };
  const bootstraps = head.filter(element => element.tagName === 'script' && element.getAttribute('src')?.split('?')[0] === SCRIPT_PATH);
  assert.equal(bootstraps.length, 1, 'exactly one preconnect bootstrap');
  const script = head.indexOf(bootstraps[0]);
  const meta = at(element => element.tagName === 'meta' && element.getAttribute('name') === 'cellucid-sample-catalog', 'the catalog meta');
  // The first stylesheet request: a preload of one main.css imports, or main.css.
  const stylesheet = at(element => element.tagName === 'link' && element.getAttribute('href')?.startsWith('assets/css/')
    && (element.getAttribute('rel') === 'stylesheet' || (element.getAttribute('rel') === 'preload' && element.getAttribute('as') === 'style')), 'a stylesheet');
  const asked = at(element => element.tagName === 'link' && element.getAttribute('rel') === 'preload' && element.getAttribute('as') === 'script'
    && element.getAttribute('href') === bootstraps[0].getAttribute('src'), 'a preload of the bootstrap, at its address');
  assert.ok(meta < script, 'the meta element the bootstrap reads comes first');
  assert.ok(asked < stylesheet, 'the bootstrap that starts the connection is asked for before the stylesheets');
  for (const [name, text] of [['index.html', INDEX], ['404.html', NOT_FOUND]]) {
    assert.deepEqual(parsePage(text).querySelectorAll('link[rel="preconnect"]'), [], `${name} opens no connection unconditionally`);
  }
});
