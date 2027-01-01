// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { getCurrentScope, onScopeDispose } from 'vue';

const DRAG_THRESHOLD = 5;

function noop() {}

function stopNativeAutoscroll(target: EventTarget | null) {
  let viewport = target instanceof Element ? target : null;

  while (viewport) {
    const style = getComputedStyle(viewport);
    if (viewport instanceof HTMLElement && /auto|scroll/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) break;
    viewport = viewport.parentElement;
  }

  if (!(viewport instanceof HTMLElement)) return;

  // Chromium latches autoscroll after a stationary middle click. Releasing its
  // layout box ends that mode before opening a background tab, without sending
  // Escape to the app or changing the browser's scrolling/cursor during a drag.
  const display = viewport.style.getPropertyValue('display');
  const priority = viewport.style.getPropertyPriority('display');
  const x = viewport.scrollLeft;
  const y = viewport.scrollTop;
  const focused = document.activeElement;
  viewport.style.setProperty('display', 'none', 'important');
  viewport.getBoundingClientRect();
  if (display) viewport.style.setProperty('display', display, priority);
  else viewport.style.removeProperty('display');
  viewport.scrollLeft = x;
  viewport.scrollTop = y;

  if (focused instanceof HTMLElement && focused.isConnected && viewport.contains(focused)) {
    focused.focus({ preventScroll: true });
  }
}

export function useMiddleMouseClick() {
  let stop = noop;
  if (getCurrentScope()) onScopeDispose(() => stop());

  return function start(event: MouseEvent, onClick?: () => void) {
    if (event.button !== 1 || !onClick) return;
    stop();
    // Keep the browser's default middle-button autoscroll, including its cursor.
    event.stopPropagation();
    const originX = event.clientX;
    const originY = event.clientY;
    let dragged = false;

    function move(moveEvent: MouseEvent) {
      if (!(moveEvent.buttons & 4)) {
        stop();
        return;
      }

      if (Math.hypot(moveEvent.clientX - originX, moveEvent.clientY - originY) >= DRAG_THRESHOLD) {
        dragged = true;
      }
    }

    function release(upEvent: MouseEvent) {
      if (upEvent.button !== 1) return;
      const clicked = !dragged && Math.hypot(upEvent.clientX - originX, upEvent.clientY - originY) < DRAG_THRESHOLD;
      stop();

      if (clicked) {
        upEvent.preventDefault();
        upEvent.stopPropagation();
        stopNativeAutoscroll(event.target);
        onClick?.();
      }
    }

    stop = () => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', release, true);
      window.removeEventListener('blur', stop);
      stop = noop;
    };

    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', release, true);
    window.addEventListener('blur', stop);
  };
}
