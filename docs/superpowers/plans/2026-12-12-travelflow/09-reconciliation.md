# 计划、批准方案与实际费用对账 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 解释费用差异及证据缺口，精确追溯到批准版本。

**Architecture:** 先构造只读差异视图。按授权费用事件去重，原计划、批准额、实际发生、可报额各自独立。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

**2026-12-13 本机实施**　预检及送审快照复用 buildReconciliation，按版本核对生效审批，分类差异可定位费用事件和原批准计算。原计划没有订单级预订明细，当前只做分类汇总，不推定一一对应。旧快照不倒填，新类型手工关联待 D3。 [验收记录](../../../../TASKS.md#travelflow-08-10)

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 依赖 [01](./01-stability.md)、[08](./08-receipt-workbench.md)。核对 SPEC §2、§5、§8，DESIGN §3，TASKS §4。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D3 前不改变报销资格或审批结果。退款抵扣、押金与分摊仅列疑点。

---

## P0 · 业务价值与选择

一次行程可能改签两次，一条已批准记录不能证明所有改签都获批。按事件给出差异来源，能避免财务重复翻找多个版本，也能帮助员工在提交前补齐证明。

按行程总额比较实现最轻，但正负差异会相互抵消。文件级对比会把支付和发票重复计入。推荐以消费事件为单位对齐批准快照，无法唯一对应时保持待核对。

## 文件与职责

- `apps/web/server/lib/receipt-ledger.ts`、`apps/web/server/lib/trip-actions.ts`、`apps/web/server/lib/trip-store.ts` 回溯业务版本。新增 `apps/web/server/lib/reconciliation.ts` 组装授权投影。
- `apps/web/app/pages/trips/[tripId].vue`、`apps/web/app/pages/finance/cases/[caseId].vue` 复用新增 `apps/web/app/components/trip/Reconciliation.vue`。`apps/web/test/reimbursement.spec.mjs` 验收。

## 实现路径

### 字段来源与联动

| 输出 | 正本 | 缺失处理 |
|---|---|---|
| 原计划 | 首次有效冻结 baseline | 标未留存，不用当前行程倒推 |
| 批准方案 | 实际生效的批准载荷和 calculationId | 仅有申请显示待批，不作批准 |
| 实际发生 | 去重确认的 ReceiptEvent.amountFen | 缺项单列，展示已核对部分 |
| 可报金额 | 原预检 eligibleFen | 不从差额推断是否可报 |
| 归因 | 事件、证据、批准版本及规则锚点 | 无唯一匹配给出人工核对入口 |

1. 新增只读 `buildReconciliation`，只消费已经按当前角色过滤的快照和事件。以基线版本、审批生效版本构成连续链；对断链和同类多个候选明确返回 ambiguous，禁止取最后一笔代替。
2. 费用分组先对齐交通、住宿和杂费。现有三类与票据五类不能一一对应的项单列未分配。逐行输出 approvedFen、actualFen、eligibleFen、deltaFen、evidenceIds 和匹配原因；未确认的金额不参与“最终差额”。
3. 点击某行定位费用时间线和批准依据。对于 2500→3460→3720 的合成场景，分别显示已批准变动 +960、后续差异 +260。多个文件组成同一消费时文件数不影响合计。
4. 加入“当初选另一方案”只读对比，使用当时冻结报价，明确为反事实估计，不能把未选择方案视为实际节省。用户修正凭证后重读最新快照，历史列不动。

### 对账模块边界

```ts
type ReconciliationLine = {
  category: "transport" | "hotel" | "incidentals" | "unallocated"
  status: "matched" | "ambiguous" | "missing" | "conflict"
  baselineFen: number | null
  approvedFen: number | null
  actualFen: number | null
  eligibleFen: number | null
  deltaFen: number | null
  eventIds: string[]
  evidenceIds: string[]
  calculationId?: string
}
```

分别通过员工授权的 overview 和财务授权的 case 详情接入同一组装函数，财务必须用案件冻结的证据范围。对大量附件按需加载行详情，列表只带汇总。01 的正式基线刷新不能覆盖这里的原始基线。

### 1 · 缺少基线时绝不当作零元

新增 `packages/ai-core/src/receipt/reconcile.ts` 与 `packages/ai-core/test/reconcile.test.mjs`。输入输出见函数签名；命名导出 `variance`。

- [x] 已按现有数据接口实现并验证，以下示例保留作设计参考。

```ts
export function variance(approved:number|null,actual:readonly (number|null)[]){
  if(approved===null || !actual.length || actual.some(n=>n===null)) return null
  const diff=actual.reduce<number>((s,n)=>s+(n??0),0)-approved
  if(!Number.isSafeInteger(diff)) throw new RangeError("amount")
  return diff
}
```

只传入已核对的独立事件金额。订单、支付、发票各 900 元且同一消费时输入 [90000]。孤件 128 元、冲突及退款未决单列，存在缺口时标“已核对部分”。

**回退** 保留原入口，撤回新投影即可。

### 2 · 多次审批追溯

用 tenant、owner、trip、applied action、calculationId、tripVersion 和服务期绑定证据。授权接口只返回该次报销所需历史。

- [x] 当前可验证部分已接入版本链、历史对比、分类和费用事件定位。
- [ ] 订单、行程段和日期的一一匹配需有可验证的计划明细。新增人工关联类型及历史兼容方式待 D3。

**回退** 关闭对账区即可，保留原有预检与稽核流程。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 缺少基线时绝不当作零元**　`node --test packages/ai-core/test/reconcile.test.mjs`

逐项案例 交通 +130、住宿 0、杂费 +130，合计 +260。区分确认消费与 eligibleFen。

<details><summary>可复用的断言片段</summary>

写入下列独立测试。

```js
import assert from "node:assert/strict"
import { test } from "node:test"
import { variance } from "../src/receipt/reconcile.ts"
test("缺少基线时绝不当作零元", () => {
  assert.equal(variance(346000,[168000,146000,58000]),26000)
  assert.equal(variance(null,[90000]),null)
  assert.equal(variance(90000,[null]),null)
  assert.equal(variance(90000,[]),null)
  assert.equal(variance(90000,[86000]),-4000)
})
```

</details>

**2 · 多次审批追溯**　`pnpm build && pnpm test:e2e reimbursement --workers=1`

测试一次支付多发票、部分退款、重复订单、同名同额、跨人、补件后版本变化。无权返回空或 404，不展示其他人的金额。对账前后正式表不变。

<details><summary>可复用的断言片段</summary>

在 reimbursement.spec.mjs 新增两次变更夹具，第一次已批，另一次未批且改签回执不属于第一次。校验行程页。

```js
const diff=page.getByRole("region",{name:"费用对账"})
await expect(diff).toContainText("未匹配到对应批准记录")
await expect(diff).toContainText("待核对")
```

</details>
