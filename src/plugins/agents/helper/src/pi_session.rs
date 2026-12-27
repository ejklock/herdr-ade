//! `pi-session`: the session a Pi process writes to, from what Pi itself told herdr-core (see `core_record`). From version
//! 1.7 on Pi reports the command that resumes its current session at each first message, `/new`, `/resume` and fork. Only
//! the session id and its file's path are printed.
//!
//! The command is `pi [--agent-dir DIR] [--session-dir DIR] --session <id or file> [flags Pi was started with]`. An id
//! names the one `<time>_<id>.jsonl` of the session folder: the one given, else `<agent folder>/sessions/<project>`. No
//! record, one of another shape, two that differ, or no such file is "can't tell".

use crate::args::{self, is_uuid, plain_text, session_id_of};
use crate::bind::{Binding, CANT_TELL, Proc, process_id};
use crate::core_record::{Told, told_by};
use crate::failure::Failure;
use std::ffi::OsString;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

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
    let Told { argv, cwd } = told_by(proc, pid, home, state_home)?;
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
