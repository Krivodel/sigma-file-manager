// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { defineComponent, reactive } from 'vue';
import { TooltipProvider } from '@/components/ui/tooltip';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import FileBrowserActionsMenu from '../file-browser-actions-menu.vue';
import FileViewSettings from '@/modules/settings/ui/categories/general/file-view.vue';
import type { DirEntry } from '@/types/dir-entry';
import { shellMenuCache } from '../utils/shell-menu-cache';

const { setMock, invokeMock } = vi.hoisted(() => ({
  setMock: vi.fn(),
  invokeMock: vi.fn(),
}));
const settings = reactive({
  language: {
    locale: 'en',
    isRtl: false,
  },
  navigator: {
    showPrintInContextMenu: false,
    enableBoxSelection: false,
    increaseFileViewGaps: false,
  },
});

vi.mock('@/stores/storage/user-settings', () => ({
  useUserSettingsStore: () => ({
    userSettings: settings,
    set: setMock,
  }),
}));
vi.mock('vue-i18n', async importOriginal => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock('@/stores/runtime/shelf', () => ({ useShelfStore: () => ({ areAllOnShelf: () => false }) }));
vi.mock('@/stores/runtime/clipboard', () => ({ useClipboardStore: () => ({ hasItems: false }) }));
vi.mock('@/stores/runtime/platform', () => ({
  usePlatformStore: () => ({
    currentPlatform: 'windows',
    isWindows: true,
  }),
}));
vi.mock('@/stores/runtime/shortcuts', () => ({ useShortcutsStore: () => ({ getShortcutLabel: () => '' }) }));
vi.mock('@/stores/storage/user-stats', () => ({
  useUserStatsStore: () => ({
    isPinned: () => false,
    isFavorite: () => false,
    tags: [],
    taggedItems: [],
  }),
}));
vi.mock('@/stores/runtime/archive-password', () => ({ useArchivePasswordStore: () => ({ runUnlocked: vi.fn() }) }));
vi.mock('@/stores/runtime/archive-jobs', () => ({ useArchiveJobsStore: () => ({ startJob: vi.fn() }) }));
vi.mock('@/modules/settings', () => ({ SettingsItem: defineComponent({ template: '<section><slot name="nested" /></section>' }) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

function entry(isDirectory = false, ext = 'png'): DirEntry {
  return {
    path: isDirectory ? 'F:/Загрузки/item' : 'F:/Загрузки/item.' + ext,
    name: isDirectory ? 'item' : 'item.' + ext,
    is_file: !isDirectory,
    is_dir: isDirectory,
    is_hidden: false,
    is_symlink: false,
    size: 0,
    item_count: null,
    ext: isDirectory ? null : ext,
    mime: null,
    created_time: 0,
    modified_time: 0,
    accessed_time: 0,
  };
}

const wrappers: VueWrapper[] = [];

const switchStub = defineComponent({
  props: { modelValue: Boolean },
  emits: ['update:modelValue'],
  template: '<button role="switch" :aria-checked="modelValue" @click="$emit(\'update:modelValue\', !modelValue)" />',
});

async function openActions(entries: DirEntry[], showSettings = false, realShell = false) {
  const host = defineComponent({
    components: {
      ContextMenu,
      ContextMenuContent,
      FileBrowserActionsMenu,
      FileViewSettings,
      TooltipProvider,
    },
    setup: () => ({
      entries,
      ContextMenuItem,
      ContextMenuSeparator,
      showSettings,
    }),
    template: '<TooltipProvider><FileViewSettings v-if="showSettings" /><ContextMenu><ContextMenuContent force-mount><FileBrowserActionsMenu :selected-entries="entries" :menu-item-component="ContextMenuItem" :menu-separator-component="ContextMenuSeparator" /></ContextMenuContent></ContextMenu></TooltipProvider>',
  });
  const wrapper = mount(host, {
    attachTo: document.body,
    global: {
      stubs: {
        Switch: switchStub,
        Tooltip: { template: '<span><slot /></span>' },
        TooltipTrigger: { template: '<span><slot /></span>' },
        TooltipContent: true,
        TagSelector: true,
        FileBrowserOpenWithSubmenu: true,
        FileBrowserNewSubmenu: true,
        FileBrowserShellMenu: !realShell,
      },
    },
  });
  wrappers.push(wrapper);
  await flushPromises();
  return wrapper.findComponent(FileBrowserActionsMenu);
}

describe('file context menu preferences', () => {
  beforeEach(() => {
    shellMenuCache.clear();
    settings.navigator.showPrintInContextMenu = false;
    invokeMock.mockReset().mockImplementation(async (name: string) => ({
      success: true,
      items: name === 'get_shell_context_menu'
        ? [{
            name: 'Печать',
            id: 25,
            verb: 'print',
            icon: null,
            children: null,
          }]
        : [],
    }));
    setMock.mockReset().mockImplementation(async (key: string, value: boolean) => {
      if (key === 'navigator.showPrintInContextMenu') settings.navigator.showPrintInContextMenu = value;
    });
  });

  afterEach(() => {
    wrappers.splice(0).forEach(wrapper => wrapper.unmount());
    document.body.innerHTML = '';
    shellMenuCache.clear();
  });

  it.each([entry(), entry(true), entry(false, 'zip')])('removes terminal, compression and Quick View while hiding Print by default for $name', async (selected) => {
    await openActions([selected]);
    expect(document.body.textContent).not.toContain('terminal.openInTerminal');
    expect(document.body.textContent).not.toContain('archive.compress');
    expect(document.body.textContent).not.toContain('fileBrowser.actions.quickView');
    expect(document.body.textContent).not.toContain('fileBrowser.actions.print');
  });

  it('keeps ZIP extraction available after removing compression', async () => {
    await openActions([entry(false, 'zip')]);
    expect(document.body.textContent).toContain('archive.extract');
    expect(document.body.textContent).not.toContain('archive.compress');
  });

  it('shows exactly one Print action when enabled and emits the original print action', async () => {
    settings.navigator.showPrintInContextMenu = true;
    const actions = await openActions([entry()]);
    const printItems = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(item => item.textContent?.trim() === 'fileBrowser.actions.print');
    expect(printItems).toHaveLength(1);
    printItems[0].click();
    await flushPromises();
    expect(actions.emitted('action')).toEqual([['print']]);
  });

  it('does not show Print for a directory or a multi-file selection even when enabled', async () => {
    settings.navigator.showPrintInContextMenu = true;
    await openActions([entry(true)]);
    expect(document.body.textContent).not.toContain('fileBrowser.actions.print');
    await openActions([entry(), {
      ...entry(),
      path: 'F:/Загрузки/other.png',
    }]);
    expect(document.body.textContent).not.toContain('fileBrowser.actions.print');
  });

  it('uses native Print without also showing Sigma Print when the shell provides it', async () => {
    settings.navigator.showPrintInContextMenu = true;
    await openActions([entry()], false, true);
    expect(document.body.textContent).toContain('Печать');
    expect(document.body.textContent).not.toContain('fileBrowser.actions.print');
    settings.navigator.showPrintInContextMenu = false;
    await flushPromises();
    expect(document.body.textContent).not.toContain('Печать');
    expect(document.body.textContent).not.toContain('fileBrowser.actions.print');
  });

  it('updates Print visibility immediately from the settings switch in both directions', async () => {
    const actions = await openActions([entry()], true);
    const panel = wrappers[wrappers.length - 1].findComponent(FileViewSettings);
    expect(panel.text()).toContain('settings.general.fileView.showPrintInContextMenu');
    const printSwitch = panel.findAll('[role="switch"]')[0];
    await printSwitch.trigger('click');
    await flushPromises();
    expect(setMock).toHaveBeenLastCalledWith('navigator.showPrintInContextMenu', true);
    expect(actions.text()).toContain('fileBrowser.actions.print');
    await printSwitch.trigger('click');
    await flushPromises();
    expect(setMock).toHaveBeenLastCalledWith('navigator.showPrintInContextMenu', false);
    expect(actions.text()).not.toContain('fileBrowser.actions.print');
  });
});
