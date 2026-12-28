//! Drives `pi-session` the way the plugin does: the pid of a terminal's Pi in, the session it writes to out. The record
//! is the one herdr-core 0.1.23 wrote for a real Pi 1.11.0 (its token replaced); the process asked about is the test's
//! own, which is alive and belongs to the helper's user. Test design:
//!
//! | Case                       | Input                                                              | Asserts                          |
//! | the reported session       | a record of this process naming a session id                       | the id and its `<time>_<id>.jsonl` |
//! | the folder Pi names        | `--session-dir`, `--agent-dir`, both, a session file's own path     | the file in that folder          |
//! | flags after the session    | the restriction flags Pi repeats, one of them `--session`           | the first `--session`             |
//! | a folder with a space      | a project `/home/me/My Project: x`                                  | Pi's folder name for it          |
//! | no conversation yet        | no word for the pid, a null record                                 | "can't tell"                     |
//! | a process that has gone    | `gone_since` set, another start time (Linux), another pid            | "can't tell"                     |
//! | two answers                | two cores naming another session for the pid; two files of one id   | "can't tell"                     |
//! | one answer twice           | two cores naming the same session for the pid                       | the session                      |
//! | not a session              | another program's argv, an unknown flag first, a relative folder, an id that is no UUID, no value | "can't tell" |
//! | not a file                 | no file of the id, a folder or a symlink of its name                | "can't tell"                     |
//! | a broken core file         | malformed JSON or a folder beside a good core                      | the good core's session          |
//! | the token                  | the record's token                                                 | in no output                     |
//! | where the state is         | `XDG_STATE_HOME`, one that is not absolute, no `HOME`               | read there; from `HOME`; "can't tell" |
//! | refused pids               | 0, a word, none, two                                               | exit 2, nothing printed          |
//! | read back                  | the file answered, given to `follow`                               | its line                         |
//! | PiG                        | `pig --session <id>`, its own folder; Pi's words                    | the file in `~/.pig`; "can't tell" |
//! | oh-my-pi                   | `<program> --restore <file> [flags]`, also below a launcher's words | the file                         |
//! | oh-my-pi with no session   | the program alone, a relative file, a name that is not a session's  | "can't tell"                     |
//! | Prime                      | `prime-agent --resume <file>`, the file named by its id alone       | the file                         |
//! | Prime at its list          | `--resume` with no file, anything after it, another program         | "can't tell"                     |
#![cfg(unix)]

use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Command, id as own_pid};
use std::sync::atomic::{AtomicU32, Ordering};

const BIN: &str = env!("CARGO_BIN_EXE_reader-helper");
const SESSION: &str = "01a2b576-a2e9-70f5-97d3-9673004d797a";
const OTHER: &str = "01a2b577-16c1-70f5-97d3-967432da9b55";
const STAMP: &str = "2026-12-27T03-06-20-778Z";
const TOKEN: &str = "never-print-this";
const CANT_TELL: &str = "can't tell\n";

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!("reader-helper-pi-{}-{}", own_pid(), NEXT.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&path).expect("the scratch folder is created under the temp folder");
        Self(path)
    }

    /// The state file of the core called `name`.
    fn core(&self, name: &str) -> PathBuf {
        self.0.join(".local/state/herdr-core").join(name).join("terminals.json")
    }

    /// A Pi session file in `folder`, a path below the scratch home.
    fn session(&self, folder: &str, id: &str) -> PathBuf {
        let file = self.0.join(folder).join(format!("{STAMP}_{id}.jsonl"));
        write(&file, "{\"type\":\"session\"}\n");
        file
    }

    fn text(&self, path: &str) -> String {
        self.0.join(path).to_string_lossy().into_owned()
    }

    fn asked(&self) -> String {
        self.asked_by("pi-session")
    }

    /// What `command` answers for the test's own process.
    fn asked_by(&self, command: &str) -> String {
        let (code, out) = run(&[command, &own_pid().to_string()], &[("HOME", &self.text(""))]);
        assert_eq!(code, 0);
        assert!(!out.contains(TOKEN));
        out
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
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

/// When this process started, as herdr-core records it: field 22 of its stat file on Linux.
fn own_start() -> u64 {
    if !cfg!(target_os = "linux") {
        return 1;
    }
    let stat = fs::read_to_string("/proc/self/stat").expect("the process has a stat file");
    let after_name = stat.rsplit_once(") ").expect("the name ends in a parenthesis").1;
    after_name.split(' ').nth(19).and_then(|text| text.parse().ok()).expect("field 22 is a number")
}

struct Record<'a> {
    pid: u32,
    start: u64,
    argv: &'a [&'a str],
    cwd: &'a str,
    gone_since: &'a str,
}

impl<'a> Record<'a> {
    fn of(argv: &'a [&'a str]) -> Self {
        Self { pid: own_pid(), start: own_start(), argv, cwd: "/work", gone_since: "null" }
    }

    fn json(&self) -> String {
        let Self { pid, start, argv, cwd, gone_since } = self;
        format!(
            r#"{{"owner":{{"pid":{pid},"start":{start}}},"ancestors":[{{"pid":1,"start":2}}],"argv":{argv:?},"reported_cwd":{cwd:?},"owner_cwd":{cwd:?},"gone_since":{gone_since}}}"#
        )
    }
}

/// A core's state: a terminal that reported nothing, one with no `resume`, and one whose Pi reported `record`.
fn state(record: &str) -> String {
    let pid = own_pid();
    format!(
        r#"{{"next_id":4,"holder":{{"started_ms":1}},"terminals":{{
        "1":{{"address":"t1","argv":["bash"],"resume":{{"token":"{TOKEN}","user":"1000","root":{{"pid":7,"start":8}},"words":{{}},"launch":null,"rearmed":false}}}},
        "2":{{"address":"t2","argv":["bash"],"resume":null}},
        "3":{{"address":"t3","argv":["bash"],"resume":{{"token":"{TOKEN}","user":"1000","root":{{"pid":9,"start":8}},"words":{{"{pid}":{{"time":1798340801,"offset":9121,"record":{record}}}}},"launch":null,"rearmed":false}}}}
        }},"drafts":{{}}}}"#
    )
}

fn answer(id: &str, file: &Path) -> String {
    format!("{id}\n{}\n", file.display())
}

const DEFAULT_FOLDER: &str = ".pi/agent/sessions/--work--";
const REPORTED: &[&str] = &["pi", "--session", SESSION];

#[test]
fn pi_session_prints_the_session_pi_reported_to_the_core_and_its_file() {
    let scratch = Scratch::new();
    let file = scratch.session(DEFAULT_FOLDER, SESSION);
    scratch.session(DEFAULT_FOLDER, OTHER);
    write(&scratch.core("default"), &state(&Record::of(REPORTED).json()));
    assert_eq!(scratch.asked(), answer(SESSION, &file));
}

#[test]
fn pi_session_finds_the_file_in_the_folder_pi_names() {
    let scratch = Scratch::new();
    let (custom, agent) = (scratch.text("my sessions"), scratch.text("other-agent"));
    let in_custom = scratch.session("my sessions", SESSION);
    let in_agent = scratch.session("other-agent/sessions/--work--", SESSION);
    let elsewhere = scratch.session("else/where", OTHER);
    let path = elsewhere.to_string_lossy().into_owned();
    let cases: [(&[&str], &str, &Path); 4] = [
        (&["pi", "--session-dir", &custom, "--session", SESSION], SESSION, &in_custom),
        (&["pi", "--agent-dir", &agent, "--session", SESSION], SESSION, &in_agent),
        (&["pi", "--agent-dir", &agent, "--session-dir", &custom, "--session", SESSION], SESSION, &in_custom),
        (&["pi", "--session", &path], OTHER, &elsewhere),
    ];
    for (argv, id, file) in cases {
        write(&scratch.core("default"), &state(&Record::of(argv).json()));
        assert_eq!(scratch.asked(), answer(id, file), "{argv:?}");
    }
}

#[test]
fn pi_session_reads_the_first_session_flag_and_none_of_the_flags_after_it() {
    let scratch = Scratch::new();
    let file = scratch.session(DEFAULT_FOLDER, SESSION);
    let argv = ["pi", "--session", SESSION, "--tools", "read", "--system-prompt", "--session", OTHER];
    write(&scratch.core("default"), &state(&Record::of(&argv).json()));
    assert_eq!(scratch.asked(), answer(SESSION, &file));
}

#[test]
fn pi_session_names_a_projects_folder_as_pi_does() {
    let scratch = Scratch::new();
    let file = scratch.session(".pi/agent/sessions/--home-me-My Projeção- x--", SESSION);
    write(&scratch.core("default"), &state(&Record { cwd: "/home/me/My Projeção: x", ..Record::of(REPORTED) }.json()));
    assert_eq!(scratch.asked(), answer(SESSION, &file));
}

#[test]
fn pi_session_cannot_tell_a_pi_that_reported_no_session_or_has_gone() {
    let scratch = Scratch::new();
    scratch.session(DEFAULT_FOLDER, SESSION);
    let mut cases = vec![
        "null".to_string(),
        Record { gone_since: "1798340801", ..Record::of(REPORTED) }.json(),
        Record { pid: own_pid() + 1, ..Record::of(REPORTED) }.json(),
    ];
    if cfg!(target_os = "linux") {
        cases.push(Record { start: own_start() + 1, ..Record::of(REPORTED) }.json());
    }
    for record in cases {
        write(&scratch.core("default"), &state(&record));
        assert_eq!(scratch.asked(), CANT_TELL, "{record}");
    }
    write(&scratch.core("default"), r#"{"next_id":1,"terminals":{}}"#);
    assert_eq!(scratch.asked(), CANT_TELL);
}

#[test]
fn pi_session_cannot_tell_between_two_answers_but_takes_the_same_one_twice() {
    let scratch = Scratch::new();
    let file = scratch.session(DEFAULT_FOLDER, SESSION);
    scratch.session(DEFAULT_FOLDER, OTHER);
    write(&scratch.core("default"), &state(&Record::of(REPORTED).json()));
    write(&scratch.core("work"), &state(&Record::of(REPORTED).json()));
    assert_eq!(scratch.asked(), answer(SESSION, &file));
    write(&scratch.core("work"), &state(&Record::of(&["pi", "--session", OTHER]).json()));
    assert_eq!(scratch.asked(), CANT_TELL);
    fs::remove_file(scratch.core("work")).expect("the second core's file is removed");
    write(&scratch.0.join(DEFAULT_FOLDER).join(format!("2026-12-28T00-00-00-000Z_{SESSION}.jsonl")), "{}\n");
    assert_eq!(scratch.asked(), CANT_TELL);
}

#[test]
fn pi_session_cannot_tell_from_an_argv_that_is_not_the_one_pi_reports() {
    let scratch = Scratch::new();
    scratch.session(DEFAULT_FOLDER, SESSION);
    scratch.session("sessions", SESSION);
    let cases: [&[&str]; 9] = [
        &[],
        &["claude", "--session", SESSION],
        &["pi"],
        &["pi", "--session"],
        &["pi", "--offline", "--session", SESSION],
        &["pi", "--session-dir", "sessions", "--session", SESSION],
        &["pi", "--session", "my-session"],
        &["pi", "--session", "../--work--/x.jsonl"],
        &["pi", "--session", "/no/such/file.jsonl"],
    ];
    for argv in cases {
        write(&scratch.core("default"), &state(&Record::of(argv).json()));
        assert_eq!(scratch.asked(), CANT_TELL, "{argv:?}");
    }
}

#[test]
fn pi_session_cannot_tell_when_no_regular_file_holds_the_session() {
    let scratch = Scratch::new();
    write(&scratch.core("default"), &state(&Record::of(REPORTED).json()));
    assert_eq!(scratch.asked(), CANT_TELL);
    let folder = scratch.0.join(DEFAULT_FOLDER);
    let named = folder.join(format!("{STAMP}_{SESSION}.jsonl"));
    fs::create_dir_all(&named).expect("a folder of the file's name is created");
    assert_eq!(scratch.asked(), CANT_TELL);
    fs::remove_dir(&named).expect("the folder is removed");
    let outside = scratch.session("outside", SESSION);
    symlink(&outside, &named).expect("the symlink is created");
    assert_eq!(scratch.asked(), CANT_TELL);
}

#[test]
fn pi_session_passes_over_a_core_whose_state_cannot_be_read() {
    let scratch = Scratch::new();
    let file = scratch.session(DEFAULT_FOLDER, SESSION);
    write(&scratch.core("default"), &state(&Record::of(REPORTED).json()));
    write(&scratch.core("broken"), "{\"terminals\":{\"1\":");
    write(&scratch.core("changed"), "{\"terminals\":[1]}");
    fs::create_dir_all(scratch.core("folder")).expect("a folder of the state's name is created");
    assert_eq!(scratch.asked(), answer(SESSION, &file));
}

#[test]
fn pi_session_reads_the_state_where_the_core_keeps_it() {
    let scratch = Scratch::new();
    let file = scratch.session(DEFAULT_FOLDER, SESSION);
    let pid = own_pid().to_string();
    let (home, state_home) = (scratch.text(""), scratch.text("state"));
    write(&scratch.0.join("state/herdr-core/default/terminals.json"), &state(&Record::of(REPORTED).json()));
    let asked = |environment: &[(&str, &str)]| run(&["pi-session", &pid], environment);
    assert_eq!(asked(&[("HOME", &home), ("XDG_STATE_HOME", &state_home)]), (0, answer(SESSION, &file)));
    assert_eq!(asked(&[("HOME", &home)]), (0, CANT_TELL.to_string()));
    assert_eq!(asked(&[]), (0, CANT_TELL.to_string()));
    write(&scratch.core("default"), &state(&Record::of(REPORTED).json()));
    assert_eq!(asked(&[("HOME", &home), ("XDG_STATE_HOME", "state")]), (0, answer(SESSION, &file)));
}

#[test]
fn pi_session_refuses_what_is_not_a_pid() {
    for args in [&["pi-session"][..], &["pi-session", "0"], &["pi-session", "me"], &["pi-session", "4242", "/root"]] {
        assert_eq!(run(args, &[]), (2, String::new()), "{args:?}");
    }
}

#[test]
fn follow_reads_the_file_pi_session_names_and_refuses_a_name_that_is_not_pis() {
    let scratch = Scratch::new();
    let folder = ".pi/agent/sessions/--home-me-My Project--";
    let file = scratch.session(folder, SESSION).to_string_lossy().into_owned();
    let root = scratch.text(".pi/agent/sessions");
    let (code, out) = run(&["follow", &root, "0", "1000", &file, "0"], &[]);
    assert_eq!(code, 0);
    assert!(out.starts_with("L\t0\t0\t19\t{\"type\":\"session\"}\n"), "{out}");
    for name in [format!("_{SESSION}.jsonl"), format!("a b_{SESSION}.jsonl"), format!("{STAMP}_x.jsonl"), format!("{STAMP}_{SESSION}.json")] {
        let other = scratch.0.join(folder).join(name);
        write(&other, "{}\n");
        assert_eq!(run(&["follow", &root, "0", "1000", &other.to_string_lossy(), "0"], &[]), (2, String::new()), "{}", other.display());
    }
}

#[test]
fn pig_session_reads_pis_report_and_folders_under_its_own_names() {
    let scratch = Scratch::new();
    let file = scratch.session(".pig/agent/sessions/--work--", SESSION);
    scratch.session(DEFAULT_FOLDER, SESSION);
    write(&scratch.core("default"), &state(&Record::of(&["pig", "--session", SESSION]).json()));
    assert_eq!(scratch.asked_by("pig-session"), answer(SESSION, &file));
    assert_eq!(scratch.asked(), CANT_TELL);
    write(&scratch.core("default"), &state(&Record::of(REPORTED).json()));
    assert_eq!(scratch.asked_by("pig-session"), CANT_TELL);
}

#[test]
fn omp_session_prints_the_file_after_the_first_restore_flag() {
    let scratch = Scratch::new();
    let file = scratch.session(".omp/agent/sessions/-work", SESSION);
    let other = scratch.session(".omp/agent/sessions/-work", OTHER);
    let (path, later) = (file.to_string_lossy().into_owned(), other.to_string_lossy().into_owned());
    let cases: [&[&str]; 4] = [
        &["/usr/bin/omp", "--restore", &path],
        &["omp", "--restore", &path, "--model", "x", "--cwd", "/work"],
        &["bun", "/opt/omp/cli.js", "--restore", &path],
        &["wrapper", "--", "omp", "--restore", &path, "--restore", &later],
    ];
    for argv in cases {
        write(&scratch.core("default"), &state(&Record::of(argv).json()));
        assert_eq!(scratch.asked_by("omp-session"), answer(SESSION, &file), "{argv:?}");
    }
}

#[test]
fn omp_session_cannot_tell_without_the_file_of_a_session() {
    let scratch = Scratch::new();
    let named = scratch.0.join(".omp/agent/sessions/-work/notes.jsonl");
    write(&named, "{}\n");
    let named = named.to_string_lossy().into_owned();
    let missing = scratch.text(&format!(".omp/agent/sessions/-work/{STAMP}_{SESSION}.jsonl"));
    let cases: [&[&str]; 6] =
        [&[], &["omp"], &["omp", "--restore"], &["omp", "--restore", "x.jsonl"], &["omp", "--restore", &named], &["omp", "--restore", &missing]];
    for argv in cases {
        write(&scratch.core("default"), &state(&Record::of(argv).json()));
        assert_eq!(scratch.asked_by("omp-session"), CANT_TELL, "{argv:?}");
    }
}

#[test]
fn prime_session_prints_the_one_file_prime_resumes() {
    let scratch = Scratch::new();
    let file = scratch.0.join(".prime/agent/sessions").join(format!("{SESSION}.jsonl"));
    write(&file, "{\"type\":\"session\"}\n");
    let path = file.to_string_lossy().into_owned();
    write(&scratch.core("default"), &state(&Record::of(&["prime-agent", "--resume", &path]).json()));
    assert_eq!(scratch.asked_by("prime-session"), answer(SESSION, &file));
    let root = scratch.text(".prime/agent");
    assert_eq!(run(&["follow", &root, "0", "1000", &path, "0"], &[]).0, 0);
    let cases: [&[&str]; 5] = [
        &["prime-agent"],
        &["prime-agent", "--resume"],
        &["prime-agent", "--resume", &path, "x"],
        &["prime-agent", "--resume", SESSION],
        &["pi", "--resume", &path],
    ];
    for argv in cases {
        write(&scratch.core("default"), &state(&Record::of(argv).json()));
        assert_eq!(scratch.asked_by("prime-session"), CANT_TELL, "{argv:?}");
    }
}

#[test]
fn the_commands_of_pis_family_refuse_what_is_not_a_pid() {
    for command in ["pig-session", "omp-session", "prime-session"] {
        for args in [&[command][..], &[command, "0"], &[command, "4242", "/root"]] {
            assert_eq!(run(args, &[]), (2, String::new()), "{args:?}");
        }
    }
}
