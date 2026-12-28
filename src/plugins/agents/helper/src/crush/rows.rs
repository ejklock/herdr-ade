//! `crush-rows`: the messages of one Crush session, each a JSON line, and where to go on from.
//!
//! Crush writes a message again while it grows, several times a second, and dates it to the second, so neither its number
//! nor its date tells a change. What does is a sum over the latest messages, of the number, length and date of each, and
//! over what the session spent: a wait asks for it at each look, and once it is another one reads the messages after the
//! last one given and those of the latest written since. A message further back is not read again; Crush writes only in the
//! turn that runs. The last one given being gone, as when a compaction is taken back, is a reset.
//!
//! The input of a tool and what Crush notes of its result are JSON kept as a text in the message's own JSON. Both are given
//! as JSON, so that what is long in them is left out as anywhere else and not the whole. A long text the person pasted, which
//! Crush keeps as a file, is given as their text (see `files`).

use super::files::pasted_text;
use super::store::{self, sql};
use crate::failure::Failure;
use crate::rows::{self, Bounds, Change, Cursor, Line, MOST_MESSAGES, Page, Talk, Wanted, quoted};
use crate::sqlite::Opened;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use serde_json::value::{RawValue, to_raw_value};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;

/// How many of the latest messages are looked at for a change.
const STILL_OPEN: i64 = 64;

/// The fields of a part that hold JSON as a text.
const KEPT_AS_TEXT: [&str; 2] = ["input", "metadata"];

#[derive(Deserialize, Serialize)]
struct Part {
    #[serde(rename = "type")]
    kind: String,
    data: BTreeMap<String, Box<RawValue>>,
}

/// The JSON a text holds; none for a value that is not a text of JSON.
fn unwrapped(value: &RawValue) -> Option<Box<RawValue>> {
    let text: String = serde_json::from_str(value.get()).ok()?;
    RawValue::from_string(text).ok()
}

impl Part {
    /// Puts what the part keeps as text in its place: JSON, or what the person pasted; the bytes of another file go.
    fn open(&mut self) {
        for (name, value) in &mut self.data {
            if KEPT_AS_TEXT.contains(&name.as_str())
                && let Some(json) = unwrapped(value)
            {
                *value = json;
            }
        }
        if self.kind == "binary" {
            self.open_file();
        }
    }

    fn open_file(&mut self) {
        let pasted = serde_json::to_string(&self.data).ok().and_then(|file| pasted_text(&file));
        match pasted.and_then(|text| to_raw_value(&text).ok()) {
            Some(text) => *self = Self { kind: "text".to_string(), data: BTreeMap::from([("text".to_string(), text)]) },
            None => drop(self.data.remove("Data")),
        }
    }
}

/// A message's parts, with what they keep as text in its place; an empty list for text that is no list of parts.
fn parts_of(kept: &str) -> String {
    let mut parts: Vec<Part> = serde_json::from_str(kept).unwrap_or_default();
    parts.iter_mut().for_each(Part::open);
    serde_json::to_string(&parts).unwrap_or_else(|_| "[]".to_string())
}

/// What the session's last request held and what the session cost.
struct Spent {
    prompt: i64,
    completion: i64,
    cost: f64,
}

/// One session of an open database.
struct Session<'a> {
    database: &'a Connection,
    id: &'a str,
}

/// A sum in which another number, or another order of the same ones, gives another sum (FNV-1a), of 49 bits, which fit in the
/// fifteen digits a position may have.
fn sum(numbers: impl Iterator<Item = i64>) -> i64 {
    let hash = numbers.flat_map(i64::to_le_bytes).fold(0xcbf2_9ce4_8422_2325_u64, |sum, byte| (sum ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3));
    i64::try_from(hash >> 15).unwrap_or(0)
}

impl Session<'_> {
    fn spent(&self) -> rusqlite::Result<Spent> {
        let read = |row: &Row<'_>| Ok(Spent { prompt: row.get(0)?, completion: row.get(1)?, cost: row.get(2)? });
        let spent = self.database.prepare_cached(sql::SPENT)?.query_row([self.id], read).optional()?;
        Ok(spent.unwrap_or(Spent { prompt: 0, completion: 0, cost: 0.0 }))
    }

    /// What tells a change of the latest messages, or of what was spent.
    fn state(&self, spent: &Spent) -> rusqlite::Result<i64> {
        let mut statement = self.database.prepare_cached(sql::LATEST)?;
        let rows = statement.query_map(params![self.id, STILL_OPEN], |row| Ok([row.get(0)?, row.get(1)?, row.get(2)?]))?;
        let latest = rows.collect::<rusqlite::Result<Vec<[i64; 3]>>>()?;
        let figures = [spent.prompt, spent.completion, i64::from_le_bytes(spent.cost.to_le_bytes())];
        Ok(sum(latest.into_iter().flatten().chain(figures)))
    }

    /// Whether the last message given is there still.
    fn holds(&self, last: i64) -> rusqlite::Result<bool> {
        Ok(last == 0 || self.database.prepare_cached(sql::IS_THERE)?.exists(params![last, self.id])?)
    }

    fn after(&self, last: i64, spent: &Spent) -> rusqlite::Result<Vec<Line>> {
        let mut statement = self.database.prepare_cached(sql::AFTER)?;
        let rows = statement.query_map(params![self.id, last, i64::try_from(MOST_MESSAGES).unwrap_or(i64::MAX)], |row| line_of(row, spent))?;
        rows.collect()
    }

    /// Those of the latest messages up to a position that were written since a second, that one too, oldest first.
    fn written_since(&self, updated: i64, last: i64, spent: &Spent) -> rusqlite::Result<Vec<Line>> {
        let mut statement = self.database.prepare_cached(sql::PAGE)?;
        let mut rows = statement.query(params![self.id, last.saturating_add(1), STILL_OPEN])?;
        let mut lines = Vec::new();
        while let Some(row) = rows.next()? {
            if row.get::<_, i64>(4)? >= updated {
                lines.push(line_of(row, spent)?);
            }
        }
        lines.reverse();
        Ok(lines)
    }
}

impl Talk for Session<'_> {
    fn page(&self, below: i64, most: u64, budget: u64) -> rusqlite::Result<Page> {
        let spent = self.spent()?;
        let mut statement = self.database.prepare_cached(sql::PAGE)?;
        let mut rows = statement.query(params![self.id, below, i64::try_from(most).unwrap_or(i64::MAX)])?;
        let mut lines = Vec::new();
        let mut bytes = 0;
        while bytes < budget
            && let Some(row) = rows.next()?
        {
            let line = line_of(row, &spent)?;
            bytes += line.size();
            lines.push(line);
        }
        lines.reverse();
        Ok(Page { lines, from: Cursor { counter: self.state(&spent)?, ..Cursor::default() } })
    }

    fn changes(&self, since: Cursor) -> rusqlite::Result<Change> {
        let spent = self.spent()?;
        let counter = self.state(&spent)?;
        if counter == since.counter {
            return Ok(Change::Nothing);
        }
        let new = self.after(since.last, &spent)?;
        if new.len() as u64 == MOST_MESSAGES || !self.holds(since.last)? {
            return Ok(Change::Reset);
        }
        let mut lines = self.written_since(since.updated, since.last, &spent)?;
        lines.extend(new);
        Ok(Change::These(Page { lines, from: Cursor { counter, ..since } }))
    }

    fn has_before(&self, seq: i64) -> rusqlite::Result<bool> {
        self.database.prepare_cached(sql::HAS_BEFORE)?.exists(params![self.id, seq])
    }
}

fn line_of(row: &Row<'_>, spent: &Spent) -> rusqlite::Result<Line> {
    let (seq, updated, at): (i64, i64, i64) = (row.get(0)?, row.get(4)?, row.get(3)?);
    let (id, role) = (quoted(row.get_ref(1)?.as_str()?), quoted(row.get_ref(2)?.as_str()?));
    let model = row.get_ref(5)?.as_str_or_null()?.map_or_else(|| "null".to_string(), quoted);
    let (is_summary, parts) = (row.get::<_, i64>(6)? != 0, parts_of(row.get_ref(7)?.as_str()?));
    let Spent { prompt, completion, cost } = spent;
    let session = format!("{{\"prompt\":{prompt},\"completion\":{completion},\"cost\":{}}}", serde_json::Value::from(*cost));
    let text = format!("{{\"id\":{id},\"role\":{role},\"at\":{at},\"model\":{model},\"summary\":{is_summary},\"session\":{session},\"parts\":{parts}}}");
    Ok(Line::new(seq, updated, text))
}

/// Prints the wanted messages of a session, as [`rows::run`] says; a message's position is its row's number.
///
/// # Errors
/// Exit 3 when the database is not there or of another shape; exit 4 when it cannot be read.
pub fn run(path: &Path, session: &str, wanted: &Wanted, bounds: Bounds, out: &mut impl Write) -> Result<(), Failure> {
    let Opened::Known(database) = store::open(path)? else {
        return Err(Failure::missing("unknown schema"));
    };
    rows::run(&database, &Session { database: &database, id: session }, wanted, bounds, out)
}
