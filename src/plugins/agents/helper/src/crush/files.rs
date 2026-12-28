//! The files a person's message carries. Crush keeps a text pasted into its prompt of more than ten lines, or with a line of
//! more than a thousand characters, as a file `paste_<n>.txt` and leaves the message's own text empty, so that file is what
//! the person said. The bytes of any other are of no use to a reader and are left out. Measured on 1.2.1.

use serde::Deserialize;

/// A file as the message holds it.
#[derive(Deserialize)]
struct Held {
    #[serde(rename = "Path")]
    path: String,
    #[serde(rename = "Data")]
    data: String,
}

fn is_pasted(path: &str) -> bool {
    let number = path.strip_prefix("paste_").and_then(|rest| rest.strip_suffix(".txt"));
    number.is_some_and(|number| !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit()))
}

fn six_bits(byte: u8) -> Option<u32> {
    let value = match byte {
        b'A'..=b'Z' => byte - b'A',
        b'a'..=b'z' => byte - b'a' + 26,
        b'0'..=b'9' => byte - b'0' + 52,
        b'+' => 62,
        b'/' => 63,
        _ => return None,
    };
    Some(u32::from(value))
}

/// The bytes a base64 text stands for; none for a text that is not base64.
fn decoded(text: &str) -> Option<Vec<u8>> {
    let mut bytes = Vec::with_capacity(text.len() / 4 * 3);
    for four in text.trim_end_matches('=').as_bytes().chunks(4) {
        let bits = four.iter().try_fold(0, |bits, byte| Some(bits << 6 | six_bits(*byte)?))? << (6 * (4 - four.len()));
        bytes.extend_from_slice(&bits.to_be_bytes()[1..four.len()]);
    }
    Some(bytes)
}

/// The text a person pasted, by the JSON of a file their message carries; none for any other file.
pub(super) fn pasted_text(file: &str) -> Option<String> {
    let Held { path, data } = serde_json::from_str(file).ok()?;
    let bytes = if is_pasted(&path) { decoded(&data)? } else { return None };
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests {
    use super::pasted_text;

    fn file(path: &str, data: &str) -> String {
        format!(r#"{{"Path":"{path}","MIMEType":"text/plain","Data":"{data}"}}"#)
    }

    #[test]
    fn a_pasted_text_is_what_its_base64_stands_for() {
        for (data, text) in [("", ""), ("YQ==", "a"), ("YWI=", "ab"), ("YWJj", "abc"), ("w6nDow==", "éã"), ("Pz8/Pj4+", "???>>>")] {
            assert_eq!(pasted_text(&file("paste_12.txt", data)).as_deref(), Some(text), "{data}");
        }
    }

    #[test]
    fn any_other_file_is_none() {
        for path in ["paste_.txt", "paste_1.png", "notes.txt", "a/paste_1.txt"] {
            assert_eq!(pasted_text(&file(path, "YQ==")), None, "{path}");
        }
        assert_eq!(pasted_text(&file("paste_1.txt", "not base64")), None);
        assert_eq!(pasted_text("{}"), None);
    }
}
