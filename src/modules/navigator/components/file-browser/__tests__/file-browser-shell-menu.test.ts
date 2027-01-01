// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { defineComponent, ref } from 'vue';
import { createPinia } from 'pinia';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from '@/components/ui/dropdown-menu';
import FileBrowserShellMenu from '../file-browser-shell-menu.vue';
import type { ShellContextMenuItem } from '../utils/shell-context-menu';
import type { DirEntry } from '@/types/dir-entry';
import { shellMenuCache } from '../utils/shell-menu-cache';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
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
vi.mock('vue-i18n', async importOriginal => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key }),
}));

function entry(path: string): DirEntry {
  return {
    path,
    name: path,
    is_file: true,
    is_dir: false,
    is_hidden: false,
    is_symlink: false,
    size: 0,
    item_count: null,
    ext: 'txt',
    mime: null,
    created_time: 0,
    modified_time: 0,
    accessed_time: 0,
  };
}

function command(name: string, id: number, children: ShellContextMenuItem[] | null = null): ShellContextMenuItem {
  return {
    name,
    id,
    children,
    verb: 'test-command',
    icon: null,
  };
}

const wrappers: VueWrapper[] = [];
let legacy: ShellContextMenuItem[];
let modern: ShellContextMenuItem[];

async function openMenu(kind: 'context' | 'dropdown' = 'context', paths = ['F:/Загрузки/a.txt']) {
  const entries = ref(paths.map(entry));
  const showPrint = ref(false);
  const host = defineComponent({
    components: {
      ContextMenu,
      ContextMenuTrigger,
      ContextMenuContent,
      DropdownMenu,
      DropdownMenuTrigger,
      DropdownMenuContent,
      FileBrowserShellMenu,
    },
    setup: () => ({
      entries,
      showPrint,
    }),
    template: kind === 'context'
      ? '<ContextMenu><ContextMenuTrigger data-testid="trigger">Open</ContextMenuTrigger><ContextMenuContent><FileBrowserShellMenu :selected-entries="entries" :show-print="showPrint" /></ContextMenuContent></ContextMenu>'
      : '<DropdownMenu><DropdownMenuTrigger data-testid="trigger">Open</DropdownMenuTrigger><DropdownMenuContent><FileBrowserShellMenu :selected-entries="entries" :show-print="showPrint" menu-kind="dropdown" /></DropdownMenuContent></DropdownMenu>',
  });
  const wrapper = mount(host, {
    attachTo: document.body,
    global: { plugins: [createPinia()] },
  });
  wrappers.push(wrapper);
  await wrapper.get('[data-testid="trigger"]').trigger(kind === 'context' ? 'contextmenu' : 'click', { button: 0 });
  await flushPromises();
  return {
    wrapper,
    entries,
    showPrint,
  };
}

function menuItem(name: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === name);
  expect(element, `Native menu item ${name} must be reachable`).toBeDefined();
  return element!;
}

describe('native shell commands in the main menu', () => {
  beforeEach(() => {
    shellMenuCache.clear();
    legacy = [command('Legacy command', 7)];
    modern = [command('Modern command', 9)];
    invokeMock.mockReset().mockImplementation(async (name: string) => {
      if (name === 'get_shell_context_menu') return {
        success: true,
        items: legacy,
        error: null,
      };
      if (name === 'get_modern_context_menu') return {
        success: true,
        items: modern,
        error: null,
      };
      return {
        success: true,
        error: null,
      };
    });
  });

  afterEach(() => {
    wrappers.splice(0).forEach(wrapper => wrapper.unmount());
    document.body.innerHTML = '';
    shellMenuCache.clear();
    vi.restoreAllMocks();
  });

  it.each(['context', 'dropdown'] as const)('reopens the same selection in a new %s menu without loading or another native query', async (kind) => {
    const first = await openMenu(kind);
    first.wrapper.unmount();
    document.body.innerHTML = '';
    await openMenu(kind);
    expect(menuItem('Modern command')).toBeDefined();
    expect(document.body.textContent).not.toContain('moreOptions.loading');
    expect(invokeMock.mock.calls.filter(([name]) => String(name).startsWith('get_'))).toHaveLength(2);
  });

  it.each(['context', 'dropdown'] as const)('renders and invokes a native root command directly in a %s menu', async (kind) => {
    await openMenu(kind);
    const item = menuItem('Modern command');
    expect(item.parentElement?.getAttribute('role')).toBe('menu');
    expect(document.body.textContent).not.toContain('moreOptions.shellExtensions');
    item.click();
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith('invoke_modern_context_menu_item', {
      filePaths: ['F:/Загрузки/a.txt'],
      commandId: 9,
      commandPath: ['Modern command'],
    });
  });

  it.each(['context', 'dropdown'] as const)('queries and invokes the complete legacy selection once in a %s menu', async (kind) => {
    const paths = ['F:/Загрузки/a.txt', 'F:/Загрузки/b.md'];
    await openMenu(kind, paths);
    menuItem('Legacy command').click();
    await flushPromises();

    expect(invokeMock).toHaveBeenCalledWith('get_shell_context_menu', { filePaths: paths });
    expect(invokeMock).toHaveBeenCalledWith('invoke_shell_context_menu_item', {
      filePaths: paths,
      commandId: 7,
      commandVerb: 'test-command',
      commandPath: ['Legacy command'],
    });
    expect(invokeMock.mock.calls.filter(([name]) => name === 'invoke_shell_context_menu_item')).toHaveLength(1);
  });

  it('does not retry a failed group command separately for each file', async () => {
    const paths = ['F:/Загрузки/a.txt', 'F:/Загрузки/b.txt'];
    await openMenu('context', paths);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    invokeMock.mockResolvedValue({
      success: false,
      error: 'Extension unavailable',
    });
    menuItem('Legacy command').click();
    await flushPromises();
    expect(invokeMock.mock.calls.filter(([name]) => name === 'invoke_shell_context_menu_item')).toEqual([
      ['invoke_shell_context_menu_item', {
        filePaths: paths,
        commandId: 7,
        commandVerb: 'test-command',
        commandPath: ['Legacy command'],
      }],
    ]);
    expect(error).toHaveBeenCalled();
  });

  it.each(['context', 'dropdown'] as const)('keeps every level of an extension submenu reachable in a %s menu and invokes the deepest leaf', async (kind) => {
    legacy = [command('7-Zip', 0, [command('Advanced', 0, [command('Hash', 53)])])];
    modern = [];
    await openMenu(kind);

    for (const caption of ['7-Zip', 'Advanced']) {
      const trigger = menuItem(caption);
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
      }));
      await flushPromises();
    }

    menuItem('Hash').click();
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith('invoke_shell_context_menu_item', {
      filePaths: ['F:/Загрузки/a.txt'],
      commandId: 53,
      commandVerb: 'test-command',
      commandPath: ['7-Zip', 'Advanced', 'Hash'],
    });
  });

  it('ignores an old selection response arriving after the new selection is loaded', async () => {
    const pending: Array<(value: unknown) => void> = [];
    invokeMock.mockImplementation((name: string) => name.startsWith('get_')
      ? new Promise(resolve => pending.push(resolve))
      : Promise.resolve({ success: true }));
    const { entries } = await openMenu();
    entries.value = [entry('F:/Загрузки/b.txt')];
    await flushPromises();
    expect(pending).toHaveLength(4);
    for (const resolve of pending.slice(2)) resolve({
      success: true,
      items: [command('New selection', 15)],
    });
    await flushPromises();
    for (const resolve of pending.slice(0, 2)) resolve({
      success: true,
      items: [command('Stale selection', 16)],
    });
    await flushPromises();
    expect(document.body.textContent).toContain('New selection');
    expect(document.body.textContent).not.toContain('Stale selection');
    menuItem('New selection').click();
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith('invoke_shell_context_menu_item', {
      filePaths: ['F:/Загрузки/b.txt'],
      commandId: 15,
      commandVerb: 'test-command',
      commandPath: ['New selection'],
    });
  });

  it('keeps working commands when the other native provider fails', async () => {
    invokeMock.mockImplementation(async (name: string) => {
      if (name === 'get_shell_context_menu') throw new Error('Unavailable extension');
      if (name === 'get_modern_context_menu') return {
        success: true,
        items: modern,
      };
      return { success: true };
    });
    await openMenu();
    expect(menuItem('Modern command')).toBeDefined();
    expect(document.body.textContent).not.toContain('moreOptions.failedToLoad');
  });

  it('toggles native Print from cached commands without reloading providers and invokes its original ID', async () => {
    legacy = [{
      ...command('Печать', 25),
      verb: 'print',
    }];
    modern = [];
    const { wrapper, showPrint } = await openMenu();
    const shell = wrapper.findComponent(FileBrowserShellMenu);
    expect(document.body.textContent).not.toContain('Печать');
    showPrint.value = true;
    await flushPromises();
    showPrint.value = false;
    await flushPromises();
    expect(document.body.textContent).not.toContain('Печать');
    showPrint.value = true;
    await flushPromises();
    expect(shell.emitted('nativePrintAvailable')?.some(event => event[0] === true)).toBe(true);
    expect(invokeMock.mock.calls.filter(([name]) => String(name).startsWith('get_'))).toHaveLength(2);
    menuItem('Печать').click();
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith('invoke_shell_context_menu_item', {
      filePaths: ['F:/Загрузки/a.txt'],
      commandId: 25,
      commandVerb: 'print',
      commandPath: ['Печать'],
    });
  });

  it('does not reload when entry objects or access times change without a filesystem change', async () => {
    const { entries } = await openMenu();
    entries.value = [{
      ...entries.value[0],
      accessed_time: 500,
      item_count: 10,
    }];
    await flushPromises();
    expect(invokeMock.mock.calls.filter(([name]) => String(name).startsWith('get_'))).toHaveLength(2);
    expect(menuItem('Modern command')).toBeDefined();
  });

  it('reloads when a selected file changes, even if its path stays the same', async () => {
    const { entries } = await openMenu();
    modern = [command('Updated command', 20)];
    entries.value = [{
      ...entries.value[0],
      modified_time: 2,
    }];
    await flushPromises();
    expect(invokeMock.mock.calls.filter(([name]) => String(name).startsWith('get_'))).toHaveLength(4);
    expect(menuItem('Updated command')).toBeDefined();
    expect(document.body.textContent).not.toContain('Modern command');
  });

  it('shows expired commands immediately during a slow refresh and replaces them with the fresh response', async () => {
    const first = await openMenu();
    first.wrapper.unmount();
    document.body.innerHTML = '';
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
    const pending: Array<(value: unknown) => void> = [];
    invokeMock.mockImplementation((name: string) => name.startsWith('get_')
      ? new Promise(resolve => pending.push(resolve))
      : Promise.resolve({ success: true }));
    await openMenu();
    expect(pending).toHaveLength(2);
    expect(menuItem('Modern command')).toBeDefined();
    expect(document.body.textContent).not.toContain('moreOptions.loading');
    for (const resolve of pending) resolve({
      success: true,
      items: [command('Fresh command', 33)],
    });
    await flushPromises();
    expect(menuItem('Fresh command')).toBeDefined();
    expect(document.body.textContent).not.toContain('Modern command');
  });

  it('invalidates cached menus after invoking an extension command', async () => {
    const first = await openMenu();
    menuItem('Modern command').click();
    await flushPromises();
    first.wrapper.unmount();
    document.body.innerHTML = '';
    modern = [command('After operation', 27)];
    await openMenu();
    expect(invokeMock.mock.calls.filter(([name]) => String(name).startsWith('get_'))).toHaveLength(4);
    expect(menuItem('After operation')).toBeDefined();
  });
});
