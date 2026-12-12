// «Редактор PDF» для Windows: вікно WebView2 з тією самою сторінкою index.html,
// що й у веб-версії, але всі бібліотеки й шрифти лежать усередині програми.
// Посилання «відкрити в браузері» (target="_blank") відкриває системний браузер (плагін opener).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("не вдалося запустити «Редактор PDF»");
}
