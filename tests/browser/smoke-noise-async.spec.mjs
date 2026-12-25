import { expect, test } from './helpers/test.mjs';

const WEBGL_HARNESS = '/tests/browser/fixtures/webgl-harness.html';

test('first smoke render allocates no noise and multiview renders share one scheduled batch', async ({
  page,
}) => {
  await page.goto(WEBGL_HARNESS);
  const proof = await page.evaluate(async () => {
    const [
      { createProgram },
      { SmokeRenderer },
      { holdProgramLinks },
    ] = await Promise.all([
      import('/assets/js/rendering/gl-utils.js'),
      import('/assets/js/rendering/smoke-cloud/smoke-renderer.js'),
      import('/tests/browser/helpers/held-links.mjs'),
    ]);
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
    });
    if (!(gl instanceof WebGL2RenderingContext)) {
      throw new Error('Smoke scheduling proof requires WebGL2');
    }
    const renderer = new SmokeRenderer(gl, createProgram);
    renderer.setNoiseTextureResolution(128);
    renderer.textureInfo = {};

    const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
    const prototype = WebGL2RenderingContext.prototype;
    const originalCreateTexture = prototype.createTexture;
    const originalCreateProgram = prototype.createProgram;
    // A turn runs the phases that fit its budget of time: on a clock that
    // stands still every phase does, and only what a turn waits for ends it.
    const still = performance.now();
    performance.now = () => still;
    // The GPU links every noise program until the proof says it has, as a
    // GPU that links slower than the turns run does
    // (28_decisions_rendering_layers.md): every engine walks that one path.
    const links = holdProgramLinks();
    const programs = [];
    prototype.createProgram = function (...args) {
      const program = Reflect.apply(originalCreateProgram, this, args);
      if (this === gl && program) programs.push(program);
      return program;
    };
    const livePrograms = () => programs.filter(program => gl.isProgram(program)).length;
    let nextFrameId = 1;
    let textureAllocations = 0;
    let scheduleCalls = 0;
    let cancellationCalls = 0;
    const callbacks = new Map();
    globalThis.requestAnimationFrame = callback => {
      const id = nextFrameId++;
      scheduleCalls++;
      callbacks.set(id, callback);
      return id;
    };
    globalThis.cancelAnimationFrame = id => {
      cancellationCalls++;
      callbacks.delete(id);
    };
    prototype.createTexture = function (...args) {
      const texture = Reflect.apply(originalCreateTexture, this, args);
      if (this === gl && texture) textureAllocations++;
      return texture;
    };

    const runNextFrame = () => {
      const entry = callbacks.entries().next().value;
      if (!entry) throw new Error('Expected one scheduled noise batch');
      const [id, callback] = entry;
      callbacks.delete(id);
      callback(performance.now());
    };
    let result;
    try {
      for (let view = 0; view < 8; view++) {
        renderer.render({});
      }
      const transaction = renderer._noiseGenerationTransaction;
      const firstRender = {
        phase: transaction?._phase,
        scheduledCallbacks: callbacks.size,
        scheduleCalls,
        textureAllocations,
        transactionStarted: transaction !== null,
      };

      const phaseProgression = [];
      for (let batch = 0; batch < 2; batch++) {
        runNextFrame();
        for (let view = 0; view < 8; view++) {
          renderer.render({});
        }
        phaseProgression.push({
          phase: transaction._phase,
          scheduledCallbacks: callbacks.size,
          sameTransaction:
            renderer._noiseGenerationTransaction === transaction,
          scheduleCalls,
        });
      }
      const [batchBeforeDispose] = callbacks.keys();
      const scheduleCallsBeforeDispose = scheduleCalls;
      const disposeResult = renderer.dispose();
      await Promise.resolve();
      const afterDispose = {
        batchCancelled: !callbacks.has(batchBeforeDispose),
        livePrograms: livePrograms(),
        scheduleCalls: scheduleCalls - scheduleCallsBeforeDispose,
        scheduledCallbacks: callbacks.size,
      };
      // One frame: every callback scheduled for it runs.
      const runFrame = () => {
        const scheduled = [...callbacks];
        callbacks.clear();
        for (const [, callback] of scheduled) callback(performance.now());
        return {
          livePrograms: livePrograms(),
          scheduledCallbacks: callbacks.size,
        };
      };
      const frameWhileLinking = runFrame();
      // The link ends. Reading its status waits for the GPU's own link, so
      // the stand-in's answer is the GPU's.
      for (const program of programs) {
        gl.getProgramParameter(program, gl.LINK_STATUS);
      }
      links.release();
      const frameAfterLink = runFrame();
      result = {
        afterDispose,
        cancellationCalls,
        disposeResult,
        firstRender,
        frameAfterLink,
        frameWhileLinking,
        noiseAfterDispose: {
          cancelled: transaction.cancelled,
          phase: transaction._phase,
          settled: transaction.settled,
          textureAllocations,
        },
        phaseProgression,
        programsCreated: programs.length,
      };
    } finally {
      links.release();
      if (!renderer.disposed) renderer.dispose();
      prototype.createTexture = originalCreateTexture;
      prototype.createProgram = originalCreateProgram;
      links.restore();
      delete performance.now;
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
      globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    }
    return result;
  });

  expect(proof.firstRender).toEqual({
    phase: 'initialize',
    scheduledCallbacks: 1,
    scheduleCalls: 1,
    textureAllocations: 0,
    transactionStarted: true,
  });
  // Each turn advances the one transaction and leaves exactly one batch
  // scheduled, however many views rendered in between. A turn runs every
  // cheap phase and stops at a program the GPU still links.
  expect(proof.phaseProgression).toEqual([
    {
      phase: 'shape-program-await',
      sameTransaction: true,
      scheduleCalls: 2,
      scheduledCallbacks: 1,
    },
    {
      phase: 'shape-program-await',
      sameTransaction: true,
      scheduleCalls: 3,
      scheduledCallbacks: 1,
    },
  ]);
  expect(proof.disposeResult).toBe(true);
  expect(proof.cancellationCalls).toBe(1);
  // Disposal cancels the batch, and the noise does no work after it. The
  // shape program it was linking outlives it: deleted while the GPU links
  // it, Chromium leaves INVALID_VALUE for the next owner that reads the
  // error queue, so it is kept and asked once a frame, and deleted in the
  // frame that finds its link complete (`deleteWhenLinked`, gl-utils.js).
  expect(proof.afterDispose).toEqual({
    batchCancelled: true,
    livePrograms: 1,
    scheduleCalls: 1,
    scheduledCallbacks: 1,
  });
  expect(proof.frameWhileLinking).toEqual({
    livePrograms: 1,
    scheduledCallbacks: 1,
  });
  expect(proof.frameAfterLink).toEqual({
    livePrograms: 0,
    scheduledCallbacks: 0,
  });
  expect(proof.programsCreated).toBe(1);
  expect(proof.noiseAfterDispose).toEqual({
    cancelled: true,
    phase: 'shape-program-await',
    settled: true,
    textureAllocations: 0,
  });
});

test('frame-batched GPU noise restores fresh hostile state and settles exactly once', async ({
  page,
}) => {
  await page.goto(WEBGL_HARNESS);
  const proof = await page.evaluate(async () => {
    const { startCloudNoiseGenerationGPU } = await import(
      '/assets/js/rendering/smoke-cloud/gpu-noise-generator.js'
    );
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: true,
    });
    if (!(gl instanceof WebGL2RenderingContext)) {
      throw new Error('Async noise state proof requires WebGL2');
    }

    const callerTexture2D = gl.createTexture();
    const callerTexture3D = gl.createTexture();
    const callerDrawFramebuffer = gl.createFramebuffer();
    const callerReadFramebuffer = gl.createFramebuffer();
    const callerArrayBuffer = gl.createBuffer();
    const callerPixelUnpackBuffer = gl.createBuffer();
    const callerVertexArray = gl.createVertexArray();
    if (
      !callerTexture2D
      || !callerTexture3D
      || !callerDrawFramebuffer
      || !callerReadFramebuffer
      || !callerArrayBuffer
      || !callerPixelUnpackBuffer
      || !callerVertexArray
    ) {
      throw new Error('Async noise caller-state allocation failed');
    }
    gl.activeTexture(gl.TEXTURE0 + 5);
    gl.bindTexture(gl.TEXTURE_2D, callerTexture2D);
    gl.bindTexture(gl.TEXTURE_3D, callerTexture3D);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, callerDrawFramebuffer);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, callerReadFramebuffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, callerArrayBuffer);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, callerPixelUnpackBuffer);
    gl.bindVertexArray(callerVertexArray);

    const capabilities = [
      gl.BLEND,
      gl.CULL_FACE,
      gl.DEPTH_TEST,
      gl.DITHER,
      gl.RASTERIZER_DISCARD,
      gl.SAMPLE_ALPHA_TO_COVERAGE,
      gl.SAMPLE_COVERAGE,
      gl.SCISSOR_TEST,
      gl.STENCIL_TEST,
    ];
    const snapshot = () => ({
      activeTexture: gl.getParameter(gl.ACTIVE_TEXTURE),
      arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
      capabilities: capabilities.map(capability =>
        gl.isEnabled(capability)
      ),
      colorMask: Array.from(gl.getParameter(gl.COLOR_WRITEMASK)),
      drawFramebuffer: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
      pixelUnpackBuffer: gl.getParameter(
        gl.PIXEL_UNPACK_BUFFER_BINDING
      ),
      program: gl.getParameter(gl.CURRENT_PROGRAM),
      readFramebuffer: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
      texture2D: gl.getParameter(gl.TEXTURE_BINDING_2D),
      texture3D: gl.getParameter(gl.TEXTURE_BINDING_3D),
      vertexArray: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
      viewport: Array.from(gl.getParameter(gl.VIEWPORT)),
    });
    const sameState = (first, second) => (
      first.activeTexture === second.activeTexture
      && first.arrayBuffer === second.arrayBuffer
      && first.capabilities.every(
        (value, index) => value === second.capabilities[index]
      )
      && first.colorMask.every(
        (value, index) => value === second.colorMask[index]
      )
      && first.drawFramebuffer === second.drawFramebuffer
      && first.pixelUnpackBuffer === second.pixelUnpackBuffer
      && first.program === second.program
      && first.readFramebuffer === second.readFramebuffer
      && first.texture2D === second.texture2D
      && first.texture3D === second.texture3D
      && first.vertexArray === second.vertexArray
      && first.viewport.every(
        (value, index) => value === second.viewport[index]
      )
    );

    let transaction = null;
    let callbackCount = 0;
    let pendingCallbacks = 0;
    let maximumPendingCallbacks = 0;
    const restorationFailures = [];
    const callbackErrors = [];
    const schedule = callback => {
      let active = true;
      pendingCallbacks++;
      maximumPendingCallbacks = Math.max(
        maximumPendingCallbacks,
        pendingCallbacks
      );
      const frameId = requestAnimationFrame(() => {
        if (!active) return;
        active = false;
        pendingCallbacks--;
        const variant = callbackCount++;
        gl.viewport(
          3 + (variant % 5),
          7 + (variant % 3),
          19 + (variant % 7),
          23 + (variant % 11)
        );
        gl.colorMask(
          variant % 2 === 0,
          true,
          variant % 3 === 0,
          variant % 2 !== 0
        );
        for (const [index, capability] of capabilities.entries()) {
          if ((variant + index) % 2 === 0) gl.enable(capability);
          else gl.disable(capability);
        }
        const before = snapshot();
        callback();
        const after = snapshot();
        if (!sameState(before, after)) {
          restorationFailures.push(transaction?._phase ?? 'unknown');
        }
        const error = gl.getError();
        if (error !== gl.NO_ERROR) callbackErrors.push(error);
      });
      return () => {
        if (!active) return;
        active = false;
        pendingCallbacks--;
        cancelAnimationFrame(frameId);
      };
    };

    let fulfillmentCount = 0;
    let rejectionCount = 0;
    transaction = startCloudNoiseGenerationGPU(gl, 32, 32, {
      maxSlicesPerBatch: 2,
      schedule,
    });
    transaction.completion.then(
      () => {
        fulfillmentCount++;
      },
      () => {
        rejectionCount++;
      },
    );
    await transaction.completion;
    await Promise.resolve();

    const texturesAreLive = (
      gl.isTexture(transaction.shape)
      && gl.isTexture(transaction.detail)
      && gl.isTexture(transaction.blueNoise)
    );
    const shapeFramebuffer = gl.createFramebuffer();
    const detailFramebuffer = gl.createFramebuffer();
    if (!shapeFramebuffer || !detailFramebuffer) {
      throw new Error('Async noise verification framebuffer failed');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, shapeFramebuffer);
    gl.framebufferTextureLayer(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      transaction.shape,
      0,
      31
    );
    const shapeComplete =
      gl.checkFramebufferStatus(gl.FRAMEBUFFER)
      === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, detailFramebuffer);
    gl.framebufferTextureLayer(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      transaction.detail,
      0,
      31
    );
    const detailComplete =
      gl.checkFramebufferStatus(gl.FRAMEBUFFER)
      === gl.FRAMEBUFFER_COMPLETE;

    const taskTimings = transaction.getTaskTimings();
    const timingPhases = taskTimings.flatMap(timing => timing.phases);
    transaction.cancel();
    transaction.invalidate();
    await Promise.resolve();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0 + 5);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindTexture(gl.TEXTURE_3D, null);
    gl.deleteFramebuffer(shapeFramebuffer);
    gl.deleteFramebuffer(detailFramebuffer);
    gl.deleteFramebuffer(callerDrawFramebuffer);
    gl.deleteFramebuffer(callerReadFramebuffer);
    gl.deleteBuffer(callerArrayBuffer);
    gl.deleteBuffer(callerPixelUnpackBuffer);
    gl.deleteTexture(callerTexture2D);
    gl.deleteTexture(callerTexture3D);
    gl.deleteVertexArray(callerVertexArray);

    return {
      callbackCount,
      callbackErrors,
      cleanupComplete: transaction.cleanupComplete,
      detailComplete,
      fulfillmentCount,
      maximumPendingCallbacks,
      pendingCallbacks,
      rejectionCount,
      restorationFailures,
      shapeComplete,
      taskCount: taskTimings.length,
      timingPhases,
      texturesAreLive,
      webglError: gl.getError(),
    };
  });

  expect(proof.restorationFailures).toEqual([]);
  expect(proof.callbackErrors).toEqual([]);
  expect(proof.maximumPendingCallbacks).toBe(1);
  expect(proof.pendingCallbacks).toBe(0);
  expect(proof.callbackCount).toBe(proof.taskCount);
  expect(proof.timingPhases).toContain('initialize');
  expect(proof.timingPhases).toContain('shape-finalize');
  expect(proof.timingPhases).toContain('detail-finalize');
  expect(proof.timingPhases).toContain('generator-retire');
  expect(proof.texturesAreLive).toBe(true);
  expect(proof.shapeComplete).toBe(true);
  expect(proof.detailComplete).toBe(true);
  expect(proof.fulfillmentCount).toBe(1);
  expect(proof.rejectionCount).toBe(0);
  expect(proof.cleanupComplete).toBe(true);
  expect(proof.webglError).toBe(0);
});

test('GPU noise context loss between batches invalidates without deletion', async ({
  page,
}) => {
  await page.goto(WEBGL_HARNESS);
  const proof = await page.evaluate(async () => {
    const { startCloudNoiseGenerationGPU } = await import(
      '/assets/js/rendering/smoke-cloud/gpu-noise-generator.js'
    );
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!(gl instanceof WebGL2RenderingContext)) {
      throw new Error('Noise context-loss proof requires WebGL2');
    }
    const extension = gl.getExtension('WEBGL_lose_context');
    if (!extension) {
      return { supported: false };
    }

    const queue = [];
    const schedule = callback => {
      const entry = { active: true, callback };
      queue.push(entry);
      return () => {
        entry.active = false;
      };
    };
    const runNext = () => {
      const entry = queue.find(candidate => candidate.active);
      if (!entry) throw new Error('Expected a scheduled noise batch');
      entry.active = false;
      entry.callback();
    };

    const prototype = WebGL2RenderingContext.prototype;
    const methods = [
      'deleteBuffer',
      'deleteFramebuffer',
      'deleteProgram',
      'deleteTexture',
      'deleteVertexArray',
    ];
    const originals = new Map();
    let deletionCalls = 0;
    for (const method of methods) {
      originals.set(method, prototype[method]);
      prototype[method] = function (...args) {
        if (this === gl) deletionCalls++;
        return Reflect.apply(originals.get(method), this, args);
      };
    }

    let result;
    try {
      const transaction = startCloudNoiseGenerationGPU(gl, 32, 32, {
        schedule,
      });
      const settlement = transaction.completion.catch(error => error);
      while (transaction._phase !== 'shape-slices') runNext();
      const deletionCallsBeforeLoss = deletionCalls;
      extension.loseContext();
      runNext();
      const error = await settlement;
      const { isContextLostError } = await import(
        '/assets/js/rendering/gl-errors.js'
      );
      result = {
        cleanupComplete: transaction.cleanupComplete,
        contextLost: isContextLostError(error),
        deletionCallsAfterLoss: deletionCalls - deletionCallsBeforeLoss,
        pendingCallbacks: queue.filter(entry => entry.active).length,
        settled: transaction.settled,
        supported: true,
      };
    } finally {
      for (const [method, original] of originals) {
        prototype[method] = original;
      }
    }
    return result;
  });

  expect(proof.supported).toBe(true);
  expect(proof.cleanupComplete).toBe(true);
  expect(proof.deletionCallsAfterLoss).toBe(0);
  expect(proof.contextLost).toBe(true);
  expect(proof.pendingCallbacks).toBe(0);
  expect(proof.settled).toBe(true);
});
