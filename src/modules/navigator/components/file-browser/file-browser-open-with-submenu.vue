<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<script setup lang="ts">
import { getPathsOnDisk } from '@/utils/archive-temp-copies';
import { openPathsDefault } from '@/utils/open-path-default';
import { toast } from '@/components/ui/toaster';
import { ref, watch, computed } from 'vue';
import {
  DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import { useI18n } from 'vue-i18n';
import { invoke } from '@tauri-apps/api/core';
import type { DirEntry } from '@/types/dir-entry';
import { ContextMenuSub } from 'reka-ui';
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuLabel,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from '@/components/ui/context-menu';
import { usePlatformStore } from '@/stores/runtime/platform';
import {
  ExternalLinkIcon,
  Loader2Icon,
  FolderOpenIcon,
  SettingsIcon,
  FileIcon,
} from '@lucide/vue';

interface AssociatedProgram {
  name: string;
  path: string;
  icon: string | null;
  is_default: boolean;
}

interface GetAssociatedProgramsResult {
  success: boolean;
  recommended_programs: AssociatedProgram[];
  other_programs: AssociatedProgram[];
  default_program: AssociatedProgram | null;
  error: string | null;
}

interface OpenWithResult {
  success: boolean;
  error: string | null;
}

const props = withDefaults(defineProps<{
  selectedEntries: DirEntry[];
  menuKind?: 'context' | 'dropdown';
}>(), { menuKind: 'context' });
const menuComponents = computed(() => props.menuKind === 'dropdown'
  ? {
      sub: DropdownMenuSub,
      trigger: DropdownMenuSubTrigger,
      content: DropdownMenuSubContent,
      item: DropdownMenuItem,
      separator: DropdownMenuSeparator,
      label: DropdownMenuLabel,
    }
  : {
      sub: ContextMenuSub,
      trigger: ContextMenuSubTrigger,
      content: ContextMenuSubContent,
      item: ContextMenuItem,
      separator: ContextMenuSeparator,
      label: ContextMenuLabel,
    });

const emit = defineEmits<{
  openCustomDialog: [];
}>();

const { t } = useI18n();
const platformStore = usePlatformStore();

const isLoading = ref(false);
const recommendedPrograms = ref<AssociatedProgram[]>([]);
const defaultProgram = ref<AssociatedProgram | null>(null);
const loadError = ref<string | null>(null);

const firstEntry = computed(() => props.selectedEntries[0]);
const isDirectory = computed(() => firstEntry.value?.is_dir ?? false);
const showNativeOpenWith = computed(() => props.selectedEntries.length === 1 && !isDirectory.value && !platformStore.isLinux);
const lastLoadedPath = ref<string | null>(null);

async function loadAssociatedPrograms() {
  if (!firstEntry.value) return;

  const currentPath = firstEntry.value.path;
  if (currentPath === lastLoadedPath.value) return;

  isLoading.value = true;
  loadError.value = null;
  recommendedPrograms.value = [];
  defaultProgram.value = null;
  lastLoadedPath.value = currentPath;

  try {
    const result = await invoke<GetAssociatedProgramsResult>('get_associated_programs', {
      filePath: currentPath,
    });

    if (currentPath !== firstEntry.value?.path) return;

    if (result.success) {
      recommendedPrograms.value = result.recommended_programs.length ? result.recommended_programs : result.other_programs;
      defaultProgram.value = result.default_program;
    }
    else {
      loadError.value = result.error || t('openWith.failedToLoadPrograms');
    }
  }
  catch (invokeError) {
    if (currentPath === firstEntry.value?.path) loadError.value = String(invokeError);
  }
  finally {
    if (currentPath === firstEntry.value?.path) isLoading.value = false;
  }
}

watch(
  () => firstEntry.value?.path,
  () => {
    lastLoadedPath.value = null;
    loadAssociatedPrograms();
  },
  { immediate: true },
);

async function openWithProgram(programPath: string) {
  try {
    const filePaths = await getPathsOnDisk(props.selectedEntries.map(entry => entry.path));

    if (!filePaths) {
      return;
    }

    const result = await invoke<OpenWithResult>('open_with_program', {
      filePaths,
      programPath: programPath,
      arguments: [],
    });

    if (!result.success) {
      toast.error(result.error || t('openWith.failedToOpenFile'));
    }
  }
  catch (invokeError) {
    console.error('Failed to open file:', invokeError);
  }
}

async function openWithDefaultProgram() {
  try {
    await openPathsDefault(props.selectedEntries.map(entry => entry.path));
  }
  catch (openError) {
    console.error('Failed to open file:', openError);
  }
}

async function handleOpenNativeDialog() {
  if (!firstEntry.value) return;

  try {
    const filePaths = await getPathsOnDisk([firstEntry.value.path]);

    if (!filePaths) {
      return;
    }

    await invoke<OpenWithResult>('open_native_open_with_dialog', {
      filePath: filePaths[0],
    });
  }
  catch (invokeError) {
    console.error('Failed to open native dialog:', invokeError);
  }
}

function handleOpenCustomDialog() {
  emit('openCustomDialog');
}
</script>

<template>
  <component :is="menuComponents.sub">
    <component :is="menuComponents.trigger">
      <ExternalLinkIcon :size="16" />
      <span>{{ t('fileBrowser.actions.openWith') }}</span>
    </component>
    <Teleport
      to="body"
      :disabled="menuKind !== 'dropdown'"
    >
      <component
        :is="menuComponents.content"
        class="open-with-submenu"
      >
        <div
          v-if="isLoading"
          class="open-with-submenu__loading"
        >
          <Loader2Icon
            :size="16"
            class="open-with-submenu__spinner"
          />
          <span>{{ t('openWith.loadingPrograms') }}</span>
        </div>

        <template v-else-if="loadError">
          <div class="open-with-submenu__error">
            {{ loadError }}
          </div>
        </template>

        <template v-else>
          <template v-if="defaultProgram">
            <component
              :is="menuComponents.label"
              class="open-with-submenu__label"
            >
              {{ t('openWith.defaultApp') }}
            </component>
            <component
              :is="menuComponents.item"
              class="open-with-submenu__app"
              @select="openWithDefaultProgram()"
            >
              <img
                v-if="defaultProgram.icon"
                :src="defaultProgram.icon"
                class="open-with-submenu__app-icon"
                alt=""
              >
              <FileIcon
                v-else
                :size="16"
                class="open-with-submenu__app-icon-fallback"
              />
              <span>{{ defaultProgram.name }}</span>
            </component>
          </template>

          <template v-if="recommendedPrograms.length > 0">
            <component
              :is="menuComponents.separator"
              v-if="defaultProgram"
            />
            <component
              :is="menuComponents.label"
              class="open-with-submenu__label"
            >
              {{ t('openWith.suggestedApps') }}
            </component>
            <component
              :is="menuComponents.item"
              v-for="program in recommendedPrograms"
              :key="program.path"
              class="open-with-submenu__app"
              @select="openWithProgram(program.path)"
            >
              <img
                v-if="program.icon"
                :src="program.icon"
                class="open-with-submenu__app-icon"
                alt=""
              >
              <FileIcon
                v-else
                :size="16"
                class="open-with-submenu__app-icon-fallback"
              />
              <span>{{ program.name }}</span>
            </component>
          </template>

          <template v-if="!defaultProgram && recommendedPrograms.length === 0">
            <div class="open-with-submenu__empty">
              {{ t('openWith.noProgramsFound') }}
            </div>
          </template>
        </template>

        <component
          :is="menuComponents.separator"
          v-if="!isDirectory"
        />

        <component
          :is="menuComponents.item"
          v-if="showNativeOpenWith"
          class="open-with-submenu__action"
          @select="handleOpenNativeDialog"
        >
          <FolderOpenIcon :size="16" />
          <span>{{ t('openWith.chooseAnotherApp') }}</span>
        </component>

        <component
          :is="menuComponents.item"
          v-if="!isDirectory"
          class="open-with-submenu__action"
          @select="handleOpenCustomDialog"
        >
          <SettingsIcon :size="16" />
          <span>{{ t('openWith.customCommandWithFlags') }}</span>
        </component>
      </component>
    </Teleport>
  </component>
</template>

<style>
.open-with-submenu {
  overflow: hidden auto;
  min-width: 200px;
  max-width: 280px;
  max-height: min(400px, var(--reka-popper-available-height, calc(100vh - 16px)));
  scrollbar-width: thin;
}

.open-with-submenu__loading {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  color: hsl(var(--muted-foreground));
  font-size: 13px;
  gap: 8px;
}

.open-with-submenu__spinner {
  animation: open-with-spin 1s linear infinite;
}

@keyframes open-with-spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

.open-with-submenu__error {
  padding: 8px 12px;
  color: hsl(var(--destructive));
  font-size: 13px;
}

.open-with-submenu__empty {
  padding: 8px 12px;
  color: hsl(var(--muted-foreground));
  font-size: 13px;
}

.open-with-submenu__label {
  padding: 4px 8px;
  color: hsl(var(--muted-foreground));
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.open-with-submenu__app {
  display: flex;
  align-items: center;
  gap: 8px;
}

.open-with-submenu__app-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  object-fit: contain;
}

.open-with-submenu__app-icon-fallback {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: hsl(var(--muted-foreground));
}

.open-with-submenu__action {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
