//! `codex-sessions`: the sessions of a folder for a person to choose from, when a Codex process has two open or keeps them
//! in a shared one. The newest change comes first; a sub-agent's session is left out, since a person opens the one that
//! started it.
//!
//! A session's folder stands in the first line of its file, so files are read from the one changed last on, until enough are
//! of the folder. The names people gave them are in `<codex home>/session_index.jsonl`, one line for each naming, the last
//! of a session being its name (`rollout/src/session_index.rs` of 0.180.0).

use crate::args::{Root, is_day, open_without_following, rollout_id_of};
use crate::codex_session::{Meta, first_line, session_file};
use crate::failure::Failure;
use crate::session_list::{Folder, Listed, count, start_of};
use serde::Deserialize;
use serde_json::Value;
use std::cmp::Reverse;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// The most files whose first line is read, so a folder with few sessions does not read those of every other.
const MOST_READ: usize = 1000;
/// How much of a file's end is searched for the person's last message: a little first, as most have it there.
const ENDS: [u64; 2] = [64 << 10, 4 << 20];
const LARGEST_INDEX: u64 = 8 << 20;

struct Session {
    file: PathBuf,
    changed: SystemTime,
}

fn entries(folder: &Path) -> impl Iterator<Item = fs::DirEntry> + use<> {
    fs::read_dir(folder).into_iter().flatten().flatten()
}

fn name_of(path: &Path) -> &str {
    path.file_name().and_then(|name| name.to_str()).unwrap_or_default()
}

/// Every session's file below `sessions`, the one changed last first.
fn by_change(sessions: &Path) -> Vec<Session> {
    let days = entries(sessions).flat_map(|year| entries(&year.path())).flat_map(|month| entries(&month.path()));
    let days = days.map(|day| day.path()).filter(|day| {
        let mut above = day.ancestors().map(name_of);
        let (day, month, year) = (above.next(), above.next(), above.next());
        is_day(year.unwrap_or_default(), month.unwrap_or_default(), day.unwrap_or_default())
    });
    let files = days.flat_map(|day| entries(&day)).filter(|file| file.file_name().to_str().is_some_and(|name| rollout_id_of(name).is_some()));
    let mut found: Vec<Session> =
        files.filter_map(|file| Some(Session { changed: file.metadata().ok().filter(fs::Metadata::is_file)?.modified().ok()?, file: file.path() })).collect();
    found.sort_unstable_by_key(|session| Reverse(session.changed));
    found
}

#[derive(Deserialize)]
struct Line {
    payload: Said,
}

/// A person's message as either kind of session keeps it: an item with its parts, or a text.
#[derive(Deserialize)]
struct Said {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    item: Option<Item>,
}

#[derive(Deserialize)]
struct Item {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    content: Vec<Value>,
}

/// What a person wrote in a line; none for a line of anything else.
fn asked_in(line: &str) -> Option<String> {
    // Most lines are others, and some are large: only one that may be a message is parsed.
    if !line.contains("\"UserMessage\"") && !line.contains("\"user_message\"") {
        return None;
    }
    let said = serde_json::from_str::<Line>(line).ok()?.payload;
    match said.item {
        Some(item) if item.kind == "UserMessage" => {
            let mut texts = item.content.iter().filter_map(|part| part.get("text")?.as_str());
            texts.next().map(start_of)
        }
        None if said.kind == "user_message" => said.message.as_deref().map(start_of),
        _ => None,
    }
}

/// What the person last wrote in a session, looked for in the end of its file.
fn last_asked(file: &Path) -> Option<String> {
    let mut file = open_without_following(file).ok()?;
    let length = file.metadata().ok()?.len();
    ENDS.iter().find_map(|end| {
        file.seek(SeekFrom::Start(length.saturating_sub(*end))).ok()?;
        let mut bytes = Vec::new();
        (&mut file).take(*end).read_to_end(&mut bytes).ok()?;
        String::from_utf8_lossy(&bytes).lines().rev().find_map(asked_in)
    })
}

#[derive(Deserialize)]
struct Named {
    id: String,
    thread_name: String,
}

/// The names of the sessions, by id; none where Codex keeps no index, or one too large to read.
fn names(index: &Path) -> HashMap<String, String> {
    let read = || {
        let file = open_without_following(index).ok()?;
        let metadata = file.metadata().ok().filter(|metadata| metadata.is_file() && metadata.len() <= LARGEST_INDEX)?;
        let mut text = String::new();
        file.take(metadata.len()).read_to_string(&mut text).ok()?;
        Some(text)
    };
    let text = read().unwrap_or_default();
    text.lines().filter_map(|line| serde_json::from_str::<Named>(line).ok()).map(|named| (named.id, named.thread_name)).collect()
}

/// The sessions of a folder below `sessions`, at most `most`; one that goes on in another file is told by the newest.
fn of_folder(sessions: &Path, folder: &Folder, most: usize) -> Vec<Session> {
    let mut found: Vec<Session> = Vec::new();
    for session in by_change(sessions).into_iter().take(MOST_READ) {
        let known = found.iter().any(|other| rollout_id_of(name_of(&other.file)) == rollout_id_of(name_of(&session.file)));
        let is_here = |Meta { cwd, source }: Meta| !source.is_object() && cwd.is_some_and(|cwd| folder.is(&cwd));
        if !known && first_line(&session.file).is_some_and(is_here) {
            found.push(session);
        }
        if found.len() == most {
            break;
        }
    }
    found
}

/// Prints the sessions Codex keeps below `sessions` of a folder, the one changed last first and at most `most`, one JSON
/// object a line: `id`, `title` (null for one without a name), `updated` in milliseconds, `asked`, the start of what the
/// person last wrote there (null for none), and `file`.
///
/// # Errors
/// Exit 2 for a refused argument; exit 3 when the folder of the sessions is not there.
pub fn run(sessions: &Root, folder: &str, most: &str, out: &mut impl Write) -> Result<(), Failure> {
    let folder = Folder::parse(folder)?;
    let most = count(most)?;
    let sessions = sessions.real();
    let found = of_folder(sessions, &folder, most as usize);
    if found.is_empty() {
        return Ok(());
    }
    let mut names = names(&sessions.with_file_name("session_index.jsonl"));
    for Session { file, changed } in found {
        let Some(session) = session_file(&file) else { continue };
        let id = session.session_id;
        let updated = changed.duration_since(UNIX_EPOCH).ok().and_then(|time| i64::try_from(time.as_millis()).ok()).unwrap_or_default();
        Listed { title: names.remove(&id), updated, asked: last_asked(&file), file: file.to_str().map(str::to_string), id }.print(out)?;
    }
    Ok(())
}
