export type NavigationMode = 'random' | 'sidebar' | 'quickOpen';
export type ResolvedNavigationMode = 'sidebar' | 'quickOpen';

export interface FileTreeNode {
  /** Unique DOM anchor ID used for data-replay-id targeting */
  id: string;
  /** Basename of the folder or file */
  name: string;
  /** Workspace-relative POSIX path */
  path: string;
  type: 'folder' | 'file';
  children?: FileTreeNode[];
}

export interface QuickOpenCandidate {
  name: string;
  path: string;
  dir: string;
  replayId: string;
}

export type SuggestItemKind =
  | 'function'
  | 'method'
  | 'variable'
  | 'property'
  | 'class'
  | 'interface'
  | 'keyword'
  | 'constant';

export interface SuggestItem {
  label: string;
  kind: SuggestItemKind;
  detail?: string;
}

export interface LineRange {
  /** 0-based inclusive start line in afterContent */
  startLine: number;
  /** 0-based inclusive end line in afterContent */
  endLine: number;
}

export type ReplayAction =
  | {
      type: 'WAIT';
      durationMs: number;
    }
  | {
      type: 'MOVE_CURSOR';
      targetReplayId: string;
      durationMs?: number;
      offsetX?: number;
      offsetY?: number;
    }
  | {
      type: 'CLICK';
      targetReplayId?: string;
    }
  | {
      type: 'EXPAND_FOLDER';
      path: string;
      targetReplayId: string;
    }
  | {
      type: 'OPEN_QUICK_SEARCH';
    }
  | {
      type: 'TYPE_SEARCH';
      text: string;
      targetFilePath: string;
      charDelayMs?: number;
    }
  | {
      type: 'OPEN_FILE';
      filePath: string;
      targetReplayId?: string;
    }
  | {
      type: 'SCROLL_TO_LINE';
      line: number;
      durationMs?: number;
    }
  | {
      type: 'SET_CURSOR_POS';
      line: number;
      col: number;
    }
  | {
      type: 'DELETE_LINES';
      startLine: number;
      count: number;
      /** Keep an empty line at startLine when immediately typing replacement text */
      keepBlankLine?: boolean;
      highlightDurationMs?: number;
    }
  | {
      type: 'TYPE_CODE';
      text: string;
      delayMs: number;
      instant?: boolean;
    }
  | {
      type: 'BACKSPACE';
      count: number;
      delayMs?: number;
    }
  | {
      type: 'SHOW_SUGGEST';
      prefix: string;
      items: SuggestItem[];
      selectedIndex: number;
    }
  | {
      type: 'ACCEPT_SUGGEST';
      insertText: string;
    };

export interface ReplayScript {
  id: string;
  workspaceName: string;
  workspaceRoot?: string;
  isDemo?: boolean;
  fileTree: FileTreeNode[];
  quickOpenCandidates: QuickOpenCandidate[];
  beforeContent: string;
  afterContent: string;
  targetFilePath: string;
  language: string;
  /** 0-based primary target line */
  targetLine: number;
  changedLineRanges: LineRange[];
  navigationMode: ResolvedNavigationMode;
  actions: ReplayAction[];
}

export interface ReplayFinishPayload {
  scriptId: string;
  targetFilePath: string;
  targetLine: number;
  changedLineRanges: LineRange[];
  workspaceRoot?: string;
  isDemo?: boolean;
  completedFiles: number;
  totalFiles: number;
}

export type ExtensionToWebviewMessage =
  | {
      type: 'START_REPLAY';
      payload: {
        scripts: ReplayScript[];
        typingSpeed: number;
      };
    }
  | {
      type: 'ABORT_REPLAY';
    };

export type WebviewToExtensionMessage =
  | {
      type: 'WEBVIEW_READY';
    }
  | {
      type: 'SKIP_REPLAY';
      payload: ReplayFinishPayload;
    }
  | {
      type: 'REPLAY_DONE';
      payload: ReplayFinishPayload;
    }
  | {
      type: 'REPLAY_PROGRESS';
      payload: {
        currentIndex: number;
        total: number;
        filePath: string;
      };
    };
