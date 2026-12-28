//! `hermes-session`: the session a Hermes process is in, from what the process itself told herdr-core (see `core_record`).
//! Hermes 1.1.2 tells the command that brings it back, `hermes -p <profile> --cli|--tui [flags]`, with `--resume <id>` at its
//! end once the session is saved, which it is before its first message. The program may be more than one word, as
//! `python -m hermes_cli.main`.
//!
//! The database is `state.db` in the profile's folder, `~/.hermes` for `default` and `~/.hermes/profiles/<name>` for another:
//! Hermes tells no command while its data is anywhere else. The answer names a database only when the session is in it.

use super::store::{self, sql};
use crate::bind::{CANT_TELL, Proc, process_id};
use crate::core_record::told_by;
use crate::failure::Failure;
use crate::rows::session_id;
use crate::sqlite::{Opened, failed};
use std::io::Write;
use std::path::{Path, PathBuf};

/// What the command Hermes told says of its session.
#[derive(Debug, PartialEq, Eq)]
struct Words<'a> {
    profile: &'a str,
    /// None before the session is saved.
    session: Option<&'a str>,
}

/// Whether a text is a profile's name, which is one folder's.
fn is_profile(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// Reads the command; none for one of another form.
fn words_of(argv: &[String]) -> Option<Words<'_>> {
    let words: Vec<&str> = argv.iter().map(String::as_str).collect();
    let at = words.windows(3).position(|next| matches!(next, ["-p", name, "--cli" | "--tui"] if is_profile(name)))?;
    let session = match words[at + 3..] {
        [.., "--resume", id] => Some(session_id(id, "").ok()?),
        [.., "--resume"] => return None,
        _ => None,
    };
    Some(Words { profile: words[at + 1], session })
}

fn database_of(home: &Path, profile: &str) -> PathBuf {
    let root = home.join(".hermes");
    let folder = if profile == "default" { root } else { root.join("profiles").join(profile) };
    folder.join("state.db")
}

/// What the process told and the database of its profile.
fn told(pid: u64) -> Option<(Option<String>, PathBuf)> {
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute())?;
    let record = told_by(&Proc::system()?, pid, &home, std::env::var_os("XDG_STATE_HOME"))?;
    let words = words_of(&record.argv)?;
    Some((words.session.map(str::to_string), database_of(&home, words.profile)))
}

/// Prints the id of the session the Hermes process `pid` is in and the database it is kept in; "can't tell", the database and
/// `another empty` for one whose session is not saved yet; "can't tell" alone where that is not known; or `unknown schema` for
/// a database of another shape.
///
/// # Errors
/// Exit 2 for a refused argument; exit 4 when the database cannot be read.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let found = told(process_id(pid)?).and_then(|(session, path)| Some((store::open(&path).ok()?, session, path)));
    let Some((opened, session, path)) = found else {
        return Ok(writeln!(out, "{CANT_TELL}")?);
    };
    let Opened::Known(database) = opened else {
        return Ok(writeln!(out, "unknown schema")?);
    };
    let Some(id) = session else {
        return Ok(writeln!(out, "{CANT_TELL}\n{}\nanother empty", path.display())?);
    };
    let is_there = database.prepare_cached(sql::IS_SESSION).and_then(|mut one| one.exists([&id])).map_err(failed)?;
    if is_there { writeln!(out, "{id}\n{}", path.display())? } else { writeln!(out, "{CANT_TELL}")? }
    Ok(())
}
