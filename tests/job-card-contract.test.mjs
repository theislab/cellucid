/**
 * The body of every job's card (`app/jobs/job-card.js`, its words in `app/jobs/job-parts.js`): its title, its bar,
 * one short line, and the rest behind its (i). What is not known is not said,
 * a title and a line are never cut, and a screen reader hears what is news,
 * not every tick.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createJobCard } from '../assets/js/app/jobs/job-card.js';
import { endedLine, jobLine } from '../assets/js/app/jobs/job-parts.js';
import { cardDocument, cardSays } from './helpers/card-dom.mjs';

function makeCard(t, names = { title: 'Save AnnData with this state' }) {
  const dom = cardDocument(t);
  const root = dom.createElement('div');
  dom.body.append(root);
  const card = createJobCard(names);
  root.append(card.head, card.popover, card.bar, card.line, card.said);
  return { dom, card, says: () => cardSays(root) };
}

test('the line is the share, the rate and the time left, each only while it is known', () => {
  assert.equal(jobLine({ share: 53.9, rate: 12 * 1024 ** 2, remainingMs: 13_000 }), '53% · 12 MB/s · ~13 s left');
  assert.equal(jobLine({ rate: 12 * 1024 ** 2 }), '12 MB/s');
  assert.equal(jobLine({ share: 0 }), '0%');
  assert.equal(jobLine({ remainingMs: 13_000 }), '~13 s left');
  assert.equal(jobLine({ share: 99.99 }), '99%', 'a job that still runs is never said to be all done');
  const nothing = jobLine({});
  assert.ok(nothing.length > 0 && !/\d/.test(nothing), 'nothing known: a word, and no figure');
  assert.equal(jobLine({ rate: 0 }), nothing, 'a rate of nothing is none');
  // Why nothing moves takes the place of the figures.
  assert.equal(jobLine({ share: 53, rate: 10, remainingMs: 13_000, state: 'Queued' }), 'Queued');
  const ends = ['done', 'failed', 'cancelled'].map(state => endedLine(/** @type {any} */ (state), 45_000));
  assert.equal(new Set(ends).size, 3);
  for (const line of ends) assert.ok(line.includes('45.0 s'), line);
});

test('the bar moves without a share until one is known, and goes when the job ends', t => {
  const { card, says } = makeCard(t);
  card.write({});
  assert.deepEqual([card.bar.classList.contains('indeterminate'), says().share], [true, null]);
  card.write({ share: 53.9 });
  assert.deepEqual([card.bar.classList.contains('indeterminate'), says().share], [false, 53]);
  card.write({ share: null });
  assert.deepEqual([card.bar.classList.contains('indeterminate'), says().share], [true, null]);
  card.end({ state: 'done', line: 'Done in 45 s', message: 'Saved copy.zarr.zip (9.8 GB).' });
  assert.deepEqual([says().bar, says().line, says().facts], [false, 'Done in 45 s', ['Saved copy.zarr.zip (9.8 GB).']]);
});

test('the step, the amount and the notes are behind the (i), kept current in place; the line shows none of them', t => {
  const { card, says } = makeCard(t);
  card.write({ step: 'Writing the copy', share: 53, rate: 12 * 1024 ** 2, remainingMs: 13_000, amount: '162 MB read' });
  assert.deepEqual([says().line, says().facts], ['53% · 12 MB/s · ~13 s left', ['Step: Writing the copy', '162 MB read']]);
  const lines = card.popover.querySelectorAll('.job-card-facts p');
  card.write({ share: 54, amount: '170 MB read' });
  assert.deepEqual(says().facts, ['Step: Writing the copy', '170 MB read']);
  assert.deepEqual(card.popover.querySelectorAll('.job-card-facts p'), lines, 'a line being read or selected stays the same element');
  card.write({ amount: null, notes: 'The host is busy.' });
  assert.deepEqual(says().facts, ['Step: Writing the copy', 'The host is busy.']);
});

test('a title that does not fit is said short, whole behind the (i) and to a screen reader; with more room it is whole again', t => {
  const long = 'Load field: predicted.celltype.l2.score.with.a.name.that.goes.on';
  const { dom, card, says } = makeCard(t, { title: long, shortTitle: 'Load a field' });
  assert.equal(says().title, long);
  dom.room = 40;
  card.fit();
  card.write({ step: 'Reading' });
  assert.equal(says().title, 'Load a field');
  assert.equal(says().facts[0], long);
  card.end({ state: 'cancelled', line: 'Canceled after 3 s' });
  assert.ok(says().said.startsWith(long), 'what is told names the job in full');
  dom.room = 100;
  card.fit();
  assert.equal(says().title, long);
  assert.ok(!says().facts.includes(long), 'a title shown whole is not said twice');
});

test('a failed job\'s line says it failed and why, in the words that fit; the whole message is behind the (i)', t => {
  const { dom, card, says } = makeCard(t, { title: 'Opening http://127.0.0.1:35215/nope.h5ad' });
  const message = 'Could not open http://127.0.0.1:35215/nope.h5ad: nope.h5ad was not found at 127.0.0.1:35215 (HTTP 404). '
    + 'Check the link, or ask its owner.';
  const lines = [];
  for (const room of [200, 80, 50, 40, 20]) {
    dom.room = room;
    if (lines.length === 0) card.end({ state: 'failed', line: 'Failed after 36 ms', message });
    else card.fit();
    lines.push(says().line);
    assert.ok(says().line.length <= room || says().line === 'Failed after 36 ms', `${says().line} fits ${room}`);
  }
  assert.deepEqual(lines, [
    'Failed: nope.h5ad was not found at 127.0.0.1:35215 (HTTP 404). Check the link, or ask its owner.',
    'Failed: nope.h5ad was not found at 127.0.0.1:35215 (HTTP 404).',
    'Failed: nope.h5ad was not found at 127.0.0.1:35215',
    'Failed after 36 ms',
    'Failed after 36 ms',
  ]);
  assert.deepEqual(says().facts.slice(0, 1), [message]);
  // A message with no lead of the app's is its own reason, whatever colon it holds.
  for (const [said, reason = said] of [
    ['No exact UMAP embedding found in obsm.'],
    ['Requested differential expression gene not found: TP53'],
    ['No gene passes the filter (edgeR filterByExpr: a CPM of 10 or more in 3 samples): compare more samples, or turn the filter off'],
    ['UMAP stopped before it finished: the browser gave it no memory.', 'the browser gave it no memory.'],
    ['The linked data could not be opened: nope.h5ad was not found.', 'nope.h5ad was not found.'],
  ]) {
    const other = makeCard(t, { title: 'Computing' });
    other.dom.room = 200;
    other.card.end({ state: 'failed', line: 'Failed after 2 s', message: said });
    assert.equal(other.says().line, `Failed: ${reason}`);
  }
  // Words in brackets are left out only where they end the sentence; the reason in few words, where the failure has some, comes before that.
  for (const [said, brief, line] of [
    ['This MuData (.h5mu) file breaks the AnnData format: obs has no index. Write it again with mudata.', null, 'Failed after 2 s'],
    ['This MuData (.h5mu) file breaks the AnnData format: obs has no index. Write it again with mudata.', 'The file breaks its format', 'Failed: The file breaks its format'],
    ['nope.h5ad was not found (HTTP 404). Check it.', 'Not found at the address', 'Failed: Not found at the address'],
    ['No cells.', 'The file holds no cells', 'Failed: No cells.'],
  ]) {
    const other = makeCard(t, { title: 'Opening a file' });
    other.dom.room = 40;
    other.card.end({ state: 'failed', line: 'Failed after 2 s', message: said, brief });
    assert.equal(other.says().line, line);
    assert.ok(other.says().facts.includes(said), 'the whole is behind the (i)');
  }
  // The raw words are named behind the (i) only where the message does not hold them already.
  for (const [details, shown] of [
    ['nope.h5ad was not found at 127.0.0.1:35215 (HTTP 404).', []],
    ['TypeError: Load failed', ['Details: TypeError: Load failed']],
  ]) {
    const other = makeCard(t);
    other.card.end({ state: 'failed', line: 'Failed after 9 ms', message, details });
    assert.deepEqual(other.says().facts, [message, ...shown]);
  }
});

test('a screen reader is told the step, each quarter and the outcome, not every tick', t => {
  const { card, says } = makeCard(t);
  assert.equal(card.line.getAttribute('aria-live'), 'off');
  const told = [];
  const write = parts => {
    card.write(parts);
    if (says().said !== told.at(-1)) told.push(says().said);
  };
  write({ step: 'Planning the save' });
  write({ step: 'Writing the copy', share: 0 });
  for (let share = 1; share <= 100; share += 1) write({ share, rate: 1e6 + share, remainingMs: 1000 * (100 - share) });
  card.end({ state: 'done', line: 'Saved in 45 s', message: 'Saved copy.zarr.zip.' });
  told.push(says().said);
  assert.equal(told.length, 6, `a step, the next one, three quarters and the outcome: ${JSON.stringify(told)}`);
  assert.ok(told.slice(1).every(words => words.startsWith('Save AnnData with this state')), 'each names the job it is about');
  assert.ok(told[0].includes('Planning the save') && told[1].includes('Writing the copy'));
  assert.deepEqual(told.slice(2, 5).map(words => words.match(/\d+%/)[0]), ['25%', '50%', '75%']);
  assert.ok(told[5].includes('Saved copy.zarr.zip.'));
});

test('the bar and the (i) are named after the job', t => {
  const { dom, card } = makeCard(t);
  assert.equal(dom.getElementById(card.bar.getAttribute('aria-labelledby')).textContent, 'Save AnnData with this state');
  const info = card.head.querySelector('button');
  assert.ok(info.getAttribute('aria-label').includes('Save AnnData with this state'));
  assert.equal(info.getAttribute('aria-controls'), card.popover.id);
});
