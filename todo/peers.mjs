// Items from the other machines hc (herdr-core) reaches, on one board. Shared by Node (todo/web.mjs) and Rust
// (todo/app/server/src/lib.rs). Each machine keeps its own todo.md; this reads and answers it there through
// `hc exec --on <machine>`, so it needs no open port and no token on either side.
//   request --file <todo.md> <kit>   the board's server, a JSON request on stdin:
//                                    {"op":"list"} or {"op":"reply","machine","id","version","text"}
//   peer                             run on the other machine by `request`, the same ops on its own list.
// The board's server alone calls these: an agent answers with `answer`, never with a human reply (AGENT.md).
// todo-peers.json beside todo.md picks the machines: {"machines": ["name", {"name": "pc", "kit": "/abs/sdlc-kit", "todo": "/abs/todo.md"}]};
// without it every connected hc machine is asked, and {"machines": []} turns this off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from './core.mjs';
import { statusOf } from './status.mjs';
import { bad, errorText, hcJson, readWake, runBridge, wake } from './wake.mjs';

const kitRoot = fileURLToPath(new URL('../', import.meta.url));
const machinePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const bodyLimit = 64 * 1024;
// The board shows the last few events of another machine's item.
const keptEvents = 6;
const peersPath = (file = core.todoPath()) => path.join(path.dirname(file), 'todo-peers.json');
// A factory, prototype or command item starts work on its own machine when answered there; it stays there.
const answerHere = item => !(core.isFactoryItem(item) || core.isPrototypeItem(item) || item.exec);

// What this machine's list waits on the human for, as the board's own payload has those items.
function peerList(file = core.todoPath(), kit = kitRoot) {
  const model = core.load(file);
  const items = core.withWorking(model.items, file).map((item, i) => ({ ...item, turn: statusOf(item), i }))
    .filter(item => item.turn.actor === 'you')
    .map(({ i, ...item }) => ({ ...item, events: item.events.slice(-keptEvents), version: core.itemVersion(model.items[i], model), answerHere: answerHere(item) }));
  return { host: os.hostname(), kit, items };
}

async function peerReply(file, { id, version, text }, kit = kitRoot) {
  if (typeof id !== 'string' || typeof version !== 'string' || typeof text !== 'string' || !text.trim() || /[\r\n\0]/.test(text) || text.length > 4000) throw bad(400, 'invalid reply');
  const item = core.load(file).items.find(candidate => candidate.id === id);
  if (!item || item.done) throw bad(409, 'This item changed. Reload and try again.');
  if (!answerHere(item)) throw bad(409, 'answer this item on its own machine');
  await core.reply(file, id, text.trim(), version);
  return { ok: true, kit, wake: readWake(file)[id] || null };
}

function readConfig(file) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(peersPath(file), 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw bad(500, `invalid ${path.basename(peersPath(file))}`);
  }
  if (!raw || !Array.isArray(raw.machines)) throw bad(500, `invalid ${path.basename(peersPath(file))}`);
  const absolute = value => value === undefined || (typeof value === 'string' && !/[\r\n\0]/.test(value) && (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)));
  return raw.machines.map(entry => typeof entry === 'string' ? { name: entry } : entry)
    .filter(entry => entry && machinePattern.test(entry.name || '') && absolute(entry.kit) && absolute(entry.todo));
}

// The kit on the other machine: the configured one, else the usual install places. Node finds it, not a shell:
// Windows has no /bin/sh. The script has no double quote, which Windows would have to escape on the command line.
const finder = "const fs = require('fs'), path = require('path'), home = require('os').homedir();" +
  "const kit = ['.agents', '.claude', '.codex'].map(dir => path.join(home, dir, 'skills', 'sdlc-kit', 'todo', 'peers.mjs')).find(file => fs.existsSync(file));" +
  "if (kit) process.exitCode = require('child_process').spawnSync(process.execPath, [kit, 'peer'], { stdio: 'inherit', windowsHide: true }).status ?? 1;" +
  "else process.stdout.write(JSON.stringify({ status: 501, error: 'no sdlc-kit with peers.mjs on this machine' }));";

async function onMachine(machine, body, { searchPath, timeout = 20 } = {}) {
  const program = machine.kit ? ['node', path.join(machine.kit, 'todo', 'peers.mjs'), 'peer'] : ['node', '-e', finder];
  const env = machine.todo ? ['--env', `SDLC_TODO=${machine.todo}`] : [];
  const out = await hcJson(['exec', '--on', machine.name, '--timeout', String(timeout), '-i', '--json', ...env, '--', ...program],
    { searchPath, timeout: (timeout + 10) * 1000, input: JSON.stringify(body) });
  if (out?.error) throw bad(502, errorText(out.error));
  if (out.timed_out) throw bad(504, 'the machine did not answer in time');
  if (out.code !== 0 && !out.stdout) {
    const said = Buffer.from(out.stderr || '', 'base64').toString('utf8').trim().split('\n')[0];
    throw bad(502, said || `exit code ${out.code}`);
  }
  let value;
  try { value = JSON.parse(Buffer.from(out.stdout || '', 'base64').toString('utf8')); } catch { throw bad(502, 'invalid answer from the machine'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad(502, 'invalid answer from the machine');
  if (value.status) throw bad(value.status >= 400 && value.status < 600 ? value.status : 502, String(value.error || 'the machine refused'));
  return value;
}

async function machines(file, searchPath) {
  const configured = readConfig(file);
  if (configured && !configured.length) return [];
  const listed = await hcJson(['machine', 'ls', '--json'], { searchPath, timeout: 5000 });
  if (listed?.error) return configured ? configured.map(machine => ({ ...machine, state: 'unknown' })) : [];
  const known = new Map((listed.machines || []).filter(m => machinePattern.test(m?.name || '')).map(m => [m.name, m]));
  return (configured || [...known.values()].map(m => ({ name: m.name })))
    .map(machine => ({ ...machine, host: known.get(machine.name)?.host || '', state: known.get(machine.name)?.state || 'unknown' }));
}

export async function peersRequest(file, request, { kit = kitRoot, searchPath = process.env.PATH } = {}) {
  if (request?.op === 'list') {
    const found = await machines(file, searchPath);
    return { machines: await Promise.all(found.map(async machine => {
      const shown = { machine: machine.name, host: machine.host, state: machine.state };
      if (machine.state !== 'connected') return { ...shown, items: [], error: `not connected (${machine.state})` };
      try {
        const value = await onMachine(machine, { op: 'list' }, { searchPath });
        return { ...shown, host: String(value.host || machine.host), items: Array.isArray(value.items) ? value.items : [] };
      } catch (error) { return { ...shown, items: [], error: error.message }; }
    })) };
  }
  if (request?.op === 'reply') {
    if (!machinePattern.test(request.machine || '')) throw bad(400, 'invalid machine');
    const machine = (await machines(file, searchPath)).find(candidate => candidate.name === request.machine);
    if (!machine) throw bad(404, 'unknown machine');
    const { id, version, text } = request;
    const answered = await onMachine(machine, { op: 'reply', id, version, text }, { searchPath });
    // The agent there waits in a terminal of that machine: hc reaches it as `<machine>/<terminal>`.
    const mark = answered.wake;
    const waking = mark && typeof mark.terminal === 'string' && !mark.terminal.includes('/') && typeof answered.kit === 'string'
      ? wake(file, id, { kit, searchPath, target: { terminal: `${machine.name}/${mark.terminal}`, created: mark.created, kit: answered.kit } }) : false;
    return { ok: true, waking };
  }
  throw bad(400, 'invalid peers operation');
}

async function readInput() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > bodyLimit) throw bad(413, 'body too large');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* below */ }
  throw bad(400, 'invalid JSON object');
}

async function main() {
  const [action, flag, file, kit] = process.argv.slice(2);
  const body = await readInput();
  if (action === 'peer') {
    if (body.op === 'list') return peerList();
    if (body.op === 'reply') return peerReply(core.todoPath(), body);
    throw bad(400, 'invalid peers operation');
  }
  if (action !== 'request' || flag !== '--file' || !file || !kit) throw bad(400, 'invalid peers arguments');
  return peersRequest(file, body, { kit });
}

runBridge(import.meta.url, main);
