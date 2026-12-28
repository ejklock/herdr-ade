//! `copilot-session`: the session a Copilot CLI process is in, from one of two facts, the first that tells it. Both were
//! measured with version 1.0.129.
//!
//! 1. What Copilot told herdr-core (see `core_record`): it reports `copilot --resume=<id> [flags]` once the session has a
//!    message, on `/resume` and on a start with `--resume`, and takes it back on `/new` and `/clear`.
//! 2. The sessions it holds, for one that told nothing, as on a new screen, or where herdr-core runs as root, which gives a
//!    program no way to tell: `<copilot home>/session-state/<id>/inuse.<pid>.lock` is there from the moment the session
//!    exists. A process keeps the locks of sessions it left, written or not, and takes none anew on `/resume`, so with more
//!    than one the terminal's title tells them apart: `<name> - GitHub Copilot` names the session on screen as its
//!    `workspace.yaml` does, and the bare `GitHub Copilot` is a new screen, the one with no message and the newest lock.
//!
//! The session's file is `<copilot home>/session-state/<id>/events.jsonl`, made with its first message: without it the
//! answer is `no transcript yet <id>`. The home is `COPILOT_HOME` of the process, else its `~/.copilot`. Copilot installed
//! by npm runs under a `node` that starts it, and that is the process a terminal shows, so the ones it started are asked
//! about too.

use crate::args::{self, is_uuid, open_without_following, plain_text};
use crate::bind::{Answer, Binding, CANT_TELL, NO_TRANSCRIPT_YET, Proc, launch_of, process_id};
use crate::core_record::told_by;
use crate::failure::Failure;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// How far the clock of the files and that of the processes may be apart, in milliseconds.
const CLOCKS_APART: u64 = 2_000;
/// The title of a session with no name, and the end of every other's.
const PRODUCT: &str = "GitHub Copilot";
/// The most of a session's `workspace.yaml` that is read; its name can be a whole message.
const LARGEST_ABOUT: u64 = 256 << 10;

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
            Some(Answer::Bound(Binding { session_id, transcript, opened_at: None }))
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

/// The words of a text with one space between them, as a title shows a name of several lines.
fn on_one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The name in the text of a session's `workspace.yaml`, on one line. It is written plain, in quotes or as a block below its
/// key, whose lines are indented; no other value of the file is read, so the file is not parsed as a whole.
fn name_in(yaml: &str) -> Option<String> {
    let mut lines = yaml.lines().skip_while(|line| !line.starts_with("name:"));
    let first = lines.next()?.strip_prefix("name:")?.trim();
    let is_block = first.starts_with(['|', '>']);
    let below = lines.take_while(|line| line.is_empty() || line.starts_with(' '));
    let words: Vec<&str> = (!is_block).then_some(first).into_iter().chain(below).collect();
    let text = on_one_line(&words.join(" "));
    if is_block {
        return Some(text);
    }
    if text.starts_with('"') {
        return serde_json::from_str::<String>(&text).ok().map(|text| on_one_line(&text));
    }
    let quoted = text.strip_prefix('\'').and_then(|text| text.strip_suffix('\''));
    Some(quoted.map_or_else(|| text.clone(), |quoted| quoted.replace("''", "'")))
}

/// The name of a session, when it has one.
fn name_of(folder: &Path) -> Option<String> {
    let mut text = String::new();
    open_without_following(&folder.join("workspace.yaml")).ok()?.take(LARGEST_ABOUT).read_to_string(&mut text).ok()?;
    name_in(&text)
}

/// The session on the screen of a process that told nothing, among those it holds.
fn shown(held: &[Held], sessions: &Path, title: &str) -> Option<String> {
    if let [only] = held {
        return Some(only.id.clone());
    }
    if title == PRODUCT {
        return held.iter().filter(|session| session.is_empty).max_by_key(|session| session.since).map(|session| session.id.clone());
    }
    let name = on_one_line(title.strip_suffix(PRODUCT)?.strip_suffix(" - ")?);
    let mut named = held.iter().filter(|session| name_of(&sessions.join(&session.id)).as_ref() == Some(&name));
    let found = named.next()?;
    named.next().is_none().then(|| found.id.clone())
}

/// The session the process `pid`, or one it started, is in; none when neither fact tells it.
fn copilot_session(proc: &Proc, pid: u64, title: &str) -> Option<Answer> {
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute())?;
    let sessions = sessions_of(proc, pid)?;
    let mut pids = vec![pid];
    pids.extend(proc.started_by(pid));
    let told = pids.iter().find_map(|pid| told_by(proc, *pid, &home, std::env::var_os("XDG_STATE_HOME")));
    let id = match told {
        Some(told) => resumed(&told.argv)?.to_string(),
        None => shown(&held_by(proc, &pids, &sessions), &sessions, title)?,
    };
    session(&sessions, &id)
}

/// Prints the session id and file of the Copilot process `pid`, whose terminal has the title `title`, `no transcript yet
/// <id>`, or "can't tell". The state of herdr-core is found from the helper's own `HOME` and `XDG_STATE_HOME`: it runs as the
/// agent's user, on its machine.
pub fn run(pid: &str, title: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    match Proc::system().and_then(|proc| copilot_session(&proc, pid, title)) {
        Some(Answer::Bound(found)) => writeln!(out, "{}\n{}", found.session_id, found.transcript.display())?,
        Some(Answer::NoTranscriptYet { session_id }) => writeln!(out, "{NO_TRANSCRIPT_YET} {session_id}")?,
        None => writeln!(out, "{CANT_TELL}")?,
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_read_in_each_form_it_is_written_in() {
        let cases = [
            ("name: Search it", "Search it"),
            ("name: 'My: own ''name'''", "My: own 'name'"),
            (r#"name: "a\tb \"c\"""#, "a b \"c\""),
            ("name: |-\n  Run it\n\n  with: more", "Run it with: more"),
            ("name: >-\n  one line\n  folded", "one line folded"),
            ("name: a plain one\n  folded", "a plain one folded"),
        ];
        for (name, read) in cases {
            assert_eq!(name_in(&format!("id: 1\n{name}\nuser_named: false\n")).as_deref(), Some(read), "{name}");
        }
        assert_eq!(name_in("id: 1\nclient_name: github/cli\nuser_named: false\n"), None);
    }
}
