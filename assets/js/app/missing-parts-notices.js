/**
 * @fileoverview Parts of the open dataset that are not where it is read from
 * (`data/anndata/missing-parts.js`): the page says it once for a dataset, as
 * its reads first find one missing, and the Dataset box says how many for as
 * long as it is so (`ui/modules/dataset-card.js`). Once they are there, every
 * loaded gene is read again (`DataState.readGenesAgain`), and it says that
 * the dataset is whole where nothing is missing any more, or that the genes
 * shown are not read yet, with Try again.
 *
 * @module missing-parts-notices
 */

import { onMissingParts } from '../data/anndata-reader-client.js';
import { elementNameAt } from '../data/anndata/missing-parts.js';
import { isCancellation } from '../utils/abort.js';
import { formatNames } from '../utils/format-units.js';
import { notices } from '../utils/notices.js';

/**
 * Say what every reader finds missing, and read its genes into `state` again
 * once it is there.
 *
 * @param {Pick<import('./state/core/data-state.js').DataState, 'readGenesAgain'>} state
 * @returns {() => void} Stops
 */
export function installMissingPartsNotices(state) {
  /** What was said of each reader's dataset: the names of what lacked parts. @type {WeakMap<object, string>} */
  const said = new WeakMap();
  const readAgain = client => {
    state.readGenesAgain().then(() => {
      const names = said.get(client);
      if (names === undefined || client.missingParts !== null) return;
      said.delete(client);
      notices.info(`The missing parts of ${names} are there now, and its genes were read again.`, { category: 'data' });
    }, error => {
      if (isCancellation(error)) return;
      notices.error('Missing parts of this dataset are there now, but the genes shown could not be read again. They still have zeros for them.', {
        category: 'data', details: error instanceof Error ? error.message : String(error), action: { label: 'Try again', run: () => readAgain(client) },
      });
    });
  };
  return onMissingParts(({ client, missing, mended }) => {
    if (missing !== null && !said.has(client)) {
      const names = formatNames(missing.elements.map(({ element }) => elementNameAt(element)));
      said.set(client, names);
      notices.warning(`Parts of ${names} are missing where this dataset is read from. Their values are taken as zero, and what is computed from them says so. A file cut short looks the same; the Dataset box says how many.`, { category: 'data' });
    }
    if (mended) readAgain(client);
  });
}
