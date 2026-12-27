# 行智 · TravelFlow · 产品化完善与生产交付执行计划

编制日期：2026-12-18。基于已完成 01–10 对话助手、全站 UI 收口与外部动态框架的本地基线（当前校验：`pnpm test` 94/94、`pnpm test:e2e` 52/52）。**本目录为后续产品化打磨与正式生产落地的拟执行计划**，执行时以 [AGENTS](../../../../AGENTS.md)、[SPEC](../../../../SPEC.md)、[DESIGN](../../../../DESIGN.md)、[TASKS](../../../../TASKS.md) 及 [决策边界 D1–D8](../2026-12-12-travelflow/DECISIONS.md) 为约束基准。

---

## 一、双轨交付全景

为避免产品能力打磨被外部商务/运维条件阻塞，将后续工作拆为 **Track A（零外部合同阻塞，本机/隔离环境可直接交付验收）** 与 **Track B（依赖企业租户、第三方供应商或运维基础设施）** 两条并行轨道：

| 轨道 | 编号 | 文档与主题 | 核心交付物与可验收目标 | 关键依赖 / 决策门禁 |
|---|---|---|---|---|
| **总执行主线** | **06** | **[V2 二次产品化改造总纲（推荐入口）](06-v2-product-refinement.md)** | 整合 01/02/本地 03 与国内真实业务刚需，分 Phase 1（P0）/ Phase 2（P1）/ Phase 3（P2）推进；采用**重执行、轻测试**节奏，由主对话统一负责各阶段验收 | 零新增付费 API；SSO/组织同步暂缓；ESG/AI 自证包已砍掉 |
| Track A | 01 | [员工侧体验与流程闭环升级](01-employee-flow-upgrades.md) | 规划草稿一键转出差立项、智能票夹自动匹配归类、报销单/对账 `@media print` 专用打印排版、长列表分页与国际多币种口径预备 | 无外部依赖；转立项复用 HITL 命令与幂等事务（已并入 06） |
| Track A | 02 | [财务风控效率与 AI 运营闭环](02-finance-ai-ops.md) | 财务「合规绿灯池」批量初审、疑似重复票据并排举证对比、部门/项目消费看板、失败 Trace 脱敏转 Eval 回归集、通道成本与延迟告警面板 | 批量初审严守逐单版本/哈希校验；Eval 沉淀严守 D7 脱敏边界（已并入 06） |
| Track B（本地部分并入 06） | 03 | [多级审批矩阵与转交（SSO 暂缓）](03-enterprise-auth-approval.md) | 基于现有服务端账号与部门/职级表的多级审批路由（主管 → 预算负责人 → 财务 → 特批）与转交/加签（企业真实身份 SSO 与组织同步已确认暂不做） | 并入 06 Phase 2（`027`），无需等 SSO |
| Track B（暂缓） | 04 | [税务验真、财务打款、主动推送与真实交通源](04-external-finance-integrations.md) | 国税发票验真（区分抽取/验真）、ERP 入账与打款回写（`approved` → `paid`）、D6 企微/飞书 Outbox 消息卡片推送、TMC/航班铁路实时源 | 需外部接口合约、D3/D4/D6 正式拍板 |
| Track B（暂缓） | 05 | [制度发布流、真实票据评测与生产上线](05-policy-ops-and-production.md) | 正式制度版本发布后台（草案 → 沙盒 → 发布）、扫描件 PDF OCR 与真实脱敏票据批量评测、容器化备份清理、Linux/HTTPS/企微飞书真机上线 | 需真实脱敏票面样本、目标主机/持久卷与域名证书（轻量本地配置页提前并入 06 Phase 2） |

---

## 二、推荐实施顺序

1. **优先按 [06-v2-product-refinement.md](06-v2-product-refinement.md) 三阶段推进（Phase 1 → Phase 2 → Phase 3）**：采用“重执行、轻测试”策略，每阶段先完成功能闭环与轻检查（`pnpm typecheck` + 关键不变量单测），再交由主对话统一验收与回填 [TASKS](../../../../TASKS.md)。
2. **明确范围裁剪（2026-12-22 确认）**：
   - **砍掉**：ESG 碳排看板、AI 治理自证包；
   - **降级**：出差成果小结改为报销单内**完全可选的 1 句话备忘**；
   - **暂缓**：企业真实身份 SSO 与组织自动同步、付费税局验真、ERP 直连、真实付费机酒 API、Linux 外部反代上线。

---

## 三、跨篇工程约束与数据库规划

- **迁移编号顺延**：当前仓库最后一号迁移为 `apps/web/server/demo-migrations/024-trip-updates.sql`。后续统一顺序（开工前仍须核对分支最新编号，禁止同号冲突）：
  - `025-smart-wallet-inbox.sql`（智能票夹/万能入口、数电票原生解析字段、红冲关联、`payment_method`、津贴明细、打车成对状态；供 06 Phase 1 / 01 使用）
  - `026-finance-batch-and-eval-inbox.sql`（异常画像、抽检 `sampling_seed`、退单凭证批注、批量初审回执与 Eval 待审脱敏候选；供 06 Phase 1 & Phase 3 / 02 使用）
  - `027-approval-chain.sql`（多级审批节点与转交/代理审计表；供 06 Phase 2 / 03 使用，SSO 暂不实施）
  - `028-tenant-config-and-templates.sql`（开票抬头、可视化差标/津贴/关账日/抽检率配置、Excel/CSV 导账模板与冷启动引导态；供 06 Phase 2 使用）
  - `029-eval-dev-candidates.sql`（脱敏 Eval `dev` 回归候选表，DB 级 `CHECK (split = 'dev')` 锁定冻结 `holdout`；供 06 Phase 3 使用）
  - `030-external-verification-payout-outbox.sql`（外部验真、ERP 打款与 D6 消息投递 Outbox；供 Track B 04 使用）
  - `031-policy-publishing-and-retention.sql`（正式制度发布流与生产留存清理策略；供 Track B 05 使用）
- **不变式守则**：
  - 所有新表必须带 `tenant_id` 与严格索引，继续使用 `node:sqlite` 参数化 SQL + 顺序迁移 + 短事务（外部 HTTP/OCR/模型调用一律在事务外）。
  - 浏览器侧只依赖 `@travelflow/shared`；`apps/web` 严禁静态引入 `promptfoo` 或 `packages/eval` 内部实现。
  - 模型不决定业务金额、税真伪、审批路由或打款状态；任何正式写入均需走幂等命令、`expectedVersion` 与服务端授权校验。

---

## 四、可直接交给开发 AI 的任务指令

> 在 TravelFlow 仓库按 [2026-12-18-product-delivery](README.md) 中首个未勾选的批次执行。先读 [AGENTS](../../../../AGENTS.md)、[SPEC](../../../../SPEC.md)、[DESIGN](../../../../DESIGN.md) 与 [TASKS](../../../../TASKS.md) 对应边界，检查工作区现有实现与最新迁移号。对每一项改动：先写可失败的隔离测试或反例固定边界（含跨租户、版本冲突与幂等重试），再实现后端接口与前端界面。完成后运行 `pnpm typecheck`、`pnpm build`、`pnpm test` 与对应 `pnpm test:e2e`，回填本目录计划勾选状态以及 [SPEC](../../../../SPEC.md) / [DESIGN](../../../../DESIGN.md) / [TASKS](../../../../TASKS.md)。涉及 D1–D8 中尚未拍板的业务规则时，仅保留隔离夹具或显式开关，不擅自改变生产默认语义。
