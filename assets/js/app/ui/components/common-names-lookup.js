/**
 * @fileoverview The common names a search or a list of genes knows (`PD-1`,
 * `CD20`): read when a name is first typed that no gene has, once the typing
 * rests, so nothing is downloaded before one is wanted and a keystroke waits
 * for nothing. Until they are read, and where they cannot be, the list works
 * by the genes' own names, and a line says which.
 *
 * @module ui/components/common-names-lookup
 */

import { debounce } from '../../../utils/debounce.js';
import { cancelled, onAbort } from '../../../utils/abort.js';
import { isQuietFailure } from '../../actions/control-dispatch.js';
import { readCommonNames, readingNamesText } from '../../../data/library/dataset-common-names.js';

/** How long the typing rests before the names are read. */
const REST_MS = 250;

/** @typedef {import('../../../data/library/common-names.js').DatasetCommonNames} DatasetCommonNames */

/**
 * @param {{
 *   genes: () => import('../../../data/library/gene-match.js').DatasetGenes,
 *   onRead: () => void,
 *   signal?: AbortSignal|null,
 *   read?: typeof readCommonNames,
 * }} options - `genes`: the genes listed now; `onRead`: told when there is more to know than the last `ask` said: the names, that
 *   they are being downloaded, or that they could not be; `signal`: ends the lookup with its owner
 * @returns {{ask: () => {names: DatasetCommonNames|null, said: string|null}, whenRead: () => Promise<DatasetCommonNames|null>, leave: () => void, closed: () => void, forget: () => void}}
 *   `ask`: the names as far as they are read, asking for them when they are not, and a line about them; `leave`: what is typed
 *   needs none, so none asked for by the letters before it are read; `whenRead`: the names,
 *   once they are read, null where there are none to have; `closed`: the list closed, so a read that failed is tried again when it
 *   opens; `forget`: the genes listed changed
 */
export function createCommonNamesLookup({ genes, onRead, signal = null, read = readCommonNames }) {
  /** The names of the genes listed: what is read, and what is said of it. */
  let state = fresh();

  function fresh() {
    return { controller: new AbortController(), reading: null, names: null, said: null, failed: false };
  }

  function start(asked) {
    /** What the last `ask` could say, so that a list is drawn again only for more. */
    let told = null;
    asked.reading ??= read(genes(), {
      signal: asked.controller.signal,
      onDownload: said => {
        asked.said = readingNamesText(said);
        told = asked.said;
        if (state === asked) onRead();
      },
    }).then(names => {
      asked.names = names;
      asked.said = null;
      return names;
    }, error => {
      asked.failed = true;
      asked.said = isQuietFailure(error) ? null : 'The common names of genes could not be read.';
      return null;
    }).finally(() => {
      if (state === asked && (asked.names !== null || asked.said !== told)) onRead();
    });
    return asked.reading;
  }

  const rest = debounce(asked => { void start(asked); }, REST_MS);

  function forget() {
    rest.cancel();
    state.controller.abort(cancelled('superseded', 'Other genes are listed.'));
    state = fresh();
  }
  onAbort(signal, forget);

  return Object.freeze({
    ask() {
      if (state.reading === null && signal?.aborted !== true) rest(state);
      return { names: state.names, said: state.said };
    },
    leave: () => { rest.cancel(); },
    whenRead: () => {
      rest.cancel();
      return signal?.aborted === true ? Promise.resolve(null) : start(state);
    },
    closed() {
      if (state.failed) forget();
    },
    forget,
  });
}
