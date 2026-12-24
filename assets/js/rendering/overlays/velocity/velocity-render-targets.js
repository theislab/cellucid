/**
 * The velocity overlay's render targets: a view's two trail textures and,
 * with bloom, its two of the glow, with their framebuffers. Their size
 * within the byte budget the views share
 * (`computeVelocityRenderTargetLayout`), their format, their making (the
 * context's state kept and put back), the deferred check that they can be
 * drawn into, and their deletion.
 *
 * A method group of `VelocityOverlay` (`velocity-overlay.js`), mixed onto
 * its prototype: `this` is the overlay. It writes `_fboByView`,
 * `_pendingFBORetirements`, `_residentFBOBytes`, `_textureFormat`,
 * `_renderTargetLimits` and `_refusedRenderTargetTiers`.
 *
 * @module rendering/overlays/velocity/velocity-render-targets
 */

import { glStateOf } from '../../gl-state-shadow.js';
import { deleteTextureTracked, restorableTexture } from '../../gl-utils.js';
import { requirePointPixelRatio } from '../../point-sprite.js';
import { deferFramebufferCheck, requireLiveContext } from '../../gl-errors.js';
import { ContractError, InternalError } from '../../../utils/errors.js';
import {
  TRANSPARENT_BLACK,
  requireNumber,
  appendFailure,
  throwCollectedFailures,
  requirePositiveSafeInteger,
  requireBoolean,
  requireViewId,
} from './velocity-contracts.js';

/**
 * CSS pixels one texel of the glow's targets covers, each way. The glow is a
 * wide blur: at this size its passes draw the same picture, for the same
 * work, whatever the screen's pixel ratio and the trail's resolution.
 */
const BLOOM_TEXEL_CSS_PX = 2;

/**
 * Compute the exact bounded render-target geometry and retained byte count.
 * The aspect ratio is preserved when a requested resolution exceeds either
 * the texture or viewport limits exposed by the current WebGL2 device.
 *
 * The trail targets are `resolution` texels a drawn pixel. The glow's are
 * sized in CSS pixels (`pixelRatio`: drawn pixels per CSS pixel): one texel
 * covers `BLOOM_TEXEL_CSS_PX` of them, and never less than two trail texels
 * each way (there is nothing finer to hold). `bloomTaps` is how many
 * bilinear samples a side, each the mean of 2 × 2 trail texels, read all the
 * trail under one glow texel.
 */
export function computeVelocityRenderTargetLayout(options) {
  if (
    options === null ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Object.getPrototypeOf(options) !== Object.prototype ||
    Object.keys(options).sort().join(',') !==
      'bloomEnabled,byteBudget,bytesPerPixel,maxTextureSize,maxViewportHeight,maxViewportWidth,pixelRatio,resolution,viewportHeight,viewportWidth'
  ) {
    throw new ContractError('velocity-target-options',
      'Velocity render-target layout options must contain exactly bloomEnabled, byteBudget, bytesPerPixel, maxTextureSize, maxViewportHeight, maxViewportWidth, pixelRatio, resolution, viewportHeight, and viewportWidth.'
    );
  }
  const viewportWidth = requirePositiveSafeInteger(
    options.viewportWidth,
    'viewportWidth'
  );
  const viewportHeight = requirePositiveSafeInteger(
    options.viewportHeight,
    'viewportHeight'
  );
  const maxTextureSize = requirePositiveSafeInteger(
    options.maxTextureSize,
    'MAX_TEXTURE_SIZE'
  );
  const maxViewportWidth = requirePositiveSafeInteger(
    options.maxViewportWidth,
    'MAX_VIEWPORT_DIMS width'
  );
  const maxViewportHeight = requirePositiveSafeInteger(
    options.maxViewportHeight,
    'MAX_VIEWPORT_DIMS height'
  );
  const bytesPerPixel = requirePositiveSafeInteger(
    options.bytesPerPixel,
    'render-target bytes per pixel'
  );
  const byteBudget = requirePositiveSafeInteger(
    options.byteBudget,
    'render-target byte budget'
  );
  const resolution = requireNumber(
    options.resolution,
    'trailResolution',
    0.25,
    2
  );
  const pixelRatio = requirePointPixelRatio(
    options.pixelRatio,
    'VelocityOverlay render-target pixelRatio'
  );
  const bloomEnabled = requireBoolean(
    options.bloomEnabled,
    'render-target bloomEnabled'
  );
  // Two trail targets plus, when requested, two of the glow: a quarter of a
  // trail target each while a trail texel is a CSS pixel or more, and a fixed
  // number of texels once it is less. The continuous upper bound is
  // conservative because the allocated integer dimensions are floored below.
  const budgetTexels =
    byteBudget / (viewportWidth * viewportHeight * bytesPerPixel);
  let budgetScale = Math.sqrt(budgetTexels / (bloomEnabled ? 2.5 : 2));
  if (bloomEnabled && budgetScale * pixelRatio > 1) {
    budgetScale = Math.sqrt(
      (budgetTexels - 2 / (BLOOM_TEXEL_CSS_PX * pixelRatio) ** 2) / 2
    );
  }
  const effectiveScale = Math.min(
    resolution,
    budgetScale,
    maxTextureSize / viewportWidth,
    maxTextureSize / viewportHeight,
    maxViewportWidth / viewportWidth,
    maxViewportHeight / viewportHeight
  );
  if (!Number.isFinite(effectiveScale) || effectiveScale <= 0) {
    throw new InternalError('velocity-target-scale', 'VelocityOverlay could not derive a renderable target scale.');
  }
  const width = Math.max(1, Math.floor(viewportWidth * effectiveScale));
  const height = Math.max(1, Math.floor(viewportHeight * effectiveScale));
  // Trail texels one glow texel covers, each way.
  const bloomSpan = Math.max(
    2,
    BLOOM_TEXEL_CSS_PX * pixelRatio * effectiveScale
  );
  const bloomWidth = bloomEnabled ? Math.max(1, Math.floor(width / bloomSpan)) : 0;
  const bloomHeight = bloomEnabled ? Math.max(1, Math.floor(height / bloomSpan)) : 0;
  const trailPixels = 2n * BigInt(width) * BigInt(height);
  const bloomPixels = bloomEnabled
    ? 2n * BigInt(bloomWidth) * BigInt(bloomHeight)
    : 0n;
  const bytes = (trailPixels + bloomPixels) * BigInt(bytesPerPixel);
  if (bytes > BigInt(byteBudget)) {
    throw Object.assign(new RangeError(
      'VelocityOverlay render-target byte budget is too small for the minimum target layout.'
    ), { code: 'velocity-target-budget' });
  }
  return Object.freeze({
    bloomEnabled,
    bloomHeight,
    // A pane's size is whole pixels, so its span is off by less than the
    // tolerance here, for which no sample is added.
    bloomTaps: bloomEnabled ? Math.ceil(bloomSpan / 2 - 0.05) : 0,
    bloomWidth,
    bytes,
    height,
    rasterScale: height / viewportHeight,
    width,
  });
}

export class VelocityRenderTargetMethods {
  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _captureRenderTargetState() {
    const gl = this.gl;
    // Bindings from the context; the rest from its state shadow
    // (`gl-state-shadow.js`), which asking the context would wait on the GPU
    // for in Firefox and WebKit.
    const shadow = glStateOf(gl);
    const viewport = shadow.viewport;
    const scissorBox = shadow.scissorBox;
    return {
      activeTexture: shadow.activeTexture,
      colorMask: shadow.colorMask,
      drawFramebuffer: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
      pixelUnpackBuffer: gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING),
      readFramebuffer: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
      scissorBox: Array.from(scissorBox),
      scissorEnabled: shadow.isEnabled(gl.SCISSOR_TEST),
      texture: gl.getParameter(gl.TEXTURE_BINDING_2D),
      viewport: Array.from(viewport),
    };
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _restoreRenderTargetState(state, replacements = null) {
    const gl = this.gl;
    const replace = value => (
      replacements?.has(value) ? replacements.get(value) : value
    );
    let failures = null;
    for (const restore of [
      () => gl.activeTexture(state.activeTexture),
      () => gl.bindTexture(gl.TEXTURE_2D, restorableTexture(replace(state.texture))),
      () => gl.bindBuffer(
        gl.PIXEL_UNPACK_BUFFER,
        state.pixelUnpackBuffer
      ),
      () => gl.bindFramebuffer(
        gl.DRAW_FRAMEBUFFER,
        replace(state.drawFramebuffer)
      ),
      () => gl.bindFramebuffer(
        gl.READ_FRAMEBUFFER,
        replace(state.readFramebuffer)
      ),
      () => gl.viewport(...state.viewport),
      () => {
        if (state.scissorEnabled) {
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(...state.scissorBox);
        } else {
          gl.disable(gl.SCISSOR_TEST);
        }
      },
      () => gl.colorMask(...state.colorMask),
    ]) {
      try {
        restore();
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    return failures;
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _deleteRenderTargetGeneration(generation) {
    const gl = this.gl;
    let failures = null;
    for (const framebuffers of [
      generation.trailFramebuffers,
      generation.bloomFramebuffers,
    ]) {
      for (let index = 0; index < framebuffers.length; index++) {
        const framebuffer = framebuffers[index];
        if (!framebuffer) continue;
        try {
          gl.deleteFramebuffer(framebuffer);
          framebuffers[index] = null;
        } catch (error) {
          failures = appendFailure(failures, error);
        }
      }
    }
    for (const [textures, textureBytes] of [
      [generation.trail, generation.trailTextureBytes],
      [generation.bloom, generation.bloomTextureBytes],
    ]) {
      for (let index = 0; index < textures.length; index++) {
        const texture = textures[index];
        if (!texture) continue;
        try {
          deleteTextureTracked(gl, texture);
          textures[index] = null;
          if (Array.isArray(textureBytes)) {
            textureBytes[index] = 0n;
          }
        } catch (error) {
          failures = appendFailure(failures, error);
        }
      }
    }
    throwCollectedFailures(
      'velocity-render-target-retirement',
      failures,
      'VelocityOverlay render-target retirement was incomplete.'
    );
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _retainFailedRenderTargetCandidate(generation) {
    if (!(this._pendingFBORetirements instanceof Set)) {
      this._pendingFBORetirements = new Set();
    }
    if (typeof this._residentFBOBytes !== 'bigint') {
      this._residentFBOBytes = 0n;
    }
    if (this._pendingFBORetirements.has(generation)) return;
    const bytesPerPixel = requirePositiveSafeInteger(
      generation.textureFormat.bytesPerPixel,
      'render-target bytes per pixel'
    );
    let bytes = 0n;
    for (let index = 0; index < generation.trail.length; index++) {
      const texture = generation.trail[index];
      if (texture) {
        bytes += Array.isArray(generation.trailTextureBytes)
          ? generation.trailTextureBytes[index]
          : (
              BigInt(generation.width) *
              BigInt(generation.height) *
              BigInt(bytesPerPixel)
            );
      }
    }
    for (let index = 0; index < generation.bloom.length; index++) {
      const texture = generation.bloom[index];
      if (texture) {
        bytes += Array.isArray(generation.bloomTextureBytes)
          ? generation.bloomTextureBytes[index]
          : (
              BigInt(generation.bloomWidth) *
              BigInt(generation.bloomHeight) *
              BigInt(bytesPerPixel)
            );
      }
    }
    // This candidate was never published or accounted. Retain only the exact
    // storage whose deletion did not complete; framebuffer handles carry no
    // separately measurable texture-storage bytes.
    generation.bytes = bytes;
    this._pendingFBORetirements.add(generation);
    this._residentFBOBytes += bytes;
  }

  /**
   * The trail and bloom targets' format, from the extensions alone: half
   * float where float targets can be drawn into, filtered and blended
   * (EXT_color_buffer_float, OES_texture_float_linear, EXT_float_blend), else
   * RGBA8. Nothing is made to try it: a probe target's answer is read back
   * while the person waits for the overlay to show. A target the GPU refuses
   * all the same is found by the targets' deferred check, and the next tier,
   * RGBA8, is made instead (`_checkRenderTargetsLater`;
   * 28_decisions_rendering_layers.md).
   * @this {import('./velocity-overlay.js').VelocityOverlay}
   */
  _detectTextureFormat() {
    if (this._textureFormat) return this._textureFormat;
    const gl = this.gl;
    // Each is asked for: asking is what enables it on the context.
    const colorBufferFloat = gl.getExtension('EXT_color_buffer_float') !== null;
    const textureFloatLinear = gl.getExtension('OES_texture_float_linear') !== null;
    const floatBlend = gl.getExtension('EXT_float_blend') !== null;
    this._textureFormat = Object.freeze(
      colorBufferFloat && textureFloatLinear && floatBlend
        ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, bytesPerPixel: 8 }
        : { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, bytesPerPixel: 4 }
    );
    return this._textureFormat;
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _getPerViewRenderTargetByteBudget() {
    const activeViewCount = requirePositiveSafeInteger(
      this._activeRenderViewCount,
      'active render view count'
    );
    const byteBudget = requirePositiveSafeInteger(
      this.config.renderTargetByteBudget,
      'renderTargetByteBudget'
    );
    const perViewBudget = Math.floor(byteBudget / activeViewCount);
    if (perViewBudget < 64) {
      throw Object.assign(new RangeError(
        'VelocityOverlay render-target byte budget cannot provide the minimum target for every active view.'
      ), { code: 'velocity-target-budget' });
    }
    return perViewBudget;
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _buildRenderTargetQualityTiers(
    preferredFormat,
    wantsBloom,
    perViewBudget,
    vpWidth,
    vpHeight,
    pixelRatio
  ) {
    const gl = this.gl;
    const tiers = [];
    const signatures = new Set();
    const addTier = (textureFormat, bloomEnabled, byteBudget) => {
      const layout = computeVelocityRenderTargetLayout({
        bloomEnabled,
        byteBudget,
        bytesPerPixel: textureFormat.bytesPerPixel,
        maxTextureSize: this._renderTargetLimits.maxTextureSize,
        maxViewportHeight: this._renderTargetLimits.maxViewportHeight,
        maxViewportWidth: this._renderTargetLimits.maxViewportWidth,
        pixelRatio,
        resolution: this.config.trailResolution,
        viewportHeight: vpHeight,
        viewportWidth: vpWidth,
      });
      const signature = [
        textureFormat.internal,
        textureFormat.bytesPerPixel,
        layout.bloomEnabled,
        layout.width,
        layout.height,
        layout.bloomWidth,
        layout.bloomHeight,
      ].join(':');
      if (signatures.has(signature)) return;
      signatures.add(signature);
      tiers.push({
        allocationByteBudget: byteBudget,
        layout,
        qualityTier: tiers.length,
        signature,
        textureFormat,
      });
    };

    addTier(preferredFormat, wantsBloom, perViewBudget);
    const primary = tiers[0].layout;
    let noBloomBudget = perViewBudget;
    if (wantsBloom) {
      noBloomBudget = Math.max(
        32,
        Math.min(
          perViewBudget,
          Number(
            2n *
            BigInt(primary.width) *
            BigInt(primary.height) *
            BigInt(preferredFormat.bytesPerPixel)
          )
        )
      );
      addTier(preferredFormat, false, noBloomBudget);
    }

    const rgba8Format =
      preferredFormat.internal === gl.RGBA8 &&
      preferredFormat.bytesPerPixel === 4
        ? preferredFormat
        : Object.freeze({
            bytesPerPixel: 4,
            format: gl.RGBA,
            internal: gl.RGBA8,
            type: gl.UNSIGNED_BYTE,
          });
    const rgba8Budget = Math.max(
      8,
      Math.min(
        perViewBudget,
        Number(
          2n *
          BigInt(primary.width) *
          BigInt(primary.height) *
          4n
        )
      )
    );
    addTier(rgba8Format, false, rgba8Budget);
    addTier(
      rgba8Format,
      false,
      Math.max(8, Math.floor(rgba8Budget / 4))
    );
    return tiers;
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _ensureFBOs(viewId, vpWidth, vpHeight, pixelRatio) {
    const gl = this.gl;
    const key = requireViewId(viewId);
    requirePositiveSafeInteger(vpWidth, 'viewportWidth');
    requirePositiveSafeInteger(vpHeight, 'viewportHeight');
    const wantsBloom =
      this.config.bloomEnabled && this.config.bloomStrength > 0;
    const targetByteBudget = this._getPerViewRenderTargetByteBudget();
    const existing = this._fboByView.get(key);
    if (
      existing &&
      existing.sourceViewportWidth === vpWidth &&
      existing.sourceViewportHeight === vpHeight &&
      existing.pixelRatio === pixelRatio &&
      existing.requestedResolution === this.config.trailResolution &&
      existing.requestedBloomEnabled === wantsBloom &&
      existing.targetByteBudget === targetByteBudget
    ) {
      return existing;
    }

    if (this._renderTargetLimits === null) {
      // Read once a context (`glStateOf(gl).limit`): showing the overlay
      // again asks the context nothing.
      const maxTextureSize = glStateOf(gl).limit(gl.MAX_TEXTURE_SIZE);
      const maxViewportDims = glStateOf(gl).limit(gl.MAX_VIEWPORT_DIMS);
      if (
        (!Array.isArray(maxViewportDims) &&
          !(maxViewportDims instanceof Int32Array)) ||
        maxViewportDims.length !== 2
      ) {
        throw new InternalError('velocity-viewport-dims',
          'VelocityOverlay requires exact two-value MAX_VIEWPORT_DIMS.'
        );
      }
      this._renderTargetLimits = Object.freeze({
        maxTextureSize: requirePositiveSafeInteger(
          maxTextureSize,
          'MAX_TEXTURE_SIZE'
        ),
        maxViewportHeight: requirePositiveSafeInteger(
          maxViewportDims[1],
          'MAX_VIEWPORT_DIMS height'
        ),
        maxViewportWidth: requirePositiveSafeInteger(
          maxViewportDims[0],
          'MAX_VIEWPORT_DIMS width'
        ),
      });
    }
    const preferredFormat = this._detectTextureFormat();
    // A tier the GPU refused (found in a later frame) is passed over; with
    // every tier refused the overlay cannot draw here, and its frame fails.
    const qualityTiers = this._buildRenderTargetQualityTiers(
      preferredFormat,
      wantsBloom,
      targetByteBudget,
      vpWidth,
      vpHeight,
      pixelRatio
    ).filter(tier => !this._refusedRenderTargetTiers.has(tier.signature));
    if (qualityTiers.length === 0) {
      throw new InternalError('velocity-targets-refused',
        `VelocityOverlay render targets for view "${key}" at ${vpWidth}×${vpHeight} were refused by the GPU at every quality.`
      );
    }
    const primaryTier = qualityTiers[0];
    if (
      existing &&
      existing.width === primaryTier.layout.width &&
      existing.height === primaryTier.layout.height &&
      existing.bloomEnabled === primaryTier.layout.bloomEnabled &&
      existing.bloomWidth === primaryTier.layout.bloomWidth &&
      existing.bloomHeight === primaryTier.layout.bloomHeight &&
      existing.textureFormat.internal === preferredFormat.internal &&
      existing.textureFormat.bytesPerPixel === preferredFormat.bytesPerPixel
    ) {
      existing.requestedBloomEnabled = wantsBloom;
      existing.requestedResolution = this.config.trailResolution;
      existing.rasterScale = primaryTier.layout.rasterScale;
      existing.bloomTaps = primaryTier.layout.bloomTaps;
      existing.pixelRatio = pixelRatio;
      existing.sourceViewportHeight = vpHeight;
      existing.sourceViewportWidth = vpWidth;
      existing.targetByteBudget = targetByteBudget;
      existing.trailClearPending = true;
      return existing;
    }

    requireLiveContext(gl, 'VelocityOverlay render-target allocation');
    const savedState = this._captureRenderTargetState();
    const allocationFailures = [];
    let candidate = null;

    for (const tier of qualityTiers) {
      const layout = tier.layout;
      const textureFormat = tier.textureFormat;
      const trail = [null, null];
      const trailFramebuffers = [null, null];
      const trailTextureBytes = [0n, 0n];
      const bloom = [null, null];
      const bloomFramebuffers = [null, null];
      const bloomTextureBytes = [0n, 0n];
      const attempted = {
        ...layout,
        allocationByteBudget: tier.allocationByteBudget,
        bloom,
        bloomFramebuffers,
        bloomTextureBytes,
        pixelRatio,
        qualityTier: tier.qualityTier,
        requestedBloomEnabled: wantsBloom,
        requestedResolution: this.config.trailResolution,
        signature: tier.signature,
        sourceViewportHeight: vpHeight,
        sourceViewportWidth: vpWidth,
        targetByteBudget,
        textureFormat,
        trail,
        trailClearPending: false,
        trailFramebuffers,
        trailIdx: 0,
        // The glow target `_passBloom` ended in.
        glowIdx: 0,
        // The still picture the trail holds (reduced motion), or null.
        stillPicture: null,
        trailTextureBytes,
      };
      let allocationFailure;
      try {
        const allocatePair = (
          textures,
          framebuffers,
          textureBytes,
          index,
          width,
          height,
          label
        ) => {
          const texture = gl.createTexture();
          if (texture === null) {
            throw new InternalError('gpu-texture-creation',
              `VelocityOverlay could not allocate ${label} texture ${index} for view "${key}".`
            );
          }
          textures[index] = texture;
          const framebuffer = gl.createFramebuffer();
          if (framebuffer === null) {
            throw new InternalError('gpu-framebuffer-creation',
              `VelocityOverlay could not allocate ${label} framebuffer ${index} for view "${key}".`
            );
          }
          framebuffers[index] = framebuffer;
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texStorage2D(
            gl.TEXTURE_2D,
            1,
            textureFormat.internal,
            width,
            height
          );
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          textureBytes[index] =
            BigInt(width) *
            BigInt(height) *
            BigInt(textureFormat.bytesPerPixel);
          gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
          gl.framebufferTexture2D(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.TEXTURE_2D,
            texture,
            0
          );
          gl.viewport(0, 0, width, height);
          gl.disable(gl.SCISSOR_TEST);
          gl.colorMask(true, true, true, true);
          // The format is one the context draws into (`_detectTextureFormat`),
          // so only memory can refuse the target, and the clear allocates
          // nothing: whether memory held it is read once the GPU has run the
          // frame (`_checkRenderTargetsLater`).
          gl.clearBufferfv(gl.COLOR, 0, TRANSPARENT_BLACK);
          requireLiveContext(gl, `VelocityOverlay ${label} target ${index} clear`);
        };
        for (let index = 0; index < 2; index++) {
          allocatePair(
            trail,
            trailFramebuffers,
            trailTextureBytes,
            index,
            layout.width,
            layout.height,
            'trail'
          );
        }
        if (layout.bloomEnabled) {
          for (let index = 0; index < 2; index++) {
            allocatePair(
              bloom,
              bloomFramebuffers,
              bloomTextureBytes,
              index,
              layout.bloomWidth,
              layout.bloomHeight,
              'bloom'
            );
          }
        }
      } catch (error) {
        allocationFailure = error;
      }

      if (allocationFailure === undefined) {
        candidate = attempted;
        break;
      }
      allocationFailures.push(allocationFailure);
      try {
        this._deleteRenderTargetGeneration(attempted);
      } catch (cleanupError) {
        allocationFailures.push(cleanupError);
        this._retainFailedRenderTargetCandidate(attempted);
        break;
      }
    }

    const replacements = new Map();
    if (candidate && existing) {
      for (let index = 0; index < 2; index++) {
        replacements.set(existing.trail[index], candidate.trail[index]);
        replacements.set(
          existing.trailFramebuffers[index],
          candidate.trailFramebuffers[index]
        );
        if (existing.bloom[index]) {
          replacements.set(existing.bloom[index], candidate.bloom[index]);
        }
        if (existing.bloomFramebuffers[index]) {
          replacements.set(
            existing.bloomFramebuffers[index],
            candidate.bloomFramebuffers[index]
          );
        }
      }
    }
    const restorationFailures = this._restoreRenderTargetState(
      savedState,
      candidate ? replacements : null
    );
    if (candidate === null || restorationFailures !== null) {
      let cleanupFailure;
      if (candidate) {
        try {
          this._deleteRenderTargetGeneration(candidate);
        } catch (error) {
          cleanupFailure = error;
          this._retainFailedRenderTargetCandidate(candidate);
        }
      }
      const failures = allocationFailures.slice();
      if (restorationFailures !== null) failures.push(...restorationFailures);
      if (cleanupFailure !== undefined) failures.push(cleanupFailure);
      if (failures.length === 1) throw failures[0];
      throw Object.assign(new AggregateError(
        failures,
        'VelocityOverlay render-target allocation, restoration, or cleanup was incomplete.'
      ), { code: 'velocity-render-target-cleanup' });
    }

    this._fboByView.set(key, candidate);
    this._residentFBOBytes += candidate.bytes;
    if (existing) {
      this._pendingFBORetirements.add(existing);
      this._flushPendingFBORetirements();
    }
    this._checkRenderTargetsLater(key, candidate);
    // A context with no fences reads the check at once (`deferWebGLErrorCheck`),
    // and targets refused there are gone already: the next frame makes the
    // next quality.
    if (this._fboByView.get(key) !== candidate) {
      throw new InternalError('velocity-targets-refused', `VelocityOverlay render targets for view "${key}" were refused by the GPU.`);
    }
    return candidate;
  }

  /**
   * Check a view's trail and bloom targets once the GPU has run the frame
   * that made them (`deferFramebufferCheck`): making them asked the context
   * nothing, which a synchronous check at every change of the canvas's size
   * would (28_decisions_rendering_layers.md). Refused, the targets go and
   * their tier is passed over: the next frame makes the next tier.
   *
   * @this {import('./velocity-overlay.js').VelocityOverlay}
   * @param {string} key
   * @param {{signature: string, width: number, height: number, trailFramebuffers: (WebGLFramebuffer|null)[], bloomFramebuffers: (WebGLFramebuffer|null)[]}} generation
   */
  _checkRenderTargetsLater(key, generation) {
    const gl = this.gl;
    const held = () => this.gl === gl && this._fboByView.get(key) === generation;
    deferFramebufferCheck(gl, {
      label: `The velocity overlay's ${generation.width}×${generation.height} trail targets of view "${key}"`,
      owner: this,
      framebuffers: () => (held()
        ? [...generation.trailFramebuffers, ...generation.bloomFramebuffers].filter(framebuffer => framebuffer !== null)
        : []),
      onError: error => {
        if (!held()) return;
        this._refusedRenderTargetTiers.add(generation.signature);
        this._fboByView.delete(key);
        this._pendingFBORetirements.add(generation);
        try {
          this._flushPendingFBORetirements();
        } catch (cleanupError) {
          console.error(cleanupError);
        }
        console.warn('[VelocityOverlay] Trail targets refused; the next quality is drawn:', error);
      },
    });
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _flushPendingFBORetirements() {
    let failures = null;
    for (const generation of this._pendingFBORetirements) {
      try {
        this._deleteRenderTargetGeneration(generation);
        this._pendingFBORetirements.delete(generation);
        this._residentFBOBytes -= generation.bytes;
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-render-target-retirement',
      failures,
      'VelocityOverlay pending render-target retirement was incomplete.'
    );
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _disposeFBOs(viewId) {
    const key = requireViewId(viewId);
    const fbos = this._fboByView.get(key);
    if (!fbos) return;
    this._fboByView.delete(key);
    this._pendingFBORetirements.add(fbos);
    this._flushPendingFBORetirements();
  }
}
