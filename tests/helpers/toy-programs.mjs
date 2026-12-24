/**
 * Toy kernel programs: small programs written against the protocol of
 * `assets/js/numerics/program.js`, one for each thing a program may do, so
 * the engine is proven without a real kernel. Each is run in one thread,
 * reversed, and on gangs over both transports by
 * `tests/numerics-programs.test.mjs`, and the engine's contract tests use them.
 *
 * | Program | What of the protocol it uses |
 * | --- | --- |
 * | `toy-rounds` | rounds on a snapshot, partials with a `merge` of its own, a plan that stops on the merged numbers, unit weights, scratch |
 * | `toy-ranks` | a consumed input, serial phases among parallel ones, a buffer laid `over` another, `'scattered'` writes, an output shorter than declared (`lengths`) |
 * | `toy-chunks` | a `run` that is an iterator (checkpoints), a unit that throws when asked, one that steps until a checkpoint leaves it, a run long enough to stop |
 * | `toy-kernels` | WebAssembly kernels and their twin, scratch in the arena, an output laid over the state that holds its bytes |
 * | `toy-pass` | a stream read in two traversals, by rows or by genes, block calls whose writes and weights follow the cut, owned state read where it lives (a fold through the units that own it, a call that owns it) and gathered, integer counters on stream calls, a plan that ends early, per-cell inputs and outputs at scope rows |
 * | `toy-float-counter` | a call that reads a stream and hands back a float: refused by every executor |
 * | `toy-short-sends` | a call whose units write more bytes that cross to other workers than its phase says it sends: refused in one thread and on handed-over buffers |
 * | `toy-owned-late` | owned state rewritten by a call that owns it after its gather: wrong on handed-over buffers only, which the comparison must show |
 * | `toy-first` | owned parts gathered for calls that run on the first worker (`first`): one that answers the plan from each part, one that puts what it keeps of them into an output only the first worker holds and marks state every worker then reads |
 * | `toy-pair` | a pair of snapshots (`pair`): rounds that each read the one written last at other cells and write the other a part a unit, the last part short; a call that writes the one written last again; a call that reads it at its own rows and writes an output |
 * | `toy-pair-late` | a call that reads the one of a pair written before the last: what a member on handed-over buffers holds no longer, which the guard poisons and the comparison must show |
 * | `toy-lends` | a unit whose steps outlast the lending interval, counting the turns its worker went back to its messages between them |
 * | `toy-fold-lends` | a fold whose tiles each outlast the lending interval, its first unit counting the turns its worker went back to its messages between them |
 * | `toy-peers-first` | a unit that ends only once every other unit's write has reached its arena, so its member collects a call whose parts have all come |
 * | `toy-made` | a phase's work done inside another's calls (`by`) where a run makes no value once, beside a run that does: one rate a phase whichever way a run goes |
 * | `toy-widths` | an input of rows longer than the page passes on in one piece and one of short rows longer than a piece in all, a call whose units write wide state from the first, then calls whose units write one element of it: what a member sends its peers is as wide as what it wrote |
 * | `toy-fold` | owned rows summed by a fold, tile by tile through the units in their order, twice in a row; empty tiles |
 * | `toy-keeps-answer` | a plan that reads a call's answer after its next call: wrong everywhere, which the comparison must show |
 * | `toy-two-calls` | calls in a row that each write all of the state and all of the output from one unit, the second of two: on two members, the pieces the second member makes of two calls are under way at once |
 * | `toy-units` | many units a call, each writing elements of state far apart: a member gathers more ranges than its list holds and sends them on before its call is through; its units and declarations make nothing, so a member's allocations a unit are the engine's |
 * | `toy-rows-out` | an output stream: rows a block's units write, held or spilled, a float kept in state per row and summed by a call that writes no block, an integer partial on block calls, a run of no row |
 * | `toy-graph` | a graph's entries written by rows (`held` outputs, `Phase.rows`), from where each range's counted entries begin |
 * | `toy-graph-sum` | a graph's entries read by rows (`held` inputs) in a cut apart from its writer's, beside state read anywhere and a unit that reads no entry |
 * | `toy-graph-sum-as-written` | the same sums by the writer's own ranges of rows: each worker reads the entries it wrote |
 * | `toy-graph-sum-whole` | a graph held by rows read from entry 0, not from the worker's first: wrong guarded and on handed-over buffers only, which the comparison must show |
 * | `toy-rows-in` | a stream of rows read in three traversals, in place where an earlier step holds it or filled where it spilled: column units, each summing its columns over the rows in their order |
 *
 * `toy-lends`, `toy-fold-lends`, `toy-peers-first` and `toy-made` move the clock of the
 * thread they run in by a step's time (`advanceClock`), so they are run on
 * threads whose clock is virtual (`node-gang-virtual-clock-worker.mjs`, a
 * toy pool worker started with `clock: 'virtual'`); they are on no other
 * executor.
 *
 * `toyMatrix` makes the sparse matrix a stream toy reads, cut into blocks
 * the way a pass is cut (`numerics/pass/`: by grains of rows or by genes, a
 * slot's entries, row units).
 */
import { exampleCounts, firstAtOrAfter, streamOfMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { CELL_GRAIN } from '../../assets/js/numerics/pass/grain.js';
import { geneUnitEnd, geneUnitFirst, geneUnitsOf } from '../../assets/js/numerics/pass/stream.js';
import { AGAIN, defineProgram, outputCutOf, outputRows } from '../../assets/js/numerics/program.js';
import { rowsInput } from '../../assets/js/numerics/engine/handoff.js';
import { fmix32, key3 } from '../../assets/js/numerics/rng.js';

/** The first element of unit `u`: blocks of `S.block`, the last one shorter. */
const spanFirst = (S, u) => u * S.block;

/** Past the last element of unit `u` (`spanFirst`). */
const spanEnd = (S, u) => Math.min(S.n, (u + 1) * S.block);

const blockShape = (n, params) => ({ n, block: params.block, units: Math.ceil(n / params.block) });

/** A ring smoothed until it stops changing: each round reads one snapshot and writes the other. */
export const TOY_ROUNDS = defineProgram({
  id: 'toy-rounds',
  wasm: false,
  shape: (params, lengths) => ({ ...blockShape(lengths.start, params), rounds: params.rounds }),
  buffers: S => ({
    start: { type: 'f32', length: S.n, role: 'input' },
    s0: { type: 'f32', length: S.n, role: 'state' },
    s1: { type: 'f32', length: S.n, role: 'state' },
    smooth: { type: 'f32', length: S.n, role: 'output' },
    ends: { type: 'f64', length: 2, role: 'scratch' },
  }),
  phases: {
    load: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.s0,
      writes: (S, a, u, P, into) => into.write('s0', spanFirst(S, u), spanEnd(S, u)),
      run(c, u) {
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        for (let i = from; i < to; i++) c.v.s0[i] = c.v.start[i];
      },
    },
    step: {
      units: S => S.units,
      scratch: ['ends'],
      sends: (S, b) => Math.max(b.s0, b.s1),
      weight: (S, a, u) => spanEnd(S, u) - spanFirst(S, u),
      writes: (S, a, u, P, into) => into.write(a[0] & 1 ? 's0' : 's1', spanFirst(S, u), spanEnd(S, u)),
      partial: 2,
      merged: 2,
      run(c, u, a) {
        const round = a[0];
        const { n } = c.S;
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        const before = round & 1 ? c.v.s1 : c.v.s0;
        const after = round & 1 ? c.v.s0 : c.v.s1;
        // The block's outer neighbours belong to other units: read from the snapshot.
        c.v.ends[0] = before[(from - 1 + n) % n];
        c.v.ends[1] = before[to % n];
        let moved = 0;
        let most = 0;
        for (let i = from; i < to; i++) {
          const left = i === from ? c.v.ends[0] : before[i - 1];
          const right = i === to - 1 ? c.v.ends[1] : before[i + 1];
          const value = Math.fround(Math.fround(left + right) * 0.25 + before[i] * 0.5);
          const change = Math.abs(value - before[i]);
          moved += change;
          if (change > most) most = change;
          after[i] = value;
        }
        c.part[0] = moved;
        c.part[1] = most;
      },
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) {
          out[0] += parts[2 * u];
          if (parts[2 * u + 1] > out[1]) out[1] = parts[2 * u + 1];
        }
      },
    },
    finish: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.smooth,
      writes: (S, a, u, P, into) => into.write('smooth', spanFirst(S, u), spanEnd(S, u)),
      run(c, u, a) {
        const snapshot = a[0];
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        const last = snapshot ? c.v.s1 : c.v.s0;
        for (let i = from; i < to; i++) c.v.smooth[i] = last[i];
      },
    },
  },
  *plan(S, params) {
    yield ['load'];
    let snapshot = 0;
    let rounds = 0;
    let moved = 0;
    while (rounds < S.rounds) {
      yield ['round', rounds + 1];
      const answer = yield ['step', rounds];
      rounds++;
      snapshot = rounds & 1;
      moved = answer[0];
      if (answer[1] < params.tolerance) break;
    }
    yield ['finish', snapshot];
    return { summary: { rounds, moved } };
  },
  work: S => [{ phase: 'step', count: S.n * S.rounds, calls: S.rounds }],
  rounds: { word: 'smoothing', most: S => S.rounds, atMost: true },
  examples: [
    {
      name: 'a ring that stops by its tolerance',
      params: { block: 16, rounds: 60, tolerance: 0.02 },
      inputs: rng => ({ start: Float32Array.from({ length: 203 }, () => rng.unit() * 8) }),
    },
    {
      name: 'fewer cells than a block',
      params: { block: 64, rounds: 5, tolerance: 0 },
      inputs: rng => ({ start: Float32Array.from({ length: 7 }, () => rng.unit()) }),
    },
  ],
});

/** A stable ordering of cells by a key: counted by block, placed by block. */
export const TOY_RANKS = defineProgram({
  id: 'toy-ranks',
  wasm: false,
  shape: (params, lengths) => ({ ...blockShape(lengths.values, params), keys: params.keys }),
  buffers: S => ({
    values: { type: 'i32', length: S.n, role: 'input', consumed: true },
    counts: { type: 'i32', length: S.units * S.keys, role: 'state' },
    starts: { type: 'i32', length: S.units * S.keys, role: 'state', over: 'counts' },
    order: { type: 'i32', length: S.n, role: 'output' },
    present: { type: 'i32', length: S.keys, role: 'output' },
    cursor: { type: 'i32', length: S.keys, role: 'scratch' },
  }),
  phases: {
    // The input becomes its keys, in place.
    squash: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.values,
      writes: (S, a, u, P, into) => into.write('values', spanFirst(S, u), spanEnd(S, u)),
      partial: 1,
      run(c, u) {
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        for (let i = from; i < to; i++) {
          c.v.values[i] = ((c.v.values[i] % c.S.keys) + c.S.keys) % c.S.keys;
          c.part[0] += c.v.values[i];
        }
      },
    },
    count: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.counts,
      writes: (S, a, u, P, into) => into.write('counts', u * S.keys, (u + 1) * S.keys),
      run(c, u) {
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        const row = u * c.S.keys;
        c.v.counts.fill(0, row, row + c.S.keys);
        for (let i = from; i < to; i++) c.v.counts[row + c.v.values[i]]++;
      },
    },
    // One unit: where each block's cells of each key begin, written where the counts were.
    prefix: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.starts,
      writes: (S, a, u, P, into) => into.write('starts', 0, S.units * S.keys),
      run(c) {
        let next = 0;
        for (let key = 0; key < c.S.keys; key++) {
          for (let u = 0; u < c.S.units; u++) {
            const count = c.v.counts[u * c.S.keys + key];
            c.v.starts[u * c.S.keys + key] = next;
            next += count;
          }
        }
      },
    },
    place: {
      units: S => S.units,
      scratch: ['cursor'],
      sends: () => 0,
      writes: 'scattered',
      run(c, u) {
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        for (let key = 0; key < c.S.keys; key++) c.v.cursor[key] = c.v.starts[u * c.S.keys + key];
        for (let i = from; i < to; i++) c.v.order[c.v.cursor[c.v.values[i]]++] = i;
      },
    },
    // One unit: the keys that occur, ascending; how many there are is the output's length.
    keys: {
      units: () => 1,
      scratch: ['cursor'],
      sends: (S, b) => b.present,
      writes: (S, a, u, P, into) => into.write('present', 0, S.keys),
      partial: 1,
      run(c) {
        // From the keys alone: an output (the order) is no unit's to read.
        c.v.cursor.fill(0);
        for (let i = 0; i < c.S.n; i++) c.v.cursor[c.v.values[i]] = 1;
        let found = 0;
        for (let key = 0; key < c.S.keys; key++) {
          if (c.v.cursor[key] === 1) c.v.present[found++] = key;
        }
        c.part[0] = found;
      },
    },
  },
  *plan() {
    const [sum] = yield ['squash'];
    yield ['count'];
    yield ['prefix'];
    yield ['place'];
    const [present] = yield ['keys'];
    return { summary: { sum, present }, lengths: { present } };
  },
  work: S => [{ phase: 'count', count: S.n, calls: 1 }, { phase: 'place', count: S.n, calls: 1 }],
  examples: [
    {
      name: 'many cells of few keys',
      params: { block: 32, keys: 9 },
      inputs: rng => ({ values: Int32Array.from({ length: 301 }, () => rng.below(1000) - 500) }),
    },
    {
      name: 'keys that never occur',
      params: { block: 8, keys: 40 },
      inputs: rng => ({ values: Int32Array.from({ length: 21 }, () => 3 * rng.below(5)) }),
    },
  ],
});

/**
 * Values mixed in passes, each unit in steps with a checkpoint between
 * them. `failPass`, `failUnit`: a unit that throws; `endlessUnit`: in that
 * pass, a unit that steps without end, which only a checkpoint that leaves it
 * ends (on shared memory, once another unit has failed); `spin`: empty work a
 * step, so a run lasts.
 */
export const TOY_CHUNKS = defineProgram({
  id: 'toy-chunks',
  wasm: false,
  shape: (params, lengths) => ({
    ...blockShape(lengths.data, params),
    passes: params.passes,
    failPass: params.failPass ?? -1,
    failUnit: params.failUnit ?? -1,
    endlessUnit: params.endlessUnit ?? -1,
    spin: params.spin ?? 0,
  }),
  buffers: S => ({
    data: { type: 'u32', length: S.n, role: 'input' },
    work: { type: 'u32', length: S.n, role: 'state' },
    mixed: { type: 'u32', length: S.n, role: 'output' },
  }),
  phases: {
    load: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.work,
      writes: (S, a, u, P, into) => into.write('work', spanFirst(S, u), spanEnd(S, u)),
      run(c, u) {
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        for (let i = from; i < to; i++) c.v.work[i] = c.v.data[i];
      },
    },
    mix: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.work,
      writes: (S, a, u, P, into) => into.write('work', spanFirst(S, u), spanEnd(S, u)),
      partial: 1,
      // Four values a step, and the unit's end after its last step's checkpoint.
      run(c, u, a) {
        const pass = a[0];
        if (pass === c.S.failPass && u === c.S.failUnit) throw new RangeError(`toy-chunks was asked to fail in unit ${u} of pass ${pass}`);
        if (pass === c.S.failPass && u === c.S.endlessUnit) return AGAIN;
        const to = spanEnd(c.S, u);
        const step = spanFirst(c.S, u) + 4 * c.step;
        if (step >= to) return undefined;
        for (let i = step; i < Math.min(to, step + 4); i++) {
          c.v.work[i] = fmix32(c.v.work[i] ^ key3(7, i, pass));
          c.part[0] += c.v.work[i] & 0xff;
        }
        for (let idle = 0; idle < c.S.spin; idle++) fmix32(idle);
        return AGAIN;
      },
    },
    emit: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.mixed,
      writes: (S, a, u, P, into) => into.write('mixed', spanFirst(S, u), spanEnd(S, u)),
      run(c, u) {
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        for (let i = from; i < to; i++) c.v.mixed[i] = c.v.work[i];
      },
    },
  },
  *plan(S) {
    yield ['load'];
    let low = 0;
    for (let pass = 0; pass < S.passes; pass++) low = (yield ['mix', pass])[0];
    yield ['emit'];
    return { summary: { passes: S.passes, low } };
  },
  work: S => [{ phase: 'mix', count: S.n * S.passes, calls: S.passes }],
  examples: [
    {
      name: 'three passes in steps',
      params: { block: 10, passes: 3 },
      inputs: rng => ({ data: Uint32Array.from({ length: 95 }, () => rng.u32()) }),
    },
    {
      name: 'one cell',
      params: { block: 10, passes: 2 },
      inputs: rng => ({ data: Uint32Array.from({ length: 1 }, () => rng.u32()) }),
    },
  ],
});

/**
 * A WebAssembly module with one kernel, `add_at(pointer, value)`: the 32-bit
 * integer at `pointer` grows by `value`. It imports a shared memory
 * (`env.memory`), as the kernels' binary does, and has no data and no stack.
 */
export const TOY_KERNELS_WASM = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  // type: (i32, i32) -> ()
  0x01, 0x06, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x00,
  // import: env.memory, shared, 1 to 65,535 pages
  0x02, 0x12, 0x01, 0x03, 0x65, 0x6e, 0x76, 0x06, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 0x02, 0x03, 0x01, 0xff, 0xff, 0x03,
  // function 0 of type 0, exported as add_at
  0x03, 0x02, 0x01, 0x00,
  0x07, 0x0a, 0x01, 0x06, 0x61, 0x64, 0x64, 0x5f, 0x61, 0x74, 0x00, 0x00,
  // i32.store(p, i32.load(p) + value)
  0x0a, 0x11, 0x01, 0x0f, 0x00, 0x20, 0x00, 0x20, 0x00, 0x28, 0x02, 0x00, 0x20, 0x01, 0x6a, 0x36, 0x02, 0x00, 0x0b,
]);

/** The same kernel in JavaScript, over an arena's buffer: the twin of `TOY_KERNELS_WASM`. */
export function toyKernelsTwin(buffer) {
  const words = new Int32Array(buffer);
  return {
    add_at(pointer, value) {
      words[pointer >> 2] += value;
    },
  };
}

/** Cells bumped through a kernel, each unit keeping what it saw in scratch the kernel also writes. */
export const TOY_KERNELS = defineProgram({
  id: 'toy-kernels',
  wasm: true,
  shape: (params, lengths) => ({ ...blockShape(lengths.seed, params), rounds: params.rounds }),
  buffers: S => ({
    seed: { type: 'i32', length: S.n, role: 'input' },
    cells: { type: 'i32', length: S.n, role: 'state' },
    // The cells are the result: the output is the state's own bytes.
    result: { type: 'i32', length: S.n, role: 'output', over: 'cells' },
    seen: { type: 'i32', length: S.block, role: 'scratch' },
  }),
  phases: {
    load: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.cells,
      writes: (S, a, u, P, into) => into.write('cells', spanFirst(S, u), spanEnd(S, u)),
      run(c, u) {
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        for (let i = from; i < to; i++) c.v.cells[i] = c.v.seed[i];
      },
    },
    bump: {
      units: S => S.units,
      scratch: ['seen'],
      sends: (S, b) => b.cells,
      writes: (S, a, u, P, into) => into.write('cells', spanFirst(S, u), spanEnd(S, u)),
      partial: 1,
      run(c, u, a) {
        const round = a[0];
        const from = spanFirst(c.S, u);
        const to = spanEnd(c.S, u);
        for (let i = from; i < to; i++) {
          c.v.seen[i - from] = c.v.cells[i];
          c.x.add_at(c.at.cells + 4 * i, (i ^ round) + 1);
          c.x.add_at(c.at.seen + 4 * (i - from), 1);
        }
        for (let i = from; i < to; i++) c.part[0] += c.v.seen[i - from];
      },
    },
  },
  *plan(S) {
    yield ['load'];
    let seen = 0;
    for (let round = 0; round < S.rounds; round++) seen = (yield ['bump', round])[0];
    return { summary: { seen } };
  },
  work: S => [{ phase: 'bump', count: S.n * S.rounds, calls: S.rounds }],
  examples: [
    {
      name: 'four rounds through the kernel',
      params: { block: 12, rounds: 4 },
      inputs: rng => ({ seed: Int32Array.from({ length: 77 }, () => rng.below(1000)) }),
    },
  ],
});

/**
 * By genes, one unit a gene of the block: it sums its gene's entries, and
 * with `more` the next gene's too, which it does not say it reads; with
 * `late` it says it reads the gene the call's second argument moves it to,
 * which no share computed from the block alone holds.
 */
export const TOY_READS = defineProgram({
  id: 'probe-reads',
  wasm: false,
  streams: { X: { traversals: () => 1 } },
  shape: (params, lengths, { X }) => ({ blocks: X.blocks, genes: X.genes, majors: X.blockMajors, slot: X.slotEntries, more: params.more ? 1 : 0, late: params.late ? 1 : 0 }),
  buffers: S => ({
    head: { type: 'i32', length: 4, role: 'stream', stream: 'X' },
    ptr: { type: 'i32', length: S.majors + 1, role: 'stream', stream: 'X' },
    minor: { type: 'i32', length: S.slot, role: 'stream', stream: 'X' },
    val: { type: 'f32', length: S.slot, role: 'stream', stream: 'X' },
    sums: { type: 'f64', length: S.genes, role: 'output' },
  }),
  phases: {
    gene: {
      stream: 'X',
      units: S => S.majors,
      scratch: [],
      sends: (S, b) => Math.min(b.sums, Float64Array.BYTES_PER_ELEMENT * S.majors),
      reads: (S, a, u, P, into) => {
        const gene = P.X.cuts[a[0]] + u + (S.late === 1 ? a[1] ?? 0 : 0);
        if (gene < P.X.cuts[a[0] + 1]) into.majors(gene, gene + 1);
      },
      writes: (S, a, u, P, into) => {
        if (P.X.cuts[a[0]] + u < P.X.cuts[a[0] + 1]) into.write('sums', P.X.cuts[a[0]] + u, P.X.cuts[a[0]] + u + 1);
      },
      run(c, u, a) {
        const { head, ptr, val, sums } = c.v;
        const gene = c.streams.X.cuts[a[0]] + u;
        if (gene >= head[1]) return;
        const last = c.S.more === 1 ? Math.min(head[1], gene + 2) : gene + 1;
        for (let e = ptr[gene - head[0]]; e < ptr[last - head[0]]; e++) sums[gene] += val[e];
      },
    },
  },
  *plan(S) {
    for (let b = 0; b < S.blocks; b++) yield ['gene', b, 1];
    return { summary: {} };
  },
  work: S => [{ phase: 'gene', count: S.genes, calls: S.blocks }],
});

/** A well-formed program with no example: the comparison refuses it by name. */
export const TOY_BARE = defineProgram({
  id: 'toy-bare',
  wasm: false,
  shape: () => ({ n: 1 }),
  buffers: () => ({ one: { type: 'u8', length: 1, role: 'output' } }),
  phases: { only: { units: () => 1, scratch: [], writes: (S, a, u, P, into) => into.write('one', 0, 1), sends: (S, b) => b.one, run(c) { c.v.one[0] = 1; } } },
  *plan() {
    yield ['only'];
    return { summary: {} };
  },
  work: () => [],
});



/** Rows of a grain: the unit every sum over cells is folded in. */
const GRAIN = CELL_GRAIN;

/**
 * A sparse matrix of `rows` × `genes` with about `density` of its entries
 * stored, counts 1 to 9 (a negative one where `negativeAt` says, none in
 * the rows and genes `empty` names), and the stream a toy reads of it
 * (`numerics/pass/blocks.js` `streamOfMatrix`): `cut(options)` gives its
 * blocks for one cut, as a pass is cut.
 *
 * @param {Object} rng - `makeStream`'s
 * @param {{rows: number, genes: number, density: number, negativeAt?: number, empty?: {rows?: number[], genes?: number[]}}} shape
 */
export function toyMatrix(rng, { rows, genes, density, negativeAt = -1, empty = {} }) {
  const matrix = exampleCounts(rng, { rows, genes, density, dropRows: empty.rows, dropGenes: empty.genes, values: negativeAt >= 0 ? { [negativeAt]: -1 } : {} });
  return streamOfMatrix(matrix, { slotEntries: 48, unitEntries: 16 });
}

/** The genes one unit of `toy-pass`'s by-rows gene phase sums. */
const GENES_A_UNIT = 8;

/** The first pass row of row unit `u`. */
const unitRowFirst = (S, u) => u * S.rowUnit;

/** Past the last pass row of row unit `u` (`unitRowFirst`). */
const unitRowEnd = (S, u) => Math.min(S.n, (u + 1) * S.rowUnit);

/** The first grain of row unit `u`, which holds whole grains; unit `u + 1`'s is past its last. */
const unitGrainFirst = (S, u) => Math.min(S.grains, (u * S.rowUnit) / GRAIN);

/** The traversal of block `b`. */
const traversalOf = (S, b) => Math.floor(b / S.blocks);

/** Block `b`'s place within its traversal. */
const blockInTraversal = (S, b) => b % S.blocks;

/** Units of `TOY_PASS`'s `weigh`: runs of a block's entries. */
const WEIGH_UNITS = 5;

/** The first entry slot unit `u` of `weigh` may overwrite; unit `u + 1`'s is past its last. */
const weighFirst = (S, u) => Math.min(S.slotEntries, u * Math.ceil(S.slotEntries / WEIGH_UNITS));

/** What `TOY_PASS`'s second traversal reads of a value `y` of pass row `row`: a function of the entry alone. */
const weighOf = (y, row) => Math.fround(y * (1 + (row % 3)));

/**
 * Two traversals of a sparse matrix, read by rows or by genes, with the
 * same bytes out either way: each cell's total over its genes (ascending
 * gene) and each gene's sum over its cells (ascending pass row); then each
 * gene's sum weighted by the cells' totals and each cell's sum weighted by
 * the genes' sums. Per-cell results are placed at scope rows. A call that
 * reads a block counts entries and negative values; with `refuse`, a
 * negative value ends the pass before its second traversal. The second
 * traversal reads each value weighed by its row (`weighOf`): where the
 * stream is held resident, weighed once, in place, after the first
 * traversal's readers of its block (`weigh`, a phase that overwrites
 * `val`); else where it is read.
 *
 * By genes the cells' totals are owned by the row units, and read only
 * where they live: the second traversal's weighted gene sums are folded
 * through the row units (`geneFold`), the grains' sums are made by the unit
 * that owns their rows (`grains`), and the totals and the weighted sums are
 * gathered for the last, scattered call. By rows a block's grains write
 * them, so they are state, round the gang.
 */
export const TOY_PASS = defineProgram({
  id: 'toy-pass',
  wasm: false,
  streams: { X: { traversals: () => 2 } },
  shape: (params, lengths, { X }) => ({
    n: X.rows, G: X.genes, orientation: X.orientation, blocks: X.blocks, blockMajors: X.blockMajors, slotEntries: X.slotEntries,
    blockUnits: X.blockUnits, rowUnit: X.rowUnit, rowUnits: X.rowUnits, grains: X.grains, geneUnits: Math.ceil(X.genes / GENES_A_UNIT),
    refuse: params.refuse ? 1 : 0, made: X.resident,
  }),
  buffers: S => ({
    head: { type: 'i32', length: 4, role: 'stream', stream: 'X' },
    ptr: { type: 'i32', length: S.blockMajors + 1, role: 'stream', stream: 'X' },
    minor: { type: 'i32', length: S.slotEntries, role: 'stream', stream: 'X' },
    val: { type: 'f32', length: S.slotEntries, role: 'stream', stream: 'X' },
    scopeRow: { type: 'u32', length: S.n, role: 'input' },
    total: { type: 'f64', length: S.rowUnits * S.rowUnit, role: 'state', ...(S.orientation === 1 ? { owned: { by: S.rowUnits, row: S.rowUnit } } : {}) },
    weighted: { type: 'f64', length: S.rowUnits * S.rowUnit, role: 'state', ...(S.orientation === 1 ? { owned: { by: S.rowUnits, row: S.rowUnit } } : {}) },
    geneSum: { type: 'f64', length: S.G, role: 'state' },
    geneWeighted: { type: 'f64', length: S.G, role: 'state' },
    grainSums: { type: 'f64', length: S.grains, role: 'state' },
    cellTotal: { type: 'f32', length: S.n, role: 'output' },
    cellWeighted: { type: 'f64', length: S.n, role: 'output' },
    geneOut: { type: 'f64', length: S.G, role: 'output' },
  }),
  phases: {
    // By rows: unit u walks the rows of the block's u-th grain, each row's genes ascending.
    rows: {
      stream: 'X',
      // What a unit reads of a block: by rows its grain's rows whole; nothing by genes, where the plan never calls it.
      reads: (S, a, u, P, into) => {
        const j = blockInTraversal(S, a[0]);
        const grain = P.X.cuts[j] + u;
        if (S.orientation === 0 && grain < P.X.cuts[j + 1]) into.majors(grain * GRAIN, Math.min(S.n, (grain + 1) * GRAIN));
      },
      units: S => S.blockUnits,
      scratch: [],
      sends: S => Float64Array.BYTES_PER_ELEMENT * Math.min(S.n, S.blockMajors),
      partial: 2,
      writes: (S, a, u, P, into) => {
        const j = blockInTraversal(S, a[0]);
        const grain = P.X.cuts[j] + u;
        if (grain < P.X.cuts[j + 1]) into.write(traversalOf(S, a[0]) === 0 ? 'total' : 'weighted', grain * GRAIN, Math.min(S.n, (grain + 1) * GRAIN));
      },
      run(c, u, a) {
        const { S, v } = c;
        const t = traversalOf(S, a[0]);
        const j = blockInTraversal(S, a[0]);
        const grain = c.streams.X.cuts[j] + u;
        if (grain >= c.streams.X.cuts[j + 1]) return;
        const first = v.head[0];
        const made = S.made === 1 && t > 0;
        for (let row = grain * GRAIN; row < Math.min(S.n, (grain + 1) * GRAIN); row++) {
          for (let e = v.ptr[row - first]; e < v.ptr[row - first + 1]; e++) {
            const value = v.val[e];
            if (t === 0) {
              v.total[row] += value;
              c.part[0]++;
              if (value < 0) c.part[1]++;
            } else {
              v.weighted[row] += (made ? value : weighOf(value, row)) * v.geneSum[v.minor[e]];
            }
          }
        }
      },
    },
    // By rows: unit u owns genes [8u, 8u + 8) and finds them in every row of the block.
    gsum: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation === 0) into.minors(u * GENES_A_UNIT, Math.min(S.G, (u + 1) * GENES_A_UNIT));
      },
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => Math.max(b.geneSum, b.geneWeighted),
      writes: (S, a, u, P, into) => into.write(traversalOf(S, a[0]) === 0 ? 'geneSum' : 'geneWeighted', u * GENES_A_UNIT, Math.min(S.G, (u + 1) * GENES_A_UNIT)),
      run(c, u, a) {
        const { S, v } = c;
        const t = traversalOf(S, a[0]);
        const made = S.made === 1 && t > 0;
        const low = u * GENES_A_UNIT;
        const high = Math.min(S.G, low + GENES_A_UNIT);
        for (let row = v.head[0]; row < v.head[1]; row++) {
          const end = v.ptr[row - v.head[0] + 1];
          for (let e = firstAtOrAfter(v.minor, v.ptr[row - v.head[0]], end, low); e < end && v.minor[e] < high; e++) {
            if (t === 0) v.geneSum[v.minor[e]] += v.val[e];
            else v.geneWeighted[v.minor[e]] += (made ? v.val[e] : weighOf(v.val[e], row)) * v.total[row];
          }
        }
      },
    },
    // By genes, the first traversal: unit u walks its gene unit's genes, each gene's rows ascending.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        const j = blockInTraversal(S, a[0]);
        if (S.orientation === 1 && u < geneUnitsOf(P.X, j)) into.majors(geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      units: S => S.blockUnits,
      scratch: [],
      sends: (S, b) => Math.min(b.geneSum, Float64Array.BYTES_PER_ELEMENT * S.blockMajors),
      partial: 2,
      weight: (S, a, u, P) => {
        const j = blockInTraversal(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockInTraversal(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('geneSum', geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { S, v } = c;
        const j = blockInTraversal(S, a[0]);
        if (u >= geneUnitsOf(c.streams.X, j)) return;
        const high = geneUnitEnd(c.streams.X, j, u);
        for (let gene = geneUnitFirst(c.streams.X, j, u); gene < high; gene++) {
          const local = gene - v.head[0];
          for (let e = v.ptr[local]; e < v.ptr[local + 1]; e++) {
            const value = v.val[e];
            v.geneSum[gene] += value;
            c.part[0]++;
            if (value < 0) c.part[1]++;
          }
        }
      },
    },
    // By genes, the second traversal: each gene's sum weighted by its cells' totals, in ascending pass row, folded
    // through the row units that own the totals: unit u adds its own rows' terms to what the units before it left (a
    // tile: a gene unit of the block), so each worker reads only the totals it holds.
    geneFold: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation === 1) into.minors(unitRowFirst(S, u), unitRowEnd(S, u));
      },
      owns: ['total'],
      units: S => S.rowUnits,
      folds: 'geneWeighted',
      tiles: S => S.blockUnits,
      tile: (S, a, t, P, into) => {
        const j = blockInTraversal(S, a[0]);
        if (t < geneUnitsOf(P.X, j)) into.tile(geneUnitFirst(P.X, j, t), geneUnitEnd(P.X, j, t));
      },
      scratch: [],
      sends: (S, b) => 2 * Math.min(b.geneWeighted, Float64Array.BYTES_PER_ELEMENT * S.blockMajors),
      run(c, u, a, t) {
        const { S, v } = c;
        const made = S.made === 1;
        const j = blockInTraversal(S, a[0]);
        const low = geneUnitFirst(c.streams.X, j, t);
        const high = geneUnitEnd(c.streams.X, j, t);
        const from = unitRowFirst(S, u);
        const to = unitRowEnd(S, u);
        const held = c.from.total;
        for (let gene = low; gene < high; gene++) {
          const local = gene - v.head[0];
          const end = v.ptr[local + 1];
          for (let e = firstAtOrAfter(v.minor, v.ptr[local], end, from); e < end && v.minor[e] < to; e++) {
            v.geneWeighted[gene] += (made ? v.val[e] : weighOf(v.val[e], v.minor[e])) * v.total[v.minor[e] - held];
          }
        }
      },
    },
    // By genes: row unit u owns its cells' totals and walks the block's genes in order for its rows.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation === 1) into.minors(unitRowFirst(S, u), unitRowEnd(S, u));
      },
      owns: ['total', 'weighted'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write(traversalOf(S, a[0]) === 0 ? 'total' : 'weighted', unitRowFirst(S, u), unitRowEnd(S, u)),
      run(c, u, a) {
        const { S, v } = c;
        const t = traversalOf(S, a[0]);
        const made = S.made === 1 && t > 0;
        const from = unitRowFirst(S, u);
        const to = unitRowEnd(S, u);
        // Both are cut alike: the same first row.
        const held = c.from.total;
        for (let gene = v.head[0]; gene < v.head[1]; gene++) {
          const local = gene - v.head[0];
          const end = v.ptr[local + 1];
          for (let e = firstAtOrAfter(v.minor, v.ptr[local], end, from); e < end && v.minor[e] < to; e++) {
            if (t === 0) v.total[v.minor[e] - held] += v.val[e];
            else v.weighted[v.minor[e] - held] += (made ? v.val[e] : weighOf(v.val[e], v.minor[e])) * v.geneSum[gene];
          }
        }
      },
    },
    // Each entry of block `a[0]` weighed in place by its row (`weighOf`), once a run where the stream is held resident:
    // unit u a run of the entries the block (on handed-over buffers, its worker's share) holds.
    weigh: {
      stream: 'X',
      overwrites: ['val'],
      units: S => S.made * WEIGH_UNITS,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('val', weighFirst(S, u), weighFirst(S, u + 1)),
      run(c, u) {
        const { S, v } = c;
        const from = weighFirst(S, u);
        const end = weighFirst(S, u + 1);
        let major = 0;
        for (let e = from; e < Math.min(end, v.head[2]); e++) {
          while (v.ptr[major + 1] <= e) major++;
          v.val[e] = weighOf(v.val[e], S.orientation === 0 ? v.head[0] + major : v.minor[e]);
        }
      },
    },
    // Each grain's cells' totals, ascending pass row, by the row unit that owns the grain's rows (a row unit holds
    // whole grains).
    grains: {
      owns: ['total'],
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.grainSums,
      writes: (S, a, u, P, into) => into.write('grainSums', unitGrainFirst(S, u), unitGrainFirst(S, u + 1)),
      run(c, u) {
        const first = unitGrainFirst(c.S, u);
        const end = unitGrainFirst(c.S, u + 1);
        const held = c.from.total;
        for (let grain = first; grain < end; grain++) {
          let sum = 0;
          for (let row = grain * GRAIN; row < Math.min(c.S.n, (grain + 1) * GRAIN); row++) sum += c.v.total[row - held];
          c.v.grainSums[grain] = sum;
        }
      },
    },
    // The grains folded in order, in one unit.
    fold: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: 1,
      writes: () => {},
      run(c) {
        let sum = 0;
        for (let g = 0; g < c.S.grains; g++) sum += c.v.grainSums[g];
        c.part[0] = sum;
      },
    },
    // Pass rows to scope rows.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        for (let row = 0; row < S.n; row++) {
          v.cellTotal[v.scopeRow[row]] = Math.fround(v.total[row]);
          v.cellWeighted[v.scopeRow[row]] = v.weighted[row];
        }
        v.geneOut.set(v.geneWeighted);
      },
    },
  },
  *plan(S) {
    const [read, mixed] = S.orientation === 0 ? ['rows', 'gsum'] : ['genes', 'cells'];
    // By rows the first traversal's reader writes the totals round the gang; by genes they stay with their row units.
    const readAgain = S.orientation === 0 ? 'rows' : 'geneFold';
    let entries = 0;
    let negatives = 0;
    for (let j = 0; j < S.blocks; j++) {
      const counted = yield [read, j];
      entries += counted[0];
      negatives += counted[1];
      yield [mixed, j];
      if (S.made === 1) yield ['weigh', j];
      // How far it read follows the cut: a pass that ends early says only that it did.
      if (S.refuse === 1 && negatives > 0) return { summary: { entries: 0, negatives: 0, refused: 1, total: 0 } };
    }
    for (let j = 0; j < S.blocks; j++) {
      yield [readAgain, S.blocks + j];
      yield [mixed, S.blocks + j];
    }
    yield ['grains'];
    if (S.orientation === 1) {
      yield ['gather', 'total'];
      yield ['gather', 'weighted'];
    }
    const [total] = yield ['fold'];
    yield ['place'];
    return { summary: { entries, negatives, refused: 0, total } };
  },
  work: S => [
    ...(S.orientation === 0
      ? [{ phase: 'rows', count: 2 * S.n, calls: 2 * S.blocks }, { phase: 'gsum', count: 2 * S.G, calls: 2 * S.blocks }]
      : [{ phase: 'genes', count: S.n, calls: S.blocks }, { phase: 'geneFold', count: S.n, calls: S.blocks }, { phase: 'cells', count: 2 * S.n, calls: 2 * S.blocks }]),
    { phase: 'weigh', count: S.made * S.n, calls: S.made * S.blocks },
    ...(S.orientation === 1 ? [{ exchange: 'gather', buffer: 'total', count: 1 }, { exchange: 'gather', buffer: 'weighted', count: 1 }] : []),
  ],
  examples: [
    {
      name: 'cells in a shuffled scope',
      params: {},
      inputs: rng => {
        const X = toyMatrix(rng, { rows: 300, genes: 37, density: 0.12 });
        const order = Array.from({ length: 300 }, (_, i) => i);
        for (let i = order.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [order[i], order[k]] = [order[k], order[i]];
        }
        return { X, scopeRow: Uint32Array.from(order) };
      },
    },
    {
      name: 'an empty gene, an empty row and a gene larger than a slot',
      params: {},
      inputs: rng => {
        const X = toyMatrix(rng, { rows: 70, genes: 5, density: 0.9, empty: { rows: [3, 69], genes: [2] } });
        return { X, scopeRow: Uint32Array.from({ length: 70 }, (_, i) => i) };
      },
    },
    {
      name: 'a negative value ends the pass early',
      params: { refuse: true },
      inputs: rng => ({ X: toyMatrix(rng, { rows: 200, genes: 20, density: 0.1, negativeAt: 150 }), scopeRow: Uint32Array.from({ length: 200 }, (_, i) => i) }),
    },
  ],
});

/**
 * Owned parts made, gathered, and then rewritten by a call that owns them,
 * so the first worker keeps the others' parts as they were at the gather:
 * the scattered call that then reads every part reads stale ones on
 * handed-over buffers (the comparison must find it), and the right ones in
 * one thread and on shared memory.
 */
export const TOY_OWNED_LATE = defineProgram({
  id: 'toy-owned-late',
  wasm: false,
  shape: (params, lengths) => ({ units: lengths.seed / 4 }),
  buffers: S => ({
    seed: { type: 'f64', length: S.units * 4, role: 'input' },
    acc: { type: 'f64', length: S.units * 4, role: 'state', owned: { by: S.units, row: 4 } },
    out: { type: 'f64', length: 1, role: 'output' },
  }),
  phases: {
    fill: {
      owns: ['acc'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('acc', 4 * u, 4 * u + 4),
      run(c, u) {
        const times = c.a[0] + 1;
        for (let i = 4 * u; i < 4 * u + 4; i++) c.v.acc[i - c.from.acc] = c.v.seed[i] * times;
      },
    },
    read: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        let sum = 0;
        for (let i = 0; i < c.v.acc.length; i++) sum += c.v.acc[i];
        c.v.out[0] = sum;
      },
    },
  },
  *plan() {
    yield ['fill', 0];
    yield ['gather', 'acc'];
    // Wrong: it changes the parts after they were gathered.
    yield ['fill', 1];
    yield ['read'];
    return { summary: {} };
  },
  work: S => [{ phase: 'fill', count: S.units, calls: 2 }, { exchange: 'gather', buffer: 'acc', count: 1 }],
  examples: [{ name: 'six parts', params: {}, inputs: rng => ({ seed: Float64Array.from({ length: 24 }, () => rng.below(100)) }) }],
});

/** The lists of `toy-first`, a unit each. */
const LISTS = 8;

/**
 * Lists each made by the unit that owns them, brought to the first worker
 * and put there: `tally` counts what is kept of each, `put` writes it one
 * after the other into an output only calls that run there write
 * (`BufferSpec.first`), and marks each list in state; `check` reads the
 * marks of two lists in any unit, on every worker.
 */
export const TOY_FIRST = defineProgram({
  id: 'toy-first',
  wasm: false,
  shape: (params, lengths) => ({ n: lengths.x, units: LISTS, block: Math.ceil(lengths.x / LISTS) }),
  buffers: S => ({
    x: { type: 'f64', length: S.n, role: 'input' },
    lists: { type: 'f64', length: S.units * S.block, role: 'state', owned: { by: S.units, row: S.block } },
    marks: { type: 'f64', length: S.units, role: 'state' },
    kept: { type: 'f64', length: S.n, role: 'output', first: true },
    sums: { type: 'f64', length: S.units, role: 'output' },
  }),
  phases: {
    make: {
      owns: ['lists'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('lists', u * S.block, (u + 1) * S.block),
      run(c, u) {
        for (let i = spanFirst(c.S, u), end = spanEnd(c.S, u); i < end; i++) c.v.lists[i - c.from.lists] = 2 * c.v.x[i];
      },
    },
    tally: {
      first: true,
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      merged: LISTS,
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) out[u] = parts[u];
      },
      run(c, u) {
        for (let i = spanFirst(c.S, u), end = spanEnd(c.S, u); i < end; i++) if (c.v.lists[i] > 0) c.part[0]++;
      },
    },
    put: {
      first: true,
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.marks,
      writes(S, a, u, P, into) {
        into.write('kept', a[u], a[u + 1]);
        into.write('marks', u, u + 1);
      },
      run(c, u, a) {
        let at = a[u];
        for (let i = spanFirst(c.S, u), end = spanEnd(c.S, u); i < end; i++) if (c.v.lists[i] > 0) c.v.kept[at++] = c.v.lists[i];
        c.v.marks[u] = at * 3 + u;
      },
    },
    check: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.sums,
      writes: (S, a, u, P, into) => into.write('sums', u, u + 1),
      run(c, u) {
        c.v.sums[u] = c.v.marks[u] + c.v.marks[(u + 1) % c.S.units];
      },
    },
  },
  *plan(S) {
    yield ['make'];
    yield ['gather', 'lists'];
    const counts = yield ['tally'];
    const begins = [0];
    for (let u = 0; u < S.units; u++) begins.push(begins[u] + counts[u]);
    yield ['put', ...begins];
    yield ['check'];
    return { summary: { kept: begins[S.units] }, lengths: { kept: begins[S.units] } };
  },
  work: S => [...['make', 'tally', 'put'].map(phase => ({ phase, count: S.n, calls: 1 })), { phase: 'check', count: S.units, calls: 1 }, { exchange: 'gather', buffer: 'lists', count: 1 }],
  examples: [
    { name: 'the last list short, some values not kept', params: {}, inputs: rng => ({ x: Float64Array.from({ length: 331 }, () => rng.below(9) - 3) }) },
    { name: 'lists of one value and of none, nothing kept', params: {}, inputs: () => ({ x: new Float64Array(5) }) },
  ],
});

/** Cells a unit of `toy-pair`: a part of each snapshot. */
const PAIR_ROWS = 5;
const pairEnd = (S, u) => Math.min(S.n, (u + 1) * PAIR_ROWS);

/**
 * Two snapshots of two values a cell, a pair (`pair`): `start` writes the
 * first from the seed, twice (the second call writes the one written last
 * again); each `turn` reads the one written last at the cell and at
 * another, far off, and writes the other, a unit's cells a part; `finish`
 * reads the one written last at the unit's own cells into the output. The
 * rounds' partials are summed in unit order.
 */
const PAIR_DECLARED = {
  id: 'toy-pair',
  wasm: false,
  shape: (params, lengths) => ({ n: lengths.seed, units: Math.ceil(lengths.seed / PAIR_ROWS), rounds: params.rounds }),
  buffers: S => ({
    seed: { type: 'f64', length: S.n, role: 'input' },
    A: { type: 'f64', length: 2 * S.n, role: 'state', row: 2, pair: { with: 'B', part: 2 * PAIR_ROWS } },
    B: { type: 'f64', length: 2 * S.n, role: 'state', row: 2, pair: { with: 'A', part: 2 * PAIR_ROWS } },
    out: { type: 'f64', length: S.n, role: 'output' },
  }),
  phases: {
    start: {
      units: S => S.units,
      scratch: [],
      sends: (S, bytes) => bytes.A,
      writes: (S, a, u, P, into) => into.write('A', 2 * u * PAIR_ROWS, 2 * pairEnd(S, u)),
      run(c, u, a) {
        const { seed, A } = c.v;
        const base = c.from.A | 0;
        for (let i = u * PAIR_ROWS, end = pairEnd(c.S, u); i < end; i++) {
          A[2 * i - base] = seed[i] * (a[0] + 1);
          A[2 * i + 1 - base] = i;
        }
      },
    },
    turn: {
      units: S => S.units,
      scratch: [],
      partial: 1,
      sends: (S, bytes) => bytes.A,
      writes: (S, a, u, P, into) => into.write(a[0] % 2 === 0 ? 'B' : 'A', 2 * u * PAIR_ROWS, 2 * pairEnd(S, u)),
      run(c, u, a) {
        const even = a[0] % 2 === 0;
        const from = even ? c.v.A : c.v.B;
        const into = even ? c.v.B : c.v.A;
        const fromBase = (even ? c.from.A : c.from.B) | 0;
        const intoBase = (even ? c.from.B : c.from.A) | 0;
        const { n } = c.S;
        for (let i = u * PAIR_ROWS, end = pairEnd(c.S, u); i < end; i++) {
          const j = (i * 7 + 3) % n;
          const value = from[2 * i - fromBase] * 0.5 + from[2 * j - fromBase] * 0.25 + from[2 * j + 1 - fromBase] * 1e-3;
          into[2 * i - intoBase] = value;
          into[2 * i + 1 - intoBase] = from[2 * i + 1 - fromBase] + 1;
          c.part[0] += value;
        }
      },
    },
    finish: {
      units: S => S.units,
      scratch: [],
      sends: (S, bytes) => bytes.out,
      writes: (S, a, u, P, into) => into.write('out', u * PAIR_ROWS, pairEnd(S, u)),
      run(c, u, a) {
        const snapshot = a[0] === 0 ? c.v.A : c.v.B;
        const base = (a[0] === 0 ? c.from.A : c.from.B) | 0;
        for (let i = u * PAIR_ROWS, end = pairEnd(c.S, u); i < end; i++) c.v.out[i] = snapshot[2 * i - base] - snapshot[2 * i + 1 - base];
      },
    },
  },
  *plan(S) {
    if (S.n === 0) return { summary: { total: 0 } };
    yield ['start', 0];
    yield ['start', 1];
    let total = 0;
    for (let t = 0; t < S.rounds; t++) total += (yield ['turn', t])[0];
    // The last round wrote B where the rounds are odd, A where even.
    yield ['finish', S.rounds % 2 === 0 ? 0 : 1];
    return { summary: { total } };
  },
  work: S => [
    { phase: 'start', count: 2 * S.n, calls: S.n === 0 ? 0 : 2 },
    { phase: 'turn', count: S.rounds * S.n, calls: S.n === 0 ? 0 : S.rounds },
    { phase: 'finish', count: S.n, calls: S.n === 0 ? 0 : 1 },
  ],
  rates: { shared: { start: 1, turn: 2, finish: 1 }, handed: { start: 1, turn: 2, finish: 1 } },
  examples: [
    { name: 'thirty-three cells, seven parts, the last short, five rounds', params: { rounds: 5 }, inputs: rng => ({ seed: Float64Array.from({ length: 33 }, () => rng.unit() * 8 - 4) }) },
    { name: 'four rounds over two cells, one part', params: { rounds: 4 }, inputs: rng => ({ seed: Float64Array.from({ length: 2 }, () => rng.unit()) }) },
    { name: 'no cell', params: { rounds: 3 }, inputs: () => ({ seed: new Float64Array(0) }) },
  ],
};
export const TOY_PAIR = defineProgram(PAIR_DECLARED);

/**
 * `toy-pair` whose `finish` reads the snapshot written before the last: in
 * one thread and on shared memory it is still there, on handed-over buffers
 * a member holds only its own parts of it, and the guard poisons it.
 */
export const TOY_PAIR_LATE = defineProgram({
  ...PAIR_DECLARED,
  id: 'toy-pair-late',
  *plan(S) {
    yield ['start', 0];
    let total = 0;
    for (let t = 0; t < S.rounds; t++) total += (yield ['turn', t])[0];
    // Wrong: the last round wrote the other one.
    yield ['finish', S.rounds % 2 === 0 ? 1 : 0];
    return { summary: { total } };
  },
  work: S => [{ phase: 'start', count: S.n, calls: 1 }, { phase: 'turn', count: S.rounds * S.n, calls: S.rounds }, { phase: 'finish', count: S.n, calls: 1 }],
  examples: [PAIR_DECLARED.examples[0]],
});

/** Doubles a part of `toy-pair-marks` holds, and its units: a member's units write more than one passed piece of the pair. */
const MARKED_PART = 4096;
const MARKED_UNITS = 240;

/**
 * A pair beside state whose writes lie apart: each `turn` reads one
 * snapshot, in its unit's own part and in one far off, writes the other, and
 * marks one element of `marks` that touches no other unit's. A unit's two
 * writes never join the last unit's, so on handed-over buffers a member's
 * list of ranges fills, and goes, while its units still read the snapshot
 * they read. `finish` reads a part another unit wrote.
 */
export const TOY_PAIR_MARKS = defineProgram({
  id: 'toy-pair-marks',
  wasm: false,
  shape: (params, lengths) => ({ units: lengths.seed, rounds: params.rounds }),
  buffers: S => ({
    seed: { type: 'f64', length: S.units, role: 'input' },
    A: { type: 'f64', length: S.units * MARKED_PART, role: 'state', pair: { with: 'B', part: MARKED_PART } },
    B: { type: 'f64', length: S.units * MARKED_PART, role: 'state', pair: { with: 'A', part: MARKED_PART } },
    marks: { type: 'f64', length: 2 * S.units, role: 'state' },
    out: { type: 'f64', length: S.units, role: 'output' },
  }),
  phases: {
    start: {
      units: S => S.units,
      scratch: [],
      sends: (S, bytes) => bytes.A,
      writes: (S, a, u, P, into) => into.write('A', u * MARKED_PART, (u + 1) * MARKED_PART),
      run(c, u) {
        const { seed, A } = c.v;
        const base = c.from.A | 0;
        for (let i = 0; i < MARKED_PART; i++) A[u * MARKED_PART + i - base] = seed[u] + i;
      },
    },
    turn: {
      units: S => S.units,
      scratch: [],
      sends: (S, bytes) => bytes.A + bytes.marks,
      writes: (S, a, u, P, into) => {
        into.write(a[0] % 2 === 0 ? 'B' : 'A', u * MARKED_PART, (u + 1) * MARKED_PART);
        into.write('marks', 2 * u, 2 * u + 1);
      },
      run(c, u, a) {
        const even = a[0] % 2 === 0;
        const from = even ? c.v.A : c.v.B;
        const into = even ? c.v.B : c.v.A;
        const fromBase = (even ? c.from.A : c.from.B) | 0;
        const intoBase = (even ? c.from.B : c.from.A) | 0;
        const far = ((u * 7 + 3) % c.S.units) * MARKED_PART - fromBase;
        const own = u * MARKED_PART;
        for (let i = 0; i < MARKED_PART; i++) into[own + i - intoBase] = from[own + i - fromBase] * 0.5 + from[far + i] * 0.25 + 1;
        c.v.marks[2 * u] += from[far];
      },
    },
    finish: {
      units: S => S.units,
      scratch: [],
      sends: (S, bytes) => bytes.out,
      writes: (S, a, u, P, into) => into.write('out', u, u + 1),
      run(c, u, a) {
        const { units } = c.S;
        const snapshot = a[0] === 0 ? c.v.A : c.v.B;
        const far = ((u + (units >> 1)) % units) * MARKED_PART - ((a[0] === 0 ? c.from.A : c.from.B) | 0);
        let sum = c.v.marks[2 * ((u + 1) % units)];
        for (let i = 0; i < MARKED_PART; i++) sum += snapshot[far + i];
        c.v.out[u] = sum;
      },
    },
  },
  *plan(S) {
    yield ['start'];
    for (let t = 0; t < S.rounds; t++) yield ['turn', t];
    yield ['finish', S.rounds % 2 === 0 ? 0 : 1];
    return { summary: {} };
  },
  work: S => [{ phase: 'start', count: S.units, calls: 1 }, { phase: 'turn', count: S.rounds * S.units, calls: S.rounds }, { phase: 'finish', count: S.units, calls: 1 }],
  examples: [1, 2].map(rounds => ({ name: `${rounds} rounds`, params: { rounds }, inputs: rng => ({ seed: Float64Array.from({ length: MARKED_UNITS }, () => rng.unit()) }) })),
});

/**
 * Sums of owned rows folded through the units (`folds`): each unit owns a
 * run of rows of a matrix it makes, and a fold adds every unit's rows of
 * each column, unit after unit, into the column's total; first slice after
 * slice of the columns (`slices` calls of `slice`, each over its own
 * columns, as PCA folds block after block of genes: on handed-over buffers
 * each flows on from the one before), then over every column (`sums` calls,
 * twice unless said, its unit copying its part first, each row through the view
 * the engine made of it: `viewed`), so the second call starts from what the
 * first left. The values are of very different sizes, so any other order of the additions gives other bits,
 * and more tiles than columns leave some tiles empty.
 */
export const TOY_FOLD = defineProgram({
  id: 'toy-fold',
  wasm: false,
  shape: (params, lengths) => ({ rows: lengths.values / params.columns, columns: params.columns, rowUnit: params.rowUnit, units: Math.ceil(lengths.values / params.columns / params.rowUnit), tiles: params.tiles, slices: params.slices ?? 0, sums: params.sums ?? 2 }),
  buffers: S => ({
    values: { type: 'f64', length: S.rows * S.columns, role: 'input' },
    owned: { type: 'f64', length: S.units * S.rowUnit * S.columns, role: 'state', owned: { by: S.units, row: S.rowUnit * S.columns, viewed: S.rowUnit } },
    part: { type: 'f64', length: S.rowUnit * S.columns, role: 'scratch' },
    total: { type: 'f64', length: S.columns, role: 'state' },
    out: { type: 'f64', length: S.columns, role: 'output' },
  }),
  phases: {
    make: {
      owns: ['owned'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('owned', u * S.rowUnit * S.columns, (u + 1) * S.rowUnit * S.columns),
      run(c, u) {
        const { S, v } = c;
        const end = Math.min(S.rows, (u + 1) * S.rowUnit) * S.columns;
        for (let i = u * S.rowUnit * S.columns; i < end; i++) v.owned[i - c.from.owned] = v.values[i] * (i % 3 === 0 ? 1e16 : 1);
      },
    },
    slice: {
      owns: ['owned'],
      units: S => S.units,
      folds: 'total',
      tiles: S => S.tiles,
      tile: (S, a, t, P, into) => {
        const low = sliceLow(S, a[0]);
        const high = sliceLow(S, a[0] + 1);
        const per = Math.ceil((high - low) / S.tiles);
        into.tile(Math.min(high, low + t * per), Math.min(high, low + (t + 1) * per));
      },
      scratch: [],
      sends: (S, b) => 2 * b.total,
      run(c, u, a, t) {
        const { S, v } = c;
        const low = sliceLow(S, a[0]);
        const high = sliceLow(S, a[0] + 1);
        const per = Math.ceil((high - low) / S.tiles);
        const end = Math.min(S.rows, (u + 1) * S.rowUnit);
        for (let column = Math.min(high, low + t * per); column < Math.min(high, low + (t + 1) * per); column++) {
          for (let row = u * S.rowUnit; row < end; row++) v.total[column] += v.owned[row * S.columns + column - c.from.owned];
        }
      },
    },
    sum: {
      owns: ['owned'],
      units: S => S.units,
      folds: 'total',
      tiles: S => S.tiles,
      tile: (S, a, t, P, into) => {
        const per = Math.ceil(S.columns / S.tiles);
        into.tile(Math.min(S.columns, t * per), Math.min(S.columns, (t + 1) * per));
      },
      scratch: ['part'],
      sends: (S, b) => 2 * b.total,
      run(c, u, a, t) {
        const { S, v } = c;
        const per = Math.ceil(S.columns / S.tiles);
        const rows = Math.min(S.rows - u * S.rowUnit, S.rowUnit);
        for (let row = 0; row < S.rowUnit; row++) v.part.set(c.parts.owned[u * S.rowUnit + row], row * S.columns);
        for (let column = t * per; column < Math.min(S.columns, (t + 1) * per); column++) {
          for (let row = 0; row < rows; row++) v.total[column] += v.part[row * S.columns + column];
        }
      },
    },
    emit: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.out,
      writes: (S, a, u, P, into) => into.write('out', 0, S.columns),
      run(c) {
        c.v.out.set(c.v.total);
      },
    },
  },
  *plan(S) {
    yield ['make'];
    for (let slice = 0; slice < S.slices; slice++) yield ['slice', slice];
    for (let sum = 0; sum < S.sums; sum++) yield ['sum'];
    yield ['emit'];
    return { summary: {} };
  },
  work: S => [{ phase: 'make', count: S.rows * S.columns, calls: 1 }, { phase: 'slice', count: S.rows * S.columns * Math.min(1, S.slices), calls: S.slices }, { phase: 'sum', count: S.sums * S.rows * S.columns, calls: S.sums }],
  examples: [
    {
      name: 'rows of very different sizes, more tiles than columns',
      params: { columns: 5, rowUnit: 3, tiles: 8 },
      inputs: rng => ({ values: Float64Array.from({ length: 5 * 23 }, () => (rng.unit() - 0.5) * 7) }),
    },
    {
      name: 'one row unit, one tile',
      params: { columns: 3, rowUnit: 16, tiles: 1 },
      inputs: rng => ({ values: Float64Array.from({ length: 3 * 9 }, () => rng.unit()) }),
    },
    {
      name: 'slices of the columns folded call after call, some holding no column, then every column twice',
      params: { columns: 11, rowUnit: 3, tiles: 4, slices: 5 },
      inputs: rng => ({ values: Float64Array.from({ length: 11 * 23 }, () => (rng.unit() - 0.5) * 7 * (rng.unit() < 0.3 ? 1e15 : 1)) }),
    },
  ],
});

/** The first column of slice `slice` of `toy-fold`: it folds the columns up to the next slice's first. */
function sliceLow(S, slice) {
  return Math.min(S.columns, slice * Math.ceil(S.columns / Math.max(1, S.slices)));
}

/**
 * A plan that keeps a call's answer past its next call, which a call's
 * answer is not (its executor writes the next answer where it was): wrong in
 * every executor, and the comparison must show it.
 */
export const TOY_KEEPS_ANSWER = defineProgram({
  id: 'toy-keeps-answer',
  wasm: false,
  shape: (params, lengths) => ({ n: lengths.seed }),
  buffers: S => ({
    seed: { type: 'f64', length: S.n, role: 'input' },
    out: { type: 'f64', length: 1, role: 'output' },
  }),
  phases: {
    count: {
      units: S => S.n,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      run(c, u) {
        c.part[0] = c.v.seed[u] * (c.a[0] + 1);
      },
    },
    emit: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.out,
      writes: (S, a, u, P, into) => into.write('out', 0, 1),
      run(c) {
        c.v.out[0] = c.a[0];
      },
    },
  },
  *plan() {
    const first = yield ['count', 0];
    yield ['count', 1];
    // Wrong: the answer of the first call, read after the second.
    yield ['emit', first[0]];
    return { summary: {} };
  },
  work: S => [{ phase: 'count', count: 2 * S.n, calls: 2 }],
  examples: [{ name: 'five', params: {}, inputs: () => ({ seed: Float64Array.of(1, 2, 3, 4, 5) }) }],
});

/** Blocks of `values` cut every `slot` values, as a block source of a stream of one value part. */
export function valueBlocks(values, slot) {
  const blocks = [];
  for (let from = 0; from < values.length; from += slot) {
    const val = Float32Array.from(values.slice(from, from + slot));
    blocks.push({ head: Int32Array.of(from, from + val.length, val.length, 0), val });
  }
  return { stream: true, integers: { blocks: blocks.length, slot }, plan: {}, block: j => blocks[j] };
}

/**
 * A stream whose blocks are doubled in place before they are read: `double`
 * overwrites `val` (unit u its entry u), and `read` sums each block after
 * it. `double`, `parts` and `read` replace or add to the overwriting phase,
 * the stream's parts and the reading phase, for a test of what such a phase
 * may be.
 *
 * @param {Object} [double]
 * @param {Object} [parts]
 * @param {Object} [read]
 */
export function toyDoubling(double = {}, parts = {}, read = {}) {
  return defineProgram({
    id: 'toy-doubling',
    wasm: false,
    streams: { X: { traversals: () => 1 } },
    shape: (params, lengths, { X }) => ({ blocks: X.blocks, slot: X.slot }),
    buffers: S => ({
      head: { type: 'i32', length: 4, role: 'stream', stream: 'X' },
      val: { type: 'f32', length: S.slot, role: 'stream', stream: 'X' },
      sums: { type: 'f64', length: S.blocks, role: 'output' },
      ...parts,
    }),
    phases: {
      read: {
        stream: 'X',
        units: () => 1,
        scratch: [],
        sends: () => Float64Array.BYTES_PER_ELEMENT,
        partial: 1,
        writes: (S, a, u, P, into) => into.write('sums', a[0], a[0] + 1),
        run(c, u, a) {
          for (let i = 0; i < c.v.head[2]; i++) c.v.sums[a[0]] += c.v.val[i];
          c.part[0] = c.v.head[2];
        },
        ...read,
      },
      double: {
        stream: 'X',
        overwrites: ['val'],
        units: S => S.slot,
        scratch: [],
        sends: () => 0,
        writes: (S, a, u, P, into) => into.write('val', u, u + 1),
        run(c, u) {
          if (u < c.v.head[2]) c.v.val[u] *= 2;
        },
        ...double,
      },
    },
    *plan(S) {
      for (let b = 0; b < S.blocks; b++) {
        yield ['double', b];
        yield ['read', b];
      }
      return { summary: {} };
    },
    work: S => [{ phase: 'double', count: S.blocks, calls: S.blocks }, { phase: 'read', count: S.blocks, calls: S.blocks }],
  });
}

export const TOY_DOUBLING = toyDoubling();

/** Each block's values summed into the partial of the call that reads it: a float, which a stream call may not hand back. */
export const TOY_FLOAT_COUNTER = defineProgram({
  id: 'toy-float-counter',
  wasm: false,
  streams: { X: { traversals: () => 1 } },
  shape: (params, lengths, { X }) => ({ blocks: X.blocks, slot: X.slot }),
  buffers: S => ({
    head: { type: 'i32', length: 4, role: 'stream', stream: 'X' },
    val: { type: 'f32', length: S.slot, role: 'stream', stream: 'X' },
    out: { type: 'f64', length: 1, role: 'output' },
  }),
  phases: {
    read: {
      stream: 'X',
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: 1,
      writes: () => {},
      run(c) {
        for (let i = 0; i < c.v.head[2]; i++) c.part[0] += c.v.val[i];
      },
    },
  },
  *plan(S) {
    for (let b = 0; b < S.blocks; b++) yield ['read', b];
    return { summary: {} };
  },
  work: () => [],
});

/**
 * A stream read in three traversals, its first skipping block 1: each call
 * writes the traversal its block's head says and the block's sum, at the
 * block's number. Read once where the run's slots hold a traversal, its
 * later traversals name the blocks the first left in their slots (block 1
 * placed when first named), and say their own traversal all the same.
 */
export const TOY_TRAVERSALS = defineProgram({
  id: 'toy-traversals',
  wasm: false,
  streams: { X: { traversals: () => 3 } },
  shape: (params, lengths, { X }) => ({ blocks: X.blocks, slot: X.slot }),
  buffers: S => ({
    head: { type: 'i32', length: 4, role: 'stream', stream: 'X' },
    val: { type: 'f32', length: S.slot, role: 'stream', stream: 'X' },
    seen: { type: 'f64', length: 2 * 3 * S.blocks, role: 'output' },
  }),
  phases: {
    read: {
      stream: 'X',
      units: () => 1,
      scratch: [],
      sends: () => 2 * Float64Array.BYTES_PER_ELEMENT,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('seen', 2 * a[0], 2 * a[0] + 2),
      run(c, u, a) {
        let sum = 0;
        for (let i = 0; i < c.v.head[2]; i++) sum += c.v.val[i];
        c.v.seen[2 * a[0]] = c.v.head[3];
        c.v.seen[2 * a[0] + 1] = sum;
        c.part[0] = c.v.head[2];
      },
    },
  },
  *plan(S) {
    for (let t = 0; t < 3; t++) {
      for (let j = 0; j < S.blocks; j++) if (t > 0 || j !== 1) yield ['read', t * S.blocks + j];
    }
    return { summary: {} };
  },
  work: S => [{ phase: 'read', count: 3 * S.blocks, calls: 3 * S.blocks }],
});

/** Units of `TOY_KEPT`: unit `u` holds every `KEPT_UNITS`-th value of a block, from its `u`-th. */
const KEPT_UNITS = 3;

/** Traversals of `TOY_KEPT`. */
const KEPT_ROUNDS = 4;

/**
 * A stream read in four rounds, whose units keep their values of it in the
 * first (`../../assets/js/numerics/program.js` `keptOf`), as the bytes of
 * each, and read those they kept in the later ones: each unit's total is
 * halved a round and its values of every block added in the blocks' order, so
 * a block left out, named twice or read from another's room gives other
 * bytes. How many blocks it kept is no part of its answer.
 */
const KEPT_DECLARED = {
  id: 'toy-kept',
  wasm: false,
  streams: { X: { traversals: () => KEPT_ROUNDS, keeps: S => ({ least: 4 * S.slot * S.blocks, most: 4 * S.slot * S.blocks, expected: 4 * S.slot * S.blocks }) } },
  shape: (params, lengths, { X }) => ({ blocks: X.blocks, slot: X.slot, keep: X.keep, room: Math.max(1, Math.floor(X.keep / KEPT_UNITS)) }),
  buffers: S => ({
    head: { type: 'i32', length: 4, role: 'stream', stream: 'X' },
    val: { type: 'f32', length: S.slot, role: 'stream', stream: 'X' },
    room: { type: 'u8', length: KEPT_UNITS * S.room, role: 'state', owned: { by: KEPT_UNITS, row: S.room }, keeps: 'X' },
    roomAt: { type: 'f64', length: KEPT_UNITS * S.blocks, role: 'state', owned: { by: KEPT_UNITS, row: S.blocks } },
    total: { type: 'f64', length: KEPT_UNITS, role: 'state', owned: { by: KEPT_UNITS, row: 1 } },
    out: { type: 'f64', length: KEPT_UNITS, role: 'output' },
  }),
  phases: {
    // Each unit's values of a block added from the stream; at a round's first block (`a[1]` 1) its total halved before.
    read: {
      stream: 'X',
      owns: ['total'],
      units: () => KEPT_UNITS,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('total', u, u + 1),
      run(c, u, a) {
        const { head, val, total } = c.v;
        const at = u - c.from.total;
        if (a[1] === 1) total[at] /= 2;
        for (let i = u; i < head[2]; i += KEPT_UNITS) total[at] += val[i];
      },
    },
    // Each unit's values of a block kept: how many, then the bytes of each. Answers the units that found no room.
    keep: {
      stream: 'X',
      owns: ['room', 'roomAt'],
      units: () => KEPT_UNITS,
      scratch: [],
      sends: () => 0,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('roomAt', u * S.blocks + a[0], u * S.blocks + a[0] + 1),
      run(c, u, a) {
        const { head, val, room, roomAt } = c.v;
        const values = [];
        for (let i = u; i < head[2]; i += KEPT_UNITS) values.push(val[i]);
        const from = c.keep(1 + 4 * values.length);
        if (from < 0) {
          c.part[0] = 1;
          return;
        }
        room[from] = values.length;
        room.set(new Uint8Array(Float32Array.from(values).buffer), from + 1);
        roomAt[u * c.S.blocks + a[0] - c.from.roomAt] = from;
      },
    },
    // Each unit's values of the first `a[0]` blocks added from what it kept, its total halved before.
    keptValues: {
      owns: ['total', 'room', 'roomAt'],
      units: () => KEPT_UNITS,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('total', u, u + 1),
      run(c, u, a) {
        const { room, roomAt, total } = c.v;
        const at = u - c.from.total;
        total[at] /= 2;
        for (let j = 0; j < a[0]; j++) {
          const from = roomAt[u * c.S.blocks + j - c.from.roomAt];
          for (const value of new Float32Array(room.slice(from + 1, from + 1 + 4 * room[from]).buffer)) total[at] += value;
        }
      },
    },
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        c.v.out.set(c.v.total);
      },
    },
  },
  *plan(S) {
    const B = S.blocks;
    let kept = 0;
    let full = S.keep === 0;
    for (let j = 0; j < B; j++) {
      yield ['read', j, j === 0 ? 1 : 0];
      if (full) continue;
      full = (yield ['keep', j])[0] > 0;
      if (full) yield ['kept', 'X', kept];
      else kept++;
    }
    if (!full) yield ['kept', 'X', kept];
    for (let r = 1; r < KEPT_ROUNDS; r++) {
      if (kept > 0) yield ['keptValues', kept];
      for (let j = kept; j < B; j++) yield ['read', r * B + j, j === 0 ? 1 : 0];
    }
    yield ['gather', 'total'];
    yield ['place'];
    return { summary: {} };
  },
  work: S => [
    { phase: 'read', count: KEPT_ROUNDS * S.slot * S.blocks, calls: KEPT_ROUNDS * S.blocks },
    { phase: 'keep', count: S.slot * S.blocks, calls: S.blocks },
    { phase: 'keptValues', count: (KEPT_ROUNDS - 1) * S.slot * S.blocks, calls: KEPT_ROUNDS - 1 },
    { exchange: 'gather', buffer: 'total', count: 1 },
  ],
};

export const TOY_KEPT = defineProgram(KEPT_DECLARED);

/** `TOY_KEPT` with `change(what it declares)` in the place of its parts, for a test of what such a program may be. */
export const toyKept = change => defineProgram({ ...KEPT_DECLARED, ...change(KEPT_DECLARED) });

/** Elements of `x` a unit of `toy-rows-in` sums a column range of: a few units a call on a small example. */
const ROWS_IN_COLUMNS = 3;

/**
 * An output stream: row `r` of `D` (`rows` rows of `x`'s length) made from
 * `x` alone, one unit a row of a block, its sum kept in state as a float
 * (never merged across blocks: summed in row order by a call that writes
 * no block), and the elements it made counted as an integer partial.
 */
export const TOY_ROWS_OUT = defineProgram({
  id: 'toy-rows-out',
  wasm: false,
  streams: { D: { output: { rows: params => params.rows, row: (params, lengths) => lengths.x, type: 'f32' } } },
  shape: (params, lengths, { D }) => ({ n: lengths.x, rows: D.rows, blocks: D.blocks, blockRows: D.blockRows }),
  buffers: S => ({
    x: { type: 'f32', length: S.n, role: 'input' },
    head: { type: 'i32', length: 4, role: 'stream', stream: 'D' },
    values: { type: 'f32', length: S.blockRows * S.n, role: 'stream', stream: 'D' },
    rowSum: { type: 'f64', length: S.rows, role: 'state' },
    total: { type: 'f64', length: 1, role: 'output' },
  }),
  phases: {
    rows: {
      stream: 'D',
      units: S => S.blockRows,
      scratch: [],
      sends: (S, bytes) => bytes.values + S.blockRows * Float64Array.BYTES_PER_ELEMENT,
      partial: 1,
      writes(S, a, u, P, into) {
        const r = (a[0] * S.blockRows) + u;
        if (r >= S.rows) return;
        into.write('values', u * S.n, (u + 1) * S.n);
        into.write('rowSum', r, r + 1);
      },
      run(c, u, a) {
        const { S } = c;
        const r = (a[0] * S.blockRows) + u;
        if (r >= S.rows) return;
        const { x, values, rowSum } = c.v;
        let sum = 0;
        for (let j = 0; j < S.n; j++) {
          const value = Math.fround((x[j] * (r + 1)) + ((r * 31 + j) % 7));
          values[(u * S.n) + j] = value;
          sum += value;
        }
        rowSum[r] = sum;
        c.part[0] = S.n;
      },
    },
    total: {
      units: () => 1,
      scratch: [],
      sends: () => Float64Array.BYTES_PER_ELEMENT,
      writes: (S, a, u, P, into) => into.write('total', 0, 1),
      run(c) {
        let sum = 0;
        for (let r = 0; r < c.S.rows; r++) sum += c.v.rowSum[r];
        c.v.total[0] = sum;
      },
    },
  },
  *plan(S) {
    let elements = 0;
    for (let b = 0; b < S.blocks; b++) elements += (yield ['rows', b])[0];
    yield ['total'];
    return { summary: { elements } };
  },
  work: S => [{ phase: 'rows', count: S.rows * S.n, calls: S.blocks }, { phase: 'total', count: S.rows, calls: 1 }],
  rates: { shared: { rows: 2, total: 1 }, handed: { rows: 2, total: 1 } },
  examples: [
    { name: 'seven rows of five', params: { rows: 7 }, inputs: rng => ({ x: Float32Array.from({ length: 5 }, () => rng.unit() * 4 - 2), D: outputRows(TOY_ROWS_OUT, 'D', { rows: 7 }, { x: 5 }, 3) }) },
    { name: 'no row', params: { rows: 0 }, inputs: rng => ({ x: Float32Array.from({ length: 4 }, () => rng.unit()), D: outputRows(TOY_ROWS_OUT, 'D', { rows: 0 }, { x: 4 }, 2) }) },
  ],
});

/**
 * A stream of rows read `traversals` times (an output stream of
 * `toy-rows-out`, read in place or filled): each column's weighted sum over
 * the rows, in row order, block after block, each traversal weighted by its
 * number; owned by column units, so a block's call is one sum a column.
 */
export const TOY_ROWS_IN = defineProgram({
  id: 'toy-rows-in',
  wasm: false,
  streams: { R: { traversals: (S, params) => params.traversals } },
  shape: (params, lengths, { R }) => ({ n: R.row, rows: R.rows, blocks: R.blocks, blockRows: R.blockRows, units: Math.ceil(R.row / ROWS_IN_COLUMNS) }),
  buffers: S => ({
    w: { type: 'f32', length: S.rows, role: 'input' },
    RHead: { type: 'i32', length: 4, role: 'stream', stream: 'R' },
    RRows: { type: 'f32', length: S.blockRows * S.n, role: 'stream', stream: 'R' },
    acc: { type: 'f64', length: S.n, role: 'state' },
    out: { type: 'f64', length: S.n, role: 'output' },
  }),
  phases: {
    add: {
      stream: 'R',
      reads: (S, a, u, P, into) => into.minors(u * ROWS_IN_COLUMNS, Math.min(S.n, (u + 1) * ROWS_IN_COLUMNS)),
      units: S => S.units,
      scratch: [],
      sends: (S, bytes) => bytes.acc,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('acc', u * ROWS_IN_COLUMNS, Math.min(S.n, (u + 1) * ROWS_IN_COLUMNS)),
      run(c, u, a) {
        const { S } = c;
        const { RHead, RRows, w, acc } = c.v;
        const weight = RHead[3] + 1;
        const end = Math.min(S.n, (u + 1) * ROWS_IN_COLUMNS);
        for (let r = RHead[0]; r < RHead[1]; r++) {
          for (let j = u * ROWS_IN_COLUMNS; j < end; j++) acc[j] += weight * w[r] * RRows[((r - RHead[0]) * c.row.RRows) + j - c.from.RRows];
        }
        c.part[0] = RHead[2];
      },
    },
    finish: {
      units: () => 1,
      scratch: [],
      sends: (S, bytes) => bytes.out,
      writes: (S, a, u, P, into) => into.write('out', 0, S.n),
      run(c) {
        for (let j = 0; j < c.S.n; j++) c.v.out[j] = c.v.acc[j];
      },
    },
  },
  *plan(S, params) {
    let rows = 0;
    for (let t = 0; t < params.traversals; t++) {
      for (let j = 0; j < S.blocks; j++) rows += (yield ['add', (t * S.blocks) + j])[0];
    }
    yield ['finish'];
    return { summary: { rows } };
  },
  work: (S, params) => [{ phase: 'add', count: params.traversals * S.rows * S.n, calls: params.traversals * S.blocks }, { phase: 'finish', count: S.n, calls: 1 }],
  rates: { shared: { add: 2, finish: 1 }, handed: { add: 2, finish: 1 } },
  examples: [
    {
      name: 'seven rows of five, three traversals',
      params: { traversals: 3 },
      inputs: rng => {
        const values = Float32Array.from({ length: 35 }, () => rng.unit() * 2 - 1);
        return { w: Float32Array.from({ length: 7 }, () => rng.unit()), R: rowsInput(values, { rows: 7, row: 5, blockRows: 2 }, { head: 'RHead', rows: 'RRows' }) };
      },
    },
  ],
});

/** The cut of `toy-rows-out`'s `rows` rows of `row` elements, `blockRows` a block: the cut of any matrix of rows a toy reads. */
export const toyRowsCut = ({ rows, row, blockRows }) => outputCutOf(TOY_ROWS_OUT, 'D', { rows }, { x: row }, { blockRows });

/**
 * Move the clock of this thread by `ms`, where it is virtual
 * (`node-gang-virtual-clock-worker.mjs`): a step of a unit that takes `ms`
 * at no cost of real time.
 */
function advanceClock(ms) {
  const advance = globalThis[Symbol.for('cellucid.test.advanceClock')];
  if (typeof advance !== 'function') throw new Error('This toy runs on a thread whose clock is virtual (node-gang-virtual-clock-worker.mjs).');
  advance(ms);
}

/**
 * `calls` calls of one phase, each of `perCall` counts, on a thread whose
 * clock moves only by its steps: the run's first call takes `runUs`
 * microseconds besides, every call `callUs`, every count `countUs` (a
 * phase's part a run, a part a call and a part a count). One unit a call.
 * Its rate is its clock's at a microsecond a count.
 */
export const TOY_CALLS = defineProgram({
  id: 'toy-calls',
  wasm: false,
  shape: params => ({ calls: params.calls, perCall: params.perCall, runUs: params.runUs, callUs: params.callUs, countUs: params.countUs }),
  buffers: () => ({ done: { type: 'f64', length: 1, role: 'output' } }),
  phases: {
    tick: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.done,
      writes: (S, a, u, P, into) => into.write('done', 0, 1),
      run(c, u, a) {
        advanceClock(((a[0] === 0 ? c.S.runUs : 0) + c.S.callUs + c.S.perCall * c.S.countUs) / 1000);
        c.v.done[0] = a[0] + 1;
      },
    },
  },
  *plan(S) {
    for (let call = 0; call < S.calls; call++) yield ['tick', call];
    return { summary: {} };
  },
  work: S => [{ phase: 'tick', count: S.calls * S.perCall, calls: S.calls }],
  rates: { shared: { tick: 1000 }, handed: { tick: 1000 } },
});

/**
 * Each unit runs `steps` steps of `stepMs` each and writes how many times
 * its worker went back to its messages between them (`lent`): a turn of
 * the worker's event loop (an immediate the step set) has run before the
 * next step only if the member yielded to it.
 */
export const TOY_LENDS = defineProgram({
  id: 'toy-lends',
  wasm: false,
  shape: params => ({ units: params.units, steps: params.steps, stepMs: params.stepMs }),
  buffers: S => ({
    lent: { type: 'f64', length: S.units, role: 'output' },
    // Between a unit's steps: how often its worker went back to its messages, and whether the last step's turn ran.
    lending: { type: 'f64', length: 2, role: 'scratch' },
  }),
  phases: {
    steps: {
      units: S => S.units,
      scratch: ['lending'],
      sends: (S, b) => b.lent,
      writes: (S, a, u, P, into) => into.write('lent', u, u + 1),
      run(c, u) {
        const { lending } = c.v;
        if (c.step === 0) lending.fill(0);
        if (lending[1] === 1) lending[0]++;
        if (c.step === c.S.steps) {
          c.v.lent[u] = lending[0];
          return undefined;
        }
        lending[1] = 0;
        setImmediate(() => { lending[1] = 1; });
        advanceClock(c.S.stepMs);
        return AGAIN;
      },
    },
  },
  *plan() {
    yield ['steps'];
    return { summary: {} };
  },
  work: S => [{ phase: 'steps', count: S.units * S.steps, calls: 1 }],
});

/**
 * Each value doubled, then the values summed, a value at a step of the
 * thread's virtual clock: `madeUs` microseconds to make a value (double it),
 * `sumUs` to add one. With `made`, a phase makes every value once (`make`)
 * and `sum` reads them made; without, `sum` makes each value it reads,
 * `make`'s work inside its calls (`by` in its work), as a reader of a stream
 * does where its values are not made once (PCA's log1p readers). One unit a
 * call, each phase called once a run; a call of `make` or `sum` takes
 * `fixedUs` besides (a phase's part a run and a call), and `place` no time.
 * Its rates are its clock's at 250 µs a value made and 500 a value summed.
 */
export const TOY_MADE = defineProgram({
  id: 'toy-made',
  wasm: false,
  shape: (params, lengths) => ({ n: lengths.data, made: params.made ? 1 : 0, madeUs: params.madeUs, sumUs: params.sumUs, fixedUs: params.fixedUs }),
  buffers: S => ({
    data: { type: 'f64', length: S.n, role: 'input' },
    values: { type: 'f64', length: S.n, role: 'state' },
    total: { type: 'f64', length: 1, role: 'output' },
  }),
  phases: {
    make: {
      units: S => S.made,
      scratch: [],
      sends: (S, b) => b.values,
      writes: (S, a, u, P, into) => into.write('values', 0, S.n),
      run(c) {
        advanceClock(c.S.fixedUs / 1000);
        for (let i = 0; i < c.S.n; i++) {
          c.v.values[i] = 2 * c.v.data[i];
          advanceClock(c.S.madeUs / 1000);
        }
      },
    },
    sum: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: 1,
      writes: () => {},
      run(c) {
        advanceClock(c.S.fixedUs / 1000);
        for (let i = 0; i < c.S.n; i++) {
          if (c.S.made === 0) advanceClock(c.S.madeUs / 1000);
          c.part[0] += c.S.made === 1 ? c.v.values[i] : 2 * c.v.data[i];
          advanceClock(c.S.sumUs / 1000);
        }
      },
    },
    place: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.total,
      writes: (S, a, u, P, into) => into.write('total', 0, 1),
      run(c, u, a) {
        c.v.total[0] = a[0];
      },
    },
  },
  *plan(S) {
    if (S.made === 1) yield ['make'];
    const [total] = yield ['sum'];
    yield ['place', total];
    return { summary: {} };
  },
  work: S => [
    { phase: 'sum', count: S.n, calls: 1 },
    S.made === 1 ? { phase: 'make', count: S.n, calls: 1 } : { phase: 'make', count: S.n, by: 'sum' },
    // Placing the total is a call of no count.
    { phase: 'place', count: 0, calls: 1 },
  ],
  rates: { shared: { make: 250_000, sum: 500_000, place: 1 }, handed: { make: 250_000, sum: 500_000, place: 1 } },
});

/**
 * Each unit marks its element of `marks`; unit 0 first waits, a step of
 * `stepMs` at a time, until every other unit's mark is in its arena. On
 * handed-over buffers with one unit a member, the marks reach member 0 with
 * its peers' parts, while it lends between steps, so member 0 collects the
 * call once every part has come. `marked` is the marks as member 0 has them.
 */
export const TOY_PEERS_FIRST = defineProgram({
  id: 'toy-peers-first',
  wasm: false,
  shape: params => ({ units: params.units, stepMs: params.stepMs }),
  buffers: S => ({
    marks: { type: 'f64', length: S.units, role: 'state' },
    marked: { type: 'f64', length: S.units, role: 'output' },
  }),
  phases: {
    mark: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.marks,
      writes: (S, a, u, P, into) => into.write('marks', u, u + 1),
      partial: 1,
      // Unit 0 a step of `stepMs` at a time, until its peers' marks are in.
      run(c, u) {
        if (u === 0 && !c.v.marks.every((mark, other) => other === 0 || mark === other + 1)) {
          advanceClock(c.S.stepMs);
          return AGAIN;
        }
        c.v.marks[u] = u + 1;
        c.part[0] = 1;
        return undefined;
      },
    },
    emit: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.marked,
      writes: (S, a, u, P, into) => into.write('marked', 0, S.units),
      run(c) {
        c.v.marked.set(c.v.marks);
      },
    },
  },
  *plan() {
    const [parts] = yield ['mark'];
    yield ['emit'];
    return { summary: { parts } };
  },
  work: S => [{ phase: 'mark', count: S.units, calls: 1 }],
});

/**
 * Whether the thread running `toy-fold-lends`'s unit 0 went back to its
 * messages since that unit's last tile: set by an immediate the unit
 * leaves, which runs only on a turn of the thread's event loop. Kept in
 * the module, the thread's own, because it is what the toy observes of the
 * thread, not of the run.
 */
let foldTurned = false;

/**
 * A fold whose unit 0 takes a step of `stepMs` over each tile and adds to
 * the next tile 1 where its worker went back to its messages in between
 * (`turned`); the other units add nothing. On handed-over buffers unit 0
 * runs on member 0, which takes no tile from a peer (it starts each from
 * its arena), so only the member's lending after a tile turns its thread:
 * `turned` is 1 in every tile after the first where a member lends after a
 * tile that outlasts the lending interval.
 */
export const TOY_FOLD_LENDS = defineProgram({
  id: 'toy-fold-lends',
  wasm: false,
  shape: params => ({ units: params.units, tiles: params.tiles, stepMs: params.stepMs }),
  buffers: S => ({
    total: { type: 'f64', length: S.tiles, role: 'state' },
    turned: { type: 'f64', length: S.tiles, role: 'output' },
  }),
  phases: {
    lend: {
      units: S => S.units,
      folds: 'total',
      tiles: S => S.tiles,
      tile: (S, a, t, P, into) => into.tile(t, t + 1),
      scratch: [],
      sends: (S, b) => 2 * b.total,
      run(c, u, a, t) {
        if (u !== 0) return;
        if (t > 0 && foldTurned) c.v.total[t] += 1;
        foldTurned = false;
        setImmediate(() => { foldTurned = true; });
        advanceClock(c.S.stepMs);
      },
    },
    emit: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.turned,
      writes: (S, a, u, P, into) => into.write('turned', 0, S.tiles),
      run(c) {
        c.v.turned.set(c.v.total);
      },
    },
  },
  *plan() {
    yield ['lend'];
    yield ['emit'];
    return { summary: {} };
  },
  work: S => [{ phase: 'lend', count: S.units * S.tiles, calls: 1 }],
});

/**
 * One wide call, then `narrow` calls: unit `u` writes its `width` elements
 * of `s` from its row of `seed`, then the first of them again and again;
 * `out` is their sum and that of `cells`.
 */
export const TOY_WIDTHS = defineProgram({
  id: 'toy-widths',
  wasm: false,
  shape: (params, lengths) => ({ units: params.units, width: lengths.seed / params.units, cells: lengths.cells, narrow: params.narrow }),
  buffers: S => ({
    seed: { type: 'f64', length: S.units * S.width, role: 'input', row: S.width },
    cells: { type: 'f64', length: S.cells, role: 'input', row: 1 },
    s: { type: 'f64', length: S.units * S.width, role: 'state' },
    out: { type: 'f64', length: 1, role: 'output' },
  }),
  phases: {
    wide: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.s,
      writes: (S, a, u, P, into) => into.write('s', u * S.width, (u + 1) * S.width),
      run(c, u) {
        for (let i = u * c.S.width; i < (u + 1) * c.S.width; i++) c.v.s[i] = c.v.seed[i];
      },
    },
    narrow: {
      units: S => S.units,
      scratch: [],
      sends: S => Float64Array.BYTES_PER_ELEMENT * S.units,
      writes: (S, a, u, P, into) => into.write('s', u * S.width, u * S.width + 1),
      run(c, u, a) {
        c.v.s[u * c.S.width] += a[0];
      },
    },
    sum: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.out,
      writes: (S, a, u, P, into) => into.write('out', 0, 1),
      run(c) {
        let total = 0;
        for (const value of c.v.s) total += value;
        for (const value of c.v.cells) total += value;
        c.v.out[0] = total;
      },
    },
  },
  *plan(S) {
    yield ['wide'];
    for (let round = 0; round < S.narrow; round++) yield ['narrow', round];
    yield ['sum'];
    return { summary: {} };
  },
  work: S => [{ phase: 'wide', count: S.units * S.width, calls: 1 }, { phase: 'narrow', count: S.units * S.narrow, calls: S.narrow }],
  // A unit's row and its writes are 1.6 MB, and the cells' values 1.1 MB: longer than one piece the page passes on.
  examples: [{
    name: 'three units of 200,000, 140,000 cells, twelve narrow calls',
    params: { units: 3, narrow: 12 },
    inputs: rng => ({ seed: Float64Array.from({ length: 3 * 200_000 }, () => rng.below(1000)), cells: Float64Array.from({ length: 140_000 }, () => rng.below(1000)) }),
  }],
});

/**
 * `calls` calls in a row, each writing all of `s` and all of `out` from the
 * second of its two units (the first writes nothing): `s` from `seed` and
 * from what the call before left in it.
 */
export const TOY_TWO_CALLS = defineProgram({
  id: 'toy-two-calls',
  wasm: false,
  shape: (params, lengths) => ({ n: lengths.seed, calls: params.calls }),
  buffers: S => ({
    seed: { type: 'f64', length: S.n, role: 'input' },
    s: { type: 'f64', length: S.n, role: 'state' },
    out: { type: 'f64', length: S.n, role: 'output' },
  }),
  phases: {
    write: {
      units: () => 2,
      scratch: [],
      sends: (S, b) => b.s + b.out,
      writes: (S, a, u, P, into) => {
        if (u !== 1) return;
        into.write('s', 0, S.n);
        into.write('out', 0, S.n);
      },
      run(c, u, a) {
        const call = a[0];
        if (u === 0) return;
        for (let i = 0; i < c.S.n; i++) {
          c.v.s[i] = (call === 0 ? c.v.seed[i] : c.v.s[i]) * 0.5 + call;
          c.v.out[i] = c.v.s[i] + 1;
        }
      },
    },
  },
  *plan(S) {
    for (let call = 0; call < S.calls; call++) yield ['write', call];
    return { summary: {} };
  },
  work: S => [{ phase: 'write', count: S.n * S.calls, calls: S.calls }],
  // Each call's writes are 1.6 MB of state and as much of output: more than one piece the page passes on.
  examples: [{ name: 'three calls of 200,000 elements', params: { calls: 3 }, inputs: rng => ({ seed: Float64Array.from({ length: 200_000 }, () => rng.below(1000)) }) }],
});

/**
 * Many units a call, each writing one element of each of `width` groups of
 * `s` (unit `u` element `u` of each group): a member's units of a call write
 * `width` ranges apart, more than the list it gathers them in holds when
 * `width` is wide, so it sends what it gathered on before its call is
 * through. Its units and its declarations make nothing, so what a member
 * allocates for each unit is the engine's own (`numerics-held-memory-contract`).
 */
export const TOY_UNITS = defineProgram({
  id: 'toy-units',
  wasm: false,
  shape: params => ({ units: params.units, width: params.width, calls: params.calls }),
  buffers: S => ({
    s: { type: 'f64', length: S.units * S.width, role: 'state' },
    out: { type: 'f64', length: S.units * S.width, role: 'output' },
  }),
  phases: {
    tick: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.s,
      writes: (S, a, u, P, into) => {
        for (let group = 0; group < S.width; group++) into.write('s', group * S.units + u, group * S.units + u + 1);
      },
      run(c, u, a) {
        const { units, width } = c.S;
        for (let group = 0; group < width; group++) c.v.s[group * units + u] = c.v.s[group * units + u] * 0.5 + a[0] + u;
      },
    },
    // The state as the output, copied whole by the platform: a loop of its own would allocate for each element in
    // an engine that boxes the numbers of code it has not optimized yet, and be counted as the engine's per unit.
    copy: {
      units: () => 1,
      scratch: [],
      writes: (S, a, u, P, into) => into.write('out', 0, S.units * S.width),
      sends: (S, b) => b.out,
      run(c) {
        c.v.out.set(c.v.s);
      },
    },
  },
  *plan(S) {
    for (let call = 0; call < S.calls; call++) yield ['tick', call];
    yield ['copy'];
    return { summary: {} };
  },
  work: S => [{ phase: 'tick', count: S.units * S.width * S.calls, calls: S.calls }, { phase: 'copy', count: S.units * S.width, calls: 1 }],
  examples: [{ name: 'calls whose units each write one element of 24 groups: a member gathers more ranges than its list holds', params: { units: 40, width: 24, calls: 3 }, inputs: () => ({}) }],
});

/** The toys a gang's workers can run. */
/**
 * Two units that write all of a state between them, in a phase that says it sends a word less: what a gang holds of
 * the pieces under way is counted from what a phase says, so every executor that sees the bytes refuses it.
 */
export const TOY_SHORT_SENDS = defineProgram({
  id: 'toy-short-sends',
  wasm: false,
  shape: () => ({ n: 64 }),
  buffers: S => ({ s: { type: 'f64', length: S.n, role: 'state' }, out: { type: 'f64', length: 1, role: 'output' } }),
  phases: {
    fill: {
      units: () => 2,
      scratch: [],
      writes: (S, a, u, P, into) => into.write('s', (u * S.n) / 2, ((u + 1) * S.n) / 2),
      sends: (S, b) => b.s - Float64Array.BYTES_PER_ELEMENT,
      run(c, u) {
        for (let i = (u * c.S.n) / 2; i < ((u + 1) * c.S.n) / 2; i++) c.v.s[i] = i;
      },
    },
    sum: {
      units: () => 1,
      scratch: [],
      writes: (S, a, u, P, into) => into.write('out', 0, 1),
      sends: (S, b) => b.out,
      run(c) {
        let total = 0;
        for (let i = 0; i < c.S.n; i++) total += c.v.s[i];
        c.v.out[0] = total;
      },
    },
  },
  *plan() {
    yield ['fill'];
    yield ['sum'];
    return { summary: {} };
  },
  work: () => [],
  examples: [{ name: 'one call over all of the state', params: {}, inputs: () => ({}) }],
});

/** Ranges of rows the toy graph is counted and filled by, a unit each. */
const GRAPH_RANGES = 16;

/** The first row of range `u` of the toy graph's `GRAPH_RANGES` over `n` rows. */
const graphFirst = (n, u) => Math.floor((u * n) / GRAPH_RANGES);

/** Row `i`'s entries in the toy graph: 0 to `degree` of them, some rows none. */
const toyDegree = (i, degree) => (i * 7 + 3) % (degree + 1);

/**
 * A graph written by rows: each range's entries counted, then each range's
 * rows filled from where the counts before it end, then its values weighed
 * where they lie, by what the fill wrote; its entries held by rows (`held`),
 * so that on handed-over buffers a member holds only the entries its own
 * units write, unless it hands them out. Its entries past the graph's are 0.
 */
export const TOY_GRAPH = defineProgram({
  id: 'toy-graph',
  wasm: false,
  shape: params => ({ n: params.n, degree: params.degree, entriesMost: params.n * params.degree + params.spare }),
  buffers: S => ({
    indptr: { type: 'i32', length: S.n + 1, role: 'output' },
    indices: { type: 'i32', length: S.entriesMost, role: 'output', held: { entries: 'indptr' } },
    data: { type: 'f32', length: S.entriesMost, role: 'output', held: { entries: 'indptr' } },
  }),
  phases: {
    count: {
      units: () => GRAPH_RANGES,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      merged: GRAPH_RANGES,
      run(c, u) {
        let entries = 0;
        for (let i = graphFirst(c.S.n, u), to = graphFirst(c.S.n, u + 1); i < to; i++) entries += toyDegree(i, c.S.degree);
        c.part[0] = entries;
      },
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) out[u] = parts[u];
      },
    },
    fill: {
      units: () => GRAPH_RANGES,
      rows: (S, u) => [graphFirst(S.n, u), graphFirst(S.n, u + 1)],
      scratch: [],
      sends: (S, b) => b.indptr + b.indices + b.data,
      writes: (S, a, u, P, into) => {
        if (u === 0) into.write('indptr', 0, 1);
        into.write('indptr', graphFirst(S.n, u) + 1, graphFirst(S.n, u + 1) + 1);
        into.write('indices', a[u], a[u + 1]);
        into.write('data', a[u], a[u + 1]);
      },
      run(c, u, a) {
        const { indptr, indices, data } = c.v;
        const { n, degree } = c.S;
        if (u === 0) indptr[0] = 0;
        let at = a[u];
        for (let i = graphFirst(n, u), to = graphFirst(n, u + 1); i < to; i++) {
          for (let k = 0, row = toyDegree(i, degree); k < row; k++) {
            const j = (i * 31 + k * 17 + 1) % n;
            indices[at - c.from.indices] = j;
            data[at - c.from.data] = Math.fround(1 / (1 + ((i + j + k) % 13)));
            at++;
          }
          indptr[i + 1] = at;
        }
      },
    },
    weigh: {
      units: () => GRAPH_RANGES,
      rows: (S, u) => [graphFirst(S.n, u), graphFirst(S.n, u + 1)],
      scratch: [],
      sends: (S, b) => b.data,
      writes: (S, a, u, P, into) => into.write('data', a[u], a[u + 1]),
      run(c, u, a) {
        const { indices, data } = c.v;
        for (let e = a[u]; e < a[u + 1]; e++) data[e - c.from.data] *= 1 + (indices[e - c.from.indices] % 3);
      },
    },
  },
  *plan() {
    const counts = yield ['count'];
    const bounds = [0];
    for (let u = 0; u < GRAPH_RANGES; u++) bounds.push(bounds[u] + counts[u]);
    yield ['fill', ...bounds];
    yield ['weigh', ...bounds];
    return { summary: { entries: bounds[GRAPH_RANGES] } };
  },
  work: S => [{ phase: 'count', count: S.n, calls: 1 }, { phase: 'fill', count: S.entriesMost + S.n, calls: 1 }, { phase: 'weigh', count: S.entriesMost, calls: 1 }],
  examples: [
    { name: 'a graph of 500 rows with entries past it', params: { n: 500, degree: 6, spare: 11 }, inputs: () => ({}) },
    { name: 'fewer rows than ranges', params: { n: 5, degree: 3, spare: 0 }, inputs: () => ({}) },
  ],
});

/** Rows of the toy graph one unit of its reader reads: a cut apart from its writer's ranges. */
const SUM_ROWS = 37;

/** How a reader of the toy graph cuts its rows: its units, and the first row of each (a unit's rows end where the next one's start). */
const APART = { units: n => Math.ceil(n / SUM_ROWS), first: (n, u) => Math.min(n, u * SUM_ROWS) };
const AS_WRITTEN = { units: () => GRAPH_RANGES, first: graphFirst };

/**
 * A reader of the toy graph by rows, its units indexing the entries from
 * `baseOf(c)` (the first a worker holds, or 0).
 *
 * @param {string} id
 * @param {(c: Object) => number} baseOf
 * @param {{units: (n: number) => number, first: (n: number, u: number) => number}} [cut]
 */
const graphSum = (id, baseOf, cut = APART) => {
  const sumFirst = (S, u) => cut.first(S.n, u);
  const sumRows = (S, u) => [sumFirst(S, u), sumFirst(S, u + 1)];
  return defineProgram({
    id,
    wasm: false,
    shape: (params, lengths) => {
      const n = lengths.indptr - 1;
      return { n, entriesMost: lengths.indices, units: cut.units(n) };
    },
    buffers: S => ({
      indptr: { type: 'i32', length: S.n + 1, role: 'input' },
      indices: { type: 'i32', length: S.entriesMost, role: 'input', held: { entries: 'indptr' } },
      data: { type: 'f32', length: S.entriesMost, role: 'input', held: { entries: 'indptr' } },
      degree: { type: 'f64', length: S.n, role: 'state' },
      sums: { type: 'f64', length: S.n, role: 'output' },
    }),
    phases: {
      degree: {
        units: S => S.units,
        rows: sumRows,
        scratch: [],
        sends: (S, b) => b.degree,
        writes: (S, a, u, P, into) => into.write('degree', sumFirst(S, u), sumFirst(S, u + 1)),
        run(c, u) {
          const { indptr, data, degree } = c.v;
          const base = baseOf(c);
          for (let i = sumFirst(c.S, u), end = sumFirst(c.S, u + 1); i < end; i++) {
            let sum = 0;
            for (let e = indptr[i]; e < indptr[i + 1]; e++) sum += data[e - base] ?? 0;
            degree[i] = sum;
          }
        },
      },
      sum: {
        units: S => S.units,
        rows: sumRows,
        scratch: [],
        sends: (S, b) => b.sums,
        writes: (S, a, u, P, into) => into.write('sums', sumFirst(S, u), sumFirst(S, u + 1)),
        run(c, u) {
          const { indptr, indices, data, degree, sums } = c.v;
          for (let i = sumFirst(c.S, u), end = sumFirst(c.S, u + 1); i < end; i++) {
            let sum = 0;
            for (let e = indptr[i]; e < indptr[i + 1]; e++) sum += data[e - c.from.data] * degree[indices[e - c.from.indices]];
            sums[i] = sum;
          }
        },
      },
      total: {
        units: () => 1,
        scratch: [],
        sends: () => 0,
        writes: () => {},
        partial: 1,
        run(c) {
          let total = 0;
          for (let i = 0; i < c.S.n; i++) total += c.v.degree[i] * ((i % 3) + 1);
          c.part[0] = total;
        },
      },
    },
    *plan() {
      yield ['degree'];
      yield ['sum'];
      const total = yield ['total'];
      return { summary: { total: total[0] } };
    },
    work: S => [{ phase: 'degree', count: S.entriesMost + S.n, calls: 1 }, { phase: 'sum', count: S.entriesMost + S.n, calls: 1 }, { phase: 'total', count: S.n, calls: 1 }],
    examples: [
      { name: 'a graph of 500 rows with entries past it', params: {}, inputs: () => toyGraphOf(500, 6, 11) },
      { name: 'fewer rows than members', params: {}, inputs: () => toyGraphOf(2, 3, 0) },
      { name: 'no entry', params: {}, inputs: () => ({ indptr: new Int32Array(4), indices: new Int32Array(0), data: new Float32Array(0) }) },
    ],
  });
};

/**
 * A graph read by rows (`held` inputs): each row's weights summed, then
 * each row's weights times its neighbours' sums (read anywhere, from state
 * held whole), then a sum of the rows' weights in one unit that reads no
 * entry. Its units' cut is not the writer's (`toy-graph`), so a member's
 * rows of the two lie apart.
 */
export const TOY_GRAPH_SUM = graphSum('toy-graph-sum', c => c.from.data);

/**
 * `toy-graph-sum` whose rows' weights are read from entry 0, not from the
 * first of the rows a worker holds (`c.from`): right where the graph is
 * whole (one thread, shared memory, a gang of one), and other bytes
 * guarded and on handed-over buffers, which the comparison must show.
 */
export const TOY_GRAPH_SUM_WHOLE = graphSum('toy-graph-sum-whole', () => 0);

/** The same sums by the writer's own ranges of rows: each member reads the rows it wrote. */
export const TOY_GRAPH_SUM_AS_WRITTEN = graphSum('toy-graph-sum-as-written', c => c.from.data, AS_WRITTEN);

/**
 * The toy graph `toy-graph` writes, made in one go: `n` rows of up to
 * `degree` entries, and `spare` entries of 0 past them.
 *
 * @param {number} n
 * @param {number} degree
 * @param {number} spare
 */
export function toyGraphOf(n, degree, spare) {
  const indptr = new Int32Array(n + 1);
  const indices = new Int32Array(n * degree + spare);
  const data = new Float32Array(n * degree + spare);
  let at = 0;
  for (let i = 0; i < n; i++) {
    for (let k = 0, row = toyDegree(i, degree); k < row; k++) {
      const j = (i * 31 + k * 17 + 1) % n;
      indices[at] = j;
      data[at++] = Math.fround(1 / (1 + ((i + j + k) % 13))) * (1 + (j % 3));
    }
    indptr[i + 1] = at;
  }
  return { indptr, indices, data };
}

export const TOYS = Object.freeze([TOY_ROWS_OUT, TOY_ROWS_IN, TOY_UNITS, TOY_FOLD, TOY_KEEPS_ANSWER, TOY_ROUNDS, TOY_RANKS, TOY_CHUNKS, TOY_KERNELS, TOY_BARE, TOY_PASS, TOY_OWNED_LATE, TOY_FIRST, TOY_PAIR, TOY_PAIR_LATE, TOY_PAIR_MARKS, TOY_FLOAT_COUNTER, TOY_TRAVERSALS, TOY_LENDS, TOY_FOLD_LENDS, TOY_PEERS_FIRST, TOY_MADE, TOY_CALLS, TOY_WIDTHS, TOY_READS, TOY_TWO_CALLS, TOY_DOUBLING, TOY_KEPT, TOY_SHORT_SENDS, TOY_GRAPH, TOY_GRAPH_SUM, TOY_GRAPH_SUM_AS_WRITTEN, TOY_GRAPH_SUM_WHOLE]);

/** The toys the comparison walks: each with examples, each right. */
export const COMPARED_TOYS = Object.freeze([TOY_ROUNDS, TOY_RANKS, TOY_CHUNKS, TOY_KERNELS, TOY_PASS, TOY_FOLD, TOY_UNITS, TOY_ROWS_OUT, TOY_ROWS_IN, TOY_FIRST, TOY_PAIR, TOY_GRAPH, TOY_GRAPH_SUM, TOY_GRAPH_SUM_AS_WRITTEN]);
