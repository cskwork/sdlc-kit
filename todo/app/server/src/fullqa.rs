//! The Node bridge owns FullQA CLI execution, ledger reading, and proposal promotion.
use super::{core::Fail, json, json::Json, run, Server};
use std::sync::atomic::Ordering;
use std::time::Duration;

impl Server {
    pub(super) fn json_bridge(&self, script: &str, body: &Json, timeout: u64) -> Result<Json, Fail> {
        let mut command = self.script_command(script, "request");
        command.arg(&self.options.kit);
        let output = run::capture_limit(&mut command, Some(body.stringify().into_bytes()), Some(Duration::from_secs(timeout)), 8 * 1024 * 1024)
            .map_err(|error| Fail { status: 502, message: format!("worker service could not start: {error}"), kind: super::core::Kind::Plain })?;
        if output.over.is_some() { return Fail::at(502, "worker service response too large"); }
        let Some(status) = output.status else { return Fail::at(504, "worker service timed out"); };
        if !status.success() { return Fail::at(502, "worker service stopped unexpectedly"); }
        let Some(value @ Json::Obj(_)) = std::str::from_utf8(&output.out).ok().and_then(json::parse) else {
            return Fail::at(502, "invalid worker service response");
        };
        if let Some(Json::Num(status)) = value.get("status") {
            let status = *status as u16;
            return Fail::at(if (400..600).contains(&status) { status } else { 502 },
                value.get("error").and_then(Json::text).unwrap_or_else(|| "fullqa request failed".into()));
        }
        Ok(value)
    }

    pub(super) fn fullqa_overview(&self) -> Result<String, Fail> {
        if self.closing.load(Ordering::SeqCst) { return Fail::at(503, "server is closing"); }
        let body = json::object(vec![("op", Json::str("overview"))]);
        self.json_bridge("fullqa-bridge.mjs", &body, 25).map(|value| value.stringify())
    }

    pub(super) fn fullqa_request(&self, body: &Json) -> Result<String, Fail> {
        if self.closing.load(Ordering::SeqCst) { return Fail::at(503, "server is closing"); }
        let duration = match body.get("op").and_then(Json::text).as_deref() {
            Some("run") => 220,
            Some("verify") => 150,
            Some("recheck") => 110,
            _ => 25,
        };
        self.json_bridge("fullqa-bridge.mjs", body, duration).map(|value| value.stringify())
    }
}
