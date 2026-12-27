//! `copilot-session`: the session a Copilot CLI process is in, from one of two facts, the first that tells it. Both were
//! measured with version 1.0.129.
//!
//! 1. What Copilot told herdr-core (see `core_record`): it reports `copilot --resume=<id> [flags]` once the session has a
//!    message, on `/resume` and on a start with `--resume`, and takes it back on `/new` and `/clear`.
//! 2. The sessions it holds, for one that told nothing: `<copilot home>/session-state/<id>/inuse.<pid>.lock` is there from
//!    the moment the session exists. A process keeps the locks of sessions it left, written or not, so the session of a
//!    new screen is the one with no message and the newest lock. A process whose sessions all have messages is in one of
//!    them, which only a single one tells.
//!
//! The session's file is `<copilot home>/session-state/<id>/events.jsonl`, made with its first message: without it the
//! answer is `no transcript yet <id>`. The home is `COPILOT_HOME` of the process, else its `~/.copilot`. Copilot installed
//! by npm runs under a `node` that starts it, and that is the process a terminal shows, so the ones it started are asked
//! about too.

use crate::args::{self, is_uuid, plain_text};
use crate::bind::{Answer, Binding, CANT_TELL, NO_TRANSCRIPT_YET, Proc, launch_of, process_id};
use crate::core_record::told_by;
use crate::failure::Failure;
use std::ffi::OsString;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// How far the clock of the files and that of the processes may be apart, in milliseconds.
const CLOCKS_APART: u64 = 2_000;

/// The session a reported command resumes; none for any other command.
fn resumed(argv: &[String]) -> Option<&str> {
    let [program, session, ..] = argv else {
        return None;
    };
    let id = session.strip_prefix("--resume=")?;
    (program == "copilot" && is_uuid(id)).then_some(id)
}

/// The folder a Copilot process keeps its sessions in.
fn sessions_of(proc: &Proc, pid: u64) -> Option<PathBuf> {
    let launch = launch_of(proc, pid)?;
    let named = launch.variable("COPILOT_HOME").filter(|folder| !folder.is_empty()).map(PathBuf::from);
    let home = named.or_else(|| Some(Path::new(launch.variable("HOME")?).join(".copilot")))?;
    plain_text(home.to_str()?, "folder").ok()?;
    home.is_absolute().then(|| home.join("session-state"))
}

/// The session `id` with its file, or without one when it has no message yet; none when `follow` would refuse the file.
fn session(sessions: &Path, id: &str) -> Option<Answer> {
    let session_id = id.to_string();
    let transcript = sessions.join(id).join("events.jsonl");
    match fs::symlink_metadata(&transcript) {
        Ok(_) => {
            let root = args::root(sessions.to_str()?).ok()?;
            root.open(&args::transcript(&root, transcript.to_str()?).ok()?).ok()?;
            Some(Answer::Bound(Binding { session_id, transcript }))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(Answer::NoTranscriptYet { session_id }),
        Err(_) => None,
    }
}

/// A session a process holds.
struct Held {
    id: String,
    /// When its lock was made, in milliseconds since 1970.
    since: u64,
    is_empty: bool,
}

/// When the lock a process holds on a session was made; none without one, or with one another process of its number left.
fn locked_at(folder: &Path, pid: u64, started: u64) -> Option<u64> {
    let lock = fs::symlink_metadata(folder.join(format!("inuse.{pid}.lock"))).ok()?;
    let made = lock.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis();
    u64::try_from(made).ok().filter(|made| *made + CLOCKS_APART >= started)
}

/// The sessions one of the processes holds.
fn held_by(proc: &Proc, pids: &[u64], sessions: &Path) -> Vec<Held> {
    let started: Vec<(u64, u64)> = pids.iter().filter_map(|pid| Some((*pid, proc.started_at(*pid)?))).collect();
    let Ok(entries) = fs::read_dir(sessions) else {
        return Vec::new();
    };
    let held = entries.flatten().filter_map(|entry| {
        let id = entry.file_name().into_string().ok().filter(|name| is_uuid(name))?;
        let folder = entry.path();
        let since = started.iter().find_map(|(pid, started)| locked_at(&folder, *pid, *started))?;
        Some(Held { id, since, is_empty: !folder.join("events.jsonl").exists() })
    });
    held.collect()
}

/// The session on the screen of a process that told nothing, among those it holds.
fn shown(held: Vec<Held>) -> Option<String> {
    if let [only] = held.as_slice() {
        return Some(only.id.clone());
    }
    held.into_iter().filter(|session| session.is_empty).max_by_key(|session| session.since).map(|session| session.id)
}

/// The session the process `pid`, or one it started, is in; none when neither fact tells it.
fn copilot_session(proc: &Proc, pid: u64, home: &Path, state_home: Option<&OsString>) -> Option<Answer> {
    let sessions = sessions_of(proc, pid)?;
    let mut pids = vec![pid];
    pids.extend(proc.started_by(pid));
    let told = pids.iter().find_map(|pid| told_by(proc, *pid, home, state_home.cloned()));
    let id = match told {
        Some(told) => resumed(&told.argv)?.to_string(),
        None => shown(held_by(proc, &pids, &sessions))?,
    };
    session(&sessions, &id)
}

/// Prints the session id and file of the Copilot process `pid`, `no transcript yet <id>`, or "can't tell". The state of
/// herdr-core is found from the helper's own `HOME` and `XDG_STATE_HOME`: it runs as the agent's user, on its machine.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute());
    let state_home = std::env::var_os("XDG_STATE_HOME");
    match home.and_then(|home| copilot_session(&Proc::system()?, pid, &home, state_home.as_ref())) {
        Some(Answer::Bound(found)) => writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?,
        Some(Answer::NoTranscriptYet { session_id }) => writeln!(out, "{NO_TRANSCRIPT_YET} {session_id}")?,
        None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}
