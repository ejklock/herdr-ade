//! The names of Codex's sessions, and the one its terminal's title shows.
//!
//! Codex names a session a moment after its first message, by that message or by a title the model writes, and again when
//! the person renames it. Each name is a line of `<codex home>/session_index.jsonl` (`rollout/src/session_index.rs` of
//! 0.180.0), written before the title changes. The title is by default `<name> | <folder>`, and only the folder for a session
//! without a name; a name of more than 48 characters is cut to 45 and `...` (`tui/src/chatwidget/status_surfaces.rs`).

use crate::args::open_without_following;
use serde::Deserialize;
use std::io::Read;
use std::path::Path;

const LARGEST_INDEX: u64 = 8 << 20;
/// The least characters of a name that was cut; what Codex counts as one may be several here.
const CUT_AT: usize = 45;
const AFTER_NAME: &str = " | ";
const AFTER_CUT_NAME: &str = "... | ";

/// A name a session was given.
#[derive(Deserialize)]
pub(crate) struct Named {
    pub id: String,
    #[serde(rename = "thread_name")]
    pub name: String,
}

/// Every name given to a session of the Codex home `sessions` is in, the oldest first; none where Codex keeps no index, or
/// one too large to read.
pub(crate) fn names(sessions: &Path) -> Vec<Named> {
    let read = || {
        let file = open_without_following(&sessions.with_file_name("session_index.jsonl")).ok()?;
        let metadata = file.metadata().ok().filter(|metadata| metadata.is_file() && metadata.len() <= LARGEST_INDEX)?;
        let mut text = String::new();
        file.take(metadata.len()).read_to_string(&mut text).ok()?;
        Some(text)
    };
    read().unwrap_or_default().lines().filter_map(|line| serde_json::from_str(line).ok()).collect()
}

/// Whether a title is the one Codex shows for a session of this name.
fn shows(title: &str, name: &str) -> bool {
    let name = name.trim();
    let whole = title.strip_prefix(name).is_some_and(|rest| rest.starts_with(AFTER_NAME));
    let cut = || {
        let mut heads = title.match_indices(AFTER_CUT_NAME).map(|(at, _)| &title[..at]);
        heads.any(|head| head.chars().count() >= CUT_AT && name.len() > head.len() && name.starts_with(head))
    };
    !name.is_empty() && (whole || cut())
}

/// The one session, among those `counts` takes, that had a name the title shows; none when no session or two had one.
pub(crate) fn shown<'a>(names: &'a [Named], title: &str, counts: impl Fn(&str) -> bool) -> Option<&'a str> {
    let mut ids = names.iter().filter(|named| counts(&named.id) && shows(title, &named.name)).map(|named| named.id.as_str());
    let first = ids.next()?;
    ids.all(|id| id == first).then_some(first)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_title_shows_a_name_whole_or_cut_before_the_folder() {
        let long = "Run the shell and then tell me a rather long story about it…";
        assert!(shows("Fix it | work", "Fix it"));
        assert!(shows("Fix | it | work", " Fix | it "));
        assert!(shows("Run the shell and then tell me a rather long ... | work", long));
        for (title, name) in [("work", "work"), ("work", "Fix it"), ("Fix it now | work", "Fix it"), ("Fix... | work", "Fix it"), ("Fix it | work", ""), (" | work", "")] {
            assert!(!shows(title, name), "{title} {name}");
        }
    }

    #[test]
    fn a_name_two_sessions_had_shows_neither() {
        let names = [("a", "One"), ("b", "Two"), ("a", "Three"), ("c", "Two")].map(|(id, name)| Named { id: id.into(), name: name.into() });
        assert_eq!(shown(&names, "One | w", |_| true), Some("a"));
        assert_eq!(shown(&names, "Three | w", |_| true), Some("a"));
        assert_eq!(shown(&names, "Two | w", |_| true), None);
        assert_eq!(shown(&names, "Two | w", |id| id != "c"), Some("b"));
        assert_eq!(shown(&names, "w", |_| true), None);
    }
}
