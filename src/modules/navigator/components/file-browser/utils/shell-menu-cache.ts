// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { rememberStuckShellExtensions, type ShellExtension } from '@/composables/skipped-shell-extensions';
import { invoke } from '@tauri-apps/api/core';
import type { DirEntry } from '@/types/dir-entry';
import type { ShellContextMenuItem } from './shell-context-menu';

export interface ShellMenuResult {
  stuck_extensions?: ShellExtension[];
  success: boolean;
  items: ShellContextMenuItem[];
  error: string | null;
}

export interface ShellMenuSnapshot {
  legacy: ShellMenuResult;
  modern: ShellMenuResult;
}

export function shellMenuCacheKey(entries: DirEntry[]): string {
  // Access time and deferred item counts change during ordinary browsing and
  // must not invalidate an otherwise identical native selection.
  return JSON.stringify(entries.map(entry => [
    entry.path, entry.size, entry.modified_time, entry.created_time,
    entry.is_dir, entry.is_file, entry.is_symlink, entry.is_hidden,
    entry.is_system, entry.ext, entry.link_type, entry.link_target, entry.link_status,
  ]));
}

interface CacheEntry {
  value?: ShellMenuSnapshot;
  expiresAt: number;
  pending?: Promise<ShellMenuSnapshot>;
}

export function createShellMenuCache(
  loader: (paths: string[]) => Promise<ShellMenuSnapshot>,
  { maxEntries = 32, ttlMs = 30_000, now = () => Date.now() } = {},
) {
  const cache = new Map<string, CacheEntry>();

  return {
    clear() {
      // In-flight results are allowed to finish for their callers, but may not
      // repopulate the cache after an operation has changed the filesystem.
      cache.clear();
    },
    get(entries: DirEntry[]): {
      value?: ShellMenuSnapshot;
      pending?: Promise<ShellMenuSnapshot>;
    } {
      const key = shellMenuCacheKey(entries);
      const record = cache.get(key) ?? { expiresAt: 0 };
      cache.delete(key);
      cache.set(key, record);
      while (cache.size > maxEntries) cache.delete(cache.keys().next().value!);

      if (!record.pending && (!record.value || record.expiresAt <= now())) {
        const paths = entries.map(entry => entry.path);
        record.pending = Promise.resolve().then(() => loader(paths)).then((value) => {
          if (cache.get(key) === record) {
            if (value.legacy.success && value.modern.success) {
              record.value = value;
              record.expiresAt = now() + ttlMs;
              record.pending = undefined;
            }
            else {
              // Transient provider failures must be retried on the next open.
              cache.delete(key);
            }
          }

          return value;
        }, (error) => {
          if (cache.get(key) === record) cache.delete(key);
          throw error;
        });
      }

      // An expired result stays immediately usable while being refreshed. Its
      // command path is revalidated by the native backend before invocation.
      return {
        value: record.value,
        pending: record.pending,
      };
    },
  };
}

function failure(error: unknown): ShellMenuResult {
  return {
    success: false,
    items: [],
    error: String(error),
  };
}

export const shellMenuCache = createShellMenuCache(async (paths) => {
  const [legacy, modern] = await Promise.all([
    invoke<ShellMenuResult>('get_shell_context_menu', { filePaths: paths }).catch(failure),
    invoke<ShellMenuResult>('get_modern_context_menu', { filePaths: paths }).catch(failure),
  ]);
  for (const result of [legacy, modern]) {
    if (result.stuck_extensions?.length) void rememberStuckShellExtensions(result.stuck_extensions);
  }
  return {
    legacy,
    modern,
  };
});
