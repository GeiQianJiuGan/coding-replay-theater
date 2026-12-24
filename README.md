# Coding Replay Theater（代码手感回放剧场）

一个面向 AI 编程时代的 VS Code 插件：监听工作区 Git 变更，以**全仿真、只读的“剧场模式”动画**，将枯燥的 Git Diff 还原为人类程序员亲自找文件、滚动定位、带 IntelliSense 代码联想与自然节拍逐字敲代码的沉浸式视觉体验。

> **安全红线**：本插件**绝不修改工作区的任何真实文件**。所有动画回放均基于 `HEAD` 或内存缓存快照在 Webview 内存中演算。

---

## 核心特性

- **Git 变更监听与防抖队列**
  - 优先接入 VS Code 内置 `vscode.git` 扩展 API，结合只读 `git show HEAD:<path>` 与 `git diff HEAD -U3` 精确提取变更前后快照与 Unified Diff（非 Git 目录自动启用只读内存快照兜底）。
  - 内置防抖与多文件队列合并（默认 `1500ms`），避免 AI 连续写入多文件时频繁打断。
  - 默认开启防抖结束后自动播放（`codingReplay.autoPlay: true`），同时保护启动期已有未提交变更不抢占屏幕，并支持底部状态栏 `🎬 Replay: N 个文件变更` 手动点播。
- **Diff → 人类编码剧本编译器（Script Compiler）**
  - 自动构建精简工作区目录树（仅包含目标路径及其同级兄弟节点，避免全盘扫描大仓库）。
  - 支持两种仿真寻路模式：**点击侧边栏逐级展开文件夹** 与 **高仿 `Ctrl+P` 快速搜索框**。
  - 内置“人味儿”编码节奏：35~110ms 随机击键间隔、缩进/换行/闭合符号瞬时补全、长标识符实时筛选型 IntelliSense 联想框（含 `Tab ↵` 补全确认）、约 5% 概率相邻键位误触与 `Backspace` 重打。
- **一体化主题无缝剧场**
  - 自动收起原生侧边栏与底部面板，打开单页全宽 Webview，所有配色与字体均绑定 VS Code 内置 CSS 变量，自适应深色/浅色主题。
  - 顶层透明遮罩拦截误操作，**双击任意位置或按 `Esc`** 即可立即通过 `AbortController` 零残留中断，自动恢复原生侧边栏、打开最新真实文件并对变更行展示 1.5 秒落地高亮。
- **内置一键演示模式**
  - 提供 `Coding Replay: Play Demo` 命令，内置真实 TypeScript Diff 剧本，按 `F5` 调试时无需改 Git 即可直接观看完整动画。

---

## 目录结构

```text
coding-replay-theater/
├── package.json              # 插件清单、命令、配置项与构建脚本
├── tsconfig.json
├── esbuild.mjs               # Extension 端打包脚本
├── src/
│   ├── extension.ts          # 入口：注册命令、状态栏、Git 监听与日志通道
│   ├── gitWatcher.ts         # Git 变更监听、防抖队列与 Diff 提取
│   ├── scriptCompiler.ts     # Git Diff -> ReplayScript 动作剧本编译器
│   ├── replayManager.ts      # 剧场生命周期、侧边栏收放、退出落地高亮
│   └── types/
│       └── protocol.ts       # Extension 与 Webview 共享的 TS 协议类型
├── webview-ui/               # 独立 Vite + Vue 3 前端工程
│   ├── package.json
│   ├── vite.config.ts        # 构建输出至 ../media/webview
│   └── src/
│       ├── App.vue
│       ├── components/       # FakeSidebar / FakeQuickOpen / FakeEditor / FakeSuggestPopup / VirtualCursor
│       └── engine/           # player.ts (AbortController 播放器) & highlighter.ts
└── scripts/
    └── verify-compiler.mjs   # Diff 编译器与真实 git diff 自动化验证脚本
```

---

## 本地开发与调试

```bash
# 1. 安装 Extension 与 Webview 依赖
npm run install:all

# 2. 类型检查与全量构建
npm run typecheck
npm run build

# 3. 运行 Diff 编译器校验测试
npm run test:compiler
```

在 VS Code 中打开本项目根目录后直接按 **`F5`** 启动 Extension Development Host：
1. 按 `Ctrl+Shift+P` 执行 **`Coding Replay: Play Demo`** 体验完整回放剧场。
2. 或在调试窗口内修改并保存任意文件，等待 1.5 秒防抖后自动进入剧场回放（双击任意位置或按 `Esc` 跳过）。

---

## 配置项

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `codingReplay.autoPlay` | `true` | 防抖结束后是否自动启动剧场回放 |
| `codingReplay.debounceMs` | `1500` | Git 变更防抖合并间隔（毫秒） |
| `codingReplay.navigationMode` | `"random"` | 找文件动画方式：`random` / `sidebar` / `quickOpen` |
| `codingReplay.typingSpeed` | `1.0` | 回放动画速度倍率（`0.4` ~ `3.0`） |

---

## License

[MIT](./LICENSE)
