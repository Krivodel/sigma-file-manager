// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useFileOperationUndoStore } from '@/stores/runtime/file-operation-undo';
import {
  createMoveUndo,
  createRenameUndo,
  createTrashUndo,
  rememberRenameUndo,
} from '@/composables/file-operation-undo';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: vi.fn(),
  startJob: vi.fn(),
  recordMovedPaths: vi.fn(),
  recordRenamedPath: vi.fn(),
  recordStrandedRename: vi.fn(),
  handleDirectoryContentsChanged: vi.fn(),
  restoreItems: vi.fn(),
  restoreFolderSettings: vi.fn(),
  platform: { isMacOS: false },
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@/localization', () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock('@/utils/operation-toast', () => ({ showOperationToast: mocks.toast }));
vi.mock('@/composables/record-moved-paths', () => ({ recordMovedPaths: mocks.recordMovedPaths }));
vi.mock('@/composables/record-renamed-path', () => ({
  recordRenamedPath: mocks.recordRenamedPath,
  recordStrandedRename: mocks.recordStrandedRename,
}));
vi.mock('@/stores/runtime/copy-move-jobs', () => ({
  useCopyMoveJobsStore: () => ({ startJob: mocks.startJob }),
}));
vi.mock('@/stores/runtime/dir-sizes', () => ({
  useDirSizesStore: () => ({ invalidate: vi.fn() }),
}));
vi.mock('@/stores/runtime/platform', () => ({ usePlatformStore: () => mocks.platform }));
vi.mock('@/stores/storage/workspaces', () => ({
  useWorkspacesStore: () => ({
    handleDirectoryContentsChanged: mocks.handleDirectoryContentsChanged,
  }),
}));
vi.mock('@/stores/storage/user-stats', () => ({
  useUserStatsStore: () => ({
    getItemsUnderPaths: () => 'stored items',
    restoreItems: mocks.restoreItems,
  }),
}));
vi.mock('@/stores/storage/user-settings', () => ({
  useUserSettingsStore: () => ({
    getFolderSettingsUnderPaths: () => 'folder settings',
    restoreFolderSettings: mocks.restoreFolderSettings,
  }),
}));

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  mocks.platform.isMacOS = false;
});

describe('rename undo', () => {
  it('records a silent rename that Ctrl+Z can restore', async () => {
    mocks.invoke.mockResolvedValue({ success: true });
    rememberRenameUndo('/docs/old.txt', '/docs/new.txt');
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(await useFileOperationUndoStore().undoLast()).toEqual(['/docs/old.txt']);
    expect(mocks.invoke).toHaveBeenCalledWith('rename_item', {
      sourcePath: '/docs/new.txt',
      newName: 'old.txt',
    });
    expect(mocks.recordRenamedPath).toHaveBeenCalledWith('/docs/new.txt', '/docs/old.txt');
  });

  it('renames the item back', async () => {
    mocks.invoke.mockResolvedValue({ success: true });

    await createRenameUndo('/docs/old.txt', '/docs/new.txt')();

    expect(mocks.invoke).toHaveBeenCalledWith('rename_item', {
      sourcePath: '/docs/new.txt',
      newName: 'old.txt',
    });
    expect(mocks.recordRenamedPath).toHaveBeenCalledWith('/docs/new.txt', '/docs/old.txt');
  });

  it('reports a failed rename without recording it', async () => {
    mocks.invoke.mockResolvedValue({
      success: false,
      error: 'taken',
    });

    await expect(createRenameUndo('/docs/old.txt', '/docs/new.txt')()).rejects.toThrow('taken');
    expect(mocks.recordRenamedPath).not.toHaveBeenCalled();
  });
});

describe('move undo', () => {
  it('restores exact original names and records the reverse move', async () => {
    const pairs = [{
      from: '/one/a.txt',
      to: '/target/a (1).txt',
    }, {
      from: '/two/b.txt',
      to: '/target/b.txt',
    }];
    const restored = pairs.map(pair => ({
      from: pair.to,
      to: pair.from,
    }));
    mocks.invoke.mockResolvedValue({
      success: true,
      moved_paths: restored,
    });
    await createMoveUndo(pairs)?.();
    expect(mocks.invoke).toHaveBeenCalledWith('restore_moved_items', { movedPaths: pairs });
    expect(mocks.recordMovedPaths).toHaveBeenCalledWith(restored);
    expect(mocks.handleDirectoryContentsChanged).toHaveBeenCalledWith(['/one', '/target', '/two']);
  });

  it('retries only items that were not restored on a partial failure', async () => {
    const pairs = [{
      from: '/one/a.txt',
      to: '/target/a.txt',
    }, {
      from: '/two/b.txt',
      to: '/target/b.txt',
    }];
    mocks.invoke.mockResolvedValueOnce({
      success: false,
      error: 'occupied',
      moved_paths: [{
        from: '/target/a.txt',
        to: '/one/a.txt',
      }],
    });
    const undo = createMoveUndo(pairs)!;
    await expect(undo()).rejects.toThrow('occupied');
    mocks.invoke.mockResolvedValueOnce({
      success: true,
      moved_paths: [{
        from: '/target/b.txt',
        to: '/two/b.txt',
      }],
    });
    await undo();
    expect(mocks.invoke).toHaveBeenLastCalledWith('restore_moved_items', { movedPaths: [pairs[1]] });
  });

  it('does not offer undo for an empty operation', () => {
    expect(createMoveUndo([])).toBeNull();
  });

  it('does not treat a merged destination folder as an exclusively moved folder', () => {
    expect(createMoveUndo([
      {
        from: '/one/folder/a.txt',
        to: '/target/folder/a.txt',
      },
      {
        from: '/one/folder',
        to: '/target/folder',
      },
    ])).toBeNull();
  });
});

describe('trash undo', () => {
  it('restores the items and what was stored about them', async () => {
    mocks.invoke.mockResolvedValue(undefined);

    await createTrashUndo(['/docs/a.txt'])?.();

    expect(mocks.invoke).toHaveBeenCalledWith('restore_trashed_items', { paths: ['/docs/a.txt'] });
    expect(mocks.restoreItems).toHaveBeenCalledWith('stored items');
    expect(mocks.restoreFolderSettings).toHaveBeenCalledWith('folder settings');
    expect(mocks.handleDirectoryContentsChanged).toHaveBeenCalledWith(['/docs']);
  });

  it('keeps stored data removed when the restore fails', async () => {
    mocks.invoke.mockRejectedValue('not found');

    await expect(createTrashUndo(['/docs/a.txt'])?.()).rejects.toBe('not found');
    expect(mocks.restoreItems).not.toHaveBeenCalled();
  });

  it('is not offered on macOS', () => {
    mocks.platform.isMacOS = true;

    expect(createTrashUndo(['/docs/a.txt'])).toBeNull();
  });
});
