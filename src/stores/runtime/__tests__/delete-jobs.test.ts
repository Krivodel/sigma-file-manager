// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises } from '@vue/test-utils';
import { useDeleteJobsStore } from '../delete-jobs';

const { invokeMock, listenMock, showToastMock, statusCenter } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  listenMock: vi.fn(),
  showToastMock: vi.fn(),
  statusCenter: {
    getOperation: vi.fn(),
    addOperation: vi.fn(),
    completeOperation: vi.fn(),
    removeOperation: vi.fn(),
    updateOperation: vi.fn(),
  },
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@tauri-apps/api/event', () => ({ listen: listenMock }));
vi.mock('@/utils/operation-toast', () => ({ showOperationToast: showToastMock }));
vi.mock('@/localization', () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock('../status-center', () => ({ useStatusCenterStore: () => statusCenter }));

async function completeTrashJob(action: () => Promise<void>) {
  const store = useDeleteJobsStore();
  const paths = ['D:/Work/notes.txt'];
  const getUndo = vi.fn(() => action);
  const result = store.startJob(paths, true, {
    label: 'Trash',
    displayPath: 'Work',
    getUndo,
  });
  await flushPromises();
  const jobId = invokeMock.mock.calls.at(-1)![1].jobId as string;
  const finished = listenMock.mock.calls.find(([event]) => event === 'delete-job-finished')![1];
  finished({
    payload: {
      jobId,
      success: true,
      cancelled: false,
      useTrash: true,
      error: null,
      deletedPaths: paths,
    },
  });
  await result;
  expect(getUndo).toHaveBeenCalledWith(paths);
  return {
    store,
    paths,
    toastUndo: showToastMock.mock.calls.at(-1)![0].undo as () => Promise<void>,
  };
}

describe('trash undo integration', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    invokeMock.mockResolvedValue(undefined);
    listenMock.mockResolvedValue(() => {});
  });

  it('passes the native trash undo action and paths to the shared notification history', async () => {
    const action = vi.fn(async () => {});
    const { paths, toastUndo } = await completeTrashJob(action);
    await toastUndo();
    expect(showToastMock).toHaveBeenCalledWith(expect.objectContaining({
      paths: { sources: paths },
      undo: expect.any(Function),
    }));
    expect(action).toHaveBeenCalledOnce();
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });
});
