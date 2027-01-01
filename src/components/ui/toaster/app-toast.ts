// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import type { ToastType } from './types';
import { markRaw, toRaw, watch } from 'vue';
import type { Component } from 'vue';
import { toast as sonnerToast } from 'vue-sonner';
import type { ExternalToast } from 'vue-sonner';
import ToastStatic from './toast-static.vue';
import ToastProgress from './toast-progress.vue';
import type { NotificationCategory } from '@/types/notifications';
import { isNotificationAllowed, notificationSettings } from '@/utils/notification-preferences';

type AppToastOptions = ExternalToast & {
  category?: NotificationCategory;
  isError?: boolean;
};
const activeCategories = new Map<string | number, {
  category: NotificationCategory;
  isError: boolean;
}>();
let suppressedId = 0;

function showCustomToast(component: Component, options?: AppToastOptions): string | number {
  if (!isAllowedCustomComponent(component)) {
    throw new Error('toast.custom only accepts ToastStatic or ToastProgress from @/components/ui/toaster.');
  }

  const { category = 'other', isError = false, ...data } = options ?? {};

  if (!isNotificationAllowed(category, isError)) {
    if (data.id !== undefined) dismissToast(data.id);
    return data.id ?? `suppressed-notification-${++suppressedId}`;
  }

  const id = sonnerToast.custom(markRaw(component), {
    ...data,
    onDismiss: (item) => {
      activeCategories.delete(item.id);
      data.onDismiss?.(item);
    },
    onAutoClose: (item) => {
      activeCategories.delete(item.id);
      data.onAutoClose?.(item);
    },
  });
  activeCategories.set(id, {
    category,
    isError,
  });
  return id;
}

function dismissToast(id?: string | number) {
  if (id === undefined) activeCategories.clear();
  else activeCategories.delete(id);
  return sonnerToast.dismiss(id);
}

function showPromiseToast<T>(value: Promise<T> | (() => Promise<T>), data?: Parameters<typeof sonnerToast.promise<T>>[1]) {
  if (isNotificationAllowed('other')) return sonnerToast.promise(value, data);
  const running = Promise.resolve().then(() => typeof value === 'function' ? value() : value);
  void running.catch(() => {});
  return { unwrap: () => running };
}

const allowedCustomComponents = new Set<Component>([ToastStatic, ToastProgress]);

function isAllowedCustomComponent(component: Component): boolean {
  const resolved = toRaw(component);
  return allowedCustomComponents.has(resolved);
}

function staticDescription(data?: AppToastOptions): string {
  if (!data?.description) {
    return '';
  }

  return typeof data.description === 'string' ? data.description : '';
}

function showStaticToast(title: string, data?: AppToastOptions, type?: ToastType) {
  const rest: Record<string, unknown> = data ? { ...data } : {};
  delete rest.description;
  delete rest.componentProps;

  return showCustomToast(ToastStatic, {
    ...(rest as AppToastOptions),
    componentProps: {
      data: {
        type,
        title,
        description: staticDescription(data),
      },
    },
  });
}

export const toast = Object.assign(
  (message: string, data?: AppToastOptions) => showStaticToast(message, data),
  {
    custom: showCustomToast,
    dismiss: dismissToast,
    promise: showPromiseToast,
    getHistory: sonnerToast.getHistory.bind(sonnerToast),
    getToasts: sonnerToast.getToasts.bind(sonnerToast),
    error: (title: string, data?: AppToastOptions) => showStaticToast(title, {
      ...data,
      category: data?.category ?? 'errors',
      isError: true,
    }, 'error'),
    success: (title: string, data?: AppToastOptions) => showStaticToast(title, data, 'success'),
    warning: (title: string, data?: AppToastOptions) => showStaticToast(title, data, 'warning'),
    info: (title: string, data?: AppToastOptions) => showStaticToast(title, data),
    loading: (title: string, data?: AppToastOptions) => showStaticToast(title, data),
    message: (title: string, data?: AppToastOptions) => showStaticToast(title, data),
  },
);

watch(notificationSettings, () => {
  for (const [id, { category, isError }] of activeCategories) {
    if (!isNotificationAllowed(category, isError)) dismissToast(id);
  }
}, {
  deep: true,
  flush: 'sync',
});
