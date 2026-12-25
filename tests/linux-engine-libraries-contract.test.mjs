/**
 * The Linux CI runner's engine libraries are fetched by
 * `scripts/install-linux-engine-libraries.mjs`, not by apt: apt cannot leave
 * a mirror connection that trickles (its timeout fires only on silence).
 * Held here: a transfer under the speed floor
 * is dropped and the package is fetched from the next mirror of the runner's
 * own mirror list, a file whose hash or size differs from the index is never
 * kept, the apt and Playwright outputs the script reads are read right, what
 * an R job has it install is what pak is asked for next, and
 * apt names only the distribution's own sources when the script runs (the
 * script checks it; every workflow job that runs apt moves the rest aside
 * first), so a third-party source on the runner image cannot fail a job.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  asked,
  candidateUris,
  fetchPackage,
  fetchPackages,
  checkDistributionSources,
  fetchWithFloor,
  mirrorListsFrom,
  packageFolder,
  parseMissingPackages,
  parsePrintUris,
} from '../scripts/install-linux-engine-libraries.mjs';
import { evaluate, expand, matrixCells, readWorkflow, runsIn, runsOf } from './helpers/workflow.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BODY = Buffer.from('a Debian package, as far as this test is concerned\n'.repeat(400));
const SHA512 = createHash('sha512').update(BODY).digest('hex');

/**
 * A loopback mirror: `fast` serves the body, `trickle` sends a few bytes a
 * tick and never finishes (it stops short of the body's end and keeps the
 * connection open, so a client that waits it out waits for ever), `corrupt`
 * serves other bytes, `missing` answers 404.
 */
async function mirror(kind) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    if (kind === 'missing') return response.writeHead(404).end();
    response.writeHead(200, { 'content-length': String(BODY.length) });
    if (kind === 'fast') return response.end(BODY);
    if (kind === 'corrupt') return response.end(Buffer.alloc(BODY.length, 0x21));
    let sent = 0;
    const timer = setInterval(() => {
      if (response.destroyed) return clearInterval(timer);
      if (sent + 16 >= BODY.length) return;
      response.write(BODY.subarray(sent, sent + 16));
      sent += 16;
    }, 50);
    response.on('close', () => clearInterval(timer));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/ubuntu/`;
  return { base, requests, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}

function scratch(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-engine-libraries-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const PACKAGE = { uri: '', file: 'libtest_1%3a2.0-1_amd64.deb', size: BODY.length, hash: { algorithm: 'sha512', hex: SHA512 } };
// The trickling mirror sends 320 B/s; the floor is 60 times that. The loopback
// body (20 kB) arrives whole long before one window ends, on any machine.
const FAST_FLOOR = { floor: 20_000, windowMs: 1_500 };

test('a trickling mirror is dropped under the floor and the package comes from the next mirror of the list', async (t) => {
  const slow = await mirror('trickle');
  const fast = await mirror('fast');
  t.after(async () => { await slow.close(); await fast.close(); });
  const dir = scratch(t);
  const lists = mirrorListsFrom('URIs: mirror+file:/etc/apt/apt-mirrors.txt\n', () => `${slow.base}\tpriority:1\n${fast.base}\tpriority:2\n`);
  const uri = `${slow.base}pool/main/t/test/${PACKAGE.file}`;
  const dropped = [];
  // The trickle never ends: that this returns at all is the slow transfer given up, not waited out.
  await fetchPackages([{ ...PACKAGE, uri }], lists, dir, { ...FAST_FLOOR, log: (line) => dropped.push(line) });
  assert.deepEqual(readFileSync(path.join(dir, PACKAGE.file)), BODY);
  assert.ok(dropped[0].includes(slow.base), dropped[0]);
  assert.match(dropped[0], /under the 20 kB\/s floor/);
  assert.equal(slow.requests[0], `/ubuntu/pool/main/t/test/${PACKAGE.file}`);
  assert.equal(fast.requests.at(-1), `/ubuntu/pool/main/t/test/${PACKAGE.file}`);
  assert.equal(existsSync(path.join(dir, 'partial', PACKAGE.file)), false);
});

test('a pause of this process is not taken for a slow link', async (t) => {
  const fast = await mirror('fast');
  t.after(() => fast.close());
  const dir = scratch(t);
  const windowMs = 300;
  const transfer = fetchWithFloor(`${fast.base}pool/x.deb`, path.join(dir, 'x.deb'), { floor: 20_000, windowMs, hash: PACKAGE.hash });
  // The process does not run for over three windows, as on a loaded machine,
  // before the request has even been sent: its watchdog's first tick after
  // the pause comes before any byte is read, and saw a window of nothing.
  const pausedUntil = performance.now() + 3 * windowMs + 100;
  while (performance.now() < pausedUntil) { /* not running */ }
  assert.equal(await transfer, BODY.length);
  assert.deepEqual(readFileSync(path.join(dir, 'x.deb')), BODY);
});

test('a file whose hash or size differs from the index is never kept', async (t) => {
  const corrupt = await mirror('corrupt');
  const fast = await mirror('fast');
  t.after(async () => { await corrupt.close(); await fast.close(); });
  const dir = scratch(t);
  await fetchPackages([{ ...PACKAGE, uri: `${corrupt.base}pool/x.deb` }], mirrorListsFrom('mirror+file:/m.txt', () => `${corrupt.base}\n${fast.base}\n`), dir, FAST_FLOOR);
  assert.deepEqual(readFileSync(path.join(dir, PACKAGE.file)), BODY);

  const only = scratch(t);
  await assert.rejects(
    fetchPackages([{ ...PACKAGE, uri: `${corrupt.base}pool/x.deb` }], [], only, { ...FAST_FLOOR, attempts: 2 }),
    { code: 'apt-fetch-failed' },
  );
  assert.equal(existsSync(path.join(only, PACKAGE.file)), false);
  await assert.rejects(
    fetchPackage({ ...PACKAGE, size: BODY.length + 1 }, [`${fast.base}pool/x.deb`], only, { ...FAST_FLOOR, attempts: 1, hash: null }),
    { code: 'apt-fetch-failed' },
  );
});

test('a second run in one job fetches its packages though apt kept the folder of the first', async (t) => {
  const fast = await mirror('fast');
  t.after(() => fast.close());
  const root = scratch(t);
  const wanted = [{ ...PACKAGE, uri: `${fast.base}pool/x.deb` }];
  const first = packageFolder(root);
  await fetchPackages(wanted, [], first, FAST_FLOOR);
  // As apt leaves it: its own user's.
  chmodSync(path.join(first, 'partial'), 0o000);
  try {
    const second = packageFolder(root);
    await fetchPackages(wanted, [], second, FAST_FLOOR);
    assert.deepEqual(readFileSync(path.join(second, PACKAGE.file)), BODY);
  } finally {
    chmodSync(path.join(first, 'partial'), 0o755);
  }
});

test('a dropped transfer says by its code what dropped it: the speed, the answer, the link, the bytes or the disk', async (t) => {
  const mirrors = {};
  for (const kind of ['trickle', 'missing', 'corrupt', 'fast']) mirrors[kind] = await mirror(kind);
  const gone = await mirror('fast');
  await gone.close();
  t.after(() => Promise.all(Object.values(mirrors).map(each => each.close())));
  const dir = scratch(t);
  const fetched = (base, target = path.join(dir, 'x.deb')) => fetchWithFloor(`${base}pool/x.deb`, target, { ...FAST_FLOOR, hash: PACKAGE.hash });
  await assert.rejects(fetched(mirrors.trickle.base), { code: 'apt-fetch-slow' });
  await assert.rejects(fetched(mirrors.missing.base), { code: 'apt-fetch-status' });
  await assert.rejects(fetched(gone.base), { code: 'apt-fetch-connection' });
  await assert.rejects(fetched(mirrors.corrupt.base), { code: 'apt-fetch-hash' });
  // A folder cannot be written as a file: the disk's refusal, whatever the link did meanwhile.
  await assert.rejects(fetched(mirrors.fast.base, dir), { code: 'apt-fetch-write' });
});

test('candidates follow the runner mirror list for both URI forms apt prints, own mirror first', () => {
  const lists = mirrorListsFrom(
    'Types: deb\nURIs: mirror+file:/etc/apt/apt-mirrors.txt\nSuites: resolute\n# deb mirror+file:/etc/apt/apt-mirrors.txt resolute-updates\n',
    (file) => {
      assert.equal(file, '/etc/apt/apt-mirrors.txt');
      return '# the runner list\nhttp://azure.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n';
    },
  );
  assert.deepEqual(lists, [{ file: '/etc/apt/apt-mirrors.txt', bases: ['http://azure.archive.ubuntu.com/ubuntu/', 'https://archive.ubuntu.com/ubuntu/', 'https://security.ubuntu.com/ubuntu/'] }]);
  const all = ['http://azure.archive.ubuntu.com/ubuntu/pool/a.deb', 'https://archive.ubuntu.com/ubuntu/pool/a.deb', 'https://security.ubuntu.com/ubuntu/pool/a.deb'];
  assert.deepEqual(candidateUris('mirror+file:/etc/apt/apt-mirrors.txt/pool/a.deb', lists), all);
  assert.deepEqual(candidateUris('https://archive.ubuntu.com/ubuntu/pool/a.deb', lists), [all[1], all[0], all[2]]);
  assert.deepEqual(candidateUris('https://packages.microsoft.com/ubuntu/26.04/prod/pool/b.deb', lists), ['https://packages.microsoft.com/ubuntu/26.04/prod/pool/b.deb']);
  assert.throws(() => candidateUris('mirror+file:/elsewhere.txt/pool/a.deb', lists), { code: 'apt-mirror-list-unlisted' });
});

test('apt --print-uris and Playwright dry-run output are read as they are printed', () => {
  const printed = [
    "'http://azure.archive.ubuntu.com/ubuntu/pool/universe/f/fonts-ipafont/fonts-ipafont-gothic_00303-23ubuntu1_all.deb' fonts-ipafont-gothic_00303-23ubuntu1_all.deb 3703012 SHA512:" + 'ab'.repeat(64),
    "'mirror+file:/etc/apt/apt-mirrors.txt/pool/main/libp/libproxy/libproxy1v5_0.5.12-1_amd64.deb' libproxy1v5_0.5.12-1_amd64.deb 28330 SHA256:" + 'cd'.repeat(32),
    '',
  ].join('\n');
  assert.deepEqual(parsePrintUris(printed), [
    { uri: 'http://azure.archive.ubuntu.com/ubuntu/pool/universe/f/fonts-ipafont/fonts-ipafont-gothic_00303-23ubuntu1_all.deb', file: 'fonts-ipafont-gothic_00303-23ubuntu1_all.deb', size: 3703012, hash: { algorithm: 'sha512', hex: 'ab'.repeat(64) } },
    { uri: 'mirror+file:/etc/apt/apt-mirrors.txt/pool/main/libp/libproxy/libproxy1v5_0.5.12-1_amd64.deb', file: 'libproxy1v5_0.5.12-1_amd64.deb', size: 28330, hash: { algorithm: 'sha256', hex: 'cd'.repeat(32) } },
  ]);
  assert.throws(() => parsePrintUris("'http://h/p.deb' p.deb 1 SHA3:ff\n"), { code: 'apt-hash-type' });

  assert.deepEqual(parseMissingPackages('Missing system dependencies (3):\n  fonts-freefont-ttf\n  libavif16\n  xvfb\n', 1), ['fonts-freefont-ttf', 'libavif16', 'xvfb']);
  assert.deepEqual(parseMissingPackages('All system dependencies are installed.\n', 0), []);
  assert.throws(() => parseMissingPackages('Missing system dependencies (3):\n  xvfb\n', 1), { code: 'apt-dry-run-count' });
  assert.throws(() => parseMissingPackages("'apt-get install -s' exited with code 100", 1), { code: 'apt-dry-run-exit' });
});

test('the Linux browser jobs install the engine libraries through the script, not through apt downloads', () => {
  const workflow = readWorkflow('test.yml');
  // Every part on Linux that installs an engine has the script fetch its libraries first.
  let parts = 0;
  for (const run of runsOf(workflow)) {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      for (const cell of matrixCells(id, job, run)) {
        const commands = job.steps.filter(step => runsIn(step, { ...cell, status: 'success' })).map(step => expand(step.run ?? '', cell).trim());
        const engine = commands.findIndex(command => /\bplaywright install\b/.test(command));
        if (engine === -1 || cell.runner.os !== 'Linux') continue;
        parts += 1;
        const libraries = commands.indexOf(`node scripts/install-linux-engine-libraries.mjs ${cell.matrix.browser}`);
        assert.ok(libraries !== -1 && libraries < engine, `${run}: ${expand(job.name, cell)} installs its engine's libraries first`);
      }
    }
  }
  assert.ok(parts > 0, 'parts on Linux install an engine');
  assert.doesNotMatch(readFileSync(path.join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8'), /playwright install-deps/);
});

test('the script takes one engine, or the packages named', () => {
  assert.equal(asked(['webkit']).what, 'webkit');
  assert.deepEqual(asked(['--packages', 'libglpk-dev', 'pandoc']).missing(), ['libglpk-dev', 'pandoc']);
  // pak names none when no R package needs one.
  assert.deepEqual(asked(['--packages']).missing(), []);
  for (const wrong of [[], ['opera'], ['webkit', 'libglpk-dev'], ['libglpk-dev']]) assert.throws(() => asked(wrong), { code: 'install-usage' });
});

test('the system libraries of R packages are asked for as the step that installs those packages asks pak', () => {
  let named = 0;
  for (const file of readdirSync(path.join(ROOT, '.github', 'workflows')).filter(name => /\.ya?ml$/.test(name))) {
    for (const [id, { steps = [] }] of Object.entries(readWorkflow(file).jobs ?? {})) {
      const at = steps.findIndex(step => /r-system-packages\.R/.test(step.run ?? ''));
      if (at === -1) continue;
      named += 1;
      const [, dependencies, references] = /r-system-packages\.R (\S+) ([^)]+)\)/.exec(steps[at].run);
      // It saves time and decides nothing: a slow mirror must not fail a job that pak's own apt call would pass.
      assert.equal(String(steps[at]['continue-on-error']), 'true', `${file} ${id}`);
      const { with: given } = steps.slice(at).find(step => String(step.uses ?? '').startsWith('r-lib/actions/setup-r-dependencies@'));
      assert.equal(`"${dependencies}"`, given.dependencies, `${file} ${id}`);
      const all = [given.packages ?? `deps::${given['working-directory']}`, given['extra-packages'] ?? ''].flatMap(text => text.split(/[\s,]+/)).filter(Boolean);
      assert.deepEqual(references.split(' '), all, `${file} ${id}`);
    }
  }
  assert.ok(named > 0, 'the viewer job names them');
});

/** Writes `files` (path under `root` to text) and returns `root`. */
function tree(root, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

const UBUNTU_SOURCES = `# Ubuntu sources have moved to this file.
# See sources.list(5).

Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: resolute resolute-updates resolute-backports
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: http://security.ubuntu.com/ubuntu/
Suites: resolute-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: https://packages.microsoft.com/ubuntu/26.04/prod
Suites: resolute
Components: main
Enabled: no
`;

const RUNNER = {
  'etc/os-release': 'PRETTY_NAME="Ubuntu 26.04 LTS"\nID=ubuntu\nVERSION_CODENAME=resolute\nHOME_URL="https://www.ubuntu.com/"\n',
  'etc/apt/apt-mirrors.txt': 'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\nhttp://archive.ubuntu.com/ubuntu/\tpriority:2\nhttp://security.ubuntu.com/ubuntu/\tpriority:3\n',
  'etc/apt/sources.list': '# Ubuntu sources have moved to /etc/apt/sources.list.d/ubuntu.sources\ndeb http://archive.ubuntu.com/ubuntu resolute-proposed main # trailing note\n',
  'etc/apt/sources.list.d/ubuntu.sources': UBUNTU_SOURCES,
  'etc/apt/sources.list.d.image/microsoft-prod.list': 'deb https://packages.microsoft.com/ubuntu/26.04/prod resolute main\n',
  'etc/apt/sources.list.d/notes.txt': 'deb https://not.read.example/ubuntu resolute main\n',
};

test('the script runs apt only when apt names the distribution\'s own sources alone, and names any other', (t) => {
  const root = tree(scratch(t), RUNNER);
  const sources = checkDistributionSources({ root });
  // The runner's mirror list comes from those sources.
  assert.deepEqual(mirrorListsFrom(sources, file => readFileSync(path.join(root, file), 'utf8')).map(list => list.file), ['/etc/apt/apt-mirrors.txt']);

  const foreign = tree(scratch(t), {
    ...RUNNER,
    'etc/apt/mixed-mirrors.txt': 'http://archive.ubuntu.com/ubuntu/\nhttps://mirror.example.org/ubuntu/\n',
    'etc/apt/sources.list.d/microsoft-prod.list': 'deb [arch=amd64 signed-by=/usr/share/keyrings/microsoft-prod.gpg] https://packages.microsoft.com/ubuntu/26.04/prod resolute main\n',
    'etc/apt/sources.list.d/mixed.sources': 'Types: deb\nURIs: mirror+file:/etc/apt/mixed-mirrors.txt\nSuites: resolute\nComponents: main\n',
  });
  assert.throws(() => checkDistributionSources({ root: foreign }), { code: 'apt-foreign-source' });

  const none = tree(scratch(t), { 'usr/lib/os-release': 'ID=ubuntu\nHOME_URL="https://www.ubuntu.com/"\n', 'etc/apt/sources.list': '# nothing\n' });
  assert.throws(() => checkDistributionSources({ root: none }), { code: 'apt-no-distribution-source' });
});

test('every workflow job that runs apt does it by the script, and keeps apt to the distribution\'s own sources first, by one step', () => {
  const directory = path.join(ROOT, '.github', 'workflows');
  const keepName = 'Keep apt to the distribution\'s own sources';
  // apt runs in the engine-library script and in r-lib/actions (setup-r, then pak).
  const runsApt = step => /install-linux-engine-libraries\.mjs/.test(step.run ?? '') || String(step.uses ?? '').startsWith('r-lib/actions/');
  const keeps = [];
  let aptJobs = 0;
  for (const file of readdirSync(directory).filter(name => /\.ya?ml$/.test(name))) {
    for (const [id, job] of Object.entries(readWorkflow(file).jobs ?? {})) {
      const steps = job.steps ?? [];
      // apt itself waits for ever on a mirror whose connection trickles.
      for (const step of steps) assert.doesNotMatch(step.run ?? '', /\bapt(?:-get)?\s(?:.*\s)?(?:install|update)\b/, `${file} ${id}, "${step.name}": write node scripts/install-linux-engine-libraries.mjs --packages <names>, which leaves a mirror that trickles`);
      const firstApt = steps.findIndex(runsApt);
      const kept = steps.flatMap((step, index) => (step.name === keepName ? [index] : []));
      if (firstApt === -1) {
        assert.deepEqual(kept, [], `${file} ${id} runs no apt and keeps no sources`);
        continue;
      }
      aptJobs += 1;
      assert.equal(kept.length, 1, `${file} ${id}: the step once`);
      assert.ok(kept[0] < firstApt, `${file} ${id}: the step comes before "${steps[firstApt].name}"`);
      assert.equal(evaluate(steps[kept[0]].if ?? 'true', { runner: { os: 'Linux' }, status: 'success' }), true, `${file} ${id}: the step runs on Linux`);
      keeps.push(steps[kept[0]]);
    }
  }
  assert.ok(aptJobs >= 5, `the browser, control-walk, smoke, viewer and R drift jobs run apt (${aptJobs} found)`);
  // One step, the same in every job that has it.
  for (const step of keeps) assert.deepEqual(step, keeps[0]);
});
