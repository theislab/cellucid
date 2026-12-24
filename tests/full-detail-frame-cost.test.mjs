/**
 * Levels of detail and culling turn on when a frame of every cell, the
 * page's own code included, is proven over the interactive budget, and stay
 * on only where their frames are proven worth the cells they leave out
 * (rendering/full-detail-frame-cost.js): each sample's time as bounds (the
 * page's share from the clock, the GPU's from a fence polled in tasks or the
 * GPU timer, exact), the cheapest of a few frames, and a verdict from what
 * the bounds prove.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  answerOf,
  createFullDetailFrameCost,
  fixedShareOf,
  frameTimeOf,
  GPU_TIMER_EXTENSION,
  gpuShareOf,
  INTERACTIVE_FRAME_BUDGET_MS,
  refutes,
  verdictOf,
} from '../assets/js/rendering/full-detail-frame-cost.js';

const exact = (gpu, page = 0) => frameTimeOf(page, { lo: gpu, hi: gpu });
const answer = (...samples) => answerOf(samples);

/** What a one-pixel read takes once the GPU is done. */
const READ_MS = 0.25;

/**
 * A context whose fences signal when the test says the GPU finished, whose
 * reads of the drawing buffer return once it has (and `READ_MS` later), and
 * (with `timer`) a GPU timer whose queries report what the test says.
 */
function fakeGl({ timer = false } = {}) {
  const fences = [];
  const queries = [];
  const extension = Object.freeze({ TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb });
  return {
    READ_FRAMEBUFFER: 0x8ca8,
    READ_FRAMEBUFFER_BINDING: 0x8caa,
    PIXEL_PACK_BUFFER: 0x88eb,
    PIXEL_PACK_BUFFER_BINDING: 0x88ed,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    // What the viewer's frame left bound, and the reads made.
    bound: { read: null, pack: null },
    reads: 0,
    // When the GPU is done with the frame issued, and the clock a read moves (the harness's).
    gpuDoneAt: 0,
    waitUntil: () => assert.fail('a read outside a harness'),
    SYNC_GPU_COMMANDS_COMPLETE: 1,
    SYNC_FLUSH_COMMANDS_BIT: 1,
    ALREADY_SIGNALED: 3,
    TIMEOUT_EXPIRED: 4,
    QUERY_RESULT: 0x8866,
    QUERY_RESULT_AVAILABLE: 0x8867,
    CURRENT_QUERY: 0x8865,
    fences,
    queries,
    lost: false,
    disjoint: false,
    flushes: 0,
    deleted: 0,
    deletedQueries: 0,
    active: null,
    getExtension(name) {
      assert.equal(name, GPU_TIMER_EXTENSION);
      return timer ? extension : null;
    },
    createQuery() {
      const query = { ended: false, available: false, nanoseconds: 0 };
      queries.push(query);
      return query;
    },
    beginQuery(target, query) {
      assert.equal(target, extension.TIME_ELAPSED_EXT);
      assert.equal(this.active, null, 'one timer query at a time');
      this.active = query;
    },
    endQuery(target) {
      assert.equal(target, extension.TIME_ELAPSED_EXT);
      assert.notEqual(this.active, null, 'a query ends only once begun');
      this.active.ended = true;
      this.active = null;
    },
    getQueryParameter(query, pname) {
      if (pname === this.QUERY_RESULT_AVAILABLE) return query.available;
      assert.equal(pname, this.QUERY_RESULT);
      return query.nanoseconds;
    },
    getQuery(target, pname) {
      assert.equal(target, extension.TIME_ELAPSED_EXT);
      assert.equal(pname, this.CURRENT_QUERY);
      return this.active;
    },
    getParameter(pname) {
      if (pname === this.READ_FRAMEBUFFER_BINDING) return this.bound.read;
      if (pname === this.PIXEL_PACK_BUFFER_BINDING) return this.bound.pack;
      assert.equal(pname, extension.GPU_DISJOINT_EXT);
      return this.disjoint;
    },
    bindFramebuffer(target, framebuffer) {
      assert.equal(target, this.READ_FRAMEBUFFER);
      this.bound.read = framebuffer;
    },
    bindBuffer(target, buffer) {
      assert.equal(target, this.PIXEL_PACK_BUFFER);
      this.bound.pack = buffer;
    },
    readPixels(x, y, width, height, format, type, pixels) {
      assert.deepEqual([this.bound.read, this.bound.pack], [null, null], 'the drawing buffer, into the page\'s memory');
      assert.deepEqual([width, height, format, type, pixels.length], [1, 1, this.RGBA, this.UNSIGNED_BYTE, 4]);
      this.reads += 1;
      this.waitUntil(this.gpuDoneAt);
      this.waitUntil(null);
    },
    deleteQuery() {
      this.deletedQueries += 1;
    },
    fenceSync() {
      const fence = { signaled: false };
      fences.push(fence);
      return fence;
    },
    flush() {
      this.flushes += 1;
    },
    clientWaitSync(fence, flags, timeout) {
      assert.equal(flags, 0, 'no poll flushes (gl-utils.js fenceHasPassed)');
      assert.equal(timeout, 0, 'a poll never waits');
      return fence.signaled ? this.ALREADY_SIGNALED : this.TIMEOUT_EXPIRED;
    },
    deleteSync() {
      this.deleted += 1;
    },
    isContextLost() {
      return this.lost;
    },
  };
}

function harness(options) {
  const gl = fakeGl(options);
  let clock = 0;
  const tasks = [];
  const reports = [];
  const verified = [];
  const known = [];
  const requested = [];
  // A read returns once the GPU is done (`at`), then takes `READ_MS` (null).
  gl.waitUntil = at => {
    clock = at === null ? clock + READ_MS : Math.max(clock, at);
  };
  // What the frames are made of, as the viewer says it.
  const made = { of: '3-D', cells: 12_000 };
  const cost = createFullDetailFrameCost({
    gl,
    onTooSlow: report => reports.push(report),
    onVerified: result => verified.push(result),
    onRefuted: () => verified.push({ verdict: 'refuted' }),
    onKnown: result => known.push(result),
    basisOf: () => ({ key: `${made.of}, ${made.cells} cells`, makeup: made.of, antialiased: true }),
    requestFrame: () => requested.push(clock),
    now: () => clock,
    schedule: (callback, delayMs) => tasks.push({ callback, due: clock + delayMs }),
  });
  // The tasks queued so far and due by the clock, once each (a poll that
  // finds the fence unsignaled queues the next, run by a later call).
  const runTasks = () => {
    const due = tasks.filter(task => task.due <= clock);
    tasks.splice(0, tasks.length, ...tasks.filter(task => task.due > clock));
    for (const task of due) task.callback();
  };
  /**
   * One frame: begun at the clock, its last command issued `cpuMs` later,
   * the GPU done `gpuMs` after the start; its fence polled every `pollMs`
   * (the tasks the browser runs between), or its timer query read once.
   * With `heldMs`, the page's thread is held that long after the frame's
   * last command (a renderer that draws while it holds it, or other work):
   * no task runs before.
   */
  const frame = (gpuMs, { eligible = true, pollMs = 1, cpuMs = 0, presented = true, heldMs = 0, cells = { drawn: 10, all: 1000 } } = {}) => {
    const startedAt = clock;
    gl.gpuDoneAt = startedAt + gpuMs;
    if (cost.isArmed()) cost.frameStarted(startedAt);
    const query = gl.queries.at(-1);
    clock = startedAt + cpuMs;
    if (cost.isArmed()) cost.frameEnded(eligible, { presented, cells: () => cells });
    clock = Math.max(clock, startedAt + cpuMs + heldMs);
    if (clock >= gl.gpuDoneAt) for (const fence of gl.fences) fence.signaled = true;
    runTasks();
    while (clock + pollMs < startedAt + gpuMs) {
      clock += pollMs;
      runTasks();
    }
    clock = Math.max(clock, startedAt + gpuMs);
    for (const fence of gl.fences) fence.signaled = true;
    if (query !== undefined && query.ended && !query.available) {
      query.available = true;
      query.nanoseconds = gpuMs * 1e6;
    }
    runTasks();
    // A poll spaced past the GPU's end runs when it is due.
    while (tasks.length > 0) {
      clock = Math.max(clock, Math.min(...tasks.map(task => task.due)));
      runTasks();
    }
    clock += 1;
  };
  return { gl, cost, frame, made, reports, verified, known, tasks, requested, runTasks };
}

test('the budget is the 30-frames-a-second UX target', () => {
  assert.equal(INTERACTIVE_FRAME_BUDGET_MS, 1000 / 30);
});

test('a frame lasts the longer of the page\'s and the GPU\'s shares; a fence bounds the GPU\'s', () => {
  assert.deepEqual(exact(60, 5), { lo: 60, hi: 60 });
  assert.deepEqual(exact(1, 50), { lo: 50, hi: 50 }, 'slow on the page');
  assert.deepEqual(frameTimeOf(30, { lo: 20, hi: 45 }), { lo: 30, hi: 45 });
  // Begun at 0, issued at 4, last seen unfinished at 70, seen done at 78:
  // the GPU ran on for at least 66 ms and took at most the whole 78.
  assert.deepEqual(gpuShareOf({ startedAt: 0, issuedAt: 4, unsignaledAt: 70, signaledAt: 78 }), { lo: 66, hi: 78 });
  // Found done at the first poll: the GPU may have finished at once.
  assert.deepEqual(gpuShareOf({ startedAt: 0, issuedAt: 4, unsignaledAt: 4, signaledAt: 9 }), { lo: 0, hi: 9 });
});

test('an answer bounds the cheapest frame, and its spread is only what the samples prove', () => {
  // The first frame (stores uploaded, programs linked) costs nothing.
  assert.deepEqual(answer(exact(400), exact(120), exact(130)), { frame: { lo: 120, hi: 120 }, spread: 10 });
  // Overlapping bounds prove no spread: the instrument's resolution is not
  // counted as frame-to-frame variation.
  assert.deepEqual(answer({ lo: 170, hi: 324 }, { lo: 180, hi: 330 }, { lo: 300, hi: 400 }),
    { frame: { lo: 170, hi: 324 }, spread: 0 });
  assert.throws(() => answerOf([exact(1)]), RangeError);
});

test('the verdict is what the bounds prove: faster, no faster, or closer than the instrument times', () => {
  const of = (lo, hi) => answer({ lo, hi }, { lo, hi }, { lo, hi });
  // A 150 ms poll (a loaded runner): 174 against 324 ms. The poll's 150 ms is
  // not added to the faster frame's upper bound, which would say "no faster
  // here"; the bounds say the frames cannot be told apart.
  assert.equal(verdictOf(of(174, 324), of(150, 174)), 'unresolved');
  // Resolved by a finer instrument, the same frames are faster.
  assert.equal(verdictOf(of(320, 324), of(150, 154)), 'faster');
  // Exact frames are never unresolved: 210 against 60 is faster, 60
  // against 60 is not.
  assert.equal(verdictOf(answer(exact(210), exact(210), exact(211)), answer(exact(60), exact(60), exact(60))), 'faster');
  assert.equal(verdictOf(answer(exact(60), exact(60), exact(60)), answer(exact(60), exact(60), exact(60))), 'not-faster');
  // A gain within the proven spread is no gain.
  assert.equal(verdictOf(answer(exact(438), exact(441), exact(445)), answer(exact(436), exact(437), exact(439))), 'not-faster');
  // Faster, and yet not worth the cells left out: a tenth less, or a third
  // less. Half the time is, and so is any frame within the budget.
  const flat = ms => answer(exact(ms), exact(ms), exact(ms));
  assert.equal(verdictOf(flat(105), flat(96)), 'too-little');
  assert.equal(verdictOf(flat(294), flat(193)), 'too-little');
  assert.equal(verdictOf(flat(294), flat(147)), 'faster');
  assert.equal(verdictOf(flat(45), flat(33)), 'faster');
  // Polls 8 ms apart: 68 against 65 ms within one interval is not faster
  // (culling would be kept for 120 cells), and frames proven the same are no faster.
  assert.equal(verdictOf(of(60, 68), of(57, 65)), 'unresolved');
  assert.equal(verdictOf(of(66, 68), of(66, 68)), 'unresolved', 'alike within one interval: either may be the faster');
});

test('too slow is the whole frame proven over the budget, whichever share makes it so', () => {
  const { cost, frame, reports, requested } = harness();
  // 50 ms of the page's own code, 1 ms of GPU: a renderer that draws within
  // the page's calls, or a page busy with other work.
  cost.arm();
  while (cost.isArmed()) frame(1, { cpuMs: 50 });
  assert.equal(reports.length, 1);
  assert.equal(reports[0].frame.lo, 50);
  // A frame of 45 ms last seen unfinished after 25 may lie under the budget:
  // it is not proven over it. Looked at each millisecond, it is.
  const asked = requested.length;
  cost.arm();
  frame(45, { pollMs: 25 });
  assert.deepEqual([cost.isArmed(), requested.length, reports.length], [false, asked, 1]);
  cost.arm();
  frame(45);
  assert.deepEqual([cost.isArmed(), requested.length], [true, asked + 1]);
});

test('a slow frame of every cell is reported once, with the cheapest of three frames', () => {
  const { cost, frame, reports, gl, requested } = harness();
  cost.arm();
  frame(400); // the first frame: stores uploaded, programs linked
  frame(120);
  frame(130);
  assert.equal(reports.length, 1);
  // Polled a millisecond apart at first, then an eighth of the frame's age
  // apart: the frame of 120 ms is bounded within an eighth of it.
  const { lo, hi } = reports[0].frame;
  assert.ok(lo < 120 && hi >= 120 && hi - lo <= 120 / 8, `bounded within an eighth: ${lo} to ${hi}`);
  assert.equal(gl.fences.length, 3, 'one fence a frame: none was replaced');
  assert.equal(requested.length, 2, 'each sample but the last asks for the next frame');
  assert.equal(cost.isArmed(), false, 'answered: not measured again until armed');
  frame(500);
  assert.equal(reports.length, 1);
  assert.equal(gl.deleted, 3, 'every fence is deleted');
});

test('one frame of every cell within the budget is the answer: nothing is reported, and no frame is asked for', () => {
  const { cost, frame, reports, requested } = harness();
  cost.arm();
  frame(4);
  assert.equal(cost.isArmed(), false);
  assert.equal(requested.length, 0);
  // One slow frame among fast ones (a stall) does not count.
  cost.arm();
  frame(200);
  assert.equal(requested.length, 1);
  frame(5);
  assert.equal(cost.isArmed(), false);
  assert.equal(requested.length, 1);
  assert.deepEqual(reports, []);
});

test('only frames that draw every cell of every pane are sampled, and nothing before arming', () => {
  const { cost, frame, reports, gl } = harness();
  frame(200);
  assert.equal(gl.fences.length, 0, 'not armed: no fence');
  cost.arm();
  frame(200, { eligible: false });
  frame(200, { eligible: false });
  assert.equal(gl.fences.length, 0, 'a reduced level is not a frame of every cell');
  frame(200);
  frame(200);
  frame(200);
  assert.equal(reports.length, 1);
  assert.equal(gl.flushes, 0, 'a sampled frame is presented, which sends its commands: its fence adds no flush');
  // A frame that kept the canvas (a retained settle frame) is not presented:
  // nothing else sends its fence, which is flushed once where it is placed.
  cost.arm();
  frame(200, { presented: false });
  assert.equal(gl.flushes, 1);
});

test('one sample at a time; a lost context drops it without a GL call', () => {
  const { cost, gl, tasks, reports } = harness();
  cost.arm();
  cost.frameStarted(0);
  cost.frameEnded(true);
  cost.frameStarted(1);
  cost.frameEnded(true);
  assert.equal(gl.fences.length, 1);
  gl.lost = true;
  cost.handleContextLost();
  for (const task of tasks.splice(0, tasks.length)) task.callback();
  assert.equal(gl.deleted, 0);
  assert.deepEqual(reports, []);
  // Re-armed on the restored context, it measures again.
  gl.lost = false;
  cost.arm();
  assert.equal(cost.isArmed(), true);
});

test('turning levels of detail on ends the opening\'s measurement until the next arms it', () => {
  const { cost, frame, reports, gl } = harness();
  cost.arm();
  frame(200);
  cost.disarm();
  frame(200);
  frame(200);
  assert.deepEqual(reports, []);
  assert.equal(cost.isArmed(), false);
  cost.arm();
  for (let index = 0; index < 3; index++) frame(200);
  assert.equal(reports.length, 1);
  assert.equal(gl.deleted, 4, 'the fence pending when it was turned on is deleted too');
});

test('the automatic choice is verified against the frames of every cell', () => {
  const { cost, frame, reports, verified } = harness();
  cost.arm();
  frame(440); frame(438); frame(445);
  const within = ({ lo, hi }, ms) => lo < ms && hi >= ms && hi - lo <= ms / 8;
  assert.ok(within(reports[0].frame, 438), JSON.stringify(reports[0].frame));
  // Turning levels of detail on ends the opening's first measurement…
  cost.disarm();
  // …and the controls ask for its frames to be verified.
  cost.verify();
  assert.equal(cost.phase(), 'verify');
  frame(721); frame(730); frame(725);
  assert.equal(verified.at(-1).verdict, 'not-faster');
  assert.ok(within(verified.at(-1).answer.frame, 721), JSON.stringify(verified.at(-1).answer.frame));
  assert.deepEqual(verified.at(-1).full.frame, reports[0].frame);
  assert.equal(cost.isArmed(), false);
  // A gain of 1 to 3 ms, polled an eighth of the frame's age apart: closer
  // than the polls can tell apart.
  cost.verify();
  frame(436); frame(439); frame(437);
  assert.equal(verified.at(-1).verdict, 'unresolved');
  // A dear sample (a stall, uploads) is no spread: 67 ms against 438 is faster.
  cost.verify();
  frame(400); frame(67); frame(69);
  assert.equal(verified.at(-1).verdict, 'faster');
  cost.verify();
  frame(263); frame(265); frame(264);
  assert.equal(verified.at(-1).verdict, 'too-little');
});

test('where frames are slow whatever the cells, no framing is tried again; an answer stands for the frames it was measured on', () => {
  const flat = ms => answer(exact(ms), exact(ms), exact(ms));
  // 12,000 cells on a renderer without a GPU: 105 ms, and 96 ms with 2,000 of
  // them. A frame of no cells would take 94.2 ms.
  assert.ok(Math.abs(fixedShareOf(flat(105), flat(96), { drawn: 2000, all: 12_000 }) - 94.2) < 1e-9);
  // 560,000 cells: 352 ms, and 103 ms with 87,000: the cells are what is slow.
  assert.ok(fixedShareOf(flat(352), flat(103), { drawn: 87_000, all: 560_000 }) < 60);
  assert.equal(fixedShareOf(flat(438), flat(721), { drawn: 1000, all: 1000 }), 0, 'every cell drawn: another framing may draw fewer');

  const { cost, frame, made, reports, verified, known } = harness({ timer: true });
  const measure = (full, chosen, drawn) => {
    cost.arm();
    for (let index = 0; index < 3; index++) frame(full, { cells: { drawn: 12_000, all: 12_000 } });
    cost.disarm();
    cost.verify();
    for (let index = 0; index < 3; index++) frame(chosen, { cells: { drawn, all: 12_000 } });
    return verified.at(-1);
  };
  assert.equal(cost.known(), null);
  assert.deepEqual([measure(105, 96, 2000)].map(({ verdict, hopeless }) => ({ verdict, hopeless })), [{ verdict: 'too-little', hopeless: true }]);
  assert.equal(cost.known(), verified.at(-1));
  // Frames made of something else (another dimension) are not known.
  made.of = '2-D';
  assert.equal(cost.known(), null);
  const flatView = measure(105, 110, 12_000);
  assert.deepEqual([flatView.verdict, flatView.hopeless], ['not-faster', false], 'zoomed in, this view may still gain');
  made.of = '3-D';
  assert.equal(cost.known().verdict, 'too-little');
  cost.forget();
  assert.equal(cost.known(), null, 'other cells: measured afresh');

  // What every such frame takes is kept: of other cells, drawn in little more,
  // that is the answer, and the choice is not tried.
  const open = (cells, full) => {
    made.cells = cells;
    cost.arm();
    while (cost.phase() === 'full') frame(full);
  };
  const tried = reports.length;
  open(9000, 100);
  assert.equal(reports.length, tried);
  assert.deepEqual([known.length, known[0].verdict, known[0].hopeless, known[0].tried], [1, 'too-little', true, false]);
  assert.ok(Math.abs(known[0].answer.frame.lo - 94.2) < 1e-9 && known[0].answer.frame.hi === 100, JSON.stringify(known[0].answer.frame));
  assert.equal(cost.known(), known[0], 'and another framing asks for nothing');
  // Cells that take most of the frame are tried, and so are frames of another make-up.
  open(560_000, 352);
  assert.equal(reports.length, tried + 1);
  made.of = '2-D, antialiased';
  open(9000, 100);
  assert.equal(reports.length, tried + 2);
  made.of = '3-D';
  // A whole frame shorter than the share kept: that was of a busier machine.
  open(8000, 60);
  assert.equal(reports.length, tried + 3);
  // Another GPU after a lost context: nothing is known of it.
  cost.handleContextLost();
  open(9000, 100);
  assert.equal(reports.length, tried + 4);
  assert.equal(known.length, 1);
});

test('frames of every cell measured slow, though a part of them says they are not, are measured once more', () => {
  const exactly = ms => answer(exact(ms), exact(ms), exact(ms));
  // 20 M cells: 46 ms while the GPU ran at its idle clock, 1 ms with 3 M of
  // them: at most 6.5 ms for all.
  assert.equal(refutes(exactly(1), { drawn: 3_078_660, all: 20_000_000 }), true);
  assert.equal(refutes(exactly(103), { drawn: 86_658, all: 560_646 }), false);
  const { cost, frame, verified } = harness({ timer: true });
  const measure = () => {
    cost.arm();
    for (let index = 0; index < 3; index++) frame(46, { cells: { drawn: 700, all: 700 } });
    cost.disarm();
    cost.verify();
    for (let index = 0; index < 3; index++) frame(1, { cells: { drawn: 100, all: 700 } });
    return verified.at(-1).verdict;
  };
  assert.equal(measure(), 'refuted');
  assert.equal(measure(), 'faster', 'measured slow twice: the choice stands');
});

test('a late poll leaves the verdict unresolved, never "no faster" for a frame proven faster by less than the poll', () => {
  const { cost, frame, verified } = harness();
  // Polled every 150 ms (a loaded runner): the frames of every cell were
  // last seen unfinished at 150 or 300 ms and done by 324.
  cost.arm();
  frame(324, { pollMs: 150 }); frame(324, { pollMs: 150 }); frame(324, { pollMs: 150 });
  cost.disarm();
  cost.verify();
  frame(174, { pollMs: 150 }); frame(174, { pollMs: 150 }); frame(174, { pollMs: 150 });
  assert.equal(verified.at(-1).verdict, 'too-little', 'done by 174 ms against unfinished at 300 ms: proven faster, though not twice as fast');
  cost.verify();
  frame(310, { pollMs: 150 }); frame(310, { pollMs: 150 }); frame(310, { pollMs: 150 });
  assert.equal(verified.at(-1).verdict, 'unresolved', 'done by 310 ms against unfinished at 300: the bounds overlap');
});

test('a fence the page could not look at within the budget is no sample: the frames after it are read by waiting for them', () => {
  const { cost, frame, made, reports, verified, gl, requested } = harness();
  // What the viewer's frame left bound, put back after each read.
  gl.bound.read = 'scene target';
  gl.bound.pack = 'pack buffer';
  // A renderer that draws while it holds the page's thread (CI's
  // SwiftShader): no task runs until the GPU is done, so a fence is first
  // polled seconds late, already passed, which bounds nothing from below.
  cost.arm();
  frame(1400, { heldMs: 1400 });
  assert.equal(gl.reads, 0);
  assert.equal(requested.length, 1, 'no sample: the next frame is asked for');
  frame(1400, { heldMs: 1400 });
  frame(1420, { heldMs: 1420 });
  frame(1410, { heldMs: 1410 });
  assert.equal(reports.length, 1);
  // Exact to what a read takes: done by the read's return, running until
  // that less a read's time.
  assert.deepEqual(reports[0].frame, { lo: 1400, hi: 1400 + READ_MS });
  assert.equal(gl.reads, 6, 'two reads a frame, the frame\'s and the read\'s own time');
  assert.equal(gl.fences.length, 1, 'no fence once frames are read');
  assert.deepEqual(gl.bound, { read: 'scene target', pack: 'pack buffer' });
  // The choice is verified the same way: its frames, read, are faster.
  cost.disarm();
  cost.verify();
  frame(400, { heldMs: 400 }); frame(410, { heldMs: 410 }); frame(405, { heldMs: 405 });
  assert.equal(verified.at(-1).verdict, 'faster');
  assert.deepEqual(verified.at(-1).answer.frame, { lo: 400, hi: 400 + READ_MS });
  // A frame that kept the canvas is read too: a read waits for every command
  // before it, whatever it drew into.
  cost.verify();
  frame(400, { heldMs: 400, presented: false });
  assert.equal(gl.reads, 12);

  // The next opening knows such a renderer: its first frame is read already.
  cost.arm();
  const asked = requested.length;
  frame(1400, { heldMs: 1400 }); frame(1410, { heldMs: 1410 }); frame(1420, { heldMs: 1420 });
  assert.equal(reports.length, 2);
  assert.equal(requested.length, asked + 2);
  assert.equal(gl.fences.length, 1);

  // Other cells: their first frame carries their uploads and is not waited for.
  cost.forget();
  cost.arm();
  const read = gl.reads;
  frame(2600, { heldMs: 2600 });
  assert.deepEqual([gl.reads, gl.fences.length, requested.length], [read, 1, asked + 3], 'no sample: the next frame is asked for');
  frame(1400, { heldMs: 1400 }); frame(1410, { heldMs: 1410 }); frame(1420, { heldMs: 1420 });
  assert.equal(gl.reads, read + 6);
  assert.deepEqual(reports[2].frame, { lo: 1400, hi: 1400 + READ_MS });

  // A page held by other work (a long task) after a fast frame is not a slow
  // GPU: read, the frame is fast, nothing is turned on, and the opening after
  // it starts with a fence again.
  cost.arm();
  frame(4, { heldMs: 150 });
  assert.equal(cost.isArmed(), false, 'answered');
  cost.arm();
  frame(4, { heldMs: 150 });
  assert.equal(gl.fences.length, 2);
  frame(4, { heldMs: 150 });
  assert.equal(cost.isArmed(), false, 'answered');
  assert.equal(reports.length, 3, 'nothing more is reported');

  // A renderer that draws within the page's own calls (WebKit on Linux): the
  // drawing is over at the frame's last command, and the page goes on
  // presenting it, so the fence is found passed late and a read returns at
  // once. The frame's time is the page's share.
  made.of = 'another renderer';
  cost.arm();
  for (const ms of [745, 418, 420, 425]) frame(ms, { cpuMs: ms, heldMs: 129 });
  assert.equal(reports.length, 4);
  assert.deepEqual(reports[3].frame, { lo: 418, hi: 418 + READ_MS });
  cost.disarm();
  cost.verify();
  for (const ms of [120, 118, 121]) frame(ms, { cpuMs: ms, heldMs: 60 });
  assert.equal(verified.at(-1).verdict, 'faster');
});

test('an opening whose first frames disagree takes more, so their one-off work is no variation the choice must beat', () => {
  const { cost, frame, reports, verified, requested } = harness();
  // A software renderer's opening: two of the first three frames carry
  // uploads and compiles. Their distance from the third would be the
  // variation a gain must beat, and a choice three times faster measured
  // no faster.
  cost.arm();
  frame(473); frame(218); frame(430);
  assert.equal(reports.length, 0, 'the two cheapest disagree: one more frame');
  assert.equal(requested.length, 3);
  frame(225);
  assert.equal(reports.length, 1);
  assert.ok(reports[0].spread <= 225 / 8, `confirmed: ${reports[0].spread}`);
  cost.disarm();
  cost.verify();
  frame(92); frame(90); frame(94);
  assert.equal(verified.at(-1).verdict, 'faster');
  // Frames that never agree: at most twice as many, then the answer they give.
  cost.arm();
  for (const ms of [900, 700, 540, 420, 320, 240]) frame(ms);
  assert.equal(reports.length, 2);
  assert.ok(reports[1].frame.lo < 240 && reports[1].frame.hi >= 240, JSON.stringify(reports[1].frame));
  // A fast opening is answered in one, however its frames vary: nothing
  // would be turned on.
  cost.arm();
  frame(20);
  assert.equal(cost.isArmed(), false);
  assert.equal(reports.length, 2);
  // A choice's frames that disagree (its trees adopted, its order gathered)
  // are confirmed the same way before it is called no faster.
  cost.arm();
  frame(300); frame(302); frame(301);
  cost.disarm();
  cost.verify();
  frame(420); frame(130); frame(330);
  assert.equal(verified.length, 1, 'the two cheapest disagree: one more frame');
  frame(135);
  assert.equal(verified.at(-1).verdict, 'faster');
});

test('frames of a busy machine are asked for only while what lies between them could turn the answer', () => {
  const { cost, frame, made, reports, verified, requested } = harness({ timer: true });
  const opens = (...full) => {
    made.of = `${full}`;
    requested.length = 0;
    cost.arm();
    for (const ms of full) frame(ms);
    assert.equal(cost.isArmed(), false, `answered by ${full}`);
    return requested.length + 1;
  };
  // A choice worth it brings 60 ms into the budget: frames 20 ms apart hide none, frames 40 ms apart might.
  assert.equal(opens(60, 80), 2);
  assert.equal(opens(60, 100, 65), 3);
  // Close to the budget little is to be saved, and little may lie between them.
  assert.equal(opens(40, 48, 44), 3);
  assert.equal(opens(40, 41), 2);
  // Shorter one after the other: the opening's one-off work, not the frames' own time.
  assert.equal(opens(90, 60, 62), 3);
  // So long that a choice is judged by half of them: three, and more until two agree.
  assert.equal(opens(230, 231, 232), 3);
  assert.equal(opens(230, 378, 291, 240), 4);
  assert.deepEqual(reports.map(({ frame: { lo } }) => lo), [60, 60, 40, 40, 60, 230, 230]);
  // The chosen frames: too long by more than lies between them, or fast enough.
  cost.disarm();
  cost.verify();
  requested.length = 0;
  frame(171); frame(200);
  assert.deepEqual([verified.at(-1).verdict, requested.length], ['too-little', 1]);
  cost.verify();
  frame(90); frame(70);
  assert.equal(verified.at(-1).verdict, 'faster');
  // Just too long, and as far apart: one more may say otherwise.
  cost.verify();
  requested.length = 0;
  frame(130); frame(160); frame(60);
  assert.deepEqual([verified.at(-1).verdict, requested.length], ['faster', 2]);
});

test('nothing is verified without an answer of the frames of every cell', () => {
  const { cost, frame, verified } = harness();
  cost.verify();
  assert.equal(cost.isArmed(), false);
  frame(100); frame(100); frame(100);
  assert.deepEqual(verified, []);
});

test('the GPU timer measures each frame exactly, around its commands, wherever it is read', () => {
  const { cost, frame, reports, verified, gl } = harness({ timer: true });
  cost.arm();
  // Read 150 ms late: the timer's answer is still exact.
  frame(210, { pollMs: 150, cpuMs: 4 }); frame(211, { pollMs: 150, cpuMs: 4 }); frame(212, { pollMs: 150, cpuMs: 4 });
  assert.equal(gl.fences.length, 0, 'no fence where the GPU is timed');
  assert.deepEqual(reports[0].frame, { lo: 210, hi: 210 });
  assert.equal(reports[0].spread, 1);
  cost.disarm();
  cost.verify();
  frame(60, { pollMs: 150, cpuMs: 4 }); frame(60, { pollMs: 150, cpuMs: 4 }); frame(60, { pollMs: 150, cpuMs: 4 });
  assert.equal(verified.at(-1).verdict, 'faster');
  // Drawn within the page's own calls: the GPU's 1 ms is not the frame's.
  cost.arm();
  frame(1, { cpuMs: 50 }); frame(1, { cpuMs: 50 }); frame(1, { cpuMs: 50 });
  assert.deepEqual(reports[1].frame, { lo: 50, hi: 50 });
  // Fewer cells take the page less time, or none less where its time goes to
  // other work: the frames drawn with the choice say which.
  cost.disarm();
  cost.verify();
  frame(1, { cpuMs: 20 }); frame(1, { cpuMs: 20 }); frame(1, { cpuMs: 20 });
  assert.equal(verified.at(-1).verdict, 'faster');
  cost.verify();
  frame(1, { cpuMs: 50 }); frame(1, { cpuMs: 50 }); frame(1, { cpuMs: 50 });
  assert.equal(verified.at(-1).verdict, 'not-faster');
  assert.equal(gl.deletedQueries, 11, 'every query is given back');
  assert.equal(gl.active, null);
});

test('a disjoint timer reading is no sample, and another frame is asked for', () => {
  const { cost, frame, reports, gl, requested } = harness({ timer: true });
  cost.arm();
  gl.disjoint = true;
  frame(200);
  assert.equal(requested.length, 1);
  gl.disjoint = false;
  frame(200); frame(200);
  assert.deepEqual(reports, []);
  frame(200);
  assert.equal(reports.length, 1);
});

test('a frame opened for the timer and not drawn, or no longer measured, ends its query', () => {
  const { cost, gl } = harness({ timer: true });
  cost.arm();
  cost.frameStarted(0);
  assert.notEqual(gl.active, null);
  cost.frameEnded(false);
  assert.equal(gl.active, null, 'a frame that failed is no sample, and its query is closed');
  cost.frameStarted(1);
  cost.disarm();
  assert.equal(gl.active, null, 'disarmed mid-frame: closed');
  cost.arm();
  cost.frameStarted(2);
  cost.arm();
  assert.equal(gl.active, null, 'armed afresh mid-frame: closed');
  cost.frameStarted(3);
  cost.frameStarted(4);
  assert.equal(gl.queries.filter(query => !query.ended).length, 1, 'one open frame at a time');
});

test('a frame begun while another owner\'s timer query is open is measured by its fence', () => {
  const { cost, frame, reports, gl } = harness({ timer: true });
  // The benchmark's pass profiler times a pass that runs on into the frame
  // (`app/ui/modules/benchmark/pass-profiler.js`): queries cannot nest.
  const other = gl.createQuery();
  gl.beginQuery(0x88bf, other);
  cost.arm();
  frame(200); frame(200); frame(200);
  assert.equal(gl.active, other, 'the other query is left open');
  assert.equal(gl.fences.length, 3);
  assert.equal(reports.length, 1);
});

test('the viewer arms a measurement only once what it measures is committed, and asks for its frame', async t => {
  const { viewerInNode } = await import('./helpers/viewer-in-node.mjs');
  const { HighPerfRenderer } = await import('../assets/js/rendering/high-perf-renderer.js');
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  const phase = () => viewer.getFrameScheduleState().frameCostPhase;
  /** Run frames and their fence polls until the measurement and the loop are done. */
  const measure = async () => {
    for (let frame = 0; frame < 60 && (harness.frames.size > 0 || phase() !== null); frame++) {
      harness.frame();
      await harness.tasks();
    }
    assert.equal(phase(), null, 'the measurement ends');
  };
  viewer.start();
  await measure();
  // A publication of cells: measured, and its frame asked for at once; the
  // scene is not settled while it is. The opening's view holds every cell, and
  // these are more than the coarsest level of detail, which could draw fewer.
  const { positions } = harness.publishCells(1_200, 3);
  assert.equal(phase(), 'full');
  assert.equal(harness.frames.size, 1);
  // The loop's own frames run out while the sampled frame's fence is awaited
  // (the GPU still runs it): the scene is not settled, since the measurement
  // asks for its next frame when the fence passes.
  harness.context.setGpuBusy(true);
  for (let frame = 0; frame < 30 && harness.frames.size > 0; frame++) harness.frame();
  assert.equal(phase(), 'full');
  assert.equal(viewer.getFrameScheduleState().settled, false);
  harness.context.setGpuBusy(false);
  await measure();
  assert.equal(viewer.getFrameScheduleState().settled, true);
  // A measurement the render controls ask for on a still scene asks for its
  // frame at once: a culled framing (the camera inside the cells) has fewer
  // cells to draw, so it is measured.
  const inside = viewer.getCameraState();
  inside.orbit.radius = 0.05;
  viewer.setCameraState(inside);
  await measure();
  viewer.measureFullDetailFrameCost();
  assert.equal(phase(), 'full');
  await harness.tasks();
  assert.equal(harness.frames.size, 1, 'the measured frame is asked for');
  await measure();

  // A publication that failed changed nothing, so nothing is measured.
  const loadData = HighPerfRenderer.prototype.loadData;
  HighPerfRenderer.prototype.loadData = () => { throw new Error('the GPU refused the stores'); };
  try {
    assert.throws(() => harness.publishCells(900, 3), /refused/);
  } finally {
    HighPerfRenderer.prototype.loadData = loadData;
  }
  assert.equal(phase(), null);

  // The 1,200 cells were never measured too slow, so nothing was answered of
  // them: another representation of them is measured, once the renderer has
  // it (its
  // upload's deferred check asks for a callback of its own).
  viewer.updatePositions(positions.map(value => -value), 3);
  assert.equal(phase(), 'full');
  assert.equal(viewer.getFrameScheduleState().frameArmed, true);
  await measure();
  const updatePositions = HighPerfRenderer.prototype.updatePositions;
  HighPerfRenderer.prototype.updatePositions = () => { throw new Error('the GPU refused the positions'); };
  try {
    assert.throws(() => viewer.updatePositions(new Float32Array(positions), 3), /refused/);
  } finally {
    HighPerfRenderer.prototype.updatePositions = updatePositions;
  }
  assert.equal(phase(), null);

  // A restored context: measured once the viewer takes changes again.
  harness.canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  assert.equal(phase(), null);
  harness.canvas.dispatchEvent({ type: 'webglcontextrestored', preventDefault() {} });
  assert.equal(phase(), 'full');
});

test('the smoke cloud\'s frames are no measure of every cell: an opening measured in that look waits for the points', async t => {
  const { viewerInNode } = await import('./helpers/viewer-in-node.mjs');
  const harness = await viewerInNode(t, { extensions: ['EXT_color_buffer_float', 'OES_texture_float_linear', 'EXT_float_blend'] });
  const { viewer, gl } = harness;
  const cells = 400_000;
  const { positions, colors } = harness.publishCells(cells, 3);
  viewer.buildSmokeVolumeGPU(positions, {
    colors, dimension: 3, gridSize: 32, gamma: 0.7,
    visibility: { alpha: new Uint8Array(cells).fill(1), outlierQuantiles: null, outlierThreshold: null },
  });
  viewer.setSmokeParams({ animationSpeed: 0 });
  viewer.start();
  const run = async frames => {
    for (let frame = 0; frame < frames; frame++) {
      harness.frame();
      await harness.tasks();
      harness.advance(5);
    }
  };
  await run(20);
  const events = [];
  viewer.onFullDetailFrameCost(event => events.push(event.kind));
  viewer.measureFullDetailFrameCost();
  assert.deepEqual(events, ['measuring']);
  // The smoke is chosen while its opening is measured, and each frame of the
  // cloud holds the page 100 ms.
  viewer.setRenderMode('smoke');
  const { drawArrays } = gl;
  gl.drawArrays = function (...args) {
    if (args[0] === gl.TRIANGLES) harness.advance(100);
    return Reflect.apply(drawArrays, this, args);
  };
  for (let frame = 0; frame < 400 && !viewer.hasSmokeNoiseTextures(); frame++) await run(1);
  viewer.measureFullDetailFrameCost();
  await run(30);
  assert.deepEqual(events, ['measuring', 'measuring'], 'nothing is answered of the cloud');
  assert.equal(viewer.getFrameScheduleState().settled, true, 'and nothing is owed');
  // Back to points, which take as long.
  gl.drawArrays = function (...args) {
    if (args[0] === gl.POINTS) harness.advance(100);
    return Reflect.apply(drawArrays, this, args);
  };
  viewer.setRenderMode('points');
  await run(30);
  assert.deepEqual(events, ['measuring', 'measuring', 'measuring', 'too-slow'], 'the points are measured once they are drawn');
  assert.equal(viewer.getFrameScheduleState().frameCostPhase, null);
});

test('an embedding of a dimension measured before says that answer again, and asks for no frame to measure it', async t => {
  const { viewerInNode } = await import('./helpers/viewer-in-node.mjs');
  const harness = await viewerInNode(t);
  const { viewer, gl } = harness;
  const { positions } = harness.publishCells(400_000, 3, 'X_3d');
  viewer.start();
  const run = async frames => {
    for (let frame = 0; frame < frames; frame++) {
      harness.frame();
      await harness.tasks();
      harness.advance(5);
    }
  };
  await run(30);
  // Every frame of points holds the page 100 ms, however few they are.
  const { drawArrays } = gl;
  gl.drawArrays = function (...args) {
    if (args[0] === gl.POINTS) harness.advance(100);
    return Reflect.apply(drawArrays, this, args);
  };
  // What the render controls do with the reports.
  const events = [];
  viewer.onFullDetailFrameCost(({ kind, verdict, hopeless }) => {
    events.push(verdict === undefined ? kind : `${kind} ${verdict}${hopeless ? ', hopeless' : ''}`);
    if (kind === 'too-slow') {
      viewer.setAdaptiveLOD(true);
      viewer.verifyFullDetailFrameCost();
    } else if (kind !== 'nothing-fewer') {
      viewer.setAdaptiveLOD(false);
    }
  });
  const show = async (dimension, layoutKey) => {
    events.length = 0;
    viewer.updatePositions(dimension === 3 ? positions : new Float32Array(positions.subarray(0, 800_000)), dimension, layoutKey);
    viewer.setViewEmbedding('live', { dimension, layoutKey });
    await run(40);
    return [...events];
  };
  const measured = ['measuring', 'too-slow', 'verified not-faster, hopeless'];
  assert.deepEqual(await show(2, 'X_2d'), measured);
  assert.deepEqual(await show(3, 'X_3d'), measured, 'the first opening was measured while frames were fast');
  assert.deepEqual(await show(2, 'X_2d'), ['known not-faster, hopeless']);
  assert.deepEqual(await show(3, 'X_other'), ['known not-faster, hopeless'], 'another layout of the same dimension');
  // A view kept, shown beside the live one and taken away before the next frame, as a jump in the history does: the
  // frame shown still has its pane, and the live view's next embedding is asked about the panes that are left.
  viewer.setViewLayout('grid', 'live');
  for (const [dimension, layoutKey] of [[2, 'X_2d'], [3, 'X_3d']]) {
    const kept = harness.keepView();
    await run(40);
    assert.equal(viewer.getPresentedLayout().panes.length, 2);
    viewer.removeSnapshotView(kept);
    assert.deepEqual(await show(dimension, layoutKey), ['known not-faster, hopeless']);
  }
  // Antialiased otherwise than when it was measured: not known after all.
  viewer.setAntialiasing(!viewer.getAntialiasing());
  assert.deepEqual(await show(2, 'X_2d'), ['known not-faster, hopeless', ...measured]);
  // Other cells: nothing is known of them.
  events.length = 0;
  harness.publishCells(300_000, 3, 'X_3d');
  await run(40);
  assert.deepEqual(events, measured);
  // Frames of this make-up take as long whatever they draw: known of the next cells.
  events.length = 0;
  harness.publishCells(200_000, 3, 'X_3d');
  await run(40);
  assert.deepEqual(events, ['measuring', 'known too-little, hopeless']);
});

test('a frame only the measurement needs waits until the page is idle, and one drawn for the person takes its place', async t => {
  const { viewerInNode } = await import('./helpers/viewer-in-node.mjs');
  const idle = [];
  globalThis.requestIdleCallback = callback => idle.push(callback);
  globalThis.cancelIdleCallback = handle => { idle[handle - 1] = null; };
  t.after(() => {
    delete globalThis.requestIdleCallback;
    delete globalThis.cancelIdleCallback;
  });
  const harness = await viewerInNode(t);
  const { viewer, gl } = harness;
  let drewCells = false;
  const { drawArrays } = gl;
  gl.drawArrays = function (...args) {
    if (args[0] === gl.POINTS) {
      harness.advance(100);
      drewCells = true;
    }
    return Reflect.apply(drawArrays, this, args);
  };
  /** Run what is armed until the loop rests, and say how many frames drew the cells. */
  const rest = async () => {
    let drawn = 0;
    for (let frame = 0; frame < 40 && harness.frames.size > 0; frame++) {
      drewCells = false;
      harness.frame();
      if (drewCells) drawn += 1;
      await harness.tasks();
      harness.advance(5);
    }
    assert.equal(harness.frames.size, 0, 'the loop rests');
    return drawn;
  };
  const beIdle = () => { for (const callback of idle.splice(0)) callback?.(); };
  const events = [];
  viewer.onFullDetailFrameCost(({ kind }) => events.push(kind));
  viewer.start();
  await rest();
  beIdle();
  await rest();
  events.length = 0;

  // The opening draws its cells once; the measurement looks at that frame, and asks for no other yet.
  harness.publishCells(400_000, 3, 'X_3d');
  const opening = await rest();
  assert.deepEqual(events, ['measuring']);
  assert.equal(viewer.getFrameScheduleState().frameCostPhase, 'full');
  assert.equal(opening, 1);
  // The page idle: the frames still needed, one at a time.
  let asked = 0;
  while (viewer.getFrameScheduleState().frameCostPhase === 'full') {
    beIdle();
    asked += await rest();
    assert.ok(asked < 10, 'an answer');
  }
  assert.deepEqual(events, ['measuring', 'too-slow']);

  // Again, and the person turns the view before the page is ever idle.
  events.length = 0;
  harness.publishCells(300_000, 3, 'X_3d');
  await rest();
  const camera = viewer.getCameraState();
  for (let turn = 1; turn <= asked; turn++) {
    camera.orbit.theta += 0.1;
    viewer.setCameraState(camera);
    await rest();
  }
  assert.deepEqual(events, ['measuring', 'too-slow'], 'measured on the frames of the turn');
  beIdle();
  assert.equal(await rest(), 0, 'and none is drawn for the measurement after it');
});

/**
 * What the canvas shows, from the calls that drew it: how many points its
 * picture was drawn with, by copy (blit) or by draw.
 */
function canvasWatch(context, gl) {
  const pictures = new Map([[null, 0]]);
  let read = null;
  let draw = null;
  let discards = false;
  let next = 0;
  return () => {
    for (; next < context.calls.length; next++) {
      const [name, ...args] = context.calls[next];
      if (name === 'bindFramebuffer') {
        if (args[0] !== gl.DRAW_FRAMEBUFFER) read = args[1];
        if (args[0] !== gl.READ_FRAMEBUFFER) draw = args[1];
      } else if ((name === 'enable' || name === 'disable') && args[0] === gl.RASTERIZER_DISCARD) {
        discards = name === 'enable';
      } else if (name === 'clear' && (args[0] & gl.COLOR_BUFFER_BIT) !== 0) {
        pictures.set(draw, 0);
      } else if (name === 'drawArrays' && args[0] === gl.POINTS && !discards) {
        pictures.set(draw, (pictures.get(draw) ?? 0) + args[2]);
      } else if (name === 'blitFramebuffer' && (args[8] & gl.COLOR_BUFFER_BIT) !== 0) {
        pictures.set(draw, pictures.get(read) ?? 0);
      }
    }
    return pictures.get(null);
  };
}

for (const antialiased of [false, true]) {
  test(`the frames that try the choice are measured and not seen: the picture changes once, if the choice stays (${antialiased ? 'antialiased' : 'not antialiased'})`, async t => {
    const { viewerInNode } = await import('./helpers/viewer-in-node.mjs');
    const harness = await viewerInNode(t);
    const { viewer, gl, context } = harness;
    viewer.setAntialiasing(antialiased);
    const cells = 400_000;
    // How long a frame holds the page: by its points where the cells are slow.
    let frameMs = () => 0;
    const { drawArrays } = gl;
    gl.drawArrays = function (...args) {
      if (args[0] === gl.POINTS) harness.advance(frameMs(args[2]));
      return Reflect.apply(drawArrays, this, args);
    };
    harness.publishCells(cells, 3, 'X_3d');
    viewer.start();
    const shows = canvasWatch(context, gl);
    const events = [];
    viewer.onFullDetailFrameCost(({ kind, verdict }) => {
      events.push(verdict ?? kind);
      if (kind === 'too-slow') {
        viewer.setAdaptiveLOD(true);
        viewer.verifyFullDetailFrameCost();
      } else if (kind === 'measuring' || verdict === 'not-faster') {
        viewer.setAdaptiveLOD(false);
      }
    });
    /** What was shown after each frame, repeats left out, and how many frames drew fewer cells. */
    const run = async (frames, step = () => {}) => {
      const seen = [];
      let fewer = 0;
      for (let frame = 0; frame < frames; frame++) {
        harness.frame();
        await harness.tasks();
        const shown = shows();
        if (seen.at(-1) !== shown) seen.push(shown);
        if (viewer.getCurrentLODLevel('live') >= 0 && viewer.getRendererStats('live').visiblePoints < cells) fewer += 1;
        step(frame);
        harness.advance(5);
      }
      return { seen, fewer };
    };
    await run(30);
    const open = async (frames, step) => {
      events.length = 0;
      harness.publishCells(cells, 3, 'X_3d');
      return run(frames, step);
    };

    // Fast with fewer: one change of the picture, at the answer.
    frameMs = points => points / 4000;
    const kept = await open(60);
    assert.deepEqual(events, ['measuring', 'too-slow', 'faster']);
    assert.equal(kept.seen.length, 2, `every cell, then the level: ${kept.seen}`);
    assert.equal(kept.seen[0], cells);
    assert.ok(kept.seen[1] < cells);

    // As slow with fewer cells: tried, and every cell stays on the canvas.
    viewer.setAdaptiveLOD(false);
    frameMs = () => 100;
    const refused = await open(60);
    assert.deepEqual(events, ['measuring', 'too-slow', 'not-faster']);
    assert.ok(refused.fewer >= 2, 'frames of fewer cells were drawn and measured');
    assert.deepEqual(refused.seen, [cells]);

    // A change while the choice is tried is shown at once. (Every frame so much
    // longer that the share known of the last ones does not answer it.)
    frameMs = () => 300;
    let changed = false;
    const interrupted = await open(60, () => {
      if (changed || viewer.getFrameScheduleState().frameCostPhase !== 'verify') return;
      changed = true;
      viewer.setPointSize(7);
    });
    assert.equal(changed, true);
    assert.ok(interrupted.seen.some(shown => shown < cells), 'the frame with the change is seen');
    assert.equal(interrupted.seen.at(-1), cells);
    // The last frame is what the viewer draws, not a picture kept.
    assert.equal(viewer.getFrameScheduleState().settled, true);
  });
}
