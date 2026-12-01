#!/usr/bin/env node
// Read-only file tools for an answering engine that has no confined ones of its own (ask.mjs gives them to Codex):
// an MCP server over stdio with list, read and search. A path is served only when its real path lies inside a root
// and matches no denied name, so a link inside a root cannot lead out of it. Nothing here writes or starts a process.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const MAX_FILE = 2 * 1024 * 1024, MAX_OUT = 24000, MAX_LINE = 1000, MAX_HITS = 80, SEARCH_MS = 8000;
const skipped = new Set(['.git', 'node_modules', 'target', 'build', 'dist', '.gradle', '.next', '.venv', '__pycache__']);
// A denied name as a glob over the path inside its root: `**/` any folders, `*` within one name, case ignored.
export function denier(globs) {
  const tests = globs.map(glob => new RegExp(`^${glob.split('/').map(part => part === '**' ? '\0' :
    part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')).join('/')
    .replace(/\0\//g, '(?:.*/)?').replace(/\/?\0/g, '(?:/.*)?')}$`, 'i'));
  return inner => tests.some(test => test.test(inner));
}
// Whether a module is the program node was started with; importing it from another never throws for what that one was given.
export function startedAs(url) { try { return url === pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch { return false; } }
export const inside = (root, file) => { const rest = path.relative(root, file); return rest !== '..' && !rest.startsWith(`..${path.sep}`) && !path.isAbsolute(rest); };
export function confined(roots, globs) {
  const real = roots.flatMap(root => { try { return [fs.realpathSync(root)]; } catch { return []; } }), denied = denier(globs);
  const open = file => {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('give an absolute path');
    let target;
    try { target = fs.realpathSync(file); } catch { throw new Error('not found'); }
    const root = real.find(candidate => inside(candidate, target));
    if (!root) throw new Error('outside the folders this conversation may read');
    // The file's own path and every folder above it inside the root: a denied folder closes what it holds.
    const parts = path.relative(root, target).split(path.sep).filter(Boolean);
    if (parts.some((_, i) => denied(parts.slice(0, i + 1).join('/')))) throw new Error('this file may not be read here');
    return target;
  };
  // An entry of a folder `open` gave, and no link: its folder is real and allowed already, so only its own name is tested.
  const child = (dir, name) => {
    const file = path.join(dir, name), root = real.find(candidate => inside(candidate, file));
    return root && !denied(path.relative(root, file).split(path.sep).join('/')) ? file : '';
  };
  return { open, child };
}
// How the text of a refused or failed call begins.
export const refused = 'error: ';
const clip = text => text.length > MAX_OUT ? `${text.slice(0, MAX_OUT)}\n… (cut)` : text;
const textOf = target => {
  const stat = fs.statSync(target);
  if (!stat.isFile()) throw new Error('not a text file');
  if (stat.size > MAX_FILE) throw new Error('file too large');
  const bytes = fs.readFileSync(target);
  if (bytes.includes(0)) throw new Error('not a text file');
  return bytes.toString('utf8');
};
export function tools(roots, globs, { now = Date.now } = {}) {
  const { open, child } = confined(roots, globs);
  const may = (dir, entry) => { if (!entry.isSymbolicLink()) return child(dir, entry.name); try { return open(path.join(dir, entry.name)); } catch { return ''; } };
  return {
    list({ path: dir }) {
      const target = open(dir);
      const names = fs.readdirSync(target, { withFileTypes: true }).filter(entry => may(target, entry))
        .map(entry => entry.isDirectory() ? `${entry.name}/` : entry.name).sort();
      return clip(names.join('\n') || '(empty)');
    },
    read({ path: file, from = 1, lines = 200 }) {
      const all = textOf(open(file)).split('\n'), start = Math.max(1, Math.trunc(from) || 1), count = Math.min(800, Math.max(1, Math.trunc(lines) || 200));
      return clip(all.slice(start - 1, start - 1 + count).map((line, i) => `${start + i}\t${line.slice(0, MAX_LINE)}`).join('\n') || '(no such lines)');
    },
    // Plain text unless `regex`; whole-tree walks stop at the time or hit limit and say so.
    search({ path: where, text, regex = false, name = '' }) {
      if (typeof text !== 'string' || !text) throw new Error('give the text to find');
      let find;
      if (regex) { const pattern = new RegExp(text, 'i'); find = line => pattern.test(line); }
      else { const low = text.toLowerCase(); find = line => line.toLowerCase().includes(low); }
      const start = open(where), wanted = name ? denier([`**/${name}`]) : () => true;
      const hits = [], until = now() + SEARCH_MS, folders = [];
      let cut = '';
      const look = file => {
        let body;
        try { body = textOf(file); } catch { return; }
        for (const [i, line] of body.split('\n').entries()) {
          if (!find(line.slice(0, MAX_LINE))) continue;
          hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 240)}`);
          if (hits.length >= MAX_HITS) { cut = 'hits'; return; }
        }
      };
      if (fs.statSync(start).isDirectory()) folders.push(start); else if (wanted(path.basename(start))) look(start);
      while (folders.length && !cut) {
        const dir = folders.shift();
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const entry of entries) {
          if (cut) break;
          if (now() > until) { cut = 'time'; break; }
          // Links are followed only when named: a walk that followed them could loop or read a tree twice.
          const folder = entry.isDirectory();
          if (skipped.has(entry.name) || !folder && !(entry.isFile() && wanted(entry.name))) continue;
          const next = child(dir, entry.name);
          if (next && folder) folders.push(next); else if (next) look(next);
        }
      }
      return clip(hits.join('\n') || 'no match') + (cut ? `\n(stopped at the ${cut} limit; search a narrower folder)` : '');
    }
  };
}
const schema = (properties, required) => ({ type: 'object', additionalProperties: false, properties, required });
const string = description => ({ type: 'string', description });
export const toolList = [
  { name: 'list', description: 'List one folder.', inputSchema: schema({ path: string('Absolute folder path') }, ['path']) },
  { name: 'read', description: 'Read numbered lines of one text file (800 at most).', inputSchema: schema({ path: string('Absolute file path'), from: { type: 'integer', description: 'First line, 1-based' }, lines: { type: 'integer', description: 'How many lines (default 200)' } }, ['path']) },
  { name: 'search', description: 'Find text in a file or under a folder. Prefer the narrowest folder.', inputSchema: schema({ path: string('Absolute file or folder path'), text: string('What to find'), regex: { type: 'boolean', description: 'Treat text as a regular expression' }, name: string('Only files named like this, e.g. *.java') }, ['path', 'text']) }
].map(tool => ({ ...tool, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } }));
export function answer(request, calls) {
  const { id, method, params = {} } = request;
  if (id === undefined || id === null) return null;
  const reply = result => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') return reply({ protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'board-files', version: '1' } });
  if (method === 'ping') return reply({});
  if (method === 'tools/list') return reply({ tools: toolList });
  if (method === 'tools/call') {
    const call = Object.hasOwn(calls, params.name) ? calls[params.name] : null;
    try {
      if (!call) throw new Error('no such tool');
      return reply({ content: [{ type: 'text', text: call(params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) }] });
    } catch (error) { return reply({ content: [{ type: 'text', text: `${refused}${error.message}` }], isError: true }); }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } };
}
if (startedAs(import.meta.url)) {
  const { roots, deny } = JSON.parse(process.argv[2]);
  const calls = tools(roots, deny);
  readline.createInterface({ input: process.stdin }).on('line', line => {
    let request;
    try { request = JSON.parse(line); } catch { return; }
    const out = request && typeof request === 'object' ? answer(request, calls) : null;
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  }).on('close', () => process.exit(0));
}
