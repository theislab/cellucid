/**
 * Progressive analysis: a run that answers first on a uniform random sample
 * of the open cells, then on all of them.
 *
 * The sample is the first `m` cells of the open cells' priority order
 * (`data/cell-priority.js`) — the cells the coarsest levels of detail draw,
 * and the cells a smaller subsample with the same seed would open. The first
 * pass runs the analysis unchanged on each group's cells among them; the
 * second pass is the very same run on every open cell, so the final result is
 * exactly what a single run gives, bit for bit, and replaces the first in
 * place. Each result says how many cells it used.
 *
 * The first pass is taken only when it pays, judged from what runs of the
 * same analysis measured on this device (`AnalysisCostModel`): a run costs a
 * part that does not depend on the cells (reading genes, starting workers)
 * plus a part per cell. A pass's reads of whole genes are timed apart from
 * what it computes (its job's `readingMs`, the time its gene streams had such
 * a read under way): a first pass on a sample reads every such gene whole
 * again, so from the first measured run they count as the part that does not
 * shrink. With nothing measured yet an analysis runs once: a first
 * pass whose cost is unknown could double the part that does not shrink with
 * the cells (every gene read twice).
 *
 * @module shared/progressive-cells
 */

import { formatCount, formatCountOf, formatShare } from '../../../utils/format-units.js';
import { getDataSourceManager } from '../../../data/data-source-manager.js';
import { webStorage } from '../../../utils/web-storage.js';

/**
 * How soon a first answer should come: the response time below which a
 * person's flow of thought is kept (about one second; Card, Robertson and
 * Mackinlay 1991; Nielsen 1993). It sizes the first pass; it limits nothing:
 * every run still ends on all open cells.
 */
export const FIRST_ANSWER_TARGET_MS = 1000;

const STORAGE_KEY = 'cellucid:analysis-cost:v4';

/**
 * The measured cost of each analysis kind on this device: `fixedMs + perCellMs × cells`,
 * fitted from its last two passes of different sizes over the same work (one
 * pass: its reads paid once, the rest of its time per cell). The work is the genes a run reads
 * (`units`): a cost is known only for the genes it was measured with. Per gene
 * the time of a run falls the more genes it reads (a run's start, its workers
 * and its first reads are paid once), so the time a run of 6 genes took says
 * nothing of a run of 3,691: scaled per gene, it would claim hours for a
 * marker run that takes a second (measured: 37_decisions_analysis.md). A
 * kind is an analysis, what its options have it compute and the source it
 * reads (`analysisCostKind`): a test between cells spends its time computing
 * and one between samples reading, and a local file and a link cost
 * differently. Kept in memory and, as a convenience across
 * visits, in this browser's storage (never required).
 */
export class AnalysisCostModel {
  constructor({ storage = defaultStorage() } = {}) {
    this._storage = storage;
    /** kind → passes `{cells, units, ms, readMs}`, the last two of each `units`. */
    this._passes = new Map();
    try {
      const saved = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
      if (saved !== null && typeof saved === 'object') {
        for (const [kind, passes] of Object.entries(saved)) {
          if (Array.isArray(passes)) {
            this._passes.set(kind, passes.filter(pass => Number.isFinite(pass?.cells) && pass.cells > 0
              && Number.isFinite(pass?.units) && pass.units > 0 && Number.isFinite(pass?.ms) && pass.ms >= 0
              && Number.isFinite(pass?.readMs) && pass.readMs >= 0 && pass.readMs <= pass.ms));
          }
        }
      }
    } catch {
      // Storage unavailable or unreadable: measure afresh.
    }
  }

  /**
   * Record a pass of `kind` over `cells` cells and `units` of work (genes)
   * that took `ms`, `readMs` of them with a read of whole genes under way.
   */
  record(kind, cells, ms, units = 1, readMs = 0) {
    if (!(cells > 0) || !(ms >= 0) || !(units > 0) || !(readMs >= 0)) return;
    const all = this._passes.get(kind) ?? [];
    const same = all.filter(pass => pass.units === units && pass.cells !== cells);
    // Reads overlap what the pass computes, never outlast it.
    same.push({ cells, units, ms, readMs: Math.min(readMs, ms) });
    this._passes.set(kind, [...all.filter(pass => pass.units !== units), ...same.slice(-2)]);
    try {
      this._storage?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(this._passes)));
    } catch {
      // Storage full or blocked: the model lives on in memory.
    }
  }

  /** `{fixedMs, perCellMs}` of `kind` for `units` of work, or null before any pass over that work. */
  cost(kind, units = 1) {
    const passes = (this._passes.get(kind) ?? []).filter(pass => pass.units === units);
    if (passes.length === 0) return null;
    if (passes.length === 1) {
      const [{ cells, ms, readMs }] = passes;
      return { fixedMs: readMs, perCellMs: (ms - readMs) / cells };
    }
    const [a, b] = passes;
    const perCellMs = Math.max(0, (b.ms - a.ms) / (b.cells - a.cells));
    return { fixedMs: Math.max(0, a.ms - perCellMs * a.cells), perCellMs };
  }

  /**
   * The cells the passes over `units` of work were measured on (the largest),
   * or null before any: a cost fitted from one pass is all per cell, so it says
   * how a smaller run scales (a first pass) but not a larger one.
   */
  measuredCells(kind, units = 1) {
    const cells = (this._passes.get(kind) ?? []).filter(pass => pass.units === units).map(pass => pass.cells);
    return cells.length === 0 ? null : Math.max(...cells);
  }

  /** How many passes over `units` of work were measured (0, 1 or 2). */
  passCount(kind, units = 1) {
    return (this._passes.get(kind) ?? []).filter(pass => pass.units === units).length;
  }
}

function defaultStorage() {
  return webStorage('localStorage');
}

/**
 * What a run's cost is kept under: its analysis, what it computes and the
 * open dataset's source (a local file, a link, a served dataset...), where
 * its genes are read from. A run foretells only one that does the same.
 *
 * @param {string} analysis
 * @param {string} [computes] - What this run computes, where the analysis's options choose it
 * @returns {string}
 */
export function analysisCostKind(analysis, computes = '') {
  const kind = computes === '' ? analysis : `${analysis}: ${computes}`;
  let source = null;
  try {
    source = getDataSourceManager().getCurrentSourceType?.() ?? null;
  } catch {
    source = null;
  }
  return source === null ? kind : `${kind} · ${source}`;
}

let sharedModel = null;

/** The cost model every analysis of this page shares. */
export function getAnalysisCostModel() {
  sharedModel ??= new AnalysisCostModel();
  return sharedModel;
}

/**
 * The size of a first pass over `n` open cells, or null when a single run is
 * as good: when nothing is measured yet, when the whole run is predicted
 * within `FIRST_ANSWER_TARGET_MS`, or when a first pass would not answer at
 * least twice as soon as the whole run (its time is mostly the part that does
 * not depend on the cells). A first pass takes the cells that fit in the
 * target, and never fewer than `ceil(sqrt(n))`.
 *
 * @param {{fixedMs: number, perCellMs: number}|null} cost
 * @param {number} n - Open cells
 * @returns {number|null}
 */
export function firstPassSize(cost, n) {
  if (!(Number.isSafeInteger(n) && n > 1)) return null;
  const floor = Math.ceil(Math.sqrt(n));
  if (floor >= n) return null;
  if (cost === null) return null;
  const predict = cells => cost.fixedMs + cost.perCellMs * cells;
  if (predict(n) <= FIRST_ANSWER_TARGET_MS) return null;
  const withinTarget = cost.perCellMs > 0 ? Math.floor((FIRST_ANSWER_TARGET_MS - cost.fixedMs) / cost.perCellMs) : n;
  const m = Math.min(n - 1, Math.max(floor, withinTarget));
  return predict(m) * 2 <= predict(n) ? m : null;
}

/**
 * The cells of a first pass: the first `m` of `n` open cells in priority
 * order, taken of a list of cells or of a scope.
 *
 * @param {{cellSample: (m: number) => {has: (cell: number) => boolean, filter: (cells: ArrayLike<number>) => Uint32Array}}} dataLayer
 * @param {number} n
 * @param {number} m
 */
export function createCellSample(dataLayer, n, m) {
  const prefix = dataLayer.cellSample(m);
  return Object.freeze({
    n,
    m,
    /** What is the same of two samples of the same cells (`DataLayer.cellSample`). */
    prefix,
    /** The sample's cells of an ascending cell list. */
    cells: cells => prefix.filter(cells),
    /**
     * A one-byte-a-cell scope (null: every cell) narrowed to the sample,
     * one byte a cell as every consumer's computation takes it (the counts
     * and groups of composition, dot plot and the genes panel are indexed by
     * cell, as the full run's scope is). Cells open in priority order: the
     * sample is the first `m`, and only they are looked at.
     */
    mask(scope) {
      const out = new Uint8Array(n);
      if (prefix.priority.seed === null) {
        if (scope === null) out.fill(1, 0, m);
        else for (let cell = 0; cell < m; cell++) out[cell] = scope[cell] !== 0 ? 1 : 0;
        return out;
      }
      for (let cell = 0; cell < n; cell++) {
        if ((scope === null || scope[cell] !== 0) && prefix.has(cell)) out[cell] = 1;
      }
      return out;
    },
  });
}

/**
 * What a result says about the cells it used: a first pass's sample, or
 * every cell, as the result line says it (`text`: a few words of a known
 * length, which fit the narrowest panel) and its detail (the sentence with
 * the share and the counts, behind the line's (i)). When genes are read for a
 * sample of the open cells (`genes`, `shared/gene-sample-cells.js`
 * `geneSampleUse`), that is said by the gene sample's words
 * (`open-cell-choice.js` `describeGeneSampleUse`), not here: a result on every cell genes are read
 * for says nothing more (null), and a first pass refines on the cells genes
 * are read for.
 *
 * @param {{m: number, n: number}|null} sample - The first pass's sample; null for all cells
 * @param {number} n - Open cells
 * @param {'refining'|'stopped'|null} state
 * @param {{cells: number, of: number}|null} [genes]
 *   The gene sample the result read genes for; null when it read every open
 *   cell's genes, or none
 * @returns {{text: string, detail: string}|null}
 */
export function describeCellsUsed(sample, n, state = null, genes = null) {
  const geneSample = genes ?? null;
  if (sample === null) {
    return geneSample === null ? { text: 'Every open cell', detail: `Computed on all cells of its groups (${formatCountOf(n, 'open cell')}).` } : null;
  }
  const share = formatShare(sample.m, n);
  const lead = `First pass: each group's cells in a uniform sample of ${share} of the open cells (about ${formatCount(sample.m)} of ${formatCount(n)})`;
  const every = geneSample === null ? 'every cell' : 'the cells genes are read for';
  if (state === 'refining') return { text: `First pass: ${share} · refining…`, detail: `${lead}; refining on ${every}.` };
  if (state === 'stopped') return { text: `First pass: ${share} · stopped`, detail: `${lead}. Stopped before ${every}; run again for all of them.` };
  return { text: `First pass: ${share}`, detail: `${lead}.` };
}

/**
 * Run an analysis progressively: when a first pass pays (`firstPassSize`),
 * `pass(sample)` on the first pass's cells, `onFirstPass(result, sample)`
 * draws it; then `pass(null)` on every open cell, whose result is returned.
 * Both passes are timed into the cost model under `kind`, each with the time
 * it had a read of whole genes under way (what `job.readingMs` grew by).
 *
 * `answersOnSample` false: a sample of the cells is another question, not a
 * rougher answer (sums per donor: another set of donors), so there is one
 * pass, on every open cell, whatever it costs.
 *
 * A first pass that throws (a sample a group has too few cells in) is
 * skipped, unless the run was canceled or superseded. `progress.shown` is
 * the sample of the first pass on screen, if any, for a caller whose final
 * pass is canceled or fails to say what is shown.
 *
 * `known()`, when given, answers with the result on every open cell when it
 * is had without a run (a result an identical run left in a cache), else
 * null: that result is returned at once, with no first pass, which would
 * read genes again for nothing, and no time recorded, which would teach the
 * cost model that a run costs nothing.
 *
 * @template T
 * @param {{
 *   kind: string,
 *   units?: number,
 *   answersOnSample?: boolean,
 *   dataLayer: object,
 *   job?: {step?: Function, signal?: AbortSignal, readingMs?: number}|null,
 *   isCurrent: () => boolean,
 *   pass: (sample: ReturnType<typeof createCellSample>|null) => Promise<T|null>,
 *   onFirstPass: (result: T, sample: ReturnType<typeof createCellSample>) => Promise<boolean|void>,
 *   known?: (() => Promise<T|null>|T|null)|null,
 *   progress?: {shown: object|null},
 *   model?: AnalysisCostModel,
 * }} run
 * @returns {Promise<T|null>} The result on every open cell; null when superseded
 */
export async function runProgressively({ kind, units = 1, answersOnSample = true, dataLayer, job = null, isCurrent, pass, onFirstPass, known = null, progress = { shown: null }, model = getAnalysisCostModel() }) {
  const kept = known === null || !isCurrent() ? null : await known();
  if (!isCurrent()) return null;
  if (kept !== null) return kept;
  const n = dataLayer.state?.pointCount ?? 0;
  const m = answersOnSample ? firstPassSize(model.cost(kind, units), n) : null;
  const reading = () => job?.readingMs ?? 0;
  if (m !== null && isCurrent()) {
    const sample = createCellSample(dataLayer, n, m);
    job?.step?.(`First pass on about ${formatCount(m)} of ${formatCountOf(n, 'cell')}`);
    const started = performance.now();
    const readBefore = reading();
    let first;
    try {
      first = await pass(sample);
    } catch (error) {
      if (job?.signal?.aborted === true || !isCurrent()) throw error;
      first = undefined;
    }
    if (first === null || !isCurrent()) return null;
    if (first !== undefined) {
      model.record(kind, m, performance.now() - started, units, reading() - readBefore);
      const drawn = await onFirstPass(first, sample);
      if (!isCurrent()) return null;
      if (drawn !== false) progress.shown = sample;
    }
    job?.step?.(`Refining on all ${formatCountOf(n, 'cell')}`);
  }
  const started = performance.now();
  const readBefore = reading();
  const result = isCurrent() ? await pass(null) : null;
  if (result === null || !isCurrent()) return null;
  model.record(kind, n, performance.now() - started, units, reading() - readBefore);
  return result;
}
