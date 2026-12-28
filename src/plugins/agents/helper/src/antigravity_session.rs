//! `antigravity-session`: the conversation an Antigravity CLI process is in, from the files it has open. Measured with
//! version 1.6.4, which tells herdr-core none.
//!
//! agy holds `<app>/presence/<id>.lock` open for the conversation on its screen, from the first message on, and changes it for
//! the next one's at once on `/clear` (which has no message yet), `/resume` and `/fork`. A lock on the disk that no process holds is left of one that ended, so only what
//! the process has open counts. With none open the process is in a conversation nobody wrote in yet.
//!
//! The conversation's file is `<app>/brain/<id>/.system_generated/logs/transcript_full.jsonl`, made with its first message:
//! without it the answer is `no transcript yet <id>`. The `transcript.jsonl` beside it has long texts cut. The folder `<app>`
//! is the one the lock is in; for a process with no lock it is `~/.gemini/antigravity-cli`.
//!
//! An agy that works through a shared server (`--server`, or the setting `sharedServer`) needs an account to sign in with, so
//! it was not measured. The server would be the one that holds the lock, so such a process with none is "can't tell", not in
//! an empty conversation.

use crate::args::{self, is_uuid, open_without_following, plain_text};
use crate::bind::{Answer, Binding, CANT_TELL, Launch, NO_TRANSCRIPT_YET, Proc, launch_of, process_id};
use crate::failure::Failure;
use serde::Deserialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// The most of the settings that is read; agy writes some hundred bytes.
const LARGEST_SETTINGS: u64 = 1 << 20;

#[derive(Deserialize)]
struct Settings {
    #[serde(default, rename = "sharedServer")]
    shared_server: bool,
}

/// The app's folder and the id of the conversation a file is the lock of.
fn locked(file: &Path) -> Option<(&Path, &str)> {
    let id = file.file_name()?.to_str()?.strip_suffix(".lock").filter(|id| is_uuid(id))?;
    let folder = file.parent()?;
    (folder.file_name()? == "presence").then_some((folder.parent()?, id))
}

/// The conversation `id` with its file, or without one when it has no message yet; none when `follow` would refuse the file.
fn conversation(app: &Path, id: &str) -> Option<Answer> {
    let session_id = id.to_string();
    let brain = app.join("brain");
    let transcript = brain.join(id).join(".system_generated").join("logs").join("transcript_full.jsonl");
    match fs::symlink_metadata(&transcript) {
        Ok(_) => {
            let root = args::root(brain.to_str()?).ok()?;
            args::transcript(&root, transcript.to_str()?).ok()?;
            Some(Answer::Bound(Binding { session_id, transcript, opened_at: None }))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(Answer::NoTranscriptYet { session_id }),
        Err(_) => None,
    }
}

/// Whether the settings have agy work through a shared server.
fn is_shared(app: &Path) -> bool {
    let mut text = String::new();
    let read = open_without_following(&app.join("settings.json")).and_then(|file| file.take(LARGEST_SETTINGS).read_to_string(&mut text));
    read.is_ok() && serde_json::from_str::<Settings>(&text).is_ok_and(|settings| settings.shared_server)
}

/// The folder of the conversations of a process that has none open; none for one whose server may hold it.
fn brain_of(launch: &Launch) -> Option<PathBuf> {
    let app = Path::new(launch.variable("HOME")?).join(".gemini").join("antigravity-cli");
    plain_text(app.to_str()?, "folder").ok()?;
    let in_a_server = launch.arguments.iter().any(|argument| argument == "--server") || is_shared(&app);
    (app.is_absolute() && !in_a_server).then(|| app.join("brain"))
}

/// What is told of a process.
enum Told {
    In(Answer),
    /// It is in a conversation nobody wrote in, of those kept in this folder.
    InNone(PathBuf),
}

fn told(proc: &Proc, pid: u64) -> Option<Told> {
    let files = proc.open_files(pid);
    let mut open: Vec<(&Path, &str)> = files.iter().filter_map(|file| locked(file)).collect();
    open.sort_unstable();
    open.dedup();
    match open.as_slice() {
        [(app, id)] => conversation(app, id).map(Told::In),
        [] => brain_of(&launch_of(proc, pid)?).map(Told::InNone),
        _ => None,
    }
}

/// Prints the id and file of the conversation the agy process `pid` is in, `no transcript yet <id>`, or "can't tell"; below
/// the last, for a process in a conversation nobody wrote in yet, the folder of them all and `another empty`.
///
/// # Errors
/// Exit 2 for a refused argument.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    match Proc::system().and_then(|proc| told(&proc, pid)) {
        Some(Told::In(Answer::Bound(found))) => writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?,
        Some(Told::In(Answer::NoTranscriptYet { session_id })) => writeln!(out, "{NO_TRANSCRIPT_YET} {session_id}")?,
        Some(Told::InNone(brain)) => writeln!(out, "{CANT_TELL}\n{}\nanother empty", brain.display())?,
        None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}
