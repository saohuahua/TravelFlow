# 04 · 税务验真、财务打款、主动推送与真实交通源（Track B）

> **Goal:** 将系统的“本地算清”真正连接到企业外部可信世界：发票税务验真、ERP 入账打款回写、D6 企微/飞书主动通知，以及真实航班/铁路动态。

**前置依赖:** 需确认 [DECISIONS.md](../2026-12-12-travelflow/DECISIONS.md) 中的 D3 / D4 / D6 业务口径，并获取对应第三方接口凭据与合规授权。

---

## A. 发票税务查验（区分“识图”与“验真”）

- [ ] **状态与迁移**（`apps/web/server/demo-migrations/028-external-verification-payout-outbox.sql`、`packages/shared/src/receipt.ts`）：
  - 为每份发票凭证增加独立的 `taxVerifyStatus: 'unverified' | 'verifying' | 'valid' | 'invalid' | 'cancelled' | 'unavailable'` 与 `verifiedAt`、`verifySource` 字段。
  - **严守边界**：VLM 字段提取成功只代表 `fact` 就绪，绝不能自动标为 `taxVerifyStatus = 'valid'`；国税/第三方验真服务失败时保留凭证与人工核对路径。
- [ ] **验真适配器**（`apps/web/server/lib/tax-verification.ts`）：抽取发票代码、号码、开票日期、校验码/不含税金额（仅传验真最小必需字段，不外传原图或员工姓名），按 `attachmentId + attempt` 幂等缓存查验结果；发现红冲/作废/抬头税号不符时，在 `ReceiptPrecheck` 与财务三栏中以阻断级风险提示标红。

## B. ERP 入账与银企打款回写（拆分 `approved` 与 `paid`）

- [ ] **报销终态扩展**（`packages/shared/src/receipt.ts`、`SPEC.md`）：在既有六态基础上，明确区分财务审核通过（`approved`）与出纳/银企打款完成（`payout_pending` → `paid` / `payout_failed`），彻底消除员工把“已通过”误以为“已打款”的预期偏差。
- [ ] **ERP / 打款适配器与对账单号**（`apps/web/server/lib/erp-payout.ts`、`apps/web/server/api/webhooks/payout.post.ts`）：
  - 报销批准事务提交后，在事务外投递 ERP 记账凭证任务（携带幂等单号）；接收银企回调验签后幂等更新 `paidAt`、`voucherNo` 与冲抵借款金额。
  - 员工在「查进度」与首页通知中可见真实打款流水号与到账时间，未打款时如实展示「已通过，待财务制单付款」。

## C. D6 企微 / 飞书主动消息推送（Transactional Outbox）

- [ ] **Outbox 投递表与调度**（`028-external-verification-payout-outbox.sql`、`apps/web/server/lib/notification-outbox.ts`）：
  - 支持四类高价值站外触达：财务退回补件、行程变更获批/被拒、报销付款到账、临近出发节点提醒（依据本人提前量设置）。
  - 业务命令提交同一事务写入 Outbox 记录（含去重键 `dedupeKey`、`recipientActorId`、脱敏摘要载荷——绝不发送原票、敏感金额明细或对话原文）；后台轻调度器带租约锁与退避重试，支持用户退订与频控。

## D. 真实航班 / 铁路动态源与 TMC 预订同步

- [ ] **接入 `08` 实时通道**（`apps/web/server/lib/trip-updates.ts`）：为已实现的 `flight` 与 `rail` 适配器接入真实企业商旅/航旅数据源（在服务端白名单域名与凭据管理下运行，仅传航班号/车次与日期，不传员工 PII）。
- [ ] **TMC 订单状态只读同步**（可选）：若企业已接入 TMC，定时或按需拉取真实出票/改签状态与实际退改费，作为 `TripOverview` 的只读外部事实源，提示“已由 TMC 出票”而非模型猜想。

## E. 本篇验收

- [ ] 隔离契约测试：`tax-verification.test.mjs`（红冲/作废阻断、税号不符标红、验真超时降级）；`erp-payout.test.mjs`（重复回调幂等、`approved` 与 `paid` 严格分离）；`notification-outbox.test.mjs`（撤权/离职拦截推送、退订生效、崩溃恢复不重发）。
- [ ] 联合试点租户验证：完成一次“员工提交 → 税务验真通过 → 财务批准 → 收到企微通知 → 模拟/测试打款回写”全链路闭环。
