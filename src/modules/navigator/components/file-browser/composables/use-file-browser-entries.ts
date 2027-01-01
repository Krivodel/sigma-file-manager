// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  computed, shallowRef, watch, type Ref, type ComputedRef,
} from 'vue';
import { Channel, invoke } from '@tauri-apps/api/core';
import { isArchiveLocation } from '@/utils/archive-paths';
import { isVirtualLocationPath } from '@/utils/virtual-locations';
import type { DirEntry } from '@/types/dir-entry';
import type { ListSortColumn, ListSortDirection } from '@/types/user-settings';
import { useDirSizesStore } from '@/stores/runtime/dir-sizes';
import { useItemCountsStore } from '@/stores/runtime/item-counts';
import { useLinkMetadataStore } from '@/stores/runtime/link-metadata';
import { useMediaDetailsStore } from '@/stores/runtime/media-details';
import { useUserStatsStore } from '@/stores/storage/user-stats';
import {
  sortFileBrowserEntries,
  type FileBrowserEntrySortTagContext,
} from '@/modules/navigator/components/file-browser/utils/file-browser-sort';
import { isLinkMetadataSortColumn } from '@/modules/navigator/components/file-browser/utils/file-browser-sort-columns';
import {
  createFileBrowserQuickSearchCache,
  createFileBrowserQuickSearchMatcher,
} from '@/modules/navigator/components/file-browser/utils/file-browser-entry-quick-search';
import { isMediaListColumnId } from '@/utils/media-details';
import { isAlwaysHiddenWindowsSystemEntry } from '@/utils/is-always-hidden-windows-system-entry';

type DirectoryContents = {
  path?: string;
  entries: DirEntry[];
};

export function useFileBrowserEntries(
  dirContents: Ref<DirectoryContents | null>,
  filterQuery: Ref<string>,
  showHiddenFiles: Ref<boolean>,
  showSystemFiles: Ref<boolean>,
  sortColumn: Ref<ListSortColumn | null>,
  sortDirection: Ref<ListSortDirection>,
  applySort: ComputedRef<boolean>,
) {
  const dirSizesStore = useDirSizesStore();
  const itemCountsStore = useItemCountsStore();
  const linkMetadataStore = useLinkMetadataStore();
  const mediaDetailsStore = useMediaDetailsStore();
  const userStatsStore = useUserStatsStore();
  const quickSearchCache = shallowRef(createFileBrowserQuickSearchCache());

  watch(dirContents, () => {
    quickSearchCache.value = createFileBrowserQuickSearchCache();
  });

  const descendants = shallowRef<DirEntry[]>([]);
  const isSearching = shallowRef(false);

  watch([dirContents, filterQuery, showHiddenFiles, showSystemFiles], ([contents, value, includeHidden, includeSystem], _, onCleanup) => {
    descendants.value = [];
    isSearching.value = false;
    const root = contents?.path;
    const query = value.trim();
    if (!root || !query || isVirtualLocationPath(root) || isArchiveLocation(root)) return;

    let cancelled = false;
    let running = false;
    let publishTimer: ReturnType<typeof setTimeout> | undefined;
    const id = crypto.randomUUID();
    const matches: DirEntry[] = [];

    function publish() {
      publishTimer = undefined;
      descendants.value = matches.slice();
    }

    const timer = setTimeout(async () => {
      running = true;
      isSearching.value = true;
      const matchesSearch = createFileBrowserQuickSearchMatcher(query, dirSizesStore);
      // Narrow ordinary name searches before IPC. Structured queries use the full local matcher.
      const needle = /^[\p{L}_.-]+$/u.test(query) ? query.toLowerCase() : '';
      const results = new Channel<DirEntry[]>((batch) => {
        if (cancelled) return;
        for (const entry of batch) {
          if (matchesSearch(entry)) matches.push(entry);
        }
        if (!publishTimer && matches.length !== descendants.value.length) {
          publishTimer = setTimeout(publish, 200);
        }
      });
      try {
        await invoke('search_descendants', { id, root, needle, includeHidden, includeSystem, results });
      }
      catch (error) {
        if (!cancelled) console.warn('Subfolder search failed', error);
      }
      finally {
        running = false;
        if (!cancelled) {
          isSearching.value = false;
          if (publishTimer) {
            clearTimeout(publishTimer);
            publish();
          }
        }
      }
    }, 200);

    onCleanup(() => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(publishTimer);
      if (running) void invoke('cancel_descendant_search', { id }).catch(console.warn);
    });
  }, { immediate: true });

  function isHiddenFile(entry: DirEntry): boolean {
    return entry.is_hidden || entry.name.startsWith('.');
  }

  const entries = computed(() => {
    if (!dirContents.value) return [];
    const includeHidden = showHiddenFiles.value;
    const query = filterQuery.value;
    const matchesSearch = query.trim()
      ? createFileBrowserQuickSearchMatcher(query, dirSizesStore, quickSearchCache.value)
      : null;

    let items = dirContents.value.entries.filter((entry) => {
      if (!includeHidden && isHiddenFile(entry)) return false;
      if (!showSystemFiles.value && (entry.is_system || isAlwaysHiddenWindowsSystemEntry(entry.path, entry.name))) return false;
      return !matchesSearch || matchesSearch(entry);
    });

    if (descendants.value.length) items = items.concat(descendants.value);

    if (applySort.value) {
      const column = sortColumn.value ?? 'name';
      let sortContext: FileBrowserEntrySortTagContext | undefined;

      if (column === 'size') {
        sortContext = {
          tags: [],
          taggedItems: [],
          getDirectorySize: path => dirSizesStore.getSizeValue(path),
        };
      }
      else if (column === 'tags') {
        sortContext = {
          tags: userStatsStore.tags,
          taggedItems: userStatsStore.taggedItems,
        };
      }
      else if (column === 'items') {
        void itemCountsStore.sortRevision;
        items = items.map(entry => itemCountsStore.mergeEntry(entry, includeHidden));
      }
      else if (isLinkMetadataSortColumn(column) && linkMetadataStore.sortRevision >= 0) {
        sortContext = {
          tags: [],
          taggedItems: [],
          getLinkSortFields: entry => linkMetadataStore.getSortFields(entry),
        };
      }
      else if (isMediaListColumnId(column) && mediaDetailsStore.sortRevision >= 0) {
        sortContext = {
          tags: [],
          taggedItems: [],
          getMediaDetails: mediaDetailsStore.getDetailsForSorting,
        };
      }

      items = sortFileBrowserEntries(
        items,
        column,
        sortDirection.value,
        sortContext,
      );
    }

    return items;
  });

  const isDirectoryEmpty = computed(() => {
    if (!dirContents.value) return false;
    return dirContents.value.entries.length === 0;
  });

  return {
    entries,
    isDirectoryEmpty,
    isSearching,
  };
}
