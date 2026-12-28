//! `opencode-rows`: the messages of one OpenCode session, each a JSON line with its parts, and where to go on from.
//!
//! OpenCode changes a message in place while a turn runs: a tool call is written when it starts and again when it ends.
//! Every such change also raises the session's counter in `event_sequence`, so a wait asks for that one number, by key, at
//! each look, and reads messages only once it moved: those after the last one given, and those of the `STILL_OPEN` before
//! it that were written since. A message further back is not read again; OpenCode writes only in the turn that runs.
//!
//! The person can take messages back (`/undo`): the session then names the first one taken back, and it and what follows are
//! not given. OpenCode removes them at the next prompt. Whenever that name changes the answer is a reset.

use super::store::{self, sql};
use crate::failure::Failure;
use crate::rows::{self, Bounds, Change, Cursor, Line, MOST_MESSAGES, Page, Talk, Wanted, quoted, raw};
use crate::sqlite::Opened;
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use std::io::Write;
use std::path::Path;

/// How many messages before the last one given are looked at for a change.
const STILL_OPEN: u64 = 64;

struct Message {
    id: String,
    kind: String,
    seq: i64,
    updated: i64,
    data: String,
}

struct Part {
    ordinal: i64,
    updated: i64,
    data: String,
}

fn line_of(message: &Message, parts: &[Part]) -> Line {
    let joined: Vec<String> = parts.iter().map(|part| format!("{{\"ordinal\":{},\"data\":{}}}", part.ordinal, raw(&part.data))).collect();
    let (id, kind) = (quoted(&message.id), quoted(&message.kind));
    let text = format!("{{\"id\":{id},\"type\":{kind},\"seq\":{},\"data\":{},\"parts\":[{}]}}", message.seq, raw(&message.data), joined.join(","));
    let updated = parts.iter().map(|part| part.updated).fold(message.updated, i64::max);
    Line::new(message.seq, updated, text)
}

/// One session of an open database.
struct Session<'a> {
    database: &'a Connection,
    id: &'a str,
}

#[derive(Deserialize)]
struct Revert {
    #[serde(rename = "messageID")]
    message: String,
}

impl Session<'_> {
    fn counter(&self) -> rusqlite::Result<i64> {
        Ok(self.database.prepare_cached(sql::COUNTER)?.query_row([self.id], |row| row.get(0)).optional()?.unwrap_or(0))
    }

    /// The position of the first message taken back; none when none is, or when it is there no more.
    fn revert(&self) -> rusqlite::Result<Option<i64>> {
        let text: Option<Option<String>> = self.database.prepare_cached(sql::REVERT)?.query_row([self.id], |row| row.get(0)).optional()?;
        let Some(revert) = text.flatten().and_then(|text| serde_json::from_str::<Revert>(&text).ok()) else {
            return Ok(None);
        };
        self.database.prepare_cached(sql::SEQ_OF)?.query_row([self.id, &revert.message], |row| row.get(0)).optional()
    }

    fn messages(&self, statement: &str, bounds: &[i64]) -> rusqlite::Result<Vec<Message>> {
        let mut statement = self.database.prepare_cached(statement)?;
        let bound = std::iter::once(&self.id as &dyn rusqlite::ToSql).chain(bounds.iter().map(|bound| bound as &dyn rusqlite::ToSql));
        let rows = statement.query_map(rusqlite::params_from_iter(bound), |row| {
            Ok(Message { id: row.get(0)?, kind: row.get(1)?, seq: row.get(2)?, updated: row.get(3)?, data: row.get(4)? })
        })?;
        rows.collect()
    }

    fn line(&self, message: &Message) -> rusqlite::Result<Line> {
        let mut statement = self.database.prepare_cached(sql::PARTS)?;
        let parts = statement.query_map([&message.id], |row| Ok(Part { ordinal: row.get(0)?, updated: row.get(1)?, data: row.get(2)? }))?;
        Ok(line_of(message, &parts.collect::<rusqlite::Result<Vec<_>>>()?))
    }

    fn changed_since(&self, message: &Message, updated: i64) -> rusqlite::Result<bool> {
        if message.updated >= updated {
            return Ok(true);
        }
        let last: Option<i64> = self.database.prepare_cached(sql::LAST_CHANGE)?.query_row([&message.id], |row| row.get(0))?;
        Ok(last.is_some_and(|last| last >= updated))
    }
}

impl Talk for Session<'_> {
    fn page(&self, below: i64, most: u64, budget: u64) -> rusqlite::Result<Page> {
        let (counter, revert) = (self.counter()?, self.revert()?);
        let below = revert.map_or(below, |revert| below.min(revert));
        let mut lines = Vec::new();
        let mut bytes = 0;
        for message in self.messages(sql::PAGE, &[below, i64::try_from(most).unwrap_or(i64::MAX)])? {
            let line = self.line(&message)?;
            bytes += line.size();
            lines.push(line);
            if bytes >= budget {
                break;
            }
        }
        lines.reverse();
        Ok(Page { lines, from: Cursor { counter, revert, ..Cursor::default() } })
    }

    fn changes(&self, since: Cursor) -> rusqlite::Result<Change> {
        let counter = self.counter()?;
        if counter == since.counter {
            return Ok(Change::Nothing);
        }
        let revert = self.revert()?;
        let below = revert.unwrap_or(i64::MAX);
        let new = self.messages(sql::AFTER, &[since.last, below, i64::try_from(MOST_MESSAGES).unwrap_or(i64::MAX)])?;
        if revert != since.revert || new.len() as u64 == MOST_MESSAGES {
            return Ok(Change::Reset);
        }
        let open = self.messages(sql::PAGE, &[since.last.saturating_add(1).min(below), i64::try_from(STILL_OPEN).unwrap_or(i64::MAX)])?;
        let mut lines = Vec::new();
        for message in open.iter().rev() {
            if self.changed_since(message, since.updated)? {
                lines.push(self.line(message)?);
            }
        }
        for message in &new {
            lines.push(self.line(message)?);
        }
        Ok(Change::These(Page { lines, from: Cursor { counter, revert, ..since } }))
    }

    fn has_before(&self, seq: i64) -> rusqlite::Result<bool> {
        Ok(!self.messages(sql::PAGE, &[seq, 1])?.is_empty())
    }
}

/// Prints the wanted messages of a session, as [`rows::run`] says.
///
/// # Errors
/// Exit 3 when the database is not there or of another shape; exit 4 when it cannot be read.
pub fn run(path: &Path, session: &str, wanted: &Wanted, bounds: Bounds, out: &mut impl Write) -> Result<(), Failure> {
    let Opened::Known(database) = store::open(path)? else {
        return Err(Failure::missing("unknown schema"));
    };
    rows::run(&database, &Session { database: &database, id: session }, wanted, bounds, out)
}
