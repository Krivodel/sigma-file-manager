// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

use super::{GetAssociatedProgramsResult, GetShellContextMenuResult};
use crate::blocking_command::run;

#[tauri::command]
pub async fn get_associated_programs(
    file_path: String,
) -> Result<GetAssociatedProgramsResult, String> {
    run(move || super::get_associated_programs(file_path)).await
}

#[tauri::command]
pub async fn get_shell_context_menu(
    file_paths: Vec<String>,
) -> Result<GetShellContextMenuResult, String> {
    run(move || super::get_shell_context_menu(file_paths)).await
}

#[tauri::command]
pub async fn get_modern_context_menu(
    file_paths: Vec<String>,
) -> Result<GetShellContextMenuResult, String> {
    run(move || super::get_modern_context_menu(file_paths)).await
}
