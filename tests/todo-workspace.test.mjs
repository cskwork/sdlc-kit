import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startWeb } from '../todo/web.mjs';
import { discoverQuotas, readWorkspaceState, writeWorkspaceState } from '../todo/workspace-store.mjs';

function tempDir(t) {
  const root = mkdtempSync(join(tmpdir(), 'sdlc-todo-workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

async function web(t, { override = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sdlc-todo-workspace-web-'));
  const file = join(root, 'todo.md');
  const workspace = override ? join(root, 'settings', 'custom.json') : join(root, 'workspace.json');
  const profiles = join(root, 'profiles');
  const cswap = join(root, 'cswap');
  const env = { SDLC_TODO_WORKSPACE: override ? workspace : '', SDLC_HERMES_PROFILES: profiles, SDLC_CSWAP_DIR: cswap };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  let server;
  t.after(async () => {
    try { await server?.close(); }
    finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
  server = await startWeb({ file, feed: join(root, 'feed.json'), searchPath: '', onUrl() {} });
  const url = new URL(server.url);
  const token = new URLSearchParams(url.hash.slice(1)).get('t');
  const request = (pathname, { authenticated = true, ...options } = {}) => fetch(new URL(pathname, url), {
    ...options,
    headers: { ...(authenticated ? { 'X-Todo-Token': token } : {}), ...options.headers },
    signal: AbortSignal.timeout(5000),
  });
  const post = (body, headers) => request('/api/workspace', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { Origin: url.origin, 'Content-Type': 'application/json', ...headers },
  });
  return { root, file, workspace, profiles, cswap, token, request, post };
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

async function* frames(body) {
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = pending.indexOf('\n\n')) !== -1) {
      const frame = pending.slice(0, end);
      pending = pending.slice(end + 2);
      if (frame.startsWith('data: ')) yield JSON.parse(frame.slice(6));
    }
  }
}

async function events(ctx) {
  const response = await ctx.request(`/events?t=${ctx.token}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  return frames(response.body);
}

test('GET workspace requires the token and discovers profiles and display-only quotas', async t => {
  const ctx = await web(t);
  const api = '/api/workspace';
  assert.equal((await ctx.request(api, { authenticated: false })).status, 403);
  for (const name of ['planner', 'builder', 'bad profile', 'x'.repeat(65)]) mkdirSync(join(ctx.profiles, name), { recursive: true });
  writeFileSync(join(ctx.profiles, 'planner', 'SOUL.md'), 'private configuration');
  writeFileSync(join(ctx.profiles, 'file-only'), '');
  const explicit = { provider: 'Example AI', account: 'local', window5hPct: 0, windowWeeklyPct: 50, resetIn: '2 hours', status: 'ok', source: 'manual' };
  const quotaFile = join(ctx.root, 'todo-quotas.json');
  writeJson(quotaFile, { quotas: [{ ...explicit, token: 'hidden' }] });
  const reset = '2026-12-04T20:00:00Z';
  writeJson(join(ctx.cswap, 'cache', 'usage.json'), [{
    account: 'person@example.test', email: 'person@example.test', key: 'hidden',
    five_hour: { resets_at: 'person@example.test' },
    seven_day: { utilization: 46, resets_at: reset, token: 'hidden' },
  }]);
  const response = await ctx.request(api);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    state: null,
    error: '',
    hermesProfiles: [{ name: 'builder', hasConfig: false }, { name: 'planner', hasConfig: true }],
    quotas: [explicit, { provider: 'Claude Code', account: 'active', window5hPct: null, windowWeeklyPct: 46, resetIn: reset, status: 'ok', source: 'cswap-cache' }],
    capabilities: { canExec: process.platform !== 'win32', hasLegacy: true },
  });
  const override = { ...explicit, provider: 'Claude Code' };
  writeJson(quotaFile, [override, { ...override, window5hPct: 80 }]);
  assert.deepEqual((await (await ctx.request(api)).json()).quotas, [override]);
});

test('workspace rejects invalid writes and broadcasts the saved state version over SSE', async t => {
  const ctx = await web(t);
  assert.equal((await ctx.post({ state: {} }, { 'X-Todo-Token': '' })).status, 403);
  assert.equal((await ctx.post({ state: {} }, { Origin: 'http://example.test' })).status, 403);
  assert.equal((await ctx.post({ state: {} }, { 'Content-Type': 'text/plain' })).status, 403);
  const stream = await events(ctx);
  try {
    const { value: initial } = await stream.next();
    assert.equal(typeof initial.workspaceUpdatedAt, 'number');
    for (const body of [{}, { state: [] }, { state: null }, { state: 'no' }]) {
      const response = await ctx.post(body);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: 'invalid state' });
    }
    const oversized = await ctx.post({ state: { text: 'x'.repeat(64 * 1024) } });
    assert.equal(oversized.status, 413);
    assert.equal((await (await ctx.request('/api/items')).json()).workspaceUpdatedAt, initial.workspaceUpdatedAt);
    assert.equal((await (await ctx.request('/api/workspace')).json()).state, null);

    const state = { version: 1, prefs: { dock: 'left' } };
    const response = await ctx.post({ state });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, state });
    assert.deepEqual((await (await ctx.request('/api/workspace')).json()).state, state);
    assert.deepEqual(JSON.parse(readFileSync(ctx.workspace, 'utf8')), state);
    if (process.platform !== 'win32') assert.equal(statSync(ctx.workspace).mode & 0o777, 0o600);
    const { value: updated } = await stream.next();
    assert.ok(updated.workspaceUpdatedAt > initial.workspaceUpdatedAt);
    assert.ok((await (await ctx.request('/api/items')).json()).workspaceUpdatedAt >= updated.workspaceUpdatedAt);
  } finally { await stream.return(); }
});

test('an external atomic replacement at the overridden path broadcasts a workspace update', async t => {
  const ctx = await web(t, { override: true });
  const stream = await events(ctx);
  try {
    const { value: initial } = await stream.next();
    const state = { version: 2 };
    const temp = join(dirname(ctx.workspace), 'external.tmp');
    writeJson(temp, state);
    renameSync(temp, ctx.workspace);
    const { value: updated } = await stream.next();
    assert.ok(updated.workspaceUpdatedAt > initial.workspaceUpdatedAt);
    assert.deepEqual((await (await ctx.request('/api/workspace')).json()).state, state);
  } finally { await stream.return(); }
});

test('workspace file storage handles missing, malformed and oversized JSON', t => {
  const root = tempDir(t);
  const file = join(root, 'settings', 'workspace.json');
  assert.deepEqual(readWorkspaceState(file), { state: null, error: '' });
  const atLimit = { text: 'x'.repeat(64 * 1024 - Buffer.byteLength('{"text":""}')) };
  assert.deepEqual(writeWorkspaceState(file, atLimit), atLimit);
  assert.deepEqual(readWorkspaceState(file), { state: atLimit, error: '' });
  assert.throws(() => writeWorkspaceState(file, { text: 'é'.repeat(32 * 1024) }), { status: 413 });
  assert.deepEqual(readWorkspaceState(file), { state: atLimit, error: '' });
  assert.throws(() => writeWorkspaceState(file, new Date()), { status: 400 });
  assert.deepEqual(readWorkspaceState(join(file, 'child')), { state: null, error: '' });
  for (const [input, reason] of [['[', /valid JSON/], ['[]', /JSON object/], [' '.repeat(64 * 1024 + 1), /too large/]]) {
    writeFileSync(file, input);
    const result = readWorkspaceState(file);
    assert.equal(result.state, null);
    assert.match(result.error, reason);
  }
});

test('quota discovery tolerates bad files and understands the installed cache layout', t => {
  const root = tempDir(t);
  const file = join(root, 'todo.md');
  const cswap = join(root, 'cswap');
  assert.deepEqual(discoverQuotas(file, cswap), []);
  writeFileSync(join(root, 'todo-quotas.json'), '{');
  const cache = join(cswap, 'cache', 'usage.json');
  writeJson(cache, {
    schemaVersion: 2,
    accounts: {
      1: { fetchedAt: 10, lastGood: { five_hour: { pct: 12 } } },
      2: { fetchedAt: 20, email: 'person@example.test', lastGood: { five_hour: { pct: 24 }, seven_day: { pct: 36 } } },
    },
  });
  assert.deepEqual(discoverQuotas(file, cswap), [
    { provider: 'Claude Code', account: 'cached', window5hPct: 24, windowWeeklyPct: 36, resetIn: '', status: 'ok', source: 'cswap-cache' },
  ]);
  writeFileSync(cache, 'invalid');
  assert.deepEqual(discoverQuotas(file, cswap), []);
});

test('/legacy serves the original page with the exact restrictive policy', async t => {
  const ctx = await web(t);
  const response = await ctx.request('/legacy', { authenticated: false });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(response.headers.get('content-security-policy'), "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  const html = await response.text();
  assert.equal(html, readFileSync(new URL('../todo/page/index.html', import.meta.url), 'utf8'));
  assert.ok(!html.includes(ctx.token));
});
