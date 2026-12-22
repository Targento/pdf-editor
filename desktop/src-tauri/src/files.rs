// Які файли відкриває програма. Тут лише чисті функції без Tauri: їх перевіряє `rustc --test src/files.rs` (desktop.yml).
use std::path::{Path, PathBuf};

/// Формати, що стають сторінками. Такий самий список у сторінці: isPdf, isWord, isBook в index.html.
pub const PAGES: &[&str] = &["pdf", "docx", "docm", "epub", "fb2", "fbz", "zip", "mobi", "azw", "azw3", "prc", "djvu", "djv"];
pub const IMAGES: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "bmp"];

/// Файли з аргументів запуску (шлях може бути відносним до теки, з якої запустили).
/// Розширення тут не перевіряємо: якщо формат не підтримується, про це скаже сторінка, а не мовчазне порожнє вікно.
pub fn file_args<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Vec<String> {
    args.into_iter()
        .skip(1) // перший аргумент — сама програма
        .filter(|a| !a.starts_with('-'))
        .map(|a| {
            let p = PathBuf::from(&a);
            if p.is_absolute() { p } else { cwd.join(p) }
        })
        .filter(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_of_file_from_explorer_is_opened() {
        let dir = std::env::temp_dir().join(format!("pdfed-args-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("тека")).unwrap();
        let names = ["Договір.PDF", "Книга перша.epub", "повість.fb2.zip", "скан.djvu", "лист.docx", "старий.doc"];
        for n in names {
            std::fs::write(dir.join(n), b"x").unwrap();
        }
        let mut args = vec!["pdf-editor.exe".to_string(), "--flag".into(), "немає.epub".into(), "тека".into()];
        args.extend(names.iter().map(|n| n.to_string()));
        args.push(dir.join(names[1]).to_string_lossy().into_owned());
        let got = file_args(args, &dir);
        std::fs::remove_dir_all(&dir).unwrap();
        let mut want: Vec<String> = names.iter().map(|n| dir.join(n).to_string_lossy().into_owned()).collect();
        want.push(want[1].clone());
        assert_eq!(got, want);
    }

    #[test]
    fn dialog_lists_have_no_dots_or_repeats() {
        let mut all: Vec<&str> = PAGES.iter().chain(IMAGES).copied().collect();
        assert!(all.iter().all(|e| e.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())));
        let n = all.len();
        all.sort_unstable();
        all.dedup();
        assert_eq!(all.len(), n);
    }
}
