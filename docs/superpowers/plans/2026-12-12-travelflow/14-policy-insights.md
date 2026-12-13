# 政策沙盒与费用分析 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 解释超标原因，并在冻结样本上比较不同住宿标准的影响。

**Architecture:** 分别使用员工本人已授权费用和沙盒样本。复用 replayPolicy，变更只生成模拟草案。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 可直接开始。核对 SPEC §4–5，DESIGN §5，TASKS §5。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D8 前只做现有沙盒范围内统计。跨部门查询、成本优化目标和扩充规则均需确认。

---

## P2 · 业务价值与选择

制度制定者可看到哪些费用受影响、理论可报金额变化多少；员工可以定位自己频繁超标的月份与行程。

模型直接归纳无法保证数字准确。优先有限筛选器与固定聚合，模型只解释已算好的数。现有样本未覆盖全年时不外推全年节省。

## 文件与职责

- `packages/ai-core/src/policy/sandbox.ts`、`apps/web/server/lib/sandbox-fixture.ts`、`apps/web/server/lib/policy-sandbox.ts` 管理冻结样本。
- `packages/shared/src/sandbox.ts`、`apps/web/app/components/ai/Sandbox.vue` 展示结果与来源。
- `apps/web/test/policy-sandbox.test.mjs`、`apps/web/test/ai-console.spec.mjs` 覆盖回放。员工个人分析经 D8 确认后在 `apps/web/app/pages/trips/index.vue` 提供。

## 实现路径

### 指标边界

- 样本基准必须相同，dataset.version、hash、scope、规则快照不一致则拒绝对比。fixture 与 database 分开。按 sampleId 对齐，检查样本覆盖和缺失记录。
- 超标条件 actualFen > capFen；理论可报为 min(actualFen, capFen)。实际 520 元，上限 500→550 元时理论差额 +20 元，超标减少 1；金额恰好等于上限不计超标。
- 费用分析只接受白名单维度，如本人、授权时段、城市和类别。原计划、批准后预算、已核销费用不能混用。样本不足显示明细和缺口，不生成“涨价导致”等无证据的因果判断。

### 具体接入

Sandbox.vue 直接消费 rows 的 oldExceeded、newExceeded、oldPayableFen、newPayableFen 和 anchor。差额按 newPayableFen − oldPayableFen 汇总，负值单独标“减少”。样本集切换清除旧选中行及旧补丁预览。新返回结果必须与当前 draftId、dataset.hash 匹配，迟到响应不覆盖正在查看的样本。

### 1 · 补足决策视图

消费 SandboxResult.metrics 和 rows，不重复请求制度正文。

- [x] 旧新两列同时显示样本数、超标率、新增与解除超标数、理论差额。按等级、服务日和价格区间过滤，筛选后明确分母，点击差异回到版本锚点。相同输入二次运行比对 resultHash，层级变化不修改原始 rows。

**回退** 恢复逐行视图。

### 2 · 反推可行政策与个人趋势

D8 后增加有界 capFen 候选，个人趋势仅用本人授权的 09 对账数据。

- [x] 仅在 `policy-impact.test.mjs` 使用合成样本验证候选排序、精确 3% 边界、无解、空集和零基准。个人月份和行程筛选只验证合成数据，不读取真实员工明细。
- [ ] D8 待确认后开放业务入口。逐个执行允许的住宿 cap 替换，使用同一冻结样本。示例“成本增加不超过 3%”比较 newTotalFen×100 与 oldTotalFen×103，用安全整数或 BigInt；原额为零单列。按解除超标最多、增量最小排序，给出候选和证据，明确实际审批次数未知。个人查询将自然语言映射到受控筛选参数，服务端聚合后点回相关单据。

**回退** 禁用候选枚举和个人分析，已保存的独立草案保留。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 补足决策视图**　`pnpm build && node --test apps/web/test/policy-sandbox.test.mjs`

合成集与库内集隔离，旧新规则相同时净变化为零，回放模型调用为零，正式规则哈希不变。

**2 · 反推可行政策与个人趋势**　`pnpm build && pnpm test:e2e ai-console --workers=1`

无解和无样本都单列。AI 管理员无单据权限时不可下钻。员工不能查看他人的汇总或原票。
