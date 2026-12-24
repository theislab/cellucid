import { expect, test } from './helpers/test.mjs';

test('grid PNG and Hybrid SVG own per-pane scientific adornments, and both draw the reference grid in every pane', async ({
  page,
}) => {
  await page.goto('/tests/browser/fixtures/webgl-harness.html');

  const result = await page.evaluate(async () => {
    const [
      { renderFigureToPngBlob },
      { renderFigureToSvgBlob },
    ] = await Promise.all([
      import('/assets/js/app/ui/modules/figure-export/renderers/png-renderer.js'),
      import('/assets/js/app/ui/modules/figure-export/renderers/svg-renderer.js'),
    ]);

    const identity = Float32Array.from([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ]);
    const cameraState = (navigationMode = 'orbit') => ({
      navigationMode,
      orbit: {
        radius: 3,
        targetRadius: 3,
        theta: 0,
        phi: Math.PI / 2,
        target: [0, 0, 0],
      },
      freefly: {
        position: [0, 0, 3],
        yaw: 0,
        pitch: 0,
      },
    });
    const renderState = () => ({
      antialias: true,
      backdrop: {
        centerY: 0,
        extentX: 1,
        extentY: 1,
        extentZ: 1,
        flat: false,
        floorY: -1.12,
        glowCenterX: 0,
        look: null,
        pixelRatio: 1,
        planarity: 0,
        stageX: 0,
        stageZ: 0,
      },
      bgColor: Float32Array.from([1, 1, 1]),
      cameraDistance: 3,
      // The sprite cap (rendering/point-sprite.js).
      pointSizeMax: 160,
      pixelRatio: 1,
      cameraPosition: [0, 0, 3],
      far: 100,
      fogColor: Float32Array.from([1, 1, 1]),
      fogDensity: 0,
      fogFar: 3.5,
      fogNear: 2.5,
      fov: Math.PI / 4,
      lightDir: Float32Array.from([0, 0, 1]),
      lightingStrength: 1,
      modelMatrix: new Float32Array(identity),
      mvpMatrix: new Float32Array(identity),
      near: 0.01,
      pointSize: 4,
      projectionMatrix: new Float32Array(identity),
      shaderQuality: 'full',
      highlightTint: 0,
      ink: null,
      sizeAttenuation: 1,
      // The camera at (0, 0, 3) looking at the orbit target, the origin.
      viewMatrix: Float32Array.from([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, -3, 1,
      ]),
      viewportHeight: 240,
      viewportWidth: 320,
      coveredLeft: 0,
    });
    const categoryLegend = () => ({
      kind: 'category',
      categories: ['Alpha', 'Beta'],
      colors: [
        [1, 0, 0],
        [0, 1, 0],
      ],
      visible: [true, true],
      order: [0, 1],
      picker: [
        [1, 0, 0],
        [0, 1, 0],
      ],
      counts: [1, 0],
    });
    // A 2-D view is seen planar and has axes; a 3-D one is orbited and has
    // the orientation badge instead (`figureViewHasAxes`).
    // `name`: the name a person gave the view (`view.rename`), its panel's
    // title; an unnamed view's panel is titled by its label.
    const makeView = ({
      id,
      label,
      name = null,
      transparency,
      legendModel,
      dimension,
    }) => ({
      cameraState: cameraState(dimension === 3 ? 'orbit' : 'planar'),
      data: {
        centroidColors: null,
        centroidFlags: { labels: false, points: false },
        centroidLabelTexts: [], centroidLabelCells: [],
        centroidPositions: null,
        colors: Uint8Array.from([255, 0, 0, 255]),
        pointCount: 1,
        positions: new Float32Array(dimension),
        transparency: Uint8Array.from([transparency]),
        // No vector field or PAGA graph drawn over the cells.
        vectorField: null,
        paga: null,
        edges: null,
        smoke: null,
        tissueImages: null,
      },
      id,
      label,
      name,
      renderState: renderState(),
      scientificState: {
        embedding: { name: 'UMAP', components: ['UMAP 1', 'UMAP 2', 'UMAP 3'].slice(0, dimension) },
        datasetGeneration: 7,
        dimensionLevel: dimension,
        fieldKey: 'cluster',
        fieldKind: 'category',
        filters: [],
        geometryGeneration: 11,
        legendModel,
        drawOrder: null,
        readScale: 1,
        normTransform: {
          center: [0, 0, 0],
          scale: 1,
        },
        micrometerLength: null,
      },
    });
    const makePayload = ({
      format,
      includeAxes = true,
      legendDifference = false,
      referenceGrid = null,
      single = false,
    }) => {
      const secondLegend = categoryLegend();
      if (legendDifference) secondLegend.colors[1][2] = 0.25;
      const strategy = format === 'svg' ? 'hybrid' : null;
      const views = [
        makeView({
          id: 'visible',
          label: 'Visible',
          transparency: 1,
          legendModel: categoryLegend(),
          dimension: 2,
        }),
        makeView({
          id: 'filtered',
          label: 'Filtered',
          name: 'Filtered cells',
          transparency: 0,
          legendModel: secondLegend,
          dimension: 3,
        }),
      ];
      if (single) views.splice(0, 1);
      return {
        dpi: format === 'png' ? 96 : null,
        format,
        // The on-screen arrangement a grid figure keeps: the two panes side by side.
        gridColumns: views.length,
        height: 520,
        meta: {
          views: views.map((view) => ({
            fieldKey: view.scientificState.fieldKey,
            fieldKind: view.scientificState.fieldKind,
            filters: [...view.scientificState.filters],
            id: view.id,
            label: view.label,
            name: view.name,
            vectorField: view.data.vectorField,
            paga: view.data.paga,
            edges: null,
            smoke: false,
            tissueImage: null,
          })),
        },
        options: {
          axisLabelFontSizePx: 12,
          background: 'viewer',
          backgroundColor: '#ffffff',
          centroidLabelFontSizePx: 12,
          crop: null,
          depthSort3d: false,
          emphasizeSelection: false,
          fontFamily: 'Arial, sans-serif',
          fontSizePx: 12,
          height: 520,
          includeAxes,
          includeLegend: true,
          legendFontSizePx: 12,
          legendPosition: 'right',
          optimizedTargetCount: null,
          referenceGrid,
          selectionMutedOpacity: 0.15,
          showOrientation: true,
          sizeOf: 'plot',
          strategy,
          tickFontSizePx: 12,
          title: '',
          titleFontSizePx: 15,
          width: 900,
          xLabel: 'UMAP 1',
          yLabel: 'UMAP 2',
        },
        selection: {
          highlightArray: null,
          pageName: null,
          totalCount: 0,
        },
        title: '',
        views,
        width: 900,
      };
    };

    let strokes = 0;
    const originalStroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function stroke(...args) {
      strokes += 1;
      return originalStroke.apply(this, args);
    };
    const textCalls = [];
    const originalFillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function fillText(
      text,
      x,
      y,
      ...rest
    ) {
      textCalls.push({ text: String(text), x, y });
      return originalFillText.call(this, text, x, y, ...rest);
    };

    try {
      const equalPng = await renderFigureToPngBlob({
        payload: makePayload({ format: 'png' }),
      });
      const equalCalls = textCalls.splice(0);

      const differentPng = await renderFigureToPngBlob({
        payload: makePayload({
          format: 'png',
          includeAxes: false,
          legendDifference: true,
        }),
      });
      const differentCalls = textCalls.splice(0);

      const hybridSvgBlob = await renderFigureToSvgBlob({
        payload: makePayload({ format: 'svg' }),
      });
      const hybridSvg = await hybridSvgBlob.text();

      // The reference grid: the rules the PNG strokes are the lines the SVG
      // writes, in a single view and in every panel of a grid.
      const { readActiveReferenceGridAppearance } = await import('/assets/js/app/exports/figure/viewer-background.js');
      const lightGrid = readActiveReferenceGridAppearance({ getElementById: () => ({ value: 'grid' }) });
      const gridRules = {};
      for (const single of [true, false]) {
        const pngStrokes = async referenceGrid => {
          strokes = 0;
          await renderFigureToPngBlob({ payload: makePayload({ format: 'png', referenceGrid, single }) });
          return strokes;
        };
        const svgLines = async referenceGrid => {
          const svg = await (await renderFigureToSvgBlob({ payload: makePayload({ format: 'svg', referenceGrid, single }) })).text();
          return svg.match(/<line /g)?.length ?? 0;
        };
        gridRules[single ? 'single' : 'grid'] = {
          png: (await pngStrokes(lightGrid)) - (await pngStrokes(null)),
          svg: (await svgLines(lightGrid)) - (await svgLines(null)),
        };
      }
      textCalls.length = 0;

      return {
        gridRules,
        differentCalls,
        differentPng: {
          size: differentPng.size,
          type: differentPng.type,
        },
        equalCalls,
        equalPng: {
          size: equalPng.size,
          type: equalPng.type,
        },
        hybridSvg: {
          emptyCount: hybridSvg.match(/>No visible cells<\/text>/g)?.length ?? 0,
          imageCount: hybridSvg.match(/<image\b/g)?.length ?? 0,
          orientationCount: hybridSvg.match(/>az 0°<\/text>/g)?.length ?? 0,
          sharedLegendCount:
            hybridSvg.match(/font-weight="600">cluster<\/text>/g)?.length ?? 0,
          xAxisCount: hybridSvg.match(/>UMAP 1<\/text>/g)?.length ?? 0,
        },
      };
    } finally {
      CanvasRenderingContext2D.prototype.fillText = originalFillText;
      CanvasRenderingContext2D.prototype.stroke = originalStroke;
    }
  });

  for (const layout of ['single', 'grid']) {
    expect(result.gridRules[layout].svg, `${layout}: the SVG writes the grid`).toBeGreaterThan(20);
    expect(result.gridRules[layout].png, `${layout}: the PNG strokes the same rules`).toBe(result.gridRules[layout].svg);
  }

  expect(result.equalPng.type).toBe('image/png');
  expect(result.equalPng.size).toBeGreaterThan(100);
  expect(result.differentPng.type).toBe('image/png');
  expect(result.differentPng.size).toBeGreaterThan(100);

  const equalText = result.equalCalls.map(call => call.text);
  expect(equalText.filter(text => text === 'No visible cells')).toHaveLength(1);
  expect(equalText.filter(text => text === 'UMAP 1')).toHaveLength(1);
  expect(equalText.filter(text => text === 'UMAP 2')).toHaveLength(1);
  // Axes on the flat 2-D panel with cells, the orientation on the 3-D one.
  expect(equalText.filter(text => text === 'az 0°')).toHaveLength(1);
  expect(equalText.filter(text => text === 'cluster')).toHaveLength(1);
  // Each panel's title is the one the layout measured (`panelTitle`): its name, else its label,
  // after the representation it shows, as a 2-D and a 3-D one differ.
  expect(equalText).toContain('A. UMAP 2D · Visible');
  expect(equalText).toContain('B. UMAP 3D · Filtered cells');

  const paneLabels = result.equalCalls.filter(call =>
    call.text === 'A. UMAP 2D · Visible' || call.text === 'B. UMAP 3D · Filtered cells'
  );
  expect(paneLabels).toHaveLength(2);
  expect(paneLabels[0].x).toBeGreaterThan(20);
  expect(paneLabels[1].x).toBeGreaterThan(paneLabels[0].x + 100);
  expect(paneLabels.every(call => call.y > 20 && call.y < 80)).toBe(true);

  const differentText = result.differentCalls.map(call => call.text);
  // Panels whose legend models differ cannot share one legend, so each
  // panel draws its own instead of the grid drawing none.
  expect(differentText.filter(text => text === 'cluster')).toHaveLength(2);
  expect(differentText.filter(text => text === 'Alpha')).toHaveLength(2);
  expect(differentText.filter(text => text === 'Beta')).toHaveLength(2);
  expect(
    differentText.filter(text => text === 'No visible cells')
  ).toHaveLength(1);
  expect(differentText.filter(text => text === 'UMAP 1')).toHaveLength(0);

  // The two panel legends sit in different panels, to the right of each plot.
  const panelLegendTitles = result.differentCalls.filter(
    call => call.text === 'cluster'
  );
  expect(panelLegendTitles[1].x).toBeGreaterThan(panelLegendTitles[0].x + 300);
  expect(panelLegendTitles.every(call => call.y > 20)).toBe(true);

  expect(result.hybridSvg).toEqual({
    emptyCount: 1,
    imageCount: 2,
    orientationCount: 1,
    sharedLegendCount: 1,
    xAxisCount: 1,
  });
});
