/**
 * No analysis plot may draw one label on top of another, at any surface size.
 *
 * The sidebar preview and the expanded overlay are the same plot code given two
 * very different boxes. Text placed with a constant that happens to work in one
 * box lands on top of something in the other, and the result reads to a user as
 * a rendering bug rather than as a layout constant that was never checked.
 *
 * What this pins down is the collision a constant that works in one box
 * causes in the other:
 *
 * 1. The volcano plot's x-axis title clears the `Down (n)`
 *    entry of its own legend, in the sidebar preview and in the expanded
 *    overlay alike. The legend is not at `y: -0.14` (a fraction of the plot
 *    area's height) because Plotly places a bottom axis title within the
 *    bottom margin, which is a fixed pixel band: two independent offsets into
 *    one band collide as soon as the box changes size.
 *
 * 2. Categorical tick labels do not run into each other in the 224-pixel
 *    sidebar preview: the axis is thinned to what the drawn box can hold
 *    rather than to a fixed count, because drawing every category overlaps
 *    pairs at 224×180 and none at 720×380.
 *
 * 3. The dot plot's size legend title clears its color bar in the sidebar
 *    preview, its dots do not run into each other in the expanded view, and
 *    its gene names do not where the panel is narrow: the legends are not
 *    placed in fractions of a plot area whose height the preview does not
 *    fix. A gene set's name longer than its genes' columns ends inside the
 *    plot.
 *
 * 4. The enrichment plot names 20 groups in the sidebar at its narrowest
 *    without a scroll, and its row of legend dots ends inside the plot.
 *
 * 5. The correlation plot's per-page R² boxes are stacked more than one box
 *    is tall apart (not 15% of the plot's height), so the second does not
 *    cover the first in the two-page preview or in the expanded view, nor
 *    run under the legend in a narrow panel.
 *
 * 6. A legend of several rows above a plot ends above its marks and begins
 *    under the plot's toolbar at every size:
 *    on the page it is left out where the plot would have no room under it,
 *    and in a file never, which is as high as it needs. A pie's own title
 *    stands clear between the legend and the pie.
 *
 * 7. An axis's title ends inside the figure: one longer than the sidebar
 *    preview leaves it (a field's own key, a value's long name) stands on two
 *    lines there, whole, and on one in the expanded view.
 *
 * 7. Composition's bars by sample name every condition once under its bars,
 *    whole where its bars are wide enough, and every sample above them.
 *
 * 8. The samples' map of a study with many fields and samples keeps its two
 *    tables apart in a box lower than their rows, saying how many it shows,
 *    writes a number only in a cell that holds it, and ends the key of its
 *    colors inside the map.
 *
 * 9. What a person writes on a plot (its title, its axes' names) stands over it
 *    and at its axes, clear of all the plot says itself, on the page and in
 *    its file, and nothing of the plot in the room of its title; an axis whose
 *    ends they wrote is drawn from one to the other.
 *
 * 10. The title over a color bar that lies stands clear of the bar in a font
 *    whose lines are taller than the interface's.
 *
 * A text stands where the layout puts it whatever rectangle the engine gives
 * for it: Firefox's reaches past the letters, a Mac's by two pixels more, which
 * every run of Firefox stands in for (`helpers/mac-webkit.mjs`, `text-boxes`).
 *
 * Every plot laid out for its size is laid out again when it is resized
 * (`plots/size-fit.js`), so the checks also resize a drawn plot.
 *
 * The acceptance is geometric, measured from the rendered SVG rather than from
 * the layout object that was supposed to produce it. Tick labels are compared
 * as rotated quadrilaterals: an axis-aligned rectangle around diagonal text
 * reports overlaps that no reader can see, and a check built on that would
 * demand a thinning far more aggressive than the glyphs need.
 */
import { expect, test } from './helpers/test.mjs';
import { drawnAlone, drawnBeside } from '../helpers/dotplot-blocks.mjs';
import { CASES, drawInPanel } from './helpers/plot-drawings.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';


/**
 * The two boxes an analysis plot is drawn into.
 *
 * `sidebar` is the accordion preview: `--analysis-panel-width` minus its
 * padding, at the preview height the form-based UIs request. `expanded` is the
 * overlay's plot pane at the 860-pixel viewport of the screenshots.
 */
const SURFACES = Object.freeze([
  Object.freeze({ name: 'sidebar', width: 224, height: 180 }),
  Object.freeze({ name: 'expanded', width: 720, height: 380 }),
]);

/** Deterministic differential-expression results: 40 up, 70 down, 150 neutral. */
function volcanoResults() {
  const results = [];
  for (let index = 0; index < 40; index++) {
    results.push({
      gene: `UP${index}`,
      log2FoldChange: 1.5 + (index % 7) * 0.4,
      pValue: 1e-8 * (index + 1),
      adjustedPValue: 1e-7 * (index + 1),
    });
  }
  for (let index = 0; index < 70; index++) {
    results.push({
      gene: `DOWN${index}`,
      log2FoldChange: -1.5 - (index % 9) * 0.35,
      pValue: 1e-6 * (index + 1),
      adjustedPValue: 1e-5 * (index + 1),
    });
  }
  for (let index = 0; index < 150; index++) {
    results.push({
      gene: `NS${index}`,
      log2FoldChange: (index % 5) * 0.1 - 0.2,
      pValue: 0.2 + (index % 40) * 0.01,
      adjustedPValue: 0.4 + (index % 40) * 0.01,
    });
  }
  return results;
}

const VOLCANO_OPTIONS = Object.freeze({
  pValueThreshold: 0.05,
  foldChangeThreshold: 1,
  useAdjustedPValue: true,
  labelTopN: 15,
  pointSize: 6,
  showThresholdLines: true,
  highlightGenes: [],
  xLimit: 0,
  colorScheme: 'default',
  legendPosition: 'auto',
});

/**
 * Render one plot type into a host of an exact size and measure its text.
 *
 * Returns the bounding boxes, in host-relative pixels, of the x-axis title, the
 * legend, and every x tick label that Plotly actually drew.
 */
async function measurePlot(page, { modulePath, data, options, width, height }) {
  return await page.evaluate(
    async ({ modulePath: path, data: plotData, options: plotOptions, width: w, height: h }) => {
      const host = document.getElementById('plot-host');
      host.style.width = `${w}px`;
      host.style.height = `${h}px`;
      host.replaceChildren();

      const definition = (await import(path)).default;
      await definition.render(plotData, plotOptions, host);

      const hostBox = host.getBoundingClientRect();
      const relative = element => {
        const box = element.getBoundingClientRect();
        return {
          left: box.left - hostBox.left,
          right: box.right - hostBox.left,
          top: box.top - hostBox.top,
          bottom: box.bottom - hostBox.top,
        };
      };
      const boxOf = selector => {
        const element = host.querySelector(selector);
        return element === null ? null : relative(element);
      };

      // Tick labels are rotated, so an axis-aligned rectangle is the wrong
      // shape to compare: two diagonal labels can have overlapping enclosing
      // rectangles while no glyph of one touches a glyph of the other. Each
      // label is returned as the four corners of its own box carried through
      // its own transform, which is the shape the reader actually sees.
      const cornersOf = node => {
        const box = node.getBBox();
        // `getScreenCTM` maps the element's own coordinates to viewport CSS
        // pixels — the same space `getBoundingClientRect` reports — so the host
        // origin is subtracted rather than inverted through a second matrix.
        const matrix = node.getScreenCTM();
        return [
          [box.x, box.y],
          [box.x + box.width, box.y],
          [box.x + box.width, box.y + box.height],
          [box.x, box.y + box.height],
        ].map(([x, y]) => ({
          x: (matrix.a * x) + (matrix.c * y) + matrix.e - hostBox.left,
          y: (matrix.b * x) + (matrix.d * y) + matrix.f - hostBox.top,
        }));
      };

      const tickNodes = [...host.querySelectorAll('.xaxislayer-above .xtick text')];
      return {
        host: { width: hostBox.width, height: hostBox.height },
        axisTitle: boxOf('.g-xtitle'),
        legend: boxOf('.legend'),
        ticks: tickNodes.map(node => ({
          text: node.textContent,
          corners: cornersOf(node),
        })),
      };
    },
    { modulePath, data, options, width, height }
  );
}

function overlaps(first, second) {
  if (first === null || second === null) return false;
  return (
    first.left < second.right &&
    second.left < first.right &&
    first.top < second.bottom &&
    second.top < first.bottom
  );
}

function describe(box) {
  return box === null
    ? 'absent'
    : `[${box.left.toFixed(1)},${box.top.toFixed(1)} → `
      + `${box.right.toFixed(1)},${box.bottom.toFixed(1)}]`;
}

/**
 * Do two convex quadrilaterals share any area?
 *
 * Separating-axis test: two convex shapes are disjoint exactly when some edge
 * normal of one separates their projections. Exact for the rotated rectangles
 * tick labels occupy, where an axis-aligned test is not.
 */
function quadsOverlap(first, second) {
  for (const polygon of [first, second]) {
    for (let index = 0; index < polygon.length; index++) {
      const start = polygon[index];
      const end = polygon[(index + 1) % polygon.length];
      const axis = { x: -(end.y - start.y), y: end.x - start.x };
      const project = points => {
        let min = Infinity;
        let max = -Infinity;
        for (const point of points) {
          const value = (point.x * axis.x) + (point.y * axis.y);
          if (value < min) min = value;
          if (value > max) max = value;
        }
        return { min, max };
      };
      const a = project(first);
      const b = project(second);
      // A shared edge is contact, not overlap; require real interpenetration.
      if (a.max <= b.min + 1e-6 || b.max <= a.min + 1e-6) return false;
    }
  }
  return true;
}

function describeQuad(corners) {
  const xs = corners.map(corner => corner.x);
  const ys = corners.map(corner => corner.y);
  return `[${Math.min(...xs).toFixed(1)},${Math.min(...ys).toFixed(1)} → `
    + `${Math.max(...xs).toFixed(1)},${Math.max(...ys).toFixed(1)}]`;
}

test.describe('analysis plot label collisions', () => {
  test.beforeEach(async ({ page }) => {
    await openPlotHarness(page);
  });

  for (const surface of SURFACES) {
    test(`volcano axis title clears its legend (${surface.name})`, async ({ page }) => {
      const measured = await measurePlot(page, {
        modulePath: '/assets/js/app/analysis/plots/types/volcanoplot.js',
        data: { results: volcanoResults() },
        options: VOLCANO_OPTIONS,
        width: surface.width,
        height: surface.height,
      });

      // The axis title is not optional: an unlabeled axis cannot be read at
      // any size, so it is drawn on every surface.
      expect(measured.axisTitle, 'the volcano must draw its x-axis title')
        .not.toBeNull();
      expect(measured.axisTitle.bottom).toBeLessThanOrEqual(measured.host.height + 0.5);

      if (measured.legend !== null) {
        expect(
          overlaps(measured.axisTitle, measured.legend),
          `x-axis title ${describe(measured.axisTitle)} overlaps legend `
            + `${describe(measured.legend)} in the ${surface.name} surface`,
        ).toBe(false);

        // Below the title, not merely beside it: a legend that cleared the
        // title by drifting sideways would still cover the plot.
        expect(
          measured.legend.top,
          `the legend must sit below the x-axis title in the ${surface.name} surface`,
        ).toBeGreaterThanOrEqual(measured.axisTitle.bottom);

        // A label painted past the bottom edge is clipped away, not merely ugly.
        expect(measured.legend.bottom)
          .toBeLessThanOrEqual(measured.host.height + 0.5);
      }
    });
  }

  test('the volcano legend is kept wherever it fits', async ({ page }) => {
    const measured = await measurePlot(page, {
      modulePath: '/assets/js/app/analysis/plots/types/volcanoplot.js',
      data: { results: volcanoResults() },
      options: VOLCANO_OPTIONS,
      width: 720,
      height: 380,
    });

    // Dropping the legend is the concession the layout makes only when the band
    // it needs would squeeze the plot below its minimum. A surface with room
    // must still show it, or the collision would have been "fixed" by deleting
    // one of the two things that collided.
    expect(measured.legend, 'the expanded surface has room for the legend')
      .not.toBeNull();
  });

  for (const surface of SURFACES) {
    test(`gene heatmap axes never overprint (${surface.name})`, async ({ page }) => {
      const genes = Array.from({ length: 45 }, (_, index) => `MARKERGENE${index}`);
      const groups = Array.from({ length: 12 }, (_, index) => `Cell type ${index}`);
      const values = new Array(genes.length * groups.length);
      for (let index = 0; index < values.length; index++) {
        values[index] = Math.sin(index) * 2;
      }
      const measured = await measurePlot(page, {
        modulePath: '/assets/js/app/analysis/plots/types/gene-heatmap.js',
        data: {
          matrix: {
            values,
            genes,
            groupNames: groups,
            nRows: genes.length,
            nCols: groups.length,
            transform: 'zscore',
          },
        },
        options: {
          colorscale: 'RdBu',
          transform: 'zscore',
          reverseColorscale: true,
          rangeMode: 'auto',
          zmin: -3,
          zmax: 3,
          showValues: false,
          hasClustering: false,
          showRowDendrogram: false,
          showColDendrogram: false,
          legendPosition: 'auto',
        },
        width: surface.width,
        height: surface.height,
      });

      const collisions = [];
      for (let i = 0; i < measured.ticks.length; i++) {
        for (let j = i + 1; j < measured.ticks.length; j++) {
          const left = measured.ticks[i];
          const right = measured.ticks[j];
          if (quadsOverlap(left.corners, right.corners)) {
            collisions.push(
              `${left.text} ${describeQuad(left.corners)} × `
                + `${right.text} ${describeQuad(right.corners)}`
            );
          }
        }
      }
      expect(
        collisions,
        `overlapping gene tick labels in the ${surface.name} surface`,
      ).toEqual([]);
    });
  }

  for (const surface of SURFACES) {
    test(`categorical tick labels never overprint (${surface.name})`, async ({ page }) => {
      const categories = [
        'Erythroid progenitor', 'Megakaryocyte', 'Pro-B cell', 'Pre-B cell',
        'Naive B cell', 'Memory B cell', 'CD4 T cell', 'CD8 T cell',
        'Regulatory T cell', 'NK cell', 'Classical monocyte',
        'Non-classical monocyte', 'Plasmacytoid DC', 'Conventional DC',
        'Neutrophil', 'Eosinophil', 'Basophil', 'Mast cell',
      ];
      // One page whose cells carry each category a deterministic number of
      // times, which is the shape `PlotFactory.getSortedCategories` reads.
      const values = [];
      categories.forEach((category, index) => {
        for (let repeat = 0; repeat <= index; repeat++) values.push(category);
      });
      const measured = await measurePlot(page, {
        modulePath: '/assets/js/app/analysis/plots/types/barplot.js',
        data: [{ pageName: 'Page 1', values, cellCount: values.length }],
        options: {
          orientation: 'vertical',
          showValues: false,
          sortBy: 'count',
          normalize: false,
          barMode: 'group',
          showLegend: true,
          logScale: false,
        },
        width: surface.width,
        height: surface.height,
      });

      // Thinning is not hiding: an axis that answered the collision by drawing
      // one label, or none, would pass a pure overlap check while telling the
      // reader nothing. Both ends stay anchored so the axis remains readable.
      expect(
        measured.ticks.length,
        `the ${surface.name} surface must keep several category labels`,
      ).toBeGreaterThanOrEqual(3);
      const drawn = measured.ticks.map(tick => tick.text);
      // A name longer than its share of the box is cut, never left out.
      expect(drawn.some(text => text === 'Erythroid progenitor' || /^Eryth.*…/.test(text)), drawn.join(', ')).toBe(true);
      expect(drawn).toContain('Mast cell');

      const collisions = [];
      for (let i = 0; i < measured.ticks.length; i++) {
        for (let j = i + 1; j < measured.ticks.length; j++) {
          const left = measured.ticks[i];
          const right = measured.ticks[j];
          if (quadsOverlap(left.corners, right.corners)) {
            collisions.push(
              `${left.text} ${describeQuad(left.corners)} × `
                + `${right.text} ${describeQuad(right.corners)}`
            );
          }
        }
      }
      expect(
        collisions,
        `overlapping category tick labels in the ${surface.name} surface`,
      ).toEqual([]);
    });
  }

  test('fifty categories never overprint at any width: the principal components\' variance, from the sidebar to the expanded view', async ({ page }) => {
    // The PCA diagnostic's bars (`compute/diagnostics.js` `variance`): one category a component. At most widths
    // only some of the 50 labels fit; those kept must stay that far apart everywhere along the axis.
    const ratio = Array.from({ length: 50 }, (_, at) => 0.2 / (at + 1));
    let sum = 0;
    const data = [{
      pageName: 'Components',
      categories: ratio.map((_, at) => `PC${at + 1}`),
      heights: ratio,
      heightsLabel: 'variance ratio',
      line: { values: ratio.map(share => (sum += share)), name: 'cumulative' },
      variableInfo: { name: 'variance ratio' },
    }];
    const found = [];
    for (let width = 224; width <= 1100; width += 29) {
      const measured = await measurePlot(page, {
        modulePath: '/assets/js/app/analysis/plots/types/barplot.js',
        data,
        options: { sortBy: 'none', showLegend: false, markers: [] },
        width,
        height: 380,
      });
      const drawn = measured.ticks.map(tick => tick.text);
      expect(drawn, `both ends named at ${width} px`).toEqual(expect.arrayContaining(['PC1', 'PC50']));
      for (let i = 0; i < measured.ticks.length; i++) {
        for (let j = i + 1; j < measured.ticks.length; j++) {
          if (quadsOverlap(measured.ticks[i].corners, measured.ticks[j].corners)) found.push(`${width} px: ${drawn[i]} ${describeQuad(measured.ticks[i].corners)} × ${drawn[j]} ${describeQuad(measured.ticks[j].corners)}`);
        }
      }
    }
    expect(found, 'overlapping component labels').toEqual([]);
  });

  for (const surface of [...SURFACES, Object.freeze({ name: 'narrow sidebar', width: 200, height: 316 })]) {
    test(`dot plot names and legends never overprint (${surface.name})`, async ({ page }) => {
      // With a bracket over a gene set's columns and without: the plot, and the color bar beside it, begin lower. A
      // matrix has no size legend under the color bar. Proteins beside the genes have a color bar of their own.
      const { genes } = dotplotData();
      const beside = { ...drawnBeside(genes.slice(0, 5), ['CD3', 'CD19', 'CD45RA']), geneSets: [{ name: 'rna', start: 0, end: 5 }, { name: 'prot', start: 5, end: 8 }] };
      for (const [kind, parts] of [['with a gene set', {}], ['without', { geneSets: [] }], ['a matrix', { geneSets: [], layout: 'matrix' }], ['proteins beside', beside]]) {
        const found = await measureLabels(page, {
          modulePath: '/assets/js/app/analysis/plots/types/dotplot.js',
          data: { ...dotplotData(), ...parts },
          width: surface.width,
          height: Math.max(surface.height, 316),
          minimumWidth: true,
        });
        expect(found.items.some(item => item.key.startsWith('colorbar')), kind).toBe(true);
        // Two color bars beside a plot as low as this one leave its key of sizes the room of three.
        expect(found.items.filter(item => item.key.startsWith('dot ')).length, kind).toBe(kind === 'a matrix' ? 0 : kind === 'proteins beside' && surface.name === 'expanded' ? 3 : 5);
        expect(found.overlaps, `overlapping labels in the ${surface.name} dot plot, ${kind}`).toEqual([]);
        expect(found.outside, `labels past the edge of the ${surface.name} dot plot, ${kind}`).toEqual([]);
        // The color bar's title is whole, on as many lines as it takes.
        const titles = await page.evaluate(() => [...document.querySelectorAll('#plot-host .cbtitle text')].map(({ textContent }) => textContent));
        expect(titles.map(title => title.replaceAll(' ', '')).sort(), kind).toEqual((parts.scales ?? dotplotData().scales).map(({ label }) => label.replaceAll(' ', '')).sort());
      }
    });
  }

  test('an enrichment of 20 groups names every one in the sidebar at its narrowest, the sets over their marks, and in the expanded view', async ({ page }) => {
    const modulePath = '/assets/js/app/analysis/plots/types/enrichment-plot.js';
    const data = enrichmentData(20);
    // The narrowest: `sidebar-metrics.js` `SIDEBAR_MIN_WIDTH_PX` less what stands left and right of a plot in the panel.
    for (const width of [210, 490, 720]) {
      const { minWidth, height } = await page.evaluate(async ([path, drawn, at]) => (await import(path)).default.panelRoom(drawn, { width: at }), [modulePath, data, width]);
      expect(minWidth, `the width 20 groups need of ${width} px`).toBeLessThanOrEqual(width);
      const found = await measureLabels(page, { modulePath, data, width, height });
      expect(found.items.filter(item => /^label T cell \d+$/.test(item.key)).length, `groups named at ${width} px`).toBe(20);
      expect(found.items.filter(item => data.sets.some(({ label }) => item.key.endsWith(` ${label}`))).length, `sets named whole at ${width} px`).toBe(data.sets.length);
      expect(found.items.filter(item => item.key.startsWith('dot ')).length).toBe(5);
      expect(found.overlaps, `overlapping labels at ${width} px`).toEqual([]);
      expect(found.outside, `labels past the edge at ${width} px`).toEqual([]);
    }
  });

  for (const surface of [...SURFACES, Object.freeze({ name: 'narrow sidebar', width: 200, height: 180 })]) {
    test(`correlation statistics never overprint each other or the legend (${surface.name})`, async ({ page }) => {
      const found = await measureLabels(page, {
        modulePath: '/assets/js/app/analysis/plots/types/scatterplot.js',
        data: correlationData(),
        options: { showTrendline: true, showR2: true, showConfidenceInterval: true },
        width: surface.width,
        height: surface.height,
      });
      expect(found.items.some(item => item.key.includes('R²')), 'the statistics are shown').toBe(true);
      expect(found.overlaps, `overlapping labels in the ${surface.name} correlation plot`).toEqual([]);
      expect(found.outside, `labels past the edge of the ${surface.name} correlation plot`).toEqual([]);
    });
  }

  test('the samples\' map of 49 fields and 25 samples keeps its tables, their numbers and its key apart, from the sidebar to the expanded view', async ({ page }) => {
    const data = samplesMapData();
    for (const { width, height, view = 'all' } of [
      { width: 320, height: 1200 }, { width: 800, height: 600 }, { width: 1200, height: 640 }, { width: 1200, height: 1900 }, { width: 800, height: 600, view: 'alike' },
    ]) {
      const box = `${view} at ${width} × ${height}`;
      const { items, overlaps, outside } = await measureLabels(page, { modulePath: '/assets/js/app/analysis/plots/types/samples-map.js', data, options: { view }, width, height });
      expect(overlaps, box).toEqual([]);
      expect(outside, box).toEqual([]);
      const said = items.map(({ key }) => /· (\d+) of 49/.exec(key)?.[1]).filter(shown => shown !== undefined);
      const rows = items.filter(({ key }) => /^label field_/.test(key)).length;
      expect(rows, box).toBeGreaterThan(0);
      if (height > 1800) expect(said, box).toEqual([]);
      else for (const shown of said) expect(rows, box).toBe(said.length * Number(shown) - (view === 'alike' ? 1 : said.length - 1));
      // Its keys stand under the dots, within the map.
      const right = Math.max(...items.filter(({ key }) => key === 'legend').map(({ right: end }) => end), 0);
      if (view === 'all' && width > 520) expect(right, box).toBeLessThan(width / 2);
    }
  });

  test('the expanded correlation keeps one framed box per page', async ({ page }) => {
    const found = await measureLabels(page, {
      modulePath: '/assets/js/app/analysis/plots/types/scatterplot.js',
      data: correlationData(),
      options: { showTrendline: true, showR2: true, showConfidenceInterval: true },
      width: 720,
      height: 380,
    });
    expect(found.items.filter(item => item.key.includes('R²')).map(item => item.key)).toEqual([
      'annotation Page 1R² = 0.090r = 0.300n = 300',
      'annotation Rest of Page 1R² = 0.160r = 0.400n = 300',
    ]);
    expect(found.items.some(item => item.key === 'legend')).toBe(true);
  });

  const TYPES = ['Cardiomyocytes', 'Endothelial', 'Fibroblasts', 'Interstitial <cells>', 'Lymphoid cells', 'Mesothelial cells', 'Myeloid cells', 'Neuronal', 'Neuronal and glial progenitors', 'Smooth muscle', 'MEM'];
  const COLORS = TYPES.map((_, at) => `hsl(${at * 32}, 70%, 50%)`);
  const SAMPLES = Array.from({ length: 10 }, (_, at) => ({ label: `C${at + 82}_Kanemaru_et_al`, group: at < 6 ? 'F' : 'M' }));
  for (const [name, plotType, options, data] of [
    ['composition bars', 'composition-bars', {}, {
      bars: { types: TYPES, typeColors: COLORS, bars: SAMPLES, among: '', proportions: true, values: new Array(TYPES.length * SAMPLES.length).fill(1 / TYPES.length) },
      strips: null,
    }],
    ['violins side by side', 'violinplot', {}, ['F', 'M'].flatMap(pageName => TYPES.map((series, at) => (
      { pageName, series, color: COLORS[at], values: Array.from({ length: 40 }, (_, cell) => Math.sin(cell + at) * 3 + at), variableInfo: { name: 'n_genes', kind: 'continuous' } }
    )))],
    ['the pies of two pages', 'pieplot', { maxCategories: TYPES.length }, ['Selected', 'Aged group'].map((pageName, page) => ({
      pageName, values: TYPES.flatMap((type, at) => new Array(20 + ((at + page * 4) % TYPES.length) * 9).fill(type)),
      categoryKey: TYPES.map((type, at) => ({ value: type, name: type, color: COLORS[at] })),
    }))],
  ]) {
    test(`a legend of ${TYPES.length} rows above ${name} ends above the marks at every size, and a file has the room for it`, async ({ page }) => {
      /** Where the legend ends and the plot area begins, the names it says, and how high the plot area is. */
      const drawn = await page.evaluate(async ({ plotType: type, options: chosen, data: pageData }) => {
        const [{ plotTypeOf }, { plotFileOf }, { around, glyphCells }] = await Promise.all([
          import('/assets/js/app/analysis/plots/plot-picture.js'), import('/assets/js/app/analysis/plots/plot-file.js'), import('/tests/browser/helpers/drawn-text.mjs'),
        ]);
        const definition = await plotTypeOf(type);
        const host = document.getElementById('plot-host');
        const read = root => {
          // Its background: what of it is cut stands past it.
          const legend = root.querySelector('.legend .bg');
          const names = [...root.querySelectorAll('.legendtext')];
          const area = root.querySelector('.cartesianlayer .plot, .barlayer, .violinlayer, .pielayer');
          const marks = [...area.querySelectorAll('path')].map(mark => mark.getBoundingClientRect()).filter(box => box.height > 0);
          const titles = [...area.querySelectorAll('g.titletext')].map(title => around(glyphCells(title)));
          // What of the legend the toolbar would take the press of.
          const buttons = [...root.querySelectorAll('.modebar-btn')].map(button => button.getBoundingClientRect()).filter(({ width }) => width > 0);
          const covered = [...root.querySelectorAll('.legend .traces')].filter(entry => {
            const box = entry.querySelector('.legendtoggle').getBoundingClientRect();
            return buttons.some(button => box.left < button.right && box.right > button.left && box.top < button.bottom && box.bottom > button.top);
          }).map(entry => entry.textContent);
          return {
            covered, titles: titles.map(({ top, bottom }) => ({ top, bottom })),
            names: legend === null ? null : names.map(node => node.textContent),
            legendEnds: legend?.getBoundingClientRect().bottom ?? null, namesEnd: Math.max(...names.map(node => node.getBoundingClientRect().bottom)),
            marksBegin: Math.min(...marks.map(box => box.top)), legendBegins: legend === null ? null : legend.getBoundingClientRect().top - root.getBoundingClientRect().top,
          };
        };
        const found = [];
        // Its toolbar stands where the expanded view has it.
        host.classList.add('analysis-modal-plot');
        for (const [width, height] of [[210, 260], [336, 227], [454, 302], [454, 360], [720, 380], [1100, 600]]) {
          Object.assign(host.style, { width: `${width}px`, height: `${height}px` });
          host.replaceChildren();
          await definition.render(pageData, { ...definition.defaultOptions, ...chosen }, host);
          found.push({ at: `${width} x ${height} px on the page`, file: false, ...read(host) });
        }
        for (const [width, height] of [[89, 40], [89, 60], [120, 80], [183, 100]]) {
          const file = await plotFileOf({ plotType: type, pageData, options: chosen }, { format: 'svg', size: { width, height, dpi: 300 }, title: 'A plot', otherVersion: null });
          host.innerHTML = await file.image.text();
          found.push({ at: `a file of ${width} x ${height} mm`, file: true, height, given: file.height, larger: file.larger, ...read(host.firstElementChild) });
        }
        return found;
      }, { plotType, options, data });
      for (const { at, file, names, covered, titles, namesEnd, legendEnds, legendBegins, marksBegin, height, given, larger } of drawn) {
        if (file) expect(names, `the legend of ${at}`).not.toBeNull();
        expect(titles.length, `the titles of ${at}`).toBe(plotType === 'pieplot' ? data.length : 0);
        for (const { bottom } of titles) expect(marksBegin - bottom, `the room under a pie's title in ${at}`).toBeGreaterThan(2);
        if (names === null) continue;
        expect(covered, `names under the toolbar in ${at}`).toEqual([]);
        for (const { top } of titles) expect(top, `where a pie's title begins in ${at}`).toBeGreaterThanOrEqual(legendEnds);
        expect([...names].sort(), at).toEqual([...TYPES].sort());
        expect(legendBegins, `where the legend begins in ${at}`).toBeGreaterThanOrEqual(0);
        expect(namesEnd, `where the last name ends in the legend of ${at}`).toBeLessThanOrEqual(legendEnds);
        expect(legendEnds, `where the legend ends in ${at}`).toBeLessThanOrEqual(marksBegin + 1);
        if (file) expect(larger, `${at} is ${given} mm high`).toBe(given > height);
      }
      const shown = new Map(drawn.map(one => [one.at, one.names !== null]));
      expect(shown.get('210 x 260 px on the page'), 'the sidebar is too low for it').toBe(false);
      expect(shown.get('1100 x 600 px on the page'), 'the expanded view has the room').toBe(true);
    });
  }

  test('a pie says the names of three categories in the sidebar\'s preview, where a plot with axes leaves its legend out', async ({ page }) => {
    const names = await page.evaluate(async (types) => {
      const { plotTypeOf } = await import('/assets/js/app/analysis/plots/plot-picture.js');
      const drawnAs = async (type, data) => {
        const definition = await plotTypeOf(type);
        const host = document.createElement('div');
        Object.assign(host.style, { width: '200px', height: '180px' });
        document.getElementById('plot-host').replaceChildren(host);
        await definition.render(data, { ...definition.defaultOptions }, host);
        return [...host.querySelectorAll('.legendtext')].map(node => node.textContent);
      };
      const categoryKey = types.map((name, at) => ({ value: name, name, color: `hsl(${at * 90}, 70%, 50%)` }));
      return {
        pie: await drawnAs('pieplot', [{ pageName: 'Selected', values: types.flatMap((type, at) => new Array(3 - at).fill(type)), categoryKey }]),
        histogram: await drawnAs('histogram', types.map(pageName => ({ pageName, values: [1, 2, 2, 3, 3, 3], variableInfo: { name: 'n_genes', kind: 'continuous' } }))),
      };
    }, TYPES.slice(0, 3));
    expect(names).toEqual({ pie: TYPES.slice(0, 3), histogram: [] });
  });

  const LONG_TITLE = 'Share of the cells <moved> by it';
  const cells = Array.from({ length: 400 }, (_, index) => Math.sin(index) * 3 + (index % 7));
  const batches = ['P1', 'P2', 'P3'];
  for (const [name, axes, data] of [
    ['barplot', ['y'], [{ pageName: 'Batches', categories: batches, heights: [0.2, 0.5, 0.3], heightsLabel: LONG_TITLE, variableInfo: { name: LONG_TITLE } }]],
    ['histogram', ['x'], [{ pageName: 'Cells', values: cells, variableInfo: { name: 'percent_of_the_counts_in_mitochondrial_genes' } }]],
    ['violinplot', ['y'], batches.map(pageName => ({ pageName, values: cells, variableInfo: { name: 'percent_counts_mitochondrial' } }))],
    ['scatterplot', ['x', 'y'], [{ ...correlationData()[0], xLabel: 'percent_of_the_counts_in_mitochondrial_genes', yLabel: 'percent_counts_mitochondrial', colorValues: undefined, colorVariable: undefined }]],
  ]) {
    test(`the ${name}'s axis titles end inside the figure, whole: on two lines where one is too long`, async ({ page }) => {
      const modulePath = `/assets/js/app/analysis/plots/types/${name}.js`;
      /** The titles as they are read, by axis, and how many lines each is drawn on. */
      const titles = () => page.evaluate(which => Object.fromEntries(which.map(axis => {
        const text = document.querySelector(`#plot-host .g-${axis}title text`);
        const lines = [...text.querySelectorAll('tspan.line')];
        return [axis, { lines: Math.max(1, lines.length), text: text.textContent }];
      })), axes);
      const drawnOn = async (width, height, resizeTo = null) => {
        const { outside, overlaps } = await measureLabels(page, { modulePath, data, width, height, resizeTo });
        expect({ outside, overlaps }, `${name} at ${resizeTo ?? width} x ${height}`).toEqual({ outside: [], overlaps: [] });
        return titles();
      };
      const expanded = await drawnOn(720, 380);
      const preview = await drawnOn(224, 180);
      const { yLabel, xLabel, heightsLabel, variableInfo } = data[0];
      for (const axis of axes) {
        const whole = (axis === 'x' ? xLabel : yLabel ?? heightsLabel) ?? variableInfo.name;
        expect(expanded[axis], `${axis}, expanded`).toEqual({ lines: 1, text: whole });
        // The space a line is broken at is not drawn.
        expect(preview[axis].lines, `${axis}, preview`).toBe(2);
        expect(whole.replaceAll(' ', '')).toBe(preview[axis].text.replaceAll(' ', ''));
      }
      // Wider, a horizontal axis's title is whole again on one line.
      if (axes.includes('x')) expect((await drawnOn(224, 180, 720)).x.lines).toBe(1);
      if (axes.includes('x')) expect((await drawnOn(720, 180, 224)).x.lines).toBe(2);
    });
  }

  for (const [name, conditions, samples] of [
    ['two conditions of the same thirteen donors', ['Healthy', 'Severe COVID-19'], Array.from({ length: 13 }, (_, donor) => `D${donor + 1}`)],
    ['six conditions of long names', ['Healthy control', 'Mild COVID-19', 'Moderate COVID-19', 'Severe COVID-19, day 0 to 10', 'Severe COVID-19, day 11 to 20', 'Influenza A'], ['S1', 'S2', 'S3']],
    ['a condition of one sample beside one of ten', ['Pancreatic ductal adenocarcinoma', 'Normal'], null],
  ]) {
    test(`composition bars name every condition under its samples: ${name}`, async ({ page }) => {
      const modulePath = '/assets/js/app/analysis/plots/types/composition-bars.js';
      const bars = conditions.flatMap((group, at) => (samples ?? (at === 0 ? ['P1'] : Array.from({ length: 10 }, (_, i) => `N${i + 1}`))).map(label => ({ label, group })));
      const types = ['B cell', 'T cell', 'Monocyte'];
      const data = { bars: { types, typeColors: ['#4e79a7', '#f28e2b', '#59a14f'], bars, values: Float64Array.from({ length: types.length * bars.length }, () => 1 / types.length), among: '', proportions: true }, strips: null };
      for (const [width, height, resizeTo] of [[224, 260, null], [380, 260, null], [820, 420, null], [820, 260, 224], [224, 260, 820]]) {
        const where = `${resizeTo ?? width} x ${height}`;
        const found = await measureLabels(page, { modulePath, data, width, height, resizeTo });
        expect({ outside: found.outside, overlaps: found.overlaps }, where).toEqual({ outside: [], overlaps: [] });
        const named = found.items.filter(item => item.key.startsWith('annotation ')).sort((a, b) => a.left - b.left);
        // A name its bars are not wide for runs down and may be cut, never so that two read alike; what stands of it stands as in the whole.
        const written = named.map(item => item.key.slice('annotation '.length));
        expect(new Set(written).size, `${where}: ${written.join(' | ')}`).toBe(conditions.length);
        written.forEach((name, at) => {
          const whole = conditions[at].replaceAll(' ', '');
          const stretches = name.replaceAll(' ', '').split('…');
          let from = 0;
          for (const stretch of stretches) {
            const found = whole.indexOf(stretch, from);
            expect(found, `${where}: ${name}`).toBeGreaterThanOrEqual(from);
            from = found + stretch.length;
          }
          expect(stretches.join('').length, `${where}: ${name}`).toBeGreaterThan(3);
        });
        // Under the names of the samples.
        const ticks = found.items.filter(item => item.key.startsWith('label ') && bars.some(({ label }) => item.key === `label ${label}`));
        expect(Math.min(...named.map(item => item.top)), where).toBeGreaterThan(Math.max(...ticks.map(item => item.bottom)) - 0.5);
      }
    });
  }

  test('a title over a color bar stands clear of it in a font of taller lines, on every plot type', async ({ page }) => {
    // Engines round a font's lines to whole pixels, some up: the interface's own font, its lines higher and deeper by
    // more than that (WebKit draws it as it is).
    await page.addStyleTag({ content: `@font-face { font-family: 'Inter'; font-weight: 100 900; src: url('/assets/fonts/inter-latin.woff2') format('woff2'); ascent-override: 110%; descent-override: 45%; }` });
    await page.evaluate(() => document.fonts.load('10px Inter'));
    const under = [];
    for (const { name, type, data, options } of CASES) {
      await drawInPanel(page, { type, data, options });
      for (const { width, height } of [{ width: 224, height: 400 }, { width: 720, height: 460 }]) {
        const { overlaps } = await measureLabels(page, { options, width, height });
        expect(overlaps.filter(found => found.endsWith('× its title')), `${name} at ${width} px`).toEqual([]);
        if (await page.evaluate(() => [...document.querySelectorAll('#plot-host .colorbar')].some(bar => bar.querySelector('.cbtitle text') !== null && bar.querySelector('.cbfills').getBBox().width > bar.querySelector('.cbfills').getBBox().height))) under.push(`${type} at ${width}`);
      }
    }
    expect(new Set(under).size, `titles over a bar that lies: ${under.join(', ')}`).toBeGreaterThan(3);
  });

  const WRITTEN = { title: 'What the cells of <these> groups hold', xName: 'Across & along', yName: 'Upwards' };
  // Four plots a test: one page draws them all.
  for (let first = 0; first < CASES.length; first += 4) {
    const four = CASES.slice(first, first + 4);
    test(`what is written on a plot stands over it and at its axes, on the page and in its file: ${four.map(({ name }) => name).join(', ')}`, async ({ page }) => {
      for (const { name, type, data, options } of four) {
        await test.step(name, async () => {
          await drawInPanel(page, { type, data, options });
          /** What of it the plot takes, and with it the ends of its axes of numbers: a tenth of what each shows further in. */
          const { written, ends } = await page.evaluate(async words => {
            const { PlotRegistry } = await import('/assets/js/app/analysis/shared/plot-registry-utils.js');
            const { plotType, options: own } = window.__pictureDrawing;
            const drawnWith = PlotRegistry.mergeOptions(plotType, own);
            const taken = Object.entries(PlotRegistry.get(plotType).optionSchema).filter(([, { group, showWhen }]) => group === 'names' && (showWhen?.(drawnWith) ?? true)).map(([option]) => option);
            const full = document.querySelector('#plot-host .js-plotly-plot')._fullLayout;
            const limits = {};
            for (const side of ['x', 'y'].filter(each => taken.includes(`${each}From`))) {
              const { range: [from, to], tickformat, type: scale } = full[`${side}axis`];
              const read = value => (scale === 'log' ? 10 ** value : value) * (tickformat?.endsWith('%') ? 100 : 1);
              limits[side] = [from + (to - from) / 10, to - (to - from) / 10].map(read);
            }
            return { written: Object.fromEntries(Object.entries(words).filter(([option]) => taken.includes(option))), ends: limits };
          }, WRITTEN);
          const limits = Object.fromEntries(Object.entries(ends).flatMap(([side, [from, to]]) => [[`${side}From`, from], [`${side}To`, to]]));
          const names = Object.values(written);
          // In the sidebar a plot that says its room has it, with its title's: one its names need wider scrolls.
          const preview = await page.evaluate(async chosen => {
            const { previewRoom } = await import('/assets/js/app/analysis/ui/components/plot-room.js');
            const { plotType, pageData, options: own } = window.__pictureDrawing;
            const panel = document.createElement('div');
            panel.style.width = '224px';
            const inPanel = panel.appendChild(document.createElement('div'));
            document.body.append(panel);
            const room = previewRoom(inPanel, { plotType, pageData, options: { ...own, ...chosen } });
            panel.remove();
            return { width: Math.max(224, room?.minWidth ?? 0), height: room?.height ?? 300 };
          }, { ...written, ...limits });
          for (const { width, height } of [{ width: 720, height: 460 }, preview]) {
            const at = `${width} x ${height}`;
            const bare = await measureLabels(page, { options: { ...options, ...limits }, width, height });
            const drawn = await measureLabels(page, { options: { ...options, ...written, ...limits }, width, height });
            const isNew = found => !bare.overlaps.includes(found) && !bare.outside.includes(found);
            expect({ overlaps: drawn.overlaps.filter(isNew), outside: drawn.outside.filter(isNew) }, at).toEqual({ overlaps: [], outside: [] });
            if (width === 720) expect(names.filter(words => !drawn.items.some(({ key }) => key.endsWith(` ${words}`))), `not drawn at ${at}`).toEqual([]);
            const title = drawn.items.find(({ key }) => key.startsWith('title '));
            expect(title.bottom, `the title's room at ${at}`).toBeLessThanOrEqual(drawn.titleRoom);
            const over = drawn.items.filter(item => item !== title && item.top < drawn.titleRoom - 0.5).map(({ key }) => key);
            expect(over, `not under the title at ${at}`).toEqual([]);
            for (const [side, range] of Object.entries(ends)) {
              for (const [end, value] of range.entries()) expect(drawn.ranges[side][end], `${side}, end ${end}, at ${at}`).toBeCloseTo(value, 6);
            }
          }
          // The file is the plot it was in the panel: every word of it, and no tick past the ends written.
          const file = await page.evaluate(async chosen => {
            const { plotFileOf } = await import('/assets/js/app/analysis/plots/plot-file.js');
            const drawing = window.__pictureDrawing;
            const { image } = await plotFileOf({ ...drawing, options: { ...drawing.options, ...chosen } }, { format: 'svg', size: { width: 183, height: 120, dpi: 300 }, title: 'A plot', otherVersion: null });
            const svg = new DOMParser().parseFromString(await image.text(), 'image/svg+xml');
            const ticks = side => [...svg.querySelectorAll(`.${side}tick text`)].map(node => Number.parseFloat(node.textContent.replace('−', '-'))).filter(Number.isFinite);
            return { texts: [...svg.querySelectorAll('text')].map(node => node.textContent), ticks: { x: ticks('x'), y: ticks('y') } };
          }, { ...written, ...limits });
          expect(names.filter(words => !file.texts.includes(words)), 'not in the file').toEqual([]);
          for (const [side, [from, to]] of Object.entries(ends)) {
            expect(file.ticks[side].length, `the ticks of ${side} in the file`).toBeGreaterThan(0);
            for (const tick of file.ticks[side]) expect(tick >= from - 1e-9 && tick <= to + 1e-9, `${tick} on ${side}, written from ${from} to ${to}`).toBe(true);
          }
        });
      }
    });
  }

  for (const modulePath of [
    '/assets/js/app/analysis/plots/types/dotplot.js',
    '/assets/js/app/analysis/plots/types/scatterplot.js',
  ]) {
    test(`a ${modulePath.split('/').at(-1)} drawn wide and then narrowed is laid out again`, async ({ page }) => {
      const dot = modulePath.endsWith('dotplot.js');
      const found = await measureLabels(page, {
        modulePath,
        data: dot ? dotplotData() : correlationData(),
        options: dot ? {} : { showTrendline: true, showR2: true, showConfidenceInterval: true },
        width: 480,
        height: dot ? 316 : 180,
        resizeTo: dot ? 240 : 200,
      });
      expect(found.overlaps).toEqual([]);
      expect(found.outside).toEqual([]);
    });
  }
});

/** A dot plot of eight genes in eight groups, as the dot plot analysis builds it. */
function dotplotData() {
  const genes = ['Krt19', 'Sox9', 'Neurog3', 'Fev', 'Ins1', 'Gcg', 'Sst', 'Ghrl'];
  const groups = ['Ductal', 'Ngn3 low EP', 'Ngn3 high EP', 'Pre-endocrine', 'Beta', 'Alpha', 'Delta', 'Epsilon'];
  const n = genes.length * groups.length;
  const color = Array.from({ length: n }, (_, index) => (index * 37) % 100);
  return {
    // What the colors are, with the units of its values, as the dot plot's form says it (`dotplot-blocks.js`).
    ...drawnAlone(genes, { label: 'Mean in expressing cells · log1p(norm.)' }),
    // The first is wider than its three genes, and than the room left of them.
    geneSets: [{ name: 'Ducts and the first endocrine progenitors', start: 0, end: 3 }, { name: 'Set 2', start: 3, end: genes.length }],
    groups,
    cellCounts: groups.map(() => 400),
    color,
    fraction: Array.from({ length: n }, (_, index) => ((index * 53) % 100) / 100),
    // Every cell of a group holds a value of every gene.
    measured: Array.from({ length: n }, () => 400),
    mean: color,
    maxDotSize: 'auto',
    layout: 'dot',
    swap: false, splits: null,
  };
}

/** Two pages of a correlation colored by cell type. */
function correlationData() {
  const types = ['Ngn3 low EP', 'Alpha', 'Beta', 'Delta', 'Ductal', 'Epsilon', 'Ngn3 high EP', 'Pre-endocrine'];
  return [0, 1].map(pageIndex => {
    const x = [];
    const y = [];
    const colorValues = [];
    for (let index = 0; index < 300; index++) {
      const seed = Math.sin(index * 12.9898 + pageIndex) * 43758.5453;
      const unit = seed - Math.floor(seed);
      x.push(unit * 1.2 - 0.2);
      y.push(unit * 0.5 + Math.cos(index) * 0.4);
      colorValues.push(types[index % types.length]);
    }
    const r = 0.3 + pageIndex * 0.1;
    return {
      pageId: `page-${pageIndex}`,
      pageName: pageIndex === 0 ? 'Page 1' : 'Rest of Page 1',
      xValues: x,
      yValues: y,
      r,
      rSquared: r * r,
      pValue: pageIndex === 0 ? 0.002 : 1e-6,
      slope: 0.4,
      intercept: -0.1,
      xVariable: 'S_score',
      yVariable: 'G2M_score',
      xLabel: 'S_score',
      yLabel: 'G2M_score',
      colorValues,
      colorVariable: 'cell_type',
      // The legend's key of the cell types (`DataLayer.categoryKeyOf`), in the pancreas palette's first colors.
      categoryKey: types.map((type, index) => ({ value: type, name: type, color: ['#ff9900', '#0077c8', '#ad50e0', '#ffe500', '#00b783', '#e61977', '#4cafee', '#d15f00'][index] })),
    };
  });
}

/** An enrichment's strongest sets in `groups` groups, the strongest dot as strong as a dot can say (`enrichment-table.js` `EnrichmentPicture`). */
/** A study of 49 fields and 25 samples, colored by the sample. */
function samplesMapData() {
  const samples = Array.from({ length: 25 }, (_, i) => `S${i + 20}`);
  const fields = Array.from({ length: 49 }, (_, i) => `field_${i}_${'of_the_study'.slice(0, (i * 5) % 13)}`);
  return {
    name: 'T cells', components: [0.5, 0.2, 0.1, 0.05, 0.02],
    points: { names: samples, x: samples.map((_, i) => Math.sin(i * 1.3) * 9), y: samples.map((_, i) => Math.cos(i * 2.1) * 6), far: samples.map((_, i) => i === 0), hover: samples },
    color: { field: 'sample', values: null, categories: samples, colors: samples.map((_, i) => `hsl(${(i * 137) % 360} 60% 50%)`), ofPoints: samples.map((_, i) => i) },
    rows: fields.map((name, at) => ({ name, title: name, told: Array.from({ length: 5 }, (_, component) => Math.abs(Math.sin(at + component))) })),
    alike: Array.from({ length: fields.length ** 2 }, (_, i) => Math.abs(Math.cos(i))),
  };
}

function enrichmentData(groups) {
  const sets = ['TNFA SIGNALING VIA NFKB', 'EPITHELIAL MESENCHYMAL TRANSITION', 'INTERFERON ALPHA RESPONSE', 'MYC TARGETS V1', 'APOPTOSIS', 'COMPLEMENT'];
  const n = sets.length * groups;
  return {
    layout: 'dots', effectLabel: 'NES', signed: true, credit: '', strengthLabel: 'Adjusted p', strengthShort: 'adj. p', absentText: 'not tested', emptyText: 'No set to show',
    sets: sets.map(label => ({ name: `HALLMARK_${label.replaceAll(' ', '_')}`, label })),
    columns: Array.from({ length: groups }, (_, at) => ({ name: `T cell ${at}`, color: null })),
    effect: Array.from({ length: n }, (_, at) => ((at * 37) % 40) / 10 - 2),
    strength: Array.from({ length: n }, (_, at) => 10 ** -((at * 7) % 12)),
    facts: Array.from({ length: n }, () => []),
    pending: Array.from({ length: n }, () => 0),
  };
}

/**
 * Draw one plot into a host of an exact size (a dot plot no narrower than it
 * names every gene and group, as its preview is) and measure every label it
 * drew: annotations, the legend's box, the color bar's bar, ticks and title,
 * the size legend's dots and the tick labels. Returns the labels, every pair
 * that overlaps and every label past the host's edge.
 */
async function measureLabels(page, { modulePath = null, data = null, options = {}, width, height, minimumWidth = false, resizeTo = null }) {
  return await page.evaluate(async args => {
    const host = document.getElementById('plot-host');
    host.replaceChildren();
    const { plotTypeOf } = await import('/assets/js/app/analysis/plots/plot-picture.js');
    const definition = args.modulePath === null ? await plotTypeOf(window.__pictureDrawing.plotType) : (await import(args.modulePath)).default;
    args.data ??= window.__pictureDrawing.pageData;
    let drawnWidth = args.width;
    if (args.minimumWidth) drawnWidth = definition.leastSize(args.data, { width: args.width, height: args.height }).width;
    host.style.width = `${drawnWidth}px`;
    host.style.height = `${args.height}px`;
    const { PlotRegistry } = await import('/assets/js/app/analysis/shared/plot-registry-utils.js');
    const { loadPlotly } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const Plotly = await loadPlotly();
    const figure = await definition.render(args.data, PlotRegistry.mergeOptions(definition.id, args.options), host, null);
    if (args.resizeTo !== null) {
      // As the responsive resize does (`shared/plotly-render-slot.js`).
      const { refitToSize } = await import('/assets/js/app/analysis/plots/size-fit.js');
      drawnWidth = args.resizeTo;
      host.style.width = `${drawnWidth}px`;
      await Plotly.Plots.resize(figure);
      await refitToSize(figure);
    }
    // What is drawn, in host pixels. Text is measured by its glyphs' cells, as
    // the plot places it, not by its client rectangle or `getBBox`, which
    // Firefox pads; an annotation by its frame only where the frame is drawn.
    const { around, glyphCells, onPage } = await import('/tests/browser/helpers/drawn-text.mjs');
    const hostBox = host.getBoundingClientRect();
    const inHost = ({ left, top, right, bottom }) => ({ left: left - hostBox.left, top: top - hostBox.top, right: right - hostBox.left, bottom: bottom - hostBox.top });
    const toHost = (element, box) => inHost(onPage(element, box));
    const drawnFrame = element => {
      const frame = element.querySelector('rect.bg');
      if (frame === null) return null;
      const style = getComputedStyle(frame);
      const stroked = style.stroke !== 'none' && Number.parseFloat(style.strokeWidth) > 0 && Number.parseFloat(style.strokeOpacity) > 0;
      const filled = style.fill !== 'none' && Number.parseFloat(style.fillOpacity) > 0 && !/rgba\(\d+, \d+, \d+, 0\)/.test(style.fill);
      return stroked || filled ? toHost(frame, frame.getBBox()) : null;
    };
    const boxOf = element => {
      if (element instanceof SVGTextElement || (element instanceof SVGGElement && element.querySelector('text') !== null)) {
        const parts = glyphCells(element).map(inHost);
        const frame = drawnFrame(element);
        if (frame !== null) parts.push(frame);
        if (parts.length > 0) return around(parts);
      }
      return toHost(element, element.getBBox());
    };
    const items = [];
    const overlaps = [];
    host.querySelectorAll('.infolayer .annotation').forEach(element => {
      items.push({ key: `annotation ${element.textContent}`, ...boxOf(element) });
    });
    host.querySelectorAll('.infolayer .legend rect.bg').forEach(element => items.push({ key: 'legend', ...boxOf(element) }));
    host.querySelectorAll('.infolayer .colorbar').forEach((element, index) => {
      const parts = [...element.querySelectorAll('.cbfills, .cbaxis text, .cbtitle text')].map(boxOf);
      if (parts.length > 0) items.push({ key: `colorbar ${index}`, ...around(parts) });
      const [bar, title] = ['.cbfills', '.cbtitle text'].map(part => element.querySelector(part)).map(part => (part === null ? null : boxOf(part)));
      if (bar !== null && title !== null && title.left < bar.right && bar.left < title.right && title.top < bar.bottom - 0.5 && bar.top < title.bottom - 0.5) overlaps.push(`colorbar ${index} × its title`);
    });
    // The size legend's dots: the round shapes.
    host.querySelectorAll('.shapelayer path').forEach((element, index) => {
      const box = element.getBBox();
      if (box.width > 0 && Math.abs(box.width - box.height) < 1) items.push({ key: `dot ${index}`, ...boxOf(element) });
    });
    host.querySelectorAll('.g-gtitle').forEach(element => items.push({ key: `title ${element.textContent}`, ...boxOf(element) }));
    host.querySelectorAll('.xtick text, .ytick text, .x2tick text, .y2tick text, .y3tick text, .g-xtitle, .g-ytitle, .heatmap-label text').forEach(element => {
      if (element.textContent) items.push({ key: `label ${element.textContent}`, ...boxOf(element) });
    });
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        // Touching is not overlapping: half a pixel of anti-aliasing either way.
        if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) {
          overlaps.push(`${a.key} × ${b.key}`);
        }
      }
    }
    const outside = items
      .filter(item => item.left < -0.5 || item.top < -0.5 || item.right > drawnWidth + 0.5 || item.bottom > args.height + 0.5)
      .map(item => item.key);
    // The ends of the axes of numbers, as their ticks say them.
    const ranges = Object.fromEntries(['x', 'y'].map(side => {
      const { range = [], type, tickformat } = figure._fullLayout[`${side}axis`] ?? {};
      return [side, range.map(value => (type === 'log' ? 10 ** value : value) * (tickformat?.endsWith('%') ? 100 : 1))];
    }));
    // What the plot is laid out under: its title's room.
    return { items, overlaps, outside, ranges, titleRoom: figure._fullLayout.meta?.cellucidTitleRoom ?? 0 };
  }, { modulePath, data, options, width, height, minimumWidth, resizeTo });
}

