//! `goose-rows`: the messages of one goose session, each a JSON line, and where to go on from.
//!
//! goose writes a message once, when it is whole, and gives it a number no other message ever had; what it writes in one
//! later does not change what is drawn. So a wait asks for the last number of the session, by its index, at each look, and
//! reads only the messages after the last one given. `/clear` removes them all, which is seen by the last one given being
//! gone, and is a reset.

use super::store::{self, sql};
use crate::failure::Failure;
use crate::rows::{self, Bounds, Change, Cursor, Line, MOST_MESSAGES, Page, Talk, Wanted, quoted, raw};
use crate::sqlite::Opened;
use rusqlite::{Connection, Row};
use std::io::Write;
use std::path::Path;

/// One session of an open database.
struct Session<'a> {
    database: &'a Connection,
    id: &'a str,
}

fn line_of(row: &Row<'_>) -> rusqlite::Result<Line> {
    let seq: i64 = row.get(0)?;
    let (id, role, at) = (row.get_ref(1)?.as_str_or_null()?.unwrap_or_default(), row.get_ref(2)?.as_str()?, row.get::<_, i64>(3)?);
    let (content, about) = (raw(row.get_ref(4)?.as_str()?), row.get_ref(5)?.as_str_or_null()?.map_or("null", raw));
    let text = format!("{{\"id\":{},\"role\":{},\"at\":{at},\"content\":{content},\"metadata\":{about}}}", quoted(id), quoted(role));
    Ok(Line::new(seq, 0, text))
}

/// Where an answer that ends at a message goes on from: its number goes up with every change.
const fn at(last: i64) -> Cursor {
    Cursor { counter: last, updated: 0, last, revert: None }
}

impl Session<'_> {
    fn last(&self) -> rusqlite::Result<i64> {
        let last: Option<i64> = self.database.prepare_cached(sql::LAST)?.query_row([self.id], |row| row.get(0))?;
        Ok(last.unwrap_or(0))
    }

    /// Whether the last message given is there still.
    fn holds(&self, last: i64) -> rusqlite::Result<bool> {
        Ok(last == 0 || self.database.prepare_cached(sql::IS_THERE)?.exists(rusqlite::params![last, self.id])?)
    }
}

impl Talk for Session<'_> {
    fn page(&self, below: i64, most: u64, budget: u64) -> rusqlite::Result<Page> {
        let mut statement = self.database.prepare_cached(sql::PAGE)?;
        let mut rows = statement.query(rusqlite::params![self.id, below, i64::try_from(most).unwrap_or(i64::MAX)])?;
        let mut last = 0;
        let mut lines = Vec::new();
        let mut bytes = 0;
        while bytes < budget
            && let Some(row) = rows.next()?
        {
            last = last.max(row.get(0)?);
            let line = line_of(row)?;
            bytes += line.size();
            lines.push(line);
        }
        lines.reverse();
        Ok(Page { lines, from: at(last) })
    }

    fn changes(&self, since: Cursor) -> rusqlite::Result<Change> {
        let last = self.last()?;
        if last == since.last {
            return Ok(Change::Nothing);
        }
        if !self.holds(since.last)? {
            return Ok(Change::Reset);
        }
        let mut statement = self.database.prepare_cached(sql::AFTER)?;
        let most = i64::try_from(MOST_MESSAGES).unwrap_or(i64::MAX);
        let rows = statement.query_map(rusqlite::params![self.id, since.last, most], line_of)?;
        let lines = rows.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(if lines.len() as u64 == MOST_MESSAGES { Change::Reset } else { Change::These(Page { lines, from: at(last) }) })
    }

    fn has_before(&self, seq: i64) -> rusqlite::Result<bool> {
        self.database.prepare_cached(sql::HAS_BEFORE)?.exists(rusqlite::params![self.id, seq])
    }
}

/// Prints the wanted messages of a session, as [`rows::run`] says; a message's position is its number.
///
/// # Errors
/// Exit 3 when the database is not there or of another shape; exit 4 when it cannot be read.
pub fn run(path: &Path, session: &str, wanted: &Wanted, bounds: Bounds, out: &mut impl Write) -> Result<(), Failure> {
    let Opened::Known(database) = store::open(path)? else {
        return Err(Failure::missing("unknown schema"));
    };
    rows::run(&database, &Session { database: &database, id: session }, wanted, bounds, out)
}
