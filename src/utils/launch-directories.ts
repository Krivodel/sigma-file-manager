// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import type { DirEntry } from '@/types/dir-entry';
import normalizePath, {
  canonicalizePath,
  getParentDirectory,
  isWindowsDriveRootPath,
} from '@/utils/normalize-path';
import { LOCATIONS_VIRTUAL_PATH } from '@/utils/virtual-locations';

export interface LaunchContext {
  args: string[];
  cwd: string | null;
  executableDir: string | null;
  hadAbsorbedShellPaths: boolean;
  hadDelegatedShellPaths: boolean;
}

export interface LaunchTarget {
  directoryPath: string;
  focusPath: string | null;
}

function getPathDedupeKey(path: string): string {
  return /^[A-Za-z]:/.test(path) ? path.toLowerCase() : path;
}

function trimLaunchPathQuotes(path: string): string {
  const trimmedPath = path.trim();

  if (
    trimmedPath.length >= 2
    && ((trimmedPath.startsWith('"') && trimmedPath.endsWith('"'))
      || (trimmedPath.startsWith('\'') && trimmedPath.endsWith('\'')))
  ) {
    return trimmedPath.slice(1, -1).trim();
  }

  if (trimmedPath.startsWith('"')) {
    return trimmedPath.slice(1);
  }

  if (trimmedPath.endsWith('"')) {
    return trimmedPath.slice(0, -1);
  }

  return trimmedPath;
}

function normalizeLaunchPathCandidate(path: string): string {
  const withoutQuotes = trimLaunchPathQuotes(path);
  const normalizedPath = normalizePath(withoutQuotes);

  if (isWindowsDriveRootPath(normalizedPath)) {
    return `${canonicalizePath(normalizedPath)}/`;
  }

  return normalizedPath;
}

function getExplorerSelectionPath(arg: string): string | null {
  const match = arg.trim().match(/^\/select(?:,|:)(.*)$/i);

  return match ? match[1].trim() : null;
}

function isExplorerSwitch(arg: string): boolean {
  return /^\/(?:e|n|separate|idlist|factory|embedding)$/i.test(arg.trim());
}

export function getLaunchDirectoryCandidates(context: LaunchContext): string[] {
  const candidates: string[] = [];
  const seenPaths = new Set<string>();

  const launchArgs = context.args.slice(1);

  for (let index = 0; index < launchArgs.length; index += 1) {
    const arg = launchArgs[index];
    let rawCandidatePath = getExplorerSelectionPath(arg);

    if (rawCandidatePath !== null && !rawCandidatePath) {
      rawCandidatePath = launchArgs[index + 1]?.trim() ?? '';
      index += 1;
    }

    if (rawCandidatePath === null && isExplorerSwitch(arg)) {
      continue;
    }

    const candidatePath = normalizeLaunchPathCandidate(rawCandidatePath ?? arg);

    if (!candidatePath || candidatePath.startsWith('-')) {
      continue;
    }

    const dedupeKey = getPathDedupeKey(candidatePath);

    if (seenPaths.has(dedupeKey)) {
      continue;
    }

    seenPaths.add(dedupeKey);
    candidates.push(candidatePath);
  }

  if (candidates.length === 0 && context.hadAbsorbedShellPaths) {
    candidates.push(LOCATIONS_VIRTUAL_PATH);
  }

  return candidates;
}

export function hasLaunchDirectoryCandidates(context: LaunchContext | undefined): boolean {
  return context !== undefined && getLaunchDirectoryCandidates(context).length > 0;
}

export async function resolvePathLaunchTarget(
  rawPath: string,
  getDirEntry: (path: string) => Promise<DirEntry | null>,
  selectDirectory = false,
): Promise<LaunchTarget | null> {
  const dirEntry = await getDirEntry(rawPath);

  if (!dirEntry) {
    return null;
  }

  const resolvedPath = normalizePath(dirEntry.path);

  if (dirEntry.is_dir) {
    return {
      directoryPath: selectDirectory ? getParentDirectory(resolvedPath) : resolvedPath,
      focusPath: selectDirectory ? resolvedPath : null,
    };
  }

  if (dirEntry.is_file) {
    return {
      directoryPath: getParentDirectory(resolvedPath),
      focusPath: resolvedPath,
    };
  }

  return null;
}

export async function resolveLaunchTargetsFromArgs(
  context: LaunchContext,
  getDirEntry: (path: string) => Promise<DirEntry | null>,
): Promise<LaunchTarget[]> {
  const launchTargets: LaunchTarget[] = [];
  const candidatePaths = getLaunchDirectoryCandidates(context);
  const selectedPaths = new Set<string>();
  const launchArgs = context.args.slice(1);

  for (let index = 0; index < launchArgs.length; index += 1) {
    const selectedPath = getExplorerSelectionPath(launchArgs[index]);

    if (selectedPath === null) continue;

    const path = selectedPath || launchArgs[++index] || '';
    selectedPaths.add(getPathDedupeKey(normalizeLaunchPathCandidate(path)));
  }

  for (const candidatePath of candidatePaths) {
    const launchTarget = await resolvePathLaunchTarget(
      candidatePath,
      getDirEntry,
      selectedPaths.has(getPathDedupeKey(candidatePath)),
    );

    if (launchTarget) {
      launchTargets.push(launchTarget);
    }
  }

  return launchTargets;
}
