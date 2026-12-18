// Board view, the page's default screen: sdlc phases are columns, who acts next is the lane, and a side panel
// answers and approves in place. State and requests come from app.js (globalThis.todoPage); every item and feed
// string is shown with textContent, never as HTML. Only renderMarkdown output (it escapes first) uses innerHTML.
import { phaseLabel } from './i18n.mjs';
import { createAsk } from './ask.js';
import { agentAsks, agentNextOf, boardCards, boardColumns, boardLanes, conversationKey, evidenceLinks, glanceOf, looksLikeQuestion, readSummary, statusLabel, statusOf, timeOf, DAY_MS, STALE_DAYS } from './status.mjs';

const page = globalThis.todoPage;
const $ = id => document.getElementById(id);
const t = (key, vars) => page.t(key, vars);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const str = value => typeof value === 'string' ? value : '';
const list = value => Array.isArray(value) ? value : [];
const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : null;
const isHttp = url => typeof url === 'string' && /^https?:\/\//i.test(url);
const basename = project => project.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || project;
const clock = ms => new Intl.DateTimeFormat(page.lang, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
const dateTime = ms => new Intl.DateTimeFormat(page.lang, { dateStyle: 'medium', timeStyle: 'short' }).format(ms);
const alertLevel = alert => ['bad', 'warn'].includes(alert.level) ? alert.level : 'info';
const feedAlerts = feed => list(feed?.alerts).map(record).filter(alert => alert && str(alert.text));
// Copy buttons on rendered code blocks (markdown.js) speak the page's current language and announce the result.
const copyOptions = { t, announce: text => page.announce(text) };
const typing = target => target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName);

// ---------- words ----------
// The panel's top section is for a person, not an agent: no code spans, file paths or command flags.
function plain(text) {
  return str(text)
    .replace(/`[^`]*`/g, ' ')
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1')
    .replace(/\*\*|__/g, '')
    .replace(/(?:^|\s)(?:~|\.{1,2})?\/[^\s,)]*\/[^\s,)]*/g, ' ')
    .replace(/(?:^|\s)--[\w-]+/g, ' ')
    .replace(/\s+/g, ' ').replace(/\s+([,.)])/g, '$1').trim();
}
// Strip markdown emphasis outside inline code spans without dropping technical tokens, for Dev details mode.
function keepTechnical(text) {
  return str(text)
    .split(/(`[^`]*`)/g)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1').replace(/\*\*([^*\n]+)\*\*/g, '$1')))
    .join('')
    .replace(/\s+/g, ' ').trim();
}
// Split optional "## Developer details" / "## 개발자 상세" sections out of a work document for Plain mode.
function splitDevSection(markdown) {
  const out = [], dev = [];
  let skipping = false, closingFence = null;
  for (const line of str(markdown).split(/\r?\n/)) {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (closingFence || fence) {
      (skipping ? dev : out).push(line);
      if (!closingFence) closingFence = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      else if (closingFence.test(line)) closingFence = null;
      continue;
    }
    if (/^##\s+(?:Developer details|개발자\s*상세)\s*$/i.test(line)) {
      skipping = true;
      continue;
    }
    if (skipping && /^#{1,2}\s/.test(line)) skipping = false;
    (skipping ? dev : out).push(line);
  }
  const devMarkdown = dev.join('\n').trim();
  const hasDevSection = devMarkdown.replace(/<!--[\s\S]*?-->/g, '').trim().length > 0;
  return { plainMarkdown: out.join('\n').trim(), devMarkdown: hasDevSection ? devMarkdown : '', hasDevSection };
}
const tagOf = title => title.match(/^\[([^\]]+)\]\s*/);
// Line 1 names the ticket (or the [tag] of a title); line 2 is the title without it.
// What each offered answer does, from the document's numbered Options list (`1. **label** — what it does`), matched to
// the choices by the bold label, not by place. Empty unless every choice has its own line and the list has no others.
function optionsOf(markdown, choices) {
  const lines = str(markdown).split(/\r?\n/), start = lines.findIndex(line => /^##\s+(?:options|선택지)/i.test(line));
  if (start < 0) return [];
  const norm = text => text.trim().replace(/\s+/g, ' ').toLowerCase(), found = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    const option = line.match(/^\s*\d+\.\s+(?:\*\*(.+?)\*\*)?(.*)$/);
    if (option) found.push([option[1] ? norm(option[1]) : null, option[2].split(/ [—-] /).slice(1).join(' — ').replace(/\*\*|`/g, '').trim()]);
  }
  if (found.length !== choices.length) return [];
  const about = choices.map(choice => found.find(([label]) => label === norm(choice))?.[1]);
  return about.includes(undefined) ? [] : about;
}
// A decision the agent recommends no answer for: a gate, a block or an open question.
const mustDecide = (item, status) => status.actor === 'blocked' || (status.actor === 'you' && (status.kind !== 'answer' || (!item.pick && !str(item.suggest).trim())));
// Ticket addresses in what is asked, beside the card's own link.
function moreTickets(card) {
  const found = new Map(), text = [card.target.waiting, card.target.sdlc?.action].map(str).join(' ');
  for (const [raw] of text.matchAll(/https?:\/\/[^\s()<>"']+/gi)) {
    const url = raw.replace(/[.,;)]+$/, '');
    if (url.includes('/browse/') && url !== card.link?.url) found.set(url, url.split('/').pop());
  }
  return [...found].map(([url, label]) => ({ url, label }));
}
function cardWords(card) {
  const main = card.work || card.target;
  const tag = tagOf(main.title);
  const key = card.link?.label || tag?.[1] || '';
  let title = main.title;
  if (tag) title = title.slice(tag[0].length);
  for (let i = 0; key && i < 3 && title.startsWith(key); i++) title = title.slice(key.length).replace(/^[\s·:—-]+/, '');
  return { key, title: title.replace(/^[\s·:—-]+/, '') || main.title };
}
// Who or what a card in the waiting-on-others row waits for, on the card itself: the words before the first ' — '.
// A card can merge several items; the words come from the one waiting on others, not from the card's target.
function waitWords(card) {
  if (card.lane !== 'others') return '';
  const waiting = card.members.find(member => member.status === 'others' && str(member.others));
  return plain(waiting?.others || str(card.entry?.waitingText)).split(' — ')[0];
}
function projectChip(card) {
  const service = str(card.entry?.service);
  if (service) return service;
  const repos = card.members.flatMap(member => member.repos || []);
  const unique = [...new Set(repos)];
  if (unique.length) return unique.length > 1 ? `${unique[0]} +${unique.length - 1}` : unique[0];
  const project = card.members.find(member => member.project)?.project;
  return project ? basename(project) : '';
}
function ageOf(card, now) {
  if (!Number.isFinite(card.last)) return '';
  const days = Math.floor((now - card.last) / DAY_MS);
  return days < 1 ? t('board.today') : t('board.days', { count: days });
}
const toneOf = card => card.working ? 'working' : { you: 'wait', blocked: 'blocked', others: 'open', agent: 'busy', done: 'ok' }[card.lane];
const lastReply = item => [...item.events].reverse().find(event => event.who === 'human' && /^reply — /.test(event.what))?.what.slice(8) || '';
function tierLabel(card) {
  if (card.lane !== 'you' || (card.sent && card.actor !== 'you') || !card.answerKind) return '';
  if (card.answerKind === 'choose') return t('board.tier.choose', { count: card.target.choices?.length || 0 });
  return t(`board.tier.${card.answerKind}`);
}
function cardAskPreview(card, status) {
  if (card.lane !== 'you' && card.lane !== 'blocked') return '';
  const target = card.target;
  const raw = status.gate ? t(`next.${status.kind}`) : str(target.waiting) || (target.exec ? t('run.ask') : '') || str(target.sdlc?.action);
  if (!raw) return '';
  return plain(raw)
    .replace(/^공장 대기\s*—\s*/, '')
    .replace(/^(?:env-human|human-risk|Jira 내 차례)\s*[:：]\s*/, '')
    .replace(/^할 일\s*[:：]\s*/, '')
    .replace(/\s*·\s*\[202\d-\d\d-\d\dT.*$/, '')
    .replace(/\s*[—·]\s*번호로 답.*$/, '')
    .replace(/\s*·\s*(?:하신 뒤 했다고 답해 주세요|고르지 않아도 막히는 것은 없습니다|조치하면 다음 점검에서 확인해요.*|\[Jira에 답했어요\].*|\[명령 실행\].*)$/, '')
    .trim();
}

// ---------- view ----------
const narrow = matchMedia('(max-width: 899px)');
let chosenView = globalThis.todoApp?.view?.() || 'board';
function currentView() {
  // The list is for narrow windows; a tray that still names it opens the board on a wide one.
  if (narrow.matches) return 'list';
  if (chosenView === 'list') return 'board';
  if ((chosenView === 'runs' || chosenView === 'health') && !page.feed) return 'board';
  return chosenView;
}
function syncView() {
  const view = currentView();
  document.body.dataset.view = view;
  // The board and the list appear whole with the first snapshot; a placeholder pushed down by it would count as a layout shift.
  $('board-view').hidden = view !== 'board' || !loaded;
  $('board-loading').hidden = !['board', 'list'].includes(view) || loaded;
  $('runs-view').hidden = view !== 'runs';
  $('health-view').hidden = view !== 'health';
  $('list-view').hidden = view !== 'list' || !loaded;
  $('panel').hidden = view !== 'board' || !selectedKey;
  $('board-tools').hidden = view !== 'board';
  for (const button of $('views').querySelectorAll('[data-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
    button.hidden = (button.dataset.view === 'runs' || button.dataset.view === 'health') && !page.feed;
  }
  // One view is nothing to switch between.
  $('views').hidden = !page.feed;
}
$('views').addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (!button) return;
  chosenView = button.dataset.view;
  render();
});
narrow.addEventListener('change', () => render());
// The tray's menu picks a view.
window.addEventListener('todo-view', event => {
  if (!['board', 'list'].includes(event.detail)) return;
  chosenView = event.detail;
  render();
});

// ---------- render ----------
let cards = [], selectedKey = '', showStale = false, doneOpen = false, updatedAt = 0, loaded = false;
function render() {
  const now = Date.now();
  cards = boardCards(page.items, page.feed, now);
  updatedAt = now;
  if (loaded) { ask.prune(new Set(page.items.map(conversationKey))); pruneNotes(); }
  syncView();
  renderStrip();
  renderBoard(now);
  const view = currentView();
  if (view === 'runs') renderRuns(now);
  if (view === 'health') renderHealth();
  renderPanel(now);
  if (view === 'list') showDetailAsk();
  $('panel-resize').hidden = $('panel').hidden;
  const yours = cards.filter(card => card.lane === 'you').length;
  document.title = yours ? `(${yours}) ${t('board.title')}` : t('board.title');
}

// ---------- strip ----------
function renderStrip() {
  const count = lane => cards.filter(card => card.lane === lane).length;
  const counts = $('board-counts');
  const parts = [['you', 'board.tally.you'], ['agent', 'board.tally.agent'], ['others', 'board.tally.others'], ['blocked', 'board.tally.blocked']]
    .map(([lane, key]) => {
      const n = count(lane);
      const part = el('span', `count-part lane-${lane}${n ? '' : ' zero'}`);
      part.append(el('span', '', t(key)), el('b', '', String(n)));
      return part;
    });
  const working = cards.filter(card => card.working).length;
  if (working) parts.push(el('span', 'working-now', t('board.workingNow', { count: working })));
  counts.replaceChildren(...parts);
  const answerCount = yourQueue().filter(card => card.needsAnswer).length;
  const nextButton = $('next-answer');
  nextButton.hidden = !answerCount || currentView() !== 'board';
  if (!nextButton.hidden) nextButton.textContent = `${t('board.nextAnswer')} (${answerCount})`;
  const feed = record(page.feed), status = record(feed?.status), box = $('feed-status');
  const oldApp = page.kitStale;
  box.hidden = !feed && !page.feedError && !oldApp;
  if (!box.hidden) {
    const bits = [];
    if (feed) {
      const state = ['idle', 'running', 'held', 'off'].includes(status?.state) ? status.state : 'idle';
      box.dataset.state = state;
      const head = el('span', 'feed-head');
      head.append(el('span', 'dot', ''), el('b', '', str(feed.source) || t('feed.source')), el('span', '', str(status?.text) || t(`feed.state.${state}`)));
      bits.push(head);
      const lanes = record(status?.lanes);
      if (Number.isFinite(lanes?.busy) && Number.isFinite(lanes?.total)) bits.push(el('span', 'feed-bit', t('feed.lanes', { busy: lanes.busy, total: lanes.total })));
      const next = timeOf(str(status?.nextRunAt));
      if (Number.isFinite(next)) bits.push(el('span', 'feed-bit', t('feed.next', { time: clock(next) })));
    } else box.dataset.state = 'off';
    if (page.feedError) bits.push(el('span', 'alert warn', t('feed.error')));
    if (oldApp) bits.push(el('span', 'alert warn kit-stale', oldApp));
    box.replaceChildren(...bits);
  }
  const alerts = feedAlerts(feed);
  $('feed-alerts').hidden = !alerts.length || currentView() === 'list';
  $('feed-alerts').replaceChildren(...alerts.map(alert => {
    const chip = el('span', `alert ${alertLevel(alert)}`, alert.text);
    const since = timeOf(str(alert.since));
    chip.title = Number.isFinite(since) ? `${alert.text} · ${dateTime(since)}` : alert.text;
    return chip;
  }));
  const stale = cards.filter(card => card.stale && card.column !== 'done').length, toggle = $('stale-toggle');
  toggle.hidden = !stale;
  toggle.setAttribute('aria-pressed', String(showStale));
  toggle.textContent = t(showStale ? 'board.staleShown' : 'board.stale', { count: stale, days: STALE_DAYS });
  $('board-updated').textContent = loaded ? t('board.updated', { time: clock(updatedAt) }) : '';
}
$('stale-toggle').addEventListener('click', () => { showStale = !showStale; render(); });

// ---------- board ----------
const nodes = new Map(); // card key -> card button, reused so focus, selection and position survive live updates
let layout = '';
const cells = new Map(); // `${lane}|${column}` or 'done' -> cell
function buildGrid(columns) {
  const grid = $('board');
  grid.replaceChildren();
  grid.classList.toggle('done-open', doneOpen);
  cells.clear();
  grid.style.setProperty('--columns', columns.map(column => column === 'general' ? 'var(--col-general)' :
    column === 'done' ? (doneOpen ? 'var(--col-done-open)' : 'var(--col-done)') : 'var(--col)').join(' '));
  const corner = el('div', 'col-head corner');
  grid.append(corner);
  for (const column of columns) {
    const head = el('div', `col-head col-${column}`);
    head.dataset.column = column;
    if (column === 'done') {
      const toggle = el('button', 'done-toggle');
      toggle.type = 'button';
      toggle.id = 'done-toggle';
      toggle.setAttribute('aria-expanded', String(doneOpen));
      // Spaces between the parts keep the spoken name matching the visible words (label in name).
      toggle.append(el('span', 'col-name'), ' ', el('span', 'col-count'));
      head.append(toggle);
    } else head.append(el('span', 'col-name'), el('span', 'col-count'));
    grid.append(head);
  }
  boardLanes.forEach((lane, row) => {
    const head = el('div', `lane-head lane-${lane}`);
    head.dataset.lane = lane;
    head.style.gridRow = String(row + 2);
    head.append(el('span', 'lane-name'), el('span', 'lane-count'), el('span', 'lane-empty'));
    grid.append(head);
    for (const column of columns) {
      if (column === 'done') continue;
      const cell = el('div', `cell lane-${lane} col-${column}`);
      cell.style.gridRow = String(row + 2);
      cell.dataset.lane = lane;
      grid.append(cell);
      cells.set(`${lane}|${column}`, cell);
    }
  });
  if (columns.includes('done')) {
    const cell = el('div', 'cell done-cell');
    cell.style.gridRow = `2 / span ${boardLanes.length}`;
    cell.style.gridColumn = String(columns.length + 1);
    grid.append(cell);
    cells.set('done', cell);
  }
}
function cardNode(card, now) {
  let node = nodes.get(card.key);
  if (!node) {
    node = el('button', 'card');
    node.type = 'button';
    node.dataset.key = card.key;
    const top = el('span', 'card-top'), meta = el('span', 'card-meta'), end = el('span', 'card-end');
    node._refs = { key: el('span', 'card-key'), proj: el('span', 'card-proj'), title: el('span', 'card-title'),
      ask: el('span', 'card-ask'), wait: el('span', 'card-wait'), action: el('span', 'card-action'),
      chip: el('span', 'card-chip'), age: el('span', 'card-age'), sent: el('span', 'card-sent'),
      dot: el('span', 'status-dot'), status: el('span', 'visually-hidden') };
    const r = node._refs;
    // Spaces between the parts keep words apart in the name read from the card's text.
    top.append(r.key, ' ', r.proj);
    // The age, "answer sent" and the dot move to a second line together when the chip leaves no room.
    end.append(r.age, ' ', r.sent, ' ', r.status, r.dot);
    meta.append(r.action, ' ', r.chip, ' ', end);
    node.append(top, ' ', r.title, ' ', r.ask, ' ', r.wait, ' ', meta);
    nodes.set(card.key, node);
  }
  const r = node._refs, words = cardWords(card), proj = projectChip(card), age = ageOf(card, now);
  const targetStatus = statusOf(card.target);
  const status = statusLabel(t, card.target, now), wait = waitWords(card);
  const action = tierLabel(card), askText = card.lane === 'you' || card.lane === 'blocked' ? cardAskPreview(card, targetStatus) : '';
  const priority = card.lane === 'you' ? (card.needsAnswer ? 'answer' : 'soft') : '';
  const sig = JSON.stringify([page.lang, words, proj, age, wait, action, askText, priority, card.answerKind, card.chip, card.lane, card.working, card.sent, card.pinned, card.needsHuman, status]);
  if (node._sig !== sig) {
    node._sig = sig;
    r.key.textContent = words.key || words.title;
    r.title.textContent = words.key ? words.title : '';
    r.title.hidden = !words.key;
    r.proj.textContent = proj;
    r.proj.hidden = !proj;
    r.ask.textContent = askText;
    r.ask.hidden = !askText || askText === words.title;
    r.wait.textContent = r.wait.title = wait;
    r.wait.hidden = !wait;
    r.action.textContent = action;
    r.action.hidden = !action;
    r.chip.textContent = card.chip;
    r.chip.hidden = !card.chip;
    r.age.textContent = age;
    r.sent.textContent = card.sent ? t('board.sent') : '';
    r.sent.hidden = !card.sent;
    r.dot.dataset.tone = toneOf(card);
    r.dot.title = status;
    node.dataset.tone = toneOf(card);
    node.dataset.priority = priority;
    node.dataset.answerKind = card.answerKind || '';
    node.title = (card.work || card.target).title;
    // The card's name is its visible words (a narrow cell hides the project chip from both), then the dot's status.
    r.status.textContent = status;
  }
  node.setAttribute('aria-current', String(card.key === selectedKey));
  node._card = card;
  return node;
}
function renderBoard(now) {
  const visible = cards.filter(card => card.column === 'done' || showStale || !card.stale);
  const general = visible.some(card => card.column === 'general');
  const columns = [...(general ? ['general'] : []), ...boardColumns, 'done'];
  const signature = JSON.stringify([columns, doneOpen]);
  if (signature !== layout) { layout = signature; buildGrid(columns); }
  $('board').hidden = !loaded;
  const grid = $('board');
  for (const head of grid.querySelectorAll('.col-head[data-column]')) {
    const column = head.dataset.column;
    head.querySelector('.col-name').textContent = t(`board.column.${column}`);
    head.querySelector('.col-count').textContent = String(visible.filter(card => card.column === column).length);
  }
  const done = $('done-toggle');
  const doneCount = visible.filter(card => card.column === 'done').length;
  if (done) done.setAttribute('aria-label', `${t('board.column.done')} ${doneCount}, ${t(doneOpen ? 'board.doneHide' : 'board.doneShow')}`);
  for (const head of grid.querySelectorAll('.lane-head')) {
    const lane = head.dataset.lane, here = cards.filter(card => card.lane === lane && !['done', 'legacy'].includes(card.column));
    const hidden = showStale ? 0 : here.filter(card => card.stale).length;
    const activeHere = here.length - hidden;
    const answerCount = lane === 'you' ? here.filter(card => card.needsAnswer && (showStale || !card.stale)).length : 0;
    head.querySelector('.lane-name').textContent = t(`board.lane.${lane}`);
    const countLabel = lane === 'you' && answerCount > 0 && answerCount < activeHere
      ? `${t('board.answerCount', { count: answerCount })} · ${t('board.count', { count: activeHere })}`
      : t('board.count', { count: activeHere });
    head.querySelector('.lane-count').textContent = [countLabel, hidden ? t('board.hidden', { count: hidden }) : ''].filter(Boolean).join(' · ');
    // An empty lane shrinks to its label; its cells follow.
    const none = activeHere === 0;
    head.toggleAttribute('data-empty', none);
    for (const [key, cell] of cells) if (key.startsWith(`${lane}|`)) cell.toggleAttribute('data-empty', none);
    const empty = head.querySelector('.lane-empty');
    empty.textContent = lane === 'you' && !here.length && loaded ? t('board.youEmpty') : '';
    empty.hidden = !empty.textContent;
  }
  const active = document.activeElement;
  const want = new Map([...cells.values()].map(cell => [cell, []]));
  const legacy = [];
  for (const card of visible) {
    if (card.column === 'legacy') { legacy.push(cardNode(card, now)); continue; }
    const cell = card.column === 'done' ? cells.get('done') : cells.get(`${card.lane}|${card.column}`);
    if (!cell) continue;
    want.get(cell).push(cardNode(card, now));
  }
  // Within each cell, pinned cards lead, then real answers (needsAnswer), then soft/other cards in list order.
  for (const [, list] of want) {
    list.sort((a, b) => (b._card.pinned - a._card.pinned) || ((b._card.needsAnswer ? 1 : 0) - (a._card.needsAnswer ? 1 : 0)));
  }
  const kept = new Set([...want.values()].flat().concat(legacy));
  for (const [key, node] of nodes) if (!kept.has(node)) { node.remove(); nodes.delete(key); }
  for (const [cell, wanted] of want) patchChildren(cell, wanted, kept);
  const legacyBox = $('legacy');
  legacyBox.hidden = !legacy.length;
  $('legacy-title').textContent = t('board.legacy', { count: legacy.length });
  patchChildren($('legacy-cards'), legacy, kept);
  if (active?.classList?.contains('card') && active.isConnected && document.activeElement !== active) active.focus({ preventScroll: true });
}
// Move only what changed: a node re-inserted at its own place would lose focus and replay its transition.
function patchChildren(parent, wanted, kept) {
  for (const child of [...parent.children]) if (!kept.has(child)) child.remove();
  wanted.forEach((node, index) => { if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] || null); });
  while (parent.children.length > wanted.length) parent.lastElementChild.remove();
}
$('board').addEventListener('click', event => {
  if (event.target.closest('#done-toggle')) { doneOpen = !doneOpen; layout = ''; render(); return; }
  const node = event.target.closest('.card');
  if (node) select(node.dataset.key, event.detail === 0);
});
$('legacy-cards').addEventListener('click', event => {
  const node = event.target.closest('.card');
  if (node) select(node.dataset.key, event.detail === 0);
});

// ---------- panel ----------
const drafts = new Map(); // target item id -> { reply, seed }: the list's draft shape, so todoPage.seedDraft applies
const draftOf = id => { if (!drafts.has(id)) drafts.set(id, { reply: '', seed: '' }); return drafts.get(id); };
// A note for a gate that closed has no box any more: it is shown once, so it can be copied.
function pruneNotes() {
  for (const [id, text] of [...notes]) {
    const item = page.items.find(item => item.id === id);
    if (item && statusOf(item).gate) continue;
    notes.delete(id);
    if (panelTarget?.id === id) $('panel-note').value = '';
    page.lostWords(text);
  }
}
const notes = new Map(); // target item id -> the approval note being written
// The person's own words: an unedited suggestion is not.
const edited = draft => !!draft.reply.trim() && draft.reply !== draft.seed;
const writtenNotes = () => [...notes].filter(([, text]) => text.trim());
// Work documents by item and status kind: a sync can change an item's version, so the version alone would refetch
// in a loop; a new kind (a gate opened or closed) fetches again. 409 on approval drops the entry.
const documents = new Map(); // `${id}|${kind}` -> { markdown, gate, sha, version } | { error } | { pending }
let panelSig = '', panelTarget = null, panelCard = null;
const sending = new Set(); // item ids whose request is on its way
// An item's controls rest while its answer waits out the undo or is on its way; other cards stay usable.
const locked = item => sending.has(item.id) || held?.id === item.id;
function yourQueue() {
  const order = [...(cards.some(card => card.column === 'general') ? ['general'] : []), ...boardColumns];
  const all = order.flatMap(column => cards.filter(card => card.lane === 'you' && card.column === column && (showStale || !card.stale)));
  return [...all.filter(card => card.needsAnswer), ...all.filter(card => !card.needsAnswer)];
}
$('next-answer').addEventListener('click', () => {
  const answers = yourQueue().filter(card => card.needsAnswer);
  if (!answers.length) return;
  const at = answers.findIndex(card => card.key === selectedKey);
  const next = at >= 0 ? answers[(at + 1) % answers.length] : answers[0];
  select(next.key, true);
});
function select(key, focusPanel) {
  if (!cards.some(card => card.key === key)) return;
  selectedKey = key;
  render();
  if (focusPanel) $('panel-title').focus();
  followTicket(cards.find(card => card.key === key));
  nodes.get(key)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}
function closePanel() {
  const key = selectedKey;
  selectedKey = '';
  render();
  nodes.get(key)?.focus({ preventScroll: true });
}
function step(delta) {
  const queue = yourQueue();
  if (!queue.length) return;
  const at = queue.findIndex(card => card.key === selectedKey);
  const next = at < 0 ? (delta > 0 ? 0 : queue.length - 1) : (at + delta + queue.length) % queue.length;
  select(queue[next].key, false);
}
$('panel-close').addEventListener('click', closePanel);
$('panel-prev').addEventListener('click', () => step(-1));
$('panel-next').addEventListener('click', () => step(1));
// Board keys. Escape works everywhere; single keys only outside a text box, so typing never triggers them.
// No key approves: A only moves focus to Approve, where Enter or Space (the button's own activation) decides.
const visible = node => node && !node.hidden && !node.closest?.('[hidden]');
function shortcut(key) {
  if (key === '?') { openKeys(); return true; }
  if (key === 'u' && held) { undoHeld(); return true; }
  if (!selectedKey) return false;
  if (key === 'ArrowRight' || key === 'j') step(1);
  else if (key === 'ArrowLeft' || key === 'k') step(-1);
  else if (/^[1-9]$/.test(key)) {
    const choice = $('panel-choices').hidden ? null : $('panel-choices').children[Number(key) - 1];
    if (!choice || choice.disabled) return false;
    choice.click();
  } else if (key === 'r' && visible($('panel-reply'))) $('panel-reply-text').focus();
  else if (key === 't' && visible($('panel-ticket'))) openTicket(panelCard?.link?.url);
  else if (key === 'f' && visible($('panel-fix')) && !$('panel-fix').disabled) $('panel-fix').click();
  else if (key === 'x' && panelTarget?.exec && !panelTarget.done && visible($('panel-run'))) page.confirmRun(panelTarget.id);
  else if (key === 'q' && visible($('panel-content'))) ask.focus();
  else if (key === 'm' && visible($('panel-content'))) $('panel-more').click();
  else if (key === 'a' && visible($('panel-gate'))) { $('panel-approve').focus(); showTip($('panel-approve')); }
  else return false;
  return true;
}
// No board key acts behind a dialog (deleting, quitting, a command, the key list, text settings).
const modalOpen = () => ['keys-help', 'view-settings', 'run-confirm', 'delete-confirm', 'add-dialog', 'evidence-view'].some(id => $(id)?.open);
document.addEventListener('keydown', event => {
  // A shown tooltip is dismissed first, without moving focus (WCAG 1.4.13); the next Escape closes the panel.
  if (event.key === 'Escape' && hideTip()) { event.preventDefault(); return; }
  if (currentView() !== 'board' || event.altKey || event.ctrlKey || event.metaKey || modalOpen()) return;
  if (event.key === 'Escape') {
    if (selectedKey) { event.preventDefault(); closePanel(); }
    return;
  }
  if (typing(event.target) || (event.repeat && !/^(?:ArrowLeft|ArrowRight|j|k)$/.test(event.key))) return;
  if (shortcut(event.key)) event.preventDefault();
});

// ---------- panel width ----------
// The handle on the panel's left edge sets --panel-size; CSS clamps it, so a smaller window never hides the board.
// Drag it, click it to switch between wide and the default, or use ←/→ (Shift for bigger steps) and Home/End.
// The width is kept in localStorage, which belongs to this server's port, so a server restart starts at the default.
const resizer = $('panel-resize'), widthKey = 'sdlc-todo.panelWidth';
const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
function widthBounds() {
  const total = $('board-view').clientWidth, min = 20 * remPx();
  return { total, min, max: Math.max(min, total - 24 * remPx()) };
}
function setPanelWidth(px) {
  const { min, max } = widthBounds();
  const width = Math.round(Math.min(max, Math.max(min, px)));
  document.documentElement.style.setProperty('--panel-size', `${width}px`);
  try { localStorage.setItem(widthKey, String(width)); } catch { /* private mode: this window only */ }
}
function resetPanelWidth() {
  document.documentElement.style.removeProperty('--panel-size');
  try { localStorage.removeItem(widthKey); } catch { /* nothing kept */ }
}
// One click or Enter: wide (half the board) from anything narrower, else back to the default.
function togglePanelWidth() {
  const { total } = widthBounds();
  if ($('panel').offsetWidth < total / 2 - 8) setPanelWidth(total / 2); else resetPanelWidth();
}
try { const kept = Number(localStorage.getItem(widthKey)); if (kept > 0) document.documentElement.style.setProperty('--panel-size', `${kept}px`); } catch { /* none */ }
let drag = null;
resizer.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  drag = { x: event.clientX, width: $('panel').offsetWidth, moved: false };
  resizer.setPointerCapture(event.pointerId);
});
resizer.addEventListener('pointermove', event => {
  if (!drag || !resizer.hasPointerCapture(event.pointerId)) return;
  const dx = drag.x - event.clientX;
  if (!drag.moved && Math.abs(dx) < 4) return; // a click, not a drag, until it moves 4px
  drag.moved = true;
  resizer.classList.add('dragging');
  document.body.classList.add('resizing');
  setPanelWidth(drag.width + dx);
});
resizer.addEventListener('lostpointercapture', () => {
  if (drag && !drag.moved) togglePanelWidth();
  drag = null;
  resizer.classList.remove('dragging');
  document.body.classList.remove('resizing');
});
resizer.addEventListener('keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); togglePanelWidth(); return; }
  const width = $('panel').offsetWidth, step = event.shiftKey ? 64 : 16, { min, max } = widthBounds();
  const next = { ArrowLeft: width + step, ArrowRight: width - step, Home: min, End: max }[event.key];
  if (next === undefined) return; // Escape still closes the panel
  event.preventDefault();
  event.stopPropagation(); // ←/→ here resize; they must not page to another card
  setPanelWidth(next);
});
// The separator reports the panel's share of the board, whatever moved it (handle, window or text size).
new ResizeObserver(() => {
  const { total, min, max } = widthBounds();
  if (!total) return;
  const share = width => String(Math.round(width / total * 100));
  resizer.setAttribute('aria-valuenow', share($('panel').offsetWidth));
  resizer.setAttribute('aria-valuemin', share(min));
  resizer.setAttribute('aria-valuemax', share(max));
  resizer.setAttribute('aria-valuetext', t('panel.resizeValue', { share: share($('panel').offsetWidth) }));
}).observe($('panel'));

const skeletonMs = 1500;
const docKey = item => `${item.id}|${statusOf(item).kind}`;
const readDoc = item => page.api(`/api/artifact?id=${encodeURIComponent(item.id)}`)
  .then(data => ({ markdown: str(data.markdown), gate: str(data.gate), sha: str(data.sha), version: item.version }));
const askedAt = new Map(); // docKey -> when it was last read again
function documentOf(item) {
  if (item.done || !(item.brief || item.sdlc)) return null;
  const key = docKey(item);
  if (!documents.has(key)) {
    documents.set(key, { pending: true, started: Date.now() });
    // A brief usually arrives at once; an sdlc document waits for its status. Past the skeleton's time, show the
    // item's own words instead of a placeholder.
    setTimeout(() => { if (panelTarget?.id === item.id && documents.get(key)?.pending) { panelSig = ''; renderPanel(Date.now()); } }, skeletonMs + 50);
    readDoc(item).then(doc => documents.set(key, doc))
      .catch(error => documents.set(key, { error: page.say(page.sourceOf(error)) }))
      .finally(() => { if (panelTarget?.id === item.id) { panelSig = ''; renderPanel(Date.now()); } });
  }
  // A brief can change without its item's status: read again once per version, keeping what is shown meanwhile.
  // At most every 5 seconds, because the read itself can sync the item to a newer version.
  const kept = documents.get(key);
  // Not at a gate: what Approve approves never changes under the pointer.
  if (item.brief && !statusOf(item).gate && kept.version && kept.version !== item.version && Date.now() - (askedAt.get(key) || 0) > 5000) {
    askedAt.set(key, Date.now());
    readDoc(item).then(doc => { if (documents.get(key) === kept) documents.set(key, doc); })
      .catch(() => { /* what is shown stays, tried again later */ })
      .finally(() => { if (panelTarget?.id === item.id) renderPanel(Date.now()); });
  }
  return documents.get(key);
}

const detailModeKey = 'sdlc-todo.detailMode';
let detailMode = 'plain';
try { if (localStorage.getItem(detailModeKey) === 'dev') detailMode = 'dev'; } catch { /* private mode */ }
function syncDetailModeButtons() {
  $('panel-mode-plain').setAttribute('aria-pressed', String(detailMode === 'plain'));
  $('panel-mode-dev').setAttribute('aria-pressed', String(detailMode === 'dev'));
}
function syncDevIndicator(hasDevSection) {
  const button = $('panel-mode-dev');
  button.dataset.hasDev = String(Boolean(hasDevSection));
  if (hasDevSection) button.dataset.tip = t('panel.modeDevHas');
  else delete button.dataset.tip;
}
function setDetailMode(mode) {
  detailMode = mode === 'dev' ? 'dev' : 'plain';
  try { localStorage.setItem(detailModeKey, detailMode); } catch { /* private mode */ }
  syncDetailModeButtons();
  panelSig = '';
  renderPanel(Date.now());
}
$('panel-mode-plain').addEventListener('click', () => setDetailMode('plain'));
$('panel-mode-dev').addEventListener('click', () => setDetailMode('dev'));

function renderPanel(now) {
  const panel = $('panel');
  const card = cards.find(c => c.key === selectedKey);
  if (!selectedKey || currentView() !== 'board') { panel.hidden = true; panelSig = ''; panelTarget = panelCard = null; dropEvidence(); return; }
  panel.hidden = false;
  syncDetailModeButtons();
  $('panel-gone').hidden = !!card;
  $('panel-content').hidden = !card;
  const queue = yourQueue(), at = card ? queue.findIndex(c => c.key === card.key) : -1;
  $('panel-page').textContent = at >= 0 ? t('panel.page', { n: at + 1, total: queue.length }) : t('panel.pageOther', { total: queue.length });
  $('panel-prev').disabled = $('panel-next').disabled = !queue.length || (queue.length === 1 && at === 0);
  if (!card) { panelSig = ''; syncDevIndicator(false); dropEvidence(); return; }
  const item = card.target;
  // Coming to a card whose brief may have changed reads it anew, so words and pictures are of one version.
  if (panelTarget?.id !== item.id && item.brief && ![undefined, item.version].includes(documents.get(docKey(item))?.version)) documents.delete(docKey(item));
  const doc = documentOf(item);
  // The command box keeps its own state (running, result), so it is drawn on every pass, not only on a new signature.
  page.renderRun($('panel-run'), item, 'X');
  ask.show($('panel-ask'), { key: conversationKey(item), item, yours: statusOf(item).actor === 'you', canReply: !item.done && !locked(item) });
  const loading = !!doc?.pending && !!item.brief && Date.now() - doc.started < skeletonMs;
  const sig = JSON.stringify([page.lang, !!page.own, card.key, card.members.map(m => [m.id, m.version, m.working?.what]), card.lane, card.entry, doc, loading, locked(item), showDetails, detailMode]);
  if (sig === panelSig) return;
  panelSig = sig;
  // The agent's suggested answer fills the reply field until the person edits it; a new suggestion replaces an unedited one.
  const draft = draftOf(item.id), seeded = page.seedDraft(draft, item);
  if (panelTarget?.id !== item.id) {
    $('panel-reply-text').value = draft.reply;
    $('panel-error').hidden = true;
    $('panel-note').value = notes.get(item.id) || '';
    $('panel-agent-next').open = false;
    $('panel-guard').hidden = true;
  } else if (seeded !== null) $('panel-reply-text').value = seeded;
  panelTarget = item;
  panelCard = card;
  panel.dataset.needsAnswer = String(card.lane === 'you' && !!card.needsAnswer);
  const words = cardWords(card), status = statusOf(item), glance = doc && !doc.pending && !doc.error ? glanceOf(doc.markdown) : null;
  const devSplit = doc && !doc.pending && !doc.error ? splitDevSection(doc.markdown) : null;
  syncDevIndicator(Boolean(devSplit?.hasDevSection));
  const fields = glance?.fields || {};
  $('panel-title').textContent = words.key ? words.title : (card.work || item).title;
  const url = card.link?.url, hasTicket = isHttp(url);
  const ticketButton = $('panel-ticket');
  ticketButton.hidden = !hasTicket;
  if (hasTicket) {
    const ticketLabel = words.key || card.link?.label || t('panel.ticket');
    ticketButton.textContent = `${ticketLabel} ↗`;
    const label = `${ticketLabel} · ${t('panel.ticket')}`;
    ticketButton.setAttribute('aria-label', label);
    ticketButton.dataset.tip = t('tip.withKeys', { name: label, keys: 'T' });
  } else {
    ticketButton.textContent = '';
    ticketButton.removeAttribute?.('aria-label');
    delete ticketButton.dataset.tip;
  }
  $('panel-tickets').replaceChildren(...moreTickets(card).map(ticket => {
    const button = el('button', 'tag ticket-link ticket-more', `${ticket.label} ↗`);
    button.type = 'button';
    button.setAttribute('aria-label', `${ticket.label} · ${t('panel.ticket')}`);
    button.addEventListener('click', () => openTicket(ticket.url));
    return button;
  }));
  // Core tags stay visible without creating a badge wall; secondary metadata sits on a quiet single line below.
  const hasSuggestion = item.pick != null || Boolean(item.suggest);
  const decisionTag = card.lane === 'you' && !item.done && !item.pin
    ? (mustDecide(item, status) ? t('decide.yours') : hasSuggestion ? t('decide.suggested') : '') : '';
  const tags = [[hasTicket ? '' : words.key, 'tag key-tag'], [t(`board.lane.${card.lane}`), `tag tone-${toneOf(card)}`],
    [t(`board.column.${card.column}`), 'tag'], [decisionTag, 'tag']];
  $('panel-tags').replaceChildren(...tags.filter(([text]) => text).map(([text, className]) => el('span', className, text)));
  const metaLine = [projectChip(card), card.work || !fields.phase ? '' : phaseLabel(t, fields.phase.toLowerCase()), card.chip, ageOf(card, now)]
    .filter(Boolean).join(' · ');
  $('panel-meta-line').hidden = !metaLine;
  $('panel-meta-line').textContent = metaLine;

  // What the human is asked, from the brief's At a glance when there is one.
  const sent = card.members.find(member => member.status !== 'blocked' && statusOf(member).kind === 'handoff');
  $('panel-sent').hidden = !sent;
  if (sent) $('panel-sent').textContent = t('board.sentWhat', { text: lastReply(sent) || '…' });
  const label = { you: 'panel.ask', blocked: 'panel.problem', others: 'panel.waitingOn', agent: 'panel.state', done: 'panel.state' }[statusOf(item).actor];
  $('panel-ask-label').textContent = t(label);
  const formatText = value => (detailMode === 'dev' ? keepTechnical(value) : plain(value));
  // An agent's own question is the ask: a work document's older "your call" does not replace it (a brief does).
  const asks = agentAsks(item);
  const question = questionOf(card, item, status, asks && !item.brief ? {} : fields, now, formatText);
  const questionText = $('panel-question');
  questionText.textContent = loading ? '' : question;
  questionText.classList.toggle('skeleton', loading);
  // Only a brief's pictures: at a gate the document shown is the one to approve, and the server serves none for it.
  renderEvidence(item, item.brief && doc && !doc.gate && !loading ? str(fields.evidence) : '', doc?.version);
  const pick = formatText(fields['ai pick']).replace(/^AI\s*(?:권장|pick)\s*[:：]\s*/i, '');
  $('panel-ai').hidden = !pick;
  $('panel-ai-text').textContent = pick;
  const uncertain = formatText(fields['uncertain']);
  $('panel-uncertain').hidden = !uncertain;
  $('panel-uncertain-text').textContent = uncertain;
  let anyContext = false;
  for (const [id, field] of [['panel-holds', fields['holds up']], ['panel-background', fields['background']], ['panel-changes', fields['what changes']], ['panel-why', fields['why']], ['panel-assumes', fields['assumes']]]) {
    const value = formatText(field);
    $(id).hidden = !value;
    if (value) anyContext = true;
    $(id).replaceChildren(el('span', 'muted-label', t(`panel.${id.slice(6)}`)), document.createTextNode(value));
  }
  $('panel-context').hidden = !anyContext;
  renderDevSurface(card, item, doc, devSplit);
  const target = $('panel-target');
  target.hidden = card.members.length < 2 || item.done;
  target.textContent = t('panel.target', { title: item.title });

  renderChoices(card, item, doc);
  renderGate(item, doc, status, glance?.markdown);
  renderProblem(item, status);
  renderAgentNext(card, item, asks);
  renderTyped(item);
  page.renderMemo($('panel-memo'), item);
  $('panel-reply').hidden = item.done;
  for (const control of $('panel-reply').elements) control.disabled = locked(item);
  $('panel-note').disabled = locked(item);
  $('panel-done').hidden = false;
  $('panel-done').disabled = locked(item);
  $('panel-done').textContent = t(item.done ? 'panel.reopen' : 'panel.done');
  renderDetails(card, item, doc);
}
let devDocRound = 0;
function renderDevSurface(card, item, doc, devSplit) {
  const round = ++devDocRound;
  const box = $('panel-dev');
  const show = detailMode === 'dev';
  box.hidden = !show;
  if (!show) return;
  const dl = $('panel-dev-meta');
  dl.replaceChildren();
  const add = (name, value) => { if (!value) return; dl.append(el('dt', '', name), el('dd', '', value)); };
  const repos = [...new Set(card.members.flatMap(member => member.repos || []))];
  if (repos.length) add(t('field.repos'), repos.join(', '));
  if (card.work) add(t('field.work'), `${card.work.sdlc.slug} · ${phaseLabel(t, card.work.sdlc.phase)} · ${card.work.sdlc.state}`);
  add(t('field.project'), item.project);
  const hasDev = Boolean(devSplit?.hasDevSection);
  if (!hasDev) {
    const latest = card.members.flatMap(member => member.events || []).sort((a, b) => b.at.localeCompare(a.at))[0];
    if (latest) add(t('panel.latestEvent'), `${latest.at} · ${latest.who} · ${latest.what}`);
  }
  const hasMeta = dl.children.length > 0;
  dl.hidden = !hasMeta;
  const docBox = $('panel-dev-doc'), empty = $('panel-dev-empty');
  if (doc?.pending) {
    docBox.hidden = false;
    docBox.replaceChildren(el('p', 'hint', t('artifact.loading')));
    empty.hidden = true;
    return;
  }
  if (doc?.error) {
    docBox.hidden = false;
    docBox.replaceChildren(el('p', 'field-error', t('artifact.failed', { message: doc.error })));
    empty.hidden = true;
    return;
  }
  if (hasDev) {
    docBox.hidden = false;
    docBox.replaceChildren();
    empty.hidden = true;
    import('./markdown.js').then(({ renderMarkdown, addCopyButtons }) => {
      if (round !== devDocRound) return;
      docBox.innerHTML = renderMarkdown(devSplit.devMarkdown);
      addCopyButtons(docBox, copyOptions);
    });
    return;
  }
  docBox.hidden = true;
  docBox.replaceChildren();
  empty.hidden = false;
  empty.textContent = t(hasMeta ? 'panel.devMetaOnly' : 'panel.devEmpty');
}
// The brief's "your call" when it asks something; otherwise the item's own words for whoever acts next.
function questionOf(card, item, status, fields, now, format = plain) {
  const yourCall = format(fields['your call']);
  if (yourCall && yourCall.toLowerCase() !== 'none') return yourCall;
  if (status.actor === 'you') return format(status.gate ? t(`next.${status.kind}`) : item.waiting || (item.exec ? t('run.ask') : '') || item.sdlc?.action || t(`next.${status.kind}`));
  if (status.actor === 'blocked') return format(item.error || item.sdlc?.action) || t('field.unknown');
  if (status.actor === 'others') return format(item.others || str(card.entry?.waitingText)) || statusLabel(t, item, now);
  return [statusLabel(t, item, now), format(str(card.entry?.waitingText))].filter(Boolean).join(' · ');
}
// A command the person runs in a terminal (`run`), apart from one the board runs (`exec`).
function renderTyped(item) {
  const box = $('panel-typed');
  box.hidden = item.done || !item.run;
  $('panel-typed-body').replaceChildren(...(box.hidden ? [] : [page.runCommandControl(item)]));
}
function renderChoices(card, item, doc) {
  const box = $('panel-choices'), labels = item.done ? [] : item.choices || [];
  const about = labels.length && doc?.markdown ? optionsOf(doc.markdown, labels) : [];
  box.hidden = !labels.length;
  box.replaceChildren(...labels.map((label, index) => {
    const recommended = item.pick ? item.pick === index + 1 : item.suggest === label;
    const button = el('button', recommended ? 'choice primary' : 'choice secondary');
    button.type = 'button';
    button.disabled = locked(item);
    const words = el('span', 'choice-label', label);
    if (about[index]) words.append(el('span', 'choice-about', about[index]));
    button.append(el('span', 'choice-number', String(index + 1)), words);
    if (index < 9) {
      button.setAttribute('aria-keyshortcuts', String(index + 1));
      button.dataset.tip = t('tip.choice', { n: index + 1, label });
    }
    if (recommended) button.append(el('span', 'ai-badge', t('panel.ai')));
    button.addEventListener('click', () => answer(item, label));
    return button;
  }));
}
// On a card an agent asked about, the kit's instructions and the feed's next step sit closed under the ask.
function renderAgentNext(card, item, asks) {
  const lines = asks ? agentNextOf(item, card.members, card.entry) : [];
  $('panel-agent-next').hidden = !lines.length;
  $('panel-agent-next-list').replaceChildren(...lines.map(line => el('li', '', line)));
}
function renderGate(item, doc, status, glanceMarkdown) {
  const box = $('panel-gate');
  box.hidden = !status.gate;
  if (!status.gate) return;
  const approve = $('panel-approve');
  approve.textContent = t(`decide.approve-${status.gate}`);
  const glance = $('panel-glance');
  if (!doc || doc.pending) {
    glance.replaceChildren(el('p', 'hint', t('artifact.loading')));
    approve.disabled = true;
    return;
  }
  if (doc.error) {
    glance.replaceChildren(el('p', 'field-error', t('artifact.failed', { message: doc.error })));
    approve.disabled = true;
    return;
  }
  approve.disabled = locked(item) || doc.gate !== status.gate;
  const summary = glanceMarkdown || (status.gate === 'plan' && readSummary(doc.markdown, /^##\s+Summary\s*$/i)?.markdown);
  if (!summary) { glance.replaceChildren(el('p', 'hint', t('panel.noGlance'))); return; }
  import('./markdown.js').then(({ renderMarkdown, addCopyButtons }) => {
    if (panelTarget?.id !== item.id) return;
    // renderMarkdown escapes all HTML first, as on the list's work document.
    glance.innerHTML = renderMarkdown(summary);
    addCopyButtons(glance, copyOptions);
  });
}
function renderProblem(item, status) {
  const box = $('panel-fix');
  box.hidden = !(status.actor === 'blocked' && !item.error);
  box.disabled = locked(item);
}
// ---------- evidence ----------
// The brief's pictures. An <img> cannot send the token, so each is fetched and shown from memory (blob:).
let evidenceSig = '', evidenceUrls = [], evidenceRound = 0, evidenceItem = '';
// Pictures nobody looks at any more do not stay in memory.
function dropEvidence() {
  if (!evidenceSig || $('evidence-view').open) return;
  evidenceSig = '';
  evidenceRound++;
  for (const url of evidenceUrls) URL.revokeObjectURL(url);
  evidenceUrls = [];
  $('panel-evidence').replaceChildren();
  $('evidence-large-host').replaceChildren();
}
function renderEvidence(item, value, version) {
  // A picture someone is looking at stays; its card catches up when it is closed.
  if ($('evidence-view').open && evidenceItem === item.id) return;
  evidenceItem = item.id;
  const links = evidenceLinks(value), box = $('panel-evidence');
  // A picture can be replaced under the same name: a changed item fetches again.
  const sig = links.length ? JSON.stringify([page.lang, item.id, version, value]) : '';
  box.hidden = !links.length;
  if (sig === evidenceSig) return;
  if ($('evidence-view').open) $('evidence-view').close();
  dropEvidence();
  evidenceSig = sig;
  const round = ++evidenceRound;
  box.replaceChildren(...links.map((link, n) => {
    const label = plain(link.label) || `${t('evidence.label')} ${n + 1}`;
    const figure = el('figure', 'evidence-item'), frame = el('div', 'evidence-frame'), open = el('button', 'secondary', t('evidence.open'));
    open.type = 'button';
    open.disabled = true;
    open.setAttribute('aria-label', t('evidence.openLabel', { label }));
    figure.append(el('figcaption', '', label), frame, open);
    page.raw(`/api/evidence?id=${encodeURIComponent(item.id)}&src=${encodeURIComponent(link.target)}`).then(async response => {
      if (!response.ok) throw new Error(String(response.status));
      const url = URL.createObjectURL(await response.blob());
      if (round !== evidenceRound) { URL.revokeObjectURL(url); return; }
      evidenceUrls.push(url);
      const image = el('img');
      image.alt = label;
      image.src = url;
      image.addEventListener('error', failed);
      frame.replaceChildren(image);
      open.disabled = false;
      open.addEventListener('click', () => {
        $('evidence-title').textContent = label;
        const large = el('img');
        large.id = 'evidence-large';
        large.src = url;
        large.alt = label;
        $('evidence-large-host').replaceChildren(large);
        $('evidence-view').showModal();
      });
    }).catch(() => { if (round === evidenceRound) failed(); });
    function failed() { frame.replaceChildren(el('p', '', t('evidence.failed'))); open.hidden = true; }
    return figure;
  }));
}
$('evidence-view').addEventListener('close', () => { panelSig = ''; renderPanel(Date.now()); });
let showDetails = false;
function renderDetails(card, item, doc) {
  $('panel-more').setAttribute('aria-expanded', String(showDetails));
  $('panel-more').textContent = t(showDetails ? 'panel.less' : 'panel.more');
  $('panel-details').hidden = !showDetails;
  if (!showDetails) return;
  const dl = $('panel-fields');
  dl.replaceChildren();
  const field = (name, value) => { if (!value) return; dl.append(el('dt', '', name), el('dd', '', value)); };
  field(t('field.status'), statusLabel(t, item));
  field(t('field.project'), item.project);
  const repos = [...new Set(card.members.flatMap(member => member.repos || []))];
  if (repos.length) field(t('field.repos'), repos.join(', '));
  if (card.work) field(t('field.work'), `${card.work.sdlc.slug} · ${phaseLabel(t, card.work.sdlc.phase)} · ${card.work.sdlc.state}`);
  // Moved into the closed "what the agent does next" when an agent asked.
  if (!agentAsks(item)) field(t('panel.nextStep'), str(card.entry?.nextStep));
  const members = $('panel-members');
  $('panel-members-box').hidden = card.members.length < 2;
  members.replaceChildren(...card.members.map(member => {
    const li = el('li', member.id === item.id ? 'member current' : 'member');
    li.append(el('span', `tag tone-${toneOf({ lane: statusOf(member).actor, working: statusOf(member).kind === 'working' })}`, statusLabel(t, member)), el('span', '', member.title));
    return li;
  }));
  const box = $('panel-doc');
  if (!doc) box.replaceChildren(el('p', 'hint', t('panel.noDocument')));
  else if (doc.pending) box.replaceChildren(el('p', 'hint', t('artifact.loading')));
  else if (doc.error) box.replaceChildren(el('p', 'field-error', t('artifact.failed', { message: doc.error })));
  else import('./markdown.js').then(({ renderMarkdown, addCopyButtons }) => {
    if (panelTarget?.id !== item.id) return;
    const { plainMarkdown, hasDevSection } = splitDevSection(doc.markdown);
    const shown = detailMode === 'plain' ? plainMarkdown : doc.markdown;
    box.innerHTML = renderMarkdown(shown);
    if (detailMode === 'plain' && hasDevSection) {
      box.append(el('p', 'dev-hidden-note', t('panel.devHidden')));
    }
    addCopyButtons(box, copyOptions);
  });
  const history = $('panel-history');
  const events = card.members.flatMap(member => member.events.map(event => ({ ...event, member }))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
  history.replaceChildren(...events.map(event => {
    const li = el('li');
    li.append(el('time', '', event.at), document.createTextNode(` · ${event.who} · ${event.what}`));
    return li;
  }));
  if (!events.length) history.append(el('li', 'hint', t('history.empty')));
  const notes = card.members.flatMap(member => member.notes || []).map(note => note.trim()).filter(Boolean);
  $('panel-notes-box').hidden = !notes.length;
  $('panel-notes').textContent = notes.join('\n');
}
$('panel-more').addEventListener('click', () => { showDetails = !showDetails; panelSig = ''; renderPanel(Date.now()); });

// ---------- answering ----------
let toastTimer;
function toast(text) {
  const box = $('toast');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 4000);
}
// `done` is what a success says, or a function that reads it from the answer ('' says nothing).
async function send(path, body, done, { quiet = false, keepalive = false } = {}) {
  const shown = () => panelTarget?.id === body.id;
  const redraw = () => { if (shown()) renderPanel(Date.now()); };
  sending.add(body.id);
  redraw();
  if (shown()) $('panel-error').hidden = true;
  try {
    const data = await page.api(path, body, { keepalive });
    if (data.items) page.apply(data);
    const words = typeof done === 'function' ? done(data) : done;
    if (words) { page.announce(words); if (!quiet) toast(words); }
    return data;
  } catch (error) {
    if (shown()) {
      $('panel-error').textContent = page.say(page.sourceOf(error));
      $('panel-error').hidden = false;
    }
    page.showError(page.sourceOf(error));
    throw error;
  } finally {
    sending.delete(body.id);
    redraw();
  }
}

// ---------- undo ----------
// A choice, an answer or an approval waits here before it is sent: an agent may act on a written reply at once, so
// undo is only safe while nothing is written. One waits at a time; the next one sends it, and so does leaving.
// entry: { key, id, text, send(options), undo() }; carry is what another page needs to take it up.
const UNDO_MS = 8000;
let held = null, handedOver = -Infinity;
function hold(entry) {
  flushHeld();
  held = entry;
  // Nobody loses the button just as they reach it with the keyboard: one more wait while it has focus in a window in use.
  entry.timer = setTimeout(() => {
    if (document.activeElement === $('undo-button') && document.hasFocus?.()) entry.timer = setTimeout(flushHeld, UNDO_MS);
    else flushHeld();
  }, UNDO_MS);
  $('undo-text').textContent = entry.text;
  // Behind a modal (the list's details) the toast could be neither seen nor pressed.
  ($('detail').open && narrow.matches ? $('detail') : document.body).append($('undo'));
  $('undo').hidden = false;
  $('toast').hidden = true;
  page.announce(entry.text);
  page.tellUnsent();
  renderPanel(Date.now());
}
function letGo() {
  const entry = held;
  clearTimeout(entry.timer);
  held = null;
  $('undo').hidden = true;
  return entry;
}
function flushHeld(options) {
  if (!held) return null;
  const work = letGo().send(options);
  page.tellUnsent();
  renderPanel(Date.now());
  return work;
}
function undoHeld() {
  if (!held) return;
  const entry = letGo();
  entry.undo();
  toast(t('undo.done'));
  page.announce(t('undo.done'));
  renderPanel(Date.now());
}
$('undo-button').addEventListener('click', undoHeld);
$('detail').addEventListener('close', () => document.body.append($('undo')));
// A page that was just handed to the next one (app.js carry) leaves the sending to it.
const sendHeld = () => { if (Date.now() - handedOver > 6000) flushHeld({ keepalive: true }); };
window.addEventListener('pagehide', sendHeld);
page.sendHeld = sendHeld;

// request: { path, body, done, kept (an answer's draft) or note (an approval's) } as plain data, so a held answer can go
// along to the next page.
function holdRequest(request) {
  const { path, body, done, kept, note } = request, id = body.id, approval = path === '/api/approve';
  const back = open => {
    const item = page.items.find(item => item.id === id && !item.done);
    if (!item) { page.lostWords(approval ? note : kept.reply !== kept.seed ? kept.reply : ''); return; }
    if (approval) notes.set(id, note); else drafts.set(id, kept);
    const card = cards.find(card => card.members.some(member => member.id === id));
    // Undo shows the card again, with the words where they were.
    if (open && card && panelTarget?.id !== id) { selectedKey = card.key; render(); }
    if (panelTarget?.id !== id) return;
    if (approval) $('panel-note').value = note; else $('panel-reply-text').value = kept.reply;
    if (!open) return;
    panelSig = '';
    renderPanel(Date.now());
    // Typed words get the caret back; after a choice the board's keys stay usable.
    (!approval && page.oneLine(kept.reply) === body.text ? $('panel-reply-text') : note ? $('panel-note') : $('panel-title')).focus({ preventScroll: true });
  };
  hold({
    key: `item:${id}`, id, text: t('undo.sent'), carry: request, undo: () => back(true),
    async send(options) {
      try {
        await send(path, body, t(done), { quiet: true, ...options });
        if (approval) return;
        drafts.delete(id);
        if (panelTarget?.id === id) $('panel-reply-text').value = '';
      } catch (error) {
        back(false);
        // A changed document cannot be approved as shown: fetch it again.
        const item = page.items.find(item => item.id === id);
        if (approval && error.status === 409 && item) { documents.delete(docKey(item)); panelSig = ''; renderPanel(Date.now()); }
      }
    }
  });
  // Only the field that was sent is emptied, without taking the agent's suggestion again.
  if (approval) { notes.delete(id); if (panelTarget?.id === id) $('panel-note').value = ''; return; }
  drafts.set(id, { reply: '', seed: page.items.find(item => item.id === id)?.suggest || '' });
  if (panelTarget?.id === id) $('panel-reply-text').value = '';
}
// The same request the list's choice buttons and reply box send: an ordinary reply, never an approval.
function answer(item, text) {
  $('panel-guard').hidden = true;
  $('panel-error').hidden = true;
  holdRequest({ path: '/api/item', body: { id: item.id, version: item.version, op: 'reply', text }, done: 'board.sentToast',
    kept: { ...draftOf(item.id) } });
}
$('panel-reply').addEventListener('submit', event => {
  event.preventDefault();
  const item = panelTarget, text = page.oneLine($('panel-reply-text').value);
  if (!text) { $('panel-error').textContent = t('reply.empty'); $('panel-error').hidden = false; $('panel-reply-text').focus(); return; }
  if (!item || locked(item)) return;
  // A question goes to the AI first; the agent's own suggestion, sent as it came, is an answer.
  if (text === page.oneLine(item.suggest || '') || !looksLikeQuestion(text)) { answer(item, text); return; }
  ask.ready(conversationKey(item), item.id).then(on => {
    if (panelTarget?.id !== item.id || page.oneLine($('panel-reply-text').value) !== text) return;
    if (!on) { answer(panelTarget, text); return; }
    $('panel-guard').hidden = false;
    $('panel-guard-ask').focus();
  });
});
$('panel-guard-send').addEventListener('click', () => {
  const text = page.oneLine($('panel-reply-text').value);
  if (panelTarget && text && !locked(panelTarget)) answer(panelTarget, text);
});
$('panel-guard-ask').addEventListener('click', () => {
  const item = panelTarget, text = $('panel-reply-text').value;
  if (!item || !ask.ask(conversationKey(item), item, text)) return;
  $('panel-guard').hidden = true;
  drafts.set(item.id, { reply: '', seed: item.suggest || '' });
  $('panel-reply-text').value = '';
});

// ---------- asking the AI ----------
const ask = createAsk({
  page, $, el, doc: document, hold, flush: key => held?.key === key ? flushHeld() : null,
  getDetailMode: () => currentView() === 'list' ? 'plain' : detailMode,
  moveToReply(item, text) {
    if (currentView() === 'list') page.fillReply(item.id, text);
    else {
      const draft = draftOf(item.id);
      draft.reply = page.addWords(draft, text);
      if (panelTarget?.id === item.id) { $('panel-reply-text').value = draft.reply; $('panel-reply-text').focus(); }
    }
    page.announce(t('ask.moved'));
  }
});
// The list's details show the same section, and its reply box the same question check.
function showDetailAsk() {
  const item = page.detailItem;
  if (item && currentView() === 'list') ask.show($('detail-ask'), { key: conversationKey(item), item, yours: statusOf(item).actor === 'you', canReply: !item.done });
}
page.detailShown = showDetailAsk;
page.ask = { ready: item => ask.ready(conversationKey(item), item.id), send: (item, text) => ask.ask(conversationKey(item), item, text) };
// A link to one item (id= in the address) opens its card.
page.openCard = id => {
  const card = cards.find(card => card.members.some(member => member.id === id));
  if (card) { select(card.key, false); return; }
  const item = page.items.find(item => item.id === id);
  if (item) page.showError({ key: 'board.notHere', vars: { title: item.title } });
};

// ---------- done ----------
$('panel-done').addEventListener('click', async () => {
  const item = panelTarget;
  if (!item || locked(item)) return;
  const draft = draftOf(item.id), key = selectedKey;
  // Done hides the boxes: words still in them would be out of reach.
  if (!item.done && (edited(draft) || notes.get(item.id)?.trim())) {
    $('panel-error').textContent = t('panel.doneWords');
    $('panel-error').hidden = false;
    return;
  }
  try {
    await send('/api/item', { id: item.id, version: item.version, op: item.done ? 'undone' : 'done' },
      t(item.done ? 'announce.reopened' : 'announce.done', { title: item.title }));
    // The card goes to another column under another key; the panel stays with it.
    const next = selectedKey !== key ? null : cards.find(card => card.key === key) || cards.find(card => card.members.some(member => member.id === item.id));
    if (next) { selectedKey = next.key; render(); }
  } catch { /* shown */ }
});
$('panel-reply-text').addEventListener('input', () => { if (panelTarget) { draftOf(panelTarget.id).reply = $('panel-reply-text').value; $('panel-guard').hidden = true; } });
// Enter sends, as "Send" does; Shift+Enter is a new line. Enter that confirms a Hangul (IME) syllable never sends;
// Safari reports it as keyCode 229 with isComposing already false.
$('panel-reply-text').addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey) return;
  event.preventDefault();
  if (event.isComposing || event.keyCode === 229) return;
  $('panel-reply').requestSubmit();
});
$('panel-note').addEventListener('input', () => { if (panelTarget) notes.set(panelTarget.id, $('panel-note').value); });
$('panel-approve').addEventListener('click', () => {
  const item = panelTarget, doc = item && documents.get(docKey(item));
  if (!item || !doc?.sha || !doc.gate || locked(item)) return;
  const words = page.oneLine($('panel-note').value);
  if (words.length > 500) { $('panel-error').textContent = t('decide.length'); $('panel-error').hidden = false; return; }
  holdRequest({ path: '/api/approve', body: { id: item.id, version: doc.version, gate: doc.gate, sha: doc.sha, words }, done: 'announce.approved',
    note: $('panel-note').value });
});
$('panel-fix').addEventListener('click', async () => {
  const item = panelTarget;
  if (!item) return;
  try {
    const failed = data => str(data.launch).startsWith('failed: ') ? data.launch.slice(8) : '';
    // A request recorded without an agent started says only that: a success toast would sit over the notice.
    const data = await send('/api/item', { id: item.id, version: item.version, op: 'fix' },
      answer => failed(answer) ? '' : t(answer.launch === 'started' ? 'fix.started' : 'fix.queued'));
    if (failed(data)) page.showError(t('fix.failed', { reason: failed(data) }));
  } catch { /* shown */ }
});

// ---------- ticket window ----------
// Ticket sites refuse frames, so the ticket opens in one named popup docked to the screen's left edge, and that
// window follows the selection. Trade-off (decided 2026-11-19): following needs the opener link, because Chromium
// lets a page with a cut opener neither navigate nor close its popup. So a hostile http(s) ticket page could redirect
// this board window. It gains nothing: the token lives only in this page's URL fragment and memory, a redirected
// window loses both, and another origin can never read them, so a fake page cannot approve or answer anything.
// The decision panel never moves: it stays on the right, and the popup takes the left 45% of the screen beside it,
// narrower (down to 480px) when a wide panel leaves less, so a full-screen board shows both.
// In the tray app's own window the page only tells the app which ticket. On macOS the app shows it in the person's
// Chrome, where their login lives, docked at the screen's left edge: opening brings that window forward (and makes it
// again when it was closed), following moves an open one, behind the board. Elsewhere it opens in the default browser.
let ticketWindow = null, ticketUrl = '';
const ticketMinWidth = 480, ticketGap = 16;
// The app's shell offers todoApp; an app built before v3.8 (its board window lacks todoApp) listens on window.ipc.
function appTickets() {
  const { todoApp: shell, ipc } = window;
  if (shell) return (url, follow) => shell.ticket(url, follow).catch(error => page.showError({ key: 'panel.ticketFailed', vars: { message: String(error?.message || error) } }));
  return typeof ipc?.postMessage === 'function' ? (url, follow) => ipc.postMessage(JSON.stringify(follow ? { follow: url } : { open: url })) : null;
}
// The app's ticket window takes http(s) pages off this machine only (the board's own server stays in the board).
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const ticketPage = url => {
  const host = isHttp(url) && /^https?:\/\/(?:[^@/?#\\]*@)?(\[[^\]]*\]|[^:/?#\\]*)/i.exec(url)?.[1].replace(/\.$/, '').toLowerCase();
  return Boolean(host) && !loopback.has(host);
};
function openTicket(url) {
  if (!isHttp(url)) return;
  const app = appTickets();
  if (app && !ticketPage(url)) { page.showError({ key: 'panel.notTicket' }); return; }
  if (app) { app(url, false); ticketUrl = url; return; }
  if (ticketWindow && !ticketWindow.closed) {
    if (url !== ticketUrl) { ticketWindow.location.href = url; ticketUrl = url; }
    ticketWindow.focus();
    return;
  }
  const room = screen.availWidth - $('panel').offsetWidth - ticketGap;
  const width = Math.round(Math.max(ticketMinWidth, Math.min(screen.availWidth * 0.45, room)));
  const height = screen.availHeight, left = screen.availLeft || 0, top = screen.availTop || 0;
  const opened = window.open(url, 'sdlc-ticket', `popup=yes,width=${width},height=${height},left=${left},top=${top}`);
  if (!opened) { page.showError({ key: 'panel.popupBlocked' }); return; }
  ticketWindow = opened;
  ticketUrl = url;
  opened.focus();
}
// Only a person's selection (a click or ←/→/j/k) moves the ticket window; live updates never call select().
function followTicket(card) {
  const url = card?.link?.url;
  const app = appTickets();
  if (app) {
    if (ticketUrl && ticketPage(url) && url !== ticketUrl) { app(url, true); ticketUrl = url; }
    return;
  }
  if (!ticketWindow || ticketWindow.closed || !isHttp(url) || url === ticketUrl) return;
  ticketWindow.location.href = url;
  ticketUrl = url;
}
$('panel-ticket').addEventListener('click', () => openTicket(panelCard?.link?.url));

// ---------- keys and tooltips ----------
// One table names each control's key: the tooltip shows it, aria-keyshortcuts announces it, the key list repeats it.
const controlKeys = { 'panel-prev': ['', 'ArrowLeft K'], 'panel-next': ['', 'ArrowRight J'], 'panel-close': ['', 'Escape'],
  'panel-reply-text': ['R', 'R'], 'panel-send': ['Enter', ''], 'panel-ticket': ['T', 'T'], 'panel-fix': ['F', 'F'],
  'panel-more': ['M', 'M'], 'panel-approve': ['A, Enter', 'A'], 'ask-toggle': ['Q', 'Q'], 'ask-send': ['Enter', ''], 'keys-open': ['?', '?'], 'reply-send': ['Enter', ''] };
for (const [id, [shown, aria]] of Object.entries(controlKeys)) {
  if (shown) $(id).dataset.keys = shown;
  if (aria) $(id).setAttribute('aria-keyshortcuts', aria);
}
const keyRows = [['← → · j k', 'keys.cards'], ['1–9', 'keys.choice'], ['R', 'keys.reply'], ['Enter', 'keys.send'],
  ['Shift+Enter', 'keys.newline'], ['T', 'keys.ticket'], ['F', 'keys.fix'], ['X', 'keys.run'], ['Q', 'keys.ask'], ['U', 'keys.undo'], ['M', 'keys.more'], ['A', 'keys.approve'],
  ['?', 'keys.help'], ['Esc', 'keys.escape'], ['← → · Home End', 'keys.resize']];
function openKeys() {
  hideTip();
  $('keys-list').replaceChildren(...keyRows.flatMap(([keys, label]) => {
    const dt = el('dt');
    dt.append(el('kbd', '', keys));
    return [dt, el('dd', '', t(label))];
  }));
  if (!$('keys-help').open) $('keys-help').showModal();
}
$('keys-open').addEventListener('click', openKeys);

// A shared tooltip shows each control's action and key at once on keyboard focus and after a short hover, which a
// native title (about a second late, never on focus) cannot. While shown it also describes its control, it hides
// when the person types, scrolls or presses Escape, and it never sits over the text box they are typing in.
// Controls with a key or no visible words; the list's reply button shares the board's Enter.
const tip = $('tip'), tipTargets = '#panel button, #panel-resize, #keys-open, #reply-form button, .code-copy';
const popover = typeof tip.showPopover === 'function';
if (!popover) tip.hidden = true;
let tipFor = null, tipTimer;
function tipText(node) {
  if (node.dataset.tip) return node.dataset.tip;
  if (node.dataset.i18nTip) return t(node.dataset.i18nTip);
  const name = str(node.getAttribute('aria-label') || node.textContent).replace(/\s+/g, ' ').trim();
  const keys = node.dataset.keys;
  return keys && !name.includes(keys) ? t('tip.withKeys', { name, keys }) : name;
}
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
function showTip(node) {
  clearTimeout(tipTimer);
  // A tooltip that would only repeat the button's visible words adds nothing, so it is not shown.
  const text = tipText(node);
  if (!text || text === str(node.textContent).replace(/\s+/g, ' ').trim() || !node.getClientRects().length) { hideTip(); return; }
  if (tipFor !== node) {
    hideTip();
    tipFor = node;
    // Only a description this script added is removed again.
    if (!node.hasAttribute('aria-describedby')) { node.setAttribute('aria-describedby', 'tip'); node._tipOwned = true; }
  }
  tip.textContent = text;
  if (popover) { if (!tip.matches(':popover-open')) tip.showPopover(); } else tip.hidden = false;
  // Below the control, above when there is no room; never over the field being typed in.
  const r = node.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, gap = 6;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8));
  const field = typing(document.activeElement) && document.activeElement !== node ? document.activeElement.getBoundingClientRect() : null;
  const at = top => ({ left, top, right: left + w, bottom: top + h });
  const top = [r.bottom + gap, r.top - gap - h].find(y => y >= 8 && y + h <= innerHeight - 8 && !(field && overlaps(at(y), field)));
  if (top === undefined) { hideTip(); return; }
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
function hideTip() {
  clearTimeout(tipTimer);
  if (!tipFor) return false;
  if (tipFor._tipOwned) { tipFor.removeAttribute('aria-describedby'); tipFor._tipOwned = false; }
  tipFor = null;
  if (popover) { if (tip.matches(':popover-open')) tip.hidePopover(); } else tip.hidden = true;
  return true;
}
const tipTarget = node => node?.closest?.(tipTargets) || null;
document.addEventListener('pointerover', event => {
  const node = tipTarget(event.target);
  if (!node || event.pointerType === 'touch') return;
  clearTimeout(tipTimer); // also keeps a shown tooltip when the pointer comes straight back
  if (node === tipFor) return;
  // Moving from one control to the next shows the next at once, as a toolbar does.
  tipTimer = setTimeout(() => showTip(node), tipFor ? 0 : 300);
});
document.addEventListener('pointerout', event => {
  const node = tipTarget(event.target);
  if (!node || node.contains(event.relatedTarget) || tip.contains(event.relatedTarget)) return;
  clearTimeout(tipTimer);
  if (node === tipFor && !node.matches(':focus-visible')) tipTimer = setTimeout(hideTip, 100);
});
// The pointer may rest on the tooltip itself (WCAG 1.4.13); leaving it hides it unless its control has focus.
tip.addEventListener('pointerleave', () => { if (tipFor && !tipFor.matches(':focus-visible')) tipTimer = setTimeout(hideTip, 100); });
document.addEventListener('focusin', event => {
  const node = tipTarget(event.target);
  if (node?.matches(':focus-visible')) showTip(node); else hideTip();
});
document.addEventListener('focusout', event => { if (event.target === tipFor) hideTip(); });
for (const type of ['pointerdown', 'input']) document.addEventListener(type, () => hideTip(), true);
// A scroll moves the control away from a shown tooltip; one still waiting to show is placed where the control ends up.
document.addEventListener('scroll', () => { if (tipFor) hideTip(); }, true);

// ---------- runs ----------
let runsDay = '';
const dayKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function runsOf() {
  return list(page.feed?.runs).map(record).filter(Boolean).map(run => ({
    key: str(run.key), label: str(run.label), start: timeOf(str(run.startedAt)), end: timeOf(str(run.endedAt)),
    outcome: ['ok', 'fail'].includes(run.outcome) ? run.outcome : 'unknown',
    // Optional since the feed added them; null when a run's cost or tokens are unknown or the feed predates them.
    costUsd: Number.isFinite(run.costUsd) && run.costUsd >= 0 ? run.costUsd : null,
    tokens: Number.isSafeInteger(run.tokens) && run.tokens >= 0 ? run.tokens : null
  })).filter(run => Number.isFinite(run.start));
}
const usd = amount => t('runs.cost', { amount: amount.toFixed(2) });
const tokenCount = count => t('runs.tokens', { tokens: new Intl.NumberFormat(page.lang, { notation: 'compact' }).format(count) });
// A run's hover text: its time and result, then its cost and tokens when the feed knows them.
function runTitle(run) {
  return [`${clock(run.start)}${Number.isFinite(run.end) ? `–${clock(run.end)}` : ''}`, t(`runs.${run.outcome}`),
    run.costUsd !== null ? usd(run.costUsd) : '', run.tokens !== null ? tokenCount(run.tokens) : ''].filter(Boolean).join(' · ');
}
// The day's known cost, and a warning when some of its runs have none; nothing when no run has a cost.
function costSummary(runs) {
  const known = runs.filter(run => run.costUsd !== null);
  if (!known.length) return '';
  const total = usd(known.reduce((sum, run) => sum + run.costUsd, 0));
  return [t('runs.costTotal', { amount: total }), known.length < runs.length ? t('runs.costPartial') : ''].filter(Boolean).join(' · ');
}
function renderRuns(now) {
  const runs = runsOf(), today = dayKey(now);
  if (!runsDay) runsDay = today;
  const days = Array.from({ length: 7 }, (_, i) => dayKey(now - (6 - i) * DAY_MS));
  const dayLabel = key => new Intl.DateTimeFormat(page.lang, { month: '2-digit', day: '2-digit', weekday: 'short' }).format(new Date(`${key}T12:00`));
  $('runs-days').replaceChildren(...days.map(key => {
    const here = runs.filter(run => dayKey(run.start) === key), fails = here.filter(run => run.outcome === 'fail').length;
    const button = el('button', 'day');
    button.type = 'button';
    button.dataset.day = key;
    button.setAttribute('aria-pressed', String(key === runsDay));
    button.append(el('span', 'day-name', key === today ? `${dayLabel(key)} · ${t('runs.today')}` : dayLabel(key)),
      el('b', 'day-count', String(here.length)), el('span', fails ? 'day-fail bad' : 'day-fail', t('runs.failCount', { count: fails })));
    return button;
  }));
  const here = runs.filter(run => dayKey(run.start) === runsDay).sort((a, b) => a.start - b.start);
  const counts = { ok: 0, fail: 0, unknown: 0 };
  for (const run of here) counts[run.outcome]++;
  $('runs-title').textContent = t('runs.title', { date: dayLabel(runsDay), count: here.length });
  $('runs-summary').textContent = [t('runs.summary', counts), costSummary(here)].filter(Boolean).join(' · ');
  // 08:00–19:00; runs outside the axis are clamped to its edge.
  const base = new Date(`${runsDay}T08:00`).getTime(), span = 11 * 3600000;
  const axis = $('runs-axis');
  axis.replaceChildren(...Array.from({ length: 12 }, (_, i) => {
    const tick = el('span', 'tick', `${String(8 + i).padStart(2, '0')}:00`);
    tick.style.left = `${(i / 11) * 100}%`;
    return tick;
  }));
  const rows = [], bars = here.map(run => {
    const end = Number.isFinite(run.end) ? run.end : Math.min(now, run.start + 60000);
    const left = Math.min(100, Math.max(0, (run.start - base) / span * 100));
    const width = Math.max(0.6, Math.min(100 - left, (end - run.start) / span * 100));
    // Greedy rows; a label needs about 9% of the axis beyond its bar.
    let row = rows.findIndex(edge => edge <= left);
    if (row < 0) { rows.push(0); row = rows.length - 1; }
    rows[row] = left + width + 9;
    const bar = el('div', `run ${run.outcome}`);
    bar.style.left = `${left}%`;
    bar.style.width = `${width}%`;
    bar.style.top = `${row * 1.9}rem`;
    bar.append(el('span', 'run-bar'), el('span', 'run-label', [run.key, run.label].filter(Boolean).join(' · ')));
    bar.title = runTitle(run);
    return bar;
  });
  const track = $('runs-track');
  track.style.height = `${Math.max(1, rows.length) * 1.9 + 0.6}rem`;
  track.replaceChildren(...bars);
  $('runs-empty').hidden = here.length > 0;
  $('runs-empty').textContent = t('runs.empty');
}
$('runs-days').addEventListener('click', event => {
  const button = event.target.closest('[data-day]');
  if (!button) return;
  runsDay = button.dataset.day;
  renderRuns(Date.now());
});

// ---------- health ----------
function renderHealth() {
  const feed = record(page.feed);
  const alerts = feedAlerts(feed);
  $('health-alerts').hidden = !alerts.length;
  $('health-alert-list').replaceChildren(...alerts.map(alert => {
    const li = el('li', `alert-row ${alertLevel(alert)}`);
    li.append(el('span', 'dot'), el('span', '', alert.text));
    const since = timeOf(str(alert.since));
    if (Number.isFinite(since)) li.append(el('span', 'muted', dateTime(since)));
    return li;
  }));
  const sections = list(feed?.health).map(record).filter(Boolean);
  $('health-sections').replaceChildren(...sections.map(section => {
    const box = el('section', 'health-card');
    box.append(el('h3', '', str(section.title)));
    const dl = el('dl', 'health-rows');
    for (const row of list(section.rows).map(record).filter(Boolean)) {
      const dd = el('dd', `level-${['ok', 'warn', 'bad'].includes(row.level) ? row.level : 'none'}`);
      dd.append(el('span', 'dot'), el('span', '', str(row.value)));
      dl.append(el('dt', '', str(row.label)), dd);
    }
    box.append(dl);
    return box;
  }));
  const generated = timeOf(str(feed?.generatedAt));
  $('health-generated').textContent = Number.isFinite(generated) ? t('feed.generated', { time: dateTime(generated) }) : '';
  $('health-empty').hidden = sections.length > 0 || alerts.length > 0;
}

// A page with an unsent answer or a request in flight is never closed for a newer window.
page.addBusyCheck(() => sending.size > 0 || !!held || ask.busy() || [...drafts.values()].some(edited) || writtenNotes().length > 0);
const handOver = request => { handedOver = Date.now(); return request; };
// What goes along when the app's window loads a new server's page (app.js restoreCarry).
page.addCarrier('board', {
  // A held answer and unsent questions travel as drafts, the shape the shell knows holds words.
  take: () => ({
    drafts: [...[...drafts].filter(([, draft]) => edited(draft)),
      ...(held?.carry ? [[`held:${held.id}`, { reply: held.carry.body.text || held.carry.body.words || held.text, request: handOver(held.carry) }]] : []),
      ...writtenNotes().slice(1).map(([id, reply]) => [`note:${id}`, { reply }]),
      ...ask.take().map(([key, text]) => [`ask:${key}`, { reply: text }])],
    note: writtenNotes().map(([id, text]) => ({ id, text }))[0] || null,
    selected: selectedKey, view: chosenView
  }),
  put(carried) {
    if (!loaded) { loaded = true; render(); }
    const open = id => page.items.some(item => item.id === id && !item.done);
    for (const [id, draft] of carried.drafts || []) {
      const [, kind = '', to] = /^(?:(ask|note|held):)?(.*)$/.exec(id);
      if (!(kind === 'ask' ? page.items.some(item => conversationKey(item) === to) : open(to))) page.lostWords(draft.reply);
      else if (kind === 'ask') ask.put(to, draft.reply);
      else if (kind === 'note') notes.set(to, draft.reply);
      else if (kind === 'held') holdRequest(draft.request);
      else { drafts.set(to, draft); if (panelTarget?.id === to) $('panel-reply-text').value = draft.reply; }
    }
    // A view picked on the tray meanwhile wins over the one the old page showed.
    if (!globalThis.todoApp?.view?.() && ['board', 'list', 'runs', 'health'].includes(carried.view)) chosenView = carried.view;
    // Not select(): opening what was open moves no ticket window.
    if (carried.selected && cards.some(card => card.key === carried.selected)) selectedKey = carried.selected;
    render();
    if (carried.note && open(carried.note.id)) {
      notes.set(carried.note.id, carried.note.text);
      if (panelTarget?.id === carried.note.id) $('panel-note').value = carried.note.text;
    } else if (carried.note) page.lostWords(carried.note.text);
  }
});
page.subscribe(() => { loaded = true; render(); });
render();
// Event times turn into "N days" and the clock moves on without a snapshot.
setInterval(() => { if (loaded) render(); }, 60000);
