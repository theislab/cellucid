/**
 * @fileoverview The genes a view may hold something of its own on.
 *
 * A dataset lists tens of thousands of genes, every view in a list of its
 * own, and each step of the history asks each view how it colors and filters
 * by them. A view can color or filter by a gene only once the gene is read
 * (`ensureContinuousMetadata` takes its values), so the one place that reads
 * a gene (`ensureVarFieldLoaded`) notes it here, and every such question is
 * put to the genes noted and to the ones the person made, which end every
 * view's list: never to the whole of it.
 *
 * The places noted are one record, shared by every view's copy of a list
 * (`_cloneVarData`). A gene not noted is bare (its name and what the file
 * says of it), so its field is one object in every view too; a view's own
 * begins when the gene is noted (`noteGeneRead`).
 *
 * @module state/managers/field/genes-read
 */

import { holdsColorState, holdsFilterState } from '../../../utils/view-field-state.js';

/** @typedef {{places: Set<number>, ascending: number[]|null}} GenesRead - The places noted; in order once asked for */
/** @typedef {{fields: object[], genesRead?: GenesRead}} GeneList - One view's `varData` */

const holdsOwnState = field => holdsFilterState(field) || holdsColorState(field);

/**
 * How many of a view's fields, obs or genes, the dataset gives: the person's
 * own follow them (`_injectUserDefinedFieldsForSource` appends them).
 *
 * @param {object[]} fields
 * @returns {number}
 */
export function datasetFieldCount(fields) {
  let count = fields.length;
  while (count > 0 && fields[count - 1]?._isUserDefined === true) count--;
  return count;
}

/** The list's record; a list that has none yet (just read, with genes whose values came with it) is read for it once. */
function recordOf(geneList) {
  geneList.genesRead ??= {
    places: new Set(geneList.fields.slice(0, datasetFieldCount(geneList.fields))
      .flatMap((field, place) => (field?.loaded === true || (field && holdsOwnState(field)) ? [place] : []))),
    ascending: null,
  };
  return geneList.genesRead;
}

/**
 * The genes of one view's list it may hold something of its own on, in the
 * list's order: those read, then the person's own.
 *
 * @param {GeneList|null|undefined} geneList
 * @returns {Array<{field: any, index: number}>}
 */
export function genesRead(geneList) {
  const fields = geneList?.fields;
  if (!Array.isArray(fields)) return [];
  const record = recordOf(geneList);
  record.ascending ??= [...record.places].sort((a, b) => a - b);
  const genes = record.ascending.map(index => ({ field: fields[index], index }));
  for (let index = datasetFieldCount(fields); index < fields.length; index++) genes.push({ field: fields[index], index });
  return genes;
}

/**
 * Every field one view may color or filter by in a way of its own: its obs
 * fields, and its genes read.
 *
 * @param {{obsData?: {fields?: object[]}|null, varData?: GeneList|null}} view - The state, or a kept view's context
 * @returns {Array<{field: any, source: 'obs'|'var', index: number}>}
 */
export function fieldsOfView(view) {
  return [
    ...(view.obsData?.fields ?? []).map((field, index) => /** @type {const} */ ({ field, source: 'obs', index })),
    ...genesRead(view.varData).map(({ field, index }) => /** @type {const} */ ({ field, source: 'var', index })),
  ];
}

/** The lists of every view that share the focused one's record, its own first. */
function listsOf(state) {
  const { varData } = state;
  const others = [...(state.viewContexts?.values() ?? [])].map(view => view?.varData);
  return [varData, ...others.filter(list => list && list !== varData && list.genesRead === varData.genesRead)];
}

/**
 * Note that the gene at `place` of the focused view's list is read: every
 * other view gets a field of its own for it.
 *
 * @param {import('../../core/data-state.js').DataState} state
 * @param {number} place
 */
export function noteGeneRead(state, place) {
  const { varData } = state;
  const record = recordOf(varData);
  if (record.places.has(place) || place >= datasetFieldCount(varData.fields)) return;
  const bare = varData.fields[place];
  for (const list of listsOf(state).slice(1)) list.fields[place] = { ...bare };
  record.places.add(place);
  record.ascending = null;
}

/**
 * Forget the gene at `place`, whose values are let go, where no view holds
 * anything of its own on it: a run over every gene leaves none behind.
 *
 * @param {import('../../core/data-state.js').DataState} state
 * @param {number} place
 */
export function forgetGeneRead(state, place) {
  if (listsOf(state).some(list => holdsOwnState(list.fields[place]))) return;
  const record = recordOf(state.varData);
  record.places.delete(place);
  record.ascending = null;
}
