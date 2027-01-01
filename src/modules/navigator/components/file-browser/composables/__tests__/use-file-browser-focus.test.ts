// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { defineComponent, h, nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { DirEntry } from '@/types/dir-entry';
import { useFileBrowserFocus, type PendingFocusRequest } from '../use-file-browser-focus';

function entry(path: string): DirEntry {
  return {
    name: path.split('/').pop() ?? path,
    path,
    ext: 'txt',
    size: 0,
    item_count: null,
    modified_time: 0,
    accessed_time: 0,
    created_time: 0,
    mime: 'text/plain',
    is_file: true,
    is_dir: false,
    is_symlink: false,
    is_hidden: false,
    link_type: null,
    link_target: null,
    link_status: null,
    hard_link_count: null,
  };
}

describe('useFileBrowserFocus', () => {
  it('selects every newly pasted item in a diff request', async () => {
    const entries = ref([entry('C:/Folder/existing.txt'), entry('C:/Folder/a.txt'), entry('C:/Folder/b.txt')]);
    const pending = ref<PendingFocusRequest | null>({
      type: 'diff',
      targetPath: 'C:/Folder',
      previousPaths: new Set(['C:/Folder/existing.txt']),
    });
    const selectEntriesByPaths = vi.fn(() => true);
    const element = document.createElement('button');
    element.scrollIntoView = vi.fn();
    const wrapper = mount(defineComponent({
      setup() {
        useFileBrowserFocus({
          entries,
          pendingFocusRequest: pending,
          currentPath: ref('C:/Folder'),
          selectEntryByPath: vi.fn(),
          selectEntriesByPaths,
          clearPendingFocusRequest: () => { pending.value = null; },
          getEntryElement: () => element,
        });
        return () => h('div');
      },
    }));
    entries.value = [...entries.value];
    await vi.waitFor(() => expect(pending.value).toBeNull());
    expect(selectEntriesByPaths).toHaveBeenCalledWith(['C:/Folder/a.txt', 'C:/Folder/b.txt']);
    wrapper.unmount();
  });
  it('keeps a launch reveal pending until the target directory finishes loading', async () => {
    const targetPath = 'C:/Downloads/report.pdf';
    const entries = ref([entry(targetPath)]);
    const pending = ref<PendingFocusRequest | null>({
      type: 'path',
      targetPath: 'C:/Downloads',
      path: targetPath,
    });
    const isLoading = ref(true);
    const isRefreshing = ref(false);
    const element = document.createElement('button');
    element.scrollIntoView = vi.fn();
    const selectEntryByPath = vi.fn(() => true);

    const wrapper = mount(defineComponent({
      setup() {
        useFileBrowserFocus({
          entries,
          pendingFocusRequest: pending,
          currentPath: ref('C:/Downloads'),
          isLoading,
          isRefreshing,
          selectEntryByPath,
          selectEntriesByPaths: vi.fn(),
          clearPendingFocusRequest: () => { pending.value = null; },
          scrollToPath: vi.fn(async () => true),
          getEntryElement: () => element,
        });

        return () => h('div');
      },
    }));

    entries.value = [entry(targetPath)];
    await nextTick();
    expect(selectEntryByPath).not.toHaveBeenCalled();
    expect(pending.value).not.toBeNull();

    isLoading.value = false;
    isRefreshing.value = true;
    await nextTick();
    expect(selectEntryByPath).not.toHaveBeenCalled();

    isRefreshing.value = false;
    await vi.waitFor(() => expect(pending.value).toBeNull());
    expect(selectEntryByPath).toHaveBeenCalledExactlyOnceWith(targetPath);
    wrapper.unmount();
  });

  it('selects a newly created entry as soon as it appears', async () => {
    const createdPath = 'C:/Folder/new.txt';
    const entries = ref<DirEntry[]>([]);
    const pending = ref<PendingFocusRequest | null>({
      type: 'path',
      targetPath: 'C:/Folder',
      path: createdPath,
    });
    const element = document.createElement('button');
    element.scrollIntoView = vi.fn();
    const selectEntryByPath = vi.fn(() => true);

    const wrapper = mount(defineComponent({
      setup() {
        useFileBrowserFocus({
          entries,
          pendingFocusRequest: pending,
          currentPath: ref('C:/Folder'),
          selectEntryByPath,
          selectEntriesByPaths: vi.fn(),
          clearPendingFocusRequest: () => { pending.value = null; },
          scrollToPath: vi.fn(async () => true),
          getEntryElement: () => element,
        });

        return () => h('div');
      },
    }));

    entries.value = [entry(createdPath)];
    await vi.waitFor(() => expect(pending.value).toBeNull());
    expect(selectEntryByPath).toHaveBeenCalledWith(createdPath);
    wrapper.unmount();
  });

  it('selects all restored files after they appear and focuses the first one', async () => {
    const paths = ['C:/Folder/one.txt', 'C:/Folder/two.txt', 'C:/Folder/three.txt'];
    const entries = ref<DirEntry[]>([]);
    const pending = ref<PendingFocusRequest | null>({
      type: 'paths',
      targetPath: 'C:/Folder',
      paths,
    });
    const firstElement = document.createElement('button');
    firstElement.scrollIntoView = vi.fn();
    const focusSpy = vi.spyOn(firstElement, 'focus');
    const selectEntriesByPaths = vi.fn((selectedPaths: string[]) => {
      return selectedPaths.every(path => entries.value.some(item => item.path === path));
    });

    const wrapper = mount(defineComponent({
      setup() {
        useFileBrowserFocus({
          entries,
          pendingFocusRequest: pending,
          currentPath: ref('C:/Folder'),
          selectEntryByPath: vi.fn(),
          selectEntriesByPaths,
          clearPendingFocusRequest: () => { pending.value = null; },
          scrollToPath: vi.fn(async () => true),
          getEntryElement: () => firstElement,
        });

        return () => h('div');
      },
    }));

    entries.value = paths.slice(0, 2).map(entry);
    await nextTick();
    expect(pending.value).not.toBeNull();

    entries.value = paths.map(entry);
    await nextTick();
    await nextTick();

    expect(selectEntriesByPaths).toHaveBeenCalledWith(paths);
    expect(focusSpy).toHaveBeenCalled();
    await vi.waitFor(() => expect(pending.value).toBeNull());
    wrapper.unmount();
  });
});
