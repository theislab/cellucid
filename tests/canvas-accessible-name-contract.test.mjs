/**
 * The plot canvas is the first Tab stop in the document, and a screen reader
 * hears its description on every focus with no visible panel to check it
 * against. That the canvas is named, described, a group, and described by a
 * host the closed Keyboard Shortcuts panel does not drop is what a browser
 * computes: `canvas-accessible-name.spec.mjs` reads it in each engine (and
 * Chromium's own tree). Here: what the description says, as the served page
 * holds it, against the keys the panel lists and the modes each answers
 * (`NAVIGATION_KEY_MODES`, the table the viewer moves the camera by:
 * `keyboard-shortcut-table-contract.test.mjs` drives it).
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { SHORTCUT_GROUPS } from '../assets/js/app/ui/onboarding/shortcut-table.js';
import { NAVIGATION_KEYS, NAVIGATION_KEY_MODES } from '../assets/js/rendering/navigation-keys.js';
import { parsePage } from './helpers/parsed-page.mjs';

const servedPage = parsePage(await readFile(new URL('../index.html', import.meta.url), 'utf8'));

/** The canvas's description, as a reader hears it. */
function describedText() {
  const canvas = servedPage.getElementById('glcanvas');
  const host = servedPage.getElementById(canvas.getAttribute('aria-describedby'));
  assert.notEqual(host, null, 'the canvas names its description host');
  assert.match(host.spokenText, /\S/, 'the description host must not be empty');
  return host.spokenText;
}

/** Standalone single characters are the keys the description names. */
function keysIn(text) {
  return new Set(
    Array.from(text.matchAll(/(?:^|\s)([A-Z=?-])(?=\s|$)/g), match => match[1])
  );
}

/**
 * The description split into the clauses a reader hears as separate claims.
 *
 * A description is one spoken sentence, so "W A S D orbit or pan" and "= and -
 * zoom" are two promises, not one. A new claim begins wherever a new run of key
 * names begins — keys joined only by spaces or "and" belong to the same claim —
 * so the split survives however the prose between them is punctuated. That is
 * what lets a claim be checked against the handler that serves it rather than
 * against the whole sentence, where any word satisfies any key.
 */
function describedClauses() {
  const text = describedText().replace(/^Keyboard:\s*/, '');
  const starts = [];
  let previousEnd = null;
  for (const match of text.matchAll(/(?:^|\s)([A-Z=?-])(?=\s|$)/g)) {
    const keyIndex = match.index + match[0].length - 1;
    const between = previousEnd === null
      ? null
      : text.slice(previousEnd, keyIndex);
    if (between === null || !/^\s*(?:and\s+)?$/.test(between)) {
      starts.push(keyIndex);
    }
    previousEnd = keyIndex + 1;
  }
  assert.ok(starts.length >= 4, 'the description must still make several claims');
  return starts.map((start, index) => text
    .slice(start, index + 1 < starts.length ? starts[index + 1] : text.length)
    .replace(/[\s,]*(?:\band\b)?[\s,]*$/, '')
    .trim());
}

/** The one clause that names every key in `keys`, and no other clause may. */
function clauseNaming(keys) {
  const matching = describedClauses().filter(clause => {
    const named = keysIn(clause);
    return keys.every(key => named.has(key));
  });
  assert.equal(
    matching.length,
    1,
    `exactly one clause may describe ${keys.join(' ')} (found ${matching.length})`
  );
  return matching[0];
}

test('every key the canvas description names is a key the shortcuts panel lists', () => {
  // The panel is drawn from the one shortcut table (`shortcut-table.js`).
  const listed = new Set(SHORTCUT_GROUPS.flatMap(group => group.rows.flatMap(row => row.combos.flatMap(combo => combo.keys))));
  // Standalone single characters in the description are key names. Anything
  // spoken as a key has to be a key the panel documents, or the two drift.
  const named = keysIn(describedText());
  assert.ok(
    named.size >= 8,
    `the description must still name the navigation keys (found ${named.size})`
  );
  for (const key of named) {
    assert.ok(listed.has(key), `the shortcuts panel must document the "${key}" key the canvas announces`);
  }
});

/*
 * Naming the right keys is not the same as saying the right thing about them.
 * A description such as "W A S D orbit or pan, = and - zoom" names keys that
 * are real and in the panel and still claims wrongly: free-fly moves on
 * W A S D, and free-fly has no keyboard zoom at all. A presence check cannot
 * see that, and a screen-reader user hears this sentence on every focus with no
 * visible panel to check it against, so the claims are pinned to the handlers.
 */

test('the movement keys are not described as orbit and pan only', () => {
  // Every one of W A S D moves the free-fly camera, so a description that
  // offers only the orbit and planar behaviors hides a whole navigation mode.
  for (const movement of ['forward', 'left', 'back', 'right']) {
    assert.ok(NAVIGATION_KEY_MODES[movement].includes('free'), `free-fly must still move on ${movement}`);
  }
  assert.deepEqual(['forward', 'left', 'back', 'right'].flatMap(movement => NAVIGATION_KEYS[movement]), ['KeyW', 'KeyA', 'KeyS', 'KeyD']);

  const clause = clauseNaming(['W', 'A', 'S', 'D']);
  assert.match(
    clause,
    /\bmove|\bfly/i,
    `"${clause}" describes only orbit and pan, but these keys also move the `
    + 'free-fly camera'
  );
});

test('the zoom keys are described as the two modes that answer them', () => {
  // Free-fly answers no zoom key, so an unqualified "= and - zoom" is a
  // gesture the app ignores in one of its three navigation modes.
  for (const movement of ['zoomIn', 'zoomOut']) {
    assert.deepEqual(NAVIGATION_KEY_MODES[movement], ['orbit', 'planar'], `free-fly answers ${movement}: the description may drop its scope clause`);
  }
  assert.deepEqual(NAVIGATION_KEYS.zoomIn, ['Equal', 'BracketRight'], 'orbit and planar must still zoom in on = and ]');

  const clause = clauseNaming(['=', '-']);
  for (const mode of [/\borbit/i, /\bplanar/i]) {
    assert.match(
      clause,
      mode,
      `"${clause}" must name the modes where these keys work, because the `
      + 'third mode ignores them'
    );
  }
  assert.doesNotMatch(
    clause,
    /free-fly/i,
    `"${clause}" offers keyboard zoom in free-fly, where nothing reads it`
  );
});

test('the mode-switch keys name every mode the description scopes claims to', () => {
  // The scope clauses above are only meaningful if the reader has been told the
  // modes exist, and the keys that reach them.
  const clause = clauseNaming(['O', 'P', 'G']);
  for (const mode of [/\borbit/i, /\bplanar/i, /free-fly/i]) {
    assert.match(
      clause,
      mode,
      `"${clause}" scopes other claims by mode without naming every mode`
    );
  }
});
