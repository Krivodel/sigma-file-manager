// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { effectScope, nextTick, ref } from 'vue';

const {
  invokeMock,
  platformMock,
} = vi.hoisted(() => ({
  invokeMock: vi.fn<(command: string, payload: unknown) => Promise<string | null>>(),
  platformMock: vi.fn(() => 'windows'),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}));

vi.mock('@tauri-apps/plugin-os', () => ({
  platform: platformMock,
}));

describe('useSystemIcon', () => {
  beforeEach(() => {
    vi.resetModules();
    invokeMock.mockReset();
    platformMock.mockReturnValue('windows');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('does not request icons for thousands of rows scrolled past before they settle', async () => {
    vi.useFakeTimers();
    invokeMock.mockResolvedValue('folder-icon');
    const { useSystemIcon } = await import('@/composables/use-system-icon');
    const transientScopes = Array.from({ length: 2000 }, (_unused, index) => {
      const scope = effectScope();
      scope.run(() => useSystemIcon({
        path: ref(`C:/Large/Folder-${index}`),
        isDir: ref(true),
        extension: ref(null),
        size: ref(18),
        deferMs: 75,
      }));
      return scope;
    });

    for (const scope of transientScopes) scope.stop();
    vi.advanceTimersByTime(100);
    expect(invokeMock).not.toHaveBeenCalled();

    const visibleScopes = Array.from({ length: 24 }, (_unused, index) => {
      const scope = effectScope();
      scope.run(() => useSystemIcon({
        path: ref(`C:/Large/Visible-${index}`),
        isDir: ref(true),
        extension: ref(null),
        size: ref(18),
        deferMs: 75,
      }));
      return scope;
    });

    vi.advanceTimersByTime(74);
    expect(invokeMock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invokeMock).toHaveBeenCalledTimes(24);
    for (const scope of visibleScopes) scope.stop();
  });

  it('fetches only the current row icon if a virtualized row changes path', async () => {
    vi.useFakeTimers();
    invokeMock.mockResolvedValue('current-icon');
    const { useSystemIcon } = await import('@/composables/use-system-icon');
    const path = ref('C:/Large/old');
    const scope = effectScope();
    const result = scope.run(() => useSystemIcon({
      path,
      isDir: ref(true),
      extension: ref(null),
      size: ref(18),
      deferMs: 75,
    }));

    vi.advanceTimersByTime(40);
    path.value = 'C:/Large/current';
    await nextTick();
    vi.advanceTimersByTime(74);
    expect(invokeMock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await Promise.resolve();
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('get_system_icon', {
      path: 'C:/Large/current',
      isDir: true,
      extension: null,
      size: 18,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(result?.systemIconSrc.value).toBe('current-icon');
    scope.stop();
  });

  it('does not reuse a cached file icon for a different file path with the same extension', async () => {
    invokeMock
      .mockResolvedValueOnce('icon-a')
      .mockResolvedValueOnce('icon-b');

    const { useSystemIcon } = await import('@/composables/use-system-icon');

    const firstScope = effectScope();
    const firstResult = firstScope.run(() => useSystemIcon({
      path: ref('C:/icons/a.exe'),
      isDir: ref(false),
      extension: ref('exe'),
      size: ref(32),
    }));

    await waitForSystemIcon(() => firstResult?.systemIconSrc.value, 'icon-a');

    const secondScope = effectScope();
    const secondResult = secondScope.run(() => useSystemIcon({
      path: ref('C:/icons/b.exe'),
      isDir: ref(false),
      extension: ref('exe'),
      size: ref(32),
    }));

    await waitForSystemIcon(() => secondResult?.systemIconSrc.value, 'icon-b');

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'get_system_icon', {
      path: 'C:/icons/a.exe',
      isDir: false,
      extension: 'exe',
      size: 32,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'get_system_icon', {
      path: 'C:/icons/b.exe',
      isDir: false,
      extension: 'exe',
      size: 32,
    });

    firstScope.stop();
    secondScope.stop();
  });

  it('reuses the cached icon for the same file path', async () => {
    invokeMock.mockResolvedValue('icon-a');

    const { useSystemIcon } = await import('@/composables/use-system-icon');

    const firstScope = effectScope();
    const firstResult = firstScope.run(() => useSystemIcon({
      path: ref('C:/icons/a.exe'),
      isDir: ref(false),
      extension: ref('exe'),
      size: ref(32),
    }));

    await waitForSystemIcon(() => firstResult?.systemIconSrc.value, 'icon-a');

    const secondScope = effectScope();
    const secondResult = secondScope.run(() => useSystemIcon({
      path: ref('C:/icons/a.exe'),
      isDir: ref(false),
      extension: ref('exe'),
      size: ref(32),
    }));

    await waitForSystemIcon(() => secondResult?.systemIconSrc.value, 'icon-a');

    expect(invokeMock).toHaveBeenCalledTimes(1);

    firstScope.stop();
    secondScope.stop();
  });

  it('reports the icon as pending until the request finishes', async () => {
    let finishRequest: (icon: string | null) => void = () => {};

    invokeMock.mockImplementation(() => new Promise((resolveRequest) => {
      finishRequest = resolveRequest;
    }));

    const { useSystemIcon } = await import('@/composables/use-system-icon');
    const scope = effectScope();
    const result = scope.run(() => useSystemIcon({
      path: ref('C:/docs/readme.txt'),
      isDir: ref(false),
      extension: ref('txt'),
      size: ref(32),
    }));

    expect(result?.isSystemIconPending.value).toBe(true);
    expect(result?.systemIconSrc.value).toBeNull();

    finishRequest('txt-icon');
    await waitForSystemIcon(() => result?.systemIconSrc.value, 'txt-icon');

    expect(result?.isSystemIconPending.value).toBe(false);

    scope.stop();
  });

  it('returns an already cached icon on the first render', async () => {
    invokeMock.mockResolvedValue('txt-icon');

    const { useSystemIcon } = await import('@/composables/use-system-icon');
    const firstScope = effectScope();
    const firstResult = firstScope.run(() => useSystemIcon({
      path: ref('C:/docs/readme.txt'),
      isDir: ref(false),
      extension: ref('txt'),
      size: ref(32),
    }));

    await waitForSystemIcon(() => firstResult?.systemIconSrc.value, 'txt-icon');

    const secondScope = effectScope();
    const secondResult = secondScope.run(() => useSystemIcon({
      path: ref('C:/docs/notes.txt'),
      isDir: ref(false),
      extension: ref('txt'),
      size: ref(32),
    }));

    expect(secondResult?.systemIconSrc.value).toBe('txt-icon');
    expect(secondResult?.isSystemIconPending.value).toBe(false);

    firstScope.stop();
    secondScope.stop();
  });

  it('reuses the cached icon for different file paths with the same extension', async () => {
    invokeMock.mockResolvedValue('txt-icon');

    const { useSystemIcon } = await import('@/composables/use-system-icon');

    const firstScope = effectScope();
    const firstResult = firstScope.run(() => useSystemIcon({
      path: ref('C:/docs/readme.txt'),
      isDir: ref(false),
      extension: ref('txt'),
      size: ref(32),
    }));

    await waitForSystemIcon(() => firstResult?.systemIconSrc.value, 'txt-icon');

    const secondScope = effectScope();
    const secondResult = secondScope.run(() => useSystemIcon({
      path: ref('C:/docs/notes.txt'),
      isDir: ref(false),
      extension: ref('txt'),
      size: ref(32),
    }));

    await waitForSystemIcon(() => secondResult?.systemIconSrc.value, 'txt-icon');

    expect(invokeMock).toHaveBeenCalledTimes(1);

    firstScope.stop();
    secondScope.stop();
  });
});

async function waitForSystemIcon(readValue: () => string | null | undefined, expectedValue: string) {
  for (let attemptIndex = 0; attemptIndex < 20; attemptIndex += 1) {
    if (readValue() === expectedValue) {
      return;
    }

    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  expect(readValue()).toBe(expectedValue);
}
