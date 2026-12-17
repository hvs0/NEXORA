use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Non-secret preferences. Stored as JSON in the app config folder. Secrets never go here.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub api_base_url: String,
    pub background_mode: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            api_base_url: "http://localhost:4000/api/v1".to_string(),
            background_mode: false,
        }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Settings {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> AppResult<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(self).map_err(|e| AppError::msg(e.to_string()))?;
        std::fs::write(path, json)?;
        Ok(())
    }

    /// Validates and normalises a base URL: http(s) only, no trailing slash.
    pub fn validate_base_url(raw: &str) -> AppResult<String> {
        let trimmed = raw.trim().trim_end_matches('/');
        let ok = trimmed.starts_with("http://") || trimmed.starts_with("https://");
        if !ok || trimmed.len() < 12 {
            return Err(AppError::msg("API base URL must start with http:// or https://"));
        }
        Ok(trimmed.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_url_is_normalised() {
        assert_eq!(
            Settings::validate_base_url(" http://localhost:4000/api/v1/ ").unwrap(),
            "http://localhost:4000/api/v1"
        );
        assert!(Settings::validate_base_url("ftp://x.example.com").is_err());
        assert!(Settings::validate_base_url("http://").is_err());
    }

    #[test]
    fn settings_round_trip_and_default_on_missing() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("settings.json");
        assert_eq!(Settings::load(&p), Settings::default());
        let s = Settings { api_base_url: "https://api.example.com/api/v1".into(), background_mode: true };
        s.save(&p).unwrap();
        assert_eq!(Settings::load(&p), s);
    }
}
