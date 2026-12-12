import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import readline from 'node:readline';
import * as core from './core.mjs';
import { askConfig, codexArgs, findProgram, neverRead } from './ask.mjs';
import { cleanPrototypeTitle, prototypeHtml } from './prototype-html.mjs';

const model = 'gpt-6.3-astra';
const guide = fs.readFileSync(new URL('./prototype-guide.md', import.meta.url), 'utf8');
const sourceKinds = new Set(['text', 'jira', 'advisor']);
const safeLine = /^[^\u0000-\u001f\u007f\u0085\u2028\u2029]+$/;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const problem = (status, message) => Object.assign(new Error(message), { status });
const fail = (status, message) => { throw problem(status, message); };
const directory = file => path.resolve(path.dirname(file), 'todo-prototypes', path.basename(file));
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writePrivate = (file, text) => fs.writeFileSync(file, text, { encoding: 'utf8', flag: 'wx', mode: 0o600 });

function prototypeSkill() {
  for (const root of ['.agents', '.codex']) {
    try {
      const location = path.join(os.homedir(), root, 'skills', 'prototype');
      const material = ['SKILL.md', 'UI.md', 'LOGIC.md'].map(name => {
        const file = path.join(location, name);
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 16 * 1024) throw new Error('Invalid prototype skill file.');
        return fs.readFileSync(file, 'utf8');
      }).join('\n\n');
      return {
        source: 'installed',
        instructions: `${guide}\n\nUse the installed prototype skill below for design and behavior. Follow the contract above for offline JSON output, exactly two comparison versions, no tools, and no repo, Git or issue changes.\n\n${material}`
      };
    } catch { /* Try the next standard location before using the bundled guide. */ }
  }
  return { source: 'bundled', instructions: guide };
}

function sourceOf(value) {
  if (!value || !sourceKinds.has(value.kind) || typeof value.text !== 'string' || !value.text.trim() ||
      Buffer.byteLength(value.text) > 32 * 1024 || value.text.includes('\0')) {
    fail(400, 'A prototype needs a text, Jira or advisor source of at most 32 KiB.');
  }
  const source = { kind: value.kind, text: value.text };
  for (const [field, limit] of [['label', 180], ['reference', 2048], ['project', 4096]]) {
    if (value[field] === undefined || value[field] === '') continue;
    if (typeof value[field] !== 'string' || value[field].length > limit || !safeLine.test(value[field])) {
      fail(400, `Invalid prototype source ${field}.`);
    }
    source[field] = value[field].trim();
  }
  if (source.project && !path.isAbsolute(source.project) && source.project !== '~' && !source.project.startsWith('~/')) {
    fail(400, 'The prototype project must be an absolute path.');
  }
  return source;
}

function prototypeTier(file) {
  try {
    const codex = askConfig(file)?.engines?.find(entry => entry.id === 'codex');
    if (codex?.tier) return codex.tier;
  } catch { /* fall back to the default service tier */ }
  return 'default';
}

function generateDraft(file, source, title, lang, skill, options) {
  const engine = core.agentConfig(file)?.prototypeEngine ?? 'codex';
  if (!['codex', 'opencode'].includes(engine)) fail(400, 'Unsupported prototypeEngine.');
  const open = engine === 'opencode';
  const label = open ? 'OpenCode Astra high' : 'GPT-6.3 Astra';
  const program = findProgram(engine, options.commandPath) || (open && findProgram('opencode2', options.commandPath));
  if (!program) fail(503, open ? 'OpenCode CLI is required for prototype generation.' : 'Codex CLI is required to generate a prototype with GPT-6.3 Astra.');
  const cwd = os.tmpdir();
  const args = open
    ? ['run', '--standalone', '--format', 'json', '--agent', 'sdlc-draft', '--model', 'openai/gpt-6.2-astra#high']
    : codexArgs({ engine: { model, effort: 'high', tier: prototypeTier(file) }, config: { deny: neverRead }, roots: [], system: skill.instructions, cwd });
  const input = JSON.stringify({ source: { kind: source.kind, text: source.text, label: source.label }, title, locale: lang });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^SDLC_TODO|^CODEX_(?:THREAD_ID|SESSION_ID)/.test(key)));
  if (open) {
    const permissions = [{ action: '*', resource: '*', effect: 'deny' }];
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
      permissions, agent: { 'sdlc-draft': { mode: 'primary', prompt: skill.instructions, permission: 'deny', steps: 1 } }
    });
  }
  if (options.commandPath) env.PATH = options.commandPath;
  return new Promise((resolve, reject) => {
    const detached = process.platform !== 'win32';
    const child = spawn(program, args, { cwd, env, detached, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const stream = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let message = '', completed = false, bytes = 0, finished = false;
    const kill = signal => {
      try { if (child.pid && detached) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* child has exited */ }
    };
    function stop(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      kill('SIGTERM');
      setTimeout(() => kill('SIGKILL'), 1000).unref();
      reject(error);
    }
    const timer = setTimeout(() => stop(problem(504, label + ' timed out while generating the prototype.')), 180000);
    child.once('error', () => stop(problem(503, label + ' could not start.')));
    child.stdin.on('error', () => { /* The CLI exited before reading the source */ });
    child.stdin.end(input);
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) stop(problem(502, label + ' returned too much prototype output.'));
    });
    stream.on('line', line => {
      if (finished) return;
      let event;
      try { event = JSON.parse(line); } catch {
        if (open) stop(problem(502, 'Invalid OpenCode event.'));
        return;
      }
      if (open) {
        if (event.type === 'text' && typeof event.part?.text === 'string') {
          message += event.part.text;
          completed = true;
        } else if (!['step_start', 'reasoning'].includes(event.type) &&
                   !(event.type === 'step_finish' && event.part?.reason === 'stop')) {
          stop(problem(502, 'OpenCode prototype failed or requested a tool.'));
        }
        return;
      }
      const item = event.item;
      if (item && !['agent_message', 'reasoning', 'todo_list', 'error'].includes(item.type)) {
        stop(problem(502, 'Prototype generation requested a tool. Retry with the feature requirements only.'));
      } else if (event.type === 'item.completed' && item?.type === 'agent_message') message = item.text;
      else if (event.type === 'turn.completed') completed = true;
    });
    child.once('close', code => {
      clearTimeout(timer);
      if (finished) return;
      finished = true;
      if (code !== 0 || !completed || typeof message !== 'string' || !message.trim()) {
        reject(problem(502, open ? 'OpenCode could not generate the prototype.' : 'GPT-6.3 Astra could not generate the prototype. Check that the local Codex CLI can run this model.'));
        return;
      }
      try { resolve(JSON.parse(message.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, ''))); }
      catch { reject(problem(502, label + ' returned an unreadable prototype. Retry generation.')); }
    });
  });
}

function draftAt(where) {
  try { return readJson(path.join(where, 'draft.json')); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') fail(404, 'Prototype revision not found.');
    throw error;
  }
}
function htmlAt(where, saved) {
  const bytes = fs.readFileSync(path.join(where, 'prototype.html'));
  if (hash(bytes) !== saved.sha) fail(409, 'The saved prototype HTML changed. Generate a new revision to review.');
  return bytes.toString('utf8');
}

function verifyBrief(where, saved) {
  if (hash(fs.readFileSync(path.join(where, 'handoff.md'))) !== saved.briefSha) {
    fail(409, 'The saved prototype handoff changed. Generate a new revision to review.');
  }
}
const approval = saved => hash(JSON.stringify(saved));
function reviewed(where, saved) {
  try { return fs.readFileSync(path.join(where, 'reviewed'), 'utf8') === approval(saved); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
export function hasApprovedPrototypeHandoff(file, item) {
  if (!item || !core.isPrototypeItem(item)) return false;
  const id = item.sdlc.slug.slice('prototype-'.length);
  const where = path.join(directory(file), id);
  if (item.brief !== path.join(where, 'handoff.md')) return false;
  try {
    const saved = draftAt(where);
    if (saved.id !== id || !reviewed(where, saved)) return false;
    htmlAt(where, saved);
    verifyBrief(where, saved);
    return true;
  } catch { return false; }
}
function sourceLink(source) {
  if (source.kind !== 'jira' || !source.reference) return null;
  try {
    const url = new URL(source.reference);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return { url: url.href, ...(source.label ? { label: source.label } : {}) };
  } catch { return null; }
}
function receipt(where) {
  try { return readJson(path.join(where, 'handoff.json')).itemId; }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function recordOnce(destination, content) {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    writePrivate(temporary, content);
    try { fs.linkSync(temporary, destination); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  } finally { fs.rmSync(temporary, { force: true }); }
}
const recordReceipt = (where, itemId) => recordOnce(path.join(where, 'handoff.json'), JSON.stringify({ itemId }));
function described(draft, where, itemId, compact = false) {
  const { sha, briefSha, ...summary } = draft;
  if (compact) {
    const { kind, label } = draft.source;
    summary.source = { kind, ...(label && { label }) };
  }
  return { ...summary, reviewed: reviewed(where, draft), itemId: itemId ?? receipt(where) ?? null };
}
function handoff(draft, where) {
  const artifact = path.join(where, 'prototype.html');
  const source = [
    draft.source.kind, draft.source.label, draft.source.reference
  ].filter(Boolean).map(part => `    ${part}`).join('\n');
  const text = draft.source.text.replace(/\r\n?/g, '\n').split('\n').map(line => `    ${line}`).join('\n');
  return [
    `# Reviewed prototype — ${draft.title}`,
    `The user reviewed revision ${draft.id}. Use the TO-BE view as evidence for intent and planning.\nFollow the project's SDLC intent and plan gates. No gate approval comes from prototype review.`,
    `[Standalone prototype HTML](${pathToFileURL(artifact).href})\n\nArtifact path\n\n    ${artifact}\n\nSHA-256\n\n    ${draft.sha}`,
    `## Source reference\n\n${source}`,
    `## Selected source text\n\nUse this excerpt as task context.\n\n${text}`
  ].join('\n\n') + '\n';
}
function publishDraft(root, saved, html) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const staging = fs.mkdtempSync(path.join(root, '.draft-'));
  const final = path.join(root, saved.id);
  try {
    const brief = handoff(saved, final);
    saved.briefSha = hash(brief);
    writePrivate(path.join(staging, 'draft.json'), JSON.stringify(saved));
    writePrivate(path.join(staging, 'prototype.html'), html);
    writePrivate(path.join(staging, 'handoff.md'), brief);
    fs.renameSync(staging, final);
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  return final;
}

export async function prototypeAction(file, request, options = {}) {
  const root = directory(file);
  const { op, id } = request ?? {};
  if (op === 'list') {
    let names;
    try { names = fs.readdirSync(root, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return { drafts: [] }; throw error; }
    const items = new Map(core.load(file).items.filter(core.isPrototypeItem).map(item => [item.sdlc.slug, item.id]));
    const drafts = names.filter(name => name.isDirectory() && core.prototypeIdPattern.test(name.name)).map(({ name }) => {
      const where = path.join(root, name);
      return described(draftAt(where), where, items.get(`prototype-${name}`), true);
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { drafts };
  }
  if (op === 'generate') {
    const source = sourceOf(request.source);
    if (request.title !== undefined && typeof request.title !== 'string') fail(400, 'Invalid prototype title.');
    const hint = cleanPrototypeTitle(request.title);
    const lang = ['en', 'ko'].includes(request.lang) ? request.lang : '';
    const skill = prototypeSkill();
    const spec = await generateDraft(file, source, hint, lang, skill, options);
    const { title, html } = prototypeHtml(spec, hint, lang);
    const saved = { id: randomUUID(), title, createdAt: new Date().toISOString(), source, skillSource: skill.source, sha: hash(html) };
    const where = publishDraft(root, saved, html);
    return { draft: { ...described(saved, where), html } };
  }
  if (!['get', 'review', 'implement'].includes(op)) fail(400, 'Unknown prototype action.');
  if (typeof id !== 'string' || !core.prototypeIdPattern.test(id)) fail(400, 'Invalid prototype revision.');
  const where = path.join(root, id);
  const saved = draftAt(where);
  if (saved.id !== id) fail(409, 'The prototype revision record changed.');
  const html = htmlAt(where, saved);
  if (op === 'review' || op === 'implement') verifyBrief(where, saved);
  if (op === 'review') recordOnce(path.join(where, 'reviewed'), approval(saved));
  if (fs.existsSync(path.join(where, 'reviewed')) && !reviewed(where, saved)) {
    fail(409, 'The reviewed prototype record changed. Generate a new revision to review.');
  }
  const existing = core.load(file).items.find(item => item.sdlc?.slug === `prototype-${id}`);
  const draft = { ...described(saved, where, existing?.id), html };
  if (op !== 'implement') return { draft };
  if (!draft.reviewed) fail(409, 'Review this prototype revision before starting implementation.');
  if (draft.itemId) {
    if (existing && !receipt(where)) recordReceipt(where, existing.id);
    return { itemId: draft.itemId, draft };
  }
  const item = await core.add(file, draft.title, {
    exactTitle: true, uniqueSlug: true, slug: `prototype-${id}`, by: 'human',
    project: draft.source.project || '', link: sourceLink(draft.source), brief: path.join(where, 'handoff.md')
  });
  recordReceipt(where, item.id);
  return { itemId: item.id, draft: { ...draft, itemId: item.id } };
}
