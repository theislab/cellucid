/**
 * @fileoverview A box where genes are typed as one text (`Only genes in`,
 * `Always name`): a common name given there (`PD-1`) becomes its gene
 * (`PDCD1`) as the text is taken, with what was understood said below, so
 * that what is run and recorded names the genes. The common names are read
 * while the text is typed (`common-names-lookup.js`); a text taken before
 * they are is taken as it is, and again once they are. A name of several
 * genes, or of one the data lack, stays and is said to be.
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
 * }} options - `take`: told the text taken
 * @returns {HTMLElement} The line that says what was understood, to stand below the box
 */
export function bindTypedGenes({ input, genes, read, take, signal }) {
  const line = document.createElement('p');
  line.className = 'field-help';
  line.setAttribute('role', 'status');
  line.hidden = true;
  /** The genes there are as the box was entered. @type {ReturnType<typeof genes>|null} */
  let listed = null;
  let has = new Set();
  const enter = () => {
    listed = genes();
    has = new Set(listed.names);
    lookup.forget();
  };
  const lookup = createCommonNamesLookup({ genes: () => listed ?? genes(), onRead: () => {}, signal, read });

  /** What the text's names are common names of, in words, and the text by the genes' own names. */
  function understood(text, names) {
    const own = new Map();
    const said = [];
    for (const name of resolveGenes(parseGeneText(text), createGeneIndex([...has], listed?.identities)).unmatched) {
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

  input.addEventListener('focus', enter, { signal });
  input.addEventListener('input', () => {
    if (listed === null) enter();
    if (parseGeneText(input.value).some(name => !has.has(name))) lookup.ask();
  }, { signal });
  input.addEventListener('change', () => {
    if (listed === null) enter();
    const typed = input.value.trim();
    say([]);
    if (parseGeneText(typed).every(name => has.has(name))) {
      take(typed);
      return;
    }
    const { names } = lookup.ask();
    if (names !== null) {
      const { text, said } = understood(typed, names);
      input.value = text;
      say(said);
      take(text);
      return;
    }
    take(typed);
    void lookup.whenRead().then(late => {
      // Another text was typed meanwhile, or the form is gone.
      if (late === null || signal.aborted || input.value.trim() !== typed) return;
      const { text, said } = understood(typed, late);
      say(said);
      if (text === typed) return;
      input.value = text;
      take(text);
    });
  }, { signal });
  return line;
}
