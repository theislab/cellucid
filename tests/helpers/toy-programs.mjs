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
 * | `toy-chunks` | a `run` that is an iterator (checkpoints), a unit that throws when asked, a run long enough to stop |
 * | `toy-kernels` | WebAssembly kernels and their twin, scratch in the arena, an output laid over the state that holds its bytes |
 */
import { defineProgram } from '../../assets/js/numerics/program.js';
import { fmix32, key3 } from '../../assets/js/numerics/rng.js';

/** The elements `[from, to)` of unit `u`: blocks of `S.block`, the last one shorter. */
const span = (S, u) => [u * S.block, Math.min(S.n, (u + 1) * S.block)];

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
      writes: (S, a, u) => [['s0', ...span(S, u)]],
      run(c, u) {
        const [from, to] = span(c.S, u);
        c.v.s0.set(c.v.start.subarray(from, to), from);
      },
    },
    step: {
      units: S => S.units,
      weight: (S, a, u) => span(S, u)[1] - span(S, u)[0],
      writes: (S, [round], u) => [[round & 1 ? 's0' : 's1', ...span(S, u)]],
      partial: 2,
      merged: 2,
      run(c, u, [round]) {
        const { n } = c.S;
        const [from, to] = span(c.S, u);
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
      writes: (S, a, u) => [['smooth', ...span(S, u)]],
      run(c, u, [snapshot]) {
        const [from, to] = span(c.S, u);
        c.v.smooth.set((snapshot ? c.v.s1 : c.v.s0).subarray(from, to), from);
      },
    },
  },
  *plan(S, params) {
    yield ['load'];
    let snapshot = 0;
    let rounds = 0;
    let moved = 0;
    while (rounds < S.rounds) {
      const answer = yield ['step', rounds];
      rounds++;
      snapshot = rounds & 1;
      moved = answer[0];
      if (answer[1] < params.tolerance) break;
    }
    yield ['finish', snapshot];
    return { summary: { rounds, moved } };
  },
  work: S => [{ phase: 'step', count: S.n * S.rounds }],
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
      writes: (S, a, u) => [['values', ...span(S, u)]],
      partial: 1,
      run(c, u) {
        const [from, to] = span(c.S, u);
        for (let i = from; i < to; i++) {
          c.v.values[i] = ((c.v.values[i] % c.S.keys) + c.S.keys) % c.S.keys;
          c.part[0] += c.v.values[i];
        }
      },
    },
    count: {
      units: S => S.units,
      writes: (S, a, u) => [['counts', u * S.keys, (u + 1) * S.keys]],
      run(c, u) {
        const [from, to] = span(c.S, u);
        const row = u * c.S.keys;
        c.v.counts.fill(0, row, row + c.S.keys);
        for (let i = from; i < to; i++) c.v.counts[row + c.v.values[i]]++;
      },
    },
    // One unit: where each block's cells of each key begin, written where the counts were.
    prefix: {
      units: () => 1,
      writes: S => [['starts', 0, S.units * S.keys]],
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
      writes: () => 'scattered',
      run(c, u) {
        const [from, to] = span(c.S, u);
        c.v.cursor.set(c.v.starts.subarray(u * c.S.keys, (u + 1) * c.S.keys));
        for (let i = from; i < to; i++) c.v.order[c.v.cursor[c.v.values[i]]++] = i;
      },
    },
    // One unit: the keys that occur, ascending; how many there are is the output's length.
    keys: {
      units: () => 1,
      writes: S => [['present', 0, S.keys]],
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
    const squashed = yield ['squash'];
    yield ['count'];
    yield ['prefix'];
    yield ['place'];
    const keys = yield ['keys'];
    return { summary: { sum: squashed[0], present: keys[0] }, lengths: { present: keys[0] } };
  },
  work: S => [{ phase: 'count', count: S.n }, { phase: 'place', count: S.n }],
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
 * them. `failPass`, `failUnit`: a unit that throws; `spin`: empty work a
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
      writes: (S, a, u) => [['work', ...span(S, u)]],
      run(c, u) {
        const [from, to] = span(c.S, u);
        c.v.work.set(c.v.data.subarray(from, to), from);
      },
    },
    mix: {
      units: S => S.units,
      writes: (S, a, u) => [['work', ...span(S, u)]],
      partial: 1,
      *run(c, u, [pass]) {
        if (pass === c.S.failPass && u === c.S.failUnit) throw new RangeError(`toy-chunks was asked to fail in unit ${u} of pass ${pass}`);
        const [from, to] = span(c.S, u);
        for (let step = from; step < to; step += 4) {
          for (let i = step; i < Math.min(to, step + 4); i++) {
            c.v.work[i] = fmix32(c.v.work[i] ^ key3(7, i, pass));
            c.part[0] += c.v.work[i] & 0xff;
          }
          for (let idle = 0; idle < c.S.spin; idle++) fmix32(idle);
          yield;
        }
      },
    },
    emit: {
      units: S => S.units,
      writes: (S, a, u) => [['mixed', ...span(S, u)]],
      run(c, u) {
        const [from, to] = span(c.S, u);
        c.v.mixed.set(c.v.work.subarray(from, to), from);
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
  work: S => [{ phase: 'mix', count: S.n * S.passes }],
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
      writes: (S, a, u) => [['cells', ...span(S, u)]],
      run(c, u) {
        const [from, to] = span(c.S, u);
        c.v.cells.set(c.v.seed.subarray(from, to), from);
      },
    },
    bump: {
      units: S => S.units,
      writes: (S, a, u) => [['cells', ...span(S, u)]],
      partial: 1,
      run(c, u, [round]) {
        const [from, to] = span(c.S, u);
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
  work: S => [{ phase: 'bump', count: S.n * S.rounds }],
  examples: [
    {
      name: 'four rounds through the kernel',
      params: { block: 12, rounds: 4 },
      inputs: rng => ({ seed: Int32Array.from({ length: 77 }, () => rng.below(1000)) }),
    },
  ],
});

/** A well-formed program with no example: the comparison refuses it by name. */
export const TOY_BARE = defineProgram({
  id: 'toy-bare',
  wasm: false,
  shape: () => ({ n: 1 }),
  buffers: () => ({ one: { type: 'u8', length: 1, role: 'output' } }),
  phases: { only: { units: () => 1, writes: () => [['one', 0, 1]], run(c) { c.v.one[0] = 1; } } },
  *plan() {
    yield ['only'];
    return { summary: {} };
  },
  work: () => [],
});

/** The toys a gang's workers can run. */
export const TOYS = Object.freeze([TOY_ROUNDS, TOY_RANKS, TOY_CHUNKS, TOY_KERNELS, TOY_BARE]);

/** The toys the comparison walks: each with examples. */
export const COMPARED_TOYS = Object.freeze([TOY_ROUNDS, TOY_RANKS, TOY_CHUNKS, TOY_KERNELS]);
