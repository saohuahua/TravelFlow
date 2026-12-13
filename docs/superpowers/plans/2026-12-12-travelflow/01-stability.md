# 计算一致性、审批同步与首屏性能 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让增量结果等于全量计算，审批后员工无需刷新，工作台减少重复等待。

**Architecture:** 先守住计算与事务，再刷新读模型。历史计算快照保持原值。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## 2026-12-12 本地实施记录

六节点单字段对照、双身份审批和终态轨迹计数通过。工作台并行读取独立数据，当前轨迹由父组件请求一次并传给消息组件。首次回执已匹配概览时复用现有结果。 [验收记录与环境限制](../../../../TASKS.md#travelflow-01-04)。勾选范围为本地实现和主路径验收，未覆盖的环境与专项检查见记录。

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 可直接开始。核对 SPEC §2、§6，DESIGN §3–4，TASKS §3B。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- 修复既有不变量不改变计费公式。跨业务版本复用或改变预算占用规则需 D2。

---

## P0 · 业务价值与选择

员工看到“已批准”却仍按旧日期安排返程，可能再次提单。审批成功到界面一致的时间、同一申请重复待办数、缓存与全量计算分差，是这轮最有价值的三个指标。

整页刷新能短期恢复，但会丢失输入和阅读位置。轮询会在同一页面反复读库。推荐复用 Run 终态与回执触发定向重读，并在重新聚焦时兜底。先解决已复现的数据分歧，再考虑跨页面通知。

## 文件与职责

- `packages/ai-core/src/trip/calculate.ts` 与 `packages/ai-core/test/trip-change.test.mjs` 管理缓存键与全量对照。
- `apps/web/app/components/agent/Workspace.vue`、`apps/web/app/composables/useRunStream.ts` 管理选中范围和状态。新增 `apps/web/app/composables/useTripRefresh.ts` 统一刷新。
- `apps/web/test/trip-approval.spec.mjs`、`apps/web/test/trip-comparison.spec.mjs` 验收双身份与请求计数。

## 实现路径

### 改动边界

| 触发 | 读取与合并 | 保持不变 |
|---|---|---|
| 员工确认，仍待财务 | 最新 Run、变更单和待办 | 正式金额、余额和日期 |
| 最终批准 | GET /api/trips、/api/trips/:id/overview、/api/home 对应缓存 | 已保存计算快照与历史消息 |
| 拒绝、失效、已过期 | 正本状态、可用动作、待办 | 正式行程与预算 |
| 跨标签恢复 | 页面可见时仅对过期待审上下文重新读取 | 输入草稿、滚动位置 |

1. 在 Workspace 解构 useAsyncData 时保留 refreshTrips 和 refreshOverview。以员工身份、tripId 及最后一次已处理 actionId 为刷新范围，清理 employee-home，活跃首页用 refreshNuxtData。跨账号清空在途记录。
2. 对 `snapshot.approvals` 观察终态变化。员工动作 applied 可能仅代表已送财务，最终结果由 overview 的 changeRequests 与正式版本决定。旧请求返回前核对 selection 序号和 tripId。刷新失败不要写入已完成去重标记。
3. 将轨迹监听从每次返回新数组的 getter 换成 `watch([() => snapshot.value?.runId, () => snapshot.value?.revision, () => snapshot.value?.status], handler)`。同 key 复用 Promise，完成后 finally 清理，旧请求不得清掉新 Promise。
4. 记录同一构建的对照。历史观察为 100ms 人工延迟下 5 次请求依次在约 0/111/232/341/453ms 发起。测量时固定浏览器、缓存策略、登录态与延迟，分开记录冷启动和站内跳转。

### 刷新实现要点

- 监听 `[runId, branchId, revision, approvals.map(a => a.actionId + "/" + a.status).join(",")]` 的值变化，不能使用 lastSeq 作为刷新条件。进度事件不影响行程读模型。
- 同一动作 pending→applied 会沿用 actionId，去重键还要包含 status。多个终态一起到达时合并到一次刷新。Promise.allSettled 后检查 useAsyncData.error，成功才写已处理标记。
- 首次进入就已批准时，优先使用新获取的 overview，避免第二次拉取。A→B→A 切换依赖递增的选择序号，不能只验证 tripId。

### 1 · 补全杂费依赖

在 trip-change.test.mjs 复用 baseline、constraints、policy 与 recalculateTripChange。

- [x] 将 keys.incidentals 改为 `JSON.stringify([baseline.incidentalsFen, baseline.extraIncidentalsDayFen])`。逐项比对六节点读取字段与键。追加单变更用例覆盖两种报价、每日杂费、改签费、日期、规则版本、预算及余额。

**回退** 回退优先禁用有问题的节点复用，继续全量计算。

### 2 · 批准后同步业务上下文

接入 Workspace 的 trips 和 tripOverview refresh，按当前 runId、branchId、tripId、actionId 去重。

- [x] 在实时摘要外包 `<section aria-label="最新行程">`。检测最终生效回执，新读行程、项目池、概览并使首页缓存失效。等待财务时不提前更新。首次加载终态也校准，切换分支丢弃迟到响应。读失败标记数据未刷新和重试入口，禁止重发批准。

**回退** 撤回界面刷新逻辑时保留回执和手动刷新。

### 3 · 消除请求瀑布与竞争

在 trip-comparison.spec.mjs 首个用例中，发送消息前监听轨迹 GET。

- [x] 鉴权后同批创建 useAsyncData，再 Promise.all 等待。已知 tripId 时直接取概览，否则先确定归属。按身份、Run、revision、终态复用在途 Promise，watch 使用多个独立 source，切换清空并取消旧请求。延迟 A 后切 B 验证不串。

**回退** 若并行化失败，退回逐项加载并保留去重。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 补全杂费依赖**　`node --test packages/ai-core/test/trip-change.test.mjs`

每案对比完整 result，包括费用行和证据。只改报价仍重算 hotel、policy、budget。新版本必须拒绝旧缓存。

<details><summary>可复用的断言片段</summary>

新增同版本扰动测试，专门验证函数依赖，不在数据库绕过版本。

```js
test("incidentals invalidate the cached budget", () => {
  const { schedule } = resolveTripChange(baseline, constraints)
  const run = (b, prev) => recalculateTripChange(b, schedule, "agreement", policy, undefined, prev)
  const changed = { ...baseline, incidentalsFen: 41000 }
  const cached = run(changed, run(baseline))
  assert.deepEqual(cached.result, run(changed).result)
  assert.equal(cached.result.nodes.budget.totalFen, 347000)
  assert.deepEqual(cached.recomputed, ["incidentals","policy","budget"])
})
```

</details>

**2 · 批准后同步业务上下文**　`pnpm build && pnpm test:e2e trip-approval --workers=1`

验证拒绝、两次相同回执、断线恢复、第二账号批准，预算仅扣 960 元一次。原试算显示当时的基线。

<details><summary>可复用的断言片段</summary>

在 trip-approval.spec.mjs 原用例财务批准后、员工离开原页面之前增加桌面断言。移动端打开行程信息抽屉验证同一数据。

```js
if (info.project.name === "desktop") {
  const summary = page.getByRole("region", { name: "最新行程" })
  await expect(summary).toContainText("3,460")
  await expect(summary).toContainText("12月5日")
  await expect(summary).toContainText("4,040")
}
```

</details>

**3 · 消除请求瀑布与竞争**　`pnpm build && pnpm test:e2e trip-comparison --workers=1`

独立列表请求时段重叠，单次终态自动轨迹最多一次。预热后 30 次，从导航到输入可用报告 P50/P95、请求数和失败数。

<details><summary>可复用的断言片段</summary>

对同一终态计数。额外给三个独立列表接口各加 100ms 延迟，记录开始和结束时间。

```js
const seen = []
page.on("request", r => {
  if (new URL(r.url()).pathname.endsWith("/trajectory")) seen.push(r.url())
})
// 在原用例首次渲染方案并收到最新会话详情后、刷新前断言
await expect.poll(() => seen.length).toBeGreaterThan(0)
expect(seen).toHaveLength(1)
```

</details>
