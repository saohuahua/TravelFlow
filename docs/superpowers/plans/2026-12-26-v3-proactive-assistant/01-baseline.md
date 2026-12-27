# 01 ｜从真实调用链确定重构边界

## 开工顺序

在仓库根运行 `git status --short`、`git diff --stat`、`git rev-parse --short HEAD`、`node -v`、`pnpm -v`。检查根及四个 workspace 的 package.json、pnpm-workspace.yaml、pnpm-lock.yaml、.node-version。先找 TASKS 中仍未通过的部署与 Live 门槛，结合后文最新验收去重。无主机、证书、企业测试租户时记录依赖，继续本机部分。不要读取或打印 .env 中的凭据。

基线工作区含 V2 修改与未跟踪的 029 迁移、财务分析、Eval 候选箱、测试文件。TASKS 末尾记载 112/112 单测、72/72 Mock Eval、47/52 E2E；三处旧断言和一次 hydration 报警仅是当时记录。当前文件已继续修改，先复现再决定是否还要改。历史回环代理和备份验证不能代表生产环境。

## 跟一遍数据

下表中 S = apps/web/server，A = packages/ai-core/src，W = apps/web/app，P = packages/shared/src。定位靠函数，行号会漂移。

| 从哪里读 | 现有职责与约束 | V3 改造动作 |
|---|---|---|
| S/api/runs/index.post.ts → S/lib/demo-runtime.ts | `queueTripRun` 组织一轮，`scheduleRun` 管内存控制器与异常；`activeRuns`、`readyTrials` 只在本进程可见 | 不把跨天等待塞进 Map。仅提取新旧入口都要用的授权读取与投影，保持旧 Run 启停路径 |
| A/trip/turn.ts → A/trip/harness.ts | `understandTripTurn` 给出受限 TurnPlan，`runTripHarness` 组合工具、模型、事件与预算 | 保留现有 consult/trial 边界。新能力从只读询问和建议卡进入，见 04 |
| A/trip/context.ts、A/tools/{registry,gateway,trip-tools}.ts | 上下文裁剪、工具选择、Schema、超时、revision、审计 | 复用网关，新增授权事实的窄接口，避免工具直接拿 DB 或从模型读取 actorId |
| S/lib/demo-repository.ts | `writeOnce` 按租户、用户、命令、请求键缓存回执，比较请求摘要；启动将 running Run 置 interrupted | 保留原语义。先鉴权再查回执。任务恢复另外处理，绝不把旧 Run 改回 running |
| S/lib/session-tree.ts、trip-steering.ts、trip-actions.ts | 分支、修订、安全点、变更确认 | 只消费已生效行程。试算、待批、受保护咨询分支不改变已安排检查 |
| S/lib/receipt-ledger.ts | `readReceiptPrecheck` 计算凭证版本、预算和制度；`previewSupplements` 用退回快照比较当前证据 | 抽一个受权读取函数，退回时二者串接。仅返回缺项代码、授权引用、已算数字 |
| S/lib/reimbursements.ts | `readOwnReimbursement`、`createReimbursementDraft`、`proposeReimbursementAction`、`resolveReimbursementAction` | 已批准后原函数允许特定新建路径，助手不可据此为旧行程循环建单。退回走 resubmit |
| S/api/trips/[id]/reimbursements.post.ts | `DraftReimbursementSchema` + `writeOnce` + `createReimbursementDraft` | 保存仍走这个入口。当前只接 expectedEvidenceVersion 和可选 expectedVersion，禁止把新字段直接塞入 strict schema |
| S/lib/home-tasks.ts → S/api/home.get.ts | `homeTasks` 合并退回单、过期确认、冲突、待批、中断；`homeNotices` 单列；mine 计算 pendingCount | 引入业务键合并函数，保留原有排序优先级。不能把每个后台执行当一条待办 |
| W/pages/home.vue、W/components/trip/TripPassport.vue | 当前行程、待办、结果通知；approved 映射第 4 阶段“报销打款” | 改为“审批通过”，使用事实状态，退回显示下一步，保留标题及直达入口 |
| W/pages/trips/[tripId].vue、W/components/trip/{ReceiptPrecheck,Reimbursement,Attachments}.vue | 预检、附件、草稿、补件锚点与确认 | 复用现有表单和 useReimbursementActions。新卡只传资源引用，跳转后复查 |
| S/plugins/demo.ts、S/lib/demo-identity.ts | 插件受 demoEnabled 控制，当前身份依赖登录令牌，部分能力有独立角色 | 后台没有 H3 请求。正式启用需要独立受限任务主体。严禁缓存 Cookie、伪造员工或借管理员权限 |
| S/lib/{trace-recorder,ai-trace}.ts、S/api/ai/metrics.get.ts | 调用记录和通道指标 | 关联已有 Run 的观测，不为无模型检查伪造 token 或调用节点；新增观测先看 D7 |
| apps/web/test/notification-outbox.test.mjs、notification-fixture.mjs | D6 已有隔离租约、重复、未知送达样例 | 迁移其故障用例思路。任务执行与消息投递分开，夹具没有生产投递能力 |

## 三处容易误判的接口

**已有 homeTasks 为什么还要 Task？** 前者由当前记录即时算出，适合回答“现在有哪些事”。后者保存员工授权的长期意图、下次检查时间、停止状态和进度。没有订阅也能展示基础待办，停止订阅也不能隐藏财务退回要求。

**ReceiptPrecheck.version 是否足够？** `receipt-ledger.ts` 的 policyHash 输入包括行程版本、制度快照、预算、附件、更正、确认、警告、支付覆盖及津贴总额。不能假设它覆盖所有租户开关、审批版本、账单候选和时钟。跟进决策用额外版本向量，原有字段保持原义。上线前逐项检查新用到的输入是否被覆盖。

**可以直接在首页读所有附件吗？** 首页已查行程、差标、预算、待办。首版只对当前选中行程显式获取详情，不在列表循环调用 computePrecheck。正式任务只投影轻量摘要，行程详情再加载证据。首页切换行程时丢弃前一请求的迟到结果。

## 重构纪律

- 首先保留旧入口，由新入口调用同一事实读取函数。第二个消费者出现后再抽公共逻辑。
- 不把 600 行的 demo-runtime.ts 整体搬家。优先分离“拿到哪些事实”和“如何呈现”，只在同一切片迁出被复用的小段。每次迁出记录旧调用点、替代函数、行为等价例。
- 不重写 SQLite 访问层，不新增通用 DAG、队列服务、第二套会话表、模型专属 ORM 或评测进程。遵守现有应用与 ai-core 的依赖方向。
- 看到现有 `demo_` 表名不要自动改名。核实启动、迁移发现和生产身份路径后再决定正式表所在位置。现有规划已给 Track B 预留 030、031，见 [旧计划](../2026-12-18-product-delivery/README.md)。
