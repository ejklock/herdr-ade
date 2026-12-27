//! Drives `codex-session` the way the plugin does: the pid of a terminal's Codex in, the session it is in out. The
//! records and the files are shaped as Codex 0.180.0 and herdr-core 0.1.23 wrote them for a real session; the process asked
//! about is a `sleep` that holds the files Codex would. Test design:
//!
//! | Case                       | Input                                                        | Asserts                        |
//! | the reported session       | a record of `codex resume <id>`, with and without the flag   | the id and its file            |
//! | the day of the folder      | the file in the day before, of and after the id's own time   | the file                       |
//! | the file is far            | the file two days from the id's own time                     | "can't tell"                   |
//! | not a session              | another command, another flag, an id that is no UUID         | "can't tell"                   |
//! | nothing reported           | the lock and the file of one session open                    | the id and its file            |
//! | no message yet             | the lock alone                                               | `no transcript yet <id>`       |
//! | after `/new`               | the locks of two sessions, the file of the first             | "can't tell"                   |
//! | a report beside two locks  | the same, with a record of the second session                | the second session             |
//! | a sub-agent at work        | the locks and files of the session and of its sub-agent      | the person's session           |
//! | a session goes on elsewhere | a file of a session's own second id                          | the session's id and that file |
//! | not its files              | a file read from another folder, no file at all              | "can't tell"                   |
//! | installed by npm           | a process with no session that started one with one, or two   | that one's session, "can't tell" |
//! | the title, two open        | the name of either, one both had, the folder alone, no title | that session, "can't tell"     |
//! | the title, none open       | a name one session had, one two had, one with no file        | that session, "can't tell"     |
//! | nothing to choose from     | "can't tell" with a folder of sessions there, and with none  | that folder and the open ids, nothing |
//! | the token                  | the record's token                                           | in no output                   |
//! | read back                  | the file answered, given to `follow`                         | its line                       |
#![cfg(unix)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
/// Made on 2026-12-27 at 15:27:41 UTC.
const SESSION: &str = "01a2b81d-5c86-76d0-8835-2b6d3c0e66c1";
const OTHER: &str = "01a2b81e-118f-7fb2-b968-3ddd00ff38e8";
const DAY: &str = "2026/12/27";
const TOKEN: &str = "never-print-this";
const CANT_TELL: &str = "can't tell\n";
const BY_A_PERSON: &str = r#""cli""#;
const BY_AN_AGENT: &str = r#"{"subagent":{"thread_spawn":{"depth":1}}}"#;

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-codex-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(fs::canonicalize(path).expect("the scratch folder has a path"))
    }

    /// A session's file in the folder of `day`, started as `source` says.
    fn session(&self, day: &str, id: &str, source: &str) -> PathBuf {
        let file = self.0.join(".codex/sessions").join(day).join(format!("rollout-2026-12-27T15-27-41-{id}.jsonl"));
        write(&file, &format!("{{\"type\":\"session_meta\",\"payload\":{{\"source\":{source}}}}}\n"));
        file
    }

    fn lock(&self, id: &str) -> PathBuf {
        let file = self.0.join(".codex/thread-writer-locks").join(format!("{id}.lock"));
        write(&file, "");
        file
    }

    /// Writes what `process` told the core of its session.
    fn told(&self, process: &Holder, argv: &[&str]) {
        let pid = process.0.id();
        let start = start_of(pid);
        let state = format!(
            r#"{{"terminals":{{"1":{{"resume":{{"token":"{TOKEN}","words":{{"{pid}":{{"record":{{"owner":{{"pid":{pid},"start":{start}}},"argv":{argv:?},"reported_cwd":"/work","gone_since":null}}}}}}}}}}}}}}"#
        );
        write(&self.0.join(".local/state/herdr-core/default/terminals.json"), &state);
    }

    /// The answer that tells no session: the folder to choose from, and the sessions the process has open.
    fn cant_tell(&self, open: &[&str]) -> String {
        let ids: String = open.iter().map(|id| format!("{id}\n")).collect();
        format!("{CANT_TELL}{}\n{ids}", self.0.join(".codex/sessions").display())
    }

    fn asked(&self, process: &Holder) -> String {
        self.asked_of(process, "")
    }

    /// Writes the names sessions were given, the oldest first.
    fn named(&self, names: &[(&str, &str)]) {
        let lines: String = names.iter().map(|(id, name)| format!("{{\"id\":\"{id}\",\"thread_name\":\"{name}\",\"updated_at\":\"x\"}}\n")).collect();
        write(&self.0.join(".codex/session_index.jsonl"), &lines);
    }

    fn asked_of(&self, process: &Holder, title: &str) -> String {
        let out = run(&["codex-session", &process.0.id().to_string(), title], &self.0);
        assert!(!out.contains(TOKEN));
        out
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A process that holds some files open until it goes out of scope.
struct Holder(Child);

impl Holder {
    fn of(files: &[&Path]) -> Self {
        let opened: String = files.iter().enumerate().map(|(index, file)| format!("exec {}<'{}'; ", index + 3, file.display())).collect();
        let mut child = Command::new("/bin/sh").args(["-c", &format!("{opened}echo; exec sleep 30")]).stdout(Stdio::piped()).spawn().expect("a shell starts");
        let mut ready = [0];
        std::io::Read::read_exact(child.stdout.as_mut().expect("its output is read"), &mut ready).expect("the files are open");
        Self(child)
    }
}

/// A process that started another, as npm's `node` starts Codex.
struct Launcher(Holder);

impl Launcher {
    fn of(files: &[&Path]) -> Self {
        let opened: String = files.iter().enumerate().map(|(index, file)| format!("exec {}<'{}'; ", index + 3, file.display())).collect();
        let started = format!("({opened}echo; exec sleep 30) & trap 'kill $!' TERM; wait");
        let mut child = Command::new("/bin/sh").args(["-c", &started]).stdout(Stdio::piped()).spawn().expect("a shell starts");
        let mut ready = [0];
        std::io::Read::read_exact(child.stdout.as_mut().expect("its output is read"), &mut ready).expect("the files are open");
        Self(Holder(child))
    }
}

impl Drop for Launcher {
    fn drop(&mut self) {
        let _ = Command::new("/bin/kill").arg(self.0.0.id().to_string()).status();
        let _ = self.0.0.wait();
    }
}

impl Drop for Holder {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn write(file: &Path, text: &str) {
    fs::create_dir_all(file.parent().expect("the file has a folder")).expect("its folder is created");
    fs::write(file, text).expect("the file is written");
}

fn run(args: &[&str], home: &Path) -> String {
    let output = Command::new(BIN).args(args).env_clear().env("HOME", home).output().expect("the binary starts");
    assert_eq!(output.status.code(), Some(0));
    String::from_utf8_lossy(&output.stdout).into_owned()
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

#[test]
fn codex_session_prints_the_session_codex_reported_to_the_core_and_its_file() {
    let scratch = Scratch::new();
    let file = scratch.session(DAY, SESSION, BY_A_PERSON);
    scratch.session(DAY, OTHER, BY_A_PERSON);
    let codex = Holder::of(&[]);
    for argv in [&["/opt/codex", "resume", SESSION, "--no-daemon"][..], &["/opt/codex", "resume", SESSION]] {
        scratch.told(&codex, argv);
        assert_eq!(scratch.asked(&codex), answer(SESSION, &file));
    }
}

#[test]
fn codex_session_finds_the_file_in_the_day_of_the_session_or_one_beside_it() {
    for day in ["2026/12/26", DAY, "2026/12/28"] {
        let scratch = Scratch::new();
        let file = scratch.session(day, SESSION, BY_A_PERSON);
        let codex = Holder::of(&[]);
        scratch.told(&codex, &["/opt/codex", "resume", SESSION]);
        assert_eq!(scratch.asked(&codex), answer(SESSION, &file), "day {day}");
    }
    let scratch = Scratch::new();
    scratch.session("2026/12/29", SESSION, BY_A_PERSON);
    let codex = Holder::of(&[]);
    scratch.told(&codex, &["/opt/codex", "resume", SESSION]);
    assert_eq!(scratch.asked(&codex), scratch.cant_tell(&[]));
}

#[test]
fn codex_session_cannot_tell_a_command_that_resumes_no_session() {
    let scratch = Scratch::new();
    scratch.session(DAY, SESSION, BY_A_PERSON);
    let codex = Holder::of(&[]);
    for argv in [&["/opt/codex"][..], &["/opt/codex", "exec", SESSION], &["/opt/codex", "resume", "last"], &["/opt/codex", "resume", SESSION, "--cd"]] {
        scratch.told(&codex, argv);
        assert_eq!(scratch.asked(&codex), scratch.cant_tell(&[]), "argv {argv:?}");
    }
}

#[test]
fn codex_session_reads_the_open_files_of_a_process_that_reported_nothing() {
    let scratch = Scratch::new();
    let (lock, file) = (scratch.lock(SESSION), scratch.session(DAY, SESSION, BY_A_PERSON));
    assert_eq!(scratch.asked(&Holder::of(&[&lock, &file])), answer(SESSION, &file));
    assert_eq!(scratch.asked(&Holder::of(&[&lock])), format!("no transcript yet {SESSION}\n"));
}

#[test]
fn codex_session_tells_two_open_sessions_apart_only_by_a_report() {
    let scratch = Scratch::new();
    let (first, second) = (scratch.lock(SESSION), scratch.lock(OTHER));
    let (old, new) = (scratch.session(DAY, SESSION, BY_A_PERSON), scratch.session(DAY, OTHER, BY_A_PERSON));
    let codex = Holder::of(&[&first, &old, &second]);
    assert_eq!(scratch.asked(&codex), scratch.cant_tell(&[SESSION, &format!("{OTHER} empty")]));
    scratch.told(&codex, &["/opt/codex", "resume", OTHER, "--no-daemon"]);
    assert_eq!(scratch.asked(&codex), answer(OTHER, &new));
}

#[test]
fn codex_session_leaves_out_the_sessions_of_sub_agents() {
    let scratch = Scratch::new();
    let (lock, agent_lock) = (scratch.lock(SESSION), scratch.lock(OTHER));
    let (file, agent) = (scratch.session(DAY, SESSION, BY_A_PERSON), scratch.session(DAY, OTHER, BY_AN_AGENT));
    assert_eq!(scratch.asked(&Holder::of(&[&agent_lock, &agent, &lock, &file])), answer(SESSION, &file));
}

#[test]
fn codex_session_takes_the_file_a_session_goes_on_in() {
    let scratch = Scratch::new();
    let file = scratch.session(DAY, &format!("{SESSION}_{OTHER}"), BY_A_PERSON);
    assert_eq!(scratch.asked(&Holder::of(&[&file])), answer(SESSION, &file));
}

#[test]
fn codex_session_cannot_tell_a_process_with_no_file_of_a_session() {
    let scratch = Scratch::new();
    let elsewhere = scratch.0.join(format!("rollout-2026-12-27T15-27-41-{SESSION}.jsonl"));
    write(&elsewhere, "{}\n");
    assert_eq!(scratch.asked(&Holder::of(&[])), CANT_TELL);
    assert_eq!(scratch.asked(&Holder::of(&[&elsewhere])), CANT_TELL);
}

#[test]
fn follow_reads_the_file_codex_session_tells() {
    let scratch = Scratch::new();
    let file = scratch.session(DAY, SESSION, BY_A_PERSON);
    let root = scratch.0.join(".codex/sessions");
    let out = run(&["follow", &root.to_string_lossy(), "0", "1000", &file.to_string_lossy(), "0"], &scratch.0);
    assert!(out.contains("session_meta"));
}

#[test]
fn codex_session_looks_in_the_process_npm_s_launcher_started() {
    let scratch = Scratch::new();
    let file = scratch.session(DAY, SESSION, BY_A_PERSON);
    let one = Launcher::of(&[&scratch.lock(SESSION), &file]);
    assert_eq!(scratch.asked(&one.0), format!("{SESSION}\n{}\n", file.display()));
    let two = Launcher::of(&[&scratch.lock(SESSION), &file, &scratch.lock(OTHER)]);
    assert_eq!(scratch.asked(&two.0), scratch.cant_tell(&[SESSION, &format!("{OTHER} empty")]));
}

#[test]
fn codex_session_tells_two_open_sessions_apart_by_the_name_in_the_title() {
    let scratch = Scratch::new();
    let (old, new) = (scratch.session(DAY, SESSION, BY_A_PERSON), scratch.session(DAY, OTHER, BY_A_PERSON));
    let codex = Holder::of(&[&scratch.lock(SESSION), &old, &scratch.lock(OTHER), &new]);
    scratch.named(&[(SESSION, "Fix it"), (OTHER, "Search"), (SESSION, "Both"), (OTHER, "Both"), (OTHER, "Named again")]);
    assert_eq!(scratch.asked_of(&codex, "Fix it | work"), answer(SESSION, &old));
    assert_eq!(scratch.asked_of(&codex, "Named again | work"), answer(OTHER, &new));
    for title in ["Both | work", "work", "", "Elsewhere | work"] {
        assert_eq!(scratch.asked_of(&codex, title), scratch.cant_tell(&[SESSION, OTHER]), "title {title}");
    }
}

#[test]
fn codex_session_finds_the_session_of_the_title_for_a_process_with_none_open() {
    let scratch = Scratch::new();
    let file = scratch.session(DAY, SESSION, BY_A_PERSON);
    let codex = Holder::of(&[]);
    scratch.named(&[(SESSION, "Fix it"), (OTHER, "Lost"), (SESSION, "Both"), (OTHER, "Both")]);
    assert_eq!(scratch.asked_of(&codex, "Fix it | work"), answer(SESSION, &file));
    for title in ["Both | work", "Lost | work", "work"] {
        assert_eq!(scratch.asked_of(&codex, title), scratch.cant_tell(&[]), "title {title}");
    }
}
