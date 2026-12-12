<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Component } from 'vue';
import { Minimize2Icon, PencilIcon } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useNavigatorItemIcon } from '@/composables/use-navigator-item-icon';
import UbuntuWslIcon from '@/components/icons/ubuntu-wsl-icon.vue';
import { isWslPath } from '@/utils/normalize-path';
import type { DirEntry } from '@/types/dir-entry';
import { useInfoPanelLayout } from './composables/use-info-panel-layout';

const props = withDefaults(defineProps<{
  selectedEntry: DirEntry | null;
  showResetButton?: boolean;
  isCurrentDir?: boolean;
}>(), {
  showResetButton: true,
  isCurrentDir: false,
});

const emit = defineEmits<{
  'reset-layout': [];
  'rename': [entry: DirEntry, newName: string];
}>();

const { t } = useI18n();
const { hasCustomPanelSizes } = useInfoPanelLayout();
const editing = ref(false);
const editedName = ref('');
const nameInput = ref<HTMLInputElement | null>(null);

watch(() => props.selectedEntry?.path, () => {
  editing.value = false;
});

async function startEditing() {
  if (!props.selectedEntry || props.isCurrentDir) return;

  editedName.value = props.selectedEntry.name;
  editing.value = true;
  await nextTick();
  const input = nameInput.value;
  input?.focus();

  if (input) {
    const dot = props.selectedEntry.is_file ? editedName.value.lastIndexOf('.') : -1;
    input.setSelectionRange(0, dot > 0 ? dot : editedName.value.length);
  }
}

function cancelEditing() {
  editing.value = false;
}

function finishEditing() {
  if (!editing.value) return;

  editing.value = false;
  const entry = props.selectedEntry;
  const name = editedName.value.trim();

  if (!entry || !name || name === entry.name || /[<>:"/\\|?*\x00-\x1f]/.test(name) || name === '.' || name === '..') {
    return;
  }

  emit('rename', entry, name);
}

const { iconSrc, fallbackIconComponent } = useNavigatorItemIcon({
  path: () => props.selectedEntry?.path ?? '',
  name: () => props.selectedEntry?.name ?? null,
  isDir: () => props.selectedEntry?.is_dir ?? false,
  extension: () => props.selectedEntry?.ext ?? null,
  size: () => 24,
  enabled: () => props.selectedEntry !== null,
});

const entryFallbackIconComponent = computed<Component>(() => {
  if (props.selectedEntry?.is_dir && isWslPath(props.selectedEntry.path)) {
    return UbuntuWslIcon;
  }

  return fallbackIconComponent.value;
});

const rootComponent = computed<Component | 'img'>(() => {
  return iconSrc.value ? 'img' : entryFallbackIconComponent.value;
});

const rootProps = computed<Record<string, unknown>>(() => {
  if (rootComponent.value === 'img') {
    return {
      src: iconSrc.value,
      width: 24,
      height: 24,
      draggable: false,
    };
  }

  return {
    size: 24,
  };
});
</script>

<template>
  <div class="info-panel-header">
    <component
      :is="rootComponent"
      v-bind="rootProps"
      class="info-panel-header__icon"
      :class="{ 'info-panel-header__icon--folder': selectedEntry?.is_dir }"
    />
    <input
      v-if="editing"
      ref="nameInput"
      v-model="editedName"
      class="info-panel-header__name-input"
      :aria-label="t('dialogs.renameDirItemDialog.newName')"
      @keydown.enter.prevent="finishEditing"
      @keydown.esc.stop.prevent="cancelEditing"
      @blur="finishEditing"
    >
    <button
      v-else-if="selectedEntry && !isCurrentDir"
      type="button"
      class="info-panel-header__name info-panel-header__name-button"
      :aria-label="t('dialogs.renameDirItemDialog.renameItem')"
      @click="startEditing"
    >
      <span class="info-panel-header__name-text">{{ selectedEntry.name }}</span>
      <PencilIcon
        :size="13"
        class="info-panel-header__rename-icon"
      />
    </button>
    <span
      v-else
      class="info-panel-header__name"
    >
      {{ selectedEntry?.name || t('noData') }}
    </span>
    <div
      v-if="props.showResetButton && hasCustomPanelSizes"
      class="info-panel-header__actions"
    >
      <Tooltip>
        <TooltipTrigger as-child>
          <Button
            size="xs"
            variant="ghost"
            class="info-panel-header__reset-btn animate-fade-in"
            @click="emit('reset-layout')"
          >
            <Minimize2Icon :size="14" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {{ t('settings.infoPanel.resetSize') }}
        </TooltipContent>
      </Tooltip>
    </div>
  </div>
</template>

<style scoped>
.info-panel-header {
  display: flex;
  height: 60px;
  min-height: 60px;
  flex-shrink: 0;
  align-items: center;
  padding: 0 16px;
  border-bottom: 1px solid hsl(var(--border));
  gap: 12px;
}

.info-panel-header__actions {
  display: flex;
  width: 1.75rem;
  height: 1.75rem;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
}

.info-panel-header__icon {
  flex-shrink: 0;
  color: hsl(var(--muted-foreground));
}

.info-panel-header__icon--folder {
  color: hsl(var(--primary));
}

.info-panel-header__name {
  overflow: hidden;
  min-width: 0;
  flex: 1;
  font-size: 14px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.info-panel-header__name-button {
  display: flex;
  align-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: text;
  gap: 6px;
  text-align: left;
}

.info-panel-header__name-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.info-panel-header__rename-icon {
  flex-shrink: 0;
  opacity: 0;
}

.info-panel-header__name-button:hover .info-panel-header__rename-icon,
.info-panel-header__name-button:focus-visible .info-panel-header__rename-icon {
  opacity: 1;
}

.info-panel-header__name-input {
  width: 100%;
  min-width: 0;
  flex: 1;
  padding: 3px 5px;
  border: 1px solid hsl(var(--primary));
  border-radius: var(--radius-xs);
  outline: none;
  background: hsl(var(--background));
  color: inherit;
  font: inherit;
}

.info-panel-header__reset-btn {
  flex-shrink: 0;
  animation: none;
  color: hsl(var(--muted-foreground));
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--hover-transition-duration-out) var(--hover-transition-easing-out);
}
</style>

<style>
.info-panel-hover-reveal:hover .info-panel-header__reset-btn,
.info-panel-hover-reveal:focus-within .info-panel-header__reset-btn,
.info-panel-header__reset-btn:focus-visible {
  animation: sigma-ui-fade-in var(--animate-fade-in-duration, 0.5s) ease;
  opacity: 1;
  pointer-events: auto;
  transition: opacity var(--hover-transition-duration-in);
}
</style>
