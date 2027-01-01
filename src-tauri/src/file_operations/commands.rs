// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

use super::{FileOperationResult, PathResolution};
use crate::blocking_command::run;

#[tauri::command]
pub async fn copy_items(
    source_paths: Vec<String>,
    destination_path: String,
    conflict_resolution: Option<String>,
    per_path_resolutions: Option<Vec<PathResolution>>,
) -> Result<FileOperationResult, String> {
    run(move || {
        super::copy_items(
            source_paths,
            destination_path,
            conflict_resolution,
            per_path_resolutions,
        )
    })
    .await
}

#[tauri::command]
pub async fn move_items(
    source_paths: Vec<String>,
    destination_path: String,
    conflict_resolution: Option<String>,
    per_path_resolutions: Option<Vec<PathResolution>>,
) -> Result<FileOperationResult, String> {
    run(move || {
        super::move_items(
            source_paths,
            destination_path,
            conflict_resolution,
            per_path_resolutions,
        )
    })
    .await
}

#[tauri::command]
pub async fn delete_items(
    paths: Vec<String>,
    use_trash: bool,
) -> Result<FileOperationResult, String> {
    run(move || super::delete_items(paths, use_trash)).await
}

#[tauri::command]
pub async fn rename_item(
    source_path: String,
    new_name: String,
) -> Result<FileOperationResult, String> {
    run(move || super::rename_item(source_path, new_name)).await
}

#[tauri::command]
pub async fn ensure_directory(directory_path: String) -> Result<FileOperationResult, String> {
    run(move || super::ensure_directory(directory_path)).await
}

#[tauri::command]
pub async fn create_item(
    directory_path: String,
    name: String,
    is_directory: bool,
) -> Result<FileOperationResult, String> {
    run(move || super::create_item(directory_path, name, is_directory)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(flavor = "current_thread")]
    async fn filesystem_commands_complete_off_the_event_loop() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source").to_string_lossy().into_owned();
        let copied = temp.path().join("copied").to_string_lossy().into_owned();
        let moved = temp.path().join("moved").to_string_lossy().into_owned();
        for directory in [&source, &copied, &moved] {
            assert!(ensure_directory(directory.clone()).await.unwrap().success);
        }
        assert!(
            create_item(source.clone(), "one.txt".into(), false)
                .await
                .unwrap()
                .success
        );
        let original = format!("{source}/one.txt");
        let copy = copy_items(vec![original.clone()], copied.clone(), None, None)
            .await
            .unwrap();
        assert!(copy.success && copy.destination_paths.len() == 1);
        let transfer = move_items(copy.destination_paths, moved.clone(), None, None)
            .await
            .unwrap();
        assert!(transfer.success && transfer.moved_paths.len() == 1);
        assert!(
            rename_item(transfer.destination_paths[0].clone(), "renamed.txt".into())
                .await
                .unwrap()
                .success
        );
        let destination = format!("{moved}/renamed.txt");
        assert!(
            delete_items(vec![destination.clone()], false)
                .await
                .unwrap()
                .success
        );
        assert!(!std::path::Path::new(&destination).exists());
        assert!(std::path::Path::new(&original).exists());
    }
}
