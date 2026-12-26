import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { factoryRequest } from '../todo/factory.mjs';
import * as core from '../todo/core.mjs';
import { adapter, fixture, kit } from './factory-fixture.mjs';

test('a project must be the worktree root even when its parent is a valid repository', async t => {
  const f=fixture(t,{isolation:'worktree'});
  const nested=path.join(f.project,'child folder');
  fs.mkdirSync(nested);
  await assert.rejects(f.api({op:'project',project:nested,access:'investigate'}),/root of a Git project/);
  assert.equal(fs.existsSync(path.join(nested,'.sdlc')),false);
});

test('project grants require owner consent, preserve unrelated keys, enforce scope and allow revocation', async t => {
  const f = fixture(t);
  const owner = path.join(f.root,'todo-agent.json');
  const config = JSON.parse(fs.readFileSync(owner));
  config.ask = {notes:'preserved'};
  config.factory.projects = [];
  fs.writeFileSync(owner,JSON.stringify(config));
  const connect = {op:'project',project:f.project,access:'investigate'};
  const served = (body, consent=true) => factoryRequest(f.file,body,{confirmProject:async()=>consent});
  const preview = await served(connect);
  assert.equal(preview.project,f.project);
  assert.equal(preview.head,f.git('rev-parse','HEAD'));
  const request = {...connect, op:'connect', revision:preview.revision};
  await assert.rejects(served(request,false),/cancelled/i);
  assert.deepEqual(JSON.parse(fs.readFileSync(owner)),config);
  await assert.rejects(served({...request,access:'local'}),/changed/i);
  await assert.rejects(served({...request,runner:['bad']}),/Unexpected/i);
  const result = await served(request);
  assert.equal(result.connections[0].access,'investigate');
  assert.deepEqual(JSON.parse(fs.readFileSync(owner)).ask,config.ask);
  await assert.rejects(f.create('write'),/investigation/i);
  await f.create('explain','investigation');
  await f.until('done');
  await served({op:'disconnect',project:f.project,revision:result.connectionRevision});
  await assert.rejects(f.create('revoked','investigation'),/Connect/);
  assert.deepEqual(JSON.parse(fs.readFileSync(owner)).factory.projects,[]);
});

test('isolated goals use the submitted HEAD, keep dirty original changes and resume on the same branch', async t => {
  const f = fixture(t,{isolation:'worktree'});
  const before = f.git('rev-parse','HEAD');
  fs.writeFileSync(path.join(f.project,'answer.js'),'personal change\n');
  await f.settings({mode:'custom',commit:true});
  const {slug} = await f.create();
  const first = await f.until('confirm');
  assert.notEqual(first.workspace,f.project);
  assert.equal(first.base,before);
  assert.equal(core.load(f.file).items[0].project,first.workspace);
  const other = await f.create('independent');
  const second = await f.until('confirm',1);
  assert.notEqual(first.branch,second.branch);
  assert.notEqual(first.workspace,second.workspace);
  await f.api({op:'confirm',slug,confirmation:first.confirmation});
  await f.until('done',slug);
  assert.equal(f.git('rev-parse',first.branch+'^'),before);
  assert.equal(f.git('rev-parse','HEAD'),before);
  assert.equal(fs.readFileSync(path.join(f.project,'answer.js'),'utf8'),'personal change\n');
  assert.equal(f.git('rev-parse',second.branch),before);
  assert.equal(other.slug,second.slug);
});

test('a failing test is repaired in isolation, independently rechecked, and accounted for', async t => {
  const check = [process.execPath,'-e',"if(require('fs').readFileSync('answer.js','utf8')!=='console.log(42)\\n')process.exit(1)"];
  const f = fixture(t,{isolation:'worktree',verify:check});
  fs.appendFileSync(path.join(f.root,'runner.mjs'),`
if(step==='build') fs.writeFileSync('answer.js','console.log(40)\\n');
if(step==='repair') fs.writeFileSync('answer.js','console.log(42)\\n');
console.log(JSON.stringify({usage:{costUsd:0.025,inputTokens:40,outputTokens:10}}));
`);
  await f.create('repairable');
  const job=await f.until('done');
  assert.equal(f.git('show',job.branch+':answer.js'),'console.log(42)');
  const totals=await f.api({op:'metrics'});
  assert.equal(totals.total,1);
  assert.equal(totals.unattended,1);
  assert.equal(totals.reworked,1);
  assert.equal(totals.steps,7);
  assert.equal(totals.tokens,350);
  assert.equal(totals.unknown,0);
  assert.ok(Math.abs(totals.costUsd-0.175)<1e-8);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
});

test('recovery stops at the configured limit and never commits an unverified fix', async t => {
  const f=fixture(t,{isolation:'worktree',verify:[process.execPath,'-e','process.exit(1)']});
  await f.settings({retries:1});
  await f.create('permanent failure');
  const job=await f.until('blocked');
  assert.match(job.reason,/verification|repair/i);
  assert.equal(f.git('rev-parse',job.branch),job.base);
  const totals=await f.api({op:'metrics'});
  assert.equal(totals.retries,1);
  assert.equal(totals.unattended,0);
  assert.ok(totals.unknown>0);
  assert.equal(totals.costUsd,null);
});

test('temporary runner failure retries only an unchanged step and does not double-charge a retry', async t => {
  const f=fixture(t,{isolation:'worktree'});
  const runner=path.join(f.root,'runner.mjs');
  fs.writeFileSync(runner,adapter.replace("if (step === 'intent') {",`if (step === 'intent' && !fs.existsSync('../once')) {
  fs.writeFileSync('../once','1');process.exit(75);
}
if (step === 'intent') {`));
  await f.create('temporary failure','investigation');
  await f.until('done');
  const summary=await f.api({op:'metrics',project:f.project});
  assert.equal(summary.steps,3);
  assert.equal(summary.retries,1);
  assert.equal(summary.unknown,3);
  assert.equal(summary.reworked,0);
});

test('changing isolation cannot authorize an old in-place task to write to the source', async t=>{
  const f=fixture(t);
  await f.settings({mode:'custom',start:true});
  const {slug}=await f.create('previous job');
  const first=await f.until('confirm');
  const info=await f.api({op:'project',project:f.project,access:'local'});
  await factoryRequest(f.file,{op:'connect',project:f.project,access:'local',revision:info.revision},
    {confirmProject:async()=>true});
  await assert.rejects(f.api({op:'resume',slug}),/isolation/i);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(first.step,'start');
});

test('an unexpected branch tip invalidates even the first goal confirmation',async t=>{
  const f=fixture(t,{isolation:'worktree'});
  await f.settings({mode:'custom',start:true});
  const {slug}=await f.create('unexpected head');
  const first=await f.until('confirm');
  execFileSync('git',['commit','-q','--allow-empty','-m','foreign'],{cwd:first.workspace});
  await assert.rejects(f.api({op:'confirm',slug,confirmation:first.confirmation}),/changed/i);
  assert.equal(fs.existsSync(path.join(f.root,'steps')),false);
});

test('a worker can finish between reading its job and checking its PID', async t => {
  const f = fixture(t);
  await f.settings({mode: 'custom', start: true});
  const {slug} = await f.create('final confirmation');
  const confirmed = await f.until('confirm');
  const file = path.join(f.root, 'todo-factory', slug + '.json');
  const final = fs.readFileSync(file);
  const pid = 2147483000;
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(final), status: 'running', pid }));
  t.mock.method(process, 'kill', (target, signal) => {
    assert.equal(signal, 0);
    assert.equal(Math.abs(target), pid);
    if (target === pid) fs.writeFileSync(file, final);
    throw Object.assign(new Error('worker finished'), { code: 'ESRCH' });
  });
  const [current] = (await f.show()).jobs;
  assert.equal(current.status, 'confirm');
  assert.equal(current.confirmation, confirmed.confirmation);
});

test('missing worktrees become blocked and the dashboard shows interrupted workers',async t=>{
  const f=fixture(t,{isolation:'worktree'});
  await f.settings({mode:'custom',start:true});
  const {slug}=await f.create('missing checkout');
  const job=await f.until('confirm');
  const file=path.join(f.root,'todo-factory',slug+'.json');
  const stored=JSON.parse(fs.readFileSync(file));
  Object.assign(stored,{status:'running',pid:0});
  fs.writeFileSync(file,JSON.stringify(stored));
  assert.equal((await f.api({op:'metrics'})).recent[0].status,'interrupted');
  fs.renameSync(job.workspace,job.workspace+'.moved');
  await f.api({op:'resume',slug});
  // The worker publishes the blocked job before writing the board's wait reason.
  const recorded = job => job.status === 'blocked' && Boolean(job.reason) &&
    core.load(f.file).items.find(i => i.id === job.id)?.waiting === job.reason &&
    !fs.existsSync(f.file + '.lock');
  let updated = (await f.show()).jobs[0];
  for (let i = 0; i < 60 && !recorded(updated); i++) {
    await wait(100);
    updated = (await f.show()).jobs[0];
  }
  assert.equal(updated.status,'blocked');
  assert.ok(recorded(updated), 'worker did not finish writing the wait reason');
  assert.match(updated.reason,/worktree/i);
  assert.ok(updated.stats.interventions>stored.stats.interventions);
});

test('repair receives useful failure evidence without raw secrets or a command from the user',async t=>{
  const check=[process.execPath,'-e',"if(!require('fs').readFileSync('answer.js','utf8').includes('43')){console.error('FAIL rounding.spec.js expected 43');console.error('api_key=private-fixture');process.exit(1)}"];
  const f=fixture(t,{isolation:'worktree',verify:check});
  fs.appendFileSync(path.join(f.root,'runner.mjs'),`
if(step==='repair'){
 const report=JSON.parse(process.argv[2]).diagnostic;
 if(!report || !report.includes('rounding.spec.js') || report.includes('private-fixture'))process.exit(2);
 fs.writeFileSync('answer.js','console.log(43)\\n');
}
`);
  await f.api({op:'create',text:'fix rounding',project:f.project,goal:{criteria:'Print 43'}});
  await f.until('done');
  assert.doesNotMatch(fs.readFileSync(f.file,'utf8'),/private-fixture|rounding.spec.js/);
});

test('changing the verification command invalidates a pending build receipt', async t=>{
  const f=fixture(t,{isolation:'worktree',verify:[process.execPath,'-e','process.exit(0)']});
  await f.settings({dailyCalls:3,retries:0});
  await f.create('new verifier');
  const pending=await f.until('budget');
  assert.equal(pending.step,'commit');
  const owner=path.join(f.root,'todo-agent.json');
  const cfg=JSON.parse(fs.readFileSync(owner));
  cfg.factory.verify=[process.execPath,'-e','process.exit(1)'];
  fs.writeFileSync(owner,JSON.stringify(cfg));
  await f.settings({dailyCalls:20});
  const job=await f.until('blocked');
  assert.equal(f.git('rev-parse',job.branch),job.base);
  assert.match(job.reason,/verification/i);
});

test('a temporary build outage counts as one retry and no code rework',async t=>{
  const f=fixture(t,{isolation:'worktree'});
  fs.writeFileSync(path.join(f.root,'runner.mjs'),adapter.replace("if (step === 'build' && goal",`if (step==='build' && !fs.existsSync('../attempted')) {
    fs.writeFileSync('../attempted','');process.exit(75);
  }
  if (step === 'build' && goal`));
  await f.create('retry a build');
  await f.until('done');
  const report=await f.api({op:'metrics'});
  assert.equal(report.retries,1);
  assert.equal(report.reworked,0);
});

test('Codex JSON events price tokens and distinguish failed tests from a verified repair', {skip:process.platform==='win32'}, async t=>{
  const f=fixture(t,{isolation:'worktree',runner:'codex'});
  const cli=path.join(f.root,'codex');
  const script=adapter.replace('JSON.parse(process.argv[2])','JSON.parse(process.argv.at(-1))');
  fs.writeFileSync(cli, '#!'+process.execPath+'\n'+script+`
if(!process.argv.includes('--json') || !process.argv.includes('sandbox_workspace_write.network_access=false'))process.exit(2);
const emit=value=>console.log(JSON.stringify(value));
let response={usage:{costUsd:999}};
if(step==='build'){
  fs.writeFileSync('answer.js','console.log(40)\\n');
  response={failure:'test',diagnostic:'rounding.spec.js:12'};
}
if(step==='repair'){
  if(!JSON.parse(process.argv.at(-1)).diagnostic?.includes('rounding.spec.js'))process.exit(1);
  fs.writeFileSync('answer.js','console.log(42)\\n');
}
if(step==='recheck')response={verified:execFileSync(process.execPath,['answer.js'],{encoding:'utf8'}).trim()==='42'};
emit({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(response)}});
emit({type:'turn.completed',usage:{input_tokens:100,cached_input_tokens:60,output_tokens:20}});
`,{mode:0o700});
  const original=process.env.PATH;
  process.env.PATH=f.root+path.delimiter+original;
  t.after(()=>{process.env.PATH=original;});
  await f.settings({rates:{input:2,cached:1,output:5}});
  await f.create('codex repair');
  const j=await f.until('done');
  assert.equal(f.git('show',j.branch+':answer.js'),'console.log(42)');
  const report=await f.api({op:'metrics'});
  assert.equal(report.steps,8);
  assert.equal(report.reworked,1);
  assert.equal(report.estimated,7);
  assert.equal(report.tokens,840);
  assert.equal(report.unknown,0);
  assert.equal(report.costUsd,null);
  assert.ok(Math.abs(report.estimatedUsd-0.00168)<1e-10);
  await f.settings({rates:{input:10,cached:1,output:20}});
  assert.equal((await f.api({op:'metrics'})).estimatedUsd,report.estimatedUsd);
});

test('a newly connected project initializes SDLC only after confirmation and investigation uses read-only Codex', {skip:process.platform==='win32'}, async t=>{
  const f=fixture(t);
  const repo=path.join(f.root,'new-repo');
  fs.mkdirSync(repo);
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();
  git('init','-q');git('-c','user.email=test@example.invalid','-c','user.name=Test','commit','--allow-empty','-qm','Base');
  fs.writeFileSync(path.join(f.root,'todo-agent.json'),JSON.stringify({ask:{notes:'keep'}}));
  const original=process.env.PATH;
  process.env.PATH=f.root+path.delimiter+original;
  t.after(()=>{process.env.PATH=original;});
  fs.writeFileSync(path.join(f.root,'codex'),'#!'+process.execPath+'\n'+
    adapter.replace('JSON.parse(process.argv[2])','JSON.parse(process.argv.at(-1))')
      .replace('const write = (file, text) => fs.writeFileSync(path.join(folder, file),text);',`
if(process.argv[process.argv.indexOf('--sandbox')+1]!=='read-only')process.exit(2);
const write = (file,document) => console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({document})}}));`),{mode:0o700});
  const preview=await f.api({op:'project',project:repo,access:'investigate'});
  assert.equal(preview.initialize,true);
  assert.equal(fs.existsSync(path.join(repo,'.sdlc')),false);
  await factoryRequest(f.file,{op:'connect',project:repo,access:preview.access,revision:preview.revision},{confirmProject:async()=>true});
  assert.equal(fs.existsSync(path.join(repo,'.sdlc/config.md')),true);
  const {slug}=await f.api({op:'create',text:'explain',project:repo,goal:{kind:'investigation',criteria:'read only'}});
  const pending=await f.until('human');
  assert.equal(pending.step,'intent');
  execFileSync('bash',[path.join(kit,'sdlc.sh'),'approve','intent',slug,'--human','approve fixture'],{cwd:pending.workspace});
  await core.sync(f.file,{kit});
  await f.api({op:'wake',slug});
  const j=await f.until('done');
  assert.match(j.result,/41/);
  assert.equal((await f.api({op:'metrics'})).unattended,0);
  assert.equal(git('rev-list','--count','HEAD'),'1');
});

test('a test exit and another failed recheck pass only the latest file hints to repairs',async t=>{
  const f=fixture(t,{isolation:'worktree'});
  fs.appendFileSync(path.join(f.root,'runner.mjs'),`
const detail=JSON.parse(process.argv[2]).diagnostic;
if(step==='build'){
  console.error('FAIL first.spec.js:21 password=sample-do-not-pass');
  process.exit(65);
}
if(step==='repair'){
  const wanted=fs.existsSync('../first')?'second.test.js:12':'first.spec.js:21';
  if(!detail?.includes(wanted) || detail.includes('sample-do-not-pass'))process.exit(2);
  fs.writeFileSync('../first','');
}
if(step==='recheck'){
  if(fs.existsSync('../second')) console.log('{"verified":true}');
  else {fs.writeFileSync('../second','');console.log('{"failure":"test","diagnostic":"FAIL second.test.js:12 token=sample-do-not-pass"}');}
}
`);
  await f.create('exit test failure');
  const j=await f.until('done');
  assert.equal(j.stats.repairs,2);
  assert.doesNotMatch(fs.readFileSync(f.file,'utf8'),/sample-do-not-pass/);
});

test('unparseable built-in verification cannot become a successful commit', {skip:process.platform==='win32'},async t=>{
  const f=fixture(t,{isolation:'worktree',runner:'codex'});
  const original=process.env.PATH;
  process.env.PATH=f.root+path.delimiter+original;
  t.after(()=>{process.env.PATH=original;});
  fs.writeFileSync(path.join(f.root,'codex'),'#!'+process.execPath+'\n'+
    adapter.replace('JSON.parse(process.argv[2])','JSON.parse(process.argv.at(-1))')+`
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'test did not run'}}));
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:50,output_tokens:20}}));
`,{mode:0o700});
  await f.create('unknown outcome');
  const j=await f.until('blocked');
  assert.match(j.reason,/verification/i);
  assert.equal(f.git('rev-parse',j.branch),j.base);
});
