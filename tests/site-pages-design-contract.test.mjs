/**
 * Every screen of the site follows one design (assets/css/README.md, "Site
 * Design Principles"): the standalone pages, the startup failure screen, the
 * code-load failure screen and the <noscript> screen are the brand card
 * (components/_welcome.css) placed by layouts/_page.css, styled only through
 * the shared stylesheets, in the theme the visitor chose in the app.
 *
 * Here: each standalone page as it is served, parsed as a browser starts it
 * (`helpers/parsed-page.mjs`). What a browser makes of them — the card in both
 * themes and on a phone, the stylesheets a page loads being the app's own,
 * and the screens the app shows when it cannot run being the same card — is
 * walked in `site-pages.spec.mjs`.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => readFile(path.join(ROOT, name), 'utf8');

const PAGES = ['404.html', 'privacy.html', 'terms.html', 'accessibility.html', 'assets/auth/callback.html', 'assets/auth/google.html'];
// Google's sign-in window runs Google's scripts, which add style elements of
// their own: its policy, the one page's that allows inline styles, is held
// with the sign-in (source-sign-in-contract). Its own markup has none.
const RUNS_GOOGLE_SCRIPTS = 'assets/auth/google.html';
// The reading pages: the brand card widened for text, linked from the app's
// footer and from each other.
const READING_PAGES = ['privacy.html', 'terms.html', 'accessibility.html'];

/** A URL's path, its query (`?v=`, the bytes it names) left off. */
const pathOf = url => url.split('?')[0];

/** The directives of a Content-Security-Policy, by name. */
function directives(policy) {
  return Object.fromEntries(policy.split(';').map(part => part.trim().split(/\s+/)).filter(([name]) => name)
    .map(([name, ...sources]) => [name, sources]));
}

test('the standalone pages are the brand card on the shared page stylesheet', async () => {
  for (const name of PAGES) {
    const page = parsePage(await read(name));
    const html = page.querySelector('html');
    assert.deepEqual(
      [html.getAttribute('lang'), html.classNames, html.dataset.theme, html.dataset.viewerBackground],
      ['en', ['page'], 'light', 'studio'],
      name,
    );
    assert.deepEqual(
      page.querySelectorAll('script[src]').map(script => pathOf(script.getAttribute('src'))).filter(src => src.endsWith('theme-init.js')),
      ['/assets/js/app/ui/core/theme-init.js'],
      `${name} runs the app's theme bootstrap`,
    );
    assert.deepEqual(
      page.querySelectorAll('link[rel="stylesheet"]').map(link => pathOf(link.getAttribute('href'))),
      ['/assets/css/page.css'],
      `${name} loads only the page stylesheet`,
    );
    const screen = page.querySelector('main.page-screen');
    assert.notEqual(screen, null, `${name} is a page screen`);
    const headings = screen.querySelectorAll('h1.welcome-title');
    assert.equal(headings.length, 1, `${name} has one calm heading`);
    assert.equal(screen.getAttribute('aria-labelledby'), headings[0].id, `${name} is named by its heading`);
    assert.notEqual(screen.querySelector('.welcome-content'), null, name);
    const logo = screen.querySelector('img.welcome-logo');
    assert.deepEqual([logo?.getAttribute('src'), logo?.getAttribute('alt')], ['/assets/img/cellucid-logo.svg', 'Cellucid'], name);
    assert.deepEqual(page.querySelectorAll('[style], style').map(element => element.tagName), [], `${name} has no inline style`);
    const policies = page.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
    assert.equal(policies.length, 1, `${name} declares one Content-Security-Policy`);
    const policy = directives(policies[0].getAttribute('content'));
    assert.deepEqual(policy['style-src'].filter(source => source === "'self'"), ["'self'"], name);
    const refused = name === RUNS_GOOGLE_SCRIPTS ? ["'unsafe-eval'"] : ["'unsafe-inline'", "'unsafe-eval'"];
    for (const [directive, sources] of Object.entries(policy)) {
      assert.deepEqual(sources.filter(source => refused.includes(source)), [], `${name} ${directive}`);
    }
  }
});

test('the reading pages are one set: dated, one contact, linked to each other', async () => {
  // The contact is the one the security policy names (SECURITY.md).
  const contact = /`([^`@\s]+@[^`\s]+)`/.exec(await read('SECURITY.md'))?.[1];
  assert.ok(contact, 'SECURITY.md names a contact address');
  for (const name of READING_PAGES) {
    const page = parsePage(await read(name));
    assert.notEqual(page.querySelector('.welcome-content.welcome-content-wide .welcome-body.page-prose'), null, `${name} is a reading page`);
    // It says when it last changed: a date a reader can read, not in the future.
    const [, date] = /^Last updated (.+)$/.exec(page.querySelector('.page-meta')?.spokenText ?? '') ?? [];
    const updated = Date.parse(`${date} UTC`);
    assert.ok(Number.isFinite(updated) && updated <= Date.now(), `${name} says when it last changed: ${date}`);
    assert.deepEqual(
      page.querySelectorAll('link[rel="canonical"]').map(link => link.getAttribute('href')),
      [`https://www.cellucid.com/${name}`],
      name,
    );
    assert.ok(
      page.querySelectorAll(`a[href="mailto:${contact}"]`).some(link => link.spokenText === contact),
      `${name} names the contact ${contact}`,
    );
    const foot = page.querySelector('ul.welcome-links');
    const footLinks = foot === null ? [] : foot.querySelectorAll('a').map(link => [link.getAttribute('href'), link.spokenText]);
    for (const sibling of READING_PAGES.filter(other => other !== name)) {
      assert.ok(footLinks.some(([href]) => href === `/${sibling}`), `${name} links ${sibling} at its foot`);
    }
    assert.ok(footLinks.some(([href, text]) => href === '/' && text === 'Open Cellucid'), `${name} links back to the app`);
  }
});

test('the page stylesheet and its parts ship with the build', async () => {
  const inventory = JSON.parse(await read('cellucid-web-assets.json'));
  for (const asset of [
    'assets/css/page.css',
    'assets/css/components/_welcome.css',
    'assets/css/layouts/_page.css',
    ...PAGES,
  ]) {
    assert.ok(inventory.assets.some(entry => entry.path === asset), `${asset} ships with the build`);
  }
});
