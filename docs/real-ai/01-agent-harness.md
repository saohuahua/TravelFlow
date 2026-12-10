# 真实模型与 Agent Harness 实施方案

> 状态：实施方案，2026-12-10。本文描述目标与迁移步骤，当前代码尚未完成文中的全部能力。

用户已指定后续开发环境直接使用真实模型。现有 `AGENTS.md`、`SPEC.md` 和 `TASKS.md` 仍保留 Mock 优先及旧验收记录。A1 实施时应同步更新这些契约中的开发环境配置和待验项目，并保留历史实测记录；在该修改完成之前，当前应用行为仍以代码为准。

## 目标和边界

开发环境通过实际模型完成多轮差旅行程分析、只读工具调用、政策查询、试算和待审草案；调用链能从 Run、工具和模型返回一路追踪。开发环境缺少凭据、模型不可用或请求失败时，显示明确错误并保留会话，不再自动切换到模拟模型。

开发环境使用独立租户、独立 SQLite、附件目录及专用模型账号。金额、日期、适用规则、审批人和状态由服务端计算。模型调用和工具只产生读取结果或草案，最终写入继续经过持久化 HITL 命令。保留测试所需的确定性桩，仅用于测试进程，不作为开发环境的可选运行模式，也不把它们的报告标为真实效果。

## 当前审计

| 部分 | 当前代码和证据 | 差距 |
|---|---|---|
| Agent 循环 | `packages/ai-core/src/trip/harness.ts` 用 Pi `Agent`，支持逐轮调用工具、8 轮上限、取消、工具超时、usage；`apps/web/server/lib/demo-runtime.ts` 持久化 Run 并限制 60 秒 | 有单场景循环，尚未证明真实供应商可用；服务端还存在缺密钥时回落模拟模型的分支 |
| 工具 | `propose_trip_change` 解析参数，受控调用 `readTrip` 和 `hotelPolicy`，只输出试算 | 未形成集中注册、授权、模型可见工具清单、统一审计的网关；当前模型可见工具以行程变更为主 |
| 上下文 | `trip/context.ts` 保留最近消息与结构化事实；SQLite Session Tree 与 revision 已存在 | 压缩触发预算、工具调用历史、事实引用版本和真实长对话尚需验收 |
| 模型 | DeepSeek 兼容流式适配与 `streamSimple` 已接入，测试使用本地响应夹具 | 缺真实 API 调用、真实工具调用、断流、重试和 usage 证据；`deepseek-flash` 为候选，账号可用模型需实测 |
| 工具写入 | 正式变更和报销已有审批、版本校验、幂等事务 | 工具必须复用命令提案入口；模型不得直接决定审批或写数据库 |

结论：基础 loop、会话和业务事务已搭建，完整的真实环境 Harness 尚未验收。行程、政策和票据分别独立诊断，避免将单个成功请求当作全能力通过。

## 技术选型

| 决策 | 选择及原因 | 可选方案与取舍 |
|---|---|---|
| 执行循环 | 延续锁定的 `@earendil-works/pi-agent-core@1.8.0` 与 `pi-ai@1.8.0`，应用拥有持久化和授权 | 引入 LangGraph 可表达复杂工作流，但本项目是单进程固定依赖流程，会增加状态与执行边界。Pi 上游资料仅作为设计参考，代码以本仓已锁定包 API 为准 |
| 运行模型 | 首选现有 DeepSeek 适配器，开发环境显式配置模型、地址和密钥 | 另一 OpenAI 兼容模型仅在配置和真实能力验证后纳入白名单，不能根据兼容名称假设工具协议一致 |
| 工具描述 | Zod 作为领域验证源，适配为供应商兼容 JSON Schema，服务端再次验证 | 仅依赖模型遵循 schema 无法保证权限或数值正确 |
| 持久状态 | SQLite 参数化 Repository、顺序迁移、事件与快照同事务 | 独立队列和多 Agent 编排不在当前范围 |
| 诊断 | runId、revision、toolCallId、耗时、结果码、实际 usage 与版本摘要 | 保持模型私有推理、原票据和完整提示词不进入常规 Trace |

Pi 的上游文档提供 Agent、工具事件和 steering 的参考，其当前版本可能与本项目锁定版本不同。落地前以 `node_modules/@earendil-works/*` 的类型和切片 0 探针为准。[Pi Agent 参考](https://github.com/badlogic/pi-mono/tree/main/packages/agent) · [本仓 Pi 探针](../../packages/ai-core/src/probe.ts)

## 工具注册与调用

注册表只在服务端启动时由代码构建。第一批工具为 `trip.read`、`policy.search` 和 `trip.propose_change`。`trip.propose_change` 仍然复用现有试算与持久化草稿逻辑；拆分或合并模型可见工具时必须保留一次原子授权和现有调用者行为。政策问答先使用同一个只读服务，具体引用方案见文档 02。

```ts
type ToolContext = {
  tenantId: string; actorId: string; capabilities: readonly string[];
  runId: string; branchId: string; revision: number; signal: AbortSignal;
};
type ToolDefinition<I, O> = {
  name: string; version: string; description: string;
  input: { parse(value: unknown): I }; output: { parse(value: unknown): O };
  capability: string; effect: 'read' | 'draft'; timeoutMs: number;
  execute(input: I, context: ToolContext): Promise<O>;
};
```

该接口是拟议类型，具体 Zod 类型以实现为准。注册时拒绝重名、缺 schema、未知 capability 和未声明副作用的工具。模型仅收到该主体允许的名称、描述和输入 schema，不收到租户、身份、密钥或数据库句柄。执行顺序如下：

1. 用服务端身份与 Run 构造上下文，读取注册表并生成白名单。
2. 校验工具名、schema、当前 revision 和 capability，再在 SQL 层附加 tenant、actor、资源条件。
3. 使用独立超时和取消信号执行；工具外部调用在事务外；对失败分类与可重试性做白名单映射。
4. 输出经过 schema 校验的最小结果，按序记录工具开始、结束、错误码和耗时；不得记录原始参数及原件。
5. 版本变更或取消后丢弃迟到结果，统一将工具调用 ID 与模型消息配对。需要正式写入时返回已校验草案引用，由现有 `/api/actions` 发起与确认。

| 工具 | 最小输入 | 输出 | 二次授权及效果 |
|---|---|---|---|
| `trip.read` | 服务端授权的 tripId | 允许查看的日期、预算、项目摘要 | 本人行程；只读 |
| `policy.search` | 查询、业务日、范围 | 授权锚点、覆盖度、索引版本 | tenant、部门、版本及日期过滤；只读 |
| `trip.propose_change` | 新会议日或延期、返程约束 | 试算 ID、分项、证据和冲突 | 本人当前 Run 和 revision；草案 |

## 模型运行与失败语义

- 显式开发配置：`NUXT_TRIP_MODE=live`、`NUXT_TRIP_API_KEY`、`NUXT_TRIP_MODEL`、`NUXT_TRIP_BASE_URL`。配置校验在 Run 创建前执行，缺失返回 `MODEL_UNCONFIGURED`，不创建伪成功 Run。
- 使用密钥注入环境变量，启动日志和错误响应不显示密钥；保留 `modelId`、provider、调用次数、token 来源、失败类型与耗时。模型名称和 API 的实际支持情况以账号请求证据为准。
- 总预算 60 秒、最多 8 轮、单次模型调用 15 秒、工具调用单独超时；可重试的 429、5xx、网络错误最多重试一次，记录每次调用与退避。超时、断流、schema 无效、拒绝授权分开显示。
- 仅在当前 revision 仍有效时发布结果。出现一次完整工具结果后若后续模型超时，不发布不完整方案；用户可以重新发起 Run。
- 针对真实调用做最小化数据发送。政策片段标记为外部数据，模型输出只用于建议和解释，卡片金额及审批动作从服务端计算结果渲染。

## 分批实施

### A1 真实配置与模型连通

涉及 `apps/web/nuxt.config.ts`、`apps/web/server/api/runs/index.post.ts`、`apps/web/server/lib/demo-runtime.ts`、`packages/ai-core/src/trip/harness.ts`。移除开发入口中的自动模拟回退，建立配置诊断和真实模型失败码，保留既有 Run 恢复协议。

验收：无密钥返回明确错误且不出现 `mock` 成功记录；配置有效后记录一次真实流式请求、模型 ID、usage 来源；401、429、超时、断流都有独立结果。现有 `node --test packages/ai-core/test/trip-change.test.mjs` 与 `node --test apps/web/test/run-budget.probe.mjs` 继续通过，真实请求另输出脱敏证据。

### A2 工具注册和鉴权网关

新增 `packages/ai-core/src/tools/registry.ts`、`packages/ai-core/src/tools/gateway.ts`，调整 `trip/harness.ts` 与 `apps/web/server/lib/demo-runtime.ts` 的窄接口。先增加重复注册、未知工具、非法参数、跨租户访问、无能力、结果校验和超时的失败测试，再将现有行程工具移入网关。输出可追溯注册表版本、工具版本和结果摘要。

验收：工具执行前后均有唯一事件，越权查询与非法参数无业务副作用；不同租户、不同 session 与过期 revision 无法读到别人的行程和引用。连续相同工具调用不会导致正式写入。

### A3 多轮、恢复和预算

涉及 `packages/ai-core/src/trip/context.ts`、`apps/web/server/lib/demo-runtime.ts`、`apps/web/server/lib/session-tree.ts`、`packages/shared/src/protocol.ts`。固化工具调用和结果的模型上下文映射，构造多轮、缺参、冲突、重复调用、重启、中途 steering 和旧结果迟到场景；保留结构化事实与证据版本。

验收：真实模型完成“会议延期两天→查看政策→比较 A/B→要求修改酒店→生成待审”并可刷新恢复；相同请求幂等，未确认前行程与预算池不变，审批后恰好一次写入。超时和模型拒绝保留可重新发送的对话。

## 交付证据

每个批次记录 Git SHA、锁文件哈希、模型 ID、端点区域、数据集版本、调用时间、成功与错误类别、测试命令、脱敏 Trace 和实际费用口径。真实凭据与用户原始数据留在服务端。目标地址、账号开通和可用模型由接入环境提供，不作为编写注册表和参数校验的前置条件。
