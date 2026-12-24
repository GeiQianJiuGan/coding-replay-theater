<script setup lang="ts">
import type { ClickRipple } from '../engine/player';

defineProps<{
  x: number;
  y: number;
  visible: boolean;
  clicking: boolean;
  ripples: ClickRipple[];
}>();
</script>

<template>
  <div class="virtual-cursor-layer" aria-hidden="true">
    <!-- Expanding click ripples -->
    <div
      v-for="ripple in ripples"
      :key="ripple.id"
      class="click-ripple"
      :style="{ left: `${ripple.x}px`, top: `${ripple.y}px` }"
    />

    <!-- SVG pointer -->
    <div
      v-if="visible"
      class="cursor-pointer"
      :class="{ clicking }"
      :style="{ transform: `translate3d(${x}px, ${y}px, 0)` }"
    >
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
        <path
          d="M4 2.5L4 19.5L8.6 15.2L11.7 21.4L14.2 20.1L11.1 14L17.4 14L4 2.5Z"
          fill="#111111"
          stroke="#ffffff"
          stroke-width="1.6"
          stroke-linejoin="round"
        />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.virtual-cursor-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 9500;
  overflow: hidden;
}

.cursor-pointer {
  position: fixed;
  top: 0;
  left: 0;
  width: 22px;
  height: 22px;
  margin-left: -3px;
  margin-top: -2px;
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.45));
  will-change: transform;
}

.cursor-pointer svg {
  transition: transform 90ms ease;
  transform-origin: 3px 2px;
}

.cursor-pointer.clicking svg {
  transform: scale(0.84);
}

.click-ripple {
  position: fixed;
  width: 28px;
  height: 28px;
  margin-left: -14px;
  margin-top: -14px;
  border-radius: 50%;
  border: 2px solid var(--crt-focus-border);
  background: rgba(0, 127, 212, 0.18);
  animation: crt-ripple 400ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes crt-ripple {
  0% {
    transform: scale(0.25);
    opacity: 0.95;
  }
  100% {
    transform: scale(1.7);
    opacity: 0;
  }
}
</style>
