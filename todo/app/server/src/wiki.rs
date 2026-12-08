//! The project wiki. The work is todo/wiki.mjs, one Node process per request, as in todo/web.mjs: this server passes the
//! request in, the answer back, and bumps `wikiUpdatedAt` when the wiki changed. Its sidecar is todo-wiki/state.json.
use super::core::Fail;
use super::json::{self, Json};
use super::{http, js, run, Reply, Server};
use std::io::{BufRead, Write};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// The one-shot operations, and those of them that write.
const ONE_SHOT: [&str; 10] = ["overview", "page", "save", "create", "promote", "reindex", "scaffold", "search", "projects", "config"];
const WRITES: [&str; 7] = ["save", "create", "promote", "reindex", "scaffold", "projects", "config"];
const LIMIT: usize = 4 * 1024 * 1024;
const BEAT: Duration = Duration::from_secs(1);
/// Scheduled wiki auto-sync: how often the watcher looks at state.json.
const TICK_EVERY: Duration = Duration::from_secs(60);

/// todo-wiki/state.json beside todo.md, as wiki.mjs writes it.
pub(super) fn wiki_state_path(file: &str) -> String { js::join(&js::dirname(file), &["todo-wiki", "state.json"]) }

/// The tick the watcher started, and when it looks again.
pub(super) struct WikiTick { next: Instant, child: Option<Child> }
impl WikiTick { pub(super) fn new() -> WikiTick { WikiTick { next: Instant::now() + TICK_EVERY, child: None } } }

/// A running sync or question; however its request ends, its process ends with it.
struct Running { child: Child }
impl Drop for Running {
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
    fn wiki_command(&self, what: &str) -> Command {
        let mut command = self.script_command("wiki.mjs", what);
        command.args(["--kit", &self.options.kit]);
        command
    }
    /// One wiki.mjs call, its JSON request on stdin (overview takes it as --query). `{ status, error, ...extra }` comes back
    /// with that status and the rest of the object, so a 409 keeps the currentSha the page's conflict view needs.
    pub(super) fn wiki_once(&self, what: &str, body: Option<&Json>, project: Option<&str>) -> Result<(Reply, bool), Fail> {
        let mut command = self.wiki_command(what);
        if let Some(project) = project.filter(|p| !p.is_empty()) { command.args(["--project", project]); }
        let line = body.map(Json::stringify);
        let input = match (what, &line) {
            ("overview", Some(line)) => { command.args(["--query", line]); Vec::new() }
            (_, Some(line)) => format!("{line}\n").into_bytes(),
            _ => Vec::new(),
        };
        let got = run::capture_limit(&mut command, Some(input), Some(Duration::from_secs(90)), LIMIT)
            .map_err(|e| Fail { status: 502, message: format!("wiki: {e}"), kind: super::core::Kind::Plain })?;
        let value = std::str::from_utf8(&got.out).ok().and_then(json::parse).filter(|v| matches!(v, Json::Obj(_)) && got.over.is_none());
        let Some(Json::Obj(entries)) = value else {
            let why = js::trim(&String::from_utf8_lossy(&got.err)).to_string();
            return Fail::at(502, format!("wiki: {}", if why.is_empty() { "invalid response" } else { &why }));
        };
        let Some(status) = entries.iter().find(|(k, _)| k.lossy() == "status").map(|(_, v)| v.clone()) else {
            return Ok((Reply::Json(Json::Obj(entries).stringify()), true));
        };
        let status = match status { Json::Num(n) if n.fract() == 0.0 && (400.0..600.0).contains(&n) => n as u16, _ => 502 };
        let mut rest: Vec<_> = entries.into_iter().filter(|(k, _)| k.lossy() != "status").collect();
        if !rest.iter().any(|(k, v)| k.lossy() == "error" && matches!(v, Json::Str(_))) {
            rest.retain(|(k, _)| k.lossy() != "error");
            rest.push(("error".into(), Json::str("wiki request failed")));
        }
        Ok((Reply::Status(status, Json::Obj(rest).stringify()), false))
    }
    /// POST /api/wiki: a one-shot operation, or a streamed sync or question.
    pub(super) fn wiki(&self, body: &Json, request: &http::Request, stream: &mut &TcpStream) -> Result<Reply, Fail> {
        match body.get("op").and_then(Json::text).as_deref() {
            Some(op) if ONE_SHOT.contains(&op) => {
                if self.closing.load(Ordering::SeqCst) { return Fail::at(503, "server is closing"); }
                let (reply, ok) = self.wiki_once(op, Some(body), None)?;
                if ok && WRITES.contains(&op) { self.wiki_changed(); }
                Ok(reply)
            }
            Some(op @ ("sync" | "ask")) => {
                let reply = self.wiki_stream(op, &body.stringify(), request, stream);
                if op == "sync" { self.wiki_changed(); }
                reply
            }
            _ => Fail::at(400, "invalid operation"),
        }
    }
    /// The wiki changed: other pages see a new `wikiUpdatedAt` and fetch it again.
    fn wiki_changed(&self) {
        self.wiki_updated.fetch_add(1, Ordering::SeqCst);
        if !self.broadcast(true) { self.incomplete.store(true, Ordering::SeqCst); }
    }
    /// Passes the NDJSON lines of `wiki.mjs sync|ask` on, as ask.rs does for a question; closing the response stops it.
    fn wiki_stream(&self, what: &str, line: &str, request: &http::Request, stream: &mut &TcpStream) -> Result<Reply, Fail> {
        let mut command = self.wiki_command(what);
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let failed = |e: std::io::Error| Fail::new(format!("wiki: {e}"));
        let mut running = Running { child: command.spawn().map_err(failed)? };
        // Its input stays open: the end of it is how the run is stopped.
        if let Some(input) = running.child.stdin.as_mut() { input.write_all(format!("{line}\n").as_bytes()).and_then(|_| input.flush()).map_err(failed)?; }
        let (tell, lines) = mpsc::sync_channel::<String>(256);
        if let Some(out) = running.child.stdout.take() {
            super::spawn("todo-wiki", move || {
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
    /// Once a minute, when state.json turns auto-sync on, starts `wiki.mjs tick`, which decides whether a sync is due.
    /// Nothing is spawned when the file is absent or auto-sync is off, or while an earlier tick runs.
    pub(super) fn wiki_tick(&self, tick: &mut WikiTick) {
        if let Some(child) = tick.child.as_mut() {
            if matches!(child.try_wait(), Ok(None)) { return; }
            tick.child = None;
        }
        if Instant::now() < tick.next { return; }
        tick.next = Instant::now() + TICK_EVERY;
        if self.closing.load(Ordering::SeqCst) { return; }
        if std::env::var("SDLC_TODO_NO_AUTO_WIKI").is_ok_and(|v| v == "1") { return; }
        let Ok(text) = std::fs::read_to_string(wiki_state_path(&self.options.file)) else { return };
        let enabled = json::parse(&text).is_some_and(|v| matches!(v.get("config").and_then(|c| c.get("autoSync")).and_then(|a| a.get("enabled")), Some(Json::Bool(true))));
        if !enabled { return; }
        let mut command = self.wiki_command("tick");
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        match command.spawn() { Ok(child) => tick.child = Some(child), Err(error) => eprintln!("to-do wiki tick: {error}") }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_state_file_sits_beside_the_list() {
        assert_eq!(wiki_state_path("/a/b/todo.md"), js::join("/a/b", &["todo-wiki", "state.json"]));
        assert!(WRITES.iter().all(|op| ONE_SHOT.contains(op)));
    }
}
