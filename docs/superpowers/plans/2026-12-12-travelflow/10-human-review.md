# 异常交接、指定补件与财务复核 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 财务接手时能看清未决问题，员工能判断自己是否补对材料。

**Architecture:** 复用已有报销六态、快照、领取及命令回执。交接摘要从授权证据生成，流程恢复时重新读正本。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

**2026-12-13 本机实施**　checkSupplements 根据原退回快照定位唯一缺项，员工看最新预检，财务看已提交快照差异。既有命令与队列复核已接通，永久目标键和严格拦截仍待 D3。 [验收记录](../../../../TASKS.md#travelflow-08-10)

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 依赖 [02](./02-home-inbox.md)、[08](./08-receipt-workbench.md)。核对 SPEC §1、§2.3、§5，DESIGN §3，TASKS §4。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D3 之前只做提示和预览，不阻断原提交，不新增审批角色、例外类型或独立工单。

---

## P0 · 业务价值与选择

员工最关心具体缺哪一张材料，财务最关心这次补了什么。准确关联要求与费用项有机会减少二次退回。记录补件后首次复核通过数及复核耗时，不把增加上传次数当成成功。

在线客服坐席需额外排班与转交体系。单纯文本退回无法核验补件对象。推荐在现有六态上增加结构化的待确认问题与证据摘要，先验证只读建议再决定是否阻断。

## 文件与职责

- `apps/web/server/lib/reimbursements.ts`、`apps/web/server/lib/receipt-ledger.ts`、`packages/shared/src/receipt.ts` 核验指定缺件。`apps/web/app/components/trip/Reimbursement.vue` 显示员工进度。
- `apps/web/app/pages/finance/index.vue`、`apps/web/app/pages/finance/cases/[caseId].vue` 展示交接。`apps/web/test/reimbursement.spec.mjs`、`apps/web/test/reimbursement.test.mjs` 复核并发与隔离。

## 实现路径

### 交接边界

1. 退回时读取原快照 number 和 version。按每个要求记录“缺什么、对应哪笔消费、原证据、需要人工判断的原因”。只有 D3 获准后可增加持久化 target 关联。若原业务没有稳定键，不能靠金额或文件名自动解除。
2. 员工上传后比较关联状态、原始与订正来源。示例 AIR-1 缺行程单，AIR-2 的同额行程单不匹配；正确类型但未完成识别显示处理中；补齐后显示“已匹配，待复核”。任意编辑过的标记只用于提示有变化。
3. 财务交接以 actionId/caseId 重新授权。摘要按待判断问题、事实、规则、证据差异、未决项和允许动作排列。模型摘要不决定权限，不给审核人整段聊天。冲突时并列双方证据。
4. 已有审核通过、退回、补件、领取操作复用 /api/actions。正式办理前校验 case.version、snapshotNo、evidenceVersion 和当前 reviewer。AI 无法判断的例外先预览申请，新类型不自动提交。决策完成后重新读取关联 Run、首页和单据，已解决异常自动退出本人待办。

### 复用已有命令

已存在的 freshEvidence 检查版本、处理中附件与正金额；resubmit 另检查是否发生过变化。将指定补件的判断做成无副作用函数，员工页与财务页读取同一投影。建议 `{kind, targetRef, state: "missing" | "processing" | "ambiguous" | "matched", evidenceIds}`。老记录没有 targetRef 时仅提示，D3 批准严格校验后仍需定义历史兼容路径。正式应用时一并核验 case_version、snapshot_no、active_attempt，重复操作返回原回执。

### 1 · 错误订单不能解除缺件

新增 `packages/ai-core/src/receipt/supplements.ts` 与 `packages/ai-core/test/supplements.test.mjs`。输入输出见函数签名；命名导出 `outstanding`。

- [x] 已按现有数据接口实现并验证，以下示例保留作设计参考。

```ts
type Need={kind:string,target:string}
export function outstanding(needs:readonly Need[],proofs:readonly (Need & {verified:boolean})[]){
  return needs.filter(n=>!proofs.some(p=>p.verified && p.kind===n.kind && p.target===n.target))
}
```

target 是服务端解析的稳定业务事件键，禁止浏览器自报 verified。旧记录 missingItems 只有类型，能唯一确定才映射，多个候选标“待人工核对”。新快照必须和原要求匹配，低置信、重复及无关文件不通过。

**回退** 保留原入口，撤回新投影即可。

### 2 · 交接摘要与复核恢复

生成只读 ReviewHandoff，含 caseId、version、问题、事实、授权引用、未决项、允许的已有动作。

- [x] 已有动作、补件预览、复核差异和队列排序通过双端混合场景核对。
- [ ] D3 通过后再持久化指定材料键并在生成与解决命令时双检。缺项的 422、版本冲突的 409 和人工例外按确认口径实施。

**回退** 保留旧记录读取，不能自动撤销既有审批。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 错误订单不能解除缺件**　`node --test packages/ai-core/test/supplements.test.mjs`

先用现有 resubmit 端点记录无关上传是否通过，作为行为取证，不宣称已复现。

<details><summary>可复用的断言片段</summary>

写入下列独立测试。

```js
import assert from "node:assert/strict"
import { test } from "node:test"
import { outstanding } from "../src/receipt/supplements.ts"
test("错误订单不能解除缺件", () => {
  const need=[{kind:"flight_itinerary",target:"AIR-1"}]
  const file={kind:"flight_itinerary",target:"AIR-2",verified:true}
  assert.deepEqual(outstanding(need,[file]),need)
  assert.deepEqual(outstanding(need,[{...file,target:"AIR-1"}]),[])
  assert.deepEqual(outstanding(need,[{...file,target:"AIR-1",verified:false}]),need)
})
```

</details>

**2 · 交接摘要与复核恢复**　`pnpm build && pnpm test:e2e reimbursement --workers=1`

两个财务同时领取仅一人成功，旧版、跨项目、重复提交无多余写入。统计一次补齐率和再次退回原因，解决率以实际复核结果为准。

<details><summary>可复用的断言片段</summary>

在 reimbursement.spec.mjs 退回后先补一张无关出租车发票，再补 AIR-1 正确行程单并确认机票。分别添加以下断言。

```js
await expect(claim.getByText("机票行程单仍待补充")).toBeVisible()
// 原用例完成 AIR-1 的确认后
await expect(claim.getByText("指定材料已匹配")).toBeVisible()
// 财务重新打开原 caseUrl 后
await expect(review.getByLabel("补件差异")).toContainText("itinerary.txt")
```

</details>
