// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import type { MoveFollower } from '@/composables/file-operation-undo';
// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { useDirSizesStore } from '@/stores/runtime/dir-sizes';
import { useCopyMoveWithConflicts } from '@/composables/use-copy-move-with-conflicts';

export function useFileDropOperation() {
  const dirSizesStore = useDirSizesStore();
  const {
    performCopyMoveWithConflicts,
    conflictDialogState,
    handleConflictResolution,
    handleConflictCancel,
    topLevelNameConflictDialogState,
    handleTopLevelNameConflictRename,
    handleTopLevelNameConflictMerge,
    handleTopLevelNameConflictCancel,
  } = useCopyMoveWithConflicts();

  async function performDropWithPaths(
    sourcePaths: string[],
    targetPath: string,
    operation: 'copy' | 'move',
    follower?: MoveFollower,
  ): Promise<{
    transferred: boolean;
    destinationPaths: string[];
  }> {
    const result = await performCopyMoveWithConflicts(sourcePaths, targetPath, operation, follower);

    if (!result || result.cancelled) {
      return {
        transferred: false,
        destinationPaths: [],
      };
    }

    if (result.copiedCount === 0) {
      return {
        transferred: false,
        destinationPaths: [],
      };
    }

    const sourcesForSizes = sourcePaths.map((path, index) => ({
      path,
      is_dir: result.sourcePathIsDir[index] ?? false,
    }));
    await dirSizesStore.refreshSizesAfterCopyMove(sourcesForSizes, targetPath, [targetPath]);
    return {
      transferred: true,
      destinationPaths: result.destinationPaths ?? [],
    };
  }

  async function performDrop(sourcePaths: string[], targetPath: string, operation: 'copy' | 'move', follower?: MoveFollower): Promise<boolean> {
    return (await performDropWithPaths(sourcePaths, targetPath, operation, follower)).transferred;
  }

  return {
    conflictDialogState,
    handleConflictResolution,
    handleConflictCancel,
    topLevelNameConflictDialogState,
    handleTopLevelNameConflictRename,
    handleTopLevelNameConflictMerge,
    handleTopLevelNameConflictCancel,
    performDrop,
    performDropWithPaths,
  };
}
