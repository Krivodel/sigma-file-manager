<!-- SPDX-License-Identifier: GPL-3.0-or-later
License: GNU GPLv3 or later. See the license file in the project root for more information.
Copyright © 2021 - present Aleksey Hoffman. All rights reserved.
-->

<template>
  <div class="sigma-ui-toast-card">
    <slot />
  </div>
</template>

<style>
.sigma-ui-toast-card {
  display: flex;
  width: 100%;
  box-sizing: border-box;
  flex-direction: column;
  padding: 0.5rem 0.625rem;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
  backdrop-filter: blur(24px);
  background-color: hsl(var(--background) / 50%);
  box-shadow: var(--shadow-md);
  font-size: 0.8125rem;
  gap: 0.1875rem;
  line-height: 1.3;
  transition: backdrop-filter 160ms ease, background-color 160ms ease;
  user-select: none;
}

.sigma-ui-toast-header,
.sigma-ui-toast-static__paths,
.sigma-ui-toast-static__description,
.sigma-ui-toast-progress__description {
  pointer-events: none;
}

.sigma-ui-toast-card .sigma-ui-button--size-xs {
  height: 1.375rem;
  padding: 0 0.375rem;
  font-size: 0.75rem;
}
</style>
