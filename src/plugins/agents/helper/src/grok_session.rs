//! `grok-session`: the session a Grok process is in, from what Grok 1.0.116 writes for itself; it tells herdr-core none.
//!
//! 1. `<grok home>/active_sessions.json` lists every session each process has open, from the moment it is one. A process
//!    with one is in that one.
//! 2. `/new` and `/resume` leave the session before open, so with several the log `<grok home>/logs/unified.jsonl`, which all
//!    processes write to, tells the last one the process made, opened, or was given a message in. The title does not: it
//!    stays that of the session left until the next turn.
//!
//! Going from one open session to another by `Ctrl+[`, `Ctrl+]` or the dashboard is written nowhere, so the answer is the one
//! before it until the next message.
//!
//! The session's file is `<grok home>/sessions/<its folder's path, encoded>/<id>/updates.jsonl`, made with its first message:
//! without it the answer is `no transcript yet <id>`. `signals.json` beside it holds the size of the model's context, which no
//! line of the file tells. The home is `GROK_HOME` of the process, else its `~/.grok`.

use crate::args::{self, is_uuid, open_without_following, plain_text};
use crate::bind::{Answer, Binding, CANT_TELL, NO_TRANSCRIPT_YET, Proc, launch_of, process_id};
use crate::failure::Failure;
use crate::session_list::in_its_end;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// The most of a file Grok keeps as one JSON value that is read; one of two sessions takes 500 bytes.
const LARGEST_STATE: u64 = 1 << 20;

/// A session a process has open.
#[derive(Deserialize)]
struct Open {
    session_id: String,
    pid: u64,
    /// When the process started, on Linux in clock ticks since the machine did.
    pid_start: u64,
}

/// A line of the log.
#[derive(Deserialize)]
struct Line {
    src: String,
    pid: u64,
    #[serde(default)]
    sid: Option<String>,
    msg: String,
    #[serde(default)]
    ctx: Option<Context>,
}

#[derive(Deserialize)]
struct Context {
    #[serde(default)]
    outcome: Option<String>,
}

#[derive(Deserialize)]
struct Signals {
    #[serde(rename = "contextWindowTokens")]
    window: u64,
}

fn json<Value: DeserializeOwned>(file: &Path) -> Option<Value> {
    let mut text = String::new();
    open_without_following(file).ok()?.take(LARGEST_STATE).read_to_string(&mut text).ok()?;
    serde_json::from_str(&text).ok()
}

/// The folder a Grok process keeps its files in.
fn home_of(proc: &Proc, pid: u64) -> Option<PathBuf> {
    let launch = launch_of(proc, pid)?;
    let named = launch.variable("GROK_HOME").filter(|folder| !folder.is_empty()).map(PathBuf::from);
    let home = named.or_else(|| Some(Path::new(launch.variable("HOME")?).join(".grok")))?;
    plain_text(home.to_str()?, "folder").ok()?;
    home.is_absolute().then_some(home)
}

/// The sessions a process has open, and the process: `pid`, or the one it started.
fn open_in(proc: &Proc, pid: u64, home: &Path) -> Option<(u64, Vec<String>)> {
    let open: Vec<Open> = json(&home.join("active_sessions.json"))?;
    let of = |pid: u64| {
        let own = open.iter().filter(|session| session.pid == pid && is_uuid(&session.session_id) && proc.runs_since(pid, session.pid_start));
        let own: Vec<String> = own.map(|session| session.session_id.clone()).collect();
        (!own.is_empty()).then_some((pid, own))
    };
    of(pid).or_else(|| proc.started_by(pid).into_iter().find_map(of))
}

/// Whether a line says the session it names came on the screen: it was made, opened or gone back to.
fn comes_on(line: &Line) -> bool {
    match line.msg.as_str() {
        "session.create.done" | "session.load.done" => true,
        "session.resume.ended" => {
            let outcome = line.ctx.as_ref().and_then(|ctx| ctx.outcome.as_deref());
            matches!(outcome, Some("succeeded" | "focused_existing"))
        }
        _ => false,
    }
}

/// The last of the `open` sessions the log says the process had on its screen.
fn last_on_screen(log: &str, pid: u64, open: &[String]) -> Option<String> {
    let of_process = format!("\"pid\":{pid},");
    let lines = log.lines().rev().filter(|line| line.contains(&of_process));
    let mut own = lines.filter_map(|line| serde_json::from_str::<Line>(line).ok()).filter(|line| line.src == "grok-pager" && line.pid == pid).peekable();
    while let Some(line) = own.next() {
        // A message typed is taken from the queue as soon as it is put there. One taken later waited for a turn to end, and the
        // person may have gone to another session meanwhile.
        let was_typed = line.msg == "prompt.drain" && own.peek().is_some_and(|before| before.msg == "prompt.enqueue");
        if let Some(id) = line.sid.as_ref().filter(|id| open.contains(id))
            && (was_typed || comes_on(&line))
        {
            return Some(id.clone());
        }
    }
    None
}

/// The session `id` with its file, or without one when it has no message yet; none when `follow` would refuse the file.
fn session(sessions: &Path, id: &str) -> Option<Answer> {
    let session_id = id.to_string();
    let mut files = fs::read_dir(sessions).into_iter().flatten().flatten().map(|folder| folder.path().join(id).join("updates.jsonl"));
    let Some(transcript) = files.find(|file| fs::symlink_metadata(file).is_ok()) else {
        return Some(Answer::NoTranscriptYet { session_id });
    };
    let root = args::root(sessions.to_str()?).ok()?;
    root.open(&args::transcript(&root, transcript.to_str()?).ok()?).ok()?;
    Some(Answer::Bound(Binding { session_id, transcript, opened_at: None }))
}

/// The session the process `pid`, or one it started, is in; none when nothing tells it.
fn grok_session(proc: &Proc, pid: u64) -> Option<Answer> {
    let home = home_of(proc, pid)?;
    let (pid, open) = open_in(proc, pid, &home)?;
    let id = match open.as_slice() {
        [only] => only.clone(),
        several => in_its_end(&home.join("logs").join("unified.jsonl"), |log| last_on_screen(log, pid, several))?,
    };
    session(&home.join("sessions"), &id)
}

/// The size of the context of the model a session is on, in tokens; none before the end of its first turn.
fn window_of(transcript: &Path) -> Option<u64> {
    let signals: Signals = json(&transcript.with_file_name("signals.json"))?;
    Some(signals.window).filter(|window| *window > 0)
}

/// Prints the session id and file of the Grok process `pid`, and below them `window <tokens>` once Grok told the size of the
/// context; `no transcript yet <id>`, or "can't tell".
///
/// # Errors
/// Exit 2 for a refused argument.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    match Proc::system().and_then(|proc| grok_session(&proc, pid)) {
        Some(Answer::Bound(found)) => {
            writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?;
            if let Some(window) = window_of(&found.transcript) {
                writeln!(out, "window {window}")?;
            }
        }
        Some(Answer::NoTranscriptYet { session_id }) => writeln!(out, "{NO_TRANSCRIPT_YET} {session_id}")?,
        None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}
