/**
 * A thinned categorical axis still names both of its ends.
 *
 * `analysis-plot-label-collisions.spec.mjs` proves the sidebar stops
 * overprinting eighteen cell-type names. It cannot see the other end of the
 * same range: eighteen categories make `configureCategoricalAxes` rotate the
 * axis, which multiplies the capacity, and its acceptance is "at least three
 * labels survive". Below the fit the axis must not keep exactly one.
 *
 * Eight categories is the case that reaches it, and it is the case the product
 * ships: `cell_type` and `clusters` in the published pancreas dataset
 * hold eight, one short of the rotation threshold, so the axis is drawn upright
 * and a name like `Pre-endocrine` needs most of the 149px the sidebar leaves
 * between its margins. The capacity is one, and one label under eight bars tells
 * a reader nothing.
 *
 * The acceptance is measured from the rendered SVG, not from the layout that
 * was meant to produce it, because the whole question is whether two labels
 * drawn at the ends of a narrow box actually clear each other.
 *
 * And a category axis stays one when its names are numbers: groups "0", "1",
 * … in an order of the plot's own are drawn, by every plot type that has a
 * category axis, in that order and named, each mark at its group's name, and
 * a heatmap's trees on its columns and rows, zoomed or not.
 */
import { expect, test } from './helpers/test.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';


/** The accordion preview: `--analysis-panel-width` less its padding. */
const SIDEBAR = Object.freeze({ width: 224, height: 180 });

// The cellucid-datasets Pancreas dataset's `cell_type` categories, in descending count
// order so `PlotFactory.getSortedCategories(pageData, 'count')` reproduces it.
const PANCREAS_CELL_TYPES = Object.freeze([
  'Ductal', 'Ngn3 high EP', 'Pre-endocrine', 'Beta',
  'Alpha', 'Ngn3 low EP', 'Delta', 'Epsilon',
]);

/**
 * Separating-axis test over the rotated quadrilaterals tick labels occupy. An
 * axis-aligned rectangle around diagonal text reports overlaps no reader sees.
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

async function measureCategoricalTicks(page, { values, width, height }) {
  return await page.evaluate(
    async ({ values: cellValues, width: w, height: h }) => {
      const host = document.getElementById('plot-host');
      host.style.width = `${w}px`;
      host.style.height = `${h}px`;
      host.replaceChildren();

      const definition = (
        await import('/assets/js/app/analysis/plots/types/barplot.js')
      ).default;
      await definition.render(
        [{ pageName: 'Page 1', values: cellValues, cellCount: cellValues.length }],
        {
          orientation: 'vertical',
          showValues: false,
          sortBy: 'count',
          normalize: false,
          barMode: 'group',
          showLegend: true,
          logScale: false,
        },
        host,
      );

      const hostBox = host.getBoundingClientRect();
      const cornersOf = node => {
        const box = node.getBBox();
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

      return {
        bars: host.querySelectorAll('.barlayer .point').length,
        ticks: [...host.querySelectorAll('.xaxislayer-above .xtick text')]
          .map(node => ({ text: node.textContent, corners: cornersOf(node) })),
      };
    },
    { values, width, height },
  );
}

test.describe('categorical tick anchoring', () => {
  test.beforeEach(async ({ page }) => {
    await openPlotHarness(page);
  });

  test('eight upright cell types keep both ends of the sidebar axis', async ({ page }) => {
    // Strictly descending counts, so the drawn order is the listed order.
    const values = [];
    PANCREAS_CELL_TYPES.forEach((category, index) => {
      for (let repeat = 0; repeat < PANCREAS_CELL_TYPES.length - index; repeat++) {
        values.push(category);
      }
    });

    const measured = await measureCategoricalTicks(page, {
      values,
      width: SIDEBAR.width,
      height: SIDEBAR.height,
    });

    expect(
      measured.bars,
      'the fixture must draw every one of the eight categories',
    ).toBe(PANCREAS_CELL_TYPES.length);

    const drawn = measured.ticks.map(tick => tick.text);
    expect(
      drawn.length,
      'a sidebar that answers a crowded axis with a single label is not a '
        + 'thinned axis, it is an unreadable one',
    ).toBeGreaterThanOrEqual(2);
    expect(drawn[0]).toBe(PANCREAS_CELL_TYPES[0]);
    expect(drawn.at(-1)).toBe(PANCREAS_CELL_TYPES.at(-1));

    // Every label drawn still names one category: its whole name, or its
    // beginning where the name is longer than its share of the box.
    for (const text of drawn) {
      const [start, end = ''] = text.split('…');
      expect(PANCREAS_CELL_TYPES.filter(name => (text.includes('…') ? name.startsWith(start) && name.endsWith(end) : name === text)), text).toHaveLength(1);
    }

    const collisions = [];
    for (let i = 0; i < measured.ticks.length; i++) {
      for (let j = i + 1; j < measured.ticks.length; j++) {
        const left = measured.ticks[i];
        const right = measured.ticks[j];
        if (quadsOverlap(left.corners, right.corners)) {
          collisions.push(
            `${left.text} ${describeQuad(left.corners)} × `
              + `${right.text} ${describeQuad(right.corners)}`,
          );
        }
      }
    }
    expect(
      collisions,
      'anchoring both ends must not reintroduce the overprinting it replaced',
    ).toEqual([]);
  });
});

/**
 * Groups named by numbers ("0", "1", … : Leiden's and Louvain's clusters, samples by number) in an order of the
 * plot's own (by count, by a tree's leaves): every plot type that draws them on a category axis draws them as
 * categories, in that order, each mark at its group's name. Plotly makes an axis whose names are all numbers a
 * linear one unless it is told its type, and the marks then stand at those numbers.
 */
const NUMBERED = Object.freeze(['4', '7', '0', '12', '1']);

/** Values whose counts fall in NUMBERED's order: its first name the most often. */
const byCount = () => NUMBERED.flatMap((name, at) => Array(NUMBERED.length - at).fill(name));

/** A tree over NUMBERED's places, as the dendrogram diagnostic gives it: leaves are places in the drawn order. */
const tree = () => {
  const leaf = id => ({ isLeaf: true, id });
  const join = (left, right, height) => ({ isLeaf: false, left, right, height });
  return join(join(leaf(0), leaf(1), 1), join(leaf(2), join(leaf(3), leaf(4), 0.5), 2), 3);
};

const NUMBERED_CASES = Object.freeze([
  { name: 'bar plot, upright', type: 'barplot', axes: { x: 'forward' }, marks: '.barlayer .point', along: 'x',
    data: () => [{ pageId: 'p', pageName: 'Page 1', values: byCount(), cellCount: 15 }], options: { orientation: 'vertical', sortBy: 'count' } },
  { name: 'bar plot, lying', type: 'barplot', axes: { y: 'up' }, marks: '.barlayer .point', along: 'y',
    data: () => [{ pageId: 'p', pageName: 'Page 1', values: byCount(), cellCount: 15 }], options: { orientation: 'horizontal', sortBy: 'count' } },
  { name: 'box plot of pages', type: 'boxplot', axes: { x: 'forward' }, marks: '.boxlayer .trace', along: 'x',
    data: () => NUMBERED.map((name, at) => ({ pageId: name, pageName: name, values: Float64Array.from({ length: 20 }, (_, i) => at + Math.sin(i)), variableInfo: { name: 'score', kind: 'continuous' } })), options: { showPoints: 'none' } },
  { name: 'violin plot of pages', type: 'violinplot', axes: { x: 'forward' }, marks: '.violinlayer .trace', along: 'x',
    data: () => NUMBERED.map((name, at) => ({ pageId: name, pageName: name, values: Float64Array.from({ length: 20 }, (_, i) => at + Math.sin(i)), variableInfo: { name: 'score', kind: 'continuous' } })), options: { showPoints: 'none' } },
  { name: 'category heatmap', type: 'heatmap', axes: { x: 'forward', y: 'down' },
    data: () => NUMBERED.map(name => ({ pageId: name, pageName: name, values: byCount(), cellCount: 15 })), options: { sortRows: true } },
  { name: 'gene heatmap with its marks and trees', type: 'gene-heatmap', axes: { x: 'forward', y: 'down' }, marks: '.scatterlayer .trace:not(:has(.js-line)) .point', alongBoth: true,
    data: () => ({
      matrix: { values: Float32Array.from({ length: 25 }, (_, i) => Math.cos(i)), genes: [...NUMBERED], groupNames: [...NUMBERED], nRows: 5, nCols: 5, transform: 'none' },
      clustering: { rowDendrogram: tree(), rowOrder: [0, 1, 2, 3, 4], colDendrogram: tree(), colOrder: [0, 1, 2, 3, 4] },
    }),
    options: { marks: [{ row: 0, column: 3 }, { row: 2, column: 0 }, { row: 4, column: 4 }], showRowDendrogram: true, showColDendrogram: true },
    // Zoomed to three genes and three groups: the trees follow.
    zoom: { 'xaxis.range': [0.5, 3.5], 'yaxis.range': [3.5, 0.5] } },
  { name: 'composition bars of numbered samples', type: 'composition-bars', axes: { x: 'forward' }, marks: '.barlayer .trace:first-child .point', along: 'x',
    data: () => ({ bars: { types: ['T', 'B'], typeColors: ['#1f77b4', '#ff7f0e'], bars: NUMBERED.map(label => ({ label, group: '' })), values: Float64Array.from({ length: 10 }, (_, i) => 0.1 + (i % 5) * 0.1), among: '', proportions: true }, strips: null }),
    options: { view: 'bars' } },
  { name: 'composition strips of numbered cell types', type: 'composition-bars', axes: { x: 'forward' },
    data: () => ({
      bars: { types: [...NUMBERED], typeColors: NUMBERED.map(() => '#888888'), bars: [{ label: 's1', group: 'a' }], values: new Float64Array(5).fill(0.2), among: '', proportions: true },
      strips: { among: '', types: [...NUMBERED], conditions: ['a', 'b'], conditionColors: ['#1f77b4', '#ff7f0e'], significance: NUMBERED.map(() => ''), against: null,
        points: { value: Float64Array.from({ length: 20 }, (_, i) => (i % 7) / 10), condition: Int32Array.from({ length: 20 }, (_, i) => i % 2), type: Int32Array.from({ length: 20 }, (_, i) => i % 5), label: Array.from({ length: 20 }, (_, i) => `s${i % 4}`), cells: new Float64Array(20).fill(50) } },
    }),
    options: { view: 'strips' } },
]);

test.describe('groups named by numbers', () => {
  test.beforeEach(async ({ page }) => {
    await openPlotHarness(page);
  });

  for (const each of NUMBERED_CASES) {
    test(`${each.name}: drawn as categories in the plot's order, each mark at its group`, async ({ page }) => {
      const drawn = await page.evaluate(async ({ type, data, options, marks, zoom }) => {
        const host = document.getElementById('plot-host');
        host.style.width = '720px';
        host.style.height = '520px';
        host.replaceChildren();
        const definition = (await import(`/assets/js/app/analysis/plots/types/${type}.js`)).default;
        // The plain objects of the case, typed again as the plot types take them.
        const revive = value => (value?.typed ? globalThis[value.typed].from(value.values) : Array.isArray(value) ? value.map(revive)
          : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, revive(inner)])) : value);
        const figure = await definition.render(revive(data), { ...definition.defaultOptions, ...options }, host, null);
        const layout = figure._fullLayout;
        const centre = node => {
          const box = node.getBoundingClientRect();
          return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        };
        // Where a name's tick stands, in the page: the translate its label's transform opens with (an angled label
        // turns about a point of its own after it). The middle of the label's box is not that place: the box follows
        // the font's ascent and descent, which differ between platforms' fonts
        // (38_decisions_testing_and_hosted_runners/03_hosted_runners_and_engines.md).
        const tickPlace = node => {
          const transforms = node.transform.baseVal;
          const first = transforms.numberOfItems > 0 ? transforms.getItem(0) : null;
          if (first === null || first.type !== SVGTransform.SVG_TRANSFORM_TRANSLATE) {
            throw new Error(`The tick label "${node.textContent}" opens with no translate: ${node.getAttribute('transform')}`);
          }
          const { e: x, f: y } = first.matrix;
          const toPage = node.parentNode.getScreenCTM();
          return { x: toPage.a * x + toPage.c * y + toPage.e, y: toPage.b * x + toPage.d * y + toPage.f };
        };
        const ticks = axis => [...host.querySelectorAll(`.${axis}axislayer-above .${axis}tick text`)].map(node => ({ text: node.textContent, ...tickPlace(node) }));
        // Where each tree's leaves stand, on the heatmap's axis they share.
        const leaves = (tree, axis) => (layout[tree] === undefined ? null : Array.from({ length: 5 }, (_, at) => ({
          leaf: layout[tree]._offset + layout[tree].c2p(at), category: layout[axis]._offset + layout[axis].c2p(at),
        })));
        const trees = () => ({ row: leaves('xaxis2', 'xaxis'), column: leaves('yaxis3', 'yaxis') });
        const drawn = {
          types: { x: layout.xaxis.type, y: layout.yaxis.type },
          ticks: { x: ticks('x'), y: ticks('y') },
          marks: marks === undefined ? [] : [...host.querySelectorAll(marks)].map(centre),
          trees: [trees()],
        };
        if (zoom !== undefined) {
          // As a person's drag over the heatmap zooms it: its trees' axes follow in a call of their own on the plot, asked
          // as the zoom ends (`followTrees`); one asked now starts once that has ended.
          const { onPlot } = await import('/assets/js/app/analysis/plots/plot-calls.js');
          await window.Plotly.relayout(figure, zoom);
          await onPlot(figure, () => {});
          drawn.trees.push(trees());
        }
        return drawn;
      }, { type: each.type, data: JSON.parse(JSON.stringify(each.data(), (key, value) => (ArrayBuffer.isView(value) ? { typed: value.constructor.name, values: Array.from(value) } : value))), options: each.options, marks: each.marks, zoom: each.zoom });

      for (const [axis, direction] of Object.entries(each.axes)) {
        expect(drawn.types[axis], `the ${axis} axis is of categories`).toBe('category');
        const order = [...drawn.ticks[axis]].sort((a, b) => (direction === 'forward' ? a.x - b.x : direction === 'down' ? a.y - b.y : b.y - a.y));
        expect(order.map(tick => tick.text), `the ${axis} axis names the groups in the plot's order`).toEqual(NUMBERED);
      }
      const at = (axis, name) => drawn.ticks[axis].find(tick => tick.text === name);
      if (each.along !== undefined) {
        // One mark a group, in the plot's order: each stands at its group's name.
        expect(drawn.marks).toHaveLength(NUMBERED.length);
        drawn.marks.forEach((mark, index) => expect(Math.abs(mark[each.along] - at(each.along, NUMBERED[index])[each.along]), `${NUMBERED[index]}'s mark`).toBeLessThan(1));
      }
      if (each.alongBoth) {
        // Each dot at its gene (across) and its group (down).
        const asked = each.options.marks;
        expect(drawn.marks).toHaveLength(asked.length);
        drawn.marks.forEach((mark, index) => {
          expect(Math.abs(mark.x - at('x', NUMBERED[asked[index].column]).x), `mark ${index} across`).toBeLessThan(1);
          expect(Math.abs(mark.y - at('y', NUMBERED[asked[index].row]).y), `mark ${index} down`).toBeLessThan(1);
        });
      }
      // A tree's leaves stand at the places of the heatmap axis it is drawn along, zoomed or not.
      for (const [when, trees] of drawn.trees.entries()) {
        for (const [which, tree] of Object.entries(trees)) {
          if (tree === null) continue;
          tree.forEach(({ leaf, category }, at) => expect(Math.abs(leaf - category), `${when === 0 ? 'drawn' : 'zoomed'}: the ${which} tree's leaf ${at}`).toBeLessThan(1));
        }
      }
    });
  }
});
