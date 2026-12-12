// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { onBeforeUnmount } from 'vue';

// Match AtomicArt's default 96 px per wheel unit and 240 ms settling time.
const WHEEL_MULTIPLIER = 96;
const DURATION_MS = 240;
const PIXELS_PER_WHEEL_UNIT = 100;
const LINES_PER_WHEEL_UNIT = 3;
const MAX_FRAME_MS = 32;
const FALLBACK_FRAME_MS = 16;
// WebView can quantize scrollTop/scrollLeft to whole pixels.
const COMPLETION_DISTANCE = 1;
const PRECISION_PIXEL_DELTA = 80;

function smoothDamp(current: number, target: number, velocity: number, deltaSeconds: number) {
  const smoothSeconds = DURATION_MS / 3000;
  const omega = 2 / smoothSeconds;
  const x = omega * deltaSeconds;
  const exponential = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velocity + omega * change) * deltaSeconds;

  return {
    position: target + (change + temp) * exponential,
    velocity: (velocity - omega * temp) * exponential,
  };
}

function quantizationSafePosition(current: number, damped: number, target: number) {
  if (Math.abs(target - current) > COMPLETION_DISTANCE && Math.abs(damped - current) < 1) {
    return current + Math.sign(target - current);
  }

  return damped;
}

function maxOffsets(viewport: HTMLElement) {
  return {
    x: Math.max(0, viewport.scrollWidth - viewport.clientWidth),
    y: Math.max(0, viewport.scrollHeight - viewport.clientHeight),
  };
}

function canScrollInDirection(element: HTMLElement, deltaX: number, deltaY: number) {
  const style = getComputedStyle(element);
  const canScrollY = /auto|scroll/.test(style.overflowY);
  const canScrollX = /auto|scroll/.test(style.overflowX);

  if (!canScrollY && !canScrollX) return false;

  const max = maxOffsets(element);

  return (
    (canScrollY
      && ((deltaY > 0 && element.scrollTop < max.y) || (deltaY < 0 && element.scrollTop > 0)))
    || (canScrollX
      && ((deltaX > 0 && element.scrollLeft < max.x) || (deltaX < 0 && element.scrollLeft > 0)))
  );
}

function hasScrollableDescendant(viewport: HTMLElement, event: WheelEvent) {
  let element = event.target instanceof Element ? event.target : null;

  while (element && element !== viewport) {
    if (element instanceof HTMLElement && canScrollInDirection(element, event.deltaX, event.deltaY)) {
      return true;
    }

    element = element.parentElement;
  }

  return false;
}

function wheelDistance(event: WheelEvent, viewport: HTMLElement) {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return {
      x: event.deltaX * WHEEL_MULTIPLIER / LINES_PER_WHEEL_UNIT,
      y: event.deltaY * WHEEL_MULTIPLIER / LINES_PER_WHEEL_UNIT,
    };
  }

  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return {
      x: event.deltaX * viewport.clientWidth,
      y: event.deltaY * viewport.clientHeight,
    };
  }

  return {
    x: event.deltaX * WHEEL_MULTIPLIER / PIXELS_PER_WHEEL_UNIT,
    y: event.deltaY * WHEEL_MULTIPLIER / PIXELS_PER_WHEEL_UNIT,
  };
}

export function useFileBrowserSmoothWheel() {
  let viewport: HTMLElement | null = null;
  let frameId: number | null = null;
  let lastFrameTime: number | null = null;
  let targetX = 0;
  let targetY = 0;
  let velocityX = 0;
  let velocityY = 0;
  let lastWrittenX = 0;
  let lastWrittenY = 0;
  let maxX = 0;
  let maxY = 0;

  function stop() {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    lastFrameTime = null;
    velocityX = 0;
    velocityY = 0;
  }

  function measureMax(viewportElement: HTMLElement) {
    const max = maxOffsets(viewportElement);
    maxX = max.x;
    maxY = max.y;
  }

  function step(seconds: number) {
    if (!viewport) return true;

    const currentX = viewport.scrollLeft;
    const currentY = viewport.scrollTop;
    const x = smoothDamp(currentX, targetX, velocityX, seconds);
    const y = smoothDamp(currentY, targetY, velocityY, seconds);
    const desiredX = quantizationSafePosition(currentX, x.position, targetX);
    const desiredY = quantizationSafePosition(currentY, y.position, targetY);
    velocityX = x.velocity;
    velocityY = y.velocity;
    viewport.scrollLeft = desiredX;
    viewport.scrollTop = desiredY;
    lastWrittenX = viewport.scrollLeft;
    lastWrittenY = viewport.scrollTop;

    // The browser clamped a write because content shrank during the animation.
    // Only then remeasure; reading scrollHeight on every frame forces layout.
    if (Math.abs(lastWrittenX - desiredX) > 1 || Math.abs(lastWrittenY - desiredY) > 1) {
      measureMax(viewport);
      targetX = Math.max(0, Math.min(maxX, targetX));
      targetY = Math.max(0, Math.min(maxY, targetY));
      if (Math.abs(lastWrittenX - targetX) <= COMPLETION_DISTANCE) velocityX = 0;
      if (Math.abs(lastWrittenY - targetY) <= COMPLETION_DISTANCE) velocityY = 0;
    }

    if (Math.abs(lastWrittenX - targetX) <= COMPLETION_DISTANCE
      && Math.abs(lastWrittenY - targetY) <= COMPLETION_DISTANCE) {
      viewport.scrollLeft = targetX;
      viewport.scrollTop = targetY;
      stop();
      return true;
    }

    return false;
  }

  function animate(now: number) {
    frameId = null;

    if (!viewport) {
      stop();
      return;
    }

    const elapsed = lastFrameTime === null ? FALLBACK_FRAME_MS : now - lastFrameTime;
    const seconds = Math.min(Math.max(elapsed, 1), MAX_FRAME_MS) / 1000;
    lastFrameTime = now;

    if (step(seconds)) return;

    frameId = requestAnimationFrame(animate);
  }

  function handleWheel(event: WheelEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || (!event.deltaX && !event.deltaY)) return;

    const element = event.currentTarget;

    if (!(element instanceof HTMLElement) || hasScrollableDescendant(element, event)) return;

    // Precision touchpads already have native pixel-accurate scrolling.
    if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
      && Math.max(Math.abs(event.deltaX), Math.abs(event.deltaY)) < PRECISION_PIXEL_DELTA) return;

    if (viewport !== element) {
      stop();
      viewport = element;
    }

    const active = frameId !== null;

    if (!active) measureMax(element);

    const delta = wheelDistance(event, element);
    const baseX = active ? targetX : element.scrollLeft;
    const baseY = active ? targetY : element.scrollTop;
    let nextX = baseX;
    let nextY = baseY;

    if (!event.shiftKey && delta.y && maxY > 0) {
      nextY = Math.max(0, Math.min(maxY, baseY + delta.y));
    }

    // AtomicArt sends the vertical wheel to horizontal scrolling if vertical
    // scrolling cannot advance; Shift+wheel remains horizontal in WebView.
    if (nextY === baseY && maxX > 0) {
      const horizontalDelta = delta.x || delta.y;
      nextX = Math.max(0, Math.min(maxX, baseX + horizontalDelta));
    }

    if (nextX === baseX && nextY === baseY) {
      // Keep an in-flight animation from leaking wheel events to a parent.
      if (active) event.preventDefault();
      return;
    }

    event.preventDefault();
    targetX = nextX;
    targetY = nextY;

    if (!active) {
      // A WebView may defer the first animation frame while its virtual list
      // is rendering. Commit the first damped step before leaving the event.
      if (step(FALLBACK_FRAME_MS / 1000)) return;
      frameId = requestAnimationFrame(animate);
    }
  }

  function handleScroll(event: Event) {
    if (frameId === null || event.target !== viewport || !viewport) return;

    // Keyboard navigation, a scrollbar drag, or a reveal request wins.
    if (Math.abs(viewport.scrollLeft - lastWrittenX) > 2
      || Math.abs(viewport.scrollTop - lastWrittenY) > 2) stop();
  }

  onBeforeUnmount(stop);

  return {
    handleWheel,
    handleScroll,
  };
}
