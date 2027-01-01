# docs 入口图

本目录只放**长期维护**的文档：项目当前生效的能力真相，以及由代码生成的结构图。
阶段性讨论、临时草稿、一次性调研不放这里。

## 里面有什么

| 路径 | 职责 | 谁维护 |
| --- | --- | --- |
| [`capability/`](./capability/README.md) | 单个能力的当前真相（行为、入口、影响面、校验点） | 改动对应能力的人，随代码同步 |
| [`capability/capability-index.md`](./capability/capability-index.md) | 发现层：一行一个能力，只用于"我该去哪篇" | 同上，新增/退役能力时同步 |
| [`generated/`](./generated/README.md) | 从 `src/` 自动生成的 PlantUML 结构图 | `pnpm run uml:gen`，不手改产物 |

## 按任务找入口

- **想知道某个功能现在怎么工作** → `capability/capability-index.md` 定位，再读对应文档的 `Quick Read` 与 `Capability Summary`
- **要改某个能力，想知道会牵连什么** → 对应文档的 `check_on_change` 与 `shared_with` 字段
- **想理解模块/依赖结构** → `generated/`，先读 `generated/README.md`
- **要发版或改版本号** → 仓库根 `build/README.md`
- **性能脚本** → `scripts/perf/README.md`

## 权威顺序

1. 源码与测试（`src/`、`src-tauri/`）——行为事实的最终依据
2. `docs/capability/*.md` 正文——经过核对的能力描述
3. `docs/capability/capability-index.md`——发现层，与正文冲突时以正文为准
4. `docs/generated/**`——生成产物，只反映静态结构，不表达设计意图

文档之间冲突时，靠前的一项覆盖靠后的一项；发现上层描述与代码不一致，应修文档，而不是另加一条新说法。

## 不在本目录的东西

- 历史与归档：由 Git 记录承担，本目录不设 `archive/`
- 人工标注的架构图：不存在独立的 overlay 目录，设计意图写进对应 capability 文档
