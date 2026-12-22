// Unified SDLC Workspace (Quiet Monolith · Bone Light default)
// Connects the approved Quiet Monolith UI to real sdlc-kit APIs (/events, /api/items, /api/feed,
// /api/artifact, /api/evidence, /api/item, /api/approve, /api/exec, /api/ask, /api/workspace)
// and the Tauri desktop bridge (window.todoApp). Strict CSP: zero inline styles or scripts.
import {
  MENU_IDS, PINNED_MENUS, MENU_ICON, ADVISORS, COMMON_SKILLS, SCHEDULES,
  MODELS, MODEL_SHORT, currentModel, PROVIDERS, EFFORTS,
  DEFAULT_PREFS, PREF_CHOICES, THEME_SCHEMES, GOAL_ROOM_ID, ROOMS, DECOMPOSE_PRESETS,
  GOAL_TRACK, AUTO_STAGES, stageById, defaultState,
  requestPrototypeRevision, approvePrototypeAndLaunch, prototypePlan,
  decomposeGoal, DEFAULT_JUDGE_POLICY, JUDGE_POLICY_SWITCHES, JUDGE_CONFIDENCE_RANGE,
} from './defaults.js';
import {
  t, normalizeLang, LANG_CHOICES, LANG_LABELS,
  EN_ROOMS, EN_ADVISORS, EN_PRESETS, EN_COMMON_SKILLS, EN_SCHEDULES, EN_GOAL_STAGES,
} from './i18n.js';
import { icon } from './icons.js';
import { factoryView } from './factory-view.mjs';
import { isProjectPath } from './defaults.js';
import { parseDoc, viewerHtml, exportMarkdown, replyLine } from './plannotator.js';
import {
  buildDecisionModel, sortRunsNewestFirst, kitStaleInfo, criticalAlerts, findLiveJudgeItem,
  normalizeFeedJudge, normalizeFeedDiscoveries, judgeVerdictsForKey, filterJudgeVerdicts, JUDGE_FILTERS,
  normalizeFeedFlags, formatFactoryFlagCommand,
  normalizeJudgePolicy, formatJudgePolicyCommand, judgePoliciesMatch,
  sortTasksByPriority, sortDoneNewestFirst, normalizeFeedJobs, formatRunJobCommand, isJobRunnable,
  assessFeedFreshness, buildJobObservability, humanizeJobSummary, jobMatchesFilter, JOB_FILTERS,
  cleanDecisionTitle, FACTORY_FIX_TAG_RX,
  LANES_RANGE, normalizeHostTelemetry, normalizeParallelLanes, formatLanesCommand, evaluateLanesLoad,
  collectEvidenceItems, stripAtAGlanceEvidenceLine,
  suggestionPrompt, isSuggestionPrompt, latestSuggestion, suggestionValue, promptAsks, aiLink,
  hasReplyPlaceholder, analyzeReplyLoop,
} from './decision-view.mjs';
import { renderMarkdown, addCopyButtons } from './markdown.js';
import { gateOf, statusOf, ticketOf, feedEntryOf, displayCommand, shellWord, visibleText } from '../status.mjs';

/* ───────────── Utilities & Localization ───────────── */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const h = value => String(value ?? '').replace(/[&<>"']/g, ch => ESC[ch]);
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const uid = (() => { let n = 0; return p => `${p}-${Date.now().toString(36)}-${++n}`; })();
const modelTag = (model, effort) => `${MODEL_SHORT[model] || model || 'Opus 5.6'} ${effort || 'medium'}`;
const isHttp = url => typeof url === 'string' && /^https?:\/\//i.test(url.trim());
const timeShort = (date = new Date()) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
const SUB_TONE = { working: 'live', blocked: 'risk', paused: 'warn' };

const L = () => normalizeLang(S.ws?.prefs?.lang);
const tr = (key, vars) => t(L(), key, vars);
const menuLabel = id => tr(`menu.${id}`);
const phaseLabelOf = p => tr(`phase.${p}`);
const subStatusLabel = s => tr(`sub.${s}`);

const DEFAULT_ADVISOR_MAP = new Map(ADVISORS.map(a => [a.id, a]));
const DEFAULT_ROOM_MAP = new Map(ROOMS.map(r => [r.id, r]));
const DEFAULT_COMMON_MAP = new Map(COMMON_SKILLS.map(s => [s.id, s]));
const DEFAULT_SCHED_MAP = new Map(SCHEDULES.map(j => [j.id, j]));

function advName(a) {
  if (!a) return '';
  const def = DEFAULT_ADVISOR_MAP.get(a.id);
  if (L() === 'en' && EN_ADVISORS[a.id] && (!def || a.name === def.name)) return EN_ADVISORS[a.id].name;
  return a.name;
}
function advSpec(a) {
  if (!a) return '';
  const def = DEFAULT_ADVISOR_MAP.get(a.id);
  if (L() === 'en' && EN_ADVISORS[a.id] && (!def || a.specialty === def.specialty)) return EN_ADVISORS[a.id].specialty;
  return a.specialty || '';
}
function advDiv(a) {
  if (!a) return '';
  const def = DEFAULT_ADVISOR_MAP.get(a.id);
  if (L() === 'en' && EN_ADVISORS[a.id] && (!def || a.division === def.division)) return EN_ADVISORS[a.id].division;
  return a.division || '';
}
function roomDisplay(r) {
  if (!r) return { name: '', purpose: '' };
  const def = DEFAULT_ROOM_MAP.get(r.id);
  const en = EN_ROOMS[r.id];
  if (L() === 'en' && en) {
    return {
      name: !def || r.name === def.name ? en.name : r.name,
      purpose: !def || r.purpose === def.purpose || r.purpose === '우선순위와 예산을 조율해요.' ? en.purpose : r.purpose,
    };
  }
  return { name: r.name, purpose: r.purpose };
}
function commonSkillDisplay(s) {
  const def = DEFAULT_COMMON_MAP.get(s.id);
  const en = EN_COMMON_SKILLS[s.id];
  if (L() === 'en' && en && (!def || s.name === def.name)) return { name: en.name, summary: en.summary };
  return { name: s.name, summary: s.summary };
}
const LEGACY_SCHED_NAMES = {
  'worker-tick': ['워커 틱', 'Worker tick'],
  ratchet: ['일일 메트릭 래칫 점검', 'Daily metric ratchet check'],
  quota: ['구독 한도 폴링', 'Subscription quota poll'],
  'todo-worker': ['할 일 워커', 'To-do worker'],
};
function schedDisplay(j) {
  const def = DEFAULT_SCHED_MAP.get(j.id);
  const en = EN_SCHEDULES[j.id];
  const isDefaultName = !def || j.name === def.name || (LEGACY_SCHED_NAMES[j.id] || []).includes(j.name);
  if (L() === 'en' && en && isDefaultName) return { name: en.name, cadence: en.cadence, desc: en.desc || '' };
  if (def && isDefaultName) return { name: def.name, cadence: j.cadence, desc: def.desc || '' };
  return { name: j.name, cadence: j.cadence, desc: j.desc || '' };
}
function stageDisplay(id) {
  const st = stageById(id);
  const en = EN_GOAL_STAGES[st.id];
  if (L() === 'en' && en) return { ...st, label: en.label, shortLabel: en.shortLabel, mode: en.mode, who: en.who };
  return st;
}
function activePresets() { return L() === 'en' ? EN_PRESETS : DECOMPOSE_PRESETS; }

function fmtTokens(n) {
  if (n == null || Number.isNaN(Number(n))) return tr('inbox.notCollected');
  const v = Number(n);
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k';
  return String(v);
}
const fmtCost = v => (v == null || Number.isNaN(Number(v)) ? tr('inbox.metrics.noCost') : '$' + Number(v).toFixed(2));
const parseRatio = text => { const [a, b] = String(text || '0/3').split('/').map(Number); return [a || 0, Math.max(1, b || 3)]; };

const COPY_OPTS = {
  t: k => ({ 'copy.label': tr('copy'), 'copy.done': tr('copied'), 'copy.failed': tr('copy.failed') }[k] || k),
  announce: msg => toast(msg),
};

async function copyCommandText(cmd, { silent = false } = {}) {
  const text = String(cmd || '');
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    if (!silent) toast(tr('cmd.copied'));
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.className = 'vh';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!silent) toast(ok ? tr('cmd.copied') : tr('toast.copyBlocked'));
      return ok;
    } catch {
      if (!silent) toast(tr('toast.copyBlocked'));
      return false;
    }
  }
}

// Extract an explicit command snippet embedded in a waiting note (read-only Copy button only; never sent to open_terminal).
function embeddedCommandOf(item) {
  if (!item || item.run || item.exec) return '';
  const src = String(item.waiting || item.error || '');
  const backtick = src.match(/`([^`\r\n]{4,240})`/);
  if (backtick) {
    const cand = backtick[1].trim();
    if (/^(?:[a-z0-9_./~-]+(?:\s+|$))/i.test(cand) && (/\s/.test(cand) || /[/.~-]/.test(cand))) return cand;
  }
  const openCmd = src.match(/\b((?:open -a Terminal|bash|sh|ssh|kubectl|npm|npx|git|gh|vpn|ncvpn|tailscale)\s+[^\r\n]{2,180})/);
  if (openCmd) return openCmd[1].trim();
  return '';
}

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
  kit: null,
  dismissedAlerts: new Set(),
  pendingCarry: null,
  carriedDrafts: { replyById: new Map(), askById: new Map(), followById: new Map(), add: '', chat: '', proto: '' },
  feed: null,
  feedError: '',
  workspaceUpdatedAt: null,
  advisorBriefsUpdatedAt: null, // server revision of todo-advisors/briefs.json; a change means another writer touched it
  wikiUpdatedAt: null, // server revision of the project wiki; a change refreshes an open, clean wiki view
  wsReadOnlyError: '',
  pendingExec: null, // frozen { id, version, path } while #run-dialog is open
  evidenceBlobs: new Map(), // "itemId::src" -> blob URL
  evidenceFetches: new Map(), // "itemId::src" -> in-flight Promise<blob URL>
  lightbox: { items: [], index: 0, zoom: false },
  tabScroll: {}, // main tab id -> #main scrollTop when the user left it
  hermesProfiles: [],
  quotas: [],
  ws: defaultState(),
  appState: { memos: {}, size: 100, sizes: [80, 160], font: '', fonts: [], terminal: false, follows: false },
  artifacts: new Map(), // itemId -> { loading, error, data }
  asks: new Map(), // itemId -> { loaded, loading, streaming, engines, engine, messages, text, step, error, abort }
  advisorChats: new Map(), // threadKey -> { loaded, loading, engines, engineOverride, off, loadError, messages, session, summary, sending, abort, pendingUser, liveReplies, activeSpeaker, error, lastQuestion }
  prototypeStatus: new Map(),
  prototypeRetries: new Set(),
  inbox: { id: '', dev: false, tab: 'overview', mode: 'reply', composerLine: null, composerKind: 'comment', goalFeedback: '' },
  board: { composer: false, newIds: new Set(), confirmDelete: null, phaseFilter: 'all', kanbanGroup: 'status' },
  layer: { kind: '', id: '', subId: '', confirmPause: null, editingTitle: false },
  chat: { room: GOAL_ROOM_ID, dm: null, advisorId: WINDOW_KIND === 'bot' && WINDOW_ID ? WINDOW_ID : 'ceo' },
  autoView: 'jobs',
  jobRuns: new Set(), // job ids whose manual run request is in flight
  jobOpener: null, // { key, id }: data-testid of the control that opened the job history layer, for focus return
  jobFilter: 'all', // Automation → Scheduled jobs status filter (JOB_FILTERS)
  feedRefreshing: false,
  judgeFilter: 'all',
  judgeDraft: null, // unsaved Settings edits to S.ws.judgePolicy; null when Settings shows the saved policy
  host: null, // normalized CPU/memory telemetry from GET /api/workspace `host`; null on older servers
  hostLoading: false,
  lanesSending: false,
  lanesPending: null, // `lanes <N>` value sent to the factory that its feed has not confirmed yet
  flagSending: false,
  flagPending: {}, // `{ [flagId]: value }` sent via `flag <id>=<value>` awaiting feed confirmation
  replyWarn: null, // `{ itemId, text }` when a manual reply matched a placeholder guard once
  skills: { view: 'common', bot: 'all' },
  open: new Set(['log']),
  lastTypingAt: 0,
  unsent: false,
  // Proactive advisor briefs from /api/advisor-briefs (todo/advisor-brief.mjs).
  briefs: {
    loaded: false, loading: false, fetchedAt: 0, data: null, error: '',
    selected: '', pane: 'list', pending: new Set(),
    scanning: false, scanAbort: null, progress: { total: 0, done: 0, current: '', step: null, advised: 0, silent: 0 },
    follow: new Map(), // adviceId -> { open, sending, abort, q, step, text, error, lastQ, draft }
    evidence: null, // { id, index, loading, data, error }
    composing: false, deferred: false,
    // Config saves in flight, in order; a manual scan waits for them. configPending counts the saves of the current
    // batch, and configBatchError keeps the first failure of that batch even when a later save in it succeeds.
    configChain: Promise.resolve(), configPending: 0, configBatchError: '',
  },
};

/* ───────────── Workspace Merge & Persistence ───────────── */
function mergeWorkspace(saved) {
  const base = defaultState();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return base;
  const prefs = { ...base.prefs, ...(saved.prefs && typeof saved.prefs === 'object' ? saved.prefs : {}) };
  for (const [k, allowed] of Object.entries(PREF_CHOICES)) {
    if (!allowed.includes(prefs[k])) prefs[k] = base.prefs[k];
  }
  const order = Array.isArray(prefs.menuOrder) ? [...new Set(prefs.menuOrder.filter(id => MENU_IDS.includes(id)))] : [];
  for (const id of MENU_IDS) {
    if (order.includes(id)) continue;
    const previous = MENU_IDS[MENU_IDS.indexOf(id) - 1];
    order.splice(order.indexOf(previous) + 1, 0, id);
  }
  const hidden = Array.isArray(prefs.menuHidden) ? prefs.menuHidden.filter(id => MENU_IDS.includes(id) && !PINNED_MENUS.includes(id)) : [];
  prefs.menuOrder = order;
  const oldDefault = !saved.prefs?.menuLayout && !hidden.length && order.every((id, i) => id === MENU_IDS[i]);
  prefs.menuHidden = oldDefault ? [...DEFAULT_PREFS.menuHidden] : hidden;
  prefs.menuLayout = 2;
  prefs.defaultProject = typeof prefs.defaultProject === 'string' ? prefs.defaultProject.trim() : '';

  // Ensure #목표 room always exists first
  let rooms = Array.isArray(saved.rooms) && saved.rooms.length ? saved.rooms : base.rooms;
  if (!rooms.some(r => r.id === GOAL_ROOM_ID)) rooms = [base.rooms[0], ...rooms];
  else rooms = [rooms.find(r => r.id === GOAL_ROOM_ID), ...rooms.filter(r => r.id !== GOAL_ROOM_ID)];

  const cleanAdvisors = (Array.isArray(saved.advisors) && saved.advisors.length ? saved.advisors : base.advisors).map(a => ({
    ...a,
    model: currentModel(a?.model),
    commonSkillOverrides: a?.commonSkillOverrides && typeof a.commonSkillOverrides === 'object'
      ? Object.fromEntries(Object.entries(a.commonSkillOverrides).map(([k, v]) => [k, Boolean(v)]))
      : {},
    roleSkills: Array.isArray(a?.roleSkills) ? a.roleSkills.map(s => ({ ...s, enabled: Boolean(s?.enabled) })) : [],
  }));
  const cleanCommonSkills = (Array.isArray(saved.commonSkills) && saved.commonSkills.length ? saved.commonSkills : base.commonSkills)
    .map(s => ({ ...s, enabled: Boolean(s?.enabled), locked: Boolean(s?.locked) }));
  // Saved jobs keep their switch and last request; default jobs added in later releases are appended.
  const savedSchedules = Array.isArray(saved.schedules) && saved.schedules.length ? saved.schedules.filter(j => j && typeof j === 'object' && j.id) : [];
  const savedJobIds = new Set(savedSchedules.map(j => j.id));
  const cleanSchedules = (savedSchedules.length ? [...savedSchedules, ...base.schedules.filter(j => !savedJobIds.has(j.id))] : base.schedules)
    .map(j => ({ ...j, enabled: Boolean(j?.enabled) }));
  const legacyRoundtableMembers = 'ceo,rnd,pm,finops,hr';
  const fullRoundtable = base.rooms.find(r => r.id === 'roundtable');
  const cleanRooms = rooms.map(r => {
    const next = { ...r, unread: Math.max(0, Number(r?.unread) || 0) };
    if (next.id === 'roundtable' && fullRoundtable && Array.isArray(next.members) && next.members.join(',') === legacyRoundtableMembers) {
      next.members = [...fullRoundtable.members];
      if (next.purpose === '우선순위와 예산을 조율해요.') next.purpose = fullRoundtable.purpose;
    }
    return next;
  });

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
    judgeMode: ['on', 'shadow', 'off'].includes(saved.judgeMode) ? saved.judgeMode : 'on',
    judgePolicy: normalizeJudgePolicy(saved.judgePolicy, DEFAULT_JUDGE_POLICY),
    fullAutoMode: saved.fullAutoMode !== false,
    autoGoals: Array.isArray(saved.autoGoals) ? saved.autoGoals : [],
    maxLanes: Number.isInteger(saved.maxLanes) && saved.maxLanes >= LANES_RANGE.min && saved.maxLanes <= LANES_RANGE.max ? saved.maxLanes : null,
  };
}

function cacheDisplayPrefs() {
  const { lang, theme, dock, form, density, detailMode, boardView } = S.ws.prefs;
  const code = normalizeLang(lang);
  root.lang = code;
  root.dataset.theme = theme;
  root.dataset.dock = dock;
  root.dataset.form = form;
  root.dataset.density = density;
  document.title = t(code, 'app.title');
  const skip = $('.skip-link');
  if (skip) skip.textContent = t(code, 'skip.main');
  const nav = $('#nav');
  if (nav) nav.setAttribute('aria-label', t(code, 'nav.aria'));
  const meta = $('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', THEME_SCHEMES[theme] || 'light');
  try {
    localStorage.setItem('sdlc-workspace-view', JSON.stringify({ lang: code, theme, dock, form, density, detailMode, boardView }));
  } catch { /* storage unavailable */ }
}

let saveTimer = null;
let wsSavePending = 0;
let wsSaveChain = Promise.resolve();
let lastLocalWsAt = 0;
/** Counts live feed snapshots, so a manual GET /api/feed that returns after one never rolls the feed back. */
let liveFeedSeq = 0;
function persistWorkspace(immediate = false) {
  cacheDisplayPrefs();
  if (S.wsReadOnlyError) {
    toast(tr('toast.wsSaveHeld', { err: S.wsReadOnlyError }));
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
        toast(tr('toast.wsSaveFail', { err: err.message }));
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
  if (!step) return tr('step.think');
  const name = step.name || '';
  switch (step.kind) {
    case 'context': return tr('step.context');
    case 'read': return name ? tr('step.read', { name }) : tr('step.think');
    case 'search': return name ? tr('step.search', { name }) : tr('step.think');
    case 'list': return name ? tr('step.list', { name }) : tr('step.think');
    default: return tr('step.think');
  }
}

function chatErrorText(err) {
  const code = err?.code || '';
  const detail = err?.detail || err?.message || '';
  if (code === 'login') return `${tr('err.login')}${detail ? ` (${detail})` : ''}`;
  if (code === 'limit') return `${tr('err.limit')}${detail ? ` (${detail})` : ''}`;
  if (code === 'timeout') return tr('err.timeout');
  if (code === 'busy') return tr('err.busy');
  if (code === 'missing') return tr('err.missing');
  if (code === 'closed') return tr('err.closed');
  if (code === 'ungrounded') return `${tr('advb.ungrounded')}${detail ? ` (${detail})` : ''}`;
  if (code === 'config') return `${tr('advb.scanConfigFail')}${detail ? ` (${detail})` : ''}`;
  return detail || tr('err.generic');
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
    S.host = normalizeHostTelemetry(data.host);
    S.hermesProfiles = Array.isArray(data.hermesProfiles) ? data.hermesProfiles : [];
    S.quotas = Array.isArray(data.quotas) ? data.quotas : [];
    if (data.capabilities) S.canExec = Boolean(data.capabilities.canExec);
    if (data.error && !data.state) {
      S.wsReadOnlyError = String(data.error);
      toast(tr('toast.wsReadOnly', { err: S.wsReadOnlyError }));
      renderAll();
      return;
    }
    S.wsReadOnlyError = '';
    S.ws = mergeWorkspace(data.state);
    S.board.kanbanGroup = S.ws.prefs.kanbanGroup;
    cacheDisplayPrefs();
    renderAll();
  } catch (err) {
    if (!silent) toast(tr('toast.wsLoadFail', { err: err.message }));
  }
}

/** Re-read only the quota cache (and host telemetry): S.ws stays as it is, so unsaved workspace edits survive. */
async function refreshQuotasOnly() {
  try {
    const data = await api('/api/workspace');
    S.quotas = Array.isArray(data?.quotas) ? data.quotas : [];
    if (data && 'host' in data) S.host = normalizeHostTelemetry(data.host);
  } catch (err) {
    toast(tr('toast.wsLoadFail', { err: err.message }));
  }
  renderAutomation();
}

function applyPayload(data) {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data.items)) {
    const signature = items => items.filter(it => it.sdlc?.slug?.startsWith('goal-')).map(it => it.version).join();
    if (signature(S.items) !== signature(data.items)) void local.load();
    S.items = data.items;
  }
  if (data.kit && typeof data.kit === 'object') S.kit = data.kit;
  if ('feed' in data) {
    // A live snapshot is newer than any GET /api/feed still in flight, and it clears a stale manual-refresh error.
    liveFeedSeq++;
    S.feed = data.feed;
    S.feedError = typeof data.feedError === 'string' ? data.feedError : '';
  } else if ('feedError' in data) S.feedError = data.feedError || '';
  if (typeof data.canExec === 'boolean') S.canExec = data.canExec;
  const prevWsAt = S.workspaceUpdatedAt;
  if (data.workspaceUpdatedAt != null) S.workspaceUpdatedAt = data.workspaceUpdatedAt;
  if (prevWsAt !== null && S.workspaceUpdatedAt !== prevWsAt && wsSavePending === 0 && !saveTimer && Date.now() - lastLocalWsAt > 1200) {
    void loadWorkspace(true);
  }
  const prevBriefsAt = S.advisorBriefsUpdatedAt;
  if (data.advisorBriefsUpdatedAt != null) S.advisorBriefsUpdatedAt = data.advisorBriefsUpdatedAt;
  // Briefs changed on disk (another tab, a scheduled tick), or the workspace did: settings, advice and the nav badge follow.
  const briefsMoved = prevBriefsAt !== null && S.advisorBriefsUpdatedAt !== prevBriefsAt;
  if (briefsMoved || (prevWsAt !== null && S.workspaceUpdatedAt !== prevWsAt)) void loadBriefs();
  const prevWikiAt = S.wikiUpdatedAt;
  if (data.wikiUpdatedAt != null) S.wikiUpdatedAt = data.wikiUpdatedAt;
  // An agent rewrote wiki pages: reload the active view, never while the user has unsaved edits or an active request.
  const wikiMoved = prevWikiAt !== null && S.wikiUpdatedAt !== prevWikiAt;
  if (wikiMoved && S.tab === 'wiki' && wikiView && !wikiView.hasUnsaved() && !wikiView.isBusy()) void wikiView.refresh({ silent: true });
  // Keep selected decision valid and drop carried drafts for resolved items
  reconcileInboxSelection();
  renderAll();
  restoreCarry();
  tellUnsent();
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
    el.textContent = tr('conn.offline');
  } else {
    el.hidden = true;
    el.textContent = '';
  }
  renderTopBanners();
}

function renderTopBanners() {
  const host = $('#top-banners');
  if (!host || WINDOW_KIND) return;
  host.setAttribute('aria-label', tr('banner.noticesAria'));
  const rows = [];
  const stale = kitStaleInfo(S.kit);
  if (stale.stale) {
    const key = stale.server === 'serve' ? 'banner.kitStaleServe' : 'banner.kitStaleApp';
    rows.push(`<div class="top-banner is-stale" data-testid="kit-stale-banner" role="status">
      <span class="top-banner-main"><span class="badge">${h(tr('banner.kitStaleBadge'))}</span><span>${h(tr(key, { running: stale.running, disk: stale.disk }))}</span></span>
    </div>`);
  }
  const badAlerts = criticalAlerts(S.feed).filter(a => !S.dismissedAlerts.has(a.text));
  for (const alert of badAlerts) {
    rows.push(`<div class="top-banner is-bad" data-testid="critical-alert-banner" role="alert">
      <span class="top-banner-main"><span class="badge tone-risk">${h(tr('auto.alertBad'))}</span><span>${h(alert.text)}</span></span>
      <span class="top-banner-actions">
        ${S.tab !== 'automation' ? `<button type="button" class="btn btn-quiet" data-action="tab" data-id="automation">${h(tr('banner.openAuto'))}</button>` : ''}
        <button type="button" class="btn btn-quiet" data-action="dismiss-alert" data-text="${h(alert.text)}" aria-label="${h(tr('banner.dismiss'))}">${h(tr('banner.dismiss'))}</button>
      </span>
    </div>`);
  }
  if (!rows.length) {
    if (!host.hidden || host.dataset.sig) {
      host.hidden = true;
      host.innerHTML = '';
      host.dataset.sig = '';
    }
    return;
  }
  const html = rows.join('');
  if (!host.hidden && host.dataset.sig === html) return;
  host.hidden = false;
  host.dataset.sig = html;
  host.innerHTML = html;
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
    if (!isExternalTicket(url)) { toast(tr('toast.ticketExternalOnly')); return; }
    ticketUrl = url;
    window.todoApp.ticket(url, false).catch(err => toast(tr('toast.ticketOpenFail', { err: err?.message || err })));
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
  if (!opened) { toast(tr('toast.popupBlocked')); return; }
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
    const label = ticketOf(item) || item.link.label || item.link.url.split('/').pop() || tr('toast.ticketFallback');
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
  return `<a class="ticket-link mono${extraClass ? ' ' + extraClass : ''}" href="${h(info.url)}" target="sdlc-ticket" rel="noopener" data-action="open-ticket" data-url="${h(info.url)}" title="${h(tr('inbox.ticketTitle'))}">${h(info.label)} ↗</a>`;
}

/* ───────────── Detail Open Mode: Sidebar / Popup / New Window ───────────── */
let detailPopupWin = null;

function openDetailLayer(kind, id = '') {
  const mode = S.ws.prefs.detailMode || 'sidebar';
  if (mode === 'window' && !WINDOW_KIND) {
    if (window.todoApp?.openWindow) {
      window.todoApp.openWindow(kind, id).catch(err => {
        toast(tr('toast.windowOpenFail', { err: err?.message || err }));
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
    toast(tr('toast.popupFallback'));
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
    if (!S.prototypeRetries.has(id)) S.prototypeStatus.delete(id);
    const plan = S.ws.plansByItemId[id];
    S.layer.subId = plan?.subtasks?.find(s => s.status === 'working')?.id || plan?.subtasks?.[0]?.id || '';
    const it = itemById(id);
    const ti = ticketInfoOf(it);
    if (ti) followTicket(ti.url);
    if (it) ensureArtifact(it.id);
  }
  if (kind === 'bot' && id) S.chat.advisorId = id;
  const dlg = surface === 'sheet' ? $('#layer-sheet') : $('#layer-drawer');
  if (kind === 'adv-goals') dlg.scrollTop = 0;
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

/* ───────────── Preserve Focus, Inputs & Scroll across Re-render ───────────── */
// The tab-like control the user just clicked, measured before its action re-renders; preserve() keeps it at
// the same viewport Y so a sub-tab click never shifts the page.
let clickAnchor = null;
const ANCHOR_SEL = '[role="tab"], .tab, .seg-btn, .chip-btn';
const SCROLL_KEEP_SEL = '[data-scroll-keep], .stream[id], .dlist[id], .side-list[id]';
const keyOfEl = el => el.id ? { elId: el.id } : el.dataset?.action ? { action: el.dataset.action, id: el.dataset.id ?? '', opt: el.dataset.opt ?? '' } : null;
const findByKey = (container, key) => key.elId ? document.getElementById(key.elId)
  : $$(`[data-action="${CSS.escape(key.action)}"]`, container).find(n => (n.dataset.id ?? '') === key.id && (n.dataset.opt ?? '') === key.opt);

function preserve(container, paint) {
  if (!container) return;
  const active = document.activeElement;
  const key = active && container.contains(active) ? keyOfEl(active) : null;
  const values = $$('input[id], textarea[id]', container).map(el => ({ id: el.id, value: el.value, start: el.selectionStart, end: el.selectionEnd }));
  // The one scroller that owns this container (#main, a dialog, or the page in a pop-out window).
  const scroller = container.closest('.main, dialog') || (WINDOW_KIND ? document.scrollingElement : null);
  const outer = scroller ? { top: scroller.scrollTop, left: scroller.scrollLeft } : null;
  const inner = [...(container.matches(SCROLL_KEEP_SEL) ? [container] : []), ...$$(SCROLL_KEEP_SEL, container)]
    .filter(el => el.scrollTop || el.scrollLeft)
    .map(el => ({ el: el === container ? el : null, keep: el.dataset.scrollKeep || '', id: el.id, top: el.scrollTop, left: el.scrollLeft }));
  const anchorKey = clickAnchor?.el && container.contains(clickAnchor.el) ? keyOfEl(clickAnchor.el) : null;
  const anchorTop = anchorKey ? clickAnchor.top : null;
  paint();
  for (const v of values) {
    const el = document.getElementById(v.id);
    if (el && container.contains(el) && el.type !== 'checkbox' && !el.dataset.fresh && v.value) el.value = v.value;
  }
  for (const s of inner) {
    const el = s.el || (s.keep ? container.querySelector(`[data-scroll-keep="${CSS.escape(s.keep)}"]`) : s.id ? document.getElementById(s.id) : null);
    if (el && container.contains(el)) { el.scrollTop = s.top; el.scrollLeft = s.left; }
  }
  if (outer) {
    scroller.scrollTop = outer.top;
    scroller.scrollLeft = outer.left;
    // If something above the clicked tab grew or shrank, move the scroller by the same amount so the tab stays put.
    const anchor = anchorKey ? findByKey(container, anchorKey) : null;
    if (anchor && anchorTop != null) {
      const delta = anchor.getBoundingClientRect().top - anchorTop;
      if (Math.abs(delta) >= 1) scroller.scrollTop += delta;
    }
  }
  if (!key) return;
  const el = findByKey(container, key);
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
    btn.textContent = action.label || tr('undo');
    btn.addEventListener('click', () => { action.run(); el.remove(); });
    el.append(btn);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-btn';
  close.setAttribute('aria-label', tr('toast.closeNotice'));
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
const local = factoryView({api, h, lang: L, paint: renderAll, toast});
const realGoals = () => S.ws.autoGoals.filter(g => g?.executionMode === 'real' && !g.subtasks?.some(s => s.simulated));
const goalById = id => realGoals().find(g => g.id === id) || null;
const goalForItem = itemId => realGoals().find(g => g.itemId === itemId) || null;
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

/* ───────────── Other computers (peers.mjs) ─────────────
   Items another machine's list waits on, read through hc and answered on that machine. Their key is
   `peer:<machine>:<id>`, so they never meet a local id; this board shows and answers them, nothing more. */
const PEER_POLL_MS = 30000;
// machines as the server sent them, items flattened once per answer, shown the text of the last answer.
const P = { machines: [], items: [], shown: '', loading: false, again: false, fetchedAt: 0 };
const peerDecisionItems = () => P.items;
const peerItemByKey = key => P.items.find(it => it.id === key) || null;
async function loadPeers(force = false) {
  // A forced load during a poll runs after it: that poll may have read the list before an answer.
  if (P.loading && force) P.again = true;
  if (WINDOW_KIND || P.loading || (!force && Date.now() - P.fetchedAt < PEER_POLL_MS - 1000)) return;
  P.loading = true;
  let text = P.shown;
  try {
    const data = await api('/api/peers');
    text = JSON.stringify(Array.isArray(data.machines) ? data.machines : []);
  } catch { /* an older server has no /api/peers; other computers stay hidden */ }
  finally { P.loading = false; P.fetchedAt = Date.now(); }
  if (P.again) { P.again = false; P.shown = ''; void loadPeers(true); return; }
  if (text === P.shown) return;
  P.shown = text;
  P.machines = JSON.parse(text);
  P.items = P.machines.flatMap(m => (Array.isArray(m.items) ? m.items : [])
    .filter(it => it && !it.done && turnOf(it).actor === 'you')
    .map(it => ({ ...it, id: `peer:${m.machine}:${it.id}`, peer: { machine: m.machine, host: m.host || '', id: it.id, answerHere: it.answerHere !== false } })));
  renderNav();
  if (S.tab === 'inbox') renderInbox();
}
async function sendPeerReply(key, text) {
  const it = peerItemByKey(key);
  const words = String(text || '').trim();
  if (!it || !words) return false;
  try {
    const out = await api('/api/peers', { method: 'POST', body: { op: 'reply', machine: it.peer.machine, id: it.peer.id, version: it.version, text: words } });
    toast(tr(out.waking ? 'peers.repliedWaking' : 'peers.replied', { machine: it.peer.machine }));
    // 6: it no longer waits on the human; the next answer from that machine confirms it.
    P.items = P.items.filter(other => other.id !== key);
    renderNav();
    if (S.tab === 'inbox') renderInbox();
    await loadPeers(true);
    return true;
  } catch (err) { toast(err.message); return false; }
}
function workingCount() {
  const realWorking = S.items.filter(it => !it.done && turnOf(it).actor === 'agent').length;
  const activeGoals = realGoals().filter(g => g.status === 'running').length;
  return Math.max(realWorking, activeGoals);
}
function feedRunsFor(item) {
  const key = ticketOf(item) || item?.link?.label;
  if (!key || !Array.isArray(S.feed?.runs)) return [];
  return sortRunsNewestFirst(S.feed.runs.filter(r => r.key === key)).slice(0, 12);
}

function splitDevSection(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  const idx = lines.findIndex(line => /^##\s+(?:Developer details|개발자\s*상세)\s*$/i.test(line.trim()));
  if (idx < 0) return { plain: String(markdown || ''), dev: '', hasDev: false };
  return { plain: lines.slice(0, idx).join('\n').trim(), dev: lines.slice(idx + 1).join('\n').trim(), hasDev: true };
}

// The item's brief or work document. Another machine's item is read there (POST /api/peers op document).
function ensureArtifact(itemId) {
  const item = itemById(itemId) || peerItemByKey(itemId);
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
  const peer = item.peer;
  (peer ? api('/api/peers', { method: 'POST', body: { op: 'document', machine: peer.machine, id: peer.id } }) : api(`/api/artifact?id=${encodeURIComponent(itemId)}`))
    .then(data => {
      S.artifacts.set(itemId, { loading: false, error: '', data, version: item.version });
      // A sibling card's brief may name screenshots the open decision or task shows in its evidence gallery.
      const shows = id => id === itemId || evidenceSiblings(itemById(id)).some(sib => sib.id === itemId);
      if (S.tab === 'inbox' && S.inbox.id && shows(S.inbox.id)) renderInbox();
      if (S.layer.kind === 'task' && S.layer.id && shows(S.layer.id)) renderOpenDetail();
      else if (WINDOW_KIND === 'task' && WINDOW_ID && shows(WINDOW_ID)) renderOpenDetail();
    })
    .catch(err => {
      S.artifacts.set(itemId, { loading: false, error: err.message, data: null, version: item.version });
      if (S.tab === 'inbox' && S.inbox.id === itemId) renderInbox();
    });
}

/* ───────────── Navigation ───────────── */
const BRAND = `<svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true" focusable="false"><rect x="9" y="3" width="10" height="22" rx="2.5" fill="currentColor"/><rect x="4" y="24" width="20" height="1.5" rx=".75" fill="currentColor" opacity=".45"/></svg>`;

function orderedMenu() {
  return S.ws.prefs.menuOrder.filter(id => !S.ws.prefs.menuHidden.includes(id));
}

function renderNav() {
  const nav = $('#nav');
  if (!nav || WINDOW_KIND) return;
  const pendingCount = decisionItems().length + peerDecisionItems().length;
  const activeGoals = realGoals().filter(g => g.status === 'running' || g.stage === 'prototype_gate').length;
  // New scheduled advice surfaces from any tab; with nothing unread the badge falls back to active goals.
  const unreadAdvice = unreadAdviceCount();
  const advisorBadge = unreadAdvice || activeGoals;
  const advisorBadgeLabel = unreadAdvice ? tr('advb.navAria', { n: unreadAdvice }) : String(activeGoals);
  const badAlertCount = criticalAlerts(S.feed).length;
  preserve(nav, () => {
    nav.innerHTML = `
      <span class="brand">${BRAND}<span class="brand-name">SDLC</span></span>
      <div class="nav-items">
        ${orderedMenu().map(id => {
          const badge = id === 'inbox' && pendingCount ? `<span class="nav-count" aria-label="${pendingCount}">${pendingCount}</span>`
            : id === 'advisors' && advisorBadge ? `<span class="nav-count${unreadAdvice ? ' is-advice' : ''}" aria-label="${h(advisorBadgeLabel)}">${advisorBadge}</span>`
              : id === 'automation' && badAlertCount ? `<span class="nav-count tone-risk" aria-label="${badAlertCount}">${badAlertCount}</span>` : '';
          return `<button type="button" class="nav-btn" data-testid="tab-${id}" data-action="tab" data-id="${id}"
            aria-controls="panel-${id}" ${S.tab === id ? 'aria-current="page"' : ''} title="${h(menuLabel(id))}">
            <span class="nav-icon">${icon(MENU_ICON[id], 20)}</span>
            <span class="nav-label">${h(menuLabel(id))}</span>${badge}
          </button>`;
        }).join('')}
      </div>
      ${S.ws.prefs.menuHidden.length ? `<button type="button" class="nav-btn" data-action="more-tools" aria-haspopup="dialog" title="${h(tr('factory.more'))}">
        <span class="nav-icon">${icon('more',20)}</span><span class="nav-label">${h(tr('factory.more'))}</span></button>` : ''}
      <button type="button" class="nav-btn nav-settings" data-testid="settings-btn" data-action="open-settings" aria-haspopup="dialog" title="${h(tr('nav.settingsTitle'))}">
        <span class="nav-icon">${icon('settings', 20)}</span><span class="nav-label">${h(tr('nav.settings'))}</span>
      </button>`;
  });
}

function setTab(id) {
  if (!MENU_IDS.includes(id)) return;
  const prev = S.tab;
  const changed = prev !== id;
  const main = $('#main');
  // Remember where the user was on the tab they leave, before its panel hides and the scroller clamps.
  if (changed && main) S.tabScroll[prev] = main.scrollTop;
  S.tab = id;
  for (const panel of $$('.panel')) panel.hidden = panel.dataset.view !== id;
  renderCurrentPanel();
  applyCarriedToDom();
  renderNav();
  renderTopBanners();
  if (changed) {
    if (main) main.scrollTop = S.tabScroll[id] ?? 0;
    if (id === 'prototypes') void prototypeView?.refresh();
    if (id === 'wiki' && !wikiView?.hasUnsaved()) void wikiView?.refresh({ silent: true });
    if (id === 'fullqa') void fullqaView?.refresh();
    if (id === 'advisors' && S.briefs.loaded && Date.now() - S.briefs.fetchedAt > 30000) void loadBriefs();
  }
}

function viewHead(id, title, sub, actions = '') {
  return `<header class="view-head"><div class="view-title"><h1 id="h-${id}">${h(title)}</h1>${sub ? `<p class="view-sub">${h(sub)}</p>` : ''}</div>${actions ? `<div class="view-actions">${actions}</div>` : ''}</header>`;
}

/* ───────────── Tab 1: Decisions (Plannotator Decision Inbox) ───────────── */
const evTabs = () => [['overview', tr('inbox.ev.overview')], ['diff', tr('inbox.ev.diff')], ['logs', tr('inbox.ev.logs')], ['metrics', tr('inbox.ev.metrics')]];

function renderInbox() {
  const panel = $('#panel-inbox');
  if (!panel) return;
  const pending = decisionItems();
  const held = heldDecisionItems();
  const remote = peerDecisionItems();
  const all = [...pending, ...remote, ...held];
  if (!all.length) {
    preserve(panel, () => {
      panel.innerHTML = `
        ${viewHead('inbox', tr('inbox.title'), tr('inbox.emptySub'))}
        <div class="empty-hero">
          <h2>${h(tr('inbox.emptyTitle'))}</h2>
          <p>${h(tr('inbox.emptyBody'))}</p>
          ${local.jobs()}
          <div class="actions">
            <button type="button" class="btn btn-primary" data-action="tab" data-id="board">${h(tr('inbox.goBoard'))}</button>
            <button type="button" class="btn" data-action="open-adv-goals" aria-haspopup="dialog">${h(tr('inbox.goAdvisors'))}</button>
          </div>
        </div>`;
    });
    tellUnsent();
    return;
  }
  const prevId = S.inbox.id;
  const current = all.find(it => it.id === S.inbox.id) || pending[0] || remote[0] || held[0];
  if (current) S.inbox.id = current.id;
  if (prevId && current && current.id !== prevId) {
    S.replyWarn = null;
    if ($('#inbox-reply-input')) $('#inbox-reply-input').value = '';
    if ($('#inbox-ask-input')) $('#inbox-ask-input').value = '';
    if ($('#peer-reply-input')) $('#peer-reply-input').value = '';
  }
  ensureArtifact(current.id);

  if (!$('#decision', panel)) {
    panel.innerHTML = `<div id="inbox-head"></div>
      <div class="inbox">
        <nav class="dlist" id="dlist" aria-label="${h(tr('inbox.listAria'))}"></nav>
        <article class="reading" id="decision" aria-labelledby="decision-q"></article>
      </div>`;
  }
  const waitingCount = pending.length + remote.length;
  const sub = waitingCount
    ? tr('inbox.waitingSub', { pending: waitingCount, held: held.length ? tr('inbox.heldPart', { n: held.length }) : '' })
    : tr('inbox.heldOnlySub', { n: held.length });
  $('#inbox-head').innerHTML = viewHead('inbox', tr('inbox.title'), sub);
  renderDecisionList(pending, held, remote);
  if (current.peer) renderPeerDetail(current); else renderDecisionDetail(current);
  applyCarriedToDom();
  tellUnsent();
}

function decisionModelFor(item, { art = null, goal = null, gate = '', ticketLabel = '' } = {}) {
  const canOpenTerminal = Boolean(window.todoApp?.openTerminal && S.appState.terminal);
  const escapedWarn = Boolean(item?.exec && (
    displayCommand(Array.isArray(item.exec?.argv) ? item.exec.argv : []).escaped
    || shellWord(item.exec?.cwd || '').escaped
    || visibleText(item.exec?.why || '').escaped
  ));
  return buildDecisionModel({ item, art, goal, gate, ticketLabel, lang: L(), embeddedCmd: embeddedCommandOf(item), canOpenTerminal, escapedWarn });
}

function renderDecisionList(pending, held, remote = []) {
  const host = $('#dlist');
  if (!host) return;
  const rowHtml = (it, heldFlag) => {
    const cur = S.inbox.id === it.id;
    const ti = ticketInfoOf(it);
    const goal = goalForItem(it.id);
    const gate = gateOf(it);
    const art = S.artifacts.get(it.id)?.data || null;
    const dm = decisionModelFor(it, { art, goal, gate, ticketLabel: ti?.label || '' });
    return `<li><button type="button" class="dl-item${cur ? ' is-selected' : ''}${heldFlag ? ' is-done' : ''}" data-action="select-decision" data-id="${h(it.id)}" ${cur ? 'aria-current="true"' : ''}>
      ${ti ? `<span class="dl-key">${h(ti.label)}</span>` : ''}
      <span class="dl-title"${dm.rawTitle ? ` title="${h(dm.rawTitle)}"` : ''}>${h(dm.listTitle)}</span>
      <span class="dl-meta">${h(dm.kindLabel)}</span>
    </button></li>`;
  };
  const peerRow = it => {
    const cur = S.inbox.id === it.id;
    const dm = decisionModelFor(it, { art: S.artifacts.get(it.id)?.data || null, gate: it.turn?.gate || '' });
    return `<li><button type="button" class="dl-item${cur ? ' is-selected' : ''}" data-action="select-decision" data-id="${h(it.id)}" ${cur ? 'aria-current="true"' : ''}>
      <span class="dl-key">${h(it.peer.machine)}</span>
      <span class="dl-title"${dm.rawTitle ? ` title="${h(dm.rawTitle)}"` : ''}>${h(dm.listTitle || it.title)}</span>
      <span class="dl-meta">${h(dm.kindLabel)}</span>
    </button></li>`;
  };
  const waiting = new Map();
  for (const it of remote) waiting.set(it.peer.machine, (waiting.get(it.peer.machine) || 0) + 1);
  const machineState = P.machines.length ? `<p class="meta dl-peers">${h(tr('peers.title'))} · ${P.machines.map(m => m.error
    ? `<span title="${h(m.error)}">${h(m.machine)} ${h(tr('peers.failed'))}</span>`
    : `<span>${h(m.machine)} ${h(tr('peers.count', { n: waiting.get(m.machine) || 0 }))}</span>`).join(' · ')}</p>` : '';
  preserve(host, () => {
    host.innerHTML = `
      <ul class="dl">${pending.map(it => rowHtml(it, false)).join('')}</ul>
      ${remote.length ? `<ul class="dl" aria-label="${h(tr('peers.title'))}">${remote.map(peerRow).join('')}</ul>` : ''}
      ${machineState}
      ${held.length ? `<details class="fold held" data-keep="held-list" ${S.open.has('held-list') ? 'open' : ''}>
        <summary><span>${h(tr('inbox.heldTitle'))}</span><span class="count">${held.length}</span>${icon('down', 18, 'chev')}</summary>
        <ul class="dl">${held.map(it => rowHtml(it, true)).join('')}</ul>
      </details>` : ''}`;
  });
}

function renderMessageDraftCard(draft) {
  if (!draft) return '';
  const linksHtml = draft.links?.length
    ? `<div class="draft-links"><span class="meta">${h(tr('inbox.draftLinks'))}</span><ul>${draft.links.map(l => `<li><a class="ticket-link mono" href="${h(l.url)}" target="sdlc-ticket" rel="noopener" data-action="open-ticket" data-url="${h(l.url)}">${h(l.label)} ↗</a></li>`).join('')}</ul></div>`
    : '';
  return `<div class="draft-card" data-testid="message-draft-card">
    <div class="draft-head">
      <div>
        <p class="draft-kicker">${h(tr('inbox.draftTitle'))}</p>
        ${draft.recipient ? `<p class="draft-to">${h(tr('inbox.draftTo'))} · <strong>${h(draft.recipient)}</strong>${/teams|1:1/i.test(draft.recipient) ? '' : ` <span class="meta">(${h(draft.channel)})</span>`}</p>` : `<p class="draft-to">${h(draft.channel)}</p>`}
      </div>
      <button type="button" class="btn btn-quiet" data-testid="btn-copy-draft" data-action="copy-draft" data-draft="${h(draft.body)}">${icon('copy', 16)}<span>${h(tr('inbox.draftCopy'))}</span></button>
    </div>
    ${draft.incoming ? `<div class="draft-incoming"><p class="meta">${h(draft.incoming.heading)}</p><p>${h(draft.incoming.text)}</p></div>` : ''}
    <pre class="draft-body">${h(draft.body)}</pre>
    ${linksHtml}
  </div>`;
}

function renderTerminalCard(item, { stepped = false, primary = true } = {}) {
  const hasExec = Boolean(item?.exec);
  const hasRun = Boolean(item?.run);
  if (!hasExec && !hasRun) return renderEmbeddedCmdBox(item);

  const canOpenTerminal = Boolean(window.todoApp?.openTerminal && S.appState.terminal);
  const argv = hasExec && Array.isArray(item.exec?.argv) ? item.exec.argv : [];
  const execCmd = hasExec ? displayCommand(argv) : null;
  const cwd = hasExec ? shellWord(item.exec?.cwd || '') : null;
  const why = hasExec ? visibleText(item.exec?.why || tr('cmd.execDefaultWhy')) : null;
  const resolved = hasExec && item.execPath ? visibleText(item.execPath).text : '';
  const canRunExec = Boolean(hasExec && S.canExec && resolved && !item.execUnsupported);
  const escapedWarn = Boolean(execCmd?.escaped || cwd?.escaped || why?.escaped);
  const titleText = why?.text || tr('cmd.runTitle');

  // Avoid duplicate terminal boxes when both `exec` and `run` exist on one item:
  // In the macOS app with `run`, prefer opening Terminal unless `exec` triggered an escape warning;
  // in web or exec-only (or escaped warning), preview/copy the active `exec` command itself.
  const preferRun = hasRun && (canOpenTerminal || !hasExec) && !escapedWarn;
  const shownCmd = preferRun ? item.run : (execCmd?.text || item.run || '');
  const isTerminalExec = hasExec && argv[0] === 'open' && argv.includes('Terminal');
  const execOpenLabel = isTerminalExec ? tr('cmd.execOpenTerminal') : tr('cmd.execOpen');
  const step1Label = ((preferRun && canOpenTerminal) || isTerminalExec) ? tr('inbox.step1') : tr('inbox.step1Cmd');
  const primaryCls = primary ? ' btn-primary btn-lg' : '';
  const detailsKey = `cmd:${item.id}`;

  return `<div class="cmd cmd-primary" data-testid="${hasExec ? 'exec-cmd-box' : 'run-cmd-box'}">
    ${stepped ? `<p class="step-kicker">${h(step1Label)}</p>` : ''}
    <p class="cmd-heading">${h(titleText)}</p>
    ${escapedWarn ? `<p class="field-error">${h(tr('cmd.execEscapedWarn'))}</p>` : ''}
    <div class="controls">
      ${preferRun ? `
        ${canOpenTerminal ? `<button type="button" class="btn${primaryCls}" data-testid="btn-open-terminal" data-action="open-terminal" data-id="${h(item.id)}" data-cmd="${h(item.run)}" title="${h(tr('cmd.openTerminalHelp'))}">${icon('terminal', 18)}<span>${h(tr('cmd.openTerminal'))}</span></button>` : ''}
        ${hasExec ? `<button type="button" class="btn" data-testid="btn-exec-open" data-action="exec-open" data-id="${h(item.id)}" ${canRunExec ? '' : 'aria-disabled="true"'}><span>${h(tr('cmd.runInApp'))}</span></button>` : ''}
      ` : `
        <button type="button" class="btn${primaryCls}" data-testid="btn-exec-open" data-action="exec-open" data-id="${h(item.id)}" ${canRunExec ? '' : 'aria-disabled="true"'}>${icon('terminal', 18)}<span>${h(execOpenLabel)}</span></button>
        ${hasRun && canOpenTerminal ? `<button type="button" class="btn" data-testid="btn-open-terminal" data-action="open-terminal" data-id="${h(item.id)}" data-cmd="${h(item.run)}"><span>${h(tr('cmd.openTerminal'))}</span></button>` : ''}
      `}
      ${shownCmd ? `<button type="button" class="btn${preferRun && !canOpenTerminal ? primaryCls : ' btn-quiet'}" data-testid="btn-copy-cmd" data-action="copy-cmd" data-cmd="${h(shownCmd)}">${icon('copy', 16)}<span>${h(tr('cmd.copyCmd'))}</span></button>` : ''}
    </div>
    ${preferRun && canOpenTerminal ? `<p class="meta">${h(tr('cmd.openTerminalHelp'))}</p>` : ''}
    <details class="fold cmd-details" data-keep="${h(detailsKey)}" ${escapedWarn || S.open.has(detailsKey) ? 'open' : ''}>
      <summary><span>${h(tr('cmd.detailsToggle'))}</span>${icon('down', 16, 'chev')}</summary>
      <div class="cmd-detail-body">
        <code>${h(shownCmd)}</code>
        ${hasRun && hasExec && execCmd?.text && item.run !== execCmd.text ? `<p class="meta mono">${h(preferRun ? execCmd.text : item.run)}</p>` : ''}
        ${hasExec ? `<p class="meta">${h(tr('cmd.execBin'))} · <span class="mono">${h(resolved || (item.execUnsupported ? tr('cmd.execUnsupported') : tr('cmd.execNotFound')))}</span></p>
        <p class="meta">${h(tr('cmd.execCwd'))} · <span class="mono">${h(cwd.text)}</span></p>` : ''}
      </div>
    </details>
  </div>`;
}

/* ───────────── Decision card parts shared by this machine's and other machines' items ───────────── */
function askBoxHtml(dm, kicker = tr('inbox.askKicker')) {
  return dm.askText || dm.askHint ? `
    <div class="decision-ask${dm.cardVariant === 'env' ? ' is-env' : ''}">
      <p class="decision-ask-kicker">${h(kicker)}</p>
      ${dm.askText ? `<p class="decision-ask-body">${h(dm.askText)}</p>` : ''}
      ${dm.askHint ? `<p class="meta">${h(dm.askHint)}</p>` : ''}
    </div>` : '';
}

function factsListHtml(facts) {
  return facts.length ? `<dl class="decision-facts">
    ${facts.map(f => `<div class="decision-fact"><dt>${h(f.label)}</dt><dd>${h(f.text)}</dd></div>`).join('')}
  </dl>` : '';
}

// The AI's pick with its reason, what it takes for granted (each disputed in the reply box `inputId`, when there is one) and what is least sure.
function recommendationHtml(dm, inputId) {
  const rec = dm.recommendation;
  if (!rec) return '';
  return `<div class="pick" data-testid="recommendation-box">
    <p class="pick-kicker">${h(tr('inbox.aiPick'))}</p>
    <h3 class="pick-label" id="pick-label">${h(rec.label)}</h3>
    ${rec.rationale ? `<p class="pick-why">${h(rec.rationale)}</p>` : ''}
    ${rec.assumes?.length ? `<div class="pick-assumes">
      <p class="pick-kicker">${h(tr('inbox.aiAssumes'))}</p>
      <ul>${rec.assumes.map(a => `<li><span>${h(a)}</span>${inputId ? `<button type="button" class="btn btn-quiet btn-inline" data-action="dispute-assumption" data-input="${h(inputId)}" data-text="${h(a)}" aria-label="${h(tr('inbox.notTrueAria', { text: a }))}">${h(tr('inbox.notTrue'))}</button>` : ''}</li>`).join('')}</ul>
    </div>` : ''}
    ${rec.uncertain ? `
      <details class="fold" data-keep="why" ${S.open.has('why') ? 'open' : ''}>
        <summary><span>${h(tr('inbox.aiWhy'))}</span>${icon('down', 18, 'chev')}</summary>
        <dl class="why">
          <div><dt>${h(tr('inbox.aiUnsureDt'))}</dt><dd>${h(rec.uncertain)}</dd></div>
        </dl>
      </details>` : ''}
  </div>`;
}

// Each choice with what it does, its pros and cons and the AI's pick; its own button sends it. Only when the brief
// says what the choices do: otherwise the plain choice buttons stay.
function optionCardsHtml(item, cards, action) {
  if (!cards?.some(c => c.desc || c.pros.length || c.cons.length)) return '';
  const titleId = `opt-title-${item.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  return `<section class="opt-cards" aria-labelledby="${h(titleId)}">
    <h3 class="sub-title" id="${h(titleId)}">${h(tr('inbox.options'))}</h3>
    <ol class="opt-list">${cards.map((c, i) => `<li><article class="opt-card${c.recommended ? ' is-recommended' : ''}">
      <h4 class="opt-label"><span class="opt-letter" aria-hidden="true">${String.fromCharCode(65 + i)}</span><span class="opt-name">${h(c.label)}</span>${c.recommended ? `<span class="opt-rec">${h(tr('inbox.optRecommended'))}</span>` : ''}</h4>
      ${c.desc ? `<p class="opt-desc">${h(c.desc)}</p>` : ''}
      ${c.pros.length || c.cons.length ? `<dl class="opt-trade">
        ${c.pros.length ? `<div class="is-pro"><dt>${h(tr('inbox.optPros'))}</dt><dd>${c.pros.map(x => h(x)).join(' · ')}</dd></div>` : ''}
        ${c.cons.length ? `<div class="is-con"><dt>${h(tr('inbox.optCons'))}</dt><dd>${c.cons.map(x => h(x)).join(' · ')}</dd></div>` : ''}
      </dl>` : ''}
      <button type="button" class="btn${c.recommended ? ' btn-primary' : ''}" data-action="${h(action)}" data-id="${h(item.id)}" data-opt="${h(c.value)}" aria-label="${h(tr('inbox.optSendAria', { label: c.label }))}">${icon('check', 16)}<span>${h(tr('inbox.optSend'))}</span></button>
    </article></li>`).join('')}</ol>
  </section>`;
}

// Another machine's item, as this machine's card shows its own: what is asked, the facts, the pictures, the AI's
// pick and the choices, read from that machine's brief. Gates, commands, factory and prototype items stay there.
function renderPeerDetail(item) {
  const host = $('#decision');
  if (!host || !item) return;
  const { machine, answerHere } = item.peer;
  const entry = S.artifacts.get(item.id);
  const art = entry?.data || null;
  const gate = item.turn?.gate || '';
  const dm = decisionModelFor(item, { art, gate });
  // At a gate a reply here is feedback, not approval (the note says so); approval stays on that machine.
  const canAnswer = answerHere;
  const optionHtml = canAnswer ? optionCardsHtml(item, dm.optionCards, 'peer-reply') : '';
  const choiceHtml = canAnswer && !optionHtml ? dm.choiceButtons.map(c => `<button type="button" class="btn${c.isPrimary ? ' btn-primary btn-lg' : ''}" data-action="peer-reply" data-id="${h(item.id)}" data-opt="${h(c.value)}">${c.isPrimary ? icon('check', 18) : ''}<span>${h(c.label)}</span></button>`).join('') : '';
  const suggestHtml = canAnswer && !dm.choiceButtons.length && dm.suggestText ? `<button type="button" class="btn btn-primary btn-lg" data-action="peer-reply" data-id="${h(item.id)}" data-opt="${h(dm.suggestText)}">${icon('check', 18)}<span>${h(dm.suggestButtonLabel)}</span></button>` : '';
  const recent = (Array.isArray(item.events) ? item.events : []).slice(-6).reverse();
  const historyKey = `peer-history:${item.id}`;
  const docKey = `peer-doc:${item.id}`;
  preserve(host, () => {
    host.innerHTML = `
      <div class="meta-line">
        <span class="peer-machine">${icon('cpu', 14)}<span>${h(machine)}</span></span>
        <span class="sep mono">${h(item.peer.id)}</span>
        ${item.project ? `<span class="sep">${h(item.project.split(/[\\/]/).pop())}</span>` : ''}
        <span class="sep">${h(dm.modeTag || dm.kindLabel)}</span>
      </div>
      <h2 class="question" id="decision-q" tabindex="-1"${dm.rawTitle ? ` title="${h(dm.rawTitle)}"` : ''}>${h(dm.headline)}</h2>
      ${askBoxHtml(dm)}
      ${factsListHtml(dm.contextFacts)}
      ${evidenceGalleryHtml(evidenceFor(item), { heading: tr('ev.title') })}
      ${entry?.loading && !art ? `<p class="meta" role="status">${h(tr('peers.docLoading', { machine }))}</p>` : ''}
      ${entry?.error ? `<p class="meta" role="status">${h(tr('peers.docFailed', { machine, err: entry.error }))}</p>` : ''}
      ${recommendationHtml(dm, canAnswer ? 'peer-reply-input' : '')}
      ${!answerHere ? `<p class="meta" role="note">${h(tr('peers.answerThere', { machine }))}</p>` : gate ? `<p class="meta" role="note">${h(tr('peers.approveThere', { machine }))}</p>` : ''}
      ${optionHtml}
      ${choiceHtml || suggestHtml ? `<div class="actions" role="group" aria-label="${h(tr('inbox.actionsAria'))}">${choiceHtml}${suggestHtml}</div>` : ''}
      ${canAnswer ? `
        <div class="composer-box">
          <form class="field-row" data-form="peer-reply" data-id="${h(item.id)}" novalidate>
            <label class="vh" for="peer-reply-input">${h(tr('inbox.replyLabel'))}</label>
            <input id="peer-reply-input" autocomplete="off" placeholder="${h(tr('inbox.replyPlaceholder'))}">
            <button type="submit" class="btn">${icon('send', 18)}<span>${h(tr('send'))}</span></button>
          </form>
        </div>` : ''}
      ${art?.markdown ? `<details class="fold" data-keep="${h(docKey)}" ${gate || S.open.has(docKey) ? 'open' : ''}>
        <summary><span>${h(tr(gate ? 'peers.gateDoc' : 'peers.fullDoc'))}</span>${icon('down', 16, 'chev')}</summary>
        <div class="doc">${renderMarkdown(art.markdown)}</div>
      </details>` : ''}
      ${recent.length ? `<details class="fold" data-keep="${h(historyKey)}" ${S.open.has(historyKey) ? 'open' : ''}>
        <summary><span>${h(tr('peers.history'))}</span>${icon('down', 16, 'chev')}</summary>
        <ul class="meta">${recent.map(e => `<li><span class="mono">${h(e.at)} ${h(e.who)}</span> ${h(e.what)}</li>`).join('')}</ul>
      </details>` : ''}`;
  });
  hydrateEvidenceImages(host);
}

function renderDecisionDetail(item) {
  const host = $('#decision');
  if (!host || !item) return;
  void ensurePrototypeStatus(item);
  const ti = ticketInfoOf(item);
  const goal = goalForItem(item.id);
  const gate = gateOf(item);
  const artEntry = S.artifacts.get(item.id);
  const art = artEntry?.data || null;
  const split = art?.markdown ? splitDevSection(art.markdown) : { plain: '', dev: '', hasDev: false };
  const anns = S.ws.annotationsByItemId[item.id] || [];
  const docLines = art?.markdown ? parseDoc(art.markdown) : [];
  const feedEntry = feedEntryOf(S.feed, [item]);
  const dm = decisionModelFor(item, { art, goal, gate, ticketLabel: ti?.label || '' });
  const heldFlag = isHeld(item.id);
  const activeTab = evTabs().some(([id]) => id === S.inbox.tab) ? S.inbox.tab : 'overview';
  S.inbox.tab = activeTab;
  const hasDevInfo = Boolean(split.hasDev || item.sdlc || item.error || dm.devDetails.length || (dm.rawWaiting && dm.rawWaiting !== dm.askText));
  const hasStep2 = Boolean(dm.hasCommand && (dm.suggestButtonLabel || dm.choiceButtons.length));
  const isGateAction = Boolean(goal?.stage === 'prototype_gate' || (gate && art?.sha));
  const showFixBtn = !isGateAction && !dm.choiceButtons.length && item.status === 'blocked' && !item.error;
  const hasHigherPrimary = Boolean(isGateAction || dm.hasCommand || dm.manualMessage || dm.choiceButtons.some(c => c.isPrimary));
  const fixIsPrimary = showFixBtn && !hasHigherPrimary;
  const suggestIsPrimary = !hasHigherPrimary && !showFixBtn;
  const allEvImgs = evidenceFor(item);
  const evImgs = dm.compactContext ? [] : allEvImgs;
  const progressHtml = dm.stageProgress ? `
    <ol class="dec-progress" aria-label="${h(tr('inbox.progressAria'))}">
      ${dm.stageProgress.steps.map(st => `<li class="dec-step is-${st.state}"><span class="dec-step-dot" aria-hidden="true"></span><span>${h(st.label)}</span></li>`).join('')}
    </ol>` : '';
  const factsHtml = factsListHtml(dm.contextFacts);
  const optionHtml = isGateAction ? '' : optionCardsHtml(item, dm.optionCards, 'pick-choice');
  const evGalleryHtml = evidenceGalleryHtml(allEvImgs, { heading: tr('ev.title') });
  const jKey = ticketOf(item) || item?.link?.label || ti?.label || '';
  const hasJudgeHumanNeeded = Boolean(judgeVerdictsForKey(S.feed, jKey)[0]?.humanNeeded);
  const jFoldHtml = judgeFoldHtml(item, 'decision');
  const bgBlocksHtml = [factsHtml, evGalleryHtml, hasJudgeHumanNeeded ? '' : jFoldHtml].filter(Boolean).join('');
  const bgKey = `bg:${item.id}`;
  const askKicker = dm.cardVariant === 'env' ? tr('inbox.askKickerEnv') : tr('inbox.askKicker');

  preserve(host, () => {
    host.innerHTML = `
      <div class="meta-line">
        ${ti ? ticketAnchorHtml(ti, 'ticket-inline') : `<span class="mono">${h(item.id)}</span>`}
        ${item.project ? `<span class="sep">${h(item.project.split(/[\\/]/).pop())}</span>` : ''}
        ${item.sdlc?.phase ? `<span class="sep">${h(tr('task.stageSuffix', { phase: phaseLabelOf(item.sdlc.phase) }))}</span>` : ''}
        <span class="sep">${h(dm.modeTag || dm.kindLabel)}</span>
        ${feedEntry?.chip && feedEntry.chip !== dm.modeTag ? `<span class="sep">${h(feedEntry.chip)}</span>` : ''}
        <button type="button" class="btn btn-quiet btn-inline" data-action="open-task" data-id="${h(item.id)}">${h(tr('inbox.openTask'))}</button>
      </div>
      ${progressHtml}
      <h2 class="question" id="decision-q" tabindex="-1"${dm.rawTitle ? ` title="${h(dm.rawTitle)}"` : ''}>${h(dm.headline)}</h2>
      ${prototypeWorkerNotice(item)}

      ${askBoxHtml(dm, askKicker)}

      ${!dm.compactContext ? factsHtml : ''}

      ${evidenceGalleryHtml(evImgs, { heading: tr('ev.title') })}

      ${dm.messageDraft ? renderMessageDraftCard(dm.messageDraft) : ''}
      ${dm.manualMessage ? `<p class="meta delegate-hint">${h(tr('inbox.delegateMsgHint'))}</p>` : ''}

      ${dm.replyLoop?.stuck ? `
        <div class="loop-warn" data-testid="reply-loop-warn" role="alert">
          <p class="loop-warn-title">${h(dm.replyLoop.sameReplyCount >= 2
            ? tr('inbox.loop.same', { n: dm.replyLoop.sameReplyCount })
            : tr('inbox.loop.many', { n: dm.replyLoop.totalReplies }))}</p>
          ${dm.replyLoop.latestAgentNote ? `<p class="meta">${h(tr('inbox.loop.agentNote', { note: dm.replyLoop.latestAgentNote }))}</p>` : ''}
        </div>` : ''}

      ${recommendationHtml(dm, 'inbox-reply-input')}
      ${optionHtml}

      ${local.jobs(item.id)}
      ${dm.needsSuggestion ? renderSuggestionBox(item) : ''}

      ${!dm.compactContext || hasJudgeHumanNeeded ? jFoldHtml : ''}

      ${renderTerminalCard(item, { stepped: hasStep2, primary: !isGateAction })}

      ${hasStep2 ? `<p class="step-kicker step-kicker-after">${h(tr('inbox.step2'))}</p>` : ''}
      <div class="actions" role="group" aria-label="${h(tr('inbox.actionsAria'))}">
        ${goal?.stage === 'prototype_gate' ? `
          <button type="button" class="btn btn-primary btn-lg" data-action="goal-approve" data-id="${h(goal.id)}">${icon('check', 18)}<span>${h(tr('inbox.approveProto'))}</span></button>
          <button type="button" class="btn" data-action="goal-revise-inbox" data-id="${h(goal.id)}">${h(tr('inbox.reviseProto'))}</button>
        ` : gate && art?.sha ? `
          <button type="button" class="btn btn-primary btn-lg" data-action="approve-gate" data-id="${h(item.id)}" data-gate="${h(gate)}" data-sha="${h(art.sha)}">${icon('check', 18)}<span>${h(tr('inbox.approveGate', { gate: phaseLabelOf(gate) }))}</span></button>
        ` : ''}
        ${dm.manualMessage ? `
          <button type="button" class="btn${!isGateAction && !dm.hasCommand ? ' btn-primary btn-lg' : ''}" data-testid="btn-delegate-message" data-action="delegate-message" data-id="${h(item.id)}" data-recipient="${h(dm.manualMessage.recipient)}" data-channel="${h(dm.manualMessage.channel)}">${icon('send', 18)}<span>${h(tr('inbox.delegateMsgBtn'))}</span></button>
        ` : ''}
        ${!isGateAction && dm.choiceButtons.length && !optionHtml ? dm.choiceButtons.map(c => {
          const primary = c.isPrimary && !dm.hasCommand && !dm.manualMessage;
          return `<button type="button" class="btn${primary ? ' btn-primary btn-lg' : ''}" data-action="pick-choice" data-id="${h(item.id)}" data-opt="${h(c.value)}">${primary ? icon('check', 18) : ''}<span>${h(c.label)}</span></button>`;
        }).join('') : ''}
        ${showFixBtn ? `
          <button type="button" class="btn${fixIsPrimary ? ' btn-primary btn-lg' : ''}" data-action="fix-item" data-id="${h(item.id)}">${icon('play', 18)}<span>${h(tr('inbox.fix'))}</span></button>
        ` : ''}
        ${!isGateAction && !dm.choiceButtons.length && dm.suggestButtonLabel ? `
          <button type="button" class="btn${suggestIsPrimary ? ' btn-primary btn-lg' : ''}" data-testid="btn-suggest-reply" data-action="pick-choice" data-id="${h(item.id)}" data-opt="${h(dm.suggestText)}">${suggestIsPrimary ? icon('check', 18) : icon('check', 16)}<span>${h(dm.actionButtonLabel || dm.suggestButtonLabel)}</span></button>
        ` : ''}
        ${anns.length ? `<button type="button" class="btn" data-action="send-annotations" data-id="${h(item.id)}">${h(tr('inbox.diff.sendNotes', { n: anns.length }))}</button>` : ''}
        ${heldFlag
          ? `<button type="button" class="btn btn-quiet" data-action="unhold-item" data-id="${h(item.id)}">${h(tr('inbox.unhold'))}</button>`
          : `<button type="button" class="btn btn-quiet" data-action="hold-item" data-id="${h(item.id)}">${h(tr('inbox.hold'))}</button>`}
      </div>

      ${dm.compactContext && bgBlocksHtml ? `
        <details class="fold dec-bg-fold" data-keep="${h(bgKey)}" ${S.open.has(bgKey) ? 'open' : ''}>
          <summary><span>${h(tr('inbox.envBgToggle'))}</span>${icon('down', 16, 'chev')}</summary>
          <div class="dec-bg-body">${bgBlocksHtml}</div>
        </details>` : ''}

      ${gate && art?.sha ? `<div class="note-row"><label class="vh" for="approve-note">${h(tr('inbox.approveNote'))}</label><input id="approve-note" autocomplete="off" placeholder="${h(tr('inbox.approveNote'))}"></div>` : ''}

      <div class="composer-box">
        <div class="tabs" role="tablist" aria-label="${h(tr('inbox.inputModeAria'))}">
          <button type="button" role="tab" class="tab" data-action="inbox-mode" data-id="reply" aria-selected="${S.inbox.mode === 'reply'}" tabindex="${S.inbox.mode === 'reply' ? 0 : -1}">${h(tr('inbox.replyTab'))}</button>
          <button type="button" role="tab" class="tab" data-action="inbox-mode" data-id="ask" aria-selected="${S.inbox.mode === 'ask'}" tabindex="${S.inbox.mode === 'ask' ? 0 : -1}">${h(tr('inbox.askTab'))}</button>
        </div>
        ${S.inbox.mode === 'reply' ? `
          <form class="field-row" data-form="inbox-reply" data-id="${h(item.id)}" novalidate>
            <label class="vh" for="inbox-reply-input">${h(tr('inbox.replyLabel'))}</label>
            <input id="inbox-reply-input" autocomplete="off" data-enter="inbox-reply" placeholder="${h(tr('inbox.replyPlaceholder'))}">
            <button type="submit" class="btn">${icon('send', 18)}<span>${h(tr('send'))}</span></button>
          </form>
          ${S.replyWarn?.itemId === item.id ? `<p class="field-error" data-testid="reply-placeholder-warn" role="alert">${h(tr('inbox.reply.placeholderWarn'))}</p>` : ''}` : renderAskBox(item, { linked: dm.needsSuggestion })}
      </div>

      ${hasDevInfo ? `
        <button type="button" class="btn btn-quiet btn-inline" data-action="dev-toggle" aria-expanded="${S.inbox.dev}" aria-controls="dev-doc">${h(tr('inbox.devBtn'))} ${icon(S.inbox.dev ? 'up' : 'down', 16)}</button>
        <div class="dev-doc doc" id="dev-doc" ${S.inbox.dev ? '' : 'hidden'}>
          ${dm.devDetails.length ? `<dl class="decision-facts">${dm.devDetails.map(d => `<div class="decision-fact"><dt>${h(d.label)}</dt><dd class="mono">${h(d.text)}</dd></div>`).join('')}</dl>` : ''}
          ${dm.rawWaiting ? `<p class="meta mono">${h(dm.rawWaiting)}</p>` : ''}
          ${split.hasDev ? renderMarkdown(split.dev) : (item.error || item.sdlc?.action ? `<p class="mono">${h(item.error || item.sdlc.action)}</p>` : (!dm.rawWaiting && !dm.devDetails.length ? `<p class="mono">${h(tr('inbox.devEmpty'))}</p>` : ''))}
        </div>` : ''}

      <div class="tabs" role="tablist" aria-label="${h(tr('inbox.evAria'))}">
        ${evTabs().map(([id, label]) => `<button type="button" role="tab" class="tab" id="evtab-${id}" data-action="ev-tab" data-id="${id}" aria-selected="${activeTab === id}" aria-controls="ev-panel" tabindex="${activeTab === id ? 0 : -1}">${h(label)}${id === 'diff' && anns.length ? ` <span class="count">${anns.length}</span>` : ''}</button>`).join('')}
      </div>
      <div class="ev-panel" id="ev-panel" role="tabpanel" aria-labelledby="evtab-${activeTab}">${renderEvidencePanel(item, art, docLines, anns, evImgs)}</div>`;
  });
  addCopyButtons(host, COPY_OPTS);
  hydrateEvidenceImages(host);
  if (S.inbox.composerLine != null) $('#pl-text')?.focus({ preventScroll: true });
}

/* ───────────── Evidence screenshots: gallery + lightbox ───────────── */
function base64Bytes(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
  const text = atob(data), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
}
// The authenticated blob URL of one evidence picture; fetched once and shared by thumbnails and the lightbox.
function evidenceBlobUrl(id, src) {
  const key = `${id}::${src}`;
  const cached = S.evidenceBlobs.get(key);
  if (cached) return Promise.resolve(cached);
  if (S.evidenceFetches.has(key)) return S.evidenceFetches.get(key);
  const headers = AUTH_TOKEN ? { 'X-Todo-Token': AUTH_TOKEN } : {};
  const peer = peerItemByKey(id)?.peer;
  const picture = peer
    ? api('/api/peers', { method: 'POST', body: { op: 'evidence', machine: peer.machine, id: peer.id, src } })
      .then(({ type, data }) => new Blob([base64Bytes(data)], { type }))
    : fetch(`/api/evidence?id=${encodeURIComponent(id)}&src=${encodeURIComponent(src)}`, { headers })
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.blob(); });
  const job = picture
    .then(blob => { const url = URL.createObjectURL(blob); S.evidenceBlobs.set(key, url); return url; })
    .finally(() => S.evidenceFetches.delete(key));
  S.evidenceFetches.set(key, job);
  return job;
}

function hydrateEvidenceImages(host) {
  for (const img of $$('img[data-ev-id][data-ev-src]', host)) {
    const id = img.dataset.evId, src = img.dataset.evSrc;
    const cached = S.evidenceBlobs.get(`${id}::${src}`);
    if (cached) { if (img.getAttribute('src') !== cached) img.src = cached; continue; }
    evidenceBlobUrl(id, src)
      .then(url => { if (img.isConnected) img.src = url; })
      .catch(() => {
        img.alt = tr('inbox.imgFail', { alt: img.alt || 'Evidence' });
        img.closest('.ev-card')?.classList.add('is-broken');
      });
  }
}

// Items sharing this item's ticket (a decision card and its task card), so either view shows both screenshots.
function evidenceSiblings(item) {
  if (!item) return [];
  const key = ticketOf(item) || item?.link?.url || '';
  if (!key) return [];
  return S.items.filter(it => it.id !== item.id && (ticketOf(it) || it.link?.url || '') === key);
}
function evidenceFor(item) {
  if (!item) return [];
  // Another machine's item shows its own brief's pictures only; this machine's cards are not its siblings.
  if (item.peer) return collectEvidenceItems(item, S.artifacts.get(item.id)?.data || null, []);
  const sibs = evidenceSiblings(item);
  for (const sib of sibs) if (sib.brief) ensureArtifact(sib.id);
  return collectEvidenceItems(item, S.artifacts.get(item.id)?.data || null,
    sibs.map(sib => ({ item: sib, art: S.artifacts.get(sib.id)?.data || null })));
}

function evidenceBadgeHtml(img) {
  return img.badge ? `<span class="ev-badge ev-badge-${h(img.kind)}">${h(img.badge)}</span>` : '';
}

function evidenceGalleryHtml(imgs, { compact = false, heading = '' } = {}) {
  if (!imgs?.length) return '';
  const cards = imgs.map((img, i) => `<li><button type="button" class="ev-card" data-action="open-lightbox" data-ev-idx="${i}"
      data-ev-id="${h(img.itemId)}" data-ev-src="${h(img.target)}" data-ev-label="${h(img.label)}" data-ev-caption="${h(img.caption)}"
      data-ev-kind="${h(img.kind)}" data-ev-badge="${h(img.badge)}" title="${h(img.label)}" aria-label="${h(tr('ev.openAria', { label: img.caption }))}">
      <span class="ev-frame"><img data-ev-id="${h(img.itemId)}" data-ev-src="${h(img.target)}" alt="${h(img.caption)}" loading="lazy" decoding="async">
        ${evidenceBadgeHtml(img)}<span class="ev-zoom" aria-hidden="true">${icon('search', 16)}</span></span>
      <span class="ev-cap">${h(img.caption)}</span>
    </button></li>`).join('');
  return `<section class="ev-gallery${compact ? ' is-compact' : ''}" data-testid="evidence-gallery"${heading ? ` aria-label="${h(heading)}"` : ''}>
    ${heading ? `<h3 class="sub-title">${h(heading)} <span class="count">${imgs.length}</span></h3>` : ''}
    <ul class="ev-grid">${cards}</ul>
    <p class="meta ev-hint">${h(tr('ev.hint'))}</p>
  </section>`;
}

function openEvidenceLightbox(items, index = 0) {
  const dlg = $('#lightbox-dialog');
  if (!dlg || !items.length) return;
  S.lightbox = { items, index: Math.min(Math.max(0, index), items.length - 1), zoom: false };
  renderLightbox();
  openLayer(dlg);
  dlg.querySelector('.lightbox-close')?.focus();
}

function lightboxStep(delta) {
  const lb = S.lightbox;
  if (lb.items.length < 2) return;
  lb.index = (lb.index + delta + lb.items.length) % lb.items.length;
  lb.zoom = false;
  renderLightbox();
}

function lightboxToggleZoom() {
  S.lightbox.zoom = !S.lightbox.zoom;
  const dlg = $('#lightbox-dialog');
  const stage = dlg && $('.lightbox-stage', dlg);
  if (!stage) return;
  stage.classList.toggle('is-zoomed', S.lightbox.zoom);
  stage.scrollTop = 0; stage.scrollLeft = 0;
  const btn = $('[data-testid="lightbox-zoom"]', dlg);
  if (btn) {
    btn.setAttribute('aria-pressed', String(S.lightbox.zoom));
    $('span', btn).textContent = tr(S.lightbox.zoom ? 'lightbox.fit' : 'lightbox.actual');
  }
}

function renderLightbox() {
  const dlg = $('#lightbox-dialog');
  if (!dlg) return;
  const { items, index, zoom } = S.lightbox;
  const img = items[index];
  if (!img) { dlg.innerHTML = ''; return; }
  const many = items.length > 1;
  dlg.innerHTML = `<div class="lightbox-shell">
    <header class="lightbox-head">
      <div class="lightbox-titles">
        ${evidenceBadgeHtml(img)}
        <h2 id="lightbox-title" class="lightbox-title" title="${h(img.label)}">${h(img.caption)}</h2>
        ${many ? `<span class="lightbox-count mono" aria-label="${h(tr('lightbox.countAria', { n: index + 1, total: items.length }))}">${index + 1} / ${items.length}</span>` : ''}
      </div>
      <div class="lightbox-tools">
        <button type="button" class="btn btn-quiet" data-testid="lightbox-zoom" data-action="lightbox-zoom" aria-pressed="${zoom}">${icon('search', 16)}<span>${h(tr(zoom ? 'lightbox.fit' : 'lightbox.actual'))}</span></button>
        <button type="button" class="icon-btn lightbox-close" data-action="close-layer" aria-label="${h(tr('lightbox.close'))}">${icon('x', 20)}</button>
      </div>
    </header>
    <div class="lightbox-body">
      ${many ? `<button type="button" class="icon-btn lightbox-nav is-prev" data-action="lightbox-prev" aria-label="${h(tr('lightbox.prev'))}"><span aria-hidden="true">←</span></button>` : ''}
      <div class="lightbox-stage${zoom ? ' is-zoomed' : ''}" data-testid="lightbox-stage">
        <img class="lightbox-img" data-action="lightbox-zoom" alt="${h(img.caption)}" hidden>
        <p class="lightbox-status meta" role="status">${h(tr('lightbox.loading'))}</p>
      </div>
      ${many ? `<button type="button" class="icon-btn lightbox-nav is-next" data-action="lightbox-next" aria-label="${h(tr('lightbox.next'))}"><span aria-hidden="true">→</span></button>` : ''}
    </div>
    ${many ? `<ol class="lightbox-strip" aria-label="${h(tr('lightbox.stripAria'))}">${items.map((it, i) => `<li><button type="button" class="lightbox-pill${i === index ? ' is-current' : ''}" data-action="lightbox-jump" data-ev-idx="${i}" ${i === index ? 'aria-current="true"' : ''} title="${h(it.label)}">${it.badge ? `<b>${h(it.badge)}</b>` : ''}<span>${h(it.caption)}</span></button></li>`).join('')}</ol>` : ''}
    <p class="meta lightbox-keys">${h(tr(many ? 'lightbox.keys' : 'lightbox.keysOne'))}</p>
  </div>`;
  const el = $('.lightbox-img', dlg);
  const status = $('.lightbox-status', dlg);
  const show = url => {
    if (S.lightbox.items[S.lightbox.index] !== img || !el.isConnected) return;
    el.addEventListener('load', () => { el.hidden = false; status.hidden = true; }, { once: true });
    el.addEventListener('error', () => { status.textContent = tr('lightbox.error'); }, { once: true });
    el.src = url;
  };
  const cached = S.evidenceBlobs.get(`${img.itemId}::${img.target}`);
  if (cached) show(cached);
  else evidenceBlobUrl(img.itemId, img.target).then(show).catch(err => {
    if (S.lightbox.items[S.lightbox.index] !== img || !status.isConnected) return;
    status.textContent = tr('lightbox.errorDetail', { err: err?.message || err });
    status.classList.add('tone-risk');
  });
}

// Evidence cards from the gallery a clicked card belongs to, in on-screen order.
function lightboxItemsFrom(card) {
  const gallery = card.closest('.ev-gallery') || card.parentElement;
  return $$('.ev-card[data-action="open-lightbox"]', gallery).map(b => ({
    itemId: b.dataset.evId, target: b.dataset.evSrc, label: b.dataset.evLabel || '',
    caption: b.dataset.evCaption || b.dataset.evLabel || '', kind: b.dataset.evKind || 'capture', badge: b.dataset.evBadge || '',
  }));
}

function renderEmbeddedCmdBox(item) {
  const cmd = embeddedCommandOf(item);
  if (!cmd) return '';
  return `<div class="cmd" data-testid="embedded-cmd-box">
    <p class="meta">${h(tr('cmd.embeddedTitle'))}</p>
    <code>${h(cmd)}</code>
    <div class="controls">
      <button type="button" class="btn" data-testid="btn-copy-cmd" data-action="copy-cmd" data-cmd="${h(cmd)}">${icon('copy', 18)}<span>${h(tr('cmd.copyCmd'))}</span></button>
    </div>
  </div>`;
}

function openRunConfirmDialog(item) {
  const dlg = $('#run-dialog');
  if (!dlg || !item?.exec || !item.execPath) return;
  const argv = Array.isArray(item.exec.argv) ? item.exec.argv : [];
  const cmd = displayCommand(argv);
  const cwd = shellWord(item.exec.cwd || '');
  const why = visibleText(item.exec.why || tr('cmd.execDefaultWhy'));
  const resolved = visibleText(item.execPath || '').text;
  // Freeze exact id, version and resolved binary path shown to the user so background SSE edits cannot swap the command (TOCTOU).
  S.pendingExec = { id: item.id, version: item.version, path: item.execPath };
  dlg.innerHTML = `
    <header class="drawer-head">
      <div><p class="meta">${h(tr('cmd.execDialogKicker'))}</p><h2 id="run-title">${h(tr('cmd.execDialogTitle'))}</h2></div>
      <button type="button" class="icon-btn drawer-close" data-action="close-layer" aria-label="${h(tr('close'))}">${icon('x', 20)}</button>
    </header>
    <div class="drawer-body">
      <div class="cmd">
        <p class="meta">${h(tr('cmd.execDialogWhy'))} · ${h(why.text)}</p>
        <code>${h(cmd.text)}</code>
        <p class="meta">${h(tr('cmd.execBin'))} · <span class="mono">${h(resolved)}</span></p>
        <p class="meta">${h(tr('cmd.execCwd'))} · <span class="mono">${h(cwd.text)}</span></p>
        ${cmd.escaped || cwd.escaped || why.escaped ? `<p class="field-error">${h(tr('cmd.execEscapedWarn'))}</p>` : ''}
      </div>
      <div class="actions">
        <button type="button" class="btn btn-primary" data-action="exec-confirm" data-id="${h(item.id)}">${icon('terminal', 18)}<span>${h(tr('cmd.execDialogConfirm'))}</span></button>
        <button type="button" class="btn" data-action="close-layer">${h(tr('cancel'))}</button>
      </div>
    </div>`;
  openLayer(dlg);
  dlg.querySelector('[data-action="close-layer"]')?.focus();
}

// Which AI answers on this computer, or why none can. The text carries the state; the dot only repeats it.
function aiLinkHtml(item, entry) {
  const link = aiLink(entry);
  const text = link.state === 'checking' ? tr('ai.checking') : link.state === 'ready' ? tr('ai.ready', { names: link.names })
    : tr(`ai.off.${link.reason}`, { error: entry?.offDetail || entry?.loadError || '' });
  const again = link.state === 'off' ? `<button type="button" class="btn btn-quiet" data-testid="btn-ai-recheck" data-action="ai-recheck" data-id="${h(item.id)}">${h(tr('ai.recheck'))}</button>` : '';
  return `<p class="ai-link" data-testid="ai-link" data-state="${link.state}"><span class="ph-dot" aria-hidden="true"></span><span>${h(text)}</span>${again}</p>`;
}

// A card with no suggested reply: one click has the AI read the card and propose the line to send.
// The suggestion lives in the card's saved AI conversation, so it is still here after a reload.
function renderSuggestionBox(item) {
  const entry = S.asks.get(item.id);
  if (!entry?.loaded && !entry?.loading) void ensureAsk(item.id, { render: true });
  const msgs = entry?.messages || [];
  const asking = Boolean(entry?.streaming) && isSuggestionPrompt(msgs.at(-1)?.text);
  const found = asking ? null : latestSuggestion(msgs, item.waiting);
  // A failed ask keeps an older suggestion on screen; the error says the new one did not come.
  const failed = !asking && entry?.error && isSuggestionPrompt(entry.lastAsked) && promptAsks(entry.lastAsked, item.waiting) ? entry.error : '';
  const failedHtml = failed ? `<p class="field-error">${h(failed)}</p>` : '';
  // On a choice card only an option's own value is sent with one click.
  const value = found && !found.unparsed ? suggestionValue(found.answer, item.choices) : '';
  const loop = analyzeReplyLoop(item);
  const off = aiLink(entry).state === 'off', linkHtml = aiLinkHtml(item, entry);
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const alreadySent = Boolean(value && loop.lastReply && norm(value) === norm(loop.lastReply));
  const oneClick = Boolean(value) && !found.hasBlank && !alreadySent;
  const getBtn = (primary, label) => `<button type="button" class="btn${primary ? ' btn-primary btn-lg' : ''}" data-testid="btn-get-suggestion" data-action="ask-suggestion" data-id="${h(item.id)}"${entry?.streaming ? ' aria-disabled="true"' : ''}>${primary ? icon('check', 18) : ''}<span>${h(label)}</span></button>`;
  if (asking) {
    return `<div class="pick" data-testid="suggestion-box">
      <p class="pick-kicker">${h(tr('inbox.suggest.kicker'))}</p>
      <p class="chat-step"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span>${h(tr('inbox.suggest.working'))} · ${h(stepLabel(entry.step))}</p>
    </div>`;
  }
  if (found?.unparsed) {
    return `<div class="pick" data-testid="suggestion-box">
      <p class="pick-kicker">${h(tr('inbox.suggest.unparsed'))}</p>
      <div class="doc">${renderMarkdown(found.text)}</div>
      ${failedHtml}
      ${off ? '' : `<div class="actions">${getBtn(false, tr('inbox.suggest.again'))}</div>`}
      ${linkHtml}
    </div>`;
  }
  if (found) {
    return `<div class="pick" data-testid="suggestion-box">
      <p class="pick-kicker">${h(tr('inbox.suggest.kicker'))}</p>
      <h3 class="pick-label">${h(found.answer)}</h3>
      ${found.why ? `<p class="pick-why">${h(found.why)}</p>` : ''}
      ${found.hasBlank ? `<p class="meta">${h(tr('inbox.suggest.blank'))}</p>` : alreadySent ? `<p class="meta tone-warn" data-testid="suggestion-already-sent">${h(tr('inbox.suggest.alreadySent'))}</p>` : !value ? `<p class="meta">${h(tr('inbox.suggest.noOption'))}</p>` : ''}
      ${failedHtml}
      <div class="actions">
        ${oneClick ? `<button type="button" class="btn btn-primary btn-lg" data-testid="btn-send-suggestion" data-action="pick-choice" data-id="${h(item.id)}" data-opt="${h(value)}">${icon('check', 18)}<span>${h(tr('inbox.suggest.send'))}</span></button>` : ''}
        <button type="button" class="btn${oneClick ? '' : ' btn-primary btn-lg'}" data-testid="btn-edit-suggestion" data-action="edit-suggestion" data-id="${h(item.id)}" data-text="${h(found.answer)}">${h(tr('inbox.suggest.edit'))}</button>
        ${off ? '' : getBtn(false, tr('inbox.suggest.again'))}
      </div>
      ${linkHtml}
    </div>`;
  }
  if (off) {
    return `<div class="pick" data-testid="suggestion-box">
    <p class="pick-kicker">${h(tr('inbox.suggest.off'))}</p>
    <p class="pick-why">${h(tr('inbox.suggest.offHelp'))}</p>
    ${linkHtml}
  </div>`;
  }
  return `<div class="pick" data-testid="suggestion-box">
    <p class="pick-kicker">${h(tr('inbox.suggest.none'))}</p>
    <p class="pick-why">${h(tr('inbox.suggest.help'))}</p>
    ${failedHtml}
    <div class="actions">${getBtn(true, tr('inbox.suggest.get'))}</div>
    ${linkHtml}
  </div>`;
}

// linked: the suggestion box above already says which AI answers.
function renderAskBox(item, { linked = false } = {}) {
  const entry = S.asks.get(item.id) || { loaded: false, loading: false, streaming: false, engines: [], engine: '', messages: [], text: '', step: null, error: '' };
  if (!entry.loaded && !entry.loading) void ensureAsk(item.id);
  const msgs = entry.messages || [];
  return `
    ${msgs.length || entry.streaming ? `<div class="ask-log" data-scroll-keep="ask-log">
      ${msgs.map(m => `<div class="ask-msg${m.role === 'you' || m.role === 'user' ? ' you' : ''}"><p class="meta">${m.role === 'you' || m.role === 'user' ? h(tr('inbox.you')) : `${h(m.engine || 'AI')}${m.seconds ? ` · ${h(tr('inbox.sec', { n: m.seconds }))}` : ''}`}</p><div class="doc">${renderMarkdown(m.text)}</div>${m.read?.length ? `<p class="meta">${h(tr('inbox.readFiles', { files: m.read.join(', ') }))}</p>` : ''}</div>`).join('')}
      ${entry.streaming ? `<div class="ask-msg"><p class="chat-step"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span>${h(stepLabel(entry.step))}</p>${entry.text ? `<div class="doc">${renderMarkdown(entry.text)}</div>` : ''}</div>` : ''}
    </div>` : ''}
    ${entry.error ? `<p class="field-error">${h(entry.error)}</p>` : ''}
    ${linked ? '' : aiLinkHtml(item, entry)}
    <form class="field-row" data-form="inbox-ask" data-id="${h(item.id)}" novalidate>
      <label class="vh" for="inbox-ask-input">${h(tr('inbox.askLabel'))}</label>
      <input id="inbox-ask-input" autocomplete="off" data-enter="inbox-ask" placeholder="${h(tr('inbox.askPlaceholder'))}">
      <button type="submit" class="btn" ${entry.streaming || aiLink(entry).state === 'off' ? 'aria-disabled="true"' : ''}>${h(entry.streaming ? tr('inbox.asking') : tr('inbox.askBtn'))}</button>
    </form>`;
}

function renderEvidencePanel(item, art, docLines, anns, evImgs = []) {
  const runs = feedRunsFor(item);
  switch (S.inbox.tab) {
    case 'metrics': {
      const okRuns = runs.filter(r => r.outcome === 'ok').length;
      const totalTokens = runs.reduce((s, r) => s + (Number(r.tokens) || 0), 0);
      const costRuns = runs.filter(r => r.costUsd != null);
      const totalCost = costRuns.reduce((s, r) => s + Number(r.costUsd), 0);
      const rows = [
        [tr('inbox.metrics.runs'), runs.length ? tr('inbox.metrics.runsVal', { total: runs.length, ok: okRuns }) : tr('inbox.metrics.noFeed'), runs.length && okRuns === runs.length ? 'live' : ''],
        [tr('inbox.metrics.tokens'), runs.length ? `${fmtTokens(totalTokens)} · ${costRuns.length ? fmtCost(totalCost) : tr('inbox.metrics.noCost')}` : tr('inbox.metrics.noRec'), ''],
        [tr('inbox.metrics.state'), tr('inbox.metrics.eventsVal', { status: item.status, n: (item.events || []).length }), item.status === 'blocked' ? 'risk' : ''],
      ];
      return `<ul class="list">${rows.map(([label, val, tone]) => `<li class="li"><span class="li-main"><span>${h(label)}</span><span class="meta mono">${h(val)}</span></span><span class="status${tone ? ' tone-' + tone : ''}">${h(tone === 'live' ? tr('inbox.metrics.ok') : tone === 'risk' ? tr('inbox.metrics.warn') : tr('inbox.metrics.obs'))}</span></li>`).join('')}</ul>
        ${S.feed?.generatedAt ? `<p class="meta">${h(tr('inbox.metrics.feedRef', { source: S.feed.source || 'feed', at: String(S.feed.generatedAt).slice(0, 16).replace('T', ' ') }))}</p>` : ''}`;
    }
    case 'diff': {
      if (!art?.markdown) {
        return `<p class="empty-line">${h(S.artifacts.get(item.id)?.loading ? tr('inbox.diff.loading') : tr('inbox.diff.none'))}</p>`;
      }
      const mdExport = exportMarkdown({
        key: ticketOf(item) || item.id, title: item.title, file: art.file, sha: art.sha,
        lines: docLines, annotations: anns, choice: S.ws.prefs.lastChoice || '', lang: L(),
      });
      return `<p class="meta">${h(tr('inbox.diff.hint'))} · <span class="mono">${h(art.file || '')}</span></p>
        ${viewerHtml({ lines: docLines, annotations: anns, openLine: S.inbox.composerLine, composerKind: S.inbox.composerKind, icon, lang: L() })}
        <details class="fold" data-keep="export" ${S.open.has('export') ? 'open' : ''}>
          <summary><span>${h(tr('inbox.diff.export'))}</span><span class="count">${anns.length}</span>${icon('down', 18, 'chev')}</summary>
          <pre class="term mono" id="export-pre">${h(mdExport)}</pre>
          <div class="export-actions">
            <button type="button" class="btn btn-quiet" data-action="copy-export" data-id="${h(item.id)}">${h(tr('inbox.diff.copyExport'))}</button>
            ${anns.length ? `<button type="button" class="btn" data-action="send-annotations" data-id="${h(item.id)}">${h(tr('inbox.diff.sendNotes', { n: anns.length }))}</button>` : ''}
          </div>
        </details>`;
    }
    case 'logs': {
      const evLogs = (item.events || []).slice(-12).reverse();
      return `<div class="logs">
        ${runs.length ? `<h3 class="sub-title">${h(tr('inbox.logs.runs'))} <span class="count">${runs.length}</span></h3>
          <ul class="list">${runs.map(r => `<li class="li"><span class="li-main"><span>${h(r.label || tr('run'))}</span><span class="meta mono">${h(String(r.startedAt || '').slice(5, 16).replace('T', ' '))} · ${fmtTokens(r.tokens)} · ${fmtCost(r.costUsd)}</span></span><span class="status${r.outcome === 'ok' ? ' tone-live' : ' tone-risk'}">${h(r.outcome || 'unknown')}</span></li>`).join('')}</ul>` : ''}
        <h3 class="sub-title">${h(tr('inbox.logs.events'))} <span class="count">${evLogs.length}</span></h3>
        <pre class="term mono">${evLogs.map(e => `[${h(e.at || '')}] ${h(e.who || '')}: ${h(e.what || '')}`).join('\n') || h(tr('inbox.logs.empty'))}</pre>
      </div>`;
    }
    case 'overview':
    case 'checks': {
      if (art?.markdown) {
        // The clickable gallery above the actions already shows these screenshots; drop the dead-text Evidence line.
        const plain = splitDevSection(art.markdown).plain;
        return `<div class="doc">${renderMarkdown(evImgs.length ? stripAtAGlanceEvidenceLine(plain) : plain)}</div>`;
      }
      const notes = Array.isArray(item.notes) ? item.notes.filter(Boolean) : [];
      if (notes.length) {
        return `<ul class="list">${notes.slice(-6).reverse().map(n => `<li class="li"><span class="li-main"><span>${h(n)}</span></span></li>`).join('')}</ul>`;
      }
      return `<p class="empty-line">${h(tr('inbox.overview.empty'))}</p>`;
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
    const elapsed = Number.isFinite(mins) && mins >= 1 ? tr('board.minAgo', { n: mins }) : tr('board.justNow');
    const text = [tr('board.runningLabel'), elapsed, item.working.what].filter(Boolean).join(' · ');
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
  // Factory-fix cards carry raw diagnostics; show the plain sentence (callers keep `raw` in the title tooltip).
  if (FACTORY_FIX_TAG_RX.test(raw.trim())) return cleanDecisionTitle(raw, ti?.label || '', L()).text;
  if (!ti?.label) return raw;
  const escaped = ti.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = raw.replace(new RegExp(`^\\[${escaped}\\]\\s*`), '');
  return stripped || raw;
}

function phaseRailHtml(phase, compact = false) {
  if (phase === 'general') return '';
  const idx = phase === 'done' ? SDLC_PHASES.length : Math.max(0, SDLC_PHASES.indexOf(phase));
  const label = phase === 'done' ? tr('board.railDone') : tr('board.railStep', { step: idx + 1, label: phaseLabelOf(phase) });
  const segs = SDLC_PHASES.map((_, i) => {
    const cls = phase === 'done' ? 'phase-seg is-passed phase-done'
      : i < idx ? 'phase-seg is-passed'
      : i === idx ? `phase-seg is-current phase-${phase}`
      : 'phase-seg';
    return `<span class="${cls}"></span>`;
  }).join('');
  return `<div class="phase-rail${compact ? ' phase-rail-sm' : ''}" role="img" aria-label="${h(label)}" title="${h(label)}">${segs}</div>`;
}

function priorityCtx(item) {
  const feedEntry = feedEntryOf(S.feed, [item]);
  return { live: workingActivityOf(item).live, phase: phaseOf(item), feedEntry, hasGate: Boolean(gateOf(item)) };
}
const sortByPriority = list => sortTasksByPriority(list, priorityCtx);
const sortDone = list => sortDoneNewestFirst(list, item => feedEntryOf(S.feed, [item]));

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
    ${mode === 'kanban' ? `<div class="seg board-group-switch" role="group" aria-label="${h(tr('board.groupAria'))}">
      <button type="button" class="seg-btn" data-testid="kanban-group-status" data-action="kanban-group" data-id="status" aria-pressed="${group === 'status'}">${h(tr('board.groupStatus'))}</button>
      <button type="button" class="seg-btn" data-testid="kanban-group-stage" data-action="kanban-group" data-id="stage" aria-pressed="${group === 'stage'}">${h(tr('board.groupStage'))}</button>
    </div>` : ''}
    <div class="phase-filter" role="group" aria-label="${h(tr('board.filterAria'))}">
      ${btn('all', tr('board.filterAll'), allOpen.length)}
      ${btn('working', tr('board.filterRunning'), liveCount, `col-working${liveCount ? ' is-pulse' : ''}`)}
      ${SDLC_PHASES.map(p => btn(p, phaseLabelOf(p), counts[p], `phase-${p}`)).join('')}
    </div>
    <p class="board-sort meta" data-testid="board-sort" title="${h(tr('board.priorityOrderTitle'))}">${h(tr('board.priorityOrder'))}</p>
  </div>`;
}

function knownProjects() {
  const counts = new Map();
  const names = new Map();
  for (const p of S.briefs.data?.projects || []) {
    if (p?.path && typeof p.path === 'string') {
      counts.set(p.path, counts.get(p.path) || 0);
      names.set(p.path, p.name || p.path.split(/[\\/]/).pop() || p.path);
    }
  }
  for (const it of S.items) {
    if (it?.project && typeof it.project === 'string') {
      counts.set(it.project, (counts.get(it.project) || 0) + 1);
      if (!names.has(it.project)) names.set(it.project, it.project.split(/[\\/]/).pop() || it.project);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([p, count]) => ({ path: p, name: names.get(p) || p, count }));
}

function defaultProjectPath() {
  const saved = S.ws.prefs.defaultProject;
  if (saved === '__none__') return '';
  if (saved) return saved;
  return knownProjects()[0]?.path || '';
}

function adviceIdForItem(item) {
  for (const e of item?.events || []) {
    const m = typeof e?.what === 'string' ? e.what.match(/^advice:([a-z0-9_-]{1,64})$/) : null;
    if (m) return m[1];
  }
  return '';
}

function adviceForItem(item) {
  const id = adviceIdForItem(item);
  return id ? adviceById(id) : null;
}

function todoWorkerQueuePos(item) {
  if (!item || item.done) return 0;
  const q = S.feed?.jobs?.['todo-worker']?.queueIds;
  if (!Array.isArray(q)) return 0;
  const idx = q.indexOf(item.id);
  return idx >= 0 ? idx + 1 : 0;
}

function todoWorkerNextClock() {
  const next = S.feed?.jobs?.['todo-worker']?.nextRunAt;
  if (!next || typeof next !== 'string') return '';
  const d = new Date(next);
  if (!Number.isFinite(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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
    needs: sortByPriority(raw.needs.filter(match)),
    working: sortByPriority(raw.working.filter(match)),
    others: sortByPriority(raw.others.filter(match)),
    done: filter === 'all' ? sortDone(raw.done) : [],
  };
  const mode = S.ws.prefs.boardView || 'kanban';
  const group = S.board.kanbanGroup || 'status';
  const sub = tr('board.sub', {
    needs: raw.needs.length,
    working: raw.working.length,
    live: liveCount ? tr('board.livePart', { n: liveCount }) : '',
    done: raw.done.length,
  });
  preserve(panel, () => {
    panel.innerHTML = `
      ${viewHead('board', tr('board.title'), sub, `
        <div class="seg view-switch" role="group" aria-label="${h(tr('board.viewAria'))}">
          <button type="button" class="seg-btn" data-testid="board-view-kanban" data-action="board-view" data-id="kanban" aria-pressed="${mode === 'kanban'}">${h(tr('board.kanban'))}</button>
          <button type="button" class="seg-btn" data-testid="board-view-list" data-action="board-view" data-id="list" aria-pressed="${mode === 'list'}">${h(tr('board.list'))}</button>
        </div>
        <button type="button" class="btn" data-action="open-adv-goals" aria-haspopup="dialog">${h(tr('advb.goalsBtn'))}</button>
        <button type="button" class="btn btn-primary" data-action="new-task" aria-expanded="${S.board.composer}" aria-controls="composer">${icon('plus', 18)}<span>${h(tr('board.newTask'))}</span></button>`)}
      <form class="composer" id="composer" data-form="decompose" novalidate ${S.board.composer ? '' : 'hidden'}>
        <label class="composer-label" for="decompose-input">${h(tr('board.composerLabel'))}</label>
        <div class="field-row">
          <input id="decompose-input" data-testid="decompose-input" name="goal" autocomplete="off" enterkeyhint="send" data-enter="decompose"
            placeholder="${h(tr('board.composerPlaceholder'))}" aria-describedby="decompose-error">
          <button type="submit" class="btn btn-primary">${h(tr('board.composerSubmit'))}</button>
        </div>
        ${(() => {
          const projects = knownProjects();
          const chosen = defaultProjectPath();
          const nextClock = todoWorkerNextClock();
          return `<div class="composer-meta">
            <div class="composer-project">
              <label for="composer-project">${h(tr('board.projectLabel'))}</label>
              <select id="composer-project" name="project" data-change="composer-project">
                ${projects.map(p => `<option value="${h(p.path)}" ${chosen === p.path ? 'selected' : ''}>${h(p.name)}</option>`).join('')}
                <option value="" ${!chosen ? 'selected' : ''}>${h(tr('board.projectNone'))}</option>
              </select>
            </div>
            ${nextClock ? `<p class="composer-hint tnum">${h(tr('board.composerHint', { at: nextClock }))}</p>` : ''}
          </div>`;
        })()}
        <p class="field-error" id="decompose-error" hidden></p>
        <div class="presets" role="group" aria-label="${h(tr('board.presetsLabel'))}">
          <p class="presets-label">${h(tr('board.presetsLabel'))}</p>
          ${activePresets().map((p, i) => `<button type="button" class="preset" data-action="preset" data-id="${i}">${h(p)}</button>`).join('')}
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
    <p class="kcol-sub tone-live"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span>${h(tr('board.liveNow', { n: live.length }))}</p>
    <ul class="kcards">${live.map(it => kanbanCard(it, 'working')).join('')}</ul>
    <p class="kcol-sub">${h(tr('board.queued', { n: queued.length }))}</p>
    <ul class="kcards">${queued.map(it => kanbanCard(it, 'working')).join('')}</ul>`;
}

function renderKanban({ needs, working, others, done }) {
  const doneEmpty = (S.board.phaseFilter || 'all') !== 'all' ? tr('board.empty.doneFiltered') : tr('board.empty.done');
  const hasLiveWorking = working.some(it => workingActivityOf(it).live);
  const cols = [
    ['needs', tr('board.col.needs'), needs, tr('board.empty.needs')],
    ['working', tr('board.col.working'), working, tr('board.empty.working')],
    ['others', tr('board.col.others'), others, tr('board.empty.others')],
    ['done', tr('board.col.done'), done.slice(0, 20), doneEmpty],
  ];
  return `<div class="kanban" role="region" aria-label="${h(tr('board.kanbanStatusAria'))}">${cols.map(([id, label, list, empty]) => `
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
  const rest = [...sortByPriority(general), ...done.slice(0, 20)];
  return `<div class="kanban kanban-stages" role="region" aria-label="${h(tr('board.kanbanStageAria'))}">${SDLC_PHASES.map((p, idx) => {
    const list = sortByPriority(byStage[p]);
    const hasLive = list.some(it => workingActivityOf(it).live);
    return `<section class="kcol kcol-${p}" aria-labelledby="kcol-stage-${p}">
      <h2 class="kcol-head" id="kcol-stage-${p}">
        <span class="ph-dot phase-${p}${hasLive ? ' is-pulse' : ''}" aria-hidden="true"></span>
        <span>${idx + 1}. ${h(phaseLabelOf(p))}</span><span class="count">${list.length}</span>
      </h2>
      ${list.length ? `<ul class="kcards">${list.map(it => kanbanCard(it, needsHuman(it) ? 'needs' : turnOf(it).actor === 'others' ? 'others' : 'working', true)).join('')}</ul>`
        : `<p class="kcol-empty">${h(tr('board.empty.stage'))}</p>`}
    </section>`;
  }).join('')}</div>
  ${rest.length ? `<details class="group group-more board-list" data-keep="stage-rest" ${S.open.has('stage-rest') ? 'open' : ''}>
    <summary><span>${h(tr('board.stageRest'))}</span><span class="count">${rest.length}</span>${icon('down', 18, 'chev')}</summary>
    <ul class="rows">${rest.map(boardRow).join('')}</ul>
  </details>` : ''}`;
}

const KSEP = '<span class="sep" aria-hidden="true"></span>';
function originBadgeHtml(feedEntry) {
  return feedEntry?.origin === 'self-discovered'
    ? `<span class="badge badge-origin" title="${h(tr('board.originTitle'))}">${h(tr('board.originDiscovered'))}</span>`
    : '';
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
  const phaseLabel = phaseLabelOf(phase);
  const showChip = feedEntry?.chip && feedEntry.chip !== phaseLabel;
  const serviceLabel = feedEntry?.service || (item.project ? item.project.split(/[\\/]/).pop() : '');
  const turn = turnOf(item);
  const advId = adviceIdForItem(item);
  const adv = advId ? adviceById(advId) : null;
  const qPos = todoWorkerQueuePos(item);
  const adviceBadge = advId ? `<span class="badge badge-advice">${h(adv ? handleOf(adv.advisorId) : tr('board.adviceBadge'))}</span>` : '';
  const metaHtml = meta
    ? `<span>${h(handleOf(meta.lead))}</span>${KSEP}<span class="mono">${h(meta.model)}</span>${KSEP}<span class="mono">${h(meta.ratio)}</span>`
    : [serviceLabel ? `<span>${h(serviceLabel)}</span>` : '', !act.live && qPos > 0 ? `<span class="tnum">${h(tr('board.queuePos', { n: qPos }))}</span>` : '', turn.kind === 'handoff' ? `<span>${h(tr('board.handoffWait'))}</span>` : ''].filter(Boolean).join(KSEP);
  const topHtml = [
    inStageView
      ? (colId === 'needs' && !blocked ? `<span class="badge badge-accent">${h(tr('board.badgeNeeds'))}</span>` : colId === 'others' ? `<span class="phase-pill phase-others">${h(tr('board.badgeOthers'))}</span>` : '')
      : `<span class="phase-pill phase-${phase}">${h(phaseLabel)}</span>`,
    blocked ? `<span class="phase-pill phase-blocked">${h(tr('board.badgeBlocked'))}</span>` : '',
    showChip ? `<span class="badge mono">${h(feedEntry.chip)}</span>` : '',
    meta?.goal ? `<span class="badge badge-accent">${h(tr('board.goalTag', { stage: stageDisplay(meta.goal.stage).shortLabel }))}</span>` : '',
  ].filter(Boolean).join('');
  return `<li class="kcard${stateClass}${S.board.newIds.has(item.id) ? ' is-new' : ''}">
    ${topHtml ? `<div class="kcard-top">${topHtml}</div>` : ''}
    ${phaseRailHtml(phase)}
    <button type="button" class="kcard-title" data-action="open-task" data-id="${h(item.id)}"${displayTitle !== item.title ? ` title="${h(item.title)}"` : ''}>${h(displayTitle)}</button>
    ${act.live ? `<div class="live-chip" title="${h(act.text)}"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span><span class="live-chip-text">${h(act.text)}</span></div>` : ''}
    ${metaHtml ? `<div class="kcard-meta">${metaHtml}</div>` : ''}
    ${meta ? `<progress class="meter" value="${meta.pct}" max="100" aria-label="${h(tr('board.progressAria', { pct: meta.pct }))}"></progress>` : ''}
    <div class="kcard-foot">
      <span class="kcard-ids">${ti ? ticketAnchorHtml(ti) : `<span class="meta mono">${h(item.id)}</span>`}${originBadgeHtml(feedEntry)}${adviceBadge}</span>
      ${colId === 'needs' ? `<button type="button" class="btn btn-quiet" data-action="goto-decision" data-id="${h(item.id)}">${h(tr('board.openDecision'))}</button>` : ''}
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
  return `${group('needs', tr('board.col.needs'), needs, tr('board.listEmptyNeeds'))}
    ${group('working', tr('board.listWorkingTitle'), working, tr('board.listEmptyWorking'))}
    <details class="group group-more board-list" data-keep="board-rest" ${S.open.has('board-rest') ? 'open' : ''}>
      <summary><span>${h(tr('board.listRest'))}</span><span class="count">${rest.length}</span>${icon('down', 18, 'chev')}</summary>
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
  const advId = adviceIdForItem(item);
  const adv = advId ? adviceById(advId) : null;
  const qPos = todoWorkerQueuePos(item);
  const adviceBadge = advId ? `<span class="badge badge-advice">${h(adv ? handleOf(adv.advisorId) : tr('board.adviceBadge'))}</span>` : '';
  const statusWord = item.done ? tr('phase.done') : turn.actor === 'others' ? tr('board.col.others') : blocked ? tr('board.badgeBlocked') : act.live ? tr('board.runningLabel') : qPos > 0 ? tr('board.queuePos', { n: qPos }) : turn.kind === 'handoff' ? tr('board.handoffWait') : tr('board.statusWait');
  const tone = blocked ? 'risk' : act.live ? 'live' : '';
  const rowState = blocked ? ' is-blocked' : act.live ? ' is-working' : '';
  return `<li class="row${rowState}${S.board.newIds.has(item.id) ? ' is-new' : ''}">
    <div class="row-main">
      <button type="button" class="row-title-btn" data-action="open-task" data-id="${h(item.id)}"${displayTitle !== item.title ? ` title="${h(item.title)}"` : ''}>${h(displayTitle)}</button>
      <div class="row-sub">
        <span class="phase-pill phase-${phase}">${h(phaseLabelOf(phase))}</span>
        ${blocked ? `<span class="phase-pill phase-blocked">${h(tr('board.badgeBlocked'))}</span>` : ''}
        ${phaseRailHtml(phase, true)}
        ${originBadgeHtml(feedEntry)}${adviceBadge}
        ${act.live
          ? `<span class="live-chip" title="${h(act.text)}"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span><span class="live-chip-text">${h(act.text)}</span></span>`
          : `<span class="row-meta">${meta ? `${h(handleOf(meta.lead))} · ${h(meta.model)} · ${h(meta.ratio)}` : h(feedEntry?.service || (item.project ? item.project.split(/[\\/]/).pop() : tr('board.personal')))}</span>`}
      </div>
    </div>
    ${ti ? ticketAnchorHtml(ti) : '<span></span>'}
    ${need
      ? `<button type="button" class="row-side link" data-action="goto-decision" data-id="${h(item.id)}">${h(tr('board.openDecision'))}</button>`
      : `<span class="row-side status${tone ? ' tone-' + tone : ''}">${h(statusWord)}</span>`}
  </li>`;
}

/* ───────────── Tab 3: Advisors · #goals Full-Auto · Group Chat ───────────── */
/* ───────────── Tab 3: Advisors · proactive briefs (Split Desk Reader) ─────────────
   Advisors check the board, the knowledge base and the project folders on a schedule (/api/advisor-briefs) and
   leave advice only when they find something grounded. The list sits in a sticky left desk; the right canvas
   reads one brief. #goals, direct questions and the check settings live behind named drawers. */
const BRIEF_SCHEDULES = ['weekday', 'every4h', 'morning', 'manual'];
const BRIEF_PRI = { urgent: 0, suggestion: 1, fyi: 2 };
const BRIEF_SOURCES = ['knowledge', 'tickets', 'projects', 'factory'];
const BRIEF_KINDS = ['memory', 'ticket', 'code', 'factory'];
const BRIEF_POLL_MS = 60000;
const briefData = () => S.briefs.data;
const briefAdvices = () => S.briefs.data?.advices || [];
const adviceById = id => briefAdvices().find(a => a.id === id) || null;
const liveAdvices = () => briefAdvices().filter(a => a.status !== 'resolved');
const unreadAdviceCount = () => briefAdvices().filter(a => a.status === 'unread').length;
const briefPri = a => (a?.priority in BRIEF_PRI ? a.priority : 'suggestion');
const briefText = text => h(text).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
const briefHeaders = () => ({ 'Content-Type': 'application/json', ...(AUTH_TOKEN ? { 'X-Todo-Token': AUTH_TOKEN } : {}) });

function followState(id) {
  let st = S.briefs.follow.get(id);
  if (!st) {
    st = { open: false, sending: false, abort: null, q: '', step: null, text: '', error: '', lastQ: '', draft: '' };
    S.briefs.follow.set(id, st);
  }
  return st;
}

function normalizeBriefs(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const cfg = data.config && typeof data.config === 'object' ? data.config : {};
  const scan = data.lastScan && typeof data.lastScan === 'object' ? data.lastScan : {};
  const list = value => (Array.isArray(value) ? value : []);
  return {
    config: {
      enabled: cfg.enabled === true,
      schedule: BRIEF_SCHEDULES.includes(cfg.schedule) ? cfg.schedule : 'weekday',
      advisorMode: cfg.advisorMode === 'custom' ? 'custom' : 'all',
      selectedAdvisors: list(cfg.selectedAdvisors),
      sources: Object.fromEntries(BRIEF_SOURCES.map(k => [k, cfg.sources?.[k] !== false])),
      enabledProjects: list(cfg.enabledProjects),
    },
    lastScan: { ...scan, at: typeof scan.at === 'string' ? scan.at : '', advised: list(scan.advised), silent: list(scan.silent), failed: list(scan.failed), checked: list(scan.checked) },
    advices: list(data.advices).filter(a => a && typeof a.id === 'string').map(a => ({
      ...a,
      evidence: list(a.evidence),
      recommendations: list(a.recommendations),
      followUps: list(a.followUps),
      read: list(a.read),
    })),
    engines: list(data.engines),
    off: typeof data.off === 'string' ? data.off : '',
    error: typeof data.error === 'string' ? data.error : '',
    projects: list(data.projects).filter(p => p && typeof p.path === 'string'),
    nextRunAt: typeof data.nextRunAt === 'string' ? data.nextRunAt : '',
    busy: data.busy === true,
  };
}

function renderBriefViews() {
  if (WINDOW_KIND) return;
  renderNav();
  if (S.tab === 'advisors') renderAdvisors();
  // The advisor-brief timer is a scheduled job too: its card, lane and drawer follow the briefs state.
  if (S.tab === 'automation' && S.autoView === 'jobs') renderAutomation();
  const dlg = activeDetailDialog();
  if (dlg && (S.layer.kind === 'adv-settings' || S.layer.kind === 'adv-evidence' || S.layer.kind === 'job')) renderActiveLayer(dlg);
}

async function loadBriefs() {
  if (WINDOW_KIND) return;
  // A change that lands during a fetch is fetched again afterwards, not dropped.
  if (S.briefs.loading) { S.briefs.again = true; return; }
  S.briefs.loading = true;
  S.briefs.again = false;
  try {
    const data = await api('/api/advisor-briefs');
    // A running stream owns the list until its done event; the next refresh picks up the rest.
    if (!S.briefs.scanning) S.briefs.data = normalizeBriefs(data);
    S.briefs.error = '';
  } catch (err) {
    S.briefs.error = err.message;
  } finally {
    S.briefs.loading = false;
    S.briefs.loaded = true;
    S.briefs.fetchedAt = Date.now();
  }
  renderBriefViews();
  applyCarriedFollows();
  if (S.briefs.again) void loadBriefs();
}

function briefDayLabel(iso, { bare = false } = {}) {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return '';
  const time = timeShort(date);
  const day = new Date(date); day.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((day - today) / 86400000);
  if (diff === 0) return bare ? time : tr('advb.today', { t: time });
  if (diff === 1) return tr('advb.tomorrow', { t: time });
  return tr('advb.onDay', { m: date.getMonth() + 1, d: date.getDate(), t: time });
}

function briefActiveIds() {
  const all = S.ws.advisors.map(a => a.id);
  const cfg = briefData()?.config;
  return cfg?.advisorMode === 'custom' ? all.filter(id => cfg.selectedAdvisors.includes(id)) : all;
}
const briefSourceCount = () => BRIEF_SOURCES.filter(k => briefData()?.config.sources[k]).length;

function advisorBriefStatus(id) {
  const d = briefData();
  if (!briefActiveIds().includes(id)) return 'off';
  if (liveAdvices().some(a => a.advisorId === id)) return 'advice';
  if (d?.lastScan.failed.some(f => f?.advisorId === id)) return 'failed';
  if (d?.lastScan.silent.some(s => s?.advisorId === id)) return 'silent';
  return 'pending';
}

function sortAdvices(list) {
  return [...list].sort((a, b) =>
    (a.status === 'snoozed') - (b.status === 'snoozed')
    || (b.fresh ? 1 : 0) - (a.fresh ? 1 : 0)
    || BRIEF_PRI[briefPri(a)] - BRIEF_PRI[briefPri(b)]
    || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function adviceGroups() {
  const all = sortAdvices(liveAdvices());
  return [
    ['urgent', all.filter(a => briefPri(a) === 'urgent' && a.status !== 'snoozed')],
    ['suggest', all.filter(a => briefPri(a) !== 'urgent' && a.status !== 'snoozed')],
    ['later', all.filter(a => a.status === 'snoozed')],
  ].filter(([, list]) => list.length);
}
// The ids in the order the desk lists them, so arrow keys and "resolve, then next" follow what the user sees.
const adviceOrder = () => adviceGroups().flatMap(([, list]) => list.map(a => a.id));

function briefStatusLine() {
  const d = briefData();
  if (S.briefs.scanning) return tr('advb.statusScanning', { n: S.briefs.progress.total || briefActiveIds().length, s: briefSourceCount() });
  if (!d) return S.briefs.error ? tr('advb.loadErr', { err: S.briefs.error }) : tr('advb.loading');
  if (d.busy) return tr('advb.statusBusy');
  const scan = d.lastScan;
  const base = scan.at
    ? tr('advb.statusLine', { at: briefDayLabel(scan.at, { bare: true }), n: liveAdvices().length, s: scan.silent.length })
    : tr('advb.statusNone');
  if (!d.config.enabled) return base + tr('advb.statusOff');
  if (d.config.schedule === 'manual') return base + tr('advb.statusManual');
  return d.nextRunAt ? base + tr('advb.statusNext', { when: briefDayLabel(d.nextRunAt) }) : base;
}

function briefProgressLine() {
  const p = S.briefs.progress;
  if (!p.current) return tr('advb.progressStart');
  return tr('advb.progress', { who: handleOf(p.current), step: stepLabel(p.step), n: Math.min(p.total || 1, p.done + 1), total: p.total || 1 });
}

/* Small pieces shared by the desk, the reader and the drawers. */
function advAutoSwitch(where) {
  const d = briefData();
  const on = Boolean(d?.config.enabled);
  return `<button type="button" class="adv-auto" role="switch" aria-checked="${on}" data-action="advb-auto" data-id="${where}" ${d ? '' : 'aria-disabled="true"'}>
    <span>${h(tr('advb.autoSwitch'))}</span><span class="switch" aria-hidden="true"></span></button>`;
}

function advScanButton(where, label = tr('advb.scan')) {
  if (S.briefs.scanning) {
    return `<button type="button" class="btn" data-action="advb-scan-stop" data-id="${where}">${icon('pause', 18)}<span>${h(tr('stop'))}</span></button>`;
  }
  const d = briefData();
  const blocked = !d || d.busy || !d.engines.length;
  return `<button type="button" class="btn btn-primary" data-action="advb-scan" data-id="${where}" ${blocked ? 'aria-disabled="true"' : ''}>
    ${icon(d?.busy ? 'rotate' : 'play', 18)}<span>${h(d?.busy ? tr('advb.scanning') : label)}</span></button>`;
}

function advHeaderButtons() {
  const d = briefData();
  const n = briefActiveIds().length;
  let summary = tr('advb.settingsBtn');
  if (d) {
    const who = d.config.advisorMode === 'custom' ? tr('advb.whoPicked', { n }) : tr('advb.whoAll', { n });
    const sched = d.config.enabled ? tr(`advb.sched.${d.config.schedule}`) : tr('advb.autoOffShort');
    summary = tr('advb.settingsSum', { sched, who, s: briefSourceCount() });
  }
  const goals = realGoals().filter(g => g.stage !== 'completed').length;
  return `<button type="button" class="btn btn-quiet adv-sched-sum" data-action="open-adv-settings" aria-haspopup="dialog" aria-label="${h(tr('advb.settingsBtn'))} · ${h(summary)}">
      ${icon('sliders', 18)}<span class="adv-long tnum">${h(summary)}</span><span class="adv-short">${h(tr('advb.settingsBtn'))}</span></button>
    <button type="button" class="btn btn-quiet" data-action="open-adv-goals" aria-haspopup="dialog">
      ${icon('automation', 18)}<span>${h(tr('advb.goalsBtn'))}</span>${goals ? `<span class="count">${goals}</span>` : ''}</button>
    <button type="button" class="btn btn-quiet" data-action="open-adv-ask" aria-haspopup="dialog">${icon('comment', 18)}<span>${h(tr('advb.askBtn'))}</span></button>`;
}

function advNoCliHint() {
  const d = briefData();
  if (!d) return '';
  if (d.off === 'invalid') return `<p class="adv-note" role="note">${icon('alert', 18)}<span>${h(tr('advb.offInvalid', { err: d.error || '' }))}</span></p>`;
  if (!d.engines.length) return `<p class="adv-note" role="note">${icon('alert', 18)}<span>${h(tr('advb.noCli'))}</span></p>`;
  return '';
}

function advRoster() {
  const items = S.ws.advisors.map(a => {
    const st = advisorBriefStatus(a.id);
    const inner = `<span class="dot adv-st-${st}" aria-hidden="true"></span>${h(a.handle)}<span class="vh"> ${h(advName(a))}, ${h(tr(`advb.st.${st}`))}</span>`;
    return st === 'advice'
      ? `<li><button type="button" class="adv-rost is-advice" data-action="advb-roster" data-id="${h(a.id)}">${inner}</button></li>`
      : `<li class="adv-rost adv-rost-${st}">${inner}</li>`;
  }).join('');
  const legend = ['advice', 'silent', 'pending', 'off'].map(st =>
    `<span><span class="dot adv-st-${st}" aria-hidden="true"></span>${h(tr(`advb.st.${st}`))}</span>`).join('');
  return `<ul class="adv-roster" aria-label="${h(tr('advb.rosterAria'))}">${items}</ul><p class="meta adv-legend" aria-hidden="true">${legend}</p>`;
}

// The task link outlives the reading status: resolving and reopening, or snoozing and waking, keeps it.
const adviceInTodo = a => Boolean(a?.todoItemId) || a?.status === 'addedToTodo';
// The board item an advice made: the one whose history names advice:<id> (a rename or a move changes its id, not
// that event), else the item its todoItemId still names.
function linkedTodoItem(a) {
  if (!a?.id) return null;
  const ref = `advice:${a.id}`;
  return S.items.find(item => (item.events || []).some(e => String(e?.what || '') === ref)) || (a.todoItemId ? itemById(a.todoItemId) : null);
}

function linkedTodoStatusLabel(linked) {
  if (!linked) return '';
  if (linked.done) return tr('advb.todoDone');
  if (workingActivityOf(linked).live) return tr('advb.todoRunning');
  if (needsHuman(linked)) return tr('advb.todoNeeds');
  const pos = todoWorkerQueuePos(linked);
  return pos > 0 ? tr('advb.todoQueuedPos', { n: pos }) : tr('advb.todoQueued');
}

function advRow(a) {
  const cur = a.id === S.briefs.selected;
  const linked = linkedTodoItem(a);
  const linkedTag = linked ? linkedTodoStatusLabel(linked) : (adviceInTodo(a) ? tr('advb.addedTag') : '');
  const target = [a.ticketKey, a.project].filter(Boolean).join(' · ');
  const tail = [target, linkedTag, a.fresh ? tr('advb.new') : ''].filter(Boolean).join(' · ');
  const when = briefDayLabel(a.createdAt, { bare: true });
  return `<li><button type="button" class="adv-row${a.status === 'unread' ? ' is-unread' : ''}" data-action="advb-select" data-id="${h(a.id)}" aria-current="${cur}">
    <span class="adv-row-meta"><span class="dot adv-pri-${briefPri(a)}" aria-hidden="true"></span><b>${h(handleOf(a.advisorId))}</b>${a.category ? `<span>${h(a.category)}</span>` : ''}${when ? `<time class="tnum" datetime="${h(a.createdAt)}">${h(when)}</time>` : ''}${a.status === 'unread' ? `<span class="adv-unread" aria-hidden="true"></span><span class="vh">${h(tr('advb.unread'))}</span>` : ''}</span>
    <span class="adv-row-head">${briefText(a.headline)}</span>
    ${tail ? `<span class="adv-row-tgt">${h(tail)}</span>` : ''}
  </button></li>`;
}

function advQuietFold() {
  const d = briefData();
  const scan = d.lastScan;
  const done = briefAdvices().filter(a => a.status === 'resolved');
  const at = scan.at ? briefDayLabel(scan.at, { bare: true }) : '';
  const silent = scan.silent.length
    ? `<ul class="adv-quiet-list">${scan.silent.map(s => `<li><span class="adv-who"><span class="dot adv-st-silent" aria-hidden="true"></span><b>${h(handleOf(s.advisorId))}</b></span><span class="adv-q-text">${h(s.note || tr('advb.silentDefault'))}</span></li>`).join('')}</ul>`
    : `<p class="meta">${h(scan.at ? tr('advb.quietSilentNone') : tr('advb.statusNone'))}</p>`;
  const failed = scan.failed.length
    ? `<h3 class="adv-bh">${h(tr('advb.failedTitle'))}</h3><ul class="adv-quiet-list">${scan.failed.map(f => `<li><span class="adv-who"><span class="dot adv-st-failed" aria-hidden="true"></span><b>${h(f.advisorId && f.advisorId !== '*' ? handleOf(f.advisorId) : tr('advb.allAdvisors'))}</b></span><span class="adv-q-text">${h(chatErrorText(f))}</span></li>`).join('')}</ul>`
    : '';
  const resolved = done.length
    ? `<ul class="adv-quiet-list">${done.map(a => `<li><span class="adv-who"><b>${h(handleOf(a.advisorId))}</b></span><span class="adv-q-text">${briefText(a.headline)}</span>
        <button type="button" class="btn btn-quiet" data-action="advb-reopen" data-id="${h(a.id)}">${h(tr('advb.reopen'))}</button></li>`).join('')}</ul>`
    : `<p class="meta">${h(tr('advb.doneNone'))}</p>`;
  return `<details class="adv-quiet" data-keep="adv-quiet" ${S.open.has('adv-quiet') ? 'open' : ''}>
    <summary><span class="tnum">${h(tr('advb.quietSum', { s: scan.silent.length, d: done.length }))}${scan.failed.length ? ` · ${h(tr('advb.failedSum', { n: scan.failed.length }))}` : ''}</span><span class="chev" aria-hidden="true">${icon('down', 18)}</span></summary>
    <div class="adv-quiet-body">
      <h3 class="adv-bh">${h(at ? tr('advb.quietSilentTitle', { at }) : tr('advb.quietSilentTitleNone'))}</h3>${silent}
      ${failed}
      <h3 class="adv-bh">${h(tr('advb.doneTitle'))}</h3>${resolved}
    </div>
  </details>`;
}

function advEvidenceCards(a) {
  return `<ul class="adv-ev-cards">${a.evidence.map((e, i) => {
    const kind = BRIEF_KINDS.includes(e?.kind) ? e.kind : 'code';
    const lines = String(e?.snippet || '').split('\n');
    const at = Array.isArray(e?.hl) && e.hl.length && e.line ? e.hl[0] - e.line : 0;
    const peek = String(lines[at] ?? lines[0] ?? '').trim();
    const loc = e?.path ? `${e.path}${e.line ? `:${e.line}` : ''}` : '';
    const label = e?.label || loc || tr('advb.ev.title');
    return `<li class="adv-ev">
      <span class="adv-tag adv-kind">${h(tr(`advb.kind.${kind}`))}</span>
      <span class="adv-ev-main"><span class="adv-ev-label">${h(label)}</span>${loc ? `<code class="adv-ev-path">${h(loc)}</code>` : ''}${peek ? `<code class="adv-ev-peek">${h(peek)}</code>` : ''}</span>
      <button type="button" class="btn btn-quiet adv-ev-open" data-action="advb-evidence" data-id="${h(a.id)}" data-opt="${i}" aria-haspopup="dialog" aria-label="${h(tr('advb.sourceAria', { label }))}">${icon('eye', 18)}<span>${h(tr('advb.source'))}</span></button>
    </li>`;
  }).join('')}</ul>`;
}

function advActions(a) {
  const st = followState(a.id);
  const snoozed = a.status === 'snoozed';
  const linked = linkedTodoItem(a);
  const todo = linked
    ? needsHuman(linked)
      ? `<button type="button" class="btn btn-primary" data-action="goto-decision" data-id="${h(linked.id)}">${icon('inbox', 18)}<span>${h(tr('advb.openDecision'))}</span></button>
         <button type="button" class="btn" data-action="open-task" data-id="${h(linked.id)}" aria-label="${h(tr('advb.inTodoOpen'))}">${icon('check', 18)}<span>${h(linkedTodoStatusLabel(linked))}</span></button>`
      : `<button type="button" class="btn btn-strong" data-action="open-task" data-id="${h(linked.id)}" aria-label="${h(tr('advb.inTodoOpen'))}">${icon('check', 18)}<span>${h(linkedTodoStatusLabel(linked))}</span></button>`
    : `<button type="button" class="btn btn-strong" data-action="advb-todo" data-id="${h(a.id)}" ${S.briefs.pending.has(a.id) ? 'aria-disabled="true"' : ''}>${icon('plus', 18)}<span>${h(adviceInTodo(a) ? tr('advb.reAddTodo') : tr('advb.toTodo'))}</span></button>`;
  return `<div class="adv-acts" role="group" aria-label="${h(tr('advb.actsAria'))}">
    ${todo}
    <button type="button" class="btn" data-action="advb-resolve" data-id="${h(a.id)}">${icon('check', 18)}<span>${h(tr('advb.resolve'))}</span></button>
    <button type="button" class="btn btn-quiet" data-action="advb-follow" data-id="${h(a.id)}" aria-expanded="${st.open || st.sending}" aria-controls="advb-fu-${h(a.id)}">${icon('comment', 18)}<span>${h(tr('advb.follow'))}</span></button>
    <button type="button" class="btn btn-quiet" data-action="${snoozed ? 'advb-unsnooze' : 'advb-snooze'}" data-id="${h(a.id)}">${icon('clock', 18)}<span>${h(snoozed ? tr('advb.unsnooze') : tr('advb.snooze'))}</span></button>
  </div>`;
}

function advFollowLive(st, who) {
  return `<p class="chat-step"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span><span>${h(st.text ? tr('advb.fuWriting', { who }) : stepLabel(st.step))}</span></p>
    ${st.text ? `<div class="doc">${renderMarkdown(st.text)}</div>` : ''}`;
}

function advFollow(a) {
  const st = followState(a.id);
  const who = handleOf(a.advisorId);
  const turns = a.followUps.filter(f => f && typeof f.q === 'string');
  const thread = turns.length || st.sending
    ? `<ol class="adv-fu-thread" aria-label="${h(tr('advb.threadAria'))}">${turns.map(f => `<li>
        <p class="adv-fu-q"><span class="vh">${h(tr('advb.fuYou'))}</span>${h(f.q)}</p>
        <div class="adv-fu-a"><p class="adv-fu-by">${h(who)}</p><div class="doc">${renderMarkdown(String(f.a || ''))}</div></div>
      </li>`).join('')}
      ${st.sending ? `<li><p class="adv-fu-q"><span class="vh">${h(tr('advb.fuYou'))}</span>${h(st.q)}</p>
        <div class="adv-fu-a adv-fu-live" id="advb-fu-live" data-id="${h(a.id)}" aria-live="polite">${advFollowLive(st, who)}</div></li>` : ''}
    </ol>`
    : '';
  const err = st.error
    ? `<p class="chat-err" role="alert"><span>${h(st.error)}</span>${st.lastQ ? `<button type="button" class="btn" data-action="advb-follow-retry" data-id="${h(a.id)}">${h(tr('retry'))}</button>` : ''}</p>`
    : '';
  const d = briefData();
  const canAsk = Boolean(d?.engines.length);
  return `<section class="adv-fu" aria-labelledby="advb-fu-h">
    <h3 class="vh" id="advb-fu-h">${h(tr('advb.follow'))}</h3>
    ${thread}${err}
    <form class="adv-fu-form" id="advb-fu-${h(a.id)}" data-form="adv-follow" data-id="${h(a.id)}" novalidate ${st.open || st.sending ? '' : 'hidden'}>
      <label class="adv-fu-label" for="advb-fu-in-${h(a.id)}">${h(tr('advb.fuLabel', { who }))}</label>
      <div class="field-row">
        <textarea id="advb-fu-in-${h(a.id)}" rows="1" data-enter="adv-follow" data-follow-draft="${h(a.id)}" placeholder="${h(tr('advb.fuPlaceholder'))}">${h(st.draft)}</textarea>
        ${st.sending
          ? `<button type="button" class="btn" data-action="advb-follow-stop" data-id="${h(a.id)}">${h(tr('stop'))}</button>`
          : `<button type="submit" class="btn" ${canAsk ? '' : 'aria-disabled="true"'}>${icon('send', 18)}<span>${h(tr('send'))}</span></button>`}
      </div>
      <p class="meta">${h(canAsk ? tr('advb.fuHint') : tr('advb.noCli'))}</p>
    </form>
  </section>`;
}

function advReader(a) {
  const adv = advisorById(a.advisorId);
  const model = a.model || MODEL_SHORT[adv?.model] || adv?.model || '';
  const when = briefDayLabel(a.createdAt);
  const target = [a.ticketKey, a.project].filter(Boolean).join(' · ');
  const linked = linkedTodoItem(a);
  const state = [
    linked ? `<span class="adv-tag adv-tag-live">${h(linkedTodoStatusLabel(linked))}</span>` : (adviceInTodo(a) ? `<span class="adv-tag">${h(tr('advb.addedTag'))}</span>` : ''),
    a.status === 'snoozed' ? `<span class="adv-tag">${h(tr('advb.snooze'))}</span>` : '',
    a.fresh && !adviceInTodo(a) && a.status !== 'snoozed' ? `<span class="adv-tag adv-tag-new">${h(tr('advb.new'))}</span>` : '',
  ].join('');
  const sec = (key, title, body, extra = '') =>
    `<section class="adv-sec" aria-labelledby="advb-sec-${key}"><h3 class="adv-bh" id="advb-sec-${key}">${h(title)}${extra}</h3>${body}</section>`;
  const steps = a.recommendations.length
    ? `<ol class="adv-steps">${a.recommendations.map(r => `<li>${briefText(r)}</li>`).join('')}</ol>` : '';
  const ba = a.beforeAfter && (a.beforeAfter.before || a.beforeAfter.after)
    ? `<div class="adv-ba">
        <div class="adv-ba-before"><p class="adv-ba-k">${h(tr('advb.before'))}</p><p>${briefText(a.beforeAfter.before || '')}</p></div>
        <div class="adv-ba-after"><p class="adv-ba-k">${h(tr('advb.after'))}</p><p>${briefText(a.beforeAfter.after || '')}</p></div></div>` : '';
  return `<button type="button" class="btn btn-quiet adv-back" data-action="advb-back">${icon('down', 18)}<span>${h(tr('advb.back'))}</span></button>
    <p class="adv-kicker"><span class="adv-who"><b>${h(adv?.handle || handleOf(a.advisorId))}</b><span>${h(adv ? advName(adv) : a.advisorId)}</span></span><span class="tnum">${model ? `· ${h(model)} ` : ''}${when ? `· ${h(when)}` : ''}</span></p>
    <h2 class="adv-title" id="advb-title">${briefText(a.headline)}</h2>
    <p class="adv-tags"><span class="adv-tag adv-pri-${briefPri(a)}">${h(tr(`advb.pri.${briefPri(a)}`))}</span>${a.category ? `<span class="adv-tag">${h(a.category)}</span>` : ''}${target ? `<span class="adv-tgt">${h(target)}</span>` : ''}${state}</p>
    <div class="adv-brief">
      ${advActions(a)}
      ${a.tldr ? sec('t', tr('advb.sec.tldr'), `<p class="adv-tldr">${briefText(a.tldr)}</p>`) : ''}
      ${a.whyNow ? sec('w', tr('advb.sec.why'), `<div class="doc">${renderMarkdown(a.whyNow)}</div>`) : ''}
      ${a.evidence.length ? sec('e', tr('advb.sec.evidence'), advEvidenceCards(a), ` <span class="count">${a.evidence.length}</span>`) : ''}
      ${steps || ba ? sec('r', tr('advb.sec.steps'), `${steps}${ba}`) : ''}
      ${advFollow(a)}
      ${a.read.length ? `<p class="meta adv-read">${h(tr('advb.readFiles', { files: a.read.map(f => String(f).split('/').pop()).join(', ') }))}</p>` : ''}
    </div>`;
}

// The last scan heard from no advisor at all: every one failed, so "nothing worth raising" would be untrue.
function briefScanBroken(scan) {
  return Boolean(scan?.at) && scan.failed.length > 0 && !scan.advised.length && !scan.silent.length;
}

function advScanFailed() {
  const d = briefData();
  const failed = d.lastScan.failed;
  const shown = failed.slice(0, 3).map(f => `<li><b>${h(f.advisorId && f.advisorId !== '*' ? handleOf(f.advisorId) : tr('advb.allAdvisors'))}</b> <span>${h(chatErrorText(f))}</span></li>`).join('');
  return `<section class="adv-first adv-first-failed" aria-labelledby="advb-first-h">
    <h2 id="advb-first-h">${h(tr('advb.scanFailedTitle'))}</h2>
    <div class="callout adv-fail" role="alert">
      <p class="callout-text">${h(tr('advb.scanFailedBody', { n: failed.length, at: briefDayLabel(d.lastScan.at, { bare: true }) }))}</p>
      <ul class="adv-fail-list">${shown}</ul>
      ${failed.length > 3 ? `<p class="meta">${h(tr('advb.scanFailedMore', { n: failed.length - 3 }))}</p>` : ''}
    </div>
    ${advNoCliHint()}
    <div class="adv-first-acts">${advScanButton('first', tr('advb.scanRetry'))}${advAutoSwitch('first')}</div>
    ${S.briefs.scanning ? `<p class="meta adv-progress" id="advb-progress" role="status">${h(briefProgressLine())}</p>` : ''}
  </section>
  ${advQuietFold()}`;
}

// Above the desk: older advice is still listed, but the last check heard from no advisor, so it is not a clean check.
function advScanBrokenBanner() {
  const d = briefData();
  if (!d || S.briefs.scanning || !briefScanBroken(d.lastScan)) return '';
  return `<div class="callout adv-fail adv-fail-banner" role="alert">
    <p class="callout-text">${h(tr('advb.scanFailedBanner', { n: d.lastScan.failed.length, at: briefDayLabel(d.lastScan.at, { bare: true }) }))}</p>
    ${advScanButton('banner', tr('advb.scanRetryShort'))}
  </div>`;
}

function advFirstRun() {
  const d = briefData();
  if (briefScanBroken(d.lastScan)) return advScanFailed();
  const open = S.items.filter(i => !i.done).length;
  return `<section class="adv-first" aria-labelledby="advb-first-h">
    <h2 id="advb-first-h">${h(tr('advb.emptyTitle'))}</h2>
    <p class="lede">${h(tr('advb.emptyBody', { p: d.projects.length, t: open }))}</p>
    ${d.lastScan.at ? `<p class="meta">${h(tr('advb.emptyQuiet'))}</p>` : ''}
    ${advNoCliHint()}
    <div class="adv-first-acts">${advScanButton('first', tr('advb.scanRun'))}${advAutoSwitch('first')}</div>
    ${S.briefs.scanning ? `<p class="meta adv-progress" id="advb-progress" role="status">${h(briefProgressLine())}</p>` : ''}
  </section>
  ${d.lastScan.at ? advQuietFold() : ''}`;
}

function advDesk() {
  const groups = adviceGroups();
  const sel = adviceById(S.briefs.selected);
  const list = groups.map(([key, items]) => `<section aria-labelledby="advb-g-${key}"><h2 class="adv-group" id="advb-g-${key}">${h(tr(`advb.group.${key}`))} <span class="count">${items.length}</span></h2>
      <ul>${items.map(advRow).join('')}</ul></section>`).join('')
    || `<p class="empty-line">${h(tr('advb.listEmpty'))}</p>`;
  return `<div class="adv-desk" data-pane="${S.briefs.pane}">
    <aside class="adv-side" aria-label="${h(tr('advb.listAria'))}">
      <div class="adv-side-top">${advAutoSwitch('side')}${advScanButton('side')}</div>
      ${S.briefs.scanning ? `<p class="meta adv-progress" id="advb-progress" role="status">${h(briefProgressLine())}</p>` : ''}
      ${advNoCliHint()}
      ${advRoster()}
      <div class="adv-list">${list}</div>
      <p class="meta adv-hint">${h(tr('advb.hint'))}</p>
      ${advQuietFold()}
    </aside>
    <article class="adv-reader" id="advb-reader" tabindex="-1" ${sel ? 'aria-labelledby="advb-title"' : `aria-label="${h(tr('advb.readerAria'))}"`}>
      ${sel ? advReader(sel) : `<p class="empty-line">${h(tr('advb.readerEmpty'))}</p>`}
    </article>
  </div>`;
}

function renderAdvisors() {
  const panel = $('#panel-advisors');
  if (!panel) return;
  if (!S.briefs.loaded && !S.briefs.loading) void loadBriefs();
  // Never rebuild the panel under an active Korean IME composition; compositionend repaints.
  if (S.briefs.composing && panel.contains(document.activeElement)) { S.briefs.deferred = true; return; }
  const d = briefData();
  const order = adviceOrder();
  if (d) {
    if (!S.briefs.selected || !adviceById(S.briefs.selected)) S.briefs.selected = order[0] || '';
    if (!S.briefs.selected) S.briefs.pane = 'list';
  }
  let body;
  if (!d) {
    body = S.briefs.error
      ? `<div class="callout" role="alert"><p class="callout-text">${h(tr('advb.loadErr', { err: S.briefs.error }))}</p><button type="button" class="btn" data-action="advb-reload">${h(tr('retry'))}</button></div>`
      : `<p class="empty-line">${h(tr('advb.loading'))}</p>`;
  } else {
    const paused = !d.config.enabled && briefAdvices().length
      ? `<div class="adv-paused" role="note"><p>${icon('pause', 18)}<span>${h(tr('advb.paused'))}</span></p><button type="button" class="btn" data-action="advb-auto" data-id="cta">${icon('play', 18)}<span>${h(tr('advb.turnOn'))}</span></button></div>`
      : '';
    const first = !briefAdvices().length && !S.briefs.scanning;
    body = `${paused}${first ? advFirstRun() : `${advScanBrokenBanner()}${advDesk()}`}`;
  }
  preserve(panel, () => {
    panel.innerHTML = `<header class="view-head adv-head">
        <div class="view-title"><h1 id="h-advisors">${h(tr('adv.title'))}</h1><p class="view-sub adv-status tnum" id="advb-status">${h(briefStatusLine())}</p></div>
        <div class="view-actions">${advHeaderButtons()}</div>
      </header>
      ${body}`;
  });
  if (![...S.briefs.follow.values()].some(st => st.sending)) addCopyButtons(panel, COPY_OPTS);
}

function paintBriefProgress() {
  const line = $('#advb-progress');
  if (line) line.textContent = briefProgressLine();
  const status = $('#advb-status');
  if (status) status.textContent = briefStatusLine();
}

function isNarrowDesk() {
  const desk = $('#panel-advisors .adv-desk');
  if (!desk) return false;
  return desk.getBoundingClientRect().width <= 60 * (parseFloat(getComputedStyle(root).fontSize) || 16);
}

function selectAdvice(id, { openPane = true } = {}) {
  const a = adviceById(id);
  if (!a) return;
  S.briefs.selected = id;
  if (openPane) S.briefs.pane = 'reader';
  if (a.status === 'unread') void updateAdvice(id, 'read', {}, { quiet: true });
  else renderAdvisors();
}

function applyAdviceLocal(a, action, extra = {}) {
  if (action === 'read') { if (a.status === 'unread') a.status = 'read'; }
  else if (action === 'resolve') a.status = 'resolved';
  else if (action === 'reopen' || action === 'unsnooze') a.status = 'read';
  else if (action === 'snooze') a.status = 'snoozed';
  else if (action === 'markTodo') { a.status = 'addedToTodo'; a.todoItemId = extra.todoItemId || ''; }
  a.fresh = false;
}

// Optimistic: the page changes first, the server confirms, and a failure puts the advice back.
async function updateAdvice(id, action, extra = {}, { quiet = false } = {}) {
  const a = adviceById(id);
  if (!a) return false;
  const before = { status: a.status, fresh: a.fresh, todoItemId: a.todoItemId };
  applyAdviceLocal(a, action, extra);
  renderBriefViews();
  try {
    const out = await api('/api/advisor-briefs', { method: 'POST', body: { op: 'update', id, action, ...extra } });
    // The server answers with the changed advice only.
    if (out?.advice) upsertAdvice(out.advice);
    renderBriefViews();
    return true;
  } catch (err) {
    Object.assign(a, before);
    renderBriefViews();
    if (!quiet || action !== 'read') toast(tr('advb.toastFail', { err: err.message }));
    return false;
  }
}

// Saves run one after another on S.briefs.configChain, so a manual scan can wait for the last one.
function configBriefs(patch) {
  const d = briefData();
  if (!d) return Promise.resolve(false);
  const prev = structuredClone(d.config);
  d.config = { ...d.config, ...patch, sources: { ...d.config.sources, ...(patch.sources || {}) } };
  renderBriefViews();
  // A new batch starts when no save is pending: only then is an older batch's failure forgotten.
  if (S.briefs.configPending === 0) S.briefs.configBatchError = '';
  S.briefs.configPending++;
  const save = S.briefs.configChain.then(async () => {
    try {
      const out = normalizeBriefs(await api('/api/advisor-briefs', { method: 'POST', body: { op: 'config', ...patch } }));
      const cur = briefData();
      if (S.briefs.scanning && cur) Object.assign(cur, { config: out.config, nextRunAt: out.nextRunAt });
      else S.briefs.data = out;
      renderBriefViews();
      return true;
    } catch (err) {
      const cur = briefData();
      if (cur) cur.config = prev;
      const detail = err?.message || String(err);
      if (!S.briefs.configBatchError) S.briefs.configBatchError = detail;
      renderBriefViews();
      toast(tr('advb.toastFail', { err: detail }));
      return false;
    } finally {
      S.briefs.configPending--;
    }
  });
  S.briefs.configChain = save;
  return save;
}

// One server call adds the task and links it; a second click, another tab or a retry finds the same task.
async function addAdviceToTodo(id) {
  const a = adviceById(id);
  if (!a || linkedTodoItem(a) || S.briefs.pending.has(id)) return;
  const text = `${a.ticketKey ? `[${a.ticketKey}] ` : ''}${a.headline}`.trim();
  S.briefs.pending.add(id);
  renderAdvisors();
  let res;
  try {
    res = await api('/api/advisor-briefs', { method: 'POST', body: { op: 'toTodo', id, text } });
  } catch (err) {
    S.briefs.pending.delete(id);
    renderAdvisors();
    toast(tr('toast.taskAddFail', { err: err.message }));
    return;
  }
  S.briefs.pending.delete(id);
  if (res?.advice) upsertAdvice(res.advice);
  const itemId = typeof res?.itemId === 'string' ? res.itemId : '';
  // The broadcast usually brings the new task first; fetch the list when it has not arrived yet.
  if (itemId && !itemById(itemId)) { try { applyPayload(await api('/api/items')); } catch { /* the next broadcast brings it */ } }
  renderBriefViews();
  toast(tr('advb.toastTodo', { title: text }), itemId ? { label: tr('advb.openTask'), run: () => openDetailLayer('task', linkedTodoItem(adviceById(id))?.id || itemId) } : undefined);
}

async function moveAdviceAside(id, action) {
  const order = adviceOrder();
  const i = order.indexOf(id);
  if (S.briefs.selected === id && action === 'resolve') S.briefs.selected = order[i + 1] || order[i - 1] || '';
  const ok = await updateAdvice(id, action);
  if (!ok) return;
  $('#advb-reader')?.focus({ preventScroll: true });
  const undo = action === 'resolve' ? 'reopen' : 'unsnooze';
  toast(tr(action === 'resolve' ? 'advb.toastResolved' : 'advb.toastSnoozed'), {
    label: tr('undo'),
    run: () => { S.briefs.selected = id; void updateAdvice(id, undo); },
  });
}

function upsertAdvice(advice) {
  if (!S.briefs.data || !advice?.id) return;
  const [clean] = normalizeBriefs({ advices: [advice] }).advices;
  const list = S.briefs.data.advices;
  const i = list.findIndex(a => a.id === clean.id);
  if (i >= 0) list[i] = clean; else list.unshift(clean);
}

async function runBriefScan() {
  const d = briefData();
  if (!d || S.briefs.scanning || d.busy || !d.engines.length) return;
  const abort = new AbortController();
  S.briefs.scanning = true;
  S.briefs.scanAbort = abort;
  S.briefs.progress = { total: briefActiveIds().length, done: 0, current: '', step: null, advised: 0, silent: 0 };
  renderBriefViews();
  tellUnsent();
  let finished = false;
  try {
    // A scan reads the saved settings: it waits for pending saves, and never runs after any save of that batch failed,
    // even when a later save succeeded. The failure was rolled back on the page; the next press scans what it shows.
    const pending = S.briefs.configChain;
    await pending;
    if (S.briefs.configBatchError) {
      const detail = S.briefs.configBatchError;
      S.briefs.configBatchError = '';
      throw { code: 'config', detail };
    }
    if (abort.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    const res = await fetch('/api/advisor-briefs', {
      method: 'POST', headers: briefHeaders(), signal: abort.signal,
      body: JSON.stringify({ op: 'scan', lang: L(), trigger: 'manual' }),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw { code: errJson.code || '', detail: errJson.error || `HTTP ${res.status}` };
    }
    const p = S.briefs.progress;
    const last = await readNdjsonStream(res, ev => {
      if (ev?.started) { p.total = Number(ev.started.total) || p.total; paintBriefProgress(); }
      else if (ev?.advisorStart) { p.current = ev.advisorStart.advisorId; p.step = null; paintBriefProgress(); }
      else if (ev?.step) { p.current = ev.step.advisorId || p.current; p.step = ev.step; paintBriefProgress(); }
      else if (ev?.advice) { p.done++; p.advised++; upsertAdvice(ev.advice); renderBriefViews(); }
      else if (ev?.silent) { p.done++; p.silent++; paintBriefProgress(); }
      else if (ev?.advisorError) { p.done++; paintBriefProgress(); }
    });
    if (last?.done) {
      finished = true;
      const { done, ...rest } = last;
      S.briefs.data = normalizeBriefs(rest);
      const fresh = sortAdvices(liveAdvices()).find(a => a.fresh);
      if (fresh && !adviceById(S.briefs.selected)?.fresh) S.briefs.selected = fresh.id;
      // Every advisor failed: older advice may still be listed, but this check found nothing out.
      const scan = S.briefs.data.lastScan;
      if (briefScanBroken(scan)) toast(tr('advb.scanAllFailed', { n: scan.failed.length }));
      else toast(tr('advb.toastScanDone', { n: scan.advised?.length ?? p.advised, s: scan.silent.length }));
    } else if (last?.error) {
      toast(tr('advb.toastScanFail', { err: chatErrorText(last.error) }));
    }
  } catch (err) {
    toast(err?.name === 'AbortError' ? tr('advb.stopped') : tr('advb.toastScanFail', { err: chatErrorText(err) }));
  } finally {
    S.briefs.scanning = false;
    S.briefs.scanAbort = null;
    renderBriefViews();
    tellUnsent();
    if (!finished) void loadBriefs();
  }
}

function paintFollowLive(id) {
  const live = $('#advb-fu-live');
  const st = followState(id);
  if (live && live.dataset.id === id) live.innerHTML = advFollowLive(st, handleOf(adviceById(id)?.advisorId));
  else if (S.tab === 'advisors') renderAdvisors();
}

async function sendAdviceFollow(id, raw) {
  const text = String(raw || '').trim();
  const a = adviceById(id);
  const st = followState(id);
  if (!text || !a || st.sending || !briefData()?.engines.length) return;
  const abort = new AbortController();
  Object.assign(st, { open: true, sending: true, abort, q: text, step: { kind: 'think' }, text: '', error: '', lastQ: text, draft: '' });
  const input = document.getElementById(`advb-fu-in-${id}`);
  if (input) input.value = '';
  renderAdvisors();
  tellUnsent();
  const adv = advisorById(a.advisorId);
  try {
    const res = await fetch('/api/advisor-briefs', {
      method: 'POST', headers: briefHeaders(), signal: abort.signal,
      body: JSON.stringify({ op: 'follow', id, text, lang: L(), ...(adv ? { advisor: advisorPayloadFor(adv) } : {}) }),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw { code: errJson.code || '', detail: errJson.error || `HTTP ${res.status}` };
    }
    const last = await readNdjsonStream(res, ev => {
      if (ev?.step) st.step = ev.step;
      else if (typeof ev?.text === 'string') st.text = ev.text;
      else return;
      paintFollowLive(id);
    });
    if (last?.done && last.advice) { upsertAdvice(last.advice); st.lastQ = ''; }
    else if (last?.error) st.error = chatErrorText(last.error);
  } catch (err) {
    st.error = err?.name === 'AbortError' ? tr('advb.stopped') : chatErrorText(err);
  } finally {
    Object.assign(st, { sending: false, abort: null, q: '', text: '', step: null });
    renderBriefViews();
    tellUnsent();
  }
}

async function openAdviceEvidence(id, index) {
  const a = adviceById(id);
  if (!a || !a.evidence[index]) return;
  S.briefs.evidence = { id, index, loading: true, data: null, error: '' };
  openLayerDialog('sheet', 'adv-evidence', id);
  let next;
  try {
    const out = await api('/api/advisor-briefs', { method: 'POST', body: { op: 'evidence', id, index } });
    next = { id, index, loading: false, data: out.evidence || null, error: '' };
  } catch (err) {
    next = { id, index, loading: false, data: null, error: err.message };
  }
  if (S.briefs.evidence?.id !== id || S.briefs.evidence.index !== index) return;
  S.briefs.evidence = next;
  const dlg = $('#layer-sheet');
  if (dlg?.open && S.layer.kind === 'adv-evidence') renderActiveLayer(dlg);
}

/* Drawers and sheets: they reuse #layer-drawer / #layer-sheet through openLayerDialog. */
function renderAdvSettings(host) {
  const d = briefData();
  if (!d) {
    host.innerHTML = `<header class="drawer-head"><div><p class="meta">${h(tr('adv.title'))}</p><h2 id="layer-title">${h(tr('advb.set.title'))}</h2></div>${layerCloseBtn(host)}</header>
      <div class="drawer-body"><p class="meta">${h(S.briefs.error ? tr('advb.loadErr', { err: S.briefs.error }) : tr('advb.loading'))}</p></div>`;
    return;
  }
  const cfg = d.config;
  const all = S.ws.advisors;
  const ids = briefActiveIds();
  const nextText = !cfg.enabled ? tr('advb.set.nextOff')
    : cfg.schedule === 'manual' ? tr('advb.set.nextManual')
      : d.nextRunAt ? tr('advb.set.next', { when: briefDayLabel(d.nextRunAt) }) : '';
  const projectOn = p => !cfg.enabledProjects.length || cfg.enabledProjects.includes(p.path) || cfg.enabledProjects.includes(p.name);
  const srcRow = (key, title, desc) => `<button type="button" class="switch-row" role="switch" aria-checked="${cfg.sources[key]}" data-action="advb-source" data-id="${key}">
      <span class="switch-text"><span>${h(title)}</span><span class="meta">${h(desc)}</span></span><span class="switch" aria-hidden="true"></span></button>`;
  const projects = d.projects.length
    ? `<div class="adv-projects" role="group" aria-label="${h(tr('advb.src.projectsAria'))}">${d.projects.map(p =>
      `<button type="button" class="chip" aria-pressed="${projectOn(p)}" data-action="advb-project" data-id="${h(p.path)}" title="${h(p.path)}" ${cfg.sources.projects ? '' : 'aria-disabled="true"'}>${h(p.name)}</button>`).join('')}</div>`
    : `<p class="meta adv-projects">${h(tr('advb.src.noProjects'))}</p>`;
  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head"><div><p class="meta">${h(tr('adv.title'))}</p><h2 id="layer-title">${h(tr('advb.set.title'))}</h2></div>${layerCloseBtn(host)}</header>
      <div class="drawer-body">
        <section aria-labelledby="advb-st-auto"><h3 class="sub-title" id="advb-st-auto">${h(tr('advb.set.auto'))}</h3>
          <div class="rows"><button type="button" class="switch-row" role="switch" aria-checked="${cfg.enabled}" data-action="advb-auto" data-id="settings">
            <span class="switch-text"><span>${h(tr('advb.set.autoTitle'))}</span><span class="meta">${h(tr('advb.set.autoDesc'))}</span></span>
            <span class="switch" aria-hidden="true"></span></button></div></section>
        <section aria-labelledby="advb-st-sched"><h3 class="sub-title" id="advb-st-sched">${h(tr('advb.set.schedule'))}</h3>
          <div class="seg seg-4" role="group" aria-labelledby="advb-st-sched">${BRIEF_SCHEDULES.map(s =>
            `<button type="button" class="seg-btn tnum" aria-pressed="${cfg.schedule === s}" data-action="advb-schedule" data-id="${s}">${h(tr(`advb.sched.${s}`))}</button>`).join('')}</div>
          ${nextText ? `<p class="meta tnum adv-st-note">${h(nextText)}</p>` : ''}</section>
        <section aria-labelledby="advb-st-who"><h3 class="sub-title" id="advb-st-who">${h(tr('advb.set.who'))} <span class="count">${h(tr('advb.set.whoCount', { n: ids.length, total: all.length }))}</span></h3>
          <div class="seg" role="group" aria-labelledby="advb-st-who">
            <button type="button" class="seg-btn" aria-pressed="${cfg.advisorMode === 'all'}" data-action="advb-mode" data-id="all">${h(tr('advb.set.allMode', { n: all.length }))}</button>
            <button type="button" class="seg-btn" aria-pressed="${cfg.advisorMode === 'custom'}" data-action="advb-mode" data-id="custom">${h(tr('advb.set.customMode'))}</button></div>
          ${cfg.advisorMode === 'custom'
            ? `<ul class="rows adv-st-advisors">${all.map(a => `<li><button type="button" class="switch-row" role="switch" aria-checked="${ids.includes(a.id)}" data-action="advb-pick" data-id="${h(a.id)}">
                <span class="switch-text"><span><b>${h(a.handle)}</b> ${h(advName(a))}</span><span class="meta">${h(advSpec(a))} · ${h(MODEL_SHORT[a.model] || a.model || '')}</span></span>
                <span class="switch" aria-hidden="true"></span></button></li>`).join('')}</ul>`
            : `<p class="meta adv-st-note">${h(tr('advb.set.allNote', { n: all.length }))}</p>`}</section>
        <section aria-labelledby="advb-st-src"><h3 class="sub-title" id="advb-st-src">${h(tr('advb.set.sources'))}</h3>
          <ul class="rows">
            <li>${srcRow('knowledge', tr('advb.src.knowledge'), tr('advb.src.knowledgeDesc'))}</li>
            <li>${srcRow('tickets', tr('advb.src.tickets'), tr('advb.src.ticketsDesc', { n: S.items.filter(i => !i.done).length }))}</li>
            <li>${srcRow('projects', tr('advb.src.projects'), tr('advb.src.projectsDesc', { n: d.projects.length }))}${projects}</li>
            <li>${srcRow('factory', tr('advb.src.factory'), tr('advb.src.factoryDesc'))}</li>
          </ul></section>
        <section class="adv-st-run" aria-labelledby="advb-st-run"><h3 class="vh" id="advb-st-run">${h(tr('advb.scanRun'))}</h3>
          ${advScanButton('settings', tr('advb.scanRun'))}
          <p class="meta tnum" role="status">${h(S.briefs.scanning ? briefProgressLine() : briefStatusLine())}</p>
          ${advNoCliHint()}</section>
        <section aria-labelledby="advb-st-more"><h3 class="sub-title" id="advb-st-more">${h(tr('advb.set.more'))}</h3>
          <div class="adv-st-links">
            <button type="button" class="btn btn-quiet" data-action="open-org" aria-haspopup="dialog">${icon('advisors', 18)}<span>${h(tr('advb.set.org'))}</span></button>
            <button type="button" class="btn btn-quiet" data-action="open-bot" aria-haspopup="dialog">${icon('sliders', 18)}<span>${h(tr('adv.botBtn'))}</span></button>
          </div>
          ${S.hermesProfiles.length ? `<p class="meta">${h(tr('adv.hermesTitle'))}</p><div class="profiles">${S.hermesProfiles.map(p => `<span class="badge">${h(p.name)}</span>`).join('')}</div>` : ''}
        </section>
      </div>`;
  });
}

function renderAdvGoals(host) {
  const room = roomById(GOAL_ROOM_ID);
  // #목표 conversations saved by /api/advisor-chat stay readable here, merged with the workspace room log.
  const key = `room:${GOAL_ROOM_ID}`;
  const st = advisorChatState(key);
  if (!st.loaded && !st.loading) {
    void ensureAdvisorChat(key).then(() => {
      const dlg = activeDetailDialog();
      if (dlg && S.layer.kind === 'adv-goals') renderActiveLayer(dlg);
    });
  }
  // The whole retained thread, oldest first: every kept message stays reachable inside the fold.
  const recent = mergedThreadMessages({ ...(room || {}), id: GOAL_ROOM_ID, dm: false, messages: room?.messages || [] }, st);
  const n = realGoals().filter(g => g.stage !== 'completed').length;
  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head"><div><p class="meta">${h(tr('advb.goals.kicker'))}</p><h2 id="layer-title">${h(tr('advb.goalsBtn'))}${n ? ` <span class="count">${n}</span>` : ''}</h2></div>${layerCloseBtn(host)}</header>
      <div class="drawer-body adv-goals">
        <p class="lede-sm">${h(tr('factory.goalHint'))}</p>
        ${renderGoalsControlPanel()}
        ${recent.length ? `<details class="fold" data-keep="adv-goal-log" ${S.open.has('adv-goal-log') ? 'open' : ''}>
          <summary><span>${h(tr('advb.goals.activity'))}</span><span class="count">${recent.length}</span><span class="chev" aria-hidden="true">${icon('down', 18)}</span></summary>
          <ol class="stream adv-goal-log">${recent.map(msgHtml).join('')}</ol></details>` : ''}
      </div>`;
  });
}

function renderAdvAsk(host) {
  if (!S.chat.dm && (S.chat.room === GOAL_ROOM_ID || !roomById(S.chat.room))) {
    S.chat.room = roomById('roundtable') ? 'roundtable' : (S.ws.rooms.find(r => r.id !== GOAL_ROOM_ID)?.id || GOAL_ROOM_ID);
  }
  const key = currentThreadKey();
  const lang = L();
  if (!host.querySelector('#advb-ask-target') || host.dataset.lang !== lang) {
    host.dataset.lang = lang;
    host.innerHTML = `
      <header class="drawer-head"><div><p class="meta">${h(tr('advb.ask.kicker'))}</p><h2 id="layer-title">${h(tr('advb.askBtn'))}</h2></div>${layerCloseBtn(host)}</header>
      <div class="adv-ask-body">
        <p class="meta">${h(tr('advb.ask.lede'))}</p>
        <div class="field adv-ask-to"><label for="advb-ask-target">${h(tr('advb.ask.to'))}</label>
          <select id="advb-ask-target" data-change="adv-ask-target"></select></div>
        <section class="chat" id="chat" aria-label="${h(tr('adv.chatAria'))}"></section>
      </div>`;
  }
  const select = host.querySelector('#advb-ask-target');
  select.innerHTML = `<optgroup label="${h(tr('advb.ask.rooms'))}">${S.ws.rooms.filter(r => r.id !== GOAL_ROOM_ID).map(r =>
    `<option value="room:${h(r.id)}" ${key === `room:${r.id}` ? 'selected' : ''}>${h(roomDisplay(r).name)}</option>`).join('')}</optgroup>
    <optgroup label="${h(tr('advb.ask.people'))}">${S.ws.advisors.map(a =>
      `<option value="dm:${h(a.id)}" ${key === `dm:${a.id}` ? 'selected' : ''}>${h(a.handle)} ${h(advName(a))}</option>`).join('')}</optgroup>`;
  select.disabled = [...S.advisorChats.values()].some(c => c.sending);
  renderChat();
}

function renderAdvEvidence(host) {
  const ev = S.briefs.evidence;
  const a = adviceById(ev?.id);
  const stored = a?.evidence[ev?.index];
  if (!stored) {
    host.innerHTML = `<header class="drawer-head"><h2 id="layer-title">${h(tr('advb.ev.title'))}</h2>${layerCloseBtn(host)}</header>`;
    return;
  }
  const e = ev.data || stored;
  const kind = BRIEF_KINDS.includes(e.kind) ? e.kind : 'code';
  const path = e.path || '';
  const src = ev.data?.source;
  let code = '', note = '';
  const line = (n, text, hl) => `<span class="adv-src-l${hl ? ' is-hl' : ''}"><span class="adv-src-n" aria-hidden="true">${n}</span>${h(text) || ' '}${hl ? `<span class="vh">${h(tr('advb.ev.hl'))}</span>` : ''}</span>`;
  if (ev.loading) note = tr('advb.ev.loading');
  else if (src?.lines?.length) {
    code = src.lines.map(l => line(l.n, l.text, l.hl)).join('');
    note = tr('advb.ev.lines', { a: src.start, b: src.end, total: src.total });
  } else {
    const start = e.line || 1;
    const hl = new Set(Array.isArray(e.hl) ? e.hl : []);
    code = e.snippet ? String(e.snippet).split('\n').map((text, i) => line(start + i, text, hl.has(start + i))).join('') : '';
    const why = ev.error ? 'generic' : { outside: 'outside', missing: 'missing', 'no-path': 'nopath' }[ev.data?.sourceError] || 'generic';
    note = `${tr(`advb.ev.fallback.${why}`)}${ev.error ? ` (${ev.error})` : ''}${code ? '' : ` ${tr('advb.ev.noSnippet')}`}`;
  }
  const first = src?.start || e.line || 1;
  host.innerHTML = `
    <header class="drawer-head"><div><p class="meta">${h(tr(`advb.kind.${kind}`))} · ${h(e.label || '')}</p><h2 id="layer-title" class="adv-ev-title"><code>${h(path || tr('advb.ev.title'))}</code></h2></div>${layerCloseBtn(host)}</header>
    <div class="adv-ev-body">
      <p class="meta" role="status">${h(note)}</p>
      ${code ? `<pre class="adv-src" tabindex="0" aria-label="${h(tr('advb.ev.fromLine', { path: path || tr('advb.ev.title'), n: first }))}"><code>${code}</code></pre>` : ''}
      <p class="meta">${h(tr('advb.ev.of', { who: handleOf(a.advisorId), ticket: [a.ticketKey, a.ticketTitle].filter(Boolean).join(' ') || a.headline }))}</p>
    </div>`;
}

function currentThread() {
  if (S.chat.dm) {
    const a = advisorById(S.chat.dm) || S.ws.advisors[0];
    const displayName = advName(a);
    const displaySpec = advSpec(a);
    const msgs = (S.ws.dmThreads[a.id] ||= [{ id: uid('dm'), from: 'bot', advisorId: a.id, at: '', text: tr('adv.dmIntro', { name: displayName, specialty: displaySpec }) }]);
    return { id: a.id, name: displayName, purpose: `${a.handle} · ${modelTag(a.model, a.effort)}`, members: [a.id, ...(a.collaboratesWith || [])], messages: msgs, dm: true };
  }
  const r = roomById(S.chat.room) || S.ws.rooms[0];
  const rd = roomDisplay(r);
  return { ...r, name: rd.name, purpose: rd.purpose };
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
  let statusText = tr('adv.checking');
  if (st.loadError) statusText = tr('adv.loadErr', { err: st.loadError });
  else if (st.off === 'missing' || (st.loaded && !engines.length)) statusText = tr('adv.noCli');
  else if (st.loaded) {
    const parts = [];
    if (sess?.activeCount) parts.push(tr('adv.sessActive', { who: sess.sessions.map(s => `@${s.advisorId}`).join(', ') }));
    else parts.push(tr('adv.sessReady'));
    if (sess?.messageCount) parts.push(tr('adv.msgCount', { n: sess.messageCount }));
    if (sess?.summarizedCount > 0) parts.push(tr('adv.sumCount', { n: sess.summarizedCount }));
    statusText = parts.join(' · ');
  }
  const hasSessionDot = Boolean(st.sending || sess?.activeCount);
  return `<div class="chat-session" data-testid="chat-session-bar">
    <span class="chat-session-info">
      <span class="ph-dot ${hasSessionDot ? 'col-working' : 'col-done'}${st.sending ? ' is-pulse' : ''}" aria-hidden="true"></span>
      <span>${h(statusText)}</span>
    </span>
    <div class="chat-session-actions">
      ${engines.length ? `<label class="vh" for="chat-engine-select">${h(tr('adv.engineSelectAria'))}</label>
        <select id="chat-engine-select" class="chat-engine-select" data-change="chat-engine" data-thread="${h(key)}">
          <option value="" ${!st.engineOverride ? 'selected' : ''}>${h(tr('adv.engineAuto'))}</option>
          ${engines.map(e => `<option value="${h(e.id)}" ${st.engineOverride === e.id ? 'selected' : ''}>${h(e.label)} (${h(e.model)})</option>`).join('')}
        </select>` : ''}
      <button type="button" class="btn btn-quiet" data-testid="chat-reset-session" data-action="chat-reset-session" data-id="${h(key)}" ${st.sending ? 'aria-disabled="true"' : ''} title="${h(tr('adv.resetSessionTitle'))}">${h(tr('adv.resetSession'))}</button>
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
  const isRoundtable = !th.dm && th.id === 'roundtable';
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
          ${th.dm ? `<button type="button" class="btn btn-quiet" data-action="open-bot" data-id="${h(th.id)}">${h(tr('adv.thisBot'))}</button>` : ''}
          <button type="button" class="btn btn-quiet" data-action="thread-to-task">${icon('board', 18)}<span>${h(tr('adv.toTask'))}</span></button>
        </div>
      </header>
      ${renderChatSessionBar(key, st)}
      ${st.summary ? `<details class="summary-fold" data-keep="summary-${h(key)}" ${S.open.has(`summary-${key}`) ? 'open' : ''}><summary>${h(tr('adv.summaryFold'))}</summary><pre>${h(st.summary)}</pre></details>` : ''}
      ${isGoals ? renderGoalsControlPanel() : ''}
      <ol class="stream" id="stream">${streamMsgs.map(msgHtml).join('')}
        ${live ? `<li class="msg msg-live" data-testid="chat-live-reply" aria-live="polite">
          <p class="msg-who"><b>${h(advName(advisorById(live.advisorId)) || live.name || live.advisorId)}</b> <span class="meta">${h(live.handle || '')} · ${h(live.engineLabel || live.engine || '')}${live.model ? ` (${h(live.model)})` : ''}</span></p>
          <p class="chat-step"><span class="ph-dot col-working is-pulse" aria-hidden="true"></span><span>${h(stepLabel(live.step))}</span></p>
          ${live.text ? `<div class="msg-body doc">${renderMarkdown(live.text)}</div>` : ''}
        </li>` : ''}
        ${st.error ? `<li class="chat-err" role="alert"><span>${h(st.error)}</span>${st.lastQuestion ? `<button type="button" class="btn" data-action="chat-retry" data-id="${h(key)}">${h(tr('retry'))}</button>` : ''}</li>` : ''}
      </ol>
      <form class="chat-form" data-form="chat" novalidate>
        <div class="suggest" id="suggest" role="group" aria-label="${h(tr('adv.mentionAria'))}" hidden></div>
        <p class="handoff" id="handoff" ${isRoundtable ? '' : 'hidden'}>${isRoundtable ? h(tr('adv.roundtableHint')) : ''}</p>
        <div class="field-row">
          <label class="vh" for="chat-input">${h(tr('adv.msgLabel'))}</label>
          <textarea id="chat-input" rows="1" data-enter="chat" placeholder="${h(tr('adv.chatPlaceholder'))}"></textarea>
          ${st.sending
            ? `<button type="button" class="btn" data-testid="chat-stop" data-action="chat-stop" data-id="${h(key)}">${h(tr('stop'))}</button>`
            : `<button type="submit" class="btn btn-primary" data-testid="chat-send">${icon('send', 18)}<span>${h(tr('send'))}</span></button>`}
        </div>
      </form>`;
  });
  if (!st.sending) addCopyButtons(host, COPY_OPTS);
  const stream = $('#stream');
  if (stream) stream.scrollTop = stream.scrollHeight;
}

function renderGoalsControlPanel() {
  const previews = S.ws.autoGoals.filter(g => !realGoals().includes(g));
  return `<div class="goal-top">
    ${local.goals()}
    ${previews.length ? `<details class="fold"><summary>${h(tr('factory.previews'))} (${previews.length})</summary>
      ${previews.map(g => `<p class="meta">${h(g?.title)}</p>`).join('')}</details>` : ''}
    ${realGoals().map(renderGoalCard).join('')}
  </div>`;
}

function renderGoalCard(goal) {
  const stInfo = stageDisplay(goal.stage);
  const curOrder = stInfo.order;
  const activeSub = goal.subtasks.find(s => s.stageId === goal.stage && s.status === 'working');
  const doneSubs = goal.subtasks.filter(s => s.status === 'done').length;
  const pct = Math.round((doneSubs / Math.max(1, goal.subtasks.length)) * 100);
  return `<article class="goal-card">
    <div class="goal-card-head">
      <div>
        <b>${h(goal.title)}</b>
        <p class="meta"><span class="mono">${h(goal.id)}</span> · ${h(stInfo.label)} · v${h(goal.revision || 1)} · ${h(tr('adv.stageCount', { done: doneSubs, total: goal.subtasks.length }))}</p>
      </div>
      <div class="controls">
        ${goal.stage !== 'completed' && goal.stage !== 'prototype_gate' ? `
          <button type="button" class="btn btn-quiet" data-action="goal-pause" data-id="${h(goal.id)}">${h(goal.status === 'paused' ? tr('adv.goalResume') : tr('adv.goalPause'))}</button>` : ''}
        ${goal.itemId ? `<button type="button" class="btn btn-quiet" data-action="open-task" data-id="${h(goal.itemId)}">${h(tr('adv.goalOpenTask'))}</button>` : ''}
      </div>
    </div>
    <progress class="meter wide" value="${pct}" max="100" aria-label="${h(tr('adv.goalProgressAria', { pct }))}"></progress>
    <ol class="track">${GOAL_TRACK.map((st, idx) => {
      const order = idx + 1;
      const done = curOrder > order || goal.stage === 'completed';
      const active = goal.stage === st.id;
      const isGate = st.id === 'prototype_gate';
      const localized = stageDisplay(st.id);
      const label = L() === 'en' ? localized.shortLabel : st.label;
      const who = L() === 'en' && localized.who ? localized.who : st.who;
      const mode = L() === 'en' && localized.mode ? localized.mode : st.mode;
      return `<li class="stage${done ? ' is-done' : ''}${active ? ' is-active' : ''}${isGate ? ' is-gate' : ''}">
        <b>${h(label)}</b><span class="meta">${h(who)} · ${h(mode)}</span>
      </li>`;
    }).join('')}</ol>
    ${activeSub ? `<p class="meta">${h(tr('adv.goalCurrent', { who: handleOf(activeSub.advisorId), model: modelTag(activeSub.model, activeSub.effort), title: activeSub.title }))}</p>` : ''}
    ${goal.stage === 'prototype_gate' ? `
      <div class="gate-card">
        <p class="callout-kicker">${h(tr('adv.goalGateKicker', { rev: goal.revision || 1 }))}</p>
        <p>${h(tr('adv.goalGateBody'))}</p>
        <div class="field-row">
          <label class="vh" for="goal-fb-${h(goal.id)}">${h(tr('adv.goalFbLabel'))}</label>
          <input id="goal-fb-${h(goal.id)}" autocomplete="off" placeholder="${h(tr('adv.goalGateInput'))}">
        </div>
        <div class="actions">
          <button type="button" class="btn btn-primary" data-action="goal-approve" data-id="${h(goal.id)}">${icon('check', 18)}<span>${h(tr('inbox.approveProto'))}</span></button>
          <button type="button" class="btn" data-action="goal-revise" data-id="${h(goal.id)}">${h(tr('inbox.reviseProto'))}</button>
          ${goal.itemId ? `<button type="button" class="btn btn-quiet" data-action="goto-decision" data-id="${h(goal.itemId)}">${h(tr('adv.goalGateInbox'))}</button>` : ''}
        </div>
      </div>` : ''}
  </article>`;
}

function msgHtml(m) {
  if (m.from === 'me') return `<li class="msg me"><p class="msg-who"><b>${h(tr('inbox.you'))}</b> <span class="meta">${h(m.at || '')}</span></p><p class="msg-body">${mentionHtml(m.text)}</p></li>`;
  const a = advisorById(m.advisorId);
  const footParts = [];
  if (m.engine) footParts.push(m.engine === 'claude' ? 'Claude' : m.engine === 'codex' ? 'Codex' : m.engine);
  if (m.seconds) footParts.push(tr('inbox.sec', { n: m.seconds }));
  if (Array.isArray(m.read) && m.read.length) footParts.push(tr('inbox.readFiles', { files: m.read.join(', ') }));
  return `<li class="msg">
    <p class="msg-who"><b>${h(a ? advName(a) : m.advisorId)}</b> <span class="meta">${h(a?.handle || '')}${m.at ? ` · ${h(m.at)}` : ''}${m.handoffTo ? ` · ${h(tr('adv.handoffTo', { who: handleOf(m.handoffTo) }))}` : ''}</span></p>
    <div class="msg-body doc">${renderMarkdown(m.text)}</div>
    ${footParts.length ? `<p class="msg-foot">${h(footParts.join(' · '))}</p>` : ''}
  </li>`;
}

/* ───────────── Tab 4: Automation ───────────── */
function renderAutomation() {
  const panel = $('#panel-automation');
  if (!panel) return;
  const status = S.feed?.status;
  const lanes = currentLanes();
  const alerts = Array.isArray(S.feed?.alerts) ? S.feed.alerts : [];
  const liveJudge = findLiveJudgeItem(S.items);
  const judgeOn = liveJudge ? liveJudge.enabled : S.ws.judgeMode === 'on';
  const judgeState = (liveJudge ? liveJudge.mode : S.ws.judgeMode) === 'shadow' ? tr('auto.judgeShadow') : judgeOn ? tr('auto.judgeOn') : tr('auto.judgeOff');
  const judgeDesc = `${judgeState} · ${liveJudge ? (liveJudge.pending ? tr('auto.judgePending') : tr('auto.judgeLive')) : tr('auto.judgeLocal')}`;
  const feedJudge = normalizeFeedJudge(S.feed);
  const disc = normalizeFeedDiscoveries(S.feed);
  const views = [['jobs', tr('auto.tab.jobs')], ['limits', tr('auto.tab.limits')], ['runs', tr('auto.tab.runs')]];
  if (feedJudge) views.push(['judge', tr('auto.tab.judge'), `${feedJudge.stats.decided}/${feedJudge.stats.total}`]);
  if (disc) views.push(['discoveries', tr('auto.tab.discoveries'), `${disc.pending}/${disc.recent.length}`]);
  if (!views.some(([id]) => id === S.autoView)) S.autoView = 'jobs';
  // The board's advisor-brief timer is one of the scheduled jobs: read its real state even before Advisors opens.
  if (!WINDOW_KIND && !S.briefs.loaded && !S.briefs.loading) void loadBriefs();
  preserve(panel, () => {
    panel.innerHTML = `
      ${viewHead('automation', tr('auto.title'), S.feed?.source ? tr('auto.subFeed', { source: S.feed.source }) : tr('auto.subEmpty'), feedFreshnessHtml())}
      <div class="strip">
        <p class="strip-text"><span class="dot${status?.state === 'running' ? ' dot-working' : ''}" aria-hidden="true"></span>
          ${h(status?.text || tr('auto.idle'))}${status?.nextRunAt ? ` · ${h(tr('auto.nextRun'))} <span class="mono">${h(String(status.nextRunAt).slice(11, 16))}</span>` : ''}</p>
        <div class="strip-actions">
          <button type="button" class="chip lanes-chip" data-testid="auto-lanes" data-action="open-settings-parallel" aria-label="${h(tr('auto.lanesOpen', { busy: lanes.busy, total: lanes.total }))}">${icon('cpu', 18)}<span>${h(tr('auto.lanes'))}</span><span class="mono">${h(lanes.busy)}/${h(lanes.total)}</span></button>
          ${feedJudge ? judgePillHtml(feedJudge, liveJudge) : ''}
          ${switchRow('judge-toggle', 'judge', judgeOn, tr('auto.judge'), judgeDesc)}
        </div>
      </div>
      <div class="actions"><button type="button" class="btn" data-action="open-adv-goals" aria-haspopup="dialog">${h(tr('advb.goalsBtn'))}</button>
        <button type="button" class="btn btn-quiet" data-action="factory-config">${h(tr('factory.configure'))}</button></div>
      ${S.tab==='automation' ? local.dashboard() : ''}
      ${local.jobs()}
      ${feedJudge ? '' : judgePolicySummaryHtml()}
      ${alerts.length ? `<ul class="alerts">${alerts.map(a => `<li><span class="badge ${a.level === 'bad' ? 'tone-risk' : ''}">${h(a.level === 'bad' ? tr('auto.alertBad') : tr('auto.alertWarn'))}</span><span>${h(a.text)}</span></li>`).join('')}</ul>` : ''}
      ${S.feedError ? `<p class="field-error">${h(tr('auto.feedErr', { err: S.feedError }))}</p>` : ''}
      <div class="tabs" role="tablist" aria-label="${h(tr('auto.viewAria'))}">
        ${views.map(([id, label, n]) => `<button type="button" role="tab" class="tab" id="atab-${id}" data-action="auto-view" data-id="${id}" aria-selected="${S.autoView === id}" aria-controls="auto-panel" tabindex="${S.autoView === id ? 0 : -1}">${h(label)}${n ? ` <span class="count mono">${h(n)}</span>` : ''}</button>`).join('')}
      </div>
      <div id="auto-panel" role="tabpanel" aria-labelledby="atab-${S.autoView}">${renderAutoSubpanel({ feedJudge, disc, liveJudge })}</div>`;
  });
  applyTimelinePositions(panel);
}

/* ───────────── Judge transparency & self-discovered issues (feed.judge / feed.discoveries) ───────────── */
const fmtAt = at => String(at || '').slice(5, 16).replace('T', ' ');
const JUDGE_VERDICT_CLASS = { decide: 'badge tone-live', escalate: 'badge badge-accent', advice: 'badge', waiting: 'badge', skipped: 'badge', error: 'badge tone-risk' };
const JUDGE_RISK_CLASS = { low: 'phase-pill phase-general', medium: 'phase-pill phase-evidence', high: 'phase-pill phase-blocked' };
const DISC_STATUS_CLASS = { 'pending-approval': 'badge badge-accent', filed: 'badge tone-live', dismissed: 'badge', duplicate: 'badge', blocked: 'badge tone-risk' };

function judgeModeOf(feedJudge, liveJudge) {
  return liveJudge?.mode || feedJudge?.mode || 'off';
}

function judgePillHtml(feedJudge, liveJudge) {
  const acc = feedJudge.accuracy;
  const stat = acc?.state === 'measured'
    ? tr('judge.pillRate', { days: acc.windowDays, rate: acc.ratePct })
    : tr('judge.pillDecided', { n: feedJudge.stats.decided });
  const alertPart = acc?.outcomeAlert ? ` · ${tr('judge.outcomeAlertShort')}` : '';
  return `<button type="button" class="chip judge-pill${acc?.outcomeAlert ? ' tone-risk' : ''}" data-testid="judge-pill" data-action="judge-open" aria-label="${h(tr('judge.pillAria'))}">
    <span class="dot${acc?.outcomeAlert ? ' dot-risk' : judgeModeOf(feedJudge, liveJudge) === 'on' ? ' dot-working' : ''}" aria-hidden="true"></span>
    <span>${h(tr('auto.tab.judge'))} · ${h(tr(`judge.mode.${judgeModeOf(feedJudge, liveJudge)}`))} · ${h(stat)}${h(alertPart)}</span>
  </button>`;
}

function judgeHumanNeededHtml(v) {
  if (!v?.humanNeeded) return '';
  return `<div class="judge-human-needed" data-testid="judge-human-needed">
    <p class="judge-human-kicker">${h(tr('judge.humanNeeded'))}</p>
    <p class="judge-human-text plain-text">${h(v.humanNeeded)}</p>
  </div>`;
}

function verdictFoldHtml(v, keepKey, labels = {}) {
  const rows = [
    [labels.against || tr('judge.against'), v.against],
    [labels.why || tr('judge.why'), v.why],
    ...(labels.skipHumanNeeded ? [] : [[labels.humanNeeded || tr('judge.humanNeeded'), v.humanNeeded]]),
    ...(labels.extra || []),
  ].filter(([, text]) => text);
  if (!rows.length) return '';
  return `<details class="fold" data-keep="${h(keepKey)}" ${S.open.has(keepKey) ? 'open' : ''}>
    <summary><span>${h(labels.summary || tr('judge.reasoning'))}</span>${icon('down', 18, 'chev')}</summary>
    <dl class="why">${rows.map(([dt, dd]) => `<div><dt>${h(dt)}</dt><dd class="plain-text">${h(dd)}</dd></div>`).join('')}</dl>
  </details>`;
}

function verdictBadgesHtml(v) {
  return [
    `<span class="${JUDGE_VERDICT_CLASS[v.decision] || 'badge'}">${h(tr(`judge.verdict.${v.decision}`))}</span>`,
    v.decision === 'decide' && !v.applied ? `<span class="badge">${h(tr('judge.notApplied'))}</span>` : '',
    v.risk ? `<span class="${JUDGE_RISK_CLASS[v.risk]}">${h(tr(`judge.risk.${v.risk}`))}</span>` : '',
    v.confidencePct !== null ? `<span class="badge mono" title="${h(tr('judge.confidence'))}"><span class="vh">${h(tr('judge.confidence'))} </span>${v.confidencePct}%</span>` : '',
  ].filter(Boolean).join('');
}

function verdictItemHtml(v, idx) {
  const ti = v.key ? ticketUrlByKey(v.key) : null;
  const keepKey = `jv:${v.at || idx}:${v.key}`;
  return `<li class="li verdict">
    <span class="li-main">
      <span class="meta-line"><span class="mono">${h(fmtAt(v.at))}</span>${ti ? ticketAnchorHtml(ti, 'ticket-inline') : v.key ? `<span class="sep mono">${h(v.key)}</span>` : ''}<span class="sep">${h(tr(`judge.kind.${v.kind}`))}</span></span>
      ${v.title ? `<span class="verdict-title">${h(v.title)}</span>` : ''}
      <span class="verdict-badges">${verdictBadgesHtml(v)}</span>
      ${v.option ? `<span class="meta">${h(tr('judge.option', { opt: v.option }))}</span>` : ''}
      ${judgeHumanNeededHtml(v)}
      ${verdictFoldHtml(v, keepKey, { skipHumanNeeded: true })}
    </span>
  </li>`;
}

/* ───────────── Judge automation policy (Settings section + Automation summary) ───────────── */
const JUDGE_CONF_KEYS = Object.keys(JUDGE_CONFIDENCE_RANGE);
const pctOf = ratio => Math.round(ratio * 100);

/** Where the saved policy stands against the factory feed: matched, waiting for a poll, or local only. */
function judgePolicySyncState(saved = S.ws.judgePolicy) {
  const feedPolicy = normalizeFeedJudge(S.feed)?.policy || null;
  if (feedPolicy && assessFeedFreshness(S.feed).state !== 'fresh') return 'stale';
  if (feedPolicy?.unsupported?.length || feedPolicy && Object.keys(DEFAULT_JUDGE_POLICY).some(k =>
      k !== 'updatedAt' && !Object.hasOwn(S.feed.judge.policy, k))) return 'partial';
  if (feedPolicy) return judgePoliciesMatch(saved, feedPolicy) ? 'match' : 'waiting';
  return findLiveJudgeItem(S.items) ? 'noFeed' : 'local';
}

function judgePolicySummaryHtml() {
  const p = normalizeJudgePolicy(S.ws.judgePolicy);
  const sync = judgePolicySyncState(p);
  return `<section class="policy-summary" data-testid="judge-policy-summary" aria-labelledby="policy-summary-title">
    <h2 class="sub-title" id="policy-summary-title">${h(tr('jp.summaryTitle'))}</h2>
    <div class="policy-pills">
      ${JUDGE_POLICY_SWITCHES.map(k => `<button type="button" class="chip policy-pill" role="switch" aria-checked="${p[k]}" data-testid="judge-policy-quick-${k}" data-action="judge-policy-quick" data-id="${k}" title="${h(tr(`jp.${k}.desc`))}">
        <span class="dot${p[k] ? ' dot-on' : ''}" aria-hidden="true"></span><span>${h(tr(`jp.${k}.short`))}</span><span class="meta">${h(tr(p[k] ? 'jp.on' : 'jp.off'))}</span></button>`).join('')}
      <span class="badge mono" data-testid="judge-policy-conf">${h(tr('jp.confBadge', { pct: pctOf(p.minConfidence) }))}</span>
      <span class="badge mono" data-testid="judge-policy-ticket-conf">${h(tr('jp.ticketConfBadge', { pct: pctOf(p.ticketFilingMinConfidence) }))}</span>
      <button type="button" class="btn btn-quiet btn-inline" data-testid="judge-policy-tune" data-action="judge-policy-tune">${icon('settings', 18)}<span>${h(tr('jp.tune'))}</span></button>
    </div>
    <p class="meta" data-testid="judge-policy-sync">${h(tr(`jp.sync.${sync}`))}</p>
  </section>`;
}

/* ───────────── Parallel agent lanes (Settings → Parallel agents) ───────────── */
const HOST_REFRESH_MS = 15000;
const HOST_MIN_GAP_MS = 5000;
let hostTimer = null;
let hostFetchedAt = 0;

/** Feed lanes when the factory reports them, otherwise the live board cards over the locally saved maximum. */
function currentLanes() {
  const live = S.items.filter(it => workingActivityOf(it).live)
    .map(it => ({ key: ticketOf(it) || it.link?.label || '', title: cleanTitle(it) }));
  return normalizeParallelLanes(S.feed, live, S.ws.maxLanes, () => true);
}

/**
 * The maximum the picker shows as chosen: an unconfirmed send first, then the factory's setting while its control
 * card is live, otherwise the locally saved value (so a local-only save never snaps back to the feed's number).
 */
function selectedLanes(lanes) {
  if (S.lanesPending !== null && lanes.source === 'feed' && lanes.configured === S.lanesPending) S.lanesPending = null;
  if (S.lanesPending !== null) return S.lanesPending;
  if (lanes.source === 'feed' && findLiveJudgeItem(S.items)) return lanes.configured;
  return S.ws.maxLanes ?? (lanes.source === 'feed' ? lanes.configured : lanes.total);
}

function hostSpecLine(host) {
  const cores = host.perfCores
    ? `${tr('host.cores', { n: host.cpuCores })} (${tr('host.split', { p: host.perfCores, e: host.effCores })})`
    : tr('host.cores', { n: host.cpuCores });
  return [host.cpuModel, cores, host.memTotalGb !== null ? tr('host.mem', { gb: host.memTotalGb }) : ''].filter(Boolean).join(' · ');
}

function hostMetricHtml(id, label, pct, value) {
  const known = pct !== null;
  return `<div class="host-metric">
    <span class="host-metric-label" id="host-${id}-label">${h(label)}</span>
    ${known ? `<progress class="meter metric-bar${pct >= 80 ? ' tone-warn' : ''}" max="100" value="${pct}" aria-labelledby="host-${id}-label" aria-describedby="host-${id}-value"></progress>` : ''}
    <span class="mono host-metric-value" id="host-${id}-value">${h(known ? value : tr('host.na'))}</span>
  </div>`;
}

function hostCardHtml(selected) {
  const host = S.host;
  const head = `<div class="host-head">
      <h4 class="judge-policy-label" id="set-host">${h(tr('host.title'))}</h4>
      <button type="button" class="icon-btn" data-testid="host-refresh" data-action="host-refresh" aria-label="${h(tr('host.refresh'))}"${S.hostLoading ? ' aria-busy="true" aria-disabled="true"' : ''}>${icon('rotate', 18)}</button>
    </div>`;
  if (!host) return `<div class="host-card" data-testid="host-card" aria-labelledby="set-host" role="group">${head}<p class="set-note" data-testid="host-fallback">${h(tr('host.fallback'))}</p></div>`;
  const load = evaluateLanesLoad({ total: selected }, host);
  const rec = host.recommendedLanes;
  const atRec = selected === rec;
  const cpuValue = host.load1 !== null ? tr('host.cpuValue', { pct: host.cpuBusyPct, load: host.load1.toFixed(1) }) : `${host.cpuBusyPct}%`;
  const memValue = host.memAvailableGb !== null ? tr('host.memValue', { pct: host.memUsedPct, gb: host.memAvailableGb }) : `${host.memUsedPct}%`;
  const warn = load.overSafe ? tr('host.overSafe', { total: selected, safe: host.maxSafeLanes })
    : load.overRecommended ? tr('host.overRec', { total: selected, rec }) : '';
  return `<div class="host-card" data-testid="host-card" aria-labelledby="set-host" role="group">
    ${head}
    <p class="meta host-spec" data-testid="host-spec">${h(hostSpecLine(host))}</p>
    <div class="host-metrics">
      ${hostMetricHtml('cpu', tr('host.cpu'), host.cpuBusyPct, cpuValue)}
      ${hostMetricHtml('mem', tr('host.memUse'), host.memUsedPct, memValue)}
    </div>
    <div class="lanes-rec" data-testid="lanes-rec" data-level="${load.level}">
      <p class="lanes-rec-title">${h(tr('host.rec', { n: rec }))}${load.cpuHigh ? ` <span class="badge" data-testid="host-cpu-high">${h(tr('host.cpuHigh'))}</span>` : ''}</p>
      <p class="meta">${h(tr('host.recDetail', { comfort: host.comfortableLanes, safe: host.maxSafeLanes }))}</p>
      ${warn ? `<p class="lanes-warn" data-testid="lanes-warn">${icon('alert', 18)}<span>${h(warn)}</span></p>` : ''}
      <button type="button" class="btn${atRec ? ' btn-quiet' : ''}" data-testid="lanes-apply-recommended" data-action="lanes-apply-recommended" data-id="${rec}"${atRec || S.lanesSending ? ' aria-disabled="true"' : ''}>${h(atRec ? tr('host.applied') : tr('host.apply', { n: rec }))}</button>
    </div>
  </div>`;
}

function parallelSettingsInner() {
  const lanes = currentLanes();
  const selected = selectedLanes(lanes);
  const live = findLiveJudgeItem(S.items);
  const rec = S.host?.recommendedLanes ?? null;
  const filled = Math.min(lanes.busy, lanes.total);
  const shown = lanes.activeKeys.slice(0, 6);
  const extra = lanes.activeKeys.length - shown.length;
  const opts = [];
  for (let n = LANES_RANGE.min; n <= LANES_RANGE.max; n++) opts.push(n);
  return `
    <h3 class="sub-title" id="set-parallel-title" tabindex="-1">${h(tr('lanes.title'))}</h3>
    <p class="set-note">${h(tr('lanes.intro'))}</p>
    <div class="lanes-now" data-testid="lanes-now">
      <p class="lanes-readout" data-testid="lanes-readout">${h(lanes.busy > 0 ? tr('lanes.busy', { busy: lanes.busy, total: lanes.total }) : tr('lanes.idle', { total: lanes.total }))}</p>
      <span class="lane-slots" role="img" aria-label="${h(tr('lanes.slotsAria', { busy: lanes.busy, total: lanes.total }))}">${Array.from({ length: lanes.total }, (_, i) => `<span class="lane-slot${i < filled ? ' is-busy' : ''}"></span>`).join('')}</span>
    </div>
    ${shown.length ? `<div class="lanes-active"><span class="meta" id="lanes-active-label">${h(tr('lanes.active'))}</span>
      <ul class="lane-keys" aria-labelledby="lanes-active-label">${shown.map(k => `<li><span class="badge lane-key" title="${h(tr('lanes.activeChip', { key: k }))}"><span class="lane-key-dot" aria-hidden="true"></span><span class="mono">${h(k)}</span></span></li>`).join('')}${extra > 0 ? `<li><span class="badge">${h(tr('lanes.more', { n: extra }))}</span></li>` : ''}</ul></div>` : ''}
    <p class="meta">${h(tr(lanes.source === 'feed' ? 'lanes.sourceFeed' : 'lanes.sourceLocal'))}</p>
    <h4 class="judge-policy-label" id="set-lanes-max">${h(tr('lanes.max'))}</h4>
    <div class="seg lanes-picker" role="group" aria-labelledby="set-lanes-max">${opts.map(n => `<button type="button" class="seg-btn lane-opt" data-action="lanes-set" data-id="${n}" data-testid="lanes-opt-${n}" aria-pressed="${selected === n}" aria-label="${h(tr(n === rec ? 'lanes.optRec' : 'lanes.opt', { n }))}"${S.lanesSending ? ' aria-disabled="true"' : ''}><span class="mono">${n}</span>${n === rec ? '<span class="rec-dot" aria-hidden="true"></span>' : ''}</button>`).join('')}</div>
    ${rec !== null ? `<p class="meta lanes-legend"><span class="rec-dot" aria-hidden="true"></span>${h(tr('lanes.recMark'))}</p>` : ''}
    <p class="set-note">${h(tr(live ? 'lanes.noteLive' : 'lanes.noteLocal'))}${S.lanesPending !== null ? ` · ${h(tr('lanes.pending', { n: S.lanesPending }))}` : ''}</p>
    ${hostCardHtml(selected)}`;
}

function parallelSettingsHtml() {
  return `<section class="set lanes-set" id="set-parallel" data-testid="settings-parallel" aria-labelledby="set-parallel-title">${parallelSettingsInner()}</section>`;
}

/** Repaint only the Parallel agents section, so a background refresh never disturbs other Settings controls. */
function paintParallelSettings() {
  for (const host of [$('#settings')?.open ? $('#settings') : null, WINDOW_KIND === 'settings' ? $('#standalone') : null]) {
    const section = host?.querySelector('#set-parallel');
    if (section) preserve(section, () => { section.innerHTML = parallelSettingsInner(); });
  }
}

const settingsVisible = () => WINDOW_KIND === 'settings' || Boolean($('#settings')?.open);

/** Re-read CPU/memory telemetry from GET /api/workspace without touching the saved workspace state. */
async function refreshHost({ manual = false } = {}) {
  if (S.hostLoading || (!manual && Date.now() - hostFetchedAt < HOST_MIN_GAP_MS)) return;
  S.hostLoading = true;
  paintParallelSettings();
  try {
    const data = await api('/api/workspace');
    S.host = normalizeHostTelemetry(data?.host);
    hostFetchedAt = Date.now();
  } catch (err) {
    if (manual) toast(tr('toast.hostFail', { err: err?.message || String(err) }));
  } finally {
    S.hostLoading = false;
    paintParallelSettings();
  }
}

/** Refresh now and every HOST_REFRESH_MS while Settings stays open; the timer stops itself once it closes. */
function watchHost() {
  void refreshHost();
  if (hostTimer) return;
  hostTimer = setInterval(() => {
    if (!settingsVisible()) { clearInterval(hostTimer); hostTimer = null; return; }
    if (!document.hidden) void refreshHost();
  }, HOST_REFRESH_MS);
}

/** Save the maximum locally and, when the factory control card is live, send exactly one `lanes <N>` reply. */
async function setMaxLanes(value) {
  let command;
  try { command = formatLanesCommand(value); } catch { return; }
  const n = Number(command.slice('lanes '.length));
  if (S.lanesSending || n === selectedLanes(currentLanes())) return;
  S.ws.maxLanes = n;
  persistWorkspace(true);
  const live = findLiveJudgeItem(S.items);
  if (!live) {
    toast(tr('toast.lanesLocal', { n }));
    renderAutomation();
    paintParallelSettings();
    return;
  }
  S.lanesPending = n;
  S.lanesSending = true;
  paintParallelSettings();
  try {
    await sendItemOp('reply', live.item, { text: command });
    toast(tr('toast.lanesSent', { n }));
  } catch (err) {
    S.lanesPending = null;
    toast(tr('toast.lanesSendFail', { n, err: err?.message || String(err) }));
  } finally {
    S.lanesSending = false;
    renderAutomation();
    paintParallelSettings();
  }
}

const judgeConfExplain = pct => tr('jp.confExplain', { pct });

function factoryFlagsSettingsHtml() {
  const flags = normalizeFeedFlags(S.feed);
  if (!flags.length) return '';
  const live = findLiveJudgeItem(S.items);
  const rows = flags.map(f => {
    if (S.flagPending[f.id] && S.flagPending[f.id] === f.value) delete S.flagPending[f.id];
    const pendingVal = S.flagPending[f.id] || '';
    const selected = pendingVal || f.value;
    const pendingOpt = pendingVal ? f.options.find(o => o.id === pendingVal) : null;
    return `<div class="flag-group" data-testid="flag-group-${h(f.id)}">
      <h4 class="judge-policy-label" id="set-flag-${h(f.id)}">${h(f.label)}</h4>
      <div class="seg" role="group" aria-labelledby="set-flag-${h(f.id)}">${f.options.map(opt => `<button type="button" class="seg-btn" data-action="factory-flag-set" data-flag="${h(f.id)}" data-id="${h(opt.id)}" data-testid="flag-${h(f.id)}-${h(opt.id)}" aria-pressed="${selected === opt.id}"${!live || S.flagSending ? ' aria-disabled="true"' : ''}>${h(opt.label)}</button>`).join('')}</div>
      ${f.description ? `<p class="set-note">${h(f.description)}</p>` : ''}
      ${pendingVal ? `<p class="meta">${h(tr('flags.pending', { value: pendingOpt?.label || pendingVal }))}</p>` : ''}
    </div>`;
  }).join('');
  return `<section class="set factory-flags" id="set-factory-flags" data-testid="factory-flags-settings" aria-labelledby="set-factory-flags-title">
    <h3 class="sub-title" id="set-factory-flags-title" tabindex="-1">${h(tr('flags.title'))}</h3>
    <p class="set-note">${h(tr('flags.intro'))}</p>
    ${rows}
    ${live ? '' : `<p class="meta">${h(tr('flags.readOnly'))}</p>`}
  </section>`;
}

function judgePolicySettingsHtml() {
  const saved = normalizeJudgePolicy(S.ws.judgePolicy);
  const draft = normalizeJudgePolicy(S.judgeDraft || saved);
  const dirty = !judgePoliciesMatch(draft, saved);
  const live = findLiveJudgeItem(S.items);
  const mode = live ? live.mode : S.ws.judgeMode;
  const modes = live ? ['on', ...(live.shadowLabel ? ['shadow'] : []), 'off'] : ['on', 'shadow', 'off'];
  const sync = judgePolicySyncState(saved);
  const slider = key => {
    const { min, max, step } = JUDGE_CONFIDENCE_RANGE[key];
    const v = pctOf(draft[key]);
    return `<div class="field judge-conf">
      <label for="jp-${key}">${h(tr(`jp.${key}`))}</label>
      <div class="range-row">
        <input type="range" id="jp-${key}" data-testid="jp-${key}" data-judge-conf="${key}" min="${min}" max="${max}" step="${step}" value="${v}" aria-describedby="jp-${key}-explain">
        <output class="mono range-val" id="jp-${key}-out" for="jp-${key}">${v}%</output>
      </div>
      <p class="set-note" id="jp-${key}-explain">${h(judgeConfExplain(v))}</p>
    </div>`;
  };
  return `<section class="set judge-policy" id="set-judge-policy" data-testid="judge-policy-settings" aria-labelledby="set-judge">
    <h3 class="sub-title" id="set-judge" tabindex="-1">${h(tr('jp.title'))}</h3>
    <p class="set-note">${h(tr('jp.intro'))}</p>
    <h4 class="judge-policy-label" id="set-judge-mode">${h(tr('jp.mode'))}</h4>
    <div class="seg" role="group" aria-labelledby="set-judge-mode">${modes.map(m => `<button type="button" class="seg-btn" data-testid="set-judge-mode-${m}" data-action="judge-mode" data-id="${m}" aria-pressed="${mode === m}">${h(tr(`jp.mode.${m}`))}</button>`).join('')}</div>
    <p class="set-note">${h(tr(live ? 'jp.modeLive' : 'jp.modeLocal'))}${live?.pending ? ` · ${h(tr('auto.judgePending'))}` : ''}</p>
    <h4 class="judge-policy-label">${h(tr('jp.switches'))}</h4>
    <div class="judge-switches">${JUDGE_POLICY_SWITCHES.map(k => switchRow('judge-policy-switch', k, draft[k], tr(`jp.${k}`), tr(`jp.${k}.desc`))).join('')}</div>
    <h4 class="judge-policy-label">${h(tr('jp.thresholds'))}</h4>
    <p class="set-note">${h(tr('jp.thresholdNote'))}</p>
    ${JUDGE_CONF_KEYS.map(slider).join('')}
    <div class="judge-apply">
      <button type="button" class="btn btn-primary" data-testid="judge-policy-apply" data-action="judge-policy-apply">${h(tr(live ? 'jp.applyLive' : 'jp.applyLocal'))}</button>
      ${dirty ? `<button type="button" class="btn btn-quiet" data-action="judge-policy-revert">${h(tr('jp.revert'))}</button>` : ''}
      <span class="meta" id="jp-dirty" data-testid="judge-policy-dirty" ${dirty ? '' : 'hidden'}>${h(tr('jp.dirty'))}</span>
    </div>
    <p class="meta" data-testid="judge-policy-sync-settings">${h(tr(`jp.sync.${sync}`))}</p>
    <p class="meta">${h([normalizeFeedJudge(S.feed)?.policyVersion, ...(normalizeFeedJudge(S.feed)?.policy?.unsupported || [])].filter(Boolean).join(' · '))}</p>
    <p class="set-note mono judge-cmd">${h(formatJudgePolicyCommand(draft, saved))}</p>
  </section>`;
}

/** Live slider feedback without a re-render, so dragging never loses focus or sends anything. */
function updateJudgeConfLive(input) {
  const key = input.dataset.judgeConf;
  if (!JUDGE_CONF_KEYS.includes(key)) return;
  const base = normalizeJudgePolicy(S.judgeDraft || S.ws.judgePolicy);
  S.judgeDraft = normalizeJudgePolicy({ ...base, [key]: Number(input.value) / 100 }, base);
  const v = pctOf(S.judgeDraft[key]);
  const out = document.getElementById(`jp-${key}-out`);
  if (out) out.textContent = `${v}%`;
  const explain = document.getElementById(`jp-${key}-explain`);
  if (explain) explain.textContent = judgeConfExplain(v);
  const cmd = input.closest('.judge-policy')?.querySelector('.judge-cmd');
  if (cmd) cmd.textContent = formatJudgePolicyCommand(S.judgeDraft, S.ws.judgePolicy);
  const dirty = document.getElementById('jp-dirty');
  if (dirty) dirty.hidden = judgePoliciesMatch(S.judgeDraft, S.ws.judgePolicy);
}

/** Save the policy to workspace.json and, when a live judge card exists, send exactly one `policy …` reply. */
async function saveJudgePolicy(next, { draft = null } = {}) {
  const previous = S.ws.judgePolicy;
  const policy = normalizeJudgePolicy({ ...next, updatedAt: new Date().toISOString() });
  S.ws.judgePolicy = policy;
  S.judgeDraft = draft && !judgePoliciesMatch(draft, policy) ? normalizeJudgePolicy(draft) : null;
  persistWorkspace(true);
  const live = findLiveJudgeItem(S.items);
  if (live) {
    const command = formatJudgePolicyCommand(policy, previous);
    if (!command) return;
    try {
      const keys = normalizeFeedJudge(S.feed)?.policyKeys;
      if (keys && command.split(' ').slice(1).some(pair => !keys.includes(pair.split('=')[0]))) {
        throw new Error(tr('jp.sync.partial'));
      }
      await sendItemOp('reply', live.item, { text: command });
      toast(tr('toast.judgePolicySent', { command }));
    } catch (err) {
      S.ws.judgePolicy = previous;
      S.judgeDraft = policy;
      persistWorkspace(true);
      toast(tr('toast.judgePolicySendFail', { err: err?.message || String(err) }));
    }
  } else {
    toast(tr('toast.judgePolicySaved'));
  }
  renderAutomation();
  renderSettingsHost();
}

function renderJudgePanel(j, liveJudge) {
  const mode = judgeModeOf(j, liveJudge);
  const acc = j.accuracy;
  const filter = JUDGE_FILTERS.includes(S.judgeFilter) ? S.judgeFilter : 'all';
  const shown = filterJudgeVerdicts(j.recent, filter);
  const modes = liveJudge ? ['on', ...(liveJudge.shadowLabel ? ['shadow'] : []), 'off'] : [];
  const accAlertBadge = acc?.outcomeAlert ? `<span class="badge tone-risk" data-testid="judge-outcome-alert">${h(tr('judge.outcomeAlert'))}</span>` : '';
  const accAlertNote = acc?.outcomeAlert ? `<p class="meta tone-risk" data-testid="judge-outcome-alert-note">${h(tr('judge.outcomeAlertNote'))}</p>` : '';
  const accHtml = !acc ? `<p class="meta">${h(tr('judge.accuracyNone'))}</p>`
    : acc.state === 'collecting'
      ? `<p class="judge-acc"><meter class="meter wide" min="0" max="${acc.minDecided}" value="${Math.min(acc.decided, acc.minDecided)}" aria-label="${h(tr('judge.accuracyCollecting', { n: acc.decided, min: acc.minDecided }))}"></meter><span class="meta">${h(tr('judge.accuracyCollecting', { n: acc.decided, min: acc.minDecided }))}</span>${accAlertBadge}</p>${accAlertNote}`
      : `<p class="judge-acc"><meter class="meter wide${acc.short ? ' tone-risk' : ''}" min="0" max="100" value="${acc.ratePct}"${acc.thresholdPct !== null ? ` low="${acc.thresholdPct}" optimum="100"` : ''} aria-label="${h(tr('judge.accuracyAria'))}"></meter><span class="mono">${h(tr('judge.accuracyRate', { rate: acc.ratePct, n: acc.decided }))}</span>${acc.short && acc.thresholdPct !== null ? `<span class="tone-risk">${h(tr('judge.accuracyShort', { pct: acc.thresholdPct }))}</span>` : ''}${accAlertBadge}${acc.action ? `<span class="meta mono">${h(acc.action)}</span>` : ''}</p>${accAlertNote}`;
  return `
    ${judgePolicySummaryHtml()}
    <section class="plate judge-plate" aria-labelledby="judge-how">
      <div class="judge-how">
        <h2 class="sub-title" id="judge-how">${h(tr('judge.howTitle'))}</h2>
        <ol class="judge-rules">
          <li>${h(tr('judge.rule1'))}</li>
          <li>${h(tr('judge.rule2'))}</li>
          <li>${h(tr('judge.rule3'))}</li>
          <li>${h(tr('judge.rule4', { pct: j.minConfidencePct }))}</li>
        </ol>
        ${j.rulesSummary.length ? `<details class="fold" data-keep="judge-rules-feed" ${S.open.has('judge-rules-feed') ? 'open' : ''}>
          <summary><span>${h(tr('judge.rulesFeed'))}</span>${icon('down', 18, 'chev')}</summary>
          <ul class="judge-rules-feed">${j.rulesSummary.map(r => `<li>${h(r)}</li>`).join('')}</ul>
        </details>` : ''}
      </div>
      <div class="judge-state">
        ${modes.length ? `<div class="seg judge-mode" role="group" aria-label="${h(tr('judge.modeAria'))}">${modes.map(m => `<button type="button" class="seg-btn" data-testid="judge-mode-${m}" data-action="judge-mode" data-id="${m}" aria-pressed="${mode === m}">${h(tr(`judge.mode.${m}`))}</button>`).join('')}</div>`
          : `<p><span class="badge${mode === 'on' ? ' tone-live' : ''}">${h(tr(`judge.mode.${mode}`))}</span></p>`}
        <p class="meta">${h(tr(`judge.modeHint.${mode}`))}${liveJudge?.pending ? ` · ${h(tr('auto.judgePending'))}` : ''}</p>
        ${modes.length ? '' : `<p class="meta">${h(tr('judge.modeReadOnly'))}</p>`}
        <h3 class="judge-stats-title">${h(tr('judge.statsTitle', { days: j.stats.windowDays }))}</h3>
        <dl class="judge-stats">
          <div><dt>${h(tr('judge.stat.total'))}</dt><dd class="mono">${j.stats.total}</dd></div>
          <div><dt>${h(tr('judge.stat.applied'))}</dt><dd class="mono">${j.stats.applied}</dd></div>
          <div><dt>${h(tr('judge.stat.escalated'))}</dt><dd class="mono">${j.stats.escalated}</dd></div>
          <div><dt>${h(tr('judge.stat.avgConf'))}</dt><dd class="mono">${j.stats.confidenceAvg === null ? '—' : `${Math.round(j.stats.confidenceAvg * 100)}%`}</dd></div>
          ${j.stats.costUsd !== null ? `<div><dt>${h(tr('judge.stat.cost'))}</dt><dd class="mono">${h(fmtCost(j.stats.costUsd))}</dd></div>` : ''}
        </dl>
        <h3 class="judge-stats-title">${h(tr('judge.accuracy', { days: acc?.windowDays || j.stats.windowDays }))}</h3>
        ${accHtml}
      </div>
    </section>
    <h2 class="sub-title">${h(tr('judge.listTitle'))}</h2>
    <div class="seg judge-filter" role="group" aria-label="${h(tr('judge.filterAria'))}">
      ${JUDGE_FILTERS.map(f => `<button type="button" class="seg-btn" data-testid="judge-filter-${f}" data-action="judge-filter" data-id="${f}" aria-pressed="${filter === f}">${h(tr(`judge.filter.${f}`))} <span class="count">${filterJudgeVerdicts(j.recent, f).length}</span></button>`).join('')}
    </div>
    ${!j.recent.length ? `<p class="empty-line">${h(tr('judge.empty'))}</p>`
      : !shown.length ? `<p class="empty-line">${h(tr('judge.emptyFilter'))}</p>`
      : `<ul class="list">${shown.slice(0, 50).map(verdictItemHtml).join('')}</ul>`}`;
}

function discoveryItemHtml(d) {
  const open = d.todoId ? itemById(d.todoId) : null;
  const jira = d.jiraUrl ? { label: d.jiraKey || 'Jira', url: d.jiraUrl } : d.jiraKey ? ticketUrlByKey(d.jiraKey) : null;
  const keepKey = `disc:${d.id}`;
  const action = jira ? ticketAnchorHtml(jira)
    : open && !open.done ? `<button type="button" class="btn btn-quiet" data-action="goto-decision" data-id="${h(open.id)}">${h(tr('disc.approve'))}</button>`
    : d.jiraKey ? `<span class="mono">${h(d.jiraKey)}</span>` : '';
  return `<li class="li discovery">
    <span class="li-main">
      <span class="discovery-impact">${h(d.userImpact || d.title)}</span>
      ${d.userImpact && d.title && d.title !== d.userImpact ? `<span class="meta">${h(d.title)}</span>` : ''}
      <span class="verdict-badges">
        <span class="${DISC_STATUS_CLASS[d.status]}">${h(tr(`disc.status.${d.status}`))}</span>
        ${d.service ? `<span class="phase-pill phase-general">${h(d.service)}</span>` : ''}
        ${d.confidencePct !== null ? `<span class="badge mono" title="${h(tr('judge.confidence'))}"><span class="vh">${h(tr('judge.confidence'))} </span>${d.confidencePct}%</span>` : ''}
        ${d.label ? `<span class="badge badge-origin mono">${h(d.label)}</span>` : ''}
      </span>
      <span class="meta-line"><span class="mono">${h(fmtAt(d.at))}</span>${d.source ? `<span class="sep">${h(d.source)}</span>` : ''}</span>
      ${verdictFoldHtml(d, keepKey, { summary: tr('disc.reasoning'), extra: [[tr('disc.evidence'), d.evidenceSummary]] })}
    </span>
    ${action ? `<span class="discovery-action">${action}</span>` : ''}
  </li>`;
}

function renderDiscoveriesPanel(d) {
  const scout = S.ws.schedules.find(j => j.id === 'prod-scout');
  const scoutFeed = scout ? normalizeFeedJobs(S.feed)[scout.id] : null;
  const scoutLive = jobLiveState(scoutFeed);
  return `
    ${scout ? `<div class="strip disc-strip">
      <p class="strip-text"><span>${h(schedDisplay(scout).name)}</span><span class="meta">${h(scout.enabled ? tr('auto.modeScheduled') : tr('auto.modeManual'))}${scoutLive ? ` · ${h(scoutLive.text)}` : ''}</span></p>
      <div class="strip-actions">${jobRunButtonHtml(scout, scoutFeed, 'btn btn-primary', tr('disc.scanNow'))}</div>
    </div>` : ''}
    <dl class="facts facts-auto">
      <div><dt>${h(tr('disc.mode'))}</dt><dd>${h(tr(`disc.mode.${d.mode}`))}</dd></div>
      <div><dt>${h(tr('disc.lastScan'))}</dt><dd class="mono">${d.lastScanAt ? h(fmtAt(d.lastScanAt)) : h(tr('disc.never'))}</dd></div>
      <div><dt>${h(tr('disc.cap'))}</dt><dd class="mono">${h(tr('disc.capValue', { d: d.cap.dailyUsed, dmax: d.cap.daily, w: d.cap.weeklyUsed, wmax: d.cap.weekly }))}</dd></div>
      <div><dt>${h(tr('disc.minConf'))}</dt><dd class="mono">${h(tr('disc.minConfValue', { pct: d.minConfidencePct }))}</dd></div>
      <div><dt>${h(tr('disc.label'))}</dt><dd><span class="badge badge-origin mono">${h(d.label)}</span></dd></div>
    </dl>
    <h2 class="sub-title">${h(tr('disc.listTitle'))} <span class="count">${d.recent.length}</span></h2>
    ${d.recent.length ? `<ul class="list">${d.recent.slice(0, 50).map(discoveryItemHtml).join('')}</ul>` : `<p class="empty-line">${h(tr('disc.empty'))}</p>`}`;
}

function judgeFoldHtml(item, scope) {
  const ti = ticketInfoOf(item);
  const key = ticketOf(item) || item?.link?.label || ti?.label || '';
  const verdicts = judgeVerdictsForKey(S.feed, key);
  if (!verdicts.length) return '';
  const v = verdicts[0];
  const keepKey = `judge:${scope}:${key}`;
  const summary = `${tr('judge.foldSummary', { n: verdicts.length, verdict: tr(`judge.verdict.${v.decision}`) })}${v.confidencePct !== null ? ` (${v.confidencePct}%)` : ''}`;
  const humanHtml = judgeHumanNeededHtml(v);
  const rows = [[tr('judge.against'), v.against], [tr('judge.why'), v.why]].filter(([, text]) => text);
  const detailsHtml = `<details class="fold judge-fold" data-testid="judge-fold" data-keep="${h(keepKey)}" ${S.open.has(keepKey) ? 'open' : ''}>
    <summary><span>${h(summary)}</span>${icon('down', 18, 'chev')}</summary>
    <div class="judge-fold-body">
      <p class="meta-line"><span class="mono">${h(fmtAt(v.at))}</span><span class="sep">${h(tr(`judge.kind.${v.kind}`))}</span>${v.option ? `<span class="sep">${h(tr('judge.option', { opt: v.option }))}</span>` : ''}</p>
      <span class="verdict-badges">${verdictBadgesHtml(v)}</span>
      ${rows.length ? `<dl class="why">${rows.map(([dt, dd]) => `<div><dt>${h(dt)}</dt><dd class="plain-text">${h(dd)}</dd></div>`).join('')}</dl>` : ''}
      ${WINDOW_KIND ? '' : `<button type="button" class="btn btn-quiet btn-inline" data-action="goto-judge">${h(tr('judge.viewAll'))}</button>`}
    </div>
  </details>`;
  return humanHtml ? `<div class="judge-block" data-testid="judge-block">${humanHtml}${detailsHtml}</div>` : detailsHtml;
}

/** Live run state from feed.jobs: label and tone class, or null when the feed says nothing useful. */
function jobLiveState(feedJob) {
  if (!feedJob) return null;
  if (feedJob.status === 'running' || feedJob.status === 'queued') return { text: tr('auto.jobRunning'), cls: 'tone-live' };
  if (feedJob.status === 'ok') return { text: feedJob.finishedAt ? tr('auto.jobDone', { at: fmtAt(feedJob.finishedAt) }) : tr('auto.jobDone', { at: '' }).replace(/\s*·\s*$/, ''), cls: '' };
  if (feedJob.status === 'fail') return { text: tr('auto.jobFailed'), cls: 'tone-risk' };
  return null;
}

function jobRunButtonHtml(j, feedJob, cls = 'btn btn-quiet', label = tr('auto.noteRun')) {
  const busy = S.jobRuns.has(j.id) || feedJob?.status === 'running' || feedJob?.status === 'queued';
  return `<button type="button" class="${cls}" data-testid="job-run-${h(j.id)}" data-action="job-run" data-id="${h(j.id)}"${busy ? ' disabled aria-busy="true"' : ''}>${h(busy ? tr('auto.running') : label)}</button>`;
}

/* ───────────── Scheduled jobs: today's timeline & status board (all from live feed / quotas / briefs) ───────────── */
const OBS_STATE_ICON = { running: 'rotate', fail: 'x', missed: 'clock', ok: 'check', manual: 'pause', idle: 'clock', unwired: 'alert' };
const OBS_AXIS_HOURS = [0, 6, 12, 18, 24];
const OBS_NEAR_NOW_PCT = 7;
const OBS_TICK_MS = 30000;

/** The advisor-brief state in the shape buildJobObservability reads; null until /api/advisor-briefs has answered. */
function briefsObsInput() {
  const d = S.briefs.data;
  if (!d) return S.briefs.loaded ? { enabled: false, schedule: 'weekday', lastError: S.briefs.error || '' } : null;
  return {
    enabled: d.config.enabled, schedule: d.config.schedule, scanning: S.briefs.scanning || d.busy,
    scanStartedAt: d.scanStartedAt || '', scheduleActiveSince: d.config.scheduleActiveSince || d.config.updatedAt || '',
    lastScanAt: d.lastScan.at, lastError: d.error || S.briefs.error || '',
    advised: d.lastScan.advised.length, silent: d.lastScan.silent.length, failed: d.lastScan.failed.length,
    activeAdvice: liveAdvices().length, nextRunAt: d.nextRunAt,
  };
}

function jobObservability() {
  return buildJobObservability({
    schedules: S.ws.schedules, feed: S.feed, quotas: S.quotas, briefs: briefsObsInput(),
    liveJudge: findLiveJudgeItem(S.items), jobRuns: S.jobRuns, now: new Date(), lang: L(),
  });
}

/** Live quality baseline criteria lines from feed.health when available (for the ratchet job tooltip). */
function ratchetTipLines(rec) {
  if (rec?.id !== 'ratchet') return [];
  const src = (rec.rawSources || []).find(s => String(s?.label || '').startsWith('feed.health'));
  const rows = Array.isArray(src?.data?.rows) ? src.data.rows : [];
  return rows.map(r => {
    const label = String(r?.label ?? '').trim();
    const val = String(r?.value ?? '').trim();
    if (!label || !val) return '';
    const st = r.level === 'bad' ? tr('obs.ratchetRowBad')
      : r.level === 'ok' ? tr('obs.ratchetRowOk')
      : r.level === 'warn' ? tr('obs.ratchetRowWarn')
      : tr('obs.ratchetRowUnknown');
    return `• ${label}: ${val} (${st})`;
  }).filter(Boolean);
}

/** Name, cadence and tooltip for a job record, including the board's own advisor-brief timer. */
function obsDisplay(rec) {
  if (rec.id === 'advisor-brief') {
    const sched = S.briefs.data?.config.schedule || 'weekday';
    return { name: tr('obs.briefName'), cadence: tr(`advb.sched.${sched}`), desc: tr('obs.briefDesc') };
  }
  const j = S.ws.schedules.find(x => x.id === rec.id);
  const base = j ? schedDisplay(j) : { name: rec.id, cadence: '', desc: '' };
  const lines = ratchetTipLines(rec);
  if (lines.length) {
    return { ...base, desc: `${base.desc}\n\n${tr('obs.ratchetTipHead')}\n${lines.join('\n')}` };
  }
  return base;
}

const fmtAge = sec => (sec < 60 ? tr('obs.ageNow') : sec < 3600 ? tr('obs.ageMin', { n: Math.floor(sec / 60) }) : tr('obs.ageHour', { n: Math.floor(sec / 3600) }));
const fmtDurSec = sec => {
  if (sec === null || sec === undefined) return '';
  if (sec < 60) return tr('obs.durSec', { n: sec });
  if (sec < 3600) return tr('obs.durMin', { m: Math.floor(sec / 60), s: sec % 60 });
  return tr('obs.durHour', { h: Math.floor(sec / 3600), m: Math.floor((sec % 3600) / 60) });
};
const fmtIn = min => (min < 60 ? tr('obs.inMin', { n: min }) : tr('obs.inHour', { h: Math.floor(min / 60), m: min % 60 }));
const localStamp = iso => {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const feedPillInner = f => `${icon(f.state === 'fresh' ? 'check' : 'alert', 16)}<span>${h(f.state === 'missing' ? tr('obs.feedMissing')
  : f.ageSec === null ? tr('obs.feedUnknown')
  : tr(f.state === 'fresh' ? 'obs.feedFresh' : 'obs.feedStale', { age: fmtAge(f.ageSec) }))}</span>`;

function feedFreshnessHtml() {
  const f = assessFeedFreshness(S.feed);
  return `<span class="feed-pill is-${f.state}" data-testid="feed-pill" data-obs-clock="age"${f.generatedAt ? ` title="${h(f.generatedAt)}"` : ''}>${feedPillInner(f)}</span>
    <button type="button" class="btn${f.state === 'fresh' ? ' btn-quiet' : ''} feed-refresh" data-testid="feed-refresh" data-action="feed-refresh"${S.feedRefreshing ? ' aria-busy="true" aria-disabled="true"' : ''}>${icon('rotate', 18)}<span>${h(tr('obs.feedRefresh'))}</span></button>`;
}

function obsBadgeHtml(status) {
  return `<span class="sbadge st-${status}">${icon(OBS_STATE_ICON[status] || 'clock', 16)}<span>${h(tr(`obs.st.${status}`))}</span></span>`;
}

function obsRunnerHtml(runner) {
  return `<span class="runner-chip rn-${runner}">${icon(runner === 'factory' ? 'cpu' : runner === 'board' ? 'clock' : 'alert', 16)}<span>${h(tr(`obs.runner.${runner}`))}</span></span>`;
}

function obsNextText(rec) {
  const n = rec.next;
  if (rec.dueNow) return tr('obs.dueNow');
  if (!n.at) return tr(rec.nextKnown ? 'obs.noNext' : 'obs.nextUnknown');
  if (!n.isToday) return tr('obs.nextDay', { at: localStamp(rec.nextRunAt) });
  return tr('obs.nextIn', { at: n.labelHHMM, in: fmtIn(n.inMin) });
}

function obsFilterHtml(counts) {
  return `<div class="obs-filter" role="group" aria-label="${h(tr('obs.filterAria'))}" data-testid="obs-filter">${JOB_FILTERS
    .filter(f => f !== 'idle' || counts.idle > 0)
    .map(f => `<button type="button" class="chip obs-chip" data-testid="obs-filter-${f}" data-action="obs-filter" data-id="${f}" aria-pressed="${S.jobFilter === f}"><span>${h(tr(`obs.filter.${f}`))}</span><span class="count">${counts[f]}</span></button>`).join('')}</div>`;
}

function obsLaneLabel(rec, name) {
  const n = kind => rec.todayMarks.filter(m => m.kind === kind).reduce((s, m) => s + (m.count || 1), 0);
  const today = ['ok', 'fail', 'missed', 'running'].filter(k => n(k)).map(k => tr('obs.countOf', { label: tr(`obs.mk.${k}`), n: n(k) }));
  return [
    `${name}, ${tr(`obs.st.${rec.status}`)}`,
    today.length ? tr('obs.laneToday', { parts: today.join(', ') }) : tr('obs.laneNone'),
    obsNextText(rec),
    tr('obs.laneOpen'),
  ].join('. ');
}

function obsTimelineHtml(jobs) {
  const now = new Date();
  const p = v => String(v).padStart(2, '0');
  const nowLabel = `${p(now.getHours())}:${p(now.getMinutes())}`;
  const date = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const legend = ['ok', 'fail', 'missed', 'running', 'next', 'act'];
  return `<section class="tl" id="obs-tl" data-testid="obs-timeline" aria-labelledby="obs-tl-h">
    <div class="tl-head">
      <h2 class="sub-title" id="obs-tl-h">${h(tr('obs.tlTitle'))} <span class="meta mono">${h(tr('obs.tlRange', { date }))}</span></h2>
      <ul class="tl-legend" aria-label="${h(tr('obs.legendAria'))}">${legend.map(k => `<li><i class="mk mk-${k}" aria-hidden="true"></i><span>${h(tr(`obs.mk.${k}`))}</span></li>`).join('')}</ul>
    </div>
    <div class="tl-grid">
      <div class="tl-axis" aria-hidden="true"><span class="tl-axis-pad"></span><span class="tl-scale"><span class="tl-rail">
        ${OBS_AXIS_HOURS.map(hr => `<span class="tl-hr" data-x="${(hr / 24) * 100}">${p(hr)}:00</span>`).join('')}
        <span class="tl-now-label mono" data-obs-clock="now">${h(tr('obs.now', { at: nowLabel }))}</span>
      </span></span></div>
      <ul class="tl-lanes">${jobs.map(rec => {
        const name = obsDisplay(rec).name;
        const dim = !jobMatchesFilter(rec.status, S.jobFilter);
        return `<li class="tl-row${dim ? ' is-dim' : ''}">
          <button type="button" class="tl-lane tl-${rec.status}" data-testid="obs-lane-${h(rec.id)}" data-action="job-history" data-id="${h(rec.id)}" aria-haspopup="dialog" aria-label="${h(obsLaneLabel(rec, name))}">
            <span class="tl-lane-label" aria-hidden="true">${icon(OBS_STATE_ICON[rec.status] || 'clock', 16)}<span>${h(name)}</span></span>
            <span class="tl-track" aria-hidden="true"><span class="tl-rail">${rec.todayMarks.map(m => `<i class="mk mk-${m.kind}" data-x="${((m.min / 1440) * 100).toFixed(3)}"${m.kind === 'next' && Number.isFinite(m.atMs) ? ` data-at-ms="${m.atMs}"` : ''} title="${h(m.tip)}"></i>`).join('')}</span></span>
          </button></li>`;
      }).join('')}</ul>
      <span class="tl-now-line" aria-hidden="true"></span>
    </div>
    <p class="meta tl-hint">${h(tr('obs.tlHint'))}</p>
  </section>`;
}

/** Outcome marks for the last few real runs; one honest line when there are none (no decorative sparkline). */
function obsRecentHtml(rec) {
  const runs = rec.recentRuns.slice(0, 7);
  if (!runs.length) return `<p class="meta job-card-runs">${h(tr('obs.noRuns'))}</p>`;
  return `<div class="job-card-runs"><span class="meta">${h(tr('obs.recentAria', { n: runs.length }))}</span>
    <ol class="run-marks">${[...runs].reverse().map(r => {
      const tip = [localStamp(r.at), tr(`obs.mk.${r.outcome === 'unknown' ? 'unknown' : r.outcome}`), fmtDurSec(r.durationSec)].filter(Boolean).join(' · ');
      return `<li><i class="mk mk-${r.outcome}" title="${h(tip)}" aria-hidden="true"></i><span class="vh">${h(tip)}</span></li>`;
    }).join('')}</ol>
    ${rec.lastRunAt ? `<span class="meta mono">${h(tr('obs.last', { at: localStamp(rec.lastRunAt) }))}${rec.durationSec !== null ? ` · ${h(fmtDurSec(rec.durationSec))}` : ''}</span>` : ''}</div>`;
}

function obsLineText(rec) {
  if (rec.status === 'running') return rec.liveStep || rec.summary || tr('auto.jobRunning');
  if (rec.status === 'unwired') return tr('obs.unwiredShort');
  if (rec.id === 'advisor-brief' && !S.briefs.data) return tr('obs.briefLoading');
  return rec.summary || (rec.status === 'manual' ? tr('auto.modeManual') : tr('obs.noRuns'));
}

function obsRunButtonHtml(rec, name) {
  const busy = rec.id === 'advisor-brief' ? Boolean(S.briefs.scanning || S.briefs.data?.busy)
    : rec.id === 'quota' ? S.jobRuns.has('quota')
    : S.jobRuns.has(rec.id) || rec.status === 'running';
  const retry = rec.status === 'fail' || rec.status === 'missed';
  // Advisor scans need the Claude Code or Codex CLI: without one, say why instead of a button that silently fails.
  const noCli = rec.id === 'advisor-brief' && Boolean(S.briefs.data) && !(S.briefs.data.engines || []).length;
  const label = noCli ? `${tr('obs.runAria', { name })}. ${tr('obs.briefNoCli')}` : tr('obs.runAria', { name });
  const off = busy ? ' disabled aria-busy="true"' : noCli ? ` disabled aria-disabled="true" title="${h(tr('obs.briefNoCli'))}"` : '';
  return `<button type="button" class="btn${retry && !noCli ? '' : ' btn-quiet'} job-run-btn" data-testid="job-run-${h(rec.id)}" data-action="job-run" data-id="${h(rec.id)}" aria-label="${h(label)}"${off}>${icon(busy ? 'rotate' : 'play', 18)}<span>${h(busy ? tr('auto.running') : tr('auto.noteRun'))}</span></button>`;
}

/**
 * The schedule switch says what it really changes: the advisor timer's `config.enabled` (disabled while Advisors
 * settings pick the manual schedule), or for factory jobs only this board's preference, since an external cron or
 * launchd decides the real run times.
 */
function obsSwitchHtml(rec, name) {
  // Only the board's own advisor timer is a real scheduler; every factory switch edits workspace.json alone.
  const pref = !rec.boardTimer;
  const hint = rec.switchDisabled ? tr('obs.switchManualHint') : pref ? tr('obs.switchPrefHint') : '';
  const label = [tr('obs.switchAria', { name }), hint].filter(Boolean).join('. ');
  const text = pref ? tr(rec.enabled ? 'obs.prefOn' : 'obs.prefOff') : tr(rec.enabled ? 'auto.modeScheduled' : 'auto.modeManual');
  return `<button type="button" class="job-switch" role="switch" aria-checked="${rec.enabled}" data-testid="job-toggle-${h(rec.id)}" data-action="job-toggle" data-id="${h(rec.id)}" aria-label="${h(label)}"${hint ? ` title="${h(hint)}"` : ''}${rec.switchDisabled ? ' disabled aria-disabled="true"' : ''}><span class="switch" aria-hidden="true"></span><span class="job-switch-text" aria-hidden="true">${h(text)}</span></button>`;
}

function obsTitleHtml(rec, sd, tag = 'h3', idAttr = '') {
  const tipId = `job-tip-${rec.id}${tag === 'h2' ? '-d' : ''}`;
  const inner = sd.desc
    ? `<span class="job-title-wrap"><button type="button" class="job-title-btn" aria-describedby="${h(tipId)}">${h(sd.name)} <span class="job-info-mark" aria-hidden="true">?</span></button><span class="job-tip" id="${h(tipId)}" role="tooltip">${h(sd.desc)}</span></span>`
    : h(sd.name);
  return `<${tag} class="job-card-title"${idAttr}>${inner}</${tag}>`;
}

function obsCardHtml(rec) {
  const sd = obsDisplay(rec);
  const j = S.ws.schedules.find(x => x.id === rec.id);
  const metaParts = [sd.cadence, handleOf(rec.ownerAdvisorId), tr(`obs.runner.${rec.runner}`), j?.lastRequestedAt ? tr('auto.lastReq', { at: j.lastRequestedAt }) : ''].filter(Boolean);
  return `<li class="job-card is-${rec.status}" data-testid="job-${h(rec.id)}" data-status="${rec.status}">
    <div class="job-card-head">${obsTitleHtml(rec, sd)}${obsBadgeHtml(rec.status)}</div>
    <p class="meta job-card-meta">${h(metaParts.join(' · '))}</p>
    <p class="job-card-line">${h(obsLineText(rec))}</p>
    ${rec.cause ? `<p class="meta job-card-cause">${h(rec.cause)}</p>` : ''}
    <p class="meta job-card-next">${icon('clock', 16)}<span class="mono" data-obs-next="${h(rec.id)}">${h(obsNextText(rec))}</span></p>
    ${obsRecentHtml(rec)}
    <div class="job-card-foot">${obsSwitchHtml(rec, sd.name)}
      <span class="job-card-acts">${obsRunButtonHtml(rec, sd.name)}<button type="button" class="btn btn-quiet" data-testid="job-history-${h(rec.id)}" data-action="job-history" data-id="${h(rec.id)}" aria-haspopup="dialog" aria-label="${h(tr('obs.historyAria', { name: sd.name }))}">${icon('terminal', 18)}<span>${h(tr('obs.history'))}</span></button></span>
    </div>
  </li>`;
}

function renderJobsBoard() {
  const { jobs, counts } = jobObservability();
  if (!JOB_FILTERS.includes(S.jobFilter)) S.jobFilter = 'all';
  if (S.jobFilter === 'idle' && !counts.idle) S.jobFilter = 'all';
  const shown = jobs.filter(rec => jobMatchesFilter(rec.status, S.jobFilter));
  return `<p class="auto-note">${h(tr('auto.jobsNote'))}</p>
    ${obsFilterHtml(counts)}
    ${obsTimelineHtml(jobs)}
    <section class="jobs-board" aria-labelledby="obs-board-h">
      <h2 class="sub-title" id="obs-board-h">${h(tr('obs.boardTitle'))} <span class="count">${shown.length}</span></h2>
      ${shown.length ? `<ul class="list jobs-list">${shown.map(obsCardHtml).join('')}</ul>`
        : `<p class="empty-line">${h(tr('obs.emptyFilter'))} <button type="button" class="btn btn-quiet btn-inline" data-action="obs-filter" data-id="all">${h(tr('obs.showAll'))}</button></p>`}
    </section>`;
}

/**
 * Timeline coordinates are numbers, and the CSP forbids style attributes, so they go in through CSSOM after render:
 * `--x` per mark and hour label, `--now` for the continuous hairline, `--now-label` clamped so the pill stays inside
 * the track, and hour labels within 7% of now fade out so text never overlaps.
 */
function applyTimelinePositions(root) {
  const tl = root?.querySelector('#obs-tl');
  if (!tl) return;
  const now = new Date();
  const nowPct = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;
  tl.style.setProperty('--now', nowPct.toFixed(3));
  tl.style.setProperty('--now-label', Math.min(96, Math.max(4, nowPct)).toFixed(3));
  for (const el of $$('[data-x]', tl)) el.style.setProperty('--x', el.dataset.x);
  for (const el of $$('.tl-hr', tl)) el.classList.toggle('is-near-now', Math.abs(Number(el.dataset.x) - nowPct) < OBS_NEAR_NOW_PCT);
}

function obsVerdictHtml(rec) {
  const kicker = tr(`obs.verdict.${rec.status}`);
  const text = rec.status === 'unwired' ? tr('obs.unwiredHelp', { id: rec.id }) : obsLineText(rec);
  const last = rec.lastRunAt ? tr('obs.last', { at: localStamp(rec.lastRunAt) }) + (rec.durationSec !== null ? ` · ${fmtDurSec(rec.durationSec)}` : '') : '';
  return `<div class="job-verdict is-${rec.status}" data-testid="job-verdict">
    <p class="job-verdict-kicker">${icon(OBS_STATE_ICON[rec.status] || 'clock', 18)}<span>${h(kicker)}</span></p>
    <p class="job-verdict-text">${h(text)}</p>
    ${rec.cause ? `<p class="job-verdict-cause">${h(rec.cause)}</p>` : ''}
    ${last ? `<p class="meta mono">${h(last)}</p>` : ''}
  </div>`;
}

/**
 * A run's identity slug, stable when newer runs push it down the list: a hash of its own facts (time, label, key,
 * outcome, source), never its list position. `seen` adds a suffix only for identical duplicates in the same list.
 */
function runStableId(recId, r, seen = null) {
  const facts = `${recId}|${r.at}|${r.endAt || ''}|${r.label}|${r.key}|${r.outcome}|${r.source}`;
  let hash = 0x811c9dc5;
  for (let k = 0; k < facts.length; k++) hash = Math.imul(hash ^ facts.charCodeAt(k), 0x01000193) >>> 0;
  const base = `${String(recId).replace(/[^\w-]/g, '_')}-${hash.toString(36)}`;
  if (!seen) return base;
  const n = seen.get(base) || 0;
  seen.set(base, n + 1);
  return n ? `${base}-${n}` : base;
}

function obsRunRowHtml(rec, r, kind = 'run', seen = null) {
  const sid = runStableId(rec.id, r, seen);
  const keepKey = `obs-${kind}:${sid}`;
  const outcome = r.outcome === 'unknown' ? 'unknown' : r.outcome;
  const title = [r.label, r.key].filter(Boolean).join(' · ');
  const body = humanizeRunSummary(rec, r);
  return `<li><details class="job-run-fold rn-${outcome}" data-keep="${h(keepKey)}" ${S.open.has(keepKey) ? 'open' : ''}>
    <summary id="obs-${kind}-sum-${h(sid)}">${icon('down', 18, 'chev')}<span class="job-run-sum"><i class="mk mk-${outcome}" aria-hidden="true"></i><span class="job-run-out">${h(tr(`obs.mk.${outcome}`))}</span><span class="mono">${h(localStamp(r.at))}</span>${r.durationSec !== null ? `<span class="meta mono">${h(fmtDurSec(r.durationSec))}</span>` : ''}${title ? `<span class="meta">${h(title)}</span>` : ''}</span></summary>
    <div class="job-run-body">
      ${body ? `<p>${h(body)}</p>` : ''}
      <p class="meta">${h(tr('obs.runSource', { src: r.source }))}</p>
      <pre class="term">${h(JSON.stringify(r.raw, null, 2) || '')}</pre>
    </div>
  </details></li>`;
}

const humanizeRunSummary = (rec, r) => humanizeJobSummary(r.summary, rec.id, L());

function renderJobDetail(host, id) {
  const rec = jobObservability().jobs.find(x => x.id === id);
  if (!rec) {
    host.innerHTML = `<header class="drawer-head"><h2 id="layer-title">${h(tr('task.notFound'))}</h2>${layerCloseBtn(host)}</header>`;
    return;
  }
  const sd = obsDisplay(rec);
  const runSeen = new Map();
  const actSeen = new Map();
  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head">
        <div class="job-detail-head">
          ${obsTitleHtml(rec, sd, 'h2', ' id="layer-title"')}
          <p class="job-detail-tags">${obsBadgeHtml(rec.status)}${obsRunnerHtml(rec.runner)}<span class="meta">${h([sd.cadence, handleOf(rec.ownerAdvisorId)].filter(Boolean).join(' · '))}</span><span class="meta mono" data-obs-next="${h(rec.id)}">${h(obsNextText(rec))}</span></p>
        </div>
        ${layerCloseBtn(host)}
      </header>
      <div class="drawer-body job-detail">
        ${obsVerdictHtml(rec)}
        <div class="job-detail-acts">${obsSwitchHtml(rec, sd.name)}${obsRunButtonHtml(rec, sd.name)}</div>
        <section aria-labelledby="job-runs-h">
          <h3 class="sub-title" id="job-runs-h">${h(tr('obs.runsTitle'))} <span class="count">${rec.runCount}</span></h3>
          ${rec.recentRuns.length ? `<ol class="job-runs">${rec.recentRuns.map(r => obsRunRowHtml(rec, r, 'run', runSeen)).join('')}</ol>` : `<p class="empty-line">${h(tr('obs.noRuns'))}</p>`}
        </section>
        ${rec.activityCount ? `<section aria-labelledby="job-act-h">
          <h3 class="sub-title" id="job-act-h">${h(tr('obs.activityTitle'))} <span class="count">${rec.activityCount}</span></h3>
          <p class="meta">${h(tr('obs.activityNote'))}</p>
          <ol class="job-runs">${rec.activityRuns.map(r => obsRunRowHtml(rec, r, 'act', actSeen)).join('')}</ol>
        </section>` : ''}
        <details class="job-run-fold job-raw" data-keep="jobraw:${h(rec.id)}" ${S.open.has(`jobraw:${rec.id}`) ? 'open' : ''}>
          <summary id="obs-raw-${h(rec.id)}-0">${icon('down', 18, 'chev')}<span>${h(tr('obs.rawTitle'))}</span><span class="meta">${rec.rawSources.length}</span></summary>
          <div class="job-run-body">${rec.rawSources.length ? rec.rawSources.map(s => `<p class="meta mono">${h(s.label)}</p><pre class="term">${h(JSON.stringify(s.data, null, 2))}</pre>`).join('') : `<p class="meta">${h(tr('obs.rawNone'))}</p>`}</div>
        </details>
      </div>`;
  });
}

function renderAutoSubpanel({ feedJudge = null, disc = null, liveJudge = null } = {}) {
  if (S.autoView === 'judge' && feedJudge) return renderJudgePanel(feedJudge, liveJudge);
  if (S.autoView === 'discoveries' && disc) return renderDiscoveriesPanel(disc);
  if (S.autoView === 'jobs') return renderJobsBoard();
  if (S.autoView === 'limits') {
    const health = Array.isArray(S.feed?.health) ? S.feed.health : [];
    return `
      <h2 class="sub-title">${h(tr('auto.quotaHeader'))} <span class="meta">${h(tr('auto.quotaCacheSub'))}</span></h2>
      ${S.quotas.length ? `<ul class="list">${S.quotas.map(q => {
        const pct = q.windowWeeklyPct ?? q.window5hPct;
        return `<li class="li"><span class="li-main"><span>${h(q.provider)}</span>
          <span class="meta">${q.windowWeeklyPct != null ? h(tr('auto.quotaWeekly', { pct: q.windowWeeklyPct })) : h(tr('auto.quotaWeeklyNone'))} · ${q.window5hPct != null ? h(tr('auto.quota5h', { pct: q.window5hPct })) : h(tr('auto.quota5hNone'))}${q.resetIn ? ` · ${h(q.resetIn)}` : ''} · ${h(q.source || '')}</span>
          ${pct != null ? `<progress class="meter${pct >= 85 ? ' tone-risk' : pct >= 70 ? ' tone-warn' : ''}" value="${Math.min(100, Math.max(0, Number(pct)))}" max="100"></progress>` : ''}
        </span><span class="status${q.status === 'auth_error' ? ' tone-risk' : ''}">${h(q.status === 'auth_error' ? tr('auto.quotaAuthErr') : tr('auto.quotaOk'))}</span></li>`;
      }).join('')}</ul>` : `<p class="empty-line">${h(tr('auto.quotasEmpty'))}</p>`}
      <div class="sub-head-row">
        <h2 class="sub-title">${h(tr('auto.healthHeader'))}</h2>
        ${normalizeFeedFlags(S.feed).length ? `<button type="button" class="btn btn-quiet" data-action="flags-open" data-testid="flags-open-settings">${h(tr('flags.openSettings'))}</button>` : ''}
      </div>
      ${health.length ? `<div class="health">${health.map(card => `<section class="health-card">
        <h3>${h(card.title)}</h3>
        <dl>${(card.rows || []).map(r => `<dt>${h(r.label)}</dt><dd class="${r.level === 'bad' ? 'tone-risk' : r.level === 'warn' ? 'tone-warn' : r.level === 'ok' ? 'tone-live' : ''}">${h(r.value)}</dd>`).join('')}</dl>
      </section>`).join('')}</div>` : `<p class="empty-line">${h(tr('auto.healthEmpty'))}</p>`}`;
  }
  const runs = sortRunsNewestFirst(S.feed?.runs).slice(0, 40);
  if (!runs.length) return `<p class="empty-line">${h(tr('auto.runsEmpty'))}</p>`;
  return `<ul class="list">${runs.map(r => {
    const ti = ticketUrlByKey(r.key);
    return `<li class="li">
      <span class="li-main">
        <span class="meta-line">${ti ? ticketAnchorHtml(ti, 'ticket-inline') : `<span class="mono">${h(r.key || '')}</span>`}<span>${h(r.label || '')}</span></span>
        <span class="meta mono">${h(String(r.startedAt || '').slice(5, 16).replace('T', ' '))} · ${fmtTokens(r.tokens)} · ${fmtCost(r.costUsd)}</span>
      </span>
      <span class="status${r.outcome === 'ok' ? ' tone-live' : r.outcome === 'fail' ? ' tone-risk' : ''}">${h(r.outcome || 'unknown')}</span>
    </li>`;
  }).join('')}</ul>`;
}

/* ───────────── Tab 5: Skills ───────────── */
function renderSkills() {
  const panel = $('#panel-skills');
  if (!panel) return;
  const roleCount = S.ws.advisors.reduce((s, a) => s + (a.roleSkills?.length || 0), 0);
  const view = S.skills.view;
  const shown = S.skills.bot === 'all' ? S.ws.advisors : S.ws.advisors.filter(a => a.id === S.skills.bot);
  preserve(panel, () => {
    panel.innerHTML = `
      ${viewHead('skills', tr('skills.title'), tr('skills.sub'))}
      <div class="tabs" role="tablist" aria-label="${h(tr('skills.kindAria'))}">
        <button type="button" role="tab" class="tab" id="stab-common" data-action="skill-view" data-id="common" aria-selected="${view === 'common'}" aria-controls="skill-panel">${h(tr('skills.common'))} <span class="count">${S.ws.commonSkills.length}</span></button>
        <button type="button" role="tab" class="tab" id="stab-role" data-action="skill-view" data-id="role" aria-selected="${view === 'role'}" aria-controls="skill-panel">${h(tr('skills.role'))} <span class="count">${roleCount}</span></button>
      </div>
      <div id="skill-panel" role="tabpanel" aria-labelledby="stab-${view}">
        ${view === 'common' ? `<ul class="list">${S.ws.commonSkills.map(s => {
          const off = S.ws.advisors.filter(a => a.commonSkillOverrides?.[s.id] === false).length;
          const sd = commonSkillDisplay(s);
          return `<li>${switchRow('common-toggle', s.id, s.enabled, sd.name, `${sd.summary}${s.locked ? ` · ${tr('skills.locked')}` : ''}${off ? tr('skills.commonOff', { n: off }) : ''}`, s.locked)}</li>`;
        }).join('')}</ul>` : `
          <div class="field field-inline"><label for="skill-bot">${h(tr('skills.bot'))}</label>
            <select id="skill-bot" data-change="skill-bot"><option value="all">${h(tr('skills.allBots'))} (${S.ws.advisors.length})</option>${S.ws.advisors.map(a => `<option value="${h(a.id)}" ${S.skills.bot === a.id ? 'selected' : ''}>${h(advName(a))} · ${h(a.handle)}</option>`).join('')}</select></div>
          ${shown.map(a => `<section class="skill-group">
            <h2 class="sub-title">${h(advName(a))} <span class="meta">${h(a.handle)} · ${h(modelTag(a.model, a.effort))}</span></h2>
            <ul class="list">${(a.roleSkills || []).map(s => `<li>${switchRow('role-toggle', s.id, s.enabled, s.name, s.desc)}</li>`).join('') || `<li class="empty-line">${h(tr('skills.roleEmpty'))}</li>`}</ul>
          </section>`).join('')}`}
      </div>
      <details class="fold" data-keep="skill-add" ${S.open.has('skill-add') ? 'open' : ''}>
        <summary>${icon('plus', 18)}<span>${h(tr('skills.addFold'))}</span>${icon('down', 18, 'chev')}</summary>
        <form class="stack" data-form="skill-add" novalidate>
          <div class="field"><label for="sk-bot">${h(tr('skills.bot'))}</label><select id="sk-bot" name="advisorId">${S.ws.advisors.map(a => `<option value="${h(a.id)}" ${S.skills.bot === a.id ? 'selected' : ''}>${h(advName(a))} · ${h(a.handle)}</option>`).join('')}</select></div>
          <div class="field"><label for="sk-name">${h(tr('skills.name'))}</label><input id="sk-name" name="name" autocomplete="off" placeholder="${h(tr('skills.namePh'))}"></div>
          <div class="field"><label for="sk-desc">${h(tr('skills.desc'))}</label><input id="sk-desc" name="desc" autocomplete="off" placeholder="${h(tr('skills.descPh'))}"></div>
          <button type="submit" class="btn">${icon('plus', 18)}<span>${h(tr('skills.addBtn'))}</span></button>
        </form>
      </details>`;
  });
}

/* ───────────── Detail Views (Task, Bot, Org, Settings) for Drawer / Sheet / Standalone Window ───────────── */
function renderActiveLayer(host, kind = S.layer.kind, id = S.layer.id) {
  if (!host) return;
  host.dataset.kind = kind || '';
  if (kind === 'more-tools') {
    host.innerHTML = `<header class="drawer-head"><h2 id="layer-title">${h(tr('factory.more'))}</h2>${layerCloseBtn(host)}</header>
      <div class="drawer-body factory-stack">${S.ws.prefs.menuOrder.filter(id => S.ws.prefs.menuHidden.includes(id)).map(id =>
        `<button type="button" class="btn" data-action="show-tool" data-id="${id}">${icon(MENU_ICON[id])} ${h(menuLabel(id))}</button>`).join('')}</div>`;
  } else if (kind === 'adv-settings') renderAdvSettings(host);
  else if (kind === 'adv-goals') renderAdvGoals(host);
  else if (kind === 'adv-ask') renderAdvAsk(host);
  else if (kind === 'adv-evidence') renderAdvEvidence(host);
  else if (kind === 'task') renderTaskDetail(host, id);
  else if (kind === 'bot') renderBotDetail(host, id || S.chat.advisorId);
  else if (kind === 'org') renderOrgDetail(host);
  else if (kind === 'settings') renderSettingsContent(host);
  else if (kind === 'job') renderJobDetail(host, id);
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

function layerCloseBtn(host, label = tr('close')) {
  return host === $('#standalone') ? '' : `<button type="button" class="icon-btn drawer-close" data-action="close-layer" aria-label="${h(label)}">${icon('x', 20)}</button>`;
}

function renderTaskDetail(host, id) {
  const item = itemById(id);
  if (!item) {
    host.innerHTML = `<header class="drawer-head"><h2 id="layer-title">${h(tr('task.notFound'))}</h2>${layerCloseBtn(host)}</header><div class="drawer-body"><p class="meta">${h(tr('task.notFoundSub'))}</p></div>`;
    return;
  }
  void ensurePrototypeStatus(item);
  const ti = ticketInfoOf(item);
  const plan = S.ws.plansByItemId[item.id];
  const goal = goalForItem(item.id);
  const subs = goal?.subtasks || plan?.subtasks || [];
  let sub = subs.find(s => s.id === S.layer.subId) || subs.find(s => s.status === 'working') || subs[0] || null;
  if (sub) S.layer.subId = sub.id;
  const memo = S.appState.memos?.[item.id] ?? S.ws.memosByItemId?.[item.id] ?? '';
  const runs = feedRunsFor(item);
  const confirmingDel = S.board.confirmDelete === item.id;
  if (item.brief || item.sdlc) ensureArtifact(item.id);
  const evImgs = evidenceFor(item);
  const advId = adviceIdForItem(item);
  if (advId && !S.briefs.loaded && !S.briefs.loading) void loadBriefs();
  const originAdvice = advId ? adviceById(advId) : null;
  const art = S.artifacts.get(item.id)?.data || null;
  const feedEntry = feedEntryOf(S.feed, [item]);
  const isPersonalOpen = !item.done && !feedEntry && !item.pin;
  const qPos = todoWorkerQueuePos(item);
  const nextClock = todoWorkerNextClock();
  const canRunWorker = Boolean(findLiveJudgeItem(S.items) && isJobRunnable('todo-worker', normalizeFeedJobs(S.feed)['todo-worker']));
  const projects = knownProjects();
  const originHtml = advId ? `<section class="task-origin-card" aria-label="${h(tr('task.fromAdvice'))}">
    <div class="task-origin-head">
      <span class="badge badge-advice">${h(originAdvice ? handleOf(originAdvice.advisorId) : tr('board.adviceBadge'))} · ${h(tr('task.fromAdvice'))}</span>
      ${WINDOW_KIND ? '' : `<button type="button" class="btn btn-quiet" data-action="open-advice" data-id="${h(advId)}">${icon('advisors', 18)}<span>${h(tr('task.openAdvice'))}</span></button>`}
    </div>
    ${originAdvice?.headline ? `<p class="task-origin-title">${h(originAdvice.headline)}</p>` : ''}
  </section>` : '';
  const factoryCardHtml = isPersonalOpen ? (() => {
    if (workingActivityOf(item).live) {
      return `<section class="factory-queue-card"><div class="factory-queue-head"><span class="meta">${h(tr('task.factoryTitle'))}</span><span class="status tone-live">${h(tr('board.runningLabel'))}</span></div><p>${h(tr('task.factoryRunning'))}</p></section>`;
    }
    if (!item.project) {
      return `<section class="factory-queue-card is-warn">
        <div class="factory-queue-head"><span class="meta">${h(tr('task.factoryTitle'))}</span></div>
        <p>${h(tr('task.factoryNoProject'))}</p>
        <div class="factory-queue-acts">
          <label class="vh" for="task-project-select">${h(tr('task.factoryPickProject'))}</label>
          <select id="task-project-select" data-change="task-project" data-id="${h(item.id)}">
            <option value="">${h(tr('task.factoryPickProject'))}</option>
            ${projects.map(p => `<option value="${h(p.path)}">${h(p.name)}</option>`).join('')}
          </select>
        </div>
      </section>`;
    }
    if (item.status === 'workable') {
      const queueText = qPos > 0 ? tr('task.factoryQueuedPos', { n: qPos }) : tr('task.factoryQueued');
      return `<section class="factory-queue-card">
        <div class="factory-queue-head">
          <span class="meta">${h(tr('task.factoryTitle'))}</span>
          ${nextClock ? `<span class="meta tnum">${h(tr('task.factoryNextRun', { at: nextClock }))}</span>` : ''}
        </div>
        <div class="factory-queue-acts">
          <span>${h(queueText)}</span>
          ${canRunWorker ? `<button type="button" class="btn btn-quiet" data-action="job-run" data-id="todo-worker" ${S.jobRuns.has('todo-worker') ? 'aria-disabled="true"' : ''}>${icon('play', 18)}<span>${h(tr('task.factoryRunNow'))}</span></button>` : ''}
        </div>
      </section>`;
    }
    return '';
  })() : '';
  const briefFoldHtml = art?.markdown ? `<details class="fold" data-keep="task-brief" ${S.open.has('task-brief') || (advId && !needsHuman(item)) ? 'open' : ''}>
    <summary>${icon('eye', 18)}<span>${h(tr('task.briefTitle'))}</span>${icon('down', 18, 'chev')}</summary>
    <div class="doc task-brief-doc">${renderMarkdown(art.markdown)}</div>
  </details>` : '';

  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head">
        <div>
          <div class="meta-line">
            ${ti ? ticketAnchorHtml(ti, 'ticket-inline') : `<span class="mono">${h(item.id)}</span>`}
            ${item.project ? `<span class="sep">${h(item.project.split(/[\\/]/).pop())}</span>` : ''}
            ${item.sdlc?.phase ? `<span class="sep">${h(tr('task.stageSuffix', { phase: phaseLabelOf(item.sdlc.phase) }))}</span>` : ''}
          </div>
          ${S.layer.editingTitle ? `
            <form class="title-edit" data-form="edit-title" data-id="${h(item.id)}">
              <label class="vh" for="edit-title-input">${h(tr('task.rename'))}</label>
              <input id="edit-title-input" name="title" value="${h(item.title)}" data-fresh="1">
              <button type="submit" class="btn">${h(tr('save'))}</button>
              <button type="button" class="btn btn-quiet" data-action="cancel-edit-title">${h(tr('cancel'))}</button>
            </form>` : (() => {
              const shown = FACTORY_FIX_TAG_RX.test(String(item.title || '').trim()) ? cleanTitle(item, ti) : item.title;
              return `<h2 id="layer-title"${shown !== item.title ? ` title="${h(item.title)}"` : ''}>${h(shown)}</h2>`;
            })()}
        </div>
        ${layerCloseBtn(host)}
      </header>
      <div class="drawer-body">
        ${prototypeWorkerNotice(item)}
        ${originHtml}
        ${factoryCardHtml}
        ${needsHuman(item) ? `<div class="callout">
          <p class="callout-kicker">${h(tr('task.needsCallout'))}</p>
          <p class="callout-text">${h(decisionModelFor(item, { art: S.artifacts.get(item.id)?.data || null, goal: goalForItem(item.id), gate: gateOf(item), ticketLabel: ti?.label || '' }).calloutText || item.sdlc?.action || tr('task.needsFallback'))}</p>
          ${WINDOW_KIND ? '' : `<button type="button" class="btn btn-primary" data-action="goto-decision" data-id="${h(item.id)}">${h(tr('task.openInbox'))}</button>`}
        </div>` : ''}
        ${briefFoldHtml}

        ${evidenceGalleryHtml(evImgs, { compact: true, heading: tr('ev.taskTitle') })}

        ${renderTerminalCard(item)}

        ${judgeFoldHtml(item, 'task')}

        ${subs.length ? `
          <section aria-labelledby="lanes-title">
            <h3 class="sub-title" id="lanes-title">${h(tr('task.subtasks'))} <span class="count">${subs.length}</span></h3>
            <ol class="lanes">${subs.map(s => `<li>
              <button type="button" class="lane${s.id === sub?.id ? ' is-selected' : ''}" data-action="select-sub" data-id="${h(s.id)}">
                <span class="lane-top"><b>${h(handleOf(s.advisorId))}</b><span>${h(s.title)}</span></span>
                <span class="lane-meta"><span class="${SUB_TONE[s.status] ? 'tone-' + SUB_TONE[s.status] : ''}">${h(subStatusLabel(s.status) || s.status)}</span> · ${h(modelTag(s.model, s.effort))} · ${h(s.stepRatio || '0/3')}</span>
              </button></li>`).join('')}</ol>
          </section>
          ${sub ? `<section class="lane-detail">
            <h3 class="sub-title">${h(handleOf(sub.advisorId))} · ${h(sub.title)}</h3>
            <p class="lede-sm">${h(sub.currentStep || '')}</p>
            <dl class="facts">
              <div><dt>${h(tr('task.modelEffort'))}</dt><dd class="mono">${h(modelTag(sub.model, sub.effort))}</dd></div>
              <div><dt>${h(tr('task.progress'))}</dt><dd class="mono">${h(sub.stepRatio || '0/3')}</dd></div>
            </dl>
            <div class="controls">
              ${sub.status === 'working' ? `<button type="button" class="btn" data-action="sub-pause" data-id="${h(sub.id)}">${icon('pause', 18)}<span>${h(tr('task.subPause'))}</span></button>`
                : sub.status === 'paused' ? `<button type="button" class="btn" data-action="sub-resume" data-id="${h(sub.id)}">${icon('play', 18)}<span>${h(tr('task.subResume'))}</span></button>` : ''}
              ${sub.status !== 'done' ? `<button type="button" class="btn btn-quiet" data-action="sub-advance" data-id="${h(sub.id)}">${h(tr('task.subAdvance'))}</button>` : ''}
            </div>
            <form class="reply" data-form="sub-instruct" data-id="${h(sub.id)}" novalidate>
              <label for="sub-instruct-input">${h(tr('task.subInstruct', { who: handleOf(sub.advisorId) }))}</label>
              <div class="field-row">
                <input id="sub-instruct-input" autocomplete="off" data-enter="sub-instruct" placeholder="${h(tr('task.subInstructPh'))}">
                <button type="submit" class="btn">${icon('send', 18)}<span>${h(tr('send'))}</span></button>
              </div>
            </form>
            <details class="fold" data-keep="log" ${S.open.has('log') ? 'open' : ''}>
              <summary>${icon('terminal', 18)}<span>${h(tr('task.runLog'))}</span>${icon('down', 18, 'chev')}</summary>
              <pre class="term mono">${(sub.logTail || []).map(l => h(l)).join('\n') || h(tr('task.noLog'))}</pre>
            </details>
          </section>` : ''}` : ''}

        <form class="field memo" data-form="save-memo" data-id="${h(item.id)}">
          <label for="task-memo">${h(tr('task.memo'))}</label>
          <textarea id="task-memo" rows="2" placeholder="${h(tr('task.memoPlaceholder'))}" data-fresh="1">${h(memo)}</textarea>
          <div class="field-row end"><button type="submit" class="btn btn-quiet">${h(tr('task.memoSave'))}</button></div>
        </form>

        ${runs.length ? `<section><h3 class="sub-title">${h(tr('task.linkedRuns'))} <span class="count">${runs.length}</span></h3>
          <ul class="list">${runs.slice(0, 6).map(r => `<li class="li"><span class="li-main"><span>${h(r.label)}</span><span class="meta mono">${h(String(r.startedAt || '').slice(5, 16).replace('T', ' '))} · ${fmtTokens(r.tokens)} · ${fmtCost(r.costUsd)}</span></span><span class="status${r.outcome === 'ok' ? ' tone-live' : ''}">${h(r.outcome || '')}</span></li>`).join('')}</ul>
        </section>` : ''}

        <section class="danger-zone" aria-label="${h(tr('task.manageAria'))}">
          <button type="button" class="btn btn-quiet" data-action="start-edit-title">${h(tr('task.rename'))}</button>
          <button type="button" class="btn btn-quiet" data-action="move-item" data-id="${h(item.id)}" data-opt="-1">${h(tr('task.moveUp'))}</button>
          <button type="button" class="btn btn-quiet" data-action="move-item" data-id="${h(item.id)}" data-opt="1">${h(tr('task.moveDown'))}</button>
          <button type="button" class="btn" data-action="toggle-done" data-id="${h(item.id)}">${h(item.done ? tr('task.reopen') : tr('task.markDone'))}</button>
          ${confirmingDel
            ? `<button type="button" class="btn btn-danger" data-action="delete-confirm" data-id="${h(item.id)}">${h(tr('task.deleteAgain'))}</button><button type="button" class="btn btn-quiet" data-action="delete-cancel">${h(tr('cancel'))}</button>`
            : `<button type="button" class="btn btn-quiet" data-action="delete-ask" data-id="${h(item.id)}">${h(tr('delete'))}</button>`}
        </section>
      </div>`;
  });
  hydrateEvidenceImages(host);
}

function renderBotDetail(host, advisorId) {
  const a = advisorById(advisorId) || S.ws.advisors[0];
  S.chat.advisorId = a.id;
  const divisions = [...new Set(S.ws.advisors.map(x => x.division))];
  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head">
        <div><p class="meta">${h(a.handle)} · ${h(PROVIDERS[a.model] || '')}</p><h2 id="layer-title">${h(tr('bot.title'))}</h2></div>
        ${layerCloseBtn(host)}
      </header>
      <div class="drawer-body">
        <div class="field"><label for="bot-pick">${h(tr('bot.select'))}</label>
          <select id="bot-pick" data-change="bot-pick">${S.ws.advisors.map(x => `<option value="${h(x.id)}" ${x.id === a.id ? 'selected' : ''}>${h(advName(x))} · ${h(x.handle)}</option>`).join('')}</select></div>
        <form class="stack" data-form="advisor" data-id="${h(a.id)}" novalidate>
          <div class="field"><label for="adv-name">${h(tr('bot.name'))}</label><input id="adv-name" name="name" value="${h(a.name)}" autocomplete="off" data-fresh="1"></div>
          <div class="field"><label for="adv-model">${h(tr('bot.model'))}</label><select id="adv-model" name="model">${MODELS.map(m => `<option value="${h(m)}" ${a.model === m ? 'selected' : ''}>${h(m)} · ${h(PROVIDERS[m])}</option>`).join('')}</select></div>
          <div class="field"><span class="label" id="effort-label">${h(tr('bot.effort'))}</span>
            <div class="seg" role="group" aria-labelledby="effort-label">${EFFORTS.map(e => `<button type="button" class="seg-btn" data-action="effort" data-id="${e}" aria-pressed="${a.effort === e}" title="${e}">${h(tr('effort.' + e))}</button>`).join('')}</div></div>
          <div class="field"><label for="adv-budget">${h(tr('bot.budget'))}</label><input id="adv-budget" name="budgetCapUsd" type="number" min="0" step="5" value="${h(a.budgetCapUsd ?? 100)}" data-fresh="1"></div>
          <div class="field"><label for="adv-persona">${h(tr('bot.persona'))}</label><textarea id="adv-persona" name="persona" rows="3" data-fresh="1">${h(a.persona || '')}</textarea></div>
        </form>
        <section><h3 class="sub-title">${h(tr('bot.commonSkills'))}</h3>
          <ul class="list">${S.ws.commonSkills.map(s => {
            const on = s.locked ? true : (a.commonSkillOverrides?.[s.id] ?? s.enabled);
            const sd = commonSkillDisplay(s);
            return `<li>${switchRow('adv-common', s.id, on, sd.name, s.locked ? tr('bot.commonLocked') : a.commonSkillOverrides?.[s.id] !== undefined ? tr('bot.commonOverridden') : tr('bot.commonInherited'), s.locked)}</li>`;
          }).join('')}</ul></section>
        <section><h3 class="sub-title">${h(tr('bot.roleSkills'))}</h3>
          <ul class="list">${(a.roleSkills || []).map(s => `<li>${switchRow('adv-role', s.id, s.enabled, s.name, s.desc)}</li>`).join('') || `<li class="empty-line">${h(tr('skills.roleEmpty'))}</li>`}</ul>
          <div class="field-row"><label class="vh" for="adv-skill-new">${h(tr('bot.newSkill'))}</label><input id="adv-skill-new" placeholder="${h(tr('bot.newSkill'))}" autocomplete="off" data-enter="adv-skill">
            <button type="button" class="btn" data-action="adv-skill-add">${icon('plus', 18)}<span>${h(tr('bot.addSkill'))}</span></button></div>
        </section>
        <details class="fold" data-keep="hire" ${S.open.has('hire') ? 'open' : ''}>
          <summary>${icon('plus', 18)}<span>${h(tr('bot.hire'))}</span>${icon('down', 18, 'chev')}</summary>
          <form class="stack" data-form="advisor-new" novalidate>
            <div class="field"><label for="na-id">${h(tr('bot.idLabel'))}</label><input id="na-id" name="id" autocomplete="off" placeholder="${h(tr('bot.idPh'))}" data-fresh="1"></div>
            <div class="field"><label for="na-name">${h(tr('bot.name'))}</label><input id="na-name" name="name" autocomplete="off" placeholder="${h(tr('bot.namePh'))}" data-fresh="1"></div>
            <div class="field"><label for="na-div">${h(tr('bot.divLabel'))}</label><select id="na-div" name="division">${divisions.map(d => `<option>${h(d)}</option>`).join('')}</select></div>
            <div class="field"><label for="na-report">${h(tr('bot.reportLabel'))}</label><select id="na-report" name="reportsTo">${S.ws.advisors.map(x => `<option value="${h(x.id)}" ${x.id === 'ceo' ? 'selected' : ''}>${h(advName(x))} · ${h(x.handle)}</option>`).join('')}</select></div>
            <div class="field"><label for="na-model">${h(tr('bot.model'))}</label><select id="na-model" name="model">${MODELS.map(m => `<option value="${h(m)}">${h(m)} · ${h(PROVIDERS[m])}</option>`).join('')}</select></div>
            <div class="field"><label for="na-effort">${h(tr('bot.effort'))}</label><select id="na-effort" name="effort">${EFFORTS.map(e => { const label = tr('effort.' + e); return `<option value="${e}" ${e === 'medium' ? 'selected' : ''}>${h(label)}${label.toLowerCase() === e ? '' : ` (${e})`}</option>`; }).join('')}</select></div>
            <div class="field"><label for="na-persona">${h(tr('bot.persona'))}</label><textarea id="na-persona" name="persona" rows="2" placeholder="${h(tr('bot.personaPh'))}" data-fresh="1"></textarea></div>
            <p class="field-error" id="na-error" hidden></p>
            <button type="submit" class="btn">${icon('plus', 18)}<span>${h(tr('bot.hireBtn'))}</span></button>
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
      <span class="org-top"><b>${h(advName(a))}</b><span class="meta">${h(a.handle)}</span></span>
      <span class="meta">${h(modelTag(a.model, a.effort))} · ${h(advSpec(a))}</span>
      <span class="meta">${h(tr('org.collab'))} ${(a.collaboratesWith || []).map(handleOf).map(h).join(' ')}</span>
    </button>
    ${kids(a.id).length ? `<ul class="org-tree">${kids(a.id).map(node).join('')}</ul>` : ''}
  </li>`;
  host.innerHTML = `
    <header class="drawer-head">
      <div><p class="meta">${h(tr('org.sub', { n: S.ws.advisors.length }))}</p><h2 id="layer-title">${h(tr('org.title'))}</h2></div>
      ${layerCloseBtn(host)}
    </header>
    <div class="drawer-body"><p class="org-root">${h(tr('org.boardRoot'))}</p><ul class="org-tree">${roots.map(node).join('')}</ul></div>`;
}

/* ───────────── Settings (Language + Detail Mode + 4-edge Dock + Theme + Density + Menu + App Font) ───────────── */
const segHtml = (action, list, cur, extra = () => '') => list.map(([id, label, ic]) =>
  `<button type="button" class="seg-btn" data-action="${action}" data-id="${id}" aria-pressed="${cur === id}" ${extra(id)}>${ic ? icon(ic, 18) : ''}<span>${h(label)}</span></button>`).join('');

function renderSettingsContent(host) {
  if (!host) return;
  const p = S.ws.prefs;
  const curLang = normalizeLang(p.lang);
  const langs = LANG_CHOICES.map(id => [id, LANG_LABELS[id]]);
  const detailModes = [['sidebar', tr('set.detail.sidebar')], ['popup', tr('set.detail.popup')], ['window', tr('set.detail.window')]];
  const docks = [['left', tr('set.dock.left'), 'dockLeft'], ['right', tr('set.dock.right'), 'dockRight'], ['bottom', tr('set.dock.bottom'), 'dockBottom'], ['top', tr('set.dock.top'), 'dockTop']];
  const forms = [['expanded', tr('set.form.expanded')], ['slim', tr('set.form.slim')], ['compact', tr('set.form.compact')]];
  const densities = [['cozy', tr('set.density.cozy')], ['standard', tr('set.density.standard')], ['dense', tr('set.density.dense')]];
  preserve(host, () => {
    host.innerHTML = `
      <header class="drawer-head">
        <div><p class="meta">${h(tr('set.liveSaveSub'))}</p><h2 id="settings-title">${h(tr('set.title'))}</h2></div>
        ${layerCloseBtn(host, tr('set.closeAria'))}
      </header>
      <div class="drawer-body">
        <section class="set" aria-labelledby="set-theme"><h3 class="sub-title" id="set-theme">${h(tr('set.theme'))}</h3>
          <div class="themes" role="group" aria-labelledby="set-theme">${PREF_CHOICES.theme.map(id => `
            <button type="button" data-action="theme" data-id="${id}" aria-pressed="${p.theme === id}">
              <span class="swatch swatch-${id}" aria-hidden="true">${icon('check', 14)}</span>
              ${h(tr('set.theme.' + id))}
            </button>`).join('')}</div></section>
        <section class="set" aria-labelledby="set-lang"><h3 class="sub-title" id="set-lang">${h(tr('set.lang'))}</h3>
          <div class="seg" role="group" aria-labelledby="set-lang">${segHtml('lang', langs, curLang, id => `data-testid="lang-${id}"`)}</div>
          <p class="set-note">${h(tr('set.langNote'))}</p></section>
        <section class="set" aria-labelledby="set-detail"><h3 class="sub-title" id="set-detail">${h(tr('set.detailMode'))}</h3>
          <div class="seg" role="group" aria-labelledby="set-detail">${segHtml('detail-mode', detailModes, p.detailMode, id => `data-testid="detail-mode-${id}"`)}</div>
          <p class="set-note">${h(tr('set.detailNote'))}</p></section>
        <section class="set" aria-labelledby="set-dock"><h3 class="sub-title" id="set-dock">${h(tr('set.dock'))}</h3>
          <div class="seg seg-4" role="group" aria-labelledby="set-dock">${segHtml('dock', docks, p.dock, id => `data-testid="nav-pos-${id}"`)}</div>
          <p class="set-note">${h(tr('set.dockNote'))}</p></section>
        <section class="set" aria-labelledby="set-form"><h3 class="sub-title" id="set-form">${h(tr('set.form'))}</h3>
          <div class="seg" role="group" aria-labelledby="set-form">${segHtml('form', forms, p.form)}</div></section>
        <section class="set" aria-labelledby="set-density"><h3 class="sub-title" id="set-density">${h(tr('set.density'))}</h3>
          <div class="seg" role="group" aria-labelledby="set-density">${segHtml('density', densities, p.density)}</div></section>
        ${IN_APP && S.appState.fonts?.length ? `<section class="set" aria-labelledby="set-app-view"><h3 class="sub-title" id="set-app-view">${h(tr('set.appText'))}</h3>
          <div class="size-row">
            <button type="button" class="btn" data-action="app-size" data-id="-10">${h(tr('set.sizeSmall'))}</button>
            <span class="mono">${S.appState.size}%</span>
            <button type="button" class="btn" data-action="app-size" data-id="10">${h(tr('set.sizeLarge'))}</button>
          </div>
          <div class="field"><label for="app-font">${h(tr('set.fontLabel'))}</label>
            <select id="app-font" data-change="app-font"><option value="">${h(tr('set.fontDefault'))}</option>${S.appState.fonts.map(f => `<option value="${h(f.file)}" ${S.appState.font === f.file ? 'selected' : ''}>${h(f.name)}</option>`).join('')}</select>
          </div></section>` : ''}
        ${local.settings()}
        ${parallelSettingsHtml()}
        ${judgePolicySettingsHtml()}
        ${factoryFlagsSettingsHtml()}
        <section class="set" aria-labelledby="set-menu"><h3 class="sub-title" id="set-menu">${h(tr('set.menuOrder'))}</h3>
          <ol class="list">${p.menuOrder.map((id, i, arr) => {
            const hidden = p.menuHidden.includes(id);
            const pinned = PINNED_MENUS.includes(id);
            const mLabel = menuLabel(id);
            return `<li class="li menu-row${hidden ? ' is-off' : ''}"><span class="li-main"><span>${h(mLabel)}</span>${pinned ? `<span class="meta">${h(tr('set.pinned'))}</span>` : hidden ? `<span class="meta">${h(tr('set.hidden'))}</span>` : ''}</span>
              <span class="menu-actions">
                <button type="button" class="icon-btn" data-action="menu-up" data-id="${id}" aria-label="${h(tr('set.menuUp', { name: mLabel }))}" ${i === 0 ? 'aria-disabled="true"' : ''}>${icon('up', 18)}</button>
                <button type="button" class="icon-btn" data-action="menu-down" data-id="${id}" aria-label="${h(tr('set.menuDown', { name: mLabel }))}" ${i === arr.length - 1 ? 'aria-disabled="true"' : ''}>${icon('down', 18)}</button>
                <button type="button" class="icon-btn" data-action="menu-vis" data-id="${id}" aria-pressed="${!hidden}" aria-label="${h(hidden ? tr('set.menuShow', { name: mLabel }) : tr('set.menuHide', { name: mLabel }))}" ${pinned ? 'aria-disabled="true"' : ''}>${icon(hidden ? 'eyeOff' : 'eye', 18)}</button>
              </span></li>`;
          }).join('')}</ol>
          <button type="button" class="btn btn-quiet" data-action="menu-reset">${icon('rotate', 18)}<span>${h(tr('set.reset'))}</span></button>
        </section>
        <a class="legacy-link" href="/legacy#t=${encodeURIComponent(AUTH_TOKEN)}">${h(tr('set.legacy'))}</a>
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

async function handleGoalApprove(goalId) {
  const goal = goalById(goalId);
  if (!goal || goal.stage !== 'prototype_gate') return;
  const note = $(`#goal-fb-${CSS.escape(goalId)}`)?.value?.trim() || '';
  approvePrototypeAndLaunch(goal, note);
  if (goal.itemId) {
    const it = itemById(goal.itemId);
    if (it) {
      try {
        const out = await api('/api/item', { method: 'POST', body: { op: 'reply', id: it.id, version: it.version, text: tr('toast.goalApprovedReply', { rev: goal.revision, note: note ? ` (${note})` : '' }) } });
        applyPayload(out);
      } catch { /* ignore */ }
    }
  }
  appendGoalRoomMessage({ advisorId: 'it', handoffTo: 'qa', text: tr('toast.goalApprovedMsg', { rev: goal.revision }) });
  persistWorkspace(true);
  renderAll();
  toast(tr('toast.goalApproved'));
}

async function handleGoalRevise(goalId, feedback) {
  const goal = goalById(goalId);
  if (!goal || goal.stage !== 'prototype_gate') return;
  const text = String(feedback || '').trim() || tr('toast.goalReviseDefault');
  requestPrototypeRevision(goal, text);
  appendGoalRoomMessage({ advisorId: 'design', handoffTo: 'proto', text: tr('toast.goalReviseMsg', { rev: goal.revision, text }) });
  persistWorkspace(true);
  renderAll();
  toast(tr('toast.goalReviseStarted', { rev: goal.revision }));
}

/* ───────────── Mutations against Real sdlc-kit Server ───────────── */
async function submitDecompose(raw, { clearInput = false, project } = {}) {
  const text = String(raw || '').trim();
  const err = $('#decompose-error');
  if (!text) {
    if (err) { err.hidden = false; err.textContent = tr('toast.decomposeEmpty'); }
    $('#decompose-input')?.focus();
    return;
  }
  const select = $('#composer-project');
  const chosenProject = project !== undefined ? String(project || '').trim() : (select ? select.value : defaultProjectPath());
  try {
    const res = await api('/api/items', { method: 'POST', body: { text, ...(chosenProject ? { project: chosenProject } : {}), top: true } });
    if (clearInput) {
      const input = $('#decompose-input');
      if (input) input.value = '';
      S.carriedDrafts.add = '';
    }
    applyPayload(res);
    S.ws.prefs.defaultProject = chosenProject || '__none__';
    persistWorkspace(true);
    const createdId = typeof res?.createdId === 'string' ? res.createdId : '';
    const created = (createdId && itemById(createdId)) || S.items.find(it => !it.done && it.title === text) || S.items[0];
    if (created) {
      S.board.newIds.add(created.id);
      setTimeout(() => { S.board.newIds.delete(created.id); if (S.tab === 'board') renderBoard(); }, 2000);
      const canRun = Boolean(findLiveJudgeItem(S.items) && isJobRunnable('todo-worker', normalizeFeedJobs(S.feed)['todo-worker']));
      toast(tr('toast.taskAddedQueue'), canRun
        ? { label: tr('toast.taskAddedRunNow'), run: () => { const fake = { dataset: { id: 'todo-worker' } }; void ACTIONS['job-run'](fake); } }
        : { label: tr('toast.taskAddedOpen'), run: () => openDetailLayer('task', created.id) });
    }
    if (clearInput) S.board.composer = false;
    if (S.tab !== 'board') setTab('board'); else renderBoard();
    tellUnsent();
  } catch (e) {
    toast(tr('toast.taskAddFail', { err: e.message }));
  }
}

async function sendItemOp(op, item, extra = {}) {
  const out = await api('/api/item', { method: 'POST', body: { op, id: item.id, version: item.version, ...extra } });
  applyPayload(out);
  reportPrototypeLaunchFailure(item, out.launch);
  return out;
}

// render: draw the card again once loaded even outside the AI tab (the suggestion box reads the saved conversation).
async function ensureAsk(itemId, { render = false } = {}) {
  const entry = S.asks.get(itemId) || { loaded: false, loading: false, streaming: false, engines: [], engine: '', messages: [], text: '', step: null, error: '', abort: null };
  if (entry.loaded) return entry;
  // A second caller (a question typed while the check runs) waits for that check instead of reading a half-loaded entry.
  if (entry.loading && entry.pending) return entry.pending;
  entry.loading = true;
  S.asks.set(itemId, entry);
  entry.pending = loadAsk(itemId, entry, render);
  return entry.pending;
}
async function loadAsk(itemId, entry, render) {
  try {
    const info = await api(`/api/ask?id=${encodeURIComponent(itemId)}`);
    entry.loaded = true;
    entry.engines = Array.isArray(info.engines) ? info.engines : [];
    entry.engine = info.engine || entry.engines[0]?.id || '';
    entry.off = typeof info.off === 'string' ? info.off : '';
    entry.offDetail = typeof info.error === 'string' ? info.error : '';
    entry.loadError = '';
    if (!entry.streaming && Array.isArray(info.messages)) entry.messages = info.messages;
  } catch (err) {
    // A failed check replaces what an earlier one said.
    entry.loaded = true;
    entry.engines = [];
    entry.off = '';
    entry.offDetail = '';
    entry.loadError = err.message;
  } finally {
    entry.loading = false;
    entry.pending = null;
    S.asks.set(itemId, entry);
    if (S.tab === 'inbox' && S.inbox.id === itemId && (S.inbox.mode === 'ask' || render)) renderInbox();
  }
  return entry;
}

async function askAi(item, question) {
  const entry = await ensureAsk(item.id);
  if (entry.streaming) return false;
  if (aiLink(entry).state !== 'ready') { renderInbox(); return false; }
  const engine = entry.engine || entry.engines[0].id;
  entry.messages = [...(entry.messages || []), { role: 'you', text: question }];
  entry.lastAsked = question;
  entry.streaming = true;
  tellUnsent();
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
      body: JSON.stringify({ id: item.id, engine, text: question, lang: L(), detail: S.inbox.dev ? 'dev' : 'plain' }),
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
    tellUnsent();
  }
}

/* ───────────── Master Render ───────────── */
let prototypeView;
let wikiView = null;
let fullqaView = null;

function prototypeRevisionOf(item) {
  return item?.sdlc?.slug?.match(/^prototype-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/)?.[1] || '';
}

// Notes saved by earlier versions start with the worker's model name, so any one leading word is accepted.
const WORKER_NOTE = /^(?:\S+ )?prototype worker (?:failed — ([^]*)|restarted)$/i;

function prototypeWorkerNotice(item) {
  if (item.done || !prototypeRevisionOf(item)) return '';
  const status = S.prototypeStatus.get(item.id);
  const event = item.events?.findLast(entry => entry.who === 'agent' && WORKER_NOTE.test(entry.what));
  const eventError = event?.what.match(WORKER_NOTE)[1] || '';
  const detail = status?.version === item.version && status.error !== undefined ? status.error : eventError;
  const canResume = status?.version === item.version && status.canResume;
  if (!detail && !canResume) return '';
  const retrying = S.prototypeRetries.has(item.id);
  const action = retrying ? 'task.prototypeWorkerRetrying' : detail ? 'task.prototypeWorkerRetry' : 'task.prototypeWorkerResume';
  return `<section class="callout">
    <p class="callout-kicker">${h(tr(detail ? 'task.prototypeWorkerFailed' : 'task.prototypeWorkerReady'))}</p>
    ${detail ? `<p class="callout-text" role="status">${h(detail)}</p>` : ''}
    <button type="button" class="btn" data-action="retry-prototype" data-id="${h(item.id)}" ${retrying ? 'disabled' : ''}>${h(tr(action))}</button>
  </section>`;
}

async function ensurePrototypeStatus(item) {
  const id = prototypeRevisionOf(item);
  if (!id || item.done || S.prototypeStatus.get(item.id)?.version === item.version) return;
  const status = { version: item.version };
  S.prototypeStatus.set(item.id, status);
  try {
    const { draft } = await api('/api/prototypes', { method: 'POST', body: { op: 'get', id } });
    if (draft.itemId === item.id) {
      status.error = draft.launchError || '';
      status.canResume = Boolean(draft.canResume);
    }
  } catch {
    // Board events still expose recorded failures if the saved draft is unavailable.
  }
  if (S.prototypeStatus.get(item.id) !== status) return;
  if (S.tab === 'inbox' && S.inbox.id === item.id) renderDecisionDetail(itemById(item.id));
  if ((WINDOW_KIND === 'task' && WINDOW_ID === item.id) || S.layer.id === item.id) renderOpenDetail();
}

function reportPrototypeLaunchFailure(item, launch) {
  if (!prototypeRevisionOf(item) || !launch?.startsWith('failed:')) return;
  const current = itemById(item.id) || item;
  const detail = launch.slice('failed:'.length).trim();
  S.prototypeStatus.set(item.id, { version: current.version, error: detail });
  toast(`${tr('task.prototypeWorkerFailed')} ${detail}`, { label: tr('inbox.openTask'), run: () => openDetailLayer('task', item.id) });
  renderAll();
}

async function retryPrototype(item) {
  const id = prototypeRevisionOf(item);
  if (!id || item.done || S.prototypeRetries.has(item.id)) return;
  S.prototypeRetries.add(item.id);
  renderAll();
  try {
    const out = await api('/api/prototypes', { method: 'POST', body: { op: 'implement', id } });
    S.prototypeStatus.delete(item.id);
    applyPayload(await api('/api/items'));
    if (out.launch?.startsWith('failed:')) reportPrototypeLaunchFailure(item, out.launch);
    else toast(tr(['started', 'running'].includes(out.launch) ? 'task.prototypeWorkerRunning' : 'task.prototypeWorkerQueued'));
  } catch (error) {
    toast(`${tr('task.prototypeWorkerRetryError')} ${error.message}`);
  } finally {
    S.prototypeRetries.delete(item.id);
    renderAll();
  }
}

function jiraPrototypeSources() {
  return S.items.flatMap(item => {
    const link = ticketInfoOf(item);
    if (!link || !(ticketOf(item) || /\/browse\/[A-Z][A-Z0-9]+-\d+/.test(link.url))) return [];
    return [{
      id: item.id,
      label: `${link.label} · ${item.title}`,
      ticket: link.label,
      reference: link.url,
      project: isProjectPath(item.project) ? item.project : '',
      fields: [item.title, ...(item.notes || [])],
      hasBrief: Boolean(item.brief),
      version: item.version,
    }];
  });
}

function advisorPrototypeSources() {
  return [
    ...S.ws.rooms.map(room => ({ id: `room:${room.id}`, label: roomDisplay(room).name })),
    ...S.ws.advisors.map(advisor => ({ id: `dm:${advisor.id}`, label: advName(advisor) })),
  ];
}

async function revealPrototypeItem(id) {
  if (!itemById(id)) applyPayload(await api('/api/items'));
  if (!itemById(id)) return false;
  if (S.tab !== 'prototypes') return true;
  S.board.phaseFilter = 'all';
  setTab('board');
  const card = $(`#panel-board [data-action="open-task"][data-id="${CSS.escape(id)}"]`);
  for (let parent = card?.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  card?.focus();
  openDetailLayer('task', id);
  return true;
}

// Defer both the stylesheet and the module. One in-flight request per panel, including SSE repaints.
const panelImports = {
  prototypes: () => import('./prototypes.js'),
  wiki: () => import('./wiki.js'),
  fullqa: () => import('./fullqa.js'),
};
const readyPanels = new Map(), loadingPanels = new Set();
function loadPanel(name) {
  if (loadingPanels.has(name)) return;
  loadingPanels.add(name);
  const panel = $('#panel-' + name);
  panel.innerHTML = `<p role="status">${h(menuLabel(name))}…</p>`;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/workspace/' + name + '.css';
  const styleReady = new Promise((resolve, reject) => { css.onload = resolve; css.onerror = reject; });
  document.head.append(css);
  Promise.all([panelImports[name](), styleReady]).then(([module]) => {
    readyPanels.set(name, module);
    if (S.tab !== name) return;
    renderCurrentPanel();
    const view = { prototypes: prototypeView, wiki: wikiView, fullqa: fullqaView }[name];
    void view?.refresh();
  }).catch(() => {
    css.remove();
    readyPanels.delete(name);
    panel.innerHTML = `<p role="alert">${h(tr('err.generic'))}</p><button type="button" class="btn" data-action="tab" data-id="${name}">${h(menuLabel(name))}</button>`;
  }).finally(() => loadingPanels.delete(name));
}

function renderCurrentPanel() {
  if (WINDOW_KIND) { renderOpenDetail(); return; }
  if (Object.hasOwn(panelImports, S.tab) && !readyPanels.has(S.tab)) { loadPanel(S.tab); return; }
  const { createPrototypeView, createWikiView, createFullqaView } = readyPanels.get(S.tab) || {};
  if (S.tab === 'inbox') renderInbox();
  else if (S.tab === 'board') renderBoard();
  else if (S.tab === 'advisors') renderAdvisors();
  else if (S.tab === 'prototypes') {
    prototypeView ||= createPrototypeView($('#panel-prototypes'), {
      api, h, icon, viewHead, jiraSources: jiraPrototypeSources, advisorSources: advisorPrototypeSources,
      advisorName: id => advName(advisorById(id)), revealItem: revealPrototypeItem,
    });
    prototypeView.render(L());
  }
  else if (S.tab === 'wiki') {
    wikiView ||= createWikiView($('#panel-wiki'), {
      api, h, icon, viewHead, renderMarkdown, addCopyButtons, toast, copyText: copyCommandText, authToken: () => AUTH_TOKEN,
    });
    wikiView.render(L());
  }
  else if (S.tab === 'fullqa') {
    fullqaView ||= createFullqaView($('#panel-fullqa'), {
      api, h, icon, viewHead, toast, tr,
    });
    fullqaView.render(L());
  }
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
  reconcileInboxSelection();
  renderNav();
  renderTopBanners();
  renderCurrentPanel();
  applyCarriedToDom();
  renderOpenDetail();
  tellUnsent();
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
    watchHost();
  },
  'open-settings-parallel': () => {
    if (WINDOW_KIND === 'settings') { $('#set-parallel-title')?.focus(); return; }
    const dlg = $('#settings');
    if (!dlg) return;
    renderSettingsContent(dlg);
    openLayer(dlg);
    const head = dlg.querySelector('#set-parallel-title');
    head?.scrollIntoView({ block: 'start' });
    head?.focus({ preventScroll: true });
    watchHost();
  },
  'lanes-set': el => setMaxLanes(Number(el.dataset.id)),
  'lanes-apply-recommended': () => { if (S.host) return setMaxLanes(S.host.recommendedLanes); },
  'host-refresh': () => refreshHost({ manual: true }),
  'close-layer': el => closeLayer(el.closest('dialog')),
  'skip-main': () => { $('#main')?.focus(); },
  'open-ticket': (el, e) => { e.preventDefault(); openTicket(el.dataset.url || el.getAttribute('href')); },
  'open-task': el => openDetailLayer('task', el.dataset.id),
  'retry-prototype': el => { const item = itemById(el.dataset.id); if (item) void retryPrototype(item); },
  'open-bot': el => openDetailLayer('bot', el.dataset.id || S.chat.advisorId),
  'open-org': () => openDetailLayer('org', ''),

  lang: el => {
    const code = normalizeLang(el.dataset.id);
    S.ws.prefs.lang = code;
    persistWorkspace(true);
    renderAll();
    toast(tr('toast.langChanged', { name: LANG_LABELS[code] }));
  },
  'detail-mode': el => { S.ws.prefs.detailMode = el.dataset.id; persistWorkspace(true); renderSettingsHost(); },
  dock: el => { S.ws.prefs.dock = el.dataset.id; persistWorkspace(true); renderNav(); renderSettingsHost(); },
  form: el => { S.ws.prefs.form = el.dataset.id; persistWorkspace(true); renderNav(); renderSettingsHost(); },
  theme: el => {
    const theme = el.dataset.id;
    if (!PREF_CHOICES.theme.includes(theme) || S.ws.prefs.theme === theme) return;
    S.ws.prefs.theme = theme;
    for (const button of el.parentElement.querySelectorAll('[data-action="theme"]'))
      button.setAttribute('aria-pressed', String(button.dataset.id === theme));
    persistWorkspace(true);
  },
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
    S.board.kanbanGroup = S.ws.prefs.kanbanGroup;
    persistWorkspace(true); renderAll();
    toast(tr('toast.settingsReset'));
  },

  /* Decision Inbox */
  'peer-reply': async el => { await sendPeerReply(el.dataset.id, el.dataset.opt); },
  'dispute-assumption': el => {
    if (el.dataset.input === 'inbox-reply-input' && !$('#inbox-reply-input')) { stashInboxDrafts(true); S.inbox.mode = 'reply'; renderInbox(); }
    const input = $(`#${el.dataset.input}`);
    if (!input) return;
    // Added after what is already typed, so a draft or an earlier assumption stays.
    const said = tr('inbox.notTrueReply', { text: el.dataset.text });
    input.value = input.value.trim() ? `${input.value.trimEnd()} ${said}` : said;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  },
  'select-decision': el => {
    const switched = el.dataset.id !== S.inbox.id;
    if (switched) stashInboxDrafts(true);
    S.inbox.id = el.dataset.id;
    S.inbox.composerLine = null;
    // Another computer's item (peers.mjs) has no ticket or artifact here.
    const it = itemById(el.dataset.id);
    if (it) {
      const ti = ticketInfoOf(it);
      if (ti) followTicket(ti.url);
      ensureArtifact(el.dataset.id);
    } else if (switched && $('#peer-reply-input')) $('#peer-reply-input').value = '';
    renderInbox();
    // Only a different decision brings its question into view; re-clicking the current one keeps the scroll.
    if (switched) $('#decision-q')?.scrollIntoView({ block: 'nearest' });
  },
  'goto-decision': el => {
    if (el.dataset.id !== S.inbox.id) stashInboxDrafts(true);
    S.inbox.id = el.dataset.id;
    S.inbox.composerLine = null;
    closeLayer(activeDetailDialog());
    setTab('inbox');
    $('#decision-q')?.focus({ preventScroll: true });
  },
  'dev-toggle': () => { S.inbox.dev = !S.inbox.dev; renderInbox(); },
  'ev-tab': el => {
    S.inbox.tab = el.dataset.id;
    S.inbox.composerLine = null;
    renderInbox(); // preserve() keeps #main and the clicked tab where they were
  },
  'open-lightbox': el => openEvidenceLightbox(lightboxItemsFrom(el), Number(el.dataset.evIdx) || 0),
  'lightbox-prev': () => lightboxStep(-1),
  'lightbox-next': () => lightboxStep(1),
  'lightbox-jump': el => {
    const i = Number(el.dataset.evIdx);
    if (!Number.isInteger(i) || i === S.lightbox.index || !S.lightbox.items[i]) return;
    S.lightbox.index = i;
    S.lightbox.zoom = false;
    renderLightbox();
    $(`#lightbox-dialog .lightbox-pill[data-ev-idx="${i}"]`)?.focus({ preventScroll: true });
  },
  'lightbox-zoom': () => lightboxToggleZoom(),
  'inbox-mode': el => {
    if (el.dataset.id !== S.inbox.mode) stashInboxDrafts(true);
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
      reportPrototypeLaunchFailure(item, out.launch);
      toast(tr('toast.approved'));
    } catch (err) { toast(tr('toast.approveFail', { err: err.message })); }
  },
  'ai-recheck': el => {
    const entry = S.asks.get(el.dataset.id);
    if (!entry || entry.loading || entry.streaming) return;
    entry.loaded = false;
    void ensureAsk(el.dataset.id, { render: true });
    renderInbox();
  },
  'ask-suggestion': el => {
    const item = itemById(el.dataset.id);
    if (!item || S.asks.get(item.id)?.streaming) return;
    void askAi(item, suggestionPrompt(L(), item.choices, item.waiting));
  },
  'edit-suggestion': el => {
    const text = el.dataset.text || '';
    if (S.inbox.mode !== 'reply') { S.inbox.mode = 'reply'; renderInbox(); }
    const input = $('#inbox-reply-input');
    if (!input) return;
    input.value = text;
    input.focus({ preventScroll: false });
    input.setSelectionRange?.(text.length, text.length);
  },
  'pick-choice': async el => {
    const item = itemById(el.dataset.id);
    if (!item) return;
    try {
      await sendItemOp('reply', item, { text: el.dataset.opt });
      toast(tr('toast.choiceSent', { opt: el.dataset.opt }));
    } catch (err) { toast(tr('toast.choiceFail', { err: err.message })); }
  },
  'fix-item': async el => {
    const item = itemById(el.dataset.id);
    if (!item) return;
    try {
      const out = await sendItemOp('fix', item);
      if (!out.launch?.startsWith('failed:')) toast(tr('toast.fixSent', { launch: out.launch ? ` (${out.launch})` : '' }));
    } catch (err) { toast(tr('toast.fixFail', { err: err.message })); }
  },
  'hold-item': el => {
    const id = el.dataset.id;
    if (!S.ws.heldItemIds.includes(id)) S.ws.heldItemIds.push(id);
    persistWorkspace(true); renderAll();
    toast(tr('toast.held'), { label: tr('undo'), run: () => { S.ws.heldItemIds = S.ws.heldItemIds.filter(x => x !== id); persistWorkspace(true); renderAll(); } });
  },
  'unhold-item': el => {
    S.ws.heldItemIds = S.ws.heldItemIds.filter(x => x !== el.dataset.id);
    S.inbox.id = el.dataset.id;
    persistWorkspace(true); renderAll();
  },
  'copy-cmd': el => { void copyCommandText(el.dataset.cmd || ''); },
  'copy-draft': async el => {
    const ok = await copyCommandText(el.dataset.draft || '', { silent: true });
    toast(ok ? tr('inbox.draftCopied') : tr('toast.copyBlocked'));
  },
  'delegate-message': async el => {
    const item = itemById(el.dataset.id);
    if (!item) return;
    const text = tr('inbox.delegateMsgReply', { recipient: el.dataset.recipient || '', channel: el.dataset.channel || 'Teams' });
    try {
      await sendItemOp('reply', item, { text });
      toast(tr('toast.choiceSent', { opt: tr('inbox.delegateMsgBtn') }));
    } catch (err) { toast(tr('toast.choiceFail', { err: err.message })); }
  },
  'open-terminal': el => {
    const cmd = el.dataset.cmd || '';
    if (!cmd) return;
    if (window.todoApp?.openTerminal && S.appState.terminal) {
      window.todoApp.openTerminal(el.dataset.id, cmd).then(async ok => {
        if (ok) { toast(tr('cmd.terminalSent')); return; }
        const copied = await copyCommandText(cmd, { silent: true });
        toast(copied ? tr('cmd.terminalUnsupported') : tr('toast.copyBlocked'));
      }).catch(err => {
        const msg = String(err?.message || err || '');
        toast(msg === 'changed' ? tr('cmd.terminalChanged') : tr('cmd.terminalFailed', { err: msg }));
      });
    } else {
      void copyCommandText(cmd, { silent: true }).then(copied => {
        toast(copied ? tr('cmd.terminalUnsupported') : tr('toast.copyBlocked'));
      });
    }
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
      toast(out.exec?.exitCode === 0 ? tr('cmd.execOk') : tr('cmd.execCode', { code: out.exec?.exitCode ?? 'err' }));
    } catch (err) { toast(tr('cmd.execFail', { err: err.message })); }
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
    try { await navigator.clipboard.writeText(text); toast(tr('toast.feedbackCopied')); }
    catch { toast(tr('toast.copyBlocked')); }
  },
  'send-annotations': async el => {
    const item = itemById(el.dataset.id);
    const anns = S.ws.annotationsByItemId[el.dataset.id] || [];
    if (!item || !anns.length) return;
    const art = S.artifacts.get(item.id)?.data;
    const lines = art?.markdown ? parseDoc(art.markdown) : [];
    const oneLine = replyLine({ file: art?.file, sha: art?.sha, lines, annotations: anns, lang: L() });
    const goal = goalForItem(item.id);
    if (goal && goal.stage === 'prototype_gate') {
      await handleGoalRevise(goal.id, oneLine);
      return;
    }
    try {
      await sendItemOp('reply', item, { text: oneLine });
      toast(tr('toast.annotationsSent', { n: anns.length }));
    } catch (err) { toast(err.message); }
  },

  /* Board & Task Detail */
  'phase-filter': el => {
    const id = el.dataset.id || 'all';
    S.board.phaseFilter = S.board.phaseFilter === id ? 'all' : id;
    renderBoard();
  },
  'kanban-group': el => {
    S.board.kanbanGroup = el.dataset.id === 'stage' ? 'stage' : 'status';
    S.ws.prefs.kanbanGroup = S.board.kanbanGroup;
    persistWorkspace(true);
    renderBoard();
  },
  'new-task': () => {
    S.board.composer = !S.board.composer;
    renderBoard();
    if (S.board.composer) $('#decompose-input')?.focus();
    tellUnsent();
  },
  preset: el => {
    const input = $('#decompose-input');
    if (input) input.value = activePresets()[Number(el.dataset.id)] || '';
    submitDecompose(input?.value || '', { clearInput: true });
  },
  'select-sub': el => { S.layer.subId = el.dataset.id; renderOpenDetail(); },
  'sub-pause': el => mutateSub(el.dataset.id, s => { s.status = 'paused'; s.logTail.push(tr('toast.subPausedLog', { at: timeShort() })); }),
  'sub-resume': el => mutateSub(el.dataset.id, s => { s.status = 'working'; s.logTail.push(tr('toast.subResumedLog', { at: timeShort() })); }),
  'sub-advance': el => {
    const itemId = WINDOW_KIND === 'task' ? WINDOW_ID : S.layer.id;
    const goal = goalForItem(itemId);
    if (goal) return;
    mutateSub(el.dataset.id, (s, list) => {
      s.status = 'done'; s.stepRatio = '3/3'; s.currentStep = tr('toast.subDoneStep');
      s.logTail.push(tr('toast.subDoneLog', { at: timeShort() }));
      const next = list.find(x => x.status === 'queued');
      if (next) { next.status = 'working'; next.stepRatio = '1/3'; next.currentStep = tr('toast.subWorkingStep', { title: next.title }); S.layer.subId = next.id; }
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
    if (it) { try { await sendItemOp(it.done ? 'undone' : 'done', it); toast(it.done ? tr('toast.reopened') : tr('toast.markedDone')); } catch (e) { toast(e.message); } }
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
      toast(tr('toast.deleted'));
    } catch (e) { toast(e.message); }
  },

  /* Advisors & #목표 Full Auto */
  room: el => { S.chat.room = el.dataset.id; S.chat.dm = null; const r = roomById(el.dataset.id); if (r) r.unread = 0; renderOpenDetail(); },
  dm: el => { S.chat.dm = el.dataset.id; S.chat.advisorId = el.dataset.id; renderOpenDetail(); },
  'open-advice': el => {
    const id = el.dataset.id;
    if (!id) return;
    closeLayer(activeDetailDialog());
    S.briefs.selected = id;
    S.briefs.pane = 'reader';
    if (!WINDOW_KIND && S.tab !== 'advisors') setTab('advisors');
    if (!S.briefs.loaded && !S.briefs.loading) void loadBriefs();
    else renderAdvisors();
    $('#advb-reader')?.focus({ preventScroll: true });
  },
  'open-adv-settings': () => { openLayerDialog('drawer', 'adv-settings'); if (!S.briefs.loading) void loadBriefs(); },
  'open-adv-goals': () => {
    void local.refresh();
    openLayerDialog('drawer', 'adv-goals');
  },
  'open-adv-ask': () => { openLayerDialog('sheet', 'adv-ask'); $('#chat-input')?.focus(); },
  'advb-reload': () => { S.briefs.error = ''; renderAdvisors(); void loadBriefs(); },
  'advb-auto': async () => {
    const d = briefData();
    if (!d) return;
    const on = !d.config.enabled;
    if (await configBriefs({ enabled: on })) toast(tr(on ? 'advb.toastAutoOn' : 'advb.toastAutoOff'));
  },
  'advb-schedule': el => { if (BRIEF_SCHEDULES.includes(el.dataset.id)) void configBriefs({ schedule: el.dataset.id }); },
  'advb-mode': el => void configBriefs({ advisorMode: el.dataset.id === 'custom' ? 'custom' : 'all' }),
  'advb-pick': el => {
    const d = briefData();
    if (!d) return;
    const known = new Set(S.ws.advisors.map(a => a.id));
    const now = d.config.selectedAdvisors.filter(id => known.has(id));
    const next = now.includes(el.dataset.id) ? now.filter(id => id !== el.dataset.id) : [...now, el.dataset.id];
    if (!next.length) { toast(tr('advb.set.keepOne')); return; }
    void configBriefs({ selectedAdvisors: next });
  },
  'advb-source': el => {
    const d = briefData();
    if (!d || !BRIEF_SOURCES.includes(el.dataset.id)) return;
    void configBriefs({ sources: { [el.dataset.id]: !d.config.sources[el.dataset.id] } });
  },
  'advb-project': el => {
    const d = briefData();
    if (!d) return;
    const paths = d.projects.map(p => p.path);
    const on = d.config.enabledProjects.length ? paths.filter(p => d.config.enabledProjects.includes(p) || d.config.enabledProjects.includes(d.projects.find(x => x.path === p)?.name)) : paths;
    const next = on.includes(el.dataset.id) ? on.filter(p => p !== el.dataset.id) : [...on, el.dataset.id];
    // An empty list means "every project", so the last project cannot be turned off here.
    if (!next.length) { toast(tr('advb.src.keepOne')); return; }
    void configBriefs({ enabledProjects: next.length === paths.length ? [] : next });
  },
  'advb-scan': () => void runBriefScan(),
  'advb-scan-stop': () => { S.briefs.scanAbort?.abort(); },
  'advb-select': el => {
    selectAdvice(el.dataset.id);
    if (isNarrowDesk()) $('#advb-reader')?.focus();
  },
  'advb-roster': el => {
    const first = adviceOrder().find(id => adviceById(id)?.advisorId === el.dataset.id);
    if (!first) return;
    selectAdvice(first);
    if (isNarrowDesk()) $('#advb-reader')?.focus();
    else $(`#panel-advisors .adv-row[data-id="${CSS.escape(first)}"]`)?.scrollIntoView({ block: 'nearest' });
  },
  'advb-back': () => {
    S.briefs.pane = 'list';
    renderAdvisors();
    const row = $(`#panel-advisors .adv-row[data-id="${CSS.escape(S.briefs.selected)}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'center' });
  },
  'advb-todo': el => void addAdviceToTodo(el.dataset.id),
  'advb-resolve': el => void moveAdviceAside(el.dataset.id, 'resolve'),
  'advb-snooze': el => void moveAdviceAside(el.dataset.id, 'snooze'),
  'advb-unsnooze': el => void updateAdvice(el.dataset.id, 'unsnooze'),
  'advb-reopen': el => { S.briefs.selected = el.dataset.id; void updateAdvice(el.dataset.id, 'reopen'); },
  'advb-follow': el => {
    const st = followState(el.dataset.id);
    if (st.sending) return;
    st.open = !st.open;
    renderAdvisors();
    if (st.open) document.getElementById(`advb-fu-in-${el.dataset.id}`)?.focus();
  },
  'advb-follow-stop': el => { followState(el.dataset.id).abort?.abort(); },
  'advb-follow-retry': el => {
    const st = followState(el.dataset.id);
    if (st.lastQ && !st.sending) void sendAdviceFollow(el.dataset.id, st.lastQ);
  },
  'advb-evidence': el => void openAdviceEvidence(el.dataset.id, Number(el.dataset.opt)),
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
      toast(tr('toast.resetSession'));
    } catch (err) {
      toast(err.message);
    }
  },
  'more-tools': () => openLayerDialog('sheet', 'more-tools'),
  'show-tool': async el => { await closeLayer(activeDetailDialog()); setTab(el.dataset.id); },
  'factory-config': async () => {
    await local.load();
    if (!$('#settings')?.open) ACTIONS['open-settings']();
    $('#factory-settings')?.scrollIntoView();
  },
  'factory-refresh': () => local.refresh(),
  'metrics-refresh': () => local.reloadMetrics(),
  'project-connect': el => local.project('project-connect',el),
  'project-cancel': el => local.project('project-cancel',el),
  'project-edit': el => local.project('project-edit',el),
  'project-revoke': el => local.project('project-revoke',el),
  'project-remove': el => local.project('project-remove',el),
  'factory-inherit': () => local.apply(null),
  'factory-resume': el => local.action(el, 'resume'),
  'factory-confirm': el => local.action(el, 'confirm'),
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
    const input = $('#inbox-reply-input');
    const fb = input?.value || '';
    if (input) input.value = '';
    if (S.inbox.id) S.carriedDrafts.replyById.delete(S.inbox.id);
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
    submitDecompose(tr('toast.discussPrefix', { room: th.name, body }).replace(/\s+/g, ' ').slice(0, 90), { project: defaultProjectPath() });
  },
  effort: el => {
    const a = advisorById(S.chat.advisorId);
    if (!a) return;
    a.effort = el.dataset.id;
    persistWorkspace(true); renderOpenDetail();
    toast(tr('toast.effortChanged', { who: a.handle, effort: tr('effort.' + a.effort) }));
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
    if (!a || !name) { toast(tr('toast.skillNameReq')); return; }
    a.roleSkills = a.roleSkills || [];
    a.roleSkills.push({ id: `${a.id}-${uid('sk')}`, name, desc: tr('toast.roleSkillDesc', { name: advName(a) }), enabled: true });
    input.value = '';
    persistWorkspace(true); renderOpenDetail();
    toast(tr('toast.skillAdded', { who: a.handle, name }));
  },

  /* Automation & Skills */
  'dismiss-alert': el => {
    const key = String(el.dataset.text || '').replace(/\r\n?/g, '\n').trim();
    if (key) S.dismissedAlerts.add(key);
    renderTopBanners();
  },
  'confirm-quit': () => {
    closeLayer($('#quit-dialog'));
    window.todoApp?.quit?.().catch(() => {});
  },
  'judge-toggle': async () => {
    const live = findLiveJudgeItem(S.items);
    if (live) {
      const nextOn = !live.enabled;
      const choice = nextOn ? live.onLabel : live.offLabel;
      try {
        await sendItemOp('reply', live.item, { text: choice });
        S.ws.judgeMode = nextOn ? 'on' : 'off';
        persistWorkspace(true);
        toast(tr('toast.judgeCardSent', { choice }));
      } catch (err) {
        toast(err?.message || String(err));
      }
      return;
    }
    S.ws.judgeMode = S.ws.judgeMode === 'on' ? 'off' : 'on';
    persistWorkspace(true);
    renderAutomation();
  },
  'auto-view': el => { S.autoView = el.dataset.id; renderAutomation(); },
  'judge-filter': el => { S.judgeFilter = JUDGE_FILTERS.includes(el.dataset.id) ? el.dataset.id : 'all'; renderAutomation(); },
  'judge-mode': async el => {
    const live = findLiveJudgeItem(S.items);
    const mode = el.dataset.id;
    if (!live) {
      if (!['on', 'shadow', 'off'].includes(mode) || S.ws.judgeMode === mode) return;
      S.ws.judgeMode = mode;
      persistWorkspace(true);
      renderAutomation();
      renderSettingsHost();
      return;
    }
    const choice = live[`${mode}Label`];
    if (!choice || live.mode === mode) return;
    try {
      await sendItemOp('reply', live.item, { text: choice });
      if (mode !== 'shadow') { S.ws.judgeMode = mode; persistWorkspace(true); }
      toast(tr('toast.judgeCardSent', { choice }));
    } catch (err) {
      toast(err?.message || String(err));
    }
  },
  'judge-policy-switch': el => {
    const key = el.dataset.id;
    if (!JUDGE_POLICY_SWITCHES.includes(key)) return;
    const base = normalizeJudgePolicy(S.judgeDraft || S.ws.judgePolicy);
    S.judgeDraft = { ...base, [key]: !base[key] };
    renderSettingsHost();
  },
  'judge-policy-apply': () => saveJudgePolicy(S.judgeDraft || S.ws.judgePolicy),
  'judge-policy-revert': () => { S.judgeDraft = null; renderSettingsHost(); },
  'factory-flag-set': async el => {
    if (el.getAttribute('aria-disabled') === 'true' || S.flagSending) return;
    const live = findLiveJudgeItem(S.items);
    if (!live) return;
    const flagId = el.dataset.flag;
    const value = el.dataset.id;
    const flag = normalizeFeedFlags(S.feed).find(f => f.id === flagId);
    const opt = flag?.options.find(o => o.id === value);
    if (!flag || !opt) return;
    const current = S.flagPending[flagId] || flag.value;
    if (current === value) return;
    const cmd = formatFactoryFlagCommand(flagId, value);
    if (!cmd) return;
    S.flagSending = true;
    renderSettingsHost();
    try {
      await sendItemOp('reply', live.item, { text: cmd });
      S.flagPending[flagId] = value;
      toast(tr('toast.flagSent', { label: flag.label, value: opt.label }));
    } catch (err) {
      toast(tr('toast.flagSendFail', { label: flag.label, err: err?.message || String(err) }));
    } finally {
      S.flagSending = false;
      renderAutomation();
      renderSettingsHost();
    }
  },
  'judge-policy-quick': el => {
    const key = el.dataset.id;
    if (!JUDGE_POLICY_SWITCHES.includes(key)) return;
    const saved = normalizeJudgePolicy(S.ws.judgePolicy);
    const draft = S.judgeDraft ? { ...normalizeJudgePolicy(S.judgeDraft), [key]: !saved[key] } : null;
    return saveJudgePolicy({ ...saved, [key]: !saved[key] }, { draft });
  },
  'judge-policy-tune': () => {
    if (WINDOW_KIND === 'settings') { $('#set-judge')?.focus(); return; }
    const dlg = $('#settings');
    if (!dlg) return;
    renderSettingsContent(dlg);
    openLayer(dlg);
    watchHost();
    const head = dlg.querySelector('#set-judge');
    head?.scrollIntoView({ block: 'start' });
    head?.focus({ preventScroll: true });
  },
  'flags-open': () => {
    if (WINDOW_KIND === 'settings') { $('#set-factory-flags-title')?.focus(); return; }
    const dlg = $('#settings');
    if (!dlg) return;
    renderSettingsContent(dlg);
    openLayer(dlg);
    watchHost();
    const head = dlg.querySelector('#set-factory-flags-title');
    head?.scrollIntoView({ block: 'start' });
    head?.focus({ preventScroll: true });
  },
  'judge-open': () => {
    S.autoView = 'judge';
    renderAutomation();
    $('#atab-judge')?.focus({ preventScroll: true });
  },
  'goto-judge': () => {
    S.autoView = 'judge';
    closeLayer(activeDetailDialog());
    setTab('automation');
    $('#atab-judge')?.focus({ preventScroll: true });
  },
  'job-toggle': el => {
    // A disabled switch changes nothing (the advisor timer while Advisors settings choose the manual schedule).
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    // The board's own advisor-brief timer saves through the briefs config, like the Advisors switch.
    if (el.dataset.id === 'advisor-brief') return ACTIONS['advb-auto']();
    const j = S.ws.schedules.find(x => x.id === el.dataset.id);
    if (j) { j.enabled = !j.enabled; persistWorkspace(true); renderAutomation(); renderOpenDetail(); }
  },
  'obs-filter': el => {
    S.jobFilter = JOB_FILTERS.includes(el.dataset.id) ? el.dataset.id : 'all';
    renderAutomation();
    $(`[data-testid="obs-filter-${S.jobFilter}"]`)?.focus({ preventScroll: true });
  },
  'job-history': el => {
    const id = el.dataset.id || '';
    if (!id) return;
    S.jobOpener = { key: el.dataset.testid || `obs-lane-${id}`, id };
    openLayerDialog(S.ws.prefs.detailMode === 'popup' ? 'sheet' : 'drawer', 'job', id);
  },
  'feed-refresh': async () => {
    if (S.feedRefreshing) return;
    S.feedRefreshing = true;
    renderAutomation();
    try {
      // GET /api/feed rereads the sidecar from disk on both servers and reports a read error instead of HTTP 200 silence.
      const seqBefore = liveFeedSeq;
      const data = await api('/api/feed');
      const got = Date.parse(data?.feed?.generatedAt);
      const have = Date.parse(S.feed?.generatedAt);
      const older = Number.isFinite(got) && Number.isFinite(have) && got < have;
      // A live snapshot arrived while the GET was in flight, or the reread is older: keep the newer data.
      if (liveFeedSeq === seqBefore && !older) {
        S.feed = data?.feed ?? null;
        S.feedError = data?.error || '';
      }
      if (!WINDOW_KIND) void loadBriefs();
      toast(S.feedError ? tr('obs.feedRefreshFail', { err: S.feedError }) : !S.feed ? tr('obs.feedNone') : tr('obs.feedRefreshed'));
    } catch (err) {
      toast(tr('obs.feedRefreshFail', { err: err?.message || String(err) }));
    } finally {
      S.feedRefreshing = false;
      renderAutomation();
      renderOpenDetail();
    }
  },
  'job-run': async el => {
    if (el.dataset.id === 'advisor-brief') {
      if (!briefData()) { void loadBriefs(); return; }
      if (!briefData().engines.length) { toast(tr('obs.briefNoCli')); return; }
      return runBriefScan();
    }
    if (el.dataset.id === 'quota') {
      // Limits are read by the board itself: re-reading the workspace refreshes the quota cache now.
      if (S.jobRuns.has('quota')) return;
      S.jobRuns.add('quota');
      renderAutomation();
      if (S.layer.kind === 'job' && S.layer.id === 'quota') renderOpenDetail();
      try { await refreshQuotasOnly(); } finally { S.jobRuns.delete('quota'); renderAutomation(); renderOpenDetail(); }
      return;
    }
    const j = S.ws.schedules.find(x => x.id === el.dataset.id);
    if (!j || S.jobRuns.has(j.id)) return;
    j.lastRequestedAt = timeShort();
    persistWorkspace(true);
    const name = schedDisplay(j).name;
    const feedJob = normalizeFeedJobs(S.feed)[j.id] || null;
    const liveJudge = findLiveJudgeItem(S.items);
    if (!liveJudge || !isJobRunnable(j.id, feedJob)) {
      renderAutomation();
      toast(tr('toast.jobRequested', { name }));
      return;
    }
    S.jobRuns.add(j.id);
    renderAutomation();
    if (S.layer.kind === 'job' && S.layer.id === j.id) renderOpenDetail();
    try {
      await sendItemOp('reply', liveJudge.item, { text: formatRunJobCommand(j.id) });
      // Only promise a start time when the factory feed reports this job, i.e. it understands run-job.
      toast(tr(feedJob ? 'toast.jobSent' : 'toast.jobSentUnconfirmed', { name }));
    } catch (err) {
      toast(tr('toast.jobSendFail', { name, err: err?.message || String(err) }));
    } finally {
      S.jobRuns.delete(j.id);
      renderAutomation();
      if (S.layer.kind === 'job' && S.layer.id === j.id) renderOpenDetail();
    }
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
    const list = S.ws.advisors.filter(a => a.id.startsWith(q) || a.name.toLowerCase().includes(q) || advName(a).toLowerCase().includes(q)).slice(0, 6);
    suggest.innerHTML = list.map(a => `<button type="button" class="chip" data-action="mention-pick" data-id="${h(a.handle)}">${h(a.handle)} <span class="muted">${h(advName(a))}</span></button>`).join('');
    suggest.hidden = !list.length;
  } else suggest.hidden = true;
  const handles = [...input.value.matchAll(/(?:^|[^\w.@+-])(@[\w-]+)/g)].map(m => m[1].toLowerCase());
  const woken = [...new Set(handles)].map(x => S.ws.advisors.find(a => a.handle.toLowerCase() === x)).filter(Boolean);
  const isRoundtable = !S.chat.dm && S.chat.room === 'roundtable';
  if (woken.length) {
    handoff.hidden = false;
    handoff.textContent = tr('adv.mentionOnly', { who: woken.map(a => a.handle).join(', ') });
  } else if (isRoundtable) {
    handoff.hidden = false;
    handoff.textContent = tr('adv.roundtableHint');
  } else {
    handoff.hidden = true;
    handoff.textContent = '';
  }
}

function advisorPayloadFor(a) {
  const roleSkills = (a.roleSkills || []).filter(s => s.enabled).map(s => s.name);
  const commonSkills = (S.ws.commonSkills || []).filter(s => (a.commonSkillOverrides?.[s.id] ?? s.enabled)).map(s => s.name);
  return {
    id: a.id, name: advName(a), handle: a.handle, division: advDiv(a),
    model: a.model, effort: a.effort, specialty: advSpec(a), persona: a.persona,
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
  tellUnsent();
  st.abort = abort;
  st.error = '';
  st.lastQuestion = text;
  st.pendingUser = { id: uid('me'), from: 'me', text, at: timeShort() };
  st.liveReplies = [];
  st.activeSpeaker = { advisorId: th.dm ? th.id : (th.members?.[0] || 'ceo'), name: tr('adv.connecting'), handle: '', engine: st.engineOverride || '', engineLabel: tr('adv.cliReady'), model: '', text: '', step: { kind: 'think' } };
  if (S.tab === 'advisors' && currentThreadKey() === key) renderChat();

  const body = {
    thread: key,
    threadName: th.name,
    threadPurpose: th.purpose,
    text,
    lang: L(),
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
      st.error = tr('toast.stopped');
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
    tellUnsent();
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
  if (!fn) return;
  e.preventDefault();
  clickAnchor = el.matches(ANCHOR_SEL) ? { el, top: el.getBoundingClientRect().top } : null;
  try { fn(el, e); } finally { clickAnchor = null; }
});

document.addEventListener('keydown', e => {
  // While the evidence lightbox is open it owns the arrow and zoom keys; Escape closes only it (dialog cancel).
  const lb = $('#lightbox-dialog');
  if (lb?.open && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); lightboxStep(e.key === 'ArrowLeft' ? -1 : 1); return; }
    if (['z', 'Z', '+', '=', '0'].includes(e.key)) { e.preventDefault(); lightboxToggleZoom(); return; }
    if (e.key !== 'Tab' && e.key !== 'Escape' && e.key !== 'Enter' && e.key !== ' ') return;
  }
  // 'T' opens active ticket popup; 'X' triggers rendered exec/terminal button outside inputs & obscuring modals
  if ((e.key === 't' || e.key === 'T' || e.key === 'x' || e.key === 'X') && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const tag = document.activeElement?.tagName;
    if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) && !document.activeElement?.isContentEditable) {
      const openDialogs = $$('dialog[open]');
      const taskDlg = S.layer.kind === 'task' ? activeDetailDialog() : null;
      const obscured = openDialogs.some(d => d !== taskDlg);
      if (obscured) return;
      const scope = WINDOW_KIND === 'task' ? $('#standalone') : (taskDlg || (S.tab === 'inbox' ? $('#decision') : null));
      const activeId = (WINDOW_KIND === 'task' ? WINDOW_ID : null) || (taskDlg ? S.layer.id : null) || (S.tab === 'inbox' ? S.inbox.id : null);
      const item = itemById(activeId);
      if (e.key === 't' || e.key === 'T') {
        const ti = ticketInfoOf(item);
        if (ti) { e.preventDefault(); openTicket(ti.url); return; }
      } else if (scope) {
        const execBtn = $('[data-testid="btn-exec-open"]:not([aria-disabled="true"])', scope);
        if (execBtn) { e.preventDefault(); ACTIONS['exec-open'](execBtn); return; }
        const termBtn = $('[data-testid="btn-open-terminal"]', scope);
        if (termBtn) { e.preventDefault(); ACTIONS['open-terminal'](termBtn); return; }
      }
    }
  }
  // Arrow keys move between advice rows only while focus is inside the advice list; elsewhere they scroll.
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    const row = e.target.closest?.('#panel-advisors .adv-list .adv-row');
    if (row) {
      const rows = $$('#panel-advisors .adv-list .adv-row');
      const next = rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)];
      e.preventDefault();
      if (next) {
        const id = next.dataset.id;
        selectAdvice(id, { openPane: false });
        const live = $(`#panel-advisors .adv-row[data-id="${CSS.escape(id)}"]`);
        live?.focus({ preventScroll: true });
        live?.scrollIntoView({ block: 'nearest' });
      }
      return;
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
    const target = tabs[i];
    const action = target.dataset.action || '';
    const targetId = target.dataset.id || '';
    const domId = target.id || '';
    ACTIONS[action]?.(target);
    const live = (domId && document.getElementById(domId))
      || (action ? $(`[role="tab"][data-action="${CSS.escape(action)}"][data-id="${CSS.escape(targetId)}"]`) : null)
      || target;
    live?.focus();
  }
});

document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  switch (form.dataset.form) {
    case 'decompose': await submitDecompose($('#decompose-input')?.value, { clearInput: true }); break;
    case 'auto-goal': await local.submit(form); break;
    case 'project-check': await local.project('project-check',form); break;
    case 'factory-policy': await local.apply(form); break;
    case 'peer-reply': {
      const input = $('#peer-reply-input');
      const text = input?.value?.trim();
      if (text && await sendPeerReply(form.dataset.id, text) && input.value.trim() === text) input.value = '';
      break;
    }
    case 'inbox-reply': {
      const input = $('#inbox-reply-input');
      const text = input?.value?.trim();
      const it = itemById(form.dataset.id);
      if (!text || !it) return;
      if ((it.status === 'waiting' || it.waiting) && hasReplyPlaceholder(text)
        && !(S.replyWarn?.itemId === it.id && S.replyWarn?.text === text)) {
        S.replyWarn = { itemId: it.id, text };
        renderInbox();
        $('#inbox-reply-input')?.focus();
        return;
      }
      S.replyWarn = null;
      try {
        await sendItemOp('reply', it, { text });
        S.carriedDrafts.replyById.delete(it.id);
        if (S.inbox.id === it.id) {
          const live = $('#inbox-reply-input');
          if (live && live.value.trim() === text) live.value = '';
        }
        tellUnsent();
        toast(tr('toast.replied'));
      } catch (err) { toast(err.message); }
      break;
    }
    case 'inbox-ask': {
      const input = $('#inbox-ask-input');
      const text = input?.value?.trim();
      const it = itemById(form.dataset.id);
      // With no AI on this computer the question stays in the box.
      if (!text || !it || aiLink(S.asks.get(it.id)).state === 'off') return;
      input.value = '';
      // Not sent (the check found no AI, or an answer is still coming): the question goes back to its own card,
      // in the box if that card is still open, else as the card's draft.
      if (await askAi(it, text) === false) {
        const box = S.inbox.id === it.id ? $('#inbox-ask-input') : null;
        if (box) { if (!box.value) box.value = text; }
        else if (!S.carriedDrafts.askById.get(it.id)) S.carriedDrafts.askById.set(it.id, text);
        tellUnsent(); // the app asks before quitting while the question waits
      }
      break;
    }
    case 'pl-annotate': {
      const ta = $('#pl-text');
      const text = ta?.value?.trim() || '';
      const lineNo = Number(form.dataset.id);
      const kind = S.inbox.composerKind;
      if (!text && kind !== 'strike') { toast(tr('toast.noteEmpty')); ta?.focus(); return; }
      const list = (S.ws.annotationsByItemId[S.inbox.id] ||= []);
      list.push({ id: uid('ann'), lineNo, kind, text: text || tr('toast.noteDefaultStrike') });
      S.inbox.composerLine = null;
      persistWorkspace(); renderInbox();
      toast(tr('toast.noteSaved', { line: lineNo }));
      break;
    }
    case 'sub-instruct': {
      const input = $('#sub-instruct-input');
      const text = input?.value?.trim();
      if (!text) return;
      mutateSub(form.dataset.id, s => { s.logTail.push(tr('toast.subOperatorLog', { at: timeShort(), text })); });
      input.value = '';
      break;
    }
    case 'save-memo': {
      const text = $('#task-memo')?.value ?? '';
      const id = form.dataset.id;
      if (window.todoApp?.saveMemo) {
        try { await window.todoApp.saveMemo(id, text); S.appState.memos[id] = text; toast(tr('toast.savedMemo')); }
        catch (err) { toast(err?.message || String(err)); }
      } else {
        S.ws.memosByItemId = S.ws.memosByItemId || {};
        if (text.trim()) S.ws.memosByItemId[id] = text; else delete S.ws.memosByItemId[id];
        persistWorkspace(true);
        toast(tr('toast.savedMemo'));
      }
      break;
    }
    case 'edit-title': {
      const it = itemById(form.dataset.id);
      const title = $('#edit-title-input')?.value?.trim();
      if (it && title) {
        try { await sendItemOp('edit', it, { title }); S.layer.editingTitle = false; renderOpenDetail(); toast(tr('toast.renamed')); }
        catch (err) { toast(err.message); }
      }
      break;
    }
    case 'chat': sendChat($('#chat-input')?.value); break;
    case 'adv-follow': {
      const id = form.dataset.id;
      const input = document.getElementById(`advb-fu-in-${id}`);
      await sendAdviceFollow(id, input?.value);
      break;
    }
    case 'advisor-new': {
      const d = Object.fromEntries(new FormData(form));
      const id = String(d.id || '').trim().toLowerCase();
      const name = String(d.name || '').trim();
      const err = $('#na-error');
      const msg = !/^[a-z][a-z0-9-]{1,15}$/.test(id) ? tr('toast.hireHandleErr') : advisorById(id) ? tr('toast.hireDupErr', { id }) : !name ? tr('toast.hireNameErr') : '';
      if (msg) { if (err) { err.hidden = false; err.textContent = msg; } return; }
      S.ws.advisors.push({
        id, name, handle: '@' + id, division: d.division, reportsTo: d.reportsTo, collaboratesWith: [d.reportsTo],
        model: d.model, effort: d.effort, specialty: name, persona: String(d.persona || '').trim() || tr('toast.hirePersonaDefault'),
        budgetCapUsd: 60, commonSkillOverrides: {}, roleSkills: [],
      });
      S.chat.advisorId = id;
      if (S.layer.kind === 'bot') S.layer.id = id;
      S.open.delete('hire');
      persistWorkspace(true); renderAll();
      toast(tr('toast.hired', { id }));
      break;
    }
    case 'skill-add': {
      const d = Object.fromEntries(new FormData(form));
      const a = advisorById(d.advisorId);
      const name = String(d.name || '').trim();
      if (!a || !name) { toast(tr('toast.skillNameReq')); return; }
      a.roleSkills = a.roleSkills || [];
      a.roleSkills.push({ id: `${a.id}-${uid('sk')}`, name, desc: String(d.desc || '').trim() || tr('toast.roleSkillDesc', { name: advName(a) }), enabled: true });
      S.skills.view = 'role'; S.skills.bot = a.id; S.open.delete('skill-add');
      persistWorkspace(true); renderSkills();
      toast(tr('toast.skillAdded', { who: a.handle, name }));
      break;
    }
    default: break;
  }
});

document.addEventListener('input', e => {
  if (e.target.id === 'project-path' || (e.target.type === 'number' && e.target.form?.dataset.form === 'factory-policy')) local.change(e.target);
  if (e.target.dataset?.judgeConf) { updateJudgeConfLive(e.target); return; }
  S.lastTypingAt = Date.now();
  if (e.target.id === 'chat-input') updateMentionUi(e.target);
  if (e.target.dataset?.followDraft) followState(e.target.dataset.followDraft).draft = e.target.value;
  if (e.target.id === 'decompose-input') { const err = $('#decompose-error'); if (err) err.hidden = true; }
  tellUnsent();
});

document.addEventListener('change', e => {
  local.change(e.target);
  const t = e.target;
  if (t.dataset.change === 'composer-project') {
    S.ws.prefs.defaultProject = t.value || '__none__';
    persistWorkspace(true);
    return;
  }
  if (t.dataset.change === 'task-project') {
    const it = itemById(t.dataset.id);
    if (it) {
      const nextProject = t.value || '';
      const oldTitle = it.title;
      const oldSlug = it.sdlc?.slug || '';
      const oldAdvId = adviceIdForItem(it);
      void sendItemOp('edit', it, { project: nextProject })
        .then(() => {
          if (!itemById(S.layer.id)) {
            const moved = S.items.find(x =>
              (oldAdvId && adviceIdForItem(x) === oldAdvId)
              || (oldSlug && x.sdlc?.slug === oldSlug && x.project === nextProject)
              || (x.title === oldTitle && x.project === nextProject));
            if (moved) S.layer.id = moved.id;
          }
          toast(tr('task.projectSaved'));
          renderOpenDetail();
        })
        .catch(err => toast(err.message));
    }
    return;
  }
  if (t.dataset.change === 'adv-ask-target') {
    const [kind, ...rest] = t.value.split(':');
    const id = rest.join(':');
    if (kind === 'dm' && advisorById(id)) { S.chat.dm = id; S.chat.advisorId = id; }
    else if (kind === 'room' && roomById(id)) { S.chat.dm = null; S.chat.room = id; const r = roomById(id); r.unread = 0; }
    renderChat();
    updateMentionUi($('#chat-input') || t);
    return;
  }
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

// Korean IME: a panel repaint during composition would split the syllable, so repaints wait for compositionend.
document.addEventListener('compositionstart', () => { S.briefs.composing = true; });
document.addEventListener('compositionend', () => {
  S.briefs.composing = false;
  if (!S.briefs.deferred) return;
  S.briefs.deferred = false;
  if (S.tab === 'advisors') renderAdvisors();
});

if (CHANNEL) {
  CHANNEL.addEventListener('message', e => {
    if (e.data?.type === 'workspace-updated') void loadWorkspace(true);
  });
}

/* ───────────── Tauri Desktop Shell Hooks (carry / busy / askQuit / sendHeld) ───────────── */
let toldUnsent = null;
function pruneCarriedInboxDrafts() {
  for (const map of [S.carriedDrafts.replyById, S.carriedDrafts.askById]) {
    for (const id of map.keys()) {
      if (!S.items.some(it => it.id === id && needsHuman(it))) map.delete(id);
    }
  }
}

function reconcileInboxSelection() {
  pruneCarriedInboxDrafts();
  const pending = decisionItems();
  const held = heldDecisionItems();
  const prevInboxId = S.inbox.id;
  const remote = peerDecisionItems();
  if (!S.inbox.id || (!pending.some(d => d.id === S.inbox.id) && !held.some(d => d.id === S.inbox.id) && !remote.some(d => d.id === S.inbox.id))) {
    S.inbox.id = pending[0]?.id || remote[0]?.id || held[0]?.id || '';
  }
  if (prevInboxId && S.inbox.id !== prevInboxId) {
    if ($('#inbox-reply-input')) $('#inbox-reply-input').value = '';
    if ($('#inbox-ask-input')) $('#inbox-ask-input').value = '';
  }
}

function hasCarriedDrafts() {
  const c = S.carriedDrafts;
  return Boolean(c.replyById.size || c.askById.size || c.add.trim() || c.chat.trim() || c.proto.trim());
}

function isWorkspaceBusy() {
  if (S.pendingCarry || hasCarriedDrafts()) return true;
  const reply = $('#inbox-reply-input')?.value?.trim();
  const askInput = $('#inbox-ask-input')?.value?.trim();
  const chatInput = $('#chat-input')?.value?.trim();
  const addInput = S.board.composer ? $('#decompose-input')?.value?.trim() : '';
  const protoInput = prototypeView?.getUnsentText?.();
  const briefBusy = S.briefs.scanning || S.carriedDrafts.followById.size > 0 || [...S.briefs.follow.values()].some(st => st.sending || st.draft.trim());
  const streaming = [...S.advisorChats.values()].some(c => c.sending) || briefBusy
    || [...S.asks.values()].some(a => a.streaming)
    || Boolean(prototypeView?.isBusy?.())
    || Boolean(wikiView?.hasUnsaved() || wikiView?.isBusy());
  return Boolean(reply || askInput || chatInput || addInput || protoInput || streaming);
}

function tellUnsent() {
  const now = isWorkspaceBusy();
  S.unsent = now;
  if (!window.todoApp?.unsent || toldUnsent === now) return;
  toldUnsent = now;
  window.todoApp.unsent(now).catch(() => { toldUnsent = null; });
}

function carryWorkspace() {
  if (S.pendingCarry) return { ...S.pendingCarry, idle: 1e9 };
  const replyMap = new Map(S.carriedDrafts.replyById);
  const askMap = new Map(S.carriedDrafts.askById);
  const reply = $('#inbox-reply-input')?.value || '';
  if (S.inbox.id && reply.trim()) replyMap.set(S.inbox.id, reply);
  const askText = $('#inbox-ask-input')?.value || '';
  if (S.inbox.id && askText.trim()) askMap.set(S.inbox.id, askText);
  const drafts = [
    ...[...replyMap].map(([id, text]) => [id, { reply: text }]),
    ...[...askMap].map(([id, text]) => [`ask:${id}`, { reply: text }]),
  ];
  // Follow-up questions to an advice ride in list.drafts too: the desktop shell keeps only typed words found there.
  const follows = new Map(S.carriedDrafts.followById);
  for (const [id, st] of S.briefs.follow) {
    if (st.draft.trim()) follows.set(id, { draft: st.draft, open: Boolean(st.open) });
  }
  for (const [id, f] of follows) drafts.push([`follow:${id}`, { reply: f.draft, open: f.open }]);
  const proto = prototypeView?.getUnsentText?.() || S.carriedDrafts.proto || '';
  if (proto.trim()) drafts.push(['proto', { reply: proto }]);
  const add = (S.board.composer ? $('#decompose-input')?.value : '') || S.carriedDrafts.add || '';
  const chat = $('#chat-input')?.value || S.carriedDrafts.chat || '';
  return {
    idle: S.lastTypingAt ? Math.min(Date.now() - S.lastTypingAt, 1e9) : 1e9,
    list: { drafts, add },
    board: { drafts: [], note: chat },
    memos: {},
  };
}

function stashInboxDrafts(clearDom = false) {
  if (!S.inbox.id) return;
  const replyEl = $('#inbox-reply-input');
  if (replyEl) {
    if (replyEl.value.trim()) S.carriedDrafts.replyById.set(S.inbox.id, replyEl.value);
    else S.carriedDrafts.replyById.delete(S.inbox.id);
    if (clearDom) replyEl.value = '';
  }
  const askEl = $('#inbox-ask-input');
  if (askEl) {
    if (askEl.value.trim()) S.carriedDrafts.askById.set(S.inbox.id, askEl.value);
    else S.carriedDrafts.askById.delete(S.inbox.id);
    if (clearDom) askEl.value = '';
  }
}

function applyCarriedToDom() {
  const c = S.carriedDrafts;
  if (S.inbox.id && c.replyById.has(S.inbox.id) && $('#inbox-reply-input')) {
    if (!$('#inbox-reply-input').value) $('#inbox-reply-input').value = c.replyById.get(S.inbox.id);
    c.replyById.delete(S.inbox.id);
  }
  if (S.inbox.id && c.askById.has(S.inbox.id) && $('#inbox-ask-input')) {
    if (!$('#inbox-ask-input').value) $('#inbox-ask-input').value = c.askById.get(S.inbox.id);
    c.askById.delete(S.inbox.id);
  }
  if (c.add && $('#decompose-input')) {
    S.board.composer = true;
    const composer = $('#composer');
    if (composer) composer.hidden = false;
    if (!$('#decompose-input').value) $('#decompose-input').value = c.add;
    c.add = '';
  }
  if (c.chat && $('#chat-input')) {
    if (!$('#chat-input').value) $('#chat-input').value = c.chat;
    c.chat = '';
  }
  if (c.proto && prototypeView?.restoreUnsentText) {
    if (!prototypeView.getUnsentText?.()) prototypeView.restoreUnsentText(c.proto);
    c.proto = '';
  }
}

function restoreCarry() {
  if (!S.pendingCarry) return;
  const held = S.pendingCarry;
  S.pendingCarry = null;
  const c = S.carriedDrafts;
  let focusInbox = null;
  const drafts = Array.isArray(held.list?.drafts) ? held.list.drafts : [];
  for (const [id, draft] of drafts) {
    const text = typeof draft?.reply === 'string' ? draft.reply : '';
    if (!text.trim()) continue;
    if (id === 'proto') {
      c.proto = text;
    } else if (typeof id === 'string' && id.startsWith('follow:')) {
      c.followById.set(id.slice(7), { draft: text, open: draft?.open !== false });
    } else if (typeof id === 'string' && id.startsWith('ask:')) {
      const target = id.slice(4);
      if (S.items.some(it => it.id === target && needsHuman(it))) {
        c.askById.set(target, text);
        focusInbox ||= { id: target, mode: 'ask' };
      }
    } else if (typeof id === 'string' && S.items.some(it => it.id === id && needsHuman(it))) {
      c.replyById.set(id, text);
      focusInbox ||= { id, mode: 'reply' };
    }
  }
  if (typeof held.list?.add === 'string' && held.list.add.trim()) {
    c.add = held.list.add;
    S.board.composer = true;
  }
  if (typeof held.board?.note === 'string' && held.board.note.trim()) c.chat = held.board.note;
  // Navigate to the carried draft's surface so the restored input is visible immediately.
  if (focusInbox) {
    S.inbox.id = focusInbox.id;
    S.inbox.mode = focusInbox.mode;
    setTab('inbox');
  } else if (c.chat) {
    // Direct questions live in the "Ask directly" sheet, so the carried chat draft reopens it.
    setTab('advisors');
    openLayerDialog('sheet', 'adv-ask');
    applyCarriedToDom();
  } else if (c.add) {
    S.board.composer = true;
    setTab('board');
  } else if (c.proto) {
    setTab('prototypes');
  } else {
    applyCarriedToDom();
  }
  // With no other draft to show, the page opens on the first carried follow-up question.
  c.followFocus = c.followById.size > 0 && !focusInbox && !c.chat && !c.add && !c.proto;
  applyCarriedFollows();
  tellUnsent();
}

// Carried follow-up drafts go back to their advice once the briefs are loaded; the first one is shown.
function applyCarriedFollows() {
  const carried = S.carriedDrafts.followById;
  if (WINDOW_KIND || !carried.size || !S.briefs.data) return;
  let first = '';
  for (const [id, f] of carried) {
    if (!adviceById(id)) continue;
    const st = followState(id);
    if (!st.draft.trim()) st.draft = f.draft;
    st.open = st.open || f.open;
    first ||= id;
    carried.delete(id);
  }
  // Advice that no longer exists has nothing to hold the draft.
  carried.clear();
  if (!first) return;
  if (S.carriedDrafts.followFocus) {
    S.carriedDrafts.followFocus = false;
    S.briefs.selected = first;
    S.briefs.pane = 'reader';
    setTab('advisors');
  }
  renderBriefViews();
}

function askQuitWorkspace() {
  const dlg = $('#quit-dialog');
  if (!dlg) return false;
  if (dlg.open) return true;
  dlg.innerHTML = `
    <header class="drawer-head">
      <h2 id="quit-title">${h(tr('quit.title'))}</h2>
      <button type="button" class="icon-btn drawer-close" data-action="close-layer" aria-label="${h(tr('close'))}">${icon('x', 20)}</button>
    </header>
    <div class="drawer-body">
      <p>${h(tr('quit.body'))}</p>
      <div class="actions">
        <button type="button" class="btn btn-primary" data-action="confirm-quit">${h(tr('quit.confirm'))}</button>
        <button type="button" class="btn" data-action="close-layer">${h(tr('quit.stay'))}</button>
      </div>
    </div>`;
  openLayer(dlg);
  dlg.querySelector('[data-action="close-layer"]')?.focus();
  return true;
}

globalThis.todoPage = {
  carry: carryWorkspace,
  busy: isWorkspaceBusy,
  askQuit: askQuitWorkspace,
  sendHeld: () => {},
};

/* ───────────── Advisor brief refresh ─────────────
   A scheduled tick runs in a detached process, so while a check is due or running the page re-reads the briefs
   once a minute until the server reports the new scan. */
setInterval(() => {
  if (WINDOW_KIND || document.visibilityState !== 'visible' || !S.briefs.loaded || S.briefs.scanning) return;
  const d = briefData();
  const due = d?.config.enabled && d.nextRunAt && Date.parse(d.nextRunAt) <= Date.now();
  if (d?.busy || due) void loadBriefs();
}, BRIEF_POLL_MS);

/* ───────────── Scheduled jobs live clock ─────────────
   Every 30 seconds the clock nodes move in place — the "now" label and hairline, hour-label fading, the feed age pill
   and "next in N min" texts — without rebuilding the panel or an open drawer, so focus and open folds stay put. Only a
   new local day re-renders, because today's lanes start over. Feed, briefs and run updates re-render as before. */
let obsClockDay = new Date().toDateString();
function tickObsClock() {
  const today = new Date().toDateString();
  const dlg = activeDetailDialog();
  if (today !== obsClockDay) {
    obsClockDay = today;
    if (S.tab === 'automation' && S.autoView === 'jobs') renderAutomation();
    if (dlg && S.layer.kind === 'job') renderActiveLayer(dlg);
    return;
  }
  const panel = $('#panel-automation');
  const hosts = [S.tab === 'automation' ? panel : null, dlg && S.layer.kind === 'job' ? dlg : null].filter(Boolean);
  if (!hosts.length) return;
  const now = new Date();
  const p = v => String(v).padStart(2, '0');
  const f = assessFeedFreshness(S.feed);
  const recs = jobObservability().jobs;
  const next = new Map(recs.map(rec => [rec.id, obsNextText(rec)]));
  for (const host of hosts) {
    for (const el of $$('[data-obs-clock="now"]', host)) el.textContent = tr('obs.now', { at: `${p(now.getHours())}:${p(now.getMinutes())}` });
    for (const el of $$('[data-obs-clock="age"]', host)) { el.className = `feed-pill is-${f.state}`; el.innerHTML = feedPillInner(f); }
    for (const el of $$('[data-obs-next]', host)) if (next.has(el.dataset.obsNext)) el.textContent = next.get(el.dataset.obsNext);
    // Screen readers hear the same countdown and elapsed state as the lane, without a repaint that would move focus.
    for (const rec of recs) {
      const lane = host.querySelector(`[data-testid="obs-lane-${CSS.escape(rec.id)}"]`);
      if (lane) lane.setAttribute('aria-label', obsLaneLabel(rec, obsDisplay(rec).name));
    }
    markElapsedSlots(host, now.getTime());
    applyTimelinePositions(host);
  }
}
setInterval(() => {
  if (WINDOW_KIND || document.visibilityState !== 'visible') return;
  tickObsClock();
}, OBS_TICK_MS);

/** A "Scheduled" marker whose time the live clock has passed is no longer a promise: mark it elapsed, outcome unconfirmed. */
function markElapsedSlots(host, nowMs) {
  for (const el of $$('.mk-next[data-at-ms]', host)) {
    const at = Number(el.dataset.atMs);
    if (!Number.isFinite(at) || at > nowMs || el.classList.contains('is-elapsed')) continue;
    el.classList.add('is-elapsed');
    const d = new Date(at);
    el.title = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} · ${tr('obs.mk.elapsed')}`;
  }
}

/**
 * The job history layer returns focus to the control that opened it. A live repaint may have replaced that control
 * while the layer was open, so the native return target is detached: find the same control again by its test id.
 */
for (const sel of ['#layer-drawer', '#layer-sheet']) {
  $(sel)?.addEventListener('close', () => {
    const opener = S.jobOpener;
    S.jobOpener = null;
    if (!opener || WINDOW_KIND) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const target = $(`[data-testid="${CSS.escape(opener.key)}"]`)
      || $(`[data-testid="obs-lane-${CSS.escape(opener.id)}"]`) || $('#atab-jobs');
    target?.focus({ preventScroll: true });
  });
}

/* ───────────── Bootstrap ───────────── */
async function boot() {
  if (window.todoApp?.state) {
    try {
      const st = await window.todoApp.state();
      if (st) {
        S.appState = { ...S.appState, ...st };
        if (st.size) root.style.fontSize = `${st.size}%`;
        if (st.carried) {
          S.pendingCarry = st.carried;
          tellUnsent();
        }
      }
    } catch { /* ignore */ }
  }
  await loadWorkspace(true);
  hostFetchedAt = Date.now();
  if (WINDOW_KIND === 'settings') watchHost();
  connectEvents();
  if (!WINDOW_KIND) void loadBriefs();
  if (!WINDOW_KIND) {
    void loadPeers(true);
    setInterval(() => { if (document.visibilityState === 'visible') void loadPeers(); }, PEER_POLL_MS);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void loadPeers(); });
  }
  try {
    const initial = await api('/api/items');
    applyPayload(initial);
  } catch { /* EventSource will populate */ }
  tellUnsent();
  setInterval(tellUnsent, 1000);
}

void boot();
