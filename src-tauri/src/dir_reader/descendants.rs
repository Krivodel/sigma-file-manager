// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

use super::read::{describe_entry, should_skip_path, ReadEntryOptions};
use super::DirEntry;
use crate::utils::{
    is_hidden_from_metadata, is_online_only_from_metadata, is_system_from_metadata,
};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tokio_util::sync::CancellationToken;

static SEARCHES: LazyLock<Mutex<HashMap<String, CancellationToken>>> =
    LazyLock::new(Default::default);

#[tauri::command]
pub fn cancel_descendant_search(id: String) {
    if let Some(token) = SEARCHES.lock().unwrap().remove(&id) {
        token.cancel();
    }
}

#[tauri::command]
pub async fn search_descendants(
    id: String,
    root: String,
    needle: String,
    include_hidden: bool,
    include_system: bool,
    results: Channel<Vec<DirEntry>>,
) -> Result<(), String> {
    let token = CancellationToken::new();
    SEARCHES.lock().unwrap().insert(id.clone(), token.clone());
    let result = tauri::async_runtime::spawn_blocking(move || {
        scan(
            Path::new(&root),
            &needle,
            include_hidden,
            include_system,
            &token,
            |batch| results.send(batch).is_ok(),
        );
    })
    .await;
    SEARCHES.lock().unwrap().remove(&id);
    result.map_err(|error| error.to_string())
}

fn can_descend(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Never follow junctions or hydrate cloud placeholders.
        if metadata.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    metadata.is_dir() && !metadata.is_symlink() && !is_online_only_from_metadata(metadata)
}

fn scan(
    root: &Path,
    needle: &str,
    include_hidden: bool,
    include_system: bool,
    token: &CancellationToken,
    mut emit: impl FnMut(Vec<DirEntry>) -> bool,
) {
    let mut pending = vec![root.to_owned()];
    let mut batch = Vec::new();
    let mut last_flush = Instant::now();
    while let Some(folder) = pending.pop() {
        if token.is_cancelled() {
            return;
        }
        let Ok(entries) = fs::read_dir(&folder) else {
            continue;
        };
        for listed in entries.flatten() {
            if token.is_cancelled() {
                return;
            }
            if !batch.is_empty() && last_flush.elapsed() >= Duration::from_millis(100) {
                if !emit(std::mem::take(&mut batch)) {
                    return;
                }
                last_flush = Instant::now();
            }
            let path = listed.path();
            let Ok(metadata) = listed.metadata() else {
                continue;
            };
            if !include_hidden
                && (listed.file_name().to_string_lossy().starts_with('.')
                    || is_hidden_from_metadata(&path, &metadata))
                || !include_system && is_system_from_metadata(&metadata)
                || should_skip_path(&path)
                || crate::file_operations::is_active_stage(&path)
            {
                continue;
            }

            // Immediate children already come from the live directory view.
            if folder != root {
                if let Some(entry) = describe_entry(&path, &metadata, ReadEntryOptions::default()) {
                    if needle.is_empty()
                        || entry.name.to_lowercase().contains(needle)
                        || entry
                            .mime
                            .as_ref()
                            .is_some_and(|mime| mime.to_lowercase().contains(needle))
                    {
                        batch.push(entry);
                        if batch.len() >= 512 {
                            if !emit(std::mem::take(&mut batch)) {
                                return;
                            }
                            last_flush = Instant::now();
                        }
                    }
                }
            }
            if can_descend(&metadata) {
                pending.push(path);
            }
        }
    }
    if !batch.is_empty() && !token.is_cancelled() {
        emit(batch);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_search_filters_hidden_ancestors_and_skips_direct_results() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        for dir in ["one/two", ".hidden/sub"] {
            fs::create_dir_all(root.join(dir)).unwrap();
            fs::write(root.join(dir).join("Found.txt"), "test").unwrap();
        }
        fs::write(root.join("found.txt"), "").unwrap();
        fs::write(root.join("one/other.txt"), "").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root, root.join("one/loop")).unwrap();
        let token = CancellationToken::new();
        let count = |hidden| {
            let mut n = 0;
            scan(root, "found", hidden, false, &token, |batch| {
                n += batch.len();
                true
            });
            n
        };
        assert_eq!(count(false), 1);
        assert_eq!(count(true), 2);
        token.cancel();
        assert_eq!(count(true), 0);
    }
}
