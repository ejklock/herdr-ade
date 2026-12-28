//! `hermes-rows`: the messages of one Hermes session, each a JSON line, and where to go on from.
//!
//! Hermes writes a message once, whole, and seldom again; its session counts both the times one was written again and the times
//! some were taken back. A wait asks for the messages after the last one given and for the session's figures: one written
//! again has the latest of them given again, as Hermes does not tell which it was, and one taken back is a reset. The figures
//! alone, which Hermes writes after the message they count, bring the last message again.
//!
//! The calls of a message, their arguments and what a tool answered are JSON kept as text. They are given as JSON, so that what
//! is long in them is left out as anywhere else and not the whole.

use super::store::{self, sql};
use crate::failure::Failure;
use crate::rows::{self, Bounds, Change, Cursor, Line, MOST_MESSAGES, Page, Talk, Wanted, quoted, sum};
use crate::sqlite::Opened;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Deserialize;
use serde_json::value::RawValue;
use std::io::Write;
use std::path::Path;

/// How many of the latest messages are given again once one was written again.
const WRITTEN_AGAIN: i64 = 64;

/// What Hermes puts before a content that is JSON and not a text.
const NOT_A_TEXT: &str = "\0json:";

/// The JSON a text holds, when it is an object or a list.
fn json_in(text: &str) -> Option<&str> {
    let is_json = text.starts_with(['{', '[']) && serde_json::from_str::<&RawValue>(text).is_ok();
    is_json.then_some(text)
}

/// What a tool answered, out of the note to the model that Hermes puts around what comes from the web.
fn without_note(content: &str) -> &str {
    let noted = content.strip_prefix("<untrusted_tool_result ").and_then(|rest| rest.strip_suffix("\n</untrusted_tool_result>"));
    noted.and_then(|noted| noted.split_once("\n\n")).map_or(content, |(_, answered)| answered)
}

/// A message's content as JSON: a text, or what Hermes keeps as JSON.
fn content_of(content: &str, is_answer: bool) -> String {
    if let Some(kept) = content.strip_prefix(NOT_A_TEXT) {
        return rows::raw(kept).to_string();
    }
    let answered = if is_answer { without_note(content) } else { content };
    json_in(answered).filter(|_| is_answer).map_or_else(|| quoted(answered), str::to_string)
}

#[derive(Deserialize)]
struct Call {
    id: String,
    function: Asked,
}

#[derive(Deserialize)]
struct Asked {
    name: String,
    arguments: String,
}

/// The calls of a message, each `{"id","name","input"}`.
fn calls_of(kept: Option<&str>) -> String {
    let calls: Vec<Call> = kept.and_then(|kept| serde_json::from_str(kept).ok()).unwrap_or_default();
    let one = |Call { id, function: Asked { name, arguments } }: &Call| {
        let input = json_in(arguments).map_or_else(|| quoted(arguments), str::to_string);
        format!("{{\"id\":{},\"name\":{},\"input\":{input}}}", quoted(id), quoted(name))
    };
    format!("[{}]", calls.iter().map(one).collect::<Vec<_>>().join(","))
}

/// What Hermes keeps of the whole session.
#[derive(Default)]
struct Figures {
    messages: i64,
    taken_back: i64,
    written_again: i64,
    input: i64,
    output: i64,
    cache_read: i64,
    cache_write: i64,
    cost: Option<f64>,
    model: Option<String>,
}

impl Figures {
    fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
        let count = |index: usize| Ok::<_, rusqlite::Error>(row.get::<_, Option<i64>>(index)?.unwrap_or(0));
        Ok(Self {
            messages: count(0)?,
            taken_back: count(1)?,
            written_again: count(2)?,
            input: count(3)?,
            output: count(4)?,
            cache_read: count(5)?,
            cache_write: count(6)?,
            cost: row.get::<_, Option<f64>>(7)?.or(row.get(8)?),
            model: row.get(9)?,
        })
    }

    /// What tells that any of them changed.
    fn state(&self) -> i64 {
        let cost = i64::from_le_bytes(self.cost.unwrap_or(0.0).to_le_bytes());
        let model = self.model.as_deref().unwrap_or("").bytes().map(i64::from);
        let counts = [self.messages, self.taken_back, self.written_again, self.input, self.output, self.cache_read, self.cache_write, cost];
        sum(counts.into_iter().chain(model))
    }

    fn cursor(&self) -> Cursor {
        Cursor { counter: self.state(), updated: self.written_again, last: 0, revert: Some(self.taken_back) }
    }

    fn json(&self) -> String {
        let Self { input, output, cache_read, cache_write, cost, model, .. } = self;
        let model = model.as_deref().map_or_else(|| "null".to_string(), quoted);
        let cost = serde_json::Value::from(*cost);
        format!("{{\"model\":{model},\"input\":{input},\"output\":{output},\"cacheRead\":{cache_read},\"cacheWrite\":{cache_write},\"cost\":{cost}}}")
    }
}

/// One session of an open database.
struct Session<'a> {
    database: &'a Connection,
    id: &'a str,
}

impl Session<'_> {
    fn figures(&self) -> rusqlite::Result<Figures> {
        let found = self.database.prepare_cached(sql::FIGURES)?.query_row([self.id], Figures::read).optional()?;
        Ok(found.unwrap_or_default())
    }

    fn holds(&self, last: i64) -> rusqlite::Result<bool> {
        Ok(last == 0 || self.database.prepare_cached(sql::IS_THERE)?.exists(params![self.id, last])?)
    }

    fn after(&self, last: i64, session: &str) -> rusqlite::Result<Vec<Line>> {
        let mut statement = self.database.prepare_cached(sql::AFTER)?;
        let rows = statement.query_map(params![self.id, last, i64::try_from(MOST_MESSAGES).unwrap_or(i64::MAX)], |row| line_of(row, session))?;
        rows.collect()
    }

    /// The newest messages below a position, oldest first, none after the one that crosses the budget of bytes.
    fn below(&self, position: i64, most: i64, budget: u64, session: &str) -> rusqlite::Result<Vec<Line>> {
        let mut statement = self.database.prepare_cached(sql::PAGE)?;
        let mut rows = statement.query(params![self.id, position, most])?;
        let mut lines = Vec::new();
        let mut bytes = 0;
        while bytes < budget
            && let Some(row) = rows.next()?
        {
            let line = line_of(row, session)?;
            bytes += line.size();
            lines.push(line);
        }
        lines.reverse();
        Ok(lines)
    }
}

impl Talk for Session<'_> {
    fn page(&self, below: i64, most: u64, budget: u64) -> rusqlite::Result<Page> {
        let figures = self.figures()?;
        let lines = self.below(below, i64::try_from(most).unwrap_or(i64::MAX), budget, &figures.json())?;
        Ok(Page { lines, from: figures.cursor() })
    }

    fn changes(&self, since: Cursor) -> rusqlite::Result<Change> {
        let figures = self.figures()?;
        let now = figures.cursor();
        let session = figures.json();
        let new = self.after(since.last, &session)?;
        if new.is_empty() && now.counter == since.counter {
            return Ok(Change::Nothing);
        }
        if new.len() as u64 == MOST_MESSAGES || now.revert != since.revert || !self.holds(since.last)? {
            return Ok(Change::Reset);
        }
        let again = if now.updated != since.updated { WRITTEN_AGAIN } else { i64::from(new.is_empty()) };
        let mut lines = self.below(since.last.saturating_add(1), again, u64::MAX, &session)?;
        lines.extend(new);
        Ok(Change::These(Page { lines, from: Cursor { last: since.last, ..now } }))
    }

    fn has_before(&self, seq: i64) -> rusqlite::Result<bool> {
        self.database.prepare_cached(sql::HAS_BEFORE)?.exists(params![self.id, seq])
    }
}

/// A moment in milliseconds, which Hermes keeps as seconds with a fraction.
#[allow(clippy::cast_possible_truncation)]
fn milliseconds(seconds: f64) -> i64 {
    (seconds * 1000.0) as i64
}

fn line_of(row: &Row<'_>, session: &str) -> rusqlite::Result<Line> {
    let text = |index: usize| row.get_ref(index)?.as_str_or_null().map_err(rusqlite::Error::from);
    let name = |index: usize| Ok::<_, rusqlite::Error>(text(index)?.map_or_else(|| "null".to_string(), quoted));
    let (seq, role, at) = (row.get(0)?, text(1)?.unwrap_or_default(), milliseconds(row.get(2)?));
    let (finish, kind, call, tool) = (name(3)?, name(4)?, name(7)?, name(8)?);
    let note = text(5)?.map_or("null", rows::raw);
    let is_summary = row.get::<_, i64>(6)? != 0;
    let (calls, content) = (calls_of(text(9)?), text(10)?.map_or_else(|| "null".to_string(), |kept| content_of(kept, role == "tool")));
    let role = quoted(role);
    let record = format!(
        "{{\"role\":{role},\"at\":{at},\"finish\":{finish},\"kind\":{kind},\"note\":{note},\"summary\":{is_summary},\"session\":{session},\"callId\":{call},\"tool\":{tool},\"calls\":{calls},\"content\":{content}}}"
    );
    Ok(Line::new(seq, 0, record))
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
