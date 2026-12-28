//! What the helper reads of OpenCode's database (see `sqlite`).
//!
//! OpenCode adds a migration every few days, most of them for tables this helper does not read, so the schema is not known
//! by its last migration: it is known when the migration that gave the messages their present shape, from which a message's
//! parts are rows of their own, has run and every statement of the helper still compiles against it.

use crate::failure::Failure;
use crate::sqlite::{self, Opened, Shape};
use std::path::Path;

static OPENCODE: Shape = Shape {
    readable: &[
        ("migration", &["id"]),
        ("session_v2", &["id", "title", "revert", "parent_id", "directory", "time_updated"]),
        ("session_message", &["id", "session_id", "type", "seq", "time_updated", "data"]),
        ("session_part", &["message_id", "ordinal", "type", "time_updated", "data"]),
        ("event_sequence", &["aggregate_id", "seq"]),
    ],
    statements: &sql::ALL,
    marked: "SELECT id FROM migration WHERE id = '20261029002625_session_part'",
};

/// Every statement the helper runs.
pub(super) mod sql {
    pub const TITLES: &str = "SELECT id, title FROM session_v2 WHERE title IS NOT NULL";
    /// The sessions a person opened in a folder, given as it was named and where it really is, newest first.
    pub const SESSIONS_OF: &str = "SELECT id, title, time_updated FROM session_v2
        WHERE parent_id IS NULL AND directory IN (?1, ?2) ORDER BY time_updated DESC LIMIT ?3";
    /// What the person last wrote in a session. The `+` keeps SQLite on the index of (session, position).
    pub const LAST_ASKED: &str = "SELECT data FROM session_message
        WHERE session_id = ?1 AND +type = 'user' ORDER BY seq DESC LIMIT 1";
    pub const REVERT: &str = "SELECT revert FROM session_v2 WHERE id = ?1";
    pub const SEQ_OF: &str = "SELECT seq FROM session_message WHERE session_id = ?1 AND id = ?2";
    pub const COUNTER: &str = "SELECT seq FROM event_sequence WHERE aggregate_id = ?1";
    /// The newest messages below a position, newest first. The `+` keeps SQLite on the index of (session, position).
    pub const PAGE: &str = "SELECT id, type, seq, time_updated, data FROM session_message
        WHERE session_id = ?1 AND seq < ?2 AND +type IN ('user', 'assistant', 'compaction', 'idle', 'synthetic')
        ORDER BY seq DESC LIMIT ?3";
    /// The messages after a position, oldest first.
    pub const AFTER: &str = "SELECT id, type, seq, time_updated, data FROM session_message
        WHERE session_id = ?1 AND seq > ?2 AND seq < ?3 AND +type IN ('user', 'assistant', 'compaction', 'idle', 'synthetic')
        ORDER BY seq LIMIT ?4";
    pub const PARTS: &str = "SELECT ordinal, time_updated, data FROM session_part
        WHERE message_id = ?1 AND +type IN ('text', 'tool') ORDER BY ordinal";
    pub const LAST_CHANGE: &str = "SELECT max(time_updated) FROM session_part WHERE message_id = ?1";
    pub(super) const ALL: [&str; 10] = [TITLES, SESSIONS_OF, LAST_ASKED, REVERT, SEQ_OF, COUNTER, PAGE, AFTER, PARTS, LAST_CHANGE];
}

/// Opens OpenCode's database for reading; see [`sqlite::open`].
pub(super) fn open(path: &Path) -> Result<Opened, Failure> {
    sqlite::open(path, &OPENCODE)
}
