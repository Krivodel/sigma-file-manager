// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { describe, expect, it } from 'vitest';
import type { DirEntry } from '@/types/dir-entry';
import type { ListSortColumn } from '@/types/user-settings';
import type { MediaDetails } from '@/types/media-details';
import { sortFileBrowserEntries } from '../file-browser-sort';

function createEntry(overrides: Partial<DirEntry>): DirEntry {
  return {
    name: 'item',
    ext: null,
    path: `/items/${overrides.name ?? 'item'}`,
    size: 0,
    item_count: null,
    modified_time: 0,
    accessed_time: 0,
    created_time: 0,
    mime: null,
    is_file: true,
    is_dir: false,
    is_symlink: false,
    is_hidden: false,
    ...overrides,
  };
}

describe('sortFileBrowserEntries', () => {
  it('keeps folders before files while sorting their names', () => {
    const entries = [
      createEntry({
        name: 'alpha.txt',
        path: '/alpha.txt',
      }),
      createEntry({
        name: 'zeta',
        path: '/zeta',
        is_file: false,
        is_dir: true,
      }),
      createEntry({
        name: 'beta',
        path: '/beta',
        is_file: false,
        is_dir: true,
      }),
    ];
    const sorted = sortFileBrowserEntries(entries, 'name', 'asc');

    expect(sorted.map(entry => entry.name)).toEqual(['beta', 'zeta', 'alpha.txt']);
  });

  it('sorts the folders and files independently by name and modification date', () => {
    const entries = [
      createEntry({
        name: 'zeta',
        path: '/zeta',
        is_file: false,
        is_dir: true,
        modified_time: 30,
      }),
      createEntry({
        name: 'alpha.txt',
        path: '/alpha.txt',
        modified_time: 10,
      }),
      createEntry({
        name: 'beta',
        path: '/beta',
        is_file: false,
        is_dir: true,
        modified_time: 20,
      }),
    ];

    expect(sortFileBrowserEntries(entries, 'name', 'asc').map(entry => entry.name)).toEqual([
      'beta',
      'zeta',
      'alpha.txt',
    ]);

    expect(sortFileBrowserEntries(entries, 'modified', 'asc').map(entry => entry.name)).toEqual([
      'beta',
      'zeta',
      'alpha.txt',
    ]);
  });

  it.each<ListSortColumn>(['name', 'kind', 'size', 'modified', 'created', 'items', 'links', 'linkStatus', 'tags'])(
    'keeps folders first in both directions for %s without changing the source array', (column) => {
      const entries = [
        createEntry({
          name: 'first.txt',
          modified_time: 1,
          created_time: 1,
          size: 1,
          item_count: 1,
        }),
        createEntry({
          name: 'folder-b',
          is_dir: true,
          is_file: false,
          modified_time: 3,
          created_time: 3,
        }),
        createEntry({
          name: 'last.txt',
          modified_time: 5,
          created_time: 5,
          size: 500,
          item_count: 500,
        }),
        createEntry({
          name: 'folder-a',
          is_dir: true,
          is_file: false,
          modified_time: 2,
          created_time: 2,
        }),
      ];
      const original = [...entries];

      for (const direction of ['asc', 'desc'] as const) {
        const sorted = sortFileBrowserEntries(entries, column, direction);
        expect(sorted.map(entry => entry.is_dir)).toEqual([true, true, false, false]);
      }

      expect(sortFileBrowserEntries(entries, 'modified', 'desc').map(entry => entry.name))
        .toEqual(['folder-b', 'folder-a', 'last.txt', 'first.txt']);
      expect(entries).toEqual(original);
    },
  );

  it('keeps directories in existing order for size sort', () => {
    const entries = [
      createEntry({
        name: 'small-folder',
        path: '/small-folder',
        is_file: false,
        is_dir: true,
      }),
      createEntry({
        name: 'large-folder',
        path: '/large-folder',
        is_file: false,
        is_dir: true,
      }),
    ];
    const sorted = sortFileBrowserEntries(entries, 'size', 'desc');

    expect(sorted.map(entry => entry.name)).toEqual(['small-folder', 'large-folder']);
  });

  it('sorts tags by normalized tag name lists', () => {
    const entries = [
      createEntry({
        path: '/zeta',
        name: 'zeta.txt',
      }),
      createEntry({
        path: '/untagged-b',
        name: 'untagged-b.txt',
      }),
      createEntry({
        path: '/untagged-a',
        name: 'untagged-a.txt',
      }),
      createEntry({
        path: '/alpha-beta',
        name: 'alpha-beta.txt',
      }),
      createEntry({
        path: '/alpha',
        name: 'alpha.txt',
      }),
    ];

    const sorted = sortFileBrowserEntries(entries, 'tags', 'asc', {
      tags: [
        {
          id: 'beta',
          name: 'Beta',
          color: '#3b82f6',
        },
        {
          id: 'alpha',
          name: 'Alpha',
          color: '#ef4444',
        },
        {
          id: 'zeta',
          name: 'Zeta',
          color: '#22c55e',
        },
      ],
      taggedItems: [
        {
          path: '/alpha-beta',
          tagIds: ['beta', 'alpha'],
          addedAt: 0,
          isFile: true,
        },
        {
          path: '/zeta',
          tagIds: ['zeta'],
          addedAt: 0,
          isFile: true,
        },
        {
          path: '/alpha',
          tagIds: ['alpha'],
          addedAt: 0,
          isFile: true,
        },
      ],
    });

    expect(sorted.map(entry => entry.path)).toEqual([
      '/untagged-a',
      '/untagged-b',
      '/alpha',
      '/alpha-beta',
      '/zeta',
    ]);
  });

  it('sorts files by kind', () => {
    const entries = [
      createEntry({
        name: 'shortcut',
        link_type: 'shortcut',
      }),
      createEntry({
        name: 'normal',
      }),
      createEntry({
        name: 'hardlink',
        link_type: 'hardlink',
      }),
    ];

    const sorted = sortFileBrowserEntries(entries, 'kind', 'asc');

    expect(sorted.map(entry => entry.name)).toEqual(['hardlink', 'normal', 'shortcut']);
  });

  it('sorts files by hard link count', () => {
    const entries = [
      createEntry({
        name: 'two',
        hard_link_count: 2,
      }),
      createEntry({
        name: 'one',
        hard_link_count: 1,
      }),
    ];

    const sorted = sortFileBrowserEntries(entries, 'links', 'asc');

    expect(sorted.map(entry => entry.name)).toEqual(['one', 'two']);
  });

  it('sorts link columns from metadata context without mutating entries', () => {
    const entries = [
      createEntry({
        name: 'two',
      }),
      createEntry({
        name: 'one',
      }),
    ];
    const hardLinkCountsByName = new Map([
      ['two', 2],
      ['one', 1],
    ]);

    const sorted = sortFileBrowserEntries(entries, 'links', 'asc', {
      tags: [],
      taggedItems: [],
      getLinkSortFields: entry => ({
        link_type: null,
        link_status: null,
        hard_link_count: hardLinkCountsByName.get(entry.name) ?? null,
      }),
    });

    expect(sorted.map(entry => entry.name)).toEqual(['one', 'two']);
    expect(entries.every(entry => entry.hard_link_count === undefined)).toBe(true);
  });

  it('sorts files by link status', () => {
    const entries = [
      createEntry({
        name: 'valid',
        link_type: 'symlink',
        link_status: 'valid',
      }),
      createEntry({
        name: 'broken',
        link_type: 'symlink',
        link_status: 'broken',
      }),
    ];

    const sorted = sortFileBrowserEntries(entries, 'linkStatus', 'asc');

    expect(sorted.map(entry => entry.name)).toEqual(['broken', 'valid']);
  });

  it('keeps files without a media detail at the end in both directions', () => {
    const entries = ['c.mp3', 'text.txt', 'a.mp3', 'b.mp3', 'folder'].map(name => createEntry({ name }));
    const durations: Record<string, number> = {
      'a.mp3': 30,
      'b.mp3': 10,
      'c.mp3': 10,
    };

    function sortNames(direction: 'asc' | 'desc') {
      return sortFileBrowserEntries(entries, 'duration', direction, {
        tags: [],
        taggedItems: [],
        getMediaDetails: entry => ({ duration: durations[entry.name] ?? null }) as MediaDetails,
      }).map(entry => entry.name);
    }

    expect(sortNames('asc')).toEqual(['b.mp3', 'c.mp3', 'a.mp3', 'folder', 'text.txt']);
    expect(sortNames('desc')).toEqual(['a.mp3', 'b.mp3', 'c.mp3', 'folder', 'text.txt']);
  });
});
