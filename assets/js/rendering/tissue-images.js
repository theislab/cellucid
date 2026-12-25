/**
 * @fileoverview The images of a tissue, drawn under its cells: a photograph
 * of each section, in the plane of a two-dimensional layout, so it moves,
 * zooms and tilts with the cells that lie on it.
 *
 * A pane asks for the tiles it shows (`tissue-image-tiles.js`), and draws
 * what is there: a tile still being read is stood in for by the coarser ones
 * over the same place, so a zoom sharpens and never blinks. A read no pane
 * wants any more is stopped, and the tiles no pane shows are let go, the
 * longest unseen first, once they hold more than four screens of pixels.
 *
 * A figure draws the same rectangles at its own size (`drawStill`), and waits
 * for every tile that suits it.
 *
 * The color of the images under the cells (`toneOf`) is of all of a layout's,
 * so the coarsest size of each is read for it whether or not a pane shows
 * it: a pane out of sight draws nothing, and one zoomed in shows one of
 * several.
 *
 * @module rendering/tissue-images
 */

import { configureStraightAlphaBlending, createProgram, deleteProgramReleasingUse, deleteTextureTracked } from './gl-utils.js';
import { contextLostError, drainWebGLErrors, pictureMemoryRefusal, requirePictureDrawn, settleEarlierWebGLErrors } from './gl-errors.js';
import { glStateOf } from './gl-state-shadow.js';
import { TISSUE_IMAGE_FS, TISSUE_IMAGE_VS } from './shaders/tissue-image-shaders.js';
import { shareOfTile, tilesShown, tileWindow } from './tissue-image-tiles.js';
import { smallCopyOf, toneUnderCells } from './tissue-tone.js';
import { cancel, cancellationKind, isCancellation } from '../utils/abort.js';
import { failureDetails, joinFailure, sayFailure } from '../utils/errors.js';
import { notices } from '../utils/notices.js';

/** The tiles no pane shows are kept up to this many times the pixels of the canvas. */
const SCREENS_KEPT = 4;

/**
 * What a layout's panes draw under their cells: the images of its sections,
 * and how strong they stand over what lies behind them, 0 to 1.
 *
 * @typedef {Readonly<{images: ReadonlyArray<import('./tissue-image-tiles.js').PlacedImage>, strength: number}>} ShownImages
 */

/**
 * @typedef {object} Tile
 * @property {import('./tissue-image-tiles.js').ImageLevel} level
 * @property {number} column
 * @property {number} row
 * @property {number} width - Pixels
 * @property {number} height
 * @property {AbortController|null} reading
 * @property {Uint8Array|null} pixels - Read, not on the graphics card yet
 * @property {WebGLTexture|null} texture
 * @property {boolean} failed
 * @property {number} drawn - the turn it was last drawn in
 */

/** Whether two layouts' images are the same ones at the same places, drawn as strong. */
function sameImages(a, b) {
  return a !== undefined && a.strength === b.strength && a.images.length === b.images.length
    && a.images.every(({ levels, corner, unit }, index) => {
      const other = b.images[index];
      return levels === other.levels && [0, 1].every(axis => corner[axis] === other.corner[axis] && unit[axis] === other.unit[axis]);
    });
}

/** The matrix that draws the part `[sx, sy, ox, oy]` of a pane (pane = part * [sx, sy] + [ox, oy], in NDC) over a whole target. */
export function partMatrix(mvp, [sx, sy, ox, oy]) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    const at = column * 4;
    out[at] = (mvp[at] - ox * mvp[at + 3]) / sx;
    out[at + 1] = (mvp[at + 1] - oy * mvp[at + 3]) / sy;
    out[at + 2] = mvp[at + 2];
    out[at + 3] = mvp[at + 3];
  }
  return out;
}

/**
 * @param {object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {() => void} options.invalidateFrame
 * @param {() => boolean} options.isContextLost
 * @param {() => void} [options.onToneChanged] - more of what the color under
 *   the cells is made of is read (`toneOf`)
 */
export function createTissueImages({ gl, invalidateFrame, isContextLost, onToneChanged = () => {} }) {
  /** By the key of the layout. @type {ReadonlyMap<string, ShownImages>} */
  let shown = new Map();
  /** @type {Map<import('./tissue-image-tiles.js').ImageLevel, Map<string, Tile>>} */
  const tiles = new Map();
  /** A small copy of each image read, by its coarsest level. @type {Map<import('./tissue-image-tiles.js').ImageLevel, import('./tissue-tone.js').SmallCopy>} */
  const copies = new Map();
  /** The images' color under the cells of a layout, and what it was taken of. @type {Map<string, {own: ShownImages, positions: Float32Array, read: number, tone: readonly [number, number, number]|null}>} */
  const tones = new Map();
  /** The tiles each view's pane showed when it was last drawn. @type {Map<string, Set<Tile>>} */
  const wanted = new Map();
  /** The tiles being read for the color under the cells (`toneOf`). @type {Set<Tile>} */
  const toneReads = new Set();
  /** Made with the first image drawn. @type {{program: WebGLProgram, corners: WebGLVertexArrayObject, uniforms: Record<string, WebGLUniformLocation|null>}|null} */
  let drawing = null;
  let turn = 0;
  /** How many times the graphics were reset by the browser. */
  let resets = 0;

  function drawingOf() {
    if (drawing !== null) return drawing;
    const program = createProgram(gl, TISSUE_IMAGE_VS, TISSUE_IMAGE_FS);
    const corners = gl.createVertexArray();
    if (corners === null) throw Object.assign(new Error('The tissue images\' vertex array could not be made.'), { code: 'gpu-vertex-array-creation' });
    const uniforms = Object.fromEntries(['mvpMatrix', 'place', 'share', 'image', 'strength'].map(name => [name, gl.getUniformLocation(program, `u_${name}`)]));
    drawing = { program, corners, uniforms };
    return drawing;
  }

  /** A texture of a tile's pixels, bound to the unit in use. */
  function textureOf(pixels, width, height) {
    const texture = gl.createTexture();
    if (texture === null) throw Object.assign(new Error('A texture for the tissue\'s image could not be made.'), { code: 'gpu-texture-creation' });
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  /** @returns {Tile} */
  function tileOf(level, { column, row }) {
    let held = tiles.get(level);
    if (held === undefined) {
      held = new Map();
      tiles.set(level, held);
    }
    const key = `${column},${row}`;
    let tile = held.get(key);
    if (tile === undefined) {
      const [left, top, right, bottom] = tileWindow(level, column, row);
      tile = { level, column, row, width: right - left, height: bottom - top, reading: null, pixels: null, texture: null, failed: false, drawn: turn };
      held.set(key, tile);
    }
    return tile;
  }

  function forget(tile) {
    cancel(tile.reading, 'superseded', 'No pane shows this part of the tissue\'s image any more.');
    tile.reading = null;
    tile.pixels = null;
    if (tile.texture !== null && !isContextLost()) deleteTextureTracked(gl, tile.texture);
    tile.texture = null;
    toneReads.delete(tile);
    const held = tiles.get(tile.level);
    held?.delete(`${tile.column},${tile.row}`);
    if (held?.size === 0) tiles.delete(tile.level);
  }

  const isCoarsest = level => [...shown.values()].some(({ images }) => images.some(({ levels }) => levels[0] === level));

  function read(tile) {
    if (tile.reading !== null || tile.pixels !== null || tile.texture !== null || tile.failed) return;
    const reading = new AbortController();
    tile.reading = reading;
    tile.level.read(tileWindow(tile.level, tile.column, tile.row), { signal: reading.signal }).then(pixels => {
      if (tile.reading !== reading) return;
      tile.reading = null;
      tile.pixels = pixels;
      const copied = !copies.has(tile.level) && isCoarsest(tile.level);
      if (copied) copies.set(tile.level, smallCopyOf(pixels, tile.width, tile.height));
      // No pane may want it, and then only the copy is kept.
      if (toneReads.delete(tile)) settle();
      invalidateFrame();
      if (copied) onToneChanged();
    }, error => {
      if (tile.reading !== reading) return;
      tile.reading = null;
      toneReads.delete(tile);
      if (isCancellation(error) && cancellationKind(error) === 'released') {
        invalidateFrame();
        return;
      }
      // Not asked for again until the images are published anew: the same read would fail at every frame.
      const first = ![...tiles.values()].some(held => [...held.values()].some(each => each.failed));
      tile.failed = true;
      if (first && !isCancellation(error)) notices.error(joinFailure('The tissue\'s image could not be read', sayFailure(error)), { category: 'render', ...failureDetails(error) });
    });
  }

  /**
   * Read the coarsest size, whole, of each of these images no copy is made of
   * yet. One that could not be read is not asked for again.
   *
   * @param {ShownImages} own
   * @returns {boolean} whether any is still to come
   */
  function readForTone(own) {
    let reading = false;
    for (const { levels: [level] } of own.images) {
      if (copies.has(level)) continue;
      const tile = tileOf(level, { column: 0, row: 0 });
      if (tile.failed) continue;
      toneReads.add(tile);
      read(tile);
      reading = true;
    }
    return reading;
  }

  /** Stop the reads nothing wants, and let go of the longest unseen tiles past the room for them. */
  function settle() {
    const inUse = new Set([...[...wanted.values()].flatMap(own => [...own]), ...toneReads]);
    const unseen = [];
    let pixels = 0;
    for (const held of [...tiles.values()]) {
      for (const tile of [...held.values()]) {
        if (inUse.has(tile)) continue;
        if (tile.texture === null) {
          if (!tile.failed) forget(tile);
          continue;
        }
        unseen.push(tile);
        pixels += tile.width * tile.height;
      }
    }
    const room = SCREENS_KEPT * gl.drawingBufferWidth * gl.drawingBufferHeight;
    unseen.sort((a, b) => a.drawn - b.drawn);
    for (const tile of unseen) {
      if (pixels <= room) return;
      pixels -= tile.width * tile.height;
      forget(tile);
    }
  }

  function begin(mvpMatrix, strength) {
    const { program, corners, uniforms } = drawingOf();
    gl.useProgram(program);
    gl.bindVertexArray(corners);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    configureStraightAlphaBlending(gl);
    gl.uniformMatrix4fv(uniforms.mvpMatrix, false, mvpMatrix);
    gl.uniform1i(uniforms.image, 0);
    gl.uniform1f(uniforms.strength, strength);
    gl.activeTexture(gl.TEXTURE0);
    return uniforms;
  }

  function drawPart(uniforms, image, part, level, tile) {
    const { corner, unit } = image;
    const [left, top, right, bottom] = part.place;
    gl.uniform4f(uniforms.place, corner[0] + left * unit[0], corner[1] + top * unit[1], corner[0] + right * unit[0], corner[1] + bottom * unit[1]);
    gl.uniform4f(uniforms.share, ...shareOfTile(part, level, tile));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function end() {
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
  }

  return {
    /**
     * The images of each layout, whole, in place of those published before.
     * A tile that failed to be read is asked for again.
     *
     * @param {ReadonlyMap<string, ShownImages>} next - by the key of the layout
     */
    publish(next) {
      const failed = [...tiles.values()].some(held => [...held.values()].some(tile => tile.failed));
      if (!failed && next.size === shown.size && [...next].every(([key, images]) => sameImages(shown.get(key), images))) return;
      shown = new Map(next);
      invalidateFrame();
      const levels = new Set([...shown.values()].flatMap(({ images }) => images.flatMap(image => image.levels)));
      for (const [level, held] of [...tiles]) {
        for (const tile of [...held.values()]) {
          if (!levels.has(level) || tile.failed) forget(tile);
        }
      }
      for (const level of [...copies.keys()]) if (!levels.has(level)) copies.delete(level);
      for (const key of [...tones.keys()]) if (!shown.has(key)) tones.delete(key);
    },

    /** What a layout's panes draw under their cells, or null. */
    of: layoutKey => (layoutKey === null ? null : shown.get(layoutKey) ?? null),

    /**
     * The typical color of a layout's images under its cells
     * (`tissue-tone.js`), of those read so far, the others begun to be read
     * here (`isToneBehind`); null where it shows none, or none is read yet.
     *
     * @param {string|null} layoutKey
     * @param {{positions: Float32Array, dimension: number}} cells - as the layout places them
     * @returns {readonly [number, number, number]|null} sRGB, channels 0..1
     */
    toneOf(layoutKey, cells) {
      const own = this.of(layoutKey);
      if (own === null) return null;
      readForTone(own);
      const read = own.images.filter(({ levels }) => copies.has(levels[0]));
      const held = tones.get(layoutKey);
      if (held?.own === own && held.positions === cells.positions && held.read === read.length) return held.tone;
      const tone = toneUnderCells(read.map(image => ({ image, copy: copies.get(image.levels[0]) })), cells);
      tones.set(layoutKey, { own, positions: cells.positions, read: read.length, tone });
      return tone;
    },

    /**
     * Whether `toneOf` a layout still waits for an image, begun to be read
     * here if nothing has. It needs no pane drawn.
     *
     * @param {string|null} layoutKey
     */
    isToneBehind(layoutKey) {
      const own = this.of(layoutKey);
      return own !== null && readForTone(own);
    },

    /**
     * Draw the images of a pane's layout into the bound target.
     *
     * @param {string} viewId
     * @param {string|null} layoutKey
     * @param {{mvpMatrix: Float32Array, width: number, height: number}} pane - its size in drawn pixels
     */
    draw(viewId, layoutKey, { mvpMatrix, width, height }) {
      const own = this.of(layoutKey);
      if (own === null) {
        if (wanted.delete(viewId)) settle();
        return;
      }
      turn += 1;
      const uses = new Set();
      wanted.set(viewId, uses);
      const uniforms = begin(mvpMatrix, own.strength);
      for (const image of own.images) {
        for (const part of tilesShown(image, mvpMatrix, width, height)) {
          const covering = part.tiles.map(each => tileOf(image.levels[each.level], each));
          // The coarsest first: it stands in for every other.
          for (const tile of new Set([covering[covering.length - 1], covering[0]])) {
            uses.add(tile);
            read(tile);
          }
          const at = covering.findIndex(tile => tile.texture !== null || tile.pixels !== null);
          if (at < 0) continue;
          const tile = covering[at];
          if (tile.texture === null) {
            tile.texture = textureOf(tile.pixels, tile.width, tile.height);
            tile.pixels = null;
          } else {
            gl.bindTexture(gl.TEXTURE_2D, tile.texture);
          }
          tile.drawn = turn;
          uses.add(tile);
          drawPart(uniforms, image, part, tile.level, part.tiles[at]);
        }
      }
      end();
      settle();
    },

    /** The views on the screen: what a view no longer there wanted is let go. @param {ReadonlyArray<string>} viewIds */
    keepOnly(viewIds) {
      let gone = false;
      for (const viewId of [...wanted.keys()]) if (!viewIds.includes(viewId)) gone = wanted.delete(viewId) || gone;
      if (gone) settle();
    },

    /** The most pixels a still is wide or high on this device. */
    maxStillSide: () => Math.min(glStateOf(gl).limit(gl.MAX_RENDERBUFFER_SIZE), ...glStateOf(gl).limit(gl.MAX_VIEWPORT_DIMS)),

    /**
     * The images as a picture of their own, over nothing, each part from the
     * tiles that suit its size: read one after another, drawn and let go, so
     * a still holds its target and one tile. Refused as a lost context
     * (`webgl-context-lost`) when the graphics are reset before it is done, also
     * when they are back by then: its target went with them.
     *
     * @param {ShownImages} own
     * @param {{mvpMatrix: ArrayLike<number>, ndcTransform: ReadonlyArray<number>, width: number, height: number, signal?: AbortSignal|null}} still -
     *   the pane's matrix, the part of the pane shown (`partMatrix`), and the picture's pixels
     * @returns {Promise<Uint8Array>} RGBA bytes, the colour multiplied by its opacity, rows from the bottom
     */
    async drawStill(own, { mvpMatrix, ndcTransform, width, height, signal = null }) {
      const refusal = { picture: 'The figure\'s tissue image', width, height, code: 'tissue-still-target' };
      const mvp = partMatrix(mvpMatrix, ndcTransform);
      const held = tile => tiles.get(tile.level)?.get(`${tile.column},${tile.row}`)?.texture ?? null;
      const began = resets;
      const lost = () => isContextLost() || gl.isContextLost() || resets !== began;
      const requireGraphics = () => {
        if (lost()) throw contextLostError('The tissue image of a figure');
      };
      requireGraphics();
      settleEarlierWebGLErrors(gl, 'the tissue image of a figure');
      const framebuffer = gl.createFramebuffer();
      const target = gl.createRenderbuffer();
      /** Run a few calls on the still's target, and leave the frame's own target and viewport as they were. */
      const onTarget = work => {
        requireGraphics();
        const before = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        const viewport = [...glStateOf(gl).viewport];
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, width, height);
        gl.disable(gl.SCISSOR_TEST);
        try {
          return work();
        } finally {
          gl.bindFramebuffer(gl.FRAMEBUFFER, before);
          gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
        }
      };
      try {
        if (framebuffer === null || target === null) throw pictureMemoryRefusal(refusal);
        onTarget(() => {
          const before = gl.getParameter(gl.RENDERBUFFER_BINDING);
          gl.bindRenderbuffer(gl.RENDERBUFFER, target);
          gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
          gl.bindRenderbuffer(gl.RENDERBUFFER, before);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, target);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            drainWebGLErrors(gl);
            throw pictureMemoryRefusal(refusal);
          }
          gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
        });
        for (const image of own.images) {
          for (const part of tilesShown(image, mvp, width, height)) {
            const [at] = part.tiles;
            const level = image.levels[at.level];
            const window = tileWindow(level, at.column, at.row);
            const pixels = held({ level, ...at }) === null ? await level.read(window, { signal }) : null;
            signal?.throwIfAborted();
            onTarget(() => {
              const uniforms = begin(mvp, own.strength);
              const kept = held({ level, ...at });
              const texture = kept ?? textureOf(pixels, window[2] - window[0], window[3] - window[1]);
              gl.bindTexture(gl.TEXTURE_2D, texture);
              drawPart(uniforms, image, part, level, at);
              end();
              if (kept === null) deleteTextureTracked(gl, texture);
            });
          }
        }
        return onTarget(() => {
          const bytes = new Uint8Array(width * height * 4);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
          requirePictureDrawn(gl, refusal);
          return bytes;
        });
      } catch (error) {
        // What a reset makes of a call under way is no failure of its own.
        requireGraphics();
        throw error;
      } finally {
        if (!lost()) {
          gl.deleteFramebuffer(framebuffer);
          gl.deleteRenderbuffer(target);
        }
      }
    },

    /** The context is lost: every handle is gone, and what a pane shows is read again. */
    abandon() {
      resets += 1;
      drawing = null;
      for (const held of tiles.values()) for (const tile of held.values()) tile.texture = null;
      wanted.clear();
    },

    dispose() {
      for (const held of [...tiles.values()]) for (const tile of [...held.values()]) forget(tile);
      shown = new Map();
      wanted.clear();
      toneReads.clear();
      copies.clear();
      tones.clear();
      if (drawing !== null && !isContextLost()) {
        gl.deleteVertexArray(drawing.corners);
        deleteProgramReleasingUse(gl, drawing.program);
      }
      drawing = null;
    },
  };
}
