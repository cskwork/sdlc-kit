// /api/wiki on both servers (todo/web.mjs and todo/app/server): the same auth, origin and size checks, the same answers
// from todo/wiki.mjs (a 409 keeps currentSha), and the same wikiUpdatedAt in /api/items and /events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startWeb } from '../todo/web.mjs';
import { wikiStateFile } from '../todo/wiki.mjs';
import { rustServer, startRustWeb } from './rust-server.mjs';

// No scheduled sync may start an engine while the test runs; both servers read this.
process.env.SDLC_TODO_NO_AUTO_WIKI = '1';
const todoDir = fileURLToPath(new URL('../todo/', import.meta.url));

function requests(url) {
  const address = new URL(url), token = new URLSearchParams(address.hash.slice(1)).get('t');
  const origin = address.origin;
  const read = async response => ({
    status: response.status, headers: response.headers,
    value: (response.headers.get('content-type') || '').startsWith('application/json') ? await response.json() : await response.text(),
  });
  return {
    token, origin,
    get: async (endpoint, headers = { 'X-Todo-Token': token }) => read(await fetch(origin + endpoint, { headers })),
    async post(body, headers = {}, endpoint = '/api/wiki') {
      const response = await fetch(origin + endpoint, {
        method: 'POST', headers: { 'X-Todo-Token': token, Origin: origin, 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      return read(response);
    },
  };
}

function checked(response, status = 200) {
  assert.equal(response.status, status, JSON.stringify(response.value));
  return response.value;
}

// The newest wikiUpdatedAt the /events stream sent.
async function events(origin, token) {
  const controller = new AbortController();
  const response = await fetch(`${origin}/events?t=${token}`, { signal: controller.signal });
  assert.equal(response.status, 200);
  const state = { latest: -1, frames: 0 };
  const decoder = new TextDecoder();
  void (async () => {
    let rest = '';
    try {
      for await (const chunk of response.body) {
        const parts = (rest + decoder.decode(chunk, { stream: true })).split('\n\n');
        rest = parts.pop();
        for (const frame of parts) {
          const data = frame.split('\n').find(line => line.startsWith('data: '));
          if (!data || frame.includes('event: error')) continue;
          const value = JSON.parse(data.slice(6));
          if (Number.isInteger(value.wikiUpdatedAt)) { state.latest = value.wikiUpdatedAt; state.frames++; }
        }
      }
    } catch { /* aborted */ }
  })();
  return {
    latest: () => state.latest,
    async past(value, what) {
      for (let waited = 0; waited < 8000; waited += 25) {
        if (state.latest > value) return state.latest;
        await pause(25);
      }
      assert.fail(`wikiUpdatedAt did not pass ${value} after ${what} (still ${state.latest})`);
    },
    close: () => controller.abort(),
  };
}

for (const [name, start] of Object.entries({ Node: startWeb, Rust: startRustWeb })) {
  test(name + ': /api/wiki keeps board auth, maps wiki.mjs answers and announces changes', { skip: name === 'Rust' && !rustServer }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-wiki-http-')), file = join(dir, 'todo.md');
    mkdirSync(join(dir, 'proj'));
    const project = realpathSync(join(dir, 'proj'));
    let server, stream;
    try {
      server = await start({ file, onUrl() {} });
      const { token, origin, get, post } = requests(server.url);

      // Static files: allow-listed, with the board's restrictive policy.
      for (const [asset, type] of [['/workspace/wiki.js', /javascript/], ['/workspace/wiki.css', /text\/css/]]) {
        const response = await get(asset, {});
        assert.equal(response.status, 200, asset);
        assert.match(response.headers.get('content-type'), type);
        assert.equal(response.value, readFileSync(join(todoDir, asset.slice(1)), 'utf8'));
        const policy = response.headers.get('content-security-policy');
        assert.match(policy, /frame-ancestors 'none'/);
        assert.doesNotMatch(policy, /unsafe-inline/);
      }

      // The board's checks, before any process starts.
      checked(await get('/api/wiki', {}), 403);
      checked(await get('/api/wiki', { 'X-Todo-Token': 'wrong' }), 403);
      checked(await post({ op: 'overview' }, { 'X-Todo-Token': 'wrong' }), 403);
      checked(await post({ op: 'overview' }, { Origin: 'null' }), 403);
      checked(await post({ op: 'overview' }, { Origin: origin.replace('127.0.0.1', 'localhost') }), 403);
      checked(await post({ op: 'overview' }, { 'Content-Type': 'text/plain' }), 403);
      checked(await post({ op: 'overview', oversized: 'x'.repeat(65536) }), 413);
      assert.equal(checked(await post({ op: 'nope' }), 400).error, 'invalid operation');
      assert.equal(checked(await post({}), 400).error, 'invalid operation');
      checked(await post('[]'), 400);

      stream = await events(origin, token);
      await stream.past(-1, 'the first frame');
      assert.equal(stream.latest(), 0);
      assert.equal(checked(await get('/api/items')).wikiUpdatedAt, 0);

      const shown = checked(await get('/api/wiki'));
      assert.deepEqual(shown.projects, []);
      assert.equal(shown.busy, false);

      // Writes bump wikiUpdatedAt for every open page.
      let seen = stream.latest();
      const added = checked(await post({ op: 'projects', action: 'add', path: project }));
      assert.ok(added.overview.projects.some(row => row.path === project));
      seen = await stream.past(seen, 'projects add');

      const scaffold = checked(await post({ op: 'scaffold', project }));
      assert.ok(scaffold.created.includes('INDEX.md'));
      seen = await stream.past(seen, 'scaffold');

      const created = checked(await post({ op: 'create', project, shelf: 'notes', slug: 'hello', title: 'Hello wiki' }));
      assert.equal(created.path, 'notes/hello.md');
      seen = await stream.past(seen, 'create');
      checked(await post({ op: 'create', project, shelf: 'notes', slug: 'hello' }), 409);

      const page = checked(await post({ op: 'page', project, path: 'notes/hello.md' })).page;
      assert.equal(page.title, 'Hello wiki');
      assert.match(page.sha, /^[0-9a-f]{64}$/);
      checked(await post({ op: 'page', project, path: 'notes/missing.md' }), 404);

      const markdown = `${page.markdown}\nSaved through ${name}.\n`;
      const saved = checked(await post({ op: 'save', project, path: 'notes/hello.md', markdown, expectedSha: page.sha }));
      assert.equal(saved.page.markdown, markdown);
      seen = await stream.past(seen, 'save');
      // A stale save is a conflict that still carries the page's current sha, and no status field.
      const conflict = checked(await post({ op: 'save', project, path: 'notes/hello.md', markdown: 'lost', expectedSha: page.sha }), 409);
      assert.equal(conflict.currentSha, saved.page.sha);
      assert.match(conflict.error, /changed on disk/);
      assert.equal(conflict.status, undefined);

      checked(await post({ op: 'promote', project, rule: 'Read the hello page first', path: 'notes/hello.md' }));
      seen = await stream.past(seen, 'promote');
      checked(await post({ op: 'promote', project, rule: 'Read the hello page first', path: 'notes/hello.md' }), 409);

      const found = checked(await post({ op: 'search', project, query: 'Hello wiki' }));
      assert.ok(found.hits.some(hit => hit.path === 'notes/hello.md'));

      checked(await post({ op: 'reindex', project }));
      seen = await stream.past(seen, 'reindex');

      const config = checked(await post({ op: 'config', autoSync: { schedule: 'daily', enabled: false } })).config;
      assert.deepEqual([config.autoSync.schedule, config.autoSync.enabled], ['daily', false]);
      seen = await stream.past(seen, 'config');
      checked(await post({ op: 'config', autoSync: { schedule: 'hourly' } }), 400);

      // sync and ask stream NDJSON; requests wiki.mjs refuses before an engine starts end in one error line.
      for (const body of [{ op: 'ask', project, question: '' }, { op: 'sync', project, mode: 'bogus' }]) {
        const streamed = await post(body);
        assert.equal(streamed.status, 200);
        assert.match(streamed.headers.get('content-type'), /application\/x-ndjson/);
        const lines = streamed.value.split('\n').filter(Boolean).map(line => JSON.parse(line));
        assert.equal(lines.at(-1).error.code, 'invalid', `${body.op}: ${streamed.value}`);
      }
      seen = await stream.past(seen, 'sync');

      const overview = checked(await post({ op: 'overview', project }));
      assert.equal(overview.active.projectPath, project);
      assert.ok(overview.active.core.length >= 1);
      assert.equal(checked(await get(`/api/wiki?project=${encodeURIComponent(project)}`)).active.projectPath, project);

      // A change to todo-wiki/state.json made outside the server is announced too.
      await pause(400);
      seen = stream.latest();
      const stateFile = wikiStateFile(file);
      const state = JSON.parse(readFileSync(stateFile, 'utf8'));
      state.config.autoSync.schedule = 'manual';
      writeFileSync(stateFile, `${JSON.stringify(state)}\n  `);
      seen = await stream.past(seen, 'a state.json change on disk');
      assert.ok(checked(await get('/api/items')).wikiUpdatedAt >= seen);

      const removed = checked(await post({ op: 'projects', action: 'remove', path: project }));
      assert.deepEqual(removed.overview.projects, []);
      await stream.past(seen, 'projects remove');
    } finally {
      stream?.close();
      await server?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
