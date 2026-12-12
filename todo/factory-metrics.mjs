// Only structured usage is counted. Never store prompts, raw events or model text in metrics.
const amount = n => typeof n==='number' && Number.isFinite(n) && n>=0;
const count = n => amount(n) && Number.isSafeInteger(n);
export const validRates = rates => rates && ['input','cached','output'].every(k=>amount(rates[k]) && rates[k]<=1000000)
  && Object.keys(rates).length===3;
export const newStats = () => ({started:Date.now(), steps:0, retries:0, repairs:0, reworks:0,
  interventions:0, tokens:0, tokenReports:0, costUsd:0, priced:0, estimatedUsd:0, estimated:0, unknown:0});

export function runnerOutput(stdout,builtin) {
  const parse = text => { try {return JSON.parse(text);} catch {return null;} };
  if (!builtin) return parse(stdout) || {};
  let result={},usage;
  for (const line of (stdout||'').split('\n')) {
    const event=parse(line);
    if (event?.type==='item.completed' && event.item?.type==='agent_message')
      result=parse(event.item.text)||{};
    if (event?.type==='turn.failed') {
      const temporary=/\b(?:ETIMEDOUT|ECONNRESET|EAI_AGAIN|502|503|504)\b/.test(String(event.error?.message||''));
      return {failure:temporary?'temporary':'runner'};
    }
    if (event?.type==='turn.completed' && event.usage) {
      const u=event.usage;
      usage={inputTokens:u.input_tokens,cachedTokens:u.cached_input_tokens,outputTokens:u.output_tokens};
    }
  }
  // A model's own answer is never a billing receipt.
  return {...result,usage};
}

export function account(stats,usage,rates) {
  const {inputTokens:input,outputTokens:output,costUsd,cachedTokens:cached=0}=usage??{};
  const valid=count(input) && count(output) && count(cached) && cached<=input;
  if (valid || count(usage?.tokens)) {
    stats.tokens+=valid ? input+output : usage.tokens;
    stats.tokenReports++;
  }
  if (amount(costUsd)) {
    stats.costUsd+=costUsd;
    stats.priced++;
  } else if (valid && validRates(rates)) {
    stats.estimatedUsd+=((input-cached)*rates.input+cached*rates.cached+output*rates.output)/1e6;
    stats.estimated++;
  } else return;
  stats.unknown--;
}

export function summarize(records,project) {
  const out = {total:0,done:0,unattended:0,reworked:0,interventions:0,steps:0,retries:0,repairs:0,
    tokens:0,tokenReports:0,priced:0,costUsd:0,estimated:0,estimatedUsd:0,unknown:0,legacy:0,projects:[],recent:[]};
  const projects=new Set(), times=[];
  for (const job of records) {
    if (job.status==='creating') continue;
    projects.add(job.project);
    if (project && project!==job.project) continue;
    const stats=job.stats;
    if (!stats) {out.legacy++;continue;}
    out.total++;
    if (job.status==='done') {
      out.done++;
      if (!stats.interventions) out.unattended++;
      if (stats.finished>=stats.started) times.push(stats.finished-stats.started);
    }
    if (stats.reworks) out.reworked++;
    for (const k of ['steps','interventions','repairs','retries','tokens','tokenReports','priced','costUsd','estimated','estimatedUsd','unknown'])
      out[k]+=stats[k]||0;
    out.recent.push({slug:job.slug,title:job.title,project:job.project,status:job.status,
      updated:job.updated, durationMs:stats.finished ? stats.finished-stats.started : null,...stats});
  }
  out.projects=[...projects].sort();
  out.recent.sort((a,b)=>b.started-a.started);
  out.recent=out.recent.slice(0,20);
  times.sort((a,b)=>a-b);
  out.medianMs=times.length ? (times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/2 : null;
  if (!out.priced) out.costUsd=null;
  if (!out.estimated) out.estimatedUsd=null;
  if (!out.tokenReports) out.tokens=null;
  return out;
}
