/**
 * In the page (imported by analysis-point-layer-identity.spec.mjs into the plot
 * harness): a scatter trace the point layer drew from its values held to the
 * same markers drawn by Plotly as SVG points.
 *
 * `mine` is the plot as the application draws it, its first trace on the point
 * layer; `theirs` the same figure with that trace handed to Plotly with every
 * value (`x`, `y`, `marker.color` and the per-marker arrays at the same places),
 * so that Plotly draws an SVG point a marker with a pixel. Held: Plotly keeps
 * only the two ends of each axis of `mine`'s trace and draws no SVG point of
 * it, the axes' and colors' ranges are Plotly's own, each marker standing apart
 * is painted where and in the color Plotly's point is (the fill at the marker's
 * opacity, through the same canvas: no tolerance), each at its own radius where
 * markers have sizes of their own (nothing of it beyond its radius and outline,
 * its centre filled), and a hover finds what Plotly's hover finds, at markers
 * standing apart and at random pixels.
 */

/** The text of the hover box Plotly draws at (`xpx`, `ypx`) in `div`. */
function hoverText(Plotly, div, xpx, ypx) {
  Plotly.Fx.hover(div, { xpx, ypx }, 'xy');
  const text = [...div.querySelectorAll('.hoverlayer text')].map(node => node.textContent).sort();
  Plotly.Fx.unhover(div);
  return text.join(' ');
}

/** The pixels of an image, as a canvas reads them back. */
async function pixelsOf(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0);
  return { width: bitmap.width, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
}

/**
 * Colors at an alpha below 1 as a canvas keeps them (8-bit premultiplied): the same pixels drawn the same way.
 * @param {number[][]} straight - [r, g, b, a] each
 */
async function asPainted(straight) {
  const canvas = new OffscreenCanvas(straight.length, 1);
  canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(straight.flat()), straight.length, 1), 0, 0);
  return (await pixelsOf(await canvas.convertToBlob({ type: 'image/png' }))).data;
}

/**
 * @param {{Plotly: any, mine: any, theirs: any, valueIndexOf: (at: number) => number,
 *   names: (text: string, value: number) => boolean, random: () => number, label: string}} held
 *   `valueIndexOf`: the place among the trace's values of `theirs`' point `at`; `names`: whether a hover text names
 *   the marker of that value.
 * @returns {Promise<{failures: string[], href: string}>}
 */
export async function heldToPlotly({ Plotly, mine, theirs, valueIndexOf, names, random, label }) {
  const failures = [];
  const fail = message => failures.push(`${label}: ${message}`);
  const trace = mine.querySelectorAll('.scatterlayer .trace')[0];
  if (trace.querySelector('path.point')) fail('SVG points drawn');
  const href = trace.querySelector('image.cellucid-points')?.getAttribute('xlink:href') ?? '';
  if (!href.startsWith('data:image/png')) fail('no point image');
  if (mine.calcdata[0].length > 2) fail(`Plotly holds ${mine.calcdata[0].length} records of the trace, not the two ends of its range`);
  for (const axis of ['xaxis', 'yaxis']) {
    if (JSON.stringify(mine._fullLayout[axis].range) !== JSON.stringify(theirs._fullLayout[axis].range)) {
      fail(`${axis} range ${mine._fullLayout[axis].range} vs ${theirs._fullLayout[axis].range}`);
    }
  }
  if (mine._fullData[0].marker.cmin !== theirs._fullData[0].marker.cmin || mine._fullData[0].marker.cmax !== theirs._fullData[0].marker.cmax) {
    fail('the color range differs');
  }
  const xa = theirs._fullLayout.xaxis;
  const ya = theirs._fullLayout.yaxis;
  const points = theirs.calcdata[0];
  const paths = [...theirs.querySelectorAll('.scatterlayer .trace')[0].querySelectorAll('path.point')];
  // Each marker with a pixel, by its place among the values, at Plotly's pixel; Plotly draws a path for each.
  const centers = [];
  points.forEach((point, at) => {
    const x = xa.c2p(point.x);
    const y = ya.c2p(point.y);
    if (Number.isFinite(x) && Number.isFinite(y)) centers.push([valueIndexOf(at), x, y, point.mrc]);
  });
  if (paths.length !== centers.length) fail(`${paths.length} SVG points for ${centers.length} markers with a pixel`);
  // What the layer painted: at the pixel of each marker no other marker reaches, Plotly's fill at the marker's opacity.
  const image = await pixelsOf(await (await fetch(href)).blob());
  const scale = image.width / xa._length;
  const alpha = Math.round(mine._fullData[0].marker.opacity * 255);
  const outline = mine._fullData[0].marker.line?.width ?? 0;
  // Each marker's radius as Plotly drew it (its path's circle), by its place among the centers.
  const radii = centers.map(center => center[3]);
  const alphaAt = (x, y) => image.data[4 * (Math.floor(y * scale) * image.width + Math.floor(x * scale)) + 3];
  const looked = [];
  let sized = 0;
  centers.forEach(([i, x, y], at) => {
    const [px, py] = paths[at].getAttribute('transform').match(/translate\(([^,]+),([^)]+)\)/).slice(1).map(Number);
    if (px !== x || py !== y) fail(`marker ${i} placed at (${px}, ${py}), its pixel (${x}, ${y})`);
    const radius = radii[at];
    const reach = radius + outline / 2;
    const near = margin => centers.some(([j, ox, oy], other) => j !== i && Math.hypot(ox - x, oy - y) <= reach + radii[other] + outline / 2 + margin);
    if (near(2)) return;
    if (x < reach + 2 || y < reach + 2 || x > xa._length - reach - 2 || y > ya._length - reach - 2) return;
    // Nothing of a marker beyond its radius and outline: a pixel each side, a pixel and a half out.
    if (!near(4)) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (alphaAt(x + dx * (reach + 1.5), y + dy * (reach + 1.5)) !== 0) fail(`marker ${i} painted beyond its radius ${radius}`);
      }
    }
    // A centre the outline does not reach is the fill's.
    if (radius < outline + 1.5) return;
    if (radius !== radii[0]) sized++;
    const q = 4 * (Math.floor(y * scale) * image.width + Math.floor(x * scale));
    const fill = [...paths[at].style.fill.match(/\d+(\.\d+)?/g).map(Number).slice(0, 3), alpha];
    looked.push({ i, fill, got: [image.data[q], image.data[q + 1], image.data[q + 2], image.data[q + 3]] });
  });
  if (radii.some(radius => radius !== radii[0]) && sized === 0) fail('no marker of another size stands apart to look at');
  if (looked.length < 20) fail(`only ${looked.length} markers stand apart to look at`);
  const painted = await asPainted(looked.map(each => each.fill));
  looked.forEach(({ i, fill, got }, at) => {
    const want = [...painted.subarray(4 * at, 4 * at + 4)];
    if (got.join() !== want.join()) fail(`marker ${i} painted ${got} where Plotly's fill ${fill} paints ${want}`);
  });
  // Markers no other marker overlaps, each hovered at its own pixel in each plot; and between markers, where Plotly
  // takes the nearest (the last of the nearest).
  const apart = centers.filter(([i, x, y]) => centers.every(([j, ox, oy]) => j === i || Math.hypot(ox - x, oy - y) > 10)).slice(0, 3);
  if (apart.length === 0) fail('no marker stands apart to hover');
  for (const [i, x, y] of apart) {
    const mineText = hoverText(Plotly, mine, x, y);
    const theirText = hoverText(Plotly, theirs, x, y);
    if (mineText !== theirText) fail(`hover at marker ${i}: ${mineText} vs ${theirText}`);
    if (!names(mineText, i)) fail(`hover at marker ${i} does not name it: ${mineText}`);
  }
  for (let k = 0; k < 60; k++) {
    const [xpx, ypx] = [random() * xa._length, random() * ya._length];
    const mineText = hoverText(Plotly, mine, xpx, ypx);
    const theirText = hoverText(Plotly, theirs, xpx, ypx);
    if (mineText !== theirText) {
      fail(`hover at (${xpx}, ${ypx}): ${mineText} vs ${theirText}`);
      break;
    }
  }
  return { failures, href };
}

export { hoverText };
