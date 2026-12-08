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
    run::exec_file("bash", &args, Some(&cwd))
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
fn read(item: &Item, kit: &str) -> Result<Reading, Fail> {
    let previous = item.sdlc.clone().expect("a scoped item has a slug");
    let (current, error) = match status(kit, &item.project, &previous.slug) {
        Ok(stdout) => match feature(&stdout, &previous.slug) {
            Some(current) => (Some(current), String::new()),
            // The words land in todo.md, where the CLI records V8's: ask Node for exactly those.
            None => (None, helper::status_error(&stdout, &previous.slug)?),
        },
        Err(failed) => (None, failed.text()),
    };
    let current = current.unwrap_or_else(|| {
        // Prototype handoff reserves the slug before Sol creates the intent artifact.
        if core::is_prototype_slug(&previous.slug) && previous.phase == "intent" && previous.state.is_empty() &&
            (error.contains(&format!("feature not found: {}", previous.slug)) || error.contains("no .sdlc/config.md found")) {
            return previous.clone();
        }
        Sdlc { state: "BLOCKED".into(), action: one_line(&error), ..previous.clone() }
    });
    Ok(reading(item, previous, current))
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
    let fallback = in_parallel(missing.len(), |i| read(&items[missing[i]], kit))?;
    for (at, reading) in missing.into_iter().zip(fallback) { results[at] = Some(reading?); }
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
}
