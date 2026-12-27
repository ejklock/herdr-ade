//! Drives `codex-sessions` over a folder of session files shaped as Codex 0.180.0 writes them. Test design:
//!
//! | Case                  | Input                                                       | Asserts                           |
//! | the order             | three sessions changed at different times, in two days      | the one changed last first        |
//! | the count             | the same, asked for two                                     | the first two                     |
//! | the folder            | another folder's session, a link to the folder              | left out; the same list           |
//! | a sub-agent           | a session another one's agent started                       | left out                          |
//! | the names             | an index that names a session twice, one with no name       | the last name, null               |
//! | the last message      | both kinds of session, one far from the end, one with none  | the text, null                    |
//! | another file          | a session that goes on in a second file                     | one line, with the newest file    |
//! | not sessions          | a file of another name, a broken first line, a link         | left out                          |
//! | refused               | a relative folder, a count of 0 and of 101, no such root    | exit 2, 2, 2 and 3                |
#![cfg(unix)]

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::{Command, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, UNIX_EPOCH};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const FIRST: &str = "01a2b81d-5c86-76d0-8835-2b6d3c0e66c1";
const SECOND: &str = "01a2b81e-118f-7fb2-b968-3ddd00ff38e8";
const THIRD: &str = "01a2b81f-0000-7000-8000-000000000003";
const WORK: &str = "/work";
const ITEM: &str = r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"TEXT"}]}}}"#;
const LEGACY: &str = r#"{"type":"event_msg","payload":{"type":"user_message","message":"TEXT"}}"#;

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-codex-list-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(path.join("sessions")).expect("the scratch folder is created under the temp folder");
        Self(fs::canonicalize(path).expect("the scratch folder has a path"))
    }

    fn sessions(&self) -> PathBuf {
        self.0.join("sessions")
    }

    /// A session's file of a day, last changed at `changed` seconds, begun in `folder` and holding `lines`.
    fn session(&self, day: &str, name: &str, changed: u64, folder: &str, lines: &[String]) -> PathBuf {
        let first = format!(r#"{{"type":"session_meta","payload":{{"cwd":"{folder}","source":"cli","base_instructions":{{"text":"x"}}}}}}"#);
        self.file(day, name, changed, &format!("{first}\n{}", lines.iter().map(|line| format!("{line}\n")).collect::<String>()))
    }

    fn file(&self, day: &str, name: &str, changed: u64, text: &str) -> PathBuf {
        let file = self.sessions().join(day).join(format!("rollout-2026-12-27T15-27-41-{name}.jsonl"));
        fs::create_dir_all(file.parent().expect("the file has a folder")).expect("its folder is created");
        fs::write(&file, text).expect("the file is written");
        File::open(&file).expect("the file opens").set_modified(UNIX_EPOCH + Duration::from_secs(changed)).expect("its time is set");
        file
    }

    fn list(&self, folder: &str, most: &str) -> Vec<serde_json::Value> {
        let (code, out) = run(&self.sessions(), folder, most);
        assert_eq!(code, Some(0));
        out.lines().map(|line| serde_json::from_str(line).expect("a line of JSON")).collect()
    }

    fn ids(&self, folder: &str, most: &str) -> Vec<String> {
        self.list(folder, most).iter().map(|listed| listed["id"].as_str().unwrap_or_default().to_string()).collect()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn run(sessions: &Path, folder: &str, most: &str) -> (Option<i32>, String) {
    let output = Command::new(BIN).arg("codex-sessions").arg(sessions).args([folder, most]).output().expect("the binary starts");
    (output.status.code(), String::from_utf8_lossy(&output.stdout).into_owned())
}

fn said(shape: &str, text: &str) -> String {
    shape.replace("TEXT", text)
}

#[test]
fn codex_sessions_lists_the_sessions_of_the_folder_the_one_changed_last_first() {
    let scratch = Scratch::new();
    scratch.session("2026/12/27", FIRST, 300, WORK, &[]);
    scratch.session("2026/12/27", SECOND, 100, WORK, &[]);
    scratch.session("2026/11/02", THIRD, 200, WORK, &[]);
    scratch.session("2026/12/27", "01a2b820-0000-7000-8000-000000000004", 400, "/other", &[]);
    assert_eq!(scratch.ids(WORK, "20"), [FIRST, THIRD, SECOND]);
    assert_eq!(scratch.ids(WORK, "2"), [FIRST, THIRD]);
    assert!(scratch.ids("/nowhere", "20").is_empty());
}

#[test]
fn codex_sessions_takes_a_folder_reached_through_a_link() {
    let scratch = Scratch::new();
    let real = scratch.0.join("project");
    fs::create_dir(&real).expect("the project's folder is created");
    std::os::unix::fs::symlink(&real, scratch.0.join("link")).expect("the link is made");
    scratch.session("2026/12/27", FIRST, 1, &real.to_string_lossy(), &[]);
    assert_eq!(scratch.ids(&scratch.0.join("link").to_string_lossy(), "20"), [FIRST]);
}

#[test]
fn codex_sessions_tells_the_name_the_last_message_the_time_and_the_file() {
    let scratch = Scratch::new();
    let index = [(FIRST, "Old"), (SECOND, "Other"), (FIRST, "New")].map(|(id, name)| format!(r#"{{"id":"{id}","thread_name":"{name}","updated_at":"x"}}"#));
    fs::write(scratch.0.join("session_index.jsonl"), index.join("\n")).expect("the index is written");
    let filler = format!(r#"{{"type":"response_item","payload":{{"type":"function_call_output","output":"{}"}}}}"#, "x".repeat(100_000));
    let file = scratch.session("2026/12/27", FIRST, 3, WORK, &[said(ITEM, "before"), said(ITEM, "Run it"), filler]);
    scratch.session("2026/12/27", SECOND, 2, WORK, &[said(LEGACY, &"y".repeat(300))]);
    scratch.session("2026/12/27", THIRD, 1, WORK, &[]);
    let listed = scratch.list(WORK, "20");
    assert_eq!(listed[0], serde_json::json!({"id": FIRST, "title": "New", "updated": 3000, "asked": "Run it", "file": file}));
    assert_eq!((listed[1]["title"].as_str(), listed[1]["asked"].as_str().map(str::len)), (Some("Other"), Some(200)));
    assert_eq!((&listed[2]["title"], &listed[2]["asked"]), (&serde_json::Value::Null, &serde_json::Value::Null));
}

#[test]
fn codex_sessions_tells_a_session_that_goes_on_in_another_file_once() {
    let scratch = Scratch::new();
    scratch.session("2026/12/27", FIRST, 1, WORK, &[]);
    let newest = scratch.session("2026/12/28", &format!("{FIRST}_{SECOND}"), 2, WORK, &[]);
    let listed = scratch.list(WORK, "20");
    assert_eq!(listed.len(), 1);
    assert_eq!((listed[0]["id"].as_str(), listed[0]["file"].as_str()), (Some(FIRST), newest.to_str()));
}

#[test]
fn codex_sessions_leaves_out_what_is_no_session_of_a_person() {
    let scratch = Scratch::new();
    scratch.file("2026/12/27", FIRST, 1, r#"{"payload":{"cwd":"/work","source":{"subagent":"review"}}}"#);
    scratch.file("2026/12/27", SECOND, 1, "{broken\n");
    scratch.session("notes/12/27", THIRD, 1, WORK, &[]);
    let elsewhere = scratch.0.join("elsewhere");
    fs::write(&elsewhere, r#"{"payload":{"cwd":"/work","source":"cli"}}"#).expect("the file is written");
    std::os::unix::fs::symlink(&elsewhere, scratch.sessions().join(format!("2026/12/27/rollout-2026-12-27T15-27-41-{THIRD}.jsonl"))).expect("the link is made");
    assert!(scratch.ids(WORK, "20").is_empty());
}

#[test]
fn codex_sessions_refuses_what_it_cannot_ask() {
    let scratch = Scratch::new();
    for (folder, most) in [("work", "20"), (WORK, "0"), (WORK, "101"), (WORK, "many")] {
        assert_eq!(run(&scratch.sessions(), folder, most), (Some(2), String::new()), "{folder} {most}");
    }
    assert_eq!(run(&scratch.0.join("none"), WORK, "20").0, Some(3));
}
