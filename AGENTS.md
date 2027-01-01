# AGENTS.md

Writer：本地优先的跨平台 Markdown 桌面写作工具（GPL-3.0，v0.3.x，活跃开发）。
前端 React 19 + TypeScript + Vite + Tailwind 4 + Zustand + TipTap 3；系统层 Tauri v2 + Rust。

## 常用命令

包管理器用 **pnpm**（`pnpm-lock.yaml` 为权威锁文件）。

```bash
pnpm dev          # Vite 开发服务（127.0.0.1:43173，先跑 prepare-dev-port）
pnpm build        # tsc -b && vite build
pnpm lint         # eslint .
pnpm test         # vitest run src
pnpm tauri        # Tauri CLI
pnpm uml:gen      # 从 src/ 重新生成 docs/generated/**
```

发版与版本号相关命令、打包脚本参数见 [`build/README.md`](./build/README.md)。

## 代码布局

| 路径 | 内容 |
| --- | --- |
| `src/app/` | 应用组装层（`App.tsx`、窗口 chrome、命令注册） |
| `src/domains/` | 领域实现：`editor`、`workspace`、`file`、`settings` |
| `src/services/` | 服务：autosave、error、filewatcher、images、markdown、notification、runtime、startup |
| `src/ui/` | 界面组件与侧栏等 |
| `src/state/`、`src/shared/`、`src/utils/`、`src/types/` | 状态切片、共享件、工具、类型 |
| `src-tauri/src/` | Rust 系统层：`fs.rs`、`workspace.rs`、`menu.rs`、`watcher.rs`、`security.rs`、`cli.rs` |
| `scripts/` | 构建与开发辅助脚本（含 `gen-uml.ts`、`perf/`） |

## 文档地图与权威顺序

文档集合的入口图在 [`docs/README.md`](./docs/README.md)。冲突时按下列顺序取舍，靠前的覆盖靠后的：

1. 源码与测试（`src/`、`src-tauri/`）
2. `docs/capability/*.md` 正文
3. `docs/capability/capability-index.md`（发现层）
4. `docs/generated/**`（`pnpm uml:gen` 产物，只反映静态结构）

改一个能力前，先在 `docs/capability/capability-index.md` 找到它，读该文档的 `check_on_change` 与
`shared_with`，改完同步该文档的 `last_verified`。

## 接手工作时的注意点

- 锁文件只有 `pnpm-lock.yaml`（CI 用 `pnpm install --frozen-lockfile`）；不要用 npm 生成新锁文件。
- `coverage/` 是测试产物，已列入 `.gitignore`，不要提交它。
- `src-tauri/src/` 下有 3 个 `.test.ts`（读取 Rust 源码做断言的轻量守卫测试），已由 `vitest.config.ts` 收集，`pnpm test` 会执行。
- `Dialog`、`Outline` 仍存在 `src/ui/components/**` 与 `src/shared/components/**` 两份平行目录（`ContextMenu` 已收口到 `src/shared/components/ContextMenu/`）；改动前先确认自己面对的是哪一份，不要只改一边。
- 文档整理与集合治理走 `docs-workflow` 与 `docs-governance`；单篇文档职责问题走 `document-purpose`。
