// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { describe, expect, it, vi } from 'vitest';
import type { DirEntry } from '@/types/dir-entry';
import { createShellMenuCache, shellMenuCacheKey, type ShellMenuSnapshot } from '../shell-menu-cache';

function entry(path = 'F:/a.txt'): DirEntry {
  return {
    path,
    name: 'a.txt',
    size: 0,
    modified_time: 1,
    created_time: 1,
    accessed_time: 1,
    is_file: true,
    is_dir: false,
    is_hidden: false,
    is_symlink: false,
    ext: 'txt',
    mime: null,
    item_count: null,
  };
}

function snapshot(): ShellMenuSnapshot {
  return {
    legacy: {
      success: true,
      items: [],
      error: null,
    },
    modern: {
      success: true,
      items: [],
      error: null,
    },
  };
}

describe('shell menu cache', () => {
  it('reuses completed results synchronously across menu instances', async () => {
    const result = snapshot();
    const loader = vi.fn().mockResolvedValue(result);
    const cache = createShellMenuCache(loader);
    await cache.get([entry()]).pending;
    expect(cache.get([{ ...entry() }])).toEqual({
      value: result,
      pending: undefined,
    });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('shares in-flight requests for the same selection', async () => {
    const loader = vi.fn().mockResolvedValue(snapshot());
    const cache = createShellMenuCache(loader);
    const first = cache.get([entry()]);
    expect(cache.get([entry()]).pending).toBe(first.pending);
    await first.pending;
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('keys by the entire ordered selection and relevant filesystem metadata', async () => {
    const loader = vi.fn().mockResolvedValue(snapshot());
    const cache = createShellMenuCache(loader);
    const a = entry();
    const b = entry('F:/b.txt');

    for (const selection of [[a], [b], [a, b], [b, a], [{
      ...a,
      modified_time: 2,
    }], [{
      ...a,
      size: 10,
    }], [{
      ...a,
      link_target: 'F:/new.txt',
    }]]) {
      await cache.get(selection).pending;
    }

    expect(loader).toHaveBeenCalledTimes(7);
    expect(shellMenuCacheKey([{
      ...a,
      accessed_time: 200,
      item_count: 25,
    }])).toBe(shellMenuCacheKey([a]));
  });

  it('keeps expired commands visible while sharing one background refresh', async () => {
    let time = 0;
    const old = snapshot();
    const fresh = snapshot();
    const loader = vi.fn().mockResolvedValueOnce(old).mockResolvedValueOnce(fresh);
    const cache = createShellMenuCache(loader, {
      ttlMs: 10,
      now: () => time,
    });
    await cache.get([entry()]).pending;
    time = 10;
    const refresh = cache.get([entry()]);
    expect(refresh.value).toBe(old);
    expect(cache.get([entry()]).pending).toBe(refresh.pending);
    await refresh.pending;
    expect(cache.get([entry()]).value).toBe(fresh);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it.each(['legacy', 'modern'] as const)('retries a failed %s provider instead of caching a partial result forever', async (provider) => {
    const partial = snapshot();
    partial[provider].success = false;
    const loader = vi.fn().mockResolvedValueOnce(partial).mockResolvedValueOnce(snapshot());
    const cache = createShellMenuCache(loader);
    await cache.get([entry()]).pending;
    await cache.get([entry()]).pending;
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('retries rejected requests', async () => {
    const loader = vi.fn().mockRejectedValueOnce(new Error('Disconnected')).mockResolvedValueOnce(snapshot());
    const cache = createShellMenuCache(loader);
    await expect(cache.get([entry()]).pending).rejects.toThrow('Disconnected');
    await cache.get([entry()]).pending;
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('bounds cached selections with LRU eviction', async () => {
    const loader = vi.fn().mockResolvedValue(snapshot());
    const cache = createShellMenuCache(loader, { maxEntries: 2 });
    await cache.get([entry('F:/a')]).pending;
    await cache.get([entry('F:/b')]).pending;
    cache.get([entry('F:/a')]);
    await cache.get([entry('F:/c')]).pending;
    expect(cache.get([entry('F:/a')]).pending).toBeUndefined();
    await cache.get([entry('F:/b')]).pending;
    expect(loader).toHaveBeenCalledTimes(4);
  });

  it('does not let cleared or evicted in-flight requests overwrite a newer request', async () => {
    const pending: Array<(value: ShellMenuSnapshot) => void> = [];
    const cache = createShellMenuCache(() => new Promise(resolve => pending.push(resolve)));
    const old = cache.get([entry()]);
    await Promise.resolve();
    cache.clear();
    const current = cache.get([entry()]);
    await Promise.resolve();
    const fresh = snapshot();
    pending[1](fresh);
    await current.pending;
    pending[0](snapshot());
    await old.pending;
    expect(cache.get([entry()]).value).toBe(fresh);
  });
});
