/**
 * Every utility class (`assets/css/utilities/`) is worn: a page or a module
 * writes it. One that nothing writes is a rule every page loads and nobody
 * sees, and a kit of them reads as a way of styling the app that the app does
 * not use (`assets/css/README.md`, "Rules Of The Road").
 *
 * A class is written where one is given to an element: `class="…"` in a page or
 * a template, `className` set or passed, `classList` changed. The same word
 * anywhere else (`position: 'fixed'`, a sentence) is not.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { relativePath } from '../scripts/lib/relative-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRITTEN = /(?:\bclass(?:Name)?\s*[:=]\s*|\bclassList\.\w+\(\s*)(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/g;

/** The files under `folder` with one of `endings`, the built ones and vendored code left out. */
function filesUnder(folder, endings, out = []) {
  for (const name of readdirSync(folder)) {
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) {
      if (!['page', 'vendor', 'node_modules'].includes(name)) filesUnder(full, endings, out);
    } else if (endings.some(ending => name.endsWith(ending))) out.push(full);
  }
  return out;
}

/** The classes `text` gives to elements. */
function classesWritten(text) {
  const classes = new Set();
  for (const [, ...texts] of text.matchAll(WRITTEN)) {
    const written = texts.find(each => each !== undefined).replace(/\$\{[^}]*\}?/g, ' ');
    for (const name of written.split(/\s+/)) if (name !== '') classes.add(name);
  }
  return classes;
}

/** The classes a stylesheet has a rule for. */
const classesStyled = css => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)]
  .flatMap(([, selector]) => [...selector.matchAll(/\.([A-Za-z_-][\w-]*)/g)].map(([, name]) => name));

test('a class counts where an element is given it, not where its word stands', () => {
  const written = classesWritten([
    '<p class="m-0 text-tertiary">', "row.className = 'd-flex gap-2';", "el('div', { className: `truncate ${tone}` })",
    "element.classList.toggle('visible', shown);", "style.position = 'relative';", '// class of w-full',
  ].join('\n'));
  assert.deepEqual([...written].sort(), ['d-flex', 'gap-2', 'm-0', 'text-tertiary', 'truncate', 'visible']);
  assert.deepEqual(classesStyled('/* .gone {} */ .m-0 { margin: 0 } .a, .b { }'), ['m-0', 'a', 'b']);
});

test('every utility class is worn by an element of a page or a module', () => {
  const written = new Set();
  const sources = [
    ...filesUnder(path.join(ROOT, 'assets', 'js'), ['.js']),
    ...filesUnder(path.join(ROOT, 'assets', 'auth'), ['.html']),
    ...readdirSync(ROOT).filter(name => name.endsWith('.html')).map(name => path.join(ROOT, name)),
  ];
  for (const file of sources) for (const name of classesWritten(readFileSync(file, 'utf8'))) written.add(name);
  const unworn = [];
  for (const file of filesUnder(path.join(ROOT, 'assets', 'css', 'utilities'), ['.css'])) {
    for (const name of classesStyled(readFileSync(file, 'utf8'))) {
      if (!written.has(name)) unworn.push(`${relativePath(ROOT, file)} .${name}`);
    }
  }
  assert.deepEqual(unworn, [], 'no page and no module gives an element this class: drop its rule');
});
