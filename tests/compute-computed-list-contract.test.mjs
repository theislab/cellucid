/**
 * The Computed list's diagnostics (`assets/js/app/compute/ui/computed-list.js`)
 * leave nothing reading and draw nothing again for nothing:
 *
 * - a diagnostic's draws go one at a time: a newer pick stops the read under
 *   way, and closing its details stops the last, so no read of a diagnostic
 *   nobody waits for is left open (`diagnosticDraws`, through the signal
 *   `compute.diagnostic` takes to its reads);
 * - a row is drawn anew only when what it is drawn from changed
 *   (`rowDrawnFrom`): a result landing or going out of date leaves every
 *   other row, and the diagnostic its open details show, as it is, a result
 *   computed from a row included (only a diagnostic that reads what was
 *   computed from it is drawn again);
 * - the root a result names (an element of one cell, `uns['iroot']`) is the
 *   cell its details mark, by its original position as the store said it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { diagnosticDraws, rootCellOf, rowDrawnFrom } from '../assets/js/app/compute/ui/computed-list.js';
import { isCancellation } from '../assets/js/utils/abort.js';

/** A `compute.diagnostic` whose reads stay open until answered or stopped, each open read held by its signal. */
function readingCompute() {
  const open = new Set();
  const asked = [];
  return {
    open,
    asked,
    answer: (read, value) => read.resolve(value),
    compute: {
      diagnostic(name, id, { choice, signal }) {
        assert.ok(signal instanceof AbortSignal, 'each draw is asked with a signal that stops it');
        return new Promise((resolve, reject) => {
          const read = { name, id, choice, signal, resolve: value => { open.delete(read); resolve(value); } };
          open.add(read);
          asked.push(read);
          signal.addEventListener('abort', () => {
            open.delete(read);
            reject(signal.reason);
          }, { once: true });
        });
      },
    },
  };
}

test('a newer pick stops the read under way, and closing the details stops the last: no read is left open', async () => {
  const fake = readingCompute();
  const draws = diagnosticDraws(fake.compute, 'obs/total_counts');
  const first = draws.draw('distributions', { metric: 'log1p_total_counts' });
  const second = draws.draw('distributions', { metric: 'log1p_n_genes_by_counts' });
  assert.deepEqual(await first, { stopped: true }, 'the first pick is superseded');
  const [stoppedRead, current] = fake.asked;
  assert.equal(stoppedRead.signal.aborted, true);
  assert.equal(stoppedRead.signal.reason.kind, 'superseded');
  assert.deepEqual([...fake.open], [current], 'only the newest read is open');
  // Answered, the newest is drawn.
  fake.answer(current, { plot: 'p' });
  assert.deepEqual(await second, { stopped: false, diagnostic: { plot: 'p' } });
  assert.equal(current.signal.aborted, false);

  // Closed mid-read: the read is stopped, and nothing is left reading.
  const third = draws.draw('counts-genes-mt', {});
  draws.stop();
  assert.deepEqual(await third, { stopped: true });
  assert.equal(fake.asked[2].signal.reason.kind, 'closed');
  assert.equal(fake.open.size, 0);
  // Stopping with nothing under way stops nothing.
  draws.stop();
});

test('a draw that fails for another reason says so; a draw stopped is no failure', async () => {
  const failing = diagnosticDraws({ diagnostic: async () => { throw new TypeError('the column is gone'); } }, 'obs/total_counts');
  await assert.rejects(failing.draw('distributions', {}), new TypeError('the column is gone'));
  const fake = readingCompute();
  const draws = diagnosticDraws(fake.compute, 'obs/total_counts');
  const asked = draws.draw('distributions', {});
  draws.stop();
  const outcome = await asked;
  assert.deepEqual(outcome, { stopped: true });
  assert.ok(isCancellation(fake.asked[0].signal.reason));
});

test('a row is drawn anew only when what it is drawn from changed', () => {
  const row = { id: 'qc-1', result: 'obs/total_counts', state: 'ready', cells: 561947, keys: ['total_counts'], staleReasons: [], dependants: [], title: 'QC metrics', asked: null };
  // Each part of it the row shows draws it anew: its state, stale reasons, cells, name, title, elements and Run again.
  for (const [part, value] of [
    ['state', 'out-of-date'], ['staleReasons', ['its matrix changed']], ['cells', 1000], ['result', 'obs/total_counts_2'],
    ['title', 'QC flags'], ['keys', ['total_counts_2']], ['asked', { type: 'compute.qc_metrics', params: {} }],
    ['elements', [{ slot: 'obs', key: 'total_counts', modality: null, structure: 'obs-column', final: true, lands: 'field' }]],
  ]) {
    assert.notEqual(rowDrawnFrom({ ...row, [part]: value }), rowDrawnFrom(row), part);
  }
  // A result computed from it (QC flags from QC metrics) does not: only a diagnostic that reads its dependants is drawn
  // again (`reads.dependants`), and Remove asks the list as it stands when it is pressed.
  assert.equal(rowDrawnFrom({ ...row, dependants: ['obs/outlier'] }), rowDrawnFrom(row));
  // What changes under a person who has the row's plot open, or a name in it half typed, is written in place.
  for (const [part, value] of [['otherCells', { sentence: 'It is of 900 cells; 800 are shown.' }], ['visitOnly', 'It is held for this visit only.']]) {
    assert.equal(rowDrawnFrom({ ...row, [part]: value }), rowDrawnFrom(row), part);
  }
  // A row object made again with the same facts (the list asked again after another result landed) is drawn from the same.
  assert.equal(rowDrawnFrom(structuredClone(row)), rowDrawnFrom(row));
});

test('the root a result marks is its one-cell element\'s original position, and a result of none marks nothing', () => {
  const element = (structure, about) => ({ slot: 'uns', key: 'k', modality: null, role: 'final', structure, digest: 'd', about });
  const dpt = { elements: [{ ...element('obs.numbers', { encoding: 'array' }), slot: 'obs' }, element('uns.cell', { encoding: 'numeric-scalar', value: 561 })] };
  assert.equal(rootCellOf(dpt), 561);
  assert.equal(rootCellOf({ elements: [element('uns.abstraction', { encoding: 'dict' })] }), null, 'a graph of groups names no cell');
  assert.equal(rootCellOf({ elements: [element('uns.cell', { encoding: 'numeric-scalar' })] }), null, 'a cell the store said nothing of');
  assert.equal(rootCellOf(undefined), null, 'a result no longer mounted');
});
