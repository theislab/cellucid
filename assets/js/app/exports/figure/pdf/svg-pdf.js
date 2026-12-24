/**
 * @fileoverview A figure's SVG as a PDF file: the same drawing, on a page of
 * the figure's size, its marks as curves and its text as text.
 *
 * The SVG is read from its start to its end, once, a tag at a time, and drawn
 * as it is read, so a drawing of many marks costs time and never memory for
 * itself. What the SVG draws with is what the app's figures, Plotly and the
 * figure page write (`svg-values.js`); a tag, a color or a unit outside that
 * fails with its name, for a file never leaves a mark out without a word.
 *
 * - The page is the SVG's size in points; its units are scaled to it.
 * - An opacity of a group, or of a mark with a fill and an outline, is one of
 *   the two together, as in SVG: they are drawn as a form of their own. Marks
 *   that are alike share one form.
 * - A gradient is a shading of the file, one with clear stops with a mask.
 * - Text is set in the file's own fonts, a run where the SVG has one
 *   (`pdf-text.js`).
 *
 * @module app/exports/figure/pdf/svg-pdf
 */

import { Canvas, Outline, placeText } from './pdf-canvas.js';
import { PdfFile, packed, pdfNumber, pdfText } from './pdf-objects.js';
import { PdfFonts, TextRuns, baselineOf, turnOf } from './pdf-text.js';
import { pdfPicture } from './png-picture.js';
import { attributesOf, colorOf, idIn, IDENTITY, lengthOf, matrixOf, numbersIn, plainText, shareOf, times, unread, walkPath } from './svg-values.js';
import { bytesOfBase64 } from '../../../../utils/byte-text.js';

/** @typedef {import('./svg-values.js').Matrix} Matrix */

/** Points of a PDF per CSS px and per millimetre. */
const POINTS = Object.freeze({ px: 72 / 96, '': 72 / 96, mm: 72 / 25.4, pt: 1 });
/** Pixels a point of a print shows: 300 an inch. */
const PRINTED = 300 / 72;
/** The largest step between two opacities that no one sees along a line. */
const EVEN = 1 / 64;
/** What a group of the SVG hands to what it holds. */
const START = Object.freeze({
  fill: 'black', stroke: 'none', 'fill-opacity': '1', 'stroke-opacity': '1', 'stroke-width': '1', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-miterlimit': '4',
  'stroke-dasharray': 'none', 'stroke-dashoffset': '0', 'fill-rule': 'nonzero', 'font-size': '16', 'font-family': '', 'font-weight': '400', 'font-style': 'normal', 'text-anchor': 'start',
  'dominant-baseline': 'auto', 'white-space': 'normal', 'xml:space': 'default', visibility: 'visible', 'image-rendering': 'auto',
});
const INHERITED = Object.freeze(Object.keys(START));
const CAPS = Object.freeze({ butt: 0, round: 1, square: 2 });
const JOINS = Object.freeze({ miter: 0, round: 1, bevel: 2 });
/** Tags that draw nothing themselves, and what they hold with them. */
const SILENT = Object.freeze(new Set(['title', 'desc', 'metadata']));
/** How far a slanted text leans, where the SVG asks for italics: the font's own italic leans 12 degrees. */
const SLANT = Math.tan((12 * Math.PI) / 180);

const six = matrix => matrix.map(value => pdfNumber(value, 6)).join(' ');
const share = value => pdfNumber(value, 4);
const rgbText = rgb => rgb.map(value => share(value / 255)).join(' ');
const isShift = ([a, b, c, d]) => a === 1 && b === 0 && c === 0 && d === 1;

/**
 * A figure's PDF while its SVG is read.
 */
class Drawing {
  /**
   * @param {(face: import('./pdf-text.js').FaceName) => Promise<Uint8Array>} faceOf
   * @param {(run: string, face: import('./pdf-text.js').FaceName) => import('./pdf-text.js').DrawnRun} pictureOf
   */
  constructor(faceOf, pictureOf) {
    this.pdf = new PdfFile();
    this.fonts = new PdfFonts(this.pdf, faceOf, pictureOf);
    this.resources = this.pdf.reserve();
    this.page = new Canvas();
    this.canvas = this.page;
    /** What waits for the browser to pack it (pictures, forms), each to write itself when the SVG is read. @type {Array<Promise<() => void>>} */
    this.later = [];
    /** What the resources name, by kind: a name to an object. @type {Record<string, Map<string, string>>} */
    this.named = { ExtGState: new Map(), Pattern: new Map(), Shading: new Map(), XObject: new Map(), Font: new Map() };
    this.gradients = new Map();
    this.clips = new Map();
    /** Forms and pictures made before, by what they draw. @type {Map<string, string>} */
    this.made = new Map();
    /** A number for each picture of a run of text, by which the same run is drawn once. @type {Map<object, number>} */
    this.runs = new Map();
    /** @type {Array<{tag: string, style: Record<string, string>, matrix: Matrix, leave: (() => void)|null}>} */
    this.open = [];
    this.style = /** @type {Record<string, string>} */ (START);
    /** From the units of what is drawn now to the canvas it is drawn on. @type {Matrix} */
    this.matrix = IDENTITY;
    this.size = null;
    this.silent = 0;
    this.defining = null;
    this.text = null;
    this.title = '';
    this.record = '';
    this.gathering = null;
  }

  /** The name of a resource, made on first use. */
  name(kind, key, body) {
    const { named, made } = this;
    const known = made.get(`${kind} ${key}`);
    if (known !== undefined) return known;
    const name = `${kind[0]}${named[kind].size + 1}`;
    named[kind].set(name, body());
    made.set(`${kind} ${key}`, name);
    return name;
  }

  // ---------------------------------------------------------------- the SVG's tags

  /** A tag that opens (and closes, where `whole`). */
  start(tag, source, whole) {
    if (this.silent > 0) { if (!whole) this.silent += 1; return; }
    if (this.defining !== null) { this.define(tag, attributesOf(source)); if (!whole) this.open.push({ tag, style: this.style, matrix: this.matrix, leave: null }); return; }
    if (SILENT.has(tag)) {
      if (!whole) { this.silent = 1; if (this.gathering === null) this.gathering = { tag, text: '' }; }
      return;
    }
    const attributes = attributesOf(source);
    if (attributes.display === 'none') { if (!whole) this.silent = 1; return; }
    if (tag === 'svg') { this.startPage(attributes); this.push(tag, attributes, null, IDENTITY); return; }
    if (tag === 'defs') { if (!whole) this.push(tag, attributes, null, IDENTITY); return; }
    if (tag === 'clipPath' || tag === 'linearGradient' || tag === 'radialGradient') {
      this.defining = { tag, attributes, depth: this.open.length, stops: [], outline: new Outline() };
      if (whole) this.endDefinition();
      else this.open.push({ tag, style: this.style, matrix: this.matrix, leave: null });
      return;
    }
    const style = this.styleOf(attributes);
    if (tag === 'tspan') { if (this.text === null) throw unread('a <tspan> outside a text'); if (!whole) { this.push(tag, attributes, null, IDENTITY); this.text.place(attributes, this.style); } return; }
    const moved = attributes.transform === undefined ? IDENTITY : matrixOf(attributes.transform);
    const clip = attributes['clip-path'] === undefined || attributes['clip-path'] === 'none' ? null : this.clipNamed(attributes['clip-path']);
    const opacity = attributes.opacity === undefined ? 1 : shareOf(attributes.opacity);
    // What no one sees is not in the file: an editor would find it there.
    if (opacity === 0) { if (!whole) this.silent = 1; return; }
    if (tag === 'g') {
      if (whole) return;
      const leave = this.enter(moved, clip, opacity);
      this.push(tag, attributes, leave, moved);
      return;
    }
    if (tag === 'text') {
      if (whole) return;
      const leave = clip === null && opacity === 1 && turnOf(moved) !== null ? null : this.enter(moved, clip, opacity);
      this.push(tag, attributes, leave, leave === null ? IDENTITY : moved);
      this.text = new TextRuns(leave === null ? moved : IDENTITY, attributes, this.style);
      return;
    }
    if (style.visibility === 'hidden') { if (!whole) this.silent = 1; return; }
    if (tag === 'image') this.image(attributes, style, moved, clip, opacity);
    else this.shape(tag, attributes, style, moved, clip, opacity);
    if (!whole) this.silent = 1;
  }

  /** A tag that closes; a promise where a text waits for a face to load. @returns {Promise<void>|void} */
  finish(tag) {
    if (this.silent > 0) {
      this.silent -= 1;
      if (this.silent === 0 && this.gathering !== null) {
        const { tag: gathered, text } = this.gathering;
        if (gathered === 'title' && this.open.length === 1) this.title = plainText(text);
        if (gathered === 'metadata') this.record = text;
        this.gathering = null;
      }
      return;
    }
    const held = this.open.pop();
    if (held === undefined || held.tag !== tag) throw unread(`an SVG whose <${held?.tag ?? ''}> ends as </${tag}>`);
    if (this.defining !== null) {
      if (this.open.length === this.defining.depth) this.endDefinition();
      return;
    }
    const leave = () => {
      held.leave?.();
      this.style = held.style;
      this.matrix = held.matrix;
    };
    if (tag !== 'text') { leave(); return; }
    const text = /** @type {TextRuns} */ (this.text);
    this.text = null;
    const draw = () => {
      for (const line of text.lines()) this.drawLine(line, text.turned);
      leave();
    };
    const loads = this.fonts.load(text.lines().flatMap(({ runs }) => runs.map(({ style }) => style)));
    if (loads !== undefined) return loads.then(draw);
    draw();
  }

  /** The text between two tags. */
  words(text) {
    if (this.text !== null && this.silent === 0) this.text.add(plainText(text), this.style);
  }

  push(tag, attributes, leave, moved) {
    this.open.push({ tag, style: this.style, matrix: this.matrix, leave });
    this.style = this.styleOf(attributes);
    this.matrix = this.canvasMatrix ?? times(this.matrix, moved);
    this.canvasMatrix = null;
  }

  /** What `attributes` leave of the style around them. */
  styleOf(attributes) {
    let style = this.style;
    for (const name of INHERITED) {
      const value = attributes[name];
      if (value === undefined || value === 'inherit' || value === style[name]) continue;
      if (style === this.style) style = { ...style };
      style[name] = name === 'font-size' ? String(value.trim().endsWith('%') ? shareOf(value) * Number(this.style[name]) : lengthOf(value, Number(this.style[name]))) : value;
    }
    return style;
  }

  /** @param {Record<string, string>} attributes - The `<svg>`'s */
  startPage({ width, height, viewBox }) {
    if (this.size !== null) throw unread('an SVG inside an SVG');
    const pointsOf = text => {
      const match = /^([\d.]+)(px|mm|pt|)$/.exec(text ?? '');
      if (match === null) throw unread(`a figure ${text} wide or high`);
      return Number(match[1]) * POINTS[match[2]];
    };
    this.size = { width: pointsOf(width), height: pointsOf(height) };
    const [x, y, across, down] = (viewBox ?? `0 0 ${this.size.width / POINTS.px} ${this.size.height / POINTS.px}`).split(/[\s,]+/).map(Number);
    const [sx, sy] = [this.size.width / across, this.size.height / down];
    this.box = { x, y, width: across, height: down };
    // An SVG runs down from its upper left corner, a PDF's page up from its lower left one.
    this.canvasMatrix = /** @type {Matrix} */ ([sx, 0, 0, -sy, -x * sx, this.size.height + y * sy]);
    this.page.add(`${six(this.canvasMatrix)} cm`);
    this.page.add('4 M');
  }

  // ---------------------------------------------------------------- gradients and clips

  define(tag, attributes) {
    const { defining } = this;
    if (defining.tag === 'clipPath') {
      if (attributes.transform !== undefined) throw unread('a clip with a transform');
      this.outline(tag, attributes, defining.outline);
    } else if (tag === 'stop') {
      const { rgb, alpha } = colorOf(attributes['stop-color'] ?? 'black');
      defining.stops.push({ at: shareOf(attributes.offset ?? '0'), rgb, alpha: alpha * shareOf(attributes['stop-opacity'] ?? '1') });
    } else throw unread(`a <${tag}> in a <${defining.tag}>`);
  }

  endDefinition() {
    const { tag, attributes, stops, outline } = this.defining;
    this.defining = null;
    if (tag === 'clipPath') { this.clips.set(attributes.id, outline.written(true) || '0 0 0 0 re'); return; }
    const place = (name, otherwise) => shareOf(attributes[name] ?? otherwise);
    const line = tag === 'linearGradient'
      ? [place('x1', '0'), place('y1', '0'), place('x2', '100%'), place('y2', '0')]
      : [place('fx', attributes.cx ?? '50%'), place('fy', attributes.cy ?? '50%'), 0, place('cx', '50%'), place('cy', '50%'), place('r', '50%')];
    this.gradients.set(attributes.id, {
      kind: tag === 'linearGradient' ? 2 : 3,
      line,
      ofBox: attributes.gradientUnits !== 'userSpaceOnUse',
      matrix: attributes.gradientTransform === undefined ? IDENTITY : matrixOf(attributes.gradientTransform),
      stops: stops.map((stop, i) => ({ ...stop, at: Math.max(stop.at, ...stops.slice(0, i).map(({ at }) => at)) })),
    });
  }

  clipNamed(reference) {
    const clip = this.clips.get(idIn(reference));
    if (clip === undefined) throw unread(`the clip ${reference} before it is given`);
    return clip;
  }

  /** The shading of a gradient's colors, or of its opacities. */
  shading(gradient, part) {
    const { stops, kind, line } = gradient;
    const valueOf = part === 'alpha' ? stop => share(stop.alpha) : stop => rgbText(stop.rgb);
    const from = (start, end) => `<</FunctionType 2 /Domain [0 1] /C0 [${valueOf(start)}] /C1 [${valueOf(end)}] /N 1>>`;
    // Two stops at one place are a step: the function between them has no width, and is left out.
    const pieces = stops.slice(1).map((stop, i) => ({ body: from(stops[i], stop), from: stops[i].at, to: stop.at })).filter(piece => piece.to > piece.from);
    const [first, last] = [stops[0], stops[stops.length - 1]];
    if (first.at > 0) pieces.unshift({ body: from(first, first), from: 0, to: first.at });
    if (last.at < 1) pieces.push({ body: from(last, last), from: last.at, to: 1 });
    const func = pieces.length === 1 ? pieces[0].body
      : `<</FunctionType 3 /Domain [0 1] /Functions [${pieces.map(({ body }) => body).join(' ')}] /Bounds [${pieces.slice(1).map(({ from }) => pdfNumber(from, 6)).join(' ')}] /Encode [${pieces.map(() => '0 1').join(' ')}]>>`;
    return `<</ShadingType ${kind} /ColorSpace ${part === 'alpha' ? '/DeviceGray' : '/DeviceRGB'} /Coords [${line.map(value => pdfNumber(value, 4)).join(' ')}] /Function ${func} /Extend [true true]>>`;
  }

  // ---------------------------------------------------------------- groups

  /**
   * Draws what follows in its own place, clip and opacity; the function given
   * back ends it.
   */
  enter(moved, clip, opacity) {
    if (opacity < 1) {
      const outer = this.canvas;
      const form = new Canvas(times(outer.onPage, times(this.matrix, moved)));
      form.add('4 M');
      this.canvas = form;
      this.canvasMatrix = IDENTITY;
      return () => {
        this.canvas = outer;
        outer.save();
        if (moved !== IDENTITY) outer.add(`${six(moved)} cm`);
        if (clip !== null) outer.add(`${clip}\nW n`);
        this.alphas(opacity, opacity);
        outer.add(`/${this.form(form, pageBox(form.onPage, this.size))} Do`);
        outer.restore();
      };
    }
    const { canvas } = this;
    if (moved === IDENTITY && clip === null) return null;
    canvas.save();
    if (moved !== IDENTITY) canvas.add(`${six(moved)} cm`);
    if (clip !== null) canvas.add(`${clip}\nW n`);
    return () => canvas.restore();
  }

  /**
   * Has `write` write what `packing` comes to, in the order asked, so a figure's file is the same each time.
   * @template T
   * @param {Promise<T>} packing
   * @param {(packed: T) => void} write
   */
  waitFor(packing, write) {
    const written = packing.then(result => () => write(result));
    // Heard at the file's end, not before.
    written.catch(() => {});
    this.later.push(written);
  }

  /** A canvas as a form of the file, drawn as one. */
  form(canvas, box, entries = '/Group <</S /Transparency /I true>>') {
    const number = this.pdf.reserve();
    this.waitFor(canvas.stream.end(), bytes => {
      this.pdf.stream(`/Type /XObject /Subtype /Form /BBox [${box.map(value => pdfNumber(value, 2)).join(' ')}] ${entries} /Resources ${this.resources} 0 R /Filter /FlateDecode`, bytes, number);
    });
    return this.name('XObject', `form ${number}`, () => `${number} 0 R`);
  }

  alphas(fill, stroke) {
    const [ca, CA] = [share(fill), share(stroke)];
    if (ca === '1' && CA === '1' && this.canvas.set.alphas === undefined) return;
    const name = this.name('ExtGState', `${ca} ${CA}`, () => `<</ca ${ca} /CA ${CA}>>`);
    this.canvas.setTo('alphas', `/${name} gs`);
  }

  // ---------------------------------------------------------------- shapes

  outline(tag, attributes, outline) {
    const at = (name, otherwise = '0') => lengthOf(attributes[name] ?? otherwise);
    if (tag === 'path') walkPath(attributes.d ?? '', outline);
    else if (tag === 'rect') {
      const [width, height] = [at('width'), at('height')];
      if (width > 0 && height > 0) outline.rect(at('x'), at('y'), width, height, at('rx', attributes.ry), at('ry', attributes.rx));
    } else if (tag === 'circle') { if (at('r') > 0) outline.ellipse(at('cx'), at('cy'), at('r'), at('r')); }
    else if (tag === 'ellipse') { if (at('rx') > 0 && at('ry') > 0) outline.ellipse(at('cx'), at('cy'), at('rx'), at('ry')); }
    else if (tag === 'polygon' || tag === 'polyline') {
      const points = numbersIn(attributes.points ?? '');
      for (let i = 0; i + 1 < points.length; i += 2) outline[i === 0 ? 'move' : 'line'](points[i], points[i + 1]);
      if (tag === 'polygon' && points.length > 1) outline.close();
    }
    else if (tag === 'line') { outline.move(at('x1'), at('y1')); outline.line(at('x2'), at('y2')); }
    else throw unread(`the mark <${tag}>`);
  }

  /** What fills or outlines a shape: `null` nothing, else its color or gradient and its opacity. */
  paint(style, of) {
    const text = style[of];
    if (text === 'none' || (of === 'stroke' && lengthOf(style['stroke-width']) === 0)) return null;
    const id = idIn(text);
    const alpha = shareOf(style[`${of}-opacity`]);
    if (id !== null) {
      const gradient = this.gradients.get(id);
      if (gradient === undefined) throw unread(`the gradient ${text} before it is given`);
      return alpha === 0 || gradient.stops.length === 0 ? null : { gradient, alpha };
    }
    const color = colorOf(text);
    return color.alpha * alpha === 0 ? null : { rgb: color.rgb, alpha: color.alpha * alpha };
  }

  shape(tag, attributes, style, moved, clip, opacity) {
    let fill = tag === 'line' ? null : this.paint(style, 'fill');
    const stroke = this.paint(style, 'stroke');
    if (fill === null && stroke === null) return;
    const fading = tag === 'line' ? evenPieces(attributes, stroke, style) : null;
    if (fading !== null) {
      for (const { ends: [x1, y1, x2, y2], alpha, rgb } of fading) {
        const even = Object.assign(Object.create(style), { stroke: `rgb(${rgb.map(value => Math.round(value)).join(',')})`, 'stroke-opacity': String(alpha) });
        this.shape(tag, { x1, y1, x2, y2 }, even, moved, clip, opacity);
      }
      return;
    }
    // A fill and an outline of one opacity together: one form for all that are alike, moved to each one's place.
    if (opacity < 1 && fill !== null && stroke !== null) {
      const { canvas } = this;
      const key = `${tag} ${JSON.stringify([attributes.d, attributes.x, attributes.y, attributes.width, attributes.height, attributes.cx, attributes.cy, attributes.r, attributes.rx, attributes.ry, attributes.points, INHERITED.map(name => style[name])])}`;
      const plain = fill.gradient === undefined && stroke.gradient === undefined;
      let name = plain ? this.made.get(key) : undefined;
      if (name === undefined) {
        const form = new Canvas(times(canvas.onPage, this.matrix));
        form.add('4 M');
        this.canvas = form;
        const outer = this.matrix;
        this.matrix = IDENTITY;
        this.shape(tag, attributes, style, IDENTITY, null, 1);
        this.matrix = outer;
        this.canvas = canvas;
        const wide = lengthOf(style['stroke-width']) * Number(style['stroke-miterlimit']);
        const { x0, y0, x1, y1 } = form.bounds;
        name = this.form(form, [x0 - wide, y0 - wide, x1 + wide, y1 + wide]);
        if (plain) this.made.set(key, name);
      }
      canvas.save();
      if (clip !== null) canvas.add(`${six(moved)} cm\n${clip}\nW n`);
      else if (moved !== IDENTITY) canvas.add(`${six(moved)} cm`);
      this.alphas(opacity, opacity);
      canvas.add(`/${name} Do`);
      canvas.restore();
      return;
    }
    // A shape that is only moved has its places written there, which is shorter than a place of its own.
    const plain = clip === null && isShift(moved) && fill?.gradient === undefined && stroke?.gradient === undefined;
    const outline = plain ? new Outline(moved[4], moved[5]) : new Outline();
    this.outline(tag, attributes, outline);
    if (!outline.filled) fill = null;
    const drawn = fill === null && stroke === null ? '' : outline.written(stroke === null);
    if (drawn === '') return;
    const { canvas } = this;
    const outer = this.matrix;
    const soft = [fill, stroke].some(paint => paint?.gradient?.stops.some(stop => stop.alpha < 1));
    if (!plain || soft) {
      canvas.save();
      if (moved !== IDENTITY) canvas.add(`${six(moved)} cm`);
      if (clip !== null) canvas.add(`${clip}\nW n`);
      this.matrix = times(outer, moved);
    }
    const { bounds } = outline;
    if (canvas !== this.page) { canvas.bounds.add(bounds.x0, bounds.y0); canvas.bounds.add(bounds.x1, bounds.y1); }
    this.alphas((fill?.alpha ?? 1) * opacity, (stroke?.alpha ?? 1) * opacity);
    if (fill !== null) this.setColor(fill, 'fill', bounds);
    if (stroke !== null) { this.setColor(stroke, 'stroke', bounds); this.setLine(style); }
    if (soft) this.setMask(/** @type {{gradient: object}} */ (fill?.gradient === undefined ? stroke : fill).gradient, bounds, stroke === null ? 0 : lengthOf(style['stroke-width']));
    const evenOdd = style['fill-rule'] === 'evenodd' ? '*' : '';
    canvas.add(drawn);
    canvas.add(fill === null ? 'S' : stroke === null ? `f${evenOdd}` : `B${evenOdd}`);
    if (!plain || soft) { canvas.restore(); this.matrix = outer; }
  }

  setColor(paint, of, bounds) {
    const { canvas } = this;
    if (paint.gradient === undefined) { canvas.setTo(of, `${rgbText(paint.rgb)} ${of === 'fill' ? 'rg' : 'RG'}`); return; }
    const matrix = times(times(this.matrix, boxOf(paint.gradient, bounds)), paint.gradient.matrix);
    const body = `<</Type /Pattern /PatternType 2 /Matrix [${six(matrix)}] /Shading ${this.shading(paint.gradient, 'rgb')}>>`;
    const name = this.name('Pattern', body, () => `${this.pdf.object(body)} 0 R`);
    canvas.setTo(of, of === 'fill' ? `/Pattern cs /${name} scn` : `/Pattern CS /${name} SCN`);
  }

  /** The opacity of a gradient's stops, as a mask over the shape. */
  setMask(gradient, { x0, y0, x1, y1 }, wide) {
    const mask = new Canvas();
    const box = [x0 - wide, y0 - wide, x1 + wide, y1 + wide];
    const body = this.shading(gradient, 'alpha');
    const name = this.name('Shading', body, () => `${this.pdf.object(body)} 0 R`);
    mask.add(`${six(times(boxOf(gradient, { x0, y0, x1, y1 }), gradient.matrix))} cm`);
    mask.add(`/${name} sh`);
    const form = /** @type {string} */ (this.named.XObject.get(this.form(mask, box, '/Group <</S /Transparency /CS /DeviceGray /I true>>')));
    const state = this.name('ExtGState', `mask ${form}`, () => `<</SMask <</S /Luminosity /G ${form}>>>>`);
    this.canvas.add(`/${state} gs`);
  }

  setLine(style) {
    const { canvas } = this;
    const [cap, join] = [CAPS[style['stroke-linecap']], JOINS[style['stroke-linejoin']]];
    if (cap === undefined || join === undefined) throw unread(`a line's end "${style['stroke-linecap']}" or corner "${style['stroke-linejoin']}"`);
    canvas.setTo('width', `${pdfNumber(lengthOf(style['stroke-width']), 3)} w`);
    if (cap !== 0 || canvas.set.cap !== undefined) canvas.setTo('cap', `${cap} J`);
    if (join !== 0 || canvas.set.join !== undefined) canvas.setTo('join', `${join} j`);
    const limit = pdfNumber(Number(style['stroke-miterlimit']), 2);
    if (limit !== '4' || canvas.set.miter !== undefined) canvas.setTo('miter', `${limit} M`);
    let dashes = style['stroke-dasharray'] === 'none' ? [] : style['stroke-dasharray'].split(/[\s,]+/).filter(part => part !== '').map(part => lengthOf(part));
    if (dashes.every(dash => dash === 0)) dashes = [];
    if (dashes.length % 2 === 1) dashes = [...dashes, ...dashes];
    if (dashes.length > 0 || canvas.set.dash !== undefined) canvas.setTo('dash', `[${dashes.map(placeText).join(' ')}] ${placeText(dashes.length === 0 ? 0 : lengthOf(style['stroke-dashoffset']))} d`);
  }

  // ---------------------------------------------------------------- pictures

  image(attributes, style, moved, clip, opacity) {
    const href = attributes.href ?? attributes['xlink:href'] ?? '';
    const at = name => lengthOf(attributes[name] ?? '0');
    const [width, height] = [at('width'), at('height')];
    if (width === 0 || height === 0 || href === '') return;
    const smooth = !['pixelated', 'crisp-edges', 'optimizeSpeed'].includes(style['image-rendering']);
    const { canvas } = this;
    // Of cells to be seen one by one, none is a pixel larger than a print shows.
    const [a, b, c, d] = times(canvas.onPage, times(this.matrix, moved));
    const cells = smooth ? null : { width: Math.hypot(a, b) * width * PRINTED, height: Math.hypot(c, d) * height * PRINTED };
    const name = this.name('XObject', `${JSON.stringify(cells)} ${href}`, () => `${this.picture(href, cells)} 0 R`);
    canvas.save();
    if (moved !== IDENTITY) canvas.add(`${six(moved)} cm`);
    if (clip !== null) canvas.add(`${clip}\nW n`);
    if (attributes.preserveAspectRatio !== 'none') this.within(href, { width, height });
    this.alphas(opacity, opacity);
    // A picture stands on its lower left corner, one unit wide and high.
    canvas.add(`${six([width, 0, 0, -height, at('x'), at('y') + height])} cm\n/${name} Do`);
    canvas.restore();
  }

  /** A picture that keeps its proportions is drawn in a box that has them; every one of the app's is. */
  within(href, { width, height }) {
    const bytes = pngBytes(href.slice(0, 64));
    const view = new DataView(bytes.buffer);
    const [across, down] = [view.getUint32(16), view.getUint32(20)];
    if (Math.abs((across / down) / (width / height) - 1) > 2 / Math.min(across, down)) throw unread(`a picture of ${across} by ${down} px in ${placeText(width)} by ${placeText(height)}`);
  }

  picture(href, cells) {
    const number = this.pdf.reserve();
    this.waitFor(pdfPicture(pngBytes(href), cells), picture => {
      const size = `/Type /XObject /Subtype /Image /Width ${picture.width} /Height ${picture.height} /BitsPerComponent 8 /Interpolate ${cells === null}`;
      const mask = picture.opacity === null ? '' : ` /SMask ${this.pdf.stream(`${size} /ColorSpace /DeviceGray /Filter /FlateDecode`, picture.opacity)} 0 R`;
      this.pdf.stream(`${size} /ColorSpace ${picture.colorSpace}${mask}${picture.how} /Filter /FlateDecode`, picture.colors, number);
    });
    return number;
  }

  // ---------------------------------------------------------------- text

  /** One line of text: its runs side by side about its anchor. */
  drawLine({ x, y, runs, anchor }, turned) {
    const set = runs.map(run => ({ ...run, size: Number(run.style['font-size']), ...this.fonts.glyphs(run.text, run.style) }));
    const kernOf = ({ face, glyphs }, i) => (i + 1 < glyphs.length ? face.font.kerningOf(glyphs[i].glyph, glyphs[i + 1].glyph) / face.font.unitsPerEm : 0);
    const wide = set.map(run => run.glyphs.reduce((sum, { width }, i) => sum + width + kernOf(run, i), 0) * run.size);
    const whole = wide.reduce((sum, width, i) => sum + width + set[i].dx, 0);
    let from = x - (anchor === 'middle' ? whole / 2 : anchor === 'end' ? whole : 0);
    let down = y;
    const { canvas } = this;
    set.forEach((run, i) => {
      from += run.dx;
      down += run.dy;
      const { style, size, face, glyphs } = run;
      const fill = this.paint(style, 'fill');
      const stroke = this.paint(style, 'stroke');
      if (glyphs.length > 0 && style.visibility !== 'hidden' && (fill !== null || stroke !== null)) {
        if (fill?.gradient !== undefined || stroke?.gradient !== undefined) throw unread('a text painted by a gradient');
        const lifted = down + baselineOf(style['dominant-baseline'], face.font) * size;
        this.alphas(fill?.alpha ?? 1, stroke?.alpha ?? 1);
        if (fill !== null) this.setColor(fill, 'fill', null);
        if (stroke !== null) { this.setColor(stroke, 'stroke', null); this.setLine(style); }
        const parts = [];
        let hex = '';
        glyphs.forEach(({ glyph }, at) => {
          hex += glyph.toString(16).padStart(4, '0');
          const kern = kernOf(run, at);
          if (kern !== 0) { parts.push(`<${hex}>`, pdfNumber(-kern * 1000, 1)); hex = ''; }
        });
        if (hex !== '') parts.push(`<${hex}>`);
        const lean = style['font-style'] === 'normal' ? 0 : SLANT;
        const matrix = times(turned, [1, 0, lean, -1, from, lifted]);
        canvas.add(`BT /${face.name} ${pdfNumber(size, 3)} Tf ${fill === null ? 1 : stroke === null ? 0 : 2} Tr ${six(matrix)} Tm [${parts.join(' ')}] TJ ET`);
        let at = from;
        for (const [i, { width, drawn }] of glyphs.entries()) {
          if (drawn !== null && fill !== null) this.drawPicture(drawn, fill, times(turned, [size, 0, 0, size, at, lifted]));
          at += (width + kernOf(run, i)) * size;
        }
      }
      from += wide[i];
    });
  }

  /** A run the font does not draw, as the browser's picture of it, in the text's color or its own (an emoji). */
  drawPicture({ box, picture }, fill, matrix) {
    const { canvas } = this;
    const key = `run ${rgbText(fill.rgb)} ${picture.width} ${picture.height} ${box.left} ${box.top} ${this.runNumber(picture)}`;
    const name = this.name('XObject', key, () => {
      const number = this.pdf.reserve();
      // One pixel of the text's color under the picture's opacity, or the picture's own colors.
      const [colors, across, down] = picture.colors === null ? [Uint8Array.from(fill.rgb), 1, 1] : [picture.colors, picture.width, picture.height];
      this.waitFor(Promise.all([packed(picture.opacity), packed(colors)]), ([opacity, color]) => {
        const mask = this.pdf.stream(`/Type /XObject /Subtype /Image /Width ${picture.width} /Height ${picture.height} /BitsPerComponent 8 /ColorSpace /DeviceGray /Interpolate true /Filter /FlateDecode`, opacity);
        this.pdf.stream(`/Type /XObject /Subtype /Image /Width ${across} /Height ${down} /BitsPerComponent 8 /ColorSpace /DeviceRGB /SMask ${mask} 0 R /Filter /FlateDecode`, color, number);
      });
      return `${number} 0 R`;
    });
    canvas.save();
    canvas.add(`${six(times(matrix, [box.width, 0, 0, -box.height, box.left, box.top + box.height]))} cm\n/${name} Do`);
    canvas.restore();
  }

  runNumber(picture) {
    if (!this.runs.has(picture)) this.runs.set(picture, this.runs.size);
    return this.runs.get(picture);
  }

  // ---------------------------------------------------------------- the file

  /** @param {{software: string}} said */
  async end({ software }) {
    if (this.size === null || this.open.length > 0) throw unread('an SVG that ends before its end');
    const { pdf, resources, size } = this;
    const content = pdf.stream('/Filter /FlateDecode', await this.page.stream.end());
    for (const written of this.later) (await written)();
    this.named.Font = await this.fonts.write();
    const kinds = Object.entries(this.named).filter(([, names]) => names.size > 0).map(([kind, names]) => `/${kind} <<${[...names].map(([name, body]) => `/${name} ${body}`).join(' ')}>>`);
    pdf.object(`<<${kinds.join('\n')}>>`, resources);
    const pages = pdf.reserve();
    const page = pdf.object(`<</Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${pdfNumber(size.width, 3)} ${pdfNumber(size.height, 3)}] /Group <</S /Transparency /CS /DeviceRGB>> /Resources ${resources} 0 R /Contents ${content} 0 R>>`);
    pdf.object(`<</Type /Pages /Kids [${page} 0 R] /Count 1>>`, pages);
    const record = this.record.trim() === '' ? '' : ` /Metadata ${pdf.stream('/Type /Metadata /Subtype /XML', new TextEncoder().encode(xmpOf(this.record)))} 0 R`;
    const root = pdf.object(`<</Type /Catalog /Pages ${pages} 0 R /ViewerPreferences <</DisplayDocTitle true>>${record}>>`);
    const info = pdf.object(`<<${this.title === '' ? '' : `/Title ${pdfText(this.title)} `}/Creator ${pdfText(software)}>>`);
    return pdf.end({ root, info });
  }
}

/**
 * A line of one color that fades along itself, as pieces of an even opacity
 * (`EVEN`): an edge of a graph in a 3-D view, of which a figure has millions.
 * A gradient and a mask for each are thirty times the bytes, and minutes for
 * the writer and for every reader. `null`: any other line.
 */
function evenPieces(attributes, stroke, style) {
  const gradient = stroke.gradient;
  if (gradient === undefined || gradient.kind !== 2 || gradient.ofBox || gradient.matrix !== IDENTITY) return null;
  if (style['stroke-dasharray'] !== 'none' || style['stroke-linecap'] !== 'butt') return null;
  const [first, ...later] = gradient.stops;
  if (later.some(stop => stop.rgb.some((value, i) => value !== first.rgb[i]))) return null;
  const line = ['x1', 'y1', 'x2', 'y2'].map(name => lengthOf(attributes[name] ?? '0'));
  if (line.some((value, i) => value !== gradient.line[i])) return null;
  const [x1, y1, x2, y2] = line;
  const pieces = [];
  const add = (from, to, alpha) => {
    if (to > from && alpha > 0) pieces.push({ ends: [x1 + (x2 - x1) * from, y1 + (y2 - y1) * from, x1 + (x2 - x1) * to, y1 + (y2 - y1) * to], alpha: alpha * stroke.alpha, rgb: first.rgb });
  };
  let last = { at: 0, alpha: first.alpha };
  for (const stop of [...gradient.stops, { at: 1, alpha: gradient.stops[gradient.stops.length - 1].alpha }]) {
    const count = Math.max(1, Math.ceil(Math.abs(stop.alpha - last.alpha) / EVEN));
    for (let i = 0; i < count; i += 1) add(last.at + (stop.at - last.at) * i / count, last.at + (stop.at - last.at) * (i + 1) / count, last.alpha + (stop.alpha - last.alpha) * (i + 0.5) / count);
    last = stop;
  }
  return pieces;
}

/** The matrix of a gradient given in shares of its shape's box, or none. */
function boxOf(gradient, bounds) {
  if (!gradient.ofBox) return IDENTITY;
  return /** @type {Matrix} */ ([bounds.x1 - bounds.x0, 0, 0, bounds.y1 - bounds.y0, bounds.x0, bounds.y0]);
}

/** The page's box in the units of what `matrix` places on it: a form is no larger. */
function pageBox([a, b, c, d, e, f], { width, height }) {
  const det = a * d - b * c;
  const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => [(d * (x - e) - c * (y - f)) / det, (-b * (x - e) + a * (y - f)) / det]);
  const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** The bytes of a PNG's data URL. */
function pngBytes(href) {
  const start = href.indexOf(',');
  if (!href.startsWith('data:image/png;base64')) throw unread(`the picture "${href.slice(0, 40)}"`);
  // Whole groups of four characters: the head of a picture alone is read too (`within`).
  return bytesOfBase64(href.slice(start + 1, start + 1 + Math.floor((href.length - start - 1) / 4) * 4));
}

/** The SVG's record of itself as the packet a PDF holds one in. */
function xmpOf(record) {
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/">${record.trim()}</x:xmpmeta>\n<?xpacket end="r"?>`;
}

/** Where the tag that starts at `from` ends, its quotes skipped; -1: not in `text`. */
function endOfTag(text, from) {
  for (let at = from + 1; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code === 62) return at;
    if (code === 34 || code === 39) {
      at = text.indexOf(text[at], at + 1);
      if (at < 0) return -1;
    }
  }
  return -1;
}

/**
 * A figure's PDF.
 *
 * @param {AsyncIterable<string>|Iterable<string>} svg - The SVG, in pieces cut anywhere
 * @param {object} with_
 * @param {(face: import('./pdf-text.js').FaceName) => Promise<Uint8Array>} with_.faceOf - The file of a face its text is set in
 * @param {(run: string, face: import('./pdf-text.js').FaceName) => import('./pdf-text.js').DrawnRun} with_.pictureOf - Draws a run the face has no glyphs for
 * @param {string} with_.software - What the file says made it
 * @returns {Promise<{file: Blob, size: {width: number, height: number}, pictured: string[]}>} the file, its page in
 *   points, and the characters drawn as pictures
 */
export async function pdfOfSvg(svg, { faceOf, pictureOf, software }) {
  const drawing = new Drawing(faceOf, pictureOf);
  /** What was read and is not drawn yet: a tag that has not ended. @type {string[]} */
  let rest = [];
  for await (const piece of svg) {
    rest.push(piece);
    // A picture's tag is megabytes long: it is looked at once its end may have come, not at every piece.
    if (!piece.includes('>')) continue;
    const text = rest.join('');
    let at = 0;
    for (;;) {
      const open = text.indexOf('<', at);
      if (open < 0) break;
      const comment = text.startsWith('<!--', open);
      const end = comment ? text.indexOf('-->', open) + 2 : endOfTag(text, open);
      if (end < (comment ? 2 : 0)) break;
      if (open > at) {
        const between = text.slice(at, open);
        if (drawing.gathering !== null) drawing.gathering.text += between;
        drawing.words(between);
      }
      const tag = text.slice(open + 1, end);
      const first = tag.charCodeAt(0);
      if (!comment && first !== 33 && first !== 63) {
        if (drawing.gathering !== null && drawing.gathering.tag === 'metadata' && !(drawing.silent === 1 && tag.startsWith('/'))) drawing.gathering.text += `<${tag}>`;
        if (first === 47) {
          const waits = drawing.finish(tag.slice(1).trim());
          if (waits !== undefined) await waits;
        } else {
          const whole = tag.endsWith('/');
          drawing.start(/^[^\s/>]+/.exec(tag)?.[0] ?? '', tag, whole);
        }
      }
      at = end + 1;
    }
    rest = [text.slice(at)];
    if (drawing.page.stream.full) await drawing.page.stream.pack();
  }
  const file = await drawing.end({ software });
  return { file, size: /** @type {{width: number, height: number}} */ (drawing.size), pictured: [...drawing.fonts.pictured] };
}
