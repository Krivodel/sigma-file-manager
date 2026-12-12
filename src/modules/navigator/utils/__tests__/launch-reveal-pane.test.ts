// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { describe, expect, it } from 'vitest';
import { findLaunchRevealPane } from '../launch-reveal-pane';

describe('findLaunchRevealPane', () => {
  it('waits for the target tab pane instead of delivering the reveal to the previous tab', () => {
    const oldPane = { id: 'old' };
    const tabs = [{
      id: 'new-tab',
      path: 'C:/Downloads',
    }];
    const panes = new Map([['old-tab', oldPane]]);

    expect(findLaunchRevealPane(tabs, panes, 'C:/Downloads')).toBeNull();

    const newPane = { id: 'new' };
    panes.set('new-tab', newPane);
    expect(findLaunchRevealPane(tabs, panes, 'C:/Downloads')).toBe(newPane);
  });

  it('routes a reveal to the matching split pane, not the focused one', () => {
    const leftPane = { id: 'left' };
    const rightPane = { id: 'right' };
    const tabs = [
      {
        id: 'left-tab',
        path: 'C:/Projects',
      },
      {
        id: 'right-tab',
        path: 'D:/Downloads',
      },
    ];
    const panes = new Map([
      ['left-tab', leftPane],
      ['right-tab', rightPane],
    ]);

    expect(findLaunchRevealPane(tabs, panes, 'd:\\DOWNLOADS\\')).toBe(rightPane);
    expect(findLaunchRevealPane(tabs, panes, 'E:/Missing')).toBeNull();
  });
});
