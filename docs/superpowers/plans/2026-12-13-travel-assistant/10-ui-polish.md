# 10 · 交互精细化打磨与 UI 一致性收口 · 执行计划

> **For agentic workers:** 按批次实施，保持既有业务不变量、权限边界与测试契约不被破坏；每批完成后对照本文勾选状态，最终统一执行 `typecheck`、`build`、`test`、`test:e2e` 并同步 [README](README.md)、[DESIGN](../../../../DESIGN.md) 与 [TASKS](../../../../TASKS.md)。

**Goal:** 在 01–08 主体功能之上，进一步打磨流式阅读体感、全局视觉降噪、键鼠与移动端容器适配、高频编辑/稽核效率及全站组件一致性。

**Architecture:** 复用既有 CSS 变量体系、Reka UI 原语与服务端接口，不做平行组件体系；所有调整保持现有业务权限、幂等键、脱敏规则与测试语义兼容。

**Tech Stack:** Nuxt 4.7.1、Vue 3.5.47、Tailwind 4.3.5、Reka UI 2.12.0、vaul-vue 0.4.1、vue-sonner 2.0.9、lucide-vue-next 0.577.0。

---

## Global Constraints

- 沿用 [总入口工程约束](README.md#global-constraints) 与 [AGENTS](../../../../AGENTS.md)。路径 `app/`、`server/`、`test/` 均相对 `apps/web/`。
- 不改变任何服务端授权、金额计算、HITL 审批流与持久化 Schema 语义；不引入重型新依赖。
- 财务队列「批准行程变更」保留单步直接批准流程，仅对「拒绝行程变更」补充原因与确认步骤，确保既有审批不变量与自动化契约稳定。

---

## 批次一：设计 Token、基础原语与移动端容器加固

- [x] **语义软底色 Token 收敛**（`app/assets/main.css`）：新增 `--success-soft`、`--pending-soft`、`--risk-soft`、`--coral-border`、`--coral-surface`；清理 `home.vue`、`Scenarios.vue`、`RunBlock.vue`、`ReceiptPrecheck.vue` 中的硬编码色值（`#fef2f2`、`#eaf7f2`、`#08785D/10`、`#875100/10`、`#fffafb`、`#e8cfd5`）。
- [x] **移动软键盘与视口适配**（`app/assets/main.css`、`app/layouts/default.vue`）：监听 `window.visualViewport` 变化并同步 `--vvh` 与 `.keyboard-open` 状态类，确保在大屏手机或内嵌 WebView 软键盘弹起时稳定隐藏底栏并维持输入框与发送按钮可达。
- [x] **抽屉嵌套自动防护**（`app/components/ui/AdaptivePanel.vue`、`app/components/ui/Choice.vue`）：`AdaptivePanel` 通过 `provide` 暴露面板上下文，`Choice` 通过 `inject` 自动感知是否在抽屉内部，防止移动端出现双层 Vaul Drawer 嵌套。
- [x] **Tab 原语统一**（`app/pages/profile.vue`、`app/pages/policies.vue`、`app/components/agent/Workspace.vue`）：将手写原生 `<button role="tab">` 统一迁移为 Reka UI `TabsRoot / TabsList / TabsTrigger`，提供标准左右方向键切换、焦点漫游与一致的样式态，并保留 URL 查询参数同步。
- [x] **轻量骨架屏占位**（`app/assets/main.css` 及关键加载态）：新增尊重 `prefers-reduced-motion` 的 `.skeleton-line` 脉冲样式，替换 `Workspace.vue`、`CommandPalette.vue`、`ToolPanel.vue` 中纯文字加载占位，减少版面跳动。

## 批次二：对话工作台与流式交互打磨

- [x] **段落级渐进 Markdown 渲染**（`app/components/agent/ConversationMessage.vue`）：流式输出期间对已闭合段落（`\n\n` 之前）提前执行安全块级 Markdown 渲染，仅保留最后未闭合片段为纯文本，消除回复完成瞬间的版面重排跳变。
- [x] **输入区自适应增高、字数提醒与粘贴图片预览**（`app/components/agent/PromptInput.vue`、`app/components/agent/Workspace.vue`、`app/components/agent/ReceiptComposer.vue`、`app/components/trip/Attachments.vue`）：支持多行自动增高（`min-h-11` 至 `max-h-36`）、1600 字以上轻量字数提示；差旅模式下支持粘贴图片/PDF 文件直接唤起 `ReceiptComposer` 待上传预览（需用户确认行程后显式上传）。
- [x] **首轮发送乐观过渡与桌面双侧栏可收起**（`app/components/agent/Workspace.vue`）：空态发起首轮提问时立即显示用户气泡与准备状态；桌面端（`>= 1024px` / `>= 1330px`）支持收起/展开左侧历史栏与右侧上下文栏；`>= 1330px` 右栏展开时隐藏顶栏重复的「行程信息」抽屉按钮（同步更新 `employee.spec.mjs` 对应断点断言）。
- [x] **分支状态外显、历史分组与错误恢复动作**（`app/components/agent/Branches.vue`、`app/components/agent/SessionList.vue`、`app/components/agent/RunBlock.vue`）：`Branches` 在存在多分支或非主分支时显示分支徽标/数量；`SessionList` 搜索栏增加防抖与一键清除，并按「置顶 / 今天 / 更早」分组；`RunBlock` 的 `error_recovery` 提供就地刷新状态动作（依据 `actions` 字段），`policy_evidence` 改用 Reka `Collapsible`。

## 批次三：全局顶栏降噪、命令面板与首页排序

- [x] **全局顶栏降噪**（`app/layouts/default.vue`）：将「紧凑显示」「演示数据加载」「跨工作台入口」收拢到侧栏底部个人菜单与移动端快捷入口菜单，顶栏保留面包屑、快捷检索（`⌘K`）与环境标识，让员工日常工作区更清爽。
- [x] **命令面板分组标题与键盘跟随**（`app/components/ui/CommandPalette.vue`）：按 `group` 渲染分段标题，`ArrowUp/ArrowDown` 切换高亮项时自动 `scrollIntoView({ block: 'nearest' })`，异步检索期间显示局部加载指示。
- [x] **首页移动端顺序与控件统一**（`app/pages/home.vue`、`app/components/TripSummary.vue`）：修正 `< lg` 断点下 `预算执行分布` 与 `行程记录` 的重排顺序，用 `TripSummary` 的紧凑模式替代 `:deep([role="progressbar"] + p)` 补丁；「住宿标准试算」两处原生 `<input type="number">` 替换为 `UiInput`。
- [x] **登录页角色与权限范围提示**（`app/pages/auth.vue`）：改为 hover/focus `Tooltip` 提示各演示账号角色与权限范围，保持登录卡片整洁。

## 批次四：规划编辑器、财务稽核与反馈体验收口

- [x] **规划时间轴折叠卡片与一致时间输入**（`app/components/plan/DayEditor.vue`、`app/components/plan/PlansPanel.vue`）：日程项默认以紧凑时间轴卡片展示（时段、类型徽标、标题、地点），点击展开编辑表单；将原生 `datetime-local` 改为 `UiTravelDate` + `HH:mm` 时刻输入（保持 `YYYY-MM-DDTHH:mm` 存储协议兼容）；草稿列表页签改用 Reka `Tabs`，编辑页头部新增「核对差标」快捷入口。
- [x] **财务队列键鼠检视、拒绝确认与三栏复位**（`app/pages/finance/index.vue`、`app/pages/finance/cases/[caseId].vue`）：队列项补充 `@focusin` 与显式「检视摘要」入口以兼容键盘和触屏；点击「拒绝行程变更」时展开内联原因输入与二次确认；三栏 `ResizeHandle` 原已支持双击及 Home 键复位默认比例 `[32, 72]`。
- [x] **轻量复制反馈统一**（`app/components/tools/ToolPanel.vue`）：复制成功统一触发 `toast.success` 提示，避免工具面板内局部文字跳动。

## 批次五：样例页更新、回归验证与契约同步

- [x] 更新 `apps/web/dev/UiGallery.vue` 覆盖语义软底色、流式段落、骨架屏与自动增高输入示例。
- [x] 增补并同步自动化测试：`apps/web/test/employee.spec.mjs`、`apps/web/test/showcase-ui.spec.mjs`、`apps/web/test/plan.spec.mjs`。
- [x] 执行全量构建与测试验证：`pnpm typecheck`、`pnpm build`、`pnpm test`（94/94）、`pnpm test:e2e --workers=4`（52/52）。
- [x] 勾选本计划，更新 [README](README.md)、[DESIGN](../../../../DESIGN.md) 与 [TASKS](../../../../TASKS.md) 对应条目与实测结果。
