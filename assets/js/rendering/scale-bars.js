/**
 * @fileoverview The scale bar of a tissue: a line of a round length in
 * micrometers, with its length over it, in the bottom left corner of each
 * pane whose cells lie at places of a known length (`data/tissue.js`).
 *
 * A bar is true only where one length on the screen is one length
 * everywhere in the pane: the plane of a two-dimensional layout, looked at
 * straight down (`flatUnitLength`). In every other view of it the bar is
 * hidden.
 *
 * On the screen the bars are page elements placed on every drawn frame, as
 * the centroid labels are (`centroid-labels.js`), so a bar follows a zoom as
 * the cells do. A figure draws the same bar from the same rule
 * (`app/ui/modules/figure-export/components/scale-bar.js`).
 *
 * @module rendering/scale-bars
 */

/** The share of a pane's shorter side a bar takes at most. */
export const SCALE_BAR_SHARE = 0.2;

/**
 * How many pixels one unit of the plane z = 0 is long, the same everywhere
 * in the pane; 0 where the plane is not looked at straight down.
 *
 * @param {ArrayLike<number>} mvpMatrix - the pane's, column-major
 * @param {number} width - of the pane, in the pixels counted
 * @param {number} height
 * @returns {number}
 */
export function flatUnitLength(mvpMatrix, width, height) {
  const depth = mvpMatrix[15];
  if (mvpMatrix[3] !== 0 || mvpMatrix[7] !== 0 || !(depth > 0)) return 0;
  return Math.hypot(mvpMatrix[0] * width, mvpMatrix[1] * height) / (2 * depth);
}

/** The units a length is written in, from the longest: its micrometers and its name. */
const UNITS = Object.freeze([[1e6, 'm'], [1e3, 'mm'], [1, 'µm'], [1e-3, 'nm']]);

/**
 * The longest bar of 1, 2 or 5 times a power of ten micrometers that fits.
 *
 * @param {number} pixelsPerMicrometer
 * @param {number} room - pixels
 * @returns {{length: number, text: string}|null} its length in pixels and in
 *   words; null where nothing is measured
 */
export function scaleBarOf(pixelsPerMicrometer, room) {
  const most = room / pixelsPerMicrometer;
  if (!(pixelsPerMicrometer > 0) || !(most > 0) || !Number.isFinite(most)) return null;
  const power = Math.floor(Math.log10(most) + 1e-9);
  const step = [5, 2, 1].find(each => each * 10 ** power <= most * (1 + 1e-9)) ?? 1;
  const micrometers = step * 10 ** power;
  const [unit, name] = UNITS.find(([each]) => micrometers >= each * (1 - 1e-9)) ?? UNITS[UNITS.length - 1];
  return { length: micrometers * pixelsPerMicrometer, text: `${Number((micrometers / unit).toPrecision(1))} ${name}` };
}

/** How far a bar stands from the corner of its pane (CSS px). */
const INSET = 16;

/** How far it stands from what covers the plot's foot, where the layer ends (`#scale-bar-layer`). */
const FOOT_GAP = 6;

/**
 * @param {object} options
 * @param {HTMLElement|null|undefined} options.layer - holds the bars
 * @param {Float32Array} options.mvpMatrix - of the pane being drawn, rewritten in place by the viewer
 * @param {() => ReadonlyMap<string, string>} options.getLayoutKeys - the layout each view shows
 */
export function createScaleBars({ layer, mvpMatrix, getLayoutKeys }) {
  /** Units of the drawn space a micrometer is, by the key of the layout. @type {ReadonlyMap<string, number>} */
  let lengths = new Map();
  /** Each view's pane as last drawn, and its bar as last shown. @type {Map<string, any>} */
  const shown = new Map();

  /** How long a micrometer is in the space a layout is drawn in; null where its panes have no bar. */
  const lengthOf = layoutKey => lengths.get(layoutKey) ?? null;

  function createBar() {
    const bar = layer.ownerDocument.createElement('div');
    bar.className = 'scale-bar';
    bar.setAttribute('role', 'img');
    const text = layer.ownerDocument.createElement('span');
    const line = layer.ownerDocument.createElement('span');
    line.className = 'scale-bar-line';
    bar.append(text, line);
    layer.appendChild(bar);
    return { bar, text, line };
  }

  function hide(view) {
    if (view.elements !== null && !view.elements.bar.hidden) view.elements.bar.hidden = true;
  }

  function write(viewId, view) {
    const perMicrometer = lengthOf(getLayoutKeys().get(viewId)) ?? 0;
    const model = perMicrometer > 0 && view.unit > 0 ? scaleBarOf(view.unit * perMicrometer, view.room) : null;
    if (model === null) {
      hide(view);
      return;
    }
    view.elements ??= createBar();
    const { bar, text, line } = view.elements;
    if (view.text !== model.text) {
      view.text = model.text;
      text.textContent = model.text;
      bar.setAttribute('aria-label', `Scale bar: ${model.text}`);
    }
    if (view.length !== model.length) {
      view.length = model.length;
      line.style.width = `${model.length}px`;
    }
    if (view.shownLeft !== view.left || view.shownTop !== view.top) {
      view.shownLeft = view.left;
      view.shownTop = view.top;
      bar.style.left = `${view.left}px`;
      bar.style.top = `min(${view.top}px, 100% - ${FOOT_GAP}px)`;
    }
    if (bar.hidden) bar.hidden = false;
  }

  return {
    /**
     * Which layouts are a tissue of a known length, whole.
     *
     * @param {ReadonlyMap<string, number>} next - units of the drawn space a micrometer is, by layout key
     */
    publish(next) {
      for (const [layoutKey, length] of next) {
        if (typeof layoutKey !== 'string' || !(Number.isFinite(length) && length > 0)) throw new TypeError('A scale bar needs the length of a micrometer in the drawn space, by layout key.');
      }
      lengths = new Map(next);
      for (const [viewId, view] of shown) if (view.presented) write(viewId, view);
    },

    lengthOf,

    /** Place a view's bar in the pane this frame drew it in. */
    place(viewId, pane) {
      if (!layer) return;
      let view = shown.get(viewId);
      if (view === undefined) {
        view = { unit: 0, room: 0, left: 0, top: 0, shownLeft: NaN, shownTop: NaN, text: null, length: NaN, presented: true, elements: null };
        shown.set(viewId, view);
      }
      view.unit = flatUnitLength(mvpMatrix, pane.cssWidth, pane.cssHeight);
      view.room = Math.min(pane.visibleCssWidth, pane.visibleCssHeight) * SCALE_BAR_SHARE;
      view.left = pane.visibleCssLeft + INSET;
      view.top = pane.visibleCssTop + pane.visibleCssHeight - INSET;
      view.presented = true;
      write(viewId, view);
    },

    /**
     * Hide the bar of every view this frame shows no pane of, and forget the
     * views that are gone.
     *
     * @param {ReadonlyArray<string>} viewIds - the views it shows
     */
    keepOnly(viewIds) {
      for (const [viewId, view] of shown) {
        if (viewIds.includes(viewId)) continue;
        view.presented = false;
        hide(view);
        if (!getLayoutKeys().has(viewId)) {
          view.elements?.bar.remove();
          shown.delete(viewId);
        }
      }
    },

    retire() {
      for (const view of shown.values()) view.elements?.bar.remove();
      shown.clear();
      lengths = new Map();
    },
  };
}
