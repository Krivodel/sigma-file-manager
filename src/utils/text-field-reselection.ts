// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

/** Start a fresh native selection instead of dragging the previous selection. */
export function installTextFieldReselection(root: Document): () => void {
  function onPointerDown(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.shiftKey) return;
    const field = event.composedPath().find(target =>
      target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement,
    );
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) || field.disabled) return;
    const { selectionStart, selectionEnd } = field;
    if (selectionStart === null || selectionEnd === null || selectionStart === selectionEnd) return;

    // Let Chromium hit-test the click and extend the new selection itself.
    // Changing only the selection preserves value, undo history, and scrolling.
    const { scrollLeft, scrollTop } = field;
    field.setSelectionRange(selectionStart, selectionStart);
    field.scrollLeft = scrollLeft;
    field.scrollTop = scrollTop;
  }

  root.addEventListener('pointerdown', onPointerDown, true);
  return () => root.removeEventListener('pointerdown', onPointerDown, true);
}
