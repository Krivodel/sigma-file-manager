// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

use std::fs;
use std::io::Read;
use std::path::Path;
use tokio::io::AsyncWriteExt;

use crate::utils::unique_path_with_index;

fn verify_file_readable(path: &Path) -> bool {
    fs::File::open(path)
        .and_then(|mut file| {
            let mut buf = [0u8; 1];
            file.read_exact(&mut buf)
        })
        .is_ok()
}

async fn wait_until_file_readable(path: &Path) -> Result<(), String> {
    for _ in 0..50 {
        if verify_file_readable(path) {
            return Ok(());
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    Err(format!(
        "File not readable after retries: {}",
        path.display()
    ))
}

#[tauri::command]
pub async fn resolve_background_source_to_cache(
    url: String,
    cache_dir: String,
    filename: String,
) -> Result<String, String> {
    download_to_dir(&url, &cache_dir, &filename, None).await
}

#[tauri::command]
pub async fn download_url_to_path(
    url: String,
    dest_path: String,
    replace: Option<bool>,
) -> Result<String, String> {
    let path = Path::new(&dest_path);
    let parent = path
        .parent()
        .ok_or_else(|| "Invalid destination path".to_string())?;
    let filename = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("image.jpg");
    download_to_dir(&url, parent.to_string_lossy().as_ref(), filename, replace).await
}

async fn download_to_dir(
    url: &str,
    dir: &str,
    filename: &str,
    replace: Option<bool>,
) -> Result<String, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("URL must be http or https".to_string());
    }

    let cache_path = Path::new(dir);
    if !cache_path.exists() {
        fs::create_dir_all(cache_path)
            .map_err(|error| format!("Failed to create directory: {}", error))?;
    }

    let dest_path = cache_path.join(filename);

    if replace.is_none() && dest_path.exists() {
        return Ok(dest_path.to_string_lossy().to_string());
    }

    let mut response = reqwest::get(url)
        .await
        .map_err(|error| format!("Failed to download: {}", error))?;

    if !response.status().is_success() {
        return Err(format!(
            "Download failed with status: {}",
            response.status()
        ));
    }

    // Only publish complete downloads. An interrupted replacement leaves the
    // old file intact, and a late collision cannot overwrite an unrelated file.
    let pending = tempfile::NamedTempFile::new_in(cache_path).map_err(|e| e.to_string())?;
    let (file, pending_path) = pending.into_parts();
    let mut file = tokio::fs::File::from_std(file);
    while let Some(bytes) = response.chunk().await.map_err(|e| e.to_string())? {
        file.write_all(&bytes).await.map_err(|e| e.to_string())?;
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
    if replace == Some(true) {
        if let Ok(metadata) = fs::symlink_metadata(&dest_path) {
            if !metadata.is_file() {
                return Err(format!("Cannot replace {}", dest_path.display()));
            }
        }
        pending_path
            .persist(&dest_path)
            .map_err(|e| e.to_string())?;
    } else {
        pending_path
            .persist_noclobber(&dest_path)
            .map_err(|e| e.to_string())?;
    }

    Ok(dest_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn copy_files_to_backgrounds(
    source_paths: Vec<String>,
    destination_path: String,
) -> Result<Vec<String>, String> {
    let destination = Path::new(&destination_path);

    if !destination.exists() {
        fs::create_dir_all(destination)
            .map_err(|error| format!("Failed to create directory: {}", error))?;
    }

    if !destination.is_dir() {
        return Err("Destination is not a directory".to_string());
    }

    let mut copied_paths: Vec<String> = Vec::new();

    for source_path_str in &source_paths {
        let source = Path::new(source_path_str);

        if !source.exists() || !source.is_file() {
            continue;
        }

        let file_name = source
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| "Invalid source path".to_string())?;

        let unique_dest =
            unique_path_with_index(&destination.join(file_name), 1, "file", None, None);

        fs::copy(source, &unique_dest).map_err(|error| format!("Failed to copy: {}", error))?;

        wait_until_file_readable(&unique_dest).await?;
        copied_paths.push(unique_dest.to_string_lossy().to_string());
    }

    Ok(copied_paths)
}
