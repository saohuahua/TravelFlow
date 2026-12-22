# 03 · 多级审批矩阵与转交（Track B，企业 SSO 暂缓）

> **Goal:** 基于现有服务端人员与角色体系，建立可配置的多级业务审批路由、加签与在职代理转交能力。
>
> **范围说明（2026-12-18 确认，2026-12-22 并入 06 Phase 2）：** 企业真实身份 SSO（企微/飞书/OIDC）与组织架构自动同步本阶段**暂不做**，继续沿用现有服务端会话与受控账号/人员表推进；本地多级审批路由与代理转交已提前并入 [06-v2-product-refinement.md](06-v2-product-refinement.md) Phase 2（与 `028-tenant-config-and-templates.sql` 配置后台联动）。

**前置依赖:** 需确认企业内部审批流路由规则（如直属主管、部门预算负责人、财务稽核、高额特批的金额与超标阈值）。

---

## 暂缓项（本阶段不实施）

- **企业 SSO 登录（企微 / 飞书 / OIDC OAuth 回调与令牌映射）**：暂缓，保持现有受控账号登录体系。
- **组织架构与人事系统自动同步（Webhook / 定时增量对账）**：暂缓，人员部门、职级与汇报关系直接由现有 `demo_people` / 扩展字段维护。

---

## A. 人员汇报关系扩展与多级审批矩阵

- [ ] **数据迁移**（`apps/web/server/demo-migrations/027-approval-chain.sql`）：
  - 在人员或审批扩展表中补充直属主管引用（`manager_actor_id`）与审批节点实例表（`approval_steps`：`action_id, step_order, required_capability, assignee_actor_id, status, decision_note, delegated_from, decided_at`）。
- [ ] **审批路由求值器**（`packages/ai-core/src/trip/approval-routing.ts`）：
  - 支持按规则配置多级链路，例如：
    - 预算内行程变更 → 直属主管审批；
    - 超预算或不可抗力特批 → 直属主管 → 部门预算负责人 → 财务稽核；
    - 报销核销 → 财务稽核（高额例外加签财务复核人）。
  - 每次节点流转复用 `PendingAction` 的 `payloadHash`、`expectedVersion` 与 `Idempotency-Key`：前一节点 `approved` 后在同一 SQLite 事务内激活下一节点 `pending`，任一节点 `rejected` / `returned` 终止或退回给员工。

## B. 审批工作台、意见批注与代理转交

- [ ] **多角色审批视图**（`app/pages/approvals.vue` 或扩展 `/finance` 为「审批工作台」）：
  - 区分「待我审批」「我发起的审批进度」「历史已办」，展示当前停留在哪一审批节点、前序节点审批人与批注。
  - 支持填写审批意见、退回指定节点，以及在权限允许范围内的代理转交（同一事务写入 `AuditEntry` 不可变审计记录，严禁自己批自己）。

## C. 本篇验收

- [ ] 单测：`approval-chain.test.mjs`（多级顺序推进、越级/自批拦截 403、并发同级幂等与版本冲突 409、转交后原处理人不再可操作）。
- [ ] E2E：走通「员工提交超预算变更 → 主管节点审批 → 激活财务节点 → 财务最终批准 → 行程与预算池更新」全流程。
