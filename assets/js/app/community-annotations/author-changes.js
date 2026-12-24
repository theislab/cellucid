/**
 * Community Annotation - What an author changed here, through a Pull.
 *
 * The settings of the annotated columns and the merges are the repository's.
 * An author changes them here first and publishes them after, so a Pull folds
 * three of each: what is `here`, what the repository held when this browser
 * was last in step with it (`before`: the last Pull or Publish,
 * `ui/modules/community-annotation/published-baseline.js`), and what the
 * `repository` holds now. What is here as it was before becomes what the
 * repository holds: another author's merge comes in, and one they undid goes.
 * What was changed here since then stays, to be published.
 */

const mergeKey = (bucket, suggestionId) => `${bucket}\u0000${suggestionId}`;

const mergesByKey = (merges) =>
  new Map(merges.map((merge) => [mergeKey(merge.bucket, merge.fromSuggestionId), merge]));

function isSameMerge(a, b) {
  return a.intoSuggestionId === b.intoSuggestionId
    && a.by === b.by
    && a.at === b.at
    && (a.note ?? null) === (b.note ?? null)
    && (a.editedAt ?? null) === (b.editedAt ?? null);
}

/** Whether `merge`, set in the list `merges` (which has no cycle), would lead back to its own suggestion. */
function closesCycle(merges, merge) {
  let at = merge.intoSuggestionId;
  while (at !== undefined) {
    if (at === merge.fromSuggestionId) return true;
    at = merges.get(mergeKey(merge.bucket, at))?.intoSuggestionId;
  }
  return false;
}

/**
 * The merges after a Pull, one per (bucket, merged suggestion) and without a
 * cycle, as each list given is.
 *
 * @param {{here: object[], before: object[], repository: object[]}} input
 * @returns {object[]}
 */
export function mergesAfterPull({ here, before, repository }) {
  const own = mergesByKey(here);
  const was = mergesByKey(before);
  const out = mergesByKey(repository);
  for (const [key, merge] of was) {
    // Undone here. Merged into another suggestion on GitHub since then, it is another merge, which stands.
    if (!own.has(key) && out.get(key)?.intoSuggestionId === merge.intoSuggestionId) out.delete(key);
  }
  for (const [key, merge] of own) {
    const previous = was.get(key);
    if (previous !== undefined && isSameMerge(previous, merge)) continue;
    // Only its note was edited here, and the merge was undone on GitHub: undone.
    if (previous?.intoSuggestionId === merge.intoSuggestionId && !out.has(key)) continue;
    // The other way round on GitHub: the two are merged already.
    if (!closesCycle(out, merge)) out.set(key, merge);
  }
  return [...out.values()];
}

/** One column's setting in a view, or null where the column is not annotated. */
function columnOf(view, key, part) {
  if (!view.fieldsToAnnotate.includes(key)) return null;
  if (part === 'closed') return view.closedFields.includes(key);
  const { minAnnotators, threshold } = view.annotatableSettings[key];
  return { minAnnotators, threshold };
}

const sameSetting = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The settings of the annotated columns after a Pull: whether each is
 * annotated, its consensus settings, and whether it is closed, each on its
 * own.
 *
 * @typedef {{fieldsToAnnotate: string[], annotatableSettings: Record<string, {minAnnotators: number, threshold: number}>,
 *   closedFields: string[]}} ColumnSettings - a dataset's entry of `annotations/config.json`
 * @param {{here: ColumnSettings, before: ColumnSettings, repository: ColumnSettings}} input
 * @returns {ColumnSettings}
 */
export function columnSettingsAfterPull({ here, before, repository }) {
  const keys = new Set([...repository.fieldsToAnnotate, ...here.fieldsToAnnotate]);
  /** What `part` of the column is: as changed here, else as the repository has it (null: it does not annotate the column). */
  const partOf = (key, part) => {
    const own = columnOf(here, key, part);
    const changedHere = own !== null && !sameSetting(own, columnOf(before, key, part));
    return changedHere ? own : columnOf(repository, key, part) ?? own;
  };
  const fieldsToAnnotate = [...keys].filter((key) => {
    const own = here.fieldsToAnnotate.includes(key);
    return own === before.fieldsToAnnotate.includes(key) ? repository.fieldsToAnnotate.includes(key) : own;
  });
  return {
    fieldsToAnnotate,
    annotatableSettings: Object.fromEntries(fieldsToAnnotate.map((key) => [key, partOf(key, 'consensus')])),
    closedFields: fieldsToAnnotate.filter((key) => partOf(key, 'closed')),
  };
}
