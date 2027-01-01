<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<script setup lang="ts">
import { computed, inject } from 'vue';
import { useI18n } from 'vue-i18n';
import type { DirEntry } from '@/types/dir-entry';
import { ContextMenuSub } from 'reka-ui';
import {
  ContextMenuItem,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from '@/components/ui/context-menu';
import { PackageOpenIcon } from '@lucide/vue';
import {
  isArchiveFileName,
} from '@/utils/archive-name';
import { getParentDirectory } from '@/utils/normalize-path';
import { FILE_BROWSER_CONTEXT_KEY } from './composables/use-file-browser-context';
import { useArchiveExtraction } from './composables/use-archive-extraction';

const props = defineProps<{
  selectedEntries: DirEntry[];
}>();

const { t } = useI18n();

const fileBrowserContext = inject(FILE_BROWSER_CONTEXT_KEY, undefined);
const {
  getNamedFolderLabel,
  extractHere,
  extractToNamedFolder,
  extractToPicker,
} = useArchiveExtraction(fileBrowserContext);

const parentDirectory = computed(() => {
  if (fileBrowserContext) {
    return fileBrowserContext.currentPath.value;
  }

  const firstEntry = props.selectedEntries[0];
  return firstEntry ? getParentDirectory(firstEntry.path) : undefined;
});

const archiveEntry = computed(() => {
  const [entry] = props.selectedEntries;

  if (props.selectedEntries.length !== 1 || entry.is_dir || !isArchiveFileName(entry.name)) {
    return null;
  }

  return entry;
});

</script>

<template>
  <ContextMenuSub v-if="archiveEntry">
    <ContextMenuSubTrigger class="file-browser-archive-submenu__trigger">
      <PackageOpenIcon :size="16" />
      <span>{{ t('archive.extract') }}</span>
    </ContextMenuSubTrigger>
    <ContextMenuSubContent class="file-browser-archive-submenu">
      <ContextMenuItem
        :disabled="!parentDirectory"
        @select="extractHere(archiveEntry, parentDirectory!)"
      >
        {{ t('archive.extractHere') }}
      </ContextMenuItem>
      <ContextMenuItem @select="extractToNamedFolder(archiveEntry)">
        {{ getNamedFolderLabel(archiveEntry) }}
      </ContextMenuItem>
      <ContextMenuItem @select="extractToPicker(archiveEntry)">
        {{ t('archive.extractToPicker') }}
      </ContextMenuItem>
    </ContextMenuSubContent>
  </ContextMenuSub>


</template>

<style>
.file-browser-archive-submenu {
  min-width: 220px;
  padding: 8px;
}

.file-browser-archive-submenu__trigger {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
