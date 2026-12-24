/**
 * @fileoverview Keeps a plot as high as its rows need at the panel's width: a
 * plot type that says that room (`panelRoom` of its definition) is given it,
 * with that of the title written on it, and laid out anew when the panel is
 * made wider or narrower. A plot of any other type, and one that asks for
 * none (null), fills the room it has.
 *
 * In the next frame: made higher inside the observer's own delivery, the
 * plot would change the size it has just reported, which the browser raises
 * as an error of the page ("ResizeObserver loop completed with undelivered
 * notifications"). A layout that brings a scrollbar takes its width from the
 * panel, and one that sends it away gives it back: such a change is left, or
 * two layouts would follow each other without end.
 *
 * In the expanded view a plot fills what the view gives it, and its room is
 * the least it is drawn at (`leastSize`): past the view's room it scrolls.
 *
 * @module analysis/ui/components/plot-room
 */

import { roomWithTitle, withSubtitle } from '../../plots/plot-names.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';

/** No browser's scrollbar is wider, in px. */
const WIDEST_SCROLLBAR = 20;

/** The width of a panel laid out nowhere yet: its usual one, in px. */
const USUAL_WIDTH = 260;

/** The room a plot has across, in px: what its host's parent has inside its padding, less the host's border; 0 where it is laid out nowhere. */
function roomAcross(host) {
  const around = host.parentElement;
  if (around === null || around.clientWidth === 0) return 0;
  const [outer, own] = [getComputedStyle(around), getComputedStyle(host)];
  return [outer.paddingLeft, outer.paddingRight, own.borderLeftWidth, own.borderRightWidth].reduce((room, px) => room - (parseFloat(px) || 0), around.clientWidth);
}

/** Whether a drawing may say what room it takes; any other fills the room it has. */
const saysRoom = (drawing, expanded) => 'plotType' in drawing && PlotRegistry.get(drawing.plotType)?.[expanded ? 'leastSize' : 'panelRoom'] !== undefined;

/** The room each drawing was found to take last, and in what: a preview is given its plot's room before the draw, and stands in it after. @type {WeakMap<Object, {width: number, expanded: boolean, room: {height: number, minWidth: number}|null}>} */
const found = new WeakMap();

/**
 * The room a drawing that says it takes in a panel of a width, or the least it
 * takes in an expanded view, in px; null for one that fills the room it has.
 *
 * @param {import('../../plots/plot-picture.js').FigureDrawing} drawing
 * @param {number} width
 * @param {boolean} expanded
 * @returns {{height: number, minWidth: number}|null} `minWidth`: the narrowest it is drawn, 0 for any
 */
function roomOfDrawing(drawing, width, expanded) {
  const before = found.get(drawing);
  if (before?.width === width && before.expanded === expanded) return before.room;
  const { plotType, pageData, options } = drawing;
  const type = PlotRegistry.get(plotType);
  const drawnWith = withSubtitle(type, pageData, PlotRegistry.mergeOptions(plotType, options ?? {}));
  const room = roomWithTitle(drawnWith, width, box => {
    if (!expanded) {
      const asked = type.panelRoom(pageData, box, drawnWith);
      return asked === null ? null : { minWidth: 0, ...asked };
    }
    const least = type.leastSize(pageData, { ...box, height: 1 }, drawnWith);
    return { height: Math.ceil(least.height), minWidth: least.width > width ? Math.ceil(least.width) : 0 };
  });
  found.set(drawing, { width, expanded, room });
  return room;
}

/**
 * The room a preview takes in the panel its host stands in, before it is drawn; null for one that has the height it is
 * given.
 *
 * @param {HTMLElement} host
 * @param {import('./plot-panel.js').PlotDrawing} drawing
 */
export const previewRoom = (host, drawing) => (saysRoom(drawing, false) ? roomOfDrawing(drawing, roomAcross(host) || USUAL_WIDTH, false) : null);

/**
 * @param {{expanded?: boolean}} [how] - `expanded`: of the expanded view, not of a preview
 * @returns {{stand: (host: HTMLElement, drawing: import('./plot-panel.js').PlotDrawing) => void, stop: () => void}}
 *   `stand(host, drawing)`: `host` has the room the drawing takes, now and as its panel changes; `stop()`: no longer
 */
export function createPlotRoom({ expanded = false } = {}) {
  /** @type {{host: HTMLElement, drawing: Object, laidOutAt: number, before: number|null, frame: number|null, observer: ResizeObserver}|null} */
  let watch = null;

  function stop() {
    if (watch === null) return;
    watch.observer.disconnect();
    if (watch.frame !== null) cancelAnimationFrame(watch.frame);
    watch = null;
  }

  function layOut() {
    watch.frame = null;
    const { host, drawing } = watch;
    // The expanded view is gone once it is closed.
    if (expanded && !host.isConnected) return stop();
    const width = roomAcross(host);
    if (width <= 0) return;
    const room = roomOfDrawing(drawing, width, expanded);
    watch.before = watch.laidOutAt;
    watch.laidOutAt = width;
    host.style[expanded ? 'minHeight' : 'height'] = room === null ? '' : `${room.height}px`;
    host.style.minWidth = (room?.minWidth ?? 0) === 0 ? '' : `${room.minWidth}px`;
  }

  function follow() {
    if (watch === null || watch.frame !== null) return;
    const now = roomAcross(watch.host);
    if (now === watch.laidOutAt) return;
    if (now === watch.before && Math.abs(now - watch.laidOutAt) <= WIDEST_SCROLLBAR) return;
    watch.frame = requestAnimationFrame(layOut);
  }

  return {
    stand(host, drawing) {
      if (!saysRoom(drawing, expanded)) {
        stop();
        if (expanded) Object.assign(host.style, { minHeight: '', minWidth: '' });
        return;
      }
      if (watch?.host !== host) {
        stop();
        watch = { host, drawing, laidOutAt: 0, before: null, frame: null, observer: new ResizeObserver(follow) };
        watch.observer.observe(host.parentElement);
      }
      if (watch.frame !== null) cancelAnimationFrame(watch.frame);
      watch.drawing = drawing;
      layOut();
      watch.before = null;
    },
    stop,
  };
}
