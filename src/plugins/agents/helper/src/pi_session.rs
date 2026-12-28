//! `pi-session`, `pig-session`, `omp-session` and `prime-session`: the session a process of Pi or of an agent that writes
//! Pi's session files is in, from what the process itself told herdr-core (see `core_record`). Each reports the command
//! that resumes its current session at each `/new`, `/resume` and fork, or at the first message after it. Only the
//! session id and its file's path are printed.
//!
//! - Pi (1.7 on) and PiG (0.9 on): `<name> [--agent-dir DIR] [--session-dir DIR] --session <id or file> [flags it was
//!   started with]`. An id names the one `<time>_<id>.jsonl` of the session folder: the one given, else
//!   `<agent folder>/sessions/<project>`.
//! - oh-my-pi: `<program> [--restore <file> [flags it was started with]]`, the program being any words: the path it was
//!   started by, or a launcher's (`--resume-prefix`). With no `--restore` it has no session yet.
//! - Prime: `prime-agent --resume [<file>]`. With no file it shows its list of sessions.
//!
//! No record, one of another shape, two that differ, or no such file is "can't tell".

use crate::args::{self, is_uuid, plain_text, session_id_of};
use crate::bind::{Binding, CANT_TELL, Proc, process_id};
use crate::core_record::{Told, told_by};
use crate::failure::Failure;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// How an agent reports the session it is in.
enum Report {
    /// As Pi does: an id or a file after `--session`, the agent's folder being `<home>/<folder>/agent` when none is given.
    Session { name: &'static str, folder: &'static str },
    /// As oh-my-pi does: the file after the first `--restore`.
    Restore,
    /// As Prime does: the file after `prime-agent --resume`.
    Resume,
}

/// The parts of the command Pi reports that say which file its session is.
struct Reported<'a> {
    agent_dir: Option<&'a str>,
    session_dir: Option<&'a str>,
    session: &'a str,
}

/// The parts of a command `name` reported; none when it is another program's or has anything else before its `--session`.
/// What follows is not read: Pi repeats there the flags it was started with.
fn reported<'a>(argv: &'a [String], name: &str) -> Option<Reported<'a>> {
    let mut rest = argv.iter().map(String::as_str);
    if rest.next() != Some(name) {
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
    Some(Binding { session_id, transcript: file, opened_at: None })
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

/// The file of the session a command as Pi's names, from the folder it was reported in.
fn file_of_session(told: &Told, name: &str, home_folder: &Path) -> Option<PathBuf> {
    let Reported { agent_dir, session_dir, session } = reported(&told.argv, name)?;
    if Path::new(session).is_absolute() {
        return Some(PathBuf::from(session));
    }
    if !is_uuid(session) {
        return None;
    }
    let folder = match session_dir {
        Some(folder) => PathBuf::from(folder),
        None => {
            let agent = agent_dir.map_or_else(|| home_folder.join("agent"), PathBuf::from);
            agent.join("sessions").join(project_folder(&told.cwd))
        }
    };
    plain_text(folder.to_str()?, "folder").ok()?;
    if !folder.is_absolute() {
        return None;
    }
    file_of(&folder, session)
}

/// The file a command names after the first `--restore`.
fn restored_file(argv: &[String]) -> Option<PathBuf> {
    let flag = argv.iter().position(|word| word == "--restore")?;
    argv.get(flag + 1).map(PathBuf::from)
}

/// The file of `prime-agent --resume <file>`, and of no other command.
fn resumed_file(argv: &[String]) -> Option<PathBuf> {
    match argv {
        [program, flag, file] if program == "prime-agent" && flag == "--resume" => Some(PathBuf::from(file)),
        _ => None,
    }
}

/// The session the process `pid` is in; none when any fact is missing, disagrees or is ambiguous.
fn session_of(pid: u64, report: &Report) -> Option<Binding> {
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute())?;
    let told = told_by(&Proc::system()?, pid, &home, std::env::var_os("XDG_STATE_HOME"))?;
    let file = match report {
        Report::Session { name, folder } => file_of_session(&told, name, &home.join(folder)),
        Report::Restore => restored_file(&told.argv),
        Report::Resume => resumed_file(&told.argv),
    }?;
    session_file(file)
}

/// Prints the session id and file of the process `pid`, or "can't tell". The home folder and `XDG_STATE_HOME` are the
/// helper's own: it runs as the agent's user, on the agent's machine.
fn run(pid: &str, report: &Report, out: &mut impl Write) -> Result<(), Failure> {
    match session_of(process_id(pid)?, report) {
        Some(found) => writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?,
        None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}

/// Prints the session of a Pi process, or "can't tell".
pub fn pi(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    run(pid, &Report::Session { name: "pi", folder: ".pi" }, out)
}

/// Prints the session of a PiG process, or "can't tell".
pub fn pig(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    run(pid, &Report::Session { name: "pig", folder: ".pig" }, out)
}

/// Prints the session of an oh-my-pi process, or "can't tell".
pub fn omp(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    run(pid, &Report::Restore, out)
}

/// Prints the session of a Prime process, or "can't tell".
pub fn prime(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    run(pid, &Report::Resume, out)
}
