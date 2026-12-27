//! Drives `antigravity-session` the way the plugin does: the pid of a terminal's agy in, the conversation it is in out. The
//! files are laid out as Antigravity CLI 1.6.4 left them; a shell that holds them open stands in for agy. Test design:
//!
//! | Case                    | Input                                                              | Asserts                       |
//! | in a conversation       | its lock open; the transcript written, or not                      | its file; "no transcript yet" |
//! | the lock twice          | one lock open by two descriptors                                   | its file                      |
//! | in none                 | no lock open, one left on disk by an agy that ended                | in another, an empty one      |
//! | in a shared server      | no lock open; `--server`, or the setting that has agy use one      | "can't tell" alone            |
//! | the setting off         | `sharedServer` false, no JSON, no file                             | in another, an empty one      |
//! | in two                  | the locks of two open                                              | "can't tell" alone            |
//! | not a lock              | an id that is no UUID, another folder, another ending              | in another, an empty one      |
//! | an app folder elsewhere | the lock open below another folder than the home's                 | the file beside it            |
//! | not a file              | a symlink or a folder named `transcript_full.jsonl`                | "can't tell" alone            |
//! | read back               | the file answered, given to `follow`                               | its line                      |
//! | a path of another shape | the short transcript, one part more or less, an id that is no UUID | `follow` exits 2              |
//! | refused                 | 0, a word, none, two                                               | exit 2, nothing printed       |
#![cfg(unix)]

use std::fs;
use std::io::Read;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const FIRST: &str = "e36e0716-d396-4d37-bdd0-f3b31ccdfe92";
const SECOND: &str = "52d422c4-86a9-4f07-a31f-f8e96d3b607b";
const LINE: &str = "{\"step_index\":0,\"source\":\"USER_EXPLICIT\",\"type\":\"USER_INPUT\"}\n";
const CANT_TELL: &str = "can't tell\n";

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-antigravity-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(fs::canonicalize(path).expect("the scratch folder has a path"))
    }

    fn app(&self) -> PathBuf {
        self.0.join(".gemini/antigravity-cli")
    }

    fn lock(&self, id: &str) -> PathBuf {
        lock_in(&self.app(), id)
    }

    fn written(&self, id: &str) -> PathBuf {
        let file = transcript_in(&self.app(), id);
        write(&file, LINE);
        file
    }

    /// A process that holds the files open, started with one argument when there is one.
    fn agy(&self, files: &[&Path], argument: &str) -> Agy {
        let opened: String = files.iter().enumerate().map(|(index, file)| format!("exec {}<'{}'; ", index + 3, file.display())).collect();
        let mut command = Command::new("/bin/sh");
        command.args(["-c", &format!("{opened}echo; read line"), "agy", argument]).env_clear().env("HOME", &self.0);
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("a shell starts");
        let mut ready = [0];
        child.stdout.as_mut().expect("its output is read").read_exact(&mut ready).expect("the files are open");
        Agy(child)
    }

    /// The answer for a process in no conversation yet: the folder of them all, and that it went on to one with no message.
    fn in_none(&self) -> String {
        format!("{CANT_TELL}{}\nanother empty\n", self.app().join("brain").display())
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Agy(Child);

impl Drop for Agy {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn lock_in(app: &Path, id: &str) -> PathBuf {
    let lock = app.join("presence").join(format!("{id}.lock"));
    write(&lock, "");
    lock
}

fn transcript_in(app: &Path, id: &str) -> PathBuf {
    app.join("brain").join(id).join(".system_generated/logs/transcript_full.jsonl")
}

fn write(file: &Path, text: &str) {
    fs::create_dir_all(file.parent().expect("a file is in a folder")).expect("its folder is created");
    fs::write(file, text).expect("the file is written");
}

fn run(args: &[&str]) -> (i32, String) {
    let output = Command::new(BIN).args(args).output().expect("the helper runs");
    (output.status.code().expect("the helper exits"), String::from_utf8(output.stdout).expect("what it prints is text"))
}

fn asked(agy: &Agy) -> String {
    let (code, out) = run(&["antigravity-session", &agy.0.id().to_string()]);
    assert_eq!(code, 0);
    out
}

fn answer(id: &str, file: &Path) -> String {
    format!("{id}\n{}\n", file.display())
}

#[test]
fn the_conversation_whose_lock_is_open_is_told_with_its_file() {
    let scratch = Scratch::new();
    let (first, second) = (scratch.lock(FIRST), scratch.lock(SECOND));
    let file = scratch.written(FIRST);
    assert_eq!(asked(&scratch.agy(&[&first], "")), answer(FIRST, &file));
    assert_eq!(asked(&scratch.agy(&[&first, &first], "")), answer(FIRST, &file));
    assert_eq!(asked(&scratch.agy(&[&second], "")), format!("no transcript yet {SECOND}\n"));
}

#[test]
fn a_process_with_no_lock_open_is_in_a_conversation_with_no_message() {
    let scratch = Scratch::new();
    scratch.lock(FIRST);
    scratch.written(FIRST);
    assert_eq!(asked(&scratch.agy(&[], "")), scratch.in_none());
    for settings in [r#"{"sharedServer":false}"#, "{}", "not json"] {
        write(&scratch.app().join("settings.json"), settings);
        assert_eq!(asked(&scratch.agy(&[], "--continue")), scratch.in_none(), "{settings}");
    }
}

#[test]
fn a_conversation_a_shared_server_may_hold_is_not_told() {
    let scratch = Scratch::new();
    let lock = scratch.lock(FIRST);
    let file = scratch.written(FIRST);
    assert_eq!(asked(&scratch.agy(&[], "--server")), CANT_TELL);
    write(&scratch.app().join("settings.json"), r#"{"sharedServer":true}"#);
    assert_eq!(asked(&scratch.agy(&[], "")), CANT_TELL);
    assert_eq!(asked(&scratch.agy(&[&lock], "")), answer(FIRST, &file));
}

#[test]
fn one_of_two_conversations_is_not_guessed() {
    let scratch = Scratch::new();
    let (first, second) = (scratch.lock(FIRST), scratch.lock(SECOND));
    scratch.written(FIRST);
    assert_eq!(asked(&scratch.agy(&[&first, &second], "")), CANT_TELL);
}

#[test]
fn what_is_not_a_lock_of_a_conversation_tells_none() {
    let scratch = Scratch::new();
    let others = [scratch.lock("notes"), scratch.0.join("locks").join(format!("{FIRST}.lock")), scratch.app().join("presence").join(FIRST)];
    for other in &others {
        write(other, "");
        assert_eq!(asked(&scratch.agy(&[other], "")), scratch.in_none(), "{}", other.display());
    }
}

#[test]
fn the_file_is_looked_for_beside_the_lock() {
    let scratch = Scratch::new();
    let app = scratch.0.join("another place/app");
    let lock = lock_in(&app, FIRST);
    let file = transcript_in(&app, FIRST);
    write(&file, LINE);
    assert_eq!(asked(&scratch.agy(&[&lock], "")), answer(FIRST, &file));
}

#[test]
fn what_is_not_a_regular_file_is_no_transcript() {
    let scratch = Scratch::new();
    let agy = scratch.agy(&[&scratch.lock(FIRST)], "");
    let named = transcript_in(&scratch.app(), FIRST);
    fs::create_dir_all(&named).expect("a folder of the file's name is created");
    assert_eq!(asked(&agy), CANT_TELL);
    fs::remove_dir(&named).expect("the folder is removed");
    let outside = scratch.0.join("notes.jsonl");
    write(&outside, LINE);
    symlink(&outside, &named).expect("the symlink is created");
    assert_eq!(asked(&agy), CANT_TELL);
}

#[test]
fn follow_reads_the_file_the_answer_names_and_no_other_of_the_folder() {
    let scratch = Scratch::new();
    let file = scratch.written(FIRST);
    let root = scratch.app().join("brain");
    let follow = |file: &Path| run(&["follow", &root.to_string_lossy(), "0", "1000", &file.to_string_lossy(), "0"]);
    let (code, out) = follow(&file);
    assert_eq!(code, 0);
    assert!(out.contains(LINE.trim()), "{out}");
    let logs = file.parent().expect("the file is in a folder");
    let others = [
        logs.join("transcript.jsonl"),
        logs.join("chunks/transcript_full.jsonl"),
        root.join(FIRST).join("logs/transcript_full.jsonl"),
        root.join("notes/.system_generated/logs/transcript_full.jsonl"),
    ];
    for other in &others {
        write(other, LINE);
        assert_eq!(follow(other), (2, String::new()), "{}", other.display());
    }
}

#[test]
fn what_is_not_a_pid_is_refused() {
    for args in [&["antigravity-session"][..], &["antigravity-session", "0"], &["antigravity-session", "me"], &["antigravity-session", "4242", "a"]] {
        assert_eq!(run(args), (2, String::new()), "{args:?}");
    }
}
