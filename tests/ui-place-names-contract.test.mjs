/**
 * The places a message sends someone to (`words/place-names.js`) are named
 * as their headings write them, and no message names one in words of its
 * own: a renamed panel or block is renamed in every message with it. The
 * blocks the page builds itself (Visible range, Expression values, Annotated
 * columns) are found by their place name in the specs that walk them.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { ALL_OPEN_CELLS, PAGES, VARIABLE_TYPE_LABELS, VISIBLE_CELLS } from '../assets/js/words/data-names.js';
import { PLACES, placePath } from '../assets/js/words/place-names.js';
import { SELECTION_TOOLS } from '../assets/js/words/selection-tool-names.js';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = parsePage(readFileSync(path.join(ROOT, 'index.html'), 'utf8'));

const textOf = element => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

function panelTitle(id) {
  const panel = PAGE.getElementById(id);
  return panel === null ? null : textOf(panel.querySelectorAll('summary')[0]);
}

function headingTitle(id) {
  return textOf(PAGE.getElementById(id)) || null;
}

function sourceFiles(directory) {
  const files = [];
  for (const name of readdirSync(directory)) {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) files.push(...sourceFiles(full));
    else if (name.endsWith('.js')) files.push(full);
  }
  return files;
}

test('every selection tool\'s button says its name from the one word list', () => {
  const buttons = PAGE.querySelectorAll('#highlight-mode [data-mode]');
  assert.deepEqual(
    buttons.map(button => [button.getAttribute('data-mode'), textOf(button)]),
    Object.entries(SELECTION_TOOLS).map(([mode, tool]) => [mode, tool.name]),
  );
});

test('every place is named as its heading in index.html writes it', () => {
  for (const [key, place] of Object.entries(PLACES)) {
    if (place.panel !== undefined) {
      assert.equal(panelTitle(place.panel), place.name, `PLACES.${key}: the summary of #${place.panel}`);
    } else if (place.heading !== undefined) {
      assert.equal(headingTitle(place.heading), place.name, `PLACES.${key}: the heading #${place.heading}`);
    }
  }
  assert.equal(placePath(PLACES.session, PLACES.dataMapping), 'Session › Data mapping');
});

test('no message names a place in words of its own', () => {
  const names = Object.values(PLACES).map(place => place.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const reference = new RegExp(
    `(?:\\b(?:under|in|in the|open|opens|first in the) (?:${names.join('|')})(?=[ ,.;:)'\`"]| ›|$)` +
    `(?! (?:mode|setting|settings|key|keys|of|the|a|an|for|and|is|are|file|files|data|state|this)\\b))` +
    `|(?:\\b(?:${names.join('|')}) ›)`
  );
  const found = [];
  for (const file of sourceFiles(path.join(ROOT, 'assets/js'))) {
    if (file.endsWith(`${path.sep}place-names.js`)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      const code = line.trim();
      if (code.startsWith('*') || code.startsWith('//') || code.startsWith('/*')) return;
      // Only what a person reads: the text inside the line's string literals.
      for (const literal of code.matchAll(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) {
        const text = literal[0].replace(/\$\{[^}]*\}/g, '');
        if (reference.test(text)) found.push(`${relativePath(ROOT, file)}:${index + 1}: ${text.slice(0, 120)}`);
        // A place a message calls a panel, section, block or box is one of PLACES.
        for (const named of text.matchAll(/\bthe ([A-Z][\w&]*(?: [\w&]+){0,3}?) (?:panel|section|block|box)\b/g)) {
          if (!Object.values(PLACES).some(place => place.name === named[1])) {
            found.push(`${relativePath(ROOT, file)}:${index + 1}: names "${named[1]}", which is no place`);
          }
        }
      }
    });
  }
  assert.deepEqual(found, [], 'name the place with PLACES (words/place-names.js)');
});

test('Color by calls its menus as an analysis does; every analysis calls the cells and the pages it takes by one name', async () => {
  const labelOf = id => textOf(PAGE.querySelectorAll('label').find(label => label.getAttribute('for') === id));
  assert.equal(labelOf('categorical-field'), VARIABLE_TYPE_LABELS.categorical_obs);
  assert.equal(labelOf('continuous-field'), VARIABLE_TYPE_LABELS.continuous_obs);
  const { ANALYSIS_MODES } = await import('../assets/js/app/analysis/options/analysis-modes.js');
  const named = { all: ALL_OPEN_CELLS, visible: VISIBLE_CELLS, pages: PAGES };
  const wrong = [];
  for (const mode of ANALYSIS_MODES.filter(({ options }) => options !== null)) {
    for (const entry of mode.options.entries.filter(({ key, choices }) => (key === 'cells' || key === 'compare') && choices !== undefined)) {
      const offered = typeof entry.choices === 'function' ? entry.choices({ pages: [], categoricalFields: [], numericFields: [] }, mode.options.defaults()) : entry.choices;
      for (const { value, label } of offered) if (named[value] !== undefined && label !== named[value]) wrong.push([mode.name, entry.key, value, label]);
    }
  }
  assert.deepEqual(wrong, []);
});
