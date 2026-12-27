//! Drives the two OpenCode commands the way the plugin does, on a database with the tables OpenCode 2.4.4 writes. The
//! process asked about is a child of the test, started with the environment and arguments of the case. Test design:
//!
//! | Case                      | Input                                                              | Asserts                             |
//! | one session               | the title of one session, cut or whole, with quotes and accents     | its id and the database             |
//! | the cut                   | titles of 40 and 41 characters, an emoji the cut goes through       | whole; 37 and an ellipsis           |
//! | the same title twice      | two sessions, one of them a child; two titles equal once cut        | "several"                           |
//! | no conversation           | the title of the start screen                                       | "none"                              |
//! | another title             | a title no session has, one that is not OpenCode's                  | "can't tell"                        |
//! | where the database is     | OPENCODE_DB, XDG_DATA_HOME, HOME; a relative one; no file           | read there; "can't tell"            |
//! | another server            | --server URL, --server=URL                                          | "can't tell"                        |
//! | another schema            | no marker, a column gone, not a database                            | "unknown schema"                    |
//! | the latest messages       | tail:2 of four                                                      | the two, oldest first, and more     |
//! | the budget                | a budget the newest message crosses                                 | that message alone, and more        |
//! | earlier ones              | before the oldest given                                             | the ones before it                  |
//! | a change while it waits   | a part completed in place, a new message                            | those messages only                 |
//! | nothing new               | the counter as it was                                               | nothing after the wait              |
//! | a message taken back      | revert set, then cleared                                            | hidden; a reset each time           |
//! | what is never drawn       | reasoning, system messages                                          | in no output                        |
//! | credentials               | rows in credential, account and control_account                     | in no output                        |
//! | the file                  | the database's bytes before and after                               | the same                            |
//! | refused arguments         | relative path, session id of another shape, positions               | exit 2, nothing printed             |
#![cfg(target_os = "linux")]

use rusqlite::{Connection, params};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const SECRET: &str = "never-print-this";
const CANT_TELL: &str = "can't tell\n";
const SCHEMA: &str = "
  CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL);
  INSERT INTO migration VALUES ('20261029002625_session_part', 1), ('20261202051500_blob_hash_cleanup', 2);
  CREATE TABLE session_v2 (id text PRIMARY KEY, parent_id text, directory text NOT NULL, title text, revert text, time_updated integer NOT NULL);
  CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL,
    time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
  CREATE UNIQUE INDEX session_message_session_seq_idx ON session_message (session_id, seq);
  CREATE TABLE session_part (message_id text NOT NULL, session_id text NOT NULL, ordinal integer NOT NULL, type text NOT NULL,
    call_id text, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL, PRIMARY KEY (message_id, ordinal));
  CREATE TABLE event_sequence (aggregate_id text PRIMARY KEY, seq integer NOT NULL, owner_id text);
  CREATE TABLE credential (id text PRIMARY KEY, value text NOT NULL);
  CREATE TABLE account (id text PRIMARY KEY, access_token text NOT NULL);
  CREATE TABLE control_account (email text PRIMARY KEY, access_token text NOT NULL);
  INSERT INTO credential VALUES ('c', 'never-print-this');
  INSERT INTO account VALUES ('a', 'never-print-this');
  INSERT INTO control_account VALUES ('e', 'never-print-this');
";

struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A database of OpenCode's in a scratch home, open for writing as OpenCode holds it.
struct Store {
    scratch: Scratch,
    path: PathBuf,
    db: Connection,
}

impl Store {
    fn new() -> Self {
        Self::at(".local/share/opencode/opencode.db")
    }

    fn at(relative: &str) -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let home = std::env::temp_dir().join(format!("reader-helper-oc-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        let path = home.join(relative);
        fs::create_dir_all(path.parent().expect("the database has a folder")).expect("the scratch folder is created");
        let db = Connection::open(&path).expect("the database is created");
        db.pragma_update(None, "journal_mode", "wal").expect("the journal is a WAL, as OpenCode's");
        db.execute_batch(SCHEMA).expect("the tables are created");
        Self { scratch: Scratch(home), path, db }
    }

    fn session(&self, id: &str, title: &str) -> &Self {
        self.child(id, title, None)
    }

    fn child(&self, id: &str, title: &str, parent: Option<&str>) -> &Self {
        self.db.execute("INSERT INTO session_v2 VALUES (?1, ?2, '/work', ?3, NULL, 1)", params![id, parent, title]).expect("a session is written");
        self
    }

    /// A session of a folder, last changed at a time.
    fn listed(&self, id: &str, title: Option<&str>, folder: &str, updated: i64) -> &Self {
        self.db.execute("INSERT INTO session_v2 VALUES (?1, NULL, ?2, ?3, NULL, ?4)", params![id, folder, title, updated]).expect("a session is written");
        self
    }

    /// What a person wrote in a session.
    fn asks(&self, session: &str, seq: i64, data: &str) -> &Self {
        let row = params![format!("{session}_{seq}"), session, seq, data];
        self.db.execute("INSERT INTO session_message VALUES (?1, ?2, 'user', ?3, 1, 1, ?4)", row).expect("a message is written");
        self
    }

    fn sessions(&self, folder: &str, most: &str) -> Command {
        helper(&["opencode-sessions", &self.path.to_string_lossy(), folder, most])
    }

    fn count(&self, seq: i64) -> &Self {
        self.db.execute("INSERT INTO event_sequence VALUES ('ses_a', ?1, NULL) ON CONFLICT DO UPDATE SET seq = ?1", [seq]).expect("the counter moves");
        self
    }

    fn message(&self, seq: i64, kind: &str, updated: i64, data: &str) -> &Self {
        let id = format!("msg_{seq}");
        self.db.execute("INSERT INTO session_message VALUES (?1, 'ses_a', ?2, ?3, ?4, ?4, ?5)", params![id, kind, seq, updated, data]).expect("a message is written");
        self
    }

    fn part(&self, seq: i64, ordinal: i64, updated: i64, data: &str) -> &Self {
        let kind = data.split('"').nth(3).expect("the part names its type").to_string();
        let row = params![format!("msg_{seq}"), ordinal, kind, updated, data];
        self.db.execute("INSERT INTO session_part VALUES (?1, 'ses_a', ?2, ?3, NULL, ?4, ?4, ?5) ON CONFLICT DO UPDATE SET data = ?5, time_updated = ?4", row).expect("a part is written");
        self
    }

    fn revert(&self, message: Option<&str>) -> &Self {
        let revert = message.map(|id| format!("{{\"messageID\":\"{id}\"}}"));
        self.db.execute("UPDATE session_v2 SET revert = ?1", [revert]).expect("the revert is written");
        self
    }

    /// Four messages: a question, an answer, another question, another answer.
    fn talk(&self) -> &Self {
        self.session("ses_a", "Talk");
        self.message(4, "user", 10, "{\"text\":\"one\"}").message(7, "assistant", 11, "{\"content\":[]}").part(7, 0, 12, "{\"type\":\"text\",\"text\":\"first\"}");
        self.message(13, "user", 20, "{\"text\":\"two\"}").message(15, "assistant", 21, "{\"content\":[]}").part(15, 0, 22, "{\"type\":\"text\",\"text\":\"second\"}");
        self.count(16)
    }

    fn asked(&self, variables: &[(&str, &str)], arguments: &[&str], title: &str) -> String {
        let process = Running::start(variables, arguments);
        let output = helper(&["opencode-session", &process.0.id().to_string(), title]).output().expect("the helper runs");
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8(output.stdout).expect("the answer is text")
    }

    /// What the helper answers for an OpenCode of this home whose terminal shows the title.
    fn shown(&self, title: &str) -> String {
        self.asked(&[("HOME", &self.scratch.0.to_string_lossy())], &[], title)
    }

    fn found(&self, id: &str) -> String {
        format!("session {id}\n{}\n", self.path.display())
    }

    fn rows(&self, seconds: &str, budget: &str, position: &str) -> Command {
        helper(&["opencode-rows", &self.path.to_string_lossy(), "ses_a", seconds, budget, position])
    }

    fn read(&self, position: &str) -> Vec<String> {
        lines(self.rows("0", "1000000", position))
    }
}

/// A process that stands for the OpenCode of a terminal: a shell that waits, with the environment and arguments given.
struct Running(Child);

impl Running {
    fn start(variables: &[(&str, &str)], arguments: &[&str]) -> Self {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "echo ready; read -r _", "opencode"]).args(arguments).env_clear().envs(variables.iter().copied());
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("the stand-in starts");
        let mut ready = [0_u8; 6];
        std::io::Read::read_exact(child.stdout.as_mut().expect("its output is ours"), &mut ready).expect("the stand-in runs");
        Self(child)
    }
}

impl Drop for Running {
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

fn lines(mut command: Command) -> Vec<String> {
    let output = command.output().expect("the helper runs");
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).expect("the answer is text").lines().map(ToString::to_string).collect()
}

fn line(seq: i64, kind: &str, data: &str, parts: &str) -> String {
    format!("M\t{seq}\t{{\"id\":\"msg_{seq}\",\"type\":\"{kind}\",\"seq\":{seq},\"data\":{data},\"parts\":[{parts}]}}")
}

fn second_talk() -> [String; 2] {
    [line(13, "user", "{\"text\":\"two\"}", ""), line(15, "assistant", "{\"content\":[]}", "{\"ordinal\":0,\"data\":{\"type\":\"text\",\"text\":\"second\"}}")]
}

#[test]
fn a_title_only_one_session_shows_names_it() {
    let store = Store::new();
    store.session("ses_a", "Myé \"quoted\" name that is quite long, longer than forty").session("ses_b", "Greeting").session("ses_c", "two  words\n");
    assert_eq!(store.shown("OC | Greeting"), store.found("ses_b"));
    assert_eq!(store.shown("OC | Myé \"quoted\" name that is quite long,…"), store.found("ses_a"));
    assert_eq!(store.shown("OC | two  words"), store.found("ses_c"), "a control character is shown as a space, and an end space is lost");
}

#[test]
fn a_title_is_cut_after_37_units_when_it_has_more_than_40() {
    let store = Store::new();
    let (forty, more) = ("a".repeat(40), "b".repeat(41));
    let split = format!("{}😀 more text", "c".repeat(36));
    store.session("ses_forty", &forty).session("ses_more", &more).session("ses_split", &split);
    assert_eq!(store.shown(&format!("OC | {forty}")), store.found("ses_forty"));
    assert_eq!(store.shown(&format!("OC | {}…", "b".repeat(37))), store.found("ses_more"));
    assert_eq!(store.shown(&format!("OC | {}\u{fffd}…", "c".repeat(36))), store.found("ses_split"));
}

#[test]
fn a_title_that_two_sessions_show_is_several_even_when_one_is_a_child_or_they_differ_after_the_cut() {
    let store = Store::new();
    store.session("ses_a", "Greeting").child("ses_b", "Greeting", Some("ses_a"));
    store.session("ses_c", &format!("{}one", "d".repeat(40))).session("ses_d", &format!("{}two", "d".repeat(40)));
    let several = format!("several\n{}\n", store.path.display());
    assert_eq!(store.shown("OC | Greeting"), several);
    assert_eq!(store.shown(&format!("OC | {}…", "d".repeat(37))), several);
}

#[test]
fn the_start_screen_has_no_conversation_and_an_unknown_title_is_not_told() {
    let store = Store::new();
    store.session("ses_a", "Greeting");
    assert_eq!(store.shown("OpenCode"), format!("none\n{}\n", store.path.display()));
    for title in ["OC | Another", "OC | ", "OC | Greetin", "Greeting", "~/work", ""] {
        assert_eq!(store.shown(title), CANT_TELL, "{title:?}");
    }
}

#[test]
fn the_database_is_the_one_the_process_names() {
    let store = Store::at("data/opencode/opencode.db");
    store.session("ses_a", "Greeting");
    let home = store.scratch.0.to_string_lossy().into_owned();
    let (data, file) = (format!("{home}/data"), store.path.to_string_lossy().into_owned());
    let ask = |variables: &[(&str, &str)]| store.asked(variables, &[], "OC | Greeting");
    assert_eq!(ask(&[("HOME", "/nowhere"), ("XDG_DATA_HOME", &data)]), store.found("ses_a"));
    assert_eq!(ask(&[("HOME", "/nowhere"), ("XDG_DATA_HOME", "/nowhere"), ("OPENCODE_DB", &file)]), store.found("ses_a"));
    for refused in [&[("HOME", home.as_str())][..], &[("HOME", &home), ("XDG_DATA_HOME", "data")], &[("XDG_DATA_HOME", &data), ("OPENCODE_DB", "other.db")], &[("XDG_DATA_HOME", &data), ("OPENCODE_DB", ":memory:")], &[]] {
        assert_eq!(ask(refused), CANT_TELL, "{refused:?}");
    }
}

#[test]
fn a_process_that_uses_another_server_is_not_told() {
    let store = Store::new();
    store.session("ses_a", "Greeting");
    let home = store.scratch.0.to_string_lossy().into_owned();
    for arguments in [&["--server", "http://10.0.0.1:1"][..], &["--server=http://10.0.0.1:1"], &["-c", "--server", "x"]] {
        assert_eq!(store.asked(&[("HOME", &home)], arguments, "OC | Greeting"), CANT_TELL, "{arguments:?}");
    }
    assert_eq!(store.asked(&[("HOME", &home)], &["--session", "ses_other"], "OC | Greeting"), store.found("ses_a"));
}

#[test]
fn a_database_of_another_shape_is_an_unknown_schema() {
    for change in ["DELETE FROM migration", "ALTER TABLE session_part RENAME COLUMN data TO body", "DROP TABLE event_sequence"] {
        let store = Store::new();
        store.session("ses_a", "Greeting").db.execute_batch(change).expect("the shape changes");
        assert_eq!(store.shown("OC | Greeting"), "unknown schema\n", "{change}");
        let output = store.rows("0", "1000", "tail:2").output().expect("the helper runs");
        assert_eq!((output.status.code(), output.stdout.len()), (Some(3), 0), "{change}");
    }
    let store = Store::at("elsewhere/opencode.db");
    let file = store.scratch.0.join(".local/share/opencode/opencode.db");
    fs::create_dir_all(file.parent().expect("it has a folder")).expect("the folder is created");
    fs::write(&file, "not a database, but long enough to have the header of one ".repeat(20)).expect("the file is written");
    assert_eq!(store.shown("OC | Greeting"), "unknown schema\n");
}

#[test]
fn the_sessions_of_a_folder_come_newest_first_with_what_was_last_asked() {
    let store = Store::new();
    store.listed("ses_a", Some("Greeting"), "/work", 10).listed("ses_b", Some("Greeting"), "/work", 30).listed("ses_c", None, "/work", 20);
    store.listed("ses_other", Some("Greeting"), "/work/deeper", 40).child("ses_child", "Sub-agent", Some("ses_a"));
    store.asks("ses_a", 1, "{\"text\":\"first\"}").asks("ses_a", 5, "{\"text\":\"say \\\"hi\\\"\\nplease\"}").asks("ses_b", 1, "{\"files\":[]}");
    let [newest, unnamed, oldest] = [
        r#"{"id":"ses_b","title":"Greeting","updated":30,"asked":null}"#,
        r#"{"id":"ses_c","title":null,"updated":20,"asked":null}"#,
        r#"{"id":"ses_a","title":"Greeting","updated":10,"asked":"say \"hi\"\nplease"}"#,
    ];
    assert_eq!(lines(store.sessions("/work", "20")), [newest, unnamed, oldest]);
    assert_eq!(lines(store.sessions("/work", "1")), [newest]);
    assert_eq!(lines(store.sessions("/elsewhere", "20")), Vec::<String>::new());
}

#[test]
fn a_long_message_is_cut_between_characters() {
    let store = Store::new();
    store.listed("ses_a", Some("Greeting"), "/work", 10).asks("ses_a", 1, &format!("{{\"text\":\"{}\"}}", "é".repeat(500)));
    let said = format!("\"asked\":\"{}\"}}", "é".repeat(200));
    assert!(lines(store.sessions("/work", "20"))[0].ends_with(&said));
}

#[cfg(unix)]
#[test]
fn a_folder_reached_through_a_link_is_the_one_it_leads_to() {
    let store = Store::new();
    let real = store.scratch.0.join("real");
    fs::create_dir_all(&real).expect("the folder is created");
    let link = store.scratch.0.join("link");
    std::os::unix::fs::symlink(&real, &link).expect("the link is made");
    let real = fs::canonicalize(&real).expect("the folder is there");
    store.listed("ses_a", Some("Greeting"), &real.to_string_lossy(), 10);
    assert_eq!(lines(store.sessions(&link.to_string_lossy(), "20")).len(), 1);
}

#[test]
fn a_list_of_sessions_refuses_what_is_no_folder_or_no_count() {
    let store = Store::new();
    for (folder, most) in [("work", "20"), ("", "20"), ("/wo\nrk", "20"), ("/work", "0"), ("/work", "101"), ("/work", "-1")] {
        let output = store.sessions(folder, most).output().expect("the helper runs");
        assert_eq!((output.status.code(), output.stdout.len()), (Some(2), 0), "{folder:?} {most:?}");
    }
    store.db.execute_batch("DELETE FROM migration").expect("the shape changes");
    let output = store.sessions("/work", "20").output().expect("the helper runs");
    assert_eq!((output.status.code(), output.stdout.len()), (Some(3), 0));
}

#[test]
fn the_latest_messages_come_oldest_first_with_where_to_go_on() {
    let store = Store::new();
    store.talk();
    let [question, answer] = second_talk();
    assert_eq!(store.read("tail:2"), [question, answer, "C\t16\t22\t15\t-\t13\t1".to_string()]);
    assert_eq!(store.read("tail:4").last().map(String::as_str), Some("C\t16\t22\t15\t-\t4\t0"));
    assert_eq!(store.read("tail:9").len(), 5);
}

#[test]
fn a_session_with_no_message_yet_answers_where_to_go_on() {
    let store = Store::new();
    store.session("ses_a", "Greeting");
    assert_eq!(store.read("tail:2"), ["C\t0\t0\t0\t-\t-\t0"]);
}

#[test]
fn the_budget_stops_the_page_after_the_message_that_crosses_it() {
    let store = Store::new();
    store.talk();
    assert_eq!(lines(store.rows("0", "1", "tail:4")), [second_talk()[1].clone(), "C\t16\t22\t15\t-\t15\t1".to_string()]);
}

#[test]
fn the_messages_before_one_are_given_and_the_first_says_there_is_no_more() {
    let store = Store::new();
    store.talk();
    let earlier = store.read("before:13:5");
    assert_eq!(earlier.len(), 3);
    assert_eq!(earlier[0], line(4, "user", "{\"text\":\"one\"}", ""));
    assert_eq!(earlier[2], "C\t16\t12\t7\t-\t4\t0");
}

#[test]
fn a_change_during_the_wait_brings_only_the_messages_that_changed() {
    let store = Store::new();
    store.talk().message(17, "assistant", 30, "{\"content\":[]}").part(17, 0, 31, "{\"type\":\"tool\",\"state\":\"running\"}").count(18);
    let waiting = store.rows("20", "1000000", "from:18:31:17:-").stdout(Stdio::piped()).spawn().expect("the helper waits");
    std::thread::sleep(Duration::from_millis(150));
    store.db.execute_batch("BEGIN").expect("one change");
    store.part(17, 0, 40, "{\"type\":\"tool\",\"state\":\"completed\"}").message(19, "idle", 41, "{\"outcome\":\"succeeded\"}").count(19);
    let written = Instant::now();
    store.db.execute_batch("COMMIT").expect("the change lands");
    let output = waiting.wait_with_output().expect("the helper answers");
    assert!(written.elapsed() < Duration::from_secs(2), "it answers soon after the change");
    let text = String::from_utf8(output.stdout).expect("the answer is text");
    let tool = line(17, "assistant", "{\"content\":[]}", "{\"ordinal\":0,\"data\":{\"type\":\"tool\",\"state\":\"completed\"}}");
    assert_eq!(text.lines().collect::<Vec<_>>(), [tool.as_str(), &line(19, "idle", "{\"outcome\":\"succeeded\"}", ""), "C\t19\t41\t19\t-\t17\t1"]);
}

#[test]
fn a_change_that_shows_nothing_only_moves_the_counter_and_no_change_says_nothing() {
    let store = Store::new();
    store.talk();
    assert_eq!(store.read("from:16:22:15:-"), Vec::<String>::new());
    store.count(17);
    assert_eq!(store.read("from:16:23:15:-"), ["C\t17\t23\t15\t-\t-\t1"]);
}

#[test]
fn a_message_taken_back_is_hidden_with_what_follows_and_each_change_of_that_is_a_reset() {
    let store = Store::new();
    store.talk().revert(Some("msg_13")).count(17);
    assert_eq!(store.read("from:16:22:15:-"), ["R"]);
    let left = store.read("tail:9");
    assert_eq!((left.len(), left[2].as_str()), (3, "C\t17\t12\t7\t13\t4\t0"));
    assert_eq!(store.read("from:17:12:7:13"), Vec::<String>::new());
    store.revert(None).count(18);
    assert_eq!(store.read("from:17:12:7:13"), ["R"]);
}

#[test]
fn reasoning_system_messages_and_credentials_are_in_no_output() {
    let store = Store::new();
    store.talk().message(16, "system", 23, "{\"text\":\"never-print-this\"}").part(15, 1, 23, "{\"type\":\"reasoning\",\"text\":\"never-print-this\"}").count(17);
    let shown = store.shown("OC | Talk");
    let all = [store.read("tail:9").join("\n"), store.read("from:16:22:15:-").join("\n"), shown].join("\n");
    assert!(!all.contains(SECRET), "{all}");
}

#[test]
fn the_database_is_left_as_it_was() {
    let store = Store::new();
    store.talk();
    let bytes = |suffix: &str| fs::read(format!("{}{suffix}", store.path.display())).expect("the file is read");
    let before = (bytes(""), bytes("-wal"));
    store.shown("OC | Talk");
    store.read("tail:9");
    assert!(before == (bytes(""), bytes("-wal")));
}

#[test]
fn a_string_over_64_kib_is_left_out() {
    let store = Store::new();
    store.talk().part(15, 0, 23, &format!("{{\"type\":\"text\",\"text\":\"{}\"}}", "x".repeat(70_000)));
    let read = store.read("tail:1");
    assert!(read[0].len() < 1000 && read[0].contains("{\"elided\":{"), "{}", read[0].len());
}

#[test]
fn a_row_whose_text_is_not_json_is_given_as_null_and_the_others_stay() {
    let store = Store::new();
    store.talk().message(17, "user", 30, "{broken\n").count(18);
    let read = store.read("tail:2");
    assert_eq!(read[1], line(17, "user", "null", ""));
    assert_eq!(read.len(), 3);
}

#[test]
fn a_refused_argument_prints_nothing() {
    let store = Store::new();
    store.talk();
    let file = store.path.to_string_lossy().into_owned();
    let refused: &[&[&str]] = &[
        &["opencode-session"],
        &["opencode-session", "0", "OpenCode"],
        &["opencode-session", "x", "OpenCode"],
        &["opencode-session", "7"],
        &["opencode-rows", "opencode.db", "ses_a", "0", "9", "tail:1"],
        &["opencode-rows", &file, "a", "0", "9", "tail:1"],
        &["opencode-rows", &file, "ses_a'--", "0", "9", "tail:1"],
        &["opencode-rows", &file, "ses_a", "601", "9", "tail:1"],
        &["opencode-rows", &file, "ses_a", "0", "0", "tail:1"],
        &["opencode-rows", &file, "ses_a", "0", "9", "tail:0"],
        &["opencode-rows", &file, "ses_a", "0", "9", "tail:1001"],
        &["opencode-rows", &file, "ses_a", "0", "9", "before:1"],
        &["opencode-rows", &file, "ses_a", "0", "9", "from:1:2:3"],
        &["opencode-rows", &file, "ses_a", "0", "9", "from:1:2:3:x"],
        &["opencode-rows", &file, "ses_a", "0", "9"],
    ];
    for arguments in refused {
        let output = helper(arguments).output().expect("the helper runs");
        assert_eq!((output.status.code(), output.stdout.len()), (Some(2), 0), "{arguments:?}");
    }
    let missing = Path::new(&file).with_file_name("other.db");
    let output = helper(&["opencode-rows", &missing.to_string_lossy(), "ses_a", "0", "9", "tail:1"]).output().expect("the helper runs");
    assert_eq!(output.status.code(), Some(3));
}
