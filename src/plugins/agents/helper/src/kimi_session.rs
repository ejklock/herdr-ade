//! `kimi-session`: the session a Kimi Code process is in, from what the process itself told herdr-core (see `core_record`).
//! Kimi Code 2.11.1 tells `kimi -r <id>` once its conversation has a message, tells it again on `/resume` and `/fork`, and
//! takes it back on `/new`, `/clear` and when it ends.
//!
//! The session's file is `<kimi home>/sessions/<folder of the project>/<id>/agents/main/wire.jsonl`, the id being
//! `session_<uuid>`. The folder's name holds a hash of the project's root, which may lie above the folder Kimi works in, so
//! the file is looked for below each one. The home is `KIMI_CODE_HOME` of the process, else `~/.kimi-code`.

use crate::args;
use crate::bind::{Binding, CANT_TELL, Proc, launch_of, process_id};
use crate::core_record::told_by;
use crate::failure::Failure;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// The id in the command Kimi told, whatever name or path it was started by.
fn told_id(argv: &[String]) -> Option<&str> {
    match argv {
        [_, flag, id] if flag == "-r" && args::is_kimi_session(id) => Some(id),
        _ => None,
    }
}

/// The folder the process keeps its files in.
fn kimi_home(proc: &Proc, pid: u64, home: &Path) -> PathBuf {
    let launch = launch_of(proc, pid);
    let named = launch.as_ref().and_then(|launch| launch.variable("KIMI_CODE_HOME")).filter(|folder| !folder.is_empty());
    named.map_or_else(|| home.join(".kimi-code"), PathBuf::from)
}

/// The one file of the session `id` below `sessions`; none when there is no such file, two, or one `follow` would refuse.
fn session(sessions: &Path, id: &str) -> Option<Binding> {
    let root = args::root(sessions.to_str()?).ok()?;
    let files = fs::read_dir(sessions).ok()?.flatten().map(|folder| folder.path().join(id).join("agents").join("main").join("wire.jsonl"));
    let mut there = files.filter(|file| fs::symlink_metadata(file).is_ok());
    let transcript = there.next().filter(|_| there.next().is_none())?;
    args::transcript(&root, transcript.to_str()?).ok()?;
    Some(Binding { session_id: id.to_string(), transcript, opened_at: None })
}

fn session_of(pid: u64) -> Option<Binding> {
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute())?;
    let proc = Proc::system()?;
    let told = told_by(&proc, pid, &home, std::env::var_os("XDG_STATE_HOME"))?;
    session(&kimi_home(&proc, pid, &home).join("sessions"), told_id(&told.argv)?)
}

/// Prints the session id and file of the Kimi process `pid`, or "can't tell".
///
/// # Errors
/// Exit 2 for a refused argument.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    match session_of(process_id(pid)?) {
        Some(found) => writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?,
        None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}
