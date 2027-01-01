// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { invoke } from '@tauri-apps/api/core';
import { recordMovedPaths } from '@/composables/record-moved-paths';
import { recordRenamedPath, recordStrandedRename } from '@/composables/record-renamed-path';
import { i18n } from '@/localization';
import type { FileOperationResult, MovedPathPair } from '@/stores/runtime/clipboard';
import { useDirSizesStore } from '@/stores/runtime/dir-sizes';
import { usePlatformStore } from '@/stores/runtime/platform';
import { useUserSettingsStore } from '@/stores/storage/user-settings';
import { useUserStatsStore } from '@/stores/storage/user-stats';
import { useWorkspacesStore } from '@/stores/storage/workspaces';
import { getParentDirectory, getPathLeafName } from '@/utils/normalize-path';
import { normalizePathForComparison } from '@/utils/file-operation-paths';
import type { UndoAction } from '@/utils/operation-toast';
import { useFileOperationUndoStore } from '@/stores/runtime/file-operation-undo';
import { isNotificationAllowed } from '@/utils/notification-preferences';
import { showOperationToast } from '@/utils/operation-toast';

async function refreshDirectories(directoryPaths: string[]) {
  const uniquePaths = [...new Set(directoryPaths)];
  await useDirSizesStore().invalidate(uniquePaths);
  useWorkspacesStore().handleDirectoryContentsChanged(uniquePaths);
}

export function createRenameUndo(oldPath: string, newPath: string): UndoAction {
  return async () => {
    const result = await invoke<FileOperationResult>('rename_item', {
      sourcePath: newPath,
      newName: getPathLeafName(oldPath),
    });

    if (!result.success) {
      await recordStrandedRename(result);
      throw new Error(result.error ?? i18n.global.t('notifications.failedToRenameItem'));
    }

    await recordRenamedPath(newPath, oldPath);
  };
}

export function rememberRenameUndo(oldPath: string, newPath: string) {
  if (isNotificationAllowed('rename')) {
    showOperationToast({
      category: 'rename',
      title: i18n.global.t('notifications.renamed'),
      paths: {
        sources: [oldPath],
        destination: newPath,
      },
      undo: createRenameUndo(oldPath, newPath),
    });
    return;
  }

  useFileOperationUndoStore().remember(createRenameUndo(oldPath, newPath), [oldPath]);
}

export function createMoveUndo(movedPaths: MovedPathPair[]): UndoAction | null {
  if (movedPaths.length === 0) return null;
  // A merged folder can include both its children and a parent remap onto
  // an already existing destination. That parent is not an exclusive move.
  const sources = new Set(movedPaths.map(pair => normalizePathForComparison(pair.from)));

  for (const source of sources) {
    let separator = source.lastIndexOf('/');

    while (separator > 0) {
      if (sources.has(source.slice(0, separator))) return null;
      separator = source.lastIndexOf('/', separator - 1);
    }
  }

  let remaining = [...movedPaths];

  return async () => {
    const result = await invoke<FileOperationResult>('restore_moved_items', { movedPaths: remaining });
    const restored = result.moved_paths ?? [];

    if (restored.length) {
      await recordMovedPaths(restored);
      const restoredPairs = new Set(restored.map(back =>
        `${normalizePathForComparison(back.from)}\0${normalizePathForComparison(back.to)}`));
      remaining = remaining.filter(pair => !restoredPairs.has(
        `${normalizePathForComparison(pair.to)}\0${normalizePathForComparison(pair.from)}`,
      ));
    }

    await refreshDirectories(movedPaths.flatMap(movedPath => [
      getParentDirectory(movedPath.from),
      getParentDirectory(movedPath.to),
    ]));
    if (remaining.length) throw new Error(result.error ?? i18n.global.t('notifications.undoFailed'));
  };
}

export function createTrashUndo(trashedPaths: string[]): UndoAction | null {
  if (trashedPaths.length === 0 || usePlatformStore().isMacOS) {
    return null;
  }

  const userStatsStore = useUserStatsStore();
  const userSettingsStore = useUserSettingsStore();
  const storedItems = userStatsStore.getItemsUnderPaths(trashedPaths);
  const folderSettings = userSettingsStore.getFolderSettingsUnderPaths(trashedPaths);

  return async () => {
    await invoke('restore_trashed_items', { paths: trashedPaths });
    await userStatsStore.restoreItems(storedItems);
    await userSettingsStore.restoreFolderSettings(folderSettings);
    await refreshDirectories(trashedPaths.map(path => getParentDirectory(path)));
  };
}
