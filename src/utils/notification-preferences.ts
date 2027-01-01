// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { shallowRef } from 'vue';
import { NOTIFICATION_CATEGORIES, type NotificationCategory, type NotificationSettings } from '@/types/notifications';

export function createDefaultNotificationSettings(): NotificationSettings {
  return {
    enabled: true,
    categories: Object.fromEntries(NOTIFICATION_CATEGORIES.map(category => [category, category !== 'rename'])) as NotificationSettings['categories'],
  };
}

export const notificationSettings = shallowRef(createDefaultNotificationSettings());

export function isNotificationAllowed(category: NotificationCategory, isError = false): boolean {
  return notificationSettings.value.enabled !== false
    && notificationSettings.value.categories[category] !== false
    && (!isError || notificationSettings.value.categories.errors !== false);
}
