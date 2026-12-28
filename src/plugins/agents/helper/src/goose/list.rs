//! `goose-sessions`: the sessions of a folder for a person to choose from, when nothing tells the one a terminal is in. The
//! newest come first; a sub-agent's is left out.

use super::store::{millis, open, sql};
use crate::failure::Failure;
use crate::session_list::{Folder, Listed, count, start_of};
use crate::sqlite::{Opened, failed};
use rusqlite::{Connection, params};
use serde::Deserialize;
use std::io::Write;
use std::path::Path;

/// What goose calls a session it has not named yet.
const UNNAMED: &str = "CLI Session";

/// The part of a message's content that is read.
#[derive(Deserialize)]
struct Part {
    text: Option<String>,
}

#[derive(Deserialize)]
struct About {
    #[serde(rename = "userVisible")]
    shown: bool,
}

/// What a message of the person's says; none for a tool's result and for what goose tells the model by itself.
fn said(content: &str, about: Option<&str>) -> Option<String> {
    let is_shown = about.and_then(|about| serde_json::from_str::<About>(about).ok()).is_none_or(|about| about.shown);
    let parts = serde_json::from_str::<Vec<Part>>(content).ok().filter(|_| is_shown)?;
    parts.into_iter().find_map(|part| part.text)
}

fn last_asked(database: &Connection, session: &str) -> rusqlite::Result<Option<String>> {
    let mut statement = database.prepare_cached(sql::ASKED)?;
    let mut rows = statement.query([session])?;
    while let Some(row) = rows.next()? {
        if let Some(text) = said(row.get_ref(0)?.as_str()?, row.get_ref(1)?.as_str_or_null()?) {
            return Ok(Some(start_of(&text)));
        }
    }
    Ok(None)
}

/// Prints the sessions of a folder, newest first and at most `most`, one JSON object a line: `id`, `title` (null for one goose
/// has not named), `updated` in milliseconds and `asked`, the start of what the person last wrote there (null for none).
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
        let (id, name, updated): (String, String, String) = (row.get(0).map_err(failed)?, row.get(1).map_err(failed)?, row.get(2).map_err(failed)?);
        let asked = last_asked(&database, &id).map_err(failed)?;
        let updated = millis(&updated).and_then(|time| i64::try_from(time).ok()).unwrap_or(0);
        Listed { title: Some(name).filter(|name| name != UNNAMED), updated, asked, file: None, id }.print(out)?;
    }
    Ok(())
}
