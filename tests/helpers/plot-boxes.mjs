/**
 * Where everything a plot of rows and columns draws stands, in px from the
 * upper left corner of its box, as Plotly places it: the marks with their
 * trees, the names of both axes or an axis of numbers with its title, the
 * names and the lines of the runs of them, the color bars with their titles and
 * numbers, and the key of sizes.
 * Text is as wide as the page of a test outside a browser measures it
 * (`text-canvas.mjs`).
 */

/** Between two lines of one text, in its size; one line alone is as high as its letters. */
const LINES = 1.3;

/** @typedef {{what: string, left: number, right: number, top: number, bottom: number}} DrawnBox */

const plain = text => String(text).replace(/<br>/g, '\n').replace(/<[^>]*>/g, '');
const sizeOf = (text, { size }) => {
  const lines = plain(text).split('\n');
  return { wide: Math.max(...lines.map(line => line.length)) * size / 2, high: size + (lines.length - 1) * size * LINES };
};

/** From an axis to its names. */
const standoff = ({ ticklen, tickfont }) => ticklen + 0.2 * tickfont.size;

/** The places of an axis's names along it, as shares of its part of the plot area. */
function sharesOf(axis, categories) {
  if (axis.type !== 'linear') return axis.tickvals.map(name => (categories.indexOf(name) + 0.5) / categories.length);
  const [from, to] = axis.range;
  return axis.tickvals.map(at => (at - from) / (to - from));
}

/**
 * @param {{trace: any, traces?: any[], layout: any, box: {width: number, height: number}}} plot - `trace`: the one whose marks are measured; `traces`: those with a color bar
 * @returns {{boxes: DrawnBox[], marks: DrawnBox, columns: number[], rows: number[], over: boolean}} `columns`, `rows`: the places of the names, in px;
 *   `over`: the rows' names stand over their marks, whose rows are among the boxes
 */
export function drawnBoxes({ trace, traces = [trace], layout, box }) {
  const { margin, xaxis, yaxis } = layout;
  const [left, top] = [margin.l, margin.t];
  const wide = box.width - margin.l - margin.r;
  const high = box.height - margin.t - margin.b;
  const cells = { width: wide * xaxis.domain[1], height: high * yaxis.domain[1] };
  const floor = top + high;
  /** @type {DrawnBox[]} */
  const boxes = [];
  const add = (what, x, y, { wide: w, high: h }) => boxes.push({ what, left: x, right: x + w, top: y, bottom: y + h });

  const isNumbers = xaxis.tickvals === undefined;
  if (isNumbers) {
    const numbers = { wide: cells.width, high: xaxis.tickfont.size };
    const title = sizeOf(xaxis.title.text, xaxis.title.font);
    add('the axis\'s numbers', left, floor + standoff({ ticklen: 3, tickfont: xaxis.tickfont }), numbers);
    add('the axis\'s title', left + cells.width / 2 - title.wide / 2, floor + standoff({ ticklen: 3, tickfont: xaxis.tickfont }) + numbers.high + xaxis.title.standoff, title);
  }
  const columns = isNumbers ? [] : sharesOf(xaxis, trace.x).map(share => left + share * cells.width);
  // A category axis runs up from its first name, one by place as its range says; both ways a share is from the lower end.
  const upward = yaxis.type !== 'linear' && yaxis.autorange !== 'reversed';
  const rows = sharesOf(yaxis, trace.y).map(share => (upward || yaxis.type === 'linear' ? floor - share * cells.height : floor - cells.height + share * cells.height));
  columns.forEach((x, i) => {
    const size = sizeOf(xaxis.ticktext[i], xaxis.tickfont);
    const turned = xaxis.tickangle === 0 ? size : { wide: size.high, high: size.wide };
    add(`the column's name ${xaxis.ticktext[i]}`, x - turned.wide / 2, floor + standoff(xaxis), turned);
  });
  rows.forEach((y, i) => {
    const size = sizeOf(yaxis.ticktext[i], yaxis.tickfont);
    add(`the row's name ${yaxis.ticktext[i]}`, left - standoff(yaxis) - size.wide, y - size.high / 2, size);
  });

  const across = value => left + ((value - xaxis.range[0]) / (xaxis.range[1] - xaxis.range[0])) * cells.width;
  const down = value => floor - ((value - yaxis.range[0]) / (yaxis.range[1] - yaxis.range[0])) * cells.height;
  const [paperX, paperY] = [value => left + value * wide, value => floor - value * high];
  const over = yaxis.tickvals.length === 0;
  if (over) {
    const high = trace.type === 'bar' ? trace.width * Math.abs(down(1) - down(0)) : Math.max(...trace.marker.size);
    for (const y of new Set(trace._cellucidPoints?.y ?? trace.y)) add('a row of marks', left, down(y) - high / 2, { wide: cells.width, high });
  }
  for (const note of layout.annotations ?? []) {
    const size = sizeOf(note.text, note.font);
    const { wide: w, high: h } = (note.textangle ?? 0) === 0 ? size : { wide: size.high, high: size.wide };
    const x = (note.xref === 'x' ? across : paperX)(note.x) + (note.xshift ?? 0);
    const y = (note.yref === 'y' ? down : paperY)(note.y) - (note.yshift ?? 0);
    add(`“${plain(note.text)}”`, x - ({ left: 0, right: w }[note.xanchor] ?? w / 2), y - ({ top: 0, bottom: h }[note.yanchor] ?? h / 2), { wide: w, high: h });
  }
  for (const shape of layout.shapes ?? []) {
    const at = (mode, ref, own, paper, anchor, value, sign) => (mode === 'pixel' ? (ref === 'paper' ? paper : own)(anchor) + sign * value : (ref === 'paper' ? paper : own)(value));
    const xs = [shape.x0, shape.x1].map(value => at(shape.xsizemode, shape.xref, across, paperX, shape.xanchor, value, 1));
    const ys = [shape.y0, shape.y1].map(value => at(shape.ysizemode, shape.yref, down, paperY, shape.yanchor, value, -1));
    boxes.push({ what: shape.type === 'circle' ? 'a dot of the key' : 'a bracket', left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) });
  }

  const colored = traces.map(each => (each.type === 'heatmap' ? each : each.marker)).filter(each => each?.showscale === true);
  for (const { colorbar: bar } of colored) {
    const title = sizeOf(bar.title.text, bar.title.font);
    const label = Math.max(...bar.ticktext.map(text => text.length)) * bar.tickfont.size / 2;
    if (bar.orientation === 'h') {
      const middle = left + bar.x * wide;
      const from = floor + bar.ypad;
      add('the color bar\'s title', middle - title.wide / 2, from, title);
      add('the color bar', middle - bar.len / 2, from + title.high, { wide: bar.len, high: bar.thickness + bar.tickfont.size });
    } else {
      const from = left + bar.x * wide + bar.xpad;
      const above = floor - bar.y * high;
      add('the color bar\'s title', from, above, title);
      add('the color bar', from, above + title.high, { wide: bar.thickness + label, high: bar.len - title.high });
    }
  }
  return { boxes, marks: { what: 'the marks', left, right: left + wide, top, bottom: floor }, columns, rows, over };
}

/** The pairs of boxes that cover each other, the lines of brackets among themselves apart, and those that leave the plot's box: in words, none where all is right. */
export function faultsOf({ boxes, marks, over }, { width, height }) {
  const near = 0.5;
  const faults = [];
  const all = over ? boxes : [marks, ...boxes];
  all.forEach((one, i) => {
    if (one.left < -near || one.top < -near || one.right > width + near || one.bottom > height + near) faults.push(`${one.what} leaves the box: ${[one.left, one.top, one.right, one.bottom].map(Math.round)}`);
    for (const other of all.slice(i + 1)) {
      if (one.what === 'a bracket' && other.what === 'a bracket') continue;
      if (one.right > other.left + near && other.right > one.left + near && one.bottom > other.top + near && other.bottom > one.top + near) faults.push(`${one.what} on ${other.what}`);
    }
  });
  return faults;
}
