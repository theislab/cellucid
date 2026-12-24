/**
 * The served pages as `helpers/parsed-page.mjs` reads them. Every contract
 * that asks a page what it holds (the session presets' control inventory, the
 * info tips, the page's head) asks this reader, so a subtree it lost would
 * look exactly like markup that is not there, and those contracts would pass
 * on what they never saw. Each page's controls are compared with a scan of
 * its bytes that shares none of the reader's logic.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** Every page the site serves: the HTML files at the repository's root. */
const PAGES = readdirSync(ROOT).filter(name => name.endsWith('.html')).sort();

/** The start tags of `tagName` in `html`, by a scan of its bytes (a quoted attribute value may hold `>`). */
const scannedTags = (html, tagName) => [...html.matchAll(new RegExp(`<${tagName}\\b`, 'gi'))]
  .map(match => /^<(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(html.slice(match.index))[0]);
/** A start tag's attribute, double- or single-quoted, or '' when it has none. */
const attributeOf = (tag, name) => {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return match === null ? '' : (match[1] ?? match[2]);
};

test('every served page\'s inputs, selects and accordion sections are in its parsed tree, none lost and none invented', () => {
  assert.ok(PAGES.length >= 2, `the site's pages are found (${PAGES.join(', ')})`);
  for (const name of PAGES) {
    const html = readFileSync(path.join(ROOT, name), 'utf8');
    const page = parsePage(html);
    for (const tagName of ['input', 'select', 'details']) {
      const accordionsOnly = tagName === 'details';
      const walked = page
        .querySelectorAll(accordionsOnly ? 'details.accordion-section' : `${tagName}[id]`)
        .map(element => element.id)
        .filter(id => id.length > 0)
        .sort();
      const scanned = scannedTags(html, tagName)
        .filter(tag => !accordionsOnly || attributeOf(tag, 'class').split(/\s+/).includes('accordion-section'))
        .map(tag => attributeOf(tag, 'id'))
        .filter(id => id.length > 0)
        .sort();
      assert.deepEqual(walked, scanned, `${name}: the parsed <${tagName}> elements are exactly the ones its bytes hold`);
    }
  }
});
