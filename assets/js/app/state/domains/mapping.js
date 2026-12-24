/**
 * @fileoverview The `mapping` state domain: which stored arrays the open
 * dataset is plotted and read with (Session › Data mapping).
 *
 * Value: the canonical DataMapping (`data/data-mapping.js`) the dataset is
 * shown with, as `getDataMapping()` gives it, or null while no dataset is
 * open. Its `log1p` is what somebody said of how the matrices are read, by
 * matrix: log1p in a base (`{base}`), or as stored (`false`). A matrix nobody
 * spoke of is not in it: the file's to say, by its record and its values,
 * which are read after the dataset opens. So reading them is no change of the
 * state, and a state put back is read as the file says, or as somebody said.
 * Restored first after the open cells (`app/actions/domains.js`): the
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
 * reads and its modality; `app/compute/resolve.js`) is compared by those
 * roles alone (`partRead`, `part`):
 * it says them in its outcome's `followed`, the mapping's keys it read, one
 * word each, separated by spaces (`MAPPING_ROLES`: "knn latent"). Another
 * role changing since (an embedding turned on) leaves it up to date, and so
 * does somebody saying of a matrix what it was read as already: how the
 * matrices are read is compared, not who says it (`mappingAsRead`). A step
 * that says none and took the cells the view in focus shows (a highlight of
 * them) follows what those follow and what a gene its parameters name is
 * read through (`params.js` `visibleCellsFound`, `GENE_VALUE_ROLES`); any
 * other step that says none is compared by the whole mapping.
 *
 * @module app/state/domains/mapping
 */

import { MAPPING_GROUP_LABELS, describeLog1pSaid, describeMappingGroupValue } from '../../../data/dataset-mapping.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { requireExpressionSetting } from '../../../data/expression-transform.js';
import { NO_DATASET_LABEL } from '../../../words/no-dataset.js';
import { GENE_VALUE_ROLES, followsVisibleCells, visibleCellsFound } from '../../actions/definitions/params.js';

/**
 * The keys of a data mapping a step can follow, in the order a step's
 * `followed` is read in: one word each, so a step says them as one scalar
 * of its outcome.
 */
export const MAPPING_ROLES = Object.freeze(['embeddings', 'knn', 'modality', 'geneNames', 'expression', 'log1p', 'highlyVariable', 'latent', 'vectorFields']);

/**
 * Which roles of the mapping a step followed: `{roles: [...]}` from its
 * outcome's `followed`, in `MAPPING_ROLES` order whatever order it said
 * them in; for a step that says none and follows the visible cells, what they
 * follow and the genes it names are read through (none, for a highlight of
 * a category with no filter by the latent space or a gene); undefined (the
 * whole mapping) for any other step that names none.
 * @param {{outcome: {followed?: unknown}|null, found: (domain: string) => any, genes: string[], captures: readonly string[]}} of
 */
export function mappingPartRead(of) {
  const followed = of.outcome?.followed;
  if (typeof followed !== 'string') {
    if (!followsVisibleCells(of)) return undefined;
    const said = new Set([...visibleCellsFound(of.found).roles, ...(of.genes.length > 0 ? GENE_VALUE_ROLES : [])]);
    return { roles: MAPPING_ROLES.filter(role => said.has(role)) };
  }
  const said = new Set(followed.split(' ').filter(word => word !== ''));
  const unknown = [...said].filter(word => !MAPPING_ROLES.includes(word));
  if (unknown.length > 0) throw Object.assign(new RangeError(`A step followed the data mapping's ${unknown.join(', ')}, which a data mapping does not have.`), { code: 'mapping-step-part-unknown' });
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

/** The mapping shown, as a state records it (the module comment): its `log1p` what is said of the matrices. */
function recordedMapping(state) {
  const mapping = state.getDataMapping();
  return mapping === null ? null : { ...structuredClone(mapping), log1p: structuredClone(state.getLog1pSaid()) };
}

/**
 * A recorded mapping with how its matrices are read in place of what is said
 * of them (`DataState.log1pReadings`): what two states of one dataset are
 * compared by.
 * @param {object} state
 * @param {object|null|undefined} value
 */
export function mappingAsRead(state, value) {
  return value === null || value === undefined ? value : { ...value, log1p: state.log1pReadings(value.log1p, value.modality ?? null) };
}

/**
 * @param {{state: object, refreshUi: () => void}} options
 */
export function createMappingDomain({ state, refreshUi }) {
  return {
    partRead: mappingPartRead,
    part: (value, which) => mappingPart(which.roles.includes('log1p') ? mappingAsRead(state, value) : value, which),
    capture() {
      return recordedMapping(state);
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
      const current = recordedMapping(state);
      if (JSON.stringify(current) === JSON.stringify(value)) return;
      if (value === null || current === null) {
        throw Object.assign(new RangeError(value === null
          ? 'The data mapping to restore belongs to no dataset, and a dataset is open.'
          : 'A data mapping cannot be restored while no dataset is open.'), { code: 'mapping-dataset-open' });
      }
      const expression = target('expression');
      await state.applyDataMapping({ ...value, log1p: state.log1pAsSaid(value.log1p, value.modality ?? null) }, {
        origin: 'session',
        log1pSaid: value.log1p,
        heavy,
        // The move's Stop: the restore ends with it.
        signal,
        ...(expression === undefined ? {} : { expression: requireExpressionSetting(expression, 'The expression values to restore') }),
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
        if (group === 'log1p') {
          const other = [...new Set([...Object.keys(a.log1p), ...Object.keys(b.log1p)])].filter(matrix => JSON.stringify(a.log1p[matrix]) !== JSON.stringify(b.log1p[matrix]));
          lines.push(`Data mapping: values, ${describeLog1pSaid(Object.fromEntries(other.map(matrix => [matrix, b.log1p[matrix] ?? null])))}`);
          continue;
        }
        lines.push(`Data mapping: ${label} ${describeMappingGroupValue(group, b[group])}`);
      }
      return lines;
    },
  };
}
