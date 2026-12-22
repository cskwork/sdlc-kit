// Pure view-model helpers for the Decisions inbox.
// Translates raw todo/factory metadata into plain-language headlines, clear primary actions,
// message-draft previews, and non-fabricated recommendations.
import { glanceOf, evidenceLinks } from '../status.mjs';
import { DEFAULT_JUDGE_POLICY, JUDGE_CONFIDENCE_RANGE, JUDGE_POLICY_SWITCHES, MANUAL_RUNNABLE_JOBS, LANES_RANGE } from './defaults.js';

export { LANES_RANGE };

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

/* ───────────── Factory-fix humanization ───────────── */
// Factory-fix cards (`[공장 수정] …` / `[Factory fix] …`) carry raw developer diagnostics in their title and brief.
// These helpers turn them into a plain, scannable sentence; callers keep the original text for tooltips and Developer details.

export const FACTORY_FIX_TAG_RX = /^\[(?:공장 수정|Factory fix)\]\s*/i;

const FACTORY_JARGON = /\b(?:env-human|human-risk|audit-kube|audit-e2e|dev-e2e|check-result|check-intent|check_base|lost-run|lost-lease|reproduce-first|asis-attempts|model_refused|pre-commit-gate)\b/i;
const TECH_TOKEN_RULES = [
  /`[^`]*`/,                                                  // inline code
  /\b[\w./<>-]+\.(?:py|mjs|cjs|js|ts|sh|json|toml|ya?ml)\b/i,  // script / config file names
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/,                        // UPPER_SNAKE error codes
  /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/,                        // snake_case identifiers
  /\b[a-z]+[A-Z][A-Za-z0-9]*\b/,                              // camelCase identifiers
  /\b[a-z][a-z0-9]*(?:-[a-z0-9]+){2,}\b/,                     // long kebab-case (pre-commit-gate)
  /"[A-Za-z][^"]{8,}"/,                                       // quoted English error dumps
  /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,}\b/i,      // hex hashes / run ids
  /\b\w+=\S+/,                                                // key=value
  /[\w.<>-]+\/[\w.<>-]+\//,                                   // multi-segment paths (runs/<tt>/...)
  FACTORY_JARGON,
];
// A Korean sentence that ends with a short lowercase ASCII word was cut mid-phrase (`…놓쳐 check`).
const CUT_TAIL_RX = /[가-힣][^\s]*\s+[a-z][a-z0-9_-]{0,15}$/;

/** True when text holds developer jargon (file names, error codes, identifiers, hashes) or a cut-off tail. */
export function isCrypticFactoryText(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return TECH_TOKEN_RULES.some(rx => rx.test(s)) || CUT_TAIL_RX.test(s);
}

const FACTORY_FIX_RULES = [
  {
    test: /^\s*lost-run\b/i,
    ko: () => '실행 중이던 작업 연결이 끊겨 복구가 필요해요',
    en: () => 'An active worker run lost connection and needs recovery',
  },
  {
    test: /^\s*lost-lease\b/i,
    ko: () => '작업 잠금(lease)이 만료되어 실행이 중단됐어요',
    en: () => 'A worker lock lease expired and interrupted the run',
  },
  {
    test: /래칫|ratchet|unclosed_deliver_slugs/i,
    ko: (s) => {
      const n = ratchetNumbers(s);
      if (/unclosed_deliver/i.test(s)) {
        return n ? `마무리되지 않은 배포 작업이 상한을 넘었어요 (현재 ${n.cur}건 / 상한 ${n.max}건)` : '마무리되지 않은 배포 작업이 상한을 넘었어요';
      }
      return n ? `자동화 품질 한도를 넘었어요 (현재 ${n.cur} / 상한 ${n.max})` : '자동화 품질 한도를 넘었어요';
    },
    en: (s) => {
      const n = ratchetNumbers(s);
      if (/unclosed_deliver/i.test(s)) {
        return n ? `Unfinished delivery work exceeded the limit (now ${n.cur} / limit ${n.max})` : 'Unfinished delivery work exceeded the limit';
      }
      return n ? `Automation quality limit exceeded (now ${n.cur} / limit ${n.max})` : 'Automation quality limit exceeded';
    },
  },
  {
    test: /model_refused|cybersecurity|flagged for possible|safety refus|보안 정책으로 거절/i,
    ko: () => 'AI 모델이 보안 정책으로 작업을 거절했지만 자동 재시도로 이어지지 않았어요',
    en: () => 'AI model safety refusal was not routed to automatic retry',
  },
  {
    test: /pre-commit|검증 영수증|verification receipt/i,
    ko: () => '작업 안내에 커밋 사전 검증 조건이 빠져 작업자 커밋이 거부됐어요',
    en: () => 'Commit rejected because build brief omitted pre-commit verification hook',
  },
  {
    test: /preflight|audit-kube|\bnextStep\b|env-human/i,
    ko: () => '사전 환경 점검이 금지된 직접 연결을 계속 요구해 대기가 풀리지 않았어요',
    en: () => 'Preflight kept requiring a blocked environment check, keeping ticket paused',
  },
  {
    test: /verifier-field-missing|검증 artifact|verification artifact|(?:결과|검증).*(?:덮었|덮어)/i,
    ko: () => '작업 결과 파일과 검증 결과 파일 경로가 겹쳐 검증이 실패했어요',
    en: () => 'Worker output overwrote the verification artifact at the same path',
  },
  {
    test: /check-intent|reproduce-first|asis-attempts/i,
    ko: () => '재현 확인 로그 파일 이름 규칙이 맞지 않아 검사가 실패했어요',
    en: () => 'Reproduction log file naming mismatch failed the check',
  },
  {
    test: /\binbox\b|\bhandled\b|쓰기 범위|human-risk|duplicate comment|중복 댓글/i,
    ko: () => '작업 지시서와 자동화 규칙이 충돌해 실패로 처리됐어요',
    en: () => 'Work order conflicted with automation rules and was marked failed',
  },
  {
    test: /check-result|\bexit\b|\brequirements\b/i,
    ko: () => '작업 결과 검증 형식이 맞지 않아 자동 진행이 멈췄어요',
    en: () => 'Result validation format mismatch paused automation',
  },
];

function ratchetNumbers(s) {
  const m = s.match(/현재\s*(\d+)\s*[,·/]?\s*상한\s*(\d+)/) || s.match(/current\s*(\d+)\s*[,·/]?\s*(?:limit|max)\s*(\d+)/i);
  return m ? { cur: m[1], max: m[2] } : null;
}

const HUMAN_TITLE_MAX = 75;

/** Cap text at a word boundary (never mid-word), adding an ellipsis only when cut. */
function capAtWord(text, max = HUMAN_TITLE_MAX) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,·:;—–-]+$/, '')}…`;
}

/** Strip developer tokens from text and return the readable remainder (may be empty). */
function stripFactoryJargon(text) {
  let s = String(text || '');
  s = s.replace(/`[^`]*`/g, ' ')
    .replace(/["“][^"”]*["”]/g, ' ')
    .replace(/'[A-Za-z][^']{8,}'/g, ' ')
    .replace(/\b\w+=\S+/g, ' ')
    .replace(/[\w.<>-]*\/[\w./<>-]+/g, ' ')
    .replace(/\b[\w<>-]+\.(?:py|mjs|cjs|js|ts|sh|json|toml|ya?ml)\b/gi, ' ')
    .replace(/\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g, ' ')
    .replace(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g, ' ')
    .replace(/\b[a-z][a-z0-9]*(?:-[a-z0-9]+){2,}\b/g, ' ')
    .replace(new RegExp(FACTORY_JARGON.source, 'gi'), ' ')
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,}\b/gi, ' ');
  // Drop a dangling half-cut ASCII tail after Korean text (`…놓쳐 check`).
  s = s.replace(/\s+/g, ' ').trim();
  if (CUT_TAIL_RX.test(s)) s = s.replace(/\s+[a-z][a-z0-9_-]{0,15}$/, '');
  return s
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\s+([,.·:;)])/g, '$1')
    .replace(/(^|\s)[,.·:;]+(?=\s|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.·:;—–-]+|[\s,·:;—–-]+$/g, '')
    .trim();
}

/** Turn cryptic factory-fix diagnostics into a plain sentence; clean text is returned untouched. */
export function humanizeFactoryFixText(text, lang = 'ko') {
  const raw = String(text ?? '');
  const s = raw.trim();
  if (!s || !isCrypticFactoryText(s)) return raw;
  const en = lang === 'en';
  for (const rule of FACTORY_FIX_RULES) {
    if (rule.test.test(s)) return en ? rule.en(s) : rule.ko(s);
  }
  const rest = stripFactoryJargon(s);
  const readable = en ? rest.length >= 10 && /[A-Za-z가-힣]{3}/.test(rest) : rest.length >= 10 && /[가-힣]/.test(rest);
  if (readable) return capAtWord(rest);
  return en ? 'Recurring internal automation error needs a fix' : '반복되는 자동화 내부 오류를 수정해야 해요';
}

/** Remove duplicated ticket keys and internal machine tags from an item title while preserving tag meaning. */
export function cleanDecisionTitle(rawTitle, ticketLabel = '', lang = 'ko') {
  const raw = String(rawTitle || '').trim();
  const en = lang === 'en';
  let text = raw;
  let originTag = '';
  let decisionCode = '';
  const isFactoryFix = FACTORY_FIX_TAG_RX.test(raw);

  const tagPatterns = [
    [FACTORY_FIX_TAG_RX, en ? 'Automation fix' : '자동화 오류 수정'],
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
  const rawHeadline = text || raw;
  const human = isFactoryFix ? humanizeFactoryFixText(rawHeadline, lang).trim() : rawHeadline;
  const wasHumanized = Boolean(human && human !== rawHeadline);
  return {
    text: wasHumanized ? human : rawHeadline,
    originTag,
    decisionCode,
    isFactoryFix,
    wasHumanized,
    rawHeadline,
    originalText: raw,
  };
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

  // A previous answer the factory could not use comes first in the factory text
  // (`받은 답 'X'은(는) 공장이 할 수 없어요 [reason] — 할 일: ...`). Lead with the task, then explain the answer.
  const refusedMatch = s.match(/^받은 답 '([^']*)'은\(는\) 공장이 할 수 없어요 \[([^\]]*)\]\s*—\s*/);
  const unchangedMatch = refusedMatch ? null : s.match(/^받은 답 '([^']*)'\(으\)로는 바뀐 것이 없어요\s*—\s*/);
  const answerMatch = refusedMatch || unchangedMatch;
  if (answerMatch) {
    s = s.slice(answerMatch[0].length).trim();
    // The factory clips the quoted answer to 20 characters, so mark the cut.
    const answer = [...answerMatch[1]].length >= 20 ? `${answerMatch[1]}…` : answerMatch[1];
    const reason = refusedMatch ? refusedMatch[2].replace(/\s*\((?:RUNBOOK|§)[^)]*\)\s*$/, '').trim().replace(/[.。]+$/, '') : '';
    const because = reason ? `: ${reason}` : '';
    hints.push(refusedMatch
      ? (en ? `Your previous answer '${answer}' could not be used${because}.` : `이전 답 '${answer}'은(는) 공장이 처리하지 못했어요${because}.`)
      : (en ? `Your previous answer '${answer}' changed nothing.` : `이전 답 '${answer}'(으)로는 바뀐 것이 없어요.`));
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

/** True for factory-fix items: a `[공장 수정]` / `[Factory fix]` title or a `공장 수정 필요 —` wait line. */
export function isFactoryFixItem(item) {
  return FACTORY_FIX_TAG_RX.test(String(item?.title || '').trim()) || /^공장 수정 필요\s*[—–:-]/.test(String(item?.waiting || '').trim());
}

/** Detect internal machine log notes (`[2026-... tt=...]`, `todo:hash:hash`) that should never be shown as user prompts. */
export function isRawLogText(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return /^(?:\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}|\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/.test(s)
    || /\btt=[0-9a-f]{6,}\b/i.test(s)
    || /\btodo:[0-9a-f]{4,}:/i.test(s);
}

/* ───────────── Options: what each choice does ───────────── */
// The brief's options, under `## Options` (brief.md), `## 선택지 …` (the factory) or a question block's
// `- [ ] label — why` lines: `1. **label** (AI pick) — what it does`, with optional indented `Pros: a; b` and `Cons: a; b`.
const OPTION_HEAD_RX = /^(?:options?|choices|선택지)\s*(?:\([^)]*\))?$/i;
const OPTION_LINE_RX = /^ ?(?:\d{1,2}[.)]|[-*])\s+(?:\[[ xX]\]\s+)?(\S.*)$/;
const OPTION_REC_WORDS = 'AI\\s*권장|AI\\s*pick|recommended|추천';
const OPTION_REC_RX = new RegExp(`\\s*\\((?:${OPTION_REC_WORDS})\\)`, 'i');
const OPTION_PICK_RX = new RegExp(`^\\s*(?:${OPTION_REC_WORDS})\\s*:\\s*(.+)$`, 'i');
const OPTION_TRADE_RX = /^\s*(?:[-*]\s+)?(pros|cons|장점|단점)\s*:\s*(.+)$/i;
const OPTION_DASH_RX = /\s+[—–]\s+|\s+--?\s+/;
const optionNorm = s => normReplyText(String(s || '').replace(OPTION_REC_RX, '').replace(/[*_`"'“”‘’]/g, ''));
// A template slot such as `<label>` that the agent left unfilled.
const isPlaceholder = s => /^<[^>]*>$/.test(s);

export function briefOptions(markdown) {
  const { ordered } = parseMarkdownSections(markdown || '');
  const entry = ordered.find(section => OPTION_HEAD_RX.test(section.name.trim()));
  if (!entry) return [];
  const options = [];
  let named = '', current = null;
  for (const line of entry.text.split(/\r?\n/)) {
    const pick = line.match(OPTION_PICK_RX);
    if (pick) { named = optionNorm(pick[1]); continue; }
    const trade = line.match(OPTION_TRADE_RX);
    if (trade) {
      current?.[/^(?:pros|장점)$/i.test(trade[1]) ? 'pros' : 'cons'].push(...trade[2].split(/\s*;\s*/).filter(s => s && !isPlaceholder(s)));
      continue;
    }
    const match = line.match(OPTION_LINE_RX);
    if (!match) continue;
    const bold = match[1].match(/^\*\*(.+?)\*\*(.*)$/);
    let label = bold ? bold[1] : match[1].split(OPTION_DASH_RX)[0];
    let tail = bold ? bold[2] : match[1].slice(label.length);
    const recommended = OPTION_REC_RX.test(label) || OPTION_REC_RX.test(tail.split(/[—–]/)[0]);
    label = label.replace(OPTION_REC_RX, '').trim();
    tail = tail.replace(OPTION_REC_RX, '').replace(/^\s*(?:[—–:]|--?)\s*/, '').trim();
    current = !label || isPlaceholder(label) ? null : { label, desc: isPlaceholder(tail) ? '' : tail, pros: [], cons: [], recommended };
    if (current) options.push(current);
  }
  if (named) for (const option of options) if (optionNorm(option.label) === named) option.recommended = true;
  return options.slice(0, 8);
}

/**
 * Each choice the person can send, with what it does from the brief: matched by label (exactly, then by prefix);
 * by order only when no label matches and the brief lists as many options as there are choices. A choice with no
 * match shows no description rather than another option's. Without choices, a reply card's options are replies.
 * `value` is sent verbatim (the factory parses choices word for word).
 */
export function decisionOptions({ choices = [], options = [], kind = 'reply', pickIdx = -1, recommendationLabel = '' }) {
  const recNorm = optionNorm(recommendationLabel);
  const card = (value, label, option) => ({ value, label, desc: option?.desc || '', pros: option?.pros || [], cons: option?.cons || [], marked: Boolean(option?.recommended) });
  const picked = cards => {
    let at = pickIdx >= 0 && pickIdx < cards.length ? pickIdx : -1;
    if (at < 0 && recNorm) at = cards.findIndex(c => optionNorm(c.value) === recNorm);
    if (at < 0) at = cards.findIndex(c => c.marked);
    return cards.map(({ marked, ...c }, i) => ({ ...c, recommended: i === at }));
  };
  if (choices.length) {
    if (!['choice', 'delegate', 'reply'].includes(kind)) return [];
    const labels = options.map(option => optionNorm(option.label)), norms = choices.map(optionNorm);
    const match = choices.map(() => -1), used = new Set();
    for (const same of [(a, b) => a === b, (a, b) => a.startsWith(b) || b.startsWith(a)]) {
      norms.forEach((norm, idx) => {
        if (match[idx] >= 0 || !norm) return;
        const at = labels.findIndex((label, i) => !used.has(i) && same(label, norm));
        if (at >= 0) { match[idx] = at; used.add(at); }
      });
    }
    const byOrder = !used.size && options.length === choices.length;
    return picked(choices.map((choice, idx) => {
      const at = byOrder ? idx : match[idx];
      return card(choice, choice, at >= 0 ? options[at] : null);
    }));
  }
  return kind === 'reply' ? picked(options.map(option => card(option.label, option.label, option))) : [];
}

/** Extract concise plain-language context facts (never using `item.suggest`). */
export function extractContextFacts(item, art, lang = 'ko', headline = '') {
  const en = lang === 'en';
  const facts = [];
  const glance = art?.markdown ? glanceOf(art.markdown) : null;
  const fields = glance?.fields || {};
  const seen = new Set();
  const isFactoryFix = isFactoryFixItem(item);
  const normPlain = s => String(s || '')
    .replace(/^(?:요청|request)\s*:\s*/i, '')
    .replace(/^[A-Z][A-Z0-9]{1,9}-\d+\s*[·—–:-]?\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const headlineNorm = normPlain(headline);

  // Factory-fix facts are humanized for the card body; the exact original rides along as `raw` for Developer details.
  const pushFact = (label, raw) => {
    const original = stripFieldPrefix(raw);
    if (!original || original.length < 3) return;
    const human = isFactoryFix ? humanizeFactoryFixText(original, lang).trim() : original;
    const text = human || original;
    const norm = text.replace(/\s+/g, ' ').toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    facts.push(text !== original ? { label, text, raw: original } : { label, text });
  };

  let background = fields.background;
  if (!background && isFactoryFix && art?.markdown) {
    // Factory-fix briefs may describe the problem in a `## 어떤 문제가 반복됐나요` section instead of the glance.
    const { sections } = parseMarkdownSections(art.markdown);
    const entry = sections.get('어떤 문제가 반복됐나요') || sections.get('what keeps repeating') || sections.get('background');
    background = String(entry?.text || '').split(/\r?\n\s*\r?\n/)[0].replace(/^\s*[-*]\s+/gm, '').replace(/\s+/g, ' ').trim();
  }
  if (fields['holds up']) pushFact(en ? 'Holds up' : '막고 있는 일', fields['holds up']);
  if (background) pushFact(en ? 'Current state' : '지금 상황', background);
  if (fields['what changes']) pushFact(en ? 'What changes' : '바뀌는 것', fields['what changes']);
  const whyClean = fields.why ? normPlain(stripFieldPrefix(fields.why)) : '';
  const whyRepeatsHeadline = Boolean(headlineNorm && whyClean && (whyClean === headlineNorm || whyClean.endsWith(headlineNorm)));
  if (fields.why && fields.why !== fields['what changes'] && !whyRepeatsHeadline) {
    pushFact(en ? 'Why now' : '필요한 이유', fields.why);
  }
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
  return facts.slice(0, 4);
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
  const waitCoreIsRawLog = isRawLogText(waitInfo.core);
  const safeWaitCore = waitCoreIsRawLog ? '' : waitInfo.core;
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
      askText = safeWaitCore || briefCall?.core || (en ? 'Decide whether to send the prepared message.' : '준비된 메시지를 대신 보낼지 정해 주세요.');
    }
    askHint = en ? 'Nothing is sent until you approve.' : '승인하기 전까지는 아무 메시지도 보내지 않아요.';
  } else if (kind === 'command') {
    const why = String(item?.exec?.why || '').trim();
    const fallbackAsk = isTerminalCommand
      ? (en ? 'Run the terminal command below to unblock this task.' : '아래 터미널 명령을 실행해 작업을 이어가 주세요.')
      : (en ? 'Run the command below to unblock this task.' : '아래 명령을 실행해 작업을 이어가 주세요.');
    askText = safeWaitCore || briefCall?.core || why || fallbackAsk;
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
    askText = briefCall?.core || safeWaitCore || (en ? 'Hand this repeated automation error to the fix agent or hold it?' : '반복된 자동화 오류를 수정 에이전트에게 맡길까요, 보류할까요?');
  } else if (kind === 'blocked') {
    askText = item?.error || safeWaitCore || briefCall?.core || item?.sdlc?.action || '';
  } else {
    askText = safeWaitCore || briefCall?.core || item?.error || item?.sdlc?.action || '';
  }
  if (isManualChecklist && kind === 'action') {
    // The two buttons alone do not say what happens next, or where to put a value the task asks for.
    const doneHint = en
      ? "After you finish it yourself, press 'I did it' and automation checks it on the next run. If the task asks for a value such as a name or link, type it in 'Reply directly' below instead. 'Not yet' keeps the card and asks again later."
      : "직접 마치신 뒤 [직접 했어요]를 누르면 공장이 다음 실행에서 확인해요. 이름·링크처럼 알려 줄 값을 묻는 일이면 아래 '직접 답변' 칸에 적어 보내 주세요. [아직 못 했어요]는 카드를 그대로 두고 나중에 다시 물어요.";
    askHint = [askHint, doneHint].filter(Boolean).join(' ');
  }

  // Keep full callout text for Task Detail before deduplicating identical headline/ask in Decisions
  const calloutText = askText || headline;
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (askText && norm(askText) === norm(headline)) askText = '';

  const manualMessage = kind !== 'message' ? detectManualMessageTask(calloutText || item?.waiting || '', lang) : null;

  // Context facts (exclude any fact identical to headline or askText)
  const allFacts = extractContextFacts(item, art, lang, headline);
  const contextFacts = allFacts.filter(f => {
    const nf = norm(f.text);
    return nf !== norm(headline) && nf !== norm(askText);
  });

  // Exact technical originals of anything humanized above, so engineers lose nothing in Developer details.
  const devDetails = [];
  if (titleInfo.wasHumanized) devDetails.push({ label: en ? 'Original title' : '원래 제목', text: titleInfo.rawHeadline });
  if (waitCoreIsRawLog) devDetails.push({ label: en ? 'Raw queue note' : '원본 대기 기록', text: waitInfo.core });
  for (const f of allFacts) {
    if (f.raw && !devDetails.some(d => d.text === f.raw)) devDetails.push({ label: en ? `Original ${f.label.toLowerCase()}` : `원문 ${f.label}`, text: f.raw });
  }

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
  // `Assumes: a; b`: what the AI takes for granted; any of it wrong would change its pick.
  const assumes = String(fields.assumes || '').split(/\s*;\s*/).map(s => s.trim()).filter(s => s && !isPlaceholder(s)).slice(0, 3);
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

  if (recommendation && assumes.length) recommendation.assumes = assumes;
  const optionCards = isManualChecklist || kind === 'message' ? [] : decisionOptions({
    choices, options: item?.brief && art?.markdown ? briefOptions(art.markdown) : [], kind, pickIdx: explicitPickIdx,
    recommendationLabel: recommendation?.label || '',
  });
  // The cards say what each choice does: the ask line is then the brief's question, not the choices once more.
  if (briefCall?.core && optionCards.some(c => c.desc || c.pros.length || c.cons.length) && norm(briefCall.core) !== norm(headline)) askText = briefCall.core;

  // Choice display labels (keep original option value in data-opt so factory reply parser matches verbatim!)
  const choiceButtons = choices.map((opt, idx) => {
    let display = opt;
    if (kind === 'message' && opt === '승인') display = en ? 'Approve & send via agent' : '이대로 에이전트가 보내기';
    if (isManualChecklist && opt === '했어요') display = en ? 'I did it' : '직접 했어요';
    if (isManualChecklist && opt === '아직이에요') display = en ? 'Not yet' : '아직 못 했어요';
    const isPrimary = explicitPickIdx === idx;
    return { value: opt, label: display, isPrimary };
  });

  // Suggest button label — always explicit about what text will be sent
  const suggestText = String(item?.suggest || '').trim();
  const suggestButtonLabel = suggestText
    ? (en ? `Send "${suggestText}"` : `'${suggestText}' 보내기`)
    : '';

  // A reply or choice card that nobody suggested an answer for. The person reads a question and an empty field and
  // cannot tell what to send, so the card offers one click to have the AI read it and propose a reply.
  // On a reply card the brief's AI pick is only a label ("Jira에서 답하기", "닫기") with nothing to send, so it must
  // not hide the button; on a choice card an AI pick names an option, which is already a one-click answer.
  const sendableRecommendation = Boolean(recommendation) && kind !== 'reply';
  const needsSuggestion = (kind === 'reply' || kind === 'choice') && !gate && !sendableRecommendation && !suggestText
    && explicitPickIdx < 0 && !manualMessage && !item?.done && item?.status !== 'blocked';

  // Card layout variant: env-action cards stay action-first and fold background context below.
  const isEnvCard = waitInfo.envWait || (kind === 'command' && isTerminalCommand);
  const cardVariant = isEnvCard
    ? 'env'
    : (kind === 'prototype' || kind === 'gate' || kind === 'message' || kind === 'choice' || kind === 'delegate')
      ? 'decision'
      : (kind === 'action' || kind === 'command' || kind === 'blocked')
        ? 'manual'
        : 'reply';
  const compactContext = cardVariant === 'env';

  // Specific display label for env-action confirm buttons (still sends `suggestText` verbatim via `data-opt`).
  let actionButtonLabel = suggestButtonLabel;
  if (suggestText === '조치했어요' && cardVariant === 'env') {
    const envBlob = `${askText} ${item?.waiting || ''} ${item?.exec?.why || ''} ${item?.run || ''}`;
    const vpnMatch = envBlob.match(/VPN[^\n]{0,30}\b(audit|dev|stg|prod)\b/i)
      || envBlob.match(/\b(audit|dev|stg|prod)\.command\b/i)
      || envBlob.match(/VPN을\s+(심사계|개발계|audit|dev)/i);
    if (vpnMatch) {
      const prof = vpnMatch[1].toLowerCase();
      const vpnLabels = en
        ? { audit: 'Audit VPN connected', dev: 'Dev VPN connected', stg: 'Staging VPN connected', prod: 'Prod VPN connected', '심사계': 'Audit VPN connected', '개발계': 'Dev VPN connected' }
        : { audit: '심사계(audit) VPN 연결했어요', dev: '개발계(dev) VPN 연결했어요', stg: '스테이징(stg) VPN 연결했어요', prod: '운영(prod) VPN 연결했어요', '심사계': '심사계 VPN 연결했어요', '개발계': '개발계 VPN 연결했어요' };
      actionButtonLabel = vpnLabels[prof] || (en ? 'VPN connected' : 'VPN 연결했어요');
    } else {
      actionButtonLabel = en ? 'Environment ready — continue' : '환경 조치 완료했어요';
    }
  }

  // Compact 5-stage progress strip from item.sdlc.phase or brief At-a-glance Phase
  const rawPhase = String(item?.sdlc?.phase || fields.phase || '').trim().toLowerCase();
  const stageOrder = [
    ['intent', en ? 'Intent' : '의도'],
    ['plan', en ? 'Plan' : '계획'],
    ['build', en ? 'Build' : '구현'],
    ['evidence', en ? 'Evidence' : '검증'],
    ['deliver', en ? 'Deliver' : '전달'],
  ];
  const stageIdx = rawPhase === 'done' ? stageOrder.length : stageOrder.findIndex(([id]) => id === rawPhase);
  const stageProgress = stageIdx >= 0 ? {
    phase: rawPhase,
    steps: stageOrder.map(([id, label], idx) => ({
      id,
      label,
      state: idx < stageIdx ? 'done' : idx === stageIdx ? 'current' : 'todo',
    })),
  } : null;

  return {
    kind,
    kindLabel: kindLabels[kind] || kindLabels.reply,
    cardVariant,
    compactContext,
    stageProgress,
    modeTag: waitInfo.modeTag || titleInfo.originTag,
    decisionCode: waitInfo.decisionCode || titleInfo.decisionCode,
    listTitle: titleInfo.text,
    headline,
    isFactoryFix: titleInfo.isFactoryFix || waitInfo.factoryFix,
    rawTitle: titleInfo.wasHumanized ? titleInfo.originalText : '',
    devDetails,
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
    optionCards,
    suggestText,
    suggestButtonLabel,
    actionButtonLabel,
    needsSuggestion,
    replyLoop: analyzeReplyLoop(item),
    rawWaiting: String(item?.waiting || '').trim(),
  };
}

// The question the card's [Get an AI suggestion] button asks. Its first line marks the exchange in the saved
// conversation, so the suggestion is found again after a reload.
const SUGGEST_HEAD = {
  ko: '이 카드에 제가 보낼 답을 하나 권해 주세요.',
  en: 'Suggest the one reply I should send on this card.',
};
// The question a suggestion answers. A card asks new questions over time and its AI conversation is kept (and
// shared by cards of one ticket), so a suggestion counts only for the question it was asked about.
const QUESTION_TAG = { ko: '질문: ', en: 'Question: ' };
const questionLine = text => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
export function suggestionPrompt(lang = 'ko', choices = [], question = '') {
  const en = lang === 'en';
  const options = (Array.isArray(choices) ? choices : []).map(c => String(c).trim()).filter(Boolean);
  const lines = en
    ? [SUGGEST_HEAD.en, `${QUESTION_TAG.en}${questionLine(question)}`, 'Read the card and its documents, then answer in exactly these two lines:',
      'Reply: <the one line to send as is, under 100 characters>', 'Why: <one or two short sentences, no file names or line numbers>']
    : [SUGGEST_HEAD.ko, `${QUESTION_TAG.ko}${questionLine(question)}`, '카드와 문서를 읽고 아래 두 줄 형식으로만 답해 주세요.',
      '권장 답: <그대로 보낼 한 줄, 100자 이내>', '이유: <짧은 한두 문장, 파일 이름·줄 번호 없이>'];
  if (options.length) lines.push(en ? `The reply must be exactly one of: ${options.join(' | ')}` : `권장 답은 다음 중 하나와 똑같이 적어 주세요: ${options.join(' | ')}`);
  lines.push(en ? 'If a value only I know is needed (a name, link or key), say so in Why and write it in the reply as [what is needed], in square brackets. Never put an instruction like "replace this sentence with X" on the Reply line.'
    : '저만 아는 값(이름·링크·키)이 필요하면 이유에 그렇게 적고, 권장 답에는 그 자리를 [필요한 값]처럼 대괄호로 남겨 주세요. "이 문장을 … 바꿔 주세요" 같은 안내 문장을 권장 답에 쓰지 마세요.');
  return lines.join('\n');
}
export const isSuggestionPrompt = text => Object.values(SUGGEST_HEAD).some(head => String(text || '').startsWith(head));
export const promptAsks = (text, question) => Object.values(QUESTION_TAG).some(tag => String(text || '').split('\n')[1] === `${tag}${questionLine(question)}`);

const BLANK_TOKEN_RX = /\[[^\]]{1,40}\]|<[^>]{1,40}>|\{[^}]{1,40}\}|_{3,}|O{3,}|○{2,}|X{3,}/;
const INSTRUCTION_REPLY_RX = /(?:이\s*문장을|이\s*답변란에|답변에)\s*[^\n]{0,60}(?:바꿔|붙여|넣어|채워|입력해|적어)\s*주세요|(?:실제\s*(?:이슈\s*키|티켓\s*키|링크|주소|값|번호|URL|이름)|링크나\s*키)[^\n]{0,40}(?:바꿔|붙여|입력해|채워|적어|공유)|\b(?:replace\s+this\s+(?:sentence|text|line|placeholder)|paste\s+the\s+actual|insert\s+(?:your|the)\s+actual|fill\s+in\s+(?:your|the)\s+actual)\b/i;

/** True when a reply still contains fill-in blanks ([value], <url>) or meta-instructions telling a human to edit it. */
export function hasReplyPlaceholder(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return BLANK_TOKEN_RX.test(s) || INSTRUCTION_REPLY_RX.test(s);
}

const LOOP_RESET_RX = /^(?:done|resumed|waiting cleared)\b/i;
const MECHANICAL_NOTE_RX = /^(?:read replies|answer kept|choices\b|phase\b|waiting\s*—|suggest\s*—|brief\b|pinned\b|unpinned\b|retitled\b|added\b|edited\b)/i;
const normReplyText = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Detect a waiting card where repeated human replies have not resolved the block, and surface the latest agent note. */
export function analyzeReplyLoop(item) {
  const events = Array.isArray(item?.events) ? item.events : [];
  let startIdx = 0;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (LOOP_RESET_RX.test(String(events[i]?.what || '').trim())) {
      startIdx = i + 1;
      break;
    }
  }
  const cycle = events.slice(startIdx);
  const replies = [];
  let lastReplyIdx = -1;
  for (let i = 0; i < cycle.length; i += 1) {
    const ev = cycle[i];
    const what = String(ev?.what || '').trim();
    if (ev?.who === 'human' && what.startsWith('reply — ')) {
      const text = what.slice('reply — '.length).trim();
      if (text) {
        replies.push(text);
        lastReplyIdx = i;
      }
    }
  }
  const lastReply = replies.length ? replies[replies.length - 1] : '';
  const lastNorm = normReplyText(lastReply);
  const sameReplyCount = lastNorm ? replies.filter(r => normReplyText(r) === lastNorm).length : 0;
  let latestAgentNote = '';
  if (lastReplyIdx >= 0) {
    for (let i = cycle.length - 1; i > lastReplyIdx; i -= 1) {
      const ev = cycle[i];
      if (!['agent', 'sdlc', 'factory'].includes(String(ev?.who || '').toLowerCase())) continue;
      const what = String(ev?.what || '').trim();
      if (!what || MECHANICAL_NOTE_RX.test(what)) continue;
      latestAgentNote = what.replace(/\s+/g, ' ').slice(0, 220);
      break;
    }
  }
  const isWaiting = Boolean(!item?.done && (item?.status === 'waiting' || String(item?.waiting || '').trim()));
  const stuck = Boolean(isWaiting && (sameReplyCount >= 2 || (replies.length >= 3 && Boolean(latestAgentNote))));
  return { lastReply, sameReplyCount, totalReplies: replies.length, latestAgentNote, stuck };
}

const unquote = s => s.trim().replace(/^\*\*|\*\*$/g, '').replace(/^(["'`“‘])(.*)\1$/, '$2').replace(/^[“"](.*)[”"]$/, '$1').trim();
/** The reply and reason from an AI answer to suggestionPrompt; null when the answer has no reply line. */
export function parseSuggestion(text) {
  const body = String(text || '');
  const reply = body.match(/^[\s>*-]*(?:\*\*)?(?:권장\s*답|Reply)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+)$/im);
  if (!reply) return null;
  const answer = unquote(reply[1]).slice(0, 300);
  if (!answer) return null;
  const why = body.match(/^[\s>*-]*(?:\*\*)?(?:이유|Why)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+)$/im);
  // A blank or meta-instruction left for the person must not be sent with one click.
  const hasBlank = hasReplyPlaceholder(answer);
  return { answer, why: why ? unquote(why[1]) : '', hasBlank };
}
/** Whether an AI can answer on this computer, from a card's GET /api/ask entry: 'checking' until it answers,
 * 'ready' with the engine names, else 'off' with why (config: todo-agent.json says "ask": false, missing: no Claude Code
 * or Codex found, invalid: the "ask" setting is unreadable, error: the check itself failed). */
export function aiLink(entry) {
  if (!entry?.loaded) return { state: 'checking', reason: '', names: '' };
  const names = (Array.isArray(entry.engines) ? entry.engines : []).map(engine => engine?.label || engine?.id).filter(Boolean);
  if (names.length) return { state: 'ready', reason: '', names: names.join(' · ') };
  const reason = ['config', 'missing', 'invalid'].includes(entry.off) ? entry.off : entry.loadError ? 'error' : 'missing';
  return { state: 'off', reason, names: '' };
}
/** The newest suggestion for this question in a card's saved AI conversation: the AI message right after a
 * suggestion prompt that carries the same question. An answer without a reply line comes back as
 * { unparsed: true, text } so the person still sees what the AI said. */
export function latestSuggestion(messages, question = '') {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const asked = list[i - 1], said = list[i];
    if ((asked?.role === 'you' || asked?.role === 'user') && isSuggestionPrompt(asked.text) && promptAsks(asked.text, question)
      && said?.role !== 'you' && said?.role !== 'user') {
      return parseSuggestion(said?.text) || { answer: '', why: '', hasBlank: false, unparsed: true, text: String(said?.text || '').trim().slice(0, 600) };
    }
  }
  return null;
}
/** The option a suggested reply picks on a choice card, by its own value; '' when it matches none. Without choices,
 * the reply itself. The factory matches option values verbatim, so a near miss is not sent with one click. */
export function suggestionValue(answer, choices = []) {
  const options = Array.isArray(choices) ? choices.filter(Boolean) : [];
  if (!options.length) return String(answer || '');
  const norm = s => String(s || '').replace(/\*\*/g, '').replace(/[.。!！]+$/, '').trim().toLowerCase();
  return options.find(option => norm(option) === norm(answer)) || '';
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

/**
 * Locate a pinned board card that controls the live judge mode. Accepts the legacy two-choice card
 * (`켜기 | 끄기` / `on | off`) and the three-choice card (`켜기 | 기록만 | 끄기` / `on | shadow | off`).
 * `enabled` stays true only for `on`, so the legacy on/off switch keeps its meaning.
 */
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
    const shadowLabel = choices.find(c => /^(?:기록만|shadow)$/i.test(String(c).trim())) || '';
    const modeOf = label => label === onLabel ? 'on' : label === offLabel ? 'off' : shadowLabel && label === shadowLabel ? 'shadow' : null;
    let mode = null;
    let pending = false;
    const events = Array.isArray(item.events) ? item.events : [];
    if (Number(item.unread) > 0) {
      const lastReply = [...events].reverse().find(e => e?.who === 'human' && String(e.what || '').startsWith('reply — '));
      const answer = lastReply ? String(lastReply.what).slice('reply — '.length).trim() : '';
      mode = modeOf(answer);
      if (mode) pending = true;
    }
    if (mode === null && Number.isInteger(item.pick) && item.pick >= 1 && item.pick <= choices.length) {
      mode = modeOf(choices[item.pick - 1]);
    }
    if (mode === null) {
      if (/(?:기록만|\bshadow\b)/i.test(title)) mode = 'shadow';
      else if (/(?:켜짐|\bon\b)/i.test(title)) mode = 'on';
      else if (/(?:꺼짐|\boff\b)/i.test(title)) mode = 'off';
      else mode = 'on';
    }
    return { item, mode, enabled: mode === 'on', onLabel, shadowLabel, offLabel, pending };
  }
  return null;
}

/* ───────────── Judge & self-discovery feed view models (todo-feed.json v1, additive fields) ───────────── */
const JUDGE_MODES = ['on', 'shadow', 'off'];
const JUDGE_DECISIONS = ['decide', 'escalate', 'advice', 'waiting', 'skipped', 'error'];
const JUDGE_KINDS = ['choice', 'human-risk', 'stg', 'promotion', 'sql-dev'];
const DISCOVERY_STATUSES = ['pending-approval', 'filed', 'dismissed', 'duplicate', 'blocked'];
export const JUDGE_FILTERS = ['all', 'decided', 'escalated', 'promotion'];

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 2000) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : fallback);
const count = v => Math.max(0, Math.round(num(v, 0)));
/** Confidence/rate as a 0..1 ratio; accepts 0..1 or 0..100 input, null when missing. */
export function toRatio(v) {
  if (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) return null;
  const n = Number(v);
  const r = n > 1 ? n / 100 : n;
  return Math.min(1, Math.max(0, r));
}
const pct = r => (r === null ? null : Math.round(r * 100));
const tsOf = at => { const ts = Date.parse(at || ''); return Number.isFinite(ts) ? ts : -Infinity; };
const newestFirst = list => list
  .map((v, idx) => ({ v, idx, ts: tsOf(v.at) }))
  .sort((a, b) => (b.ts - a.ts) || (b.idx - a.idx))
  .map(e => e.v);
const httpsUrl = u => { const s = str(u, 600); return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : ''; };

function normalizeVerdict(v) {
  if (!isObj(v)) return null;
  const decision = JUDGE_DECISIONS.includes(v.decision) ? v.decision : 'error';
  const kind = JUDGE_KINDS.includes(v.kind) ? v.kind : 'choice';
  const risk = ['low', 'medium', 'high'].includes(v.risk) ? v.risk : '';
  const confidence = toRatio(v.confidence);
  return {
    at: str(v.at, 64), kind, key: str(v.key, 64), title: str(v.title, 400), decision,
    applied: v.applied === true, option: str(v.option, 400), risk, confidence, confidencePct: pct(confidence),
    against: str(v.against), why: str(v.why), humanNeeded: str(v.humanNeeded),
    costUsd: v.costUsd === null || v.costUsd === undefined ? null : num(v.costUsd, null),
  };
}

const policyBool = (v, fallback) => {
  if (typeof v === 'boolean') return v;
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (['on', 'true', 'yes', '1'].includes(s)) return true;
  if (['off', 'false', 'no', '0'].includes(s)) return false;
  return Boolean(fallback);
};
const policyRatio = (v, fallback, key) => {
  const { min, max } = JUDGE_CONFIDENCE_RANGE[key];
  const r = toRatio(v) ?? toRatio(fallback) ?? DEFAULT_JUDGE_POLICY[key];
  return Math.min(max, Math.max(min, Math.round(r * 100))) / 100;
};

/**
 * Judge automation policy with every field present: four on/off switches plus two confidence ratios clamped to
 * the Settings slider ranges (60–99% and 70–99%). Switches accept booleans or `on|off`; ratios accept 0..1 or
 * 0..100. Missing or invalid fields fall back to `fallback`, then to DEFAULT_JUDGE_POLICY.
 */
export function normalizeJudgePolicy(raw, fallback = DEFAULT_JUDGE_POLICY) {
  const src = isObj(raw) ? raw : {};
  const fb = isObj(fallback) ? fallback : DEFAULT_JUDGE_POLICY;
  const out = {};
  for (const key of JUDGE_POLICY_SWITCHES) out[key] = policyBool(src[key], fb[key] ?? DEFAULT_JUDGE_POLICY[key]);
  for (const key of Object.keys(JUDGE_CONFIDENCE_RANGE)) out[key] = policyRatio(src[key], fb[key], key);
  out.updatedAt = str(src.updatedAt, 64) || str(fb.updatedAt, 64);
  return out;
}

/** True when two policies agree on every switch and threshold (updatedAt is ignored). */
export function judgePoliciesMatch(a, b) {
  if (!isObj(a) || !isObj(b)) return false;
  if (a.unsupported?.length || b.unsupported?.length) return false;
  const x = normalizeJudgePolicy(a), y = normalizeJudgePolicy(b);
  return [...JUDGE_POLICY_SWITCHES, ...Object.keys(JUDGE_CONFIDENCE_RANGE)].every(k => x[k] === y[k]);
}

/** The single-line `policy …` reply the factory reads from the live judge card. */
export function formatJudgePolicyCommand(policy, previous) {
  const p = normalizeJudgePolicy(policy);
  const changed = k => !previous || previous[k] !== p[k];
  const pairs = [
    ...JUDGE_POLICY_SWITCHES.filter(changed).map(k => `${k}=${p[k] ? 'on' : 'off'}`),
    ...Object.keys(JUDGE_CONFIDENCE_RANGE).filter(changed).map(k => `${k}=${p[k].toFixed(2)}`),
  ];
  return pairs.length ? 'policy ' + pairs.join(' ') : '';
}

function feedPolicy(raw) {
  const policy = normalizeJudgePolicy(raw);
  const extra = Object.keys(raw).filter(key => !Object.hasOwn(DEFAULT_JUDGE_POLICY, key));
  if (extra.length) policy.unsupported = extra.slice(0, 16).map(key =>
    str(key, 64) + (typeof raw[key] === 'boolean' ? (raw[key] ? '=on' : '=off') : ''));
  return policy;
}

/** Defensive view of `feed.judge`; null when the feed has no judge block (v1 feeds stay unchanged). */
export function normalizeFeedJudge(feed) {
  const j = feed?.judge;
  if (!isObj(j)) return null;
  const minConfidence = toRatio(j.minConfidence) ?? 0.8;
  const recent = newestFirst((Array.isArray(j.recent) ? j.recent : []).map(normalizeVerdict).filter(Boolean)).slice(0, 200);
  const s = isObj(j.stats) ? j.stats : {};
  const stats = {
    windowDays: count(s.windowDays) || 28,
    total: count(s.total ?? recent.length),
    decided: count(s.decided ?? recent.filter(v => v.decision === 'decide').length),
    applied: count(s.applied ?? recent.filter(v => v.applied).length),
    escalated: count(s.escalated ?? recent.filter(v => v.decision === 'escalate').length),
    advice: count(s.advice),
    promotion: count(s.promotion),
    confidenceAvg: toRatio(s.confidenceAvg),
    costUsd: s.costUsd === null || s.costUsd === undefined ? null : num(s.costUsd, null),
  };
  let accuracy = null;
  if (isObj(j.accuracy)) {
    const a = j.accuracy;
    const decided = count(a.decided);
    const minDecided = count(a.minDecided) || 10;
    const rate = toRatio(a.rate);
    const threshold = toRatio(a.threshold);
    accuracy = {
      at: str(a.at, 64), windowDays: count(a.windowDays) || 28, minDecided, threshold, decided,
      agree: count(a.agree), rate, ratePct: pct(rate), thresholdPct: pct(threshold),
      short: a.short === true || (rate !== null && threshold !== null && decided >= minDecided && rate < threshold),
      outcomeAlert: a.outcomeAlert === true,
      action: str(a.action, 120),
      state: decided < minDecided || rate === null ? 'collecting' : 'measured',
    };
  }
  return {
    mode: JUDGE_MODES.includes(j.mode) ? j.mode : 'off',
    minConfidence, minConfidencePct: pct(minConfidence),
    policy: isObj(j.policy) ? feedPolicy(j.policy) : null,
    policyVersion: str(j.policyVersion, 40),
    policyKeys: Array.isArray(j.policyKeys) ? j.policyKeys.filter(key => Object.hasOwn(DEFAULT_JUDGE_POLICY,key)) : null,
    rulesSummary: (Array.isArray(j.rulesSummary) ? j.rulesSummary : []).map(r => str(r, 400)).filter(Boolean).slice(0, 12),
    accuracy, stats, recent,
  };
}

const FLAG_ID_RX = /^[a-z][a-z0-9-]{0,31}$/i;
const FLAG_OPT_RX = /^[a-z0-9_-]{1,32}$/i;

/** Defensive view of `feed.system.flags`; empty array when the feed advertises no runtime switches. */
export function normalizeFeedFlags(feed) {
  const raw = feed?.system?.flags;
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seenFlags = new Set();
  for (const item of raw) {
    if (out.length >= 12 || !isObj(item)) continue;
    const id = str(item.id, 32);
    if (!FLAG_ID_RX.test(id)) continue;
    const key = id.toLowerCase();
    if (seenFlags.has(key)) continue;
    const opts = [];
    const seenOpts = new Set();
    for (const opt of Array.isArray(item.options) ? item.options : []) {
      if (opts.length >= 8 || !isObj(opt)) continue;
      const optId = str(opt.id, 32);
      if (!FLAG_OPT_RX.test(optId)) continue;
      const optKey = optId.toLowerCase();
      if (seenOpts.has(optKey)) continue;
      seenOpts.add(optKey);
      opts.push({ id: optId, label: str(opt.label, 60) || optId });
    }
    if (opts.length < 2) continue;
    seenFlags.add(key);
    const rawValue = str(item.value, 32);
    const matched = opts.find(o => o.id.toLowerCase() === rawValue.toLowerCase());
    out.push({
      id,
      label: str(item.label, 80) || id,
      value: matched ? matched.id : '',
      description: str(item.description, 240),
      options: opts,
    });
  }
  return out;
}

/** Single-line `flag <id>=<value>` reply sent to the pinned control card; empty string when invalid. */
export function formatFactoryFlagCommand(id, value) {
  const k = str(id, 32);
  const v = str(value, 32);
  if (!FLAG_ID_RX.test(k) || !FLAG_OPT_RX.test(v)) return '';
  return `flag ${k}=${v}`;
}

/** Judge verdicts recorded for one ticket key, newest first. */
export function judgeVerdictsForKey(feed, key) {
  const k = str(key, 64);
  if (!k) return [];
  return normalizeFeedJudge(feed)?.recent.filter(v => v.key === k) || [];
}

/** Filter verdicts by `all | decided | escalated | promotion`; unknown filters behave like `all`. */
export function filterJudgeVerdicts(verdicts, filter) {
  const list = Array.isArray(verdicts) ? verdicts.filter(Boolean) : [];
  if (filter === 'decided') return list.filter(v => v.decision === 'decide');
  if (filter === 'escalated') return list.filter(v => v.decision === 'escalate');
  if (filter === 'promotion') return list.filter(v => v.kind === 'promotion' || v.kind === 'stg');
  return list;
}

/** Defensive view of `feed.discoveries`; null when the feed has no discoveries block. */
export function normalizeFeedDiscoveries(feed) {
  const d = feed?.discoveries;
  if (!isObj(d)) return null;
  const enabled = d.enabled !== false;
  const mode = !enabled ? 'off' : JUDGE_MODES.includes(d.mode) ? d.mode : 'shadow';
  const minConfidence = toRatio(d.minConfidence) ?? 0.9;
  const cap = isObj(d.cap) ? d.cap : {};
  const recent = newestFirst((Array.isArray(d.recent) ? d.recent : []).filter(isObj).map((x, i) => {
    const confidence = toRatio(x.confidence);
    const jiraKey = /^[A-Z][A-Z0-9]+-\d+$/.test(str(x.jiraKey, 64)) ? str(x.jiraKey, 64) : '';
    return {
      id: str(x.id, 120) || `d${i}`, at: str(x.at, 64), source: str(x.source, 120), service: str(x.service, 120),
      title: str(x.title, 400), userImpact: str(x.userImpact, 600), confidence, confidencePct: pct(confidence),
      label: str(x.label, 80) || str(d.label, 80), status: DISCOVERY_STATUSES.includes(x.status) ? x.status : 'pending-approval',
      jiraKey, jiraUrl: httpsUrl(x.jiraUrl), todoId: str(x.todoId, 120),
      against: str(x.against), why: str(x.why), evidenceSummary: str(x.evidenceSummary),
    };
  })).slice(0, 200);
  return {
    enabled, mode, label: str(d.label, 80) || 'ai-self-discovered',
    minConfidence, minConfidencePct: pct(minConfidence), lastScanAt: str(d.lastScanAt, 64) || null,
    cap: { daily: count(cap.daily), dailyUsed: count(cap.dailyUsed), weekly: count(cap.weekly), weeklyUsed: count(cap.weeklyUsed) },
    recent,
    pending: recent.filter(x => x.status === 'pending-approval').length,
  };
}

/* ───────────── Board priority ordering (Kanban columns, stage columns, list view) ───────────── */
const TIER4_TITLE = /\[(긴급|P0|보안|장애|운영\s*자가탐지|urgent|critical|security)\]/i;
const TIER3_TITLE = /\[(운영|P1|심사\s*승인|결정\s+D\d+|운영\s*반영\s*전\s*점검|prod|high|decision\s+D\d+)\]/i;
const TIER2_TITLE = /\[(공장\s*수정|공장\s*알림|factory\s+fix|factory\s+alert)\]/i;
const STAGE_RANK = { deliver: 5, evidence: 4, build: 3, plan: 2, intent: 1, general: 0 };

/** Milliseconds for a `YYYY-MM-DD HH:MM` stamp or ISO string; 0 when missing or unparsable. */
function stampMs(v) {
  if (typeof v !== 'string' || !v.trim()) return 0;
  const ms = Date.parse(v.trim().replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, '$1T$2'));
  return Number.isFinite(ms) ? ms : 0;
}

/** Latest activity: the feed's updatedAt or the item's last event, whichever is newer. */
function activityMs(item, feedEntry) {
  const events = Array.isArray(item?.events) ? item.events : [];
  return Math.max(stampMs(feedEntry?.updatedAt), stampMs(events[events.length - 1]?.at));
}

/**
 * Priority facts for one board item. `live` and `phase` come from the caller because they depend on
 * workspace state; everything else is read from the item and its feed entry.
 * tier: 4 urgent/security/self-discovered · 3 prod/decision/unread · 2 factory fix or late stage · 1 build/plan · 0 intent/general.
 */
export function taskPriorityInfo(item, { live = false, blocked = false, phase = 'general', feedEntry = null, hasGate = false } = {}) {
  const title = String(item?.title || '');
  const isBlocked = Boolean(blocked || item?.status === 'blocked' || feedEntry?.turn === 'blocked');
  let tier = 0;
  if (feedEntry?.origin === 'self-discovered' || hasGate || TIER4_TITLE.test(title)) tier = 4;
  else if (Number(item?.unread) > 0 || TIER3_TITLE.test(title)) tier = 3;
  else if (phase === 'deliver' || phase === 'evidence' || TIER2_TITLE.test(title)) tier = 2;
  else if (phase === 'build' || phase === 'plan') tier = 1;
  return {
    live: Boolean(live), blocked: isBlocked, pin: Boolean(item?.pin), tier,
    stage: STAGE_RANK[phase] ?? 0, activityAt: activityMs(item, feedEntry),
  };
}

/** Highest priority first: live, blocked, pinned, tier, stage, newest activity, then original order. */
export function sortTasksByPriority(items, getCtx = () => ({})) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  return list
    .map((item, index) => ({ item, index, p: taskPriorityInfo(item, getCtx(item) || {}) }))
    .sort((a, b) => (Number(b.p.live) - Number(a.p.live))
      || (Number(b.p.blocked) - Number(a.p.blocked))
      || (Number(b.p.pin) - Number(a.p.pin))
      || (b.p.tier - a.p.tier)
      || (b.p.stage - a.p.stage)
      || (b.p.activityAt - a.p.activityAt)
      || (a.index - b.index))
    .map(x => x.item);
}

/** Done items, most recently completed first (doneAt, feed updatedAt or last event); stable on ties. */
export function sortDoneNewestFirst(items, getFeedEntry = () => null) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  return list
    .map((item, index) => ({ item, index, at: Math.max(stampMs(item.doneAt), activityMs(item, getFeedEntry(item))) }))
    .sort((a, b) => (b.at - a.at) || (a.index - b.index))
    .map(x => x.item);
}

/* ───────────── Scheduled jobs: live status (feed.jobs) and manual run command ───────────── */
const JOB_STATUSES = ['idle', 'queued', 'running', 'ok', 'fail'];
const JOB_STATUS_ALIASES = { done: 'ok', success: 'ok', succeeded: 'ok', failed: 'fail', error: 'fail', failure: 'fail' };
const JOB_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * Defensive view of `feed.jobs` keyed by job id: `{ status, runnable, startedAt, finishedAt, summary }`.
 * Accepts an object map or an array of `{ id, ... }`; returns {} when the feed has no jobs block.
 */
export function normalizeFeedJobs(feed) {
  const raw = feed?.jobs;
  const entries = Array.isArray(raw) ? raw.filter(isObj).map(j => [j.id, j]) : isObj(raw) ? Object.entries(raw) : [];
  const out = {};
  for (const [id, j] of entries) {
    if (typeof id !== 'string' || !JOB_ID.test(id) || !isObj(j)) continue;
    const s = String(j.status || '').toLowerCase();
    const status = JOB_STATUSES.includes(s) ? s : JOB_STATUS_ALIASES[s] || 'idle';
    out[id] = {
      status, runnable: j.runnable === true,
      startedAt: str(j.startedAt, 64), finishedAt: str(j.finishedAt || j.lastRunAt, 64), summary: str(j.summary, 300).split('\n')[0],
    };
  }
  return out;
}

/** True when the factory can start this job on request: allowlisted or advertised by the feed. */
export function isJobRunnable(jobId, feedJob = null) {
  return feedJob?.runnable === true || MANUAL_RUNNABLE_JOBS.includes(jobId);
}

/** The single-line reply the factory control card reads to start one job now. */
export function formatRunJobCommand(jobId) {
  const id = String(jobId || '').trim();
  if (!JOB_ID.test(id)) throw new Error(`invalid job id: ${jobId}`);
  return `run-job ${id}`;
}

/* ───────────── Scheduled jobs observability (Automation → Scheduled jobs: today's timeline & status board) ─────────────
   Every value comes from live inputs (feed.jobs, feed.runs, feed.health, feed.status, feed.discoveries, quotas, the
   advisor-brief state). Nothing is invented: a slot is "missed" only when its grace window passed with no real run. */
const FEED_FRESH_SEC = 900;
const SLOT_GRACE_MIN = 15;
const SLOT_EARLY_MIN = 10;
const MARKS_DENSE = 48;
const MARK_CLUSTER_MIN = 8;
const RECENT_RUNS_MAX = 12;
const EXTRA_DEDUP_MS = 5 * 60000;
export const JOB_FILTERS = ['all', 'running', 'issue', 'ok', 'idle', 'unwired', 'manual'];

/** True when a job status falls in one status-filter bucket (`issue` = fail + missed). */
export function jobMatchesFilter(status, filter) {
  if (filter === 'all' || !JOB_FILTERS.includes(filter)) return true;
  if (filter === 'issue') return status === 'fail' || status === 'missed';
  return status === filter;
}

/** Feed age: `missing` without a feed, `fresh` up to 15 minutes old, otherwise (or with no usable stamp) `stale`. */
export function assessFeedFreshness(feed, nowMs = Date.now()) {
  if (!isObj(feed)) return { state: 'missing', generatedAt: '', ageSec: null };
  const generatedAt = str(feed.generatedAt, 64) || str(feed.updatedAt, 64);
  const ts = Date.parse(generatedAt);
  if (!Number.isFinite(ts)) return { state: 'stale', generatedAt, ageSec: null };
  const ageSec = Math.max(0, Math.round((Number(nowMs) - ts) / 1000));
  return { state: ageSec <= FEED_FRESH_SEC ? 'fresh' : 'stale', generatedAt, ageSec };
}

const JOB_TEXT = {
  ko: {
    completed: '작업 완료', interrupted: '실행 중 중단됨',
    result: { 'judge-rejected': '판정 반려', filed: '티켓 등록', none: '찾은 후보 없음', 'no-candidates': '후보 없음', 'pending-approval': '승인 대기', duplicate: '중복 후보', skipped: '건너뜀', error: '오류', ok: '정상' },
    mode: { shadow: '기록만 모드', live: '실제 등록 모드', on: '실제 등록 모드', 'dry-run': '시험 실행', off: '꺼짐' },
    daily: '일일', weekly: '주간',
    activeKey: '{key} 실행 중', activeMore: '{key} 외 {n}건 실행 중',
    ratchetBad: '품질 지표 {bad}/{total}개 기준선 초과', ratchetOk: '품질 지표 {total}개 모두 기준선 안',
    watchBad: '{names} 감시 확인 필요', watchOk: '감시 {n}곳 정상',
    quotaAuth: '{names} 인증 오류 · 한도를 읽지 못했어요', quotaRow: '{provider} · 주간 {w} · 5시간 {h}',
    briefStat: '조언 {n}건 · 이상 없음 {s}명', briefFailed: '자문 {n}명 점검 실패', briefActive: '읽을 조언 {n}건',
    missed: '{at} 예약 뒤 {grace}분이 지났는데 실행 기록이 없어요.', tick: '점검', discovery: '발견',
    guardBad: '가드 점검 실패: {text}', lastTick: '마지막 점검 {at}', activity: '작업 단위 활동',
    mark: { ok: '정상', fail: '실패', missed: '누락', running: '실행 중', next: '예정', off: '예약 꺼짐', unwired: '실행 주체 없음', unknown: '결과 미확인', act: '작업 단위 활동' },
  },
  en: {
    completed: 'Job completed', interrupted: 'Job was interrupted',
    result: { 'judge-rejected': 'Judge rejected', filed: 'Ticket filed', none: 'No findings', 'no-candidates': 'No candidates', 'pending-approval': 'Awaiting approval', duplicate: 'Duplicate', skipped: 'Skipped', error: 'Error', ok: 'OK' },
    mode: { shadow: 'shadow mode', live: 'live mode', on: 'live mode', 'dry-run': 'dry run', off: 'off' },
    daily: 'daily', weekly: 'weekly',
    activeKey: '{key} running', activeMore: '{key} and {n} more running',
    ratchetBad: '{bad}/{total} quality metrics over baseline', ratchetOk: 'All {total} quality metrics within baseline',
    watchBad: '{names} watch needs a check', watchOk: '{n} watch sources healthy',
    quotaAuth: '{names} auth error · quota not read', quotaRow: '{provider} · weekly {w} · 5h {h}',
    briefStat: '{n} advice · {s} all clear', briefFailed: '{n} advisor checks failed', briefActive: '{n} advice to read',
    missed: 'No run recorded {grace} min after the {at} slot.', tick: 'Tick', discovery: 'Finding',
    guardBad: 'Guard check failed: {text}', lastTick: 'Last tick {at}', activity: 'Factory work units',
    mark: { ok: 'OK', fail: 'Failed', missed: 'Missed', running: 'Running', next: 'Scheduled', off: 'Schedule off', unwired: 'No runner', unknown: 'Outcome unknown', act: 'Factory work units' },
  },
};
const jobText = lang => JOB_TEXT[lang === 'en' ? 'en' : 'ko'];
const fillText = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));

/**
 * Plain-language one-liner for a raw factory job summary, keeping every fact: `result=… mode=… cap={…}` becomes
 * "판정 반려 · 기록만 모드 · 일일 0/1 · 주간 0/3"; `Job completed.` / `Job was interrupted.` are translated; plain text
 * passes through as one trimmed line.
 */
export function humanizeJobSummary(rawSummary, jobId = '', lang = 'ko') {
  void jobId;
  const t = jobText(lang);
  const line = (typeof rawSummary === 'string' ? rawSummary : '').replace(/\r\n?/g, '\n').trim().split('\n')[0].replace(/\s+/g, ' ').trim();
  if (!line) return '';
  if (/^job completed\.?$/i.test(line)) return t.completed;
  if (/^job was interrupted\.?$/i.test(line)) return t.interrupted;
  if (!/^[a-z][\w-]*=/i.test(line)) return line;
  const cap = {};
  const rest = line.replace(/\bcap=\{([^}]*)\}/i, (_, body) => {
    for (const m of body.matchAll(/['"]?(\w+)['"]?\s*:\s*(\d+)/g)) cap[m[1]] = Number(m[2]);
    return ' ';
  });
  const out = [];
  for (const tok of rest.split(' ').filter(Boolean)) {
    const i = tok.indexOf('=');
    const key = i > 0 ? tok.slice(0, i).toLowerCase() : '';
    const val = i > 0 ? tok.slice(i + 1) : tok;
    if (key === 'result') out.push(t.result[val.toLowerCase()] || val);
    else if (key === 'mode') out.push(t.mode[val.toLowerCase()] || val);
    else out.push(key ? `${key} ${val}` : val);
  }
  if ('daily' in cap) out.push(`${t.daily} ${cap.dailyUsed ?? 0}/${cap.daily}`);
  if ('weekly' in cap) out.push(`${t.weekly} ${cap.weeklyUsed ?? 0}/${cap.weekly}`);
  return out.join(' · ');
}

const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const hm = (h, m = 0) => h * 60 + m;
const everyMin = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
const BUILTIN_SPECS = {
  'worker-tick': { days: WEEKDAYS, times: everyMin(hm(8), hm(18, 30), 30) },
  'prod-scout': { days: EVERY_DAY, times: [hm(10), hm(15)] },
  'morning-scan': { days: WEEKDAYS, times: [hm(8)] },
  ratchet: { days: EVERY_DAY, times: [hm(7, 40)] },
  memory: { days: EVERY_DAY, times: [hm(2, 10)] },
  quota: { days: EVERY_DAY, times: everyMin(0, hm(23, 30), 30) },
  retro: { days: [5], times: [hm(17)] },
};
const BRIEF_SPECS = {
  weekday: { days: WEEKDAYS, times: [hm(9), hm(14)] },
  // todo/advisor-brief.mjs runs every4h at lastScanAt + 4h, not on fixed clock slots: `everyMin` marks it anchored.
  every4h: { days: EVERY_DAY, times: [], everyMin: 240 },
  morning: { days: EVERY_DAY, times: [hm(8, 30)] },
  manual: { days: [], times: [] },
};

/**
 * Local-time slot spec `{ days: getDay() numbers, times: minutes of day }` for a built-in job; null when unknown.
 * Factory cadences are reference text only (an external cron or launchd decides the real times); the advisor-brief
 * spec mirrors todo/advisor-brief.mjs, with `everyMin` for the every4h schedule anchored to the last scan.
 */
export function jobScheduleSpec(jobId, briefsSchedule = 'weekday') {
  const spec = jobId === 'advisor-brief' ? (BRIEF_SPECS[briefsSchedule] || BRIEF_SPECS.weekday) : BUILTIN_SPECS[jobId];
  if (!spec) return null;
  return { days: [...spec.days], times: [...spec.times], ...(spec.everyMin ? { everyMin: spec.everyMin } : {}) };
}

/** Scheduled minutes of day (0..1439, ascending) for one local date; [] when the spec does not run that day. */
export function slotsForDate(spec, date) {
  const d = date instanceof Date ? date : new Date(date);
  if (!spec || !Array.isArray(spec.days) || !Number.isFinite(d.getTime()) || !spec.days.includes(d.getDay())) return [];
  return [...spec.times].sort((a, b) => a - b);
}

const pad2 = n => String(n).padStart(2, '0');
const hhmm = min => `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
const minuteOfDay = d => d.getHours() * 60 + d.getMinutes();
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const NO_NEXT = () => ({ at: null, inMin: null, labelHHMM: '', isToday: false });
const nextAt = (at, now) => ({ at, inMin: Math.max(0, Math.ceil((at.getTime() - now.getTime()) / 60000)), labelHHMM: hhmm(minuteOfDay(at)), isToday: sameDay(at, now) });

/** The first scheduled slot strictly after `nowDate` within a week; all-null when disabled or the spec never runs. */
export function computeNextRun(spec, nowDate = new Date(), enabled = true) {
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  if (!enabled || !spec || !Number.isFinite(now.getTime())) return NO_NEXT();
  for (let i = 0; i <= 7; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    for (const t of slotsForDate(spec, day)) {
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(t / 60), t % 60);
      if (at.getTime() > now.getTime()) return nextAt(at, now);
    }
  }
  return NO_NEXT();
}

const RUN_OUTCOMES = { ok: 'ok', success: 'ok', succeeded: 'ok', done: 'ok', fail: 'fail', failed: 'fail', error: 'fail', failure: 'fail', running: 'running', queued: 'running' };
const runOutcome = v => RUN_OUTCOMES[String(v || '').toLowerCase()] || 'unknown';
const msOf = v => { const ms = typeof v === 'string' && v.trim() ? Date.parse(v.trim()) : NaN; return Number.isFinite(ms) ? ms : null; };
const localIso = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:00`;
const WORKER_EXCLUDE = /morning|intake|scout|memory|dream|retro|ratchet|quota/i;
const RUN_LABELS = { 'morning-scan': /morning|intake/i, memory: /memory|dream/i, retro: /retro/i, ratchet: /ratchet/i };

function makeRun(jobId, idx, { at, endAt = '', outcome, label = '', key = '', summary = '', raw = null, source = '' }) {
  const atMs = msOf(at);
  if (atMs === null) return null;
  const endMs = msOf(endAt);
  return {
    uid: `${jobId}-${atMs}-${idx}`, at, atMs, endAt: endMs !== null ? endAt : '',
    durationSec: endMs !== null && endMs >= atMs ? Math.round((endMs - atMs) / 1000) : null,
    outcome, label: str(label, 80), key: str(key, 64), summary: str(summary, 400).split('\n')[0], raw, source,
  };
}

/** A health card by title (Korean or English), and its object rows. */
const healthSection = (feed, titles) => (Array.isArray(feed?.health) ? feed.health : [])
  .find(s => isObj(s) && titles.includes(String(s.title || '').trim().toLowerCase())) || null;
const healthRows = section => (Array.isArray(section?.rows) ? section.rows.filter(isObj) : []);

/** `MM-DD HH:MM` (or `YYYY-MM-DD HH:MM`) inside a health value, as a local ISO stamp; '' when absent. */
function healthStamp(value, now) {
  const m = /(?:(\d{4})-)?(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(value ?? ''));
  if (!m) return '';
  const year = m[1] ? Number(m[1]) : now.getFullYear();
  let d = new Date(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  if (!m[1] && d.getTime() - now.getTime() > 2 * 86400000) d = new Date(year - 1, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isFinite(d.getTime()) ? localIso(d) : '';
}

/** The run a feed.jobs entry describes, or null without a usable timestamp. */
function feedJobRun(id, fj, rawJob) {
  const at = fj?.startedAt || fj?.finishedAt;
  if (!at) return null;
  let outcome = fj.status === 'running' || fj.status === 'queued' ? 'running' : fj.status === 'ok' ? 'ok' : fj.status === 'fail' ? 'fail' : 'unknown';
  if (/interrupted/i.test(fj.summary)) outcome = 'fail';
  else if (outcome === 'unknown' && /^job completed/i.test(fj.summary)) outcome = 'ok';
  return makeRun(id, 0, {
    at, endAt: outcome === 'running' || !fj.startedAt ? '' : fj.finishedAt, outcome,
    label: id, summary: fj.summary, raw: rawJob ?? fj, source: `feed.jobs.${id}`,
  });
}

/** Feed run records (`feed.runs`) whose label matches `test`, as observability runs. */
function feedRunsFor(id, feedRuns, test) {
  return feedRuns.filter(r => test(String(r.label || ''))).map((r, i) => makeRun(id, i + 1, {
    at: str(r.startedAt, 64) || str(r.endedAt, 64), endAt: str(r.endedAt, 64), outcome: runOutcome(r.outcome ?? r.status),
    label: r.label, key: r.key, summary: r.summary || '', raw: r, source: 'feed.runs',
  })).filter(Boolean);
}

/** Add `extra` runs that are not within five minutes of a run already listed (one event seen from two sources). */
function mergeExtraRuns(runs, extra) {
  for (const r of extra) if (r && !runs.some(x => Math.abs(x.atMs - r.atMs) < EXTRA_DEDUP_MS)) runs.push(r);
  return runs;
}

/** Collapse marks of the same kind closer than eight minutes, only on very dense lanes; outcome marks always stay. */
function thinMarks(marks) {
  if (marks.length <= MARKS_DENSE) return marks;
  const keep = new Set(['ok', 'fail', 'missed', 'running']);
  const out = [];
  for (const m of marks) {
    const prev = out[out.length - 1];
    if (!keep.has(m.kind) && prev && prev.kind === m.kind && m.min - prev.min < MARK_CLUSTER_MIN) {
      prev.count = (prev.count || 1) + 1;
      prev.tip = `${prev.tip.replace(/ ×\d+$/, '')} ×${prev.count}`;
      continue;
    }
    out.push({ ...m });
  }
  return out;
}

/** Minutes of day from `HH:MM` or a 0..1439 integer; null otherwise. */
function clockMin(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v < 1440 ? v : null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(typeof v === 'string' ? v.trim() : '');
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? hm(Number(m[1]), Number(m[2])) : null;
}
const dayMs = (d, min) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(min / 60), min % 60).getTime();
const uniqSorted = list => [...new Set(list.filter(v => v !== null))].sort((a, b) => a - b);

/**
 * One day's slots (epoch ms) from a schedule the factory itself publishes: `feed.jobs[id].slots` (`HH:MM`, minutes of
 * day or ISO stamps on that day) or `feed.jobs[id].schedule` `{ days?, times, enabled? }`. Null when the feed
 * publishes neither: the board then does not know the real cron/launchd schedule.
 */
function feedScheduleSlots(rawJob, dayD) {
  if (!isObj(rawJob)) return null;
  if (Array.isArray(rawJob.slots)) {
    return {
      enabled: true,
      slots: uniqSorted(rawJob.slots.map(s => {
        const min = clockMin(s);
        if (min !== null) return dayMs(dayD, min);
        const ms = msOf(s);
        return ms !== null && sameDay(new Date(ms), dayD) ? ms : null;
      })),
    };
  }
  const sch = rawJob.schedule;
  if (!isObj(sch) || !Array.isArray(sch.times)) return null;
  const enabled = sch.enabled !== false;
  const days = Array.isArray(sch.days) ? sch.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6) : EVERY_DAY;
  const times = uniqSorted(sch.times.map(clockMin));
  return { enabled, slots: enabled ? slotsForDate({ days, times }, dayD).map(min => dayMs(dayD, min)) : [] };
}

const prevDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
const maxOrNull = (...vals) => { const v = vals.filter(x => x !== null); return v.length ? Math.max(...v) : null; };

/** A feed job's multi-run history (`history` or `recentRuns`), or null when it publishes only its latest run. */
const feedJobHistory = rawJob => {
  const list = rawJob?.history ?? rawJob?.recentRuns;
  return Array.isArray(list) ? list.filter(isObj) : null;
};
const historyEntryMs = e => msOf(e.startedAt) ?? msOf(e.finishedAt) ?? msOf(e.at);

/**
 * Where a job's schedule comes from and what it says for today:
 * - `board`: the board's own advisor-brief timer (todo/advisor-brief.mjs semantics, incl. every4h from the last scan);
 * - `feed`: `feed.jobs[id]` publishes slots/schedule (confirmed) or only `nextRunAt`;
 * - `status`: worker-tick's `feed.status.nextRunAt`;
 * - `preference`: only the workspace switch and reference cadence — the real cron/launchd schedule is unknown.
 * Only a `confirmed` schedule may produce missed slots and recurring future marks, and only for slots the source can
 * vouch for: `coverageMs` (telemetry reaches the end of the grace window) and `floorMs` (slots before it are unjudged).
 * `prevSlots` are yesterday's slots, matched together with today's so one run near midnight satisfies one slot only.
 */
function jobSchedule(id, ctx, nowD) {
  const nowMs = nowD.getTime();
  const future = ms => (ms !== null && ms > nowMs ? ms : null);
  const base = { source: 'preference', confirmed: false, enabled: true, slots: [], prevSlots: [], nextMs: null, nextKnown: false, coverageMs: null, floorMs: null, latestOnly: false, dueNow: false };
  if (id === 'advisor-brief') {
    const b = ctx.briefs;
    if (!b) return { ...base, source: 'board', enabled: false };
    const schedule = b.schedule || 'weekday';
    const enabled = b.enabled !== false && schedule !== 'manual';
    if (!enabled) return { ...base, source: 'board', enabled: false, nextKnown: true };
    const spec = jobScheduleSpec(id, schedule);
    const toldMs = msOf(b.nextRunAt);
    const told = future(toldMs);
    // /api/advisor-briefs keeps only the latest scan (latestOnly), and a reported next run already due means "due now".
    const dueNow = b.scanning !== true && toldMs !== null && toldMs <= nowMs;
    // A slot is judged only once the server proves the current schedule was already active at that slot; otherwise
    // enabling or changing the schedule would backfill misses for slots that were never scheduled.
    const cfg = isObj(b.config) ? b.config : {};
    const activeSinceMs = msOf(b.scheduleActiveSince) ?? msOf(cfg.scheduleActiveSince) ?? msOf(cfg.updatedAt);
    const out = {
      ...base, source: 'board', confirmed: true, nextKnown: true, coverageMs: activeSinceMs !== null ? nowMs : null,
      floorMs: activeSinceMs, latestOnly: true, dueNow,
    };
    if (spec.everyMin) {
      const step = spec.everyMin * 60000;
      const last = msOf(b.lastScanAt);
      const due = last !== null ? last + step : null;
      const start = told ?? future(due);
      const slots = due !== null && due <= nowMs && sameDay(new Date(due), nowD) ? [due] : [];
      for (let s = start; s !== null && sameDay(new Date(s), nowD); s += step) slots.push(s);
      return { ...out, slots, nextMs: start };
    }
    const slots = slotsForDate(spec, nowD).map(min => dayMs(nowD, min));
    const yd = prevDay(nowD);
    const prevSlots = slotsForDate(spec, yd).map(min => dayMs(yd, min));
    const computed = computeNextRun(spec, nowD, true).at;
    return { ...out, slots, prevSlots, nextMs: told ?? (computed ? computed.getTime() : null) };
  }
  const raw = ctx.rawJobs[id];
  const published = feedScheduleSlots(raw, nowD);
  const feedNext = future(msOf(raw?.nextRunAt));
  if (published) {
    const nextMs = published.enabled ? feedNext ?? published.slots.find(s => s > nowMs) ?? null : null;
    // feed.generatedAt dates the snapshot, not run history: feed.jobs carries one latest run per job. A slot can be
    // judged only when the job publishes its run history (`history`/`recentRuns`) or says since when (`historySince`);
    // a bounded history list vouches only from its oldest entry onwards.
    const history = feedJobHistory(raw);
    const historySince = msOf(raw.historySince);
    const covered = history !== null || historySince !== null;
    const oldest = history && history.length ? Math.min(...history.map(historyEntryMs).filter(ms => ms !== null)) : null;
    const yd = prevDay(nowD);
    return {
      ...base, source: 'feed', confirmed: published.enabled, enabled: published.enabled, slots: published.slots, nextMs,
      prevSlots: published.enabled ? feedScheduleSlots(raw, yd).slots : [],
      nextKnown: !published.enabled || nextMs !== null, coverageMs: covered ? msOf(ctx.feed?.generatedAt) : null,
      floorMs: historySince ?? (Number.isFinite(oldest) ? oldest : null),
    };
  }
  if (feedNext !== null) return { ...base, source: 'feed', nextMs: feedNext, nextKnown: true };
  if (id === 'worker-tick') {
    const statusNext = future(msOf(ctx.feed?.status?.nextRunAt));
    if (statusNext !== null) return { ...base, source: 'status', nextMs: statusNext, nextKnown: true };
  }
  return base;
}

/**
 * Confirmed slots that passed their grace window with no real run. Each run satisfies at most one slot: a slot takes
 * the earliest unused run inside `[slot − 10 min, slot + 15 min]` (cut before the next slot), and a slot is missed only
 * when the source's telemetry covers the whole window (`coverageMs ≥ slot + 15 min`); otherwise its outcome is unknown.
 * `slots` are chronological and may start with yesterday's, so a 23:55 run satisfies yesterday's 23:50 slot or else
 * today's 00:00 slot, never both. Slots strictly before `floorMs` (overwritten runs, a schedule not yet active, history
 * not yet recorded) cannot be judged and are never missed.
 */
function missedSlotsOf(slots, runMs, nowMs, coverageMs, floorMs = null) {
  const used = new Set();
  const missed = [];
  slots.forEach((s, i) => {
    const end = s + SLOT_GRACE_MIN * 60000;
    const hi = i + 1 < slots.length && slots[i + 1] <= end ? slots[i + 1] - 1 : end;
    const k = runMs.findIndex((r, j) => !used.has(j) && r >= s - SLOT_EARLY_MIN * 60000 && r <= hi);
    if (k >= 0) used.add(k);
    else if (end <= nowMs && coverageMs !== null && coverageMs >= end && !(floorMs !== null && s < floorMs)) missed.push(s);
  });
  return missed;
}

/** Per-job live facts: runner, runs, failure reason, healthy telemetry, summary, cause and raw sources. */
function jobFacts(entry, ctx) {
  const { feed, feedJobs, rawJobs, feedRuns, quotas, briefs, liveJudge, t, now } = ctx;
  const id = entry.id;
  const fj = feedJobs[id] || null;
  const rawJob = rawJobs[id] ?? null;
  const facts = {
    runner: fj ? 'factory' : 'none', runs: [], activityRuns: [], running: fj?.status === 'running' || fj?.status === 'queued',
    liveStep: '', activeKeys: [], factoryActive: false, failReason: '', healthy: false, summary: '', cause: '', lastTickAt: '',
    rawSources: [], enabled: entry.enabled, switchDisabled: false, unmeasured: false, activeStartMs: null,
  };
  const base = feedJobRun(id, fj, rawJob);
  if (base) facts.runs.push(base);
  // A published run history adds the earlier runs the latest-run entry replaced (same event within 5 min: one run).
  const history = feedJobHistory(rawJob);
  if (history) {
    mergeExtraRuns(facts.runs, history.map((e, i) => {
      const run = feedJobRun(id, normalizeFeedJobs({ jobs: { [id]: { ...e, startedAt: e.startedAt || e.at } } })[id] || null, e);
      return run ? { ...run, uid: `${id}-${run.atMs}-h${i}`, source: `feed.jobs.${id}.history` } : null;
    }));
  }
  if (rawJob) facts.rawSources.push({ label: `feed.jobs.${id}`, data: rawJob });
  const jobOk = fj?.status === 'ok' ? msOf(fj.finishedAt) ?? msOf(fj.startedAt) : null;

  if (id === 'worker-tick') {
    facts.runner = feed || liveJudge ? 'factory' : 'none';
    const lanes = feed?.status?.lanes;
    facts.activeKeys = [...new Set((Array.isArray(lanes?.activeKeys) ? lanes.activeKeys : []).map(laneLabel).filter(Boolean))];
    // feed.status.state is active factory work, not the tick itself: context only, never the tick's running verdict.
    facts.factoryActive = feed?.status?.state === 'running' || facts.activeKeys.length > 0;
    if (facts.activeKeys.length) {
      const [key, ...more] = facts.activeKeys;
      facts.liveStep = more.length ? fillText(t.activeMore, { key, n: more.length }) : fillText(t.activeKey, { key });
    }
    // feed.runs are work units (one tick can start several): context, never the tick's own verdict.
    facts.activityRuns = feedRunsFor(id, feedRuns, label => !WORKER_EXCLUDE.test(label));
    // "Last tick" is only the guard's timestamp; it can sit beside a "Guard check failed" alert, so it is metadata.
    const tick = healthSection(feed, ['마지막 점검', 'last tick', 'last check']);
    facts.lastTickAt = healthRows(tick).map(r => healthStamp(r.value, now)).find(Boolean) || '';
    if (facts.lastTickAt) facts.summary = fillText(t.lastTick, { at: facts.lastTickAt.slice(11, 16) });
    const alerts = (Array.isArray(feed?.alerts) ? feed.alerts : []).filter(isObj);
    const guard = alerts.find(a => a.level === 'bad' && /guard|가드/i.test(String(a.text ?? '')));
    if (guard) {
      const since = msOf(guard.since) ?? msOf(guard.at);
      if (!(jobOk !== null && since !== null && jobOk > since)) {
        facts.failReason = fillText(t.guardBad, { text: str(String(guard.text ?? ''), 200) });
        facts.cause = guard.since ? `since ${str(String(guard.since), 40)}` : '';
      }
      facts.rawSources.push({ label: 'feed.alerts', data: alerts });
    }
    if (isObj(feed?.status)) facts.rawSources.push({ label: 'feed.status', data: feed.status });
    if (tick) facts.rawSources.push({ label: `feed.health · ${tick.title}`, data: tick });
  } else if (id === 'prod-scout') {
    // Discovery events are candidate lifecycle records, not scout runs: the verdict comes from feed.jobs only.
    const disc = normalizeFeedDiscoveries(feed);
    facts.runner = fj || disc || liveJudge ? 'factory' : 'none';
    if (disc) facts.rawSources.push({ label: 'feed.discoveries', data: { ...feed.discoveries, recent: `[${disc.recent.length}]` } });
  } else if (id === 'morning-scan') {
    facts.runner = fj || feed ? 'factory' : 'none';
    facts.runs.push(...feedRunsFor(id, feedRuns, label => RUN_LABELS[id].test(label)));
    const watch = healthSection(feed, ['감시', 'monitoring', 'watch']);
    const rows = healthRows(watch);
    const bad = rows.filter(r => r.level === 'bad' && !(jobOk !== null && jobOk > (healthRowMs(r, watch, now) ?? Infinity)));
    if (bad.length) {
      facts.failReason = fillText(t.watchBad, { names: bad.map(r => str(r.label, 40)).join(', ') });
      facts.cause = bad.map(r => `${str(r.label, 40)} ${str(String(r.value ?? ''), 120)}`).join(' · ');
    } else if (rows.length && rows.every(r => r.level === 'ok')) {
      facts.healthy = true;
      facts.summary = fillText(t.watchOk, { n: rows.length });
    }
    if (watch) facts.rawSources.push({ label: `feed.health · ${watch.title}`, data: watch });
  } else if (id === 'ratchet') {
    facts.runner = fj || feed ? 'factory' : 'none';
    facts.runs.push(...feedRunsFor(id, feedRuns, label => RUN_LABELS[id].test(label)));
    const sec = healthSection(feed, ['래칫', '품질 기준선', 'ratchet', 'ratchets']);
    const rows = healthRows(sec);
    // `warn` rows and failure text ("Measurement failed") are problems too.
    // Failure text counts in a value (a metric named "tsc errors" is not one), or as a "measurement failed" label.
    const problem = r => r.level === 'bad' || r.level === 'warn'
      || (r.level !== 'ok' && (/fail|error|실패/i.test(String(r.value ?? '')) || /measurement failed|측정 실패/i.test(String(r.label ?? ''))));
    // A problem row is superseded only when it carries its own stamp, provably older than the last ok ratchet run.
    const bad = rows.filter(r => problem(r) && !(jobOk !== null && jobOk > (healthRowMs(r, sec, now) ?? Infinity)));
    // board_feed.py marks a verified passing metric `level: "ok"`; "Unknown"/"Uninitialized" rows (level null) measured
    // nothing, and `factory-ratchet check` exits 0 on such a report, so the job's own ok cannot vouch for them.
    const metrics = rows.filter(r => !problem(r));
    const okRows = metrics.filter(r => r.level === 'ok');
    if (bad.length) {
      facts.failReason = fillText(t.ratchetBad, { bad: bad.length, total: rows.length });
      facts.cause = bad.map(r => `${str(r.label, 60)} ${str(String(r.value ?? ''), 60)}`).join(' · ');
    } else if (metrics.length) {
      if (okRows.length === metrics.length) {
        facts.healthy = true;
        facts.summary = fillText(t.ratchetOk, { total: okRows.length });
      } else {
        facts.unmeasured = true;
      }
    } else if (fj?.status === 'ok') {
      // No metric rows at all (or only superseded problems): the job's own ok is the only evidence.
      facts.healthy = true;
    }
    if (sec) facts.rawSources.push({ label: `feed.health · ${sec.title}`, data: sec });
  } else if (id === 'memory') {
    facts.runner = fj || liveJudge ? 'factory' : 'none';
    facts.runs.push(...feedRunsFor(id, feedRuns, label => RUN_LABELS[id].test(label)));
  } else if (id === 'quota') {
    const list = (Array.isArray(quotas) ? quotas : []).filter(isObj);
    facts.runner = list.length ? 'board' : fj ? 'factory' : 'none';
    const auth = list.filter(q => q.status === 'auth_error');
    const pctText = v => (v === null || v === undefined || v === '' ? '—' : `${Math.round(Number(v))}%`);
    // A configured provider whose limits were never read (`status: ''`, both windows null) proves nothing yet.
    const read = list.some(q => q.status === 'ok' || Number.isFinite(q.window5hPct) || Number.isFinite(q.windowWeeklyPct));
    if (auth.length) facts.failReason = fillText(t.quotaAuth, { names: auth.map(q => str(q.provider, 40)).join(', ') });
    else if (read || fj?.status === 'ok') facts.healthy = true;
    else facts.unmeasured = true;
    if (list.length) {
      facts.summary = list.filter(q => q.status !== 'auth_error')
        .map(q => fillText(t.quotaRow, { provider: str(q.provider, 40), w: pctText(q.windowWeeklyPct), h: pctText(q.window5hPct) })).join(' / ');
      facts.rawSources.push({ label: 'quotas', data: list });
    }
  } else if (id === 'advisor-brief') {
    facts.runner = 'board';
    // The switch shows what it changes: `config.enabled`, and only while a timed schedule is chosen.
    facts.enabled = Boolean(briefs) && briefs.enabled !== false && (briefs.schedule || 'weekday') !== 'manual';
    facts.switchDisabled = Boolean(briefs) && briefs.schedule === 'manual';
    if (briefs) {
      facts.running = briefs.scanning === true;
      facts.activeStartMs = facts.running ? msOf(briefs.scanStartedAt) : null;
      const advised = count(briefs.advised);
      const silent = count(briefs.silent);
      const failed = count(briefs.failed);
      const allFailed = failed > 0 && advised === 0 && silent === 0;
      facts.failReason = str(briefs.lastError, 300) || (allFailed ? fillText(t.briefFailed, { n: failed }) : '');
      if (briefs.lastScanAt) {
        mergeExtraRuns(facts.runs, [makeRun(id, 0, {
          at: briefs.lastScanAt, outcome: allFailed ? 'fail' : 'ok', label: 'scan',
          summary: fillText(t.briefStat, { n: advised, s: silent }), raw: { lastScanAt: briefs.lastScanAt, advised, silent, failed }, source: 'advisor-briefs.lastScan',
        })]);
      }
      facts.summary = [fillText(t.briefStat, { n: advised, s: silent }), count(briefs.activeAdvice) ? fillText(t.briefActive, { n: count(briefs.activeAdvice) }) : '']
        .filter(Boolean).join(' · ');
      facts.rawSources.push({ label: '/api/advisor-briefs', data: briefs });
    }
  } else if (RUN_LABELS[id]) {
    facts.runs.push(...feedRunsFor(id, feedRuns, label => RUN_LABELS[id].test(label)));
  }
  return facts;
}

/** A health row's own time: `at`/`since`/`updatedAt` on the row or its section, or a stamp inside the value. */
function healthRowMs(row, section, now) {
  for (const v of [row.at, row.since, row.updatedAt, section?.at, section?.since, section?.updatedAt]) {
    const ms = msOf(v);
    if (ms !== null) return ms;
  }
  return msOf(healthStamp(row.value, now));
}

/**
 * Observability records for every schedule plus the board's own `advisor-brief` timer, newest runs first, with
 * today's 24-hour marks and status-filter counts. Status priority: running → fail → missed → unwired → manual → ok → idle.
 * `briefs` is `{ enabled, schedule, scanning, scanStartedAt?, lastScanAt, lastError, advised, silent, failed, activeAdvice,
 * nextRunAt, scheduleActiveSince? }` or null; without `scheduleActiveSince` the advisor timer never reports a miss.
 * `scheduleSource` says who decides the times (see jobSchedule); missed slots and recurring future marks need a
 * confirmed source, and `nextKnown: false` means the real next run was not reported.
 */
export function buildJobObservability({ schedules = [], feed = null, quotas = [], briefs = null, liveJudge = null, jobRuns = null, now = new Date(), lang = 'ko' } = {}) {
  const t = jobText(lang);
  const nowD = now instanceof Date ? now : new Date(now);
  const nowMs = nowD.getTime();
  const nowMin = minuteOfDay(nowD);
  const rawJobs = {};
  const rawList = feed?.jobs;
  for (const [id, j] of Array.isArray(rawList) ? rawList.filter(isObj).map(j => [j.id, j]) : isObj(rawList) ? Object.entries(rawList) : []) {
    if (typeof id === 'string' && isObj(j)) rawJobs[id] = j;
  }
  const ctx = {
    feed: isObj(feed) ? feed : null, feedJobs: normalizeFeedJobs(feed), rawJobs,
    feedRuns: (Array.isArray(feed?.runs) ? feed.runs : []).filter(isObj),
    quotas, briefs: isObj(briefs) ? briefs : null, liveJudge, t, now: nowD,
  };
  const entries = (Array.isArray(schedules) ? schedules : [])
    .filter(j => isObj(j) && typeof j.id === 'string' && JOB_ID.test(j.id))
    .map(j => ({ id: j.id, ownerAdvisorId: str(j.ownerAdvisorId, 64), enabled: Boolean(j.enabled) }));
  if (!entries.some(e => e.id === 'advisor-brief')) entries.push({ id: 'advisor-brief', ownerAdvisorId: 'ceo', enabled: false });
  const inFlight = id => Boolean(jobRuns && typeof jobRuns.has === 'function' && jobRuns.has(id));

  const jobs = entries.map(entry => {
    const f = jobFacts(entry, ctx);
    const id = entry.id;
    const runs = sortByAtDesc(f.runs);
    const activity = sortByAtDesc(f.activityRuns);
    const latest = runs[0] || null;
    const wired = f.runner !== 'none';
    const enabled = f.enabled;
    const sched = jobSchedule(id, ctx, nowD);
    const todayRuns = runs.filter(r => sameDay(new Date(r.atMs), nowD));
    const running = f.running || inFlight(id) || latest?.outcome === 'running';
    // Every recorded run feeds the matcher (a 23:55 run can satisfy a 00:00 slot); only today's runs become marks.
    const runMsAsc = runs.map(r => r.atMs);
    // A run in flight may be the run of a past slot: match it by its start time, or judge nothing until it settles.
    const activeStartMs = running ? (runs.find(r => r.outcome === 'running')?.atMs ?? f.activeStartMs ?? null) : null;
    if (activeStartMs !== null && !runMsAsc.includes(activeStartMs)) runMsAsc.push(activeStartMs);
    runMsAsc.sort((a, b) => a - b);
    const judge = sched.confirmed && wired && !(running && activeStartMs === null);
    const floorMs = maxOrNull(sched.floorMs, sched.latestOnly && runMsAsc.length ? runMsAsc[runMsAsc.length - 1] : null);
    const missedMs = judge
      ? missedSlotsOf(uniqSorted([...sched.prevSlots, ...sched.slots]), runMsAsc, nowMs, sched.coverageMs, floorMs).filter(ms => sameDay(new Date(ms), nowD))
      : [];
    const missedSlots = missedMs.map(ms => minuteOfDay(new Date(ms)));
    let status;
    if (running) status = 'running';
    else if (f.failReason || latest?.outcome === 'fail') status = 'fail';
    else if (missedSlots.length) status = 'missed';
    else if (!wired && !runs.length) status = 'unwired';
    else if (sched.source !== 'preference' && sched.nextKnown && !sched.enabled && wired) status = 'manual';
    else if (f.healthy || (!f.unmeasured && runs.some(r => r.outcome === 'ok'))) status = 'ok';
    else status = 'idle';
    if (id === 'advisor-brief' && !ctx.briefs) status = 'idle';

    const next = wired && sched.nextMs !== null ? nextAt(new Date(sched.nextMs), nowD) : NO_NEXT();
    const rawSummary = str(rawJobs[id]?.summary, 600);
    const lastSettled = runs.find(r => r.outcome !== 'running') || null;
    const summary = f.failReason || f.liveStep || f.summary
      || humanizeJobSummary(rawSummary || lastSettled?.summary || '', id, lang)
      || (lastSettled ? [lastSettled.label, lastSettled.key].filter(Boolean).join(' · ') : '');
    const cause = f.cause || (status === 'missed' ? fillText(t.missed, { at: hhmm(missedSlots[missedSlots.length - 1]), grace: SLOT_GRACE_MIN }) : '');

    const marks = todayRuns.map(r => {
      const min = minuteOfDay(new Date(r.atMs));
      return { min, kind: r.outcome, uid: r.uid, tip: [hhmm(min), t.mark[r.outcome] || r.outcome, r.key].filter(Boolean).join(' · ') };
    });
    for (const r of activity.filter(x => sameDay(new Date(x.atMs), nowD))) {
      const min = minuteOfDay(new Date(r.atMs));
      marks.push({ min, kind: 'act', uid: r.uid, tip: [hhmm(min), t.mark.act, r.key, t.mark[r.outcome]].filter(Boolean).join(' · ') });
    }
    if (status === 'running' && !todayRuns.some(r => r.outcome === 'running')) {
      marks.push({ min: nowMin, kind: 'running', tip: `${hhmm(nowMin)} · ${t.mark.running}${f.liveStep ? ` · ${f.liveStep}` : ''}` });
    }
    for (const s of missedSlots) marks.push({ min: s, kind: 'missed', tip: `${hhmm(s)} · ${t.mark.missed}` });
    // Future marks only from what a real scheduler said: every confirmed slot, or the one reported next run.
    const futureMins = wired && sched.confirmed ? sched.slots.filter(s => s > nowMs).map(s => minuteOfDay(new Date(s))) : [];
    if (next.at && next.isToday && !futureMins.includes(minuteOfDay(next.at))) futureMins.push(minuteOfDay(next.at));
    // `atMs` lets the live clock mark a slot elapsed once it passes, without a full repaint.
    for (const min of futureMins) marks.push({ min, kind: 'next', atMs: dayMs(nowD, min), tip: `${hhmm(min)} · ${t.mark.next}` });
    marks.sort((a, b) => a.min - b.min);

    return {
      id, ownerAdvisorId: entry.ownerAdvisorId, enabled, runner: f.runner, wired, status, boardTimer: id === 'advisor-brief',
      scheduleSource: sched.source, scheduleConfirmed: sched.confirmed, nextKnown: wired && sched.nextKnown, switchDisabled: f.switchDisabled,
      liveStep: f.liveStep, activeKeys: f.activeKeys, factoryActive: f.factoryActive, lastTickAt: f.lastTickAt,
      dueNow: wired && enabled && sched.dueNow && !running,
      lastRunAt: lastSettled?.at || latest?.at || '', durationSec: lastSettled?.durationSec ?? null,
      nextRunAt: next.at ? next.at.toISOString() : '', next,
      summary, rawSummary, cause, failReason: f.failReason,
      recentRuns: runs.slice(0, RECENT_RUNS_MAX), runCount: runs.length,
      activityRuns: activity.slice(0, RECENT_RUNS_MAX), activityCount: activity.length,
      todayMarks: thinMarks(marks), missedSlots, rawSources: f.rawSources,
    };
  });
  const counts = { all: jobs.length, running: 0, issue: 0, ok: 0, unwired: 0, manual: 0, idle: 0 };
  for (const j of jobs) {
    if (j.status === 'fail' || j.status === 'missed') counts.issue++;
    else counts[j.status]++;
  }
  return { jobs, counts };
}

const sortByAtDesc = runs => runs.map((r, i) => ({ r, i })).sort((a, b) => (b.r.atMs - a.r.atMs) || (a.i - b.i)).map(x => x.r);

/* ───────────── Parallel agent lanes & host telemetry (Settings → Parallel agents) ───────────── */
const clampInt = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(n)));
const round1 = n => Math.round(n * 10) / 10;
const finiteOrNull = v => (v === null || v === undefined || v === '' || typeof v === 'boolean' || !Number.isFinite(Number(v)) ? null : Number(v));
const laneCount = v => {
  const n = finiteOrNull(v);
  return n === null ? null : clampInt(n, LANES_RANGE.min, LANES_RANGE.max);
};

/**
 * Lane recommendation shared with the server: one lane per performance core minus one (or a third of all cores
 * when the split is unknown), capped by memory at one lane per 6 GB above a 12 GB base, inside 1..8.
 */
function recommendLanes({ cpuCores, perfCores, memTotalGb }) {
  const cpuRec = perfCores > 0 ? Math.max(1, perfCores - 1) : Math.max(1, Math.floor(cpuCores / 3));
  const memRec = memTotalGb > 0 ? Math.max(1, Math.floor((memTotalGb - 12) / 6)) : cpuRec;
  return clampInt(Math.min(cpuRec, memRec), LANES_RANGE.min, LANES_RANGE.max);
}

/**
 * Defensive view of the `host` block from GET /api/workspace; null when it is missing or has no usable core count
 * (older servers). Percentages clamp to 0..100, loads and GB round to one decimal, and the three lane counts are
 * computed with the shared formula when the server did not send valid ones.
 */
export function normalizeHostTelemetry(raw) {
  if (!isObj(raw)) return null;
  const cpuCores = finiteOrNull(raw.cpuCores);
  if (cpuCores === null || cpuCores < 1) return null;
  const cores = Math.round(cpuCores);
  const perf = finiteOrNull(raw.perfCores);
  const eff = finiteOrNull(raw.effCores);
  const perfCores = perf !== null && perf > 0 && perf <= cores ? Math.round(perf) : 0;
  const effCores = perfCores && eff !== null && eff >= 0 ? Math.round(eff) : 0;
  const dec1 = v => { const n = finiteOrNull(v); return n === null || n < 0 ? null : round1(n); };
  const pct100 = v => { const n = finiteOrNull(v); return n === null ? null : clampInt(n, 0, 100); };
  const memTotalGb = dec1(raw.memTotalGb);
  const memAvail = dec1(raw.memAvailableGb);
  const recommendedLanes = laneCount(raw.recommendedLanes)
    ?? recommendLanes({ cpuCores: cores, perfCores, memTotalGb: memTotalGb ?? 0 });
  return {
    cpuModel: str(raw.cpuModel, 80).split('\n')[0],
    cpuCores: cores, perfCores, effCores,
    load1: dec1(raw.load1), load5: dec1(raw.load5),
    cpuBusyPct: pct100(raw.cpuBusyPct),
    memTotalGb,
    memAvailableGb: memAvail === null || memTotalGb === null ? memAvail : Math.min(memAvail, memTotalGb),
    memUsedPct: pct100(raw.memUsedPct),
    recommendedLanes,
    comfortableLanes: laneCount(raw.comfortableLanes) ?? Math.max(1, recommendedLanes - 1),
    maxSafeLanes: laneCount(raw.maxSafeLanes) ?? Math.min(LANES_RANGE.max, recommendedLanes + 1),
  };
}

const LANE_KEY = /^[A-Za-z0-9][\w.:#/-]{0,63}$/;
const defaultLaneLive = item => Boolean(item && !item.done && item.working);
const laneLabel = v => str(typeof v === 'string' || typeof v === 'number' ? String(v) : '', 64).split('\n')[0];
const laneKeyOf = item => {
  for (const v of [item?.key, item?.ticket, item?.link?.label]) {
    const s = laneLabel(v);
    if (s && LANE_KEY.test(s)) return s;
  }
  return laneLabel(item?.title);
};

/**
 * Parallel lane status for Settings and the Automation strip: `feed.status.lanes` when present, otherwise the
 * live board items (`isLive`, default: open items with a `working` block) over the locally saved maximum.
 * `total` always stays inside LANES_RANGE; `busy` never goes negative.
 */
export function normalizeParallelLanes(feed, items, localMaxLanes = null, isLive = defaultLaneLive) {
  const lanes = feed?.status?.lanes;
  const fallbackTotal = laneCount(localMaxLanes) ?? LANES_RANGE.defaultTotal;
  if (isObj(lanes) && finiteOrNull(lanes.total) !== null) {
    const keys = Array.isArray(lanes.activeKeys) ? lanes.activeKeys.map(laneLabel).filter(Boolean) : [];
    const total = laneCount(lanes.total);
    return {
      busy: count(lanes.busy ?? keys.length),
      total,
      configured: laneCount(lanes.configured) ?? total,
      activeKeys: [...new Set(keys)].slice(0, 32),
      min: LANES_RANGE.min,
      max: LANES_RANGE.max,
      source: 'feed',
    };
  }
  const live = (Array.isArray(items) ? items : []).filter(it => { try { return Boolean(isLive(it)); } catch { return false; } });
  return {
    busy: live.length,
    total: fallbackTotal,
    configured: fallbackTotal,
    activeKeys: [...new Set(live.map(laneKeyOf).filter(Boolean))].slice(0, 32),
    min: LANES_RANGE.min,
    max: LANES_RANGE.max,
    source: 'local',
  };
}

/** The single-line `lanes <N>` reply the factory control card reads; throws unless N is an integer in 1..8. */
export function formatLanesCommand(value) {
  const ok = (typeof value === 'number' && Number.isInteger(value))
    || (typeof value === 'string' && /^\d{1,2}$/.test(value.trim()));
  const n = ok ? Number(typeof value === 'string' ? value.trim() : value) : NaN;
  if (!ok || n < LANES_RANGE.min || n > LANES_RANGE.max) throw new Error(`invalid lanes count: ${String(value).slice(0, 40)}`);
  return `lanes ${n}`;
}

/**
 * How the current lane maximum sits against this machine: `over` above the safe maximum, `high` above the
 * recommendation or while the CPU is already busy (≥ 80% or 1-min load ≥ 85% of cores), otherwise `ok`.
 */
export function evaluateLanesLoad(lanes, host) {
  const total = laneCount(lanes?.total) ?? LANES_RANGE.defaultTotal;
  const h = isObj(host) && Number.isFinite(host.recommendedLanes) ? host : null;
  if (!h) return { level: 'ok', cpuHigh: false, overRecommended: false, overSafe: false };
  const cpuHigh = (Number.isFinite(h.cpuBusyPct) && h.cpuBusyPct >= 80)
    || (Number.isFinite(h.load1) && h.cpuCores > 0 && h.load1 >= h.cpuCores * 0.85);
  const overRecommended = total > h.recommendedLanes;
  const overSafe = total > h.maxSafeLanes;
  return { level: overSafe ? 'over' : overRecommended || cpuHigh ? 'high' : 'ok', cpuHigh, overRecommended, overSafe };
}

// ---------- evidence screenshots ----------
export const EVIDENCE_MAX = 12;
const IMG_EXT_RX = /\.(?:png|jpe?g|gif|webp)$/i;
const baseName = value => String(value ?? '').split(/[\\/]/).pop().split(/[?#]/)[0];

/**
 * Kind badge and a readable caption for one evidence picture. AS-IS / TO-BE come from the label or file name
 * (`asis-04-…`, `…_tobe`), environment captures from a `dev-` / `stg-` / `audit-` / `prod-` prefix.
 */
export function classifyEvidenceImage(label, target = '') {
  const raw = String(label ?? '').trim();
  const file = baseName(target);
  const names = [raw, file.replace(IMG_EXT_RX, '')].filter(Boolean);
  let kind = 'capture', badge = '';
  for (const name of names) {
    if (/^asis\d*[-_]|[-_]asis\b/i.test(name)) { kind = 'asis'; badge = 'AS-IS'; break; }
    if (/^tobe\d*[-_]|[-_]tobe\b/i.test(name)) { kind = 'tobe'; badge = 'TO-BE'; break; }
    const env = name.match(/^(dev|stg|audit|prod)[-_]/i);
    if (env) { kind = 'env'; badge = env[1].toUpperCase(); break; }
  }
  const caption = (baseName(raw) || file).replace(IMG_EXT_RX, '').trim() || raw || file;
  return { kind, badge, caption, label: raw || file };
}

/**
 * Evidence pictures of an item and of the sibling items that share its ticket, in order and without repeats.
 * `primaryItem`/`primaryArt` come first; `siblingPairs` is `[{ item, art }]`. Each picture keeps the id of the item
 * whose brief named it, because `/api/evidence` resolves `src` against that brief.
 */
export function collectEvidenceItems(primaryItem, primaryArt, siblingPairs = []) {
  const pairs = [{ item: primaryItem, art: primaryArt }, ...(Array.isArray(siblingPairs) ? siblingPairs : [])];
  const seen = new Set();
  const out = [];
  for (const { item, art } of pairs) {
    if (!item?.id || !art?.markdown) continue;
    for (const link of evidenceLinks(glanceOf(art.markdown)?.fields?.evidence)) {
      if (seen.has(link.target)) continue;
      seen.add(link.target);
      const info = classifyEvidenceImage(link.label, link.target);
      out.push({ itemId: item.id, label: info.label, target: link.target, kind: info.kind, badge: info.badge, caption: info.caption });
      if (out.length >= EVIDENCE_MAX) return out;
    }
  }
  return out;
}

/**
 * The brief without its `- **Evidence:** …` bullet under `## At a glance`, for views that already show those
 * pictures as a gallery. Other sections, fenced code, and every other field stay as written.
 */
export function stripAtAGlanceEvidenceLine(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const out = [];
  let inside = false, closingFence = null;
  for (const line of lines) {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (closingFence || fence) {
      if (!closingFence) closingFence = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      else if (closingFence.test(line)) closingFence = null;
      out.push(line);
      continue;
    }
    if (/^#{1,2}\s/.test(line)) inside = /^##\s+At a glance\s*$/i.test(line);
    else if (inside && /^\s*[-*]\s+\*\*Evidence:?\*\*/i.test(line)) continue;
    out.push(line);
  }
  return out.join('\n');
}
