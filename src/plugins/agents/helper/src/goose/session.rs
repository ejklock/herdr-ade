//! `goose-session`: the session a goose process is in. goose tells it to nobody: not to herdr-core, its terminal's title is
//! only the folder, its log names no session, and it holds the one database of all of them open. What tells it, when only one
//! answer fits, is how the process was started and what the database says of times. Measured on goose 1.64.0:
//!
//! - One started without `--resume`, or with `--fork`, makes a session in the folder it is in, less than a second after its
//!   start.
//! - One that resumes a session by its id or name is in that one. One that resumes the latest writes in it as it starts, so
//!   it is told while no other old session was written since.
//! - `/new` makes another session in the same folder, and nothing says which goose it was that made it. A session made
//!   there later is some other goose's own first one when the log of that one says so (see `starts`); while one is left
//!   that no log explains, it is "can't tell", with the database to choose from and `newer`, so a chat lets go of the first.
//!
//! On Windows nothing is told, since neither the folder nor the start of a process is read.

use super::starts::made_since;
use super::store::{self, millis, sql, text_of};
use crate::bind::{CANT_TELL, Launch, Proc, launch_of, process_id};
use crate::failure::Failure;
use crate::sqlite::{Opened, failed};
use rusqlite::{Connection, ToSql};
use std::io::Write;
use std::path::{Path, PathBuf};

/// How long after its start a goose may make its first session, in milliseconds. It took 700 at most.
const MADE_WITHIN: u64 = 5000;
/// How far the start the system tells may be from the clock the database is timed by, and the second its times are cut to.
const CLOCKS_APART: u64 = 1000;

/// What a process was started to open.
#[derive(Debug, PartialEq, Eq)]
enum Opens {
    New,
    Id(String),
    Name(String),
    Latest,
}

/// The value of an option, given after it or after an equals sign.
fn value_of<'a>(arguments: &'a [String], names: &[&str]) -> Option<&'a str> {
    arguments.iter().enumerate().find_map(|(at, argument)| {
        let (name, value) = argument.split_once('=').map_or((argument.as_str(), None), |(name, value)| (name, Some(value)));
        names.contains(&name).then(|| value.or_else(|| arguments.get(at + 1).map(String::as_str)).unwrap_or_default())
    })
}

/// What the arguments of goose ask it to open.
fn opens(arguments: &[String]) -> Opens {
    let has = |names: &[&str]| arguments.iter().any(|argument| names.contains(&argument.as_str()));
    if !has(&["--resume", "-r"]) || has(&["--fork"]) {
        return Opens::New;
    }
    if let Some(id) = value_of(arguments, &["--session-id", "--id"]) {
        return Opens::Id(id.to_string());
    }
    if let Some(name) = value_of(arguments, &["--name", "-n"]) {
        return Opens::Name(name.to_string());
    }
    let file = value_of(arguments, &["--path"]).map(|path| Path::new(path).file_stem().unwrap_or_default());
    file.map_or(Opens::Latest, |stem| Opens::Id(stem.to_string_lossy().into_owned()))
}

/// Where a goose process keeps its files of a kind: in the root it was given, else in the folder of that kind of the person's.
fn folder_of(launch: &Launch, in_root: &str, variable: &str, below_home: &[&str]) -> Option<PathBuf> {
    let named = |name| launch.variable(name).map(PathBuf::from).filter(|path| path.is_absolute());
    if let Some(root) = named("GOOSE_PATH_ROOT") {
        return Some(root.join(in_root));
    }
    let kind = named(variable).or_else(|| Some(below_home.iter().fold(named("HOME")?, |path, part| path.join(part))))?;
    Some(kind.join("goose"))
}

struct Session {
    id: String,
    folder: String,
    /// When it was made; 0 for a time that is written another way.
    made: u64,
}

fn sessions(database: &Connection, statement: &str, bound: &dyn ToSql) -> rusqlite::Result<Vec<Session>> {
    let mut statement = database.prepare_cached(statement)?;
    let rows = statement.query_map([bound], |row| Ok(Session { id: row.get(0)?, folder: row.get(1)?, made: millis(row.get_ref(2)?.as_str()?).unwrap_or(0) }))?;
    rows.collect()
}

/// A goose process: when it started, the folder it is in and what it was started with.
struct Goose {
    since: u64,
    folder: String,
    opens: Opens,
    state: Option<PathBuf>,
}

/// The only one of some sessions.
fn only(found: Vec<Session>) -> Option<Session> {
    let mut found = found.into_iter();
    found.next().filter(|_| found.next().is_none())
}

/// The session the process opened first; `since` are those written since it started, newest first.
fn first_of(goose: &Goose, database: &Connection, since: &[Session]) -> rusqlite::Result<Option<Session>> {
    let copy = |session: &Session| Session { id: session.id.clone(), folder: session.folder.clone(), made: session.made };
    let of_these = |fits: &dyn Fn(&&Session) -> bool| only(since.iter().filter(fits).map(copy).collect());
    Ok(match &goose.opens {
        Opens::Id(id) => only(sessions(database, sql::BY_ID, id)?),
        Opens::Name(name) => only(sessions(database, sql::BY_NAME, name)?),
        Opens::Latest => of_these(&|session| session.made < goose.since),
        Opens::New => of_these(&|session| session.folder == goose.folder && (goose.since..=goose.since + CLOCKS_APART + MADE_WITHIN).contains(&session.made)),
    })
}

/// The sessions made since the process started, but its own first one, that no other goose's start explains, newest first.
/// Each start explains the first session made within its time.
fn unexplained<'a>(goose: &Goose, first: &Session, since: &'a [Session]) -> Vec<&'a Session> {
    let mut left: Vec<&Session> = since.iter().filter(|session| session.made >= goose.since && session.id != first.id).collect();
    if !left.iter().any(|session| session.folder == first.folder) {
        return Vec::new();
    }
    let mut starts = goose.state.as_deref().map(|state| made_since(state, goose.since)).unwrap_or_default();
    if matches!(goose.opens, Opens::New) && !starts.is_empty() {
        // The process's own.
        starts.remove(0);
    }
    for start in starts {
        let explained = left.iter().rposition(|session| (start.saturating_sub(CLOCKS_APART)..=start + MADE_WITHIN).contains(&session.made));
        explained.map(|at| left.remove(at));
    }
    left.retain(|session| session.folder == first.folder);
    left
}

/// The session a process is in, or the ids of the ones that may be it, newest first: too little tells it, or it was in the
/// last of them and may have gone on to a newer one.
enum Told {
    One(String),
    Among(Vec<String>),
    MayHaveGoneOn(Vec<String>),
}

fn told(goose: &Goose, database: &Connection) -> rusqlite::Result<Told> {
    let since = sessions(database, sql::SINCE, &text_of(goose.since))?;
    let Some(first) = first_of(goose, database, &since)? else {
        let fits = since.iter().filter(|session| if goose.opens == Opens::Latest { session.made < goose.since } else { session.folder == goose.folder });
        return Ok(Told::Among(fits.map(|session| session.id.clone()).collect()));
    };
    let later = unexplained(goose, &first, &since);
    if later.is_empty() {
        return Ok(Told::One(first.id));
    }
    Ok(Told::MayHaveGoneOn(later.into_iter().map(|session| session.id.clone()).chain(std::iter::once(first.id.clone())).collect()))
}

fn goose_of(proc: &Proc, pid: u64, launch: &Launch) -> Option<Goose> {
    Some(Goose {
        since: proc.started_at(pid)?.saturating_sub(CLOCKS_APART),
        folder: proc.folder_of(pid)?.to_str()?.to_string(),
        opens: opens(&launch.arguments),
        state: folder_of(launch, "state", "XDG_STATE_HOME", &[".local", "state"]),
    })
}

/// Prints the id of the session the goose process `pid` is in and the database it is kept in; or "can't tell" and below it,
/// where there is one, the database, then `newer` when it may have gone on to another, then the id of each session that fits. Prints `unknown schema` alone for a database of
/// another shape.
///
/// # Errors
/// Exit 2 for a refused argument; exit 4 when the database cannot be read.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    let proc = Proc::system();
    let launch = proc.as_ref().and_then(|proc| launch_of(proc, pid));
    let data = launch.as_ref().and_then(|launch| folder_of(launch, "data", "XDG_DATA_HOME", &[".local", "share"]));
    let kept = data.map(|data| data.join("sessions").join("sessions.db")).and_then(|path| Some((store::open(&path).ok()?, path)));
    let Some((opened, path)) = kept else {
        return Ok(writeln!(out, "{CANT_TELL}")?);
    };
    let Opened::Known(database) = opened else {
        return Ok(writeln!(out, "unknown schema")?);
    };
    let goose = proc.as_ref().zip(launch.as_ref()).and_then(|(proc, launch)| goose_of(proc, pid, launch));
    let told = goose.map_or_else(|| Ok(Told::Among(Vec::new())), |goose| told(&goose, &database)).map_err(failed)?;
    let (newer, ids) = match told {
        Told::One(id) => return Ok(writeln!(out, "{id}\n{}", path.display())?),
        Told::Among(ids) => ("", ids),
        Told::MayHaveGoneOn(ids) => ("newer\n", ids),
    };
    write!(out, "{CANT_TELL}\n{}\n{newer}", path.display())?;
    Ok(ids.iter().try_for_each(|id| writeln!(out, "{id}"))?)
}
