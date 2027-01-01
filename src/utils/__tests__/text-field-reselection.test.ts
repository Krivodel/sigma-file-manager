// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

import { afterEach, describe, expect, it } from 'vitest';
import { installTextFieldReselection } from '../text-field-reselection';

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  document.body.innerHTML = '';
});

function prepare(tag: 'input' | 'textarea' = 'input') {
  uninstall = installTextFieldReselection(document);
  const field = document.createElement(tag);
  field.value = 'Cascadeur Projects';
  document.body.appendChild(field);
  field.setSelectionRange(2, 12);
  return field;
}

function press(field: HTMLElement, options: PointerEventInit = {}) {
  const event = new PointerEvent('pointerdown', {
    pointerType: 'mouse',
    button: 0,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...options,
  });
  field.dispatchEvent(event);
  return event;
}

describe('text field reselection', () => {
  it.each(['input', 'textarea'] as const)('starts native reselection in dynamically created %s fields without editing their value', (tag) => {
    const field = prepare(tag);
    const event = press(field);
    expect(field.selectionStart).toBe(field.selectionEnd);
    expect(field.value).toBe('Cascadeur Projects');
    expect(event.defaultPrevented).toBe(false);
  });

  it.each([{ button: 2 }, { shiftKey: true }, { pointerType: 'touch' }])('preserves selection for %j', (options) => {
    const field = prepare();
    press(field, options);
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 12]);
  });

  it('leaves unsupported input types untouched and can be uninstalled', () => {
    const field = prepare() as HTMLInputElement;
    field.type = 'number';
    expect(() => press(field)).not.toThrow();
    field.type = 'text';
    field.value = 'Cascadeur Projects';
    field.setSelectionRange(2, 12);
    uninstall?.();
    press(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 12]);
  });
});
