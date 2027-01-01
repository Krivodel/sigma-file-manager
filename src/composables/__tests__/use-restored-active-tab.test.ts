// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { effectScope } from 'vue';
import { expect, it } from 'vitest';
import { useRestoredActiveTab, useRestoredChoice } from '../use-restored-active-tab';

it('restores the dashboard section and tag after remount, ignoring an absent route tab', () => {
  const open = () => ({
    tab: useRestoredChoice('dashboard', ['favorites', 'tagged'] as const, 'favorites', true),
    tag: useRestoredActiveTab('dashboard-tagged-tag', '', true),
  });
  const first = effectScope();
  const second = effectScope();
  try {
    const initial = first.run(open)!;
    initial.tab.value = 'tagged';
    initial.tag.value = 'unity';
    first.stop();
    const restored = second.run(open)!;
    restored.tab.value = undefined;
    expect(restored.tab.value).toBe('tagged');
    expect(restored.tag.value).toBe('unity');
  }
  finally {
    second.stop();
    localStorage.removeItem('sigma:last:dashboard');
    localStorage.removeItem('sigma:last:dashboard-tagged-tag');
  }
});
