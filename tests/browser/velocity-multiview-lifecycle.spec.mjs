import { expect, test } from './helpers/test.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { isFirefoxSafeResolveReorderingWarning } from './helpers/engine-console.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { outsideSteps, waitForHistory } from './helpers/state-history.mjs';
import {
  VECTOR_DATASET,
  expectVelocityBuilt,
  listVectorDataset,
  watchVelocityBuild,
} from './helpers/vector-catalog.mjs';

const PROCESS_INTENSIVE = Object.freeze({
  tag: '@browser-process-intensive',
});

async function installVelocityGlAudit(page) {
  await page.addInitScript(() => {
    const prototype = WebGL2RenderingContext.prototype;
    const programRoles = new WeakMap();
    const objectIds = new WeakMap();
    let nextObjectId = 1;
    let currentProgram = null;
    let currentVertexArray = null;
    let currentTransformFeedbackBuffer = null;
    let currentFramebuffer = null;
    let currentViewport = [0, 0, 0, 0];
    let currentScissor = [0, 0, 0, 0];
    let scissorEnabled = false;
    let records = [];
    const deletedVertexArrayIds = new Set();

    const idFor = value => {
      if (value === null) return null;
      if (!objectIds.has(value)) objectIds.set(value, nextObjectId++);
      return objectIds.get(value);
    };
    const wrap = (name, replacement) => {
      const original = prototype[name];
      prototype[name] = replacement(original);
    };

    wrap('getUniformLocation', original => function (program, name) {
      const result = Reflect.apply(original, this, [program, name]);
      if (name === 'u_spawnTableSize') {
        programRoles.set(program, 'simulate');
      } else if (name === 'u_particleSize') {
        programRoles.set(program, 'particles');
      } else if (name === 'u_trailTex') {
        programRoles.set(program, 'composite');
      }
      return result;
    });
    wrap('useProgram', original => function (program) {
      currentProgram = program;
      return Reflect.apply(original, this, [program]);
    });
    wrap('bindVertexArray', original => function (value) {
      currentVertexArray = value;
      return Reflect.apply(original, this, [value]);
    });
    wrap('deleteVertexArray', original => function (value) {
      if (value !== null && objectIds.has(value)) {
        deletedVertexArrayIds.add(objectIds.get(value));
      }
      return Reflect.apply(original, this, [value]);
    });
    wrap('bindBufferBase', original => function (target, index, value) {
      if (target === this.TRANSFORM_FEEDBACK_BUFFER && index === 0) {
        currentTransformFeedbackBuffer = value;
      }
      return Reflect.apply(original, this, [target, index, value]);
    });
    wrap('bindFramebuffer', original => function (target, value) {
      if (
        target === this.FRAMEBUFFER ||
        target === this.DRAW_FRAMEBUFFER
      ) {
        currentFramebuffer = value;
      }
      return Reflect.apply(original, this, [target, value]);
    });
    wrap('viewport', original => function (x, y, width, height) {
      currentViewport = [x, y, width, height];
      return Reflect.apply(original, this, [x, y, width, height]);
    });
    wrap('scissor', original => function (x, y, width, height) {
      currentScissor = [x, y, width, height];
      return Reflect.apply(original, this, [x, y, width, height]);
    });
    wrap('enable', original => function (capability) {
      if (capability === this.SCISSOR_TEST) scissorEnabled = true;
      return Reflect.apply(original, this, [capability]);
    });
    wrap('disable', original => function (capability) {
      if (capability === this.SCISSOR_TEST) scissorEnabled = false;
      return Reflect.apply(original, this, [capability]);
    });
    wrap('drawArrays', original => function (mode, first, count) {
      const role = currentProgram === null
        ? null
        : programRoles.get(currentProgram) ?? null;
      if (role !== null) {
        records.push({
          count,
          framebufferId: idFor(currentFramebuffer),
          mode,
          role,
          scissor: currentScissor.slice(),
          scissorEnabled,
          transformFeedbackBufferId:
            idFor(currentTransformFeedbackBuffer),
          vertexArrayId: idFor(currentVertexArray),
          viewport: currentViewport.slice(),
        });
      }
      return Reflect.apply(original, this, [mode, first, count]);
    });

    Object.defineProperty(window, '__cellucidVelocityAudit', {
      configurable: false,
      enumerable: false,
      value: Object.freeze({
        reset() {
          records = [];
        },
        deletedVertexArrayIds() {
          return [...deletedVertexArrayIds];
        },
        snapshot() {
          return records.map(record => ({
            ...record,
            scissor: record.scissor.slice(),
            viewport: record.viewport.slice(),
          }));
        },
      }),
    });
  });
}

async function advanceFrames(page, count) {
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new RangeError('Velocity audit frame count must be a positive integer.');
  }
  await page.evaluate(frameCount => new Promise(resolve => {
    let remaining = frameCount;
    const advance = () => {
      remaining -= 1;
      if (remaining === 0) {
        resolve();
        return;
      }
      requestAnimationFrame(advance);
    };
    requestAnimationFrame(advance);
  }), count);
}

async function resetAudit(page) {
  await page.evaluate(() => window.__cellucidVelocityAudit.reset());
}

async function readAudit(page) {
  return page.evaluate(() => window.__cellucidVelocityAudit.snapshot());
}

/**
 * The page with the velocity overlay built over one pane, its GL calls
 * audited; `expectClean` ends a test: no GL error, no error said, and the
 * overlay still on.
 */
async function openAuditedVelocity(page) {
  const productErrors = [];
  const browserDiagnostics = [];
  page.on('console', message => {
    if (isFirefoxSafeResolveReorderingWarning(message)) return;
    if (
      message.type() === 'warning' &&
      /GL Driver Message .*GPU stall due to ReadPixels/.test(
        message.text(),
      )
    ) {
      browserDiagnostics.push(message.text());
      return;
    }
    if (message.type() === 'error' || message.type() === 'warning') {
      productErrors.push(
        `console ${message.type()}: ${message.text()}`,
      );
    }
  });
  page.on('pageerror', error => {
    productErrors.push(`page: ${error.stack || error.message}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      productErrors.push(`http ${response.status()}: ${response.url()}`);
    }
  });

  await installVelocityGlAudit(page);
  await listVectorDataset(page);
  await page.goto(
    `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui-vector&acceptance=velocity-multiview-lifecycle`,
    { waitUntil: 'domcontentloaded' },
  );
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    VECTOR_DATASET.name,
  );
  await page.locator('#categorical-field').selectOption({
    label: 'cell_type',
  });
  await whenActionsDone(page);
  await expect(page.locator('.legend-item')).toHaveCount(3);
  // This contract measures generation ownership, not particle throughput.
  // Keep the real transform-feedback and compositor paths while avoiding a
  // default 15K-particle workload on every deliberately sampled frame.
  await page.locator('#velocity-density').evaluate(input => {
    input.value = '1';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#velocity-density-display')).toHaveText('1K');
  await watchVelocityBuild(page);
  await page.locator('#velocity-overlay-enabled').check();
  await expectVelocityBuilt(page);
  await resetAudit(page);

  return {
    async expectClean() {
      const glError = await page.locator('#glcanvas').evaluate(canvas => (
        canvas.getContext('webgl2').getError()
      ));
      expect(glError).toBe(0);
      await expect(page.locator('#velocity-overlay-enabled')).toBeChecked();
      expect(productErrors).toEqual([]);
      expect(browserDiagnostics.length).toBeLessThanOrEqual(4);
    },
  };
}

test(
  'velocity owns one ping-pong generation in a pane, none with every cell hidden, and a new one once they are shown',
  PROCESS_INTENSIVE,
  async ({ page }) => {
    const { expectClean } = await openAuditedVelocity(page);
    // Two drawn overlay frames are the complete ping-pong ownership cycle.
    // Flowing particles are an ambient animation, whose frames are paced to
    // what frames cost the machine (`rendering/ambient-frame-pacing.js`): an
    // animation frame need not draw one, so frames are accumulated until two
    // have, never counted.
    await expect.poll(async () => {
      await advanceFrames(page, 1);
      const records = await readAudit(page);
      return Math.min(
        records.filter(record => record.role === 'simulate').length,
        records.filter(record => record.role === 'particles').length,
      );
    }).toBeGreaterThanOrEqual(2);
    const singleRecords = await readAudit(page);
    const singleSimulation = singleRecords.filter(
      record => record.role === 'simulate',
    );
    const singleParticles = singleRecords.filter(
      record => record.role === 'particles',
    );
    expect(singleSimulation.length).toBeGreaterThanOrEqual(2);
    expect(singleParticles.length).toBeGreaterThanOrEqual(2);
    expect(new Set(singleSimulation.map(
      record => record.transformFeedbackBufferId,
    )).size).toBe(2);
    expect(new Set(singleParticles.map(
      record => record.vertexArrayId,
    )).size).toBe(2);

    const legend = page.locator('#display-options-container');
    await legend.getByRole('button', {
      name: 'Hide all',
      exact: true,
    }).click();
    await expect(page.locator('#filter-count')).toHaveText(
      'Showing 0 of 120 cells',
    );
    // Existing generations rebuild silently, so wait for the committed empty
    // table rather than only its fence: the overlay retires a pane's particle
    // generation only once that table has been published, so the deletion of
    // every particle vertex array drawn above is the commit itself, however
    // late a loaded runner runs the idle-callback build. Accumulate frames so
    // the rebuild is scheduled and consumed.
    const singleParticleVertexArrays = [...new Set(singleParticles.map(
      record => record.vertexArrayId,
    ))];
    await expect.poll(async () => {
      await advanceFrames(page, 1);
      const deleted = await page.evaluate(
        () => window.__cellucidVelocityAudit.deletedVertexArrayIds(),
      );
      return singleParticleVertexArrays.filter(id => !deleted.includes(id));
    }).toEqual([]);
    await resetAudit(page);
    await advanceFrames(page, 2);
    const hiddenRecords = await readAudit(page);
    expect(
      hiddenRecords.filter(record => record.role === 'simulate'),
    ).toEqual([]);
    expect(
      hiddenRecords.filter(record => record.role === 'particles'),
    ).toEqual([]);

    await legend.getByRole('button', {
      name: 'Show all',
      exact: true,
    }).click();
    await expect(page.locator('#filter-count')).toHaveText(
      'Showing all 120 cells',
    );
    // Accumulate real frames until the rebuilt generation renders. Resetting
    // inside the poll would discard valid evidence and multiply GPU work on a
    // slow native renderer.
    await resetAudit(page);
    await expect.poll(async () => {
      await advanceFrames(page, 1);
      return (await readAudit(page)).filter(
        record => record.role === 'simulate',
      ).length;
    }).toBeGreaterThan(0);
    await expectClean();
  },
);

test(
  'velocity owns a generation of its own in each of two panes, composited into the frame\'s one target',
  PROCESS_INTENSIVE,
  async ({ page }) => {
    const { expectClean } = await openAuditedVelocity(page);
    await page.locator('#split-keep-view-btn').click();
    await expect.poll(() => page.evaluate(() => (
      window._cellucidViewer.getSnapshotViews().map(view => view.id)
    ))).toEqual(['snap_1']);
    // The two views expose four ping-pong owners over two or more frames. Keep
    // the audit cumulative so every poll advances the proof instead of erasing
    // it and starting another four-frame GPU window.
    await resetAudit(page);
    await expect.poll(async () => {
      await advanceFrames(page, 1);
      const records = await readAudit(page);
      return new Set(records.filter(
        record => record.role === 'simulate',
      ).map(record => record.transformFeedbackBufferId)).size;
    }).toBe(4);

    // The successful poll already owns a complete multiview audit window;
    // re-running a second GPU window here adds no ownership evidence.
    const gridRecords = await readAudit(page);
    const gridSimulation = gridRecords.filter(
      record => record.role === 'simulate',
    );
    const gridParticles = gridRecords.filter(
      record => record.role === 'particles',
    );
    const gridComposite = gridRecords.filter(
      record => record.role === 'composite',
    );
    expect(gridSimulation.length).toBeGreaterThanOrEqual(4);
    expect(gridParticles.length).toBeGreaterThanOrEqual(4);
    expect(gridComposite.length).toBeGreaterThanOrEqual(4);

    // Two views own four ping-pong buffers/VAOs, not one shared pair.
    expect(new Set(gridSimulation.map(
      record => record.transformFeedbackBufferId,
    )).size).toBe(4);
    expect(new Set(gridParticles.map(
      record => record.vertexArrayId,
    )).size).toBe(4);

    // Every offscreen particle pass owns an origin-local target with scissor
    // disabled; every composite owns its exact canvas-space pane.
    expect(gridParticles.every(record => (
      record.framebufferId !== null &&
      record.scissorEnabled === false &&
      record.viewport[0] === 0 &&
      record.viewport[1] === 0
    ))).toBe(true);

    // The composite draws into the frame's own scene target, which is the
    // default framebuffer only while antialiasing is off. With it on the scene
    // is drawn into a multisampled renderbuffer and blitted at the end of the
    // frame, so a composite that went to framebuffer zero would be painted over
    // by that blit and the flow would vanish. What must hold in both states is
    // that every pane composites into the SAME target, and that the target is
    // the one the frame is being drawn into.
    const compositeTargets = new Set(
      gridComposite.map(record => record.framebufferId),
    );
    expect(compositeTargets.size).toBe(1);
    const antialiasing = await page.evaluate(
      () => window._cellucidViewer.getAntialiasing(),
    );
    expect([...compositeTargets][0] === null).toBe(!antialiasing);
    expect(gridComposite.every(record => (
      record.scissorEnabled === true &&
      record.viewport.join(',') === record.scissor.join(',')
    ))).toBe(true);
    expect(new Set(gridComposite.map(
      record => record.viewport[0],
    )).size).toBe(2);
    await expectClean();
  },
);

test(
  'velocity allocation failure settles once without poisoning the viewer loop',
  PROCESS_INTENSIVE,
  async ({ page }) => {
    const productErrors = [];
    page.on('console', message => {
      if (isFirefoxSafeResolveReorderingWarning(message)) return;
      if (
        message.type() === 'warning' &&
        /GL Driver Message .*GPU stall due to ReadPixels/.test(
          message.text(),
        )
      ) {
        return;
      }
      if (message.type() === 'error' || message.type() === 'warning') {
        productErrors.push(
          `console ${message.type()}: ${message.text()}`,
        );
      }
    });
    page.on('pageerror', error => {
      productErrors.push(`page: ${error.stack || error.message}`);
    });

    await listVectorDataset(page);
    await page.goto(
      `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui-vector&acceptance=velocity-allocation-failure`,
      { waitUntil: 'domcontentloaded' },
    );
    await expectStarted(page);
    await openCollapsedPanels(page);
    await expect(page.locator('#dataset-name')).toHaveText(
      VECTOR_DATASET.name,
    );
    // The overlay's own allocations fail, and only they: any other framebuffer
    // asked for meanwhile is made. Every one of the overlay's fails, since a
    // single refusal is met by the next quality tier's targets. The frame's other owners allocate at times
    // the engine and the GPU's speed decide: the scene multisample target on
    // the first frame at a drawing-buffer size (opening the overlay panel
    // resizes the canvas in one engine only), and the spatial tree's GPU
    // gather (`high-perf/gpu-permute.js`) once level of detail or culling is
    // on, which a frame of every cell measured slow turns on
    // (`rendering/full-detail-frame-cost.js`: hosted runners' software GL).
    // A failure of the next framebuffer anyone asked for would reach the overlay
    // or not by that race.
    await page.locator('#glcanvas').evaluate(canvas => {
      const gl = canvas.getContext('webgl2');
      const original = gl.createFramebuffer.bind(gl);
      gl.createFramebuffer = () => {
        if (/\/overlays\/velocity\/velocity-overlay\.js/.test(new Error().stack ?? '')) return null;
        return original();
      };
    });

    // The switch is the setting, and a failed allocation leaves it on: nothing
    // is drawn, and the line says why.
    await page.locator('#velocity-overlay-enabled').check();
    await expect(page.locator('#velocity-overlay-info')).toHaveText(
      'Not drawn: velocity rendering stopped.',
    );
    await expect(page.locator('#velocity-overlay-enabled')).toBeChecked();
    await expect(page.locator('.notification-error')).toContainText(
      'Velocity rendering stopped:',
    );
    // Two completed viewer frames prove failure settlement across a full
    // ping-pong cycle without adding unrelated GPU soak work.
    await advanceFrames(page, 2);

    const viewerState = await page.locator('#glcanvas').evaluate(canvas => {
      const gl = canvas.getContext('webgl2');
      return {
        depth: gl.isEnabled(gl.DEPTH_TEST),
        error: gl.getError(),
        framebufferIsDefault:
          gl.getParameter(gl.FRAMEBUFFER_BINDING) === null,
      };
    });
    expect(viewerState).toEqual({
      depth: true,
      error: 0,
      framebufferIsDefault: true,
    });
    expect(productErrors).toEqual([]);
  },
);

test(
  'transient velocity initialization failure cleans up and retries on the same overlay',
  PROCESS_INTENSIVE,
  async ({ page }) => {
    const productErrors = [];
    page.on('console', message => {
      if (isFirefoxSafeResolveReorderingWarning(message)) return;
      if (
        message.type() === 'warning' &&
        /GL Driver Message .*GPU stall due to ReadPixels/.test(
          message.text(),
        )
      ) {
        return;
      }
      if (message.type() === 'error' || message.type() === 'warning') {
        productErrors.push(
          `console ${message.type()}: ${message.text()}`,
        );
      }
    });
    page.on('pageerror', error => {
      productErrors.push(`page: ${error.stack || error.message}`);
    });

    await listVectorDataset(page);
    await page.goto(
      `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui-vector&acceptance=velocity-init-retry`,
      { waitUntil: 'domcontentloaded' },
    );
    await expectStarted(page);
    await openCollapsedPanels(page);
    await expect(page.locator('#dataset-name')).toHaveText(
      VECTOR_DATASET.name,
    );
    // The overlay's own allocation fails, and only it: the spatial tree's
    // GPU gather (`high-perf/gpu-permute.js`) makes transform feedback too,
    // whenever a slow GPU has level of detail or culling turned on.
    await page.locator('#glcanvas').evaluate(canvas => {
      const gl = canvas.getContext('webgl2');
      const original = gl.createTransformFeedback.bind(gl);
      gl.createTransformFeedback = () => {
        if (/\/overlays\/velocity\/velocity-overlay\.js/.test(new Error().stack ?? '')) {
          gl.createTransformFeedback = original;
          return null;
        }
        return original();
      };
    });

    // The switch is the setting: the failed build leaves it on, draws
    // nothing and says why, and records no change outside the history.
    await waitForHistory(page);
    const checkbox = page.locator('#velocity-overlay-enabled');
    await checkbox.check();
    await expect(page.locator('#velocity-overlay-info')).toHaveText(
      'Not drawn: the vector field could not be shown.',
    );
    await expect(page.locator('.notification-error')).toContainText(
      'transform-feedback',
    );
    await expect(checkbox).toBeChecked();

    // Off and on again tries again, on the same overlay.
    await checkbox.uncheck();
    await watchVelocityBuild(page);
    await checkbox.check();
    await expectVelocityBuilt(page);
    await expect(page.locator('#velocity-overlay-info')).toHaveText(/^Available on /);
    expect(await outsideSteps(page)).toEqual([]);
    await advanceFrames(page, 2);

    const glError = await page.locator('#glcanvas').evaluate(canvas => (
      canvas.getContext('webgl2').getError()
    ));
    expect(glError).toBe(0);
    expect(productErrors).toEqual([]);
  },
);

test(
  'the switch and the field are settings: an embedding the field is not bound to draws nothing and changes neither, and the field\'s embedding draws it again',
  PROCESS_INTENSIVE,
  async ({ page }) => {
    await listVectorDataset(page);
    await page.goto(
      `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui-vector&acceptance=velocity-settings-across-embeddings`,
      { waitUntil: 'domcontentloaded' },
    );
    await expectStarted(page);
    await openCollapsedPanels(page);
    await expect(page.locator('#dataset-name')).toHaveText(VECTOR_DATASET.name);
    await waitForHistory(page);
    const checkbox = page.locator('#velocity-overlay-enabled');
    const field = page.locator('#velocity-field');
    const info = page.locator('#velocity-overlay-info');
    const embedding = key => page.evaluate(async ref => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('view.embedding.set', { view: 'View 1', embedding: ref });
    }, { key, columns: [0, 1] });

    // The latent space turned on in Data mapping, as an embedding a view can show (its default stays the UMAP).
    await page.evaluate(async () => {
      const { compareEmbeddingRefs } = await import('/assets/js/data/data-mapping.js');
      const { getActions } = await import('/assets/js/app/actions/index.js');
      const { enabled, defaults } = window._cellucidState.getDataMapping().embeddings;
      const latent = { key: 'latent_space', columns: [0, 1] };
      await getActions().dispatch('mapping.set', { embeddings: { enabled: [...enabled, latent].sort(compareEmbeddingRefs), defaults } });
    });

    await watchVelocityBuild(page);
    await checkbox.check();
    await expectVelocityBuilt(page);
    const chosen = await field.inputValue();
    expect(chosen).not.toBe('');

    // The latent space has no vector field bound to it: nothing is drawn there, and the line says why.
    await embedding('latent_space');
    // What the line names is held by velocity-overlay-supersede-contract; here, that it is not drawn here.
    await expect(info).toHaveText(/^Not drawn here/);
    await expect(checkbox).toBeChecked();
    await expect(field).toHaveValue(chosen);
    // A setting changed now is one step of its own: nothing was changed outside the history before it.
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('setting.set', { setting: 'velocity-opacity', value: 50 });
    });
    expect(await outsideSteps(page)).toEqual([]);

    // Back on the embedding it is bound to: drawn again, with no setting changed.
    await embedding('X_umap_2d');
    await expect(info).toHaveText(/^Available on /);
    await expect(checkbox).toBeChecked();
    await expect(field).toHaveValue(chosen);
    expect(await outsideSteps(page)).toEqual([]);
  },
);
