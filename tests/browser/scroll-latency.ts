import {
  computed, createApp, defineComponent, h, nextTick,
} from 'vue';
import type { DirEntry } from '../../src/types/dir-entry';
import { useFileBrowserSmoothWheel } from '../../src/modules/navigator/components/file-browser/composables/use-file-browser-smooth-wheel';
import { useFileBrowserVirtualLayout } from '../../src/modules/navigator/components/file-browser/composables/use-file-browser-virtual-layout';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '../../src/components/ui/tooltip';
import { installTextFieldReselection } from '../../src/utils/text-field-reselection';
import TabDraggable from '../../src/modules/tab-bar/tab-draggable/tab-draggable.vue';

installTextFieldReselection(document);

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
      runTabWidthTest: () => Promise<Array<{
        count: number;
        available: number;
        widths: number[];
        scrollWidth: number;
        viewportWidth: number;
      }>>;
      runTooltipTest: () => Promise<{
        hitUnderlyingButton: boolean;
        wrapperPointerEvents: string;
        closedOnLeave: boolean;
      }>;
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
  async runTabWidthTest() {
    for (const url of [
      '/src/modules/tab-bar/tab-bar.vue?vue&type=style&index=0&lang.css',
      '/src/modules/tab-bar/tab/tab.vue?vue&type=style&index=0&lang.css',
    ]) await import(/* @vite-ignore */ url);
    const results = [];

    for (const [count, available] of [[1, 900], [6, 900], [4, 220]]) {
      const root = document.createElement('div');
      root.className = 'tabs-sizing-probe';
      root.style.cssText = `position:fixed;left:0;top:0;width:${available}px;height:36px;--window-toolbar-height:36px;--tab-height:36px`;
      document.body.appendChild(root);
      const style = document.createElement('style');
      style.textContent = '.tabs-sizing-probe * {box-sizing:border-box}';
      document.head.appendChild(style);
      const items = Array.from({ length: count }, (_, index) => index);
      const app = createApp({
        render: () => h('div', {
          class: 'tab-bar',
        }, [
          h('div', { class: 'tab-bar__base-container' }, [
            h('div', { class: 'tab-bar__base' }, [
              h(TabDraggable, {
                items,
                parentSelector: '.tabs-sizing-probe',
              }, {
                item: () => h('div', {
                  class: 'tab',
                  style: { '--tab-width': '100px' },
                }, [
                  h('div', { class: 'tab__title' }, [h('span', 'Long directory name '.repeat(15))]),
                ]),
              }),
            ]),
          ]),
          h('button', {
            class: 'tab-bar__add-tab-button',
            style: { width: '28px' },
          }, '+'),
        ]),
      });
      app.mount(root);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const viewport = root.querySelector<HTMLElement>('.tab-bar__base-container')!;
      results.push({
        count,
        available,
        widths: [...root.querySelectorAll('.tab')].map(tab => tab.getBoundingClientRect().width),
        scrollWidth: viewport.scrollWidth,
        viewportWidth: viewport.clientWidth,
      });
      app.unmount();
      root.remove();
      style.remove();
    }

    return results;
  },
  async runTooltipTest() {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const tooltipApp = createApp({
      render: () => h(TooltipProvider, {}, {
        default: () => h(Tooltip, { defaultOpen: true }, {
          default: () => [
            h(TooltipTrigger, { asChild: true }, {
              default: () => h('button', {
                id: 'tooltip-probe-trigger',
                style: {
                  position: 'fixed',
                  top: '20px',
                  left: '20px',
                },
              }, 'Trigger'),
            }),
            h(TooltipContent, { side: 'right' }, { default: () => 'Tooltip probe' }),
          ],
        }),
      }),
    });
    tooltipApp.mount(root);
    const button = document.createElement('button');
    let clicked = false;
    button.addEventListener('click', () => {
      clicked = true;
    });
    document.body.appendChild(button);

    try {
      await new Promise(resolve => setTimeout(resolve, 250));
      const tooltip = document.querySelector<HTMLElement>('.sigma-ui-tooltip-content')!;
      const rect = tooltip.getBoundingClientRect();
      Object.assign(button.style, {
        position: 'fixed',
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        zIndex: '49',
      });
      const wrapperPointerEvents = getComputedStyle(tooltip.parentElement!).pointerEvents;
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) as HTMLElement | null;
      hit?.click();
      root.querySelector('#tooltip-probe-trigger')!.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      await new Promise(resolve => setTimeout(resolve, 350));
      return {
        hitUnderlyingButton: hit === button && clicked,
        wrapperPointerEvents,
        closedOnLeave: !document.querySelector('.sigma-ui-tooltip-content'),
      };
    }
    finally {
      tooltipApp.unmount();
      root.remove();
      button.remove();
    }
  },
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
