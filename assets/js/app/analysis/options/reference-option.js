/**
 * @fileoverview The Reference of an analysis that compares the groups of a
 * field (Composition's conditions, Differential expression's Several groups):
 * what None is of two groups and of more, the same in each.
 *
 * Of more than two, None compares no group with another: the one test asks
 * whether any of them differs. Of two there is a change to tell, of one over
 * the other, so one of them is the reference whether it was chosen or not:
 * the one whose name says so, else the first listed (`DataLayer.referenceAmong`),
 * which the form names and a run records as if it were chosen.
 *
 * Context:
 *   groupsFor(entry, record)  the categories offered as the reference, as
 *                             their legend lists them; [] while they are read
 *   referenceOfTwo(record)    of two groups to compare, the one taken where
 *                             none is chosen; null of more, and while that
 *                             is not known
 *
 * @module analysis/options/reference-option
 */

/**
 * The group two are compared by where none is chosen; null of more or fewer than two.
 *
 * @template {{name: string}} T
 * @param {ReadonlyArray<T>} compared - The groups a run would compare, as they are listed
 * @param {(names: string[]) => number} placeAmong - The place of the reference among them (`DataLayer.referenceAmong` of their field)
 * @returns {T|null}
 */
export const referenceOfTwo = (compared, placeAmong) => (compared.length === 2 ? compared[placeAmong(compared.map(({ name }) => name))] : null);

/**
 * The Reference a run takes: the one chosen, else that of two groups.
 *
 * @param {string} chosen - The option's value: a category, or '' for none
 * @param {ReadonlyArray<{id: string, name: string}>|null} compared - The groups a run would compare now, as they are listed; null while that is not known
 * @param {(names: string[]) => number} placeAmong - As `referenceOfTwo` takes it
 * @param {string|undefined} [made] - What the result was made with, for the options it is held against
 * @returns {string}
 */
export function referenceTaken(chosen, compared, placeAmong, made = '') {
  if (chosen !== '') return chosen;
  return compared === null ? made : referenceOfTwo(compared, placeAmong)?.id ?? '';
}

/**
 * Whether the form of a run applied again is to name the reference it took
 * (the step's `reference`, `actions/definitions/analysis.js`), since of its
 * two groups another would be taken here: the two are not turned. So too
 * where it is no category of theirs here, which is said and not left to
 * another.
 *
 * @param {string} category - The reference it took
 * @param {ReadonlyArray<{id: string, name: string}>|null} compared - The groups the run would compare now
 * @param {(names: string[]) => number} placeAmong - As `referenceOfTwo` takes it
 * @param {ReadonlyArray<{id: string}>} listed - Every category of their field
 */
export const takesItAgain = (category, compared, placeAmong, listed) => compared?.length === 2 && referenceOfTwo(compared, placeAmong).id !== category
  && (compared.some(({ id }) => id === category) || !listed.some(({ id }) => id === category));

/** What the option is by default, beside the form and for an agent. */
export const REFERENCE_DEFAULT = 'Of two groups the one named like a control, else the first listed; of more, none';

/**
 * The choices of a Reference: every category, after what is taken where none is chosen.
 *
 * @param {Object|undefined} context
 * @param {Object|undefined} record
 * @returns {Array<{value: string, label: string}>|null} Null while a chosen one cannot be held to the categories
 */
export function referenceChoices(context, record) {
  const groups = context?.groupsFor?.({ key: 'reference' }, record) ?? [];
  if (groups.length === 0 && (record?.reference ?? '') !== '') return null;
  const first = context?.referenceOfTwo?.(record) ?? null;
  return [
    { value: '', label: first === null ? 'None' : `Automatic: ${first.name}` },
    ...groups.map(({ id, name }) => ({ value: id, label: name })),
  ];
}
