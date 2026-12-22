import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { displayCommand, shellWord } from './status.mjs';

const execute = promisify(execFile);
const defaultKit = fileURLToPath(new URL('../', import.meta.url));
const header = '# To-do\n\n<!-- sdlc-kit to-do. Agents work Open items top-down and stop at one waiting for you. One item per "- [ ]" line; its indented lines are fields and history. -->\n\n';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const fail = (message, code = 2) => { throw Object.assign(new Error(message), { code }); };
const line = value => {
  const text = String(value ?? '').trim();
  if (/[\r\n]/.test(text)) fail('fields must fit on one line');
  return text;
};
const relativeProjectError = 'relative project path: write an absolute or ~/ path';
const isRelativeProject = project => !!project && project !== '~' && !/^(?:~\/|\/|[A-Za-z]:[\\/]|\\\\)/.test(project);
function normalizeProject(value) {
  const project = line(value);
  return isRelativeProject(project) ? path.resolve(project) : project;
}
export function projectPath(project) {
  if (isRelativeProject(project)) throw Object.assign(new Error(relativeProjectError), { status: 409 });
  return project === '~' ? os.homedir() : project.startsWith('~/') ? path.join(os.homedir(), project.slice(2)) : project;
}
// Bash stdout is not covered by MSYS's native-process argument conversion.
export async function nativePath(value, { platform = process.platform, runner = execute } = {}) {
  if (platform !== 'win32' || !value.startsWith('/') || value.startsWith('//')) return value;
  const { stdout } = await runner('bash', ['-c', 'cygpath -w -- "$1"', 'sdlc-path', value]);
  return stdout.replace(/\r?\n$/, '');
}
export const todoPath = () => process.env.SDLC_TODO || path.join(os.homedir(), '.sdlc', 'todo.md');
export const agentPath = (file = todoPath()) => process.env.SDLC_TODO_AGENT || path.join(path.dirname(file), 'todo-agent.json');
export const sessionPath = () => process.env.SDLC_TODO_SESSION || path.join(path.dirname(todoPath()), 'todo-web.json');
export function stamp(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
// An assigned ticket can acquire a slug while a worker and a mirrored thread still hold its ID.
// Only a new attachment records the original title. Existing lists keep their current IDs.
const assignmentSeed = '  - assignment-title: ';
export function itemId(item) {
  const seed = item.notes?.find(note => note.startsWith(assignmentSeed))?.slice(assignmentSeed.length);
  return createHash('sha1').update(`${item.project || ''}\0${seed || item.sdlc?.slug || item.title}`).digest('hex').slice(0, 6);
}
const isAnswer = event => (event.who === 'human' && event.what.startsWith('reply — ')) ||
  (event.who === 'agent' && event.what.startsWith('chat answer — '));
const isWait = event => (event.who === 'agent' && event.what.startsWith('waiting — ')) ||
  (event.who === 'sdlc' && event.what.startsWith('NEEDS-HUMAN — '));
const isRead = event => event.who === 'agent' && event.what === 'read replies';
const lastIndex = (item, match) => item.events.reduce((last, event, i) => match(event) ? i : last, -1);
// A status read can find a new gate after the human answered and before an agent took the answer. The gate event is then
// followed by this mark: it asked nothing the human has seen, so the answer still belongs to the wait before it.
const answerKept = 'answer kept';
const lastWait = item => item.events.reduce((last, event, i, events) =>
  isWait(event) && !(events[i + 1]?.who === 'agent' && events[i + 1].what === answerKept) ? i : last, -1);
// Only an explicit fix request hands a block to an agent; a plain reply leaves it stopped.
export const fixRequest = 'fix requested';
const fixPending = item => lastIndex(item, event => event.who === 'human' && event.what === fixRequest) > lastIndex(item, isRead);
// What the item last waited for, kept after a reply clears the wait so an agent can tell an answer changed nothing.
export function asked(item) {
  const last = item.events[lastWait(item)];
  return last ? last.what.replace(/^(waiting|NEEDS-HUMAN) — /, '') : '';
}
export function replies(item) {
  const from = lastWait(item);
  return item.events.filter((event, i) => i > from && isAnswer(event));
}
// Human replies no agent has been handed yet; next and take mark them read.
export function unread(item) {
  const from = Math.max(lastWait(item), lastIndex(item, isRead));
  return item.events.filter((event, i) => i > from && event.who === 'human' && isAnswer(event));
}
// Replays the history the way derive() reads the item: an agent's question, an sdlc gate, someone else's turn, and whether
// the last wait was heard. `answered` is a human reply written while the card waited for the human and not read by an agent
// yet; any other reply answers no question. A blocked status leaves the gate as it was; the call may only have failed.
function openWaits(events) {
  const open = { question: false, gate: false, others: false, heard: false, answered: false };
  events.forEach((event, i) => {
    const { who, what } = event;
    if (isWait(event)) {
      if (who === 'sdlc') open.gate = true; else Object.assign(open, { question: true, others: false });
      if (!(events[i + 1]?.who === 'agent' && events[i + 1].what === answerKept)) open.heard = open.answered = false;
    } else if (isRead(event)) open.answered = false;
    else if (isAnswer(event)) {
      if (who === 'human' && !open.heard && (open.question || open.gate && !open.others)) open.answered = true;
      if (who === 'human') open.others = false;
      open.question = false; open.heard = true;
    } else if (who === 'agent' && what.startsWith('waiting on others — ')) Object.assign(open, { question: false, others: true });
    else if (who === 'agent' && what === 'others cleared') open.others = false;
    else if (who === 'agent' && what.startsWith('resumed')) open.question = open.others = false;
    else if (who === 'human' && what.startsWith('approved ') || who === 'sdlc' && !what.startsWith('BLOCKED')) open.gate = false;
  });
  return open;
}
const sameWaits = (a, b) => Object.keys(a).every(key => a[key] === b[key]);
function derive(item) {
  // A file edit has no trustworthy cwd, even before a slug is attached.
  if (isRelativeProject(item.project)) item.error = relativeProjectError;
  else delete item.error;
  // An agent's own wait for the human outranks an sdlc BLOCKED it has already seen (e.g. a legacy slug); a call error does not.
  item.status = item.done ? 'done' : item.error || item.sdlc?.state === 'BLOCKED' && !(item.waiting && !replies(item).length) ? 'blocked' :
    // An agent's "someone else answers first" outranks an sdlc NEEDS-HUMAN it has already seen; its own wait does not.
    // A command left for the human to run (exec) is their turn until a run succeeds or someone clears it.
    item.exec && !item.done || ((item.waiting || item.sdlc?.state === 'NEEDS-HUMAN' && !item.others) && !replies(item).length) ? 'waiting' :
    // Waiting on someone else (a planner, QA): neither the human nor an agent can act until they answer.
    item.others && !unread(item).length ? 'others' : 'workable';
  item.unread = unread(item).length;
  item.fixRequested = item.status === 'blocked' && !item.error && fixPending(item);
  return item;
}
function identify(model) {
  const used = new Set();
  for (const item of model.items) {
    const base = itemId(item);
    let id = base, n = 2;
    while (used.has(id)) id = `${base}-${n++}`;
    used.add(id);
    item.id = id;
    derive(item);
  }
  return model;
}
export function linkLabel(url) {
  const parsed = new URL(url);
  const jira = parsed.pathname.match(/\/browse\/([^/]+)\/?$/);
  const github = parsed.hostname === 'github.com' && parsed.pathname.match(/^\/[^/]+\/([^/]+)\/(?:issues|pull)\/(\d+)\/?$/);
  return jira ? jira[1] : github ? `${github[1]}#${github[2]}` : parsed.host;
}
function linkValue(value) {
  if (!value) return null;
  const url = line(typeof value === 'string' ? value : value.url);
  try {
    if (!/^https?:$/.test(new URL(url).protocol)) return null;
    return { label: line(value.label || linkLabel(url)), url };
  } catch { return null; }
}
export function parseText(text) {
  const words = line(text).split(/\s+/).filter(Boolean);
  let project = '', link = null;
  const title = [];
  for (const word of words) {
    if (!link && /^https?:\/\//i.test(word)) link = linkValue(word);
    else if (!project && /^(?:~\/|\/|\.\/|[A-Za-z]:\\)/.test(word)) project = word;
    else title.push(word);
  }
  return { title: title.join(' '), project, link };
}
function parse(source) {
  const rawLines = source.split('\n');
  const lines = rawLines.map(text => text.replace(/\r$/, ''));
  const open = lines.indexOf('## Open');
  const first = lines.findIndex(s => /^- \[[ xX]\] |^## Done$/.test(s));
  const boundary = open >= 0 ? open : first >= 0 ? first : lines.length;
  const preamble = rawLines.slice(0, boundary).join('\n') + (boundary < lines.length ? '\n' : '');
  const model = { preamble, items: [] };
  let section = 'open', item;
  for (const text of lines.slice(boundary)) {
    if (text === '## Open' || text === '## Done') { section = text === '## Done' ? 'done' : 'open'; item = null; continue; }
    const match = text.match(/^- \[([ xX])\] (.*)$/);
    if (match) {
      const checked = match[1].toLowerCase() === 'x';
      item = { id: '', title: match[2].replace(/^~~(.*)~~$/, '$1'), done: section === 'done' || checked,
        project: '', link: null, sdlc: null, waiting: '', others: '', brief: '', repos: [], choices: [], pick: null, suggest: '', run: '', exec: null, execResult: null, pin: false, events: [], notes: [] };
      if (checked && section === 'open') item.checkedOpen = true;
      model.items.push(item);
      continue;
    }
    if (!item || !/^\s+/.test(text)) continue;
    let field;
    if ((field = text.match(/^  - project: (.*)$/))) item.project = field[1];
    else if ((field = text.match(/^  - link: \[(.*)\]\((.*)\)$/))) item.link = linkValue({ label: field[1], url: field[2] });
    else if ((field = text.match(/^  - sdlc: (.*)$/))) {
      const [slug, phase = '', ...rest] = field[1].split(' · ');
      const stateAction = rest.join(' · ');
      const sep = stateAction.indexOf(' — ');
      item.sdlc = { slug, phase, state: sep < 0 ? stateAction : stateAction.slice(0, sep), action: sep < 0 ? '' : stateAction.slice(sep + 3) };
    } else if ((field = text.match(/^  - waiting: (.*)$/))) item.waiting = field[1];
    else if ((field = text.match(/^  - others: (.*)$/))) item.others = field[1];
    else if ((field = text.match(/^  - brief: (.*)$/))) item.brief = field[1];
    else if ((field = text.match(/^  - repos: (.*)$/))) item.repos = repoList(field[1], { strict: false });
    else if ((field = text.match(/^  - choices: (.*)$/))) { item.choices = choiceList(field[1], { strict: false }); item.pick = null; }
    else if ((field = text.match(/^  - pick: (.*)$/))) item.pick = pickIndex(field[1], item.choices, { strict: false });
    else if ((field = text.match(/^  - suggest: (.*)$/))) item.suggest = field[1];
    else if ((field = text.match(/^  - run: (.*)$/))) item.run = field[1];
    // A hand-edited exec line that is not a valid command stays in the file as a note, never run and never lost.
    else if ((field = text.match(/^  - exec: (.*)$/)) && execValue(field[1], { strict: false })) item.exec = execValue(field[1], { strict: false });
    else if ((field = text.match(/^  - execResult: (.*)$/)) && execResultValue(field[1])) item.execResult = execResultValue(field[1]);
    else if (text === '  - pin: yes') item.pin = true;
    else if ((field = text.match(/^  - (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) ([^:]+): (.*)$/))) item.events.push({ at: field[1], who: field[2], what: field[3] });
    else item.notes.push(text);
  }
  return identify(model);
}
export function load(file = todoPath()) {
  try { return parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return { preamble: header, items: [] }; }
}
// Nothing written to todo.md may break a line: a newline inside an event or field would start a forged field.
// JSON.stringify escapes \n and \r but leaves U+0085, U+2028 and U+2029 raw, which some readers treat as line ends.
const breaks = /[\r\n\u0085\u2028\u2029]/g;
const breakEscape = c => ({ '\r': '\\r', '\n': '\\n' })[c] || `\\u${c.codePointAt(0).toString(16).padStart(4, '0')}`;
const safeLine = text => String(text).replace(breaks, breakEscape);
const oneLineJson = value => JSON.stringify(value).replace(breaks, breakEscape);
function renderItem(item) {
  const lines = [`- [${item.done ? 'x' : ' '}] ${item.done ? `~~${item.title}~~` : item.title}`];
  if (item.project) lines.push(`  - project: ${item.project}`);
  const link = linkValue(item.link);
  if (link) lines.push(`  - link: [${link.label}](${link.url})`);
  if (item.sdlc) {
    const s = item.sdlc;
    lines.push(`  - sdlc: ${s.slug}${s.phase ? ` · ${s.phase}` : ''}${s.state ? ` · ${s.state}${s.action ? ` — ${s.action}` : ''}` : ''}`);
  }
  if (item.waiting) lines.push(`  - waiting: ${item.waiting}`);
  if (item.others) lines.push(`  - others: ${item.others}`);
  if (item.brief) lines.push(`  - brief: ${item.brief}`);
  if (item.repos?.length) lines.push(`  - repos: ${item.repos.join(', ')}`);
  if (item.choices?.length) lines.push(`  - choices: ${item.choices.join(' | ')}`);
  if (item.choices?.length && item.pick) lines.push(`  - pick: ${item.pick}`);
  if (item.suggest) lines.push(`  - suggest: ${item.suggest}`);
  if (item.run) lines.push(`  - run: ${item.run}`);
  if (item.exec) lines.push(`  - exec: ${oneLineJson(item.exec)}`);
  if (item.execResult) lines.push(`  - execResult: ${oneLineJson(item.execResult)}`);
  if (item.pin) lines.push('  - pin: yes');
  for (const e of item.events) lines.push(`  - ${e.at} ${e.who}: ${safeLine(e.what)}`);
  lines.push(...item.notes);
  return lines.join('\n');
}
export function itemVersion(item, model) {
  const block = renderItem(item);
  const identical = model.items.filter(candidate => renderItem(candidate) === block);
  return createHash('sha256').update(JSON.stringify([block, identical.indexOf(item), identical.length])).digest('hex');
}
export function serialize(model) {
  const group = done => model.items.filter(item => item.done === done).map(renderItem).join('\n\n');
  return `${model.preamble ?? header}## Open\n\n${group(false)}${group(false) ? '\n\n' : ''}## Done\n\n${group(true)}${group(true) ? '\n' : ''}`;
}
// Only known state events may be superseded. Answers, read receipts and arbitrary
// notes remain history in the inbox; their positions determine who acts next.
function stateKind(event) {
  if (event.who === 'agent') {
    if (event.what.startsWith('waiting — ')) return 'agent:waiting';
    if (event.what === 'brief cleared' || /^brief (?:\/|[A-Za-z]:[\\/]|\\\\)/.test(event.what)) return 'agent:brief';
    if (event.what.startsWith('suggest — ') || event.what === 'suggest cleared') return 'agent:suggest';
    if (event.what.startsWith('working — ') || event.what === 'working cleared') return 'agent:working';
  }
  if (event.who === 'sdlc') {
    const state = event.what.match(/^(READY|NEEDS-HUMAN|BLOCKED|DONE) — /)?.[1];
    if (state) return `sdlc:${state}`;
  }
  return '';
}
const RECENT_SETTING_EVENTS = 12;
function settingKind(event) {
  if (event?.who !== 'agent') return '';
  if (event.what.startsWith('choices ')) return 'choices';
  if (event.what.startsWith('waiting on others — ') || event.what === 'others cleared') return 'others';
  return '';
}
function isSettingChoiceReply(event, choices) {
  if (event?.who !== 'human' || !isAnswer(event)) return false;
  const reply = event.what.slice('reply — '.length).trim().toLowerCase();
  if (!reply) return false;
  return choices.some(choice => choice.trim().toLowerCase() === reply) ||
    pickIndex(reply, choices, { strict: false }) !== null;
}
function supersededSettingEvents(item) {
  const superseded = new Set();
  const { events } = item;
  if (events.length <= RECENT_SETTING_EVENTS) return superseded;
  const choiceReplies = new Set(), choiceChanges = new Set();
  if (item.pin && item.choices.length) {
    const firstChoices = events.findIndex(event => settingKind(event) === 'choices');
    let choices = item.choices, previous;
    for (let i = Math.max(0, firstChoices); i < events.length; i++) {
      const event = events[i];
      if (settingKind(event) === 'choices') {
        // Keep changes in the live history so a later compaction can still resolve older replies.
        if (event.what !== previous) {
          choiceChanges.add(i);
          choices = event.what === 'choices cleared' ? [] : choiceList(event.what.slice('choices '.length), { strict: false });
          previous = event.what;
        }
      } else if (isSettingChoiceReply(event, item.choices) && isSettingChoiceReply(event, choices)) {
        choiceReplies.add(i);
      }
    }
  }
  const completed = [];
  for (let i = 0; i < events.length;) {
    const start = i, kinds = new Set();
    while (settingKind(events[i])) kinds.add(settingKind(events[i++]));
    const answer = events[i], receipt = events[i + 1];
    if (kinds.size === 2 && answer?.who === 'human' && isAnswer(answer) && receipt && isRead(receipt)) {
      completed.push([start, ++i]);
      i++;
      continue;
    }
    // Pinned setting items also record cycles as human reply -> agent note/choices/others -> read replies.
    if (i === start && choiceReplies.has(i)) {
      let j = i + 1, sawOthers = false;
      while (j < events.length && j - i <= 5 && events[j]?.who === 'agent' && !isRead(events[j]) && !isWait(events[j])) {
        if (settingKind(events[j]) === 'others') sawOthers = true;
        j++;
      }
      if (sawOthers && events[j] && isRead(events[j])) {
        completed.push([start, j]);
        i = j + 1;
        continue;
      }
    }
    if (i === start) i++;
  }
  // Keep the last completed cycle, the active cycle, the newest events and
  // every answer still visible after the last wait. Unknown events never enter a cycle.
  const waitAt = lastWait(item);
  // Command completion checks whether a wait was recorded after the command started.
  const lastOutsideWait = lastIndex(item, event => event.who === 'agent' && event.what.startsWith('waiting on others — '));
  for (const [start, end] of completed.slice(0, -1)) {
    if (end >= events.length - RECENT_SETTING_EVENTS) break;
    for (let i = start; i <= end; i++) {
      if (!choiceChanges.has(i) && i !== waitAt && i !== lastOutsideWait && (i <= waitAt || !isAnswer(events[i]))) superseded.add(i);
    }
  }
  return superseded;
}
function compactEvents(model, collapseSettings = false) {
  const history = [];
  for (const item of model.items) {
    const reply = lastIndex(item, event => event.who === 'human' && event.what.startsWith('reply — '));
    const latest = new Map();
    // A kept answer leaves the wait it belongs to older than the newest gate; without that wait, read answers come back.
    const waitAt = lastWait(item);
    item.events.forEach((event, i) => { const kind = stateKind(event); if (kind) latest.set(kind, i); });
    const setting = collapseSettings && (item.pin || item.choices.length);
    const recent = setting ? item.events.length - RECENT_SETTING_EVENTS : Infinity;
    const superseded = setting ? supersededSettingEvents(item) : new Set();
    const removed = [];
    const kept = item.events.filter((event, i) => {
      const kind = stateKind(event);
      if (i >= recent) return true;
      if (!superseded.has(i) && (event.who === 'human' || reply >= 0 && i > reply || !kind || latest.get(kind) === i || i === waitAt)) return true;
      removed.push(event); return false;
    });
    // Older events stay while they still decide what is open.
    if (removed.length && sameWaits(openWaits(kept), openWaits(item.events))) {
      item.events = kept;
      history.push({ id: item.id, events: removed });
    }
    derive(item);
  }
  return history;
}
function completedOverflow(model) {
  const overflow = model.items.filter(item => item.done).slice(30);
  model.items = model.items.filter(item => !overflow.includes(item));
  return overflow;
}
// Append before replacing the inbox: a failed append leaves the source intact.
// A crash between append and rename can duplicate history on retry, never lose it.
function append(file, text, heading = '') {
  const fd = fs.openSync(file, 'a');
  try { fs.writeFileSync(fd, (fs.fstatSync(fd).size === 0 ? heading : '') + text, 'utf8'); }
  finally { fs.closeSync(fd); }
}
function saveHistory(file, history) {
  if (!history.length) return;
  const directory = path.join(path.dirname(file), 'todo-history');
  fs.mkdirSync(directory, { recursive: true });
  for (const { id, events } of history) {
    append(path.join(directory, `${id}.log`), events.map(e => `  - ${e.at} ${e.who}: ${e.what}\n`).join(''));
  }
}
function fileBytes(file) {
  try { return fs.statSync(file).size; }
  catch (error) { if (error.code !== 'ENOENT') throw error; return 0; }
}
export async function compact(file = todoPath(), { dryRun = false } = {}) {
  const report = model => {
    const beforeBytes = fileBytes(file);
    const history = compactEvents(model, true), overflow = completedOverflow(model);
    return { beforeBytes, afterBytes: Buffer.byteLength(serialize(model)),
      archivedEvents: history.reduce((count, entry) => count + entry.events.length, 0),
      archivedItems: overflow.length, historyFiles: history.map(entry => `${entry.id}.log`), dryRun };
  };
  if (dryRun) { const model = load(file); normalize(model); return report(model); }
  // Preview on a copy; mutate performs the same compaction and preserves its
  // preimage for append-before-rename ordering and the existing sidecar handling.
  return mutate(file, model => report(structuredClone(model)), undefined, { collapseSettings: true });
}
function event(item, who, what) { item.events.push({ at: stamp(), who, what: safeLine(what) }); derive(item); }
function finish(model, item, who, what) {
  item.done = true;
  item.waiting = '';
  item.others = '';
  item.suggest = '';
  item.run = '';
  item.exec = null;
  event(item, who, what);
  model.items.splice(model.items.indexOf(item), 1);
  const firstDone = model.items.findIndex(i => i.done);
  model.items.splice(firstDone < 0 ? model.items.length : firstDone, 0, item);
}
function normalize(model) {
  for (const item of [...model.items]) {
    if (item.checkedOpen) { delete item.checkedOpen; finish(model, item, 'human', 'done'); }
    if (replies(item).length) item.waiting = '';
  }
  identify(model);
}
const lockLost = Symbol('lock ownership lost');
export async function atomicWrite(file, text, owns = () => true, mode) {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, text, { encoding: 'utf8', mode });
    if (mode !== undefined) fs.chmodSync(temp, mode);
    for (let attempt = 0; ; attempt++) {
      try { if (!owns()) throw lockLost; fs.renameSync(temp, file); break; }
      catch (error) { if (!['EPERM', 'EBUSY'].includes(error.code) || attempt >= 5) throw error; await pause(20 * (attempt + 1)); }
    }
  } finally { try { fs.unlinkSync(temp); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
}
function cleanupTemps(file) {
  const prefix = `.${path.basename(file)}.`;
  const suffix = /^\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;
  for (const name of fs.readdirSync(path.dirname(file))) {
    if (!name.startsWith(prefix) || !suffix.test(name.slice(prefix.length))) continue;
    const temp = path.join(path.dirname(file), name);
    try {
      const stat = fs.lstatSync(temp);
      if (stat.isFile() && Date.now() - stat.mtimeMs > 3600000) fs.unlinkSync(temp);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
// Move the observed lock aside atomically; a delayed reclaimer may find a
// successor there. Restore that successor without clobbering a newer owner.
function removeLock(lock, observed, staleOnly, moved) {
  try { fs.renameSync(lock, moved); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  try {
    if (fs.readFileSync(moved, 'utf8') !== observed ||
        (staleOnly && Date.now() - fs.statSync(moved).mtimeMs <= 10000)) {
      try { fs.linkSync(moved, lock); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
  } finally { fs.unlinkSync(moved); }
}
// Unique per-process markers coordinate the short reclaim/commit sections.
// They are never reused: dead-process cleanup cannot remove a successor's marker.
const unlink = file => { try { fs.unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; } };
// A marker is an empty directory: every write makes and removes two, and on some machines deleting a file
// takes seconds while rmdir does not. A marker left by an older kit is a file: rmdir fails on it (the code
// differs by platform) and unlink removes it, or reports why neither could.
const unmark = marker => { try { fs.rmdirSync(marker); } catch { unlink(marker); } };
function markers(lock, kind) {
  const prefix = `${path.basename(lock)}.${kind}-`, active = [];
  for (const name of fs.readdirSync(path.dirname(lock))) {
    if (!name.startsWith(prefix) || !/^\d+-[a-f0-9-]+$/.test(name.slice(prefix.length))) continue;
    const marker = path.join(path.dirname(lock), name), pid = Number(name.slice(prefix.length).split('-')[0]);
    try { process.kill(pid, 0); active.push(marker); }
    catch (error) {
      if (error.code !== 'ESRCH') { if (error.code === 'EPERM') { active.push(marker); continue; } throw error; }
      const moved = `${marker}.moved`;
      try { fs.linkSync(moved, lock); } catch (e) { if (!['ENOENT', 'EEXIST'].includes(e.code)) throw e; }
      unlink(moved); unmark(marker);
    }
  }
  return active;
}
function mark(lock, kind) {
  const marker = `${lock}.${kind}-${process.pid}-${randomUUID()}`;
  fs.mkdirSync(marker);
  return marker;
}
async function waitMarkers(lock, kind) {
  const deadline = Date.now() + 2000;
  while (markers(lock, kind).length) {
    if (Date.now() >= deadline) throw new Error(`timed out waiting for lock: ${lock}`);
    await pause(5);
  }
}
function ownsLock(lock, owner) {
  try { return fs.readFileSync(lock, 'utf8') === owner; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function committing(lock, owner, fn, required = true) {
  for (;;) {
    await waitMarkers(lock, 'reclaim');
    const marker = mark(lock, 'commit');
    try {
      // A reclaimer that arrived first wins; withdraw before waiting for it.
      if (markers(lock, 'reclaim').length) continue;
      if (!ownsLock(lock, owner)) { if (required) throw lockLost; return; }
      return await fn();
    } finally { unmark(marker); }
  }
}
async function reclaim(lock, observed) {
  const marker = mark(lock, 'reclaim');
  try {
    await waitMarkers(lock, 'commit');
    removeLock(lock, observed, true, `${marker}.moved`);
  } finally { unmark(marker); }
}
// Windows refuses to open a lock file another process is still deleting (EPERM): the lock is busy, not broken.
const pendingDelete = error => process.platform === 'win32' && error.code === 'EPERM';
export async function mutate(file, fn, onSaved, { collapseSettings = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = `${file}.lock`, deadline = Date.now() + 2000;
  for (;;) {
    let fd;
    while (fd === undefined) {
      await waitMarkers(lock, 'reclaim');
      try { fd = fs.openSync(lock, 'wx'); }
      catch (error) {
        if (error.code !== 'EEXIST' && !pendingDelete(error)) throw error;
        try {
          const observed = fs.readFileSync(lock, 'utf8');
          if (Date.now() - fs.statSync(lock).mtimeMs > 10000) {
            await reclaim(lock, observed); continue;
          }
        } catch (e) { if (e.code === 'ENOENT') continue; if (!pendingDelete(e)) throw e; }
        if (Date.now() >= deadline) throw new Error(`timed out waiting for lock: ${lock}`);
        await pause(20);
      }
    }
    const owner = randomUUID();
    const owns = () => ownsLock(lock, owner);
    let heartbeatError;
    const heartbeat = setInterval(() => {
      try { const now = new Date(); fs.futimesSync(fd, now, now); }
      catch (error) { heartbeatError = error; }
    }, 1000);
    heartbeat.unref();
    try {
      fs.writeFileSync(fd, owner);
      await waitMarkers(lock, 'reclaim');
      if (!owns()) throw lockLost;
      await committing(lock, owner, () => cleanupTemps(file));
      const model = load(file);
      normalize(model);
      const before = new Map(model.items.map(item => [item, item.id]));
      // Includes TUI operations, which use mutate directly for compare-before-write and undo.
      const managed = model.items.filter(isFactoryItem).map(i => [i, i.title, i.project, i.sdlc.slug, i.done]);
      const result = await fn(model);
      for (const [item, title, project, slug, done] of managed) {
        if (!model.items.includes(item) || item.title !== title || item.project !== project || item.sdlc?.slug !== slug ||
            (item.done !== done && !(item.done && item.sdlc?.state === 'DONE' && item.events.at(-1)?.who === 'sdlc')))
          throw Object.assign(new Error('Managed goal identity and completion belong to SDLC'), { status: 409 });
      }
      if (heartbeatError) throw heartbeatError;
      return await committing(lock, owner, async () => {
        normalize(model);
        const history = compactEvents(model, collapseSettings);
        saveHistory(file, history);
        const overflow = completedOverflow(model);
        if (overflow.length) {
          const archive = path.join(path.dirname(file), 'todo-archive.md');
          append(archive, overflow.map(renderItem).join('\n\n') + '\n\n', '# To-do archive\n\n');
        }
        await atomicWrite(file, serialize(model), owns);
        await followIds(file, before, model);
        // Observe the persisted postimage before releasing the original mutation lock.
        onSaved?.(model, result);
        return result;
      });
    } catch (error) { if (error !== lockLost) throw error; }
    finally {
      try { await committing(lock, owner, () => fs.unlinkSync(lock), false); }
      finally { clearInterval(heartbeat); fs.closeSync(fd); }
    }
    // A reclaimer displaced this owner: re-read and apply the operation again.
  }
}
export function findItem(model, idOrSlug) {
  const id = model.items.find(item => item.id === idOrSlug);
  if (id) return id;
  const matches = model.items.filter(item => item.sdlc?.slug === idOrSlug);
  if (matches.length > 1) fail(`ambiguous slug: ${idOrSlug}`, 1);
  if (!matches.length) fail(`item not found: ${idOrSlug}`, 1);
  return matches[0];
}
// The repositories the work changes, shown on every view (e.g. "web-api, admin-api").
// A hand-edited file keeps loading: parsing drops a bad name, only the command refuses one.
const repoName = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
export function repoList(value, { strict = true } = {}) {
  const names = [...new Set(String(value ?? '').split(/[\s,]+/).filter(Boolean))];
  if (strict && names.some(name => !repoName.test(name))) fail(`invalid repository name: ${value}`);
  return names.filter(name => repoName.test(name));
}
// Answers a human can pick with one click (e.g. "proceed | fix first | hold"); pick is the
// 1-based recommended one. Like repos, parsing keeps a hand-edited bad line loading.
export const maxChoices = 6;
export function choiceList(value, { strict = true } = {}) {
  const text = strict ? line(value) : String(value ?? '');
  if (!text.trim()) return [];
  const labels = text.split('|').map(label => label.trim());
  if (strict && labels.some(label => !label)) fail(`empty choice label: ${value}`);
  if (strict && labels.length > maxChoices) fail(`at most ${maxChoices} choices`);
  return labels.filter(Boolean).slice(0, maxChoices);
}
export function pickIndex(value, choices, { strict = true } = {}) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim(), pick = Number(text);
  if (/^\d+$/.test(text) && pick >= 1 && pick <= choices.length) return pick;
  if (strict) fail(`invalid --pick: ${value} (1 to ${choices.length})`);
  return null;
}
// A brief is a markdown file a human reads before deciding; only an absolute path is trusted.
function briefPath(value) {
  const brief = line(value);
  if (brief && !path.isAbsolute(brief)) fail('brief must be an absolute path');
  return brief;
}
export function adviceIdOf(item) {
  for (const e of item?.events || []) {
    const m = typeof e?.what === 'string' ? e.what.match(/^advice:([a-z0-9_-]{1,64})$/) : null;
    if (m) return m[1];
  }
  return null;
}
export async function add(file, text, options = {}) {
  const parsed = options.exactTitle ? { title: text, project: '', link: null } : parseText(text);
  const brief = briefPath(options.brief);
  const project = normalizeProject(options.project ?? parsed.project), slug = line(options.slug || '');
  // A stable marker event (e.g. advice:<id>) written in the same save as the task: a retry finds the task it made.
  const uniqueEvent = options.uniqueEvent === undefined ? '' : String(options.uniqueEvent);
  if (options.uniqueEvent !== undefined && (!uniqueEvent.trim() || /[\r\n\0]/.test(uniqueEvent))) fail('invalid unique event');
  return mutate(file, model => {
    if (uniqueEvent) {
      const existing = model.items.find(i => (i.events || []).some(e => e.what === uniqueEvent));
      if (existing) return existing;
    }
    if (slug) {
      const existing = model.items.find(i => i.sdlc?.slug === slug && (options.uniqueSlug || i.project === project));
      if (existing) return existing;
    }
    const title = line(parsed.title || slug);
    if (!title) fail('title or --slug required');
    const by = line(options.by || 'agent');
    if (!/^[^:\r\n]+$/.test(by)) fail('invalid event author');
    const item = { id: '', title, done: false, project, link: linkValue(options.link ?? parsed.link),
      sdlc: slug ? { slug, phase: 'intent', state: '', action: '' } : null, waiting: '', brief, repos: [], choices: [], pick: null, suggest: '', run: '', exec: null, execResult: null, events: [], notes: [] };
    const firstDone = model.items.findIndex(i => i.done);
    const firstUnpinned = options.top === true ? model.items.findIndex(i => !i.done && !i.pin) : -1;
    const at = firstUnpinned >= 0 ? firstUnpinned : (firstDone < 0 ? model.items.length : firstDone);
    model.items.splice(at, 0, item);
    event(item, by, 'added');
    if (uniqueEvent) event(item, by, uniqueEvent);
    identify(model);
    return item;
  });
}
export const update = (file, id, fn, version) => mutate(file, async model => {
  const item = version === undefined ? findItem(model, id) : model.items.find(item => item.id === id);
  if (version !== undefined && (!item || itemVersion(item, model) !== version)) {
    throw Object.assign(new Error('This item changed. Reload and try again.'), { status: 409 });
  }
  await fn(item, model);
  identify(model);
  return item;
});
export const edit = (file, id, changes, version) => update(file, id, item => {
  if ('title' in changes) item.title = line(changes.title);
  if ('project' in changes) item.project = normalizeProject(changes.project);
  if (!item.title) fail('title required');
  if ('link' in changes) item.link = linkValue(changes.link);
  event(item, 'human', 'edited');
}, version);
export const move = (file, id, delta, version) => update(file, id, (item, model) => {
  const group = model.items.filter(i => i.done === item.done), from = group.indexOf(item);
  const to = Math.max(0, Math.min(group.length - 1, from + delta));
  const target = model.items.indexOf(group[to]);
  model.items.splice(model.items.indexOf(item), 1);
  model.items.splice(target, 0, item);
}, version);
export const remove = (file, id, version) => update(file, id, (item, model) => { model.items.splice(model.items.indexOf(item), 1); }, version);
export const done = (file, id, words = '', by = 'agent', version) => update(file, id, (item, model) => {
  if (isFactoryItem(item)) throw Object.assign(new Error('Factory goals close through SDLC'), { status: 409 });
  finish(model, item, by, `done${words ? ` — ${line(words)}` : ''}`);
}, version);
export const reply = (file, id, words, version) => update(file, id, item => { item.waiting = ''; item.others = ''; item.suggest = ''; item.run = ''; item.exec = null; event(item, 'human', `reply — ${line(words)}`); }, version);
// The kit never runs a model: a fix request is recorded for the next agent run, and the
// human's own todo-agent.json may name a command that starts one now ({id} {kit} {project}).
// What an sdlc work folder may be called: it becomes part of a path.
export const slugPattern = /^[a-z0-9][a-z0-9._-]{0,79}$/;
export const prototypeIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isFactoryItem = item => /^goal-[a-f0-9]{24}$/.test(item?.sdlc?.slug) &&
  item.events.some(e => e.what === 'factory:' + item.sdlc.slug);
export const isPrototypeItem = item => item.sdlc?.slug.startsWith('prototype-') && prototypeIdPattern.test(item.sdlc.slug.slice('prototype-'.length));
// The human's todo-agent.json, or null when there is none.
export function agentConfig(file) {
  const where = agentPath(file);
  try { return JSON.parse(fs.readFileSync(where, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw new Error(`invalid ${where}: ${error.message}`); }
}
function agentCommand(file, name, values) {
  const where = agentPath(file), argv = agentConfig(file)?.[name];
  if (argv === undefined) return null;
  if (!Array.isArray(argv) || !argv.length || argv.some(arg => typeof arg !== 'string' || !arg)) throw new Error(`${where}: ${name} must be a non-empty array of strings`);
  return argv.map(arg => arg.replace(/\{(id|kit|project)\}/g, (_, key) => values[key]));
}
function launch([program, ...args], cwd) {
  return new Promise(resolve => {
    const child = spawn(program, args, { cwd, detached: true, stdio: 'ignore', shell: false });
    child.once('error', error => resolve(`failed: ${error.code || error.message}`));
    child.once('spawn', () => { child.unref(); resolve('started'); });
  });
}
export async function requestFix(file, id, version, { kit = defaultKit, searchPath } = {}) {
  const item = await update(file, id, item => {
    if (isFactoryItem(item)) throw Object.assign(new Error('Resume the local goal in Automation'), { status: 409 });
    if (item.done || item.status !== 'blocked' || item.error) throw Object.assign(new Error('only a blocked sdlc item can be fixed by an agent'), { code: 2, status: 409 });
    event(item, 'human', fixRequest);
  }, version);
  if (isPrototypeItem(item)) {
    const { launchPrototype } = await import('./prototype-worker.mjs');
    return { item, launch: await launchPrototype(file, item.id, { kit, searchPath, resume: true }) };
  }
  let argv;
  try { argv = agentCommand(file, 'fix', { id: item.id, kit, project: item.project || '' }); }
  catch (error) { return { item, launch: `failed: ${error.message}` }; }
  if (!argv) return { item, launch: 'queued' };
  const cwd = item.project && path.isAbsolute(item.project) && fs.existsSync(item.project) ? item.project : os.homedir();
  return { item, launch: await launch(argv, cwd) };
}
export const wait = (file, id, words, { suggest } = {}) => update(file, id, item => {
  item.waiting = line(words); if (!item.waiting) fail('wait text required'); item.others = ''; item.exec = null;
  if (suggest !== undefined && line(suggest)) item.suggest = line(suggest);
  event(item, 'agent', `waiting — ${item.waiting}`);
});
// A question with nothing for the human to pick or send: the board shows an empty field and they cannot tell what to do.
export const lacksSuggestion = item => Boolean(item?.waiting) && !item.suggest && !(item.choices?.length && item.pick) && !item.exec && !item.run;
// Someone other than the human must answer first (a planner, QA). It leaves "Needs you" and agents pass it by;
// a reply from the human or a wait clears it. No text clears it too.
export const others = (file, id, words = '') => update(file, id, item => {
  const text = line(words);
  if (text === item.others) return;
  item.others = text;
  if (text) item.waiting = '';
  event(item, 'agent', text ? `waiting on others — ${text}` : 'others cleared');
});
// An agent drops its own wait once it no longer waits; a missing wait is a no-op.
export const resume = (file, id, words = '') => update(file, id, item => {
  if (!item.waiting && !item.others) return;
  item.waiting = '';
  item.others = '';
  item.run = '';
  item.exec = null;
  event(item, 'agent', `resumed${line(words) ? ` — ${line(words)}` : ''}`);
});
export const answer = (file, id, words) => update(file, id, item => { item.waiting = ''; item.suggest = ''; event(item, 'agent', `chat answer — ${line(words)}`); });
export const note = (file, id, words) => update(file, id, item => event(item, 'agent', line(words)));
export const brief = (file, id, value) => { const brief = briefPath(value); return update(file, id, item => { item.brief = brief; event(item, 'agent', brief ? `brief ${brief}` : 'brief cleared'); }); };
export const repos = (file, id, value) => { const names = repoList(value); return update(file, id, item => {
  if (JSON.stringify(item.repos || []) === JSON.stringify(names)) return;
  item.repos = names; event(item, 'agent', names.length ? `repos ${names.join(', ')}` : 'repos cleared');
}); };
export const choices = (file, id, value, pick) => {
  const labels = choiceList(value);
  if (!labels.length && pick !== undefined) fail('--pick needs choices');
  const chosen = pickIndex(pick, labels);
  return update(file, id, item => {
    if (JSON.stringify([item.choices || [], item.pick ?? null]) === JSON.stringify([labels, chosen])) return;
    item.choices = labels; item.pick = chosen;
    event(item, 'agent', labels.length ? `choices ${labels.join(' | ')}` : 'choices cleared');
  });
};
// The answer the agent recommends, pre-filled in the human's reply field; the human's reply clears it, no text clears it too.
export const suggest = (file, id, words = '') => update(file, id, item => {
  const text = line(words);
  if (text === (item.suggest || '')) return;
  item.suggest = text;
  event(item, 'agent', text ? `suggest — ${text}` : 'suggest cleared');
});
// A command the human runs in a terminal (e.g. a VPN login that asks for an OTP). The app opens a terminal with it
// typed but not run; the human presses Enter. A reply, resume, done or no text clears it.
export const run = (file, id, words = '') => update(file, id, item => {
  const text = line(words);
  if (text === (item.run || '')) return;
  item.run = text;
  event(item, 'agent', text ? `run — ${text}` : 'run cleared');
});
// A command the board runs for the human once they confirm it: `  - exec: {"argv":[...],"cwd":"/abs","why":"..."}`,
// one line of JSON beside (never instead of) the terminal `run`. argv[0] is a bare name found on PATH or an absolute
// path; cwd is an existing absolute directory. A reply, wait, resume, done or --clear removes it.
const execKeys = ['argv', 'cwd', 'why'];
export function execValue(value, { strict = true } = {}) {
  const refuse = message => { if (strict) fail(`invalid exec JSON: ${message}`); return null; };
  let parsed = value;
  if (typeof value === 'string') {
    if (/[\r\n]/.test(value)) return refuse('it must fit on one line');
    try { parsed = JSON.parse(value); } catch { return refuse('not JSON'); }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return refuse('not a JSON object');
  const unknown = Object.keys(parsed).filter(key => !execKeys.includes(key));
  if (unknown.length) return refuse(`unknown key ${unknown[0]}`);
  const { argv, cwd, why = '' } = parsed;
  if (!Array.isArray(argv) || !argv.length || argv.some(arg => typeof arg !== 'string' || arg.includes('\0'))) return refuse('argv must be a non-empty array of strings');
  if (!argv[0] || (argv[0].includes('/') || argv[0].includes('\\')) && !path.isAbsolute(argv[0])) return refuse('argv[0] must be a command name or an absolute path');
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || /[\r\n\0]/.test(cwd)) return refuse('cwd must be an absolute path');
  if (strict && !isDirectory(cwd)) return refuse(`cwd is not a directory: ${cwd}`);
  if (typeof why !== 'string' || /[\r\n]/.test(why) || why.length > 200) return refuse('why must be one line of at most 200 characters');
  return { argv: [...argv], cwd, why: why.trim() };
}
function isDirectory(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}
// The command and its folder as shown everywhere (status.mjs): hidden characters become visible escapes.
export const shellQuote = argv => displayCommand(argv).text;
export const showExec = command => `${shellQuote(command.argv)} (cwd ${shellWord(command.cwd).text})`;
// The outcome of the latest board run, for machines: a record, not a prompt. Nothing but a newer run changes it.
// A hand-edited line that does not have this shape loads as a note and stays in the file.
const resultKeys = ['argv', 'cwd', 'resolved', 'exitCode', 'timedOut', 'signal', 'at', 'run'];
export function execResultValue(text) {
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  const ok = value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === resultKeys.length &&
    resultKeys.every(key => key in value) && Array.isArray(value.argv) && value.argv.length && value.argv.every(arg => typeof arg === 'string') &&
    typeof value.cwd === 'string' && typeof value.resolved === 'string' && (value.exitCode === null || Number.isInteger(value.exitCode)) &&
    typeof value.timedOut === 'boolean' && (value.signal === null || typeof value.signal === 'string') &&
    typeof value.at === 'string' && typeof value.run === 'string';
  return ok ? Object.fromEntries(resultKeys.map(key => [key, value[key]])) : null;
}
// Sets or replaces the command; null clears it.
export const exec = (file, id, value) => {
  const command = value === null ? null : execValue(value);
  return update(file, id, item => {
    if (JSON.stringify(item.exec ?? null) === JSON.stringify(command)) return;
    item.exec = command;
    event(item, 'agent', command ? `exec — ${showExec(command)}` : 'exec cleared');
  });
};
// A pinned item (e.g. a setting the human switches with its choices) stays at the top of every app tab without
// counting as something that needs the human.
export const pin = (file, id, value = 'on') => update(file, id, item => {
  if (!['on', 'off'].includes(value)) fail(`invalid pin: ${value} (on or off)`);
  const on = value === 'on';
  if (on === !!item.pin) return;
  item.pin = on;
  event(item, 'agent', on ? 'pinned' : 'unpinned');
});
export const start = (file, id, slug, phase = 'intent') => update(file, id, (item, model) => {
  const name = line(slug);
  if (item.project && name) {
    if (model.items.some(other => other !== item && other.project === item.project && other.sdlc?.slug === name))
      fail('another item already owns this project and slug');
    if (item.link && !item.sdlc?.slug && !item.notes.some(note => note.startsWith(assignmentSeed)))
      item.notes.push(assignmentSeed + safeLine(item.title));
  }
  item.sdlc = { slug: name, phase: line(phase), state: '', action: '' };
  event(item, 'agent', `started ${name}`);
});
export const phase = (file, id, value) => update(file, id, item => { if (!item.sdlc) fail('item has no slug'); item.sdlc.phase = line(value); event(item, 'agent', `phase ${item.sdlc.phase}`); });
export const approved = (file, id, gate, words) => update(file, id, item => event(item, 'human', `approved ${line(gate)} — "${line(words)}"`));
// `only` limits the status calls to one item id; the rest keep their last synced state.
const inScope = (item, only) => !item.done && item.project && item.sdlc && (!only || item.id === only);
const STATUS_READERS = 6;
const statusReading = (item, current) => ({ id: item.id, project: item.project, previous: item.sdlc, current });
async function statusOutput(kit, project, slugArgs) {
  const cwd = await nativePath(project);
  // A PWD naming the folder lets bash skip getcwd at start-up, which a busy synced folder can fail with EINTR;
  // sdlc.sh finds its .sdlc/config.md from $PWD. The physical path is what getcwd would have said, so a
  // symlinked project keeps reading the same store.
  let physical = '';
  if (process.platform !== 'win32') try { physical = fs.realpathSync.native(cwd); } catch { /* bash finds its own folder */ }
  const env = physical ? { ...process.env, PWD: physical } : process.env;
  const { stdout } = await execute('bash', [path.join(kit, 'sdlc.sh'), 'status', ...slugArgs, '--json'], { cwd, env });
  return stdout;
}
// The shell could not start or read its own folder, so the words may say nothing about the feature: bash losing getcwd
// to EINTR, fork hitting EAGAIN, awk (or gawk) failing to open the config.md sdlc.sh has just found. A path may hold
// spaces (synced-drive folders). sync.rs is_environment_error matches the same words.
const TRANSIENT_ERROR = /\bE(?:AGAIN|INTR)\b|Interrupted system call|Resource temporarily unavailable/;
const CONFIG_OPEN_ERROR = /(?:can't|cannot) open file [\s\S]*?\.sdlc[\\/]config\.md['"]?(?:\s|$)/;
export const isEnvironmentError = message => {
  const text = String(message ?? '').replace(/[\r\n]+/g, ' ');
  return TRANSIENT_ERROR.test(text) || CONFIG_OPEN_ERROR.test(text);
};
export const STATUS_RETRY_MS = 250;
// How long an item keeps its last state while its status reads keep failing on the environment. A failing read at
// least this long after the first, with no good read between, records BLOCKED with the words when it is the third or
// later, or follows the previous failing read within this time; so a lasting fault (an unreadable config.md) still
// shows however rarely it syncs, and two blips hours apart do not. sync.rs STATUS_KEEP_MS matches.
export const STATUS_KEEP_MS = 10 * 60 * 1000;
export const appLogPath = (file = todoPath()) => path.join(path.dirname(file), 'todo-app.log');
// todo-sync-kept.json beside todo.md: { id: { slug, firstAt, lastAt, reads, blocked? } } in epoch milliseconds, for items
// whose status read failed on the environment.
export const syncKeptPath = (file = todoPath()) => path.join(path.dirname(file), 'todo-sync-kept.json');
function readKept(file) {
  try { const kept = JSON.parse(fs.readFileSync(syncKeptPath(file), 'utf8')); return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {}; }
  catch { return {}; }
}
function writeKept(file, kept) {
  const target = syncKeptPath(file);
  try {
    if (!Object.keys(kept).length) { fs.rmSync(target, { force: true }); return; }
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(kept)}\n`, { mode: 0o600 });
    fs.renameSync(temp, target);
  } catch (error) { console.error(`to-do sync count not written: ${error.message}`); }
}
// Records one failing read; says whether the item still keeps its state and what to log ('kept', 'blocked' or '').
function noteKept(file, item, now = Date.now()) {
  const kept = readKept(file), old = kept[item.id];
  const same = old?.slug === item.sdlc.slug && Number.isFinite(old.firstAt);
  const firstAt = same ? old.firstAt : now;
  const reads = (same ? (Number.isInteger(old.reads) && old.reads > 0 ? old.reads : 1) : 0) + 1;
  // Two blips hours apart (a sleeping Mac) are not a lasting fault: a third read, or two within the window, is.
  const close = same && Number.isFinite(old.lastAt) && now - old.lastAt <= STATUS_KEEP_MS;
  const keep = now - firstAt < STATUS_KEEP_MS || !(reads >= 3 || (reads >= 2 && close));
  const say = !same ? 'kept' : !keep && old.blocked !== true ? 'blocked' : '';
  kept[item.id] = { slug: item.sdlc.slug, firstAt, lastAt: now, reads, ...(keep ? {} : { blocked: true }) };
  writeKept(file, kept);
  return { keep, say, minutes: Math.floor((now - firstAt) / 60000) };
}
// The one place a good read (or a failure that is not the environment's) ends an episode.
function clearKept(file, ids) {
  const kept = readKept(file);
  const gone = ids.filter(id => Object.hasOwn(kept, id));
  if (!gone.length) return;
  for (const id of gone) delete kept[id];
  writeKept(file, kept);
}
function logStatusError(file, item, what) {
  const text = `${new Date().toISOString()} to-do sync: ${item.id} ${item.sdlc.slug} ${what}\n`;
  try { fs.appendFileSync(appLogPath(file), text, { mode: 0o600 }); } catch (error) { console.error(`to-do sync log not written: ${error.message}`); }
}
async function readStatus(item, kit, file) {
  const previous = item.sdlc;
  let current;
  for (let attempt = 0; ; attempt++) {
    try {
      const stdout = await statusOutput(kit, projectPath(item.project), [previous.slug]);
      current = JSON.parse(stdout).features.find(f => f.slug === previous.slug);
      if (!current || !current.state) throw new Error(`feature not found: ${previous.slug}`);
      break;
    } catch (error) {
      const message = (error.stderr || error.message).replace(/[\r\n]+/g, ' ');
      if (isEnvironmentError(message)) {
        if (attempt === 0) { await new Promise(resolve => setTimeout(resolve, STATUS_RETRY_MS)); continue; }
        // Twice in a row: keep the last real state for a while rather than record the environment as a block.
        const { keep, say, minutes } = noteKept(file, item);
        if (say === 'kept') logStatusError(file, item, `kept ${previous.state || 'no state'} — ${line(message)}`);
        if (say === 'blocked') logStatusError(file, item, `BLOCKED after ${minutes} minutes of failing reads — ${line(message)}`);
        if (keep) return { ...statusReading(item, previous), environment: true };
        return { ...statusReading(item, { ...previous, state: 'BLOCKED', action: line(message) }), environment: true };
      }
      // The prototype handoff reserves its slug before the worker creates the intent artifact.
      const awaitingIntent = isPrototypeItem(item) && previous.phase === 'intent' && !previous.state &&
        (message.includes(`feature not found: ${previous.slug}`) || message.includes('no .sdlc/config.md found'));
      current = awaitingIntent ? previous : { ...previous, state: 'BLOCKED', action: line(message) };
      break;
    }
  }
  return statusReading(item, current);
}
async function eachStatus(entries, visit) {
  let next = 0;
  const reader = async () => { while (next < entries.length) await visit(entries[next++]); };
  await Promise.all(Array.from({ length: Math.min(STATUS_READERS, entries.length) }, reader));
}
async function readStatuses(file, kit, only) {
  const items = load(file).items.filter(item => inScope(item, only));
  const statuses = new Array(items.length);
  const groups = new Map();
  if (!only) items.forEach((item, i) => {
    if (isRelativeProject(item.project)) return;
    const project = projectPath(item.project);
    // MSYS absolute paths are translated when bash is called, so keep their original spelling here.
    let key = project;
    if (process.platform !== 'win32') {
      try { key = fs.realpathSync.native(project); } catch { /* Preserve per-slug errors. */ }
    }
    if (!groups.has(key)) groups.set(key, { project, indices: [] });
    groups.get(key).indices.push(i);
  });
  await eachStatus([...groups.values()].filter(group => group.indices.length > 1), async ({ project, indices }) => {
    try {
      const features = JSON.parse(await statusOutput(kit, project, [])).features;
      if (!Array.isArray(features)) return;
      const bySlug = new Map();
      for (const feature of features) {
        if (typeof feature?.slug === 'string' && !bySlug.has(feature.slug)) bySlug.set(feature.slug, feature);
      }
      for (const i of indices) {
        const current = bySlug.get(items[i].sdlc.slug);
        if (typeof current?.state === 'string' && current.state &&
            [current.phase, current.action].every(value => value == null || typeof value === 'string')) {
          statuses[i] = statusReading(items[i], current);
        }
      }
    } catch { /* The per-slug call reports the original error. */ }
  });
  await eachStatus(items.map((_, i) => i).filter(i => !statuses[i]), async i => { statuses[i] = await readStatus(items[i], kit, file); });
  clearKept(file, statuses.filter(status => !status.environment).map(status => status.id));
  return statuses;
}
const syncChanged = Symbol('inbox changed during status');
function syncModel(model, statuses, only) {
  // Status calls run unlocked; retry if any current slug lacks the same preimage.
  if (model.items.some(item => inScope(item, only) &&
      !statuses.some(status => status.id === item.id && status.project === item.project &&
        JSON.stringify(status.previous) === JSON.stringify(item.sdlc)))) throw syncChanged;
  for (const { id, project, previous, current } of statuses) {
    const item = model.items.find(item => item.id === id && item.project === project && !item.done);
    // A concurrent edit/start/sync wins over a status read of an older item.
    if (!item || JSON.stringify(item.sdlc) !== JSON.stringify(previous)) continue;
    item.sdlc = { slug: previous.slug, phase: current.phase, state: current.state, action: current.action || '' };
    if (current.state === 'DONE') { finish(model, item, 'sdlc', `DONE — ${item.sdlc.action}`); continue; }
    if ((['NEEDS-HUMAN', 'BLOCKED'].includes(current.state) && previous.state !== current.state) || previous.action !== item.sdlc.action) {
      const { answered } = openWaits(item.events);
      event(item, 'sdlc', `${current.state} — ${item.sdlc.action}`);
      if (answered && current.state === 'NEEDS-HUMAN') event(item, 'agent', answerKept);
    }
    if (replies(item).length) item.waiting = '';
    derive(item);
  }
  return identify(model);
}
async function synced(file, kit, fn, only) {
  for (;;) {
    const statuses = await readStatuses(file, kit, only);
    try { return await mutate(file, model => { syncModel(model, statuses, only); return fn(model); }); }
    catch (error) { if (error !== syncChanged) throw error; }
  }
}
export const sync = (file, { kit = defaultKit, only = '' } = {}) => synced(file, kit, model => model, only);
function handOut(item, prototypeWorker) {
  const result = { code: item.fixRequested ? 0 : { workable: 0, waiting: 10, others: 15, blocked: 20 }[item.status], item: { ...item, events: [...item.events], replies: replies(item) } };
  if (item.error) result.item.sdlc = { ...item.sdlc, state: 'BLOCKED', action: item.error };
  if (result.code === 0 && isPrototypeItem(item) && prototypeWorker !== item.sdlc.slug) return { ...result, code: 16 };
  // A reply lets the agent read a gate answer once; only sdlc.sh can open the gate.
  if (result.code === 0 && item.sdlc?.state === 'NEEDS-HUMAN' && result.item.replies.length) event(item, 'sdlc', `NEEDS-HUMAN — ${item.sdlc.action}`);
  else if (result.code === 0 && (item.unread || item.fixRequested)) event(item, 'agent', 'read replies');
  return result;
}
export const next = (file, { kit = defaultKit, prototypeWorker = '' } = {}) => synced(file, kit, model => {
  // The prototype launcher owns its own work, even when it waits for a project or approval.
  const item = model.items.find(i => !i.done && !isFactoryItem(i) && i.status !== 'others' &&
    (prototypeWorker ? i.sdlc?.slug === prototypeWorker : !isPrototypeItem(i)));
  return item ? handOut(item, prototypeWorker) : { code: 30, item: null };
});
// A worker that owns one item (not the top-down queue) reads its replies the same way.
export const take = (file, id, { kit = defaultKit, prototypeWorker = '', factoryWorker = '' } = {}) => synced(file, kit, model => {
  const item = findItem(model, id);
  if (item.done) fail(`item is done: ${id}`, 1);
  if (isFactoryItem(item) && factoryWorker !== item.sdlc.slug) return { code: 15, item };
  return handOut(item, prototypeWorker);
});
export function watch(file, onChange) {
  const target = path.resolve(file instanceof URL ? fileURLToPath(file) : file);
  let previous, stopped = false, timer;
  // watchFile takes its first snapshot asynchronously and can miss an edit right after registration.
  try { previous = fs.statSync(target); } catch { /* a missing or inaccessible file has no snapshot */ }
  const poll = () => fs.stat(target, (error, stat) => {
    if (stopped) return;
    timer = setTimeout(poll, 250);
    const current = error ? undefined : stat;
    const changed = current?.mtimeMs !== previous?.mtimeMs || current?.ctimeMs !== previous?.ctimeMs ||
      current?.ino !== previous?.ino || current?.size !== previous?.size;
    previous = current;
    if (changed) onChange();
  });
  timer = setTimeout(poll, 250);
  return () => { stopped = true; clearTimeout(timer); };
}

// Which items an agent works on right now: todo-working.json beside todo.md, { id: { what, since, beat } } in ISO
// times. A heartbeat refreshes `beat` every minute; writing todo.md that often would fill its history, contend
// for its lock and reload every view. A marker counts only while its beat is younger than the TTL, so the
// marker of a worker that died vanishes by itself.
export const WORKING_TTL_MS = 180000;
export const workingPath = (file = todoPath()) => path.join(path.dirname(file), 'todo-working.json');
// SDLC_TODO_WORKING_TTL (seconds) shortens the TTL, for tests.
export const workingTtl = () => Number(process.env.SDLC_TODO_WORKING_TTL) > 0 ? Number(process.env.SDLC_TODO_WORKING_TTL) * 1000 : WORKING_TTL_MS;
// A beat more than 5 s ahead (a wrong clock or a hand edit) is not live: it would otherwise never expire.
const liveMark = (mark, now, ttl) => !!mark && typeof mark === 'object' && typeof mark.since === 'string' &&
  typeof mark.beat === 'string' && now - Date.parse(mark.beat) < ttl && Date.parse(mark.beat) <= now + 5000;
// Live markers only; a missing or unreadable file is no marker.
export function readWorking(file = todoPath(), now = Date.now()) {
  let marks;
  try { marks = JSON.parse(fs.readFileSync(workingPath(file), 'utf8')); } catch { return {}; }
  if (!marks || typeof marks !== 'object' || Array.isArray(marks)) return {};
  const ttl = workingTtl();
  return Object.fromEntries(Object.entries(marks).filter(([, mark]) => liveMark(mark, now, ttl))
    .map(([id, mark]) => [id, { what: typeof mark.what === 'string' ? mark.what : '', since: mark.since, beat: mark.beat }]));
}
// Items as every view shows them: `working` is the live marker of an open item, else null.
export function withWorking(items, file = todoPath(), now = Date.now()) {
  const live = readWorking(file, now);
  return items.map(item => ({ ...item, working: !item.done && live[item.id] || null }));
}
// An id follows the slug or title: a mutation that changes it (start --slug, a retitle, a renumbered duplicate)
// moves the item's live marker to the new id, so the work shown does not vanish and the next beat finds it.
async function followIds(file, before, model) {
  const moved = model.items.filter(item => before.has(item) && before.get(item) !== item.id);
  if (!moved.length) return;
  const marks = readWorking(file);
  // A new id is this item's alone now: a marker already under it belonged to an item that left it.
  if (!moved.some(item => marks[before.get(item)] || marks[item.id])) return;
  const carried = moved.map(item => [item.id, marks[before.get(item)]]);
  for (const item of moved) delete marks[before.get(item)];
  for (const [id, mark] of carried) if (mark) marks[id] = mark; else delete marks[id];
  await atomicWrite(workingPath(file), `${JSON.stringify(marks)}
`, () => true, 0o600);
}
// Mark or refresh (`what` undefined keeps the label), or clear with off. No sync and no todo.md write: a heartbeat
// calls it every minute. Two writers at once can lose one update; the next beat restores it.
export async function working(file, id, what, { off = false, now = new Date() } = {}) {
  const item = findItem(load(file), id);
  if (item.done && !off) fail(`item is done: ${id}`, 1);
  const label = what === undefined ? undefined : line(what);
  if (label?.length > 80) fail('working text must be 80 characters or fewer');
  const marks = readWorking(file, now.getTime()), previous = marks[item.id];
  if (off) delete marks[item.id];
  else marks[item.id] = { what: label ?? previous?.what ?? '', since: previous?.since ?? now.toISOString(), beat: now.toISOString() };
  const target = workingPath(file);
  await atomicWrite(target, `${JSON.stringify(marks)}\n`, () => true, 0o600);
  try { cleanupTemps(target); } catch { /* cleanup is best-effort for unlocked heartbeats */ }
  return marks[item.id] || null;
}
// Calls onChange when a marker is written and when the oldest live one expires, so a marker nobody refreshes
// leaves every view within the TTL without any write.
export function watchWorking(file, onChange) {
  let timer;
  const arm = () => {
    clearTimeout(timer);
    const beats = Object.values(readWorking(file)).map(mark => Date.parse(mark.beat));
    if (!beats.length) return;
    // setTimeout fires at once for a delay over 2^31-1 ms; a TTL override that long must not spin.
    timer = setTimeout(() => { onChange(); arm(); }, Math.min(Math.max(0, Math.min(...beats) + workingTtl() - Date.now()) + 50, 2 ** 31 - 1));
    timer.unref?.();
  };
  const stop = watch(workingPath(file), () => { onChange(); arm(); });
  arm();
  return () => { clearTimeout(timer); stop(); };
}
