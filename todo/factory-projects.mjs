// Only the owner can expand a project's grant. Board data can never specify an executable.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { agentPath } from './core.mjs';
import { readWorkspaceState, writeWorkspaceState } from './workspace-store.mjs';
import { findProgram } from './ask.mjs';

const exec = promisify(execFile);
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const conflict = message => { throw Object.assign(new Error(message), { status: 409 }); };
const optional = file => { try { return fs.lstatSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
const fileId = name => { const s = fs.statSync(name,{bigint:true}); return s.dev + ':' + s.ino; };
const inside = (dir,file) => { const rel=path.relative(dir,file); return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep)); };
const git = async (cwd,...args) => (await exec('git',args,{cwd,timeout:30000,windowsHide:true})).stdout.trim();
// Git for Windows can expand an 8.3 name or change drive-letter case. Ask Git
// whether cwd is the worktree root instead of comparing two spellings of it.
const isRoot = async cwd => (await git(cwd,'rev-parse','--is-inside-work-tree','--show-prefix'))==='true';
const configPath = root => path.join(root,'.sdlc','config.md');
const grantMode = (config, project) => config.permissions?.[project]?.access ?? 'local';

function ownerConfig(file) {
  const filename = path.resolve(agentPath(file));
  const stat = optional(filename);
  if (stat && !stat.isFile()) conflict('Owner settings must be a regular file');
  const {state,error} = readWorkspaceState(filename);
  if (error) conflict('Cannot read owner settings. The original file was preserved.');
  const config = state ?? {};
  const factory = config.factory ?? {projects:[],runner:'codex'};
  if (!Array.isArray(factory.projects) || !factory.projects.every(p=>typeof p==='string') ||
      (factory.permissions && (Array.isArray(factory.permissions) || typeof factory.permissions !== 'object')))
    conflict('Invalid project list in owner settings');
  return {filename,config,factory,revision:digest(config)};
}

export function connections(file) {
  const {factory,revision} = ownerConfig(file);
  return {connectionRevision:revision, disabled:factory.enabled === false,
    connections:factory.projects.map(project => ({project,access:grantMode(factory,project),
      isolated:isolated(factory,project)}))};
}

// Historical command adapters may opt in to their previous in-place work. GUI grants are always isolated.
export const isolated = (factory,project) => Boolean(factory.permissions?.[project]) || factory.isolation !== 'in-place';
export function projectGrant(factory, project) {
  const permission = factory.permissions?.[project];
  if (permission && (permission.identity !== fileId(project) || !['local','investigate'].includes(permission.access)))
    conflict('Project identity changed. Reconnect the folder in Settings.');
  return {access:grantMode(factory,project),isolated:isolated(factory,project)};
}

function safeStore(project) {
  const store = path.join(project,'.sdlc');
  if (optional(store) && !fs.lstatSync(store).isDirectory()) conflict('Use an in-project SDLC folder');
  const stat = optional(configPath(project));
  if (stat && !stat.isFile()) conflict('The SDLC configuration must be a regular file');
  return stat ? fs.readFileSync(configPath(project),'utf8') : null;
}

async function inspect(file, body) {
  const {project,access} = body;
  if (typeof project !== 'string' || !path.isAbsolute(project) || project.length>4096 ||
      /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(project) || !['local','investigate'].includes(access))
    conflict('Choose an absolute Git project path and a permission');
  const {filename,factory,revision} = ownerConfig(file);
  if (factory.enabled === false) conflict('Local automation is disabled by the owner');
  const physical = fs.realpathSync(project);
  if (physical !== path.resolve(project)) conflict('Use the physical path of the project');
  const board = fs.realpathSync(path.dirname(file));
  if (physical===path.parse(physical).root || physical===fs.realpathSync(os.homedir()) ||
      inside(physical,board) || inside(path.join(board,'todo-factory'),physical) || inside(physical,fs.realpathSync(path.dirname(filename))))
    conflict('Keep project, board and owner settings in separate folders');
  let head;
  try {
    if (!await isRoot(physical)) throw new Error();
    head = await git(physical,'rev-parse','--verify','HEAD^{commit}');
  } catch { conflict('Select the root of a Git project with at least one commit'); }
  const config = safeStore(physical);
  if (await git(physical,'ls-tree',head,'--','.sdlc')) conflict('Use an untracked .sdlc folder for isolated jobs');
  const runner = factory.runner === 'codex' ? 'codex' : 'adapter';
  if (runner==='codex' && !findProgram('codex')) conflict('Install Codex CLI and sign in before connecting');
  if (runner==='adapter' && (!Array.isArray(factory.runner) || !factory.runner.length)) conflict('Invalid owner runner');
  const identity = fileId(physical);
  return {project:physical,access,head,runner,initialize:config===null,
    revision:digest([revision,physical,identity,head,config,access])};
}

// This prompt is outside the webview. Even a valid web session cannot silently expand its own authority.
async function nativeConsent({project,access,runner,initialize}) {
  const message = [project, access==='local' ? 'Allow local edits and commits on isolated branches?' :
    'Allow investigations in isolated worktrees?', runner==='codex' ?
    'Codex may process the task and project files.' : 'Uses the owner-configured adapter.',
    initialize ? 'Initialize .sdlc in the selected project.' : 'Keep the project approval rules.'].join('\n\n');
  const options = {timeout:55000,windowsHide:true};
  try {
    if (process.platform==='darwin') {
      const result = await exec('/usr/bin/osascript',['-e','on run argv','-e',
        'display dialog (item 1 of argv) with title "SDLC Kit" buttons {"Cancel", "Allow"} default button "Cancel" cancel button "Cancel" giving up after 50',
        '-e','end run',message],options);
      return result.stdout.includes('button returned:Allow');
    }
    if (process.platform==='win32') {
      const shell = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
      const result = await exec(shell,['-NoProfile','-NonInteractive','-Command',
        'Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show($env:SDLC_PROMPT,"SDLC Kit","YesNo","Question","No")'],
      {...options,env:{...process.env,SDLC_PROMPT:message}});
      return result.stdout.trim()==='Yes';
    }
    await exec('/usr/bin/zenity',['--question','--no-markup','--default-cancel','--title=SDLC Kit','--text='+message],options);
    return true;
  } catch { return false; }
}

export async function configureProject(file,body,{control,init,confirmProject=nativeConsent}) {
  if (Object.keys(body).some(k=>!['op','project','access','revision'].includes(k))) conflict('Unexpected project setting');
  const removing = body.op==='disconnect';
  if (!removing) {
    const preview = await inspect(file,body);
    if (body.op==='project') return preview;
    if (preview.revision!==body.revision) conflict('Project changed. Check the folder again.');
    if (!await confirmProject(preview)) conflict('Owner confirmation cancelled or unavailable');
  }
  await control(file,async()=>{
    const {filename,config,factory,revision}=ownerConfig(file);
    const {project}=body;
    if (removing) {
      if (body.revision!==revision || !factory.projects.includes(project)) conflict('Project settings changed. Refresh first.');
      factory.projects=factory.projects.filter(p=>p!==project);
      if (factory.permissions) delete factory.permissions[project];
    } else {
      const preview = await inspect(file,body);
      if (preview.revision!==body.revision) conflict('Project changed. Check the folder again.');
      if (preview.initialize) await init(project);
      if (safeStore(project)===null) conflict('SDLC initialization failed');
      if (!factory.projects.includes(project)) factory.projects.push(project);
      factory.permissions ??= {};
      factory.permissions[project]={access:body.access,identity:fileId(project)};
    }
    if (ownerConfig(file).revision!==revision) conflict('Owner settings changed. Refresh first.');
    writeWorkspaceState(filename,{...config,factory});
  });
}

export const checkout = job => job.workspace || job.project;
const branch = (file,slug) => 'sdlc/' + digest(file).slice(0,8) + '/' + slug;
const location = (file,slug) => path.join(fs.realpathSync(path.dirname(file)),'todo-factory','worktrees',slug,'repo');

export async function allocate(file,job) {
  const {project,slug}=job;
  const workspace=location(file,slug);
  if (inside(project,workspace) || inside(workspace,project)) conflict('The board must be outside the project');
  if (optional(workspace)) conflict('This worktree location is already occupied');
  if (!await isRoot(project))
    conflict('Connect the repository root for worktree isolation');
  const base=await git(project,'rev-parse','--verify','HEAD^{commit}');
  if (await git(project,'ls-tree',base,'--','.sdlc')) conflict('A tracked .sdlc folder cannot be used as a job store');
  const config = safeStore(project);
  if (config===null) conflict('Missing SDLC configuration');
  return {base,workspace,branch:branch(file,slug),sourceIdentity:fileId(project)};
}

function gitPointer(root) {
  const pointer = path.join(root,'.git');
  if (!optional(pointer)?.isFile()) conflict('Missing isolated checkout');
  const value=fs.readFileSync(pointer,'utf8').trim();
  if (!value.startsWith('gitdir: ')) conflict('Invalid worktree pointer');
  return fs.realpathSync.native(path.resolve(root,value.slice(8)));
}

export function checkWorkspace(file, job) {
  if (!job.workspace) return;
  const {workspace,slug,project}=job;
  if (workspace!==location(file,slug) || fs.realpathSync(workspace)!==workspace ||
      job.branch!==branch(file,slug) || fileId(project)!==job.sourceIdentity ||
      gitPointer(workspace)!==job.gitDirectory ||
      fs.readFileSync(path.join(job.gitDirectory,'HEAD'),'utf8').trim()!=='ref: refs/heads/'+job.branch)
    conflict('Project or worktree changed. Inspect it before resuming.');
  if (safeStore(project)!==safeStore(workspace)) conflict('Project rules changed. Review this worktree before resuming.');
}

export async function prepareWorkspace(file,job) {
  if (!job.workspace) return;
  const {workspace,project,base}=job;
  const parent=path.dirname(workspace);
  fs.mkdirSync(parent,{recursive:true,mode:0o700});
  if (fs.realpathSync(parent)!==parent) conflict('The worktree parent must not be a link');
  if (!optional(workspace)) await git(project,'worktree','add','-q','-b',job.branch,workspace,base);
  const meta=gitPointer(workspace);
  const common=fs.realpathSync.native(path.resolve(project,await git(project,'rev-parse','--git-common-dir')));
  if (fs.realpathSync(workspace)!==workspace || !inside(path.join(common,'worktrees'),meta) ||
      fs.readFileSync(path.join(meta,'HEAD'),'utf8').trim()!=='ref: refs/heads/'+job.branch ||
      await git(workspace,'rev-parse','HEAD')!==base) conflict('Cannot adopt a different checkout');
  job.gitDirectory=meta;
  if (safeStore(workspace)===null) {
    const rules=safeStore(project);
    if (rules===null) conflict('Missing SDLC configuration');
    await git(workspace,'check-ignore','-q','.sdlc/config.md').catch(()=>conflict('The project must ignore .sdlc. Run sdlc.sh init or update its Git excludes.'));
    fs.mkdirSync(path.join(workspace,'.sdlc'),{recursive:true,mode:0o700});
    fs.writeFileSync(configPath(workspace),rules,{flag:'wx',mode:0o600});
  }
  checkWorkspace(file,job);
}
