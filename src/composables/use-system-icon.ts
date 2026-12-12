// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { computed, ref, watchEffect, type Ref } from 'vue';
import { fetchSystemIconCached, getCachedSystemIcon } from './system-icon-cache';

interface SystemIconParams {
  path: Ref<string> | (() => string);
  isDir: Ref<boolean> | (() => boolean);
  extension: Ref<string | null> | (() => string | null);
  size: Ref<number> | (() => number);
  enabled?: Ref<boolean> | (() => boolean);
  deferMs?: number;
}

export function useSystemIcon(params: SystemIconParams) {
  const path = computed(() => (typeof params.path === 'function' ? params.path() : params.path.value));
  const isDir = computed(() => (typeof params.isDir === 'function' ? params.isDir() : params.isDir.value));
  const extension = computed(() => (typeof params.extension === 'function' ? params.extension() : params.extension.value));
  const size = computed(() => (typeof params.size === 'function' ? params.size() : params.size.value));
  const useSystemIcons = computed(() => {
    if (!params.enabled) {
      return true;
    }

    return typeof params.enabled === 'function'
      ? params.enabled()
      : params.enabled.value;
  });

  const systemIconSrc = ref<string | null>(null);
  const isSystemIconPending = ref(false);

  watchEffect((onCleanup) => {
    let isCurrentRequest = true;
    let requestTimer: ReturnType<typeof setTimeout> | null = null;

    onCleanup(() => {
      isCurrentRequest = false;
      if (requestTimer !== null) clearTimeout(requestTimer);
    });

    if (!useSystemIcons.value) {
      systemIconSrc.value = null;
      isSystemIconPending.value = false;
      return;
    }

    const request = {
      path: path.value,
      isDir: isDir.value,
      extension: extension.value,
      size: size.value,
    };

    const cachedIconSrc = getCachedSystemIcon(request);

    if (cachedIconSrc !== undefined) {
      systemIconSrc.value = cachedIconSrc;
      isSystemIconPending.value = false;
      return;
    }

    systemIconSrc.value = null;
    isSystemIconPending.value = true;

    async function requestIcon() {
      const iconSrc = await fetchSystemIconCached(request);

      if (isCurrentRequest
        && request.path === path.value
        && request.isDir === isDir.value
        && request.extension === extension.value
        && request.size === size.value) {
        systemIconSrc.value = iconSrc;
        isSystemIconPending.value = false;
      }
    }

    if (params.deferMs && params.deferMs > 0) {
      requestTimer = setTimeout(() => {
        requestTimer = null;
        void requestIcon();
      }, params.deferMs);
    }
    else {
      void requestIcon();
    }
  });

  return {
    systemIconSrc,
    isSystemIconPending,
    useSystemIcons,
  };
}
