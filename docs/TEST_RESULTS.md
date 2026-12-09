# Rypora v0.1 测试结果

日期：2026-11-28

## 环境

- macOS 27.2.0，arm64 / Apple Silicon
- Node.js v26.12.1
- Rust 1.99.1
- 端到端浏览器：本机 Google Chrome（Playwright channel: chrome）
- Tauri 2.12.7，Svelte 5，Vite 6

## 自动化验证

| 命令 | 结果 |
| --- | --- |
| `cargo fmt --all -- --check` | 通过 |
| `cargo clippy --workspace --all-targets -- -D warnings` | 通过 |
| `cargo test --workspace` | 39 passed，0 failed |
| `npm run lint` | 通过，0 errors |
| `npm run typecheck` | 0 errors，0 warnings |
| `npm run test:run` | 68 passed，0 failed |
| `npm run build` | 通过，生成 `dist/` |
| `npm run test:e2e` | 12 passed，0 failed |
| `npm run tauri build` | 通过，生成 `Rypora.app` 与 `Rypora_0.1.0_aarch64.dmg` |

## Rust 测试覆盖

- DTO JSON 往返与源码保真（2）。
- 文档读取：缺失文件、非法 UTF-8、BOM 与 LF/CRLF/末尾换行保留（12）。
- 原子写入：缺失父目录、权限失败、只读目标拒绝、符号链接目标拒绝、rename 失败保留原文件、临时文件清理（12）。
- 恢复快照：JSON 与正文分离、不安全 key 哈希、删除幂等、覆盖不留旧版本、损坏/缺正文/正文哈希不匹配跳过（6）。
- 工作区：缺失根目录、符号链接目录不跟随、不可读子目录跳过、深度限制、Markdown 与隐藏目录过滤（5）。
- Markdown：GFM 表格/任务/删除线/自动链接、原始 HTML 丢弃且保留其可见文本、远程图片阻断、危险链接 scheme 中和、未知语法保留、标题层级/行号/唯一 slug（9）。
- Tauri IPC DTO 契约：快照、工作区类型、恢复 key、读写命令序列化（5）。

## 前端测试覆盖

- 编辑器状态：历史合并、撤销重做、选区格式化、查找替换、CJK/Emoji 统计、光标位置、标题提取、保存 revision 竞态（29）。
- 文件适配器：UTF-8 打开与非法 UTF-8 拒绝、保存句柄、权限拒绝时下载回退、取消返回 null、工作区树与按路径重开、恢复/最近/设置持久化、原生 DTO 映射与未保存恢复路径归一（15）。
- Markdown 渲染：GFM、脚本/事件处理器/`javascript:` 移除、远程图片阻断、相对图片保留（10）。
- 应用组件：欢迎页新建、模式切换内容保留、格式化与撤销重做、设置主题持久化、未实现菜单不出现、自动配对与列表续行（6）。

## 端到端覆盖（本机 Chrome）

1. 新建、编辑和保存 Markdown，验证下载回退与保存状态。
2. 通过文件选择器打开 UTF-8 中文文档。
3. 选区格式化、撤销和重做。
4. 源码、阅读模式切换且内容不丢失。
5. 阻止脚本与 `javascript:` 链接。
6. 查找、全部替换、主题与设置。
7. 中文 IME 组合输入和 Emoji。
8. 自动恢复快照、刷新后提示、恢复入口。

## 本机内置浏览器验证

已在 Qoder 内置浏览器中对 `http://127.0.0.1:1420` 完成真实交互：欢迎页、新建、中文 Markdown 渲染、模式切换、选区粗体、撤销重做、查找替换、深色主题持久化、设置与关于窗口、拖入 UTF-8 文件打开、保存回退下载。

该过程发现并修复了 `NotAllowedError` / `SecurityError` 下无法保存的问题，回归测试位于 `tests/unit/fileAdapter.test.ts`。

## 原生桌面验证

- `Rypora.app`（9.65 MiB）与 `Rypora_0.1.0_aarch64.dmg`（2.53 MiB）构建成功，含 `.icns` 应用图标。
- 应用已启动并确认进程运行。
- 原生关窗在存在未保存更改时会触发前端确认（`rypora:close-requested` + `allow_close`）。
- 当前环境不允许 `screencapture` 获取屏幕图像，未生成原生窗口截图；指针级原生 UI 自动化待具备屏幕录制权限的环境执行。

## 审查修复记录

独立代码审查提出的 Critical/Important 问题已修复并补测试：

- 保存期间继续编辑不再被误标为已保存（revision + `completeSave`）。
- 保存串行化，保存期间禁止并发保存；切换文档后旧保存结果不再污染当前会话。
- 原生恢复保存 IPC 参数名修正为 `snapshot`。
- 未保存恢复记录在原生端映射回 `documentPath: null`。
- 浏览器打开非法 UTF-8 报错而非插入替换字符。
- 远程图片默认阻断，不主动联网。
- 原子写入拒绝只读与符号链接目标，并在替换后同步父目录。
- 恢复正文与 manifest 增加内容哈希校验，崩溃残留不再返回错误组合。
- 外部变更检测使用 token 防止在途结果覆盖，"保留当前内容" 不再伪造修改时间。
- 拼写检查与自动换行设置生效；未实现的行号设置不再显示为可操作项。
- 补齐括号自动配对、空列表项回车退出、列表回车续行。
- 修复阅读/编辑列不居中与宽文档溢出裁切：阅读模式自动隐藏侧栏与大纲，居中改用溢出安全的 auto margin，并新增 1440/2300 宽窗口与宽文档的居中、不裁切回归测试（`tests/e2e/layout.spec.ts`）。
- 按用户反馈调整：源码/阅读两种模式的正文均铺满内容区域（48px 内边距），不再固定 820px 居中列；pane 与 textarea 滚动条样式关闭（保留滚动能力）。
- macOS 原生菜单栏改为中文自定义菜单（文件/编辑/视图/窗口/帮助），菜单动作通过 `tauri://menu-event` 接到前端既有命令。

## 大文件与性能

- 原生文件读写在超过 1 MB 时改用 256 KB 分块 IPC，避免单次 JSON 传输 16.8 MB 正文；读取过程发送 `rypora:open-progress` 进度事件，写入通过临时文件分块写入后原子提交（`src-tauri/src/transfers.rs`）。
- 输入路径优化：textarea 不再每次按键重设整篇 value；可信输入事件按选区几何计算 O(1) 编辑差异，避免全文逐字符 diff（`src/lib/editor.ts`、`src/components/EditorPane.svelte`）。
- 渲染路径：桌面版通过 `render_markdown` / `render_markdown_document` 命令调用 Rust `comrak`，其输出已丢弃原始 HTML、阻断远程图片并中和危险链接 scheme，前端不再二次执行 DOMPurify；浏览器模式与测试环境仍走 `marked + DOMPurify` 回退路径（`src/lib/markdown.ts`）。
- 大文档虚拟化：`render_markdown_document` 一次解析同时产出块级对齐的 HTML 分节（`DocumentSection`）与**完整**标题列表。前端 `VirtualReader` 只把视口附近的 4 节 + overscan 挂载到 DOM，上下用 spacer 维持滚动长度；已挂载分节实测高度回填后重新估算其余分节，并补偿 `scrollTop` 保持阅读位置不跳动。缓冲区（全部 HTML 分节 + 全文）始终留在内存，不因体积丢弃任何内容。
- 无体积上限：先前的 500 KB / 1 MB / 2 MB / 32 MB 阈值与 1500 条大纲截断全部移除。标题 slug 去重改为「计数 + 冲突回退」，避免同名标题导致的二次方探测。
- 预览与统计分级：debounce 按文档大小取 90/180/320 ms；字数统计统一走 `approximate` 分支，避免 `Intl.Segmenter` 逐字形扫描。
- 大纲：页面初始化时**一次性渲染全部条目**，不使用任何滚动触发的惰性渲染。之前用 `content-visibility: auto` + `contain-intrinsic-size: auto 26px` 做「优化」，实测有两个副作用：屏外条目在滚到时才出现（观感等同懒加载），且每条按 26 px 估算使滚动条总长虚高约 30 %，拖动位置与内容对不上。改为一次性布局后滚动同样只有 0.03 ms/帧，没有性能损失。
- 大纲点击定位：修复「点一下要滚好几次 / 闪屏 / 停不到对应章节」。
  - 不再使用 `scrollIntoView`：它会连带滚动祖先滚动容器（应用外壳与文档本身），每次点击都产生第二次相互竞争的滚动。
  - 跳转改在同一任务内收敛：先按估算偏移落到目标分节，再读标题真实位置修正位移，`await tick()` 把重渲染作为微任务结算，浏览器只绘制最终位置；旧实现每步等一个 `requestAnimationFrame`，中间位置全被画了出来，这就是可见的反复滚动。
  - 跳转期间冻结高度重建（`scheduleMeasure` 在 `jumping` 时跳过），否则测得的真实高度会改写目标上方的 spacer，把刚定位好的内容又推走。
  - 滚动补偿改用「锚点分节起始偏移 + 视口在其中的深度」计算：旧逻辑只累加锚点之前的已测分节，漏掉了密度重估导致锚点自身起始偏移的变化，这是跳转后仍偏移数千像素的根因。
  - 标题到分节的映射抽成纯函数 `locateHeadingSection`：跳过没有标题的分节（旧逻辑会把索引吞掉），并按文档顺序累积计数。
  - 分节标题计数改为**任意深度**：大纲列表来自会下钻引用/列表/脚注的遍历，只数顶层标题会让每个引用内标题造成一次索引漂移；浏览器侧的 `extractHeadings` 同步支持 `> ## 标题`，两条渲染路径保持一致。
  - 点击时透传标题文本作为兜底校验：若计数仍漂移，落地到文本匹配的标题而不是计算位置上的任意标题。
  - 点击改为直接使用大纲索引（不再用 `findLine` 按行号反查，行号重复或往返丢失时 `findIndex` 返回 -1，旧代码会忽略目标直接跳到第一个标题）。
- 大纲在源码模式保持同步：源码模式不渲染预览（性能取舍），但大纲必须跟随文本，否则点击会用过期行号跳转。字数统计的 1 s 防抖里同时刷新标题（行扫描，1 MB 14 ms、10 MB 111 ms），`applyHeadings` 在结构未变时不替换数组，因此不会重建列表。
- 大纲更新策略：条目以位置为 key（不是 slug）。编辑标题会改变 slug，用 slug 作 key 会让 Svelte 整表重建并重置面板滚动位置；位置 key 只就地更新文本。同时 `applyHeadings` 在标题结构未变化时不替换数组，避免每次按键重跑列表。
- 打开流程：读取与渲染阶段显示加载遮罩（spinner + 阶段文案 + 读取进度百分比）。遮罩延迟 150 ms 出现，避免小文件闪一下；并保持到首帧绘制完成（连续两个 rAF）后才消失，防止遮罩先退场、大纲后渲染的空窗。
- 浏览器模式超过 100 万字符跳过恢复快照，超过 200 KB 时恢复快照间隔拉长到 2 s。
- 源码编辑器：由 `<textarea>` 换成 **CodeMirror 6**（`@codemirror/*` v6）。textarea 会把整篇文档一次性排版，1,000 万字符实测 1,623 ms，且每次 `display:none → block` 都重付；CodeMirror 按视口渲染，同一份文本只有 57 行 / 360 个节点在 DOM 里，输入延迟 16.7 ms，滚动 0 ms。
  - 状态：CodeMirror 持有源码模式的文档与撤销栈；`applyExternalContent` 只推进 revision 与保存状态、不再重复记录历史，避免双份撤销栈。
  - 同步：编辑结果在 250 ms 尾沿回填 `editor.content`（每次按键都对 16 MB 做 `toString()` 正是要避免的开销）；保存、格式化、查找替换前先 `flush()`。
  - 能力：语法高亮（配色取自 `--rp-*` 变量，跟随明暗主题）、行号、当前行高亮、括号配对、`markdownKeymap` 的列表续行、多选、搜索、Tab 缩进、CodeMirror 原生撤销/重做（工具栏按钮与 Ctrl/Cmd+Z 共用同一栈）。
- 模式切换：源码/阅读两个 pane 常驻并重叠（`position: absolute; inset: 0`），切换只改 `opacity` + `pointer-events`，不用 `display` 或 `visibility`。阅读区在切到源码时**不销毁**——之前 `teardown()` 会让切回时重新解析并布局可见 HTML（2 MB 文档约 150 ms）。`≤1 MB` 的文档在阅读时保留 textarea 布局（`source-ready`），否则恢复 `display:none` 后要重新折行整篇文本（257 KB 实测 87 ms）。隐藏层加 `inert`，不会夺取焦点。
- 模式切换实测（2 MB / 6,001 个标题，系统 Chrome）：源码→阅读 88–115 ms → **63–86 ms**（中位 70），阅读→源码 72–100 ms → **54–68 ms**（中位 59）。其中 Svelte 更新仅 0.4 ms，剩余主要是「阅读区变宽导致正文重新折行」（32 ms）与合成开销。
- 渲染调度（数据层）：渲染是整条链路里最贵的一步——整篇文档经 IPC 交给 Rust、整篇 HTML 传回来、所有 section 重建。**它只在阅读模式需要**，所以源码模式不再触发：首次加载无论模式都渲染一次（保证大纲有数据），之后源码模式编辑完全不渲染（`renderState.revision` 记录已渲染版本，`afterUpdate` 里比对）。之前是 `$: scheduleAnalysis(editor.content)`，任何一次输入停顿都会在 320 ms 后重跑全量，16 MB 文档等于每敲几个字卡一次。
- 视口 overscan 以像素计（1,200 px）而非以 section 计：8 KB 的 section 高约 11,000 px，原来「上下各 4 个 section」等于挂载数万像素的屏外内容。
- 字数统计从渲染路径拆出，独立 1 s 防抖，源码模式仍能更新状态栏。


### 16.8 MB 压力文档实测

测试文件 `md_parser_stress_test.md`（16,850,220 字节 / 441,906 行 / 1000 万字符，含代码块、表格、数学公式、Mermaid、脚注）：

| 阶段 | 实测 |
| --- | ---: |
| Rust 渲染 + 分节 + 完整标题提取（release） | 318 ms |
| 其中：parse / format / split / 标题 | 166 / 39 / 15 / 16 ms |
| 产出 HTML | 20.3 MB / 618 节（10–33 KB/节） |
| 标题 | 38,693 条，全部返回且 slug 唯一 |
| 分节拼接与整体渲染一致性 | 完全一致 |
| 分节 heading 计数之和 | 等于标题总数 |
| Chrome 首屏挂载 | 19 ms / 6 节 / **2,888 DOM 节点** |
| 滚动到 25% / 50% / 75% / 99% | 15 / 21 / 17 / 17 ms，节点数稳定 4,284–4,337 |
| 连续滚动 60 帧 | 平均 7.2 ms/帧 |
| 大纲 38,693 条一次性渲染 + 布局 | 177 ms |
| 大纲滚动 | 0.03 ms/帧，内容全部已挂载 |
| 大纲 scrollHeight | 1,122,097 px（与真实内容一致） |
| 阅读区 + 大纲总装载 | 262 ms |
| 大纲点击定位（10 个位置，中/大文档） | 每次 1 次滚动事件，标题顶到视口 0 px |
| 重复点击同一项 | 位移 0 px |
| 连续快速点击两项 | 停在第二项，偏移 0 px |
| 跳转后滚动 | 0 ms/帧 |
| 页面运行时错误 | 无 |

对比改造前（一次性物化 19 MB HTML）：DOM 节点 294,180 → 4,337，首屏 326 ms → 19 ms。

本机 Apple Silicon 实测（1 MB 中文/英文混合语料，约 45 万字符）：

| 指标 | 实测 |
| --- | ---: |
| Web 冷启动到菜单可交互 | 82 ms |
| 1 MB 打开到源码可编辑 | 85 ms |
| 1 MB 文档合成输入成本（含测试脚本重设 textarea value） | 6.984 ms/键 |
| 1 MB Rust comrak 渲染（release，含安全后处理） | 26.1 ms |
| 1 MB Rust 标题提取 | 14.7 ms |
| 1 MB marked + DOMPurify 渲染（浏览器回退，jsdom） | 916 ms |
| 1 MB 标题提取 + 近似统计（jsdom） | 36 ms |

回归测试：`tests/unit/performance.test.ts` 覆盖浏览器回退路径的 100 KB / 1 MB 渲染预算、1 MB 标题+近似统计预算与 100 次追加编辑预算；`tests/unit/editorPane.test.ts` 覆盖分片插入、源码模式跳过预览、分片替换；`tests/unit/largeDocument.test.ts` 覆盖 600 KB 文档正常阅读与超限降级；桌面渲染与分块路径用 `cargo test -p rp-markdown`、`cargo run --release --example stress -p rp-markdown -- ~/Downloads/md_parser_stress_test.md` 验收；`tests/unit/fileAdapter.test.ts` 覆盖分块读写、进度与原子提交；Rust `transfers` 测试覆盖 Unicode 分块往返与写中断清理。

说明：以上不等于方案中完整的增量解析 / Worker 渲染 / 虚拟化架构；真实 WebView 的输入 P95、10 MB 文档打开时间仍应在目标设备复测。16.8 MB 真实文件需在桌面版通过系统文件对话框授权后验证。

## 未声明为已验证

- Apple Developer ID 签名、公证和自动更新。
- 真实 WebView 中的输入 P95、冷启动与 10 MB 打开时间。
- 原生文件关联、Finder 拖放和系统快捷键的逐项人工验收。
- 插件、AI、云同步、PDF 导出等非 v0.1 功能。
- 许可证文本待项目所有者确认。
