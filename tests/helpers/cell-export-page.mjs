/**
 * The highlighted cells' `.h5ad` export (`app/exports/cell-exports.js`
 * `highlightsH5ad`, the matrix's `cell-export` writer) as a person's page
 * makes it, with no browser:
 *
 * - the input opened, staged and published as the page does it, with Compute
 *   installed on it (`published-page.mjs`), so a result the session holds the
 *   recipe of and not the values is made again when the export reads it, as a
 *   page makes it;
 * - the session's step put back by the owners of the domains the export
 *   reads (`computed`, `mapping`, `field-overlays`, `highlights`), in the
 *   history's order, each as the history restores it, the carried computed
 *   results kept first as a session's restore keeps them;
 * - the page holding the case's highlight exported, by the adapter the
 *   export menu passes (`getAdapter()` of the active source).
 */
import { DOMAIN_IDS } from '../../assets/js/app/actions/domains.js';
import { createComputedData } from '../../assets/js/app/compute/computed-data.js';
import { highlightsH5ad } from '../../assets/js/app/exports/cell-exports.js';
import { highlightColumn } from '../../assets/js/app/history/model.js';
import { keepCarried } from '../../assets/js/app/session/session-serializer.js';
import { createComputedDomain } from '../../assets/js/app/state/domains/computed.js';
import { createFieldOverlaysDomain } from '../../assets/js/app/state/domains/field-overlays.js';
import { createHighlightsDomain } from '../../assets/js/app/state/domains/highlights.js';
import { readingRecords } from '../../assets/js/app/state/domains/index.js';
import { createMappingDomain } from '../../assets/js/app/state/domains/mapping.js';
import { installComputeOn, openActive, publish } from './published-page.mjs';

/** The owners of the domains the export reads, each as `installStateDomains` provides it. */
const EXPORT_DOMAINS = Object.freeze({
  computed: ({ computed, viewer }) => createComputedDomain({ computed, viewer }),
  mapping: ({ state, refreshUi }) => createMappingDomain({ state, refreshUi }),
  'field-overlays': ({ state, viewer, refreshUi }) => createFieldOverlaysDomain({ state, viewer, refreshUi }),
  highlights: ({ state, refreshUi }) => createHighlightsDomain({ state, refreshUi }),
});

/**
 * The highlighted cells of `input` exported as `.h5ad`, the page put back at
 * a session's step first: `values` holds each domain's value there (null: no
 * session; `carried`, the session's computed results), and `highlight` names
 * the group (`cellucid_highlight__<page>__<group>`) whose page is exported.
 * With no session the cells `cells` (original positions) are highlighted as a
 * person's lasso does, on a page and a group so named. `edited(state)` is
 * what the person did to the page before the export.
 *
 * @returns {Promise<{bytes: Uint8Array, cells: number, renamed: Array<{key: string, name: string}>, pageId: string}>}
 */
export async function exportHighlighted(t, source, { values = null, carried = null, said = null, highlight, cells, edited = null }) {
  const opened = await openActive(t, source, 'round-trip-export');
  const state = await publish(opened);
  const adapter = opened.getAdapter();
  const computed = createComputedData({ state, getAdapter: () => adapter });
  await installComputeOn(t, { state, computed, adapter, datasetKey: opened.datasetId });
  const context = { state, viewer: state.viewer, computed, refreshUi: () => {} };
  const owners = Object.fromEntries(Object.entries(EXPORT_DOMAINS).map(([id, create]) => {
    const owner = create(context);
    return [id, readingRecords(owner, id)];
  }));
  const [, page, group] = /^cellucid_highlight__(.+)__(.+)$/.exec(highlight) ?? [];
  const put = values ?? {
    highlights: {
      active: 'page_1',
      pages: [{ id: 'page_1', name: page, color: '#ff0000', groups: [{ id: 'highlight_1', type: 'lasso', label: group, enabled: true, cells: Uint32Array.from(cells) }] }],
    },
  };
  if (carried !== null) await keepCarried(adapter, carried, said, null);
  const restored = DOMAIN_IDS.filter(id => owners[id] !== undefined && put[id] !== undefined);
  for (const id of restored) await owners[id].restore(put[id], { signal: null, heavy: null, target: domain => put[domain] });
  for (const id of restored) await owners[id].settle?.();
  const shown = state.getHighlightPages().find(each => each.highlightedGroups.some(entry => highlightColumn(each.name, each.id, entry.label, entry.id) === highlight));
  if (shown === undefined) throw new Error(`No page holds the highlight ${highlight}.`);
  edited?.(state);
  const made = await highlightsH5ad({ state, adapter, pageId: shown.id });
  return { bytes: new Uint8Array(await made.blob.arrayBuffer()), cells: made.cells, renamed: made.renamed, pageId: shown.id };
}
