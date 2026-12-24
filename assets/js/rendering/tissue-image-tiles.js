/**
 * @fileoverview Which part of a tissue's image a pane shows, and from which
 * of its stored sizes.
 *
 * A tissue's image is stored in one size or in several (`levels`, from the
 * coarsest), and each is read and kept in tiles, so a photograph of 25,000
 * pixels a side is drawn from the few tiles on the screen. `tilesShown` cuts
 * the part of the image a pane shows into rectangles that touch and never
 * overlap (the image can be drawn at half strength without a seam), each from
 * the level that suits it: a finer level is used where one of its pixels
 * still covers half a pixel of the screen. So no more than about four pixels
 * of image are asked for a pixel of the screen, whatever the file holds, and
 * the coarsest level is used where nothing finer suits.
 *
 * Lengths along the image are in the units of its tissue: pixel `(column,
 * row)` of a level of `perUnit` pixels a unit covers `column / perUnit` to
 * `(column + 1) / perUnit`, so the levels of one image lie on each other.
 *
 * @module rendering/tissue-image-tiles
 */

/**
 * One stored size of an image.
 *
 * @typedef {object} ImageLevel
 * @property {number} width - Pixels
 * @property {number} height
 * @property {number} perUnit - Pixels a unit of the tissue is long
 * @property {readonly [number, number]} tile - Pixels a tile is wide and high
 * @property {(window: PixelWindow, options: {signal: AbortSignal}) => Promise<Uint8Array>} read - RGBA bytes of a window, rows from the top
 */

/** The pixels `[left, top, right, bottom]` of a level, the last two past the end. @typedef {readonly [number, number, number, number]} PixelWindow */

/**
 * An image where a pane draws it: `corner` is the place of its first pixel's
 * corner in the drawn space, `unit` how far one unit along its columns (x)
 * and its rows (y, negative where the image stands the way up it was taken)
 * goes there.
 *
 * @typedef {Readonly<{levels: ReadonlyArray<ImageLevel>, corner: readonly [number, number], unit: readonly [number, number]}>} PlacedImage
 */

/**
 * A rectangle of an image on the screen: its place in the image
 * (`[left, top, right, bottom]`, units), and the tiles that hold it, from the
 * one that suits the screen to the coarsest, which stands in for the others
 * until they are read.
 *
 * @typedef {Readonly<{place: readonly [number, number, number, number], tiles: ReadonlyArray<Readonly<{level: number, column: number, row: number}>>}>} ShownTile
 */

/** The least pixels of the screen a pixel of a level covers where that level is used, if a coarser one is stored. */
const LEAST_PIXEL = 0.5;

/** The pixels a tile of a level holds. @returns {PixelWindow} */
export function tileWindow({ width, height, tile }, column, row) {
  const left = column * tile[0];
  const top = row * tile[1];
  return [left, top, Math.min(width, left + tile[0]), Math.min(height, top + tile[1])];
}

/**
 * A corner of the image on the screen: clip coordinates of the plane z = 0.
 *
 * @param {PlacedImage} image
 * @param {ArrayLike<number>} mvp - column-major
 */
function clipOf({ corner, unit }, mvp, x, y) {
  const at = corner[0] + x * unit[0];
  const down = corner[1] + y * unit[1];
  return [mvp[0] * at + mvp[4] * down + mvp[12], mvp[1] * at + mvp[5] * down + mvp[13], mvp[3] * at + mvp[7] * down + mvp[15]];
}

/** Whether four corners in clip coordinates can hold a part of the pane: not all past one of its edges, nor all behind the camera. */
function reachesPane(corners) {
  return corners.some(([, , w]) => w > 0)
    && corners.some(([x, , w]) => x > -w) && corners.some(([x, , w]) => x < w)
    && corners.some(([, y, w]) => y > -w) && corners.some(([, y, w]) => y < w);
}

/** The longest edge of a rectangle on the screen a unit of the image, in pixels; Infinity where a corner is behind the camera. */
function pixelsPerUnit(corners, across, down, width, height) {
  if (corners.some(([, , w]) => !(w > 0))) return Infinity;
  const [a, b, c, d] = corners.map(([x, y, w]) => [(x / w) * width / 2, (y / w) * height / 2]);
  const length = (from, to) => Math.hypot(to[0] - from[0], to[1] - from[1]);
  return Math.max(length(a, b) / across, length(d, c) / across, length(a, d) / down, length(b, c) / down);
}

/**
 * The parts of an image a pane shows, and the tiles they are drawn from.
 *
 * @param {PlacedImage} image
 * @param {ArrayLike<number>} mvp - the pane's, column-major
 * @param {number} width - of the pane, in drawn pixels
 * @param {number} height
 * @returns {ShownTile[]}
 */
export function tilesShown(image, mvp, width, height) {
  const { levels } = image;
  /** @type {ShownTile[]} */
  const shown = [];
  /** The tiles of `levels[level]` over `place`, below the coarser `held` that hold it. */
  const visit = (level, [left, top, right, bottom], held) => {
    const { width: columns, height: rows, perUnit, tile } = levels[level];
    const across = tile[0] / perUnit;
    const down = tile[1] / perUnit;
    const lastColumn = Math.min(Math.ceil(columns / tile[0]), Math.ceil(right / across));
    const lastRow = Math.min(Math.ceil(rows / tile[1]), Math.ceil(bottom / down));
    for (let row = Math.floor(top / down); row < lastRow; row++) {
      for (let column = Math.floor(left / across); column < lastColumn; column++) {
        const place = /** @type {[number, number, number, number]} */ ([
          Math.max(left, column * across),
          Math.max(top, row * down),
          Math.min(right, (column + 1) * across, columns / perUnit),
          Math.min(bottom, (row + 1) * down, rows / perUnit),
        ]);
        if (!(place[2] > place[0] && place[3] > place[1])) continue;
        const corners = [[place[0], place[1]], [place[2], place[1]], [place[2], place[3]], [place[0], place[3]]]
          .map(([x, y]) => clipOf(image, mvp, x, y));
        if (!reachesPane(corners)) continue;
        const tiles = [{ level, column, row }, ...held];
        const finer = levels[level + 1];
        const finerSuits = finer !== undefined
          && pixelsPerUnit(corners, place[2] - place[0], place[3] - place[1], width, height) >= LEAST_PIXEL * finer.perUnit;
        if (finerSuits) visit(level + 1, place, tiles);
        else shown.push(Object.freeze({ place, tiles }));
      }
    }
  };
  const [{ width: columns, height: rows, perUnit }] = levels;
  visit(0, [0, 0, columns / perUnit, rows / perUnit], []);
  return shown;
}

/** Where a tile's rectangle lies in its texture: `[left, top, right, bottom]` as shares of the tile. */
export function shareOfTile({ place }, level, { column, row }) {
  const [left, top, right, bottom] = tileWindow(level, column, row);
  const share = (at, from, to) => (at * level.perUnit - from) / (to - from);
  return [share(place[0], left, right), share(place[1], top, bottom), share(place[2], left, right), share(place[3], top, bottom)];
}
