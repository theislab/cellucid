/**
 * `assets/css/README.md` states the rule plainly: "No inline styles in
 * `index.html`. Use utilities + component classes."
 *
 * No presentational declaration in index.html is inline: each is a utility
 * class. The three elements whose initial `display: none` is not written
 * inline (the vector-field overlay block,
 * its settings and the Camera Path "Set all" row) start with the `hidden`
 * attribute instead, which their modules toggle, so no exemption remains
 * (no interface module writes an inline display:
 * `sidebar-control-standard-contract.test.mjs`).
 */

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

import { parsePage } from './helpers/parsed-page.mjs';

const INDEX_URL = new URL('../index.html', import.meta.url);
const UTILITIES = new URL('../assets/css/utilities/', import.meta.url);
/** Utility classes index.html leans on instead of an inline declaration. */
const REQUIRED_UTILITIES = Object.freeze(['w-full', 'd-flex', 'items-center', 'gap-1-5', 'm-0']);

const page = parsePage(await readFile(INDEX_URL, 'utf8'));

/** Every selector a utility stylesheet gives a rule. */
async function utilitySelectors() {
  const selectors = new Set();
  for (const name of (await readdir(UTILITIES)).filter(file => file.endsWith('.css'))) {
    const css = (await readFile(new URL(name, UTILITIES), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const rule of css.split('}')) {
      const head = rule.split('{')[0];
      if (rule.includes('{')) for (const selector of head.split(',')) selectors.add(selector.trim());
    }
  }
  return selectors;
}

test('index.html carries no inline style at all', () => {
  const inlineStyled = page.descendants().filter(element => element.hasAttribute('style')).map(element => `<${element.tagName}> #${element.id}`);
  assert.deepEqual(inlineStyled, [], 'move each declaration onto a class or the hidden attribute');
});

test('every utility index.html now relies on exists', async () => {
  const defined = await utilitySelectors();
  for (const className of REQUIRED_UTILITIES) {
    assert.ok(defined.has(`.${className}`), `index.html uses .${className}, which must be defined`);
    assert.ok(page.querySelectorAll(`.${className}`).length > 0, `.${className} is listed as required but index.html does not use it`);
  }
});
