import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startWeb } from '../todo/web.mjs';
import { rustServer, startRustWeb } from './rust-server.mjs';

function requests(url) {
  const address = new URL(url);
  const token = new URLSearchParams(address.hash.slice(1)).get('t');
  const origin = address.origin;
  return {
    async get(endpoint) {
      const response = await fetch(origin + endpoint, { headers: { 'X-Todo-Token': token } });
      return {
        status: response.status,
        contentType: response.headers.get('content-type') || '',
        value: (response.headers.get('content-type') || '').includes('json') ? await response.json() : await response.text(),
      };
    },
    async post(body, headers = {}, endpoint = '/api/fullqa') {
      const response = await fetch(origin + endpoint, {
        method: 'POST',
        headers: { 'X-Todo-Token': token, Origin: origin, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        value: (response.headers.get('content-type') || '').includes('json') ? await response.json() : await response.text(),
      };
    },
  };
}

for (const [name, start] of Object.entries({ Node: startWeb, Rust: startRustWeb })) {
  test(`${name}: /api/fullqa enforces auth, same-origin CSRF, and serves workspace assets`, { skip: name === 'Rust' && !rustServer }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-fullqa-http-'));
    const file = path.join(dir, 'todo.md');
    const fakeBin = path.join(dir, 'fake-fullqa.mjs');
    fs.writeFileSync(fakeBin, [
      '#!/usr/bin/env node',
      'const cmd = process.argv[2];',
      'if (cmd === "status") console.log(JSON.stringify({ projects: [{ id: "sample", name: "sample", envs: ["dev"], latest: {} }], oauth: null, budget: { runs: 0, tokens: 0 } }));',
      'else if (cmd === "runs") console.log(JSON.stringify({ project: "sample", runs: [] }));',
      'else if (cmd === "proposals") console.log(JSON.stringify({ project: "sample", proposals: [] }));',
      'else console.log(JSON.stringify({ ok: true }));',
    ].join('\n'), { mode: 0o755 });

    const prevBin = process.env.FULLQA_BIN;
    process.env.FULLQA_BIN = fakeBin;
    let server;
    try {
      server = await start({ file, onUrl() {} });
      const { get, post } = requests(server.url);

      // Auth & CSRF guards
      assert.equal((await post({ op: 'overview' }, { 'X-Todo-Token': 'wrong' })).status, 403);
      assert.equal((await post({ op: 'overview' }, { Origin: 'null' })).status, 403);
      assert.equal((await post({ op: 'overview' }, { Origin: server.url.replace('127.0.0.1', 'localhost').split('/#')[0] })).status, 403);

      // GET overview + POST runs
      const ov = await get('/api/fullqa');
      assert.equal(ov.status, 200);
      assert.equal(ov.value.installed, true);
      assert.equal(ov.value.projects[0].id, 'sample');

      const runs = await post({ op: 'runs', project: 'sample' });
      assert.equal(runs.status, 200);
      assert.deepEqual(runs.value.runs, []);

      // Workspace static assets
      const jsAsset = await get('/workspace/fullqa.js');
      assert.equal(jsAsset.status, 200);
      assert.match(jsAsset.value, /createFullqaView/);
      const cssAsset = await get('/workspace/fullqa.css');
      assert.equal(cssAsset.status, 200);
      assert.match(cssAsset.value, /\.fqa-tiers/);
    } finally {
      if (server) await server.close();
      if (prevBin === undefined) delete process.env.FULLQA_BIN;
      else process.env.FULLQA_BIN = prevBin;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
