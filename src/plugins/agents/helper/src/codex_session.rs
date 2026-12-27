//! `codex-session`: the session a Codex process is in, from one of three facts, the first that tells it:
//!
//! 1. What Codex told herdr-core (see `core_record`): from version 0.176.1 on it reports `<codex> resume <id>` once the
//!    first message of a session is written. It reports nothing while it may write to its own program, which full access
//!    allows, never on Windows, and not when npm installed it (`tui/src/app/terminal_resume.rs` of 0.180.0).
//! 2. The files the process has open. A Codex process that writes a session itself (`--no-daemon`, as Herdr starts it)
//!    holds `<codex home>/thread-writer-locks/<id>.lock`, an exclusive lock, from the moment the session exists, and the
//!    session's file from its first message on. After `/new` it holds both sessions' until it lets the one left go, 60
//!    seconds later (`thread_unload_delay_secs`), so only a process with one session of a person is told by them; a
//!    sub-agent's session does not count.
//! 3. The name in the terminal's title (see `codex_names`), when it is one of a single session: of those the process has
//!    open, or of all of them for a process that has none, as when they are kept in a shared one.
//!
//! Codex installed by npm runs under a `node` that starts it, and that is the process a terminal shows. So a process with
//! no session's file open stands for the one it started that has.
//!
//! The file is `<codex home>/sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl`. Codex reports only sessions of the
//! default home, `~/.codex`, and an id is a UUID of version 7, which begins with the time it was made at: the file is in
//! that day's folder, or in the one before or after, as the folder is of the local time. A process that holds a session
//! with no file yet is answered `no transcript yet <id>`. When nothing tells the session it is "can't tell", with the
//! folder `sessions` a person can choose from (see `codex_sessions`) and the ids of the sessions the process has open, one
//! with no message yet marked `empty`.

use crate::args::{self, is_day, is_uuid, open_without_following, rollout_id_of};
use crate::bind::{Answer, Binding, CANT_TELL, NO_TRANSCRIPT_YET, Proc, process_id};
use crate::codex_names::{names, shown};
use crate::core_record::{Told, told_by};
use crate::failure::Failure;
use serde::Deserialize;
use serde_json::Value;
use std::ffi::OsString;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};

const LOCKS_FOLDER: &str = "thread-writer-locks";
/// The most of a session's first line that is read; it holds the model's instructions, some 20 KB.
const LARGEST_FIRST_LINE: u64 = 4 << 20;
const DAY_MS: u64 = 24 * 60 * 60 * 1000;

/// The session a reported command resumes; none for any other command.
fn resumed(argv: &[String]) -> Option<&str> {
    let [_program, command, id, flags @ ..] = argv else {
        return None;
    };
    let plain = command == "resume" && flags.iter().all(|flag| flag == "--no-daemon");
    (plain && is_uuid(id)).then_some(id)
}

/// The time a UUID of version 7 was made at, in milliseconds since 1970: its first 48 bits.
fn made_at(id: &str) -> Option<u64> {
    let digits: String = id.chars().filter(|digit| *digit != '-').take(12).collect();
    u64::from_str_radix(&digits, 16).ok()
}

/// The year, month and day of a day counted from 1970-01-01, by Howard Hinnant's `civil_from_days`.
fn date_of(days: u64) -> (u64, u64, u64) {
    let shifted = days + 719_468;
    let (era, day_of_era) = (shifted / 146_097, shifted % 146_097);
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    (year_of_era + era * 400 + u64::from(month <= 2), month, day_of_year - (153 * shifted_month + 2) / 5 + 1)
}

/// The session a file holds, when `follow` reads it below its `sessions` folder.
pub(crate) fn session_file(file: &Path) -> Option<Binding> {
    let session_id = rollout_id_of(file.file_name()?.to_str()?)?.to_string();
    let root = args::root(file.ancestors().nth(4)?.to_str()?).ok()?;
    args::transcript(&root, file.to_str()?).ok()?;
    Some(Binding { session_id, transcript: file.to_path_buf() })
}

/// The one file of the session `id` below `sessions`; none when there is no such file or two.
fn file_of(sessions: &Path, id: &str) -> Option<PathBuf> {
    let day = made_at(id)? / DAY_MS;
    let mut found = None;
    for (year, month, day) in (day.checked_sub(1)?..=day + 1).map(date_of) {
        let folder = sessions.join(format!("{year:04}")).join(format!("{month:02}")).join(format!("{day:02}"));
        let Ok(entries) = fs::read_dir(folder) else { continue };
        for entry in entries.flatten() {
            let holds = entry.file_name().to_str().and_then(rollout_id_of) == Some(id);
            if holds && found.replace(entry.path()).is_some() {
                return None;
            }
        }
    }
    found
}

/// A session's first line; `source` is a name (`cli`, `exec`), or for a sub-agent a record that says whose it is.
#[derive(Deserialize)]
struct FirstLine {
    payload: Meta,
}

#[derive(Deserialize)]
pub(crate) struct Meta {
    pub source: Value,
    #[serde(default)]
    pub cwd: Option<String>,
}

/// What the first line of a session's file says of it.
pub(crate) fn first_line(file: &Path) -> Option<Meta> {
    let mut line = String::new();
    BufReader::new(open_without_following(file).ok()?.take(LARGEST_FIRST_LINE)).read_line(&mut line).ok()?;
    serde_json::from_str::<FirstLine>(&line).ok().map(|line| line.payload)
}

/// Whether the first line of a session's file says that another session's agent started it.
fn is_sub_agent(file: &Path) -> bool {
    first_line(file).is_some_and(|meta| meta.source.is_object())
}

/// The id of the session a lock file is of.
fn locked(file: &Path) -> Option<&str> {
    let id = file.file_name()?.to_str()?.strip_suffix(".lock")?;
    (file.parent()?.file_name()? == LOCKS_FOLDER && is_uuid(id)).then_some(id)
}

/// The id of the session a file is of, by its name and the folders of its day.
fn written(file: &Path) -> Option<&str> {
    let mut names = file.ancestors().skip(1).map(|folder| folder.file_name().and_then(|name| name.to_str()));
    let (day, month, year) = (names.next()??, names.next()??, names.next()??);
    if !is_day(year, month, day) {
        return None;
    }
    rollout_id_of(file.file_name()?.to_str()?)
}

/// The folder `sessions` of the Codex home an open file is in.
fn sessions_beside(files: &[PathBuf]) -> Option<PathBuf> {
    files.iter().find_map(|file| match locked(file) {
        Some(_) => Some(file.ancestors().nth(2)?.join("sessions")),
        None => written(file).and_then(|_| file.ancestors().nth(4)).map(Path::to_path_buf),
    })
}

/// The ids of the sessions of a person's the open files are of. The files are read, for the sub-agents' among them, only
/// when they are of more than one session.
fn sessions_open(files: &[PathBuf]) -> Vec<&str> {
    let mut ids: Vec<&str> = files.iter().filter_map(|file| locked(file).or_else(|| written(file))).collect();
    ids.sort_unstable();
    ids.dedup();
    if ids.len() > 1 {
        let agents: Vec<&str> = files.iter().filter_map(|file| written(file).filter(|_| is_sub_agent(file))).collect();
        ids.retain(|id| !agents.contains(id));
    }
    ids
}

/// The session `id`, which the open files are of, with its file when it has one.
fn session_open(files: &[PathBuf], id: &str) -> Option<Answer> {
    match files.iter().find(|file| written(file) == Some(id)) {
        Some(file) => session_file(file).map(Answer::Bound),
        None => Some(Answer::NoTranscriptYet { session_id: id.to_string() }),
    }
}

/// The session the process `pid` told herdr-core it is in, with its file.
fn session_told(proc: &Proc, pid: u64, home: &Path, state_home: Option<OsString>) -> Option<Answer> {
    let Told { argv, .. } = told_by(proc, pid, home, state_home)?;
    let file = file_of(&home.join(".codex").join("sessions"), resumed(&argv)?)?;
    session_file(&file).map(Answer::Bound)
}

/// Whether one of the open files is a session's.
fn holds_a_session(files: &[PathBuf]) -> bool {
    files.iter().any(|file| locked(file).or_else(|| written(file)).is_some())
}

/// The process that is Codex, with its open files: `pid`, or the one it started that has a session open when it has none.
fn codex_of(proc: &Proc, pid: u64) -> (u64, Vec<PathBuf>) {
    let files = proc.open_files(pid);
    if holds_a_session(&files) {
        return (pid, files);
    }
    let started = proc.started_by(pid).into_iter().map(|child| (child, proc.open_files(child)));
    started.into_iter().find(|(_, open)| holds_a_session(open)).unwrap_or((pid, files))
}

/// The session whose name the title shows, among the ones the process has open, or among all for one that has none.
fn session_titled(sessions: &Path, title: &str, files: &[PathBuf], open: &[&str]) -> Option<Answer> {
    if title.is_empty() {
        return None;
    }
    let names = names(sessions);
    let id = shown(&names, title, |id| open.is_empty() || open.contains(&id))?;
    if open.is_empty() { session_file(&file_of(sessions, id)?).map(Answer::Bound) } else { session_open(files, id) }
}

/// Prints the session id and file of the Codex process `pid`, whose terminal has the title `title`, `no transcript yet
/// <id>`, or "can't tell"; below the last, where there is one, the folder of the sessions and then the id of each the
/// process has open, followed by ` empty` for one with no message yet.
pub fn run(pid: &str, title: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    let Some(proc) = Proc::system() else {
        return Ok(writeln!(out, "{CANT_TELL}")?);
    };
    let (pid, files) = codex_of(&proc, pid);
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute());
    let told = home.as_ref().and_then(|home| session_told(&proc, pid, home, std::env::var_os("XDG_STATE_HOME")));
    let sessions = sessions_beside(&files).or_else(|| Some(home?.join(".codex").join("sessions"))).filter(|sessions| sessions.is_dir());
    let open = sessions_open(&files);
    let only = || if let [id] = open.as_slice() { session_open(&files, id) } else { None };
    let titled = || session_titled(sessions.as_deref()?, title, &files, &open);
    match told.or_else(only).or_else(titled) {
        Some(Answer::Bound(found)) => writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?,
        Some(Answer::NoTranscriptYet { session_id }) => writeln!(out, "{NO_TRANSCRIPT_YET} {session_id}")?,
        None => {
            writeln!(out, "{CANT_TELL}")?;
            if let Some(sessions) = sessions {
                writeln!(out, "{}", sessions.display())?;
                let has_file = |id: &str| files.iter().any(|file| written(file) == Some(id));
                open.iter().try_for_each(|id| writeln!(out, "{id}{}", if has_file(id) { "" } else { " empty" }))?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_day_is_told_by_its_date_across_the_ends_of_months_and_years() {
        assert_eq!(date_of(0), (1970, 1, 1));
        assert_eq!(date_of(11_016), (2000, 2, 29));
        assert_eq!(date_of(11_017), (2000, 3, 1));
        assert_eq!(date_of(20_818), (2026, 12, 31));
        assert_eq!(date_of(20_819), (2027, 1, 1));
    }

    #[test]
    fn the_id_codex_gave_a_session_says_when_it_was_made() {
        assert_eq!(made_at("01a2b81d-5c86-76d0-8835-2b6d3c0e66c1").map(|time| time / 1000), Some(1_798_385_261));
    }
}
