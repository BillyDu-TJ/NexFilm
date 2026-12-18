use crate::app_state::{
    frame_has_display_endpoints, BaseColor, CalibrationConfigProfile, CalibrationLevel,
    CalibrationProfilePayload, CalibrationReference, CalibrationReferenceKind, GeometryState,
    PipelineState, ProcessingContract, Roll, TuningParams,
};
use crate::scanner_profile::{ScannerInputProfile, ScannerProfileRecord};
use rusqlite::{Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

static ATOMIC_FILE_WRITE_LOCK: Mutex<()> = Mutex::new(());

pub const DATABASE_PATH: &str = "nexfilm_user.db";
pub const LEGACY_MATH_VERSION: i64 = 3;
pub const MATH_VERSION: i64 = 5;
// v1.2.1: every generic TIFF/JPEG/PNG now decodes its declared transfer curve
// directly into the ProPhoto working space, without the linear-sRGB u16
// transport or its 10% chroma compression. Phase 1.1 also changed the DNG,
// LinearRaw DNG and scanner FFF pixel contract, so anchors, content windows,
// rendered state and Capture Profiles from version 14 cannot be reused.
pub const RAW_DECODE_VERSION: i64 = 15;
pub const LAST_USED_CALIBRATION_PROFILE_KEY: &str = "last_used_calibration_profile_id";

/// Development builds intentionally keep the database beside the repository so
/// existing projects continue to open as before. Release builds use the normal
/// per-user data directory and migrate the legacy working-directory files once.
pub fn data_root() -> PathBuf {
    if cfg!(debug_assertions) {
        return PathBuf::from(".");
    }

    #[cfg(target_os = "windows")]
    let root = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    #[cfg(target_os = "macos")]
    let root = std::env::var_os("HOME")
        .map(PathBuf::from)
        .map(|home| home.join("Library").join("Application Support"))
        .unwrap_or_else(|| PathBuf::from("."));
    #[cfg(all(unix, not(target_os = "macos")))]
    let root = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")))
        .unwrap_or_else(|| PathBuf::from("."));

    root.join("NexFilm Engine")
}

pub fn data_file(name: &str) -> PathBuf {
    let root = data_root();
    let target = root.join(name);
    if let Err(error) = std::fs::create_dir_all(&root) {
        eprintln!(
            "[Persistence] failed to create data directory {}: {error}",
            root.display()
        );
    }
    if !cfg!(debug_assertions) && !target.exists() {
        let legacy = Path::new(name);
        if legacy.exists() {
            if let Err(error) = std::fs::copy(legacy, &target) {
                eprintln!(
                    "[Persistence] failed to migrate {} to {}: {error}",
                    legacy.display(),
                    target.display()
                );
            }
        }
    }
    target
}

pub fn database_path() -> PathBuf {
    data_file(DATABASE_PATH)
}

pub fn open_connection() -> rusqlite::Result<Connection> {
    let path = database_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
                error.kind(),
                format!("failed to create {}: {error}", parent.display()),
            )))
        })?;
    }
    let connection = Connection::open(path)?;
    configure_connection(&connection)?;
    Ok(connection)
}

pub fn configure_connection(connection: &Connection) -> rusqlite::Result<()> {
    // Set the busy handler before asking SQLite to switch/confirm journal mode.
    // Concurrent startup, imports, and thumbnail saves can otherwise fail while
    // another connection briefly holds the schema or WAL lock.
    connection.busy_timeout(std::time::Duration::from_secs(5))?;
    connection.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA foreign_keys=ON;
         PRAGMA wal_autocheckpoint=1000;",
    )?;
    Ok(())
}

pub fn init_schema(connection: &Connection) -> rusqlite::Result<()> {
    configure_connection(connection)?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS user_cameras (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL UNIQUE
        )",
        [],
    )?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS user_films (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL UNIQUE
        )",
        [],
    )?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS image_states (
            frame_id TEXT NOT NULL PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
            roll_id TEXT NOT NULL,
            file_path TEXT NOT NULL,
            source_path TEXT NOT NULL DEFAULT '',
            film_polarity TEXT NOT NULL DEFAULT 'negative',
            inversion_enabled INTEGER NOT NULL DEFAULT 0,
            source_region TEXT,
            dust_spots TEXT NOT NULL DEFAULT '[]',
            thumbnail_base64 TEXT,
            embedded_thumb_base64 TEXT,
            rendered_thumb_base64 TEXT,
            params TEXT,
            geom TEXT,
            base_color TEXT,
            pipeline_state TEXT NOT NULL DEFAULT '{}',
            math_version INTEGER NOT NULL DEFAULT 3,
            raw_decode_version INTEGER NOT NULL DEFAULT 6,
            updated_at INTEGER NOT NULL DEFAULT 0
        )",
        [],
    )?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS rolls (
            roll_id TEXT PRIMARY KEY,
            date TEXT NOT NULL,
            roll_format TEXT NOT NULL,
            film_stock TEXT NOT NULL,
            camera TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            image_paths TEXT NOT NULL,
            frame_ids TEXT NOT NULL DEFAULT '[]',
            film_polarity TEXT NOT NULL DEFAULT 'negative',
            density_anchors TEXT NOT NULL DEFAULT '{}',
            scanner_profile_id TEXT,
            sort_order INTEGER NOT NULL,
            updated_at INTEGER NOT NULL DEFAULT 0
        )",
        [],
    )?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS app_metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )",
        [],
    )?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS calibration_profiles (
            profile_id TEXT PRIMARY KEY,
            schema_version INTEGER NOT NULL,
            name TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            camera TEXT NOT NULL DEFAULT '',
            light_source TEXT NOT NULL DEFAULT '',
            lens TEXT NOT NULL DEFAULT '',
            calibration_level TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            payload TEXT NOT NULL DEFAULT '{}'
        )",
        [],
    )?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS calibration_references (
            reference_id TEXT PRIMARY KEY,
            profile_id TEXT NOT NULL,
            reference_kind TEXT NOT NULL,
            file_path TEXT NOT NULL,
            file_name TEXT NOT NULL,
            file_size INTEGER NOT NULL DEFAULT 0,
            modified_at INTEGER,
            added_at INTEGER NOT NULL,
            FOREIGN KEY (profile_id) REFERENCES calibration_profiles(profile_id) ON DELETE CASCADE
        )",
        [],
    )?;
    connection.execute(
        "CREATE INDEX IF NOT EXISTS calibration_references_profile_idx
         ON calibration_references(profile_id, added_at, reference_id)",
        [],
    )?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS calibration_sessions (
            session_id TEXT PRIMARY KEY,
            profile_id TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            validation_status TEXT NOT NULL,
            payload TEXT NOT NULL,
            FOREIGN KEY (profile_id) REFERENCES calibration_profiles(profile_id) ON DELETE CASCADE
        )",
        [],
    )?;
    connection.execute(
        "CREATE TABLE IF NOT EXISTS scanner_profiles (
            profile_id TEXT PRIMARY KEY,
            source_path TEXT NOT NULL DEFAULT '',
            source_digest TEXT NOT NULL,
            payload TEXT NOT NULL,
            updated_at INTEGER NOT NULL DEFAULT 0
        )",
        [],
    )?;

    add_column_if_missing(connection, "embedded_thumb_base64", "TEXT")?;
    add_column_if_missing(connection, "rendered_thumb_base64", "TEXT")?;
    add_column_if_missing(connection, "frame_id", "TEXT")?;
    add_column_if_missing(connection, "math_version", "INTEGER NOT NULL DEFAULT 1")?;
    add_column_if_missing(
        connection,
        "raw_decode_version",
        "INTEGER NOT NULL DEFAULT 1",
    )?;
    add_column_if_missing(connection, "updated_at", "INTEGER NOT NULL DEFAULT 0")?;
    add_column_if_missing(connection, "pipeline_state", "TEXT NOT NULL DEFAULT '{}'")?;
    add_column_if_missing(connection, "source_path", "TEXT")?;
    add_column_if_missing(
        connection,
        "film_polarity",
        "TEXT NOT NULL DEFAULT 'negative'",
    )?;
    add_column_if_missing(
        connection,
        "inversion_enabled",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    add_column_if_missing(connection, "source_region", "TEXT")?;
    add_roll_column_if_missing(connection, "density_anchors", "TEXT NOT NULL DEFAULT '{}'")?;
    add_roll_column_if_missing(connection, "frame_ids", "TEXT NOT NULL DEFAULT '[]'")?;
    add_roll_column_if_missing(
        connection,
        "film_polarity",
        "TEXT NOT NULL DEFAULT 'negative'",
    )?;
    add_roll_column_if_missing(connection, "calibration_profile_id", "TEXT")?;
    add_roll_column_if_missing(connection, "scanner_profile_id", "TEXT")?;
    add_roll_column_if_missing(connection, "notes", "TEXT NOT NULL DEFAULT ''")?;
    add_calibration_profile_column_if_missing(connection, "payload", "TEXT NOT NULL DEFAULT '{}'")?;
    migrate_frame_identity_schema(connection)?;
    migrate_virtual_frame_uniqueness(connection)?;
    backfill_roll_frame_ids(connection)?;
    migrate_legacy_thumbnails(connection)?;
    migrate_raw_decode_settings(connection)?;
    migrate_density_contract(connection)?;
    migrate_retired_density_recipe(connection)?;
    migrate_p11_calibration_contract(connection)?;
    // Added after the table rebuilds above so a pre-Phase-4 database keeps the
    // column when frame identity or virtual-frame constraints are migrated.
    add_column_if_missing(connection, "dust_spots", "TEXT NOT NULL DEFAULT '[]'")?;
    Ok(())
}

fn migrate_p11_calibration_contract(connection: &Connection) -> rusqlite::Result<()> {
    let default_payload = serde_json::to_string(&CalibrationProfilePayload::default())
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    connection.execute(
        "UPDATE calibration_profiles
         SET schema_version = ?1, payload = ?2, calibration_level = ?3, updated_at = ?4
         WHERE schema_version = 1",
        rusqlite::params![
            crate::app_state::CALIBRATION_PROFILE_SCHEMA_VERSION as i64,
            default_payload,
            serialize_enum(&CalibrationLevel::SmartAuto)?,
            now_timestamp(),
        ],
    )?;

    for (table, key_column) in [("rolls", "roll_id"), ("image_states", "rowid")] {
        let column = if table == "rolls" {
            "density_anchors"
        } else {
            "pipeline_state"
        };
        let mut statement =
            connection.prepare(&format!("SELECT {key_column}, {column} FROM {table}"))?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, rusqlite::types::Value>(0)?,
                row.get::<_, String>(1)?,
            ))
        })?;
        let mut normalized = Vec::new();
        for row in rows {
            let (key, original) = row?;
            let value = if table == "rolls" {
                serde_json::from_str::<crate::app_state::DensityAnchors>(&original)
                    .ok()
                    .and_then(|value| serde_json::to_string(&value).ok())
            } else {
                serde_json::from_str::<PipelineState>(&original)
                    .ok()
                    .and_then(|value| serde_json::to_string(&value).ok())
            };
            if let Some(value) = value.filter(|value| value != &original) {
                normalized.push((key, value));
            }
        }
        drop(statement);
        for (key, value) in normalized {
            connection.execute(
                &format!("UPDATE {table} SET {column} = ?1 WHERE {key_column} = ?2"),
                rusqlite::params![value, key],
            )?;
        }
    }
    Ok(())
}

fn image_state_columns(connection: &Connection) -> rusqlite::Result<HashSet<String>> {
    let mut statement = connection.prepare("PRAGMA table_info(image_states)")?;
    let rows = statement.query_map([], |row| row.get::<_, String>(1))?;
    rows.collect()
}

fn roll_columns(connection: &Connection) -> rusqlite::Result<HashSet<String>> {
    let mut statement = connection.prepare("PRAGMA table_info(rolls)")?;
    let rows = statement.query_map([], |row| row.get::<_, String>(1))?;
    rows.collect()
}

fn calibration_profile_columns(connection: &Connection) -> rusqlite::Result<HashSet<String>> {
    let mut statement = connection.prepare("PRAGMA table_info(calibration_profiles)")?;
    let rows = statement.query_map([], |row| row.get::<_, String>(1))?;
    rows.collect()
}

fn add_column_if_missing(
    connection: &Connection,
    name: &str,
    declaration: &str,
) -> rusqlite::Result<()> {
    if image_state_columns(connection)?.contains(name) {
        return Ok(());
    }
    connection.execute(
        &format!("ALTER TABLE image_states ADD COLUMN {name} {declaration}"),
        [],
    )?;
    Ok(())
}

fn add_roll_column_if_missing(
    connection: &Connection,
    name: &str,
    declaration: &str,
) -> rusqlite::Result<()> {
    if roll_columns(connection)?.contains(name) {
        return Ok(());
    }
    connection.execute(
        &format!("ALTER TABLE rolls ADD COLUMN {name} {declaration}"),
        [],
    )?;
    Ok(())
}

fn add_calibration_profile_column_if_missing(
    connection: &Connection,
    name: &str,
    declaration: &str,
) -> rusqlite::Result<()> {
    if calibration_profile_columns(connection)?.contains(name) {
        return Ok(());
    }
    connection.execute(
        &format!("ALTER TABLE calibration_profiles ADD COLUMN {name} {declaration}"),
        [],
    )?;
    Ok(())
}

fn image_state_primary_key_is_frame_id(connection: &Connection) -> rusqlite::Result<bool> {
    let mut statement = connection.prepare("PRAGMA table_info(image_states)")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(1)?, row.get::<_, i64>(5)?))
    })?;
    for row in rows {
        let (name, primary_key_index) = row?;
        if name == "frame_id" && primary_key_index == 1 {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Upgrades the v1.2 `(roll_id, file_path)` key to a stable logical frame id.
///
/// SQLite cannot change a primary key in place, so this rebuilds the table once.
/// The migration deliberately derives the inversion flag from each frame's own
/// persisted density window instead of flipping every historical negative.
fn migrate_frame_identity_schema(connection: &Connection) -> rusqlite::Result<()> {
    if image_state_primary_key_is_frame_id(connection)? {
        let transaction = connection.unchecked_transaction()?;
        transaction.execute(
            "UPDATE image_states
             SET source_path = file_path
             WHERE source_path IS NULL OR trim(source_path) = ''",
            [],
        )?;
        transaction.commit()?;
        return Ok(());
    }

    // The rebuild spans several statements that SQLite cannot roll back at
    // statement granularity once the old table is dropped. Keep the whole
    // copy-and-swap in one transaction so a malformed row or a disk error
    // leaves the user's original image_states table untouched.
    let transaction = connection.unchecked_transaction()?;
    transaction.execute_batch(
        "DROP TABLE IF EXISTS image_states_v13;
         CREATE TABLE image_states_v13 (
            frame_id TEXT NOT NULL PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
            roll_id TEXT NOT NULL,
            file_path TEXT NOT NULL,
            source_path TEXT NOT NULL DEFAULT '',
            film_polarity TEXT NOT NULL DEFAULT 'negative',
            inversion_enabled INTEGER NOT NULL DEFAULT 0,
            source_region TEXT,
            dust_spots TEXT NOT NULL DEFAULT '[]',
            thumbnail_base64 TEXT,
            embedded_thumb_base64 TEXT,
            rendered_thumb_base64 TEXT,
            params TEXT,
            geom TEXT,
            base_color TEXT,
            pipeline_state TEXT NOT NULL DEFAULT '{}',
            math_version INTEGER NOT NULL DEFAULT 3,
            raw_decode_version INTEGER NOT NULL DEFAULT 6,
            updated_at INTEGER NOT NULL DEFAULT 0
         );",
    )?;

    let rows = {
        let mut statement = transaction.prepare(
            "SELECT frame_id, roll_id, file_path, source_path, film_polarity,
                    inversion_enabled, source_region, thumbnail_base64,
                    embedded_thumb_base64, rendered_thumb_base64, params, geom,
                    base_color, pipeline_state, math_version, raw_decode_version,
                    updated_at
             FROM image_states",
        )?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<i64>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<String>>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, Option<String>>(9)?,
                    row.get::<_, Option<String>>(10)?,
                    row.get::<_, Option<String>>(11)?,
                    row.get::<_, Option<String>>(12)?,
                    row.get::<_, Option<String>>(13)?,
                    row.get::<_, i64>(14)?,
                    row.get::<_, i64>(15)?,
                    row.get::<_, i64>(16)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };

    let mut insert = transaction.prepare(
        "INSERT INTO image_states_v13 (
            frame_id, roll_id, file_path, source_path, film_polarity,
            inversion_enabled, source_region, thumbnail_base64,
            embedded_thumb_base64, rendered_thumb_base64, params, geom,
            base_color, pipeline_state, math_version, raw_decode_version,
            updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
    )?;
    for (
        frame_id,
        roll_id,
        file_path,
        source_path,
        film_polarity,
        _old_inversion,
        source_region,
        thumbnail,
        embedded_thumb,
        rendered_thumb,
        params_json,
        geom,
        base_color,
        pipeline_state,
        math_version,
        raw_decode_version,
        updated_at,
    ) in rows
    {
        let mut params = params_json
            .as_deref()
            .and_then(|value| serde_json::from_str::<TuningParams>(value).ok())
            .unwrap_or_default();
        params.film_polarity = film_polarity
            .as_deref()
            .and_then(|value| value.parse::<crate::app_state::FilmPolarity>().ok())
            .unwrap_or(crate::app_state::FilmPolarity::Negative);
        params.inversion_enabled = frame_has_display_endpoints(&params);
        params.source_region = source_region
            .as_deref()
            .and_then(|value| serde_json::from_str(value).ok());
        let serialized_params = serde_json::to_string(&params)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let frame_id = frame_id
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let source_path = source_path
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| file_path.clone());
        insert.execute(rusqlite::params![
            frame_id,
            roll_id,
            file_path,
            source_path,
            params.film_polarity.as_str(),
            i64::from(params.inversion_enabled),
            source_region,
            thumbnail,
            embedded_thumb,
            rendered_thumb,
            serialized_params,
            geom,
            base_color,
            pipeline_state,
            math_version,
            raw_decode_version,
            updated_at,
        ])?;
    }
    drop(insert);

    transaction.execute_batch(
        "DROP TABLE image_states;
         ALTER TABLE image_states_v13 RENAME TO image_states;
         CREATE INDEX IF NOT EXISTS image_states_frame_id_idx ON image_states(frame_id);
         CREATE INDEX IF NOT EXISTS image_states_roll_path_idx ON image_states(roll_id, file_path);",
    )?;
    transaction.commit()?;
    Ok(())
}

fn image_states_has_legacy_path_unique_index(connection: &Connection) -> rusqlite::Result<bool> {
    let mut indexes = connection.prepare("PRAGMA index_list(image_states)")?;
    let index_rows = indexes.query_map([], |row| {
        Ok((row.get::<_, String>(1)?, row.get::<_, i64>(2)?))
    })?;
    for row in index_rows {
        let (index_name, unique) = row?;
        if unique == 0 {
            continue;
        }
        let mut columns = connection.prepare(&format!("PRAGMA index_info('{index_name}')"))?;
        let names = columns
            .query_map([], |row| row.get::<_, String>(2))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if names.len() == 2 && names[0] == "roll_id" && names[1] == "file_path" {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Phase 2 allows multiple logical frames to share one source file. Older
/// databases still carry the `(roll_id, file_path)` UNIQUE index, so the table
/// is rebuilt once without that stale constraint. Frame ids remain the primary
/// key and every other column is copied verbatim.
fn migrate_virtual_frame_uniqueness(connection: &Connection) -> rusqlite::Result<()> {
    if !image_states_has_legacy_path_unique_index(connection)? {
        return Ok(());
    }
    let transaction = connection.unchecked_transaction()?;
    transaction.execute_batch(
        "DROP TABLE IF EXISTS image_states_virtual_v13;
         CREATE TABLE image_states_virtual_v13 (
            frame_id TEXT NOT NULL PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
            roll_id TEXT NOT NULL,
            file_path TEXT NOT NULL,
            source_path TEXT NOT NULL DEFAULT '',
            film_polarity TEXT NOT NULL DEFAULT 'negative',
            inversion_enabled INTEGER NOT NULL DEFAULT 0,
            source_region TEXT,
            dust_spots TEXT NOT NULL DEFAULT '[]',
            thumbnail_base64 TEXT,
            embedded_thumb_base64 TEXT,
            rendered_thumb_base64 TEXT,
            params TEXT,
            geom TEXT,
            base_color TEXT,
            pipeline_state TEXT NOT NULL DEFAULT '{}',
            math_version INTEGER NOT NULL DEFAULT 3,
            raw_decode_version INTEGER NOT NULL DEFAULT 6,
            updated_at INTEGER NOT NULL DEFAULT 0
         );
         INSERT INTO image_states_virtual_v13 (
            frame_id, roll_id, file_path, source_path, film_polarity,
            inversion_enabled, source_region, thumbnail_base64,
            embedded_thumb_base64, rendered_thumb_base64, params, geom,
            base_color, pipeline_state, math_version, raw_decode_version,
            updated_at
         )
         SELECT
            frame_id, roll_id, file_path, source_path, film_polarity,
            inversion_enabled, source_region, thumbnail_base64,
            embedded_thumb_base64, rendered_thumb_base64, params, geom,
            base_color, pipeline_state, math_version, raw_decode_version,
            updated_at
         FROM image_states;
         DROP TABLE image_states;
         ALTER TABLE image_states_virtual_v13 RENAME TO image_states;
         CREATE INDEX IF NOT EXISTS image_states_frame_id_idx ON image_states(frame_id);
         CREATE INDEX IF NOT EXISTS image_states_roll_path_idx ON image_states(roll_id, file_path);",
    )?;
    transaction.commit()?;
    Ok(())
}

fn backfill_roll_frame_ids(connection: &Connection) -> rusqlite::Result<()> {
    let rolls = {
        let mut statement =
            connection.prepare("SELECT roll_id, image_paths, frame_ids FROM rolls")?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };
    for (roll_id, image_paths_json, frame_ids_json) in rolls {
        let image_paths: Vec<String> = serde_json::from_str(&image_paths_json).unwrap_or_default();
        let existing_frame_ids: Vec<String> =
            serde_json::from_str(&frame_ids_json).unwrap_or_default();
        if !existing_frame_ids.is_empty() {
            // Phase 2 rolls can repeat one source path across several virtual
            // frames, so a path-driven backfill would collapse or duplicate
            // their ids. An existing ordered id list is authoritative.
            continue;
        }
        let mut frame_ids = Vec::with_capacity(image_paths.len());
        for path in &image_paths {
            let path_key = crate::app_state::normalize_frame_path(path);
            let frame_id = connection
                .query_row(
                    "SELECT frame_id FROM image_states
                     WHERE roll_id = ?1
                       AND (file_path = ?2 OR lower(replace(file_path, '\\', '/')) = ?3)
                     ORDER BY updated_at DESC LIMIT 1",
                    rusqlite::params![roll_id, path, path_key],
                    |row| row.get::<_, String>(0),
                )
                .optional()?;
            if let Some(frame_id) = frame_id {
                frame_ids.push(frame_id);
            }
        }
        if frame_ids.is_empty() {
            frame_ids = existing_frame_ids;
        }
        if frame_ids != serde_json::from_str::<Vec<String>>(&frame_ids_json).unwrap_or_default() {
            connection.execute(
                "UPDATE rolls SET frame_ids = ?1 WHERE roll_id = ?2",
                rusqlite::params![
                    serde_json::to_string(&frame_ids).map_err(|error| {
                        rusqlite::Error::ToSqlConversionFailure(Box::new(error))
                    })?,
                    roll_id
                ],
            )?;
        }
    }
    Ok(())
}

fn migrate_legacy_thumbnails(connection: &Connection) -> rusqlite::Result<()> {
    let mut statement = connection.prepare(
        "SELECT rowid, thumbnail_base64, params, geom, base_color,
                embedded_thumb_base64, rendered_thumb_base64
         FROM image_states",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<String>>(4)?,
            row.get::<_, Option<String>>(5)?,
            row.get::<_, Option<String>>(6)?,
        ))
    })?;

    let mut migrations = Vec::new();
    for row in rows {
        let (row_id, legacy, params, geom, base_color, embedded, rendered) = row?;
        let Some(legacy) = legacy.filter(|value| !value.is_empty()) else {
            continue;
        };
        let edited = params
            .as_deref()
            .and_then(|value| serde_json::from_str::<TuningParams>(value).ok())
            .is_some_and(|value| {
                // The frame-identity migration writes the explicit inversion
                // switch into every old row. That system field alone must not
                // make an otherwise untouched legacy frame look edited.
                let mut normalized = value;
                normalized.film_polarity = crate::app_state::FilmPolarity::Negative;
                normalized.inversion_enabled = true;
                normalized.source_region = None;
                normalized != TuningParams::default()
            })
            || geom
                .as_deref()
                .and_then(|value| serde_json::from_str::<GeometryState>(value).ok())
                .is_some_and(|value| value != GeometryState::default())
            || base_color
                .as_deref()
                .and_then(|value| serde_json::from_str::<BaseColor>(value).ok())
                .is_some_and(|value| value != BaseColor::default());

        migrations.push((
            row_id,
            embedded
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| legacy.clone()),
            if rendered.as_deref().is_some_and(|value| !value.is_empty()) {
                rendered
            } else if edited {
                Some(legacy)
            } else {
                None
            },
        ));
    }
    drop(statement);

    for (row_id, embedded, rendered) in migrations {
        connection.execute(
            "UPDATE image_states
             SET embedded_thumb_base64 = ?1,
                 rendered_thumb_base64 = ?2
             WHERE rowid = ?3",
            rusqlite::params![embedded, rendered, row_id],
        )?;
    }
    Ok(())
}

fn migrate_raw_decode_settings(connection: &Connection) -> rusqlite::Result<()> {
    let mut statement = connection.prepare("SELECT rowid, params FROM image_states")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?))
    })?;
    let mut migrations = Vec::new();
    for row in rows {
        let (row_id, Some(original)) = row? else {
            continue;
        };
        let Ok(mut params) = serde_json::from_str::<TuningParams>(&original) else {
            continue;
        };
        params.raw_decode.working_colorspace =
            crate::color_science::DENSITY_CAPTURE_WORKING_SPACE.to_string();
        let normalized = serde_json::to_string(&params)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        if normalized != original {
            migrations.push((row_id, normalized));
        }
    }
    drop(statement);

    for (row_id, params) in migrations {
        connection.execute(
            "UPDATE image_states
             SET params = ?1, updated_at = ?2
             WHERE rowid = ?3",
            rusqlite::params![params, now_timestamp(), row_id],
        )?;
    }
    Ok(())
}

/// Version 3 measures density in a fixed linear-sRGB capture domain and keeps
/// the final positive as a display-referred sRGB signal. Base estimates and
/// rendered thumbnails generated under the previous contract cannot be reused
/// safely, so force an explicit Auto Invert while preserving user tuning and
/// geometry edits.
fn migrate_density_contract(connection: &Connection) -> rusqlite::Result<()> {
    let mut statement = connection.prepare(
        "SELECT rowid, math_version, raw_decode_version, params, pipeline_state
         FROM image_states
         WHERE math_version < ?1 OR raw_decode_version < ?2",
    )?;
    let rows = statement.query_map(
        rusqlite::params![LEGACY_MATH_VERSION, RAW_DECODE_VERSION],
        |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        },
    )?;
    let row_ids = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    drop(statement);

    let default_base = serde_json::to_string(&BaseColor::default())
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    for (row_id, _, _, params_json, pipeline_state_json) in row_ids {
        let mut params = params_json
            .as_deref()
            .and_then(|json| serde_json::from_str::<TuningParams>(json).ok())
            .unwrap_or_default();
        let mut state = pipeline_state_json
            .as_deref()
            .and_then(|json| serde_json::from_str::<PipelineState>(json).ok())
            .unwrap_or_default();
        if state.contract != ProcessingContract::LegacyV1 {
            // Old endpoints were measured on the previous decode generation.
            // Keeping only the manual colour/geometry edits forces the frame
            // back to the undeveloped state without discarding the user's work.
            let default_density = crate::app_state::DensityParams::default();
            params.density.d_min = default_density.d_min;
            params.density.d_max = default_density.d_max;
            params.inversion_enabled = false;
            state.content_range = None;
            state.render_mapping = Default::default();
            state.processing_report.base_source = "unresolved".to_string();
            state.processing_report.base_confidence = "low".to_string();
        }
        let inversion_enabled = i64::from(params.inversion_enabled);
        let params = serde_json::to_string(&params)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let pipeline_state = serde_json::to_string(&state)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        connection.execute(
            "UPDATE image_states
             SET base_color = ?1,
                 rendered_thumb_base64 = NULL,
                 thumbnail_base64 = COALESCE(embedded_thumb_base64, thumbnail_base64),
                 math_version = ?2,
                 raw_decode_version = ?3,
                 params = ?4,
                 pipeline_state = ?5,
                 inversion_enabled = ?6,
                 updated_at = ?7
             WHERE rowid = ?8",
            rusqlite::params![
                default_base,
                math_version_for_contract(state.contract),
                RAW_DECODE_VERSION,
                params,
                pipeline_state,
                inversion_enabled,
                now_timestamp(),
                row_id
            ],
        )?;
    }
    Ok(())
}

pub fn math_version_for_contract(contract: ProcessingContract) -> i64 {
    match contract {
        ProcessingContract::LegacyV1 => LEGACY_MATH_VERSION,
        _ => MATH_VERSION,
    }
}

/// The previous release routed scanner-produced inputs onto the retired v1.0.2
/// density recipe by tagging them `legacy_linear_srgb` and measuring their film
/// base in that domain. A frame's input class now selects only its input domain,
/// so every record that still carries the retired marker has to be moved onto the
/// shared density maths once.
///
/// The rewrite is idempotent: it only matches rows that still carry the marker,
/// keeps projects persisted as LegacyV1 exactly as they are, and clears every
/// cache derived from the old domain (base colour, the measured frame base and
/// highlight fraction, the resolver key, and the rendered thumbnail) so the next
/// analysis starts fresh instead of reusing endpoints measured on the wrong
/// source.
fn migrate_retired_density_recipe(connection: &Connection) -> rusqlite::Result<()> {
    let mut statement =
        connection.prepare("SELECT rowid, roll_id, file_path, pipeline_state FROM image_states")?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    let mut migrations = Vec::new();
    for row in rows {
        let (row_id, _file_path, original) = row?;
        let Ok(mut state) = serde_json::from_str::<PipelineState>(&original) else {
            // An unreadable row is left alone: the loader reports the parse
            // failure, and silently rewriting it would hide the corruption.
            continue;
        };
        if state.contract == ProcessingContract::LegacyV1 {
            continue;
        }
        if state.processing_report.analysis_data_domain != "legacy_linear_srgb" {
            continue;
        }
        state.processing_report.analysis_data_domain = "linear_prophoto_estimate".to_string();
        if state.processing_report.base_source == "compatibility_base" {
            state.processing_report.base_source = "unresolved".to_string();
            state.processing_report.base_confidence = "low".to_string();
        }
        if !state
            .processing_report
            .fallback_reasons
            .iter()
            .any(|reason| reason == "retired_density_recipe_migrated")
        {
            state
                .processing_report
                .fallback_reasons
                .push("retired_density_recipe_migrated".to_string());
        }
        state.processing_report.fallback_reason = "retired_density_recipe_migrated".to_string();
        let normalized = serde_json::to_string(&state)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        migrations.push((row_id, normalized));
    }
    drop(statement);

    if migrations.is_empty() {
        return Ok(());
    }
    let default_base = serde_json::to_string(&BaseColor::default())
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    for (row_id, pipeline_state) in &migrations {
        connection.execute(
            "UPDATE image_states
             SET pipeline_state = ?1,
                 base_color = ?2,
                 rendered_thumb_base64 = NULL,
                 updated_at = ?3
             WHERE rowid = ?4",
            rusqlite::params![pipeline_state, default_base, now_timestamp(), row_id],
        )?;
    }
    eprintln!(
        "[Pipeline Migration] moved {} frame(s) off the retired v1.0.2 density recipe onto the shared density maths; base colour, frame base/highlight and rendered thumbnails cleared for re-analysis",
        migrations.len()
    );
    Ok(())
}

pub fn now_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or_default()
}

pub fn row_exists(
    connection: &Connection,
    roll_id: &str,
    file_path: &str,
) -> rusqlite::Result<bool> {
    connection
        .query_row(
            "SELECT 1 FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
            rusqlite::params![roll_id, file_path],
            |_| Ok(true),
        )
        .optional()
        .map(|value| value.unwrap_or(false))
}

pub fn relocate_image_state(
    connection: &Connection,
    roll_id: &str,
    old_path: &str,
    new_path: &str,
) -> rusqlite::Result<usize> {
    connection.execute(
        "UPDATE image_states SET file_path = ?1, source_path = ?1, updated_at = ?2
         WHERE roll_id = ?3 AND file_path = ?4",
        rusqlite::params![new_path, now_timestamp(), roll_id, old_path],
    )
}

pub fn relocate_image_state_by_normalized_path(
    connection: &Connection,
    roll_id: &str,
    old_path: &str,
    new_path: &str,
) -> rusqlite::Result<usize> {
    let stored_paths: Vec<(String, i64)> = {
        let mut statement = connection
            .prepare("SELECT file_path, updated_at FROM image_states WHERE roll_id = ?1")?;
        let rows = statement.query_map([roll_id], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let normalized_old = crate::app_state::normalize_frame_path(old_path);
    let actual_path = stored_paths
        .iter()
        .find(|(stored, _)| stored == old_path)
        .or_else(|| {
            stored_paths
                .iter()
                .filter(|(stored, _)| {
                    crate::app_state::normalize_frame_path(stored) == normalized_old
                })
                .max_by_key(|(_, updated_at)| *updated_at)
        })
        .map(|(stored, _)| stored.as_str());
    let Some(actual_path) = actual_path else {
        return Ok(0);
    };
    connection.execute(
        "UPDATE image_states SET file_path = ?1, source_path = ?1, updated_at = ?2
         WHERE roll_id = ?3 AND file_path = ?4",
        rusqlite::params![new_path, now_timestamp(), roll_id, actual_path],
    )
}

fn insert_roll(connection: &Connection, roll: &Roll, sort_order: usize) -> rusqlite::Result<()> {
    let image_paths = serde_json::to_string(&roll.image_paths)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    let frame_ids = serde_json::to_string(&roll.frame_ids)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    let density_anchors = serde_json::to_string(&roll.density_anchors)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    connection.execute(
        "INSERT INTO rolls (
             roll_id, date, roll_format, film_stock, camera, notes,
             image_paths, frame_ids, film_polarity, density_anchors,
             calibration_profile_id, scanner_profile_id, sort_order, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        rusqlite::params![
            roll.roll_id,
            roll.date,
            roll.format,
            roll.film_stock,
            roll.camera,
            roll.notes,
            image_paths,
            frame_ids,
            roll.film_polarity.as_str(),
            density_anchors,
            roll.calibration_profile_id,
            roll.scanner_profile_id,
            sort_order as i64,
            now_timestamp(),
        ],
    )?;
    Ok(())
}

fn replace_rolls(connection: &Connection, rolls: &[Roll]) -> rusqlite::Result<()> {
    connection.execute("DELETE FROM rolls", [])?;
    for (index, roll) in rolls.iter().enumerate() {
        insert_roll(connection, roll, index)?;
    }
    Ok(())
}

pub fn save_rolls(connection: &mut Connection, rolls: &[Roll]) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    replace_rolls(&transaction, rolls)?;
    transaction.commit()
}

pub fn save_rolls_and_pipeline_states(
    connection: &mut Connection,
    rolls: &[Roll],
    pipeline_states: &[(String, String, String, PipelineState)],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    replace_rolls(&transaction, rolls)?;
    for (frame_id, _roll_id, _file_path, pipeline_state) in pipeline_states {
        let serialized = serde_json::to_string(pipeline_state)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        transaction.execute(
            "UPDATE image_states
             SET pipeline_state = ?1, math_version = ?2, updated_at = ?3
             WHERE frame_id = ?4",
            rusqlite::params![
                serialized,
                math_version_for_contract(pipeline_state.contract),
                now_timestamp(),
                frame_id,
            ],
        )?;
    }
    transaction.commit()
}

/// Persist a roll's resolved pipeline state and invalidate rendered thumbnails
/// when the mapping itself changes (for example after density-anchor edits).
/// The embedded import preview remains available as the undeveloped fallback.
pub fn save_rolls_and_pipeline_states_reset_thumbnails(
    connection: &mut Connection,
    rolls: &[Roll],
    pipeline_states: &[(String, String, String, PipelineState)],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    replace_rolls(&transaction, rolls)?;
    for (frame_id, _roll_id, _file_path, pipeline_state) in pipeline_states {
        let serialized = serde_json::to_string(pipeline_state)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        transaction.execute(
            "UPDATE image_states
             SET pipeline_state = ?1, rendered_thumb_base64 = NULL,
                 thumbnail_base64 = embedded_thumb_base64, math_version = ?2,
                 updated_at = ?3
             WHERE frame_id = ?4",
            rusqlite::params![
                serialized,
                math_version_for_contract(pipeline_state.contract),
                now_timestamp(),
                frame_id,
            ],
        )?;
    }
    transaction.commit()
}

pub fn load_rolls(connection: &Connection) -> rusqlite::Result<Vec<Roll>> {
    let mut statement = connection.prepare(
        "SELECT roll_id, date, roll_format, film_stock, camera, notes, image_paths, frame_ids,
                film_polarity, density_anchors, calibration_profile_id, scanner_profile_id
         FROM rolls ORDER BY sort_order, roll_id",
    )?;
    let rows = statement.query_map([], |row| {
        let image_paths_json: String = row.get(6)?;
        let image_paths = serde_json::from_str(&image_paths_json).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                6,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?;
        let frame_ids_json: String = row.get(7)?;
        let frame_ids = serde_json::from_str(&frame_ids_json).unwrap_or_default();
        let film_polarity = row
            .get::<_, String>(8)?
            .parse()
            .unwrap_or(crate::app_state::FilmPolarity::Negative);
        let density_anchors_json: String = row.get(9)?;
        let density_anchors = serde_json::from_str(&density_anchors_json).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                9,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?;
        Ok(Roll {
            roll_id: row.get(0)?,
            date: row.get(1)?,
            format: row.get(2)?,
            film_stock: row.get(3)?,
            camera: row.get(4)?,
            notes: row.get(5)?,
            image_paths,
            frame_ids,
            film_polarity,
            density_anchors,
            calibration_profile_id: row.get(10)?,
            scanner_profile_id: row.get(11)?,
        })
    })?;
    rows.collect()
}

fn serialize_enum<T: serde::Serialize>(value: &T) -> rusqlite::Result<String> {
    serde_json::to_string(value)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))
}

fn deserialize_enum<T: serde::de::DeserializeOwned>(
    column: usize,
    value: String,
) -> rusqlite::Result<T> {
    serde_json::from_str(&value).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            column,
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })
}

fn insert_calibration_reference(
    connection: &Connection,
    profile_id: &str,
    reference: &CalibrationReference,
) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO calibration_references (
             reference_id, profile_id, reference_kind, file_path, file_name,
             file_size, modified_at, added_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        rusqlite::params![
            reference.reference_id,
            profile_id,
            serialize_enum(&reference.kind)?,
            reference.file_path,
            reference.file_name,
            reference.file_size as i64,
            reference.modified_at,
            reference.added_at,
        ],
    )?;
    Ok(())
}

pub fn save_calibration_profile(
    connection: &mut Connection,
    profile: &CalibrationConfigProfile,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    upsert_calibration_profile(&transaction, profile)?;
    transaction.commit()
}

fn upsert_calibration_profile(
    connection: &Connection,
    profile: &CalibrationConfigProfile,
) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO calibration_profiles (
             profile_id, schema_version, name, created_at, updated_at, camera,
             light_source, lens, calibration_level, notes, payload
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(profile_id) DO UPDATE SET
             schema_version = excluded.schema_version,
             name = excluded.name,
             updated_at = excluded.updated_at,
             camera = excluded.camera,
             light_source = excluded.light_source,
             lens = excluded.lens,
             calibration_level = excluded.calibration_level,
             notes = excluded.notes,
             payload = excluded.payload",
        rusqlite::params![
            profile.profile_id,
            profile.schema_version as i64,
            profile.name,
            profile.created_at,
            profile.updated_at,
            profile.camera,
            profile.light_source,
            profile.lens,
            serialize_enum(&profile.calibration_level)?,
            profile.notes,
            serde_json::to_string(&profile.payload)
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?,
        ],
    )?;
    connection.execute(
        "DELETE FROM calibration_references WHERE profile_id = ?1",
        rusqlite::params![profile.profile_id],
    )?;
    for reference in &profile.references {
        insert_calibration_reference(connection, &profile.profile_id, reference)?;
    }
    Ok(())
}

/// Save a Profile and re-sign its backend-issued calibration session in one
/// transaction. Editing the Capture Separation fit changes the payload digest;
/// leaving the old session behind would make the Profile look tampered on the
/// next load.
pub fn save_calibration_profile_and_refresh_session(
    connection: &mut Connection,
    profile: &CalibrationConfigProfile,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    upsert_calibration_profile(&transaction, profile)?;
    if let Some(session_id) = profile.payload.calibration_session_id.as_deref() {
        let payload = serde_json::to_string(&profile.payload)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        transaction.execute(
            "UPDATE calibration_sessions SET payload = ?1
             WHERE session_id = ?2 AND profile_id = ?3",
            rusqlite::params![payload, session_id, profile.profile_id],
        )?;
    }
    transaction.commit()
}

pub fn save_calibration_session(
    connection: &Connection,
    session_id: &str,
    profile_id: &str,
    created_at: i64,
    validation_status: &str,
    payload: &CalibrationProfilePayload,
) -> rusqlite::Result<()> {
    let payload = serde_json::to_string(payload)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    connection.execute(
        "INSERT INTO calibration_sessions (
             session_id, profile_id, created_at, validation_status, payload
         ) VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![
            session_id,
            profile_id,
            created_at,
            validation_status,
            payload
        ],
    )?;
    Ok(())
}

/// Atomically replaces a Profile and records the validating Session. This is
/// used after a calibration run so a digest-bearing Profile can never be left
/// without its matching passed Session (or vice versa).
pub fn save_calibration_profile_and_session(
    connection: &mut Connection,
    profile: &CalibrationConfigProfile,
    session_id: &str,
    created_at: i64,
    validation_status: &str,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    transaction.execute(
        "INSERT INTO calibration_profiles (
             profile_id, schema_version, name, created_at, updated_at, camera,
             light_source, lens, calibration_level, notes, payload
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(profile_id) DO UPDATE SET
             schema_version = excluded.schema_version,
             name = excluded.name,
             updated_at = excluded.updated_at,
             camera = excluded.camera,
             light_source = excluded.light_source,
             lens = excluded.lens,
             calibration_level = excluded.calibration_level,
             notes = excluded.notes,
             payload = excluded.payload",
        rusqlite::params![
            profile.profile_id,
            profile.schema_version as i64,
            profile.name,
            profile.created_at,
            profile.updated_at,
            profile.camera,
            profile.light_source,
            profile.lens,
            serialize_enum(&profile.calibration_level)?,
            profile.notes,
            serde_json::to_string(&profile.payload)
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?,
        ],
    )?;
    transaction.execute(
        "DELETE FROM calibration_references WHERE profile_id = ?1",
        rusqlite::params![profile.profile_id],
    )?;
    for reference in &profile.references {
        insert_calibration_reference(&transaction, &profile.profile_id, reference)?;
    }
    let session_payload = serde_json::to_string(&profile.payload)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    transaction.execute(
        "INSERT INTO calibration_sessions (
             session_id, profile_id, created_at, validation_status, payload
         ) VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![
            session_id,
            profile.profile_id,
            created_at,
            validation_status,
            session_payload,
        ],
    )?;
    transaction.commit()
}

pub fn save_scanner_profile(
    connection: &mut Connection,
    record: &ScannerProfileRecord,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    let profile = record.profile.clone();
    if profile.profile_id.trim().is_empty() {
        return Err(rusqlite::Error::ToSqlConversionFailure(Box::new(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "scanner profile id missing",
            ),
        )));
    }
    let payload = serde_json::to_string(&profile)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    transaction.execute(
        "INSERT INTO scanner_profiles (profile_id, source_path, source_digest, payload, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(profile_id) DO UPDATE SET source_path=excluded.source_path,
         source_digest=excluded.source_digest, payload=excluded.payload, updated_at=excluded.updated_at",
        rusqlite::params![profile.profile_id, record.source_path, record.source_digest, payload, now_timestamp()],
    )?;
    transaction.commit()
}

pub fn load_scanner_profiles(
    connection: &Connection,
) -> rusqlite::Result<Vec<ScannerProfileRecord>> {
    let mut statement = connection.prepare(
        "SELECT profile_id, source_path, source_digest, payload FROM scanner_profiles ORDER BY updated_at DESC, profile_id",
    )?;
    let rows = statement.query_map([], |row| {
        let profile_id: String = row.get(0)?;
        let source_path: String = row.get(1)?;
        let source_digest: String = row.get(2)?;
        let mut profile: ScannerInputProfile = serde_json::from_str(&row.get::<_, String>(3)?)
            .map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    3,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?;
        profile.profile_id = profile_id;
        Ok(ScannerProfileRecord {
            profile,
            source_digest,
            source_path,
        })
    })?;
    rows.collect()
}

pub fn calibration_session_matches(
    connection: &Connection,
    session_id: &str,
    profile_id: &str,
    payload_digest: &str,
) -> rusqlite::Result<bool> {
    let payload = connection
        .query_row(
            "SELECT payload FROM calibration_sessions
             WHERE session_id = ?1 AND profile_id = ?2 AND validation_status = 'passed'",
            rusqlite::params![session_id, profile_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    Ok(payload
        .and_then(|payload| serde_json::from_str::<CalibrationProfilePayload>(&payload).ok())
        .is_some_and(|payload| {
            payload.payload_digest == payload_digest
                && payload.canonical_digest().ok().as_deref() == Some(payload_digest)
                && payload.capture_is_verified(RAW_DECODE_VERSION)
        }))
}

fn load_calibration_references(
    connection: &Connection,
    profile_id: &str,
) -> rusqlite::Result<Vec<CalibrationReference>> {
    let mut statement = connection.prepare(
        "SELECT reference_id, reference_kind, file_path, file_name, file_size, modified_at, added_at
         FROM calibration_references WHERE profile_id = ?1 ORDER BY added_at, reference_id",
    )?;
    let rows = statement.query_map(rusqlite::params![profile_id], |row| {
        let kind = deserialize_enum::<CalibrationReferenceKind>(1, row.get(1)?)
            .unwrap_or(CalibrationReferenceKind::Unknown);
        let file_size: i64 = row.get(4)?;
        Ok(CalibrationReference {
            reference_id: row.get(0)?,
            kind,
            file_path: row.get(2)?,
            file_name: row.get(3)?,
            file_size: file_size.max(0) as u64,
            modified_at: row.get(5)?,
            added_at: row.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn load_calibration_profiles(
    connection: &Connection,
) -> rusqlite::Result<Vec<CalibrationConfigProfile>> {
    let mut statement = connection.prepare(
        "SELECT profile_id, schema_version, name, created_at, updated_at, camera,
                light_source, lens, calibration_level, notes, payload
         FROM calibration_profiles ORDER BY updated_at DESC, name, profile_id",
    )?;
    let rows = statement.query_map([], |row| {
        let schema_version: i64 = row.get(1)?;
        let calibration_level = deserialize_enum::<CalibrationLevel>(8, row.get(8)?)
            .unwrap_or(CalibrationLevel::SmartAuto);
        let schema_version = if calibration_level == CalibrationLevel::SmartAuto {
            // A literal Smart Auto row is valid. An invalid level is detected
            // below from its serialized spelling so it can be isolated rather
            // than failing the entire Profile library.
            let raw_level: String = row.get(8)?;
            if raw_level == "\"smart_auto\"" {
                schema_version.max(0) as u32
            } else if serde_json::from_str::<CalibrationLevel>(&raw_level).is_err() {
                u32::MAX
            } else {
                schema_version.max(0) as u32
            }
        } else {
            schema_version.max(0) as u32
        };
        let raw_payload: String = row.get(10)?;
        let payload = serde_json::from_str::<CalibrationProfilePayload>(&raw_payload)
            .unwrap_or_else(|_| {
                let mut payload = CalibrationProfilePayload::default();
                payload.payload_version = u32::MAX;
                payload
            });
        Ok(CalibrationConfigProfile {
            profile_id: row.get(0)?,
            schema_version,
            name: row.get(2)?,
            created_at: row.get(3)?,
            updated_at: row.get(4)?,
            camera: row.get(5)?,
            light_source: row.get(6)?,
            lens: row.get(7)?,
            calibration_level,
            notes: row.get(9)?,
            references: Vec::new(),
            payload,
        })
    })?;
    let mut profiles = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    drop(statement);
    for profile in &mut profiles {
        profile.references = load_calibration_references(connection, &profile.profile_id)?;
    }
    Ok(profiles)
}

pub fn delete_calibration_profile(
    connection: &Connection,
    profile_id: &str,
) -> rusqlite::Result<bool> {
    let deleted = connection.execute(
        "DELETE FROM calibration_profiles WHERE profile_id = ?1",
        rusqlite::params![profile_id],
    )? > 0;
    if deleted {
        connection.execute(
            "UPDATE app_metadata SET value = '' WHERE key = ?1 AND value = ?2",
            rusqlite::params![LAST_USED_CALIBRATION_PROFILE_KEY, profile_id],
        )?;
    }
    Ok(deleted)
}

pub fn get_last_used_calibration_profile(
    connection: &Connection,
) -> rusqlite::Result<Option<String>> {
    let value = connection
        .query_row(
            "SELECT value FROM app_metadata WHERE key = ?1",
            rusqlite::params![LAST_USED_CALIBRATION_PROFILE_KEY],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    Ok(value.filter(|value| !value.is_empty()))
}

pub fn get_app_metadata(connection: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    connection
        .query_row(
            "SELECT value FROM app_metadata WHERE key = ?1",
            rusqlite::params![key],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map(|value| value.filter(|value| !value.is_empty()))
}

pub fn set_app_metadata(connection: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO app_metadata (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![key, value],
    )?;
    Ok(())
}

fn set_last_used_calibration_profile(
    connection: &Connection,
    profile_id: Option<&str>,
) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO app_metadata (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![LAST_USED_CALIBRATION_PROFILE_KEY, profile_id.unwrap_or("")],
    )?;
    Ok(())
}

pub fn save_rolls_and_last_used_calibration_profile(
    connection: &mut Connection,
    rolls: &[Roll],
    profile_id: Option<&str>,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    replace_rolls(&transaction, rolls)?;
    set_last_used_calibration_profile(&transaction, profile_id)?;
    transaction.commit()
}

pub fn save_rolls_profile_selection_and_pipeline_states(
    connection: &mut Connection,
    rolls: &[Roll],
    profile_id: Option<&str>,
    pipeline_states: &[(String, String, String, PipelineState)],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    replace_rolls(&transaction, rolls)?;
    set_last_used_calibration_profile(&transaction, profile_id)?;
    for (frame_id, _roll_id, _file_path, pipeline_state) in pipeline_states {
        let serialized = serde_json::to_string(pipeline_state)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        transaction.execute(
            "UPDATE image_states
             SET pipeline_state = ?1, math_version = ?2, updated_at = ?3
             WHERE frame_id = ?4",
            rusqlite::params![
                serialized,
                math_version_for_contract(pipeline_state.contract),
                now_timestamp(),
                frame_id,
            ],
        )?;
    }
    transaction.commit()
}

pub fn migrate_legacy_rolls_if_empty(
    connection: &mut Connection,
    legacy_rolls: &[Roll],
) -> rusqlite::Result<bool> {
    if rolls_json_mirror_is_migrated(connection)? {
        return Ok(false);
    }

    let transaction = connection.transaction()?;
    let count: i64 = transaction.query_row("SELECT COUNT(*) FROM rolls", [], |row| row.get(0))?;
    let migrated = count == 0 && !legacy_rolls.is_empty();
    if migrated {
        replace_rolls(&transaction, legacy_rolls)?;
    }
    transaction.execute(
        "INSERT INTO app_metadata (key, value) VALUES ('rolls_json_migrated', '1')",
        [],
    )?;
    transaction.commit()?;
    Ok(migrated)
}

pub fn rolls_json_mirror_is_migrated(connection: &Connection) -> rusqlite::Result<bool> {
    connection
        .query_row(
            "SELECT 1 FROM app_metadata WHERE key = 'rolls_json_migrated'",
            [],
            |_| Ok(true),
        )
        .optional()
        .map(|value| value.unwrap_or(false))
}

pub fn delete_rolls_and_states(
    connection: &mut Connection,
    roll_ids: &[String],
    remaining_rolls: &[Roll],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    for roll_id in roll_ids {
        transaction.execute(
            "DELETE FROM image_states WHERE roll_id = ?1",
            rusqlite::params![roll_id],
        )?;
    }
    replace_rolls(&transaction, remaining_rolls)?;
    transaction.commit()
}

pub fn delete_images_and_update_rolls(
    connection: &mut Connection,
    images: &[(String, String)],
    updated_rolls: &[Roll],
) -> rusqlite::Result<usize> {
    let transaction = connection.transaction()?;
    let mut removed_states = 0;
    let mut stored_paths_by_roll: HashMap<String, Vec<String>> = HashMap::new();
    for (roll_id, file_path) in images {
        if !stored_paths_by_roll.contains_key(roll_id) {
            let mut statement =
                transaction.prepare("SELECT file_path FROM image_states WHERE roll_id = ?1")?;
            let paths = statement
                .query_map([roll_id], |row| row.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            stored_paths_by_roll.insert(roll_id.clone(), paths);
        }
        let normalized = crate::app_state::normalize_frame_path(file_path);
        let matching = stored_paths_by_roll
            .get(roll_id)
            .into_iter()
            .flatten()
            .filter(|stored| crate::app_state::normalize_frame_path(stored) == normalized)
            .cloned()
            .collect::<Vec<_>>();
        for stored in matching {
            removed_states += transaction.execute(
                "DELETE FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                rusqlite::params![roll_id, stored],
            )?;
        }
    }
    replace_rolls(&transaction, updated_rolls)?;
    transaction.commit()?;
    Ok(removed_states)
}

pub fn save_virtual_frames_and_rolls(
    connection: &mut Connection,
    frames: &[crate::app_state::FilmItem],
    updated_rolls: &[Roll],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    for item in frames {
        let params = serde_json::to_string(&item.params)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let geom = serde_json::to_string(&item.geom)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let base_color = serde_json::to_string(&item.base_color)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let pipeline_state = serde_json::to_string(&item.pipeline_state)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let source_region = item
            .params
            .source_region
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let dust_spots = serde_json::to_string(&item.params.dust_spots)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        transaction.execute(
            "INSERT INTO image_states (
                frame_id, roll_id, file_path, source_path, film_polarity,
                inversion_enabled, source_region, dust_spots, thumbnail_base64,
                embedded_thumb_base64, rendered_thumb_base64, params, geom,
                base_color, pipeline_state, math_version, raw_decode_version,
                updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
             ON CONFLICT(frame_id) DO UPDATE SET
                roll_id=excluded.roll_id,
                file_path=excluded.file_path,
                source_path=excluded.source_path,
                film_polarity=excluded.film_polarity,
                inversion_enabled=excluded.inversion_enabled,
                source_region=excluded.source_region,
                dust_spots=excluded.dust_spots,
                thumbnail_base64=excluded.thumbnail_base64,
                embedded_thumb_base64=excluded.embedded_thumb_base64,
                rendered_thumb_base64=excluded.rendered_thumb_base64,
                params=excluded.params,
                geom=excluded.geom,
                base_color=excluded.base_color,
                pipeline_state=excluded.pipeline_state,
                math_version=excluded.math_version,
                raw_decode_version=excluded.raw_decode_version,
                updated_at=excluded.updated_at",
            rusqlite::params![
                item.id,
                item.roll_id,
                item.file_path,
                item.file_path,
                item.params.film_polarity.as_str(),
                i64::from(item.params.inversion_enabled),
                source_region,
                dust_spots,
                item.preferred_thumbnail(),
                item.embedded_thumbnail_base64,
                item.rendered_thumbnail_base64,
                params,
                geom,
                base_color,
                pipeline_state,
                math_version_for_contract(item.pipeline_state.contract),
                RAW_DECODE_VERSION,
                now_timestamp(),
            ],
        )?;
    }
    replace_rolls(&transaction, updated_rolls)?;
    transaction.commit()
}

pub fn replace_virtual_frames_and_rolls(
    connection: &mut Connection,
    remove_frame_ids: &[String],
    frames: &[crate::app_state::FilmItem],
    updated_rolls: &[Roll],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    for frame_id in remove_frame_ids {
        transaction.execute(
            "DELETE FROM image_states WHERE frame_id = ?1",
            rusqlite::params![frame_id],
        )?;
    }
    for item in frames {
        let params = serde_json::to_string(&item.params)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let geom = serde_json::to_string(&item.geom)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let base_color = serde_json::to_string(&item.base_color)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let pipeline_state = serde_json::to_string(&item.pipeline_state)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let source_region = item
            .params
            .source_region
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let dust_spots = serde_json::to_string(&item.params.dust_spots)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        transaction.execute(
            "INSERT INTO image_states (
                frame_id, roll_id, file_path, source_path, film_polarity,
                inversion_enabled, source_region, dust_spots, thumbnail_base64,
                embedded_thumb_base64, rendered_thumb_base64, params, geom,
                base_color, pipeline_state, math_version, raw_decode_version,
                updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
             ON CONFLICT(frame_id) DO UPDATE SET
                roll_id=excluded.roll_id,
                file_path=excluded.file_path,
                source_path=excluded.source_path,
                film_polarity=excluded.film_polarity,
                inversion_enabled=excluded.inversion_enabled,
                source_region=excluded.source_region,
                dust_spots=excluded.dust_spots,
                thumbnail_base64=excluded.thumbnail_base64,
                embedded_thumb_base64=excluded.embedded_thumb_base64,
                rendered_thumb_base64=excluded.rendered_thumb_base64,
                params=excluded.params,
                geom=excluded.geom,
                base_color=excluded.base_color,
                pipeline_state=excluded.pipeline_state,
                math_version=excluded.math_version,
                raw_decode_version=excluded.raw_decode_version,
                updated_at=excluded.updated_at",
            rusqlite::params![
                item.id,
                item.roll_id,
                item.file_path,
                item.file_path,
                item.params.film_polarity.as_str(),
                i64::from(item.params.inversion_enabled),
                source_region,
                dust_spots,
                item.preferred_thumbnail(),
                item.embedded_thumbnail_base64,
                item.rendered_thumbnail_base64,
                params,
                geom,
                base_color,
                pipeline_state,
                math_version_for_contract(item.pipeline_state.contract),
                RAW_DECODE_VERSION,
                now_timestamp(),
            ],
        )?;
    }
    replace_rolls(&transaction, updated_rolls)?;
    transaction.commit()
}

pub fn delete_frame_ids_and_update_rolls(
    connection: &mut Connection,
    frame_ids: &[String],
    updated_rolls: &[Roll],
) -> rusqlite::Result<usize> {
    let transaction = connection.transaction()?;
    let mut removed = 0usize;
    for frame_id in frame_ids {
        removed += transaction.execute(
            "DELETE FROM image_states WHERE frame_id = ?1",
            rusqlite::params![frame_id],
        )?;
    }
    replace_rolls(&transaction, updated_rolls)?;
    transaction.commit()?;
    Ok(removed)
}

pub fn relocate_roll_image(
    connection: &mut Connection,
    roll_id: &str,
    old_path: &str,
    new_path: &str,
    updated_rolls: &[Roll],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    let updated = relocate_image_state(&transaction, roll_id, old_path, new_path)?;
    if updated == 0 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    replace_rolls(&transaction, updated_rolls)?;
    transaction.commit()
}

/// Rebinds persisted frame rows and the Roll snapshot in one transaction.
///
/// `image_states` is keyed by `(roll_id, file_path)`, so a direct sequence of
/// updates fails when paths are swapped or renamed across each other. Every
/// row is therefore moved to a unique temporary path first and only then to its
/// final path. Rows missing from the database (archive frames that were never
/// opened in Develop) are left absent; the Roll snapshot still records their
/// new paths.
pub fn relocate_roll_paths(
    connection: &mut Connection,
    roll_id: &str,
    mappings: &[(String, String)],
    updated_rolls: &[Roll],
) -> rusqlite::Result<usize> {
    let transaction = connection.transaction()?;
    let timestamp = now_timestamp();
    let stored_paths: Vec<(String, i64)> = {
        let mut statement = transaction
            .prepare("SELECT file_path, updated_at FROM image_states WHERE roll_id = ?1")?;
        let rows = statement.query_map([roll_id], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut staged = Vec::with_capacity(mappings.len());
    for (old_path, new_path) in mappings {
        let normalized_old = crate::app_state::normalize_frame_path(old_path);
        let actual_path = stored_paths
            .iter()
            .find(|(stored, _)| stored == old_path)
            .or_else(|| {
                stored_paths
                    .iter()
                    .filter(|(stored, _)| {
                        crate::app_state::normalize_frame_path(stored) == normalized_old
                    })
                    .max_by_key(|(_, updated_at)| *updated_at)
            })
            .map(|(stored, _)| stored.as_str());
        let Some(actual_path) = actual_path else {
            continue;
        };
        let sentinel = format!("__nexfilm_reloc_{}__", uuid::Uuid::new_v4());
        let updated = transaction.execute(
            "UPDATE image_states SET file_path = ?1, source_path = ?1, updated_at = ?2
             WHERE roll_id = ?3 AND file_path = ?4",
            rusqlite::params![sentinel, timestamp, roll_id, actual_path],
        )?;
        if updated > 0 {
            staged.push((sentinel, new_path.as_str()));
        }
    }

    let mut relocated_rows = 0;
    for (sentinel, new_path) in staged {
        relocated_rows += transaction.execute(
            "UPDATE image_states SET file_path = ?1, source_path = ?1, updated_at = ?2
             WHERE roll_id = ?3 AND file_path = ?4",
            rusqlite::params![new_path, timestamp, roll_id, sentinel],
        )?;
    }
    replace_rolls(&transaction, updated_rolls)?;
    transaction.commit()?;
    Ok(relocated_rows)
}

pub fn write_rolls_compatibility_mirror(rolls: &[Roll]) -> Result<(), String> {
    write_rolls_compatibility_mirror_to(&data_file("rolls.json"), rolls)
}

fn write_rolls_compatibility_mirror_to(path: &Path, rolls: &[Roll]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(rolls)
        .map_err(|error| format!("Failed to serialize rolls: {error}"))?;
    write_file_atomically(path, json.as_bytes())
        .map_err(|error| format!("Failed to update rolls.json compatibility mirror: {error}"))
}

fn unique_temporary_suffix() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("{}.{}", std::process::id(), nanos)
}

fn write_file_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let _write_guard = ATOMIC_FILE_WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)?;
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy())
        .unwrap_or_else(|| "rolls.json".into());
    let temporary = parent.join(format!(".{file_name}.{}.tmp", unique_temporary_suffix()));

    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        replace_file_atomically(&temporary, path)
    })();

    if result.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    result
}

#[cfg(windows)]
fn replace_file_atomically(source: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;

    #[link(name = "Kernel32")]
    extern "system" {
        fn MoveFileExW(
            existing_file_name: *const u16,
            new_file_name: *const u16,
            flags: u32,
        ) -> i32;
    }

    let source = source
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let target = target
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let moved = unsafe {
        MoveFileExW(
            source.as_ptr(),
            target.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if moved == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn replace_file_atomically(source: &Path, target: &Path) -> std::io::Result<()> {
    std::fs::rename(source, target)
}

pub const DATABASE_BACKUP_PREFIX: &str = "nexfilm_user-pre-v";
const DATABASE_BACKUP_RETENTION: usize = 5;

/// Create a standalone SQLite snapshot before the updater replaces the app.
/// `VACUUM INTO` includes committed WAL pages and does not depend on the
/// source database's `-wal` or `-shm` files after this returns.
pub fn create_database_backup(backup_dir: &Path, target_version: &str) -> Result<PathBuf, String> {
    let connection = open_connection()
        .map_err(|error| format!("Failed to open the state database for backup: {error}"))?;
    let timestamp: String = connection
        .query_row(
            "SELECT strftime('%Y%m%d-%H%M%S', 'now', 'localtime')",
            [],
            |row| row.get(0),
        )
        .map_err(|error| format!("Failed to create the backup timestamp: {error}"))?;
    create_database_backup_at(&connection, backup_dir, target_version, &timestamp)
}

fn create_database_backup_at(
    connection: &Connection,
    backup_dir: &Path,
    target_version: &str,
    timestamp: &str,
) -> Result<PathBuf, String> {
    std::fs::create_dir_all(backup_dir)
        .map_err(|error| format!("Failed to create {}: {error}", backup_dir.display()))?;
    let safe_version: String = target_version
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_') {
                character
            } else {
                '_'
            }
        })
        .collect();
    let stem = format!("{DATABASE_BACKUP_PREFIX}{safe_version}-{timestamp}");
    let mut backup_path = backup_dir.join(format!("{stem}.db"));
    let mut suffix = 1;
    while backup_path.exists() {
        backup_path = backup_dir.join(format!("{stem}-{suffix}.db"));
        suffix += 1;
    }
    connection
        .execute(
            "VACUUM INTO ?1",
            rusqlite::params![backup_path.to_string_lossy()],
        )
        .map_err(|error| {
            format!(
                "Failed to back up the state database to {}: {error}",
                backup_path.display()
            )
        })?;
    prune_database_backups(backup_dir);
    Ok(backup_path)
}

fn prune_database_backups(backup_dir: &Path) {
    let Ok(entries) = std::fs::read_dir(backup_dir) else {
        return;
    };
    let mut backups = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_name()?.to_string_lossy();
            if !path.is_file()
                || !name.starts_with(DATABASE_BACKUP_PREFIX)
                || !name.ends_with(".db")
            {
                return None;
            }
            let modified = entry
                .metadata()
                .and_then(|metadata| metadata.modified())
                .unwrap_or(UNIX_EPOCH);
            Some((modified, name.into_owned(), path))
        })
        .collect::<Vec<_>>();
    backups.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| right.1.cmp(&left.1)));
    for (_, _, path) in backups.into_iter().skip(DATABASE_BACKUP_RETENTION) {
        if let Err(error) = std::fs::remove_file(&path) {
            eprintln!(
                "[Updater] failed to prune old database backup {}: {error}",
                path.display()
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose, Engine as _};
    use sha2::{Digest, Sha256};

    fn verified_session_payload() -> CalibrationProfilePayload {
        let mask_bytes = [0u8];
        let mut payload = CalibrationProfilePayload {
            issuer: crate::app_state::CalibrationPayloadIssuer::BackendCalibrationSession,
            calibration_session_id: Some("session-test".to_string()),
            hardware_fingerprint: "hardware-test".to_string(),
            raw_decode_version: Some(RAW_DECODE_VERSION),
            libraw_version: "libraw 0.22-test".to_string(),
            reference_frames: vec![
                crate::app_state::CalibrationReferenceSummary {
                    reference_id: "dark".to_string(),
                    kind: CalibrationReferenceKind::DarkFrame,
                    content_digest: "dark-content".to_string(),
                    raw_metadata_digest: "dark-metadata".to_string(),
                },
                crate::app_state::CalibrationReferenceSummary {
                    reference_id: "open".to_string(),
                    kind: CalibrationReferenceKind::OpenGate,
                    content_digest: "open-content".to_string(),
                    raw_metadata_digest: "open-metadata".to_string(),
                },
            ],
            capture_parameters: Some(crate::app_state::CaptureCalibrationParameters {
                correction_algorithm: crate::app_state::CAPTURE_CORRECTION_ALGORITHM_VERSION
                    .to_string(),
                demosaic_algorithm: crate::app_state::CAPTURE_DEMOSAIC_ALGORITHM_VERSION
                    .to_string(),
                epsilon: 1.0e-6,
                light_source_id: "light-test".to_string(),
                geometry_fingerprint: "geometry-test".to_string(),
            }),
            quality_mask: Some(crate::app_state::CalibrationQualityMaskSummary {
                total_samples: 1,
                valid_samples: 1,
                mask_artifact_digest: format!("{:x}", Sha256::digest(mask_bytes)),
                ..Default::default()
            }),
            mask_artifact: Some(crate::app_state::CalibrationQualityMaskArtifact {
                encoding: "invalid_bitset_le_v1".to_string(),
                sample_count: 1,
                data_base64: general_purpose::STANDARD.encode(mask_bytes),
            }),
            valid_range: Some(crate::app_state::CalibrationValidRange {
                minimum_transmission: [1.0e-6; 3],
                maximum_transmission: [1.0 + 1.0e-6; 3],
            }),
            capabilities: vec![crate::app_state::CalibrationCapability::CaptureCorrected],
            validation_report: Some(crate::app_state::CalibrationValidationReport {
                status: crate::app_state::CalibrationValidationStatus::Passed,
                checked_at: Some(1),
                checks: vec!["synthetic".to_string()],
                warnings: Vec::new(),
            }),
            ..Default::default()
        };
        payload.payload_digest = payload.canonical_digest().unwrap();
        payload
    }

    #[test]
    fn migrates_legacy_thumbnails_without_marking_unedited_frames_rendered() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute(
                "CREATE TABLE image_states (
                    roll_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    thumbnail_base64 TEXT,
                    params TEXT,
                    geom TEXT,
                    base_color TEXT,
                    PRIMARY KEY (roll_id, file_path)
                )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO image_states VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params![
                    "roll-a",
                    "unedited.dng",
                    "orange",
                    serde_json::to_string(&TuningParams::default()).unwrap(),
                    serde_json::to_string(&GeometryState::default()).unwrap(),
                    serde_json::to_string(&BaseColor::default()).unwrap(),
                ],
            )
            .unwrap();
        let mut edited_params = TuningParams::default();
        edited_params.exposure.exposure = 0.5;
        connection
            .execute(
                "INSERT INTO image_states VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params![
                    "roll-a",
                    "edited.dng",
                    "positive",
                    serde_json::to_string(&edited_params).unwrap(),
                    serde_json::to_string(&GeometryState::default()).unwrap(),
                    serde_json::to_string(&BaseColor::default()).unwrap(),
                ],
            )
            .unwrap();

        init_schema(&connection).unwrap();
        init_schema(&connection).unwrap();

        let unedited: (String, Option<String>) = connection
            .query_row(
                "SELECT embedded_thumb_base64, rendered_thumb_base64
                 FROM image_states WHERE file_path = 'unedited.dng'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        let edited: (String, Option<String>) = connection
            .query_row(
                "SELECT embedded_thumb_base64, rendered_thumb_base64
                 FROM image_states WHERE file_path = 'edited.dng'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();

        assert_eq!(unedited, ("orange".to_string(), None));
        assert_eq!(
            edited,
            ("positive".to_string(), Some("positive".to_string()))
        );
    }

    #[test]
    fn removes_unsupported_camera_profiles_and_normalizes_working_spaces() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let mut legacy_params = serde_json::to_value(TuningParams::default()).unwrap();
        legacy_params["dcp_profile"] = serde_json::Value::String("camera.dcp".to_string());
        legacy_params["working_colorspace"] =
            serde_json::Value::String("not-a-colour-space".to_string());
        connection
            .execute(
                "INSERT INTO image_states (roll_id, file_path, params)
                 VALUES ('roll-a', 'legacy.dng', ?1)",
                rusqlite::params![legacy_params.to_string()],
            )
            .unwrap();

        init_schema(&connection).unwrap();

        let (params, decode_version): (String, i64) = connection
            .query_row(
                "SELECT params, raw_decode_version FROM image_states
                 WHERE roll_id = 'roll-a' AND file_path = 'legacy.dng'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        let params: serde_json::Value = serde_json::from_str(&params).unwrap();
        assert_eq!(params["working_colorspace"], "linear-srgb");
        assert!(params.get("dcp_profile").is_none());
        assert_eq!(decode_version, RAW_DECODE_VERSION);
    }

    #[test]
    fn density_contract_migration_preserves_edits_but_requires_new_auto_invert() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let mut params = TuningParams::default();
        params.exposure.exposure = 0.375;
        let analyzed_base = BaseColor {
            base_r: 60_000,
            base_g: 50_000,
            base_b: 40_000,
        };
        connection
            .execute(
                "INSERT INTO image_states (
                    roll_id, file_path, rendered_thumb_base64, params, geom,
                    base_color, math_version, raw_decode_version
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 2, 4)",
                rusqlite::params![
                    "roll-a",
                    "old-contract.dng",
                    "stale-positive",
                    serde_json::to_string(&params).unwrap(),
                    serde_json::to_string(&GeometryState::default()).unwrap(),
                    serde_json::to_string(&analyzed_base).unwrap(),
                ],
            )
            .unwrap();

        init_schema(&connection).unwrap();

        let (stored_params, stored_base, rendered, math_version, raw_version): (
            String,
            String,
            Option<String>,
            i64,
            i64,
        ) = connection
            .query_row(
                "SELECT params, base_color, rendered_thumb_base64,
                        math_version, raw_decode_version
                 FROM image_states WHERE file_path = 'old-contract.dng'",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .unwrap();
        let stored_params: TuningParams = serde_json::from_str(&stored_params).unwrap();
        let stored_base: BaseColor = serde_json::from_str(&stored_base).unwrap();
        assert_eq!(stored_params.exposure.exposure, 0.375);
        assert_eq!(stored_base, BaseColor::default());
        assert_eq!(rendered, None);
        assert_eq!(math_version, LEGACY_MATH_VERSION);
        assert_eq!(raw_version, RAW_DECODE_VERSION);
    }

    #[test]
    fn decode_version_bump_clears_modern_density_cache_but_keeps_manual_edits() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();

        let mut params = TuningParams::default();
        params.exposure.exposure = 0.375;
        params.density.d_min = [0.21, 0.22, 0.23];
        params.density.d_max = [1.71, 1.72, 1.73];
        params.density.d_min_offset = 0.04;
        params.density.d_max_offset = -0.06;
        params.density.gamma = 1.8;
        let mut geom = GeometryState::default();
        geom.crop_rect.x = 0.2;
        geom.crop_rect.width = 0.75;

        let mut state = PipelineState::smart_auto();
        state.content_range = Some(crate::app_state::ContentRange {
            low: [0.3, 0.4, 0.5],
            high: [1.2, 1.3, 1.4],
            source_scope: crate::app_state::ContentRangeScope::FilmArea,
            percentile_method: "legacy".to_string(),
        });
        state.render_mapping.mode = crate::app_state::RenderMode::RollAnchored;
        state.render_mapping.density_low = [0.15, 0.25, 0.35];
        state.render_mapping.density_high = [1.35, 1.45, 1.55];
        state.processing_report.base_source = "content_estimate".to_string();
        state.processing_report.base_confidence = "0.900".to_string();
        let analyzed_base = BaseColor {
            base_r: 60_000,
            base_g: 50_000,
            base_b: 40_000,
        };

        connection
            .execute(
                "INSERT INTO image_states (
                    roll_id, file_path, thumbnail_base64, embedded_thumb_base64,
                    rendered_thumb_base64, params, geom, base_color, pipeline_state,
                    math_version, raw_decode_version
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                rusqlite::params![
                    "roll-a",
                    "modern.tif",
                    "stale-positive",
                    "undeveloped-preview",
                    "stale-rendered-positive",
                    serde_json::to_string(&params).unwrap(),
                    serde_json::to_string(&geom).unwrap(),
                    serde_json::to_string(&analyzed_base).unwrap(),
                    serde_json::to_string(&state).unwrap(),
                    MATH_VERSION,
                    RAW_DECODE_VERSION - 1,
                ],
            )
            .unwrap();

        init_schema(&connection).unwrap();

        let (params, geom, base, state, thumbnail, rendered, math_version, raw_version): (
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            i64,
            i64,
        ) = connection
            .query_row(
                "SELECT params, geom, base_color, pipeline_state, thumbnail_base64,
                        rendered_thumb_base64, math_version, raw_decode_version
                 FROM image_states WHERE file_path = 'modern.tif'",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                    ))
                },
            )
            .unwrap();
        let params: TuningParams = serde_json::from_str(&params).unwrap();
        let geom: GeometryState = serde_json::from_str(&geom).unwrap();
        let base: BaseColor = serde_json::from_str(&base).unwrap();
        let state: PipelineState = serde_json::from_str(&state).unwrap();

        assert_eq!(params.exposure.exposure, 0.375);
        assert_eq!(geom.crop_rect.x, 0.2);
        let default_density = crate::app_state::DensityParams::default();
        assert_eq!(params.density.d_min, default_density.d_min);
        assert_eq!(params.density.d_max, default_density.d_max);
        assert_eq!(params.density.d_min_offset, 0.04);
        assert_eq!(params.density.d_max_offset, -0.06);
        assert_eq!(params.density.gamma, 1.8);
        assert_eq!(base, BaseColor::default());
        assert_eq!(state.contract, ProcessingContract::SmartAutoProPhotoV11);
        assert_eq!(state.content_range, None);
        assert_eq!(
            state.render_mapping,
            crate::app_state::RenderMapping::default()
        );
        assert_eq!(state.processing_report.base_source, "unresolved");
        assert_eq!(state.processing_report.base_confidence, "low");
        assert_eq!(thumbnail.as_deref(), Some("undeveloped-preview"));
        assert_eq!(rendered, None);
        assert_eq!(math_version, MATH_VERSION);
        assert_eq!(raw_version, RAW_DECODE_VERSION);
    }

    #[test]
    fn retired_density_recipe_migration_moves_every_tagged_frame_onto_the_shared_maths() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let analyzed_base = BaseColor {
            base_r: 60_000,
            base_g: 50_000,
            base_b: 40_000,
        };
        // Every frame the previous release tagged with the retired recipe moves
        // onto the shared density maths, whether it came from a scanner or from
        // a camera: the input class no longer selects the density maths.
        let mut retired_scan_state = PipelineState::smart_auto();
        retired_scan_state.processing_report.analysis_data_domain =
            "legacy_linear_srgb".to_string();
        retired_scan_state.processing_report.base_source = "compatibility_base".to_string();
        retired_scan_state.processing_report.base_confidence = "high".to_string();
        let mut retired_camera_state = PipelineState::smart_auto();
        retired_camera_state.processing_report.analysis_data_domain =
            "legacy_linear_srgb".to_string();
        retired_camera_state.processing_report.base_source = "compatibility_base".to_string();
        // A frame already on the shared estimate keeps its caches.
        let mut settled_state = PipelineState::smart_auto();
        settled_state.processing_report.analysis_data_domain =
            "linear_prophoto_estimate".to_string();
        settled_state.processing_report.base_source = "content_estimate".to_string();
        settled_state.processing_report.base_confidence = "0.500".to_string();
        let mut legacy_project_state = PipelineState::smart_auto();
        legacy_project_state.contract = ProcessingContract::LegacyV1;
        legacy_project_state.processing_report.analysis_data_domain =
            "legacy_linear_srgb".to_string();

        for (file_path, state) in [
            ("scan.tif", &retired_scan_state),
            ("frame.NEF", &retired_camera_state),
            ("settled.tif", &settled_state),
            ("legacy-project.dng", &legacy_project_state),
        ] {
            connection
                .execute(
                    "INSERT INTO image_states (
                        roll_id, file_path, rendered_thumb_base64, params, geom, base_color,
                        pipeline_state, math_version, raw_decode_version
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    rusqlite::params![
                        "LOOSE_DEFAULT",
                        file_path,
                        "stale-positive",
                        serde_json::to_string(&TuningParams::default()).unwrap(),
                        serde_json::to_string(&GeometryState::default()).unwrap(),
                        serde_json::to_string(&analyzed_base).unwrap(),
                        serde_json::to_string(state).unwrap(),
                        math_version_for_contract(state.contract),
                        RAW_DECODE_VERSION,
                    ],
                )
                .unwrap();
        }

        migrate_retired_density_recipe(&connection).unwrap();

        let read = |file_path: &str| -> (String, Option<String>, String) {
            connection
                .query_row(
                    "SELECT pipeline_state, rendered_thumb_base64, base_color
                     FROM image_states WHERE file_path = ?1",
                    [file_path],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .unwrap()
        };

        let (migrated, migrated_thumb, migrated_base) = read("scan.tif");
        let migrated_state: PipelineState = serde_json::from_str(&migrated).unwrap();
        assert_eq!(
            migrated_state.processing_report.analysis_data_domain,
            "linear_prophoto_estimate"
        );
        // The compatibility base was measured in the old domain and must not be
        // reused as if it were a ProPhoto estimate.
        assert_eq!(migrated_state.processing_report.base_source, "unresolved");
        assert_eq!(migrated_state.processing_report.base_confidence, "low");
        assert_eq!(
            migrated_state.processing_report.fallback_reason,
            "retired_density_recipe_migrated"
        );
        assert!(migrated_state
            .processing_report
            .fallback_reasons
            .iter()
            .any(|reason| reason == "retired_density_recipe_migrated"));
        assert_eq!(migrated_thumb, None);
        let migrated_base: BaseColor = serde_json::from_str(&migrated_base).unwrap();
        assert_eq!(migrated_base, BaseColor::default());

        // Camera RAW tagged by the retired routing moves the same way, so a
        // provenance guess can no longer split one density maths into two.
        let (raw_migrated, raw_thumb, raw_base) = read("frame.NEF");
        let raw_migrated: PipelineState = serde_json::from_str(&raw_migrated).unwrap();
        assert_eq!(
            raw_migrated.processing_report.analysis_data_domain,
            "linear_prophoto_estimate"
        );
        assert_eq!(raw_migrated.processing_report.base_source, "unresolved");
        assert_eq!(raw_thumb, None);
        let raw_base: BaseColor = serde_json::from_str(&raw_base).unwrap();
        assert_eq!(raw_base, BaseColor::default());

        // A frame that already sits on the shared recipe keeps its caches.
        let (settled, settled_thumb, _) = read("settled.tif");
        let settled: PipelineState = serde_json::from_str(&settled).unwrap();
        assert_eq!(
            settled.processing_report.analysis_data_domain,
            "linear_prophoto_estimate"
        );
        assert_eq!(settled_thumb.as_deref(), Some("stale-positive"));

        // A project persisted as LegacyV1 keeps its contract, domain, analyzed
        // base, and rendered thumbnail exactly as they were.
        let (untouched, untouched_thumb, untouched_base) = read("legacy-project.dng");
        let untouched_state: PipelineState = serde_json::from_str(&untouched).unwrap();
        assert_eq!(untouched_state.contract, ProcessingContract::LegacyV1);
        assert_eq!(
            untouched_state.processing_report.analysis_data_domain,
            "legacy_linear_srgb"
        );
        assert_eq!(untouched_thumb.as_deref(), Some("stale-positive"));
        let untouched_base: BaseColor = serde_json::from_str(&untouched_base).unwrap();
        assert_eq!(untouched_base, analyzed_base);

        // Re-running the migration must not touch anything again.
        let before = read("scan.tif");
        migrate_retired_density_recipe(&connection).unwrap();
        let after = read("scan.tif");
        assert_eq!(before.0, after.0);
        assert_eq!(before.1, after.1);
        assert_eq!(before.2, after.2);
    }

    #[test]
    fn relocating_a_file_preserves_its_persisted_state() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        connection
            .execute(
                "INSERT INTO image_states (
                    roll_id, file_path, embedded_thumb_base64, params, geom, base_color
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params![
                    "roll-a",
                    "missing.dng",
                    "thumb",
                    serde_json::to_string(&TuningParams::default()).unwrap(),
                    serde_json::to_string(&GeometryState::default()).unwrap(),
                    serde_json::to_string(&BaseColor::default()).unwrap(),
                ],
            )
            .unwrap();

        assert_eq!(
            relocate_image_state(&connection, "roll-a", "missing.dng", "found.dng").unwrap(),
            1
        );
        assert!(!row_exists(&connection, "roll-a", "missing.dng").unwrap());
        assert!(row_exists(&connection, "roll-a", "found.dng").unwrap());
    }

    #[test]
    fn normalized_relocation_updates_a_loose_state_and_supports_case_only_changes() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        connection
            .execute(
                "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                rusqlite::params!["LOOSE_DEFAULT", "C:\\Scans\\FRAME.DNG"],
            )
            .unwrap();

        assert_eq!(
            relocate_image_state_by_normalized_path(
                &connection,
                "LOOSE_DEFAULT",
                "c:\\scans\\frame.dng",
                "C:\\Scans\\frame.dng",
            )
            .unwrap(),
            1
        );
        assert!(!row_exists(&connection, "LOOSE_DEFAULT", "C:\\Scans\\FRAME.DNG").unwrap());
        assert!(row_exists(&connection, "LOOSE_DEFAULT", "C:\\Scans\\frame.dng").unwrap());
    }

    fn sample_roll(id: &str, paths: &[&str]) -> Roll {
        Roll {
            roll_id: id.to_string(),
            date: "2026-07-22".to_string(),
            format: "135".to_string(),
            film_stock: "Test Film".to_string(),
            camera: "Test Camera".to_string(),
            notes: "Roll note".to_string(),
            image_paths: paths.iter().map(|path| path.to_string()).collect(),
            frame_ids: Vec::new(),
            film_polarity: crate::app_state::FilmPolarity::Negative,
            density_anchors: Default::default(),
            calibration_profile_id: None,
            scanner_profile_id: None,
        }
    }

    #[test]
    fn density_anchor_mapping_reset_clears_rendered_thumbnails() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let roll = sample_roll("roll-a", &["frame.dng"]);
        save_rolls(&mut connection, std::slice::from_ref(&roll)).unwrap();
        connection
            .execute(
                "INSERT INTO image_states
                 (frame_id, roll_id, file_path, thumbnail_base64, embedded_thumb_base64, rendered_thumb_base64)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params![
                    "frame-1",
                    "roll-a",
                    "frame.dng",
                    "positive",
                    "negative",
                    "positive"
                ],
            )
            .unwrap();

        save_rolls_and_pipeline_states_reset_thumbnails(
            &mut connection,
            std::slice::from_ref(&roll),
            &[(
                "frame-1".to_string(),
                "roll-a".to_string(),
                "frame.dng".to_string(),
                PipelineState::default(),
            )],
        )
        .unwrap();

        let thumbnails: (String, Option<String>) = connection
            .query_row(
                "SELECT thumbnail_base64, rendered_thumb_base64
                 FROM image_states WHERE roll_id = 'roll-a' AND file_path = 'frame.dng'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(thumbnails, ("negative".to_string(), None));
    }

    #[test]
    fn pipeline_updates_are_scoped_by_frame_id_for_shared_sources() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let roll = sample_roll("roll-a", &["strip.tif", "strip.tif"]);
        save_rolls(&mut connection, std::slice::from_ref(&roll)).unwrap();
        for (frame_id, exposure) in [("frame-1", 0.0f32), ("frame-2", 0.0f32)] {
            let mut params = TuningParams::default();
            params.exposure.exposure = exposure;
            connection
                .execute(
                    "INSERT INTO image_states (frame_id, roll_id, file_path, params)
                     VALUES (?1, ?2, ?3, ?4)",
                    rusqlite::params![
                        frame_id,
                        "roll-a",
                        "strip.tif",
                        serde_json::to_string(&params).unwrap()
                    ],
                )
                .unwrap();
        }
        let mut first = PipelineState::default();
        first.processing_report.render_route = "first-only".to_string();

        save_rolls_and_pipeline_states(
            &mut connection,
            std::slice::from_ref(&roll),
            &[(
                "frame-1".to_string(),
                "roll-a".to_string(),
                "strip.tif".to_string(),
                first.clone(),
            )],
        )
        .unwrap();

        let routes: Vec<String> = connection
            .prepare("SELECT pipeline_state FROM image_states WHERE roll_id = 'roll-a' ORDER BY frame_id")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(|row| {
                let state: PipelineState = serde_json::from_str(&row.unwrap()).unwrap();
                state.processing_report.render_route
            })
            .collect();
        assert_eq!(routes[0], "first-only");
        assert_ne!(routes[1], "first-only");
    }

    fn sample_calibration_profile(id: &str) -> CalibrationConfigProfile {
        CalibrationConfigProfile {
            profile_id: id.to_string(),
            schema_version: crate::app_state::CALIBRATION_PROFILE_SCHEMA_VERSION,
            name: "Fixed Copy Stand".to_string(),
            created_at: 10,
            updated_at: 20,
            camera: "Test Camera".to_string(),
            light_source: "Test Light".to_string(),
            lens: "Test Lens".to_string(),
            calibration_level: CalibrationLevel::Calibrated,
            notes: "Reference set".to_string(),
            references: vec![CalibrationReference {
                reference_id: "ref-dark".to_string(),
                kind: CalibrationReferenceKind::DarkFrame,
                file_path: "dark.dng".to_string(),
                file_name: "dark.dng".to_string(),
                file_size: 1024,
                modified_at: Some(15),
                added_at: 12,
            }],
            payload: CalibrationProfilePayload::default(),
        }
    }

    #[test]
    fn legacy_roll_schema_adds_a_nullable_profile_binding() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE rolls (
                    roll_id TEXT PRIMARY KEY,
                    date TEXT NOT NULL,
                    roll_format TEXT NOT NULL,
                    film_stock TEXT NOT NULL,
                    camera TEXT NOT NULL,
                    image_paths TEXT NOT NULL,
                    density_anchors TEXT NOT NULL DEFAULT '{}',
                    sort_order INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL DEFAULT 0
                 );
                 INSERT INTO rolls VALUES (
                    'legacy-roll', '', '135', '', '', '[]', '{}', 0, 0
                 );",
            )
            .unwrap();

        init_schema(&connection).unwrap();

        let rolls = load_rolls(&connection).unwrap();
        assert_eq!(rolls.len(), 1);
        assert_eq!(rolls[0].roll_id, "legacy-roll");
        assert_eq!(rolls[0].calibration_profile_id, None);
    }

    #[test]
    fn calibration_profile_and_references_round_trip() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let profile = sample_calibration_profile("profile-a");

        save_calibration_profile(&mut connection, &profile).unwrap();

        assert_eq!(
            load_calibration_profiles(&connection).unwrap(),
            vec![profile]
        );
    }

    #[test]
    fn calibration_session_round_trip_and_tamper_invalidation() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let profile = sample_calibration_profile("session-profile");
        save_calibration_profile(&mut connection, &profile).unwrap();
        let payload = verified_session_payload();
        save_calibration_session(
            &connection,
            "session-test",
            &profile.profile_id,
            1,
            "passed",
            &payload,
        )
        .unwrap();
        assert!(calibration_session_matches(
            &connection,
            "session-test",
            &profile.profile_id,
            &payload.payload_digest
        )
        .unwrap());
        connection
            .execute(
                "UPDATE calibration_sessions SET payload = ?1 WHERE session_id = 'session-test'",
                rusqlite::params!["{}"],
            )
            .unwrap();
        assert!(!calibration_session_matches(
            &connection,
            "session-test",
            &profile.profile_id,
            &payload.payload_digest
        )
        .unwrap());
    }

    #[test]
    fn calibration_profile_and_session_commit_atomically() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let payload = verified_session_payload();
        let mut profile = sample_calibration_profile("atomic-profile");
        profile.payload = payload.clone();
        profile.calibration_level = CalibrationLevel::CaptureCorrectedExperimental;

        save_calibration_profile_and_session(
            &mut connection,
            &profile,
            "atomic-session",
            42,
            "passed",
        )
        .unwrap();
        assert!(calibration_session_matches(
            &connection,
            "atomic-session",
            &profile.profile_id,
            &payload.payload_digest
        )
        .unwrap());

        let mut changed = profile.clone();
        changed.name = "must-roll-back".to_string();
        assert!(save_calibration_profile_and_session(
            &mut connection,
            &changed,
            "atomic-session",
            43,
            "passed",
        )
        .is_err());
        assert_eq!(
            load_calibration_profiles(&connection).unwrap()[0].name,
            profile.name
        );
    }

    #[test]
    fn refreshed_profile_payload_resigns_the_associated_session() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let mut payload = verified_session_payload();
        let mut profile = sample_calibration_profile("fit-profile");
        profile.payload = payload.clone();
        profile.calibration_level = CalibrationLevel::CaptureCorrectedExperimental;
        save_calibration_profile_and_session(
            &mut connection,
            &profile,
            "session-test",
            42,
            "passed",
        )
        .unwrap();

        payload.fit_model = Some(crate::calibration_fit::CalibrationFitModel {
            model_type: crate::calibration_fit::FitModelType::CaptureSeparation3x3,
            source_domain: crate::calibration_fit::ReferenceDomain::CameraNativeTransmissionRgb,
            target_domain: crate::calibration_fit::ReferenceDomain::TransmissionRgb,
            pipeline_order: "capture_correction->capture_separation->log10".to_string(),
            matrix: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            offset: [0.0; 3],
            diagnostics: crate::calibration_fit::FitDiagnostics {
                rank: 3,
                condition_number: 1.0,
                training_patch_count: 4,
                validation_patch_count: 1,
                rejected_patch_count: 0,
                channel_rmse: [0.0; 3],
                training_rmse: 0.0,
                validation_rmse: 0.0,
                max_abs_error: 0.0,
            },
            measurement_digest: "fit-updated".to_string(),
        });
        payload.fit_measurements = None;
        payload.payload_digest = payload.canonical_digest().unwrap();
        profile.payload = payload.clone();
        save_calibration_profile_and_refresh_session(&mut connection, &profile).unwrap();

        let loaded = load_calibration_profiles(&connection).unwrap();
        assert_eq!(loaded[0].payload.payload_digest, payload.payload_digest);
        assert!(calibration_session_matches(
            &connection,
            "session-test",
            &profile.profile_id,
            &payload.payload_digest
        )
        .unwrap());
    }

    #[test]
    fn p11_migration_marks_legacy_profiles_and_anchors_unverified() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let legacy_anchor = serde_json::json!({
            "density": [0.1, 0.2, 0.3],
            "source": "sampled_film_base",
            "scope": "roll",
            "confidence": "user_sampled",
            "reference_id": "legacy-anchor"
        });
        connection
            .execute(
                "INSERT INTO rolls (roll_id, date, roll_format, film_stock, camera, image_paths, density_anchors, sort_order, updated_at)
                 VALUES ('legacy-p11', '', '135', '', '', '[]', ?1, 0, 0)",
                rusqlite::params![serde_json::json!({"d_min_base": legacy_anchor}).to_string()],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO calibration_profiles (profile_id, schema_version, name, created_at, updated_at, calibration_level, payload)
                 VALUES ('legacy-profile', 1, 'Legacy', 1, 1, 'calibrated', '{}')",
                [],
            )
            .unwrap();
        migrate_p11_calibration_contract(&connection).unwrap();
        let rolls = load_rolls(&connection).unwrap();
        let anchor = rolls[0].density_anchors.d_min_base.as_ref().unwrap();
        assert!(anchor.provenance.legacy);
        assert_eq!(
            anchor.provenance.input_domain,
            crate::app_state::DataDomain::ProPhotoEstimate
        );
        let profile = load_calibration_profiles(&connection)
            .unwrap()
            .pop()
            .unwrap();
        assert_eq!(
            profile.payload.issuer,
            crate::app_state::CalibrationPayloadIssuer::LegacyUnverified
        );
        assert_eq!(profile.calibration_level, CalibrationLevel::SmartAuto);
    }

    #[test]
    fn roll_selection_and_last_used_are_saved_without_rebinding_older_rolls() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let mut first = sample_roll("roll-1", &["one.dng"]);
        first.calibration_profile_id = Some("profile-a".to_string());
        let mut ninth = sample_roll("roll-9", &["nine.dng"]);
        ninth.calibration_profile_id = Some("profile-b".to_string());

        save_rolls_and_last_used_calibration_profile(
            &mut connection,
            &[first.clone(), ninth.clone()],
            Some("profile-b"),
        )
        .unwrap();

        assert_eq!(load_rolls(&connection).unwrap(), vec![first, ninth]);
        assert_eq!(
            get_last_used_calibration_profile(&connection).unwrap(),
            Some("profile-b".to_string())
        );
    }

    #[test]
    fn deleting_a_profile_keeps_historical_roll_binding_but_clears_the_default() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let profile = sample_calibration_profile("profile-a");
        save_calibration_profile(&mut connection, &profile).unwrap();
        let mut roll = sample_roll("roll-a", &["a.dng"]);
        roll.calibration_profile_id = Some(profile.profile_id.clone());
        save_rolls_and_last_used_calibration_profile(
            &mut connection,
            std::slice::from_ref(&roll),
            Some(&profile.profile_id),
        )
        .unwrap();

        assert!(delete_calibration_profile(&connection, &profile.profile_id).unwrap());

        assert_eq!(load_rolls(&connection).unwrap(), vec![roll]);
        assert_eq!(
            get_last_used_calibration_profile(&connection).unwrap(),
            None
        );
    }

    #[test]
    fn migrates_legacy_rolls_only_when_the_database_is_empty() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let legacy = vec![sample_roll("roll-a", &["a.dng", "b.dng"])];

        assert!(migrate_legacy_rolls_if_empty(&mut connection, &legacy).unwrap());
        assert!(!migrate_legacy_rolls_if_empty(
            &mut connection,
            &[sample_roll("roll-b", &["other.dng"])]
        )
        .unwrap());
        assert_eq!(load_rolls(&connection).unwrap()[0].roll_id, "roll-a");
    }

    #[test]
    fn compatibility_mirror_replacement_is_complete_and_leaves_no_temporary_file() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("phase-a-tests")
            .join(format!("rolls-mirror-{}", unique_temporary_suffix()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rolls.json");

        write_file_atomically(&path, br#"{"version":1,"body":"first"}"#).unwrap();
        write_file_atomically(&path, br#"{"version":1,"body":"second"}"#).unwrap();

        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            r#"{"version":1,"body":"second"}"#
        );
        let leftovers = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".tmp"))
            .collect::<Vec<_>>();
        assert!(
            leftovers.is_empty(),
            "temporary files remained: {leftovers:?}"
        );

        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn concurrent_compatibility_mirror_writes_never_leave_a_partial_file() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("phase-a-tests")
            .join(format!("rolls-concurrent-{}", unique_temporary_suffix()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rolls.json");
        let payloads = (0..4)
            .map(|writer| {
                format!(
                    r#"{{"writer":{writer},"body":"{}"}}"#,
                    "x".repeat(16 * 1024)
                )
            })
            .collect::<Vec<_>>();
        write_file_atomically(&path, payloads[0].as_bytes()).unwrap();

        let barrier = std::sync::Arc::new(std::sync::Barrier::new(payloads.len()));
        let handles = payloads
            .iter()
            .cloned()
            .map(|payload| {
                let barrier = barrier.clone();
                let path = path.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    for _ in 0..12 {
                        write_file_atomically(&path, payload.as_bytes()).unwrap();
                    }
                })
            })
            .collect::<Vec<_>>();
        for handle in handles {
            handle.join().unwrap();
        }

        let final_payload = std::fs::read_to_string(&path).unwrap();
        assert!(payloads.contains(&final_payload));
        assert!(std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .all(|entry| !entry.file_name().to_string_lossy().ends_with(".tmp")));

        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn deleting_rolls_removes_metadata_and_image_states_in_one_transaction() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let roll_a = sample_roll("roll-a", &["shared.dng"]);
        let roll_b = sample_roll("roll-b", &["shared.dng"]);
        save_rolls(&mut connection, &[roll_a, roll_b.clone()]).unwrap();
        for roll_id in ["roll-a", "roll-b"] {
            connection
                .execute(
                    "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                    rusqlite::params![roll_id, "shared.dng"],
                )
                .unwrap();
        }

        delete_rolls_and_states(&mut connection, &["roll-a".to_string()], &[roll_b]).unwrap();

        assert!(!row_exists(&connection, "roll-a", "shared.dng").unwrap());
        assert!(row_exists(&connection, "roll-b", "shared.dng").unwrap());
        let rolls = load_rolls(&connection).unwrap();
        assert_eq!(rolls.len(), 1);
        assert_eq!(rolls[0].roll_id, "roll-b");
    }

    #[test]
    fn deleting_one_image_keeps_the_roll_and_other_image_state() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let original = sample_roll("roll-a", &["a.dng", "b.dng"]);
        save_rolls(&mut connection, std::slice::from_ref(&original)).unwrap();
        for path in ["a.dng", "b.dng"] {
            connection
                .execute(
                    "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                    rusqlite::params!["roll-a", path],
                )
                .unwrap();
        }
        let updated = sample_roll("roll-a", &["b.dng"]);

        let removed = delete_images_and_update_rolls(
            &mut connection,
            &[("roll-a".to_string(), "a.dng".to_string())],
            std::slice::from_ref(&updated),
        )
        .unwrap();

        assert_eq!(removed, 1);
        assert!(!row_exists(&connection, "roll-a", "a.dng").unwrap());
        assert!(row_exists(&connection, "roll-a", "b.dng").unwrap());
        assert_eq!(load_rolls(&connection).unwrap(), vec![updated]);
    }

    #[test]
    fn deleting_an_image_matches_windows_case_and_separators() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let original = sample_roll("roll-a", &["C:\\Frames\\A.dng"]);
        save_rolls(&mut connection, std::slice::from_ref(&original)).unwrap();
        connection
            .execute(
                "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                rusqlite::params!["roll-a", "C:\\Frames\\A.dng"],
            )
            .unwrap();
        let updated = sample_roll("roll-a", &[]);

        let removed = delete_images_and_update_rolls(
            &mut connection,
            &[("roll-a".to_string(), "c:/frames/a.dng".to_string())],
            &[updated],
        )
        .unwrap();

        assert_eq!(removed, 1);
        assert!(!row_exists(&connection, "roll-a", "C:\\Frames\\A.dng").unwrap());
    }

    #[test]
    fn deleting_the_last_image_keeps_an_empty_roll() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let original = sample_roll("roll-a", &["only.dng"]);
        save_rolls(&mut connection, &[original]).unwrap();
        connection
            .execute(
                "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                rusqlite::params!["roll-a", "only.dng"],
            )
            .unwrap();
        let empty_roll = sample_roll("roll-a", &[]);

        delete_images_and_update_rolls(
            &mut connection,
            &[("roll-a".to_string(), "only.dng".to_string())],
            std::slice::from_ref(&empty_roll),
        )
        .unwrap();

        assert!(!row_exists(&connection, "roll-a", "only.dng").unwrap());
        assert_eq!(load_rolls(&connection).unwrap(), vec![empty_roll]);
    }

    #[test]
    fn relocation_allows_virtual_frames_to_share_a_source_path() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let original = sample_roll("roll-a", &["old.dng", "occupied.dng"]);
        save_rolls(&mut connection, std::slice::from_ref(&original)).unwrap();
        for path in ["old.dng", "occupied.dng"] {
            connection
                .execute(
                    "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                    rusqlite::params!["roll-a", path],
                )
                .unwrap();
        }
        let updated = sample_roll("roll-a", &["occupied.dng", "occupied.dng"]);

        relocate_roll_image(
            &mut connection,
            "roll-a",
            "old.dng",
            "occupied.dng",
            &[updated],
        )
        .unwrap();

        assert!(row_exists(&connection, "roll-a", "occupied.dng").unwrap());
        assert!(!row_exists(&connection, "roll-a", "old.dng").unwrap());
    }

    #[test]
    fn relocation_swaps_paths_without_a_primary_key_conflict() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let original = sample_roll("roll-a", &["first.dng", "second.dng"]);
        save_rolls(&mut connection, std::slice::from_ref(&original)).unwrap();
        for path in ["first.dng", "second.dng"] {
            connection
                .execute(
                    "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                    rusqlite::params!["roll-a", path],
                )
                .unwrap();
        }
        let updated = sample_roll("roll-a", &["second.dng", "first.dng"]);
        let mappings = vec![
            ("first.dng".to_string(), "second.dng".to_string()),
            ("second.dng".to_string(), "first.dng".to_string()),
        ];

        let relocated = relocate_roll_paths(&mut connection, "roll-a", &mappings, &[updated])
            .expect("crossing rename must not violate the primary key");

        assert_eq!(relocated, 2);
        assert!(row_exists(&connection, "roll-a", "first.dng").unwrap());
        assert!(row_exists(&connection, "roll-a", "second.dng").unwrap());
        assert_eq!(load_rolls(&connection).unwrap()[0].image_paths.len(), 2);
    }

    #[test]
    fn relocation_updates_archive_metadata_without_a_persisted_frame_row() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let original = sample_roll("roll-a", &["missing.dng", "present.dng"]);
        save_rolls(&mut connection, std::slice::from_ref(&original)).unwrap();
        connection
            .execute(
                "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                rusqlite::params!["roll-a", "present.dng"],
            )
            .unwrap();
        let updated = sample_roll("roll-a", &["new/missing.dng", "present.dng"]);
        let mappings = vec![("missing.dng".to_string(), "new/missing.dng".to_string())];

        let relocated =
            relocate_roll_paths(&mut connection, "roll-a", &mappings, &[updated.clone()]).unwrap();

        assert_eq!(relocated, 0, "an archive frame has no image_states row");
        assert_eq!(load_rolls(&connection).unwrap()[0], updated);
    }

    #[test]
    fn relocation_matches_stored_paths_case_insensitively() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let original = sample_roll("roll-a", &["frame.dng"]);
        save_rolls(&mut connection, std::slice::from_ref(&original)).unwrap();
        connection
            .execute(
                "INSERT INTO image_states (roll_id, file_path) VALUES (?1, ?2)",
                rusqlite::params!["roll-a", "FRAME.DNG"],
            )
            .unwrap();
        let updated = sample_roll("roll-a", &["moved/new.dng"]);
        let mappings = vec![("frame.dng".to_string(), "moved/new.dng".to_string())];

        let relocated =
            relocate_roll_paths(&mut connection, "roll-a", &mappings, &[updated]).unwrap();

        assert_eq!(relocated, 1);
        assert!(row_exists(&connection, "roll-a", "moved/new.dng").unwrap());
        assert!(!row_exists(&connection, "roll-a", "FRAME.DNG").unwrap());
    }

    #[test]
    fn relocation_prefers_the_exact_row_or_the_latest_case_variant() {
        let mut connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        let original = sample_roll("roll-a", &["FRAME.DNG"]);
        save_rolls(&mut connection, std::slice::from_ref(&original)).unwrap();
        for (path, updated_at) in [("FRAME.DNG", 10), ("frame.DNG", 20)] {
            connection
                .execute(
                    "INSERT INTO image_states (roll_id, file_path, updated_at)
                     VALUES (?1, ?2, ?3)",
                    rusqlite::params!["roll-a", path, updated_at],
                )
                .unwrap();
        }
        let exact = sample_roll("roll-a", &["exact.dng"]);
        let relocated = relocate_roll_paths(
            &mut connection,
            "roll-a",
            &[("FRAME.DNG".to_string(), "exact.dng".to_string())],
            &[exact],
        )
        .unwrap();
        assert_eq!(relocated, 1);
        assert!(row_exists(&connection, "roll-a", "exact.dng").unwrap());
        assert!(row_exists(&connection, "roll-a", "frame.DNG").unwrap());

        for (path, updated_at) in [("MISSING-CASE.DNG", 30), ("Missing-Case.DNG", 40)] {
            connection
                .execute(
                    "INSERT INTO image_states (roll_id, file_path, updated_at)
                     VALUES (?1, ?2, ?3)",
                    rusqlite::params!["roll-a", path, updated_at],
                )
                .unwrap();
        }
        let latest = sample_roll("roll-a", &["latest.dng"]);
        let relocated = relocate_roll_paths(
            &mut connection,
            "roll-a",
            &[("missing-case.dng".to_string(), "latest.dng".to_string())],
            &[latest],
        )
        .unwrap();
        assert_eq!(relocated, 1);
        assert!(row_exists(&connection, "roll-a", "latest.dng").unwrap());
        assert!(row_exists(&connection, "roll-a", "MISSING-CASE.DNG").unwrap());
        assert!(!row_exists(&connection, "roll-a", "Missing-Case.DNG").unwrap());
    }

    /// Manual RAW_DECODE_VERSION bump verification against a real library.
    /// Points `NEXFILM_DIAG_DB` at a **copy** of an existing database, runs the
    /// same `init_schema` migration the app runs at startup, and asserts every
    /// pre-bump row (version 14 at the Phase 1.1 bump) was invalidated:
    /// rendered proxy dropped, re-anchor forced, version stamped to the new
    /// constant — no row survives on the old decode generation.
    #[test]
    #[ignore = "manual real-library migration check; set NEXFILM_DIAG_DB to a database copy"]
    fn raw_decode_version_bump_invalidates_a_real_library() {
        let path = std::env::var("NEXFILM_DIAG_DB").unwrap_or_else(|_| {
            panic!("set NEXFILM_DIAG_DB to a copy of an existing nexfilm_user.db")
        });
        let connection = Connection::open(&path).unwrap();
        let before: Vec<(i64, i64)> = connection
            .prepare("SELECT raw_decode_version, COUNT(*) FROM image_states GROUP BY 1")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        println!("[DB-MIGRATE] before: {before:?}");

        init_schema(&connection).unwrap();

        let after: Vec<(i64, i64)> = connection
            .prepare("SELECT raw_decode_version, COUNT(*) FROM image_states GROUP BY 1")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        println!("[DB-MIGRATE] after: {after:?}");
        assert!(
            !after
                .iter()
                .any(|(version, _)| *version < RAW_DECODE_VERSION),
            "rows survived on an older decode generation: {after:?}"
        );
        assert_eq!(
            before.iter().map(|(_, count)| count).sum::<i64>(),
            after.iter().map(|(_, count)| count).sum::<i64>(),
            "the migration must not drop rows"
        );
    }

    #[test]
    fn updater_backup_is_a_standalone_copy_of_committed_data() {
        let root = std::path::Path::new("target").join(format!(
            "updater-backup-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let backup_dir = root.join("backups");
        let source_path = root.join("source.db");
        std::fs::create_dir_all(&root).unwrap();

        let connection = Connection::open(&source_path).unwrap();
        init_schema(&connection).unwrap();
        connection
            .execute(
                "INSERT INTO user_cameras (name) VALUES ('Backup Camera')",
                [],
            )
            .unwrap();
        let backup =
            create_database_backup_at(&connection, &backup_dir, "1.2.3", "20261124-120000")
                .unwrap();
        assert_eq!(
            backup.file_name().unwrap().to_string_lossy(),
            "nexfilm_user-pre-v1.2.3-20261124-120000.db"
        );

        drop(connection);
        let restored = Connection::open(&backup).unwrap();
        let name: String = restored
            .query_row("SELECT name FROM user_cameras LIMIT 1", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(name, "Backup Camera");
        drop(restored);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn updater_backup_retention_keeps_the_five_newest_files() {
        let root = std::path::Path::new("target").join(format!(
            "updater-backup-retention-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).unwrap();
        for day in 1..=7 {
            std::fs::write(
                root.join(format!(
                    "{DATABASE_BACKUP_PREFIX}1.2.3-202611{day:02}-120000.db"
                )),
                b"backup",
            )
            .unwrap();
        }
        prune_database_backups(&root);
        let remaining = std::fs::read_dir(&root)
            .unwrap()
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        assert_eq!(remaining.len(), 5);
        assert!(remaining.iter().any(|name| name.contains("20261103")));
        assert!(!remaining.iter().any(|name| name.contains("20261101")));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn updater_preferences_round_trip_through_app_metadata() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        assert_eq!(
            get_app_metadata(&connection, "updater_skipped_version").unwrap(),
            None
        );
        set_app_metadata(&connection, "updater_skipped_version", "1.2.3").unwrap();
        assert_eq!(
            get_app_metadata(&connection, "updater_skipped_version")
                .unwrap()
                .as_deref(),
            Some("1.2.3")
        );
        set_app_metadata(&connection, "updater_skipped_version", "1.2.4").unwrap();
        assert_eq!(
            get_app_metadata(&connection, "updater_skipped_version")
                .unwrap()
                .as_deref(),
            Some("1.2.4")
        );
    }

    #[test]
    fn v13_migration_assigns_frame_ids_and_preserves_the_inversion_decision() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("phase1-tests");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!(
            "v13-migration-{}.db",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let connection = Connection::open(&path).unwrap();
        configure_connection(&connection).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE image_states (
                    roll_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    film_polarity TEXT NOT NULL DEFAULT 'negative',
                    inversion_enabled INTEGER NOT NULL DEFAULT 0,
                    thumbnail_base64 TEXT,
                    embedded_thumb_base64 TEXT,
                    rendered_thumb_base64 TEXT,
                    params TEXT,
                    geom TEXT,
                    base_color TEXT,
                    pipeline_state TEXT NOT NULL DEFAULT '{}',
                    math_version INTEGER NOT NULL DEFAULT 3,
                    raw_decode_version INTEGER NOT NULL DEFAULT 6,
                    updated_at INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (roll_id, file_path)
                );
                CREATE TABLE rolls (
                    roll_id TEXT PRIMARY KEY,
                    date TEXT NOT NULL,
                    roll_format TEXT NOT NULL,
                    film_stock TEXT NOT NULL,
                    camera TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    image_paths TEXT NOT NULL,
                    density_anchors TEXT NOT NULL DEFAULT '{}',
                    calibration_profile_id TEXT,
                    scanner_profile_id TEXT,
                    sort_order INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL DEFAULT 0
                );",
            )
            .unwrap();
        let mut developed = TuningParams::default();
        developed.density.d_min = [0.2, 0.21, 0.22];
        developed.density.d_max = [1.7, 1.8, 1.9];
        let undeveloped = TuningParams::default();
        for (path, params, polarity) in [
            ("developed.dng", developed, "negative"),
            ("undeveloped.dng", undeveloped, "negative"),
            ("positive.dng", TuningParams::default(), "positive"),
        ] {
            connection
                .execute(
                    "INSERT INTO image_states (
                        roll_id, file_path, film_polarity, thumbnail_base64,
                        embedded_thumb_base64, params, geom, base_color, pipeline_state,
                        math_version, raw_decode_version
                     ) VALUES ('roll-a', ?1, ?2, 'thumb', 'thumb', ?3, ?4, ?5, '{}', ?6, ?7)",
                    rusqlite::params![
                        path,
                        polarity,
                        serde_json::to_string(&params).unwrap(),
                        serde_json::to_string(&GeometryState::default()).unwrap(),
                        serde_json::to_string(&BaseColor::default()).unwrap(),
                        MATH_VERSION,
                        RAW_DECODE_VERSION,
                    ],
                )
                .unwrap();
        }
        connection
            .execute(
                "INSERT INTO rolls (
                    roll_id, date, roll_format, film_stock, camera, notes,
                    image_paths, density_anchors, sort_order, updated_at
                 ) VALUES ('roll-a', '', '135', 'Test', '', '',
                    '[\"developed.dng\",\"undeveloped.dng\",\"positive.dng\"]', '{}', 0, 0)",
                [],
            )
            .unwrap();

        init_schema(&connection).unwrap();

        let rows = {
            let mut statement = connection
                .prepare(
                    "SELECT frame_id, file_path, film_polarity, inversion_enabled, params
                     FROM image_states ORDER BY file_path",
                )
                .unwrap();
            statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, String>(4)?,
                    ))
                })
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap()
        };
        assert_eq!(rows.len(), 3);
        assert_ne!(rows[0].0, rows[1].0);
        let developed_row = rows.iter().find(|row| row.1 == "developed.dng").unwrap();
        let undeveloped_row = rows.iter().find(|row| row.1 == "undeveloped.dng").unwrap();
        let positive_row = rows.iter().find(|row| row.1 == "positive.dng").unwrap();
        assert_eq!(developed_row.2, "negative");
        assert_eq!(developed_row.3, 1);
        assert_eq!(undeveloped_row.2, "negative");
        assert_eq!(undeveloped_row.3, 0);
        assert_eq!(positive_row.2, "positive");
        assert_eq!(positive_row.3, 0);
        let developed_params: TuningParams = serde_json::from_str(&developed_row.4).unwrap();
        let undeveloped_params: TuningParams = serde_json::from_str(&undeveloped_row.4).unwrap();
        let positive_params: TuningParams = serde_json::from_str(&positive_row.4).unwrap();
        assert!(developed_params.inversion_enabled);
        assert!(!undeveloped_params.inversion_enabled);
        assert_eq!(
            positive_params.film_polarity,
            crate::app_state::FilmPolarity::Positive
        );

        let rolls = load_rolls(&connection).unwrap();
        assert_eq!(rolls.len(), 1);
        assert_eq!(
            rolls[0].film_polarity,
            crate::app_state::FilmPolarity::Negative
        );
        assert_eq!(rolls[0].frame_ids.len(), 3);
        assert!(rolls[0]
            .frame_ids
            .iter()
            .all(|frame_id| rows.iter().any(|row| &row.0 == frame_id)));

        drop(connection);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
    }

    #[test]
    fn v123_to_v130_migration_preserves_development_dust_and_lut_reference() {
        let connection = Connection::open_in_memory().unwrap();
        configure_connection(&connection).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE image_states (
                    roll_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    thumbnail_base64 TEXT,
                    embedded_thumb_base64 TEXT,
                    rendered_thumb_base64 TEXT,
                    params TEXT,
                    geom TEXT,
                    base_color TEXT,
                    pipeline_state TEXT NOT NULL DEFAULT '{}',
                    math_version INTEGER NOT NULL DEFAULT 3,
                    raw_decode_version INTEGER NOT NULL DEFAULT 6,
                    updated_at INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (roll_id, file_path)
                );
                CREATE TABLE rolls (
                    roll_id TEXT PRIMARY KEY,
                    date TEXT NOT NULL,
                    roll_format TEXT NOT NULL,
                    film_stock TEXT NOT NULL,
                    camera TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    image_paths TEXT NOT NULL,
                    density_anchors TEXT NOT NULL DEFAULT '{}',
                    scanner_profile_id TEXT,
                    sort_order INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL DEFAULT 0
                );",
            )
            .unwrap();

        let legacy_lut_path = r"C:\old\assets\luts\Kodak 2383.cube";
        let mut developed = TuningParams::default();
        developed.density.d_min = [0.21, 0.22, 0.23];
        developed.density.d_max = [1.73, 1.82, 1.91];
        developed.lut.lut_path = Some(legacy_lut_path.to_string());
        let undeveloped = TuningParams::default();
        let legacy_params_json = |params: &TuningParams| {
            let mut value = serde_json::to_value(params).unwrap();
            let object = value.as_object_mut().unwrap();
            for key in [
                "film_polarity",
                "inversion_enabled",
                "source_region",
                "dust_spots",
            ] {
                object.remove(key);
            }
            serde_json::to_string(&value).unwrap()
        };

        for (file_path, params) in [
            ("developed.dng", &developed),
            ("undeveloped.dng", &undeveloped),
        ] {
            connection
                .execute(
                    "INSERT INTO image_states (
                        roll_id, file_path, thumbnail_base64, embedded_thumb_base64,
                        rendered_thumb_base64, params, geom, base_color, pipeline_state,
                        math_version, raw_decode_version
                     ) VALUES ('roll-v123', ?1, 'thumb', 'thumb', NULL, ?2, ?3, ?4, '{}', ?5, ?6)",
                    rusqlite::params![
                        file_path,
                        legacy_params_json(params),
                        serde_json::to_string(&GeometryState::default()).unwrap(),
                        serde_json::to_string(&BaseColor::default()).unwrap(),
                        MATH_VERSION,
                        RAW_DECODE_VERSION,
                    ],
                )
                .unwrap();
        }
        connection
            .execute(
                "INSERT INTO rolls (
                    roll_id, date, roll_format, film_stock, camera, notes,
                    image_paths, density_anchors, sort_order, updated_at
                 ) VALUES ('roll-v123', '', '135', 'Test', '', '',
                    '[\"developed.dng\",\"undeveloped.dng\"]', '{}', 0, 0)",
                [],
            )
            .unwrap();

        init_schema(&connection).unwrap();

        let rows = {
            let mut statement = connection
                .prepare(
                    "SELECT frame_id, file_path, film_polarity, inversion_enabled,
                            dust_spots, params
                     FROM image_states ORDER BY file_path",
                )
                .unwrap();
            statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                    ))
                })
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap()
        };
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|row| !row.0.trim().is_empty()));
        assert_ne!(rows[0].0, rows[1].0);

        let developed_row = rows.iter().find(|row| row.1 == "developed.dng").unwrap();
        let undeveloped_row = rows.iter().find(|row| row.1 == "undeveloped.dng").unwrap();
        let developed_params: TuningParams = serde_json::from_str(&developed_row.5).unwrap();
        let undeveloped_params: TuningParams = serde_json::from_str(&undeveloped_row.5).unwrap();
        for row in [developed_row, undeveloped_row] {
            assert_eq!(row.2, "negative");
            assert_eq!(row.4, "[]");
        }
        assert_eq!(developed_row.3, 1);
        assert!(developed_params.inversion_enabled);
        assert_eq!(undeveloped_row.3, 0);
        assert!(!undeveloped_params.inversion_enabled);

        let roll_frame_ids: String = connection
            .query_row(
                "SELECT frame_ids FROM rolls WHERE roll_id = 'roll-v123'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let roll_frame_ids: Vec<String> = serde_json::from_str(&roll_frame_ids).unwrap();
        assert_eq!(
            roll_frame_ids,
            vec![developed_row.0.clone(), undeveloped_row.0.clone()]
        );

        let persisted_lut_path = developed_params.lut.lut_path.as_deref().unwrap();
        assert_eq!(persisted_lut_path, legacy_lut_path);
        let resolved = crate::lut_catalog::resolve_lut_reference(persisted_lut_path).unwrap();
        assert_eq!(
            resolved.file_name().and_then(|name| name.to_str()),
            Some("Kodak 2383.cube.gz")
        );
        assert!(resolved.is_file());
        let resolved_lut = crate::lut_catalog::resolve_lut(persisted_lut_path).unwrap();
        assert_eq!(resolved_lut.path, resolved);
        assert_eq!(
            resolved_lut.stage,
            Some(crate::lut_catalog::LutStage::Print)
        );
    }

    #[test]
    fn phase2_migration_allows_multiple_frames_to_share_one_source_path() {
        let connection = Connection::open_in_memory().unwrap();
        configure_connection(&connection).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE image_states (
                    frame_id TEXT NOT NULL PRIMARY KEY,
                    roll_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    source_path TEXT NOT NULL DEFAULT '',
                    film_polarity TEXT NOT NULL DEFAULT 'negative',
                    inversion_enabled INTEGER NOT NULL DEFAULT 0,
                    source_region TEXT,
                    thumbnail_base64 TEXT,
                    embedded_thumb_base64 TEXT,
                    rendered_thumb_base64 TEXT,
                    params TEXT,
                    geom TEXT,
                    base_color TEXT,
                    pipeline_state TEXT NOT NULL DEFAULT '{}',
                    math_version INTEGER NOT NULL DEFAULT 3,
                    raw_decode_version INTEGER NOT NULL DEFAULT 6,
                    updated_at INTEGER NOT NULL DEFAULT 0,
                    UNIQUE (roll_id, file_path)
                );",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO image_states (frame_id, roll_id, file_path, params)
                 VALUES ('frame-parent', 'roll-a', 'strip.tif', '{}')",
                [],
            )
            .unwrap();
        assert!(image_states_has_legacy_path_unique_index(&connection).unwrap());

        init_schema(&connection).unwrap();

        assert!(!image_states_has_legacy_path_unique_index(&connection).unwrap());
        connection
            .execute(
                "INSERT INTO image_states (frame_id, roll_id, file_path, params)
                 VALUES ('frame-child-1', 'roll-a', 'strip.tif', '{}')",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO image_states (frame_id, roll_id, file_path, params)
                 VALUES ('frame-child-2', 'roll-a', 'strip.tif', '{}')",
                [],
            )
            .unwrap();
        let count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM image_states
                 WHERE roll_id = 'roll-a' AND file_path = 'strip.tif'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 3);
    }

    #[test]
    fn phase4a_migration_adds_dust_spots_without_touching_existing_frames() {
        let connection = Connection::open_in_memory().unwrap();
        configure_connection(&connection).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE image_states (
                    frame_id TEXT NOT NULL PRIMARY KEY,
                    roll_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    source_path TEXT NOT NULL DEFAULT '',
                    film_polarity TEXT NOT NULL DEFAULT 'negative',
                    inversion_enabled INTEGER NOT NULL DEFAULT 0,
                    source_region TEXT,
                    thumbnail_base64 TEXT,
                    embedded_thumb_base64 TEXT,
                    rendered_thumb_base64 TEXT,
                    params TEXT,
                    geom TEXT,
                    base_color TEXT,
                    pipeline_state TEXT NOT NULL DEFAULT '{}',
                    math_version INTEGER NOT NULL DEFAULT 3,
                    raw_decode_version INTEGER NOT NULL DEFAULT 6,
                    updated_at INTEGER NOT NULL DEFAULT 0
                );
                INSERT INTO image_states (frame_id, roll_id, file_path, params)
                VALUES ('legacy-frame', 'roll-a', 'legacy.dng', '{}');",
            )
            .unwrap();

        init_schema(&connection).unwrap();

        let columns = image_state_columns(&connection).unwrap();
        assert!(columns.contains("dust_spots"));
        let dust: String = connection
            .query_row(
                "SELECT dust_spots FROM image_states WHERE frame_id = 'legacy-frame'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(dust, "[]");
    }
}
