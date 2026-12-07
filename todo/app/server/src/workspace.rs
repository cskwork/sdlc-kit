//! The shared workspace state and the display-only metadata shown beside it.
use crate::core::{self, Fail};
use crate::js;
use crate::json::{self, object, Json};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Read;

const STATE_LIMIT: usize = 64 * 1024;

fn path_setting(name: &str, fallback: impl FnOnce() -> String) -> String {
    js::env(name).filter(|path| !path.is_empty()).unwrap_or_else(fallback)
}

pub fn workspace_path(todo_file: &str) -> String {
    path_setting("SDLC_TODO_WORKSPACE", || js::join(&js::dirname(todo_file), &["workspace.json"]))
}

pub fn read_state(file: &str) -> (String, &'static str) {
    let empty = |error| ("null".into(), error);
    let metadata = match fs::metadata(file) {
        Ok(metadata) if metadata.is_file() => metadata,
        Ok(_) => return empty("workspace not readable"),
        Err(error) if matches!(js::errno(&error).0.as_str(), "ENOENT" | "ENOTDIR") => return empty(""),
        Err(_) => return empty("workspace not readable"),
    };
    if metadata.len() > STATE_LIMIT as u64 { return empty("workspace too large"); }
    let mut bytes = Vec::new();
    if let Err(error) = File::open(file).and_then(|file| file.take((STATE_LIMIT + 1) as u64).read_to_end(&mut bytes)) {
        return empty(if matches!(js::errno(&error).0.as_str(), "ENOENT" | "ENOTDIR") { "" } else { "workspace not readable" });
    }
    if bytes.len() > STATE_LIMIT { return empty("workspace too large"); }
    match std::str::from_utf8(&bytes).ok().and_then(json::parse) {
        Some(state @ Json::Obj(_)) => (state.stringify(), ""),
        Some(_) => empty("workspace is not a JSON object"),
        None => empty("workspace is not valid JSON"),
    }
}

pub fn write_state(file: &str, state: &Json) -> Result<String, Fail> {
    if !matches!(state, Json::Obj(_)) { return Fail::at(400, "invalid state"); }
    let text = state.stringify();
    if text.len() > STATE_LIMIT { return Fail::at(413, "state too large"); }
    let dir = js::dirname(file);
    fs::create_dir_all(&dir).map_err(|error| Fail::io(&error, "mkdir", &dir))?;
    let temp = js::join(&dir, &[&format!(".workspace.{}.tmp", js::uuid().map_err(Fail::new)?)]);
    core::write_private(&temp, file, &text)?;
    Ok(text)
}

pub fn hermes_profiles() -> Json {
    let dir = path_setting("SDLC_HERMES_PROFILES", || js::join(&js::home(), &[".hermes", "profiles"]));
    Json::Arr(profiles_in(&dir))
}

fn profiles_in(dir: &str) -> Vec<Json> {
    let Ok(entries) = fs::read_dir(dir) else { return Vec::new() };
    let mut profiles: Vec<_> = entries.filter_map(Result::ok).filter_map(|entry| {
        if !entry.file_type().ok()?.is_dir() { return None; }
        let name = entry.file_name().into_string().ok()?;
        if !(1..=64).contains(&name.len()) || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) {
            return None;
        }
        let path = entry.path();
        let has_config = ["config.yaml", "SOUL.md", "profile.json"].iter().any(|file| path.join(file).exists());
        Some((name, has_config))
    }).collect();
    profiles.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    profiles.into_iter().map(|(name, has_config)| {
        object(vec![("name", Json::str(&name)), ("hasConfig", Json::Bool(has_config))])
    }).collect()
}

fn read_metadata(file: &str) -> Option<Json> {
    if !fs::metadata(file).ok()?.is_file() { return None; }
    json::parse(&String::from_utf8_lossy(&fs::read(file).ok()?))
}

fn display_text(value: Option<&Json>) -> String {
    value.and_then(Json::text).map_or_else(String::new, |s| js::trim(&s).to_owned())
}

fn percent(value: Option<&Json>) -> Option<Json> {
    value.filter(|v| matches!(v, Json::Num(n) if n.is_finite())).cloned()
}

fn display_quota(row: &Json) -> Option<Json> {
    let provider = display_text(row.get("provider"));
    if provider.is_empty() { return None; }
    let source = display_text(row.get("source"));
    Some(object(vec![
        ("provider", Json::str(&provider)),
        ("account", Json::str(&display_text(row.get("account")))),
        ("window5hPct", percent(row.get("window5hPct")).unwrap_or(Json::Null)),
        ("windowWeeklyPct", percent(row.get("windowWeeklyPct")).unwrap_or(Json::Null)),
        ("resetIn", Json::str(&display_text(row.get("resetIn")))),
        ("status", Json::str(&display_text(row.get("status")))),
        ("source", Json::str(if source.is_empty() { "todo-quotas.json" } else { &source })),
    ]))
}

fn reset_time(window: Option<&Json>) -> Option<Json> {
    let value = window?.get("resets_at")?;
    let date = value.text()?;
    valid_reset(&date).then(|| value.clone())
}

fn valid_reset(date: &str) -> bool {
    let [y1, y2, y3, y4, b'-', m1, m2, b'-', d1, d2, b'T', h1, h2, b':', n1, n2, b':', s1, s2, suffix @ ..] = date.as_bytes() else {
        return false;
    };
    let pair = |a: &u8, b: &u8| (a.is_ascii_digit() && b.is_ascii_digit()).then(|| (a - b'0') * 10 + b - b'0');
    let (Some(month), Some(day), Some(hour), Some(minute), Some(second)) =
        (pair(m1, m2), pair(d1, d2), pair(h1, h2), pair(n1, n2), pair(s1, s2))
    else { return false };
    if ![y1, y2, y3, y4].iter().all(|b| b.is_ascii_digit()) || !(1..=12).contains(&month)
        || !(1..=31).contains(&day) || hour > 24 || minute > 59 || second > 59 {
        return false;
    }
    let (fraction, zone) = if let Some(fraction) = suffix.strip_prefix(b".") {
        let len = fraction.iter().take_while(|b| b.is_ascii_digit()).count();
        if len == 0 { return false; }
        fraction.split_at(len)
    } else {
        (&[][..], suffix)
    };
    if hour == 24 && (minute != 0 || second != 0 || fraction.iter().take(3).any(|b| *b != b'0')) { return false; }
    match zone {
        b"Z" => true,
        [b'+' | b'-', h1, h2, b':', m1, m2] => pair(h1, h2).is_some_and(|h| h < 24) && pair(m1, m2).is_some_and(|m| m < 60),
        _ => false,
    }
}

fn usage_quota(snapshot: &Json) -> Option<Json> {
    let last_good = snapshot.get("lastGood").filter(|value| **value != Json::Null);
    let usage = last_good.or_else(|| snapshot.get("usage").filter(|value| **value != Json::Null)).unwrap_or(snapshot);
    let (five_hour, weekly) = (usage.get("five_hour"), usage.get("seven_day"));
    let utilization = |window: Option<&Json>| {
        window.and_then(|w| percent(w.get("utilization")).or_else(|| percent(w.get("pct"))))
    };
    let (five_hour_pct, weekly_pct) = (utilization(five_hour), utilization(weekly));
    if five_hour_pct.is_none() && weekly_pct.is_none() { return None; }
    Some(object(vec![
        ("provider", Json::str("Claude Code")),
        ("account", Json::str(if last_good.is_some() { "cached" } else { "active" })),
        ("window5hPct", five_hour_pct.unwrap_or(Json::Null)),
        ("windowWeeklyPct", weekly_pct.unwrap_or(Json::Null)),
        ("resetIn", reset_time(five_hour).or_else(|| reset_time(weekly)).unwrap_or_else(|| Json::str(""))),
        ("status", Json::str("ok")),
        ("source", Json::str("cswap-cache")),
    ]))
}

fn values(json: &Json) -> Vec<&Json> {
    match json {
        Json::Obj(entries) => entries.iter().map(|(_, value)| value).collect(),
        Json::Arr(entries) => entries.iter().collect(),
        _ => Vec::new(),
    }
}

fn cache_quota(dir: &str) -> Option<Json> {
    let cache = read_metadata(&js::join(dir, &["cache", "usage.json"]))?;
    if let Some(quota) = usage_quota(&cache) { return Some(quota); }
    let mut entries = values(cache.get("accounts").filter(|value| matches!(value, Json::Obj(_) | Json::Arr(_))).unwrap_or(&cache));
    let fetched_at = |entry: &Json| match entry.get("fetchedAt") {
        Some(Json::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    };
    entries.sort_by(|a, b| fetched_at(b).total_cmp(&fetched_at(a)));
    entries.into_iter().find_map(usage_quota)
}

pub fn quotas(todo_file: &str) -> Json {
    let cswap = path_setting("SDLC_CSWAP_DIR", || js::join(&js::home(), &[".claude-swap-backup"]));
    Json::Arr(quotas_in(&js::dirname(todo_file), &cswap))
}

fn quotas_in(todo_dir: &str, cswap_dir: &str) -> Vec<Json> {
    let configured = read_metadata(&js::join(todo_dir, &["todo-quotas.json"]));
    let rows = match configured.as_ref() {
        Some(Json::Arr(rows)) => rows.as_slice(),
        Some(file) => match file.get("quotas") { Some(Json::Arr(rows)) => rows.as_slice(), _ => &[] },
        None => &[],
    };
    let mut providers = HashSet::new();
    let mut quotas: Vec<_> = rows.iter().filter_map(display_quota)
        .filter(|row| row.get("provider").and_then(Json::text).is_some_and(|provider| providers.insert(provider)))
        .collect();
    if !providers.contains("Claude Code") {
        quotas.extend(cache_quota(cswap_dir));
    }
    quotas
}

const BYTES_PER_GIB: f64 = (1_u64 << 30) as f64;

fn recommend_lanes(cpu_cores: usize, perf_cores: Option<usize>, mem_total_gb: Option<f64>) -> usize {
    let cpu_rec = perf_cores.filter(|&cores| cores > 0)
        .map_or(cpu_cores / 3, |cores| cores - 1).max(1);
    let mem_rec = mem_total_gb.filter(|&gb| gb > 0.0)
        .map_or(cpu_rec, |gb| (((gb - 12.0) / 6.0).floor() as usize).max(1));
    cpu_rec.min(mem_rec).clamp(1, 8)
}

#[derive(Default)]
struct HostSample {
    cpu_model: Option<&'static str>,
    perf_cores: Option<usize>,
    eff_cores: Option<usize>,
    mem_total: Option<u64>,
    mem_available: Option<u64>,
    cpu_busy_pct: Option<f64>,
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn load_averages() -> [Option<f64>; 2] {
    #[cfg(target_os = "macos")]
    use libc::getloadavg;
    // The Linux libc exports getloadavg, but the Rust libc crate does not declare it.
    #[cfg(target_os = "linux")]
    unsafe extern "C" {
        fn getloadavg(loadavg: *mut libc::c_double, count: libc::c_int) -> libc::c_int;
    }
    let mut loads = [0.0; 2];
    // SAFETY: the array has space for both requested doubles.
    let count = unsafe { getloadavg(loads.as_mut_ptr(), loads.len() as libc::c_int) };
    std::array::from_fn(|i| {
        (count > i as libc::c_int && loads[i].is_finite() && loads[i] >= 0.0)
            .then(|| (loads[i] * 100.0).round() / 100.0)
    })
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn load_averages() -> [Option<f64>; 2] {
    [None, None]
}

#[cfg(target_os = "macos")]
mod mach {
    use super::HostSample;
    use std::ffi::CStr;
    use std::mem::{size_of, MaybeUninit};
    use std::ptr;
    use std::sync::{Mutex, OnceLock};

    #[derive(Default)]
    struct Hardware {
        cpu_model: Option<String>,
        perf_cores: Option<usize>,
        eff_cores: Option<usize>,
        mem_total: Option<u64>,
    }

    fn sysctl<T>(name: &CStr, mut value: T) -> Option<T> {
        let mut len = size_of::<T>();
        // SAFETY: callers provide integer or byte-array storage, valid for any bytes written.
        // The kernel gets its size and a null input pointer for a read-only query.
        let result = unsafe {
            libc::sysctlbyname(name.as_ptr(), ptr::from_mut(&mut value).cast(), &mut len, ptr::null_mut(), 0)
        };
        (result == 0).then_some(value)
    }

    fn core_count(name: &CStr) -> Option<usize> {
        sysctl(name, 0_u32).filter(|&count| count > 0).map(|count| count as usize)
    }

    fn host_port() -> libc::mach_port_t {
        // Retain a single send right for the process lifetime. libc deprecates this
        // binding in favor of a separate crate, which this server does not need.
        static HOST: OnceLock<libc::mach_port_t> = OnceLock::new();
        #[allow(deprecated)]
        *HOST.get_or_init(|| unsafe { libc::mach_host_self() })
    }

    fn available_memory() -> Option<u64> {
        let mut stats = MaybeUninit::<libc::vm_statistics64>::zeroed();
        let mut count = libc::HOST_VM_INFO64_COUNT;
        // SAFETY: the output buffer has the layout and size required by HOST_VM_INFO64.
        let result = unsafe {
            libc::host_statistics64(host_port(), libc::HOST_VM_INFO64, stats.as_mut_ptr().cast(), &mut count)
        };
        if result != libc::KERN_SUCCESS { return None; }
        // The buffer starts zeroed to cover trailing fields omitted by older kernels.
        let stats = unsafe { stats.assume_init() };
        let page_size = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
        let pages = u64::from(stats.free_count) + u64::from(stats.inactive_count) + u64::from(stats.speculative_count);
        (page_size > 0).then(|| pages * page_size as u64)
    }

    fn cpu_busy_pct() -> Option<f64> {
        static PREVIOUS: Mutex<Option<[u32; 4]>> = Mutex::new(None);
        let mut previous = PREVIOUS.lock().ok()?;
        let mut ticks = [0_u32; 4];
        let mut count = libc::HOST_CPU_LOAD_INFO_COUNT;
        // SAFETY: HOST_CPU_LOAD_INFO writes four 32-bit counters into this array.
        let result = unsafe {
            libc::host_statistics(host_port(), libc::HOST_CPU_LOAD_INFO, ticks.as_mut_ptr().cast(), &mut count)
        };
        if result != libc::KERN_SUCCESS || count != libc::HOST_CPU_LOAD_INFO_COUNT { return None; }
        let before = previous.replace(ticks)?;
        let deltas: [u64; 4] = std::array::from_fn(|i| u64::from(ticks[i].wrapping_sub(before[i])));
        let total: u64 = deltas.iter().sum();
        let idle = deltas[libc::CPU_STATE_IDLE as usize];
        (total > 0).then(|| ((total - idle) as f64 / total as f64 * 100.0).round())
    }

    pub(super) fn sample() -> HostSample {
        static HARDWARE: OnceLock<Hardware> = OnceLock::new();
        let info = HARDWARE.get_or_init(|| Hardware {
            cpu_model: sysctl(c"machdep.cpu.brand_string", [0_u8; 128]).and_then(|bytes| {
                let brand = CStr::from_bytes_until_nul(&bytes).ok()?.to_str().ok()?;
                Some(brand.trim().chars().take(80).collect())
            }),
            perf_cores: core_count(c"hw.perflevel0.physicalcpu"),
            eff_cores: core_count(c"hw.perflevel1.physicalcpu"),
            mem_total: sysctl(c"hw.memsize", 0_u64),
        });
        HostSample {
            cpu_model: info.cpu_model.as_deref(),
            perf_cores: info.perf_cores,
            eff_cores: info.eff_cores,
            mem_total: info.mem_total,
            mem_available: available_memory(),
            cpu_busy_pct: cpu_busy_pct(),
        }
    }
}

#[cfg(target_os = "macos")]
use mach::sample as host_sample;

#[cfg(target_os = "linux")]
fn host_sample() -> HostSample {
    use std::sync::OnceLock;

    static CPU_MODEL: OnceLock<Option<String>> = OnceLock::new();
    let cpu_model = CPU_MODEL.get_or_init(|| {
        fs::read_to_string("/proc/cpuinfo").ok()?.lines()
            .filter_map(|line| line.split_once(':'))
            .find(|(name, _)| name.trim() == "model name")
            .map(|(_, model)| model.trim().chars().take(80).collect())
    });
    let memory = fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let mem_bytes = |name| {
        let kb = memory.lines().find_map(|line| line.strip_prefix(name))?
            .split_whitespace().next()?.parse::<u64>().ok()?;
        kb.checked_mul(1024)
    };
    HostSample {
        cpu_model: cpu_model.as_deref(),
        mem_total: mem_bytes("MemTotal:"),
        mem_available: mem_bytes("MemAvailable:"),
        ..HostSample::default()
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn host_sample() -> HostSample {
    HostSample::default()
}

fn host_telemetry() -> Json {
    let sample = host_sample();
    let cpu_cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    let [load1, load5] = load_averages();
    let busy = sample.cpu_busy_pct.or_else(|| load1.map(|load| (load / cpu_cores as f64 * 100.0).round().min(100.0)));
    let total = sample.mem_total.filter(|&bytes| bytes > 0);
    let available = sample.mem_available.zip(total).map(|(available, total)| available.min(total));
    let to_gib = |bytes| bytes as f64 / BYTES_PER_GIB;
    let to_display_gib = |bytes| (to_gib(bytes) * 100.0).round() / 100.0;
    let used_pct = total.zip(available).map(|(total, available)| ((total - available) as f64 / total as f64 * 100.0).round());
    let recommended = recommend_lanes(cpu_cores, sample.perf_cores, total.map(to_gib));
    let number = |value: Option<f64>| value.filter(|n| n.is_finite()).map_or(Json::Null, Json::Num);
    object(vec![
        ("cpuModel", sample.cpu_model.map_or(Json::Null, Json::str)),
        ("cpuCores", Json::Num(cpu_cores as f64)),
        ("perfCores", number(sample.perf_cores.map(|n| n as f64))),
        ("effCores", number(sample.eff_cores.map(|n| n as f64))),
        ("load1", number(load1)),
        ("load5", number(load5)),
        ("cpuBusyPct", number(busy)),
        ("memTotalGb", number(total.map(to_display_gib))),
        ("memAvailableGb", number(available.map(to_display_gib))),
        ("memUsedPct", number(used_pct)),
        ("recommendedLanes", Json::Num(recommended as f64)),
        ("comfortableLanes", Json::Num(recommended.saturating_sub(1).max(1) as f64)),
        ("maxSafeLanes", Json::Num((recommended + 1).min(8) as f64)),
    ])
}

pub fn payload_json(todo_file: &str, can_exec: bool) -> String {
    let (state, error) = read_state(&workspace_path(todo_file));
    let mut payload = format!("{{\"state\":{state},\"error\":");
    json::quote(error, &mut payload);
    payload.push_str(",\"hermesProfiles\":");
    hermes_profiles().write(&mut payload);
    payload.push_str(",\"quotas\":");
    quotas(todo_file).write(&mut payload);
    payload.push_str(&format!(",\"capabilities\":{{\"canExec\":{can_exec},\"hasLegacy\":true}},\"host\":"));
    host_telemetry().write(&mut payload);
    payload.push('}');
    payload
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("todo-workspace-{}", js::uuid().unwrap()));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }

        fn at(&self, name: &str) -> String { self.0.join(name).into_os_string().into_string().unwrap() }
        fn write(&self, name: &str, bytes: impl AsRef<[u8]>) {
            let file = self.0.join(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, bytes).unwrap();
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn recommends_lanes_from_performance_cores_and_memory() {
        assert_eq!(recommend_lanes(10, Some(4), Some(32.0)), 3);
        assert_eq!(recommend_lanes(8, None, Some(16.0)), 1);
        assert_eq!(recommend_lanes(10, None, Some(24.0)), 2);
        assert_eq!(recommend_lanes(14, Some(14), Some(64.0)), 8);
        assert_eq!(recommend_lanes(14, None, Some(64.0)), 4);
        assert_eq!(recommend_lanes(12, Some(0), None), 4);
        assert_eq!(recommend_lanes(1, None, None), 1);
    }

    #[test]
    fn workspace_payload_contains_finite_host_telemetry() {
        let dir = Scratch::new();
        let payload = json::parse(&payload_json(&dir.at("todo.md"), true)).unwrap();
        let host = payload.get("host").unwrap();
        assert!(matches!(host.get("cpuModel"), Some(Json::Str(_) | Json::Null)));
        for name in ["perfCores", "effCores", "load1", "load5", "cpuBusyPct",
            "memTotalGb", "memAvailableGb", "memUsedPct"] {
            match host.get(name) {
                Some(Json::Num(n)) => assert!(n.is_finite() && *n >= 0.0, "{name}: {n}"),
                Some(Json::Null) => (),
                other => panic!("{name}: {other:?}"),
            }
        }
        let positive_integer = |name| match host.get(name) {
            Some(Json::Num(n)) if n.is_finite() && *n >= 1.0 && n.fract() == 0.0 => *n as usize,
            other => panic!("{name}: {other:?}"),
        };
        positive_integer("cpuCores");
        let recommended = positive_integer("recommendedLanes");
        assert!((1..=8).contains(&recommended));
        assert_eq!(positive_integer("comfortableLanes"), recommended.saturating_sub(1).max(1));
        assert_eq!(positive_integer("maxSafeLanes"), (recommended + 1).min(8));
    }

    #[test]
    fn reads_only_bounded_utf8_objects() {
        let dir = Scratch::new();
        let file = dir.at("workspace.json");
        assert_eq!(read_state(&file), ("null".into(), ""));
        assert_eq!(read_state(&dir.at("")), ("null".into(), "workspace not readable"));
        for (bytes, error) in [
            (&b"[]"[..], "workspace is not a JSON object"),
            (b"null", "workspace is not a JSON object"),
            (b"{broken", "workspace is not valid JSON"),
            (b"{\"x\":\"\xff\"}", "workspace is not valid JSON"),
        ] {
            dir.write("workspace.json", bytes);
            assert_eq!(read_state(&file), ("null".into(), error));
        }
        assert_eq!(read_state(&dir.at("workspace.json/child")), ("null".into(), ""));
        dir.write("workspace.json", b" { \"2\" : 3, \"1\": {} } ");
        assert_eq!(read_state(&file), (r#"{"1":{},"2":3}"#.into(), ""));
        dir.write("workspace.json", vec![b' '; STATE_LIMIT + 1]);
        assert_eq!(read_state(&file), ("null".into(), "workspace too large"));
    }

    #[test]
    fn writes_privately_and_rejects_invalid_updates_without_touching_state() {
        let dir = Scratch::new();
        let file = dir.at("nested/workspace.json");
        let state = object(vec![("x", Json::str(&"a".repeat(STATE_LIMIT - 8)))]);
        let saved = write_state(&file, &state).unwrap();
        assert_eq!(saved.len(), STATE_LIMIT);
        assert_eq!(read_state(&file), (saved.clone(), ""));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let err = write_state(&file, &Json::Arr(vec![])).unwrap_err();
        assert_eq!((err.status, err.message.as_str()), (400, "invalid state"));
        let oversized = object(vec![("x", Json::str(&"é".repeat(STATE_LIMIT / 2)))]);
        let err = write_state(&file, &oversized).unwrap_err();
        assert_eq!((err.status, err.message.as_str()), (413, "state too large"));
        assert_eq!(fs::read_to_string(file).unwrap(), saved);
    }

    #[test]
    fn publishes_whole_files_and_cleans_up_temporary_files() {
        let dir = Scratch::new();
        let file = dir.at("workspace.json");
        let states = ["a", "b"].map(|text| object(vec![("x", Json::str(&text.repeat(16_384)))]));
        let texts = states.each_ref().map(Json::stringify);
        write_state(&file, &states[0]).unwrap();
        std::thread::scope(|scope| {
            for state in &states {
                let file = &file;
                scope.spawn(move || {
                    for _ in 0..24 { write_state(file, state).unwrap(); }
                });
            }
            for _ in 0..48 {
                let (read, error) = read_state(&file);
                assert!(error.is_empty() && texts.contains(&read), "{error}");
            }
        });
        fs::create_dir(dir.at("occupied")).unwrap();
        assert!(write_state(&dir.at("occupied"), &states[0]).is_err());
        let names: HashSet<_> = fs::read_dir(&dir.0).unwrap().map(|entry| entry.unwrap().file_name().into_string().unwrap()).collect();
        assert_eq!(names, ["occupied".to_owned(), "workspace.json".to_owned()].into());
    }

    #[test]
    fn lists_only_valid_profile_directories_in_ascii_order() {
        let dir = Scratch::new();
        fs::create_dir(dir.at("empty")).unwrap();
        fs::create_dir(dir.at(&"z".repeat(65))).unwrap();
        fs::create_dir(dir.at("space name")).unwrap();
        fs::create_dir(dir.at("한글")).unwrap();
        dir.write("file", "");
        dir.write("z-last/profile.json", "private fixture");
        dir.write("A_first/config.yaml", "private fixture");
        dir.write(".hidden/SOUL.md", "private fixture");
        let rows = Json::Arr(profiles_in(&dir.at("")));
        assert_eq!(rows.stringify(), r#"[{"name":".hidden","hasConfig":true},{"name":"A_first","hasConfig":true},{"name":"empty","hasConfig":false},{"name":"z-last","hasConfig":true}]"#);
        assert!(profiles_in(&dir.at("missing")).is_empty());
    }

    #[test]
    fn quotas_pick_the_latest_usable_measurement_and_only_display_fields() {
        let dir = Scratch::new();
        let cswap = dir.at("cswap");
        assert!(quotas_in(&dir.at(""), &cswap).is_empty());
        dir.write("todo-quotas.json", r#"{"quotas":[
            {"provider":" Tool ","account":" team ","window5hPct":31,"windowWeeklyPct":"42","resetIn":" in 1h ","status":"ok","token":"private-fixture"},
            {"provider":"Tool","account":"duplicate"},{"provider":"  "},{"provider":{"email":"fixture@example.test"}}
        ]}"#);
        dir.write("cswap/cache/usage.json", r#"{"accounts":{
            "1":{"email":"fixture@example.test","fetchedAt":1,"lastGood":{"seven_day":{"pct":17}}},
            "2":{"fetchedAt":2,"lastGood":{"five_hour":{"utilization":"bad","pct":25,"resets_at":"fixture@example.test"},
                "seven_day":{"utilization":46,"pct":47,"resets_at":"2026-12-05T09:30:00.123+09:00","token":"private-fixture"}}},
            "3":{"fetchedAt":3,"lastGood":{"seven_day":{"countdown":"private-fixture"}}}
        }}"#);
        let rows = Json::Arr(quotas_in(&dir.at(""), &cswap));
        assert_eq!(rows.stringify(), concat!(
            r#"[{"provider":"Tool","account":"team","window5hPct":31,"windowWeeklyPct":null,"resetIn":"in 1h","status":"ok","source":"todo-quotas.json"},"#,
            r#"{"provider":"Claude Code","account":"cached","window5hPct":25,"windowWeeklyPct":46,"resetIn":"2026-12-05T09:30:00.123+09:00","status":"ok","source":"cswap-cache"}]"#,
        ));

        dir.write("todo-quotas.json", r#"[{"provider":"Claude Code","windowWeeklyPct":9}]"#);
        let rows = quotas_in(&dir.at(""), &cswap);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].get("windowWeeklyPct"), Some(&Json::Num(9.0)));
        fs::remove_file(dir.at("todo-quotas.json")).unwrap();
        dir.write("cswap/cache/usage.json", r#"{"five_hour":{"utilization":0,"resets_at":"2026-02-01T16:45:00Z"},"secret":"private-fixture"}"#);
        let quota = cache_quota(&cswap).unwrap();
        assert_eq!(quota.get("account"), Some(&Json::str("active")));
        assert_eq!(quota.get("window5hPct"), Some(&Json::Num(0.0)));
        assert_eq!(quota.get("windowWeeklyPct"), Some(&Json::Null));
        assert_eq!(quota.get("resetIn"), Some(&Json::str("2026-02-01T16:45:00Z")));
        assert!(quota.get("secret").is_none());
        dir.write("cswap/cache/usage.json", "{broken");
        assert!(quotas_in(&dir.at(""), &cswap).is_empty());
    }
}
