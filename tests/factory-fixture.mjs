import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { factoryRequest } from '../todo/factory.mjs';
import * as core from '../todo/core.mjs';

export const kit = fileURLToPath(new URL('../', import.meta.url));
export const adapter = String.raw`
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const {folder, step, goal} = JSON.parse(process.argv[2]);
const write = (file, text) => fs.writeFileSync(path.join(folder, file),text);
const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim();
fs.appendFileSync(path.resolve('../steps'), step + '\n');
if (step === 'intent') {
  write('intent.md', '# Intent\n## Understood as\n- O1: CLI prints 42.\n## Blocking questions\n- none\n## Shipping\n- Ship to: local\n- Allowed: no\n## Clarity\n| Area | State | How settled |\n|---|---|---|\n' +
    ['Outcome','Scope','AS-IS','TO-BE','Success','Constraints'].map(a => '| '+a+' | clear | observed |').join('\n')+'\n');
}
if (step === 'plan') write('PLAN.md', '# Plan\n- Risk flags: migration no · data deletion no · public API no · security ' +
  (goal === 'unknown' ? 'unknown' : goal === 'risk' || (goal === 'replan' && fs.existsSync(path.join(folder,'logs/S1.txt'))) ? 'yes' : 'no') +
  ' · infra no\n- Undo: revert local change\n## Scenarios\n| ID | Persona | Steps | Expected | Must | Covers |\n|---|---|---|---|---|---|\n| S1 | user | CLI | 42 | yes | O1 |\n');
if (step === 'build' && goal !== 'noop') {
  if (goal === 'pause build') {
    fs.writeFileSync('../building','');
    for(let i=0;i<300 && !fs.existsSync('../finish-build');i++) await new Promise(r=>setTimeout(r,100));
    if(!fs.existsSync('../finish-build')) process.exit(2);
  }
  write('logs/before.txt', execFileSync(process.execPath,['answer.js']));
  fs.writeFileSync('answer.js','console.log(42)\n');
}
if (step === 'commit' && goal !== 'noop') {
  git('add','answer.js');
  git('commit','-qm','Correct answer');
  if (goal === 'lost receipt') process.exit(75);
}
if (step === 'review') fs.appendFileSync(path.join(folder,'review.md'), 'VERDICT: PASS\n');
if (step === 'evidence') {
  const sha = git('rev-parse','HEAD');
  const output = execFileSync(process.execPath,['answer.js'],{encoding:'utf8'}).trim();
  write('logs/S1.txt',output);
  write('evidence.md','# Evidence\n- Commit: '+sha+'\n## Results\n| ID | Result | Cause | Observed | Log |\n|---|---|---|---|---|\n| S1 | '+(goal === 'replan' ? 'FAIL | plan' : 'PASS |')+' | '+output+' | logs/S1.txt |\n## Shipping\n- Ship to: local\n- Shipped: '+sha+'\n- Checked with: node answer.js\n- Output: '+output+'\n- Allowed: no\n- Memory: none — fixture only\n');
}
if (step === 'investigation') write('evidence.md','## Investigation\nThe old result was 41.\n- Memory: none — temporary report\n');
`;

export function fixture(t, options = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-local-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const project = path.join(root, 'repo');
  fs.mkdirSync(project);
  const git = (...args) => execFileSync('git',args,{cwd:project,encoding:'utf8'}).trim();
  git('init','-q');
  git('config','user.name','Factory fixture');
  git('config','user.email','fixture@example.invalid');
  fs.writeFileSync(path.join(project,'answer.js'),'console.log(41)\n');
  git('add','answer.js');
  git('commit','-qm','Baseline');
  execFileSync('bash',[path.join(kit,'sdlc.sh'),'init'],{cwd:project});
  fs.writeFileSync(path.join(project,'.sdlc/config.md'),'human_gates:\nrepos: .\n');
  const file = path.join(root, 'todo.md');
  const program = path.join(root,'runner.mjs');
  fs.writeFileSync(program,adapter);
  // The original tests exercise the explicit compatibility mode for existing adapters.
  const config = {factory:{projects:[project],runner:[process.execPath,program],isolation:'in-place', ...options}};
  fs.writeFileSync(path.join(root,'todo-agent.json'), JSON.stringify(config));
  const api = body => factoryRequest(file, body);
  const create = (text = 'change', kind = 'change') => api({op:'create',project,text,goal:{criteria:'Print 42',kind}});
  const show = () => api({op:'show'});
  const until = async (status, index = 0) => {
    for (let n = 0; n < 900; n++) {
      const {jobs} = await show();
      const job = typeof index==='string' ? jobs.find(j=>j.slug===index) : jobs[index];
      if (job && !['queued','running','creating'].includes(job.status)) {
        if (job.status === status) { await wait(120); return job; }
        if (n > 6) assert.fail('Expected ' + status + ', got ' + JSON.stringify(job));
      }
      await wait(100);
    }
    assert.fail('Timed out: ' + JSON.stringify((await show()).jobs));
  };
  const settings = async changes => {
    const {policy} = await show();
    return api({op:'policy',revision:policy.revision,policy:{...policy.base,...changes}});
  };
  return {root, file, project, git, create, show, until, settings, api};
}
