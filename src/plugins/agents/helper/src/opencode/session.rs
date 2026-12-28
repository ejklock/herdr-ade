//! `opencode-session`: the session an OpenCode process shows, from the title OpenCode gave its terminal. OpenCode 2.4.4 names
//! the session on screen there and nowhere else: `OC | <title>`, a title of more than 40 UTF-16 units cut to 37 and an
//! ellipsis, each run of control characters made a space; and `OpenCode` on the start screen and for a session it has not
//! named yet. The title changes with the session within a few hundredths of a second.
//!
//! A title is evidence only when one session of the whole database, sub-agents' included, is shown by it: two are
//! "several", whatever their folders, since OpenCode can show a session of another folder.
//!
//! The database is the process's own: `OPENCODE_DB`, else `opencode/opencode.db` below `XDG_DATA_HOME` or
//! `HOME/.local/share`. A process told to use another server (`--server`) keeps its sessions elsewhere and is "can't tell".

use super::store::{self, sql};
use crate::bind::{CANT_TELL, Launch, Proc, launch_of, process_id};
use crate::failure::Failure;
use crate::sqlite::{Opened, failed};
use rusqlite::Connection;
use std::io::Write;
use std::path::PathBuf;

const START_SCREEN: &str = "OpenCode";
const SESSION_PREFIX: &str = "OC | ";
const LONGEST_SHOWN: usize = 40;
const SHOWN_OF_A_LONGER: usize = 37;

/// A session's title as OpenCode writes it to the terminal, without the spaces at its end, which a terminal may drop.
fn shown(title: &str) -> String {
    let units: Vec<u16> = title.encode_utf16().collect();
    let cut = if units.len() > LONGEST_SHOWN { String::from_utf16_lossy(&units[..SHOWN_OF_A_LONGER]) + "…" } else { title.to_string() };
    let mut text = String::with_capacity(cut.len());
    let mut in_control = false;
    for character in cut.chars() {
        if !character.is_control() {
            text.push(character);
        } else if !in_control {
            text.push(' ');
        }
        in_control = character.is_control();
    }
    text.truncate(text.trim_end().len());
    text
}

fn uses_another_server(arguments: &[String]) -> bool {
    arguments.iter().any(|argument| argument == "--server" || argument.starts_with("--server="))
}

/// The database a process keeps its sessions in; none when its environment names no absolute place.
fn database_of(launch: &Launch) -> Option<PathBuf> {
    if uses_another_server(&launch.arguments) {
        return None;
    }
    let named = |name| launch.variable(name).filter(|value| !value.is_empty()).map(PathBuf::from);
    let database = named("OPENCODE_DB").or_else(|| {
        let data = named("XDG_DATA_HOME").or_else(|| Some(named("HOME")?.join(".local").join("share")))?;
        Some(data.join("opencode").join("opencode.db"))
    })?;
    database.is_absolute().then_some(database)
}

/// How many sessions a title shows: the one, several or none.
enum Shown {
    One(String),
    Several,
    None,
}

fn sessions_shown_by(database: &Connection, title: &str) -> rusqlite::Result<Shown> {
    let title = title.trim_end();
    let mut titles = database.prepare_cached(sql::TITLES)?;
    let mut rows = titles.query([])?;
    let mut found = Shown::None;
    while let Some(row) = rows.next()? {
        if shown(row.get_ref(1)?.as_str()?) != title {
            continue;
        }
        if matches!(found, Shown::One(_)) {
            return Ok(Shown::Several);
        }
        found = Shown::One(row.get(0)?);
    }
    Ok(found)
}

/// Prints, for the OpenCode process `pid` whose terminal shows `title`, a line and then the database's path: `session <id>`
/// for the one session the title shows, `several` when it shows more, `none` on the start screen. Prints `unknown schema`
/// alone for a database of another shape, and "can't tell" alone for anything else.
///
/// # Errors
/// Exit 2 for a pid that is not one; exit 4 when the database cannot be read.
pub fn run(pid: &str, title: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    let database = Proc::system().and_then(|proc| launch_of(&proc, pid)).as_ref().and_then(database_of);
    let Some((path, opened)) = database.and_then(|path| Some((path.clone(), store::open(&path).ok()?))) else {
        writeln!(out, "{CANT_TELL}")?;
        return Ok(());
    };
    let Opened::Known(database) = opened else {
        writeln!(out, "unknown schema")?;
        return Ok(());
    };
    let path = path.display();
    if title == START_SCREEN {
        writeln!(out, "none\n{path}")?;
        return Ok(());
    }
    let found = match title.strip_prefix(SESSION_PREFIX) {
        Some(title) => sessions_shown_by(&database, title).map_err(failed)?,
        None => Shown::None,
    };
    match found {
        Shown::One(id) => writeln!(out, "session {id}\n{path}")?,
        Shown::Several => writeln!(out, "several\n{path}")?,
        Shown::None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}
