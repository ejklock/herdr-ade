//! The messages of a session an agent keeps in a database, each printed as a line of JSON, and where to go on from. What the
//! agent's own commands (`opencode-rows`, `goose-rows`, `crush-rows`, `hermes-rows`) share: which messages are asked for, the form of the answer and the
//! wait. What a message is and when one changed is the agent's, told by its [`Talk`].

use crate::args::number;
use crate::elide;
use crate::failure::Failure;
use crate::follow::{RealClock, wait_for};
use crate::sqlite::failed;
use rusqlite::Connection;
use serde_json::value::RawValue;
use std::io::Write;
use std::time::Duration;

pub(crate) const MOST_MESSAGES: u64 = 1000;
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

/// Where an answer ended, as its last line said. An agent whose database has no such thing leaves a part at 0, or none.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Cursor {
    /// What goes up with every change of the session.
    pub counter: i64,
    /// When the latest written of the messages given was written, in the agent's own time.
    pub updated: i64,
    /// The position of the last message given.
    pub last: i64,
    /// The position of the first message taken back.
    pub revert: Option<i64>,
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

/// A session id that begins as the agent's do: after that, letters, digits, dashes or underscores.
///
/// # Errors
/// Exit 2 for anything else.
pub fn session_id<'a>(text: &'a str, prefix: &str) -> Result<&'a str, Failure> {
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-';
    let id = text.strip_prefix(prefix).filter(|rest| !rest.is_empty() && text.len() <= LONGEST_ID && rest.bytes().all(plain));
    id.map(|_| text).ok_or_else(|| Failure::refused(format!("session id refused: {text:?}")))
}

/// A row's JSON as it was written; `null` for text that is not JSON.
pub(crate) fn raw(data: &str) -> &str {
    serde_json::from_str::<&RawValue>(data).map_or("null", |_| data)
}

pub(crate) fn quoted(text: &str) -> String {
    serde_json::Value::from(text).to_string()
}

/// A sum in which another number, or another order of the same ones, gives another sum (FNV-1a), of 49 bits, which fit in the
/// fifteen digits a position may have.
pub(crate) fn sum(numbers: impl Iterator<Item = i64>) -> i64 {
    let hash = numbers.flat_map(i64::to_le_bytes).fold(0xcbf2_9ce4_8422_2325_u64, |sum, byte| (sum ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3));
    i64::try_from(hash >> 15).unwrap_or(0)
}

/// One message, ready to be printed.
pub(crate) struct Line {
    seq: i64,
    updated: i64,
    text: Vec<u8>,
}

impl Line {
    /// A message at its position, written last at `updated`, as the JSON `text`.
    pub fn new(seq: i64, updated: i64, text: String) -> Self {
        // Text between a row's values can hold a newline, which would end the record; one in a string is escaped.
        let text = if text.contains(['\n', '\r']) { text.replace(['\n', '\r'], " ") } else { text }.into_bytes();
        Self { seq, updated, text }
    }

    pub fn size(&self) -> u64 {
        self.text.len() as u64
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

/// Messages, oldest first, and the cursor before them, whose times and position they move on.
pub(crate) struct Page {
    pub lines: Vec<Line>,
    pub from: Cursor,
}

/// What a session came to since an answer.
pub(crate) enum Change {
    Nothing,
    /// What was given no longer holds.
    Reset,
    These(Page),
}

/// One session of an open database.
pub(crate) trait Talk {
    /// The newest messages below a position, at most so many, none after the one that crosses the budget of bytes.
    fn page(&self, below: i64, most: u64, budget: u64) -> rusqlite::Result<Page>;
    fn changes(&self, since: Cursor) -> rusqlite::Result<Change>;
    /// Whether a message lies before a position.
    fn has_before(&self, seq: i64) -> rusqlite::Result<bool>;
}

/// Prints the lines, then `C` with the cursor after them, the position of the first and whether any lies before it.
fn answer(talk: &impl Talk, page: &Page, out: &mut impl Write) -> Result<(), Failure> {
    let mut cursor = page.from;
    for line in &page.lines {
        cursor.updated = cursor.updated.max(line.updated);
        cursor.last = cursor.last.max(line.seq);
        line.print(out)?;
    }
    let first = page.lines.first().map(|line| line.seq);
    let before = first.or((cursor.last > 0).then_some(cursor.last));
    let earlier = before.map_or(Ok(false), |seq| talk.has_before(seq)).map_err(failed)?;
    let or_none = |position: Option<i64>| position.map_or_else(|| NO_POSITION.to_string(), |position| position.to_string());
    let Cursor { counter, updated, last, revert } = cursor;
    writeln!(out, "C\t{counter}\t{updated}\t{last}\t{}\t{}\t{}", or_none(revert), or_none(first), u8::from(earlier))?;
    Ok(())
}

/// How long to wait for a change, how often to look for one, and how many bytes of messages end a page.
#[derive(Clone, Copy)]
pub struct Bounds {
    pub seconds: u64,
    pub tick: Duration,
    pub budget: u64,
}

/// Prints the wanted messages of a session: a line `M <seq> <json>` for each, oldest first, then `C <counter> <updated> <last>
/// <revert> <first> <earlier>`, tab-separated. A wait prints nothing when nothing changed within its seconds, and `R` alone when
/// what was given no longer holds, so the reader starts again from the newest.
///
/// # Errors
/// Exit 4 when the database cannot be read.
pub(crate) fn run(database: &Connection, talk: &impl Talk, wanted: &Wanted, bounds: Bounds, out: &mut impl Write) -> Result<(), Failure> {
    let mut look = || {
        // One transaction, so all that is read is of the same moment.
        let moment = database.unchecked_transaction().map_err(failed)?;
        let change = match *wanted {
            Wanted::Tail(most) => talk.page(i64::MAX, most, bounds.budget).map(Change::These),
            Wanted::Before { seq, most } => talk.page(seq, most, bounds.budget).map(Change::These),
            Wanted::Since(cursor) => talk.changes(cursor),
        }
        .map_err(failed)?;
        match &change {
            Change::Nothing => {}
            Change::Reset => writeln!(out, "R")?,
            Change::These(page) => answer(talk, page, out)?,
        }
        moment.finish().map_err(failed)?;
        Ok(!matches!(change, Change::Nothing))
    };
    if look()? { Ok(()) } else { wait_for(&mut RealClock, bounds.seconds, bounds.tick, look) }
}
