//! Drives `copilot-session` the way the plugin does: the pid of a terminal's Copilot in, the session it is in out. The
//! records and the files are laid out as Copilot 1.0.129 and herdr-core 0.1.23 left them; a shell that waits stands in for
//! Copilot. Test design:
//!
//! | Case                    | Input                                                            | Asserts                        |
//! | told to the core        | a record that resumes one of three sessions held, flags after    | that one and its file          |
//! | told, no message        | a record of a session with no `events.jsonl`                     | "no transcript yet" and the id |
//! | told something else     | another program, another flag first, an id that is no UUID       | "can't tell"                   |
//! | a new screen            | nothing told, the bare title; one written session held, two empty | the empty one locked last     |
//! | a name in the title     | nothing told; three sessions held, two of them of one name       | the one of it; else "can't tell" |
//! | one session held        | nothing told; the session written, or not                        | its file; "no transcript yet"  |
//! | several, all written    | nothing told, no title                                           | "can't tell"                   |
//! | not this process's      | a lock of another pid; one older than the process                | "can't tell"                   |
//! | started by npm's `node` | the record, then the lock, of a process the one asked started    | its session                    |
//! | a home of its own       | `COPILOT_HOME`, and one that is empty                            | read there; `~/.copilot`       |
//! | not a file              | a symlink or a folder named `events.jsonl`                       | "can't tell"                   |
//! | read back               | the file answered, given to `follow`                             | its line                       |
//! | refused                 | 0, a word, none, three                                           | exit 2, nothing printed        |
#![cfg(unix)]

use std::fs;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const FIRST: &str = "0b6c3f52-51f1-4e0f-9a0e-7f2b5a1c9d01";
const SECOND: &str = "7d1f0c8a-2c5e-4b7d-8f3a-1e9b6c4d2a02";
const THIRD: &str = "c2a9e7b4-6d3f-4a1c-b5e8-0f7d3b9a6c03";
const LINE: &str = "{\"type\":\"session.start\"}\n";
const CANT_TELL: &str = "can't tell\n";
/// Waits until its input ends, after it told its own number.
const COPILOT: &str = "echo $$; read line";
/// Starts another, tells that one's number and waits, as npm's loader does.
const UNDER_NODE: &str = "exec 3<&0; /bin/sh -c 'read line' <&3 & echo $!; wait";

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-copilot-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(fs::canonicalize(path).expect("the scratch folder has a path"))
    }

    fn sessions(&self) -> PathBuf {
        self.0.join(".copilot/session-state")
    }

    /// A session with a message, below the default home.
    fn written(&self, id: &str) -> PathBuf {
        let file = self.sessions().join(id).join("events.jsonl");
        write(&file, LINE);
        file
    }

    /// The lock `pid` holds on a session, made `ago` before now.
    fn locked(&self, id: &str, pid: u32, ago: Duration) {
        let lock = self.sessions().join(id).join(format!("inuse.{pid}.lock"));
        write(&lock, &pid.to_string());
        let made = SystemTime::now().checked_sub(ago).expect("a time past 1970");
        fs::File::options().write(true).open(&lock).and_then(|file| file.set_modified(made)).expect("the lock's time is set");
    }

    /// Writes what the process `pid` told the core.
    fn told(&self, pid: u32, argv: &[&str]) {
        let start = start_of(pid);
        let record = format!(
            r#"{{"owner":{{"pid":{pid},"start":{start}}},"ancestors":[],"argv":{argv:?},"reported_cwd":"/work","owner_cwd":"/work","gone_since":null}}"#
        );
        let words = format!(r#"{{"{pid}":{{"time":1798340801,"offset":9121,"record":{record}}}}}"#);
        let core = format!(r#"{{"terminals":{{"1":{{"address":"t1","argv":["bash"],"resume":{{"user":"1000","words":{words}}}}}}}}}"#);
        write(&self.0.join(".local/state/herdr-core/default/terminals.json"), &core);
    }

    fn copilot(&self, script: &str, environment: &[(&str, &str)]) -> Copilot {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]).env_clear().env("HOME", &self.0).envs(environment.iter().copied());
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("a shell starts");
        let mut said = String::new();
        BufReader::new(child.stdout.as_mut().expect("its output is read")).read_line(&mut said).expect("the script runs");
        Copilot { own: said.trim().parse().expect("it told a number"), child }
    }

    /// Names a session as Copilot does, in the form YAML gives the name.
    fn named(&self, id: &str, name: &str) {
        let about = format!("id: {id}\nclient_name: github/cli\nname: {name}\nuser_named: false\n");
        write(&self.sessions().join(id).join("workspace.yaml"), &about);
    }

    fn asked(&self, copilot: &Copilot) -> String {
        self.titled(copilot, "")
    }

    fn titled(&self, copilot: &Copilot, title: &str) -> String {
        let (code, out) = run(&["copilot-session", &copilot.child.id().to_string(), title], &[("HOME", &self.0.to_string_lossy())]);
        assert_eq!(code, 0);
        out
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A process that ends when it goes out of scope, and the number of the one that is Copilot: its own or its child's.
struct Copilot {
    child: Child,
    own: u32,
}

impl Drop for Copilot {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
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

const NOW: Duration = Duration::ZERO;

#[test]
fn the_session_copilot_told_the_core_is_the_one_it_is_in() {
    let scratch = Scratch::new();
    let copilot = scratch.copilot(COPILOT, &[]);
    let file = scratch.written(FIRST);
    scratch.written(SECOND);
    for id in [FIRST, SECOND, THIRD] {
        scratch.locked(id, copilot.own, NOW);
    }
    scratch.told(copilot.own, &["copilot", &format!("--resume={FIRST}"), "--allow-all-tools", "--model", "gpt-5.4"]);
    assert_eq!(scratch.asked(&copilot), answer(FIRST, &file));
    scratch.told(copilot.own, &["copilot", &format!("--resume={THIRD}")]);
    assert_eq!(scratch.asked(&copilot), no_transcript_yet(THIRD));
}

#[test]
fn a_command_that_is_not_the_one_copilot_tells_names_no_session() {
    let scratch = Scratch::new();
    let copilot = scratch.copilot(COPILOT, &[]);
    scratch.written(FIRST);
    scratch.locked(FIRST, copilot.own, NOW);
    let (resume, other) = (format!("--resume={FIRST}"), format!("--resume=../{FIRST}"));
    let cases: [&[&str]; 6] =
        [&[], &["copilot"], &["claude", &resume], &["copilot", "--yolo", &resume], &["copilot", "--resume", FIRST], &["copilot", &other]];
    for argv in cases {
        scratch.told(copilot.own, argv);
        assert_eq!(scratch.asked(&copilot), CANT_TELL, "{argv:?}");
    }
}

#[test]
fn a_new_screen_is_the_empty_session_locked_last() {
    let scratch = Scratch::new();
    let copilot = scratch.copilot(COPILOT, &[]);
    scratch.written(FIRST);
    scratch.locked(SECOND, copilot.own, Duration::from_millis(500));
    scratch.locked(THIRD, copilot.own, Duration::from_millis(900));
    scratch.locked(FIRST, copilot.own, NOW);
    assert_eq!(scratch.titled(&copilot, "GitHub Copilot"), no_transcript_yet(SECOND));
}

#[test]
fn a_name_in_the_title_is_the_session_held_that_has_it() {
    let scratch = Scratch::new();
    let copilot = scratch.copilot(COPILOT, &[]);
    let file = scratch.written(FIRST);
    scratch.written(SECOND);
    for (id, name) in [(FIRST, "|-\n  Fix it\n  now - please"), (SECOND, "Search it"), (THIRD, "'Search it'")] {
        scratch.locked(id, copilot.own, NOW);
        scratch.named(id, name);
    }
    assert_eq!(scratch.titled(&copilot, "Fix it now - please - GitHub Copilot"), answer(FIRST, &file));
    for title in ["Search it - GitHub Copilot", "Fix it - GitHub Copilot", "Fix it now - please", ""] {
        assert_eq!(scratch.titled(&copilot, title), CANT_TELL, "{title}");
    }
}

#[test]
fn the_only_session_held_is_the_one_a_silent_copilot_is_in() {
    let scratch = Scratch::new();
    let copilot = scratch.copilot(COPILOT, &[]);
    assert_eq!(scratch.asked(&copilot), CANT_TELL);
    scratch.locked(FIRST, copilot.own, NOW);
    assert_eq!(scratch.asked(&copilot), no_transcript_yet(FIRST));
    let file = scratch.written(FIRST);
    assert_eq!(scratch.asked(&copilot), answer(FIRST, &file));
    scratch.written(SECOND);
    scratch.locked(SECOND, copilot.own, NOW);
    assert_eq!(scratch.asked(&copilot), CANT_TELL);
}

#[test]
fn a_lock_of_another_process_or_from_before_this_one_is_not_its_own() {
    let scratch = Scratch::new();
    let copilot = scratch.copilot(COPILOT, &[]);
    scratch.written(FIRST);
    scratch.locked(FIRST, copilot.own + 1, NOW);
    scratch.locked(SECOND, copilot.own, Duration::from_mins(1));
    assert_eq!(scratch.asked(&copilot), CANT_TELL);
}

#[test]
fn a_copilot_npm_installed_is_the_process_its_node_started() {
    let scratch = Scratch::new();
    let copilot = scratch.copilot(UNDER_NODE, &[]);
    assert_ne!(copilot.own, copilot.child.id());
    let file = scratch.written(FIRST);
    scratch.locked(SECOND, copilot.own, NOW);
    assert_eq!(scratch.asked(&copilot), no_transcript_yet(SECOND));
    scratch.told(copilot.own, &["copilot", &format!("--resume={FIRST}")]);
    assert_eq!(scratch.asked(&copilot), answer(FIRST, &file));
}

#[test]
fn a_home_of_its_own_is_where_the_session_is_looked_for() {
    let scratch = Scratch::new();
    let home = scratch.0.join("other home");
    let elsewhere = scratch.copilot(COPILOT, &[("COPILOT_HOME", &home.to_string_lossy())]);
    let file = home.join("session-state").join(FIRST).join("events.jsonl");
    write(&file, LINE);
    let resume = format!("--resume={FIRST}");
    scratch.told(elsewhere.own, &["copilot", &resume]);
    assert_eq!(scratch.asked(&elsewhere), answer(FIRST, &file));
    let unnamed = scratch.copilot(COPILOT, &[("COPILOT_HOME", "")]);
    let default = scratch.written(FIRST);
    scratch.told(unnamed.own, &["copilot", &resume]);
    assert_eq!(scratch.asked(&unnamed), answer(FIRST, &default));
}

#[test]
fn what_is_not_a_regular_file_is_no_sessions() {
    let scratch = Scratch::new();
    let copilot = scratch.copilot(COPILOT, &[]);
    let other = scratch.written(SECOND);
    let named = scratch.sessions().join(FIRST).join("events.jsonl");
    scratch.told(copilot.own, &["copilot", &format!("--resume={FIRST}")]);
    fs::create_dir_all(&named).expect("a folder of the file's name is created");
    assert_eq!(scratch.asked(&copilot), CANT_TELL);
    fs::remove_dir(&named).expect("the folder is removed");
    let outside = scratch.0.join("notes.jsonl");
    fs::copy(other, &outside).expect("a file outside is made");
    symlink(&outside, &named).expect("the symlink is created");
    assert_eq!(scratch.asked(&copilot), CANT_TELL);
}

#[test]
fn follow_reads_the_file_the_answer_names() {
    let scratch = Scratch::new();
    let file = scratch.written(FIRST).to_string_lossy().into_owned();
    let (code, out) = run(&["follow", &scratch.sessions().to_string_lossy(), "0", "1000", &file, "0"], &[]);
    assert_eq!(code, 0);
    assert!(out.contains(LINE.trim()), "{out}");
}

#[test]
fn what_is_not_a_pid_is_refused() {
    for args in [&["copilot-session"][..], &["copilot-session", "0"], &["copilot-session", "me"], &["copilot-session", "4242", "a", "b"]] {
        assert_eq!(run(args, &[]), (2, String::new()), "{args:?}");
    }
}
