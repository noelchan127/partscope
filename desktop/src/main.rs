// Partscope (formerly Offline CAD Viewer) — Windows app shell (Tauri).
// Copyright (C) 2026 Noel Chan. GNU GPL v3 or later; see LICENSE.
//
// Shows the viewer page (dist/tauri/index.html, built into the exe) in Edge WebView2 and adds what a page
// cannot do on its own: files opened by double-click / "Open with", saving screenshots with a Save dialog,
// full screen, a title bar that follows the light/dark theme, and opening the project links in the browser.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const EXTENSIONS: [&str; 10] = ["step", "stp", "iges", "igs", "brep", "brp", "stl", "obj", "ply", "3mf"];
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024 * 1024; // 2 GB
const MAX_SAVE_BYTES: usize = 512 * 1024 * 1024; // screenshots

/// Files handed to the app by Windows, waiting for the page to collect them.
#[derive(Default)]
struct OpenedFiles {
    next_id: u64,
    paths: HashMap<u64, PathBuf>,
    queue: Vec<u64>,
}

#[derive(Serialize)]
struct OpenedFile {
    id: u64,
    name: String,
}

fn is_supported(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
        && path.is_file()
}

/// CAD files named on a command line (first item is the program itself).
fn files_from_args(args: &[String], cwd: Option<&Path>) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .map(|a| {
            let p = PathBuf::from(a);
            match cwd {
                Some(dir) if p.is_relative() => dir.join(p),
                _ => p,
            }
        })
        .filter(|p| is_supported(p)) // only existing CAD files, so switches (e.g. "--flag") are skipped naturally
        .collect()
}

fn queue_files(state: &Mutex<OpenedFiles>, files: Vec<PathBuf>) -> bool {
    let mut s = state.lock().unwrap();
    let any = !files.is_empty();
    for p in files {
        s.next_id += 1;
        let id = s.next_id;
        s.paths.insert(id, p);
        s.queue.push(id);
    }
    any
}

#[tauri::command]
fn take_opened_files(state: State<'_, Mutex<OpenedFiles>>) -> Vec<OpenedFile> {
    let mut s = state.lock().unwrap();
    let ids = std::mem::take(&mut s.queue);
    if !ids.is_empty() {
        s.paths.retain(|id, _| ids.contains(id)); // files of an earlier batch that was cancelled
    }
    ids.into_iter()
        .filter_map(|id| {
            s.paths.get(&id).map(|p| OpenedFile {
                id,
                name: p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "model".into()),
            })
        })
        .collect()
}

/// Reads a file that Windows handed to the app. Only those files can be read: the page cannot ask for other paths.
/// (async): not on the main thread, so the window keeps responding while a big file or a slow network drive is read.
#[tauri::command(async)]
fn read_opened_file(id: u64, state: State<'_, Mutex<OpenedFiles>>) -> Result<Response, String> {
    let path = state.lock().unwrap().paths.remove(&id).ok_or("This file is no longer available.")?;
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > MAX_FILE_BYTES {
        return Err("The file is larger than 2 GB.".into());
    }
    std::fs::read(&path).map(Response::new).map_err(|e| e.to_string())
}

/// Saves a screenshot: shows a Save dialog and writes the bytes sent by the page. Returns the file name, or null if cancelled.
#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("No image data received.".into());
    };
    if bytes.len() > MAX_SAVE_BYTES {
        return Err("The image is too large.".into());
    }
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_encoding::percent_decode_str(v).decode_utf8_lossy().into_owned())
        .unwrap_or_else(|| "screenshot.png".into());
    let name: String = name.chars().filter(|c| !"\\/:*?\"<>|".contains(*c)).collect();
    let ext = Path::new(&name).extension().and_then(|e| e.to_str()).unwrap_or("png").to_ascii_lowercase();
    let label = match ext.as_str() {
        "jpg" | "jpeg" => "JPEG image",
        "webp" => "WebP image",
        _ => "PNG image",
    };
    let bytes = bytes.clone();
    // The Save dialog blocks until closed, so run it (and the write) on a blocking thread.
    tauri::async_runtime::spawn_blocking(move || {
        let Some(target) = app.dialog().file().set_file_name(&name).add_filter(label, &[ext.as_str()]).blocking_save_file() else {
            return Ok(None);
        };
        let path = target.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(path.file_name().map(|n| n.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn set_fullscreen(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

/// Title bar and page colours: dark, light, or None to follow Windows (also when Windows changes later).
#[tauri::command]
fn set_theme(window: WebviewWindow, dark: Option<bool>) {
    let _ = window.set_theme(dark.map(|d| if d { tauri::Theme::Dark } else { tauri::Theme::Light }));
}

/// Opens the project links from the About box in the default browser (https only).
#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Only https links can be opened.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let initial = files_from_args(&args, std::env::current_dir().ok().as_deref());
    let opened = Mutex::new(OpenedFiles::default());
    queue_files(&opened, initial);

    tauri::Builder::default()
        // Must be first: a second launch (e.g. double-clicking another file) hands its files to the running window.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let files = files_from_args(&argv, Some(Path::new(&cwd)));
            if queue_files(&app.state::<Mutex<OpenedFiles>>(), files) {
                let _ = app.emit("open-files", ());
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(opened)
        .setup(|app| {
            // The window is created here (not from the config) so the automated smoke tests can switch on
            // WebView2's local debugging port. Only when OCV_TEST_DEVTOOLS_PORT is set; normal use never sets it.
            let cfg = app.config().app.windows.iter().find(|w| w.label == "main").cloned().expect("main window config");
            let mut builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?;
            if let Some(port) = std::env::var("OCV_TEST_DEVTOOLS_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
                builder = builder.additional_browser_args(&format!(
                    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
                ));
            }
            builder.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_opened_files,
            read_opened_file,
            save_file,
            set_fullscreen,
            set_theme,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running Partscope");
}
