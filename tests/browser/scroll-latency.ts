import {
  computed, createApp, defineComponent, h, nextTick,
} from 'vue';
import type { DirEntry } from '../../src/types/dir-entry';
import { useFileBrowserSmoothWheel } from '../../src/modules/navigator/components/file-browser/composables/use-file-browser-smooth-wheel';
import { useFileBrowserVirtualLayout } from '../../src/modules/navigator/components/file-browser/composables/use-file-browser-virtual-layout';

const count = 20_000;
const entries: DirEntry[] = Array.from({ length: count }, (_, index) => ({
  name: `file-${index}.txt`,
  path: `C:/large-folder/file-${index}.txt`,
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
}));

let layout!: ReturnType<typeof useFileBrowserVirtualLayout>;

const App = defineComponent({
  setup() {
    layout = useFileBrowserVirtualLayout({
      entries: computed(() => entries),
      layout: () => 'list',
      grouping: () => 'none',
    });
    const wheel = useFileBrowserSmoothWheel();

    return () => h('div', {
      id: 'viewport',
      class: 'file-browser__scroll-area-viewport',
      style: {
        width: '800px',
        height: '600px',
        overflowY: 'auto',
      },
      onWheel: wheel.handleWheel,
      onScroll: (event: Event) => {
        wheel.handleScroll(event);
        layout.handleScroll(event);
      },
    }, h('div', {
      style: {
        ...layout.spacerStyle.value,
        position: 'relative',
      },
    }, h('div', {
      style: {
        position: 'absolute',
        width: '100%',
        ...layout.windowStyle.value,
      },
    }, layout.visibleRows.value.map(row => h('div', {
      'class': 'visible-entry',
      'style': {
        height: `${row.size}px`,
      },
      'data-index': row.type === 'list-entry' ? row.entryIndex : undefined,
    }, row.type === 'list-entry' ? row.entry.name : '')))));
  },
});

createApp(App).mount('#app');
const viewport = document.querySelector<HTMLElement>('#viewport')!;
layout.setScrollViewportRef(viewport);

declare global {
  interface Window {
    __scrollProbe?: {
      ready: boolean;
      runBurst: () => Promise<{
        initialOffset: number;
        firstFrameLatencyMs: number;
        dispatchDurationMs: number;
        totalDurationMs: number;
        finalOffset: number;
        visibleCount: number;
        firstVisibleIndex: number;
        scrollHeight: number;
      }>;
    };
  }
}

window.__scrollProbe = {
  ready: true,
  async runBurst() {
    viewport.scrollTop = 0;
    await nextTick();
    const target = viewport.querySelector<HTMLElement>('.visible-entry')!;
    const start = performance.now();

    for (let index = 0; index < 50; index += 1) {
      const event = new WheelEvent('wheel', {
        deltaY: 100,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      if (!event.defaultPrevented) throw new Error(`Wheel event ${index} escaped`);
    }

    const dispatchDurationMs = performance.now() - start;
    const initialOffset = viewport.scrollTop;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const firstFrameLatencyMs = performance.now() - start;

    while (Math.abs(viewport.scrollTop - 4800) > 0.5 && performance.now() - start < 2500) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }

    await nextTick();

    return {
      initialOffset,
      firstFrameLatencyMs,
      dispatchDurationMs,
      totalDurationMs: performance.now() - start,
      finalOffset: viewport.scrollTop,
      visibleCount: viewport.querySelectorAll('.visible-entry').length,
      firstVisibleIndex: Number(viewport.querySelector<HTMLElement>('.visible-entry')?.dataset.index),
      scrollHeight: viewport.scrollHeight,
    };
  },
};
