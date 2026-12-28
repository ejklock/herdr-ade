//! What the helper reads of Hermes' database (see `sqlite`), as Hermes 1.1.2 writes it. The schema is known by the version
//! that release keeps; a later one is known too while every statement still compiles against it. An earlier one is not, since
//! Hermes brings a database up to its own version as it opens it.

use crate::failure::Failure;
use crate::sqlite::{self, Opened, Shape};
use std::path::Path;

static HERMES: Shape = Shape {
    readable: &[
        ("schema_version", &["version"]),
        (
            "sessions",
            &[
                "id",
                "model",
                "message_count",
                "rewind_count",
                "transcript_revision",
                "input_tokens",
                "output_tokens",
                "cache_read_tokens",
                "cache_write_tokens",
                "estimated_cost_usd",
                "actual_cost_usd",
            ],
        ),
        (
            "messages",
            &[
                "id",
                "session_id",
                "role",
                "content",
                "tool_call_id",
                "tool_calls",
                "tool_name",
                "timestamp",
                "finish_reason",
                "_compressed_summary",
                "active",
                "compacted",
                "display_order",
                "display_kind",
                "display_metadata",
            ],
        ),
    ],
    statements: &sql::ALL,
    marked: "SELECT version FROM schema_version WHERE version >= 35",
};

/// The columns of a message, in the order `rows` reads them.
macro_rules! message {
    () => {
        "SELECT id, role, timestamp, finish_reason, display_kind, display_metadata, _compressed_summary, tool_call_id, tool_name, tool_calls, content
         FROM messages WHERE session_id = ?1 AND "
    };
}

/// What Hermes shows of a session. A compaction puts away the messages the model is not given any more and writes those it
/// keeps again: a copy stands at the place of the first, which `display_order` names, and one taken back is neither. The copy
/// that the summary was put in is given for the summary.
macro_rules! shown {
    () => {
        " AND (active = 1 OR compacted = 1) AND (display_order IS NULL OR display_order = id OR _compressed_summary = 1)"
    };
}

/// Every statement the helper runs. The index of a session's messages is in the order of their numbers.
pub(super) mod sql {
    pub const IS_SESSION: &str = "SELECT id FROM sessions WHERE id = ?1";
    pub const FIGURES: &str = "SELECT message_count, rewind_count, transcript_revision, input_tokens, output_tokens, cache_read_tokens,
        cache_write_tokens, actual_cost_usd, estimated_cost_usd, model FROM sessions WHERE id = ?1";
    pub const IS_THERE: &str = concat!("SELECT id FROM messages WHERE session_id = ?1 AND id = ?2", shown!());
    pub const HAS_BEFORE: &str = concat!("SELECT id FROM messages WHERE session_id = ?1 AND id < ?2", shown!(), " LIMIT 1");
    /// The newest messages below a position, newest first.
    pub const PAGE: &str = concat!(message!(), "id < ?2", shown!(), " ORDER BY id DESC LIMIT ?3");
    /// The messages after a position, oldest first.
    pub const AFTER: &str = concat!(message!(), "id > ?2", shown!(), " ORDER BY id LIMIT ?3");
    pub(super) const ALL: [&str; 6] = [IS_SESSION, FIGURES, IS_THERE, HAS_BEFORE, PAGE, AFTER];
}

/// Opens Hermes' database for reading; see [`sqlite::open`].
pub(super) fn open(path: &Path) -> Result<Opened, Failure> {
    sqlite::open(path, &HERMES)
}
