// Loaded only when settings or the Automation tab is opened.
export function factoryPanels({h,t,post,paint,toast,refresh,label}) {
  let path='', access='investigate', review, busy=false, error='', revoke='';
  let filter='', report, request, metricError='';
  const name=p=>p.split(/[\\/]/).pop() || p;
  const permission=k=>k==='investigate' ? t('조사만','Investigate only') : t('로컬 수정·커밋','Local edits and commits');
  const disabled=()=>busy?'disabled':'';
  function connections(snapshot) {
    const list=snapshot.connections || [];
    return `<section class="factory-stack" aria-labelledby="projects-title">
      <div class="factory-line"><h4 id="projects-title">${t('연결한 프로젝트','Connected projects')} · ${list.length}</h4></div>
      ${list.map(c=>`<div class="factory-project">
        <b>${h(name(c.project))}</b> · ${permission(c.access)}
        <p class="meta mono">${h(c.project)}</p>
        <div class="actions">
        ${revoke===c.project ? `<button class="btn" type="button" data-action="project-remove" data-id="${h(c.project)}" data-revision="${h(snapshot.connectionRevision)}" ${disabled()}>${t('연결 해제 확인','Confirm disconnect')}</button>
          <button class="btn btn-quiet" type="button" data-action="project-cancel">${t('취소','Cancel')}</button>` :
          `<button class="btn btn-quiet" type="button" data-action="project-edit" data-id="${h(c.project)}" data-access="${h(c.access)}" ${disabled()}>${t('권한 변경','Change permission')}</button>
          <button class="btn btn-quiet" type="button" data-action="project-revoke" data-id="${h(c.project)}" ${disabled()}>${t('연결 해제','Disconnect')}</button>`}
        </div></div>`).join('')}
      ${snapshot.disabled ? `<p class="set-note">${t('소유자가 자동화를 비활성화했습니다.','Local automation is disabled by the owner.')}</p>` : `
      <form class="factory-form" method="post" action="/api/factory" data-form="project-check" aria-labelledby="project-label">
        <div class="field"><label id="project-label" for="project-path">${t('Git 프로젝트의 절대 경로','Absolute Git project path')}</label>
          <input id="project-path" name="project" value="${h(path)}" data-fresh="true" required maxlength="4096" spellcheck="false" autocomplete="off" placeholder="/path/to/project" ${disabled()}></div>
        <fieldset ${disabled()}><legend>${t('허용 범위','Permission')}</legend>
          ${['investigate','local'].map(k=>`<label><input type="radio" name="access" value="${k}" ${access===k?'checked':''}>${permission(k)}</label>`).join('')}</fieldset>
        <p class="set-note">${t('저장된 커밋에서 작업마다 전용 폴더를 만듭니다. 원본의 미커밋 변경은 가져오지 않습니다.','Each goal runs in a separate worktree from the committed version. Uncommitted changes stay in the original folder.')}</p>
        ${review ? `<div class="factory-check" role="status"><b>${h(name(review.project))} · ${h(review.head.slice(0,10))}</b>
          <p>${permission(review.access)} · ${review.runner==='codex' ? 'Codex CLI' : t('소유자 실행기','Owner adapter')}</p>
          <p>${review.initialize ? t('이 폴더에 .sdlc를 초기화합니다. ','Initializes .sdlc in this folder. ') : ''}
            ${t('모델이 프로젝트 내용을 처리할 수 있습니다. 이 컴퓨터의 확인창에서 허용한 뒤 연결됩니다.','The model may process project files. Confirm on this computer to connect.')}</p>
          <button type="button" class="btn btn-primary" data-action="project-connect" ${disabled()}>${t('연결 및 권한 확인','Confirm connection')}</button></div>` :
          `<button type="submit" class="btn" ${disabled()}>${t('프로젝트 확인','Check project')}</button>`}
      </form>`}
      ${busy ? `<p role="status">${t('확인 중…','Checking…')}</p>` : ''}
      ${error ? `<p class="field-error" role="alert">${h(error)}</p>` : ''}
    </section>`;
  }

  function change(el) {
    if (el.id==='metrics-project') {filter=el.value;invalidate();paint();return;}
    if (el.form?.dataset.form!=='project-check') return;
    if (el.name==='project') path=el.value;
    if (el.name==='access') access=el.value;
    const redraw=review || error;
    review=null; error='';
    if (redraw) paint();
  }

  async function project(action,el) {
    if (busy) return;
    error='';
    if (action==='project-revoke') {revoke=el.dataset.id;paint();return;}
    revoke='';
    if (action==='project-cancel') {paint();return;}
    if (action==='project-edit') {
      path=el.dataset.id;access=el.dataset.access;review=null;paint();
      document.getElementById('project-path')?.focus();
      return;
    }
    if (action==='project-check') {
      const fields=new FormData(el);
      path=String(fields.get('project')).trim();
      access=fields.get('access');
    }
    busy=true;paint();
    try {
      if (action==='project-check') {
        review=await post({op:'project',project:path,access});
        return;
      }
      if (action==='project-connect' && review) {
        await post({op:'connect',project:review.project,access:review.access,revision:review.revision});
        toast(t('프로젝트 권한을 저장했습니다.','Project permission saved.'));
      } else if (action==='project-remove') {
        await post({op:'disconnect',project:el.dataset.id,revision:el.dataset.revision});
        toast(t('연결을 해제했습니다. 작업 폴더는 보존했습니다.','Disconnected. Worktrees have been kept.'));
      } else return;
      review=null;path='';access='investigate';
      await refresh();
    } catch (e) {error=e.message;review=null;}
    finally {busy=false;paint();}
  }

  const money=n=>n==null?t('미측정','Unknown'): '$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:5});
  const rate=(n,total)=>total?Math.round(100*n/total)+'%':'—';
  const duration=ms=>ms==null?'—':ms<60000?Math.round(ms/1000)+t('초','s'):(ms/60000).toFixed(1)+t('분','m');
  const cost=r=>[
    r.priced ? money(r.costUsd) : '',
    r.estimated ? t('추정 ','Est. ')+money(r.estimatedUsd) : '',
    r.unknown ? t('미측정 ','Unknown ')+r.unknown+t('회',' calls') : '',
  ].filter(Boolean).join(' · ') || '—';
  function invalidate() {request=report=null;metricError='';}
  async function measure() {
    const current=request={};
    try {
      const result=await post({op:'metrics',project:filter});
      if (current===request) report=result;
    } catch(e){if(current===request) metricError=e.message;}
    finally {if(current===request){request=null;paint();}}
  }
  function dashboard() {
    if (!report && !request && !metricError) void measure();
    const m=report;
    const metric=(title,value,detail)=>`<div><dt>${title}</dt><dd>${h(value)}</dd><dd class="meta">${h(detail)}</dd></div>`;
    return `<section class="factory-report factory-stack" aria-labelledby="metrics-title">
      <div class="factory-line"><h3 id="metrics-title">${t('비용과 성과','Cost and performance')}</h3>
      <div class="actions">
      ${m?.projects.length?`<select id="metrics-project" aria-label="${t('집계할 프로젝트','Filter by project')}"><option value="">${t('모든 프로젝트','All projects')}</option>
        ${m.projects.map(p=>`<option value="${h(p)}" ${filter===p?'selected':''}>${h(p)}</option>`).join('')}</select>`:''}
      <button type="button" class="btn btn-quiet" data-action="metrics-refresh">${t('새로고침','Refresh')}</button></div></div>
      ${metricError?`<p role="alert">${h(metricError)}</p>`:!m?`<p role="status">${t('집계 중…','Loading…')}</p>`:
        !m.total?`<p class="set-note">${t('첫 자동 작업을 시작하면 비용과 완료율이 표시됩니다.','Cost and completion rates appear after your first local goal.')}</p>`:`
        <dl class="factory-figures">
        ${metric(t('무개입 완료','Unattended'),rate(m.unattended,m.total),m.unattended+' / '+m.total+t('건',' goals'))}
        ${metric(t('재작업','Rework'),rate(m.reworked,m.total),m.reworked+t('건 · 자동 수정 ',' goals · repairs ')+m.repairs)}
        ${metric(t('완료 시간 중앙값','Median time'),duration(m.medianMs),m.done+t('건 완료',' completed'))}
        ${metric(t('보고된 비용','Reported cost'),money(m.costUsd),m.priced+t('회 측정 · ',' priced · ')+m.unknown+t('회 미측정',' unknown'))}
        </dl>
        <p class="meta">${t('실행','Steps')} ${m.steps} · ${t('재시도','Retries')} ${m.retries} · ${t('토큰','Tokens')} ${m.tokens==null?'—':m.tokens.toLocaleString()}${m.estimated?' · '+t('추정 비용 ','Est. ')+money(m.estimatedUsd):''}</p>
        <p class="set-note">${t('누적 접수 기준입니다. 대기·실패도 포함하며, 승인이나 수동 재개가 있으면 무개입에서 제외합니다.','All recorded goals count, including waiting and failed work. Approvals and manual restarts count as interventions.')}</p>
        <details class="fold"><summary>${t('최근 작업별 비용과 시간','Recent cost and time per goal')}</summary>
        ${m.recent.map(r=>`<div class="factory-job"><b>${h(r.title)}</b>
          <span class="meta">${h(name(r.project))} · ${label(r.status)} · ${duration(r.durationMs)} · ${cost(r)} · ${t('재작업','Rework')} ${r.reworks}</span></div>`).join('')}</details>`}
        ${m?.legacy?`<p class="meta">${t('측정 전 작업 제외','Older goals excluded')} · ${m.legacy}</p>`:''}
      </section>`;
  }
  return {connections,change,project,dashboard,invalidate};
}
