import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as esbuild from 'esbuild';

/**
 * Pure simulation of player.ts's buffer mutations to prove mathematically that
 * every compiled ReplayScript transforms beforeContent into exact afterContent.
 */
function simulateScriptBuffer(script) {
  let lines = script.beforeContent.length === 0 ? [''] : script.beforeContent.split('\n');
  let cursorLine = 0;
  let cursorCol = 0;

  const insertText = (text) => {
    if (lines.length === 0) {
      lines = [''];
    }
    let lineIdx = Math.min(Math.max(0, cursorLine), lines.length - 1);
    let col = Math.min(Math.max(0, cursorCol), lines[lineIdx].length);

    if (!text.includes('\n')) {
      const current = lines[lineIdx];
      lines[lineIdx] = current.slice(0, col) + text + current.slice(col);
      col += text.length;
    } else {
      const parts = text.split('\n');
      const current = lines[lineIdx];
      const before = current.slice(0, col);
      const after = current.slice(col);
      lines.splice(lineIdx, 1, before + parts[0], ...parts.slice(1, -1), parts[parts.length - 1] + after);
      lineIdx += parts.length - 1;
      col = parts[parts.length - 1].length;
    }

    cursorLine = lineIdx;
    cursorCol = col;
  };

  for (const action of script.actions) {
    switch (action.type) {
      case 'SET_CURSOR_POS':
        cursorLine = Math.min(Math.max(0, action.line), Math.max(0, lines.length - 1));
        cursorCol = Math.min(Math.max(0, action.col), lines[cursorLine]?.length ?? 0);
        break;
      case 'DELETE_LINES': {
        const start = Math.max(0, Math.min(action.startLine, lines.length - 1));
        if (action.keepBlankLine) {
          lines.splice(start, action.count, '');
        } else {
          lines.splice(start, action.count);
          if (lines.length === 0) {
            lines.push('');
          }
        }
        cursorLine = Math.min(start, lines.length - 1);
        cursorCol = 0;
        break;
      }
      case 'TYPE_CODE':
        insertText(action.text);
        break;
      case 'ACCEPT_SUGGEST':
        insertText(action.insertText);
        break;
      case 'BACKSPACE':
        for (let i = 0; i < Math.max(1, action.count); i++) {
          if (cursorCol > 0) {
            const cur = lines[cursorLine];
            lines[cursorLine] = cur.slice(0, cursorCol - 1) + cur.slice(cursorCol);
            cursorCol -= 1;
          } else if (cursorLine > 0) {
            const prevLen = lines[cursorLine - 1].length;
            lines[cursorLine - 1] += lines[cursorLine];
            lines.splice(cursorLine, 1);
            cursorLine -= 1;
            cursorCol = prevLen;
          }
        }
        break;
      default:
        break;
    }
  }

  return lines.join('\n');
}

function collectTreeReplayIds(nodes, out = new Set()) {
  for (const n of nodes) {
    out.add(n.id);
    if (n.children) {
      collectTreeReplayIds(n.children, out);
    }
  }
  return out;
}

async function main() {
  // Compile scriptCompiler.ts in memory with esbuild so we test the exact TypeScript source
  const built = await esbuild.build({
    entryPoints: ['src/scriptCompiler.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
  });

  const tempModulePath = path.join(os.tmpdir(), `crt-compiler-test-${Date.now()}.mjs`);
  fs.writeFileSync(tempModulePath, built.outputFiles[0].text, 'utf8');

  try {
    const compiler = await import(`file:///${tempModulePath.replace(/\\/g, '/')}`);

    // Test 1: Built-in Demo in Sidebar mode
    const demoSidebar = await compiler.createDemoReplayScript('sidebar', 4242);
    assert.equal(simulateScriptBuffer(demoSidebar), demoSidebar.afterContent, 'Demo sidebar buffer mismatch');
    const sidebarIds = collectTreeReplayIds(demoSidebar.fileTree);
    for (const action of demoSidebar.actions) {
      if (action.type === 'MOVE_CURSOR' && action.targetReplayId.startsWith('tree-node:')) {
        assert.ok(sidebarIds.has(action.targetReplayId), `Missing tree anchor ${action.targetReplayId}`);
      }
    }
    assert.ok(demoSidebar.actions.some((a) => a.type === 'SHOW_SUGGEST'), 'Demo should trigger IntelliSense');
    assert.ok(demoSidebar.actions.some((a) => a.type === 'ACCEPT_SUGGEST'), 'Demo should accept IntelliSense');
    assert.ok(demoSidebar.actions.some((a) => a.type === 'BACKSPACE'), 'Demo should include typo correction');
    assert.ok(demoSidebar.actions.some((a) => a.type === 'DELETE_LINES'), 'Demo should delete replaced lines');
    assert.ok(demoSidebar.actions.some((a) => a.type === 'EXPAND_FOLDER'), 'Sidebar mode should expand folders');

    // Test 2: Built-in Demo in Quick Open (Ctrl+P) mode
    const demoQuick = await compiler.createDemoReplayScript('quickOpen', 4243);
    assert.equal(simulateScriptBuffer(demoQuick), demoQuick.afterContent, 'Demo quickOpen buffer mismatch');
    assert.ok(demoQuick.actions.some((a) => a.type === 'OPEN_QUICK_SEARCH'), 'QuickOpen mode should open search');
    assert.ok(demoQuick.actions.some((a) => a.type === 'TYPE_SEARCH'), 'QuickOpen mode should type search query');

    // Test 3: Edge cases via synthetic unified diffs
    const edgeCases = [
      {
        name: 'Brand-new file from empty',
        before: '',
        after: 'export const greeting = "hello";\nexport const version = 1;\n',
      },
      {
        name: 'Insert at very top of file',
        before: 'const a = 1;\nconst b = 2;\n',
        after: 'import { foo } from "./foo";\n\nconst a = 1;\nconst b = 2;\n',
      },
      {
        name: 'Append at bottom of file',
        before: 'const a = 1;\nconst b = 2;\n',
        after: 'const a = 1;\nconst b = 2;\nexport const c = a + b;\n',
      },
      {
        name: 'Pure deletion in middle',
        before: 'line1\nremoveMe1\nremoveMe2\nline4\n',
        after: 'line1\nline4\n',
      },
      {
        name: 'Pure deletion of entire file',
        before: 'onlyLine\n',
        after: '',
      },
      {
        name: 'Multi-hunk mixed add/delete/replace with CRLF',
        before: 'a\r\nb\r\nc\r\nd\r\ne\r\nf\r\ng\r\nh\r\ni\r\nj\r\n',
        after: 'a0\r\na\r\nB_REPLACED\r\nB_EXTRA\r\nc\r\nd\r\ne\r\nf\r\nh\r\ni\r\nj\r\nk\r\n',
      },
    ];

    for (const tc of edgeCases) {
      const diff = compiler.generateUnifiedDiffFromText(tc.before, tc.after);
      const script = await compiler.compileReplayScript({
        workspaceName: 'TEST',
        targetFilePath: 'src/sample.ts',
        beforeContent: tc.before,
        afterContent: tc.after,
        unifiedDiff: diff,
        navigationMode: 'sidebar',
        seed: 999,
      });
      assert.equal(simulateScriptBuffer(script), script.afterContent, `Failed edge case: ${tc.name}`);
    }

    // Test 4: Real `git diff -U3` output inside isolated temp repo
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'crt-git-test-'));
    try {
      execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRepo });
      execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpRepo });

      const sampleDir = path.join(tmpRepo, 'src', 'utils');
      fs.mkdirSync(sampleDir, { recursive: true });
      const sampleFile = path.join(sampleDir, 'math.ts');

      const v1 = [
        'export function add(a: number, b: number): number {',
        '  return a + b;',
        '}',
        '',
        'export function sub(a: number, b: number): number {',
        '  return a - b;',
        '}',
        '',
        'export function mul(a: number, b: number): number {',
        '  return a * b;',
        '}',
        '',
      ].join('\n');

      fs.writeFileSync(sampleFile, v1, 'utf8');
      execFileSync('git', ['add', '.'], { cwd: tmpRepo });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

      const v2 = [
        'export function add(a: number, b: number): number {',
        '  return a + b;',
        '}',
        '',
        'export function clampNumber(value: number, minVal: number, maxVal: number): number {',
        '  return Math.min(maxVal, Math.max(minVal, value));',
        '}',
        '',
        'export function mul(a: number, b: number): number {',
        '  const productResult = a * b;',
        '  return productResult;',
        '}',
        '',
      ].join('\n');

      fs.writeFileSync(sampleFile, v2, 'utf8');
      const realGitDiff = execFileSync('git', ['diff', 'HEAD', '-U3', '--', 'src/utils/math.ts'], {
        cwd: tmpRepo,
        encoding: 'utf8',
      });
      const headContent = execFileSync('git', ['show', 'HEAD:src/utils/math.ts'], {
        cwd: tmpRepo,
        encoding: 'utf8',
      });

      const realScript = await compiler.compileReplayScript({
        workspaceName: 'TMP-REPO',
        workspaceRoot: tmpRepo,
        targetFilePath: 'src/utils/math.ts',
        beforeContent: headContent,
        afterContent: v2,
        unifiedDiff: realGitDiff,
        navigationMode: 'sidebar',
        seed: 777,
      });

      assert.equal(
        simulateScriptBuffer(realScript),
        realScript.afterContent,
        'Real git diff -U3 replay buffer mismatch'
      );
      const realTreeIds = collectTreeReplayIds(realScript.fileTree);
      assert.ok(realTreeIds.has('tree-node:src/utils/math.ts'), 'Pruned file tree should contain target file');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }

    console.log('ALL COMPILER & GIT DIFF VERIFICATION TESTS PASSED!');
  } finally {
    fs.rmSync(tempModulePath, { force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
