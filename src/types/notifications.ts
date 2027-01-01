// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

export const NOTIFICATION_CATEGORIES = [
  'copy', 'move', 'delete', 'create', 'rename', 'links', 'clipboard', 'favorites',
  'archive', 'sharing', 'updates', 'extensions', 'preview', 'tabs',
  'zoom', 'errors', 'other',
] as const;

export type NotificationCategory = typeof NOTIFICATION_CATEGORIES[number];

export type NotificationSettings = {
  enabled: boolean;
  categories: Record<NotificationCategory, boolean>;
};
