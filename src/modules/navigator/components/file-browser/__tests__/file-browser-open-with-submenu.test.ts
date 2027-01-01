// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { defineComponent } from 'vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from '@/components/ui/dropdown-menu';
import FileBrowserOpenWithSubmenu from '../file-browser-open-with-submenu.vue';
import type { DirEntry } from '@/types/dir-entry';

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@/stores/runtime/platform', () => ({ usePlatformStore: () => ({ isLinux: false }) }));
vi.mock('vue-i18n', async importOriginal => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock('@/stores/storage/user-settings', () => ({
  useUserSettingsStore: () => ({
    userSettings: {
      language: {
        locale: 'en',
        isRtl: false,
      },
    },
  }),
}));
const wrappers: VueWrapper[] = [];

async function openSubmenu(kind: 'context' | 'dropdown', paths = ['D:/notes.txt']) {
  const host = defineComponent({
    components: {
      ContextMenu,
      ContextMenuTrigger,
      ContextMenuContent,
      DropdownMenu,
      DropdownMenuTrigger,
      DropdownMenuContent,
      FileBrowserOpenWithSubmenu,
    },
    setup: () => ({
      entries: paths.map(path => ({
        path,
        is_file: true,
        is_dir: false,
      } as DirEntry)),
    }),
    template: kind === 'context'
      ? '<ContextMenu><ContextMenuTrigger data-testid="open">Open</ContextMenuTrigger><ContextMenuContent><FileBrowserOpenWithSubmenu :selected-entries="entries" /></ContextMenuContent></ContextMenu>'
      : '<DropdownMenu><DropdownMenuTrigger data-testid="open">Open</DropdownMenuTrigger><DropdownMenuContent><FileBrowserOpenWithSubmenu :selected-entries="entries" menu-kind="dropdown" /></DropdownMenuContent></DropdownMenu>',
  });
  const wrapper = mount(host, { attachTo: document.body });
  wrappers.push(wrapper);
  await wrapper.get('[data-testid="open"]').trigger(kind === 'context' ? 'contextmenu' : 'click', { button: 0 });
  await flushPromises();
  const trigger = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === 'fileBrowser.actions.openWith')!;
  expect(trigger).toBeDefined();
  trigger.focus();
  trigger.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'ArrowRight',
    bubbles: true,
  }));
  await flushPromises();
}

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount());
  document.body.innerHTML = '';
  invokeMock.mockReset();
});

describe('Open With menu', () => {
  it.each(['context', 'dropdown'] as const)('shows and invokes registered applications in the %s menu', async (kind) => {
    invokeMock.mockImplementation(async (command: string) => command === 'get_associated_programs'
      ? {
          success: true,
          recommended_programs: [],
          other_programs: [{
            name: 'Editor',
            path: 'D:/Editor.exe',
            icon: null,
          }],
          default_program: null,
        }
      : { success: true });
    const paths = ['D:/notes.txt', 'D:/second.md'];
    await openSubmenu(kind, paths);
    const app = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === 'Editor');
    expect(app).toBeDefined();
    app!.click();
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith('open_with_program', {
      filePaths: paths,
      programPath: 'D:/Editor.exe',
      arguments: [],
    });
    expect(invokeMock.mock.calls.filter(([name]) => name === 'open_with_program')).toHaveLength(1);
    expect(document.body.textContent).not.toContain('openWith.chooseAnotherApp');
  });

  it('keeps the native app picker available if listing applications fails', async () => {
    invokeMock.mockRejectedValue(new Error('association lookup failed'));
    await openSubmenu('context');
    expect(document.body.textContent).toContain('openWith.chooseAnotherApp');
  });
});
