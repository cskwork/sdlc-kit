import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const stateLimit = 64 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const missing = error => error.code === 'ENOENT' || error.code === 'ENOTDIR';
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export const workspacePath = todoFile => process.env.SDLC_TODO_WORKSPACE || path.join(path.dirname(todoFile), 'workspace.json');

export function isWorkspaceState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function readWorkspaceState(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return { state: null, error: 'workspace not readable' };
    if (stat.size > stateLimit) return { state: null, error: 'workspace too large' };
    const bytes = Buffer.alloc(stateLimit + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = fs.readSync(fd, bytes, size, bytes.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size > stateLimit) return { state: null, error: 'workspace too large' };
    try {
      const state = JSON.parse(utf8.decode(bytes.subarray(0, size)));
      return isWorkspaceState(state) ? { state, error: '' } : { state: null, error: 'workspace is not a JSON object' };
    } catch { return { state: null, error: 'workspace is not valid JSON' }; }
  } catch (error) {
    return { state: null, error: missing(error) ? '' : 'workspace not readable' };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function writeWorkspaceState(file, state, { retryWhile } = {}) {
  if (!isWorkspaceState(state)) fail(400, 'invalid state');
  let json;
  try { json = JSON.stringify(state); }
  catch { fail(400, 'invalid state'); }
  if (json === undefined) fail(400, 'invalid state');
  if (Buffer.byteLength(json) > stateLimit) fail(413, 'workspace too large');
  const clean = JSON.parse(json);
  if (!isWorkspaceState(clean)) fail(400, 'invalid state');

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      if (process.platform !== 'win32') fs.fchmodSync(fd, 0o600);
      fs.writeFileSync(fd, json);
    } finally { fs.closeSync(fd); }
    // A Windows reader may briefly block replacement of a factory job record.
    // Retry only the atomic rename, never the work that produced this state.
    for (let attempt = 0; ; attempt++) {
      try { fs.renameSync(temp, file); break; }
      catch (error) {
        if (!retryWhile || attempt >= 5 || !['EPERM', 'EBUSY'].includes(error.code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1));
        if (!retryWhile()) throw error;
      }
    }
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
  return clean;
}

export function discoverHermesProfiles(dir = process.env.SDLC_HERMES_PROFILES || path.join(os.homedir(), '.hermes', 'profiles')) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && /^[A-Za-z0-9._-]{1,64}$/.test(entry.name))
      .map(entry => entry.name).sort()
      .map(name => ({
        name,
        hasConfig: ['config.yaml', 'SOUL.md', 'profile.json'].some(file => fs.existsSync(path.join(dir, name, file))),
      }));
  } catch { return []; }
}

function readOptionalJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return null; }
}

const displayText = value => typeof value === 'string' ? value.trim() : '';
const percent = value => Number.isFinite(value) ? value : null;
const utilization = window => percent(window?.utilization) ?? percent(window?.pct);
const resetTime = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value)) ? value : '';

function cachedQuota(cache) {
  if (!cache || typeof cache !== 'object') return null;
  const entries = cache.accounts && typeof cache.accounts === 'object' ? Object.values(cache.accounts) : Object.values(cache);
  // Current caches store a last-good measurement per account. Prefer the most recent usable one.
  const fetchedAt = entry => Number.isFinite(entry?.fetchedAt) ? entry.fetchedAt : 0;
  const snapshots = [cache, ...entries.sort((a, b) => fetchedAt(b) - fetchedAt(a))];
  for (const snapshot of snapshots) {
    const usage = snapshot?.lastGood ?? snapshot?.usage ?? snapshot;
    const window5hPct = utilization(usage?.five_hour);
    const windowWeeklyPct = utilization(usage?.seven_day);
    if (window5hPct === null && windowWeeklyPct === null) continue;
    return {
      provider: 'Claude Code',
      account: snapshot.lastGood ? 'cached' : 'active',
      window5hPct,
      windowWeeklyPct,
      resetIn: resetTime(usage.five_hour?.resets_at) || resetTime(usage.seven_day?.resets_at),
      status: 'ok',
      source: 'cswap-cache',
    };
  }
  return null;
}

export function discoverQuotas(todoFile, cswapDir = process.env.SDLC_CSWAP_DIR || path.join(os.homedir(), '.claude-swap-backup')) {
  const config = readOptionalJson(path.join(path.dirname(todoFile), 'todo-quotas.json'));
  const explicit = Array.isArray(config) ? config : config?.quotas;
  const quotas = new Map();
  for (const row of Array.isArray(explicit) ? explicit : []) {
    const provider = displayText(row?.provider);
    if (!provider || quotas.has(provider)) continue;
    quotas.set(provider, {
      provider,
      account: displayText(row.account),
      window5hPct: percent(row.window5hPct),
      windowWeeklyPct: percent(row.windowWeeklyPct),
      resetIn: displayText(row.resetIn),
      status: displayText(row.status),
      source: displayText(row.source) || 'todo-quotas.json',
    });
  }
  if (!quotas.has('Claude Code')) {
    const quota = cachedQuota(readOptionalJson(path.join(cswapDir, 'cache', 'usage.json')));
    if (quota) quotas.set(quota.provider, quota);
  }
  return [...quotas.values()];
}
