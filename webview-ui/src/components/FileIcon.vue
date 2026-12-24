<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  name: string;
  isFolder?: boolean;
  expanded?: boolean;
}>();

const fileKind = computed(() => {
  const lower = props.name.toLowerCase();
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts') || lower.endsWith('.tsx')) {
    return 'ts';
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs') || lower.endsWith('.jsx')) {
    return 'js';
  }
  if (lower.endsWith('.vue')) {
    return 'vue';
  }
  if (lower.endsWith('.json')) {
    return 'json';
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return 'md';
  }
  if (lower.endsWith('.css') || lower.endsWith('.scss') || lower.endsWith('.less')) {
    return 'css';
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.xml')) {
    return 'html';
  }
  if (lower.endsWith('.py')) {
    return 'py';
  }
  if (lower.endsWith('.go')) {
    return 'go';
  }
  if (lower.endsWith('.rs')) {
    return 'rs';
  }
  return 'generic';
});
</script>

<template>
  <span class="file-icon" aria-hidden="true">
    <!-- Folder icon -->
    <svg v-if="isFolder" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <template v-if="expanded">
        <path
          d="M1.5 3.25C1.5 2.84 1.84 2.5 2.25 2.5H6.1L7.35 3.85H13.75C14.16 3.85 14.5 4.19 14.5 4.6V6.2H3.1L1.5 12.2V3.25Z"
          fill="#c09553"
        />
        <path
          d="M2.95 6.2H14.8L13.35 12.6C13.27 12.95 12.96 13.2 12.6 13.2H1.85L2.95 6.2Z"
          fill="#dcb67a"
        />
      </template>
      <path
        v-else
        d="M1.5 3.25C1.5 2.84 1.84 2.5 2.25 2.5H6.1L7.4 3.9H13.75C14.16 3.9 14.5 4.24 14.5 4.65V12.25C14.5 12.66 14.16 13 13.75 13H2.25C1.84 13 1.5 12.66 1.5 12.25V3.25Z"
        fill="#c09553"
      />
    </svg>

    <!-- TypeScript -->
    <svg v-else-if="fileKind === 'ts'" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="#3178c6" />
      <path d="M4.2 7.2H8.4V8.35H6.9V12.5H5.65V8.35H4.2V7.2Z" fill="#ffffff" />
      <path
        d="M12.3 8.45C11.9 8.18 11.4 8.05 10.9 8.05C10.35 8.05 10.05 8.26 10.05 8.58C10.05 8.92 10.38 9.08 11.12 9.33C12.2 9.69 12.7 10.17 12.7 11.05C12.7 12.05 11.92 12.65 10.72 12.65C9.92 12.65 9.2 12.4 8.78 12.02L9.28 11.02C9.68 11.34 10.18 11.55 10.72 11.55C11.24 11.55 11.52 11.35 11.52 11.03C11.52 10.67 11.22 10.5 10.48 10.24C9.45 9.88 8.9 9.42 8.9 8.58C8.9 7.66 9.65 7.02 10.84 7.02C11.52 7.02 12.16 7.2 12.62 7.52L12.3 8.45Z"
        fill="#ffffff"
      />
    </svg>

    <!-- JavaScript -->
    <svg v-else-if="fileKind === 'js'" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="#f1e05a" />
      <path
        d="M7.1 7.1H8.3V10.9C8.3 12.1 7.6 12.68 6.45 12.68C5.72 12.68 5.15 12.42 4.82 11.96L5.65 11.18C5.86 11.46 6.1 11.62 6.44 11.62C6.88 11.62 7.1 11.38 7.1 10.82V7.1Z"
        fill="#1e1e1e"
      />
      <path
        d="M12.45 8.4C12.05 8.15 11.58 8.02 11.12 8.02C10.6 8.02 10.32 8.22 10.32 8.52C10.32 8.85 10.64 9 11.34 9.25C12.38 9.6 12.86 10.08 12.86 10.95C12.86 11.96 12.1 12.62 10.92 12.62C10.12 12.62 9.42 12.36 9 11.96L9.52 10.98C9.92 11.32 10.4 11.52 10.92 11.52C11.42 11.52 11.68 11.32 11.68 11C11.68 10.65 11.38 10.48 10.68 10.22C9.68 9.86 9.16 9.4 9.16 8.56C9.16 7.65 9.9 7 11.06 7C11.74 7 12.34 7.18 12.78 7.48L12.45 8.4Z"
        fill="#1e1e1e"
      />
    </svg>

    <!-- Vue -->
    <svg v-else-if="fileKind === 'vue'" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <path d="M1.5 2.8H4.1L8 9.5L11.9 2.8H14.5L8 13.8L1.5 2.8Z" fill="#41b883" />
      <path d="M4.1 2.8H6.5L8 5.4L9.5 2.8H11.9L8 9.5L4.1 2.8Z" fill="#35495e" />
    </svg>

    <!-- JSON -->
    <svg v-else-if="fileKind === 'json'" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <path
        d="M5.6 2.8C4.5 2.8 4 3.4 4 4.4V6.2C4 7 3.5 7.5 2.7 7.6V8.4C3.5 8.5 4 9 4 9.8V11.6C4 12.6 4.5 13.2 5.6 13.2H6.4V12H5.8C5.4 12 5.2 11.8 5.2 11.3V9.6C5.2 8.8 4.8 8.2 4.1 8C4.8 7.8 5.2 7.2 5.2 6.4V4.7C5.2 4.2 5.4 4 5.8 4H6.4V2.8H5.6Z"
        fill="#cbcb41"
      />
      <path
        d="M10.4 2.8H9.6V4H10.2C10.6 4 10.8 4.2 10.8 4.7V6.4C10.8 7.2 11.2 7.8 11.9 8C11.2 8.2 10.8 8.8 10.8 9.6V11.3C10.8 11.8 10.6 12 10.2 12H9.6V13.2H10.4C11.5 13.2 12 12.6 12 11.6V9.8C12 9 12.5 8.5 13.3 8.4V7.6C12.5 7.5 12 7 12 6.2V4.4C12 3.4 11.5 2.8 10.4 2.8Z"
        fill="#cbcb41"
      />
    </svg>

    <!-- Markdown -->
    <svg v-else-if="fileKind === 'md'" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <rect x="1.5" y="3" width="13" height="10" rx="1.6" stroke="#519aba" stroke-width="1.25" />
      <path d="M3.6 10.5V5.7H4.9L6.4 7.7L7.9 5.7H9.2V10.5H8V7.6L6.4 9.6L4.8 7.6V10.5H3.6Z" fill="#519aba" />
      <path d="M11.6 5.8V8.8H12.9L11.1 10.8L9.3 8.8H10.6V5.8H11.6Z" fill="#519aba" />
    </svg>

    <!-- CSS -->
    <svg v-else-if="fileKind === 'css'" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <path d="M5.6 2.5L4.4 13.5M11.6 2.5L10.4 13.5M2.6 6H13.6M2.2 10H13.2" stroke="#519aba" stroke-width="1.5" stroke-linecap="round" />
    </svg>

    <!-- HTML / XML -->
    <svg v-else-if="fileKind === 'html'" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <path d="M5.3 4.2L1.8 8L5.3 11.8M10.7 4.2L14.2 8L10.7 11.8M9 3.3L7 12.7" stroke="#e37933" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- Python -->
    <svg v-else-if="fileKind === 'py'" viewBox="0 0 16 16" width="16" height="16" fill="none">
      <path d="M7.9 2C5.7 2 5.8 3 5.8 3V4.5H8.1V5H4.4C4.4 5 2.5 4.8 2.5 7.4C2.5 10 4.1 9.9 4.1 9.9H5.1V8.5C5.1 8.5 5 7 6.6 7H9.4C9.4 7 10.8 7 10.8 5.6V3.5C10.8 3.5 11 2 7.9 2Z" fill="#3776ab" />
      <path d="M8.1 14C10.3 14 10.2 13 10.2 13V11.5H7.9V11H11.6C11.6 11 13.5 11.2 13.5 8.6C13.5 6 11.9 6.1 11.9 6.1H10.9V7.5C10.9 7.5 11 9 9.4 9H6.6C6.6 9 5.2 9 5.2 10.4V12.5C5.2 12.5 5 14 8.1 14Z" fill="#ffd343" />
    </svg>

    <!-- Generic document icon -->
    <svg v-else viewBox="0 0 16 16" width="16" height="16" fill="none">
      <path
        d="M3.5 1.8H9.2L12.5 5.1V14.2H3.5V1.8Z"
        stroke="currentColor"
        stroke-opacity="0.72"
        stroke-width="1.15"
        stroke-linejoin="round"
      />
      <path d="M9.2 1.8V5.1H12.5" stroke="currentColor" stroke-opacity="0.72" stroke-width="1.15" stroke-linejoin="round" />
    </svg>
  </span>
</template>

<style scoped>
.file-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}
</style>
