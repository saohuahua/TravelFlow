# 行程候选、反向预算与最小条件放宽 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 解释为何现有 A/B 都超预算，并对可验证报价找出满足用户条件的选择。

**Architecture:** 保留现有六节点计算。候选先从离线合成集验证，优化器仅排序已计算结果，不直接定价或改变批准方案。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

**2026-12-12 本机实施**　当前 A/B 的冻结结果可直接反推，改价或改日期时仅在服务端试算。四组合只在独立合成接口枚举，已核对单项和组合放宽。正式申请预览只引用当前 revision 的原 A/B。第 3 项仍待 D2。 [验收记录](../../../../TASKS.md#travelflow-05-07-06)

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 依赖 [01](./01-stability.md)、[04](./04-interactive-cards.md)。核对 SPEC §2，DESIGN §3，TASKS §3B。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D2 前只交付现有结果解释及隔离实验。新增返程逻辑、可提交方案和新费用口径逐项确认。

---

## P0 · 业务价值与选择

两种酒店都超预算时，员工最想知道哪条条件可以改变，以及改了能省多少。优先交付反推上限和无解解释，不依赖售票供应商。衡量有解时漏解数、不可行方案误推荐数、用户修改条件次数。

固定 A/B 最可解释但覆盖面小；让模型自行报价不可验证；通用求解器前期增加建模成本。推荐先在受限候选上枚举并剪枝，用全量穷举作真值。只有数据规模和实测耗时表明确有瓶颈才更换求解器。

## 文件与职责

- `packages/ai-core/src/trip/calculate.ts` 计算正本，新建 `packages/ai-core/src/trip/optimize.ts`、`packages/ai-core/test/optimize.test.mjs`。
- `packages/shared/src/trip.ts`、`packages/ai-core/src/tools/trip-tools.ts`、`apps/web/server/lib/trip-store.ts`、`apps/web/server/lib/trip-actions.ts` 承载确认后的接入。
- `apps/web/app/components/trip/Scenarios.vue`、`apps/web/test/trip-comparison.spec.mjs`、`apps/web/test/demo.test.mjs` 校验解释与过期。

## 实现路径

### 分两层交付

**现有规则内**　从已冻结的 calculation 节点读取预算、基线、改签增量、杂费增量与新增晚数。返回“按现有返程安排，住宿最多 50 元/晚，当前两项报价均高于上限”。仅在金额、晚数完整且同价时使用。零晚或费用不完整仅解释已知项。不能把预算上限说成市场报价。

**隔离探索**　按相同种子另设 12/04 当晚和 12/05 次日两个返程候选。输入包含服务日期、时区、出发到达时刻、会议结束、通勤与值机缓冲、库存、净改签费、报价时间和过期时间。缺字段标 unknown，用户偏好与制度约束分开保存。禁止用分支模拟当作 Live 或可审批结果。

| 场景 | 当晚协议酒店 | 当晚原酒店 | 次日协议酒店 | 次日原酒店 |
|---|---:|---:|---:|---:|
| 金额，元 | 2925 | 3095 | 3460 | 3800 |
| 接受 23:40，不限酒店 | 最低 | 可比较 | 可比较 | 可比较 |
| 最晚 22:00，只住原酒店 | 时间且酒店冲突 | 时间冲突 | 酒店冲突 | 最低，超 800 |

### 求解次序与输出

1. 硬约束先排除不可达、已过期、库存无效、缺证据。依据正式规则区分不可提交和需特批；严格预算无解时，同屏区分“满足全部”和“放宽后备选”。
2. 对可行解保留费用、耗时、改动订单数的非支配集合。若 A 在各项都不差且至少一项更优才淘汰 B。按用户明确偏好排序，同分以 ID 排序。返回各候选被排除的首要原因和完整原因列表。
3. 首轮无解只逐一放宽用户可变条件。两项都需放宽时显示组合代价，不暗改约束。例如原酒店且不晚归时，单放宽晚归仍超 95 元。用户同意后创建新 revision。
4. D2 以后将候选 fingerprint、到期日、时区、来源纳入快照和缓存键。会议变化传播六节点，单报价变化仅影响对应候选的酒店、政策、预算。结论区区分实时报价、人工录入与合成，不能承诺锁价。

### 推荐输出契约

```ts
type Alternative = {
  candidateId: string
  basis: "fixture" | "manual" | "provider"
  validUntil?: string
  calculationId?: string
  status: "eligible" | "needs_approval" | "blocked" | "unknown"
  reasons: string[]
  relaxed: ("arrival" | "hotel" | "budget")[]
  totalFen: number | null
  excessFen: number | null
}
```

候选编号只做显示定位。未生成服务端 calculationId 的候选无申请按钮。费用比较以同一冻结基线为准，不能用新增占用 deltaFen 替代 excessFen。第一版 rankTrips 只对已具备数据的局部集合排序，不能替代上述完整求解。

### 1 · 严格条件筛选与稳定排序

新增 `packages/ai-core/src/trip/optimize.ts` 与 `packages/ai-core/test/optimize.test.mjs`。输入输出见函数签名；命名导出 `rankTrips`。

- [x] 先落地以下纯函数，随后按下段连接调用方。

```ts
type Candidate = {id:string,totalFen:number,arrival:number,hotel:"same"|"alt",valid:boolean}
export function rankTrips(rows:readonly Candidate[],latest:number,same:boolean) {
  return rows.filter(r=>r.valid && r.arrival<=latest && (!same || r.hotel==="same"))
    .sort((a,b)=>a.totalFen-b.totalFen || a.arrival-b.arrival || a.id.localeCompare(b.id))
}
```

这里 arrival 是当地到达分钟，仅用于每日最晚抵达限制。跨天排序另用绝对时刻；D2 确认前不得用合成时刻填实际行程。来源、时效、时间缓冲、证据与权限在构造 valid 时逐项检查。

**回退** 可删候选实验消费者，A/B 计算保持不动。

### 2 · 反推住宿空间与无解原因

在 optimize.ts 新增 maxNightFen，输入来自同一版业务快照。

- [x] 限定均价且每晚同价，预算越界与缺少晚数分开解释。仅上界提示。

```ts
export function maxNightFen(budget:number,base:number,fixed:number,nights:number){
  const available = budget-base-fixed
  return available<0 || nights<=0 ? null : Math.floor(available/nights)
}
```

在隔离集中加入 12/04 当晚返程，改签 120、杂费 25、续住一晚 280 或 450，得到 2925 或 3095。次日返程 3460 或 3800。严格预算和 22 点限制下无解，逐次只放宽一个用户偏好，报告差额，制度和授权永不自动放宽。

**回退** 无有效数据时隐藏推荐，保留缺口与原始依据。

### 3 · 接入真实可选方案，受 D2 约束

保留 draftId、calculationId、branchId，新增报价来源、有效期、规则版本、不可行原因和排序依据。新增跨包导出时同步 packages/ai-core/package.json。

- [ ] D2 通过后再扩宽 A/B 枚举和审批绑定。固定输入逐组算交通×住宿，先淘汰时间冲突，再比较价格、绝对到达时间、换乘或改动次数。去掉各项都不优的候选，按用户目标选最多三项。时间缓冲无依据时写未知，不生成风险百分比。人工选择后冻结报价和计算，生成与执行确认时双检过期、版本、证据、余款；外部查询在事务外。

**回退** 先停新报价入口，已批准记录与旧版快照继续可读。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 严格条件筛选与稳定排序**　`node --test packages/ai-core/test/optimize.test.mjs`

追加绝对时刻相等、跨日、缺票价、过期报价、零方案和输入随机打乱用例。

<details><summary>可复用的断言片段</summary>

写入下列独立测试。

```js
import assert from "node:assert/strict"
import { test } from "node:test"
import { rankTrips } from "../src/trip/optimize.ts"
test("严格条件筛选与稳定排序", () => {
  const b = {id:"B",totalFen:346000,arrival:920,hotel:"alt",valid:true}
  const a = {...b,id:"A",totalFen:380000,hotel:"same"}
  const c = {...b,id:"C",totalFen:292500,arrival:1420}
  assert.deepEqual(rankTrips([a,b,c],1320,false).map(x=>x.id),["B","A"])
  assert.equal(rankTrips([a,b,c],1440,false)[0].id,"C")
  assert.equal(rankTrips([a,b,c],1320,true)[0].id,"A")
  assert.deepEqual(rankTrips([{...c,valid:false}],1440,false),[])
})
```

</details>

**2 · 反推住宿空间与无解原因**　`node --test packages/ai-core/test/optimize.test.mjs`

未改返程时新增住宿上限 50 元/晚。不可说市场没有房，只能说当前已知候选无解。

<details><summary>可复用的断言片段</summary>

在 optimize.test.mjs 导入新函数，覆盖负余额、不能整除和无新增住宿。

```js
assert.equal(maxNightFen(300000,250000,40000,2),5000)
assert.equal(maxNightFen(300001,250000,40000,2),5000)
assert.equal(maxNightFen(280000,250000,40000,2),null)
assert.equal(maxNightFen(300000,250000,40000,0),null)
```

</details>

**3 · 接入真实可选方案，受 D2 约束**　`pnpm build && node --test apps/web/test/demo.test.mjs`

三组价格与旧 A/B 基线一致。回放不查实时价；选中后改报价需再次确认；对照完整枚举验证剪枝不漏解，报告候选数与耗时。

<details><summary>可复用的断言片段</summary>

在 demo.test.mjs 构造同一报价过期后再生成申请的请求。response 为该请求的 fetch 返回值，before/after 为隔离库的预算及申请数。

```js
assert.equal(response.status,409)
assert.deepEqual(after,before)
```

</details>
