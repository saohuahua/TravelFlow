# 轻量意图路由与复合问题 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 简单查询直达，复杂问题拆成有依据的只读任务，明确区分咨询与申请。

**Architecture:** 统一发现入口，保留 travel、policy 会话与历史隔离。结构化指令优先，模糊文本走现有 Agent 或澄清。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

**2026-12-12 本机实施**　分类器与测试放在 shared 的 assistant.ts 和 assistant.test.mjs，浏览器和 Run 替换校验共用。Workspace 和 Consultation 在原入口直读授权资源，查询不创建 Run。多行程先选择，住宿复合问句按个人制度和凭证预检分别核对。未新增统一分发端点或跨会话历史。 [验收记录](../../../../TASKS.md#travelflow-05-07-06)

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 依赖 [03](./03-conversation-stream.md)。核对 SPEC §1、§3–4，DESIGN §1、§3，TASKS §3A。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D1 未确认前先做离线分类和已有入口内显式快捷查询，不自动开启跨业务会话。

---

## P0 · 业务价值与选择

员工在等财务时问“还剩多少预算”应该立即拿到答案，不能因为查询而撤回申请。当前 runs/index.post.ts 会为 travel 新 Run 调用 replaceWaitingTripAction，因此这也是业务安全问题。

全走模型对复合需求灵活但简单查询慢；全用关键词会截断复合意图。推荐显式操作 → 全句强匹配 → 受控模型，低确定性先问一个问题。路由输出只是计划，执行仍校验每个资源。

## 文件与职责

- 新增 `packages/ai-core/src/tools/route.ts`、`packages/ai-core/test/route.test.mjs`。在 `packages/ai-core/package.json` 导出 ./tools/route。
- `apps/web/app/components/agent/Workspace.vue` 和 `apps/web/server/api/runs/index.post.ts` 保护会话与待审状态。`packages/ai-core/src/tools/trip-tools.ts`、`packages/ai-core/src/tools/gateway.ts` 复用授权。
- `apps/web/test/demo.test.mjs`、`apps/web/test/employee.spec.mjs` 覆盖快捷查询与复合问句。

## 实现路径

### 在请求创建 Run 前决策

| 输入 | 路由与读取来源 | 结束条件 |
|---|---|---|
| 怎么上传发票 | 本地操作指南 | 给行程选择和上传定位 |
| 预算还剩多少 | overview.trip.budgetFen - estimatedFen | 项目余额取 terms，不混为个人余额 |
| 报销到哪了 | 当前行程 reimbursements | 无单据明确空态，退回显示缺项 |
| 某日住宿标准 | 已授权政策读服务 | 出示服务日与锚点 |
| 延期并核对酒店 | travel Run → read_trip → search_policy → propose_trip_change | 信息不足先补全 |
| 请求财务判断 | 复核预览 | 显式确认前无副作用 |

1. 快捷按钮直接使用已授权 API。自由文本若进入快捷通道，服务端再做一次相同的强匹配，不信任客户端传来的意图名。若需持久化查询引入独立命令，先过 D1。不得通过伪造成功 Run 绕过 Live 配置。
2. 将复杂意图归为目标、已知条件、待补字段、只读步骤、是否请求写操作。后续步骤读取前一步已验证结构，工具超限或冲突即停。保留用户明示的否定句，“只看看，不要提交”只给预览。
3. 分离 ask 和 agent 的历史。跳转只携经确认的 tripId、日期、锚点并重新鉴权。跨类型协作只调只读服务。存在 waiting_approval 时，明确提示新试算的影响；未同意不得调会替换原待审动作的入口。

### 路由最小接口

```ts
type Dispatch =
  | { kind: "help", topic: "upload" }
  | { kind: "lookup", resource: "budget" | "claim", tripId: string }
  | { kind: "clarify", fields: ("trip" | "meeting_date")[] }
  | { kind: "run", sessionKind: "travel" | "policy", requiresReplacementNotice: boolean }
```

这是应用内部计划，不接受浏览器自报资源归属。将 routeInput 的 help、budget、choose_trip、agent 映射到四个分支。若 D1 开放自由文本快捷入口，新增 `apps/web/server/api/assistant/dispatch.post.ts`，只做解析、范围校验与投影，客户端仍用既有命令创建 Run。未授权前不新增接口。

### 1 · 强匹配才进入快捷查询

新增 `packages/ai-core/src/tools/route.ts` 与 `packages/ai-core/test/route.test.mjs`。输入输出见函数签名；命名导出 `routeInput`。

- [x] 先落地以下纯函数，随后按下段连接调用方。

```ts
export function routeInput(text: string, scopedTrips: number) {
  const s = text.trim().replace(/[？?。]$/u, "")
  if (s === "怎么上传发票") return "help"
  if (s === "我的预算还剩多少") return scopedTrips === 1 ? "budget" : "choose_trip"
  return "agent"
}
```

先用人工标注的操作帮助、额度、报销进度、改期、材料处理、人工复核、歧义七组问句扩展测试。词典只识别整个句子，混合意图不能被首个关键词截断。无行程给空态，不猜最新一条。

**回退** 保留原入口，撤回新投影即可。

### 2 · 直达读服务与澄清

显式查询复用 GET /api/trips/:id/overview、reimbursements 与已有政策查询。仅在 D1 获准后将自由文本路由接入 UI。

- [x] 快捷只读响应标来源与时间，区分行程剩余 500 元和项目余额 5000 元。不可让快捷查询走 replaceWaitingTripAction。复杂例“酒店两晚 1200 元能报吗，超标怎么办”依次定位行程、查服务日规则、查已有凭证，再给办理预览。缺项停在补全，禁止直接建单。正常 Live Run 仍校验配置，禁止静默回退。

**回退** 回退到原双入口及模型流程。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 强匹配才进入快捷查询**　`node --test packages/ai-core/test/route.test.mjs`

每组含否定句和复合句，输出误分及漏分清单。

<details><summary>可复用的断言片段</summary>

写入下列独立测试。

```js
import assert from "node:assert/strict"
import { test } from "node:test"
import { routeInput } from "../src/tools/route.ts"
test("强匹配才进入快捷查询", () => {
  assert.equal(routeInput("我的预算还剩多少？",1),"budget")
  assert.equal(routeInput("我的预算还剩多少",2),"choose_trip")
  assert.equal(routeInput("我的预算还剩多少，帮我提交",1),"agent")
  assert.equal(routeInput("怎么上传发票？",0),"help")
})
```

</details>

**2 · 直达读服务与澄清**　`pnpm build && pnpm test:e2e employee --workers=1`

查询前后比对待审 actionId、分支头、申请数，均不变。跨类型重开或明确跳转，不拼历史。评测统计正确路由数、漏识别意图数、模型调用数、P95。

<details><summary>可复用的断言片段</summary>

在 employee.spec.mjs 新测试登录后打开具体行程的助手，监听 /api/runs 和 /api/actions。

```js
const posts = []
page.on("request", r => {
  if (r.method()==="POST" && ["/api/runs","/api/actions"].includes(new URL(r.url()).pathname)) posts.push(r.url())
})
await page.getByRole("button",{name:"查本次预算"}).click()
await expect(page.getByRole("region",{name:"行程预算"})).toContainText("500")
expect(posts).toEqual([])
```

</details>
