//! Drives `kimi-session` the way the plugin does: the pid of a terminal's Kimi in, the session it writes to out. The command
//! is the one Kimi Code 2.11.1 told herdr-core 0.1.23; the process asked about is the test's own, or a shell of its own where
//! its environment matters. Test design:
//!
//! | Case                     | Input                                                             | Asserts                    |
//! | the reported session     | `kimi -r <id>`; the program under another name                    | the id and its file        |
//! | another folder           | `KIMI_CODE_HOME` of the process                                   | the file below it          |
//! | no conversation yet      | no word for the pid, a null record                                | "can't tell"               |
//! | not a session            | no id, another flag, words after it, an id that is no UUID, a path | "can't tell"              |
//! | not a file               | no file of the id, a folder or a symlink of its name              | "can't tell"               |
//! | two files of one id      | the session below two folders                                     | "can't tell"               |
//! | read back                | the file answered, given to `follow`                              | its line                   |
//! | a path of another shape  | a sub-agent's file, one part more or less, another file name      | `follow` exits 2           |
//! | refused                  | 0, a word, none, two                                              | exit 2, nothing printed    |
#![cfg(unix)]

use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const SESSION: &str = "session_9c568138-1ca2-4f06-9f19-a8288e4425ed";
const FOLDER: &str = "wd_work_f9be197a95b0";
const LINE: &str = "{\"type\":\"metadata\",\"protocol_version\":\"1.5\",\"created_at\":1798421631431}\n";
const CANT_TELL: &str = "can't tell\n";

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-kimi-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(path)
    }

    fn sessions(&self) -> PathBuf {
        self.0.join(".kimi-code/sessions")
    }

    /// Writes the state of a core whose process `pid` told it `argv`; with none, the process took its command back.
    fn tells(&self, pid: u32, argv: Option<&[&str]>) {
        let record = argv.map_or_else(
            || "null".to_string(),
            |argv| format!(r#"{{"owner":{{"pid":{pid},"start":{}}},"argv":{argv:?},"reported_cwd":"/tmp/work","gone_since":null}}"#, start_of(pid)),
        );
        let state = format!(r#"{{"terminals":{{"1":{{"resume":{{"words":{{"{pid}":{{"record":{record}}}}}}}}}}}}}"#);
        write(&self.0.join(".local/state/herdr-core/default/terminals.json"), &state);
    }

    fn asked(&self, pid: u32) -> String {
        let (code, out) = run(&["kimi-session", &pid.to_string()], &self.0);
        assert_eq!(code, 0);
        out
    }

    /// What is answered for a process that told `argv`.
    fn answers(&self, argv: &[&str]) -> String {
        self.tells(own_pid(), Some(argv));
        self.asked(own_pid())
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A shell that waits, with a variable of its own.
struct Shell(Child);

impl Shell {
    fn with(name: &str, value: &Path) -> Self {
        let shell = Command::new("sh").args(["-c", "read line"]).env(name, value).stdin(Stdio::piped()).spawn().expect("sh starts");
        Self(shell)
    }
}

impl Drop for Shell {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn write(file: &Path, text: &str) {
    fs::create_dir_all(file.parent().expect("the file has a folder")).expect("its folder is created");
    fs::write(file, text).expect("the file is written");
}

/// The session's file below a folder of sessions, written.
fn session_in(sessions: &Path, folder: &str) -> PathBuf {
    let file = sessions.join(folder).join(SESSION).join("agents/main/wire.jsonl");
    write(&file, LINE);
    file
}

fn run(args: &[&str], home: &Path) -> (i32, String) {
    let output = Command::new(BIN).args(args).env_clear().env("HOME", home).output().expect("the binary starts");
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

fn answer(file: &Path) -> String {
    format!("{SESSION}\n{}\n", file.display())
}

#[test]
fn kimi_session_prints_the_session_kimi_told_the_core_and_its_file() {
    let scratch = Scratch::new();
    let file = session_in(&scratch.sessions(), FOLDER);
    fs::create_dir_all(scratch.sessions().join(".index-dirty").join(format!("{SESSION}.1798421631395"))).expect("another folder is made");
    for program in ["kimi", "/opt/kimi code/kimi"] {
        assert_eq!(scratch.answers(&[program, "-r", SESSION]), answer(&file), "{program}");
    }
}

#[test]
fn kimi_session_looks_in_the_folder_the_process_was_given() {
    let scratch = Scratch::new();
    let other = scratch.0.join("other kimi");
    session_in(&scratch.sessions(), FOLDER);
    let file = session_in(&other.join("sessions"), FOLDER);
    let shell = Shell::with("KIMI_CODE_HOME", &other);
    scratch.tells(shell.0.id(), Some(&["kimi", "-r", SESSION]));
    assert_eq!(scratch.asked(shell.0.id()), answer(&file));
}

#[test]
fn kimi_session_cannot_tell_before_a_conversation_or_from_other_words() {
    let scratch = Scratch::new();
    let file = session_in(&scratch.sessions(), FOLDER);
    assert_eq!(scratch.asked(own_pid()), CANT_TELL);
    scratch.tells(own_pid(), None);
    assert_eq!(scratch.asked(own_pid()), CANT_TELL);
    let path = file.to_string_lossy();
    let cases: [&[&str]; 7] = [
        &["kimi"],
        &["kimi", "-r"],
        &["kimi", "-c", SESSION],
        &["kimi", "-r", SESSION, "-y"],
        &["kimi", "-r", "session_../../else"],
        &["kimi", "-r", "9c568138-1ca2-4f06-9f19-a8288e4425ed"],
        &["kimi", "-r", &path],
    ];
    for argv in cases {
        assert_eq!(scratch.answers(argv), CANT_TELL, "{argv:?}");
    }
}

#[test]
fn kimi_session_cannot_tell_a_session_with_no_file_of_its_own() {
    let asked = |scratch: &Scratch| scratch.answers(&["kimi", "-r", SESSION]);
    let place = |scratch: &Scratch| scratch.sessions().join(FOLDER).join(SESSION).join("agents/main");
    let none = Scratch::new();
    assert_eq!(asked(&none), CANT_TELL);
    let folder = Scratch::new();
    fs::create_dir_all(place(&folder).join("wire.jsonl")).expect("a folder takes the file's name");
    assert_eq!(asked(&folder), CANT_TELL);
    let link = Scratch::new();
    write(&link.0.join("elsewhere.jsonl"), LINE);
    fs::create_dir_all(place(&link)).expect("its folder is made");
    symlink(link.0.join("elsewhere.jsonl"), place(&link).join("wire.jsonl")).expect("a link takes the file's name");
    assert_eq!(asked(&link), CANT_TELL);
    let two = Scratch::new();
    session_in(&two.sessions(), FOLDER);
    session_in(&two.sessions(), "wd_other_000000000000");
    assert_eq!(asked(&two), CANT_TELL);
}

#[test]
fn the_file_answered_is_one_follow_reads_and_no_other_name_is() {
    let scratch = Scratch::new();
    let file = session_in(&scratch.sessions(), FOLDER);
    let root = scratch.sessions().to_string_lossy().into_owned();
    let follow = |path: &Path| run(&["follow", &root, "0", "100000", &path.to_string_lossy(), "0"], &scratch.0);
    let (code, out) = follow(&file);
    assert_eq!(code, 0);
    assert!(out.contains("protocol_version"));
    let session = scratch.sessions().join(FOLDER).join(SESSION);
    let others = [
        session.join("agents/agent-0/wire.jsonl"),
        session.join("agents/main/tasks/wire.jsonl"),
        session.join("agents/main/other.jsonl"),
        session.join("main/wire.jsonl"),
        scratch.sessions().join(FOLDER).join("session_x/agents/main/wire.jsonl"),
    ];
    for other in others {
        write(&other, LINE);
        assert_eq!(follow(&other), (2, String::new()), "{}", other.display());
    }
}

#[test]
fn kimi_session_refuses_what_is_no_single_process() {
    let scratch = Scratch::new();
    let cases: [&[&str]; 4] = [&["kimi-session", "0"], &["kimi-session", "x"], &["kimi-session"], &["kimi-session", "1", "2"]];
    for args in cases {
        assert_eq!(run(args, &scratch.0), (2, String::new()), "{args:?}");
    }
}
