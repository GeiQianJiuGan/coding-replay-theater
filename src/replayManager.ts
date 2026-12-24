import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import type {
  ExtensionToWebviewMessage,
  ReplayFinishPayload,
  ReplayScript,
  WebviewToExtensionMessage,
} from './types/protocol';

export class ReplayManager implements vscode.Disposable {
  private currentPanel: vscode.WebviewPanel | undefined;
  private activeScripts: ReplayScript[] = [];
  private activeTypingSpeed = 1.0;
  private isExiting = false;
  private sidebarRestored = true;
  private activeHighlightTimers = new Set<ReturnType<typeof setTimeout>>();
  private activeDecorations = new Set<vscode.TextEditorDecorationType>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  public isPlaying(): boolean {
    return this.currentPanel !== undefined && !this.isExiting;
  }

  /**
   * Enter the read-only Coding Replay Theater for one or more compiled ReplayScripts.
   */
  public async startReplay(scripts: ReplayScript[], typingSpeed: number): Promise<void> {
    if (scripts.length === 0) {
      return;
    }

    // If a theater panel is already open, cleanly replace it without triggering sidebar restore
    if (this.currentPanel) {
      const oldPanel = this.currentPanel;
      this.currentPanel = undefined;
      this.isExiting = true;
      this.sidebarRestored = true;
      oldPanel.dispose();
    }

    this.activeScripts = scripts;
    this.activeTypingSpeed = Math.min(3.0, Math.max(0.4, typingSpeed || 1.0));
    this.isExiting = false;
    this.sidebarRestored = false;

    // 1. Idempotently collapse native sidebar & bottom panel for seamless full-width theater
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await vscode.commands.executeCommand('workbench.action.closePanel');

    // 2. Create single full-width WebviewPanel in Active column
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview');
    const panel = vscode.window.createWebviewPanel(
      'codingReplayTheater',
      '🎬 Coding Replay Theater',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [mediaRoot],
      }
    );

    this.currentPanel = panel;
    panel.webview.html = this.getWebviewHtml(panel.webview, mediaRoot);

    panel.webview.onDidReceiveMessage(
      async (message: WebviewToExtensionMessage) => {
        if (this.currentPanel !== panel) {
          return;
        }
        switch (message.type) {
          case 'WEBVIEW_READY': {
            const startMsg: ExtensionToWebviewMessage = {
              type: 'START_REPLAY',
              payload: {
                scripts: this.activeScripts,
                typingSpeed: this.activeTypingSpeed,
              },
            };
            await panel.webview.postMessage(startMsg);
            break;
          }
          case 'SKIP_REPLAY':
          case 'REPLAY_DONE': {
            await this.exitTheater(message.payload, message.type === 'SKIP_REPLAY');
            break;
          }
          case 'REPLAY_PROGRESS': {
            const { currentIndex, total, filePath } = message.payload;
            const fileName = path.posix.basename(filePath);
            panel.title =
              total > 1
                ? `🎬 Replay (${currentIndex + 1}/${total}): ${fileName}`
                : `🎬 Replay: ${fileName}`;
            break;
          }
        }
      },
      undefined,
      this.context.subscriptions
    );

    // Exception fallback: even if user manually clicks the tab close button (×),
    // always restore the native Explorer sidebar so VS Code never gets stuck without it.
    panel.onDidDispose(
      () => {
        if (this.currentPanel === panel) {
          this.currentPanel = undefined;
        }
        void this.ensureSidebarRestored();
      },
      undefined,
      this.context.subscriptions
    );
  }

  private async exitTheater(payload: ReplayFinishPayload, wasSkipped: boolean): Promise<void> {
    if (this.isExiting) {
      return;
    }
    this.isExiting = true;

    const panel = this.currentPanel;
    this.currentPanel = undefined;

    // 1. Dispose WebviewPanel
    if (panel) {
      panel.dispose();
    }

    // 2. Restore native Explorer sidebar
    await this.ensureSidebarRestored();

    // 3. Open the latest real workspace file & apply 1.5s landing highlight
    if (!payload.isDemo && payload.workspaceRoot) {
      await this.openRealFileAndHighlight(payload);
    } else if (payload.isDemo) {
      const label = wasSkipped
        ? 'Coding Replay Theater: 已跳过 Demo 回放'
        : 'Coding Replay Theater: Demo 回放完成';
      vscode.window.setStatusBarMessage(`🎬 ${label}`, 3500);
    }
  }

  private async ensureSidebarRestored(): Promise<void> {
    if (this.sidebarRestored) {
      return;
    }
    this.sidebarRestored = true;
    try {
      await vscode.commands.executeCommand('workbench.view.explorer');
    } catch {
      // Ignore if workbench is closing
    }
  }

  private async openRealFileAndHighlight(payload: ReplayFinishPayload): Promise<void> {
    if (!payload.workspaceRoot) {
      return;
    }

    const fullPath = path.join(payload.workspaceRoot, ...payload.targetFilePath.split('/'));
    const uri = vscode.Uri.file(fullPath);

    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(doc, {
        viewColumn: vscode.ViewColumn.Active,
        preview: false,
      });

      const maxLine = Math.max(0, doc.lineCount - 1);
      const clampedTargetLine = Math.min(Math.max(0, payload.targetLine), maxLine);
      const targetPos = new vscode.Position(clampedTargetLine, 0);

      editor.selection = new vscode.Selection(targetPos, targetPos);
      editor.revealRange(
        new vscode.Range(targetPos, targetPos),
        vscode.TextEditorRevealType.InCenter
      );

      // Apply transient 1.5s landing highlight decoration on modified lines
      const decorationType = vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        backgroundColor: 'rgba(86, 156, 214, 0.22)',
        borderWidth: '0 0 0 3px',
        borderStyle: 'solid',
        borderColor: 'rgba(86, 156, 214, 0.85)',
        overviewRulerColor: 'rgba(86, 156, 214, 0.75)',
        overviewRulerLane: vscode.OverviewRulerLane.Right,
      });

      const ranges = (
        payload.changedLineRanges.length > 0
          ? payload.changedLineRanges
          : [{ startLine: clampedTargetLine, endLine: clampedTargetLine }]
      ).map((r) => {
        const start = Math.min(Math.max(0, r.startLine), maxLine);
        const end = Math.min(Math.max(start, r.endLine), maxLine);
        return new vscode.Range(new vscode.Position(start, 0), new vscode.Position(end, 0));
      });

      editor.setDecorations(decorationType, ranges);
      this.activeDecorations.add(decorationType);

      const timer = setTimeout(() => {
        decorationType.dispose();
        this.activeDecorations.delete(decorationType);
        this.activeHighlightTimers.delete(timer);
      }, 1500);
      this.activeHighlightTimers.add(timer);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showWarningMessage(
        `Coding Replay Theater: 无法打开文件 ${payload.targetFilePath} (${message})`
      );
    }
  }

  private getWebviewHtml(webview: vscode.Webview, mediaRoot: vscode.Uri): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'assets', 'index.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'assets', 'index.css'));
    const nonce = crypto.randomBytes(16).toString('hex');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource};" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Coding Replay Theater</title>
</head>
<body>
  <div id="app"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  public dispose(): void {
    for (const timer of this.activeHighlightTimers) {
      clearTimeout(timer);
    }
    this.activeHighlightTimers.clear();

    for (const dec of this.activeDecorations) {
      dec.dispose();
    }
    this.activeDecorations.clear();

    if (this.currentPanel) {
      const panel = this.currentPanel;
      this.currentPanel = undefined;
      panel.dispose();
    }
    void this.ensureSidebarRestored();
  }
}
