// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { effectScope } from 'vue';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { useMiddleMouseClick } from '../use-middle-mouse-click';

afterEach(() => window.dispatchEvent(new Event('blur')));

function gesture() {
  const click = vi.fn();
  const scope = effectScope();
  const start = scope.run(() => useMiddleMouseClick())!;
  const down = new MouseEvent('mousedown', {
    button: 1,
    buttons: 4,
    clientX: 100,
    clientY: 100,
    cancelable: true,
  });
  start(down, click);
  return {
    down,
    click,
    scope,
  };
}

function release(x = 100, y = 100) {
  window.dispatchEvent(new MouseEvent('mouseup', {
    button: 1,
    clientX: x,
    clientY: y,
  }));
}

describe('middle click with native autoscroll', () => {
  it('keeps native autoscroll and opens only on release with small mouse jitter', () => {
    const { down, click, scope } = gesture();
    expect(down.defaultPrevented).toBe(false);
    expect(click).not.toHaveBeenCalled();
    release(102, 101);
    expect(click).toHaveBeenCalledOnce();
    scope.stop();
  });

  it('does not open after moving, even after returning to the origin', () => {
    const { click, scope } = gesture();
    const move = new MouseEvent('mousemove', {
      buttons: 4,
      clientX: 140,
      clientY: 160,
      cancelable: true,
    });
    window.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(false);
    window.dispatchEvent(new MouseEvent('mousemove', {
      buttons: 4,
      clientX: 100,
      clientY: 100,
    }));
    release();
    expect(click).not.toHaveBeenCalled();
    scope.stop();
  });

  it.each(['blur', 'unmount', 'lost-button'])('cancels without opening on %s', (reason) => {
    const { click, scope } = gesture();
    if (reason === 'blur') window.dispatchEvent(new Event('blur'));
    if (reason === 'unmount') scope.stop();
    if (reason === 'lost-button') window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 }));
    release();
    expect(click).not.toHaveBeenCalled();
    scope.stop();
  });
});
