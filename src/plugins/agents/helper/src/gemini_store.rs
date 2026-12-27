//! What Gemini CLI keeps of the conversations of a folder, as 0.74.1 writes it.
//!
//! `<home>/.gemini/projects.json` gives each folder a name, and `<home>/.gemini/tmp/<name>` holds its files, with the
//! folder's path again in `.project_root` (`config/projectRegistry.ts`). There, `chats/session-<minute>-<start of the
//! id>.jsonl` is a conversation (`services/chatRecordingService.ts`), whose first line says its id and when it was opened;
//! a sub-agent's is in a folder below. `logs.json` holds what people typed (`core/logger.ts`), commands too, each with
//! the id of the conversation its process opened first, which stays the same after `/clear`.
//!
//! A Gemini that starts removes the conversations of the folder nobody wrote in yet, those of the other terminals too
//! (`cli/src/utils/sessionCleanup.ts`). The first message written there makes the file again, without its first line: its id
//! is then only known by its start, or by the log, and when it was opened only to the minute of its name.

use crate::args::{gemini_name, is_folder_name, open_without_following};
use crate::dates::millis_of;
use crate::session_list::{last_said, start_of};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const LARGEST_REGISTRY: u64 = 8 << 20;
const LARGEST_LOG: u64 = 256 << 20;
const LARGEST_FIRST_LINE: u64 = 64 << 10;
const MINUTE: u64 = 60_000;
/// How the messages Gemini writes in the person's name begin (`cli/src/utils/sessionUtils.ts`).
const NOT_BY_A_PERSON: [&str; 3] = ["<session_context>", "<hook_context>", "<state_snapshot>"];

/// A conversation of a folder.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Conversation {
    /// Its id, or the start of it for one whose file and log do not tell the rest.
    pub id: String,
    /// The earliest it was opened, in milliseconds since 1970.
    pub opened: u64,
    /// The latest it was: the same time, where the file tells it.
    pub opened_by: u64,
    pub changed: u64,
    pub file: PathBuf,
}

/// Something a person typed in a Gemini process.
pub(crate) struct Typed {
    /// The conversation its process opened first.
    pub first: String,
    pub text: String,
    pub at: u64,
}

#[derive(Deserialize)]
struct Registry {
    projects: HashMap<String, String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FirstLine {
    session_id: String,
    start_time: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Logged {
    session_id: String,
    message: String,
    timestamp: String,
}

/// What a change to a conversation's own facts says, as far as the evidence needs it.
#[derive(Deserialize)]
struct Change {
    #[serde(rename = "$set")]
    set: Changed,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Changed {
    #[serde(default)]
    session_id: Option<String>,
    #[serde(default)]
    last_updated: Option<String>,
}

/// The milliseconds since 1970 of a file's time.
pub(crate) fn since_1970(time: SystemTime) -> Option<u64> {
    u64::try_from(time.duration_since(UNIX_EPOCH).ok()?.as_millis()).ok()
}

/// A file's JSON; none for one that is not there, is too large or is being written.
fn read_json<T: DeserializeOwned>(path: &Path, largest: u64) -> std::io::Result<T> {
    let file = open_without_following(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > largest {
        return Err(ErrorKind::InvalidData.into());
    }
    Ok(serde_json::from_reader(BufReader::new(file.take(largest)))?)
}

/// The files of one folder's conversations, `<home>/.gemini/tmp/<name>`.
pub(crate) struct Project(PathBuf);

impl Project {
    /// The files of `folder` below `kept`, which is `<home>/.gemini/tmp`; none when Gemini never ran there.
    pub fn of(kept: &Path, folder: &str) -> Option<Self> {
        let registry: Registry = read_json(&kept.with_file_name("projects.json"), LARGEST_REGISTRY).ok()?;
        let name = registry.projects.get(folder).filter(|name| is_folder_name(name))?;
        let files = kept.join(name);
        let marked = fs::read_to_string(files.join(".project_root")).ok()?;
        (marked.trim() == folder).then_some(Self(files))
    }

    /// The conversations that changed at `since` or later; `typed` completes the ids their files do not tell.
    pub fn conversations(&self, since: u64, typed: &[Typed]) -> Vec<Conversation> {
        let entries = fs::read_dir(self.0.join("chats")).into_iter().flatten().flatten();
        let read = entries.filter_map(|entry| {
            let changed = since_1970(entry.metadata().ok().filter(fs::Metadata::is_file)?.modified().ok()?)?;
            if changed < since { None } else { conversation(entry.path(), changed, typed) }
        });
        read.collect()
    }

    /// What was typed at `since` or later, in its order; none when the log cannot be read, as while Gemini writes it.
    pub fn typed(&self, since: u64) -> Option<Vec<Typed>> {
        let logged: Vec<Logged> = match read_json(&self.0.join("logs.json"), LARGEST_LOG) {
            Ok(logged) => logged,
            Err(error) if error.kind() == ErrorKind::NotFound => Vec::new(),
            Err(_) => return None,
        };
        let typed = logged.into_iter().filter_map(|Logged { session_id, message, timestamp }| {
            let at = millis_of(&timestamp).filter(|at| *at >= since)?;
            Some(Typed { first: session_id, text: message, at })
        });
        Some(typed.collect())
    }
}

/// The conversation a file holds, by its first line, or by its name when it was made again without one; none for another
/// file, and for one whose first line is not written yet.
fn conversation(file: PathBuf, changed: u64, typed: &[Typed]) -> Option<Conversation> {
    let (minute, start) = gemini_name(file.file_name()?.to_str()?)?;
    let mut line = String::new();
    BufReader::new(open_without_following(&file).ok()?.take(LARGEST_FIRST_LINE)).read_line(&mut line).ok()?;
    if let Ok(FirstLine { session_id, start_time }) = serde_json::from_str(&line) {
        let opened = millis_of(&start_time)?;
        return Some(Conversation { id: session_id, opened, opened_by: opened, changed, file });
    }
    if !line.ends_with('\n') {
        return None;
    }
    let (day, clock) = minute.split_once('T')?;
    let opened = millis_of(&format!("{day}T{}:00.000Z", clock.replace('-', ":")))?;
    let id = typed.iter().map(|typed| &typed.first).find(|first| first.starts_with(start)).map_or(start, String::as_str).to_string();
    Some(Conversation { id, opened, opened_by: opened + MINUTE, changed, file })
}

#[derive(Deserialize)]
struct Message {
    #[serde(rename = "type")]
    kind: String,
    content: Value,
}

/// What a person wrote in a line; none for a line of anything else.
fn asked_in(line: &str) -> Option<String> {
    if !line.contains("\"type\":\"user\"") {
        return None;
    }
    let Message { kind, content } = serde_json::from_str(line).ok()?;
    let text = match &content {
        Value::String(text) => Some(text.as_str()),
        Value::Array(parts) => parts.iter().find_map(|part| part.get("text")?.as_str()),
        _ => None,
    };
    let by_a_person = |text: &&str| kind == "user" && !NOT_BY_A_PERSON.iter().any(|start| text.trim_start().starts_with(start));
    text.filter(by_a_person).map(start_of)
}

/// The start of what a person last wrote in a conversation; none for one nobody wrote in.
pub(crate) fn last_asked(file: &Path) -> Option<String> {
    last_said(file, asked_in)
}

/// Whether a process that resumes a conversation opened this file from `since` to `until`. It then writes the id again,
/// without a time: the one written next, or the end of the file, is not before `since`, and the one before not after
/// `until`.
pub(crate) fn was_resumed(file: &Path, since: u64, until: u64) -> bool {
    let Ok(file) = open_without_following(file) else {
        return false;
    };
    let mut resumed_after = None;
    let mut last = 0;
    for line in BufReader::new(file).lines().map_while(Result::ok).filter(|line| line.starts_with("{\"$set\":{")) {
        let Ok(Change { set }) = serde_json::from_str(&line) else { continue };
        if set.session_id.is_some() {
            resumed_after = Some(last);
        }
        let Some(at) = set.last_updated.as_deref().and_then(millis_of) else { continue };
        if at >= since && resumed_after.is_some_and(|before| before <= until) {
            return true;
        }
        (last, resumed_after) = (at, None);
    }
    resumed_after.is_some_and(|before| before <= until)
}
