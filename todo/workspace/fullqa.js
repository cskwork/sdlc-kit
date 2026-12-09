// FullQA workspace view: Quiet-Monolith 4-tier QA dashboard with 1-click actions,
// in-app 0600 credential setup, 24/7 launchd schedule switches, and hover/focus tooltips.

const TIERS = [
  { tier: 1, cost: '$0', titleKey: 'fullqa.t1', descKey: 'fullqa.t1Desc', tipKey: 'fullqa.t1Tip' },
  { tier: 2, cost: '$0', titleKey: 'fullqa.t2', descKey: 'fullqa.t2Desc', tipKey: 'fullqa.t2Tip' },
  { tier: 3, cost: 'OAuth', titleKey: 'fullqa.t3', descKey: 'fullqa.t3Desc', tipKey: 'fullqa.t3Tip' },
  { tier: 4, cost: 'OAuth', titleKey: 'fullqa.t4', descKey: 'fullqa.t4Desc', tipKey: 'fullqa.t4Tip' },
];

function statusTone(status) {
  if (status === 'passed') return 'ok';
  if (status === 'failed') return 'fail';
  if (status === 'skipped') return 'skip';
  return 'idle';
}

function fmtMs(ms) {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function fmtAt(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return String(iso).slice(0, 16);
  }
}

export function createFullqaView(root, { api, h, icon, viewHead, toast, tr }) {
  const getOverview = () => api('/api/fullqa');
  const post = body => api('/api/fullqa', { method: 'POST', body });

  const state = {
    lang: 'en',
    loading: false,
    loadedOnce: false,
    runningKey: '',
    savingCreds: false,
    togglingSched: 0,
    error: '',
    installed: true,
    hint: '',
    projects: [],
    oauth: null,
    budget: null,
    selectedProject: '',
    selectedEnv: '',
    runFilter: 'all',
    runs: [],
    proposals: [],
    creds: null,
    schedules: null,
    authDrawerOpen: false,
    selectedRunId: '',
    artifactPreview: null,
  };

  const t = (key, fallback = key) => {
    const val = typeof tr === 'function' ? tr(key) : '';
    return val && val !== key ? val : fallback;
  };

  const statusText = status => {
    if (status === 'passed') return t('fullqa.stPassed', 'Passed');
    if (status === 'failed') return t('fullqa.stFailed', 'Failed');
    if (status === 'skipped') return t('fullqa.stSkipped', 'Skipped');
    return t('fullqa.stIdle', 'Idle');
  };

  function currentProject() {
    return state.projects.find(p => p.id === state.selectedProject) || state.projects[0] || null;
  }

  async function loadProjectDetails(projectId, envName) {
    if (!projectId) {
      state.runs = [];
      state.proposals = [];
      state.creds = null;
      state.schedules = null;
      return;
    }
    const data = await post({ op: 'runs', project: projectId, env: envName || undefined, limit: 30 });
    state.runs = Array.isArray(data.runs) ? data.runs : [];
    state.proposals = Array.isArray(data.proposals) ? data.proposals : [];
    state.creds = data.creds || null;
    state.schedules = data.schedules || null;
    if (state.selectedRunId && !state.runs.some(r => r.runId === state.selectedRunId)) {
      state.selectedRunId = '';
      state.artifactPreview = null;
    }
  }

  async function refresh() {
    state.loading = true;
    state.error = '';
    draw();
    try {
      const data = await getOverview();
      state.loadedOnce = true;
      state.installed = data.installed !== false;
      state.hint = data.hint || '';
      state.projects = Array.isArray(data.projects) ? data.projects : [];
      state.oauth = data.oauth || null;
      state.budget = data.budget || null;

      if (!state.selectedProject || !state.projects.some(p => p.id === state.selectedProject)) {
        state.selectedProject = state.projects[0]?.id || '';
      }
      const proj = currentProject();
      if (proj && (!state.selectedEnv || !proj.envs.includes(state.selectedEnv))) {
        state.selectedEnv = proj.envs[0] || '';
      }
      if (state.installed && state.selectedProject) {
        await loadProjectDetails(state.selectedProject, state.selectedEnv);
      }
    } catch (err) {
      state.error = err?.message || 'Failed to load FullQA status';
    } finally {
      state.loading = false;
      draw();
    }
  }

  async function triggerRun(tier) {
    const proj = currentProject();
    if (!proj || !state.selectedEnv || state.runningKey) return;
    state.runningKey = `${proj.id}:${state.selectedEnv}:${tier}`;
    state.error = '';
    draw();
    try {
      const res = await post({
        op: 'run',
        project: proj.id,
        env: state.selectedEnv,
        tier,
      });
      if (res.run?.runId) state.selectedRunId = res.run.runId;
      const tierLabel = tier === 'quick' ? t('fullqa.quickRun', 'Quick Check (T1+T2)') : `Tier ${tier}`;
      toast?.(`${proj.id}/${state.selectedEnv} ${tierLabel}: ${statusText(res.run?.status)}`);
      await refresh();
    } catch (err) {
      state.error = err?.message || `Run failed (${tier})`;
    } finally {
      state.runningKey = '';
      draw();
    }
  }

  async function saveCreds(vars) {
    const proj = currentProject();
    if (!proj || !state.selectedEnv || state.savingCreds) return;
    state.savingCreds = true;
    state.error = '';
    draw();
    try {
      const res = await post({ op: 'creds-set', project: proj.id, env: state.selectedEnv, vars });
      state.creds = res.creds || state.creds;
      state.authDrawerOpen = false;
      toast?.(t('fullqa.credsSaved', 'Credentials saved (0600 local only)'));
    } catch (err) {
      state.error = err?.message || 'Failed to save credentials';
    } finally {
      state.savingCreds = false;
      draw();
    }
  }

  async function toggleSchedule(tier, enabled) {
    const proj = currentProject();
    if (!proj || !state.selectedEnv || state.togglingSched) return;
    state.togglingSched = tier;
    state.error = '';
    draw();
    try {
      const res = await post({ op: 'schedule-toggle', project: proj.id, env: state.selectedEnv, tier, enabled });
      if (res.schedules) state.schedules = res.schedules;
      toast?.(enabled
        ? t('fullqa.schedOnToast', `Tier ${tier} schedule enabled`)
        : t('fullqa.schedOffToast', `Tier ${tier} schedule disabled`));
    } catch (err) {
      state.error = err?.message || 'Failed to toggle schedule';
    } finally {
      state.togglingSched = 0;
      draw();
    }
  }

  async function promoteProposal(proposalId) {
    const proj = currentProject();
    if (!proj) return;
    try {
      const res = await post({ op: 'promote', project: proj.id, proposalId });
      toast?.(`${t('fullqa.promoted', 'Sent to Inbox')}: ${res.createdId}`);
    } catch (err) {
      state.error = err?.message || 'Failed to send proposal to Inbox';
      draw();
    }
  }

  async function loadArtifact(runId, filePath) {
    const proj = currentProject();
    if (!proj || !filePath) return;
    const fileName = String(filePath).split('/').pop();
    try {
      state.artifactPreview = await post({ op: 'artifact', project: proj.id, runId, file: fileName });
      draw();
    } catch (err) {
      state.error = err?.message || 'Failed to open artifact';
      draw();
    }
  }

  function filteredRuns() {
    return state.runs.filter(r => {
      if (state.runFilter === 'all') return true;
      if (state.runFilter === 'failed') return r.status === 'failed';
      return String(r.tier) === state.runFilter;
    });
  }

  function renderOauthBar() {
    if (!state.oauth) return '';
    const cl = state.oauth.claude || {};
    const cx = state.oauth.codex || {};
    const e2 = state.oauth.e2e || {};
    const b = state.budget || { runs: 0, tokens: 0 };

    const clTip = cl.loggedIn
      ? `${t('fullqa.tipClaude', 'Claude Code OAuth (API cost $0)')} · ${cl.planTier || 'OAuth'}${cl.activeQuotaPct != null ? ` · 7d ${cl.activeQuotaPct}%` : ''}${cl.expiresAt ? ` · exp ${fmtAt(cl.expiresAt)}` : ''}`
      : t('fullqa.tipClaudeOff', 'Claude OAuth not logged in');
    const cxTip = cx.loggedIn
      ? `${t('fullqa.tipCodex', 'Codex CLI OAuth (gpt-6.2-sol, API cost $0)')} · ${cx.statusText || 'ChatGPT'}`
      : t('fullqa.tipCodexOff', 'Codex OAuth not logged in');
    const e2Tip = e2.oauthPresent && !e2.expired
      ? `${t('fullqa.tipE2e', 'TesterArmy e2e OAuth')} · ${e2.expiresInHours ?? '?'}h left`
      : t('fullqa.tipE2eOff', 'e2e OAuth missing or expired');
    const bTip = t('fullqa.tipBudget', 'Daily OAuth LLM run and token counter (hard cap prevents runaway usage)');

    const pill = (name, ok, detail, tip) =>
      `<span class="fqa-pill ${ok ? 'ok' : 'warn'}" data-tip="${h(tip)}" title="${h(tip)}" tabindex="0"><span class="fqa-dot"></span><strong>${h(name)}</strong>${detail ? `<span>${h(detail)}</span>` : ''}</span>`;

    return `<div class="fqa-oauth" aria-label="OAuth & budget status">
      ${pill('Claude OAuth', cl.loggedIn, cl.activeQuotaPct != null ? `${cl.activeQuotaPct}%` : (cl.planTier || 'ok'), clTip)}
      ${pill('Codex OAuth', cx.loggedIn, cx.loggedIn ? 'sol 6.2' : 'off', cxTip)}
      ${pill('e2e', e2.oauthPresent && !e2.expired, e2.expiresInHours != null ? `${e2.expiresInHours}h` : 'off', e2Tip)}
      <span class="fqa-pill idle" data-tip="${h(bTip)}" title="${h(bTip)}" tabindex="0"><strong>${h(t('fullqa.budget', 'Today'))}</strong><span class="mono">${b.runs} runs · ${b.tokens.toLocaleString()} tok</span></span>
    </div>`;
  }

  function renderOpsStrip() {
    const creds = state.creds;
    const sched = state.schedules;
    const authReady = creds ? Boolean(creds.ready) : false;
    const authKind = creds?.authKind || 'none';
    const fields = creds?.fields || [];

    const authSummary = !creds
      ? t('fullqa.authUnknown', 'Select a project/env')
      : authReady
        ? (fields.every(f => f.status === 'auto')
          ? t('fullqa.authAutoReady', 'Auto test accounts active (AUTO)')
          : t('fullqa.authReadyDesc', 'All required credentials configured (0600 local)'))
        : t('fullqa.authNeedsInput', 'Credentials needed for authenticated Tier 2 checks');

    const authFormHtml = state.authDrawerOpen && creds ? `<form id="fqa-creds-form" class="fqa-creds-form">
      ${fields.some(f => f.supportsAuto) ? `<div class="fqa-creds-quick">
        <button type="button" class="fqa-btn-ghost" id="fqa-auto-creds" data-tip="${h(t('fullqa.tipAutoCreds', 'Automatically pick live teacher & student test accounts from the entry page'))}" title="${h(t('fullqa.tipAutoCreds', 'Automatically pick live teacher & student test accounts from the entry page'))}">${h(t('fullqa.useAuto', 'Use AUTO test accounts (1-click)'))}</button>
      </div>` : ''}
      <div class="fqa-creds-fields">
        ${fields.map(f => `<label class="fqa-input-group">
          <span>${h(f.label)} <em class="fqa-tag ${f.status === 'unset' ? 'warn' : 'ok'}">${h(f.status)}</em></span>
          <input type="${f.secret ? 'password' : 'text'}" name="${h(f.key)}" autocomplete="off" placeholder="${f.supportsAuto ? 'AUTO or account name' : (f.secret ? '••••••••' : 'Enter value')}" />
        </label>`).join('')}
      </div>
      <div class="fqa-form-actions">
        <button type="submit" class="fqa-btn-primary" ${state.savingCreds ? 'disabled' : ''}>${state.savingCreds ? h(t('fullqa.saving', 'Saving…')) : h(t('fullqa.saveCreds', 'Save to local 0600 .env'))}</button>
        <button type="button" class="fqa-btn-ghost" id="fqa-creds-cancel">${h(t('fullqa.cancel', 'Cancel'))}</button>
      </div>
    </form>` : '';

    const t1On = Boolean(sched?.tier1?.loaded || sched?.tier1?.installed);
    const t4On = Boolean(sched?.tier4?.loaded || sched?.tier4?.installed);

    return `<section class="fqa-ops">
      <article class="fqa-op-card">
        <div class="fqa-op-head">
          <div>
            <h3>${h(t('fullqa.authTitle', 'Authentication'))}</h3>
            <p class="fqa-muted">${h(authSummary)}</p>
          </div>
          <div class="fqa-op-right">
            <span class="fqa-badge ${authReady ? 'ok' : 'skip'}">${authReady ? h(t('fullqa.ready', 'Ready')) : h(t('fullqa.needsSetup', 'Setup'))}</span>
            ${fields.length > 0 ? `<button type="button" class="fqa-btn-secondary" id="fqa-creds-toggle" data-tip="${h(t('fullqa.tipAuthBtn', 'Edit local 0600 credentials for this environment (never committed to git)'))}" title="${h(t('fullqa.tipAuthBtn', 'Edit local 0600 credentials for this environment (never committed to git)'))}">${state.authDrawerOpen ? h(t('fullqa.close', 'Close')) : h(t('fullqa.editAuth', 'Configure'))}</button>` : ''}
          </div>
        </div>
        ${fields.length > 0 ? `<div class="fqa-field-pills">${fields.map(f => `<span class="fqa-mini-pill ${f.status === 'unset' ? 'warn' : 'ok'}">${h(f.key)}: ${h(f.status)}</span>`).join('')}</div>` : ''}
        ${authFormHtml}
      </article>

      <article class="fqa-op-card">
        <div class="fqa-op-head">
          <div>
            <h3>${h(t('fullqa.schedTitle', '24/7 Auto Schedule (launchd)'))}</h3>
            <p class="fqa-muted">${h(t('fullqa.schedSub', 'Toggle background checks on this Mac with one click'))}</p>
          </div>
        </div>
        <div class="fqa-sched-list">
          <div class="fqa-sched-row" data-tip="${h(t('fullqa.tipSchedT1', 'Runs Tier 1 HTTP + Chromium smoke every 15 minutes ($0 LLM). Alerts only on failure.'))}" title="${h(t('fullqa.tipSchedT1', 'Runs Tier 1 HTTP + Chromium smoke every 15 minutes ($0 LLM). Alerts only on failure.'))}">
            <div>
              <strong>${h(t('fullqa.schedT1', 'Tier 1 Heartbeat (every 15m)'))}</strong>
              <span class="fqa-muted">$0 LLM · ${t1On ? h(t('fullqa.active', 'Active')) : h(t('fullqa.off', 'Off'))}</span>
            </div>
            <button type="button" class="fqa-switch-btn" role="switch" aria-checked="${t1On ? 'true' : 'false'}" data-fqa-sched="1" ${state.togglingSched ? 'disabled' : ''}>
              <span class="switch" aria-hidden="true"></span>
            </button>
          </div>
          <div class="fqa-sched-row" data-tip="${h(t('fullqa.tipSchedT4', 'Runs Tier 4 budgeted patrol + locator healer daily at 03:30 on dev/audit (never prod).'))}" title="${h(t('fullqa.tipSchedT4', 'Runs Tier 4 budgeted patrol + locator healer daily at 03:30 on dev/audit (never prod).'))}">
            <div>
              <strong>${h(t('fullqa.schedT4', 'Tier 4 Nightly Patrol (03:30)'))}</strong>
              <span class="fqa-muted">OAuth · ${t4On ? h(t('fullqa.active', 'Active')) : h(t('fullqa.off', 'Off'))}</span>
            </div>
            <button type="button" class="fqa-switch-btn" role="switch" aria-checked="${t4On ? 'true' : 'false'}" data-fqa-sched="4" ${state.togglingSched ? 'disabled' : ''}>
              <span class="switch" aria-hidden="true"></span>
            </button>
          </div>
        </div>
      </article>
    </section>`;
  }

  function draw() {
    if (!root) return;
    const proj = currentProject();
    const quickBusy = state.runningKey === `${proj?.id}:${state.selectedEnv}:quick`;
    const headActions = `<div class="fqa-head-actions">
      <button type="button" class="fqa-btn-primary" id="fqa-quick-run" ${!proj || !state.selectedEnv || state.runningKey ? 'disabled' : ''} data-tip="${h(t('fullqa.tipQuickRun', 'Run Tier 1 (Heartbeat) + Tier 2 (Authenticated Regression) back-to-back at $0 LLM cost'))}" title="${h(t('fullqa.tipQuickRun', 'Run Tier 1 (Heartbeat) + Tier 2 (Authenticated Regression) back-to-back at $0 LLM cost'))}">
        ${quickBusy ? h(t('fullqa.running', 'Running…')) : h(t('fullqa.quickRun', 'Quick Check (T1+T2)'))}
      </button>
      <button type="button" class="fqa-btn-secondary" id="fqa-refresh" ${state.loading ? 'disabled' : ''} data-tip="${h(t('fullqa.tipRefresh', 'Reload latest runs, OAuth status, credentials, and schedules'))}" title="${h(t('fullqa.tipRefresh', 'Reload latest runs, OAuth status, credentials, and schedules'))}">
        ${state.loading ? h(t('fullqa.loading', 'Loading…')) : h(t('fullqa.refresh', 'Refresh'))}
      </button>
    </div>`;

    const head = viewHead('fullqa', t('menu.fullqa', 'FullQA'), t('fullqa.sub', '4-tier deterministic + isolated OAuth QA'), headActions);

    if (!state.installed) {
      root.innerHTML = `${head}<div class="fqa-empty"><h3>${h(t('fullqa.notInstalled', 'FullQA CLI not found'))}</h3><p class="fqa-muted">${h(state.hint)}</p></div>`;
      root.querySelector('#fqa-refresh')?.addEventListener('click', () => void refresh());
      return;
    }

    const latestMap = proj?.latest || {};
    const tierCards = TIERS.map(meta => {
      const rec = latestMap[`${state.selectedEnv}:tier${meta.tier}`];
      const status = rec?.status || 'idle';
      const busy = state.runningKey === `${proj?.id}:${state.selectedEnv}:${meta.tier}`;
      const tip = t(meta.tipKey, t(meta.descKey));
      return `<article class="fqa-tier-card" data-tip="${h(tip)}" title="${h(tip)}">
        <div class="fqa-tier-top">
          <strong>${h(t(meta.titleKey, `Tier ${meta.tier}`))}</strong>
          <span class="fqa-badge ${statusTone(status)}">${h(statusText(status))}</span>
        </div>
        <p class="fqa-tier-desc">${h(t(meta.descKey, ''))} · <span class="mono">${h(meta.cost)}</span></p>
        <p class="fqa-tier-meta">${rec ? `${h(rec.summary || '')} · ${h(fmtMs(rec.durationMs))} · ${h(fmtAt(rec.finishedAt))}` : h(t('fullqa.neverRun', 'Not run yet'))}</p>
        <div class="fqa-tier-actions">
          <button type="button" class="fqa-btn-secondary" data-fqa-run="${meta.tier}" ${!proj || !state.selectedEnv || state.runningKey ? 'disabled' : ''}>
            ${busy ? h(t('fullqa.running', 'Running…')) : h(t('fullqa.runNow', 'Run'))}
          </button>
        </div>
      </article>`;
    }).join('');

    const visibleRuns = filteredRuns();
    const selectedRun = visibleRuns.find(r => r.runId === state.selectedRunId) || visibleRuns[0] || null;
    const filters = [
      ['all', t('fullqa.filterAll', 'All')],
      ['1', 'T1'],
      ['2', 'T2'],
      ['3', 'T3'],
      ['4', 'T4'],
      ['failed', t('fullqa.filterFailed', 'Failed')],
    ];

    const runsHtml = visibleRuns.length === 0
      ? `<p class="fqa-muted fqa-empty-inline">${h(t('fullqa.noRuns', 'No runs recorded yet. Click Quick Check (T1+T2) above to run your first check.'))}</p>`
      : `<ul class="fqa-runs">${visibleRuns.map(r => `
        <li>
          <button type="button" class="fqa-run-row ${selectedRun?.runId === r.runId ? 'active' : ''}" data-fqa-select="${h(r.runId)}">
            <span class="fqa-badge ${statusTone(r.status)}">${h(statusText(r.status))}</span>
            <span class="fqa-run-id mono">${h(r.env)} · T${h(String(r.tier))}</span>
            <span class="fqa-run-sum">${h(r.summary || '')}</span>
            <span class="fqa-run-time mono">${h(fmtMs(r.durationMs))} · ${h(fmtAt(r.finishedAt))}</span>
          </button>
        </li>`).join('')}</ul>`;

    const detailHtml = selectedRun ? `<div class="fqa-detail">
      <div class="fqa-detail-head">
        <div>
          <strong class="mono">${h(selectedRun.runId)}</strong>
          <p class="fqa-muted">${h(selectedRun.summary || '')}</p>
        </div>
        <div class="fqa-detail-badges">
          ${selectedRun.leakScan ? `<span class="fqa-badge ${selectedRun.leakScan.ok ? 'ok' : 'fail'}" data-tip="${h(t('fullqa.tipLeakScan', 'Post-run artifact scan verifying zero raw JWTs or secrets were saved'))}" title="${h(t('fullqa.tipLeakScan', 'Post-run artifact scan verifying zero raw JWTs or secrets were saved'))}">${selectedRun.leakScan.ok ? h(t('fullqa.leakClean', '0 leaks')) : 'LEAK'}</span>` : ''}
          <span class="fqa-badge ${statusTone(selectedRun.status)}">${h(statusText(selectedRun.status))}</span>
        </div>
      </div>
      <ul class="fqa-checks">${(selectedRun.checks || []).map(c => `
        <li class="fqa-check-row">
          <span class="fqa-badge ${statusTone(c.status)}">${h(statusText(c.status))}</span>
          <code class="mono">${h(c.id || '')}</code>
          <span class="fqa-check-detail">${h(c.detail || '')}</span>
          <span class="fqa-muted mono">${h(fmtMs(c.durationMs))}</span>
          ${c.evidence?.screenshot ? `<button type="button" class="fqa-btn-ghost" data-fqa-art="${h(selectedRun.runId)}" data-fqa-file="${h(c.evidence.screenshot)}">${h(t('fullqa.viewShot', 'Screenshot'))}</button>` : ''}
          ${c.evidence?.snapshot ? `<button type="button" class="fqa-btn-ghost" data-fqa-art="${h(selectedRun.runId)}" data-fqa-file="${h(c.evidence.snapshot)}">${h(t('fullqa.viewDom', 'DOM'))}</button>` : ''}
        </li>`).join('')}</ul>
      ${(selectedRun.newSideEffects || []).length > 0 ? `<div class="fqa-warn-box">
        <strong>${h(t('fullqa.newSideEffects', 'New Side Effects'))} (${selectedRun.newSideEffects.length})</strong>
        <ul>${selectedRun.newSideEffects.map(s => `<li>[${h(s.kind)}] ${h(s.message)}</li>`).join('')}</ul>
      </div>` : ''}
      ${(selectedRun.ignoredSideEffects || []).length > 0 ? `<details class="fqa-ignored">
        <summary>${h(t('fullqa.ignoredSideEffects', 'Ignored known noise'))} (${selectedRun.ignoredSideEffects.length})</summary>
        <ul>${selectedRun.ignoredSideEffects.map(s => `<li>[${h(s.kind)}] ${h(s.message)}</li>`).join('')}</ul>
      </details>` : ''}
      ${state.artifactPreview ? `<div class="fqa-artifact">
        <div class="fqa-detail-head">
          <strong class="mono">${h(state.artifactPreview.fileName)}</strong>
          <button type="button" class="fqa-btn-ghost" id="fqa-close-art">${h(t('fullqa.close', 'Close'))}</button>
        </div>
        ${state.artifactPreview.dataUrl ? `<img src="${h(state.artifactPreview.dataUrl)}" alt="Failure screenshot" />` : `<pre class="mono">${h(state.artifactPreview.text || '')}</pre>`}
      </div>` : ''}
    </div>` : '';

    const propsHtml = state.proposals.length === 0
      ? `<p class="fqa-muted fqa-empty-inline">${h(t('fullqa.noProposals', 'No pending Tier 3/4 proposals.'))}</p>`
      : `<ul class="fqa-proposals">${state.proposals.map(p => `
        <li class="fqa-prop-item">
          <div class="fqa-prop-main">
            <strong>${h(p.title || p.id)}</strong>
            <span class="fqa-muted">${h(p.kind || '')} · ${h(p.env || '')} · ${h(fmtAt(p.createdAt))}</span>
            ${p.code ? `<details class="fqa-prop-code"><summary>${h(t('fullqa.viewCode', 'Preview generated test'))}</summary><pre class="mono">${h(p.code)}</pre></details>` : ''}
          </div>
          <button type="button" class="fqa-btn-secondary" data-fqa-promote="${h(p.id)}" data-tip="${h(t('fullqa.tipPromote', 'Creates a review card in Inbox — never auto-merges into code'))}" title="${h(t('fullqa.tipPromote', 'Creates a review card in Inbox — never auto-merges into code'))}">${h(t('fullqa.sendInbox', 'Send to Inbox'))}</button>
        </li>`).join('')}</ul>`;

    root.innerHTML = `${head}
      <div class="fqa-bar">
        <label class="fqa-select-wrap" data-tip="${h(t('fullqa.tipProject', 'Switch between registered FullQA projects'))}" title="${h(t('fullqa.tipProject', 'Switch between registered FullQA projects'))}">
          <span>${h(t('fullqa.project', 'Project'))}</span>
          <select id="fqa-project">
            ${state.projects.map(p => `<option value="${h(p.id)}" ${p.id === state.selectedProject ? 'selected' : ''}>${h(p.name || p.id)}</option>`).join('')}
          </select>
        </label>
        <div class="fqa-env-seg" role="group" aria-label="${h(t('fullqa.env', 'Environment'))}">
          ${(proj?.envs || []).map(e => `<button type="button" class="fqa-seg-btn ${e === state.selectedEnv ? 'active' : ''}" data-fqa-env="${h(e)}" aria-pressed="${e === state.selectedEnv ? 'true' : 'false'}">${h(e)}</button>`).join('')}
        </div>
        ${renderOauthBar()}
      </div>
      ${state.error ? `<p class="fqa-error" role="alert">${h(state.error)}</p>` : ''}
      ${renderOpsStrip()}
      <section class="fqa-tiers" aria-label="QA Tiers">${tierCards}</section>
      <div class="fqa-split">
        <section class="fqa-card">
          <div class="fqa-card-head">
            <h3>${h(t('fullqa.recentRuns', 'Recent Runs'))} <span class="fqa-muted">(${visibleRuns.length})</span></h3>
            <div class="fqa-filters" role="group" aria-label="Filter runs">
              ${filters.map(([key, lbl]) => `<button type="button" class="fqa-chip ${state.runFilter === key ? 'active' : ''}" data-fqa-filter="${h(key)}">${h(lbl)}</button>`).join('')}
            </div>
          </div>
          ${runsHtml}
          ${detailHtml}
        </section>
        <section class="fqa-card">
          <div class="fqa-card-head">
            <h3>${h(t('fullqa.proposals', 'Proposals (Approval Required)'))} <span class="fqa-muted">(${state.proposals.length})</span></h3>
          </div>
          ${propsHtml}
        </section>
      </div>`;

    root.querySelector('#fqa-quick-run')?.addEventListener('click', () => void triggerRun('quick'));
    root.querySelector('#fqa-refresh')?.addEventListener('click', () => void refresh());
    root.querySelector('#fqa-project')?.addEventListener('change', async ev => {
      state.selectedProject = ev.target.value;
      const next = currentProject();
      state.selectedEnv = next?.envs?.[0] || '';
      state.selectedRunId = '';
      state.artifactPreview = null;
      state.authDrawerOpen = false;
      await loadProjectDetails(state.selectedProject, state.selectedEnv).catch(err => { state.error = err.message; });
      draw();
    });
    for (const btn of root.querySelectorAll('[data-fqa-env]')) {
      btn.addEventListener('click', async () => {
        state.selectedEnv = btn.dataset.fqaEnv;
        state.authDrawerOpen = false;
        await loadProjectDetails(state.selectedProject, state.selectedEnv).catch(err => { state.error = err.message; });
        draw();
      });
    }
    root.querySelector('#fqa-creds-toggle')?.addEventListener('click', () => {
      state.authDrawerOpen = !state.authDrawerOpen;
      draw();
    });
    root.querySelector('#fqa-creds-cancel')?.addEventListener('click', () => {
      state.authDrawerOpen = false;
      draw();
    });
    root.querySelector('#fqa-auto-creds')?.addEventListener('click', () => {
      const vars = {};
      for (const f of state.creds?.fields || []) {
        if (f.supportsAuto) vars[f.key] = 'AUTO';
      }
      void saveCreds(vars);
    });
    root.querySelector('#fqa-creds-form')?.addEventListener('submit', ev => {
      ev.preventDefault();
      const fd = new FormData(ev.currentTarget);
      const vars = {};
      for (const [k, v] of fd.entries()) {
        const clean = String(v || '').trim();
        if (clean) vars[k] = clean;
      }
      if (Object.keys(vars).length === 0) {
        state.error = t('fullqa.credsEmpty', 'Enter at least one value to save.');
        draw();
        return;
      }
      void saveCreds(vars);
    });
    for (const btn of root.querySelectorAll('[data-fqa-sched]')) {
      btn.addEventListener('click', () => {
        const tier = Number(btn.dataset.fqaSched);
        const currentlyOn = btn.getAttribute('aria-checked') === 'true';
        void toggleSchedule(tier, !currentlyOn);
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-run]')) {
      btn.addEventListener('click', () => void triggerRun(Number(btn.dataset.fqaRun)));
    }
    for (const btn of root.querySelectorAll('[data-fqa-filter]')) {
      btn.addEventListener('click', () => {
        state.runFilter = btn.dataset.fqaFilter;
        draw();
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-select]')) {
      btn.addEventListener('click', () => {
        state.selectedRunId = btn.dataset.fqaSelect;
        state.artifactPreview = null;
        draw();
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-promote]')) {
      btn.addEventListener('click', () => void promoteProposal(btn.dataset.fqaPromote));
    }
    for (const btn of root.querySelectorAll('[data-fqa-art]')) {
      btn.addEventListener('click', () => void loadArtifact(btn.dataset.fqaArt, btn.dataset.fqaFile));
    }
    root.querySelector('#fqa-close-art')?.addEventListener('click', () => {
      state.artifactPreview = null;
      draw();
    });
  }

  return {
    render(lang) {
      state.lang = lang || 'en';
      draw();
      if (!state.loadedOnce && !state.loading) void refresh();
    },
    refresh,
    isBusy: () => Boolean(state.runningKey || state.savingCreds || state.togglingSched),
  };
}
