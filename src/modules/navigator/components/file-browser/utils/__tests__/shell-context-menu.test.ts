// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { describe, expect, it } from 'vitest';
import { combineShellContextMenus, type ShellContextMenuItem } from '../shell-context-menu';

function item(name: string, id = 1, children: ShellContextMenuItem[] | null = null, verb: string | null = null): ShellContextMenuItem {
  return {
    name,
    id,
    children,
    verb,
    icon: null,
  };
}

describe('shell context menu integration', () => {
  it('keeps native commands at the root without adding a shell extensions wrapper', () => {
    expect(combineShellContextMenus([item('Legacy command', 4)], [item('Modern command', 8)]))
      .toEqual([
        {
          ...item('Modern command', 8),
          source: 'modern',
          commandPath: ['Modern command'],
        },
        { isSeparator: true },
        {
          ...item('Legacy command', 4),
          source: 'legacy',
          commandPath: ['Legacy command'],
        },
      ]);
  });

  it('keeps command IDs, verbs, icons and source through any native submenu depth', () => {
    const leaf = {
      ...item('Hash', 57, null, 'hash'),
      icon: 'data:image/png;base64,icon',
    };
    const [root] = combineShellContextMenus([item('7-Zip', 0, [item('Advanced', 0, [leaf])])], []);
    expect(root).toMatchObject({
      name: '7-Zip',
      source: 'legacy',
      children: [{
        name: 'Advanced',
        source: 'legacy',
        children: [{
          ...leaf,
          source: 'legacy',
          commandPath: ['7-Zip', 'Advanced', 'Hash'],
        }],
      }],
    });
  });

  it('deduplicates modern and legacy captions without dropping distinct commands', () => {
    const result = combineShellContextMenus([item('Scan file…', 7)], [item('&Scan  file...', 8), item('Other command', 9)]);
    expect(result).toHaveLength(3);
    expect(result).toContainEqual({
      ...item('Other command', 9),
      source: 'modern',
      commandPath: ['Other command'],
    });
    expect(result).toContainEqual({
      ...item('Scan file…', 7),
      source: 'legacy',
      commandPath: ['Scan file…'],
    });
  });

  it('does not allow native Print to bypass Sigma print visibility', () => {
    expect(combineShellContextMenus([
      item('Imprimir', 1, null, 'PRINT'),
      item('Print...', 2),
      item('Печать', 3),
      item('Print to', 4, null, 'printto'),
      item('Empty parent', 0, [item('Печать', 5)]),
    ], [item('Print', 8), item('Keep', 9)])).toEqual([{
      ...item('Keep', 9),
      source: 'modern',
      commandPath: ['Keep'],
    }]);
  });

  it('preserves native Print commands and their IDs when printing is enabled', () => {
    const print = item('Печать', 25, null, 'print');
    expect(combineShellContextMenus([print], [item('Печать', 34)], true)).toEqual([{
      ...print,
      source: 'legacy',
      commandPath: ['Печать'],
    }]);
  });

  it('does not reintroduce removed actions through either native provider or a nested shell submenu', () => {
    const archive = item('7-Zip', 0, [item('Add to archive…', 24)]);
    expect(combineShellContextMenus([
      item('Открыть в Терминале', 1),
      item('Сжать', 2),
      item('Быстрый просмотр', 3),
      item('Terminal submenu', 0, [item('Open in Terminal...', 4)]),
      archive,
    ], [item('&Open in Windows Terminal', 5), item('Compress', 6), item('Quick View', 7), item('Terminal', 8, null, 'WindowsTerminal')], true))
      .toEqual([{
        ...archive,
        source: 'legacy',
        commandPath: ['7-Zip'],
        children: [{
          ...item('Add to archive…', 24),
          source: 'legacy',
          commandPath: ['7-Zip', 'Add to archive…'],
        }],
      }]);
  });

  it('does not insert leading, trailing or standalone separators for empty or failed sources', () => {
    expect(combineShellContextMenus([], [])).toEqual([]);
    expect(combineShellContextMenus([item('-'), item('Empty', 0, []), item('Invalid', 0)], [])).toEqual([]);
    expect(combineShellContextMenus([], [item('Command')])).toHaveLength(1);
  });
});
