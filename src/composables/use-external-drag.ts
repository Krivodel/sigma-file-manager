// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { onMounted, onUnmounted } from 'vue';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { invoke } from '@tauri-apps/api/core';
import { toast } from '@/components/ui/toaster';
import { isVirtualDirectoryPath } from '@/utils/virtual-path-constants';

type DragData = {
  position: {
    x: number;
    y: number;
  };
  operation?: 'copy' | 'move';
  lockFolder?: boolean;
  paths: string[];
  urls?: string[];
  virtualFiles?: boolean;
  dropId?: number;
};

type DragEvent = ({ type: 'enter' | 'over' | 'drop' } & DragData) | { type: 'leave' };

type DropTarget = {
  path?: string;
  transfer: () => Promise<boolean>;
  onShellCopy?: () => void;
};

type Handler = (event: DragEvent) => DropTarget | undefined;
const handlers = new Set<Handler>();

// Only the pane under the release point can claim the source. Keep Windows
// informed until the dialog and job both finish, even if the pane is closed.
async function dispatch(event: DragEvent) {
  let target: DropTarget | undefined;
  const id = event.type === 'drop' ? event.dropId : undefined;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  let success = false;
  let delegated = false;

  try {
    for (const handler of handlers) {
      const match = handler(event);
      target ??= match;
    }

    if (event.type !== 'drop' || !target || (target.path && isVirtualDirectoryPath(target.path))) return;

    if (event.virtualFiles) {
      if (target.path && id != null) {
        delegated = true;
        success = await invoke<boolean>('respond_external_drop', {
          id,
          shellPath: target.path,
        });

        if (success) target.onShellCopy?.();
      }

      return;
    }

    if (id != null) {
      function claim() {
        return invoke<boolean>('respond_external_drop', { id });
      }

      if (!await claim()) return;

      keepAlive = setInterval(() => {
        void claim().catch(console.error);
      }, 30000);
    }

    success = await target.transfer();
  }
  catch (error) {
    toast.error(String(error));
  }
  finally {
    if (keepAlive) clearInterval(keepAlive);

    if (id != null && !delegated) {
      await invoke('respond_external_drop', {
        id,
        success,
      }).catch(console.error);
    }
  }
}

let listeners: Promise<() => void>[] = [];

export function useExternalDrag(handler: Handler) {
  onMounted(() => {
    handlers.add(handler);
    if (handlers.size > 1) return;

    // onDragDropEvent strips native metadata, including the operation and drop ID.
    const webview = getCurrentWebview();
    listeners = (['enter', 'over', 'drop', 'leave'] as const).map(type =>
      webview.listen<DragData>('tauri://drag-' + type, ({ payload }) => {
        void dispatch({
          ...payload,
          type,
        });
      }),
    );
  });

  onUnmounted(() => {
    handlers.delete(handler);
    if (handlers.size) return;

    listeners.forEach(listener => void listener.then(unlisten => unlisten()));
    listeners = [];
  });
}
