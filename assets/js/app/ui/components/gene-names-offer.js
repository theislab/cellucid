/**
 * @fileoverview Where the genes a search does not find are named: a file
 * lists its genes by one name source (the var index, or a var column), and
 * another often holds the names a person types, as `feature_name` holds the
 * symbols of a file named by `ENSG…` identifiers.
 *
 * A gene list that finds nothing for what was typed asks here
 * (`createGeneNamesLookup`), once the typing rests: the file's other text
 * columns are read then, never at opening, and what is said is what the file
 * holds, never a guess (`DataState.findGeneNamesChoice`). A failed read says
 * nothing more than the list already does.
 *
 * @module ui/components/gene-names-offer
 */

import { debounce } from '../../../utils/debounce.js';
import { cancelled, onAbort } from '../../../utils/abort.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { isQuietFailure } from '../../actions/control-dispatch.js';
import { plainSentence } from '../../actions/targets/names.js';
import { oneModalityText } from '../../utils/other-modality.js';

/** How long the typing rests before the file is asked. */
const REST_MS = 250;

/**
 * Where names are: in another name source of the file, or, asked of a list
 * of one modality's genes, among the features of another
 * (`utils/other-modality.js`: `reader`, what reads the list).
 *
 * @typedef {{value: string, label: string, names: string[], features?: undefined}
 *   | {features: import('../../utils/other-modality.js').OtherFeature[], reader: import('../../utils/other-modality.js').OneModalityReader, names: string[]}} GeneNamesChoice
 */

/** The place in words: the var index, or the column by its name. */
export function geneNamesPlace(choice) {
  return choice.value === 'index' ? 'the var index' : choice.label;
}

/**
 * What a gene list inside an analysis says of names it lacks and another
 * source holds: where they are, and where the genes are named by it. Named
 * so from there, the genes are other genes to every open result, which
 * closes; the list says it and leaves that to Data mapping. Features of
 * another modality are said by their names, as every reader of one modality
 * says them.
 *
 * @param {string} which - The names: the one typed, or how many of a list
 * @param {boolean} one
 * @param {GeneNamesChoice} choice
 * @returns {string}
 */
export function describeGeneNamesPlace(which, one, choice) {
  if (choice.features !== undefined) return plainSentence(oneModalityText(choice.features, choice.reader));
  return `${which} ${one ? 'is' : 'are'} in ${geneNamesPlace(choice)}: ${placePath(PLACES.dataMapping)} can name the genes by it.`;
}

/**
 * @param {{
 *   find: (names: string[], options: {signal: AbortSignal}) => Promise<GeneNamesChoice|null>,
 *   onFound: (choice: GeneNamesChoice) => void,
 *   signal?: AbortSignal|null,
 * }} options - `find`: `DataState.findGeneNamesChoice`; `onFound`: told of the
 *   names asked for last, when a choice holds any; `signal`: ends the lookup
 *   with its owner
 * @returns {{ask: (names: string[]) => GeneNamesChoice|null, forget: () => void}}
 *   `ask`: what is known of these names now, asking the file when nothing is
 *   (`onFound` says it); `forget`: the names in use changed, or nothing is
 *   searched any more
 */
export function createGeneNamesLookup({ find, onFound, signal = null }) {
  /** What was asked last: its names as one key, the answer once there is one, and its read. */
  let asked = null;

  const look = debounce(async (entry, names) => {
    try {
      const choice = await find(names, { signal: entry.controller.signal });
      if (asked !== entry) return;
      entry.choice = choice;
      if (choice !== null) onFound(choice);
    } catch (error) {
      if (!isQuietFailure(error)) console.warn('[genes] The other gene names of the file could not be read:', error);
    }
  }, REST_MS);

  function forget() {
    look.cancel();
    asked?.controller.abort(cancelled('superseded', 'Another gene is searched.'));
    asked = null;
  }
  onAbort(signal, forget);

  return Object.freeze({
    ask(names) {
      const key = JSON.stringify(names);
      if (asked?.key !== key) {
        forget();
        if (signal?.aborted === true) return null;
        asked = { key, choice: null, controller: new AbortController() };
        look(asked, names);
      }
      return asked.choice;
    },
    forget,
  });
}
