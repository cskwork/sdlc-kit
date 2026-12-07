"""To-do decision surface: replies on sdlc-kit to-do items decide; html never touches the list."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

from support import ROOT
from factory.config import Config, load_config
from factory import decision_inbox as inbox
from factory import decision_page as dp
from factory import board_feed, discovery, idle, judge
from factory.locking import acquire
from factory.state import read_object, write_json

KIT = inbox.kit()
HAS_KIT = bool(shutil.which("node")) and (KIT / "todo/todo.mjs").exists()


class FakeTodo:
    """In-memory stand-in for the to-do CLI: add/note/wait/done/list --json with human replies."""

    def __init__(self):
        self.items, self.calls = {}, []

    def __call__(self, args):
        self.calls.append(args)
        command = args[0]
        if command == "add":
            item = f"i{len(self.items) + 1}"
            self.items[item] = {"id": item, "title": args[1], "status": "workable", "waiting": "",
                                "replies": [], "notes": []}
            return item
        if command == "list":
            return [dict(row) for row in self.items.values()]
        row = self.items[args[1]]
        if command == "note":
            row["notes"].append(args[2])
        elif command == "wait":
            row.update(status="waiting", waiting=args[2], replies=[])
        elif command == "done":
            row.update(status="done", result=args[2] if len(args) > 2 else "")
        return ""

    def reply(self, item, words, at="2026-11-03 10:00"):
        self.items[item]["replies"].append({"at": at, "who": "human", "what": "reply — " + words})
        self.items[item].update(status="workable", waiting="")


class Base(unittest.TestCase):
    surface = "app"

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.cfg = Config({"project_root": str(self.root), "state_dir": "state", "key_pattern": r"[A-Z]+-\d+",
                           "decisions": {"surface": self.surface,
                                         "approval": {"on_approve": ["example", "{key}"]}}},
                          self.root / "factory.toml")
        self.woken, self.ran = [], []

    def spec(self, kind="choice"):
        spec = {"kind": kind, "key": "TASK-1", "title": "Pick a path", "summary": "Prepared change"}
        if kind == "choice":
            spec.update(question="Which action?", recommended="skip",
                        options=[{"id": "wait", "label": "Wait"},
                                 {"id": "skip", "label": "Skip", "detail": "Leave it out of this release"}])
        if kind == "sql-run":
            source = self.root / "change.sql"
            source.write_text("UPDATE items SET n=1;", encoding="utf-8")
            spec.update(file=str(source), config="sandbox", expect_host="sandbox-", guard_sql="SELECT 0", guard_expect=0)
        return dp.create_request(self.cfg, spec)

    def action(self, spec, note):
        self.ran.append((spec["kind"], note))
        return {"ok": True, "detail": "complete"}

    def poll(self, todo):
        return inbox.poll(self.cfg, todo=todo, wake=self.woken.append,
                          actions={"approval": self.action, "sql-run": self.action})

    def events(self):
        path = self.cfg.state_dir / "decisions.jsonl"
        return [json.loads(row) for row in path.read_text().splitlines()] if path.exists() else []


class Parsing(Base):
    def test_kit_override_and_enclosing_checkout(self):
        with patch.dict(os.environ, {"SDLC_KIT": "~/custom-kit"}):
            self.assertEqual(inbox.kit(), Path.home() / "custom-kit")
        with patch.dict(os.environ, {"SDLC_KIT": ""}):
            expected = ROOT.parent if (ROOT.parent / "todo/todo.mjs").is_file() else Path.home() / ".agents/skills/sdlc-kit"
            self.assertEqual(inbox.kit(), expected)

    def test_kit_falls_back_when_running_standalone(self):
        standalone = self.root / "standalone/factory/decision_inbox.py"
        with patch.dict(os.environ, {"SDLC_KIT": ""}), patch.object(inbox, "__file__", str(standalone)):
            self.assertEqual(inbox.kit(), Path.home() / ".agents/skills/sdlc-kit")

    def test_surface_default_values_and_invalid(self):
        self.assertEqual(inbox.surface(Config({}, self.root / "factory.toml")), "html")
        for value in inbox.SURFACES:
            with self.subTest(value=value):
                self.assertEqual(inbox.surface(Config({"decisions": {"surface": value}}, self.root / "f.toml")), value)
        for value in ("chrome", "", "APP", 1):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "decisions.surface"):
                Config({"decisions": {"surface": value}}, self.root / "f.toml")

    def test_option_forms(self):
        spec = self.spec()
        for words, expected in (("2", "skip"), ("2번", "skip"), ("D12 1", "wait"), ("d3: 2", "skip"),
                                ("Skip", "skip"), ("wait", "wait"), ("hold", None), ("보류", None)):
            with self.subTest(words=words):
                self.assertEqual(inbox.option_for(spec, words), expected)
        for words in ("3", "0", "maybe"):
            with self.subTest(words=words), self.assertRaises(ValueError):
                inbox.option_for(spec, words)
        approval = self.spec("approval")
        for words in ("approve", "Approve", "1", "승인", "D4 approve"):
            with self.subTest(words=words):
                self.assertEqual(inbox.option_for(approval, words), "approve")
        with self.assertRaises(ValueError):
            inbox.option_for(approval, "2")


class FakeSurface(Base):
    def test_choice_reply_records_once_and_closes_item(self):
        todo = FakeTodo()
        spec = self.spec()
        code, item = inbox.open_item(self.cfg, spec, todo=todo)
        row = todo.items[item]
        self.assertEqual((code, row["status"]), ("D1", "waiting"))
        self.assertTrue(row["title"].startswith("[decision D1] TASK-1"))
        self.assertIn("2) Skip (recommended)", row["waiting"])
        self.assertIn("2) Skip: Leave it out of this release", row["notes"])
        self.assertEqual(self.poll(todo), [])

        todo.reply(item, "2")
        self.assertEqual(self.poll(todo), [(code, "decided")])
        self.assertEqual(todo.items[item]["status"], "done")
        decisions = [e for e in self.events() if e["event"] == "decision"]
        self.assertEqual([(e["option"], e["by"]) for e in decisions], [("skip", "todo")])
        self.assertTrue(decisions[0]["messageId"].startswith(f"todo:{item}:"))
        self.assertEqual(self.woken, ["TASK-1"])
        # The same reply seen again (e.g. the item reopened) is not recorded twice.
        todo.items[item]["status"] = "workable"
        self.assertEqual(self.poll(todo), [])
        result = dp.decide(self.cfg, spec, "skip", wake=self.woken.append, by="todo")
        self.assertEqual(result["status"], "used")
        self.assertEqual(len([e for e in self.events() if e["event"] == "decision"]), 1)

    def test_crash_after_recording_resumes_without_second_record(self):
        todo = FakeTodo()
        code, item = inbox.open_item(self.cfg, self.spec(), todo=todo)
        todo.reply(item, "1")
        failing = FakeTodo.__call__

        def crash_on_done(args):
            if args[0] == "done":
                raise RuntimeError("to-do unavailable")
            return failing(todo, args)
        with self.assertRaises(RuntimeError):
            self.poll(crash_on_done)
        self.assertEqual(self.poll(todo), [(code, "closed")])
        self.assertEqual(todo.items[item]["status"], "done")
        self.assertEqual(len([e for e in self.events() if e["event"] == "decision"]), 1)

    def test_invalid_reply_asks_again_then_hold_records_nothing(self):
        todo = FakeTodo()
        code, item = inbox.open_item(self.cfg, self.spec(), todo=todo)
        todo.reply(item, "maybe")
        self.assertEqual(self.poll(todo), [(code, "invalid")])
        self.assertEqual(todo.items[item]["status"], "waiting")
        self.assertIn("Could not use 'maybe'", todo.items[item]["waiting"])
        self.assertIn("number from 1 to 2", todo.items[item]["waiting"])
        todo.reply(item, "hold")
        self.assertEqual(self.poll(todo), [(code, "held")])
        self.assertEqual(todo.items[item]["status"], "done")
        self.assertEqual(self.events(), [])
        self.assertFalse(list((self.cfg.state_dir / "decisions").glob("*.claimed")))
        self.assertEqual(self.woken, [])

    def test_execution_approvals_run_injected_action_from_reply(self):
        for kind, words in (("approval", "승인"), ("sql-run", "approve")):
            with self.subTest(kind=kind):
                todo = FakeTodo()
                self.ran.clear()
                code, item = inbox.open_item(self.cfg, self.spec(kind), todo=todo)
                self.assertIn("reply 'approve' or 'hold'", todo.items[item]["waiting"])
                todo.reply(item, words)
                self.assertEqual(self.poll(todo), [(code, "decided")])
                self.assertEqual([k for k, _ in self.ran], [kind])
                self.assertIn(f"Human replied '{words}'", self.ran[0][1])
                self.assertIn("Approved and ran", todo.items[item]["result"])

    def test_failed_action_is_reported_on_the_item(self):
        todo = FakeTodo()
        code, item = inbox.open_item(self.cfg, self.spec("approval"), todo=todo)
        todo.reply(item, "approve")
        result = inbox.poll(self.cfg, todo=todo, wake=self.woken.append,
                            actions={"approval": lambda spec, note: {"ok": False, "detail": "refused"}})
        self.assertEqual(result, [(code, "failed")])
        self.assertIn("Action failed", todo.items[item]["result"])

    def test_item_closed_without_reply_records_nothing(self):
        todo = FakeTodo()
        code, item = inbox.open_item(self.cfg, self.spec(), todo=todo)
        todo.items[item]["status"] = "done"
        self.assertEqual(self.poll(todo), [(code, "closed")])
        self.assertFalse(inbox.open_items(self.cfg))
        self.assertEqual(self.events(), [])

    def test_alert_reuses_one_item_and_notify_keeps_its_status(self):
        todo = FakeTodo()
        self.assertTrue(inbox.alert(self.cfg, "first", todo=todo))
        self.assertTrue(inbox.alert(self.cfg, "second", todo=todo))
        self.assertEqual(len(todo.items), 1)
        row = next(iter(todo.items.values()))
        self.assertEqual((row["title"], row["waiting"]), (inbox.ALERT_TITLE + self.root.name, "second"))
        with patch.object(inbox, "todo_cli", todo):
            self.assertEqual(idle.notify(self.cfg, "third"), "disabled")
        self.assertEqual(row["waiting"], "third")
        with patch.object(inbox, "todo_cli", side_effect=RuntimeError("no node")):
            self.assertEqual(idle.notify(self.cfg, "fourth"), "disabled")

    def test_watcher_exits_when_no_item_is_open_and_survives_poll_errors(self):
        todo = FakeTodo()
        inbox.open_item(self.cfg, self.spec(), todo=todo)
        cycles = []

        def poller(cfg):
            cycles.append(1)
            if len(cycles) == 1:
                raise RuntimeError("to-do unavailable")
            return self.poll(todo)

        def sleep(_):
            item = next(iter(todo.items))
            if todo.items[item]["status"] == "waiting":
                todo.reply(item, "1")
        self.assertEqual(inbox.watch(self.cfg, sleep=sleep, poller=poller), 0)
        self.assertEqual(len(cycles), 2)
        self.assertFalse(inbox.open_items(self.cfg))


class JudgeSettingReply(Base):
    def setUp(self):
        super().setUp()
        env = patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("FACTORY_DISCOVERY_MODE", None)
        os.environ.pop("FACTORY_JUDGE_MODE", None)
        self.cfg.data.update(judge={"mode": "on", "command": ["model"]}, discovery={"mode": "shadow"})
        self.todo = FakeTodo()
        inbox.judge_setting(self.cfg, [], todo=self.todo)
        self.item = next(iter(self.todo.items))

    def test_policy_reply_saves_syncs_marks_processed_and_publishes_once(self):
        self.todo.reply(self.item, "PoLiCy ticketFiling=on devPromotion=off stgPromotion=off lowRiskChoices=0 "
                                   "minConfidence=85% ticketFilingMinConfidence=92")
        with patch.object(board_feed, "publish_if_enabled") as publish:
            self.poll(self.todo)
            self.poll(self.todo)
        publish.assert_called_once_with(self.cfg)
        policy = judge.load_policy(self.cfg)
        self.assertEqual({key: value for key, value in policy.items() if key != "updatedAt"},
                         {"ticketFiling": True, "devPromotion": False, "stgPromotion": False,
                          "lowRiskChoices": False, "minConfidence": 0.85, "ticketFilingMinConfidence": 0.92})
        self.assertEqual((self.cfg.state_dir / "discovery").read_text(), "on\n")
        row = self.todo.items[self.item]
        self.assertEqual(sum(note.startswith("switched policy: ") for note in row["notes"]), 1)
        self.assertIn("ticketFilingMinConfidence=0.92", row["notes"][-1])
        state = json.loads((self.cfg.state_dir / "judge-state.json").read_text())
        self.assertEqual(state["settingReply"], inbox.reply_id("judge-setting", row["replies"][-1]))
        self.assertEqual(self.todo.calls.count(["take", self.item, "--json"]), 1)
        self.todo.reply(self.item, "policy ticketFiling=off")
        self.poll(self.todo)
        self.assertEqual((self.cfg.state_dir / "discovery").read_text(), "shadow\n")

    def test_policy_reply_preserves_an_explicit_discovery_off_switch(self):
        switch = self.cfg.state_dir / "discovery"
        switch.parent.mkdir(exist_ok=True)
        switch.write_text("off\n")
        self.todo.reply(self.item, "policy ticketFiling=on")
        with patch.dict(os.environ, FACTORY_DISCOVERY_MODE="on"):
            self.poll(self.todo)
        self.assertTrue(judge.load_policy(self.cfg)["ticketFiling"])
        self.assertEqual(switch.read_text(), "off\n")
        self.assertEqual(discovery.mode(self.cfg), "off")

    def test_invalid_policy_reply_is_not_retried_or_published(self):
        self.todo.reply(self.item, "policy ticketFiling=on minConfidence=45")
        with patch.object(board_feed, "publish_if_enabled") as publish:
            self.poll(self.todo)
            self.poll(self.todo)
        publish.assert_not_called()
        self.assertFalse((self.cfg.state_dir / judge.POLICY_FILE).exists())
        errors = [note for note in self.todo.items[self.item]["notes"] if note.startswith("Could not switch policy")]
        self.assertEqual(errors, ["Could not switch policy: minConfidence must be between 0.50 and 0.99"])

    def test_lanes_reply_saves_and_refreshes_the_feed_without_changing_judge(self):
        judge.set_mode(self.cfg, "on")
        judge.save_policy(self.cfg, {"devPromotion": False})
        switch = self.cfg.state_dir / "judge"
        policy = self.cfg.state_dir / judge.POLICY_FILE
        before = (switch.read_bytes(), policy.read_bytes())
        feed = self.root / "board" / "feed.json"
        self.cfg.data["board_feed"] = {"out": str(feed)}
        self.todo.reply(self.item, "LaNeS 3")
        with patch.dict(os.environ, SDLC_TODO_FEED=""), \
                patch.object(board_feed, "publish_if_enabled", wraps=board_feed.publish_if_enabled) as publish:
            self.poll(self.todo)
            self.poll(self.todo)
        publish.assert_called_once_with(self.cfg)
        self.assertEqual((self.cfg.state_dir / "lanes").read_text(), "3\n")
        self.assertEqual(read_object(feed)["status"]["lanes"]["configured"], 3)
        self.assertEqual((switch.read_bytes(), policy.read_bytes()), before)
        self.assertEqual(self.todo.items[self.item]["notes"].count("Factory lanes set to 3."), 1)

    def test_invalid_lanes_replies_do_not_replace_the_setting_or_refresh_the_feed(self):
        path = self.cfg.state_dir / "lanes"
        inbox.write_lanes(self.cfg, 2)
        old = path.stat()
        with patch.object(board_feed, "publish_if_enabled") as publish:
            for command in ("lanes 0", "lanes 99", "lanes foo", "lanes 3; rm -rf", "lanes\n3"):
                with self.subTest(command=command):
                    self.todo.reply(self.item, command)
                    self.poll(self.todo)
                    self.assertIn("whole number from 1 to 8", self.todo.items[self.item]["notes"][-1])
                    self.assertEqual(path.read_text(), "2\n")
                    self.assertEqual(path.stat().st_mtime_ns, old.st_mtime_ns)
        publish.assert_not_called()


class HtmlSurface(Base):
    surface = "html"

    def test_html_never_touches_the_todo_list(self):
        def forbidden(*args, **kwargs):
            raise AssertionError("to-do touched")
        with patch.object(inbox, "todo_cli", forbidden), patch.object(inbox.subprocess, "Popen", forbidden):
            self.assertFalse(inbox.alert(self.cfg, "x"))
            self.assertEqual(idle.notify(self.cfg, "x"), "disabled")
            self.assertFalse(inbox.start_watcher(self.cfg))
            self.assertEqual(inbox.poll(self.cfg), [])

    def test_html_request_still_starts_a_page_server(self):
        with patch.object(dp.subprocess, "Popen") as popen, \
                patch.object(inbox, "open_item", side_effect=AssertionError("to-do touched")):
            popen.return_value.poll.return_value = 1
            with patch.object(dp, "load_config", return_value=self.cfg), self.assertRaisesRegex(RuntimeError, "decision server exited"):
                dp.main(["--config", str(self.cfg.path), "approval", "TASK-1", "--open"])
        command = popen.call_args[0][0]
        self.assertIn("--serve", command)
        self.assertIn("--open", command)


class TodoRequest(Base):
    def test_request_on_todo_surface_opens_item_without_server(self):
        todo = FakeTodo()
        with patch.object(inbox, "todo_cli", todo), patch.object(inbox.subprocess, "Popen") as popen, \
                patch.object(dp, "load_config", return_value=self.cfg), patch.object(dp.webbrowser, "open") as browser:
            self.assertEqual(dp.main(["--config", str(self.cfg.path), "approval", "TASK-1", "--open"]), 0)
        browser.assert_not_called()
        self.assertEqual(popen.call_count, 1)
        self.assertEqual(popen.call_args[0][0][-1], "watch")
        self.assertEqual(list((self.cfg.state_dir / "decision-pages").glob("*.url")), [])
        self.assertEqual([row["status"] for row in todo.items.values()], ["waiting"])


class ManualJobs(Base):
    def setUp(self):
        super().setUp()
        self.cfg.data["judge"] = {"mode": "off"}
        self.todo = FakeTodo()
        self.launcher = Mock()
        self.launcher.return_value.pid = os.getpid()
        self.jobs_path = self.cfg.state_dir / "manual-jobs.json"
        inbox.judge_setting(self.cfg, [], todo=self.todo)
        self.item = next(iter(self.todo.items))

    def handle_reply(self):
        inbox.judge_setting(self.cfg, self.todo(["list", "--json"]), todo=self.todo, launcher=self.launcher)
        return self.todo.items[self.item]["notes"][-1]

    def test_valid_reply_reserves_detached_child_and_is_read_once(self):
        self.todo.reply(self.item, "RuN-JoB  WoRkEr-TiCk")
        self.assertIn("Started manual job 'worker-tick'", self.handle_reply())
        self.launcher.assert_called_once_with(
            [sys.executable, "-m", "factory.decision_inbox", "--config", str(self.cfg.path),
             "run-manual-job", "worker-tick"],
            cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, start_new_session=True)
        jobs = read_object(self.jobs_path)
        self.assertEqual(jobs["worker-tick"]["status"], "running")
        self.assertEqual(jobs["worker-tick"]["pid"], os.getpid())
        jobs["worker-tick"].update(status="ok", summary="Job completed.")
        write_json(self.jobs_path, jobs)
        self.handle_reply()
        self.assertEqual(self.launcher.call_count, 1)
        self.assertEqual(self.todo.calls.count(["take", self.item, "--json"]), 1)

    def test_unknown_unconfigured_and_malformed_replies_do_not_launch(self):
        for text, expected in (("run-job morning-scan", "Unknown manual job"),
                               ("run-job prod-scout", "not configured"),
                               ("run-job ratchet", "not configured"),
                               ("run-job memory", "not configured"),
                               ("run-job worker-tick --now", "allowlisted job ID"),
                               ("run-job /private/command", "allowlisted job ID")):
            with self.subTest(text=text):
                self.todo.reply(self.item, text)
                self.assertIn(expected, self.handle_reply())
        self.launcher.assert_not_called()
        self.assertFalse(self.jobs_path.exists())

    def test_running_job_is_skipped_and_dead_pid_can_be_replaced(self):
        write_json(self.jobs_path, {"worker-tick": {"status": "running", "pid": os.getpid()}})
        self.todo.reply(self.item, "run-job worker-tick")
        self.assertIn("already running", self.handle_reply())
        self.launcher.assert_not_called()

        write_json(self.jobs_path, {"worker-tick": {"status": "running", "pid": -1}})
        self.todo.reply(self.item, "run-job worker-tick", at="2026-11-03 10:01")
        self.assertIn("Started manual job", self.handle_reply())
        self.launcher.assert_called_once()

    def test_each_manual_reply_is_seen_including_repeated_clicks_in_one_minute(self):
        self.cfg.data["ratchet"] = {}
        self.todo.reply(self.item, "run-job ratchet")
        self.todo.reply(self.item, "run-job worker-tick")
        self.todo.items[self.item]["unread"] = 2
        self.handle_reply()
        jobs = read_object(self.jobs_path)
        self.assertEqual(set(jobs), {"ratchet", "worker-tick"})
        jobs["worker-tick"].update(status="ok", summary="Job completed.")
        write_json(self.jobs_path, jobs)
        self.todo.reply(self.item, "run-job worker-tick")
        self.assertIn("Started manual job 'worker-tick'", self.handle_reply())
        self.assertEqual(self.launcher.call_count, 3)

    def test_poll_locks_the_card_snapshot_and_dispatch_together(self):
        lock_path = self.cfg.state_dir / ".judge-setting.lock"
        self.todo.reply(self.item, "run-job worker-tick")
        checked = []

        def assert_locked(action):
            with lock_path.open("a") as stream, self.assertRaises(BlockingIOError):
                acquire(stream, blocking=False)
            checked.append(action)

        def todo(args):
            if args == ["list", "--json"]:
                assert_locked("list")
            return self.todo(args)

        def launch(*args, **kwargs):
            assert_locked("launch")
            return self.launcher(*args, **kwargs)

        with patch.object(inbox.subprocess, "Popen", side_effect=launch):
            inbox.poll(self.cfg, todo=todo)
        self.assertEqual(checked, ["list", "launch"])

    def test_launch_failure_is_reported_without_error_text(self):
        self.launcher.side_effect = OSError("Bearer sample-value /private/command")
        self.todo.reply(self.item, "run-job worker-tick")
        with patch.object(board_feed, "publish_if_enabled") as publish:
            self.assertIn("Could not start manual job", self.handle_reply())
        publish.assert_called_once_with(self.cfg)
        self.assertEqual(read_object(self.jobs_path)["worker-tick"]["summary"], "Job could not start.")
        self.assertNotIn("sample-value", self.jobs_path.read_text())

    def test_manual_job_publishes_running_and_terminal_state(self):
        for result, status, code in ((0, "ok", 0), (2, "fail", 1),
                                     (OSError("Bearer private-value /private/command"), "fail", 1)):
            with self.subTest(result=result):
                runner = Mock(side_effect=result) if isinstance(result, Exception) else Mock(
                    return_value=subprocess.CompletedProcess([], result, "Bearer private-value", "/private/command"))
                states = []

                def observe(cfg):
                    states.append(read_object(self.jobs_path)["worker-tick"])

                with patch.object(board_feed, "publish_if_enabled", side_effect=observe):
                    self.assertEqual(inbox.run_manual_job(self.cfg, "worker-tick", runner=runner), code)
                runner.assert_called_once_with(
                    [str(ROOT / "bin" / "factory-wake"), "--config", str(self.cfg.path), "--now"],
                    cwd=self.cfg.project_root, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL)
                self.assertEqual([row["status"] for row in states], ["running", status])
                self.assertEqual(states[0]["lastRunAt"], states[1]["lastRunAt"])
                self.assertNotIn("private", self.jobs_path.read_text())

    def test_direct_worker_also_checks_allowlist_and_live_owner(self):
        runner = Mock()
        with subprocess.Popen([sys.executable, "-c", "import sys; sys.stdin.read()"],
                              stdin=subprocess.PIPE) as child:
            write_json(self.jobs_path, {"worker-tick": {"status": "running", "pid": child.pid}})
            for job_id in ("worker-tick", "prod-scout", "unknown"):
                self.assertEqual(inbox.run_manual_job(self.cfg, job_id, runner=runner), 1)
        runner.assert_not_called()

    def test_memory_runs_existing_dream_check(self):
        self.cfg.data["dream"] = {"command_check": [sys.executable, "-c", "raise SystemExit(0)"],
                                  "command_brief": [sys.executable, "-c", "raise SystemExit(1)"]}
        with patch.object(board_feed, "publish_if_enabled"):
            self.assertEqual(inbox.run_manual_job(self.cfg, "memory"), 0)
        self.assertEqual(read_object(self.cfg.state_dir / "dream-last.json")["outcome"], "not-due")
        self.assertEqual(read_object(self.jobs_path)["memory"]["status"], "ok")


@unittest.skipUnless(HAS_KIT, "node or sdlc-kit to-do CLI missing")
class RealTodoCli(Base):
    """Runs the real to-do CLI against a temporary todo.md; human replies are injected as the app writes them."""

    def setUp(self):
        super().setUp()
        self.todo_file = self.root / "todo.md"
        env = patch.dict(os.environ, SDLC_TODO=str(self.todo_file), SDLC_KIT=str(KIT))
        env.start()
        self.addCleanup(env.stop)

    def item(self, item_id):
        return next(r for r in inbox.todo_cli(["list", "--json"]) if r["id"] == item_id)

    def human_reply(self, item_id, words):
        title = self.item(item_id)["title"]
        lines = self.todo_file.read_text().split("\n")
        start = next(i for i, text in enumerate(lines) if text == f"- [ ] {title}")
        end = next((i for i in range(start + 1, len(lines)) if not lines[i].startswith("  ")), len(lines))
        lines.insert(end, f"  - 2026-11-03 10:00 human: reply — {words}")
        lines = [text for i, text in enumerate(lines) if not (start < i < end and text.startswith("  - waiting: "))]
        self.todo_file.write_text("\n".join(lines))

    def test_choice_invalid_then_number_with_real_cli(self):
        code, item = inbox.open_item(self.cfg, self.spec())
        row = self.item(item)
        self.assertEqual(row["status"], "waiting")
        self.assertTrue(row["title"].startswith(f"[decision {code}] TASK-1"))
        self.human_reply(item, "perhaps")
        self.assertEqual(self.poll(inbox.todo_cli), [(code, "invalid")])
        self.assertIn("Could not use 'perhaps'", self.item(item)["waiting"])
        self.human_reply(item, "D1 2")
        self.assertEqual(self.poll(inbox.todo_cli), [(code, "decided")])
        self.assertEqual(self.item(item)["status"], "done")
        self.assertEqual([(e["option"], e["by"]) for e in self.events() if e["event"] == "decision"], [("skip", "todo")])
        self.assertEqual(self.poll(inbox.todo_cli), [])

    def test_sql_approval_and_alert_with_real_cli(self):
        code, item = inbox.open_item(self.cfg, self.spec("sql-run"))
        self.human_reply(item, "승인")
        self.assertEqual(self.poll(inbox.todo_cli), [(code, "decided")])
        self.assertEqual([k for k, _ in self.ran], ["sql-run"])
        inbox.alert(self.cfg, "first")
        inbox.alert(self.cfg, "second")
        alerts = [r for r in inbox.todo_cli(["list", "--json"]) if r["title"].startswith(inbox.ALERT_TITLE)]
        self.assertEqual([(r["status"], r["waiting"]) for r in alerts], [("waiting", "second")])

    def test_switches_an_existing_judge_card_to_shadow(self):
        self.cfg.data["judge"] = {"mode": "on"}
        with patch.dict(os.environ, {"FACTORY_JUDGE_MODE": ""}):
            os.environ.pop("FACTORY_JUDGE_MODE")
            inbox.judge_setting(self.cfg, [])
            original = inbox.todo_cli(["list", "--json"])[0]
            self.assertEqual((original["choices"], original["pick"]), (["on", "shadow", "off"], 1))
            self.human_reply(original["id"], "shadow")
            self.assertEqual(self.poll(inbox.todo_cli), [])
            current = inbox.todo_cli(["list", "--json"])[0]
            self.assertEqual((judge.mode(self.cfg), current["title"], current["pick"]),
                             ("shadow", "[factory] judge: shadow", 2))

    def test_policy_reply_publishes_feed_with_real_cli(self):
        feed = self.root / "todo-feed.json"
        self.cfg.data.update(judge={"mode": "on", "command": ["model"]}, board_feed={"out": str(feed)})
        with patch.dict(os.environ, FACTORY_JUDGE_MODE="on", FACTORY_DISCOVERY_MODE="shadow", SDLC_TODO_FEED=""):
            inbox.judge_setting(self.cfg, [])
            original = inbox.todo_cli(["list", "--json"])[0]
            self.human_reply(original["id"], "policy ticketFiling=off devPromotion=off stgPromotion=on "
                             "lowRiskChoices=on minConfidence=0.85 ticketFilingMinConfidence=0.92")
            self.assertEqual(self.poll(inbox.todo_cli), [])
        payload = json.loads(feed.read_text())
        self.assertEqual(payload["judge"]["policy"], judge.load_policy(self.cfg))
        self.assertEqual(payload["judge"]["minConfidence"], 0.85)
        self.assertEqual(payload["discoveries"]["minConfidence"], 0.92)

    def test_manual_reply_runs_detached_worker_and_publishes_real_feed(self):
        scan = [sys.executable, "-c", "from pathlib import Path; Path('scan-ran').touch(); print('secret fixture')"]
        self.cfg.path.write_text(
            'project_root = "."\nstate_dir = "state"\n[decisions]\nsurface = "app"\n'
            '[judge]\nmode = "off"\ncommand = ["model"]\n[board_feed]\nout = "feed.json"\n'
            "[discovery]\nscan_cmd = " + json.dumps(scan) + "\n", encoding="utf-8")
        self.cfg = load_config(self.cfg.path)
        children = []

        def launch(*args, **kwargs):
            child = subprocess.Popen(*args, **kwargs)
            children.append(child)
            return child

        with patch.dict(os.environ, SDLC_TODO_FEED=""):
            inbox.judge_setting(self.cfg, [])
            original = inbox.todo_cli(["list", "--json"])[0]
            self.human_reply(original["id"], "run-job prod-scout")
            inbox.judge_setting(self.cfg, inbox.todo_cli(["list", "--json"]), launcher=launch)
            self.assertEqual(len(children), 1)
            child = children[0]
            try:
                self.assertEqual(child.wait(timeout=20), 0)
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait()
        self.assertTrue((self.root / "scan-ran").exists())
        feed = (self.root / "feed.json").read_text()
        self.assertEqual(json.loads(feed)["jobs"]["prod-scout"]["status"], "ok")
        self.assertNotIn("secret fixture", feed)

    def test_cli_surface_command(self):
        self.cfg.path.write_text('project_root = "."\nstate_dir = "state"\n[decisions]\nsurface = "tui"\n')
        result = subprocess.run([sys.executable, "-m", "factory.decision_inbox", "--config", str(self.cfg.path), "surface"],
                                cwd=ROOT, capture_output=True, text=True, timeout=20)
        self.assertEqual(result.stdout.strip(), "tui", result.stderr)


if __name__ == "__main__":
    unittest.main()
