/**
 * @fileoverview The owners of the page's state domains
 * (`app/actions/domains.js`), installed once the app's state, viewer and
 * interface exist.
 *
 * Each domain module makes one owner `{capture, restore, describe}` from the
 * objects that hold its state; `installStateDomains` provides every one to
 * the page's registry (`getStateDomains()`), so every domain the history,
 * the session file and the fingerprint read has its owner from then on.
 * Adding a domain is one module here and one line in `OWNERS`; the contract
 * test (`tests/state-domains-contract.test.mjs`) fails while a domain of
 * `domains.js` has no owner here.
 *
 * @module app/state/domains
 */

import { DOMAIN_IDS } from '../../actions/domains.js';
import { getStateDomains } from '../../actions/index.js';
import { createCellsDomain } from './cells.js';
import { createComputedDomain } from './computed.js';
import { createMappingDomain } from './mapping.js';
import { createExpressionDomain } from './expression.js';
import { createFieldOverlaysDomain } from './field-overlays.js';
import { createGeneSetsDomain } from './gene-sets.js';
import { createViewsDomain } from './views.js';
import { createActiveFieldDomain } from './active-field.js';
import { createFiltersDomain } from './filters.js';
import { createColorsDomain } from './colors.js';
import { createVisibilityDomain } from './visibility.js';
import { createHighlightsDomain } from './highlights.js';
import { createCameraDomain } from './camera.js';
import { createCameraPathDomain } from './camera-path.js';
import { createSettingsDomain } from './settings.js';
import { createAnalysisDomain } from './analysis.js';
import { createFigureDomain } from './figure.js';
import { createLayoutDomain } from './layout.js';
import { RECORDS } from './records.js';
import { readRecordShape, writeRecordShape } from './record-keys.js';
import { ContractError } from '../../../utils/errors.js';

/** Each domain's owner factory, by domain id. */
export const OWNERS = Object.freeze({
  cells: createCellsDomain,
  computed: createComputedDomain,
  mapping: createMappingDomain,
  expression: createExpressionDomain,
  'field-overlays': createFieldOverlaysDomain,
  'gene-sets': createGeneSetsDomain,
  views: createViewsDomain,
  'active-field': createActiveFieldDomain,
  filters: createFiltersDomain,
  colors: createColorsDomain,
  visibility: createVisibilityDomain,
  highlights: createHighlightsDomain,
  camera: createCameraDomain,
  'camera-path': createCameraPathDomain,
  settings: createSettingsDomain,
  analysis: createAnalysisDomain,
  figure: createFigureDomain,
  layout: createLayoutDomain,
});

/** `value` of the domain `id` read against its records (`records.js`), or as it is where none are declared. */
const readOf = (id, value, what) => (RECORDS[id] === undefined ? value : readRecordShape(value, RECORDS[id], `The ${id} ${what}`));

/**
 * What a restore hands an owner beside its value: the values the other
 * domains are put back to (`target(domain)`) are read against those domains'
 * records too, as each one's own owner reads it.
 *
 * @param {{target?: (domain: string) => *}} [options]
 */
function readingTargets(options = {}) {
  const { target } = options;
  if (typeof target !== 'function') return options;
  return {
    ...options,
    target: domain => {
      const value = target(domain);
      return value === undefined ? undefined : readOf(domain, value, 'to restore');
    },
  };
}

/**
 * A domain's owner that reads through the records `records.js` declares:
 * every value it restores or describes is read against them first (a record
 * of before filled in, a truly wrong one refused, naming where:
 * `record-keys.js`), the other domains' values a restore reads beside its own
 * likewise, and every value it captures is written as before (an added key
 * at its default left out, so a value that does not use it hashes as it
 * did). The history keeps values as they were saved, so a value is read
 * where it is used, never rewritten in place.
 *
 * @param {object} owner
 * @param {string} id
 */
export function readingRecords(owner, id) {
  const restore = (value, options) => owner.restore(readOf(id, value, 'to restore'), readingTargets(options));
  const shape = RECORDS[id];
  if (shape === undefined) return Object.freeze({ ...owner, restore });
  const write = value => (value instanceof Promise ? value.then(done => writeRecordShape(done, shape)) : writeRecordShape(value, shape));
  return Object.freeze({
    ...owner,
    capture: (...args) => write(owner.capture(...args)),
    restore,
    ...(typeof owner.describe === 'function'
      ? { describe: (a, b, ...rest) => owner.describe(readOf(id, a, 'compared'), readOf(id, b, 'compared'), ...rest) }
      : {}),
  });
}

/**
 * Provide every state domain's owner.
 *
 * @param {{
 *   state: object,
 *   viewer: object,
 *   sidebar: HTMLElement,
 *   refreshUi: () => void,
 *   cinematicCamera: object|null,
 *   figureExport: object|null,
 *   analysis: () => {comparisonModule: object, analysisWindowManager: object}|null,
 *   analysisArrived: () => Promise<{comparisonModule: object, analysisWindowManager: object}|null>,
 *   getDockable: () => object|null,
 *   openCells: object,
 *   sidebarLayout: object,
 *   computed: ReturnType<typeof import('../../compute/computed-data.js').createComputedData>,
 *   figurePage: import('./figure.js').FigurePageHolder,
 *   domains?: ReturnType<typeof import('../../actions/domains.js').createDomainRegistry>,
 * }} options
 * @returns {() => void} Withdraws every owner (the page closes).
 */
export function installStateDomains({ domains = getStateDomains(), ...context }) {
  for (const key of ['state', 'viewer', 'sidebar', 'openCells', 'sidebarLayout', 'computed', 'figurePage']) {
    if (context[key] === null || typeof context[key] !== 'object') throw new ContractError('state-domains-owner', `The state domains need the page's ${key}.`);
  }
  for (const key of ['refreshUi', 'analysis', 'analysisArrived', 'getDockable']) {
    if (typeof context[key] !== 'function') throw new ContractError('state-domains-function', `The state domains need ${key}().`);
  }
  const withdraw = DOMAIN_IDS.map(id => {
    const create = OWNERS[id];
    if (create === undefined) throw Object.assign(new Error(`The state domain "${id}" has no owner module.`), { code: 'state-domain-no-owner' });
    const owner = create(context);
    return domains.provide(id, readingRecords(owner, id));
  });
  return () => {
    for (const remove of withdraw) remove();
  };
}
