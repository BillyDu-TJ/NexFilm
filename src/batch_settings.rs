use crate::app_state::{BaseColor, GeometryState, PipelineState};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

pub const GEOMETRY_MODULE: &str = "geometry";
pub const FILM_AREA_MODULE: &str = "film_area";
pub const FILM_BASE_MODULE: &str = "base_color";

#[derive(Clone, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
pub struct ImageKey {
    #[serde(default)]
    pub frame_id: Option<String>,
    pub roll_id: String,
    pub file_path: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct BatchCopyResult {
    pub updated: usize,
    pub targets: Vec<ImageKey>,
    pub modules: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug)]
pub struct BatchCopyCommit {
    pub result: BatchCopyResult,
    pub geometry: Option<Value>,
    /// The source frame's film base, used as a place-holder only on targets that
    /// have no measurement of their own. Every target keeps its own pipeline
    /// state and re-measures the base as soon as it is decoded.
    pub inherited_base_color: Option<String>,
    /// Targets that received the place-holder base.
    pub inherited_targets: Vec<ImageKey>,
}

/// Copy selected JSON modules in one transaction. This function only mutates
/// persisted edit state; it has no access to image decoders or render buffers.
pub fn copy_settings_transaction(
    connection: &mut Connection,
    source: &ImageKey,
    targets: &[ImageKey],
    modules: &[String],
    updated_at: i64,
) -> Result<BatchCopyCommit, String> {
    validate_modules(modules)?;

    let normalized_key = |key: &ImageKey| {
        (
            key.frame_id.clone(),
            key.roll_id.clone(),
            crate::app_state::normalize_frame_path(&key.file_path),
        )
    };
    let source_key = normalized_key(source);
    let mut seen = HashSet::new();
    let targets = targets
        .iter()
        .filter(|target| {
            normalized_key(target) != source_key && seen.insert(normalized_key(target))
        })
        .cloned()
        .collect::<Vec<_>>();
    if targets.is_empty() {
        return Ok(BatchCopyCommit {
            result: BatchCopyResult {
                updated: 0,
                targets,
                modules: modules.to_vec(),
                warnings: Vec::new(),
            },
            geometry: None,
            inherited_base_color: None,
            inherited_targets: Vec::new(),
        });
    }

    let transaction = connection
        .transaction()
        .map_err(|error| format!("Failed to start settings transaction: {error}"))?;
    let source_geometry = if modules.iter().any(|module| module == GEOMETRY_MODULE) {
        Some(read_json_column(&transaction, source, "geom", "source")?)
    } else if modules.iter().any(|module| module == FILM_AREA_MODULE) {
        let geometry = read_json_column(&transaction, source, "geom", "source")?;
        let points = geometry
            .get("calibration_points")
            .cloned()
            .unwrap_or(Value::Null);
        let confirmed = geometry
            .get("calibration_confirmed")
            .cloned()
            .unwrap_or(Value::Bool(false));
        Some(serde_json::json!({
            "calibration_points": points,
            "calibration_confirmed": confirmed,
        }))
    } else {
        None
    };

    let source_film_base: Option<String> =
        if modules.iter().any(|module| module == FILM_BASE_MODULE) {
            if let Some(frame_id) = source.frame_id.as_deref() {
                transaction
                    .query_row(
                        "SELECT base_color FROM image_states WHERE frame_id = ?1",
                        params![frame_id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|error| format!("Failed to read source base state: {error}"))?
                    .flatten()
            } else {
                transaction
                    .query_row(
                        "SELECT base_color FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                        params![source.roll_id, source.file_path],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|error| format!("Failed to read source base state: {error}"))?
                    .flatten()
            }
        } else {
            None
        };
    let source_base_color = source_film_base.as_deref().filter(|base| !base.is_empty());
    let source_polarity = read_frame_polarity(&transaction, source)?;
    let mut inherited_targets = Vec::new();
    let mut polarity_protected_targets = 0usize;

    for target in &targets {
        if let Some(source_geometry) = source_geometry.as_ref() {
            let mut target_geometry = read_json_column(&transaction, target, "geom", "target")?;
            let previous_geometry = geometry_for_analysis(&target_geometry)?;
            merge_json(&mut target_geometry, source_geometry);
            let next_geometry = geometry_for_analysis(&target_geometry)?;
            let serialized = serde_json::to_string(&target_geometry)
                .map_err(|error| format!("Failed to serialize target geometry: {error}"))?;
            let next_pipeline = if previous_geometry.calibration_points
                != next_geometry.calibration_points
                || previous_geometry.calibration_confirmed != next_geometry.calibration_confirmed
            {
                let pipeline: String = if let Some(frame_id) = target.frame_id.as_deref() {
                    transaction.query_row(
                        "SELECT pipeline_state FROM image_states WHERE frame_id = ?1",
                        params![frame_id],
                        |row| row.get(0),
                    )
                } else {
                    transaction.query_row(
                        "SELECT pipeline_state FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                        params![target.roll_id, target.file_path],
                        |row| row.get(0),
                    )
                }
                .map_err(|error| format!("Failed to read target pipeline state: {error}"))?;
                let mut pipeline: PipelineState = serde_json::from_str(&pipeline)
                    .map_err(|error| format!("Invalid target pipeline state: {error}"))?;
                crate::commands::invalidate_analysis_if_geometry_changed(
                    &mut pipeline,
                    &previous_geometry,
                    &next_geometry,
                );
                Some(serde_json::to_string(&pipeline).map_err(|error| {
                    format!("Failed to serialize target pipeline state: {error}")
                })?)
            } else {
                None
            };
            let updated = if let Some(frame_id) = target.frame_id.as_deref() {
                transaction.execute(
                    "UPDATE image_states
                     SET geom = ?1, pipeline_state = COALESCE(?2, pipeline_state),
                         thumbnail_base64 = embedded_thumb_base64,
                         rendered_thumb_base64 = NULL, updated_at = ?3
                     WHERE frame_id = ?4",
                    params![serialized, next_pipeline, updated_at, frame_id],
                )
            } else {
                transaction.execute(
                    "UPDATE image_states
                     SET geom = ?1, pipeline_state = COALESCE(?2, pipeline_state),
                         thumbnail_base64 = embedded_thumb_base64,
                         rendered_thumb_base64 = NULL, updated_at = ?3
                     WHERE roll_id = ?4 AND file_path = ?5",
                    params![
                        serialized,
                        next_pipeline,
                        updated_at,
                        target.roll_id,
                        target.file_path
                    ],
                )
            }
            .map_err(|error| {
                format!(
                    "Failed to update settings for {}/{}: {error}",
                    target.roll_id, target.file_path
                )
            })?;
            if updated != 1 {
                return Err(format!(
                    "Target image state disappeared during batch update: {}/{}",
                    target.roll_id, target.file_path
                ));
            }
        }
        let target_polarity = read_frame_polarity(&transaction, target)?;
        let polarity_compatible = source_polarity == target_polarity;
        if source_base_color.is_some() && !polarity_compatible {
            polarity_protected_targets += 1;
        }
        if let Some(base_color) = source_base_color.as_deref().filter(|_| polarity_compatible) {
            let target_state = if let Some(frame_id) = target.frame_id.as_deref() {
                transaction.query_row(
                    "SELECT base_color, pipeline_state FROM image_states WHERE frame_id = ?1",
                    params![frame_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
            } else {
                transaction.query_row(
                    "SELECT base_color, pipeline_state FROM image_states
                     WHERE roll_id = ?1 AND file_path = ?2",
                    params![target.roll_id, target.file_path],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
            }
            .optional()
            .map_err(|error| format!("Failed to read target base state: {error}"))?;
            let (target_base_color, target_pipeline_state): (Option<String>, Option<String>) =
                target_state.unwrap_or((None, None));
            // A frame that already measured its own film keeps that
            // measurement: the recipe travels, the physical reading does not.
            if !target_keeps_its_own_base(
                target_base_color.as_deref(),
                target_pipeline_state.as_deref(),
            ) {
                let pipeline_state = target_pipeline_state.ok_or_else(|| {
                    format!(
                        "Target image state has no pipeline state: {}/{}",
                        target.roll_id, target.file_path
                    )
                })?;
                // Only the provenance changes: the target keeps its own
                // contract, anchors and mapping, and the base itself is
                // re-measured on its pixels the next time it is decoded.
                let marked = mark_inherited_film_base(&pipeline_state)?;
                if let Some(frame_id) = target.frame_id.as_deref() {
                    transaction
                        .execute(
                            "UPDATE image_states
                             SET base_color = ?1, pipeline_state = ?2, updated_at = ?3
                             WHERE frame_id = ?4",
                            params![base_color, marked, updated_at, frame_id],
                        )
                        .map_err(|error| {
                            format!(
                                "Failed to update film base for {}/{}: {error}",
                                target.roll_id, target.file_path
                            )
                        })?;
                } else {
                    transaction
                        .execute(
                            "UPDATE image_states
                             SET base_color = ?1, pipeline_state = ?2, updated_at = ?3
                             WHERE roll_id = ?4 AND file_path = ?5",
                            params![
                                base_color,
                                marked,
                                updated_at,
                                target.roll_id,
                                target.file_path
                            ],
                        )
                        .map_err(|error| {
                            format!(
                                "Failed to update film base for {}/{}: {error}",
                                target.roll_id, target.file_path
                            )
                        })?;
                }
                inherited_targets.push(target.clone());
            }
        }
    }

    transaction
        .commit()
        .map_err(|error| format!("Failed to commit settings transaction: {error}"))?;

    Ok(BatchCopyCommit {
        result: BatchCopyResult {
            updated: targets.len(),
            targets,
            modules: modules.to_vec(),
            warnings: (polarity_protected_targets > 0)
                .then(|| {
                    format!(
                        "film_polarity_mismatch|{polarity_protected_targets}|film base and inversion settings were not copied across polarities"
                    )
                })
                .into_iter()
                .collect(),
        },
        geometry: source_geometry,
        inherited_base_color: source_base_color.map(str::to_string),
        inherited_targets,
    })
}

/// Keep the target's own film base but record that the inversion it now renders
/// came from another frame, so the base is re-measured on first decode.
fn mark_inherited_film_base(pipeline_state: &str) -> Result<String, String> {
    let mut state: PipelineState = serde_json::from_str(pipeline_state)
        .map_err(|error| format!("Invalid source pipeline state: {error}"))?;
    state.processing_report.base_source = crate::pipeline::INHERITED_FILM_BASE_SOURCE.to_string();
    state.processing_report.base_confidence = "1.000".to_string();
    state.processing_report.analysis_window_rule = 0;
    state
        .processing_report
        .analysis_geometry_fingerprint
        .clear();
    state.processing_report.analysis_geometry_rule = 0;
    serde_json::to_string(&state)
        .map_err(|error| format!("Failed to serialize pipeline state: {error}"))
}

/// True when the target frame already measured the film on its own pixels.
fn target_keeps_its_own_base(base_color: Option<&str>, pipeline_state: Option<&str>) -> bool {
    let Some(base_color) =
        base_color.and_then(|value| serde_json::from_str::<BaseColor>(value).ok())
    else {
        return false;
    };
    let source = pipeline_state
        .and_then(|value| serde_json::from_str::<PipelineState>(value).ok())
        .map(|state| state.processing_report.base_source)
        .unwrap_or_default();
    crate::pipeline::base_is_frame_measurement(&source, &base_color)
}

fn validate_modules(modules: &[String]) -> Result<(), String> {
    if modules.is_empty() {
        return Err("At least one settings module is required".to_string());
    }
    if let Some(module) = modules.iter().find(|module| {
        !matches!(
            module.as_str(),
            GEOMETRY_MODULE | FILM_AREA_MODULE | FILM_BASE_MODULE
        )
    }) {
        return Err(format!("Unsupported settings module: {module}"));
    }
    Ok(())
}

fn read_json_column(
    connection: &Connection,
    key: &ImageKey,
    column: &str,
    role: &str,
) -> Result<Value, String> {
    debug_assert_eq!(column, "geom");
    let payload = if let Some(frame_id) = key.frame_id.as_deref() {
        connection.query_row(
            "SELECT geom FROM image_states WHERE frame_id = ?1",
            params![frame_id],
            |row| row.get::<_, Option<String>>(0),
        )
    } else {
        connection.query_row(
            "SELECT geom FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
            params![key.roll_id, key.file_path],
            |row| row.get::<_, Option<String>>(0),
        )
    }
    .optional()
    .map_err(|error| format!("Failed to read {role} image state: {error}"))?
    .flatten()
    .ok_or_else(|| {
        format!(
            "The {role} image state does not exist: {}/{}",
            key.roll_id, key.file_path
        )
    })?;
    serde_json::from_str(&payload).map_err(|error| {
        format!(
            "The {role} geometry JSON is invalid for {}/{}: {error}",
            key.roll_id, key.file_path
        )
    })
}

fn read_frame_polarity(connection: &Connection, key: &ImageKey) -> Result<String, String> {
    let params: Option<String> = if let Some(frame_id) = key.frame_id.as_deref() {
        connection.query_row(
            "SELECT params FROM image_states WHERE frame_id = ?1",
            params![frame_id],
            |row| row.get(0),
        )
    } else {
        connection.query_row(
            "SELECT params FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
            params![key.roll_id, key.file_path],
            |row| row.get(0),
        )
    }
    .optional()
    .map_err(|error| format!("Failed to read frame polarity: {error}"))?
    .flatten();
    Ok(params
        .as_deref()
        .and_then(|value| serde_json::from_str::<Value>(value).ok())
        .and_then(|value| {
            value
                .get("film_polarity")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| "negative".to_string()))
}

/// Recursive object merge preserves forward-compatible target keys while the
/// selected source module replaces all fields it explicitly owns.
fn merge_json(target: &mut Value, source: &Value) {
    match (target, source) {
        (Value::Object(target), Value::Object(source)) => {
            for (key, source_value) in source {
                match target.get_mut(key) {
                    Some(target_value) => merge_json(target_value, source_value),
                    None => {
                        target.insert(key.clone(), source_value.clone());
                    }
                }
            }
        }
        (target, source) => *target = source.clone(),
    }
}

fn geometry_for_analysis(value: &Value) -> Result<GeometryState, String> {
    let mut complete = serde_json::to_value(GeometryState::default())
        .map_err(|error| format!("Failed to prepare geometry defaults: {error}"))?;
    merge_json(&mut complete, value);
    serde_json::from_value(complete).map_err(|error| format!("Invalid target geometry: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;

    fn connection() -> Connection {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE image_states (
                    roll_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    geom TEXT,
                    params TEXT,
                    base_color TEXT,
                    pipeline_state TEXT NOT NULL DEFAULT '{}',
                    thumbnail_base64 TEXT,
                    embedded_thumb_base64 TEXT,
                    rendered_thumb_base64 TEXT,
                    dust_spots TEXT NOT NULL DEFAULT '[]',
                    updated_at INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (roll_id, file_path)
                );",
            )
            .unwrap();
        connection
    }

    fn insert(connection: &Connection, key: &ImageKey, geometry: Value, rendered: &str) {
        connection
            .execute(
                "INSERT INTO image_states (
                     roll_id, file_path, geom, thumbnail_base64,
                     embedded_thumb_base64, rendered_thumb_base64
                 ) VALUES (?1, ?2, ?3, ?4, ?4, ?4)",
                params![key.roll_id, key.file_path, geometry.to_string(), rendered],
            )
            .unwrap();
    }

    #[test]
    fn merges_geometry_and_invalidates_the_rendered_thumbnail() {
        let mut connection = connection();
        let source = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "source.nef".into(),
        };
        let target = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "target.nef".into(),
        };
        insert(
            &connection,
            &source,
            json!({"calibration_points": [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]], "crop_rect": {"x": 0.1}}),
            "source-render",
        );
        insert(
            &connection,
            &target,
            json!({"calibration_points": null, "crop_rect": {"x": 0.0, "future": true}, "future_root": 42}),
            "target-render",
        );

        let commit = copy_settings_transaction(
            &mut connection,
            &source,
            std::slice::from_ref(&target),
            &[GEOMETRY_MODULE.to_string()],
            123,
        )
        .unwrap();

        assert_eq!(commit.result.updated, 1);
        let (geometry, thumbnail, rendered, updated_at): (String, String, Option<String>, i64) = connection
            .query_row(
                "SELECT geom, thumbnail_base64, rendered_thumb_base64, updated_at FROM image_states
                 WHERE roll_id = ?1 AND file_path = ?2",
                params![target.roll_id, target.file_path],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        let geometry: Value = serde_json::from_str(&geometry).unwrap();
        assert_eq!(geometry["calibration_points"][0], json!([0.1, 0.1]));
        assert_eq!(geometry["crop_rect"]["x"], json!(0.1));
        assert_eq!(geometry["crop_rect"]["future"], json!(true));
        assert_eq!(geometry["future_root"], json!(42));
        assert_eq!(thumbnail, "target-render");
        assert_eq!(rendered, None);
        assert_eq!(updated_at, 123);
    }

    #[test]
    fn copy_settings_never_touches_target_dust_spots() {
        let mut connection = connection();
        let source = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "source.nef".into(),
        };
        let target = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "target.nef".into(),
        };
        insert(&connection, &source, json!({}), "source-render");
        insert(&connection, &target, json!({}), "target-render");
        connection
            .execute(
                "UPDATE image_states SET dust_spots = ?1
                 WHERE roll_id = 'r1' AND file_path = 'source.nef'",
                params![r#"[{"id":"source"}]"#],
            )
            .unwrap();
        connection
            .execute(
                "UPDATE image_states SET dust_spots = ?1
                 WHERE roll_id = 'r1' AND file_path = 'target.nef'",
                params![r#"[{"id":"target"}]"#],
            )
            .unwrap();

        copy_settings_transaction(
            &mut connection,
            &source,
            std::slice::from_ref(&target),
            &[GEOMETRY_MODULE.to_string(), FILM_BASE_MODULE.to_string()],
            456,
        )
        .unwrap();

        let dust: String = connection
            .query_row(
                "SELECT dust_spots FROM image_states
                 WHERE roll_id = 'r1' AND file_path = 'target.nef'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(dust, r#"[{"id":"target"}]"#);
    }

    #[test]
    fn missing_target_rolls_back_every_target() {
        let mut connection = connection();
        let source = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "source.nef".into(),
        };
        let first = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "first.nef".into(),
        };
        let missing = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "missing.nef".into(),
        };
        insert(&connection, &source, json!({"angle": 12.0}), "source");
        insert(&connection, &first, json!({"angle": 0.0}), "first");

        let error = copy_settings_transaction(
            &mut connection,
            &source,
            &[first.clone(), missing],
            &[GEOMETRY_MODULE.to_string()],
            5,
        )
        .unwrap_err();

        assert!(error.contains("target image state does not exist"));
        let geometry: String = connection
            .query_row(
                "SELECT geom FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                params![first.roll_id, first.file_path],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&geometry).unwrap()["angle"],
            json!(0.0)
        );
    }

    #[test]
    fn film_area_copy_preserves_each_targets_crop_and_orientation() {
        let mut connection = connection();
        let source = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "source.nef".into(),
        };
        let target = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "target.nef".into(),
        };
        insert(
            &connection,
            &source,
            json!({
                "calibration_points": [[0.2, 0.1], [0.8, 0.1], [0.8, 0.9], [0.2, 0.9]],
                "calibration_confirmed": true,
                "crop_rect": {"x": 0.2, "y": 0.2, "width": 0.6, "height": 0.6},
                "rotate_90_count": 0
            }),
            "source",
        );
        insert(
            &connection,
            &target,
            json!({
                "calibration_points": null,
                "calibration_confirmed": false,
                "crop_rect": {"x": 0.05, "y": 0.1, "width": 0.8, "height": 0.7},
                "rotate_90_count": 1,
                "flip_h": true
            }),
            "target",
        );

        copy_settings_transaction(
            &mut connection,
            &source,
            std::slice::from_ref(&target),
            &[FILM_AREA_MODULE.to_string()],
            99,
        )
        .unwrap();

        let geometry: String = connection
            .query_row(
                "SELECT geom FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                params![target.roll_id, target.file_path],
                |row| row.get(0),
            )
            .unwrap();
        let geometry: Value = serde_json::from_str(&geometry).unwrap();
        assert_eq!(geometry["calibration_points"][0], json!([0.2, 0.1]));
        assert_eq!(geometry["calibration_confirmed"], json!(true));
        assert_eq!(geometry["crop_rect"]["x"], json!(0.05));
        assert_eq!(geometry["rotate_90_count"], json!(1));
        assert_eq!(geometry["flip_h"], json!(true));
    }

    #[test]
    fn film_area_copy_accepts_an_unconfirmed_source_draft() {
        let mut connection = connection();
        let source = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "source.nef".into(),
        };
        let target = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "target.nef".into(),
        };
        let draft = json!([[0.15, 0.1], [0.85, 0.1], [0.85, 0.9], [0.15, 0.9]]);
        insert(
            &connection,
            &source,
            json!({"calibration_points": draft, "calibration_confirmed": false}),
            "source",
        );
        insert(
            &connection,
            &target,
            json!({"calibration_points": null, "calibration_confirmed": false}),
            "target",
        );

        copy_settings_transaction(
            &mut connection,
            &source,
            std::slice::from_ref(&target),
            &[FILM_AREA_MODULE.to_string()],
            101,
        )
        .unwrap();

        let geometry: String = connection
            .query_row(
                "SELECT geom FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                params![target.roll_id, target.file_path],
                |row| row.get(0),
            )
            .unwrap();
        let geometry: Value = serde_json::from_str(&geometry).unwrap();
        assert_eq!(geometry["calibration_points"], draft);
        assert_eq!(geometry["calibration_confirmed"], json!(false));
    }

    #[test]
    fn film_area_copy_invalidates_target_analysis_and_clears_its_thumbnail() {
        let mut connection = connection();
        let source = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "source.nef".into(),
        };
        let target = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "target.nef".into(),
        };
        insert(
            &connection,
            &source,
            json!({
                "calibration_points": [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
                "calibration_confirmed": true
            }),
            "source-render",
        );
        insert(
            &connection,
            &target,
            json!({
                "calibration_points": [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]],
                "calibration_confirmed": true
            }),
            "target-render",
        );
        let mut pipeline = PipelineState::capture_corrected(Default::default(), false);
        pipeline.processing_report.analysis_window_rule =
            crate::app_state::DENSITY_WINDOW_RULE_VERSION;
        connection
            .execute(
                "UPDATE image_states SET pipeline_state = ?1
                 WHERE roll_id = ?2 AND file_path = ?3",
                params![
                    serde_json::to_string(&pipeline).unwrap(),
                    target.roll_id,
                    target.file_path
                ],
            )
            .unwrap();

        copy_settings_transaction(
            &mut connection,
            &source,
            std::slice::from_ref(&target),
            &[FILM_AREA_MODULE.to_string()],
            77,
        )
        .unwrap();

        let (pipeline, thumbnail, rendered): (String, String, Option<String>) = connection
            .query_row(
                "SELECT pipeline_state, thumbnail_base64, rendered_thumb_base64
                 FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                params![target.roll_id, target.file_path],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        let pipeline: PipelineState = serde_json::from_str(&pipeline).unwrap();
        assert_eq!(pipeline.processing_report.analysis_window_rule, 0);
        assert_eq!(thumbnail, "target-render");
        assert_eq!(rendered, None);
    }

    fn set_film_base_state(
        connection: &Connection,
        key: &ImageKey,
        params: &Value,
        base_color: &str,
        state: &PipelineState,
    ) {
        connection
            .execute(
                "UPDATE image_states
                 SET params = ?1, base_color = ?2, pipeline_state = ?3
                 WHERE roll_id = ?4 AND file_path = ?5",
                params![
                    params.to_string(),
                    base_color,
                    serde_json::to_string(state).unwrap(),
                    key.roll_id,
                    key.file_path
                ],
            )
            .unwrap();
    }

    fn film_base_state(base_source: &str) -> PipelineState {
        let mut state = PipelineState::smart_auto();
        state.processing_report.base_source = base_source.to_string();
        state.processing_report.base_confidence = "0.950".to_string();
        state
    }

    fn film_base_pair() -> (Connection, ImageKey, ImageKey) {
        let connection = connection();
        let source = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "source.nef".into(),
        };
        let target = ImageKey {
            frame_id: None,
            roll_id: "r1".into(),
            file_path: "target.nef".into(),
        };
        insert(
            &connection,
            &source,
            json!({"calibration_points": null}),
            "source",
        );
        insert(
            &connection,
            &target,
            json!({"calibration_points": null}),
            "target",
        );
        (connection, source, target)
    }

    fn target_row(
        connection: &Connection,
        target: &ImageKey,
    ) -> (String, String, String, String, i64) {
        connection
            .query_row(
                "SELECT params, base_color, pipeline_state, rendered_thumb_base64, updated_at
                 FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                params![target.roll_id, target.file_path],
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
            .unwrap()
    }

    /// Batch Apply carries the physical settings of the frame: its Film Area
    /// (that module is covered above) and its film base. The display endpoints
    /// are what Copy Settings broadcasts, so they must not move here, and the
    /// base it installs is a place-holder the frame re-measures as soon as it
    /// has pixels of its own.
    #[test]
    fn film_base_copy_marks_the_base_and_leaves_the_endpoints() {
        let (mut connection, source, target) = film_base_pair();
        set_film_base_state(
            &connection,
            &source,
            &json!({
                "d_min": [0.12, 0.13, 0.14],
                "d_max": [1.02, 1.13, 1.24],
                "d_min_offset": -0.05,
                "d_max_offset": 0.03,
                "exposure": 0.4
            }),
            "[17338,12035,6787]",
            &film_base_state("film_edge_band"),
        );
        let mut target_state = film_base_state("unresolved");
        target_state.processing_report.tone_mapping_mode =
            "preserve_tone_adaptive_midpoint".to_string();
        set_film_base_state(
            &connection,
            &target,
            &json!({
                "d_min": [0.1, 0.1, 0.1],
                "d_max": [2.0, 2.0, 2.0],
                "exposure": 0.0
            }),
            "[32768,32768,32768]",
            &target_state,
        );

        let commit = copy_settings_transaction(
            &mut connection,
            &source,
            std::slice::from_ref(&target),
            &[FILM_BASE_MODULE.to_string()],
            202,
        )
        .unwrap();

        assert_eq!(commit.result.updated, 1);
        assert_eq!(commit.inherited_targets, vec![target.clone()]);
        let (params, base_color, pipeline, thumbnail, updated_at) =
            target_row(&connection, &target);
        let params: Value = serde_json::from_str(&params).unwrap();
        assert_eq!(
            params,
            json!({
                "d_min": [0.1, 0.1, 0.1],
                "d_max": [2.0, 2.0, 2.0],
                "exposure": 0.0
            }),
            "Batch Apply must not copy another frame's endpoints"
        );
        assert_eq!(base_color, "[17338,12035,6787]");
        let state: PipelineState = serde_json::from_str(&pipeline).unwrap();
        assert_eq!(
            state.processing_report.base_source,
            crate::pipeline::INHERITED_FILM_BASE_SOURCE
        );
        assert_eq!(state.processing_report.base_confidence, "1.000");
        assert_eq!(
            state.processing_report.tone_mapping_mode, "preserve_tone_adaptive_midpoint",
            "the target keeps its own state; only the base provenance changes"
        );
        assert_eq!(thumbnail, "target");
        assert_eq!(updated_at, 202);
    }

    /// A target that already measured the film on its own pixels keeps that
    /// measurement: only the recipe is applied to it.
    #[test]
    fn film_base_copy_keeps_a_target_that_measured_its_own_base() {
        let (mut connection, source, target) = film_base_pair();
        set_film_base_state(
            &connection,
            &source,
            &json!({"d_min": [0.12, 0.13, 0.14], "d_max": [1.02, 1.13, 1.24]}),
            "[17338,12035,6787]",
            &film_base_state("film_edge_band"),
        );
        set_film_base_state(
            &connection,
            &target,
            &json!({"d_min": [0.1, 0.1, 0.1], "d_max": [2.0, 2.0, 2.0]}),
            "[14036,11366,8402]",
            &film_base_state("film_edge_band"),
        );

        let commit = copy_settings_transaction(
            &mut connection,
            &source,
            std::slice::from_ref(&target),
            &[FILM_BASE_MODULE.to_string()],
            303,
        )
        .unwrap();

        assert!(commit.inherited_targets.is_empty());
        let (params, base_color, pipeline, _, _) = target_row(&connection, &target);
        let params: Value = serde_json::from_str(&params).unwrap();
        assert_eq!(
            params,
            json!({"d_min": [0.1, 0.1, 0.1], "d_max": [2.0, 2.0, 2.0]}),
            "Batch Apply must not copy another frame's endpoints"
        );
        assert_eq!(base_color, "[14036,11366,8402]");
        let state: PipelineState = serde_json::from_str(&pipeline).unwrap();
        assert_eq!(state.processing_report.base_source, "film_edge_band");
    }

    /// Phase 3.1 (F6) pin: the batch settings copy (paste film base / batch
    /// apply) is the only producer of the `inherited_film_base` marker —
    /// import never marks it. The marker survives persistence unchanged and
    /// never reads as a frame measurement, so export can never mistake the
    /// placeholder for the frame's own base; the frame's first open clears it
    /// by re-measuring on its own pixels (pinned from the measurement side by
    /// commands::inherited_film_base_is_re_measured_on_the_frames_own_pixels).
    /// The owner's real library carried 0 such frames on 2026-11-06 (406
    /// frames audited), so this contract is the whole story — export needs no
    /// re-measurement fallback of its own.
    #[test]
    fn inherited_film_base_marker_round_trips_and_is_not_a_frame_measurement() {
        let mut state = PipelineState::default();
        state.processing_report.base_source = "film_edge_band".to_string();
        state.processing_report.analysis_window_rule =
            crate::app_state::DENSITY_WINDOW_RULE_VERSION;
        state.processing_report.analysis_geometry_fingerprint = "v1-measured".to_string();
        state.processing_report.analysis_geometry_rule = 1;
        let marked = mark_inherited_film_base(&serde_json::to_string(&state).unwrap()).unwrap();
        let round: PipelineState = serde_json::from_str(&marked).unwrap();
        assert_eq!(
            round.processing_report.base_source,
            crate::pipeline::INHERITED_FILM_BASE_SOURCE
        );
        assert_eq!(round.processing_report.base_confidence, "1.000");
        assert_eq!(round.processing_report.analysis_window_rule, 0);
        assert!(round
            .processing_report
            .analysis_geometry_fingerprint
            .is_empty());
        assert_eq!(round.processing_report.analysis_geometry_rule, 0);

        let placeholder = BaseColor {
            base_r: 12345,
            base_g: 23456,
            base_b: 34567,
        };
        assert!(!crate::pipeline::base_is_frame_measurement(
            &round.processing_report.base_source,
            &placeholder,
        ));
        // A frame's own measurement is unaffected by the marker path.
        assert!(crate::pipeline::base_is_frame_measurement(
            "film_edge_band",
            &placeholder
        ));
        // The default half-white colour is not a measurement of anything.
        assert!(!crate::pipeline::base_is_frame_measurement(
            "film_edge_band",
            &BaseColor::default()
        ));
    }

    #[test]
    fn film_base_copy_is_blocked_across_film_polarities() {
        let (mut connection, source, target) = film_base_pair();
        set_film_base_state(
            &connection,
            &source,
            &json!({
                "film_polarity": "negative",
                "inversion_enabled": true,
                "d_min": [0.2, 0.2, 0.2],
                "d_max": [1.7, 1.7, 1.7]
            }),
            "[17338,12035,6787]",
            &film_base_state("film_edge_band"),
        );
        set_film_base_state(
            &connection,
            &target,
            &json!({
                "film_polarity": "positive",
                "inversion_enabled": false,
                "d_min": [0.1, 0.1, 0.1],
                "d_max": [2.0, 2.0, 2.0],
                "positive_preprocess": {
                    "enabled": true,
                    "wb_gain": [1.04, 1.0, 0.96],
                    "exposure_ev": 0.5,
                    "shadow_lift": 0.4,
                    "highlight_rolloff": 0.5
                }
            }),
            "[32768,32768,32768]",
            &film_base_state("unresolved"),
        );

        let commit = copy_settings_transaction(
            &mut connection,
            &source,
            std::slice::from_ref(&target),
            &[FILM_BASE_MODULE.to_string()],
            123,
        )
        .unwrap();

        assert!(commit
            .result
            .warnings
            .iter()
            .any(|warning| warning.contains("film_polarity_mismatch")));
        let (params, base_color, rendered): (String, String, Option<String>) = connection
            .query_row(
                "SELECT params, base_color, rendered_thumb_base64
                 FROM image_states WHERE roll_id = ?1 AND file_path = ?2",
                params![target.roll_id, target.file_path],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        let params: Value = serde_json::from_str(&params).unwrap();
        assert_eq!(params["film_polarity"], json!("positive"));
        assert_eq!(params["inversion_enabled"], json!(false));
        assert_eq!(params["positive_preprocess"]["enabled"], json!(true));
        assert_eq!(
            params["positive_preprocess"]["wb_gain"],
            json!([1.04, 1.0, 0.96])
        );
        assert_eq!(base_color, "[32768,32768,32768]");
        assert_eq!(rendered.as_deref(), Some("target"));
    }
}
