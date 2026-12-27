//! What a program told herdr-core of the session it is in: the command that resumes it, sent through the terminal
//! (OSC 7577). herdr-core 0.1.23 keeps the latest one per process in `<state>/herdr-core/<core>/terminals.json`, at
//! `terminals.<id>.resume.words.<pid>.record`. A record counts only when it is the process's own: its `owner` names the
//! pid, on Linux the start time too (field 22 of `/proc/<pid>/stat`), and the core has not seen it go (`gone_since`).
//! herdr-core's format of the start time on other systems is not known, so there the pid and `gone_since` decide.
//!
//! `resume` also holds a token that lets a program speak for the terminal. It is never read: only the fields declared
//! below leave the JSON reader.

use crate::args::open_without_following;
use crate::bind::Proc;
use serde::Deserialize;
use serde::de::IgnoredAny;
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

/// The largest state file read; one of 54 terminals is 212 KB.
const LARGEST_STATE: u64 = 32 << 20;

#[derive(Deserialize)]
struct Core {
    terminals: HashMap<String, Terminal>,
}

#[derive(Deserialize)]
struct Terminal {
    #[serde(default)]
    resume: Option<Resume>,
}

#[derive(Deserialize)]
struct Resume {
    #[serde(default)]
    words: HashMap<String, Word>,
}

/// What one process of the terminal reported last; no record once it took its command back.
#[derive(Deserialize)]
struct Word {
    #[serde(default)]
    record: Option<Record>,
}

#[derive(Deserialize)]
struct Record {
    owner: Owner,
    argv: Vec<String>,
    #[serde(default)]
    reported_cwd: Option<String>,
    #[serde(default)]
    gone_since: Option<IgnoredAny>,
}

#[derive(Deserialize)]
struct Owner {
    pid: u64,
    start: u64,
}

/// The command that resumes a session, and the folder it is to be run in; empty when the program told none.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Told {
    pub argv: Vec<String>,
    pub cwd: String,
}

/// The folder herdr-core keeps the state of its cores in, below `XDG_STATE_HOME` when that is absolute.
fn cores_folder(home: &Path, state_home: Option<OsString>) -> PathBuf {
    let named = state_home.map(PathBuf::from).filter(|folder| folder.is_absolute());
    named.unwrap_or_else(|| home.join(".local").join("state")).join("herdr-core")
}

/// A core's state; none for a file that cannot be read, is too large or is not of the shape known.
fn read_core(file: &Path) -> Option<Core> {
    let file = open_without_following(file).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > LARGEST_STATE {
        return None;
    }
    let mut text = String::new();
    file.take(LARGEST_STATE).read_to_string(&mut text).ok()?;
    serde_json::from_str(&text).ok()
}

/// What the process `pid` told last, over every core that keeps its state below `state_home` or `home`; none when it told
/// nothing, took it back, or two records differ.
pub(crate) fn told_by(proc: &Proc, pid: u64, home: &Path, state_home: Option<OsString>) -> Option<Told> {
    let word = pid.to_string();
    let mut found = None;
    for entry in fs::read_dir(cores_folder(home, state_home)).ok()?.flatten() {
        let Some(core) = read_core(&entry.path().join("terminals.json")) else { continue };
        for terminal in core.terminals.into_values() {
            let record = terminal.resume.and_then(|mut resume| resume.words.remove(&word)).and_then(|said| said.record);
            let Some(record) = record.filter(|record| record.owner.pid == pid && record.gone_since.is_none()) else { continue };
            if !proc.runs_since(pid, record.owner.start) {
                continue;
            }
            let told = Told { argv: record.argv, cwd: record.reported_cwd.unwrap_or_default() };
            if found.as_ref().is_some_and(|earlier| *earlier != told) {
                return None;
            }
            found = Some(told);
        }
    }
    found
}
