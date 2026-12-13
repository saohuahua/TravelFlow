# 流式正文与卡片有序混排 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让一句说明、一张业务卡、后续解释按发生顺序出现，重连、重载与换分支保持一致。

**Architecture:** 消息和业务块继续是唯一正文来源。新增有序引用，按首次出现插入，更新不换位置。先有兼容读端，再开放写端。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## 2026-12-12 本地实施记录

旧快照、有序引用、同 ID 更新、分支复制、回环 Live 事件顺序和断流恢复通过。每个可公开的首个工具或检索里程碑直接发一条合并增量，尾句随结果提交。无安全片段的普通回答只展示终稿。未向浏览器透传模型逐 token 输出。 [验收记录与环境限制](../../../../TASKS.md#travelflow-01-04)。勾选范围为本地实现和主路径验收，未覆盖的环境与专项检查见记录。

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 可直接开始。核对 SPEC §3、§6，DESIGN §4，TASKS §1、§3B，docs/real-ai/01-agent-harness.md。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- 不改变对话写入权限。D7 覆盖新增留存字段和外部模型实验，禁止回传模型思维链。

---

## P0 · 业务价值与选择

用户在模型运行期间能知道进度，在读到结论的地方就能操作；重连后无需从一屏重复内容中寻找刚才的按钮。以消息首次可见时间、断线前后顺序差异、重复块数量验证。

用 Markdown 占位符解析组件对截断、重复和注入敏感。直接重写全部事件会影响历史数据。推荐保留 messages/blocks，新增轻量顺序引用。相比整轮重绘，可复用现有 SSE、快照和审计。

## 文件与职责

- `packages/shared/src/protocol.ts`、`packages/shared/src/run-state.ts` 定义投影与归并。`packages/shared/test/run-state.test.mjs`、`packages/shared/test/protocol.test.mjs` 约束兼容。
- `apps/web/server/lib/demo-repository.ts`、`apps/web/server/lib/session-tree.ts`、`apps/web/server/lib/trip-store.ts` 覆盖历史、派生分支、检查点。
- `packages/ai-core/src/trip/harness.ts`、`apps/web/server/lib/demo-runtime.ts` 产出已审定片段。`apps/web/app/composables/useRunStream.ts` 管理快照和游标。
- `apps/web/app/components/agent/Workspace.vue` 与新增 `apps/web/app/components/agent/TurnParts.vue` 负责渲染。`apps/web/test/live-harness.test.mjs`、`apps/web/test/trip-comparison.spec.mjs`、`apps/web/test/policy.spec.mjs` 端到端验证。

## 实现路径

### 事件到页面的数据通路

| 到达顺序 | 生产端行为 | 读端行为 |
|---|---|---|
| 1 | 当前用户消息及工具开始 | 登记用户消息，显示一处可折叠进度 |
| 2 | 公开 intro 的 delta 或 completed | 相同 messageId 追加或替换，首次创建位置 |
| 3 | 比较卡 upsert | 用 blockId 占位，验签名结构后填内容 |
| 4 | 费用解释 tail | 新 messageId，排列在方案之后 |
| 5 | 同卡更新或晚到旧帧 | 更新不移位，旧版仅消费 seq |
| 6 | 成功、失败或中断 | 结束进度，按授权和最新快照决定动作 |

- **先读后写。** 处理现有 `RunSnapshotSchema` 的 strictObject，新增可选字段同步至 SessionDetail 历史映射、RenderTurn、检查点复制与回放。旧记录按原 messages 顺序再接 blocks，不从文案猜测位置。旧记录首次收到新片段前先补齐旧引用。
- **双端归并。** 复用 `reduceRun` 作为服务端 appendRunEvents 与浏览器 useRunStream 的唯一归并语义。Vue key 使用 runId、revision、kind、id 组合。相同 id 移动到新 revision 时必须清除旧交互状态。用户上滚暂停跟随；首次进入与用户主动回到底部才恢复。
- **有序发送。** 在 demo-runtime.ts 的 queueTripRun 与 queuePolicyRun 各拆 intro、结果、tail。只有服务端已核验的结论进入 tail。保留 advanceRun 的 expectedRevision 与 save 事务，先落计算结果再发布可操作块。历史上下文取同轮所有公开文本，不能只保留最后一句。
- **失败保护。** 流断后以 snapshot.lastSeq 重连；未完成 message 不做正式结论。未知 kind 仅占一行，坏帧不得触发业务按钮。处理版本冲突时仍能浏览已核验内容。

### 减少流式写放大

appendRunEvents 会写 demo_run_events 并更新整个 snapshot_json。不要逐 token 调一次事务。按 Run 与 revision 建短缓冲，首个已审核片段优先发送，后续先以 50ms 或 256 字为实验阈值，遇到卡片、终稿或错误先清理缓冲并保持事件顺序。服务端分配 seq，commit 后唤醒订阅。统计同一回答的写事务数、首字时间、写入字节量，按实测调节。不要用定时器模拟模型正在输出。

### 1 · 先修同 ID 更新导致的跳位

在 run-state.test.mjs 的 state 与 delta 夹具上插入 A、B、更新 A。

- [x] 在 ui.block.upsert 分支用 `const blocks = state.blocks.some(b => b.id === block.id) ? state.blocks.map(b => b.id === block.id ? block : b) : [...state.blocks, block]`，返回 `{ ...next, blocks }`，不改事件校验。

**回退** 保留相同快照格式。

### 2 · 贯通快照、历史与渲染

新增可选 parts 到 RunSnapshotSchema 和两类会话历史，每段形如 `{ kind: "message" | "block", id: string, revision: number }`。id 引用已有集合。

- [x] 定义 `parts: z.array(z.strictObject({kind:z.enum(["message","block"]),id,revision:version})).optional()`。新增 ensureParts(snapshot) 将无 parts 的旧记录按原顺序投影；首次 delta/completed 或 block upsert 登记引用，完成事件覆盖同 ID 正文。revision.changed 清除失效块引用及审批入口，保留已确认对话。两类 history 返回 parts，克隆分支时按新 ID 映射，删除未复制的审批引用。TurnParts 按引用依序渲染，工具进度只有一处。

**回退** 先停新写端。严格 schema 旧读端不能解析新增字段，保留兼容读取，禁止直接回滚到无法读库的构建。

### 3 · 打通真实可见输出

为 runTripHarness 的 options 增加可选 `onPublicDelta?: (text: string) => void`。服务端沿用 advanceRun 和 expectedRevision。

- [x] 先投递真实执行进度。只转发经白名单验证的公开文本，工具 JSON、未审定数值和未完成校验的文本缓冲至校验后。无法安全分段则仅展示进度和已核验终稿，明确标注该分支未实现增量。按短窗口合并、取消时销毁缓冲，结束前 flush。intro 与 tail 使用不同 messageId，计算结果与卡片同事务，失败后永不开放提交。

**回退** 回退到进度加终稿，不降低输出过滤。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 先修同 ID 更新导致的跳位**　`node --test packages/shared/test/run-state.test.mjs`

旧 revision 只推进游标，重复事件保持引用，跳号返回 null。

<details><summary>可复用的断言片段</summary>

最后块序应为 A、B。

```js
test("upsert keeps initial position", () => {
  let s = state
  for (const id of ["a","b","a"]) {
    const block = {id, kind:"missing_information", revision:1, schemaVersion:1,
      data:{fields:["meeting_date"],message:String(s.lastSeq+1)}}
    s = reduceRun(s, {...delta,seq:s.lastSeq+1,type:"ui.block.upsert",payload:{block}})
  }
  assert.deepEqual(s.blocks.map(b=>b.id), ["a","b"])
  assert.equal(s.blocks[0].data.message,"3")
})
```

</details>

**2 · 贯通快照、历史与渲染**　`node --test packages/shared/test/*.test.mjs`

执行构建和 trip-comparison、policy 双端测试。旧 JSON 无 parts、未知块占位、历史深链、分支复制、断流补发均不重复。未知引用不得生成动作。

<details><summary>可复用的断言片段</summary>

接上面测试在首次 upsert 前喂入 delta，末尾喂入不同 ID 的尾句。验证 JSON 往返。

```js
const refs = s.parts.map(p=>[p.kind,p.id])
assert.deepEqual(refs,[["message","assistant"],["block","a"],["block","b"],["message","tail"]])
assert.deepEqual(JSON.parse(JSON.stringify(s)).parts, s.parts)
```

新测试使用 seq 从 1 连续递增，另保留旧例验证缺序。

</details>

**3 · 打通真实可见输出**　`pnpm build && node --test apps/web/test/live-harness.test.mjs`

检测首个公开 delta 早于结束帧，非终稿不得重复或覆盖终稿。断流、超时、切分支、replay、过期 revision 分别复测。记录首进度和首个正文时间，禁止把分割终稿计为真实流式。

<details><summary>可复用的断言片段</summary>

在 live-harness.test.mjs 回环 SSE 桩中用闸门先发可公开片段再暂停，读取应用 SSE 后再放行结束帧。记录事件类型到 types。

```js
assert.ok(types.includes("message.delta"))
assert.ok(types.indexOf("message.completed") > types.indexOf("message.delta"))
```

注入工具参数、私有推理标记和跨块拆分的敏感标记，断言 UI、事件、Trace 都不含它们。

</details>
