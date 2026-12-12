// «Редактор PDF» для Windows: вікно WebView2 з тією самою сторінкою index.html,
// що й у веб-версії, але всі бібліотеки й шрифти лежать усередині програми.
// Посилання «відкрити в браузері» (target="_blank") відкриває системний браузер (плагін opener).
// Оновлення: сторінка питає update_check, а кнопка «Оновити й перезапустити» викликає update_install.
// Програма бере latest.json з останнього GitHub Release і ставить інсталятор лише з правильним підписом
// (відкритий ключ — plugins.updater.pubkey, секретний — у GitHub Secrets).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![update_check, update_install])
        .run(tauri::generate_context!())
        .expect("не вдалося запустити «Редактор PDF»");
}
