/**
 * @fileoverview What an SVG's attributes say, as numbers: its tags, colors,
 * lengths, transforms and paths.
 *
 * Only what the app writes is read (its own figures, Plotly's and the figure
 * page's). Anything else fails with its name: a figure's file never leaves a
 * mark out without a word.
 *
 * @module app/exports/figure/pdf/svg-values
 */

import { bytesOfHex } from '../../../../utils/hex-color.js';

/** @typedef {[number, number, number, number, number, number]} Matrix - x' = a x + c y + e, y' = b x + d y + f */

/** @type {Matrix} */
export const IDENTITY = [1, 0, 0, 1, 0, 0];

/** Something an SVG says that no PDF is written of. */
export function unread(what) {
  return Object.assign(new Error(`The figure's PDF does not know ${what}`), { code: 'figure-pdf-unread' });
}

/** The matrix that applies `inner` first, then `outer`. */
export function times(outer, inner) {
  const [a, b, c, d, e, f] = outer;
  const [g, h, i, j, k, l] = inner;
  return /** @type {Matrix} */ ([a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f]);
}

const ENTITIES = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' });

/** Text as it reads, its entities resolved. */
export function plainText(text) {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (entity, hex, decimal, name) => {
    if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
    if (decimal !== undefined) return String.fromCodePoint(Number(decimal));
    const character = ENTITIES[name];
    if (character === undefined) throw unread(`the character ${entity}`);
    return character;
  });
}

/**
 * What an SVG may ask of a mark and this file does not draw, with the values
 * that ask nothing: any other fails, so a drawing is never short of a halo, a
 * mask or an arrowhead without a word.
 */
const NOTHING = Object.freeze(['none', 'normal', 'auto', '0', '0px', 'inherit', 'initial']);
const NOT_DRAWN = Object.freeze(new Set([
  'filter', 'mask', 'marker', 'marker-start', 'marker-mid', 'marker-end', 'mix-blend-mode', 'paint-order', 'vector-effect', 'letter-spacing', 'word-spacing',
  'text-decoration', 'text-shadow', 'text-transform', 'textLength', 'baseline-shift', 'writing-mode', 'rotate', 'transform-origin', 'spreadMethod', 'clipPathUnits',
]));

const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** A tag's attributes, its `style` read over them. */
export function attributesOf(tag) {
  /** @type {Record<string, string>} */
  const attributes = {};
  ATTRIBUTE.lastIndex = 0;
  for (let match = ATTRIBUTE.exec(tag); match !== null; match = ATTRIBUTE.exec(tag)) attributes[match[1]] = match[2] ?? match[3];
  const { style } = attributes;
  if (style !== undefined) {
    for (const rule of plainText(style).split(';')) {
      const colon = rule.indexOf(':');
      if (colon > 0) attributes[rule.slice(0, colon).trim()] = rule.slice(colon + 1).trim();
    }
  }
  for (const name in attributes) if (NOT_DRAWN.has(name) && !NOTHING.includes(attributes[name])) throw unread(`"${name}: ${attributes[name]}"`);
  return attributes;
}

/** A length in the SVG's own units, `size` the text's size where the length is in ems. */
export function lengthOf(text, size = 0) {
  const match = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(px|em|)\s*$/i.exec(text);
  if (match === null) throw unread(`the length "${text}"`);
  return Number(match[1]) * (match[2] === 'em' ? size : 1);
}

/** A share: a number, or a percentage. */
export function shareOf(text) {
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value)) throw unread(`the share "${text}"`);
  return text.trim().endsWith('%') ? value / 100 : value;
}

const NAMED = Object.freeze({ black: [0, 0, 0], white: [255, 255, 255] });
const CLEAR = Object.freeze({ rgb: Object.freeze([0, 0, 0]), alpha: 0 });

/** @typedef {{rgb: readonly number[], alpha: number}} Color - Its channels of 255, and its opacity */
/** @type {Map<string, Color>} colors read before, by their text: a drawing writes few of them many times */
const colorsRead = new Map();
/** Colors remembered at once: a scatter colored by a value writes one a point. */
const COLORS_REMEMBERED = 4096;

/** @returns {Color} */
export function colorOf(text) {
  let color = colorsRead.get(text);
  if (color === undefined) {
    color = readColor(text.trim().toLowerCase());
    if (colorsRead.size >= COLORS_REMEMBERED) colorsRead.clear();
    colorsRead.set(text, color);
  }
  return color;
}

function readColor(text) {
  if (text === 'transparent') return CLEAR;
  // An opacity in the digits (`#rrggbbaa`), which no figure writes, is told by name: `bytesOfHex` leaves it out.
  const bytes = text.length <= '#rrggbb'.length ? bytesOfHex(text) : null;
  if (bytes !== null) return { rgb: bytes, alpha: 1 };
  const call = /^rgba?\(([^)]*)\)$/.exec(text);
  if (call !== null) {
    const values = call[1].split(/[\s,/]+/).filter(part => part !== '');
    if (values.length === 3 || values.length === 4) {
      return {
        rgb: values.slice(0, 3).map(value => (value.endsWith('%') ? shareOf(value) * 255 : Number(value))),
        alpha: values[3] === undefined ? 1 : shareOf(values[3]),
      };
    }
  }
  if (NAMED[text] !== undefined) return { rgb: NAMED[text], alpha: 1 };
  throw unread(`the color "${text}"`);
}

/** The id a `url(#…)` names, or `null`. */
export function idIn(text) {
  return /^\s*url\(\s*["']?#([^"')]+)/.exec(text)?.[1] ?? null;
}

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
/** The numbers in a text, in order. */
export const numbersIn = text => (text.match(NUMBER) ?? []).map(Number);

/** The matrix of a `transform`. @returns {Matrix} */
export function matrixOf(text) {
  /** @type {Matrix} */
  let matrix = IDENTITY;
  for (const [, name, values] of text.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const [a = 0, b, c, d, e, f] = numbersIn(values);
    if (name === 'translate') matrix = times(matrix, [1, 0, 0, 1, a, b ?? 0]);
    else if (name === 'scale') matrix = times(matrix, [a, 0, 0, b ?? a, 0, 0]);
    else if (name === 'matrix') matrix = times(matrix, [a, b, c, d, e, f]);
    else if (name === 'rotate') {
      const angle = (a * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const [x, y] = [b ?? 0, c ?? 0];
      matrix = times(matrix, [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y]);
    } else throw unread(`the transform "${name}"`);
  }
  return matrix;
}

/** How far a quarter of a circle's curve reaches, in radii (its best cubic). */
export const QUARTER = 0.5522847498;

/**
 * An elliptic arc as cubic curves (SVG 1.1, F.6), each no longer than a
 * quarter: `curve(x1, y1, x2, y2, x, y)` for each.
 */
function arcTo(x0, y0, rx, ry, turned, large, sweep, x, y, curve) {
  if (x0 === x && y0 === y) return;
  const phi = (turned * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const halfX = (cos * (x0 - x) + sin * (y0 - y)) / 2;
  const halfY = (-sin * (x0 - x) + cos * (y0 - y)) / 2;
  let [a, b] = [Math.abs(rx), Math.abs(ry)];
  if (a === 0 || b === 0) { curve(x0, y0, x, y, x, y); return; }
  // Radii too short to reach the end are made just long enough.
  const reach = (halfX * halfX) / (a * a) + (halfY * halfY) / (b * b);
  if (reach > 1) { a *= Math.sqrt(reach); b *= Math.sqrt(reach); }
  const under = a * a * halfY * halfY + b * b * halfX * halfX;
  const root = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (a * a * b * b - under) / under));
  const [cxt, cyt] = [(root * a * halfY) / b, (-root * b * halfX) / a];
  const [cx, cy] = [cos * cxt - sin * cyt + (x0 + x) / 2, sin * cxt + cos * cyt + (y0 + y) / 2];
  const start = Math.atan2((halfY - cyt) / b, (halfX - cxt) / a);
  let span = Math.atan2((-halfY - cyt) / b, (-halfX - cxt) / a) - start;
  if (sweep && span < 0) span += 2 * Math.PI;
  if (!sweep && span > 0) span -= 2 * Math.PI;
  const pieces = Math.max(1, Math.ceil(Math.abs(span) / (Math.PI / 2) - 1e-6));
  const step = span / pieces;
  const bow = (4 / 3) * Math.tan(step / 4);
  const at = (u, v) => [cos * a * u - sin * b * v + cx, sin * a * u + cos * b * v + cy];
  for (let i = 0; i < pieces; i += 1) {
    const [from, to] = [start + i * step, start + (i + 1) * step];
    const [c0, s0, c1, s1] = [Math.cos(from), Math.sin(from), Math.cos(to), Math.sin(to)];
    const [x1, y1] = at(c0 - bow * s0, s0 + bow * c0);
    const [x2, y2] = at(c1 + bow * s1, s1 - bow * c1);
    const [x3, y3] = i === pieces - 1 ? [x, y] : at(c1, s1);
    curve(x1, y1, x2, y2, x3, y3);
  }
}

/** How many numbers each path command takes. */
const TAKES = Object.freeze({ M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 });
const PATH_PART = /([MLHVCSQTAZ])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/gi;
/** An arc's two flags may stand against the number after them ("011.5"). */
const ARC_PART = /\s*,?\s*(?:([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*,?\s*([01])\s*,?\s*([01])\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?))/iy;

/**
 * Walks a path's data as moves, lines and cubic curves, in absolute places.
 *
 * @param {string} data
 * @param {{move: (x: number, y: number) => void, line: (x: number, y: number) => void,
 *   curve: (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => void, close: () => void}} pen
 */
export function walkPath(data, pen) {
  let command = '';
  let [x, y, startX, startY] = [0, 0, 0, 0];
  // The last curve's second control point, which a smooth curve after it mirrors.
  let [mirrorX, mirrorY, mirrored] = [0, 0, ''];
  const numbers = [];
  PATH_PART.lastIndex = 0;
  const run = () => {
    const kind = command.toUpperCase();
    const relative = command !== kind;
    const [dx, dy] = relative ? [x, y] : [0, 0];
    const n = numbers;
    const before = mirrored;
    mirrored = '';
    if (kind === 'M') {
      [x, y] = [n[0] + dx, n[1] + dy];
      [startX, startY] = [x, y];
      pen.move(x, y);
      command = relative ? 'l' : 'L';
    } else if (kind === 'L') pen.line(x = n[0] + dx, y = n[1] + dy);
    else if (kind === 'H') pen.line(x = n[0] + dx, y);
    else if (kind === 'V') pen.line(x, y = n[0] + dy);
    else if (kind === 'C' || kind === 'S') {
      const [x1, y1] = kind === 'C' ? [n[0] + dx, n[1] + dy] : before === 'C' ? [2 * x - mirrorX, 2 * y - mirrorY] : [x, y];
      const at = kind === 'C' ? 2 : 0;
      [mirrorX, mirrorY, mirrored] = [n[at] + dx, n[at + 1] + dy, 'C'];
      pen.curve(x1, y1, mirrorX, mirrorY, x = n[at + 2] + dx, y = n[at + 3] + dy);
    } else if (kind === 'Q' || kind === 'T') {
      const [qx, qy] = kind === 'Q' ? [n[0] + dx, n[1] + dy] : before === 'Q' ? [2 * x - mirrorX, 2 * y - mirrorY] : [x, y];
      const at = kind === 'Q' ? 2 : 0;
      const [toX, toY] = [n[at] + dx, n[at + 1] + dy];
      pen.curve(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), toX + (2 / 3) * (qx - toX), toY + (2 / 3) * (qy - toY), toX, toY);
      [mirrorX, mirrorY, mirrored] = [qx, qy, 'Q'];
      [x, y] = [toX, toY];
    } else if (kind === 'A') {
      const [toX, toY] = [n[5] + dx, n[6] + dy];
      arcTo(x, y, n[0], n[1], n[2], n[3] === 1, n[4] === 1, toX, toY, (x1, y1, x2, y2, x3, y3) => pen.curve(x1, y1, x2, y2, x3, y3));
      [x, y] = [toX, toY];
    }
    numbers.length = 0;
  };
  for (;;) {
    if (command === 'A' || command === 'a') {
      ARC_PART.lastIndex = PATH_PART.lastIndex;
      const arc = ARC_PART.exec(data);
      if (arc !== null) {
        numbers.push(...arc.slice(1).map(Number));
        PATH_PART.lastIndex = ARC_PART.lastIndex;
        run();
        continue;
      }
    }
    const part = PATH_PART.exec(data);
    if (part === null) {
      if (numbers.length > 0) throw unread(`the path "${data.slice(0, 40)}"`);
      break;
    }
    if (part[1] !== undefined) {
      if (numbers.length > 0) throw unread(`the path "${data.slice(0, 40)}"`);
      command = part[1];
      if (command === 'Z' || command === 'z') {
        pen.close();
        [x, y, mirrored] = [startX, startY, ''];
      }
    } else {
      numbers.push(Number(part[2]));
      const takes = TAKES[command.toUpperCase()];
      if (takes === undefined || takes === 0) throw unread(`the path "${data.slice(0, 40)}"`);
      if (numbers.length === takes) run();
    }
  }
}
