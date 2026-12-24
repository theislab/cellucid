/**
 * Count what the filters' rows say of how many cells each keeps
 * (`FieldSummaryMethods.countFilterCells`), as the Active filters list does
 * once the filters rest; `aborted`: with a count stopped before it ends.
 */
export function countedInSlices(state, { aborted = false } = {}) {
  const signal = aborted ? AbortSignal.abort() : new AbortController().signal;
  return state.countFilterCells({ signal, sliceMs: 0, yieldToMacrotask: () => Promise.resolve() });
}
