/**
 * The trees of a plot of rows and columns (`grid-frame.js`): one over its
 * columns, one right of its rows, each leaf at its row's or column's place,
 * following the zoom of the plot they belong to.
 *
 * @module plots/grid-trees
 */

import { getPlotTheme } from '../shared/plot-theme.js';
import { ContractError } from '../../../utils/errors.js';
import { onPlot } from './plot-calls.js';
import { movedWith } from './plot-view.js';
import { createMinimalPlotly } from './plotly-loader.js';

/**
 * @typedef {Object} GridTree
 * @property {Object} root - `numerics/hierarchy.js` `dendrogramNodes`
 * @property {number[]} order - Its leaves in the order drawn
 */

/**
 * The range of a tree's axis that puts its leaves (0 … `count` - 1, the
 * drawn order) at the places of the heatmap's category axis: category k
 * stands at k, its cell from k - 1/2 to k + 1/2.
 *
 * @param {number} count
 * @returns {[number, number]}
 */
function treePlaces(count) {
  return [-0.5, count - 0.5];
}

/** The range of a tree's other axis: from its leaves to a little over its root, whose line would lose half its width at the very end. */
function treeHeights(tree) {
  let most = 0;
  for (const nodes = [tree]; nodes.length > 0;) {
    const node = nodes.pop();
    if (node?.isLeaf !== false) continue;
    most = Math.max(most, node.height);
    nodes.push(node.left, node.right);
  }
  return [0, most > 0 ? most * 1.02 : 1];
}

/** A tree's lines: where each leaf and joint stands along the plot, and how high. */
function linesOf({ root: dendrogram, order }, axisName) {
  if (!dendrogram || typeof dendrogram !== 'object') {
    throw new ContractError('heatmap-dendrogram-root', `Heatmap ${axisName} dendrogram root is required`);
  }
  if (!Array.isArray(order) || order.length === 0) {
    throw new ContractError('heatmap-dendrogram-order', `Heatmap ${axisName} dendrogram order is required`);
  }
  if (new Set(order).size !== order.length) {
    throw new ContractError('heatmap-dendrogram-order-twice', `Heatmap ${axisName} dendrogram order must contain unique leaf IDs`);
  }

  const leafPos = new Map();
  for (let i = 0; i < order.length; i++) {
    leafPos.set(order[i], i);
  }

  const xs = [];
  const ys = [];

  // Post-order over an explicit stack: a dendrogram can be a chain as
  // deep as its leaf count (single linkage), deeper than the call stack.
  const placed = new Map();
  const place = node => {
    if (!node || typeof node !== 'object') {
      throw new ContractError('heatmap-dendrogram-node', `Heatmap ${axisName} dendrogram contains an invalid node`);
    }
    if (!node.isLeaf) return null;
    if (!leafPos.has(node.id)) {
      throw Object.assign(new RangeError(
        `Heatmap ${axisName} dendrogram leaf ${String(node.id)} is absent from its order`
      ), { code: 'heatmap-dendrogram-leaf' });
    }
    return { x: leafPos.get(node.id), y: 0 };
  };
  const stack = [dendrogram];
  while (stack.length > 0) {
    const node = stack[stack.length - 1];
    const leaf = place(node);
    if (leaf !== null) {
      placed.set(node, leaf);
      stack.pop();
      continue;
    }
    if (!Number.isFinite(node.height) || node.height < 0) {
      throw new ContractError('heatmap-dendrogram-height', `Heatmap ${axisName} dendrogram heights must be finite and non-negative`);
    }
    const left = placed.get(node.left) ?? (place(node.left) || null);
    if (left === null) {
      stack.push(node.left);
      continue;
    }
    placed.set(node.left, left);
    const right = placed.get(node.right) ?? (place(node.right) || null);
    if (right === null) {
      stack.push(node.right);
      continue;
    }
    placed.set(node.right, right);
    stack.pop();
    const y = node.height;

    // vertical left
    xs.push(left.x, left.x, null);
    ys.push(left.y, y, null);
    // vertical right
    xs.push(right.x, right.x, null);
    ys.push(right.y, y, null);
    // horizontal
    xs.push(left.x, right.x, null);
    ys.push(y, y, null);

    placed.set(node, { x: (left.x + right.x) / 2, y });
  }
  return { xs, ys };
}

/**
 * The traces of the trees given; null for one not drawn.
 *
 * @param {{above: GridTree|null, beside: GridTree|null}} trees
 * @returns {Object[]}
 */
export function drawTrees({ above, beside }) {
  const drawn = [];
  const line = { width: 1, color: getPlotTheme().textMuted };
  const lines = part => ({ type: 'scatter', mode: 'lines', ...part, line, hoverinfo: 'skip', showlegend: false });
  if (above !== null) {
    const { xs, ys } = linesOf(above, 'row');
    drawn.push(lines({ x: xs, y: ys, xaxis: 'x2', yaxis: 'y2' }));
  }
  if (beside !== null) {
    // Its height runs across, its leaves down.
    const { xs, ys } = linesOf(beside, 'col');
    drawn.push(lines({ x: ys, y: xs, xaxis: 'x3', yaxis: 'y3' }));
  }
  return drawn;
}

/**
 * The axes of those trees, for the layout. A tree's leaves stand at the
 * places of the heatmap axis it is drawn along (`treePlaces`), and follow its
 * zoom (`followTrees`): only the heatmap's own axes zoom.
 *
 * @param {{above: {root: Object}|null, beside: {root: Object}|null}} trees
 * @param {{x: [number, number], y: [number, number]}} cells - The marks' part of the plot area (`gridFrame`)
 * @param {{across: number, down: number}} count - The columns and the rows
 */
export function treeAxes({ above, beside }, { x, y }, { across, down }) {
  const treeAxis = { fixedrange: true, showticklabels: false, showgrid: false, showline: false, zeroline: false };
  return {
    ...(above === null ? {} : {
      xaxis2: { ...treeAxis, domain: x, range: treePlaces(across) },
      yaxis2: { ...treeAxis, domain: [y[1], 1], range: treeHeights(above.root) },
    }),
    ...(beside === null ? {} : {
      xaxis3: { ...treeAxis, domain: [x[1], 1], range: treeHeights(beside.root) },
      // The rows' axis runs down (reversed), and so does its tree's.
      yaxis3: { ...treeAxis, domain: y, range: treePlaces(down).reverse() },
    }),
  };
}

/** The tree axes and the heatmap axes they are drawn along. */
const TREE_AXES = Object.freeze([['xaxis2', 'xaxis'], ['yaxis3', 'yaxis']]);

/**
 * Keep a drawn heatmap's trees on its axes: the heatmap zoomed or reset (a
 * drag, the zoom buttons), each tree's axis is set to the places its
 * heatmap axis shows. Plotly matches only axes of one type, and a tree's
 * axis is of numbers, the heatmap's of categories.
 *
 * @param {HTMLElement & {on?: Function, _fullLayout?: Object}} figure - The Plotly graph div
 */
export function followTrees(figure) {
  // A call on the plot of its own (`plot-calls.js`), after the one that moved the axes: it reads them as that left them.
  const follow = () => onPlot(figure, async () => {
    const layout = figure._fullLayout;
    const moves = {};
    for (const [tree, along] of TREE_AXES) {
      const range = layout?.[along]?.range;
      const at = layout?.[tree]?.range;
      if (!Array.isArray(range) || !Array.isArray(at)) continue;
      if (at[0] !== range[0] || at[1] !== range[1]) moves[`${tree}.range`] = [range[0], range[1]];
    }
    // Setting a tree's axis is a relayout of its own, which finds the trees in place.
    if (Object.keys(moves).length === 0) return;
    movedWith(figure, Object.keys(moves));
    const Plotly = await createMinimalPlotly();
    await Plotly.relayout(figure, moves);
  }).catch(error => {
    console.error('[grid-trees] The trees could not follow the heatmap\'s zoom:', error);
  });
  figure.on?.('plotly_relayout', follow);
}
