/**
 * @fileoverview A box drawn on a picture of a view (`highlight.box`): the
 * cells the picture showed inside it, as a person's Box holds them.
 *
 * Every picture of one view's plot (`view.picture`: a figure, the screen, or
 * the export of one view) is remembered by its number with its frame: where
 * the plot stands in the picture (fractions of its width and height), what of
 * the pane's viewport fills the plot, the projection it was drawn with, and
 * which positions and which visible cells it drew. A box given as fractions of that picture is mapped
 * through them onto the pane and read by the Box's own hit test
 * (`rendering/selection-gesture-queries.js` `BoxHitTest`), so it holds
 * exactly the cells a person's Box drawn there would have held when the
 * picture was taken, however the camera moved since. A frame is a few
 * numbers and no cell data, so every picture of the page stays one a box can
 * be drawn on while its view shows what it drew; once the view shows other
 * positions (another embedding, dimension or dataset) or other cells (a
 * filter), the box is refused, saying to take a new picture.
 *
 * Numbers go on where the tab's pages before this one stopped: an agent keeps
 * its conversation when the page is loaded again, so a number it was given
 * there must never name a picture taken since.
 *
 * @module app/reads/picture-boxes
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { BoxHitTest, prepareInSlices } from '../../rendering/selection-gesture-queries.js';
import { openViewIds, viewNameOf } from '../actions/targets/views.js';
import { SELECTION_TOOLS } from '../../words/selection-tool-names.js';
import { webStorage } from '../../utils/web-storage.js';

/** Where the tab keeps the number of the last picture its pages took. */
const LAST_PICTURE_KEY = 'cellucid.pictures.last';

/** The tab's `sessionStorage` as the store of the last picture's number, or null where there is none. */
function tabNumberStore() {
  const storage = webStorage('sessionStorage');
  if (storage === null) return null;
  return { get: () => storage.getItem(LAST_PICTURE_KEY), set: value => storage.setItem(LAST_PICTURE_KEY, value) };
}

/** The number of the last picture of the tab's pages, 0 when none is kept. */
function lastPictureNumber(store) {
  let kept = null;
  try {
    kept = store?.get() ?? null;
  } catch {
    // The tab gives nothing back: numbers start again.
  }
  const number = Number(kept);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

/**
 * Which cells a view shows, as a few characters to compare: how many, and an
 * FNV-1a hash over every cell's visibility byte (0 or 1).
 *
 * @param {Uint8Array} transparency
 * @returns {string}
 */
function visibleCellsMark(transparency) {
  let shown = 0;
  let hash = 0x811c9dc5;
  for (let cell = 0; cell < transparency.length; cell++) {
    shown += transparency[cell];
    hash = Math.imul(hash ^ transparency[cell], 0x01000193);
  }
  return `${shown}:${hash >>> 0}`;
}

/**
 * Where a picture's plot stands and what it shows.
 *
 * @typedef {object} PictureFrame
 * @property {string} viewId
 * @property {{x: number, y: number, width: number, height: number}} plot - The plot in the picture, as
 *   fractions of the picture's width and height from its top-left corner
 * @property {{viewportWidth: number, viewportHeight: number, x: number, y: number, width: number, height: number}} source -
 *   What of the pane's viewport (the rectangle its projection maps onto) fills the plot, in one unit
 * @property {Float32Array} mvpMatrix - The projection the picture was drawn with
 * @property {number} datasetGeneration
 * @property {number} geometryGeneration - The view's positions the picture drew (`viewer.withBorrowedViewData`)
 * @property {number} dimensionLevel
 * @property {Uint8Array} transparency - The visibility of every cell as the picture drew them (read when remembered, not kept)
 */

function requireFraction(value, label) {
  if (!(Number.isFinite(value) && value >= 0 && value <= 1)) throw new RangeError(`A picture frame's ${label} must be a fraction from 0 to 1.`);
  return value;
}

function requirePositive(value, label) {
  if (!(Number.isFinite(value) && value > 0)) throw new RangeError(`A picture frame's ${label} must be a positive number.`);
  return value;
}

/**
 * A figure's frame (`figure-export-engine.js` `renderFigure`'s `frame`, the
 * plot in figure pixels) for a picture of `figure`'s size: the plot as
 * fractions of it, which a picture scaled from the figure keeps.
 *
 * @param {{viewId: string, plot: {x: number, y: number, width: number, height: number}, source: object,
 *   mvpMatrix: Float32Array, datasetGeneration: number, geometryGeneration: number, dimensionLevel: number,
 *   transparency: Uint8Array}} frame
 * @param {{width: number, height: number}} figure - The figure's size, in its pixels
 * @returns {PictureFrame}
 */
export function figurePictureFrame(frame, figure) {
  const { x, y, width, height } = frame.plot;
  return {
    ...frame,
    plot: { x: x / figure.width, y: y / figure.height, width: width / figure.width, height: height / figure.height },
  };
}

/**
 * @param {{state: object, viewer: object,
 *   numbers?: {get: () => string|null, set: (value: string) => void}|null}} owners -
 *   `numbers`: where the last picture's number outlives the page; null keeps none
 */
export function createPictureBoxes({ state, viewer, numbers = tabNumberStore() }) {
  /** @type {Map<number, Readonly<Omit<PictureFrame, 'transparency'> & {visible: string}>>} */
  const frames = new Map();
  let last = lastPictureNumber(numbers);

  return Object.freeze({
    /**
     * Remember a picture's frame; answers the picture's number.
     * @param {PictureFrame} frame
     * @returns {number}
     */
    remember(frame) {
      const plot = {
        x: requireFraction(frame.plot.x, 'plot left'),
        y: requireFraction(frame.plot.y, 'plot top'),
        width: requirePositive(frame.plot.width, 'plot width'),
        height: requirePositive(frame.plot.height, 'plot height'),
      };
      const { source } = frame;
      for (const key of ['viewportWidth', 'viewportHeight', 'width', 'height']) requirePositive(source[key], `source ${key}`);
      if (!(frame.mvpMatrix instanceof Float32Array) || frame.mvpMatrix.length !== 16) {
        throw new TypeError('A picture frame needs the 16-entry projection it was drawn with.');
      }
      if (!(frame.transparency instanceof Uint8Array)) {
        throw new TypeError('A picture frame needs the visibility of the cells it drew.');
      }
      last += 1;
      const id = last;
      try {
        numbers?.set(String(id));
      } catch {
        // The tab keeps nothing more: this page still numbers its own.
      }
      frames.set(id, Object.freeze({
        viewId: frame.viewId,
        plot: Object.freeze(plot),
        source: Object.freeze({ ...source }),
        mvpMatrix: new Float32Array(frame.mvpMatrix),
        datasetGeneration: frame.datasetGeneration,
        geometryGeneration: frame.geometryGeneration,
        dimensionLevel: frame.dimensionLevel,
        visible: visibleCellsMark(frame.transparency),
      }));
      return id;
    },

    /**
     * The cells a box on picture `picture` holds, by original position,
     * ascending (`highlight.cells`' `cells`): those
     * drawn at x, y with left <= x < right and top <= y < bottom, as the
     * Box's own hit test reads a box (the lasso's rule along its sides).
     *
     * @param {{picture: number, left: number, top: number, right: number, bottom: number}} box - fractions of the picture
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<Uint32Array|number[]>}
     */
    async cellsIn({ picture, left, top, right, bottom }, { signal } = {}) {
      const frame = frames.get(picture);
      if (frame === undefined) {
        throw new ActionRefused(
          `There is no picture ${picture} of a view's plot on this page; take one (view_picture) and draw the box on the picture it numbers.`,
          { code: 'no-such-picture' },
        );
      }
      if (!(left < right && top < bottom)) {
        throw new ActionRefused('A box has its left before its right and its top above its bottom; it holds no area as given.', { code: 'box-empty' });
      }
      if (!openViewIds(viewer).includes(frame.viewId)) {
        throw new ActionRefused(`The view picture ${picture} shows is closed; take a picture of an open view and draw the box on it.`, { code: 'picture-view-closed' });
      }
      // The view's cells as the picture drew them, copied for the slices below; null when it shows others now.
      const cells = viewer.withBorrowedViewData(frame.viewId, data => (
        data.geometryGeneration === frame.geometryGeneration
        && data.dimensionLevel === frame.dimensionLevel
        && state.getDatasetGeneration() === frame.datasetGeneration
          ? { positions: data.positions.slice(), transparency: data.transparency.slice() }
          : null
      ));
      if (cells === null) {
        throw new ActionRefused(
          `${viewNameOf(viewer, frame.viewId)} shows its cells elsewhere than picture ${picture} drew them (another embedding, dimension or dataset); take a new picture and draw the box on it.`,
          { code: 'picture-stale' },
        );
      }
      if (visibleCellsMark(cells.transparency) !== frame.visible) {
        throw new ActionRefused(
          `${viewNameOf(viewer, frame.viewId)} shows other cells than picture ${picture} drew (a filter changed since); take a new picture and draw the box on it.`,
          { code: 'picture-stale' },
        );
      }
      const { plot, source } = frame;
      // The picture's fractions through the plot onto what of the pane's viewport fills it.
      const viewportX = fraction => source.x + ((fraction - plot.x) / plot.width) * source.width;
      const viewportY = fraction => source.y + ((fraction - plot.y) / plot.height) * source.height;
      const hit = new BoxHitTest({
        positions: cells.positions,
        dimensionLevel: frame.dimensionLevel,
        transparency: cells.transparency,
        mvpMatrix: frame.mvpMatrix,
        viewport: {
          vpOffsetX: 0, vpOffsetY: 0, vpWidth: source.viewportWidth, vpHeight: source.viewportHeight,
          visibleOffsetX: source.x, visibleOffsetY: source.y, visibleWidth: source.width, visibleHeight: source.height,
        },
      });
      hit.setCorners(viewportX(left), viewportY(top), viewportX(right), viewportY(bottom));
      await prepareInSlices(hit, { signal });
      const inside = hit.hits();
      if (inside.size === 0) {
        throw new ActionRefused(
          `The box holds no cell picture ${picture} drew (its plot is left ${plot.x.toFixed(3)} to ${(plot.x + plot.width).toFixed(3)}, top ${plot.y.toFixed(3)} to ${(plot.y + plot.height).toFixed(3)} of the picture); draw it over cells.`,
          { code: 'box-no-cells' },
        );
      }
      return state.cellIdentity.originalValues(Uint32Array.from(inside.toArray()), null).cells;
    },
  });
}

/**
 * Provide `highlight.box`: the box's cells, named as a person's Box names
 * them (`highlight.cells` with tool box, the group "Box"), which the
 * dispatcher records in its place (`recordedAs`), so the step is theirs.
 *
 * @param {{actions: {provide: Function}, boxes: ReturnType<typeof createPictureBoxes>}} owners
 * @returns {() => void} Removes it.
 */
export function provideHighlightBox({ actions, boxes }) {
  return actions.provide('highlight.box', async ({ picture, left, top, right, bottom, page, color }, { signal }) => ({
    cells: await boxes.cellsIn({ picture, left, top, right, bottom }, { signal }),
    label: SELECTION_TOOLS.box.name,
    tool: 'box',
    ...(page === undefined ? {} : { page }),
    ...(color === undefined ? {} : { color }),
  }));
}
