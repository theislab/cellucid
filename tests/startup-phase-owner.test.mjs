/**
 * The startup owner (`app/startup-phase.js`): each network wait of the start
 * is a step with a deadline that names its phase and its address. That every
 * wait of the real start is such a step is walked in the browser
 * (`browser/startup-failure.spec.mjs`, "a startup request that never answers
 * names its phase and URL", one case for each kind of request).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { STARTUP_STEP_DEADLINE_MS, onStartupStepDeadline } from '../assets/js/utils/startup-step-deadline.js';
import { STARTUP_STALL_CODE, createStartupPhaseOwner } from '../assets/js/app/startup-phase.js';
import { virtualTime } from './helpers/virtual-time.mjs';

function fakeRoot() {
  return { dataset: {} };
}

test('a startup step publishes its phase and returns its result', async () => {
  const root = fakeRoot();
  const startup = createStartupPhaseOwner({ root });
  let received = null;
  const result = await startup.step('catalog', 'https://x.test/datasets.json', signal => {
    received = signal;
    return 'listed';
  });
  assert.equal(result, 'listed');
  assert.equal(root.dataset.startupPhase, 'catalog');
  assert.ok(received instanceof AbortSignal);
  assert.equal(received.aborted, false);
  startup.enter('positions');
  assert.equal(root.dataset.startupPhase, 'positions');
  assert.throws(() => startup.enter('loading'), { code: 'startup-phase-unknown' });
  assert.equal(STARTUP_STEP_DEADLINE_MS, 60_000);
});

test('a start that did not show what it was opened for says why on the root element, in words', () => {
  const root = fakeRoot();
  const startup = createStartupPhaseOwner({ root });
  startup.enter('dataset');
  assert.equal(root.dataset.startupFailure, undefined);
  startup.fail(new Error('The file holds no cells.'));
  assert.equal(root.dataset.startupFailure, 'The file holds no cells.');
  startup.enter('ready');
  assert.equal(root.dataset.startupPhase, 'ready');
});

test('a request that never answers ends at the deadline naming phase and URL', async () => {
  const root = fakeRoot();
  const startup = createStartupPhaseOwner({ root, deadlineMs: 20 });
  let fetchSignal = null;
  await assert.rejects(
    startup.step('health', 'https://x.test/_cellucid/health', signal => {
      fetchSignal = signal;
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }),
    error => {
      assert.equal(error.code, STARTUP_STALL_CODE);
      assert.equal(error.phase, 'health');
      assert.equal(error.target, 'https://x.test/_cellucid/health');
      assert.match(
        error.message,
        /checking the data server: https:\/\/x\.test\/_cellucid\/health did not answer within 0\.02 s/
      );
      return true;
    }
  );
  assert.equal(fetchSignal.aborted, true, 'the stalled request is aborted');
  assert.equal(root.dataset.startupPhase, 'health');
});

test('an operation that ignores its signal is still ended by the deadline', async () => {
  const startup = createStartupPhaseOwner({ root: fakeRoot(), deadlineMs: 20 });
  await assert.rejects(
    startup.step('catalog', 'the sample catalog', () => new Promise(() => {})),
    error => error.code === STARTUP_STALL_CODE && error.phase === 'catalog'
  );
});

test('an ordinary failure is reported as itself, and retire aborts open steps', async () => {
  const startup = createStartupPhaseOwner({ root: fakeRoot() });
  const failure = new Error('catalog answered 404');
  await assert.rejects(
    startup.step('catalog', 'https://x.test/datasets.json', () => {
      throw failure;
    }),
    failure
  );

  let stepSignal = null;
  const pending = startup.step('dataset', 'anndata://x/', signal => {
    stepSignal = signal;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const reason = new Error('startup failed elsewhere');
  await Promise.resolve();
  startup.retire(reason);
  await assert.rejects(pending, reason);
  assert.equal(stepSignal.aborted, true);
});

test('a step that reports progress stalls only when progress stops, however long it takes', async () => {
  // Opening a linked file reads as much as its first view needs, which grows
  // with the file: steady bytes keep it alive past the deadline.
  // On a virtual clock: the progress ticks and the deadline are timers of
  // one clock, so a loaded machine cannot put a tick past the deadline.
  const time = virtualTime();
  const startup = createStartupPhaseOwner({ root: fakeRoot(), deadlineMs: 40, after: time.after });
  const listeners = new Set();
  const progress = onProgress => {
    listeners.add(onProgress);
    return () => listeners.delete(onProgress);
  };
  const tick = () => time.sleep(15);
  const result = await startup.step('catalog', 'zenodo:1', async () => {
    for (let report = 0; report < 8; report += 1) {
      await tick();
      for (const listener of listeners) listener();
    }
    return 'opened';
  }, { progress });
  assert.equal(result, 'opened', '120 ms of work under a 40 ms deadline');
  assert.equal(listeners.size, 0, 'the subscription ends with the step');

  await assert.rejects(
    startup.step('catalog', 'zenodo:2', signal => new Promise((_resolve, reject) => {
      // Progress twice, then silence.
      time.after(15, () => listeners.forEach(listener => listener()));
      time.after(30, () => listeners.forEach(listener => listener()));
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }), { progress }),
    error => error.code === STARTUP_STALL_CODE && error.target === 'zenodo:2'
  );
  await assert.rejects(
    startup.step('catalog', 'x', () => {}, { progress: 'not a subscription' }),
    { code: 'startup-step-progress' }
  );
});

test('waiting on the person stops the deadline; it starts over, whole, once the person answered', async () => {
  // A sign-in window left open for minutes is the person's time, not a
  // request's silence (an open must not fail as "nothing arrived for 60 s"
  // while its owner is still in Google's sign-in window).
  const time = virtualTime();
  const listeners = new Set();
  let waiting = false;
  const personWaits = listener => {
    listeners.add(listener);
    listener(waiting);
    return () => listeners.delete(listener);
  };
  const setWaiting = value => {
    waiting = value;
    for (const listener of listeners) listener(value);
  };
  const startup = createStartupPhaseOwner({ root: fakeRoot(), deadlineMs: 40, after: time.after, personWaits });
  const result = await startup.step('catalog', 'gdrive:1', async () => {
    await time.sleep(30);
    setWaiting(true);
    // Ten deadlines of the person's time.
    await time.sleep(400);
    setWaiting(false);
    // Under one whole deadline after the answer.
    await time.sleep(35);
    return 'opened';
  }, { progress: () => () => {} });
  assert.equal(result, 'opened');
  assert.equal(listeners.size, 0, 'the subscription ends with the step');

  // A step that starts while the person is asked waits for the answer too.
  setWaiting(true);
  const pending = startup.step('catalog', 'gdrive:2', () => new Promise(resolve => time.after(500, () => resolve('signed in'))));
  assert.equal(await pending, 'signed in');
  setWaiting(false);

  // Silence after the answer still stalls, after a whole deadline.
  await assert.rejects(
    startup.step('catalog', 'gdrive:3', signal => new Promise((_resolve, reject) => {
      time.after(10, () => setWaiting(true));
      time.after(100, () => setWaiting(false));
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }), { progress: () => () => {}, doing: 'opening the data link' }),
    error => {
      assert.equal(error.code, STARTUP_STALL_CODE);
      assert.match(error.message, /^Startup stalled while opening the data link: nothing arrived from gdrive:3 for 0\.04 s\.$/);
      return true;
    }
  );
  await assert.rejects(startup.step('catalog', 'x', () => {}, { doing: '' }), { code: 'startup-step-doing' });
});

test('the page waits on the person while a sign-in step, the picker or a choice is open', async () => {
  const { onWaitingOnPerson, whileWaitingOnPerson } = await import('../assets/js/utils/person-wait.js');
  const heard = [];
  const stop = onWaitingOnPerson(waiting => heard.push(waiting));
  let answer;
  const first = whileWaitingOnPerson(new Promise(resolve => {
    answer = resolve;
  }));
  const second = whileWaitingOnPerson(Promise.reject(new Error('declined')));
  await assert.rejects(second, /declined/);
  assert.deepEqual(heard, [false, true], 'one wait is still open');
  answer('picked');
  assert.equal(await first, 'picked');
  await Promise.resolve();
  assert.deepEqual(heard, [false, true, false]);
  stop();
});

test('an opening\'s question to the person is a wait on the person, and the startup owner hears every such wait by itself', async () => {
  const { onWaitingOnPerson, whileWaitingOnPerson } = await import('../assets/js/utils/person-wait.js');
  const { OpeningProgress } = await import('../assets/js/data/opening-progress.js');
  const { TransferLog } = await import('../assets/js/data/transfer-log.js');
  const heard = [];
  const stop = onWaitingOnPerson(waiting => heard.push(waiting));
  try {
    // A file of several objects asks which to open (the sign-in steps and Google's picker are held in
    // source-sign-in-contract): the page waits on the person while it is asked.
    const progress = new OpeningProgress({ log: { subscribe: () => () => {} }, transfers: new TransferLog({ console: null }) });
    const shown = [];
    progress.subscribe(view => shown.push(view));
    const opening = progress.begin({ title: 'objects.rda' });
    const answer = opening.choose({ question: 'Which object?', options: ['a', 'b'] });
    while (!shown.at(-1)?.choice) await new Promise(resolve => setImmediate(resolve));
    assert.equal(heard.at(-1), true, 'asked: the page waits on the person');
    shown.at(-1).choice.choose(1);
    assert.equal(await answer, 1);
    await Promise.resolve();
    assert.equal(heard.at(-1), false, 'answered: no longer waiting');
    opening.end();

    // A startup owner made with no listener of its own listens to the page's waits on the person: ten deadlines
    // of the person's time are not a stall.
    const time = virtualTime();
    const startup = createStartupPhaseOwner({ root: fakeRoot(), deadlineMs: 40, after: time.after });
    const result = await startup.step('catalog', 'gdrive:1', async () => {
      await whileWaitingOnPerson(time.sleep(400));
      return 'signed in';
    });
    assert.equal(result, 'signed in');
  } finally {
    stop();
  }
});

test('a running step deadline is announced as the one measure of the wait', async () => {
  // The opening under way stands its own silence measure down while a step
  // deadline runs (`data/opening-progress.js`), so a stall is reported once.
  const heard = [];
  const stop = onStartupStepDeadline(measuring => heard.push(measuring));
  assert.deepEqual(heard, [false], 'the current state is heard at once');

  const startup = createStartupPhaseOwner({ root: fakeRoot() });
  let release = null;
  const answering = startup.step('catalog', 'https://x.test/datasets.json', () => new Promise(resolve => {
    release = resolve;
  }));
  assert.deepEqual(heard, [false, true], 'from the moment the step waits');
  while (release === null) await Promise.resolve();
  release('listed');
  assert.equal(await answering, 'listed');
  assert.deepEqual(heard, [false, true, false]);

  // A step that stalls, and one whose setup fails, both let go.
  const hurried = createStartupPhaseOwner({ root: fakeRoot(), deadlineMs: 20 });
  await assert.rejects(
    hurried.step('health', 'https://x.test/_cellucid/health', () => new Promise(() => {})),
    error => error.code === STARTUP_STALL_CODE
  );
  assert.deepEqual(heard, [false, true, false, true, false]);
  await assert.rejects(startup.step('health', '', () => null), TypeError);
  assert.deepEqual(heard, [false, true, false, true, false], 'a refused step never measured');

  // Steps that overlap are announced as one measure.
  const releases = [];
  const first = startup.step('catalog', 'https://x.test/a', () => new Promise(resolve => releases.push(resolve)));
  const second = startup.step('session', 'https://x.test/b', () => new Promise(resolve => releases.push(resolve)));
  while (releases.length < 2) await Promise.resolve();
  assert.deepEqual(heard.slice(5), [true]);
  releases[0]();
  await first;
  assert.deepEqual(heard.slice(5), [true], 'still measured by the other step');
  releases[1]();
  await second;
  assert.deepEqual(heard.slice(5), [true, false]);
  stop();
});
