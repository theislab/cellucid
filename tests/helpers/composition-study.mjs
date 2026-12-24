/**
 * Studies whose shares of cell types Composition compares, as the page holds
 * them, and the panel's own run of one (`analysis/ui/analysis-types/composition-ui.js`)
 * without its worker or its form.
 */
import { CompositionUI } from '../../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { fieldCategoryCss } from '../../assets/js/app/utils/category-state.js';
import { CATEGORY_LISTING } from './category-listing.mjs';
import { heldCells } from './held-cells.mjs';

/**
 * Twelve samples in two conditions, as the page holds them: of 40 cells, more of the first type in the second condition,
 * and in one sex; or of `each` cells whose types `typeOf` says. `orders`: the
 * places a person gave the categories of some fields in their legend, by
 * field; `conditions`: what the two are called.
 */
export function studyOfShares({
  each = 40, types = ['T', 'B', 'NK', 'Mono'],
  typeOf = (sample, at) => (at < 12 + 5 * Number(sample >= 6) + 6 * (sample % 2) + (sample * 7) % 3 ? 0 : 1 + (at + sample) % 3),
  orders = {}, conditions = ['healthy', 'disease'],
} = {}) {
  const samples = 12;
  const every = valueOf => Array.from({ length: samples * each }, (_, cell) => valueOf(Math.floor(cell / each), cell % each));
  const field = (key, categories, codeOf) => ({ key, categories, codes: Uint8Array.from(every(codeOf)), categoryCss: index => fieldCategoryCss({ categories }, index), _isDeleted: false, _categoryOrder: orders[key] ?? null });
  const fields = [
    field('cell_type', types, typeOf),
    field('sample', Array.from({ length: samples }, (_, at) => `S${at}`), sample => sample),
    field('condition', conditions, sample => Number(sample >= 6)),
    field('stage', ['late', 'early', 'none'], sample => (sample >= 8 ? 0 : sample >= 4 ? 1 : 2)),
    field('sex', ['f', 'm'], sample => sample % 2),
    field('site', ['north', 'south'], sample => Number(sample >= 6)),
    field('phase', ['G1', 'S'], (_, at) => at % 2),
    field('donor', Array.from({ length: samples / 2 }, (_, at) => `D${at}`), sample => sample >> 1),
    field('person', ['P0', 'P1', 'P2', 'P3'], sample => Math.floor(sample / 3)),
    field('visit', ['before', 'week 1', 'week 4'], sample => sample % 3),
    field('dose', ['none', '1', '2', '3', '4', '5'], sample => sample % 6),
    field('day', ['0', '7', '28'], sample => sample % 3),
    field('week', ['0', '1', '4'], sample => (sample === 11 ? 255 : sample % 3)),
    { key: 'height', values: Float32Array.from(every(sample => 160 + 5 * Math.floor(sample / 3))) },
    { key: 'genes', values: Float32Array.from(every((sample, at) => 1000 + 40 * sample + at)) },
    { key: 'age', values: Float32Array.from(every(sample => 30 + ((sample * 5) % 7))) },
  ];
  const reads = [];
  const fieldNamed = key => fields.find(each => each.key === key);
  const ui = Object.create(CompositionUI.prototype);
  Object.assign(ui, {
    dataLayer: {
      ...CATEGORY_LISTING,
      state: { obsData: { fields } },
      getAvailableVariables: kind => fields.filter(({ values }) => (values === undefined) === (kind === 'categorical_obs')),
      getVariableInfo: (kind, key) => (kind === 'categorical_obs' ? fieldNamed(key) : null) ?? null,
      ensureObsFieldLoaded: async key => {
        reads.push(key);
        return fieldNamed(key);
      },
      readFieldsSamplesMayShare: async () => ui.mayShare,
    },
    mayShare: [],
    _shown: { group: null },
    _isCurrentAnalysisRequest: () => true,
    _notifications: { info() {} },
  });
  const run = async options => ui._runAnalysisImpl({
    cellTypes: 'cell_type', samples: 'sample', condition: 'condition', adjustFor: null, cells: 'all', onlyTypes: { mode: 'all' },
    reference: '', method: 'logit', paired: false, correction: 'bh', barsBy: 'sample', order: 'field', values: 'proportion', ...options,
  }, 1, { signal: new AbortController().signal, setPlan() {}, step() {} }, heldCells(samples * each, { layer: ui.dataLayer }));
  return { ui, run: async options => (await run(options)).composition, result: run, reads, donors: { field: 'donor', of: 'donor', codes: fieldNamed('donor').codes, categories: fieldNamed('donor').categories } };
}

/** Twelve samples of 400 cells, six types as many in each but for chance, times what `change` says of a condition or a sample. */
export function studyOfAmounts(change, orders = {}, conditions = undefined) {
  const types = ['T', 'B', 'NK', 'Mono', 'DC', 'pDC'];
  const amounts = [120, 100, 40, 80, 60, 30];
  const typeOf = (sample, at) => {
    const held = amounts.map((amount, type) => amount * (1 + 0.05 * (((sample * (type + 3) * 7) % 5) - 2)) * (change(sample)[types[type]] ?? 1));
    const all = held.reduce((sum, one) => sum + one, 0);
    let [type, upTo] = [0, held[0]];
    while (type < types.length - 1 && (at + 0.5) / 400 >= upTo / all) upTo += held[++type];
    return type;
  };
  return studyOfShares({ each: 400, types, typeOf, orders, conditions });
}
