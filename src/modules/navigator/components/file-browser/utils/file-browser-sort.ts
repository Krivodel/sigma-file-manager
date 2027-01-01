// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import type { DirEntry } from '@/types/dir-entry';
import type { ListSortColumn, ListSortDirection, MediaListColumnId } from '@/types/user-settings';
import type { useDirSizesStore } from '@/stores/runtime/dir-sizes';
import type { ItemTag, TaggedItem } from '@/types/user-stats';
import {
  getDirEntryLinksSortValueFromFields,
  getDirEntryLinkStatusKeyFromFields,
} from '@/utils/dir-entry-link-metadata';
import { getMediaSortValue, isMediaListColumnId } from '@/utils/media-details';
import type { MediaDetails } from '@/types/media-details';
import type { LinkMetadataSortFields } from '@/stores/runtime/link-metadata';

export type DirSizesStore = ReturnType<typeof useDirSizesStore>;

export type FileBrowserEntrySortTagContext = {
  tags: ItemTag[];
  taggedItems: TaggedItem[];
  getLinkSortFields?: (entry: DirEntry) => LinkMetadataSortFields;
  getDirectorySize?: (path: string) => number | null;
  getMediaDetails?: (entry: DirEntry) => MediaDetails | null | undefined;
};

const nameCollator = new Intl.Collator(undefined, { numeric: true });

export function getFileBrowserEntryResolvedSizeBytes(entry: DirEntry, dirSizesStore: DirSizesStore): number {
  if (entry.is_file) {
    return Number(entry.size) || 0;
  }

  if (entry.trash_metadata?.size) {
    return entry.trash_metadata.size;
  }

  const sizeInfo = dirSizesStore.getSize(entry.path);

  if (sizeInfo && (sizeInfo.status === 'Complete' || (sizeInfo.status === 'Loading' && sizeInfo.size > 0))) {
    return sizeInfo.size;
  }

  return 0;
}

function getFileBrowserEntryStaticSizeBytes(entry: DirEntry, getDirectorySize?: (path: string) => number | null): number {
  if (entry.is_file || entry.drive_metadata) {
    return Number(entry.size) || 0;
  }

  return entry.trash_metadata?.size ?? getDirectorySize?.(entry.path) ?? 0;
}

export function sortFileBrowserEntries(
  items: DirEntry[],
  column: ListSortColumn,
  direction: ListSortDirection,
  tagContext?: FileBrowserEntrySortTagContext,
): DirEntry[] {
  if (isMediaListColumnId(column)) {
    return sortByMediaDetail(items, column, direction, tagContext?.getMediaDetails);
  }

  const multiplier = direction === 'asc' ? 1 : -1;
  const tagNamesByPath = column === 'tags' && tagContext ? createTagNamesByPath(tagContext) : undefined;
  const getLinkSortFields = tagContext?.getLinkSortFields;

  return [...items].sort((entryA, entryB) => {
    // Folder placement is independent of the selected key and its direction.
    if (entryA.is_dir !== entryB.is_dir) return entryA.is_dir ? -1 : 1;

    let comparison: number;

    if (column === 'name') {
      comparison = nameCollator.compare(entryA.name, entryB.name);
    }
    else if (column === 'kind') {
      // Match Windows Explorer: sort files by their extension, not by the
      // translated generic kind label (which made ordinary files tie).
      comparison = nameCollator.compare(
        entryA.is_dir ? '' : (entryA.ext ?? '').toLocaleLowerCase(),
        entryB.is_dir ? '' : (entryB.ext ?? '').toLocaleLowerCase(),
      );

      if (comparison === 0) {
        comparison = nameCollator.compare(entryA.name, entryB.name);
      }
    }
    else if (column === 'links') {
      const linkFieldsA = getLinkSortFields?.(entryA);
      const linkFieldsB = getLinkSortFields?.(entryB);

      comparison = getDirEntryLinksSortValueFromFields(
        entryA.is_file,
        linkFieldsA?.hard_link_count ?? entryA.hard_link_count,
      ) - getDirEntryLinksSortValueFromFields(
        entryB.is_file,
        linkFieldsB?.hard_link_count ?? entryB.hard_link_count,
      );
    }
    else if (column === 'items') {
      const itemsA = Number(entryA.item_count ?? -1);
      const itemsB = Number(entryB.item_count ?? -1);
      comparison = itemsA - itemsB;
    }
    else if (column === 'size') {
      const sizeA = getFileBrowserEntryStaticSizeBytes(entryA, tagContext?.getDirectorySize);
      const sizeB = getFileBrowserEntryStaticSizeBytes(entryB, tagContext?.getDirectorySize);
      comparison = sizeA - sizeB;
    }
    else if (column === 'modified') {
      comparison = Number(entryA.modified_time) - Number(entryB.modified_time);
    }
    else if (column === 'created') {
      comparison = Number(entryA.created_time) - Number(entryB.created_time);
    }
    else if (column === 'originalLocation') {
      comparison = nameCollator.compare(
        entryA.trash_metadata?.original_folder ?? '',
        entryB.trash_metadata?.original_folder ?? '',
      );
    }
    else if (column === 'deletedAt') {
      comparison = Number(entryA.trash_metadata?.deleted_at ?? 0) - Number(entryB.trash_metadata?.deleted_at ?? 0);
    }
    else if (column === 'linkStatus') {
      const linkFieldsA = getLinkSortFields?.(entryA);
      const linkFieldsB = getLinkSortFields?.(entryB);

      comparison = nameCollator.compare(
        getDirEntryLinkStatusKeyFromFields(
          linkFieldsA?.link_type ?? entryA.link_type,
          linkFieldsA?.link_status ?? entryA.link_status,
        ) ?? '',
        getDirEntryLinkStatusKeyFromFields(
          linkFieldsB?.link_type ?? entryB.link_type,
          linkFieldsB?.link_status ?? entryB.link_status,
        ) ?? '',
      );
    }
    else if (column === 'tags') {
      comparison = compareTagNameLists(
        tagNamesByPath?.get(entryA.path) ?? [],
        tagNamesByPath?.get(entryB.path) ?? [],
      );

      if (comparison === 0) {
        comparison = nameCollator.compare(entryA.name, entryB.name);
      }
    }
    else {
      return 0;
    }

    return comparison * multiplier;
  });
}

/** Items without a value come last in both directions, so that a mixed folder starts with the files that have one. */
function sortByMediaDetail(
  items: DirEntry[],
  column: MediaListColumnId,
  direction: ListSortDirection,
  getMediaDetails: FileBrowserEntrySortTagContext['getMediaDetails'],
): DirEntry[] {
  const multiplier = direction === 'asc' ? 1 : -1;

  return items
    .map(entry => ({
      entry,
      value: getMediaSortValue(getMediaDetails?.(entry), column),
    }))
    .sort((itemA, itemB) => {
      if (itemA.entry.is_dir !== itemB.entry.is_dir) return itemA.entry.is_dir ? -1 : 1;
      const comparison = compareMediaValues(itemA.value, itemB.value, multiplier);
      return comparison || nameCollator.compare(itemA.entry.name, itemB.entry.name);
    })
    .map(item => item.entry);
}

function compareMediaValues(
  valueA: number | string | null,
  valueB: number | string | null,
  multiplier: number,
): number {
  if (valueA === null || valueB === null) {
    return Number(valueA === null) - Number(valueB === null);
  }

  return multiplier * (typeof valueA === 'number' && typeof valueB === 'number'
    ? valueA - valueB
    : nameCollator.compare(String(valueA), String(valueB)));
}

function createTagNamesByPath(tagContext: FileBrowserEntrySortTagContext): Map<string, string[]> {
  const tagsById = new Map(tagContext.tags.map(tag => [tag.id, tag]));
  const tagNamesByPath = new Map<string, string[]>();

  for (const taggedItem of tagContext.taggedItems) {
    const tagNames = taggedItem.tagIds
      .map(tagId => tagsById.get(tagId)?.name.trim())
      .filter((tagName): tagName is string => !!tagName)
      .sort(nameCollator.compare);

    tagNamesByPath.set(taggedItem.path, tagNames);
  }

  return tagNamesByPath;
}

function compareTagNameLists(tagNamesA: string[], tagNamesB: string[]): number {
  const sharedLength = Math.min(tagNamesA.length, tagNamesB.length);

  for (let tagNameIndex = 0; tagNameIndex < sharedLength; tagNameIndex++) {
    const comparison = nameCollator.compare(tagNamesA[tagNameIndex], tagNamesB[tagNameIndex]);

    if (comparison !== 0) {
      return comparison;
    }
  }

  return tagNamesA.length - tagNamesB.length;
}
