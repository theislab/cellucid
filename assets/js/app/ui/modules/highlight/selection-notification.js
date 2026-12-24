/**
 * Exact local-selection delivery to the connected Python, Jupyter or R host.
 */

import { notices } from '../../../../utils/notices.js';
import { requireKeys } from '../../../../utils/exact-record.js';
import { ContractError, failureDetails, joinFailure, sayFailure } from '../../../../utils/errors.js';
import { viewerHostWords } from '../../../../data/viewer-protocol.js';

const DELIVERY_KEYS = new Set([
  'viewerHostSource',
  'cellIndices',
  'source',
  'onFailure'
]);
const SELECTION_SOURCES = new Set([
  'annotation',
  'box',
  'lasso',
  'knn',
  'proximity'
]);

function requireDelivery(options) {
  requireKeys(options, [], DELIVERY_KEYS, 'Selection delivery options');
  // A cell list (ascending Uint32Array) by the selection tools' contract;
  // the viewer channel checks the order while it encodes the cells.
  if (!(options.cellIndices instanceof Uint32Array)) {
    throw new ContractError('selection-delivery-cells', 'Selection delivery cellIndices must be a cell list (Uint32Array)');
  }
  if (!SELECTION_SOURCES.has(options.source)) {
    throw new ContractError('selection-delivery-source', `Unknown selection delivery source: ${options.source}`);
  }
  if (typeof options.onFailure !== 'function') {
    throw new ContractError('selection-delivery-callback', 'Selection delivery requires an onFailure callback');
  }
  if (
    options.viewerHostSource !== null
    && (
      typeof options.viewerHostSource !== 'object'
      || typeof options.viewerHostSource.notifySelection !== 'function'
    )
  ) {
    throw new ContractError('selection-host-source',
      'Viewer host selection source must expose notifySelection() or be null'
    );
  }
  return options;
}

/**
 * Say that a selection the viewer kept did not reach its host, naming the
 * host as `runtime` (`viewerHostSource.getHostRuntime()`) does.
 *
 * @param {unknown} error
 * @param {string} source - The selection tool (`lasso`, `knn`, `proximity`)
 * @param {string|null} runtime
 */
export function showSelectionDeliveryFailure(error, source, runtime) {
  const exactError = error instanceof Error
    ? error
    : new ContractError('selection-delivery-rejected', 'Viewer host selection delivery rejected with a non-Error value');
  console.error(`[Highlight] ${source} selection delivery failed`, exactError);
  notices.error(
    `${joinFailure(`The selection is kept here, but ${viewerHostWords(runtime).name} was not told of it`, sayFailure(exactError))}`,
    { ...failureDetails(exactError), category: 'connectivity' }
  );
}

export function deliverSelectionToViewerHost(options) {
  const {
    viewerHostSource,
    cellIndices,
    source,
    onFailure
  } = requireDelivery(options);
  if (viewerHostSource === null) return Promise.resolve(false);

  const delivery = viewerHostSource.notifySelection(cellIndices, source);
  if (!(delivery instanceof Promise)) {
    throw new ContractError('selection-notify-promise', 'Viewer host notifySelection() must return a Promise');
  }
  return delivery.then(
    () => true,
    error => {
      onFailure(error);
      return false;
    }
  );
}
