<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { BellIcon } from '@lucide/vue';
import { SettingsItem } from '@/modules/settings';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { useUserSettingsStore } from '@/stores/storage/user-settings';
import { NOTIFICATION_CATEGORIES } from '@/types/notifications';

const { t } = useI18n();
const store = useUserSettingsStore();
</script>

<template>
  <SettingsItem
    :title="t('settings.general.notifications.title')"
    :description="t('settings.general.notifications.description')"
    :icon="BellIcon"
  >
    <Switch
      :model-value="store.userSettings.notifications.enabled"
      :aria-label="t('settings.general.notifications.title')"
      @update:model-value="store.set('notifications.enabled', $event)"
    />
    <template #nested>
      <div class="notification-settings">
        <label
          v-for="category in NOTIFICATION_CATEGORIES"
          :key="category"
          class="notification-settings__option"
        >
          <Checkbox
            :model-value="store.userSettings.notifications.categories[category]"
            :disabled="!store.userSettings.notifications.enabled"
            @update:model-value="store.set(`notifications.categories.${category}`, $event === true)"
          />
          <span>{{ t(`settings.general.notifications.${category}`) }}</span>
        </label>
      </div>
    </template>
  </SettingsItem>
</template>

<style scoped>
.notification-settings {
  display: grid;
  gap: 12px 24px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
}

.notification-settings__option {
  display: flex;
  align-items: center;
  cursor: pointer;
  font-size: 0.875rem;
  gap: 8px;
}
</style>
