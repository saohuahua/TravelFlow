# Trace 定位、只读回放与故障复现 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从一次失败定位到具体节点，使用脱敏输入独立复现差异。

**Architecture:** 保留 traceDetail 的授权与事件白名单。只读回放和隔离重跑分为两个入口。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 可直接开始。核对 SPEC §3、§6–8，DESIGN §5，TASKS §5–6。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D7 前只读现有投影及合成夹具，不留存新敏感信息，不接真实服务。

---

## P1 · 业务价值与选择

同一失败能够在没有用户原票、密钥和外部账单的条件下复现，便于个人维护期间定位版本回归。

完整录制请求简单但容易泄露信息。推荐存已有可展示事件、版本和白名单输入指纹。不能复现的节点明确说明缺哪个版本。

## 文件与职责

- `apps/web/server/lib/ai-trace.ts`、`packages/shared/src/ai.ts` 和 `apps/web/app/components/ai/Trace.vue` 增强定位与对照。
- `apps/web/test/ai-trace-fixtures.mjs`、`apps/web/test/ai-console.spec.mjs`、`apps/web/test/ai-console.test.mjs` 验证只读。
- 新增 `packages/eval/src/replay.ts` 记录隔离重算差异，`packages/eval/test/eval.test.mjs` 验收。

## 实现路径

### 两条执行路径

| 动作 | 能力 | 数据与副作用 |
|---|---|---|
| 打开回放、跳到某步 | trace.read | 只读已授权的 TraceDetail，不请求原凭证、不启动模型 |
| 导入脱敏候选并运行 | eval.run，且允许读取候选 | 独立临时库和附件副本，禁止连接正式命令 |
| 比较两次记录 | 两份记录分别鉴权 | 展示规则、证据、耗时和结果变化，不外泄不可见资源 |

以 runId、revision 定位一轮，以 toolCallId 或检索阶段加出现次数识别同轮节点。跨 Run 比较按业务阶段、出现次序、策略版本对齐，禁止直接比较随机 ID。保留工具耗时与总墙钟差，重叠调用不能相加作为用户等待时间。

### 数据完整性

ai-trace.ts 已按 run.started、run.status、tool.status、retrieval.stage、revision.changed 读取白名单。本次不要直接附加全量 message 或 block。需要费用结果时从已授权投影取规则版本、节点标识、是否超预算与来源类型。无关联权限只显示阶段，不新增直达原单链接。只读 UI 可以回看步骤；改输入、换模型或重新执行只能在独立评测副本中发生。

### 1 · 定位首个分歧

扩展 traceDetail 的脱敏投影，优先复用 spans、contexts 和 artifactRefs。

- [x] 识别首次失败、被取代的 revision、缺证据、超时、恢复点。链接只带已授权 run 和 span 键。右侧按“输入摘要 → 规则依据 → 输出 → 后果”展示。没有真实 usage 的统计标估算；没有 endAt 时不造耗时。播放仅移动本地游标，前后步不创建 Run。

- [ ] D7 待确认后再开放获授权失败记录转候选和重跑入口。当前对照只读取两份已有授权投影。

**回退** 隐藏回放按钮，保留原列表和详情。

### 2 · 从失败构造复现用例

在 eval 内实现 replayStep，仅允许确定性计算、规则和凭证夹具。

- [x] 仅合成报价夹具。输入使用 `{kind, inputHash, ruleVersion, fixtureId, expected, allowedEffects}`。先验证版本和摘要，找不到映射就标不可复现。工具结果替换必须生成独立副本和新哈希，执行后对金额、证据和副作用做差异比较，交 13 的开发集候选。脱敏结果不可自动晋升金标。

**回退** 禁用重跑，只读回放照常可用。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 定位首个分歧**　`pnpm build && pnpm test:e2e ai-console --workers=1`

只读账号逐步回放无 POST；缺帧有缺口提示，错误 ID 返回 404；运行摘要无原件、完整提示或私有推理。

**2 · 从失败构造复现用例**　`node --test packages/eval/test/eval.test.mjs`

同输入结果一致；更换规则或报价出现预期差异；不可触发批准及任何对外投递。
