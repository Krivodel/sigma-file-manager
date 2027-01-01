// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

export type ShellMenuSource = 'legacy' | 'modern';

export interface ShellContextMenuItem {
  id: number;
  name: string;
  verb: string | null;
  icon: string | null;
  children: ShellContextMenuItem[] | null;
  source?: ShellMenuSource;
  commandPath?: string[];
}

export interface ShellMenuSeparator {
  isSeparator: true;
}

export type ShellMenuListItem = ShellContextMenuItem | ShellMenuSeparator;

const REMOVED_MENU_NAMES = new Set([
  'open in terminal',
  'open in windows terminal',
  'открыть в терминале',
  'открыть в терминале windows',
  'compress',
  'сжать',
  'quick view',
  'быстрый просмотр',
  'open with',
  'открыть с помощью',
]);

function normalizeName(name: string): string {
  return name.replace(/&/g, '').trim().replace(/\s+/g, ' ').replace(/(?:\.{3}|…)$/, '').toLocaleLowerCase();
}

export function isShellPrintMenuItem(item: ShellContextMenuItem): boolean {
  return /^print(?:to)?$/i.test(item.verb ?? '') || ['print', 'печать'].includes(normalizeName(item.name));
}

function filterItems(items: ShellContextMenuItem[], source: ShellMenuSource, showPrint: boolean, parentPath: string[] = []): ShellContextMenuItem[] {
  return items.flatMap((item) => {
    // Flattening the shell menu must not reintroduce the removed actions via
    // a Windows or third-party copy of the same command.
    if (REMOVED_MENU_NAMES.has(normalizeName(item.name)) || /^(?:openinterminal|windowsterminal|openas)$/i.test(item.verb ?? '')) {
      return [];
    }

    // Native printing follows the same preference as Sigma's Print action.
    if (!showPrint && isShellPrintMenuItem(item)) {
      return [];
    }

    const commandPath = [...parentPath, item.name];
    const children = item.children ? filterItems(item.children, source, showPrint, commandPath) : null;

    if (!item.name.trim() || item.name.startsWith('-') || (item.children && !children?.length)) return [];
    if (item.id <= 0 && !children?.length) return [];

    return [{
      ...item,
      source,
      commandPath,
      children,
    }];
  });
}

export function combineShellContextMenus(
  legacy: ShellContextMenuItem[],
  modern: ShellContextMenuItem[],
  showPrint = false,
): ShellMenuListItem[] {
  const legacyItems = filterItems(legacy, 'legacy', showPrint);
  const legacyNames = new Set(legacyItems.map(item => normalizeName(item.name)));
  const modernItems = filterItems(modern, 'modern', showPrint).filter(item => !legacyNames.has(normalizeName(item.name)));

  return [
    ...modernItems,
    ...(modernItems.length && legacyItems.length ? [{ isSeparator: true as const }] : []),
    ...legacyItems,
  ];
}
