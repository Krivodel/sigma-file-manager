// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { computed, defineComponent, h, nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import type { DirEntry } from '@/types/dir-entry';
import { useFileBrowserSmoothWheel } from '../use-file-browser-smooth-wheel';
import { useFileBrowserVirtualLayout } from '../use-file-browser-virtual-layout';

const ENTRY_COUNT = 20_000;
const ROW_HEIGHT = 42;

function entry(index: number): DirEntry {
  const name = `file-${index}.txt`;

  return {
    name,
    path: `C:/large-folder/${name}`,
    is_dir: false,
    is_file: true,
    is_hidden: false,
    is_symlink: false,
    size: 100,
    created_time: 0,
    modified_time: 0,
    accessed_time: 0,
    item_count: null,
    ext: 'txt',
    mime: 'text/plain',
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('large-folder wheel and virtual-list integration', () => {
  it('moves immediately, coalesces a burst, and updates only a bounded visible window', async () => {
    const entries = Array.from({ length: ENTRY_COUNT }, (_, index) => entry(index));
    const describeEntry = vi.fn(() => undefined);
    const frameQueue: { next: FrameRequestCallback | null } = { next: null };
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
      frameQueue.next = callback;
      return requestFrame.mock.calls.length;
    });
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    let layout!: ReturnType<typeof useFileBrowserVirtualLayout>;
    const wrapper = mount(defineComponent({
      setup() {
        layout = useFileBrowserVirtualLayout({
          entries: computed(() => entries),
          layout: () => 'list',
          grouping: () => 'none',
          entryDescription: describeEntry,
        });
        const wheel = useFileBrowserSmoothWheel();

        return () => h('div', {
          class: 'file-browser__scroll-area-viewport',
          onWheel: wheel.handleWheel,
          onScroll: (event: Event) => {
            wheel.handleScroll(event);
            layout.handleScroll(event);
          },
        }, layout.visibleRows.value.map(row => h('span', {
          'class': 'visible-entry',
          'data-index': row.type === 'list-entry' ? row.entryIndex : undefined,
        })));
      },
    }));
    const viewport = wrapper.element as HTMLElement;
    let scrollHeightReads = 0;
    Object.defineProperties(viewport, {
      clientHeight: {
        value: 600,
        configurable: true,
      },
      scrollHeight: {
        configurable: true,
        get() {
          scrollHeightReads += 1;
          return ENTRY_COUNT * ROW_HEIGHT;
        },
      },
    });
    layout.setScrollViewportRef(viewport);
    await nextTick();

    expect(layout.rows.value).toHaveLength(ENTRY_COUNT);
    expect(describeEntry).toHaveBeenCalledTimes(ENTRY_COUNT);
    expect(wrapper.findAll('.visible-entry').length).toBeLessThan(50);
    const readsBeforeWheel = scrollHeightReads;

    for (let index = 0; index < 50; index += 1) {
      const event = new WheelEvent('wheel', {
        deltaY: 100,
        bubbles: true,
        cancelable: true,
      });
      viewport.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }

    expect(viewport.scrollTop).toBeGreaterThan(0);
    expect(requestFrame).toHaveBeenCalledOnce();
    expect(scrollHeightReads - readsBeforeWheel).toBe(1);

    for (let index = 1; index <= 100; index += 1) {
      const callback = frameQueue.next;
      frameQueue.next = null;
      if (!callback) break;
      callback(index * 16);
      viewport.dispatchEvent(new Event('scroll'));
      await nextTick();
      expect(wrapper.findAll('.visible-entry').length).toBeLessThan(50);
    }

    expect(viewport.scrollTop).toBeCloseTo(4800, 1);
    expect(scrollHeightReads - readsBeforeWheel).toBe(1);
    expect(describeEntry).toHaveBeenCalledTimes(ENTRY_COUNT);
    const firstVisibleIndex = Number(wrapper.find('.visible-entry').attributes('data-index'));
    expect(firstVisibleIndex).toBeGreaterThanOrEqual(100);
    expect(firstVisibleIndex).toBeLessThan(120);
    wrapper.unmount();
  });
});
