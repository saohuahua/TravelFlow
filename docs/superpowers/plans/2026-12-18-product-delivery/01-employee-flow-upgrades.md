# 01 · 员工侧体验与流程闭环升级（Track A）

> **Goal:** 打通“规划草稿 → 正式出差立项”的断层，升级“先丢进票夹再自动匹配归类”的收票流程，并补齐企业报销打印排版与长列表性能体验。

**前置依赖:** 05 凭证预检、06 规划草稿箱、07 工具中心已就绪；本篇不依赖外部供应商合同。

---

## A. 规划草稿一键转正式立项草案

- [ ] **契约与协议**（`packages/shared/src/plan.ts`、`packages/shared/src/trip.ts`）：定义 `PlanPromoteRequestSchema`（`planId, expectedVersion, projectId, reason?`）与 `TripCreateDraftSchema`，要求规划至少具备 `title`、`city`、`startDate`、`endDate` 且 `endDate >= startDate`。
- [ ] **预算预估与校验**（`apps/web/server/lib/plan-promote.ts`、`apps/web/server/api/plans/[id]/promote.post.ts`）：
  - 校验本人对草稿与目标项目预算池的权限；使用服务端规则引擎按城市等级与职级估算交通/住宿/杂费参考预算，不采信客户端传入金额。
  - 若已有明确立项需求，走持久化 `PendingAction`（`kind: 'trip.create'`）+ 幂等键预览并确认生成正式行程记录，同时在原规划草稿记录只读关联 `linkedTripId`（不删原草稿，防止重复转单）。
  - 反例：他人的规划草稿、回收站中的草稿、缺日期/城市的草稿、重复提交相同 `planId + version` 不得创建两条正式行程。
- [ ] **界面衔接**（`app/components/plan/PlansPanel.vue`、`app/components/plan/Preview.vue`）：在草稿编辑器头部及预览页增加「转为正式出差申请」按钮，打开预检确认抽屉（展示目标项目、预估费用、预算池余额、生效后不可撤回提示），确认后直达 `/trips/:tripId`。

## B. 智能票夹（Smart Inbox）：先传票、后自动归集

- [ ] **数据迁移**（`apps/web/server/demo-migrations/025-smart-wallet-inbox.sql`）：新增个人未归属票夹暂存表（`tenant_id, actor_id, attachment_id, extracted_json, suggested_trip_id, confidence, status, version, created_at`），严格按本人隔离，未归属票据**绝不**计入任何正式行程的预检或报销。
- [ ] **自动匹配推荐**（`packages/ai-core/src/receipt/match-trip.ts`、`apps/web/server/api/me/inbox/`）：
  - 支持在 `/tools?tool=wallet` 或全局快捷入口直接上传 1–8 份发票/行程单（无需先绑行程）。
  - 服务端结合识别出的 `serviceDate`、`route` 与本人行程列表日期/城市计算推荐归属行程与置信度（如日期落在 `[startDate - 1, endDate + 1]` 且城市吻合）。
  - 员工逐笔或批量点击「归入行程」时，校验目标行程未处于 `submitted/in_review/approved` 锁定态，在单事务中完成归属绑定与版本推进。
- [ ] **入口整合**（`app/components/tools/ToolPanel.vue`、`app/components/agent/ReceiptComposer.vue`）：在票夹面板增加「待归属票据（Inbox）」分区，展示推荐归属标签与「确认归入 / 改选行程 / 暂存」动作。

## C. 报销单与对账单专用打印样式（`@media print`）

- [ ] **打印排版规则**（`app/assets/main.css`、`app/pages/trips/[tripId].vue`、`app/pages/finance/cases/[caseId].vue`）：
  - `@media print` 隐藏 `.shell-side`、`.shell-top`、`.shell-bottom`、操作按钮、折叠触发器与交互输入提示，保留纯白高对比表格与等宽金额。
  - 增加仅打印可见的 `.print-header`（企业名称、行程编号、报销单号、版本/快照号、打印时间及“以系统审批记录为准”页脚水印），使用 `break-inside: avoid` 防止单条费用或审批摘要跨页腰斩。
  - 在行程详情页与财务三栏详情页增加「打印报销封面」按钮（触发 `window.print()`）。

## D. 长列表分页与多币种口径预备

- [ ] **长列表体验收口**（`app/components/agent/SessionList.vue`、`app/components/tools/ToolPanel.vue`、`app/components/trip/Ledger.vue`）：对会话列表、票夹与知识文档列表补充游标分页加载与「回到顶部」提示，避免单次渲染数百条 DOM 节点卡顿。
- [ ] **多币种数据结构预留**（`packages/shared/src/trip.ts`、`packages/shared/src/receipt.ts`）：在 DTO 中为后续国际差旅预留可选 `currencyCode`（默认 `'CNY'`）与 `exchangeRateBasis`，保持现有整数分主逻辑不变，确保前后端校验向前兼容。

## E. 本篇验收

- [ ] 单测：`plan-promote.test.mjs`（权限、重复提交、缺字段拦截、项目余额校验）；`smart-inbox.test.mjs`（日期/城市推荐、锁定行程拒绝绑定、未归属票不入账）。
- [ ] E2E：`plan.spec.mjs` 补齐“草稿 → 确认转正式行程 → 跳转 `/trips/:id`”；`tools.spec.mjs` 补齐“先传票入待归属 → 一键归入行程”；打印预览无侧栏/底栏残留。
