//! A question about one card and the pictures its brief names. The conversation itself is todo/ask.mjs, one Node process
//! per question: this server only passes the question in and its lines on, so nothing of it stays in memory afterwards.
use super::core::Fail;
use super::json::{self, object, Json};
use super::{http, js, run, Reply, Server, LANGUAGES};
use std::io::{BufRead, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::mpsc;
use std::time::{Duration, Instant};

const TEXT_MAX: usize = 4000;
const BEAT: Duration = Duration::from_secs(1);
const PICTURE_MAX: u64 = 10 * 1024 * 1024;

/// A running question; however its request ends, its process ends with it.
struct Asking { child: Child }
impl Drop for Asking {
    fn drop(&mut self) {
        // The end of its input tells it to stop its engine; one that does not is killed.
        drop(self.child.stdin.take());
        let until = Instant::now() + Duration::from_secs(5);
        while Instant::now() < until {
            if !matches!(self.child.try_wait(), Ok(None)) { return; }
            std::thread::sleep(Duration::from_millis(20));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Server {
    pub(super) fn script_command(&self, script: &str, what: &str) -> Command {
        let mut command = Command::new(run::on_path(&self.options.node));
        command.arg(self.options.pages.join(script)).args([what, "--file", &self.options.file]);
        let path = self.command_path();
        if !path.is_empty() { command.env("PATH", path); }
        super::child_env(&mut command);
        super::no_window(&mut command);
        command
    }
    fn ask_command(&self, what: &str) -> Command { self.script_command("ask.mjs", what) }
    /// What is kept of the card's conversation ("show"), or a new one ("clear").
    pub(crate) fn ask_once(&self, what: &str, id: Option<&str>) -> Result<Reply, Fail> {
        let Some(id) = id else { return Fail::at(400, "invalid id") };
        let mut command = self.ask_command(what);
        command.args(["--id", id]);
        let got = run::capture(&mut command, None, Some(Duration::from_secs(20))).map_err(|e| Fail::new(format!("ask: {e}")))?;
        let out = String::from_utf8_lossy(&got.out).into_owned();
        let Some(value) = json::parse(&out).filter(|v| matches!(v, Json::Obj(_)) && got.over.is_none()) else { return Fail::at(400, format!("ask: {}", js::trim(&String::from_utf8_lossy(&got.err)))) };
        if let Some(Json::Num(status)) = value.get("status") { return Fail::at(*status as u16, value.get("error").and_then(Json::text).unwrap_or_default()); }
        Ok(Reply::Json(value.stringify()))
    }
    /// Advisor chat state ("show"), session reset ("reset-session"), or clear ("clear").
    pub(crate) fn advisor_chat_once(&self, what: &str, thread: Option<&str>) -> Result<Reply, Fail> {
        let Some(thread) = thread.filter(|t| !js::trim(t).is_empty() && !t.contains(['\r', '\n'])) else { return Fail::at(400, "invalid thread") };
        let mut command = self.script_command("advisor-chat.mjs", what);
        command.args(["--thread", js::trim(thread)]);
        let got = run::capture_limit(&mut command, None, Some(Duration::from_secs(20)), 4 * 1024 * 1024).map_err(|e| Fail::new(format!("advisor-chat: {e}")))?;
        let out = String::from_utf8_lossy(&got.out).into_owned();
        let Some(value) = json::parse(&out).filter(|v| matches!(v, Json::Obj(_)) && got.over.is_none()) else { return Fail::at(400, format!("advisor-chat: {}", js::trim(&String::from_utf8_lossy(&got.err)))) };
        if let Some(Json::Num(status)) = value.get("status") { return Fail::at(*status as u16, value.get("error").and_then(Json::text).unwrap_or_default()); }
        Ok(Reply::Json(value.stringify()))
    }
    /// One advisor-brief.mjs call ("show", "config", "update", "evidence", "to-todo", "sync-todo"), its JSON request on stdin.
    pub(crate) fn advisor_brief_once(&self, what: &str, stdin_json: Option<&str>) -> Result<Reply, Fail> {
        let mut command = self.script_command("advisor-brief.mjs", what);
        let input = Some(stdin_json.map_or_else(Vec::new, |line| format!("{line}\n").into_bytes()));
        let got = run::capture_limit(&mut command, input, Some(Duration::from_secs(20)), 4 * 1024 * 1024).map_err(|e| Fail::new(format!("advisor-brief: {e}")))?;
        let out = String::from_utf8_lossy(&got.out).into_owned();
        let Some(value) = json::parse(&out).filter(|v| matches!(v, Json::Obj(_)) && got.over.is_none()) else { return Fail::at(400, format!("advisor-brief: {}", js::trim(&String::from_utf8_lossy(&got.err)))) };
        if let Some(Json::Num(status)) = value.get("status") { return Fail::at(*status as u16, value.get("error").and_then(Json::text).unwrap_or_default()); }
        Ok(Reply::Json(value.stringify()))
    }
    /// Proactive advisor briefs: one-shot state changes, or a streamed scan / follow-up.
    pub(crate) fn advisor_brief(&self, body: &Json, request: &http::Request, stream: &mut &TcpStream) -> Result<Reply, Fail> {
        match body.get("op").and_then(Json::text).as_deref() {
            Some(op @ ("config" | "update" | "evidence")) => {
                let reply = self.advisor_brief_once(op, Some(&body.stringify()))?;
                if op != "evidence" { self.advisor_briefs_changed(); }
                Ok(reply)
            }
            // One idempotent call adds the task (once) and links it; the broadcast carries the new item and briefs.
            Some("toTodo") => {
                let reply = self.advisor_brief_once("to-todo", Some(&body.stringify()))?;
                self.advisor_briefs_changed();
                Ok(reply)
            }
            Some(op @ ("scan" | "follow")) => {
                let reply = self.stream_ndjson("advisor-brief.mjs", op, &body.stringify(), request, stream);
                self.advisor_briefs_changed();
                reply
            }
            _ => Fail::at(400, "invalid operation"),
        }
    }
    /// Briefs were written: other pages see a new `advisorBriefsUpdatedAt` and fetch them again.
    pub(crate) fn advisor_briefs_changed(&self) {
        self.advisor_briefs_updated.fetch_add(1, Ordering::SeqCst);
        if !self.broadcast(true) { self.incomplete.store(true, Ordering::SeqCst); }
    }
    fn stream_ndjson(&self, script: &str, command: &str, line: &str, request: &http::Request, stream: &mut &TcpStream) -> Result<Reply, Fail> {
        let mut command = self.script_command(script, command);
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let failed = |e: std::io::Error| Fail::new(format!("ask: {e}"));
        let mut asking = Asking { child: command.spawn().map_err(failed)? };
        // Its input stays open: the end of it is how the question is stopped.
        if let Some(input) = asking.child.stdin.as_mut() { input.write_all(format!("{line}\n").as_bytes()).and_then(|_| input.flush()).map_err(failed)?; }
        let (tell, lines) = mpsc::sync_channel::<String>(256);
        if let Some(out) = asking.child.stdout.take() {
            super::spawn("todo-ask", move || {
                for line in std::io::BufReader::new(out).lines() { let Ok(line) = line else { return }; if tell.send(line).is_err() { return; } }
            }).map_err(Fail::new)?;
        }
        let chunked = request.http11;
        let coding = if chunked { "Transfer-Encoding: chunked\r\n" } else { "" };
        let head = format!("HTTP/1.1 200 OK\r\n{}Content-Type: application/x-ndjson; charset=utf-8\r\nConnection: close\r\n{coding}\r\n", http::HEADERS);
        if stream.write_all(head.as_bytes()).is_err() { return Ok(Reply::Done); }
        let mut socket = *stream;
        let mut write = move |text: &str| {
            let framed = if chunked { format!("{:x}\r\n{text}\r\n", text.len()) } else { text.to_string() };
            socket.write_all(framed.as_bytes()).is_ok()
        };
        // A page that stopped asking closed its connection; writing notices that only at the second try.
        let gone = || {
            if stream.set_nonblocking(true).is_err() { return false; }
            let seen = stream.peek(&mut [0u8]);
            let _ = stream.set_nonblocking(false);
            match seen { Ok(read) => read == 0, Err(error) => !matches!(error.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted) }
        };
        let mut beat = Instant::now() + BEAT;
        loop {
            if gone() { break; }
            if self.closing.load(Ordering::SeqCst) { write("{\"error\":{\"code\":\"closed\",\"detail\":\"\"}}\n"); break; }
            match lines.recv_timeout(Duration::from_millis(100)) {
                Ok(line) => if !write(&format!("{line}\n")) || line.starts_with("{\"done\"") || line.starts_with("{\"error\"") { break; },
                Err(mpsc::RecvTimeoutError::Timeout) => if Instant::now() >= beat { beat += BEAT; if !write("\n") { break; } },
                Err(mpsc::RecvTimeoutError::Disconnected) => { write("{\"error\":{\"code\":\"engine\",\"detail\":\"it ended without an answer\"}}\n"); break; }
            }
        }
        if chunked { let _ = stream.write_all(b"0\r\n\r\n"); }
        Ok(Reply::Done)
    }
    /// Streams one question's lines; closing the response stops the engine.
    pub(crate) fn ask(&self, body: &Json, request: &http::Request, stream: &mut &TcpStream) -> Result<Reply, Fail> {
        let text = |name: &str| body.get(name).and_then(Json::text);
        let id = text("id");
        match text("op").as_deref() { None => {} Some("clear") => return self.ask_once("clear", id.as_deref()), Some(_) => return Fail::at(400, "invalid operation") }
        self.item_for(id.as_deref())?;
        let Some(question) = text("text").filter(|t| !js::trim(t).is_empty() && js::units(js::trim(t)) <= TEXT_MAX) else { return Fail::at(400, "invalid text") };
        let Some(engine) = text("engine") else { return Fail::at(400, "invalid engine") };
        let lang = text("lang").filter(|l| LANGUAGES.contains(&l.as_str())).unwrap_or_else(|| self.options.lang.clone());
        let detail = if text("detail").as_deref() == Some("dev") { "dev" } else { "plain" };
        let line = object(vec![("id", Json::str(&id.unwrap_or_default())), ("engine", Json::str(&engine)), ("text", Json::str(&question)), ("lang", Json::str(&lang)), ("detail", Json::str(detail))]).stringify();
        self.stream_ndjson("ask.mjs", "run", &line, request, stream)
    }
    /// Streams one advisor-chat turn; closing the response stops the child CLI.
    pub(crate) fn advisor_chat(&self, body: &Json, request: &http::Request, stream: &mut &TcpStream) -> Result<Reply, Fail> {
        let text = |name: &str| body.get(name).and_then(Json::text);
        let thread = text("thread");
        match body.get("op") {
            None => {}
            Some(op) => match op.text().as_deref() {
                Some("clear") => return self.advisor_chat_once("clear", thread.as_deref()),
                Some("reset-session") => return self.advisor_chat_once("reset-session", thread.as_deref()),
                _ => return Fail::at(400, "invalid operation"),
            },
        }
        let Some(thread) = thread.filter(|t| !js::trim(t).is_empty() && !t.contains(['\r', '\n'])) else { return Fail::at(400, "invalid thread") };
        let thread = js::trim(&thread).to_string();
        let Some(question) = text("text").filter(|t| !js::trim(t).is_empty() && js::units(js::trim(t)) <= TEXT_MAX) else { return Fail::at(400, "invalid text") };
        let lang = text("lang").filter(|l| LANGUAGES.contains(&l.as_str())).unwrap_or_else(|| self.options.lang.clone());
        let mut fields = vec![
            ("thread", Json::str(&thread)),
            ("threadName", Json::str(&text("threadName").unwrap_or_default())),
            ("threadPurpose", Json::str(&text("threadPurpose").unwrap_or_default())),
            ("text", Json::str(&question)),
            ("lang", Json::str(&lang)),
            ("engine", Json::str(&text("engine").unwrap_or_default())),
            ("dmAdvisorId", Json::str(&text("dmAdvisorId").unwrap_or_default())),
        ];
        if let Some(advisors) = body.get("advisors") { fields.push(("advisors", advisors.clone())); }
        if let Some(members) = body.get("members") { fields.push(("members", members.clone())); }
        if let Some(summary) = body.get("boardSummary") { fields.push(("boardSummary", summary.clone())); }
        let line = object(fields).stringify();
        self.stream_ndjson("advisor-chat.mjs", "run", &line, request, stream)
    }
    /// A picture the item's own brief names on its Evidence line.
    pub(crate) fn evidence(&self, id: Option<String>, target: Option<String>) -> Result<Reply, Fail> {
        let item = self.item_for(id.as_deref())?;
        let none = || Fail::at(404, "no such picture");
        if !js::is_absolute(&item.brief) { return none(); }
        let Ok(brief) = std::fs::read(&item.brief) else { return none() };
        let named = evidence_links(&String::from_utf8_lossy(&brief));
        let Some(target) = target.filter(|target| named.contains(target)) else { return none() };
        let file = if js::is_absolute(&target) { target } else { js::join(&js::dirname(&item.brief), &[&target]) };
        let Ok(meta) = std::fs::metadata(&file) else { return none() };
        if !meta.is_file() || meta.len() > PICTURE_MAX { return Fail::at(409, "not a picture of at most 10 MB"); }
        let bytes = std::fs::read(Path::new(&file)).map_err(|e| Fail::io(&e, "open", &file))?;
        match picture(&bytes) { Some(kind) => Ok(Reply::File(kind, bytes)), None => Fail::at(409, "not a picture of at most 10 MB") }
    }
}

/// The value of `- **Evidence:** …`, whichever bullet, indent or case it is written with (status.mjs readSummary).
fn evidence_value(line: &str) -> Option<&str> {
    let rest = line.trim_start().strip_prefix(['-', '*']).filter(|rest| rest.starts_with(char::is_whitespace))?;
    let (name, value) = rest.trim_start().strip_prefix("**")?.split_once("**")?;
    let name = name.strip_suffix(':').unwrap_or(name);
    js::trim(name).eq_ignore_ascii_case("evidence").then(|| value.strip_prefix(':').unwrap_or(value))
}
/// The targets of the Evidence line under "## At a glance", six at most; text inside a code fence is not read.
pub(crate) fn evidence_links(markdown: &str) -> Vec<String> {
    let (mut inside, mut fence, mut value) = (false, None, "");
    for line in markdown.lines() {
        let dent = line.len() - line.trim_start_matches(' ').len();
        let mark = line.trim_start_matches(' ').chars().next().filter(|c| dent <= 3 && matches!(c, '`' | '~'));
        let long = mark.map_or(0, |mark| line.trim_start_matches(' ').chars().take_while(|c| *c == mark).count());
        match fence {
            Some((open, least)) => {
                if mark == Some(open) && long >= least && js::trim(&line[dent + long..]).is_empty() { fence = None; }
                continue;
            }
            None if long >= 3 => { fence = mark.map(|mark| (mark, long)); continue; }
            None => {}
        }
        let heading = line.trim_start_matches('#');
        let level = line.len() - heading.len();
        let heads = (1..=2).contains(&level) && heading.starts_with(char::is_whitespace);
        if !inside { inside = heads && level == 2 && js::trim(heading).eq_ignore_ascii_case("at a glance"); continue; }
        if heads { break; }
        if let Some(found) = evidence_value(line) { value = found; }
    }
    let mut out = Vec::new();
    while let Some(at) = value.find("](") {
        let Some(end) = value[at + 2..].find(')') else { break };
        let target = js::trim(&value[at + 2..at + 2 + end]);
        if value[..at].contains('[') && !target.is_empty() { out.push(target.to_string()); }
        value = &value[at + 2 + end + 1..];
    }
    out.truncate(6);
    out
}
/// What the bytes are, whatever the name says.
fn picture(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { return Some("image/png"); }
    if bytes.starts_with(b"\xff\xd8\xff") { return Some("image/jpeg"); }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") { return Some("image/gif"); }
    (bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP").then_some("image/webp")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_evidence_line_of_the_glance_names_pictures() {
        let brief = "# T\n- **Evidence:** [no](/x.png)\n## At a glance\n- **Why:** [w](/w.png)\n- **Evidence:** [전](/a b/before.png) [후]( after.png ) [](/c.png) [broken](/d\n## Options\n- **Evidence:** [no](/y.png)\n";
        assert_eq!(evidence_links(brief), ["/a b/before.png", "after.png", "/c.png"]);
        assert!(evidence_links("## At a glance\n- **Evidence:**\n").is_empty());
        let other = "```\n## At a glance\n- **Evidence:** [no](/n.png)\n```\n## at a GLANCE \n~~~\n- **Evidence:** [no](/m.png)\n~~~\n  * **evidence**: [a](/a.png)\n# End\n";
        assert_eq!(evidence_links(other), ["/a.png"]);
        assert_eq!(picture(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(picture(b"<svg onload=x>"), None);
        assert_eq!(picture(b"RIFF1234WEBPVP8 "), Some("image/webp"));
    }
}
