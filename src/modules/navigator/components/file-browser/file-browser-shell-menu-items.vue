<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<script setup lang="ts">
import { computed } from 'vue';
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import type { ShellContextMenuItem, ShellMenuListItem } from './utils/shell-context-menu';

const props = defineProps<{
  items: ShellMenuListItem[];
  menuKind: 'context' | 'dropdown';
}>();

const emit = defineEmits<{ invoke: [item: ShellContextMenuItem] }>();
const components = computed(() => props.menuKind === 'dropdown'
  ? {
      item: DropdownMenuItem,
      separator: DropdownMenuSeparator,
      sub: DropdownMenuSub,
      content: DropdownMenuSubContent,
      trigger: DropdownMenuSubTrigger,
    }
  : {
      item: ContextMenuItem,
      separator: ContextMenuSeparator,
      sub: ContextMenuSub,
      content: ContextMenuSubContent,
      trigger: ContextMenuSubTrigger,
    });
</script>

<template>
  <template
    v-for="(item, index) in items"
    :key="'isSeparator' in item ? `separator-${index}` : `${item.source}-${item.id}-${item.name}`"
  >
    <component
      :is="components.separator"
      v-if="'isSeparator' in item"
    />
    <component
      :is="components.sub"
      v-else-if="item.children?.length"
    >
      <component
        :is="components.trigger"
        class="file-browser-shell-menu__item"
      >
        <img
          v-if="item.icon"
          :src="item.icon"
          alt=""
          class="file-browser-shell-menu__icon"
        >
        <span>{{ item.name }}</span>
      </component>
      <Teleport
        to="body"
        :disabled="menuKind !== 'dropdown'"
      >
        <component
          :is="components.content"
          class="file-browser-shell-menu__submenu"
        >
          <FileBrowserShellMenuItems
            :items="item.children"
            :menu-kind="menuKind"
            @invoke="emit('invoke', $event)"
          />
        </component>
      </Teleport>
    </component>
    <component
      :is="components.item"
      v-else
      class="file-browser-shell-menu__item"
      @select="emit('invoke', item)"
    >
      <img
        v-if="item.icon"
        :src="item.icon"
        alt=""
        class="file-browser-shell-menu__icon"
      >
      <span>{{ item.name }}</span>
    </component>
  </template>
</template>

<style>
.file-browser-shell-menu__item {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.file-browser-shell-menu__item > span {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-browser-shell-menu__icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  object-fit: contain;
}

.file-browser-shell-menu__submenu {
  overflow: hidden auto;
  min-width: 200px;
  max-width: 320px;
  max-height: min(400px, var(--reka-popper-available-height, calc(100vh - 16px)));
  padding: 4px;
  scrollbar-width: thin;
}
</style>
