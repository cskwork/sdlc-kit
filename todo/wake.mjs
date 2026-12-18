// Wakes the agent that waits on an item when the human answers it. Shared by Node (todo/web.mjs) and Rust
// (todo/app/server/src/lib.rs, through `request`). An agent running in an hc (herdr-core) terminal records its
// terminal ($HC_TERMINAL_ID) beside todo.md when it waits on, starts, takes or works an item; a human reply or
// approval then types one line into that terminal (`hc send`), which starts the agent's next turn.
// Without hc nothing changes: the agent still learns of the reply from `next` or `take`.
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startedAs } from './ask-tools.mjs';
import * as core from './core.mjs';

const script = fileURLToPath(import.meta.url);
const defaultKit = fileURLToPath(new URL('../', import.meta.url));
const wakePath = (file = core.todoPath()) => path.join(path.dirname(file), 'todo-wake.json');
// `t7`, or `machine/t7` for a terminal on another machine hc reaches.
const terminalPattern = /^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/)?t[a-z0-9]{1,16}$/;
export const itemPattern = /^[a-f0-9]{6}(?:-\d{1,4})?$/;
const off = env => env.SDLC_TODO_WAKE === '0';
export const bad = (status, message) => Object.assign(new Error(message), { status });

// The hc program: SDLC_TODO_HC (tests), else `hc` on the search path, else ~/.local/bin/hc.
function hcProgram(searchPath = process.env.PATH || '', env = process.env) {
  if (env.SDLC_TODO_HC) return env.SDLC_TODO_HC;
  for (const dir of searchPath.split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, process.platform === 'win32' ? 'hc.exe' : 'hc');
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* next */ }
  }
  const local = path.join(os.homedir(), '.local', 'bin', 'hc');
  try { fs.accessSync(local, fs.constants.X_OK); return local; } catch { return ''; }
}

export function hcJson(args, { searchPath, timeout = 5000, input } = {}) {
  const program = hcProgram(searchPath);
  if (!program) return Promise.resolve({ error: 'hc not found' });
  return new Promise(resolve => {
    const child = execFile(program, args, { timeout, maxBuffer: 8 * 1024 * 1024, env: searchPath ? { ...process.env, PATH: searchPath } : process.env },
      (error, stdout, stderr) => {
        // hc prints its own failures as {"error":{...}} on stderr.
        let value = null;
        try { value = JSON.parse(stdout); } catch { try { value = JSON.parse(stderr); } catch { /* not JSON */ } }
        resolve(error && !value ? { error: error.killed ? 'hc timed out' : (error.message || 'hc failed').split('\n')[0] } : value ?? { error: 'invalid hc output' });
      });
    if (input !== undefined) child.stdin.end(input);
  });
}

// hc reports {"error":{"kind","message"}}; hcJson's own failures are plain text.
export const errorText = error => typeof error === 'string' ? error : String(error?.message || 'hc failed');

export function readWake(file = core.todoPath()) {
  try {
    const marks = JSON.parse(fs.readFileSync(wakePath(file), 'utf8'));
    return marks && typeof marks === 'object' && !Array.isArray(marks) ? marks : {};
  } catch { return {}; }
}

const writeWake = (file, marks) => core.atomicWrite(wakePath(file), `${JSON.stringify(marks)}\n`, () => true, 0o600);
const pause = ms => new Promise(next => setTimeout(next, ms));
const readLock = lock => { try { return fs.readFileSync(lock, 'utf8'); } catch { return null; } };
// A lock older than 5 s belongs to a process that died. It is moved aside and dropped only if it still holds the
// token seen stale; a fresh lock moved by mistake (another waiter broke the stale one first) goes back unless a
// newer one took its place.
function breakStale(lock) {
  const seen = readLock(lock);
  try { if (seen === null || Date.now() - fs.statSync(lock).mtimeMs <= 5000) return; } catch { return; }
  const aside = `${lock}.${randomUUID()}.stale`;
  try { fs.renameSync(lock, aside); } catch { return; }
  if (readLock(aside) !== seen) { try { fs.linkSync(aside, lock); } catch { /* a newer lock holds it */ } }
  fs.rmSync(aside, { force: true });
}
// Agents in several terminals and a delivery that forgets a mark may write at once: each read-change-write holds
// a lock file naming its owner, so none loses another's mark, and each removes only its own lock.
async function changeWake(file, change) {
  const lock = `${wakePath(file)}.lock`, token = randomUUID();
  for (let waited = 0; ; waited += 25) {
    try { fs.writeFileSync(lock, token, { flag: 'wx', mode: 0o600 }); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      breakStale(lock);
      if (waited > 10000) throw bad(503, 'the wake marks stay locked');
      await pause(25);
    }
  }
  try {
    const marks = readWake(file);
    const changed = change(marks);
    if (changed) await writeWake(file, changed);
    return changed;
  } finally { if (readLock(lock) === token) fs.rmSync(lock, { force: true }); }
}

// Called by the agent's own commands. Records nothing outside hc, when SDLC_TODO_WAKE=0, or when hc cannot
// describe the terminal: a mark always names a live terminal by its address and creation time.
export async function record(file, id, { env = process.env, searchPath = env.PATH } = {}) {
  const terminal = env.HC_TERMINAL_ID;
  if (off(env) || typeof terminal !== 'string' || !terminalPattern.test(terminal) || terminal.includes('/')) return null;
  // A heartbeat (`working` every minute) from the same terminal changes nothing.
  const known = readWake(file)[id];
  if (known?.terminal === terminal) return known;
  const info = await hcJson(['get', terminal, '--json'], { searchPath, timeout: 3000 });
  if (!Number.isFinite(info?.created_ms)) return null;
  const mark = { terminal, created: info.created_ms, at: new Date().toISOString() };
  // A new mark also drops those of items that are gone or done.
  const open = new Set(core.load(file).items.filter(item => !item.done).map(item => item.id));
  await changeWake(file, marks => ({ ...Object.fromEntries(Object.entries(marks).filter(([key]) => open.has(key))), [id]: mark }));
  return mark;
}

export async function forget(file, id) {
  if (!Object.hasOwn(readWake(file), id)) return;
  await changeWake(file, marks => {
    if (!Object.hasOwn(marks, id)) return null;
    delete marks[id];
    return marks;
  });
}

// The kit is that of the machine the agent runs on, which may be Windows.
const kitPath = kit => typeof kit === 'string' ? (path.posix.isAbsolute(kit) ? path.posix : path.win32.isAbsolute(kit) ? path.win32 : null) : null;
const wakeText = (kit, id) => {
  const join = kitPath(kit).join;
  return `sdlc To-do: the human answered item ${id}. Run node "${join(kit, 'todo', 'todo.mjs')}" take ${id} --json and follow ${join(kit, 'todo', 'AGENT.md')}.`;
};

// Types the notice into a live agent terminal that is still the one that was recorded. hc itself refuses to
// type into a program that shows a dialog, and waits for a person's unfinished draft first.
async function deliver({ terminal, created, kit, id }, { searchPath } = {}) {
  if (!terminalPattern.test(terminal || '') || !itemPattern.test(id || '') || !kitPath(kit) || /["\r\n\0]/.test(kit)) return { sent: false, gone: false, why: 'invalid target' };
  const info = await hcJson(['get', terminal, '--json'], { searchPath, timeout: 10000 });
  // A removed terminal is gone for good; any other failure (hc down, a machine away) may pass.
  if (info?.error) return { sent: false, gone: info.error.kind === 'not_found', why: errorText(info.error) };
  if (info.state !== 'live' || info.created_ms !== created || !info.status?.app) return { sent: false, gone: true, why: 'no agent in that terminal' };
  const sent = await hcJson(['send', '--json', terminal, wakeText(kit, id)], { searchPath, timeout: 120000 });
  return sent?.error ? { sent: false, gone: false, why: errorText(sent.error) } : { sent: true, gone: false };
}

// Starts a detached delivery and returns at once: a reply must not wait for hc, which may wait a minute for a draft.
export function wake(file, id, { kit = defaultKit, searchPath = process.env.PATH, env = process.env, target } = {}) {
  if (off(env)) return false;
  const mark = target || readWake(file)[id];
  if (!mark) return false;
  const job = JSON.stringify({ terminal: mark.terminal, created: mark.created, kit: mark.kit || kit, id, file: target ? '' : file });
  // The notice comes from the board, not from a terminal the board's server happens to run in: without
  // HC_TERMINAL_ID hc names no sender the agent could mistake for whom to report to.
  const { HC_TERMINAL_ID: _sender, ...childEnv } = env;
  const child = spawn(process.execPath, [script, 'deliver', job], {
    detached: true, stdio: 'ignore', windowsHide: true, env: searchPath ? { ...childEnv, PATH: searchPath } : childEnv });
  child.on('error', () => {});
  child.unref();
  return true;
}

async function main() {
  const [action, ...rest] = process.argv.slice(2);
  if (action === 'deliver') {
    const job = JSON.parse(rest[0] || '{}');
    const result = await deliver(job);
    if (result.gone && job.file) await forget(job.file, job.id);
    return result;
  }
  // request --file <todo.md> <kit>, with {"op":"wake","id":"..."} on stdin: the Rust server's entry.
  const [flag, file, kit] = rest;
  if (action !== 'request' || flag !== '--file' || !file || !kit) throw bad(400, 'invalid wake arguments');
  const body = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  if (body.op !== 'wake' || !itemPattern.test(body.id || '')) throw bad(400, 'invalid wake request');
  return { queued: wake(file, body.id, { kit }) };
}

// A bridge run as a script answers with one JSON object, an error as {status, error}. startedAs compares real
// paths: Node loads a script reached through a symlink (an installed kit) by its real path.
export function runBridge(url, main) {
  if (!startedAs(url)) return;
  const respond = value => process.stdout.write(JSON.stringify(value));
  main().then(respond, error => respond({ status: error.status || 400, error: error.message }));
}
runBridge(import.meta.url, main);
