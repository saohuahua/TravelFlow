# 真实评测、开发回归与发布判定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让决策、RAG、协作和 UI 改进有可比较的结果，并能区分回归通过与真实业务成功。

**Architecture:** 复用 Promptfoo 与 E1–E4，按每次执行的真实数据来源聚合。新增功能先建 dev 集，不改现有留出集。

**Tech Stack:** Node 24.19.0 · pnpm 12.8.1 · TypeScript 5.9.3 · Nuxt 4.7.1 / Vue 3.5.47 · node:sqlite · node:test / Playwright 1.65.2

## Global Constraints

- 先读[执行约定](./README.md)与[决策清单](./DECISIONS.md)。技能可用性及执行授权按入口说明处理。
- 可直接开始。核对 SPEC §7–8，TASKS §6，docs/real-ai/03-live-evaluation.md。
- 仅使用授权范围内的服务端数据。整数分、Asia/Shanghai 业务日。工具只读或草拟，正式写入需持久确认、版本和幂等校验。
- D7 前可改来源标注、离线回归。外部费用、真实样本或发布阈值独立确认。

---

## P1 · 业务价值与选择

避免因为预设误差、模拟 409 或缺凭据造成错误的质量判断。每次改版能回答“哪些真实问题得到改善、代价多少、哪些仍然没有测到”。

再引入第二套评测平台会重复维护数据和报告。优先补强现有 Grader 与数据来源，借鉴引用完整性、支持性和召回评测方法。

## 文件与职责

- `packages/eval/src/dataset.ts`、`packages/eval/src/fixtures.ts`、`packages/eval/src/graders.ts`、`packages/eval/src/runner.ts` 负责数据、执行、判分和归一化。
- `packages/shared/src/eval.ts`、`apps/web/server/lib/ai-eval.ts`、`apps/web/app/components/ai/Eval.vue` 展示实测来源与分母。
- `packages/eval/test/eval.test.mjs`、`apps/web/test/build-boundaries.test.mjs`、`apps/web/test/ai-console.spec.mjs` 复核隔离。

## 实现路径

### 执行与判定

| 组别 | 固定项与唯一改变量 | 输出 |
|---|---|---|
| E1 | 同模型与任务，仅切换 Skill 按需或全量 | 实测输入 token、成功率、耗时 |
| E2 | 同一冻结资料，模型口算与程序计算各跑一遍 | 精确到分、绝对分差、合规一致率 |
| E3 | 同语料和权限时间过滤，仅改变召回路径 | Recall@5、MRR、正确拒答、引用支持、版本正确率 |
| E4 | 同一配置，每案三次，无响应缓存 | pass@1、三次全对比例、每次错误及原分母 |

扩展开发用例按功能分组。路由检验复合意图漏检、多余模型调用和误建申请；决策用穷举真值测漏解和误推；卡片比较刷新前后顺序、重复块和错误写入；对账测重复计入、漏检、错误归因；交接测证据完整和错误解除缺件。业务通过与 UI 通过分列。真人复核耗时没有现场数据就写未测。

### 判分出口

在 runner.ts 分别核对 primary.attempts、e4Attempts 和 latestByCase。all 模式下 E4 的三次记录需能按 caseId 和 trial 追溯，不能只保留主运行的一次明细。为每案保存执行来源、降级能力、观察到的 effects 和失败类别。正式回归分两列显示固定分母通过率与有效 Live 覆盖率。仅当所需通道真实执行且可比较时生成 Live 版本差异。

### 1 · 纠正来源与分母

检查 mentalMathBaseline、fixtures 内硬编码冲突及 runner 的 liveGateStatus。

- [x] Mock 报告分开保留主运行与三轮 E4，展示执行来源、协议桩、断言缺失、写入和有效覆盖。检索排名取向量或重排阶段，开发夹具单列。
- [ ] 在线配对与服务实测替换桩仍待完成。为每次 attempt 标记执行路径、请求模式、实际模式、降级、usage 来源。预设 drifts 标为合成对照，只进入 Mock。Live 口算仅在隔离环境真实调用，未运行显示缺项。服务授权、重启和幂等样本走真实隔离 API；使用桩时标协议回归。无 Promptfoo 断言记录时单独报告记录缺失，不把未知当成功。保留原始 attempts，不用最后一次覆盖三次结果。

**回退** 旧报告以来源未知只读展示，不重写历史。

### 2 · 建立可重复实验

从 12 导入候选可选，也可从手工标注场景开始。

- [x] 报告附运行配置摘要，保留子进程退出码，限制配置不匹配或 Live 未验证时的对比。沿用 52/20 划分。
- [ ] 新增正式样本与发布评测待 D7。按场景家族去重，人工核实 expected、requiredEvidenceIds、allowedEffects 和 forbiddenEffects。保存 Git、锁文件哈希、模型、提示版本、策略、快照、样本集与规则版本。每轮只改变一个变量。先运行 dev，再获准执行完整验证。控制台只调用白名单子进程，运行过程与退出码持久化，不传原始密钥到报告。

**回退** 禁用新增评测入口，数据集版本可切回，不覆盖报告。

## 最小验收与回归参考

先选一个关键反例锁定行为。只运行本次改动对应的命令，折叠示例按需取用。发布检查见[执行入口](./README.md#交付检查)。

**1 · 纠正来源与分母**　`pnpm eval --mode mock`

72 条既有金标仍可回归，52/20 划分和留出指纹不变。Mock 满分不会使 Live 通过，失败和降级不从分母删除。

**2 · 建立可重复实验**　`pnpm eval --experiment E3 --split dev --mode mock`

对照配置不兼容时不能生成提升百分比；分母为零显示未测；有越权、重复写入或分差即报告失败。
