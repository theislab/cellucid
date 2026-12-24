/**
 * @fileoverview A matrix read after its map
 * (`data/anndata/transcode/matrix-market.js`): the page says the pass over
 * it while it runs (one notification: for how many cells, how many bytes,
 * and what the pass's own read says: how far, how fast, how long it still
 * takes, `showReadsOn`), and once the open cells were read again on the store it made,
 * reads every loaded gene on the cells it holds
 * (`DataState.readGenesForMoreCells`). A gene picked before any cell's
 * matrix rows are held waits for the share in the reader worker
 * (`anndata-reader-worker.js` `awaitHeldGenes`) and is drawn with its
 * values; meanwhile the page states the opening's gene sample, no cell read
 * (`DataState.getGeneSample`), never every cell.
 *
 * @module matrix-share-notices
 */

import { onMatrixShare } from '../data/anndata-reader-client.js';
import { showReadsOn } from '../data/read-activity-log.js';
import { notices } from '../utils/notices.js';
import { formatBytes, formatCount, formatCountOf } from '../utils/format-units.js';
import { isCancellation } from '../utils/abort.js';

/**
 * Say every reader's matrix passes and read their genes into `state`.
 *
 * @param {Object} state - DataState
 * @returns {() => void} Stops
 */
export function installMatrixShareNotices(state) {
  const notifications = notices;
  let id = null;
  let stopShowing = null;
  const shown = () => id !== null && notifications.hasNotification(id);
  const ended = () => {
    id = null;
    stopShowing?.();
    stopShowing = null;
  };
  const stop = onMatrixShare(message => {
    if (message.event === 'genes-arriving') {
      const parts = {
        step: `Reading ${formatBytes(message.bytes)} of the matrix`,
        notes: `For the genes of ${formatCountOf(message.cells, 'cell')} of ${formatCount(message.of)}.`,
      };
      if (shown()) notifications.updateProgress(id, null, parts);
      else id = notifications.loading('Read the matrix', { category: 'data', ...parts });
      stopShowing?.();
      stopShowing = showReadsOn('matrix-share', {
        owns: activity => activity.kind === 'matrix-share',
        show: ({ share, step, notes, ...read }) => {
          if (shown()) notifications.updateProgress(id, share, { ...read, step: step ?? parts.step, notes: notes ?? parts.notes });
        },
      });
      return;
    }
    if (message.error !== undefined) {
      const text = `The matrix could not be read: ${message.error.message}`;
      if (id === null) notifications.error(text, { category: 'data' });
      else notifications.fail(id, text);
      ended();
      return;
    }
    const sample = message.sample ?? null;
    if (id !== null) {
      notifications.complete(id, sample === null ? 'Genes are read for every open cell' : `Genes are read for ${formatCountOf(sample.cells, 'cell')}`);
      ended();
    }
    // A growth asked for by the person (Genes read for) reads them itself.
    if (state.getGeneSampleGrowth?.() != null) return;
    state.readGenesForMoreCells(sample?.cells ?? state.pointCount).catch(error => {
      if (!isCancellation(error)) console.error('[Cellucid] The genes of the matrix read could not be shown:', error);
    });
  });
  return () => {
    stop();
    ended();
  };
}
