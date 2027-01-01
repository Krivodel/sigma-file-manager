// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useFileOperationUndoStore } from '../file-operation-undo';

describe('shared file operation undo history', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('undoes mixed file operations in reverse order', async () => {
    const store = useFileOperationUndoStore();
    const actions: string[] = [];
    store.remember(async () => {
      actions.push('trash');
    }, ['/deleted']);
    store.remember(async () => {
      actions.push('move');
    }, ['/original']);
    expect(await store.undoLast()).toEqual(['/original']);
    expect(await store.undoLast()).toEqual(['/deleted']);
    expect(actions).toEqual(['move', 'trash']);
    expect(await store.undoLast()).toEqual([]);
  });

  it('does not repeat an operation already undone with its notification button', async () => {
    const store = useFileOperationUndoStore();
    const action = vi.fn(async () => {});
    const button = store.remember(action, ['/old'])!;
    await button();
    await button();
    expect(await store.undoLast()).toEqual([]);
    expect(action).toHaveBeenCalledOnce();
  });

  it('keeps failures available for retry', async () => {
    const store = useFileOperationUndoStore();
    const action = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('occupied')).mockResolvedValue(undefined);
    store.remember(action, ['/old']);
    await expect(store.undoLast()).rejects.toThrow('occupied');
    expect(await store.undoLast()).toEqual(['/old']);
  });

  it('does not register an inverse operation while undo is running', async () => {
    const store = useFileOperationUndoStore();
    store.remember(async () => {
      expect(store.remember(async () => {}, ['/new'])).toBeNull();
    }, ['/old']);
    await store.undoLast();
    expect(await store.undoLast()).toEqual([]);
  });

  it('shares an in-flight undo between repeated keypresses', async () => {
    const store = useFileOperationUndoStore();
    let finish!: () => void;
    const action = vi.fn(() => new Promise<void>((resolve) => {
      finish = resolve;
    }));
    store.remember(action, ['/old']);
    const first = store.undoLast();
    const second = store.undoLast();
    await Promise.resolve();
    finish();
    expect(await first).toEqual(['/old']);
    expect(await second).toEqual(['/old']);
    expect(action).toHaveBeenCalledOnce();
  });
});
