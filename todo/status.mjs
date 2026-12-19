// Who acts next on an item, shared by the TUI and the web page. Labels live in locales as `status.<kind>`.
// The person's turn to approve: sdlc asks them (NEEDS-HUMAN), or leaves the gate to an agent (READY … approve <gate>
// --agent) that may not approve and asked them for it with `wait` (`approve intent?`, or in Korean 승인). Either way the
// board offers it. Other READY actions that end in an approval (edit PLAN.md first, re-scout) are the agent's work,
// and a wait about something else (a factory hold, another question) stays a question shown as asked.
const AGENT_GATE = /\bapprove (intent|plan) --agent\b/;
const ASKS_APPROVAL = /approv|승인/i;
export const approvalTurn = item => item.sdlc?.state === 'NEEDS-HUMAN' || item.sdlc?.state === 'READY' &&
  item.status === 'waiting' && ASKS_APPROVAL.test(item.waiting || '') && AGENT_GATE.test(item.sdlc.action || '');
export const gateOf = item => approvalTurn(item) && item.sdlc.action?.match(/\bapprove (intent|plan)\b/)?.[1] || '';
export function statusOf(item) {
  if (item.done) return { actor: 'done', kind: 'done' };
  // A block the human asked an agent to fix waits for that agent, like an unread reply.
  if (item.status === 'blocked') return item.fixRequested ? { actor: 'agent', kind: 'handoff' } : { actor: 'blocked', kind: 'blocked' };
  if (item.status === 'waiting') { const gate = gateOf(item); return { actor: 'you', kind: gate ? `approve-${gate}` : 'answer', gate }; }
  // Someone else (a planner, QA) answers first; it is neither your turn nor an agent's.
  if (item.status === 'others') return { actor: 'others', kind: 'others' };
  // An agent marked it with `working` and still beats. Blocked, waiting and others win above: a turn that is
  // yours or someone else's is not hidden by a heartbeat. Loaders attach only live markers (core.withWorking).
  if (item.working) return { actor: 'agent', kind: 'working' };
  // A reply stays unread until an agent takes it with next or take; nobody is working on it yet.
  if (item.unread) return { actor: 'agent', kind: 'handoff' };
  return { actor: 'agent', kind: item.sdlc ? 'agent' : 'new' };
}
// The person's turn comes from an agent's own question (waiting) or command (exec), not from the kit alone.
// Then that ask is the one thing shown first; the kit's own instructions wait behind a disclosure.
export function agentAsks(item) {
  const status = statusOf(item);
  return status.actor === 'you' && !status.gate && !!(item.waiting || item.exec);
}
// The same work as the item that asks: the same sdlc slug. Only its kit instructions fold behind the ask; an item
// for other work with its own NEEDS-HUMAN step stays a task of the person's.
export const sameWork = (asker, member) => !!asker.sdlc?.slug && member.sdlc?.slug === asker.sdlc.slug;
// What the agent does next on the item that asks: its own sdlc action (an instruction, or check and error text
// from sdlc status), the actions of other items on the card for the same work whose turn is the person's, then a
// feed entry's next step. Lines that repeat an agent's waiting text, or each other, are left out.
export function agentNextOf(asker, members = [asker], entry = null) {
  const waits = new Set(members.map(member => (member.waiting || '').trim()).filter(Boolean));
  const kin = members.filter(member => member !== asker && !member.done && statusOf(member).actor === 'you' && sameWork(asker, member));
  const lines = [asker, ...kin].map(member => member.sdlc?.action);
  if (entry && typeof entry.nextStep === 'string') lines.push(entry.nextStep);
  return [...new Set(lines.map(line => typeof line === 'string' ? line.trim() : '').filter(line => line && !waits.has(line)))];
}
// The status words, with how long an agent has been working and on what: "Working now · 12 min · build".
export function statusLabel(t, item, now = Date.now()) {
  const { kind } = statusOf(item), label = t(`status.${kind}`);
  if (kind !== 'working') return label;
  const minutes = Math.floor((now - Date.parse(item.working.since)) / 60000);
  const elapsed = minutes >= 1 ? t('working.minutes', { count: minutes }) : t('working.justNow');
  return [label, elapsed, item.working.what].filter(Boolean).join(' · ');
}
// Agents work Open items top-down and stop at the first one that is your turn or blocked.
export function queueOf(items) {
  const open = items.filter(item => !item.done);
  const stop = open.findIndex(item => ['you', 'blocked'].includes(statusOf(item).actor));
  if (stop < 0) return { stop: null, queued: new Set() };
  const behind = open.slice(stop + 1).filter(item => statusOf(item).actor === 'agent');
  return { stop: open[stop], queued: new Set(behind.map(item => item.id)) };
}
export function countsOf(items) {
  const counts = { you: 0, agent: 0, others: 0, blocked: 0, done: 0 };
  for (const item of items) counts[statusOf(item).actor]++;
  return counts;
}
// Open items that need the human and share one ticket link show together under that ticket, at the
// first one's place and in item order: [{ item }] or [{ ticket: { label, url }, items }].
export function ticketGroups(items) {
  const needs = item => !item.done && ['you', 'blocked'].includes(statusOf(item).actor) && !!item.link?.url;
  const count = new Map();
  for (const item of items) if (needs(item)) count.set(item.link.url, (count.get(item.link.url) || 0) + 1);
  const entries = [], seen = new Set();
  for (const item of items) {
    if (!needs(item) || count.get(item.link.url) < 2) { entries.push({ item }); continue; }
    if (seen.has(item.link.url)) continue;
    seen.add(item.link.url);
    entries.push({ ticket: item.link, items: items.filter(other => needs(other) && other.link.url === item.link.url) });
  }
  return entries;
}

// ---------- a conversation with the AI ----------
// The ticket an item's link names, when it looks like one: WEB-123.
export const ticketOf = item => /^[A-Z][A-Z0-9]+-\d+$/.test(item.link?.label || '') ? item.link.label : '';
// A short name for an address; it tells addresses apart and protects nothing.
function nameOf(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909);
  b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
// One conversation per card: the items that share a link's address (boardCards) share it, whatever they are called.
export const conversationKey = item => item.link?.url ? `link-${nameOf(item.link.url)}` : `item-${item.id}`;

// ---------- a work document ----------
// One section of it: its `- **Name:** value` lines by lower-case name, and its text.
export function readSummary(markdown, heading) {
  const fields = {}, section = [];
  let inside = false, closingFence = null;
  for (const line of String(markdown ?? '').split(/\r?\n/)) {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (closingFence || fence) {
      if (inside) section.push(line);
      if (!closingFence) closingFence = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      else if (closingFence.test(line)) closingFence = null;
      continue;
    }
    if (!inside) {
      inside = heading.test(line);
      continue;
    }
    if (/^#{1,2}\s/.test(line)) break;
    section.push(line);
    const field = line.match(/^\s*[-*]\s+\*\*([^*:]+):?\*\*:?\s*(.*)$/);
    if (field) fields[field[1].trim().toLowerCase()] = field[2].trim();
  }
  return inside ? { fields, markdown: section.join('\n').trim() } : null;
}
export const glanceOf = markdown => readSummary(markdown, /^##\s+At a glance\s*$/i);
// The pictures its Evidence line names: `[label](target) …`, six at most.
export const evidenceLinks = value => [...String(value ?? '').matchAll(/\[([^\]]*)\]\(([^)]*)\)/g)]
  .map(([, label, target]) => ({ label: label.trim(), target: target.trim() })).filter(link => link.target).slice(0, 6);

// ---------- a question in the answer box ----------
// An answer is recorded as the person's decision, so words that only ask something are offered to the AI first. The
// guess is about how the text ends; wording that asks for work ("… 확인", "… 어떻게 했는지 기재") stays an answer.
const asksKo = new RegExp(`(?:${[
  '(?:뭐|뭔|뭡|뭘|무엇)(?:야|지요?|예요|에요|죠|냐|니|임|가요|데요?|니까|인가요?|인데요?|까요?)?',
  '(?:인|는|은|던|한|된|건|운)가요?', '(?:됐|되|맞|있|없|했|였|었|았|겠|갔|왔|같)나', '나요', '[습입]니까', '어때요?', '왜(?:요|죠)?'].join('|')})$`);
const asksEn = /^(?:what|why|how|who|where|which|when)(?:['’]s| (?:is|are|was|were|do|does|did|can|could|should|would|will|about))\b/i;
const asksWord = /(?:뭐|뭘|무엇|무슨|왜|어떻|어떤|어디|언제|누가|누구|몇|어느)/;
// 할까, 될까, 있을까: the syllable before 까 ends in ㄹ, unlike 아까 or 하니까.
const asksKka = text => { const m = text.match(/([가-힣])까요?$/); return !!m && (m[1].charCodeAt(0) - 0xac00) % 28 === 8; };
export function looksLikeQuestion(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').replace(/[\s.!~…ㅠㅜㅋㅎ"'”’)]+$/u, '').trim();
  if (/[?？]$/.test(text)) return true;
  if (!text) return false;
  if (asksKo.test(text) || asksKka(text) || asksEn.test(text)) return true;
  if (/무슨 ?(?:말|뜻|소리|얘기|의미)/.test(text) && !/(?:기재|첨부|추가|작성|남겨|적어)/.test(text)) return true;
  return asksWord.test(text) && /(?:거야|거지|거죠|거예요|건데|는데|냐)$/.test(text);
}

// ---------- board ----------
// The board shows each sdlc phase as a column and who acts next as a lane. Open items that share one ticket
// link are one card. An optional feed (untrusted, written by an outside tool) may move a card that waits on an
// agent or on others; it never hides a turn of the human's or a block that comes from the to-do file.
export const boardColumns = ['intent', 'plan', 'build', 'evidence', 'deliver'];
export const boardLanes = ['you', 'others', 'blocked', 'agent'];
const urgency = ['you', 'blocked', 'others', 'agent'];
export const DAY_MS = 86400000, STALE_DAYS = 14, DONE_DAYS = 7;
// Event times are local "YYYY-MM-DD HH:MM"; feed times are ISO. Anything else is NaN.
export const timeOf = value => typeof value !== 'string' || !value ? NaN :
  Date.parse(/^\d{4}-\d{2}-\d{2} \d/.test(value) ? value.replace(' ', 'T') : value);
export function lastEventAt(items) {
  let last = NaN;
  for (const item of items) for (const event of item.events || []) {
    const at = timeOf(event.at);
    if (Number.isFinite(at) && !(at <= last)) last = at;
  }
  return last;
}
export function doneAtOf(item) {
  const events = item.events || [];
  return timeOf(([...events].reverse().find(event => /^(done|DONE)\b/.test(event.what)) || events.at(-1))?.at);
}
const isEntry = value => !!value && typeof value === 'object' && !Array.isArray(value);
// A feed entry matches a card by its ticket label (PROJ-123), else by a member's sdlc slug (as key or `slug`).
export function feedEntryOf(feed, members) {
  const entries = isEntry(feed) && isEntry(feed.items) ? feed.items : null;
  if (!entries) return null;
  const entry = key => typeof key === 'string' && key && Object.hasOwn(entries, key) && isEntry(entries[key]) ? entries[key] : null;
  const slugs = members.map(member => member.sdlc?.slug).filter(Boolean);
  return members.map(member => entry(member.link?.label)).find(Boolean) || slugs.map(entry).find(Boolean) ||
    Object.values(entries).find(value => isEntry(value) && typeof value.slug === 'string' && slugs.includes(value.slug)) || null;
}
// Who an answer goes to on a card: the human's turn, preferring offered choices, then a gate, then an item outside sdlc.
export function targetOf(members) {
  const yours = members.filter(member => statusOf(member).actor === 'you');
  if (yours.length) return yours.find(member => member.choices?.length) || yours.find(member => statusOf(member).gate) ||
    yours.find(member => !member.sdlc) || yours[0];
  return members.find(member => statusOf(member).actor === 'blocked') || members.find(member => member.sdlc) || members[0];
}
const own = (entry, name) => entry && typeof entry[name] === 'string' ? entry[name] : '';
// Whether a card in the 'you' lane truly requires a human answer vs an optional/informational notice.
export function answerMeta(target, status, { lane, sent } = {}) {
  if (lane !== 'you' || !target || target.done || (sent && status?.actor !== 'you')) return { needsAnswer: false, answerKind: '' };
  const waiting = String(target.waiting || '');
  const title = String(target.title || '');
  const hasChoices = Array.isArray(target.choices) && target.choices.length > 0;
  const hasCommand = Boolean(target.exec || target.run);
  const soft = /고르지 않아도 막히는 것은 없습니다|\b(?:optional|non-blocking)\b/i.test(waiting) ||
    (/^\[(?:공장 알림|Notice)\]/i.test(title) && !hasChoices && !hasCommand && !status?.gate);
  if (soft) return { needsAnswer: false, answerKind: 'soft' };
  const answerKind = status?.gate ? 'approve' : hasChoices ? 'choose' : hasCommand ? 'run' : 'reply';
  return { needsAnswer: true, answerKind };
}

// Cards in item order: open items grouped by link, then items done in the last DONE_DAYS days, one card each.
export function boardCards(items, feed = null, now = Date.now()) {
  const groups = new Map(), sets = [];
  for (const item of items) {
    if (item.done) continue;
    const url = item.link?.url;
    if (url && groups.has(url)) { groups.get(url).push(item); continue; }
    const members = [item];
    if (url) groups.set(url, members);
    sets.push(members);
  }
  const cards = sets.map(members => {
    const work = members.find(member => member.sdlc) || null, entry = feedEntryOf(feed, members);
    const target = targetOf(members), targetStatus = statusOf(target);
    const actor = urgency.find(name => members.some(member => statusOf(member).actor === name));
    // A reply waits for an agent to read it: the human already answered this card.
    const sent = members.some(member => member.status !== 'blocked' && statusOf(member).kind === 'handoff');
    const envBlocked = actor === 'you' && entry?.turn === 'blocked' && !target.choices?.length && !targetStatus.gate &&
      /\benv-human\b|환경 조치|VPN을 /i.test(target.waiting || '');
    const lane = envBlocked ? 'blocked' : !sent && ['agent', 'others'].includes(actor) && boardLanes.includes(entry?.turn) ? entry.turn : actor;
    const phase = work?.sdlc?.phase;
    const needsHuman = actor === 'you' || actor === 'blocked';
    // The feed may move a card between work columns, never one the human must act on, and never an open card to Done.
    const column = !needsHuman && boardColumns.includes(entry?.column) ? entry.column :
      [...boardColumns, 'done', 'legacy'].includes(phase) ? phase : 'general';
    const times = [lastEventAt(members), timeOf(own(entry, 'updatedAt'))].filter(Number.isFinite);
    const last = times.length ? Math.max(...times) : NaN, pinned = members.some(member => member.pin);
    const { needsAnswer, answerKind } = answerMeta(target, targetStatus, { lane, sent });
    return {
      key: members[0].link?.url ? `link:${members[0].link.url}` : `item:${members[0].id}`,
      members, target, work, link: members.find(member => member.link)?.link || null,
      column, lane, actor, entry, chip: own(entry, 'chip'), last, pinned, needsHuman,
      needsAnswer, answerKind,
      working: members.some(member => statusOf(member).kind === 'working'),
      sent,
      stale: !needsHuman && !pinned && Number.isFinite(last) && now - last > STALE_DAYS * DAY_MS
    };
  });
  for (const item of items) {
    const at = item.done ? doneAtOf(item) : NaN;
    if (!Number.isFinite(at) || now - at > DONE_DAYS * DAY_MS) continue;
    cards.push({ key: `done:${item.id}`, members: [item], target: item, work: item.sdlc ? item : null, link: item.link || null,
      column: 'done', lane: 'done', actor: 'done', entry: null, chip: '', last: at, pinned: false, needsHuman: false,
      needsAnswer: false, answerKind: '', working: false, sent: false, stale: false });
  }
  return cards;
}

// ---------- showing a command exactly ----------
// One escape for every place a command is shown or recorded (board, list, dialog, todo.md events, the reply):
// what a person reads must be what runs. Control, bidi and zero-width characters, line and paragraph separators,
// U+FEFF and long blank runs would hide or reorder text, so they become visible escapes in bash's $'…' form.
const hiddenClass = '[\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180e\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\ufff9-\\ufffb]| {4,}';
const hidden = new RegExp(hiddenClass), hiddenAll = new RegExp(hiddenClass, 'g');
// Output is read, never run: a run of spaces there (a progress bar) stays as written.
const charsOnly = hiddenClass.replace('| {4,}', ''), hiddenChar = new RegExp(charsOnly), hiddenCharAll = new RegExp(charsOnly, 'g');
const named = { '\n': '\\n', '\t': '\\t', '\r': '\\r' };
const hex = (c, width) => c.codePointAt(0).toString(16).padStart(width, '0');
const escapeChar = c => c.length > 1 ? '\\x20'.repeat(c.length) : named[c] || (c.codePointAt(0) < 0x100 ? `\\x${hex(c, 2)}` : `\\u${hex(c, 4)}`);
// One argument as a POSIX shell word: bare when only safe characters, '…' otherwise, $'…' when something is hidden.
export function shellWord(value) {
  const text = String(value);
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text)) return { text, escaped: false };
  if (!hidden.test(text)) return { text: `'${text.replace(/'/g, `'\\''`)}'`, escaped: false };
  return { text: `$'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(hiddenAll, escapeChar)}'`, escaped: true };
}
// argv as one line: { text, escaped, count }; cwd is quoted the same way with shellWord.
export function displayCommand(argv) {
  const words = argv.map(shellWord);
  return { text: words.map(word => word.text).join(' '), escaped: words.some(word => word.escaped), count: argv.length };
}
// Free text (a reason, an output line) with hidden characters made visible, never quoted.
// { blanks: false } leaves runs of spaces alone, for output.
export function visibleText(value, { blanks = true } = {}) {
  const text = String(value), [one, all] = blanks ? [hidden, hiddenAll] : [hiddenChar, hiddenCharAll];
  return { text: text.replace(all, escapeChar), escaped: one.test(text) };
}
