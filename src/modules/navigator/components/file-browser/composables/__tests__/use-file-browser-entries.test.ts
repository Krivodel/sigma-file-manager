// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { computed, effectScope, nextTick, ref } from 'vue';
import { expect, it, vi } from 'vitest';
import type { DirEntry } from '@/types/dir-entry';
import { useFileBrowserEntries } from '../use-file-browser-entries';

const invoke = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  invoke,
  Channel: class {
    constructor(public onmessage: (batch: DirEntry[]) => void) {}
  },
}));

vi.mock('@/stores/runtime/dir-sizes', () => ({ useDirSizesStore: () => ({ getSize: () => undefined }) }));
vi.mock('@/stores/runtime/item-counts', () => ({ useItemCountsStore: () => ({}) }));
vi.mock('@/stores/runtime/link-metadata', () => ({ useLinkMetadataStore: () => ({}) }));
vi.mock('@/stores/runtime/media-details', () => ({ useMediaDetailsStore: () => ({}) }));
vi.mock('@/stores/storage/user-stats', () => ({ useUserStatsStore: () => ({}) }));
vi.mock('@/stores/storage/user-settings', () => ({ useUserSettingsStore: () => ({ userSettings: { dateTime: { properties: {} } } }) }));

it('merges nested matches and cancels stale scans when the query changes', async () => {
  const scope = effectScope();
  vi.useFakeTimers();
  try {
    const query = ref('read');
    const entry = { name: 'readme.txt', path: 'C:/docs/readme.txt' } as DirEntry;
    const directory = ref({ path: 'C:/docs', entries: [entry] });
    const search = scope.run(() => useFileBrowserEntries(
      directory, query, ref(false), ref(false), ref(null), ref('asc'), computed(() => false),
    ))!;
    expect(search.entries.value).toHaveLength(1);
    invoke.mockImplementation((command) => command === 'search_descendants'
      ? new Promise(() => {})
      : Promise.resolve());
    await vi.advanceTimersByTimeAsync(210);
    const [command, request] = invoke.mock.calls.find(([name]) => name === 'search_descendants')!;
    expect(command).toBe('search_descendants');
    expect(request).toMatchObject({ root: 'C:/docs', includeHidden: false, includeSystem: false });
    const nested = { ...entry, path: 'C:/docs/nested/readme.txt' };
    request.results.onmessage([nested]);
    await vi.advanceTimersByTimeAsync(210);
    expect(search.entries.value).toEqual([entry, nested]);
    query.value = '';
    await nextTick();
    expect(invoke).toHaveBeenCalledWith('cancel_descendant_search', { id: request.id });
    request.results.onmessage([nested]);
    await vi.advanceTimersByTimeAsync(500);
    expect(search.entries.value).toEqual([entry]);
  }
  finally {
    scope.stop();
    vi.useRealTimers();
  }
});
