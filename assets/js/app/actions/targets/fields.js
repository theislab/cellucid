/**
 * @fileoverview A field, a gene, a category, a deleted field by its name: the
 * names a step's parameters give (`app/actions/definitions/params.js`)
 * resolved to the open dataset's current objects, for every action and read
 * that names them. A name that does not resolve is refused with one sentence
 * that says what there is instead (`ActionRefused`), so a person, an agent and
 * a replay on another dataset can act on it.
 *
 * @module app/actions/targets/fields
 */

import { ActionRefused } from '../dispatcher.js';
import { isModalityFeature } from '../../utils/field-identity.js';
import { describeUnavailableGene, otherNamesOf, resolveExactGene } from '../../utils/gene-lookup.js';
import { getFieldRegistry } from '../../utils/field-registry.js';
import { StateValidator } from '../../utils/state-validator.js';
import { validateNewFieldKey } from '../../../data/field-key.js';
import { namesakesOf } from '../../../data/gene-names.js';
import { geneIdentities } from '../../analysis/shared/gene-sets.js';
import { categoryDisplayName, categoryLabel, listNames, quoteName } from './names.js';

const KIND_WORDS = Object.freeze({ category: 'categorical', continuous: 'continuous' });

/** A field kind in words: "categorical" or "continuous". */
export function kindWord(kind) {
  return KIND_WORDS[kind] ?? String(kind);
}

function inventoryOf(state, source) {
  const fields = source === 'var' ? state.getVarFields() : state.getFields();
  return Array.isArray(fields) ? fields : [];
}

/** The fields of a source that are shown (not deleted), with their positions. */
function shownFields(state, source) {
  const out = [];
  inventoryOf(state, source).forEach((field, index) => {
    if (field && field._isDeleted !== true) out.push({ field, index });
  });
  return out;
}

/**
 * Why `key` names no field of the cells: it is a gene, which is named as one;
 * else the fields like it; else the fields there are, the columns of an obsm
 * element (`X_pca[3]`) said once by their element, so fifty components are
 * one name.
 */
function describeMissingField(state, key, shown) {
  if (shownFields(state, 'var').some(({ field }) => field.key === key)) {
    return `${quoteName(key)} is a gene, not a field of the cells: name it as {"source": "var", "key": ${quoteName(key)}}.`;
  }
  const wanted = key.toLowerCase();
  const near = shown.filter(({ field }) => field.key.toLowerCase().includes(wanted)).map(({ field }) => field.key);
  if (near.length > 0) return `There is no field ${quoteName(key)}; fields like it: ${listNames(near)}.`;
  const columns = shown.filter(({ field }) => field.obsm !== null && field.obsm !== undefined);
  const elements = [...new Set(columns.map(({ field }) => field.obsm.key))];
  const fields = listNames(shown.filter(({ field }) => field.obsm === null || field.obsm === undefined).map(({ field }) => field.key));
  return elements.length === 0
    ? `There is no field ${quoteName(key)}; the fields are ${fields}.`
    : `There is no field ${quoteName(key)}; the fields are ${fields}, and the columns of obsm ${listNames(elements)} as <element>[<column>].`;
}

/** Why `name` names no gene: the gene list's own words, and a name that differs only in case or by its modality. */
function describeMissingGene(state, name, shown, outcome) {
  const failure = state.getGeneListFailure?.() ?? null;
  let message = describeUnavailableGene(name, outcome, failure, quoteName);
  if (outcome.kind === 'absent') {
    const wanted = name.toLowerCase();
    const near = [...new Set([
      ...shown.filter(({ field }) => field.key.toLowerCase() === wanted).map(({ field }) => field.key),
      ...state.featuresLike(name),
    ])];
    message += near.length > 0 ? ` Names are exact: did you mean ${listNames(near)}?` : ' genes.search finds a gene by part of its name.';
  }
  return message;
}

/**
 * Make the features of other modalities `refs` name (`prot:CD3`) fields of
 * the gene list, as the first thing of any action or read that names genes:
 * `resolveField` finds them there (`managers/modality-features.js`).
 *
 * @param {object} state - DataState
 * @param {ReadonlyArray<{source: 'obs'|'var', key: string}|null|undefined>} refs
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<void>}
 */
export async function openFeatureFields(state, refs, signal = null) {
  const genes = refs.flatMap(ref => (ref?.source === 'var' ? [ref.key] : []));
  if (genes.length > 0) await state.openFeatures(genes, { signal });
}

/**
 * The field `ref` names among the fields shown (not deleted): a column of
 * the cells by its key as shown, a gene by its name exactly as the gene list
 * shows it, else by its identifier or the name it had before it was renamed;
 * a feature of another modality once it is a field (`openFeatureFields`).
 *
 * @param {object} state - DataState
 * @param {{source: 'obs'|'var', key: string}} ref
 * @param {{kind?: 'category'|'continuous'|null}} [options]
 * @returns {{field: object, index: number, source: 'obs'|'var'}}
 */
export function resolveField(state, ref, { kind = null } = {}) {
  // Every action asks this, and a gene is one name of tens of thousands: nothing is made for the others.
  const fields = inventoryOf(state, ref.source);
  let matches = [];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    if (field && field.key === ref.key && field._isDeleted !== true) matches.push({ field, index });
  }
  if (matches.length === 0 && ref.source === 'var') {
    const shown = shownFields(state, 'var');
    const keys = shown.map(({ field }) => field.key);
    const outcome = resolveExactGene(ref.key, {
      keys,
      pending: state.areGenesPending?.() === true,
      failure: state.getGeneListFailure?.() ?? null,
      others: otherNamesOf(keys, geneIdentities(state.varData)),
    });
    if (outcome.kind !== 'match') {
      throw new ActionRefused(describeMissingGene(state, ref.key, shown, outcome), {
        code: 'no-such-gene', missing: { kind: 'gene', name: ref.key, field: null },
      });
    }
    matches = [shown[outcome.position]];
  }
  if (matches.length === 0) {
    throw new ActionRefused(describeMissingField(state, ref.key, shownFields(state, ref.source)), {
      code: 'no-such-field', missing: { kind: 'field', name: ref.key, field: null },
    });
  }
  if (matches.length > 1) {
    throw new ActionRefused(`Two fields are named ${quoteName(ref.key)}; rename one first.`, { code: 'ambiguous-field' });
  }
  const [{ field, index }] = matches;
  if (kind !== null && field.kind !== kind) {
    throw new ActionRefused(`${quoteName(ref.key)} is a ${kindWord(field.kind)} field, not a ${kindWord(kind)} one.`, { code: kind === 'category' ? 'field-not-categorical' : 'field-not-numeric' });
  }
  return { field, index, source: ref.source };
}

/**
 * Refuse a name that is no field as `resolveField` does, reading nothing: a
 * name that may be a feature of another modality is let pass, for
 * `openFeatureFields` to look up.
 *
 * @param {object} state - DataState
 * @param {{source: 'obs'|'var', key: string}} ref
 */
export function requireFieldNamed(state, ref) {
  if (ref.source !== 'var' || !state.mayOpenFeature(ref.key)) resolveField(state, ref);
}

/**
 * The genes the file gives the same name as the gene `field`, that one
 * among them (`data/gene-names.js` `SharedName`); null for a gene alone in
 * its name, a copy or a derived gene.
 *
 * @param {object} state - DataState
 * @param {object} field - Of the gene list
 * @returns {import('../../../data/gene-names.js').SharedName|null}
 */
export function namesakesOfGene(state, field) {
  return field._isUserDefined === true ? null : namesakesOf(geneIdentities(state.varData), field.key);
}

/**
 * Read the field `ref` names for the open cells (its codes or values),
 * refusing a name that resolves to nothing as `resolveField` does: what an
 * action whose handler works on a field's data reads before its turn
 * (`dispatcher.js`, `load`), holding no domain while a slow or broken link
 * keeps it waiting, so its handler finds the field read
 * (`resolveLoadedField`).
 *
 * @param {object} state - DataState
 * @param {{source: 'obs'|'var', key: string}} ref
 * @param {{kind?: 'category'|'continuous'|null, signal?: AbortSignal|null, silent?: boolean}} [options] - `silent`: no
 *   notification says that it loads, for a field nobody asked to see
 * @returns {Promise<void>}
 */
export async function loadField(state, ref, { kind = null, signal = null, silent = false } = {}) {
  await openFeatureFields(state, [ref], signal);
  const target = resolveField(state, ref, { kind });
  if (target.source === 'var') {
    await state.ensureVarFieldLoaded(target.index, { signal, silent, priority: 'high' });
  } else {
    await state.ensureFieldLoaded(target.index, { signal, silent });
  }
}

/**
 * The field `ref` names, read for the open cells first (its codes or
 * values): what a filter, a category edit or a read of values works on.
 * An action read it before its turn (`loadField`): found read, it resolves
 * at once; let go meanwhile, it is read again here.
 */
export async function resolveLoadedField(state, ref, { kind = null, signal = null } = {}) {
  await loadField(state, ref, { kind, signal });
  // The inventory may have been replaced while it was read.
  return resolveField(state, ref, { kind });
}

/**
 * The position of category `label` in `field`.
 * @param {object} field - A categorical field
 * @param {string} label
 * @returns {number}
 */
export function resolveCategory(field, label) {
  const categories = Array.isArray(field.categories) ? field.categories : [];
  // A category is named by what it is shown as too (`(empty)`, `(blank)`, `" x "`:
  // `categoryDisplayName`), unless a category is named so.
  const named = categories.some(category => categoryLabel(category) === label);
  let found = -1;
  for (let index = 0; index < categories.length; index++) {
    const matches = categoryLabel(categories[index]) === label
      || (!named && categoryDisplayName(categories[index]) === label);
    if (!matches) continue;
    if (found >= 0) {
      throw new ActionRefused(`${quoteName(field.key)} lists the category ${quoteName(label)} twice; rename one first.`, { code: 'ambiguous-category' });
    }
    found = index;
  }
  if (found < 0) {
    const open = field.discovered === true ? ' its open cells hold' : '';
    throw new ActionRefused(
      `There is no category ${quoteName(label)} in ${quoteName(field.key)}; the categories${open} are ${listNames(categories.map(categoryDisplayName))}.`,
      { code: 'no-such-category', missing: { kind: 'category', name: label, field: field.key } },
    );
  }
  return found;
}

/**
 * The field the view in focus is colored by, which `ref` must name: a
 * color setting of a continuous field, an outlier filter.
 */
export function resolveShownField(state, ref, { kind }) {
  const target = resolveField(state, ref, { kind });
  const shown = state.getActiveField();
  if (shown !== target.field) {
    const now = shown === null ? 'nothing' : `${state.activeFieldSource === 'var' && !isModalityFeature(shown) ? 'gene ' : ''}${quoteName(shown.key)}`;
    throw new ActionRefused(
      `The view in focus is colored by ${now}, not by ${quoteName(ref.key)}; color it by ${quoteName(ref.key)} first.`,
      { code: 'field-not-colored' },
    );
  }
  return target;
}

/**
 * A deleted field by the name it had: its inventory position (-1 for a
 * user-defined field kept only in its registry) and its user-defined id.
 *
 * @returns {{field: object, index: number, source: 'obs'|'var', userDefinedId: string|null}}
 */
export function resolveDeletedField(state, ref, which = undefined) {
  const deleted = getFieldRegistry().getDeletedFields(ref.source);
  const matches = deleted.filter(entry => entry.field.key === ref.key);
  if (matches.length === 0) {
    throw new ActionRefused(
      `There is no deleted field ${quoteName(ref.key)}; the deleted ${ref.source === 'var' ? 'genes' : 'fields'} are ${listNames(deleted.map(entry => entry.field.key))}.`,
      { code: 'no-such-deleted-field' },
    );
  }
  // Several of one name (one deleted, another renamed to its name and
  // deleted too): `which` names one by its place among them, as Deleted
  // fields lists them.
  if (which === undefined && matches.length > 1) {
    const places = matches.map((_, place) => place + 1);
    throw new ActionRefused(
      `${matches.length} deleted fields are named ${quoteName(ref.key)}; say which with \`which\`: ${places.slice(0, -1).join(', ')} or ${places.at(-1)}, in the order Deleted fields lists them.`,
      { code: 'ambiguous-deleted-field' },
    );
  }
  if (which !== undefined && which > matches.length) {
    throw new ActionRefused(
      `There ${matches.length === 1 ? 'is one deleted field' : `are ${matches.length} deleted fields`} named ${quoteName(ref.key)}; \`which\` ${which} names none.`,
      { code: 'no-such-deleted-field' },
    );
  }
  const { field, index } = matches[(which ?? 1) - 1];
  return { field, index, source: ref.source, userDefinedId: index < 0 ? field._userDefinedId : null };
}

/**
 * Refuse `label` as a category label given now (a rename, a merge, a group,
 * a page's label): the one rule, `StateValidator.validateNewCategoryLabel`.
 */
export function requireNewCategoryLabel(label) {
  try {
    StateValidator.validateNewCategoryLabel(label);
  } catch (error) {
    throw new ActionRefused(`${quoteName(label)} cannot be a category label: ${error.message}.`, { code: 'category-label-form' });
  }
}

/** Refuse a name no field given one now may have (`data/field-key.js` `validateNewFieldKey`). */
export function requireNameForm(name) {
  try {
    validateNewFieldKey(name);
  } catch (error) {
    throw new ActionRefused(`${quoteName(name)} cannot be a field name: ${error.message}.`, { code: 'field-name-form' });
  }
}

/**
 * Refuse `name` as a new field name of `source`: not a valid name, or one a
 * field shown has (other than the field at `exceptIndex`).
 */
export function requireNewName(state, source, name, exceptIndex = -1) {
  requireNameForm(name);
  const fields = source === 'var' ? state.getVarFields() : state.getFields();
  if (StateValidator.isDuplicateKey(name, fields, exceptIndex)) {
    throw new ActionRefused(`A field named ${quoteName(name)} exists already; choose another name.`, { code: 'field-name-taken' });
  }
}
