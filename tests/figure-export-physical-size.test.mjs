/**
 * A figure's physical size: the person (and
 * `figure-export.set`) gives the figure's width in millimetres or as a
 * journal column, and the figure fills it exactly at its own height; text is
 * set in points and keeps its printed size; the SVG states millimetres, a
 * PNG is the width at its DPI. One model (`app/exports/figure/figure-size.js`), used by the
 * layout both renderers draw (`fillSingleViewFigure`, `fillGridFigure`,
 * `computeFigureLayout` with `height: null`) and by the preview.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeFigureLayout,
  computeGridFigureLayout,
  computeSingleViewLayout,
  fillGridFigure,
  fillSingleViewFigure,
} from '../assets/js/app/ui/modules/figure-export/utils/layout.js';
import {
  FIGURE_STANDARD_TEXT_PT,
  FIGURE_WIDTH_PRESETS,
  devicePxOf,
  figureLabelPt,
  figurePxOfPt,
  figureSizeText,
  figurePxOfMm,
  mmOfFigurePx,
} from '../assets/js/app/exports/figure/figure-size.js';
import { planFigureAxes } from '../assets/js/app/ui/modules/figure-export/components/axes-builder.js';
import { estimateTextWidth } from '../assets/js/utils/text-measure.js';

const CATEGORIES = ['Ductal', 'Ngn3 low EP', 'Ngn3 high EP', 'Pre-endocrine', 'Beta', 'Alpha', 'Delta', 'Epsilon'];
const categoryModel = (categories = CATEGORIES) => ({
  kind: 'category',
  categories,
  colors: new Uint8Array(categories.length * 3).fill(120),
  visible: new Uint8Array(categories.length).fill(1),
  order: categories.map((_, i) => i),
  picker: [],
  counts: null,
});
const AXES = { bounds: { minX: -8, maxX: 12, minY: -6, maxY: 9 }, xLabel: 'UMAP 1', yLabel: 'UMAP 2', tickFontPx: figurePxOfPt(6), labelFontPx: figurePxOfPt(7) };

test('one unit model: millimetres and points to figure pixels (1/96 inch), a PNG\'s pixels at its DPI', () => {
  assert.deepEqual(FIGURE_WIDTH_PRESETS, { 'single-column': 89, 'one-and-half-column': 120, 'double-column': 183 });
  assert.equal(figurePxOfMm(183), 692);
  assert.equal(figurePxOfMm(89), 336);
  // 180 mm is 680 figure pixels, not 1800.
  assert.equal(figurePxOfMm(180), 680);
  assert.ok(Math.abs(mmOfFigurePx(680) - 179.92) < 0.01);
  // 7 pt is 9 1/3 figure pixels: never rounded to whole pixels.
  assert.equal(figurePxOfPt(7), 28 / 3);
  assert.equal(figurePxOfPt(FIGURE_STANDARD_TEXT_PT.title), 32 / 3);
  // The category labels are to 6 pt what the ones on the plot are to 11 px, in half points.
  assert.deepEqual([11, 8, 22, 24, 40].map(figureLabelPt), [6, 4.5, 12, 13, 22]);
  // A 183 mm PNG at 300 dpi is 2163 px wide: 7.2 inches.
  assert.equal(devicePxOf(692, 300), 2163);
  assert.equal(figureSizeText({ width: 692, height: 400 }, 300), '183 × 106 mm, 2163 × 1250 px at 300 dpi');
  // Whole millimetres, as columns are given: an 89 mm column is 336 figure pixels (88.9 mm).
  assert.equal(figureSizeText({ width: 336, height: 200 }), '89 × 53 mm');
  assert.equal(figureSizeText({ width: 40, height: 30 }), '10.6 × 7.9 mm');
  assert.throws(() => figurePxOfMm(0), { code: 'figure-side' });
});

test('a single view fills the width exactly, at its own height, whatever its shape, legend and title', () => {
  let filled = 0;
  for (const [label, width] of Object.entries(FIGURE_WIDTH_PRESETS)) {
    const px = figurePxOfMm(width);
    for (const plotAspect of [0.5, 1, 1.6, 3]) {
      for (const legendPosition of ['right', 'bottom']) {
        for (const axes of [null, AXES]) {
          const options = {
            width: px,
            plotAspect,
            title: 'Pancreas · endocrine lineage',
            titleFontSizePx: figurePxOfPt(8),
            axes,
            includeLegend: true,
            legendPosition,
            legendModel: categoryModel(),
            legendFieldKey: 'clusters',
            legendFontSizePx: figurePxOfPt(7),
            measureText: estimateTextWidth,
          };
          const layout = fillSingleViewFigure({ ...options, height: null });
          const at = `${label} aspect ${plotAspect} legend ${legendPosition} axes ${axes !== null}`;
          // Exactly the width whenever a readable plot (80 px, 21 mm) fits it; else
          // a figure with a readable plot, wider than asked (said by the export
          // picture's notes), never a thumbnail beside an eight-column legend.
          const least = computeSingleViewLayout({ ...options, width: 80, height: Math.ceil(80 / plotAspect), figure: { width: px, height: null } });
          if (layout.totalWidth !== px) {
            assert.ok(layout.totalWidth > px && layout.plotRect.width >= 80 && layout.totalWidth <= least.totalWidth, at);
          }
          // A double column, and every legend below its plot, always fill it.
          if (label === 'double-column' || legendPosition === 'bottom') assert.equal(layout.totalWidth, px, at);
          // The plot keeps its view's shape, and its height is the figure's own.
          assert.ok(Math.abs(layout.plotRect.width / layout.plotRect.height - plotAspect) < 0.02, at);
          assert.ok(layout.totalHeight >= layout.plotRect.y + layout.plotRect.height, at);
          // The widest plot that fits: one figure pixel wider would not.
          if (layout.totalWidth === px) {
            const wider = computeSingleViewLayout({ ...options, width: layout.plotRect.width + 1, height: Math.ceil((layout.plotRect.width + 1) / plotAspect), figure: { width: px, height: null } });
            assert.ok(wider.totalWidth > px || wider.plotRect.width === layout.plotRect.width, at);
          }
          assert.equal(layout.titleRect.width, layout.totalWidth - layout.outerPadding * 2, at);
          if (layout.totalWidth === px) filled += 1;
        }
      }
    }
  }
  // Every one: a legend of eight names that would widen a short, wide plot's figure past its
  // column stands below the plot instead (`legendMovedBelow`), as a grid's legends do.
  assert.equal(filled, 48);
  const moved = fillSingleViewFigure({
    height: null,
    width: figurePxOfMm(89), plotAspect: 3, includeLegend: true, legendPosition: 'right',
    legendModel: categoryModel(), legendFieldKey: 'clusters', legendFontSizePx: figurePxOfPt(7), measureText: estimateTextWidth,
  });
  assert.equal(moved.legendMovedBelow, true);
  assert.ok(moved.legendRect.y >= moved.plotRect.y + moved.plotRect.height);
  const kept = fillSingleViewFigure({
    height: null,
    width: figurePxOfMm(183), plotAspect: 1, includeLegend: true, legendPosition: 'right',
    legendModel: categoryModel(), legendFieldKey: 'clusters', legendFontSizePx: figurePxOfPt(7), measureText: estimateTextWidth,
  });
  assert.equal(kept.legendMovedBelow, false);
  assert.ok(kept.legendRect.x >= kept.plotRect.x + kept.plotRect.width);
});

test('text keeps its point size at any width: the layout gives it as asked, never floored or rounded', () => {
  const at = width => fillSingleViewFigure({
    height: null,
    width: figurePxOfMm(width), plotAspect: 1, title: 'T', titleFontSizePx: figurePxOfPt(8), includeLegend: true,
    legendModel: categoryModel(), legendFieldKey: 'clusters', legendFontSizePx: figurePxOfPt(7), measureText: estimateTextWidth,
  });
  for (const width of [89, 183, 400]) {
    const layout = at(width);
    assert.equal(layout.titleFontPx, figurePxOfPt(8), `${width} mm`);
    assert.equal(layout.legendPlan.fontPx, figurePxOfPt(7), `${width} mm`);
  }
  // So are the axes, half a point apart and however small.
  for (const pt of [4, 6, 6.5, 7]) {
    const px = figurePxOfPt(pt);
    const { texts } = planFigureAxes({ ...AXES, plotWidth: 300, plotHeight: 200, tickFontPx: px, labelFontPx: px + 1, measureText: estimateTextWidth });
    assert.deepEqual(new Set(texts.map(text => text.fontPx)), new Set([px, px + 1]), `${pt} pt`);
  }
});

test('a figure whose text alone is wider than asked keeps a readable plot and is as wide as it needs', () => {
  const layout = fillSingleViewFigure({
    height: null,
    width: figurePxOfMm(10), plotAspect: 1, title: 'A title far wider than ten millimetres', titleFontSizePx: figurePxOfPt(8),
    includeLegend: false, measureText: estimateTextWidth,
  });
  assert.ok(layout.plotRect.width >= 37, `plot ${layout.plotRect.width}`);
  assert.ok(layout.totalWidth > figurePxOfMm(10));
});

test('a grid fills the width exactly in the on-screen arrangement, at its own height', () => {
  const view = key => ({ scientificState: { fieldKey: key, legendModel: categoryModel() } });
  const fill = (count, columns, width) => {
    const views = Array.from({ length: count }, (_, index) => view(index % 2 === 0 ? 'a' : 'b'));
    return fillGridFigure({
      height: null,
      width: figurePxOfMm(width),
      columns,
      views,
      plotAspects: views.map(() => 1.4),
      panelAxes: views.map(() => null),
      fontSize: figurePxOfPt(7),
      legendFontSizePx: figurePxOfPt(7),
      titleFontSizePx: figurePxOfPt(8),
      legendPosition: 'bottom',
      measureText: estimateTextWidth,
    });
  };
  for (const [count, columns, width] of [[2, 2, 89], [2, 1, 89], [3, 3, 183], [3, 1, 89], [4, 2, 183], [5, 3, 183]]) {
    const layout = fill(count, columns, width);
    const at = `${count} views in ${columns} columns, ${width} mm`;
    assert.equal(layout.totalWidth, figurePxOfMm(width), at);
    assert.equal(new Set(layout.panes.map(pane => pane.plotRect.y)).size, Math.ceil(count / columns), at);
  }
  // Three panels side by side with their own legends do not fit a single
  // column at a readable size: the figure keeps readable plots and is wider.
  const crowded = fill(3, 3, 89);
  assert.ok(crowded.totalWidth > figurePxOfMm(89));
  for (const pane of crowded.panes) assert.ok(pane.plotRect.width >= 80);
  // The arrangement is the screen's: a grid needs it given.
  assert.throws(() => computeGridFigureLayout({
    width: 600, height: 400, views: [view('a'), view('b')], plotAspects: [1, 1], panelAxes: [null, null], fontSize: 12, measureText: estimateTextWidth,
  }), { code: 'figure-grid-columns' });
});

test('a height asked is the figure\'s: exact, the plot in its shape and the largest that fits, the rest free', () => {
  const legend = { includeLegend: true, legendModel: categoryModel(), legendFieldKey: 'clusters', legendFontSizePx: figurePxOfPt(7), measureText: estimateTextWidth };
  for (const [widthMm, heightMm] of [[89, 60], [89, 120], [183, 60], [183, 110], [60, 60]]) {
    const width = figurePxOfMm(widthMm);
    const height = figurePxOfMm(heightMm);
    for (const plotAspect of [0.5, 1, 1.6, 3]) {
      for (const legendPosition of ['right', 'bottom']) {
        const options = { ...legend, width, height, plotAspect, legendPosition, axes: AXES, title: 'Islets', titleFontSizePx: figurePxOfPt(8) };
        const layout = fillSingleViewFigure(options);
        const at = `${widthMm} × ${heightMm} mm, aspect ${plotAspect}, legend ${legendPosition}`;
        const { plotRect } = layout;
        assert.ok(plotRect.width >= 80, at);
        assert.ok(Math.abs(plotRect.width - plotRect.height * plotAspect) <= Math.max(1, plotAspect), at);
        if (layout.totalWidth !== width || layout.totalHeight !== height) {
          // Larger, never smaller, and only because no readable plot fits, on whichever side the legend stands.
          assert.ok(layout.totalWidth >= width && layout.totalHeight >= height, at);
          assert.notEqual(`${widthMm} × ${heightMm}`, '183 × 110', at);
          for (const position of new Set([legendPosition, 'bottom'])) {
            for (let plotWidth = 80; plotWidth <= width; plotWidth += 1) {
              const other = computeSingleViewLayout({ ...options, legendPosition: position, width: plotWidth, height: Math.ceil(plotWidth / plotAspect), figure: { width, height } });
              assert.ok(other.totalWidth > width || other.totalHeight > height, `${at}: a plot ${plotWidth} wide fits`);
            }
          }
          continue;
        }
        // One figure pixel wider, the plot's figure is past the size.
        const placed = layout.legendMovedBelow ? 'bottom' : legendPosition;
        const wider = computeSingleViewLayout({ ...options, legendPosition: placed, width: plotRect.width + 1, height: Math.ceil((plotRect.width + 1) / plotAspect), figure: { width, height } });
        assert.ok(wider.totalWidth > width || wider.totalHeight > height || wider.plotRect.width === plotRect.width, at);
      }
    }
  }

  // Categories below a plot narrower than its figure stand side by side across the figure: the plot has the height.
  const low = fillSingleViewFigure({ ...legend, width: figurePxOfMm(183), height: figurePxOfMm(60), plotAspect: 1, legendPosition: 'bottom' });
  assert.ok(low.legendRect.width > low.plotRect.width * 2, `legend ${low.legendRect.width}, plot ${low.plotRect.width}`);
  assert.ok(low.legendPlan.rowsPerColumn <= 2);
  // And beside a plot lower than its figure, in the figure's height: one column of eight, not three of three.
  const beside = fillSingleViewFigure({ ...legend, width: figurePxOfMm(89), height: figurePxOfMm(70), plotAspect: 2, legendPosition: 'right' });
  assert.equal(beside.legendPlan.columns, 1);
  assert.ok(beside.legendRect.height > beside.plotRect.height);

  const views = ['a', 'b'].map(fieldKey => ({ scientificState: { fieldKey, legendModel: null } }));
  const grid = fillGridFigure({
    width: figurePxOfMm(183), height: figurePxOfMm(70), columns: 2, views, plotAspects: [1.4, 1.4], panelAxes: [null, null],
    fontSize: figurePxOfPt(7), legendFontSizePx: figurePxOfPt(7), titleFontSizePx: figurePxOfPt(8), legendPosition: 'bottom', measureText: estimateTextWidth,
  });
  assert.deepEqual([grid.totalWidth, grid.totalHeight], [figurePxOfMm(183), figurePxOfMm(70)]);
  for (const { plotRect } of grid.panes) assert.ok(plotRect.y + plotRect.height <= grid.totalHeight);
});

test('a panel is laid out for its map: beside or over a legend of any length its plot is no stamp, and it is as wide as its place', () => {
  const options = {
    axes: null, includeLegend: true, legendFieldKey: 'cell_type', legendFontSizePx: figurePxOfPt(7),
    title: '', titleFontSizePx: figurePxOfPt(8), measureText: estimateTextWidth, panel: true,
  };
  const names = count => Array.from({ length: count }, (_, i) => `Cycling fetal ventricular cardiomyocyte ${i}`);
  for (const count of [8, 20, 46, 68]) {
    for (const plotAspect of [1, 1.5]) {
      for (const [wide, high] of [[183, 60], [183, 120], [183, 250], [89, 60], [89, null]]) {
        const size = { width: figurePxOfMm(wide), height: high === null ? null : figurePxOfMm(high) };
        const asked = { ...options, ...size, plotAspect, legendModel: categoryModel(names(count)) };
        const alone = fillSingleViewFigure({ ...asked, legendPosition: 'right', includeLegend: false }).plotRect;
        const [right, bottom] = ['right', 'bottom'].map(legendPosition => fillSingleViewFigure({ ...asked, legendPosition }));
        for (const [side, layout] of [['right', right], ['bottom', bottom]]) {
          const at = `${count} names, ${side}, aspect ${plotAspect}, ${wide} × ${high} mm`;
          const { plotRect, legendRect } = layout;
          assert.equal(layout.totalWidth, size.width, `${at}: as wide as its place, so nothing of it is scaled down`);
          assert.ok(plotRect.width >= alone.width / 2, `${at}: a plot ${plotRect.width} of ${alone.width} wide`);
          if (layout.totalHeight <= (size.height ?? Infinity)) continue;
          // Higher than its place: no smaller than without its legend, nor lower than the legend under it where there is room.
          assert.ok(plotRect.width >= alone.width, `${at}: ${plotRect.width} of ${alone.width}`);
          if (legendRect.y >= plotRect.y + plotRect.height) assert.ok(plotRect.height >= legendRect.height - 1 || plotRect.width >= size.width - 4, `${at}: ${plotRect.height} over ${legendRect.height}`);
        }
        assert.equal(bottom.legendMovedBelow, false, 'a legend asked below stays there');
        if (right.legendMovedBelow) assert.deepEqual(right, { ...bottom, legendMovedBelow: true });
      }
    }
  }
  // A name wider than the place: as wide as the name, its plot as wide as the place.
  const narrow = { ...options, legendPosition: 'right', width: figurePxOfMm(60), height: figurePxOfMm(40), plotAspect: 1.2, legendModel: categoryModel(names(20)) };
  const layout = fillSingleViewFigure(narrow);
  assert.equal(layout.legendMovedBelow, true);
  assert.ok(layout.totalWidth > narrow.width && layout.totalWidth <= layout.legendRect.width + 2 * layout.outerPadding + 2);
  assert.ok(layout.plotRect.width >= narrow.width - 4 && layout.plotRect.width <= narrow.width, `${layout.plotRect.width} of ${narrow.width}`);
});

test('a payload\'s size is its figure\'s (the export panel), its place\'s on the figure page, or the box of its plot (a picture of a view)', () => {
  const renderState = {
    viewportWidth: 800, coveredLeft: 0, viewportHeight: 500, mvpMatrix: new Float32Array(16), viewMatrix: new Float32Array(16),
  };
  const payload = (sizeOf, height) => ({
    width: figurePxOfMm(120),
    height,
    gridColumns: 1,
    title: 'T',
    options: {
      sizeOf, crop: null, includeAxes: false, xLabel: '', yLabel: '', tickFontSizePx: 8, axisLabelFontSizePx: 9,
      titleFontSizePx: figurePxOfPt(8), includeLegend: false, legendPosition: 'right', legendFontSizePx: figurePxOfPt(7),
      fontFamily: 'Arial, Helvetica, sans-serif', fontSizePx: figurePxOfPt(7),
    },
    views: [{ renderState, scientificState: { dimensionLevel: 3, legendModel: null, fieldKey: null }, cameraState: null }],
    selection: { highlightArray: null, pageName: null, totalCount: 0 },
  });
  const filled = computeFigureLayout(payload('figure', null)).single;
  assert.equal(filled.totalWidth, figurePxOfMm(120));
  assert.ok(Math.abs(filled.plotRect.width / filled.plotRect.height - 1.6) < 0.01);
  const asked = computeFigureLayout(payload('figure', 200)).single;
  assert.deepEqual([asked.totalWidth, asked.totalHeight], [figurePxOfMm(120), 200]);
  assert.ok(asked.plotRect.height < 200);
  const boxed = computeFigureLayout(payload('plot', 100)).single;
  assert.equal(boxed.plotRect.height, 100);
  // A panel fills its place to the line around its plot: the page keeps it off its neighbours, a figure's own margins would shrink it.
  const place = { ...payload('panel', 200), title: '' };
  const panel = computeFigureLayout(place).single;
  assert.equal(panel.totalWidth, figurePxOfMm(120));
  assert.deepEqual([panel.plotRect.x, panel.plotRect.y], [2, 2]);
  assert.ok(panel.plotRect.height > 195 && panel.plotRect.height <= 196, `${panel.plotRect.height}`);
  assert.ok(panel.totalHeight <= 200);
  assert.equal(computeFigureLayout({ ...place, options: { ...place.options, sizeOf: 'figure' } }).single.plotRect.height, 140);
  // Higher than its width lets the plot be, it ends with its plot: the page goes on under it.
  const low = computeFigureLayout({ ...place, height: 600 }).single;
  assert.ok(Math.abs(low.totalHeight - (low.plotRect.height + 4)) <= 1 && low.totalHeight < 300, `${low.totalHeight}`);
  assert.equal(computeFigureLayout({ ...place, height: 600, options: { ...place.options, sizeOf: 'figure' } }).single.totalHeight, 600);
});
