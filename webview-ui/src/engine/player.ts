import type {
  FileTreeNode,
  QuickOpenCandidate,
  ReplayAction,
  ReplayFinishPayload,
  ReplayScript,
  SuggestItem,
} from '@protocol';

export interface SuggestPopupState {
  visible: boolean;
  prefix: string;
  items: SuggestItem[];
  selectedIndex: number;
  accepting: boolean;
}

export interface ClickRipple {
  id: number;
  x: number;
  y: number;
}

export interface OpenTab {
  filePath: string;
  name: string;
  dirty: boolean;
}

export interface ReplayUIState {
  workspaceName: string;
  fileTree: FileTreeNode[];
  expandedFolders: Record<string, boolean>;
  selectedTreePath: string;
  hoveredReplayId: string;

  quickOpenVisible: boolean;
  quickOpenQuery: string;
  quickOpenCandidates: QuickOpenCandidate[];
  quickOpenSelectedPath: string;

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

  cursorX: number;
  cursorY: number;
  cursorVisible: boolean;
  cursorClicking: boolean;
  ripples: ClickRipple[];

  currentScriptIndex: number;
  totalScripts: number;
}

export interface PlayerHooks {
  getScrollContainer: () => HTMLElement | null;
  onProgress?: (currentIndex: number, total: number, filePath: string) => void;
  onAfterDomUpdate?: () => Promise<void>;
}

const LINE_HEIGHT_PX = 21;

class ReplayAbortError extends Error {
  constructor() {
    super('Replay aborted');
    this.name = 'ReplayAbortError';
  }
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new ReplayAbortError();
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new ReplayAbortError());
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ReplayAbortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function nextFrame(signal: AbortSignal): Promise<number> {
  if (signal.aborted) {
    return Promise.reject(new ReplayAbortError());
  }
  return new Promise<number>((resolve, reject) => {
    const onAbort = () => {
      cancelAnimationFrame(rafId);
      reject(new ReplayAbortError());
    };
    const rafId = requestAnimationFrame((ts) => {
      signal.removeEventListener('abort', onAbort);
      resolve(ts);
    });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function basenamePosix(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? filePath : filePath.slice(idx + 1);
}

/**
 * Pure async/await + AbortController replay script player.
 * Guarantees immediate cancellation with zero leaked timers or RAF callbacks.
 */
export class ReplayPlayer {
  private abortController: AbortController | null = null;
  private scripts: ReplayScript[] = [];
  private activeScriptIndex = 0;
  private rippleCounter = 0;

  constructor(
    private readonly state: ReplayUIState,
    private readonly hooks: PlayerHooks
  ) {}

  public abort(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.state.isTyping = false;
    this.state.suggest.visible = false;
    this.state.deletingLineStart = -1;
    this.state.deletingLineEnd = -1;
  }

  public getCurrentFinishPayload(): ReplayFinishPayload | null {
    const script = this.scripts[this.activeScriptIndex] ?? this.scripts[this.scripts.length - 1];
    if (!script) {
      return null;
    }
    return {
      scriptId: script.id,
      targetFilePath: script.targetFilePath,
      targetLine: script.targetLine,
      changedLineRanges: script.changedLineRanges,
      workspaceRoot: script.workspaceRoot,
      isDemo: script.isDemo,
      completedFiles: this.activeScriptIndex + 1,
      totalFiles: this.scripts.length,
    };
  }

  /**
   * Play a batch of ReplayScripts sequentially.
   * Returns `{ completed: true, payload }` when finished naturally,
   * or `{ completed: false, payload }` if aborted via `abort()`.
   */
  public async play(
    scripts: ReplayScript[],
    typingSpeed: number
  ): Promise<{ completed: boolean; payload: ReplayFinishPayload | null }> {
    this.abort();

    this.scripts = scripts;
    this.activeScriptIndex = 0;
    this.state.totalScripts = scripts.length;
    this.state.currentScriptIndex = 0;

    if (scripts.length === 0) {
      return { completed: true, payload: null };
    }

    const controller = new AbortController();
    this.abortController = controller;
    const { signal } = controller;
    const speed = Math.min(3.0, Math.max(0.4, typingSpeed || 1.0));

    // Place virtual mouse near center of editor at session start
    this.state.cursorX = Math.round(window.innerWidth * 0.48);
    this.state.cursorY = Math.round(window.innerHeight * 0.44);
    this.state.cursorVisible = true;

    try {
      for (let idx = 0; idx < scripts.length; idx++) {
        assertNotAborted(signal);
        this.activeScriptIndex = idx;
        this.state.currentScriptIndex = idx;

        const script = scripts[idx];
        this.prepareForScript(script, idx === 0);
        this.hooks.onProgress?.(idx, scripts.length, script.targetFilePath);

        if (this.hooks.onAfterDomUpdate) {
          await this.hooks.onAfterDomUpdate();
        }
        assertNotAborted(signal);

        for (const action of script.actions) {
          assertNotAborted(signal);
          await this.executeAction(action, script, speed, signal);
        }
      }

      this.state.isTyping = false;
      this.state.suggest.visible = false;
      return { completed: true, payload: this.getCurrentFinishPayload() };
    } catch (err) {
      if (err instanceof ReplayAbortError) {
        return { completed: false, payload: this.getCurrentFinishPayload() };
      }
      throw err;
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  private prepareForScript(script: ReplayScript, isFirstScript: boolean): void {
    this.state.workspaceName = script.workspaceName;
    this.state.fileTree = script.fileTree;
    this.state.quickOpenCandidates = script.quickOpenCandidates;
    this.state.quickOpenVisible = false;
    this.state.quickOpenQuery = '';
    this.state.quickOpenSelectedPath = '';
    this.state.hoveredReplayId = '';
    this.state.suggest.visible = false;
    this.state.deletingLineStart = -1;
    this.state.deletingLineEnd = -1;
    this.state.isTyping = false;

    if (isFirstScript) {
      this.state.expandedFolders = {};
      this.state.selectedTreePath = '';
      this.state.openTabs = [];
      this.state.activeFilePath = '';
      this.state.lines = [];
      this.state.cursorLine = 0;
      this.state.cursorCol = 0;
    }
  }

  private async executeAction(
    action: ReplayAction,
    script: ReplayScript,
    speed: number,
    signal: AbortSignal
  ): Promise<void> {
    const scaleMs = (ms: number) => Math.max(0, Math.round(ms / speed));

    switch (action.type) {
      case 'WAIT': {
        this.state.isTyping = false;
        await sleep(scaleMs(action.durationMs), signal);
        break;
      }

      case 'MOVE_CURSOR': {
        this.state.isTyping = false;
        const targetPos = this.resolveTargetCoords(
          action.targetReplayId,
          action.offsetX,
          action.offsetY
        );
        if (targetPos) {
          await this.animateCursorBezier(
            targetPos.x,
            targetPos.y,
            scaleMs(action.durationMs ?? 380),
            signal
          );
          this.state.hoveredReplayId = action.targetReplayId;
        }
        break;
      }

      case 'CLICK': {
        this.state.isTyping = false;
        if (action.targetReplayId) {
          this.state.hoveredReplayId = action.targetReplayId;
        }
        await this.triggerClickRipple(signal);
        break;
      }

      case 'EXPAND_FOLDER': {
        this.state.expandedFolders = {
          ...this.state.expandedFolders,
          [action.path]: true,
        };
        this.state.selectedTreePath = action.path;
        if (this.hooks.onAfterDomUpdate) {
          await this.hooks.onAfterDomUpdate();
        }
        break;
      }

      case 'OPEN_QUICK_SEARCH': {
        this.state.quickOpenVisible = true;
        this.state.quickOpenQuery = '';
        this.state.quickOpenSelectedPath = script.quickOpenCandidates[0]?.path ?? '';
        if (this.hooks.onAfterDomUpdate) {
          await this.hooks.onAfterDomUpdate();
        }
        break;
      }

      case 'TYPE_SEARCH': {
        const delay = scaleMs(action.charDelayMs ?? 65);
        for (let i = 0; i < action.text.length; i++) {
          assertNotAborted(signal);
          this.state.quickOpenQuery += action.text[i];
          this.state.quickOpenSelectedPath = action.targetFilePath;
          await sleep(delay, signal);
        }
        if (this.hooks.onAfterDomUpdate) {
          await this.hooks.onAfterDomUpdate();
        }
        break;
      }

      case 'OPEN_FILE': {
        this.state.quickOpenVisible = false;
        this.state.quickOpenQuery = '';
        this.state.hoveredReplayId = '';
        this.state.selectedTreePath = action.filePath;
        this.state.activeFilePath = action.filePath;
        this.state.language = script.language;
        this.state.lines =
          script.beforeContent.length === 0 ? [''] : script.beforeContent.split('\n');
        this.state.cursorLine = 0;
        this.state.cursorCol = 0;

        if (!this.state.openTabs.some((t) => t.filePath === action.filePath)) {
          this.state.openTabs = [
            ...this.state.openTabs,
            {
              filePath: action.filePath,
              name: basenamePosix(action.filePath),
              dirty: false,
            },
          ];
        }

        // Expand parent folders in sidebar so the file is visible if opened via Ctrl+P
        const parts = action.filePath.split('/');
        if (parts.length > 1) {
          const expanded = { ...this.state.expandedFolders };
          for (let i = 1; i < parts.length; i++) {
            expanded[parts.slice(0, i).join('/')] = true;
          }
          this.state.expandedFolders = expanded;
        }

        const scroller = this.hooks.getScrollContainer();
        if (scroller) {
          scroller.scrollTop = 0;
        }
        if (this.hooks.onAfterDomUpdate) {
          await this.hooks.onAfterDomUpdate();
        }
        break;
      }

      case 'SCROLL_TO_LINE': {
        this.state.isTyping = false;
        await this.animateScrollToLine(action.line, scaleMs(action.durationMs ?? 450), signal);
        break;
      }

      case 'SET_CURSOR_POS': {
        const clampedLine = Math.min(Math.max(0, action.line), Math.max(0, this.state.lines.length - 1));
        const lineLen = this.state.lines[clampedLine]?.length ?? 0;
        this.state.cursorLine = clampedLine;
        this.state.cursorCol = Math.min(Math.max(0, action.col), lineLen);
        break;
      }

      case 'DELETE_LINES': {
        this.state.isTyping = false;
        const start = Math.max(0, Math.min(action.startLine, this.state.lines.length - 1));
        const end = Math.min(this.state.lines.length - 1, start + action.count - 1);

        // Briefly highlight lines about to be removed so the viewer sees what is replaced
        this.state.deletingLineStart = start;
        this.state.deletingLineEnd = end;
        this.state.cursorLine = start;
        this.state.cursorCol = 0;

        await sleep(scaleMs(action.highlightDurationMs ?? 300), signal);

        const nextLines = [...this.state.lines];
        if (action.keepBlankLine) {
          nextLines.splice(start, action.count, '');
        } else {
          nextLines.splice(start, action.count);
          if (nextLines.length === 0) {
            nextLines.push('');
          }
        }
        this.state.lines = nextLines;
        this.state.deletingLineStart = -1;
        this.state.deletingLineEnd = -1;
        this.state.cursorLine = Math.min(start, this.state.lines.length - 1);
        this.state.cursorCol = 0;
        this.markActiveTabDirty();
        break;
      }

      case 'TYPE_CODE': {
        this.state.isTyping = true;
        if (!action.instant && action.delayMs > 0) {
          await sleep(scaleMs(action.delayMs), signal);
        }
        this.insertTextAtCursor(action.text);
        if (this.state.suggest.visible && /^[A-Za-z0-9_$]+$/.test(action.text)) {
          this.state.suggest.prefix += action.text;
        }
        this.markActiveTabDirty();
        this.ensureCursorVisible();
        break;
      }

      case 'BACKSPACE': {
        this.state.isTyping = true;
        const count = Math.max(1, action.count);
        for (let i = 0; i < count; i++) {
          assertNotAborted(signal);
          if (action.delayMs && action.delayMs > 0) {
            await sleep(scaleMs(action.delayMs), signal);
          }
          this.deleteBackwardAtCursor();
        }
        this.markActiveTabDirty();
        break;
      }

      case 'SHOW_SUGGEST': {
        this.state.isTyping = false;
        this.state.suggest = {
          visible: true,
          prefix: action.prefix,
          items: action.items,
          selectedIndex: action.selectedIndex,
          accepting: false,
        };
        if (this.hooks.onAfterDomUpdate) {
          await this.hooks.onAfterDomUpdate();
        }
        break;
      }

      case 'ACCEPT_SUGGEST': {
        if (this.state.suggest.visible) {
          this.state.suggest.accepting = true;
          await sleep(scaleMs(120), signal);
        }
        this.state.suggest.visible = false;
        this.state.suggest.accepting = false;
        this.state.isTyping = true;
        this.insertTextAtCursor(action.insertText);
        this.markActiveTabDirty();
        this.ensureCursorVisible();
        break;
      }
    }
  }

  private markActiveTabDirty(): void {
    const tab = this.state.openTabs.find((t) => t.filePath === this.state.activeFilePath);
    if (tab && !tab.dirty) {
      tab.dirty = true;
    }
  }

  private insertTextAtCursor(text: string): void {
    if (this.state.lines.length === 0) {
      this.state.lines = [''];
    }

    const lines = [...this.state.lines];
    let lineIdx = Math.min(Math.max(0, this.state.cursorLine), lines.length - 1);
    let col = Math.min(Math.max(0, this.state.cursorCol), lines[lineIdx].length);

    if (!text.includes('\n')) {
      const current = lines[lineIdx];
      lines[lineIdx] = current.slice(0, col) + text + current.slice(col);
      col += text.length;
    } else {
      const parts = text.split('\n');
      const current = lines[lineIdx];
      const before = current.slice(0, col);
      const after = current.slice(col);

      const firstLine = before + parts[0];
      const middleLines = parts.slice(1, -1);
      const lastLine = parts[parts.length - 1] + after;

      lines.splice(lineIdx, 1, firstLine, ...middleLines, lastLine);
      lineIdx += parts.length - 1;
      col = parts[parts.length - 1].length;
    }

    this.state.lines = lines;
    this.state.cursorLine = lineIdx;
    this.state.cursorCol = col;
  }

  private deleteBackwardAtCursor(): void {
    const lines = [...this.state.lines];
    const lineIdx = this.state.cursorLine;
    const col = this.state.cursorCol;

    if (col > 0) {
      const current = lines[lineIdx];
      lines[lineIdx] = current.slice(0, col - 1) + current.slice(col);
      this.state.lines = lines;
      this.state.cursorCol = col - 1;
    } else if (lineIdx > 0) {
      const prevLen = lines[lineIdx - 1].length;
      lines[lineIdx - 1] += lines[lineIdx];
      lines.splice(lineIdx, 1);
      this.state.lines = lines;
      this.state.cursorLine = lineIdx - 1;
      this.state.cursorCol = prevLen;
    }
  }

  private resolveTargetCoords(
    replayId: string,
    offsetX?: number,
    offsetY?: number
  ): { x: number; y: number } | null {
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(replayId)
        : replayId.replace(/["\\]/g, '\\$&');
    const el = document.querySelector(`[data-replay-id="${escaped}"]`);
    if (!el) {
      return null;
    }
    if (replayId.startsWith('tree-node:') && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
    const rect = el.getBoundingClientRect();
    if (offsetX !== undefined || offsetY !== undefined) {
      return {
        x: Math.round(rect.left + (offsetX ?? rect.width * 0.5)),
        y: Math.round(rect.top + (offsetY ?? rect.height * 0.5)),
      };
    }
    return {
      x: Math.round(rect.left + Math.min(rect.width * 0.42, 120)),
      y: Math.round(rect.top + rect.height * 0.5),
    };
  }

  private async animateCursorBezier(
    targetX: number,
    targetY: number,
    durationMs: number,
    signal: AbortSignal
  ): Promise<void> {
    const startX = this.state.cursorX;
    const startY = this.state.cursorY;
    const dx = targetX - startX;
    const dy = targetY - startY;
    const distance = Math.hypot(dx, dy);

    if (distance < 2 || durationMs <= 16) {
      this.state.cursorX = targetX;
      this.state.cursorY = targetY;
      return;
    }

    // Subtle organic arc perpendicular to the direct path
    const arcScale = Math.min(48, distance * 0.14);
    const nx = -dy / distance;
    const ny = dx / distance;
    const cp1x = startX + dx * 0.32 + nx * arcScale;
    const cp1y = startY + dy * 0.32 + ny * arcScale;
    const cp2x = startX + dx * 0.72 + nx * (arcScale * 0.45);
    const cp2y = startY + dy * 0.72 + ny * (arcScale * 0.45);

    const startTime = performance.now();

    while (true) {
      const now = await nextFrame(signal);
      const rawT = Math.min(1, (now - startTime) / durationMs);
      const t = easeInOutCubic(rawT);
      const inv = 1 - t;

      const x =
        inv * inv * inv * startX +
        3 * inv * inv * t * cp1x +
        3 * inv * t * t * cp2x +
        t * t * t * targetX;
      const y =
        inv * inv * inv * startY +
        3 * inv * inv * t * cp1y +
        3 * inv * t * t * cp2y +
        t * t * t * targetY;

      this.state.cursorX = x;
      this.state.cursorY = y;

      if (rawT >= 1) {
        break;
      }
    }
  }

  private async triggerClickRipple(signal: AbortSignal): Promise<void> {
    const id = ++this.rippleCounter;
    this.state.cursorClicking = true;
    this.state.ripples = [
      ...this.state.ripples.slice(-3),
      { id, x: this.state.cursorX, y: this.state.cursorY },
    ];

    try {
      await sleep(110, signal);
    } finally {
      this.state.cursorClicking = false;
    }

    const cleanup = () => {
      this.state.ripples = this.state.ripples.filter((r) => r.id !== id);
    };
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      cleanup();
    }, 420);
    signal.addEventListener('abort', onAbort, { once: true });
  }

  private async animateScrollToLine(
    line: number,
    durationMs: number,
    signal: AbortSignal
  ): Promise<void> {
    const scroller = this.hooks.getScrollContainer();
    if (!scroller) {
      return;
    }

    const viewportHeight = scroller.clientHeight || 500;
    const lineTop = line * LINE_HEIGHT_PX + 12;
    const maxScroll = Math.max(0, scroller.scrollHeight - viewportHeight);
    const targetTop = Math.min(maxScroll, Math.max(0, lineTop - viewportHeight * 0.42));
    const startTop = scroller.scrollTop;

    if (Math.abs(targetTop - startTop) < 4 || durationMs <= 16) {
      scroller.scrollTop = targetTop;
      return;
    }

    const startTime = performance.now();
    while (true) {
      const now = await nextFrame(signal);
      const rawT = Math.min(1, (now - startTime) / durationMs);
      const t = easeInOutCubic(rawT);
      scroller.scrollTop = startTop + (targetTop - startTop) * t;
      if (rawT >= 1) {
        break;
      }
    }
  }

  private ensureCursorVisible(): void {
    const scroller = this.hooks.getScrollContainer();
    if (!scroller) {
      return;
    }
    const cursorTop = this.state.cursorLine * LINE_HEIGHT_PX + 12;
    const bottomMargin = 72;
    const topMargin = 36;
    const viewTop = scroller.scrollTop;
    const viewBottom = viewTop + scroller.clientHeight;

    if (cursorTop + bottomMargin > viewBottom) {
      scroller.scrollTop = cursorTop + bottomMargin - scroller.clientHeight;
    } else if (cursorTop - topMargin < viewTop) {
      scroller.scrollTop = Math.max(0, cursorTop - topMargin);
    }
  }
}
