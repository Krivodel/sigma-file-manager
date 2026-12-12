<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { invoke } from '@tauri-apps/api/core';
import { Loader2Icon } from '@lucide/vue';
import type { DirEntry } from '@/types/dir-entry';
import {
  combineShellContextMenus,
  isShellPrintMenuItem,
  type ShellContextMenuItem,
} from './utils/shell-context-menu';
import FileBrowserShellMenuItems from './file-browser-shell-menu-items.vue';
import { shellMenuCache, shellMenuCacheKey, type ShellMenuSnapshot } from './utils/shell-menu-cache';

interface InvocationResult {
  success: boolean;
  error: string | null;
}

const props = withDefaults(defineProps<{
  selectedEntries: DirEntry[];
  menuKind?: 'context' | 'dropdown';
  showPrint?: boolean;
}>(), {
  menuKind: 'context',
  showPrint: false,
});

const emit = defineEmits<{ nativePrintAvailable: [available: boolean] }>();

const { t } = useI18n();
const isLoading = ref(false);
const legacyItems = ref<ShellContextMenuItem[]>([]);
const modernItems = ref<ShellContextMenuItem[]>([]);
const menuItems = computed(() => combineShellContextMenus(legacyItems.value, modernItems.value, props.showPrint));
watch(menuItems, (items) => {
  emit('nativePrintAvailable', items.some(item => !('isSeparator' in item) && !item.children?.length && isShellPrintMenuItem(item)));
}, { immediate: true });
const loadError = ref<string | null>(null);
let requestId = 0;

function applySnapshot({ legacy, modern }: ShellMenuSnapshot) {
  if (legacy.success || modern.success) {
    legacyItems.value = legacy.success ? legacy.items : [];
    modernItems.value = modern.success ? modern.items : [];
  }
  else {
    legacyItems.value = [];
    modernItems.value = [];
    loadError.value = legacy.error || modern.error || t('moreOptions.failedToLoad');
  }
}

watch(() => shellMenuCacheKey(props.selectedEntries), async () => {
  const currentRequest = ++requestId;
  legacyItems.value = [];
  modernItems.value = [];
  loadError.value = null;
  isLoading.value = false;
  if (!props.selectedEntries.length) return;

  const { value, pending } = shellMenuCache.get(props.selectedEntries);
  if (value) applySnapshot(value);
  if (!pending) return;
  isLoading.value = !value;
  const snapshot = await pending;

  // A previous selection's asynchronous native response must never be shown
  // or invoked for the new selection, including after the menu has closed.
  if (currentRequest !== requestId) return;

  applySnapshot(snapshot);
  isLoading.value = false;
}, { immediate: true });

onUnmounted(() => {
  requestId += 1;
});

async function invokeMenuItem(item: ShellContextMenuItem) {
  if (!item.id || !props.selectedEntries.length) return;

  const paths = props.selectedEntries.map(entry => entry.path);
  // Extensions can change files or their menu state. No pre-operation snapshot
  // (including a still-running request) may be reused on the next open.
  shellMenuCache.clear();

  try {
    if (item.source === 'modern') {
      const result = await invoke<InvocationResult>('invoke_modern_context_menu_item', {
        filePaths: paths,
        commandId: item.id,
        commandPath: item.commandPath,
      });

      if (!result.success) console.error('Failed to invoke modern shell command:', result.error);
      return;
    }

    for (const path of paths) {
      const result = await invoke<InvocationResult>('invoke_shell_context_menu_item', {
        filePath: path,
        commandId: item.id,
        commandVerb: item.verb,
        commandPath: item.commandPath,
      });

      if (!result.success) {
        console.error('Failed to invoke shell command:', result.error);
        return;
      }
    }
  }
  catch (error) {
    console.error('Failed to invoke shell command:', error);
  }
}
</script>

<template>
  <div
    v-if="isLoading"
    class="file-browser-shell-menu__status"
    role="status"
  >
    <Loader2Icon
      :size="16"
      class="file-browser-shell-menu__spinner"
    />
    <span>{{ t('moreOptions.loading') }}</span>
  </div>
  <div
    v-else-if="loadError"
    class="file-browser-shell-menu__status file-browser-shell-menu__status--error"
    role="status"
  >
    {{ t('moreOptions.failedToLoad') }}
  </div>
  <FileBrowserShellMenuItems
    v-else
    :items="menuItems"
    :menu-kind="menuKind"
    @invoke="invokeMenuItem"
  />
</template>

<style>
.file-browser-shell-menu__status {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  color: hsl(var(--muted-foreground));
  font-size: 13px;
  gap: 8px;
}

.file-browser-shell-menu__status--error {
  color: hsl(var(--destructive));
}

.file-browser-shell-menu__spinner {
  animation: file-browser-shell-menu-spin 1s linear infinite;
}

@keyframes file-browser-shell-menu-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
