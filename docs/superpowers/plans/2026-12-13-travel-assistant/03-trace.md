# 03T · AI 管理员调用链与火焰图 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从一个会话定位到某一轮中的一次模型请求，查清它收到了哪些可见条件、返回了什么、哪里慢或失败。

**Architecture:** 复用现有 Trace 接口、分支和回放。补齐真实调用级观测，员工与管理员分别投影。

**Tech Stack:** Pi、Nitro、SQLite、shadcn-vue Trace / Resizable / Tabs、SVG。

## Global Constraints

沿用 [总入口的工程约束与版本](README.md#global-constraints)。路径 app/、server/、test/ 均相对 apps/web/。先读本篇列出的契约，完成后在 TASKS 记录命令、结果和未验项。

---

用户两张参考图分别示范“失败轮次中选中成功工具的输出”和“成功轮次中查看模型元数据”。本篇按这两个状态复刻交互层次，沿用行智主题。截图里的业务内容、模型名、耗时、Token 和外部工具都不是本项目数据。先读 SPEC §3、6、8、DESIGN §5、[03](03-stream.md)。

## 1. 页面规格

```text
历史记录    6 个会话                         筛选     跟进中     刷新     关闭
┌ 会话 ─────┬ 调用轮次 ───┬ 总耗时 · 实测 Tokens · 本轮状态       调用链 | 火焰图 ──┐
│ 当前会话   │ 第 1 轮  成功 │ ▼ 用户输入                  │ ◇ 查询差标       成功    │
│ 脱敏标题   │ 摘要和时间    │   ├ 模型理解      时长  状态 │ 工具 · 耗时 · 开始时间   │
│ 最近活动   │ 第 2 轮  失败 │   ├ 核对行程      时长  状态 │ 输入 输出 执行信息 元数据 │
│ 轮数      │ 时间与用量    │   ├ 查询差标      时长  状态 │ 结构化 | JSON      复制 │
│           │              │   └ 整理回复      时长  失败 │ 结果、来源、缺失原因     │
└───────────┴──────────────┴───────────────────────────┴──────────────────────┘
```

- 从 /ai?tab=trace 的会话行或运行列表打开近全宽 Sheet，顶栏有会话数量、刷新、关闭。选择会话 → 轮次 → 节点 → 详情页签。用 query 的 session、branch、run、revision、span、view、panel 恢复选择，兼容只带 run/span 的旧链接。关闭返回原筛选和滚动位置。继续保留 Eval、Sandbox、原运行对照与只读回放。
- ≥1440px 推荐 220 / 232 / 340 / 剩余，详情最小 420px，前三栏可调，独立滚动。1024–1439px 折叠会话与轮次为带返回的两级列表。更窄按会话、轮次、树、详情逐级进入，返回恢复选中节点和位置。选中态浅珊瑚底加描边，成功与失败用图标、文字和颜色，长名截断可聚焦查看。
- 会话栏显示安全标题、模式、渠道、最近时间、轮数。轮次按用户发送顺序编号，Run 是一次轮次，Steering 为该轮的修订，重新生成是关联新轮，模型多次往返属于节点。追问并入根会话、标明分支。无关联的凭证识别独立分组，按 attempt 识别重试。筛选时间、来源、模型、模式、类型、状态、失败及安全标识。数字为当前授权筛选结果，避免将已加载页数当总数。
- 调用树按真实父子关系和开始时间排序，显示节点类型、名称、等待、耗时、状态与重试序号。根节点为一次处理，用户输入是事件或叶节点，不虚构持续时间。失败轮默认选首个未恢复错误，允许查看同轮其他成功节点。支持折叠、仅失败、上一处/下一处、展开祖先、键盘方向键与 Enter。
- 火焰图用横轴相对开始时间，纵向按父子深度和并行轨道，缩放、平移、适配全程、悬停精确时间。可视宽度设最小点击区但不篡改时长，缺结束时间显示开口或“未记录”。不把已有瀑布图改名冒充火焰图。两种视图共用 selectedSpanId，双向定位，切换、自动刷新和暂停跟进均保留手选节点。

## 2. 四个详情页签

头部固定名称、类型、状态、开始时间、持续时间，模型节点另显输入、输出、总 Token 和数据来源。输出和输入的结构化表与可复制 JSON 使用同一个脱敏 DTO，支持换行、展开层级、搜索字段和截断说明。复制仅当前可见投影，不发送外部消息。

| 页签 | 模型调用 | 工具 / 检索 / 业务节点 |
|---|---|---|
| 输入 | 任务意图、脱敏问题片段、历史轮数、给到的业务条件、技能版本、可用工具名、脱敏引用计数 | 经 schema 校验的具体参数值、来源与单位。例：城市等级、服务日、是否保留原票、所用业务版本 |
| 输出 | 经公开投影的答复片段、结束原因、工具选择或结构化计划的允许字段 | 真实状态、合规结论、分项和差额、条款锚点、缺失字段、候选数量、受控产物引用 |
| 执行信息 | 排队、请求开始、首个公开片段、结束、重试、错误类别、取消、是否被替代 | 授权校验结果、依赖、工具耗时、检索排序、重算或复用原因、重试和恢复建议 |
| 元数据 | traceId、spanId、parentSpanId、sessionId、branchId、runId、revision、provider、modelId、stopReason、渠道、模式、时间、用量及缓存命中 | 同一组公共 ID、toolCallId、registry 和工具版本、attempt、政策版本、规则版本、数据源、采集与脱敏版本 |

无数据要区分“未采集、无权限、不适用、正在执行、截断、已过保留期”。字段来源至少分用户、服务端、工具、模型公开回复、提供方实测、估算。**不能先把原始数据给浏览器再打码。** 员工端的输入为“会议延后两天，保留原票”，输出为“原返程冲突”，可看依据；员工不请求 /api/ai/trace。

```json
{
  "kind": "tool",
  "name": "search_policy",
  "status": "succeeded",
  "inputs": [
    {"key":"cityTier","value":1,"source":"trip"},
    {"key":"serviceDate","value":"2026-12-04","source":"user"}
  ],
  "outputs": [{"key":"coverage","value":"partial","source":"policy"}],
  "redacted": true,
  "truncated": false
}
```

此为结构示例。成功调用可以得到部分覆盖结果；调用成功不等于费用合规。

## 3. 从真实调用采集，别从屏幕倒推

现有 `server/lib/ai-trace.ts` 从 013 的 demo_trace_events 拼接工具和检索；016 的 demo_trace_span_details 目前主要由 demo-showcase.ts 写入。现有列表截取 60 项，TraceContextUsage 以总量为主。先用一次包含两次模型请求和一次工具的合成运行复现“找不到两个独立模型节点”，再接采集。

- [ ] 在 `packages/shared/src/ai.ts` 扩展 TraceSpan、TraceDetail、TraceFilterSchema，增加 user_input、llm、tool_attempt、render 等实际可采集类型，新字段对历史可选。新增 `packages/ai-core/src/trace.ts` 定义窄观察接口，类型暴露时同步 package.json exports，连接与写库归 Web。
- [ ] 在 `packages/ai-core/src/trip/harness.ts` 的每次 streamFn 开始取唯一 ID，按同一次调用关联 response、首段、message_end、abort、error。理解、工具后生成、最终回答分节点。工具在 `src/tools/gateway.ts` 开始与结束处关联 toolCallId、attempt 和发起它的调用。检索与识图对照 `src/policy/model-studio.ts`、`src/receipt/extract.ts` 和 Web 的 receipt-files.ts，确实调用外部服务才记模型节点。底层重试次数不可得则标未知。
- [ ] `server/lib/trace-recorder.ts` 新增白名单字段映射，严格类型、长度、深度和枚举，超出上限显式标记。先清洗再持久化。禁止请求头、原始请求/响应体、Cookie、原票、完整提示词、私有推理、自由异常栈及任意工具全文。人名、客户、订单号、联系方式、文档片段均按权限遮蔽。不能安全脱敏的自由文本只留结构化摘要。切勿把模型公开片段写进员工 SSE 的技术字段。
- [ ] 增加下一号 `server/demo-migrations/020-trace-calls.sql`，保存 tenant_id、trace_id、span_id、parent_span_id、resource_kind、resource_id、revision、attempt、start_at、end_at、status、safe_json、updated_at，主键 tenant_id + trace_id + span_id，按资源和起始时间索引。按稳定节点 ID 起止更新，禁止终态被迟到的 running 覆盖。事先校验资源归属。重启将未闭合调用标 interrupted，不补造精确结束时间。真实租户开启新字段前落实 D7 范围、留存与清理。无新增许可时仅在隔离样本验证。
- [ ] `server/lib/ai-trace.ts` 统一合并新观测和原事件，优先调用级数据。按 run、revision、toolCallId、attempt 去重，不按工具名合并多次调用。旧 run 无观测时保留原摘要并明示缺口，不用最新行程重构历史输入。列表新增 `GET /api/ai/trace/sessions` 和 `GET /api/ai/trace/sessions/:id/turns`，按 tenant+trace.read、筛选、稳定游标查询后分页；原 /api/ai/trace/:id 提供单轮详情。四栏不依赖先加载前 60 条。
- [ ] `app/components/ai/Trace.vue` 保留外层筛选和模式，新增 TraceExplorer.vue、TraceTree.vue、TraceFlame.vue、TraceInspector.vue，沿用 Replay.vue。首屏仅拉会话和选中轮。实时跟进先用选中运行的增量轮询，建议前台 1–2 秒、以版本/水位跳过无变化内容。切轮 abort，后台暂停，回前台立即刷新，终态停止，waiting_approval 改手动刷新或低频检查。明确显示实时/已暂停/失联。无权不请求，权限撤回清空。
- [ ] 样例页复现两张参考图状态，再做一次经许可的真实合成问题核验。确认树的节点数来自调用而非消息数，点击 JSON 复制后无原文泄漏，回放不触发新模型或写入。更新 SPEC §6、DESIGN §5。建议提交 `feat(trace): inspect per-call inputs outputs timing and usage`。

```ts
type Observation = {
  spanId: string, parentSpanId?: string, attempt: number, startAt: string,
  endAt?: string, queuedAt?: string, firstPublicAt?: string,
  inputTokens?: number, outputTokens?: number, totalTokens?: number,
  cacheReadTokens?: number, cacheWriteTokens?: number,
  usageSource: 'provider' | 'estimate' | 'unavailable'
}
```

**口径**　时间库内 UTC、界面按上海时区。轮次墙钟耗时取真实终点减起点，审批等待单列。并行子节点不能直接相加。排队仅用 startAt 减 queuedAt；缺 queuedAt 时相邻节点间隔只能叫“间隔”。首个公开片段和首个提供方响应分别计时。总 Token 优先取提供方 total，缺失仅在明确定义可相加时由输入输出推算并标来源。缓存命中按提供方口径单列，不能再加一次。按唯一调用汇总，严禁再叠加旧 contexts 总数、父跨度或回放。只测到部分时展示“已测 N 次 / 共 M 次”，未测不标零。
