/**
 * @fileoverview A box where genes are typed as one text (`Only genes in`,
 * `Always name`): a common name given there (`PD-1`) becomes its gene
 * (`PDCD1`) as the text is taken, with what was understood said below, so
 * that what is run and recorded names the genes. The common names are read
 * while the text is typed (`common-names-lookup.js`); a text entered before
 * they are waits for them (`naming`), so that it is taken once. A name of
 * several genes, or of one the data lack, stays and is said to be, and so
 * does every name where the common names cannot be read.
 *
 * @module analysis/ui/components/typed-genes
 */

import { createCommonNamesLookup } from '../../../ui/components/common-names-lookup.js';
import { describeCommonName } from '../../../utils/gene-lookup.js';
import { parseGeneText } from '../../../../data/gene-sets/gene-set-files.js';
import { createGeneIndex, resolveGenes } from '../../shared/gene-sets.js';

/**
 * @param {{
 *   input: HTMLInputElement,
 *   genes: () => import('../../../../data/library/gene-match.js').DatasetGenes,
 *   read: typeof import('../../../../data/library/dataset-common-names.js').readCommonNames,
 *   take: (text: string) => void,
 *   signal: AbortSignal,
 *   onNaming?: () => void,
 * }} options - `take`: told the text taken; `onNaming`: a text entered waits for the common names
 * @returns {{line: HTMLElement, naming: () => Promise<void>|null, handOn: () => void}} `line`: says what was understood, to stand below the box;
 *   `naming`: settles once the text entered is taken, null when none waits; `handOn`: take one that waits as it was entered
 */
export function bindTypedGenes({ input, genes, read, take, signal, onNaming = () => {} }) {
  const line = document.createElement('p');
  line.className = 'field-help';
  line.setAttribute('role', 'status');
  line.hidden = true;
  /** The genes there are as the box was entered. @type {ReturnType<typeof genes>|null} */
  let listed = null;
  /** Those genes, as names are matched to them; made once a name is. @type {ReturnType<typeof createGeneIndex>|null} */
  let index = null;
  /** The text entered that waits for the common names: `read` settles once it is taken, or another is. @type {{typed: string, read: Promise<void>, over: () => void}|null} */
  let held = null;
  const enter = () => {
    // What waits is read among the genes it was entered for.
    if (held !== null) return;
    listed = genes();
    index = null;
    lookup.forget();
  };
  /** The names of `text` that no gene has. */
  const lacking = text => resolveGenes(parseGeneText(text), index ??= createGeneIndex(listed.names, listed.identities)).unmatched;
  const lookup = createCommonNamesLookup({ genes: () => listed ?? genes(), onRead: () => {}, signal, read });

  /** What the text's names are common names of, in words, and the text by the genes' own names. */
  function understood(text, names) {
    const own = new Map();
    const said = [];
    for (const name of lacking(text)) {
      const meant = names.called(name);
      if (meant.length === 1 && meant[0].gene !== null) {
        own.set(name, meant[0].gene);
        said.unshift(`${name} is ${meant[0].gene}.`);
      } else if (meant.length > 0) said.push(/** @type {string} */ (describeCommonName(name, meant)));
    }
    return { text: own.size === 0 ? text : [...new Set(parseGeneText(text).map(name => own.get(name) ?? name))].join(', '), said };
  }

  const say = said => {
    line.textContent = said.join(' ');
    line.hidden = said.length === 0;
  };

  /** `text` taken, and nothing waits any more. */
  const handOn = text => {
    const was = held;
    held = null;
    take(text);
    was?.over();
  };

  input.addEventListener('focus', enter, { signal });
  input.addEventListener('input', () => {
    if (listed === null) enter();
    if (lacking(input.value).length > 0) lookup.ask();
  }, { signal });
  input.addEventListener('change', () => {
    if (listed === null) enter();
    const typed = input.value.trim();
    say([]);
    if (lacking(typed).length === 0) {
      handOn(typed);
      return;
    }
    const { names } = lookup.ask();
    if (names !== null) {
      const { text, said } = understood(typed, names);
      input.value = text;
      say(said);
      handOn(text);
      return;
    }
    held?.over();
    let over = () => {};
    const mine = { typed, read: /** @type {Promise<void>} */ (new Promise(resolve => { over = () => resolve(undefined); })), over };
    held = mine;
    onNaming();
    void lookup.whenRead().then(late => {
      // Another text was entered meanwhile, or the form is gone.
      if (held !== mine || signal.aborted) return;
      const { text, said } = late === null ? { text: typed, said: [] } : understood(typed, late);
      // What is being typed since stays in the box.
      if (input.value.trim() === typed) {
        say(said);
        input.value = text;
      }
      handOn(text);
    });
  }, { signal });
  return Object.freeze({
    line,
    naming: () => held?.read ?? null,
    handOn: () => { if (held !== null) handOn(held.typed); },
  });
}
