//! Items of the other machines hc reaches. The Node bridge (todo/peers.mjs) owns hc and both machines' lists.
use super::{core::Fail, json, json::Json, Server};
use std::sync::atomic::Ordering;

impl Server {
    pub(super) fn peers_list(&self) -> Result<String, Fail> {
        self.peers_bridge(&json::object(vec![("op", Json::str("list"))]))
    }

    /// Another machine's item: answered there as the human, or its document and pictures read there; listing is the GET.
    pub(super) fn peers_request(&self, body: &Json) -> Result<String, Fail> {
        if !matches!(body.get("op").and_then(Json::text).as_deref(), Some("reply" | "document" | "evidence")) { return Fail::at(400, "invalid peers operation"); }
        self.peers_bridge(body)
    }

    fn peers_bridge(&self, body: &Json) -> Result<String, Fail> {
        if self.closing.load(Ordering::SeqCst) { return Fail::at(503, "server is closing"); }
        self.json_bridge("peers.mjs", body, 45).map(|value| value.stringify())
    }
}
