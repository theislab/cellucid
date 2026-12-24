/**
 * The field selector (`ui/modules/field-selector.js`) mounted on the document
 * of `gene-selector-harness.mjs` over a small state, for node contract tests:
 * a field chosen in the menus or by an agent, read, and shown by the actions
 * the selector provides (`color.by`, `field.duplicate`).
 *
 * @module tests/helpers/field-selector-harness
 */
import { registerHooks } from 'node:module';

import { abortReason, onAbort } from '../../assets/js/utils/abort.js';
import { createFakeDocument, press } from './gene-selector-harness.mjs';

// "Create categorical" is a template of HTML, which this document does not read, and no field choice meets it.
const CATEGORY_BUILDER = new URL('../../assets/js/app/ui/category-builder.js', import.meta.url).href;
registerHooks({
  load: (url, context, nextLoad) => (url === CATEGORY_BUILDER
    ? { format: 'module', shortCircuit: true, source: 'export class CategoryBuilder { init() {} destroy() {} }' }
    : nextLoad(url, context)),
});
const { initFieldSelector } = await import('../../assets/js/app/ui/modules/field-selector.js');

/** The document with what the field selector asks of it beyond the gene search: menus that hold options, and focus. */
function createFieldDocument() {
  const document = createFakeDocument();
  const { createElement } = document;
  const optionsOf = node => node.children.flatMap(child => (child.tagName === 'OPTION' ? [child] : optionsOf(child)));
  document.createElement = tag => {
    const element = createElement(tag);
    Object.assign(element, { isConnected: true, focus() {}, closest: () => null, removeEventListener() {} });
    if (tag !== 'select') return element;
    let chosen = null;
    element.querySelector = selector => optionsOf(element).find(option => selector === `option[value="${option.value}"]`) ?? null;
    Object.defineProperties(element, {
      options: { get: () => optionsOf(element) },
      selectedOptions: { get: () => optionsOf(element).filter(option => option.value === element.value) },
      value: {
        get: () => (optionsOf(element).some(option => option.value === chosen) ? chosen : optionsOf(element)[0]?.value ?? ''),
        set: value => { chosen = String(value); },
      },
    });
    return element;
  };
  Object.assign(document.defaultView, { addEventListener() {}, removeEventListener() {} });
  Object.assign(document, { querySelector: () => null, getElementById: () => null, body: document.createElement('div') });
  return document;
}

const DOM = {
  select: ['categoricalSelect', 'continuousSelect'],
  input: ['geneSearch'],
  div: ['categoricalMark', 'continuousMark', 'geneContainer', 'geneMark', 'geneDropdown', 'categoryBuilderContainer', 'deletedFieldsSection', 'unlistedColumnsNote'],
  button: [
    'categoricalNewBtn', 'categoricalRenameBtn', 'categoricalDeleteBtn', 'categoricalClearBtn',
    'continuousNewBtn', 'continuousRenameBtn', 'continuousDeleteBtn', 'continuousClearBtn',
    'geneNewBtn', 'geneRenameBtn', 'geneDeleteBtn', 'geneClearBtn',
  ],
};

/**
 * Mount the selector over `stage` (a category, shown and read), `pseudotime`
 * (continuous) and the gene `CD3E`. A field is read once: its first read is
 * held until `release()`. One view is open, `live`; `keepView` keeps it as
 * another, and each view has field objects of its own, as in `DataState`.
 *
 * @returns {{
 *   selector: object, dom: object, log: string[], shown: (viewId?: string) => string|null,
 *   reading: () => string[], release: () => void, changeCells: () => void,
 *   choose: (key: string) => void, type: (gene: string) => void, partly: (key: string) => void,
 *   keepView: (label?: string|null) => string, closeView: (viewId: string) => void, focus: (viewId: string) => void,
 *   menus: () => {categorical: string|null, continuous: string|null, gene: string, held: boolean},
 * }} `log` says each read, field shown and copy made; `shown` what a view is
 *   colored by (the one in focus by default); `partly` gives a gene being read
 *   on some cells; `menus` what they name (null: none) and whether they are held.
 */
export function mountFieldSelector() {
  const document = createFieldDocument();
  const previous = globalThis.document;
  globalThis.document = document;
  const dom = Object.fromEntries(Object.entries(DOM).flatMap(([tag, names]) => names.map(name => [name, document.createElement(tag)])));
  const log = [];
  /** The names read, for every view (the state's value caches). */
  const held = new Set(['stage']);
  /** The reads under way, by name: what ends each, and who hears its cells so far. */
  const reads = new Map();
  let generation = 1;
  let copies = 0;

  function read(field, { signal = null, onPartial = null } = {}) {
    log.push(`read ${field.key}`);
    if (held.has(field.key)) {
      field.loaded = true;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const dropAbort = onAbort(signal, () => { reads.delete(field.key); reject(abortReason(signal)); });
      reads.set(field.key, {
        end: () => { dropAbort(); reads.delete(field.key); held.add(field.key); field.loaded = true; resolve(); },
        onPartial,
      });
    });
  }
  function show(source, index, field) {
    state.activeFieldSource = source;
    state.activeFieldIndex = source === 'obs' ? index : -1;
    state.activeVarFieldIndex = source === 'var' ? index : -1;
    log.push(`shown ${field?.key ?? 'nothing'}`);
    return { field, pointCount: 10, centroidInfo: '' };
  }
  const listOf = source => (source === 'obs' ? state.obsData : state.varData).fields;
  /** What a view holds of its own: the state has the focused view's, a context any other's. */
  const OWN = ['obsData', 'varData', 'activeFieldSource', 'activeFieldIndex', 'activeVarFieldIndex'];
  const ownOf = holder => Object.fromEntries(OWN.map(name => [name, holder[name]]));
  const cloned = data => ({ fields: data.fields.map(field => ({ ...field })) });
  let focused = 'live';
  const labels = new Map();
  const viewer = {
    getLiveViewHidden: () => false,
    getSnapshotViews: () => [...state.viewContexts.keys()].filter(id => id !== 'live').map(id => ({ id })),
    getViewName: id => labels.get(id) ?? null,
  };
  const state = {
    activeFieldSource: 'obs',
    activeFieldIndex: 0,
    activeVarFieldIndex: -1,
    pointCount: 10,
    obsData: { fields: [{ key: 'stage', kind: 'category' }, { key: 'pseudotime', kind: 'continuous' }] },
    varData: { fields: [{ key: 'CD3E', kind: 'continuous' }] },
    viewContexts: new Map([['live', {}]]),
    getActiveViewId: () => focused,
    setActiveView(viewId) {
      if (viewId === focused) return viewId;
      state.viewContexts.set(focused, ownOf(state));
      Object.assign(state, state.viewContexts.get(viewId));
      focused = viewId;
      // The copies made in another view are this one's too (`_injectUserDefinedFields`).
      for (const list of ['obsData', 'varData']) {
        for (const other of state.viewContexts.values()) {
          for (const field of other[list]?.fields ?? []) {
            if (field._isUserDefined !== true || state[list].fields.some(each => each._userDefinedId === field._userDefinedId)) continue;
            state[list].fields.push({ ...field });
          }
        }
      }
      return viewId;
    },
    getVarAxisGeneration: () => 0,
    // One feature space.
    featureModalities: () => [],
    measuresProteins: () => false,
    otherFeatures: async () => [],
    otherFeaturesRead: () => [],
    openFeatures: async () => {},
    mayOpenFeature: () => false,
    featuresLike: () => [],
    whenGenesListed: async () => {},
    getFields: () => state.obsData.fields,
    getVarFields: () => state.varData.fields,
    getVisibleFields: source => listOf(source).map((field, index) => ({ field, index })),
    getUserDefinedFieldsRegistry: () => ({ getField: () => null }),
    getDatasetGeneration: () => generation,
    areGenesPending: () => false,
    getGeneListFailure: () => null,
    listUnlistedColumns: () => [],
    ensureFieldLoaded: (index, options) => read(state.obsData.fields[index], options),
    ensureVarFieldLoaded: (index, options) => read(state.varData.fields[index], options),
    locateVarField: field => [state, ...state.viewContexts.values()].map(view => view.varData?.fields.indexOf(field) ?? -1).find(at => at >= 0) ?? -1,
    showPartialVarField: index => { log.push(`partly ${state.varData.fields[index].key} in ${focused}`); return true; },
    restoreActiveFieldColors() { log.push(`colors back in ${focused}`); },
    prepareCategoryFieldActivation: async () => {},
    setActiveField: index => show('obs', index, state.obsData.fields[index]),
    setActiveVarField: index => show('var', index, state.varData.fields[index]),
    clearActiveField: () => show(null, -1, null),
    async duplicateField(source, index, { newKey = null } = {}) {
      const fields = listOf(source);
      copies += 1;
      const copy = { key: newKey ?? `${fields[index].key} (copy)`, kind: fields[index].kind, loaded: true, _isUserDefined: true, _userDefinedId: `copy_${copies}` };
      fields.push(copy);
      held.add(copy.key);
      log.push(`copied ${copy.key}`);
      return { newFieldIndex: fields.length - 1, newKey: copy.key };
    },
  };
  const selector = initFieldSelector({
    state,
    viewer,
    dom,
    dataSourceManager: {
      getCurrentAdapter: () => null,
      getCurrentIdentityId: () => null,
      getCurrentDatasetId: () => 'd',
      getCurrentSourceType: () => 'local-demo',
      getCurrentMetadata: () => null,
      onDatasetChange() {},
      offDatasetChange() {},
    },
    callbacks: {
      onActiveFieldChanged() {},
      onOtherViewColored() { log.push('other view refreshed'); },
      onChooseGeneNames() {},
      onCombineFields() {},
      onAddFromTable() {},
      onGroupCategories() {},
      onCutField() {},
    },
  });
  selector.renderFieldSelects();
  selector.initGeneExpressionDropdown();
  const named = select => (Number(select.value) >= 0 ? state.obsData.fields[Number(select.value)].key : null);
  return {
    selector: {
      ...selector,
      async destroy() {
        await selector.destroy();
        globalThis.document = previous;
      },
    },
    dom,
    log,
    shown(viewId = focused) {
      const view = viewId === focused ? state : state.viewContexts.get(viewId);
      return (view.activeFieldSource === 'var' ? view.varData.fields[view.activeVarFieldIndex] : view.obsData.fields[view.activeFieldIndex])?.key ?? null;
    },
    reading: () => [...reads.keys()],
    release: () => { for (const { end } of [...reads.values()]) end(); },
    partly: key => reads.get(key).onPartial(null, 1),
    keepView(label = null) {
      const id = `snap_${state.viewContexts.size}`;
      state.viewContexts.set(id, { ...ownOf(state), obsData: cloned(state.obsData), varData: cloned(state.varData) });
      labels.set(id, label);
      return id;
    },
    closeView: id => { state.viewContexts.delete(id); },
    // As the page selects a view: the state's focus, then the menus from it.
    focus(viewId) {
      state.setActiveView(viewId);
      selector.syncFromState();
    },
    // Another set of cells is open: every field is read again on it.
    changeCells() {
      generation += 1;
      held.clear();
      log.push('cells changed');
    },
    choose(key) {
      const index = state.obsData.fields.findIndex(field => field.key === key);
      const select = state.obsData.fields[index].kind === 'category' ? dom.categoricalSelect : dom.continuousSelect;
      select.value = String(index);
      select.dispatch('change', { target: select });
    },
    // A gene typed in the search box, then Enter.
    type(gene) {
      dom.geneSearch.value = gene;
      press(dom, 'Enter');
    },
    menus: () => ({
      categorical: named(dom.categoricalSelect),
      continuous: named(dom.continuousSelect),
      gene: dom.geneSearch.value,
      held: dom.categoricalSelect.disabled || dom.categoricalSelect.getAttribute('aria-disabled') === 'true',
    }),
  };
}
