// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { arePathsEquivalent } from '@/utils/file-operation-paths';

export function findLaunchRevealPane<T>(
  tabs: readonly {
    id: string;
    path: string;
  }[] | null,
  panes: ReadonlyMap<string, T>,
  parentPath: string,
): T | null {
  const targetTab = tabs?.find(tab => arePathsEquivalent(tab.path, parentPath));

  return targetTab ? panes.get(targetTab.id) ?? null : null;
}
