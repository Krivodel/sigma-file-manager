<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  ArrowUpIcon,
  ArrowDownIcon,
  LoaderCircleIcon,
} from '@lucide/vue';
import type { ListReorderableColumnId, ListSortColumn, ListSortDirection } from '@/types/user-settings';
import FileBrowserListHeaderCell from './file-browser-list-header-cell.vue';
import { useFileBrowserContext } from './composables/use-file-browser-context';
import { isMediaListColumnId } from '@/utils/media-details';
import { getAriaSort, getFileBrowserListColumnLabel } from './utils/file-browser-sort-columns';

const props = defineProps<{
  columnId: ListReorderableColumnId;
  listSortColumn: ListSortColumn | null;
  listSortDirection: ListSortDirection;
}>();

const emit = defineEmits<{
  sort: [column: ListSortColumn];
}>();

const { t } = useI18n();
const ctx = useFileBrowserContext();

const isLoading = computed(() => {
  if (isMediaListColumnId(props.columnId)) {
    return props.columnId === props.listSortColumn && ctx.isMediaSortLoading.value;
  }

  return ['kind', 'links', 'linkStatus'].includes(props.columnId) && ctx.isLinkMetadataLoading.value;
});

function getColumnLabel() {
  return getFileBrowserListColumnLabel(t, props.columnId);
}
</script>

<template>
  <FileBrowserListHeaderCell
    :column-id="props.columnId"
    :aria-sort="getAriaSort(props.columnId, props.listSortColumn, props.listSortDirection)"
  >
    <button
      type="button"
      class="file-browser-list-view__header-item file-browser-list-view__header-item--sortable"
      :class="`file-browser-list-view__header-${props.columnId}`"
      @click="emit('sort', props.columnId)"
    >
      <span
        class="file-browser-list-view__header-label"
        :title="getColumnLabel()"
      >{{ getColumnLabel() }}</span>
      <LoaderCircleIcon
        v-if="isLoading"
        :size="12"
        class="file-browser-list-view__header-loading-icon"
      />
      <ArrowUpIcon
        v-if="props.listSortColumn === props.columnId && props.listSortDirection === 'asc'"
        :size="12"
        class="file-browser-list-view__header-sort-icon"
      />
      <ArrowDownIcon
        v-else-if="props.listSortColumn === props.columnId && props.listSortDirection === 'desc'"
        :size="12"
        class="file-browser-list-view__header-sort-icon"
      />
    </button>
  </FileBrowserListHeaderCell>
</template>

<style scoped>
.file-browser-list-view__header-label {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
}

.file-browser-list-view__header-item > svg {
  flex-shrink: 0;
}
</style>
