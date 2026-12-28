//! What the helper reads of Crush's database (see `sqlite`), as Crush 1.2.1 writes it. The schema is known by the last
//! migration that version runs; a later one is known too while every statement still compiles against it. An earlier one is
//! not, since Crush brings a database up to its own version as it opens it.

use crate::failure::Failure;
use crate::sqlite::{self, Opened, Shape};
use std::path::Path;

static CRUSH: Shape = Shape {
    readable: &[
        ("goose_db_version", &["version_id"]),
        ("sessions", &["id", "prompt_tokens", "completion_tokens", "cost"]),
        ("messages", &["ROWID", "id", "session_id", "role", "parts", "model", "created_at", "updated_at", "is_summary_message"]),
    ],
    statements: &sql::ALL,
    marked: "SELECT version_id FROM goose_db_version WHERE version_id = 20261221000000",
};

/// Every statement the helper runs. The index of a session's messages holds their row ids too, in order.
pub(super) mod sql {
    pub const IS_SESSION: &str = "SELECT id FROM sessions WHERE id = ?1";
    /// What the session's last request held, and what the session cost.
    pub const SPENT: &str = "SELECT prompt_tokens, completion_tokens, cost FROM sessions WHERE id = ?1";
    /// What tells that one of the latest messages was written again, newest first. The length is known without the text.
    pub const LATEST: &str = "SELECT rowid, octet_length(parts), updated_at FROM messages
        WHERE session_id = ?1 ORDER BY rowid DESC LIMIT ?2";
    pub const IS_THERE: &str = "SELECT rowid FROM messages WHERE rowid = ?1 AND session_id = ?2";
    pub const HAS_BEFORE: &str = "SELECT rowid FROM messages WHERE session_id = ?1 AND rowid < ?2 LIMIT 1";
    /// The newest messages below a position, newest first.
    pub const PAGE: &str = "SELECT rowid, id, role, created_at, updated_at, model, is_summary_message, parts FROM messages
        WHERE session_id = ?1 AND rowid < ?2 ORDER BY rowid DESC LIMIT ?3";
    /// The messages after a position, oldest first.
    pub const AFTER: &str = "SELECT rowid, id, role, created_at, updated_at, model, is_summary_message, parts FROM messages
        WHERE session_id = ?1 AND rowid > ?2 ORDER BY rowid LIMIT ?3";
    pub(super) const ALL: [&str; 7] = [IS_SESSION, SPENT, LATEST, IS_THERE, HAS_BEFORE, PAGE, AFTER];
}

/// Opens Crush's database for reading; see [`sqlite::open`].
pub(super) fn open(path: &Path) -> Result<Opened, Failure> {
    sqlite::open(path, &CRUSH)
}
