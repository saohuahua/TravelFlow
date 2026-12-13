# 个人偏好、行程记忆与主动提醒 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户能查看本轮采用的偏好，临时覆盖不会污染其他行程。

**Architecture:** 分层读取显式偏好、当前行程和本轮约束。先做本轮内存与站内提醒预览，再按授权持久化。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 依赖 [02](./02-home-inbox.md)、[05](./05-intent-routing.md)。核对 SPEC §2–3、§8，DESIGN §1，TASKS §3B。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D5 未确认禁止跨会话持久化个人偏好。D6 未确认不访问日历、邮件或发送消息。

---

## P2 · 业务价值与选择

用户不必每次重述晚归偏好。能看到何时采用、为什么采用和如何仅本次忽略，是信任长期记忆的前提。

全文检索历史对话容易误用过期例外。显式的偏好字段更容易修订和删除，第一版只支持最晚抵达时间和是否偏好原酒店。

## 文件与职责

- `packages/ai-core/src/trip/context.ts` 和新增 `packages/ai-core/src/trip/preferences.ts` 管理上下文优先级，`packages/ai-core/test/trip-change.test.mjs` 验证。
- `apps/web/app/pages/profile.vue`、`apps/web/server/api/me/preferences.patch.ts`、`packages/shared/src/protocol.ts` 当前只支持 compact，保留旧请求。
- `apps/web/server/api/home.get.ts` 与 `apps/web/app/components/agent/Workspace.vue` 展示偏好标签与提醒。`apps/web/test/employee.spec.mjs` 覆盖双端。

## 实现路径

### 读取规则与数据结构

```ts
type TravelPreference = {
  key: "latestArrivalMinute" | "preferSameHotel"
  value: number | boolean
  scope: "turn" | "trip" | "personal"
  version: number
  expiresAt?: string
}
```

采用相同类型的严格 Zod 分支。分钟限制 0–1439，酒店偏好为布尔值。以抵达地当地时间解释；时区未知则询问。0 和 false 都是有效值。D5 通过后在 apps/web/server/demo-migrations 增加下一顺序号的 travel-preferences.sql，主键为租户、员工、偏好键，字段包含值、版本、确认时间、过期时间。行程级记录还需 tripId，不能用空键跨作用域复用。

### 冲突顺序

法规与已确认业务约束始终先校验。用户偏好内部按本轮明确值 → 当前行程 → 个人长期偏好 → 无偏好取值。批准记录、凭证和预算不能经压缩变成偏好。

### UI 与存储边界

profile 现有 compact 请求使用严格 PreferenceSchema。D5 通过后独立增加 `apps/web/server/api/me/travel-preferences.get.ts` 与 `apps/web/server/api/me/travel-preferences.patch.ts`，从服务端身份取得 owner。保存用 `{key,value,expectedVersion}`，删除为显式操作；相同操作者和幂等键仅应用一次。读取只返回有效的本人字段。跨端删除时清除客户端缓存，新请求不能从历史摘要恢复已删除偏好。

### 1 · 显式偏好覆盖

在 preferences.ts 新增 resolvePreference，调用方先按本人、行程、有效期筛选。

- [x] 本轮明示的最晚抵达时间、酒店条件可逐项临时调整。隔离夹具验证逐键来源、过期、跨账号与删除后重新解析。
- [ ] D5 确认后接入存储。用 `const chosen = turn ?? trip ?? personal` 逐键取值，同时携带选中来源。UI 在结果旁显示“采用个人偏好 · 本次忽略”。本轮不写个人档案。D5 后才提供显式保存、单项修改和删除，版本冲突 409 要求重读，不覆盖 compact。删除后使派生缓存失效并在新 Run 验证不再注入。

**回退** 关闭偏好注入，保留查看、删除和原显示设置。

### 2 · 主动提醒预览

先消费 02 的真实待办，接入 06 后才按有效报价或行程时刻计算新提醒。

- [x] 按业务 ID、消息类型、版本去重。触发点为新增待补件、确认失效、已明确的会议时间冲突。只有证据充分时显示“需要重新规划”，无航班时刻不推测误机。提醒点击定位原资源，读取后重新验证状态。用户已处理即移除，外发见 15。

**回退** 只显示正本待办。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 显式偏好覆盖**　`node --test packages/ai-core/test/trip-change.test.mjs`

个人 22:00、本次允许 23:40、另一次恢复 22:00；审批例外不串入，切换员工不串读。

**2 · 主动提醒预览**　`pnpm build && pnpm test:e2e employee --workers=1`

同一事件重复推送只一项，处理后返回首页消失，未授权时网络没有外发。
