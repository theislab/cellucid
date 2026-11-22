/**
 * A scene for `DataState.initScene`: the cells the live view's layout
 * places, as many as its positions hold at the layout's dimension.
 *
 * @param {any} state - A DataState whose dimension manager names the live layout
 * @param {Float32Array} positions - The live layout's positions
 * @returns {{positions: Float32Array, pointCount: number}}
 */
export function sceneOf(state, positions) {
  const dimension = state.getDimensionManager().getLayout(state.getViewLayoutKey('live')).dimension;
  return { positions, pointCount: positions.length / dimension };
}
