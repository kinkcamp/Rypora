# Rypora

Rypora 是一款本地优先、离线可用的 Markdown 写作与阅读工具。项目采用 Rust 核心、Svelte 5 界面和 Tauri 2 桌面容器，同时提供可在浏览器中运行的开发与测试版本。

## 方案文档

1. [A - 产品需求规格书 PRD](A_Rypora_PRD.md)
2. [B - 技术架构设计方案](B_Rypora_Technical_Architecture.md)
3. [C - v0.1 UI/UX 交互设计规范](C_Rypora_v0.1_UI_UX.md)
4. [v0.1 实施计划](docs/superpowers/plans/2026-11-28-rypora-v0.1.md)
5. [测试结果与验证记录](docs/TEST_RESULTS.md)

## 已实现范围

- 新建、打开、保存、另存为 Markdown 文档。
- 源码编辑与只读阅读两种模式。
- 基础 Markdown / GFM 渲染与安全过滤。
- 大文档阅读：完整缓冲区 + 视口虚拟化，只有视口附近的内容进入 DOM，不设体积上限。
- 撤销、重做、选区格式化、查找和替换。
- 文件树、文档大纲、光标位置、字数和字符统计。
- 浅色、深色、跟随系统主题与持久化设置。
- 自动恢复快照、恢复或丢弃提示。
- 桌面模式外部文件元数据检测与冲突处理。
- 同目录临时文件写入和原子替换。
- Rust 单元测试、前端单元测试和浏览器端到端测试。

未实现的功能不会显示为可点击占位菜单，包括 PDF 导出、AI、插件、协作和云同步。

## 开发与验证

需要 Node.js 20+、Rust 1.90+。构建 macOS 桌面应用另需完整 Xcode。

```bash
npm install
npm run dev
npm run test:run
npm run lint
npm run typecheck
npm run build
npm run test:e2e

cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

浏览器模式使用 File System Access API；不支持该 API 的浏览器会回退到文件选择和下载。桌面模式通过 Tauri IPC 使用 Rust 文件服务。

## 桌面应用

```bash
npm run tauri dev
npm run tauri build
```

当前开发环境如果只安装 Command Line Tools 而没有完整 Xcode，可以完成 Rust 核心测试、前端测试和浏览器验证，但不能生成 macOS `.app` / `.dmg`。

## 数据与隐私

Markdown 原文始终以用户文件为准。应用不上传文档正文，不主动下载远程图片，不执行插件，也不需要 API Key。恢复快照和设置仅保存在本地。
