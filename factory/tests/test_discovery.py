from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import os
import stat
import subprocess
import sys
import unittest
from unittest.mock import Mock, patch

from factory import board_feed, discovery, judge
from factory.config import Config
from factory.state import append_json, json_rows
from support import Fixture, ROOT


class DiscoveryTest(Fixture):
    def setUp(self):
        super().setUp()
        env = patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("FACTORY_DISCOVERY_MODE", None)
        self.now = datetime(2026, 11, 20, 12, tzinfo=timezone.utc).timestamp()
        self.card = Mock(return_value="abcdef")
        self.file = Mock(return_value={"jiraKey": "PROJ-123", "jiraUrl": "https://example.atlassian.net/browse/PROJ-123"})
        self.base = {"source": "correlated", "service": "api", "title": "Sign-in errors",
                     "confidence": 0.9, "userImpact": "Users could not sign in",
                     "against": "Might be a short spike", "evidenceSummary": "Errors lasted ten minutes"}

    def evaluate(self, *, now=None, **candidate):
        return discovery.evaluate_candidate(self.cfg, {**self.base, **candidate},
                                            now=self.now if now is None else now,
                                            create_card=self.card, file_ticket=self.file)

    def events(self):
        return list(json_rows(self.state / discovery.LEDGER))

    def test_mode_default_override_and_invalid_switch(self):
        self.assertEqual(discovery.mode(self.cfg), "shadow")
        self.cfg.data["discovery"] = {"mode": "on"}
        self.assertEqual(discovery.mode(self.cfg), "on")
        switch = self.state / "discovery"
        switch.write_text("shadow\n")
        self.assertEqual(discovery.mode(self.cfg), "shadow")
        for value in ("OFF", "", "invalid"):
            switch.write_text(value)
            self.assertEqual(discovery.mode(self.cfg), "off")
        row = self.evaluate()
        self.assertEqual((row["status"], row["reason"]), ("blocked", "discovery-off"))
        self.card.assert_not_called()
        self.file.assert_not_called()

    def test_mode_precedence_including_partial_policy_and_explicit_off(self):
        self.cfg.data["discovery"] = {"mode": "on"}
        switch = self.state / "discovery"
        judge.save_policy(self.cfg, {"minConfidence": 0.85})
        self.assertEqual(discovery.mode(self.cfg), "on")
        switch.write_text("shadow\n")
        self.assertEqual(discovery.mode(self.cfg), "shadow")
        judge.save_policy(self.cfg, {"ticketFiling": True})
        self.assertEqual(discovery.mode(self.cfg), "on")
        switch.write_text("on\n")
        judge.save_policy(self.cfg, {"ticketFiling": False})
        self.assertEqual(discovery.mode(self.cfg), "shadow")
        switch.write_text("off\n")
        judge.save_policy(self.cfg, {"ticketFiling": True})
        self.assertEqual(discovery.mode(self.cfg), "off")
        for forced, expected in (("on", "on"), ("shadow", "shadow"), ("off", "off"), ("invalid", "off")):
            with self.subTest(forced=forced), patch.dict(os.environ, FACTORY_DISCOVERY_MODE=forced):
                self.assertEqual(discovery.mode(self.cfg), expected)

    def test_ticket_filing_toggle_and_threshold_control_actual_discovery(self):
        judge.save_policy(self.cfg, {"ticketFiling": False, "ticketFilingMinConfidence": 0.80})
        self.assertEqual(self.evaluate(confidence=0.84)["status"], "pending-approval")
        self.file.assert_not_called()
        judge.save_policy(self.cfg, {"ticketFiling": True, "ticketFilingMinConfidence": 0.85})
        self.assertEqual(self.evaluate(confidence=0.84, title="New issue")["reason"], "low-confidence")
        self.assertEqual(self.evaluate(confidence=0.85, title="New issue", now=self.now + discovery.DAY)["status"], "filed")
        self.card.assert_called_once()
        self.file.assert_called_once()

    def test_mode_and_threshold_use_one_policy_snapshot(self):
        judge.save_policy(self.cfg, {"ticketFiling": True, "ticketFilingMinConfidence": 0.95})
        read = discovery.read_object

        def switch_after_read(path):
            stored = read(path)
            judge.save_policy(self.cfg, {"ticketFiling": False, "ticketFilingMinConfidence": 0.60})
            return stored

        with patch.object(discovery, "read_object", side_effect=switch_after_read):
            self.assertEqual(self.evaluate(confidence=0.70)["reason"], "low-confidence")
        self.assertEqual(self.evaluate(confidence=0.70)["status"], "pending-approval")
        self.file.assert_not_called()

    def test_first_filing_override_cannot_mix_new_switch_with_old_threshold(self):
        switch = self.state / "discovery"
        switch.write_text("shadow\n")
        judge.save_policy(self.cfg, {"ticketFilingMinConfidence": 0.60})
        read = discovery.read_object

        def switch_after_read(path):
            stored = read(path)
            judge.save_policy(self.cfg, {"ticketFiling": True, "ticketFilingMinConfidence": 0.95})
            switch.write_text("on\n")
            return stored

        with patch.object(discovery, "read_object", side_effect=switch_after_read):
            self.assertEqual(self.evaluate(confidence=0.70)["status"], "pending-approval")
        self.assertEqual(self.evaluate(confidence=0.70)["reason"], "low-confidence")
        self.file.assert_not_called()

    def test_gates_fail_closed_without_consuming_a_reservation(self):
        cases = [
            ({"confidence": 0.899}, "low-confidence"),
            ({"confidence": True}, "low-confidence"),
            ({"confidence": float("nan")}, "low-confidence"),
            ({"userImpact": " \n"}, "missing-evidence"),
            ({"against": ""}, "missing-evidence"),
            ({"title": None}, "missing-evidence"),
        ]
        for candidate, reason in cases:
            with self.subTest(candidate=candidate):
                row = self.evaluate(**candidate)
                self.assertEqual((row["status"], row["reason"]), ("blocked", reason))
        self.card.assert_not_called()
        self.file.assert_not_called()
        self.assertEqual(self.evaluate()["status"], "pending-approval")

    def test_config_accepts_stricter_threshold_and_rejects_invalid_settings(self):
        self.cfg.data["discovery"] = {"min_confidence": 0.95, "label": "alert-found"}
        self.assertEqual(self.evaluate(confidence=0.94)["reason"], "low-confidence")
        self.assertEqual(self.evaluate(confidence=0.95)["label"], "alert-found")
        for settings in ({"min_confidence": 0.89}, {"mode": "unknown"}, {"file_cmd": []}, {"label": 3}):
            with self.subTest(settings=settings), self.assertRaisesRegex(ValueError, "discovery settings"):
                Config({"discovery": settings}, self.cfg.path)

    def test_legacy_full_confidence_gate_stays_strict(self):
        self.cfg.data["discovery"] = {"mode": "on", "min_confidence": 1.0}
        self.assertEqual(self.evaluate(confidence=0.99)["reason"], "low-confidence")
        self.file.assert_not_called()

    def test_shadow_card_reserves_capacity_and_approval_updates_same_discovery(self):
        pending = self.evaluate()
        self.assertEqual((pending["status"], pending["todoId"], pending["jiraKey"]),
                         ("pending-approval", "abcdef", None))
        self.assertEqual(self.evaluate(title="Different report")["reason"], "daily-cap")
        self.card.assert_called_once()
        self.file.assert_not_called()
        close = Mock()
        filed = discovery.resolve_candidate(self.cfg, pending["id"], approve=True, now=self.now + 1,
                                            file_ticket=self.file, close_card=close)
        self.assertEqual((filed["id"], filed["status"], filed["jiraKey"]), (pending["id"], "filed", "PROJ-123"))
        self.assertEqual(discovery.latest(self.state / discovery.LEDGER)[filed["id"]], filed)
        with self.assertRaisesRegex(ValueError, "not pending"):
            discovery.resolve_candidate(self.cfg, pending["id"], approve=True, now=self.now + 2, file_ticket=self.file)
        self.file.assert_called_once()
        close.assert_called_once_with("abcdef", "filed")
        self.assertEqual([row["status"] for row in self.events() if row["id"] == pending["id"]],
                         ["blocked", "pending-approval", "blocked", "filed"])
        self.assertEqual(json.loads((self.state / discovery.STATE).read_text()), {"lastScanAt": pending["at"]})
        summary = board_feed.snapshot(self.cfg, now=self.now + 2)["discoveries"]
        self.assertEqual(summary["recent"][0]["id"], filed["id"])
        self.assertEqual(summary["cap"]["dailyUsed"], 1)

    def test_dismissal_releases_cap_and_keeps_fingerprint_cooldown(self):
        row = self.evaluate(fingerprint="same issue")
        closed = Mock()
        result = discovery.resolve_candidate(self.cfg, row["id"], approve=False, now=self.now, close_card=closed)
        self.assertEqual(result["status"], "dismissed")
        closed.assert_called_once_with("abcdef", "dismissed")
        self.assertEqual(self.evaluate(title="Renamed issue", fingerprint="same issue")["status"], "duplicate")
        self.assertEqual(self.evaluate(title="Another issue")["status"], "pending-approval")
        self.file.assert_not_called()

    @unittest.skipIf(os.name == "nt", "Unix file modes only")
    def test_raw_evidence_ledger_is_created_owner_only(self):
        self.evaluate()
        self.assertEqual(stat.S_IMODE((self.state / discovery.LEDGER).stat().st_mode), 0o600)

    def test_utc_day_rolling_week_and_fingerprint_boundary(self):
        self.cfg.data["discovery"] = {"mode": "on"}
        day = discovery.DAY
        self.assertEqual(self.evaluate()["status"], "filed")
        self.assertEqual(self.evaluate(title="Other title", now=self.now + 1)["reason"], "daily-cap")
        self.assertEqual(self.evaluate(title="  SIGN-IN  errors ", now=self.now + day)["status"], "duplicate")
        for index, at in enumerate((self.now + day / 2, self.now + 2 * day)):
            self.assertEqual(self.evaluate(title=f"Different issue {index}", now=at)["status"], "filed")
        self.assertEqual(self.evaluate(title="Fourth issue", now=self.now + 7 * day - 1)["reason"], "weekly-cap")
        self.assertEqual(self.evaluate(title="Fourth issue", now=self.now + 7 * day)["status"], "filed")
        self.assertEqual(self.evaluate(now=self.now + 14 * day - 1)["status"], "duplicate")
        self.assertEqual(self.evaluate(now=self.now + 14 * day)["status"], "filed")
        self.card.assert_not_called()
        self.assertEqual(self.file.call_count, 5)

    def test_on_without_hook_is_blocked_without_spending_cap(self):
        self.cfg.data["discovery"] = {"mode": "on"}
        row = discovery.evaluate_candidate(self.cfg, self.base, now=self.now)
        self.assertEqual((row["status"], row["reason"]), ("blocked", "filing-hook-unconfigured"))
        self.assertEqual(self.evaluate()["status"], "filed")

    def test_uncertain_result_persists_a_reservation_and_prevents_duplicate(self):
        self.cfg.data["discovery"] = {"mode": "on"}
        self.file.side_effect = RuntimeError("private adapter output")
        result = self.evaluate()
        self.assertEqual((result["status"], result["reason"], result["reserved"]),
                         ("blocked", "filing-failed", True))
        self.assertNotIn("private adapter output", json.dumps(self.events()))
        self.assertEqual(self.evaluate()["status"], "duplicate")
        self.assertEqual(self.evaluate(title="Unrelated")["reason"], "daily-cap")
        self.file.assert_called_once()

    def test_parallel_evaluations_cannot_spend_the_same_reservation(self):
        self.cfg.data["discovery"] = {"mode": "on"}
        with ThreadPoolExecutor(max_workers=2) as pool:
            rows = list(pool.map(lambda n: self.evaluate(title=f"Issue {n}"), range(2)))
        self.assertEqual({row["status"] for row in rows}, {"filed", "blocked"})
        self.file.assert_called_once()

    def test_clock_rollback_does_not_bypass_caps_or_cooldown(self):
        self.cfg.data["discovery"] = {"mode": "on"}
        self.assertEqual(self.evaluate(now=self.now + 60)["status"], "filed")
        self.assertEqual(self.evaluate()["status"], "duplicate")
        self.assertEqual(self.evaluate(title="Other issue")["reason"], "daily-cap")
        self.file.assert_called_once()

    def test_filing_that_crosses_midnight_charges_the_completion_day(self):
        midnight = self.now + discovery.DAY / 2
        self.cfg.data["discovery"] = {"mode": "on"}
        with patch.object(discovery, "time", Mock(time=Mock(side_effect=[midnight - 1, midnight + 1]))):
            filed = discovery.evaluate_candidate(self.cfg, self.base, file_ticket=self.file)
        self.assertEqual((filed["status"], filed["at"]), ("filed", discovery.iso(midnight + 1)))
        self.assertEqual(self.evaluate(now=midnight + 2, title="Other issue")["reason"], "daily-cap")
        self.file.assert_called_once()

    def test_interrupted_filing_can_reserve_the_next_day(self):
        midnight = self.now + discovery.DAY / 2
        self.cfg.data["discovery"] = {"mode": "on"}
        self.file.side_effect = KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            self.evaluate(now=midnight - 1)
        self.assertEqual(self.events()[-1]["reason"], "filing-in-progress")
        self.assertEqual(self.evaluate(now=midnight + 1, title="Other issue")["reason"], "daily-cap")
        self.assertEqual(self.evaluate(now=midnight + 3600, title="Other issue")["reason"], "daily-cap")
        self.file.assert_called_once()

    def test_approved_card_filing_also_charges_the_completion_day(self):
        midnight = self.now + discovery.DAY / 2
        row = self.evaluate()
        with patch.object(discovery, "time", Mock(time=Mock(side_effect=[midnight - 1, midnight + 1]))):
            filed = discovery.resolve_candidate(self.cfg, row["id"], approve=True, file_ticket=self.file)
        self.assertEqual((filed["status"], filed["at"]), ("filed", discovery.iso(midnight + 1)))
        self.assertEqual(self.evaluate(now=midnight + 2, title="Other issue")["reason"], "daily-cap")
        self.file.assert_called_once()

    def test_corrupt_ledger_fails_closed_for_writes(self):
        self.assertEqual(self.evaluate()["status"], "pending-approval")
        with (self.state / discovery.LEDGER).open("a") as stream:
            stream.write("invalid json\n")
        with self.assertRaisesRegex(ValueError, "invalid row"):
            self.evaluate(now=self.now + discovery.DAY, title="Second candidate")
        self.card.assert_called_once()

    def test_invalid_filing_timestamp_fails_closed(self):
        self.cfg.data["discovery"] = {"mode": "on"}
        append_json(self.state / discovery.LEDGER, {"id": "disc-1", "status": "filed", "at": "invalid"})
        with self.assertRaisesRegex(ValueError, "invalid discovery ledger event"):
            self.evaluate()
        self.file.assert_not_called()

    def test_approval_rechecks_current_confidence_policy(self):
        row = self.evaluate()
        judge.save_policy(self.cfg, {"ticketFilingMinConfidence": 0.95})
        with self.assertRaisesRegex(ValueError, "low-confidence"):
            discovery.resolve_candidate(self.cfg, row["id"], approve=True, now=self.now, file_ticket=self.file)
        self.file.assert_not_called()

    def test_cli_passes_candidate_to_configured_argv_adapter(self):
        adapter = self.root / "file ticket.py"
        adapter.write_text(
            'import json, sys\n'
            'candidate = json.load(sys.stdin)\n'
            'assert candidate["id"] == sys.argv[1]\n'
            'assert candidate["label"] == "ai-self-discovered"\n'
            'print(json.dumps({"jiraKey": "PROJ-123"}))\n'
        )
        self.cfg.path.write_text(
            'state_dir = "state"\n[discovery]\nmode = "on"\n'
            f'file_cmd = {json.dumps([sys.executable, str(adapter), "{id}"])}\n'
        )
        result = subprocess.run([sys.executable, "-m", "factory.discovery", "--config", str(self.cfg.path), "evaluate"],
                                cwd=ROOT, input=json.dumps(self.base), capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["jiraKey"], "PROJ-123")

    def test_shadow_uses_todo_cli_and_approval_respects_switch_and_current_cap(self):
        with patch("factory.decision_inbox.todo_cli", return_value="abcdefgh") as todo:
            row = discovery.evaluate_candidate(self.cfg, self.base, now=self.now)
        self.assertEqual((row["status"], row["todoId"]), ("pending-approval", "abcdefgh"))
        self.assertEqual(todo.call_args_list[-1].args[0][:2], ["wait", "abcdefgh"])
        switch = self.state / "discovery"
        switch.write_text("off\n")
        later = self.now + discovery.DAY
        with self.assertRaisesRegex(ValueError, "discovery is off"):
            discovery.resolve_candidate(self.cfg, row["id"], approve=True, now=later, file_ticket=self.file)
        switch.write_text("on\n")
        self.assertEqual(self.evaluate(title="Other ticket", now=later)["status"], "filed")
        with self.assertRaisesRegex(ValueError, "daily-cap"):
            discovery.resolve_candidate(self.cfg, row["id"], approve=True, now=later, file_ticket=self.file)
        self.file.assert_called_once()
