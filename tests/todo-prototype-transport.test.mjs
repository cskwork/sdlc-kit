import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import * as core from '../todo/core.mjs';
import { prototypeHtml } from '../todo/prototype-html.mjs';
import { prototypeAction } from '../todo/prototype-service.mjs';
import { startWeb } from '../todo/web.mjs';
import { rustServer, startRustWeb } from './rust-server.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');

function fixture(file, project) {
  const id = randomUUID(), directory = join(file, '..', 'todo-prototypes', 'todo.md', id);
  const { html, title } = prototypeHtml({
    title: 'Invoice export',
    state: {},
    asIs: [{ tag: 'p', text: 'Print invoice' }],
    toBe: [{ tag: 'button', text: 'Export CSV' }],
  }, '', 'en');
  const brief = '# Handoff\n\nUse the reviewed invoice export.';
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'draft.json'), JSON.stringify({
    id, title, createdAt: new Date().toISOString(), sha: digest(html), briefSha: digest(brief),
    source: { kind: 'text', text: 'Add CSV export.', ...(project && { project }) },
  }));
  writeFileSync(join(directory, 'prototype.html'), html);
  writeFileSync(join(directory, 'handoff.md'), brief);
  return { id, html, brief: join(directory, 'handoff.md') };
}

function requests(url) {
  const address = new URL(url), token = new URLSearchParams(address.hash.slice(1)).get('t');
  const origin = address.origin;
  return {
    get: endpoint => fetch(origin + endpoint, { headers: { 'X-Todo-Token': token } }),
    async post(body, headers = {}, endpoint = '/api/prototypes') {
      const response = await fetch(origin + endpoint, {
        method: 'POST', headers: { 'X-Todo-Token': token, Origin: origin, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
      return { status: response.status, value: response.headers.get('content-type').includes('json') ? await response.json() : await response.text() };
    },
  };
}

function checked(response, status = 200) {
  assert.equal(response.status, status, JSON.stringify(response.value));
  return response.value;
}

for (const [name, start] of Object.entries({ Node: startWeb, Rust: startRustWeb })) {
  test(name + ': prototype requests keep board auth, sandbox and review gate', { skip: name === 'Rust' && !rustServer }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-prototype-http-')), file = join(dir, 'todo.md');
    let server;
    try {
      const draft = fixture(file);
      server = await start({ file, onUrl() {} });
      const { get, post } = requests(server.url);
      checked(await post({ op: 'list' }, { 'X-Todo-Token': 'wrong' }), 403);
      checked(await post({ op: 'list' }, { Origin: 'null' }), 403);
      checked(await post({ op: 'list' }, { Origin: server.url.replace('127.0.0.1', 'localhost').split('/#')[0] }), 403);
      checked(await post({ op: 'list', oversized: 'x'.repeat(65536) }), 413);
      checked(await post({ op: 'implement', id: draft.id }), 409);
      assert.equal(core.load(file).items.length, 0);
      assert.equal(checked(await post({ op: 'get', id: draft.id })).draft.html, draft.html);
      checked(await post({ op: 'review', id: draft.id }));
      // The service can commit the card before the HTTP process reaches launch.
      const saved = await prototypeAction(file, { op: 'implement', id: draft.id });
      assert.equal(checked(await post({ op: 'get', id: draft.id })).draft.canResume, true);
      assert.equal(core.load(file).items[0].waiting, '');
      const first = await Promise.all(Array.from({ length: 3 }, () => post({ op: 'implement', id: draft.id })));
      const results = first.map(result => checked(result));
      assert.ok(results.every(result => result.itemId === saved.itemId && result.launch === 'queued' && !result.draft.canResume));
      const [item] = core.load(file).items;
      assert.equal(item.id, results[0].itemId);
      assert.equal(item.status, 'waiting');
      assert.equal(item.brief, draft.brief);
      assert.equal(core.load(file).items.length, 1);
      const board = await get('/');
      await board.text();
      assert.match(board.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.doesNotMatch(board.headers.get('content-security-policy'), /unsafe-inline/);
      const preview = await get('/workspace/prototype-preview.html');
      assert.match(await preview.text(), /event.source !== parent/);
      const policy = preview.headers.get('content-security-policy');
      assert.match(policy, /default-src 'none'.*sandbox allow-scripts/);
      assert.doesNotMatch(policy, /allow-same-origin/);
      await server.close();
      server = await start({ file, onUrl() {} });
      assert.equal(checked(await requests(server.url).post({ op: 'list' })).drafts[0].itemId, item.id);
    } finally {
      await server?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const found = await check();
    if (found) return found;
    await pause(25);
  }
  assert.fail('timed out waiting for prototype worker');
}

test('the ordinary queue progresses and a live worker child keeps its project reserved after supervisor death',
  { skip: process.platform === 'win32' && 'POSIX fake executable and process-group signals' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-prototype-worker-')), file = join(dir, 'todo.md');
    const bin = join(dir, 'bin'), project = join(dir, 'project'), alias = join(dir, 'alias'), runs = join(dir, 'runs.jsonl');
    const statusKit = join(dir, 'kit'), gateAction = 'approve intent --human';
    const processIds = new Set();
    let server;
    try {
      mkdirSync(bin);
      mkdirSync(project);
      mkdirSync(statusKit);
      symlinkSync(project, alias);
      writeFileSync(join(statusKit, 'sdlc.sh'), [
        'if [ -f gate-open ]; then state=READY; action="write plan"; else state=NEEDS-HUMAN; action="approve intent --human"; fi',
        'printf \'{"features":[{"slug":"%s","phase":"intent","state":"%s","action":"%s"}]}\\n\' "$2" "$state" "$action"',
      ].join('\n'));
      writeFileSync(join(bin, 'codex'), '#!' + process.execPath + '\n' +
        'require("node:fs").appendFileSync(' + JSON.stringify(runs) + ', JSON.stringify({pid:process.pid,args:process.argv.slice(2)})+"\\n");\n' +
        'setTimeout(()=>{}, 15000);\n', { mode: 0o755 });
      const started = () => {
        const processes = existsSync(runs) ? readFileSync(runs, 'utf8').trim().split('\n').map(JSON.parse) : [];
        for (const entry of processes) processIds.add(entry.pid);
        return processes;
      };
      const first = fixture(file, project), second = fixture(file, join(dir, 'unavailable-project'));
      server = await startWeb({ file, kit: statusKit, searchPath: bin + delimiter + process.env.PATH, onUrl() {} });
      const { post } = requests(server.url);
      for (const draft of [first, second]) checked(await post({ op: 'review', id: draft.id }));
      const committed = await prototypeAction(file, { op: 'implement', id: first.id });
      const interrupted = checked(await post({ op: 'get', id: first.id })).draft;
      assert.equal(interrupted.itemId, committed.itemId);
      assert.equal(interrupted.launchError, undefined);
      assert.equal(interrupted.canResume, true);
      assert.equal(started().length, 0);
      await core.update(file, committed.itemId, item => {
        Object.assign(item.sdlc, { state: 'NEEDS-HUMAN', action: gateAction });
        item.events.push({ at: core.stamp(), who: 'sdlc', what: 'NEEDS-HUMAN — ' + gateAction });
      });
      assert.equal(checked(await post({ op: 'get', id: first.id })).draft.canResume, false);
      writeFileSync(join(project, 'gate-open'), '');
      await core.approved(file, committed.itemId, 'intent', 'approved intent in fixture');
      assert.equal(checked(await post({ op: 'list' })).drafts.find(draft => draft.id === first.id).canResume, true);
      assert.equal(started().length, 0);
      const resumed = checked(await post({ op: 'implement', id: first.id }));
      assert.equal(resumed.launch, 'started');
      assert.equal(resumed.draft.canResume, false);
      const firstRun = await waitFor(() => started()[0]);
      const argv = firstRun.args;
      assert.equal(argv[argv.indexOf('-m') + 1], 'gpt-6.3-astra');
      assert.ok(argv.includes('--ignore-user-config') && argv.includes('sandbox_workspace_write.network_access=false'));
      assert.equal(checked(await post({ op: 'implement', id: first.id })).launch, 'running');
      const state = JSON.parse(readFileSync(file + '.prototype-' + first.id + '.worker.json', 'utf8'));
      assert.equal(state.childPid, firstRun.pid);
      const missing = checked(await post({ op: 'implement', id: second.id }));
      assert.equal(missing.launch, 'queued');
      const model = core.load(file), waiting = model.items.find(item => item.id === missing.itemId);
      assert.ok(waiting && waiting.status === 'waiting' && !waiting.project);
      const selected = await post({ op: 'reply', id: waiting.id, version: core.itemVersion(waiting, model), text: alias }, {}, '/api/item');
      assert.match(checked(selected).launch, /^failed:.*another prototype/);
      const ordinary = await core.add(file, 'Ordinary item');
      assert.equal((await core.next(file, { kit: statusKit })).item.id, ordinary.id);
      process.kill(state.pid, 'SIGKILL');
      assert.match(checked(await post({ op: 'implement', id: second.id })).launch, /^failed:.*another prototype/);
      assert.match(checked(await post({ op: 'get', id: second.id })).draft.launchError, /another prototype/);
      process.kill(firstRun.pid, 'SIGTERM');
      const retried = await waitFor(async () => {
        const result = checked(await post({ op: 'implement', id: second.id }));
        return result.launch === 'started' && result;
      });
      assert.equal(retried.draft.launchError, undefined);
      assert.equal((await waitFor(() => started()[1])).args[argv.indexOf('-m') + 1], 'gpt-6.3-astra');
    } finally {
      for (const pid of processIds) { try { process.kill(pid, 'SIGTERM'); } catch { /* already exited */ } }
      await server?.close();
      await pause(250);
      rmSync(dir, { recursive: true, force: true });
    }
  });
