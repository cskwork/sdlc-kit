"""Apply local discovery policy to candidates supplied by a project adapter."""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from uuid import uuid4

from . import judge
from .config import load_config
from .drain import epoch, iso
from .state import append_json, json_rows, locked, read_object, write_json

LEDGER = "discoveries.jsonl"
STATE = "discovery-state.json"
MODES = ("off", "shadow", "on")
SOURCES = ("loki", "airflow", "correlated", "custom")
STATUSES = ("pending-approval", "filed", "dismissed", "duplicate", "blocked")
LABEL = "ai-self-discovered"
DAILY_CAP = 1
WEEKLY_CAP = 3
DAY = 86400
CARD_TIMEOUT = 5 * 60  # add, up to three notes, and wait
TEXT_FIELDS = ("title", "userImpact", "against", "why", "evidenceSummary")


def settings(cfg):
    return cfg.get("discovery", {})


def local_mode(cfg):
    """Read the local discovery switch, failing closed if it cannot be read."""
    try:
        return (cfg.state_dir / "discovery").read_text().strip().lower()
    except FileNotFoundError:
        return None
    except (OSError, UnicodeError):
        return "off"


def _mode_switches(cfg):
    if (forced := os.environ.get("FACTORY_DISCOVERY_MODE")) is not None:
        forced = forced.strip().lower()
        return (forced if forced in MODES else "off"), None
    local = local_mode(cfg)
    return ("off" if local == "off" else None), local


def _configured_mode(cfg, local, overrides):
    if "ticketFiling" in overrides:
        return "on" if judge.load_policy(cfg, overrides=overrides)["ticketFiling"] else "shadow"
    value = local if local is not None else settings(cfg).get("mode", "shadow")
    return value if value in MODES else "off"


def mode(cfg):
    """Environment > local off > explicit ticketFiling policy > local switch > TOML > shadow."""
    forced, local = _mode_switches(cfg)
    if forced is not None:
        return forced
    stored = read_object(cfg.state_dir / judge.POLICY_FILE)
    return _configured_mode(cfg, local, stored)


def probability(value):
    return value if type(value) in (int, float) and 0 <= value <= 1 else None


def min_confidence(cfg, *, overrides=None):
    return judge.load_policy(cfg, overrides=overrides)["ticketFilingMinConfidence"]


def policy_snapshot(cfg, *, read_when_off=False):
    """Capture discovery mode and the Judge overrides used to resolve it."""
    forced, local = _mode_switches(cfg)
    if forced == "off" and not read_when_off:
        return "off", None
    # Read the local switch first. Inbox replies write the policy before mirroring the switch.
    # Use the same policy snapshot to choose the filing mode and check the threshold.
    overrides = read_object(cfg.state_dir / judge.POLICY_FILE)
    return forced or _configured_mode(cfg, local, overrides), overrides


def valid_id(identity):
    return isinstance(identity, str) and re.fullmatch(r"disc-[A-Za-z0-9][A-Za-z0-9_-]{0,63}", identity) is not None


def latest(path, *, strict=False):
    rows = {}
    for row in json_rows(path, strict=strict):
        identity = row.get("id")
        if not valid_id(identity) or row.get("status") not in STATUSES or _stamp(row.get("at")) is None:
            if strict:
                raise ValueError("invalid discovery ledger event")
            continue
        rows[identity] = row
    return rows


def _stamp(value):
    try:
        return epoch(value)
    except (ValueError, OverflowError, OSError):
        return None


def _reserved(row):
    return row.get("status") in ("pending-approval", "filed") or row.get("reserved") is True


def _cooldown(previous, row, now):
    if previous.get("fingerprint") != row.get("fingerprint") or not row.get("fingerprint"):
        return False
    stamp = _stamp(previous.get("reservedUntil", previous.get("at")))
    return stamp is not None and now - 14 * DAY < stamp


def cap(rows, now, *, include_future=False):
    """Count filed tickets and outstanding reservations using a UTC day and rolling week."""
    daily = weekly = 0
    for row in rows:
        stamp = _stamp(row.get("at"))
        if stamp is not None and stamp <= now:
            deadline = _stamp(row.get("reservedUntil"))
            if deadline is not None:
                # An interrupted call may have completed any time before its deadline.
                stamp = max(stamp, min(deadline, now))
        if stamp is not None and include_future:
            # A clock rollback cannot release an existing reservation early.
            stamp = min(stamp, now)
        if _reserved(row) and stamp is not None and now - 7 * DAY < stamp <= now:
            weekly += 1
            daily += stamp // DAY == now // DAY
    return {"daily": DAILY_CAP, "dailyUsed": daily, "weekly": WEEKLY_CAP, "weeklyUsed": weekly}


def _limit(rows, now):
    counts = cap(rows, now, include_future=True)
    if counts["dailyUsed"] >= DAILY_CAP:
        return "daily-cap"
    if counts["weeklyUsed"] >= WEEKLY_CAP:
        return "weekly-cap"
    return None


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def _evidence_gate(cfg, row, *, overrides):
    if not all(_text(row.get(field)) for field in ("title", "userImpact", "against")):
        return "missing-evidence"
    confidence = probability(row.get("confidence"))
    if confidence is None or confidence < min_confidence(cfg, overrides=overrides):
        return "low-confidence"
    return None


def _record(cfg, row, status, **fields):
    result = {**row, "status": status, **fields}
    append_json(cfg.state_dir / LEDGER, result, mode=0o600)
    return result


def _card(cfg, row):
    from .decision_inbox import line, todo_cli

    title = line(f"[discovery {row['id']}] {row['title']}", 200)
    item = todo_cli(["add", title, "--project", str(cfg.project_root), "--by", "factory"])
    for label, field in (("User impact", "userImpact"), ("Counter-argument", "against"), ("Reason", "why")):
        if row[field]:
            todo_cli(["note", item, line(f"{label}: {row[field]}")])
    todo_cli(["wait", item, f"Review this discovery and approve or dismiss {row['id']} with the factory CLI."])
    return item


def _file(cfg, row):
    command = cfg.command(settings(cfg)["file_cmd"], id=row["id"], label=row["label"])
    result = subprocess.run(command, input=json.dumps(row), capture_output=True, text=True, cwd=cfg.project_root,
                            timeout=cfg.get("command_timeout_seconds", 300), check=True)
    return json.loads(result.stdout)


def _submit(cfg, row, operation, callback, clock):
    # Persist the reservation before crossing a side-effect boundary. A crash or uncertain
    # failure consumes its cap/cooldown so a retry cannot silently file a second ticket.
    started = epoch(row["at"])
    timeout = CARD_TIMEOUT if operation == "card" else cfg.get("command_timeout_seconds", 300)
    _record(cfg, row, "blocked", reserved=True, reason=f"{operation}-in-progress",
            reservedUntil=iso(started + timeout))
    try:
        result = callback(cfg, row)
        if operation == "card":
            if not _text(result):
                raise ValueError("missing to-do id")
            status, fields = "pending-approval", {"todoId": result}
        else:
            if not isinstance(result, dict) or not cfg.valid_key(result.get("jiraKey")):
                raise ValueError("invalid filed ticket key")
            status, fields = "filed", {"jiraKey": result["jiraKey"], "jiraUrl": _text(result.get("jiraUrl")) or None}
    except Exception:
        status, fields = "blocked", {"reserved": True, "reason": f"{operation}-failed"}
    # A slow adapter may create the ticket after midnight. Charge its final event
    # to the completion day, including when the result could not be confirmed.
    finished_at = iso(max(started, clock()))
    return _record(cfg, row, status, at=finished_at, **fields)


def evaluate_candidate(cfg, candidate, *, now=None, create_card=None, file_ticket=None):
    """Evaluate one adapter object and return the recorded event. Hooks take (cfg, row)."""
    if not isinstance(candidate, dict):
        raise ValueError("candidate must be an object")
    row = {field: _text(candidate.get(field)) for field in TEXT_FIELDS}
    source = candidate.get("source", "custom")
    row.update(id="disc-" + uuid4().hex, source=source if source in SOURCES else "custom",
               service=_text(candidate.get("service")), confidence=probability(candidate.get("confidence")),
               label=settings(cfg).get("label", LABEL), jiraKey=None, jiraUrl=None, todoId=None)
    fingerprint = _text(candidate.get("fingerprint")) or "\0".join(
        " ".join(row[field].casefold().split()) for field in ("source", "service", "title"))
    row["fingerprint"] = hashlib.sha256(fingerprint.encode()).hexdigest()
    clock = time.time if now is None else lambda: epoch(now)
    with locked(cfg.state_dir / ".discovery.lock"):
        started = clock()
        row["at"] = iso(started)
        current, overrides = policy_snapshot(cfg)
        write_json(cfg.state_dir / STATE, {"lastScanAt": row["at"]})
        if current == "off":
            return _record(cfg, row, "blocked", reason="discovery-off")
        if reason := _evidence_gate(cfg, row, overrides=overrides):
            return _record(cfg, row, "blocked", reason=reason)
        rows = latest(cfg.state_dir / LEDGER, strict=True).values()
        if any((_reserved(previous) or previous.get("status") == "dismissed") and _cooldown(previous, row, started)
               for previous in rows):
            return _record(cfg, row, "duplicate", reason="fingerprint-cooldown")
        if reason := _limit(rows, started):
            return _record(cfg, row, "blocked", reason=reason)
        if current == "shadow":
            return _submit(cfg, row, "card", create_card or _card, clock)
        if file_ticket is None and not settings(cfg).get("file_cmd"):
            return _record(cfg, row, "blocked", reason="filing-hook-unconfigured")
        return _submit(cfg, row, "filing", file_ticket or _file, clock)


def resolve_candidate(cfg, identity, *, approve, now=None, file_ticket=None, close_card=None):
    """Resolve a shadow card after an explicit human decision."""
    clock = time.time if now is None else lambda: epoch(now)
    with locked(cfg.state_dir / ".discovery.lock"):
        started = clock()
        rows = latest(cfg.state_dir / LEDGER, strict=True)
        row = rows.pop(identity, {})
        if row.get("status") != "pending-approval":
            raise ValueError("discovery is not pending approval")
        if approve:
            current, overrides = policy_snapshot(cfg)
            if current == "off":
                raise ValueError("discovery is off")
            if reason := _evidence_gate(cfg, row, overrides=overrides):
                raise ValueError(reason)
            if any((previous.get("status") == "filed" or previous.get("reserved") is True)
                   and _cooldown(previous, row, started) for previous in rows.values()):
                raise ValueError("fingerprint-cooldown")
            if reason := _limit(rows.values(), started):
                raise ValueError(reason)
            if file_ticket is None and not settings(cfg).get("file_cmd"):
                raise ValueError("filing hook is unconfigured")
            result = _submit(cfg, {**row, "at": iso(started)}, "filing", file_ticket or _file, clock)
        else:
            result = _record(cfg, row, "dismissed", at=iso(started))
        if close_card and result["status"] in ("filed", "dismissed") and row.get("todoId"):
            close_card(row["todoId"], result["status"])
        return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config")
    parser.add_argument("command", choices=("mode", "evaluate", "approve", "dismiss"))
    parser.add_argument("id", nargs="?")
    args = parser.parse_args(argv)
    cfg = load_config(args.config)
    if args.command == "mode":
        print(mode(cfg))
        return 0
    if args.command == "evaluate":
        result = evaluate_candidate(cfg, json.load(sys.stdin))
    else:
        if not args.id:
            parser.error("approve and dismiss require a discovery id")
        from .decision_inbox import todo_cli

        def close_card(item, status):
            try:
                todo_cli(["done", item, f"Discovery {status}."])
            except (RuntimeError, OSError, subprocess.SubprocessError):
                print("discovery: result recorded, but the to-do card could not be closed", file=sys.stderr)

        try:
            result = resolve_candidate(cfg, args.id, approve=args.command == "approve", close_card=close_card)
        except ValueError as error:
            parser.error(str(error))
    # The local ledger retains evidence. Command output only identifies the outcome.
    print(json.dumps({key: result[key] for key in ("id", "status", "jiraKey", "todoId")}))
    return 1 if result["status"] == "blocked" else 0


if __name__ == "__main__":
    raise SystemExit(main())
