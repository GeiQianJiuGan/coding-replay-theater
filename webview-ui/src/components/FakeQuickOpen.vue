<script setup lang="ts">
import { computed } from 'vue';
import type { QuickOpenCandidate } from '@protocol';
import FileIcon from './FileIcon.vue';

const props = defineProps<{
  visible: boolean;
  query: string;
  candidates: QuickOpenCandidate[];
  selectedPath: string;
  hoveredReplayId: string;
}>();

function fuzzyScore(candidate: QuickOpenCandidate, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return 1;
  }
  const nameLower = candidate.name.toLowerCase();
  const pathLower = candidate.path.toLowerCase();

  if (nameLower === q) {
    return 1000;
  }
  if (nameLower.startsWith(q)) {
    return 800;
  }
  if (nameLower.includes(q)) {
    return 600;
  }
  if (pathLower.includes(q)) {
    return 400;
  }

  // Fuzzy subsequence fallback
  let qi = 0;
  for (let i = 0; i < pathLower.length && qi < q.length; i++) {
    if (pathLower[i] === q[qi]) {
      qi++;
    }
  }
  return qi === q.length ? 200 : 0;
}

const filteredCandidates = computed(() => {
  const scored = props.candidates
    .map((item) => ({ item, score: fuzzyScore(item, props.query) }))
    .filter((entry) => entry.score > 0);

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (a.item.path === props.selectedPath) {
      return -1;
    }
    if (b.item.path === props.selectedPath) {
      return 1;
    }
    return a.item.name.localeCompare(b.item.name);
  });

  return scored.slice(0, 8).map((s) => s.item);
});

function splitHighlight(text: string, rawQuery: string): { before: string; match: string; after: string } {
  const q = rawQuery.trim();
  if (!q) {
    return { before: text, match: '', after: '' };
  }
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) {
    return { before: text, match: '', after: '' };
  }
  return {
    before: text.slice(0, idx),
    match: text.slice(idx, idx + q.length),
    after: text.slice(idx + q.length),
  };
}
</script>

<template>
  <transition name="quick-open-fade">
    <div v-if="visible" class="quick-open-overlay">
      <div class="quick-open-box">
        <div class="quick-input-wrap">
          <div class="quick-input-field">
            <span v-if="!query" class="quick-placeholder">Search files by name</span>
            <span v-else class="quick-typed">{{ query }}</span>
            <span class="quick-caret" />
          </div>
          <span class="quick-shortcut-hint">Ctrl+P</span>
        </div>

        <div class="quick-results">
          <div
            v-for="(item, idx) in filteredCandidates"
            :key="item.path"
            :data-replay-id="item.replayId"
            class="quick-item"
            :class="{
              active: item.path === selectedPath || (!selectedPath && idx === 0),
              hovered: hoveredReplayId === item.replayId,
            }"
          >
            <FileIcon :name="item.name" />
            <span class="quick-item-name">
              <span>{{ splitHighlight(item.name, query).before }}</span>
              <span class="quick-match">{{ splitHighlight(item.name, query).match }}</span>
              <span>{{ splitHighlight(item.name, query).after }}</span>
            </span>
            <span v-if="item.dir" class="quick-item-dir">{{ item.dir }}</span>
          </div>
        </div>
      </div>
    </div>
  </transition>
</template>

<style scoped>
.quick-open-overlay {
  position: fixed;
  top: 8px;
  left: 0;
  right: 0;
  display: flex;
  justify-content: center;
  z-index: 6000;
  pointer-events: none;
}

.quick-open-box {
  width: min(580px, calc(100vw - 80px));
  background: var(--crt-quick-bg);
  color: var(--crt-quick-fg);
  border: 1px solid var(--crt-suggest-border);
  border-radius: 6px;
  box-shadow: 0 10px 28px var(--crt-shadow);
  overflow: hidden;
}

.quick-input-wrap {
  padding: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--crt-sidebar-border);
}

.quick-input-field {
  flex: 1;
  height: 28px;
  padding: 0 8px;
  background: var(--crt-input-bg);
  color: var(--crt-input-fg);
  border: 1px solid var(--crt-focus-border);
  border-radius: 3px;
  display: flex;
  align-items: center;
  font-size: 13px;
  overflow: hidden;
}

.quick-placeholder {
  opacity: 0.55;
}

.quick-typed {
  white-space: pre;
}

.quick-caret {
  display: inline-block;
  width: 1.5px;
  height: 15px;
  background: var(--crt-cursor-fg);
  margin-left: 1px;
  animation: quick-blink 1s steps(1) infinite;
}

@keyframes quick-blink {
  0%,
  49% {
    opacity: 1;
  }
  50%,
  100% {
    opacity: 0;
  }
}

.quick-shortcut-hint {
  font-size: 11px;
  opacity: 0.55;
  padding: 2px 6px;
  border-radius: 3px;
  border: 1px solid var(--crt-sidebar-border);
  flex-shrink: 0;
}

.quick-results {
  padding: 4px 0;
}

.quick-item {
  height: 26px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  transition: background-color 70ms ease;
}

.quick-item.hovered {
  background: var(--crt-list-hover);
}

.quick-item.active {
  background: var(--crt-list-active-bg);
  color: var(--crt-list-active-fg);
}

.quick-item-name {
  white-space: nowrap;
}

.quick-match {
  color: var(--crt-suggest-highlight);
  font-weight: 700;
}

.quick-item.active .quick-match {
  color: #7cc7ff;
}

.quick-item-dir {
  font-size: 12px;
  opacity: 0.65;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quick-open-fade-enter-active,
.quick-open-fade-leave-active {
  transition: opacity 110ms ease, transform 110ms ease;
}

.quick-open-fade-enter-from,
.quick-open-fade-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
</style>
