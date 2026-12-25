/**
 * A gang of real threads in Node: `node:worker_threads` workers that run
 * `assets/js/numerics/engine/member.js`, with the ends
 * `assets/js/numerics/engine/gang.js` `runGang` starts members through. Real
 * `SharedArrayBuffer`s, `Atomics` and `MessagePort`s, so both transports run
 * here as they run in a browser's workers, in one engine (V8).
 *
 * `runOnGang` does around `runGang` what the page will do, on both
 * transports: it sends each input in pieces over a port and assembles each
 * output, and each output stream's rows, from the pieces member 0 sends
 * (`handoff.js`); the gang makes its arena. A stream is filled beside the gang from its block source
 * (`fillStream`), stopped once the run is over, and waited for.
 *
 * `installToyPoolWorkers` gives the page's worker pool threads that run the
 * toy programs too (`toy-pool-worker.mjs`), for a test of a run through the
 * pool of a protocol no program of the app uses yet.
 *
 * Threads keep the process alive: a test ends its gang with `close()`.
 */
import { Worker } from 'node:worker_threads';

import { heldOutputsAt, planChain } from '../../assets/js/numerics/engine/chain.js';
import { runGang } from '../../assets/js/numerics/engine/gang.js';
import { heldOfChain } from '../../assets/js/numerics/engine/held.js';
import { fillStream, openSender, placePiece, receiveArray, sendArray, streamWireOf } from '../../assets/js/numerics/engine/handoff.js';
import { STREAM_SLOTS, inputLengthsOf, splitInputs } from '../../assets/js/numerics/engine/inline.js';
import { layoutOf, warmsKernels } from '../../assets/js/numerics/engine/layout.js';
import { kernelScratchBytes, scratchSlotsOf } from '../../assets/js/numerics/engine/scratch.js';
import { buffersOf, gatheredOf, isResident, outputStreamsOf, shapeOf } from '../../assets/js/numerics/program.js';
import { abortReason, cancelled, isCancellation, onAbort } from '../../assets/js/utils/abort.js';
import { fromWire } from '../../assets/js/utils/error-wire.js';
import { installPoolWorkers } from './node-pool-workers.mjs';

/** A member (`node-gang-worker.mjs`); with `?stall=<ms>`, a thread late to say it took each piece of an input. */
export const MEMBER = new URL('./node-gang-worker.mjs', import.meta.url);
/** A member that also answers what it made of buffers in each run. */
export const WATCHED_MEMBER = new URL('./node-gang-watched-worker.mjs', import.meta.url);
const TOY_POOL_WORKER = new URL('./toy-pool-worker.mjs', import.meta.url);

/**
 * The page's pool, for this test, on threads that run the toy programs as
 * well as the app's: a worker started from the pool's script runs
 * `toy-pool-worker.mjs` instead.
 *
 * @param {import('node:test').TestContext} t
 * @param {Object} [watch] - What the test watches of the threads (`installPoolWorkers`)
 * @param {{grantsBelow?: number|null, clock?: 'real'|'virtual'}} [engine] - `grantsBelow`: the workers' engine grants
 *   no buffer or memory of that many bytes or more (as one refuses an arena it has no room for); `clock: 'virtual'`:
 *   each worker's clock stands still until a toy's step moves it (`toy-pool-worker.mjs`)
 */
export function installToyPoolWorkers(t, watch = {}, { grantsBelow = null, clock = 'real' } = {}) {
  installPoolWorkers(t, watch);
  const PoolWorker = globalThis.Worker;
  const script = new URL(TOY_POOL_WORKER);
  if (grantsBelow !== null) script.searchParams.set('grantsBelow', String(grantsBelow));
  if (clock === 'virtual') script.searchParams.set('clock', 'virtual');
  globalThis.Worker = class extends PoolWorker {
    constructor(url, options) {
      super(new URL(url).pathname.endsWith('/app/worker-pool/pool-worker.js') ? script : url, options);
    }
  };
}

/**
 * Start `size` member threads, each running `member` (a module that answers
 * starts as `node-gang-worker.mjs` does).
 *
 * @param {number} size
 * @param {{member?: URL}} [options]
 * @returns {{ends: Array<{run: Function, pass: Function}>, restart: (reason: unknown) => Promise<void>, restarts: () => number, passed: () => {messages: number, bytes: number, values: number, longest: number, kept: number}, takePassedKinds: () => Map<string, number>, takeArrays: () => Array<{member: number, made: number, sent: number, kept: number[], allocated: number}>, inFlight: () => {now: number, most: number}, fedInFlight: () => {now: number, most: number}, fromNowInFlight: () => void, holdTo: (slot: number, stops: Array<(message: Object) => boolean>, keeps?: (message: Object) => boolean) => Promise<number[]>, close: () => Promise<void>}}
 *   `ends`: one a thread (`runGang`'s); `restart`: ends every thread, rejects
 *   their pending runs with `reason` and starts new ones; `restarts`: how
 *   often that happened; `passed`: what this thread passed on between members
 *   (the messages, the bytes of the buffers they carried, those of them that
 *   are values fed or written and not where they go, the longest of those
 *   buffers, and the bytes of those it still holds); `takePassedKinds`:
 *   the messages passed on since it was last asked, by the call they are of
 *   and what they carry; `takeArrays`: what
 *   each member answered of the buffers it made (`member` a module that
 *   watches them, `node-gang-watched-worker.mjs`, with every byte its heap
 *   allocated over the run); `inFlight`: the
 *   bytes of the pieces members made of their writes that the last member
 *   they go to has not been passed yet, now and at most since the gang
 *   started (`fromNowInFlight`: from now), a fold's tiles among them; `fedInFlight`: so for the pieces of inputs
 *   between members (down the gang from member 0, or a window of entries held by rows to the member it is for); `holdTo(slot, stops, keeps)`: keeps what is passed on to
 *   member `slot` (of it, what meets `keeps`, every message unless given) until a message for it meets the first of
 *   `stops`, then passes on what it kept, in order, and keeps again until the next stop, and so on; answers the bytes in
 *   flight at each stop
 */
export function startNodeGang(size, { member = MEMBER } = {}) {
  let nextId = 1;
  let restarted = 0;
  const passed = { messages: 0, bytes: 0, values: 0, longest: 0, kept: 0 };
  /** The messages passed on, by the call they are of and what they carry (`takePassedKinds`). @type {Map<string, number>} */
  const kinds = new Map();
  /** What a member's message carries: a fold's tiles, a ring's piece, an output's piece, an input's, a stream's, a peer's part of a call for member 0, or what member 0 sends down the gang. */
  const kindOf = message => (message?.stream !== undefined ? 'stream' : message?.fold !== undefined ? 'fold' : message?.ring !== undefined ? 'ring'
    : message?.keep === true ? 'keep' : message?.down !== undefined ? 'down' : message?.up !== undefined ? 'up' : 'feed');
  /** The members of the run under way: a writer's piece reaches the member before it last. */
  let members = size;
  const inFlight = { now: 0, most: 0 };
  /**
   * The pieces of inputs on their way between members: an input member 0 sends down the gang (`feed`: in flight until
   * the last member has copied it) and a window of entries held by rows (`held`: until the member it is for has). A
   * member's thread says so of each piece it has taken (`landed`), in the order it was passed them, and before what its
   * member posted as it took it (`node-gang-passes.mjs`).
   */
  const fedInFlight = { now: 0, most: 0 };
  /** By slot: the bytes each piece of an input passed to it lands, in the order passed (0 where it passes it on). */
  const landing = [];
  const isFedPiece = message => message?.values !== undefined && (message.feed !== undefined || message.held !== undefined);
  const fedBytes = message => (isFedPiece(message) ? message.values.byteLength + (message.rows?.byteLength ?? 0) : 0);
  const fedMade = (from, message) => (message.feed !== undefined ? from === 0 : true);
  const fedLast = (slot, message) => (message.feed !== undefined ? slot === members - 1 : true);
  /** By slot: what is kept for it, and the stops still to meet. */
  const holds = new Map();
  /**
   * A member's piece of its writes: a state's bytes round the gang (`ring`: its writer), what a peer sends member 0 of
   * the rest and of outputs, what member 0 sends of it down the gang to member `down`, or a fold's tile (its values),
   * which member 0 makes and each member passes on to the next, down to the last.
   */
  const pieceBytes = message => (message?.feed === undefined && message?.stream === undefined && message?.held === undefined ? (message?.bytes ?? message?.values)?.byteLength ?? 0 : 0);
  const isLast = (slot, message) => (message.fold !== undefined ? slot === members - 1 : message.ring !== undefined ? (slot + 1) % members === message.ring : message.down === undefined || slot === message.down);
  /** Made by its writer here: a ring's from the writer, a tile's and what goes down the gang from member 0, any other from its sender. */
  const isMade = (from, message) => (message.fold !== undefined || message.down !== undefined ? from === 0 : message.ring === undefined || from === message.ring);
  /** @type {Map<number, {slot: number, resolve: Function, reject: Function, onEvent: Function}>} */
  const pending = new Map();
  /** What each member a watching member module runs (`node-gang-watched-worker.mjs`) answered of the buffers it made. */
  const arrays = [];
  const spawn = slot => {
    // Imported, not started from: a thread started from a file URL runs the file without its query (`?stall`, `?clock`).
    const worker = new Worker(`import(${JSON.stringify(member.href)});`, { eval: true });
    landing[slot] = [];
    worker.on('message', ({ id, event, result, error, landed }) => {
      if (landed === true) {
        fedInFlight.now -= landing[slot].shift() ?? 0;
        return;
      }
      const run = pending.get(id);
      if (run === undefined) return;
      if (event !== undefined) {
        run.onEvent(event);
        return;
      }
      pending.delete(id);
      if (result?.arrays !== undefined) arrays.push({ member: run.slot, ...result.arrays });
      if (error !== undefined) run.reject(fromWire(error));
      else run.resolve(result);
    });
    return worker;
  };
  const workers = Array.from({ length: size }, (_, slot) => spawn(slot));
  const endAll = async reason => {
    await Promise.all(workers.map(worker => worker.terminate()));
    for (const run of pending.values()) run.reject(reason);
    pending.clear();
  };
  return {
    ends: workers.map((_, slot) => ({
      run(start, transfer, onEvent) {
        members = start.members;
        return new Promise((resolve, reject) => {
          const id = nextId++;
          pending.set(id, { slot, resolve, reject, onEvent });
          workers[slot].postMessage({ id, start }, transfer);
        });
      },
      pass(message, transfer) {
        for (const buffer of transfer) {
          passed.bytes += buffer.byteLength;
          passed.longest = Math.max(passed.longest, buffer.byteLength);
        }
        passed.values += (message.message?.bytes ?? message.message?.values)?.byteLength ?? 0;
        const bytes = pieceBytes(message.message);
        // Made by its writer: in flight from its first hop until the last member it reaches is passed it.
        if (bytes > 0 && isMade(message.from, message.message)) {
          inFlight.now += bytes;
          inFlight.most = Math.max(inFlight.most, inFlight.now);
        }
        const fed = fedBytes(message.message);
        if (fed > 0 && fedMade(message.from, message.message)) {
          fedInFlight.now += fed;
          fedInFlight.most = Math.max(fedInFlight.most, fedInFlight.now);
        }
        const deliver = () => {
          if (bytes > 0 && isLast(slot, message.message)) inFlight.now -= bytes;
          if (isFedPiece(message.message)) landing[slot].push(fedLast(slot, message.message) ? fed : 0);
          workers[slot].postMessage({ pass: message }, transfer);
          passed.messages++;
          const kind = `${message.message?.seq ?? '-'} ${kindOf(message.message)}`;
          kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
          // A buffer passed on is this thread's no longer: what is still attached was copied, or kept.
          for (const buffer of transfer) passed.kept += buffer.byteLength;
        };
        const hold = holds.get(slot);
        if (hold === undefined || (hold.kept.length === 0 && !hold.keeps(message.message) && !hold.stops[0](message.message))) {
          deliver();
          return;
        }
        hold.kept.push(deliver);
        if (!hold.stops[0](message.message)) return;
        hold.stops.shift();
        hold.answers.push(inFlight.now);
        const kept = hold.kept.splice(0);
        if (hold.stops.length === 0) {
          holds.delete(slot);
          hold.resolve(hold.answers);
        }
        for (const each of kept) each();
      },
    })),
    async restart(reason) {
      restarted++;
      await endAll(reason);
      for (let slot = 0; slot < size; slot++) workers[slot] = spawn(slot);
    },
    restarts: () => restarted,
    inFlight: () => ({ ...inFlight }),
    fedInFlight: () => ({ ...fedInFlight }),
    fromNowInFlight() {
      inFlight.most = inFlight.now;
      fedInFlight.most = fedInFlight.now;
    },
    holdTo(slot, stops, keeps = () => true) {
      if (holds.has(slot)) throw new Error(`Member ${slot}'s messages are kept already.`);
      return new Promise(resolve => holds.set(slot, { stops: [...stops], keeps, kept: [], answers: [], resolve }));
    },
    /** What this thread passed on between members: the messages, the bytes of their buffers, the longest, and those it still holds (none). */
    passed: () => ({ ...passed }),
    /** The messages passed on since the last time this was asked, by `<call> <kind>` (`kindOf`; `-` for no call). */
    takePassedKinds: () => {
      const taken = new Map(kinds);
      kinds.clear();
      return taken;
    },
    /** What each member answered of the buffers it made since the last time this was asked (a watching member module). */
    takeArrays: () => arrays.splice(0),
    close: () => endAll(new Error('The gang was closed.')),
  };
}

/** Send `view` `rowsAPiece` rows a piece from its end, each piece naming the rows it holds. */
async function sendRowsBackwards(port, view, row, rowsAPiece) {
  const sender = openSender(port);
  const rows = view.length / row;
  for (let last = rows; last > 0; last -= rowsAPiece) {
    const first = Math.max(0, last - rowsAPiece);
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
 * @param {Object} run - `{ params, inputs, members, transport, module?, wide?, scattered?, slots?, fill?, signal?, onProgress? }`;
 *   `wide`: in a 64-bit memory (`module`: the kernels' 64-bit build); `scattered`: each input is sent a few rows
 *   a piece (seven, or as many as a number given), last rows first, every piece naming its rows; a stream is given
 *   as a block source, its slots holding `slots` blocks; `fill(target, source, signal)` fills it (`fillStream` unless said)
 * @returns {Promise<{outputs: Record<string, any>, summary: Record<string, number>, held: {arena: number, scratch: number, streams: number}}>}
 *   `held`: what the members held beside their arenas, as they held it (`gang.js` `runGang`)
 */
export async function runOnGang(gang, program, {
  params, inputs, members, transport, module = null, wide = false, scattered = false, slots = STREAM_SLOTS, fill = fillStream, signal = null, onProgress = null,
}) {
  const { arrays, sources, streams } = splitInputs(program, inputs, params);
  const streamSlots = Object.fromEntries(Object.keys(streams).map(name => [name, slots]));
  const S = shapeOf(program, params, inputLengthsOf(arrays), streams, streamSlots);
  const specs = buffersOf(program, S);
  const ends = gang.ends.slice(0, members);
  const kind = { memory: program.wasm || wide, wide };
  const shared = transport === 'shared';
  const written = outputStreamsOf(program, specs, streams);
  // As a chain of one plans it: handed over, its inputs held by rows lie outside the arenas (`held.js`).
  const [byRows] = heldOfChain([{ program, S, specs, links: {}, wanted: [], members }], !shared);
  const layout = layoutOf(specs, scratchSlotsOf(program, S, specs, shared ? members : 1), streamSlots, shared, Object.fromEntries(Object.keys(written).map(name => [name, isResident(streams[name], slots)])), { handed: !shared, members, held: byRows, gathered: gatheredOf(program, S, params), warms: warmsKernels(program, members), kernelBytes: kernelScratchBytes(specs) });
  // As the page does: a stream's fill stops the run when it fails, and is stopped, and waited for, once the run is over.
  const stop = new AbortController();
  const unlink = onAbort(signal, () => stop.abort(abortReason(signal)));
  const targets = Object.fromEntries(Object.keys(sources).map(name => [name, {
    stream: true,
    wire: streamWireOf({ id: `node:${name}`, program, S, params, specs, streams, name, layout, transport, members }),
  }]));
  const fills = [];
  const fillAll = () => {
    for (const [name, source] of Object.entries(sources)) {
      const running = (async () => fill(targets[name], source, stop.signal))().catch(error => {
        stop.abort(error);
        throw error;
      });
      running.catch(() => {});
      fills.push(running);
    }
  };
  const settle = async run => {
    let answer;
    let failure;
    run.catch(error => stop.abort(error));
    fillAll();
    try {
      answer = await run;
    } catch (error) {
      failure = error;
    }
    if (!stop.signal.aborted) stop.abort(cancelled('closed', 'The run had read the blocks it needed.'));
    unlink();
    const settled = await Promise.allSettled(fills);
    failure ??= settled.find(outcome => outcome.status === 'rejected' && !isCancellation(outcome.reason))?.reason;
    if (failure !== undefined) throw failure;
    return answer;
  };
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
      (scattered === false ? sendArray(channel.port1, arrays[spec.name], { row: spec.row, signal }) : sendRowsBackwards(channel.port1, arrays[spec.name], spec.row, scattered === true ? 7 : scattered)).catch(() => {});
    } else {
      drains[spec.name] = channel.port2;
      const whole = new spec.Type(spec.length);
      received.push(receiveArray(channel.port1, piece => placePiece(whole, piece, spec.row)).then(length => [spec.name, whole.slice(0, length)]));
    }
  }
  // Each output stream's rows, held or spilled, come over a port of their own as member 0 hands each block on.
  const spills = {};
  for (const [name, part] of Object.entries(written)) {
    const channel = new MessageChannel();
    held.push(channel.port1);
    spills[name] = channel.port2;
    const { rows, row } = streams[name].integers;
    const whole = new part.Type(rows * row);
    received.push(receiveArray(channel.port1, piece => placePiece(whole, piece, row), stop.signal).then(length => [name, whole.slice(0, length)]));
  }
  try {
    const { summary, held } = await settle(runGang(program, { params, S, layout, ends, transport, module, kind, feeds, drains, spills, restart: gang.restart, streams, targets, signal: stop.signal, onProgress }));
    return { summary, held, outputs: Object.fromEntries(await Promise.all(received)) };
  } finally {
    for (const port of held) port.close();
  }
}

let nextChain = 1;

/**
 * Run a chain of steps (`chain.js` `StepRequest`s, without streams) on the
 * first threads of `gang`, as the page runs one (`app/worker-pool/kernel-run.js`):
 * planned once, each step a run of the same chain in the arenas the members
 * keep, its inputs that are not linked fed over ports and the outputs
 * `reads` names read over theirs before the next step starts.
 *
 * @param {ReturnType<typeof startNodeGang>} gang
 * @param {ReadonlyArray<Object>} steps
 * @param {{transport: 'shared'|'handed', workers: number, inputs?: ReadonlyArray<Record<string, any>>, reads?: ReadonlyArray<ReadonlyArray<string>>, before?: (at: number) => void, after?: (at: number) => void}} how -
 *   `inputs`: by step, the arrays of its inputs that are not linked; `reads`: by step, the outputs read once it has
 *   run; `before` and `after`: told as each step starts and once it has run
 * @returns {Promise<{plan: ReturnType<typeof planChain>, summaries: Array<Record<string, number>>, outputs: Array<Record<string, any>>, held: Array<Object>}>}
 */
export async function runChainOnGang(gang, steps, { transport, workers, inputs = [], reads = [], before = () => {}, after = () => {} }) {
  const plan = planChain(steps.map((step, at) => ({ ...step, wanted: reads[at] ?? [] })), { transport, workers });
  const chain = `node-chain:${nextChain++}`;
  const summaries = [];
  const outputs = [];
  const held = [];
  for (let at = 0; at < plan.steps.length; at++) {
    const step = plan.steps[at];
    const ports = [];
    const feeds = {};
    const drains = {};
    const received = [];
    for (const spec of Object.values(step.specs)) {
      if (spec.role === 'input' && !Object.hasOwn(step.links, spec.name)) {
        const channel = new MessageChannel();
        ports.push(channel.port1);
        feeds[spec.name] = channel.port2;
        sendArray(channel.port1, inputs[at]?.[spec.name] ?? new spec.Type(0), { row: spec.row }).catch(() => {});
      } else if (spec.role === 'output') {
        const channel = new MessageChannel();
        ports.push(channel.port1);
        drains[spec.name] = channel.port2;
        if ((reads[at] ?? []).includes(spec.name)) {
          const whole = new spec.Type(spec.length);
          received.push(receiveArray(channel.port1, piece => placePiece(whole, piece, spec.row)).then(length => [spec.name, whole.slice(0, length)]));
        }
      }
    }
    before(at);
    try {
      const answer = await runGang(step.program, {
        params: step.params, S: step.S, layout: step.layout, ends: gang.ends.slice(0, step.members), transport, restart: gang.restart, zero: at > 0,
        kind: { memory: plan.memory, wide: plan.wide }, chain, step: at, streams: step.streams,
        feeds, links: Object.keys(step.links), drains, keep: heldOutputsAt(plan.steps, at),
      });
      after(at);
      summaries.push(answer.summary);
      held.push(answer.held);
      outputs.push(Object.fromEntries(await Promise.all(received)));
    } finally {
      for (const port of ports) port.close();
    }
  }
  return { plan, summaries, outputs, held };
}
