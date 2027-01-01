<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { FilesIcon, LoaderCircleIcon } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import type { DirEntry } from '@/types/dir-entry';
import { useDirSizesStore } from '@/stores/runtime/dir-sizes';
import { formatBytes } from '../file-browser/utils';

const props = defineProps<{ entries: DirEntry[] }>();
const { t } = useI18n();
const sizes = useDirSizesStore();
const directories = computed(() => props.entries.filter(entry => entry.is_dir));
const isCalculating = computed(() => directories.value.some(entry => sizes.isFullScanRunning(entry.path)));
const summary = computed(() => {
  let bytes = 0;
  let complete = true;

  for (const entry of props.entries) {
    if (entry.is_dir) {
      const result = sizes.getSize(entry.path);
      bytes += result?.size ?? 0;
      if (result?.status !== 'Complete') complete = false;
    }
    else {
      bytes += entry.size;
    }
  }

  return {
    bytes,
    complete,
  };
});

async function calculate() {
  const paths = [...new Set(directories.value.map(entry => entry.path))];
  await Promise.all(paths.map(path => sizes.requestSizeForce(path)));
}

async function cancel() {
  const paths = directories.value.filter(entry => sizes.isFullScanRunning(entry.path)).map(entry => entry.path);
  await Promise.all(paths.map(path => sizes.cancelSize(path)));
}
</script>

<template>
  <div class="info-panel-selection">
    <FilesIcon :size="40" />
    <strong>{{ t('fileUnlock.selectedItems', { count: entries.length }) }}</strong>
    <div>{{ t('common.fileCount', { count: entries.length - directories.length }) }}</div>
    <div>{{ t('common.directoryCount', { count: directories.length }) }}</div>
    <div
      class="info-panel-selection__size"
      role="status"
    >
      {{ t('fileProperties.size') }}: {{ formatBytes(summary.bytes) }}{{ summary.complete ? '' : '+' }}
    </div>
    <template v-if="directories.length">
      <Button
        v-if="isCalculating"
        size="sm"
        variant="secondary"
        @click="cancel"
      >
        <LoaderCircleIcon :size="14" />
        {{ t('common.cancel') }}
      </Button>
      <Button
        v-else
        size="sm"
        variant="secondary"
        @click="calculate"
      >
        {{ t(summary.complete ? 'infoPanel.recalculate' : 'infoPanel.getSize') }}
      </Button>
    </template>
  </div>
</template>

<style scoped>
.info-panel-selection {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  padding: 16px;
  gap: 12px;
  grid-column: 1 / -1;
  overflow-wrap: anywhere;
}

.info-panel-selection__size {
  font-variant-numeric: tabular-nums;
}
</style>
