// An answer wakes the agent's hc terminal (todo/wake.mjs), and other machines' items are listed and answered
// through hc (todo/peers.mjs). A fake hc (SDLC_TODO_HC) logs every call and runs `exec --on` here, on a second list.
// SDLC_TODO_RUST_SERVE=<binary> also runs the routes on the app's server.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { peersRequest } from '../todo/peers.mjs';
import { startWeb } from '../todo/web.mjs';
import { rustServer, startRustWeb } from './rust-server.mjs';

const kit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const todo = path.join(kit, 'todo', 'todo.mjs');

// The fake hc: `get` describes a live agent terminal (created 42) unless it is t9, `send` is logged,
// `machine ls` names one connected peer and one that is away, `exec --on peer1` runs the program with its env.
// Use Node itself as hc: `node get ...` runs the temporary get script, including on Windows where
// execFile cannot launch a shebang script. The CLI and both servers inherit the fixture's working directory.
const fakeHc = `
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = [require('node:path').basename(process.argv[1]), ...process.argv.slice(2)];
fs.appendFileSync(process.env.FAKE_HC_LOG, JSON.stringify(args) + '\\n');
if (args[0] === 'get') {
  if (args[1].endsWith('t9')) { process.stderr.write(JSON.stringify({ error: { kind: 'not_found', message: 'no terminal' } })); process.exit(3); }
  console.log(JSON.stringify({ address: args[1], state: 'live', created_ms: 42, status: { app: 'claude-code', state: 'done' } }));
} else if (args[0] === 'send') console.log(JSON.stringify({ ok: true }));
else if (args[0] === 'machine') console.log(JSON.stringify({ machines: [{ name: 'peer1', host: 'peer-host', state: 'connected' }, { name: 'away', state: 'disconnected' }] }));
else if (args[0] === 'exec') {
  const at = args.indexOf('--');
  const env = { ...process.env };
  // FAKE_HC_HOME is the other machine's home, with its own list in .sdlc/todo.md.
  if (env.FAKE_HC_HOME) { env.HOME = env.USERPROFILE = env.FAKE_HC_HOME; delete env.SDLC_TODO; }
  for (let i = 0; i < at; i++) if (args[i] === '--env') { const [k, ...v] = args[i + 1].split('='); env[k] = v.join('='); }
  const run = spawnSync(args[at + 1], args.slice(at + 2), { input: fs.readFileSync(0), env });
  console.log(JSON.stringify({ code: run.status, stdout: run.stdout.toString('base64'), stderr: run.stderr.toString('base64'), timed_out: false }));
} else process.exit(2);
`;

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-wake-peers-'));
  for (const name of ['get', 'send', 'machine', 'exec']) fs.writeFileSync(path.join(dir, name), fakeHc);
  const log = path.join(dir, 'hc.log');
  fs.writeFileSync(log, '');
  const file = path.join(dir, 'here', 'todo.md');
  const peerFile = path.join(dir, 'peer', 'todo.md');
  fs.mkdirSync(path.dirname(file));
  fs.mkdirSync(path.dirname(peerFile));
  const env = { ...process.env, SDLC_TODO_HC: process.execPath, FAKE_HC_LOG: log };
  delete env.HC_TERMINAL_ID;
  const cli = (list, args, extra = {}) => execFileSync(process.execPath, [todo, ...args], { cwd: dir, env: { ...env, SDLC_TODO: list, ...extra }, encoding: 'utf8' }).trim();
  const calls = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const wakeFile = path.join(dir, 'here', 'todo-wake.json');
  const marks = () => JSON.parse(fs.readFileSync(wakeFile, 'utf8'));
  return { dir, file, peerFile, env, cli, calls, wakeFile, marks };
}

// The servers start their children with this process's environment: point them at the fake hc for one test.
async function withFakeHc(dir, body) {
  const cwd = process.cwd();
  const saved = { SDLC_TODO_HC: process.env.SDLC_TODO_HC, FAKE_HC_LOG: process.env.FAKE_HC_LOG };
  Object.assign(process.env, { SDLC_TODO_HC: process.execPath, FAKE_HC_LOG: path.join(dir, 'hc.log') });
  process.chdir(dir);
  try { await body(); } finally {
    process.chdir(cwd);
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    // A detached delivery can still hold its cwd on Windows just after it removes a dead mark.
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 7, retryDelay: 100 });
  }
}

async function until(check, ms = 5000) {
  for (let waited = 0; waited < ms; waited += 50) {
    const value = check();
    if (value) return value;
    await new Promise(next => setTimeout(next, 50));
  }
  return check();
}

function client(url) {
  const address = new URL(url);
  const token = new URLSearchParams(address.hash.slice(1)).get('t');
  const call = async (endpoint, body, headers = {}) => {
    const response = await fetch(address.origin + endpoint, body === undefined ? { headers: { 'X-Todo-Token': token } } : {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'X-Todo-Token': token, Origin: address.origin, 'Content-Type': 'application/json', ...headers } });
    return { status: response.status, value: await response.json().catch(() => null) };
  };
  return { call, origin: address.origin };
}

test('wait records the hc terminal only inside hc; done forgets it', () => {
  const { dir, file, cli, calls, wakeFile, marks } = setup();
  try {
    const id = cli(file, ['add', 'Plain wait']);
    cli(file, ['wait', id, 'Which one?', '--suggest', 'a']);
    assert.equal(fs.existsSync(wakeFile), false, 'outside hc nothing is recorded');
    cli(file, ['wait', id, 'Which one?', '--suggest', 'a'], { HC_TERMINAL_ID: 't7' });
    assert.deepEqual([marks()[id].terminal, marks()[id].created], ['t7', 42]);
    cli(file, ['working', id, 'step'], { HC_TERMINAL_ID: 't7' });
    assert.equal(calls().filter(args => args[0] === 'get').length, 1, 'a heartbeat from the same terminal asks hc nothing');
    cli(file, ['wait', id, 'Again?', '--suggest', 'b'], { HC_TERMINAL_ID: 'not a terminal' });
    assert.equal(marks()[id].terminal, 't7');
    cli(file, ['done', id, 'ok']);
    assert.deepEqual(marks(), {});
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('agents waiting at once in several terminals all keep their marks, past a stale lock', async () => {
  const { dir, file, env, cli, marks, wakeFile } = setup();
  try {
    const ids = ['one', 'two', 'three', 'four', 'five', 'six'].map(title => cli(file, ['add', `Parallel ${title}`]));
    // A lock left by a process that died 10 s ago.
    fs.writeFileSync(`${wakeFile}.lock`, 'dead');
    const old = new Date(Date.now() - 10000);
    fs.utimesSync(`${wakeFile}.lock`, old, old);
    await Promise.all(ids.map((id, n) => promisify(execFile)(process.execPath, [todo, 'wait', id, 'Ok?', '--suggest', 'ok'],
      { cwd: dir, env: { ...env, SDLC_TODO: file, HC_TERMINAL_ID: `t${n + 1}` } })));
    assert.deepEqual(ids.map(id => marks()[id]?.terminal), ['t1', 't2', 't3', 't4', 't5', 't6']);
    assert.equal(fs.readdirSync(path.join(dir, 'here')).some(name => /\.(lock|tmp|stale)$/.test(name)), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a wake for an agent on a Windows machine names that machine\'s paths', () => {
  const { dir, env, calls } = setup();
  try {
    const job = { terminal: 'pc/t5', created: 42, kit: 'C:\\Users\\x\\sdlc-kit', id: 'abc123' };
    const out = JSON.parse(execFileSync(process.execPath, [path.join(kit, 'todo', 'wake.mjs'), 'deliver', JSON.stringify(job)], { cwd: dir, env, encoding: 'utf8' }));
    assert.deepEqual(out, { sent: true, gone: false });
    assert.equal(calls().find(args => args[0] === 'send').at(-1),
      'sdlc To-do: the human answered item abc123. Run node "C:\\Users\\x\\sdlc-kit\\todo\\todo.mjs" take abc123 --json and follow C:\\Users\\x\\sdlc-kit\\todo\\AGENT.md.');
    const relative = JSON.parse(execFileSync(process.execPath, [path.join(kit, 'todo', 'wake.mjs'), 'deliver', JSON.stringify({ ...job, kit: 'sdlc-kit' })], { cwd: dir, env, encoding: 'utf8' }));
    assert.equal(relative.why, 'invalid target');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('without todo-peers.json, node finds the kit in the other machine\'s usual install place', async () => {
  const { dir, file, cli, calls } = setup();
  const home = path.join(dir, 'home');
  const peerFile = path.join(home, '.sdlc', 'todo.md');
  fs.mkdirSync(path.dirname(peerFile), { recursive: true });
  await withFakeHc(dir, async () => {
    process.env.FAKE_HC_HOME = home;
    try {
      const list = async () => (await peersRequest(file, { op: 'list' }, { kit })).machines.find(machine => machine.machine === 'peer1');
      assert.match((await list()).error, /no sdlc-kit with peers\.mjs/);
      const id = cli(peerFile, ['add', 'Question over there']);
      cli(peerFile, ['wait', id, 'Yes?', '--suggest', 'yes']);
      fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
      fs.symlinkSync(kit, path.join(home, '.claude', 'skills', 'sdlc-kit'), process.platform === 'win32' ? 'junction' : 'dir');
      const found = await list();
      assert.equal(found.error, undefined);
      assert.deepEqual(found.items.map(item => item.id), [id]);
      const program = calls().filter(args => args[0] === 'exec').at(-1);
      assert.deepEqual(program.slice(program.indexOf('--') + 1, -1), ['node', '-e']);
      assert.equal(program.at(-1).includes('"'), false, 'no double quote for Windows to escape');
    } finally { delete process.env.FAKE_HC_HOME; }
  });
});

for (const [name, start] of Object.entries({ Node: startWeb, Rust: startRustWeb })) {
  test(`${name}: a human answer wakes the recorded terminal; a removed one is forgotten`, { skip: name === 'Rust' && !rustServer }, async () => {
    const { dir, file, cli, calls, wakeFile, marks } = setup();
    let server;
    await withFakeHc(dir, async () => { try {
      const id = cli(file, ['add', 'Wake me']);
      cli(file, ['wait', id, 'Apple or pear?', '--suggest', 'apple'], { HC_TERMINAL_ID: 't7' });
      const quiet = cli(file, ['add', 'Nobody waits here']);
      cli(file, ['wait', quiet, 'Yes?', '--suggest', 'yes']);
      server = await start({ file, kit, onUrl() {} });
      const { call } = client(server.url);
      const items = (await call('/api/items')).value.items;
      const version = itemId => items.find(item => item.id === itemId).version;
      assert.equal((await call('/api/item', { op: 'reply', id, version: version(id), text: 'pear' })).status, 200);
      const sent = await until(() => calls().find(args => args[0] === 'send'));
      assert.ok(sent, 'hc send was called');
      assert.equal(sent.at(-2), 't7');
      assert.match(sent.at(-1), new RegExp(`answered item ${id}\\. Run node ".*todo\\.mjs" take ${id} --json`));
      assert.match(fs.readFileSync(file, 'utf8'), /human: reply — pear/);

      assert.equal((await call('/api/item', { op: 'reply', id: quiet, version: version(quiet), text: 'yes' })).status, 200);
      await new Promise(next => setTimeout(next, 400));
      assert.equal(calls().filter(args => args[0] === 'send').length, 1, 'an item nobody recorded wakes nobody');

      // The terminal was removed: the next answer forgets it instead of keeping a dead address.
      fs.writeFileSync(wakeFile, JSON.stringify({ [id]: { ...marks()[id], terminal: 't9' } }));
      cli(file, ['wait', id, 'Again?', '--suggest', 'ok']);
      const again = (await call('/api/items')).value.items.find(item => item.id === id).version;
      assert.equal((await call('/api/item', { op: 'reply', id, version: again, text: 'ok' })).status, 200);
      assert.ok(await until(() => !marks()[id]), 'the removed terminal is forgotten');
      assert.equal(calls().filter(args => args[0] === 'send').length, 1);
    } finally { if (server) await server.close(); } });
  });

  test(`${name}: /api/peers lists another machine's open items and answers one there as the human`, { skip: name === 'Rust' && !rustServer }, async () => {
    const { dir, file, peerFile, cli, calls } = setup();
    let server;
    await withFakeHc(dir, async () => { try {
      // The peer's list lives in another folder; todo-peers.json names it and this kit, as a real setup names theirs.
      fs.writeFileSync(path.join(dir, 'here', 'todo-peers.json'), JSON.stringify({ machines: [{ name: 'peer1', kit, todo: peerFile }, 'away'] }));
      const id = cli(peerFile, ['add', 'Peer question']);
      cli(peerFile, ['wait', id, 'Red or blue?']);
      cli(peerFile, ['choices', id, 'red | blue', '--pick', '2']);
      fs.writeFileSync(path.join(dir, 'peer', 'todo-wake.json'), JSON.stringify({ [id]: { terminal: 't5', created: 42, at: 'x' } }));
      const closed = cli(peerFile, ['add', 'Finished there']);
      cli(peerFile, ['done', closed, 'ok']);
      server = await start({ file, kit, onUrl() {} });
      const { call, origin } = client(server.url);

      const listed = await call('/api/peers');
      assert.equal(listed.status, 200);
      const [peer, away] = listed.value.machines;
      assert.equal(peer.machine, 'peer1');
      assert.deepEqual(peer.items.map(item => [item.id, item.turn.actor, item.choices, item.pick, item.answerHere]), [[id, 'you', ['red', 'blue'], 2, true]]);
      assert.match(away.error, /not connected/);

      const reply = (body, headers) => call('/api/peers', { op: 'reply', machine: 'peer1', id, version: peer.items[0].version, text: 'blue', ...body }, headers);
      assert.equal((await reply({}, { Origin: origin.replace('127.0.0.1', 'localhost') })).status, 403);
      assert.equal((await reply({ op: 'list' })).status, 400);
      assert.equal((await reply({ machine: 'nobody' })).status, 404);
      assert.equal((await reply({ version: 'stale' })).status, 409);
      assert.equal(fs.readFileSync(peerFile, 'utf8').includes('human: reply'), false);

      const answered = await reply({});
      assert.equal(answered.status, 200);
      assert.equal(answered.value.waking, true);
      assert.match(fs.readFileSync(peerFile, 'utf8'), /human: reply — blue/);
      // The agent there waits in the peer's terminal t5: hc reaches it as peer1/t5.
      const sent = await until(() => calls().find(args => args[0] === 'send'));
      assert.equal(sent?.at(-2), 'peer1/t5');
      assert.equal(fs.readFileSync(file, 'utf8').includes('blue'), false, 'this machine\'s list is untouched');
      assert.deepEqual((await call('/api/peers')).value.machines[0].items, [], 'answered, it no longer waits on you there');
    } finally { if (server) await server.close(); } });
  });

  test(`${name}: /api/peers reads another machine's brief and the pictures it names, there`, { skip: name === 'Rust' && !rustServer }, async () => {
    const { dir, file, peerFile, cli } = setup();
    let server;
    await withFakeHc(dir, async () => { try {
      fs.writeFileSync(path.join(dir, 'here', 'todo-peers.json'), JSON.stringify({ machines: [{ name: 'peer1', kit, todo: peerFile }] }));
      const picture = path.join(dir, 'peer', 'shot.png');
      const bytes = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('pixels')]);
      fs.writeFileSync(picture, bytes);
      const brief = path.join(dir, 'peer', 'q.brief.md');
      fs.writeFileSync(brief, `# Pick a colour\n\n## At a glance\n- **Your call:** Red or blue?\n- **Evidence:** [today](${picture})\n\n## Options\n1. **red** — warm\n2. **blue** (AI pick) — calm\n`);
      const id = cli(peerFile, ['add', 'Peer question']);
      cli(peerFile, ['wait', id, 'Red or blue?']);
      cli(peerFile, ['choices', id, 'red | blue', '--pick', '2']);
      cli(peerFile, ['brief', id, brief]);
      server = await start({ file, kit, onUrl() {} });
      const { call, origin } = client(server.url);

      const doc = await call('/api/peers', { op: 'document', machine: 'peer1', id });
      assert.equal(doc.status, 200);
      assert.match(doc.value.markdown, /\*\*blue\*\* \(AI pick\) — calm/);
      assert.equal(doc.value.sha.length, 64);
      const shot = await call('/api/peers', { op: 'evidence', machine: 'peer1', id, src: picture });
      assert.equal(shot.status, 200);
      assert.deepEqual([shot.value.type, Buffer.from(shot.value.data, 'base64').equals(bytes)], ['image/png', true]);
      assert.equal((await call('/api/peers', { op: 'evidence', machine: 'peer1', id, src: '/etc/hosts' })).status, 404, 'only a picture its brief names');
      assert.equal((await call('/api/peers', { op: 'document', machine: 'peer1', id: 'nope' })).status, 400);
      assert.equal((await call('/api/peers', { op: 'document', machine: 'peer1', id }, { Origin: origin.replace('127.0.0.1', 'localhost') })).status, 403);
      assert.match(fs.readFileSync(peerFile, 'utf8'), /- choices: red \| blue/, 'reading changes nothing there');
      assert.equal(fs.readFileSync(peerFile, 'utf8').includes('human:'), false);
    } finally { if (server) await server.close(); } });
  });
}
