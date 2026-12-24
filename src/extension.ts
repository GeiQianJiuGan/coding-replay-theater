import * as vscode from 'vscode';
import { GitWatcher, PendingFileChange } from './gitWatcher';
import { ReplayManager } from './replayManager';
import { compileReplayScript, createDemoReplayScript } from './scriptCompiler';
import type { NavigationMode, ReplayScript } from './types/protocol';

interface ReplayConfig {
  autoPlay: boolean;
  debounceMs: number;
  navigationMode: NavigationMode;
  typingSpeed: number;
}

function readConfig(): ReplayConfig {
  const cfg = vscode.workspace.getConfiguration('codingReplay');
  return {
    autoPlay: cfg.get<boolean>('autoPlay', true),
    debounceMs: cfg.get<number>('debounceMs', 1500),
    navigationMode: cfg.get<NavigationMode>('navigationMode', 'random'),
    typingSpeed: cfg.get<number>('typingSpeed', 1.0),
  };
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('Coding Replay Theater');
  const log = (msg: string) => output.appendLine(`[${new Date().toLocaleTimeString()}] ${msg}`);

  const replayManager = new ReplayManager(context);
  const gitWatcher = new GitWatcher(() => readConfig().debounceMs, log);

  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBarItem.command = 'codingReplay.replayPending';

  const updateStatusBar = (pending: PendingFileChange[]) => {
    const autoState = readConfig().autoPlay ? '自动播放: 开' : '自动播放: 关';
    if (pending.length > 0) {
      statusBarItem.text = `🎬 Replay: ${pending.length} 个文件变更`;
      statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.prominentBackground');
      const md = new vscode.MarkdownString(
        `**Coding Replay Theater**（${autoState}）\n\n点击进入只读剧场回放以下变更：\n\n${pending
          .slice(0, 8)
          .map((f) => `- \`${f.relPath}\``)
          .join('\n')}${pending.length > 8 ? `\n- ...共 ${pending.length} 个文件` : ''}`
      );
      statusBarItem.tooltip = md;
    } else {
      statusBarItem.text = '🎬 Replay';
      statusBarItem.backgroundColor = undefined;
      statusBarItem.tooltip = `Coding Replay Theater（${autoState}）：点击回放当前变更或运行 Demo`;
    }
    statusBarItem.show();
  };

  let demoRunCounter = 0;

  const playChanges = async (changes: PendingFileChange[]) => {
    if (changes.length === 0) {
      return;
    }
    const config = readConfig();
    const scripts: ReplayScript[] = [];

    for (const change of changes) {
      const script = await compileReplayScript({
        workspaceName: change.workspaceName,
        workspaceRoot: change.repoRoot,
        targetFilePath: change.relPath,
        beforeContent: change.beforeContent,
        afterContent: change.afterContent,
        unifiedDiff: change.unifiedDiff,
        navigationMode: config.navigationMode,
      });
      scripts.push(script);
    }

    await replayManager.startReplay(scripts, config.typingSpeed);
  };

  // Update status bar whenever pending git queue changes
  gitWatcher.onDidUpdateQueue(
    (pending) => {
      updateStatusBar(pending);
    },
    undefined,
    context.subscriptions
  );

  // Auto-play after debounce if codingReplay.autoPlay is enabled
  gitWatcher.onDidDetectNewBatch(
    async () => {
      const config = readConfig();
      log(`onDidDetectNewBatch fired. autoPlay=${config.autoPlay}, isPlaying=${replayManager.isPlaying()}`);
      if (!config.autoPlay || replayManager.isPlaying()) {
        return;
      }
      const pending = gitWatcher.consumePendingChanges();
      if (pending.length > 0) {
        log(`Auto-playing ${pending.length} changed file(s)...`);
        await playChanges(pending);
      }
    },
    undefined,
    context.subscriptions
  );

  // Refresh status bar tooltip when configuration changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('codingReplay')) {
        updateStatusBar(gitWatcher.getPendingChanges());
      }
    })
  );

  // Command 1: Built-in TypeScript Diff Demo (for instant F5 testing)
  const playDemoCmd = vscode.commands.registerCommand('codingReplay.playDemo', async () => {
    const config = readConfig();
    // Alternate sidebar & quickOpen across repeated Demo runs when set to 'random'
    const mode: NavigationMode =
      config.navigationMode === 'random'
        ? demoRunCounter % 2 === 0
          ? 'sidebar'
          : 'quickOpen'
        : config.navigationMode;
    demoRunCounter += 1;

    const demoScript = await createDemoReplayScript(mode, 4242 + demoRunCounter);
    await replayManager.startReplay([demoScript], config.typingSpeed);
  });

  // Command 2: Replay pending Git changes (triggered by clicking the Status Bar or Command Palette)
  const replayPendingCmd = vscode.commands.registerCommand(
    'codingReplay.replayPending',
    async () => {
      let pending = gitWatcher.consumePendingChanges();
      if (pending.length === 0) {
        await gitWatcher.refreshNow();
        pending = gitWatcher.consumePendingChanges();
      }

      if (pending.length > 0) {
        await playChanges(pending);
        return;
      }

      const choice = await vscode.window.showQuickPick(
        [
          {
            label: '$(play) Play Built-in Demo',
            description: '无需修改 Git，立即体验完整 TypeScript 代码手感回放剧场',
            action: 'demo' as const,
          },
          {
            label: '$(file-code) Replay Active File Git Diff',
            description: '对当前打开的编辑器文件与 HEAD 的 Diff 进行剧场回放',
            action: 'active' as const,
          },
        ],
        {
          placeHolder: '当前暂无新的 Git 变更队列，请选择操作',
        }
      );

      if (choice?.action === 'demo') {
        await vscode.commands.executeCommand('codingReplay.playDemo');
      } else if (choice?.action === 'active') {
        await vscode.commands.executeCommand('codingReplay.replayActiveFile');
      }
    }
  );

  // Command 3: Force replay the active editor file's Git diff against HEAD
  const replayActiveFileCmd = vscode.commands.registerCommand(
    'codingReplay.replayActiveFile',
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.uri.scheme !== 'file') {
        vscode.window.showInformationMessage(
          'Coding Replay Theater: 请先打开一个工作区内的代码文件。'
        );
        return;
      }

      const change = await gitWatcher.extractDiffForFile(editor.document.uri.fsPath);
      if (!change) {
        vscode.window.showInformationMessage(
          'Coding Replay Theater: 当前文件相对于 Git HEAD 没有可回放的文本变更。'
        );
        return;
      }

      gitWatcher.acknowledgeChanges([change]);
      await playChanges([change]);
    }
  );

  context.subscriptions.push(
    output,
    replayManager,
    gitWatcher,
    statusBarItem,
    playDemoCmd,
    replayPendingCmd,
    replayActiveFileCmd
  );

  updateStatusBar([]);
  void gitWatcher.start();
}

export function deactivate(): void {
  // All resources are cleaned up via context.subscriptions
}
