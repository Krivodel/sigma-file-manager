// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { useFileBrowserSmoothWheel } from '../use-file-browser-smooth-wheel';

function createHarness() {
  let nextFrame: FrameRequestCallback | null = null;
  let frameId = 0;
  const requestFrame = vi.fn((callback: FrameRequestCallback) => {
    nextFrame = callback;
    return ++frameId;
  });
  const cancelFrame = vi.fn();
  vi.stubGlobal('requestAnimationFrame', requestFrame);
  vi.stubGlobal('cancelAnimationFrame', cancelFrame);

  const wrapper = mount(defineComponent({
    setup() {
      const { handleWheel, handleScroll } = useFileBrowserSmoothWheel();
      return () => h('div', {
        onWheel: handleWheel,
        onScroll: handleScroll,
      }, [h('div', { class: 'nested' })]);
    },
  }));
  const viewport = wrapper.element as HTMLElement;
  Object.defineProperties(viewport, {
    scrollHeight: {
      value: 1000,
      configurable: true,
    },
    clientHeight: {
      value: 200,
      configurable: true,
    },
    scrollWidth: {
      value: 200,
      configurable: true,
    },
    clientWidth: {
      value: 200,
      configurable: true,
    },
  });

  function wheel(deltaY: number, options: WheelEventInit = {}, target = viewport) {
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY,
      ...options,
    });
    target.dispatchEvent(event);
    return event;
  }

  function frame(time: number) {
    const callback = nextFrame;
    nextFrame = null;
    if (!callback) return false;
    callback(time);
    return true;
  }

  return {
    wrapper,
    viewport,
    wheel,
    frame,
    requestFrame,
    cancelFrame,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useFileBrowserSmoothWheel', () => {
  it('accumulates real wheel magnitude and settles like AtomicArt', () => {
    const harness = createHarness();
    const { viewport, wheel, frame, wrapper } = harness;

    expect(wheel(100).defaultPrevented).toBe(true);
    expect(wheel(200).defaultPrevented).toBe(true);

    for (let index = 1; index <= 80 && frame(index * 16); index += 1) { /* settle */ }

    expect(viewport.scrollTop).toBeCloseTo(288, 1);
    wrapper.unmount();
  });

  it('leaves precision touchpads and unscrollable boundaries native', () => {
    const harness = createHarness();
    const { viewport, wheel, requestFrame, wrapper } = harness;

    expect(wheel(12).defaultPrevented).toBe(false);
    viewport.scrollTop = 800;
    expect(wheel(100).defaultPrevented).toBe(false);
    expect(requestFrame).not.toHaveBeenCalled();
    expect(wheel(-100).defaultPrevented).toBe(true);
    wrapper.unmount();
  });

  it('lets a scrollable descendant consume its own wheel event', () => {
    const harness = createHarness();
    const { viewport, wheel, requestFrame, wrapper } = harness;
    const nested = viewport.querySelector<HTMLElement>('.nested')!;
    nested.style.overflowY = 'auto';
    Object.defineProperties(nested, {
      scrollHeight: {
        value: 500,
        configurable: true,
      },
      clientHeight: {
        value: 100,
        configurable: true,
      },
    });

    expect(wheel(100, {}, nested).defaultPrevented).toBe(false);
    expect(requestFrame).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('yields to an external scroll instead of pulling the viewport back', () => {
    const harness = createHarness();
    const { viewport, wheel, frame, cancelFrame, wrapper } = harness;

    wheel(100);
    frame(16);
    viewport.scrollTop = 500;
    viewport.dispatchEvent(new Event('scroll'));
    expect(cancelFrame).toHaveBeenCalled();
    expect(wheel(100).defaultPrevented).toBe(true);
    frame(32);
    expect(viewport.scrollTop).toBeGreaterThan(500);
    wrapper.unmount();
  });

  it('moves on the wheel event itself instead of waiting behind a busy render frame', () => {
    const harness = createHarness();
    const { viewport, wheel, requestFrame, wrapper } = harness;

    expect(wheel(100).defaultPrevented).toBe(true);
    expect(viewport.scrollTop).toBeGreaterThan(0);
    expect(viewport.scrollTop).toBeLessThan(96);
    expect(requestFrame).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('coalesces a burst of wheel events without losing distance or queuing frames', () => {
    const harness = createHarness();
    const { viewport, wheel, frame, requestFrame, wrapper } = harness;
    Object.defineProperty(viewport, 'scrollHeight', {
      value: 100_000,
      configurable: true,
    });

    for (let index = 0; index < 50; index += 1) expect(wheel(100).defaultPrevented).toBe(true);

    expect(requestFrame).toHaveBeenCalledOnce();
    expect(viewport.scrollTop).toBeGreaterThan(0);

    for (let index = 1; index <= 100 && frame(index * 16); index += 1) { /* settle */ }

    expect(viewport.scrollTop).toBeCloseTo(4800, 1);
    wrapper.unmount();
  });

  it('does not force a layout measurement on every animation frame', () => {
    const harness = createHarness();
    const { viewport, wheel, frame, wrapper } = harness;
    let scrollHeightReads = 0;
    Object.defineProperty(viewport, 'scrollHeight', {
      configurable: true,
      get() {
        scrollHeightReads += 1;
        return 1000;
      },
    });

    wheel(100);
    const readsBeforeFrames = scrollHeightReads;

    for (let index = 1; index <= 10; index += 1) frame(index * 16);

    expect(readsBeforeFrames).toBeGreaterThan(0);
    expect(scrollHeightReads).toBe(readsBeforeFrames);
    wrapper.unmount();
  });

  it('does not measure non-scrollable row descendants during wheel handling', () => {
    const harness = createHarness();
    const { viewport, wheel, wrapper } = harness;
    let target = viewport.querySelector<HTMLElement>('.nested')!;

    for (let index = 0; index < 12; index += 1) {
      const child = document.createElement('div');
      target.appendChild(child);
      target = child;
      Object.defineProperty(child, 'scrollHeight', {
        get() {
          throw new Error('A normal file row must not force a layout read');
        },
      });
    }

    expect(wheel(100, {}, target).defaultPrevented).toBe(true);
    wrapper.unmount();
  });

  it('hands the wheel to the file list when a nested scroller is at its boundary', () => {
    const harness = createHarness();
    const { viewport, wheel, wrapper } = harness;
    const nested = viewport.querySelector<HTMLElement>('.nested')!;
    nested.style.overflowY = 'auto';
    Object.defineProperties(nested, {
      scrollHeight: {
        value: 500,
        configurable: true,
      },
      clientHeight: {
        value: 100,
        configurable: true,
      },
    });
    nested.scrollTop = 400;

    expect(wheel(100, {}, nested).defaultPrevented).toBe(true);
    expect(viewport.scrollTop).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it('preserves zoom modifiers and native precision scrolling', () => {
    const harness = createHarness();
    const { wheel, requestFrame, wrapper } = harness;

    expect(wheel(100, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(wheel(100, { metaKey: true }).defaultPrevented).toBe(false);
    expect(wheel(9).defaultPrevented).toBe(false);
    expect(requestFrame).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('supports line-mode wheels and horizontal fallback without blocking an edge', () => {
    const harness = createHarness();
    const { viewport, wheel, wrapper } = harness;
    Object.defineProperty(viewport, 'scrollWidth', {
      value: 1000,
      configurable: true,
    });
    viewport.scrollTop = 800;

    expect(wheel(3, { deltaMode: WheelEvent.DOM_DELTA_LINE }).defaultPrevented).toBe(true);
    expect(viewport.scrollLeft).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it('does not jump the whole accumulated distance after a delayed frame', () => {
    const harness = createHarness();
    const { viewport, wheel, frame, wrapper } = harness;
    Object.defineProperty(viewport, 'scrollHeight', {
      value: 100_000,
      configurable: true,
    });

    for (let index = 0; index < 50; index += 1) wheel(100);
    const beforeFrame = viewport.scrollTop;
    frame(5000);

    expect(beforeFrame).toBeGreaterThan(0);
    expect(viewport.scrollTop).toBeGreaterThan(beforeFrame);
    expect(viewport.scrollTop).toBeLessThan(1000);
    wrapper.unmount();
  });

  it('remeasures and finishes when the folder shrinks during an animation', () => {
    const harness = createHarness();
    const { viewport, wheel, frame, wrapper } = harness;
    let contentHeight = 1000;
    let scrollTop = 0;
    let reads = 0;
    Object.defineProperties(viewport, {
      scrollHeight: {
        configurable: true,
        get() {
          reads += 1;
          return contentHeight;
        },
      },
      scrollTop: {
        configurable: true,
        get() {
          return scrollTop;
        },
        set(value: number) {
          scrollTop = Math.max(0, Math.min(contentHeight - viewport.clientHeight, value));
        },
      },
    });

    for (let index = 0; index < 8; index += 1) wheel(100);
    contentHeight = 400;

    let frames = 0;

    while (frames < 100 && frame((frames + 1) * 16)) frames += 1;

    expect(frames).toBeLessThan(100);
    expect(viewport.scrollTop).toBeCloseTo(200, 1);
    expect(reads).toBeLessThan(5);
    wrapper.unmount();
  });

  it('reverses an in-flight wheel burst instead of replaying queued movement', () => {
    const harness = createHarness();
    const { viewport, wheel, frame, requestFrame, wrapper } = harness;

    for (let index = 0; index < 6; index += 1) wheel(100);
    frame(16);
    const beforeReverse = viewport.scrollTop;

    for (let index = 0; index < 6; index += 1) wheel(-100);

    for (let index = 2; index <= 80 && frame(index * 16); index += 1) { /* settle */ }

    expect(viewport.scrollTop).toBeCloseTo(0, 1);
    expect(beforeReverse).toBeGreaterThan(0);
    expect(requestFrame.mock.calls.length).toBeLessThan(80);
    wrapper.unmount();
  });

  it('finishes with an integer-quantized browser scroll position', () => {
    const harness = createHarness();
    const { viewport, wheel, frame, wrapper } = harness;
    let pixelOffset = 0;
    Object.defineProperty(viewport, 'scrollTop', {
      configurable: true,
      get() {
        return pixelOffset;
      },
      set(value: number) {
        pixelOffset = Math.floor(value);
      },
    });

    wheel(100);
    let frames = 0;

    while (frames < 100 && frame((frames + 1) * 16)) frames += 1;

    expect(viewport.scrollTop).toBe(96);
    expect(frames).toBeLessThan(100);
    wrapper.unmount();
  });
});
