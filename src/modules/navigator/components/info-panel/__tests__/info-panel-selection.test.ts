// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { reactive } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import InfoPanelSelection from '../info-panel-selection.vue';
import type { DirEntry } from '@/types/dir-entry';

const store = vi.hoisted(() => ({
  getSize: vi.fn(),
  isFullScanRunning: vi.fn(),
  requestSizeForce: vi.fn(),
  cancelSize: vi.fn(),
}));
vi.mock('@/stores/runtime/dir-sizes', () => ({ useDirSizesStore: () => store }));
vi.mock('vue-i18n', async importOriginal => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key }),
}));

const entries: DirEntry[] = [
  {
    path: 'D:/one',
    is_dir: true,
    size: 0,
  },
  {
    path: 'D:/two',
    is_dir: true,
    size: 0,
  },
  {
    path: 'D:/notes.txt',
    is_file: true,
    size: 100,
  },
].map(entry => ({
  name: entry.path.split('/').at(-1)!,
  is_dir: false,
  is_file: false,
  is_hidden: false,
  is_symlink: false,
  ext: '',
  mime: null,
  item_count: null,
  modified_time: 0,
  created_time: 0,
  accessed_time: 0,
  ...entry,
}));

describe('selection size panel', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    store.isFullScanRunning.mockReturnValue(false);
  });

  it('calculates every selected folder and displays their total together with file sizes', async () => {
    const sizes = reactive(new Map<string, {
      size: number;
      status: string;
    }>());
    store.getSize.mockImplementation(path => sizes.get(path));
    store.requestSizeForce.mockImplementation(async (path) => {
      sizes.set(path, {
        size: path === 'D:/one' ? 200 : 300,
        status: 'Complete',
      });
    });
    const wrapper = mount(InfoPanelSelection, { props: { entries } });
    expect(wrapper.get('[role="status"]').text()).toContain('+');
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(store.requestSizeForce.mock.calls).toEqual([['D:/one'], ['D:/two']]);
    expect(wrapper.get('[role="status"]').text()).toContain('600');
    expect(wrapper.get('[role="status"]').text()).not.toContain('+');
    expect(wrapper.get('button').text()).toBe('infoPanel.recalculate');
    wrapper.unmount();
  });

  it('cancels every running folder calculation in the selection', async () => {
    store.isFullScanRunning.mockReturnValue(true);
    const wrapper = mount(InfoPanelSelection, { props: { entries } });
    expect(wrapper.get('button').text()).toBe('common.cancel');
    await wrapper.get('button').trigger('click');
    expect(store.cancelSize.mock.calls).toEqual([['D:/one'], ['D:/two']]);
    wrapper.unmount();
  });
});
