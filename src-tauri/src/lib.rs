// RmdZip backend — 7-Zip engine wrapper + password vault.
// The engine is a bundled official 7-Zip binary (7zz / 7z.exe), invoked per command.
// Passwords live in the OS credential store (keyring); an index file lists the
// user-given record names only — the index never contains a password.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const KEYRING_SERVICE: &str = "RmdZip";
const INDEX_FILE: &str = "rmdzip-passwords.json";
const PROBE_ACCOUNT: &str = "__rmdzip_vault_probe__";

/// A running task handle (extract/create/list), cancellable.
/// Only the pid is kept here, so `kill` can terminate the engine process
/// by pid; the main thread still owns the `Child` handle and waits on it.
#[derive(Clone)]
pub struct Task(Arc<Mutex<Option<u32>>>);
impl Task {
    fn new() -> Self {
        Task(Arc::new(Mutex::new(None)))
    }
    fn set(&self, pid: Option<u32>) {
        if let Ok(mut guard) = self.0.lock() {
            *guard = pid;
        }
    }
    fn kill(&self) -> bool {
        let guard = match self.0.lock() {
            Ok(g) => g,
            Err(_) => return false,
        };
        if let Some(pid) = *guard {
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                let _ = Command::new("taskkill")
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn();
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = Command::new("kill").arg("-TERM").arg(pid.to_string()).spawn();
            }
            return true;
        }
        false
    }
}

#[allow(dead_code)]
#[derive(Serialize, Clone)]
struct ProgressEvent {
    /// One extracted/archived entry path per line, or a status line.
    line: String,
    done: bool,
    ok: bool,
    error: String,
}

#[derive(Serialize, Clone)]
struct ArchiveEntry {
    path: String,
    size: u64,
    is_dir: bool,
    encrypted: bool,
    modified: String,
}

#[derive(Serialize, Clone)]
struct ArchiveInfo {
    path: String,
    archive_type: String,
    physical_size: u64,
    headers_size: u64,
    method: String,
    solid: bool,
    encrypted: bool,
    entries: Vec<ArchiveEntry>,
    /// true when the archive itself needs a password to even list.
    needs_password: bool,
    exit_code: i32,
    /// Engine-level error message, empty on success.
    error: String,
}

/// Structured failure for engine operations that the UI reacts to
/// (wrong password → keep destination and offer retry).
#[derive(Serialize, Clone, Debug)]
struct EngineError {
    code: String,
    message: String,
}

impl EngineError {
    fn new(code: &str, message: impl Into<String>) -> Self {
        EngineError {
            code: code.to_string(),
            message: message.into(),
        }
    }
}

/// A saved password record. Only the user-given name, optional hint (a
/// plaintext reminder shown in the password manager) and an opaque id leave
/// the backend; the secret itself stays in the OS credential store.
#[derive(Serialize, Deserialize, Clone)]
struct SavedRecord {
    id: String,
    name: String,
    /// Optional user-supplied reminder. Kept in the index on purpose so it can
    /// be shown in the password manager; it must never contain the password.
    #[serde(default)]
    hint: String,
}

const HINT_MAX_CHARS: usize = 80;

/// Validate and normalise the user-supplied parts of a new password record.
/// Returns `(trimmed_name, trimmed_hint)`.
fn validate_new_record(name: &str, password: &str, hint: &str) -> Result<(String, String), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("请填写密码名称".to_string());
    }
    if name.chars().count() > 40 {
        return Err("密码名称过长（最多 40 个字符）".to_string());
    }
    if password.is_empty() {
        return Err("密码为空，未保存".to_string());
    }
    let hint = hint.trim().to_string();
    if hint.chars().count() > HINT_MAX_CHARS {
        return Err(format!("提示过长（最多 {HINT_MAX_CHARS} 个字符）"));
    }
    if !hint.is_empty() && hint.to_lowercase().contains(&password.to_lowercase()) {
        return Err("提示不能包含密码本身，请换一个提示".to_string());
    }
    Ok((name, hint))
}

#[derive(Serialize, Clone)]
struct VaultStatus {
    available: bool,
    /// Human name of the OS store, e.g. "macOS 钥匙串".
    store: String,
    message: String,
}

fn store_label() -> &'static str {
    if cfg!(target_os = "windows") {
        "Windows 凭据管理器"
    } else if cfg!(target_os = "macos") {
        "macOS 钥匙串"
    } else {
        "系统凭据库"
    }
}

fn vault_message(err: &keyring::Error) -> String {
    match err {
        keyring::Error::NoDefaultStore => "系统凭据库不可用".to_string(),
        other => format!("系统凭据库不可用: {other}"),
    }
}

// ---------------------------------------------------------------- engine

fn engine_path(app: &tauri::AppHandle) -> PathBuf {
    let name = if cfg!(windows) { "engine.exe" } else { "engine" };
    // Bundled mode: tauri keeps the `resources/` folder prefix, so on macOS the
    // binary sits at Contents/Resources/resources/engine; also accept a flat layout.
    if let Ok(dir) = app.path().resource_dir() {
        for candidate in [dir.join("resources").join(name), dir.join(name)] {
            if candidate.exists() {
                return candidate;
            }
        }
    }
    // Dev mode (`cargo tauri dev`): fall back to the staged copy inside src-tauri/resources.
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join(name);
    if dev.exists() {
        return dev;
    }
    // Last resort: whatever resource_dir() says, even if missing (error surfaces later).
    app.path()
        .resource_dir()
        .expect("resource dir")
        .join("resources")
        .join(name)
}

/// Base command for an engine invocation with a timeout guard.
fn engine_cmd(engine: &Path) -> Command {
    let mut cmd = Command::new(engine);
    cmd.arg("-y"); // never prompt interactively
    // On Windows the 7-Zip engine is a console program; run it without a
    // console window so GUI actions never flash a black terminal.
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn push_password(cmd: &mut Command, password: Option<&str>) {
    if let Some(pw) = password {
        if !pw.is_empty() {
            cmd.arg(format!("-p{pw}"));
        }
    }
}

/// Run an engine command, keep its output, and register its pid with the task
/// handle so the Cancel button can stop it.
fn run_capture(task: &Task, cmd: &mut Command) -> std::io::Result<Output> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let child = cmd.spawn()?;
    task.set(Some(child.id()));
    let out = child.wait_with_output();
    task.set(None);
    out
}

fn output_text(out: &Output) -> String {
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    text.push('\n');
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    text
}

fn classify_failure(text: &str, code: i32, had_password: bool, verb: &str) -> EngineError {
    let lower = text.to_lowercase();
    if lower.contains("wrong password") {
        return EngineError::new("wrong_password", "密码错误");
    }
    if code == 255 || lower.contains("enter password") {
        return EngineError::new("needs_password", "需要密码或操作被取消");
    }
    if code == 143 || code == 137 {
        return EngineError::new("cancelled", "操作已取消");
    }
    if lower.contains("data error") || lower.contains("crc failed") || lower.contains("headers error") {
        return EngineError::new("uncertain", "无法解压：请检查密码或归档是否损坏");
    }
    if code == 1 {
        return EngineError::new(
            "partial",
            format!("{verb}完成，但有部分项目未能处理（可能被占用或权限不足）"),
        );
    }
    if code == 2 && had_password {
        return EngineError::new("uncertain", "无法解压：请检查密码或归档是否损坏");
    }
    EngineError::new("failed", format!("{verb}失败 (退出码 {code})"))
}

#[allow(dead_code)]
fn human_message(err: &EngineError) -> String {
    match err.code.as_str() {
        "wrong_password" => "密码错误".to_string(),
        _ => err.message.clone(),
    }
}

fn run_list(engine: &Path, archive: &Path, password: Option<&str>) -> ArchiveInfo {
    let mut cmd = engine_cmd(engine);
    cmd.arg("l").arg("-slt").arg(archive);
    push_password(&mut cmd, password);
    match cmd.output() {
        Ok(o) => {
            let text = String::from_utf8_lossy(&o.stdout).to_string();
            let stderr = String::from_utf8_lossy(&o.stderr).to_string();
            let code = o.status.code().unwrap_or(-1);
            let mut info = parse_list(&text, code);
            if !info.path.is_empty() && info.path != archive.display().to_string() {
                // 7-Zip reports the path as given; keep it stable for the UI.
            }
            if code != 0 {
                info.exit_code = code;
                let combined = format!("{text}\n{stderr}");
                let lower = combined.to_lowercase();
                info.needs_password = lower.contains("enter password") || code == 255;
                if !info.needs_password && info.error.is_empty() {
                    info.error = classify_failure(&combined, code, password.is_some(), "读取").message;
                }
            }
            info
        }
        Err(e) => ArchiveInfo {
            path: archive.display().to_string(),
            archive_type: String::new(),
            physical_size: 0,
            headers_size: 0,
            method: String::new(),
            solid: false,
            encrypted: false,
            entries: vec![],
            needs_password: false,
            exit_code: -1,
            error: format!("{e}"),
        },
    }
}

/// Parse `7zz l -slt` output. Format:
///   `--` line, then the archive info block (`Key = Value` lines),
///   then a `----------` separator, then entry blocks separated by blank lines.
fn parse_list(text: &str, exit_code: i32) -> ArchiveInfo {
    let mut info = ArchiveInfo {
        path: String::new(),
        archive_type: String::new(),
        physical_size: 0,
        headers_size: 0,
        method: String::new(),
        solid: false,
        encrypted: false,
        entries: vec![],
        needs_password: false,
        exit_code,
        error: String::new(),
    };

    let mut lines = text.lines().map(|l| l.trim_end_matches('\r'));

    // Advance to the archive info header, introduced by a lone `--`.
    if !lines.any(|l| l.trim() == "--") {
        return info;
    }

    // Archive-level fields, up to the `----------` separator.
    let mut fields: HashMap<String, String> = HashMap::new();
    let mut has_separator = false;
    for l in &mut lines {
        let l = l.trim_end();
        if l == "----------" {
            has_separator = true;
            break;
        }
        if let Some((k, v)) = l.split_once(" = ") {
            fields.insert(k.to_string(), v.to_string());
        }
    }

    info.path = fields.get("Path").cloned().unwrap_or_default();
    info.archive_type = fields.get("Type").cloned().unwrap_or_default();
    info.physical_size = fields
        .get("Physical Size")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    info.headers_size = fields
        .get("Headers Size")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    info.method = fields.get("Method").cloned().unwrap_or_default();
    info.solid = fields.get("Solid").map(|s| s == "+").unwrap_or(false);
    info.encrypted = fields.get("Encrypted").map(|s| s == "+").unwrap_or(false);

    if !has_separator {
        return info;
    }

    // Entry blocks, separated by blank lines.
    let mut current: HashMap<String, String> = HashMap::new();
    let flush = |fields: &mut HashMap<String, String>, info: &mut ArchiveInfo| {
        let path = fields.get("Path").cloned().unwrap_or_default();
        if !path.is_empty() {
            let is_dir = fields.get("Folder").map(|v| v == "+").unwrap_or(false)
                || fields
                    .get("Attributes")
                    .map(|a| a.contains('D'))
                    .unwrap_or(false);
            let size = fields
                .get("Size")
                .and_then(|s| s.parse().ok())
                .unwrap_or(0);
            let encrypted = fields.get("Encrypted").map(|v| v == "+").unwrap_or(false);
            let modified = fields.get("Modified").cloned().unwrap_or_default();
            info.entries.push(ArchiveEntry {
                path,
                size,
                is_dir,
                encrypted,
                modified,
            });
            if encrypted {
                info.encrypted = true;
            }
        }
        fields.clear();
    };

    for l in lines {
        let l = l.trim_end();
        if l.is_empty() {
            flush(&mut current, &mut info);
        } else if let Some((k, v)) = l.split_once(" = ") {
            current.insert(k.to_string(), v.to_string());
        }
    }
    flush(&mut current, &mut info);

    info
}

// ---------------------------------------------------------------- commands: archive

#[tauri::command]
async fn list_archive(
    app: tauri::AppHandle,
    archive: String,
    password: Option<String>,
) -> ArchiveInfo {
    let display = archive.clone();
    let path = PathBuf::from(archive);
    let engine = engine_path(&app);
    match tauri::async_runtime::spawn_blocking(move || run_list(&engine, &path, password.as_deref()))
        .await
    {
        Ok(info) => info,
        Err(err) => ArchiveInfo {
            path: display,
            archive_type: String::new(),
            physical_size: 0,
            headers_size: 0,
            method: String::new(),
            solid: false,
            encrypted: false,
            entries: vec![],
            needs_password: false,
            exit_code: -1,
            error: format!("读取失败: {err}"),
        },
    }
}

fn normalize_rel(p: &str) -> String {
    p.replace('\\', "/").trim_start_matches("./").to_string()
}

#[tauri::command]
async fn extract_archive(
    app: tauri::AppHandle,
    task: tauri::State<'_, Task>,
    archive: String,
    dest: String,
    password: Option<String>,
    entries: Option<Vec<String>>,
    overwrite: Option<String>,
) -> Result<(), EngineError> {
    let task = task.inner().clone();
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || {
        extract_impl(&engine, task, archive, dest, password, entries, overwrite)
    })
    .await
    .map_err(|e| EngineError::new("failed", format!("解压任务失败: {e}")))?
}

fn overwrite_args(overwrite: Option<&str>) -> Vec<&'static str> {
    match overwrite {
        Some("overwrite") => vec!["-aoa"],
        Some("skip") => vec!["-aos"],
        _ => vec![],
    }
}

fn extract_impl(
    engine: &Path,
    task: Task,
    archive: String,
    dest: String,
    password: Option<String>,
    entries: Option<Vec<String>>,
    overwrite: Option<String>,
) -> Result<(), EngineError> {
    let archive_path = PathBuf::from(&archive);
    let dest_path = PathBuf::from(&dest);
    if !archive_path.exists() {
        return Err(EngineError::new("not_found", format!("找不到压缩文件: {archive}")));
    }
    if let Err(e) = std::fs::create_dir_all(&dest_path) {
        return Err(EngineError::new("failed", format!("无法创建目标目录: {e}")));
    }
    let pw = password.as_deref().filter(|p| !p.is_empty());
    let had_password = pw.is_some();
    let ao = overwrite_args(overwrite.as_deref());

    let ext = archive_path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    // tar.gz / tgz: 7zz does not recurse into tar; gunzip then untar in two steps.
    if ext == "gz" {
        let stem = archive_path
            .file_stem()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if stem.ends_with(".tar") {
            let work = std::env::temp_dir().join(format!(
                "rmdzip-tar-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0)
            ));
            let _ = std::fs::remove_dir_all(&work);
            std::fs::create_dir_all(&work)
                .map_err(|e| EngineError::new("failed", format!("无法创建临时目录: {e}")))?;

            // Step 1: gunzip. 7zz writes the inner tar file into `work`.
            let mut cmd = engine_cmd(engine);
            cmd.arg("e").arg(&archive_path).arg(format!("-o{}", work.display()));
            let out = run_capture(&task, &mut cmd)
                .map_err(|e| EngineError::new("failed", e.to_string()))?;
            if !out.status.success() {
                let _ = std::fs::remove_dir_all(&work);
                let text = output_text(&out);
                return Err(classify_failure(&text, out.status.code().unwrap_or(-1), false, "解压"));
            }

            // Find the .tar file that was produced.
            let inner_tar = std::fs::read_dir(&work).ok().and_then(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.path())
                    .find(|p| {
                        p.extension()
                            .map(|x| x.eq_ignore_ascii_case("tar"))
                            .unwrap_or(false)
                    })
            });
            let Some(inner_tar) = inner_tar else {
                let _ = std::fs::remove_dir_all(&work);
                return Err(EngineError::new("failed", "gzip 文件中没有找到 tar 数据"));
            };

            // Step 2: extract the inner tar into the chosen destination.
            let mut cmd2 = engine_cmd(engine);
            cmd2.arg("x").arg(&inner_tar).arg(format!("-o{}", dest_path.display()));
            for flag in &ao {
                cmd2.arg(flag);
            }
            if let Some(list) = &entries {
                for e in list {
                    cmd2.arg(e);
                }
            }
            let out2 = run_capture(&task, &mut cmd2)
                .map_err(|e| EngineError::new("failed", e.to_string()))?;
            let _ = std::fs::remove_dir_all(&work);
            if out2.status.success() {
                return Ok(());
            }
            let text = output_text(&out2);
            return Err(classify_failure(&text, out2.status.code().unwrap_or(-1), had_password, "解压"));
        }
    }

    // Normal path: single extract command.
    let mut cmd = engine_cmd(engine);
    cmd.arg("x").arg(&archive_path).arg(format!("-o{}", dest_path.display()));
    for flag in &ao {
        cmd.arg(flag);
    }
    push_password(&mut cmd, pw);
    if let Some(list) = &entries {
        for e in list {
            cmd.arg(e);
        }
    }
    let out = run_capture(&task, &mut cmd)
        .map_err(|e| EngineError::new("failed", e.to_string()))?;
    if out.status.success() {
        Ok(())
    } else {
        let text = output_text(&out);
        Err(classify_failure(&text, out.status.code().unwrap_or(-1), had_password, "解压"))
    }
}

#[tauri::command]
async fn test_archive(
    app: tauri::AppHandle,
    task: tauri::State<'_, Task>,
    archive: String,
    password: Option<String>,
) -> Result<(), EngineError> {
    let task = task.inner().clone();
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || test_impl(&engine, task, archive, password))
        .await
        .map_err(|e| EngineError::new("failed", format!("测试任务失败: {e}")))?
}

fn test_impl(
    engine: &Path,
    task: Task,
    archive: String,
    password: Option<String>,
) -> Result<(), EngineError> {
    let archive_path = PathBuf::from(&archive);
    if !archive_path.exists() {
        return Err(EngineError::new("not_found", format!("找不到压缩文件: {archive}")));
    }
    let pw = password.as_deref().filter(|p| !p.is_empty());
    let mut cmd = engine_cmd(engine);
    cmd.arg("t").arg(&archive_path);
    push_password(&mut cmd, pw);
    let out = run_capture(&task, &mut cmd)
        .map_err(|e| EngineError::new("failed", e.to_string()))?;
    if out.status.success() {
        Ok(())
    } else {
        let text = output_text(&out);
        let mut err = classify_failure(&text, out.status.code().unwrap_or(-1), pw.is_some(), "测试");
        if err.code == "uncertain" {
            err.message = "无法测试：请检查密码或归档是否损坏".to_string();
        }
        Err(err)
    }
}

#[tauri::command]
async fn create_archive(
    app: tauri::AppHandle,
    task: tauri::State<'_, Task>,
    files: Vec<String>,
    dest: String,
    format: String,
    password: Option<String>,
    level: Option<String>,
    dict: Option<String>,
    threads: Option<String>,
    solid: Option<bool>,
    volume: Option<String>,
) -> Result<(), String> {
    let task = task.inner().clone();
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || {
        create_impl(&engine, task, files, dest, format, password, level, dict, threads, solid, volume)
    })
    .await
    .map_err(|e| format!("压缩任务失败: {e}"))?
}

#[allow(clippy::too_many_arguments)]
fn create_impl(
    engine: &Path,
    task: Task,
    files: Vec<String>,
    dest: String,
    format: String,
    password: Option<String>,
    level: Option<String>,
    dict: Option<String>,
    threads: Option<String>,
    solid: Option<bool>,
    volume: Option<String>,
) -> Result<(), String> {
    if files.is_empty() {
        return Err("没有要压缩的文件".to_string());
    }
    let pw = password.as_deref().filter(|p| !p.is_empty());
    let dest_path = PathBuf::from(&dest);
    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    let ext = dest_path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    // tar.gz needs two steps: tar first, then gzip.
    if ext == "gz" {
        let stem = dest_path
            .file_stem()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if stem.ends_with(".tar") {
            let work = std::env::temp_dir().join(format!(
                "rmdzip-tar-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0)
            ));
            let _ = std::fs::remove_dir_all(&work);
            std::fs::create_dir_all(&work).map_err(|e| format!("无法创建临时目录: {e}"))?;

            // Name the inner tar after the destination (bundle.tar.gz -> bundle.tar).
            let raw = dest_path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();
            let name = raw.trim_end_matches(".tar");
            let name = if name.is_empty() { "archive" } else { name };
            let inner = work.join(format!("{name}.tar"));

            // Step 1: build the tar archive.
            let mut cmd = engine_cmd(engine);
            cmd.arg("a").arg("-ttar").arg(&inner);
            for f in &files {
                cmd.arg(f);
            }
            let out = run_capture(&task, &mut cmd).map_err(|e| e.to_string())?;
            if !out.status.success() {
                let _ = std::fs::remove_dir_all(&work);
                return Err(classify_failure(&output_text(&out), out.status.code().unwrap_or(-1), false, "压缩").message);
            }

            // Step 2: gzip the tar file into the destination.
            let mut cmd2 = engine_cmd(engine);
            cmd2.arg("a").arg("-tgzip").arg(&dest_path).arg(&inner);
            if let Some(lv) = &level {
                cmd2.arg(format!("-mx={lv}"));
            }
            let out2 = run_capture(&task, &mut cmd2).map_err(|e| e.to_string())?;
            let _ = std::fs::remove_dir_all(&work);
            if !out2.status.success() {
                return Err(classify_failure(&output_text(&out2), out2.status.code().unwrap_or(-1), false, "压缩").message);
            }
            return Ok(());
        }
    }

    let type_switch = match format.as_str() {
        "zip" => "-tzip",
        "tar" => "-ttar",
        "gzip" => "-tgzip",
        "bz2" => "-tbzip2",
        "xz" => "-txz",
        _ => "", // .7z: default
    };

    let mut cmd = engine_cmd(engine);
    cmd.arg("a");
    if !type_switch.is_empty() {
        cmd.arg(type_switch);
    }
    // Passwords only make sense for 7z (AES-256) and zip (ZipCrypto).
    if let Some(pw) = pw {
        if format == "7z" || format == "zip" {
            cmd.arg(format!("-p{pw}"));
            if format == "7z" {
                cmd.arg("-mhe=on"); // encrypt headers
            }
        }
    }
    if let Some(lv) = &level {
        if !lv.is_empty() && lv != "default" {
            cmd.arg(format!("-mx={lv}"));
        }
    }
    if format == "7z" {
        if let Some(d) = &dict {
            if !d.is_empty() && d != "auto" {
                cmd.arg(format!("-md={d}"));
            }
        }
        if let Some(s) = solid {
            cmd.arg(if s { "-ms=on" } else { "-ms=off" });
        }
    }
    if let Some(t) = &threads {
        if !t.is_empty() && t != "auto" {
            cmd.arg(format!("-mmt={t}"));
        }
    }
    if format == "7z" || format == "zip" {
        if let Some(v) = &volume {
            if !v.is_empty() && v != "off" {
                cmd.arg(format!("-v{v}"));
            }
        }
    }
    cmd.arg(&dest_path);
    for f in &files {
        cmd.arg(f);
    }

    let out = run_capture(&task, &mut cmd).map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(classify_failure(&output_text(&out), out.status.code().unwrap_or(-1), pw.is_some(), "压缩").message)
    }
}

/// Add files/folders to an existing archive. Each path is added from its own
/// parent directory so the stored entry keeps the clean relative name.
#[tauri::command]
async fn add_to_archive(
    app: tauri::AppHandle,
    task: tauri::State<'_, Task>,
    archive: String,
    files: Vec<String>,
    password: Option<String>,
) -> Result<(), String> {
    let task = task.inner().clone();
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || add_impl(&engine, task, archive, files, password))
        .await
        .map_err(|e| format!("添加任务失败: {e}"))?
}

fn add_impl(
    engine: &Path,
    task: Task,
    archive: String,
    files: Vec<String>,
    password: Option<String>,
) -> Result<(), String> {
    if files.is_empty() {
        return Err("没有要添加的项目".to_string());
    }
    let archive_abs = std::fs::canonicalize(&archive).unwrap_or_else(|_| PathBuf::from(&archive));
    let pw = password.as_deref().filter(|p| !p.is_empty());
    for f in &files {
        let path = PathBuf::from(f);
        let Some(name) = path.file_name().map(|s| s.to_string_lossy().to_string()) else {
            return Err(format!("无法识别的路径: {f}"));
        };
        let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).map(|p| p.to_path_buf());
        let mut cmd = engine_cmd(engine);
        cmd.arg("a").arg(&archive_abs).arg(&name);
        push_password(&mut cmd, pw);
        if let Some(dir) = parent {
            cmd.current_dir(dir);
        }
        let out = run_capture(&task, &mut cmd).map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(classify_failure(&output_text(&out), out.status.code().unwrap_or(-1), pw.is_some(), "添加").message);
        }
    }
    Ok(())
}

fn rename_impl(
    engine: &Path,
    archive: &str,
    from: &str,
    to: &str,
    password: Option<&str>,
) -> Result<(), String> {
    let mut cmd = engine_cmd(engine);
    cmd.arg("rn").arg(archive).arg(from).arg(to);
    push_password(&mut cmd, password);
    let out = cmd.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        let mut err = classify_failure(&output_text(&out), out.status.code().unwrap_or(-1), password.is_some(), "重命名");
        if err.code == "uncertain" {
            err.message = "无法重命名：请检查密码或归档是否损坏".to_string();
        }
        Err(err.message)
    }
}

#[tauri::command]
async fn rename_entry(
    app: tauri::AppHandle,
    archive: String,
    from: String,
    to: String,
    password: Option<String>,
) -> Result<(), String> {
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || {
        rename_impl(&engine, &archive, &from, &to, password.as_deref())
    })
    .await
    .map_err(|e| format!("重命名任务失败: {e}"))?
}

fn delete_impl(
    engine: &Path,
    archive: &str,
    entries: &[String],
    password: Option<&str>,
) -> Result<(), String> {
    if entries.is_empty() {
        return Err("没有要删除的项目".to_string());
    }
    let mut cmd = engine_cmd(engine);
    cmd.arg("d").arg(archive);
    for e in entries {
        cmd.arg(e);
    }
    push_password(&mut cmd, password);
    let out = cmd.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        let mut err = classify_failure(&output_text(&out), out.status.code().unwrap_or(-1), password.is_some(), "删除");
        if err.code == "uncertain" {
            err.message = "无法删除：请检查密码或归档是否损坏".to_string();
        }
        Err(err.message)
    }
}

#[tauri::command]
async fn delete_entry(
    app: tauri::AppHandle,
    archive: String,
    entries: Vec<String>,
    password: Option<String>,
) -> Result<(), String> {
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || {
        delete_impl(&engine, &archive, &entries, password.as_deref())
    })
    .await
    .map_err(|e| format!("删除任务失败: {e}"))?
}

/// List archive entries whose target path already exists under `dest`.
fn find_conflicts_impl(
    engine: &Path,
    archive: &str,
    dest: &str,
    password: Option<&str>,
    entries: Option<&[String]>,
) -> Vec<String> {
    let info = run_list(engine, Path::new(archive), password);
    if info.needs_password {
        return vec![];
    }
    let dest_path = PathBuf::from(dest);
    if !dest_path.exists() {
        return vec![];
    }
    let wanted: Option<Vec<String>> = entries
        .map(|list| list.iter().map(|s| normalize_rel(s).trim_end_matches('/').to_string()).collect());
    let mut out = vec![];
    for entry in &info.entries {
        let rel = normalize_rel(&entry.path);
        let trimmed = rel.trim_end_matches('/');
        if trimmed.is_empty() || rel.contains("..") {
            continue;
        }
        if let Some(want) = &wanted {
            let hit = want.iter().any(|w| {
                trimmed == w || trimmed.starts_with(&format!("{w}/"))
            });
            if !hit {
                continue;
            }
        }
        if dest_path.join(trimmed).exists() {
            out.push(trimmed.to_string());
            if out.len() >= 60 {
                break;
            }
        }
    }
    out
}

#[tauri::command]
async fn find_conflicts(
    app: tauri::AppHandle,
    archive: String,
    dest: String,
    password: Option<String>,
    entries: Option<Vec<String>>,
) -> Vec<String> {
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || {
        find_conflicts_impl(&engine, &archive, &dest, password.as_deref(), entries.as_deref())
    })
    .await
    .unwrap_or_default()
}

// ---------------------------------------------------------------- entry preview (open in default app)

fn safe_entry_rel(entry: &str) -> Option<String> {
    let rel = normalize_rel(entry).trim_end_matches('/').to_string();
    if rel.is_empty() || rel.starts_with('/') {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in rel.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part.contains(':') || part.contains('\\') || part.contains('\0') {
            return None;
        }
        parts.push(part);
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn preview_root() -> PathBuf {
    std::env::temp_dir().join("rmdzip-preview")
}

fn unique_token() -> String {
    format!(
        "{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    )
}

fn find_first_file(dir: &Path) -> Option<PathBuf> {
    let rd = std::fs::read_dir(dir).ok()?;
    let mut dirs = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            dirs.push(p);
        } else if p.is_file() {
            return Some(p);
        }
    }
    for d in dirs {
        if let Some(found) = find_first_file(&d) {
            return Some(found);
        }
    }
    None
}

/// Extract exactly one archive entry into an isolated folder under the OS temp
/// directory so the UI can hand it to the default application. Nothing is
/// written outside that temp folder.
fn extract_entry_preview(
    engine: &Path,
    task: Task,
    archive: &str,
    entry: &str,
    password: Option<String>,
) -> Result<PathBuf, EngineError> {
    let archive_path = PathBuf::from(archive);
    if !archive_path.exists() {
        return Err(EngineError::new("not_found", format!("找不到压缩文件: {archive}")));
    }
    let rel = safe_entry_rel(entry)
        .ok_or_else(|| EngineError::new("failed", "项目名称无效，无法打开"))?;
    let dir = preview_root().join(unique_token());
    std::fs::create_dir_all(&dir)
        .map_err(|e| EngineError::new("failed", format!("无法创建临时预览目录: {e}")))?;
    let filter = if cfg!(windows) { rel.replace('/', "\\") } else { rel.clone() };
    if let Err(err) = extract_impl(
        engine,
        task,
        archive.to_string(),
        dir.to_string_lossy().to_string(),
        password,
        Some(vec![filter]),
        Some("overwrite".to_string()),
    ) {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(err);
    }
    let direct = dir.join(&rel);
    if direct.is_file() {
        return Ok(direct);
    }
    match find_first_file(&dir) {
        Some(found) => Ok(found),
        None => {
            let _ = std::fs::remove_dir_all(&dir);
            Err(EngineError::new("failed", "无法定位已解压的文件"))
        }
    }
}

#[cfg(target_os = "macos")]
fn open_path_with_default(path: &Path) -> std::io::Result<()> {
    Command::new("open").arg(path).spawn().map(|_| ())
}

#[cfg(target_os = "windows")]
fn open_path_with_default(path: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut core::ffi::c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> *mut core::ffi::c_void;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let op: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    // ShellExecuteW returns a value > 32 on success. No console window is created.
    let res = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if (res as isize) > 32 {
        Ok(())
    } else {
        Err(std::io::Error::new(std::io::ErrorKind::Other, "无法启动默认应用"))
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn open_path_with_default(path: &Path) -> std::io::Result<()> {
    let _ = path;
    Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "当前平台暂不支持打开文件"))
}

/// Extract a single entry to a temp folder and open it with the OS default app.
#[tauri::command]
async fn open_archive_entry(
    app: tauri::AppHandle,
    task: tauri::State<'_, Task>,
    archive: String,
    entry: String,
    password: Option<String>,
) -> Result<String, EngineError> {
    let task = task.inner().clone();
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let path = extract_entry_preview(&engine, task, &archive, &entry, password)?;
        open_path_with_default(&path).map_err(|e| {
            EngineError::new("failed", format!("无法用默认应用打开文件: {e}"))
        })?;
        Ok(path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| EngineError::new("failed", format!("打开文件任务失败: {e}")))?
}

// ---------------------------------------------------------------- quick compress (Explorer menu)

fn unique_archive_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut candidate = dir.join(format!("{stem}{ext}"));
    let mut n = 2u32;
    while candidate.exists() && n < 10_000 {
        candidate = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    candidate
}

/// One-click archive creation for the Explorer context menu: writes
/// `<name>.zip` / `<name>.7z` next to the first selected item and never
/// overwrites an existing file.
fn quick_compress_impl(
    engine: &Path,
    task: Task,
    files: Vec<String>,
    format: String,
) -> Result<String, String> {
    if files.is_empty() {
        return Err("没有要压缩的文件".to_string());
    }
    let fmt = if format == "7z" { "7z" } else { "zip" };
    let first = PathBuf::from(&files[0]);
    let parent = first
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let raw = first
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "archive".to_string());
    let stem = if first.is_dir() {
        raw.clone()
    } else {
        Path::new(&raw)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(raw)
    };
    let ext = if fmt == "7z" { ".7z" } else { ".zip" };
    let dest = unique_archive_path(&parent, &stem, ext);
    create_impl(
        engine,
        task,
        files,
        dest.to_string_lossy().to_string(),
        fmt.to_string(),
        None,
        Some("5".to_string()),
        None,
        None,
        Some(fmt == "7z"),
        None,
    )?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
async fn quick_compress(
    app: tauri::AppHandle,
    task: tauri::State<'_, Task>,
    files: Vec<String>,
    format: String,
) -> Result<String, String> {
    let task = task.inner().clone();
    let engine = engine_path(&app);
    tauri::async_runtime::spawn_blocking(move || quick_compress_impl(&engine, task, files, format))
        .await
        .map_err(|e| format!("压缩任务失败: {e}"))?
}

// ---------------------------------------------------------------- Explorer context-menu CLI

/// Action requested on the command line (Windows Explorer verbs, or an archive
/// passed to the executable). Consumed once by the frontend after it loads.
#[derive(Serialize, Clone, Debug)]
struct CliAction {
    action: String,
    paths: Vec<String>,
    format: String,
}

struct CliState(Mutex<Option<CliAction>>);

fn resolve_cli_path(raw: &str) -> String {
    let p = PathBuf::from(raw);
    let abs = if p.is_absolute() {
        p
    } else {
        std::env::current_dir().map(|d| d.join(&p)).unwrap_or(p)
    };
    abs.to_string_lossy().to_string()
}

fn parse_cli_args(args: &[String]) -> Option<CliAction> {
    let mut action = String::new();
    let mut format = String::new();
    let mut paths: Vec<String> = Vec::new();
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        match arg.as_str() {
            "--open" | "--extract-here" | "--extract-to" | "--extract-ask" | "--extract-open"
            | "--test" | "--add-to" | "--new-archive" => {
                action = arg.trim_start_matches("--").to_string();
            }
            "--compress" => {
                action = "compress".to_string();
                if i + 1 < args.len() && !args[i + 1].starts_with("--") {
                    format = args[i + 1].to_lowercase();
                    i += 1;
                }
            }
            _ if arg.starts_with('-') => {}
            _ => paths.push(arg.clone()),
        }
        i += 1;
    }
    if action.is_empty() {
        if paths.is_empty() {
            return None;
        }
        action = "open".to_string();
    }
    if action == "compress" && format != "7z" && format != "zip" {
        format = "zip".to_string();
    }
    if action != "new-archive" && paths.is_empty() {
        return None;
    }
    let resolved: Vec<String> = paths.iter().map(|p| resolve_cli_path(p)).collect();
    Some(CliAction {
        action,
        paths: resolved,
        format,
    })
}

#[tauri::command]
fn take_cli_action(state: tauri::State<'_, CliState>) -> Option<CliAction> {
    state.0.lock().ok().and_then(|mut guard| guard.take())
}

// ---------------------------------------------------------------- password vault

fn index_path(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .expect("config dir")
        .join(INDEX_FILE)
}

/// The index stores names and ids only. Older builds wrote a plain
/// `{ archive: password }` map; if such a file is found it is discarded.
fn load_index(app: &tauri::AppHandle) -> Vec<SavedRecord> {
    let p = index_path(app);
    let Ok(text) = std::fs::read_to_string(&p) else {
        return Vec::new();
    };
    if let Ok(records) = serde_json::from_str::<Vec<SavedRecord>>(&text) {
        return records;
    }
    // Legacy plaintext index: overwrite it so no secret lingers on disk.
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(&p, "[]");
    Vec::new()
}

fn save_index(app: &tauri::AppHandle, records: &[SavedRecord]) -> Result<(), String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法定位配置目录: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    let text = serde_json::to_string_pretty(records).map_err(|e| e.to_string())?;
    std::fs::write(index_path(app), text).map_err(|e| format!("无法写入索引: {e}"))
}

fn new_record_id(records: &[SavedRecord]) -> String {
    let base = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut n = base;
    loop {
        let id = format!("pw-{n:x}");
        if !records.iter().any(|r| r.id == id) {
            return id;
        }
        n += 1;
    }
}

fn probe_vault() -> VaultStatus {
    let store = store_label().to_string();
    let result = (|| -> Result<(), keyring::Error> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, PROBE_ACCOUNT)?;
        match entry.get_password() {
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e),
        }
    })();
    match result {
        Ok(()) => VaultStatus {
            available: true,
            store,
            message: String::new(),
        },
        Err(e) => VaultStatus {
            available: false,
            store,
            message: vault_message(&e),
        },
    }
}

#[tauri::command]
fn vault_status() -> VaultStatus {
    probe_vault()
}

#[tauri::command]
fn list_saved_passwords(app: tauri::AppHandle) -> Vec<SavedRecord> {
    load_index(&app)
}

/// Save a password under a user-given name. Used both after a manually
/// entered password has been verified by a successful extraction and by the
/// password manager's "add password" dialog. The secret is written straight
/// to the OS credential store; the optional hint is stored in the index.
#[tauri::command]
fn save_password(
    app: tauri::AppHandle,
    name: String,
    password: String,
    hint: Option<String>,
) -> Result<SavedRecord, String> {
    let (name, hint) = validate_new_record(&name, &password, hint.as_deref().unwrap_or(""))?;
    let mut records = load_index(&app);
    if records.iter().any(|r| r.name == name) {
        return Err(format!("已存在名为“{name}”的记录，请换一个名称"));
    }
    let id = new_record_id(&records);
    let entry = keyring::Entry::new(KEYRING_SERVICE, &id).map_err(|e| vault_message(&e))?;
    entry.set_password(&password).map_err(|e| vault_message(&e))?;
    let record = SavedRecord {
        id: id.clone(),
        name: name.clone(),
        hint,
    };
    records.push(record.clone());
    if let Err(e) = save_index(&app, &records) {
        // Roll back the credential so the store never holds an unnamed secret.
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &id) {
            let _ = entry.delete_credential();
        }
        return Err(e);
    }
    Ok(record)
}

/// Fetch the secret for a saved record. Internal use only: the frontend
/// passes it straight to the engine and never renders it.
#[tauri::command]
fn get_password(app: tauri::AppHandle, id: String) -> Result<String, String> {
    let records = load_index(&app);
    if !records.iter().any(|r| r.id == id) {
        return Err("找不到这条密码记录".to_string());
    }
    let entry = keyring::Entry::new(KEYRING_SERVICE, &id).map_err(|e| vault_message(&e))?;
    match entry.get_password() {
        Ok(pw) => Ok(pw),
        Err(keyring::Error::NoEntry) => Err("此密码记录在系统凭据库中不存在".to_string()),
        Err(e) => Err(vault_message(&e)),
    }
}

#[tauri::command]
fn rename_password(app: tauri::AppHandle, id: String, name: String) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("请填写密码名称".to_string());
    }
    if name.chars().count() > 40 {
        return Err("密码名称过长（最多 40 个字符）".to_string());
    }
    let mut records = load_index(&app);
    let Some(idx) = records.iter().position(|r| r.id == id) else {
        return Err("找不到这条密码记录".to_string());
    };
    if records.iter().any(|r| r.id != id && r.name == name) {
        return Err(format!("已存在名为“{name}”的记录"));
    }
    records[idx].name = name;
    save_index(&app, &records)
}

#[tauri::command]
fn delete_password(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let mut records = load_index(&app);
    let before = records.len();
    records.retain(|r| r.id != id);
    if records.len() == before {
        return Err("找不到这条密码记录".to_string());
    }
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &id) {
        let _ = entry.delete_credential();
    }
    save_index(&app, &records)
}

#[tauri::command]
fn cancel_task(task: tauri::State<'_, Task>) -> bool {
    task.kill()
}

// ---------------------------------------------------------------- dialogs

#[tauri::command]
async fn pick_files(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let mut paths: Vec<String> = vec![];
    if let Some(files) = app
        .dialog()
        .file()
        .set_title("选择文件")
        .blocking_pick_files()
    {
        for f in files {
            if let Ok(p) = f.into_path() {
                paths.push(p.to_string_lossy().to_string());
            }
        }
    }
    Ok(paths)
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle, start_dir: Option<String>) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file().set_title("选择文件夹");
    if let Some(dir) = start_dir.filter(|d| !d.is_empty() && Path::new(d).exists()) {
        builder = builder.set_directory(dir);
    }
    match builder.blocking_pick_folder() {
        Some(f) => Ok(Some(
            f.into_path()
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .to_string(),
        )),
        None => Ok(None),
    }
}

#[tauri::command]
async fn pick_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    match app.dialog().file().set_title("选择压缩包").blocking_pick_file() {
        Some(f) => Ok(Some(
            f.into_path()
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .to_string(),
        )),
        None => Ok(None),
    }
}

#[tauri::command]
async fn save_file_dialog(
    app: tauri::AppHandle,
    default_name: String,
    start_dir: Option<String>,
) -> Result<Option<String>, String> {
    let mut builder = app
        .dialog()
        .file()
        .set_title("另存为")
        .set_file_name(&default_name);
    if let Some(dir) = start_dir.filter(|d| !d.is_empty() && Path::new(d).exists()) {
        builder = builder.set_directory(dir);
    }
    match builder.blocking_save_file() {
        Some(f) => Ok(Some(
            f.into_path()
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .to_string(),
        )),
        None => Ok(None),
    }
}

/// Open a folder in the system file manager (used by "extract and open" and
/// the extract dialog's "open destination folder" option).
#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.is_dir() {
        return Err("目标文件夹不存在".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("无法打开文件夹: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("无法打开文件夹: {e}"))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = path;
        Err("当前平台暂不支持打开文件夹".to_string())
    }
}

#[tauri::command]
fn reveal_in_folder(_app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err("目标位置不存在".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg("-R").arg(&path).spawn();
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        if p.is_dir() {
            let _ = Command::new("explorer").arg(&path).spawn();
        } else {
            let _ = Command::new("explorer")
                .arg(format!("/select,\"{}\"", path))
                .spawn();
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = path;
        Ok(())
    }
}

/// Project repository linked from the About dialog; the only URL the frontend
/// is allowed to open in the system browser.
const PROJECT_URL: &str = "https://github.com/Rmd3179/RmdZip";

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let url = url.trim();
    if url != PROJECT_URL {
        return Err("不支持的链接".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("无法打开链接: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn()
            .map_err(|e| format!("无法打开链接: {e}"))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = url;
        Err("当前平台暂不支持打开链接".to_string())
    }
}

/// Smoke helper used by the headless self-test: returns false when no task ran.
#[allow(dead_code)]
fn _unused_read(_r: &mut dyn Read) {}

// ---------------------------------------------------------------- recent files

const RECENT_FILE: &str = "recent-files.json";
const RECENT_LIMIT: usize = 10;

/// One remembered archive path. Only the path and the last-opened time are
/// stored — never a password or anything extracted from the archive.
#[derive(Serialize, Deserialize, Clone)]
struct RecentRecord {
    path: String,
    opened_at: u64,
}

#[derive(Serialize, Clone)]
struct RecentFile {
    path: String,
    name: String,
    opened_at: u64,
    /// false when the file has been moved or deleted since it was opened.
    exists: bool,
}

fn recent_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(RECENT_FILE))
        .map_err(|e| format!("无法定位配置目录: {e}"))
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn trim_recent_path(s: &str) -> &str {
    s.trim_end_matches(|c| c == '/' || c == '\\')
}

fn same_recent_path(a: &str, b: &str) -> bool {
    let (a, b) = (trim_recent_path(a), trim_recent_path(b));
    if cfg!(windows) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

fn load_recent_at(path: &Path) -> Vec<RecentRecord> {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(records) = serde_json::from_str::<Vec<RecentRecord>>(&text) else {
        return Vec::new();
    };
    let mut out: Vec<RecentRecord> = Vec::new();
    for rec in records {
        if rec.path.trim().is_empty() || rec.path.contains('\0') {
            continue;
        }
        if out.iter().any(|r| same_recent_path(&r.path, &rec.path)) {
            continue;
        }
        out.push(rec);
        if out.len() >= RECENT_LIMIT {
            break;
        }
    }
    out
}

fn save_recent_at(path: &Path, records: &[RecentRecord]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    }
    let text = serde_json::to_string_pretty(records).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| format!("无法写入最近记录: {e}"))
}

fn recent_view(records: &[RecentRecord]) -> Vec<RecentFile> {
    records
        .iter()
        .map(|r| {
            let p = Path::new(&r.path);
            let name = p
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| r.path.clone());
            RecentFile {
                path: r.path.clone(),
                name,
                opened_at: r.opened_at,
                exists: p.exists(),
            }
        })
        .collect()
}

/// Record a successfully opened archive as the most recent file. Opening an
/// already listed file moves it to the top instead of duplicating it.
fn record_recent_at(path: &Path, archive: &str) -> Vec<RecentFile> {
    let archive = archive.trim();
    let mut records = load_recent_at(path);
    if archive.is_empty() {
        return recent_view(&records);
    }
    records.retain(|r| !same_recent_path(&r.path, archive));
    records.insert(
        0,
        RecentRecord {
            path: archive.to_string(),
            opened_at: now_secs(),
        },
    );
    records.truncate(RECENT_LIMIT);
    let _ = save_recent_at(path, &records);
    recent_view(&records)
}

fn remove_recent_at(path: &Path, archive: &str) -> Vec<RecentFile> {
    let mut records = load_recent_at(path);
    let before = records.len();
    records.retain(|r| !same_recent_path(&r.path, archive));
    if records.len() != before {
        let _ = save_recent_at(path, &records);
    }
    recent_view(&records)
}

fn clear_recent_at(path: &Path) -> Vec<RecentFile> {
    let _ = save_recent_at(path, &[]);
    Vec::new()
}

#[tauri::command]
fn list_recent_files(app: tauri::AppHandle) -> Vec<RecentFile> {
    match recent_path(&app) {
        Ok(p) => recent_view(&load_recent_at(&p)),
        Err(_) => Vec::new(),
    }
}

#[tauri::command]
fn add_recent_file(app: tauri::AppHandle, path: String) -> Vec<RecentFile> {
    match recent_path(&app) {
        Ok(p) => record_recent_at(&p, &path),
        Err(_) => Vec::new(),
    }
}

#[tauri::command]
fn remove_recent_file(app: tauri::AppHandle, path: String) -> Vec<RecentFile> {
    match recent_path(&app) {
        Ok(p) => remove_recent_at(&p, &path),
        Err(_) => Vec::new(),
    }
}

#[tauri::command]
fn clear_recent_files(app: tauri::AppHandle) -> Vec<RecentFile> {
    match recent_path(&app) {
        Ok(p) => clear_recent_at(&p),
        Err(_) => Vec::new(),
    }
}

// ---------------------------------------------------------------- window

/// Custom window chrome actions (Windows caption buttons, menu shortcuts).
#[tauri::command]
fn window_action(app: tauri::AppHandle, action: String) -> Result<(), String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())?;
    match action.as_str() {
        "minimize" => win.minimize().map_err(|e| e.to_string()),
        "toggle-maximize" => {
            if win.is_maximized().unwrap_or(false) {
                win.unmaximize().map_err(|e| e.to_string())
            } else {
                win.maximize().map_err(|e| e.to_string())
            }
        }
        "close" => win.close().map_err(|e| e.to_string()),
        other => Err(format!("不支持的窗口操作: {other}")),
    }
}

// ---------------------------------------------------------------- entry

/// Round the frameless Windows window to a ~5 logical px corner radius.
/// Uses a Win32 window region (works on every supported Windows version and
/// does not require a transparent/layered window). Maximized windows keep
/// their full rectangular region so the screen edges stay square.
#[cfg(target_os = "windows")]
fn round_window_corners(window: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    #[link(name = "user32")]
    extern "system" {
        fn SetWindowRgn(hwnd: *mut c_void, hrgn: *mut c_void, redraw: i32) -> i32;
    }
    #[link(name = "gdi32")]
    extern "system" {
        fn CreateRoundRectRgn(x1: i32, y1: i32, x2: i32, y2: i32, w: i32, h: i32) -> *mut c_void;
    }

    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let hwnd_ptr = hwnd.0 as *mut c_void;

    let maximized = window.is_maximized().unwrap_or(false);
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    if maximized || fullscreen {
        unsafe {
            SetWindowRgn(hwnd_ptr, std::ptr::null_mut(), 1);
        }
        return;
    }

    let Ok(size) = window.inner_size() else {
        return;
    };
    let w = size.width as i32;
    let h = size.height as i32;
    if w <= 0 || h <= 0 {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let radius = ((5.0 * scale).round() as i32).max(2);
    // CreateRoundRectRgn's right/bottom edges are exclusive.
    let rgn = unsafe { CreateRoundRectRgn(0, 0, w + 1, h + 1, radius * 2, radius * 2) };
    if !rgn.is_null() {
        unsafe {
            SetWindowRgn(hwnd_ptr, rgn, 1);
        }
    }
}

pub fn run() {
    let cli = parse_cli_args(&std::env::args().skip(1).collect::<Vec<_>>());
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(target_os = "windows")]
            {
                if let Some(win) = app.get_webview_window("main") {
                    round_window_corners(&win);
                    let w = win.clone();
                    win.on_window_event(move |event| {
                        if matches!(
                            event,
                            tauri::WindowEvent::Resized(_)
                                | tauri::WindowEvent::ScaleFactorChanged { .. }
                        ) {
                            round_window_corners(&w);
                        }
                    });
                }
            }
            let _ = app;
            Ok(())
        })
        .manage(Task::new())
        .manage(CliState(Mutex::new(cli)))
        .invoke_handler(tauri::generate_handler![
            list_archive,
            extract_archive,
            test_archive,
            create_archive,
            add_to_archive,
            rename_entry,
            delete_entry,
            find_conflicts,
            vault_status,
            save_password,
            get_password,
            rename_password,
            delete_password,
            list_saved_passwords,
            list_recent_files,
            add_recent_file,
            remove_recent_file,
            clear_recent_files,
            cancel_task,
            pick_files,
            pick_folder,
            pick_file,
            save_file_dialog,
            reveal_in_folder,
            open_folder,
            open_external_url,
            open_archive_entry,
            quick_compress,
            take_cli_action,
            window_action
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine() -> PathBuf {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let staged = dir.join(if cfg!(windows) { "engine.exe" } else { "engine" });
        if staged.exists() {
            staged
        } else if cfg!(windows) {
            dir.join("7z.exe")
        } else {
            dir.join("7zz")
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("rmdzip-test-{}-{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    fn write(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, content).unwrap();
    }

    fn s(p: &Path) -> String {
        p.to_string_lossy().to_string()
    }

    #[allow(clippy::too_many_arguments)]
    fn create(
        eng: &Path,
        files: Vec<String>,
        dest: &Path,
        format: &str,
        password: Option<&str>,
        level: Option<&str>,
        solid: Option<bool>,
        volume: Option<&str>,
    ) -> Result<(), String> {
        create_impl(
            eng,
            Task::new(),
            files,
            s(dest),
            format.to_string(),
            password.map(|p| p.to_string()),
            level.map(|v| v.to_string()),
            None,
            None,
            solid,
            volume.map(|v| v.to_string()),
        )
    }

    fn names(info: &ArchiveInfo) -> Vec<String> {
        info.entries.iter().map(|e| e.path.clone()).collect()
    }

    #[test]
    fn password_record_validation_and_hint_storage() {
        // Name / password / hint validation.
        assert_eq!(validate_new_record(" 工作交付 ", "s3cret", " 项目代号 + 年份 ").unwrap(), ("工作交付".to_string(), "项目代号 + 年份".to_string()));
        assert_eq!(validate_new_record("备份", "pw", "   ").unwrap(), ("备份".to_string(), String::new()));
        assert!(validate_new_record("   ", "pw", "").is_err());
        assert!(validate_new_record(&"名".repeat(41), "pw", "").is_err());
        assert!(validate_new_record("备份", "", "").is_err());
        assert!(validate_new_record("备份", "pw", &"示".repeat(81)).is_err());
        assert_eq!(validate_new_record("备份", "pw", &"示".repeat(80)).unwrap().1.chars().count(), 80);
        // The hint must never give the password away (case-insensitive).
        let leaked = validate_new_record("备份", "SecRet", "我的密码是 secret 哦").unwrap_err();
        assert!(leaked.contains("不能包含密码"));
        assert!(validate_new_record("备份", "SecRet", "SECRET").is_err());
        assert!(validate_new_record("备份", "SecRet", "生日 + 年份").is_ok());

        // Records without a hint (older index files) still load; hints round-trip.
        let legacy: Vec<SavedRecord> = serde_json::from_str(r#"[{"id":"pw-1","name":"旧记录"}]"#).unwrap();
        assert_eq!(legacy.len(), 1);
        assert_eq!(legacy[0].name, "旧记录");
        assert!(legacy[0].hint.is_empty());
        let fresh = SavedRecord { id: "pw-2".into(), name: "工作交付".into(), hint: "项目代号 + 年份".into() };
        let text = serde_json::to_string(&vec![fresh.clone()]).unwrap();
        let parsed: Vec<SavedRecord> = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed[0].hint, "项目代号 + 年份");
        assert!(text.contains("项目代号") && !text.contains("s3cret"));
    }

    #[test]
    fn classify_failure_maps_engine_outcomes() {
        let wrong = classify_failure("Wrong password", 2, true, "解压");
        assert_eq!(wrong.code, "wrong_password");
        assert_eq!(wrong.message, "密码错误");

        let needs = classify_failure("Enter password", 255, false, "解压");
        assert_eq!(needs.code, "needs_password");

        let cancelled = classify_failure("", 143, false, "解压");
        assert_eq!(cancelled.code, "cancelled");

        let crc = classify_failure("Data Error in encrypted file", 2, true, "解压");
        assert_eq!(crc.code, "uncertain");
        assert_eq!(crc.message, "无法解压：请检查密码或归档是否损坏");

        let corrupt = classify_failure("unexpected end", 2, true, "解压");
        assert_eq!(corrupt.code, "uncertain");

        let plain_fail = classify_failure("No files to process", 2, false, "解压");
        assert_eq!(plain_fail.code, "failed");

        let partial = classify_failure("some locked file", 1, false, "解压");
        assert_eq!(partial.code, "partial");
        assert!(partial.message.contains("解压完成"));
    }

    #[test]
    fn plain_zip_create_list_test_extract() {
        let eng = engine();
        let root = scratch("plain");
        let src = root.join("src");
        write(&src.join("a.txt"), "hello rmdzip");
        write(&src.join("sub").join("b.txt"), "second file");

        let zip = root.join("bundle.zip");
        create(
            &eng,
            vec![s(&src.join("a.txt")), s(&src.join("sub"))],
            &zip,
            "zip",
            None,
            Some("5"),
            None,
            None,
        )
        .expect("zip create");
        assert!(zip.exists());

        let info = run_list(&eng, &zip, None);
        assert_eq!(info.exit_code, 0, "list error: {}", info.error);
        assert!(info.archive_type.to_lowercase().contains("zip"));
        assert!(!info.encrypted);
        assert!(!info.needs_password);
        let listed = names(&info);
        assert!(listed.iter().any(|n| n == "a.txt"), "{listed:?}");
        assert!(listed.iter().any(|n| n == "sub/b.txt"), "{listed:?}");

        test_impl(&eng, Task::new(), s(&zip), None).expect("zip test ok");

        let out = root.join("out");
        extract_impl(
            &eng,
            Task::new(),
            s(&zip),
            s(&out),
            None,
            None,
            Some("ask".to_string()),
        )
        .expect("zip extract");
        assert_eq!(std::fs::read_to_string(out.join("a.txt")).unwrap(), "hello rmdzip");
        assert_eq!(std::fs::read_to_string(out.join("sub").join("b.txt")).unwrap(), "second file");
    }

    #[test]
    fn encrypted_7z_password_matrix_and_entry_ops() {
        let eng = engine();
        let root = scratch("enc7z");
        let src = root.join("src");
        write(&src.join("secret.txt"), "top secret");
        write(&src.join("extra.txt"), "added later");

        let arc = root.join("locked.7z");
        create(
            &eng,
            vec![s(&src.join("secret.txt"))],
            &arc,
            "7z",
            Some("secret"),
            Some("7"),
            Some(true),
            None,
        )
        .expect("7z create");
        assert!(arc.exists());

        // Header-encrypted archive: no password must not even list entries.
        let no_pw = run_list(&eng, &arc, None);
        assert!(no_pw.needs_password, "expected needs_password");
        assert_ne!(no_pw.exit_code, 0);
        assert!(no_pw.entries.is_empty());

        // Wrong password never falls through to other candidates.
        let wrong = run_list(&eng, &arc, Some("bad"));
        assert_ne!(wrong.exit_code, 0);
        assert!(wrong.entries.is_empty());

        let ok = run_list(&eng, &arc, Some("secret"));
        assert_eq!(ok.exit_code, 0, "list error: {}", ok.error);
        assert!(ok.archive_type.to_lowercase().contains("7z"));
        assert!(names(&ok).iter().any(|n| n == "secret.txt"), "{:?}", names(&ok));

        // Wrong password on extract: structured error, nothing written.
        let out = root.join("out");
        let err = extract_impl(
            &eng,
            Task::new(),
            s(&arc),
            s(&out),
            Some("bad".to_string()),
            None,
            Some("ask".to_string()),
        )
        .expect_err("wrong password must fail");
        assert_eq!(err.code, "wrong_password");
        assert!(!out.join("secret.txt").exists());

        // Same destination, right password: retry succeeds.
        extract_impl(
            &eng,
            Task::new(),
            s(&arc),
            s(&out),
            Some("secret".to_string()),
            None,
            Some("ask".to_string()),
        )
        .expect("right password extracts");
        assert_eq!(std::fs::read_to_string(out.join("secret.txt")).unwrap(), "top secret");

        // Integrity test: wrong vs right password.
        let terr = test_impl(&eng, Task::new(), s(&arc), Some("bad".to_string()))
            .expect_err("wrong password must fail test");
        assert_eq!(terr.code, "wrong_password");
        test_impl(&eng, Task::new(), s(&arc), Some("secret".to_string())).expect("test ok");

        // Add, rename and delete entries inside the encrypted archive.
        add_impl(
            &eng,
            Task::new(),
            s(&arc),
            vec![s(&src.join("extra.txt"))],
            Some("secret".to_string()),
        )
        .expect("add to encrypted archive");
        let after_add = run_list(&eng, &arc, Some("secret"));
        assert!(names(&after_add).iter().any(|n| n == "extra.txt"), "{:?}", names(&after_add));

        rename_impl(&eng, &s(&arc), "extra.txt", "renamed.txt", Some("secret"))
            .expect("rename in encrypted archive");
        let after_rename = run_list(&eng, &arc, Some("secret"));
        let n2 = names(&after_rename);
        assert!(n2.iter().any(|n| n == "renamed.txt"), "{n2:?}");
        assert!(!n2.iter().any(|n| n == "extra.txt"), "{n2:?}");

        delete_impl(&eng, &s(&arc), &["renamed.txt".to_string()], Some("secret"))
            .expect("delete in encrypted archive");
        let after_delete = run_list(&eng, &arc, Some("secret"));
        let n3 = names(&after_delete);
        assert!(!n3.iter().any(|n| n == "renamed.txt"), "{n3:?}");
        assert!(n3.iter().any(|n| n == "secret.txt"), "{n3:?}");
    }

    #[test]
    fn overwrite_policies_scoped_entries_and_conflicts() {
        let eng = engine();
        let root = scratch("overwrite");
        let src = root.join("src");
        write(&src.join("a.txt"), "new-a");
        write(&src.join("b.txt"), "new-b");

        let zip = root.join("two.zip");
        create(&eng, vec![s(&src.join("a.txt")), s(&src.join("b.txt"))], &zip, "zip", None, None, None, None)
            .expect("zip create");

        let out = root.join("out");
        write(&out.join("a.txt"), "old-a");
        write(&out.join("b.txt"), "old-b");

        // Conflict detection (all entries, scoped entries, missing destination).
        let all = find_conflicts_impl(&eng, &s(&zip), &s(&out), None, None);
        assert_eq!(all, vec!["a.txt".to_string(), "b.txt".to_string()]);
        let scoped = find_conflicts_impl(&eng, &s(&zip), &s(&out), None, Some(&["b.txt".to_string()]));
        assert_eq!(scoped, vec!["b.txt".to_string()]);
        let none = find_conflicts_impl(&eng, &s(&zip), &s(&root.join("missing")), None, None);
        assert!(none.is_empty());

        // skip: existing files are left untouched, including files outside the selection.
        extract_impl(&eng, Task::new(), s(&zip), s(&out), None, Some(vec!["a.txt".to_string()]), Some("skip".to_string()))
            .expect("skip extract");
        assert_eq!(std::fs::read_to_string(out.join("a.txt")).unwrap(), "old-a");
        assert_eq!(std::fs::read_to_string(out.join("b.txt")).unwrap(), "old-b");

        // overwrite: only the selected entry is replaced.
        extract_impl(&eng, Task::new(), s(&zip), s(&out), None, Some(vec!["a.txt".to_string()]), Some("overwrite".to_string()))
            .expect("overwrite extract");
        assert_eq!(std::fs::read_to_string(out.join("a.txt")).unwrap(), "new-a");
        assert_eq!(std::fs::read_to_string(out.join("b.txt")).unwrap(), "old-b");

        // Scoped extraction never writes entries outside the selection.
        std::fs::remove_file(out.join("a.txt")).unwrap();
        std::fs::remove_file(out.join("b.txt")).unwrap();
        extract_impl(&eng, Task::new(), s(&zip), s(&out), None, Some(vec!["a.txt".to_string()]), Some("ask".to_string()))
            .expect("scoped extract");
        assert_eq!(std::fs::read_to_string(out.join("a.txt")).unwrap(), "new-a");
        assert!(!out.join("b.txt").exists(), "unselected entry must not be written");
    }

    #[test]
    fn recent_files_store_roundtrip() {
        let root = scratch("recent");
        let store = root.join("config").join("recent-files.json");
        let exists_a = root.join("a.7z");
        let exists_b = root.join("b.zip");
        std::fs::write(&exists_a, b"x").unwrap();
        std::fs::write(&exists_b, b"y").unwrap();
        let missing = root.join("gone.rar");

        // Empty store → empty list, no file written yet.
        assert!(recent_view(&load_recent_at(&store)).is_empty());
        assert!(!store.exists());

        // Most recent first; missing files stay listed but are flagged.
        let view = record_recent_at(&store, &s(&exists_a));
        assert_eq!(view.len(), 1);
        assert_eq!(view[0].name, "a.7z");
        assert!(view[0].exists);
        let view = record_recent_at(&store, &s(&missing));
        assert_eq!(view[0].path, s(&missing));
        assert_eq!(view[0].name, "gone.rar");
        assert!(!view[0].exists);
        let view = record_recent_at(&store, &s(&exists_b));
        assert_eq!(view.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), vec!["b.zip", "gone.rar", "a.7z"]);

        // Re-opening moves to the top without duplicating.
        let view = record_recent_at(&store, &s(&exists_a));
        assert_eq!(view.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), vec!["a.7z", "b.zip", "gone.rar"]);
        assert_eq!(view.len(), 3);

        // Persisted across loads.
        let reloaded = recent_view(&load_recent_at(&store));
        assert_eq!(reloaded.iter().map(|r| r.path.clone()).collect::<Vec<_>>(), view.iter().map(|r| r.path.clone()).collect::<Vec<_>>());
        assert!(reloaded[0].opened_at > 0);

        // Remove one entry, then cap at RECENT_LIMIT.
        let view = remove_recent_at(&store, &s(&missing));
        assert_eq!(view.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), vec!["a.7z", "b.zip"]);
        for i in 0..15 {
            record_recent_at(&store, &format!("/no/such/archive-{i:02}.7z"));
        }
        let capped = load_recent_at(&store);
        assert_eq!(capped.len(), RECENT_LIMIT);
        assert_eq!(capped[0].path, "/no/such/archive-14.7z");

        // Clearing empties both memory and disk.
        assert!(clear_recent_at(&store).is_empty());
        assert!(load_recent_at(&store).is_empty());

        // A corrupt store degrades to an empty list instead of failing.
        std::fs::write(&store, "{ not json").unwrap();
        assert!(load_recent_at(&store).is_empty());
    }

    #[test]
    fn tar_gz_roundtrip_and_volume_split() {
        let eng = engine();
        let root = scratch("targz");
        let src = root.join("src");
        write(&src.join("a.txt"), "tar gz payload");
        write(&src.join("sub").join("b.txt"), "nested");

        let tgz = root.join("bundle.tar.gz");
        create(&eng, vec![s(&src.join("a.txt")), s(&src.join("sub"))], &tgz, "gzip", None, Some("5"), None, None)
            .expect("tar.gz create");
        assert!(tgz.exists());

        let out = root.join("out");
        extract_impl(&eng, Task::new(), s(&tgz), s(&out), None, None, Some("ask".to_string()))
            .expect("tar.gz extract");
        assert_eq!(std::fs::read_to_string(out.join("a.txt")).unwrap(), "tar gz payload");
        assert_eq!(std::fs::read_to_string(out.join("sub").join("b.txt")).unwrap(), "nested");
        test_impl(&eng, Task::new(), s(&tgz), None).expect("tar.gz test");

        // Volume split: incompressible data with -v64k produces .7z.001 / .7z.002.
        let big = src.join("big.bin");
        let mut x: u64 = 0x9E37_79B9_7F4A_7C15;
        let payload: Vec<u8> = (0..(300 * 1024))
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                (x & 0xff) as u8
            })
            .collect();
        std::fs::write(&big, payload).unwrap();
        let vol = root.join("split.7z");
        create(&eng, vec![s(&big)], &vol, "7z", None, Some("1"), None, Some("64k")).expect("volume create");
        assert!(root.join("split.7z.001").exists(), "first volume missing");
        assert!(root.join("split.7z.002").exists(), "second volume missing");
    }

    #[test]
    fn cli_arguments_map_to_actions() {
        let abs = if cfg!(windows) { "C:\\tmp\\x.7z" } else { "/tmp/x.7z" };
        let a = parse_cli_args(&["--extract-here".to_string(), abs.to_string()]).unwrap();
        assert_eq!(a.action, "extract-here");
        assert_eq!(a.paths, vec![abs.to_string()]);
        assert_eq!(a.format, "");

        let open_after =
            parse_cli_args(&["--extract-open".to_string(), abs.to_string()]).unwrap();
        assert_eq!(open_after.action, "extract-open");
        assert_eq!(open_after.paths, vec![abs.to_string()]);

        let c = parse_cli_args(&[
            "--compress".to_string(),
            "7Z".to_string(),
            abs.to_string(),
        ])
        .unwrap();
        assert_eq!(c.action, "compress");
        assert_eq!(c.format, "7z");

        let bad_format = parse_cli_args(&[
            "--compress".to_string(),
            "rar".to_string(),
            abs.to_string(),
        ])
        .unwrap();
        assert_eq!(bad_format.format, "zip");

        let bare = parse_cli_args(&[abs.to_string()]).unwrap();
        assert_eq!(bare.action, "open");
        assert_eq!(bare.paths, vec![abs.to_string()]);

        // Flags from macOS launch services and empty command lines are ignored.
        assert!(parse_cli_args(&["-psn_0_12345".to_string()]).is_none());
        assert!(parse_cli_args(&[]).is_none());
        assert!(parse_cli_args(&["--open".to_string()]).is_none());

        let fresh = parse_cli_args(&["--new-archive".to_string()]).unwrap();
        assert_eq!(fresh.action, "new-archive");
        assert!(fresh.paths.is_empty());
        let fresh_dir = parse_cli_args(&["--new-archive".to_string(), abs.to_string()]).unwrap();
        assert_eq!(fresh_dir.paths.len(), 1);
    }

    #[test]
    fn safe_entry_paths_and_unique_archive_names() {
        assert_eq!(safe_entry_rel("dir\\sub\\file.txt"), Some("dir/sub/file.txt".to_string()));
        assert_eq!(safe_entry_rel("sub/b.txt"), Some("sub/b.txt".to_string()));
        assert_eq!(safe_entry_rel("./a/b.txt"), Some("a/b.txt".to_string()));
        assert_eq!(safe_entry_rel("a/b/"), Some("a/b".to_string()));
        assert_eq!(safe_entry_rel("../evil.txt"), None);
        assert_eq!(safe_entry_rel("a/../../evil"), None);
        assert_eq!(safe_entry_rel("C:/evil"), None);
        assert_eq!(safe_entry_rel("/abs"), None);
        assert_eq!(safe_entry_rel(""), None);
        assert_eq!(safe_entry_rel("///"), None);

        let root = scratch("uniq");
        let first = unique_archive_path(&root, "报告", ".zip");
        assert_eq!(first, root.join("报告.zip"));
        std::fs::write(&first, b"x").unwrap();
        let second = unique_archive_path(&root, "报告", ".zip");
        assert_eq!(second, root.join("报告 (2).zip"));
        std::fs::write(&second, b"x").unwrap();
        assert_eq!(unique_archive_path(&root, "报告", ".zip"), root.join("报告 (3).zip"));
    }

    #[test]
    fn preview_and_quick_compress_roundtrip() {
        let eng = engine();
        let root = scratch("preview");
        let src = root.join("src");
        write(&src.join("a.txt"), "alpha");
        write(&src.join("sub").join("b.txt"), "beta");
        write(&src.join("sub").join("c.txt"), "gamma");

        let zip = root.join("preview.zip");
        create(
            &eng,
            vec![s(&src.join("a.txt")), s(&src.join("sub"))],
            &zip,
            "zip",
            None,
            None,
            None,
            None,
        )
        .expect("zip create");

        // Preview extraction writes only the requested entry under the temp preview root.
        let out = extract_entry_preview(&eng, Task::new(), &s(&zip), "sub/b.txt", None)
            .expect("preview extract");
        assert_eq!(std::fs::read_to_string(&out).unwrap(), "beta");
        assert!(out.starts_with(preview_root()));
        let token_dir = out.parent().unwrap().parent().unwrap();
        assert!(!token_dir.join("a.txt").exists(), "unselected entry must not be extracted");
        assert!(!token_dir.join("sub").join("c.txt").exists());
        let _ = std::fs::remove_dir_all(token_dir);

        let bad = extract_entry_preview(&eng, Task::new(), &s(&zip), "../evil.txt", None)
            .expect_err("path traversal must be rejected");
        assert_eq!(bad.code, "failed");

        // Quick compress: writes beside the item, strips the file extension in the name,
        // never overwrites, and the archive holds the selected entry.
        let dest = quick_compress_impl(&eng, Task::new(), vec![s(&src.join("a.txt"))], "zip".into())
            .expect("quick compress zip");
        assert_eq!(PathBuf::from(&dest), src.join("a.zip"));
        let info = run_list(&eng, Path::new(&dest), None);
        assert_eq!(info.exit_code, 0, "list error: {}", info.error);
        assert!(names(&info).iter().any(|n| n == "a.txt"), "{:?}", names(&info));

        let dest2 = quick_compress_impl(&eng, Task::new(), vec![s(&src.join("a.txt"))], "zip".into())
            .expect("second quick compress");
        assert_eq!(PathBuf::from(&dest2), src.join("a (2).zip"));

        // Folders keep their name and 7z format.
        let dest3 = quick_compress_impl(&eng, Task::new(), vec![s(&src.join("sub"))], "7z".into())
            .expect("quick compress 7z folder");
        assert_eq!(PathBuf::from(&dest3), src.join("sub.7z"));
        let info3 = run_list(&eng, Path::new(&dest3), None);
        assert!(names(&info3).iter().any(|n| n == "sub/b.txt"), "{:?}", names(&info3));
    }
}
