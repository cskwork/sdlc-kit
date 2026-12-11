// FullQA workspace view: Quiet-Monolith 4-tier QA dashboard with 1-click actions,
// in-app 0600 credential setup, 24/7 launchd schedule switches, and hover/focus tooltips.

const TIERS = [
  { tier: 1, cost: '$0', titleKey: 'fullqa.t1', descKey: 'fullqa.t1Desc', tipKey: 'fullqa.t1Tip' },
  { tier: 2, cost: '$0', titleKey: 'fullqa.t2', descKey: 'fullqa.t2Desc', tipKey: 'fullqa.t2Tip' },
  { tier: 3, cost: 'OAuth', titleKey: 'fullqa.t3', descKey: 'fullqa.t3Desc', tipKey: 'fullqa.t3Tip' },
  { tier: 4, cost: 'OAuth', titleKey: 'fullqa.t4', descKey: 'fullqa.t4Desc', tipKey: 'fullqa.t4Tip' },
];

function stripAnsi(text) {
  return String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
}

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
    verifications: {},
    resolutions: {},
    ignoreRules: { console: [], pageerror: [], network: [], business: [] },
    verifyingKey: '',
    resolvingKey: '',
    recheckingKey: '',
    batchVerifying: null,
    batchResolving: false,
    ignoringKey: '',
    promotingKey: '',
    proposals: [],
    creds: null,
    schedules: null,
    schedIntervalMin: 15,
    schedDailyTime: '08:00',
    authDrawerOpen: false,
    selectedRunId: '',
    runCollapsed: false,
    focusedCheckId: '',
    artifactPreview: null,
    artifactLoading: false,
    artifactError: '',
    artifactObjectUrl: '',
    artifactBlob: null,
  };

  const t = (key, fallback = key, vars = null) => {
    const val = typeof tr === 'function' ? tr(key) : '';
    let out = val && val !== key ? val : fallback;
    if (vars && typeof out === 'string') {
      for (const [k, v] of Object.entries(vars)) {
        out = out.replaceAll(`{${k}}`, String(v));
      }
    }
    return out;
  };

  const statusText = status => {
    if (status === 'passed') return t('fullqa.stPassed', 'Passed');
    if (status === 'failed') return t('fullqa.stFailed', 'Failed');
    if (status === 'skipped') return t('fullqa.stSkipped', 'Skipped');
    return t('fullqa.stIdle', 'Idle');
  };

  const tierShort = tier => t(`fullqa.tierShort${tier}`, `T${tier}`);

  const fieldLabel = f => {
    if (f.fieldRole === 'teacher') return t('fullqa.roleTeacher', 'Teacher account');
    if (f.fieldRole === 'student') return t('fullqa.roleStudent', 'Student account');
    if (f.fieldRole === 'username') return t('fullqa.roleUsername', 'Login ID');
    if (f.fieldRole === 'password') return t('fullqa.rolePassword', 'Password');
    if (f.fieldRole === 'siteCode') return t('fullqa.roleSiteCode', 'Site code');
    if (f.fieldRole === 'token') return t('fullqa.roleToken', 'Access token');
    return f.label || f.key;
  };

  const fieldStatusLabel = st => {
    if (st === 'auto') return t('fullqa.fieldAuto', 'Auto');
    if (st === 'set') return t('fullqa.fieldSet', 'Saved');
    return t('fullqa.fieldUnset', 'Not set');
  };

  const resolutionFor = (runId, checkId) => {
    if (!runId || !checkId) return null;
    return state.resolutions[`${runId}:${checkId}`] || null;
  };

  const effectiveStatus = (check, run) => {
    if (!check) return 'idle';
    if (check.status === 'failed' && resolutionFor(run?.runId, check.id)) return 'passed';
    return check.status || 'idle';
  };

  const effectiveRunStatus = r => {
    if (!r) return 'idle';
    if (Array.isArray(r.checks) && r.checks.length > 0) {
      const hasFail = r.checks.some(c => effectiveStatus(c, r) === 'failed');
      if (!hasFail && r.status === 'failed' && (!r.leakScan || r.leakScan.ok !== false)) {
        return 'passed';
      }
    }
    return r.status || 'idle';
  };

  const formatRunSummary = r => {
    if (Array.isArray(r?.checks) && r.checks.length > 0) {
      let passed = 0;
      let failed = 0;
      let skipped = 0;
      for (const c of r.checks) {
        const st = effectiveStatus(c, r);
        if (st === 'passed') passed += 1;
        else if (st === 'failed') failed += 1;
        else if (st === 'skipped') skipped += 1;
      }
      const parts = [
        `${t('fullqa.stPassed', 'Passed')} ${passed}`,
        ...(failed ? [`${t('fullqa.stFailed', 'Failed')} ${failed}`] : []),
        ...(skipped ? [`${t('fullqa.stSkipped', 'Skipped')} ${skipped}`] : []),
      ];
      return parts.join(' · ');
    }
    if (r?.counts && typeof r.counts.total === 'number' && r.counts.total > 0) {
      const parts = [
        `${t('fullqa.stPassed', 'Passed')} ${r.counts.passed || 0}`,
        ...(r.counts.failed ? [`${t('fullqa.stFailed', 'Failed')} ${r.counts.failed}`] : []),
        ...(r.counts.skipped ? [`${t('fullqa.stSkipped', 'Skipped')} ${r.counts.skipped}`] : []),
      ];
      return parts.join(' · ');
    }
    return r?.summary || '';
  };

  const formatProposal = p => {
    const raw = String(p.title || p.id || '');
    let scope = p.scope || '';
    if (!scope && /\[Tier\s*3\s+direct\]/i.test(raw)) scope = 'direct';
    if (!scope && /\[Tier\s*3\s+blast-radius\]/i.test(raw)) scope = 'blast-radius';
    const title = raw.replace(/^\[Tier\s*\d+[^\]]*\]\s*/i, '').trim() || p.id;
    const kindBadge = p.kind === 'locator-heal'
      ? t('fullqa.propKindHeal', 'Fix broken selector')
      : t('fullqa.propKindTest', 'Add auto test');
    const scopeBadge = scope === 'direct'
      ? t('fullqa.propScopeDirect', 'Changed page')
      : scope === 'blast-radius'
        ? t('fullqa.propScopeBlast', 'Related page')
        : '';
    return { title, kindBadge, scopeBadge, reason: p.reason || '' };
  };

  function currentProject() {
    return state.projects.find(p => p.id === state.selectedProject) || state.projects[0] || null;
  }

  async function loadProjectDetails(projectId, envName) {
    if (!projectId) {
      state.runs = [];
      state.verifications = {};
      state.resolutions = {};
      state.ignoreRules = { console: [], pageerror: [], network: [], business: [] };
      state.proposals = [];
      state.creds = null;
      state.schedules = null;
      return;
    }
    const data = await post({ op: 'runs', project: projectId, env: envName || undefined, limit: 30 });
    state.runs = Array.isArray(data.runs) ? data.runs : [];
    state.verifications = data.verifications && typeof data.verifications === 'object' ? data.verifications : {};
    state.resolutions = data.resolutions && typeof data.resolutions === 'object' ? data.resolutions : {};
    state.ignoreRules = data.ignoreRules && typeof data.ignoreRules === 'object'
      ? data.ignoreRules
      : { console: [], pageerror: [], network: [], business: [] };
    state.proposals = Array.isArray(data.proposals) ? data.proposals : [];
    state.creds = data.creds || null;
    state.schedules = data.schedules || null;
    state.schedIntervalMin = Number(data.schedules?.tier1?.intervalMinutes) || 15;
    state.schedDailyTime = data.schedules?.tier4?.time || '08:00';
    if (state.selectedRunId && !state.runs.some(r => r.runId === state.selectedRunId)) {
      state.selectedRunId = '';
      clearArtifactPreview();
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
      if (res.run?.runId) {
        state.selectedRunId = res.run.runId;
        state.runCollapsed = false;
      }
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

  async function toggleSchedule(tier, enabled, extra = {}) {
    const proj = currentProject();
    if (!proj || !state.selectedEnv || state.togglingSched) return;
    state.togglingSched = tier;
    state.error = '';
    draw();
    try {
      const payload = {
        op: 'schedule-toggle',
        project: proj.id,
        env: state.selectedEnv,
        tier,
        enabled,
        ...(tier === 1 ? { intervalMin: extra.intervalMin ?? state.schedIntervalMin } : {}),
        ...(tier === 4 ? { time: extra.time ?? state.schedDailyTime } : {}),
      };
      const res = await post(payload);
      if (res.schedules) {
        state.schedules = res.schedules;
        state.schedIntervalMin = Number(res.schedules.tier1?.intervalMinutes) || state.schedIntervalMin;
        state.schedDailyTime = res.schedules.tier4?.time || state.schedDailyTime;
      }
      toast?.(enabled
        ? t('fullqa.schedOnToast', `Tier ${tier} schedule saved`)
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

  function clearArtifactPreview() {
    if (state.artifactObjectUrl && typeof globalThis.URL?.revokeObjectURL === 'function') {
      try { globalThis.URL.revokeObjectURL(state.artifactObjectUrl); } catch { /* ignore */ }
    }
    state.artifactObjectUrl = '';
    state.artifactBlob = null;
    state.artifactPreview = null;
    state.artifactLoading = false;
    state.artifactError = '';
  }

  function artifactToBlob(art) {
    if (!art) return { blob: null, url: '' };
    let b64 = typeof art.base64 === 'string' ? art.base64 : '';
    let mime = art.mime || art.kind || 'image/png';
    if (!b64 && typeof art.dataUrl === 'string' && art.dataUrl.startsWith('data:')) {
      const m = art.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        mime = m[1];
        b64 = m[2];
      }
    }
    if (!b64) return { blob: null, url: '' };
    try {
      let bytes;
      if (typeof globalThis.atob === 'function') {
        const bin = globalThis.atob(b64);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      } else if (typeof globalThis.Buffer === 'function') {
        bytes = Uint8Array.from(globalThis.Buffer.from(b64, 'base64'));
      } else {
        return { blob: null, url: '' };
      }
      if (typeof globalThis.Blob === 'function' && typeof globalThis.URL?.createObjectURL === 'function') {
        const blob = new globalThis.Blob([bytes], { type: mime });
        return { blob, url: globalThis.URL.createObjectURL(blob) };
      }
    } catch { /* fall through */ }
    return { blob: null, url: '' };
  }

  async function copyArtifactImage() {
    if (!state.artifactBlob) return;
    try {
      if (typeof globalThis.ClipboardItem === 'function' && typeof globalThis.navigator?.clipboard?.write === 'function') {
        await globalThis.navigator.clipboard.write([new globalThis.ClipboardItem({ 'image/png': state.artifactBlob })]);
        toast?.(t('fullqa.artImgCopied', 'Screenshot image copied to clipboard'));
        return;
      }
    } catch { /* fall through */ }
    toast?.(t('fullqa.artImgCopyUnsupported', 'Image clipboard copy is not supported in this browser.'));
  }

  async function loadArtifact(runId, filePath, checkTitle = '') {
    const proj = currentProject();
    if (!proj || !filePath) return;
    const fileName = String(filePath).split('/').pop();
    clearArtifactPreview();
    state.artifactLoading = true;
    state.artifactPreview = { fileName, checkTitle, kind: '', blobUrl: '', text: '', zoom: false };
    draw();
    try {
      const res = await post({ op: 'artifact', project: proj.id, runId, file: fileName });
      const { blob, url: blobUrl } = (res.kind === 'image/png' || res.base64 || res.dataUrl) ? artifactToBlob(res) : { blob: null, url: '' };
      state.artifactBlob = blob;
      state.artifactObjectUrl = blobUrl;
      state.artifactPreview = {
        fileName: res.fileName || fileName,
        checkTitle,
        kind: res.kind || 'text/plain',
        blobUrl,
        text: res.text || '',
        zoom: false,
      };
      state.artifactLoading = false;
      state.artifactError = (res.kind === 'image/png' && !blobUrl)
        ? t('fullqa.artDecodeErr', 'Could not decode screenshot image.')
        : '';
      draw();
    } catch (err) {
      state.artifactLoading = false;
      state.artifactError = err?.message || t('fullqa.artLoadErr', 'Failed to open artifact');
      draw();
    }
  }

  function verificationFor(runId, checkId) {
    if (!runId || !checkId) return null;
    return state.verifications[`${runId}:${checkId}`] || null;
  }

  async function verifyCheckAction(runId, checkId) {
    const proj = currentProject();
    if (!proj || !runId || !checkId || state.verifyingKey) return;
    const key = `${runId}:${checkId}`;
    state.verifyingKey = key;
    state.error = '';
    draw();
    try {
      const res = await post({ op: 'verify', project: proj.id, runId, checkId });
      if (res?.verification) {
        state.verifications[key] = res.verification;
        toast?.(`${t('fullqa.verifyDone', 'AI verification complete')}: ${verdictLabel(res.verification.verdict)}`);
      }
    } catch (err) {
      state.error = err?.message || t('fullqa.verifyErr', 'AI verification failed');
    } finally {
      state.verifyingKey = '';
      draw();
    }
  }

  async function promoteCheckAction(runId, checkId) {
    const proj = currentProject();
    if (!proj || !runId || !checkId || state.promotingKey) return;
    const run = state.runs.find(r => r.runId === runId);
    const check = run?.checks?.find(c => (c.id || '') === checkId);
    if (!run || !check) return;
    const key = `${runId}:${checkId}`;
    state.promotingKey = key;
    draw();
    try {
      const v = verificationFor(runId, checkId);
      const verdictSummary = v
        ? `${verdictLabel(v.verdict)} (${v.confidence}%) — ${v.summary}${v.rootCause ? `\n원인 추정: ${v.rootCause}` : ''}`
        : '';
      const reproText = formatReproPlainText(check, run, proj.name || proj.id);
      const res = await post({
        op: 'promote-check',
        project: proj.id,
        env: run.env || state.selectedEnv || 'dev',
        runId,
        checkId,
        title: check.title || checkId,
        reproText,
        verdictSummary,
      });
      toast?.(`${t('fullqa.promoted', 'Sent to Inbox')}: ${res.createdId}`);
    } catch (err) {
      state.error = err?.message || 'Failed to send issue to Inbox';
    } finally {
      state.promotingKey = '';
      draw();
    }
  }

  function verdictLabel(verdict) {
    if (verdict === 'valid_bug') return t('fullqa.verdictValid', 'Valid Issue');
    if (verdict === 'transient') return t('fullqa.verdictTransient', 'Transient Glitch');
    if (verdict === 'test_issue') return t('fullqa.verdictTest', 'Test / Env Issue');
    return t('fullqa.verdictHuman', 'Needs Review');
  }

  function verdictTone(verdict) {
    if (verdict === 'valid_bug') return 'fail';
    if (verdict === 'transient') return 'ok';
    if (verdict === 'test_issue') return 'skip';
    return 'idle';
  }

  async function resolveCheckAction(runId, checkId, { undo = false } = {}) {
    const proj = currentProject();
    if (!proj || !runId || !checkId || state.resolvingKey) return;
    const key = `${runId}:${checkId}`;
    state.resolvingKey = key;
    state.error = '';
    draw();
    try {
      const v = verificationFor(runId, checkId);
      const res = await post({
        op: 'resolve',
        project: proj.id,
        runId,
        checkId,
        undo,
        ...(undo ? {} : { verdict: v?.verdict || '', note: v?.summary ? v.summary.slice(0, 160) : 'confirmed normal by user' }),
      });
      if (res?.resolutions && typeof res.resolutions === 'object') {
        state.resolutions = res.resolutions;
      } else if (undo) {
        delete state.resolutions[key];
      } else if (res?.resolution) {
        state.resolutions[key] = res.resolution;
      }
      toast?.(undo
        ? t('fullqa.unresolvedToast', 'Reopened as failed')
        : t('fullqa.resolvedToast', 'Marked as normal'));
    } catch (err) {
      state.error = err?.message || 'Failed to update resolution';
    } finally {
      state.resolvingKey = '';
      draw();
    }
  }

  async function recheckCheckAction(runId, checkId) {
    const proj = currentProject();
    if (!proj || !runId || !checkId || state.recheckingKey) return;
    const key = `${runId}:${checkId}`;
    state.recheckingKey = key;
    state.error = '';
    draw();
    try {
      const res = await post({ op: 'recheck', project: proj.id, runId, checkId });
      const rec = res?.recheck;
      if (rec?.resolved && rec.resolution) {
        state.resolutions[key] = rec.resolution;
        toast?.(t('fullqa.recheckPassToast', 'Re-check passed — switched to normal'));
      } else {
        toast?.(`${t('fullqa.recheckFailToast', 'Still failing on live re-check')}${rec?.detail ? `: ${rec.detail.slice(0, 120)}` : ''}`);
      }
    } catch (err) {
      state.error = err?.message || 'Single-check recheck failed';
    } finally {
      state.recheckingKey = '';
      draw();
    }
  }

  async function verifyAllFailedAction(items) {
    const proj = currentProject();
    const targets = (items || []).filter(it => it.runId && it.checkId && !verificationFor(it.runId, it.checkId));
    if (!proj || targets.length === 0 || state.batchVerifying || state.verifyingKey) return;
    state.batchVerifying = { done: 0, total: targets.length };
    state.error = '';
    draw();
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const it = targets[i];
        state.batchVerifying = { done: i, total: targets.length };
        draw();
        const res = await post({ op: 'verify', project: proj.id, runId: it.runId, checkId: it.checkId });
        if (res?.verification) {
          state.verifications[`${it.runId}:${it.checkId}`] = res.verification;
        }
      }
      toast?.(`${t('fullqa.verifyDone', 'AI verification complete')} (${targets.length})`);
    } catch (err) {
      state.error = err?.message || t('fullqa.verifyErr', 'AI verification failed');
    } finally {
      state.batchVerifying = null;
      draw();
    }
  }

  async function resolveTransientBatchAction(items) {
    const proj = currentProject();
    if (!proj || !Array.isArray(items) || items.length === 0 || state.batchResolving) return;
    state.batchResolving = true;
    state.error = '';
    draw();
    try {
      const payloadItems = items.map(it => {
        const v = verificationFor(it.runId, it.checkId);
        return { runId: it.runId, checkId: it.checkId, verdict: v?.verdict || 'transient', note: v?.summary ? v.summary.slice(0, 160) : 'batch transient resolve' };
      });
      const res = await post({ op: 'resolve-batch', project: proj.id, items: payloadItems });
      if (res?.resolutions && typeof res.resolutions === 'object') {
        state.resolutions = res.resolutions;
      } else {
        for (const it of payloadItems) {
          state.resolutions[`${it.runId}:${it.checkId}`] = { key: `${it.runId}:${it.checkId}`, status: 'resolved_ok', by: 'user' };
        }
      }
      toast?.(t('fullqa.batchResolvedToast', `Marked ${payloadItems.length} transient item(s) as normal`, { n: payloadItems.length }));
    } catch (err) {
      state.error = err?.message || 'Batch resolve failed';
    } finally {
      state.batchResolving = false;
      draw();
    }
  }

  function parseSideEffectLine(line) {
    const raw = String(line || '').trim();
    const m = raw.match(/^\[([^\]]+)\]\s*(.+)$/);
    const rawKind = (m ? m[1] : '').toLowerCase();
    const msg = (m ? m[2] : raw).trim();
    let kind = 'console';
    if (rawKind === 'pageerror') kind = 'pageerror';
    else if (rawKind === 'business') kind = 'business';
    else if (rawKind === 'network' || rawKind.includes('http') || rawKind.includes('5xx') || /^https?:\/\//i.test(msg)) kind = 'network';
    // Strip volatile query strings before regex-escaping so the ignore rule stays reusable
    const cleaned = msg.replace(/\?[^\s)]+/g, '').slice(0, 140).trim();
    const pattern = cleaned.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { kind, pattern };
  }

  async function addIgnoreRuleAction(kind, pattern) {
    const proj = currentProject();
    if (!proj || !kind || !pattern || state.ignoringKey) return;
    state.ignoringKey = `${kind}:${pattern}`;
    state.error = '';
    draw();
    try {
      const res = await post({ op: 'ignore-add', project: proj.id, kind, pattern });
      if (res?.ignoreRules) state.ignoreRules = res.ignoreRules;
      toast?.(t('fullqa.ignoreAddedToast', 'Added pattern to ignore.yaml'));
    } catch (err) {
      state.error = err?.message || 'Failed to add ignore rule';
    } finally {
      state.ignoringKey = '';
      draw();
    }
  }

  async function removeIgnoreRuleAction(kind, pattern) {
    const proj = currentProject();
    if (!proj || !kind || !pattern || state.ignoringKey) return;
    state.ignoringKey = `${kind}:${pattern}`;
    state.error = '';
    draw();
    try {
      const res = await post({ op: 'ignore-remove', project: proj.id, kind, pattern });
      if (res?.ignoreRules) state.ignoreRules = res.ignoreRules;
      toast?.(t('fullqa.ignoreRemovedToast', 'Removed pattern from ignore.yaml'));
    } catch (err) {
      state.error = err?.message || 'Failed to remove ignore rule';
    } finally {
      state.ignoringKey = '';
      draw();
    }
  }

  function renderTrendDots(checkId, envName) {
    if (!checkId) return '';
    const points = [];
    for (const r of state.runs) {
      if (envName && r.env !== envName) continue;
      const found = (r.checks || []).find(c => c.id === checkId);
      if (!found) continue;
      const eff = effectiveStatus(found, r);
      const isResolved = found.status === 'failed' && eff === 'passed';
      points.push({
        tone: isResolved ? 'is-resolved' : (eff === 'passed' ? 'is-ok' : eff === 'failed' ? 'is-fail' : 'is-skip'),
        ok: eff === 'passed',
        fail: eff === 'failed',
      });
      if (points.length >= 5) break;
    }
    if (points.length < 2) return '';
    const chrono = [...points].reverse();
    const okCount = chrono.filter(p => p.ok).length;
    const failCount = chrono.filter(p => p.fail).length;
    const latest = chrono[chrono.length - 1];
    const prev = chrono[chrono.length - 2];
    let tag = t('fullqa.trendStable', 'Stable');
    if (latest.fail && prev.ok && failCount === 1) tag = t('fullqa.trendNewFail', 'New failure (previously passing)');
    else if (latest.fail && prev.fail) tag = t('fullqa.trendRecurring', 'Recurring failure');
    else if (failCount > 0 && okCount > 0) tag = t('fullqa.trendFlaky', 'Intermittent');
    const tip = t('fullqa.trendTip', `Last ${chrono.length} runs: ${okCount} passed · ${failCount} failed (${tag})`, {
      n: chrono.length,
      ok: okCount,
      fail: failCount,
      tag,
    });
    return `<span class="fqa-trend-dots" data-tip="${h(tip)}" title="${h(tip)}" aria-label="${h(tip)}">${chrono.map(p => `<span class="fqa-trend-dot ${p.tone}"></span>`).join('')}</span>`;
  }

  function renderIgnoreManager() {
    const entries = [];
    for (const kind of ['console', 'pageerror', 'network', 'business']) {
      for (const pat of state.ignoreRules?.[kind] || []) {
        entries.push({ kind, pat });
      }
    }
    return `<details class="fqa-ignore-mgr">
      <summary>${h(t('fullqa.ignoreMgrTitle', `Ignored noise rules (${entries.length})`, { n: entries.length }))}</summary>
      ${entries.length === 0
        ? `<p class="fqa-muted">${h(t('fullqa.ignoreMgrEmpty', 'No custom ignore rules configured.'))}</p>`
        : `<ul class="fqa-ignore-list">${entries.map(e => `
          <li class="fqa-ignore-row">
            <span class="fqa-mini-pill">${h(e.kind)}</span>
            <code class="fqa-ignore-pat mono">${h(e.pat)}</code>
            <button type="button" class="fqa-btn-ghost fqa-ignore-btn" data-fqa-unignore-kind="${h(e.kind)}" data-fqa-unignore-pat="${h(e.pat)}" ${state.ignoringKey ? 'disabled' : ''}>${h(t('fullqa.ignoreRemoveBtn', 'Remove'))}</button>
          </li>`).join('')}</ul>`}
    </details>`;
  }

  function filteredRuns() {
    return state.runs.filter(r => {
      if (state.runFilter === 'all') return true;
      if (state.runFilter === 'failed') return r.status === 'failed';
      return String(r.tier) === state.runFilter;
    });
  }

  function statusRank(status) {
    if (status === 'failed') return 0;
    if (status === 'skipped') return 1;
    return 2;
  }

  function safeHttpUrl(raw) {
    const s = String(raw || '').trim();
    if (!/^https?:\/\//i.test(s) || s.includes('[REDACTED')) return '';
    return s;
  }

  function resolveRepro(check, run) {
    const base = check?.repro && typeof check.repro === 'object' ? { ...check.repro } : {};
    const failedReqs = Array.isArray(base.failedRequests) && base.failedRequests.length > 0
      ? base.failedRequests
      : (Array.isArray(check?.sideEffects) ? check.sideEffects.map(s => `[${s.kind}] ${s.message}`) : []);
    const envName = base.env || run?.env || state.selectedEnv || '';
    const baseUrl = base.baseUrl || '';
    const entryUrl = base.entryUrl || '';
    const targetUrl = base.targetUrl || check?.url || baseUrl || '';
    const target = base.target || base.course || check?.course || '';
    const targetLabel = base.targetLabel || '';
    const browser = base.browser || '';
    const checkedAt = base.checkedAt || run?.finishedAt || '';
    const context = Array.isArray(base.context)
      ? base.context.filter(x => x && typeof x === 'object' && x.label && x.value)
      : [];
    const preconditions = Array.isArray(base.preconditions)
      ? base.preconditions.map(s => String(s || '').trim()).filter(Boolean)
      : [];
    const steps = Array.isArray(base.steps) && base.steps.length > 0
      ? base.steps
      : (check?.status === 'failed' && targetUrl
        ? [t('fullqa.reproFallbackStep', `Open ${targetUrl} and check for the observed error below.`, { url: targetUrl })]
        : []);
    const out = {
      env: envName,
      baseUrl,
      entryUrl,
      role: base.role || '',
      account: base.account || '',
      target,
      targetLabel,
      course: target,
      targetUrl,
      entryHint: base.entryHint || '',
      browser,
      checkedAt,
      context,
      preconditions,
      steps,
      expected: base.expected || '',
      observed: stripAnsi(base.observed || (check?.status === 'failed' ? (check.detail || '') : '')),
      failedRequests: failedReqs.map(stripAnsi),
    };
    const hasData = Boolean(
      out.role || out.account || out.target || out.entryHint || out.context.length > 0 || out.preconditions.length > 0
      || out.steps.length > 0 || out.failedRequests.length > 0
      || (check?.status === 'failed' && (out.env || out.targetUrl || out.observed)),
    );
    return hasData ? out : null;
  }

  function formatReproPlainText(check, run, projectName) {
    const r = resolveRepro(check, run);
    const v = verificationFor(run?.runId, check?.id);
    const lines = [
      `[FullQA ${t('fullqa.reproTitle', 'How to Reproduce')}] ${projectName || run?.project || ''}/${r?.env || run?.env || ''} · ${check?.title || check?.id || ''}`,
    ];
    if (r?.env) lines.push(`${t('fullqa.reproEnv', 'Environment')}: ${r.env}${r.checkedAt ? ` (${fmtAt(r.checkedAt)})` : ''}`);
    if (r?.role || r?.account) {
      lines.push(`${t('fullqa.reproRole', 'Role')} / ${t('fullqa.reproAccount', 'Account')}: ${[r.role, r.account].filter(Boolean).join(' · ')}`);
    }
    if (r?.target) lines.push(`${r.targetLabel || t('fullqa.reproTarget', 'Target / Scope')}: ${r.target}`);
    for (const item of r?.context || []) {
      lines.push(`${item.label}: ${item.value}`);
    }
    if (r?.browser) lines.push(`${t('fullqa.reproBrowser', 'Runtime')}: ${r.browser}`);
    if (r?.entryHint || r?.entryUrl) {
      lines.push(`${t('fullqa.reproEntry', 'Entry')}: ${r.entryHint || r.entryUrl}`);
    }
    if (r?.targetUrl && r.targetUrl !== r.entryUrl) {
      lines.push(`${t('fullqa.reproUrl', 'Page / URL')}: ${r.targetUrl}`);
    } else if (!r?.entryHint && !r?.entryUrl && r?.targetUrl) {
      lines.push(`${t('fullqa.reproUrl', 'Page / URL')}: ${r.targetUrl}`);
    }
    if (r?.preconditions?.length) {
      lines.push(`${t('fullqa.reproPreconds', 'Preconditions')}:`);
      for (const p of r.preconditions) lines.push(`- ${p}`);
    }
    if (r?.steps?.length) {
      lines.push(`${t('fullqa.reproSteps', 'Steps to reproduce')}:`);
      r.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    }
    if (r?.expected) lines.push(`${t('fullqa.reproExpected', 'Expected')}: ${r.expected}`);
    if (r?.observed) lines.push(`${t('fullqa.reproObserved', 'Observed')}: ${r.observed}`);
    if (r?.failedRequests?.length) {
      lines.push(`${t('fullqa.reproFailedReqs', 'Failed requests / errors')}:`);
      for (const req of r.failedRequests) lines.push(`- ${req}`);
    }
    if (v) {
      lines.push(`${t('fullqa.verifyTitle', 'AI Validity Check')}: ${verdictLabel(v.verdict)} (${v.confidence}%) — ${v.summary}`);
      if (v.rootCause) lines.push(`${t('fullqa.verifyCause', 'Root cause')}: ${v.rootCause}`);
      if (v.nextAction) lines.push(`${t('fullqa.verifyNext', 'Recommended action')}: ${v.nextAction}`);
    }
    return lines.join('\n');
  }

  async function copyText(text, okMsg) {
    if (!text) return;
    try {
      if (globalThis.navigator?.clipboard?.writeText) {
        await globalThis.navigator.clipboard.writeText(text);
        toast?.(okMsg);
        return;
      }
    } catch { /* fallback below */ }
    try {
      const ta = globalThis.document?.createElement?.('textarea');
      if (ta && globalThis.document?.body) {
        ta.value = text;
        ta.setAttribute('readonly', '');
        globalThis.document.body.appendChild(ta);
        ta.select();
        globalThis.document.execCommand?.('copy');
        ta.remove();
        toast?.(okMsg);
      }
    } catch { /* ignore copy failure */ }
  }

  function renderVerdictCard(check, run) {
    const v = verificationFor(run?.runId, check?.id);
    if (!v) return '';
    const key = `${run.runId}:${check.id}`;
    const busy = state.verifyingKey === key;
    const promoting = state.promotingKey === key;
    const resolving = state.resolvingKey === key;
    const resolved = resolutionFor(run?.runId, check?.id);
    const preferNormal = v.verdict === 'transient' || v.rechecked?.stillFailing === false;
    const recheckText = v.rechecked?.ran
      ? (v.rechecked.stillFailing
        ? t('fullqa.verifyStillFail', 'Live re-check: still failing')
        : t('fullqa.verifyNowPass', 'Live re-check: passed now'))
      : t('fullqa.verifyNoRecheck', 'Analyzed from saved evidence');
    const engineLabel = v.engine === 'heuristic'
      ? t('fullqa.verifyEngineHeuristic', 'Rule-based fallback')
      : `${v.engine || 'AI'}${v.model ? ` (${v.model})` : ''}`;
    return `<div class="fqa-verdict is-${verdictTone(v.verdict)}" data-testid="fqa-verdict">
      <div class="fqa-verdict-head">
        <div class="fqa-verdict-badges">
          <span class="fqa-badge ${verdictTone(v.verdict)}">${h(verdictLabel(v.verdict))} · ${h(v.confidence)}%</span>
          <span class="fqa-mini-pill ${v.rechecked?.ran ? (v.rechecked.stillFailing ? 'warn' : 'ok') : ''}">${h(recheckText)}</span>
          <span class="fqa-muted mono">${h(engineLabel)} · ${h(fmtAt(v.verifiedAt))}</span>
        </div>
        <div class="fqa-verdict-acts">
          ${!resolved && check.status === 'failed' ? `<button type="button" class="${preferNormal ? 'fqa-btn-primary' : 'fqa-btn-secondary'}" data-fqa-resolve-run="${h(run.runId)}" data-fqa-resolve-check="${h(check.id || '')}" ${resolving ? 'disabled' : ''}>${h(preferNormal ? t('fullqa.resolvePassedBtn', 'Re-check Passed · Mark Normal') : t('fullqa.resolveBtn', 'Mark as Normal'))}</button>` : ''}
          ${(v.verdict === 'valid_bug' || v.verdict === 'needs_human') ? `<button type="button" class="fqa-btn-secondary" data-fqa-promote-check="${h(run.runId)}" data-fqa-promote-id="${h(check.id || '')}" ${promoting ? 'disabled' : ''}>${h(t('fullqa.verifyPromoteBtn', 'Send to Decisions'))}</button>` : ''}
          <button type="button" class="fqa-btn-ghost" data-fqa-verify-run="${h(run.runId)}" data-fqa-verify-check="${h(check.id || '')}" ${busy ? 'disabled' : ''}>${busy ? h(t('fullqa.verifying', 'Verifying…')) : h(t('fullqa.verifyRetry', 'Re-verify'))}</button>
        </div>
      </div>
      <p class="fqa-verdict-summary">${h(v.summary)}</p>
      ${v.rootCause ? `<p class="fqa-muted"><strong>${h(t('fullqa.verifyCause', 'Root cause'))}:</strong> ${h(v.rootCause)}</p>` : ''}
      ${v.nextAction ? `<p class="fqa-muted"><strong>${h(t('fullqa.verifyNext', 'Recommended action'))}:</strong> ${h(v.nextAction)}</p>` : ''}
    </div>`;
  }

  function renderReproBlock(check, run, { expanded = false } = {}) {
    const r = resolveRepro(check, run);
    if (!r) return '';
    const openUrl = safeHttpUrl(r.targetUrl) || safeHttpUrl(r.entryUrl);
    const metaCells = [];
    if (r.env) {
      metaCells.push(`<div class="fqa-repro-kv"><span class="fqa-repro-kv-label">${h(t('fullqa.reproEnv', 'Environment'))}</span><span class="fqa-repro-kv-val"><code class="mono">${h(r.env)}</code>${r.checkedAt ? `<span class="fqa-muted">${h(fmtAt(r.checkedAt))}</span>` : ''}</span></div>`);
    }
    if (r.role) {
      metaCells.push(`<div class="fqa-repro-kv"><span class="fqa-repro-kv-label">${h(t('fullqa.reproRole', 'Role'))}</span><span class="fqa-repro-kv-val">${h(r.role)}</span></div>`);
    }
    if (r.account) {
      metaCells.push(`<div class="fqa-repro-kv"><span class="fqa-repro-kv-label">${h(t('fullqa.reproAccount', 'Account'))}</span><span class="fqa-repro-kv-val"><code class="mono">${h(r.account)}</code><button type="button" class="fqa-btn-ghost" data-fqa-copy-text="${h(r.account)}">${h(t('fullqa.reproCopyAccount', 'Copy'))}</button></span></div>`);
    }
    if (r.target) {
      metaCells.push(`<div class="fqa-repro-kv"><span class="fqa-repro-kv-label">${h(r.targetLabel || t('fullqa.reproTarget', 'Target / Scope'))}</span><span class="fqa-repro-kv-val">${h(r.target)}</span></div>`);
    }
    for (const item of r.context || []) {
      metaCells.push(`<div class="fqa-repro-kv"><span class="fqa-repro-kv-label">${h(item.label)}</span><span class="fqa-repro-kv-val">${h(item.value)}</span></div>`);
    }
    if (r.entryHint || r.targetUrl) {
      const urlDisp = r.entryHint || r.targetUrl;
      metaCells.push(`<div class="fqa-repro-kv"><span class="fqa-repro-kv-label">${h(t('fullqa.reproUrl', 'Page / Entry'))}</span><span class="fqa-repro-kv-val">${openUrl ? `<a href="${h(openUrl)}" target="_blank" rel="noopener noreferrer" data-fqa-open-url="${h(openUrl)}">${h(urlDisp)}</a>` : h(urlDisp)}</span></div>`);
    }
    if (r.browser) {
      metaCells.push(`<div class="fqa-repro-kv"><span class="fqa-repro-kv-label">${h(t('fullqa.reproBrowser', 'Runtime'))}</span><span class="fqa-repro-kv-val">${h(r.browser)}</span></div>`);
    }

    const key = `${run.runId}:${check.id || ''}`;
    const verifying = state.verifyingKey === key;
    const rechecking = state.recheckingKey === key;
    const resolving = state.resolvingKey === key;
    const resolved = resolutionFor(run.runId, check.id);
    const effStatus = effectiveStatus(check, run);
    const verdictHtml = renderVerdictCard(check, run);

    const inner = `<div class="fqa-repro-box ${effStatus === 'failed' ? 'is-fail' : ''}">
      <div class="fqa-repro-head">
        <strong>${h(t('fullqa.reproTitle', 'How to Reproduce'))}</strong>
        <div class="fqa-repro-head-acts">
          ${effStatus === 'failed' && check.id ? `<button type="button" class="fqa-btn-primary" data-fqa-verify-run="${h(run.runId)}" data-fqa-verify-check="${h(check.id)}" ${state.verifyingKey || state.batchVerifying ? 'disabled' : ''}>${verifying ? h(t('fullqa.verifying', 'Verifying…')) : h(t('fullqa.verifyBtn', 'Verify with AI'))}</button>` : ''}
          ${effStatus === 'failed' && check.id ? `<button type="button" class="fqa-btn-secondary" data-fqa-recheck-run="${h(run.runId)}" data-fqa-recheck-check="${h(check.id)}" ${state.recheckingKey ? 'disabled' : ''}>${rechecking ? h(t('fullqa.rechecking', 'Re-checking…')) : h(t('fullqa.recheckBtn', 'Re-check this item'))}</button>` : ''}
          ${effStatus === 'failed' && check.id ? `<button type="button" class="fqa-btn-secondary" data-fqa-resolve-run="${h(run.runId)}" data-fqa-resolve-check="${h(check.id)}" ${resolving ? 'disabled' : ''}>${h(t('fullqa.resolveBtn', 'Mark as Normal'))}</button>` : ''}
          ${resolved && check.id ? `<button type="button" class="fqa-btn-ghost" data-fqa-unresolve-run="${h(run.runId)}" data-fqa-unresolve-check="${h(check.id)}" ${resolving ? 'disabled' : ''}>${h(t('fullqa.unresolveBtn', 'Reopen as Failed'))}</button>` : ''}
          <button type="button" class="fqa-btn-secondary" data-fqa-copy-repro="${h(run.runId)}" data-fqa-copy-check="${h(check.id || '')}">${h(t('fullqa.reproCopyAll', 'Copy repro guide'))}</button>
          ${openUrl ? `<a class="fqa-btn-ghost" href="${h(openUrl)}" target="_blank" rel="noopener noreferrer" data-fqa-open-url="${h(openUrl)}">${h(t('fullqa.reproOpenUrl', 'Open page'))}</a>` : ''}
        </div>
      </div>
      ${verdictHtml}
      ${metaCells.length > 0 ? `<div class="fqa-repro-meta">${metaCells.join('')}</div>` : ''}
      ${r.preconditions.length > 0 ? `<div class="fqa-repro-preconds"><span class="fqa-repro-kv-label">${h(t('fullqa.reproPreconds', 'Preconditions'))}</span><ul>${r.preconditions.map(p => `<li>${h(p)}</li>`).join('')}</ul></div>` : ''}
      ${r.steps.length > 0 ? `<div class="fqa-repro-steps-wrap"><span class="fqa-repro-kv-label">${h(t('fullqa.reproSteps', 'Steps to reproduce'))}</span><ol class="fqa-repro-steps">${r.steps.map(s => `<li>${h(s)}</li>`).join('')}</ol></div>` : ''}
      ${(r.expected || r.observed) ? `<div class="fqa-repro-compare">
        ${r.expected ? `<div class="fqa-repro-compare-item"><span class="fqa-repro-kv-label">${h(t('fullqa.reproExpected', 'Expected'))}</span><span>${h(r.expected)}</span></div>` : ''}
        ${r.observed ? `<div class="fqa-repro-compare-item ${effStatus === 'failed' ? 'is-observed' : ''}"><span class="fqa-repro-kv-label">${h(t('fullqa.reproObserved', 'Observed'))}</span><span>${h(r.observed)}</span></div>` : ''}
      </div>` : ''}
      ${r.failedRequests.length > 0 ? `<div class="fqa-repro-errs">
        <strong>${h(t('fullqa.reproFailedReqs', 'Failed requests / errors'))} (${r.failedRequests.length})</strong>
        <ul class="mono">${r.failedRequests.map(req => {
          const parsed = parseSideEffectLine(req);
          return `<li class="fqa-repro-err-row"><span class="fqa-repro-err-text">${h(req)}</span><button type="button" class="fqa-btn-ghost fqa-ignore-btn" data-fqa-ignore-kind="${h(parsed.kind)}" data-fqa-ignore-pat="${h(parsed.pattern)}" ${state.ignoringKey ? 'disabled' : ''}>${h(t('fullqa.ignoreAddBtn', 'Ignore future'))}</button></li>`;
        }).join('')}</ul>
      </div>` : ''}
    </div>`;

    if (expanded) return inner;
    return `<details class="fqa-repro-details"><summary>${h(t('fullqa.reproToggle', 'Show account & repro steps'))}${r.account ? ` · ${h([r.role, r.account].filter(Boolean).join(' '))}` : ''}</summary>${inner}</details>`;
  }

  function renderArtifactModal() {
    if (!state.artifactLoading && !state.artifactPreview && !state.artifactError) return '';
    const art = state.artifactPreview;
    const isImage = Boolean(art?.kind === 'image/png' || art?.blobUrl);
    return `<div class="fqa-modal-backdrop" id="fqa-art-modal" role="dialog" aria-modal="true" aria-label="${h(art?.fileName || t('fullqa.viewShot', 'Screenshot'))}">
      <div class="fqa-modal">
        <div class="fqa-modal-head">
          <div class="fqa-modal-title-wrap">
            ${art?.checkTitle ? `<strong>${h(art.checkTitle)}</strong>` : ''}
            <span class="mono fqa-muted">${h(art?.fileName || '')}</span>
          </div>
          <div class="fqa-modal-acts">
            ${isImage && art?.blobUrl ? `<button type="button" class="fqa-btn-secondary" id="fqa-art-copy-img">${h(t('fullqa.artCopyImg', 'Copy image'))}</button>` : ''}
            ${isImage && art?.blobUrl ? `<button type="button" class="fqa-btn-secondary" id="fqa-art-zoom">${h(art.zoom ? t('fullqa.artFit', 'Fit') : t('fullqa.artZoom', '100%'))}</button>` : ''}
            ${!isImage && art?.text ? `<button type="button" class="fqa-btn-secondary" id="fqa-art-copy">${h(t('fullqa.artCopy', 'Copy text'))}</button>` : ''}
            <button type="button" class="fqa-btn-ghost" id="fqa-close-art">${h(t('fullqa.close', 'Close'))}</button>
          </div>
        </div>
        <div class="fqa-modal-body">
          ${state.artifactLoading ? `<p class="fqa-muted fqa-empty-inline">${h(t('fullqa.loading', 'Loading…'))}</p>` : ''}
          ${!state.artifactLoading && state.artifactError ? `<div class="fqa-repro-errs"><strong>${h(state.artifactError)}</strong></div>` : ''}
          ${!state.artifactLoading && !state.artifactError && isImage && art?.blobUrl ? `<img class="fqa-modal-img ${art.zoom ? 'is-zoomed' : ''}" src="${h(art.blobUrl)}" alt="${h(art.fileName || 'Failure screenshot')}" />` : ''}
          ${!state.artifactLoading && !state.artifactError && !isImage ? `<pre class="fqa-modal-pre mono">${h(art?.text || t('fullqa.artEmpty', '(Empty artifact)'))}</pre>` : ''}
        </div>
      </div>
    </div>`;
  }

  function sortChecksFailureFirst(checks, run = null) {
    return (checks || [])
      .map((c, idx) => ({ c, idx }))
      .sort((a, b) => (statusRank(effectiveStatus(a.c, run)) - statusRank(effectiveStatus(b.c, run))) || (a.idx - b.idx))
      .map(x => x.c);
  }

  function collectActiveAlerts(proj) {
    const items = [];
    const seenTiers = new Set();
    for (const r of state.runs) {
      if (state.selectedEnv && r.env !== state.selectedEnv) continue;
      if (seenTiers.has(r.tier)) continue;
      seenTiers.add(r.tier);

      let addedForRun = 0;
      if (r.leakScan && r.leakScan.ok === false) {
        items.push({
          runId: r.runId,
          tier: r.tier,
          env: r.env,
          checkId: '',
          group: '',
          title: t('fullqa.alertLeak', 'Secret leak detected in run artifacts'),
          detail: r.summary || '',
          screenshot: '',
        });
        addedForRun += 1;
      }
      for (const c of r.checks || []) {
        if (effectiveStatus(c, r) === 'failed') {
          items.push({
            runId: r.runId,
            tier: r.tier,
            env: r.env,
            checkId: c.id || '',
            group: c.group || '',
            title: c.title || c.id || tierShort(r.tier),
            detail: stripAnsi(c.detail || statusText('failed')),
            screenshot: c.evidence?.screenshot || '',
            repro: resolveRepro(c, r),
          });
          addedForRun += 1;
        }
      }
      if (effectiveRunStatus(r) === 'failed' && addedForRun === 0) {
        items.push({
          runId: r.runId,
          tier: r.tier,
          env: r.env,
          checkId: '',
          group: '',
          title: tierShort(r.tier),
          detail: r.summary || statusText('failed'),
          screenshot: '',
        });
      }
    }

    const otherEnvCounts = new Map();
    const latestMap = proj?.latest || {};
    for (const [key, rec] of Object.entries(latestMap)) {
      if (!rec || rec.status !== 'failed') continue;
      const envName = key.split(':')[0];
      if (!envName || envName === state.selectedEnv) continue;
      const failCount = Number(rec.counts?.failed) || 1;
      otherEnvCounts.set(envName, (otherEnvCounts.get(envName) || 0) + failCount);
    }
    const otherEnvs = [...otherEnvCounts.entries()].map(([env, count]) => ({ env, count }));
    return { items, otherEnvs };
  }

  function renderPriorityAlert(alerts, proj) {
    if (alerts.items.length === 0 && alerts.otherEnvs.length === 0 && !state.error) return '';
    const totalCount = alerts.items.length + (state.error ? 1 : 0);
    const headline = totalCount > 0
      ? t('fullqa.alertTitle', `Error Alert · ${totalCount} issue(s) need attention`, { n: totalCount })
      : t('fullqa.alertTitleEnvOnly', 'Error Alert · Failure detected in another environment');
    const primaryTier = alerts.items[0]?.tier || 'quick';
    const shown = alerts.items.slice(0, 8);
    const hiddenCount = Math.max(0, alerts.items.length - shown.length);
    const unverifiedAlerts = alerts.items.filter(it => it.runId && it.checkId && !verificationFor(it.runId, it.checkId));
    const transientAlerts = alerts.items.filter(it => {
      if (!it.runId || !it.checkId) return false;
      const v = verificationFor(it.runId, it.checkId);
      return Boolean(v && (v.verdict === 'transient' || v.rechecked?.stillFailing === false));
    });

    return `<section id="fqa-priority-alert" class="fqa-priority-alert" role="alert" aria-live="assertive">
      <div class="fqa-alert-head">
        <div class="fqa-alert-title-wrap">
          <span class="fqa-alert-icon" aria-hidden="true">${typeof icon === 'function' ? icon('alert') : '!'}</span>
          <div>
            <h2 class="fqa-alert-title">${h(headline)}</h2>
            <p class="fqa-alert-sub">${h(t('fullqa.alertSub', 'Failures are pinned here first. Click an item to inspect details and evidence immediately.'))}</p>
          </div>
        </div>
        <div class="fqa-alert-actions">
          ${transientAlerts.length > 0 ? `<button type="button" class="fqa-btn-primary" id="fqa-alert-resolve-transient" ${state.batchResolving ? 'disabled' : ''}>${h(t('fullqa.batchResolveTransientBtn', `Mark ${transientAlerts.length} Transient as Normal`, { n: transientAlerts.length }))}</button>` : ''}
          ${unverifiedAlerts.length > 0 ? `<button type="button" class="fqa-btn-secondary" id="fqa-alert-verify-all" ${state.batchVerifying || state.verifyingKey ? 'disabled' : ''}>${state.batchVerifying ? h(t('fullqa.batchVerifying', `AI Verifying (${state.batchVerifying.done + 1}/${state.batchVerifying.total})…`, { done: state.batchVerifying.done + 1, total: state.batchVerifying.total })) : h(t('fullqa.batchVerifyBtn', 'AI Verify All Failed'))}</button>` : ''}
          ${alerts.items.length > 0 ? `<button type="button" class="fqa-btn-secondary" id="fqa-alert-filter-failed">${h(t('fullqa.alertFilterBtn', 'Show failed only'))}</button>` : ''}
          ${proj && state.selectedEnv ? `<button type="button" class="fqa-btn-danger" id="fqa-alert-rerun" data-fqa-rerun-tier="${h(primaryTier)}" ${state.runningKey ? 'disabled' : ''}>${state.runningKey ? h(t('fullqa.running', 'Running…')) : h(t('fullqa.alertRerunBtn', 'Re-run check'))}</button>` : ''}
        </div>
      </div>
      ${state.error ? `<div class="fqa-alert-list"><div class="fqa-alert-row"><span class="fqa-badge fail">${h(t('fullqa.stFailed', 'Failed'))}</span><span class="fqa-alert-row-detail">${h(state.error)}</span></div></div>` : ''}
      ${shown.length > 0 ? `<div class="fqa-alert-list">${shown.map(item => {
        const v = verificationFor(item.runId, item.checkId);
        const verifying = state.verifyingKey === `${item.runId}:${item.checkId}`;
        const rechecking = state.recheckingKey === `${item.runId}:${item.checkId}`;
        const resolving = state.resolvingKey === `${item.runId}:${item.checkId}`;
        return `
        <div class="fqa-alert-row">
          <span class="fqa-badge fail">${h(tierShort(item.tier))}</span>
          ${item.group ? `<span class="fqa-mini-pill warn">${h(item.group)}</span>` : ''}
          ${v ? `<span class="fqa-badge ${verdictTone(v.verdict)}">${h(verdictLabel(v.verdict))}</span>` : ''}
          ${renderTrendDots(item.checkId, item.env)}
          <span class="fqa-alert-row-title">${h(item.title)}</span>
          <span class="fqa-alert-row-detail">${h(item.detail)}</span>
          <span class="fqa-alert-row-acts">
            ${item.checkId ? `<button type="button" class="fqa-btn-secondary" data-fqa-verify-run="${h(item.runId)}" data-fqa-verify-check="${h(item.checkId)}" ${state.verifyingKey || state.batchVerifying ? 'disabled' : ''}>${verifying ? h(t('fullqa.verifying', 'Verifying…')) : h(t('fullqa.verifyBtn', 'Verify with AI'))}</button>` : ''}
            ${item.checkId ? `<button type="button" class="fqa-btn-ghost" data-fqa-recheck-run="${h(item.runId)}" data-fqa-recheck-check="${h(item.checkId)}" ${state.recheckingKey ? 'disabled' : ''}>${rechecking ? h(t('fullqa.rechecking', 'Re-checking…')) : h(t('fullqa.recheckBtn', 'Re-check this item'))}</button>` : ''}
            ${item.checkId ? `<button type="button" class="fqa-btn-ghost" data-fqa-resolve-run="${h(item.runId)}" data-fqa-resolve-check="${h(item.checkId)}" ${resolving ? 'disabled' : ''}>${h(t('fullqa.resolveBtn', 'Mark as Normal'))}</button>` : ''}
            <button type="button" class="fqa-btn-ghost" data-fqa-jump-run="${h(item.runId)}" data-fqa-jump-check="${h(item.checkId)}">${h(item.repro ? t('fullqa.reproJumpBtn', 'Repro steps') : t('fullqa.alertJump', 'Inspect'))}</button>
            ${item.repro ? `<button type="button" class="fqa-btn-ghost" data-fqa-copy-repro="${h(item.runId)}" data-fqa-copy-check="${h(item.checkId)}">${h(t('fullqa.reproCopyShort', 'Copy repro'))}</button>` : ''}
            ${item.screenshot ? `<button type="button" class="fqa-btn-ghost" data-fqa-jump-art="${h(item.runId)}" data-fqa-jump-file="${h(item.screenshot)}" data-fqa-title="${h(item.title)}">${h(t('fullqa.viewShot', 'Screenshot'))}</button>` : ''}
          </span>
          ${item.repro && (item.repro.env || item.repro.account || item.repro.target) ? `<div class="fqa-alert-repro-tags">
            ${item.repro.env ? `<span class="fqa-mini-pill">${h(t('fullqa.reproEnv', 'Environment'))}: ${h(item.repro.env)}</span>` : ''}
            ${item.repro.account ? `<span class="fqa-mini-pill">${h(t('fullqa.reproAccount', 'Account'))}: ${h([item.repro.role, item.repro.account].filter(Boolean).join(' · '))}</span>` : ''}
            ${item.repro.target ? `<span class="fqa-mini-pill">${h(item.repro.targetLabel || t('fullqa.reproTarget', 'Target / Scope'))}: ${h(item.repro.target)}</span>` : ''}
          </div>` : ''}
        </div>`;
      }).join('')}
        ${hiddenCount > 0 ? `<p class="fqa-muted">${h(t('fullqa.alertMore', `+${hiddenCount} more failure(s) in run details below`, { n: hiddenCount }))}</p>` : ''}
      </div>` : ''}
      ${alerts.otherEnvs.length > 0 ? `<div class="fqa-alert-other-envs">
        ${alerts.otherEnvs.map(o => `<button type="button" class="fqa-env-alert-btn" data-fqa-env-jump="${h(o.env)}">${h(t('fullqa.alertOtherEnv', `Other environment failed: ${o.env} (${o.count}) → Switch`, { env: o.env, n: o.count }))}</button>`).join('')}
      </div>` : ''}
    </section>`;
  }

  function renderGroupMatrix() {
    const latestT2 = state.runs.find(r => r.tier === 2 && (!state.selectedEnv || r.env === state.selectedEnv) && Array.isArray(r.checks) && r.checks.some(c => c.group));
    if (!latestT2) return '';

    const groups = new Map();
    for (const c of latestT2.checks) {
      const g = c.group || t('fullqa.groupOther', 'Other');
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(c);
    }

    const orderedGroups = [...groups.entries()]
      .map(([name, list]) => ({
        name,
        items: sortChecksFailureFirst(list, latestT2),
        failCount: list.filter(c => effectiveStatus(c, latestT2) === 'failed').length,
      }))
      .sort((a, b) => (b.failCount - a.failCount));

    const total = latestT2.checks.length;
    const passed = latestT2.checks.filter(c => effectiveStatus(c, latestT2) === 'passed').length;
    const failed = latestT2.checks.filter(c => effectiveStatus(c, latestT2) === 'failed').length;
    const summaryText = failed > 0
      ? t('fullqa.groupHasFail', `${failed} failed · ${passed}/${total} normal`, { failed, passed, total })
      : t('fullqa.groupAllOk', `${passed}/${total} normal`, { passed, total });

    return `<section class="fqa-group-card ${failed > 0 ? 'has-fail' : ''}" aria-label="${h(t('fullqa.groupTitle', 'Status by Group & Item'))}">
      <div class="fqa-card-head">
        <div>
          <h3>${h(t('fullqa.groupTitle', 'Status by Group & Item'))}</h3>
          <p class="fqa-muted">${h(latestT2.env)} · ${h(fmtAt(latestT2.finishedAt))} · ${h(fmtMs(latestT2.durationMs))}</p>
        </div>
        <span class="fqa-badge ${failed > 0 ? 'fail' : 'ok'}">${h(summaryText)}</span>
      </div>
      <div class="fqa-group-rows">
        ${orderedGroups.map(g => `
          <div class="fqa-group-row">
            <span class="fqa-group-label">${h(g.name)}</span>
            <div class="fqa-group-chips">
              ${g.items.map(c => {
                const eff = effectiveStatus(c, latestT2);
                const res = resolutionFor(latestT2.runId, c.id);
                const noteTag = res ? ` · ${res.status === 'recheck_passed' ? t('fullqa.resolvedRecheckChip', 'Re-check passed') : t('fullqa.resolvedUserChip', 'Confirmed normal')}` : '';
                const tip = `${c.title || c.id}: ${c.detail || statusText(eff)}${noteTag} (${fmtMs(c.durationMs)})`;
                return `<button type="button" class="fqa-group-chip ${statusTone(eff)}" data-fqa-jump-run="${h(latestT2.runId)}" data-fqa-jump-check="${h(c.id || '')}" data-tip="${h(tip)}" title="${h(tip)}"><span class="fqa-dot"></span><span>${h(c.title || c.id || '')}</span></button>`;
              }).join('')}
            </div>
          </div>`).join('')}
      </div>
    </section>`;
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
      ? `${t('fullqa.tipCodex', 'Codex CLI OAuth (gpt-6.3-astra, API cost $0)')} · ${cx.statusText || 'ChatGPT'}`
      : t('fullqa.tipCodexOff', 'Codex OAuth not logged in');
    const e2Tip = e2.oauthPresent && !e2.expired
      ? `${t('fullqa.tipE2e', 'TesterArmy e2e OAuth')} · ${e2.expiresInHours ?? '?'}h left`
      : t('fullqa.tipE2eOff', 'e2e OAuth missing or expired');
    const bTip = t('fullqa.tipBudget', 'Daily OAuth LLM run and token counter (hard cap prevents runaway usage)');

    const pill = (name, ok, detail, tip) =>
      `<span class="fqa-pill ${ok ? 'ok' : 'warn'}" data-tip="${h(tip)}" title="${h(tip)}" tabindex="0"><span class="fqa-dot"></span><strong>${h(name)}</strong>${detail ? `<span>${h(detail)}</span>` : ''}</span>`;

    return `<div class="fqa-oauth" aria-label="OAuth & budget status">
      ${pill('Claude', cl.loggedIn, cl.activeQuotaPct != null ? `${cl.activeQuotaPct}%` : '', clTip)}
      ${pill('Codex', cx.loggedIn, cx.loggedIn ? '6.2' : 'off', cxTip)}
      <span class="fqa-pill idle" data-tip="${h(bTip)}" title="${h(bTip)}" tabindex="0"><strong>${h(t('fullqa.budget', 'AI today'))}</strong><span class="mono">${b.runs}</span></span>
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
        ${fields.map(f => `<label class="fqa-input-group" data-tip="${h(f.key)}" title="${h(f.key)}">
          <span>${h(fieldLabel(f))} <em class="fqa-tag ${f.status === 'unset' ? 'warn' : 'ok'}">${h(fieldStatusLabel(f.status))}</em></span>
          <input type="${f.secret ? 'password' : 'text'}" name="${h(f.key)}" autocomplete="off" placeholder="${f.supportsAuto ? 'AUTO' : (f.secret ? '••••••••' : '')}" />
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
        ${fields.length > 0 ? `<div class="fqa-field-pills">${fields.map(f => `<span class="fqa-mini-pill ${f.status === 'unset' ? 'warn' : 'ok'}" data-tip="${h(f.key)}" title="${h(f.key)}">${h(fieldLabel(f))}: ${h(fieldStatusLabel(f.status))}</span>`).join('')}</div>` : ''}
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
          <div class="fqa-sched-row" data-tip="${h(t('fullqa.tipSchedT1', 'Runs Tier 1 HTTP + Chromium smoke on your chosen interval ($0 LLM). Alerts only on failure.'))}" title="${h(t('fullqa.tipSchedT1', 'Runs Tier 1 HTTP + Chromium smoke on your chosen interval ($0 LLM). Alerts only on failure.'))}">
            <div>
              <strong>${h(t('fullqa.schedT1', 'Tier 1 Heartbeat'))}</strong>
              <span class="fqa-muted">$0 LLM · ${t1On ? h(t('fullqa.active', 'Active')) : h(t('fullqa.off', 'Off'))}</span>
            </div>
            <div class="fqa-sched-controls">
              <select class="fqa-int-select" data-fqa-interval="1" aria-label="${h(t('fullqa.schedIntervalLabel', 'Heartbeat interval'))}" ${state.togglingSched ? 'disabled' : ''}>
                ${[5, 10, 15, 30, 60].map(m => `<option value="${m}" ${state.schedIntervalMin === m ? 'selected' : ''}>${m}${h(t('fullqa.minUnit', 'm'))}</option>`).join('')}
              </select>
              <button type="button" class="fqa-switch-btn" role="switch" aria-checked="${t1On ? 'true' : 'false'}" data-fqa-sched="1" ${state.togglingSched ? 'disabled' : ''}>
                <span class="switch" aria-hidden="true"></span>
              </button>
            </div>
          </div>
          <div class="fqa-sched-row" data-tip="${h(t('fullqa.tipSchedT4', 'Runs Tier 4 budgeted morning patrol (default 08:00, customizable) on dev/audit only (never prod).'))}" title="${h(t('fullqa.tipSchedT4', 'Runs Tier 4 budgeted morning patrol (default 08:00, customizable) on dev/audit only (never prod).'))}">
            <div>
              <strong>${h(t('fullqa.schedT4', 'Tier 4 Morning Patrol'))}</strong>
              <span class="fqa-muted">OAuth · ${t4On ? `${h(t('fullqa.active', 'Active'))} (${h(state.schedDailyTime)})` : h(t('fullqa.off', 'Off'))}</span>
            </div>
            <div class="fqa-sched-controls">
              <input type="time" class="fqa-time-input mono" data-fqa-time="4" value="${h(state.schedDailyTime)}" aria-label="${h(t('fullqa.schedTimeLabel', 'Daily patrol time'))}" ${state.togglingSched ? 'disabled' : ''} />
              <button type="button" class="fqa-switch-btn" role="switch" aria-checked="${t4On ? 'true' : 'false'}" data-fqa-sched="4" ${state.togglingSched ? 'disabled' : ''}>
                <span class="switch" aria-hidden="true"></span>
              </button>
            </div>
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

    if (!state.loadedOnce && state.loading) {
      root.innerHTML = `${head}<div class="fqa-empty"><p class="fqa-muted">${h(t('fullqa.loadingInit', 'Loading QA status and recent runs…'))}</p></div>`;
      root.querySelector('#fqa-refresh')?.addEventListener('click', () => void refresh());
      return;
    }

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
        <p class="fqa-tier-desc">${h(t(meta.descKey, ''))}</p>
        <p class="fqa-tier-meta">${rec ? `${h(formatRunSummary(rec))} · ${h(fmtMs(rec.durationMs))} · ${h(fmtAt(rec.finishedAt))}` : h(t('fullqa.neverRun', 'Not run yet'))}</p>
        <div class="fqa-tier-actions">
          <button type="button" class="fqa-btn-secondary" data-fqa-run="${meta.tier}" ${!proj || !state.selectedEnv || state.runningKey ? 'disabled' : ''}>
            ${busy ? h(t('fullqa.running', 'Running…')) : h(t('fullqa.runNow', 'Run'))}
          </button>
        </div>
      </article>`;
    }).join('');

    const visibleRuns = filteredRuns();
    const selectedRun = state.runCollapsed
      ? null
      : (visibleRuns.find(r => r.runId === state.selectedRunId) || visibleRuns[0] || null);
    const filters = [
      ['all', t('fullqa.filterAll', 'All')],
      ['1', 'T1'],
      ['2', 'T2'],
      ['3', 'T3'],
      ['4', 'T4'],
      ['failed', t('fullqa.filterFailed', 'Failed')],
    ];

    const renderRunDetail = run => `<div class="fqa-detail">
      <div class="fqa-detail-head">
        <div>
          <strong class="mono">${h(run.runId)}</strong>
          <p class="fqa-muted">${h(formatRunSummary(run))}</p>
        </div>
        <div class="fqa-detail-badges">
          ${run.leakScan ? `<span class="fqa-badge ${run.leakScan.ok ? 'ok' : 'fail'}" data-tip="${h(t('fullqa.tipLeakScan', 'Post-run artifact scan verifying zero raw JWTs or secrets were saved'))}" title="${h(t('fullqa.tipLeakScan', 'Post-run artifact scan verifying zero raw JWTs or secrets were saved'))}">${run.leakScan.ok ? h(t('fullqa.leakClean', '0 leaks')) : 'LEAK'}</span>` : ''}
          <span class="fqa-badge ${statusTone(effectiveRunStatus(run))}">${h(statusText(effectiveRunStatus(run)))}</span>
        </div>
      </div>
      <ul class="fqa-checks">${sortChecksFailureFirst(run.checks, run).map(c => {
        const eff = effectiveStatus(c, run);
        const res = resolutionFor(run.runId, c.id);
        const cleanDetail = stripAnsi(c.detail || '').replace(/\s+/g, ' ').trim();
        return `
        <li class="fqa-check-item" data-fqa-check-id="${h(c.id || '')}">
          <div class="fqa-check-row ${eff === 'failed' ? 'is-fail' : ''} ${state.focusedCheckId && c.id === state.focusedCheckId ? 'is-focus' : ''}">
            <div class="fqa-check-top">
              <span class="fqa-badge ${statusTone(eff)}">${h(statusText(eff))}</span>
              ${res ? `<span class="fqa-mini-pill ok">${h(res.status === 'recheck_passed' ? t('fullqa.resolvedRecheckChip', 'Re-check passed') : t('fullqa.resolvedUserChip', 'Confirmed normal'))}</span>` : ''}
              ${c.group ? `<span class="fqa-mini-pill">${h(c.group)}</span>` : ''}
              ${renderTrendDots(c.id, run.env)}
              <span class="fqa-check-title">${h(c.title || c.id || '')}</span>
              <span class="fqa-check-acts">
                <span class="fqa-muted mono">${h(fmtMs(c.durationMs))}</span>
                ${c.evidence?.screenshot ? `<button type="button" class="fqa-btn-ghost" data-fqa-art="${h(run.runId)}" data-fqa-file="${h(c.evidence.screenshot)}" data-fqa-title="${h(c.title || c.id || '')}">${h(t('fullqa.viewShot', 'Screenshot'))}</button>` : ''}
                ${c.evidence?.snapshot ? `<button type="button" class="fqa-btn-ghost" data-fqa-art="${h(run.runId)}" data-fqa-file="${h(c.evidence.snapshot)}" data-fqa-title="${h(c.title || c.id || '')}">${h(t('fullqa.viewDom', 'DOM'))}</button>` : ''}
              </span>
            </div>
            ${cleanDetail ? `<p class="fqa-check-detail">${h(cleanDetail)}</p>` : ''}
          </div>
          ${renderReproBlock(c, run, { expanded: eff === 'failed' || Boolean(res) })}
        </li>`;
      }).join('')}</ul>
      ${(run.newSideEffects || []).length > 0 ? `<div class="fqa-warn-box">
        <strong>${h(t('fullqa.newSideEffects', 'New Side Effects'))} (${run.newSideEffects.length})</strong>
        <ul>${run.newSideEffects.map(s => `<li>[${h(s.kind)}] ${h(s.message)}</li>`).join('')}</ul>
      </div>` : ''}
      ${(run.ignoredSideEffects || []).length > 0 ? `<details class="fqa-ignored">
        <summary>${h(t('fullqa.ignoredSideEffects', 'Ignored known noise'))} (${run.ignoredSideEffects.length})</summary>
        <ul>${run.ignoredSideEffects.map(s => `<li>[${h(s.kind)}] ${h(s.message)}</li>`).join('')}</ul>
      </details>` : ''}
    </div>`;

    const runsHtml = visibleRuns.length === 0
      ? `<p class="fqa-muted fqa-empty-inline">${h(t('fullqa.noRuns', 'No runs recorded yet. Click Quick Check (T1+T2) above to run your first check.'))}</p>`
      : `<ul class="fqa-runs">${visibleRuns.map(r => {
        const effRun = effectiveRunStatus(r);
        const isOpen = selectedRun?.runId === r.runId;
        return `
        <li class="fqa-run-item ${isOpen ? 'is-open' : ''}" data-fqa-run-item="${h(r.runId)}">
          <button type="button" class="fqa-run-row ${isOpen ? 'active' : ''}" data-fqa-select="${h(r.runId)}" aria-expanded="${isOpen ? 'true' : 'false'}">
            <span class="fqa-badge ${statusTone(effRun)}">${h(statusText(effRun))}</span>
            <span class="fqa-run-id">${h(r.env)} · ${h(tierShort(r.tier))}</span>
            <span class="fqa-run-sum">${h(formatRunSummary(r))}</span>
            <span class="fqa-run-time mono">${h(fmtMs(r.durationMs))} · ${h(fmtAt(r.finishedAt))}</span>
            <span class="fqa-run-chev" aria-hidden="true">▾</span>
          </button>
          ${isOpen ? renderRunDetail(r) : ''}
        </li>`;
      }).join('')}</ul>`;

    const propsHtml = state.proposals.length === 0
      ? `<p class="fqa-muted fqa-empty-inline">${h(t('fullqa.noProposals', 'No pending AI suggestions.'))}</p>`
      : `<ul class="fqa-proposals">${state.proposals.map(p => {
        const fp = formatProposal(p);
        return `
        <li class="fqa-prop-item">
          <div class="fqa-prop-main">
            <div class="fqa-prop-tags">
              <span class="fqa-mini-pill ok">${h(fp.kindBadge)}</span>
              ${fp.scopeBadge ? `<span class="fqa-mini-pill">${h(fp.scopeBadge)}</span>` : ''}
              <span class="fqa-muted">${h(p.env || '')} · ${h(fmtAt(p.createdAt))}</span>
            </div>
            <strong>${h(fp.title)}</strong>
            ${fp.reason ? `<p class="fqa-muted">${h(fp.reason)}</p>` : ''}
            ${p.code ? `<details class="fqa-prop-code"><summary>${h(t('fullqa.viewCode', 'View suggested test code'))}</summary><pre class="mono">${h(p.code)}</pre></details>` : ''}
          </div>
          <button type="button" class="fqa-btn-secondary" data-fqa-promote="${h(p.id)}" data-tip="${h(t('fullqa.tipPromote', 'Sends this suggestion to the Inbox tab for approval'))}" title="${h(t('fullqa.tipPromote', 'Sends this suggestion to the Inbox tab for approval'))}">${h(t('fullqa.sendInbox', 'Request Approval'))}</button>
        </li>`;
      }).join('')}</ul>`;

    const alerts = collectActiveAlerts(proj);
    const priorityAlertHtml = renderPriorityAlert(alerts, proj);
    const groupMatrixHtml = renderGroupMatrix();

    root.innerHTML = `${head}
      ${priorityAlertHtml}
      <div class="fqa-bar">
        <label class="fqa-select-wrap" data-tip="${h(t('fullqa.tipProject', 'Switch between registered FullQA projects'))}" title="${h(t('fullqa.tipProject', 'Switch between registered FullQA projects'))}">
          <span>${h(t('fullqa.project', 'Project'))}</span>
          <select id="fqa-project">
            ${state.projects.map(p => `<option value="${h(p.id)}" ${p.id === state.selectedProject ? 'selected' : ''}>${h(p.name || p.id)}</option>`).join('')}
          </select>
        </label>
        ${(proj?.envs || []).length > 0 ? `<div class="fqa-env-seg" role="group" aria-label="${h(t('fullqa.env', 'Environment'))}">
          ${(proj?.envs || []).map(e => `<button type="button" class="fqa-seg-btn ${e === state.selectedEnv ? 'active' : ''}" data-fqa-env="${h(e)}" aria-pressed="${e === state.selectedEnv ? 'true' : 'false'}">${h(e)}</button>`).join('')}
        </div>` : ''}
        ${renderOauthBar()}
      </div>
      ${groupMatrixHtml}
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
          ${renderIgnoreManager()}
        </section>
        <section class="fqa-card">
          <div class="fqa-card-head">
            <h3>${h(t('fullqa.proposals', 'AI Test & Fix Suggestions'))} <span class="fqa-muted">(${state.proposals.length})</span></h3>
          </div>
          <p class="fqa-muted fqa-prop-help">${h(t('fullqa.proposalsHelp', 'AI never edits your code directly.'))}</p>
          ${propsHtml}
        </section>
      </div>
      ${renderArtifactModal()}`;

    root.querySelector('#fqa-quick-run')?.addEventListener('click', () => void triggerRun('quick'));
    root.querySelector('#fqa-refresh')?.addEventListener('click', () => void refresh());
    root.querySelector('#fqa-project')?.addEventListener('change', async ev => {
      state.selectedProject = ev.target.value;
      const next = currentProject();
      state.selectedEnv = next?.envs?.[0] || '';
      state.selectedRunId = '';
      state.runCollapsed = false;
      clearArtifactPreview();
      state.authDrawerOpen = false;
      await loadProjectDetails(state.selectedProject, state.selectedEnv).catch(err => { state.error = err.message; });
      draw();
    });
    for (const btn of root.querySelectorAll('[data-fqa-env]')) {
      btn.addEventListener('click', async () => {
        state.selectedEnv = btn.dataset.fqaEnv;
        state.runCollapsed = false;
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
    root.querySelector('[data-fqa-interval="1"]')?.addEventListener('change', ev => {
      const mins = Number(ev.target.value) || 15;
      state.schedIntervalMin = mins;
      const isOn = Boolean(state.schedules?.tier1?.loaded || state.schedules?.tier1?.installed);
      if (isOn) void toggleSchedule(1, true, { intervalMin: mins });
    });
    root.querySelector('[data-fqa-time="4"]')?.addEventListener('change', ev => {
      const val = String(ev.target.value || '').trim();
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(val)) return;
      state.schedDailyTime = val;
      const isOn = Boolean(state.schedules?.tier4?.loaded || state.schedules?.tier4?.installed);
      if (isOn) void toggleSchedule(4, true, { time: val });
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
        state.runCollapsed = false;
        draw();
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-select]')) {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.fqaSelect || '';
        const currentlyOpenId = state.runCollapsed ? '' : (selectedRun?.runId || '');
        if (targetId && targetId === currentlyOpenId) {
          state.runCollapsed = true;
          state.focusedCheckId = '';
          clearArtifactPreview();
          draw();
          return;
        }
        state.selectedRunId = targetId;
        state.runCollapsed = false;
        state.focusedCheckId = '';
        clearArtifactPreview();
        draw();
        const esc = globalThis.CSS?.escape ? globalThis.CSS.escape(targetId) : targetId;
        const itemEl = root.querySelector(`[data-fqa-run-item="${esc}"]`);
        const rect = itemEl?.getBoundingClientRect?.();
        const vh = globalThis.window?.innerHeight || 900;
        if (rect && (rect.top < 12 || rect.top > vh - 120)) {
          itemEl.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        }
      });
    }
    root.querySelector('#fqa-alert-filter-failed')?.addEventListener('click', () => {
      state.runFilter = 'failed';
      const firstFailed = state.runs.find(r => r.status === 'failed' && (!state.selectedEnv || r.env === state.selectedEnv));
      if (firstFailed) state.selectedRunId = firstFailed.runId;
      state.runCollapsed = false;
      state.focusedCheckId = '';
      draw();
      const esc = globalThis.CSS?.escape ? globalThis.CSS.escape(state.selectedRunId) : state.selectedRunId;
      const target = (state.selectedRunId && root.querySelector(`[data-fqa-run-item="${esc}"]`)) || root.querySelector('.fqa-detail');
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
    root.querySelector('#fqa-alert-rerun')?.addEventListener('click', ev => {
      const raw = ev.currentTarget.dataset.fqaRerunTier;
      const tier = raw === 'quick' ? 'quick' : (Number(raw) || 'quick');
      void triggerRun(tier);
    });
    root.querySelector('#fqa-alert-verify-all')?.addEventListener('click', () => {
      void verifyAllFailedAction(alerts.items);
    });
    root.querySelector('#fqa-alert-resolve-transient')?.addEventListener('click', () => {
      const transient = alerts.items.filter(it => {
        if (!it.runId || !it.checkId) return false;
        const v = verificationFor(it.runId, it.checkId);
        return Boolean(v && (v.verdict === 'transient' || v.rechecked?.stillFailing === false));
      });
      void resolveTransientBatchAction(transient);
    });
    for (const btn of root.querySelectorAll('[data-fqa-jump-run]')) {
      btn.addEventListener('click', () => {
        state.runFilter = 'all';
        state.selectedRunId = btn.dataset.fqaJumpRun || '';
        state.runCollapsed = false;
        state.focusedCheckId = btn.dataset.fqaJumpCheck || '';
        clearArtifactPreview();
        draw();
        const escCheck = globalThis.CSS?.escape ? globalThis.CSS.escape(state.focusedCheckId) : state.focusedCheckId;
        const escRun = globalThis.CSS?.escape ? globalThis.CSS.escape(state.selectedRunId) : state.selectedRunId;
        const target = state.focusedCheckId
          ? root.querySelector(`[data-fqa-check-id="${escCheck}"]`)
          : ((state.selectedRunId && root.querySelector(`[data-fqa-run-item="${escRun}"]`)) || root.querySelector('.fqa-detail'));
        target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-jump-art]')) {
      btn.addEventListener('click', async () => {
        state.runFilter = 'all';
        state.selectedRunId = btn.dataset.fqaJumpArt || '';
        state.runCollapsed = false;
        await loadArtifact(state.selectedRunId, btn.dataset.fqaJumpFile, btn.dataset.fqaTitle || '');
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-env-jump]')) {
      btn.addEventListener('click', async () => {
        state.selectedEnv = btn.dataset.fqaEnvJump;
        state.runCollapsed = false;
        state.authDrawerOpen = false;
        state.focusedCheckId = '';
        await loadProjectDetails(state.selectedProject, state.selectedEnv).catch(err => { state.error = err.message; });
        draw();
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-promote]')) {
      btn.addEventListener('click', () => void promoteProposal(btn.dataset.fqaPromote));
    }
    for (const btn of root.querySelectorAll('[data-fqa-promote-check]')) {
      btn.addEventListener('click', () => void promoteCheckAction(btn.dataset.fqaPromoteCheck, btn.dataset.fqaPromoteId));
    }
    for (const btn of root.querySelectorAll('[data-fqa-verify-run]')) {
      btn.addEventListener('click', () => void verifyCheckAction(btn.dataset.fqaVerifyRun, btn.dataset.fqaVerifyCheck));
    }
    for (const btn of root.querySelectorAll('[data-fqa-resolve-run]')) {
      btn.addEventListener('click', () => void resolveCheckAction(btn.dataset.fqaResolveRun, btn.dataset.fqaResolveCheck, { undo: false }));
    }
    for (const btn of root.querySelectorAll('[data-fqa-unresolve-run]')) {
      btn.addEventListener('click', () => void resolveCheckAction(btn.dataset.fqaUnresolveRun, btn.dataset.fqaUnresolveCheck, { undo: true }));
    }
    for (const btn of root.querySelectorAll('[data-fqa-recheck-run]')) {
      btn.addEventListener('click', () => void recheckCheckAction(btn.dataset.fqaRecheckRun, btn.dataset.fqaRecheckCheck));
    }
    for (const btn of root.querySelectorAll('[data-fqa-ignore-pat]')) {
      btn.addEventListener('click', () => void addIgnoreRuleAction(btn.dataset.fqaIgnoreKind, btn.dataset.fqaIgnorePat));
    }
    for (const btn of root.querySelectorAll('[data-fqa-unignore-pat]')) {
      btn.addEventListener('click', () => void removeIgnoreRuleAction(btn.dataset.fqaUnignoreKind, btn.dataset.fqaUnignorePat));
    }
    for (const btn of root.querySelectorAll('[data-fqa-art]')) {
      btn.addEventListener('click', () => void loadArtifact(btn.dataset.fqaArt, btn.dataset.fqaFile, btn.dataset.fqaTitle || ''));
    }
    for (const link of root.querySelectorAll('[data-fqa-open-url]')) {
      link.addEventListener('click', ev => {
        const url = link.dataset.fqaOpenUrl || '';
        if (url && globalThis.window?.todoApp?.ticket) {
          ev.preventDefault();
          globalThis.window.todoApp.ticket(url, false).catch(() => {});
        }
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-copy-repro]')) {
      btn.addEventListener('click', () => {
        const run = state.runs.find(r => r.runId === btn.dataset.fqaCopyRepro);
        const check = run?.checks?.find(c => (c.id || '') === (btn.dataset.fqaCopyCheck || ''));
        if (!run || !check) return;
        const text = formatReproPlainText(check, run, currentProject()?.name || state.selectedProject);
        void copyText(text, t('fullqa.reproCopied', 'Repro guide copied to clipboard'));
      });
    }
    for (const btn of root.querySelectorAll('[data-fqa-copy-text]')) {
      btn.addEventListener('click', () => {
        void copyText(btn.dataset.fqaCopyText || '', t('fullqa.reproAccountCopied', 'Account name copied'));
      });
    }
    root.querySelector('#fqa-close-art')?.addEventListener('click', () => {
      clearArtifactPreview();
      draw();
    });
    root.querySelector('#fqa-art-modal')?.addEventListener('click', ev => {
      if (ev.target === ev.currentTarget) {
        clearArtifactPreview();
        draw();
      }
    });
    root.querySelector('#fqa-art-copy-img')?.addEventListener('click', () => {
      void copyArtifactImage();
    });
    root.querySelector('#fqa-art-zoom')?.addEventListener('click', () => {
      if (!state.artifactPreview) return;
      state.artifactPreview = { ...state.artifactPreview, zoom: !state.artifactPreview.zoom };
      draw();
    });
    root.querySelector('#fqa-art-copy')?.addEventListener('click', () => {
      if (state.artifactPreview?.text) {
        void copyText(state.artifactPreview.text, t('fullqa.artCopied', 'Copied to clipboard'));
      }
    });
  }

  if (typeof globalThis.document?.addEventListener === 'function') {
    globalThis.document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && (state.artifactPreview || state.artifactLoading || state.artifactError)) {
        clearArtifactPreview();
        draw();
      }
    });
  }

  return {
    render(lang) {
      state.lang = lang || 'en';
      draw();
      if (!state.loadedOnce && !state.loading) void refresh();
    },
    refresh,
    isBusy: () => Boolean(state.runningKey || state.savingCreds || state.togglingSched || state.verifyingKey || state.resolvingKey || state.recheckingKey || state.batchVerifying || state.batchResolving || state.ignoringKey || state.promotingKey),
  };
}
