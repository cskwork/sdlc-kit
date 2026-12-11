"""Export a local schema v1 board snapshot from portable factory state."""
import argparse
from collections import Counter
from contextlib import suppress
from datetime import datetime, timedelta, timezone
from heapq import nlargest
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
import unicodedata
from urllib.parse import urlsplit

from . import discovery, judge
from .config import load_config
from .decision_inbox import (
    LANES_MAX, LANES_MIN, MANUAL_JOB_SUMMARIES, MANUAL_JOBS_FILE, lanes_limit, manual_job_commands, manual_job_running,
)
from .drain import epoch
from .lessons import FIXES
from .locking import acquire, pid_alive
from .state import json_rows, read_object, write_json
from .usage import ORCHESTRATOR_RECEIPT, metric_value, unit_metric


BOARD_TZ = timezone(timedelta(hours=9))
HISTORY_SECONDS = 7 * 86400
HISTORY_LIMIT = 300
DEFAULT_OUT = "~/.sdlc/todo-feed.json"

DELIVERY = {
    **dict.fromkeys(("dev-deployed", "dev-verified", "result-posted"), ("deliver", "dev")),
    **dict.fromkeys(("stg-ready", "stg-merged", "stg-deployed", "audit-verified", "audit-commented"),
                    ("deliver", "review")),
    "shipped": ("done", "production"),
}
STAGES = {
    **DELIVERY,
    "intent": ("intent", "Intent"),
    "intake": ("intent", "Intent"),
    "reproduce": ("intent", "Intent"),
    "triage": ("intent", "Intent"),
    "asis": ("plan", "Plan"),
    "as-is": ("plan", "Plan"),
    "plan": ("plan", "Plan"),
    "planning": ("plan", "Plan"),
    "planned": ("plan", "Plan"),
    "plan-ready": ("plan", "Plan"),
    "plan-review": ("plan", "Plan"),
    "plan-approved": ("plan", "Plan"),
    "design": ("plan", "Plan"),
    "designed": ("plan", "Plan"),
    "build": ("build", "Build"),
    "built": ("build", "Build"),
    "tobe": ("evidence", "Evidence"),
    "to-be": ("evidence", "Evidence"),
    "evidence": ("evidence", "Evidence"),
    "evidence-local": ("evidence", "Evidence"),
    "verify": ("evidence", "Evidence"),
    "verification": ("evidence", "Evidence"),
    "deliver": ("deliver", "Delivery"),
    "delivery": ("deliver", "Delivery"),
    "promotion": ("deliver", "review"),
    "dev": ("deliver", "dev"),
    "dev-delivery": ("deliver", "dev"),
    "dev-prep": ("deliver", "dev"),
    "dev-ready": ("deliver", "dev"),
    "deploy-dev": ("deliver", "dev"),
    "dev-deploy": ("deliver", "dev"),
    "dev-e2e": ("deliver", "dev"),
    "stg": ("deliver", "review"),
    "staging": ("deliver", "review"),
    "stg-deploy": ("deliver", "review"),
    "staging-deploy": ("deliver", "review"),
    "deploy-stg": ("deliver", "review"),
    "stg-e2e": ("deliver", "review"),
    "audit": ("deliver", "review"),
    "audit-smoke": ("deliver", "review"),
    "audit-e2e": ("deliver", "review"),
    "review": ("deliver", "review"),
    "closed": ("done", "production"),
    "done": ("done", "Done"),
}
WAITS = {
    "human-risk": ("you", "Human decision required"),
    "stg-approval": ("you", "Staging approval required"),
    "reporter": ("others", "Awaiting reporter"),
    "env-human": ("blocked", "Environment requires human action"),
    "env-down": ("blocked", "Environment unavailable"),
}
NEXT_STEPS = {
    "local", "dev", "dev-deploy", "dev-e2e", "stg", "staging", "stg-deploy", "stg-e2e",
    "audit", "audit-smoke", "audit-e2e", "prd", "production",
}
MONITOR_STATES = {
    "available": ("Available", "ok"),
    "degraded": ("Degraded", "warn"),
    "unavailable": ("Unavailable", "bad"),
}
LESSON_KINDS = {
    "infra_fail": "Infrastructure failure",
    "human_risk": "Human decision",
    "verifier_fail": "Verification failure",
    "reviewer_note": "Reviewer note",
    "worker_fail": "Worker failure",
    "review_rejected": "Review rejection",
    "ratchet_regression": "Ratchet regression",
}
# Export machine identifiers rather than arbitrary text. Free-form queue notes,
# actions, prompts, source errors and logs can contain confidential content.
LABEL = re.compile(r"[a-z][a-z0-9]{0,15}(?:-[a-z0-9]{1,16}){0,3}")
KEY = re.compile(r"[A-Za-z0-9]{1,16}(?:[-_.][A-Za-z0-9]{1,16}){0,3}")
PRIVATE_LABEL = re.compile(
    r"(?:^|-)(?:bearer|token|secret|password|passwd|authorization|api-?key|private-key|"
    r"credential|ghp|github-pat|xox[baprs]|sk|akia|asia)(?:-|$)"
)
PRIVATE_PROSE = re.compile(
    r"""-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)"""
    r"""|\b(?:https?|file)://[^\s<>"']+"""
    r"""|(?:(?<![\w/])/(?![\s/])|[A-Z]:[\\/]|\\\\(?=[^\\\s]+\\))[^\r\n"'<>]+"""
    r"""|\b(?:(?:authorization\s*[:=]\s*)?(?:bearer|basic)\s+[^\s,;"']+)"""
    r"""|["']?\b(?:token|secret|passw(?:or)?d|api[-_ ]?key|private[-_ ]key|credentials?|authorization)"""
    r"""["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)"""
    r"""|\b(?:sk-|gh[pousr]_|github_pat_|xox[a-z]+-|(?:akia|asia)(?=[a-z0-9]{16}\b)|eyJ)"""
    r"""[a-z0-9_./+=-]+"""
    r"""|[\w.!#$%&'*+/=?^_{}|~-]+@[\w.-]+\.[a-z0-9-]+"""
    r"""|\bprivate[-_]label\b""",
    re.IGNORECASE,
)
JUDGE_WINDOW_DAYS = 28
EXTENSION_BUDGET = 96 * 1024
RECENT_LIMIT = 20
JUDGE_RULES = [
    "Write the strongest counter-argument before deciding.",
    "Follow the user's past decisions on the same key (preferring more verification).",
    "Escalate product scope, security/permissions, prod data, irreversible actions, or unresolved doubts to a human.",
    "Auto-decide only when risk is low and confidence meets the configured threshold.",
]
JUDGE_DECISIONS = ("decide", "escalate", "advice", "waiting", "skipped", "error")
LEGACY_DECISIONS = {
    "human-only": "escalate", "policy-disabled": "escalate", "no-result-comment": "escalate", "self-transition": "escalate",
    "self-reported": "escalate", "qa-done-status": "decide", "asked-reporter": "waiting",
    "waiting-reporter": "waiting",
}


def safe_label(value):
    if isinstance(value, str) and LABEL.fullmatch(value) and not PRIVATE_LABEL.search(value):
        return value
    return None


def _key(cfg, value):
    return (isinstance(value, str) and KEY.fullmatch(value) is not None
            and not PRIVATE_LABEL.search(re.sub(r"[_.]", "-", value.lower())) and cfg.valid_key(value))


def _object(value):
    return value if isinstance(value, dict) else {}


def _object_file(path):
    try:
        return read_object(path)
    except (OSError, ValueError, RecursionError):
        return {}


def _timestamp(value):
    try:
        return datetime.fromtimestamp(epoch(value), BOARD_TZ)
    except (OSError, ValueError, OverflowError):
        return None


def _iso(value):
    stamp = _timestamp(value)
    return stamp.isoformat(timespec="seconds") if stamp else None


def _mtime(path):
    try:
        if not path.is_symlink() and path.is_file():
            return path.stat().st_mtime
    except OSError:
        pass
    return 0


def _folders(root):
    try:
        if not root.is_symlink():
            for folder in root.iterdir():
                if not folder.is_symlink() and folder.is_dir():
                    yield folder
    except OSError:
        pass


def _recent(now, value):
    return value is not None and now - timedelta(seconds=HISTORY_SECONDS) <= value <= now


def _outcome(unit):
    invocation = _object(unit.get("invocation"))
    worker = _object(unit.get("worker"))
    outcome = invocation.get("outcome", worker.get("outcome", unit.get("outcome")))
    exit_code = invocation.get("exitCode", unit.get("exitCode"))
    if type(exit_code) is int and exit_code != 0:
        return "fail"
    if outcome in ("success", "ok", "done", "completed"):
        return "ok"
    if outcome in ("failed", "fail"):
        return "fail"
    return "unknown"


def _runs(cfg, now, owner=None):
    from .runtime import run_folder

    root = cfg.state_dir / "runs"
    until = now.timestamp()
    since = until - HISTORY_SECONDS

    def summaries():
        for folder in _folders(root):
            path = folder / "summary.json"
            modified = _mtime(path)
            if since <= modified <= until and run_folder(cfg, folder, {owner}):
                yield modified, path

    rows = []
    for _, path in nlargest(HISTORY_LIMIT, summaries()):
        summary = _object_file(path)
        units = summary.get("units", summary.get("runtimeUnits"))
        if not isinstance(units, list):
            continue
        for value in units:
            unit = _object(value)
            started = _timestamp(unit.get("startedAt"))
            ended = _timestamp(unit.get("endedAt"))
            key = unit.get("key")
            if not _recent(now, started):
                continue
            # A measured worker duration can be valid even if the wall clock moved backward.
            labels = [STAGES[name][1] for name in (unit.get("stage"), unit.get("unit"))
                      if isinstance(name, str) and name in STAGES]
            row = {
                "key": key if _key(cfg, key) else None,
                "label": labels[0] if labels else "Work unit",
                "startedAt": started.isoformat(timespec="seconds"),
                "endedAt": ended.isoformat(timespec="seconds") if ended and ended <= now else None,
                "outcome": _outcome(unit),
                "costUsd": unit_metric(unit, "costUsd"),
                "tokens": unit_metric(unit, "tokens"),
            }
            rows.append((started, row))
    rows.sort(key=lambda pair: pair[0], reverse=True)
    today = [row for stamp, row in rows if stamp.date() == now.date()]
    return [row for _, row in reversed(rows[:HISTORY_LIMIT])], today


def _owned_attempts(cfg, running, now):
    from .runtime import valid_token

    token = running.get("token")
    if valid_token(token):
        folder = cfg.state_dir / "runs" / token
        if folder.is_symlink():
            return set()
        root = folder / "attempts"
    else:
        root = cfg.state_dir / "worker-attempts"
    keys = set()
    for path in _folders(root):
        if (path / "invocation.json").is_file():
            continue
        active = _object_file(path / "active.json")
        key = active.get("key")
        if _key(cfg, key) and _recent(now, _timestamp(active.get("startedAt"))) and pid_alive(active.get("pid")):
            keys.add(key)
    return keys


def _running(cfg, current, now):
    from .runtime import liveness_enabled, valid_token

    if current:
        started = _timestamp(current.get("started_at"))
    else:
        started = None
        with suppress(OSError, ValueError):
            started = _timestamp((cfg.state_dir / "running").read_text())
    if started is None:
        return False
    if valid_token(current.get("token")):
        with suppress(OSError, ValueError):
            if liveness_enabled(cfg):
                return True  # The guard retains ownership until a liveness check can revoke it.
    return 0 <= (now - started).total_seconds() < cfg.get("lock_stale_seconds", 10800)


def _stage_display(item, done_stages):
    delivery = item.get("delivery")
    if isinstance(delivery, str) and delivery in DELIVERY:
        return DELIVERY[delivery]
    raw_stage = item.get("stage")
    stage = raw_stage.strip().lower().replace("_", "-") if isinstance(raw_stage, str) else ""
    if delivery == "none" and (stage in DELIVERY or stage == "closed"):
        return None, safe_label(raw_stage)
    column, chip = STAGES.get(stage, (None, safe_label(raw_stage)))
    if raw_stage in done_stages and column != "done":
        return "done", "Done"
    return column, chip


def _items(cfg, queue, active):
    items = {}
    done_stages = cfg.get("reconcile", {}).get("done_stages", [])
    for key, value in sorted(queue.items()):
        if not _key(cfg, key) or not isinstance(value, dict):
            continue
        column, chip = _stage_display(value, done_stages)
        waiting = value.get("waiting")
        turn, waiting_text = None, None
        if isinstance(waiting, str) and waiting:
            turn, waiting_text = WAITS.get(waiting, (None, "Waiting"))
        if waiting_text is None and key in active:
            turn = "agent"
        step = value.get("nextStep")
        service = value.get("service")
        services = service.split(",") if isinstance(service, str) else []
        items[key] = {
            "slug": safe_label(value.get("slug")) or safe_label(key),
            "column": column,
            "chip": chip,
            "turn": turn,
            "waitingText": waiting_text,
            "service": ", ".join(part.strip() for part in services if safe_label(part.strip())) or None,
            "nextStep": step if isinstance(step, str) and step in NEXT_STEPS else None,
            "updatedAt": _iso(value.get("updatedAt")) or _iso(value.get("createdAt")),
        }
    return items


def _lesson_counts(path, now, days):
    since = now - timedelta(days=days)
    recent = 0
    counts = Counter()
    try:
        with path.open("rb") as stream:
            for line in stream:
                try:
                    value = _object(json.loads(line))
                except (ValueError, RecursionError):
                    continue
                kind = value.get("kind")
                if not isinstance(kind, str) or kind not in LESSON_KINDS:
                    continue
                counts[kind] += 1
                at = _timestamp(value.get("at"))
                if at and since <= at <= now:
                    recent += 1
    except OSError:
        pass
    return recent, counts


def _row(label, value, level=None):
    return {"label": label, "value": value, "level": level}


def _today(value, now):
    stamp = _timestamp(value)
    return stamp is not None and stamp <= now and stamp.date() == now.date()


def _judge_cost(path, now):
    for row in json_rows(path):
        if _today(row.get("at"), now):
            cost = metric_value("costUsd", _object(row.get("usage")).get("costUsd"))
            if cost is not None:
                yield cost


def _private_identifier(value):
    return PRIVATE_LABEL.search(re.sub(r"[_.]", "-", value.lower())) or PRIVATE_PROSE.search(value)


def _identifier(value):
    if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", value) and not _private_identifier(value):
        return value
    return None


def _prose(value, limit):
    if not isinstance(value, str):
        return ""
    text = "".join(char for char in unicodedata.normalize("NFKC", value)
                   if char.isspace() or unicodedata.category(char)[0] != "C")
    text = PRIVATE_PROSE.sub("[redacted]", text)
    text = re.sub(r"[A-Za-z0-9_][A-Za-z0-9_-]*",
                  lambda match: "[redacted]" if _private_identifier(match[0]) else match[0], text)
    return " ".join(text.split()).encode("utf-8")[:limit].decode("utf-8", errors="ignore")


def _judge_accuracy(path, now):
    try:
        with path.open("rb") as stream:
            last = None
            for line in stream:
                if line.strip():
                    last = line
        row = _object(json.loads(last)) if last else {}
    except (OSError, ValueError, RecursionError):
        return None
    stamp = _timestamp(row.get("at"))
    counts = ("windowDays", "minDecided", "decided", "agree")
    if (stamp is None or stamp > now
            or any(type(row.get(key)) is not int or not 0 <= row[key] <= 2**53 - 1 for key in counts)
            or row["windowDays"] <= 0 or row["agree"] > row["decided"]
            or discovery.probability(row.get("threshold")) is None
            or (row.get("rate") is not None and discovery.probability(row["rate"]) is None)
            or "rate" not in row or type(row.get("short")) is not bool or not _identifier(row.get("action"))):
        return None
    return {"at": stamp.isoformat(timespec="seconds"), **{key: row[key] for key in counts},
            **{key: row[key] for key in ("threshold", "rate", "short", "action")}}


def _judge_row(cfg, row, stamp):
    kind, key = row.get("kind"), row.get("key")
    if kind not in ("choice", "human-risk", "promotion") or not _key(cfg, key) or _private_identifier(key):
        return None
    decision = row.get("decision", row.get("verdict"))
    if not isinstance(decision, str):
        return None
    decision = LEGACY_DECISIONS.get(decision, decision)
    if decision not in JUDGE_DECISIONS:
        return None
    risk = row.get("risk")
    return {
        "at": stamp.isoformat(timespec="seconds"), "kind": kind, "key": key,
        "title": _prose(row.get("title"), 240), "decision": decision, "applied": row.get("applied") is True,
        "option": _identifier(row.get("option")), "risk": risk if risk in ("low", "high") else None,
        "confidence": discovery.probability(row.get("confidence")),
        **{key: _prose(row.get(key), 480) for key in ("against", "why", "humanNeeded")},
        "costUsd": metric_value("costUsd", row.get("costUsd", _object(row.get("usage")).get("costUsd"))),
    }


def _judge_extension(cfg, path, now, policy):
    since = now - timedelta(days=JUDGE_WINDOW_DAYS)
    stats = dict.fromkeys(("total", "decided", "applied", "escalated", "advice", "promotion"), 0)
    confidence_count, confidence_sum, cost = 0, 0, None
    reserved = {}

    def events():
        nonlocal confidence_count, confidence_sum, cost
        for index, raw in enumerate(json_rows(path)):
            stamp = _timestamp(raw.get("at"))
            row = _judge_row(cfg, raw, stamp) if stamp is not None and stamp <= now else None
            if row is None:
                continue
            event = stamp, index, row
            for kind, matches in (("applied", row["applied"]), ("escalated", row["decision"] == "escalate")):
                if matches and (kind not in reserved or event > reserved[kind]):
                    reserved[kind] = event
            if stamp >= since:
                stats["total"] += 1
                stats["decided"] += row["decision"] == "decide"
                stats["applied"] += row["applied"]
                stats["escalated"] += row["decision"] == "escalate"
                stats["advice"] += row["decision"] == "advice"
                stats["promotion"] += row["kind"] == "promotion"
                if row["confidence"] is not None:
                    confidence_count += 1
                    confidence_sum += row["confidence"]
                if row["costUsd"] is not None:
                    cost = (cost or 0) + row["costUsd"]
            yield event

    recent = nlargest(RECENT_LIMIT, events())
    required = list({event[1]: event for event in reserved.values()}.values())
    recent = nlargest(RECENT_LIMIT - len(required), (event for event in recent if event not in required))
    current = "off"
    with suppress(OSError, UnicodeError):
        current = judge.mode(cfg)
    return {
        "mode": current, "minConfidence": policy["minConfidence"], "policy": policy,
        "policyVersion": hashlib.sha256(json.dumps(policy, sort_keys=True).encode()).hexdigest()[:12],
        "policyKeys": sorted(set(judge.POLICY_TOGGLES) | set(judge.POLICY_THRESHOLDS)),
        "rulesSummary": JUDGE_RULES, "accuracy": _judge_accuracy(cfg.state_dir / "judge-accuracy.jsonl", now),
        "stats": {"windowDays": JUDGE_WINDOW_DAYS, **stats,
                  "confidenceAvg": confidence_sum / confidence_count if confidence_count else None,
                  "costUsd": metric_value("costUsd", cost)},
        "recent": [row for _, _, row in sorted(required + recent, reverse=True)],
    }


def _jira_url(value, key):
    if not key or not isinstance(value, str) or len(value) > 2048:
        return None
    try:
        parsed = urlsplit(value)
        host = parsed.hostname
        if (parsed.scheme in ("http", "https") and not parsed.username and parsed.password is None
                and host and re.fullmatch(r"[a-z0-9.-]{1,253}", host) and not _private_identifier(host)
                and parsed.path == f"/browse/{key}"):
            port = f":{parsed.port}" if parsed.port is not None else ""
            return f"{parsed.scheme}://{host}{port}/browse/{key}"
    except ValueError:
        pass
    return None


def _discovery_extension(cfg, path, now, items, *, current, policy):
    def public_label(value):
        return value if safe_label(value) and not _private_identifier(value) else None

    label = public_label(discovery.settings(cfg).get("label")) or discovery.LABEL
    rows = discovery.latest(path).values()
    visible = []

    def events():
        for index, row in enumerate(rows):
            stamp = _timestamp(row.get("at"))
            identity, status = row.get("id"), row.get("status")
            if stamp is None or stamp > now or _private_identifier(identity):
                continue
            visible.append(row)
            key = row.get("jiraKey")
            key = key if status == "filed" and _key(cfg, key) and not _private_identifier(key) else None
            if key in items:
                items[key]["origin"] = "self-discovered"
            source = row.get("source")
            yield stamp, index, {
                "id": identity, "at": stamp.isoformat(timespec="seconds"),
                "source": source if source in discovery.SOURCES else "custom", "service": public_label(row.get("service")),
                "title": _prose(row.get("title"), 240), "userImpact": _prose(row.get("userImpact"), 384),
                "confidence": discovery.probability(row.get("confidence")), "label": public_label(row.get("label")) or label,
                "status": status, "jiraKey": key, "jiraUrl": _jira_url(row.get("jiraUrl"), key),
                "todoId": _identifier(row.get("todoId")),
                "against": _prose(row.get("against"), 400), "why": _prose(row.get("why"), 400),
                "evidenceSummary": _prose(row.get("evidenceSummary"), 500),
            }

    recent = [row for _, _, row in nlargest(RECENT_LIMIT, events())]
    state = _object_file(cfg.state_dir / discovery.STATE)
    scanned = _timestamp(state.get("lastScanAt"))
    return {"enabled": current != "off", "mode": current, "label": label,
            "minConfidence": policy["ticketFilingMinConfidence"],
            "lastScanAt": scanned.isoformat(timespec="seconds") if scanned and scanned <= now else None,
            "cap": discovery.cap(visible, now.timestamp()), "recent": recent}


def _extensions(cfg, now, items):
    extensions = {}
    judge_path, discoveries_path = cfg.state_dir / "judge.jsonl", cfg.state_dir / discovery.LEDGER
    policy_path = cfg.state_dir / judge.POLICY_FILE
    has_policy = policy_path.exists()
    show_judge = has_policy or cfg.get("judge") is not None or judge_path.exists()
    show_discoveries = has_policy or cfg.get("discovery") is not None or discoveries_path.exists()
    if not (show_judge or show_discoveries):
        return extensions
    if show_discoveries:
        current, overrides = discovery.policy_snapshot(cfg, read_when_off=True)
    else:
        overrides = read_object(policy_path)
    policy = judge.load_policy(cfg, overrides=overrides)
    if show_judge:
        extensions["judge"] = _judge_extension(cfg, judge_path, now, policy)
    if show_discoveries:
        extensions["discoveries"] = _discovery_extension(cfg, discoveries_path, now, items,
                                                         current=current, policy=policy)
    discovery_rows = extensions.get("discoveries", {}).get("recent", [])
    # Judge rows fit on their own, so trimming discovery history preserves both judge outcomes.
    while len(json.dumps(extensions, ensure_ascii=False).encode("utf-8")) > EXTENSION_BUDGET:
        discovery_rows.pop()
    return extensions


def _money(values):
    return f"${sum(values):.6f}" if values else "Unknown"


def _usage_health(directory, today, now):
    costs = [row["costUsd"] for row in today]
    tokens = [row["tokens"] for row in today]
    for folder in _folders(directory / "runs"):
        path = folder / ORCHESTRATOR_RECEIPT
        if not _today(_mtime(path), now):
            continue
        row = _object_file(path)
        if not _today(row.get("startedAt"), now) or row.get("usageError") in ("awaiting-agent-end", "agent-running"):
            continue
        costs.append(unit_metric(row, "costUsd"))
        tokens.append(unit_metric(row, "tokens"))
    unknown = costs.count(None)
    measured_tokens = [count for count in tokens if count is not None]
    return {"title": "Today's inference", "rows": [
        _row("Known cost", _money([cost for cost in costs if cost is not None])),
        _row("Unknown-cost units", str(unknown), "warn" if unknown else None),
        _row("Tokens", str(sum(measured_tokens)) if measured_tokens else "Unknown"),
        _row("Judge cost", _money(list(_judge_cost(directory / "judge.jsonl", now)))),
    ]}


def _ratchet_health(cfg):
    if cfg.get("ratchet") is None:
        return []
    from .ratchet import FILENAME

    state = _object_file(cfg.state_dir / FILENAME)
    metrics = _object(_object(state.get("last")).get("metrics"))
    rows = []
    for name, metric in metrics.items():
        label = safe_label(name.replace("_", "-")) or "project-metric"
        metric = _object(metric)
        status = metric.get("status")
        value, ceiling = metric.get("value"), metric.get("ceiling")
        if status in ("ok", "regression") and type(value) in (int, float) and type(ceiling) in (int, float):
            text, level = f"{value:g} / {ceiling:g}", "bad" if status == "regression" else "ok"
        elif status == "error":
            text, level = "Measurement failed", "warn"
        else:
            text, level = "Unknown", None
        rows.append(_row(label.replace("-", " ").capitalize(), text, level))
    return [{"title": "Ratchets", "rows": rows or [_row("Status", "Uninitialized")]}]


def _monitor(scan, tick):
    rows, alerts = [], []
    sources = [(name, source) for name, source in sorted(_object(scan.get("sources")).items())
               if safe_label(name)]
    failing = any(_object(source).get("status") in ("degraded", "unavailable") for _, source in sources)
    for name, data in [("Intake", scan), *sources]:
        data = _object(data)
        status = data.get("status")
        if not isinstance(status, str) or status not in MONITOR_STATES:
            continue
        value, level = MONITOR_STATES[status]
        success = _iso(data.get("lastSuccessAt"))
        if success is not None:
            value += " · " + success
        rows.append(_row(name, value, level))
        if level != "ok" and (name != "Intake" or not failing or data.get("failureCount")):
            alerts.append({"level": level, "text": name + " monitoring " + status,
                           "since": _iso(data.get("lastErrorAt")) or tick})
    return rows or [_row("Intake", "Unknown")], alerts


def _jobs(cfg):
    records = _object_file(cfg.state_dir / MANUAL_JOBS_FILE)
    jobs = {}
    for job_id, command in manual_job_commands(cfg).items():
        row = _object(records.get(job_id))
        status = row.get("status")
        if not isinstance(status, str) or status not in MANUAL_JOB_SUMMARIES:
            status = "idle"
        summary = row.get("summary")
        # Only accept fixed status messages. Command output and ledger text can contain private data.
        if summary not in MANUAL_JOB_SUMMARIES[status]:
            summary = None
        if status == "running" and not manual_job_running(row):
            status, summary = "fail", "Job was interrupted."
        jobs[job_id] = {"runnable": command is not None, "status": status, "summary": summary,
                        "lastRunAt": _iso(row.get("lastRunAt")) if status != "idle" else None}
    return jobs


def snapshot(cfg, *, now=None, guard_failed=False):
    now = datetime.now(BOARD_TZ) if now is None else _timestamp(now)
    directory = cfg.state_dir
    guard = _object_file(directory / "guard-last.json")
    running = _object_file(directory / "running.json")
    idle = _object_file(directory / "idle.json")
    scan = _object_file(directory / "scan-state.json") or _object(guard.get("sourceHealth"))
    is_running = _running(cfg, running, now)
    active = _owned_attempts(cfg, running, now) if is_running or not running else set()
    items = _items(cfg, _object_file(directory / "queue.json"), active)
    token = running.get("token")
    runs, today = _runs(cfg, now, token if isinstance(token, str) else None)
    tick_at = _timestamp(guard.get("at"))
    tick = tick_at.isoformat(timespec="seconds") if tick_at else None
    monitors, alerts = _monitor(scan, tick)
    if guard_failed or guard.get("internalErrors"):
        since = now.isoformat(timespec="seconds") if guard_failed else tick
        alerts.append({"level": "bad", "text": "Guard check failed", "since": since})
    if running.get("livenessAlertAt"):
        alerts.append({"level": "warn", "text": "Run owner could not be confirmed",
                       "since": _iso(running["livenessAlertAt"])})
    stuck = guard.get("stuck", idle.get("stuck"))
    if isinstance(stuck, list) and stuck:
        alerts.append({"level": "warn", "text": f"{len(stuck)} unchanged runnable items", "since": tick})

    if is_running or active:
        state, text = "running", "Factory run in progress"
    elif not directory.is_dir():
        state, text = "off", "Factory state unavailable"
    else:
        state, text = "idle", "No active factory run"
    lessons, counts = _lesson_counts(directory / "lessons.jsonl", now, cfg.get("lessons", {}).get("window_days", 14))
    fixes = _object_file(directory / FIXES)
    failures = sum(run["outcome"] == "fail" for run in today)
    configured = lanes_limit(cfg)
    lanes = {
        "busy": len(active) or int(is_running),
        "total": max(LANES_MIN, configured),
        "configured": configured,
        "activeKeys": sorted(active),
        "min": LANES_MIN,
        "max": LANES_MAX,
    }
    return {
        "version": 1,
        "source": "dark-factory",
        "generatedAt": now.isoformat(timespec="seconds"),
        "status": {"state": state, "text": text, "lanes": lanes, "nextRunAt": None},
        "alerts": alerts,
        "items": items,
        "jobs": _jobs(cfg),
        **_extensions(cfg, now, items),
        "runs": runs,
        "health": [
            {"title": "Monitoring", "rows": monitors},
            {"title": "Last tick", "rows": [_row("Time", tick_at.strftime("%m-%d %H:%M") if tick_at else "Unknown")]},
            {"title": "Lessons", "rows": [
                _row("Recent", str(lessons)),
                _row("Open fixes", str(sum(_object(fix).get("state") == "open" for fix in fixes.values()))),
                *[_row(label, str(counts[kind])) for kind, label in LESSON_KINDS.items()],
            ]},
            {"title": "Today's runs", "rows": [
                _row("Work units", str(len(today))),
                _row("Failures", str(failures), "bad" if failures else None),
            ]},
            _usage_health(directory, today, now),
            *_ratchet_health(cfg),
        ],
    }


def output_path(cfg, out=None, *, manual=False):
    environment = os.environ.get("SDLC_TODO_FEED")
    configured = _object(cfg.get("board_feed")).get("out")
    value = out if out is not None else environment or configured or (DEFAULT_OUT if manual else None)
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip():
        raise ValueError("invalid board feed output")
    path = Path(value).expanduser()
    if out is None and not environment and configured and not path.is_absolute():
        return cfg.path.parent / path
    return path


def publish(cfg, out, *, guard_failed=False):
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    # Serialize read and replace so an earlier tick cannot overwrite a newer snapshot. The lock
    # file sits in the state directory: Windows cannot lock a directory handle.
    # The state writer uses a 0600 temporary file and atomic replace.
    cfg.state_dir.mkdir(parents=True, exist_ok=True)
    with (cfg.state_dir / ".board-feed.lock").open("a") as lock:
        acquire(lock)
        write_json(out, snapshot(cfg, guard_failed=guard_failed))


def publish_if_enabled(cfg, *, guard_failed=False):
    try:
        out = output_path(cfg)
        if out is not None:
            publish(cfg, out, guard_failed=guard_failed)
    except Exception:  # Optional output must never interrupt factory execution.
        with suppress(OSError):
            print("factory-board-feed: snapshot write failed", file=sys.stderr)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config")
    parser.add_argument("--out")
    args = parser.parse_args(argv)
    try:
        cfg = load_config(args.config)
        publish(cfg, output_path(cfg, args.out, manual=True))
    except Exception:
        print("factory-board-feed: snapshot write failed", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
