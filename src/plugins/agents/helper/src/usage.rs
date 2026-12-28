//! `usage`: the token totals of a transcript from an offset on, each message counted once.
//!
//! The rules are those of JavaScript's `JSON.parse`, because the plugin reads the same lines in TypeScript. A line
//! counts when it holds `"usage"`, parses as JSON and carries `message.usage` as an object; a key written twice takes
//! its last value; `usage` that is an array, a string, a number or null counts nothing for the line. A count is a
//! number that is whole and not negative: `2`, `2.0` and `2e0` are 2; `1.5`, `-3` and a string count nothing for
//! that field, and the other fields of the line still count. A count past the largest 64-bit integer stops at it.
//!
//! A message is the pair `message.id` and `requestId`, each of letters, digits and `_.-`; a line without either is not
//! counted. The first line of a pair counts and later lines of it do not, in this file and, through the `recent` keys
//! a scan prints and the next one is given, in the files after it. A line that counted nothing leaves its pair free
//! for a later line.
//!
//! Given a time, a scan counts only the messages whose first line was written then or later; a message whose line does
//! not say when is not counted either. The keys of those left out are remembered like any other.
//!
//! The tokens are also split into groups that are priced alike: by model, by fast mode, by whether the request's prompt
//! passed 100,000 tokens (a model may cost more there) and, for cache writes, by how long they last.

use crate::args::{Root, Transcript};
use crate::dates::millis_of;
use crate::failure::Failure;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};

const RECENT_KEYS: usize = 64;
const READ_BUFFER: usize = 256 * 1024;
const MARKER: &[u8] = b"\"usage\"";
const COUNTED_FIELDS: [&str; 4] = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];

/// A prompt of more tokens than this, cached ones included, is a long one.
const LONG_PROMPT: u64 = 100_000;
/// The most groups printed by name; the tokens of any other go to the group with no model's name.
const NAMED_GROUPS: usize = 32;

/// A token count as `JSON.parse` would give it: a whole, non-negative number counts as itself, anything else as
/// nothing.
fn count(value: Option<&Value>) -> u64 {
    let Some(Value::Number(number)) = value else { return 0 };
    if let Some(whole) = number.as_u64() {
        return whole;
    }
    match number.as_f64() {
        // A float cast to an integer stops at the largest one, which is the rule for a count that is too large.
        Some(float) if float.is_finite() && float >= 0.0 && float.fract() == 0.0 => float as u64,
        _ => 0,
    }
}

#[derive(Default)]
struct Totals {
    messages: u64,
    input: u64,
    output: u64,
    creation: u64,
    read: u64,
}

/// What makes tokens cost the same: the model (empty when it has no plain name), fast mode and a long prompt.
type Group = (String, bool, bool);

/// A group's tokens: input, output, cache read, cache write for 5 minutes and for an hour.
type GroupTokens = [u64; 5];

/// What one line counts: its message key, when it was written in milliseconds since 1970 where it says so, the four
/// counts, and the group its tokens are priced in.
struct Counted {
    key: String,
    at: Option<u64>,
    counts: [u64; 4],
    group: Group,
    tokens: GroupTokens,
}

fn is_id(text: &str) -> bool {
    !text.is_empty() && text.len() <= 128 && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
}

fn mentions_usage(line: &[u8]) -> bool {
    line.windows(MARKER.len()).any(|window| window == MARKER)
}

/// What a line that counts adds.
fn counted(line: &[u8]) -> Option<Counted> {
    if !mentions_usage(line) {
        return None;
    }
    let parsed: Value = serde_json::from_slice(line).ok()?;
    let request = parsed.get("requestId")?.as_str()?;
    let message = parsed.get("message")?;
    let id = message.get("id")?.as_str()?;
    let usage = message.get("usage")?.as_object()?;
    if !is_id(id) || !is_id(request) {
        return None;
    }
    let counts = COUNTED_FIELDS.map(|field| count(usage.get(field)));
    let [input, output, creation, read] = counts;
    let hour = usage.get("cache_creation").map_or(0, |writes| count(writes.get("ephemeral_1h_input_tokens"))).min(creation);
    let model = message.get("model").and_then(Value::as_str).filter(|name| is_id(name)).unwrap_or_default();
    let fast = usage.get("speed").and_then(Value::as_str) == Some("fast");
    let long = input.saturating_add(creation).saturating_add(read) > LONG_PROMPT;
    Some(Counted {
        key: format!("{id}:{request}"),
        at: parsed.get("timestamp").and_then(Value::as_str).and_then(millis_of),
        counts,
        group: (model.to_string(), fast, long),
        tokens: [input, output, read, creation - hour, hour],
    })
}

/// Adds a line's tokens to its group; nothing for a line without tokens.
fn add_to_group(groups: &mut BTreeMap<Group, GroupTokens>, group: Group, tokens: GroupTokens) {
    if tokens == [0; 5] {
        return;
    }
    let named = groups.contains_key(&group) || groups.keys().filter(|(model, ..)| !model.is_empty()).count() < NAMED_GROUPS;
    let kept = groups.entry(if named { group } else { Group::default() }).or_default();
    for (sum, count) in kept.iter_mut().zip(tokens) {
        *sum = sum.saturating_add(count);
    }
}

fn group_json(((model, fast, long), [input, output, read, minutes, hour]): (&Group, &GroupTokens)) -> String {
    format!(
        "{{\"model\":\"{model}\",\"fast\":{fast},\"long\":{long},\"input\":{input},\"output\":{output},\"cache_read\":{read},\"cache_write_5m\":{minutes},\"cache_write_1h\":{hour}}}"
    )
}

/// Scans the transcript from `offset` to its end and prints one JSON line: the totals of the range, where the next
/// scan starts, the last 64 keys seen, oldest first, and the tokens of each group priced alike. With `since`, in
/// milliseconds since 1970, only the messages written then or later count. `recent` are the keys a previous scan printed.
pub fn run(root: &Root, path: &Transcript, offset: u64, since: Option<u64>, recent: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let mut file = root.open(path)?;
    let size = file.metadata()?.len();
    if offset > size {
        return Err(Failure::refused("offset is past the end of the file"));
    }
    file.seek(SeekFrom::Start(offset))?;
    let mut reader = BufReader::with_capacity(READ_BUFFER, file.take(size - offset));
    let mut seen: HashSet<String> = recent.iter().cloned().collect();
    let mut order: Vec<String> = recent.to_vec();
    let mut totals = Totals::default();
    let mut groups = BTreeMap::new();
    let mut next = offset;
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = reader.read_until(b'\n', &mut line)?;
        if read == 0 || line.last() != Some(&b'\n') {
            break;
        }
        next += read as u64;
        line.pop();
        let Some(Counted { key, at, counts, group, tokens }) = counted(&line) else { continue };
        if !seen.insert(key.clone()) {
            continue;
        }
        order.push(key);
        if since.is_some_and(|since| at.is_none_or(|at| at < since)) {
            continue;
        }
        totals.messages += 1;
        let [input, output, creation, read] = counts;
        totals.input = totals.input.saturating_add(input);
        totals.output = totals.output.saturating_add(output);
        totals.creation = totals.creation.saturating_add(creation);
        totals.read = totals.read.saturating_add(read);
        add_to_group(&mut groups, group, tokens);
    }
    let last: Vec<String> = order[order.len().saturating_sub(RECENT_KEYS)..].iter().map(|key| format!("\"{key}\"")).collect();
    let models: Vec<String> = groups.iter().map(group_json).collect();
    writeln!(
        out,
        "{{\"messages\":{},\"input_tokens\":{},\"output_tokens\":{},\"cache_creation_input_tokens\":{},\"cache_read_input_tokens\":{},\"next\":{next},\"recent\":[{}],\"models\":[{}]}}",
        totals.messages,
        totals.input,
        totals.output,
        totals.creation,
        totals.read,
        last.join(","),
        models.join(",")
    )?;
    Ok(())
}
