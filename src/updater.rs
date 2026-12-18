use crate::{commands, persistence};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

const SKIPPED_VERSION_KEY: &str = "updater_skipped_version";
const SNOOZE_UNTIL_KEY: &str = "updater_snooze_until";
const SNOOZED_VERSION_KEY: &str = "updater_snoozed_version";
const SNOOZE_DURATION_SECONDS: i64 = 24 * 60 * 60;
const UPDATE_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const MANUAL_DOWNLOAD_URLS: [&str; 2] = [
    "https://nexfilm.tech",
    "https://github.com/BillyDu-TJ/NexFilm/releases",
];

pub(crate) const APP_BUSY_EXPORT_OR_IMPORT: &str = "APP_BUSY_EXPORT_OR_IMPORT";
pub(crate) const UPDATE_INSTALL_ACTIVE_ERROR: &str = "APP_UPDATE_INSTALLING";

static UPDATE_INSTALL_ACTIVE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdatePhase {
    #[default]
    Idle,
    Checking,
    UpToDate,
    Available,
    Downloading,
    ReadyToInstall,
    Installing,
    Error,
}

struct PendingUpdate {
    update: Update,
    bytes: Option<Vec<u8>>,
}

#[derive(Default)]
struct UpdaterRuntime {
    pending: Option<PendingUpdate>,
    phase: UpdatePhase,
    last_error: Option<String>,
    pending_version: Option<String>,
    pending_date: Option<String>,
    pending_notes: Option<String>,
}

#[derive(Default)]
pub struct UpdaterState {
    runtime: Mutex<UpdaterRuntime>,
    operation: Mutex<()>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub status: UpdatePhase,
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub date: Option<String>,
    pub notes: Option<String>,
    pub suppressed_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePreferences {
    pub skipped_version: Option<String>,
    pub snooze_until: Option<i64>,
    pub snoozed_version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterBusyState {
    pub import_active: bool,
    pub export_active: bool,
    pub auto_invert_active: bool,
    pub installing: bool,
    pub busy: bool,
    pub message_code: Option<String>,
}

pub(crate) struct UpdateInstallGuard;

impl Drop for UpdateInstallGuard {
    fn drop(&mut self) {
        UPDATE_INSTALL_ACTIVE.store(false, Ordering::SeqCst);
    }
}

pub(crate) fn update_install_in_progress() -> bool {
    UPDATE_INSTALL_ACTIVE.load(Ordering::SeqCst)
}

fn begin_update_install() -> Result<UpdateInstallGuard, String> {
    if UPDATE_INSTALL_ACTIVE.swap(true, Ordering::SeqCst) {
        return Err(UPDATE_INSTALL_ACTIVE_ERROR.to_string());
    }
    let (import_active, export_active, auto_invert_active) = commands::updater_activity_snapshot();
    if import_active > 0 || export_active > 0 || auto_invert_active > 0 {
        UPDATE_INSTALL_ACTIVE.store(false, Ordering::SeqCst);
        return Err(format!(
            "{APP_BUSY_EXPORT_OR_IMPORT}: import={import_active}, export={export_active}, auto_invert={auto_invert_active}"
        ));
    }
    Ok(UpdateInstallGuard)
}

pub(crate) fn busy_state() -> UpdaterBusyState {
    let (import_active, export_active, auto_invert_active) = commands::updater_activity_snapshot();
    let installing = update_install_in_progress();
    let busy = import_active > 0 || export_active > 0 || auto_invert_active > 0 || installing;
    UpdaterBusyState {
        import_active: import_active > 0,
        export_active: export_active > 0,
        auto_invert_active: auto_invert_active > 0,
        installing,
        busy,
        message_code: busy.then(|| APP_BUSY_EXPORT_OR_IMPORT.to_string()),
    }
}

fn now_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

fn preferences_from_connection(
    connection: &rusqlite::Connection,
) -> Result<UpdatePreferences, String> {
    let skipped_version = persistence::get_app_metadata(connection, SKIPPED_VERSION_KEY)
        .map_err(|error| format!("Failed to read updater preferences: {error}"))?;
    let snooze_until = persistence::get_app_metadata(connection, SNOOZE_UNTIL_KEY)
        .map_err(|error| format!("Failed to read updater preferences: {error}"))?
        .and_then(|value| value.parse::<i64>().ok());
    let snoozed_version = persistence::get_app_metadata(connection, SNOOZED_VERSION_KEY)
        .map_err(|error| format!("Failed to read updater preferences: {error}"))?;
    Ok(UpdatePreferences {
        skipped_version,
        snooze_until,
        snoozed_version,
    })
}

fn read_preferences() -> Result<UpdatePreferences, String> {
    let connection = persistence::open_connection()
        .map_err(|error| format!("Failed to open updater preferences: {error}"))?;
    preferences_from_connection(&connection)
}

fn suppression_reason(version: &str, preferences: &UpdatePreferences) -> Option<&'static str> {
    if preferences.skipped_version.as_deref() == Some(version) {
        return Some("skipped");
    }
    if preferences.snoozed_version.as_deref() == Some(version)
        && preferences
            .snooze_until
            .is_some_and(|until| until > now_seconds())
    {
        return Some("snoozed");
    }
    None
}

fn set_runtime_error(runtime: &mut UpdaterRuntime, error: &str) {
    runtime.phase = UpdatePhase::Error;
    runtime.last_error = Some(error.to_string());
}

fn ready_update_payload_is_present(runtime: &UpdaterRuntime) -> bool {
    runtime.phase == UpdatePhase::ReadyToInstall
        && runtime
            .pending
            .as_ref()
            .is_some_and(|pending| pending.bytes.is_some())
}

fn restore_ready_after_check_failure(
    runtime: &mut UpdaterRuntime,
    had_ready_update: bool,
    error: &str,
) {
    if had_ready_update
        && runtime
            .pending
            .as_ref()
            .is_some_and(|pending| pending.bytes.is_some())
    {
        runtime.phase = UpdatePhase::ReadyToInstall;
        runtime.last_error = Some(error.to_string());
    } else {
        set_runtime_error(runtime, error);
    }
}

fn take_install_payload(runtime: &mut UpdaterRuntime) -> Result<(PendingUpdate, Vec<u8>), String> {
    let mut pending = runtime
        .pending
        .take()
        .ok_or_else(|| "No downloaded update is ready to install".to_string())?;
    let Some(bytes) = pending.bytes.take() else {
        runtime.pending = Some(pending);
        return Err("The update has not been downloaded yet".to_string());
    };
    Ok((pending, bytes))
}

fn clear_pending_update(runtime: &mut UpdaterRuntime) {
    runtime.pending = None;
    runtime.pending_version = None;
    runtime.pending_date = None;
    runtime.pending_notes = None;
}

fn result_from_runtime(runtime: &UpdaterRuntime, current_version: String) -> UpdateCheckResult {
    UpdateCheckResult {
        status: runtime.phase,
        available: runtime.pending_version.is_some()
            && matches!(
                runtime.phase,
                UpdatePhase::Available
                    | UpdatePhase::Downloading
                    | UpdatePhase::ReadyToInstall
                    | UpdatePhase::Installing
            ),
        current_version,
        version: runtime.pending_version.clone(),
        date: runtime.pending_date.clone(),
        notes: runtime.pending_notes.clone(),
        suppressed_reason: None,
    }
}

#[tauri::command]
pub async fn check_for_update(
    manual: Option<bool>,
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<UpdateCheckResult, String> {
    let manual = manual.unwrap_or(false);
    let current_version = app.package_info().version.to_string();
    let operation_guard = match state.operation.try_lock() {
        Ok(guard) => guard,
        Err(_) => {
            let runtime = state.runtime.lock().await;
            if matches!(
                runtime.phase,
                UpdatePhase::Downloading | UpdatePhase::Installing
            ) {
                return Ok(result_from_runtime(&runtime, current_version));
            }
            drop(runtime);
            state.operation.lock().await
        }
    };
    let _operation = operation_guard;
    let had_ready_update = {
        let mut runtime = state.runtime.lock().await;
        let had_ready_update = ready_update_payload_is_present(&runtime);
        runtime.phase = UpdatePhase::Checking;
        runtime.last_error = None;
        had_ready_update
    };

    let updater = match app.updater_builder().timeout(UPDATE_CHECK_TIMEOUT).build() {
        Ok(updater) => updater,
        Err(error) => {
            let message = format!("Failed to initialize the updater: {error}");
            let mut runtime = state.runtime.lock().await;
            restore_ready_after_check_failure(&mut runtime, had_ready_update, &message);
            return Err(message);
        }
    };
    let update = match updater.check().await {
        Ok(update) => update,
        Err(error) => {
            let message = format!("Update check failed: {error}");
            let mut runtime = state.runtime.lock().await;
            restore_ready_after_check_failure(&mut runtime, had_ready_update, &message);
            return Err(message);
        }
    };

    let Some(update) = update else {
        let mut runtime = state.runtime.lock().await;
        clear_pending_update(&mut runtime);
        runtime.phase = UpdatePhase::UpToDate;
        return Ok(UpdateCheckResult {
            status: UpdatePhase::UpToDate,
            available: false,
            current_version,
            version: None,
            date: None,
            notes: None,
            suppressed_reason: None,
        });
    };

    let version = update.version.clone();
    let notes = update.body.clone();
    let date = update.date.as_ref().map(ToString::to_string);
    if !manual {
        let preferences = match read_preferences() {
            Ok(preferences) => preferences,
            Err(error) => {
                let message = format!("Update check failed: {error}");
                let mut runtime = state.runtime.lock().await;
                restore_ready_after_check_failure(&mut runtime, had_ready_update, &message);
                return Err(message);
            }
        };
        if let Some(reason) = suppression_reason(&version, &preferences) {
            let mut runtime = state.runtime.lock().await;
            clear_pending_update(&mut runtime);
            runtime.phase = UpdatePhase::Idle;
            return Ok(UpdateCheckResult {
                status: UpdatePhase::Idle,
                available: false,
                current_version,
                version: Some(version),
                date,
                notes,
                suppressed_reason: Some(reason.to_string()),
            });
        }
    }

    let mut runtime = state.runtime.lock().await;
    runtime.pending_version = Some(version.clone());
    runtime.pending_date = date.clone();
    runtime.pending_notes = notes.clone();
    if runtime
        .pending
        .as_ref()
        .is_some_and(|pending| pending.bytes.is_some() && pending.update.version == version)
    {
        runtime.phase = UpdatePhase::ReadyToInstall;
        return Ok(UpdateCheckResult {
            status: UpdatePhase::ReadyToInstall,
            available: true,
            current_version,
            version: Some(version),
            date,
            notes,
            suppressed_reason: None,
        });
    }
    runtime.pending = Some(PendingUpdate {
        update,
        bytes: None,
    });
    runtime.phase = UpdatePhase::Available;
    Ok(UpdateCheckResult {
        status: UpdatePhase::Available,
        available: true,
        current_version,
        version: Some(version),
        date,
        notes,
        suppressed_reason: None,
    })
}

#[tauri::command]
pub async fn download_update(app: AppHandle, state: State<'_, UpdaterState>) -> Result<(), String> {
    let _operation = state.operation.lock().await;
    let mut pending = {
        let mut runtime = state.runtime.lock().await;
        if runtime
            .pending
            .as_ref()
            .is_some_and(|pending| pending.bytes.is_some())
        {
            runtime.phase = UpdatePhase::ReadyToInstall;
            return Ok(());
        }
        let pending = runtime
            .pending
            .take()
            .ok_or_else(|| "No update is available to download".to_string())?;
        runtime.phase = UpdatePhase::Downloading;
        runtime.last_error = None;
        pending
    };

    let version = pending.update.version.clone();
    let downloaded = AtomicU64::new(0);
    let last_percent = AtomicU64::new(u64::MAX);
    let progress_app = app.clone();
    let progress_version = version.clone();
    let download_result = pending
        .update
        .download(
            move |chunk_length, total| {
                let current = downloaded.fetch_add(chunk_length as u64, Ordering::AcqRel)
                    + chunk_length as u64;
                let percent = total
                    .filter(|total| *total > 0)
                    .map(|total| (current.saturating_mul(100) / total).min(100))
                    .unwrap_or(0);
                if last_percent.swap(percent, Ordering::AcqRel) == percent {
                    return;
                }
                let _ = progress_app.emit(
                    "update_download_progress",
                    serde_json::json!({
                        "version": progress_version,
                        "downloadedBytes": current,
                        "totalBytes": total,
                        "percent": percent
                    }),
                );
            },
            || {},
        )
        .await;

    match download_result {
        Ok(bytes) => {
            pending.bytes = Some(bytes);
            let mut runtime = state.runtime.lock().await;
            runtime.pending = Some(pending);
            runtime.phase = UpdatePhase::ReadyToInstall;
            drop(runtime);
            let _ = app.emit("update_ready", serde_json::json!({ "version": version }));
            Ok(())
        }
        Err(error) => {
            let message = format!("Update download failed: {error}");
            let mut runtime = state.runtime.lock().await;
            runtime.pending = Some(pending);
            set_runtime_error(&mut runtime, &message);
            drop(runtime);
            let _ = app.emit(
                "update_failed",
                serde_json::json!({
                    "version": version,
                    "stage": "download",
                    "error": message
                }),
            );
            Err(message)
        }
    }
}

#[tauri::command]
pub async fn install_and_relaunch_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<(), String> {
    let _operation = state.operation.lock().await;
    let install_guard = begin_update_install()?;
    let (mut pending, bytes) = {
        let mut runtime = state.runtime.lock().await;
        take_install_payload(&mut runtime)?
    };
    let version = pending.update.version.clone();
    {
        let mut runtime = state.runtime.lock().await;
        runtime.phase = UpdatePhase::Installing;
        runtime.last_error = None;
    }
    let _ = app.emit(
        "update_install_started",
        serde_json::json!({ "version": version }),
    );

    let backup_version = version.clone();
    let backup_result = match tauri::async_runtime::spawn_blocking(move || {
        let backup_dir = persistence::data_root().join("backups");
        persistence::create_database_backup(&backup_dir, &backup_version)
    })
    .await
    {
        Ok(result) => result,
        Err(error) => {
            pending.bytes = Some(bytes);
            let message = format!("Update aborted because the database backup failed: {error}");
            let mut runtime = state.runtime.lock().await;
            runtime.pending = Some(pending);
            set_runtime_error(&mut runtime, &message);
            drop(runtime);
            let _ = app.emit(
                "update_failed",
                serde_json::json!({
                    "version": version,
                    "stage": "backup",
                    "error": message
                }),
            );
            return Err(message);
        }
    };
    let backup_path: PathBuf = match backup_result {
        Ok(path) => path,
        Err(error) => {
            pending.bytes = Some(bytes);
            let message = format!("Update aborted because the database backup failed: {error}");
            let mut runtime = state.runtime.lock().await;
            runtime.pending = Some(pending);
            set_runtime_error(&mut runtime, &message);
            drop(runtime);
            let _ = app.emit(
                "update_failed",
                serde_json::json!({
                    "version": version,
                    "stage": "backup",
                    "error": message
                }),
            );
            return Err(message);
        }
    };
    let _ = app.emit(
        "update_backup_created",
        serde_json::json!({
            "version": version,
            "path": backup_path.to_string_lossy()
        }),
    );

    let install_update = pending.update.clone();
    let install_bytes = bytes.clone();
    match tauri::async_runtime::spawn_blocking(move || install_update.install(install_bytes)).await
    {
        Ok(Ok(())) => {
            {
                let mut runtime = state.runtime.lock().await;
                runtime.phase = UpdatePhase::Installing;
                runtime.pending = None;
            }
            std::mem::forget(install_guard);
            app.request_restart();
            Ok(())
        }
        Ok(Err(error)) => {
            pending.bytes = Some(bytes);
            let message = format!("Update installation failed: {error}");
            let mut runtime = state.runtime.lock().await;
            runtime.pending = Some(pending);
            set_runtime_error(&mut runtime, &message);
            drop(runtime);
            let _ = app.emit(
                "update_failed",
                serde_json::json!({
                    "version": version,
                    "stage": "install",
                    "error": message
                }),
            );
            Err(message)
        }
        Err(error) => {
            pending.bytes = Some(bytes);
            let message = format!("Update installation worker failed: {error}");
            let mut runtime = state.runtime.lock().await;
            runtime.pending = Some(pending);
            set_runtime_error(&mut runtime, &message);
            drop(runtime);
            let _ = app.emit(
                "update_failed",
                serde_json::json!({
                    "version": version,
                    "stage": "install",
                    "error": message
                }),
            );
            Err(message)
        }
    }
}

#[tauri::command]
pub async fn skip_update_version(
    version: String,
    state: State<'_, UpdaterState>,
) -> Result<UpdatePreferences, String> {
    let _operation = state.operation.lock().await;
    {
        let mut runtime = state.runtime.lock().await;
        clear_pending_update(&mut runtime);
        runtime.phase = UpdatePhase::Idle;
    }
    let connection = persistence::open_connection()
        .map_err(|error| format!("Failed to open updater preferences: {error}"))?;
    persistence::set_app_metadata(&connection, SKIPPED_VERSION_KEY, &version)
        .map_err(|error| format!("Failed to save the skipped update: {error}"))?;
    preferences_from_connection(&connection)
}

#[tauri::command]
pub async fn snooze_update(
    version: String,
    state: State<'_, UpdaterState>,
) -> Result<UpdatePreferences, String> {
    let _operation = state.operation.lock().await;
    let until = now_seconds().saturating_add(SNOOZE_DURATION_SECONDS);
    let connection = persistence::open_connection()
        .map_err(|error| format!("Failed to open updater preferences: {error}"))?;
    persistence::set_app_metadata(&connection, SNOOZE_UNTIL_KEY, &until.to_string())
        .map_err(|error| format!("Failed to save the update reminder: {error}"))?;
    persistence::set_app_metadata(&connection, SNOOZED_VERSION_KEY, &version)
        .map_err(|error| format!("Failed to save the update reminder: {error}"))?;
    preferences_from_connection(&connection)
}

#[tauri::command]
pub fn get_update_preferences() -> Result<UpdatePreferences, String> {
    read_preferences()
}

#[tauri::command]
pub fn get_updater_busy_state() -> UpdaterBusyState {
    busy_state()
}

fn validate_manual_download_url(url: &str) -> Result<(), String> {
    if MANUAL_DOWNLOAD_URLS.contains(&url) {
        Ok(())
    } else {
        Err("The requested download URL is not allowed".to_string())
    }
}

#[tauri::command]
pub fn open_manual_download_url(url: String, app: AppHandle) -> Result<(), String> {
    validate_manual_download_url(&url)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| format!("Failed to open the download page: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::AtomicBool;
    use std::sync::Arc;
    use std::thread::JoinHandle;

    // Throwaway test-only minisign key pair and signature. These values have no
    // relationship to the production updater signing key.
    const TEST_PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDcxNTAxODBFMkE4OUNENUIKUldSYnpZa3FEaGhRY2ErSWllWDRDWVNvY1Y5QWFPNW1qNVh2a3ZFZlc3VkNyMXRLekYyRDEzQjkK";
    const TEST_SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSYnpZa3FEaGhRY2N1UTFzclRhQjR2dW9QdVVJYTlMU3ZUK3djMzFBM3R6eVUrZ1pPSGlvVVJ2K2NHYkFmZ21UZHliR1hLOXdKRDVDTVlMcExqMFZPVEhYZ3ZTUXhXVndvPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk1NDk2MzQ3CWZpbGU6cGF5bG9hZC5iaW4KL1NqblhsMlRvbzhuanVUNS8vNUd5S2NIL05qM0pReThtRDhDeGxtUlgycUtvSWRMR253OFFrbGFxUnp0Q2NqY1pka2k4Y0svNTAyeHduaUdmcENiQ1E9PQo=";
    const TEST_PAYLOAD: &[u8] = b"NexFilm updater end-to-end payload\n";

    struct TestUpdateServer {
        base_url: Arc<str>,
        shutdown: Arc<AtomicBool>,
        thread: Option<JoinHandle<()>>,
    }

    impl TestUpdateServer {
        fn start() -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind updater test server");
            listener
                .set_nonblocking(true)
                .expect("configure updater test server");
            let address = listener.local_addr().expect("read updater test address");
            let base_url = format!("http://{address}");
            let manifest_base_url = base_url.clone();
            let manifest = |version: &str, package: &str| {
                serde_json::json!({
                    "version": version,
                    "pub_date": "2026-11-24T00:00:00Z",
                    "notes": "Test release",
                    "platforms": {
                        "windows-x86_64": {
                            "url": format!("{manifest_base_url}/{package}"),
                            "signature": TEST_SIGNATURE
                        },
                        "darwin-aarch64": {
                            "url": format!("{manifest_base_url}/{package}"),
                            "signature": TEST_SIGNATURE
                        },
                        "darwin-x86_64": {
                            "url": format!("{manifest_base_url}/{package}"),
                            "signature": TEST_SIGNATURE
                        }
                    }
                })
                .to_string()
            };
            let base_url: Arc<str> = base_url.into();
            let manifest_123: Arc<str> = manifest("1.2.3", "package").into();
            let manifest_122: Arc<str> = manifest("1.2.2", "package").into();
            let tampered_manifest: Arc<str> = manifest("1.2.3", "tampered").into();
            let shutdown = Arc::new(AtomicBool::new(false));
            let thread_shutdown = shutdown.clone();
            let thread_manifest_123 = manifest_123.clone();
            let thread_manifest_122 = manifest_122.clone();
            let thread_tampered_manifest = tampered_manifest.clone();
            let thread = std::thread::spawn(move || {
                while !thread_shutdown.load(Ordering::Acquire) {
                    match listener.accept() {
                        Ok((stream, _)) => serve_update_request(
                            stream,
                            &thread_manifest_123,
                            &thread_manifest_122,
                            &thread_tampered_manifest,
                        ),
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(_) => break,
                    }
                }
            });
            Self {
                base_url,
                shutdown,
                thread: Some(thread),
            }
        }

        fn endpoint(&self, name: &str) -> String {
            format!("{}/{}", self.base_url, name)
        }
    }

    impl Drop for TestUpdateServer {
        fn drop(&mut self) {
            self.shutdown.store(true, Ordering::Release);
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    fn serve_update_request(
        mut stream: TcpStream,
        manifest_123: &str,
        manifest_122: &str,
        tampered_manifest: &str,
    ) {
        // Windows may let an accepted socket inherit the listener's
        // non-blocking mode. The test request must wait for its bytes.
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut request = [0_u8; 4096];
        let read = stream.read(&mut request).unwrap_or(0);
        let request = String::from_utf8_lossy(&request[..read]);
        let path = request
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .unwrap_or("/");
        let (content_type, body) = match path {
            "/updater-1.2.3.json" => ("application/json", manifest_123.as_bytes().to_vec()),
            "/updater-1.2.2.json" => ("application/json", manifest_122.as_bytes().to_vec()),
            "/updater-tampered.json" => ("application/json", tampered_manifest.as_bytes().to_vec()),
            "/package" => ("application/octet-stream", TEST_PAYLOAD.to_vec()),
            "/tampered" => {
                let mut tampered = TEST_PAYLOAD.to_vec();
                tampered[0] ^= 0x01;
                ("application/octet-stream", tampered)
            }
            _ => ("text/plain", b"not found".to_vec()),
        };
        let status = if path.starts_with("/updater-") || path == "/package" || path == "/tampered" {
            "200 OK"
        } else {
            "404 Not Found"
        };
        let _ = write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(&body);
        let _ = stream.flush();
    }

    fn test_app() -> tauri::App<tauri::test::MockRuntime> {
        tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(tauri::generate_context!(
                "test-fixtures/updater/tauri.conf.json"
            ))
            .expect("build mock Tauri app")
    }

    fn test_updater(
        app: &tauri::App<tauri::test::MockRuntime>,
        endpoint: &str,
        target: &str,
    ) -> tauri_plugin_updater::Updater {
        app.updater_builder()
            // Loopback fixtures must never traverse a developer machine's
            // HTTP(S)_PROXY environment when executing the offline test suite.
            .no_proxy()
            .target(target)
            .pubkey(TEST_PUBLIC_KEY)
            .endpoints(vec![endpoint.parse().expect("parse updater endpoint")])
            .expect("configure updater endpoint")
            .build()
            .expect("build updater")
    }

    #[test]
    fn updater_downloads_signed_packages_for_every_target_and_rejects_tampering() {
        let server = TestUpdateServer::start();
        let app = test_app();
        tauri::async_runtime::block_on(async {
            for target in ["windows-x86_64", "darwin-aarch64", "darwin-x86_64"] {
                let update = test_updater(&app, &server.endpoint("updater-1.2.3.json"), target)
                    .check()
                    .await
                    .expect("check test update")
                    .expect("test update should be available");
                assert_eq!(update.version, "1.2.3");
                assert_eq!(update.target, target);

                let mut chunks = 0_usize;
                let mut downloaded = 0_u64;
                let mut percents = Vec::new();
                let bytes = update
                    .download(
                        |chunk_length, total| {
                            chunks += 1;
                            downloaded = downloaded.saturating_add(chunk_length as u64);
                            if let Some(total) = total {
                                percents.push(downloaded.saturating_mul(100) / total.max(1));
                            }
                        },
                        || {},
                    )
                    .await
                    .expect("download signed test package");
                assert_eq!(bytes, TEST_PAYLOAD);
                assert!(chunks > 0, "download progress callback was not invoked");
                assert!(percents.iter().all(|percent| *percent <= 100));
            }

            let update = test_updater(
                &app,
                &server.endpoint("updater-tampered.json"),
                "windows-x86_64",
            )
            .check()
            .await
            .expect("check tampered update")
            .expect("tampered update metadata should be available");
            let error = update
                .download(|_, _| {}, || {})
                .await
                .expect_err("tampered package must fail signature verification");
            let message = error.to_string().to_ascii_lowercase();
            assert!(
                message.contains("minisign") || message.contains("signature"),
                "unexpected tampering error: {message}"
            );

            let up_to_date = test_updater(
                &app,
                &server.endpoint("updater-1.2.2.json"),
                "darwin-aarch64",
            )
            .check()
            .await
            .expect("check same-version manifest");
            assert!(up_to_date.is_none());
        });
    }

    #[test]
    fn updater_and_import_export_activity_locks_are_mutually_exclusive() {
        let _serial = commands::test_updater_activity_lock();

        for (import, export, auto_invert) in [
            (true, false, false),
            (false, true, false),
            (false, false, true),
        ] {
            commands::test_with_updater_activity(import, export, auto_invert, || {
                let error = begin_update_install()
                    .err()
                    .expect("updater installation must be blocked by active app work");
                assert!(error.starts_with(APP_BUSY_EXPORT_OR_IMPORT));
            });
        }

        let installing = begin_update_install().expect("acquire install lock");
        let second_install = begin_update_install()
            .err()
            .expect("a second updater installation must be rejected");
        assert_eq!(second_install, UPDATE_INSTALL_ACTIVE_ERROR);
        assert_eq!(
            commands::test_acquire_import_activity()
                .err()
                .expect("imports must be blocked while installing"),
            UPDATE_INSTALL_ACTIVE_ERROR
        );
        assert_eq!(
            commands::test_acquire_auto_invert_activity()
                .err()
                .expect("Roll Auto Invert must be blocked while installing"),
            UPDATE_INSTALL_ACTIVE_ERROR
        );
        drop(installing);

        commands::test_acquire_import_activity().expect("imports should resume after install");
        commands::test_acquire_auto_invert_activity()
            .expect("Roll Auto Invert should resume after install");
    }

    #[test]
    fn check_result_snapshot_preserves_download_or_install_progress() {
        for phase in [UpdatePhase::Downloading, UpdatePhase::Installing] {
            let runtime = UpdaterRuntime {
                phase,
                pending_version: Some("1.2.3".to_string()),
                pending_date: Some("2026-11-24".to_string()),
                pending_notes: Some("Release notes".to_string()),
                ..UpdaterRuntime::default()
            };
            let result = result_from_runtime(&runtime, "1.2.2".to_string());
            assert_eq!(result.status, phase);
            assert!(result.available);
            assert_eq!(result.current_version, "1.2.2");
            assert_eq!(result.version.as_deref(), Some("1.2.3"));
            assert_eq!(result.date.as_deref(), Some("2026-11-24"));
            assert_eq!(result.notes.as_deref(), Some("Release notes"));
        }
    }

    #[test]
    fn ready_install_payload_survives_check_errors_and_missing_install_bytes() {
        let server = TestUpdateServer::start();
        let app = test_app();
        tauri::async_runtime::block_on(async {
            let update = test_updater(
                &app,
                &server.endpoint("updater-1.2.3.json"),
                "windows-x86_64",
            )
            .check()
            .await
            .expect("check ready update")
            .expect("test update should be available");
            let mut runtime = UpdaterRuntime {
                phase: UpdatePhase::ReadyToInstall,
                pending: Some(PendingUpdate {
                    update,
                    bytes: Some(TEST_PAYLOAD.to_vec()),
                }),
                pending_version: Some("1.2.3".to_string()),
                ..UpdaterRuntime::default()
            };

            assert!(ready_update_payload_is_present(&runtime));
            restore_ready_after_check_failure(&mut runtime, true, "network timeout");
            assert_eq!(runtime.phase, UpdatePhase::ReadyToInstall);
            assert_eq!(runtime.last_error.as_deref(), Some("network timeout"));
            assert!(runtime
                .pending
                .as_ref()
                .is_some_and(|pending| pending.bytes.as_deref() == Some(TEST_PAYLOAD)));

            let (_, bytes) = take_install_payload(&mut runtime).expect("take install payload");
            assert_eq!(bytes, TEST_PAYLOAD);
            assert!(runtime.pending.is_none());

            let update = test_updater(
                &app,
                &server.endpoint("updater-1.2.3.json"),
                "windows-x86_64",
            )
            .check()
            .await
            .expect("check update without bytes")
            .expect("test update should still be available");
            runtime.phase = UpdatePhase::ReadyToInstall;
            runtime.pending = Some(PendingUpdate {
                update,
                bytes: None,
            });
            assert!(take_install_payload(&mut runtime).is_err());
            assert_eq!(runtime.phase, UpdatePhase::ReadyToInstall);
            assert!(runtime
                .pending
                .as_ref()
                .is_some_and(|pending| pending.bytes.is_none()));
        });
    }

    #[test]
    fn update_suppression_honors_skip_and_snooze_for_the_matching_version_only() {
        let now = now_seconds();
        assert_eq!(
            suppression_reason(
                "1.2.3",
                &UpdatePreferences {
                    skipped_version: Some("1.2.3".to_string()),
                    snooze_until: None,
                    snoozed_version: None,
                }
            ),
            Some("skipped")
        );
        assert_eq!(
            suppression_reason(
                "1.2.3",
                &UpdatePreferences {
                    skipped_version: None,
                    snooze_until: Some(now + 3600),
                    snoozed_version: Some("1.2.3".to_string()),
                }
            ),
            Some("snoozed")
        );
        assert_eq!(
            suppression_reason(
                "1.2.3",
                &UpdatePreferences {
                    skipped_version: None,
                    snooze_until: Some(now - 1),
                    snoozed_version: Some("1.2.3".to_string()),
                }
            ),
            None
        );
        assert_eq!(
            suppression_reason(
                "1.2.4",
                &UpdatePreferences {
                    skipped_version: Some("1.2.3".to_string()),
                    snooze_until: Some(now + 3600),
                    snoozed_version: Some("1.2.3".to_string()),
                }
            ),
            None
        );
    }

    #[test]
    fn manual_download_urls_are_limited_to_the_official_https_pages() {
        for url in MANUAL_DOWNLOAD_URLS {
            assert!(
                validate_manual_download_url(url).is_ok(),
                "{url} should be allowed"
            );
        }
        for url in [
            "https://nexfilm.tech.evil.com",
            "http://nexfilm.tech",
            "file:///C:/Windows/System32/calc.exe",
            "https://github.com/BillyDu-TJ/NexFilm/releases.evil",
        ] {
            assert!(
                validate_manual_download_url(url).is_err(),
                "{url} should be rejected"
            );
        }
    }
}
