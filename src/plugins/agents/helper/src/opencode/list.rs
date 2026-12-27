//! `opencode-sessions`: the sessions of a folder for a person to choose from, when the terminal's title does not tell the one
//! on screen. The newest come first; a sub-agent's is left out, since a person opens the session that started it.

use super::store::{Opened, failed, open, sql};
use crate::args::{number, plain_text};
use crate::failure::Failure;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::Path;

const MOST_SESSIONS: u32 = 100;
/// How much of what a person last asked is given, in characters: enough for a line of a list.
const ASKED_CHARACTERS: usize = 200;

/// One session as it is printed, a line of JSON.
#[derive(Serialize)]
struct Listed {
    id: String,
    title: Option<String>,
    updated: i64,
    asked: Option<String>,
}

/// The part of a person's message that is read; its files, which can be large, are skipped.
#[derive(Deserialize)]
struct Asked {
    text: Option<String>,
}

fn last_asked(database: &Connection, session: &str) -> rusqlite::Result<Option<String>> {
    let mut statement = database.prepare_cached(sql::LAST_ASKED)?;
    let asked = statement
        .query_row([session], |row| Ok(row.get_ref(0)?.as_str().ok().and_then(|data| serde_json::from_str::<Asked>(data).ok())))
        .optional()?;
    Ok(asked.flatten().and_then(|asked| asked.text).map(|text| text.chars().take(ASKED_CHARACTERS).collect()))
}

/// The folder where it really is, for a terminal that reached it through a link; the folder as given when that is not known.
fn real(folder: &str) -> String {
    fs::canonicalize(folder).ok().and_then(|path| path.into_os_string().into_string().ok()).unwrap_or_else(|| folder.to_string())
}

/// Prints the sessions OpenCode started in a folder, newest first and at most `most`, one JSON object a line: `id`, `title`
/// (null for one it has not named), `updated` in milliseconds and `asked`, the start of what the person last wrote there
/// (null for none).
///
/// # Errors
/// Exit 2 for a refused argument; exit 3 when no database of a known shape is there; exit 4 when it cannot be read.
pub fn run(database: &Path, folder: &str, most: &str, out: &mut impl Write) -> Result<(), Failure> {
    plain_text(folder, "folder")?;
    if !Path::new(folder).is_absolute() {
        return Err(Failure::refused(format!("folder is not absolute: {folder}")));
    }
    let most = u32::try_from(number(most, "count")?)
        .ok()
        .filter(|most| (1..=MOST_SESSIONS).contains(most))
        .ok_or_else(|| Failure::refused(format!("count is not from 1 to {MOST_SESSIONS}: {most}")))?;
    let Opened::Known(database) = open(database)? else {
        return Err(Failure::missing("the database has a schema this helper does not know"));
    };
    let mut statement = database.prepare_cached(sql::SESSIONS_OF).map_err(failed)?;
    let mut rows = statement.query(params![folder, real(folder), most]).map_err(failed)?;
    while let Some(row) = rows.next().map_err(failed)? {
        let id: String = row.get(0).map_err(failed)?;
        let asked = last_asked(&database, &id).map_err(failed)?;
        let listed = Listed { title: row.get(1).map_err(failed)?, updated: row.get(2).map_err(failed)?, asked, id };
        let line = serde_json::to_string(&listed).map_err(|error| Failure::Io(error.to_string()))?;
        writeln!(out, "{line}")?;
    }
    Ok(())
}
