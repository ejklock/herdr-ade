//! Reads Claude Code transcripts on the machine they live on. Every value arrives as an argument that is checked
//! before anything is read (see `args`), so no value read from a file is ever spliced into a command or used as a path.
//!
//! Commands:
//! - `follow [--tick MS] ROOT SECONDS BUDGET (PATH WHERE)...`: the whole new lines, filtered (see `follow`);
//! - `usage ROOT PATH OFFSET [since=MS] [KEY...]`: usage totals, each message once, with a checkpoint (see `usage`);
//! - `bind PID [ROOT]`: the session id and transcript path of a process, or "can't tell" (see `bind`);
//! - `pi-session PID`: the session id and file of a Pi process, or "can't tell" (see `pi_session`);
//! - `pig-session PID`, `omp-session PID`, `prime-session PID`: the same of a PiG, an oh-my-pi and a Prime process;
//! - `codex-session PID [TITLE]`: the session id and file of a Codex process, or "can't tell" (see `codex_session`);
//! - `codex-sessions ROOT FOLDER COUNT`: the Codex sessions of a folder, newest first (see `codex_sessions`);
//! - `gemini-session PID`: the conversation and file of a Gemini process, or "can't tell" (see `gemini_session`);
//! - `gemini-sessions ROOT FOLDER COUNT`: the Gemini conversations of a folder, newest first (see `gemini_sessions`);
//! - `copilot-session PID [TITLE]`: the session id and file of a Copilot process, or "can't tell" (see `copilot_session`);
//! - `grok-session PID`: the session id, file and context size of a Grok process, or "can't tell" (see `grok_session`);
//! - `antigravity-session PID`: the conversation and file of an Antigravity CLI process, or "can't tell" (see `antigravity_session`);
//! - `kimi-session PID`: the session id and file of a Kimi Code process, or "can't tell" (see `kimi_session`);
//! - `command-code-session PID`: the session id and file of a Command Code process, or "can't tell" (see `command_code_session`);
//! - `opencode-session PID TITLE`: the session an OpenCode process shows, from its terminal's title (see `opencode`);
//! - `opencode-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE`: the messages of an OpenCode session (see `opencode`);
//! - `opencode-sessions DB FOLDER COUNT`: the OpenCode sessions of a folder, newest first (see `opencode`);
//! - `crush-session PID`: the session a Crush process is in and its database, or "can't tell" (see `crush`);
//! - `crush-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE`: the messages of a Crush session (see `crush`);
//! - `hermes-session PID`: the session a Hermes process is in and its database, or "can't tell" (see `hermes`);
//! - `hermes-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE`: the messages of a Hermes session (see `hermes`);
//! - `goose-session PID`: the session a goose process is in and its database, or "can't tell" (see `goose`);
//! - `goose-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE`: the messages of a goose session (see `goose`);
//! - `goose-sessions DB FOLDER COUNT`: the goose sessions of a folder, newest first (see `goose`);
//! - `image ROOT PATH START END`: the bytes of a range, one chunk at most (see `image`);
//! - `subagents ROOT PATH`: the sub-agents a session started, from their meta files (see `subagents`).
//!
//! `--tick MS` (a whole number from 10 to 1000) is how often a command that waits looks for a change; the default
//! is 20.
//!
//! Exit 2: an argument was refused and nothing was read. Exit 3: a file is missing or outside the root. Exit 4: an
//! I/O error after the arguments were accepted.

pub mod antigravity_session;
pub mod args;
pub mod bind;
mod codex_names;
pub mod codex_session;
pub mod codex_sessions;
pub mod command_code_session;
pub mod copilot_session;
mod core_record;
pub mod crush;
mod dates;
pub mod elide;
pub mod failure;
pub mod follow;
pub mod gemini_session;
pub mod gemini_sessions;
mod gemini_store;
pub mod goose;
pub mod hermes;
pub mod grok_session;
pub mod image;
pub mod kimi_session;
pub mod opencode;
pub mod pi_session;
mod processes;
pub mod rows;
mod session_list;
mod sqlite;
pub mod subagents;
pub mod usage;

use failure::Failure;
use std::io::Write;
use std::path::Path;
use std::time::Duration;

const MOST_SECONDS: u64 = 600;
const MOST_FILES: usize = 200;

/// The leading `--tick MS`, when there is one, and the arguments after it.
fn tick_option(rest: &[String], default: Duration) -> Result<(Duration, &[String]), Failure> {
    match rest {
        [flag, value, after @ ..] if flag == "--tick" => Ok((args::tick(value)?, after)),
        [flag] if flag == "--tick" => Err(Failure::refused("--tick needs a number of milliseconds")),
        _ => Ok((default, rest)),
    }
}

/// The tick of a `follow` call: the leading `--tick MS`, or the default of 20 ms, and the arguments after it.
fn follow_tick(rest: &[String]) -> Result<(Duration, &[String]), Failure> {
    tick_option(rest, follow::TICK)
}

/// The wanted files of a command, each with its position: the checked path and where to read it from.
fn wanted_files(root: &args::Root, wanted: &[String]) -> Result<Vec<follow::Wanted>, Failure> {
    if wanted.is_empty() || !wanted.len().is_multiple_of(2) || wanted.len() > MOST_FILES * 2 {
        return Err(Failure::refused("wanted files come as PATH WHERE pairs"));
    }
    wanted
        .chunks(2)
        .map(|pair| Ok(follow::Wanted { path: args::transcript(root, &pair[0])?, at: args::parse_where(&pair[1])? }))
        .collect()
}

fn budget_of(text: &str) -> Result<u64, Failure> {
    let budget = args::number(text, "budget")?;
    if budget == 0 {
        return Err(Failure::refused("seconds or budget refused"));
    }
    Ok(budget)
}

fn seconds_of(text: &str) -> Result<u64, Failure> {
    let seconds = args::number(text, "seconds")?;
    if seconds > MOST_SECONDS {
        return Err(Failure::refused("seconds or budget refused"));
    }
    Ok(seconds)
}

fn follow_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let (tick, rest) = follow_tick(rest)?;
    let [root, seconds, budget, wanted @ ..] = rest else {
        return Err(Failure::refused("usage: follow [--tick MS] ROOT SECONDS BUDGET (PATH WHERE)..."));
    };
    let root = args::root(root)?;
    let seconds = seconds_of(seconds)?;
    let budget = budget_of(budget)?;
    let files = wanted_files(&root, wanted)?;
    follow::run(&root, seconds, budget, &files, tick, out)
}

fn usage_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [root, path, offset, options @ ..] = rest else {
        return Err(Failure::refused("usage: usage ROOT PATH OFFSET [since=MS] [KEY]..."));
    };
    let root = args::root(root)?;
    let path = args::transcript(&root, path)?;
    let offset = args::number(offset, "offset")?;
    let (since, keys) = match options.split_first().and_then(|(first, keys)| Some((first.strip_prefix("since=")?, keys))) {
        Some((time, keys)) => (Some(args::number(time, "since")?), keys),
        None => (None, options),
    };
    if keys.len() > 64 {
        return Err(Failure::refused("at most 64 keys"));
    }
    keys.iter().try_for_each(|key| args::usage_key(key))?;
    usage::run(&root, &path, offset, since, keys, out)
}

fn bind_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    match rest {
        [pid] => bind::run(pid, None, out),
        [pid, root] => bind::run(pid, Some(root), out),
        _ => Err(Failure::refused("usage: bind PID [ROOT]")),
    }
}

/// The only argument of a command that takes a process id and nothing else.
fn only_pid<'a>(rest: &'a [String], command: &str) -> Result<&'a str, Failure> {
    match rest {
        [pid] => Ok(pid),
        _ => Err(Failure::refused(format!("usage: {command} PID"))),
    }
}

fn pi_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    pi_session::pi(only_pid(rest, "pi-session")?, out)
}

fn pig_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    pi_session::pig(only_pid(rest, "pig-session")?, out)
}

fn omp_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    pi_session::omp(only_pid(rest, "omp-session")?, out)
}

fn prime_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    pi_session::prime(only_pid(rest, "prime-session")?, out)
}

fn codex_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let (pid, title) = match rest {
        [pid] => (pid, ""),
        [pid, title] => (pid, title.as_str()),
        _ => return Err(Failure::refused("usage: codex-session PID [TITLE]")),
    };
    codex_session::run(pid, title, out)
}

fn codex_sessions_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [sessions, folder, most] = rest else {
        return Err(Failure::refused("usage: codex-sessions ROOT FOLDER COUNT"));
    };
    codex_sessions::run(&args::root(sessions)?, folder, most, out)
}

fn gemini_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [pid] = rest else {
        return Err(Failure::refused("usage: gemini-session PID"));
    };
    gemini_session::run(pid, out)
}

fn gemini_sessions_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [kept, folder, most] = rest else {
        return Err(Failure::refused("usage: gemini-sessions ROOT FOLDER COUNT"));
    };
    gemini_sessions::run(&args::root(kept)?, folder, most, out)
}

fn copilot_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let (pid, title) = match rest {
        [pid] => (pid, ""),
        [pid, title] => (pid, title.as_str()),
        _ => return Err(Failure::refused("usage: copilot-session PID [TITLE]")),
    };
    copilot_session::run(pid, title, out)
}

fn grok_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [pid] = rest else {
        return Err(Failure::refused("usage: grok-session PID"));
    };
    grok_session::run(pid, out)
}

fn antigravity_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [pid] = rest else {
        return Err(Failure::refused("usage: antigravity-session PID"));
    };
    antigravity_session::run(pid, out)
}

fn kimi_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    kimi_session::run(only_pid(rest, "kimi-session")?, out)
}

fn command_code_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    command_code_session::run(only_pid(rest, "command-code-session")?, out)
}

fn opencode_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [pid, title] = rest else {
        return Err(Failure::refused("usage: opencode-session PID TITLE"));
    };
    opencode::session::run(pid, title, out)
}

/// What a command that gives a session's messages is asked for: the database, the session, which messages and how they are
/// waited for.
struct Asked<'a> {
    database: &'a Path,
    session: &'a str,
    wanted: rows::Wanted,
    bounds: rows::Bounds,
}

/// The arguments of the rows command of an agent whose session ids begin with `prefix`.
fn asked_rows<'a>(rest: &'a [String], agent: &str, prefix: &str) -> Result<Asked<'a>, Failure> {
    let (tick, rest) = tick_option(rest, follow::TICK)?;
    let [database, session, seconds, budget, wanted] = rest else {
        return Err(Failure::refused(format!("usage: {agent}-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE")));
    };
    let session = rows::session_id(session, prefix)?;
    let bounds = rows::Bounds { seconds: seconds_of(seconds)?, tick, budget: budget_of(budget)? };
    Ok(Asked { database: Path::new(database), session, wanted: rows::Wanted::parse(wanted)?, bounds })
}

fn opencode_rows_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let Asked { database, session, wanted, bounds } = asked_rows(rest, "opencode", "ses_")?;
    opencode::rows::run(database, session, &wanted, bounds, out)
}

fn crush_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    crush::session::run(only_pid(rest, "crush-session")?, out)
}

fn crush_rows_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let Asked { database, session, wanted, bounds } = asked_rows(rest, "crush", "")?;
    crush::rows::run(database, session, &wanted, bounds, out)
}

fn hermes_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    hermes::session::run(only_pid(rest, "hermes-session")?, out)
}

fn hermes_rows_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let Asked { database, session, wanted, bounds } = asked_rows(rest, "hermes", "")?;
    hermes::rows::run(database, session, &wanted, bounds, out)
}

fn goose_session_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    goose::session::run(only_pid(rest, "goose-session")?, out)
}

fn goose_rows_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let Asked { database, session, wanted, bounds } = asked_rows(rest, "goose", "")?;
    goose::rows::run(database, session, &wanted, bounds, out)
}

fn goose_sessions_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [database, folder, most] = rest else {
        return Err(Failure::refused("usage: goose-sessions DB FOLDER COUNT"));
    };
    goose::list::run(Path::new(database), folder, most, out)
}

fn opencode_sessions_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [database, folder, most] = rest else {
        return Err(Failure::refused("usage: opencode-sessions DB FOLDER COUNT"));
    };
    opencode::list::run(Path::new(database), folder, most, out)
}

fn image_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [root, path, start, end] = rest else {
        return Err(Failure::refused("usage: image ROOT PATH START END"));
    };
    let root = args::root(root)?;
    let path = args::transcript(&root, path)?;
    image::run(&root, &path, args::number(start, "start")?, args::number(end, "end")?, out)
}

fn subagents_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [root, path] = rest else {
        return Err(Failure::refused("usage: subagents ROOT PATH"));
    };
    let root = args::root(root)?;
    let path = args::transcript(&root, path)?;
    subagents::run(&root, &path, out)
}

/// A command: it reads its arguments and prints its answer.
type Command<Out> = fn(&[String], &mut Out) -> Result<(), Failure>;

/// The command of a name.
fn command_of<Out: Write>(name: &str) -> Option<Command<Out>> {
    let commands: [(&str, Command<Out>); 28] = [
        ("follow", follow_command),
        ("usage", usage_command),
        ("bind", bind_command),
        ("pi-session", pi_session_command),
        ("pig-session", pig_session_command),
        ("omp-session", omp_session_command),
        ("prime-session", prime_session_command),
        ("codex-session", codex_session_command),
        ("codex-sessions", codex_sessions_command),
        ("gemini-session", gemini_session_command),
        ("gemini-sessions", gemini_sessions_command),
        ("copilot-session", copilot_session_command),
        ("grok-session", grok_session_command),
        ("antigravity-session", antigravity_session_command),
        ("kimi-session", kimi_session_command),
        ("command-code-session", command_code_session_command),
        ("opencode-session", opencode_session_command),
        ("opencode-rows", opencode_rows_command),
        ("opencode-sessions", opencode_sessions_command),
        ("crush-session", crush_session_command),
        ("crush-rows", crush_rows_command),
        ("hermes-session", hermes_session_command),
        ("hermes-rows", hermes_rows_command),
        ("goose-session", goose_session_command),
        ("goose-rows", goose_rows_command),
        ("goose-sessions", goose_sessions_command),
        ("image", image_command),
        ("subagents", subagents_command),
    ];
    commands.into_iter().find(|(known, _)| *known == name).map(|(_, command)| command)
}

/// Runs the command named by the first argument.
///
/// # Errors
/// A [`Failure`] whose exit code says what went wrong; nothing is printed for a refused argument.
pub fn dispatch(arguments: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let Some((name, rest)) = arguments.split_first() else {
        return Err(Failure::refused("usage: follow|usage|bind|pi-session|pig-session|omp-session|prime-session|codex-session|codex-sessions|gemini-session|gemini-sessions|copilot-session|grok-session|antigravity-session|kimi-session|command-code-session|opencode-session|opencode-rows|opencode-sessions|crush-session|crush-rows|hermes-session|hermes-rows|goose-session|goose-rows|goose-sessions|image|subagents ..."));
    };
    let command = command_of(name).ok_or_else(|| Failure::refused(format!("unknown command: {name}")))?;
    command(rest, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &[&str]) -> Vec<String> {
        text.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn follow_looks_every_20_ms_when_no_tick_is_given_and_when_a_tick_of_20_is() {
        let none = words(&["root", "5"]);
        let twenty = words(&["--tick", "20", "root", "5"]);
        let hundred = words(&["--tick", "100", "root", "5"]);
        let ticks = [follow_tick(&none), follow_tick(&twenty), follow_tick(&hundred)].map(|answer| answer.map(|(tick, rest)| (tick, rest.len())).ok());
        assert_eq!(ticks, [Some((Duration::from_millis(20), 2)), Some((Duration::from_millis(20), 2)), Some((Duration::from_millis(100), 2))]);
    }
}
