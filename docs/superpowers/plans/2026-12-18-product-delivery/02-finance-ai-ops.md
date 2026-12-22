# 02 · 财务风控效率与 AI 运营闭环（Track A）

> **Goal:** 让财务从逐单人工点审升级为“合规绿灯批量通过 + 高风险聚焦核对”，并打通 AI 控制台“线上脱敏失败 → 人工核对 → Eval 回归集”的工程闭环。

**前置依赖:** 财务三栏工作台、`/ai` 控制台 Trace/Eval/Sandbox 已就绪；严守 D7 脱敏边界，不外泄原票、提示词与模型私有推理。

---

## A. 财务「合规绿灯池」与批量初审

- [ ] **绿灯判定规则**（`packages/ai-core/src/receipt/auto-triage.ts`）：纯函数判定报销单是否符合“低风险绿灯”条件：
  1. 报销状态为 `submitted` 或 `resubmitted`；
  2. 所有已入账费用事件均为 `confirmed`，无 `missing`、无 `conflicts`、无 `warnings`；
  3. 报销总额 `<=` 行程批准预算且未触发同人/同行人重复嫌疑；
  4. 无未处理的孤立票据或未关联附件。
- [ ] **批量确认接口**（`apps/web/server/api/finance/reimbursements/batch-approve.post.ts`）：
  - 接收 `items: { caseId, expectedVersion }[]` 与 `Idempotency-Key`；服务端在逐单校验财务项目授权、绿灯条件与版本号后，于独立事务中逐笔推进并生成 `AuditEntry`（记录“批量合规初审批准”）。
  - 任一单据在并发期间失去绿灯资格或版本冲突，跳过或返回逐条明细回执（`approvedIds`、`skipped: { caseId, reason }[]`），绝不盲批高风险单据。
- [ ] **财务队列 UI**（`app/pages/finance/index.vue`）：报销队列增加「仅看低风险绿灯」快捷筛选、多选复选框与「批量合规批准（N 笔）」确认弹窗（列出单号与总金额二次确认）。

## B. 疑似重复票据并排举证视图

- [ ] **并排举证接口**（`apps/web/server/api/finance/cases/[caseId]/duplicates.get.ts`）：按财务授权项目范围，返回触发重复嫌疑的当前凭证与历史/同行人对照凭证的脱敏摘要（脱敏掩码票号、金额、服务日、所属单据号与提交时间，跨项目无权单据仅返回必要脱敏风险标记）。
- [ ] **并排对比组件**（`app/components/finance/DuplicateCompare.vue`）：在 `finance/cases/[caseId].vue` 中栏风险提示点击「查看重复对照」时展开 Sheet/Modal，左列当前凭证字段与原件预览、右列对照凭证摘要，支持财务直接标记「确认重复（排除/退回）」或「核实为独立消费（放行）」。

## C. 财务预算消耗分析与超标看板

- [ ] **聚合读模型**（`apps/web/server/api/finance/analytics.get.ts`）：按授权项目统计月度预算池使用率、交通/住宿/杂费占比、超标申请频次与退回原因分布（仅读取已授权项目，严格租户隔离）。
- [ ] **可视化面板**（`app/pages/finance/index.vue`）：复用 `VizSegmentedBar`、`VizRuleHeatmap` 或原生响应式柱状图展示部门/项目超标分布，点击图例可联动筛选下方审核队列。

## D. AI 运营：失败样本脱敏转 Eval 与通道健康看板

- [ ] **数据迁移与接口**（`apps/web/server/demo-migrations/026-finance-batch-and-eval-inbox.sql`、`apps/web/server/api/ai/eval/candidates/`）：
  - 新增 `demo_eval_candidates` 表，允许 `eval.run` + `trace.read` 管理员从失败/降级/异常 Trace 中选取某轮交互，由服务端执行**白名单脱敏投影**（剥离姓名、真实订单号、原图与系统提示词，保留脱敏场景摘要、输入参数、规则快照与预期断言模板）。
  - 管理员核对期望值后可将其纳入开发回归集（`split: 'dev'`），**严禁**直接修改冻结留出集（`holdout`）。
- [ ] **通道成本与健康监控**（`apps/web/server/api/ai/metrics.get.ts`、`app/components/ai/Eval.vue` / `Trace.vue`）：在 `/ai` 顶栏或概览卡按模式（`live` vs `mock` 严格分开，绝不混算）展示近 7 日各通道（`trip_agent` / `policy_rag` / `receipt_vision`）请求成功率、P50/P95 延时、429/超时分布与实测 Token 统计。

## E. 本篇验收

- [ ] 单测：`finance-batch.test.mjs`（绿灯判定边界、高风险单据拒绝批量通过、并发版本冲突部分成功回执）；`eval-candidate.test.mjs`（脱敏校验、禁止写入 holdout、权限隔离）。
- [ ] E2E：`reimbursement.spec.mjs` 扩充“合规绿灯批量通过”与“重复票据并排举证”；`ai-console.spec.mjs` 验证失败 Trace 生成脱敏回归候选（`mock` 与 `live` 口径分列）。
