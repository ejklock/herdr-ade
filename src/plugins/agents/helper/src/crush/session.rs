//! `crush-session`: the session a Crush process is in, from what the process itself told herdr-core (see `core_record`). Crush
//! 1.2.1 tells the command that brings it back from its start on, `crush [--data-dir <folder>] [--prompt <file>]...`, with
//! `--session <id>` at its end while a session is open; a new one has an id with its first message.
//!
//! The session is in the database of the project, `crush.db` in the folder `--data-dir` names, or `CRUSH_DATA_DIR` of the
//! process, or else in the one Crush lists for the project's folder in `projects.json` when it starts. The answer names a
//! database only when the session is in it.

use super::store::{self, sql};
use crate::args::{is_uuid, open_without_following};
use crate::bind::{CANT_TELL, Launch, Proc, launch_of, process_id};
use crate::core_record::told_by;
use crate::failure::Failure;
use crate::sqlite::{Opened, failed};
use serde::Deserialize;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// The most read of the list of projects; one takes some 150 bytes.
const LARGEST_LIST: u64 = 4 << 20;

/// What the command Crush told says of its session.
#[derive(Debug, PartialEq, Eq)]
struct Words<'a> {
    data: Option<&'a str>,
    /// None before the first message.
    session: Option<&'a str>,
}

/// Reads the command; none for one with an option not known here, as `--host`, whose sessions may be on another machine.
fn words_of(argv: &[String]) -> Option<Words<'_>> {
    let mut words = Words { data: None, session: None };
    let mut rest = argv.iter().skip(1).map(String::as_str);
    argv.first()?;
    while let Some(flag) = rest.next() {
        let value = rest.next()?;
        match flag {
            "--data-dir" => words.data = Some(value),
            "--session" if is_uuid(value) => words.session = Some(value),
            "--prompt" => {}
            _ => return None,
        }
    }
    Some(words)
}

#[derive(Deserialize)]
struct Projects {
    projects: Vec<Project>,
}

#[derive(Deserialize)]
struct Project {
    path: PathBuf,
    data_dir: PathBuf,
}

/// The folder Crush keeps what is not a project's in.
fn shared_folder(launch: &Launch) -> Option<PathBuf> {
    let named = |name: &str| launch.variable(name).filter(|folder| !folder.is_empty()).map(PathBuf::from);
    let data = || named("XDG_DATA_HOME").or_else(|| Some(named("HOME")?.join(".local").join("share")));
    named("CRUSH_GLOBAL_DATA").or_else(|| Some(data()?.join("crush")))
}

/// The data folder Crush listed for the project whose folder is `path`.
fn listed(launch: &Launch, path: &Path) -> Option<PathBuf> {
    let list = open_without_following(&shared_folder(launch)?.join("projects.json")).ok()?;
    let mut text = String::new();
    File::take(list, LARGEST_LIST).read_to_string(&mut text).ok()?;
    let Projects { projects } = serde_json::from_str(&text).ok()?;
    projects.into_iter().find(|project| project.path == path).map(|project| project.data_dir)
}

/// What the process told and the database of its project.
struct Told {
    session: Option<String>,
    database: PathBuf,
}

fn told(pid: u64) -> Option<Told> {
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|home| home.is_absolute())?;
    let proc = Proc::system()?;
    let record = told_by(&proc, pid, &home, std::env::var_os("XDG_STATE_HOME"))?;
    let words = words_of(&record.argv)?;
    let launch = launch_of(&proc, pid)?;
    let folder = Path::new(&record.cwd);
    let named = words.data.or_else(|| launch.variable("CRUSH_DATA_DIR").filter(|data| !data.is_empty()));
    let data = named.map(|data| folder.join(data)).or_else(|| listed(&launch, folder))?;
    Some(Told { session: words.session.map(str::to_string), database: data.join("crush.db") })
}

/// Prints the id of the session the Crush process `pid` is in and the database it is kept in; "can't tell", the database and
/// `another empty` for one with no session yet; "can't tell" alone where that is not known; or `unknown schema` for a
/// database of another shape.
///
/// # Errors
/// Exit 2 for a refused argument; exit 4 when the database cannot be read.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let found = told(process_id(pid)?).and_then(|told| Some((store::open(&told.database).ok()?, told)));
    let Some((opened, Told { session, database: path })) = found else {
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
