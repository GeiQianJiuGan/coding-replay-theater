import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  FileTreeNode,
  LineRange,
  NavigationMode,
  QuickOpenCandidate,
  ReplayAction,
  ReplayScript,
  ResolvedNavigationMode,
  SuggestItem,
  SuggestItemKind,
} from './types/protocol';

export interface DiffInput {
  workspaceName: string;
  workspaceRoot?: string;
  targetFilePath: string;
  beforeContent: string;
  afterContent: string;
  unifiedDiff: string;
  navigationMode?: NavigationMode;
  fileTree?: FileTreeNode[];
  isDemo?: boolean;
  /** Optional deterministic RNG seed for reproducible playback & testing */
  seed?: number;
}

export interface DiffEditBlock {
  /** 0-based line index in the original (before) document */
  oldStartLine: number;
  /** 0-based line index in the final (after) document */
  newStartLine: number;
  deletedLines: string[];
  addedLines: string[];
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.vscode-test',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '__pycache__',
  '.DS_Store',
]);

const MAX_SIBLINGS_PER_DIR = 12;

/** QWERTY keyboard neighbor map for realistic adjacent-key typo simulation */
const QWERTY_NEIGHBORS: Record<string, string> = {
  q: 'wa',
  w: 'qeas',
  e: 'wrds',
  r: 'etfd',
  t: 'rygf',
  y: 'tuhg',
  u: 'yijh',
  i: 'uokj',
  o: 'iplk',
  p: 'ol',
  a: 'qwsz',
  s: 'awedxz',
  d: 'serfcx',
  f: 'drtgvc',
  g: 'ftyhbv',
  h: 'gyujnb',
  j: 'huikmn',
  k: 'jiolm',
  l: 'kop',
  z: 'asx',
  x: 'zsdc',
  c: 'xdfv',
  v: 'cfgb',
  b: 'vghn',
  n: 'bhjm',
  m: 'njk',
};

const COMMON_SUGGEST_POOL: Array<{ label: string; kind: SuggestItemKind; detail: string }> = [
  { label: 'Promise', kind: 'interface', detail: 'interface Promise<T>' },
  { label: 'AbortSignal', kind: 'interface', detail: 'interface AbortSignal' },
  { label: 'AbortController', kind: 'class', detail: 'class AbortController' },
  { label: 'setTimeout', kind: 'function', detail: '(cb, ms) => Timer' },
  { label: 'console', kind: 'variable', detail: 'Console' },
  { label: 'readonly', kind: 'keyword', detail: 'keyword' },
  { label: 'interface', kind: 'keyword', detail: 'keyword' },
  { label: 'calculateDelay', kind: 'function', detail: '(attempt: number) => number' },
  { label: 'executeWithRetry', kind: 'method', detail: 'method' },
  { label: 'createLogger', kind: 'function', detail: '(scope: string) => Logger' },
  { label: 'formatTimestamp', kind: 'function', detail: '(ms: number) => string' },
  { label: 'resolveConfig', kind: 'function', detail: '(input?: Partial<Config>) => Config' },
];

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.vue': 'xml',
  '.html': 'xml',
  '.htm': 'xml',
  '.xml': 'xml',
  '.svg': 'xml',
  '.css': 'css',
  '.scss': 'css',
  '.less': 'css',
  '.json': 'json',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.c': 'cpp',
  '.h': 'cpp',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.md': 'markdown',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.sql': 'sql',
};

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1337;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Strip at most one trailing newline so line indices align 1:1 with git unified diff counts.
 */
export function stripSingleTrailingNewline(text: string): string {
  const normalized = normalizeLineEndings(text);
  return normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
}

export function detectLanguage(filePath: string): string {
  const ext = path.posix.extname(filePath.replace(/\\/g, '/')).toLowerCase();
  return EXTENSION_LANGUAGE_MAP[ext] ?? 'plaintext';
}

export function normalizePosixPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * Build a pruned workspace file tree containing only the ancestor path to targetFilePath
 * and immediate sibling entries at each level, avoiding full recursive traversal of huge repos.
 */
export async function buildPrunedFileTree(
  workspaceRoot: string,
  targetFilePath: string
): Promise<FileTreeNode[]> {
  const relPosix = normalizePosixPath(targetFilePath);
  const segments = relPosix.split('/').filter(Boolean);
  if (segments.length === 0) {
    return [];
  }

  async function readLevel(currentRelSegments: string[], depth: number): Promise<FileTreeNode[]> {
    const absDir = path.join(workspaceRoot, ...currentRelSegments);
    const targetSegment = segments[depth];
    const isTargetFolder = depth < segments.length - 1;

    let entries: Array<{ name: string; isDir: boolean }> = [];
    try {
      const dirents = await fs.readdir(absDir, { withFileTypes: true });
      entries = dirents
        .filter((d) => !IGNORED_DIRS.has(d.name))
        .map((d) => ({ name: d.name, isDir: d.isDirectory() }));
    } catch {
      entries = [];
    }

    // Ensure the target segment is always present even if newly created/unreadable
    if (targetSegment && !entries.some((e) => e.name === targetSegment)) {
      entries.push({ name: targetSegment, isDir: isTargetFolder });
    }

    // VS Code explorer sort: directories first, then alphabetical (case-insensitive)
    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) {
        return a.isDir ? -1 : 1;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    // Cap sibling entries while guaranteeing targetSegment remains visible
    if (entries.length > MAX_SIBLINGS_PER_DIR) {
      const targetIdx = entries.findIndex((e) => e.name === targetSegment);
      const kept = entries.slice(0, MAX_SIBLINGS_PER_DIR - 1);
      if (targetIdx >= kept.length && targetIdx !== -1) {
        kept.push(entries[targetIdx]);
      } else {
        kept.push(entries[MAX_SIBLINGS_PER_DIR - 1]);
      }
      kept.sort((a, b) => {
        if (a.isDir !== b.isDir) {
          return a.isDir ? -1 : 1;
        }
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });
      entries = kept;
    }

    const nodes: FileTreeNode[] = [];
    for (const entry of entries) {
      const childRelSegments = [...currentRelSegments, entry.name];
      const childPosix = childRelSegments.join('/');
      const node: FileTreeNode = {
        id: `tree-node:${childPosix}`,
        name: entry.name,
        path: childPosix,
        type: entry.isDir ? 'folder' : 'file',
      };

      if (entry.isDir && entry.name === targetSegment && isTargetFolder) {
        node.children = await readLevel(childRelSegments, depth + 1);
      } else if (entry.isDir) {
        node.children = [];
      }
      nodes.push(node);
    }

    return nodes;
  }

  return readLevel([], 0);
}

/**
 * Flatten files from the pruned tree to populate Ctrl+P Quick Open candidates.
 */
export function collectQuickOpenCandidates(
  tree: FileTreeNode[],
  targetFilePath: string
): QuickOpenCandidate[] {
  const candidates: QuickOpenCandidate[] = [];
  const seen = new Set<string>();

  function walk(nodes: FileTreeNode[]): void {
    for (const node of nodes) {
      if (node.type === 'file') {
        if (!seen.has(node.path)) {
          seen.add(node.path);
          const dir = path.posix.dirname(node.path);
          candidates.push({
            name: node.name,
            path: node.path,
            dir: dir === '.' ? '' : dir,
            replayId: `quick-open-item:${node.path}`,
          });
        }
      } else if (node.children) {
        walk(node.children);
      }
    }
  }

  walk(tree);

  const normalizedTarget = normalizePosixPath(targetFilePath);
  if (!seen.has(normalizedTarget)) {
    const dir = path.posix.dirname(normalizedTarget);
    candidates.unshift({
      name: path.posix.basename(normalizedTarget),
      path: normalizedTarget,
      dir: dir === '.' ? '' : dir,
      replayId: `quick-open-item:${normalizedTarget}`,
    });
  }

  return candidates;
}

/**
 * Parse a standard git unified diff (`git diff -U3`) into contiguous edit blocks.
 */
export function parseUnifiedDiff(unifiedDiff: string): DiffEditBlock[] {
  const lines = normalizeLineEndings(unifiedDiff).split('\n');
  const blocks: DiffEditBlock[] = [];

  let inHunk = false;
  let oldLine = 0; // 0-based cursor in before document
  let newLine = 0; // 0-based cursor in after document
  let currentBlock: DiffEditBlock | null = null;

  const flushBlock = () => {
    if (currentBlock && (currentBlock.deletedLines.length > 0 || currentBlock.addedLines.length > 0)) {
      blocks.push(currentBlock);
    }
    currentBlock = null;
  };

  for (const line of lines) {
    if (line.startsWith('@@ ')) {
      flushBlock();
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!match) {
        inHunk = false;
        continue;
      }
      const oldStart = Number.parseInt(match[1], 10);
      const oldCount = match[2] !== undefined ? Number.parseInt(match[2], 10) : 1;
      const newStart = Number.parseInt(match[3], 10);
      const newCount = match[4] !== undefined ? Number.parseInt(match[4], 10) : 1;

      // In unified diff, @@ -0,0 +1,N @@ means insert at index 0.
      // @@ -N,0 +M,K @@ means insert after old line N (so 0-based index is N).
      oldLine = oldCount === 0 ? oldStart : Math.max(0, oldStart - 1);
      newLine = newCount === 0 ? newStart : Math.max(0, newStart - 1);
      inHunk = true;
      continue;
    }

    if (!inHunk) {
      continue;
    }

    if (line.startsWith('diff --git ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
      flushBlock();
      inHunk = false;
      continue;
    }

    if (line.startsWith('\\ No newline at end of file')) {
      continue;
    }

    if (line.startsWith(' ')) {
      flushBlock();
      oldLine += 1;
      newLine += 1;
    } else if (line.startsWith('-')) {
      if (!currentBlock) {
        currentBlock = {
          oldStartLine: oldLine,
          newStartLine: newLine,
          deletedLines: [],
          addedLines: [],
        };
      }
      currentBlock.deletedLines.push(line.slice(1));
      oldLine += 1;
    } else if (line.startsWith('+')) {
      if (!currentBlock) {
        currentBlock = {
          oldStartLine: oldLine,
          newStartLine: newLine,
          deletedLines: [],
          addedLines: [],
        };
      }
      currentBlock.addedLines.push(line.slice(1));
      newLine += 1;
    }
  }

  flushBlock();
  return blocks;
}

/**
 * Fallback line-level LCS diff generator (used when comparing cached in-memory snapshots
 * without invoking `git diff` against disk).
 */
export function generateUnifiedDiffFromText(beforeText: string, afterText: string): string {
  const beforeClean = stripSingleTrailingNewline(beforeText);
  const afterClean = stripSingleTrailingNewline(afterText);
  const a = beforeClean === '' && beforeText === '' ? [] : beforeClean.split('\n');
  const b = afterClean === '' && afterText === '' ? [] : afterClean.split('\n');

  if (a.length === 0 && b.length === 0) {
    return '';
  }

  // Trim common prefix and suffix to keep LCS table compact
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length === 0 && midB.length === 0) {
    return '';
  }

  // Guard against huge quadratic DP tables; fall back to single replacement hunk
  if (midA.length * midB.length > 250_000) {
    const oldStart = midA.length === 0 ? prefix : prefix + 1;
    const newStart = midB.length === 0 ? prefix : prefix + 1;
    const header = `@@ -${oldStart},${midA.length} +${newStart},${midB.length} @@`;
    const body = [...midA.map((l) => `-${l}`), ...midB.map((l) => `+${l}`)];
    return [header, ...body].join('\n');
  }

  const m = midA.length;
  const n = midB.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (midA[i] === midB[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const ops: Array<{ kind: ' ' | '-' | '+'; text: string }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (midA[i] === midB[j]) {
      ops.push({ kind: ' ', text: midA[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: '-', text: midA[i] });
      i++;
    } else {
      ops.push({ kind: '+', text: midB[j] });
      j++;
    }
  }
  while (i < m) {
    ops.push({ kind: '-', text: midA[i++] });
  }
  while (j < n) {
    ops.push({ kind: '+', text: midB[j++] });
  }

  const oldStart = m === 0 ? prefix : prefix + 1;
  const newStart = n === 0 ? prefix : prefix + 1;
  const header = `@@ -${oldStart},${m} +${newStart},${n} @@`;
  return [header, ...ops.map((o) => `${o.kind}${o.text}`)].join('\n');
}

function extractFileIdentifiers(content: string): string[] {
  const matches = content.match(/\b[A-Za-z_$][A-Za-z0-9_$]{4,}\b/g) ?? [];
  const counts = new Map<string, number>();
  for (const token of matches) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([token]) => token)
    .slice(0, 40);
}

function guessSymbolKind(
  identifier: string,
  prevChar: string,
  nextChar: string
): SuggestItemKind {
  if (nextChar === '(') {
    return prevChar === '.' ? 'method' : 'function';
  }
  if (prevChar === '.') {
    return 'property';
  }
  if (/^[A-Z][A-Z0-9_]+$/.test(identifier)) {
    return 'constant';
  }
  if (/^[A-Z]/.test(identifier)) {
    return identifier.endsWith('Policy') || identifier.endsWith('Signal') || identifier.endsWith('Options')
      ? 'interface'
      : 'class';
  }
  return 'variable';
}

function buildSuggestItems(
  targetIdentifier: string,
  prevChar: string,
  nextChar: string,
  fileIdentifiers: string[],
  prefix: string
): SuggestItem[] {
  const kind = guessSymbolKind(targetIdentifier, prevChar, nextChar);
  const detailMap: Record<SuggestItemKind, string> = {
    function: '(...) => any',
    method: '(method)',
    variable: 'const',
    property: '(property)',
    class: 'class',
    interface: 'interface',
    keyword: 'keyword',
    constant: 'const',
  };

  const items: SuggestItem[] = [
    {
      label: targetIdentifier,
      kind,
      detail: detailMap[kind],
    },
  ];
  const seen = new Set<string>([targetIdentifier]);
  const lowerPrefix = prefix.toLowerCase();

  // Prefer symbols from the same file that share the prefix or start similarly
  for (const sym of fileIdentifiers) {
    if (seen.has(sym) || items.length >= 5) {
      continue;
    }
    if (sym.toLowerCase().startsWith(lowerPrefix.slice(0, 2))) {
      seen.add(sym);
      items.push({
        label: sym,
        kind: guessSymbolKind(sym, prevChar, ''),
        detail: detailMap[guessSymbolKind(sym, prevChar, '')],
      });
    }
  }

  for (const poolItem of COMMON_SUGGEST_POOL) {
    if (seen.has(poolItem.label) || items.length >= 5) {
      continue;
    }
    if (poolItem.label.toLowerCase().startsWith(lowerPrefix[0] ?? '')) {
      seen.add(poolItem.label);
      items.push({ ...poolItem });
    }
  }

  for (const poolItem of COMMON_SUGGEST_POOL) {
    if (seen.has(poolItem.label) || items.length >= 4) {
      break;
    }
    if (!seen.has(poolItem.label)) {
      seen.add(poolItem.label);
      items.push({ ...poolItem });
    }
  }

  return items;
}

function getAdjacentTypoChar(char: string, rand: () => number): string | null {
  const lower = char.toLowerCase();
  const neighbors = QWERTY_NEIGHBORS[lower];
  if (!neighbors || neighbors.length === 0) {
    return null;
  }
  const picked = neighbors[Math.floor(rand() * neighbors.length)];
  return char === char.toUpperCase() && char !== lower ? picked.toUpperCase() : picked;
}

function randomInt(min: number, max: number, rand: () => number): number {
  return Math.floor(rand() * (max - min + 1)) + min;
}

interface CompileTypingContext {
  actions: ReplayAction[];
  rand: () => number;
  fileIdentifiers: string[];
  suggestCooldownChars: number;
  totalTypedChars: number;
  fastModeThreshold: number;
}

function isInstantClosingChar(ch: string, nextCh: string): boolean {
  if (ch === ')' || ch === ']' || ch === '}') {
    return true;
  }
  if (ch === ';' && (nextCh === '' || nextCh === '\n')) {
    return true;
  }
  return false;
}

const SKIP_SUGGEST_WORDS = new Set([
  'function',
  'interface',
  'readonly',
  'continue',
  'debugger',
  'instanceof',
  'implements',
  'protected',
  'namespace',
  'abstract',
  'constructor',
]);

function emitHumanTypedLine(line: string, ctx: CompileTypingContext): void {
  const fastMode = ctx.totalTypedChars > ctx.fastModeThreshold;

  // Instant leading indentation (just like IDE auto-indent)
  const indentMatch = /^([ \t]+)/.exec(line);
  let index = 0;
  if (indentMatch) {
    ctx.actions.push({
      type: 'TYPE_CODE',
      text: indentMatch[1],
      delayMs: 0,
      instant: true,
    });
    index = indentMatch[1].length;
  }

  if (fastMode) {
    const remaining = line.slice(index);
    if (remaining.length > 0) {
      // Chunk large overflow lines to keep replay engaging instead of excessively long
      const chunkSize = 8;
      for (let i = 0; i < remaining.length; i += chunkSize) {
        const chunk = remaining.slice(i, i + chunkSize);
        ctx.actions.push({
          type: 'TYPE_CODE',
          text: chunk,
          delayMs: 18,
        });
        ctx.totalTypedChars += chunk.length;
      }
    }
    return;
  }

  const trimmed = line.slice(index);
  const isCommentLine =
    trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');

  let activeQuote: string | null = null;

  while (index < line.length) {
    const rest = line.slice(index);
    const prevChar = index > 0 ? line[index - 1] : '';
    const isWordBoundaryStart = index === 0 || !/[A-Za-z0-9_$]/.test(prevChar);

    // Check for long identifier at a real word boundary (outside strings & comments)
    if (!isCommentLine && !activeQuote && isWordBoundaryStart && ctx.suggestCooldownChars <= 0) {
      const idMatch = /^[A-Za-z_$][A-Za-z0-9_$]{6,}/.exec(rest);
      if (idMatch && !SKIP_SUGGEST_WORDS.has(idMatch[0])) {
        const identifier = idMatch[0];
        const nextCharAfterId = line[index + identifier.length] ?? '';
        const initialPrefixLen = 2;
        const totalPrefixLen = Math.min(5, Math.max(4, Math.floor(identifier.length * 0.38)));
        const initialPrefix = identifier.slice(0, initialPrefixLen);
        const liveFilterChars = identifier.slice(initialPrefixLen, totalPrefixLen);
        const suffix = identifier.slice(totalPrefixLen);

        // 1. Type initial 2 characters to invoke IntelliSense
        for (let k = 0; k < initialPrefix.length; k++) {
          ctx.actions.push({
            type: 'TYPE_CODE',
            text: initialPrefix[k],
            delayMs: randomInt(45, 95, ctx.rand),
          });
          ctx.totalTypedChars += 1;
        }

        // 2. Pop up IntelliSense widget with matching candidates
        const suggestItems = buildSuggestItems(
          identifier,
          prevChar,
          nextCharAfterId,
          ctx.fileIdentifiers,
          initialPrefix
        );
        ctx.actions.push({
          type: 'SHOW_SUGGEST',
          prefix: initialPrefix,
          items: suggestItems,
          selectedIndex: 0,
        });

        // 3. Keep typing 2-3 chars while IntelliSense stays open & dynamically narrows highlight
        for (let k = 0; k < liveFilterChars.length; k++) {
          ctx.actions.push({
            type: 'TYPE_CODE',
            text: liveFilterChars[k],
            delayMs: randomInt(75, 115, ctx.rand),
          });
          ctx.totalTypedChars += 1;
        }

        // 4. Pause cleanly so the viewer clearly sees the selected suggestion, then accept
        ctx.actions.push({
          type: 'WAIT',
          durationMs: 320,
        });
        ctx.actions.push({
          type: 'ACCEPT_SUGGEST',
          insertText: suffix,
        });

        ctx.totalTypedChars += suffix.length;
        ctx.suggestCooldownChars = 54;
        index += identifier.length;
        continue;
      }
    }

    const ch = line[index];
    const nextCh = line[index + 1] ?? '';

    // Track basic string quote state (ignoring escaped quotes)
    if ((ch === "'" || ch === '"' || ch === '`') && prevChar !== '\\') {
      if (activeQuote === null) {
        activeQuote = ch;
      } else if (activeQuote === ch) {
        activeQuote = null;
      }
    }

    if (isInstantClosingChar(ch, nextCh)) {
      ctx.actions.push({
        type: 'TYPE_CODE',
        text: ch,
        delayMs: 0,
        instant: true,
      });
      ctx.totalTypedChars += 1;
      ctx.suggestCooldownChars = Math.max(0, ctx.suggestCooldownChars - 1);
      index += 1;
      continue;
    }

    // ~5% probability of pressing an adjacent QWERTY key, pausing 150ms, Backspace, retype
    if (/[a-zA-Z]/.test(ch) && ctx.rand() < 0.05) {
      const wrongChar = getAdjacentTypoChar(ch, ctx.rand);
      if (wrongChar) {
        ctx.actions.push({
          type: 'TYPE_CODE',
          text: wrongChar,
          delayMs: randomInt(45, 95, ctx.rand),
        });
        ctx.actions.push({
          type: 'WAIT',
          durationMs: 150,
        });
        ctx.actions.push({
          type: 'BACKSPACE',
          count: 1,
          delayMs: 55,
        });
        ctx.actions.push({
          type: 'WAIT',
          durationMs: 45,
        });
      }
    }

    const delayMs = ch === ' ' ? randomInt(35, 70, ctx.rand) : randomInt(35, 110, ctx.rand);
    ctx.actions.push({
      type: 'TYPE_CODE',
      text: ch,
      delayMs,
    });
    ctx.totalTypedChars += 1;
    ctx.suggestCooldownChars = Math.max(0, ctx.suggestCooldownChars - 1);
    index += 1;
  }
}

/**
 * Compile a Git Diff + workspace snapshot into a structured ReplayScript.
 */
export async function compileReplayScript(input: DiffInput): Promise<ReplayScript> {
  const targetFilePath = normalizePosixPath(input.targetFilePath);
  const seed =
    input.seed ??
    Array.from(targetFilePath + input.afterContent.slice(0, 64)).reduce(
      (acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0,
      2026
    );
  const rand = createSeededRandom(seed);

  const beforeNormalized = stripSingleTrailingNewline(input.beforeContent);
  const afterNormalized = stripSingleTrailingNewline(input.afterContent);
  const isBeforeEmpty = input.beforeContent.length === 0;

  let diffText = input.unifiedDiff;
  if (!diffText.trim() && beforeNormalized !== afterNormalized) {
    diffText = generateUnifiedDiffFromText(input.beforeContent, input.afterContent);
  }

  const editBlocks = parseUnifiedDiff(diffText);

  const fileTree =
    input.fileTree ??
    (input.workspaceRoot
      ? await buildPrunedFileTree(input.workspaceRoot, targetFilePath)
      : buildSyntheticTreeForPath(targetFilePath));

  const quickOpenCandidates = collectQuickOpenCandidates(fileTree, targetFilePath);

  const resolvedNavMode: ResolvedNavigationMode =
    input.navigationMode === 'sidebar' || input.navigationMode === 'quickOpen'
      ? input.navigationMode
      : rand() < 0.5
        ? 'sidebar'
        : 'quickOpen';

  const actions: ReplayAction[] = [];

  // Phase 1: Human file discovery (either Sidebar folder traversal or Ctrl+P Quick Open)
  actions.push({ type: 'WAIT', durationMs: 320 });

  if (resolvedNavMode === 'quickOpen') {
    const fileName = path.posix.basename(targetFilePath);
    const searchQuery =
      fileName.length > 14 ? fileName.slice(0, Math.min(12, fileName.length)) : fileName;

    actions.push({ type: 'OPEN_QUICK_SEARCH' });
    actions.push({ type: 'WAIT', durationMs: 260 });
    actions.push({
      type: 'TYPE_SEARCH',
      text: searchQuery,
      targetFilePath,
      charDelayMs: 68,
    });
    actions.push({ type: 'WAIT', durationMs: 320 });
    actions.push({
      type: 'MOVE_CURSOR',
      targetReplayId: `quick-open-item:${targetFilePath}`,
      durationMs: 380,
    });
    actions.push({ type: 'WAIT', durationMs: 110 });
    actions.push({
      type: 'CLICK',
      targetReplayId: `quick-open-item:${targetFilePath}`,
    });
    actions.push({
      type: 'OPEN_FILE',
      filePath: targetFilePath,
      targetReplayId: `quick-open-item:${targetFilePath}`,
    });
  } else {
    const segments = targetFilePath.split('/').filter(Boolean);
    const folderSegments = segments.slice(0, -1);

    for (let i = 0; i < folderSegments.length; i++) {
      const folderPath = folderSegments.slice(0, i + 1).join('/');
      const replayId = `tree-node:${folderPath}`;
      actions.push({
        type: 'MOVE_CURSOR',
        targetReplayId: replayId,
        durationMs: i === 0 ? 460 : 320,
      });
      actions.push({ type: 'WAIT', durationMs: 110 });
      actions.push({ type: 'CLICK', targetReplayId: replayId });
      actions.push({ type: 'EXPAND_FOLDER', path: folderPath, targetReplayId: replayId });
      actions.push({ type: 'WAIT', durationMs: 260 });
    }

    const fileReplayId = `tree-node:${targetFilePath}`;
    actions.push({
      type: 'MOVE_CURSOR',
      targetReplayId: fileReplayId,
      durationMs: 340,
    });
    actions.push({ type: 'WAIT', durationMs: 120 });
    actions.push({ type: 'CLICK', targetReplayId: fileReplayId });
    actions.push({
      type: 'OPEN_FILE',
      filePath: targetFilePath,
      targetReplayId: fileReplayId,
    });
  }

  // Park virtual mouse smoothly inside editor area
  actions.push({ type: 'WAIT', durationMs: 260 });
  actions.push({
    type: 'MOVE_CURSOR',
    targetReplayId: 'editor-canvas',
    durationMs: 420,
    offsetX: 160,
    offsetY: 110,
  });

  // Phase 2: Simulate evolving line buffer to emit exact edit actions
  const simulatedLines = isBeforeEmpty ? [''] : beforeNormalized.split('\n');
  let bufferWasEmpty = isBeforeEmpty;
  let cumulativeDelta = 0;

  const fileIdentifiers = extractFileIdentifiers(`${beforeNormalized}\n${afterNormalized}`);
  const typingCtx: CompileTypingContext = {
    actions,
    rand,
    fileIdentifiers,
    suggestCooldownChars: 0,
    totalTypedChars: 0,
    fastModeThreshold: 1400,
  };

  const changedLineRanges: LineRange[] = [];

  for (const block of editBlocks) {
    const currentStartLine = Math.max(0, block.oldStartLine + cumulativeDelta);
    const hasDeletes = block.deletedLines.length > 0;
    const hasAdds = block.addedLines.length > 0;

    // Record range in final document for landing highlight on exit
    if (hasAdds) {
      changedLineRanges.push({
        startLine: block.newStartLine,
        endLine: block.newStartLine + block.addedLines.length - 1,
      });
    } else if (hasDeletes) {
      const clamped = Math.max(0, block.newStartLine);
      changedLineRanges.push({ startLine: clamped, endLine: clamped });
    }

    actions.push({
      type: 'SCROLL_TO_LINE',
      line: currentStartLine,
      durationMs: 460,
    });
    actions.push({ type: 'WAIT', durationMs: 240 });

    if (hasDeletes && hasAdds) {
      // Replace lines: delete existing block keeping 1 fresh blank line, then type addedLines
      actions.push({
        type: 'DELETE_LINES',
        startLine: currentStartLine,
        count: block.deletedLines.length,
        keepBlankLine: true,
        highlightDurationMs: 320,
      });
      simulatedLines.splice(currentStartLine, block.deletedLines.length, '');
      bufferWasEmpty = false;

      actions.push({ type: 'WAIT', durationMs: 180 });
      actions.push({ type: 'SET_CURSOR_POS', line: currentStartLine, col: 0 });

      emitAddedLinesIntoCurrentBlankLine(block.addedLines, currentStartLine, simulatedLines, typingCtx);
    } else if (hasDeletes && !hasAdds) {
      // Pure deletion
      actions.push({
        type: 'DELETE_LINES',
        startLine: currentStartLine,
        count: block.deletedLines.length,
        keepBlankLine: false,
        highlightDurationMs: 340,
      });
      simulatedLines.splice(currentStartLine, block.deletedLines.length);
      if (simulatedLines.length === 0) {
        simulatedLines.push('');
        bufferWasEmpty = true;
      }
      actions.push({ type: 'WAIT', durationMs: 220 });
    } else if (!hasDeletes && hasAdds) {
      // Pure insertion
      if (bufferWasEmpty && currentStartLine === 0 && simulatedLines.length === 1 && simulatedLines[0] === '') {
        bufferWasEmpty = false;
        actions.push({ type: 'SET_CURSOR_POS', line: 0, col: 0 });
        emitAddedLinesIntoCurrentBlankLine(block.addedLines, 0, simulatedLines, typingCtx);
      } else if (currentStartLine === 0) {
        // Insert at top of non-empty file: open a line above line 0
        actions.push({ type: 'SET_CURSOR_POS', line: 0, col: 0 });
        actions.push({ type: 'TYPE_CODE', text: '\n', delayMs: 0, instant: true });
        simulatedLines.splice(0, 0, '');
        actions.push({ type: 'SET_CURSOR_POS', line: 0, col: 0 });
        emitAddedLinesIntoCurrentBlankLine(block.addedLines, 0, simulatedLines, typingCtx);
      } else {
        // Natural human insertion: jump to end of previous line, press Enter, then type
        const prevLineIdx = Math.min(currentStartLine - 1, simulatedLines.length - 1);
        const prevLineLen = simulatedLines[prevLineIdx]?.length ?? 0;
        actions.push({ type: 'SET_CURSOR_POS', line: prevLineIdx, col: prevLineLen });
        actions.push({ type: 'TYPE_CODE', text: '\n', delayMs: 0, instant: true });
        simulatedLines.splice(prevLineIdx + 1, 0, '');
        emitAddedLinesIntoCurrentBlankLine(
          block.addedLines,
          prevLineIdx + 1,
          simulatedLines,
          typingCtx
        );
      }
    }

    cumulativeDelta += block.addedLines.length - block.deletedLines.length;
    actions.push({ type: 'WAIT', durationMs: 260 });
  }

  actions.push({ type: 'WAIT', durationMs: 850 });

  const targetLine = editBlocks.length > 0 ? editBlocks[0].newStartLine : 0;

  return {
    id: `replay-${Date.now()}-${Math.floor(rand() * 10000)}`,
    workspaceName: input.workspaceName,
    workspaceRoot: input.workspaceRoot,
    isDemo: input.isDemo,
    fileTree,
    quickOpenCandidates,
    beforeContent: beforeNormalized,
    afterContent: afterNormalized,
    targetFilePath,
    language: detectLanguage(targetFilePath),
    targetLine,
    changedLineRanges:
      changedLineRanges.length > 0
        ? changedLineRanges
        : [{ startLine: targetLine, endLine: targetLine }],
    navigationMode: resolvedNavMode,
    actions,
  };
}

function emitAddedLinesIntoCurrentBlankLine(
  addedLines: string[],
  startLine: number,
  simulatedLines: string[],
  ctx: CompileTypingContext
): void {
  for (let i = 0; i < addedLines.length; i++) {
    const lineText = addedLines[i];
    if (i > 0) {
      // Instant newline when moving to next added line
      ctx.actions.push({ type: 'TYPE_CODE', text: '\n', delayMs: 0, instant: true });
      simulatedLines.splice(startLine + i, 0, '');
    }
    emitHumanTypedLine(lineText, ctx);
    simulatedLines[startLine + i] = lineText;
  }
}

function buildSyntheticTreeForPath(targetFilePath: string): FileTreeNode[] {
  const segments = targetFilePath.split('/').filter(Boolean);
  let children: FileTreeNode[] = [];
  for (let i = segments.length - 1; i >= 0; i--) {
    const currentPath = segments.slice(0, i + 1).join('/');
    const isFile = i === segments.length - 1;
    const node: FileTreeNode = {
      id: `tree-node:${currentPath}`,
      name: segments[i],
      path: currentPath,
      type: isFile ? 'file' : 'folder',
      children: isFile ? undefined : children,
    };
    children = [node];
  }
  return children;
}

/**
 * Create a realistic built-in TypeScript Diff Demo script for F5 verification
 * without requiring any workspace Git edits.
 */
export async function createDemoReplayScript(
  navigationMode: NavigationMode = 'random',
  seed?: number
): Promise<ReplayScript> {
  const targetFilePath = 'src/services/retryExecutor.ts';

  const beforeContent = [
    `import { Logger } from '../utils/logger';`,
    ``,
    `export interface RetryPolicy {`,
    `  maxAttempts: number;`,
    `  baseDelayMs: number;`,
    `}`,
    ``,
    `export class RetryExecutor {`,
    `  constructor(`,
    `    private readonly policy: RetryPolicy,`,
    `    private readonly logger: Logger`,
    `  ) {}`,
    ``,
    `  async run<T>(taskName: string, operation: () => Promise<T>): Promise<T> {`,
    `    let lastError: unknown;`,
    ``,
    `    for (let attempt = 1; attempt <= this.policy.maxAttempts; attempt++) {`,
    `      try {`,
    `        return await operation();`,
    `      } catch (error) {`,
    `        lastError = error;`,
    `        this.logger.warn(\`[\${taskName}] attempt \${attempt} failed\`);`,
    `        await this.sleep(this.policy.baseDelayMs);`,
    `      }`,
    `    }`,
    ``,
    `    throw lastError;`,
    `  }`,
    ``,
    `  private sleep(durationMs: number): Promise<void> {`,
    `    return new Promise((resolve) => setTimeout(resolve, durationMs));`,
    `  }`,
    `}`,
  ].join('\n');

  const afterContent = [
    `import { Logger } from '../utils/logger';`,
    ``,
    `export interface RetryPolicy {`,
    `  maxAttempts: number;`,
    `  baseDelayMs: number;`,
    `  maxDelayMs: number;`,
    `  jitterRatio?: number;`,
    `}`,
    ``,
    `export class RetryExecutor {`,
    `  constructor(`,
    `    private readonly policy: RetryPolicy,`,
    `    private readonly logger: Logger`,
    `  ) {}`,
    ``,
    `  async run<T>(taskName: string, operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {`,
    `    let lastError: unknown;`,
    ``,
    `    for (let attempt = 1; attempt <= this.policy.maxAttempts; attempt++) {`,
    `      if (signal?.aborted) {`,
    `        throw new Error(\`[\${taskName}] cancelled before attempt \${attempt}\`);`,
    `      }`,
    `      try {`,
    `        return await operation();`,
    `      } catch (error) {`,
    `        lastError = error;`,
    `        const backoffDelayMs = this.calculateBackoffDelay(attempt);`,
    `        this.logger.warn(\`[\${taskName}] attempt \${attempt} failed, retry in \${backoffDelayMs}ms\`);`,
    `        await this.sleep(backoffDelayMs);`,
    `      }`,
    `    }`,
    ``,
    `    throw lastError;`,
    `  }`,
    ``,
    `  private calculateBackoffDelay(attempt: number): number {`,
    `    const exponentialDelay = this.policy.baseDelayMs * Math.pow(2, attempt - 1);`,
    `    const boundedDelay = Math.min(exponentialDelay, this.policy.maxDelayMs);`,
    `    const jitterFactor = 1 + (Math.random() - 0.5) * (this.policy.jitterRatio ?? 0.2);`,
    `    return Math.round(boundedDelay * jitterFactor);`,
    `  }`,
    ``,
    `  private sleep(durationMs: number): Promise<void> {`,
    `    return new Promise((resolve) => setTimeout(resolve, durationMs));`,
    `  }`,
    `}`,
  ].join('\n');

  const demoTree: FileTreeNode[] = [
    {
      id: 'tree-node:src',
      name: 'src',
      path: 'src',
      type: 'folder',
      children: [
        {
          id: 'tree-node:src/core',
          name: 'core',
          path: 'src/core',
          type: 'folder',
          children: [],
        },
        {
          id: 'tree-node:src/services',
          name: 'services',
          path: 'src/services',
          type: 'folder',
          children: [
            {
              id: 'tree-node:src/services/authGateway.ts',
              name: 'authGateway.ts',
              path: 'src/services/authGateway.ts',
              type: 'file',
            },
            {
              id: 'tree-node:src/services/cacheStore.ts',
              name: 'cacheStore.ts',
              path: 'src/services/cacheStore.ts',
              type: 'file',
            },
            {
              id: 'tree-node:src/services/retryExecutor.ts',
              name: 'retryExecutor.ts',
              path: 'src/services/retryExecutor.ts',
              type: 'file',
            },
            {
              id: 'tree-node:src/services/telemetryClient.ts',
              name: 'telemetryClient.ts',
              path: 'src/services/telemetryClient.ts',
              type: 'file',
            },
          ],
        },
        {
          id: 'tree-node:src/utils',
          name: 'utils',
          path: 'src/utils',
          type: 'folder',
          children: [
            {
              id: 'tree-node:src/utils/logger.ts',
              name: 'logger.ts',
              path: 'src/utils/logger.ts',
              type: 'file',
            },
          ],
        },
        {
          id: 'tree-node:src/index.ts',
          name: 'index.ts',
          path: 'src/index.ts',
          type: 'file',
        },
      ],
    },
    {
      id: 'tree-node:tests',
      name: 'tests',
      path: 'tests',
      type: 'folder',
      children: [],
    },
    {
      id: 'tree-node:package.json',
      name: 'package.json',
      path: 'package.json',
      type: 'file',
    },
    {
      id: 'tree-node:tsconfig.json',
      name: 'tsconfig.json',
      path: 'tsconfig.json',
      type: 'file',
    },
    {
      id: 'tree-node:README.md',
      name: 'README.md',
      path: 'README.md',
      type: 'file',
    },
  ];

  const unifiedDiff = generateUnifiedDiffFromText(beforeContent, afterContent);

  return compileReplayScript({
    workspaceName: 'ACORN-CLOUD-SDK',
    targetFilePath,
    beforeContent,
    afterContent,
    unifiedDiff,
    navigationMode,
    fileTree: demoTree,
    isDemo: true,
    seed: seed ?? 4242,
  });
}
