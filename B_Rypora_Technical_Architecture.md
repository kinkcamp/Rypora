# Rypora 技术架构设计方案

> 文档版本：v1.0  
> 项目代号：Rypora  
> 目标平台：macOS Apple Silicon（首发）  
> 技术状态：v0.1 核心已实现并通过构建与测试验证

---

## 1. 架构目标

Rypora 的架构目标不是让所有代码都写成 Rust，而是让 Rust 承担最适合由 Rust 完成的职责：文件系统、文档生命周期、后台任务、索引、缓存、导出编排、安全边界和性能敏感的数据处理。编辑器交互采用成熟的富文本编辑内核，以降低光标、选区、IME、撤销历史和复杂文档节点的实现风险。

### 1.1 关键原则

1. **Markdown 是用户数据的主要事实来源**：保存文件仍然是普通 `.md`，不以私有数据库替代。
2. **编辑模型与文件格式分离**：ProseMirror 文档模型是交互模型，不是最终持久化格式。
3. **Rust Core 不依赖 UI**：核心 Crate 可独立测试，未来可被 CLI 或其他 UI 复用。
4. **版本化 IPC**：前端与 Rust 后端通过明确的数据传输对象通信，不透传随意的内部结构。
5. **任务可取消、结果可过期**：搜索、渲染、导出、索引均有任务 ID 和文档版本号。
6. **数据安全优先**：保存原子化、未知语法保留、插件默认最小权限。
7. **性能由测量驱动**：先建立基准，再决定是否使用复杂的虚拟滚动或自研渲染内核。

---

## 2. 推荐技术栈

| 层级 | 选型 | 职责 | 说明 |
|---|---|---|---|
| 桌面容器 | Tauri 2 | 窗口、菜单、系统集成、权限 | 使用 macOS WKWebView，非纯 AppKit UI |
| 应用后端 | Rust | 文件、任务、索引、导出编排 | 独立 Cargo Workspace |
| 前端框架 | Svelte 5 + TypeScript | 应用壳层、面板、设置 | UI 逻辑不承载核心文件操作 |
| WYSIWYG | Milkdown / ProseMirror | 编辑器模型、光标、选区、撤销 | 先做 POC，重点测 Round-trip |
| 编辑器插件 | Milkdown plugins | 表格、快捷菜单、公式等 | 按需启用，避免无用模块进入首版 |
| Markdown 解析 | Comrak（Rust） | 静态解析、验证、索引、导出处理 | 不与前端 parser 默认为同一事实源 |
| 轻量扫描 | pulldown-cmark（可选） | 事件流扫描、快速分析 | 与 Comrak 不重复引入，POC 后择优 |
| 代码高亮 | 编辑器侧高亮 + syntect（按需） | 编辑视图与导出高亮 | 统一语言映射与主题定义 |
| 异步运行时 | Tokio | IO、后台任务、进程管理 | 避免把 CPU 密集任务阻塞在 async executor |
| 并行计算 | Rayon（按需） | 批量索引、批量转换 | 仅在基准证明有效时启用 |
| 文件监控 | notify | 工作区变更 | 需处理自身写入事件和事件合并 |
| 搜索 | nucleo / 自建索引 | 文件名及正文搜索 | POC 决定；初期可用 ripgrep 风格扫描 |
| 数据库 | SQLite（可选） | 工作区元数据、索引、历史索引 | 不存放唯一文档正文 |
| 导出 | HTML 渲染 + PDF 后端；Pandoc 外部适配 | PDF/HTML/图片/DOCX 等 | 外部工具必须检测版本和路径 |
| 数学与图表 | KaTeX/MathJax、Mermaid | 前端渲染 | 异步、懒加载、缓存 |

### 2.1 为什么选择 Tauri 2

- 桌面应用可使用 Rust 后端和系统 WebView。
- 适合 macOS 首发，Rust 核心可以保持跨平台。
- 前端编辑器生态成熟，有利于较快实现 WYSIWYG。
- Tauri command、event 和插件体系提供前后端通信基础。

限制：Tauri 的界面运行在 WebView 中，因此不能宣传为“纯原生 AppKit UI”。macOS 原生集成通过 Tauri 插件或专门的 Objective-C/Swift bridge 实现。必须在 POC 中检查菜单、输入法、窗口行为、拖放和无障碍体验。

### 2.2 为什么选择 Milkdown / ProseMirror

Typora 式体验的难点是富文本编辑，而不只是把 Markdown 渲染成 HTML。ProseMirror 提供文档模型、事务、选区和插件体系；Milkdown 在其上提供 Markdown 导向的编辑框架。

限制：Milkdown 是 TypeScript / JavaScript 编辑器框架，不是 Rust 编辑器；其 Markdown 转换管线与 Rust 端 Comrak 的语义可能存在差异。必须把它视为首选候选，而不是未验证的最终结论。

### 2.3 解析器职责边界

推荐采用两条受控管线：

- **交互管线**：Milkdown / Remark / ProseMirror 负责输入过程、编辑事务和编辑视图。
- **Rust 文档管线**：Comrak 负责 Rust 侧的静态解析、文档检查、索引、兼容性测试和导出数据处理。

二者通过统一 Markdown Feature Specification 和共享测试语料保持一致。不能假设两个 parser 对所有扩展语法都完全等价。

如果 POC 发现差异无法可靠控制，应调整方案：限制首版语法集、为差异语法保留原始片段，或考虑在一侧统一 parser；不得让保存时的 Rust parser 静默改写编辑器文件。

---

## 3. 系统总体架构

```mermaid
flowchart TB
    U[macOS User] --> APP[Tauri Desktop Shell]
    APP --> UI[Svelte UI]
    UI --> ED[Milkdown / ProseMirror Editor]
    UI <--> IPC[Versioned IPC DTO]
    IPC <--> CORE[Rust Application Core]
    CORE --> DOC[Document Service]
    CORE --> FS[File Service]
    CORE --> TASK[Task Scheduler]
    CORE --> IDX[Search / Workspace Index]
    CORE --> EXP[Export Orchestrator]
    DOC --> PARSE[Comrak Parser / Validator]
    FS --> OS[macOS File System]
    IDX --> DB[(SQLite Metadata Index)]
    EXP --> HTML[HTML Renderer]
    EXP --> PAN[Pandoc Adapter]
    ED --> MATH[Math Renderer]
    ED --> DIA[Mermaid Renderer]
```

### 3.1 架构分层

| 层 | 组件 | 规则 |
|---|---|---|
| Presentation | Svelte、Milkdown、CSS | 不直接任意访问文件系统 |
| IPC | DTO、command、event | 类型明确、带版本、校验参数 |
| Application | 文档服务、工作区服务、导出服务 | 编排用例，不包含 UI 代码 |
| Domain | 文档状态、路径、任务、格式规范 | 尽量不依赖第三方 UI 库 |
| Infrastructure | 文件系统、SQLite、进程、Keychain | 封装平台和外部依赖 |
| Rendering | Markdown、数学、图表、HTML/PDF | 异步任务、可缓存、可取消 |

---

## 4. Cargo Workspace 与目录结构

推荐结构：

```text
rypora/
├── Cargo.toml
├── Cargo.lock
├── package.json
├── pnpm-lock.yaml
├── README.md
├── LICENSE
├── apps/
│   └── desktop/
│       ├── src-tauri/
│       │   ├── Cargo.toml
│       │   ├── tauri.conf.json
│       │   ├── capabilities/
│       │   └── src/
│       │       ├── main.rs
│       │       ├── lib.rs
│       │       ├── commands/
│       │       ├── events/
│       │       └── state.rs
│       └── src/
│           ├── app/
│           ├── components/
│           ├── editor/
│           ├── panels/
│           ├── services/
│           ├── stores/
│           ├── styles/
│           └── tests/
├── crates/
│   ├── rp-domain/
│   ├── rp-document/
│   ├── rp-markdown-spec/
│   ├── rp-parser/
│   ├── rp-file-service/
│   ├── rp-workspace/
│   ├── rp-search/
│   ├── rp-render-bridge/
│   ├── rp-export/
│   ├── rp-assets/
│   ├── rp-history/
│   ├── rp-task-runtime/
│   ├── rp-plugin-api/
│   ├── rp-security/
│   └── rp-benchmark/
├── extensions/
│   ├── mermaid/
│   ├── math/
│   ├── plantuml/
│   └── graphviz/
├── themes/
│   ├── default/
│   ├── github/
│   └── academic/
├── fixtures/
│   ├── markdown/
│   ├── typora-compat/
│   ├── images/
│   └── diagrams/
├── docs/
└── scripts/
```

### 4.1 Crate 职责

| Crate | 职责 | 是否依赖 Tauri |
|---|---|---|
| `rp-domain` | 基础类型、文档 ID、路径、安全类型 | 否 |
| `rp-document` | 文档生命周期、版本、脏状态、快照 | 否 |
| `rp-markdown-spec` | 语法能力定义、feature flags、兼容规则 | 否 |
| `rp-parser` | Comrak 封装、AST、诊断、源位置 | 否 |
| `rp-file-service` | 打开、保存、原子写入、编码与换行处理 | 否 |
| `rp-workspace` | 工作区、文件树、忽略规则、监控 | 否 |
| `rp-search` | 文件名和正文搜索、索引 | 否 |
| `rp-render-bridge` | 前后端渲染 DTO、缓存键、资源引用 | 否 |
| `rp-export` | 导出任务、HTML、PDF、Pandoc 适配 | 否 |
| `rp-assets` | 图片、附件、路径映射、缓存元数据 | 否 |
| `rp-history` | 恢复数据、版本元数据、差异接口 | 否 |
| `rp-task-runtime` | 后台任务、取消、优先级、进度 | 否 |
| `rp-plugin-api` | 插件 manifest、能力声明、API 版本 | 否 |
| `rp-security` | 权限校验、路径限制、密钥引用 | 否 |
| `rp-benchmark` | 固定语料、性能采样、报告输出 | 否 |

### 4.2 依赖方向

- `rp-domain` 不依赖其他业务 Crate。
- `rp-document` 可依赖 `rp-domain` 和语法规格，但不能依赖 Tauri。
- `rp-file-service` 不依赖 UI。
- `rp-export` 依赖解析、资源和任务接口，不依赖窗口对象。
- Tauri `commands` 层只是 IPC 适配器，调用 Application Service。
- 前端不直接读写 SQLite 数据库。

---

## 5. 文档模型与保存策略

### 5.1 三种表示

1. **源文件表示**：磁盘上的 Markdown 原文，是最终持久化数据。
2. **编辑表示**：ProseMirror Document，用于光标、选区、事务和可视化编辑。
3. **解析表示**：Rust AST / 诊断结构，用于分析、搜索、兼容性检查和导出。

三个表示通过版本号和转换管线关联，不能混成一个模型。

### 5.2 文档会话结构（概念）

```rust
struct DocumentSession {
    document_id: DocumentId,
    path: Option<PathBuf>,
    revision: u64,
    saved_revision: u64,
    source_metadata: SourceMetadata,
    recovery_snapshot: Option<RecoveryId>,
}
```

前端编辑事务增加 revision；保存任务拿到不可变快照和 revision。保存完成时，只有当当前 revision 仍等于保存任务 revision，文档才可标记为干净状态。否则继续保持 dirty，避免保存期间新输入被错误标记为已保存。

### 5.3 保存流程

```mermaid
sequenceDiagram
    participant UI as Editor UI
    participant Core as Rust Document Service
    participant FS as File Service
    UI->>Core: UpdateDocument(revision, markdown)
    Core->>Core: Validate revision / update state
    UI->>Core: SaveDocument(snapshot, revision)
    Core->>FS: AtomicWrite(temp, bytes)
    FS-->>Core: SaveResult
    Core-->>UI: SaveCompleted(revision, path)
    Note over UI,Core: 若期间 revision 已增加，文档仍保持 dirty
```

建议保存实现：同目录临时文件写入 → flush/sync（按性能策略）→ 原子替换 → 记录元数据。要处理权限、空间不足、文件被替换、外部修改和原子替换失败等情况。

### 5.4 Round-trip 保真

编辑器内部模型不能完整表达的语法必须有保留机制：

- 未识别的 Markdown 扩展保留为原始节点或 opaque block。
- HTML 块保留源文本。
- YAML Front Matter 保留原始内容和边界。
- 未修改段落尽可能复用源文本片段，避免全文件格式化。
- 文件换行符、末尾换行和 BOM 处理有明确策略。

验收测试：`source → parse → editor model → serialize`。对未修改文档应验证字节级或语义级一致性；不同测试类型要明确选择哪一种标准。

---

## 6. Markdown 解析策略

### 6.1 语法规范

建立 `Markdown Feature Specification`，记录：

- CommonMark / GFM 基础版本。
- 启用的 GFM 扩展。
- Rypora 专属语法扩展。
- 每种语法的解析、编辑、序列化和导出行为。
- Milkdown/Remark 与 Comrak 的映射和已知差异。

### 6.2 Parser 分工

| 场景 | 组件 | 原因 |
|---|---|---|
| 用户正在编辑 | Milkdown / ProseMirror | 编辑事务、选区、光标与交互 |
| Rust 后端静态检查 | Comrak | Rust 原生解析、扩展和渲染接口 |
| 工作区快速索引 | 可先用轻量扫描器 | 只提取标题/链接/任务时降低成本 |
| 导出 | 统一语法层 + 导出适配器 | 避免导出结果与编辑视图不一致 |

### 6.3 关键风险与 POC

第一阶段必须制作至少 100 个语法 Fixture，覆盖基础语法、GFM、Front Matter、HTML、脚注、表格、代码块、公式、图表和未知语法。对两套解析管线输出 AST/HTML 差异报告。

如果 Milkdown 的序列化改变未修改区域，应先处理保真问题，不应继续叠加高级功能。

---

## 7. 编辑器渲染与性能设计

### 7.1 性能目标

所有性能数据必须从目标设备实测。建议首轮设备为 MacBook Air M4 24GB，记录系统版本、电源状态、文档大小和文档结构。

| 指标 | 目标值（待验证） | 备注 |
|---|---:|---|
| 输入到视觉反馈 P95 | ≤ 16 ms | 不包含复杂图表后台完成时间 |
| 冷启动到可交互 | ≤ 2.0 s | 固定测试条件 |
| 1 MB 文档首屏可编辑 | ≤ 500 ms | 文档内容结构需固定 |
| 10 MB 文档首屏可编辑 | ≤ 2 s | 先测普通段落与代码混合样本 |
| 图表渲染 | 不阻塞输入 | 允许稍后显示结果 |
| 大目录索引 | 可取消、可增量 | 不影响当前编辑 |

### 7.2 增量更新原则

- 编辑器事务必须带有受影响范围或可计算的变化集合。
- 对纯文本段落的局部变更，避免全文重解析和全 DOM 替换。
- 对标题、列表、围栏代码等结构性变更，需要向相邻上下文扩展解析范围。
- 渲染结果按文档 revision、节点 ID、主题版本和渲染器版本缓存。
- 过期任务的结果直接丢弃，不覆盖较新的文档版本。

### 7.3 虚拟化策略

ProseMirror 类富文本编辑器的虚拟滚动会影响光标、选区、IME 和 DOM 映射，不应一开始就全量虚拟化。

推荐顺序：

1. 先测量真实瓶颈。
2. 优化节点更新和图表懒渲染。
3. 对只读模式或长文档预览引入分块渲染。
4. 若编辑模式仍需要虚拟化，采用经过专项验证的块级窗口方案，并保留可编辑窗口外的文档状态。

### 7.4 图表任务调度

- 输入事务优先级最高。
- 拼写、索引、统计、图表渲染使用低优先级后台队列。
- 每个任务包含 document_id、revision、task_id。
- 文档变化时取消或标记旧任务过期。
- Mermaid / Math 渲染有缓存键：内容 hash + renderer version + theme options。

---

## 8. 前端与 Rust IPC

### 8.1 IPC 规则

- 所有 command 的参数和结果使用显式 DTO。
- DTO 采用 Serde 序列化并纳入 API 版本。
- 大型文本不应在多个层级反复复制；对大文档采用单次传输、快照或受控流式接口。
- 事件只携带必要元数据，避免重复发送整篇文档。
- 错误返回稳定错误码、用户提示和可诊断上下文，不把内部路径或敏感内容直接展示给用户。

### 8.2 代表性 API

| Command | 请求 | 响应 |
|---|---|---|
| `document_open` | path / open options | document id、内容快照、元数据 |
| `document_save` | document id、revision、content | save result、saved revision |
| `document_save_as` | document id、target path | 新路径、save result |
| `workspace_open` | directory path | workspace id、文件树初始数据 |
| `workspace_search` | query、scope、filters | task id，后续事件推送结果 |
| `export_start` | document snapshot、format、options | export task id |
| `task_cancel` | task id | cancel accepted |
| `asset_import` | document id、input source | managed asset path |
| `history_list` | document id | history entries |

### 8.3 事件模型

- `document.external_changed`
- `document.save_completed`
- `document.recovery_available`
- `workspace.tree_changed`
- `search.progress`
- `search.result_batch`
- `export.progress`
- `export.completed`
- `export.failed`
- `task.cancelled`

所有事件携带必要的 session / task 标识，前端必须忽略不属于当前会话或过期 revision 的事件。

---

## 9. 文件、工作区和存储

### 9.1 文件系统原则

- 默认直接操作用户本地文件，不将文档强制导入应用数据库。
- 文件树展示与正文内容分离。
- 使用文件监控，但监控事件需要 debounce 和批处理。
- 识别符号链接、权限不足、文件删除和文件重命名。
- 尊重 `.gitignore`，同时允许用户配置忽略规则。

### 9.2 SQLite 使用边界

SQLite 只存放可重建的数据：工作区配置、最近打开记录、搜索索引、文档元数据、历史快照索引和 UI 状态。Markdown 原文仍以文件为准。

### 9.3 恢复数据

- 自动恢复快照和正式文档分离。
- 应用非正常退出后识别未保存恢复点。
- 恢复前展示文档路径、时间和差异摘要。
- 用户确认后恢复；恢复失败不得覆盖原始文件。
- 提供清理恢复数据的入口和磁盘占用信息。

---

## 10. 导出架构

### 10.1 流程

```mermaid
flowchart TD
    A[Export Request] --> B[Freeze Document Snapshot]
    B --> C[Resolve Theme and Assets]
    C --> D[Render Math and Diagrams]
    D --> E{Target Format}
    E -->|HTML/PDF/Image| F[Built-in Renderer]
    E -->|DOCX/EPUB/ODT/RTF| G[Pandoc Adapter]
    F --> H[Validate Output]
    G --> H
    H --> I[Write Output Atomically]
    I --> J[Report Result]
```

### 10.2 导出适配器

每种格式实现统一接口：检查依赖、构造参数、执行任务、收集日志、验证输出。外部命令不能通过未经校验的字符串拼接执行；使用参数数组、受控环境变量和明确工作目录。

### 10.3 PDF 技术路线

v0.1 不要求完整 PDF 导出。v0.3 POC 对比：

- WKWebView / WebKit 打印到 PDF。
- 独立 HTML + Chromium 系统或打包渲染器。
- Pandoc + LaTeX（作为高级路径）。

评估分页、页眉页脚、字体、代码块跨页、图片、数学和图表一致性后决定默认方案。

---

## 11. 插件系统与安全模型

### 11.1 插件类型

- Syntax Plugin：扩展 Markdown 语法。
- Renderer Plugin：数学、图表、媒体渲染。
- Command Plugin：命令面板和菜单命令。
- Panel Plugin：侧边栏、详情面板。
- Import/Export Plugin：导入导出适配器。
- Theme / Template：视觉主题和文档模板。

### 11.2 插件 Manifest（概念）

```json
{
  "id": "com.example.mermaid",
  "name": "Mermaid Renderer",
  "version": "0.1.0",
  "apiVersion": "1",
  "permissions": ["document.read", "render.register"],
  "entry": "dist/index.js"
}
```

### 11.3 权限原则

- 默认拒绝文件系统、网络、剪贴板、进程执行和密钥访问。
- 插件只获得用户明确授权的能力。
- 插件 API 不直接暴露任意绝对路径。
- 运行外部程序必须由受控适配器执行，并显示权限说明。
- 插件崩溃不应带崩主编辑器。
- 插件升级必须检查兼容 API 版本和签名/来源策略。

v0.5 之前可以先实现内置扩展注册表，但不能把未隔离的任意 JS 插件宣传为安全沙箱。

---

## 12. 安全、隐私和 macOS 集成

- API Key、访问令牌通过 macOS Keychain 保存。
- 应用配置不写入明文密钥。
- 远程 AI、远程图片和在线插件访问需单独授权。
- 不上传文档正文、文件路径或崩溃现场内容，除非用户明确选择诊断上传。
- 文件访问遵循 macOS 沙盒与 Tauri capability 配置；根据分发方式决定沙盒和文件授权模型。
- 支持拖放、文件关联、菜单、快捷键、系统深浅色模式。
- 检查中文 IME、VoiceOver、系统字体、窗口全屏和多显示器行为。

---

## 13. 测试体系

### 13.1 测试层级

| 测试类别 | 内容 | 工具建议 |
|---|---|---|
| Rust Unit Tests | 文档状态、路径、保存、任务 | cargo test |
| Parser Golden Tests | Markdown 输入与 AST/HTML 结果 | fixture + snapshot |
| Round-trip Tests | 解析/编辑/序列化保真 | fixture + diff |
| Frontend Unit Tests | 命令、组件、状态 | Vitest |
| E2E Tests | 打开、编辑、保存、导出流程 | Playwright / Tauri E2E 方案评估 |
| Visual Tests | 字体、主题、表格、公式、图表 | 截图回归 |
| Performance Tests | 打开、输入、滚动、搜索、导出 | 自建基准工具 |
| Fault Tests | 磁盘满、权限错误、外部改写、崩溃恢复 | 测试夹具/模拟器 |

### 13.2 必备测试文档

- 基础 Markdown。
- GFM 表格和任务列表。
- 长代码块和超长行。
- 多层列表和嵌套引用。
- 中文、日文、Emoji 和组合字符。
- YAML Front Matter。
- HTML 块。
- 图片相对路径和缺失资源。
- Mermaid / LaTeX。
- Typora 常见扩展语法。
- 未知自定义语法。
- 1 MB、10 MB、超长段落及大量小段落文档。

### 13.3 基准测试规范

每次基准报告必须记录：机器型号、芯片、内存、macOS 版本、应用 commit、依赖版本、文档集 hash、测试轮数、冷/热状态、测量方式和统计分位数。不得只报告平均值。

---

## 14. CI/CD 与发布

- GitHub Actions 或自托管 Runner 构建 macOS Apple Silicon。
- Rust 使用 `cargo fmt`、`cargo clippy`、`cargo test`。
- 前端执行 lint、typecheck、unit tests、build。
- 生成 DMG / ZIP 安装包。
- 正式分发前完成 Apple Developer ID 签名和 Notarization 流程验证。
- 发布产物提供版本号、commit、依赖清单和 SHA-256 校验值。
- 自动升级必须有签名校验、失败回滚和离线安装包路径。

---

## 15. POC 技术验证计划

POC 不追求界面完整，目标是验证关键技术风险。推荐先做以下六项：

| 编号 | POC 项目 | 验证内容 | 通过标准 |
|---|---|---|---|
| POC-01 | Tauri + Svelte | 窗口、菜单、文件打开、IME | macOS 基础体验无阻塞问题 |
| POC-02 | Milkdown | Typora 式编辑、表格、列表、代码块 | 编辑/撤销/选区/中文输入正常 |
| POC-03 | Round-trip | Markdown → 编辑模型 → Markdown | 测试集无未预期语法丢失 |
| POC-04 | Rust Parser | Comrak 与前端 parser 对照 | 差异有文档、可保留或可解决 |
| POC-05 | Large Doc | 1 MB / 10 MB / 长列表 / 长代码 | 输入延迟与内存达到可接受水平 |
| POC-06 | Export | HTML / PDF 方案比较 | 数学、图表、分页达到质量要求 |

POC 完成后召开架构评审，才冻结最终编辑器内核、Markdown 解析方案和 PDF 技术路线。

---

## 16. 架构决策记录（ADR）

| ADR | 决策 | 当前状态 | 重新评估条件 |
|---|---|---|---|
| ADR-001 | Rust 为核心语言 | 已确定 | 无 |
| ADR-002 | macOS Apple Silicon 首发 | 已确定 | 用户需求变化 |
| ADR-003 | Tauri 2 桌面容器 | 候选 | IME、WebView 或原生体验无法满足 |
| ADR-004 | Svelte 5 前端 | 候选 | UI 性能或生态问题 |
| ADR-005 | Milkdown / ProseMirror 编辑内核 | POC 待验证 | Round-trip、性能或行为不达标 |
| ADR-006 | Comrak Rust 侧解析 | 候选 | 与编辑器语法差异难以控制 |
| ADR-007 | Markdown 为默认持久化格式 | 已确定 | 不建议改变 |
| ADR-008 | Pandoc 做高级格式转换 | 候选 | 打包体积、许可或质量不合适 |

---

## 17. 参考资料

- [Tauri 2 Documentation](https://v2.tauri.app/)
- [Tauri Capabilities](https://v2.tauri.app/security/capabilities/)
- [Milkdown Architecture](https://milkdown.dev/docs/guide/architecture-overview)
- [Milkdown Getting Started](https://milkdown.dev/docs/guide/getting-started)
- [Milkdown GitHub](https://github.com/Milkdown/milkdown)
- [Comrak](https://comrak.ee/)
- [Pandoc User's Guide](https://pandoc.org/MANUAL.html)
- [Typora Documentation](https://docs.typora.io/)

