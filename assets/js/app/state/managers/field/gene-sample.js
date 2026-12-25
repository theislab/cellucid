/**
 * @fileoverview DataState: the gene sample -- the open cells a gene is read
 * for (`data/anndata/subsample-plan.js`, `genes`).
 *
 * A large atlas stored cell by cell opens every cell the device holds on the
 * map, and a gene is read for the first `cells` open cells in priority order
 * (a sample of them, sized to the gene-time target); on the others a gene
 * has no value (NaN: drawn neutral beneath the expressing cells, never a
 * zero). This mixin keeps the sample of the matrix genes are read from (the
 * mapped expression matrix) current for the page: `getGeneSample()`, read
 * synchronously by what draws or states a gene, refreshed when the var
 * loader changes and when the sample grows; `'gene-sample:changed'` is
 * emitted with it.
 *
 * Reading genes for more cells (`readGenesForMoreCells`: Genes read for, in
 * Session › Open data, `ui/modules/gene-read-control.js`) grows it in steps (each a segment of the gene index,
 * `prefix-column-index.js`): after each, every gene a view holds gets its values
 * on the cells added (read from the index just built: their own values
 * only), the gene shown is drawn again, and analyses read on the larger
 * sample.
 *
 * How far a gene was read belongs to its values (`data/column-forms.js`
 * `cellsReadOf`), kept, copied and drawn with them: what states or judges one
 * gene asks for its own (`geneSampleOfField`), and one kept from before a
 * growth is read on when it is taken (`completeGene`). What is made from a
 * gene's values follows them to the cells read (`open-cells.js` `takeInGeneValues`): a
 * category cut from it, a highlight of its range.
 *
 * The sample is sized before any gene is read, by a price over the link as
 * measured by then; the first gene then measures it. What is left of the
 * gene time after the first gene reads genes for more cells the same way
 * (`topUpGeneSample`): the gene is drawn on as many cells as the link
 * delivers in the gene time, whatever the price guessed.
 *
 * `'gene-values:changed'` says that genes already read were read again
 * (`readGenesAgain`): the same cells, other values.
 *
 * Mixed into DataState via `state/managers/field-manager.js`.
 *
 * @module state/managers/field/gene-sample
 */

import { isContinuousValues } from '../../../../data/continuous-values.js';
import { cellsReadOf, columnFormOf, filledForm, noteCellsRead, noteColumnForm } from '../../../../data/column-forms.js';
import { awaitWithSignal, cancel, isCancellation } from '../../../../utils/abort.js';
import { ContractError } from '../../../../utils/errors.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { promiseWithResolvers } from '../../../../utils/promise-resolvers.js';
import { datasetFieldIndex, fieldIdentity, isModalityFeature, isReadFromFile, sourceKeyOf } from '../../../utils/field-identity.js';
import { genesRead } from './genes-read.js';
import { compactedColumn, releaseInactiveGenes } from './residency.js';

/**
 * How many cells a read takes within `ms`, from the reads measured
 * (`{cells, ms}`, in order; `topUpGeneSample`): from the last two of
 * different sizes, a fixed time and a time a cell (the fixed part kept
 * within what either took); from one, a read at least as large at its rate
 * (a larger read spreads the fixed time thinner: it takes no longer),
 * none when `ms` is shorter than it took.
 *
 * @param {{cells: number, ms: number}[]} reads
 * @param {number} ms
 * @returns {number}
 */
function cellsWithin(reads, ms) {
  const last = reads.at(-1);
  const before = reads.length > 1 ? reads.at(-2) : null;
  if (before !== null && before.cells !== last.cells) {
    const msPerCell = (last.ms - before.ms) / (last.cells - before.cells);
    if (msPerCell > 0) {
      const fixedMs = Math.min(Math.max(0, last.ms - msPerCell * last.cells), before.ms, last.ms);
      return Math.max(0, Math.floor((ms - fixedMs) / msPerCell));
    }
  }
  return ms >= last.ms ? Math.floor(last.cells * ms / last.ms) : 0;
}

/** The gene sample of a loader, or null: `{cells, of, fit}` (`fit` null once grown or restored). */
function requireSample(sample) {
  if (sample === null || sample === undefined) return null;
  if (!Number.isSafeInteger(sample.cells) || !Number.isSafeInteger(sample.of) || sample.cells < 0 || sample.cells >= sample.of) {
    throw new TypeError('A gene sample is {cells, of}, fewer cells than open.');
  }
  return Object.freeze({ cells: sample.cells, of: sample.of, fit: sample.fit ?? null });
}

export class FieldGeneSampleMethods {
  /**
   * The open cells a gene of the mapped expression matrix is read for:
   * `{cells, of, fit}` (open cells `[0, cells)`), or null when a gene is read
   * for every open cell.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {Readonly<{cells: number, of: number, fit: Object|null}>|null}
   */
  getGeneSample() {
    // The matrix's own answer (`noteGeneSample`), while it was given for the
    // var loader and the open cells of now.
    const noted = this._geneSampleNoted ?? null;
    const sample = this._geneSample ?? null;
    if (noted !== null && noted.loader === (this.varFieldLoader ?? null) && noted.of === this.pointCount && (sample === null || sample.of === this.pointCount)) {
      return sample;
    }
    // Asked again, not answered yet (a new loader, the open cells changed in
    // place: an opening, a progressive step, Apply): the opening's sample,
    // known to the loader at once, stands for it -- never "every cell", which
    // a matrix read after its map does not have (its genes not read for any
    // cell yet: a gene picked then would be refused as having no value).
    return this._openingGeneSample();
  }

  /**
   * The open cells the values of `field`, a gene, were read for, as
   * `getGeneSample` says it of all: what its legend names, its colors and
   * its filter go by. Null: every open cell. A feature of another modality,
   * or a copy of one, has its own matrix's, which only its values say.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {Object|null|undefined} field
   * @returns {Readonly<{cells: number, of: number, fit: Object|null}>|null}
   */
  geneSampleOfField(field) {
    const sample = this.featureOf(field) === null ? this.getGeneSample() : null;
    const read = field?.values?.length === this.pointCount ? cellsReadOf(field.values) : null;
    if (read === null || read === sample?.cells) return sample;
    return read >= this.pointCount ? null : requireSample({ cells: read, of: this.pointCount });
  }

  /**
   * A gene taken from what is kept is what is asked for now: one read for
   * fewer cells than genes are read for since, gets the others, from the
   * index that holds them. A feature of another modality keeps the cells its
   * own matrix was read for.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {Object} field - A gene whose values are in
   * @param {AbortSignal|null} [signal]
   */
  async completeGene(field, signal = null) {
    if (this.featureOf(field) !== null) return null;
    const read = cellsReadOf(field.values);
    const cells = this.getGeneSample()?.cells ?? this.pointCount;
    if (read !== null && read < cells) await this._fillGeneRows(read, cells, signal);
  }

  /**
   * The gene sample of the opening the var loader reads (`loader.geneSample`,
   * the reader's `cellSubset.genes`, current as soon as the open cells are)
   * when it is of the cells open now, else null.
   * @this {import('../../core/data-state.js').DataState}
   * @private
   */
  _openingGeneSample() {
    const sample = this.varFieldLoader?.geneSample?.() ?? null;
    if (sample === null || sample.of !== this.pointCount) return null;
    const opening = this._openingSample ?? null;
    if (opening !== null && opening.cells === sample.cells && opening.of === sample.of && opening.fit === (sample.fit ?? null)) return opening;
    this._openingSample = requireSample(sample);
    return this._openingSample;
  }

  /**
   * Ask the source for the gene sample of the mapped expression matrix
   * again (a var loader was set, the gene list was read, genes were read for
   * more cells), and say when it changed (`'gene-sample:changed'`). A gene
   * loaded says its own as it arrives (`noteGeneSample`).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {Promise<Object|null>}
   */
  async refreshGeneSample() {
    const loader = this.varFieldLoader ?? null;
    const descriptor = this._varFieldDescriptors?.[0] ?? null;
    if (loader === null || typeof loader.geneSampleOf !== 'function') {
      return this.noteGeneSample(null);
    }
    if (descriptor === null) {
      // The gene list not read yet: nothing to ask the matrix about, and
      // nothing it has answered stands for these cells. The opening's
      // sample stands meanwhile (`getGeneSample`), never "every cell"; the
      // list's own refresh asks (`initVarData`).
      this._geneSampleNoted = null;
      return this.getGeneSample();
    }
    let of;
    try {
      of = await loader.geneSampleOf(descriptor);
    } catch (error) {
      // A dataset not bound yet, or closed or replaced meanwhile: the
      // first gene loaded says its sample (`noteGeneSample`). A read stopped
      // (the page left) is no failure.
      if (!isCancellation(error)) console.warn('[DataState] The gene sample could not be read:', error);
      return this.getGeneSample();
    }
    if (this.varFieldLoader !== loader) return this.getGeneSample();
    return this.noteGeneSample(of);
  }

  /**
   * The gene sample of the mapped expression matrix is `of` (`{cells, of}`,
   * or null: every open cell's genes are read), as a gene's read said it or
   * the source answered (`refreshGeneSample`); said when it changed.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{cells: number, of: number}|null} of
   * @returns {Readonly<{cells: number, of: number, fit: Object|null}>|null}
   */
  noteGeneSample(of) {
    // Genes being read for more cells: the source has read further than the
    // genes held are filled. The sample is what they all hold, until then.
    const growth = this._geneSampleGrowth ?? null;
    if (growth !== null && growth.loader === (this.varFieldLoader ?? null) && growth.cells < Math.min(this.pointCount, of?.cells ?? this.pointCount)) {
      of = { cells: growth.cells, of: this.pointCount };
    }
    // A sample grown to fill its gene time (`topUpGeneSample`) is still the
    // one the gene time sized: its fit stands (the reader's is a person's
    // count once grown).
    const toppedUp = this._toppedUp();
    const fitOf = sample => this.varFieldLoader?.geneSample?.()?.fit ?? (toppedUp !== null && toppedUp.of === sample.of ? toppedUp.fit : null);
    const sample = of === null || of === undefined ? null : requireSample({ ...of, fit: fitOf(of) });
    const before = this._geneSample ?? null;
    // Whose answer it is: the var loader's, for the cells open now.
    this._geneSampleNoted = { loader: this.varFieldLoader ?? null, of: this.pointCount };
    if (before?.cells === sample?.cells && before?.of === sample?.of && before?.fit === sample?.fit) {
      this._geneSample = before;
      return before;
    }
    this._geneSample = sample;
    this.emit?.('gene-sample:changed', { sample });
    return sample;
  }

  /**
   * What reading genes for the first `target` open cells costs beyond the
   * gene sample (`AnnDataReader.geneSampleCost`): bytes, time, the index's
   * memory; null when there is no sample. With normalized values whose
   * cells' totals are summed over the matrix, the totals of the cells added
   * are part of it (`totals`, added into `bytes` and `ms`:
   * `expression-values.js` `shownCellTotalsCost`), so what a person is shown,
   * what an agent is asked about and what the gene time spends all count
   * them.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} [target] - Open cells; every one by default
   * @param {{geneTime?: {ms: number, spentBytes: number, spentRequests?: number}|null}} [options] -
   *   The top-up's (`topUpGeneSample`): the cells lowered to those a share's
   *   sample reads within every cell's bytes in its gene time (`ceiling`)
   */
  async geneSampleCost(target = this.pointCount, options = {}) {
    const loader = this.varFieldLoader ?? null;
    const descriptor = this._geneSampleDriver();
    if (this.getGeneSample() === null || loader === null || descriptor === null || typeof loader.geneSampleCost !== 'function') return null;
    const cost = await loader.geneSampleCost(descriptor, target, options);
    const totals = cost === null ? null : (await this.shownCellTotalsCost?.({ readTo: Math.min(this.pointCount, target) })) ?? null;
    if (totals === null) return cost;
    return {
      ...cost,
      bytes: cost.bytes == null ? null : cost.bytes + (totals.bytes ?? 0),
      ms: cost.ms == null ? null : cost.ms + (totals.ms ?? 0),
      totals: { ms: totals.ms, bytes: totals.bytes, what: totals.what },
    };
  }

  /**
   * Read genes for the first `target` open cells (Genes read for), in
   * steps: after each, every loaded gene's values on the cells added are
   * read (from the index just built) and the gene shown is drawn again
   * (`onStep(sample, cells)` then). What is read stays when `signal` stops
   * the rest. `heavy`: an action's `ctx.heavy`, asked before the cells'
   * totals of normalized values are summed for the cells to read.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} [target]
   * @param {{signal?: AbortSignal|null, onStep?: ((sample: Object|null, cells: number) => void)|null,
   *   topUp?: boolean, heavy?: ((estimate: Object) => Promise<void>)|null}} [options]
   * @returns {Promise<Object|null>} The gene sample now (null: every open cell)
   */
  async readGenesForMoreCells(target = this.pointCount, { signal = null, onStep = null, topUp = false, heavy = null } = {}) {
    const loader = this.varFieldLoader ?? null;
    const descriptor = this._geneSampleDriver();
    // A person's growth takes over from one filling the gene time
    // (`topUpGeneSample`): it stops, keeping what it read.
    const running = this._geneSampleGrowth ?? null;
    if (!topUp) this._endTopUp();
    if (running !== null && running.topUp && !topUp) {
      cancel(running.controller, 'superseded', 'Genes are read for the cells you asked for instead.');
      await running.settled;
    }
    const start = this.getGeneSample();
    if (start === null || loader === null || descriptor === null) return start;
    if (this._geneSampleGrowth != null) throw new Error('Genes are being read for more cells already.');
    // Normalized values: the cells' totals of every cell to read first, asked
    // for as heavy work by an action's `heavy` (`prepareCellTotals`); each
    // step then finds them kept.
    if (heavy !== null) await this.prepareCellTotals?.({ readTo: Math.min(this.pointCount, target), signal, heavy });
    // A count the person chose from here on: no longer the gene time's.
    if (!topUp) this._geneSampleTopUp = null;
    const generation = this._datasetGeneration ?? 0;
    // Stopped by `signal`, or by `stopReadingGenesForMoreCells`.
    const controller = new AbortController();
    const stop = signal === null ? controller.signal : AbortSignal.any([signal, controller.signal]);
    const { promise: settled, resolve: settle } = promiseWithResolvers();
    const growth = { controller, loader, target: Math.min(this.pointCount, target), cells: start.cells, topUp, settled };
    this._geneSampleGrowth = growth;
    this.emit?.('gene-sample:changed', { sample: start, growth: { cells: growth.cells, target: growth.target } });
    signal = stop;
    let filled = start.cells;
    // Steps are filled in order, one after another.
    let filling = Promise.resolve();
    const fill = cells => {
      filling = filling.then(async () => {
        if ((this._datasetGeneration ?? 0) !== generation || cells <= filled) return;
        // Normalized values: the cells' totals of the cells added first, one
        // pass for every gene filled (`expression-values.js`).
        await this.prepareCellTotals?.({ readTo: cells, signal });
        await this.followGenesRead(filled, cells, signal);
        filled = cells;
        growth.cells = cells;
        // The sample said with the values filled, in the same turn (nothing
        // sees values past the sample it states), then asked of the source.
        this.noteGeneSample(cells >= this.pointCount ? null : { cells, of: this.pointCount });
        await this.refreshGeneSample();
        if (this._geneSampleGrowth === growth) this.emit?.('gene-sample:changed', { sample: this.getGeneSample(), growth: { cells, target: growth.target } });
        onStep?.(this.getGeneSample(), cells);
      });
      return filling;
    };
    try {
      await loader.growGeneSample(descriptor, target, { signal, topUp, onStep: (_sample, cells) => { void fill(cells); } });
    } finally {
      // What the reader read is the sample now, stopped or not: its values
      // filled too (not stopped by the growth's own signal).
      const now = loader.geneSample?.();
      signal = null;
      await fill(now === null || now === undefined ? this.pointCount : now.cells).catch(() => {});
      if (this._geneSampleGrowth === growth) this._geneSampleGrowth = null;
      this.emit?.('gene-sample:changed', { sample: this.getGeneSample(), growth: null });
      settle();
    }
    return this.getGeneSample();
  }

  /**
   * The first gene read for a sample the gene time sized
   * (`subsample-plan.js` `geneTimeFit`, `fit.limit` 'geneTime') took `ms`:
   * the sample's rows are read and indexed, and what is left of the target
   * (`fit.budgetMs`) reads genes for more cells, so the gene is drawn on as
   * many cells as the link really delivers in the gene time rather than as
   * many as were priced before it was measured. The price is made over the
   * link the reads measured so far: on a first visit to a host its early
   * reads are small and measure a fraction of its rate (measured:
   * 23_decisions_partial_reading.md), and a host's speed changes while it is
   * read. So the steps are
   * sized by what the reads took, never by a price: the time of a read is
   * the one fact that holds whatever the link model says.
   *
   * A read takes a fixed time (its dependent round trips: chunk index
   * levels, row pointers before entries) and a time a cell. Once two reads
   * of different sizes are measured, the next step is sized from both (the
   * two times on a line, the fixed part within what either took); after the
   * first alone, only a step at least as large as it is sized, from its
   * rate (its fixed time spread over as many cells or more: never longer
   * than the time left). The first gene's cells whose gene index was kept
   * in this browser (`fit.kept`) cost it nothing: only the cells it read
   * count. A later visit's first gene reads only those (coming back is
   * never slower than the first visit): its first step then reads the
   * cells the target priced over the link (`fit.growTo`; a quarter more
   * over a link with no price), and the steps after it are sized by what
   * that read took. No step reads more than the gene index can be kept for
   * (`geneSampleCost`, `index.fits`), and a share's sample transfers no
   * more bytes, nor makes more requests, over its gene time than every
   * cell's would (`ceiling`, the rule
   * its first gene was fitted by: a scattered share's steps each fetch
   * nearly every stored chunk again, so without it its top-up could read
   * more of the matrix than every cell's); it is read as Genes read for reads (`readGenesForMoreCells`:
   * every loaded gene fills in, the legend counts the cells, Stop keeps
   * what is read). It stops when the time left would add less than a
   * quarter of the cells read (a scheduling choice: such a step is mostly
   * its round trips and adds little the eye sees), when the person stops
   * it or asks for cells themselves (their growth takes over), or when the
   * dataset changes. Once per sample: a later gene reads the index.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} ms - How long the first gene took, from its read's start
   * @returns {Promise<void>|null} The steps, or null when there are none to make
   */
  topUpGeneSample(ms) {
    const sample = this.getGeneSample();
    const fit = sample?.fit ?? null;
    if (sample === null || fit?.limit !== 'geneTime' || !(fit.budgetMs > 0) || !(ms > 0) || ms >= fit.budgetMs) return null;
    if (this._geneSampleGrowth != null || this._toppedUp() !== null) return null;
    const generation = this._datasetGeneration ?? 0;
    // `yields`: genes asked for meanwhile (`yieldGeneSampleTopUp`), which
    // the steps wait for; `resume`: what lets them go on.
    const topUp = { of: sample.of, fit, generation, yields: 0, yielded: false, resume: null };
    this._geneSampleTopUp = topUp;
    const current = () => (this._datasetGeneration ?? 0) === generation && this._geneSampleTopUp === topUp;
    const steps = (async () => {
      let spent = ms;
      let cells = sample.cells;
      // Each read: how many cells it read, and in how long.
      const reads = [{ cells: sample.cells - Math.min(sample.cells, fit.kept?.cells ?? 0), ms }];
      // A later visit's first gene is read for the cells kept here alone
      // (`geneTimeFit`): it read none from the file and measured nothing.
      // The first step reads the cells the target priced over the link
      // (`fit.growTo`), or, over a link with no price, the least step a
      // top-up makes (a quarter of the cells); its reads then size the next,
      // as after a first gene that read cells.
      if (reads[0].cells === 0) reads.length = 0;
      // A later visit's cells whose gene index was kept count as read at
      // the rate the first read from the file measured on the others: the
      // gene time buys no more cells in all than it would have read from
      // the file (a revisit with a large kept sample tops up little or
      // nothing).
      const reachOf = () => ((fit.kept?.cells ?? 0) > 0 && reads.length > 0 ? cellsWithin(reads.slice(0, 1), fit.budgetMs) : Infinity);
      // What the sample has transferred, and asked for, in its gene time (as
      // priced: the first gene's, then each step's).
      let spentBytes = fit.bytes ?? 0;
      let spentRequests = fit.requests ?? 0;
      while (current()) {
        // A gene asked for goes first: the steps wait until it is read.
        if (topUp.yields > 0) {
          const resumed = promiseWithResolvers();
          topUp.resume = resumed.resolve;
          await resumed.promise;
          topUp.resume = null;
          if (!current()) return;
        }
        const left = fit.budgetMs - spent;
        const first = Math.max(fit.growTo ?? 0, cells + Math.ceil(cells / 4));
        let to = Math.min(sample.of, reachOf(), reads.length === 0 ? first : cells + cellsWithin(reads, left));
        if ((to - cells) * 4 < cells) return;
        const cost = await this.geneSampleCost(to, { geneTime: { ms: fit.budgetMs, spentBytes, spentRequests } });
        if (cost === null || !current()) return;
        to = Math.min(to, cost.target ?? to, cost.index?.fits ?? to);
        if ((to - cells) * 4 < cells) return;
        spentBytes += cost.bytes ?? 0;
        spentRequests += cost.requests ?? 0;
        const startedAt = performance.now();
        topUp.yielded = false;
        let now;
        try {
          now = await this.readGenesForMoreCells(to, { topUp: true });
        } catch (error) {
          // Stopped for a gene asked for: what it read is the sample now.
          if (!topUp.yielded || !isCancellation(error)) throw error;
          now = this.getGeneSample();
        }
        const stepMs = performance.now() - startedAt;
        if (now === null) return;
        if (now.cells < to) {
          // Stopped for a gene asked for: what it read stays, its time is
          // spent, and the steps go on once the gene is read.
          if (!topUp.yielded || !current()) return;
          spent += stepMs;
          cells = now.cells;
          continue;
        }
        spent += stepMs;
        reads.push({ cells: now.cells - cells, ms: stepMs });
        cells = now.cells;
      }
    })();
    return steps.catch(error => {
      if (!isCancellation(error)) console.warn('[DataState] Genes could not be read for more cells in the gene time:', error);
    });
  }

  /**
   * Read every gene again on the cells genes are read for: the dataset's
   * file answers otherwise now (parts of it that were missing are there,
   * `data/anndata/missing-parts.js`). The cells' totals of normalized values
   * are taken again first; the genes the views hold are read whole
   * (`_fillGeneRows`), and one kept as its sparse form alone is let go of,
   * now and once more at the end (one put away meanwhile), to be read when it
   * is next chosen. What is made by a rule on a gene's values follows them
   * (`open-cells.js` `takeInGeneValues`); of a gene that is not at hand, the
   * missing cells are known to have been taken as zero.
   * `'gene-values:changed'` is emitted as it starts, so nothing goes on with
   * the values before, and once the genes have theirs (`read`); an analysis
   * that starts meanwhile waits (`holdGeneSample`). Where they could not be
   * read, only the genes a view needs keep the values before, and whoever
   * asked says so (`missing-parts-notices.js`).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {Promise<void>}
   */
  async readGenesAgain() {
    const { promise: settled, resolve: settle } = promiseWithResolvers();
    this._genesReadAgain = settled;
    const generation = this._datasetGeneration ?? 0;
    try {
      const fields = this.varData?.fields ?? [];
      const followed = this._followedAt().map(index => {
        const kept = this._varFieldDataCache.get(fieldIdentity(fields[index]));
        return { index, before: fields[index].loaded === true ? fields[index].values : kept?.values ?? compactedColumn(kept) };
      });
      this.renewShownVarLoader?.();
      this.emit?.('gene-values:changed', { read: false });
      const cells = this.getGeneSample()?.cells ?? this.pointCount;
      await this.prepareCellTotals?.({ readTo: cells });
      releaseInactiveGenes(this, { formsOnly: true });
      const took = await this._fillGeneRows(0, cells, null, { again: true });
      await Promise.all(followed.map(({ index }) => (fields[index].loaded === true ? null : this.ensureVarFieldLoaded(index, { silent: true }))));
      if ((this._datasetGeneration ?? 0) !== generation) return;
      const replaced = new Map();
      for (const { index, before } of followed) {
        // Followed once: what a person changes by hand from then on stays.
        if (took.has(fields[index]) && took.get(fields[index]) === before) continue;
        const { loaded, values } = fields[index];
        if (loaded === true && isContinuousValues(values) && values !== before) replaced.set(before ?? values.slice().fill(0), values);
      }
      if (replaced.size > 0) this.takeInGeneValues(replaced);
      releaseInactiveGenes(this, { formsOnly: true });
    } catch (error) {
      releaseInactiveGenes(this);
      throw error;
    } finally {
      if (this._genesReadAgain === settled) this._genesReadAgain = null;
      this.emit?.('gene-values:changed', { read: true });
      settle();
    }
  }

  /**
   * Hold the gene sample still for an analysis about to read genes: a
   * growth filling the gene time (`topUpGeneSample`) stops, keeping what it
   * read, and makes no further step; this resolves once its last step is
   * filled and said (`'gene-sample:changed'`), so the analysis reads on the
   * sample that stays. A growth the person asked for (Genes read for)
   * goes on. A sample growing under a run is a new load to the data layer: a
   * differential expression started while the first gene's top-up reads on
   * fails ("invalidated by a dataset lifecycle change"). Genes being read
   * again (`readGenesAgain`) are waited for too. Null when neither
   * runs (nothing to wait for: the caller goes on in the same turn).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {Promise<void>|null}
   */
  holdGeneSample() {
    this._endTopUp();
    const again = this._genesReadAgain ?? null;
    const running = this._geneSampleGrowth ?? null;
    if (running === null || !running.topUp) return again;
    cancel(running.controller, 'superseded', 'An analysis reads genes on the cells read so far.');
    return again === null ? running.settled : Promise.all([again, running.settled]).then(() => {});
  }

  /**
   * Once genes are read for some open cell; null when they are (the caller
   * goes on in the same turn). A matrix read after its map
   * (`app/matrix-share-notices.js`) is read for no cell until it has
   * arrived: what computes on genes and is asked for before then waits here,
   * as a gene does in the reader (`awaitHeldGenes`), and computes on the
   * cells it holds, never on none. Rejects when the matrix cannot be read.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<void>|null}
   */
  whenGenesHeld(signal = null) {
    const loader = this.varFieldLoader ?? null;
    if (this.getGeneSample()?.cells !== 0 || typeof loader?.geneSampleOf !== 'function') return null;
    return (async () => {
      await this.whenGenesListed?.();
      const descriptor = this._varFieldDescriptors?.[0] ?? null;
      if (descriptor === null) return;
      await loader.geneSampleOf(descriptor, { held: true, signal });
      // The page was told of the genes before this answer and takes them in (`readGenesForMoreCells`): the sample
      // that stays is the one it ends with.
      const taken = this._geneSampleGrowth ?? null;
      if (taken !== null) await awaitWithSignal(taken.settled, signal);
    })();
  }

  /**
   * A gene is asked for (`loading.js`): one filling the gene time
   * (`topUpGeneSample`) never keeps it waiting behind its step. The step
   * under way stops at once, keeping what it read, and no other starts
   * until the returned function is called (the gene read, or failed); the
   * steps then go on within what is left of the gene time.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {() => void} What lets the steps go on
   */
  yieldGeneSampleTopUp() {
    const topUp = this._toppedUp();
    if (topUp === null) return () => {};
    topUp.yields++;
    const growth = this._geneSampleGrowth ?? null;
    if (growth !== null && growth.topUp) {
      topUp.yielded = true;
      cancel(growth.controller, 'superseded', 'A gene was asked for: genes for more cells wait for it.');
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--topUp.yields === 0) topUp.resume?.();
    };
  }

  /**
   * Genes being read for more cells now (`readGenesForMoreCells`): how many
   * are read so far and for how many, and whether the gene time is being
   * filled (`topUpGeneSample`), from which a person's own read takes over;
   * null when none is.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {{cells: number, target: number, topUp: boolean}|null}
   */
  getGeneSampleGrowth() {
    const growth = this._geneSampleGrowth ?? null;
    return growth === null ? null : { cells: growth.cells, target: growth.target, topUp: growth.topUp };
  }

  /**
   * Stop reading genes for more cells: what is read stays. One filling the gene time (`topUpGeneSample`) makes no
   * further step, also when it is stopped between two of them.
   * @this {import('../../core/data-state.js').DataState}
   */
  stopReadingGenesForMoreCells() {
    this._endTopUp();
    cancel(this._geneSampleGrowth?.controller, 'user', 'Reading genes for more cells was stopped.');
  }

  /**
   * The sample of this dataset grown to fill its gene time (`topUpGeneSample`), or null.
   * @this {import('../../core/data-state.js').DataState}
   * @private
   */
  _toppedUp() {
    const topUp = this._geneSampleTopUp ?? null;
    return topUp !== null && topUp.generation === (this._datasetGeneration ?? 0) ? topUp : null;
  }

  /**
   * No further step fills the gene time (`topUpGeneSample`): its loop sees it is no longer current. A step under way
   * is not stopped by this.
   * @this {import('../../core/data-state.js').DataState}
   * @private
   */
  _endTopUp() {
    const topUp = this._toppedUp();
    if (topUp !== null && topUp.held !== true) this._geneSampleTopUp = { ...topUp, held: true };
  }

  /**
   * The gene whose read builds each step of a growth: the gene shown, else
   * the first.
   * @this {import('../../core/data-state.js').DataState}
   * @private
   */
  _geneSampleDriver() {
    const descriptors = this._varFieldDescriptors ?? null;
    if (descriptors === null || descriptors.length === 0) return null;
    const active = this.activeFieldSource === 'var' ? this.activeVarFieldIndex : -1;
    return descriptors[active >= 0 ? active : 0] ?? descriptors[0];
  }

  /**
   * Every gene some view holds, whether it is shown there, filters or was
   * copied, gets its values on the open cells up to `to`, read now that the
   * gene sample holds them (they were NaN, not read), in new arrays; the
   * gene shown is drawn again. Each is read on from where it was read to
   * (`from` where nothing says it), and one that arrives meanwhile with
   * fewer is read on too. A gene kept but held by no view is read on when it
   * is taken (`completeGene`). `again`: each is read whole, the values it has
   * being no longer the file's (`readGenesAgain`).
   * @this {import('../../core/data-state.js').DataState}
   * @returns {Promise<Map<Object, Float32Array|Float64Array>>} The fields of the
   *   view shown that got new values, each with the first it had before: what
   *   is made of those genes followed them (`_takeGeneValues`)
   */
  async _fillGeneRows(from, to, signal = null, { again = false } = {}) {
    const loader = this.varFieldLoader ?? null;
    const took = new Map();
    if (loader === null || typeof loader.readRows !== 'function' || to <= from) return took;
    const generation = this._datasetGeneration ?? 0;
    const read = new Set();
    for (;;) {
      const behind = this._genesBehind(from, to, again).filter(({ values }) => !read.has(values));
      if (behind.length === 0) break;
      for (const { values } of behind) read.add(values);
      const filled = await Promise.all(behind.map(async ({ values, cells, to: reach, feature, descriptor }) => {
        const reading = feature === null ? { loader, descriptor } : await this.readingOfFeature(feature);
        return [values, await this.geneReadTo(reading.descriptor, values, cells, reach, { loader: reading.loader, signal })];
      }));
      if ((this._datasetGeneration ?? 0) !== generation) return took;
      for (const [, values] of filled) read.add(values);
      const replaced = new Map(filled);
      for (const field of this.varData?.fields ?? []) {
        if (field?.loaded === true && replaced.has(field.values) && !took.has(field)) took.set(field, field.values);
      }
      this._takeGeneValues(replaced);
    }
    this._genesFilled = { loader, of: this.pointCount, cells: to };
    return took;
  }

  /**
   * Genes are read for the open cells up to `to`, `from` before: every gene
   * held is filled (`_fillGeneRows`), and what is made by a rule on a gene's
   * values follows them (`open-cells.js` `takeInGeneValues`), its gene loaded
   * first where no view holds it.
   * @this {import('../../core/data-state.js').DataState}
   */
  async followGenesRead(from, to, signal = null) {
    if (to <= from) return;
    const fields = this.varData?.fields ?? [];
    const generation = this._datasetGeneration ?? 0;
    await Promise.all(this._followedAt().map(index => (fields[index].loaded === true ? null : this.ensureVarFieldLoaded(index, { silent: true, signal }))));
    await this._fillGeneRows(from, to, signal);
    if ((this._datasetGeneration ?? 0) !== generation) return;
    this.takeInCellsKnown?.();
  }

  /**
   * What is made by a rule on a gene's values, put back as it was when fewer
   * cells of the gene were read (an Undo, a Redo, a jump in the history, a
   * session), follows to the cells read now (`open-cells.js`
   * `takeInCellsKnown`). Its gene is loaded first where no view holds it; one
   * that cannot be read leaves what follows it as it was put back. While the
   * cells of another reading are given back what was made
   * (`cell-subset-carry.js`), that takes them in, by the cells' own order.
   * @this {import('../../core/data-state.js').DataState}
   * @returns {Promise<boolean>} Whether anything changed
   */
  async followCellsKnown() {
    if (this.cellsCarried === true) return false;
    const fields = this.varData?.fields ?? [];
    const generation = this._datasetGeneration ?? 0;
    const below = this.getGeneSample()?.cells ?? this.pointCount;
    if (this.followedGenes({ below }).size > 0) await this.whenGenesListed?.();
    const behind = this._followedAt({ below });
    await Promise.all(behind.map(index => (fields[index].loaded === true ? null : this.ensureVarFieldLoaded(index, { silent: true })
      .catch(error => console.warn(`[DataState] What was made of gene "${fields[index].key}" keeps the cells it was put back with:`, error)))));
    if ((this._datasetGeneration ?? 0) !== generation) return false;
    const { fields: columns, groups } = this.takeInCellsKnown();
    return columns > 0 || groups > 0;
  }

  /**
   * Where the genes something is made from by a rule on their values stand
   * (`followedGenes`; `below`: of what knows them for fewer cells).
   * @this {import('../../core/data-state.js').DataState}
   * @private
   * @returns {number[]}
   */
  _followedAt(which = {}) {
    const fields = this.varData?.fields ?? [];
    return [...this.followedGenes?.(which) ?? []]
      .map(gene => datasetFieldIndex(fields, gene))
      .filter(index => index >= 0);
  }

  /**
   * The genes the views hold whose values were read for fewer than `to` open
   * cells (`again`: all of them, as read for none), each array once, with the
   * descriptor that reads it, or the feature of another modality it is, which
   * its own matrix's loader reads. Such a feature was read for the cells its
   * values say, every one where they say none, and is read again for those.
   * @this {import('../../core/data-state.js').DataState}
   * @private
   */
  _genesBehind(from, to, again) {
    const behind = new Map();
    for (const view of [this, ...(this.viewContexts?.values() ?? [])]) {
      const fields = view?.varData?.fields ?? [];
      genesRead(view?.varData).forEach(({ field, index }) => {
        if (field?.loaded !== true || !isContinuousValues(field.values) || field.values.length !== this.pointCount || behind.has(field.values)) return;
        // A copy of a gene is read as its source.
        const at = isReadFromFile(field) ? index : datasetFieldIndex(fields, sourceKeyOf(field));
        const feature = isModalityFeature(fields[at]) ? fields[at] : null;
        const read = cellsReadOf(field.values) ?? (feature === null ? from : this.pointCount);
        const cells = again ? 0 : read;
        const reach = again && feature !== null ? read : to;
        if (cells >= reach) return;
        const descriptor = this._varFieldDescriptors?.[at] ?? null;
        if (feature !== null || descriptor !== null) behind.set(field.values, { values: field.values, cells, to: reach, feature, descriptor });
      });
    }
    return [...behind.values()];
  }

  /**
   * A gene's values, read for its first `cells` open cells, read on to `to`:
   * a new array, since a field's values are never written in place (their
   * scan is kept by array).
   * @this {import('../../core/data-state.js').DataState}
   */
  async geneReadTo(descriptor, values, cells, to, { loader = this.varFieldLoader, signal = null } = {}) {
    const rows = await loader.readRows(descriptor, [cells, to], { signal });
    if (rows.length !== to - cells) throw new ContractError('gene-rows', `${formatCountOf(to - cells, 'cell')} of a gene were asked for, and ${rows.length} came.`);
    const next = new values.constructor(values.length);
    next.set(values);
    next.set(rows, cells);
    // Its sparse form grows with it (`data/column-forms.js`).
    noteColumnForm(next, filledForm(columnFormOf(values), cells, columnFormOf(rows)));
    return noteCellsRead(next, to);
  }

  /**
   * How far a gene read for `cells` open cells has to be read on, since
   * genes were read for more while it was read; null when it need not.
   * @this {import('../../core/data-state.js').DataState}
   */
  geneFilledPast(loader, cells) {
    const filled = this._genesFilled ?? null;
    return filled !== null && filled.loader === loader && filled.of === this.pointCount && filled.cells > cells ? filled.cells : null;
  }

  /**
   * Every field of every view that holds one of these arrays takes the one
   * read on, its statistics measured again and its ranges carried; what is
   * shown is drawn again, a kept view when it is focused (`setActiveView`).
   * @this {import('../../core/data-state.js').DataState}
   * @private
   * @param {Map<Float32Array|Float64Array, Float32Array|Float64Array>} readOn - The array held to the one read on
   */
  _takeGeneValues(readOn) {
    const outcome = { from: this.pointCount, to: this.pointCount, released: [], extended: [], resetRanges: [], resumeActive: null };
    const take = geneList => {
      let took = false;
      for (const { field } of genesRead(geneList)) {
        const next = field?.loaded === true ? readOn.get(field.values) : undefined;
        if (next === undefined) continue;
        field.values = next;
        this._carryContinuousRanges(field, this.pointCount, outcome);
        took = true;
      }
      return took;
    };
    for (const [key, entry] of this._varFieldDataCache) {
      const next = readOn.get(entry?.values);
      if (next !== undefined) this._varFieldDataCache.set(key, { ...entry, values: next });
    }
    const shown = take(this.varData);
    for (const [viewId, context] of this.viewContexts ?? new Map()) {
      if (viewId === this.activeViewId || context?.varData === this.varData) continue;
      if (take(context?.varData)) context.geneValuesRead = true;
    }
    if (this.activeFieldSource === 'var' && this.activeVarFieldIndex >= 0 && this.varData?.fields?.[this.activeVarFieldIndex]?.loaded === true) {
      // Drawn again, and every filter applied again (a gene's range judges the cells now read).
      this.setActiveVarField(this.activeVarFieldIndex);
    } else if (shown) {
      this.computeGlobalVisibility?.();
    }
    this.takeInGeneValues?.(readOn);
  }
}
