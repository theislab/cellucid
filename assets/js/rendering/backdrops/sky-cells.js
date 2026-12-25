/**
 * Which part of a look's sky one picture reads.
 *
 * A still (figure export) draws its sky at the finest size, and a picture
 * looks at a small part of it, so only that part is baked: the cube's faces
 * are divided into cells, and those the picture's pixels look up are made.
 * The pixels say themselves where they look (`SKY_SEEN`,
 * `backdrop-look-shaders.js`), as places, a few texels wide each.
 */

/** Places along a side of a face: a byte holds one, and one is wider than a filtered lookup. */
export const SKY_PLACES = 256;
/** Cells along a side of a face. */
export const SKY_CELLS = 32;
const PLACES_PER_CELL = SKY_PLACES / SKY_CELLS;

/** Each face's axis and the directions its u and v grow in: OpenGL's layout of a cube map, as `cubeFaceDir`. */
const FACES = [
  { axis: [1, 0, 0], u: [0, 0, -1], v: [0, -1, 0] },
  { axis: [-1, 0, 0], u: [0, 0, 1], v: [0, -1, 0] },
  { axis: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { axis: [0, -1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { axis: [0, 0, 1], u: [1, 0, 0], v: [0, -1, 0] },
  { axis: [0, 0, -1], u: [-1, 0, 0], v: [0, -1, 0] },
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The cell at (x, y) of a face, in places; past an edge of the face, the cell of the face beyond it. */
function cellAt(face, x, y) {
  let [on, across, along] = [face, x, y];
  if (x < 0 || y < 0 || x >= SKY_PLACES || y >= SKY_PLACES) {
    const { axis, u, v } = FACES[face];
    const [uOf, vOf] = [x, y].map(place => (2 * place) / SKY_PLACES - 1);
    const direction = [0, 1, 2].map(i => axis[i] + uOf * u[i] + vOf * v[i]);
    const depths = FACES.map(each => dot(each.axis, direction));
    const depth = Math.max(...depths);
    on = depths.indexOf(depth);
    [across, along] = [FACES[on].u, FACES[on].v].map(way => ((dot(way, direction) / depth + 1) / 2) * SKY_PLACES);
  }
  const [column, row] = [across, along].map(place => Math.min(SKY_CELLS - 1, Math.max(0, Math.floor(place / PLACES_PER_CELL))));
  return (on * SKY_CELLS + row) * SKY_CELLS + column;
}

/**
 * The cells the lookups at these places read. A lookup is filtered: it also
 * reads the texels beside its own, over the edge of a cell or of a face.
 *
 * @param {Uint8Array} places - 1 where a pixel looks, by face, u and v
 * @returns {Uint8Array} 1 for each cell read, by face, row and column
 */
export function skyCellsRead(places) {
  const cells = new Uint8Array(FACES.length * SKY_CELLS * SKY_CELLS);
  for (let at = 0; at < places.length; at++) {
    if (places[at] === 0) continue;
    const [face, x, y] = [at >> 16, (at >> 8) & 0xff, at & 0xff];
    for (const cornerX of [x - 0.5, x + 1.5]) {
      for (const cornerY of [y - 0.5, y + 1.5]) cells[cellAt(face, cornerX, cornerY)] = 1;
    }
  }
  return cells;
}

/**
 * The square of texels a cell is, on faces of `size` texels a side.
 *
 * @param {number} cell - its place in `skyCellsRead`'s cells
 * @param {number} size
 */
export function skyAreaOf(cell, size) {
  const side = size / SKY_CELLS;
  const row = Math.floor(cell / SKY_CELLS);
  return { face: Math.floor(row / SKY_CELLS), x: (cell % SKY_CELLS) * side, y: (row % SKY_CELLS) * side, width: side, height: side };
}
