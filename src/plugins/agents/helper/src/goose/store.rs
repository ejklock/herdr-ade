//! What the helper reads of goose's database (see `sqlite`), as goose 1.64.0 writes it: schema version 18. A later version is
//! known too while every statement still compiles against it; an earlier one is not, since goose brings the database up to
//! its own version as it starts.

use crate::dates::{DAY_MS, date_of, millis_of};
use crate::failure::Failure;
use crate::sqlite::{self, Opened, Shape};
use std::path::Path;

static GOOSE: Shape = Shape {
    readable: &[
        ("schema_version", &["version"]),
        ("sessions", &["ROWID", "id", "name", "session_type", "working_dir", "created_at", "updated_at"]),
        ("messages", &["id", "message_id", "session_id", "role", "content_json", "created_timestamp", "metadata_json"]),
    ],
    statements: &sql::ALL,
    marked: "SELECT version FROM schema_version WHERE version = 18",
};

/// Every statement the helper runs. A session of the type `user` is one a person opened; a sub-agent's has another.
pub(super) mod sql {
    /// The sessions made or written since a time, newest first.
    pub const SINCE: &str = "SELECT id, working_dir, created_at FROM sessions
        WHERE updated_at >= ?1 AND +session_type = 'user' ORDER BY created_at DESC, rowid DESC";
    pub const BY_ID: &str = "SELECT id, working_dir, created_at FROM sessions WHERE id = ?1";
    pub const BY_NAME: &str = "SELECT id, working_dir, created_at FROM sessions WHERE id = ?1 OR name = ?1 LIMIT 2";
    /// The sessions of a folder, given as it was named and where it really is, newest first.
    pub const SESSIONS_OF: &str = "SELECT id, name, updated_at FROM sessions
        WHERE working_dir IN (?1, ?2) AND +session_type = 'user' ORDER BY updated_at DESC, rowid DESC LIMIT ?3";
    /// The messages in the person's name, newest first; goose writes a tool's result as one too.
    pub const ASKED: &str = "SELECT content_json, metadata_json FROM messages
        WHERE session_id = ?1 AND +role = 'user' ORDER BY id DESC LIMIT 200";
    pub const LAST: &str = "SELECT max(id) FROM messages WHERE session_id = ?1";
    pub const IS_THERE: &str = "SELECT id FROM messages WHERE id = ?1 AND session_id = ?2";
    pub const HAS_BEFORE: &str = "SELECT id FROM messages WHERE session_id = ?1 AND id < ?2 LIMIT 1";
    /// The newest messages below a position, newest first.
    pub const PAGE: &str = "SELECT id, message_id, role, created_timestamp, content_json, metadata_json FROM messages
        WHERE session_id = ?1 AND id < ?2 ORDER BY id DESC LIMIT ?3";
    /// The messages after a position, oldest first.
    pub const AFTER: &str = "SELECT id, message_id, role, created_timestamp, content_json, metadata_json FROM messages
        WHERE session_id = ?1 AND id > ?2 ORDER BY id LIMIT ?3";
    pub(super) const ALL: [&str; 10] = [SINCE, BY_ID, BY_NAME, SESSIONS_OF, ASKED, LAST, IS_THERE, HAS_BEFORE, PAGE, AFTER];
}

/// Opens goose's database for reading; see [`sqlite::open`].
pub(super) fn open(path: &Path) -> Result<Opened, Failure> {
    sqlite::open(path, &GOOSE)
}

/// The milliseconds since 1970 of a time as the database keeps it, `2026-12-28 03:41:26` in UTC; none for any other text.
pub(super) fn millis(time: &str) -> Option<u64> {
    millis_of(&format!("{}.000Z", time.replace(' ', "T")))
}

/// A time as the database keeps it, without its milliseconds.
pub(super) fn text_of(millis: u64) -> String {
    let (year, month, day) = date_of(millis / DAY_MS);
    let second = millis % DAY_MS / 1000;
    format!("{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}", second / 3600, second / 60 % 60, second % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_time_is_read_and_written_as_the_database_keeps_it() {
        assert_eq!(millis("2026-12-28 03:41:26"), Some(1_798_429_286_000));
        assert_eq!(text_of(1_798_429_286_999), "2026-12-28 03:41:26");
        assert_eq!(millis("2026-12-28"), None);
    }
}
