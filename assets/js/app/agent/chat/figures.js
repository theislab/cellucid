/**
 * @fileoverview The chat's figures: the pictures its agent's tools returned,
 * numbered by the conversation, each kept as a recipe and shown as a card.
 *
 * - **Ids are the conversation's** (`f1`, `f2`, …), not the read's: the
 *   same read serves the chat and the connector (`bridge/tool-call.js`), and
 *   the connector has no cards. A result is a picture when its tool is a
 *   picture read (a tool of `FIGURE_KINDS`, the one list of them) and it
 *   carries one (a picture left out, too large or under the dataset's
 *   switch, is none). The model is told the id in a note after the result's
 *   content (`figureNote`), never inside its data, so the data stays what a
 *   connector receives.
 * - **The recipe** (`takeFigure`) is what drew it and the state it showed:
 *   the tool and its parameters with the target the result named filled in
 *   (the view the picture is of, the window or the result), the picture's
 *   size as drawn (a card keeps its shape before it draws), the step the
 *   history stood at, and the hash of each state domain the picture depends
 *   on (`FIGURE_KINDS`). Where a picture reads one part of a domain, it is
 *   that part's hash, hashed as the history hashes values: a per-view domain
 *   at the picture's own view (`view-list.js` `viewPart`), the analyses at
 *   its own window's entry (`analysis.js` `analysisEntryPart`), the computed
 *   results at what its own result's key holds (`computed-value.js`
 *   `computedPart`). So another view, window or result changing leaves it
 *   as it was. Taken while the state moved (the hashes before and after the
 *   call differ on its domains), it keeps none. No pixels, ever: a recipe is
 *   its parameters and a hash per domain.
 * - **Equality** (`figureStateNow`) is the same hashes taken now: a card is
 *   live while they match, and its picture is then drawn again by the same
 *   read (`figure-card.js`).
 * - **A recipe names a picture read, or it is no recipe** (`isFigureRecipe`):
 *   recipes also arrive in session files and kept conversations, written by
 *   anyone, and a figure is drawn as the person's own read. So a recipe whose
 *   tool is not its kind's read is refused where a conversation is read
 *   (`conversation.js`) and never dispatched (`drawFigure`).
 * - **The images** of this page (`createFigureStore`) are Blobs held in
 *   memory as object URLs, by conversation and id, each with the colour it
 *   stands on (`figureBackground`, the plots' background of the theme it was
 *   drawn in), counted as part of what is drawn (`data/memory-budget.js`,
 *   part `chat figures`), and let go with their conversation. A picture a
 *   session file brought (`session/session-figures.js`) is shown where the
 *   page holds none of its own. A transcript keeps none (`conversation.js`).
 *
 * @module app/agent/chat/figures
 */

import { PER_VIEW_DOMAINS } from '../../actions/domains.js';
import { viewPart } from '../../state/domains/view-list.js';
import { analysisEntryPart } from '../../state/domains/analysis.js';
import { computedPart } from '../../compute/computed-value.js';
import { hashShape } from '../../history/value-pool.js';
import { resultValueOf } from '../bridge/mcp-content.js';
import { bytesOfBase64 } from '../../../utils/byte-text.js';
import { setWorkingSet } from '../../../data/memory-budget.js';
import { getPlotTheme } from '../../analysis/shared/plot-theme.js';
import { receivedFigure } from '../../session/session-figures.js';
import { ContractError } from '../../../utils/errors.js';

/** The memory part the chat's images are counted under (`setWorkingSet`). */
const FIGURE_MEMORY_PART = 'chat figures';

/**
 * A part of one domain a picture reads: which part, from the picture's
 * parameters (its target filled in) and the state shown (null when the
 * parameters name none: the whole value is compared), and that part of a
 * value (or its shape).
 * @typedef {{which: (params: object, history: {shownShape: (domain: string) => unknown}) => unknown, part: (value: unknown, which: any) => unknown}} FigurePart
 */

/** A per-view domain at the picture's own view ("View N"; a picture of every view names none). */
const AT_ITS_VIEW = Object.freeze({
  which: (params, history) => {
    const index = viewIndexOf(params.view, history.shownShape('views'));
    return index === null ? null : { view: index };
  },
  part: viewPart,
});

/** The analyses at the picture's own analysis where it is (the panel when the call named no window). */
const AT_ITS_WINDOW = Object.freeze({
  which: params => (typeof params.analysis === 'string' ? { analysis: params.analysis, in: params.in ?? 'panel' } : null),
  part: analysisEntryPart,
});

/** The computed results at what the picture's own result's key holds: that result, as long as it is the one there. */
const AT_ITS_RESULT = Object.freeze({
  which: params => (typeof params.result === 'string' ? { results: [], keys: [params.result] } : null),
  part: computedPart,
});

/**
 * The kinds of figure: the read that draws each (`tool`, an action whose
 * result is a picture: the only actions a recipe may name), the state
 * domains its picture is drawn from, and of those it reads one part of,
 * that part (`FigurePart`). A view's picture draws the cells as the view
 * shows them; an analysis's, its window's entry (settings and result);
 * Detailed draws that entry with the open cells and the view's field and
 * filters; the figure page, the pictures it keeps; a diagnostic, its computed result. The page's theme is not among
 * them: a card follows the theme by drawing again (`figure-card.js`). A kind
 * of picture is a row.
 * @type {Readonly<Record<string, {tool: string, domains: readonly string[], parts: Readonly<Record<string, FigurePart>>}>>}
 */
export const FIGURE_KINDS = Object.freeze({
  view: Object.freeze({
    tool: 'view.picture',
    domains: Object.freeze([
      'cells', 'computed', 'mapping', 'expression', 'field-overlays', 'gene-sets', 'views', 'active-field', 'filters',
      'colors', 'visibility', 'highlights', 'camera', 'settings',
    ]),
    parts: Object.freeze(Object.fromEntries(PER_VIEW_DOMAINS.map(domain => [domain, AT_ITS_VIEW]))),
  }),
  analysis: Object.freeze({ tool: 'analysis.picture', domains: Object.freeze(['analysis']), parts: Object.freeze({ analysis: AT_ITS_WINDOW }) }),
  detailed: Object.freeze({
    tool: 'analysis.picture',
    domains: Object.freeze(['analysis', 'cells', 'active-field', 'filters']),
    parts: Object.freeze({ analysis: AT_ITS_WINDOW }),
  }),
  page: Object.freeze({ tool: 'view.picture', domains: Object.freeze(['figure']), parts: Object.freeze({}) }),
  diagnostic: Object.freeze({ tool: 'analysis.picture', domains: Object.freeze(['computed']), parts: Object.freeze({ computed: AT_ITS_RESULT }) }),
});

/** The picture reads: the tools of `FIGURE_KINDS`. */
export const FIGURE_TOOLS = Object.freeze([...new Set(Object.values(FIGURE_KINDS).map(kind => kind.tool))]);

const VIEW_NUMBER = /^View ([1-9][0-9]*)$/;

/**
 * Whether a tool call's result is a picture the chat numbers: its tool is a
 * picture read, and this result carries one.
 * @param {{type: string}|null} definition
 * @param {{content: Array<{type: string}>, isError: boolean}} result
 */
function isPictureResult(definition, result) {
  return definition !== null && FIGURE_TOOLS.includes(definition.type) && result.isError === false
    && result.content.some(item => item.type === 'image');
}

/**
 * Whether a figure's recipe is one this page may draw: its kind a row of
 * `FIGURE_KINDS`, its tool that row's picture read, its parameters plain
 * data. Anything else (a recipe from a file naming another action) is
 * never dispatched.
 * @param {unknown} recipe
 * @returns {recipe is FigureRecipe}
 */
export function isFigureRecipe(recipe) {
  if (recipe === null || typeof recipe !== 'object' || Array.isArray(recipe)) return false;
  const { kind, tool, params } = /** @type {{kind?: unknown, tool?: unknown, params?: unknown}} */ (recipe);
  return typeof kind === 'string' && Object.hasOwn(FIGURE_KINDS, kind) && tool === FIGURE_KINDS[kind].tool
    && params !== null && typeof params === 'object' && !Array.isArray(params);
}

/**
 * The same recipe, refused unless it is one this page may draw
 * (`isFigureRecipe`), saying the action it names.
 * @param {unknown} recipe
 * @returns {FigureRecipe}
 */
export function requireFigureRecipe(recipe) {
  if (isFigureRecipe(recipe)) return recipe;
  const tool = recipe !== null && typeof recipe === 'object' ? /** @type {{tool?: unknown}} */ (recipe).tool : undefined;
  throw new ContractError('conversation-figure-recipe', `A figure's recipe names ${typeof tool === 'string' ? `the action ${JSON.stringify(tool)}` : 'no action'}, which is not the picture read of its kind, so it is never drawn`);
}

/** The id of the next figure of a conversation. */
function nextFigureId(conversation) {
  return `f${conversation.figures.length + 1}`;
}

/** What the model is told after a picture's result: its id, and how to show it. */
function figureNote(id) {
  return `[Cellucid: this picture is figure ${id}; to show it to the person, write ![what it shows](figure:${id}) on its own line of your reply.]`;
}

/** The result's data (its JSON), or null when it has none that reads. */
function resultJson(result) {
  return resultValueOf(result.content.find(item => item.type === 'text')?.text ?? '');
}

/**
 * What a picture is of, as its result names it: the target a read of a plot
 * echoes (`of`), else a view (`view.picture`: the view drawn, null for a
 * picture of every view).
 * @param {object|null} json
 * @returns {{kind: string, [key: string]: unknown}}
 */
function figureTargetOf(json) {
  if (json?.of !== null && typeof json?.of === 'object' && typeof json.of.kind === 'string') return json.of;
  return { kind: 'view', view: typeof json?.view === 'string' ? json.view : null, label: typeof json?.label === 'string' ? json.label : null };
}

/** The kind of `FIGURE_KINDS` a target is. */
function figureKindOf(target) {
  if (target.kind === 'analysis' && target.analysis === 'detailed') return 'detailed';
  return Object.hasOwn(FIGURE_KINDS, target.kind) ? target.kind : 'view';
}

/**
 * The call's parameters with every one it left out that its target names
 * (the view, the window, the result), so drawing it again draws the same
 * thing whatever is focused then.
 * @param {{params?: {properties?: object}}} definition
 * @param {object} args
 * @param {object} target
 */
function resolvedParams(definition, args, target) {
  const params = { ...(args ?? {}) };
  const declared = definition.params?.properties ?? {};
  for (const [key, value] of Object.entries(target)) {
    if (key === 'kind' || key === 'label' || value === null || value === undefined) continue;
    if (Object.hasOwn(declared, key) && params[key] === undefined) params[key] = value;
  }
  return params;
}

/**
 * The position of a view in a per-view value (the live view first, even
 * while hidden: `view-list.js`), from its name "View N", or null.
 * @param {string|null|undefined} name
 * @param {{liveHidden?: boolean}|null|undefined} views - the `views` value (its shape)
 */
function viewIndexOf(name, views) {
  const match = typeof name === 'string' ? VIEW_NUMBER.exec(name) : null;
  if (match === null) return null;
  return Number(match[1]) - (views?.liveHidden === true ? 0 : 1);
}

/**
 * The state a figure of `kind` depends on, as the history shows it now:
 * domain → hash of its value, or of the part of it the picture reads
 * (`FIGURE_KINDS`; a part the value lacks hashes as null, which no part
 * hashes to).
 * @param {{shownHashes: () => Record<string, string>, shownShape: (domain: string) => unknown}} history
 * @param {string} kind
 * @param {object} params - the picture's parameters, its target filled in (`resolvedParams`)
 * @returns {Promise<Record<string, string>>}
 */
export async function figureStateNow(history, kind, params) {
  const { domains, parts } = FIGURE_KINDS[kind];
  const hashes = history.shownHashes();
  /** @type {Record<string, string>} */
  const state = {};
  for (const domain of domains) {
    if (hashes[domain] === undefined) continue;
    const read = parts[domain];
    const which = read === undefined ? null : read.which(params, history);
    state[domain] = which === null ? hashes[domain] : await hashShape(read.part(history.shownShape(domain), which) ?? null);
  }
  return state;
}

/** Whether two states (`figureStateNow`) are the same, domain by domain. */
function sameFigureState(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

/**
 * The step a history shows now, `{id, label}`, or null (no history).
 * @param {{headId: string, steps: Map<string, {label: string}>}|null} history
 */
function shownStep(history) {
  const step = history?.steps.get(history.headId) ?? null;
  return step === null ? null : { id: history.headId, label: step.label };
}

/**
 * @typedef {{
 *   tool: string, params: object, of: object, kind: string, title: string|null,
 *   size: {width: number, height: number}|null,
 *   step: {id: string, label: string}|null, history: string|null, state: Record<string, string>|null, at: number,
 * }} FigureRecipe
 */

/**
 * Number a picture a tool returned and keep its recipe: appended to the
 * conversation's `figures`, its image put in `store`. Null when the result
 * is no picture (`isPictureResult`).
 *
 * @param {{
 *   conversation: {id: string, figures: Array<{id: string, recipe: FigureRecipe}>},
 *   definition: object|null,
 *   args: object,
 *   result: {content: object[], isError: boolean},
 *   history: object|null,
 *   before: Record<string, string>|null,
 *   store: ReturnType<typeof createFigureStore>|null,
 *   now?: number,
 * }} taken - `history`: the dataset's history shown as the call ended; `before`: its
 *   `shownHashes()` as the call began
 * @returns {Promise<{id: string, note: string}|null>}
 */
export async function takeFigure({ conversation, definition, args, result, history, before, store, now = Date.now() }) {
  if (!isPictureResult(definition, result)) return null;
  const id = nextFigureId(conversation);
  const json = resultJson(result);
  const of = figureTargetOf(json);
  const kind = args?.source === 'page' ? 'page' : figureKindOf(of);
  const params = resolvedParams(definition, args, of);
  const tree = history?.active ?? null;
  /** @type {FigureRecipe} */
  const recipe = {
    tool: definition.type, params, of, kind,
    title: typeof json?.title === 'string' ? json.title : kind === 'page' ? 'Figure page' : of.label ?? of.view ?? null,
    size: Number.isInteger(json?.width) && Number.isInteger(json?.height) ? { width: json.width, height: json.height } : null,
    step: shownStep(tree), history: tree?.id ?? null, state: null, at: now,
  };
  if (tree !== null && before !== null) {
    const after = history.shownHashes();
    // The state moved while it was drawn: what it shows is no state the history names.
    if (FIGURE_KINDS[kind].domains.every(domain => before[domain] === after[domain])) {
      recipe.state = await figureStateNow(history, kind, params);
    }
  }
  conversation.figures.push({ id, recipe });
  const image = result.content.find(item => item.type === 'image');
  store?.put(conversation.id, id, new Blob([bytesOfBase64(image.data)], { type: image.mimeType }));
  return { id, note: figureNote(id) };
}

/**
 * The colour a figure's picture stands on: the plots' background in the
 * page's theme (pictures are drawn in the page's theme, and a plot's paper is
 * transparent over it). A picture is flattened onto it where it is carried
 * as an image with no transparency (`figure-image.js`).
 */
export function figureBackground() {
  return getPlotTheme().plotBg;
}

/**
 * A figure's picture drawn again by the read that drew it (its recipe's
 * tool and parameters, as the person's own read: the one drawing path), at
 * `size` or as it was asked, as a PNG Blob. A recipe that names no picture
 * read is refused before anything is dispatched (`requireFigureRecipe`).
 *
 * @param {{dispatch: Function}} actions
 * @param {FigureRecipe} recipe
 * @param {{width: number, height: number}|null} [size]
 * @returns {Promise<Blob>}
 */
export async function drawFigure(actions, recipe, size = null) {
  requireFigureRecipe(recipe);
  const params = size === null ? recipe.params : { ...recipe.params, width: size.width, height: size.height };
  const { outcome } = await actions.dispatch(recipe.tool, params);
  return new Blob([bytesOfBase64(outcome.png)], { type: 'image/png' });
}

/**
 * Where a figure stands when that needs no comparison of states, or null
 * when its state is to be compared (`figureStanding`, which says the words).
 * @param {object|null} history
 * @param {FigureRecipe} recipe
 * @returns {'gone'|'elsewhere'|'loading'|'unsettled'|null}
 */
export function standingUncompared(history, recipe) {
  if (recipe.state === null || recipe.step === null) return 'unsettled';
  const tree = history?.active ?? null;
  if (tree === null || tree.id !== recipe.history) return 'elsewhere';
  if (!tree.steps.has(recipe.step.id)) return 'gone';
  return history.loading === true ? 'loading' : null;
}

/**
 * Where a figure stands against the history shown now: `live` (every
 * domain it depends on as when it was drawn: drawing it again draws the
 * same), `changed` (one differs: its step can be shown), `gone` (its step is
 * no longer in the history), `elsewhere` (another dataset or history is
 * shown), `loading` (a load shows its history and still puts back its head,
 * `history.loading`: what is shown is on its way, so nothing is compared
 * yet), `unsettled` (drawn while the state moved, or with no history: no
 * state to compare).
 * @param {object|null} history - the dataset's history shown (`history/current.js`), or null
 * @param {FigureRecipe} recipe
 * @returns {Promise<'live'|'changed'|'gone'|'elsewhere'|'loading'|'unsettled'>}
 */
export async function figureStanding(history, recipe) {
  return standingUncompared(history, recipe)
    ?? (sameFigureState(await figureStateNow(history, recipe.kind, recipe.params), recipe.state) ? 'live' : 'changed');
}

/**
 * The images of this page's figures, in memory, by conversation and id.
 * @param {{
 *   setBytes?: (bytes: number) => void,
 *   url?: {createObjectURL: (blob: Blob) => string, revokeObjectURL: (url: string) => void},
 *   received?: (conversation: string, figure: string) => {blob: Blob, url: string}|null,
 * }} [options] - `received`: a picture a session file brought (`session-figures.js`), shown where this page holds none
 */
export function createFigureStore({
  setBytes = bytes => setWorkingSet(FIGURE_MEMORY_PART, bytes), url = URL, received = receivedFigure,
} = {}) {
  /** conversation id → (figure id → {blob, url, background}) */
  const held = new Map();
  let bytes = 0;
  function drop(entry) {
    url.revokeObjectURL(entry.url);
    bytes -= entry.blob.size;
  }
  function release(conversationId) {
    const figures = held.get(conversationId);
    if (figures === undefined) return;
    held.delete(conversationId);
    for (const entry of figures.values()) drop(entry);
    setBytes(bytes);
  }
  return Object.freeze({
    /**
     * Keep a figure's image (replacing the one kept), with the colour it
     * stands on (`figureBackground` when it was drawn): its object URL.
     * @param {string} conversationId
     * @param {string} id
     * @param {Blob} blob
     * @param {string} [background]
     */
    put(conversationId, id, blob, background = figureBackground()) {
      let figures = held.get(conversationId);
      if (figures === undefined) held.set(conversationId, (figures = new Map()));
      const kept = figures.get(id);
      if (kept !== undefined) drop(kept);
      const entry = { blob, url: url.createObjectURL(blob), background };
      figures.set(id, entry);
      bytes += blob.size;
      setBytes(bytes);
      return entry.url;
    },
    /**
     * A figure's image kept here, `{blob, url, background}`, else the one a
     * session file brought (opaque already: `background` null), or null.
     * @returns {{blob: Blob, url: string, background: string|null}|null}
     */
    get(conversationId, id) {
      const own = held.get(conversationId)?.get(id);
      if (own !== undefined) return own;
      const brought = received(conversationId, id);
      return brought === null ? null : { ...brought, background: null };
    },
    /** Let go of a conversation's images. */
    release,
    /** Let go of every image. */
    clear() {
      for (const conversationId of [...held.keys()]) release(conversationId);
    },
  });
}
