//! `pi-session`: the session a Pi process writes to, from what Pi itself told herdr-core. From version 1.7 on Pi reports
//! the command that resumes its current session (OSC 7577) at each first message, `/new`, `/resume` and fork, and
//! herdr-core 0.1.23 keeps the latest one per process in `<state>/herdr-core/<core>/terminals.json`, at
//! `terminals.<id>.resume.words.<pid>.record`. A record counts only when it is the process's own: its `owner` names the
//! pid, on Linux the start time too (field 22 of `/proc/<pid>/stat`), and the core has not seen it go (`gone_since`).
//! herdr-core's format of the start time on other systems is not known, so there the pid and `gone_since` decide.
//!
//! `resume` also holds a token that lets a program speak for the terminal. It is never read: only the fields declared
//! below leave the JSON reader, and only the session id and its file's path are printed.
//!
//! The command is `pi [--agent-dir DIR] [--session-dir DIR] --session <id or file> [flags Pi was started with]`. An id
//! names the one `<time>_<id>.jsonl` of the session folder: the one given, else `<agent folder>/sessions/<project>`. No
//! record, one of another shape, two that differ, or no such file is "can't tell".

use crate::args::{self, is_uuid, open_without_following, plain_text, session_id_of};
use crate::bind::{Binding, CANT_TELL, Proc, process_id};
use crate::failure::Failure;
use serde::Deserialize;
use serde::de::IgnoredAny;
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::io::{Read, Write};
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

/// The parts of the command Pi reports that say which file its session is.
struct Reported<'a> {
    agent_dir: Option<&'a str>,
    session_dir: Option<&'a str>,
    session: &'a str,
}

/// The parts of a reported command; none when it is not Pi's or has anything else before its `--session`. What follows
/// is not read: Pi repeats there the flags it was started with.
fn reported(argv: &[String]) -> Option<Reported<'_>> {
    let mut rest = argv.iter().map(String::as_str);
    if rest.next() != Some("pi") {
        return None;
    }
    let (mut agent_dir, mut session_dir) = (None, None);
    loop {
        match (rest.next()?, rest.next()?) {
            ("--agent-dir", folder) => agent_dir = Some(folder),
            ("--session-dir", folder) => session_dir = Some(folder),
            ("--session", session) => return Some(Reported { agent_dir, session_dir, session }),
            _ => return None,
        }
    }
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

/// The command and folder the process `pid` reported last, over every core of the folder; none when it reported none or
/// two records differ.
fn record_of(proc: &Proc, pid: u64, cores: &Path) -> Option<(Vec<String>, String)> {
    let word = pid.to_string();
    let mut found = None;
    for entry in fs::read_dir(cores).ok()?.flatten() {
        let Some(core) = read_core(&entry.path().join("terminals.json")) else { continue };
        for terminal in core.terminals.into_values() {
            let record = terminal.resume.and_then(|mut resume| resume.words.remove(&word)).and_then(|said| said.record);
            let Some(record) = record.filter(|record| record.owner.pid == pid && record.gone_since.is_none()) else { continue };
            if !proc.runs_since(pid, record.owner.start) {
                continue;
            }
            let told = (record.argv, record.reported_cwd.unwrap_or_default());
            if found.as_ref().is_some_and(|earlier| *earlier != told) {
                return None;
            }
            found = Some(told);
        }
    }
    found
}

/// The name Pi gives a project's folder below `sessions`: its path, without the first separator, with a dash for each
/// other one and each colon.
fn project_folder(cwd: &str) -> String {
    let path = cwd.strip_prefix(['/', '\\']).unwrap_or(cwd);
    format!("--{}--", path.replace(['/', '\\', ':'], "-"))
}

/// The session a file holds by its name, when `follow` reads it below the folder above its own.
fn session_file(file: PathBuf) -> Option<Binding> {
    let text = file.to_str()?;
    let session_id = session_id_of(file.file_name()?.to_str()?.strip_suffix(".jsonl")?)?.to_string();
    let root = args::root(file.parent()?.parent()?.to_str()?).ok()?;
    args::transcript(&root, text).ok()?;
    Some(Binding { session_id, transcript: file })
}

/// The one file of `folder` whose name says it holds the session `id`; none when there is no such file or two.
fn file_of(folder: &Path, id: &str) -> Option<PathBuf> {
    let mut found = None;
    for entry in fs::read_dir(folder).ok()?.flatten() {
        let name = entry.file_name();
        let holds = name.to_str().and_then(|name| name.strip_suffix(".jsonl")).and_then(session_id_of) == Some(id);
        if holds && found.replace(entry.path()).is_some() {
            return None;
        }
    }
    found
}

/// The session the process `pid` writes to; none when any fact is missing, disagrees or is ambiguous.
fn pi_session(proc: &Proc, pid: u64, home: &Path, state_home: Option<OsString>) -> Option<Binding> {
    let (argv, cwd) = record_of(proc, pid, &cores_folder(home, state_home))?;
    let Reported { agent_dir, session_dir, session } = reported(&argv)?;
    if Path::new(session).is_absolute() {
        return session_file(PathBuf::from(session));
    }
    if !is_uuid(session) {
        return None;
    }
    let folder = match session_dir {
        Some(folder) => PathBuf::from(folder),
        None => {
            let agent = agent_dir.map_or_else(|| home.join(".pi").join("agent"), PathBuf::from);
            agent.join("sessions").join(project_folder(&cwd))
        }
    };
    plain_text(folder.to_str()?, "folder").ok()?;
    if !folder.is_absolute() {
        return None;
    }
    session_file(file_of(&folder, session)?)
}

/// Prints the session id and file of the Pi process `pid`, or "can't tell". The home folder and `XDG_STATE_HOME` are the
/// helper's own: it runs as the agent's user, on the agent's machine.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute());
    let found = home.and_then(|home| pi_session(&Proc::system()?, pid, &home, std::env::var_os("XDG_STATE_HOME")));
    match found {
        Some(found) => writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?,
        None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}
