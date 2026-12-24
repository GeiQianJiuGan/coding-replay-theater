<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { highlightDocumentLines } from '../engine/highlighter';
import type { OpenTab, SuggestPopupState } from '../engine/player';
import FileIcon from './FileIcon.vue';
import FakeSuggestPopup from './FakeSuggestPopup.vue';

const props = defineProps<{
  openTabs: OpenTab[];
  activeFilePath: string;
  language: string;
  lines: string[];
  cursorLine: number;
  cursorCol: number;
  isTyping: boolean;
  deletingLineStart: number;
  deletingLineEnd: number;
  suggest: SuggestPopupState;
}>();

const LINE_HEIGHT_PX = 21;
const GUTTER_WIDTH_PX = 56;
const CODE_PAD_LEFT_PX = 14;
const CODE_PAD_TOP_PX = 12;

const scrollContainerRef = ref<HTMLElement | null>(null);
const measureSpanRef = ref<HTMLSpanElement | null>(null);

const caretOffsetX = ref(0);
const suggestAnchorOffsetX = ref(0);
const scrollTop = ref(0);
const scrollLeft = ref(0);
const viewportWidth = ref(800);
const viewportHeight = ref(600);

const breadcrumbs = computed(() =>
  props.activeFilePath ? props.activeFilePath.split('/').filter(Boolean) : []
);

const highlightedLines = computed(() =>
  highlightDocumentLines(props.lines, props.language)
);

const caretLeftInContent = computed(() => GUTTER_WIDTH_PX + CODE_PAD_LEFT_PX + caretOffsetX.value);
const caretTopInContent = computed(() => CODE_PAD_TOP_PX + props.cursorLine * LINE_HEIGHT_PX + 1);

// Align floating IntelliSense popup under the start of the identifier prefix (just like VS Code)
const suggestX = computed(
  () => GUTTER_WIDTH_PX + CODE_PAD_LEFT_PX + suggestAnchorOffsetX.value - scrollLeft.value
);
const suggestY = computed(() => caretTopInContent.value - scrollTop.value);

function measureCaretX(): void {
  const span = measureSpanRef.value;
  if (!span) {
    return;
  }
  const currentLine = props.lines[props.cursorLine] ?? '';
  const textBeforeCaret = currentLine.slice(0, props.cursorCol);
  span.textContent = textBeforeCaret;
  caretOffsetX.value = span.getBoundingClientRect().width;

  const prefixLen = props.suggest.visible ? props.suggest.prefix.length : 0;
  const anchorCol = Math.max(0, props.cursorCol - prefixLen);
  span.textContent = currentLine.slice(0, anchorCol);
  suggestAnchorOffsetX.value = span.getBoundingClientRect().width;
}

function updateViewportMetrics(): void {
  const el = scrollContainerRef.value;
  if (!el) {
    return;
  }
  scrollTop.value = el.scrollTop;
  scrollLeft.value = el.scrollLeft;
  viewportWidth.value = el.clientWidth;
  viewportHeight.value = el.clientHeight;
}

watch(
  [
    () => props.activeFilePath,
    () => props.cursorLine,
    () => props.cursorCol,
    () => props.lines[props.cursorLine],
    () => props.suggest.visible,
    () => props.suggest.prefix,
  ],
  async () => {
    await nextTick();
    measureCaretX();
    updateViewportMetrics();
  },
  { immediate: true }
);

let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
  measureCaretX();
  updateViewportMetrics();
  if (scrollContainerRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => updateViewportMetrics());
    resizeObserver.observe(scrollContainerRef.value);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});

function isDeletingLine(lineIdx: number): boolean {
  return (
    props.deletingLineStart !== -1 &&
    lineIdx >= props.deletingLineStart &&
    lineIdx <= props.deletingLineEnd
  );
}

defineExpose({
  getScrollContainer: () => scrollContainerRef.value,
});
</script>

<template>
  <section class="fake-editor">
    <!-- Top Tab Bar -->
    <div class="tabs-bar">
      <div
        v-for="tab in openTabs"
        :key="tab.filePath"
        class="editor-tab"
        :class="{ active: tab.filePath === activeFilePath }"
      >
        <FileIcon :name="tab.name" />
        <span class="tab-name">{{ tab.name }}</span>
        <span class="tab-status-slot">
          <span v-if="tab.dirty" class="dirty-dot" />
          <svg v-else class="tab-close-icon" viewBox="0 0 16 16" width="12" height="12" fill="none">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
          </svg>
        </span>
      </div>
    </div>

    <!-- Breadcrumb bar -->
    <div v-if="activeFilePath" class="breadcrumb-bar">
      <template v-for="(seg, idx) in breadcrumbs" :key="`${seg}-${idx}`">
        <span v-if="idx > 0" class="breadcrumb-sep">›</span>
        <span class="breadcrumb-seg" :class="{ leaf: idx === breadcrumbs.length - 1 }">
          <FileIcon v-if="idx === breadcrumbs.length - 1" :name="seg" />
          {{ seg }}
        </span>
      </template>
    </div>

    <!-- Main Editor Viewport -->
    <div class="editor-stage" data-replay-id="editor-canvas">
      <div
        ref="scrollContainerRef"
        class="editor-scroll"
        @scroll="updateViewportMetrics"
      >
        <!-- Empty state before file opens -->
        <div v-if="!activeFilePath" class="empty-editor-watermark">
          <div class="watermark-emblem">
            <svg viewBox="0 0 48 48" width="54" height="54" fill="none">
              <rect x="6" y="10" width="36" height="28" rx="4" stroke="currentColor" stroke-width="2" stroke-opacity="0.26" />
              <path d="M20 18.5l11 5.5-11 5.5v-11z" fill="currentColor" fill-opacity="0.26" />
            </svg>
          </div>
          <div class="watermark-title">Coding Replay Theater</div>
          <div class="watermark-sub">正在定位目标文件...</div>
        </div>

        <!-- Read-only simulated code canvas -->
        <div v-else class="code-surface">
          <!-- Hidden width measurer matching exact code font -->
          <span ref="measureSpanRef" class="caret-measure" aria-hidden="true" />

          <div
            v-for="(html, idx) in highlightedLines"
            :key="idx"
            class="code-line-row"
            :class="{
              'active-line': idx === cursorLine && !isDeletingLine(idx),
              'deleting-line': isDeletingLine(idx),
            }"
          >
            <span class="line-gutter" :class="{ 'active-gutter': idx === cursorLine }">
              {{ idx + 1 }}
            </span>
            <span class="line-code" v-html="html" />
          </div>

          <!-- Simulated blinking editor caret -->
          <div
            class="editor-caret"
            :class="{ solid: isTyping }"
            :style="{
              transform: `translate3d(${caretLeftInContent}px, ${caretTopInContent}px, 0)`,
            }"
          />
        </div>
      </div>

      <!-- Floating IntelliSense Suggest Popup -->
      <FakeSuggestPopup
        :visible="suggest.visible && Boolean(activeFilePath)"
        :prefix="suggest.prefix"
        :items="suggest.items"
        :selected-index="suggest.selectedIndex"
        :accepting="suggest.accepting"
        :x="suggestX"
        :y="suggestY"
        :viewport-width="viewportWidth"
        :viewport-height="viewportHeight"
      />
    </div>
  </section>
</template>

<style scoped>
.fake-editor {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--crt-editor-bg);
  color: var(--crt-editor-fg);
  overflow: hidden;
}

.tabs-bar {
  height: 35px;
  background: var(--crt-tabs-bg);
  border-bottom: 1px solid var(--crt-tab-border);
  display: flex;
  align-items: stretch;
  overflow: hidden;
  flex-shrink: 0;
}

.editor-tab {
  min-width: 120px;
  max-width: 220px;
  padding: 0 10px 0 12px;
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--crt-tab-inactive-bg);
  color: var(--crt-tab-inactive-fg);
  border-right: 1px solid var(--crt-tab-border);
  border-top: 2px solid transparent;
  font-size: 13px;
}

.editor-tab.active {
  background: var(--crt-tab-active-bg);
  color: var(--crt-tab-active-fg);
  border-top-color: var(--crt-tab-accent);
}

.tab-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab-status-slot {
  margin-left: auto;
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.dirty-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.85;
}

.tab-close-icon {
  opacity: 0.6;
}

.breadcrumb-bar {
  height: 22px;
  padding: 0 16px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--crt-line-number);
  border-bottom: 1px solid rgba(128, 128, 128, 0.1);
  flex-shrink: 0;
}

.breadcrumb-sep {
  opacity: 0.6;
}

.breadcrumb-seg {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.breadcrumb-seg.leaf {
  color: var(--crt-editor-fg);
}

.editor-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.editor-scroll {
  width: 100%;
  height: 100%;
  overflow: auto;
  position: relative;
}

.empty-editor-watermark {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  opacity: 0.55;
}

.watermark-title {
  font-size: 16px;
  font-weight: 500;
  letter-spacing: 0.03em;
}

.watermark-sub {
  font-size: 12px;
  opacity: 0.75;
}

.code-surface {
  position: relative;
  min-width: 100%;
  min-height: 100%;
  padding: 12px 0 180px;
  font-family: var(--crt-code-font);
  font-size: clamp(12px, var(--crt-code-font-size), 16px);
  line-height: 21px;
  tab-size: 2;
}

.caret-measure {
  position: absolute;
  top: 0;
  left: 0;
  visibility: hidden;
  pointer-events: none;
  white-space: pre;
  font-family: var(--crt-code-font);
  font-size: clamp(12px, var(--crt-code-font-size), 16px);
  line-height: 21px;
  tab-size: 2;
}

.code-line-row {
  display: flex;
  align-items: baseline;
  height: 21px;
  min-width: max-content;
  width: 100%;
  transition: background-color 90ms ease;
}

.code-line-row.active-line {
  background: var(--crt-line-highlight);
}

.code-line-row.deleting-line {
  background: rgba(241, 76, 76, 0.24);
  box-shadow: inset 3px 0 0 rgba(241, 76, 76, 0.85);
}

.line-gutter {
  width: 56px;
  min-width: 56px;
  padding-right: 14px;
  text-align: right;
  color: var(--crt-line-number);
  font-size: 12.5px;
  flex-shrink: 0;
  user-select: none;
}

.line-gutter.active-gutter {
  color: var(--crt-line-number-active);
}

.line-code {
  padding-left: 14px;
  padding-right: 48px;
  white-space: pre;
  flex: 1;
}

.editor-caret {
  position: absolute;
  top: 0;
  left: 0;
  width: 2px;
  height: 19px;
  background: var(--crt-cursor-fg);
  pointer-events: none;
  animation: caret-blink 1.05s steps(1) infinite;
  will-change: transform;
}

.editor-caret.solid {
  animation: none;
  opacity: 1;
}

@keyframes caret-blink {
  0%,
  52% {
    opacity: 1;
  }
  53%,
  100% {
    opacity: 0;
  }
}
</style>
