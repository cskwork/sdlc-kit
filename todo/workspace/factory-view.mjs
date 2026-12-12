// UI preferences can narrow a local run. Only the worker reads the owner's runner and project grants.
export function factoryView({ api, h, lang, paint, toast }) {
  const t = (ko, en) => lang() === 'ko' ? ko : en;
  const post = body => api('/api/factory', { method: 'POST', body });
  let snapshot, pending, again = false, error = '', scope = '', draft, chosen = '', kind = 'change', saving = false;
  let preview, panels, importing, panelError;
  function loadPanels() {
    if (!importing) importing=import('./factory-panels.mjs').then(({factoryPanels})=>{
      panels=factoryPanels({h,t,post,paint,toast,refresh,label});
    }).catch(e=>{panelError=e.message;}).finally(paint);
    return panelError ? `<p role="alert">${h(panelError)}</p>` : '';
  }
  function dashboard() {return panels?.dashboard() ?? loadPanels();}
  function reloadMetrics() {panels?.invalidate();paint();}
  const project=(action,el)=>panels?.project(action,el);

  async function readGates(project) {
    const state = preview = { project };
    try { state.required = (await post({op:'gates',project})).required; }
    catch (e) { state.error = e.message; }
    if (state === preview) paint();
  }
  function refresh() { preview = null; return load(); }
  const labels = () => ({
    start: t('시작 전', 'Before starting'), plan: t('계획 검토', 'Review plan'),
    ui: t('화면 변경 전', 'Before UI changes'), commit: t('커밋 전', 'Before committing'),
    essential: t('필수만', 'Essential only'), custom: t('직접 지정', 'Custom'), paused: t('일시정지', 'Paused'),
    change: t('수정', 'Change'), investigation: t('조사만', 'Investigate only'),
    queued: t('대기', 'Queued'), running: t('진행 중', 'Running'), done: t('완료', 'Done'),
    human: t('결정 필요', 'Needs a decision'), confirm: t('확인 필요', 'Confirm'),
    blocked: t('막힘', 'Blocked'), interrupted: t('실행 중단', 'Interrupted'), budget: t('한도 도달', 'Limit reached'),
    intent: t('목표 확인', 'Intent'), build: t('구현', 'Build'), evidence: t('검증', 'Verify'),
    review: t('독립 리뷰', 'Review'), recheck: t('환경 점검', 'Environment check'),
  });
  const label = key => h(labels()[key] || key);
  const noConnection = () => `<p class="set-note" role="status">${t('실행기 연결 필요 · 설정에서 프로젝트와 허용 범위를 지정하세요.','Connect a project and choose its permission in Settings.')}</p>
    <button type="button" class="btn" data-action="factory-config">${t('프로젝트 연결','Connect project')}</button>`;
  const retry = () => `<button class="btn btn-quiet" type="button" data-action="factory-refresh">${t('새로고침','Refresh')}</button>`;
  function load() {
    if (pending) { again = true; return pending; }
    pending = post({ op: 'show' }).then(data => {
      snapshot = data;
      panels?.invalidate();
      if (scope && !data.projects.includes(scope)) {scope='';draft=null;}
      error = '';
      if (!data.projects.includes(chosen)) chosen = data.projects[0] || '';
    }).catch(e => { error = e.message; }).finally(() => { pending = null; paint(); if (again) { again = false; void load(); } });
    return pending;
  }
  const loading = () => {
    if (error) return `<p role="alert">${h(error)}</p>${retry()}`;
    if (!snapshot) { if (!pending) void load(); return `<p role="status">${t('연결 확인 중…','Checking connection…')}</p>`; }
    return '';
  };
  const options = selected => snapshot.projects.map(p =>
    `<option value="${h(p)}" ${p === selected ? 'selected' : ''}>${h(p.split(/[\\/]/).pop() + ' · ' + p)}</option>`).join('');
  const profile = key => snapshot.policy.projects[key] ?? snapshot.policy.base;
  const paused = key => snapshot.policy.base.mode === 'paused' || profile(key).mode === 'paused';
  function jobs(id, all = false) {
    const list = snapshot?.jobs.filter(j => !id || j.id === id) || [];
    if (!id && !all && list.length > 4) list.splice(4);
    if (id && !list.length) return '';
    return list.map(job => {
      const action = job.status === 'confirm' ? 'confirm' : 'resume';
      const canResume = ['blocked','paused','budget','interrupted','queued'].includes(job.status);
      return `<div class="factory-job">
        <div class="factory-line"><b>${h(job.title)}</b><span class="meta">${label(job.status)}${job.step !== 'done' ? ' · ' + label(job.step) : ''}</span></div>
        <p class="set-note">${h(job.criteria)}</p>
        ${job.review && job.step !== 'start' ? `<details class="fold"><summary>${t('확인할 변경','Review changes')} · ${h(job.confirmation?.slice(0,8))}</summary><pre>${h(job.review)}</pre></details>` : ''}
        ${job.workspace ? `<details class="fold"><summary>${t('전용 작업 폴더','Isolated worktree')} · <span class="mono">${h(job.base.slice(0,8))}</span></summary>
          <p class="mono">${h(job.branch)}</p><p class="meta mono">${h(job.workspace)}</p></details>` : ''}
        ${job.commit || job.result ? `<p class="meta">${h([job.commit?.slice(0,10),job.result].filter(Boolean).join(' · '))}</p>` : ''}
        ${job.reason && job.status !== 'confirm' ? `<p class="meta">${h(job.reason)}</p>` : ''}
        <div class="actions">
        ${canResume || action === 'confirm' ? `<button type="button" class="btn btn-primary" data-action="factory-${action}" data-id="${h(job.slug)}" data-confirmation="${h(job.confirmation || '')}" ${paused(job.project) ? 'disabled' : ''}>${action === 'confirm' ? t('확인 후 계속','Confirm and continue') : t('상태 확인 후 재개','Recheck and resume')}</button>` : ''}
        ${job.status === 'confirm' ? `<button class="btn btn-quiet" type="button" data-action="factory-resume" data-id="${h(job.slug)}">${t('변경 다시 확인','Recheck changes')}</button>` : ''}
        ${id ? '' : `<button class="btn btn-quiet" type="button" data-action="open-task" data-id="${h(job.id)}">${t('작업 열기','Open task')}</button>`}
        </div></div>`;
    }).join('');
  }
  function goals() {
    const state = loading();
    if (state) return state;
    const p = profile(chosen);
    const grant=snapshot.connections?.find(c=>c.project===chosen);
    const investigations=grant?.access==='investigate';
    if (investigations) kind='investigation';
    if (chosen && preview?.project !== chosen) void readGates(chosen);
    const required = (preview?.required || []).filter(k => kind !== 'investigation' || k === 'intent');
    const checks = kind === 'investigation' ? ['start'] : ['start','plan','ui','commit'];
    const extra = p.mode === 'custom' ? checks.filter(k => p[k] && (k !== 'ui' || kind === 'ui') &&
      !(required.includes('plan') && (k === 'plan' || k === 'ui'))) : [];
    const hint = paused(chosen) ? label('paused') : preview?.error ? h(preview.error)
      : !preview?.required ? t('필수 승인 확인 중…','Checking required approvals…') : [
        t('프로젝트 필수 승인','Project approval') + ' · ' + (required.map(label).join(', ') || t('없음','None')),
        extra.length && t('추가 확인','Extra checks') + ' · ' + extra.map(label).join(', '),
        kind === 'investigation' ? t('코드 변경 없이 조사합니다.', 'Investigation only. No code changes.')
          : t('로컬에서만 실행합니다. 위험한 변경은 항상 확인합니다.', 'Local only. Risky changes always require approval.'),
      ].filter(Boolean).join('<br>');
    return `<div class="factory-stack">
      ${chosen ? `<form class="factory-form" data-form="auto-goal" method="post" action="/api/items" aria-labelledby="layer-title">
        <div class="field"><label for="factory-project">${t('프로젝트','Project')}</label>
        <select name="project" id="factory-project">${options(chosen)}</select></div>
        <div class="field"><label for="auto-goal-input">${t('목표','Goal')}</label>
        <input id="auto-goal-input" data-testid="auto-goal-input" name="title" autocomplete="off" maxlength="240" required></div>
        <div class="field"><label for="auto-goal-criteria">${t('완료 조건','Acceptance criteria')}</label>
        <input id="auto-goal-criteria" name="criteria" autocomplete="off" maxlength="1000" required></div>
        <fieldset><legend>${t('작업 유형','Task type')}</legend>
        ${(investigations?['investigation']:['change','ui','investigation']).map(k => `<label><input type="radio" name="kind" data-fresh value="${k}" ${kind === k ? 'checked' : ''}>${k === 'ui' ? t('화면 수정','UI change') : label(k)}</label>`).join('')}</fieldset>
        <p class="set-note" role="status">${hint}
        ${grant?.isolated ? t('작업별 전용 Git 폴더를 사용합니다.',' Uses an isolated Git worktree.') : ''}</p>
        <button class="btn btn-primary" data-testid="auto-goal-submit" type="submit" ${saving || paused(chosen) || !preview?.required ? 'disabled' : ''}>${t('작업 시작','Start work')}</button>
      </form>` : noConnection()}
      <div class="factory-line"><h3>${t('실행 기록','Local runs')}</h3>${retry()}</div>${jobs(null,true)}
    </div>`;
  }
  function settings() {
    const state = loading();
    if (state) return state;
    const p = draft?.policy || profile(scope);
    return `<section class="set" id="factory-settings"><h3 class="sub-title" id="factory-title">${t('로컬 작업 자동화','Local automation')}</h3>
      ${panels?.connections(snapshot) ?? loadPanels()}
      <form class="factory-form" data-form="factory-policy" action="/api/factory" method="post" aria-labelledby="factory-title">
      <div class="field"><label for="factory-scope">${t('설정 범위','Applies to')}</label>
      <select id="factory-scope" name="project"><option value="">${t('전체 프로젝트 기본값','Default for all projects')}</option>${options(scope)}</select></div>
      <fieldset><legend>${t('사람에게 확인할 때','When to ask')}</legend>
        ${['essential','custom','paused'].map(m => `<label><input type="radio" name="mode" value="${m}" ${m === p.mode ? 'checked' : ''}>${label(m)}</label>`).join('')}
      </fieldset>
      <p class="set-note">${t('프로젝트의 필수 승인과 위험 변경은 항상 확인합니다. 전체 일시정지는 모든 새 단계에 적용됩니다.', 'Project gates and risk approvals stay in force. Global pause stops every new step.')}</p>
      <fieldset ${p.mode === 'custom' ? '' : 'hidden'}><legend>${t('추가 확인','Also ask')}</legend>
        ${['start','plan','ui','commit'].map(k => `<label><input type="checkbox" name="${k}" ${p[k] ? 'checked' : ''}>${label(k)}</label>`).join('')}
      </fieldset>
      <div class="factory-line">${[['retries',t('자동 복구 한도','Recovery attempts'),0,5],['dailyCalls',t('프로젝트별 일일 호출 한도','Daily calls per project'),1,500]].map(([k,name,min,max]) =>
        `<label>${name}<input type="number" required min="${min}" max="${max}" name="${k}" value="${h(p[k])}"></label>`).join('')}</div>
      <details class="fold" id="factory-pricing" ${p.rates?'open':''}>
        <summary>${t('토큰 단가 설정 · 선택','Token prices · optional')}</summary>
        <p class="set-note">${t('100만 토큰당 USD. 세 단가를 모두 입력하면 이후 실행부터 추정합니다. 모두 비우면 금액을 추정하지 않습니다.','USD per million tokens. Set all three prices for future estimates or clear all to disable estimates.')}</p>
        <div class="factory-line">${[['input',t('입력','Input')],['cached',t('캐시 입력','Cached')],['output',t('출력','Output')]].map(([k,text])=>
          `<label>${text}<input type="number" min="0" max="1000000" step="any" name="rate-${k}" value="${h(p.rates?.[k]??'')}"></label>`).join('')}</div>
      </details>
      <div class="actions"><button type="submit" class="btn btn-primary" ${saving ? 'disabled' : ''}>${t('설정 적용','Apply settings')}</button>
      ${scope && snapshot.policy.projects[scope] ? `<button type="button" class="btn" data-action="factory-inherit">${t('기본값 사용','Use defaults')}</button>` : ''}
      <span class="meta" role="status">${t('적용 중','Effective')} · ${paused(scope) ? label('paused') : label(profile(scope).mode)} · v${snapshot.policy.revision}</span></div></form></section>`;
  }
  function readForm(form) {
    const fields = new FormData(form);
    const rates=Object.fromEntries(['input','cached','output'].map(k=>[k,fields.get('rate-'+k)??'']));
    const priced=Object.values(rates).some(v=>v!=='');
    return { ...(priced?{rates}:{}), mode: fields.get('mode'), start: fields.has('start'), plan: fields.has('plan'),
      ui: fields.has('ui'), commit: fields.has('commit'), retries: Number(fields.get('retries')), dailyCalls: Number(fields.get('dailyCalls')) };
  }
  function change(el) {
    panels?.change(el);
    if (el.id === 'factory-scope') { scope = el.value; draft = null; }
    else if (el.form?.dataset.form === 'factory-policy') {
      draft = { revision: draft?.revision ?? snapshot.policy.revision, policy: readForm(el.form) };
    }
    else if (el.id === 'factory-project') chosen = el.value;
    else if (el.form?.dataset.form === 'auto-goal' && el.name === 'kind') kind = el.value;
    else return;
    if (el.type !== 'number' && el.type !== 'checkbox') paint();
  }
  async function apply(form) {
    if (saving) return;
    saving = true;
    try {
      const revision = draft?.revision ?? snapshot.policy.revision;
      if (revision !== snapshot.policy.revision) {
        draft = null;
        toast(t('다른 창에서 설정이 변경되어 최신 값을 표시합니다. 다시 확인하세요.', 'Settings changed. Review the latest values.'));
        return;
      }
      const policy=form ? readForm(form) : null;
      if (policy?.rates) {
        for (const [key,value] of Object.entries(policy.rates)) {
          if (value==='') {toast(t('세 단가를 모두 입력하거나 모두 비워 주세요.','Enter all three prices or clear all three.'));return;}
          policy.rates[key]=Number(value);
        }
      }
      const data = await post({op:'policy', project:scope, revision, policy});
      snapshot = data;
      draft = null;
      toast(t('설정을 적용했습니다.','Settings applied.'));
    } catch (e) {
      toast(e.message);
      await load();
      if (draft && draft.revision !== snapshot.policy.revision) draft = null;
    } finally { saving = false; paint(); }
  }
  async function submit(form) {
    if (saving) return;
    saving = true;
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      const { title, criteria, project, kind } = Object.fromEntries(new FormData(form));
      const res = await api('/api/items', {method:'POST', body:{ op:'create', text:title, project, goal:{ criteria, kind } }});
      if (!res.createdId) throw new Error(t('생성된 작업을 확인할 수 없습니다.', 'Missing task receipt.'));
      for (const id of ['auto-goal-input','auto-goal-criteria']) {
        const input = document.getElementById(id);
        if (input) input.value = '';
      }
      toast(res.duplicate ? t('기존 작업을 유지했습니다.', 'Kept the existing task.') : t('작업을 등록했습니다.', 'Task queued.'));
    } catch (e) { toast(e.message); }
    finally { saving = false; button.disabled = false; await load(); }
  }
  async function action(el, op) {
    if (el.disabled) return;
    el.disabled = true;
    try { await post({op, slug:el.dataset.id, confirmation:el.dataset.confirmation}); }
    catch (e) { toast(e.message); }
    finally { el.disabled = false; await load(); }
  }
  return { load, refresh, goals, settings, change, apply, submit, action, jobs, project, dashboard, reloadMetrics };
}
