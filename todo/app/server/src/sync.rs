//! Reads open sdlc items in project batches and records what changed.
use super::core::{self, Fail, Item, Kind, Reading, Sdlc};
use super::json::{self, Json};
use super::{helper, js, run};
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

const READERS: usize = 6;

pub fn script(kit: &str) -> String { js::join(kit, &["sdlc.sh"]) }

/// `sdlc.sh status <slug> --json` in the item's project.
pub fn status(kit: &str, project: &str, slug: &str) -> Result<String, run::Failed> {
    let cwd = core::project_path(project).map_err(|e| run::Failed { message: e.message, stderr: String::new() })?;
    status_output(kit, &cwd, Some(slug))
}

fn status_output(kit: &str, project: &str, slug: Option<&str>) -> Result<String, run::Failed> {
    let cwd = run::native_path(project)?;
    let script = script(kit);
    let mut args = vec![script.as_str(), "status"];
    args.extend(slug);
    args.push("--json");
    // A PWD naming the folder lets bash skip getcwd at start-up, which a busy synced folder can fail with EINTR;
    // sdlc.sh finds its .sdlc/config.md from $PWD. The physical path is what getcwd would have said, so a
    // symlinked project keeps reading the same store.
    let physical = if cfg!(windows) { None } else { std::fs::canonicalize(&cwd).ok().and_then(|p| p.to_str().map(String::from)) };
    let env: Vec<(&str, &str)> = physical.iter().map(|p| ("PWD", p.as_str())).collect();
    run::exec_file_env("bash", &args, Some(&cwd), &env)
}

/// The shell could not start or read its own folder, so the words may say nothing about the feature: bash losing getcwd
/// to EINTR, fork hitting EAGAIN, awk (or gawk) failing to open the config.md sdlc.sh has just found. A path may hold
/// spaces (synced-drive folders). core.mjs isEnvironmentError matches the same words.
pub fn is_environment_error(message: &str) -> bool {
    let message = one_line(message);
    let message = message.as_str();
    let word = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    let code = |name: &str| message.match_indices(name).any(|(at, _)| !word(message[..at].chars().next_back()) && !word(message[at + name.len()..].chars().next()));
    let config_at = |rest: &str| [".sdlc/config.md", ".sdlc\\config.md"].iter().any(|name| rest.match_indices(name).any(|(at, _)| {
        let tail = &rest[at + name.len()..];
        let tail = tail.strip_prefix(['\'', '"']).unwrap_or(tail);
        tail.chars().next().is_none_or(char::is_whitespace)
    }));
    let config = ["can't open file ", "cannot open file "].iter()
        .any(|opener| message.match_indices(opener).any(|(at, _)| config_at(&message[at + opener.len()..])));
    ["Interrupted system call", "Resource temporarily unavailable"].iter().any(|words| message.contains(words)) ||
        code("EAGAIN") || code("EINTR") || config
}
pub const STATUS_RETRY: std::time::Duration = std::time::Duration::from_millis(250);
/// How long an item keeps its last state while its status reads keep failing on the environment. A failing read at
/// least this long after the first, with no good read between, records BLOCKED with the words when it is the third or
/// later, or follows the previous failing read within this time; so a lasting fault (an unreadable config.md) still
/// shows however rarely it syncs, and two blips hours apart do not. core.mjs STATUS_KEEP_MS matches.
pub const STATUS_KEEP_MS: i64 = 10 * 60 * 1000;
pub fn app_log_path(file: &str) -> String { js::join(&js::dirname(file), &["todo-app.log"]) }
/// todo-sync-kept.json beside todo.md: { id: { slug, firstAt, lastAt, reads, blocked? } } in epoch milliseconds, for items
/// whose status read failed on the environment.
pub fn sync_kept_path(file: &str) -> String { js::join(&js::dirname(file), &["todo-sync-kept.json"]) }
static KEPT: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn private_file(path: &str, append: bool) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.create(true);
    if append { options.append(true); } else { options.write(true).truncate(true); }
    #[cfg(unix)]
    { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
    options.open(path)
}
fn read_kept(file: &str) -> Vec<(json::Text, Json)> {
    match std::fs::read_to_string(sync_kept_path(file)).ok().and_then(|text| json::parse(&text)) { Some(Json::Obj(entries)) => entries, _ => Vec::new() }
}
fn write_kept(file: &str, kept: Vec<(json::Text, Json)>) {
    use std::io::Write;
    let target = sync_kept_path(file);
    let written = if kept.is_empty() {
        match std::fs::remove_file(&target) { Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e), _ => Ok(()) }
    } else {
        let temp = format!("{target}.{}.tmp", std::process::id());
        private_file(&temp, false).and_then(|mut out| out.write_all(format!("{}\n", Json::Obj(kept).stringify()).as_bytes()))
            .and_then(|_| std::fs::rename(&temp, &target))
    };
    if let Err(error) = written { eprintln!("to-do sync count not written: {error}"); }
}
/// What one failing read means: whether the item still keeps its state, what to log, and minutes since the first.
struct Kept { keep: bool, say: &'static str, minutes: i64 }
/// Records one failing read at `now`.
fn note_kept(file: &str, item: &Item, slug: &str, now: i64) -> Kept {
    let _held = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    let mut kept = read_kept(file);
    let old = kept.iter().find(|(k, _)| k.lossy() == item.id).map(|(_, v)| v);
    let num = |v: &Json, key: &str| match v.get(key) { Some(Json::Num(n)) if n.is_finite() => Some(*n), _ => None };
    let episode = old.and_then(|v| match (v.get("slug"), num(v, "firstAt")) {
        (Some(Json::Str(s)), Some(first)) if s.lossy() == slug => {
            let reads = num(v, "reads").filter(|n| n.fract() == 0.0 && *n > 0.0).unwrap_or(1.0);
            let close = num(v, "lastAt").is_some_and(|last| now as f64 - last <= STATUS_KEEP_MS as f64);
            Some((first, reads, matches!(v.get("blocked"), Some(Json::Bool(true))), close))
        }
        _ => None,
    });
    let first_at = episode.map_or(now as f64, |(first, ..)| first);
    let reads = episode.map_or(0.0, |(_, reads, ..)| reads) + 1.0;
    // Two blips hours apart (a sleeping Mac) are not a lasting fault: a third read, or two within the window, is.
    let close = episode.is_some_and(|(.., close)| close);
    let keep = (now as f64 - first_at) < STATUS_KEEP_MS as f64 || !(reads >= 3.0 || (reads >= 2.0 && close));
    let say = match episode { None => "kept", Some((_, _, blocked, _)) if !keep && !blocked => "blocked", _ => "" };
    let mut fields = vec![("slug", Json::str(slug)), ("firstAt", Json::Num(first_at)), ("lastAt", Json::Num(now as f64)), ("reads", Json::Num(reads))];
    if !keep { fields.push(("blocked", Json::Bool(true))); }
    let entry = json::object(fields);
    match kept.iter_mut().find(|(k, _)| k.lossy() == item.id) { Some((_, v)) => *v = entry, None => kept.push((item.id.as_str().into(), entry)) }
    write_kept(file, kept);
    Kept { keep, say, minutes: ((now as f64 - first_at) / 60000.0).floor() as i64 }
}
/// The one place a good read (or a failure that is not the environment's) ends an episode.
fn clear_kept(file: &str, ids: &[&str]) {
    let _held = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    let mut kept = read_kept(file);
    let before = kept.len();
    kept.retain(|(k, _)| !ids.contains(&k.lossy().as_str()));
    if kept.len() != before { write_kept(file, kept); }
}
fn log_status_error(file: &str, item: &Item, slug: &str, what: &str) {
    use std::io::Write;
    let text = format!("{} to-do sync: {} {slug} {what}\n", js::iso(js::now_ms()), item.id);
    if let Err(error) = private_file(&app_log_path(file), true).and_then(|mut log| log.write_all(text.as_bytes())) { eprintln!("to-do sync log not written: {error}"); }
}

fn text(value: Option<&Json>) -> String {
    match value { Some(Json::Str(text)) => text.lossy(), Some(Json::Null) | None => String::new(), Some(other) => other.stringify() }
}
fn feature(stdout: &str, slug: &str) -> Option<Sdlc> {
    let value = json::parse(stdout)?;
    let Json::Arr(features) = value.get("features")? else { return None };
    let current = features.iter().find(|f| matches!(f.get("slug"), Some(Json::Str(s)) if s.lossy() == slug))?;
    let state = text(current.get("state"));
    (!state.is_empty()).then(|| Sdlc { slug: slug.into(), phase: text(current.get("phase")), state, action: text(current.get("action")) })
}
fn reading(item: &Item, previous: Sdlc, current: Sdlc) -> Reading {
    Reading { id: item.id.clone(), project: item.project.clone(), previous, current }
}
/// The reading, and whether it came from an environment failure (which keeps its episode open).
fn read(item: &Item, kit: &str, file: &str) -> Result<(Reading, bool), Fail> {
    let previous = item.sdlc.clone().expect("a scoped item has a slug");
    let mut retried = false;
    let (current, error) = loop {
        let (current, error) = match status(kit, &item.project, &previous.slug) {
            Ok(stdout) => match feature(&stdout, &previous.slug) {
                Some(current) => (Some(current), String::new()),
                // The words land in todo.md, where the CLI records V8's: ask Node for exactly those.
                None => (None, helper::status_error(&stdout, &previous.slug)?),
            },
            Err(failed) => (None, failed.text()),
        };
        if current.is_some() || !is_environment_error(&error) { break (current, error); }
        if !retried { retried = true; std::thread::sleep(STATUS_RETRY); continue; }
        // Twice in a row: keep the last real state for a while rather than record the environment as a block.
        let kept = note_kept(file, item, &previous.slug, js::now_ms());
        let words = one_line(&error);
        let state = if previous.state.is_empty() { "no state" } else { previous.state.as_str() };
        if kept.say == "kept" { log_status_error(file, item, &previous.slug, &format!("kept {state} — {words}")); }
        if kept.say == "blocked" { log_status_error(file, item, &previous.slug, &format!("BLOCKED after {} minutes of failing reads — {words}", kept.minutes)); }
        let current = if kept.keep { previous.clone() } else { Sdlc { state: "BLOCKED".into(), action: words, ..previous.clone() } };
        return Ok((reading(item, previous, current), true));
    };
    let current = current.unwrap_or_else(|| {
        // Prototype handoff reserves the slug before the worker creates the intent artifact.
        if core::is_prototype_slug(&previous.slug) && previous.phase == "intent" && previous.state.is_empty() &&
            (error.contains(&format!("feature not found: {}", previous.slug)) || error.contains("no .sdlc/config.md found")) {
            return previous.clone();
        }
        Sdlc { state: "BLOCKED".into(), action: one_line(&error), ..previous.clone() }
    });
    Ok((reading(item, previous, current), false))
}
/// Runs of line breaks as one space, trimmed.
fn one_line(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_break = false;
    for c in text.chars() {
        let is_break = matches!(c, '\r' | '\n');
        if !is_break { out.push(c); } else if !in_break { out.push(' '); }
        in_break = is_break;
    }
    js::trim(&out).into()
}
fn in_parallel<T: Send>(len: usize, read: impl Fn(usize) -> T + Sync) -> Result<Vec<T>, Fail> {
    let next = AtomicUsize::new(0);
    let work = || {
        let mut done = Vec::new();
        loop {
            let at = next.fetch_add(1, Ordering::Relaxed);
            if at >= len { break; }
            done.push((at, read(at)));
        }
        done
    };
    std::thread::scope(|scope| {
        // This thread reads too, so every item is read even when no other thread can start.
        let readers: Vec<_> = (1..READERS.min(len)).filter_map(|_| std::thread::Builder::new().spawn_scoped(scope, &work).ok()).collect();
        let mut all = work();
        for reader in readers { all.extend(reader.join().map_err(|_| Fail::new("a status reader failed"))?); }
        all.sort_unstable_by_key(|(at, _)| *at);
        Ok(all.into_iter().map(|(_, result)| result).collect())
    })
}
fn batch(kit: &str, project: &str, items: &[Item], indices: &[usize]) -> Option<Vec<(usize, Reading)>> {
    let value = json::parse(&status_output(kit, project, None).ok()?)?;
    let Json::Arr(features) = value.get("features")? else { return None };
    let mut by_slug = HashMap::new();
    for feature in features {
        if let Some(Json::Str(slug)) = feature.get("slug") { by_slug.entry(slug.lossy()).or_insert(feature); }
    }
    Some(indices.iter().filter_map(|&at| {
        let item = &items[at];
        let previous = item.sdlc.as_ref()?;
        let current = by_slug.get(&previous.slug)?;
        let Some(Json::Str(state)) = current.get("state") else { return None };
        if state.lossy().is_empty() || ["phase", "action"].iter().any(|key| !matches!(current.get(key), None | Some(Json::Null | Json::Str(_)))) { return None; }
        let current = Sdlc { slug: previous.slug.clone(), phase: text(current.get("phase")), state: state.lossy(), action: text(current.get("action")) };
        Some((at, reading(item, previous.clone(), current)))
    }).collect())
}
fn readings(file: &str, kit: &str, only: &str) -> Result<Vec<Reading>, Fail> {
    let items = core::scoped(file, only)?;
    let mut groups = HashMap::<std::path::PathBuf, (String, Vec<usize>)>::new();
    if only.is_empty() {
        for (at, item) in items.iter().enumerate() {
            if let Ok(project) = core::project_path(&item.project) {
                // MSYS absolute paths are translated by status_output.
                let key = if cfg!(windows) { project.as_str().into() } else {
                    std::fs::canonicalize(&project).unwrap_or_else(|_| project.as_str().into())
                };
                groups.entry(key).or_insert_with(|| (project, Vec::new())).1.push(at);
            }
        }
    }
    let groups: Vec<_> = groups.into_values().filter(|(_, indices)| indices.len() > 1).collect();
    let mut results: Vec<_> = (0..items.len()).map(|_| None).collect();
    for (at, reading) in in_parallel(groups.len(), |i| {
        let (project, indices) = &groups[i];
        batch(kit, project, &items, indices)
    })?.into_iter().flatten().flatten() { results[at] = Some(reading); }
    let missing: Vec<_> = (0..items.len()).filter(|&at| results[at].is_none()).collect();
    let fallback = in_parallel(missing.len(), |i| read(&items[missing[i]], kit, file))?;
    let mut environment = std::collections::HashSet::new();
    for (at, read) in missing.into_iter().zip(fallback) {
        let (reading, failed) = read?;
        if failed { environment.insert(at); }
        results[at] = Some(reading);
    }
    let cleared: Vec<&str> = (0..items.len()).filter(|at| !environment.contains(at)).map(|at| items[at].id.as_str()).collect();
    clear_kept(file, &cleared);
    Ok(results.into_iter().flatten().collect())
}
/// core.sync: `only` limits the status calls to one item id.
pub fn sync(list: &core::List, kit: &str, only: &str) -> Result<(), Fail> {
    loop {
        let readings = readings(&list.file, kit, only)?;
        match core::apply_readings(list, &readings, only) { Err(error) if error.kind == Kind::SyncChanged => continue, other => return other }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn batch_reads_open_slugs_once_and_falls_back_in_item_order() {
        let dir = std::env::temp_dir().join(format!("sdlc-sync-batch-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let kit = dir.to_str().unwrap();
        let calls = dir.join("sdlc.sh.calls");
        let file = dir.join("todo.md");
        let prototype = "prototype-12345678-1234-4123-8123-123456789abc";
        let slugs = ["active", "constructor", "archived", "missing", prototype];
        let items: String = slugs.iter().map(|slug| format!("- [ ] {slug}\n  - project: {kit}\n  - sdlc: {slug} · intent\n\n")).collect();
        fs::write(&file, format!("## Open\n\n{items}## Done\n")).unwrap();
        fs::write(dir.join("sdlc.sh"), r#"printf '%s\n' "$2" >> "$0.calls"
case "$2" in
  --json) printf '%s\n' '{"features":[{"slug":"active","phase":"plan","state":"READY","action":"build"},{"slug":"constructor","phase":"plan","state":"READY","action":"build"}]}' ;;
  archived) printf '%s\n' '{"features":[{"slug":"archived","phase":"done","state":"DONE","action":"shipped"}]}' ;;
  missing) printf 'sdlc: feature not found: missing\nretry later\n' >&2; exit 2 ;;
  prototype-*) printf 'sdlc: feature not found: %s\n' "$2" >&2; exit 2 ;;
  *) printf '{"features":[{"slug":"%s","phase":"plan","state":"READY","action":"build"}]}\n' "$2" ;;
esac
"#).unwrap();
        let file = file.to_str().unwrap();
        let all = readings(file, kit, "").unwrap();
        assert_eq!(all.iter().map(|r| r.current.slug.as_str()).collect::<Vec<_>>(), slugs);
        assert_eq!(all.iter().map(|r| r.current.state.as_str()).collect::<Vec<_>>(), ["READY", "READY", "DONE", "BLOCKED", ""]);
        assert_eq!(all[3].current.action, "sdlc: feature not found: missing retry later");
        let log = fs::read_to_string(&calls).unwrap();
        let mut invoked: Vec<_> = log.lines().collect();
        invoked.sort_unstable();
        assert_eq!(invoked, ["--json", "archived", "missing", prototype]);
        fs::write(&calls, "").unwrap();
        for r in &all {
            let single = readings(file, kit, &r.id).unwrap();
            assert_eq!(single.len(), 1);
            assert!(single[0].current == r.current);
        }
        assert_eq!(fs::read_to_string(&calls).unwrap().lines().collect::<Vec<_>>(), slugs);
        fs::remove_dir_all(dir).unwrap();
    }

    const SHELL_INIT: &str = "shell-init: error retrieving current directory: getcwd: cannot access parent directories: Interrupted system call";
    /// A kit whose sdlc.sh fails with `failures`, one per call, then answers `state` for the slug `probe`.
    fn flaky(name: &str, failures: &[&str], state: &str) -> (std::path::PathBuf, String) {
        let dir = std::env::temp_dir().join(format!("sdlc-sync-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        for (i, words) in failures.iter().enumerate().filter(|(_, w)| !w.is_empty()) { fs::write(dir.join(format!("fail{i}")), format!("{words}\n")).unwrap(); }
        fs::write(dir.join("sdlc.sh"), format!(r#"n=$(cat "$0.calls" 2>/dev/null | wc -l | tr -d ' '); printf '%s\n' "$PWD" >> "$0.calls"
if [ -f "$(dirname "$0")/fail$n" ]; then cat "$(dirname "$0")/fail$n" >&2; exit 1; fi
printf '%s\n' '{{"features":[{{"slug":"probe","phase":"build","state":"{state}","action":"verify failed: S1"}}]}}'
"#)).unwrap();
        let file = dir.join("todo.md");
        let kit = dir.to_str().unwrap().to_string();
        fs::write(&file, format!("## Open\n\n- [ ] probe\n  - project: {kit}\n  - sdlc: probe · plan · NEEDS-HUMAN — approve plan --human\n\n## Done\n")).unwrap();
        (dir, kit)
    }
    fn read_once(dir: &std::path::Path, kit: &str) -> Reading {
        let file = dir.join("todo.md");
        let mut all = readings(file.to_str().unwrap(), kit, "").unwrap();
        assert_eq!(all.len(), 1);
        all.remove(0)
    }

    #[test]
    fn a_shell_start_error_is_retried_once_with_the_project_as_pwd() {
        let (dir, kit) = flaky("retry", &[SHELL_INIT], "READY");
        let r = read_once(&dir, &kit);
        assert_eq!((r.current.state.as_str(), r.current.phase.as_str()), ("READY", "build"));
        let pwd = fs::canonicalize(&dir).unwrap();
        assert_eq!(fs::read_to_string(dir.join("sdlc.sh.calls")).unwrap(), format!("{0}\n{0}\n", pwd.display()));
        assert!(!dir.join("todo-app.log").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_answer_given_before_a_read_finds_a_new_gate_stays_unread() {
        let (dir, kit) = flaky("answered", &[], "NEEDS-HUMAN");
        let file = dir.join("todo.md");
        let at = "2026-12-22 09:";
        fs::write(&file, format!("## Open\n\n- [ ] probe\n  - project: {kit}\n  - sdlc: probe · plan · READY — write PLAN.md\n  - {at}11 agent: waiting — may I save?\n  - {at}22 human: reply — yes\n\n## Done\n")).unwrap();
        let list = core::List::new(file.to_str().unwrap());
        sync(&list, &kit, "").unwrap();
        let item = &core::load(file.to_str().unwrap()).unwrap().items[0];
        assert_eq!((item.status, item.unread), (core::Status::Workable, 1));
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains("sdlc: NEEDS-HUMAN — verify failed: S1") && text.contains("agent: answer kept"), "{text}");
        // An older answer was handed over at a gate that a newer gate replaces: the wait that closed it outlives compaction.
        fs::write(&file, format!("## Open\n\n- [ ] probe\n  - project: {kit}\n  - sdlc: probe · plan · NEEDS-HUMAN — old gate\n  - {at}11 agent: waiting — may I save?\n  - {at}22 human: reply — yes\n  - {at}23 sdlc: NEEDS-HUMAN — old gate\n  - {at}24 human: reply — short plan\n\n## Done\n")).unwrap();
        for _ in 0..2 { sync(&list, &kit, "").unwrap(); }
        let item = &core::load(file.to_str().unwrap()).unwrap().items[0];
        assert_eq!((item.status, item.unread), (core::Status::Workable, 1));
        fs::remove_dir_all(dir).unwrap();
    }

    const MIN: i64 = 60 * 1000;
    fn item_id(dir: &std::path::Path) -> String { core::scoped(dir.join("todo.md").to_str().unwrap(), "").unwrap()[0].id.clone() }
    fn kept_entry(dir: &std::path::Path, id: &str, first_ago: i64, last_ago: i64) {
        let now = js::now_ms();
        fs::write(dir.join("todo-sync-kept.json"), format!(r#"{{"{id}":{{"slug":"probe","firstAt":{},"lastAt":{}}}}}"#, now - first_ago, now - last_ago)).unwrap();
    }
    fn log_lines(dir: &std::path::Path) -> Vec<String> { fs::read_to_string(dir.join("todo-app.log")).unwrap().lines().map(String::from).collect() }

    #[test]
    fn a_burst_inside_the_window_keeps_the_state_and_logs_once() {
        use std::os::unix::fs::PermissionsExt;
        let config = "awk: can't open file /Users/u/Mobile Documents/p/.sdlc/config.md  source line number 6";
        let mut failures = vec![SHELL_INIT, "spawn bash EAGAIN"];
        failures.extend(std::iter::repeat_n(config, 8));
        let (dir, kit) = flaky("burst", &failures, "READY");
        for _ in 0..5 {
            let r = read_once(&dir, &kit);
            assert!(r.current == r.previous);
        }
        let lines = log_lines(&dir);
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert!(lines[0].ends_with(" probe kept NEEDS-HUMAN — spawn bash EAGAIN"), "{}", lines[0]);
        for name in ["todo-app.log", "todo-sync-kept.json"] {
            assert_eq!(fs::metadata(dir.join(name)).unwrap().permissions().mode() & 0o777, 0o600, "{name}");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failing_read_a_window_after_the_first_blocks_once_and_a_good_read_clears() {
        let config = "awk: fatal: cannot open file `/p/My Drive/.sdlc/config.md' for reading: Permission denied";
        let (dir, kit) = flaky("window", &[config; 4], "READY");
        kept_entry(&dir, &item_id(&dir), 11 * MIN, MIN);
        for _ in 0..2 {
            let r = read_once(&dir, &kit);
            assert_eq!((r.current.state.as_str(), r.current.action.as_str()), ("BLOCKED", config));
        }
        let lines = log_lines(&dir);
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert!(lines[0].contains(&format!(" probe BLOCKED after 11 minutes of failing reads — {config}")), "{}", lines[0]);
        assert_eq!(read_once(&dir, &kit).current.state, "READY");
        assert!(!dir.join("todo-sync-kept.json").exists(), "a good read clears the episode");
        fs::remove_dir_all(dir).unwrap();
    }

    /// Moves the item's episode back in time, as if its syncs ran `ago` apart.
    fn age(dir: &std::path::Path, id: &str, ago: i64) {
        let path = dir.join("todo-sync-kept.json");
        let Some(Json::Obj(mut kept)) = json::parse(&fs::read_to_string(&path).unwrap()) else { panic!("no sidecar") };
        let (_, Json::Obj(fields)) = kept.iter_mut().find(|(k, _)| k.lossy() == id).unwrap() else { panic!("no entry") };
        for (key, value) in fields.iter_mut() {
            if let (true, Json::Num(n)) = (["firstAt", "lastAt"].contains(&key.lossy().as_str()), &mut *value) { *n -= ago as f64; }
        }
        fs::write(path, Json::Obj(kept).stringify()).unwrap();
    }

    /// Reads every `gap` minutes; returns the states seen, read by read.
    fn cadence(name: &str, gap: i64, reads: usize) -> (Vec<String>, Vec<String>) {
        let (dir, kit) = flaky(name, &vec!["spawn bash EAGAIN"; 2 * reads], "READY");
        let id = item_id(&dir);
        let states = (0..reads).map(|i| {
            if i > 0 { age(&dir, &id, gap * MIN); }
            read_once(&dir, &kit).current.state
        }).collect();
        let lines = log_lines(&dir);
        fs::remove_dir_all(dir).unwrap();
        (states, lines)
    }

    #[test]
    fn a_lasting_fault_blocks_at_the_third_read_when_rare_and_at_ten_minutes_when_frequent() {
        for (gap, expected) in [(15, ["NEEDS-HUMAN", "NEEDS-HUMAN", "BLOCKED"]), (180, ["NEEDS-HUMAN", "NEEDS-HUMAN", "BLOCKED"]), (5, ["NEEDS-HUMAN", "NEEDS-HUMAN", "BLOCKED"])] {
            let (states, lines) = cadence(&format!("cadence-{gap}"), gap, 3);
            assert_eq!(states, expected, "{gap}-minute cadence");
            assert_eq!(lines.len(), 2, "{lines:?}");
            assert!(lines[1].ends_with(&format!(" probe BLOCKED after {} minutes of failing reads — spawn bash EAGAIN", 2 * gap)), "{}", lines[1]);
        }
        let (states, _) = cadence("blips", 180, 2);
        assert_eq!(states, ["NEEDS-HUMAN", "NEEDS-HUMAN"], "two blips hours apart stay kept");
    }

    #[test]
    fn single_failures_separated_by_good_reads_never_block() {
        let (dir, kit) = flaky("single", &["spawn bash EAGAIN", "spawn bash EAGAIN", "", "spawn bash EAGAIN", "spawn bash EAGAIN"], "READY");
        let id = item_id(&dir);
        assert_eq!(read_once(&dir, &kit).current.state, "NEEDS-HUMAN");
        age(&dir, &id, 15 * MIN);
        assert_eq!(read_once(&dir, &kit).current.state, "READY");
        assert!(!dir.join("todo-sync-kept.json").exists());
        assert_eq!(read_once(&dir, &kit).current.state, "NEEDS-HUMAN", "a new single failure keeps the state");
        let kept = json::parse(&fs::read_to_string(dir.join("todo-sync-kept.json")).unwrap()).unwrap();
        assert!(matches!(kept.get(&id).and_then(|v| v.get("reads")), Some(Json::Num(n)) if *n == 1.0));
        assert!(!fs::read_to_string(dir.join("todo-app.log")).unwrap().contains("BLOCKED"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_good_batch_read_clears_the_episode_of_every_item_it_read() {
        let dir = std::env::temp_dir().join(format!("sdlc-sync-batch-clear-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let kit = dir.to_str().unwrap();
        fs::write(dir.join("sdlc.sh"), r#"printf '%s\n' '{"features":[{"slug":"probe","phase":"build","state":"READY"},{"slug":"other","phase":"build","state":"READY"}]}'
"#).unwrap();
        let file = dir.join("todo.md");
        fs::write(&file, format!("## Open\n\n- [ ] A\n  - project: {kit}\n  - sdlc: probe · plan\n\n- [ ] B\n  - project: {kit}\n  - sdlc: other · plan\n\n## Done\n")).unwrap();
        let file = file.to_str().unwrap();
        let ids: Vec<_> = core::scoped(file, "").unwrap().into_iter().map(|i| i.id).collect();
        let now = js::now_ms();
        fs::write(dir.join("todo-sync-kept.json"), format!(r#"{{"{}":{{"slug":"probe","firstAt":{},"lastAt":{}}},"{}":{{"slug":"other","firstAt":{},"lastAt":{}}}}}"#,
            ids[0], now - 9 * MIN, now - MIN, ids[1], now - 9 * MIN, now - MIN)).unwrap();
        assert_eq!(readings(file, kit, "").unwrap().len(), 2);
        assert!(!dir.join("todo-sync-kept.json").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_getcwd_failure_that_is_not_eintr_or_eagain_is_a_block_at_once() {
        let denied = "shell-init: error retrieving current directory: getcwd: cannot access parent directories: Permission denied";
        let (dir, kit) = flaky("denied", &[denied], "READY");
        let r = read_once(&dir, &kit);
        assert_eq!((r.current.state.as_str(), r.current.action.as_str()), ("BLOCKED", denied));
        assert_eq!(fs::read_to_string(dir.join("sdlc.sh.calls")).unwrap().lines().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_genuine_blocked_and_a_real_failure_are_still_recorded() {
        let (dir, kit) = flaky("genuine", &[], "BLOCKED");
        let r = read_once(&dir, &kit);
        assert_eq!((r.current.state.as_str(), r.current.action.as_str()), ("BLOCKED", "verify failed: S1"));
        fs::remove_dir_all(&dir).unwrap();
        let (dir, kit) = flaky("real", &["sdlc: unknown slug: probe"], "READY");
        let r = read_once(&dir, &kit);
        assert_eq!((r.current.state.as_str(), r.current.action.as_str()), ("BLOCKED", "sdlc: unknown slug: probe"));
        assert_eq!(fs::read_to_string(dir.join("sdlc.sh.calls")).unwrap().lines().count(), 1);
        assert!(!dir.join("todo-app.log").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn environment_words_match_core_mjs() {
        for words in [SHELL_INIT, "spawn bash EAGAIN", "read: Interrupted system call", "fork: Resource temporarily unavailable",
            "awk: can't open file /p/.sdlc/config.md  source line number 6",
            "awk: can't open file /Users/u/Library/Mobile Documents/My Drive/p/.sdlc/config.md",
            "awk: fatal: cannot open file `/p/OneDrive - Org/.sdlc/config.md' for reading: Permission denied",
            "awk: fatal: cannot open file \"C:\\Users\\u\\My Drive\\p\\.sdlc\\config.md\" for reading: No such file or directory"] {
            assert!(is_environment_error(words), "{words}");
        }
        for words in ["sdlc: no .sdlc/config.md found", "feature not found: probe", "verify failed: S1", "awk: can't open file /p/notes.md", "XEAGAIN",
            "awk: can't open file /p/.sdlc/config.mdx",
            "shell-init: error retrieving current directory: getcwd: cannot access parent directories: Permission denied",
            "shell-init: error retrieving current directory: getcwd: cannot access parent directories: Operation not permitted"] {
            assert!(!is_environment_error(words), "{words}");
        }
    }
}
