/**
 * A run's side of a matrix pass in contract tests
 * (`data/anndata/reader/matrix-pass.js` `streamMatrix`): a stream's wire as a
 * run lays it out (`numerics/engine/handoff.js` `StreamWire`: two slots of
 * the block form), and its reader, which takes each block as the gang's
 * first member would (once its pieces and its head arrived), keeps a copy
 * and posts the release, as the page does; `stop()` ends it as a run's end
 * does.
 */
import { BY_CELLS, BY_GENES, passPlan } from '../../assets/js/numerics/pass/cuts.js';
import { CELL_GRAIN, grainsOf } from '../../assets/js/numerics/pass/grain.js';
import { majorsOf } from '../../assets/js/numerics/pass/majors.js';

let made = 0;

/**
 * The cut of a pass from the reader's majors (`matrixPassMajors`), with a
 * slot of `slotEntries` entries so that it has several blocks.
 */
export function cutOf(majors, slotEntries) {
  return passPlan({
    orientation: majors.orientation === 'genes' ? BY_GENES : BY_CELLS,
    rows: majors.rows, genes: majors.genes, majorEntries: majors.majorEntries, slotEntries,
  });
}

/**
 * The reader's facts of a pass (`matrixPassFacts`) no file gives a test: its
 * `entries` over its `rows` and `selected` genes, spread evenly over its majors. Of a share of the cells, `every` is
 * the `rows` and `entries` of the matrix's every cell, whose majors the reader says beside the share's.
 */
export function withEvenMajors(facts, every = facts) {
  const evenly = ({ rows, entries }) => {
    const count = facts.orientation === 'genes' ? facts.selected : grainsOf(rows);
    return majorsOf(rows, new Float64Array(count).fill(entries / count));
  };
  const majors = evenly(facts);
  return { ...facts, majors, everyMajors: every === facts ? majors : evenly(every) };
}

/**
 * A stream's wire for `cut` read `traversals` times, two slots.
 *
 * @param {ReturnType<typeof passPlan>} cut
 * @param {number} traversals
 */
export function wireOf(cut, traversals) {
  const { integers } = cut;
  const parts = {
    head: { type: 'i32', length: 4 },
    ptr: { type: 'i32', length: integers.blockMajors + 1 },
    minor: { type: 'i32', length: integers.slotEntries },
    val: { type: 'f32', length: integers.slotEntries },
  };
  // Delivered whole to the gang's first member, as on shared memory.
  return { id: `test-stream-${++made}`, name: 'X', slots: 2, blocks: traversals * integers.blocks, head: 'head', parts, to: 1, shares: null, form: null };
}

/**
 * The run's end of a stream filled by a reader: `post` is what the reader
 * worker posts (its partial answers: the pieces), `free(id, upTo)` the
 * release the page posts on. `blocks` are the blocks as read, each its
 * parts' copies; `hold` stops naming blocks after `b` until `go()`.
 */
export function streamReader(wire, free) {
  const blocks = [];
  const pieces = new Map();
  let holdAfter = Infinity;
  let resume = null;
  const taken = block => {
    blocks.push(block);
    const b = blocks.length - 1;
    const name = async () => {
      if (b >= holdAfter) await new Promise(resolve => { resume = resolve; });
      free(wire.id, b);
    };
    void name();
  };
  return {
    blocks,
    /** What the reader worker posts before a reply: a stream's pieces. */
    post(message) {
      if (message?.event !== 'partial' || message.stream !== wire.name) return;
      const block = pieces.get(message.block) ?? { ptr: [], minor: [], val: [] };
      pieces.set(message.block, block);
      if (message.whole === true) {
        pieces.delete(message.block);
        const head = Int32Array.from(message.head);
        const joined = (list, Type, length) => {
          const out = new Type(length);
          for (const { offset, values } of list) out.set(values, offset);
          return out;
        };
        taken({ head, ptr: joined(block.ptr, Int32Array, head[1] - head[0] + 1), minor: joined(block.minor, Int32Array, head[2]), val: joined(block.val, Float32Array, head[2]) });
        return;
      }
      block[message.part].push({ offset: message.offset, values: message.values });
    },
    hold(b) {
      holdAfter = b;
    },
    go() {
      holdAfter = Infinity;
      resume?.();
    },
    /** The run is over: a block held back is let go. */
    stop() {
      resume?.();
    },
  };
}

/**
 * One traversal's blocks put together as the matrix on the pass rows (by
 * rows: each pass row's selected genes and values), whichever way they
 * were cut: by cells a block's majors are pass rows, by genes selected
 * genes, transposed here.
 *
 * @returns {{indptr: number[], indices: number[], data: Float32Array}}
 */
export function passMatrixOf(blocks, { orientation, rows, genes }) {
  const entries = [];
  for (const { head, ptr, minor, val } of blocks) {
    for (let major = head[0]; major < head[1]; major++) {
      for (let e = ptr[major - head[0]]; e < ptr[major - head[0] + 1]; e++) {
        entries.push(orientation === BY_GENES ? [minor[e], major, val[e]] : [major, minor[e], val[e]]);
      }
    }
  }
  entries.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const indptr = new Array(rows + 1).fill(0);
  for (const [row] of entries) indptr[row + 1]++;
  for (let row = 0; row < rows; row++) indptr[row + 1] += indptr[row];
  return { indptr, indices: entries.map(entry => entry[1]), data: Float32Array.from(entries, entry => entry[2]), genes };
}

/** The majors a block of a cut covers: by cells pass rows, by genes selected genes. */
export function blockMajors(cut, j) {
  const { cuts } = cut.plan;
  return cut.integers.orientation === BY_GENES
    ? [cuts[j], cuts[j + 1]]
    : [cuts[j] * CELL_GRAIN, Math.min(cut.integers.rows, cuts[j + 1] * CELL_GRAIN)];
}
