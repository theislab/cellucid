/**
 * @fileoverview What a figure's PDF is drawn on, and the outline of a mark as
 * a PDF writes one.
 *
 * @module app/exports/figure/pdf/pdf-canvas
 */

import { PackedStream, pdfNumber } from './pdf-objects.js';
import { IDENTITY, QUARTER } from './svg-values.js';

/** @typedef {import('./svg-values.js').Matrix} Matrix */

/** Decimals of a place in the figure's units (0.01 px is 0.003 mm). */
const PLACES = 2;
/** A place or a length of the figure, in its own units. */
export const placeText = value => pdfNumber(value, PLACES);

/** The box a drawing lies in, grown by each of its places. */
class Bounds {
  constructor() {
    this.x0 = Infinity; this.y0 = Infinity; this.x1 = -Infinity; this.y1 = -Infinity;
  }

  add(x, y) {
    if (x < this.x0) this.x0 = x;
    if (x > this.x1) this.x1 = x;
    if (y < this.y0) this.y0 = y;
    if (y > this.y1) this.y1 = y;
  }
}

/** The outline of a shape, as a PDF writes one, moved by (`dx`, `dy`). */
export class Outline {
  constructor(dx = 0, dy = 0) {
    this.dx = dx;
    this.dy = dy;
    /** Its lines and curves, each a list of its own from where the pen was set down. @type {Array<{parts: string[], strokes: number}>} */
    this.lines = [];
    this.bounds = new Bounds();
  }

  at(x, y) {
    this.bounds.add(x + this.dx, y + this.dy);
    return `${placeText(x + this.dx)} ${placeText(y + this.dy)}`;
  }

  /** Adds to the line the pen is on; `strokes`: how many turns an area could lie between. */
  draw(part, strokes) {
    const line = this.lines[this.lines.length - 1];
    line.parts.push(part);
    line.strokes += strokes;
  }

  move(x, y) { this.lines.push({ parts: [`${this.at(x, y)} m`], strokes: 0 }); }

  line(x, y) { this.draw(`${this.at(x, y)} l`, 1); }

  curve(x1, y1, x2, y2, x, y) { this.draw(`${this.at(x1, y1)} ${this.at(x2, y2)} ${this.at(x, y)} c`, 2); }

  close() { this.draw('h', 0); }

  rect(x, y, width, height, rx, ry) {
    if (rx === 0 || ry === 0) {
      this.bounds.add(x + width + this.dx, y + height + this.dy);
      this.lines.push({ parts: [`${this.at(x, y)} ${placeText(width)} ${placeText(height)} re`], strokes: 4 });
      return;
    }
    const [a, b] = [Math.min(rx, width / 2), Math.min(ry, height / 2)];
    const [ka, kb] = [a * (1 - QUARTER), b * (1 - QUARTER)];
    const [right, bottom] = [x + width, y + height];
    this.move(x + a, y);
    this.line(right - a, y);
    this.curve(right - ka, y, right, y + kb, right, y + b);
    this.line(right, bottom - b);
    this.curve(right, bottom - kb, right - ka, bottom, right - a, bottom);
    this.line(x + a, bottom);
    this.curve(x + ka, bottom, x, bottom - kb, x, bottom - b);
    this.line(x, y + b);
    this.curve(x, y + kb, x + ka, y, x + a, y);
    this.close();
  }

  ellipse(cx, cy, rx, ry) {
    const [a, b] = [rx * QUARTER, ry * QUARTER];
    this.move(cx + rx, cy);
    this.curve(cx + rx, cy + b, cx + a, cy + ry, cx, cy + ry);
    this.curve(cx - a, cy + ry, cx - rx, cy + b, cx - rx, cy);
    this.curve(cx - rx, cy - b, cx - a, cy - ry, cx, cy - ry);
    this.curve(cx + a, cy - ry, cx + rx, cy - b, cx + rx, cy);
    this.close();
  }

  /** Whether any of it holds an area: a PDF fills a straight line as wide as a pixel, an SVG not at all. */
  get filled() {
    const { x0, y0, x1, y1 } = this.bounds;
    return x1 > x0 && y1 > y0 && this.lines.some(({ strokes }) => strokes > 1);
  }

  /** The outline, or what of it holds an area. */
  written(filledOnly) {
    if (filledOnly && !this.filled) return '';
    return this.lines.filter(({ strokes }) => strokes > (filledOnly ? 1 : 0)).map(({ parts }) => parts.join('\n')).join('\n');
  }
}

/**
 * What the file draws on: its page, or a form of it (a group with an opacity
 * of its own). What was set last is remembered, so it is written on change.
 */
export class Canvas {
  /** @param {Matrix} [onPage] - From its own units to the page's points */
  constructor(onPage = IDENTITY) {
    this.stream = new PackedStream();
    this.onPage = onPage;
    /** @type {Array<Record<string, string>>} */
    this.saved = [];
    /** @type {Record<string, string>} */
    this.set = {};
    this.bounds = new Bounds();
  }

  add(text) { this.stream.add(text); }

  /** Writes `text` where `name` was set to something else. */
  setTo(name, text) {
    if (this.set[name] === text) return;
    this.set[name] = text;
    this.add(text);
  }

  save() {
    this.saved.push({ ...this.set });
    this.add('q');
  }

  restore() {
    this.set = /** @type {Record<string, string>} */ (this.saved.pop());
    this.add('Q');
  }
}
