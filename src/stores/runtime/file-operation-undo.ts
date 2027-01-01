// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { defineStore } from 'pinia';
import type { UndoAction } from '@/utils/operation-toast';

export const useFileOperationUndoStore = defineStore('file-operation-undo', () => {
  type Entry = {
    paths: string[];
    expiresAt: number;
    undo: UndoAction;
  };
  const history: Entry[] = [];
  let running: Promise<string[]> | null = null;

  function remember(action: UndoAction, paths: string[]): UndoAction | null {
    // Restoring an operation must not add its inverse back to the history.
    if (running) return null;
    const now = Date.now();
    while (history.length && history[0].expiresAt < now) history.shift();
    let completed = false;
    const entry: Entry = {
      paths: [...paths],
      expiresAt: now + 10 * 60 * 1000,
      undo: async () => { await execute(entry); },
    };

    async function execute(record: Entry): Promise<string[]> {
      if (completed) return [];
      if (running) return running;
      // Start on a microtask so running is set before action invokes other jobs.
      running = Promise.resolve().then(async () => {
        await action();
        completed = true;
        const index = history.indexOf(record);
        if (index >= 0) history.splice(index, 1);
        return record.paths;
      }).finally(() => { running = null; });
      return running;
    }

    history.push(entry);
    return entry.undo;
  }

  async function undoLast(): Promise<string[]> {
    if (running) return running;

    while (history.length) {
      const entry = history[history.length - 1];

      if (Date.now() > entry.expiresAt) {
        history.pop();
        continue;
      }

      await entry.undo();
      return entry.paths;
    }

    return [];
  }

  return {
    remember,
    undoLast,
  };
});
