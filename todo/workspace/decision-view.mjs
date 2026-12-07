// Pure view-model helpers for the Decisions inbox.
// Translates raw todo/factory metadata into plain-language headlines, clear primary actions,
// message-draft previews, and non-fabricated recommendations.
import { glanceOf } from '../status.mjs';

const ESC_MD_HEADING = /^##\s+(.+?)\s*$/;

/** Parse level-2 markdown sections (`## Heading`) into a list and lowercase lookup map. */
export function parseMarkdownSections(markdown) {
  const sections = new Map();
  const ordered = [];
  let currentName = '';
  let buf = [];
  let closingFence = null;
  const flush = () => {
    if (!currentName) return;
    const text = buf.join('\n').trim();
    const entry = { name: currentName, text };
    ordered.push(entry);
    if (!sections.has(currentName.toLowerCase())) sections.set(currentName.toLowerCase(), entry);
  };
  for (const line of String(markdown ?? '').split(/\r?\n/)) {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (closingFence || fence) {
      if (currentName) buf.push(line);
      if (!closingFence) closingFence = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      else if (closingFence.test(line)) closingFence = null;
      continue;
    }
    const m = line.match(ESC_MD_HEADING);
    if (m) {
      flush();
      currentName = m[1].trim();
      buf = [];
    } else if (currentName) {
      buf.push(line);
    }
  }
  flush();
  return { sections, ordered };
}

/** Remove duplicated ticket keys and internal machine tags from an item title while preserving tag meaning. */
export function cleanDecisionTitle(rawTitle, ticketLabel = '', lang = 'ko') {
  const raw = String(rawTitle || '').trim();
  const en = lang === 'en';
  let text = raw;
  let originTag = '';
  let decisionCode = '';

  const tagPatterns = [
    [/^\[공장 수정\]\s*/i, en ? 'Automation fix' : '자동화 오류 수정'],
    [/^\[심사 승인\]\s*/i, en ? 'Staging approval' : '심사 배포 승인'],
    [/^\[공장 알림\]\s*/i, en ? 'Automation notice' : '자동화 안내'],
    [/^\[결정\s+(D\d+)\]\s*/i, 'DECISION'],
  ];
  for (const [rx, label] of tagPatterns) {
    const m = text.match(rx);
    if (m) {
      text = text.slice(m[0].length).trim();
      if (label === 'DECISION') {
        decisionCode = m[1];
        originTag = en ? `Decision ${m[1]}` : `결정 ${m[1]}`;
      } else {
        originTag = label;
      }
      break;
    }
  }
  if (ticketLabel) {
    const escaped = ticketLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`^(?:\\[${escaped}\\]|${escaped})\\s*[·—–:-]?\\s*`), '').trim();
  }
  return { text: text || raw, originTag, decisionCode };
}

/** Strip internal wait prefixes (`공장 대기 — env-human:`) and repetitive tail boilerplate into structured fields. */
export function parseWaitingText(rawWaiting, lang = 'ko') {
  const raw = String(rawWaiting || '').trim();
  const en = lang === 'en';
  if (!raw) {
    return { core: '', hint: '', modeTag: '', envWait: false, parallel: false, factoryFix: false, jiraTurn: false, decisionCode: '' };
  }

  let s = raw;
  let envWait = false;
  let parallel = false;
  let factoryFix = false;
  let jiraTurn = false;
  let decisionCode = '';
  const hints = [];

  if (/^공장 수정 필요\s*[—–:-]/.test(s)) {
    factoryFix = true;
    s = s.replace(/^공장 수정 필요\s*[—–:-]\s*/, '');
  } else {
    s = s.replace(/^(?:공장 대기|Factory waiting|Waiting)\s*[—–:-]\s*/i, '');
  }

  // Strip internal queue state tokens (`env-human:`, `human-risk:`, etc.)
  const waitCode = s.match(/^(env-human|human-risk|stg-approval|reporter|env-down)\s*:\s*/i);
  if (waitCode) {
    if (waitCode[1].toLowerCase() === 'env-human') envWait = true;
    s = s.slice(waitCode[0].length).trim();
  }

  // Strip decision fix-now metadata (`결정 D149 fix-now(2026-12-04).`)
  const decMatch = s.match(/^결정\s+(D\d+)\s+(?:fix-now|accept|ignore)(?:\([^)]*\))?\.?\s*/i);
  if (decMatch) {
    decisionCode = decMatch[1];
    factoryFix = true;
    s = s.slice(decMatch[0].length).trim();
  }

  // Strip action-category prefixes
  if (/^병행\s*할\s*일\s*:\s*/.test(s)) {
    parallel = true;
    s = s.replace(/^병행\s*할\s*일\s*:\s*/, '');
    hints.push(en ? 'Automation keeps working in the background while you handle this.' : '자동화 작업은 그동안 멈추지 않고 계속 진행돼요.');
  } else if (/^Jira\s*내\s*차례\s*:\s*/i.test(s)) {
    jiraTurn = true;
    s = s.replace(/^Jira\s*내\s*차례\s*:\s*/i, '');
  } else if (/^(?:환경\s*조치|할\s*일|Action|Task)\s*:\s*/i.test(s)) {
    if (/^환경\s*조치\s*:/.test(s)) envWait = true;
    s = s.replace(/^(?:환경\s*조치|할\s*일|Action|Task)\s*:\s*/i, '');
  }

  // Peel repetitive instruction tails into calm helper hints
  const tailRules = [
    [
      /\s*·\s*조치하면 다음 점검에서 확인해요\.\s*[‘'"]?조치했어요[’'"]?를 보내면 그때까지 내 차례에서 내려가요\.?/g,
      en ? 'After completing it, the next check verifies automatically. Send "조치했어요" to clear it now.' : '조치하시면 다음 점검에서 자동으로 확인해요. 지금 내 차례에서 내리려면 아래 완료 버튼을 누르세요.',
    ],
    [
      /\s*·\s*\[명령 실행\]으로 터미널을 열어 OTP를 입력해요/g,
      en ? 'Open Terminal below and enter your OTP.' : '아래 버튼으로 터미널을 열어 OTP를 입력해 주세요.',
    ],
    [
      /\s*·\s*아래 '터미널에서 실행할 명령'을 실행해 OTP를 입력해요/g,
      en ? 'Run the terminal command below and enter your OTP.' : '아래 터미널 실행 버튼으로 열어 OTP를 입력해 주세요.',
    ],
    [
      /\s*—\s*공장은 그동안 작업을 이어 갑니다\.\s*하신 뒤 결과나 ['‘"]?했어요['’"]?로 답해 주세요\.?/g,
      en ? 'Automation continues while you handle this.' : '자동화 작업은 그동안 계속 진행돼요.',
    ],
    [
      /\s*·\s*하신 뒤 했다고 답해 주세요\.?/g,
      '',
    ],
    [
      /\s*·\s*Jira에 답한 뒤 \[Jira에 답했어요\]를 누르면 공장이 그 답을 읽고 이어가요\.?/g,
      en ? 'After replying in Jira, click the confirmation button below.' : 'Jira에 댓글을 남기신 뒤 아래 완료 버튼을 눌러 주세요.',
    ],
    [
      /\s*·\s*앱에서 권장 답을 누르거나 답글을 남기면 공장이 Jira에 반영하고 이어가요\.?/g,
      en ? 'Use the recommended button or reply below — your agent will update Jira and continue.' : 'Jira에 직접 가지 않고 아래 권장 버튼을 누르거나 답글을 보내면 자동으로 반영돼요.',
    ],
    [
      /\s*·\s*앱에서 권장 답을 누르거나 답글을 남기면 공장이 Jira에 대신 답해요\.?/g,
      en ? 'Use the recommended button or reply below — your agent will reply on Jira for you.' : 'Jira에 직접 가지 않고 아래 권장 버튼을 누르거나 답글을 보내면 대신 답변해요.',
    ],
  ];
  for (const [rx, replacementHint] of tailRules) {
    if (rx.test(s)) {
      s = s.replace(rx, '').trim();
      if (replacementHint && !hints.includes(replacementHint)) hints.push(replacementHint);
    }
  }

  // Tuck trailing machine trace notes (`· [2026-12-07T10:48:22+09:00 ...] ...`) into rawWaiting (Developer details)
  s = s.replace(/\s*·\s*\[20\d\d-\d\d-\d\dT[^\]]+\][\s\S]*$/, '').trim();

  // Also clean redundant "바꾼 뒤 [했어요]를 누르면 ..." only if it's purely trailing boilerplate
  s = s.replace(/\s*[·—–-]+\s*$/, '').trim();

  // Strip raw inline CLI instructions like `state_update.py lesson-fixed ...로 알리거나 직접 닫아 주세요.`
  s = s.replace(/고친 커밋을\s*`[^`]+`로 알리거나 직접 닫아 주세요\.\s*/g, '').trim();

  let modeTag = '';
  if (factoryFix) modeTag = en ? 'Automation fix' : '자동화 오류 수정';
  else if (parallel) modeTag = en ? 'Parallel task' : '병행 확인 (자동 진행 중)';
  else if (envWait) modeTag = en ? 'Environment step' : '환경 조치';
  else if (jiraTurn) modeTag = en ? 'Jira reply' : 'Jira 확인';

  return {
    core: s,
    hint: hints.join(' '),
    modeTag,
    envWait,
    parallel,
    factoryFix,
    jiraTurn,
    decisionCode,
  };
}

/** Extract a structured outbound message draft from a brief document (`## 보낼 본문` / `## Message to send`). */
export function extractMessageDraft(markdown, rawTitle = '', lang = 'ko') {
  if (!markdown) return null;
  const { sections } = parseMarkdownSections(markdown);
  const bodyEntry = sections.get('보낼 본문') || sections.get('message to send') || sections.get('draft message');
  if (!bodyEntry?.text) return null;

  const recipientEntry = sections.get('받는 사람') || sections.get('recipient') || sections.get('보낼 곳');
  let recipient = recipientEntry?.text?.replace(/^[-*]\s*/, '').split(/\r?\n/)[0]?.trim() || '';

  const linksEntry = sections.get('포함되는 링크') || sections.get('링크') || sections.get('links');
  const links = [];
  if (linksEntry?.text) {
    for (const line of linksEntry.text.split(/\r?\n/)) {
      const m = line.match(/^\s*[-*]?\s*(.+?)\s*(?:→|:)\s*(https?:\/\/\S+)/) || line.match(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/);
      if (m) links.push({ label: m[1].trim(), url: m[2].trim() });
    }
  }

  // Find incoming message section (`## <name>님의 메시지` or `## Incoming message`)
  let incoming = null;
  for (const [key, entry] of sections.entries()) {
    if ((key.endsWith('님의 메시지') || key === 'incoming message' || key === 'original message') && entry.text) {
      incoming = { heading: entry.name, text: entry.text };
      break;
    }
  }

  // Infer recipient from glance/summary/title if not explicitly sectioned
  const glance = glanceOf(markdown);
  const whatChanges = glance?.fields?.['what changes'] || '';
  if (!recipient) {
    const dmMatch = whatChanges.match(/Teams\s+(.+?)\s*(?:님과|에게|방에)/) || rawTitle.match(/\(([^)]+)\)\s*$/);
    if (dmMatch) recipient = dmMatch[1].trim();
  }

  const isDm = /1:1|직접\s*메시지|\bDM\b/i.test(`${recipient} ${whatChanges} ${rawTitle}`);
  const channel = isDm
    ? (lang === 'en' ? 'Teams 1:1 DM' : 'Teams 1:1 메시지')
    : (lang === 'en' ? 'Teams chat' : 'Teams 대화방');

  return {
    recipient,
    channel,
    isDm,
    incoming,
    body: bodyEntry.text,
    links,
  };
}

/** Detect legacy manual "send a message on Teams/Slack" tasks that lack an agent draft. */
export function detectManualMessageTask(text, lang = 'ko') {
  const s = String(text || '').trim();
  if (!s) return null;
  const en = lang === 'en';
  const teamsDm = s.match(/Teams\s*(?:1:1)?(?:으로|로|에서)?\s+([가-힣A-Za-z0-9_ ]{2,20}?)\s*(?:님께|님에게)\s*(.+?)(?:보내기|전달|요청)/i);
  if (teamsDm) {
    return {
      channel: 'Teams 1:1',
      recipient: teamsDm[1].trim(),
      topic: teamsDm[2].replace(/\s*\(Jira.*$/i, '').trim(),
    };
  }
  const slackOrMsg = s.match(/(Slack|슬랙|Teams|팀즈|메신저|카톡)(?:으로|로|에서)?\s+([가-힣A-Za-z0-9_ ]{2,20}?)\s*(?:님께|님에게).*(?:보내|전달|알려)/i);
  if (slackOrMsg) {
    const rawChan = slackOrMsg[1].toLowerCase();
    const channel = (rawChan === 'slack' || rawChan === '슬랙')
      ? 'Slack'
      : (rawChan === 'teams' || rawChan === '팀즈')
        ? 'Teams'
        : (rawChan === '카톡' ? (en ? 'KakaoTalk' : '카카오톡') : (en ? 'messenger' : '메신저'));
    return {
      channel,
      recipient: slackOrMsg[2].trim(),
      topic: '',
    };
  }
  return null;
}

/** Clean a raw `At a glance` value by removing redundant Korean/English prefixes like `지금(AS-IS): `. */
function stripFieldPrefix(value) {
  return String(value || '')
    .replace(/^(?:지금\(AS-IS\)|하려는 것\(TO-BE\)|AI 권장|요청)\s*:\s*/i, '')
    .trim();
}

/** Extract concise plain-language context facts (never using `item.suggest`). */
export function extractContextFacts(item, art, lang = 'ko') {
  const en = lang === 'en';
  const facts = [];
  const glance = art?.markdown ? glanceOf(art.markdown) : null;
  const fields = glance?.fields || {};
  const seen = new Set();

  const pushFact = (label, raw) => {
    const text = stripFieldPrefix(raw);
    if (!text || text.length < 3) return;
    const norm = text.replace(/\s+/g, ' ').toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    facts.push({ label, text });
  };

  if (fields.background) pushFact(en ? 'Current state' : '지금 상황', fields.background);
  if (fields['what changes']) pushFact(en ? 'What changes' : '바뀌는 것', fields['what changes']);
  if (fields.why && fields.why !== fields['what changes']) pushFact(en ? 'Why now' : '필요한 이유', fields.why);
  if (fields.uncertain) pushFact(en ? 'Least certain' : '불확실한 점', fields.uncertain);

  // Fallback when no brief is attached: extract readable summary from item.notes (stripping hashes/paths)
  if (!facts.length && Array.isArray(item?.notes) && item.notes.length) {
    const cleaned = item.notes
      .map(n => String(n || '').replace(/서명\s+[0-9a-f]{16,}\s*·?\s*/gi, '').replace(/\s*·\s*근거:\s*\S+.*$/, '').trim())
      .filter(Boolean);
    if (cleaned.length) {
      pushFact(en ? 'Recorded context' : '기록된 배경', cleaned[cleaned.length - 1]);
    }
  }
  return facts.slice(0, 3);
}

/** Build the complete Decision Detail presentation model for one inbox item. */
export function buildDecisionModel({ item, art = null, goal = null, gate = '', ticketLabel = '', lang = 'ko', embeddedCmd = '', canOpenTerminal = false, escapedWarn = false }) {
  const en = lang === 'en';
  const titleInfo = cleanDecisionTitle(item?.title || '', ticketLabel, lang);
  const waitInfo = parseWaitingText(item?.waiting || '', lang);
  const glance = art?.markdown ? glanceOf(art.markdown) : null;
  const fields = glance?.fields || {};
  const rawBriefCall = item?.brief ? String(fields['your call'] || '').trim() : '';
  const hasRealBriefCall = Boolean(rawBriefCall && !/^(?:none|없음|-|<[^>]+>)$/i.test(rawBriefCall));
  const briefCall = hasRealBriefCall ? parseWaitingText(rawBriefCall, lang) : null;

  const hasExec = Boolean(item?.exec);
  const hasRun = Boolean(item?.run);
  const hasCommand = hasExec || hasRun;
  const execArgv = Array.isArray(item?.exec?.argv) ? item.exec.argv : [];
  const isTerminalExec = hasExec && execArgv[0] === 'open' && execArgv.includes('Terminal');
  const preferRun = hasRun && (canOpenTerminal || !hasExec) && !escapedWarn;
  const isTerminalCommand = preferRun || isTerminalExec;
  const messageDraft = extractMessageDraft(art?.markdown || '', item?.title || '', lang);
  const choices = Array.isArray(item?.choices) ? item.choices : [];
  const explicitPickIdx = Number.isInteger(item?.pick) && item.pick >= 1 && item.pick <= choices.length ? item.pick - 1 : -1;
  const isManualChecklist = choices.length === 2 && choices[0] === '했어요' && choices[1] === '아직이에요';

  // Determine decision kind
  const looksLikeMessageApproval = Boolean(item?.brief)
    && /(?:Teams|메시지).*(?:보낼까요|발송\s*(?:승인|할까요))/i.test(`${item?.title || ''} ${item?.waiting || ''}`);
  let kind = 'reply';
  if (goal?.stage === 'prototype_gate') kind = 'prototype';
  else if (gate) kind = 'gate';
  else if (messageDraft || looksLikeMessageApproval) kind = 'message';
  else if (hasCommand) kind = 'command';
  else if (waitInfo.factoryFix) kind = 'delegate';
  else if (item?.status === 'blocked') kind = 'blocked';
  else if (isManualChecklist || waitInfo.parallel || waitInfo.envWait) kind = 'action';
  else if (choices.length) kind = 'choice';

  const kindLabels = {
    prototype: en ? `Prototype v${goal?.revision || 1}` : `프로토타입 v${goal?.revision || 1} 승인`,
    gate: en ? `Approve ${gate === 'plan' ? 'plan' : 'intent'}` : `${gate === 'plan' ? '계획' : '의도'} 문서 승인`,
    message: en ? 'Send message' : '메시지 발송 승인',
    command: isTerminalCommand ? (en ? 'Run in Terminal' : '터미널 실행') : (en ? 'Run command' : '명령 실행'),
    delegate: en ? 'Automation fix' : '자동화 오류 수정',
    blocked: en ? 'Check blocker' : '막힘 확인',
    action: waitInfo.parallel ? (en ? 'Parallel task' : '별도 확인') : (en ? 'Action needed' : '직접 조치'),
    choice: en ? 'Choose option' : '선택 필요',
    reply: en ? 'Needs reply' : '답변 대기',
  };

  // Headline = what this item is about (always grounded in title so users know the subject immediately)
  const headline = titleInfo.text || (en ? 'Decision needed' : '확인이 필요해요');

  // Ask line = what the user needs to do right now (clean, jargon-free)
  let askText = '';
  let askHint = waitInfo.hint || briefCall?.hint || '';
  if (kind === 'prototype') {
    askText = en
      ? `Approve prototype v${goal.revision} to start automated build, verification, and release?`
      : `프로토타입 v${goal.revision}을 승인하고 구현·검증·출시를 자동으로 시작할까요?`;
  } else if (kind === 'gate') {
    const docName = gate === 'plan' ? (en ? 'Plan (PLAN.md)' : '계획 문서 (PLAN.md)') : (en ? 'Intent (intent.md)' : '의도 문서 (intent.md)');
    askText = en ? `Review and approve ${docName}?` : `${docName} 내용을 확인하고 승인할까요?`;
  } else if (kind === 'message') {
    const cleanRecipient = String(messageDraft?.recipient || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (messageDraft) {
      askText = cleanRecipient
        ? (en
          ? `Review the draft below and decide whether the agent should send it to ${cleanRecipient}.`
          : (/방|대화/.test(cleanRecipient)
            ? `아래 초안을 확인하고 ${cleanRecipient}에 대신 보낼지 정해 주세요.`
            : /님$/.test(cleanRecipient)
              ? `아래 초안을 확인하고 ${cleanRecipient}께 대신 보낼지 정해 주세요.`
              : `아래 초안을 확인하고 ${cleanRecipient} 님께 대신 보낼지 정해 주세요.`))
        : (en ? 'Review the draft message below and decide whether to send it.' : '아래 메시지 초안을 확인하고 대신 보낼지 정해 주세요.');
    } else {
      askText = waitInfo.core || briefCall?.core || (en ? 'Decide whether to send the prepared message.' : '준비된 메시지를 대신 보낼지 정해 주세요.');
    }
    askHint = en ? 'Nothing is sent until you approve.' : '승인하기 전까지는 아무 메시지도 보내지 않아요.';
  } else if (kind === 'command') {
    const why = String(item?.exec?.why || '').trim();
    const fallbackAsk = isTerminalCommand
      ? (en ? 'Run the terminal command below to unblock this task.' : '아래 터미널 명령을 실행해 작업을 이어가 주세요.')
      : (en ? 'Run the command below to unblock this task.' : '아래 명령을 실행해 작업을 이어가 주세요.');
    askText = waitInfo.core || briefCall?.core || why || fallbackAsk;
    if (!askHint) {
      if (item?.suggest) {
        askHint = isTerminalCommand
          ? (en ? `After running it in Terminal, send "${item.suggest}" below to confirm.` : `터미널에서 마치신 뒤 아래 '${item.suggest}' 버튼으로 알려 주세요.`)
          : (en ? `After running the command, send "${item.suggest}" below to confirm.` : `명령을 마치신 뒤 아래 '${item.suggest}' 버튼으로 알려 주세요.`);
      } else {
        askHint = isTerminalCommand
          ? (en ? 'Terminal opens with the command ready so you can review before running.' : '터미널이 열리면 내용을 확인하고 진행해 주세요.')
          : (en ? 'A confirmation dialog opens so you can review the exact command before running.' : '실행 전 확인 창에서 명령과 작업 폴더를 검토한 뒤 진행할 수 있어요.');
      }
    }
  } else if (kind === 'delegate') {
    askText = briefCall?.core || waitInfo.core || (en ? 'Hand this repeated automation error to the fix agent or hold it?' : '반복된 자동화 오류를 수정 에이전트에게 맡길까요, 보류할까요?');
  } else if (kind === 'blocked') {
    askText = item?.error || waitInfo.core || briefCall?.core || item?.sdlc?.action || '';
  } else {
    askText = waitInfo.core || briefCall?.core || item?.error || item?.sdlc?.action || '';
  }

  // Keep full callout text for Task Detail before deduplicating identical headline/ask in Decisions
  const calloutText = askText || headline;
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (askText && norm(askText) === norm(headline)) askText = '';

  const manualMessage = kind !== 'message' ? detectManualMessageTask(calloutText || item?.waiting || '', lang) : null;

  // Context facts (exclude any fact identical to headline or askText)
  const contextFacts = extractContextFacts(item, art, lang).filter(f => {
    const nf = norm(f.text);
    return nf !== norm(headline) && nf !== norm(askText);
  });

  // Honest recommendation — ONLY when real recommendation evidence exists (no fabricated % or boilerplate)
  const parseAiPick = () => {
    const cleaned = stripFieldPrefix(fields['ai pick']);
    if (!cleaned) return null;
    const [label, ...rest] = cleaned.split(/\s+—\s+/);
    return {
      label: label.trim(),
      rationale: rest.join(' — ').trim(),
      uncertain: stripFieldPrefix(fields.uncertain),
    };
  };
  let recommendation = null;
  if (kind === 'prototype') {
    recommendation = {
      label: en ? `Approve prototype v${goal.revision}` : `프로토타입 v${goal.revision} 승인`,
      rationale: en ? 'Strategy, research, and prototype checks are complete.' : '전략·조사와 프로토타입 1차 점검을 마쳤어요.',
      uncertain: '',
    };
  } else if ((kind === 'choice' || kind === 'delegate') && explicitPickIdx >= 0) {
    const aiPick = parseAiPick();
    recommendation = {
      label: choices[explicitPickIdx],
      rationale: aiPick?.rationale || stripFieldPrefix(fields['what changes']) || '',
      uncertain: stripFieldPrefix(fields.uncertain),
    };
  } else if ((kind === 'choice' || kind === 'delegate') || (!hasCommand && !messageDraft && !isManualChecklist)) {
    recommendation = parseAiPick();
  }

  // Choice display labels (keep original option value in data-opt so factory reply parser matches verbatim!)
  const choiceButtons = choices.map((opt, idx) => {
    let display = opt;
    if (kind === 'message' && opt === '승인') display = en ? 'Approve & send via agent' : '이대로 에이전트가 보내기';
    const isPrimary = explicitPickIdx === idx;
    return { value: opt, label: display, isPrimary };
  });

  // Suggest button label — always explicit about what text will be sent
  const suggestText = String(item?.suggest || '').trim();
  const suggestButtonLabel = suggestText
    ? (en ? `Send "${suggestText}"` : `'${suggestText}' 보내기`)
    : '';

  return {
    kind,
    kindLabel: kindLabels[kind] || kindLabels.reply,
    modeTag: waitInfo.modeTag || titleInfo.originTag,
    decisionCode: waitInfo.decisionCode || titleInfo.decisionCode,
    listTitle: titleInfo.text,
    headline,
    askText,
    calloutText,
    askHint,
    contextFacts,
    messageDraft,
    manualMessage,
    hasCommand,
    embeddedCmd: hasCommand ? '' : embeddedCmd,
    recommendation,
    choiceButtons,
    suggestText,
    suggestButtonLabel,
    rawWaiting: String(item?.waiting || '').trim(),
  };
}

/** Sort feed run records newest-first (handles chronological oldest-first feeds safely). */
export function sortRunsNewestFirst(runs) {
  if (!Array.isArray(runs) || !runs.length) return [];
  return runs
    .map((run, idx) => ({ run, idx, ts: Date.parse(run?.startedAt || run?.endedAt || '') }))
    .sort((a, b) => {
      const aOk = Number.isFinite(a.ts);
      const bOk = Number.isFinite(b.ts);
      if (aOk && bOk && a.ts !== b.ts) return b.ts - a.ts;
      if (aOk !== bOk) return aOk ? -1 : 1;
      return b.idx - a.idx;
    })
    .map(entry => entry.run);
}

/** Detect version drift between the running server/app binary and the kit on disk (B-17). */
export function kitStaleInfo(kit) {
  const running = typeof kit?.running === 'string' ? kit.running.trim() : '';
  const disk = typeof kit?.disk === 'string' ? kit.disk.trim() : '';
  const server = typeof kit?.server === 'string' ? kit.server.trim() : '';
  return { stale: Boolean(running && disk && running !== disk), running, disk, server };
}

/** Extract high-severity (`level === 'bad'`) operational alerts from a feed payload. */
export function criticalAlerts(feed) {
  if (!Array.isArray(feed?.alerts)) return [];
  return feed.alerts
    .filter(a => a && a.level === 'bad' && String(a.text ?? '').trim())
    .map(a => ({ ...a, text: String(a.text).replace(/\r\n?/g, '\n').trim() }));
}

/** Locate a pinned board card that controls the live judge toggle (e.g. choices `켜기 | 끄기` or `on | off`). */
export function findLiveJudgeItem(items) {
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    if (!item || item.done || !item.pin) continue;
    const title = String(item.title || '');
    if (!/(?:judge|판정\s*에이전트)/i.test(title)) continue;
    const choices = Array.isArray(item.choices) ? item.choices : [];
    const onLabel = choices.find(c => /^(?:켜기|on)$/i.test(String(c).trim()));
    const offLabel = choices.find(c => /^(?:끄기|off)$/i.test(String(c).trim()));
    if (!onLabel || !offLabel) continue;
    let enabled = null;
    let pending = false;
    const events = Array.isArray(item.events) ? item.events : [];
    if (Number(item.unread) > 0) {
      const lastReply = [...events].reverse().find(e => e?.who === 'human' && String(e.what || '').startsWith('reply — '));
      const answer = lastReply ? String(lastReply.what).slice('reply — '.length).trim() : '';
      if (answer === onLabel) { enabled = true; pending = true; }
      else if (answer === offLabel) { enabled = false; pending = true; }
    }
    if (enabled === null && Number.isInteger(item.pick) && item.pick >= 1 && item.pick <= choices.length) {
      const picked = choices[item.pick - 1];
      if (picked === onLabel) enabled = true;
      else if (picked === offLabel) enabled = false;
    }
    if (enabled === null) {
      if (/(?:켜짐|\bon\b)/i.test(title)) enabled = true;
      else if (/(?:꺼짐|\boff\b)/i.test(title)) enabled = false;
      else enabled = true;
    }
    return { item, enabled, onLabel, offLabel, pending };
  }
  return null;
}
