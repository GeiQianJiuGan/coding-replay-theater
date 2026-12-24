import * as vscode from 'vscode';
import { execFile } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import {
  generateUnifiedDiffFromText,
  normalizePosixPath,
  stripSingleTrailingNewline,
} from './scriptCompiler';

const execFileAsync = promisify(execFile);

/** Minimal subset of VS Code's built-in vscode.git extension API (v1) */
interface GitExtension {
  readonly enabled: boolean;
  getAPI(version: 1): GitAPI;
}

interface GitAPI {
  readonly repositories: Repository[];
  readonly onDidOpenRepository: vscode.Event<Repository>;
  readonly onDidCloseRepository: vscode.Event<Repository>;
}

interface Repository {
  readonly rootUri: vscode.Uri;
  readonly state: RepositoryState;
}

interface RepositoryState {
  readonly onDidChange: vscode.Event<void>;
}

export interface PendingFileChange {
  /** Key: `${canonicalRepoRoot}::${relPosixPath}` */
  key: string;
  repoRoot: string;
  workspaceName: string;
  relPath: string;
  absPath: string;
  beforeContent: string;
  afterContent: string;
  unifiedDiff: string;
  contentHash: string;
  detectedAt: number;
}

const MAX_FILE_BYTES = 128 * 1024;

const BINARY_OR_NOISY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.mp3',
  '.mp4',
  '.wav',
  '.wasm',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.map',
  '.vsix',
]);

const IGNORED_BASENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
]);

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Canonicalize filesystem paths so Windows drive letter casing (`E:\...` vs `e:\...`)
 * never creates duplicate repository roots or broken cache keys.
 */
function canonicalPath(fsPath: string): string {
  let resolved = path.resolve(fsPath);
  if (resolved.length > 3 && (resolved.endsWith('\\') || resolved.endsWith('/'))) {
    resolved = resolved.slice(0, -1);
  }
  if (process.platform === 'win32' && /^[A-Z]:/.test(resolved)) {
    resolved = resolved[0].toLowerCase() + resolved.slice(1);
  }
  return resolved;
}

async function execGit(
  repoRoot: string,
  args: string[]
): Promise<{ stdout: string; stderr: string; ok: boolean }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd: repoRoot,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    });
    return { stdout, stderr, ok: true };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return {
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
      ok: false,
    };
  }
}

interface StatusEntry {
  relPath: string;
  statusCode: string;
}

function parseGitStatusPorcelain(output: string): StatusEntry[] {
  const entries: StatusEntry[] = [];
  const lines = output.split(/\r?\n/);

  for (const rawLine of lines) {
    if (!rawLine || rawLine.length < 4) {
      continue;
    }
    const statusCode = rawLine.slice(0, 2);
    let filePart = rawLine.slice(3).trim();

    if (filePart.startsWith('"') && filePart.endsWith('"')) {
      filePart = filePart.slice(1, -1);
    }

    const renameArrow = filePart.indexOf(' -> ');
    if (renameArrow !== -1) {
      filePart = filePart.slice(renameArrow + 4);
    }

    if (statusCode.includes('D')) {
      continue;
    }

    const relPath = normalizePosixPath(filePart);
    if (!relPath || relPath.endsWith('/')) {
      continue;
    }

    entries.push({ relPath, statusCode });
  }

  return entries;
}

function isEligiblePath(relPath: string): boolean {
  const base = path.posix.basename(relPath);
  if (IGNORED_BASENAMES.has(base)) {
    return false;
  }
  const ext = path.posix.extname(base).toLowerCase();
  if (BINARY_OR_NOISY_EXTENSIONS.has(ext)) {
    return false;
  }
  if (
    relPath.startsWith('.git/') ||
    relPath.includes('/node_modules/') ||
    relPath.startsWith('node_modules/') ||
    relPath.startsWith('dist/') ||
    relPath.includes('/dist/') ||
    relPath.startsWith('media/') ||
    relPath.includes('/media/')
  ) {
    return false;
  }
  return true;
}

function looksBinary(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) {
      return true;
    }
  }
  return false;
}

export class GitWatcher implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly repoDisposables = new Map<string, vscode.Disposable>();
  private readonly repoRoots = new Set<string>();
  private readonly initializedRepos = new Set<string>();
  private readonly pendingQueue = new Map<string, PendingFileChange>();

  /**
   * Last replayed (or acknowledged) file snapshot so repeated git events
   * do not re-trigger the exact same diff, while subsequent AI edits diff cleanly
   * against the last replayed state.
   */
  private readonly acknowledgedSnapshots = new Map<
    string,
    { contentHash: string; content: string }
  >();

  /**
   * Read-only in-memory baseline cache for non-Git workspaces so editing & saving
   * files in folders without `.git` still works seamlessly with auto-play.
   */
  private readonly nonGitBaselines = new Map<string, string>();
  private readonly pendingNonGitFiles = new Set<string>();

  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private isScanning = false;
  private rescanRequested = false;
  private rescanNotifyBatch = false;
  private pendingAutoPlayCheck = false;

  private readonly _onDidUpdateQueue = new vscode.EventEmitter<PendingFileChange[]>();
  public readonly onDidUpdateQueue = this._onDidUpdateQueue.event;

  private readonly _onDidDetectNewBatch = new vscode.EventEmitter<PendingFileChange[]>();
  public readonly onDidDetectNewBatch = this._onDidDetectNewBatch.event;

  constructor(
    private readonly getDebounceMs: () => number,
    private readonly log: (msg: string) => void = () => {}
  ) {}

  public async start(): Promise<void> {
    this.snapshotOpenDocuments();
    await this.attachGitExtension();
    await this.discoverWorkspaceFallbackRepos();
    this.attachFileSystemFallback();

    this.log(
      `Watcher started. Git repos: [${Array.from(this.repoRoots).join(', ')}], workspace folders: ${(
        vscode.workspace.workspaceFolders ?? []
      )
        .map((f) => f.uri.fsPath)
        .join(', ')}`
    );

    // Initial silent scan baselines existing dirty files without auto-playing on startup
    await this.scanAllRepos(false);
  }

  public getPendingChanges(): PendingFileChange[] {
    return Array.from(this.pendingQueue.values()).sort((a, b) => a.detectedAt - b.detectedAt);
  }

  public getPendingCount(): number {
    return this.pendingQueue.size;
  }

  public consumePendingChanges(): PendingFileChange[] {
    const items = this.getPendingChanges();
    this.acknowledgeChanges(items);
    return items;
  }

  public acknowledgeChanges(items: PendingFileChange[]): void {
    for (const item of items) {
      this.acknowledgedSnapshots.set(item.key, {
        contentHash: item.contentHash,
        content: item.afterContent,
      });
      this.nonGitBaselines.set(canonicalPath(item.absPath), item.afterContent);
      this.pendingQueue.delete(item.key);
    }
    this._onDidUpdateQueue.fire(this.getPendingChanges());
  }

  public async extractDiffForFile(absFilePath: string): Promise<PendingFileChange | null> {
    const canonAbs = canonicalPath(absFilePath);
    const repoRoot = await this.findGitRootForFile(canonAbs);
    if (repoRoot) {
      const relPath = normalizePosixPath(path.relative(repoRoot, canonAbs));
      if (relPath && !relPath.startsWith('..')) {
        return this.buildGitFileChange(repoRoot, relPath, true);
      }
    }

    return this.buildNonGitFileChange(canonAbs);
  }

  public async refreshNow(): Promise<PendingFileChange[]> {
    await this.scanAllRepos(false);
    return this.getPendingChanges();
  }

  private snapshotOpenDocuments(): void {
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.uri.scheme === 'file') {
        const key = canonicalPath(doc.uri.fsPath);
        if (!this.nonGitBaselines.has(key)) {
          this.nonGitBaselines.set(key, doc.getText());
        }
      }
    }
  }

  private async attachGitExtension(): Promise<void> {
    const gitExtension = vscode.extensions.getExtension<GitExtension>('vscode.git');
    if (!gitExtension) {
      return;
    }

    try {
      const exportsObj = gitExtension.isActive ? gitExtension.exports : await gitExtension.activate();
      if (!exportsObj || !exportsObj.enabled) {
        return;
      }
      const api = exportsObj.getAPI(1);

      const registerRepo = (repo: Repository, isLateOpen: boolean) => {
        const rootPath = canonicalPath(repo.rootUri.fsPath);
        if (this.repoDisposables.has(rootPath)) {
          return;
        }
        this.repoRoots.add(rootPath);
        this.log(`Registered vscode.git repository: ${rootPath}`);
        const sub = repo.state.onDidChange(() => {
          this.scheduleDebouncedScan(true);
        });
        this.repoDisposables.set(rootPath, sub);

        if (isLateOpen && !this.initializedRepos.has(rootPath)) {
          void this.scanAllRepos(false);
        }
      };

      for (const repo of api.repositories) {
        registerRepo(repo, false);
      }

      this.disposables.push(
        api.onDidOpenRepository((repo) => {
          registerRepo(repo, true);
        }),
        api.onDidCloseRepository((repo) => {
          const rootPath = canonicalPath(repo.rootUri.fsPath);
          this.repoDisposables.get(rootPath)?.dispose();
          this.repoDisposables.delete(rootPath);
          this.repoRoots.delete(rootPath);
          this.initializedRepos.delete(rootPath);
        })
      );
    } catch (err) {
      this.log(`vscode.git integration unavailable, using CLI fallback: ${String(err)}`);
    }
  }

  private async discoverWorkspaceFallbackRepos(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    for (const folder of folders) {
      const root = await this.findGitRootForFile(folder.uri.fsPath);
      if (root) {
        this.repoRoots.add(root);
      }
    }
  }

  private isInsideAnyGitRepo(canonAbsPath: string): boolean {
    for (const root of this.repoRoots) {
      const rel = path.relative(root, canonAbsPath);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return true;
      }
    }
    return false;
  }

  private attachFileSystemFallback(): void {
    this.disposables.push(
      vscode.workspace.onDidOpenTextDocument((doc) => {
        if (doc.uri.scheme === 'file') {
          const key = canonicalPath(doc.uri.fsPath);
          if (!this.nonGitBaselines.has(key)) {
            this.nonGitBaselines.set(key, doc.getText());
          }
        }
      }),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (doc.uri.scheme !== 'file') {
          return;
        }
        const canonAbs = canonicalPath(doc.uri.fsPath);
        this.log(`File saved: ${canonAbs}`);
        if (!this.isInsideAnyGitRepo(canonAbs)) {
          this.pendingNonGitFiles.add(canonAbs);
        }
        this.scheduleDebouncedScan(true);
      })
    );

    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    const onFsEvent = (uri: vscode.Uri) => {
      const normalized = uri.fsPath.replace(/\\/g, '/');
      if (
        normalized.includes('/.git/') ||
        normalized.includes('/node_modules/') ||
        normalized.includes('/dist/') ||
        normalized.includes('/media/')
      ) {
        return;
      }
      const canonAbs = canonicalPath(uri.fsPath);
      if (!this.isInsideAnyGitRepo(canonAbs)) {
        this.pendingNonGitFiles.add(canonAbs);
      }
      this.scheduleDebouncedScan(true);
    };

    watcher.onDidChange(onFsEvent, this, this.disposables);
    watcher.onDidCreate(onFsEvent, this, this.disposables);
    this.disposables.push(watcher);
  }

  private scheduleDebouncedScan(allowAutoPlay: boolean): void {
    if (allowAutoPlay) {
      this.pendingAutoPlayCheck = true;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    const delay = Math.max(300, this.getDebounceMs());
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      const shouldNotifyBatch = this.pendingAutoPlayCheck;
      this.pendingAutoPlayCheck = false;
      void this.scanAllRepos(shouldNotifyBatch);
    }, delay);
  }

  private async scanAllRepos(notifyBatchIfChanged: boolean): Promise<void> {
    if (this.isScanning) {
      this.rescanRequested = true;
      if (notifyBatchIfChanged) {
        this.rescanNotifyBatch = true;
      }
      return;
    }
    this.isScanning = true;

    try {
      if (this.repoRoots.size === 0) {
        await this.discoverWorkspaceFallbackRepos();
      }

      const activeGitKeys = new Set<string>();
      let hasNewOrUpdatedChange = false;
      let hasPostInitChange = false;

      // 1. Scan all Git repositories
      for (const repoRoot of this.repoRoots) {
        const isRepoInitialized = this.initializedRepos.has(repoRoot);
        const statusRes = await execGit(repoRoot, ['status', '--porcelain=v1', '-uall']);
        if (!statusRes.ok) {
          this.log(`git status failed in ${repoRoot}: ${statusRes.stderr.trim()}`);
          continue;
        }

        const entries = parseGitStatusPorcelain(statusRes.stdout);
        for (const entry of entries) {
          if (!isEligiblePath(entry.relPath)) {
            continue;
          }

          const key = `${repoRoot}::${entry.relPath}`;
          activeGitKeys.add(key);

          const change = await this.buildGitFileChange(repoRoot, entry.relPath, false);
          if (!change) {
            this.pendingQueue.delete(key);
            continue;
          }

          const prev = this.pendingQueue.get(key);
          if (!prev || prev.contentHash !== change.contentHash) {
            this.pendingQueue.set(key, change);
            hasNewOrUpdatedChange = true;
            if (isRepoInitialized) {
              hasPostInitChange = true;
            }
          }
        }

        this.initializedRepos.add(repoRoot);
      }

      // Remove Git entries that were reverted or committed
      let removedAny = false;
      for (const [existingKey, item] of Array.from(this.pendingQueue.entries())) {
        if (this.repoRoots.has(item.repoRoot) && !activeGitKeys.has(existingKey)) {
          this.pendingQueue.delete(existingKey);
          this.acknowledgedSnapshots.delete(existingKey);
          removedAny = true;
        }
      }

      // 2. Scan non-Git modified files via read-only in-memory baseline snapshots
      if (this.pendingNonGitFiles.size > 0) {
        const filesToCheck = Array.from(this.pendingNonGitFiles);
        this.pendingNonGitFiles.clear();

        for (const canonAbs of filesToCheck) {
          // If the file actually belongs to a newly discovered git repo, skip fallback
          if (this.isInsideAnyGitRepo(canonAbs)) {
            continue;
          }
          const change = await this.buildNonGitFileChange(canonAbs);
          if (!change) {
            continue;
          }
          const prev = this.pendingQueue.get(change.key);
          if (!prev || prev.contentHash !== change.contentHash) {
            this.pendingQueue.set(change.key, change);
            hasNewOrUpdatedChange = true;
            hasPostInitChange = true;
          }
        }
      }

      if (hasNewOrUpdatedChange || removedAny) {
        this._onDidUpdateQueue.fire(this.getPendingChanges());
      }

      if (notifyBatchIfChanged && hasPostInitChange && this.pendingQueue.size > 0) {
        this.log(
          `Detected new change batch (${this.pendingQueue.size} file(s)): ${this.getPendingChanges()
            .map((c) => c.relPath)
            .join(', ')}`
        );
        this._onDidDetectNewBatch.fire(this.getPendingChanges());
      }
    } finally {
      this.isScanning = false;
      if (this.rescanRequested) {
        const nextNotify = this.rescanNotifyBatch;
        this.rescanRequested = false;
        this.rescanNotifyBatch = false;
        this.scheduleDebouncedScan(nextNotify);
      }
    }
  }

  private async buildGitFileChange(
    repoRoot: string,
    relPath: string,
    forceAgainstHead: boolean
  ): Promise<PendingFileChange | null> {
    const absPath = path.join(repoRoot, ...relPath.split('/'));
    let rawBuffer: Buffer;
    try {
      const stat = await fs.stat(absPath);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
        return null;
      }
      rawBuffer = await fs.readFile(absPath);
    } catch {
      return null;
    }

    if (looksBinary(rawBuffer)) {
      return null;
    }

    const afterContent = rawBuffer.toString('utf8');
    const contentHash = sha256(afterContent);
    const key = `${repoRoot}::${relPath}`;
    const ack = this.acknowledgedSnapshots.get(key);

    if (!forceAgainstHead && ack && ack.contentHash === contentHash) {
      return null;
    }

    let beforeContent = '';
    let unifiedDiff = '';

    if (!forceAgainstHead && ack) {
      beforeContent = ack.content;
      unifiedDiff = generateUnifiedDiffFromText(beforeContent, afterContent);
    } else {
      const headRes = await execGit(repoRoot, ['show', `HEAD:${relPath}`]);
      if (headRes.ok) {
        beforeContent = headRes.stdout;
        const diffRes = await execGit(repoRoot, ['diff', 'HEAD', '-U3', '--', relPath]);
        unifiedDiff =
          diffRes.ok && diffRes.stdout.trim()
            ? diffRes.stdout
            : generateUnifiedDiffFromText(beforeContent, afterContent);
      } else {
        beforeContent = '';
        unifiedDiff = generateUnifiedDiffFromText('', afterContent);
      }
    }

    if (
      stripSingleTrailingNewline(beforeContent) === stripSingleTrailingNewline(afterContent) ||
      !unifiedDiff.trim()
    ) {
      return null;
    }

    return {
      key,
      repoRoot,
      workspaceName: path.basename(repoRoot).toUpperCase(),
      relPath,
      absPath,
      beforeContent,
      afterContent,
      unifiedDiff,
      contentHash,
      detectedAt: Date.now(),
    };
  }

  private async buildNonGitFileChange(canonAbsPath: string): Promise<PendingFileChange | null> {
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(canonAbsPath));
    if (!folder) {
      return null;
    }
    const workspaceRoot = canonicalPath(folder.uri.fsPath);
    const relPath = normalizePosixPath(path.relative(workspaceRoot, canonAbsPath));
    if (!relPath || relPath.startsWith('..') || !isEligiblePath(relPath)) {
      return null;
    }

    let rawBuffer: Buffer;
    try {
      const stat = await fs.stat(canonAbsPath);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
        return null;
      }
      rawBuffer = await fs.readFile(canonAbsPath);
    } catch {
      return null;
    }

    if (looksBinary(rawBuffer)) {
      return null;
    }

    const afterContent = rawBuffer.toString('utf8');
    const contentHash = sha256(afterContent);
    const key = `${workspaceRoot}::${relPath}`;
    const ack = this.acknowledgedSnapshots.get(key);
    if (ack && ack.contentHash === contentHash) {
      return null;
    }

    const beforeContent = ack?.content ?? this.nonGitBaselines.get(canonAbsPath) ?? '';
    if (stripSingleTrailingNewline(beforeContent) === stripSingleTrailingNewline(afterContent)) {
      this.nonGitBaselines.set(canonAbsPath, afterContent);
      return null;
    }

    const unifiedDiff = generateUnifiedDiffFromText(beforeContent, afterContent);
    if (!unifiedDiff.trim()) {
      return null;
    }

    return {
      key,
      repoRoot: workspaceRoot,
      workspaceName: path.basename(workspaceRoot).toUpperCase(),
      relPath,
      absPath: canonAbsPath,
      beforeContent,
      afterContent,
      unifiedDiff,
      contentHash,
      detectedAt: Date.now(),
    };
  }

  private async findGitRootForFile(targetPath: string): Promise<string | null> {
    let dir = targetPath;
    try {
      const stat = await fs.stat(targetPath);
      if (!stat.isDirectory()) {
        dir = path.dirname(targetPath);
      }
    } catch {
      dir = path.dirname(targetPath);
    }

    const res = await execGit(dir, ['rev-parse', '--show-toplevel']);
    if (!res.ok) {
      return null;
    }
    return canonicalPath(res.stdout.trim());
  }

  public dispose(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    for (const sub of this.repoDisposables.values()) {
      sub.dispose();
    }
    this.repoDisposables.clear();
    for (const d of this.disposables) {
      d.dispose();
    }
    this._onDidUpdateQueue.dispose();
    this._onDidDetectNewBatch.dispose();
  }
}
