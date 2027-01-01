// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, nextTick, ref } from 'vue';
import type { Ref } from 'vue';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  registerDropContainer,
  unregisterDropContainer,
} from '@/composables/use-drop-target-registry';
import { useFileBrowserExternalDrop } from '../use-file-browser-external-drop';
import type { DragOperationType } from '../use-file-browser-drag';

interface DragDropEventPayload {
  type: 'enter' | 'over' | 'leave' | 'drop';
  paths?: string[];
  operation?: 'copy' | 'move';
  dropId?: number;
  virtualFiles?: boolean;
  lockFolder?: boolean;
  urls?: string[];
  position?: {
    x: number;
    y: number;
  };
}

const setFocusMock = vi.fn();
const registerLayerMock = vi.fn(() => 'drag-layer');
const unregisterLayerMock = vi.fn();
const listeners = new Map<string, (event: { payload: DragDropEventPayload }) => void>();
const invokeMock = vi.fn();

function send(payload: DragDropEventPayload) {
  listeners.get('tauri://drag-' + payload.type)?.({ payload });
}

vi.mock('pinia', () => ({
  storeToRefs: () => ({
    isBackgroundManagerOpen: {
      value: false,
    },
  }),
}));

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    listen: (name: string, handler: (event: { payload: DragDropEventPayload }) => void) => {
      listeners.set(name, handler);
      return Promise.resolve(() => listeners.delete(name));
    },
  }),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setFocus: setFocusMock,
  }),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@/components/ui/toaster', () => ({ toast: { error: vi.fn() } }));

vi.mock('@/stores/runtime/dismissal-layer', () => ({
  useDismissalLayerStore: () => ({
    registerLayer: registerLayerMock,
    unregisterLayer: unregisterLayerMock,
  }),
}));

vi.mock('@/stores/runtime/drop-overlay', () => ({
  useDropOverlayStore: () => ({
    isBackgroundManagerOpen: false,
  }),
}));

let mountedWrapper: VueWrapper | null = null;
let registeredPaneIds: number[] = [];

function setElementRect(element: Element, rect: {
  left: number;
  top: number;
  right: number;
  bottom: number;
}) {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      ...rect,
      x: rect.left,
      y: rect.top,
      width: rect.right - rect.left,
      height: rect.bottom - rect.top,
      toJSON: () => ({}),
    }),
  });
}

function createDropTarget(path: string): HTMLElement {
  const element = document.createElement('div');
  element.setAttribute('data-drop-target', '');
  element.setAttribute('data-entry-path', path);
  setElementRect(element, {
    left: 0,
    top: 0,
    right: 100,
    bottom: 100,
  });

  return element;
}

async function mountExternalDrop() {
  const componentRef = ref<Element | null>(null);
  const currentPath = ref('/current');
  const entriesContainerRef = ref<Element | null>(null);
  const onDrop = vi.fn<(sourcePaths: string[], targetPath: string, operation: DragOperationType) => Promise<boolean>>();
  const onUrlDrop = vi.fn<(urls: string[], targetPath: string) => Promise<boolean>>();
  let externalDrop = {} as ReturnType<typeof useFileBrowserExternalDrop>;

  const wrapper = mount(defineComponent({
    setup() {
      externalDrop = useFileBrowserExternalDrop({
        componentRef,
        currentPath,
        entriesContainerRef,
        onDrop,
        onUrlDrop,
      });

      return {
        componentRef,
        entriesContainerRef,
      };
    },
    template: '<div ref="componentRef"><div ref="entriesContainerRef" /></div>',
  }), {
    attachTo: document.body,
  });

  await nextTick();
  await Promise.resolve();

  const paneId = registerDropContainer({
    componentRef,
    currentPath,
    entriesContainerRef,
  });
  registeredPaneIds.push(paneId);

  return {
    wrapper,
    componentRef: componentRef as Ref<Element>,
    entriesContainerRef: entriesContainerRef as Ref<Element>,
    externalDrop,
    onDrop,
    onUrlDrop,
  };
}

describe('useFileBrowserExternalDrop', () => {
  beforeEach(() => {
    listeners.clear();
    invokeMock.mockReset().mockResolvedValue(true);
    setFocusMock.mockClear();
    registerLayerMock.mockClear();
    unregisterLayerMock.mockClear();

    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      value: {
        escape: (value: string) => value,
      },
    });
  });

  afterEach(() => {
    mountedWrapper?.unmount();
    mountedWrapper = null;

    for (const paneId of registeredPaneIds) {
      unregisterDropContainer(paneId);
    }

    registeredPaneIds = [];
    document.body.replaceChildren();
  });

  it('recomputes the current target after mounted drop targets refresh', async () => {
    const mounted = await mountExternalDrop();
    mountedWrapper = mounted.wrapper;

    expect(mounted.componentRef.value).toBeTruthy();
    expect(mounted.entriesContainerRef.value).toBeTruthy();
    expect(mounted.externalDrop).toBeTruthy();
    expect(listeners.has('tauri://drag-drop')).toBe(true);

    setElementRect(mounted.componentRef.value, {
      left: 0,
      top: 0,
      right: 200,
      bottom: 200,
    });

    const firstTarget = createDropTarget('folder-a');
    mounted.entriesContainerRef.value.append(firstTarget);

    send({
      type: 'enter',
      paths: ['source.txt'],
      position: {
        x: 50,
        y: 50,
      },
    });

    expect(firstTarget.hasAttribute('data-drag-over')).toBe(true);

    firstTarget.remove();

    const secondTarget = createDropTarget('folder-b');
    mounted.entriesContainerRef.value.append(secondTarget);

    mounted.externalDrop.refreshDropTargets();

    expect(secondTarget.hasAttribute('data-drag-over')).toBe(true);

    send({
      type: 'drop',
      paths: ['source.txt'],
      position: {
        x: 50,
        y: 50,
      },
    });

    expect(mounted.onDrop).toHaveBeenCalledWith(['source.txt'], 'folder-b', 'move');
  });

  it('holds a temporary source until the operation completes and uses the release position', async () => {
    const mounted = await mountExternalDrop();
    mountedWrapper = mounted.wrapper;
    setElementRect(mounted.componentRef.value, {
      left: 0,
      top: 0,
      right: 200,
      bottom: 200,
    });
    mounted.entriesContainerRef.value.append(createDropTarget('folder-a'));
    const paths = ['E:\\Temp\\7zXYZ\\demo.txt'];
    let finish!: (value: boolean) => void;
    mounted.onDrop.mockReturnValue(new Promise<boolean>((resolve) => {
      finish = resolve;
    }));

    send({
      type: 'enter',
      paths: [],
      position: {
        x: 50,
        y: 50,
      },
    });
    send({
      type: 'drop',
      paths,
      position: {
        x: 150,
        y: 50,
      },
      operation: 'copy',
      dropId: 7,
    });
    await flushPromises();

    expect(mounted.onDrop).toHaveBeenCalledWith(paths, '/current', 'copy');
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('respond_external_drop', { id: 7 });
    finish(true);
    await flushPromises();
    expect(invokeMock).toHaveBeenLastCalledWith('respond_external_drop', {
      id: 7,
      success: true,
    });
  });

  it('cancels rejected transfers and excludes panes outside the drop position', async () => {
    const mounted = await mountExternalDrop();
    mountedWrapper = mounted.wrapper;
    setElementRect(mounted.componentRef.value, {
      left: 0,
      top: 0,
      right: 200,
      bottom: 200,
    });
    mounted.onDrop.mockResolvedValue(false);
    const paths = ['C:\\a.txt', 'C:\\b.txt'];

    send({
      type: 'drop',
      paths,
      position: {
        x: 20,
        y: 20,
      },
      operation: 'move',
      dropId: 8,
    });
    await flushPromises();
    expect(mounted.onDrop).toHaveBeenCalledWith(paths, '/current', 'move');
    expect(invokeMock).toHaveBeenLastCalledWith('respond_external_drop', {
      id: 8,
      success: false,
    });

    send({
      type: 'drop',
      paths,
      position: {
        x: 500,
        y: 20,
      },
      dropId: 9,
    });
    await flushPromises();
    expect(mounted.onDrop).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenLastCalledWith('respond_external_drop', {
      id: 9,
      success: false,
    });
  });

  it('delegates virtual files to the Shell and handles URLs only once', async () => {
    const mounted = await mountExternalDrop();
    mountedWrapper = mounted.wrapper;
    setElementRect(mounted.componentRef.value, {
      left: 0,
      top: 0,
      right: 200,
      bottom: 200,
    });
    mounted.entriesContainerRef.value.append(createDropTarget('folder-a'));
    const position = {
      x: 50,
      y: 50,
    };
    send({
      type: 'drop',
      paths: [],
      position,
      virtualFiles: true,
      dropId: 10,
    });
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith('respond_external_drop', {
      id: 10,
      shellPath: 'folder-a',
    });
    const urls = ['https://example.org/a.png'];
    send({
      type: 'drop',
      paths: [],
      position,
      urls,
      lockFolder: true,
    });
    await flushPromises();
    expect(mounted.onUrlDrop).toHaveBeenCalledExactlyOnceWith(urls, '/current');
    expect(mounted.onDrop).not.toHaveBeenCalled();
  });
});
