// The score demo on the site must decide exactly as sdlc.sh does: every case runs through both.
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { score, scoreLines } from '../docs/lab/rules.mjs';

const kit = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = promisify(execFile);
const env = { ...process.env, SDLC_LOCAL_REPAIRS: '' };
const row = (id, must, result = 'PASS', extra = {}) => ({ id, must, result, cause: result === 'FAIL' ? 'code' : '', failedBefore: false, ...extra });

const intent = `# Intent
## What we will do
- O1: The operator sees the result.
## Questions for you
- none
## Shipping
- Ship to: local
- Allowed: no
## How sure we are
| Area | State | Based on |
|---|---|---|
${['Goal', 'Boundaries', 'Today', 'After', 'Done when', 'Limits'].map(area => `| ${area} | clear | the request |`).join('\n')}
`;
const plan = musts => `# Plan
- Risk flags: migration no · data deletion no · public API no · security no · infra no
## Scenarios
| ID | Persona | Steps | Expected | Must | Covers |
|---|---|---|---|---|---|
${musts.map((must, i) => `| S${i + 1} | operator | run it | output | ${must ? 'yes' : 'no'} | ${i ? '' : 'O1'} |`).join('\n')}
`;

// Plans the cases share, approved and reviewed once; each case copies the feature folder and only scores.
const plans = { four: [true, true, true, false], twenty: Array.from({ length: 20 }, (_, i) => i < 3) };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'sdlc-site-score-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const sdlc = (...args) => execFileSync('bash', [join(kit, 'sdlc.sh'), ...args], { cwd: root, env, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.name', 'sdlc selftest'); git('config', 'user.email', 'selftest@sdlc.invalid');
  git('config', 'core.autocrlf', 'false'); git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, 'README'), 'baseline\n'); git('add', 'README'); git('commit', '-qm', 'baseline');
  sdlc('init');
  for (const [name, musts] of Object.entries(plans)) {
    const folder = join(root, '.sdlc/work', name);
    sdlc('new', name); writeFileSync(join(folder, 'intent.md'), intent); sdlc('approve', 'intent', name, '--human', 'approved scope');
    writeFileSync(join(folder, 'PLAN.md'), plan(musts)); sdlc('approve', 'plan', name, '--agent', 'reviewed');
    writeFileSync(join(folder, 'review.md'), 'VERDICT: PASS\n'); sdlc('review', name, 'pass', 'reviewed');
  }
  return { root, sha: git('rev-parse', 'HEAD') };
}

async function scriptScore({ root, sha }, name, { planName, rows, returns }) {
  const folder = join(root, '.sdlc/work', name);
  cpSync(join(root, '.sdlc/work', planName), folder, { recursive: true });
  mkdirSync(join(folder, 'logs'), { recursive: true });
  const before = rows.filter(item => item.failedBefore).map(item => item.id);
  const state = readFileSync(join(folder, '.state'), 'utf8')
    .replace(/^returns_plan:.*$/m, `returns_plan: ${returns.plan}`).replace(/^returns_build:.*$/m, `returns_build: ${returns.build}`)
    .replace(/^lastfail:.*$/m, `lastfail: ${before.join(',')}`).replace(/^failed:.*$/m, `failed: ${before.join(' ')}`);
  writeFileSync(join(folder, '.state'), state);
  for (const item of rows) writeFileSync(join(folder, 'logs', `${item.id}.txt`), 'observed\n');
  writeFileSync(join(folder, 'evidence.md'), `# Evidence\n- Commit: ${sha}\n## Results\n| ID | Result | Cause | Observed | Log |\n|---|---|---|---|---|\n` +
    rows.map(item => `| ${item.id} | ${item.result} | ${item.cause} | seen | logs/${item.id}.txt |`).join('\n') + '\n');
  const { stdout } = await run('bash', [join(kit, 'sdlc.sh'), 'score', name], { cwd: root, env });
  return stdout.trim().split('\n');
}

// Small and repeatable: the same rows every run.
function random(seed) {
  return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
}
function cases() {
  const none = { plan: 0, build: 0 };
  const four = (...changes) => plans.four.map((must, i) => row(`S${i + 1}`, must, ...(changes[i] ?? [])));
  const twenty = changes => plans.twenty.map((must, i) => row(`S${i + 1}`, must, ...(changes[i + 1] ?? [])));
  const list = [
    ['all pass', 'four', four(), none],
    ['one code failure', 'four', four(null, ['FAIL']), none],
    ['the same failure again', 'four', four(null, ['FAIL', { failedBefore: true }]), { plan: 0, build: 1 }],
    ['a wrong plan wins over a code failure', 'four', four(['FAIL'], ['FAIL', { cause: 'plan' }]), none],
    ['optional row not run', 'four', four(null, null, null, ['BLOCKED']), none],
    ['optional row not run after it failed', 'four', four(null, null, null, ['BLOCKED', { failedBefore: true }]), { plan: 0, build: 1 }],
    ['must row not run', 'four', four(null, null, ['BLOCKED']), none],
    ['must row not run beside a failure', 'four', four(['FAIL'], null, ['BLOCKED']), none],
    ['optional failure under 95%', 'four', four(null, null, null, ['FAIL']), none],
    ['build cap', 'four', four(['FAIL']), { plan: 0, build: 3 }],
    ['plan cap', 'four', four(['FAIL', { cause: 'plan' }]), { plan: 3, build: 0 }],
    ['19 of 20', 'twenty', twenty({ 20: ['FAIL'] }), none],
    ['19 of 20, one not run', 'twenty', twenty({ 20: ['BLOCKED', { failedBefore: true }] }), none],
    ['18 of 20', 'twenty', twenty({ 19: ['FAIL'], 20: ['BLOCKED'] }), none]
  ].map(([title, planName, rows, returns]) => ({ title, planName, rows, returns }));
  const next = random(7), pick = options => options[Math.floor(next() * options.length)];
  for (let i = 0; i < 26; i++) {
    const rows = plans.four.map((must, index) => {
      const result = pick(['PASS', 'PASS', 'FAIL', 'BLOCKED']);
      return row(`S${index + 1}`, must, result, { cause: result === 'FAIL' ? pick(['code', 'code', 'plan']) : '', failedBefore: result !== 'PASS' && next() < 0.3 });
    });
    list.push({ title: `random ${i}`, planName: 'four', rows, returns: { plan: pick([0, 1, 2, 3]), build: pick([0, 1, 2, 3]) } });
  }
  return list;
}

test('the score demo prints what sdlc.sh score prints', { timeout: 300000 }, async t => {
  const env = fixture(t), queue = cases().entries();
  const worker = async () => {
    for (const [i, item] of queue) {
      assert.deepEqual(scoreLines(score(item.rows, item.returns)), await scriptScore(env, `case-${i}`, item), `${item.title}: ${JSON.stringify(item)}`);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
});

test('each rule has its own name, and a plan without a must scenario is refused', () => {
  const rule = (rows, returns) => score(rows, returns).rule;
  assert.equal(rule([row('S1', true)]), 'threshold');
  assert.equal(rule([row('S1', true), row('S2', false, 'BLOCKED')]), 'optional-blocked');
  assert.equal(rule([row('S1', true, 'BLOCKED')]), 'blocked');
  assert.equal(rule([row('S1', true, 'FAIL')]), 'code-failed');
  assert.equal(rule([row('S1', true, 'FAIL', { failedBefore: true })]), 'repeated');
  assert.equal(rule([row('S1', true, 'FAIL', { cause: 'plan' })]), 'plan-wrong');
  assert.equal(rule([row('S1', true, 'FAIL')], { plan: 0, build: 3 }), 'cap-build');
  assert.equal(rule([row('S1', true, 'FAIL', { cause: 'plan' })], { plan: 3, build: 0 }), 'cap-plan');
  assert.throws(() => score([row('S1', false)]), /must scenario/);
});
