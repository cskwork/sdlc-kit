import contextlib
from datetime import timedelta
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import time
from unittest.mock import patch

from factory import board_feed, discovery, judge, runtime
from factory.state import append_json
from factory.locking import acquire
from support import Fixture


class BoardFeedTest(Fixture):
    def setUp(self):
        super().setUp()
        environment = patch.dict(os.environ, {"SDLC_TODO_FEED": ""})
        environment.start()
        self.addCleanup(environment.stop)
        self.now = time.time() + 1
        self.out = self.root / "board" / "feed.json"

    def snapshot(self):
        return board_feed.snapshot(self.cfg, now=self.now)

    def ledger(self, name, *rows):
        for row in rows:
            append_json(self.state / name, row)

    def test_jobs_always_exports_only_the_four_supported_ids_and_configured_flags(self):
        defaults = self.snapshot()["jobs"]
        self.assertEqual(defaults, {
            job_id: {"runnable": job_id == "worker-tick", "status": "idle", "lastRunAt": None, "summary": None}
            for job_id in ("prod-scout", "worker-tick", "ratchet", "memory")
        })
        self.cfg.data.update(discovery={"scan_cmd": ["scout", "--flag"]}, ratchet={}, dream={})
        jobs = self.snapshot()["jobs"]
        self.assertEqual(jobs, {job_id: {**row, "runnable": True} for job_id, row in defaults.items()})
        for invalid in (" ", [], [17], "'unclosed", [""], ["scout", "{cwd[bad]}"]):
            with self.subTest(scan=invalid):
                self.cfg.data["discovery"]["scan_cmd"] = invalid
                self.assertFalse(self.snapshot()["jobs"]["prod-scout"]["runnable"])

    def test_jobs_omits_private_state_and_validates_status_timestamp_and_summary(self):
        stamp = "2026-11-03T10:00:00+00:00"
        self.write("manual-jobs.json", {
            "prod-scout": {"status": "ok", "lastRunAt": stamp, "summary": "Job completed.", "pid": 123,
                           "reply": "private-reply", "command": ["/example/private-command"]},
            "worker-tick": {"status": "running", "lastRunAt": stamp, "pid": os.getpid()},
            "ratchet": {"status": "fail", "lastRunAt": "/example/private-time",
                        "summary": "Bearer example-private-token ../private.log C:\\private\\file " + "x" * 250},
            "memory": {"status": ["bad"], "lastRunAt": stamp, "summary": "private-memory"},
            "unlisted": {"status": "ok", "summary": "private-unlisted"},
        })
        jobs = self.snapshot()["jobs"]
        self.assertEqual(jobs, {
            "prod-scout": {"runnable": False, "status": "ok", "lastRunAt": "2026-11-03T19:00:00+09:00",
                           "summary": "Job completed."},
            "worker-tick": {"runnable": True, "status": "running", "lastRunAt": "2026-11-03T19:00:00+09:00",
                            "summary": None},
            "ratchet": {"runnable": False, "status": "fail", "lastRunAt": None, "summary": None},
            "memory": {"runnable": False, "status": "idle", "lastRunAt": None, "summary": None},
        })
        self.assertNotIn("private", json.dumps(jobs))

    def test_jobs_reports_a_dead_worker_as_interrupted(self):
        self.write("manual-jobs.json", {"worker-tick": {"status": "running", "pid": -1}})
        self.assertEqual(self.snapshot()["jobs"]["worker-tick"], {
            "runnable": True, "status": "fail", "lastRunAt": None, "summary": "Job was interrupted.",
        })

    def test_v1_extensions_are_optional_and_have_config_only_defaults(self):
        baseline = self.snapshot()
        self.assertEqual(baseline["version"], 1)
        self.assertNotIn("judge", baseline)
        self.assertNotIn("discoveries", baseline)
        self.cfg.data.update(judge={}, discovery={})
        payload = self.snapshot()
        self.assertRegex(payload["judge"]["policyVersion"], r"^[0-9a-f]{12}$")
        self.assertEqual(payload["judge"], {
            "policyVersion": payload["judge"]["policyVersion"],
            "policyKeys": ["devPromotion", "lowRiskChoices", "minConfidence", "stgPromotion",
                           "ticketFiling", "ticketFilingMinConfidence"],
            "mode": "off", "minConfidence": 0.8, "accuracy": None, "recent": [],
            "policy": {"ticketFiling": False, "devPromotion": True, "stgPromotion": True, "lowRiskChoices": True,
                       "minConfidence": 0.8, "ticketFilingMinConfidence": 0.9, "updatedAt": ""},
            "rulesSummary": [
                "Write the strongest counter-argument before deciding.",
                "Follow the user's past decisions on the same key (preferring more verification).",
                "Escalate product scope, security/permissions, prod data, irreversible actions, or unresolved doubts to a human.",
                "Auto-decide only when risk is low and confidence meets the configured threshold.",
            ],
            "stats": {"windowDays": 28, "total": 0, "decided": 0, "applied": 0, "escalated": 0,
                      "advice": 0, "promotion": 0, "confidenceAvg": None, "costUsd": None},
        })
        self.assertEqual(payload["discoveries"], {
            "enabled": True, "mode": "shadow", "label": "ai-self-discovered", "minConfidence": 0.9,
            "lastScanAt": None, "cap": {"daily": 1, "dailyUsed": 0, "weekly": 3, "weeklyUsed": 0}, "recent": [],
        })
        (self.state / "discovery").write_text("off\n")
        self.assertFalse(self.snapshot()["discoveries"]["enabled"])

    def test_feed_exports_effective_policy_and_thresholds(self):
        updates = {"ticketFiling": True, "devPromotion": False, "stgPromotion": False, "lowRiskChoices": False,
                   "minConfidence": 0.85, "ticketFilingMinConfidence": 0.92}
        policy = judge.save_policy(self.cfg, updates)
        self.ledger("judge.jsonl", {"at": self.now - 1, "kind": "choice", "key": "PROJ-1",
                                    "verdict": "policy-disabled", "policyKey": "lowRiskChoices"})
        with patch.dict(os.environ, FACTORY_DISCOVERY_MODE="off"):
            payload = self.snapshot()
        self.assertEqual(payload["judge"]["policy"], policy)
        self.assertEqual(payload["judge"]["minConfidence"], 0.85)
        self.assertEqual(payload["judge"]["stats"]["escalated"], 1)
        self.assertEqual(payload["discoveries"]["minConfidence"], 0.92)
        self.assertEqual(payload["discoveries"]["mode"], "off")

    def test_judge_stats_accuracy_and_newest_rows_reserve_both_outcomes(self):
        self.cfg.data["judge"] = {"mode": "shadow", "min_confidence": 0.86}
        common = {"at": self.now - 90, "kind": "choice", "key": "PROJ-1"}
        self.ledger("judge.jsonl",
                    {**common, "at": self.now - 29 * 86400, "decision": "error"},
                    {**common, "at": self.now - 80, "decision": "decide", "applied": True,
                     "title": "Review results", "risk": "low", "confidence": 0.9, "option": "opt-id",
                     "usage": {"costUsd": 0.12}, "against": "Flaky fixture", "why": "Repeat run passed"},
                    {**common, "kind": "human-risk", "verdict": "human-only", "confidence": 0.7, "costUsd": 0.08},
                    {**common, "at": self.now - 45, "kind": "promotion", "verdict": "waiting-reporter"},
                    *({**common, "at": self.now - i, "decision": "advice", "key": f"PROJ-{i + 9}"}
                      for i in range(1, 23)),
                    {**common, "at": self.now + 60, "decision": "decide"},
                    {**common, "key": "not a key", "decision": "decide"})
        with (self.state / "judge.jsonl").open("a") as stream:
            stream.write("bad json\n")
        accuracy = {"at": self.now - 20, "windowDays": 28, "minDecided": 5, "threshold": 0.8,
                    "decided": 5, "agree": 4, "rate": 0.8, "short": False, "action": "keep",
                    "extra": "internal log text"}
        self.ledger("judge-accuracy.jsonl", {**accuracy, "agree": 3}, accuracy)
        with patch.dict(os.environ, {"FACTORY_JUDGE_MODE": "shadow"}):
            judge = self.snapshot()["judge"]
        self.assertEqual((judge["mode"], judge["minConfidence"]), ("shadow", 0.86))
        self.assertEqual(judge["stats"], {
            "windowDays": 28, "total": 25, "decided": 1, "applied": 1, "escalated": 1, "advice": 22,
            "promotion": 1, "confidenceAvg": 0.8, "costUsd": 0.2,
        })
        self.assertEqual(judge["accuracy"], {**{k: v for k, v in accuracy.items() if k != "extra"},
                                             "at": board_feed._iso(accuracy["at"])})
        recent = judge["recent"]
        self.assertEqual(len(recent), 20)
        self.assertEqual([row["at"] for row in recent], sorted((row["at"] for row in recent), reverse=True))
        self.assertEqual(recent[-1]["decision"], "escalate")
        self.assertEqual(recent[-2], {
            "at": board_feed._iso(self.now - 80), "kind": "choice", "key": "PROJ-1", "title": "Review results",
            "decision": "decide", "applied": True, "option": "opt-id", "risk": "low", "confidence": 0.9,
            "against": "Flaky fixture", "why": "Repeat run passed", "humanNeeded": "", "costUsd": 0.12,
        })
        with (self.state / "judge-accuracy.jsonl").open("a") as stream:
            stream.write("bad json\n")
        self.assertIsNone(self.snapshot()["judge"]["accuracy"])

    def test_discovery_ledger_only_origin_and_latest_status(self):
        common = {"source": "loki", "service": "api", "title": "Check availability",
                  "confidence": 0.92, "userImpact": "Some users could not sign in", "against": "Short outage",
                  "why": "Repeated across regions", "evidenceSummary": "Error rate exceeded threshold"}
        self.write("queue.json", {f"PROJ-{n}": {"stage": "intent"} for n in range(1, 4)})
        self.write(discovery.STATE, {"lastScanAt": self.now - 10})
        self.ledger(discovery.LEDGER,
                    {**common, "id": "disc-1", "at": self.now - 50, "status": "pending-approval"},
                    {**common, "id": "disc-2", "at": self.now - 40, "status": "dismissed", "jiraKey": "PROJ-2"},
                    {**common, "id": "disc-1", "at": self.now - 30, "status": "filed", "jiraKey": "PROJ-1",
                     "jiraUrl": "https://example.atlassian.net/browse/PROJ-1", "todoId": "123abc"},
                    {**common, "id": "malformed-id", "at": self.now - 15, "status": "filed", "jiraKey": "PROJ-3"},
                    {**common, "id": "disc-secret", "at": self.now - 10, "status": "filed", "jiraKey": "PROJ-3"},
                    {**common, "id": "disc-3", "at": self.now + 30, "status": "filed", "jiraKey": "PROJ-3"})
        self.ledger("judge.jsonl", {"at": self.now - 20, "kind": "choice", "key": "PROJ-1", "decision": "skipped"})
        payload = self.snapshot()
        self.assertEqual(payload["judge"]["mode"], "off")
        self.assertEqual(payload["items"]["PROJ-1"]["origin"], "self-discovered")
        self.assertNotIn("origin", payload["items"]["PROJ-2"])
        self.assertNotIn("origin", payload["items"]["PROJ-3"])
        summary = payload["discoveries"]
        self.assertEqual(summary["lastScanAt"], board_feed._iso(self.now - 10))
        self.assertEqual(summary["cap"], {"daily": 1, "dailyUsed": 1, "weekly": 3, "weeklyUsed": 1})
        self.assertEqual(summary["recent"][0], {
            **common, "id": "disc-1", "at": board_feed._iso(self.now - 30), "label": "ai-self-discovered",
            "status": "filed", "jiraKey": "PROJ-1", "jiraUrl": "https://example.atlassian.net/browse/PROJ-1",
            "todoId": "123abc",
        })
        self.assertEqual(summary["recent"][1]["status"], "dismissed")
        self.assertIsNone(summary["recent"][1]["jiraKey"])

    def test_extensions_redact_and_bound_unicode_prose_and_total_bytes(self):
        sensitive = ("PRIVATE_LABEL Bearer private-bearer ghp_abcdefgh sk-abcdefgh xoxb-abcdefgh "
                     'password="sensitive phrase" api_key=hidden-value someone@example.net '
                     "Authorization: Basic Zm9vOmJhcg==\n/Users/Private Name/config\n/home/another-user/data\n"
                     "/var/lib/example/private-settings.toml\nC:\\ProgramData\\example\\credentials.txt\n")
        private_values = ("PRIVATE_LABEL", "private-bearer", "ghp_abcdefgh", "sk-abcdefgh", "xoxb-abcdefgh",
                          "sensitive phrase", "hidden-value", "someone@example.net", "Zm9vOmJhcg==",
                          "Private Name", "another-user", "private-settings.toml", "ProgramData", "credentials.txt",
                          "private queue-only note", "bad-link-user")
        self.write("queue.json", {"PROJ-1": {"note": "private queue-only note"}})
        overlong = sensitive + '한글\\"' * 300
        # Escapes are larger on the JSON wire than in the in-memory prose.
        large = '\\"' * 1500
        self.ledger("judge.jsonl",
                    *({"at": self.now - i, "kind": "choice", "key": "PROJ-1",
                       "decision": "escalate" if i == 25 else "decide", "applied": i == 24,
                       "title": overlong, "against": large, "why": large, "humanNeeded": large,
                       "option": "sk-hidden", "note": "private queue-only note"}
                      for i in range(1, 26)))
        self.ledger(discovery.LEDGER,
                    *({"at": self.now - i, "id": f"disc-{i}", "status": "filed", "jiraKey": "PROJ-1",
                       "jiraUrl": "https://bad-link-user:p@ss@example.net/browse/PROJ-1", "title": overlong,
                       "service": "private-label", "label": "ghp-hidden", "todoId": "ghp_hidden",
                       "userImpact": large, "against": large, "why": large, "evidenceSummary": overlong}
                      for i in range(1, 21)))
        payload = self.snapshot()
        judge, discoveries = payload["judge"], payload["discoveries"]
        serialized = json.dumps({"judge": judge, "discoveries": discoveries}, ensure_ascii=False)
        self.assertLessEqual(len(serialized.encode("utf-8")), 96 * 1024)
        for private in private_values:
            self.assertNotIn(private, serialized)
        self.assertEqual(len(judge["recent"]), 20)
        self.assertTrue(any(row["applied"] for row in judge["recent"]))
        self.assertTrue(any(row["decision"] == "escalate" for row in judge["recent"]))
        self.assertGreater(len(discoveries["recent"]), 0)
        self.assertLess(len(discoveries["recent"]), 20)
        self.assertIsNone(discoveries["recent"][0]["jiraUrl"])
        self.assertIsNone(discoveries["recent"][0]["service"])
        self.assertIsNone(discoveries["recent"][0]["todoId"])
        self.assertIsNone(judge["recent"][0]["option"])
        for row, limits in ((judge["recent"][0], {"title": 240, "against": 480, "why": 480, "humanNeeded": 480}),
                            (discoveries["recent"][0], {"title": 240, "userImpact": 384,
                                                       "against": 400, "why": 400, "evidenceSummary": 500})):
            for field, limit in limits.items():
                self.assertLessEqual(len(row[field].encode("utf-8")), limit)
        self.assertEqual(payload["items"]["PROJ-1"]["origin"], "self-discovered")

    def test_stage_mapping_and_unknown_stage(self):
        stages = ["intent", "asis", "plan-approved", "build", "tobe", "dev-deployed", "stg", "audit",
                  "shipped", "custom-stage", "https://private.example"]
        queue = {f"PROJ-{i}": {"stage": stage} for i, stage in enumerate(stages)}
        self.write("queue.json", queue)
        rows = self.snapshot()["items"]
        self.assertEqual([(rows[key]["column"], rows[key]["chip"]) for key in queue], [
            ("intent", "Intent"), ("plan", "Plan"), ("plan", "Plan"), ("build", "Build"),
            ("evidence", "Evidence"), ("deliver", "dev"), ("deliver", "review"), ("deliver", "review"),
            ("done", "production"), (None, "custom-stage"), (None, None),
        ])

    def test_delivery_fields_and_legacy_stages_share_the_same_mapping(self):
        stages = {
            "dev-verified": ("deliver", "dev"),
            "result-posted": ("deliver", "dev"),
            "stg-ready": ("deliver", "review"),
            "stg-merged": ("deliver", "review"),
            "audit-verified": ("deliver", "review"),
            "audit-commented": ("deliver", "review"),
            "closed": ("done", "production"),
        }
        for stage, expected in stages.items():
            with self.subTest(stage=stage):
                self.assertEqual(board_feed._stage_display({"stage": stage}, []), expected)
                if stage != "closed":
                    self.assertEqual(board_feed._stage_display({"stage": "build", "delivery": stage}, []), expected)
        self.assertEqual(board_feed._stage_display({"stage": "plan", "delivery": "shipped"}, []),
                         ("done", "production"))
        self.assertEqual(board_feed._stage_display({"stage": "closed", "delivery": "none"}, []),
                         (None, "closed"))

    def test_native_and_compatible_worker_outcomes(self):
        self.assertEqual(board_feed._outcome({"worker": {"outcome": "completed"}}), "ok")
        self.assertEqual(board_feed._outcome({"worker": {"outcome": "failed"}}), "fail")
        self.assertEqual(board_feed._outcome({"worker": {"outcome": "timeout"}}), "unknown")
        self.assertEqual(board_feed._outcome({"invocation": {"outcome": "success", "exitCode": 0}}), "ok")
        self.assertEqual(board_feed._outcome({"invocation": {"outcome": "worker-timeout", "exitCode": 124}}), "fail")

    def test_explicit_waits_take_precedence_over_active_workers(self):
        waits = ["human-risk", "stg-approval", "reporter", "env-human", "env-down", None, "custom-wait", None]
        keys = [f"PROJ-{i}" for i in range(len(waits))]
        self.write("queue.json", {key: {"stage": "build", "waiting": waiting} for key, waiting in zip(keys, waits)})
        self.write("running.json", {"token": "current", "started_at": self.now - 10, "focusKey": keys[-1]})
        for i, key in enumerate(keys):
            self.write(f"runs/current/attempts/{i}/active.json", {
                "key": key, "pid": os.getpid(), "startedAt": self.now - 10,
            })
        self.write(f"runs/current/attempts/{len(keys) - 1}/invocation.json", {"endedAt": self.now - 1})
        self.write("runs/different/attempts/1/active.json", {
            "key": keys[-1], "pid": os.getpid(), "startedAt": self.now - 10,
        })
        payload = self.snapshot()
        self.assertEqual(payload["status"]["state"], "running")
        self.assertEqual(payload["status"]["lanes"], {
            "busy": len(keys) - 1, "total": 1, "configured": 1,
            "activeKeys": keys[:-1], "min": 1, "max": 8,
        })
        self.assertEqual([payload["items"][key]["turn"] for key in keys],
                         ["you", "you", "others", "blocked", "blocked", "agent", None, None])
        self.assertEqual(payload["items"][keys[6]]["waitingText"], "Waiting")

    def test_lanes_settings_and_active_keys(self):
        path = self.state / "lanes"
        expected = {"busy": 0, "total": 1, "configured": 1, "activeKeys": [], "min": 1, "max": 8}
        self.assertEqual(self.snapshot()["status"]["lanes"], expected)
        for content, configured in [("bad\n", 1), ("-2\n", 1), ("0\n", 0), ("3\n", 3)]:
            with self.subTest(content=content):
                path.write_text(content)
                self.assertEqual(self.snapshot()["status"]["lanes"],
                                 {**expected, "configured": configured, "total": max(1, configured)})

        for key in ("PROJ-2", "bad key", "PROJ-1"):
            self.write(f"worker-attempts/{key}/active.json", {
                "key": key, "pid": os.getpid(), "startedAt": self.now - 10,
            })
        self.assertEqual(self.snapshot()["status"]["lanes"], {
            **expected, "busy": 2, "total": 3, "configured": 3, "activeKeys": ["PROJ-1", "PROJ-2"],
        })

    def test_stale_ownership_waiting_and_custom_key_do_not_look_active(self):
        self.data["key_pattern"] = r"TASK\.\d+"
        self.write("queue.json", {"TASK.42": {"stage": "build", "waiting": "reporter"}})
        self.write("running.json", {"token": "current", "started_at": self.now - 10801})
        self.write("runs/current/attempts/owned/active.json", {
            "key": "TASK.42", "pid": os.getpid(), "startedAt": self.now - 10,
        })
        payload = self.snapshot()
        self.assertEqual(payload["status"]["state"], "idle")
        self.assertEqual(payload["items"]["TASK.42"]["turn"], "others")

    def test_missing_and_malformed_optional_inputs(self):
        defaults = self.snapshot()
        self.assertEqual(defaults["version"], 1)
        self.assertEqual(defaults["source"], "dark-factory")
        self.assertTrue(defaults["generatedAt"].endswith("+09:00"))
        self.assertEqual(defaults["status"]["state"], "idle")
        self.assertIsNone(defaults["status"]["nextRunAt"])
        self.assertEqual(defaults["health"][1]["rows"][0]["value"], "Unknown")
        for name in ("queue.json", "guard-last.json", "running.json", "scan-state.json",
                     "idle.json", "lesson-decisions/fixes.json", "runs/01010101010101010101010101010101/summary.json"):
            self.write(name, {"x": 1}).write_bytes(b"\xff")
        (self.state / "lessons.jsonl").write_text(
            json.dumps({"at": self.now - 10, "kind": "infra_fail"}) + "\n[bad]\n"
        )
        payload = self.snapshot()
        self.assertEqual(payload["items"], {})
        self.assertEqual(payload["runs"], [])
        self.assertEqual(payload["alerts"], [])
        self.assertEqual(payload["health"][2]["rows"][0]["value"], "1")

    def test_monitor_counts_and_free_text_stay_out_of_snapshot(self):
        private = "Example Person /private/workspace Bearer my-secret-token"
        self.write("scan-state.json", {
            "status": "degraded", "lastErrorAt": self.now - 30, "lastError": private,
            "sources": {
                "tracker": {"status": "available", "lastSuccessAt": self.now - 10, "lastError": private},
                "build-monitor": {"status": "degraded", "lastErrorAt": self.now - 30},
                private: {"status": "unavailable"},
            },
        })
        self.write("guard-last.json", {"at": "2026-11-18T23:42:05+00:00", "internalErrors": [private]})
        self.write("idle.json", {"shouldWake": False})
        self.write("queue.json", {"PROJ-1": {"stage": "tobe", "waiting": "human-risk", "action": private,
                                          "note": private, "runSheet": private, "service": "example-api",
                                          "slug": "work-item", "nextStep": "local", "createdAt": self.now - 100},
                                  "PROJ-2": {"stage": "build", "service": private, "nextStep": private,
                                             "slug": private, "updatedAt": private}})
        self.write("lesson-decisions/fixes.json", {"private-name": {"state": "open"}, "fixed": {"state": "fixed"}})
        (self.state / "lessons.jsonl").write_text(
            json.dumps({"at": self.now - 32 * 86400, "kind": "worker_fail", "what": private}) + "\n"
        )
        payload = self.snapshot()
        self.assertEqual(payload["status"]["state"], "idle")
        self.assertEqual({alert["level"] for alert in payload["alerts"]}, {"bad", "warn"})
        self.assertEqual(payload["alerts"][0], {
            "level": "warn", "text": "build-monitor monitoring degraded", "since": board_feed._iso(self.now - 30),
        })
        self.assertEqual(payload["alerts"][1]["since"], "2026-11-19T08:42:05+09:00")
        self.assertEqual(payload["health"][1]["rows"][0]["value"], "11-19 08:42")
        self.assertEqual(payload["health"][0]["rows"], [
            {"label": "Intake", "value": "Degraded", "level": "warn"},
            {"label": "build-monitor", "value": "Degraded", "level": "warn"},
            {"label": "tracker", "value": "Available · " + board_feed._iso(self.now - 10), "level": "ok"},
        ])
        self.assertEqual(payload["health"][2]["rows"][1]["value"], "1")
        self.assertIn({"label": "Worker failure", "value": "1", "level": None}, payload["health"][2]["rows"])
        self.assertEqual(payload["items"]["PROJ-1"]["nextStep"], "local")
        self.assertEqual(payload["items"]["PROJ-1"]["service"], "example-api")
        self.assertTrue(payload["items"]["PROJ-1"]["updatedAt"].endswith("+09:00"))
        self.assertIsNone(payload["items"]["PROJ-2"]["nextStep"])
        for hidden in ("Example Person", "/private/workspace", "my-secret-token", "private-name"):
            self.assertNotIn(hidden, json.dumps(payload))

    def test_recent_summaries_filter_mtime_and_unit_start(self):
        last_week = self.now - timedelta(days=7, seconds=1).total_seconds()
        before_midnight = board_feed._timestamp(self.now).replace(hour=0, minute=0, second=0, microsecond=0)
        today = (self.now + before_midnight.timestamp()) / 2
        common = {"key": "PROJ-1", "unit": "private /path", "endedAt": today, "stage": "built"}
        good = {**common, "startedAt": today, "invocation": {"outcome": "success", "exitCode": 0}}
        fail = {**common, "startedAt": today - 1, "invocation": {"outcome": "worker-launch-failed", "exitCode": 2}}
        unknown = {**common, "startedAt": today - 2}
        newest = self.write("runs/01010101010101010101010101010101/summary.json", {
            "units": [fail, good, unknown, {**common, "startedAt": last_week},
                      {**common, "startedAt": "invalid"}, None],
        })
        os.utime(newest, (today, today))
        old = self.write("runs/00000000000000000000000000000000/summary.json", {"units": [good]})
        os.utime(old, (last_week, last_week))
        other = self.write("runs/other/summary.json", {"units": [good]})
        with patch.object(board_feed, "_object_file", wraps=board_feed._object_file) as read:
            payload = self.snapshot()
        requested = [call.args[0] for call in read.call_args_list]
        self.assertNotIn(old, requested)
        self.assertNotIn(other, requested)
        self.assertEqual([run["outcome"] for run in payload["runs"]], ["unknown", "fail", "ok"])
        self.assertEqual([run["label"] for run in payload["runs"]], ["Build"] * 3)
        self.assertEqual(payload["health"][3]["rows"][0]["value"],
                         str(sum(run["startedAt"][:10] == payload["generatedAt"][:10] for run in payload["runs"])))

    def test_history_read_and_output_are_capped(self):
        root = self.state / "runs"
        folders = [root / str(i) for i in range(302)]

        def modified(path):
            return self.now - 1000 + int(path.parent.name)

        def contents(path):
            self.assertEqual(path.name, "summary.json")
            started = modified(path)
            return {"units": [
                {"key": "PROJ-1", "startedAt": started, "endedAt": started + 1},
                {"key": "PROJ-2", "startedAt": started - 0.5, "endedAt": started + 1},
            ]}

        with (patch.object(runtime, "run_folder", return_value=True),
              patch.object(board_feed, "_folders", return_value=folders),
              patch.object(board_feed, "_mtime", side_effect=modified),
              patch.object(board_feed, "_object_file", side_effect=contents) as read):
            runs, _ = board_feed._runs(self.cfg, board_feed._timestamp(self.now))
        self.assertEqual(sum(call.args[0].name == "summary.json" for call in read.call_args_list), 300)
        self.assertEqual(len(runs), 300)
        self.assertEqual(runs[0]["startedAt"], board_feed._iso(self.now - 848.5))
        self.assertEqual(runs[-1]["startedAt"], board_feed._iso(self.now - 699))

    def test_atomic_private_write_and_failed_replace_preserves_previous_data(self):
        self.out.parent.mkdir()
        self.out.write_text('{"old": true}')
        self.out.chmod(0o644)
        snapshot = board_feed.snapshot

        def locked_snapshot(*args, **kwargs):
            with (self.state / ".board-feed.lock").open("a") as lock, self.assertRaises(BlockingIOError):
                acquire(lock, blocking=False)
            return snapshot(*args, **kwargs)

        with patch.object(board_feed, "snapshot", side_effect=locked_snapshot):
            board_feed.publish(self.cfg, self.out)
        previous = self.out.read_bytes()
        self.assertEqual(json.loads(previous)["version"], 1)
        self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o600)
        with patch("factory.state.os.replace", side_effect=OSError("sensitive path")), self.assertRaises(OSError):
            board_feed.publish(self.cfg, self.out)
        self.assertEqual(self.out.read_bytes(), previous)
        self.assertEqual(list(self.out.parent.iterdir()), [self.out])

    def test_cli_precedence_and_default(self):
        self.data["board_feed"] = {"out": "configured/feed.json"}
        configured = self.root / "configured" / "feed.json"
        environment = self.root / "environment" / "feed.json"
        self.assertEqual(board_feed.output_path(self.cfg), configured)
        self.save_config()
        args = ["--config", str(self.config)]
        with patch.dict(os.environ, {"SDLC_TODO_FEED": str(environment)}):
            self.assertEqual(board_feed.main(args), 0)
            self.assertEqual(board_feed.main([*args, "--out", str(self.out)]), 0)
        self.assertTrue(environment.is_file())
        self.assertTrue(self.out.is_file())
        self.assertFalse(configured.exists())
        del self.data["board_feed"]
        self.save_config()
        with patch.object(board_feed, "publish") as writer:
            self.assertEqual(board_feed.main(args), 0)
        self.assertEqual(writer.call_args.args[1], Path("~/.sdlc/todo-feed.json").expanduser())

    def test_guard_outcomes_and_finalized_run_publish_outside_guard_lock(self):
        self.data["board_feed"] = {"out": str(self.out)}
        self.write("queue.json", {"PROJ-1": {"stage": "build"}})
        lock_path = self.state / ".guard.lock"
        publish = board_feed.publish

        def unlocked(*args, **kwargs):
            with lock_path.open("a") as stream:
                acquire(stream, blocking=False)
            return publish(*args, **kwargs)

        with patch.object(board_feed, "publish", side_effect=unlocked) as writer:
            _, run = runtime.guard(self.cfg, manual=True)
            first = json.loads(self.out.read_text())
            self.assertIsNone(first["items"]["PROJ-1"]["turn"])
            duplicate, next_run = runtime.guard(self.cfg)
            self.assertIn("duplicate (running)", duplicate)
            self.assertIsNone(next_run)
            runtime.guard(self.cfg, release=True, force=True)
            self.assertEqual(json.loads(self.out.read_text())["status"]["state"], "idle")
            self.write("last-wake.json", {"at": time.time()})
            duplicate, next_run = runtime.guard(self.cfg)
            self.assertIn("duplicate (window)", duplicate)
            self.assertIsNone(next_run)
            _, next_run = runtime.guard(self.cfg, manual=True)
            runtime.release_run(self.cfg, next_run, retry=True, unlaunched=True)
            self.assertEqual(json.loads(self.out.read_text())["status"]["state"], "idle")
            self.assertEqual(writer.call_count, 6)
        self.assertIsInstance(run, dict)

    def test_guard_preserves_return_and_error_when_feed_write_fails(self):
        with patch.object(board_feed, "publish") as writer:
            runtime.guard(self.cfg, manual=True)
        writer.assert_not_called()
        self.data["board_feed"] = {"out": str(self.out)}
        stderr = io.StringIO()
        with patch.object(board_feed, "publish", side_effect=OSError("/private/token")), contextlib.redirect_stderr(stderr):
            duplicate, run = runtime.guard(self.cfg)
            self.assertIn("duplicate (running)", duplicate)
            self.assertIsNone(run)
        self.assertEqual(stderr.getvalue(), "factory-board-feed: snapshot write failed\n")
        with patch.object(runtime, "_guard", side_effect=ValueError("native guard failure")):
            with self.assertRaisesRegex(ValueError, "native guard failure"):
                runtime.guard(self.cfg)
        self.assertIn("Guard check failed", self.out.read_text())

    def test_worker_active_marker_is_visible_only_during_owned_attempt(self):
        self.write("queue.json", {"PROJ-1": {"stage": "build"}})
        _, run = runtime.guard(self.cfg, manual=True)
        brief = self.root / "brief.md"
        brief.write_text("Implement the change.")
        result = json.dumps({"status": "done", "summary": "done", "key": "PROJ-1", "stage": "built",
                             "waiting": None, "artifacts": [], "checks": []})

        def during_attempt(command, **kwargs):
            payload = board_feed.snapshot(self.cfg)
            self.assertEqual(payload["items"]["PROJ-1"]["turn"], "agent")
            return subprocess.CompletedProcess(command, 0, stdout=result, stderr="")

        with patch("factory.runtime.subprocess.run", side_effect=during_attempt), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(runtime.worker(self.cfg, "builder", "Build", brief, token=run["token"], key="PROJ-1"), 0)
        self.assertIsNone(board_feed.snapshot(self.cfg)["items"]["PROJ-1"]["turn"])
        attempts = self.state / "runs" / run["token"] / "attempts"
        self.assertEqual(len(list(attempts.glob("*/invocation.json"))), 1)
        self.assertEqual(list(attempts.glob("*/active.json")), [])
