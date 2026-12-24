<script setup lang="ts">
import { computed } from 'vue';
import type { FileTreeNode } from '@protocol';
import FileIcon from './FileIcon.vue';

const props = defineProps<{
  workspaceName: string;
  fileTree: FileTreeNode[];
  expandedFolders: Record<string, boolean>;
  selectedTreePath: string;
  hoveredReplayId: string;
  activeFilePath: string;
  dirtyFilePaths: string[];
}>();

interface FlatTreeRow {
  node: FileTreeNode;
  depth: number;
  expanded: boolean;
}

const dirtySet = computed(() => new Set(props.dirtyFilePaths));
const sidebarFocused = computed(() => !props.activeFilePath || Boolean(props.hoveredReplayId.startsWith('tree-node:')));

const visibleRows = computed<FlatTreeRow[]>(() => {
  const rows: FlatTreeRow[] = [];

  function walk(nodes: FileTreeNode[], depth: number): void {
    for (const node of nodes) {
      const expanded = node.type === 'folder' && Boolean(props.expandedFolders[node.path]);
      rows.push({ node, depth, expanded });
      if (expanded && node.children && node.children.length > 0) {
        walk(node.children, depth + 1);
      }
    }
  }

  walk(props.fileTree, 0);
  return rows;
});
</script>

<template>
  <aside class="fake-sidebar">
    <!-- Top EXPLORER view header -->
    <div class="sidebar-header">
      <span class="sidebar-title">EXPLORER</span>
      <span class="header-ellipsis" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
          <circle cx="3.5" cy="8" r="1.2" />
          <circle cx="8" cy="8" r="1.2" />
          <circle cx="12.5" cy="8" r="1.2" />
        </svg>
      </span>
    </div>

    <!-- Workspace section header -->
    <div class="workspace-section-header">
      <svg class="codicon-chevron expanded" viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
        <path d="M5.7 13.7L5 13l4.6-4.6L5 3.7l.7-.7 5 5v.7l-5 5z" />
      </svg>
      <span class="workspace-name">{{ workspaceName || 'WORKSPACE' }}</span>
      <span class="section-actions" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none">
          <path d="M9.5 1.5H4.5C3.95 1.5 3.5 1.95 3.5 2.5V13.5C3.5 14.05 3.95 14.5 4.5 14.5H11.5C12.05 14.5 12.5 14.05 12.5 13.5V4.5L9.5 1.5Z" stroke="currentColor" stroke-width="1.1" />
          <path d="M9.5 1.5V4.5H12.5" stroke="currentColor" stroke-width="1.1" />
        </svg>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none">
          <path d="M2 3.5H6.2L7.4 4.8H14V12.5H2V3.5Z" stroke="currentColor" stroke-width="1.1" />
        </svg>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none">
          <path d="M12.7 8A4.7 4.7 0 1 1 11.4 4.7M12.7 2.8V5.2H10.3" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
    </div>

    <!-- File Tree -->
    <div class="tree-list">
      <div
        v-for="row in visibleRows"
        :key="row.node.id"
        :data-replay-id="row.node.id"
        class="tree-row"
        :class="{
          'selected-active': selectedTreePath === row.node.path && sidebarFocused,
          'selected-inactive': selectedTreePath === row.node.path && !sidebarFocused,
          hovered: hoveredReplayId === row.node.id && selectedTreePath !== row.node.path,
          modified: dirtySet.has(row.node.path),
        }"
        :style="{ paddingLeft: `${8 + row.depth * 12}px` }"
      >
        <!-- Vertical tree indent guides -->
        <span
          v-for="guideIdx in row.depth"
          :key="guideIdx"
          class="indent-guide"
          :style="{ left: `${15 + (guideIdx - 1) * 12}px` }"
        />

        <span class="chevron-slot">
          <svg
            v-if="row.node.type === 'folder'"
            class="codicon-chevron"
            :class="{ expanded: row.expanded }"
            viewBox="0 0 16 16"
            width="16"
            height="16"
            fill="currentColor"
          >
            <path d="M5.7 13.7L5 13l4.6-4.6L5 3.7l.7-.7 5 5v.7l-5 5z" />
          </svg>
        </span>

        <FileIcon
          :name="row.node.name"
          :is-folder="row.node.type === 'folder'"
          :expanded="row.expanded"
        />

        <span class="node-label">{{ row.node.name }}</span>

        <span v-if="dirtySet.has(row.node.path)" class="git-badge" title="Modified">M</span>
      </div>
    </div>

    <!-- Authentic collapsed Explorer footer sections -->
    <div class="sidebar-footer-accordions">
      <div class="accordion-bar">
        <svg class="codicon-chevron" viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
          <path d="M5.7 13.7L5 13l4.6-4.6L5 3.7l.7-.7 5 5v.7l-5 5z" />
        </svg>
        <span>OUTLINE</span>
      </div>
      <div class="accordion-bar">
        <svg class="codicon-chevron" viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
          <path d="M5.7 13.7L5 13l4.6-4.6L5 3.7l.7-.7 5 5v.7l-5 5z" />
        </svg>
        <span>TIMELINE</span>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.fake-sidebar {
  width: 240px;
  min-width: 240px;
  height: 100%;
  background: var(--crt-sidebar-bg);
  color: var(--crt-sidebar-fg);
  border-right: 1px solid var(--crt-sidebar-border);
  box-shadow: inset -1px 0 0 rgba(128, 128, 128, 0.12);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.sidebar-header {
  height: 35px;
  padding: 0 12px 0 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

.sidebar-title {
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.04em;
  color: var(--crt-sidebar-title);
}

.header-ellipsis {
  display: inline-flex;
  align-items: center;
  opacity: 0.65;
  color: var(--crt-sidebar-title);
}

.workspace-section-header {
  height: 22px;
  padding: 0 8px 0 4px;
  background: var(--crt-sidebar-section-bg);
  border-top: 1px solid var(--crt-sidebar-section-border);
  display: flex;
  align-items: center;
  gap: 2px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: var(--crt-sidebar-section-fg);
  text-transform: uppercase;
  flex-shrink: 0;
}

.workspace-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}

.section-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  opacity: 0.45;
  flex-shrink: 0;
}

.tree-list {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 2px 0 12px;
}

.tree-row {
  position: relative;
  height: 22px;
  padding-right: 10px;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  line-height: 22px;
  white-space: nowrap;
  transition: background-color 70ms ease;
}

.indent-guide {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--crt-tree-indent-guide);
  pointer-events: none;
}

.tree-row.hovered {
  background: var(--crt-list-hover);
}

.tree-row.selected-active {
  background: var(--crt-list-active-bg);
  color: var(--crt-list-active-fg);
  outline: 1px solid var(--crt-list-focus-outline);
  outline-offset: -1px;
}

.tree-row.selected-inactive {
  background: var(--crt-list-inactive-bg);
  color: var(--crt-list-inactive-fg);
}

.tree-row.modified .node-label {
  color: #e2c08d;
}

.tree-row.selected-active.modified .node-label {
  color: var(--crt-list-active-fg);
}

.chevron-slot {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  opacity: 0.85;
}

.codicon-chevron {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  transition: transform 110ms ease;
}

.codicon-chevron.expanded {
  transform: rotate(90deg);
}

.node-label {
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
}

.git-badge {
  font-size: 11px;
  font-weight: 600;
  color: #e2c08d;
  margin-left: 6px;
  flex-shrink: 0;
}

.tree-row.selected-active .git-badge {
  color: var(--crt-list-active-fg);
}

.sidebar-footer-accordions {
  flex-shrink: 0;
}

.accordion-bar {
  height: 22px;
  padding: 0 8px 0 4px;
  border-top: 1px solid var(--crt-sidebar-section-border);
  background: var(--crt-sidebar-section-bg);
  color: var(--crt-sidebar-section-fg);
  display: flex;
  align-items: center;
  gap: 2px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  opacity: 0.85;
}
</style>
