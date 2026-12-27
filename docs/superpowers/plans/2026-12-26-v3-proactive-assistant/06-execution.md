# 06 ｜实施队列与交接记录

按编号推进。未勾选表示建议实施，不代表已获授权。每次领取一项，先看根契约及 README 决策表。轻测试的做法是复用一个贯穿夹具、每阶段一条关键反例和一次实际入口走查。实现过程中不反复跑全量。涉及钱、权限、恢复和重复提交的反例不能删掉。现有测试使用构建产物时先 `pnpm build`，避免验证旧包。

路径前缀：W = apps/web/app，S = apps/web/server，T = apps/web/test，A = packages/ai-core/src，P = packages/shared/src。以下新增文件为建议名；若现场已有等价模块就扩展，交接时记录实际落点。沿用 pnpm、node:test、Playwright，避免引入第二套框架。

## V3.0　稳住入口

界面专项沿用现有任务编号。查 [09 编号与证据](09-ui-audit.md) 与 [10 具体交互](10-ui-flows.md)。0.2 同步检查 U01、U08、U11、U16、U18，特别是 P/enterprise.ts 的 buildLogisticsSteps 与 TripSummary 默认标签。1.4 先做 U02、U06、U14、U17 的跨行程补件，再完善 U03–05、U07、U15。3.3 对照 U09、U10。5.1 对照 U12、U13。每批验收从 10 的 H 节取对应用户路径。

- [x] **0.1 核对基线**　完成工作区、迁移序列（`001`–`030`）、未提交改动与 E2E 基线核对，保留全部既有改动；清理遗留孤立 Nitro 进程并修复 `v2-pages.spec.mjs` 与 `trip-approval.spec.mjs` 的 `4232` 端口冲突。
- [x] **0.2 修正事实展示**　`LogisticsProgressBar.vue` 按真实审批状态仅展示事实步骤（`已提交 → 财务审核中 / 待补件 / 财务已审 → 审批通过`，无付款事实不虚构待打款/回单）；`TripPassport.vue`、`home.vue`、`Ledger.vue` 日期态与业务态分离，首页保留可访问 heading、单主按钮与跨趟退单直达（`TRIP-002#supplements`）；保留 `buildLogisticsSteps` 兼容单测 `v2-phase2.test.mjs`。
- [x] **0.3 查 hydration**　实测复现并根治 `/trips/TRIP-002` 两处 hydration 不一致（① `TripLifecycleStrip` 先于子组件 emit 渲染，改为父页共享 `useAsyncData` key 同步 SSR/CSR；② `#supplements` hash 仅客户端可见，改为 `onMounted` 激活凭证分区并滚动），同时将 `PrintCoverSheet.vue` 隐藏打印封面 `<h1>` 改为 `<p>`。复验 19/19 路由×视口（390px/320px/1440px）**0 条 hydration 告警、0 条 console 错误、每页 strictly 1 个 `<h1>`、0 处横向溢出**。

**检查**　`pnpm typecheck`，`pnpm build` 后运行 `pnpm test:e2e employee.spec.mjs trip-comparison.spec.mjs showcase-ui.spec.mjs --workers=2`。只检查相关路径，记录复现和未复现。交付首页已批准状态截图与失败定位，不把旧 47/52 当新结果。

## V3.1　即时核票，无后台依赖

- [x] **1.1 固定决定**　按 [02](02-product.md) 在 `packages/ai-core/test/return-review.test.mjs` 建同一 E1 的两个缺项代码夹具，另加 returned + 批注但无 missingItems、改期、预览、已批准与读取失败分支（4/4 通过）。
- [x] **1.2 建最窄契约**　新增 P/concierge.ts、A/concierge/decide.ts 和相应 package.json 子路径导出。分离公开 ReviewCard 与内部 ReviewFacts/ReviewDecision。按优先级决策，处理时间、空账、确认、冲突与去重，未复制金额计算。
- [x] **1.3 真实读取**　新增 S/lib/concierge/facts.ts、S/api/trips/[id]/return-review.get.ts。顺序为 employeeApi → 授权行程 → readOwnReimbursement → readReceiptPrecheck → 退回时 previewSupplements → 决策 → 白名单投影。修复了 `demo_trip_actions` 需经 `demo_runs`/`demo_sessions` 关联 `trip_id` 的查询。已验 `TRIP-002` 返回 200 及不存在行程返回 404。
- [x] **1.4 接上页面**　新增 W/components/concierge/ReviewCard.vue 与 IssueList.vue，接入 W/pages/trips/[tripId].vue（随附件/报销状态变化刷新）与 W/pages/home.vue（不与优先待补件重复）。
- [ ] **1.5 同步契约**　将实际启用的只读 DTO 与路由写入 SPEC，代表性手机状态写入 DESIGN，验证结果写入 TASKS。D6 无变化时不得新增正式任务。

**检查**　`node --test packages/ai-core/test/return-review.test.mjs`、`pnpm typecheck`。员工打开 T1 → 缺行程单 → 上传并确认 → 查看预览。换另一个账号打开原 URL 得不到 T1。若沿用原预检服务出现差异，先定位服务端真实规则，不能用组件计算覆盖。

## V3.1A　Agent 异常处理

进入条件为 V3.1 完成。按 [09 实施设计](09-recovery-implementation.md) 工作，[08 实测](08-agent-recovery.md) 提供现状基线。阶段结束前完成以下六项。A.1–A.2、A.3–A.4、A.5 分别交付三条可独立走查的路径。

- [x] **A.1 合并恢复入口**　先扩展 T/employee.spec.mjs 已有断流用例，复现耗尽恢复次数后重新在线仍未同步。改 W/composables/useRunStream.ts，收敛 online、前台恢复和手动同步。校验身份和 generation，合并同一在途快照，限制超时、次数和退避。重新在线后只读同一 Run，POST 数保持 1。
- [x] **A.2 补齐网络界面与生命周期**　改 W/components/agent/Workspace.vue，收敛 resumePending，给长期无进度增加有界只读检查。区分网络恢复、登录失效、服务端中断。恢复期间旧卡只读，失去授权隐藏敏感内容，切会话或卸载后关闭旧流。复用 A.1 的用例验证至少一个迟到快照或 401 分支。
- [x] **A.3 核实行程助手发送**　先用 Playwright 拦响应，确保服务器已经创建 Run，再刷新。改 W/components/agent/Workspace.vue 的 attempt 恢复逻辑，用同标签页最小未决引用查原会话和 Run。只凭最新 Run 无法准确归因时提示“尚未确认”。原页继续支持用户按原键重试。检查仅生成一个 Run。
- [x] **A.4 核实审批提交流程**　沿 W/components/trip/Approval.vue、W/composables/useReimbursementActions.ts 和财务调用方定位原动作。复用 S/lib/demo-repository.ts 的 writeOnce 和现有审批读模型。丢响应后刷新原单，显示真实动作与审批阶段。再次打开时能查到已确认结果。若考虑新增回执查询，按 09 的可选接口评审处理。基础核实可先交付。断言重复操作未第二次改变预算和审计。
- [x] **A.5 安全处理中断 Run**　沿 S/lib/demo-repository.ts 的启动恢复、S/lib/demo-runtime.ts 错误投影、S/lib/conversation-input.ts 和 S/api/runs/index.post.ts 的关联重试核对保护条件。W/components/agent/Workspace.vue 对 interrupted、失败片段、原审批和完成结果提供不同去向。复用 T/demo.test.mjs 重启用例，验证活动 Run 中断、用户重试创建关联 Run、待审批仍走原 action。
- [x] **A.6 合并验收并交接**　使用同一套隔离数据按下表复跑。将具体结果与未验证项写入根 TASKS，并在实际改变路由或交互时更新 SPEC 与 DESIGN。交接时列出异常阶段、可执行的下一步和可信数据来源，供 V3.2 复用。

**轻检查**　日常跑当前失败反例。合并时执行 `pnpm typecheck`、`pnpm build`，再跑 `node --test apps/web/test/demo.test.mjs packages/shared/test/run-state.test.mjs` 与 `pnpm test:e2e employee.spec.mjs reimbursement.spec.mjs --workers=2`。若新增用例落在上述文件以外，只追加对应文件。记录隔离 Mock、浏览器视口和未验项。

| V3.2 开工前的三条验收 | 可观察结果 |
|---|---|
| 连续断流，恢复网络并回到前台 | 同一 Run 恢复显示，无并行快照和额外创建请求 |
| 服务端完成写入，响应丢失后刷新 | 查到实际业务状态，未知时明确标记，重复正式写入为 0 |
| 运行中重启，以及人工审批时重启 | 活动 Run 标记 interrupted，显式重试有来源，待审批沿用原 action |

## V3.2　可重启的隔离任务原型

进入条件为 V3.1A 三条验收通过。读取其恢复决策与回执约定，再定义跨天 Task 的检查点和租约。

- [x] **2.1 建隔离驱动入口**　新增 T/concierge-runtime.test.mjs 与 T/concierge-fixture.mjs，使用临时 SQLite 文件、独立目录、可推进时钟与可撤销合成 grant。验证改期到 12/23 后在 12/21 触发返回 `before_due`，无缺票提醒。
- [x] **2.2 实现任务仓储**　隔离 DDL 仅由 fixture 管理（`ISOLATED_CONCIERGE_DDL`）。在 S/lib/concierge/repository.ts 实现领取、提交、停止、撤权与租约回收；仅由隔离入口调用，未注册到 demo-migrations 或 Nitro。参数化 SQL，CAS 条件更新检查影响行数。
- [x] **2.3 实现单步推进**　新增 S/lib/concierge/driver.ts，注入时钟、授权校验、readFacts 与仓储。每次 tick 有界批量执行，无定时器、无 sleep、无模型调用，关闭重开 DB 不依赖内存状态。
- [x] **2.4 演练抢占**　在同一夹具依次跑通：12/21 `before_due` → 12/24 `resolve_evidence` → 重复唤醒去重 → 执行中补件 `superseded` → 崩溃重开 DB 并过期回收 `interrupted` → 重读确认结果输出 `preview` → 旧执行迟到提交影响 0 行 → 停止取消与撤权终止。
- [x] **2.5 交付可读轨迹**　测试打印紧凑合成轨迹（`attemptNo`、`leaseEpoch`、`trigger`、`outcome`、`reason`）。停在隔离实现，未开启正式调度（D6 边界保持关闭）。

**检查**　`node --test apps/web/test/concierge-runtime.test.mjs`、`pnpm typecheck`。预期无外部请求、无真实时间等待、无正式迁移、未动工作区 .data。演练结果只称为隔离验证。

## V3.3　Pi 只读解释与跟进预览

- [x] **3.1 先验证工具范围**　新增 `packages/ai-core/test/turn.test.mjs`：验证“帮我润色‘回来后提醒我报销’”归为 `office`（0 工具），“第二笔打车费为什么缺票？”开启 `receipt.issue_detail` 且不含 `trip.propose_change`，否定跟进不触发 `preview`，兼容旧 4 字段 JSON。
- [x] **3.2 补齐只读能力**　扩展 A/tools/trip-tools.ts、A/trip/turn.ts、A/trip/harness.ts 与 S/lib/demo-runtime.ts。`receipt.issue_detail`（模型名 `read_issue_detail`）仅在当轮 `consult + receipts` 且绑定行程时按轮次授入 `toolContext.capabilities`，不污染 `defaultAllowedCapabilities`；未挂载时注册表保持 `trip-tools-v1` 兼容。
- [x] **3.3 接通卡片链路**　P/protocol.ts 新增 `return_review` 块（`schemaVersion: 1`），W/components/agent/RunBlock.vue 复用 `ConciergeReviewCard` 渲染卡片与可选 `followUpPreview`。
- [x] **3.4 识别长期意图**　P/assistant.ts 的 `TurnPlanSchema` 新增可选 `followUp: 'preview' | 'status' | 'stop_preview'`，`turnPlanVersion` 升至 `turn-plan-v2`。“回来后帮我盯一下”只展示「预览 · 未开启后台任务」，“先别提醒了”不改库不取消审批。
- [x] **3.5 交付对话演示**　在 Chrome 390px + 生产构建产物（`NUXT_TRIP_MODE=mock`）跑通 `/trips?trip=TRIP-002`：发送“回来后帮我盯一下这趟的票”展示 `return_review` 与 `跟进预览`；发送“第2笔打车费为什么缺票？”经 `read_issue_detail(2)` 返回核验结果“打车（2026-11-25）（¥140.00）：已收到发票，但还缺对应的行程单，补传后即可继续核对。”。

**检查**　`node --test packages/ai-core/test/turn.test.mjs packages/ai-core/test/tools-gateway.test.mjs`、`pnpm typecheck`。本阶段完成后构建一次，再运行 `node --test apps/web/test/live-harness.test.mjs`。改动预算时追加 `node apps/web/test/run-budget.probe.mjs`。受控端不计真实 Live 效果。

## V3.4　用户授权的站内跟进

**进入条件**　D6 正式生产跨登录授权与自动后台调度尚未确认。本轮以**默认关闭开关**（`NUXT_CONCIERGE_ENABLED=false`、`NUXT_CONCIERGE_SCHEDULER_ENABLED=false`）交付完整代码路径，并在隔离环境（显式开启开关）跑通同一条端到端链路。外部推送与后台自动保存草稿仍不在范围。

- [ ] **4.1 收口批准项**　已新增不产生副作用的顺序迁移 `apps/web/server/demo-migrations/030-concierge-follow-ups.sql`（含 `concierge_grants`、`concierge_tasks`（含 `end_reason`）、`concierge_attempts`（含 `run_id`、`revision`）、`concierge_todos`）并在空库与已有迁移库验证；**待人工确认 D6 正式跨登录委托与期限后写入 SPEC**。
- [x] **4.2 正式仓储与命令**　`ISOLATED_CONCIERGE_DDL` 与 `030-concierge-follow-ups.sql` 1:1 对齐；实现 `apps/web/server/lib/concierge/service.ts` 及 `POST /api/trips/[id]/follow-ups`、`GET /api/follow-ups/[id]`、`POST /api/follow-ups/[id]/stop`、`POST /api/follow-ups/[id]/recheck`，全部写操作经 `writeOnce` 幂等封装，关闭开关时服务端返回 `403 CONCIERGE_DISABLED`，跨员工/跨租户返回 `404`。
- [x] **4.3 接事件**　在 `trip-actions.ts`（`plan_effective` 传 `newEndDate`）、`receipt-files.ts`（上传/重试完成 `evidence_changed`）、`receipt-ledger.ts`（`changeReceiptEvidence` `evidence_changed`）、`reimbursements.ts`（草稿/批量预审/审批动作 `claim_changed`）事务内调用 `notifyTripFollowUpChanged`，仅置脏活跃任务，回滚随业务事务撤销。
- [x] **4.4 接进程生命周期**　新增 `apps/web/server/lib/concierge/scheduler.ts` 与 `apps/web/server/plugins/concierge.ts`，默认关闭，仅当 `demoEnabled && conciergeEnabled && conciergeSchedulerEnabled` 时启动 30s 轮询，支持 `pause`/`resume`/`wake`/`stop`，关闭顺序为清闹钟、等在途批次完成、释放 DB 引用。
- [x] **4.5 接产品入口**　`home-tasks.ts` 归并 `waiting_user` 活跃跟进任务并与退回单按 `trip_id` 去重（`returnedTrips` 集合）；`trips/[tripId].vue` 接入 `ConciergeFollowUpPanel.vue`，员工可显式开启、查看首次/下次/上次检查时间、授权范围与可读 `处理记录`、手动 `立即核对`、随时 `停止跟进`（不影响已有报销与审批）；默认关闭时清晰提示「未启用后台调度」。
- [x] **4.6 本机端到端演示**　扩展 `apps/web/test/concierge-e2e.test.mjs`（构建后真实 Nitro 子进程 HTTP + SQLite 重启）与 390px 移动 Chrome 走查：默认关闭 `403`、双设备不同键并发开启仅 1 条活跃任务、同键重放取原回执、同键异体 `409 REQUEST_KEY_CONFLICT`、跨主体 `404`、`plan_effective` 改期、`POST /api/trips/TRIP-002/attachments` 补件、子进程重启后租约回收并拒绝旧执行器迟到写回（`rejected / changes=0`）、运行中停止撤销授权并拒绝迟到写回且保留原报销单状态与版本、全部纯检查 `runId=none`；390px 确认抽屉→开启→记录→首页去重→停止→重开抽屉均通过。

**检查**　`pnpm typecheck` 通过（0 错误），`pnpm build` 通过（17.8s），`pnpm --filter @travelflow/web exec node --test test/concierge-e2e.test.mjs test/concierge-runtime.test.mjs` **4/4**，`reimbursement.spec.mjs --grep "lost approval resolve" --workers=2` **2/2**，390px 移动 Chrome 走查通过（`scrollWidth === 390`，重开抽屉可打开）。详录见 [13-v3.4-follow-up-report.md](13-v3.4-follow-up-report.md)。正式生产启用仍受 `4.1` D6 确认及 `plugins/concierge.ts` 与 `demoEnabled` 解耦门槛阻塞；企微/飞书真机、生产委托代理与 `SIGKILL` 掉电待确认。

## V3.5　最小可运维交付

- [x] **5.1 先定位再做看板**　在 `concierge-e2e.test.mjs` 与 `FollowUpPanel.vue` 输出可读 `Task → Attempt → Run` 轨迹，逐条标明触发原因、结果、等待理由、下一步处理人与可选 `runId`（纯检查 `runId=none`，不伪造 Pi 节点）。
- [x] **5.2 补一组小型评测**　已在 `packages/eval/src/development.ts` 的 `businessChecks()` 接入 07 的五组对照（意图 / 资源 / 证据 / 时序 / 权限），未改动 `golden-v1` holdout 哈希，未从 `apps/web` 静态导入 Eval；`pnpm eval --split all --mode mock` **72/72**、E4 **108/108**、`businessChecks` **10/10 组全部通过**（`V3 主动助手 · 意图 2/2、资源 2/2、证据 2/2、时序 2/2、权限 1/1`）。
- [x] **5.3 做一次重启和恢复演练**　完成同 SQLite 文件真实 Nitro 进程重启演练（`staleClaim` 租约过期回收、标 `interrupted`、重读最新事实、旧租约迟到写回 `rejected / changes=0`），并在 `TASKS.md` 记录上线开关、暂停与恢复步骤。正式生产主机备份/恢复仍待外部部署环境就绪。
- [x] **5.4 总验收（本机 Mock / 受控端范围）**　本轮复验全部通过：`pnpm typecheck`（0 错误）、`pnpm build`（Client `1.62 MB` / Nitro `14.60 MB`）、`pnpm test`（**120/120**）、`pnpm eval --split all --mode mock`（**72/72**、E4 **108/108**、`businessChecks` **10/10 组**）、Playwright E2E 全量覆盖 **60/60**（全量跑 59/60，修复 `ai-console.spec.mjs:32` 正则竞态后复跑 `2/2` 通过；`v2-pages.spec.mjs` `2/2` 通过）；19/19 路由×视口（390px/320px/1440px）**0 条 hydration 告警、0 条 console 错误、0 处横向溢出、0 处闪光图标、19/19 严格单 `<h1>`**。`4.1` D6 正式跨登录委托、真实付费 Live DeepSeek、企微/飞书真机容器与目标 Linux 生产主机代理仍列为外部未验项。

```text
pnpm typecheck
pnpm build
pnpm test
pnpm test:e2e --workers=4
pnpm eval --split all --mode mock
```

## 接力记录格式

每次完成在 TASKS 追加一条，引用本目录和编号。记录“用户现在能完成什么 / 实际改动入口 / 为什么这样分层 / 哪个反例能推翻错误方案 / 模式、工具版本、命令、结果 / 未验证项及原因 / 下一编号”。只有留下可核对证据才勾选对应项。无需为每个小改动新增报告、截图集或重复跑整仓。
