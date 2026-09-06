<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Select, SelectContent, SelectItem, SelectItemText, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { ArrowUpIcon, ArrowDownIcon } from '@lucide/vue';
import { useNavigatorFolderSettings } from '@/modules/navigator/composables/use-navigator-folder-settings';
import {
  FILE_BROWSER_SORT_COLUMNS,
  getFileBrowserListColumnLabel,
  isListSortColumn,
  getNextNavigatorSortDirection,
} from '@/modules/navigator/components/file-browser/utils/file-browser-sort-columns';

const props = defineProps<{
  sortLayout: 'list' | 'grid';
  currentPath?: string;
}>();
const { t } = useI18n();
const folderSettings = useNavigatorFolderSettings(() => props.currentPath);
const activeColumn = computed(() => props.sortLayout === 'grid'
  ? folderSettings.applied.value.gridSortColumn ?? 'name'
  : folderSettings.applied.value.listSortColumn ?? 'name');
const activeDirection = computed(() => props.sortLayout === 'grid'
  ? folderSettings.applied.value.gridSortDirection
  : folderSettings.applied.value.listSortDirection);

function setSortColumn(value: unknown) {
  if (!props.currentPath || typeof value !== 'string' || !isListSortColumn(value)) return;
  void folderSettings.persistForScope('folder', {
    listSortColumn: value,
    listSortDirection: 'asc',
    gridSortColumn: value,
    gridSortDirection: 'asc',
  });
}

function toggleDirection() {
  if (!props.currentPath) return;
  const direction = getNextNavigatorSortDirection(activeDirection.value);
  void folderSettings.persistForScope('folder', {
    listSortDirection: direction,
    gridSortDirection: direction,
  });
}
</script>

<template>
  <div class="navigator-layout-sort-controls">
    <div class="navigator-layout-sort-controls__label">
      {{ t('settings.navigator.sortBy') }}
    </div>
    <div class="navigator-layout-sort-controls__row">
      <Select
        :model-value="activeColumn"
        @update:model-value="setSortColumn"
      >
        <SelectTrigger class="navigator-layout-sort-controls__select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="column in FILE_BROWSER_SORT_COLUMNS"
            :key="column"
            :value="column"
          >
            <SelectItemText>{{ getFileBrowserListColumnLabel(t, column) }}</SelectItemText>
          </SelectItem>
        </SelectContent>
      </Select>
      <button
        type="button"
        class="navigator-layout-sort-controls__direction"
        :aria-label="activeDirection === 'asc' ? t('settings.navigator.sortAscending') : t('settings.navigator.sortDescending')"
        @click.stop="toggleDirection"
      >
        <ArrowUpIcon
          v-if="activeDirection === 'asc'"
          :size="16"
        />
        <ArrowDownIcon
          v-else
          :size="16"
        />
      </button>
    </div>
  </div>
</template>

<style>
.navigator-layout-sort-controls { display: flex; width: 100%; flex-direction: column; margin-top: 4px; gap: 4px; }
.navigator-layout-sort-controls__label { color: hsl(var(--muted-foreground)); font-size: 11px; }
.navigator-layout-sort-controls__row { display: flex; width: 100%; align-items: center; gap: 6px; }
.navigator-layout-sort-controls__select.sigma-ui-select-trigger { height: 28px; flex: 1; font-size: 12px; }
.navigator-layout-sort-controls__direction { display: flex; width: 28px; height: 28px; flex-shrink: 0; align-items: center; justify-content: center; border: 1px solid hsl(var(--border)); border-radius: var(--radius-sm); background: transparent; color: hsl(var(--foreground)); cursor: pointer; }
</style>
