/**
 * Helpers of the history hunt specs (`history-hunt-*.spec.mjs`): a long run
 * of steps across many domains with the state fingerprint kept after each,
 * then jumps far back and forward that must give each fingerprint back
 * exactly. They drive the page's own history and dispatcher, so they hold for
 * any history implementation that keeps `window._cellucidHistories` and the
 * catalog's actions.
 *
 * The run is a written one (`mixedRun`, `recordRun`, `jumpAndCompare`) or a
 * random one (`randomRun`): valid actions chosen from what the page shows
 * (`nextStep`), with undo, redo, jumps, save and open, and reload and
 * Continue among them. `playRun` compares what is shown at a step with what
 * was shown when the step was made, `shrinkRun` cuts a failing run to its
 * shortest (`history-hunt-random.spec.mjs`).
 */
import { continueWhereLeftOff, dismissWelcome } from './welcome.mjs';
import { waitForHistory, whenHistoryKept } from './state-history.mjs';

/**
 * Take `steps` (`[type, params, meta?]`) one after the other. After each,
 * once nothing is under way, keep the step shown and the state fingerprint.
 * Resolves to `{root, after: [{index, type, step, refused, fingerprint}]}`
 * (`root`: the fingerprint before the first step, with the step shown).
 */
export async function recordRun(page, steps) {
  return page.evaluate(async list => {
    const { getActions, getStateDomains } = await import('/assets/js/app/actions/index.js');
    const { stateFingerprint } = await import('/assets/js/app/state/domains/fingerprint.js');
    const history = window._cellucidHistories.current();
    const domains = getStateDomains();
    await history.idle();
    const root = { step: history.active.headId, fingerprint: await stateFingerprint(domains) };
    const after = [];
    for (const [index, [type, params, meta]] of list.entries()) {
      let refused = null;
      try {
        await getActions().dispatch(type, params, meta ?? {});
      } catch (error) {
        refused = error?.message ?? String(error);
      }
      await history.idle();
      after.push({ index, type, step: history.active.headId, refused, fingerprint: await stateFingerprint(domains) });
    }
    return { root, after };
  }, steps);
}

/**
 * Jump to each step of `targets` (`{step, fingerprint}`) in turn and report
 * the domains whose value differs from the one kept for it.
 */
export async function jumpAndCompare(page, targets) {
  return page.evaluate(async list => {
    const { getStateDomains } = await import('/assets/js/app/actions/index.js');
    const { stateFingerprint, differingDomains } = await import('/assets/js/app/state/domains/fingerprint.js');
    const history = window._cellucidHistories.current();
    const domains = getStateDomains();
    const out = [];
    for (const target of list) {
      let error = null;
      try {
        await history.jump(target.step);
      } catch (failure) {
        error = failure?.message ?? String(failure);
      }
      await history.idle();
      const now = await stateFingerprint(domains);
      out.push({ to: target.label ?? target.step, error, differs: differingDomains(target.fingerprint, now) });
    }
    return out;
  }, targets);
}

/** A small seeded random generator (mulberry32), so a run's order is the same every time. */
export function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Errors the page reports (console errors and uncaught exceptions). */
export function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/** Warnings the history writes when it meets a change made outside an action. */
export function observeOutsideChanges(page) {
  const warnings = [];
  page.on('console', message => {
    if (message.type() === 'warning' && message.text().includes('[history]')) warnings.push(message.text());
  });
  return warnings;
}

const CELL_TYPE = Object.freeze({ source: 'obs', key: 'cell_type' });
const SCORE = Object.freeze({ source: 'obs', key: 'score' });
const COPY = Object.freeze({ source: 'obs', key: 'copy' });

/** The parameters of `camera.set` that turn the live view's camera `degrees` around its target. */
export function camera(page, degrees) {
  return page.evaluate(turn => {
    const state = structuredClone(window._cellucidViewer.getViewCameraState('live'));
    state.orbit.theta += (turn * Math.PI) / 180;
    return { view: 'View 1', camera: state };
  }, degrees);
}

/**
 * A run of 30 steps over the current-ui fixture that touches every kind of
 * state. The fixture opens colored by cell_type (its first coloring, part
 * of the opening), so the run starts with a change of that coloring.
 */
export async function mixedRun(page) {
  return [
    ['color.category', { field: CELL_TYPE, category: 'beta', color: '#654321' }],
    ['filter.category.visibility', { field: CELL_TYPE, categories: ['gamma'], visible: false }],
    ['category.rename', { field: CELL_TYPE, category: 'alpha', name: 'A' }],
    ['field.duplicate', { field: CELL_TYPE, name: 'copy' }],
    ['category.merge', { field: COPY, category: 'beta', into: 'A' }],
    ['camera.set', await camera(page, 25)],
    ['highlight.cells', { cells: [0, 2, 4, 6], label: 'First' }],
    ['category.delete', { field: COPY, category: 'gamma' }],
    ['cells.visibility.set', { cells: [5, 6, 7], visible: false }],
    ['gene-set.save', { name: 'T set', genes: ['CD3E', 'NKG7'] }],
    ['setting.set', { setting: 'point-size', value: 30 }],
    ['setting.set', { setting: 'hp-lod-enabled', value: true }],
    ['view.keep', {}],
    ['color.by', { field: SCORE }],
    ['filter.continuous.range', { field: SCORE, min: 0.2, max: 0.8 }],
    ['highlight.page.create', { name: 'B' }],
    ['highlight.cells', { cells: [10, 11, 12], label: 'Second' }],
    ['layout.theme.set', { theme: 'dark' }],
    ['camera-path.keyframe.add', { camera: (await camera(page, 40)).camera, label: 'K1' }],
    ['color.continuous.colormap', { field: SCORE, colormap: 'plasma' }],
    ['field.rename', { field: SCORE, name: 'quality' }],
    ['view.focus', { view: 'View 1' }],
    ['filter.category.visibility', { field: CELL_TYPE, categories: ['beta'], visible: false }],
    ['color.by', { field: { source: 'var', key: 'CD3E' } }],
    ['highlight.group.toggle', { group: 'First', enabled: false, page: 'Page 1' }],
    ['view.remove', { view: 'View 2' }],
    ['field.delete', { field: COPY }],
    ['camera.set', await camera(page, -60)],
    ['setting.set', { setting: 'point-size', value: 12 }],
    ['category.rename', { field: CELL_TYPE, category: 'A', name: 'alpha' }],
    ['layout.theme.set', { theme: 'light' }],
  ];
}

/**
 * A valid next action, `[type, params]`, chosen by `random` from what the
 * page shows (`f`: `readFacts`): the kinds of action are weighted, one with
 * nothing to act on is not chosen. `without` and `only` name kinds.
 */
export function nextStep(f, random, { without = [], only = null } = {}) {
  const pick = list => list[Math.floor(random() * list.length)];
  const some = (list, most = 3) => { const from = [...list]; const out = []; const n = 1 + Math.floor(random() * Math.min(most, list.length)); while (out.length < n && from.length) out.push(from.splice(Math.floor(random() * from.length), 1)[0]); return out; };
  const chance = p => random() < p;
  const color = () => `#${[0, 0, 0].map(() => Math.floor(random() * 256).toString(16).padStart(2, '0')).join('')}`;
  const word = () => `${pick(['New', 'My', 'Odd', 'T/NK', 'β', 'A, B', 'x'])} ${Math.floor(random() * 1000)}`;
  const name = field => ({ source: field.source, key: field.key });
  const active = f.views.views.find(v => v.active) ?? f.views.views[0];
  const live = f.fields.filter(x => !x.deleted && !x.purged);
  const cats = live.filter(x => x.kind === 'category' && x.source === 'obs' && x.categories?.length);
  const cont = [...live.filter(x => x.kind === 'continuous'), ...f.genes.map(key => ({ source: 'var', key, kind: 'continuous' }))];
  const deleted = f.fields.filter(x => x.deleted && !x.purged);
  const by = active.colored_by;
  const byCat = by && by.source === 'obs' ? cats.find(x => x.key === by.key) : undefined;
  const byCont = by && !byCat ? by : undefined;
  const pages = f.views.highlights.pages;
  const page = () => pick(pages);
  const groups = pages.flatMap(p => p.groups.map(g => ({ page: p.name, group: g.label ?? g.name, enabled: g.enabled })));
  const kept = f.views.views.filter(v => !v.live);
  const cells = () => { const near = Math.min(200, f.cells.total); const n = 1 + Math.floor(random() * Math.min(60, near)); const at = Math.floor(random() * (f.cells.total - near + 1)); return [...new Set(Array.from({ length: n }, () => at + Math.floor(random() * near)))].sort((a, b) => a - b); };
  const embeddings = f.embeddings.filter(e => e.usable && e.enabled);
  const cam = () => { const c = structuredClone(f.camera); c.orbit.theta += random() * 3 - 1.5; c.orbit.phi = Math.min(3, Math.max(0.1, c.orbit.phi + random() - 0.5)); c.orbit.radius = c.orbit.targetRadius = 1 + random() * 4; return c; };
  const range = () => { const a = random(), b = random(); return a < b ? [a, b] : [b, a]; };
  // Clusterings and scores need more cells and genes than a small fixture holds.
  const large = f.cells.total >= 500;
  // How likely each kind is, and its parameters.
  const table = {
    'color.by': [6, () => ({ field: chance(0.06) ? null : name(pick(cats.length && chance(0.5) ? cats : cont)), ...(chance(0.2) ? { view: pick(f.views.views).name } : {}) })],
    'color.category': [byCat || cats.length ? 2 : 0, () => { const x = byCat ?? pick(cats); return { field: name(x), category: pick(x.categories), color: color() }; }],
    'color.category.palette': [cats.length ? 1 : 0, () => ({ field: name(byCat ?? pick(cats)), palette: pick(['default', 'okabe-ito', 'tol-bright', 'tol-muted', 'tableau10']) })],
    'color.category.small-on-top': [cats.length ? 1 : 0, () => ({ field: name(byCat ?? pick(cats)), enabled: chance(0.6) })],
    'color.continuous.colormap': [byCont ? 2 : 0, () => ({ field: { source: by.source, key: by.key }, colormap: pick(['viridis', 'plasma', 'coolwarm', 'greys']) })],
    'color.continuous.log': [byCont ? 1 : 0, () => ({ field: { source: by.source, key: by.key }, enabled: chance(0.6) })],
    'color.continuous.rescale': [byCont ? 1 : 0, () => ({ field: { source: by.source, key: by.key }, enabled: chance(0.6) })],
    'color.continuous.zero-gray': [byCont ? 1 : 0, () => ({ field: { source: by.source, key: by.key }, enabled: chance(0.6) })],
    'color.continuous.range': [byCont ? 1 : 0, () => { const [min, max] = range(); return { field: { source: by.source, key: by.key }, min: min * 2, max: max * 2 + 0.1 }; }],
    'filter.category.visibility': [cats.length ? 4 : 0, () => { const x = byCat && chance(0.7) ? byCat : pick(cats); return { field: name(x), categories: some(x.categories), visible: chance(0.35) }; }],
    'filter.category.all': [cats.length ? 1 : 0, () => ({ field: name(byCat ?? pick(cats)), visible: chance(0.7) })],
    'filter.category.cell-count': [cats.length ? 1 : 0, () => { const x = byCat ?? pick(cats); return { field: name(x), category: pick(x.categories), count: chance(0.2) ? null : Math.floor(random() * Math.min(300, f.cells.total)) }; }],
    'filter.continuous.range': [byCont ? 3 : 1, () => { const x = byCont ?? pick(cont); const [min, max] = range(); return { field: { source: x.source, key: x.key }, min, max: max + 0.05 }; }],
    'filter.continuous.reset': [byCont ? 1 : 0, () => ({ field: { source: by.source, key: by.key } })],
    'filter.outlier': [byCat ? 1 : 0, () => ({ field: name(byCat), threshold: Math.round(random() * 100) / 100 })],
    'filter.enable': [f.filters.length ? 2 : 0, () => { const x = pick(f.filters); return { field: { source: x.source, key: x.key }, kind: x.kind, enabled: chance(0.5) }; }],
    'filter.remove': [f.filters.length ? 1 : 0, () => { const x = pick(f.filters); return { field: { source: x.source, key: x.key }, kind: x.kind }; }],
    'cells.visibility.set': [2, () => ({ cells: chance(0.2) ? null : cells(), visible: chance(0.4) })],
    'category.rename': [cats.length ? 2 : 0, () => { const x = byCat ?? pick(cats); return { field: name(x), category: pick(x.categories), name: word() }; }],
    'category.merge': [cats.some(x => x.categories.length > 2) ? 2 : 0, () => { const x = pick(cats.filter(y => y.categories.length > 2)); const [a, b] = some(x.categories, 99).slice(0, 2).concat(x.categories); return { field: name(x), category: a, into: a === b ? x.categories.find(c => c !== a) : b, ...(chance(0.3) ? { label: word() } : {}) }; }],
    'category.delete': [cats.some(x => x.categories.length > 1) ? 1.5 : 0, () => { const x = pick(cats.filter(y => y.categories.length > 1)); return { field: name(x), category: pick(x.categories) }; }],
    'field.duplicate': [1.5, () => ({ field: name(pick(cats.length && chance(0.6) ? cats : cont)), ...(chance(0.5) ? { name: word() } : {}) })],
    'field.rename': [1.5, () => ({ field: name(pick(cats.length && chance(0.6) ? cats : cont.filter(x => !/\[/.test(x.key)))), name: word() })],
    'field.revert-name': [live.some(x => x.renamed) ? 1 : 0, () => ({ field: name(pick(live.filter(x => x.renamed))) })],
    'field.delete': [live.filter(x => !/\[/.test(x.key)).length > 4 ? 1 : 0, () => ({ field: name(pick(live.filter(x => !/\[/.test(x.key)))) })],
    'field.restore': [deleted.length ? 2 : 0, () => ({ field: name(pick(deleted)) })],
    'field.purge': [deleted.length ? 0.5 : 0, () => ({ field: name(pick(deleted)) })],
    'field.group': [cats.length ? 1 : 0, () => { const x = pick(cats); return { field: name(x), groups: [{ label: word(), categories: some(x.categories) }], ...(chance(0.5) ? { rest: 'Rest' } : {}), ...(chance(0.5) ? { name: word() } : {}) }; }],
    'field.cut': [cont.length ? 1 : 0, () => { const x = pick(cont); return { field: { source: x.source, key: x.key }, ...(chance(0.5) ? { edges: [...new Set(range())] } : { parts: 4 }), ...(chance(0.3) ? { name: word() } : {}) }; }],
    'field.create-from-pages': [pages.some(p => p.cells > 0) ? 1.5 : 0, () => ({ key: word(), pages: some(pages.filter(p => p.cells > 0)).map((p, i) => ({ page: p.name, label: `L${i}` })), overlap: pick(['first', 'last', 'intersections']) })],
    'highlight.cells': [2, () => ({ cells: cells(), label: word() })],
    'highlight.category': [cats.length ? 2 : 0, () => { const x = pick(cats); return { field: name(x), categories: some(x.categories, 2) }; }],
    'highlight.range': [1, () => { const x = byCont ?? pick(cont); const [min, max] = range(); return { field: { source: x.source, key: x.key }, min, max: max + 0.05 }; }],
    'highlight.page.create': [1, () => (chance(0.5) ? {} : { name: word(), color: color() })],
    'highlight.page.switch': [pages.length > 1 ? 1 : 0, () => ({ page: page().name })],
    'highlight.page.rename': [1, () => ({ page: page().name, name: word() })],
    'highlight.page.recolor': [1, () => ({ page: page().name, color: color() })],
    'highlight.page.combine': [pages.length > 1 ? 1 : 0, () => ({ pages: (() => { const a = pick(pages); return [a.name, pick(pages.filter(p => p !== a)).name]; })(), operation: pick(['intersection', 'union']) })],
    'highlight.page.delete': [pages.length > 1 ? 0.7 : 0, () => ({ pages: [page().name] })],
    'highlight.page.clear': [0.5, () => ({ page: page().name })],
    'highlight.group.toggle': [groups.length ? 2 : 0, () => { const g = pick(groups); return { group: g.group, page: g.page, enabled: !g.enabled }; }],
    'highlight.group.remove': [groups.length ? 1 : 0, () => { const g = pick(groups); return { group: g.group, page: g.page }; }],
    'highlight.clear-all': [0.2, () => ({})],
    'view.keep': [kept.length < 4 ? 2 : 0, () => (chance(0.5) ? {} : { name: word() })],
    'view.remove': [kept.length ? 1 : 0, () => ({ view: pick(chance(0.8) ? kept : f.views.views).name })],
    'view.clear': [kept.length ? 0.4 : 0, () => ({})],
    'view.focus': [f.views.views.length > 1 ? 3 : 0, () => ({ view: pick(f.views.views).name })],
    'view.rename': [1, () => ({ view: pick(f.views.views).name, name: chance(0.2) ? null : word() })],
    'view.layout.set': [1, () => ({ layout: pick(['grid', 'single']) })],
    'view.cameras.link': [1, () => ({ linked: chance(0.5) })],
    'view.embedding.set': [2, () => { const e = pick(embeddings); return { view: pick(f.views.views).name, embedding: { key: e.key, columns: e.columns } }; }],
    'camera.set': [2, () => ({ view: pick(f.views.views).name, camera: cam() })],
    'camera.reset': [0.7, () => ({ view: pick(f.views.views).name })],
    'camera.navigation.set': [0.7, () => ({ view: pick(f.views.views).name, mode: pick(['orbit', 'planar', 'free']) })],
    'camera-path.keyframe.add': [1, () => ({ camera: cam(), ...(chance(0.5) ? { label: word() } : {}) })],
    'camera-path.keyframe.remove': [f.keyframes.length ? 0.6 : 0, () => ({ keyframe: pick(f.keyframes).label ?? pick(f.keyframes).name })],
    'camera-path.playback.set': [0.5, () => ({ speed: 1 + Math.floor(random() * 100), loop: chance(0.5) })],
    'camera-path.clear': [f.keyframes.length ? 0.3 : 0, () => ({})],
    'setting.set': [4, () => { const s = pick(f.settings.filter(x => x.available && !/theme|background$/.test(x.id))); let value; if (s.kind === 'switch') value = !s.value; else if (s.kind === 'number' || s.min !== undefined) value = s.min === undefined ? 1 : Math.min(s.max ?? 100, s.min + Math.round(random() * ((s.max ?? 100) - s.min) / (s.step ?? 1)) * (s.step ?? 1)); else if (s.options?.length) value = pick(s.options).value; else value = color(); return { setting: s.id, value }; }],
    'display.reset': [0.3, () => ({})],
    'gene-set.save': [0.7, () => ({ name: word(), genes: some(f.genes, 5) })],
    'expression.transform.set': [1, () => ({ normalize: chance(0.5), log1p: chance(0.5) })],
    'cells.open': [0.5, () => (chance(0.4) ? { mode: 'all' } : { mode: 'subsample', fraction: Math.round((0.2 + random() * 0.7) * 100) / 100, method: pick(['uniform', 'blocks']), seed: Math.floor(random() * 10) })],
    'compute.leiden': [large ? 0.8 : 0, () => ({ resolution: Math.round((0.3 + random() * 1.5) * 10) / 10, ...(chance(0.5) ? { key_added: `leiden_${Math.floor(random() * 3)}` } : {}), show: chance(0.7) })],
    'compute.score-genes': [large ? 0.8 : 0, () => ({ gene_list: { name: word(), genes: some(f.genes, 5) }, key_added: `score_${Math.floor(random() * 3)}`, show: chance(0.7) })],
    'compute.qc-metrics': [large ? 0.5 : 0, () => ({ show: chance(0.5) })],
    'compute.highly-variable-genes': [large ? 0.3 : 0, () => ({ n_top_genes: 100 + Math.floor(random() * 500) })],
    'compute.remove': [f.computed.length ? 0.8 : 0, () => ({ result: pick(f.computed).result, with_dependents: true })],
    'figure.panel.add': [f.panels.length < 4 ? 0.7 : 0, () => (chance(0.3) ? { text: word() } : { view: pick(f.views.views).name, ...(f.panels.length > 0 && chance(0.5) ? { row: 1 } : {}) })],
    'figure.panel.set': [f.panels.length ? 0.4 : 0, () => ({ panel: pick(f.panels), share: 1 + Math.floor(random() * 3) })],
    'figure.panel.remove': [f.panels.length ? 0.4 : 0, () => ({ panel: pick(f.panels) })],
    'figure.page.set': [f.panels.length ? 0.3 : 0, () => ({ width: pick([120, 183]), letters: pick(['lower', 'upper', 'none']) })],
    'figure-export.set': [0.5, () => ({ size_preset: pick(['single-column', 'double-column']), include_axes: chance(0.5) })],
  };
  const rows = Object.entries(table).filter(([type, [w]]) => w > 0 && !without.includes(type) && (only === null || only.includes(type)));
  let at = random() * rows.reduce((sum, [, [w]]) => sum + w, 0);
  for (const [type, [w, make]] of rows) { at -= w; if (at <= 0) return [type, make()]; }
  return [rows.at(-1)[0], rows.at(-1)[1][1]()];
}

/** What `nextStep` chooses from: the views, fields, filters, genes, settings, results and keyframes the page shows. */
async function readFacts() {
  const act = async type => (await window._cellucidActions.dispatch(type, {})).outcome;
  const state = window._cellucidState;
  const fields = [];
  const list = (source, fieldsOf) => {
    for (const field of fieldsOf) {
      if (!field) continue;
      fields.push({
        source, key: field.key, kind: field.kind, deleted: field._isDeleted === true, purged: field._isPurged === true,
        renamed: field._originalKey !== undefined && field._originalKey !== field.key,
        categories: field.kind === 'category' && field.categories ? field.categories.map(String) : null,
      });
    }
  };
  const genes = state.getVarFields();
  list('obs', state.getFields());
  list('var', genes.filter(field => field?._isUserDefined === true || field?._isDeleted === true));
  const summary = await act('dataset.summary');
  return {
    views: await act('views.state'),
    fields,
    filters: state.getActiveFiltersStructured().map(({ source, type, fieldIndex }) => (
      { source, kind: type, key: (source === 'obs' ? state.getFields() : genes)[fieldIndex]?.key })),
    genes: genes.filter(field => field && field._isUserDefined !== true && field._isDeleted !== true).slice(0, 10).map(field => field.key),
    settings: (await act('settings.list')).settings,
    computed: (await act('compute.list')).results,
    keyframes: (await act('camera-path.get')).keyframes,
    panels: (await act('figure.page.get')).rows.flatMap(row => row.panels.map(panel => panel.panel)),
    embeddings: summary.embeddings,
    cells: summary.cells,
    camera: structuredClone(window._cellucidViewer.getViewCameraState('live')),
  };
}

/**
 * What the page shows once nothing is under way: the state's fingerprint by
 * domain and, for each view in order, a digest of its colors, of which cells
 * it shows and of where they are; the highlights drawn.
 */
async function readShown() {
  const { getStateDomains } = await import('/assets/js/app/actions/index.js');
  const { stateFingerprint } = await import('/assets/js/app/state/domains/fingerprint.js');
  const idle = async () => {
    await window._cellucidActions.whenPrepared();
    await window._cellucidCompute?.queue?.whenIdle?.();
    await window._cellucidHistories.current().idle();
  };
  await idle();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await idle();
  const digest = async data => {
    if (data === null || data === undefined) return 'none';
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 8)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  };
  const viewer = window._cellucidViewer;
  const shown = { ...(await stateFingerprint(getStateDomains())).domains };
  for (const [index, id] of ['live', ...viewer.getSnapshotViews().map(view => view.id)].entries()) {
    shown[`view ${index + 1}, colors`] = await digest(viewer.getViewColors(id));
    shown[`view ${index + 1}, cells shown`] = await digest(viewer.getViewTransparency(id));
    shown[`view ${index + 1}, places`] = await digest(viewer.getViewPositions(id));
  }
  shown['highlights drawn'] = await digest(window._cellucidState.highlightArray);
  return shown;
}

/** One entry of a run made on the page: an action, or a move of the history. Null when done, else what refused it. */
async function makeEntry([type, params, target]) {
  const histories = window._cellucidHistories;
  const history = histories.current();
  try {
    if (type === 'undo') { if (history.canUndo()) await history.undo(); }
    else if (type === 'redo') { if (history.canRedo()) await history.redo(); }
    else if (type === 'jump') await history.jump(target);
    else if (type === 'save and open') {
      const saved = await histories.savedStates.saveAs('Random run');
      const { opened, problem } = await histories.savedStates.open(saved.id);
      await histories.savedStates.remove(saved.id);
      if (!opened) throw new Error(`The saved state did not open: ${problem}`);
    } else await window._cellucidActions.dispatch(type, params);
    return null;
  } catch (error) {
    return `${error?.code ?? error?.name}: ${error?.message ?? error}`;
  }
}

/** The kinds of entry that move in the history or bring it back, which must show a step as it was made. */
const MOVES = new Set(['undo', 'redo', 'jump', 'save and open', 'reload and continue']);

/**
 * Play the entries `next(facts, stepOf)` gives until it gives null: an entry
 * is `{n, type, params}`, an action or one of `MOVES` (`jump` has `to`, the
 * entry whose step to show; `stepOf` is each entry's step by its `n`). What
 * is shown is read after each. Resolves to the entries played and `wrong`:
 * each move that was refused or showed a step otherwise than it was made, and
 * each refused action that changed something. `untilWrong` stops at the first.
 */
export async function playRun(page, next, { untilWrong = false } = {}) {
  const head = () => page.evaluate(() => window._cellucidHistories.current().active.headId);
  const made = new Map([[await head(), await page.evaluate(readShown)]]);
  const stepOf = new Map([[-1, await head()]]);
  const entries = [];
  const wrong = [];
  for (;;) {
    const entry = next(await page.evaluate(readFacts), stepOf);
    if (entry === null) break;
    entries.push(entry);
    const { n, type, params, to } = entry;
    let refused = null;
    if (type === 'reload and continue') {
      await whenHistoryKept(page);
      const steps = await page.evaluate(() => window._cellucidHistories.current().active.steps.size);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await dismissWelcome(page);
      await waitForHistory(page);
      await continueWhereLeftOff(page);
      await page.waitForFunction(count => window._cellucidHistories.current()?.active?.steps.size === count, steps);
    } else refused = await page.evaluate(makeEntry, [type, params ?? null, to === undefined ? null : stepOf.get(to)]);
    const step = await head();
    const shown = await page.evaluate(readShown);
    stepOf.set(n, step);
    const move = MOVES.has(type);
    const before = made.get(step);
    const differs = before === undefined ? [] : [...new Set([...Object.keys(before), ...Object.keys(shown)])].filter(part => before[part] !== shown[part]);
    if (move ? refused !== null || before === undefined || differs.length > 0 : refused !== null && differs.length > 0) wrong.push({ n, type, step, refused, differs });
    if (!move) made.set(step, shown);
    if (untilWrong && wrong.length > 0) break;
  }
  return { entries, wrong };
}

/** `playRun`'s entries of a random run: `count` actions, about `moves` of the entries a move or a few. */
export function randomRun({ seed, count, moves = 0.3, without = [], only = null }) {
  const random = seeded(seed);
  const queued = [];
  let n = 0;
  let actions = 0;
  return (facts, stepOf) => {
    if (queued.length === 0 && actions >= count) return null;
    if (queued.length === 0 && n > 3 && random() < moves) {
      const kind = random();
      const steps = 1 + Math.floor(random() * 4);
      const to = Math.floor(random() * (n + 1)) - 1;
      const back = random() < 0.75;
      if (kind < 0.42) queued.push(...Array(steps).fill({ type: 'undo' }), ...(back ? Array(steps).fill({ type: 'redo' }) : []));
      else if (kind < 0.9) queued.push({ type: 'jump', to }, ...(back ? [{ type: 'jump', to: n - 1 }] : []));
      else queued.push({ type: kind < 0.96 ? 'save and open' : 'reload and continue' });
    }
    if (queued.length > 0) return { n: n++, ...queued.shift() };
    actions += 1;
    const [type, params] = nextStep(facts, random, { without, only });
    return { n: n++, type, params };
  };
}

/** `playRun`'s entries of a run played before; a jump to an entry left out is left out. */
export function givenRun(entries) {
  let at = 0;
  return (facts, stepOf) => {
    while (at < entries.length) {
      const entry = entries[at++];
      if (entry.type !== 'jump' || stepOf.has(entry.to)) return entry;
    }
    return null;
  };
}

/**
 * The shortest run that still fails, of `entries` that do: half of them are
 * left out, then a quarter, down to one at a time, for as long as `fails`
 * says that the rest fails too.
 */
export async function shrinkRun(entries, fails) {
  let left = entries;
  for (let size = Math.ceil(left.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let end = left.length; end > 0; end -= size) {
      const fewer = [...left.slice(0, Math.max(0, end - size)), ...left.slice(end)];
      if (fewer.length > 0 && await fails(fewer)) left = fewer;
    }
  }
  return left;
}
