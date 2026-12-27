//! What a list of sessions is printed as, for a person to choose from when the agent in a terminal does not tell which one is
//! on screen: one JSON object a line, the newest first.

use crate::args::{number, open_without_following, plain_text};
use crate::failure::Failure;
use serde::Serialize;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

const MOST_SESSIONS: u64 = 100;
/// How much of what a person last asked is given, in characters: enough for a line of a list.
const ASKED_CHARACTERS: usize = 200;
/// How much of a file's end is searched for what was written last: a little first, as most have it there.
const ENDS: [u64; 2] = [64 << 10, 4 << 20];

/// One session as it is printed.
#[derive(Serialize)]
pub(crate) struct Listed {
    pub id: String,
    /// Null for one the agent has not named.
    pub title: Option<String>,
    /// When it last changed, in milliseconds.
    pub updated: i64,
    /// The start of what the person last wrote there; null for none.
    pub asked: Option<String>,
    /// The file it is kept in, for an agent that keeps one for each.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
}

impl Listed {
    /// Prints the session as one line.
    pub fn print(&self, out: &mut impl Write) -> Result<(), Failure> {
        let line = serde_json::to_string(self).map_err(|error| Failure::Io(error.to_string()))?;
        Ok(writeln!(out, "{line}")?)
    }
}

/// The start of what a person asked, as a list shows it.
pub(crate) fn start_of(asked: &str) -> String {
    asked.chars().take(ASKED_CHARACTERS).collect()
}

/// What `find` finds in the end of a file, whose first line may be cut.
pub(crate) fn in_its_end<Found>(file: &Path, find: impl Fn(&str) -> Option<Found>) -> Option<Found> {
    let mut file = open_without_following(file).ok()?;
    let length = file.metadata().ok()?.len();
    ENDS.iter().find_map(|end| {
        file.seek(SeekFrom::Start(length.saturating_sub(*end))).ok()?;
        let mut bytes = Vec::new();
        (&mut file).take(*end).read_to_end(&mut bytes).ok()?;
        find(&String::from_utf8_lossy(&bytes))
    })
}

/// What `said` finds in the last line, from the end of a session's file, that it finds anything in.
pub(crate) fn last_said(file: &Path, said: impl Fn(&str) -> Option<String>) -> Option<String> {
    in_its_end(file, |end| end.lines().rev().find_map(&said))
}

/// The folder whose sessions are asked for, as given and where it really is: a terminal may have reached it through a link.
pub(crate) struct Folder {
    pub given: String,
    pub real: String,
}

impl Folder {
    /// # Errors
    /// Exit 2 for a path that is not absolute or holds a control character.
    pub fn parse(text: &str) -> Result<Self, Failure> {
        plain_text(text, "folder")?;
        if !Path::new(text).is_absolute() {
            return Err(Failure::refused(format!("folder is not absolute: {text}")));
        }
        let real = fs::canonicalize(text).ok().and_then(|path| path.into_os_string().into_string().ok());
        Ok(Self { given: text.to_string(), real: real.unwrap_or_else(|| text.to_string()) })
    }

    pub fn is(&self, folder: &str) -> bool {
        folder == self.given || folder == self.real
    }
}

/// How many sessions are asked for.
///
/// # Errors
/// Exit 2 for a text that is not a number from 1 to 100.
pub(crate) fn count(text: &str) -> Result<u32, Failure> {
    let asked = number(text, "count")?;
    let most = u32::try_from(asked).ok().filter(|_| (1..=MOST_SESSIONS).contains(&asked));
    most.ok_or_else(|| Failure::refused(format!("count is not from 1 to {MOST_SESSIONS}: {text}")))
}
