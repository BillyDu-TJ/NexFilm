//! Built-in LUT catalog and stable logical-id resolution.
//!
//! Tuning state stores `builtin:<category>/<id>` instead of an installation
//! path. This module turns that id back into the file bundled beside the app,
//! while leaving external absolute `.cube` paths valid.

use crate::app_state::LutDomain;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;

static BUNDLED_LUT_ROOT: OnceLock<PathBuf> = OnceLock::new();

#[derive(Debug, Clone, Deserialize)]
struct LutManifest {
    version: u32,
    categories: Vec<LutCategory>,
    luts: Vec<LutManifestEntry>,
}

#[derive(Debug, Clone, Deserialize)]
struct LutCategory {
    id: String,
    name_en: String,
    name_zh: String,
}

#[derive(Debug, Clone, Deserialize)]
struct LutManifestEntry {
    id: String,
    category: String,
    name_en: String,
    name_zh: String,
    file: String,
    #[serde(default)]
    default_domain: LutDomain,
    license: String,
    #[serde(default)]
    source: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BuiltinLutEntry {
    pub id: String,
    pub category: String,
    pub category_name_en: String,
    pub category_name_zh: String,
    pub name_en: String,
    pub name_zh: String,
    pub path: String,
    pub default_domain: LutDomain,
    pub license: String,
    pub source: String,
}

pub fn initialize(root: impl Into<PathBuf>) {
    let _ = BUNDLED_LUT_ROOT.set(root.into());
}

fn candidate_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(root) = BUNDLED_LUT_ROOT.get() {
        roots.push(root.clone());
    }
    if let Ok(current) = std::env::current_dir() {
        roots.push(current.join("assets").join("luts"));
    }
    if let Ok(executable) = std::env::current_exe() {
        if let Some(parent) = executable.parent() {
            roots.push(parent.join("assets").join("luts"));
            roots.push(parent.join("resources").join("assets").join("luts"));
            roots.push(
                parent
                    .join("..")
                    .join("Resources")
                    .join("assets")
                    .join("luts"),
            );
        }
    }
    roots
}

pub fn manifest_root() -> Option<PathBuf> {
    candidate_roots()
        .into_iter()
        .find(|root| root.join("manifest.json").is_file())
}

fn read_manifest(root: &Path) -> Result<LutManifest, String> {
    let path = root.join("manifest.json");
    let bytes = std::fs::read(&path)
        .map_err(|error| format!("Failed to read {}: {error}", path.display()))?;
    let manifest: LutManifest = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid {}: {error}", path.display()))?;
    if manifest.version != 1 {
        return Err(format!(
            "Unsupported LUT manifest version {} in {}",
            manifest.version,
            path.display()
        ));
    }
    Ok(manifest)
}

fn safe_bundled_file(root: &Path, file: &str) -> Result<PathBuf, String> {
    let relative = Path::new(file);
    if relative.as_os_str().is_empty()
        || relative
            .components()
            .any(|component| !matches!(component, Component::Normal(_) | Component::CurDir))
    {
        return Err(format!("Unsafe bundled LUT path: {file}"));
    }
    let path = root.join(relative);
    if !path.is_file() {
        return Err(format!("Bundled LUT is missing: {}", path.display()));
    }
    Ok(path)
}

fn comparable_lut_filename(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    lower
        .strip_suffix(".gz")
        .unwrap_or(lower.as_str())
        .to_string()
}

pub fn builtin_lut_entries(root: &Path) -> Result<Vec<BuiltinLutEntry>, String> {
    let manifest = read_manifest(root)?;
    let categories = manifest
        .categories
        .into_iter()
        .map(|category| (category.id.clone(), category))
        .collect::<std::collections::HashMap<_, _>>();
    let mut seen = HashSet::new();
    let mut entries = Vec::with_capacity(manifest.luts.len());
    for lut in manifest.luts {
        if !seen.insert(lut.id.clone()) {
            return Err(format!("Duplicate built-in LUT id: {}", lut.id));
        }
        let category = categories.get(&lut.category).ok_or_else(|| {
            format!(
                "LUT {} references unknown category {}",
                lut.id, lut.category
            )
        })?;
        if !lut.id.starts_with("builtin:") {
            return Err(format!(
                "Built-in LUT id must start with builtin:: {}",
                lut.id
            ));
        }
        if lut.license.trim().is_empty() {
            return Err(format!("LUT {} has no license record", lut.id));
        }
        let path = safe_bundled_file(root, &lut.file)?;
        entries.push(BuiltinLutEntry {
            id: lut.id,
            category: lut.category,
            category_name_en: category.name_en.clone(),
            category_name_zh: category.name_zh.clone(),
            name_en: lut.name_en,
            name_zh: lut.name_zh,
            path: path.to_string_lossy().to_string(),
            default_domain: lut.default_domain,
            license: lut.license,
            source: lut.source,
        });
    }
    Ok(entries)
}

fn resolve_lut_reference_in_root(root: &Path, reference: &str) -> Result<PathBuf, String> {
    let reference = reference.trim();
    if reference.is_empty() {
        return Err("LUT path is empty".to_string());
    }
    if reference.starts_with("builtin:") {
        let entries = builtin_lut_entries(root)?;
        return entries
            .into_iter()
            .find(|entry| entry.id == reference)
            .map(|entry| PathBuf::from(entry.path))
            .ok_or_else(|| format!("Unknown built-in LUT id: {reference}"));
    }
    let path = PathBuf::from(reference);
    if path.is_file() {
        return Ok(path);
    }
    let file_name = reference.replace('\\', "/");
    let file_name = file_name.rsplit('/').next().unwrap_or_default();
    if file_name.is_empty() {
        return Err(format!("LUT file was not found: {reference}"));
    }
    let matches = builtin_lut_entries(root)?
        .into_iter()
        .filter(|entry| {
            Path::new(&entry.path)
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| {
                    comparable_lut_filename(name) == comparable_lut_filename(file_name)
                })
        })
        .collect::<Vec<_>>();
    match matches.as_slice() {
        [entry] => Ok(PathBuf::from(&entry.path)),
        [] => Err(format!("LUT file was not found: {reference}")),
        _ => Err(format!(
            "LUT path {reference} matches more than one built-in file"
        )),
    }
}

pub fn resolve_lut_reference(reference: &str) -> Result<PathBuf, String> {
    let reference = reference.trim();
    if reference.is_empty() {
        return Err("LUT path is empty".to_string());
    }
    if !reference.starts_with("builtin:") && Path::new(reference).is_file() {
        return Ok(PathBuf::from(reference));
    }
    let root = manifest_root().ok_or_else(|| {
        "The built-in LUT catalog is unavailable (manifest.json was not found)".to_string()
    })?;
    resolve_lut_reference_in_root(&root, reference)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_catalog(name: &str, file_name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "nexfilm-lut-catalog-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(file_name), "LUT_3D_SIZE 2\n").unwrap();
        let manifest = serde_json::json!({
            "version": 1,
            "categories": [{
                "id": "test",
                "name_en": "Test",
                "name_zh": "Test ZH"
            }],
            "luts": [{
                "id": "builtin:test/identity",
                "category": "test",
                "name_en": "Identity",
                "name_zh": "Identity ZH",
                "file": file_name,
                "default_domain": "display_srgb",
                "license": "GPL-3.0-only",
                "source": "test"
            }]
        });
        let mut output = std::fs::File::create(root.join("manifest.json")).unwrap();
        output.write_all(manifest.to_string().as_bytes()).unwrap();
        root
    }

    #[test]
    fn catalog_exposes_stable_ids_and_bundled_paths() {
        let root = temp_catalog("valid", "identity.cube");
        let entries = builtin_lut_entries(&root).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].id, "builtin:test/identity");
        assert_eq!(entries[0].category_name_en, "Test");
        assert!(entries[0].path.ends_with("identity.cube"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn catalog_rejects_paths_that_escape_the_bundle() {
        let root = temp_catalog("escape", "identity.cube");
        let manifest = std::fs::read_to_string(root.join("manifest.json"))
            .unwrap()
            .replace("identity.cube", "../identity.cube");
        std::fs::write(root.join("manifest.json"), manifest).unwrap();
        let error = builtin_lut_entries(&root).unwrap_err();
        assert!(error.contains("Unsafe bundled LUT path"), "{error}");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn missing_old_builtin_path_falls_back_by_file_name() {
        let root = temp_catalog("fallback", "Kodak Test.cube");
        let resolved =
            resolve_lut_reference_in_root(&root, r"C:\OldInstall\assets\luts\kodak test.cube")
                .unwrap();
        assert_eq!(
            resolved.file_name().and_then(|name| name.to_str()),
            Some("Kodak Test.cube")
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn old_uncompressed_reference_falls_back_to_gzipped_bundle() {
        let root = temp_catalog("fallback-gz", "Kodak 2383.cube.gz");
        let resolved =
            resolve_lut_reference_in_root(&root, r"C:\OldInstall\assets\luts\Kodak 2383.cube")
                .unwrap();
        assert_eq!(
            resolved.file_name().and_then(|name| name.to_str()),
            Some("Kodak 2383.cube.gz")
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}
