//! `gemini-session`: the conversation a Gemini CLI process is in. Gemini tells it to nobody: not to herdr-core, not in the
//! terminal's title, and it keeps no file open. What it writes for itself tells it, when only one answer fits:
//!
//! 1. The conversation the process opened first. One started with an id (`--session-id`, or `--resume` with one) is in that
//!    one; one that resumes the latest, or one by its number, is in the one whose file says it was resumed then; any other
//!    opened a new one, within `OPENS_WITHIN` of its start. When more than one conversation fits, those that can only be of
//!    the other Gemini processes of the folder are left out.
//! 2. The ones it went on to. Each `/clear` it was given is in the log with the id of the first, and opens a new
//!    conversation at once. `/resume` opens one a person picks, which nothing tells: "can't tell", until the next `/clear`.
//!
//! A conversation opened by a process that ended meanwhile, within the same time, fits both: it is "can't tell", with the
//! folder `~/.gemini/tmp` a person can choose from (see `gemini_sessions`) and the ids of the ones that fit. When nobody
//! wrote in any of those, or the process has none, as before it opened one and after another Gemini removed it, each is
//! marked `empty`. On Windows nothing is told, since neither the folder nor the start of a process is read.

use crate::args;
use crate::bind::{CANT_TELL, Launch, Proc, launch_of, own_processes, process_id};
use crate::failure::Failure;
use crate::gemini_store::{Conversation, Project, Typed, last_asked, was_resumed};
use std::io::Write;
use std::path::{Path, PathBuf};

/// How long after its start a process may open its conversation, in milliseconds. It took 8 seconds, and takes longer when
/// Gemini first asks the person to sign in or to trust the folder; the longer it is, the more often two terminals fit.
const OPENS_WITHIN: u64 = 30_000;
/// How long after `/clear` the next conversation is opened, in milliseconds; it took 160.
const CLEARS_WITHIN: u64 = 5000;
/// How far the start the system tells may be from the clock conversations are timed by, in milliseconds.
const CLOCKS_APART: u64 = 1000;

/// What runs Gemini where its own name is not the program's: npm starts it by `node`, and a wrapper is a shell's.
const INTERPRETERS: [&str; 5] = ["node", "nodejs", "bun", "sh", "bash"];

/// What a process was started to open.
#[derive(Debug, PartialEq, Eq)]
enum Opens {
    New,
    Named(String),
    Resumed,
}

/// A Gemini process of the folder.
struct Gemini {
    pid: u64,
    /// The earliest a conversation of its own can be from.
    since: u64,
    opens: Opens,
}

/// The arguments of Gemini in a command line, those of `node` left out; none for another program's.
fn arguments_of(line: &[String]) -> Option<&[String]> {
    let is_gemini = |argument: &String| {
        let parts: Vec<&str> = argument.split(['/', '\\']).collect();
        parts.last().is_some_and(|name| *name == "gemini" || *name == "gemini.js") || parts.contains(&"gemini-cli")
    };
    let (program, rest) = line.split_first()?;
    if is_gemini(program) {
        return Some(rest);
    }
    let runs_a_script = program.rsplit(['/', '\\']).next().is_some_and(|name| INTERPRETERS.contains(&name));
    let script = rest.iter().position(|argument| !argument.starts_with('-')).filter(|_| runs_a_script)?;
    is_gemini(&rest[script]).then(|| &rest[script + 1..])
}

/// What the arguments of Gemini ask it to open.
fn opens(arguments: &[String]) -> Opens {
    let value = |names: &[&str]| {
        arguments.iter().enumerate().find_map(|(at, argument)| {
            let (name, value) = argument.split_once('=').map_or((argument.as_str(), None), |(name, value)| (name, Some(value)));
            names.contains(&name).then(|| value.or_else(|| arguments.get(at + 1).map(String::as_str)).unwrap_or_default())
        })
    };
    match (value(&["--session-id"]), value(&["--resume", "-r"])) {
        (Some(id), _) => Opens::Named(id.to_string()),
        (None, Some(id)) if args::is_uuid(id) => Opens::Named(id.to_string()),
        (None, Some(_)) => Opens::Resumed,
        (None, None) => Opens::New,
    }
}

/// Where a Gemini process keeps its conversations: `.gemini/tmp` below the home it was given.
fn kept_by(launch: &Launch) -> Option<PathBuf> {
    let home = launch.variable("GEMINI_CLI_HOME").filter(|home| !home.is_empty()).or_else(|| launch.variable("HOME"))?;
    Path::new(home).is_absolute().then(|| Path::new(home).join(".gemini").join("tmp"))
}

/// The Gemini processes of `folder` that keep their conversations in `kept`, one a terminal: Gemini starts itself again as
/// a child, which is left out. The process asked about comes first.
fn running(proc: &Proc, asked: u64, folder: &Path, kept: &Path) -> Vec<Gemini> {
    let here = own_processes(proc).into_iter().filter(|pid| proc.folder_of(*pid).is_some_and(|other| other == folder));
    let mut found: Vec<Gemini> = here
        .filter_map(|pid| {
            let launch = launch_of(proc, pid).filter(|launch| kept_by(launch).is_some_and(|other| other == kept))?;
            let opens = opens(arguments_of(&launch.arguments)?);
            Some(Gemini { pid, since: proc.started_at(pid)?.saturating_sub(CLOCKS_APART), opens })
        })
        .collect();
    let started: Vec<(u64, u64)> = found.iter().flat_map(|gemini| proc.started_by(gemini.pid).into_iter().map(|child| (child, gemini.pid))).collect();
    let asked = started.iter().find(|(child, _)| *child == asked).map_or(asked, |(_, parent)| *parent);
    found.retain(|gemini| !started.iter().any(|(child, _)| *child == gemini.pid));
    found.sort_by_key(|gemini| gemini.pid != asked);
    if found.first().is_some_and(|gemini| gemini.pid == asked) { found } else { Vec::new() }
}

/// The conversations that may have been opened from `from` on, for `within`.
fn opened_in(conversations: &[Conversation], from: u64, within: u64) -> impl Iterator<Item = &Conversation> {
    conversations.iter().filter(move |conversation| conversation.opened_by >= from && conversation.opened <= from.saturating_add(within))
}

/// What a typed line does to the conversation on screen.
enum Goes {
    Nowhere,
    ToANewOne,
    ToOnePicked,
}

fn goes(text: &str) -> Goes {
    match text.split_whitespace().next() {
        Some("/clear" | "/new") => Goes::ToANewOne,
        Some("/resume") => Goes::ToOnePicked,
        _ => Goes::Nowhere,
    }
}

/// Where a process is.
#[derive(Clone, Copy)]
enum At<'a> {
    In(&'a Conversation),
    /// In a conversation without a file: not written yet, or removed while nobody had written in it.
    Unwritten,
    /// In another one than it was in, since this time.
    Another(u64),
}

/// Where a `/clear` typed at `at` went.
fn cleared_to(conversations: &[Conversation], at: u64) -> At<'_> {
    let mut next = opened_in(conversations, at, CLEARS_WITHIN);
    match (next.next(), next.next()) {
        (Some(only), None) => At::In(only),
        (None, _) => At::Unwritten,
        _ => At::Another(at),
    }
}

/// The conversations a process may have opened first.
fn may_open<'a>(gemini: &Gemini, conversations: &'a [Conversation], typed: &[Typed]) -> Vec<&'a Conversation> {
    let until = gemini.since + OPENS_WITHIN;
    if let Opens::Named(id) = &gemini.opens {
        return conversations.iter().filter(|conversation| conversation.id == *id).collect();
    }
    if gemini.opens == Opens::Resumed {
        let older = conversations.iter().filter(|conversation| conversation.opened < gemini.since && conversation.changed >= gemini.since);
        let resumed: Vec<&Conversation> = older.filter(|conversation| was_resumed(&conversation.file, gemini.since, until)).collect();
        if !resumed.is_empty() {
            return resumed;
        }
    }
    let clears = typed.iter().filter(|typed| matches!(goes(&typed.text), Goes::ToANewOne));
    let after_clear: Vec<&Conversation> =
        clears.filter_map(|typed| if let At::In(next) = cleared_to(conversations, typed.at) { Some(next) } else { None }).collect();
    opened_in(conversations, gemini.since, OPENS_WITHIN).filter(|conversation| !after_clear.contains(conversation)).collect()
}

/// The conversations left to the first process, each process having the ones it may have opened: one that can only be of a
/// process is no other's.
fn left_to_the_first(mut may: Vec<Vec<&Conversation>>) -> Vec<&Conversation> {
    loop {
        let taken: Vec<&Conversation> = may.iter().filter_map(|one| if let [only] = one.as_slice() { Some(*only) } else { None }).collect();
        let before: usize = may.iter().map(Vec::len).sum();
        for several in may.iter_mut().filter(|several| several.len() > 1) {
            several.retain(|conversation| !taken.contains(conversation));
        }
        if may.iter().map(Vec::len).sum::<usize>() == before {
            break;
        }
    }
    let Some((asked, others)) = may.split_first() else {
        return Vec::new();
    };
    // Two that can only have the same are not told apart, so what is left is no answer: it is given twice.
    let shared = matches!(asked.as_slice(), [only] if others.iter().any(|other| other.as_slice() == [*only]));
    if shared { asked.repeat(2) } else { asked.clone() }
}

/// Where a process that opened `first` is now.
fn gone_to<'a>(first: &'a Conversation, conversations: &'a [Conversation], typed: &[Typed], since: u64) -> At<'a> {
    let own = typed.iter().filter(|typed| typed.first == first.id && typed.at >= since);
    match own.rev().map(|typed| (goes(&typed.text), typed.at)).find(|(goes, _)| !matches!(goes, Goes::Nowhere)) {
        None => At::In(first),
        Some((Goes::ToANewOne, at)) => cleared_to(conversations, at),
        Some((_, at)) => At::Another(at),
    }
}

/// What is told of a process: its conversation, or the ids of the ones that fit.
enum Told {
    One(Conversation),
    Among(Vec<String>),
}

/// Where the first of the processes is, by the files of its folder; none when they cannot be read.
fn told(processes: &[Gemini], project: &Project) -> Option<Told> {
    let asked = processes.first()?;
    let since = processes.iter().map(|gemini| gemini.since).min()?;
    let typed = project.typed(since)?;
    let conversations = project.conversations(since, &typed);
    let may = processes.iter().map(|gemini| may_open(gemini, &conversations, &typed)).collect();
    let mut at: Vec<At> = left_to_the_first(may).into_iter().map(|first| gone_to(first, &conversations, &typed, asked.since)).collect();
    if at.is_empty() && asked.opens == Opens::New {
        at.push(At::Unwritten);
    }
    if let [At::In(only)] = at.as_slice() {
        let file = only.file.clone();
        return conversations.into_iter().find(|conversation| conversation.file == file).map(Told::One);
    }
    Some(Told::Among(ids_of(&at)))
}

/// The id of each conversation a process may be in, followed by ` empty` when nobody wrote in any of them, and `another <time>`
/// for one it went to that nothing tells.
fn ids_of(at: &[At]) -> Vec<String> {
    let is_empty = !at.iter().any(|at| match at {
        At::In(conversation) => last_asked(&conversation.file).is_some(),
        At::Unwritten => false,
        At::Another(_) => true,
    });
    let mark = if is_empty { " empty" } else { "" };
    let ids = at.iter().filter_map(|at| match at {
        At::In(conversation) => Some(format!("{}{mark}", conversation.id)),
        At::Unwritten => is_empty.then(|| format!("none{mark}")),
        At::Another(since) => Some(format!("another {since}")),
    });
    let mut among: Vec<String> = ids.collect();
    among.sort_unstable();
    among.dedup();
    among
}

/// Prints the id and the file of the conversation the Gemini process `pid` is in, or "can't tell" and below it, where there
/// is one, the folder the conversations are kept in, then the id of each that fits, followed by ` empty` when nobody wrote
/// in any of them; `none empty` stands for one without a file, and `another <time>` for one that is not told, which the
/// process went to then.
///
/// # Errors
/// Exit 2 for a refused argument.
pub fn run(pid: &str, out: &mut impl Write) -> Result<(), Failure> {
    let pid = process_id(pid)?;
    let proc = Proc::system();
    let kept = proc.as_ref().and_then(|proc| kept_by(&launch_of(proc, pid)?)).filter(|kept| kept.is_dir());
    let find = || {
        let (proc, kept) = (proc.as_ref()?, kept.as_deref()?);
        let folder = proc.folder_of(pid)?;
        let told = told(&running(proc, pid, &folder, kept), &Project::of(kept, folder.to_str()?)?)?;
        if let Told::One(found) = &told {
            args::transcript(&args::root(kept.to_str()?).ok()?, found.file.to_str()?).ok()?;
        }
        Some(told)
    };
    let among = match find() {
        Some(Told::One(found)) => return Ok(writeln!(out, "{}\n{}", found.id, found.file.display())?),
        Some(Told::Among(among)) => among,
        None => Vec::new(),
    };
    writeln!(out, "{CANT_TELL}")?;
    if let Some(kept) = kept {
        writeln!(out, "{}", kept.display())?;
        among.iter().try_for_each(|id| writeln!(out, "{id}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(line: &str) -> Vec<String> {
        line.split(' ').map(str::to_string).collect()
    }

    #[test]
    fn gemini_is_told_by_its_program_whatever_starts_it() {
        for line in [
            "gemini -m x",
            "/usr/bin/gemini -m x",
            "node /opt/node_modules/.bin/gemini -m x",
            "/usr/bin/node --max-old-space-size=4096 /opt/bin/gemini -m x",
            "node /opt/@google/gemini-cli/bundle/start.js -m x",
        ] {
            assert_eq!(arguments_of(&words(line)), Some(&words("-m x")[..]), "{line}");
        }
        for line in ["node /opt/bin/codex gemini", "vim gemini", "node", "node --version", ""] {
            assert_eq!(arguments_of(&words(line)), None, "{line}");
        }
    }

    #[test]
    fn the_arguments_say_what_gemini_opens() {
        let id = "ae57e46f-7dce-43a5-a584-b8475af42ca2";
        let named = || Opens::Named(id.to_string());
        assert_eq!(opens(&words(&format!("--session-id {id}"))), named());
        assert_eq!(opens(&words(&format!("-y --resume={id}"))), named());
        assert_eq!(opens(&words(&format!("-r {id}"))), named());
        for line in ["--resume", "--resume latest", "-r 3", "-r -y"] {
            assert_eq!(opens(&words(line)), Opens::Resumed, "{line}");
        }
        assert_eq!(opens(&words("-m gemini-2.5-pro")), Opens::New);
    }

    fn one(id: &str, opened: u64) -> Conversation {
        Conversation { id: id.to_string(), opened, opened_by: opened, changed: opened, file: PathBuf::from(id) }
    }

    #[test]
    fn a_conversation_only_one_process_can_have_is_no_other_ones() {
        let (a, b, c) = (one("a", 1), one("b", 2), one("c", 3));
        assert_eq!(left_to_the_first(vec![vec![&a]]), [&a]);
        assert_eq!(left_to_the_first(vec![vec![&a, &b, &c], vec![&b, &c], vec![&c]]), [&a]);
        assert_eq!(left_to_the_first(vec![vec![&a, &b], vec![&a, &b]]), [&a, &b]);
        assert_eq!(left_to_the_first(vec![vec![&a], vec![&a]]), [&a, &a]);
        assert_eq!(left_to_the_first(vec![vec![], vec![&a]]), Vec::<&Conversation>::new());
        assert_eq!(left_to_the_first(vec![]), Vec::<&Conversation>::new());
    }
}
