/**
 * The drawing mode of the Clustering row (`app/compute/ui/gestures/`),
 * walked on Pancreas as a person draws: Draw on the plot turned on, a line
 * cut across a cluster (the search, then `leiden_R` shown), a line joining
 * two clusters, two regions separated (by a search, then over the ladder
 * computed), the ladder scrubbed by the pointer, by the keys, under
 * reduced motion and with no frame run between the drag and its release (one
 * `color.by` a scrub, which the history's idle waits for from the let-go or
 * the key, a slow recolor included), and the mode ended by Escape, by
 * a highlight tool and by a cell pick. Each recorded step is then undone
 * and dispatched again with no gesture, and makes what the gesture made.
 * In a grid, a stroke in a 3-D pane is read in that pane's projection and
 * its step is shown there.
 *
 * A step is read from the history's head (`type`, `params`): what a replay
 * applies. What a stroke came to is the line's `data-reason` (`words.js`
 * `StrokeReason`); what it asks for next is the mode's own `NEXT` line.
 * Where `CELLUCID_WALK_DIR` is set, each state of the row is pictured
 * (`helpers/compute-rows.mjs` `look`) with the plot beside it.
 *
 * WebKit on a Mac: Mission Control or a Space slide during a local run
 * breaks pointer input; a failure there is read with the Dock's
 * window-move log, never retried.
 */
import { expect, test } from './helpers/test.mjs';
import { act, look } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { whenRecorded } from './helpers/dataset-ready.mjs';
import { JOIN_END_PX } from '../../assets/js/app/compute/ui/gestures/join.js';
import { NEXT } from '../../assets/js/app/compute/ui/gestures/words.js';
import {
  categoriesOf, coloredBy, cutCluster, drawLine, drawSquare, headStep, heartOf, idleAskedAt, labelsDigest, largest,
  openDrawing, picturePlot, placesByCategory, REGION_HALF, replayHead, stepCount,
} from './helpers/drawing-gestures.mjs';
import { lineAcross } from './helpers/cut-line.mjs';
import { holdFrames } from './helpers/frame-scheduling.mjs';

const CELLS = 3696;
const CLUSTERS = 'clusters';
/** How long a search and its step may take on a loaded runner. */
const COMPUTED = 180_000;

test.describe('the drawing mode on Pancreas', () => {
  skipWithoutSample(test, 'pancreas');

  test('a cut, a join, two regions separated and a scrub each record an ordinary step that replays with no gesture; Escape, a highlight tool and a cell pick end the mode', async ({ page }, testInfo) => {
    test.setTimeout(900_000);
    const opened = await openPancreas(page, 'compute-gestures', CELLS);
    try {
      await act(page, 'color.by', { field: { source: 'obs', key: CLUSTERS } });
      const { region, toggle, status, tool } = await openDrawing(page);
      await readyForGesture(page);

      await test.step('Draw on the plot arms the cut: the line says what to draw', async () => {
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await look(page, testInfo, 'draw-off', 'clustering');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await expect(status).toHaveText(NEXT.cut.line);
        expect(await page.evaluate(() => window._cellucidViewer.isStrokesArmed())).toBe(true);
        await look(page, testInfo, 'draw-cut', 'clustering');
      });

      const [[biggest, biggestPlaces], [second]] = largest(await placesByCategory(page, 'live'));

      await test.step('a cut across a cluster searches it and records Leiden restricted to it at the resolution found, shown', async () => {
        const { cut, steps } = await cutCluster(page, status, { timeout: COMPUTED });
        await idle(page);
        const step = await headStep(page);
        expect(step.type).toBe('compute.leiden');
        expect(step.params.restrict_to).toEqual({ field: CLUSTERS, categories: [cut] });
        expect(step.params.key_added).toBeNull();
        expect(await coloredBy(page)).toBe('leiden_R');
        expect(await stepCount(page)).toBe(steps + 1);
        await look(page, testInfo, 'cut-done', 'clustering');
        await picturePlot(page, testInfo, 'compute-gestures', 'cut-done');
        // A second cut on the refinement refines it in place.
        expect(await page.evaluate(() => window._cellucidViewer.isStrokesArmed())).toBe(true);
      });

      await test.step('the cut\'s step replayed with no gesture makes the same labels', async () => {
        await replayHead(page, () => labelsDigest(page, 'leiden_R'));
      });

      await test.step('a line from one cluster into another merges the first into the second', async () => {
        await act(page, 'color.by', { field: { source: 'obs', key: CLUSTERS } });
        await tool('Join').click();
        await expect(status).toHaveText(NEXT.join.line);
        await readyForGesture(page);
        await drawLine(page, { from: await heartOf(page, 'live', biggest, JOIN_END_PX), to: await heartOf(page, 'live', second, JOIN_END_PX) });
        await expect(status).toHaveAttribute('data-reason', 'joined', { timeout: 60_000 });
        const step = await headStep(page);
        expect(step.type).toBe('category.merge');
        expect(step.params).toMatchObject({ field: { source: 'obs', key: CLUSTERS }, category: biggest, into: second });
        await look(page, testInfo, 'join-done', 'clustering');
        await replayHead(page, () => coloredBy(page).then(key => categoriesOf(page, key)));
        // The merge undone: the clusters as the file holds them.
        expect((await act(page, 'history.undo')).refused).toBeUndefined();
        await idle(page);
      });

      /** The found resolution of the separation by a search, which the ladder computed later must agree with. */
      let searched = null;
      /** Where the two regions are drawn: in the thick of the two largest clusters. */
      let regions = null;

      await test.step('two regions with no ladder computed: a search over every cell, then Leiden at the resolution found, shown', async () => {
        await act(page, 'color.by', { field: { source: 'obs', key: CLUSTERS } });
        await tool('Separate').click();
        await expect(status).toHaveText(NEXT.separate.line);
        await readyForGesture(page);
        regions = { a: await heartOf(page, 'live', biggest, REGION_HALF), b: await heartOf(page, 'live', second, REGION_HALF) };
        await drawSquare(page, regions.a);
        await expect(status).toHaveText(NEXT.secondRegion.line);
        await look(page, testInfo, 'separate-first', 'clustering');
        await picturePlot(page, testInfo, 'compute-gestures', 'separate-first');
        await drawSquare(page, regions.b);
        await expect(status).toHaveAttribute('data-reason', 'separated', { timeout: COMPUTED });
        await idle(page);
        const step = await headStep(page);
        expect(step.type).toBe('compute.leiden');
        expect(step.params.restrict_to).toBeNull();
        expect([0.1, 0.2, 0.4, 0.6, 0.8, 1, 1.5, 2]).toContain(step.params.resolution);
        searched = step.params.resolution;
        await look(page, testInfo, 'separate-done', 'clustering');
        const key = await coloredBy(page);
        await replayHead(page, () => labelsDigest(page, key));
      });

      await test.step('Scrub with no ladder offers to compute it, priced; computed, the slider moves over it', async () => {
        await tool('Scrub').click();
        expect(await page.evaluate(() => window._cellucidViewer.isStrokesArmed())).toBe(false);
        const compute = region.getByRole('button', { name: 'Compute the ladder', exact: true });
        await expect(compute).toBeVisible();
        await expect(status).toHaveAttribute('data-reason', 'priced');
        await look(page, testInfo, 'scrub-no-ladder', 'clustering');
        await compute.click();
        const slider = region.getByRole('slider', { name: 'Resolution', exact: true });
        await expect(slider).toBeEnabled({ timeout: COMPUTED });
        await expect(status).toHaveText(NEXT.scrub.line);
        await look(page, testInfo, 'scrub-ladder', 'clustering');
      });

      const slider = region.getByRole('slider', { name: 'Resolution', exact: true });

      await test.step('a drag of the slider recolors the view rung by rung and records one step, of the rung let go', async () => {
        await whenRecorded(page);
        const steps = await stepCount(page);
        const box = await slider.boundingBox();
        await page.mouse.move(box.x + 4, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
        await expect.poll(() => coloredBy(page)).toMatch(/^leiden/);
        await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 10 });
        await page.mouse.up();
        // The let-go's step is under way from the release: the history's idle waits for it.
        await whenRecorded(page);
        expect(await coloredBy(page)).toBe('leiden_r2');
        expect(await stepCount(page)).toBe(steps + 1);
        const step = await headStep(page);
        expect(step).toMatchObject({ type: 'color.by', params: { field: { source: 'obs', key: 'leiden_r2' } } });
        await expect(slider).toHaveAttribute('aria-valuetext', /^2 · \d+ clusters$/);
      });

      await test.step('an arrow key moves it too: one step once the key rests, which the history\'s idle asked at the key waits for', async () => {
        const steps = await stepCount(page);
        await slider.focus();
        const asked = await idleAskedAt(page, slider, 'change');
        await page.keyboard.press('ArrowLeft');
        expect(await asked.steps(), 'the idle asked at the key holds its step').toBe(steps + 1);
        expect(await coloredBy(page)).toBe('leiden_r1.5');
        expect(await stepCount(page)).toBe(steps + 1);
        expect(await headStep(page)).toMatchObject({ type: 'color.by', params: { field: { source: 'obs', key: 'leiden_r1.5' } } });
        await expect(slider).toHaveAttribute('aria-valuetext', /^1\.5 · \d+ clusters$/);
      });

      await test.step('under reduced motion the view is recolored when the slider is let go, not while it moves, and the history waits for that step', async () => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const steps = await stepCount(page);
        const box = await slider.boundingBox();
        await page.mouse.move(box.x + box.width * (5 / 7), box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + 4, box.y + box.height / 2, { steps: 10 });
        await expect(slider).toHaveAttribute('aria-valuetext', /^0\.1 · /);
        expect(await coloredBy(page), 'held: the coloring waits').toBe('leiden_r1.5');
        // The rung let go is one the page let go since the slider turned on (its memory wanted elsewhere): the recolor
        // at the let-go reads its field again, slowly, as a large one is read. Its step comes after that read, and the
        // history's idle, asked at once, waits for it.
        await page.evaluate(async () => {
          const state = window._cellucidState;
          const { releaseInactiveFieldsOverBudget } = await import('/assets/js/app/state/managers/field/residency.js');
          releaseInactiveFieldsOverBudget(state, 0);
          const read = state.ensureFieldLoaded;
          window.__readAsIs = () => { state.ensureFieldLoaded = read; };
          state.ensureFieldLoaded = async (...args) => {
            await new Promise(resolve => setTimeout(resolve, 500));
            return read.apply(state, args);
          };
        });
        try {
          await page.mouse.up();
          await whenRecorded(page);
          expect(await coloredBy(page), 'the history idle once the let-go is a step').toBe('leiden_r0.1');
          expect(await stepCount(page)).toBe(steps + 1);
        } finally {
          await page.evaluate(() => window.__readAsIs());
        }
        await page.emulateMedia({ reducedMotion: 'no-preference' });
      });

      await test.step('a drag let go before any frame runs its moves: the release sees the last, and the history\'s idle asked at the release waits for its step', async () => {
        const steps = await stepCount(page);
        expect(await coloredBy(page)).toBe('leiden_r0.1');
        const box = await slider.boundingBox();
        const frames = await holdFrames(page);
        let asked;
        try {
          asked = await idleAskedAt(page, null, 'pointerup');
          await page.mouse.move(box.x + 4, box.y + box.height / 2);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 10 });
          expect(await slider.getAttribute('aria-valuetext'), 'no frame has run the drag\'s moves').toMatch(/^0\.1 · /);
          await page.mouse.up();
        } finally {
          await frames.release();
        }
        expect(await asked.steps(), 'the idle asked at the release holds its step').toBe(steps + 1);
        expect(await coloredBy(page)).toBe('leiden_r2');
        expect(await headStep(page)).toMatchObject({ type: 'color.by', params: { field: { source: 'obs', key: 'leiden_r2' } } });
      });

      await test.step('a drag pressed while a key\'s move settles: the key\'s step at its rung, then the drag\'s at the rung let go', async () => {
        const steps = await stepCount(page);
        expect(await coloredBy(page)).toBe('leiden_r2');
        const box = await slider.boundingBox();
        await slider.focus();
        await page.keyboard.press('ArrowLeft');
        // Pressed at once, at the first rung, and held until the first of the two steps is recorded before the drag moves on.
        await page.mouse.move(box.x + 4, box.y + box.height / 2);
        await page.mouse.down();
        await expect.poll(() => stepCount(page)).toBe(steps + 1);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
        await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 10 });
        await page.mouse.up();
        await whenRecorded(page);
        const last = await page.evaluate(async () => {
          const history = window._cellucidHistories.current();
          await history.idle();
          const head = history.active.steps.get(history.active.headId);
          const before = history.active.steps.get(head.parent);
          return [before, head].map(step => ({ type: step.type, key: step.params.field?.key }));
        });
        expect(last).toEqual([{ type: 'color.by', key: 'leiden_r1.5' }, { type: 'color.by', key: 'leiden_r2' }]);
        expect(await stepCount(page)).toBe(steps + 2);
        expect(await coloredBy(page)).toBe('leiden_r2');
      });

      await test.step('the step of a scrub replays with no gesture', async () => {
        await replayHead(page, () => coloredBy(page));
      });

      await test.step('two regions with the ladder computed: the view colored by its lowest rung that separates them, the search\'s answer', async () => {
        await act(page, 'color.by', { field: { source: 'obs', key: CLUSTERS } });
        await tool('Separate').click();
        await readyForGesture(page);
        const before = await stepCount(page);
        await drawSquare(page, regions.a);
        await drawSquare(page, regions.b);
        await expect(status).toHaveAttribute('data-reason', 'colored', { timeout: 60_000 });
        const step = await headStep(page);
        expect(step.type).toBe('color.by');
        const rung = searched === 1 ? 'leiden' : `leiden_r${searched}`;
        expect(step.params.field.key, 'the rung the search found, read from the ladder computed').toBe(rung);
        expect(await stepCount(page)).toBe(before + 1);
      });

      await test.step('Escape with no stroke under way ends the mode; so does Escape from the Scrub\'s slider', async () => {
        await page.locator('#glcanvas').focus();
        await page.keyboard.press('Escape');
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        expect(await page.evaluate(() => window._cellucidViewer.isStrokesArmed())).toBe(false);
        await toggle.click();
        await tool('Scrub').click();
        await expect(slider).toBeEnabled();
        await slider.focus();
        await page.keyboard.press('Escape');
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await expect(toggle).toBeFocused();
      });

      await test.step('a highlight tool chosen, and a cell pick armed, end the mode', async () => {
        await toggle.click();
        await tool('Cut').click();
        expect(await page.evaluate(() => window._cellucidViewer.isStrokesArmed())).toBe(true);
        await page.locator('.highlight-mode-btn[data-mode="proximity"]').click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await page.evaluate(async () => {
          const { requestCellPick } = await import('/assets/js/app/ui/modules/cell-pick.js');
          window.__pick = requestCellPick({
            viewer: window._cellucidViewer, state: window._cellucidState, label: 'Root',
            accept: () => null, onPicked: () => {}, onEnded: () => {}, announce: () => {},
          });
        });
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await page.evaluate(() => window.__pick.cancel());
      });

      await test.step('a stroke on a view colored by no labeling runs nothing and says so', async () => {
        await act(page, 'color.by', { field: null });
        await toggle.click();
        await expect(status).toHaveAttribute('data-reason', 'no-labeling');
        const steps = await stepCount(page);
        await readyForGesture(page);
        await drawLine(page, lineAcross(biggestPlaces));
        await expect(status).toHaveAttribute('data-reason', 'no-labeling');
        expect(await stepCount(page)).toBe(steps);
        await look(page, testInfo, 'no-labeling', 'clustering');
        await toggle.click();
      });
    } finally {
      await opened.close();
    }
  });

  test('in a grid, a cut and a join in the 3-D pane read that pane\'s projection and labeling, and the cut is shown in that pane', async ({ page }, testInfo) => {
    test.setTimeout(600_000);
    const opened = await openPancreas(page, 'compute-gestures-grid', CELLS);
    try {
      // A 3-D layout pushed as a notebook pushes one: the stored UMAP lifted onto a saddle, so its clusters lie where
      // the neighbor graph joins them, as any layout of it does.
      const umap = await act(page, 'cells.values', { cells: Array.from({ length: CELLS }, (_, at) => at), fields: [{ source: 'obs', key: 'X_umap[0]' }, { source: 'obs', key: 'X_umap[1]' }] });
      expect(umap.not_open).toEqual([]);
      await page.evaluate(async ([key, read]) => {
        const n = window._cellucidState.cellIdentity.nOriginal;
        const values = new Float32Array(n * 3);
        read.cells.forEach((cell, at) => {
          const [x, y] = [read.columns[0].values[at], read.columns[1].values[at]];
          values.set([x, y, (x * y) / 20], cell * 3);
        });
        await window._cellucidActions.dispatch('embedding.push', { key: 'X_clusters_3d', n_obs: n, cells: null, dimensions: 3, values });
        await window._cellucidActions.dispatch('view.keep', {});
        await window._cellucidActions.dispatch('view.embedding.set', { view: 'View 2', embedding: { key: 'X_clusters_3d', columns: [0, 1, 2] } });
        await window._cellucidActions.dispatch('view.focus', { view: 'View 2' });
        await window._cellucidActions.dispatch('color.by', { field: { source: 'obs', key } });
        await window._cellucidActions.dispatch('view.focus', { view: 'View 1' });
        await window._cellucidActions.dispatch('color.by', { field: null });
      }, [CLUSTERS, umap]);
      const pane = await page.evaluate(() => {
        const id = window._cellucidViewer.getSnapshotViews()[0].id;
        return { id, dimension: window._cellucidViewer.getViewDimension(id) };
      });
      expect(pane.dimension).toBe(3);
      const { toggle, status, tool } = await openDrawing(page);
      await readyForGesture(page);
      await toggle.click();
      // The view in focus (View 1) is colored by nothing: the line says so until a stroke is drawn in the other.
      await expect(status).toHaveAttribute('data-reason', 'no-labeling');
      const places = await placesByCategory(page, pane.id);
      const [[biggest], [second]] = largest(places);
      await look(page, testInfo, 'grid-armed', 'clustering');

      await test.step('a join in the 3-D pane merges the clusters its line starts and ends in there', async () => {
        await tool('Join').click();
        await drawLine(page, { from: await heartOf(page, pane.id, biggest, JOIN_END_PX), to: await heartOf(page, pane.id, second, JOIN_END_PX) });
        await expect(status).toHaveAttribute('data-reason', 'joined', { timeout: 60_000 });
        expect(await headStep(page)).toMatchObject({ type: 'category.merge', params: { category: biggest, into: second } });
        // The merged column is shown where the line was drawn: that pane was selected first.
        expect(await page.evaluate(() => window._cellucidState.getActiveViewId())).toBe(pane.id);
        expect((await act(page, 'history.undo')).refused).toBeUndefined();
        await idle(page);
        expect(await coloredBy(page), 'undone, the pane is colored by the clusters again').toBe(CLUSTERS);
      });

      await test.step('a cut in the 3-D pane selects that pane, and its refinement is shown there', async () => {
        await tool('Cut').click();
        const { cut } = await cutCluster(page, status, { viewId: pane.id, timeout: COMPUTED });
        await idle(page);
        expect(await headStep(page)).toMatchObject({ type: 'compute.leiden', params: { restrict_to: { field: CLUSTERS, categories: [cut] } } });
        expect(await page.evaluate(() => window._cellucidState.getActiveViewId())).toBe(pane.id);
        expect(await coloredBy(page)).toBe('leiden_R');
        await look(page, testInfo, 'grid-cut-done', 'clustering');
        await picturePlot(page, testInfo, 'compute-gestures', 'grid-cut-done');
        await toggle.click();
      });
    } finally {
      await opened.close();
    }
  });
});
