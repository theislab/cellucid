/**
 * The words of a button, a link, a label or a summary that stands are changed
 * where they stand (`writeText`, `app/utils/dom-utils.js`), so a press on them
 * in Safari is never lost. `helpers/control-words.mjs` says which names of a
 * module are such controls, and which it cannot know.
 */
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { relativePath } from '../scripts/lib/relative-path.mjs';
import { controlWordsWrittenAnew, idsInControls } from './helpers/control-words.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const APP = path.join(ROOT, 'assets', 'js', 'app');

const IDS = idsInControls('<!-- <button id="gone"> --><button id="bar"><span id="bar-name"></span></button><p id="line"></p><label>Name <input id="box"></label>');
/** The lines of a module on which it writes a control's words anew. */
const lines = (...code) => controlWordsWrittenAnew('a.js', code.join('\n'), IDS).map(found => Number(found.split(':')[1]));

test('an id counts inside a control and on one, in the page that is read', () => {
  assert.deepEqual([...IDS], ['bar', 'bar-name', 'box']);
});

test('a control\'s words written anew are found, however the module knows that it is one', () => {
  for (const [known, name] of [
    ["const save = doc.createElement('button');", 'save'],
    ["const save = createButton({ label: 'Save' });", 'save'],
    ["this._save = el('button', 'btn');", 'this._save'],
    ["const dom = { open: element('a') };", 'dom.open'],
    ["const save = doc.createElement('button');", "save.querySelector('span')"],
    ["const name = doc.getElementById('bar-name');", 'name'],
    ["const name = doc.querySelector('#bar-name');", 'name'],
    ["const IDS = { bar: 'bar' };", 'dom.bar'],
    ['/** @param {{allow: HTMLButtonElement, who: HTMLElement}} dom */', 'dom.allow'],
    ['/** @param {HTMLAnchorElement|null} [options.link] */', 'link'],
  ]) assert.deepEqual(lines(known, 'function draw(words) {', `  ${name}.textContent = words;`, '}'), [3], known);
});

test('the first words of a control, another element\'s, and a name of both are left alone', () => {
  for (const code of [
    ['function made(words) {', "  const save = doc.createElement('button');", '  save.textContent = words;', '  return save;', '}'],
    ["const line = doc.getElementById('line');", 'function draw(words) { line.textContent = words; }'],
    ["const save = doc.createElement('button');", 'function draw(words) { writeText(save, words); }'],
    ["const root = doc.createElement('button');", "function other() { const root = doc.createElement('p'); return () => { root.textContent = 'a'; }; }"],
  ]) assert.deepEqual(lines(...code), [], code.join('\n'));
});

test('no module writes the words of a control that stands anew', async () => {
  const ids = idsInControls(await readFile(path.join(ROOT, 'index.html'), 'utf8'));
  const names = (await readdir(APP, { recursive: true })).filter(name => name.endsWith('.js'));
  const found = (await Promise.all(names.map(async name => {
    const file = path.join(APP, name);
    return controlWordsWrittenAnew(relativePath(ROOT, file), await readFile(file, 'utf8'), ids);
  }))).flat();
  assert.deepEqual(found, [], 'write them with writeText (app/utils/dom-utils.js): a press on words made anew is lost in Safari');
});
