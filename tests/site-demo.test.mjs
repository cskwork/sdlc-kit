// examples/first-feature.sh runs to the end, and the guide quotes what it prints.
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';

const kit = join(dirname(fileURLToPath(import.meta.url)), '..'), demo = join(kit, 'examples', 'first-feature.sh');
const skip = process.platform === 'win32' && 'needs a native bash';

test('the example runs, and every output line in the guide comes from it', { skip }, async t => {
  const temp = mkdtempSync(join(tmpdir(), 'sdlc-demo-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  // Each guide shows the run its reader is told to start.
  for (const [guide, args] of [['guide.md', []], ['guide.ko.md', ['--ko']]]) {
    const { stdout } = await promisify(execFile)('bash', [demo, ...args], { env: { ...process.env, TMPDIR: temp }, timeout: 180_000 });
    const printed = new Set(stdout.split('\n').map(line => line.trim()));
    assert.ok([...printed].some(line => line.startsWith('DONE')), stdout);
    if (args.length) for (const line of stdout.split('\n').filter(line => /^(#|==) /.test(line))) assert.match(line, /[가-힣]/);
    const text = readFileSync(join(kit, 'docs', guide), 'utf8').replace(/\r\n/g, '\n');
    const quoted = [...text.matchAll(/^```console\n([\s\S]*?)^```$/gm)].flatMap(match => match[1].split('\n')).map(line => line.trim()).filter(Boolean);
    assert.ok(quoted.length > 10, guide);
    assert.deepEqual(quoted.filter(line => !printed.has(line)), [], guide);
  }
});

test('an unknown argument is refused, and --help explains', { skip }, () => {
  assert.equal(spawnSync('bash', [demo, '--nope']).status, 2);
  const help = spawnSync('bash', [demo, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /first-feature/);
  assert.equal(spawnSync('bash', [demo, '--ko', '--nope']).status, 2);
});
