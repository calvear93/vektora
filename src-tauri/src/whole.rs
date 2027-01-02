//! Writes a file whole, or leaves the one there was: also when the machine loses its power
//! in between, which a rename alone does not promise.

use std::fs;
use std::io::Write;
use std::path::Path;

/// Writes a text in a draft beside the file, waits until the disk has it, and moves it over
/// the file. A draft that cannot be finished is taken away.
pub fn write(path: &Path, draft: &Path, text: &str) -> std::io::Result<()> {
    let put = || {
        let mut file = fs::File::create(draft)?;

        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);

        fs::rename(draft, path)
    };

    put().inspect_err(|_| {
        let _ = fs::remove_file(draft);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_is_written_over_the_one_there_was() {
        let dir = tempfile::tempdir().unwrap();
        let (file, draft) = (dir.path().join("a.json"), dir.path().join("a.tmp"));

        write(&file, &draft, "a longer text").unwrap();
        write(&file, &draft, "two").unwrap();

        assert_eq!(fs::read_to_string(&file).unwrap(), "two");
        assert!(!draft.exists());
    }

    #[test]
    fn what_cannot_be_moved_leaves_no_draft() {
        let dir = tempfile::tempdir().unwrap();
        let (taken, draft) = (dir.path().join("taken"), dir.path().join("a.tmp"));

        // a folder with something in it is not written over
        fs::create_dir(&taken).unwrap();
        fs::write(taken.join("inside"), "x").unwrap();

        assert!(write(&taken, &draft, "one").is_err());
        assert!(!draft.exists());
        assert!(taken.join("inside").exists());
    }
}
