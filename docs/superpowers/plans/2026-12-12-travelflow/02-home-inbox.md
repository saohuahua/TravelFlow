# 员工首页与异常待办 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在手机首屏看到最需要处理的事，并且一笔业务只有一个明确的下一步。

**Architecture:** 从既有业务记录投影待办。首版不创建工单表，员工与财务分别沿用原授权。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## 2026-12-12 本地实施记录

四行程、超过六条会话、退回补件聚焦、待审与拒绝后去重通过。窄屏首项可见。只使用既有行程状态和页面入口。 [验收记录与环境限制](../../../../TASKS.md#travelflow-01-04)。勾选范围为本地实现和主路径验收，未覆盖的环境与专项检查见记录。

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 依赖 [01](./01-stability.md)。核对 SPEC §1–2、§5，DESIGN §1–3，TASKS §1、§4。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D1 决定是否新增跨页面入口，D3 决定能否独立结案。可先改现有 /home。

---

## P0 · 业务价值与选择

手机四行程示例中，助手和待办标题分别在约 1580 和 1965px。用户打开应用首先要知道自己要做什么，财务在处理什么。验收关注从首页到提交补件需要的点击次数及已结束任务误报数。

客户端拼接多个列表最容易出现跨行程误判。独立工单表会引入双写一致性成本。推荐先在 home.get.ts 查询授权记录，按状态生成一个首页读模型。仅在需要独立负责人、转交或审计时引入新实体。

## 文件与职责

- `apps/web/server/api/home.get.ts`、`apps/web/server/lib/demo-repository.ts`、`apps/web/server/lib/trip-store.ts` 读取当前草稿和申请。
- 新增 `apps/web/server/lib/home-tasks.ts` 负责排序去重。`packages/shared/src/protocol.ts` 补充首页投影。
- `apps/web/app/pages/home.vue`、`apps/web/app/pages/trips/index.vue`、`apps/web/app/components/trip/Reimbursement.vue` 承载入口及定位。
- `apps/web/test/trip-approval.spec.mjs`、`apps/web/test/showcase-ui.spec.mjs`、`apps/web/test/employee.spec.mjs` 覆盖多行程及空态。

## 实现路径

### 最小读取与页面结构

1. 在 demo-repository.ts 增加 `listHomeTaskRows(db, identity)`。每个子查询绑定 tenantId、actorId，按最新有效快照、分支头和实际 pending action 过滤。不得取全租户后在浏览器筛选。已退回报销使用 caseId 和 missing_json，不把员工无需知晓的财务备注发到首页。
2. 归并规则为“同一业务链取最新有效阶段，不同业务链并存”。先用 runId 将临时草稿与批准动作对齐，再按 changeId 去掉重复财务跟踪。已过期用服务端时钟判断。业务键是 claim/caseId、change/changeId 或 trial/runId，不能仅按 tripId 去重。
3. 首页 DTO 保留原字段，新字段可选 `audience?: 'mine' | 'waiting'`、`sourceVersion?: number`。按本人补件、本人确认、可恢复中断、有效可编辑试算、等待他人排序，同组更新时间倒序，再用 ID 固定顺序。角标分别计数。
4. 移动端首屏压缩到行程摘要、本人第一项任务、差旅助手与上传凭证。只展示前两项，余项可展开。退回跳 `/trips/:id#supplements`，挂载后聚焦缺项，无效链接回行程详情。桌面保留预算和趋势，近期开销不能伪造趋势点。
5. 行前展示下一段行程，行中展示当天任务，行后展示待核对材料。日期范围遇到多行程允许手动选，只有进行中状态的旧 DTO 不覆盖历史单据。若需要改动跨端状态枚举，先确认 D1。

### 待办查询边界

读取 demo_sessions 当前分支的 latest_run_id，连接 demo_runs 取 revision 与状态，再用 demo_trip_actions.run_id 和 revision 核对动作。每条 demo_trip_change_requests 通过 submitted_action_id 回溯所属申请，不能仅按行程号判断审批归属。demo_reimbursements 单独查 returned，并解析 missing_json。只返回跳转必须的 ID、展示文案和时间；不要把整段 calculation_json 或审计信息送到首页。

### 1 · 按业务实例选择下一步

新增 selectHomeTasks(rows)，每行包含已授权的业务键、版本、当前阶段、跳转目标。输出 HomeTodoItem[]。

- [x] 按 tenant/actor/trip/branch/run 关联待审动作、变更单、草稿并取有效 revision。同一申请只显示下一步。已提交等待财务时不显示核对草稿，终态不再生成该申请待办。报销按 caseId 区分。按业务正本查询待办，最近 6 个会话只做最近记录。去掉全局 pending_change 判断和取第一条历史 calculation 的逻辑。

**回退** 历史记录保留，撤回新排序时仍过滤已结案项目。

### 2 · 让首屏可以直接办理

在 showcase-ui.spec.mjs 加载四行程后断言。

- [x] 首屏按当前或最近行程摘要、优先一项、助手和上传入口排列。本人操作与等待他人分组，余项折叠。用 missingItems、returnReason 取代固定机票提示，跳转具体行程并定位补充材料。无趋势数据时隐藏曲线。无真实进行中状态时标“最近行程”。预检日期来自可见输入，只有 within_limit 显示符合，多次请求只采用最后一次。

**回退** 版面可退回，保留数据真实性修复。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 按业务实例选择下一步**　`pnpm build && pnpm test:e2e trip-approval --workers=1`

四行程场景中另一行程待财务不遮住本行程待确认。第七个会话、分支、失效版本、拒绝及跨账号分别断言。

<details><summary>可复用的断言片段</summary>

在批准用例结束后读取员工首页，使用无其他草稿的独立测试库。

```js
const home = await (await page.request.get(origin + "/api/home")).json()
expect(home.trip.estimatedFen).toBe(346000)
expect(home.todos.filter(t => ["trip_comparison","pending_change","active_run"].includes(t.kind))).toEqual([])
```

</details>

**2 · 让首屏可以直接办理**　`pnpm build && pnpm test:e2e "showcase-ui|employee" --workers=1`

空行程、单行程、4 行程及跨年试算均验。390px 首个操作可点，320px 不横溢，桌面保留指标。状态未知时不可误报合规。

<details><summary>可复用的断言片段</summary>

添加视口约束，另将财务退回类型改成 hotel_invoice 校验显示酒店发票。

```js
await expect(page.locator("#todos")).toBeInViewport()
await expect(page.locator("a[href^='/agent?trip=']").first()).toBeInViewport()
```

</details>
