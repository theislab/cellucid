/**
 * The frames the view reads (`app/reads/views.js`) keep of every picture of
 * one view's plot, for a box drawn on it (`app/reads/picture-boxes.js`), as
 * the tests of a picture's other parts give them: the figure's frame of its
 * single plot (`figure-export-engine.js` `renderFigure`'s `frame`) and the
 * viewer's side of a screen picture.
 */
import { createPictureBoxes } from '../../assets/js/app/reads/picture-boxes.js';

/** A camera whose clip space is the positions: column-major identity (a typed array cannot be frozen; never written). */
export const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);

/** The visibility of the three cells the pictures of these tests show. */
const THREE_VISIBLE = Object.freeze([1, 1, 1]);

/**
 * A single view's figure frame: its plot of `plot`'s size at (x, y) in the
 * figure, drawn from a viewport of the plot's shape under `IDENTITY`.
 *
 * @param {{width: number, height: number}} plot
 * @param {{x?: number, y?: number, viewId?: string}} [where]
 */
export function figureFrame(plot, { x = 0, y = 0, viewId = 'live' } = {}) {
  return {
    viewId,
    plot: { x, y, width: plot.width, height: plot.height },
    source: { viewportWidth: plot.width, viewportHeight: plot.height, x: 0, y: 0, width: plot.width, height: plot.height },
    mvpMatrix: IDENTITY,
    datasetGeneration: 1,
    geometryGeneration: 1,
    dimensionLevel: 2,
    transparency: Uint8Array.from(THREE_VISIBLE),
  };
}

/** What a screen picture reads of the viewer once its frame is drawn: the projection presented and the cells drawn. */
export const SCREEN_FRAME_VIEWER = Object.freeze({
  getFrameScheduleState: () => ({ deferredWebGLChecks: { labels: [] } }),
  getArrivingIn: () => null,
  getPresentedViewState: () => ({ renderState: { mvpMatrix: IDENTITY }, lodMembership: null }),
  withBorrowedViewData: (viewId, read) => read({ geometryGeneration: 1, dimensionLevel: 2, transparency: Uint8Array.from(THREE_VISIBLE) }),
});

/** Where the view reads keep each picture's frame, numbered from 1 unless `numbers` (a tab's store) says where to go on. */
export function keptFrames({ state = {}, viewer = {}, numbers = null } = {}) {
  return createPictureBoxes({ state, viewer, numbers });
}
