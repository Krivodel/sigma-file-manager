// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { reactive } from 'vue';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

const sonner = vi.hoisted(() => ({
  custom: vi.fn((_component, options) => options?.id ?? 'toast-id'),
  dismiss: vi.fn(),
  promise: vi.fn(),
  getHistory: vi.fn(() => []),
  getToasts: vi.fn(() => []),
}));
vi.mock('vue-sonner', () => ({ toast: sonner }));
vi.mock('../toast-static.vue', () => ({ default: {} }));
vi.mock('../toast-progress.vue', () => ({ default: {} }));

import { toast } from '../app-toast';
import ToastStatic from '../toast-static.vue';
import ToastProgress from '../toast-progress.vue';
import { createDefaultNotificationSettings, notificationSettings } from '@/utils/notification-preferences';

beforeEach(() => {
  toast.dismiss();
  notificationSettings.value = reactive(createDefaultNotificationSettings());
  vi.clearAllMocks();
});

describe('notification settings', () => {
  it('filters individual operation categories without blocking other categories', () => {
    notificationSettings.value.categories.move = false;
    toast.custom(ToastStatic, { category: 'move' });
    expect(sonner.custom).not.toHaveBeenCalled();
    toast.custom(ToastStatic, { category: 'copy' });
    expect(sonner.custom).toHaveBeenCalledOnce();
  });

  it('blocks all types, including errors, progress and extension notifications', () => {
    notificationSettings.value.enabled = false;
    toast('Message');
    toast.error('Error');
    toast.custom(ToastStatic, { category: 'extensions' });
    toast.custom(ToastProgress, { category: 'copy' });
    expect(sonner.custom).not.toHaveBeenCalled();
  });

  it('applies the error checkbox to errors from every category', () => {
    notificationSettings.value.categories.errors = false;
    toast.error('Error');
    toast.custom(ToastStatic, {
      category: 'create',
      isError: true,
    });
    expect(sonner.custom).not.toHaveBeenCalled();
    toast.custom(ToastStatic, { category: 'create' });
    expect(sonner.custom).toHaveBeenCalledOnce();
  });

  it('immediately dismisses visible notifications when their checkbox is disabled', () => {
    toast.custom(ToastProgress, {
      id: 'moving',
      category: 'move',
    });
    notificationSettings.value.categories.move = false;
    expect(sonner.dismiss).toHaveBeenCalledWith('moving');
  });

  it('keeps individual choices when toggling all notifications off and on', () => {
    notificationSettings.value.categories.copy = false;
    notificationSettings.value.enabled = false;
    notificationSettings.value.enabled = true;
    toast.custom(ToastStatic, { category: 'copy' });
    expect(sonner.custom).not.toHaveBeenCalled();
    toast.custom(ToastStatic, { category: 'move' });
    expect(sonner.custom).toHaveBeenCalledOnce();
  });

  it('keeps stable progress IDs while suppressed', () => {
    notificationSettings.value.enabled = false;
    expect(toast.custom(ToastProgress, {
      id: 'progress',
      category: 'extensions',
    })).toBe('progress');
    expect(sonner.custom).not.toHaveBeenCalled();
  });

  it('still runs the operation behind a suppressed promise notification', async () => {
    notificationSettings.value.enabled = false;
    const operation = vi.fn(async () => 42);
    const result = toast.promise(operation, { loading: 'Working' });
    expect(await result?.unwrap()).toBe(42);
    expect(operation).toHaveBeenCalledOnce();
    expect(sonner.promise).not.toHaveBeenCalled();
  });

  it('keeps successful rename notifications off by default', () => {
    toast.custom(ToastStatic, { category: 'rename' });
    expect(sonner.custom).not.toHaveBeenCalled();
    notificationSettings.value.categories.rename = true;
    toast.custom(ToastStatic, { category: 'rename' });
    expect(sonner.custom).toHaveBeenCalledOnce();
  });
});
