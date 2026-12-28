//! `opencode-sessions`: the sessions of a folder for a person to choose from, when the terminal's title does not tell the one
//! on screen. The newest come first; a sub-agent's is left out, since a person opens the session that started it.

use super::store::{open, sql};
use crate::failure::Failure;
use crate::session_list::{Folder, Listed, count, start_of};
use crate::sqlite::{Opened, failed};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use std::io::Write;
use std::path::Path;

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
    Ok(asked.flatten().and_then(|asked| asked.text).map(|text| start_of(&text)))
}

/// Prints the sessions OpenCode started in a folder, newest first and at most `most`, one JSON object a line: `id`, `title`
/// (null for one it has not named), `updated` in milliseconds and `asked`, the start of what the person last wrote there
/// (null for none).
///
/// # Errors
/// Exit 2 for a refused argument; exit 3 when no database of a known shape is there; exit 4 when it cannot be read.
pub fn run(database: &Path, folder: &str, most: &str, out: &mut impl Write) -> Result<(), Failure> {
    let folder = Folder::parse(folder)?;
    let most = count(most)?;
    let Opened::Known(database) = open(database)? else {
        return Err(Failure::missing("the database has a schema this helper does not know"));
    };
    let mut statement = database.prepare_cached(sql::SESSIONS_OF).map_err(failed)?;
    let mut rows = statement.query(params![folder.given, folder.real, most]).map_err(failed)?;
    while let Some(row) = rows.next().map_err(failed)? {
        let id: String = row.get(0).map_err(failed)?;
        let asked = last_asked(&database, &id).map_err(failed)?;
        Listed { title: row.get(1).map_err(failed)?, updated: row.get(2).map_err(failed)?, asked, file: None, id }.print(out)?;
    }
    Ok(())
}
