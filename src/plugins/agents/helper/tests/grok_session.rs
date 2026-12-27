//! Drives `grok-session` the way the plugin does: the pid of a terminal's Grok in, the session it is in out. The files are
//! laid out as Grok 1.0.116 left them; a shell that waits stands in for Grok. Test design:
//!
//! | Case                  | Input                                                                | Asserts                       |
//! | one open              | the session written, with its context told or not; not written        | its file and the size; "no transcript yet" |
//! | several open          | made, opened by id, gone back to, a message typed in the first       | the one the log names last    |
//! | not on the screen     | a resume that failed, a queued message, a session closed since        | the one before                |
//! | another process's log | the last event of another process, of the program's other part        | the one before                |
//! | several, not told     | no log; a log that names none of them                                | "can't tell"                  |
//! | far back in the log   | the event 100 KB before the end                                      | the one it names              |
//! | not this process's    | another pid; another start (Linux); an id that is no UUID; no file    | "can't tell"                  |
//! | started by another    | the entry of a process the one asked started                         | its session                   |
//! | a home of its own     | `GROK_HOME`, and one that is empty                                   | read there; `~/.grok`         |
//! | not a file            | a symlink or a folder named `updates.jsonl`                          | "can't tell"                  |
//! | read back             | the file answered, given to `follow`                                 | its line                      |
//! | refused               | 0, a word, none, two                                                 | exit 2, nothing printed       |
#![cfg(unix)]

use std::fs;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const FIRST: &str = "01a2b8df-b9bd-7023-a77a-be0ee8542e15";
const SECOND: &str = "01a2b8df-e531-7652-abac-ee58a4f77d26";
const THIRD: &str = "01a2b8e1-27da-7323-9900-8a5915b4f43c";
const LINE: &str = "{\"timestamp\":1798397881,\"method\":\"session/update\"}\n";
const CANT_TELL: &str = "can't tell\n";
/// The folder of the sessions of `/work`.
const WORK: &str = "%2Fwork";
/// Waits until its input ends, after it told its own number.
const GROK: &str = "echo $$; read line";
/// Starts another, tells that one's number and waits.
const UNDER_ANOTHER: &str = "exec 3<&0; /bin/sh -c 'read line' <&3 & echo $!; wait";

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-grok-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(fs::canonicalize(path).expect("the scratch folder has a path"))
    }

    fn home(&self) -> PathBuf {
        self.0.join(".grok")
    }

    /// A session with a message, in the default home.
    fn written(&self, id: &str) -> PathBuf {
        let file = file_of(&self.home(), id);
        write(&file, LINE);
        file
    }

    /// Writes the sessions each process has open.
    fn open(&self, sessions: &[(&str, u32)]) {
        let of = |(id, pid): &(&str, u32)| entry(id, *pid, start_of(*pid));
        self.listed(&sessions.iter().map(of).collect::<Vec<_>>());
    }

    fn listed(&self, entries: &[String]) {
        write(&self.home().join("active_sessions.json"), &format!("[{}]", entries.join(",")));
    }

    fn logged(&self, lines: &[String]) {
        write(&self.home().join("logs/unified.jsonl"), &lines.concat());
    }

    fn grok(&self, script: &str, environment: &[(&str, &str)]) -> Grok {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]).env_clear().env("HOME", &self.0).envs(environment.iter().copied());
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("a shell starts");
        let mut said = String::new();
        BufReader::new(child.stdout.as_mut().expect("its output is read")).read_line(&mut said).expect("the script runs");
        Grok { own: said.trim().parse().expect("it told a number"), child }
    }

    fn asked(&self, grok: &Grok) -> String {
        let (code, out) = run(&["grok-session", &grok.child.id().to_string()], &[("HOME", &self.0.to_string_lossy())]);
        assert_eq!(code, 0);
        out
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A process that ends when it goes out of scope, and the number of the one that is Grok: its own or its child's.
struct Grok {
    child: Child,
    own: u32,
}

impl Drop for Grok {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}

fn file_of(home: &Path, id: &str) -> PathBuf {
    home.join("sessions").join(WORK).join(id).join("updates.jsonl")
}

fn entry(id: &str, pid: u32, start: u64) -> String {
    format!(r#"{{"session_id":"{id}","pid":{pid},"pid_start":{start},"cwd":"/work","opened_at":"2026-12-27T18:59:59.688412551Z"}}"#)
}

/// A line of the log, of one of the program's two parts.
fn event(src: &str, pid: u32, id: &str, msg: &str, ctx: &str) -> String {
    let sid = if id.is_empty() { String::new() } else { format!(r#""sid":"{id}","#) };
    format!(r#"{{"ts":"2026-12-27T19:01:33.344Z","src":"{src}","pid":{pid},"ver":"1.0.116","lvl":"info",{sid}"msg":"{msg}","ctx":{ctx}}}"#) + "\n"
}

fn on_screen(pid: u32, id: &str, msg: &str) -> String {
    event("grok-pager", pid, id, msg, "{}")
}

fn made(pid: u32, id: &str) -> String {
    on_screen(pid, id, "session.create.done")
}

fn resumed(pid: u32, id: &str, outcome: &str) -> String {
    event("grok-pager", pid, id, "session.resume.ended", &format!(r#"{{"outcome":"{outcome}"}}"#))
}

/// A message typed in a session, which goes out at once.
fn typed(pid: u32, id: &str) -> String {
    on_screen(pid, "", "prompt.enqueue") + &on_screen(pid, id, "prompt.drain") + &on_screen(pid, id, "prompt.acp_send.start")
}

fn write(file: &Path, text: &str) {
    fs::create_dir_all(file.parent().expect("the file has a folder")).expect("its folder is created");
    fs::write(file, text).expect("the file is written");
}

fn run(args: &[&str], environment: &[(&str, &str)]) -> (i32, String) {
    let output = Command::new(BIN).args(args).env_clear().envs(environment.iter().copied()).output().expect("the binary starts");
    (output.status.code().expect("the binary exits by itself"), String::from_utf8_lossy(&output.stdout).into_owned())
}

/// When a process started, as herdr-core records it: field 22 of its stat file on Linux.
fn start_of(pid: u32) -> u64 {
    if !cfg!(target_os = "linux") {
        return 1;
    }
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).expect("the process has a stat file");
    let after_name = stat.rsplit_once(") ").expect("the name ends in a parenthesis").1;
    after_name.split(' ').nth(19).and_then(|text| text.parse().ok()).expect("field 22 is a number")
}

fn answer(id: &str, file: &Path) -> String {
    format!("{id}\n{}\n", file.display())
}

fn no_transcript_yet(id: &str) -> String {
    format!("no transcript yet {id}\n")
}

#[test]
fn the_only_session_open_is_the_one_grok_is_in() {
    let scratch = Scratch::new();
    let grok = scratch.grok(GROK, &[]);
    scratch.open(&[(FIRST, grok.own)]);
    assert_eq!(scratch.asked(&grok), no_transcript_yet(FIRST));
    let file = scratch.written(FIRST);
    assert_eq!(scratch.asked(&grok), answer(FIRST, &file));
}

#[test]
fn the_size_of_the_context_is_told_once_grok_wrote_it() {
    let scratch = Scratch::new();
    let grok = scratch.grok(GROK, &[]);
    scratch.open(&[(FIRST, grok.own)]);
    let file = scratch.written(FIRST);
    let signals = file.with_file_name("signals.json");
    write(&signals, r#"{"turnCount":4,"contextTokensUsed":1354,"contextWindowTokens":128000}"#);
    assert_eq!(scratch.asked(&grok), answer(FIRST, &file) + "window 128000\n");
    for untold in [r#"{"contextWindowTokens":0}"#, r#"{"turnCount":4}"#, "{"] {
        write(&signals, untold);
        assert_eq!(scratch.asked(&grok), answer(FIRST, &file), "{untold}");
    }
}

#[test]
fn of_several_it_is_the_one_that_came_on_the_screen_last() {
    let scratch = Scratch::new();
    let grok = scratch.grok(GROK, &[]);
    let (pid, first) = (grok.own, scratch.written(FIRST));
    scratch.open(&[(FIRST, pid), (SECOND, pid)]);
    let mut log = vec![made(pid, FIRST), typed(pid, FIRST), made(pid, SECOND)];
    scratch.logged(&log);
    assert_eq!(scratch.asked(&grok), no_transcript_yet(SECOND));
    for back in [
        resumed(pid, FIRST, "focused_existing"),
        resumed(pid, FIRST, "succeeded"),
        on_screen(pid, FIRST, "session.load.done"),
        typed(pid, FIRST),
    ] {
        log.push(back);
        scratch.logged(&log);
        assert_eq!(scratch.asked(&grok), answer(FIRST, &first), "{log:?}");
        log.push(made(pid, SECOND));
        scratch.logged(&log);
        assert_eq!(scratch.asked(&grok), no_transcript_yet(SECOND));
    }
}

#[test]
fn what_did_not_come_on_the_screen_is_not_the_one() {
    let scratch = Scratch::new();
    let grok = scratch.grok(GROK, &[]);
    let pid = grok.own;
    scratch.written(FIRST);
    scratch.open(&[(FIRST, pid), (SECOND, pid)]);
    for elsewhere in [
        resumed(pid, FIRST, "failed"),
        on_screen(pid, FIRST, "session.resume.started"),
        on_screen(pid, FIRST, "turn.complete") + &on_screen(pid, FIRST, "prompt.drain"),
        made(pid, THIRD),
        made(pid + 1, FIRST),
        event("shell", pid, FIRST, "session.create.done", "{}"),
        "not json\n".to_string(),
    ] {
        scratch.logged(&[made(pid, FIRST), made(pid, SECOND), elsewhere.clone()]);
        assert_eq!(scratch.asked(&grok), no_transcript_yet(SECOND), "{elsewhere}");
    }
}

#[test]
fn several_the_log_does_not_tell_apart_are_not_told() {
    let scratch = Scratch::new();
    let grok = scratch.grok(GROK, &[]);
    scratch.written(FIRST);
    scratch.open(&[(FIRST, grok.own), (SECOND, grok.own)]);
    assert_eq!(scratch.asked(&grok), CANT_TELL);
    scratch.logged(&[made(grok.own, THIRD)]);
    assert_eq!(scratch.asked(&grok), CANT_TELL);
}

#[test]
fn what_the_log_tells_is_found_far_from_its_end() {
    let scratch = Scratch::new();
    let grok = scratch.grok(GROK, &[]);
    let file = scratch.written(FIRST);
    scratch.open(&[(FIRST, grok.own), (SECOND, grok.own)]);
    let after = on_screen(grok.own, SECOND, "turn.phase_transition").repeat(600);
    assert!(after.len() > 100_000);
    scratch.logged(&[made(grok.own, FIRST), after]);
    assert_eq!(scratch.asked(&grok), answer(FIRST, &file));
}

#[test]
fn a_session_of_another_process_is_not_its_own() {
    let scratch = Scratch::new();
    let grok = scratch.grok(GROK, &[]);
    assert_eq!(scratch.asked(&grok), CANT_TELL);
    scratch.written(FIRST);
    let start = start_of(grok.own);
    let mut entries = vec![entry(FIRST, grok.own + 1, start), entry("../notes", grok.own, start)];
    if cfg!(target_os = "linux") {
        entries.push(entry(FIRST, grok.own, start + 1));
    }
    for listed in entries {
        scratch.listed(std::slice::from_ref(&listed));
        assert_eq!(scratch.asked(&grok), CANT_TELL, "{listed}");
    }
}

#[test]
fn a_grok_another_program_started_is_the_one_asked_about() {
    let scratch = Scratch::new();
    let grok = scratch.grok(UNDER_ANOTHER, &[]);
    assert_ne!(grok.own, grok.child.id());
    let file = scratch.written(FIRST);
    scratch.open(&[(FIRST, grok.own), (SECOND, grok.own)]);
    scratch.logged(&[made(grok.own, SECOND), made(grok.own, FIRST)]);
    assert_eq!(scratch.asked(&grok), answer(FIRST, &file));
}

#[test]
fn a_home_of_its_own_is_where_the_session_is_looked_for() {
    let scratch = Scratch::new();
    let home = scratch.0.join("other home");
    let elsewhere = scratch.grok(GROK, &[("GROK_HOME", &home.to_string_lossy())]);
    let file = file_of(&home, FIRST);
    write(&file, LINE);
    write(&home.join("active_sessions.json"), &format!("[{}]", entry(FIRST, elsewhere.own, start_of(elsewhere.own))));
    assert_eq!(scratch.asked(&elsewhere), answer(FIRST, &file));
    let unnamed = scratch.grok(GROK, &[("GROK_HOME", "")]);
    let default = scratch.written(FIRST);
    scratch.open(&[(FIRST, unnamed.own)]);
    assert_eq!(scratch.asked(&unnamed), answer(FIRST, &default));
}

#[test]
fn what_is_not_a_regular_file_is_no_sessions() {
    let scratch = Scratch::new();
    let grok = scratch.grok(GROK, &[]);
    scratch.open(&[(FIRST, grok.own)]);
    let named = file_of(&scratch.home(), FIRST);
    fs::create_dir_all(&named).expect("a folder of the file's name is created");
    assert_eq!(scratch.asked(&grok), CANT_TELL);
    fs::remove_dir(&named).expect("the folder is removed");
    let outside = scratch.0.join("notes.jsonl");
    write(&outside, LINE);
    symlink(&outside, &named).expect("the symlink is created");
    assert_eq!(scratch.asked(&grok), CANT_TELL);
}

#[test]
fn follow_reads_the_file_the_answer_names() {
    let scratch = Scratch::new();
    let file = scratch.written(FIRST).to_string_lossy().into_owned();
    let (code, out) = run(&["follow", &scratch.home().join("sessions").to_string_lossy(), "0", "1000", &file, "0"], &[]);
    assert_eq!(code, 0);
    assert!(out.contains(LINE.trim()), "{out}");
}

#[test]
fn what_is_not_a_pid_is_refused() {
    for args in [&["grok-session"][..], &["grok-session", "0"], &["grok-session", "me"], &["grok-session", "4242", "a"]] {
        assert_eq!(run(args, &[]), (2, String::new()), "{args:?}");
    }
}
