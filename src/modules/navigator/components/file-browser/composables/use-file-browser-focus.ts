// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  nextTick, ref, watch, type ComponentPublicInstance, type Ref,
} from 'vue';
import type { DirEntry } from '@/types/dir-entry';
import { arePathsEquivalent } from '@/utils/file-operation-paths';

export type PendingFocusRequest
  = | {
    type: 'path';
    targetPath: string;
    path: string;
    keepsSelection?: boolean;
  }
  | {
    type: 'diff';
    targetPath: string;
    previousPaths: Set<string>;
  }
  | {
    type: 'paths';
    targetPath: string;
    paths: string[];
  };

export function useFileBrowserFocus(options: {
  entries: Ref<DirEntry[]>;
  pendingFocusRequest: Ref<PendingFocusRequest | null>;
  currentPath: Ref<string>;
  isLoading?: Ref<boolean>;
  isRefreshing?: Ref<boolean>;
  scrollViewportRef?: Ref<HTMLElement | null>;
  selectEntryByPath: (path: string) => boolean;
  selectEntriesByPaths: (paths: string[]) => boolean;
  clearPendingFocusRequest: () => void;
  scrollToPath?: (path: string, align?: ScrollLogicalPosition) => Promise<boolean>;
  getEntryElement?: (path: string) => HTMLElement | null;
}) {
  const entriesContainerRef = ref<HTMLElement | null>(null);

  function setEntriesContainerRef(element: Element | ComponentPublicInstance | null) {
    entriesContainerRef.value = element instanceof HTMLElement ? element : null;
  }

  function getEntryElement(path: string): HTMLElement | null {
    const virtualEntryElement = options.getEntryElement?.(path);

    if (virtualEntryElement) {
      return virtualEntryElement;
    }

    const container = entriesContainerRef.value;

    if (!container) {
      return null;
    }

    const escapedPath = typeof CSS !== 'undefined' && CSS.escape
      ? CSS.escape(path)
      : path.replace(/"/g, '\\"');

    return container.querySelector<HTMLElement>(`[data-entry-path="${escapedPath}"]`);
  }

  async function focusEntryInView(path: string): Promise<boolean> {
    await options.scrollToPath?.(path, 'center');
    await nextTick();
    const entryElement = getEntryElement(path);

    if (!entryElement) {
      return false;
    }

    entryElement.scrollIntoView({
      block: 'center',
      inline: 'nearest',
    });
    entryElement.focus({
      preventScroll: true,
    });
    return true;
  }

  async function attemptFocusPending() {
    const request = options.pendingFocusRequest.value;

    if (!request) {
      return;
    }

    if (options.isLoading?.value || options.isRefreshing?.value) {
      return;
    }

    if (!arePathsEquivalent(options.currentPath.value, request.targetPath)) {
      return;
    }

    if (request.type === 'path') {
      const targetEntry = options.entries.value.find(
        entry => arePathsEquivalent(entry.path, request.path),
      );

      if (!targetEntry) {
        return;
      }

      if (!request.keepsSelection && !options.selectEntryByPath(targetEntry.path)) {
        return;
      }

      const didFocus = await focusEntryInView(targetEntry.path);

      if (didFocus) {
        options.clearPendingFocusRequest();
      }

      return;
    }

    if (request.type === 'paths') {
      if (!options.selectEntriesByPaths(request.paths)) return;

      const didFocus = await focusEntryInView(request.paths[0]);

      if (didFocus) options.clearPendingFocusRequest();
      return;
    }

    const newEntries = options.entries.value.filter(entry => !request.previousPaths.has(entry.path));
    const newEntry = newEntries[0];

    if (!newEntry) {
      return;
    }

    if (!options.selectEntriesByPaths(newEntries.map(entry => entry.path))) {
      return;
    }

    const didFocus = await focusEntryInView(newEntry.path);

    if (didFocus) {
      options.clearPendingFocusRequest();
    }
  }

  watch([
    options.entries,
    options.pendingFocusRequest,
    options.currentPath,
    options.isLoading ?? ref(false),
    options.isRefreshing ?? ref(false),
    options.scrollViewportRef ?? ref(null),
    entriesContainerRef,
  ], () => {
    void attemptFocusPending();
  });

  return {
    entriesContainerRef,
    setEntriesContainerRef,
  };
}
