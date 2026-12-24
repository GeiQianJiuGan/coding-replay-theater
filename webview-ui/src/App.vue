<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import type {
  ExtensionToWebviewMessage,
  ReplayFinishPayload,
  WebviewToExtensionMessage,
} from '@protocol';
import FakeSidebar from './components/FakeSidebar.vue';
import FakeEditor from './components/FakeEditor.vue';
import FakeQuickOpen from './components/FakeQuickOpen.vue';
import VirtualCursor from './components/VirtualCursor.vue';
import { ReplayPlayer, type ReplayUIState } from './engine/player';

interface VsCodeApi {
  postMessage(message: WebviewToExtensionMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi: VsCodeApi | null =
  typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;

function postToExtension(message: WebviewToExtensionMessage): void {
  vscodeApi?.postMessage(message);
}

const editorRef = ref<InstanceType<typeof FakeEditor> | null>(null);
const hasNotifiedExit = ref(false);

const state = reactive<ReplayUIState>({
  workspaceName: 'WORKSPACE',
  fileTree: [],
  expandedFolders: {},
  selectedTreePath: '',
  hoveredReplayId: '',

  quickOpenVisible: false,
  quickOpenQuery: '',
  quickOpenCandidates: [],
  quickOpenSelectedPath: '',

  openTabs: [],
  activeFilePath: '',
  language: 'typescript',
  lines: [],
  cursorLine: 0,
  cursorCol: 0,
  isTyping: false,
  deletingLineStart: -1,
  deletingLineEnd: -1,

  suggest: {
    visible: false,
    prefix: '',
    items: [],
    selectedIndex: 0,
    accepting: false,
  },

  cursorX: 360,
  cursorY: 260,
  cursorVisible: false,
  cursorClicking: false,
  ripples: [],

  currentScriptIndex: 0,
  totalScripts: 1,
});

const dirtyFilePaths = computed(() =>
  state.openTabs.filter((t) => t.dirty).map((t) => t.filePath)
);

const player = new ReplayPlayer(state, {
  getScrollContainer: () => editorRef.value?.getScrollContainer() ?? null,
  onAfterDomUpdate: async () => {
    await nextTick();
  },
  onProgress: (currentIndex, total, filePath) => {
    postToExtension({
      type: 'REPLAY_PROGRESS',
      payload: { currentIndex, total, filePath },
    });
  },
});

function emitExit(type: 'SKIP_REPLAY' | 'REPLAY_DONE', payload: ReplayFinishPayload | null): void {
  if (hasNotifiedExit.value || !payload) {
    return;
  }
  hasNotifiedExit.value = true;
  postToExtension({ type, payload });
}

function handleSkip(): void {
  const payload = player.getCurrentFinishPayload();
  player.abort();
  emitExit('SKIP_REPLAY', payload);
}

function handleWindowKeyDown(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') {
    handleSkip();
  }
}

async function handleExtensionMessage(event: MessageEvent<ExtensionToWebviewMessage>): Promise<void> {
  const message = event.data;
  if (!message || typeof message !== 'object') {
    return;
  }

  if (message.type === 'ABORT_REPLAY') {
    player.abort();
    return;
  }

  if (message.type === 'START_REPLAY') {
    hasNotifiedExit.value = false;
    const { scripts, typingSpeed } = message.payload;
    const result = await player.play(scripts, typingSpeed);
    if (result.completed) {
      emitExit('REPLAY_DONE', result.payload);
    }
  }
}

onMounted(() => {
  window.addEventListener('message', handleExtensionMessage);
  window.addEventListener('keydown', handleWindowKeyDown, { capture: true });
  postToExtension({ type: 'WEBVIEW_READY' });
});

onBeforeUnmount(() => {
  player.abort();
  window.removeEventListener('message', handleExtensionMessage);
  window.removeEventListener('keydown', handleWindowKeyDown, { capture: true });
});
</script>

<template>
  <div class="theater-shell">
    <FakeSidebar
      :workspace-name="state.workspaceName"
      :file-tree="state.fileTree"
      :expanded-folders="state.expandedFolders"
      :selected-tree-path="state.selectedTreePath"
      :hovered-replay-id="state.hoveredReplayId"
      :active-file-path="state.activeFilePath"
      :dirty-file-paths="dirtyFilePaths"
    />

    <FakeEditor
      ref="editorRef"
      :open-tabs="state.openTabs"
      :active-file-path="state.activeFilePath"
      :language="state.language"
      :lines="state.lines"
      :cursor-line="state.cursorLine"
      :cursor-col="state.cursorCol"
      :is-typing="state.isTyping"
      :deleting-line-start="state.deletingLineStart"
      :deleting-line-end="state.deletingLineEnd"
      :suggest="state.suggest"
    />

    <FakeQuickOpen
      :visible="state.quickOpenVisible"
      :query="state.quickOpenQuery"
      :candidates="state.quickOpenCandidates"
      :selected-path="state.quickOpenSelectedPath"
      :hovered-replay-id="state.hoveredReplayId"
    />

    <VirtualCursor
      :x="state.cursorX"
      :y="state.cursorY"
      :visible="state.cursorVisible"
      :clicking="state.cursorClicking"
      :ripples="state.ripples"
    />

    <!-- Top-most transparent shield: swallows stray inputs, catches dblclick to skip -->
    <div
      class="interaction-shield"
      @mousedown.stop.prevent
      @mouseup.stop.prevent
      @click.stop.prevent
      @contextmenu.stop.prevent
      @wheel.stop.prevent
      @dblclick.stop.prevent="handleSkip"
    />

    <!-- Subtle bottom-right skip hint -->
    <div class="skip-hint-pill">
      <span class="live-dot" />
      <span v-if="state.totalScripts > 1" class="batch-counter">
        {{ state.currentScriptIndex + 1 }}/{{ state.totalScripts }}
      </span>
      <span>双击任意位置或按 Esc 跳过动画，查看最新文件</span>
    </div>
  </div>
</template>

<style scoped>
.theater-shell {
  position: relative;
  width: 100vw;
  height: 100vh;
  display: flex;
  overflow: hidden;
  background: var(--crt-editor-bg);
}

.interaction-shield {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: transparent;
  cursor: default;
}

.skip-hint-pill {
  position: fixed;
  right: 18px;
  bottom: 16px;
  z-index: 10000;
  pointer-events: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(30, 30, 30, 0.72);
  color: rgba(240, 240, 240, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(6px);
  font-size: 12px;
  letter-spacing: 0.01em;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
}

.live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #4ec9b0;
  box-shadow: 0 0 8px rgba(78, 201, 176, 0.85);
  animation: dot-pulse 1.8s ease-in-out infinite;
}

@keyframes dot-pulse {
  0%,
  100% {
    opacity: 0.45;
    transform: scale(0.9);
  }
  50% {
    opacity: 1;
    transform: scale(1.1);
  }
}

.batch-counter {
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
</style>
