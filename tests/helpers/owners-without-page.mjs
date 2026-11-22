/**
 * The state domains' owners as the page makes them (`state/domains/index.js`
 * `OWNERS`), over no page: what a writer that holds a history as records
 * compares a step's parts by (`provenance.js` `staleOfRecords`), as the
 * page's history does. Settings and layout read the page's document when
 * they are made and name no part of their value, so they are compared whole,
 * as on the page.
 */
import { DOMAIN_IDS, createDomainRegistry } from '../../assets/js/app/actions/domains.js';
import { createActionCatalog } from '../../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../../assets/js/app/actions/definitions/index.js';
import { staleOfRecords } from '../../assets/js/app/history/provenance.js';
import { OWNERS } from '../../assets/js/app/state/domains/index.js';

/** Owners made over no page: their parts, captures that hold nothing. */
export function ownersWithoutPage() {
  const nothing = () => null;
  const page = {
    state: null, viewer: null, sidebar: null, refreshUi() {}, cinematicCamera: null, figureExport: null,
    analysis: nothing, analysisArrived: async () => null, getDockable: nothing,
    openCells: Object.fromEntries(['subset', 'geneSample', 'genesAsked', 'setGenesAsked', 'reopen', 'readGenes'].map(name => [name, nothing])),
    sidebarLayout: null, computed: { arrive: nothing, value: nothing },
  };
  const whole = new Set(['settings', 'layout']);
  const domains = createDomainRegistry();
  for (const id of DOMAIN_IDS) domains.provide(id, whole.has(id) ? { capture: nothing, restore: nothing } : OWNERS[id](page));
  return domains;
}

/**
 * The steps of `trackers` stale at each one's head, as a session file of them
 * records them (`Session.stale`): what a test that writes a file of records
 * it holds (one read and edited, one made by hand) says of it, by the
 * history's rule over the page's owners and the catalog.
 *
 * @param {{trackers: object[], valueOf: (hash: string) => unknown}} history
 */
export function staleOfFiled({ trackers, valueOf }) {
  const staleAt = staleOfRecords({ trackers, valueOf, domains: ownersWithoutPage(), catalog: createActionCatalog(ACTION_DEFINITIONS) });
  return trackers.flatMap(tracker => staleAt(tracker.id, tracker.headId));
}
