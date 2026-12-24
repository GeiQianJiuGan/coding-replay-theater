<script setup lang="ts">
import { computed } from 'vue';
import type { SuggestItem, SuggestItemKind } from '@protocol';

const props = defineProps<{
  visible: boolean;
  prefix: string;
  items: SuggestItem[];
  selectedIndex: number;
  accepting: boolean;
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
}>();

const POPUP_WIDTH = 368;
const ROW_HEIGHT = 24;
const FOOTER_HEIGHT = 22;

const popupStyle = computed(() => {
  const rowCount = Math.min(props.items.length, 6);
  const estimatedHeight = rowCount * ROW_HEIGHT + FOOTER_HEIGHT + 10;
  const placeAbove = props.y + 24 + estimatedHeight > props.viewportHeight - 16;
  const top = placeAbove ? Math.max(8, props.y - estimatedHeight - 4) : props.y + 23;
  const maxLeft = Math.max(8, props.viewportWidth - POPUP_WIDTH - 14);
  const left = Math.min(Math.max(8, props.x - 24), maxLeft);

  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${POPUP_WIDTH}px`,
  };
});

function kindColor(kind: SuggestItemKind): string {
  switch (kind) {
    case 'function':
    case 'method':
      return '#b180d7';
    case 'class':
    case 'interface':
      return '#ee9d28';
    case 'variable':
    case 'property':
      return '#75beff';
    case 'constant':
      return '#4fc1ff';
    case 'keyword':
    default:
      return '#c5c5c5';
  }
}

function splitMatch(label: string, prefix: string): { matched: string; rest: string } {
  if (prefix && label.toLowerCase().startsWith(prefix.toLowerCase())) {
    return {
      matched: label.slice(0, prefix.length),
      rest: label.slice(prefix.length),
    };
  }
  return { matched: '', rest: label };
}
</script>

<template>
  <transition name="suggest-pop">
    <div
      v-if="visible && items.length > 0"
      class="suggest-popup"
      :class="{ accepting }"
      :style="popupStyle"
    >
      <div class="suggest-list">
        <div
          v-for="(item, idx) in items.slice(0, 6)"
          :key="item.label"
          class="suggest-row"
          :class="{
            selected: idx === selectedIndex,
            accepted: accepting && idx === selectedIndex,
          }"
        >
          <!-- VS Code Codicon-style symbol kind icon -->
          <span class="kind-icon" :style="{ color: kindColor(item.kind) }" aria-hidden="true">
            <!-- Method / Function cube -->
            <svg
              v-if="item.kind === 'function' || item.kind === 'method'"
              viewBox="0 0 16 16"
              width="14"
              height="14"
              fill="none"
            >
              <path
                d="M8 1.5L13.5 4.6V11.4L8 14.5L2.5 11.4V4.6L8 1.5Z"
                stroke="currentColor"
                stroke-width="1.3"
                stroke-linejoin="round"
              />
              <path d="M2.5 4.6L8 7.8L13.5 4.6M8 7.8V14.5" stroke="currentColor" stroke-width="1.2" />
            </svg>
            <!-- Class / Interface -->
            <svg
              v-else-if="item.kind === 'class' || item.kind === 'interface'"
              viewBox="0 0 16 16"
              width="14"
              height="14"
              fill="none"
            >
              <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2" stroke="currentColor" stroke-width="1.3" />
              <path d="M5.5 6H10.5M5.5 10H9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
            </svg>
            <!-- Variable / Property / Constant -->
            <svg v-else viewBox="0 0 16 16" width="14" height="14" fill="none">
              <path
                d="M2.5 5.2L8 2.2L13.5 5.2V10.8L8 13.8L2.5 10.8V5.2Z"
                fill="currentColor"
                fill-opacity="0.2"
                stroke="currentColor"
                stroke-width="1.25"
              />
              <circle cx="8" cy="8" r="1.7" fill="currentColor" />
            </svg>
          </span>

          <span class="suggest-label">
            <span class="suggest-match">{{ splitMatch(item.label, prefix).matched }}</span>
            <span>{{ splitMatch(item.label, prefix).rest }}</span>
          </span>

          <span v-if="accepting && idx === selectedIndex" class="accept-keycap">Tab ↵</span>
          <span v-else-if="item.detail" class="suggest-detail">{{ item.detail }}</span>
        </div>
      </div>

      <!-- Authentic VS Code Suggest Status Bar -->
      <div class="suggest-footer">
        <span><kbd>Tab</kbd> / <kbd>Enter</kbd> 补全</span>
        <span class="footer-right">IntelliSense</span>
      </div>
    </div>
  </transition>
</template>

<style scoped>
.suggest-popup {
  position: absolute;
  z-index: 4500;
  background: var(--crt-suggest-bg);
  color: var(--crt-suggest-fg);
  border: 1px solid var(--crt-suggest-border);
  border-radius: 5px;
  box-shadow: 0 10px 30px var(--crt-shadow), 0 0 0 1px rgba(255, 255, 255, 0.06);
  overflow: hidden;
  font-family: var(--crt-code-font);
  font-size: 13px;
  pointer-events: none;
}

.suggest-list {
  padding: 3px 0;
}

.suggest-row {
  height: 24px;
  padding: 0 10px 0 8px;
  display: flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  border-left: 2px solid transparent;
  transition: background-color 60ms ease;
}

.suggest-row.selected {
  background: var(--crt-suggest-selected-bg);
  color: var(--crt-list-active-fg);
  border-left-color: var(--crt-focus-border);
}

.suggest-row.accepted {
  background: var(--crt-focus-border);
  color: #ffffff;
}

.kind-icon {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.suggest-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}

.suggest-match {
  color: var(--crt-suggest-highlight);
  font-weight: 700;
}

.suggest-row.selected .suggest-match {
  color: #6bc8ff;
}

.suggest-row.accepted .suggest-match {
  color: #ffffff;
}

.suggest-detail {
  font-family: var(--crt-ui-font);
  font-size: 11px;
  opacity: 0.72;
  margin-left: 8px;
  flex-shrink: 0;
}

.accept-keycap {
  font-family: var(--crt-ui-font);
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.24);
  color: #ffffff;
  flex-shrink: 0;
}

.suggest-footer {
  height: 22px;
  padding: 0 9px;
  border-top: 1px solid var(--crt-sidebar-border);
  background: rgba(0, 0, 0, 0.16);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: var(--crt-ui-font);
  font-size: 10.5px;
  opacity: 0.75;
}

.suggest-footer kbd {
  font-family: var(--crt-ui-font);
  font-size: 10px;
  padding: 0 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.14);
}

.footer-right {
  opacity: 0.65;
}

.suggest-pop-enter-active {
  transition: opacity 55ms ease-out, transform 55ms ease-out;
}

.suggest-pop-leave-active {
  transition: opacity 55ms ease-in;
}

.suggest-pop-enter-from {
  opacity: 0;
  transform: translateY(-4px) scale(0.985);
}

.suggest-pop-leave-to {
  opacity: 0;
}
</style>
