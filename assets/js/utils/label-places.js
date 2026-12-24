/**
 * Where names stand on a picture: a volcano's beside their genes, a map's over
 * their cells, on the page and in a figure.
 *
 * `placeLabels` finds each name a place: over no other name, across no other
 * name's line, and in the picture's box. A name that belongs to a point stands
 * beside it, on the side it leans to (`lean`), off the marks where it can be,
 * its line too, and on no other named point. A name that belongs to what lies
 * around its place (a group's cells on a map) stands `over` it: it moves only
 * where another name is, no further than it must, off the other names' places
 * where it can be, and with a lean rather to that side. A name that ends up away from its place has
 * a line there (`line`), which whoever draws the name draws under the names.
 *
 * Names are placed in the order given, so the first have the best places;
 * where one finds none, another try places it first. The try kept is the one
 * whose first name left out comes latest (no name is given up for one after
 * it), then the one that moves the names the least. A name with no place is
 * left out and said (`null`). The same names give the same places on every
 * engine and machine.
 *
 * A name's place is searched in rings around its own, outwards: a place costs
 * its distance, what it and its line cover of the marks, and how far it is
 * from the side the name leans to. The search ends at the ring where even a
 * free place would cost more than the best one found, so a name with room is
 * placed at once.
 *
 * @module utils/label-places
 */

/** The side, in px, of a cell of the grid that holds where marks are. */
const CELL = 4;
/** What a cell of marks costs, in px of distance: under a name, which is then read against them, and under its line. */
const UNDER_NAME_COST = 6;
const UNDER_LINE_COST = 2;
/** The most a place on the side a name does not lean to costs, in px of distance. */
const LEAN_COST = 10;
/** What the line of a name over its place costs for each name it passes under, in heights of the name. */
const LINE_UNDER_NAME_COST = 2;
/** The room kept between two names, in px. */
const GAP = 2;
/** The names placed in all the tries together, about: few names are tried in several orders, many in one. */
const PLACED_IN_ALL = 120;
/** The side, in px, of a square of the board that holds the names placed. */
const SQUARE = 64;
/** How near the place of a name that found none a larger name finds none either, in shares of how far a name may stand. */
const FULL_NEAR = 1 / 4;
/** From which distance to its place, in shares of its height, a name has a line there. */
const LINE_FROM = 0.6;
/** How wide the line that leads a map's name to its cells is, in shares of the name's text size. */
export const LABEL_LINE_WIDTH = 0.07;
/** The room of a map's name: the most and the least of it in heights of its text, and in between a share of the picture's width. */
const NAME_ROOM = Object.freeze({ most: 24, least: 14, share: 1 / 2 });
/** The height of a line of text, in shares of its size. */
const LINE_HEIGHT = 1.3;
/** The directions a name is tried in around its place: the line below it first, where a name moves the least. */
const DIRECTIONS = Array.from({ length: 24 }, (_, at) => {
  const angle = (at * Math.PI) / 12;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

/**
 * @typedef {{left: number, top: number, right: number, bottom: number}} Box - In px, y down
 * @typedef {{x: number, y: number}} Point
 * @typedef {Point & {width: number, height: number} & ({over: false, lean: Point}|{over: true, lean: Point|null})} Label - A
 *   name's place and size, whether it stands over that place, and the side it goes to when nothing else decides (a
 *   unit vector; null: any)
 * @typedef {{from: Point, to: Point}} Line
 * @typedef {{x: number, y: number, line: Line|null}} LabelPlace - The middle of a name, and the line from its place to
 *   the name's edge, for one that stands away from it
 */

/**
 * How wide a name over its cells may be drawn on a picture, in px: a longer one is cut (`short-names.js`), so that it
 * neither covers the cells of its neighbors nor takes the room of their names.
 *
 * @param {number} size - Its text's
 * @param {number} width - The picture's
 */
export const nameRoom = (size, width) => Math.min(NAME_ROOM.most * size, Math.max(NAME_ROOM.least * size, NAME_ROOM.share * width));

/**
 * How many cells of the grid over `box` hold a mark, up and left of each corner: any box's count is four reads.
 *
 * @param {ArrayLike<number>} x - The marks' places in px
 * @param {ArrayLike<number>} y
 * @param {Box} box
 */
function markedCells(x, y, box) {
  const columns = Math.max(1, Math.ceil((box.right - box.left) / CELL));
  const rows = Math.max(1, Math.ceil((box.bottom - box.top) / CELL));
  const sums = new Uint32Array((columns + 1) * (rows + 1));
  for (let index = 0; index < x.length; index++) {
    const column = Math.floor((x[index] - box.left) / CELL);
    const row = Math.floor((y[index] - box.top) / CELL);
    if (column >= 0 && column < columns && row >= 0 && row < rows) sums[(row + 1) * (columns + 1) + column + 1] = 1;
  }
  for (let row = 1; row <= rows; row++) {
    for (let column = 1; column <= columns; column++) {
      const at = row * (columns + 1) + column;
      sums[at] += sums[at - 1] + sums[at - columns - 1] - sums[at - columns - 2];
    }
  }
  const across = value => Math.min(columns, Math.max(0, value));
  const down = value => Math.min(rows, Math.max(0, value));
  /** The marks a box covers, each as wide as `radius` makes it. */
  return ({ left, top, right, bottom }, radius) => {
    const from = across(Math.floor((left - radius - box.left) / CELL));
    const to = across(Math.ceil((right + radius - box.left) / CELL));
    const above = down(Math.floor((top - radius - box.top) / CELL)) * (columns + 1);
    const below = down(Math.ceil((bottom + radius - box.top) / CELL)) * (columns + 1);
    return sums[below + to] - sums[below + from] - sums[above + to] + sums[above + from];
  };
}

const meet = (a, b) => a.left < b.right + GAP && b.left < a.right + GAP && a.top < b.bottom + GAP && b.top < a.bottom + GAP;

const holds = (box, { x, y }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

/**
 * How far along the line from `from` to `to` (0 to 1) it enters a box; null for a line that misses it.
 *
 * @param {Point} from
 * @param {Point} to
 * @param {Box} box
 * @returns {number|null}
 */
function entryInto(from, to, box) {
  let enter = 0;
  let leave = 1;
  for (const [start, step, low, high] of [[from.x, to.x - from.x, box.left, box.right], [from.y, to.y - from.y, box.top, box.bottom]]) {
    if (step === 0) {
      if (start < low || start > high) return null;
      continue;
    }
    const near = (low - start) / step;
    const far = (high - start) / step;
    enter = Math.max(enter, Math.min(near, far));
    leave = Math.min(leave, Math.max(near, far));
    if (enter > leave) return null;
  }
  return enter;
}

/** Whether the line from `from` to `to` passes through a box. */
const crosses = (from, to, box) => entryInto(from, to, box) !== null;

/** Whether two lines cross. */
function linesCross(a, b) {
  const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a.from, a.to, b.from) * side(a.from, a.to, b.to) < 0 && side(b.from, b.to, a.from) * side(b.from, b.to, a.to) < 0;
}

/** The box a name's place and its middle span: what its line stays in. */
const spanOf = (from, to) => ({ left: Math.min(from.x, to.x), right: Math.max(from.x, to.x), top: Math.min(from.y, to.y), bottom: Math.max(from.y, to.y) });

/**
 * What was put down over an area, by the squares it lies in: a place is held against what is near it, however many
 * names there are.
 *
 * @template T
 */
function board() {
  /** @type {Map<number, Array<{box: Box, item: T}>>} */
  const squares = new Map();
  /** The first square of `box` for which `found` holds; undefined for none. */
  const eachSquare = (box, found) => {
    const right = Math.floor((box.right + GAP) / SQUARE);
    const bottom = Math.floor((box.bottom + GAP) / SQUARE);
    for (let row = Math.floor((box.top - GAP) / SQUARE); row <= bottom; row++) {
      for (let column = Math.floor((box.left - GAP) / SQUARE); column <= right; column++) {
        if (found(row * 65536 + column)) return true;
      }
    }
    return false;
  };
  return {
    /** @param {Box} box @param {T} item */
    put(box, item) {
      eachSquare(box, at => {
        if (!squares.has(at)) squares.set(at, []);
        squares.get(at).push({ box, item });
        return false;
      });
    },
    /** @param {Box} box @param {(item: T) => boolean} asked - Whether one that meets `box` is what is asked for */
    some: (box, asked) => eachSquare(box, at => squares.get(at)?.some(put => meet(put.box, box) && asked(put.item)) ?? false),
    /** @param {Box} box @param {(item: T) => boolean} asked - How many of those that meet `box` are what is asked for */
    count(box, asked) {
      const found = new Set();
      eachSquare(box, at => {
        for (const put of squares.get(at) ?? []) if (meet(put.box, box) && asked(put.item)) found.add(put.item);
        return false;
      });
      return found.size;
    },
  };
}

/** How far a box's nearest edge is from a point; 0 for a point in it. */
const apart = (box, { x, y }) => Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));

/**
 * The names placed one after another, in the order of `labels`.
 *
 * @param {ReadonlyArray<Label>} labels
 * @param {{covered: (box: Box, radius: number) => number, radius: number, box: Box, taken: ReadonlyArray<Box>}} plot
 * @returns {Array<LabelPlace & {cost: number}|null>}
 */
function placeInOrder(labels, { covered, radius, box, taken }) {
  // A name further from its place than half the plot is no longer read with it.
  const farthest = Math.min(box.right - box.left, box.bottom - box.top) / 2;
  /** @type {ReturnType<typeof board<number>>} */
  const points = board();
  labels.forEach(({ x, y }, own) => points.put({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }, own));
  /** What the line from a point covers of the marks past its own: read at a grid cell's steps. */
  const coveredByLine = (from, direction, distance) => {
    let cells = 0;
    for (let at = radius + CELL; at < distance; at += CELL) {
      const x = from.x + direction.x * at;
      const y = from.y + direction.y * at;
      cells += covered({ left: x, right: x, top: y, bottom: y }, 0);
    }
    return cells;
  };
  /** @type {ReturnType<typeof board<{box: Box}>>} */
  const names = board();
  for (const area of taken) names.put(area, { box: area });
  /** @type {ReturnType<typeof board<Line>>} */
  const lines = board();
  /** The names that found no place, by the square of the picture theirs lies in. @type {Map<string, Array<{width: number, height: number}>>} */
  const full = new Map();
  return labels.map((label, own) => {
    /** @type {(Point & {away: boolean, cost: number, box: Box})|null} */
    let best = null;
    const from = { x: label.x, y: label.y };
    const { over, lean, width, height } = label;
    const square = [from.x, from.y].map(at => Math.floor(at / (farthest * FULL_NEAR))).join();
    if (full.get(square)?.some(size => width >= size.width && height >= size.height)) return null;
    /** Try the place at `distance` in a direction. */
    const consider = (direction, distance) => {
      // Beside a point the name's near edge is that far from it; over its place, the name's middle is.
      const beyond = over ? { x: 0, y: 0 } : { x: width / 2, y: height / 2 };
      const at = { x: from.x + direction.x * (distance + beyond.x), y: from.y + direction.y * (distance + beyond.y) };
      if (over) {
        // A name of a place at the picture's edge stands within it.
        at.x = Math.max(box.left + width / 2, Math.min(box.right - width / 2, at.x));
        at.y = Math.max(box.top + height / 2, Math.min(box.bottom - height / 2, at.y));
      }
      const area = { left: at.x - width / 2, right: at.x + width / 2, top: at.y - height / 2, bottom: at.y + height / 2 };
      if (area.left < box.left || area.right > box.right || area.top < box.top || area.bottom > box.bottom) return;
      const astray = lean === null || distance === 0 ? 0 : (LEAN_COST / 2) * (1 - direction.x * lean.x - direction.y * lean.y);
      const free = (over ? Math.hypot(at.x - from.x, at.y - from.y) : distance) + astray;
      if (best !== null && free >= best.cost) return;
      if (names.some(area, () => true)) return;
      const away = apart(area, from) > radius + LINE_FROM * height;
      const onPoint = points.some(area, other => other !== own);
      if (onPoint && !over) return;
      const span = spanOf(from, at);
      let cost = free;
      if (!over) cost += covered(area, radius) * UNDER_NAME_COST + coveredByLine(from, direction, distance) * UNDER_LINE_COST;
      else {
        if (onPoint) cost += height;
        // From a place already under a name, the line comes out from under it.
        if (away) cost += height * LINE_UNDER_NAME_COST * names.count(span, ({ box: name }) => crosses(from, at, name) && !holds(name, from));
      }
      if (best !== null && cost >= best.cost) return;
      if (lines.some(area, line => crosses(line.from, line.to, area))) return;
      if (away || !over) {
        if (!over && names.some(span, ({ box: name }) => crosses(from, at, name))) return;
        if (lines.some(span, line => linesCross({ from, to: at }, line))) return;
        if (!over && points.some(span, other => other !== own && crosses(from, at, {
          left: labels[other].x - radius, right: labels[other].x + radius, top: labels[other].y - radius, bottom: labels[other].y + radius,
        }))) return;
      }
      best = { ...at, away, cost, box: area };
    };
    if (over) consider(DIRECTIONS[0], 0);
    for (let distance = over ? CELL : radius + 2; distance <= farthest && (best === null || distance < best.cost); distance += Math.max(4, distance / 4)) {
      for (const direction of DIRECTIONS) consider(direction, distance);
    }
    if (best === null) {
      full.set(square, [...full.get(square) ?? [], { width, height }]);
      return null;
    }
    names.put(best.box, { box: best.box });
    const { x, y, away, cost, box: area } = best;
    if (away || !over) lines.put(spanOf(from, { x, y }), { from, to: { x, y } });
    if (!away) return { x, y, line: null, cost };
    const edge = entryInto(from, { x, y }, area) ?? 1;
    return { x, y, line: { from, to: { x: from.x + (x - from.x) * edge, y: from.y + (y - from.y) * edge } }, cost };
  });
}

/**
 * The name of what lies around a place (a group's cells on a map), as `placeLabels` takes it.
 *
 * @param {Point} place
 * @param {number} textWidth - The name's, in px
 * @param {number} textSize - In px
 * @param {Point|null} [lean] - The side it stood on before, a unit vector: it keeps to it
 * @returns {Label}
 */
export const labelBox = ({ x, y }, textWidth, textSize, lean = null) => ({
  x, y, width: Math.ceil(textWidth) + 2 * GAP, height: Math.ceil(textSize * LINE_HEIGHT), over: true, lean,
});

/**
 * A place for each name (module overview).
 *
 * @param {ReadonlyArray<Label>} labels - The ones to place first, first
 * @param {{x: ArrayLike<number>, y: ArrayLike<number>, radius: number}|null} marks - Every mark of a plot of points, in px, and a mark's
 *   radius; null where names stand over what they name
 * @param {Box} box - The room for names
 * @param {ReadonlyArray<Box>} [taken] - What stands there already: no name goes under it
 * @returns {Array<LabelPlace|null>} In the order of `labels`; null for a name there is no place for
 */
export function placeLabels(labels, marks, box, taken = []) {
  const plot = { covered: marks === null ? () => 0 : markedCells(marks.x, marks.y, box), radius: marks?.radius ?? 0, box, taken };
  /** @type {Array<(LabelPlace & {cost: number})|null>} */
  let best = [];
  let least = { leftOut: -1, cost: Infinity };
  let order = labels.map((_, index) => index);
  for (let placed = 0; placed === 0 || placed < PLACED_IN_ALL; placed += Math.max(1, labels.length)) {
    const places = placeInOrder(order.map(index => labels[index]), plot);
    /** @type {Array<(LabelPlace & {cost: number})|null>} */
    const found = labels.map(() => null);
    order.forEach((index, at) => { found[index] = places[at]; });
    const missing = found.indexOf(null);
    const leftOut = missing === -1 ? labels.length : missing;
    const cost = found.reduce((sum, place) => sum + (place?.cost ?? 0), 0);
    if (leftOut > least.leftOut || (leftOut === least.leftOut && cost < least.cost)) {
      least = { leftOut, cost };
      best = found;
    }
    if (missing === -1) break;
    order = [missing, ...order.filter(index => index !== missing)];
  }
  return best.map(place => (place === null ? null : { x: place.x, y: place.y, line: place.line }));
}
