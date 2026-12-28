//! When the other gooses of a person started a session, from the log each one keeps of its own:
//! `<state>/logs/cli/<date>/<start>.log`, a JSON object a line. Its second line says that a session started and whether it
//! was resumed; it names neither the session nor the folder.

use crate::args::open_without_following;
use crate::dates::millis_of;
use serde::Deserialize;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::time::{Duration, UNIX_EPOCH};

/// How much of a log's start is read; the two lines take some 400 bytes.
const HEAD: u64 = 4096;

#[derive(Deserialize)]
struct Record {
    timestamp: String,
    fields: Fields,
}

#[derive(Deserialize)]
struct Fields {
    message: String,
    session_type: Option<String>,
}

/// When a log says a session was made; none for one that made none.
fn made_at(log: &Path) -> Option<u64> {
    let mut head = Vec::new();
    open_without_following(log).ok()?.take(HEAD).read_to_end(&mut head).ok()?;
    let head = String::from_utf8_lossy(&head);
    let record = head.lines().filter_map(|line| serde_json::from_str::<Record>(line).ok()).find(|record| record.fields.message.ends_with("ession started"))?;
    let is_made = record.fields.session_type.is_some_and(|kind| kind != "resumed");
    // goose writes microseconds.
    is_made.then(|| millis_of(&format!("{}Z", record.timestamp.get(..23)?))).flatten()
}

/// The times, in order, at which a goose made a session as it started, from `since` on; `state` is goose's state folder.
pub(super) fn made_since(state: &Path, since: u64) -> Vec<u64> {
    let written = UNIX_EPOCH + Duration::from_millis(since);
    let entries = |folder: &Path| fs::read_dir(folder).into_iter().flatten().flatten().map(|entry| entry.path()).collect::<Vec<_>>();
    let logs = entries(&state.join("logs").join("cli")).into_iter().flat_map(|day| entries(&day));
    // A log last written before then is of a goose that ended before.
    let recent = logs.filter(|log| fs::symlink_metadata(log).and_then(|about| about.modified()).is_ok_and(|time| time >= written));
    let mut made: Vec<u64> = recent.filter_map(|log| made_at(&log)).filter(|time| *time >= since).collect();
    made.sort_unstable();
    made
}
