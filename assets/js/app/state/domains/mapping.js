/**
 * @fileoverview The `mapping` state domain: which stored arrays the open
 * dataset is plotted and read with (Session › Data mapping).
 *
 * Value: the canonical DataMapping (`data/data-mapping.js`) the dataset is
 * shown with, as `getDataMapping()` gives it, or null while no dataset is
 * open. Restored first after the open cells (`app/actions/domains.js`): the
 * embeddings, gene list and graph it names are what every other value is
 * read against.
 *
 * Restore applies it through `applyDataMapping` (origin `session`: a state
 * put back, as a session file's), which moves the views that follow their
 * dimension's default with it; the `views` domain, restored next, puts each
 * view's own representation back.
 *
 * The open cells are not part of this value: which cells are open is the
 * reading of the dataset (Session › Open data), and every per-cell part of a
 * value is named by original position (`cell-positions.js`), so it applies to the
 * cells that are open.
 *
 * A step that followed the mapping for some of what it read (a computation:
 * an input left to the mapped latent space or neighbor graph, the matrix it
 * reads and its modality, the cells the view shows by an outlier filter;
 * `app/compute/resolve.js`) is compared by those roles alone (`partRead`, `part`):
 * it says them in its outcome's `followed`, the mapping's keys it read, one
 * word each, separated by spaces (`MAPPING_ROLES`: "knn latent"). Another
 * role changing since (an embedding turned on) leaves it up to date. A step
 * that says none and took the cells the view in focus shows (a highlight of
 * them) follows what those follow and what a gene its parameters name is
 * read through (`params.js` `visibleCellsFound`, `GENE_VALUE_ROLES`); any
 * other step that says none is compared by the whole mapping.
 *
 * @module app/state/domains/mapping
 */

import { MAPPING_GROUP_LABELS, describeMappingGroupValue } from '../../../data/dataset-mapping.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { requireExpressionTransform } from '../../../data/expression-transform.js';
import { NO_DATASET_LABEL } from '../../../words/no-dataset.js';
import { GENE_VALUE_ROLES, tookVisibleCells, visibleCellsFound } from '../../actions/definitions/params.js';

/**
 * The keys of a data mapping a step can follow, in the order a step's
 * `followed` is read in: one word each, so a step says them as one scalar
 * of its outcome.
 */
export const MAPPING_ROLES = Object.freeze(['embeddings', 'knn', 'modality', 'geneNames', 'expression', 'log1p', 'highlyVariable', 'latent', 'vectorFields']);

/**
 * Which roles of the mapping a step followed: `{roles: [...]}` from its
 * outcome's `followed`, in `MAPPING_ROLES` order whatever order it said
 * them in; for a step that says none and took the visible cells, what they
 * follow and the genes it names are read through (none, for a highlight of
 * a category with no filter by the latent space or a gene); undefined (the
 * whole mapping) for any other step that names none.
 * @param {{outcome: {followed?: unknown}|null, found: (domain: string) => any, genes: string[]}} of
 */
export function mappingPartRead(of) {
  const followed = of.outcome?.followed;
  if (typeof followed !== 'string') {
    if (!tookVisibleCells(of.found)) return undefined;
    const said = new Set([...visibleCellsFound(of.found).roles, ...(of.genes.length > 0 ? GENE_VALUE_ROLES : [])]);
    return { roles: MAPPING_ROLES.filter(role => said.has(role)) };
  }
  const said = new Set(followed.split(' ').filter(word => word !== ''));
  const unknown = [...said].filter(word => !MAPPING_ROLES.includes(word));
  if (unknown.length > 0) throw new RangeError(`A step followed the data mapping's ${unknown.join(', ')}, which a data mapping does not have.`);
  const roles = MAPPING_ROLES.filter(role => said.has(role));
  return roles.length === 0 ? undefined : { roles };
}

/**
 * Those roles of a mapping: what it names for each (null for a role it does
 * not hold); undefined for no mapping.
 * @param {object|null|undefined} value
 * @param {{roles: string[]}} which
 */
export function mappingPart(value, which) {
  if (value === null || value === undefined) return undefined;
  return Object.fromEntries(which.roles.map(role => [role, value[role] ?? null]));
}

/**
 * @param {{state: object, refreshUi: () => void}} options
 */
export function createMappingDomain({ state, refreshUi }) {
  return {
    partRead: mappingPartRead,
    part: mappingPart,
    capture() {
      const mapping = state.getDataMapping();
      return mapping === null ? null : structuredClone(mapping);
    },
    // The Expression values put back with it (`target('expression')`) are
    // the ones its matrix is shown in at once: a matrix is never summed for
    // values the restore does not end on. `heavy`: the running action's
    // `ctx.heavy`, asked before a matrix's cells' totals are summed.
    /**
     * @param {*} value
     * @param {{heavy?: *, target?: (domain: string) => *, signal?: AbortSignal|null}} [options]
     */
    async restore(value, { heavy = null, target = () => undefined, signal = null } = {}) {
      const current = state.getDataMapping();
      if (JSON.stringify(current) === JSON.stringify(value)) return;
      if (value === null || current === null) {
        throw new RangeError(value === null
          ? 'The data mapping to restore belongs to no dataset, and a dataset is open.'
          : 'A data mapping cannot be restored while no dataset is open.');
      }
      const expression = target('expression');
      await state.applyDataMapping(value, {
        origin: 'session',
        heavy,
        // The move's Stop: the restore ends with it.
        signal,
        ...(expression === undefined ? {} : { expression: requireExpressionTransform(expression, 'The expression values to restore') }),
      });
      refreshUi();
    },
    describe(a, b) {
      if (a === null || b === null) return [b === null ? NO_DATASET_LABEL : 'Dataset opened'];
      const lines = [];
      if (JSON.stringify(a.embeddings) !== JSON.stringify(b.embeddings)) {
        const before = new Set(a.embeddings?.enabled?.map(ref => JSON.stringify(ref)) ?? []);
        const after = new Set(b.embeddings?.enabled?.map(ref => JSON.stringify(ref)) ?? []);
        const added = [...after].filter(ref => !before.has(ref)).length;
        const removed = [...before].filter(ref => !after.has(ref)).length;
        lines.push(added + removed === 0
          ? 'Data mapping: default embeddings changed'
          : `Data mapping: ${formatCountOf(added, 'embedding')} on, ${removed} off`);
      }
      for (const [group, label] of Object.entries(MAPPING_GROUP_LABELS)) {
        if (JSON.stringify(a[group]) === JSON.stringify(b[group])) continue;
        lines.push(`Data mapping: ${label} ${describeMappingGroupValue(group, b[group])}`);
      }
      return lines;
    },
  };
}
