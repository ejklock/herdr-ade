//! `command-code-session`: the session a Command Code process is in, from the record each one keeps of itself so that the
//! sessions of a machine can message each other; it tells herdr-core none. Shapes and times are those of 1.100.3.
//!
//! The record is `~/.commandcode/session-messages/<endpoint>.json`, written half a second after the start, anew every five
//! seconds and as soon as the session changes (`/clear`, `/new`, `/resume`, `/fork`), and removed at the end. One a process
//! that was killed left stays, and names a process number another may have by now: it is older than that one's start.
//!
//! The session's file is `~/.commandcode/projects/<folder>/<id>.jsonl`, made with the first answer: without it the answer is
//! `no transcript yet <id>`. The home is the process's own.

use crate::args::{is_uuid, open_without_following};
use crate::bind::{Answer, Proc, kept_in, launch_of, process_id, tell};
use crate::failure::Failure;
use serde::Deserialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// The largest record Command Code reads itself.
const LARGEST_RECORD: u64 = 8192;
/// How far the clock of a record and the start of a process, which the system tells in its own way, may lie apart.
const CLOCKS_APART: u64 = 1000;

/// What a process says of itself.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    endpoint_id: String,
    pid: u64,
    /// When the process started, in milliseconds since 1970.
    started_at: u64,
    session_id: String,
    closing: bool,
}

/// The record in a file, when it is named after the record's own id.
fn record_in(file: &Path) -> Option<Record> {
    let mut text = String::new();
    open_without_following(file).ok()?.take(LARGEST_RECORD + 1).read_to_string(&mut text).ok()?;
    let record: Record = serde_json::from_str(&text).ok().filter(|_| text.len() as u64 <= LARGEST_RECORD)?;
    (file.file_name()?.to_str()?.strip_suffix(".json")? == record.endpoint_id && is_uuid(&record.session_id)).then_some(record)
}

/// The session the record of the process `pid` names; none when it has none, or only one of another that had its number.
fn session_of(proc: &Proc, pid: u64, records: &[Record]) -> Option<String> {
    let mut own = records.iter().filter(|record| record.pid == pid).peekable();
    own.peek()?;
    let start = proc.started_at(pid)?;
    let own = own.filter(|record| record.started_at + CLOCKS_APART >= start && !record.closing);
    own.max_by_key(|record| record.started_at).map(|record| record.session_id.clone())
}

/// The session the process `pid`, or one it started, is in.
fn command_code_session(proc: &Proc, pid: u64) -> Option<Answer> {
    let kept = PathBuf::from(launch_of(proc, pid)?.variable("HOME")?).join(".commandcode");
    let files = fs::read_dir(kept.join("session-messages")).ok()?.flatten();
    let records: Vec<Record> = files.filter_map(|file| record_in(&file.path())).collect();
    let found = session_of(proc, pid, &records);
    let session = found.or_else(|| proc.started_by(pid).into_iter().find_map(|child| session_of(proc, child, &records)))?;
    kept_in(&kept.join("projects"), session)
}

/// Prints the session id and file of the Command Code process `pid`, `no transcript yet <id>`, or "can't tell".
///
/// # Errors
/// Exit 2 for a refused argument.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    tell(Proc::system().and_then(|proc| command_code_session(&proc, pid)), out)
}
