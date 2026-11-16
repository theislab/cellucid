/**
 * A gang of real threads in Node: `node:worker_threads` workers that run
 * `assets/js/numerics/engine/member.js`, with the ends
 * `assets/js/numerics/engine/gang.js` `runGang` starts members through. Real
 * `SharedArrayBuffer`s, `Atomics` and `MessagePort`s, so both transports run
 * here as they run in a browser's workers, in one engine (V8).
 *
 * `runOnGang` does around `runGang` what the page will do: on shared memory
 * it makes the arena, puts the inputs in it and reads the outputs from it;
 * on handed-over buffers it sends each input in pieces over a port and
 * assembles each output from the pieces member 0 sends (`handoff.js`).
 *
 * Threads keep the process alive: a test ends its gang with `close()`.
 */
import { Worker } from 'node:worker_threads';

import { runGang } from '../../assets/js/numerics/engine/gang.js';
import { openSender, receiveArray, sendArray } from '../../assets/js/numerics/engine/handoff.js';
import { inputLengthsOf, placeInputs } from '../../assets/js/numerics/engine/inline.js';
import { layoutOf, makeArena, scratchSlotsOf, viewsOf } from '../../assets/js/numerics/engine/layout.js';
import { buffersOf, shapeOf } from '../../assets/js/numerics/program.js';
import { fromWire } from '../../assets/js/utils/error-wire.js';

const MEMBER = new URL('./node-gang-worker.mjs', import.meta.url);

/**
 * Start `size` member threads.
 *
 * @param {number} size
 * @returns {{ends: Array<{run: Function, pass: Function}>, restart: (reason: unknown) => Promise<void>, restarts: () => number, passed: () => {messages: number, kept: number}, close: () => Promise<void>}}
 *   `ends`: one a thread (`runGang`'s); `restart`: ends every thread, rejects
 *   their pending runs with `reason` and starts new ones; `restarts`: how
 *   often that happened; `passed`: what this thread passed on between members
 */
export function startNodeGang(size) {
  let nextId = 1;
  let restarted = 0;
  const passed = { messages: 0, kept: 0 };
  /** @type {Map<number, {slot: number, resolve: Function, reject: Function, onEvent: Function}>} */
  const pending = new Map();
  const spawn = () => {
    const worker = new Worker(MEMBER);
    worker.on('message', ({ id, event, result, error }) => {
      const run = pending.get(id);
      if (run === undefined) return;
      if (event !== undefined) {
        run.onEvent(event);
        return;
      }
      pending.delete(id);
      if (error !== undefined) run.reject(fromWire(error));
      else run.resolve(result);
    });
    return worker;
  };
  const workers = Array.from({ length: size }, spawn);
  const endAll = async reason => {
    await Promise.all(workers.map(worker => worker.terminate()));
    for (const run of pending.values()) run.reject(reason);
    pending.clear();
  };
  return {
    ends: workers.map((_, slot) => ({
      run(start, transfer, onEvent) {
        return new Promise((resolve, reject) => {
          const id = nextId++;
          pending.set(id, { slot, resolve, reject, onEvent });
          workers[slot].postMessage({ id, start }, transfer);
        });
      },
      pass(message, transfer) {
        workers[slot].postMessage({ pass: message }, transfer);
        passed.messages++;
        // A buffer passed on is this thread's no longer: what is still attached was copied, or kept.
        for (const buffer of transfer) passed.kept += buffer.byteLength;
      },
    })),
    async restart(reason) {
      restarted++;
      await endAll(reason);
      for (let slot = 0; slot < size; slot++) workers[slot] = spawn();
    },
    restarts: () => restarted,
    /** What this thread passed on between members: the messages, and the bytes of their buffers it still holds (none). */
    passed: () => ({ ...passed }),
    close: () => endAll(new Error('The gang was closed.')),
  };
}

/** Send `view` seven rows a piece from its end, each piece naming the rows it holds. */
async function sendRowsBackwards(port, view, row) {
  const sender = openSender(port);
  const rows = view.length / row;
  for (let last = rows; last > 0; last -= 7) {
    const first = Math.max(0, last - 7);
    await sender.send(0, view.slice(first * row, last * row), Uint32Array.from({ length: last - first }, (_, at) => first + at));
  }
  await sender.end(view.length);
}

/**
 * Run `program` on the first `members` threads of `gang` and answer what
 * `runInline` answers: the outputs at the lengths the run made, and the summary.
 *
 * @param {ReturnType<typeof startNodeGang>} gang
 * @param {Object} program
 * @param {Object} run - `{ params, inputs, members, transport, module?, wide?, scattered?, signal?, onProgress? }`;
 *   `wide`: in a 64-bit memory (`module`: the kernels' 64-bit build); `scattered` (handed over): each input
 *   is sent a few rows a piece, last rows first, every piece naming its rows
 * @returns {Promise<{outputs: Record<string, any>, summary: Record<string, number>}>}
 */
export async function runOnGang(gang, program, { params, inputs, members, transport, module = null, wide = false, scattered = false, signal = null, onProgress = null }) {
  const S = shapeOf(program, params, inputLengthsOf(inputs));
  const specs = buffersOf(program, S);
  const ends = gang.ends.slice(0, members);
  const kind = { memory: program.wasm || wide, wide };
  if (transport === 'shared') {
    const layout = layoutOf(specs, scratchSlotsOf(program, members));
    const arena = makeArena(layout.bytes, { shared: true, ...kind });
    const { v } = viewsOf(specs, layout, arena, 0);
    placeInputs(program, specs, v, inputs);
    const { summary, lengths } = await runGang(program, { params, S, layout, ends, transport, arena, module, signal, onProgress });
    return { summary, outputs: Object.fromEntries(Object.entries(lengths).map(([name, length]) => [name, v[name].slice(0, length)])) };
  }
  const layout = layoutOf(specs, scratchSlotsOf(program, 1));
  const feeds = {};
  const drains = {};
  const received = [];
  // This thread's ends of the ports, closed when the run is over however it ends.
  const held = [];
  for (const spec of Object.values(specs)) {
    if (spec.role !== 'input' && spec.role !== 'output') continue;
    const channel = new MessageChannel();
    held.push(channel.port1);
    if (spec.role === 'input') {
      feeds[spec.name] = channel.port2;
      (scattered ? sendRowsBackwards(channel.port1, inputs[spec.name], spec.row) : sendArray(channel.port1, inputs[spec.name], { row: spec.row, signal })).catch(() => {});
    } else {
      drains[spec.name] = channel.port2;
      const whole = new spec.Type(spec.length);
      received.push(receiveArray(channel.port1, ({ offset, values }) => whole.set(values, offset)).then(length => [spec.name, whole.slice(0, length)]));
    }
  }
  try {
    const { summary } = await runGang(program, { params, S, layout, ends, transport, module, kind, feeds, drains, restart: gang.restart, signal, onProgress });
    return { summary, outputs: Object.fromEntries(await Promise.all(received)) };
  } finally {
    for (const port of held) port.close();
  }
}
