/**
 * @fileoverview The genes an agent's or a notebook's action names, by the
 * names the data have for them: `PD-1` in a dot plot is run, recorded and
 * replayed as `PDCD1`, and the answer says so. Which parameters name a gene
 * is read from the action's schema (`param-names.js` `namesMapped`), so no
 * action is listed here.
 *
 * A gene of the data is what it is named, by its name, its identifier or the
 * one it had before a person renamed it, and so is a feature of another
 * modality (`PD-L1` of the proteins), of which the action itself says what to
 * ask for. Any other name is looked up among the common names of genes
 * (`data/library/dataset-common-names.js`), read when the first is met: one
 * gene's takes its place; several genes' is refused where one gene is
 * wanted, with those there are, and stays as it is in a list, whose result
 * says it as not found. Where the common names cannot be read, the action is
 * told of its gene as ever, and its answer, a refusal too, says so.
 *
 * @module app/actions/genes-named
 */

import { createGeneIndex, geneIdentities, resolveGenes } from '../analysis/shared/gene-sets.js';
import { describeCommonName } from '../utils/gene-lookup.js';
import { geneNamed } from '../../data/gene-names.js';
import { readCommonNames, readingNamesText } from '../../data/library/dataset-common-names.js';
import { isCancellation, throwIfAborted } from '../../utils/abort.js';
import { notices } from '../../utils/notices.js';
import { ActionRefused } from './dispatcher.js';
import { isModalityFeature } from '../utils/field-identity.js';
import { namesMapped } from './param-names.js';
import { quoteName } from './targets/names.js';

/** The genes shown now, those of the mapped matrix alone, as the library's names are looked up among them. @param {object} state - DataState */
export function shownGenes(state) {
  const names = [];
  for (const field of state.varData?.fields ?? []) if (field && field._isDeleted !== true && !isModalityFeature(field)) names.push(field.key);
  return { names, identities: geneIdentities(state.varData) };
}

/** What a caller is told of a name no gene here has while the common names cannot be read: it may be a gene's all the same. */
const UNREAD = 'The common names of genes could not be read, so a gene is found here only by a name the dataset has for it.';

/**
 * The common names of the genes shown, saying to the person what is
 * downloaded for a caller they do not watch: `names`, null where there are
 * none, or they cannot be read; `unread`, the sentence that says the latter to
 * the caller, else null.
 *
 * @param {ReturnType<typeof shownGenes>} genes
 * @param {{signal: AbortSignal|null, read?: typeof readCommonNames}} options
 */
export async function commonNamesForCaller(genes, { signal, read = readCommonNames }) {
  try {
    return { names: await read(genes, { signal, onDownload: said => { notices.info(readingNamesText(said), { category: 'data' }); } }), unread: null };
  } catch (error) {
    if (isCancellation(error)) throw error;
    console.warn('[genes] The common names of genes could not be read:', error);
    return { names: null, unread: UNREAD };
  }
}

/**
 * @param {{state: object, read?: typeof readCommonNames}} owners - `state`: DataState
 * @returns {(definition: {params: object}, params: object, asked: {signal: AbortSignal|null}) => Promise<{params: object, said: string[]}|null>}
 *   The parameters by the data's own names with what was understood, a sentence each, or null where there is nothing to say
 */
export function createGeneNamer({ state, read = readCommonNames }) {
  return async function namedGenes(definition, params, { signal }) {
    /** The names wanted as one gene, and those of a list. */
    const single = new Set();
    const listed = new Set();
    const keep = { mapArray: () => null, mapCategory: (_field, label) => label };
    namesMapped(definition, params, {
      ...keep,
      mapGene: name => { single.add(name); return null; },
      mapListedGene: name => { listed.add(name); return null; },
    });
    if ((single.size === 0 && listed.size === 0) || state.areGenesPending?.() === true) return null;
    const genes = shownGenes(state);
    if (genes.names.length === 0) return null;
    const has = new Set(genes.names);
    const lacking = [...listed].filter(name => !has.has(name));
    // A gene the person deleted is one still: an action puts it back by its name.
    const held = new Set((state.varData?.fields ?? []).map(field => field?.key));
    const unnamed = [
      ...[...single].filter(name => !held.has(name) && geneNamed(name, gene => has.has(gene), genes.identities) === null),
      ...(lacking.length === 0 ? [] : resolveGenes(lacking, createGeneIndex(genes.names, genes.identities)).unmatched),
    ];
    if (unnamed.length === 0) return null;
    await state.otherFeatures?.();
    throwIfAborted(signal);
    const features = new Set((state.featuresAmong?.(unnamed) ?? []).map(({ asked }) => asked));
    const unknown = new Set(unnamed.filter(name => !features.has(name)));
    if (unknown.size === 0) return null;
    const { names, unread } = await commonNamesForCaller(genes, { signal, read });
    if (names === null) return unread === null ? null : { params, said: [unread] };

    /** @type {Map<string, string>} */
    const geneOf = new Map();
    const said = [];
    for (const name of unknown) {
      const meant = names.called(name);
      // A symbol these genes lack is for the action to judge: it may read another matrix.
      if (meant.length === 0 || (meant[0].gene === null && meant[0].symbol.toLowerCase() === name.toLowerCase())) continue;
      if (meant.length === 1 && meant[0].gene !== null) {
        geneOf.set(name, meant[0].gene);
        continue;
      }
      const sentence = /** @type {string} */ (describeCommonName(quoteName(name), meant)).replace('Choose one.', 'Name the one you mean.');
      if (single.has(name)) {
        const several = meant.some(({ gene }) => gene !== null);
        throw new ActionRefused(sentence, several ? { code: 'ambiguous-gene' } : { code: 'no-such-gene', missing: { kind: 'gene', name, field: null } });
      }
      said.push(sentence);
    }
    if (geneOf.size > 0) said.unshift(`${[...geneOf].map(([name, gene]) => `${quoteName(name)} is ${quoteName(gene)}`).join(', ')} in this dataset.`);
    if (said.length === 0) return null;
    const named = namesMapped(definition, params, { ...keep, mapGene: name => geneOf.get(name) ?? null, mapListedGene: name => geneOf.get(name) ?? null });
    return { params: named, said };
  };
}
