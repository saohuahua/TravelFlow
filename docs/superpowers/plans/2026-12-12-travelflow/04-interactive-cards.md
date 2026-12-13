# 按需交互卡片与审批回执 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户在原回答里补全日期、切换方案、改价、核对费用并预览申请。

**Architecture:** 用本地 Vue 注册组件和现有 TripSteeringSchema。服务端持有金额、计算 ID、状态及动作权限，输入区保留文字通道。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## 2026-12-12 本地实施记录

日期、改签澄清、B 改价、失败保留输入、分支隔离、审批与刷新恢复通过。窄栏默认展开 B 的明细，未自动选择申请方案。正式申请沿用原权限与事务。 [验收记录与环境限制](../../../../TASKS.md#travelflow-01-04)。勾选范围为本地实现和主路径验收，未覆盖的环境与专项检查见记录。

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 依赖 [01](./01-stability.md)、[03](./03-conversation-stream.md)。核对 SPEC §2.2–2.3、§6，DESIGN §2–4，TASKS §3B。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- 先做现有 A/B，第三方案受 D2 限制。预览不会批准、订票或占用预算。

---

## P0 · 业务价值与选择

把修改酒店报价从跳出对比、寻找调整表单、重选方案，缩短成在当前方案里改值并应用。以改价成功操作数、首次提交前还需追问次数、旧卡误提交数检验收益。

固定大表单会使简单问答过重；模型任意生成 HTML 难以控制权限和版本。推荐按业务结果选择本地 Vue 组件。日期、报价、方案可就地编辑，证据全文和长审批进入现有抽屉。

## 文件与职责

- `apps/web/app/components/agent/RunBlock.vue` 和 `apps/web/app/components/agent/Workspace.vue` 分派事件。新增同目录 `apps/web/app/components/agent/Clarification.vue` 处理结构化缺项。
- `apps/web/app/components/trip/Scenarios.vue`、`apps/web/app/components/trip/Steering.vue`、`apps/web/app/components/trip/Impact.vue`、`apps/web/app/components/trip/Calculation.vue`、`apps/web/app/components/trip/Propose.vue`、`apps/web/app/components/trip/Approval.vue` 复用业务组件。
- `packages/shared/src/trip.ts`、`packages/shared/src/protocol.ts`、`apps/web/server/lib/demo-runtime.ts`、`apps/web/server/lib/trip-steering.ts` 补充展示值。`apps/web/test/trip-comparison.spec.mjs`、`apps/web/test/trip-approval.spec.mjs`、`apps/web/test/employee.spec.mjs` 验收。

## 实现路径

### 十类场景的分派表

| 触发 | 主区域 | 交互与出口 |
|---|---|---|
| 缺日期或票务条件 | Clarification | 明确日期或是否允许改签，走 Steering |
| 两个有效方案 | Scenarios | 选定、改价、应用、预览 |
| 日期发生变化 | Impact | 日期级时间轴，切换变更前后 |
| 用户追问差额 | Calculation | 按费用行展开，点击来源 |
| 询问制度 | PolicyEvidence | 版本锚点和住宿试算，见 07 |
| 识别结果待确认 | ReceiptReview | 核对原件与订正，见 08 |
| 重复、冲突或缺件 | 异常摘要 | 定位指定证据或请求复核，见 10 |
| 申请待审批 | Approval | 显式确认、刷新回执 |
| 长任务 | 进度行 | 真实步骤、取消、完成折叠 |
| 有相关后续操作 | 快捷操作 | 服务端允许的动作子集；无动作则隐藏 |

### 组件通信和布局

1. 保留现有 RunBlock 作为类型分派入口。优先复用八种 kind，timeline 与 breakdown 是已有数据的不同视图。新增 kind 时先落实 shared 校验、生产者、消费者、旧客户端占位四处。不得在 Vue 中执行模型生成代码。
2. 只允许前端维护 `selectedCalculationId`、`quoteDraft`、`expanded` 和 `pending`。父级监听 `adjust` 交给 Workspace.adjustTrial。服务端返回新 calculationId 后按稳定代号定位原方案，清空旧提案，要求重新选择确认。保存新输入时清楚标注“未应用”，不显示成已重算金额。
3. 同轮优先级按等待确认、缺项、方案、事实解释排序。正文中不复述全部表格。已有方案时将 Impact 收进“日期变化”，证据收进“依据”，执行轨迹和进度只保留一处。普通问答不创建空卡。
4. 桌面在消息容器宽度足够时双列，按钮底部对齐，窄栏或手机改成两项紧凑选择和一份详情。主按钮用 #C52248，14px 圆角，正文 14–16px，交互热区至少 44px。金额用等宽数字。仅变动行短暂强调，遵循 reduced-motion。
5. 已提交、历史、切换中、过期、回放和断流恢复分别显示状态。过期提供“查看最新方案”，失败保留输入。右栏是正式行程，卡片是当前试算，两者清楚标明口径。

### 接线示例

Scenarios 与 Clarification 均声明 `defineEmits<{ adjust: [intent: TripSteering['intent']] }>()`，父级 RunBlock 显式转发。Vue 自定义事件不会跨层自动冒泡。Workspace 接收时把当前 turn 的 runId、branchId、revision 与快照重新比较，再调用 adjustTrial。

现有 adjustTrial 成功后调用 retry，useRunStream.start 会清空 snapshot。将编辑草稿放在 Workspace 并按 run、branch、方案代号隔离。重连期间只保留最后一次已校验的只读摘要作为临时视图，不允许旧按钮继续提交。新计算到达后恢复当前展开区；主动切分支清掉前一分支的临时视图。

### 1 · 信息补全及展示策略

按 fields 映射 meeting_date、return_ticket、trip。信息不明确时保留原问题，政策会话仅沿用本会话澄清。

- [x] 新增 Clarification，将 date 提交为 `{kind:"meeting_date",date:"2026-12-04"}`，选择允许改签用 return_ticket，缺行程仅列本人选项，选中后新建绑定行程的会话。无先前约束时先问日期。未知字段回落文字，明确短问直接回答。闭合 union 分派，禁止模型指定 URL、脚本或任意组件。

**回退** 保留文字补全与原 Steering 作为备用入口。

### 2 · 方案内联改价、日期轴和费用拆解

scenario_compare 的单方案添加可选 `nightFen` 和 `scenario: "A" | "B"`，来自 calculation.result.nodes.hotel.nightFen 与草稿代号，不解析 label。

- [x] 复用 Steering 小数分拆，`{ expectedRevision: 1, intent: {kind:"hotel_quote",scenario:"B",nightFen:30000} }` 只作种子请求，实际传当前 revision。加减键只改局部输入，点应用才发请求。挂起禁提交，按 revision 清旧选择；同位置等待新结果，失败保留输入并显示重试。Impact 用真实日期显示 12/03→12/05 和两晚，Calculation 展示改签 350、住宿 600、杂费 50。没有时刻不虚构航班。

**回退** 保留单一提交路径，旧布局可恢复，服务端规则不变。

### 3 · 预览、等待和只读历史

复用 Propose → POST /api/actions → Approval → POST /api/actions/:id/resolve。

- [x] 只让当前授权快照、匹配 run/branch/revision、非 replay、无连接错误的最新有效动作可操作。终态快照 connection=idle 可查看并按服务端能力提案。选方案只打开预览，显式填写理由后生成确认单，确认再提交。相同请求重试复用键，409/410 取最新快照并要求重新确认。

**回退** 出现状态不确定时暂停写按钮，继续显示可读回执。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 信息补全及展示策略**　`pnpm build && pnpm test:e2e employee --workers=1`

空日期、非法日期、冲突、多行程、中文输入法回车、仅文字问题均验。默认每轮一张主卡，进度结束折叠，快捷动作最多三个。

<details><summary>可复用的断言片段</summary>

在独立员工会话发送“会议延期了”，在 Mock 桩固定 missing，追加断言。

```js
const clarify = page.getByRole("region",{name:"补全行程条件"})
await clarify.getByLabel("新会议日期").fill("2026-12-04")
await clarify.getByRole("button",{name:"继续试算"}).click()
await expect(page.getByRole("region",{name:"方案对比"})).toBeVisible()
```

</details>

**2 · 方案内联改价、日期轴和费用拆解**　`pnpm build && pnpm test:e2e trip-comparison --workers=1`

核对超预算从 460 到 500，基线 2500 不变。旧报价无编辑字段则只读。快速双击、旧请求晚到、切分支、刷新、输入越界分别测。手机紧凑选择加单列明细，桌面并排对齐。

<details><summary>可复用的断言片段</summary>

在现有 B 区域出现后插入。监听 steering POST，确保一次提交仅发送一次。

```js
const b = page.getByRole("region",{name:"B · 协议酒店"})
await b.getByLabel("每晚报价（元）").fill("300")
await b.getByRole("button",{name:"应用报价"}).click()
await expect(b).toContainText("3,500")
await expect(b).toContainText("500")
await expect(page.getByRole("region",{name:"A · 原酒店"})).toContainText("3,800")
```

</details>

**3 · 预览、等待和只读历史**　`pnpm build && pnpm test:e2e "trip-approval|trip-comparison" --workers=1`

财务未批不变更正式行程。重复确认仅一次效果；审批完成卡变回执并触发 01。验证键盘焦点、滚动暂停、减少动画、手机软键盘和只读回放。

<details><summary>可复用的断言片段</summary>

在批准用例向前回溯历史与模拟断网场景追加。以旧轮容器 history 限定范围。

```js
await expect(history.getByRole("button",{name:"选用此方案"})).toHaveCount(0)
await expect(history.getByRole("button",{name:"确认提交变更"})).toHaveCount(0)
```

</details>
