/**
 * The interface type scale and touch geometry ("Type scale" and "Rhythm and
 * touch" in assets/css/README.md), held at the source:
 *
 * - every component and layout `font-size` names a `--type-*` role (or a
 *   `--control-glyph-*` size for a glyph button), apart from listed plot
 *   content;
 * - interface text is one family, sentence case, never letter-spaced, and
 *   never bolder than semibold;
 * - no field is set at 16px for touch screens (a fingertip is reached through
 *   the hit extension);
 * - the iOS focus-zoom bootstrap is the only viewport change, runs before
 *   the stylesheet, and touches the viewport on iOS WebKit only;
 * - component radii keep the one shape language (none, sm, full).
 *
 * What the roles and the controls' tokens compute to, on a mouse and on a
 * touch screen, is the browser's (`browser/ui-type-and-touch.spec.mjs`).
 */
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runHeadScript } from './helpers/head-script.mjs';
import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = relative => readFile(path.join(ROOT, relative), 'utf8');

async function cssFiles(relativeDir) {
  const out = [];
  for (const entry of await readdir(path.join(ROOT, relativeDir))) {
    if (entry.endsWith('.css') && entry !== '_index.css') {
      out.push(path.posix.join(relativeDir, entry));
    }
  }
  return out.sort();
}

const stripComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** `[selector, declarations]` for every rule body in a stylesheet. */
function rules(css) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of stripComments(css).matchAll(pattern)) {
    out.push([match[1].trim(), match[2]]);
  }
  return out;
}

const PLOT_CONTENT = new Set([
  // Centroid labels belong to the figure, which export reproduces.
  'assets/css/layouts/_app.css #label-layer',
]);

test('interface text names a type role, never a raw size or text step', async () => {
  const files = [
    ...await cssFiles('assets/css/components'),
    ...(await cssFiles('assets/css/layouts')).filter(file => !file.endsWith('_print.css')),
    ...await cssFiles('assets/css/base'),
    ...await cssFiles('assets/css/utilities'),
  ];
  const offenders = [];
  for (const file of files) {
    for (const [selector, body] of rules(await read(file))) {
      for (const match of body.matchAll(/(?:^|;|\s)font-size\s*:\s*([^;]+)/g)) {
        const value = match[1].trim();
        // A Plotly override needs !important to beat Plotly's inline styles.
        if (/^var\(--type-[a-z]+\)( !important)?$/.test(value)) continue;
        if (/^var\(--control-glyph-(sm|md|lg)\)$/.test(value)) continue;
        if (value === 'inherit') continue;
        // Text that is not drawn has no size.
        if (value === '0') continue;
        if (PLOT_CONTENT.has(`${file} ${selector}`)) continue;
        offenders.push(`${file} ${selector} { font-size: ${value} }`);
      }
      if (/(?:^|;|\s)font\s*:(?!\s*inherit\s*(;|$))/.test(body)) {
        offenders.push(`${file} ${selector} sets the font shorthand`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('a glyph size is only ever a glyph button or icon', async () => {
  const users = [];
  for (const file of await cssFiles('assets/css/components')) {
    for (const [selector, body] of rules(await read(file))) {
      if (/font-size\s*:\s*var\(--control-glyph-/.test(body)) users.push(selector);
    }
  }
  for (const selector of users) {
    assert.match(
      selector,
      /::before|btn|close|toggle|icon|tab-combine|tab-delete|notification-dismiss/,
      `${selector} uses a glyph size`,
    );
  }
  assert.ok(users.length >= 6);
});

test('field text is never forced to 16px for touch screens', async () => {
  const offenders = [];
  for (const file of [
    ...await cssFiles('assets/css/components'),
    ...await cssFiles('assets/css/layouts'),
  ]) {
    if (/font-size\s*:\s*(16px|var\(--text-2xl\)|1rem)/.test(stripComments(await read(file)))) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});

const servedPage = parsePage(await read('index.html'));

test('the iOS viewport bootstrap runs in the head, before the stylesheet', () => {
  // A page runs its head's classic scripts in order, and one before the
  // stylesheet's link runs before the stylesheet is applied.
  const head = servedPage.querySelector('head');
  const order = head.descendants().filter(element => element.matches('script[src], link[rel="stylesheet"]'));
  const viewport = order.find(element => element.getAttribute('src')?.startsWith('assets/js/app/ui/core/viewport-init.js'));
  const theme = order.find(element => element.getAttribute('src')?.startsWith('assets/js/app/ui/core/theme-init.js'));
  const stylesheet = order.find(element => element.tagName === 'link' && element.getAttribute('href').startsWith('assets/css/'));
  assert.ok(viewport !== undefined, 'viewport-init.js is loaded from the head');
  assert.ok(theme !== undefined && order.indexOf(theme) < order.indexOf(viewport), 'after the theme bootstrap');
  assert.ok(stylesheet !== undefined && order.indexOf(stylesheet) > order.indexOf(viewport), 'before the stylesheet');
  assert.equal(
    head.querySelector('meta[name="viewport"]').getAttribute('content'),
    'width=device-width, initial-scale=1.0',
    'the authored viewport keeps pinch zoom',
  );
});

function runViewportInit({ supportsCallout, content = 'width=device-width, initial-scale=1.0' }) {
  const meta = {
    value: content,
    getAttribute: () => meta.value,
    setAttribute: (name, value) => {
      assert.equal(name, 'content');
      meta.value = value;
    },
  };
  runHeadScript('app/ui/core/viewport-init.js', {
    document: { querySelector: selector => (selector === 'meta[name="viewport"]' ? meta : null) },
    CSS: { supports: (property, value) => property === '-webkit-touch-callout' && value === 'none' && supportsCallout },
  });
  return meta.value;
}

test('only iOS WebKit loses the focus zoom, once, and others keep pinch zoom', () => {
  assert.equal(
    runViewportInit({ supportsCallout: true }),
    'width=device-width, initial-scale=1.0, maximum-scale=1',
  );
  assert.equal(
    runViewportInit({ supportsCallout: false }),
    'width=device-width, initial-scale=1.0',
  );
  assert.equal(
    runViewportInit({ supportsCallout: true, content: 'width=device-width, maximum-scale=2' }),
    'width=device-width, maximum-scale=2',
  );
});

test('one shape language: square surfaces, slightly rounded badges, pill buttons', async () => {
  const offenders = [];
  for (const file of [
    ...await cssFiles('assets/css/components'),
    ...await cssFiles('assets/css/layouts'),
  ]) {
    for (const [selector, body] of rules(await read(file))) {
      for (const match of body.matchAll(/border-radius\s*:\s*([^;]+)/g)) {
        const parts = match[1].trim().split(/\s+/);
        if (parts.every(part => /^(0|var\(--radius-(none|sm|full)\))$/.test(part))) continue;
        offenders.push(`${file} ${selector} { border-radius: ${match[1].trim()} }`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

/** Every component and layout rule, with its file. */
async function interfaceRules() {
  const out = [];
  for (const file of [
    ...await cssFiles('assets/css/components'),
    ...(await cssFiles('assets/css/layouts')).filter(name => !name.endsWith('_print.css')),
    ...await cssFiles('assets/css/base'),
  ]) {
    // `@font-face` names a face and its weight axis; it styles no text.
    for (const [selector, body] of rules(await read(file))) if (selector !== '@font-face') out.push({ file, selector, body });
  }
  return out;
}

test('interface text is one family: Inter, with monospace only for code', async () => {
  // Every face any stylesheet declares, and every display family a token would name.
  const faces = new Set();
  const displayTokens = [];
  for (const folder of ['assets/css/base', 'assets/css/tokens', 'assets/css/components', 'assets/css/layouts', 'assets/css/utilities', 'assets/css/themes']) {
    for (const file of await cssFiles(folder)) {
      for (const [selector, body] of rules(await read(file))) {
        if (/--font-display\s*:/.test(body)) displayTokens.push(`${file} ${selector}`);
        if (selector !== '@font-face') continue;
        const family = body.split(';').map(part => part.split(':')).find(([property]) => property.trim() === 'font-family');
        faces.add(family?.slice(1).join(':').trim() ?? null);
      }
    }
  }
  assert.deepEqual([...faces], ["'Inter'"], 'the one self-hosted face is Inter');
  assert.deepEqual(displayTokens, [], 'no display face is defined');
  const MONOSPACE = new Set(['code', '#benchmark-report-output']);
  const offenders = [];
  for (const { file, selector, body } of await interfaceRules()) {
    for (const match of body.matchAll(/font-family\s*:\s*([^;]+)/g)) {
      const value = match[1].trim();
      if (value === 'var(--font-sans)' || value === 'inherit') continue;
      if (value === 'var(--font-mono)' && MONOSPACE.has(selector)) continue;
      offenders.push(`${file} ${selector} { font-family: ${value} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('interface text is sentence case, not letter-spaced, and at most semibold', async () => {
  const offenders = [];
  for (const { file, selector, body } of await interfaceRules()) {
    if (/text-transform\s*:\s*(uppercase|capitalize)/.test(body)) {
      offenders.push(`${file} ${selector} transforms case`);
    }
    for (const match of body.matchAll(/letter-spacing\s*:\s*([^;]+)/g)) {
      const value = match[1].trim();
      if (['normal', 'inherit', '0', 'var(--tracking-normal)', 'var(--tracking-tight)'].includes(value)) continue;
      offenders.push(`${file} ${selector} { letter-spacing: ${value} }`);
    }
    for (const match of body.matchAll(/font-weight\s*:\s*([^;]+)/g)) {
      const value = match[1].trim();
      if (['inherit', 'var(--font-weight-regular)', 'var(--font-weight-medium)', 'var(--font-weight-semibold)'].includes(value)) continue;
      offenders.push(`${file} ${selector} { font-weight: ${value} }`);
    }
  }
  assert.deepEqual(offenders, []);
});
