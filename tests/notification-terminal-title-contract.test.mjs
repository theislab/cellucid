/**
 * A job's card keeps one title from its start to its end: the title names the
 * job, never how it goes, so it stays true once the job finished, failed or
 * was canceled, and two jobs at once are told apart by it. How the job goes
 * is its one line's to say, and how it ended too.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { NotificationCenter } from '../assets/js/app/notification-center.js';
import { cardDocument, cardSays } from './helpers/card-dom.mjs';

/** A center on a document of its own, its dismissal timers unrun, every card on screen at once. */
function createCenter(t) {
  const dom = cardDocument(t);
  const center = new NotificationCenter();
  center.initialized = true;
  center.container = dom.createElement('div');
  dom.body.append(center.container);
  center._scheduleDismiss = () => {};
  t.after(() => center.dismissAll());
  const shown = id => {
    center.reveal(id);
    return id;
  };
  const says = id => cardSays(center.notifications.get(id).element);
  return { center, dom, shown, says };
}

test('a job keeps its title when it finishes, fails and is canceled; its line says which', t => {
  const { center, shown, says } = createCenter(t);
  const ends = {
    done: id => center.complete(id, 'Exported 1 file'),
    failed: id => center.fail(id, 'The renderer lost its context.'),
    cancelled: id => center.cancelled(id),
  };
  for (const [how, end] of Object.entries(ends)) {
    const id = shown(center.loading('Export the figure', { category: 'render', step: 'Drawing the PNG' }));
    assert.deepEqual([says(id).title, says(id).bar], ['Export the figure', true], how);
    const running = says(id).line;
    end(id);
    assert.equal(says(id).title, 'Export the figure', how);
    assert.equal(says(id).bar, false, `${how}: no bar stays on a job that ended`);
    assert.notEqual(says(id).line, running, how);
  }
});

test('a screen reader hears a job\'s name once, also where what came of it begins with the name', t => {
  const { center, shown, says } = createCenter(t);
  const heard = (title, outcome) => {
    const id = shown(center.loading(title, { category: 'calculation' }));
    center.complete(id, outcome);
    return says(id).said;
  };
  assert.equal(heard('ComBat', 'ComBat: 20 batches. The next neighbors read it.'), 'ComBat: 20 batches. The next neighbors read it.');
  assert.equal(heard('Export the figure', 'Exported 1 file'), 'Export the figure: Exported 1 file');
});

test('a byte tracker keeps the title of what it loads, through its end', t => {
  const { center, shown, says } = createCenter(t);
  for (const end of [id => center.completeDownload(id), id => center.failDownload(id, 'the server answered 404'), id => center.cancelDownload(id)]) {
    const tracker = center.startDownload('Load the session file');
    const card = shown(`download-${tracker}`);
    center.updateDownload(tracker, 960);
    assert.equal(says(card).title, 'Load the session file');
    end(tracker);
    assert.equal(says(card).title, 'Load the session file');
    assert.throws(() => center.updateDownload(tracker, 970), { code: 'download-tracker-missing' }, 'its tracker ended with it');
  }
});

test('a failure is said on the line, as one, when it fits there, with its whole sentence and its own words behind the (i)', t => {
  const { center, dom, shown, says } = createCenter(t);
  dom.room = 60;
  const short = shown(center.loading('Load the saved state'));
  center.fail(short, 'The browser did not allow writing.', { details: 'NotAllowedError: 12' });
  assert.equal(says(short).line, 'Failed: The browser did not allow writing.');
  assert.ok(says(short).facts.some(line => line.includes('NotAllowedError: 12')));

  const long = shown(center.loading('Load the saved state'));
  const sentence = 'It does not hold together as a history. It was not opened; the history shown is unchanged.';
  center.fail(long, sentence, { details: 'history t-1: a group cuts the run of turn "u1"' });
  assert.ok(says(long).line.length <= 60 && !sentence.startsWith(says(long).line), 'a short line of its own, never the sentence cut');
  assert.ok(says(long).facts.includes(sentence));
  assert.ok(says(long).facts.some(line => line.includes('history t-1')));
  assert.ok(says(long).said.includes(sentence), 'a screen reader is told why');
});

test('a broken invariant\'s sentence says its words are under Details, where the card has them', async t => {
  const { failureDetails, sayFailure, failureSentence, INTERNAL_FAILURE, INTERNAL_FAILURE_WITH_DETAILS } = await import('../assets/js/utils/errors.js');
  const bug = new TypeError('values.get is not a function');
  const { center } = createCenter(t);
  const tracker = center.startDownload('Load the saved state');
  center.failDownload(tracker, sayFailure(bug), failureDetails(bug));
  assert.equal(center.notifications.get(`download-${tracker}`).options.message, INTERNAL_FAILURE_WITH_DETAILS);
  const id = center.error(`Export failed: ${sayFailure(bug)}`, { ...failureDetails(bug) });
  assert.equal(center.notifications.get(id).options.message, `Export failed: ${INTERNAL_FAILURE_WITH_DETAILS}`);
  const whole = center.error(failureSentence(bug), { ...failureDetails(bug) });
  assert.equal(center.notifications.get(whole).options.message, `A${INTERNAL_FAILURE_WITH_DETAILS.slice(1)}`);
  // Without Details (a status line, a chat note, a card given none) the sentence is said alone.
  const bare = center.error(`Export failed: ${sayFailure(bug)}`);
  assert.equal(center.notifications.get(bare).options.message, `Export failed: ${INTERNAL_FAILURE}`);
});

test('a job\'s card takes its parts, never a message while it runs, and no notice takes a job\'s parts', t => {
  const { center, shown, says } = createCenter(t);
  assert.throws(() => center.show({ type: 'loading', message: 'Reading' }), TypeError, 'a job needs a title');
  assert.throws(() => center.loading('Reading', { message: 'x' }), TypeError);
  assert.throws(() => center.info('Saved.', { share: 10 }), TypeError);
  const id = shown(center.loading('Read the matrix'));
  assert.throws(() => center.show({ id, message: 'half way' }), TypeError);
  assert.throws(() => center.updateProgress(id, 10, { line: 'x' }), TypeError);
  assert.throws(() => center.updateProgress(id, 101), TypeError);
  // What was said of the job stays until it changes.
  center.updateProgress(id, 10, { step: 'Reading 4 GB', amount: '1 GB read' });
  center.updateProgress(id, 20);
  assert.deepEqual([says(id).share, says(id).facts], [20, ['Step: Reading 4 GB', '1 GB read']]);
});

test('an outcome with one thing left to do is a job\'s card with that button', t => {
  const { center, says } = createCenter(t);
  let shows = 0;
  const id = center.success('Neighbors computed', {
    title: 'Neighbors', line: 'Done in 12 s', action: { label: 'Show', run: () => { shows += 1; } }, duration: 0,
  });
  const { title, line, buttons, facts } = says(id);
  assert.deepEqual([title, line, facts], ['Neighbors', 'Done in 12 s', ['Neighbors computed']]);
  assert.ok(buttons.includes('Show'));
  center.notifications.get(id).element.querySelector('.notification-action').click();
  assert.equal(shows, 1);
  assert.equal(center.hasNotification(id), false);
});
