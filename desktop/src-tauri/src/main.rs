// «Редактор PDF» для Windows: вікно WebView2 з тією самою сторінкою index.html,
// що й у веб-версії, але всі бібліотеки й шрифти лежать усередині програми.
// Посилання «відкрити в браузері» (target="_blank") відкриває системний браузер (плагін opener).
// Оновлення: сторінка питає update_check, а кнопка «Оновити й перезапустити» викликає update_install.
// Програма бере latest.json з останнього GitHub Release і ставить інсталятор лише з правильним підписом
// (відкритий ключ — plugins.updater.pubkey, секретний — у GitHub Secrets).
// Відкриття файлів: подвійний клік по PDF у провіднику (або «Відкрити за допомогою») запускає програму
// з шляхом до файлу. Якщо програма вже відкрита, другий запуск лише передає шлях у перше вікно
// (плагін single-instance) і закривається. Сторінка забирає шляхи командою open_args
// і читає вміст командою read_file — лише тих файлів, які передала система.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

/// Файли, які система передала програмі: ще не відкриті та дозволені для читання.
#[derive(Default)]
struct Opened {
    pending: Vec<String>,
    allowed: HashSet<String>,
}

/// Чи є новіша версія: None — у вас остання.
#[tauri::command]
async fn update_check(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone() }))
}

/// Завантажити останню версію, перевірити підпис, встановити й перезапустити програму.
#[tauri::command]
async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Err("нової версії немає".into());
    };
    update
        .download_and_install(|_chunk, _total| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}

/// PDF-файли з аргументів запуску (шлях може бути відносним до теки, з якої запустили).
fn pdf_args<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Vec<String> {
    args.into_iter()
        .skip(1) // перший аргумент — сама програма
        .filter(|a| !a.starts_with('-'))
        .map(|a| {
            let p = PathBuf::from(&a);
            if p.is_absolute() { p } else { cwd.join(p) }
        })
        .filter(|p| p.is_file() && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")))
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

fn remember(app: &tauri::AppHandle, files: Vec<String>) {
    let st = app.state::<Mutex<Opened>>();
    let mut o = st.lock().unwrap();
    for f in files {
        o.allowed.insert(f.clone());
        o.pending.push(f);
    }
}

/// Шляхи файлів, які ще треба відкрити (після виклику список порожніє).
#[tauri::command]
fn open_args(state: tauri::State<'_, Mutex<Opened>>) -> Vec<String> {
    std::mem::take(&mut state.lock().unwrap().pending)
}

/// Вміст файлу, який передала система. Інших файлів сторінка прочитати не може.
#[tauri::command]
fn read_file(path: String, state: tauri::State<'_, Mutex<Opened>>) -> Result<tauri::ipc::Response, String> {
    if !state.lock().unwrap().allowed.contains(&path) {
        return Err("цей файл не відкривали".into());
    }
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Записати документ у файл, який передала система (Ctrl+S після відкриття з провідника).
/// Тіло запиту — байти PDF, заголовок `path` — шлях у hex (UTF-8), бо заголовки бувають лише ASCII.
/// Спершу пишемо поруч у тимчасовий файл, потім замінюємо: оригінал не зіпсується, якщо запис обірветься.
#[tauri::command]
fn write_file(request: tauri::ipc::Request<'_>, state: tauri::State<'_, Mutex<Opened>>) -> Result<(), String> {
    let hex = request.headers().get("path").and_then(|v| v.to_str().ok()).ok_or("немає шляху")?;
    let raw = (0..hex.len() / 2)
        .map(|i| u8::from_str_radix(hex.get(i * 2..i * 2 + 2).unwrap_or("zz"), 16))
        .collect::<Result<Vec<u8>, _>>()
        .map_err(|_| "неправильний шлях")?;
    let path = String::from_utf8(raw).map_err(|_| "неправильний шлях")?;
    if !state.lock().unwrap().allowed.contains(&path) {
        return Err("цей файл не відкривали".into());
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("немає даних".into());
    };
    let tmp = format!("{path}.pdfed-tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

fn main() {
    let cwd = std::env::current_dir().unwrap_or_default();
    let first = pdf_args(std::env::args(), &cwd);
    tauri::Builder::default()
        // має бути першим: другий запуск програми лише передає файли в уже відкрите вікно
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let files = pdf_args(argv, Path::new(&cwd));
            if !files.is_empty() {
                remember(app, files);
                let _ = app.emit("open-files", ());
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Mutex::new(Opened::default()))
        .setup(move |app| {
            remember(app.handle(), first);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![update_check, update_install, open_args, read_file, write_file])
        .run(tauri::generate_context!())
        .expect("не вдалося запустити «Редактор PDF»");
}
