//! Drives `gemini-session` and `gemini-sessions` the way the plugin does: the pid of a terminal's Gemini in, the
//! conversation it is in out. The files are shaped as Gemini CLI 0.74.1 wrote them; the process asked about is a shell script
//! called `gemini`, as Gemini is one for `node`, and its files are timed by when it started. Test design:
//!
//! | Case                     | Input                                                          | Asserts                      |
//! | a new conversation       | one opened 8 s after the start                                 | its id and file              |
//! | not this process's       | one opened before the start, or more than half a minute after it    | "can't tell"                 |
//! | started twice over       | a `gemini` that started another, either one asked about        | the conversation             |
//! | `/clear`, `/new`         | each typed, with the next conversation just after              | the next one                 |
//! | `/clear` just typed      | no next conversation yet, or two at once                       | `empty`, the two, `another`  |
//! | another one's `/clear`   | typed in a process with another first conversation             | the first one                |
//! | `/resume`                | typed, then `/clear` after it                                  | `another`, the next one      |
//! | two terminals            | one started later, with its own conversation                   | each its own                 |
//! | a clear beside a start   | `/clear` in one terminal within half a minute of another     | each its own                 |
//! | one that ended           | a second conversation of the same minute, no process for it    | "can't tell"                 |
//! | removed while empty      | the file made again without its first line, or not yet         | its id by the log, `empty`   |
//! | two that fit both        | one conversation, then two, for two terminals                  | "can't tell" and their ids   |
//! | started by an id         | `--session-id`, `--resume` with one                            | that one                     |
//! | cleared, then resumed    | a `/clear` of the conversation before this process started     | that one                     |
//! | resumed the latest       | the mark of a resume now, of one long ago, none                | that one, "can't tell"       |
//! | another folder           | the registry names another one, or its mark disagrees          | "can't tell"                 |
//! | another home             | `GEMINI_CLI_HOME`                                              | the conversation there       |
//! | the log half written     | JSON cut short                                                 | "can't tell"                 |
//! | the list                 | ones of a person, of nobody, of a sub-agent, summed up         | the newest change first      |
//! | read back                | the file answered, given to `follow`                           | its line                     |
#![cfg(unix)]

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const FIRST: &str = "935aa051-68a5-4560-b369-8f29b7019de1";
const SECOND: &str = "cc1d4e3b-8ccb-489a-b9bc-666eb8d804bd";
/// What a person wrote in a conversation, as its line.
const HELLO: &str = "{\"id\":\"x\",\"timestamp\":\"2026-12-27T16:25:05.625Z\",\"type\":\"user\",\"content\":[{\"text\":\"Hello\"}]}\n";
const NONE: &[&str] = &["none empty"];
const THIRD: &str = "ae57e46f-7dce-43a5-a584-b8475af42ca2";

fn now() -> u64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).expect("the clock is past 1970");
    u64::try_from(since.as_millis()).expect("the time fits")
}

/// A time as Gemini writes it, asked from `date` so the helper's own arithmetic is not what checks it.
fn written(at: u64) -> String {
    let seconds = (at / 1000).to_string();
    let format = "+%Y-%m-%dT%H:%M:%S";
    let argument = if cfg!(target_os = "macos") { vec!["-u", "-r", &seconds, format] } else { vec!["-u", "-d", "@", format] };
    let argument: Vec<String> = argument.into_iter().map(|part| if part == "@" { format!("@{seconds}") } else { part.to_string() }).collect();
    let output = Command::new("date").args(argument).output().expect("date runs");
    format!("{}.{:03}Z", String::from_utf8_lossy(&output.stdout).trim(), at % 1000)
}

struct Scratch(PathBuf);

impl Scratch {
    /// A home where Gemini ran in the folder `work`.
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-gemini-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(path.join("work")).expect("the scratch folder is created under the temp folder");
        let scratch = Self(fs::canonicalize(path).expect("the scratch folder has a path"));
        let work = scratch.work();
        write(&scratch.0.join(".gemini/projects.json"), &format!("{{\"projects\":{{\"{}\":\"work-1\"}}}}", work.display()));
        write(&scratch.kept().join("work-1/.project_root"), &work.display().to_string());
        scratch
    }

    fn work(&self) -> PathBuf {
        self.0.join("work")
    }

    fn kept(&self) -> PathBuf {
        self.0.join(".gemini/tmp")
    }

    /// A conversation opened at `opened`, with `lines` after its first.
    fn conversation(&self, id: &str, opened: u64, lines: &str) -> PathBuf {
        let time = written(opened);
        let file = self.kept().join(format!("work-1/chats/session-{}-{}.jsonl", time[..16].replace(':', "-"), &id[..8]));
        let first = format!("{{\"sessionId\":\"{id}\",\"projectHash\":\"f9\",\"startTime\":\"{time}\",\"lastUpdated\":\"{time}\",\"kind\":\"main\"}}\n");
        write(&file, &format!("{first}{lines}"));
        file
    }

    /// Writes what was typed: the first conversation of its process, the text and when.
    fn typed(&self, entries: &[(&str, &str, u64)]) {
        let entry = |(id, text, at): &(&str, &str, u64)| format!("{{\"sessionId\":\"{id}\",\"messageId\":0,\"type\":\"user\",\"message\":\"{text}\",\"timestamp\":\"{}\"}}", written(*at));
        write(&self.kept().join("work-1/logs.json"), &format!("[{}]", entries.iter().map(entry).collect::<Vec<_>>().join(",")));
    }

    fn gemini(&self, arguments: &[&str]) -> Gemini {
        self.started("echo; read line", arguments, &[])
    }

    fn started(&self, script: &str, arguments: &[&str], environment: &[(&str, &Path)]) -> Gemini {
        let program = self.0.join("bin/gemini");
        write(&program, &format!("{script}\n"));
        let mut command = Command::new("/bin/sh");
        command.arg(&program).args(arguments).current_dir(self.work()).env_clear().env("HOME", &self.0).envs(environment.iter().copied());
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("a shell starts");
        child.stdout.as_mut().expect("its output is read").read_exact(&mut [0]).expect("the script runs");
        Gemini { child, at: now() }
    }

    /// The answer that tells no conversation: the folder to choose from, and the ones that fit.
    fn cant_tell(&self, among: &[&str]) -> String {
        let among: String = among.iter().map(|id| format!("{id}\n")).collect();
        format!("can't tell\n{}\n{among}", self.kept().display())
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A process that ends when it goes out of scope, and about when it started.
struct Gemini {
    child: Child,
    at: u64,
}

impl Gemini {
    fn asked(&self) -> String {
        asked(self.child.id())
    }
}

impl Drop for Gemini {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}

fn write(file: &Path, text: &str) {
    fs::create_dir_all(file.parent().expect("the file has a folder")).expect("its folder is created");
    fs::write(file, text).expect("the file is written");
}

fn run(args: &[&str]) -> String {
    let output = Command::new(BIN).args(args).env_clear().output().expect("the binary starts");
    assert_eq!(output.status.code(), Some(0), "{}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8_lossy(&output.stdout).into_owned()
}

fn asked(pid: u32) -> String {
    run(&["gemini-session", &pid.to_string()])
}

fn answer(id: &str, file: &Path) -> String {
    format!("{id}\n{}\n", file.display())
}

#[test]
fn the_one_conversation_opened_just_after_the_start_is_the_processs() {
    let scratch = Scratch::new();
    let gemini = scratch.gemini(&["-m", "gemini-2.5-pro"]);
    assert_eq!(gemini.asked(), scratch.cant_tell(NONE));
    let file = scratch.conversation(FIRST, gemini.at + 8000, "");
    scratch.conversation(SECOND, gemini.at - 5000, "");
    scratch.conversation(THIRD, gemini.at + 32_000, "");
    assert_eq!(gemini.asked(), answer(FIRST, &file));
    let line = run(&["follow", scratch.kept().to_str().expect("a plain path"), "0", "10000", file.to_str().expect("a plain path"), "0"]);
    assert!(line.contains(FIRST), "{line}");
}

#[test]
fn a_conversation_opened_before_the_start_or_long_after_it_is_another_ones() {
    let scratch = Scratch::new();
    let gemini = scratch.gemini(&[]);
    scratch.conversation(SECOND, gemini.at - 5000, "");
    scratch.conversation(THIRD, gemini.at + 32_000, "");
    assert_eq!(gemini.asked(), scratch.cant_tell(NONE));
}

#[test]
fn a_gemini_that_started_itself_again_is_one_process() {
    let scratch = Scratch::new();
    let again = "if [ \"$1\" = again ]; then echo; read line; exit; fi; /bin/sh \"$0\" again <&0 & echo $!; wait";
    let gemini = scratch.started(&format!("exec 3<&0; {}", again.replace("<&0", "<&3")), &[], &[]);
    let file = scratch.conversation(FIRST, gemini.at + 100, "");
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(gemini.asked(), answer(FIRST, &file));
    let children = Command::new("pgrep").args(["-P", &gemini.child.id().to_string()]).output().expect("pgrep runs");
    let child = String::from_utf8_lossy(&children.stdout).lines().next().and_then(|pid| pid.parse().ok()).expect("it started another");
    assert_eq!(asked(child), answer(FIRST, &file));
}

#[test]
fn a_clear_goes_on_to_the_conversation_opened_just_after_it() {
    for command in ["/clear", "/new"] {
        let scratch = Scratch::new();
        let gemini = scratch.gemini(&[]);
        let first = scratch.conversation(FIRST, gemini.at + 100, "");
        scratch.typed(&[(FIRST, "Hello /clear", gemini.at + 2000)]);
        assert_eq!(gemini.asked(), answer(FIRST, &first));
        scratch.typed(&[(FIRST, "Hello", gemini.at + 2000), (FIRST, command, gemini.at + 10_000), (FIRST, "Go on", gemini.at + 12_000)]);
        assert_eq!(gemini.asked(), scratch.cant_tell(NONE), "{command}");
        let second = scratch.conversation(SECOND, gemini.at + 10_160, "");
        assert_eq!(gemini.asked(), answer(SECOND, &second), "{command}");
        scratch.conversation(THIRD, gemini.at + 11_000, "");
        let another = format!("another {}", gemini.at + 10_000);
        assert_eq!(gemini.asked(), scratch.cant_tell(&[THIRD, &another, SECOND]), "{command}");
    }
}

#[test]
fn a_clear_typed_in_another_process_changes_nothing() {
    let scratch = Scratch::new();
    let gemini = scratch.gemini(&[]);
    let first = scratch.conversation(FIRST, gemini.at + 100, "");
    scratch.conversation(SECOND, gemini.at + 10_160, "");
    scratch.typed(&[(THIRD, "/clear", gemini.at + 10_000)]);
    assert_eq!(gemini.asked(), answer(FIRST, &first));
}

#[test]
fn a_conversation_picked_in_the_terminal_is_not_told_until_the_next_clear() {
    let scratch = Scratch::new();
    let gemini = scratch.gemini(&[]);
    scratch.conversation(FIRST, gemini.at + 100, "");
    scratch.typed(&[(FIRST, "/resume", gemini.at + 1000)]);
    assert_eq!(gemini.asked(), scratch.cant_tell(&[&format!("another {}", gemini.at + 1000)]));
    let second = scratch.conversation(SECOND, gemini.at + 10_160, "");
    scratch.typed(&[(FIRST, "/resume", gemini.at + 1000), (FIRST, "/clear", gemini.at + 10_000)]);
    assert_eq!(gemini.asked(), answer(SECOND, &second));
}

#[test]
fn two_terminals_of_a_folder_are_told_apart_by_what_only_one_can_have() {
    let scratch = Scratch::new();
    let one = scratch.gemini(&[]);
    std::thread::sleep(Duration::from_millis(2500));
    let first = scratch.conversation(FIRST, one.at + 500, "");
    let other = scratch.gemini(&[]);
    assert_eq!((one.asked(), other.asked()), (answer(FIRST, &first), scratch.cant_tell(NONE)));
    let second = scratch.conversation(SECOND, other.at + 500, "");
    assert_eq!((one.asked(), other.asked()), (answer(FIRST, &first), answer(SECOND, &second)));
    drop(other);
    assert_eq!(one.asked(), scratch.cant_tell(&[&format!("{FIRST} empty"), &format!("{SECOND} empty")]), "the second is of no process that runs");
    scratch.conversation(SECOND, one.at + 3000, HELLO);
    assert_eq!(one.asked(), scratch.cant_tell(&[FIRST, SECOND]));
}

#[test]
fn a_clear_beside_a_terminal_just_opened_is_not_that_terminals_conversation() {
    let scratch = Scratch::new();
    let one = scratch.gemini(&[]);
    std::thread::sleep(Duration::from_millis(2500));
    let other = scratch.gemini(&[]);
    scratch.conversation(FIRST, one.at + 500, "");
    let cleared = scratch.conversation(THIRD, other.at + 20_160, "");
    let second = scratch.conversation(SECOND, other.at + 500, "");
    scratch.typed(&[(FIRST, "/clear", other.at + 20_000)]);
    assert_eq!((one.asked(), other.asked()), (answer(THIRD, &cleared), answer(SECOND, &second)));
}

/// A Gemini that starts removes a conversation nobody wrote in, and the first message makes its file again without the line
/// that tells its id and its time.
#[test]
fn a_conversation_removed_while_empty_is_told_again_once_someone_writes_in_it() {
    let scratch = Scratch::new();
    let one = scratch.gemini(&[]);
    let made_again = |id: &str| {
        let file = scratch.conversation(id, one.at, "");
        write(&file, HELLO);
        file
    };
    scratch.typed(&[(SECOND, "Hi", one.at + 40_000), (FIRST, "Hello", one.at + 50_000)]);
    let first = made_again(FIRST);
    assert_eq!(one.asked(), answer(FIRST, &first), "the log completes the id");
    scratch.typed(&[(FIRST, "Hello", one.at + 5000), (FIRST, "/clear", one.at + 100_000)]);
    assert_eq!(one.asked(), scratch.cant_tell(NONE), "what /clear opened was removed");
    scratch.typed(&[]);
    let half = scratch.conversation(FIRST, one.at, "");
    write(&half, "{\"sessionId\":\"935a");
    assert_eq!(one.asked(), scratch.cant_tell(NONE), "a first line that is being written");
}

#[test]
fn two_terminals_that_may_share_a_conversation_are_told_only_which_fit() {
    let scratch = Scratch::new();
    let one = scratch.gemini(&[]);
    let other = scratch.gemini(&[]);
    scratch.conversation(SECOND, other.at + 5000, "");
    let empty = format!("{SECOND} empty");
    assert_eq!((one.asked(), other.asked()), (scratch.cant_tell(&[&empty]), scratch.cant_tell(&[&empty])));
    write(&scratch.conversation(FIRST, one.at, ""), HELLO);
    scratch.typed(&[(FIRST, "Hello", one.at + 9000)]);
    assert_eq!((one.asked(), other.asked()), (scratch.cant_tell(&[FIRST, SECOND]), scratch.cant_tell(&[FIRST, SECOND])));
}

#[test]
fn a_process_started_with_an_id_is_in_that_conversation() {
    for arguments in [["--session-id", FIRST], ["--resume", FIRST]] {
        let scratch = Scratch::new();
        let gemini = scratch.gemini(&arguments);
        let first = scratch.conversation(FIRST, gemini.at - 500_000, "");
        scratch.conversation(SECOND, gemini.at + 100, "");
        assert_eq!(gemini.asked(), answer(FIRST, &first), "{arguments:?}");
    }
}

#[test]
fn a_clear_from_before_a_conversation_was_resumed_is_not_this_processs() {
    let scratch = Scratch::new();
    let older = scratch.gemini(&[]);
    std::thread::sleep(Duration::from_millis(2500));
    let gemini = scratch.gemini(&["--resume", FIRST]);
    let first = scratch.conversation(FIRST, older.at - 90_000, "");
    scratch.typed(&[(FIRST, "/clear", older.at + 100)]);
    assert_eq!(gemini.asked(), answer(FIRST, &first));
}

#[test]
fn a_process_that_resumed_the_latest_is_in_the_one_resumed_then() {
    let scratch = Scratch::new();
    let gemini = scratch.gemini(&["--resume", "latest"]);
    let set = |at: u64| format!("{{\"$set\":{{\"lastUpdated\":\"{}\"}}}}\n", written(at));
    let mark = |id: &str| format!("{{\"$set\":{{\"sessionId\":\"{id}\"}}}}\n");
    let long_ago = format!("{}{}{}{}", set(gemini.at - 90_000), mark(FIRST), set(gemini.at - 80_000), set(gemini.at + 9000));
    scratch.conversation(FIRST, gemini.at - 100_000, &long_ago);
    assert_eq!(gemini.asked(), scratch.cant_tell(&[]));
    for after in [String::new(), set(gemini.at + 8000), format!("{{\"$patch\":{{}}}}\n{}", set(gemini.at + 70_000))] {
        let second = scratch.conversation(SECOND, gemini.at - 200_000, &format!("{}{}{after}", set(gemini.at - 150_000), mark(SECOND)));
        assert_eq!(gemini.asked(), answer(SECOND, &second), "{after}");
    }
}

#[test]
fn a_folder_gemini_does_not_know_has_no_conversation() {
    for (file, text) in [(".gemini/projects.json", "{\"projects\":{\"/elsewhere\":\"work-1\"}}"), (".gemini/tmp/work-1/.project_root", "/elsewhere")] {
        let scratch = Scratch::new();
        let gemini = scratch.gemini(&[]);
        scratch.conversation(FIRST, gemini.at + 100, "");
        write(&scratch.0.join(file), text);
        assert_eq!(gemini.asked(), scratch.cant_tell(&[]), "{file}");
    }
}

#[test]
fn a_home_of_its_own_is_where_the_conversation_is_looked_for() {
    let scratch = Scratch::new();
    let elsewhere = Scratch::new();
    let gemini = elsewhere.started("echo; read line", &[], &[("GEMINI_CLI_HOME", &elsewhere.0), ("HOME", &scratch.0)]);
    let file = elsewhere.conversation(FIRST, gemini.at + 100, "");
    assert_eq!(gemini.asked(), answer(FIRST, &file));
}

#[test]
fn a_log_that_is_being_written_tells_nothing() {
    let scratch = Scratch::new();
    let gemini = scratch.gemini(&[]);
    scratch.conversation(FIRST, gemini.at + 100, "");
    write(&scratch.kept().join("work-1/logs.json"), "[{\"sessionId\":");
    assert_eq!(gemini.asked(), scratch.cant_tell(&[]));
}

#[test]
fn the_list_holds_what_people_wrote_in_the_newest_change_first() {
    let scratch = Scratch::new();
    let said = |text: &str| format!("{{\"id\":\"x\",\"timestamp\":\"t\",\"type\":\"user\",\"content\":[{{\"text\":\"{text}\"}}]}}\n");
    let result = "{\"id\":\"y\",\"type\":\"user\",\"content\":[{\"functionResponse\":{\"name\":\"glob\"}}]}\n";
    let context = said("<session_context>\\nThis is the Gemini CLI.");
    let at = now();
    let older = scratch.conversation(FIRST, at - 9000, &format!("{context}{}{result}", said("Fix it")));
    let newer = scratch.conversation(SECOND, at - 8000, &format!("{context}{}{{\"$set\":{{\"summary\":\"Fix the build\"}}}}\n", said("Then test")));
    scratch.conversation(THIRD, at - 7000, &context);
    write(&scratch.kept().join(format!("work-1/chats/{FIRST}/{THIRD}.jsonl")), &said("Of a sub-agent"));
    let changed = |file: &Path, ago: u64| {
        let time = SystemTime::now() - Duration::from_secs(ago);
        fs::File::options().write(true).open(file).and_then(|file| file.set_modified(time)).expect("its time is set");
    };
    changed(&older, 60);
    changed(&newer, 30);
    let list = |most: &str| run(&["gemini-sessions", scratch.kept().to_str().expect("a plain path"), scratch.work().to_str().expect("a plain path"), most]);
    let lines: Vec<serde_json::Value> = list("10").lines().map(|line| serde_json::from_str(line).expect("each line is JSON")).collect();
    let told: Vec<_> = lines.iter().map(|line| (line["id"].as_str(), line["title"].as_str(), line["asked"].as_str(), line["file"].as_str())).collect();
    assert_eq!(told, [(Some(SECOND), Some("Fix the build"), Some("Then test"), newer.to_str()), (Some(FIRST), None, Some("Fix it"), older.to_str())]);
    assert_eq!(list("1").lines().count(), 1);
}
