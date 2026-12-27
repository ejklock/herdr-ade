//! The one way OpenCode's database is opened: read-only, at a schema that is known, with every table and column refused
//! that is not listed here.
//!
//! OpenCode adds a migration every few days, most of them for tables this helper does not read, so the schema is not known
//! by its last migration: it is known when the migration that gave the messages their present shape has run and every
//! statement of the helper still compiles against it.

use crate::args::{open_without_following, plain_text};
use crate::failure::Failure;
use rusqlite::config::DbConfig;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::{Connection, OpenFlags};
use std::fs;
use std::path::Path;
use std::time::Duration;

/// The migration from which a message's parts are rows of their own.
const MARKER: &str = "20261029002625_session_part";
/// How long a statement waits for a lock; a reader of a WAL waits only while the file is recovered or replaced.
const BUSY: Duration = Duration::from_secs(1);

const READABLE: [(&str, &[&str]); 5] = [
    ("migration", &["id"]),
    ("session_v2", &["id", "title", "revert", "parent_id", "directory", "time_updated"]),
    ("session_message", &["id", "session_id", "type", "seq", "time_updated", "data"]),
    ("session_part", &["message_id", "ordinal", "type", "time_updated", "data"]),
    ("event_sequence", &["aggregate_id", "seq"]),
];

/// Every statement the helper runs; `open` compiles each before any is used.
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
    pub(super) const MARKED: &str = "SELECT id FROM migration WHERE id = ?1";
    pub(super) const ALL: [&str; 11] =
        [TITLES, SESSIONS_OF, LAST_ASKED, REVERT, SEQ_OF, COUNTER, PAGE, AFTER, PARTS, LAST_CHANGE, MARKED];
}

/// What opening the database came to.
pub(super) enum Opened {
    Known(Connection),
    /// The file is no database of a shape this helper reads.
    UnknownSchema,
}

fn authorize(context: AuthContext<'_>) -> Authorization {
    let allowed = match context.action {
        AuthAction::Select | AuthAction::Transaction { .. } | AuthAction::Function { function_name: "max" } => true,
        // SQLite names no column when a statement reads none of the table's.
        AuthAction::Read { table_name, column_name } => {
            READABLE.iter().any(|(table, columns)| *table == table_name && (column_name.is_empty() || columns.contains(&column_name)))
        }
        _ => false,
    };
    if allowed { Authorization::Allow } else { Authorization::Deny }
}

/// Opens the database for reading.
///
/// # Errors
/// Exit 2 for a path that is not absolute or not plain text; exit 3 when no regular file is there; exit 4 when SQLite
/// cannot be set up.
pub(super) fn open(path: &Path) -> Result<Opened, Failure> {
    let text = path.to_str().ok_or_else(|| Failure::refused("database path is not UTF-8"))?;
    plain_text(text, "database")?;
    if !path.is_absolute() {
        return Err(Failure::refused(format!("database is not absolute: {text}")));
    }
    let missing = || Failure::missing(format!("no such database: {text}"));
    let real = fs::canonicalize(path).map_err(|_| missing())?;
    if !open_without_following(&real)?.metadata()?.is_file() {
        return Err(missing());
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_NOFOLLOW;
    let mut database = Connection::open_with_flags(&real, flags).map_err(failed)?;
    database.busy_timeout(BUSY).map_err(failed)?;
    database.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true).map_err(failed)?;
    database.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false).map_err(failed)?;
    database.authorizer(Some(authorize)).map_err(failed)?;
    let known = is_known(&database);
    Ok(if known { Opened::Known(database) } else { Opened::UnknownSchema })
}

fn is_known(database: &Connection) -> bool {
    sql::ALL.iter().all(|statement| database.prepare_cached(statement).is_ok())
        && database.prepare_cached(sql::MARKED).is_ok_and(|mut marked| marked.exists([MARKER]).unwrap_or(false))
}

/// An error of SQLite's while it reads, as the helper reports it; the statement is never part of it.
pub(super) fn failed(error: rusqlite::Error) -> Failure {
    Failure::Io(format!("the database could not be read: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_listed_columns_can_be_read_and_nothing_can_be_written_or_attached() {
        let folder = std::env::temp_dir().join(format!("reader-helper-store-{}", std::process::id()));
        fs::create_dir_all(&folder).expect("the folder is created");
        let path = folder.join("opencode.db");
        let schema = "CREATE TABLE credential (id text, value text); CREATE TABLE session_v2 (id text, title text, share text);
            CREATE VIEW event_sequence AS SELECT value AS aggregate_id, 1 AS seq FROM credential;";
        Connection::open(&path).and_then(|database| database.execute_batch(schema)).expect("the database is written");
        let opened = open(&path).expect("the file opens");
        assert!(matches!(opened, Opened::UnknownSchema));
        let mut database = Connection::open(&path).expect("the file opens for writing");
        database.authorizer(Some(authorize)).expect("the authorizer is set");
        assert!(database.prepare("SELECT id, title FROM session_v2").is_ok());
        for refused in [
            "SELECT value FROM credential",
            "SELECT count(*) FROM credential",
            "SELECT share FROM session_v2",
            "SELECT seq FROM event_sequence",
            "SELECT load_extension('x')",
            "UPDATE session_v2 SET title = 'x'",
            "DELETE FROM session_v2",
            "ATTACH 'other.db' AS other",
            "PRAGMA writable_schema = 1",
        ] {
            assert!(database.prepare(refused).is_err(), "{refused}");
        }
        drop(database);
        fs::remove_dir_all(&folder).expect("the folder is removed");
    }
}
