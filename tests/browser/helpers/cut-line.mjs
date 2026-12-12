/**
 * Where a person draws a line on a category's places in the plot (each place
 * `{x, y}` in page pixels): the place nearest their middle, and a line across
 * their long axis, as one cuts a cluster in two. It imports nothing, so the
 * browser specs and the docs' capture tool
 * (`cellucid-python/docs/_tooling/screenshots/scenarios.mjs`) share it.
 */

/** The place of a category nearest the middle of its places. */
export function middleOf(points) {
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  return points.reduce((best, point) => (Math.hypot(point.x - cx, point.y - cy) < Math.hypot(best.x - cx, best.y - cy) ? point : best));
}

/**
 * A line across a category as a person cuts a cluster in two: through the
 * place nearest its middle, across its long axis (the principal axis of its
 * places), from just outside it on one side to just outside it on the other.
 */
export function lineAcross(points) {
  const middle = middleOf(points);
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const { x, y } of points) {
    xx += (x - cx) ** 2;
    xy += (x - cx) * (y - cy);
    yy += (y - cy) ** 2;
  }
  // The long axis's angle; the line runs across it.
  const angle = Math.atan2(2 * xy, xx - yy) / 2 + Math.PI / 2;
  const along = { x: Math.cos(angle), y: Math.sin(angle) };
  const reach = points.filter(point => Math.abs((point.x - middle.x) * -along.y + (point.y - middle.y) * along.x) <= 6)
    .map(point => (point.x - middle.x) * along.x + (point.y - middle.y) * along.y);
  const [low, high] = [Math.min(0, ...reach) - 12, Math.max(0, ...reach) + 12];
  return { from: { x: middle.x + along.x * low, y: middle.y + along.y * low }, to: { x: middle.x + along.x * high, y: middle.y + along.y * high } };
}
