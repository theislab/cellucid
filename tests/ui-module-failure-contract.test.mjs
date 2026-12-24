import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { reportFigureExportFailure } from '../assets/js/app/ui/modules/figure-export/figure-export-engine.js';
import { deliverSelectionToViewerHost, showSelectionDeliveryFailure } from '../assets/js/app/ui/modules/highlight/selection-notification.js';
import { ContractError } from '../assets/js/utils/errors.js';
import { cardDocument } from './helpers/card-dom.mjs';

const UI_MODULE_ROOT = new URL('../assets/js/app/ui/modules/', import.meta.url);

test('Viewer host highlight delivery reports asynchronous failure exactly once', async () => {
  const failure = new Error('synthetic viewer host delivery failure');
  const observed = [];

  await deliverSelectionToViewerHost({
    viewerHostSource: {
      async notifySelection() {
        throw failure;
      }
    },
    cellIndices: Uint32Array.of(1, 4, 9),
    source: 'lasso',
    onFailure(error) {
      observed.push(error);
    }
  });

  assert.deepEqual(observed, [failure]);
});

// A `ContractError`'s own words go under Details, so its card carries them beside the time these reporters give it.
for (const [what, report] of [
  ['a selection its host was not told of', error => showSelectionDeliveryFailure(error, 'lasso', 'python')],
  ['a figure export that failed', error => reportFigureExportFailure(error)],
]) {
  test(`${what} is said on one card that keeps the failure's own words, a problem inside Cellucid included`, t => {
    const dom = cardDocument(t);
    const center = getNotificationCenter();
    center.initialized = true;
    center.container = dom.createElement('div');
    dom.body.append(center.container);
    center._scheduleDismiss = () => {};
    t.after(() => center.dismissAll());
    const logged = t.mock.method(console, 'error', () => {});
    report(new ContractError('selection-delivery-cells', 'the exact words'));
    const cards = [...center.notifications.values()];
    assert.equal(cards.length, 1);
    assert.match(cards[0].element.querySelector('.notification-details-text').textContent, /the exact words/);
    assert.equal(logged.mock.callCount(), 1, 'the failure is logged, and nothing of how its card was asked for');
  });
}

test('Viewer host highlight delivery rejects a non-Promise transport contract', () => {
  assert.throws(
    () => deliverSelectionToViewerHost({
      viewerHostSource: {
        notifySelection() {
          return undefined;
        }
      },
      cellIndices: Uint32Array.of(2),
      source: 'knn',
      onFailure() {}
    }),
    { code: 'selection-notify-promise' }
  );
});

test('assigned UI modules contain no swallowed catch or alternate drag payload', async () => {
  const filenames = [
    'field-selector.js',
    'legend/categorical-legend.js',
    'highlight/annotation-selection.js',
    'highlight/lasso-selection.js',
    'highlight/knn-selection.js',
    'highlight/proximity-selection.js',
    'highlight/selection-notification.js'
  ];
  const sources = await Promise.all(
    filenames.map(filename => readFile(new URL(filename, UI_MODULE_ROOT), 'utf8'))
  );
  const source = sources.join('\n');

  assert.doesNotMatch(source, /catch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\/[^\n]*\s*)?\}/);
  assert.doesNotMatch(source, /dataTransfer.*text\/plain|text\/plain.*dataTransfer/);
});
