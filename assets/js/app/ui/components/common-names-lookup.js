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

/** What a control says while a name a person gave it waits for those of the genes. */
export const READING_NAMES_LINE = 'Reading the gene names…';

/** What one says that could not have them, and goes by the genes' own names alone. */
export const UNREAD_NAMES_LINE = 'The common names of genes could not be read.';

/** @typedef {import('../../../data/library/common-names.js').DatasetCommonNames} DatasetCommonNames */

/**
 * @param {{
 *   genes: () => import('../../../data/library/gene-match.js').DatasetGenes,
 *   onRead: () => void,
 *   signal?: AbortSignal|null,
 *   read?: typeof readCommonNames,
 * }} options - `genes`: the genes listed now; `onRead`: told when there is more to know than the last `ask` said: the names, that
 *   they are being downloaded, that there are none, or that they could not be; `signal`: ends the lookup with its owner
 * @returns {{ask: () => {names: DatasetCommonNames|null, said: string|null, awaited: boolean, unread: boolean}, whenRead: () => Promise<DatasetCommonNames|null>, leave: () => void, closed: () => void, forget: () => void}}
 *   `ask`: the names as far as they are read, asking for them when they are not, a line about them, and whether Enter waits for
 *   them (`awaited`): not once they are read or found to be none, nor where the last read of them failed (`unread`), for a
 *   network that is not there would hold every Enter; `leave`: what is typed needs none, so none asked for by the letters before it are read;
 *   `whenRead`: the names of the genes listed by then, once they are read, null where there are none to have; `closed`: the list closed, so a read that failed
 *   is tried again when it opens; `forget`: the genes listed changed
 */
export function createCommonNamesLookup({ genes, onRead, signal = null, read = readCommonNames }) {
  /** The names of the genes listed: what is read, and what is said of it. */
  let state = fresh();
  /** Whether the last read failed. */
  let outOfReach = false;

  function fresh() {
    return { controller: new AbortController(), reading: null, names: null, said: null, failed: false, over: false };
  }

  function start(asked) {
    asked.reading ??= read(genes(), {
      signal: asked.controller.signal,
      onDownload: said => {
        asked.said = readingNamesText(said);
        if (state === asked) onRead();
      },
    }).then(names => {
      asked.names = names;
      asked.said = null;
      outOfReach = false;
      return names;
    }, error => {
      asked.failed = true;
      if (isQuietFailure(error)) asked.said = null;
      else {
        asked.said = UNREAD_NAMES_LINE;
        outOfReach = true;
      }
      return null;
    }).finally(() => {
      asked.over = true;
      if (state === asked) onRead();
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
      const ended = signal?.aborted === true;
      if (state.reading === null && !ended) rest(state);
      return { names: state.names, said: state.said ?? (outOfReach ? UNREAD_NAMES_LINE : null), awaited: !state.over && !outOfReach && !ended, unread: outOfReach };
    },
    leave: () => { rest.cancel(); },
    async whenRead() {
      rest.cancel();
      for (;;) {
        if (signal?.aborted === true) return null;
        const asked = state;
        const names = await start(asked);
        // Other genes are listed since: theirs are read.
        if (!asked.controller.signal.aborted) return names;
      }
    },
    closed() {
      if (state.failed) forget();
    },
    forget,
  });
}
