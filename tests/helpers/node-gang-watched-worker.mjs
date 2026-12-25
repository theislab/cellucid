/**
 * A gang member as `node-gang-worker.mjs` runs one, that also answers, with
 * each run's result, what it made of buffers while the run went on
 * (`arrays-made.mjs` `watchArrays`): `made`, how many buffers; `sent`, how
 * many of them left it in a message; and `kept`, the byte length of each
 * one still held when the run answered (neither sent nor given back). A
 * buffer a member keeps when its run is over waits for its thread's
 * collector, where no plan counts it; one it makes for each call is
 * garbage there between collections. And `allocated`: every byte its
 * thread's heap allocated over the run (V8's count), objects of any kind,
 * collected or not: what a member makes for each unit it runs is garbage an
 * engine may hold up to about the size of the arena the thread holds before
 * it collects any (developer doc 40, the engine and the worker gang: the gang's garbage).
 *
 * Started with `?clock=still`, its `performance.now()` stands still: Node's
 * clock is a function of its own that allocates each answer, where a
 * browser's answers a number its compiler keeps unboxed, so a member that
 * reads the clock at each unit (to know when to lend its worker) would be
 * counted for Node's allocations. It then never lends.
 */
import { getHeapStatistics } from 'node:v8';
import { parentPort } from 'node:worker_threads';

import { runMember } from '../../assets/js/numerics/engine/member.js';
import { memberPasses } from './node-gang-passes.mjs';
import { programOf } from './program-of.mjs';
import { loadPrograms } from '../../assets/js/numerics/programs/index.js';
import { toWire } from '../../assets/js/utils/error-wire.js';
import { watchArrays } from './arrays-made.mjs';
import { TOYS } from './toy-programs.mjs';

if (new URL(import.meta.url).searchParams.get('clock') === 'still') Object.defineProperty(performance, 'now', { configurable: true, value: () => 0 });

// Every program loaded before the first run, so what a run makes and allocates holds none of a module's load.
const programs = [...await loadPrograms(), ...TOYS];
const load = async id => programOf(programs, id);

const passes = memberPasses();

/** Whether one of `calls` is Node's own code. */
const isNodeAmong = (error, calls) => calls.some(call => call.getFileName()?.startsWith('node:internal') === true);

/**
 * Whether Node's own code is among the last ten calls: then it made the array for itself as it loaded one of its modules
 * lazily, or a member made it as a message arrived (its copy of a call's answer, `member.js` `takeDown`). Asked of the
 * calls themselves, for every array a member makes: the text of a stack works out each call's line first.
 */
function calledByNode() {
  const was = Error.prepareStackTrace;
  Error.prepareStackTrace = isNodeAmong;
  const { stack } = new Error();
  Error.prepareStackTrace = was;
  return stack;
}

/** The buffers made while a run of this worker goes on, and those of them it posted. @type {{made: Array<ArrayBufferLike>, sent: Set<ArrayBufferLike>}|null} */
let watched = null;
watchArrays((kind, made) => {
  if (watched === null) return;
  if (calledByNode()) return;
  // A typed array's buffer is made with it (a small one's when it is first asked for).
  watched.made.push(ArrayBuffer.isView(made) ? made.buffer : /** @type {ArrayBufferLike} */ (made));
});

parentPort.on('message', async ({ id, start, pass }) => {
  if (pass !== undefined) {
    passes.deliver(pass);
    return;
  }
  const run = { made: [], sent: new Set() };
  watched = run;
  const post = (event, transfer = []) => {
    for (const buffer of transfer) run.sent.add(buffer);
    passes.post({ id, event }, transfer);
  };
  try {
    const allocatedBefore = getHeapStatistics().total_allocated_bytes;
    const result = await runMember(start, { load, post });
    const allocated = getHeapStatistics().total_allocated_bytes - allocatedBefore;
    watched = null;
    const own = run.made.filter(buffer => !run.sent.has(buffer));
    const kept = own.filter(buffer => !(buffer instanceof ArrayBuffer && buffer.detached)).map(buffer => buffer.byteLength);
    // The arena it made for the run is kept for its chain, until its worker is ended (`member.js`): it is counted so.
    const arena = kept.indexOf(result.held?.arena ?? -1);
    if (arena >= 0) kept.splice(arena, 1);
    parentPort.postMessage({ id, result: { ...result, arrays: { made: run.made.length, sent: run.made.length - own.length, kept, allocated } } });
  } catch (error) {
    watched = null;
    parentPort.postMessage({ id, error: toWire(error) });
  }
});
