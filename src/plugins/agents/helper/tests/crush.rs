//! Drives the two Crush commands the way the plugin does, on a database with the tables Crush 1.2.1 writes and the command
//! it told herdr-core 0.1.23. The process asked about is a shell of the test's own, with the environment of the case. Test
//! design:
//!
//! | Case                    | Input                                                              | Asserts                          |
//! | the reported session    | `--session` after other flags; the program under another name       | its id and the database          |
//! | where the database is   | the list of projects, `--data-dir`, `CRUSH_DATA_DIR`               | read there, in that order        |
//! | no session yet          | a command with no `--session`                                      | "can't tell", another one, empty |
//! | not known               | no word, a server elsewhere, an id of another shape or not there   | "can't tell" alone               |
//! | another schema          | an older one, a column gone                                        | "unknown schema"                 |
//! | the latest messages     | tail, before, the budget                                           | as asked, with what was spent    |
//! | JSON kept as text       | a tool's input and what is told of its result; half of one         | JSON; the text                   |
//! | files of a message       | a long text pasted, a picture                                     | the text; no bytes               |
//! | a message while it waits | one of the session, one of another                                | that one, not the older ones     |
//! | a message that grows    | written again within one second, then nothing                       | given again once                 |
//! | the figures alone       | the session's cost goes up                                         | the latest message again         |
//! | a message taken back    | the last one removed                                               | a reset                          |
//! | the file                | the database's bytes before and after                              | the same                         |
//! | refused arguments       | relative path, session id of another shape                         | exit 2, nothing printed          |
#![cfg(target_os = "linux")]

use rusqlite::{Connection, params};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const CANT_TELL: &str = "can't tell\n";
const ONE: &str = "88e66b7a-006e-477a-9c62-ccd2cf9a3d6d";
const TWO: &str = "fa405964-3bc2-43a1-a4d0-f611316c1b46";
const SCHEMA: &str = "
  CREATE TABLE goose_db_version (id INTEGER PRIMARY KEY AUTOINCREMENT, version_id INTEGER NOT NULL, is_applied INTEGER NOT NULL);
  INSERT INTO goose_db_version (version_id, is_applied) VALUES (0, 1), (20261221000000, 1);
  CREATE TABLE sessions (id TEXT PRIMARY KEY, parent_session_id TEXT, title TEXT NOT NULL, message_count INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0.0,
    updated_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, parts TEXT NOT NULL default '[]', model TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER, provider TEXT, is_summary_message INTEGER DEFAULT 0 NOT NULL);
  CREATE INDEX idx_messages_session_id ON messages (session_id);
";

/// A home with one project whose Crush keeps its database in it, open for writing as Crush holds it.
struct Home {
    path: PathBuf,
    db: Connection,
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn written(file: &Path, text: &str) {
    fs::create_dir_all(file.parent().expect("the file has a folder")).expect("its folder is created");
    fs::write(file, text).expect("the file is written");
}

fn database_in(folder: &Path, sessions: &[&str]) -> Connection {
    fs::create_dir_all(folder).expect("the data folder is created");
    let db = Connection::open(folder.join("crush.db")).expect("the database is created");
    db.pragma_update(None, "journal_mode", "wal").expect("the journal is a WAL, as Crush's");
    db.execute_batch(SCHEMA).expect("the tables are created");
    for id in sessions {
        db.execute("INSERT INTO sessions (id, title, updated_at, created_at) VALUES (?1, 'Untitled', 7, 7)", [id]).expect("a session is written");
    }
    db
}

impl Home {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let made = std::env::temp_dir().join(format!("reader-helper-crush-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&made).expect("the scratch folder is created");
        let path = fs::canonicalize(&made).expect("it is there");
        let db = database_in(&path.join("work/.crush"), &[ONE, TWO]);
        Self { path, db }
    }

    fn database(&self) -> PathBuf {
        self.path.join("work/.crush/crush.db")
    }

    /// Crush's list of projects, with the folder each one's data is in.
    fn projects(&self, listed: &[(&Path, &Path)]) -> &Self {
        let one = |(path, data): &(&Path, &Path)| format!(r#"{{"path":{path:?},"data_dir":{data:?},"last_accessed":"2026-12-28T04:28:00Z"}}"#);
        let listed: Vec<String> = listed.iter().map(one).collect();
        written(&self.path.join(".local/share/crush/projects.json"), &format!(r#"{{"projects":[{}]}}"#, listed.join(",")));
        self
    }

    /// Its own project alone, as Crush lists it when it starts.
    fn listed(&self) -> &Self {
        self.projects(&[(&self.path.join("elsewhere"), &self.path.join("elsewhere/.crush")), (&self.path.join("work"), &self.path.join("work/.crush"))])
    }

    /// What is answered for a process with these variables that told a core these words.
    fn told(&self, variables: &[(&str, &Path)], argv: &[&str]) -> String {
        let shell = Shell::with(variables);
        let pid = shell.0.id();
        let record = format!(
            r#"{{"owner":{{"pid":{pid},"start":{}}},"argv":{argv:?},"reported_cwd":{:?},"gone_since":null}}"#,
            start_of(pid),
            self.path.join("work")
        );
        let state = format!(r#"{{"terminals":{{"1":{{"resume":{{"words":{{"{pid}":{{"record":{record}}}}}}}}}}}}}"#);
        written(&self.path.join(".local/state/herdr-core/default/terminals.json"), &state);
        self.asked(pid)
    }

    fn asked(&self, pid: u32) -> String {
        let mut command = helper(&["crush-session", &pid.to_string()]);
        command.env_clear().env("HOME", &self.path);
        printed(command)
    }

    fn message(&self, session: &str, role: &str, parts: &str, at: i64) -> i64 {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let id = format!("m{}", NEXT.fetch_add(1, Ordering::SeqCst));
        let row = params![id, session, role, parts, at];
        self.db.execute("INSERT INTO messages (id, session_id, role, parts, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)", row).expect("a message is written");
        self.db.last_insert_rowid()
    }

    fn says(&self, session: &str, text: &str, at: i64) -> i64 {
        self.message(session, "user", &said(text), at)
    }

    fn rewrite(&self, seq: i64, parts: &str, at: i64) {
        self.db.execute("UPDATE messages SET parts = ?2, updated_at = ?3 WHERE rowid = ?1", params![seq, parts, at]).expect("it is written again");
    }

    fn rows(&self, seconds: &str, budget: &str, position: &str) -> Command {
        helper(&["crush-rows", &self.database().to_string_lossy(), ONE, seconds, budget, position])
    }

    /// The answer to a position: each message's place, its parts, and where to go on from.
    fn read(&self, position: &str) -> Answer {
        answer(&printed(self.rows("0", "1000000", position)))
    }
}

/// The messages of an answer, by place and record, and the position to go on from, with the rest of its last line.
#[derive(Debug, PartialEq)]
struct Answer {
    messages: Vec<(i64, serde_json::Value)>,
    next: String,
    rest: String,
}

fn answer(printed: &str) -> Answer {
    let mut found = Answer { messages: Vec::new(), next: String::new(), rest: String::new() };
    for line in printed.lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        match fields.as_slice() {
            ["M", seq, record] => found.messages.push((seq.parse().expect("a number"), serde_json::from_str(record).expect("it is JSON"))),
            ["C", counter, updated, last, revert, first, earlier] => {
                found.next = format!("from:{counter}:{updated}:{last}:{revert}");
                found.rest = format!("{first} {earlier}");
            }
            other => found.rest = other.join(" "),
        }
    }
    found
}

impl Answer {
    fn places(&self) -> Vec<i64> {
        self.messages.iter().map(|(seq, _)| *seq).collect()
    }
}

/// A shell that waits, with the variables given and no others.
struct Shell(Child);

impl Shell {
    fn with(variables: &[(&str, &Path)]) -> Self {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "echo ready; read -r _"]).env_clear().envs(variables.iter().copied());
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("sh starts");
        let mut ready = [0_u8; 6];
        std::io::Read::read_exact(child.stdout.as_mut().expect("its output is ours"), &mut ready).expect("it runs");
        Self(child)
    }
}

impl Drop for Shell {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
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

/// When a process started, as herdr-core records it: field 22 of its stat file.
fn start_of(pid: u32) -> u64 {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).expect("the process has a stat file");
    let after_name = stat.rsplit_once(") ").expect("the name ends in a parenthesis").1;
    after_name.split(' ').nth(19).and_then(|text| text.parse().ok()).expect("field 22 is a number")
}

fn found(id: &str, database: &Path) -> String {
    format!("{id}\n{}\n", database.display())
}

fn said(text: &str) -> String {
    format!(r#"[{{"type":"text","data":{{"text":"{text}"}}}}]"#)
}

#[test]
fn the_session_is_the_one_crush_told_the_core_in_the_database_of_its_project() {
    let home = Home::new();
    home.listed();
    let own: [(&str, &Path); 1] = [("HOME", &home.path)];
    assert_eq!(home.told(&own, &["crush", "--session", ONE]), found(ONE, &home.database()));
    assert_eq!(home.told(&own, &["/opt/my crush/crush", "--prompt", "/a b.md", "--session", TWO]), found(TWO, &home.database()));
}

#[test]
fn the_folder_a_person_names_comes_before_the_projects() {
    let home = Home::new();
    home.listed();
    let (named, asked) = (home.path.join("named"), home.path.join("work/asked"));
    let _databases = [database_in(&named, &[ONE]), database_in(&asked, &[ONE])];
    let own: (&str, &Path) = ("HOME", &home.path);
    let variables = [own, ("CRUSH_DATA_DIR", Path::new("asked"))];
    let words = ["crush", "--data-dir", &named.to_string_lossy(), "--session", ONE];
    assert_eq!(home.told(&variables, &words), found(ONE, &named.join("crush.db")));
    assert_eq!(home.told(&variables, &["crush", "--session", ONE]), found(ONE, &asked.join("crush.db")));
    assert_eq!(home.told(&variables, &["crush", "--session", TWO]), CANT_TELL, "the session is not in that one");
    let moved = home.path.join("moved");
    fs::create_dir_all(&moved).expect("the folder is made");
    fs::rename(home.path.join(".local/share/crush/projects.json"), moved.join("projects.json")).expect("the list is moved");
    assert_eq!(home.told(&[own], &["crush", "--session", ONE]), CANT_TELL);
    assert_eq!(home.told(&[own, ("CRUSH_GLOBAL_DATA", &moved)], &["crush", "--session", ONE]), found(ONE, &home.database()));
}

#[test]
fn a_crush_with_no_session_yet_is_in_another_one_that_is_empty() {
    let home = Home::new();
    home.listed();
    let own: [(&str, &Path); 1] = [("HOME", &home.path)];
    assert_eq!(home.told(&own, &["crush"]), format!("{CANT_TELL}{}\nanother empty\n", home.database().display()));
}

#[test]
fn what_crush_did_not_tell_is_not_known() {
    let home = Home::new();
    home.listed();
    let own: [(&str, &Path); 1] = [("HOME", &home.path)];
    let shell = Shell::with(&own);
    assert_eq!(home.asked(shell.0.id()), CANT_TELL);
    let absent = "00000000-0000-4000-8000-000000000000";
    let cases: [&[&str]; 5] = [
        &["crush", "--session", absent],
        &["crush", "--session", "../x"],
        &["crush", "--session"],
        &["crush", "--host", "tcp://other:1", "--session", ONE],
        &[],
    ];
    for argv in cases {
        assert_eq!(home.told(&own, argv), CANT_TELL, "{argv:?}");
    }
    home.projects(&[]);
    assert_eq!(home.told(&own, &["crush", "--session", ONE]), CANT_TELL);
}

#[test]
fn a_database_of_another_shape_is_not_read() {
    for change in ["DELETE FROM goose_db_version WHERE version_id = 20261221000000", "ALTER TABLE messages RENAME COLUMN parts TO pieces"] {
        let home = Home::new();
        home.listed().db.execute_batch(change).expect("the schema is another one");
        assert_eq!(home.told(&[("HOME", &home.path)], &["crush", "--session", ONE]), "unknown schema\n", "{change}");
        assert_eq!(home.rows("0", "9", "tail:1").output().expect("the helper runs").status.code(), Some(3));
    }
}

#[test]
fn messages_are_given_from_the_newest_back_and_by_the_budget() {
    let home = Home::new();
    for text in ["one", "two", "three", "four"] {
        home.says(ONE, text, 7);
        home.says(TWO, "of another session", 7);
    }
    let latest = home.read("tail:2");
    assert_eq!((latest.places(), latest.rest.as_str()), (vec![5, 7], "5 1"));
    let earlier = home.read("before:5:2");
    assert_eq!((earlier.places(), earlier.rest.as_str()), (vec![1, 3], "1 0"));
    assert_eq!(answer(&printed(home.rows("0", "1", "tail:9"))).places(), [7]);
}

#[test]
fn a_message_says_who_wrote_it_and_what_the_session_spent() {
    let home = Home::new();
    let seq = home.message(ONE, "assistant", &said("one"), 7);
    home.db.execute("UPDATE messages SET model = 'glm-5', is_summary_message = 1", []).expect("it is a summary");
    home.db.execute("UPDATE sessions SET prompt_tokens = 120, completion_tokens = 15, cost = 0.25 WHERE id = ?1", [ONE]).expect("it spent");
    let (_, record) = home.read("tail:1").messages.remove(0);
    let expected = serde_json::json!({
        "id": record["id"], "role": "assistant", "at": 7, "model": "glm-5", "summary": true,
        "session": { "prompt": 120, "completion": 15, "cost": 0.25 },
        "parts": [{ "type": "text", "data": { "text": "one" } }],
    });
    assert_eq!((seq, record), (1, expected));
}

#[test]
fn json_that_crush_keeps_as_text_is_given_as_json() {
    let home = Home::new();
    let call = |input: &str| format!(r#"[{{"type":"tool_call","data":{{"id":"c","name":"write","input":{input:?},"finished":true}}}}]"#);
    home.message(ONE, "assistant", &call(r#"{"file_path":"/a","content":"one\n"}"#), 7);
    home.message(ONE, "assistant", &call(r#"{"file_path":"/a"#), 7);
    let result = r#"[{"type":"tool_result","data":{"tool_call_id":"c","content":"{\"a\":1}","metadata":"{\"additions\":2}","is_error":false}}]"#;
    home.message(ONE, "tool", result, 7);
    home.message(ONE, "tool", "broken", 7);
    let read = home.read("tail:9");
    let data = |index: usize| &read.messages[index].1["parts"][0]["data"];
    assert_eq!(data(0)["input"], serde_json::json!({ "file_path": "/a", "content": "one\n" }));
    assert_eq!(data(1)["input"], "{\"file_path\":\"/a", "one that is still being written stays a text");
    assert_eq!((&data(2)["metadata"], &data(2)["content"]), (&serde_json::json!({ "additions": 2 }), &serde_json::json!("{\"a\":1}")));
    assert_eq!(read.messages[3].1["parts"], serde_json::json!([]));
}

#[test]
fn a_long_text_the_person_pasted_is_their_text_and_the_bytes_of_a_picture_are_left_out() {
    let home = Home::new();
    let pasted = r#"{"type":"binary","data":{"Path":"paste_1.txt","MIMEType":"text/plain; charset=utf-8","Data":"b25lCnR3bw=="}}"#;
    let picture = r#"{"type":"binary","data":{"Path":"/a.png","MIMEType":"image/png","Data":"AAAA"}}"#;
    home.message(ONE, "user", &format!(r#"[{{"type":"text","data":{{"text":""}}}},{pasted},{picture}]"#), 7);
    let parts = home.read("tail:1").messages[0].1["parts"].clone();
    assert_eq!(parts[1], serde_json::json!({ "type": "text", "data": { "text": "one\ntwo" } }));
    assert_eq!(parts[2], serde_json::json!({ "type": "binary", "data": { "Path": "/a.png", "MIMEType": "image/png" } }));
}

#[test]
fn a_wait_brings_the_message_that_comes() {
    let home = Home::new();
    home.says(ONE, "older", 6);
    let latest = home.says(ONE, "one", 7);
    let next = home.read("tail:9").next;
    let began = Instant::now();
    let waiting = home.rows("20", "1000000", &next).stdout(Stdio::piped()).spawn().expect("the helper waits");
    std::thread::sleep(Duration::from_millis(150));
    home.says(TWO, "of another session", 8);
    let seq = home.says(ONE, "two", 8);
    let output = waiting.wait_with_output().expect("it answers");
    assert!(began.elapsed() < Duration::from_secs(10));
    assert_eq!(answer(&String::from_utf8_lossy(&output.stdout)).places(), [latest, seq], "those of the last second given are given again");
}

#[test]
fn a_message_written_again_within_the_second_is_given_again_once() {
    let home = Home::new();
    home.says(ONE, "asked", 6);
    let seq = home.message(ONE, "assistant", &said("wor"), 7);
    let begun = home.read("tail:9");
    assert_eq!(home.read(&begun.next).places(), Vec::<i64>::new());
    home.rewrite(seq, &said("word"), 7);
    let grown = home.read(&begun.next);
    assert_eq!((grown.places(), &grown.messages[0].1["parts"][0]["data"]["text"]), (vec![seq], &serde_json::json!("word")));
    assert_eq!(home.read(&grown.next), Answer { messages: Vec::new(), next: String::new(), rest: String::new() });
}

#[test]
fn what_the_session_spent_is_told_once_it_is_known() {
    let home = Home::new();
    home.says(ONE, "asked", 6);
    let seq = home.message(ONE, "assistant", &said("word"), 7);
    let next = home.read("tail:9").next;
    home.db.execute("UPDATE sessions SET cost = 0.5 WHERE id = ?1", [ONE]).expect("it spent");
    let told = home.read(&next);
    assert_eq!((told.places(), &told.messages[0].1["session"]["cost"]), (vec![seq], &serde_json::json!(0.5)));
}

#[test]
fn a_conversation_whose_last_message_is_gone_is_read_again() {
    let home = Home::new();
    home.says(ONE, "one", 7);
    let last = home.says(ONE, "two", 7);
    let next = home.read("tail:9").next;
    home.db.execute("DELETE FROM messages WHERE rowid = ?1", [last]).expect("it is removed");
    assert_eq!(home.read(&next).rest, "R");
    let empty = Home::new().read("tail:9");
    assert_eq!((empty.places(), empty.rest.as_str()), (Vec::new(), "- 0"));
}

#[test]
fn the_database_is_never_written() {
    let home = Home::new();
    home.listed().says(ONE, "one", 7);
    let before = fs::read(home.database()).expect("it is read");
    home.read("tail:9");
    home.told(&[("HOME", &home.path)], &["crush", "--session", ONE]);
    assert_eq!(fs::read(home.database()).expect("it is read"), before);
}

#[test]
fn other_arguments_are_refused() {
    let home = Home::new();
    let database = home.database().to_string_lossy().into_owned();
    let cases: [&[&str]; 6] = [
        &["crush-session"],
        &["crush-session", "0"],
        &["crush-session", "1", "title"],
        &["crush-rows", "crush.db", ONE, "0", "9", "tail:1"],
        &["crush-rows", &database, "a b", "0", "9", "tail:1"],
        &["crush-rows", &database, ONE, "0", "9", "tail:0"],
    ];
    for arguments in cases {
        let output = helper(arguments).output().expect("the helper runs");
        assert_eq!((output.status.code(), output.stdout.len()), (Some(2), 0), "{arguments:?}");
    }
}
