/**
 * The page of today beside the package people installed
 * (`scripts/check-released-package.mjs`): what counts as an action that takes
 * less than it did, and what the check answers when the page fits, when it
 * does not, when it is not for that release, and when nothing could be asked.
 * The release and its walk are stand-ins here; the real ones run in the test
 * workflow, whose success a deployment waits for.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { DOES_NOT_FIT, FITS, NOT_TRIED, actionsNoLongerTaken, checkReleasedPackage, noLongerTaken } from '../scripts/check-released-package.mjs';
import { PYPI, releasedProtocol } from '../scripts/deploy-decision.mjs';
import { matrixCells, readWorkflow, runsIn } from './helpers/workflow.mjs';

const CATALOG = JSON.parse(readFileSync(new URL('./fixtures/action-catalog.json', import.meta.url), 'utf8'));

const text = { type: 'string', minLength: 1 };
const options = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });

test('a parameter may take more than it did, and never less', () => {
  /** What the release sends, what the page takes, and what it refuses of it. */
  const cases = [
    [text, { type: 'string' }, null],
    [{ type: 'string' }, text, 'p has a minLength of 1 now'],
    [{ type: 'integer', minimum: 1, maximum: 9 }, { type: 'number', minimum: 0 }, null],
    [{ type: 'number' }, { type: 'integer' }, 'p no longer takes number'],
    [{ type: 'integer', minimum: 1, maximum: 9 }, { type: 'integer', minimum: 1, maximum: 5 }, 'p has a maximum of 5 now'],
    [{ type: ['string', 'null'] }, { type: 'string' }, 'p no longer takes null'],
    [{ type: 'string', enum: ['a', 'b'] }, { type: 'string', enum: ['a', 'b', 'c'] }, null],
    [{ type: 'string', enum: ['a', 'b'] }, { type: 'string', enum: ['a', 'c'] }, 'p no longer takes "b"'],
    [{ type: 'string', enum: ['a', 'b'] }, { type: 'string' }, null],
    [{ type: 'string' }, { const: 'a' }, 'p takes only "a" now'],
    [{ type: 'string', pattern: '^a' }, { type: 'string', pattern: '^b' }, 'p has the pattern ^b now'],
    [{ type: 'array', items: text }, { type: 'array', items: text, uniqueItems: true }, 'p takes no value twice now'],
    [{ type: 'array', items: { type: 'integer' }, 'x-cells': true }, { type: 'array', items: { type: 'integer' } }, 'p is not sent as x-cells now'],
    [{ type: 'array', items: text }, { type: 'array', items: { type: 'integer' } }, 'each of p no longer takes string'],
    // A form more is no less; a form gone is, and so is the one form a page keeps of several.
    [text, { oneOf: [{ type: 'integer' }, text] }, null],
    [{ oneOf: [{ type: 'integer' }, text] }, text, 'p no longer takes integer'],
    [{ oneOf: [{ const: 'all' }, { type: 'integer' }] }, { oneOf: [{ type: 'integer' }, { type: 'boolean' }] }, 'p no longer takes one of its forms'],
    [options({ a: text }), options({ a: text, b: text }), null],
    [options({ a: text }), options({ a: text, b: text }, ['b']), 'p needs b now'],
    [options({ a: text }), options({ b: text }), 'p no longer takes a'],
    [options({ a: options({ b: text }) }), options({ a: options({ b: { type: 'null' } }) }), 'b of a of p no longer takes string'],
  ];
  for (const [then, now, said] of cases) assert.equal(noLongerTaken(then, now, 'p'), said, JSON.stringify([then, now]));
});

test('the page takes every action as its own catalog has it, and an action that went or takes less is named', () => {
  assert.deepEqual(actionsNoLongerTaken(CATALOG, CATALOG), []);
  const changed = structuredClone(CATALOG);
  const at = type => changed.actions.findIndex(action => action.type === type);
  changed.actions.splice(at('fields.list'), 1);
  delete changed.actions[at('figure.export')].params.properties.format;
  changed.actions.push({ type: 'a.new.one', params: options({}) });
  assert.deepEqual(actionsNoLongerTaken(CATALOG, changed), ['the action fields.list is gone', 'figure.export no longer takes format']);
});

test('the check says whether the page fits, and tells what it could not ask from what does not fit', async t => {
  const site = mkdtempSync(path.join(tmpdir(), 'cellucid-released-page-'));
  t.after(() => rmSync(site, { recursive: true, force: true }));
  mkdirSync(path.join(site, 'tests', 'fixtures'), { recursive: true });
  const actions = type => ({ actions: [{ type, params: options({}) }] });
  writeFileSync(path.join(site, 'tests', 'fixtures', 'viewer-protocol.json'), JSON.stringify({ schema: 6 }));
  writeFileSync(path.join(site, 'tests', 'fixtures', 'action-catalog.json'), JSON.stringify(actions('color.by')));

  const done = [];
  const check = ({ protocol = 6, catalog = actions('color.by'), walked = true, hosts = null, installs = null, walks = null } = {}) => checkReleasedPackage({
    site,
    async read(url) {
      if (hosts !== null) throw hosts;
      return { [PYPI]: { info: { version: '1.2.3' } }, [releasedProtocol('1.2.3')]: { schema: protocol } }[url];
    },
    async install(version) {
      done.push(`install ${version}`);
      if (installs !== null) throw installs;
      return { catalog, walk: async folder => {
        done.push(`walk ${folder === site}`);
        if (walks !== null) throw walks;
        return walked;
      } };
    },
  });

  assert.equal((await check()).code, FITS);
  assert.deepEqual(done.splice(0), ['install 1.2.3', 'walk true']);

  // A page of another number waits for its own release, so nothing it changed is a fault.
  const waits = await check({ protocol: 5, walked: false });
  assert.deepEqual([waits.code, done.splice(0)], [FITS, []]);
  assert.match(waits.said.join('\n'), /speaks viewer protocol 6, and Cellucid 1\.2\.3, the newest release, 5/);

  assert.equal((await check({ walked: false })).code, DOES_NOT_FIT);
  const gone = await check({ catalog: actions('color.with') });
  assert.equal(gone.code, DOES_NOT_FIT);
  assert.match(gone.said[0], /the action color\.with is gone/);
  assert.equal((await check({ catalog: actions('color.with'), walks: new Error('no browser') })).code, DOES_NOT_FIT);

  for (const answer of [{ hosts: new Error('no answer') }, { installs: new Error('no answer') }, { walks: new Error('no answer') }]) {
    const { code, said } = await check(answer);
    assert.equal(code, NOT_TRIED);
    assert.match(said.join('\n'), /^Not tried: .*no answer/);
  }
});

test('a push runs the check once, in a part whose failure keeps the commit from going live', () => {
  const { jobs } = readWorkflow('test.yml');
  const running = Object.entries(jobs).flatMap(([id, job]) => matrixCells(id, job, 'push').flatMap(cell => (
    job.steps.filter(step => String(step.run ?? '').includes('check-released-package.mjs') && runsIn(step, { ...cell, status: 'success' }))
      .map(step => ({ id, blocks: job['continue-on-error'] !== true && step['continue-on-error'] !== true }))
  )));
  assert.deepEqual(running, [{ id: 'viewers', blocks: true }]);
});
