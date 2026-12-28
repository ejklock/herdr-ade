//! Drives the three goose commands the way the plugin does, on a database with the tables goose 1.64.0 writes. The process
//! asked about is a child of the test in a folder of its own, started with the environment and arguments of the case. Test
//! design:
//!
//! | Case                    | Input                                                              | Asserts                          |
//! | a new session           | one of the folder from the process's start                          | its id and the database          |
//! | not of the process      | before the start, long after it, another folder, a sub-agent's      | "can't tell" and the database    |
//! | two at once             | two of the folder within the same seconds                           | "can't tell" and both            |
//! | another goose           | one the log of another start tells, before and after                | still its own                    |
//! | `/new`                  | one more of the folder that no start tells                          | "newer", then the newest first   |
//! | resumed                 | by id, by name, of a file; a name two have; the latest              | that one; "can't tell"           |
//! | a copy                  | `--fork` of one named                                               | the new one                      |
//! | where the database is   | `GOOSE_PATH_ROOT`, `XDG_DATA_HOME`; a relative root; no file        | read there; "can't tell" alone   |
//! | another schema          | an older one, a column gone, not a database                         | "unknown schema"                 |
//! | the latest messages     | tail:2 of four                                                      | the two, oldest first, and more  |
//! | the budget              | a budget the newest message crosses                                 | that message alone, and more     |
//! | earlier ones            | before the oldest given                                             | the ones before it               |
//! | a message while it waits | a new row of the session, one of another                           | that row only                    |
//! | nothing new             | the last message as it was                                          | nothing after the wait           |
//! | cleared                 | the messages removed, with and without a new one                    | a reset                          |
//! | the list                | of a folder, given through a link; at most so many                  | newest first, title, last asked  |
//! | the file                | the database's bytes before and after                               | the same                         |
//! | refused arguments       | relative path, session id of another shape, positions               | exit 2, nothing printed          |
#![cfg(target_os = "linux")]

use rusqlite::{Connection, params};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const CANT_TELL: &str = "can't tell\n";
const SCHEMA: &str = "
  CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
  INSERT INTO schema_version (version) VALUES (17), (18);
  CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', session_type TEXT NOT NULL DEFAULT 'user',
    working_dir TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    system_prompt_override TEXT);
  CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT, session_id TEXT NOT NULL, role TEXT NOT NULL,
    content_json TEXT NOT NULL, created_timestamp INTEGER NOT NULL, metadata_json TEXT);
  CREATE INDEX idx_messages_session ON messages(session_id);
";
const SHOWN: &str = r#"{"userVisible":true,"agentVisible":true}"#;
const HIDDEN: &str = r#"{"userVisible":false,"agentVisible":true}"#;

fn now() -> i64 {
    i64::try_from(SystemTime::now().duration_since(UNIX_EPOCH).expect("the clock is past 1970").as_secs()).expect("it fits")
}

/// A home with goose's database, open for writing as goose holds it, and the folder its processes are started in.
struct Home {
    path: PathBuf,
    work: PathBuf,
    database: PathBuf,
    db: Connection,
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

impl Home {
    fn new() -> Self {
        Self::at(".local/share/goose/sessions/sessions.db")
    }

    fn at(relative: &str) -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let made = std::env::temp_dir().join(format!("reader-helper-goose-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(made.join("work")).expect("the scratch folder is created");
        let path = fs::canonicalize(&made).expect("it is there");
        let database = path.join(relative);
        fs::create_dir_all(database.parent().expect("the database has a folder")).expect("its folder is created");
        let db = Connection::open(&database).expect("the database is created");
        db.pragma_update(None, "journal_mode", "wal").expect("the journal is a WAL, as goose's");
        db.execute_batch(SCHEMA).expect("the tables are created");
        Self { work: path.join("work"), path, database, db }
    }

    fn row(&self, id: &str, name: &str, kind: &str, folder: &Path, times: (i64, i64)) -> &Self {
        let row = params![id, name, kind, folder.to_string_lossy(), times.0, times.1];
        let sql = "INSERT INTO sessions VALUES (?1, ?2, ?3, ?4, datetime(?5, 'unixepoch'), datetime(?6, 'unixepoch'), 'x')";
        self.db.execute(sql, row).expect("a session is written");
        self
    }

    /// A session of the folder, made at a time and not changed since.
    fn session(&self, id: &str, made: i64) -> &Self {
        self.row(id, "CLI Session", "user", &self.work, (made, made))
    }

    /// The log of a goose started at a time, as its first lines are.
    fn started(&self, at: i64, kind: &str) -> &Self {
        let day = self.path.join(".local/state/goose/logs/cli/2026-12-28");
        fs::create_dir_all(&day).expect("the log's folder is created");
        let time: String = self.db.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%S', ?1, 'unixepoch')", [at], |row| row.get(0)).expect("a time");
        let line = |message: &str, more: &str| format!("{{\"timestamp\":\"{time}.739010Z\",\"level\":\"INFO\",\"fields\":{{\"message\":\"{message}\"{more}}}}}\n");
        let text = line("CLI command executed", ",\"command\":\"session\"") + &line("Session started", &format!(",\"session_type\":\"{kind}\",\"interactive\":true"));
        fs::write(day.join(format!("{at}.log")), text).expect("the log is written");
        self
    }

    fn message(&self, session: &str, role: &str, content: &str, metadata: &str) -> i64 {
        let row = params![session, role, content, metadata];
        self.db.execute("INSERT INTO messages (message_id, session_id, role, content_json, created_timestamp, metadata_json) VALUES ('m', ?1, ?2, ?3, 7, ?4)", row).expect("a message is written");
        self.db.last_insert_rowid()
    }

    fn says(&self, session: &str, text: &str) -> i64 {
        self.message(session, "user", &format!("[{{\"type\":\"text\",\"text\":\"{text}\"}}]"), SHOWN)
    }

    fn with(&self, variables: &[(&str, &str)], arguments: &[&str]) -> Goose {
        Goose::start(&self.work, variables, arguments)
    }

    fn goose(&self, arguments: &[&str]) -> Goose {
        self.with(&[("HOME", &self.path.to_string_lossy())], arguments)
    }

    fn found(&self, id: &str) -> String {
        format!("{id}\n{}\n", self.database.display())
    }

    fn untold(&self, among: &[&str]) -> String {
        among.iter().fold(format!("{CANT_TELL}{}\n", self.database.display()), |text, id| text + id + "\n")
    }

    fn rows(&self, seconds: &str, budget: &str, position: &str) -> Command {
        helper(&["goose-rows", &self.database.to_string_lossy(), "s_1", seconds, budget, position])
    }

    fn read(&self, position: &str) -> Vec<String> {
        printed(self.rows("0", "1000000", position)).lines().map(str::to_string).collect()
    }
}

/// A process that stands for the goose of a terminal: a shell that waits, in a folder, with the environment and arguments given.
struct Goose {
    child: Child,
    started: i64,
}

impl Goose {
    fn start(folder: &Path, variables: &[(&str, &str)], arguments: &[&str]) -> Self {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "echo ready; read -r _", "goose"]).args(arguments).env_clear().envs(variables.iter().copied());
        let started = now();
        let mut child = command.current_dir(folder).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("the stand-in starts");
        let mut ready = [0_u8; 6];
        std::io::Read::read_exact(child.stdout.as_mut().expect("its output is ours"), &mut ready).expect("the stand-in runs");
        Self { child, started }
    }

    fn told(&self) -> String {
        printed(helper(&["goose-session", &self.child.id().to_string()]))
    }
}

impl Drop for Goose {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn helper(arguments: &[&str]) -> Command {
    let mut command = Command::new(BIN);
    command.args(arguments);
    command
}

fn printed(mut command: Command) -> String {
    let output = command.output().expect("the helper runs");
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).expect("the answer is text")
}

#[test]
fn a_new_session_is_the_one_of_the_folder_made_as_the_process_started() {
    let home = Home::new();
    let goose = home.goose(&["session"]);
    home.session("20261228_1", goose.started - 60).session("20261228_2", goose.started + 1);
    home.row("20261228_3", "CLI Session", "user", &home.path, (goose.started, goose.started));
    home.row("20261228_4", "a helper", "sub_agent", &home.work, (goose.started, goose.started));
    assert_eq!(goose.told(), home.found("20261228_2"));
}

#[test]
fn a_session_that_may_be_of_another_process_is_not_told() {
    let home = Home::new();
    let goose = home.goose(&["session"]);
    assert_eq!(goose.told(), home.untold(&[]));
    home.session("20261228_1", goose.started - 60).session("20261228_2", goose.started + 60);
    assert_eq!(goose.told(), home.untold(&["20261228_2"]));
    let home = Home::new();
    let goose = home.goose(&["session"]);
    home.session("20261228_1", goose.started).session("20261228_2", goose.started + 1);
    assert_eq!(goose.told(), home.untold(&["20261228_2", "20261228_1"]));
}

#[test]
fn a_session_another_goose_started_with_is_not_taken_for_one_this_one_went_on_to() {
    let home = Home::new();
    let goose = home.goose(&["session"]);
    let at = goose.started;
    home.started(at, "new").started(at + 20, "new").started(at + 40, "resumed");
    home.session("20261228_1", at).session("20261228_2", at + 21);
    assert_eq!(goose.told(), home.found("20261228_1"));
    home.session("20261228_3", at + 41);
    assert_eq!(goose.told(), home.untold(&["newer", "20261228_3", "20261228_1"]), "one that is resumed makes none");
}

#[test]
fn after_a_new_session_of_the_same_process_none_is_told() {
    let home = Home::new();
    let goose = home.goose(&["session"]);
    home.started(goose.started, "new").session("20261228_1", goose.started).session("20261228_2", goose.started + 30);
    assert_eq!(goose.told(), home.untold(&["newer", "20261228_2", "20261228_1"]));
}

#[test]
fn a_resumed_session_is_the_one_the_arguments_name() {
    let home = Home::new();
    let old = now() - 5000;
    home.session("20261228_1", old).row("20261228_2", "chosen", "user", &home.path, (old, old)).row("20261228_3", "twice", "user", &home.work, (old, old));
    home.row("20261228_4", "twice", "user", &home.work, (old, old));
    let told = |arguments: &[&str]| home.goose(arguments).told();
    assert_eq!(told(&["session", "-r", "--session-id", "20261228_1"]), home.found("20261228_1"));
    assert_eq!(told(&["session", "--resume", "--id=20261228_1"]), home.found("20261228_1"));
    assert_eq!(told(&["session", "-r", "--name", "chosen"]), home.found("20261228_2"), "a session of another folder");
    assert_eq!(told(&["session", "-r", "-n", "20261228_1"]), home.found("20261228_1"));
    assert_eq!(told(&["session", "-r", "--path", "/x/20261228_1.jsonl"]), home.found("20261228_1"));
    assert_eq!(told(&["session", "-r", "-n", "twice"]), home.untold(&[]));
    assert_eq!(told(&["session", "-r", "--session-id", "20261228_9"]), home.untold(&[]));
}

#[test]
fn the_latest_session_is_told_when_it_alone_was_written_since() {
    let home = Home::new();
    let goose = home.goose(&["session", "-r"]);
    let old = goose.started - 5000;
    home.session("20261228_1", old).row("20261228_2", "old", "user", &home.work, (old, goose.started + 1));
    assert_eq!(goose.told(), home.found("20261228_2"));
    home.row("20261228_3", "older", "user", &home.path, (old, goose.started + 9));
    assert_eq!(goose.told(), home.untold(&["20261228_3", "20261228_2"]));
}

#[test]
fn a_copy_is_a_new_session() {
    let home = Home::new();
    let goose = home.goose(&["session", "-r", "--fork", "--session-id", "20261228_1"]);
    home.session("20261228_1", goose.started - 5000).session("20261228_2", goose.started);
    assert_eq!(goose.told(), home.found("20261228_2"));
}

#[test]
fn the_database_is_the_one_of_the_process_environment() {
    let rooted = Home::at("root/data/sessions/sessions.db");
    let root = rooted.path.join("root");
    let goose = rooted.with(&[("HOME", "/nowhere"), ("GOOSE_PATH_ROOT", &root.to_string_lossy())], &["session"]);
    rooted.session("20261228_1", goose.started);
    assert_eq!(goose.told(), rooted.found("20261228_1"));
    let shared = Home::at("share/goose/sessions/sessions.db");
    let share = shared.path.join("share");
    let goose = shared.with(&[("GOOSE_PATH_ROOT", "root"), ("XDG_DATA_HOME", &share.to_string_lossy())], &["session"]);
    shared.session("20261228_1", goose.started);
    assert_eq!(goose.told(), shared.found("20261228_1"), "a relative root is none");
    assert_eq!(shared.with(&[("HOME", "/nowhere")], &["session"]).told(), CANT_TELL);
    assert_eq!(shared.with(&[], &["session"]).told(), CANT_TELL);
}

#[test]
fn a_database_of_another_shape_is_not_read() {
    for change in ["DELETE FROM schema_version WHERE version = 18", "ALTER TABLE messages DROP COLUMN metadata_json"] {
        let home = Home::new();
        home.db.execute_batch(change).expect("the shape changes");
        assert_eq!(home.goose(&["session"]).told(), "unknown schema\n", "{change}");
        let output = home.rows("0", "1000", "tail:5").output().expect("the helper runs");
        assert_eq!((output.status.code(), output.stdout.len()), (Some(3), 0), "{change}");
    }
}

fn line(id: i64, role: &str, content: &str, metadata: &str) -> String {
    format!("M\t{id}\t{{\"id\":\"m\",\"role\":\"{role}\",\"at\":7,\"content\":{content},\"metadata\":{metadata}}}")
}

fn said(id: i64, text: &str) -> String {
    line(id, "user", &format!("[{{\"type\":\"text\",\"text\":\"{text}\"}}]"), SHOWN)
}

fn ends(last: i64, first: &str, earlier: u8) -> String {
    format!("C\t{last}\t0\t{last}\t-\t{first}\t{earlier}")
}

#[test]
fn messages_are_given_from_the_newest_back_and_by_the_budget() {
    let home = Home::new();
    for text in ["one", "two", "three", "four"] {
        home.says("s_1", text);
        home.says("s_2", "of another session");
    }
    assert_eq!(home.read("tail:2"), [said(5, "three"), said(7, "four"), ends(7, "5", 1)]);
    assert_eq!(home.read("before:5:2"), [said(1, "one"), said(3, "two"), ends(3, "1", 0)]);
    assert_eq!(home.read("before:1:2"), [ends(0, "-", 0)]);
    assert_eq!(printed(home.rows("0", "1", "tail:9")), format!("{}\n{}\n", said(7, "four"), ends(7, "7", 1)));
}

#[test]
fn a_row_is_given_as_it_was_written_and_one_that_is_no_json_as_null() {
    let home = Home::new();
    home.message("s_1", "assistant", "[ {\"type\":\n\"text\"} ]", HIDDEN);
    home.message("s_1", "assistant", "broken", "");
    assert_eq!(home.read("tail:9"), [line(1, "assistant", "[ {\"type\": \"text\"} ]", HIDDEN), line(2, "assistant", "null", "null"), ends(2, "1", 0)]);
}

#[test]
fn a_wait_brings_the_message_that_comes() {
    let home = Home::new();
    home.says("s_1", "one");
    let began = Instant::now();
    let waiting = home.rows("20", "1000000", "from:1:0:1:-").stdout(Stdio::piped()).spawn().expect("the helper waits");
    std::thread::sleep(Duration::from_millis(150));
    home.says("s_2", "of another session");
    home.says("s_1", "two");
    let output = waiting.wait_with_output().expect("it answers");
    assert!(began.elapsed() < Duration::from_secs(10));
    assert_eq!(String::from_utf8_lossy(&output.stdout), format!("{}\n{}\n", said(3, "two"), ends(3, "3", 1)));
    assert_eq!(home.read("from:3:0:3:-"), Vec::<String>::new());
}

#[test]
fn a_conversation_that_was_cleared_is_read_again() {
    let home = Home::new();
    home.says("s_1", "one");
    home.db.execute("DELETE FROM messages", []).expect("they are removed");
    assert_eq!(home.read("from:1:0:1:-"), ["R"]);
    assert_eq!(home.read("tail:9"), [ends(0, "-", 0)]);
    assert_eq!(home.read("from:0:0:0:-"), Vec::<String>::new());
    home.says("s_1", "two");
    assert_eq!(home.read("from:1:0:1:-"), ["R"]);
    assert_eq!(home.read("from:0:0:0:-"), [said(2, "two"), ends(2, "2", 0)]);
}

#[test]
fn the_sessions_of_a_folder_are_listed_with_what_was_asked_last() {
    let home = Home::new();
    let link = home.path.join("link");
    std::os::unix::fs::symlink(&home.work, &link).expect("the link is made");
    home.row("20261228_1", "Paint it", "user", &home.work, (10, 20)).row("20261228_2", "CLI Session", "user", &home.work, (30, 40));
    home.row("20261228_3", "other", "user", &home.path, (30, 50)).row("20261228_4", "a helper", "sub_agent", &home.work, (30, 60));
    home.says("20261228_1", "first");
    home.says("20261228_1", "last");
    home.message("20261228_1", "user", "[{\"type\":\"text\",\"text\":\"told by goose\"}]", HIDDEN);
    home.message("20261228_1", "user", "[{\"type\":\"toolResponse\",\"id\":\"x\"}]", SHOWN);
    let listed = |folder: &Path, most: &str| printed(helper(&["goose-sessions", &home.database.to_string_lossy(), &folder.to_string_lossy(), most]));
    let newest = "{\"id\":\"20261228_2\",\"title\":null,\"updated\":40000,\"asked\":null}\n";
    assert_eq!(listed(&link, "9"), format!("{newest}{{\"id\":\"20261228_1\",\"title\":\"Paint it\",\"updated\":20000,\"asked\":\"last\"}}\n"));
    assert_eq!(listed(&home.work, "1"), newest);
}

#[test]
fn the_database_is_never_written() {
    let home = Home::new();
    home.session("s_1", 10).says("s_1", "one");
    let before = fs::read(&home.database).expect("it is read");
    home.read("tail:9");
    printed(helper(&["goose-sessions", &home.database.to_string_lossy(), "/work", "9"]));
    home.goose(&["session"]).told();
    assert_eq!(fs::read(&home.database).expect("it is read"), before);
}

#[test]
fn other_arguments_are_refused() {
    let home = Home::new();
    let database = home.database.to_string_lossy().into_owned();
    let long = "x".repeat(129);
    let cases: [&[&str]; 10] = [
        &["goose-session"],
        &["goose-session", "0"],
        &["goose-session", "1", "title"],
        &["goose-rows", "sessions.db", "s_1", "0", "9", "tail:1"],
        &["goose-rows", &database, "", "0", "9", "tail:1"],
        &["goose-rows", &database, "a b", "0", "9", "tail:1"],
        &["goose-rows", &database, &long, "0", "9", "tail:1"],
        &["goose-rows", &database, "s_1", "0", "9", "tail:0"],
        &["goose-sessions", &database, "work", "9"],
        &["goose-sessions", &database, "/work", "0"],
    ];
    for arguments in cases {
        let output = helper(arguments).output().expect("the helper runs");
        assert_eq!((output.status.code(), output.stdout.len()), (Some(2), 0), "{arguments:?}");
    }
}
