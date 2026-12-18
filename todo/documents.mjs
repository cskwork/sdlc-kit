// An item's own work document and the pictures its brief names, read where the item's list lives: by the board's
// server (todo/web.mjs) and by todo/peers.mjs on another machine for the board that asks it.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as core from './core.mjs';
import { evidenceLinks, glanceOf } from './status.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const { slugPattern } = core;
export const gateIn = item => item.sdlc?.state === 'NEEDS-HUMAN' && item.sdlc.action.match(/\bapprove\s+(intent|plan)\b/)?.[1] || '';

// Any open sdlc item can show its work document; only an approval gate makes it approvable.
export function documentGate(item) {
  core.projectPath(item.project);
  if (item.done || !item.sdlc || !item.project ||
      !slugPattern.test(item.sdlc.slug)) fail(409, 'item has no work document');
  return gateIn(item);
}
// Bash can keep a junction cwd whose realpath would select a different store.
export async function projectStore(item, kit, statusRunner) {
  const cwd = await core.nativePath(core.projectPath(item.project));
  const { stdout } = await statusRunner('bash', [path.join(kit, 'sdlc.sh'), 'status', item.sdlc.slug, '--json'], { cwd });
  const { store } = JSON.parse(stdout);
  if (typeof store !== 'string' || !store) fail(409, 'status did not report a store');
  return core.nativePath(store);
}
export async function artifact(item, gate, kit, statusRunner) {
  const store = await projectStore(item, kit, statusRunner);
  let folder = path.join(store, 'work', item.sdlc.slug);
  if (!fs.existsSync(folder)) folder = path.join(store, 'archive', item.sdlc.slug);
  // Without a gate, show the plan once one exists, otherwise the intent.
  const plan = gate ? gate === 'plan' : item.sdlc.phase !== 'intent' && fs.existsSync(path.join(folder, 'PLAN.md'));
  const file = path.join(folder, plan ? 'PLAN.md' : 'intent.md');
  const bytes = fs.readFileSync(file);
  return { gate, file, markdown: bytes.toString('utf8'), sha: createHash('sha256').update(bytes).digest('hex') };
}
// A brief is any open item's own document; an sdlc approval gate keeps its approvable artifact.
export function briefDocument(item) {
  if (item.done) fail(409, 'item has no work document');
  if (!path.isAbsolute(item.brief)) fail(409, 'brief must be an absolute path');
  let bytes;
  try { bytes = fs.readFileSync(item.brief); }
  catch (error) { fail(error.code === 'ENOENT' ? 404 : 409, `brief not readable: ${item.brief}`); }
  return { gate: '', file: item.brief, markdown: bytes.toString('utf8'), sha: createHash('sha256').update(bytes).digest('hex') };
}
// A picture the item's own brief names on its Evidence line. What the bytes are decides, not the name.
const pictureMax = 10 * 1024 * 1024;
const pictureOf = bytes => bytes.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')) ? 'image/png' : bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg' :
  /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6)) ? 'image/gif' : bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : '';
export function evidence(item, target) {
  let links = [], stat;
  try { if (path.isAbsolute(item.brief)) links = evidenceLinks(glanceOf(fs.readFileSync(item.brief, 'utf8'))?.fields.evidence); } catch { /* no brief */ }
  if (!links.some(link => link.target === target)) fail(404, 'no such picture');
  const picture = path.isAbsolute(target) ? target : path.join(path.dirname(item.brief), target);
  try { stat = fs.statSync(picture); } catch { fail(404, 'no such picture'); }
  const bytes = stat.isFile() && stat.size <= pictureMax ? fs.readFileSync(picture) : Buffer.alloc(0), type = pictureOf(bytes);
  if (!type) fail(409, 'not a picture of at most 10 MB');
  return { type, bytes };
}
// A plain item's brief is only a file read; an sdlc approval gate keeps its approvable artifact.
const itemDocument = (item, kit, statusRunner) => item.brief && !gateIn(item) ? briefDocument(item) : artifact(item, documentGate(item), kit, statusRunner);

// The item's brief or sdlc work document; `find()` reads the item from the list. A plain item's brief is only a file
// read. An sdlc document needs only this item's status: a full sync runs sdlc.sh status per open item (~10 s for 35).
export async function readDocument(file, find, kit, statusRunner) {
  let item = find();
  if (!item.brief || item.sdlc) { await core.sync(file, { kit, only: item.id }); item = find(); }
  return itemDocument(item, kit, statusRunner);
}
