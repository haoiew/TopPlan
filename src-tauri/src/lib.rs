use base64::{engine::general_purpose, Engine as _};
use futures_util::StreamExt as _;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalPosition, Manager, PhysicalPosition, Position, State, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};
#[cfg(target_os = "windows")]
use windows::core::BOOL;
#[cfg(target_os = "windows")]
use windows::Win32::{
    Foundation::{GetLastError, SetLastError, HWND, LPARAM, WIN32_ERROR},
    UI::WindowsAndMessaging::{
        EnumChildWindows, GetClassNameW, GetWindowLongPtrW, IsWindow, SetWindowLongPtrW,
        SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW,
        WS_EX_TRANSPARENT,
    },
};

const DEFAULT_HOTKEY: &str = "Ctrl+Alt+Space";
const DEFAULT_FILE_NAME: &str = "TopPlan.md";
const DEFAULT_QUICK_NOTES_HOTKEY: &str = "Alt+N";
const DEFAULT_AI_BASE_URL: &str = "https://api.xiaomimimo.com/v1";
const DEFAULT_AI_MODEL: &str = "mimo-v2.5";
const DEFAULT_MAX_IMAGE_BYTES: u64 = 10 * 1024 * 1024;
const QUICK_NOTES_DIR_NAME: &str = "QuickNotes";
const DEFAULT_POLISH_PROMPT: &str = "你是我的个人记录整理助手。我会给你一天之内的若干条随手记，每条以时间标题（## HH:MM）开头，条目之间以单独的 --- 行分隔。请逐条润色整理，输出要求：\n\n1. 第一行先输出：# 标题（15 字以内的中文短语，概括这一天的内容，不要包含日期和标点符号）。\n2. 一条对一条输出，保留每条原始的时间标题，条目之间用单独的 --- 行分隔。\n3. 保留所有图片引用（![](...) 路径原样保留），将图片安插在与之相关的文字附近；如有必要在图片下方加一行简短标注（如”图：现场照片“），标注不超过一行。\n4. 修正错别字、不通顺的句子，去掉口头禅与重复啰嗦，不改变事实与语气，不添加原文没有的信息。\n5. 语言自然流畅，像普通人写的笔记：不用”首先/其次/总的来说“式套话，不堆砌形容词，不输出空话，避免 AI 味。\n6. 末尾用单独的 --- 行分隔后，输出”关键词：xxx、yyy、zzz“（3~8 个，准确概括）。\n7. 不要输出任何解释性文字，直接输出润色结果。";
const DEFAULT_SUMMARY_PROMPT: &str = "你是我的个人记录梳理助手。我会给你一段时间范围内的若干天随手记（每天一个文件，条目以时间标题开头，条目间以 --- 分隔）。请产出一份总结文档，要求：\n\n1. 第一行先输出：# 标题（15 字以内的中文短语，概括这段时间的主要内容，不要包含日期和标点符号）。\n2. 按主题或时间脉络梳理，突出重要事项、决定、灵感、待办与值得回味的片段；偏概括与梳理，不要逐条复述。\n3. 涉及某天的具体细节时用链接引用，格式 [X日 HH:MM](QuickNotes/YYYY-MM-DD.md#HH-MM)，链接文本简短（如”5日 14:30“），不展开细节。\n4. 保留确有说明价值的图片引用（![](...) 路径原样保留），安插在相关内容附近，可加一行简短标注；没有价值的图只在其出现的日期链接处提及即可。\n5. 语言自然流畅，避免 AI 味：不堆砌形容词、不用”综上所述“等套话、不输出空洞结论。\n6. 末尾用单独的 --- 行分隔后，输出”关键词：xxx、yyy、zzz“（3~8 个）。\n7. 不要输出任何解释性文字，直接输出总结文档。";
const MAIN_WINDOW_MARGIN: f64 = 24.0;
const MINI_WINDOW_WIDTH: f64 = 260.0;
const MINI_WINDOW_HEIGHT: f64 = 320.0;
const MINI_WINDOW_MIN_WIDTH: f64 = 210.0;
const MINI_WINDOW_MIN_HEIGHT: f64 = 180.0;
const MINI_WINDOW_MAX_WIDTH: f64 = 390.0;
const MINI_WINDOW_MAX_HEIGHT: f64 = 560.0;
const MINI_WINDOW_MARGIN: f64 = 28.0;
const MINI_WINDOW_GAP: f64 = 12.0;
const MINI_CONTROL_SIZE: f64 = 22.0;
const MINI_CONTROL_RIGHT_OFFSET: f64 = 31.0;
const MINI_CONTROL_TOP_OFFSET: f64 = 7.0;
// Keep the visible capture panel at 384x408 logical px with an 8px transparent gutter.
const QUICK_CAPTURE_WIDTH: f64 = 400.0;
const QUICK_CAPTURE_HEIGHT: f64 = 424.0;

#[derive(Default)]
struct MiniNoteWindowRegistry(Mutex<HashMap<String, String>>);

#[derive(Default)]
struct ClickThroughState {
    enabled: bool,
    window_styles: HashMap<String, HashMap<isize, isize>>,
}

#[derive(Default)]
struct ClickThroughWindowRegistry {
    state: Mutex<ClickThroughState>,
    operation: Mutex<()>,
}

#[derive(Clone, Copy)]
struct MainWindowFrame {
    x: i32,
    y: i32,
    inner_width: u32,
    inner_height: u32,
    outer_width: u32,
}

struct MainWindowLayout {
    original: MainWindowFrame,
    split_open: bool,
    settings_open: bool,
}

#[derive(Default)]
struct MainWindowLayoutRegistry(Mutex<Option<MainWindowLayout>>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowSettings {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub always_on_top: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyFileSettings {
    pub enabled: bool,
    pub pattern: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitViewSettings {
    #[serde(default)]
    pub left_file_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniNoteSettings {
    pub opacity: f64,
    #[serde(default = "default_mini_background_color")]
    pub background_color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    #[serde(default = "default_ai_base_url")]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_ai_model")]
    pub model: String,
    #[serde(default = "default_send_images")]
    pub send_images: bool,
    #[serde(default = "default_max_image_bytes")]
    pub max_image_bytes: u64,
    #[serde(default = "default_polish_prompt")]
    pub polish_prompt: String,
    #[serde(default = "default_summary_prompt")]
    pub summary_prompt: String,
    #[serde(default = "default_price_cache_hit")]
    pub price_cache_hit: f64,
    #[serde(default = "default_price_cache_miss")]
    pub price_cache_miss: f64,
    #[serde(default = "default_price_output")]
    pub price_output: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNotesSettings {
    #[serde(default)]
    pub folder_path: Option<String>,
    #[serde(default = "default_quick_notes_hotkey")]
    pub hotkey: String,
    #[serde(default)]
    pub capture_draft: String,
    #[serde(default = "default_capture_always_on_top")]
    pub capture_always_on_top: bool,
    #[serde(default)]
    pub capture_position: Option<QuickCapturePosition>,
    #[serde(default = "default_ai_settings")]
    pub ai: AiSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickCapturePosition {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub workspace_root: Option<String>,
    #[serde(default)]
    pub active_file_path: Option<String>,
    #[serde(default = "default_window_settings")]
    pub window: WindowSettings,
    #[serde(default = "default_hotkey")]
    pub hotkey: String,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default = "default_daily_file_settings")]
    pub daily_file: DailyFileSettings,
    #[serde(default = "default_split_view_settings")]
    pub split_view: SplitViewSettings,
    #[serde(default = "default_mini_note_settings")]
    pub mini_note: MiniNoteSettings,
    #[serde(default = "default_quick_notes_settings")]
    pub quick_notes: QuickNotesSettings,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_language")]
    pub language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanFile {
    pub path: String,
    pub name: String,
    pub modified_at: String,
    pub size: u64,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageReference {
    pub source_file: String,
    pub line: usize,
    pub raw_path: String,
    pub resolved_path: Option<String>,
    pub status: String,
}

fn default_window_settings() -> WindowSettings {
    WindowSettings {
        x: MAIN_WINDOW_MARGIN as i32,
        y: MAIN_WINDOW_MARGIN as i32,
        width: 420,
        height: 640,
        always_on_top: true,
    }
}

fn default_daily_file_settings() -> DailyFileSettings {
    DailyFileSettings {
        enabled: false,
        pattern: "YYYY-MM-DD.md".to_string(),
    }
}

fn default_split_view_settings() -> SplitViewSettings {
    SplitViewSettings { left_file_path: None }
}

fn default_mini_note_settings() -> MiniNoteSettings {
    MiniNoteSettings {
        opacity: 1.0,
        background_color: "#ffffff".to_string(),
    }
}

fn default_mini_background_color() -> String {
    "#ffffff".to_string()
}

fn default_quick_notes_hotkey() -> String {
    DEFAULT_QUICK_NOTES_HOTKEY.to_string()
}

fn default_ai_base_url() -> String {
    DEFAULT_AI_BASE_URL.to_string()
}

fn default_ai_model() -> String {
    DEFAULT_AI_MODEL.to_string()
}

fn default_send_images() -> bool {
    true
}

fn default_max_image_bytes() -> u64 {
    DEFAULT_MAX_IMAGE_BYTES
}

fn default_polish_prompt() -> String {
    DEFAULT_POLISH_PROMPT.to_string()
}

fn default_summary_prompt() -> String {
    DEFAULT_SUMMARY_PROMPT.to_string()
}

fn default_price_cache_hit() -> f64 {
    0.02
}

fn default_price_cache_miss() -> f64 {
    1.0
}

fn default_price_output() -> f64 {
    2.0
}

fn default_ai_settings() -> AiSettings {
    AiSettings {
        base_url: default_ai_base_url(),
        api_key: String::new(),
        model: default_ai_model(),
        send_images: default_send_images(),
        max_image_bytes: default_max_image_bytes(),
        polish_prompt: default_polish_prompt(),
        summary_prompt: default_summary_prompt(),
        price_cache_hit: default_price_cache_hit(),
        price_cache_miss: default_price_cache_miss(),
        price_output: default_price_output(),
    }
}

fn default_quick_notes_settings() -> QuickNotesSettings {
    QuickNotesSettings {
        folder_path: None,
        hotkey: default_quick_notes_hotkey(),
        capture_draft: String::new(),
        capture_always_on_top: default_capture_always_on_top(),
        capture_position: None,
        ai: default_ai_settings(),
    }
}

fn default_capture_always_on_top() -> bool {
    true
}

fn default_hotkey() -> String {
    DEFAULT_HOTKEY.to_string()
}

fn default_theme() -> String {
    "light".to_string()
}

fn default_language() -> String {
    "zh".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            workspace_root: None,
            active_file_path: None,
            window: default_window_settings(),
            hotkey: default_hotkey(),
            auto_start: false,
            daily_file: default_daily_file_settings(),
            split_view: default_split_view_settings(),
            mini_note: default_mini_note_settings(),
            quick_notes: default_quick_notes_settings(),
            theme: default_theme(),
            language: default_language(),
        }
    }
}

fn app_config_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("settings.json"))
}

fn normalize(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case("md"))
        .unwrap_or(false)
}

fn modified_at(path: &Path) -> String {
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs().to_string())
        .unwrap_or_else(|| "0".to_string())
}

fn plan_file(path: &Path, active_file_path: Option<&str>) -> Result<PlanFile, String> {
    let metadata = fs::metadata(path).map_err(|error| error.to_string())?;
    let normalized = normalize(path);
    Ok(PlanFile {
        name: path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or(DEFAULT_FILE_NAME)
            .to_string(),
        is_active: active_file_path.map(|active| active == normalized).unwrap_or(false),
        path: normalized,
        modified_at: modified_at(path),
        size: metadata.len(),
    })
}

fn collect_markdown_files(dir: &Path, active_file_path: Option<&str>, output: &mut Vec<PlanFile>) -> Result<(), String> {
    if !dir.exists() {
        return Ok(());
    }

    for entry in fs::read_dir(dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();

        if path.file_name().and_then(|name| name.to_str()) == Some(".topplan") {
            continue;
        }

        if path.is_dir() && path.file_name().and_then(|name| name.to_str()) == Some(QUICK_NOTES_DIR_NAME) {
            continue;
        }

        if path.is_dir() {
            collect_markdown_files(&path, active_file_path, output)?;
        } else if is_markdown(&path) {
            output.push(plan_file(&path, active_file_path)?);
        }
    }

    Ok(())
}

fn ensure_child_path(root: &Path, child_name: &str) -> Result<PathBuf, String> {
    let clean = child_name.replace('\\', "/");
    if clean.contains("../") || clean.starts_with('/') || clean.contains(':') {
        return Err("File name must stay inside the selected workspace.".to_string());
    }
    Ok(root.join(clean))
}

fn clean_markdown_file_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("File name cannot be empty.".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains(':') || trimmed.contains("..") {
        return Err("File name cannot contain path separators or parent segments.".to_string());
    }
    let file_name = if trimmed.to_ascii_lowercase().ends_with(".md") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.md")
    };
    if !is_markdown(Path::new(&file_name)) {
        return Err("Only Markdown files can be renamed here.".to_string());
    }
    Ok(file_name)
}

fn monitor_work_area_logical(monitor: &tauri::Monitor) -> (f64, f64, f64, f64) {
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    (
        area.position.x as f64 / scale,
        area.position.y as f64 / scale,
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
    )
}

fn primary_work_area_logical(app: &AppHandle) -> Option<(f64, f64, f64, f64)> {
    app.primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| monitor_work_area_logical(&monitor))
}

fn main_monitor_work_area_logical(app: &AppHandle) -> Option<(f64, f64, f64, f64)> {
    app.get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .map(|monitor| monitor_work_area_logical(&monitor))
        .or_else(|| primary_work_area_logical(app))
}

fn main_window_position(app: &AppHandle) -> Option<(f64, f64)> {
    primary_work_area_logical(app).map(|(x, y, _width, _height)| (x + MAIN_WINDOW_MARGIN, y + MAIN_WINDOW_MARGIN))
}

fn mini_note_window_position(app: &AppHandle, open_count: usize) -> Option<(f64, f64)> {
    let (area_x, area_y, area_width, area_height) = main_monitor_work_area_logical(app)?;
    let horizontal_step = MINI_WINDOW_WIDTH + MINI_WINDOW_GAP;
    let vertical_step = MINI_WINDOW_HEIGHT + MINI_WINDOW_GAP;
    let usable_width = (area_width - MINI_WINDOW_MARGIN * 2.0).max(MINI_WINDOW_WIDTH);
    let columns = ((usable_width + MINI_WINDOW_GAP) / horizontal_step).floor().max(1.0) as usize;
    let column = open_count % columns;
    let row = open_count / columns;
    let right_x = area_x + area_width - MINI_WINDOW_WIDTH - MINI_WINDOW_MARGIN;
    let raw_x = right_x - column as f64 * horizontal_step;
    let raw_y = area_y + MINI_WINDOW_MARGIN + row as f64 * vertical_step;
    let min_x = area_x + MINI_WINDOW_MARGIN;
    let max_y = area_y + area_height - MINI_WINDOW_HEIGHT - MINI_WINDOW_MARGIN;
    Some((raw_x.max(min_x), raw_y.min(max_y).max(area_y + MINI_WINDOW_MARGIN)))
}

fn safe_image_extension(extension: &str) -> Result<&'static str, String> {
    match extension.trim_start_matches('.').to_ascii_lowercase().as_str() {
        "png" => Ok("png"),
        "jpg" | "jpeg" => Ok("jpg"),
        "gif" => Ok("gif"),
        "webp" => Ok("webp"),
        "bmp" => Ok("bmp"),
        _ => Err("Unsupported clipboard image format.".to_string()),
    }
}

fn extract_image_paths(line: &str) -> Vec<String> {
    let bytes = line.as_bytes();
    let mut output = Vec::new();
    let mut index = 0;

    while index + 3 < bytes.len() {
        if bytes[index] == b'!' && bytes[index + 1] == b'[' {
            if let Some(close_label) = line[index + 2..].find("](") {
                let path_start = index + 2 + close_label + 2;
                if let Some(close_path) = line[path_start..].find(')') {
                    let raw = strip_image_size_suffix(line[path_start..path_start + close_path].trim());
                    if !raw.is_empty() && !raw.starts_with("http://") && !raw.starts_with("https://") && !raw.starts_with("data:") {
                        output.push(raw);
                    }
                    index = path_start + close_path + 1;
                    continue;
                }
            }
        }
        index += 1;
    }

    output
}

fn strip_image_size_suffix(raw: &str) -> String {
    let destination = raw.split_whitespace().next().unwrap_or_default();
    let Some((path, width)) = destination.rsplit_once('|') else {
        return destination.to_string();
    };
    if !path.is_empty()
        && width.chars().all(|character| character.is_ascii_digit())
        && width.parse::<u64>().map_or(false, |value| value > 0)
    {
        return path.to_string();
    }
    destination.to_string()
}

fn extract_image_paths_from_content(content: &str) -> Vec<String> {
    content.lines().flat_map(extract_image_paths).collect()
}

fn image_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => "image/png",
    }
}

fn resolve_image(root: &Path, source_file: &Path, raw: &str) -> (Option<String>, String) {
    let raw_path = PathBuf::from(raw);
    let candidates = if raw_path.is_absolute() {
        vec![raw_path]
    } else {
        vec![
            source_file.parent().unwrap_or(root).join(raw),
            root.join(raw),
        ]
    };

    for candidate in candidates {
        if candidate.exists() {
            let status = if candidate.starts_with(root) { "ok" } else { "external" };
            return (Some(normalize(&candidate)), status.to_string());
        }
    }

    (None, "missing".to_string())
}

fn collect_image_references(root: &Path, source_file: &Path, output: &mut Vec<ImageReference>) -> Result<(), String> {
    let content = fs::read_to_string(source_file).map_err(|error| error.to_string())?;

    for (line_index, line) in content.lines().enumerate() {
        for raw_path in extract_image_paths(line) {
            let (resolved_path, status) = resolve_image(root, source_file, &raw_path);
            output.push(ImageReference {
                source_file: normalize(source_file),
                line: line_index + 1,
                raw_path,
                resolved_path,
                status,
            });
        }
    }

    Ok(())
}

fn collect_workspace_images(root: &Path, dir: &Path, output: &mut Vec<ImageReference>) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();

        if path.file_name().and_then(|name| name.to_str()) == Some(".topplan") {
            continue;
        }

        if path.is_dir() && path.file_name().and_then(|name| name.to_str()) == Some(QUICK_NOTES_DIR_NAME) {
            continue;
        }

        if path.is_dir() {
            collect_workspace_images(root, &path, output)?;
        } else if is_markdown(&path) {
            collect_image_references(root, &path, output)?;
        }
    }

    Ok(())
}

fn cleanup_deleted_images(dir: &Path, cutoff: SystemTime) -> Result<(), String> {
    if !dir.exists() {
        return Ok(());
    }

    for entry in fs::read_dir(dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();

        if path.is_dir() {
            if path.file_name().and_then(|name| name.to_str()) == Some(".topplan") {
                let deleted_images = path.join("deleted-images");
                if deleted_images.exists() {
                    for image in fs::read_dir(&deleted_images).map_err(|error| error.to_string())? {
                        let image = image.map_err(|error| error.to_string())?;
                        let image_path = image.path();
                        if !image_path.is_file() {
                            continue;
                        }
                        let modified = fs::metadata(&image_path)
                            .and_then(|metadata| metadata.modified())
                            .unwrap_or(SystemTime::now());
                        if modified < cutoff {
                            fs::remove_file(&image_path).map_err(|error| error.to_string())?;
                        }
                    }
                }
            } else if path.file_name().and_then(|name| name.to_str()) == Some("deleted-images")
                && path.parent().and_then(|parent| parent.file_name()).and_then(|name| name.to_str()) == Some(".topplan")
            {
                for image in fs::read_dir(&path).map_err(|error| error.to_string())? {
                    let image = image.map_err(|error| error.to_string())?;
                    let image_path = image.path();
                    if !image_path.is_file() {
                        continue;
                    }
                    let modified = fs::metadata(&image_path)
                        .and_then(|metadata| metadata.modified())
                        .unwrap_or(SystemTime::now());
                    if modified < cutoff {
                        fs::remove_file(&image_path).map_err(|error| error.to_string())?;
                    }
                }
            } else {
                cleanup_deleted_images(&path, cutoff)?;
            }
        }
    }

    Ok(())
}

#[tauri::command]
fn get_settings(app: AppHandle) -> Result<AppSettings, String> {
    let path = app_config_file(&app)?;
    if !path.exists() {
        return Ok(AppSettings::default());
    }
    let content = fs::read_to_string(path).map_err(|error| error.to_string())?;
    serde_json::from_str(&content).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: AppSettings) -> Result<(), String> {
    let path = app_config_file(&app)?;
    let content = serde_json::to_string_pretty(&settings).map_err(|error| error.to_string())?;
    fs::write(path, content).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_quick_capture_state(
    app: AppHandle,
    draft: String,
    always_on_top: bool,
    position: Option<QuickCapturePosition>,
) -> Result<(), String> {
    let mut settings = get_settings(app.clone())?;
    settings.quick_notes.capture_draft = draft;
    settings.quick_notes.capture_always_on_top = always_on_top;
    if position.is_some() {
        settings.quick_notes.capture_position = position;
    }
    save_settings(app, settings)
}

#[tauri::command]
fn list_markdown_files(workspace_root: String, active_file_path: Option<String>) -> Result<Vec<PlanFile>, String> {
    let root = PathBuf::from(workspace_root);
    let mut files = Vec::new();
    collect_markdown_files(&root, active_file_path.as_deref(), &mut files)?;
    files.sort_by(|left, right| right.modified_at.cmp(&left.modified_at).then_with(|| left.name.cmp(&right.name)));
    Ok(files)
}

#[tauri::command]
fn read_markdown_file(path: String) -> Result<String, String> {
    fs::read_to_string(path).map_err(|error| error.to_string())
}

#[tauri::command]
fn write_markdown_file(path: String, content: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    fs::write(path, content).map_err(|error| error.to_string())
}

#[tauri::command]
fn create_markdown_file(workspace_root: String, name: String, content: String) -> Result<PlanFile, String> {
    let root = PathBuf::from(workspace_root);
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let path = ensure_child_path(&root, &name)?;

    if !path.exists() {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        fs::write(&path, content).map_err(|error| error.to_string())?;
    }

    plan_file(&path, Some(&normalize(&path)))
}

#[tauri::command]
fn rename_markdown_file(path: String, new_name: String) -> Result<PlanFile, String> {
    let current_path = PathBuf::from(&path);
    if !current_path.exists() || !is_markdown(&current_path) {
        return Err("Only existing Markdown files can be renamed.".to_string());
    }
    let Some(parent) = current_path.parent() else {
        return Err("Current Markdown file has no parent directory.".to_string());
    };
    let clean_name = clean_markdown_file_name(&new_name)?;
    let next_path = parent.join(clean_name);
    if next_path == current_path {
        return plan_file(&current_path, Some(&normalize(&current_path)));
    }
    if next_path.exists() {
        return Err("A Markdown file with that name already exists.".to_string());
    }
    fs::rename(&current_path, &next_path).map_err(|error| error.to_string())?;
    plan_file(&next_path, Some(&normalize(&next_path)))
}

#[tauri::command]
fn scan_image_references(workspace_root: String) -> Result<Vec<ImageReference>, String> {
    let root = PathBuf::from(&workspace_root);
    let mut references = Vec::new();
    if root.exists() {
        collect_workspace_images(&root, &root, &mut references)?;
    }

    let index_dir = root.join(".topplan");
    fs::create_dir_all(&index_dir).map_err(|error| error.to_string())?;
    let index_path = index_dir.join("image-index.json");
    let content = serde_json::to_string_pretty(&references).map_err(|error| error.to_string())?;
    fs::write(index_path, content).map_err(|error| error.to_string())?;

    Ok(references)
}

#[tauri::command]
fn cleanup_stale_deleted_images(workspace_root: String, max_age_hours: u64) -> Result<(), String> {
    let root = PathBuf::from(workspace_root);
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(max_age_hours.saturating_mul(60 * 60)))
        .unwrap_or(UNIX_EPOCH);
    cleanup_deleted_images(&root, cutoff)
}

#[tauri::command]
fn resolve_local_asset(path: String) -> Result<Option<String>, String> {
    let path = PathBuf::from(path);
    Ok(path.exists().then(|| normalize(&path)))
}

#[tauri::command]
fn read_local_image_data_url(path: String) -> Result<String, String> {
    let path = PathBuf::from(path);
    let bytes = fs::read(&path).map_err(|error| error.to_string())?;
    let encoded = general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{};base64,{}", image_mime(&path), encoded))
}

#[tauri::command]
fn reconcile_picture_assets(active_file_path: String, content: String) -> Result<(), String> {
    let active_path = PathBuf::from(active_file_path);
    let Some(parent) = active_path.parent() else {
        return Ok(());
    };

    let picture_dir = parent.join("picture");
    let trash_dir = parent.join(".topplan").join("deleted-images");
    fs::create_dir_all(&trash_dir).map_err(|error| error.to_string())?;

    let referenced: HashSet<String> = extract_image_paths_from_content(&content)
        .into_iter()
        .filter_map(|raw| {
            let normalized = raw.replace('\\', "/");
            normalized
                .strip_prefix("picture/")
                .filter(|name| !name.contains('/') && !name.contains(".."))
                .map(|name| name.to_string())
        })
        .collect();

    fs::create_dir_all(&picture_dir).map_err(|error| error.to_string())?;

    for file_name in &referenced {
        let current = picture_dir.join(file_name);
        let deleted = trash_dir.join(file_name);
        if !current.exists() && deleted.exists() {
            fs::rename(&deleted, &current).map_err(|error| error.to_string())?;
        }
    }

    for entry in fs::read_dir(&picture_dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(file_name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if !file_name.starts_with("topplan-") {
            continue;
        }
        if referenced.contains(file_name) {
            continue;
        }
        let deleted = trash_dir.join(file_name);
        if deleted.exists() {
            fs::remove_file(&deleted).map_err(|error| error.to_string())?;
        }
        fs::rename(&path, deleted).map_err(|error| error.to_string())?;
    }

    Ok(())
}

#[tauri::command]
fn save_pasted_image(active_file_path: String, bytes: Vec<u8>, extension: String) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("Clipboard image is empty.".to_string());
    }

    let active_path = PathBuf::from(active_file_path);
    let Some(parent) = active_path.parent() else {
        return Err("Current Markdown file has no parent directory.".to_string());
    };

    let extension = safe_image_extension(&extension)?;
    let picture_dir = parent.join("picture");
    fs::create_dir_all(&picture_dir).map_err(|error| error.to_string())?;

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let file_name = format!("topplan-{timestamp}.{extension}");
    let image_path = picture_dir.join(&file_name);
    fs::write(&image_path, bytes).map_err(|error| error.to_string())?;

    Ok(format!("picture/{file_name}"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteDayInfo {
    pub path: String,
    pub name: String,
    pub modified_at_ms: u64,
    pub polish_path: Option<String>,
    pub polish_name: Option<String>,
    pub polish_modified_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNoteSummaryInfo {
    pub path: String,
    pub name: String,
    pub modified_at_ms: u64,
    pub range_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickNotesSnapshot {
    pub days: Vec<QuickNoteDayInfo>,
    pub summaries: Vec<QuickNoteSummaryInfo>,
}

fn quick_notes_root(workspace_root: &str) -> PathBuf {
    PathBuf::from(workspace_root).join(QUICK_NOTES_DIR_NAME)
}

fn modified_at_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// 是否为每日文件名（YYYY-MM-DD.md）。
fn is_quick_note_date_file(name: &str) -> bool {
    let bytes = name.as_bytes();
    bytes.len() == 13 && bytes[4] == b'-' && bytes[7] == b'-' && name.ends_with(".md")
        && name[0..4].chars().all(|c| c.is_ascii_digit())
        && name[5..7].chars().all(|c| c.is_ascii_digit())
        && name[8..10].chars().all(|c| c.is_ascii_digit())
}

/// 从 AI 文件名提取日期/范围键（" - 20250113" / " - 20250106_0112"）。
fn ai_file_range_key(file_name: &str) -> Option<String> {
    let stem = file_name.strip_suffix(".md")?;
    let (_, key) = stem.rsplit_once(" - ")?;
    let valid = if key.len() == 8 {
        key.chars().all(|c| c.is_ascii_digit())
    } else if key.len() == 17 {
        let (start, end) = key.split_once('_')?;
        start.len() == 8
            && end.len() == 8
            && start.chars().all(|c| c.is_ascii_digit())
            && end.chars().all(|c| c.is_ascii_digit())
    } else {
        false
    };
    valid.then(|| key.to_string())
}

/// "20250113" → "2025-01-13.md"。
fn date_key_to_file_name(key: &str) -> Option<String> {
    if key.len() != 8 || !key.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(format!("{}-{}-{}.md", &key[0..4], &key[4..6], &key[6..8]))
}

/// "2025-01-13.md" → "20250113"。
fn date_file_name_to_key(name: &str) -> Option<String> {
    if !is_quick_note_date_file(name) {
        return None;
    }
    Some(format!("{}{}{}", &name[0..4], &name[5..7], &name[8..10]))
}

#[tauri::command]
fn save_quick_note_image(workspace_root: String, folder_path: Option<String>, bytes: Vec<u8>, extension: String) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("Clipboard image is empty.".to_string());
    }

    let extension = safe_image_extension(&extension)?;
    let images_dir = folder_path
        .map(PathBuf::from)
        .unwrap_or_else(|| quick_notes_root(&workspace_root))
        .join("images");
    fs::create_dir_all(&images_dir).map_err(|error| error.to_string())?;

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let file_name = format!("topplan-{timestamp}.{extension}");
    fs::write(images_dir.join(&file_name), bytes).map_err(|error| error.to_string())?;

    let workspace = PathBuf::from(&workspace_root);
    let relative = images_dir
        .strip_prefix(&workspace)
        .ok()
        .map(|path| path.join(&file_name))
        .map(|path| normalize(&path))
        .unwrap_or_else(|| format!("images/{file_name}"));
    Ok(relative)
}

#[tauri::command]
fn list_quick_note_days(workspace_root: String, folder_path: Option<String>) -> Result<QuickNotesSnapshot, String> {
    let root = folder_path
        .map(PathBuf::from)
        .unwrap_or_else(|| quick_notes_root(&workspace_root));
    let mut days: Vec<QuickNoteDayInfo> = Vec::new();
    let mut summaries: Vec<QuickNoteSummaryInfo> = Vec::new();

    let mut ai_files: Vec<(String, PathBuf, String, u64)> = Vec::new();
    let ai_dir = root.join("ai");
    if ai_dir.exists() {
        for entry in fs::read_dir(&ai_dir).map_err(|error| error.to_string())? {
            let entry = entry.map_err(|error| error.to_string())?;
            let path = entry.path();
            if !path.is_file() || !is_markdown(&path) {
                continue;
            }
            let Some(name) = path.file_name().and_then(|name| name.to_str()).map(|name| name.to_string()) else {
                continue;
            };
            if let Some(key) = ai_file_range_key(&name) {
                let modified = modified_at_ms(&path);
                ai_files.push((name, path, key, modified));
            }
        }
    }

    if root.exists() {
        for entry in fs::read_dir(&root).map_err(|error| error.to_string())? {
            let entry = entry.map_err(|error| error.to_string())?;
            let path = entry.path();
            if !path.is_file() || !is_markdown(&path) {
                continue;
            }
            let Some(name) = path.file_name().and_then(|name| name.to_str()).map(|name| name.to_string()) else {
                continue;
            };
            if !is_quick_note_date_file(&name) {
                continue;
            }
            let mut polish_path = None;
            let mut polish_name = None;
            let mut polish_modified_at_ms = None;
            for (ai_name, ai_path, key, modified) in &ai_files {
                if !key.contains('_') && date_key_to_file_name(key).as_deref() == Some(name.as_str()) {
                    polish_path = Some(normalize(ai_path));
                    polish_name = Some(ai_name.clone());
                    polish_modified_at_ms = Some(*modified);
                    break;
                }
            }
            days.push(QuickNoteDayInfo {
                path: normalize(&path),
                name: name.clone(),
                modified_at_ms: modified_at_ms(&path),
                polish_path,
                polish_name,
                polish_modified_at_ms,
            });
        }
    }

    for (ai_name, ai_path, key, modified) in ai_files {
        if key.contains('_') {
            summaries.push(QuickNoteSummaryInfo {
                path: normalize(&ai_path),
                name: ai_name,
                modified_at_ms: modified,
                range_key: key,
            });
        }
    }

    days.sort_by(|left, right| right.name.cmp(&left.name));
    summaries.sort_by(|left, right| right.name.cmp(&left.name));

    Ok(QuickNotesSnapshot { days, summaries })
}

#[tauri::command]
fn delete_quick_note_file(path: String) -> Result<(), String> {
    let path_buf = PathBuf::from(&path);
    if !path_buf.exists() {
        return Ok(());
    }

    let parent_is_quick_notes = path_buf.parent().map(|parent| {
        parent
            .file_name()
            .and_then(|name| name.to_str())
            .map(|name| name == QUICK_NOTES_DIR_NAME)
            .unwrap_or(false)
            || parent.join("ai").exists()
    }).unwrap_or(false);

    if parent_is_quick_notes {
        if let Some(name) = path_buf.file_name().and_then(|name| name.to_str()) {
            if let Some(key) = date_file_name_to_key(name) {
                let ai_dir = path_buf.parent().map(|parent| parent.join("ai"));
                if let Some(ai_dir) = ai_dir.filter(|dir| dir.exists()) {
                    for entry in fs::read_dir(&ai_dir).map_err(|error| error.to_string())? {
                        let entry = entry.map_err(|error| error.to_string())?;
                        let ai_path = entry.path();
                        if !ai_path.is_file() {
                            continue;
                        }
                        let Some(ai_name) = ai_path.file_name().and_then(|name| name.to_str()).map(|name| name.to_string()) else {
                            continue;
                        };
                        if ai_file_range_key(&ai_name).as_deref() == Some(key.as_str()) {
                            fs::remove_file(&ai_path).map_err(|error| error.to_string())?;
                        }
                    }
                }
            }
        }
    }

    fs::remove_file(&path_buf).map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_quick_note_ai_versions(
    workspace_root: String,
    folder_path: Option<String>,
    kind: String,
    range_key: String,
) -> Result<(), String> {
    let root = folder_path
        .map(PathBuf::from)
        .unwrap_or_else(|| quick_notes_root(&workspace_root));
    let ai_dir = root.join("ai");
    if !ai_dir.exists() {
        return Ok(());
    }

    let expected_prefix = match kind.as_str() {
        "polish" => "ai提炼的精炼版：",
        "summary" => "ai提炼的精炼总结版：",
        _ => return Err("Unknown AI document kind.".to_string()),
    };

    for entry in fs::read_dir(&ai_dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if name.starts_with(expected_prefix)
            && ai_file_range_key(name).as_deref() == Some(range_key.as_str())
        {
            fs::remove_file(path).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[derive(Default)]
struct AiGenerationRegistry(Mutex<HashMap<String, futures_util::future::AbortHandle>>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiGenerateRequest {
    pub generation_id: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub messages: Vec<serde_json::Value>,
    #[serde(default)]
    pub max_completion_tokens: Option<u32>,
    #[serde(default)]
    pub temperature: Option<f64>,
    #[serde(default)]
    pub thinking: Option<bool>,
}

fn read_settings_file(app: &AppHandle) -> AppSettings {
    let path = app_config_file(app);
    match path {
        Ok(path) if path.exists() => fs::read_to_string(&path)
            .ok()
            .and_then(|content| serde_json::from_str(&content).ok())
            .unwrap_or_default(),
        _ => AppSettings::default(),
    }
}

fn ai_usage_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("ai-usage.json"))
}

fn map_ai_http_error(status: u16, body: &str) -> String {
    let preview: String = body.chars().take(200).collect();
    match status {
        401 => format!("API key 无效（401）{preview}"),
        402 => format!("账户余额不足（402）{preview}"),
        403 => format!("无权限访问（403）{preview}"),
        404 => format!("模型或端点不存在（404）{preview}"),
        421 => format!("账号状态异常（421）{preview}"),
        429 => format!("请求过于频繁或额度已用尽（429）{preview}"),
        500 => format!("服务端错误（500）{preview}"),
        503 => format!("服务暂不可用（503）{preview}"),
        _ => format!("HTTP {status}: {preview}"),
    }
}

fn parse_ai_sse_event(event: &str) -> Vec<serde_json::Value> {
    let data = event
        .lines()
        .filter_map(|line| line.strip_prefix("data:").map(str::trim))
        .collect::<Vec<_>>()
        .join("\n");
    if data.is_empty() || data == "[DONE]" {
        return Vec::new();
    }
    serde_json::from_str::<serde_json::Value>(&data).ok().into_iter().collect()
}

fn next_ai_sse_event_end(buffer: &str) -> Option<(usize, usize)> {
    let line_feed = buffer.find("\n\n").map(|position| (position, 2));
    let carriage_return_line_feed = buffer.find("\r\n\r\n").map(|position| (position, 4));
    match (line_feed, carriage_return_line_feed) {
        (Some(left), Some(right)) => Some(if left.0 <= right.0 { left } else { right }),
        (Some(found), None) | (None, Some(found)) => Some(found),
        (None, None) => None,
    }
}

fn drain_ai_sse_events(buffer: &mut String, flush: bool) -> Vec<serde_json::Value> {
    let mut values = Vec::new();
    while let Some((position, delimiter_length)) = next_ai_sse_event_end(buffer) {
        let event = buffer[..position].to_string();
        *buffer = buffer[position + delimiter_length..].to_string();
        values.extend(parse_ai_sse_event(&event));
    }
    if flush && !buffer.trim().is_empty() {
        let event = std::mem::take(buffer);
        values.extend(parse_ai_sse_event(&event));
    }
    values
}

fn emit_ai_sse_values(
    app: &AppHandle,
    generation_id: &str,
    values: Vec<serde_json::Value>,
    usage: &mut Option<serde_json::Value>,
    output: &mut String,
) {
    for value in values {
        if let Some(delta) = value.pointer("/choices/0/delta/content").and_then(|v| v.as_str()) {
            output.push_str(delta);
            let _ = app.emit(
                "ai-chunk",
                serde_json::json!({ "generationId": generation_id, "text": delta }),
            );
        }
        if let Some(delta) = value.pointer("/choices/0/delta/reasoning_content").and_then(|v| v.as_str()) {
            let _ = app.emit(
                "ai-thinking",
                serde_json::json!({ "generationId": generation_id, "text": delta }),
            );
        }
        if let Some(current_usage) = value.get("usage").filter(|value| !value.is_null()) {
            *usage = Some(current_usage.clone());
        }
    }
}

fn record_ai_usage(app: &AppHandle, usage_value: &serde_json::Value) {
    let prompt_tokens = usage_value.get("prompt_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
    let completion_tokens = usage_value.get("completion_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
    let cached_tokens = usage_value
        .pointer("/prompt_tokens_details/cached_tokens")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    let settings = read_settings_file(app);
    let ai = settings.quick_notes.ai;
    let estimated_cost = cached_tokens as f64 / 1e6 * ai.price_cache_hit
        + prompt_tokens.saturating_sub(cached_tokens) as f64 / 1e6 * ai.price_cache_miss
        + completion_tokens as f64 / 1e6 * ai.price_output;

    let Ok(file) = ai_usage_file(app) else {
        return;
    };
    let mut data: serde_json::Value = if file.exists() {
        fs::read_to_string(&file)
            .ok()
            .and_then(|content| serde_json::from_str(&content).ok())
            .unwrap_or_else(|| serde_json::json!({}))
    } else {
        serde_json::json!({})
    };
    let month = chrono::Local::now().format("%Y-%m").to_string();
    let entry = data
        .get_mut(&month)
        .cloned()
        .unwrap_or_else(|| serde_json::json!({ "calls": 0, "promptTokens": 0, "completionTokens": 0, "cachedTokens": 0, "estimatedCost": 0.0 }));
    let mut entry = entry;
    entry["calls"] = serde_json::json!(entry["calls"].as_u64().unwrap_or(0) + 1);
    entry["promptTokens"] = serde_json::json!(entry["promptTokens"].as_u64().unwrap_or(0) + prompt_tokens);
    entry["completionTokens"] = serde_json::json!(entry["completionTokens"].as_u64().unwrap_or(0) + completion_tokens);
    entry["cachedTokens"] = serde_json::json!(entry["cachedTokens"].as_u64().unwrap_or(0) + cached_tokens);
    entry["estimatedCost"] = serde_json::json!(entry["estimatedCost"].as_f64().unwrap_or(0.0) + estimated_cost);
    data[month] = entry;
    if let Ok(content) = serde_json::to_string_pretty(&data) {
        let _ = fs::write(&file, content);
    }
}

#[tauri::command]
async fn call_ai_stream(
    app: AppHandle,
    state: State<'_, AiGenerationRegistry>,
    request: AiGenerateRequest,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|error| error.to_string())?;

    let url = format!("{}/chat/completions", request.base_url.trim_end_matches('/'));
    let mut body = serde_json::json!({
        "model": request.model,
        "messages": request.messages,
        "stream": true,
    });
    if let Some(max_tokens) = request.max_completion_tokens {
        body["max_completion_tokens"] = serde_json::json!(max_tokens);
    }
    if let Some(temperature) = request.temperature {
        body["temperature"] = serde_json::json!(temperature);
    }
    if let Some(thinking) = request.thinking {
        body["thinking"] = serde_json::json!(thinking);
    }

    let generation_id = request.generation_id.clone();
    let outer_generation_id = generation_id.clone();
    let outer_app = app.clone();
    let (abort_handle, abort_registration) = futures_util::future::AbortHandle::new_pair();
    state.0.lock().unwrap().insert(generation_id.clone(), abort_handle);

    let operation = async move {
        let response = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", request.api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|error| error.to_string())?;

        let status = response.status();
        if !status.is_success() {
            let text = response.text().await.unwrap_or_default();
            let message = map_ai_http_error(status.as_u16(), &text);
            let _ = app.emit("ai-error", serde_json::json!({ "generationId": generation_id, "message": message }));
            return Ok::<(), String>(());
        }

        let mut stream = response.bytes_stream();
        let mut buffer = String::new();
        let mut usage: Option<serde_json::Value> = None;
        let mut output = String::new();

        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|error| error.to_string())?;
            buffer.push_str(&String::from_utf8_lossy(&chunk));
            emit_ai_sse_values(
                &app,
                &generation_id,
                drain_ai_sse_events(&mut buffer, false),
                &mut usage,
                &mut output,
            );
        }

        emit_ai_sse_values(
            &app,
            &generation_id,
            drain_ai_sse_events(&mut buffer, true),
            &mut usage,
            &mut output,
        );

        if let Some(current_usage) = &usage {
            record_ai_usage(&app, current_usage);
            let _ = app.emit(
                "ai-done",
                serde_json::json!({ "generationId": generation_id, "usage": current_usage, "content": output }),
            );
        } else {
            let _ = app.emit(
                "ai-done",
                serde_json::json!({ "generationId": generation_id, "usage": null, "content": output }),
            );
        }
        Ok::<(), String>(())
    };

    let operation = futures_util::future::Abortable::new(operation, abort_registration);
    match operation.await {
        Ok(result) => {
            state.0.lock().unwrap().remove(&outer_generation_id);
            result
        }
        Err(_aborted) => {
            state.0.lock().unwrap().remove(&outer_generation_id);
            let _ = outer_app.emit("ai-error", serde_json::json!({ "generationId": outer_generation_id, "message": "已取消" }));
            Ok(())
        }
    }
}

#[tauri::command]
fn cancel_ai_generation(state: State<'_, AiGenerationRegistry>, generation_id: String) -> Result<(), String> {
    if let Some(handle) = state.0.lock().unwrap().remove(&generation_id) {
        handle.abort();
    }
    Ok(())
}

#[tauri::command]
async fn test_ai_connection(base_url: String, api_key: String, model: String) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|error| error.to_string())?;

    let started = std::time::Instant::now();
    let models_url = format!("{}/models", base_url.trim_end_matches('/'));
    let response = client
        .get(&models_url)
        .header("Authorization", format!("Bearer {api_key}"))
        .send()
        .await;

    match response {
        Ok(response) if response.status().is_success() => {
            let latency_ms = started.elapsed().as_millis() as u64;
            let body: serde_json::Value = response.json().await.unwrap_or_default();
            let models = body
                .get("data")
                .and_then(|value| value.as_array())
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|item| item.get("id").and_then(|id| id.as_str()).map(|id| id.to_string()))
                        .collect::<Vec<String>>()
                });
            Ok(serde_json::json!({ "ok": true, "latencyMs": latency_ms, "models": models }))
        }
        _ => {
            let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
            let body = serde_json::json!({
                "model": model,
                "messages": [{ "role": "user", "content": "ping" }],
                "max_completion_tokens": 1,
                "stream": false,
            });
            match client
                .post(&url)
                .header("Authorization", format!("Bearer {api_key}"))
                .json(&body)
                .send()
                .await
            {
                Ok(response) => {
                    let status = response.status();
                    if status.is_success() {
                        let latency_ms = started.elapsed().as_millis() as u64;
                        Ok(serde_json::json!({ "ok": true, "latencyMs": latency_ms, "models": null }))
                    } else {
                        let text = response.text().await.unwrap_or_default();
                        Ok(serde_json::json!({ "ok": false, "latencyMs": 0, "error": map_ai_http_error(status.as_u16(), &text) }))
                    }
                }
                Err(error) => Ok(serde_json::json!({ "ok": false, "latencyMs": 0, "error": error.to_string() })),
            }
        }
    }
}

#[tauri::command]
fn get_ai_usage(app: AppHandle) -> Result<serde_json::Value, String> {
    let file = ai_usage_file(&app)?;
    if !file.exists() {
        return Ok(serde_json::json!({ "month": chrono::Local::now().format("%Y-%m").to_string(), "calls": 0, "promptTokens": 0, "completionTokens": 0, "cachedTokens": 0, "estimatedCost": 0.0 }));
    }
    let content = fs::read_to_string(&file).map_err(|error| error.to_string())?;
    let data: serde_json::Value = serde_json::from_str(&content).map_err(|error| error.to_string())?;
    let month = chrono::Local::now().format("%Y-%m").to_string();
    let entry = data
        .get(&month)
        .cloned()
        .unwrap_or_else(|| serde_json::json!({ "calls": 0, "promptTokens": 0, "completionTokens": 0, "cachedTokens": 0, "estimatedCost": 0.0 }));
    let mut result = entry;
    result["month"] = serde_json::json!(month);
    Ok(result)
}

#[tauri::command]
fn show_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.show().map_err(|error| error.to_string())?;
        window.unminimize().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn open_quick_capture_window(app: AppHandle) -> Result<(), String> {
    let settings = get_settings(app.clone())?;
    if let Some(window) = app.get_webview_window("quick-capture") {
        window
            .set_always_on_top(settings.quick_notes.capture_always_on_top)
            .map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
        window.unminimize().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
        return Ok(());
    }

    let (x, y) = settings
        .quick_notes
        .capture_position
        .map(|position| (position.x as f64, position.y as f64))
        .or_else(|| {
            main_monitor_work_area_logical(&app).map(|(area_x, area_y, area_width, area_height)| {
                (
                    area_x + (area_width - QUICK_CAPTURE_WIDTH) / 2.0,
                    area_y + (area_height - QUICK_CAPTURE_HEIGHT) / 2.0,
                )
            })
        })
        .unwrap_or((72.0, 72.0));

    let window = WebviewWindowBuilder::new(
        &app,
        "quick-capture",
        WebviewUrl::App("index.html?topplanMode=quick-capture".into()),
    )
    .title("TopPlan 随手记")
    .inner_size(QUICK_CAPTURE_WIDTH, QUICK_CAPTURE_HEIGHT)
    .position(x, y)
    .decorations(false)
    .transparent(true)
    .resizable(false)
    .always_on_top(settings.quick_notes.capture_always_on_top)
    .skip_taskbar(true)
    .focused(true)
    .shadow(false)
    .visible(true)
    .build()
    .map_err(|error| error.to_string())?;

    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}

fn paired_mini_note_positions(app: &AppHandle) -> Option<[(f64, f64); 2]> {
    let (area_x, area_y, area_width, _area_height) = main_monitor_work_area_logical(app)?;
    let pair_width = MINI_WINDOW_WIDTH * 2.0 + MINI_WINDOW_GAP;
    let start_x = (area_x + area_width - pair_width - MINI_WINDOW_MARGIN).max(area_x + MINI_WINDOW_MARGIN);
    let y = area_y + MINI_WINDOW_MARGIN;
    Some([(start_x, y), (start_x + MINI_WINDOW_WIDTH + MINI_WINDOW_GAP, y)])
}

fn open_mini_note_window_internal(
    app: &AppHandle,
    registry: &MiniNoteWindowRegistry,
    path: String,
    preferred_position: Option<(f64, f64)>,
    toggle_existing: bool,
    focus: bool,
) -> Result<(), String> {
    let markdown_path = PathBuf::from(&path);
    if !markdown_path.exists() || !is_markdown(&markdown_path) {
        return Err("Only existing Markdown files can be opened as mini notes.".to_string());
    }
    let normalized_path = normalize(&markdown_path);

    let existing_label = registry
        .0
        .lock()
        .map_err(|error| error.to_string())?
        .get(&normalized_path)
        .cloned();
    if let Some(existing_label) = existing_label {
        if let Some(existing_window) = app.get_webview_window(&existing_label) {
            if toggle_existing {
                registry
                    .0
                    .lock()
                    .map_err(|error| error.to_string())?
                    .remove(&normalized_path);
                existing_window.close().map_err(|error| error.to_string())?;
                return Ok(());
            }
            if let Some((x, y)) = preferred_position {
                existing_window
                    .set_position(Position::Logical(LogicalPosition::new(x, y)))
                    .map_err(|error| error.to_string())?;
            }
            existing_window.show().map_err(|error| error.to_string())?;
            existing_window.unminimize().map_err(|error| error.to_string())?;
            if focus {
                existing_window.set_focus().map_err(|error| error.to_string())?;
            }
            return Ok(());
        }
        registry
            .0
            .lock()
            .map_err(|error| error.to_string())?
            .remove(&normalized_path);
    }

    let open_count = registry.0.lock().map_err(|error| error.to_string())?.len();
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let label = format!("mini-note-{timestamp}-{open_count}");
    let encoded_path = general_purpose::URL_SAFE_NO_PAD.encode(path.as_bytes());
    let fallback_offset = open_count as f64 * MINI_WINDOW_GAP;
    let (x, y) = preferred_position
        .or_else(|| mini_note_window_position(app, open_count))
        .unwrap_or((72.0 + fallback_offset, 72.0));
    let window = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App(format!("index.html?topplanMode=mini&file={encoded_path}").into()),
    )
    .title("TopPlan 便签")
    .inner_size(MINI_WINDOW_WIDTH, MINI_WINDOW_HEIGHT)
    .min_inner_size(MINI_WINDOW_MIN_WIDTH, MINI_WINDOW_MIN_HEIGHT)
    .max_inner_size(MINI_WINDOW_MAX_WIDTH, MINI_WINDOW_MAX_HEIGHT)
    .position(x, y)
    .decorations(false)
    .transparent(true)
    .resizable(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(true)
    .focused(focus)
    .shadow(false)
    .build()
    .map_err(|error| error.to_string())?;

    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    if focus {
        window.set_focus().map_err(|error| error.to_string())?;
    }

    registry
        .0
        .lock()
        .map_err(|error| error.to_string())?
        .insert(normalized_path.clone(), window.label().to_string());
    let app_for_close = app.clone();
    let parent_label = window.label().to_string();
    window.on_window_event(move |event| {
        match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                let _ = position_mini_control(&app_for_close, &parent_label);
                #[cfg(target_os = "windows")]
                if let Some(parent) = app_for_close.get_webview_window(&parent_label) {
                    let click_registry = app_for_close.state::<ClickThroughWindowRegistry>();
                    if let Ok(mut state) = click_registry.state.lock() {
                        if let Some(baselines) = state.window_styles.get_mut(&parent_label) {
                            let _ = sync_native_child_click_through(&parent, baselines, true);
                        }
                    };
                }
            }
            WindowEvent::Destroyed | WindowEvent::CloseRequested { .. } => {
                let registry = app_for_close.state::<MiniNoteWindowRegistry>();
                if let Ok(mut windows) = registry.0.lock() {
                    windows.remove(&normalized_path);
                };
                let click_registry = app_for_close.state::<ClickThroughWindowRegistry>();
                if let Ok(mut state) = click_registry.state.lock() {
                    state.window_styles.remove(&parent_label);
                }
                if let Some(control) = app_for_close.get_webview_window(&mini_control_label(&parent_label)) {
                    let _ = close_mini_control(&control);
                }
            }
            _ => {}
        }
    });
    enable_new_mini_note_click_through_if_needed(app, window.label())?;
    Ok(())
}

#[tauri::command]
async fn open_mini_note_window(
    app: AppHandle,
    registry: State<'_, MiniNoteWindowRegistry>,
    path: String,
) -> Result<(), String> {
    open_mini_note_window_internal(&app, &registry, path, None, true, true)
}

#[tauri::command]
async fn open_mini_note_pair(
    app: AppHandle,
    registry: State<'_, MiniNoteWindowRegistry>,
    paths: Vec<String>,
) -> Result<(), String> {
    if paths.len() != 2 || paths[0] == paths[1] {
        return Err("Split mini note mode requires two different Markdown files.".to_string());
    }
    let positions = paired_mini_note_positions(&app).unwrap_or([
        (72.0, 72.0),
        (72.0 + MINI_WINDOW_WIDTH + MINI_WINDOW_GAP, 72.0),
    ]);
    for (index, path) in paths.into_iter().enumerate() {
        open_mini_note_window_internal(
            &app,
            &registry,
            path,
            Some(positions[index]),
            false,
            index == 1,
        )?;
    }
    Ok(())
}

fn mini_control_label(parent_label: &str) -> String {
    format!("mini-note-control-{parent_label}")
}

fn close_mini_control<R: tauri::Runtime>(control: &tauri::WebviewWindow<R>) -> Result<(), String> {
    // Hide first so WebView2 does not deliver focus messages while its controller is being torn down.
    let _ = control.hide();
    control.close().map_err(|error| error.to_string())
}

fn mini_control_geometry(
    position: PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
    scale: f64,
) -> (i32, i32, i32) {
    let control_size = (MINI_CONTROL_SIZE * scale).round().max(1.0) as i32;
    let x = position.x + size.width as i32 - (MINI_CONTROL_RIGHT_OFFSET * scale).round() as i32;
    let y = position.y + (MINI_CONTROL_TOP_OFFSET * scale).round() as i32;
    (x, y, control_size)
}

fn position_mini_control(app: &AppHandle, parent_label: &str) -> Result<(), String> {
    let Some(parent) = app.get_webview_window(parent_label) else {
        return Ok(());
    };
    let Some(control) = app.get_webview_window(&mini_control_label(parent_label)) else {
        return Ok(());
    };
    let position = parent.outer_position().map_err(|error| error.to_string())?;
    let size = parent.outer_size().map_err(|error| error.to_string())?;
    let scale = parent.scale_factor().map_err(|error| error.to_string())?;
    let (x, y, control_size) = mini_control_geometry(position, size, scale);
    #[cfg(target_os = "windows")]
    unsafe {
        let hwnd = control.hwnd().map_err(|error| error.to_string())?;
        SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            x,
            y,
            control_size,
            control_size,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
        .map_err(|error| error.to_string())?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        control
            .set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
                control_size as u32,
                control_size as u32,
            )))
            .map_err(|error| error.to_string())?;
        control
            .set_position(Position::Physical(PhysicalPosition::new(x, y)))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn click_through_style(style: isize) -> isize {
    // WebView2 child HWNDs keep their native composition flags; only add hit-test transparency.
    let transparent = WS_EX_TRANSPARENT.0 as isize;
    style | transparent
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn collect_child_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let handles = &mut *(lparam.0 as *mut Vec<isize>);
    handles.push(hwnd.0 as isize);
    BOOL(1)
}

#[cfg(target_os = "windows")]
fn native_child_window_handles<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<Vec<isize>, String> {
    // Tauri updates the host HWND, while WebView2 receives input through child HWNDs.
    let root = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    let mut handles = Vec::new();
    unsafe {
        let _ = EnumChildWindows(
            Some(HWND(root as _)),
            Some(collect_child_window),
            LPARAM(&mut handles as *mut Vec<isize> as isize),
        );
    }
    Ok(handles)
}

#[cfg(target_os = "windows")]
fn native_window_class(handle: isize) -> String {
    let mut buffer = [0u16; 256];
    let length = unsafe { GetClassNameW(HWND(handle as _), &mut buffer) };
    String::from_utf16_lossy(&buffer[..length.max(0) as usize])
}

#[cfg(target_os = "windows")]
fn apply_native_window_style(handle: isize, style: isize) -> Result<(), String> {
    unsafe {
        SetLastError(WIN32_ERROR(0));
        SetWindowLongPtrW(HWND(handle as _), GWL_EXSTYLE, style);
        let error = GetLastError();
        let after = GetWindowLongPtrW(HWND(handle as _), GWL_EXSTYLE);
        if after != style {
            return Err(format!(
                "Failed to set click-through style on {} (HWND 0x{handle:X}): desired 0x{style:X}, got 0x{after:X}, error {}.",
                native_window_class(handle),
                error.0
            ));
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn sync_native_child_click_through<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    baselines: &mut HashMap<isize, isize>,
    enabled: bool,
) -> Result<(), String> {
    for handle in native_child_window_handles(window)? {
        let current_style = unsafe { GetWindowLongPtrW(HWND(handle as _), GWL_EXSTYLE) };
        let baseline = *baselines.entry(handle).or_insert(current_style);
        let desired_style = if enabled {
            click_through_style(baseline)
        } else {
            baseline
        };
        if current_style != desired_style {
            apply_native_window_style(handle, desired_style)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn enable_native_click_through<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<HashMap<isize, isize>, String> {
    let mut baselines = HashMap::new();
    window
        .set_ignore_cursor_events(true)
        .map_err(|error| error.to_string())?;
    if let Err(error) = sync_native_child_click_through(window, &mut baselines, true) {
        let _ = window.set_ignore_cursor_events(false);
        return Err(error);
    }
    Ok(baselines)
}

#[cfg(target_os = "windows")]
fn start_click_through_resync(app: AppHandle, parent_label: String) {
    let _ = std::thread::Builder::new()
        .name(format!("click-through-{parent_label}"))
        .spawn(move || loop {
            std::thread::sleep(Duration::from_millis(100));
            let Some(parent) = app.get_webview_window(&parent_label) else {
                break;
            };
            let registry = app.state::<ClickThroughWindowRegistry>();
            let Ok(mut state) = registry.state.lock() else {
                break;
            };
            let Some(baselines) = state.window_styles.get_mut(&parent_label) else {
                break;
            };
            let _ = sync_native_child_click_through(&parent, baselines, true);
        });
}

#[cfg(target_os = "windows")]
fn restore_native_window_styles(styles: &HashMap<isize, isize>) {
    for (handle, style) in styles {
        let hwnd = HWND(*handle as _);
        if unsafe { IsWindow(Some(hwnd)) }.as_bool() {
            let _ = apply_native_window_style(*handle, *style);
        }
    }
}

#[cfg(test)]
fn expanded_split_geometry(
    window_x: i32,
    inner_width: u32,
    outer_width: u32,
    work_x: i32,
    work_width: u32,
) -> (i32, u32) {
    expanded_window_geometry(window_x, inner_width, outer_width, inner_width, work_x, work_width)
}

fn expanded_window_geometry(
    window_x: i32,
    original_inner_width: u32,
    original_outer_width: u32,
    additional_width: u32,
    work_x: i32,
    work_width: u32,
) -> (i32, u32) {
    let desired_outer_width = original_outer_width.saturating_add(additional_width);
    let expanded_outer_width = desired_outer_width.min(work_width).max(original_outer_width);
    let expanded_inner_width = original_inner_width.saturating_add(expanded_outer_width.saturating_sub(original_outer_width));
    let work_right = work_x.saturating_add(work_width as i32);
    let expanded_right = window_x.saturating_add(expanded_outer_width as i32);
    let expanded_x = if expanded_right > work_right {
        work_right.saturating_sub(expanded_outer_width as i32).max(work_x)
    } else {
        window_x.max(work_x)
    };
    (expanded_x, expanded_inner_width)
}

const SETTINGS_PANEL_WIDTH: f64 = 320.0;

fn set_main_layout_open(
    app: &AppHandle,
    registry: &State<'_, MainWindowLayoutRegistry>,
    panel: MainWindowPanel,
    open: bool,
) -> Result<(), String> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    window.set_enabled(true).map_err(|error| error.to_string())?;
    window
        .set_ignore_cursor_events(false)
        .map_err(|error| error.to_string())?;

    let mut layout = registry.0.lock().map_err(|error| error.to_string())?;
    if open && layout.is_none() {
        let position = window.outer_position().map_err(|error| error.to_string())?;
        let inner_size = window.inner_size().map_err(|error| error.to_string())?;
        let outer_size = window.outer_size().map_err(|error| error.to_string())?;
        *layout = Some(MainWindowLayout {
            original: MainWindowFrame {
                x: position.x,
                y: position.y,
                inner_width: inner_size.width,
                inner_height: inner_size.height,
                outer_width: outer_size.width,
            },
            split_open: false,
            settings_open: false,
        });
    }

    let Some(current) = layout.as_mut() else {
        return Ok(());
    };
    match panel {
        MainWindowPanel::Split => current.split_open = open,
        MainWindowPanel::Settings => current.settings_open = open,
    }

    if !current.split_open && !current.settings_open {
        let original = current.original;
        window
            .set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
                original.inner_width,
                original.inner_height,
            )))
            .map_err(|error| error.to_string())?;
        window
            .set_position(Position::Physical(PhysicalPosition::new(original.x, original.y)))
            .map_err(|error| error.to_string())?;
        *layout = None;
        return Ok(());
    }

    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return Ok(());
    };
    let work_area = monitor.work_area();
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let settings_width = (SETTINGS_PANEL_WIDTH * scale).round() as u32;
    let split_width = current.original.inner_width;
    let additional_width = split_width
        .saturating_mul(u32::from(current.split_open))
        .saturating_add(settings_width.saturating_mul(u32::from(current.settings_open)));
    let (expanded_x, expanded_inner_width) = expanded_window_geometry(
        current.original.x,
        current.original.inner_width,
        current.original.outer_width,
        additional_width,
        work_area.position.x,
        work_area.size.width,
    );
    window
        .set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
            expanded_inner_width,
            current.original.inner_height,
        )))
        .map_err(|error| error.to_string())?;
    window
        .set_position(Position::Physical(PhysicalPosition::new(
            expanded_x,
            current.original.y,
        )))
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[derive(Clone, Copy)]
enum MainWindowPanel {
    Split,
    Settings,
}

#[tauri::command]
fn set_main_split_open(
    app: AppHandle,
    registry: State<'_, MainWindowLayoutRegistry>,
    open: bool,
) -> Result<(), String> {
    set_main_layout_open(&app, &registry, MainWindowPanel::Split, open)
}

#[tauri::command]
fn set_main_settings_open(
    app: AppHandle,
    registry: State<'_, MainWindowLayoutRegistry>,
    open: bool,
) -> Result<(), String> {
    set_main_layout_open(&app, &registry, MainWindowPanel::Settings, open)
}

fn is_mini_note_window_label(label: &str) -> bool {
    label.starts_with("mini-note-") && !label.starts_with("mini-note-control-")
}

fn mini_note_window_labels(app: &AppHandle) -> Vec<String> {
    let mut labels = app
        .webview_windows()
        .keys()
        .filter(|label| is_mini_note_window_label(label))
        .cloned()
        .collect::<Vec<_>>();
    labels.sort();
    labels
}

fn ensure_mini_control_window(app: &AppHandle, parent_label: &str) -> Result<(), String> {
    let control_label = mini_control_label(parent_label);
    if app.get_webview_window(&control_label).is_none() {
        let encoded_parent = general_purpose::URL_SAFE_NO_PAD.encode(parent_label.as_bytes());
        WebviewWindowBuilder::new(
            app,
            &control_label,
            WebviewUrl::App(
                format!("index.html?topplanMode=mini-control&parent={encoded_parent}").into(),
            ),
        )
        .title("TopPlan 鼠标穿透")
        .inner_size(MINI_CONTROL_SIZE, MINI_CONTROL_SIZE)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .shadow(false)
        .visible(false)
        .build()
        .map_err(|error| error.to_string())?;
    }
    position_mini_control(app, parent_label)?;
    if let Some(control) = app.get_webview_window(&control_label) {
        control.show().map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn enable_mini_note_click_through_window(
    app: &AppHandle,
    registry: &ClickThroughWindowRegistry,
    parent_label: &str,
) -> Result<(), String> {
    let Some(parent) = app.get_webview_window(parent_label) else {
        return Ok(());
    };
    ensure_mini_control_window(app, parent_label)?;

    #[cfg(target_os = "windows")]
    {
        let already_enabled = registry
            .state
            .lock()
            .map_err(|error| error.to_string())?
            .window_styles
            .contains_key(parent_label);
        if already_enabled {
            let mut state = registry.state.lock().map_err(|error| error.to_string())?;
            if let Some(baselines) = state.window_styles.get_mut(parent_label) {
                sync_native_child_click_through(&parent, baselines, true)?;
            }
        } else {
            let styles = match enable_native_click_through(&parent) {
                Ok(styles) => styles,
                Err(error) => {
                    if let Some(control) = app.get_webview_window(&mini_control_label(parent_label)) {
                        let _ = close_mini_control(&control);
                    }
                    return Err(error);
                }
            };
            match registry.state.lock() {
                Ok(mut state) => {
                    state.window_styles.insert(parent_label.to_string(), styles);
                }
                Err(error) => {
                    restore_native_window_styles(&styles);
                    let _ = parent.set_ignore_cursor_events(false);
                    if let Some(control) = app.get_webview_window(&mini_control_label(parent_label)) {
                        let _ = close_mini_control(&control);
                    }
                    return Err(error.to_string());
                }
            }
            start_click_through_resync(app.clone(), parent_label.to_string());
        }
    }
    #[cfg(not(target_os = "windows"))]
    parent
        .set_ignore_cursor_events(true)
        .map_err(|error| error.to_string())?;

    let _ = app.emit_to(parent_label, "mini-note-click-through-changed", true);
    Ok(())
}

fn disable_all_mini_note_click_through(
    app: &AppHandle,
    registry: &ClickThroughWindowRegistry,
) -> Result<(), String> {
    let mini_labels = mini_note_window_labels(app);
    #[cfg(target_os = "windows")]
    let window_styles = {
        let mut state = registry.state.lock().map_err(|error| error.to_string())?;
        state.enabled = false;
        std::mem::take(&mut state.window_styles)
    };
    #[cfg(not(target_os = "windows"))]
    {
        registry.state.lock().map_err(|error| error.to_string())?.enabled = false;
    }

    let mut first_error = None;
    for parent_label in &mini_labels {
        if let Some(parent) = app.get_webview_window(parent_label) {
            #[cfg(target_os = "windows")]
            {
                if let Err(error) = parent.set_ignore_cursor_events(false) {
                    first_error.get_or_insert_with(|| error.to_string());
                }
                if let Some(mut styles) = window_styles.get(parent_label).cloned() {
                    if let Err(error) = sync_native_child_click_through(&parent, &mut styles, false) {
                        first_error.get_or_insert(error);
                    }
                    restore_native_window_styles(&styles);
                }
            }
            #[cfg(not(target_os = "windows"))]
            if let Err(error) = parent.set_ignore_cursor_events(false) {
                first_error.get_or_insert_with(|| error.to_string());
            }
        }
        let _ = app.emit_to(parent_label, "mini-note-click-through-changed", false);
    }

    for (label, control) in app.webview_windows() {
        if label.starts_with("mini-note-control-") {
            if let Err(error) = close_mini_control(&control) {
                first_error.get_or_insert_with(|| error.to_string());
            }
        }
    }
    first_error.map_or(Ok(()), Err)
}

fn enable_new_mini_note_click_through_if_needed(app: &AppHandle, parent_label: &str) -> Result<(), String> {
    let registry = app.state::<ClickThroughWindowRegistry>();
    let enabled = registry
        .state
        .lock()
        .map_err(|error| error.to_string())?
        .enabled;
    if !enabled {
        return Ok(());
    }
    let _operation = registry.operation.lock().map_err(|error| error.to_string())?;
    if registry
        .state
        .lock()
        .map_err(|error| error.to_string())?
        .enabled
    {
        if let Err(error) = enable_mini_note_click_through_window(app, registry.inner(), parent_label) {
            let _ = disable_all_mini_note_click_through(app, registry.inner());
            return Err(error);
        }
    }
    Ok(())
}

#[tauri::command]
fn get_mini_note_click_through_state(
    click_registry: State<'_, ClickThroughWindowRegistry>,
) -> Result<bool, String> {
    Ok(click_registry
        .state
        .lock()
        .map_err(|error| error.to_string())?
        .enabled)
}

#[tauri::command]
async fn set_mini_note_click_through(
    app: AppHandle,
    click_registry: State<'_, ClickThroughWindowRegistry>,
    parent_label: String,
    enabled: bool,
) -> Result<(), String> {
    if !is_mini_note_window_label(&parent_label) {
        return Err("Click-through is only available for mini note windows.".to_string());
    }
    let _operation = click_registry.operation.lock().map_err(|error| error.to_string())?;
    if !enabled {
        return disable_all_mini_note_click_through(&app, click_registry.inner());
    }

    click_registry
        .state
        .lock()
        .map_err(|error| error.to_string())?
        .enabled = true;
    for label in mini_note_window_labels(&app) {
        if let Err(error) = enable_mini_note_click_through_window(&app, click_registry.inner(), &label) {
            let _ = disable_all_mini_note_click_through(&app, click_registry.inner());
            return Err(error);
        }
    }
    Ok(())
}

#[tauri::command]
fn open_file_in_main(app: AppHandle, path: String) -> Result<(), String> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };

    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    app.emit_to("main", "open-file-in-main", path)
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn toggle_app_windows(app: AppHandle) -> Result<(), String> {
    let Some(main_window) = app.get_webview_window("main") else {
        return Ok(());
    };

    let windows = app.webview_windows();
    if main_window.is_visible().map_err(|error| error.to_string())? {
        for window in windows.values() {
            window.hide().map_err(|error| error.to_string())?;
        }
    } else {
        for window in windows.values() {
            window.show().map_err(|error| error.to_string())?;
            window.unminimize().map_err(|error| error.to_string())?;
        }
        main_window.set_focus().map_err(|error| error.to_string())?;
    }

    Ok(())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "隐藏", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &hide, &quit])?;
    let mut builder = TrayIconBuilder::new().menu(&menu).show_menu_on_left_click(false);

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;

    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .manage(MiniNoteWindowRegistry::default())
        .manage(ClickThroughWindowRegistry::default())
        .manage(MainWindowLayoutRegistry::default())
        .manage(AiGenerationRegistry::default())
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            build_tray(app.handle())?;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_always_on_top(true);
                if let Some((x, y)) = main_window_position(app.handle()) {
                    let _ = window.set_position(Position::Logical(LogicalPosition::new(x, y)));
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            save_quick_capture_state,
            list_markdown_files,
            read_markdown_file,
            write_markdown_file,
            create_markdown_file,
            rename_markdown_file,
            scan_image_references,
            cleanup_stale_deleted_images,
            resolve_local_asset,
            read_local_image_data_url,
            reconcile_picture_assets,
            save_pasted_image,
            save_quick_note_image,
            list_quick_note_days,
            delete_quick_note_file,
            delete_quick_note_ai_versions,
            call_ai_stream,
            cancel_ai_generation,
            test_ai_connection,
            get_ai_usage,
            show_main_window,
            open_quick_capture_window,
            open_external_url,
            open_mini_note_window,
            open_mini_note_pair,
            set_main_split_open,
            set_main_settings_open,
            get_mini_note_click_through_state,
            set_mini_note_click_through,
            open_file_in_main,
            toggle_app_windows
        ])
        .run(tauri::generate_context!())
        .expect("error while running TopPlan");
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::{click_through_style, drain_ai_sse_events, expanded_split_geometry, mini_control_geometry};
    use tauri::{PhysicalPosition, PhysicalSize};
    use windows::Win32::UI::WindowsAndMessaging::{WS_EX_LAYERED, WS_EX_TRANSPARENT};

    #[test]
    fn click_through_style_adds_required_flags_without_dropping_existing_ones() {
        let original = 0x0000_0008isize;
        let enabled = click_through_style(original);
        assert_ne!(enabled & WS_EX_TRANSPARENT.0 as isize, 0);
        assert_eq!(enabled & WS_EX_LAYERED.0 as isize, original & WS_EX_LAYERED.0 as isize);
        assert_ne!(enabled & original, 0);
    }

    #[test]
    fn split_window_adds_one_original_content_width_to_the_right() {
        let (x, width) = expanded_split_geometry(24, 420, 420, 0, 1920);
        assert_eq!(x, 24);
        assert_eq!(width, 840);
    }

    #[test]
    fn split_window_shifts_left_only_when_the_right_edge_would_overflow() {
        let (x, width) = expanded_split_geometry(700, 420, 420, 0, 1200);
        assert_eq!(x, 360);
        assert_eq!(width, 840);
    }

    #[test]
    fn settings_window_keeps_a_320_css_pixel_extension_at_150_percent_dpi() {
        let (x, width) = super::expanded_window_geometry(24, 630, 645, 480, 0, 2560);
        assert_eq!(x, 24);
        assert_eq!(width, 1110);
    }

    #[test]
    fn mini_control_uses_exact_scaled_square_without_windows_minimum_track_size() {
        let geometry = mini_control_geometry(
            PhysicalPosition::new(100, 50),
            PhysicalSize::new(260, 320),
            1.25,
        );
        assert_eq!(geometry, (321, 59, 28));
    }

    #[test]
    fn sse_parser_flushes_a_final_event_without_a_trailing_blank_line() {
        let mut buffer = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"标题\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"尾部正文\"}}]}"
        )
        .to_string();

        let complete_events = drain_ai_sse_events(&mut buffer, false);
        assert_eq!(complete_events.len(), 1);
        assert_eq!(complete_events[0]["choices"][0]["delta"]["content"], "标题");

        let final_events = drain_ai_sse_events(&mut buffer, true);
        assert_eq!(final_events.len(), 1);
        assert_eq!(final_events[0]["choices"][0]["delta"]["content"], "尾部正文");
        assert!(buffer.is_empty());
    }

    #[test]
    fn sse_parser_accepts_crlf_event_delimiters() {
        let mut buffer = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"第一段\"}}]}\r\n\r\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"第二段\"}}]}\r\n\r\n"
        )
        .to_string();

        let events = drain_ai_sse_events(&mut buffer, false);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["choices"][0]["delta"]["content"], "第一段");
        assert_eq!(events[1]["choices"][0]["delta"]["content"], "第二段");
        assert!(buffer.is_empty());
    }

}
