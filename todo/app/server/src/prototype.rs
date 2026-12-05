//! The Node bridge owns prototype state and launches the pinned board worker.
use super::{core::Fail, json, json::Json, run, Server};
use std::sync::atomic::Ordering;
use std::time::Duration;

impl Server {
    fn prototype_bridge(&self, action: &str, body: &Json, timeout: u64) -> Result<Json, Fail> {
        let mut command = self.script_command("prototype-bridge.mjs", action);
        command.arg(&self.options.kit);
        let output = run::capture_limit(&mut command, Some(body.stringify().into_bytes()), Some(Duration::from_secs(timeout)), 4 * 1024 * 1024)
            .map_err(|error| Fail { status: 502, message: format!("prototype service could not start: {error}"), kind: super::core::Kind::Plain })?;
        if output.over.is_some() { return Fail::at(502, "prototype service response too large"); }
        let Some(status) = output.status else { return Fail::at(504, "prototype service timed out"); };
        if !status.success() { return Fail::at(502, "prototype service stopped unexpectedly"); }
        let Some(value @ Json::Obj(_)) = std::str::from_utf8(&output.out).ok().and_then(json::parse) else {
            return Fail::at(502, "invalid prototype service response");
        };
        if let Some(Json::Num(status)) = value.get("status") {
            let status = *status as u16;
            return Fail::at(if (400..600).contains(&status) { status } else { 502 },
                value.get("error").and_then(Json::text).unwrap_or_else(|| "prototype request failed".into()));
        }
        Ok(value)
    }

    pub(super) fn prototype_request(&self, body: &Json) -> Result<String, Fail> {
        if self.closing.load(Ordering::SeqCst) { return Fail::at(503, "server is closing"); }
        let duration = if body.get("op").and_then(Json::text).as_deref() == Some("generate") { 195 } else { 25 };
        self.prototype_bridge("request", body, duration).map(|value| value.stringify())
    }

    pub(super) fn launch_prototype(&self, id: &str, project_reply: Option<&str>) -> String {
        let mut fields = vec![("id", Json::str(id))];
        if let Some(reply) = project_reply { fields.push(("projectReply", Json::str(reply))); }
        let body = json::object(fields);
        match self.prototype_bridge("launch", &body, 15) {
            Ok(value) => value.get("launch").and_then(Json::text).unwrap_or_else(|| "failed: invalid prototype launch response".into()),
            Err(error) => format!("failed: {}", error.message),
        }
    }
}
