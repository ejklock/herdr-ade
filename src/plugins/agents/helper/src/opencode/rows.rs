//! `opencode-rows`: the messages of one OpenCode session, each a JSON line with its parts, and where to go on from.
//!
//! OpenCode changes a message in place while a turn runs: a tool call is written when it starts and again when it ends.
//! Every such change also raises the session's counter in `event_sequence`, so a wait asks for that one number, by key, at
//! each look, and reads messages only once it moved: those after the last one given, and those of the `STILL_OPEN` before
//! it that were written since. A message further back is not read again; OpenCode writes only in the turn that runs.
//!
//! The person can take messages back (`/undo`): the session then names the first one taken back, and it and what follows are
//! not given. OpenCode removes them at the next prompt. Whenever that name changes the answer is a reset.

use super::store::{self, Opened, failed, sql};
use crate::args::number;
use crate::elide;
use crate::failure::Failure;
use crate::follow::{RealClock, wait_for};
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::value::RawValue;
use std::io::Write;
use std::path::Path;
use std::time::Duration;

const MOST_MESSAGES: u64 = 1000;
/// How many messages before the last one given are looked at for a change.
const STILL_OPEN: u64 = 64;
const NO_POSITION: &str = "-";
const LONGEST_ID: usize = 128;

/// Which messages are wanted.
#[derive(Debug)]
pub enum Wanted {
    /// The newest ones, at most this many.
    Tail(u64),
    /// The newest ones before a position, at most this many.
    Before { seq: i64, most: u64 },
    /// What changed since an answer, waiting for a change.
    Since(Cursor),
}

/// Where an answer ended, as its last line said.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cursor {
    /// The session's counter.
    counter: i64,
    /// When the latest written of the messages given was written, in OpenCode's milliseconds.
    updated: i64,
    /// The position of the last message given.
    last: i64,
    /// The position of the first message taken back.
    revert: Option<i64>,
}

fn position(text: &str) -> Result<i64, Failure> {
    number(text, "position").map(|position| i64::try_from(position).unwrap_or(i64::MAX))
}

fn most(text: &str) -> Result<u64, Failure> {
    let most = number(text, "messages")?;
    if most == 0 || most > MOST_MESSAGES { Err(Failure::refused(format!("messages are not from 1 to {MOST_MESSAGES}: {text}"))) } else { Ok(most) }
}

impl Wanted {
    /// Reads `tail:N`, `before:SEQ:N` or `from:COUNTER:UPDATED:LAST:REVERT`, whose `REVERT` is a position or `-`.
    ///
    /// # Errors
    /// Exit 2 for anything else.
    pub fn parse(text: &str) -> Result<Self, Failure> {
        match text.split(':').collect::<Vec<_>>().as_slice() {
            ["tail", count] => Ok(Self::Tail(most(count)?)),
            ["before", seq, count] => Ok(Self::Before { seq: position(seq)?, most: most(count)? }),
            ["from", counter, updated, last, revert] => Ok(Self::Since(Cursor {
                counter: position(counter)?,
                updated: position(updated)?,
                last: position(last)?,
                revert: if *revert == NO_POSITION { None } else { Some(position(revert)?) },
            })),
            _ => Err(Failure::refused(format!("position refused: {text}"))),
        }
    }
}

/// An OpenCode session id: `ses_` and letters, digits, dashes or underscores.
///
/// # Errors
/// Exit 2 for anything else.
pub fn session_id(text: &str) -> Result<&str, Failure> {
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-';
    let id = text.strip_prefix("ses_").filter(|rest| !rest.is_empty() && text.len() <= LONGEST_ID && rest.bytes().all(plain));
    id.map(|_| text).ok_or_else(|| Failure::refused(format!("session id refused: {text:?}")))
}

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

/// A row's JSON as it was written; `null` for text that is not JSON.
fn raw(data: &str) -> &str {
    serde_json::from_str::<&RawValue>(data).map_or("null", |_| data)
}

/// One message with its parts, ready to be printed.
struct Line {
    seq: i64,
    updated: i64,
    text: Vec<u8>,
}

impl Line {
    fn of(message: &Message, parts: &[Part]) -> Self {
        let joined: Vec<String> = parts.iter().map(|part| format!("{{\"ordinal\":{},\"data\":{}}}", part.ordinal, raw(&part.data))).collect();
        let (id, kind) = (quoted(&message.id), quoted(&message.kind));
        let text = format!("{{\"id\":{id},\"type\":{kind},\"seq\":{},\"data\":{},\"parts\":[{}]}}", message.seq, raw(&message.data), joined.join(","));
        // Text between a row's values can hold a newline, which would end the record; one in a string is escaped.
        let text = if text.contains(['\n', '\r']) { text.replace(['\n', '\r'], " ") } else { text }.into_bytes();
        let updated = parts.iter().map(|part| part.updated).fold(message.updated, i64::max);
        Self { seq: message.seq, updated, text }
    }

    fn print(&self, out: &mut impl Write) -> Result<(), Failure> {
        write!(out, "M\t{}\t", self.seq)?;
        match elide::scan(&self.text) {
            Some(scan) => elide::write_elided(out, &self.text, &scan, 0)?,
            None => out.write_all(&self.text)?,
        }
        out.write_all(b"\n")?;
        Ok(())
    }
}

fn quoted(text: &str) -> String {
    serde_json::Value::from(text).to_string()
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
        Ok(Line::of(message, &parts.collect::<rusqlite::Result<Vec<_>>>()?))
    }

    fn changed_since(&self, message: &Message, updated: i64) -> rusqlite::Result<bool> {
        if message.updated >= updated {
            return Ok(true);
        }
        let last: Option<i64> = self.database.prepare_cached(sql::LAST_CHANGE)?.query_row([&message.id], |row| row.get(0))?;
        Ok(last.is_some_and(|last| last >= updated))
    }

    fn has_before(&self, seq: i64) -> rusqlite::Result<bool> {
        Ok(!self.messages(sql::PAGE, &[seq, 1])?.is_empty())
    }
}

/// Prints the newest messages below `below`, oldest first, until the budget is crossed, and where to go on.
fn page(session: &Session<'_>, below: i64, most: u64, budget: u64, out: &mut impl Write) -> Result<(), Failure> {
    let (counter, revert) = (session.counter().map_err(failed)?, session.revert().map_err(failed)?);
    let below = revert.map_or(below, |revert| below.min(revert));
    let mut lines = Vec::new();
    let mut bytes = 0;
    for message in session.messages(sql::PAGE, &[below, i64::try_from(most).unwrap_or(i64::MAX)]).map_err(failed)? {
        let line = session.line(&message).map_err(failed)?;
        bytes += line.text.len() as u64;
        lines.push(line);
        if bytes >= budget {
            break;
        }
    }
    lines.reverse();
    let cursor = Cursor { counter, updated: 0, last: 0, revert };
    answer(session, &lines, cursor, out)
}

/// Prints the messages that changed since the cursor and where to go on, or a reset; `false` while the counter stands.
fn changes(session: &Session<'_>, cursor: Cursor, out: &mut impl Write) -> Result<bool, Failure> {
    let counter = session.counter().map_err(failed)?;
    if counter == cursor.counter {
        return Ok(false);
    }
    let revert = session.revert().map_err(failed)?;
    let below = revert.unwrap_or(i64::MAX);
    let most = i64::try_from(MOST_MESSAGES).unwrap_or(i64::MAX);
    let new = session.messages(sql::AFTER, &[cursor.last, below, most]).map_err(failed)?;
    if revert != cursor.revert || new.len() as u64 == MOST_MESSAGES {
        writeln!(out, "R")?;
        return Ok(true);
    }
    let open = session.messages(sql::PAGE, &[cursor.last.saturating_add(1).min(below), i64::try_from(STILL_OPEN).unwrap_or(i64::MAX)]).map_err(failed)?;
    let mut lines = Vec::new();
    for message in open.iter().rev() {
        if session.changed_since(message, cursor.updated).map_err(failed)? {
            lines.push(session.line(message).map_err(failed)?);
        }
    }
    for message in &new {
        lines.push(session.line(message).map_err(failed)?);
    }
    answer(session, &lines, Cursor { counter, revert, ..cursor }, out)?;
    Ok(true)
}

/// Prints the lines, then `C` with the cursor after them, the position of the first and whether any lies before it.
fn answer(session: &Session<'_>, lines: &[Line], from: Cursor, out: &mut impl Write) -> Result<(), Failure> {
    let mut cursor = from;
    for line in lines {
        cursor.updated = cursor.updated.max(line.updated);
        cursor.last = cursor.last.max(line.seq);
        line.print(out)?;
    }
    let first = lines.first().map(|line| line.seq);
    let before = first.or((cursor.last > 0).then_some(cursor.last));
    let earlier = before.map_or(Ok(false), |seq| session.has_before(seq)).map_err(failed)?;
    let or_none = |position: Option<i64>| position.map_or_else(|| NO_POSITION.to_string(), |position| position.to_string());
    let Cursor { counter, updated, last, revert } = cursor;
    writeln!(out, "C\t{counter}\t{updated}\t{last}\t{}\t{}\t{}", or_none(revert), or_none(first), u8::from(earlier))?;
    Ok(())
}

/// Prints the wanted messages of a session: a line `M <seq> <json>` for each, oldest first, then `C <counter> <updated> <last>
/// <revert> <first> <earlier>`, tab-separated. A wait prints nothing when nothing changed within `seconds`, and `R` alone when
/// what was given no longer holds, so the reader starts again from the newest.
///
/// # Errors
/// Exit 3 when the database is not there or of another shape; exit 4 when it cannot be read.
pub fn run(path: &Path, session: &str, seconds: u64, budget: u64, wanted: &Wanted, tick: Duration, out: &mut impl Write) -> Result<(), Failure> {
    let Opened::Known(database) = store::open(path)? else {
        return Err(Failure::missing("unknown schema"));
    };
    let session = Session { database: &database, id: session };
    let mut look = || {
        // One transaction, so the counter and the messages are of the same moment.
        let moment = database.unchecked_transaction().map_err(failed)?;
        let answered = match *wanted {
            Wanted::Tail(most) => page(&session, i64::MAX, most, budget, out).map(|()| true),
            Wanted::Before { seq, most } => page(&session, seq, most, budget, out).map(|()| true),
            Wanted::Since(cursor) => changes(&session, cursor, out),
        }?;
        moment.finish().map_err(failed)?;
        Ok(answered)
    };
    if look()? { Ok(()) } else { wait_for(&mut RealClock, seconds, tick, look) }
}
