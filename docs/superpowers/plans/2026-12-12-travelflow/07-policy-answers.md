# 制度直答、证据与即时试算 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 明确问题直接查规则，复杂问题展示带版本的依据，证据缺口给出可执行的澄清。

**Architecture:** 帮助词典只存操作路径。制度金额出自有效规则，知识回答与情景试算各自标记日期及版本。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

**2026-12-12 本机实施**　复用 shared/assistant 的 stayLabel、PolicyStay、现有模拟器及原文抽屉。个人规则和跨年试算已在双端验证。复杂检索沿用现有服务，真实资料、外部重排与 R1–R3 的新一轮独立验真未执行。 [验收记录](../../../../TASKS.md#travelflow-05-07-06)

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 依赖 [03](./03-conversation-stream.md)。核对 SPEC §4、§7，DESIGN §3，docs/real-ai/02-rag-documents.md。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D4 前仅用已有语料和测试夹具，不改住宿结算口径或接入未授权文档。

---

## P1 · 业务价值与选择

用户在查标准时直接试算跨年两晚，并可回到具体条款。减少复制日期、反复追问和把缺乏证据误读为合规的风险。

FAQ 存固定金额易过时；全量 RAG 对明确规则多一次检索。推荐操作帮助直答、金额查表、解释走带证据检索。

## 文件与职责

- `apps/web/server/lib/policy-answer.ts`、`apps/web/server/lib/policy-store.ts` 和 `packages/ai-core/src/policy/retrieval.ts` 负责规则、召回和证据。
- `apps/web/app/components/policy/Evidence.vue`、新增 `apps/web/app/components/policy/StayTrial.vue` 与 `apps/web/app/pages/home.vue` 统一结果展示。`apps/web/test/policy.spec.mjs` 验收。

## 实现路径

### 规则与知识两条路径

1. planQuestion 提取 category、服务日、入住与离店、城市等级。身份部门由服务端取得。个人适用标准与用户手动设置的情景分开，切换情景要有明显标识。缺条件进入 04 的补全控件。
2. createPolicyResolver 按 snapshotId 筛选。新旧版本逐晚执行 decideStay。同优先级冲突返回并列锚点，不能用重排分数替代规则优先级。费用发生日与当前查询日分别呈现。
3. 普通条款问题按授权集合取 FTS5 与向量各 Top 20，RRF 合并后最多 20 条重排，Top 5 验覆盖；partial 最多再补一次。记录缺失路径和降级，不把哈希向量算成外部真实检索。Live 向量按租户、快照、模型、维度、索引版本和内容哈希隔离。
4. 引用按钮保持 versionId、anchorId、applicableOn 三元组；跨年同一锚点按服务日展示。试算改价不改历史问答。若最新政策与原回答不同，分别标注版本，不能静默覆盖。

### 试算数据入口

提交入住、离店的 YYYY-MM-DD 和明确的每晚报价，在 UI 转为整数分，等价请求为 `{category:"hotel",level:"P5",cityTier:1,serviceDate:"2025-12-31",checkOut:"2026-01-02",amountFen:104000}`。日期差按业务日，禁止按设备本地时区推算。该 API 的 amountFen 为总额。服务端尚未收到逐晚价格明细时不能断言某一晚实际超多少。

### 1 · 不能把缺证据展示为符合

新增 `packages/shared/src/policy-display.ts` 与 `packages/shared/test/policy-display.test.mjs`。输入输出见函数签名；命名导出 `stayLabel`。

- [x] 先落地以下纯函数，随后按下段连接调用方。

```ts
export function stayLabel(status:string){
  switch(status){
    case "within_limit": return "额度内"
    case "exceeds_limit": return "超出额度"
    case "conflicted": return "需核对条款"
    case "needs_information": return "待补信息"
    default: return "暂无法判断"
  }
}
```

通过 `packages/shared/package.json` 导出 ./policy-display。仅消费住宿模拟结果。问答 coverage 单独处理 supported、partial、conflicted、unsupported，后两类不显示确定可报。

**回退** 保留原入口，撤回新投影即可。

### 2 · 在原文引用后展开试算

复用 POST /api/policies/simulate 与现有制度抽屉，新增卡只在住宿问题且有可用输入时显示。

- [x] 沿用服务日逐晚取 V2 480 和 V3 500，现有模拟器总额比较，原文锚点按日期绑定，展示版本切分。条件改变后清旧结果，新请求覆盖旧请求。操作帮助不召回制度；结构化查询先走规则；开放问题先限范围再 FTS5 与向量、RRF、重排及最多一轮补查。按 real-ai 文档 R1–R3 独立验证文档、索引、带依据回答。

**回退** 保留原文抽屉与独立制度试算入口。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 不能把缺证据展示为符合**　`node --test packages/shared/test/policy-display.test.mjs`

全状态测试及未知状态回退通过。

<details><summary>可复用的断言片段</summary>

写入下列独立测试。

```js
import assert from "node:assert/strict"
import { test } from "node:test"
import { stayLabel } from "../src/policy-display.ts"
test("不能把缺证据展示为符合", () => {
  assert.equal(stayLabel("within_limit"),"额度内")
  assert.equal(stayLabel("conflicted"),"需核对条款")
  assert.equal(stayLabel("needs_information"),"待补信息")
  assert.equal(stayLabel("unknown"),"暂无法判断")
})
```

</details>

**2 · 在原文引用后展开试算**　`pnpm build && pnpm test:e2e policy --workers=1`

发票话题不显示住宿卡；缺职级、错日期、部门特则、429、无匹配和越权原文分别验。记录来源、精确率与时间过滤，模拟不可计真实检索。

<details><summary>可复用的断言片段</summary>

policy.spec.mjs 点击深圳 P5 快捷问题并回答后插入。

```js
await page.getByRole("button",{name:"试算本次住宿"}).click()
const trial = page.getByRole("region",{name:"本次住宿"})
await trial.getByLabel("入住").fill("2025-12-31")
await trial.getByLabel("离店").fill("2026-01-02")
await trial.getByLabel("每晚报价").fill("520")
await trial.getByRole("button",{name:"计算"}).click()
await expect(trial).toContainText("980")
await expect(trial).toContainText("60")
```

</details>
