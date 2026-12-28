//! Drives `command-code-session` the way the plugin does: the pid of a terminal's Command Code in, the session it is in out.
//! The files are laid out as Command Code 1.100.3 left them; a shell that waits stands in for it. Test design:
//!
//! | Case                  | Input                                                                 | Asserts                       |
//! | its own record        | the session written, and not written                                  | its file; "no transcript yet" |
//! | another session       | the record names another one, as after `/clear`                       | that one                      |
//! | two records           | one a process of the same number left, before and after its own        | its own                       |
//! | not this process's    | another pid; a record older than the process; one that is closing      | "can't tell"                  |
//! | not a record          | no folder; not JSON; an id that is no UUID; another name; over 8 KiB   | "can't tell"                  |
//! | started by another    | the record of a process the one asked started                         | its session                   |
//! | not a file            | a symlink or a folder named as the session's file                     | "can't tell"                  |
//! | beside the session    | its checkpoints, its details and a copy of an older format            | "no transcript yet"           |
//! | read back             | the file answered, given to `follow`                                  | its line                      |
//! | refused               | 0, a word, none, two                                                  | exit 2, nothing printed       |
#![cfg(unix)]

use std::fs;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const FIRST: &str = "ef513519-2a39-4ac5-b2d9-974e4495633f";
const SECOND: &str = "f1cc3c73-2960-4c5c-97a3-b438015b0c8c";
const RECORD: &str = "c72bcb4a-798e-43be-8c57-94bac8827a84";
const OTHER_RECORD: &str = "0b2f5bd1-7a55-4d0f-9d3c-1f3f9f0a6f11";
const LINE: &str = "{\"type\":\"session\",\"version\":3}\n";
const CANT_TELL: &str = "can't tell\n";
/// Waits until its input ends, after it told its own number.
const PROGRAM: &str = "echo $$; read line";
/// Starts another, tells that one's number and waits.
const UNDER_ANOTHER: &str = "exec 3<&0; /bin/sh -c 'read line' <&3 & echo $!; wait";

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-command-code-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(fs::canonicalize(path).expect("the scratch folder has a path"))
    }

    fn kept(&self, name: &str) -> PathBuf {
        self.0.join(".commandcode").join(name)
    }

    fn file_of(&self, id: &str) -> PathBuf {
        self.kept("projects").join("tmp-work").join(format!("{id}.jsonl"))
    }

    fn written(&self, id: &str) -> PathBuf {
        let file = self.file_of(id);
        write(&file, LINE);
        file
    }

    fn recorded(&self, name: &str, text: &str) {
        write(&self.kept("session-messages").join(format!("{name}.json")), text);
    }

    fn started(&self, script: &str) -> Program {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]).env_clear().env("HOME", &self.0);
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("a shell starts");
        let mut said = String::new();
        BufReader::new(child.stdout.as_mut().expect("its output is read")).read_line(&mut said).expect("the script runs");
        Program { own: said.trim().parse().expect("it told a number"), child }
    }

    fn asked(&self, program: &Program) -> String {
        let (code, out) = run(&["command-code-session", &program.child.id().to_string()], &[("HOME", &self.0.to_string_lossy())]);
        assert_eq!(code, 0);
        out
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A process that ends when it goes out of scope, and the number of the one that is Command Code: its own or its child's.
struct Program {
    child: Child,
    own: u32,
}

impl Drop for Program {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}

fn now() -> u64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).expect("the clock is past 1970");
    u64::try_from(since.as_millis()).expect("the time fits")
}

/// The record of a running process, as Command Code writes it anew every five seconds.
fn record(name: &str, pid: u32, started: u64, session: &str, closing: bool) -> String {
    format!(
        r#"{{"schema":1,"endpointId":"{name}","nonce":"5f64e619","pid":{pid},"startedAt":{started},"updatedAt":{started},"sessionId":"{session}","name":"Hi one.","host":"tui","version":"1.100.3","cwd":"/tmp/work","state":"idle","stateSince":{started},"inbound":"auto","messageable":true,"closing":{closing}}}"#
    )
}

fn write(file: &Path, text: &str) {
    fs::create_dir_all(file.parent().expect("the file has a folder")).expect("its folder is created");
    fs::write(file, text).expect("the file is written");
}

fn run(args: &[&str], environment: &[(&str, &str)]) -> (i32, String) {
    let output = Command::new(BIN).args(args).env_clear().envs(environment.iter().copied()).output().expect("the binary starts");
    (output.status.code().expect("the binary exits by itself"), String::from_utf8_lossy(&output.stdout).into_owned())
}

fn answer(id: &str, file: &Path) -> String {
    format!("{id}\n{}\n", file.display())
}

fn no_transcript_yet(id: &str) -> String {
    format!("no transcript yet {id}\n")
}

#[test]
fn the_record_of_the_process_names_its_session() {
    let scratch = Scratch::new();
    let program = scratch.started(PROGRAM);
    scratch.recorded(RECORD, &record(RECORD, program.own, now(), FIRST, false));
    assert_eq!(scratch.asked(&program), no_transcript_yet(FIRST));
    let file = scratch.written(FIRST);
    assert_eq!(scratch.asked(&program), answer(FIRST, &file));
    scratch.recorded(RECORD, &record(RECORD, program.own, now(), SECOND, false));
    assert_eq!(scratch.asked(&program), no_transcript_yet(SECOND));
}

#[test]
fn a_record_left_by_a_process_of_the_same_number_is_not_its_own() {
    let scratch = Scratch::new();
    let program = scratch.started(PROGRAM);
    let file = scratch.written(FIRST);
    let before = now() - 60_000;
    scratch.recorded(OTHER_RECORD, &record(OTHER_RECORD, program.own, before, SECOND, false));
    assert_eq!(scratch.asked(&program), CANT_TELL);
    scratch.recorded(RECORD, &record(RECORD, program.own, now(), FIRST, false));
    assert_eq!(scratch.asked(&program), answer(FIRST, &file));
}

#[test]
fn the_record_of_another_process_or_of_one_that_ends_is_not_told() {
    let scratch = Scratch::new();
    let program = scratch.started(PROGRAM);
    scratch.written(FIRST);
    for (pid, closing) in [(program.own + 1, false), (program.own, true)] {
        scratch.recorded(RECORD, &record(RECORD, pid, now(), FIRST, closing));
        assert_eq!(scratch.asked(&program), CANT_TELL, "{pid} {closing}");
    }
}

#[test]
fn what_is_no_record_is_not_read_as_one() {
    let scratch = Scratch::new();
    let program = scratch.started(PROGRAM);
    scratch.written(FIRST);
    assert_eq!(scratch.asked(&program), CANT_TELL);
    let good = record(RECORD, program.own, now(), FIRST, false);
    for text in ["not json".to_string(), record(RECORD, program.own, now(), "../notes", false), good.clone() + &" ".repeat(8192)] {
        scratch.recorded(RECORD, &text);
        assert_eq!(scratch.asked(&program), CANT_TELL, "{}", &text[..text.len().min(300)]);
    }
    fs::remove_file(scratch.kept("session-messages").join(format!("{RECORD}.json"))).expect("the record is removed");
    scratch.recorded(OTHER_RECORD, &good);
    assert_eq!(scratch.asked(&program), CANT_TELL);
}

#[test]
fn one_another_program_started_is_the_one_asked_about() {
    let scratch = Scratch::new();
    let program = scratch.started(UNDER_ANOTHER);
    assert_ne!(program.own, program.child.id());
    let file = scratch.written(FIRST);
    scratch.recorded(RECORD, &record(RECORD, program.own, now(), FIRST, false));
    assert_eq!(scratch.asked(&program), answer(FIRST, &file));
}

#[test]
fn what_is_not_a_regular_file_is_no_session() {
    let scratch = Scratch::new();
    let program = scratch.started(PROGRAM);
    scratch.recorded(RECORD, &record(RECORD, program.own, now(), FIRST, false));
    let named = scratch.file_of(FIRST);
    fs::create_dir_all(&named).expect("a folder of the file's name is created");
    assert_eq!(scratch.asked(&program), CANT_TELL);
    fs::remove_dir(&named).expect("the folder is removed");
    let outside = scratch.0.join("notes.jsonl");
    write(&outside, LINE);
    symlink(&outside, &named).expect("the symlink is created");
    assert_eq!(scratch.asked(&program), CANT_TELL);
}

#[test]
fn what_lies_beside_a_session_is_not_its_file() {
    let scratch = Scratch::new();
    let program = scratch.started(PROGRAM);
    scratch.recorded(RECORD, &record(RECORD, program.own, now(), FIRST, false));
    for beside in ["checkpoints.jsonl", "meta.json", "v2.bak"] {
        write(&scratch.file_of(FIRST).with_extension(beside), LINE);
    }
    assert_eq!(scratch.asked(&program), no_transcript_yet(FIRST));
}

#[test]
fn follow_reads_the_file_the_answer_names() {
    let scratch = Scratch::new();
    let file = scratch.written(FIRST).to_string_lossy().into_owned();
    let (code, out) = run(&["follow", &scratch.kept("projects").to_string_lossy(), "0", "1000", &file, "0"], &[]);
    assert_eq!(code, 0);
    assert!(out.contains(LINE.trim()), "{out}");
}

#[test]
fn what_is_not_a_pid_is_refused() {
    for args in [&["command-code-session"][..], &["command-code-session", "0"], &["command-code-session", "me"], &["command-code-session", "4242", "a"]] {
        let (code, out) = run(args, &[]);
        assert_eq!((code, out.as_str()), (2, ""), "{args:?}");
    }
}
