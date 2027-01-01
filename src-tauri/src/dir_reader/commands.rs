// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

use super::drives;
use super::mount;
use super::mountable;
use super::network_shares;
use super::path_helpers;
use super::read::{self, DirItemCountOptions, ReadDirOptions};
use super::types::{
    DirContents, DirEntryItemCount, DirEntryLinkMetadata, DriveInfo, MountableDevice,
    NetworkShareParams,
};

#[tauri::command]
pub async fn read_dir(
    path: String,
    options: Option<ReadDirOptions>,
) -> Result<DirContents, String> {
    tauri::async_runtime::spawn_blocking(move || read::read_dir(path, options))
        .await
        .map_err(|join_error| format!("Failed to read directory: {join_error}"))?
}

#[tauri::command]
pub async fn read_dir_with_timeout(
    path: String,
    timeout_ms: Option<u64>,
    options: Option<ReadDirOptions>,
) -> Result<DirContents, String> {
    read::read_dir_with_timeout(path, timeout_ms.unwrap_or(5000), options).await
}

#[tauri::command]
pub async fn get_dir_entry_with_timeout(
    path: String,
    timeout_ms: Option<u64>,
) -> Result<super::types::DirEntry, String> {
    read::get_dir_entry_with_timeout(path, timeout_ms.unwrap_or(2500)).await
}

#[tauri::command]
pub async fn get_link_metadata_batch(
    paths: Vec<String>,
    options: Option<ReadDirOptions>,
) -> Result<Vec<DirEntryLinkMetadata>, String> {
    tauri::async_runtime::spawn_blocking(move || read::get_link_metadata_batch(paths, options))
        .await
        .map_err(|join_error| format!("Failed to read link metadata: {join_error}"))
}

#[tauri::command]
pub async fn get_dir_item_counts_batch(
    paths: Vec<String>,
    options: Option<DirItemCountOptions>,
) -> Result<Vec<DirEntryItemCount>, String> {
    tauri::async_runtime::spawn_blocking(move || read::get_dir_item_counts_batch(paths, options))
        .await
        .map_err(|join_error| format!("Failed to read directory item counts: {join_error}"))
}

#[tauri::command]
pub async fn resolve_windows_directory_shortcut(path: String) -> Result<Option<String>, String> {
    crate::blocking_command::run(move || read::resolve_windows_directory_shortcut(path)).await?
}

#[tauri::command]
pub async fn get_system_drives() -> Result<Vec<DriveInfo>, String> {
    tauri::async_runtime::spawn_blocking(drives::get_system_drives)
        .await
        .map_err(|join_error| format!("Failed to enumerate system drives: {join_error}"))?
}

#[tauri::command]
pub async fn get_mountable_devices() -> Result<Vec<MountableDevice>, String> {
    crate::blocking_command::run(mountable::get_mountable_devices).await?
}

#[tauri::command]
pub async fn mount_drive(device_path: String) -> Result<String, String> {
    crate::blocking_command::run(move || mount::mount_drive(device_path)).await?
}

#[tauri::command]
pub async fn unmount_drive(device_path: String, mount_point: String) -> Result<(), String> {
    crate::blocking_command::run(move || mount::unmount_drive(device_path, mount_point)).await?
}

#[tauri::command]
pub async fn disconnect_drive(
    device_path: String,
    mount_point: String,
    drive_type: String,
) -> Result<(), String> {
    crate::blocking_command::run(move || {
        mount::disconnect_drive(device_path, mount_point, drive_type)
    })
    .await?
}

#[tauri::command]
pub async fn mount_network_share(params: NetworkShareParams) -> Result<String, String> {
    crate::blocking_command::run(move || network_shares::mount_network_share(params)).await?
}

#[tauri::command]
pub fn get_parent_dir(path: String) -> Option<String> {
    path_helpers::get_parent_dir(path)
}

#[tauri::command]
pub async fn path_exists(path: String) -> Result<bool, String> {
    crate::blocking_command::run(move || path_helpers::path_exists(path)).await
}

#[tauri::command]
pub async fn path_is_regular_file(path: String) -> Result<bool, String> {
    crate::blocking_command::run(move || path_helpers::path_is_regular_file(path)).await
}

#[tauri::command]
pub async fn path_exists_with_timeout(path: String, timeout_ms: Option<u64>) -> Option<bool> {
    path_helpers::path_exists_with_timeout(path, timeout_ms.unwrap_or(2500)).await
}

#[tauri::command]
pub async fn paths_are_directories(paths: Vec<String>) -> Result<Vec<bool>, String> {
    crate::blocking_command::run(move || {
        paths
            .into_iter()
            .map(|path| {
                std::path::Path::new(&path)
                    .symlink_metadata()
                    .map(|meta| meta.is_dir())
                    .unwrap_or(false)
            })
            .collect()
    })
    .await
}

#[tauri::command]
pub async fn path_volume_is_case_sensitive(path: String) -> Result<bool, String> {
    crate::blocking_command::run(move || {
        super::path_volume::resolve_path_volume_case_sensitive(&path)
    })
    .await?
}

#[tauri::command]
pub async fn path_comparison_volume_roots() -> Result<Vec<String>, String> {
    crate::blocking_command::run(super::path_volume::resolve_path_comparison_volume_roots).await?
}
