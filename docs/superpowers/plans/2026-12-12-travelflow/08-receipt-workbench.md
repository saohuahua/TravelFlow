# 多文件凭证识别、纠正与证据联动 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 员工能定位识别依据、纠正字段，只重试失败文件，避免同一费用被重复计算。

**Architecture:** 复用现有上传、提取、凭证关联。先做行程页，再在对话中展示同一授权摘要。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

**2026-12-13 本机实施**　上传与单文件重试共用 createReceiptPool(2)，复用既有逐文件状态、失败隔离及摘要去重。ReceiptSource 用授权原件接口展示 PDF 提取文本、文本行和图片区域，ReceiptPrecheck 按识别次数回填订正。合成图片只验证坐标投影。 [验收记录](../../../../TASKS.md#travelflow-08-10)

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 可直接开始。核对 SPEC §5、§8，DESIGN §3–4，TASKS §4。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D4 之前只用合成票面和本地桩。新附件入口或新持久任务受 D1、D6 限制。

---

## P1 · 业务价值与选择

把员工从逐张录入转向只核对不确定字段。先统计一批材料中需要手改的字段数、重复计入数、失败后实际重跑文件数。

一律调用视觉模型成本高，PDF 文本可直接抽取。采用按文件类型分流、每文件一份结果、限制并发，复用已有处理流水线，无需多 Agent 队列。

## 文件与职责

- `apps/web/server/lib/receipt-files.ts`、`packages/ai-core/src/receipt/extract.ts`、`packages/ai-core/src/receipt/ledger.ts` 解析并匹配。
- `packages/shared/src/receipt.ts`、`apps/web/app/components/trip/Attachments.vue`、`apps/web/app/components/trip/ReceiptPrecheck.vue` 与新增 `apps/web/app/components/trip/ReceiptReview.vue` 形成统一材料视图。
- `apps/web/test/receipts.spec.mjs`、`apps/web/test/receipts.test.mjs`、`apps/web/test/receipt-precheck.test.mjs` 复测。

## 实现路径

### 处理与展示路径

1. 在 apps/web/server/api/trips/[id]/attachments/index.post.ts 复用上传限制和归属校验，按文件生成 attachmentId、摘要及 attempt。重试接口带 expectedAttempt。重复摘要在授权行程内复用识别，不把跨用户存在性暴露给请求者。
2. 文本和可读 PDF 走 parseReceiptText。扫描 PDF 无文本时提示提交图片页，不自动外传。图片按配置调 receiptVision。统一 ready、needs_review、failed、processing，超时只影响单文件。重启中断时保留附件，显式重试，原始来源与订正分别记录。
3. 多对一关联先比较订单、票号或支付号，再核对日期、金额、线路和类别。两个候选同分不自动选。重复发票、矛盾金额和孤件单列。人工选择后重跑受影响事件，在同一证据版本上明确确认。
4. 桌面用左时间线、中原件、右字段；移动先展示状态与金额，点字段打开原件。缩放时区域投影按实际渲染图宽高计算，原点计入留白。业务卡只展示授权字段；Trace 只记耗时、类型及状态。

### 已有实现与最小替换点

addReceiptAttachments 已对授权行程中的 content_hash 去重，按两件一组 Promise.all 识别。保留 staged、kept、writeOnce 和 finally 清理。只替换 pending 的分组循环，使慢文件不阻塞下一组。单批上限 2 与进程总限额是两回事，retryReceipt 调用 complete 也要共享总限额。对 rejected 项用原 attempt 条件写 failed，避免一直显示 processing。restoreReceiptProcessing 已有 RECEIPT_INTERRUPTED，沿用现有显式重试。若基准显示没有收益，优先交付凭证联动 UI。

### 1 · 单文件失败不扩大到整批

新增 `packages/ai-core/src/receipt/batch.ts` 与 `packages/ai-core/test/batch.test.mjs`。输入输出见函数签名；命名导出 `runBatch`。

- [x] 已按现有数据接口实现并验证，以下示例保留作设计参考。

```ts
export async function runBatch<T>(jobs: readonly (()=>Promise<T>)[],limit:number) {
  if(!Number.isSafeInteger(limit)||limit<1) throw new RangeError("limit")
  const out: PromiseSettledResult<T>[]=[]
  let next=0
  async function work(){
    while(next<jobs.length){
      const i=next++
      try {out[i]={status:"fulfilled",value:await jobs[i]!()}}
      catch(reason){out[i]={status:"rejected",reason}}
    }
  }
  await Promise.all(Array.from({length:Math.min(limit,jobs.length)},work))
  return out
}
```

仅在既有批处理入口接入，按服务端配置设并发，首测 2，跨批次共享供应商限额。先验证文件及归属，再安排任务，调用在事务外，按 attachmentId 和 attempt 比对落库；不透传原异常。跨包增加 ai-core exports。

**回退** 降为并发 1，已完成文件不得重新计费。

### 2 · 原件定位与人工更正

从 ReceiptAttachment.fact.locations 取 page、line 或归一化 region。EvidenceChangeSchema 接收 fields、link、confirm。

- [x] 点击字段定位页或行，图片按内容区域缩放，缺坐标仅显示原件。桌面并排，手机抽屉。订正展示原值、改后值和来源，明确确认后 PATCH /api/trips/:id/evidence-links，带 expectedVersion。对话仅引用凭证 ID，点击时重新鉴权，不带原图。

**回退** 隐藏新视图，保留已有核对与下载入口。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 单文件失败不扩大到整批**　`node --test packages/ai-core/test/batch.test.mjs`

追加空批、限额 1、重复内容、失败重试、旧 attempt 迟到、进程中断。

<details><summary>可复用的断言片段</summary>

写入下列独立测试。

```js
import assert from "node:assert/strict"
import { test } from "node:test"
import { runBatch } from "../src/receipt/batch.ts"
test("单文件失败不扩大到整批", async () => {
  let active=0, peak=0
  const jobs=[1,2,3,4].map(n=>async()=>{
    peak=Math.max(peak,++active)
    await Promise.resolve()
    active--
    if(n===2) throw new Error("bad file")
    return n
  })
  const rows=await runBatch(jobs,2)
  assert.equal(peak,2)
  assert.deepEqual(rows.map(r=>r.status),["fulfilled","rejected","fulfilled","fulfilled"])
})
```

</details>

**2 · 原件定位与人工更正**　`pnpm build && pnpm test:e2e receipts --workers=1`

验证文本、PDF、图片、无文本扫描件、低置信、错误 MIME、过期版本 409、他人附件不可读。重复识别只产生一笔费用。

<details><summary>可复用的断言片段</summary>

在 receipts.spec.mjs 刷新找到 item 后插入。

```js
await item.getByRole("button",{name:"核对金额"}).click()
const view=page.getByRole("dialog",{name:"凭证核对"})
await expect(view.getByLabel("识别金额")).toHaveValue("45.20")
await expect(view.getByText(/第 1 页|原文位置不可用/)).toBeVisible()
```

</details>
