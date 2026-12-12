// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { DirEntry } from '@/types/dir-entry';
import { i18n } from '@/localization';
import InfoPanelHeader from '../info-panel-header.vue';

vi.mock('@/composables/use-navigator-item-icon', () => ({
  useNavigatorItemIcon: () => ({
    iconSrc: { value: null },
    fallbackIconComponent: { value: 'span' },
  }),
}));

vi.mock('../composables/use-info-panel-layout', () => ({
  useInfoPanelLayout: () => ({ hasCustomPanelSizes: false }),
}));

const selectedEntry = {
  name: 'report.txt',
  path: 'C:/Files/report.txt',
  is_file: true,
  is_dir: false,
  ext: 'txt',
} as DirEntry;

describe('InfoPanelHeader rename', () => {
  it('edits the selected file name in place', async () => {
    const wrapper = mount(InfoPanelHeader, {
      props: { selectedEntry },
      global: { plugins: [i18n] },
    });

    await wrapper.find('.info-panel-header__name-button').trigger('click');
    const input = wrapper.find('input');
    expect(input.exists()).toBe(true);
    await input.setValue('renamed.txt');
    await input.trigger('keydown.enter');

    expect(wrapper.emitted('rename')?.[0]).toEqual([selectedEntry, 'renamed.txt']);
    wrapper.unmount();
  });

  it('does not offer rename for the current directory header', () => {
    const wrapper = mount(InfoPanelHeader, {
      props: {
        selectedEntry,
        isCurrentDir: true,
      },
      global: { plugins: [i18n] },
    });

    expect(wrapper.find('.info-panel-header__name-button').exists()).toBe(false);
    wrapper.unmount();
  });
});
