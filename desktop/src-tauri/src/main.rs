// «Редактор PDF» для Windows: вікно WebView2 з тією самою сторінкою index.html,
// що й у веб-версії, але всі бібліотеки й шрифти лежать усередині програми.
// Посилання «відкрити в браузері» (target="_blank") відкриває системний браузер (плагін opener).
// Оновлення: сторінка питає update_check, а кнопка «Оновити й перезапустити» викликає update_install.
// Програма бере latest.json з останнього GitHub Release і ставить інсталятор лише з правильним підписом
// (відкритий ключ — plugins.updater.pubkey, секретний — у GitHub Secrets).
// Відкриття файлів: подвійний клік по PDF, книзі чи документу Word у провіднику (або «Відкрити за допомогою») запускає програму
// з шляхом до файлу. Якщо програма вже відкрита, другий запуск лише передає шлях у перше вікно
// (плагін single-instance) і закривається. Сторінка забирає шляхи командою open_args
// і читає вміст командою read_file — лише тих файлів, які передала система.
// Кнопка «Відкрити» показує вікно Windows із нашим списком форматів (open_dialog, списки у files.rs).
// Збереження: вікна Windows «Зберегти як» і «Вибрати папку» (плагін dialog). Вбудовані вікна WebView2
// не пускають у папки, які вважають системними (Робочий стіл, Завантаження), тому їх не використовуємо.
// Записувати сторінка може лише у файли, які відкрила система або вибрав користувач у цих вікнах.
// Нещодавні файли: програма сама веде список (recent.txt у теці налаштувань) — файли з провідника й вибрані у
// «Зберегти як». Сторінка бачить шляхи (recent_files) і може відкрити лише файл із цього списку (open_recent).
// Друк: сторінка показує своє вікно (принтер, двобічний режим, поля) і надсилає готові аркуші (print_start, print_page,
// print_end у print.rs) просто на принтер.
// Закриття: поки в документі є незбережені зміни (set_dirty), вікно не закривається одразу, а питає сторінку
// (подія close-requested): «Зберегти», «Вийти без збереження», «Скасувати»; вийти — команда quit_app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod print;

use files::file_args;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

/// Файли, які система передала програмі (ще не відкриті), файли, з якими сторінці можна працювати,
/// папка «зберігати сюди» та остання папка вікна «Зберегти як».
#[derive(Default)]
struct Opened {
    pending: Vec<String>,
    allowed: HashSet<String>,
    folder: Option<PathBuf>,
    last_dir: Option<PathBuf>,
    dirty: bool,
}

/// Нещодавні файли: «час (мс)\tшлях» по рядку, новіші зверху, не більше RECENT_MAX.
const RECENT_MAX: usize = 8;

fn recent_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("recent.txt"))
}

fn recent_load(app: &tauri::AppHandle) -> Vec<(String, u64)> {
    let Some(f) = recent_path(app) else { return Vec::new() };
    let Ok(text) = std::fs::read_to_string(f) else { return Vec::new() };
    text.lines()
        .filter_map(|l| {
            let (t, p) = l.split_once('\t')?;
            Some((p.to_string(), t.parse().ok()?))
        })
        .collect()
}

fn recent_store(app: &tauri::AppHandle, list: &[(String, u64)]) {
    let Some(f) = recent_path(app) else { return };
    if let Some(dir) = f.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let text: String = list.iter().map(|(p, t)| format!("{t}\t{p}\n")).collect();
    let _ = std::fs::write(f, text);
}

fn recent_add(app: &tauri::AppHandle, path: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let mut list = recent_load(app);
    list.retain(|(p, _)| p != path);
    list.insert(0, (path.to_string(), now));
    list.truncate(RECENT_MAX);
    recent_store(app, &list);
}

/// Нещодавні файли, які ще існують: [шлях, час у мс].
#[tauri::command]
fn recent_files(app: tauri::AppHandle) -> Vec<(String, u64)> {
    recent_load(&app).into_iter().filter(|(p, _)| Path::new(p).is_file()).collect()
}

/// Відкрити файл зі списку нещодавніх: лише такий сторінка може прочитати без вибору у вікні.
#[tauri::command]
fn open_recent(app: tauri::AppHandle, path: String) -> Result<tauri::ipc::Response, String> {
    if !recent_load(&app).iter().any(|(p, _)| *p == path) {
        return Err("цього файлу немає в нещодавніх".into());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    app.state::<Mutex<Opened>>().lock().unwrap().allowed.insert(path.clone());
    recent_add(&app, &path);
    Ok(tauri::ipc::Response::new(bytes))
}

/// Прибрати один файл зі списку (його перемістили чи видалили).
#[tauri::command]
fn recent_forget(app: tauri::AppHandle, path: String) {
    let mut list = recent_load(&app);
    list.retain(|(p, _)| *p != path);
    recent_store(&app, &list);
}

/// Очистити список нещодавніх.
#[tauri::command]
fn recent_clear(app: tauri::AppHandle) {
    if let Some(f) = recent_path(&app) {
        let _ = std::fs::remove_file(f);
    }
}

/// Сторінка повідомляє, чи є в документі незбережені зміни.
#[tauri::command]
fn set_dirty(dirty: bool, state: tauri::State<'_, Mutex<Opened>>) {
    state.lock().unwrap().dirty = dirty;
}

/// Закрити програму (після вибору у вікні «Зберегти / Вийти без збереження / Скасувати»).
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// Де зберігається вибрана папка між запусками.
fn folder_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("save-folder.txt"))
}

fn path_string(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// Вікно Windows «Відкрити»: повертає вибрані шляхи (і дозволяє їх читати); порожній список, якщо скасували.
/// `append` — сторінки додаються до документа: можна вибрати кілька файлів, але без зображень; `images` («Кілька файлів») дозволяє й зображення.
#[tauri::command]
async fn open_dialog(app: tauri::AppHandle, append: bool, images: Option<bool>, desc: String, all: String) -> Result<Vec<String>, String> {
    let mut exts = files::PAGES.to_vec();
    if !append || images.unwrap_or(false) {
        exts.extend(files::IMAGES);
    }
    let mut d = app.dialog().file().add_filter(desc, &exts).add_filter(all, &["*"]);
    if let Some(w) = app.get_webview_window("main") {
        d = d.set_parent(&w);
    }
    let picked = if append { d.blocking_pick_files() } else { d.blocking_pick_file().map(|f| vec![f]) };
    let mut out = Vec::new();
    for fp in picked.unwrap_or_default() {
        let s = path_string(&fp.into_path().map_err(|e| e.to_string())?);
        app.state::<Mutex<Opened>>().lock().unwrap().allowed.insert(s.clone());
        if !append {
            recent_add(&app, &s);
        }
        out.push(s);
    }
    Ok(out)
}

/// Вікно Windows «Зберегти як»: повертає шлях (і дозволяє в нього писати) або None, якщо скасували.
#[tauri::command]
async fn save_dialog(app: tauri::AppHandle, name: String, ext: String, desc: String) -> Result<Option<String>, String> {
    let start = {
        let st = app.state::<Mutex<Opened>>();
        let o = st.lock().unwrap();
        o.last_dir.clone().or_else(|| o.folder.clone())
    };
    let mut d = app.dialog().file().set_file_name(name).add_filter(desc, &[ext.as_str()]);
    if let Some(dir) = start {
        d = d.set_directory(dir);
    }
    if let Some(w) = app.get_webview_window("main") {
        d = d.set_parent(&w);
    }
    let Some(fp) = d.blocking_save_file() else { return Ok(None) };
    let mut p = fp.into_path().map_err(|e| e.to_string())?;
    if p.extension().is_none() {
        p.set_extension(&ext);
    }
    let s = path_string(&p);
    let st = app.state::<Mutex<Opened>>();
    let mut o = st.lock().unwrap();
    o.last_dir = p.parent().map(Path::to_path_buf);
    o.allowed.insert(s.clone());
    drop(o);
    if ext.eq_ignore_ascii_case("pdf") {
        recent_add(&app, &s);
    }
    Ok(Some(s))
}

/// Вікно Windows «Вибрати папку» для «зберігати сюди»; папка запам'ятовується між запусками.
#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let start = app.state::<Mutex<Opened>>().lock().unwrap().folder.clone();
    let mut d = app.dialog().file();
    if let Some(dir) = start {
        d = d.set_directory(dir);
    }
    if let Some(w) = app.get_webview_window("main") {
        d = d.set_parent(&w);
    }
    let Some(fp) = d.blocking_pick_folder() else { return Ok(None) };
    let p = fp.into_path().map_err(|e| e.to_string())?;
    if let Some(f) = folder_file(&app) {
        if let Some(dir) = f.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(&f, path_string(&p));
    }
    app.state::<Mutex<Opened>>().lock().unwrap().folder = Some(p.clone());
    Ok(Some(path_string(&p)))
}

/// Вибрана папка «зберігати сюди», якщо є.
#[tauri::command]
fn save_folder(state: tauri::State<'_, Mutex<Opened>>) -> Option<String> {
    state.lock().unwrap().folder.as_deref().map(path_string)
}

/// Забути папку «зберігати сюди».
#[tauri::command]
fn forget_folder(app: tauri::AppHandle) {
    app.state::<Mutex<Opened>>().lock().unwrap().folder = None;
    if let Some(f) = folder_file(&app) {
        let _ = std::fs::remove_file(f);
    }
}

/// Вільна назва у вибраній папці: «назва.pdf», далі «назва (2).pdf»… (і дозвіл туди писати).
#[tauri::command]
fn free_path(base: String, ext: String, state: tauri::State<'_, Mutex<Opened>>) -> Result<String, String> {
    let mut o = state.lock().unwrap();
    let dir = o.folder.clone().ok_or("папку для збереження не вибрано")?;
    free_in(&mut o, &dir, &base, &ext)
}

/// Наступна частина стиснутого документа поруч із першою: та сама папка, вільна назва (і дозвіл туди писати).
/// `of` — шлях, який щойно повернули save_dialog чи free_path; інших папок ця команда не відкриває.
#[tauri::command]
fn sibling_path(of: String, base: String, ext: String, state: tauri::State<'_, Mutex<Opened>>) -> Result<String, String> {
    let mut o = state.lock().unwrap();
    if !o.allowed.contains(&of) {
        return Err("цей файл не вибирали".into());
    }
    let dir = Path::new(&of).parent().ok_or("немає папки")?.to_path_buf();
    free_in(&mut o, &dir, &base, &ext)
}

fn free_in(o: &mut Opened, dir: &Path, base: &str, ext: &str) -> Result<String, String> {
    if !dir.is_dir() {
        return Err("папки для збереження вже немає".into());
    }
    if ext.is_empty() || ext.len() > 5 || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("неправильне розширення".into());
    }
    let clean: String = base
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .collect();
    let clean = clean.trim().trim_end_matches('.');
    let clean = if clean.is_empty() { "документ" } else { clean };
    for i in 1..1000 {
        let n = if i > 1 { format!("{clean} ({i}).{ext}") } else { format!("{clean}.{ext}") };
        let p = dir.join(n);
        if !p.exists() {
            let s = path_string(&p);
            o.allowed.insert(s.clone());
            return Ok(s);
        }
    }
    Err("забагато файлів з такою назвою".into())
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

fn remember(app: &tauri::AppHandle, files: Vec<String>) {
    let st = app.state::<Mutex<Opened>>();
    let mut o = st.lock().unwrap();
    for f in files {
        recent_add(app, &f);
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

/// Записати документ у файл, який передала система або вибрав користувач (Ctrl+S, «Зберегти як»).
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

#[derive(Serialize)]
struct PrinterCaps {
    duplex: bool,
    color: bool,
    copies: i32,
    width: f64,
    height: f64,
    margins: [f64; 4],
}

/// Принтери Windows і принтер за замовчуванням.
#[tauri::command]
async fn printers() -> (Vec<String>, Option<String>) {
    print::list()
}

/// Розмір аркуша, поля й можливості принтера для вибраного паперу та орієнтації.
#[tauri::command]
async fn print_caps(name: String, paper: i16, landscape: bool) -> Result<PrinterCaps, String> {
    let c = print::caps(&name, &print::Setup { paper, landscape, ..Default::default() })?;
    Ok(PrinterCaps { duplex: c.duplex, color: c.color, copies: c.copies, width: c.width, height: c.height, margins: c.margins })
}

/// Почати друк: далі print_page для кожного боку аркуша й print_end. Незавершений попередній друк скасовується.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn print_start(
    app: tauri::AppHandle,
    name: String,
    title: String,
    paper: i16,
    landscape: bool,
    duplex: i16,
    copies: i16,
    gray: bool,
) -> Result<(), String> {
    let job = print::Job::start(&name, &title, &print::Setup { paper, landscape, duplex, copies, gray }, None)?;
    *app.state::<Mutex<Option<print::Job>>>().lock().unwrap() = Some(job);
    Ok(())
}

/// Один бік аркуша: тіло запиту — RGBA, заголовки `w` і `h` — розмір зображення.
#[tauri::command]
async fn print_page(request: tauri::ipc::Request<'_>, state: tauri::State<'_, Mutex<Option<print::Job>>>) -> Result<(), String> {
    let size = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<usize>().ok());
    let (Some(w), Some(h)) = (size("w"), size("h")) else { return Err("немає розміру сторінки".into()) };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("немає даних".into());
    };
    state.lock().unwrap().as_mut().ok_or("друк не почато")?.page(w, h, bytes)
}

/// Завершити друк або скасувати його (abort).
#[tauri::command]
async fn print_end(app: tauri::AppHandle, abort: bool) -> Result<(), String> {
    let job = app.state::<Mutex<Option<print::Job>>>().lock().unwrap().take();
    match job {
        Some(j) if !abort => j.finish(),
        _ => Ok(()),
    }
}

fn main() {
    let cwd = std::env::current_dir().unwrap_or_default();
    let first = file_args(std::env::args(), &cwd);
    tauri::Builder::default()
        // має бути першим: другий запуск програми лише передає файли в уже відкрите вікно
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let files = file_args(argv, Path::new(&cwd));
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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Mutex::new(Opened::default()))
        .manage(Mutex::new(None::<print::Job>))
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let dirty = window.app_handle().state::<Mutex<Opened>>().lock().unwrap().dirty;
                if dirty {
                    api.prevent_close();
                    let _ = window.emit("close-requested", ());
                }
            }
        })
        .setup(move |app| {
            remember(app.handle(), first);
            if let Some(f) = folder_file(app.handle()) {
                if let Ok(s) = std::fs::read_to_string(f) {
                    let p = PathBuf::from(s.trim());
                    if p.is_dir() {
                        app.state::<Mutex<Opened>>().lock().unwrap().folder = Some(p);
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            update_check,
            update_install,
            open_args,
            read_file,
            write_file,
            open_dialog,
            save_dialog,
            sibling_path,
            pick_folder,
            save_folder,
            forget_folder,
            free_path,
            set_dirty,
            quit_app,
            recent_files,
            open_recent,
            recent_forget,
            recent_clear,
            printers,
            print_caps,
            print_start,
            print_page,
            print_end
        ])
        .run(tauri::generate_context!())
        .expect("не вдалося запустити «Редактор PDF»");
}
