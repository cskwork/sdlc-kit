// Unified SDLC Workspace (Quiet Monolith · Bone Light default)
// Connects the approved Quiet Monolith UI to real sdlc-kit APIs (/events, /api/items, /api/feed,
// /api/artifact, /api/evidence, /api/item, /api/approve, /api/exec, /api/ask, /api/workspace)
// and the Tauri desktop bridge (window.todoApp). Strict CSP: zero inline styles or scripts.
import {
  MENU_IDS, PINNED_MENUS, MENU_LABEL, MENU_ICON,
  MODELS, MODEL_SHORT, PROVIDERS, EFFORTS,
  DEFAULT_PREFS, PREF_CHOICES, GOAL_ROOM_ID, ROOMS, DECOMPOSE_PRESETS,
  GOAL_TRACK, AUTO_STAGES, stageById, defaultState,
  createAutoGoalRecord, advanceGoalStep, requestPrototypeRevision, approvePrototypeAndLaunch, prototypePlan,
  decomposeGoal,
} from './defaults.js';
import { icon } from './icons.js';
import { parseDoc, viewerHtml, exportMarkdown, replyLine } from './plannotator.js';
import { renderMarkdown, addCopyButtons } from './markdown.js';
import { gateOf, statusOf, ticketOf, glanceOf, evidenceLinks, feedEntryOf, displayCommand, shellWord, visibleText } from '../status.mjs';

/* ───────────── Utilities ───────────── */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const h = value => String(value ?? '').replace(/[&<>"']/g, ch => ESC[ch]);
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const uid = (() => { let n = 0; return p => `${p}-${Date.now().toString(36)}-${++n}`; })();
const modelTag = (model, effort) => `${MODEL_SHORT[model] || model || 'Opus 5.5'} ${effort || 'medium'}`;
const isHttp = url => typeof url === 'string' && /^https?:\/\//i.test(url.trim());
const timeShort = (date = new Date()) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
const PHASE_LABEL = { intent: '의도', plan: '계획', build: '구현', evidence: '근거', deliver: '전달', done: '완료', general: '일반' };
const SUB_STATUS = { working: '작업 중', done: '완료', blocked: '막힘', queued: '대기', paused: '일시 중지' };
const SUB_TONE = { working: 'live', blocked: 'risk', paused: 'warn' };

function fmtTokens(n) {
  if (n == null || Number.isNaN(Number(n))) return '미수집';
  const v = Number(n);
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k';
  return String(v);
}
const fmtCost = v => (v == null || Number.isNaN(Number(v)) ? '비용 미수집' : '$' + Number(v).toFixed(2));
const parseRatio = text => { const [a, b] = String(text || '0/3').split('/').map(Number); return [a || 0, Math.max(1, b || 3)]; };

const COPY_OPTS = {
  t: k => ({ 'copy.label': '복사', 'copy.done': '복사됨', 'copy.failed': '복사 실패' }[k] || k),
  announce: msg => toast(msg),
};

/* ───────────── Auth Token & Standalone Window Params ───────────── */
const params = new URLSearchParams(location.search);
const WINDOW_KIND = ['task', 'bot', 'org', 'settings'].includes(params.get('window')) ? params.get('window') : '';
const WINDOW_ID = params.get('id') || '';
const hashParams = new URLSearchParams(location.hash.slice(1));
const AUTH_TOKEN = hashParams.get('t') || '';
const IN_APP = hashParams.get('app') === '1' || Boolean(window.todoApp);
// Preserve location.hash so Cmd+R reload and Tauri BRIDGE proof stay authenticated.

const CHANNEL = typeof BroadcastChannel === 'function' ? new BroadcastChannel('sdlc-workspace') : null;
const root = document.documentElement;

/* ───────────── State ───────────── */
const S = {
  tab: 'inbox',
  conn: 'connecting',
  canExec: false,
  items: [],
  feed: null,
  feedError: '',
  workspaceUpdatedAt: null,
  wsReadOnlyError: '',
  pendingExec: null, // frozen { id, version, path } while #run-dialog is open
  evidenceBlobs: new Map(), // "itemId::src" -> blob URL
  hermesProfiles: [],
  quotas: [],
  ws: defaultState(),
  appState: { memos: {}, size: 100, sizes: [80, 160], font: '', fonts: [], terminal: false, follows: false },
  artifacts: new Map(), // itemId -> { loading, error, data }
  asks: new Map(), // itemId -> { loaded, loading, streaming, engines, engine, messages, text, step, error, abort }
  advisorChats: new Map(), // threadKey -> { loaded, loading, engines, engineOverride, off, loadError, messages, session, summary, sending, abort, pendingUser, liveReplies, activeSpeaker, error, lastQuestion }
  inbox: { id: '', dev: false, tab: 'metrics', mode: 'reply', composerLine: null, composerKind: 'comment', goalFeedback: '' },
  board: { composer: false, newIds: new Set(), confirmDelete: null, phaseFilter: 'all', kanbanGroup: 'status' },
  layer: { kind: '', id: '', subId: '', confirmPause: null, editingTitle: false },
  chat: { room: GOAL_ROOM_ID, dm: null, advisorId: WINDOW_KIND === 'bot' && WINDOW_ID ? WINDOW_ID : 'ceo' },
  autoView: 'jobs',
  skills: { view: 'common', bot: 'all' },
  open: new Set(['log']),
  lastTypingAt: 0,
  unsent: false,
};

/* ───────────── Workspace Merge & Persistence ───────────── */
function mergeWorkspace(saved) {
  const base = defaultState();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return base;
  const prefs = { ...base.prefs, ...(saved.prefs && typeof saved.prefs === 'object' ? saved.prefs : {}) };
  for (const [k, allowed] of Object.entries(PREF_CHOICES)) {
    if (!allowed.includes(prefs[k])) prefs[k] = base.prefs[k];
  }
  const order = Array.isArray(prefs.menuOrder) && prefs.menuOrder.length === MENU_IDS.length && MENU_IDS.every(id => prefs.menuOrder.includes(id))
    ? prefs.menuOrder : [...MENU_IDS];
  const hidden = Array.isArray(prefs.menuHidden) ? prefs.menuHidden.filter(id => MENU_IDS.includes(id) && !PINNED_MENUS.includes(id)) : [];
  prefs.menuOrder = order;
  prefs.menuHidden = hidden;

  // Ensure #목표 room always exists first
  let rooms = Array.isArray(saved.rooms) && saved.rooms.length ? saved.rooms : base.rooms;
  if (!rooms.some(r => r.id === GOAL_ROOM_ID)) rooms = [base.rooms[0], ...rooms];
  else rooms = [rooms.find(r => r.id === GOAL_ROOM_ID), ...rooms.filter(r => r.id !== GOAL_ROOM_ID)];

  const cleanAdvisors = (Array.isArray(saved.advisors) && saved.advisors.length ? saved.advisors : base.advisors).map(a => ({
    ...a,
    commonSkillOverrides: a?.commonSkillOverrides && typeof a.commonSkillOverrides === 'object'
      ? Object.fromEntries(Object.entries(a.commonSkillOverrides).map(([k, v]) => [k, Boolean(v)]))
      : {},
    roleSkills: Array.isArray(a?.roleSkills) ? a.roleSkills.map(s => ({ ...s, enabled: Boolean(s?.enabled) })) : [],
  }));
  const cleanCommonSkills = (Array.isArray(saved.commonSkills) && saved.commonSkills.length ? saved.commonSkills : base.commonSkills)
    .map(s => ({ ...s, enabled: Boolean(s?.enabled), locked: Boolean(s?.locked) }));
  const cleanSchedules = (Array.isArray(saved.schedules) && saved.schedules.length ? saved.schedules : base.schedules)
    .map(j => ({ ...j, enabled: Boolean(j?.enabled) }));
  const cleanRooms = rooms.map(r => ({ ...r, unread: Math.max(0, Number(r?.unread) || 0) }));

  return {
    ...base,
    ...saved,
    version: 1,
    prefs,
    advisors: cleanAdvisors,
    commonSkills: cleanCommonSkills,
    rooms: cleanRooms,
    dmThreads: saved.dmThreads && typeof saved.dmThreads === 'object' ? saved.dmThreads : {},
    plansByItemId: saved.plansByItemId && typeof saved.plansByItemId === 'object' ? saved.plansByItemId : {},
    annotationsByItemId: saved.annotationsByItemId && typeof saved.annotationsByItemId === 'object' ? saved.annotationsByItemId : {},
    memosByItemId: saved.memosByItemId && typeof saved.memosByItemId === 'object' ? saved.memosByItemId : {},
    heldItemIds: Array.isArray(saved.heldItemIds) ? saved.heldItemIds : [],
    schedules: cleanSchedules,
    judgeMode: saved.judgeMode === 'off' ? 'off' : 'on',
    fullAutoMode: saved.fullAutoMode !== false,
    autoGoals: Array.isArray(saved.autoGoals) ? saved.autoGoals : [],
  };
}

function cacheDisplayPrefs() {
  const { theme, dock, form, density, detailMode, boardView } = S.ws.prefs;
  root.dataset.theme = theme;
  root.dataset.dock = dock;
  root.dataset.form = form;
  root.dataset.density = density;
  const schemes = { bone: 'light', obsidian: 'dark', system: 'light dark' };
  const meta = $('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', schemes[theme] || 'light');
  try {
    localStorage.setItem('sdlc-workspace-view', JSON.stringify({ theme, dock, form, density, detailMode, boardView }));
  } catch { /* storage unavailable */ }
}

let saveTimer = null;
let wsSavePending = 0;
let wsSaveChain = Promise.resolve();
let lastLocalWsAt = 0;
function persistWorkspace(immediate = false) {
  cacheDisplayPrefs();
  if (S.wsReadOnlyError) {
    toast(`기존 workspace.json을 보호하기 위해 저장을 보류했어요: ${S.wsReadOnlyError}`);
    return;
  }
  const enqueue = () => {
    const snapshot = structuredClone(S.ws);
    wsSavePending++;
    lastLocalWsAt = Date.now();
    wsSaveChain = wsSaveChain.then(async () => {
      try {
        await api('/api/workspace', { method: 'POST', body: { state: snapshot } });
        lastLocalWsAt = Date.now();
        CHANNEL?.postMessage({ type: 'workspace-updated', at: lastLocalWsAt });
      } catch (err) {
        toast(`워크스페이스 저장 실패: ${err.message}`);
      } finally {
        wsSavePending = Math.max(0, wsSavePending - 1);
      }
    });
  };
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (immediate) enqueue();
  else saveTimer = setTimeout(() => { saveTimer = null; enqueue(); }, 180);
}

/* ───────────── Streaming NDJSON Helper (/api/ask & /api/advisor-chat) ───────────── */
async function readNdjsonStream(response, onEvent) {
  if (!response.body?.getReader) {
    const raw = await response.text();
    let last = null;
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line);
        onEvent(ev);
        if (ev?.done || ev?.error) last = ev;
      } catch { /* ignore */ }
    }
    return last || { error: { code: 'closed', detail: '' } };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let rest = '', last = null;
  const take = line => {
    if (!line.trim() || last) return;
    let ev;
    try { ev = JSON.parse(line); } catch { return; }
    onEvent(ev);
    if (ev?.done || ev?.error) last = ev;
  };
  for (;;) {
    const { value, done } = await reader.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    lines.forEach(take);
    if (done) { take(rest); return last || { error: { code: 'closed', detail: '' } }; }
    if (last) { reader.cancel?.().catch?.(() => {}); return last; }
  }
}

function stepLabel(step) {
  if (!step) return '생각하는 중…';
  const name = step.name ? `${step.name} ` : '';
  switch (step.kind) {
    case 'context': return '티켓 맥락을 읽고 있어요…';
    case 'read': return `${name}읽는 중…`;
    case 'search': return `${name}검색 중…`;
    case 'list': return `${name}목록 확인 중…`;
    default: return '답변을 정리하고 있어요…';
  }
}

function chatErrorText(err) {
  const code = err?.code || '';
  const detail = err?.detail || err?.message || '';
  if (code === 'login') return `에이전트 CLI 로그인이 만료됐어요. 터미널에서 다시 로그인한 뒤 시도해 주세요.${detail ? ` (${detail})` : ''}`;
  if (code === 'limit') return `모델 사용 한도에 도달했어요. 다른 엔진으로 바꾸거나 잠시 뒤 다시 시도해 주세요.${detail ? ` (${detail})` : ''}`;
  if (code === 'timeout') return '응답 시간이 초과됐어요. 질문을 조금 더 좁혀서 다시 물어봐 주세요.';
  if (code === 'busy') return '이 대화방에서 다른 답변이 진행 중이에요. 잠시 뒤 다시 보내 주세요.';
  if (code === 'missing') return '설치된 Claude Code 또는 Codex CLI를 찾지 못했어요.';
  if (code === 'closed') return '요청이 중단됐어요.';
  return detail || '답변 생성 중 오류가 났어요.';
}

/* ───────────── HTTP API & Live SSE ───────────── */
async function api(url, { method = 'GET', body } = {}) {
  const headers = {};
  if (AUTH_TOKEN) headers['X-Todo-Token'] = AUTH_TOKEN;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadWorkspace(silent = false) {
  try {
    const data = await api('/api/workspace');
    S.hermesProfiles = Array.isArray(data.hermesProfiles) ? data.hermesProfiles : [];
    S.quotas = Array.isArray(data.quotas) ? data.quotas : [];
    if (data.capabilities) S.canExec = Boolean(data.capabilities.canExec);
    if (data.error && !data.state) {
      S.wsReadOnlyError = String(data.error);
      toast(`워크스페이스 읽기 오류로 자동 덮어쓰기를 중지했어요: ${S.wsReadOnlyError}`);
      renderAll();
      return;
    }
    S.wsReadOnlyError = '';
    S.ws = mergeWorkspace(data.state);
    cacheDisplayPrefs();
    renderAll();
  } catch (err) {
    if (!silent) toast(`워크스페이스 불러오기 실패: ${err.message}`);
  }
}

function applyPayload(data) {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data.items)) S.items = data.items;
  if ('feed' in data) S.feed = data.feed;
  if ('feedError' in data) S.feedError = data.feedError || '';
  if (typeof data.canExec === 'boolean') S.canExec = data.canExec;
  const prevWsAt = S.workspaceUpdatedAt;
  if (data.workspaceUpdatedAt != null) S.workspaceUpdatedAt = data.workspaceUpdatedAt;
  if (prevWsAt !== null && S.workspaceUpdatedAt !== prevWsAt && wsSavePending === 0 && !saveTimer && Date.now() - lastLocalWsAt > 1200) {
    void loadWorkspace(true);
  }
  // Keep selected decision valid
  const pending = decisionItems();
  if (!S.inbox.id || !pending.some(d => d.id === S.inbox.id)) {
    S.inbox.id = pending[0]?.id || heldDecisionItems()[0]?.id || '';
  }
  renderAll();
  if (S.inbox.id) ensureArtifact(S.inbox.id);
}

let eventSource = null;
function connectEvents() {
  if (eventSource) { try { eventSource.close(); } catch {} }
  const url = `/events?t=${encodeURIComponent(AUTH_TOKEN)}`;
  eventSource = new EventSource(url);
  eventSource.addEventListener('open', () => { S.conn = 'live'; renderConn(); });
  eventSource.addEventListener('message', e => {
    S.conn = 'live';
    renderConn();
    try { applyPayload(JSON.parse(e.data)); } catch { /* ignore malformed frame */ }
  });
  eventSource.addEventListener('error', () => {
    S.conn = 'offline';
    renderConn();
  });
}

function renderConn() {
  const el = $('#conn');
  if (!el) return;
  if (S.conn === 'offline') {
    el.hidden = false;
    el.textContent = '서버 연결이 끊겼어요. 자동으로 다시 연결하고 있어요.';
  } else {
    el.hidden = true;
    el.textContent = '';
  }
}

/* ───────────── Ticket Popup & Follow (matching sdlc-kit board.js) ───────────── */
let ticketWindow = null;
let ticketUrl = '';
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isExternalTicket(url) {
  if (!isHttp(url)) return false;
  try {
    const host = new URL(url).hostname.replace(/\.$/, '').toLowerCase();
    return Boolean(host) && !loopbackHosts.has(host);
  } catch { return false; }
}

function openTicket(url) {
  if (!isHttp(url)) return;
  if (window.todoApp?.ticket) {
    if (!isExternalTicket(url)) { toast('외부 티켓 주소만 팝업으로 열 수 있어요.'); return; }
    ticketUrl = url;
    window.todoApp.ticket(url, false).catch(err => toast(`티켓 열기 실패: ${err?.message || err}`));
    return;
  }
  if (ticketWindow && !ticketWindow.closed) {
    if (url !== ticketUrl) { ticketWindow.location.href = url; ticketUrl = url; }
    ticketWindow.focus();
    return;
  }
  const width = Math.round(Math.max(480, Math.min(screen.availWidth * 0.45, screen.availWidth - 480)));
  const height = screen.availHeight || 900;
  const left = screen.availLeft || 0;
  const top = screen.availTop || 0;
  const opened = window.open(url, 'sdlc-ticket', `popup=yes,width=${width},height=${height},left=${left},top=${top}`);
  if (!opened) { toast('브라우저에서 팝업이 차단됐어요. 이 주소의 팝업을 허용해 주세요.'); return; }
  ticketWindow = opened;
  ticketUrl = url;
  opened.focus();
}

function followTicket(url) {
  if (!isHttp(url) || url === ticketUrl) return;
  if (window.todoApp?.ticket) {
    if (ticketUrl && isExternalTicket(url)) {
      ticketUrl = url;
      window.todoApp.ticket(url, true).catch(() => {});
    }
    return;
  }
  if (!ticketWindow || ticketWindow.closed) return;
  ticketWindow.location.href = url;
  ticketUrl = url;
}

function ticketInfoOf(item) {
  if (!item) return null;
  if (item.link?.url && isHttp(item.link.url)) {
    const label = ticketOf(item) || item.link.label || item.link.url.split('/').pop() || '티켓';
    return { label, url: item.link.url };
  }
  const scanText = [item.title, ...(item.notes || []), ...(item.events || []).map(e => e.what)].join(' ');
  const m = scanText.match(/https?:\/\/[^\s)>"']+\/browse\/([A-Z][A-Z0-9]+-\d+)/);
  if (m) return { label: m[1], url: m[0] };
  return null;
}

function ticketUrlByKey(key) {
  if (!key) return null;
  const match = S.items.find(it => ticketOf(it) === key || it.link?.label === key);
  return match ? ticketInfoOf(match) : null;
}

function ticketAnchorHtml(info, extraClass = '') {
  if (!info?.url) return '';
  return `<a class="ticket-link mono${extraClass ? ' ' + extraClass : ''}" href="${h(info.url)}" target="sdlc-ticket" rel="noopener" data-action="open-ticket" data-url="${h(info.url)}" title="티켓 팝업 열기 (T)">${h(info.label)} ↗</a>`;
}

/* ───────────── Detail Open Mode: Sidebar / Popup / New Window ───────────── */
let detailPopupWin = null;

function openDetailLayer(kind, id = '') {
  const mode = S.ws.prefs.detailMode || 'sidebar';
  if (mode === 'window' && !WINDOW_KIND) {
    if (window.todoApp?.openWindow) {
      window.todoApp.openWindow(kind, id).catch(err => {
        toast(`새 창 열기 실패: ${err?.message || err}`);
        openLayerDialog('sheet', kind, id);
      });
      return;
    }
    const qs = new URLSearchParams({ window: kind });
    if (id) qs.set('id', id);
    const targetUrl = `${location.origin}/?${qs.toString()}#t=${encodeURIComponent(AUTH_TOKEN)}`;
    const width = 760, height = Math.min(880, screen.availHeight || 880);
    const left = Math.max(0, Math.round((screen.availWidth - width) / 2));
    const top = Math.max(0, Math.round(((screen.availHeight || 900) - height) / 2));
    const win = window.open(targetUrl, 'sdlc-detail', `popup=yes,width=${width},height=${height},left=${left},top=${top}`);
    if (win) {
      detailPopupWin = win;
      win.focus();
      return;
    }
    toast('팝업이 차단돼 화면 안 팝업으로 열었어요.');
    openLayerDialog('sheet', kind, id);
    return;
  }
  openLayerDialog(mode === 'popup' ? 'sheet' : 'drawer', kind, id);
}

function openLayerDialog(surface, kind, id = '') {
  const other = surface === 'sheet' ? $('#layer-drawer') : $('#layer-sheet');
  if (other?.open) closeLayer(other);
  S.layer.kind = kind;
  S.layer.id = id;
  S.layer.editingTitle = false;
  S.layer.confirmPause = null;
  if (kind === 'task') {
    const plan = S.ws.plansByItemId[id];
    S.layer.subId = plan?.subtasks?.find(s => s.status === 'working')?.id || plan?.subtasks?.[0]?.id || '';
    const it = itemById(id);
    const ti = ticketInfoOf(it);
    if (ti) followTicket(ti.url);
    if (it) ensureArtifact(it.id);
  }
  if (kind === 'bot' && id) S.chat.advisorId = id;
  const dlg = surface === 'sheet' ? $('#layer-sheet') : $('#layer-drawer');
  renderActiveLayer(dlg);
  openLayer(dlg);
  dlg.querySelector('.drawer-close')?.focus();
}

function activeDetailDialog() {
  if ($('#layer-drawer')?.open) return $('#layer-drawer');
  if ($('#layer-sheet')?.open) return $('#layer-sheet');
  return null;
}

/* ───────────── Dialog Animation Helpers ───────────── */
let displayTransition;
function canTransitionDisplay() {
  if (displayTransition !== undefined) return displayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete')) return (displayTransition = false);
  const probe = document.createElement('div');
  probe.className = 'vh';
  document.body.append(probe);
  displayTransition = true;
  probe.remove();
  return displayTransition;
}
async function closeLayer(dlg) {
  if (!dlg?.open) return;
  if (dlg.id === 'run-dialog') S.pendingExec = null;
  if (!reducedMotion() && !(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay())) {
    dlg.setAttribute('data-closing', '');
    const anims = dlg.getAnimations({ subtree: true });
    if (anims.length) await Promise.race([Promise.allSettled(anims.map(a => a.finished)), new Promise(r => setTimeout(r, 300))]);
    if (!dlg.hasAttribute('data-closing')) return;
    dlg.removeAttribute('data-closing');
  }
  dlg.close();
}
function openLayer(dlg) {
  dlg.removeAttribute('data-closing');
  if (!dlg.open) dlg.showModal();
}

/* ───────────── Preserve Focus & Inputs across Re-render ───────────── */
function preserve(container, paint) {
  if (!container) return;
  const active = document.activeElement;
  let key = null;
  if (active && container.contains(active)) {
    key = active.id ? { elId: active.id } : active.dataset?.action ? { action: active.dataset.action, id: active.dataset.id ?? '', opt: active.dataset.opt ?? '' } : null;
  }
  const values = $$('input[id], textarea[id]', container).map(el => ({ id: el.id, value: el.value, start: el.selectionStart, end: el.selectionEnd }));
  paint();
  for (const v of values) {
    const el = document.getElementById(v.id);
    if (el && container.contains(el) && el.type !== 'checkbox' && !el.dataset.fresh && v.value) el.value = v.value;
  }
  if (!key) return;
  const el = key.elId ? document.getElementById(key.elId)
    : $$(`[data-action="${CSS.escape(key.action)}"]`, container).find(n => (n.dataset.id ?? '') === key.id && (n.dataset.opt ?? '') === key.opt);
  if (!el) return;
  el.focus({ preventScroll: true });
  const saved = values.find(v => v.id === el.id);
  if (saved?.start != null && typeof el.setSelectionRange === 'function') { try { el.setSelectionRange(saved.start, saved.end); } catch { /* ignore */ } }
}

function toast(message, action) {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast';
  const span = document.createElement('span');
  span.textContent = message;
  el.append(span);
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-quiet';
    btn.textContent = action.label || '되돌리기';
    btn.addEventListener('click', () => { action.run(); el.remove(); });
    el.append(btn);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-btn';
  close.setAttribute('aria-label', '알림 닫기');
  close.innerHTML = icon('x', 18);
  close.addEventListener('click', () => el.remove());
  el.append(close);
  host.append(el);
  while (host.children.length > 2) host.firstElementChild.remove();
  setTimeout(() => el.remove(), action ? 8000 : 4500);
}

/* ───────────── Data Lookups & Real Item Helpers ───────────── */
const itemById = id => S.items.find(i => i.id === id) || null;
const advisorById = id => S.ws.advisors.find(a => a.id === id) || null;
const roomById = id => S.ws.rooms.find(r => r.id === id) || null;
const goalById = id => S.ws.autoGoals.find(g => g.id === id) || null;
const goalForItem = itemId => S.ws.autoGoals.find(g => g.itemId === itemId) || null;
const handleOf = id => advisorById(id)?.handle || '@' + id;
const turnOf = item => item?.turn || statusOf(item);
const isHeld = id => S.ws.heldItemIds.includes(id);

function needsHuman(item) {
  if (!item || item.done) return false;
  const t = turnOf(item);
  if (t.actor === 'you' || t.actor === 'blocked') return true;
  const g = goalForItem(item.id);
  return Boolean(g && g.stage === 'prototype_gate');
}
function decisionItems() {
  return S.items.filter(it => needsHuman(it) && !isHeld(it.id));
}
function heldDecisionItems() {
  return S.items.filter(it => needsHuman(it) && isHeld(it.id));
}
function workingCount() {
  const realWorking = S.items.filter(it => !it.done && turnOf(it).actor === 'agent').length;
  const activeGoals = S.ws.autoGoals.filter(g => g.status === 'running').length;
  return Math.max(realWorking, activeGoals);
}
function feedRunsFor(item) {
  const key = ticketOf(item) || item?.link?.label;
  if (!key || !Array.isArray(S.feed?.runs)) return [];
  return S.feed.runs.filter(r => r.key === key).slice(0, 12);
}

function splitDevSection(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  const idx = lines.findIndex(line => /^##\s+(?:Developer details|개발자\s*상세)\s*$/i.test(line.trim()));
  if (idx < 0) return { plain: String(markdown || ''), dev: '', hasDev: false };
  return { plain: lines.slice(0, idx).join('\n').trim(), dev: lines.slice(idx + 1).join('\n').trim(), hasDev: true };
}

function ensureArtifact(itemId) {
  const item = itemById(itemId);
  if (!item) return;
  const goal = goalForItem(itemId);
  if (goal && goal.stage === 'prototype_gate' && !item.brief && !item.sdlc) {
    S.artifacts.set(itemId, { loading: false, error: '', data: { gate: 'prototype', file: `prototype-v${goal.revision}.md`, markdown: prototypePlan(goal), sha: '' } });
    return;
  }
  if (!item.brief && !item.sdlc) return;
  const cur = S.artifacts.get(itemId);
  if (cur && (cur.loading || cur.version === item.version)) return;
  S.artifacts.set(itemId, { loading: true, error: '', data: cur?.data || null, version: item.version });
  api(`/api/artifact?id=${encodeURIComponent(itemId)}`)
    .then(data => {
      S.artifacts.set(itemId, { loading: false, error: '', data, version: item.version });
      if (S.tab === 'inbox' && S.inbox.id === itemId) renderInbox();
      if (S.layer.kind === 'task' && S.layer.id === itemId) renderOpenDetail();
    })
    .catch(err => {
      S.artifacts.set(itemId, { loading: false, error: err.message, data: null, version: item.version });
      if (S.tab === 'inbox' && S.inbox.id === itemId) renderInbox();
    });
}

function deriveRecommendation(item, artData) {
  const goal = goalForItem(item.id);
  if (goal && goal.stage === 'prototype_gate') {
    return {
      confidence: 88,
      label: `프로토타입 v${goal.revision} 승인 · 풀 자동 출시 시작`,
      rationale: '1차 전략·조사와 2차 프로토타입 1차 점검이 끝났어요. 승인하시면 완전 구현·검증·출시·마케팅까지 자동으로 이어가요.',
      counter: '화면 동선이나 범위를 더 다듬어야 한다면 아래에서 보완 요청을 남기고 v' + (goal.revision + 1) + '로 다시 받을 수 있어요.',
      leastSure: '운영자께서 기대하신 세부 인터랙션과 프로토타입 동작이 일치하는지 최종 확인이 필요해요.',
      source: '#목표 풀 자동 게이트',
    };
  }
  const glance = artData?.markdown ? glanceOf(artData.markdown) : null;
  const fields = glance?.fields || {};
  const gate = gateOf(item);
  const pickIdx = Number.isInteger(item.pick) && item.pick >= 1 && item.pick <= (item.choices?.length || 0) ? item.pick - 1 : -1;
  if (item.choices?.length && pickIdx >= 0) {
    return {
      confidence: 90,
      label: item.choices[pickIdx],
      rationale: fields.why || fields['what changes'] || '에이전트가 실측 근거와 대안을 비교해 권장한 선택지예요.',
      counter: '다른 선택지를 고르거나 아래 플랜 줄에 직접 의견을 달아 범위를 조정할 수 있어요.',
      leastSure: fields['least sure'] || '운영자 판단 기준에 추가 제약이 있는지 아직 확인되지 않았어요.',
      source: '에이전트 권장 선택지 (pick)',
    };
  }
  if (fields['ai pick']) {
    return {
      confidence: 86,
      label: fields['ai pick'],
      rationale: fields.why || fields['what changes'] || '문서 요약(At a glance)에 기록된 권장안이에요.',
      counter: '대안과 비교한 뒤 필요하면 줄 의견으로 수정을 요청할 수 있어요.',
      leastSure: fields['least sure'] || '문서 밖 환경 변수는 별도 확인이 필요해요.',
      source: '문서 요약 (At a glance)',
    };
  }
  if (item.suggest) {
    return {
      confidence: 82,
      label: item.suggest,
      rationale: '에이전트가 현재 진행 맥락에서 제안한 다음 조치예요.',
      counter: '다른 방향을 원하시면 직접 답변하거나 줄 의견을 남겨 수정할 수 있어요.',
      leastSure: '세부 실행 결과는 적용 뒤 검증에서 다시 확인해요.',
      source: '에이전트 제안 (suggest)',
    };
  }
  if (gate) {
    return {
      confidence: 84,
      label: `${gate === 'plan' ? '계획(PLAN)' : '의도(intent)'} 문서 검토 후 승인`,
      rationale: '승인 게이트가 열려 있어요. 문서 줄을 눌러 수정 사항이 없으면 바로 승인해 다음 단계를 시작할 수 있어요.',
      counter: '범위나 성공 기준을 고쳐야 한다면 승인 대신 줄 의견으로 수정 요청을 보내세요.',
      leastSure: '승인 기준과 현재 문서 버전(SHA)의 일치 여부를 확인해 주세요.',
      source: `SDLC ${gate} 게이트`,
    };
  }
  if (item.status === 'blocked') {
    return {
      confidence: 78,
      label: item.error ? '설정·경로 오류 확인 후 재시도' : '에이전트에게 수정 지시 보내기',
      rationale: item.error || item.sdlc?.action || '작업이 막혀 있어 원인을 확인한 뒤 다시 실행해야 해요.',
      counter: '바로 재시도하기 전에 로그에서 실패 원인이 환경 문제인지 확인하세요.',
      leastSure: '외부 환경·권한 오류가 이미 해소됐는지는 재실행 전까지 알 수 없어요.',
      source: '막힘 상태 분석',
    };
  }
  return {
    confidence: 75,
    label: '현재 질문에 짧게 답해 다음 단계로 넘기기',
    rationale: item.waiting || '에이전트가 운영자의 방향 확인을 기다리고 있어요.',
    counter: '근거가 부족하면 AI 질문 탭에서 먼저 확인한 뒤 결정할 수 있어요.',
    leastSure: '추가 요구사항이나 우선순위 변경 여부가 아직 확정되지 않았어요.',
    source: '대기 항목 기본 권장',
  };
}

/* ───────────── Navigation ───────────── */
const BRAND = `<svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true" focusable="false"><rect x="9" y="3" width="10" height="22" rx="2.5" fill="currentColor"/><rect x="4" y="24" width="20" height="1.5" rx=".75" fill="currentColor" opacity=".45"/></svg>`;

function orderedMenu() {
  return S.ws.prefs.menuOrder.filter(id => !S.ws.prefs.menuHidden.includes(id));
}

function renderNav() {
  const nav = $('#nav');
  if (!nav || WINDOW_KIND) return;
  const pendingCount = decisionItems().length;
  const activeGoals = S.ws.autoGoals.filter(g => g.status === 'running' || g.stage === 'prototype_gate').length;
  preserve(nav, () => {
    nav.innerHTML = `
      <span class="brand">${BRAND}<span class="brand-name">SDLC</span></span>
      <div class="nav-items">
        ${orderedMenu().map(id => {
          const badge = id === 'inbox' && pendingCount ? `<span class="nav-count" aria-label="대기 ${pendingCount}건">${pendingCount}</span>`
            : id === 'advisors' && activeGoals ? `<span class="nav-count" aria-label="활성 목표 ${activeGoals}건">${activeGoals}</span>` : '';
          return `<button type="button" class="nav-btn" data-testid="tab-${id}" data-action="tab" data-id="${id}"
            aria-controls="panel-${id}" ${S.tab === id ? 'aria-current="page"' : ''} title="${h(MENU_LABEL[id])}">
            <span class="nav-icon">${icon(MENU_ICON[id], 20)}</span>
            <span class="nav-label">${h(MENU_LABEL[id])}</span>${badge}
          </button>`;
        }).join('')}
      </div>
      <button type="button" class="nav-btn nav-settings" data-testid="settings-btn" data-action="open-settings" aria-haspopup="dialog" title="화면 설정">
        <span class="nav-icon">${icon('settings', 20)}</span><span class="nav-label">설정</span>
      </button>`;
  });
}

function setTab(id) {
  if (!MENU_IDS.includes(id)) return;
  const changed = S.tab !== id;
  S.tab = id;
  for (const panel of $$('.panel')) panel.hidden = panel.dataset.view !== id;
  renderCurrentPanel();
  renderNav();
  if (changed) {
    const main = $('#main');
    if (main) main.scrollTop = 0;
  }
}

function viewHead(id, title, sub, actions = '') {
  return `<header class="view-head"><div class="view-title"><h1 id="h-${id}">${h(title)}</h1>${sub ? `<p class="view-sub">${h(sub)}</p>` : ''}</div>${actions ? `<div class="view-actions">${actions}</div>` : ''}</header>`;
}

/* ───────────── Tab 1: 결정 (Plannotator Decision Inbox) ───────────── */
const EV_TABS = [['metrics', '실측 지표'], ['diff', '플랜·문서 Diff · 줄 의견'], ['logs', '검증 로그'], ['checks', '체크리스트']];

function renderInbox() {
  const panel = $('#panel-inbox');
  if (!panel) return;
  const pending = decisionItems();
  const held = heldDecisionItems();
  const all = [...pending, ...held];
  if (!all.length) {
    preserve(panel, () => {
      panel.innerHTML = `
        ${viewHead('inbox', '결정', '지금 기다리는 결정이 없어요')}
        <div class="empty-hero">
          <h2>모든 결정을 마쳤어요</h2>
          <p>기다리는 승인이나 질문이 생기면 이곳 맨 위에 AI 권장안과 실측 근거가 함께 올라와요.</p>
          <div class="actions">
            <button type="button" class="btn btn-primary" data-action="tab" data-id="board">할 일 보드 보기</button>
            <button type="button" class="btn" data-action="tab" data-id="advisors">#목표에서 새 목표 등록</button>
          </div>
        </div>`;
    });
    return;
  }
  const current = all.find(it => it.id === S.inbox.id) || pending[0] || held[0];
  if (current) S.inbox.id = current.id;
  ensureArtifact(current.id);

  if (!$('#decision', panel)) {
    panel.innerHTML = `<div id="inbox-head"></div>
      <div class="inbox">
        <nav class="dlist" id="dlist" aria-label="결정 목록"></nav>
        <article class="reading" id="decision" aria-labelledby="decision-q"></article>
      </div>`;
  }
  $('#inbox-head').innerHTML = viewHead('inbox', '결정', pending.length ? `${pending.length}건이 기다려요${held.length ? ` · 보류 ${held.length}건` : ''}` : `보류 중 ${held.length}건`);
  renderDecisionList(pending, held);
  renderDecisionDetail(current);
}

function renderDecisionList(pending, held) {
  const host = $('#dlist');
  if (!host) return;
  const rowHtml = (it, heldFlag) => {
    const cur = S.inbox.id === it.id;
    const ti = ticketInfoOf(it);
    const goal = goalForItem(it.id);
    const gate = gateOf(it);
    const badge = goal?.stage === 'prototype_gate' ? `프로토타입 v${goal.revision} 승인`
      : gate ? `${gate === 'plan' ? '계획' : '의도'} 승인`
      : it.status === 'blocked' ? '막힘 확인' : '답변 대기';
    return `<li><button type="button" class="dl-item${cur ? ' is-selected' : ''}${heldFlag ? ' is-done' : ''}" data-action="select-decision" data-id="${h(it.id)}" ${cur ? 'aria-current="true"' : ''}>
      ${ti ? `<span class="dl-key">${h(ti.label)}</span>` : ''}
      <span class="dl-title">${h(it.title)}</span>
      <span class="dl-meta">${h(badge)}</span>
    </button></li>`;
  };
  preserve(host, () => {
    host.innerHTML = `
      <ul class="dl">${pending.map(it => rowHtml(it, false)).join('')}</ul>
      ${held.length ? `<details class="fold held" data-keep="held-list" ${S.open.has('held-list') ? 'open' : ''}>
        <summary><span>보류 중</span><span class="count">${held.length}</span>${icon('down', 18, 'chev')}</summary>
        <ul class="dl">${held.map(it => rowHtml(it, true)).join('')}</ul>
      </details>` : ''}`;
  });
}

function renderDecisionDetail(item) {
  const host = $('#decision');
  if (!host || !item) return;
  const ti = ticketInfoOf(item);
  const goal = goalForItem(item.id);
  const gate = gateOf(item);
  const artEntry = S.artifacts.get(item.id);
  const art = artEntry?.data || null;
  const split = art?.markdown ? splitDevSection(art.markdown) : { plain: '', dev: '', hasDev: false };
  const rec = deriveRecommendation(item, art);
  const anns = S.ws.annotationsByItemId[item.id] || [];
  const docLines = art?.markdown ? parseDoc(art.markdown) : [];
  const feedEntry = feedEntryOf(S.feed, [item]);
  const questionText = goal?.stage === 'prototype_gate'
    ? `프로토타입 v${goal.revision}을 승인하고 완전 구현·출시·마케팅을 풀 자동으로 시작할까요?`
    : item.waiting || (gate ? `${gate === 'plan' ? '계획(PLAN.md)' : '의도(intent.md)'} 승인을 진행할까요?` : item.error || item.sdlc?.action || item.title);
  const plainSummary = item.suggest || glanceOf(art?.markdown || '')?.fields?.['what changes'] || item.sdlc?.action || item.notes?.[0] || '아래 근거와 문서 줄을 확인한 뒤 결정해 주세요.';
  const heldFlag = isHeld(item.id);

  preserve(host, () => {
    host.innerHTML = `
      <div class="meta-line">
        ${ti ? ticketAnchorHtml(ti, 'ticket-inline') : `<span class="mono">${h(item.id)}</span>`}
        ${item.project ? `<span class="sep">${h(item.project.split(/[\\/]/).pop())}</span>` : ''}
        ${item.sdlc?.phase ? `<span class="sep">${h(PHASE_LABEL[item.sdlc.phase] || item.sdlc.phase)} 단계</span>` : ''}
        ${feedEntry?.chip ? `<span class="sep">${h(feedEntry.chip)}</span>` : ''}
        <button type="button" class="btn btn-quiet btn-inline" data-action="open-task" data-id="${h(item.id)}">업무 상세 열기</button>
      </div>
      <h2 class="question" id="decision-q" tabindex="-1">${h(questionText)}</h2>
      <p class="lede">${h(plainSummary)}</p>
      ${split.hasDev || item.sdlc || item.error ? `
        <button type="button" class="btn btn-quiet btn-inline" data-action="dev-toggle" aria-expanded="${S.inbox.dev}" aria-controls="dev-doc">개발 상세 ${icon(S.inbox.dev ? 'up' : 'down', 16)}</button>
        <div class="dev-doc doc" id="dev-doc" ${S.inbox.dev ? '' : 'hidden'}>
          ${split.hasDev ? renderMarkdown(split.dev) : `<p class="mono">${h(item.error || item.sdlc?.action || '세부 개발 기록 없음')}</p>`}
        </div>` : ''}

      <section class="pick" aria-labelledby="pick-label">
        <p class="pick-kicker">AI 권장 · 확신 <span class="confidence">${rec.confidence}%</span></p>
        <h3 class="pick-label" id="pick-label">${h(rec.label)}</h3>
        <p class="pick-why">${h(rec.rationale)}</p>
        <p class="pick-source">근거 출처 · ${h(rec.source)}</p>
        <details class="fold" data-keep="why" ${S.open.has('why') ? 'open' : ''}>
          <summary><span>반론·불확실성 더 보기</span>${icon('down', 18, 'chev')}</summary>
          <dl class="why">
            <div><dt>반론 검증</dt><dd>${h(rec.counter)}</dd></div>
            <div><dt>가장 불확실한 지점</dt><dd>${h(rec.leastSure)}</dd></div>
          </dl>
        </details>
      </section>

      ${item.exec ? renderExecBox(item) : ''}
      ${item.run ? `<div class="cmd"><p class="meta">터미널 실행 명령</p><code>${h(item.run)}</code>
        ${S.appState.terminal ? `<button type="button" class="btn" data-action="open-terminal" data-id="${h(item.id)}" data-cmd="${h(item.run)}">${icon('terminal', 18)}<span>터미널에 입력</span></button>` : ''}</div>` : ''}

      <div class="actions" role="group" aria-label="결정 내리기">
        ${goal?.stage === 'prototype_gate' ? `
          <button type="button" class="btn btn-primary btn-lg" data-action="goal-approve" data-id="${h(goal.id)}">${icon('check', 18)}<span>프로토타입 승인 · 풀 자동 출시 시작</span></button>
          <button type="button" class="btn" data-action="goal-revise-inbox" data-id="${h(goal.id)}">프로토타입 보완 요청</button>
        ` : gate && art?.sha ? `
          <button type="button" class="btn btn-primary btn-lg" data-action="approve-gate" data-id="${h(item.id)}" data-gate="${h(gate)}" data-sha="${h(art.sha)}">${icon('check', 18)}<span>${gate === 'plan' ? '계획' : '의도'} 승인</span></button>
        ` : item.choices?.length ? item.choices.map((c, idx) => {
          const picked = (Number.isInteger(item.pick) && item.pick >= 1 ? item.pick - 1 : 0) === idx;
          return `<button type="button" class="btn${picked ? ' btn-primary btn-lg' : ''}" data-action="pick-choice" data-id="${h(item.id)}" data-opt="${h(c)}">${picked ? icon('check', 18) : ''}<span>${h(c)}</span></button>`;
        }).join('')
        : item.status === 'blocked' && !item.error ? `
          <button type="button" class="btn btn-primary btn-lg" data-action="fix-item" data-id="${h(item.id)}">${icon('play', 18)}<span>수정 지시 보내기</span></button>
        ` : item.suggest ? `
          <button type="button" class="btn btn-primary btn-lg" data-action="pick-choice" data-id="${h(item.id)}" data-opt="${h(item.suggest)}">${icon('check', 18)}<span>권장안으로 결정</span></button>
        ` : ''}
        ${anns.length ? `<button type="button" class="btn" data-action="send-annotations" data-id="${h(item.id)}">줄 의견 ${anns.length}개로 수정 요청</button>` : ''}
        ${heldFlag
          ? `<button type="button" class="btn btn-quiet" data-action="unhold-item" data-id="${h(item.id)}">보류 해제</button>`
          : `<button type="button" class="btn btn-quiet" data-action="hold-item" data-id="${h(item.id)}">보류</button>`}
      </div>

      ${gate && art?.sha ? `<div class="note-row"><label class="vh" for="approve-note">승인 메모 (선택)</label><input id="approve-note" autocomplete="off" placeholder="승인 메모 (선택 사항)"></div>` : ''}

      <div class="composer-box">
        <div class="tabs" role="tablist" aria-label="입력 모드">
          <button type="button" role="tab" class="tab" data-action="inbox-mode" data-id="reply" aria-selected="${S.inbox.mode === 'reply'}">직접 답변</button>
          <button type="button" role="tab" class="tab" data-action="inbox-mode" data-id="ask" aria-selected="${S.inbox.mode === 'ask'}">AI에게 먼저 물어보기</button>
        </div>
        ${S.inbox.mode === 'reply' ? `
          <form class="field-row" data-form="inbox-reply" data-id="${h(item.id)}" novalidate>
            <label class="vh" for="inbox-reply-input">답변 입력</label>
            <input id="inbox-reply-input" autocomplete="off" data-enter="inbox-reply" placeholder="답변을 한 줄로 적어 주세요 (승인이 아니라 의견 전달이에요)">
            <button type="submit" class="btn">${icon('send', 18)}<span>보내기</span></button>
          </form>` : renderAskBox(item)}
      </div>

      <div class="tabs" role="tablist" aria-label="근거 보기">
        ${EV_TABS.map(([id, label]) => `<button type="button" role="tab" class="tab" id="evtab-${id}" data-action="ev-tab" data-id="${id}" aria-selected="${S.inbox.tab === id}" aria-controls="ev-panel" tabindex="${S.inbox.tab === id ? 0 : -1}">${h(label)}${id === 'diff' && anns.length ? ` <span class="count">${anns.length}</span>` : ''}</button>`).join('')}
      </div>
      <div class="ev-panel" id="ev-panel" role="tabpanel" aria-labelledby="evtab-${S.inbox.tab}">${renderEvidencePanel(item, art, docLines, anns)}</div>`;
  });
  addCopyButtons(host, COPY_OPTS);
  hydrateEvidenceImages(host);
  if (S.inbox.composerLine != null) $('#pl-text')?.focus({ preventScroll: true });
}

function hydrateEvidenceImages(host) {
  for (const img of $$('img[data-ev-id][data-ev-src]', host)) {
    const id = img.dataset.evId, src = img.dataset.evSrc;
    const key = `${id}::${src}`;
    const cached = S.evidenceBlobs.get(key);
    if (cached) { img.src = cached; continue; }
    const headers = AUTH_TOKEN ? { 'X-Todo-Token': AUTH_TOKEN } : {};
    fetch(`/api/evidence?id=${encodeURIComponent(id)}&src=${encodeURIComponent(src)}`, { headers })
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.blob(); })
      .then(blob => {
        const url = URL.createObjectURL(blob);
        S.evidenceBlobs.set(key, url);
        if (img.isConnected) img.src = url;
      })
      .catch(() => { img.alt = `${img.alt || '증거 이미지'} (불러오기 실패)`; });
  }
}

function renderExecBox(item) {
  const argv = Array.isArray(item.exec?.argv) ? item.exec.argv : [];
  const cmd = displayCommand(argv);
  const cwd = shellWord(item.exec?.cwd || '');
  const why = visibleText(item.exec?.why || '지정된 명령 실행');
  const resolved = item.execPath ? visibleText(item.execPath).text : '';
  const canRun = Boolean(S.canExec && resolved && !item.execUnsupported);
  return `<div class="cmd">
    <p class="meta">운영자 실행 요청 · ${h(why.text)}</p>
    <code>${h(cmd.text)}</code>
    <p class="meta">실행 파일 · <span class="mono">${h(resolved || (item.execUnsupported ? '이 플랫폼에서는 실행할 수 없어요' : 'PATH에서 실행 파일을 찾지 못했어요'))}</span></p>
    <p class="meta">작업 폴더 · <span class="mono">${h(cwd.text)}</span></p>
    ${cmd.escaped || cwd.escaped || why.escaped ? '<p class="field-error">숨은 제어 문자가 포함되어 이스케이프 형태로 표시했어요. 실행 전 내용을 꼭 확인해 주세요.</p>' : ''}
    <div class="controls">
      <button type="button" class="btn btn-primary" data-action="exec-open" data-id="${h(item.id)}" ${canRun ? '' : 'aria-disabled="true"'}>${icon('terminal', 18)}<span>명령 실행 확인…</span></button>
    </div>
  </div>`;
}

function openRunConfirmDialog(item) {
  const dlg = $('#run-dialog');
  if (!dlg || !item?.exec || !item.execPath) return;
  const argv = Array.isArray(item.exec.argv) ? item.exec.argv : [];
  const cmd = displayCommand(argv);
  const cwd = shellWord(item.exec.cwd || '');
  const why = visibleText(item.exec.why || '지정된 명령 실행');
  const resolved = visibleText(item.execPath || '').text;
  // Freeze exact id, version and resolved binary path shown to the user so background SSE edits cannot swap the command (TOCTOU).
  S.pendingExec = { id: item.id, version: item.version, path: item.execPath };
  dlg.innerHTML = `
    <header class="drawer-head">
      <div><p class="meta">실행 전 최종 확인</p><h2 id="run-title">이 명령을 실제로 실행할까요?</h2></div>
      <button type="button" class="icon-btn drawer-close" data-action="close-layer" aria-label="닫기">${icon('x', 20)}</button>
    </header>
    <div class="drawer-body">
      <div class="cmd">
        <p class="meta">사유 · ${h(why.text)}</p>
        <code>${h(cmd.text)}</code>
        <p class="meta">실행 파일 · <span class="mono">${h(resolved)}</span></p>
        <p class="meta">작업 폴더 · <span class="mono">${h(cwd.text)}</span></p>
        ${cmd.escaped || cwd.escaped || why.escaped ? '<p class="field-error">숨은 제어 문자가 포함되어 이스케이프 형태로 표시했어요. 실행 전 내용을 꼭 확인해 주세요.</p>' : ''}
      </div>
      <div class="actions">
        <button type="button" class="btn btn-primary" data-action="exec-confirm" data-id="${h(item.id)}">${icon('terminal', 18)}<span>지금 실행</span></button>
        <button type="button" class="btn" data-action="close-layer">취소</button>
      </div>
    </div>`;
  openLayer(dlg);
  dlg.querySelector('[data-action="close-layer"]')?.focus();
}

function renderAskBox(item) {
  const entry = S.asks.get(item.id) || { loaded: false, loading: false, streaming: false, engines: [], engine: '', messages: [], text: '', step: null, error: '' };
  if (!entry.loaded && !entry.loading) void ensureAsk(item.id);
  const msgs = entry.messages || [];
  return `
    ${msgs.length || entry.streaming ? `<div class="ask-log">
      ${msgs.map(m => `<div class="ask-msg${m.role === 'you' || m.role === 'user' ? ' you' : ''}"><p class="meta">${m.role === 'you' || m.role === 'user' ? '나' : `${h(m.engine || 'AI')}${m.seconds ? ` · ${h(m.seconds)}초` : ''}`}</p><div class="doc">${renderMarkdown(m.text)}</div>${m.read?.length ? `<p class="meta">읽은 파일: ${h(m.read.join(', '))}</p>` : ''}</div>`).join('')}
      ${entry.streaming ? `<div class="ask-msg"><p class="chat-step"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span>${h(stepLabel(entry.step))}</p>${entry.text ? `<div class="doc">${renderMarkdown(entry.text)}</div>` : ''}</div>` : ''}
    </div>` : ''}
    ${entry.error ? `<p class="field-error">${h(entry.error)}</p>` : ''}
    <form class="field-row" data-form="inbox-ask" data-id="${h(item.id)}" novalidate>
      <label class="vh" for="inbox-ask-input">AI 질문 입력</label>
      <input id="inbox-ask-input" autocomplete="off" data-enter="inbox-ask" placeholder="이 결정에 대해 코드나 맥락을 물어보세요 (todo.md를 바꾸지 않아요)">
      <button type="submit" class="btn" ${entry.streaming ? 'aria-disabled="true"' : ''}>${entry.streaming ? '응답 중…' : '질문'}</button>
    </form>`;
}

function renderEvidencePanel(item, art, docLines, anns) {
  const runs = feedRunsFor(item);
  switch (S.inbox.tab) {
    case 'metrics': {
      const okRuns = runs.filter(r => r.outcome === 'ok').length;
      const totalTokens = runs.reduce((s, r) => s + (Number(r.tokens) || 0), 0);
      const costRuns = runs.filter(r => r.costUsd != null);
      const totalCost = costRuns.reduce((s, r) => s + Number(r.costUsd), 0);
      const rows = [
        ['최근 실행 건수', runs.length ? `${runs.length}건 (정상 ${okRuns}건)` : '피드 기록 없음', runs.length && okRuns === runs.length ? 'live' : ''],
        ['누적 토큰 · 비용', runs.length ? `${fmtTokens(totalTokens)} · ${costRuns.length ? fmtCost(totalCost) : '비용 미수집'}` : '기록 없음', ''],
        ['현재 상태 · 이벤트', `${item.status} · 기록 ${(item.events || []).length}건`, item.status === 'blocked' ? 'risk' : ''],
      ];
      return `<ul class="list">${rows.map(([label, val, tone]) => `<li class="li"><span class="li-main"><span>${h(label)}</span><span class="meta mono">${h(val)}</span></span><span class="status${tone ? ' tone-' + tone : ''}">${tone === 'live' ? '정상' : tone === 'risk' ? '주의' : '관측'}</span></li>`).join('')}</ul>
        ${S.feed?.generatedAt ? `<p class="meta">피드 기준 · ${h(S.feed.source || 'feed')} · ${h(String(S.feed.generatedAt).slice(0, 16).replace('T', ' '))}</p>` : ''}`;
    }
    case 'diff': {
      if (!art?.markdown) {
        return `<p class="empty-line">${S.artifacts.get(item.id)?.loading ? '문서를 불러오고 있어요…' : '이 항목에 연결된 intent.md / PLAN.md / brief.md 문서가 아직 없어요.'}</p>`;
      }
      const mdExport = exportMarkdown({
        key: ticketOf(item) || item.id, title: item.title, file: art.file, sha: art.sha,
        lines: docLines, annotations: anns, choice: S.ws.prefs.lastChoice || '',
      });
      return `<p class="meta">줄을 누르면 의견이나 삭제 제안(취소선)을 달 수 있어요. · <span class="mono">${h(art.file || '')}</span></p>
        ${viewerHtml({ lines: docLines, annotations: anns, openLine: S.inbox.composerLine, composerKind: S.inbox.composerKind, icon })}
        <details class="fold" data-keep="export" ${S.open.has('export') ? 'open' : ''}>
          <summary><span>구조화 피드백 내보내기</span><span class="count">${anns.length}</span>${icon('down', 18, 'chev')}</summary>
          <pre class="term mono" id="export-pre">${h(mdExport)}</pre>
          <div class="export-actions">
            <button type="button" class="btn btn-quiet" data-action="copy-export" data-id="${h(item.id)}">피드백 복사</button>
            ${anns.length ? `<button type="button" class="btn" data-action="send-annotations" data-id="${h(item.id)}">줄 의견 ${anns.length}개로 수정 요청</button>` : ''}
          </div>
        </details>`;
    }
    case 'logs': {
      const evLogs = (item.events || []).slice(-12).reverse();
      return `<div class="logs">
        ${runs.length ? `<h3 class="sub-title">자동화 실행 이력 <span class="count">${runs.length}</span></h3>
          <ul class="list">${runs.map(r => `<li class="li"><span class="li-main"><span>${h(r.label || '실행')}</span><span class="meta mono">${h(String(r.startedAt || '').slice(5, 16).replace('T', ' '))} · 토큰 ${fmtTokens(r.tokens)} · ${fmtCost(r.costUsd)}</span></span><span class="status${r.outcome === 'ok' ? ' tone-live' : ' tone-risk'}">${h(r.outcome || 'unknown')}</span></li>`).join('')}</ul>` : ''}
        <h3 class="sub-title">할 일 기록 <span class="count">${evLogs.length}</span></h3>
        <pre class="term mono">${evLogs.map(e => `[${h(e.at || '')}] ${h(e.who || '')}: ${h(e.what || '')}`).join('\n') || '기록이 아직 없어요.'}</pre>
      </div>`;
    }
    case 'checks': {
      const imgs = art?.markdown ? evidenceLinks(glanceOf(art.markdown)?.fields?.evidence) : [];
      return `
        ${imgs.length ? `<div class="evidence-grid">${imgs.map(img => `<figure><img data-ev-id="${h(item.id)}" data-ev-src="${h(img.target)}" alt="${h(img.label)}"><figcaption>${h(img.label)}</figcaption></figure>`).join('')}</div>` : ''}
        ${art?.markdown ? `<div class="doc">${renderMarkdown(splitDevSection(art.markdown).plain)}</div>` : '<p class="empty-line">표시할 문서 요약이나 증거 이미지가 없어요.</p>'}`;
    }
    default: return '';
  }
}

/* ───────────── Tab 2: 할 일 (Kanban Default + List Switch) ───────────── */
const SDLC_PHASES = ['intent', 'plan', 'build', 'evidence', 'deliver'];

function boardBuckets() {
  const needs = [], working = [], others = [], done = [];
  for (const it of S.items) {
    if (it.done) { done.push(it); continue; }
    const t = turnOf(it);
    if (needsHuman(it)) needs.push(it);
    else if (t.actor === 'others') others.push(it);
    else working.push(it);
  }
  return { needs, working, others, done };
}

function itemPlanMeta(item) {
  const plan = S.ws.plansByItemId[item.id];
  const goal = goalForItem(item.id);
  const subs = goal?.subtasks || plan?.subtasks || [];
  if (!subs.length) return null;
  const active = subs.find(s => s.status === 'working') || subs.find(s => s.status === 'blocked') || subs[0];
  const doneCnt = subs.filter(s => s.status === 'done').length;
  return { lead: active.advisorId, model: modelTag(active.model, active.effort), ratio: `${doneCnt}/${subs.length}`, pct: Math.round((doneCnt / subs.length) * 100), goal };
}

function phaseOf(item) {
  if (!item) return 'intent';
  if (item.done) return 'done';
  if (item.sdlc?.phase && SDLC_PHASES.includes(item.sdlc.phase)) return item.sdlc.phase;
  const fe = feedEntryOf(S.feed, [item]);
  if (fe?.column && SDLC_PHASES.includes(fe.column)) return fe.column;
  const g = goalForItem(item.id);
  if (g) {
    if (g.stage === 'completed') return 'done';
    if (g.stage === 'full_auto_delivery') {
      const act = g.subtasks?.find(s => s.status === 'working');
      if (act?.id?.endsWith('-verify')) return 'evidence';
      if (act && ['release', 'marketing', 'outreach', 'wrapup'].some(k => act.id?.endsWith('-' + k))) return 'deliver';
      return 'build';
    }
    const stPhase = stageById(g.stage)?.phase;
    if (stPhase && (SDLC_PHASES.includes(stPhase) || stPhase === 'done')) return stPhase;
  }
  const plan = S.ws.plansByItemId[item.id];
  if (plan?.subtasks?.length) {
    const doneCnt = plan.subtasks.filter(s => s.status === 'done').length;
    if (doneCnt === plan.subtasks.length) return 'deliver';
    if (plan.subtasks.some(s => s.status === 'working')) return 'build';
    return 'plan';
  }
  return 'general';
}

function workingActivityOf(item) {
  if (!item || item.done) return { live: false, text: '' };
  if (item.working) {
    const mins = item.working.since ? Math.floor((Date.now() - Date.parse(item.working.since)) / 60000) : NaN;
    const elapsed = Number.isFinite(mins) && mins >= 1 ? `${mins}분째` : '방금';
    const text = ['실행 중', elapsed, item.working.what].filter(Boolean).join(' · ');
    return { live: true, text };
  }
  const g = goalForItem(item.id);
  if (g && g.status === 'running' && g.stage !== 'prototype_gate' && g.stage !== 'completed') {
    const act = g.subtasks?.find(s => s.status === 'working');
    if (act) return { live: true, text: `${handleOf(act.advisorId)} · ${modelTag(act.model, act.effort)} · ${act.title}` };
  }
  const plan = S.ws.plansByItemId[item.id];
  const actSub = plan?.subtasks?.find(s => s.status === 'working');
  if (actSub) return { live: true, text: `${handleOf(actSub.advisorId)} · ${modelTag(actSub.model, actSub.effort)} · ${actSub.title}` };
  return { live: false, text: '' };
}

function cleanTitle(item, ti) {
  const raw = String(item?.title || '');
  if (!ti?.label) return raw;
  const escaped = ti.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = raw.replace(new RegExp(`^\\[${escaped}\\]\\s*`), '');
  return stripped || raw;
}

function phaseRailHtml(phase, compact = false) {
  if (phase === 'general') return '';
  const idx = phase === 'done' ? SDLC_PHASES.length : Math.max(0, SDLC_PHASES.indexOf(phase));
  const label = phase === 'done' ? '5단계 완료' : `${idx + 1}/5단계 · ${PHASE_LABEL[phase] || phase}`;
  const segs = SDLC_PHASES.map((_, i) => {
    const cls = phase === 'done' ? 'phase-seg is-passed phase-done'
      : i < idx ? 'phase-seg is-passed'
      : i === idx ? `phase-seg is-current phase-${phase}`
      : 'phase-seg';
    return `<span class="${cls}"></span>`;
  }).join('');
  return `<div class="phase-rail${compact ? ' phase-rail-sm' : ''}" role="img" aria-label="${h(label)}" title="${h(label)}">${segs}</div>`;
}

function sortLiveFirst(list) {
  return [...list].sort((a, b) => Number(workingActivityOf(b).live) - Number(workingActivityOf(a).live));
}

function renderBoardBar(allOpen, mode) {
  const cur = S.board.phaseFilter || 'all';
  const group = S.board.kanbanGroup || 'status';
  const liveCount = allOpen.filter(it => workingActivityOf(it).live).length;
  const counts = Object.fromEntries(SDLC_PHASES.map(p => [p, 0]));
  for (const it of allOpen) {
    const p = phaseOf(it);
    if (p in counts) counts[p]++;
  }
  const btn = (id, label, count, dotClass = '') => `
    <button type="button" class="phase-filter-btn" data-testid="phase-filter-${id}" data-action="phase-filter" data-id="${id}" aria-pressed="${cur === id}">
      ${dotClass ? `<span class="ph-dot ${dotClass}" aria-hidden="true"></span>` : ''}
      <span>${h(label)}</span><span class="count">${count}</span>
    </button>`;
  return `<div class="board-bar">
    <div class="phase-filter" role="group" aria-label="진행 단계 필터">
      ${btn('all', '전체', allOpen.length)}
      ${btn('working', '실행 중', liveCount, `col-working${liveCount ? ' is-pulse' : ''}`)}
      ${SDLC_PHASES.map(p => btn(p, PHASE_LABEL[p], counts[p], `phase-${p}`)).join('')}
    </div>
    ${mode === 'kanban' ? `<div class="seg board-group-switch" role="group" aria-label="칸반 묶기 기준">
      <button type="button" class="seg-btn" data-testid="kanban-group-status" data-action="kanban-group" data-id="status" aria-pressed="${group === 'status'}">상태별</button>
      <button type="button" class="seg-btn" data-testid="kanban-group-stage" data-action="kanban-group" data-id="stage" aria-pressed="${group === 'stage'}">단계별</button>
    </div>` : ''}
  </div>`;
}

function renderBoard() {
  const panel = $('#panel-board');
  if (!panel) return;
  const raw = boardBuckets();
  const allOpen = [...raw.needs, ...raw.working, ...raw.others];
  const liveCount = allOpen.filter(it => workingActivityOf(it).live).length;
  const filter = S.board.phaseFilter || 'all';
  const match = it => filter === 'all' ? true : filter === 'working' ? workingActivityOf(it).live : phaseOf(it) === filter;
  const filtered = {
    needs: sortLiveFirst(raw.needs.filter(match)),
    working: sortLiveFirst(raw.working.filter(match)),
    others: raw.others.filter(match),
    done: filter === 'all' ? raw.done : [],
  };
  const mode = S.ws.prefs.boardView || 'kanban';
  const group = S.board.kanbanGroup || 'status';
  preserve(panel, () => {
    panel.innerHTML = `
      ${viewHead('board', '할 일', `내 결정 ${raw.needs.length} · 진행 중 ${raw.working.length}${liveCount ? ` (실행 중 ${liveCount})` : ''} · 완료 ${raw.done.length}`, `
        <div class="seg view-switch" role="group" aria-label="할 일 보기 방식">
          <button type="button" class="seg-btn" data-testid="board-view-kanban" data-action="board-view" data-id="kanban" aria-pressed="${mode === 'kanban'}">칸반</button>
          <button type="button" class="seg-btn" data-testid="board-view-list" data-action="board-view" data-id="list" aria-pressed="${mode === 'list'}">목록</button>
        </div>
        <button type="button" class="btn btn-primary" data-action="new-task" aria-expanded="${S.board.composer}" aria-controls="composer">${icon('plus', 18)}<span>새 업무</span></button>`)}
      <form class="composer" id="composer" data-form="decompose" novalidate ${S.board.composer ? '' : 'hidden'}>
        <label class="composer-label" for="decompose-input">한 문장으로 맡기면 실제 할 일로 등록하고 역할 에이전트별로 작업을 나눠 시작해요</label>
        <div class="field-row">
          <input id="decompose-input" data-testid="decompose-input" name="goal" autocomplete="off" enterkeyhint="send" data-enter="decompose"
            placeholder="예: 결제 화면 접근성을 검증해 주세요" aria-describedby="decompose-error">
          <button type="submit" class="btn">나눠서 시작</button>
        </div>
        <p class="field-error" id="decompose-error" hidden></p>
        <div class="presets" role="group" aria-label="예시로 시작">
          <p class="presets-label">예시로 시작</p>
          ${DECOMPOSE_PRESETS.map((p, i) => `<button type="button" class="preset" data-action="preset" data-id="${i}">${h(p)}</button>`).join('')}
        </div>
      </form>
      ${renderBoardBar(allOpen, mode)}
      ${mode === 'kanban'
        ? (group === 'stage' ? renderStageKanban(allOpen.filter(match), filtered.done) : renderKanban(filtered))
        : renderBoardList(filtered)}`;
  });
}

function renderWorkingColumnCards(working) {
  const live = working.filter(it => workingActivityOf(it).live);
  const queued = working.filter(it => !workingActivityOf(it).live);
  if (!live.length || !queued.length) {
    return `<ul class="kcards">${working.map(it => kanbanCard(it, 'working')).join('')}</ul>`;
  }
  return `
    <p class="kcol-sub tone-live"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span>지금 실행 중 · ${live.length}</p>
    <ul class="kcards">${live.map(it => kanbanCard(it, 'working')).join('')}</ul>
    <p class="kcol-sub">작업 대기 · ${queued.length}</p>
    <ul class="kcards">${queued.map(it => kanbanCard(it, 'working')).join('')}</ul>`;
}

function renderKanban({ needs, working, others, done }) {
  const hasLiveWorking = working.some(it => workingActivityOf(it).live);
  const cols = [
    ['needs', '내 결정 필요', needs, '기다리는 결정이 없어요.'],
    ['working', '진행 중', working, '진행 중인 작업이 없어요.'],
    ['others', '다른 담당 대기', others, '대기 중인 항목이 없어요.'],
    ['done', '완료', done.slice(0, 20), '완료된 항목이 없어요.'],
  ];
  return `<div class="kanban" role="region" aria-label="상태별 칸반 보드">${cols.map(([id, label, list, empty]) => `
    <section class="kcol kcol-${id}" aria-labelledby="kcol-${id}">
      <h2 class="kcol-head" id="kcol-${id}">
        <span class="ph-dot col-${id}${id === 'working' && hasLiveWorking ? ' is-pulse' : ''}" aria-hidden="true"></span>
        <span>${h(label)}</span><span class="count">${list.length}</span>
      </h2>
      ${list.length ? (id === 'working' ? renderWorkingColumnCards(list) : `<ul class="kcards">${list.map(it => kanbanCard(it, id)).join('')}</ul>`) : `<p class="kcol-empty">${h(empty)}</p>`}
    </section>`).join('')}</div>`;
}

function renderStageKanban(openFiltered, done) {
  const byStage = Object.fromEntries(SDLC_PHASES.map(p => [p, []]));
  const general = [];
  for (const it of openFiltered) {
    const p = phaseOf(it);
    if (p in byStage) byStage[p].push(it);
    else general.push(it);
  }
  const rest = [...general, ...done.slice(0, 20)];
  return `<div class="kanban kanban-stages" role="region" aria-label="단계별 칸반 보드">${SDLC_PHASES.map((p, idx) => {
    const list = sortLiveFirst(byStage[p]);
    const hasLive = list.some(it => workingActivityOf(it).live);
    return `<section class="kcol kcol-${p}" aria-labelledby="kcol-stage-${p}">
      <h2 class="kcol-head" id="kcol-stage-${p}">
        <span class="ph-dot phase-${p}${hasLive ? ' is-pulse' : ''}" aria-hidden="true"></span>
        <span>${idx + 1}. ${h(PHASE_LABEL[p])}</span><span class="count">${list.length}</span>
      </h2>
      ${list.length ? `<ul class="kcards">${list.map(it => kanbanCard(it, needsHuman(it) ? 'needs' : turnOf(it).actor === 'others' ? 'others' : 'working', true)).join('')}</ul>`
        : '<p class="kcol-empty">이 단계의 항목이 없어요.</p>'}
    </section>`;
  }).join('')}</div>
  ${rest.length ? `<details class="group group-more board-list" data-keep="stage-rest" ${S.open.has('stage-rest') ? 'open' : ''}>
    <summary><span>일반 할 일 · 완료</span><span class="count">${rest.length}</span>${icon('down', 18, 'chev')}</summary>
    <ul class="rows">${rest.map(boardRow).join('')}</ul>
  </details>` : ''}`;
}

function kanbanCard(item, colId, inStageView = false) {
  const ti = ticketInfoOf(item);
  const meta = itemPlanMeta(item);
  const feedEntry = feedEntryOf(S.feed, [item]);
  const phase = phaseOf(item);
  const act = workingActivityOf(item);
  const blocked = !item.done && (item.status === 'blocked' || feedEntry?.turn === 'blocked');
  const displayTitle = cleanTitle(item, ti);
  const stateClass = blocked ? ' is-blocked'
    : act.live ? ' is-working'
    : colId === 'needs' ? ' is-needs'
    : colId === 'others' ? ' is-others'
    : SDLC_PHASES.includes(phase) ? ` is-phase-${phase}` : '';
  const phaseLabel = PHASE_LABEL[phase] || phase;
  const phaseIdx = SDLC_PHASES.indexOf(phase);
  const showChip = feedEntry?.chip && feedEntry.chip !== phaseLabel;
  const serviceLabel = feedEntry?.service || (item.project ? item.project.split(/[\\/]/).pop() : '');
  const turn = turnOf(item);
  const metaHtml = meta
    ? `<span>${h(handleOf(meta.lead))}</span><span>·</span><span class="mono">${h(meta.model)}</span><span>·</span><span class="mono">${h(meta.ratio)}</span>`
    : [serviceLabel ? `<span>${h(serviceLabel)}</span>` : '', turn.kind === 'handoff' ? '<span>인계 대기</span>' : ''].filter(Boolean).join('<span>·</span>');
  const topHtml = [
    inStageView
      ? (colId === 'needs' && !blocked ? '<span class="badge badge-accent">결정 필요</span>' : colId === 'others' ? '<span class="phase-pill phase-others">다른 담당</span>' : '')
      : `<span class="phase-pill phase-${phase}">${h(phaseLabel)}</span>`,
    blocked ? '<span class="phase-pill phase-blocked">막힘</span>' : '',
    showChip ? `<span class="badge mono">${h(feedEntry.chip)}</span>` : '',
    meta?.goal ? `<span class="badge badge-accent">#목표 ${h(stageById(meta.goal.stage).shortLabel)}</span>` : '',
    !inStageView && phaseIdx >= 0 ? `<span class="phase-step mono">${phaseIdx + 1}/5</span>` : '',
  ].filter(Boolean).join('');
  return `<li class="kcard${stateClass}${S.board.newIds.has(item.id) ? ' is-new' : ''}">
    ${topHtml ? `<div class="kcard-top">${topHtml}</div>` : ''}
    ${phaseRailHtml(phase)}
    <button type="button" class="kcard-title" data-action="open-task" data-id="${h(item.id)}"${displayTitle !== item.title ? ` title="${h(item.title)}"` : ''}>${h(displayTitle)}</button>
    ${act.live ? `<div class="live-chip" title="${h(act.text)}"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span><span class="live-chip-text">${h(act.text)}</span></div>` : ''}
    ${metaHtml ? `<div class="kcard-meta">${metaHtml}</div>` : ''}
    ${meta ? `<progress class="meter" value="${meta.pct}" max="100" aria-label="진행률 ${meta.pct}%"></progress>` : ''}
    <div class="kcard-foot">
      ${ti ? ticketAnchorHtml(ti) : `<span class="meta mono">${h(item.id)}</span>`}
      ${colId === 'needs' ? `<button type="button" class="btn btn-quiet" data-action="goto-decision" data-id="${h(item.id)}">결정 열기</button>` : ''}
    </div>
  </li>`;
}

function renderBoardList({ needs, working, others, done }) {
  const rest = [...others, ...done.slice(0, 30)];
  const hasLiveWorking = working.some(it => workingActivityOf(it).live);
  const group = (id, title, list, empty) => `<section class="group board-list" aria-labelledby="g-${id}">
    <h2 class="group-title" id="g-${id}"><span class="ph-dot col-${id}${id === 'working' && hasLiveWorking ? ' is-pulse' : ''}" aria-hidden="true"></span>${h(title)} <span class="count">${list.length}</span></h2>
    ${list.length ? `<ul class="rows">${list.map(boardRow).join('')}</ul>` : `<p class="empty-line">${h(empty)}</p>`}
  </section>`;
  return `${group('needs', '내 결정 필요', needs, '지금 내가 결정할 업무가 없어요.')}
    ${group('working', '에이전트 진행 중', working, '진행 중인 작업이 없어요. 새 업무를 맡겨 보세요.')}
    <details class="group group-more board-list" data-keep="board-rest" ${S.open.has('board-rest') ? 'open' : ''}>
      <summary><span>완료 · 다른 담당 대기</span><span class="count">${rest.length}</span>${icon('down', 18, 'chev')}</summary>
      <ul class="rows">${rest.map(boardRow).join('')}</ul>
    </details>`;
}

function boardRow(item) {
  const ti = ticketInfoOf(item);
  const meta = itemPlanMeta(item);
  const feedEntry = feedEntryOf(S.feed, [item]);
  const need = needsHuman(item);
  const phase = phaseOf(item);
  const act = workingActivityOf(item);
  const blocked = !item.done && (item.status === 'blocked' || feedEntry?.turn === 'blocked');
  const displayTitle = cleanTitle(item, ti);
  const turn = turnOf(item);
  const statusWord = item.done ? '완료' : turn.actor === 'others' ? '다른 담당 대기' : blocked ? '막힘' : act.live ? '실행 중' : turn.kind === 'handoff' ? '인계 대기' : '대기';
  const tone = blocked ? 'risk' : act.live ? 'live' : '';
  const rowState = blocked ? ' is-blocked' : act.live ? ' is-working' : '';
  return `<li class="row${rowState}${S.board.newIds.has(item.id) ? ' is-new' : ''}">
    <div class="row-main">
      <button type="button" class="row-title-btn" data-action="open-task" data-id="${h(item.id)}"${displayTitle !== item.title ? ` title="${h(item.title)}"` : ''}>${h(displayTitle)}</button>
      <div class="row-sub">
        <span class="phase-pill phase-${phase}">${h(PHASE_LABEL[phase] || phase)}</span>
        ${blocked ? '<span class="phase-pill phase-blocked">막힘</span>' : ''}
        ${phaseRailHtml(phase, true)}
        ${act.live
          ? `<span class="live-chip" title="${h(act.text)}"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span><span class="live-chip-text">${h(act.text)}</span></span>`
          : `<span class="row-meta">${meta ? `${h(handleOf(meta.lead))} · ${h(meta.model)} · ${h(meta.ratio)}` : h(feedEntry?.service || (item.project ? item.project.split(/[\\/]/).pop() : '개인 할 일'))}</span>`}
      </div>
    </div>
    ${ti ? ticketAnchorHtml(ti) : '<span></span>'}
    ${need
      ? `<button type="button" class="row-side link" data-action="goto-decision" data-id="${h(item.id)}">결정 열기</button>`
      : `<span class="row-side status${tone ? ' tone-' + tone : ''}">${h(statusWord)}</span>`}
  </li>`;
}

/* ───────────── Tab 3: 조언자 · #목표 풀 자동 모드 · 그룹챗 ───────────── */
function renderAdvisors() {
  const panel = $('#panel-advisors');
  if (!panel) return;
  if (!$('#chat', panel)) {
    panel.innerHTML = `<div id="adv-head"></div>
      <div class="chat-layout">
        <nav class="side-list" id="rooms" aria-label="대화방과 조언자"></nav>
        <section class="chat" id="chat" aria-label="그룹챗"></section>
      </div>`;
  }
  const activeGoals = S.ws.autoGoals.filter(g => g.status === 'running' || g.stage === 'prototype_gate').length;
  $('#adv-head').innerHTML = viewHead('advisors', '조언자', `${S.ws.advisors.length}명${activeGoals ? ` · 활성 목표 ${activeGoals}건` : ''}${S.hermesProfiles.length ? ` · Hermes 프로필 ${S.hermesProfiles.length}개` : ''}`, `
    <button type="button" class="btn btn-quiet" data-action="open-org" aria-haspopup="dialog">${icon('advisors', 18)}<span>조직도 보기</span></button>
    <button type="button" class="btn btn-quiet" data-action="open-bot" aria-haspopup="dialog">${icon('sliders', 18)}<span>봇 설정 · 스킬</span></button>`);
  renderRooms();
  renderChat();
}

function renderRooms() {
  const host = $('#rooms');
  if (!host) return;
  preserve(host, () => {
    host.innerHTML = `
      <h2 class="side-title">채널</h2>
      <ul class="side-items">${S.ws.rooms.map(r => {
        const cur = !S.chat.dm && S.chat.room === r.id;
        const badge = r.id === GOAL_ROOM_ID ? S.ws.autoGoals.filter(g => g.stage !== 'completed').length : (r.unread || 0);
        return `<li><button type="button" class="side-item${cur ? ' is-selected' : ''}" data-action="room" data-id="${h(r.id)}" ${cur ? 'aria-current="true"' : ''}>
          <span class="side-name">${h(r.name)}</span>${badge ? `<span class="count">${h(badge)}</span>` : ''}</button></li>`;
      }).join('')}</ul>
      <h2 class="side-title">조언자 ${S.ws.advisors.length}명</h2>
      <ul class="side-items">${S.ws.advisors.map(a => {
        const cur = S.chat.dm === a.id;
        const busy = S.ws.autoGoals.some(g => g.status === 'running' && g.subtasks.some(s => s.advisorId === a.id && s.status === 'working'))
          || [...S.advisorChats.values()].some(c => c.sending && c.activeSpeaker?.advisorId === a.id);
        return `<li><button type="button" class="side-item${cur ? ' is-selected' : ''}" data-action="dm" data-id="${h(a.id)}" ${cur ? 'aria-current="true"' : ''} title="${h(a.specialty)}">
          <span class="dot${busy ? ' dot-working' : ''}" aria-hidden="true"></span><span class="side-name">${h(a.name)}</span></button></li>`;
      }).join('')}</ul>
      ${S.hermesProfiles.length ? `<h2 class="side-title">연결된 Hermes 프로필</h2><div class="profiles">${S.hermesProfiles.map(p => `<span class="badge">${h(p.name)}</span>`).join('')}</div>` : ''}`;
  });
}

function currentThread() {
  if (S.chat.dm) {
    const a = advisorById(S.chat.dm) || S.ws.advisors[0];
    const msgs = (S.ws.dmThreads[a.id] ||= [{ id: uid('dm'), from: 'bot', advisorId: a.id, at: '', text: `${a.name}이에요. ${a.specialty}을(를) 맡고 있어요. ${a.persona}` }]);
    return { id: a.id, name: a.name, purpose: `${a.handle} · ${modelTag(a.model, a.effort)}`, members: [a.id, ...(a.collaboratesWith || [])], messages: msgs, dm: true };
  }
  return roomById(S.chat.room) || S.ws.rooms[0];
}

const mentionHtml = text => h(text).replace(/(^|[^\w.@+-])(@[\w-]+)/g, (_, pre, handle) => `${pre}<span class="mention">${handle}</span>`);

function currentThreadKey() {
  return S.chat.dm ? `dm:${S.chat.dm}` : `room:${S.chat.room || GOAL_ROOM_ID}`;
}

function advisorChatState(key) {
  let st = S.advisorChats.get(key);
  if (!st) {
    st = {
      loaded: false, loading: false, engines: [], engineOverride: '', off: '', loadError: '',
      messages: [], session: null, summary: '',
      sending: false, abort: null, pendingUser: null, liveReplies: [], activeSpeaker: null, error: '', lastQuestion: '',
    };
    S.advisorChats.set(key, st);
  }
  return st;
}

async function ensureAdvisorChat(key, force = false) {
  const st = advisorChatState(key);
  if (st.loading || (st.loaded && !force)) return st;
  st.loading = true;
  st.loadError = '';
  try {
    const data = await api(`/api/advisor-chat?thread=${encodeURIComponent(key)}`);
    st.loaded = true;
    st.engines = Array.isArray(data.engines) ? data.engines : [];
    st.off = data.off || '';
    st.session = data.session || null;
    st.summary = data.summary || '';
    if (!st.sending && Array.isArray(data.messages)) st.messages = data.messages;
  } catch (err) {
    st.loaded = true;
    st.loadError = err.message;
  } finally {
    st.loading = false;
    if (S.tab === 'advisors' && currentThreadKey() === key) renderChat();
  }
  return st;
}

function mergedThreadMessages(th, st) {
  const base = st.messages?.length ? st.messages : (th.messages || []);
  if (!th.dm && th.id === GOAL_ROOM_ID && th.messages?.length && st.messages?.length) {
    const seen = new Set(st.messages.map(m => m.id));
    const extras = th.messages.filter(m => !seen.has(m.id));
    return [...extras, ...st.messages];
  }
  return base;
}

function renderChatSessionBar(key, st) {
  const sess = st.session;
  const engines = st.engines || [];
  let statusText = '연결 확인 중…';
  if (st.loadError) statusText = `불러오기 오류: ${st.loadError}`;
  else if (st.off === 'missing' || (st.loaded && !engines.length)) statusText = '설치된 Claude Code / Codex CLI를 찾지 못했어요';
  else if (st.loaded) {
    const parts = [];
    if (sess?.activeCount) parts.push(`세션 이어가기 활성 (${sess.sessions.map(s => `@${s.advisorId}`).join(', ')})`);
    else parts.push('새 세션 준비됨');
    if (sess?.messageCount) parts.push(`기록 ${sess.messageCount}개`);
    if (sess?.summarizedCount > 0) parts.push(`이전 ${sess.summarizedCount}개 요약`);
    statusText = parts.join(' · ');
  }
  const hasSessionDot = Boolean(st.sending || sess?.activeCount);
  return `<div class="chat-session" data-testid="chat-session-bar">
    <span class="chat-session-info">
      <span class="ph-dot ${hasSessionDot ? 'col-working' : 'col-done'}${st.sending ? ' is-pulse' : ''}" aria-hidden="true"></span>
      <span>${h(statusText)}</span>
    </span>
    <div class="chat-session-actions">
      ${engines.length ? `<label class="vh" for="chat-engine-select">응답 엔진 선택</label>
        <select id="chat-engine-select" class="chat-engine-select" data-change="chat-engine" data-thread="${h(key)}">
          <option value="" ${!st.engineOverride ? 'selected' : ''}>엔진: 자동 (역할별)</option>
          ${engines.map(e => `<option value="${h(e.id)}" ${st.engineOverride === e.id ? 'selected' : ''}>${h(e.label)} (${h(e.model)})</option>`).join('')}
        </select>` : ''}
      <button type="button" class="btn btn-quiet" data-testid="chat-reset-session" data-action="chat-reset-session" data-id="${h(key)}" ${st.sending ? 'aria-disabled="true"' : ''} title="화면 기록은 남기고 AI 세션 문맥만 새로 시작해요">새 세션</button>
    </div>
  </div>`;
}

function renderChat() {
  const host = $('#chat');
  if (!host) return;
  const th = currentThread();
  const key = currentThreadKey();
  const st = advisorChatState(key);
  if (!st.loaded && !st.loading) void ensureAdvisorChat(key);
  const isGoals = !th.dm && th.id === GOAL_ROOM_ID;
  host.classList.toggle('chat-goals', isGoals);
  const savedMsgs = mergedThreadMessages(th, st);
  const streamMsgs = [
    ...savedMsgs,
    ...(st.pendingUser ? [st.pendingUser] : []),
    ...(st.liveReplies || []),
  ];
  const live = st.activeSpeaker;
  preserve(host, () => {
    host.innerHTML = `
      <header class="chat-head">
        <div><h2 class="chat-title">${h(th.name)}</h2><p class="meta">${h(th.purpose)}</p></div>
        <div class="view-actions">
          ${th.dm ? `<button type="button" class="btn btn-quiet" data-action="open-bot" data-id="${h(th.id)}">이 봇 설정</button>` : ''}
          <button type="button" class="btn btn-quiet" data-action="thread-to-task">${icon('board', 18)}<span>할 일로 분해</span></button>
        </div>
      </header>
      ${renderChatSessionBar(key, st)}
      ${st.summary ? `<details class="summary-fold" data-keep="summary-${h(key)}" ${S.open.has(`summary-${key}`) ? 'open' : ''}><summary>요약된 이전 맥락 보기</summary><pre>${h(st.summary)}</pre></details>` : ''}
      ${isGoals ? renderGoalsControlPanel() : ''}
      <ol class="stream" id="stream">${streamMsgs.map(msgHtml).join('')}
        ${live ? `<li class="msg msg-live" data-testid="chat-live-reply" aria-live="polite">
          <p class="msg-who"><b>${h(live.name || live.advisorId)}</b> <span class="meta">${h(live.handle || '')} · ${h(live.engineLabel || live.engine || '')}${live.model ? ` (${h(live.model)})` : ''}</span></p>
          <p class="chat-step"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span><span>${h(stepLabel(live.step))}</span></p>
          ${live.text ? `<div class="msg-body doc">${renderMarkdown(live.text)}</div>` : ''}
        </li>` : ''}
        ${st.error ? `<li class="chat-err" role="alert"><span>${h(st.error)}</span>${st.lastQuestion ? `<button type="button" class="btn" data-action="chat-retry" data-id="${h(key)}">다시 시도</button>` : ''}</li>` : ''}
      </ol>
      <form class="chat-form" data-form="chat" novalidate>
        <div class="suggest" id="suggest" role="group" aria-label="호명할 조언자" hidden></div>
        <p class="handoff" id="handoff" hidden></p>
        <div class="field-row">
          <label class="vh" for="chat-input">메시지</label>
          <textarea id="chat-input" rows="1" data-enter="chat" placeholder="메시지 · @로 담당 봇 부르기 (로그인된 Claude / Codex로 실제 응답해요)"></textarea>
          ${st.sending
            ? `<button type="button" class="btn" data-testid="chat-stop" data-action="chat-stop" data-id="${h(key)}">중지</button>`
            : `<button type="submit" class="btn btn-primary" data-testid="chat-send">${icon('send', 18)}<span>보내기</span></button>`}
        </div>
      </form>`;
  });
  if (!st.sending) addCopyButtons(host, COPY_OPTS);
  const stream = $('#stream');
  if (stream) stream.scrollTop = stream.scrollHeight;
}

function renderGoalsControlPanel() {
  const goals = S.ws.autoGoals;
  return `<div class="goal-top">
    ${switchRow('full-auto-toggle', 'full-auto', S.ws.fullAutoMode, '풀 자동 모드', S.ws.fullAutoMode
      ? '목표를 등록하면 1차 전략·조사 → 2차 프로토타입까지 자동 진행하고, 승인 뒤 구현·출시·마케팅까지 끝까지 자동 완료해요.'
      : '수동 단계 실행 모드예요. 각 단계는 버튼을 눌러 진행해요.')}
    <form class="goal-form" data-form="auto-goal" novalidate>
      <div class="field-row">
        <label class="vh" for="auto-goal-input">목표 제목</label>
        <input id="auto-goal-input" data-testid="auto-goal-input" name="title" autocomplete="off" data-enter="auto-goal" placeholder="목표를 한 문장으로 적어 주세요 (예: 신규 온보딩 가이드 런칭)">
        <label class="vh" for="auto-goal-criteria">성공 기준 (선택)</label>
        <input id="auto-goal-criteria" name="criteria" autocomplete="off" placeholder="완료 기준 (선택)">
        <button type="submit" class="btn btn-primary" data-testid="auto-goal-submit">${icon('plus', 18)}<span>목표 시작</span></button>
      </div>
    </form>
    ${goals.length ? `<div class="goal-list">${goals.map(renderGoalCard).join('')}</div>` : ''}
  </div>`;
}

function renderGoalCard(goal) {
  const curOrder = stageById(goal.stage).order;
  const activeSub = goal.subtasks.find(s => s.stageId === goal.stage && s.status === 'working');
  const doneSubs = goal.subtasks.filter(s => s.status === 'done').length;
  const pct = Math.round((doneSubs / Math.max(1, goal.subtasks.length)) * 100);
  return `<article class="goal-card">
    <div class="goal-card-head">
      <div>
        <b>${h(goal.title)}</b>
        <p class="meta"><span class="mono">${h(goal.id)}</span> · ${h(stageById(goal.stage).label)} · v${h(goal.revision || 1)} · ${doneSubs}/${goal.subtasks.length} 단계</p>
      </div>
      <div class="controls">
        ${goal.stage !== 'completed' && goal.stage !== 'prototype_gate' ? `
          <button type="button" class="btn btn-quiet" data-action="goal-step" data-id="${h(goal.id)}">다음 단계</button>
          <button type="button" class="btn btn-quiet" data-action="goal-pause" data-id="${h(goal.id)}">${goal.status === 'paused' ? '재개' : '일시 중지'}</button>` : ''}
        ${goal.itemId ? `<button type="button" class="btn btn-quiet" data-action="open-task" data-id="${h(goal.itemId)}">할 일 보기</button>` : ''}
      </div>
    </div>
    <progress class="meter wide" value="${pct}" max="100" aria-label="목표 진행률 ${pct}%"></progress>
    <ol class="track">${GOAL_TRACK.map((st, idx) => {
      const order = idx + 1;
      const done = curOrder > order || goal.stage === 'completed';
      const active = goal.stage === st.id;
      const isGate = st.id === 'prototype_gate';
      return `<li class="stage${done ? ' is-done' : ''}${active ? ' is-active' : ''}${isGate ? ' is-gate' : ''}">
        <b>${h(st.label)}</b><span class="meta">${h(st.who)} · ${h(st.mode)}</span>
      </li>`;
    }).join('')}</ol>
    ${activeSub ? `<p class="meta">현재 작업 · <b>${h(handleOf(activeSub.advisorId))}</b> (${h(modelTag(activeSub.model, activeSub.effort))}) — ${h(activeSub.title)}</p>` : ''}
    ${goal.stage === 'prototype_gate' ? `
      <div class="gate-card">
        <p class="callout-kicker">프로토타입 v${h(goal.revision || 1)} 검토 · 유일한 사람 승인 단계</p>
        <p>1차 전략·조사와 2차 프로토타입 구현을 마쳤어요. 보완 의견을 보내거나 승인해 주시면 완전 구현·검증·출시·마케팅까지 풀 자동으로 끝낼게요.</p>
        <div class="field-row">
          <label class="vh" for="goal-fb-${h(goal.id)}">프로토타입 보완 의견</label>
          <input id="goal-fb-${h(goal.id)}" autocomplete="off" placeholder="보완할 점이 있으면 적고 보완 요청을 누르세요 (승인 시 비워도 돼요)">
        </div>
        <div class="actions">
          <button type="button" class="btn btn-primary" data-action="goal-approve" data-id="${h(goal.id)}">${icon('check', 18)}<span>프로토타입 승인 · 풀 자동 출시 시작</span></button>
          <button type="button" class="btn" data-action="goal-revise" data-id="${h(goal.id)}">프로토타입 보완 요청</button>
          ${goal.itemId ? `<button type="button" class="btn btn-quiet" data-action="goto-decision" data-id="${h(goal.itemId)}">결정 함에서 줄 의견 달기</button>` : ''}
        </div>
      </div>` : ''}
  </article>`;
}

function msgHtml(m) {
  if (m.from === 'me') return `<li class="msg me"><p class="msg-who"><b>나</b> <span class="meta">${h(m.at || '')}</span></p><p class="msg-body">${mentionHtml(m.text)}</p></li>`;
  const a = advisorById(m.advisorId);
  const footParts = [];
  if (m.engine) footParts.push(m.engine === 'claude' ? 'Claude' : m.engine === 'codex' ? 'Codex' : m.engine);
  if (m.seconds) footParts.push(`${m.seconds}초`);
  if (Array.isArray(m.read) && m.read.length) footParts.push(`읽은 파일: ${m.read.join(', ')}`);
  return `<li class="msg">
    <p class="msg-who"><b>${h(a?.name || m.advisorId)}</b> <span class="meta">${h(a?.handle || '')}${m.at ? ` · ${h(m.at)}` : ''}${m.handoffTo ? ` · ${h(handleOf(m.handoffTo))}에게 넘김` : ''}</span></p>
    <div class="msg-body doc">${renderMarkdown(m.text)}</div>
    ${footParts.length ? `<p class="msg-foot">${h(footParts.join(' · '))}</p>` : ''}
  </li>`;
}

/* ───────────── Tab 4: 자동화 ───────────── */
function renderAutomation() {
  const panel = $('#panel-automation');
  if (!panel) return;
  const status = S.feed?.status;
  const alerts = Array.isArray(S.feed?.alerts) ? S.feed.alerts : [];
  const views = [['jobs', '예약 실행'], ['limits', '래칫 · 구독 한도'], ['runs', '최근 실행']];
  preserve(panel, () => {
    panel.innerHTML = `
      ${viewHead('automation', '자동화', S.feed?.source ? `${S.feed.source} 연동` : '로컬 자동화 피드가 연결되면 실시간 상태를 표시해요')}
      <div class="strip">
        <p class="strip-text"><span class="dot${status?.state === 'running' ? ' dot-working' : ''}" aria-hidden="true"></span>
          ${h(status?.text || '대기 중')}${status?.nextRunAt ? ` · 다음 실행 <span class="mono">${h(String(status.nextRunAt).slice(11, 16))}</span>` : ''}${status?.lanes ? ` · 레인 <span class="mono">${h(status.lanes.busy)}/${h(status.lanes.total)}</span>` : ''}</p>
        ${switchRow('judge-toggle', 'judge', S.ws.judgeMode === 'on', '판정 에이전트', S.ws.judgeMode === 'on' ? '저위험 건은 자동 판정' : '모두 사람이 판정')}
      </div>
      ${alerts.length ? `<ul class="alerts">${alerts.map(a => `<li><span class="badge ${a.level === 'bad' ? 'tone-risk' : ''}">${a.level === 'bad' ? '경고' : '주의'}</span><span>${h(a.text)}</span></li>`).join('')}</ul>` : ''}
      ${S.feedError ? `<p class="field-error">피드 오류: ${h(S.feedError)}</p>` : ''}
      <div class="tabs" role="tablist" aria-label="자동화 보기">
        ${views.map(([id, label]) => `<button type="button" role="tab" class="tab" id="atab-${id}" data-action="auto-view" data-id="${id}" aria-selected="${S.autoView === id}" aria-controls="auto-panel" tabindex="${S.autoView === id ? 0 : -1}">${h(label)}</button>`).join('')}
      </div>
      <div id="auto-panel" role="tabpanel" aria-labelledby="atab-${S.autoView}">${renderAutoSubpanel()}</div>`;
  });
}

function renderAutoSubpanel() {
  if (S.autoView === 'jobs') {
    return `<ul class="list">${S.ws.schedules.map(j => {
      const adv = advisorById(j.ownerAdvisorId);
      return `<li class="li job">
        <span class="li-main"><span>${h(j.name)}</span><span class="meta">${h(j.cadence)} · ${h(handleOf(j.ownerAdvisorId))} · ${h(modelTag(adv?.model, adv?.effort))}${j.lastRequestedAt ? ` · 최근 요청 ${h(j.lastRequestedAt)}` : ''}</span></span>
        <span class="status${j.enabled ? ' tone-live' : ''}">${j.enabled ? '예약 중' : '일시 중지'}</span>
        <button type="button" class="switch-row switch-only" role="switch" aria-checked="${Boolean(j.enabled)}" data-action="job-toggle" data-id="${h(j.id)}"><span class="vh">${h(j.name)} 예약</span><span class="switch" aria-hidden="true"></span></button>
        <button type="button" class="btn btn-quiet" data-action="job-run" data-id="${h(j.id)}">실행</button>
      </li>`;
    }).join('')}</ul>`;
  }
  if (S.autoView === 'limits') {
    const health = Array.isArray(S.feed?.health) ? S.feed.health : [];
    return `
      <h2 class="sub-title">구독 한도 <span class="meta">로컬 캐시 기준</span></h2>
      ${S.quotas.length ? `<ul class="list">${S.quotas.map(q => {
        const pct = q.windowWeeklyPct ?? q.window5hPct;
        return `<li class="li"><span class="li-main"><span>${h(q.provider)}</span>
          <span class="meta">${q.windowWeeklyPct != null ? `주간 ${q.windowWeeklyPct}%` : '주간 수집 안 됨'} · ${q.window5hPct != null ? `5시간 ${q.window5hPct}%` : '5시간 수집 안 됨'}${q.resetIn ? ` · ${h(q.resetIn)}` : ''} · ${h(q.source || '')}</span>
          ${pct != null ? `<progress class="meter${pct >= 85 ? ' tone-risk' : pct >= 70 ? ' tone-warn' : ''}" value="${Math.min(100, Math.max(0, Number(pct)))}" max="100"></progress>` : ''}
        </span><span class="status${q.status === 'auth_error' ? ' tone-risk' : ''}">${q.status === 'auth_error' ? '인증 오류' : '정상'}</span></li>`;
      }).join('')}</ul>` : '<p class="empty-line">감지된 로컬 구독 한도 캐시가 없어요.</p>'}
      <h2 class="sub-title">운영 지표 · 래칫</h2>
      ${health.length ? `<div class="health">${health.map(card => `<section class="health-card">
        <h3>${h(card.title)}</h3>
        <dl>${(card.rows || []).map(r => `<dt>${h(r.label)}</dt><dd class="${r.level === 'bad' ? 'tone-risk' : r.level === 'ok' ? 'tone-live' : ''}">${h(r.value)}</dd>`).join('')}</dl>
      </section>`).join('')}</div>` : '<p class="empty-line">표시할 운영 지표 피드가 아직 없어요.</p>'}`;
  }
  const runs = Array.isArray(S.feed?.runs) ? S.feed.runs.slice(0, 40) : [];
  if (!runs.length) return '<p class="empty-line">최근 자동화 실행 기록이 없어요.</p>';
  return `<ul class="list">${runs.map(r => {
    const ti = ticketUrlByKey(r.key);
    return `<li class="li">
      <span class="li-main">
        <span class="meta-line">${ti ? ticketAnchorHtml(ti, 'ticket-inline') : `<span class="mono">${h(r.key || '')}</span>`}<span>${h(r.label || '')}</span></span>
        <span class="meta mono">${h(String(r.startedAt || '').slice(5, 16).replace('T', ' '))} · 토큰 ${fmtTokens(r.tokens)} · ${fmtCost(r.costUsd)}</span>
      </span>
      <span class="status${r.outcome === 'ok' ? ' tone-live' : r.outcome === 'fail' ? ' tone-risk' : ''}">${h(r.outcome || 'unknown')}</span>
    </li>`;
  }).join('')}</ul>`;
}

/* ───────────── Tab 5: 스킬 ───────────── */
function renderSkills() {
  const panel = $('#panel-skills');
  if (!panel) return;
  const roleCount = S.ws.advisors.reduce((s, a) => s + (a.roleSkills?.length || 0), 0);
  const view = S.skills.view;
  const shown = S.skills.bot === 'all' ? S.ws.advisors : S.ws.advisors.filter(a => a.id === S.skills.bot);
  preserve(panel, () => {
    panel.innerHTML = `
      ${viewHead('skills', '스킬', '공통 스킬은 모든 봇에, 역할 스킬은 해당 봇에만 적용돼요')}
      <div class="tabs" role="tablist" aria-label="스킬 종류">
        <button type="button" role="tab" class="tab" id="stab-common" data-action="skill-view" data-id="common" aria-selected="${view === 'common'}" aria-controls="skill-panel">공통 스킬 <span class="count">${S.ws.commonSkills.length}</span></button>
        <button type="button" role="tab" class="tab" id="stab-role" data-action="skill-view" data-id="role" aria-selected="${view === 'role'}" aria-controls="skill-panel">역할별 전용 스킬 <span class="count">${roleCount}</span></button>
      </div>
      <div id="skill-panel" role="tabpanel" aria-labelledby="stab-${view}">
        ${view === 'common' ? `<ul class="list">${S.ws.commonSkills.map(s => {
          const off = S.ws.advisors.filter(a => a.commonSkillOverrides?.[s.id] === false).length;
          return `<li>${switchRow('common-toggle', s.id, s.enabled, s.name, `${s.summary}${s.locked ? ' · 필수' : ''}${off ? ` · ${off}개 봇에서 끔` : ''}`, s.locked)}</li>`;
        }).join('')}</ul>` : `
          <div class="field field-inline"><label for="skill-bot">봇</label>
            <select id="skill-bot" data-change="skill-bot"><option value="all">전체 ${S.ws.advisors.length}명</option>${S.ws.advisors.map(a => `<option value="${h(a.id)}" ${S.skills.bot === a.id ? 'selected' : ''}>${h(a.name)} · ${h(a.handle)}</option>`).join('')}</select></div>
          ${shown.map(a => `<section class="skill-group">
            <h2 class="sub-title">${h(a.name)} <span class="meta">${h(a.handle)} · ${h(modelTag(a.model, a.effort))}</span></h2>
            <ul class="list">${(a.roleSkills || []).map(s => `<li>${switchRow('role-toggle', s.id, s.enabled, s.name, s.desc)}</li>`).join('') || '<li class="empty-line">역할 스킬이 아직 없어요.</li>'}</ul>
          </section>`).join('')}`}
      </div>
      <details class="fold" data-keep="skill-add" ${S.open.has('skill-add') ? 'open' : ''}>
        <summary>${icon('plus', 18)}<span>역할 스킬 추가</span>${icon('down', 18, 'chev')}</summary>
        <form class="stack" data-form="skill-add" novalidate>
          <div class="field"><label for="sk-bot">봇</label><select id="sk-bot" name="advisorId">${S.ws.advisors.map(a => `<option value="${h(a.id)}" ${S.skills.bot === a.id ? 'selected' : ''}>${h(a.name)} · ${h(a.handle)}</option>`).join('')}</select></div>
          <div class="field"><label for="sk-name">스킬 이름</label><input id="sk-name" name="name" autocomplete="off" placeholder="예: 접근성 점검"></div>
          <div class="field"><label for="sk-desc">설명</label><input id="sk-desc" name="desc" autocomplete="off" placeholder="예: 대비와 키보드 동선을 확인해요."></div>
          <button type="submit" class="btn">${icon('plus', 18)}<span>역할 스킬 추가</span></button>
        </form>
      </details>`;
  });
}

/* ───────────── Detail Views (Task, Bot, Org, Settings) for Drawer / Sheet / Standalone Window ───────────── */
function renderActiveLayer(host, kind = S.layer.kind, id = S.layer.id) {
  if (!host) return;
  if (kind === 'task') renderTaskDetail(host, id);
  else if (kind === 'bot') renderBotDetail(host, id || S.chat.advisorId);
  else if (kind === 'org') renderOrgDetail(host);
  else if (kind === 'settings') renderSettingsContent(host);
}

function renderSettingsHost() {
  if (WINDOW_KIND === 'settings') renderSettingsContent($('#standalone'));
  else renderSettingsContent($('#settings'));
}

function renderOpenDetail() {
  if (WINDOW_KIND) {
    renderActiveLayer($('#standalone'), WINDOW_KIND, WINDOW_KIND === 'bot' ? S.chat.advisorId : (WINDOW_ID || S.chat.advisorId));
  }
  const dlg = activeDetailDialog();
  if (dlg) renderActiveLayer(dlg, S.layer.kind, S.layer.kind === 'bot' ? S.chat.advisorId : S.layer.id);
  if ($('#settings')?.open) renderSettingsContent($('#settings'));
}

function layerCloseBtn(host, label = '닫기') {
  return host === $('#standalone') ? '' : `<button type="button" class="icon-btn drawer-close" data-action="close-layer" aria-label="${h(label)}">${icon('x', 20)}</button>`;
}

function renderTaskDetail(host, id) {
  const item = itemById(id);
  if (!item) {
    host.innerHTML = `<header class="drawer-head"><h2 id="layer-title">업무를 찾을 수 없어요</h2>${layerCloseBtn(host)}</header><div class="drawer-body"><p class="meta">삭제되었거나 목록을 불러오는 중이에요.</p></div>`;
    return;
  }
  const ti = ticketInfoOf(item);
  const plan = S.ws.plansByItemId[item.id];
  const goal = goalForItem(item.id);
  const subs = goal?.subtasks || plan?.subtasks || [];
  let sub = subs.find(s => s.id === S.layer.subId) || subs.find(s => s.status === 'working') || subs[0] || null;
  if (sub) S.layer.subId = sub.id;
  const memo = S.appState.memos?.[item.id] ?? S.ws.memosByItemId?.[item.id] ?? '';
  const runs = feedRunsFor(item);
  const confirmingDel = S.board.confirmDelete === item.id;

  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head">
        <div>
          <div class="meta-line">
            ${ti ? ticketAnchorHtml(ti, 'ticket-inline') : `<span class="mono">${h(item.id)}</span>`}
            ${item.project ? `<span class="sep">${h(item.project.split(/[\\/]/).pop())}</span>` : ''}
            ${item.sdlc?.phase ? `<span class="sep">${h(PHASE_LABEL[item.sdlc.phase] || item.sdlc.phase)} 단계</span>` : ''}
          </div>
          ${S.layer.editingTitle ? `
            <form class="title-edit" data-form="edit-title" data-id="${h(item.id)}">
              <label class="vh" for="edit-title-input">제목 수정</label>
              <input id="edit-title-input" name="title" value="${h(item.title)}" data-fresh="1">
              <button type="submit" class="btn">저장</button>
              <button type="button" class="btn btn-quiet" data-action="cancel-edit-title">취소</button>
            </form>` : `<h2 id="layer-title">${h(item.title)}</h2>`}
        </div>
        ${layerCloseBtn(host)}
      </header>
      <div class="drawer-body">
        ${needsHuman(item) ? `<div class="callout">
          <p class="callout-kicker">내 결정 필요</p>
          <p class="callout-text">${h(item.waiting || item.sdlc?.action || '확인이 필요해요.')}</p>
          ${WINDOW_KIND ? '' : `<button type="button" class="btn btn-primary" data-action="goto-decision" data-id="${h(item.id)}">결정 함에서 열기</button>`}
        </div>` : ''}

        ${subs.length ? `
          <section aria-labelledby="lanes-title">
            <h3 class="sub-title" id="lanes-title">에이전트 분담 작업 <span class="count">${subs.length}</span></h3>
            <ol class="lanes">${subs.map(s => `<li>
              <button type="button" class="lane${s.id === sub?.id ? ' is-selected' : ''}" data-action="select-sub" data-id="${h(s.id)}">
                <span class="lane-top"><b>${h(handleOf(s.advisorId))}</b><span>${h(s.title)}</span></span>
                <span class="lane-meta"><span class="${SUB_TONE[s.status] ? 'tone-' + SUB_TONE[s.status] : ''}">${h(SUB_STATUS[s.status] || s.status)}</span> · ${h(modelTag(s.model, s.effort))} · ${h(s.stepRatio || '0/3')}</span>
              </button></li>`).join('')}</ol>
          </section>
          ${sub ? `<section class="lane-detail">
            <h3 class="sub-title">${h(handleOf(sub.advisorId))} · ${h(sub.title)}</h3>
            <p class="lede-sm">${h(sub.currentStep || '')}</p>
            <dl class="facts">
              <div><dt>모델 · 추론</dt><dd class="mono">${h(modelTag(sub.model, sub.effort))}</dd></div>
              <div><dt>진행</dt><dd class="mono">${h(sub.stepRatio || '0/3')}</dd></div>
            </dl>
            <div class="controls">
              ${sub.status === 'working' ? `<button type="button" class="btn" data-action="sub-pause" data-id="${h(sub.id)}">${icon('pause', 18)}<span>일시 중지</span></button>`
                : sub.status === 'paused' ? `<button type="button" class="btn" data-action="sub-resume" data-id="${h(sub.id)}">${icon('play', 18)}<span>다시 시작</span></button>` : ''}
              ${sub.status !== 'done' ? `<button type="button" class="btn btn-quiet" data-action="sub-advance" data-id="${h(sub.id)}">단계 완료 표시</button>` : ''}
            </div>
            <form class="reply" data-form="sub-instruct" data-id="${h(sub.id)}" novalidate>
              <label for="sub-instruct-input">${h(handleOf(sub.advisorId))}에게 지시 남기기</label>
              <div class="field-row">
                <input id="sub-instruct-input" autocomplete="off" data-enter="sub-instruct" placeholder="예: 줄 번호와 실측 수치를 함께 남겨 주세요">
                <button type="submit" class="btn">${icon('send', 18)}<span>보내기</span></button>
              </div>
            </form>
            <details class="fold" data-keep="log" ${S.open.has('log') ? 'open' : ''}>
              <summary>${icon('terminal', 18)}<span>실행 로그</span>${icon('down', 18, 'chev')}</summary>
              <pre class="term mono">${(sub.logTail || []).map(l => h(l)).join('\n') || '로그 없음'}</pre>
            </details>
          </section>` : ''}` : ''}

        <form class="field memo" data-form="save-memo" data-id="${h(item.id)}">
          <label for="task-memo">내 메모 (todo.md에 올라가지 않는 개인 메모)</label>
          <textarea id="task-memo" rows="2" placeholder="메모를 적고 저장을 누르세요" data-fresh="1">${h(memo)}</textarea>
          <div class="field-row end"><button type="submit" class="btn btn-quiet">메모 저장</button></div>
        </form>

        ${runs.length ? `<section><h3 class="sub-title">연결된 자동화 실행 <span class="count">${runs.length}</span></h3>
          <ul class="list">${runs.slice(0, 6).map(r => `<li class="li"><span class="li-main"><span>${h(r.label)}</span><span class="meta mono">${h(String(r.startedAt || '').slice(5, 16).replace('T', ' '))} · 토큰 ${fmtTokens(r.tokens)} · ${fmtCost(r.costUsd)}</span></span><span class="status${r.outcome === 'ok' ? ' tone-live' : ''}">${h(r.outcome || '')}</span></li>`).join('')}</ul>
        </section>` : ''}

        <section class="danger-zone" aria-label="항목 관리">
          <button type="button" class="btn btn-quiet" data-action="start-edit-title">제목 수정</button>
          <button type="button" class="btn btn-quiet" data-action="move-item" data-id="${h(item.id)}" data-opt="-1">위로</button>
          <button type="button" class="btn btn-quiet" data-action="move-item" data-id="${h(item.id)}" data-opt="1">아래로</button>
          <button type="button" class="btn" data-action="toggle-done" data-id="${h(item.id)}">${item.done ? '다시 열기' : '완료 표시'}</button>
          ${confirmingDel
            ? `<button type="button" class="btn btn-danger" data-action="delete-confirm" data-id="${h(item.id)}">한 번 더 눌러 삭제</button><button type="button" class="btn btn-quiet" data-action="delete-cancel">취소</button>`
            : `<button type="button" class="btn btn-quiet" data-action="delete-ask" data-id="${h(item.id)}">삭제</button>`}
        </section>
      </div>`;
  });
}

function renderBotDetail(host, advisorId) {
  const a = advisorById(advisorId) || S.ws.advisors[0];
  S.chat.advisorId = a.id;
  const divisions = [...new Set(S.ws.advisors.map(x => x.division))];
  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head">
        <div><p class="meta">${h(a.handle)} · ${h(PROVIDERS[a.model] || '')}</p><h2 id="layer-title">봇 설정 · 스킬</h2></div>
        ${layerCloseBtn(host)}
      </header>
      <div class="drawer-body">
        <div class="field"><label for="bot-pick">설정할 조언자</label>
          <select id="bot-pick" data-change="bot-pick">${S.ws.advisors.map(x => `<option value="${h(x.id)}" ${x.id === a.id ? 'selected' : ''}>${h(x.name)} · ${h(x.handle)}</option>`).join('')}</select></div>
        <form class="stack" data-form="advisor" data-id="${h(a.id)}" novalidate>
          <div class="field"><label for="adv-name">이름</label><input id="adv-name" name="name" value="${h(a.name)}" autocomplete="off" data-fresh="1"></div>
          <div class="field"><label for="adv-model">모델</label><select id="adv-model" name="model">${MODELS.map(m => `<option value="${h(m)}" ${a.model === m ? 'selected' : ''}>${h(m)} · ${h(PROVIDERS[m])}</option>`).join('')}</select></div>
          <div class="field"><span class="label" id="effort-label">추론 강도</span>
            <div class="seg" role="group" aria-labelledby="effort-label">${EFFORTS.map(e => `<button type="button" class="seg-btn mono" data-action="effort" data-id="${e}" aria-pressed="${a.effort === e}">${e}</button>`).join('')}</div></div>
          <div class="field"><label for="adv-budget">월 예산 상한 (USD)</label><input id="adv-budget" name="budgetCapUsd" type="number" min="0" step="5" value="${h(a.budgetCapUsd ?? 100)}" data-fresh="1"></div>
          <div class="field"><label for="adv-persona">페르소나</label><textarea id="adv-persona" name="persona" rows="3" data-fresh="1">${h(a.persona || '')}</textarea></div>
        </form>
        <section><h3 class="sub-title">공통 스킬 · 이 봇만 바꾸기</h3>
          <ul class="list">${S.ws.commonSkills.map(s => {
            const on = s.locked ? true : (a.commonSkillOverrides?.[s.id] ?? s.enabled);
            return `<li>${switchRow('adv-common', s.id, on, s.name, s.locked ? '필수라 끌 수 없어요' : a.commonSkillOverrides?.[s.id] !== undefined ? '이 봇만 바꿨어요' : '공통 설정을 따라요', s.locked)}</li>`;
          }).join('')}</ul></section>
        <section><h3 class="sub-title">역할 전용 스킬</h3>
          <ul class="list">${(a.roleSkills || []).map(s => `<li>${switchRow('adv-role', s.id, s.enabled, s.name, s.desc)}</li>`).join('') || '<li class="empty-line">역할 스킬이 아직 없어요.</li>'}</ul>
          <div class="field-row"><label class="vh" for="adv-skill-new">새 역할 스킬</label><input id="adv-skill-new" placeholder="새 역할 스킬 이름" autocomplete="off" data-enter="adv-skill">
            <button type="button" class="btn" data-action="adv-skill-add">${icon('plus', 18)}<span>추가</span></button></div>
        </section>
        <details class="fold" data-keep="hire" ${S.open.has('hire') ? 'open' : ''}>
          <summary>${icon('plus', 18)}<span>새 조언자 고용</span>${icon('down', 18, 'chev')}</summary>
          <form class="stack" data-form="advisor-new" novalidate>
            <div class="field"><label for="na-id">호출 이름 (영문 소문자)</label><input id="na-id" name="id" autocomplete="off" placeholder="예: legal" data-fresh="1"></div>
            <div class="field"><label for="na-name">이름</label><input id="na-name" name="name" autocomplete="off" placeholder="예: 법무 · 계약 검토" data-fresh="1"></div>
            <div class="field"><label for="na-div">부서</label><select id="na-div" name="division">${divisions.map(d => `<option>${h(d)}</option>`).join('')}</select></div>
            <div class="field"><label for="na-report">보고 대상</label><select id="na-report" name="reportsTo">${S.ws.advisors.map(x => `<option value="${h(x.id)}" ${x.id === 'ceo' ? 'selected' : ''}>${h(x.name)} · ${h(x.handle)}</option>`).join('')}</select></div>
            <div class="field"><label for="na-model">모델</label><select id="na-model" name="model">${MODELS.map(m => `<option value="${h(m)}">${h(m)}</option>`).join('')}</select></div>
            <div class="field"><label for="na-effort">추론 강도</label><select id="na-effort" name="effort">${EFFORTS.map(e => `<option ${e === 'medium' ? 'selected' : ''}>${e}</option>`).join('')}</select></div>
            <div class="field"><label for="na-persona">페르소나</label><textarea id="na-persona" name="persona" rows="2" placeholder="예: 계약 위험과 대안을 함께 적어요." data-fresh="1"></textarea></div>
            <p class="field-error" id="na-error" hidden></p>
            <button type="submit" class="btn">${icon('plus', 18)}<span>조언자 고용</span></button>
          </form>
        </details>
      </div>`;
  });
}

function renderOrgDetail(host) {
  const kids = id => S.ws.advisors.filter(a => a.reportsTo === id);
  const roots = S.ws.advisors.filter(a => !advisorById(a.reportsTo));
  const node = a => `<li>
    <button type="button" class="org-node" data-action="open-bot" data-id="${h(a.id)}">
      <span class="org-top"><b>${h(a.name)}</b><span class="meta">${h(a.handle)}</span></span>
      <span class="meta">${h(modelTag(a.model, a.effort))} · ${h(a.specialty || '')}</span>
      <span class="meta">협업 ${(a.collaboratesWith || []).map(handleOf).map(h).join(' ')}</span>
    </button>
    ${kids(a.id).length ? `<ul class="org-tree">${kids(a.id).map(node).join('')}</ul>` : ''}
  </li>`;
  host.innerHTML = `
    <header class="drawer-head">
      <div><p class="meta">운영자 아래 ${S.ws.advisors.length}명 · 눌러서 봇 설정과 스킬을 바꿀 수 있어요</p><h2 id="layer-title">조직도</h2></div>
      ${layerCloseBtn(host)}
    </header>
    <div class="drawer-body"><p class="org-root">이사회 (운영자)</p><ul class="org-tree">${roots.map(node).join('')}</ul></div>`;
}

/* ───────────── Settings (Detail Mode + 4-edge Dock + Theme + Density + Menu + App Font) ───────────── */
const DETAIL_MODES = [['sidebar', '사이드바'], ['popup', '팝업'], ['window', '새 창']];
const DOCKS = [['left', '왼쪽', 'dockLeft'], ['right', '오른쪽', 'dockRight'], ['bottom', '아래', 'dockBottom'], ['top', '위', 'dockTop']];
const FORMS = [['expanded', '넓게'], ['slim', '얇게'], ['compact', '컴팩트']];
const THEMES = [['bone', 'Bone 라이트'], ['obsidian', 'Obsidian 다크'], ['system', '시스템 자동']];
const DENSITIES = [['cozy', '여유'], ['standard', '표준'], ['dense', '고밀도']];

const segHtml = (action, list, cur, extra = () => '') => list.map(([id, label, ic]) =>
  `<button type="button" class="seg-btn" data-action="${action}" data-id="${id}" aria-pressed="${cur === id}" ${extra(id)}>${ic ? icon(ic, 18) : ''}<span>${h(label)}</span></button>`).join('');

function renderSettingsContent(host) {
  if (!host) return;
  const p = S.ws.prefs;
  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head">
        <div><p class="meta">바꾸는 즉시 반영되고 저장돼요</p><h2 id="settings-title">화면 설정</h2></div>
        ${layerCloseBtn(host, '설정 닫기')}
      </header>
      <div class="drawer-body">
        <section class="set" aria-labelledby="set-detail"><h3 class="sub-title" id="set-detail">상세 열기 방식</h3>
          <div class="seg" role="group" aria-labelledby="set-detail">${segHtml('detail-mode', DETAIL_MODES, p.detailMode, id => `data-testid="detail-mode-${id}"`)}</div>
          <p class="set-note">할 일 상세와 봇 설정을 누를 때 사이드바, 화면 가운데 팝업, 또는 독립 새 창으로 열어요.</p></section>
        <section class="set" aria-labelledby="set-dock"><h3 class="sub-title" id="set-dock">메뉴 위치</h3>
          <div class="seg seg-4" role="group" aria-labelledby="set-dock">${segHtml('dock', DOCKS, p.dock, id => `data-testid="nav-pos-${id}"`)}</div>
          <p class="set-note">폭이 768px보다 좁으면 왼쪽·오른쪽 메뉴는 아래 막대로 바뀌어요.</p></section>
        <section class="set" aria-labelledby="set-form"><h3 class="sub-title" id="set-form">메뉴 형태</h3>
          <div class="seg" role="group" aria-labelledby="set-form">${segHtml('form', FORMS, p.form)}</div></section>
        <section class="set" aria-labelledby="set-theme"><h3 class="sub-title" id="set-theme">테마</h3>
          <div class="seg" role="group" aria-labelledby="set-theme">${THEMES.map(([id, label]) => `<button type="button" class="seg-btn" data-action="theme" data-id="${id}" aria-pressed="${p.theme === id}"><span class="swatch swatch-${id}" aria-hidden="true"></span><span>${h(label)}</span></button>`).join('')}</div></section>
        <section class="set" aria-labelledby="set-density"><h3 class="sub-title" id="set-density">밀도</h3>
          <div class="seg" role="group" aria-labelledby="set-density">${segHtml('density', DENSITIES, p.density)}</div></section>
        ${IN_APP && S.appState.fonts?.length ? `<section class="set" aria-labelledby="set-app-view"><h3 class="sub-title" id="set-app-view">앱 글자 크기 · 글꼴</h3>
          <div class="size-row">
            <button type="button" class="btn" data-action="app-size" data-id="-10">작게</button>
            <span class="mono">${S.appState.size}%</span>
            <button type="button" class="btn" data-action="app-size" data-id="10">크게</button>
          </div>
          <div class="field"><label for="app-font">글꼴</label>
            <select id="app-font" data-change="app-font"><option value="">기본 글꼴</option>${S.appState.fonts.map(f => `<option value="${h(f.file)}" ${S.appState.font === f.file ? 'selected' : ''}>${h(f.name)}</option>`).join('')}</select>
          </div></section>` : ''}
        <section class="set" aria-labelledby="set-menu"><h3 class="sub-title" id="set-menu">메뉴 순서 · 숨김</h3>
          <ol class="list">${p.menuOrder.map((id, i, arr) => {
            const hidden = p.menuHidden.includes(id);
            const pinned = PINNED_MENUS.includes(id);
            return `<li class="li menu-row${hidden ? ' is-off' : ''}"><span class="li-main"><span>${h(MENU_LABEL[id])}</span>${pinned ? '<span class="meta">고정 메뉴</span>' : hidden ? '<span class="meta">숨김</span>' : ''}</span>
              <span class="menu-actions">
                <button type="button" class="icon-btn" data-action="menu-up" data-id="${id}" aria-label="${h(MENU_LABEL[id])} 위로" ${i === 0 ? 'aria-disabled="true"' : ''}>${icon('up', 18)}</button>
                <button type="button" class="icon-btn" data-action="menu-down" data-id="${id}" aria-label="${h(MENU_LABEL[id])} 아래로" ${i === arr.length - 1 ? 'aria-disabled="true"' : ''}>${icon('down', 18)}</button>
                <button type="button" class="icon-btn" data-action="menu-vis" data-id="${id}" aria-pressed="${!hidden}" aria-label="${h(MENU_LABEL[id])} ${hidden ? '보이기' : '숨기기'}" ${pinned ? 'aria-disabled="true"' : ''}>${icon(hidden ? 'eyeOff' : 'eye', 18)}</button>
              </span></li>`;
          }).join('')}</ol>
          <button type="button" class="btn btn-quiet" data-action="menu-reset">${icon('rotate', 18)}<span>기본값으로</span></button>
        </section>
        <a class="legacy-link" href="/legacy#t=${encodeURIComponent(AUTH_TOKEN)}">클래식 보드 열기 (/legacy)</a>
      </div>`;
  });
}

function switchRow(action, id, on, title, desc, locked = false) {
  return `<button type="button" class="switch-row" role="switch" aria-checked="${Boolean(on)}" data-action="${h(action)}" data-id="${h(id)}" ${locked ? 'aria-disabled="true"' : ''}>
    <span class="switch-text"><span>${h(title)}</span>${desc ? `<span class="meta">${h(desc)}</span>` : ''}</span><span class="switch" aria-hidden="true"></span></button>`;
}

/* ───────────── Full-Auto Goal Engine (#목표) ───────────── */
function appendGoalRoomMessage(msg) {
  const room = roomById(GOAL_ROOM_ID);
  if (!room) return;
  room.messages = room.messages || [];
  room.messages.push({ id: uid('gm'), from: 'bot', at: timeShort(), ...msg });
  if (room.messages.length > 80) room.messages.splice(0, room.messages.length - 80);
}

async function startAutoGoal(title, criteria = '') {
  const clean = String(title || '').trim();
  if (!clean) { toast('목표를 한 문장으로 적어 주세요.'); return; }
  let itemId = null;
  try {
    const res = await api('/api/items', { method: 'POST', body: { text: clean } });
    applyPayload(res);
    const created = [...S.items].reverse().find(it => !it.done && it.title === clean) || S.items[0];
    itemId = created?.id || null;
  } catch (err) {
    toast(`할 일 등록 실패: ${err.message}`);
  }
  const goal = createAutoGoalRecord({ itemId, title: clean, criteria });
  S.ws.autoGoals.unshift(goal);
  appendGoalRoomMessage({ advisorId: 'ceo', handoffTo: 'rnd', text: `목표 「${clean}」을(를) 등록했어요. 1차 전략·조사 → 2차 프로토타입까지 자동으로 진행한 뒤 승인을 요청할게요.` });
  persistWorkspace(true);
  renderAll();
  toast(`목표 「${clean}」을(를) 시작했어요.`);
}

async function stepAutoGoal(goalId, manual = false) {
  const goal = goalById(goalId);
  if (!goal || goal.stage === 'completed') return;
  if (goal.stage === 'prototype_gate') {
    if (manual) toast('프로토타입 보완·승인 단계예요. 승인 또는 보완 요청을 선택해 주세요.');
    return;
  }
  const res = advanceGoalStep(goal);
  if (!res.changed) return;
  if (res.event) appendGoalRoomMessage(res.event);
  if (res.stageChanged === 'prototype_gate') {
    if (goal.itemId) {
      S.artifacts.set(goal.itemId, { loading: false, error: '', data: { gate: 'prototype', file: `prototype-v${goal.revision}.md`, markdown: prototypePlan(goal), sha: '' } });
    }
    toast(`「${goal.title}」 프로토타입 v${goal.revision} 준비 완료 · 결정 함에서 승인해 주세요.`);
  }
  if (res.completed && goal.itemId) {
    const it = itemById(goal.itemId);
    if (it && !it.done) {
      try {
        const out = await api('/api/item', { method: 'POST', body: { op: 'done', id: it.id, version: it.version } });
        applyPayload(out);
      } catch { /* ignore */ }
    }
    toast(`목표 「${goal.title}」 완료! 구현·검증·출시·마케팅을 모두 마쳤어요.`);
  }
  persistWorkspace();
  renderAll();
}

async function handleGoalApprove(goalId) {
  const goal = goalById(goalId);
  if (!goal || goal.stage !== 'prototype_gate') return;
  const note = $(`#goal-fb-${CSS.escape(goalId)}`)?.value?.trim() || '';
  approvePrototypeAndLaunch(goal, note);
  if (goal.itemId) {
    const it = itemById(goal.itemId);
    if (it) {
      try {
        const out = await api('/api/item', { method: 'POST', body: { op: 'reply', id: it.id, version: it.version, text: `프로토타입 v${goal.revision} 승인 · 풀 자동 구현/출시/마케팅 시작${note ? ` (${note})` : ''}` } });
        applyPayload(out);
      } catch { /* ignore */ }
    }
  }
  appendGoalRoomMessage({ advisorId: 'it', handoffTo: 'qa', text: `프로토타입 v${goal.revision} 승인을 받았어요! 이제부터 완전 구현·검증·출시·마케팅까지 풀 자동으로 완료할게요.` });
  persistWorkspace(true);
  renderAll();
  toast('프로토타입을 승인했어요. 완전 구현·출시·마케팅을 풀 자동으로 진행해요.');
}

async function handleGoalRevise(goalId, feedback) {
  const goal = goalById(goalId);
  if (!goal || goal.stage !== 'prototype_gate') return;
  const text = String(feedback || '').trim() || '프로토타입 세부 동선과 표현을 보완해 주세요.';
  requestPrototypeRevision(goal, text);
  appendGoalRoomMessage({ advisorId: 'design', handoffTo: 'proto', text: `보완 요청을 받아 프로토타입 v${goal.revision} 작업을 시작해요: “${text}”` });
  persistWorkspace(true);
  renderAll();
  toast(`프로토타입 v${goal.revision} 보완 작업을 시작했어요.`);
}

/* ───────────── Mutations against Real sdlc-kit Server ───────────── */
async function submitDecompose(raw) {
  const text = String(raw || '').trim();
  const err = $('#decompose-error');
  if (!text) {
    if (err) { err.hidden = false; err.textContent = '맡길 일을 한 문장으로 적어 주세요.'; }
    $('#decompose-input')?.focus();
    return;
  }
  try {
    const res = await api('/api/items', { method: 'POST', body: { text } });
    applyPayload(res);
    const created = [...S.items].reverse().find(it => !it.done && it.title === text) || S.items[0];
    if (created) {
      const plan = decomposeGoal(text, S.ws.advisors);
      S.ws.plansByItemId[created.id] = plan;
      S.board.newIds.add(created.id);
      setTimeout(() => { S.board.newIds.delete(created.id); if (S.tab === 'board') renderBoard(); }, 2000);
      persistWorkspace(true);
      toast(`${plan.subtasks.length}개 작업으로 나눠 ${handleOf(plan.leadAdvisorId)}부터 시작했어요.`);
    }
    S.board.composer = false;
    if (S.tab !== 'board') setTab('board'); else renderBoard();
  } catch (e) {
    toast(`업무 등록 실패: ${e.message}`);
  }
}

async function sendItemOp(op, item, extra = {}) {
  const out = await api('/api/item', { method: 'POST', body: { op, id: item.id, version: item.version, ...extra } });
  applyPayload(out);
  return out;
}

async function ensureAsk(itemId) {
  const entry = S.asks.get(itemId) || { loaded: false, loading: false, streaming: false, engines: [], engine: '', messages: [], text: '', step: null, error: '', abort: null };
  if (entry.loading || entry.loaded) return entry;
  entry.loading = true;
  S.asks.set(itemId, entry);
  try {
    const info = await api(`/api/ask?id=${encodeURIComponent(itemId)}`);
    entry.loaded = true;
    entry.engines = Array.isArray(info.engines) ? info.engines : [];
    entry.engine = info.engine || entry.engines[0]?.id || '';
    if (!entry.streaming && Array.isArray(info.messages)) entry.messages = info.messages;
    if (info.error) entry.error = info.error;
  } catch (err) {
    entry.loaded = true;
    entry.error = err.message;
  } finally {
    entry.loading = false;
    S.asks.set(itemId, entry);
    if (S.tab === 'inbox' && S.inbox.id === itemId && S.inbox.mode === 'ask') renderInbox();
  }
  return entry;
}

async function askAi(item, question) {
  const entry = await ensureAsk(item.id);
  if (entry.streaming) return;
  const engine = entry.engine || entry.engines?.[0]?.id || 'claude';
  entry.messages = [...(entry.messages || []), { role: 'you', text: question }];
  entry.streaming = true;
  entry.text = '';
  entry.step = { kind: 'think' };
  entry.error = '';
  S.asks.set(item.id, entry);
  renderInbox();
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (AUTH_TOKEN) headers['X-Todo-Token'] = AUTH_TOKEN;
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: item.id, engine, text: question, lang: 'ko', detail: S.inbox.dev ? 'dev' : 'plain' }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `HTTP ${res.status}`);
    }
    const last = await readNdjsonStream(res, ev => {
      if (ev?.step) { entry.step = ev.step; if (S.tab === 'inbox' && S.inbox.id === item.id) renderInbox(); }
      else if (typeof ev?.text === 'string') { entry.text = ev.text; if (S.tab === 'inbox' && S.inbox.id === item.id) renderInbox(); }
    });
    if (last?.done && last.message) {
      entry.messages = [...entry.messages, last.message];
    } else if (last?.error) {
      entry.messages = entry.messages.slice(0, -1);
      entry.error = chatErrorText(last.error);
    }
  } catch (err) {
    entry.messages = entry.messages.slice(0, -1);
    entry.error = err.message;
  } finally {
    entry.streaming = false;
    entry.text = '';
    entry.step = null;
    S.asks.set(item.id, entry);
    if (S.tab === 'inbox' && S.inbox.id === item.id) renderInbox();
  }
}

/* ───────────── Master Render ───────────── */
function renderCurrentPanel() {
  if (WINDOW_KIND) { renderOpenDetail(); return; }
  if (S.tab === 'inbox') renderInbox();
  else if (S.tab === 'board') renderBoard();
  else if (S.tab === 'advisors') renderAdvisors();
  else if (S.tab === 'automation') renderAutomation();
  else if (S.tab === 'skills') renderSkills();
}

function renderAll() {
  if (WINDOW_KIND) {
    $('#shell').hidden = true;
    $('#standalone').hidden = false;
    renderOpenDetail();
    return;
  }
  renderNav();
  renderCurrentPanel();
  renderOpenDetail();
}

/* ───────────── Actions Map ───────────── */
const ACTIONS = {
  tab: el => setTab(el.dataset.id),
  'open-settings': () => {
    const dlg = $('#settings');
    if (dlg.open) { closeLayer(dlg); return; }
    renderSettingsContent(dlg);
    openLayer(dlg);
    dlg.querySelector('.drawer-close')?.focus();
  },
  'close-layer': el => closeLayer(el.closest('dialog')),
  'skip-main': () => { $('#main')?.focus(); },
  'open-ticket': (el, e) => { e.preventDefault(); openTicket(el.dataset.url || el.getAttribute('href')); },
  'open-task': el => openDetailLayer('task', el.dataset.id),
  'open-bot': el => openDetailLayer('bot', el.dataset.id || S.chat.advisorId),
  'open-org': () => openDetailLayer('org', ''),

  'detail-mode': el => { S.ws.prefs.detailMode = el.dataset.id; persistWorkspace(true); renderSettingsHost(); },
  dock: el => { S.ws.prefs.dock = el.dataset.id; persistWorkspace(true); renderNav(); renderSettingsHost(); },
  form: el => { S.ws.prefs.form = el.dataset.id; persistWorkspace(true); renderNav(); renderSettingsHost(); },
  theme: el => { S.ws.prefs.theme = el.dataset.id; persistWorkspace(true); renderSettingsHost(); },
  density: el => { S.ws.prefs.density = el.dataset.id; persistWorkspace(true); renderSettingsHost(); },
  'board-view': el => { S.ws.prefs.boardView = el.dataset.id; persistWorkspace(true); renderBoard(); },
  'app-size': el => {
    const [min, max] = S.appState.sizes || [80, 160];
    S.appState.size = Math.min(max, Math.max(min, (S.appState.size || 100) + Number(el.dataset.id)));
    root.style.fontSize = `${S.appState.size}%`;
    window.todoApp?.saveView?.(S.appState.size, S.appState.font || '').catch(() => {});
    renderSettingsHost();
  },
  'menu-up': el => moveMenu(el.dataset.id, -1),
  'menu-down': el => moveMenu(el.dataset.id, 1),
  'menu-vis': el => {
    const id = el.dataset.id;
    if (PINNED_MENUS.includes(id)) return;
    S.ws.prefs.menuHidden = S.ws.prefs.menuHidden.includes(id) ? S.ws.prefs.menuHidden.filter(x => x !== id) : [...S.ws.prefs.menuHidden, id];
    if (S.ws.prefs.menuHidden.includes(S.tab)) setTab(orderedMenu()[0] || 'inbox');
    persistWorkspace(true); renderNav(); renderSettingsHost();
  },
  'menu-reset': () => {
    S.ws.prefs = structuredClone({ ...DEFAULT_PREFS });
    persistWorkspace(true); renderAll();
    toast('화면 설정을 기본값으로 돌렸어요.');
  },

  /* Decision Inbox */
  'select-decision': el => {
    S.inbox.id = el.dataset.id;
    S.inbox.composerLine = null;
    const it = itemById(el.dataset.id);
    const ti = ticketInfoOf(it);
    if (ti) followTicket(ti.url);
    ensureArtifact(el.dataset.id);
    renderInbox();
  },
  'goto-decision': el => {
    S.inbox.id = el.dataset.id;
    S.inbox.composerLine = null;
    closeLayer(activeDetailDialog());
    setTab('inbox');
    $('#decision-q')?.focus({ preventScroll: true });
  },
  'dev-toggle': () => { S.inbox.dev = !S.inbox.dev; renderInbox(); },
  'ev-tab': el => { S.inbox.tab = el.dataset.id; S.inbox.composerLine = null; renderInbox(); },
  'inbox-mode': el => {
    S.inbox.mode = el.dataset.id;
    if (S.inbox.mode === 'ask' && S.inbox.id) void ensureAsk(S.inbox.id);
    renderInbox();
  },
  'approve-gate': async el => {
    const item = itemById(el.dataset.id);
    if (!item) return;
    const words = $('#approve-note')?.value?.trim() || '';
    try {
      const out = await api('/api/approve', { method: 'POST', body: { id: item.id, version: item.version, gate: el.dataset.gate, sha: el.dataset.sha, words } });
      applyPayload(out);
      toast('승인을 기록했어요.');
    } catch (err) { toast(`승인 실패: ${err.message}`); }
  },
  'pick-choice': async el => {
    const item = itemById(el.dataset.id);
    if (!item) return;
    try {
      await sendItemOp('reply', item, { text: el.dataset.opt });
      toast(`결정을 전달했어요 · ${el.dataset.opt}`);
    } catch (err) { toast(`전달 실패: ${err.message}`); }
  },
  'fix-item': async el => {
    const item = itemById(el.dataset.id);
    if (!item) return;
    try {
      const out = await sendItemOp('fix', item);
      toast(`수정 지시를 보냈어요${out.launch ? ` (${out.launch})` : ''}.`);
    } catch (err) { toast(`수정 요청 실패: ${err.message}`); }
  },
  'hold-item': el => {
    const id = el.dataset.id;
    if (!S.ws.heldItemIds.includes(id)) S.ws.heldItemIds.push(id);
    persistWorkspace(true); renderAll();
    toast('결정을 보류했어요.', { label: '되돌리기', run: () => { S.ws.heldItemIds = S.ws.heldItemIds.filter(x => x !== id); persistWorkspace(true); renderAll(); } });
  },
  'unhold-item': el => {
    S.ws.heldItemIds = S.ws.heldItemIds.filter(x => x !== el.dataset.id);
    S.inbox.id = el.dataset.id;
    persistWorkspace(true); renderAll();
  },
  'open-terminal': el => {
    window.todoApp?.openTerminal?.(el.dataset.id, el.dataset.cmd).then(ok => {
      toast(ok ? '터미널에 명령을 입력했어요.' : '이 환경에서는 터미널 열기를 지원하지 않아요.');
    }).catch(err => toast(`터미널 열기 실패: ${err?.message || err}`));
  },
  'exec-open': el => {
    const item = itemById(el.dataset.id);
    if (item && S.canExec && item.execPath && !item.execUnsupported) openRunConfirmDialog(item);
  },
  'exec-confirm': async el => {
    const snap = S.pendingExec;
    S.pendingExec = null;
    closeLayer($('#run-dialog'));
    if (!snap || snap.id !== el.dataset.id || !S.canExec || !snap.path) return;
    try {
      const out = await api('/api/exec', { method: 'POST', body: { id: snap.id, version: snap.version, path: snap.path } });
      applyPayload(out);
      toast(out.exec?.exitCode === 0 ? '명령이 정상 종료했어요.' : `명령 종료 코드: ${out.exec?.exitCode ?? '오류'}`);
    } catch (err) { toast(`명령 실행 실패: ${err.message}`); }
  },

  /* Plannotator */
  'pl-line': el => { const n = Number(el.dataset.id); S.inbox.composerLine = S.inbox.composerLine === n ? null : n; S.inbox.composerKind = 'comment'; renderInbox(); },
  'pl-kind': el => { const keep = $('#pl-text')?.value || ''; S.inbox.composerKind = el.dataset.id; renderInbox(); const ta = $('#pl-text'); if (ta) ta.value = keep; },
  'pl-cancel': () => { S.inbox.composerLine = null; renderInbox(); },
  'pl-remove': el => {
    const list = S.ws.annotationsByItemId[S.inbox.id] || [];
    S.ws.annotationsByItemId[S.inbox.id] = list.filter(a => a.id !== el.dataset.id);
    persistWorkspace(); renderInbox();
  },
  'copy-export': async () => {
    const text = $('#export-pre')?.textContent || '';
    try { await navigator.clipboard.writeText(text); toast('구조화 피드백을 복사했어요.'); }
    catch { toast('복사 권한이 없어요. 미리보기에서 직접 선택해 주세요.'); }
  },
  'send-annotations': async el => {
    const item = itemById(el.dataset.id);
    const anns = S.ws.annotationsByItemId[el.dataset.id] || [];
    if (!item || !anns.length) return;
    const art = S.artifacts.get(item.id)?.data;
    const lines = art?.markdown ? parseDoc(art.markdown) : [];
    const oneLine = replyLine({ file: art?.file, sha: art?.sha, lines, annotations: anns });
    const goal = goalForItem(item.id);
    if (goal && goal.stage === 'prototype_gate') {
      await handleGoalRevise(goal.id, oneLine);
      return;
    }
    try {
      await sendItemOp('reply', item, { text: oneLine });
      toast(`줄 의견 ${anns.length}개를 전달했어요.`);
    } catch (err) { toast(`전달 실패: ${err.message}`); }
  },

  /* Board & Task Detail */
  'phase-filter': el => {
    const id = el.dataset.id || 'all';
    S.board.phaseFilter = S.board.phaseFilter === id ? 'all' : id;
    renderBoard();
  },
  'kanban-group': el => {
    S.board.kanbanGroup = el.dataset.id === 'stage' ? 'stage' : 'status';
    renderBoard();
  },
  'new-task': () => {
    S.board.composer = !S.board.composer;
    renderBoard();
    if (S.board.composer) $('#decompose-input')?.focus();
  },
  preset: el => {
    const input = $('#decompose-input');
    if (input) input.value = DECOMPOSE_PRESETS[Number(el.dataset.id)] || '';
    submitDecompose(input?.value || '');
  },
  'select-sub': el => { S.layer.subId = el.dataset.id; renderOpenDetail(); },
  'sub-pause': el => mutateSub(el.dataset.id, s => { s.status = 'paused'; s.logTail.push(`[중지 ${timeShort()}] 운영자가 일시 중지했어요.`); }),
  'sub-resume': el => mutateSub(el.dataset.id, s => { s.status = 'working'; s.logTail.push(`[재개 ${timeShort()}] 작업을 다시 시작해요.`); }),
  'sub-advance': el => {
    const itemId = WINDOW_KIND === 'task' ? WINDOW_ID : S.layer.id;
    const goal = goalForItem(itemId);
    if (goal) { void stepAutoGoal(goal.id, true); return; }
    mutateSub(el.dataset.id, (s, list) => {
      s.status = 'done'; s.stepRatio = '3/3'; s.currentStep = '산출물 인계 완료';
      s.logTail.push(`[완료 ${timeShort()}] 단계를 마쳤어요.`);
      const next = list.find(x => x.status === 'queued');
      if (next) { next.status = 'working'; next.stepRatio = '1/3'; next.currentStep = `${next.title} 진행 중`; S.layer.subId = next.id; }
    });
  },
  'start-edit-title': () => { S.layer.editingTitle = true; renderOpenDetail(); $('#edit-title-input')?.focus(); },
  'cancel-edit-title': () => { S.layer.editingTitle = false; renderOpenDetail(); },
  'move-item': async el => {
    const it = itemById(el.dataset.id);
    if (it) { try { await sendItemOp('move', it, { delta: Number(el.dataset.opt) }); } catch (e) { toast(e.message); } }
  },
  'toggle-done': async el => {
    const it = itemById(el.dataset.id);
    if (it) { try { await sendItemOp(it.done ? 'undone' : 'done', it); toast(it.done ? '다시 열었어요.' : '완료로 표시했어요.'); } catch (e) { toast(e.message); } }
  },
  'delete-ask': el => { S.board.confirmDelete = el.dataset.id; renderOpenDetail(); },
  'delete-cancel': () => { S.board.confirmDelete = null; renderOpenDetail(); },
  'delete-confirm': async el => {
    const it = itemById(el.dataset.id);
    if (!it) return;
    try {
      S.board.confirmDelete = null;
      await sendItemOp('delete', it);
      if (WINDOW_KIND === 'task') window.close(); else closeLayer(activeDetailDialog());
      toast('항목을 삭제했어요.');
    } catch (e) { toast(`삭제 실패: ${e.message}`); }
  },

  /* Advisors & #목표 Full Auto */
  room: el => { S.chat.room = el.dataset.id; S.chat.dm = null; const r = roomById(el.dataset.id); if (r) r.unread = 0; renderRooms(); renderChat(); },
  dm: el => { S.chat.dm = el.dataset.id; S.chat.advisorId = el.dataset.id; renderRooms(); renderChat(); },
  'chat-stop': el => {
    const st = advisorChatState(el.dataset.id || currentThreadKey());
    if (st.abort) { st.abort.abort(); st.abort = null; }
  },
  'chat-retry': el => {
    const key = el.dataset.id || currentThreadKey();
    const st = advisorChatState(key);
    if (st.lastQuestion && !st.sending) void sendChat(st.lastQuestion, key);
  },
  'chat-reset-session': async el => {
    const key = el.dataset.id || currentThreadKey();
    const st = advisorChatState(key);
    if (st.sending) return;
    try {
      const out = await api('/api/advisor-chat', { method: 'POST', body: { op: 'reset-session', thread: key } });
      st.session = out.session || null;
      st.summary = '';
      st.error = '';
      renderChat();
      toast('새 세션을 시작했어요. 이전 대화 기록은 화면에 유지돼요.');
    } catch (err) {
      toast(`세션 초기화 실패: ${err.message}`);
    }
  },
  'full-auto-toggle': () => { S.ws.fullAutoMode = !S.ws.fullAutoMode; persistWorkspace(true); renderChat(); toast(S.ws.fullAutoMode ? '풀 자동 모드를 켰어요.' : '풀 자동 모드를 껐어요.'); },
  'goal-step': el => stepAutoGoal(el.dataset.id, true),
  'goal-pause': el => {
    const g = goalById(el.dataset.id);
    if (!g) return;
    g.status = g.status === 'paused' ? 'running' : 'paused';
    persistWorkspace(true); renderAll();
  },
  'goal-approve': el => handleGoalApprove(el.dataset.id),
  'goal-revise': el => {
    const fb = $(`#goal-fb-${CSS.escape(el.dataset.id)}`)?.value || '';
    handleGoalRevise(el.dataset.id, fb);
  },
  'goal-revise-inbox': el => {
    const fb = $('#inbox-reply-input')?.value || '';
    handleGoalRevise(el.dataset.id, fb);
  },
  'mention-pick': el => {
    const input = $('#chat-input');
    if (!input) return;
    const caret = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, caret).replace(/@[\w-]*$/, el.dataset.id + ' ');
    input.value = before + input.value.slice(caret);
    input.focus();
    updateMentionUi(input);
  },
  'thread-to-task': () => {
    const th = currentThread();
    const list = mergedThreadMessages(th, advisorChatState(currentThreadKey()));
    const last = [...list].reverse().find(m => m.from === 'me') || list[list.length - 1];
    const body = (last?.text || th.purpose || th.name).replace(/@[\w-]+\s*/g, '').replace(/\s+/g, ' ').trim();
    submitDecompose(`${th.name} 논의: ${body}`.replace(/\s+/g, ' ').slice(0, 90));
  },
  effort: el => {
    const a = advisorById(S.chat.advisorId);
    if (!a) return;
    a.effort = el.dataset.id;
    persistWorkspace(true); renderOpenDetail();
    toast(`${a.handle} 추론 강도를 ${a.effort}로 바꿨어요.`);
  },
  'adv-common': el => {
    const a = advisorById(S.chat.advisorId);
    const s = S.ws.commonSkills.find(x => x.id === el.dataset.id);
    if (!a || !s || s.locked) return;
    a.commonSkillOverrides = a.commonSkillOverrides || {};
    const next = !(a.commonSkillOverrides[s.id] ?? s.enabled);
    if (next === s.enabled) delete a.commonSkillOverrides[s.id]; else a.commonSkillOverrides[s.id] = next;
    persistWorkspace(true); renderOpenDetail();
  },
  'adv-role': el => {
    const s = advisorById(S.chat.advisorId)?.roleSkills?.find(x => x.id === el.dataset.id);
    if (s) { s.enabled = !s.enabled; persistWorkspace(true); renderOpenDetail(); }
  },
  'adv-skill-add': () => {
    const input = $('#adv-skill-new');
    const name = input?.value?.trim();
    const a = advisorById(S.chat.advisorId);
    if (!a || !name) { toast('스킬 이름을 적어 주세요.'); return; }
    a.roleSkills = a.roleSkills || [];
    a.roleSkills.push({ id: `${a.id}-${uid('sk')}`, name, desc: `${a.name} 전용 스킬이에요.`, enabled: true });
    input.value = '';
    persistWorkspace(true); renderOpenDetail();
    toast(`${a.handle}에 「${name}」 스킬을 추가했어요.`);
  },

  /* Automation & Skills */
  'judge-toggle': () => { S.ws.judgeMode = S.ws.judgeMode === 'on' ? 'off' : 'on'; persistWorkspace(true); renderAutomation(); },
  'auto-view': el => { S.autoView = el.dataset.id; renderAutomation(); },
  'job-toggle': el => {
    const j = S.ws.schedules.find(x => x.id === el.dataset.id);
    if (j) { j.enabled = !j.enabled; persistWorkspace(true); renderAutomation(); }
  },
  'job-run': el => {
    const j = S.ws.schedules.find(x => x.id === el.dataset.id);
    if (j) { j.lastRequestedAt = timeShort(); persistWorkspace(true); renderAutomation(); toast(`${j.name} 실행을 요청했어요.`); }
  },
  'skill-view': el => { S.skills.view = el.dataset.id; renderSkills(); },
  'common-toggle': el => {
    const s = S.ws.commonSkills.find(x => x.id === el.dataset.id);
    if (s && !s.locked) { s.enabled = !s.enabled; persistWorkspace(true); renderSkills(); }
  },
  'role-toggle': el => {
    for (const a of S.ws.advisors) {
      const s = a.roleSkills?.find(x => x.id === el.dataset.id);
      if (s) { s.enabled = !s.enabled; persistWorkspace(true); renderSkills(); break; }
    }
  },
};

function moveMenu(id, delta) {
  const o = [...S.ws.prefs.menuOrder];
  const i = o.indexOf(id), j = i + delta;
  if (i < 0 || j < 0 || j >= o.length) return;
  [o[i], o[j]] = [o[j], o[i]];
  S.ws.prefs.menuOrder = o;
  persistWorkspace(true); renderNav(); renderSettingsHost();
}

function mutateSub(subId, fn) {
  const itemId = WINDOW_KIND === 'task' ? WINDOW_ID : S.layer.id;
  const plan = S.ws.plansByItemId[itemId];
  const goal = goalForItem(itemId);
  const list = goal?.subtasks || plan?.subtasks || [];
  const sub = list.find(s => s.id === subId);
  if (!sub) return;
  fn(sub, list);
  persistWorkspace(true);
  renderAll();
}

function updateMentionUi(input) {
  const suggest = $('#suggest'), handoff = $('#handoff');
  if (!suggest || !handoff) return;
  const before = input.value.slice(0, input.selectionStart ?? input.value.length);
  const token = /(?:^|\s)@([\w-]*)$/.exec(before);
  if (token) {
    const q = token[1].toLowerCase();
    const list = S.ws.advisors.filter(a => a.id.startsWith(q) || a.name.toLowerCase().includes(q)).slice(0, 6);
    suggest.innerHTML = list.map(a => `<button type="button" class="chip" data-action="mention-pick" data-id="${h(a.handle)}">${h(a.handle)} <span class="muted">${h(a.name)}</span></button>`).join('');
    suggest.hidden = !list.length;
  } else suggest.hidden = true;
  const handles = [...input.value.matchAll(/(?:^|[^\w.@+-])(@[\w-]+)/g)].map(m => m[1].toLowerCase());
  const woken = [...new Set(handles)].map(x => S.ws.advisors.find(a => a.handle.toLowerCase() === x)).filter(Boolean);
  handoff.hidden = !woken.length;
  handoff.textContent = woken.length ? `보내면 ${woken.map(a => a.handle).join(', ')}만 답해요.` : '';
}

function advisorPayloadFor(a) {
  const roleSkills = (a.roleSkills || []).filter(s => s.enabled).map(s => s.name);
  const commonSkills = (S.ws.commonSkills || []).filter(s => (a.commonSkillOverrides?.[s.id] ?? s.enabled)).map(s => s.name);
  return {
    id: a.id, name: a.name, handle: a.handle, division: a.division,
    model: a.model, effort: a.effort, specialty: a.specialty, persona: a.persona,
    skills: [...roleSkills, ...commonSkills].slice(0, 12),
  };
}

function boardSummaryForChat() {
  const open = S.items.filter(i => !i.done);
  const pending = decisionItems();
  return {
    open: open.length,
    decisions: pending.length,
    blocked: open.filter(i => i.status === 'blocked').length,
    working: workingCount(),
    top: pending.slice(0, 5).map(i => `${ticketOf(i) ? `[${ticketOf(i)}] ` : ''}${i.title}`),
  };
}

async function sendChat(raw, explicitKey = '') {
  const text = String(raw || '').trim();
  const key = explicitKey || currentThreadKey();
  const st = advisorChatState(key);
  if (!text || st.sending) return;
  const th = currentThread();
  const input = $('#chat-input');
  if (input && !explicitKey) { input.value = ''; updateMentionUi(input); }

  const abort = new AbortController();
  st.sending = true;
  st.abort = abort;
  st.error = '';
  st.lastQuestion = text;
  st.pendingUser = { id: uid('me'), from: 'me', text, at: timeShort() };
  st.liveReplies = [];
  st.activeSpeaker = { advisorId: th.dm ? th.id : (th.members?.[0] || 'ceo'), name: '조언자 연결 중', handle: '', engine: st.engineOverride || '', engineLabel: 'CLI 준비 중', model: '', text: '', step: { kind: 'think' } };
  if (S.tab === 'advisors' && currentThreadKey() === key) renderChat();

  const body = {
    thread: key,
    threadName: th.name,
    threadPurpose: th.purpose,
    text,
    lang: 'ko',
    engine: st.engineOverride || '',
    advisors: S.ws.advisors.map(advisorPayloadFor),
    members: th.members || [],
    dmAdvisorId: th.dm ? th.id : '',
    boardSummary: boardSummaryForChat(),
  };

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (AUTH_TOKEN) headers['X-Todo-Token'] = AUTH_TOKEN;
    const res = await fetch('/api/advisor-chat', { method: 'POST', headers, body: JSON.stringify(body), signal: abort.signal });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw { code: errJson.code || 'engine', detail: errJson.error || `HTTP ${res.status}` };
    }
    const last = await readNdjsonStream(res, ev => {
      if (ev?.speaker) {
        st.activeSpeaker = { ...ev.speaker, text: '', step: { kind: 'think' } };
      } else if (ev?.step && st.activeSpeaker) {
        st.activeSpeaker.step = ev.step;
      } else if (typeof ev?.text === 'string' && st.activeSpeaker) {
        st.activeSpeaker.text = ev.text;
      } else if (ev?.message) {
        st.liveReplies = [...st.liveReplies, ev.message];
        st.activeSpeaker = null;
      }
      if (S.tab === 'advisors' && currentThreadKey() === key) renderChat();
    });
    if (last?.done) {
      if (Array.isArray(last.messages)) st.messages = last.messages;
      if (last.session) st.session = last.session;
      if (typeof last.summary === 'string') st.summary = last.summary;
      st.loaded = true;
      st.lastQuestion = '';
    } else if (last?.error) {
      st.error = chatErrorText(last.error);
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      st.error = '응답을 중지했어요.';
    } else {
      st.error = chatErrorText(err);
    }
  } finally {
    const partialSaved = !st.loaded || (st.liveReplies.length > 0 && Boolean(st.error));
    if (st.liveReplies.length > 0 && st.error) st.lastQuestion = '';
    st.sending = false;
    st.abort = null;
    st.pendingUser = null;
    st.liveReplies = [];
    st.activeSpeaker = null;
    if (partialSaved) void ensureAdvisorChat(key, true);
    if (S.tab === 'advisors' && currentThreadKey() === key) renderChat();
  }
}

/* ───────────── Event Delegation ───────────── */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) {
    if (e.target instanceof HTMLDialogElement) {
      const r = e.target.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeLayer(e.target);
    }
    return;
  }
  if (el.getAttribute('aria-disabled') === 'true') return;
  const fn = ACTIONS[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el, e); }
});

document.addEventListener('keydown', e => {
  // 'T' shortcut opens active ticket popup outside editable inputs
  if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const tag = document.activeElement?.tagName;
    if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) && !document.activeElement?.isContentEditable) {
      const activeId = (WINDOW_KIND === 'task' ? WINDOW_ID : null) || (S.layer.kind === 'task' && activeDetailDialog() ? S.layer.id : null) || (S.tab === 'inbox' ? S.inbox.id : null);
      const ti = ticketInfoOf(itemById(activeId));
      if (ti) { e.preventDefault(); openTicket(ti.url); return; }
    }
  }
  if (e.key === 'Enter') {
    const el = e.target.closest?.('[data-enter]');
    if (!el || e.isComposing || e.keyCode === 229) return;
    if (el.tagName === 'TEXTAREA' && e.shiftKey) return;
    e.preventDefault();
    if (el.dataset.enter === 'adv-skill') { ACTIONS['adv-skill-add'](); return; }
    el.form?.requestSubmit();
  }
  const tab = e.target.closest?.('[role="tab"]');
  if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
    const tabs = $$('[role="tab"]', tab.parentElement);
    let i = tabs.indexOf(tab);
    i = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    ACTIONS[tabs[i].dataset.action]?.(tabs[i]);
    tabs[i].focus();
  }
});

document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  switch (form.dataset.form) {
    case 'decompose': await submitDecompose($('#decompose-input')?.value); break;
    case 'auto-goal': {
      const data = Object.fromEntries(new FormData(form));
      await startAutoGoal(data.title, data.criteria);
      form.reset();
      break;
    }
    case 'inbox-reply': {
      const input = $('#inbox-reply-input');
      const text = input?.value?.trim();
      const it = itemById(form.dataset.id);
      if (!text || !it) return;
      try {
        await sendItemOp('reply', it, { text });
        input.value = '';
        toast('답변을 전달했어요.');
      } catch (err) { toast(`전달 실패: ${err.message}`); }
      break;
    }
    case 'inbox-ask': {
      const input = $('#inbox-ask-input');
      const text = input?.value?.trim();
      const it = itemById(form.dataset.id);
      if (!text || !it) return;
      input.value = '';
      await askAi(it, text);
      break;
    }
    case 'pl-annotate': {
      const ta = $('#pl-text');
      const text = ta?.value?.trim() || '';
      const lineNo = Number(form.dataset.id);
      const kind = S.inbox.composerKind;
      if (!text && kind !== 'strike') { toast('의견 내용을 적어 주세요.'); ta?.focus(); return; }
      const list = (S.ws.annotationsByItemId[S.inbox.id] ||= []);
      list.push({ id: uid('ann'), lineNo, kind, text: text || '이 줄은 이번 범위에서 빼 주세요.' });
      S.inbox.composerLine = null;
      persistWorkspace(); renderInbox();
      toast(`${lineNo}행에 의견을 남겼어요.`);
      break;
    }
    case 'sub-instruct': {
      const input = $('#sub-instruct-input');
      const text = input?.value?.trim();
      if (!text) return;
      mutateSub(form.dataset.id, s => { s.logTail.push(`[운영자 ${timeShort()}] ${text}`); });
      input.value = '';
      break;
    }
    case 'save-memo': {
      const text = $('#task-memo')?.value ?? '';
      const id = form.dataset.id;
      if (window.todoApp?.saveMemo) {
        try { await window.todoApp.saveMemo(id, text); S.appState.memos[id] = text; toast('메모를 저장했어요.'); }
        catch (err) { toast(`메모 저장 실패: ${err?.message || err}`); }
      } else {
        S.ws.memosByItemId = S.ws.memosByItemId || {};
        if (text.trim()) S.ws.memosByItemId[id] = text; else delete S.ws.memosByItemId[id];
        persistWorkspace(true);
        toast('메모를 저장했어요.');
      }
      break;
    }
    case 'edit-title': {
      const it = itemById(form.dataset.id);
      const title = $('#edit-title-input')?.value?.trim();
      if (it && title) {
        try { await sendItemOp('edit', it, { title }); S.layer.editingTitle = false; renderOpenDetail(); toast('제목을 바꿨어요.'); }
        catch (err) { toast(`제목 수정 실패: ${err.message}`); }
      }
      break;
    }
    case 'chat': sendChat($('#chat-input')?.value); break;
    case 'advisor-new': {
      const d = Object.fromEntries(new FormData(form));
      const id = String(d.id || '').trim().toLowerCase();
      const name = String(d.name || '').trim();
      const err = $('#na-error');
      const msg = !/^[a-z][a-z0-9-]{1,15}$/.test(id) ? '호출 이름은 영문 소문자로 시작하는 2~16자예요.' : advisorById(id) ? `@${id}은(는) 이미 있어요.` : !name ? '이름을 적어 주세요.' : '';
      if (msg) { if (err) { err.hidden = false; err.textContent = msg; } return; }
      S.ws.advisors.push({
        id, name, handle: '@' + id, division: d.division, reportsTo: d.reportsTo, collaboratesWith: [d.reportsTo],
        model: d.model, effort: d.effort, specialty: name, persona: String(d.persona || '').trim() || '완료 조건부터 확인해요.',
        budgetCapUsd: 60, commonSkillOverrides: {}, roleSkills: [],
      });
      S.chat.advisorId = id;
      if (S.layer.kind === 'bot') S.layer.id = id;
      S.open.delete('hire');
      persistWorkspace(true); renderAll();
      toast(`@${id} 조언자를 고용했어요.`);
      break;
    }
    case 'skill-add': {
      const d = Object.fromEntries(new FormData(form));
      const a = advisorById(d.advisorId);
      const name = String(d.name || '').trim();
      if (!a || !name) { toast('스킬 이름을 적어 주세요.'); return; }
      a.roleSkills = a.roleSkills || [];
      a.roleSkills.push({ id: `${a.id}-${uid('sk')}`, name, desc: String(d.desc || '').trim() || `${a.name} 전용 스킬이에요.`, enabled: true });
      S.skills.view = 'role'; S.skills.bot = a.id; S.open.delete('skill-add');
      persistWorkspace(true); renderSkills();
      toast(`${a.handle}에 「${name}」 스킬을 추가했어요.`);
      break;
    }
    default: break;
  }
});

document.addEventListener('input', e => {
  S.lastTypingAt = Date.now();
  if (e.target.id === 'chat-input') updateMentionUi(e.target);
  if (e.target.id === 'decompose-input') { const err = $('#decompose-error'); if (err) err.hidden = true; }
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.change === 'chat-engine') {
    const st = advisorChatState(t.dataset.thread || currentThreadKey());
    st.engineOverride = t.value || '';
    renderChat();
    return;
  }
  if (t.dataset.change === 'bot-pick') {
    S.chat.advisorId = t.value;
    if (S.layer.kind === 'bot') S.layer.id = t.value;
    renderOpenDetail();
    return;
  }
  if (t.dataset.change === 'skill-bot') { S.skills.bot = t.value; renderSkills(); return; }
  if (t.dataset.change === 'app-font') {
    S.appState.font = t.value;
    window.todoApp?.saveView?.(S.appState.size || 100, S.appState.font).catch(() => {});
    return;
  }
  const form = t.closest('[data-form="advisor"]');
  const a = form && advisorById(form.dataset.id);
  if (!a) return;
  if (t.name === 'name' && t.value.trim()) a.name = t.value.trim();
  if (t.name === 'model') a.model = t.value;
  if (t.name === 'budgetCapUsd') a.budgetCapUsd = Math.max(0, Number(t.value) || 0);
  if (t.name === 'persona' && t.value.trim()) a.persona = t.value.trim();
  persistWorkspace(true); renderAll();
});

document.addEventListener('toggle', e => {
  const key = e.target.dataset?.keep;
  if (!key) return;
  if (e.target.open) S.open.add(key); else S.open.delete(key);
}, true);

for (const dlg of $$('dialog')) {
  dlg.addEventListener('cancel', e => { e.preventDefault(); closeLayer(dlg); });
}

if (CHANNEL) {
  CHANNEL.addEventListener('message', e => {
    if (e.data?.type === 'workspace-updated') void loadWorkspace(true);
  });
}

/* ───────────── Tauri Desktop Shell Hooks (carry / busy / askQuit / sendHeld) ───────────── */
globalThis.todoPage = {
  carry: () => ({ idle: Date.now() - S.lastTypingAt, list: {}, board: {}, memos: {} }),
  busy: () => Boolean($('#inbox-reply-input')?.value?.trim() || $('#chat-input')?.value?.trim() || [...S.advisorChats.values()].some(c => c.sending)),
  askQuit: () => false,
  sendHeld: () => {},
};

/* ───────────── Full-Auto Background Stepper (respects prototype_gate strictly) ───────────── */
setInterval(() => {
  if (WINDOW_KIND || !S.ws.fullAutoMode) return;
  const active = S.ws.autoGoals.find(g => g.fullAuto && g.status === 'running' && g.stage !== 'prototype_gate' && g.stage !== 'completed');
  if (active) void stepAutoGoal(active.id, false);
}, 6000);

/* ───────────── Bootstrap ───────────── */
async function boot() {
  if (window.todoApp?.state) {
    try {
      const st = await window.todoApp.state();
      if (st) {
        S.appState = { ...S.appState, ...st };
        if (st.size) root.style.fontSize = `${st.size}%`;
      }
    } catch { /* ignore */ }
  }
  await loadWorkspace(true);
  connectEvents();
  try {
    const initial = await api('/api/items');
    applyPayload(initial);
  } catch { /* EventSource will populate */ }
}

void boot();
