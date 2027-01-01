# 架构图自动生成体系

从源代码自动生成 PlantUML 架构图，帮助快速理解项目结构。

**零配置**：自动扫描 `src/` 目录，按目录结构划分模块。

---

## 快速使用

```bash
pnpm run uml:gen                          # 全量生成
pnpm run uml:gen -- --module domains/file # 只生成指定模块
```

---

## 目录结构

```
docs/generated/
└── auto/                    # 自动生成，随代码提交
    ├── domains/             # 领域模块
    ├── services/            # 服务层
    ├── shared/              # 共享组件
    ├── state/               # 状态管理
    ├── ui/                  # UI 组件
    ├── modules.puml         # 模块关系总图
    └── types.puml           # 类型关系图
```

本目录只有自动生成产物；设计意图与行为约束写在对应的 capability 文档里（见 [`docs/capability/`](../capability/README.md)）。

---

## 自动扫描规则

1. **模块划分**：`src/` 下的二级目录自动成为模块
   - `src/domains/file/` → `domains/file` 模块
   - `src/services/error/` → `services/error` 模块
   - `src/state/` → `state` 模块（无二级目录时用一级目录）

2. **排除文件**：自动排除测试文件和类型声明
   - `*.test.ts`、`*.test.tsx`
   - `*.d.ts`

3. **忽略关系**：自动忽略常见 React 类型
   - `React.FC`、`React.ReactNode` 等

---

## 查看图表

### 方式一：在线渲染

将 `.puml` 文件内容粘贴到 [PlantUML Online](https://www.plantuml.com/plantuml/uml)

### 方式二：IDE 插件

- VS Code: 安装 PlantUML 插件，直接预览

---

## 核心规则（AI 需要知道）

### 1. 节点标识符

格式：`{模块名}/{类名}`，例如 `domains/file/FileService`

### 2. 关系类型

- `<|--` 继承
- `<|..` 实现
- `-->` 依赖（属性类型、方法返回类型）

### 3. 更新时机

- 手动更新：`pnpm run uml:gen`，然后提交变更
- 建议：在完成重要功能或重构后重新生成

---

## 可选配置

如需自定义，创建 `uml-config.yaml`：

```yaml
# 排除特定文件
exclude:
  - src/legacy/.*

# 忽略的关系类型
ignore_relations:
  - SomeType

# 合并多个目录为一个模块
merge_modules:
  ui:
    - sidebar
    - chrome
    - statusbar
```

---

## FAQ

**Q: 图过时了怎么办？**
A: 运行 `pnpm run uml:gen` 重新生成，然后提交变更。

**Q: 某个模块没有生成？**
A: 该模块可能没有类或接口。脚本只提取类和接口。

**Q: 如何添加设计意图说明？**
A: 写在对应 capability 文档中，不要手改 `auto/` 下的生成产物（会被下次生成覆盖）。
