// The Rust desktop server uses the same prototype actions as the Node web server.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPrototypeItem, load } from './core.mjs';
import { launchPrototype, prototypeCanResume, prototypeLaunchError } from './prototype-worker.mjs';

export async function prototypeRequest(file, request, options = {}) {
  const { prototypeAction } = await import('./prototype-service.mjs');
  const result = await prototypeAction(file, request, { commandPath: options.searchPath });
  if (request.op === 'implement') result.launch = await launchPrototype(file, result.itemId, { ...options, refresh: true });
  if (request.op === 'generate') return result;
  const items = new Map(load(file).items.filter(isPrototypeItem).map(item => [item.sdlc.slug, item]));
  const withLaunchState = draft => {
    const item = items.get('prototype-' + draft.id);
    const launchError = prototypeLaunchError(file, draft.id);
    return {
      ...draft,
      ...(item && { itemId: item.id }),
      ...(launchError && { launchError }),
      canResume: draft.reviewed && prototypeCanResume(file, item),
    };
  };
  if (result.draft) result.draft = withLaunchState(result.draft);
  if (result.drafts) result.drafts = result.drafts.map(withLaunchState);
  if (request.op === 'implement') result.itemId = result.draft.itemId;
  return result;
}

async function main() {
  const [action, flag, file, kit] = process.argv.slice(2);
  if (flag !== '--file' || !file || !kit) throw Object.assign(new Error('invalid prototype bridge arguments'), { status: 400 });
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 64 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk);
  }
  let request;
  try { request = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* reported below */ }
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw Object.assign(new Error('invalid JSON object'), { status: 400 });
  }
  if (action === 'request') return prototypeRequest(file, request, { kit });
  if (action === 'launch') return { launch: await launchPrototype(file, request.id, { kit, resume: true, projectReply: request.projectReply }) };
  throw Object.assign(new Error('invalid prototype bridge action'), { status: 400 });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const respond = value => process.stdout.write(JSON.stringify(value));
  main().then(respond, error => respond({ status: error.status || 400, error: error.message }));
}
