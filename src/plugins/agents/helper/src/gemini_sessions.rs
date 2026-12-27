//! `gemini-sessions`: the conversations of a folder for a person to choose from, when nothing tells which one a Gemini
//! process is in. The newest change comes first. One nobody wrote in is left out, as Gemini's own list does: every start
//! leaves one.

use crate::args::Root;
use crate::failure::Failure;
use crate::gemini_store::{Project, last_asked};
use crate::session_list::{Folder, Listed, count, last_said};
use serde::Deserialize;
use std::cmp::Reverse;
use std::io::Write;

#[derive(Deserialize)]
struct Change {
    #[serde(rename = "$set")]
    set: Named,
}

#[derive(Deserialize)]
struct Named {
    summary: String,
}

/// The summary Gemini gave the conversation in a line; none for a line of anything else.
fn summary_in(line: &str) -> Option<String> {
    let set = line.starts_with("{\"$set\":").then(|| serde_json::from_str::<Change>(line).ok())??;
    Some(set.set.summary).filter(|summary| !summary.trim().is_empty())
}

/// Prints the conversations Gemini keeps below `kept` of a folder, the one changed last first and at most `most`, one JSON
/// object a line: `id`, `title` (null for one Gemini did not sum up), `updated` in milliseconds, `asked`, the start of
/// what the person last wrote there, and `file`.
///
/// # Errors
/// Exit 2 for a refused argument; exit 3 when the folder the conversations are kept in is not there.
pub fn run(kept: &Root, folder: &str, most: &str, out: &mut impl Write) -> Result<(), Failure> {
    let folder = Folder::parse(folder)?;
    let most = count(most)?;
    let Some(project) = Project::of(kept.real(), &folder.real) else {
        return Ok(());
    };
    let mut found = project.conversations(0, &project.typed(0).unwrap_or_default());
    found.sort_by_key(|conversation| Reverse(conversation.changed));
    let written = found.into_iter().filter_map(|conversation| Some((last_asked(&conversation.file)?, conversation)));
    for (asked, conversation) in written.take(most as usize) {
        let title = last_said(&conversation.file, summary_in);
        let updated = i64::try_from(conversation.changed).unwrap_or_default();
        Listed { id: conversation.id, title, updated, asked: Some(asked), file: conversation.file.to_str().map(str::to_string) }.print(out)?;
    }
    Ok(())
}
