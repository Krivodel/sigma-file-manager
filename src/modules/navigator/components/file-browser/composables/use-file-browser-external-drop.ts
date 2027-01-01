// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { ref, onUnmounted, type Ref } from 'vue';
import { useExternalDrag } from '@/composables/use-external-drag';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { storeToRefs } from 'pinia';
import type { DragOperationType } from './use-file-browser-drag';
import { useDismissalLayerStore } from '@/stores/runtime/dismissal-layer';
import { useDropOverlayStore } from '@/stores/runtime/drop-overlay';
import { getDropTargetRegistry } from '@/composables/use-drop-target-registry';

interface DropTargetInfo {
  path: string;
  element: Element;
}

export function useFileBrowserExternalDrop(options: {
  componentRef: Ref<Element | null>;
  currentPath: Ref<string>;
  entriesContainerRef: Ref<Element | null>;
  onDrop: (sourcePaths: string[], targetPath: string, operation: DragOperationType) => Promise<boolean>;
  onShellCopy?: () => void;
  onUrlDrop: (urls: string[], targetPath: string) => Promise<boolean>;
  disableBackgroundDrop?: boolean;
}) {
  const dismissalLayerStore = useDismissalLayerStore();
  const dropOverlayStore = useDropOverlayStore();
  const { isBackgroundManagerOpen } = storeToRefs(dropOverlayStore);
  const isExternalDragActive = ref(false);
  const externalDragItemCount = ref(0);
  const externalDragOperationType = ref<DragOperationType>('move');
  const isCopyOnlyDrop = ref(false);
  const isUrlDrop = ref(false);
  const isCurrentDirLocked = ref(false);
  const isTargetingEntry = ref(false);
  let dropTargets: DropTargetInfo[] = [];
  let currentDropTargetPath = '';
  let dismissalLayerId: string | null = null;
  let draggingUrls = false;
  let latestDragLogicalPosition: {
    x: number;
    y: number;
  } | null = null;

  function toLogicalPosition(physicalX: number, physicalY: number): {
    x: number;
    y: number;
  } {
    const scaleFactor = window.devicePixelRatio || 1;
    return {
      x: physicalX / scaleFactor,
      y: physicalY / scaleFactor,
    };
  }

  function isPhysicalPositionWithinComponent(physicalX: number, physicalY: number): boolean {
    const element = options.componentRef.value;
    if (!element) return false;

    const { x, y } = toLogicalPosition(physicalX, physicalY);
    const rect = element.getBoundingClientRect();
    return (
      x >= rect.left
      && x <= rect.right
      && y >= rect.top
      && y <= rect.bottom
    );
  }

  function collectDropTargets() {
    dropTargets = [];
    const dropTargetRegistry = getDropTargetRegistry();

    for (const container of dropTargetRegistry) {
      const containerElement = container.entriesContainerRef.value;
      if (!containerElement) continue;

      const elements = containerElement.querySelectorAll('[data-drop-target]');
      elements.forEach((element) => {
        const path = element.getAttribute('data-entry-path');

        if (path) {
          dropTargets.push({
            path,
            element,
          });
        }
      });
    }
  }

  function refreshDropTargets() {
    if (!isExternalDragActive.value) {
      return;
    }

    collectDropTargets();

    if (latestDragLogicalPosition) {
      updateTargetAtLogicalPosition(latestDragLogicalPosition.x, latestDragLogicalPosition.y, true);
    }
  }

  function findDropTarget(logicalX: number, logicalY: number): DropTargetInfo | null {
    for (const target of dropTargets) {
      const rect = target.element.getBoundingClientRect();

      if (
        logicalX >= rect.left
        && logicalX <= rect.right
        && logicalY >= rect.top
        && logicalY <= rect.bottom
      ) {
        return target;
      }
    }

    return null;
  }

  function updateDropTargetAttributes(targetPath: string) {
    const dropTargetRegistry = getDropTargetRegistry();

    for (const container of dropTargetRegistry) {
      const containerElement = container.entriesContainerRef.value;
      if (!containerElement) continue;

      containerElement.querySelectorAll('[data-drag-over]').forEach((element) => {
        element.removeAttribute('data-drag-over');
      });
    }

    if (targetPath) {
      for (const container of dropTargetRegistry) {
        const containerElement = container.entriesContainerRef.value;
        if (!containerElement) continue;

        const targetElement = containerElement.querySelector(
          `[data-entry-path="${CSS.escape(targetPath)}"]`,
        );

        if (targetElement) {
          targetElement.setAttribute('data-drag-over', '');
          break;
        }
      }
    }
  }

  function updateTargetAtLogicalPosition(logicalX: number, logicalY: number, forceAttributeUpdate = false) {
    if (!isCurrentDirLocked.value) {
      const target = findDropTarget(logicalX, logicalY);
      const newTargetPath = target ? target.path : '';

      isTargetingEntry.value = !!newTargetPath;

      if (currentDropTargetPath !== newTargetPath || forceAttributeUpdate) {
        currentDropTargetPath = newTargetPath;
        updateDropTargetAttributes(newTargetPath);
      }

      return;
    }

    if (currentDropTargetPath) {
      currentDropTargetPath = '';
      updateDropTargetAttributes('');
    }

    isTargetingEntry.value = false;
  }

  function updateTargetAtPhysicalPosition(physicalX: number, physicalY: number) {
    latestDragLogicalPosition = toLogicalPosition(physicalX, physicalY);
    updateTargetAtLogicalPosition(latestDragLogicalPosition.x, latestDragLogicalPosition.y);
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Shift' && !isCopyOnlyDrop.value) {
      externalDragOperationType.value = 'copy';
    }

    if (event.key === 'Control') {
      isCurrentDirLocked.value = true;
      isTargetingEntry.value = false;
      currentDropTargetPath = '';
      updateDropTargetAttributes('');
    }
  }

  function handleKeyUp(event: KeyboardEvent) {
    if (event.key === 'Shift' && !isCopyOnlyDrop.value) {
      externalDragOperationType.value = 'move';
    }

    if (event.key === 'Control') {
      isCurrentDirLocked.value = false;
    }
  }

  function deactivatePane() {
    isExternalDragActive.value = false;
    isUrlDrop.value = false;
    externalDragOperationType.value = 'move';
    isCurrentDirLocked.value = false;
    isTargetingEntry.value = false;
    currentDropTargetPath = '';
    latestDragLogicalPosition = null;
    dropTargets = [];

    if (dismissalLayerId) {
      dismissalLayerStore.unregisterLayer(dismissalLayerId);
      dismissalLayerId = null;
    }

    updateDropTargetAttributes('');
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('keyup', handleKeyUp);
  }

  function resetState() {
    deactivatePane();
    externalDragItemCount.value = 0;
    draggingUrls = false;
  }

  function activateDrag(urlDrop = false) {
    isExternalDragActive.value = true;
    isUrlDrop.value = urlDrop;
    externalDragOperationType.value = urlDrop ? 'copy' : 'move';
    collectDropTargets();
    getCurrentWindow().setFocus();
    dismissalLayerId = dismissalLayerStore.registerLayer('drag', () => resetState(), 300);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
  }

  function resolveDropTargetPath(): string {
    if (options.disableBackgroundDrop) {
      return currentDropTargetPath;
    }

    return currentDropTargetPath || options.currentPath.value;
  }

  useExternalDrag((event) => {
    if (isBackgroundManagerOpen.value || event.type === 'leave') {
      resetState();
      return;
    }

    const { x, y } = event.position;

    if (event.type === 'enter') {
      externalDragItemCount.value = event.paths.length || event.urls?.length || 1;
      draggingUrls = Boolean(event.urls?.length);
      isCopyOnlyDrop.value = draggingUrls || !!event.virtualFiles;
    }

    if (!isPhysicalPositionWithinComponent(x, y)) {
      if (isExternalDragActive.value) deactivatePane();
      return;
    }

    if (event.lockFolder !== undefined) isCurrentDirLocked.value = event.lockFolder;

    if (event.type === 'drop') {
      collectDropTargets();
      updateTargetAtPhysicalPosition(x, y);
      const targetPath = resolveDropTargetPath();
      const operation = event.operation ?? externalDragOperationType.value;

      resetState();
      if (!targetPath) return;

      const urls = event.urls;
      return {
        path: targetPath,
        transfer: () => urls?.length
          ? options.onUrlDrop(urls, targetPath)
          : options.onDrop(event.paths, targetPath, operation),
        onShellCopy: options.onShellCopy,
      };
    }

    if (!isExternalDragActive.value) activateDrag(draggingUrls);
    if (event.operation) externalDragOperationType.value = event.operation;
    updateTargetAtPhysicalPosition(x, y);
  });

  onUnmounted(resetState);

  return {
    isExternalDragActive,
    externalDragItemCount,
    externalDragOperationType,
    isUrlDrop,
    isCopyOnlyDrop,
    isCurrentDirLocked,
    isTargetingEntry,
    refreshDropTargets,
  };
}
