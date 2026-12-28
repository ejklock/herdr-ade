//! The one way an agent's SQLite database is opened: read-only, at a schema that is known, with every table and column refused
//! that the agent's [`Shape`] does not list. A database may hold sign-ins beside the conversations, and another version of
//! the agent may keep these in another way.

use crate::args::{open_without_following, plain_text};
use crate::failure::Failure;
use rusqlite::config::DbConfig;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::{Connection, OpenFlags};
use std::fs;
use std::path::Path;
use std::time::Duration;

/// How long a statement waits for a lock; a reader of a WAL waits only while the file is recovered or replaced.
const BUSY: Duration = Duration::from_secs(1);

/// What is read of an agent's database.
pub(crate) struct Shape {
    /// The tables and, of each, the columns that can be read.
    pub readable: &'static [(&'static str, &'static [&'static str])],
    /// Every statement the helper runs; `open` compiles each before any is used.
    pub statements: &'static [&'static str],
    /// A statement that answers a row only at a schema that is known.
    pub marked: &'static str,
}

/// What opening a database came to.
pub(crate) enum Opened {
    Known(Connection),
    /// The file is no database of a shape this helper reads.
    UnknownSchema,
}

impl Shape {
    fn authorize(&self, context: &AuthContext<'_>) -> Authorization {
        let allowed = match context.action {
            // SQLite asks about the time too: a statement on a table compiles the default values of its columns.
            AuthAction::Select | AuthAction::Transaction { .. } | AuthAction::Function { function_name: "max" | "octet_length" | "CURRENT_TIMESTAMP" } => true,
            // SQLite names no column when a statement reads none of the table's.
            AuthAction::Read { table_name, column_name } => {
                self.readable.iter().any(|(table, columns)| *table == table_name && (column_name.is_empty() || columns.contains(&column_name)))
            }
            _ => false,
        };
        if allowed { Authorization::Allow } else { Authorization::Deny }
    }

    fn is_known(&self, database: &Connection) -> bool {
        self.statements.iter().all(|statement| database.prepare_cached(statement).is_ok())
            && database.prepare_cached(self.marked).is_ok_and(|mut marked| marked.exists([]).unwrap_or(false))
    }
}

/// Opens the database for reading.
///
/// # Errors
/// Exit 2 for a path that is not absolute or not plain text; exit 3 when no regular file is there; exit 4 when SQLite
/// cannot be set up.
pub(crate) fn open(path: &Path, shape: &'static Shape) -> Result<Opened, Failure> {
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
    database.authorizer(Some(|context: AuthContext<'_>| shape.authorize(&context))).map_err(failed)?;
    let known = shape.is_known(&database);
    Ok(if known { Opened::Known(database) } else { Opened::UnknownSchema })
}

/// An error of SQLite's while it reads, as the helper reports it; the statement is never part of it.
pub(crate) fn failed(error: rusqlite::Error) -> Failure {
    Failure::Io(format!("the database could not be read: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    static TALKS: Shape = Shape {
        readable: &[("talk", &["id", "title"]), ("counter", &["id", "seq"])],
        statements: &["SELECT id, title FROM talk", "SELECT max(seq) FROM counter"],
        marked: "SELECT id FROM talk",
    };

    fn opened(name: &str, schema: &str, then: impl Fn(Opened, &Path)) {
        let folder = std::env::temp_dir().join(format!("reader-helper-sqlite-{name}-{}", std::process::id()));
        fs::create_dir_all(&folder).expect("the folder is created");
        let path = folder.join("talks.db");
        Connection::open(&path).and_then(|database| database.execute_batch(schema)).expect("the database is written");
        then(open(&path, &TALKS).expect("the file opens"), &path);
        fs::remove_dir_all(&folder).expect("the folder is removed");
    }

    #[test]
    fn a_database_is_known_when_it_is_marked_and_every_statement_compiles() {
        let tables = "CREATE TABLE talk (id, title, made TIMESTAMP DEFAULT CURRENT_TIMESTAMP); CREATE TABLE counter (id, seq);";
        opened("known", &format!("{tables} INSERT INTO talk VALUES (1, 'x', 1);"), |found, _| assert!(matches!(found, Opened::Known(_))));
        opened("unmarked", tables, |found, _| assert!(matches!(found, Opened::UnknownSchema)));
        opened("other", "CREATE TABLE talk (id, title); INSERT INTO talk VALUES (1, 'x');", |found, _| assert!(matches!(found, Opened::UnknownSchema)));
    }

    #[test]
    fn only_the_listed_columns_can_be_read_and_nothing_can_be_written_or_attached() {
        let schema = "CREATE TABLE credential (id text, value text); CREATE TABLE talk (id text, title text, share text);
            CREATE VIEW counter AS SELECT value AS id, 1 AS seq FROM credential;";
        opened("columns", schema, |found, path| {
            assert!(matches!(found, Opened::UnknownSchema));
            let mut database = Connection::open(path).expect("the file opens for writing");
            database.authorizer(Some(|context: AuthContext<'_>| TALKS.authorize(&context))).expect("the authorizer is set");
            assert!(database.prepare("SELECT id, title FROM talk").is_ok());
            for refused in [
                "SELECT value FROM credential",
                "SELECT count(*) FROM credential",
                "SELECT share FROM talk",
                "SELECT seq FROM counter",
                "SELECT load_extension('x')",
                "UPDATE talk SET title = 'x'",
                "DELETE FROM talk",
                "ATTACH 'other.db' AS other",
                "PRAGMA writable_schema = 1",
            ] {
                assert!(database.prepare(refused).is_err(), "{refused}");
            }
        });
    }
}
