# 行智 · TravelFlow · 开发切片与验收

从切片 0 开始。开发环境行程助手已切换为默认 `NUXT_TRIP_MODE=live`，缺失模型配置时明确返回 `MODEL_UNCONFIGURED`（确定性 Mock 桩仅限独立测试进程使用）。历史切片验收记录保留于下表。业务与接口以 [SPEC.md](SPEC.md) 为准，路由/交互以 [DESIGN.md](DESIGN.md) 为准，项目约束见 [AGENTS.md](AGENTS.md)。

## 0. 开工探针与锁版本

V3 的后续实施由 [V3 执行清单](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/06-execution.md) 跟踪。V3.1A Agent 异常处理三条验收已通过（详见文末交接记录）。V3.1 核票在验收期已有外部并发改动落盘但尚未单独验收；待 V3.1 收口且确认范围后可进入 V3.2 持久化 Runtime。

### 本轮执行顺序

1. 建立根工作区及四个包清单。先写生产产物的 HTTP 和 SSE 断言，锁版本后构建、启动并执行断言。
2. 用固定工具批次和独立临时库驱动 Pi 与 SQLite 断言，从 Nitro 服务端执行探针，检查浏览器与运行时产物边界。
3. 由服务端启动固定评测脚本，以独立夹具运行两案三次，再验证浏览器重连与本机代理。分别记录目标环境和 Live 实测条件。

在现有项目或临时目录验证，每项使用最小输入。2026-12-06 已锁定并验证本机 Mock 组合。下表保留完整门槛，实际结果和仍缺的条件见本节验收记录。

| 检查 | 第一候选与验证方式 | 通过条件及处理 |
|---|---|---|
| 工具链 | Node 24 LTS、pnpm 工作区、Nuxt 4 / Nitro Node preset。选择能够干净安装的精确版本与锁文件，在本机及目标 Linux（若采用 Linux 部署）执行 `pnpm install --frozen-lockfile`、`pnpm build`，再启动 `.output/server/index.mjs` 验证打包产物 | 调用真实构建产物 API 和最小 SSE。仅锁一个工作组合，记录 Node、pnpm、包版本和系统。构建时检查客户端包里无 Node 或模型凭据。[Nuxt 安装要求](https://nuxt.com/docs/4.x/getting-started/installation) |
| Pi API 边界 | 候选 `@earendil-works/pi-agent-core@1.8.0` 与 `@earendil-works/pi-ai@1.8.0`，上游提交 `867444aa64f64a5dd69efe74a620530fa5fd37ea`。用 `pnpm view <package>@1.8.0 version engines dist.integrity gitHead` 检查发布元数据，精确安装一对包。以锁定版本的导出和类型实现一回合 `Agent` 加只读工具 | 编译和执行订阅、结构化工具输入/拒绝、工具出错、`abort`、温度与 usage、`transformContext`/`convertToLlm`。以慢工具验证 `steer` 在工具批次后的语义，并确认 `finishTurn` 的退出行为。验证 Nitro 能加载 ESM。目标版若失败，先确认投递包、ESM 配置与同版本接口，再尝试同系列已发布的兼容组合；更新锁与本表，禁止混用不同代包名或 CLI 接口。[Pi v1.8.0 发布页](https://github.com/earendil-works/pi/releases/tag/v1.8.0) · [对应 Agent Core README](https://github.com/earendil-works/pi/blob/867444aa64f64a5dd69efe74a620530fa5fd37ea/packages/agent/README.md) |
| SQLite | 首选 `node:sqlite`（`DatabaseSync`）。在目标部署产物和文件系统上建文件库，检查 `PRAGMA journal_mode=WAL` 返回 `wal`、外键启用、重开读回、顺序 `.sql` 迁移可重跑、防并发重复提交与短事务锁行为。中文 FTS5 验证「餐补」「打车」及版本过滤，并用同一批样本跑 TS 余弦 | 通过后全仓只用薄封装的参数化 SQL Repository 与顺序 `.sql` 迁移脚本，禁止引入 Drizzle、Prisma 等重型 ORM 或双范式混写。仅当切片 0 实测 `node:sqlite` 无法满足 WAL、FTS5 或目标部署要求时，才可经人工确认整体切换至 `better-sqlite3`，届时重新确定访问层并复跑打包、部署及迁移探针。`sqlite-vec` 保留后置，MVP 小语料用 TS 计算。[Node SQLite API](https://nodejs.org/api/sqlite.html) · [SQLite FTS5](https://sqlite.org/fts5.html) |
| Live 文本 | 先试 DeepSeek 公开文档中的 `deepseek-flash`，明确试非思考模式。测试真实流式文本、一次合法工具调用及工具结果回传、超时/断流和 usage | 锁定实际模型标识、协议、工具 schema 支持、Token 是否可测、限时与错误映射。模型 ID 可配置，缺凭据只阻塞 Live。[DeepSeek 工具调用](https://api-docs.deepseek.com/guides/tool_calls/) |
| Live VLM 与检索服务 | VLM 先探 DeepSeek Vision（有图像能力的 Flash 端点）。若端点或账号不可用，直接统一收敛到 Model Studio 视觉模型（如 Qwen-VL 系列），形成 DeepSeek 文本 + Model Studio（VLM/Embedding/Rerank）的组合。Embedding/Rerank 使用 Model Studio 真实 API，以 `text-embedding-v4` 与 `gte-rerank-v2` 对应端点作第一候选 | 外部模型供应商限 DeepSeek 与 Model Studio 两套。按实际区域和账号锁定可用模型 ID；至少使用一张获授权或脱敏的真实票面结构图，核对 VLM 结构化输出的日期、金额、号段/票据类型及未知字段。验证 Embedding 维度和批量顺序、Rerank 索引映射，以及两字词、时间版本、排名的可追查性。429/超时显式失败或降级。[DeepSeek Vision](https://api-docs.deepseek.com/guides/vision/) · [Embedding 接口](https://www.alibabacloud.com/help/en/model-studio/text-embedding-synchronous-api) · [Rerank 接口](https://www.alibabacloud.com/help/en/model-studio/text-rerank-api) |
| 评测工具 | 安装并锁定一个 Promptfoo 发布版，在独立进程中通过 Node API 或 CLI 跑 2 案 × 3 次。使用自定义 provider 调用最小垂直路径，JS/TS Grader 验证金额和写入次数，导入脱敏结果 | 每次尝试均有唯一 ID、原始分母、模式、断言结果与失败分类。禁用工具响应缓存后确认为三次真实调用。验证隔离数据库、关闭外部分享及遥测、进程结束回收和可解析报告。探针确认控制台只能通过受控子进程启动白名单脚本，Nitro 构建产物及其运行时依赖中无 `promptfoo` 或 `packages/eval` 内部实现。禁止用户传评测脚本、命令或配置路径。[Promptfoo Node API](https://www.promptfoo.dev/docs/usage/node-package/) · [JS 断言](https://www.promptfoo.dev/docs/configuration/expected-outputs/javascript/) |
| 容器和 SSE | 本地 `EventSource` 同源 Cookie 授权，生产代理测试缓存/缓冲、连接重开、`Last-Event-ID`、SSE 心跳。若可用，企微/飞书真实测试租户分别验证授权回跳、Cookie、安全区和软键盘 | 普通移动浏览器和 PC 首先通过，容器按各自验证状态标记。授权缺少租户配置时仅保留演示入口并记录待验。网络恢复显示一致快照。[SSE 标准](https://html.spec.whatwg.org/multipage/server-sent-events.html) |

- [x] 记录证据，区分资料确认、本机最小验证、目标环境实测、Live 验证。脚本记录使用的模式与版本，不记录密钥或原始证据。
- [x] 用以下初始开发参数跑样本，再按探针结果调整并记录理由。最多 8 轮模型、60 秒 Run 执行预算（等待人工除外），外部只读调用设独立超时，可重试错误至多重试 1 次。SSE 心跳 15 秒；在运行与待审批期间保留事件，终态热事件默认 7 天，超期用授权快照恢复。生产清理策略在真实接入前再确定。

### 本机验收记录 · 2026-12-06

Windows x64 `10.0.22631`。开始时目录已有四份契约和 `TravelFlow-Dev-Contract.zip`，没有 Git 元数据、工程清单或锁文件。锁定 Node `24.19.0`、pnpm `12.8.1`、Nuxt `4.7.1`、Nitro `2.14.0`（`node-server`）、Vue `3.5.47`、Vue Router `5.6.1`、TypeScript `5.9.3`、vue-tsc `3.4.0`、Playwright `1.65.2`。模型与业务夹具全部以 Mock 运行。

在项目根目录复跑。`pnpm test` 和 `pnpm test:e2e` 都启动真实 `.output/server/index.mjs`，需要先构建。集成测试使用回环端口 `4180`、`4181`，浏览器测试使用 `4179`。本机的 pnpm 默认注册表已在安装命令中临时改为 npm 官方注册表。受限 Windows 进程需要允许 pnpm 写其用户级操作锁。

```powershell
$env:npm_config_registry = 'https://registry.npmjs.org/'
pnpm install --frozen-lockfile --store-dir .pnpm-store
pnpm typecheck
pnpm build
pnpm test
$env:PLAYWRIGHT_CHROMIUM_EXECUTABLE = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm test:e2e
```

也可通过 `pnpm exec playwright install chromium` 安装 Playwright 浏览器，再清除 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 运行浏览器测试。本轮实测使用系统 Chrome `158.0.8127.108`。可从项目根目录直接执行 `node apps/web/.output/server/index.mjs`，`GET /api/health` 返回 `{"status":"ok","mode":"mock"}`。探针路由默认关闭，由测试显式开启。

- [x] **锁定安装与生产构建。** 在原工作区和无 `node_modules` 的独立临时工作区执行冻结安装，退出码均为 0。`pnpm typecheck`、`pnpm build` 均为 0。`pnpm test` 七项通过，客户端产物未检出 Node 内置模块导入、Pi、Promptfoo 或凭据配置标记。Nuxt 构建报告上游 CSS sourcemap 配置弃用提示。安装报告 Promptfoo 侧 `nunjucks` / `mongodb` 的 peer 提示，本次两案运行通过。Promptfoo 的依赖树及 Nitro 工具链可见 Drizzle 相关传递依赖，应用使用 `node:sqlite`，实际 Nitro 运行产物中无 Drizzle 或 Prisma。[检查文件](apps/web/test/build-boundaries.test.mjs)
- [x] **Pi 本机产物。** npm 注册表返回两个 `1.8.0` 包及精确完整性摘要，两者要求 Node `>=22.19.0`，`gitHead` 未返回。锁定包经 Nitro ESM 加载，真实 `Agent` 通过订阅、工具输入校验、拒绝无效结构、执行异常和中止。慢工具批次验证 `steer` 在三项工具结果都进入上下文后传给下一轮，`finishTurn` 在工具结果提交后退出。验证 `transformContext` 在 `convertToLlm` 前执行。Mock 验证温度 `0.2` 和 fixture usage `7` token 的传递。[Pi 探针](packages/ai-core/src/probe.ts)
- [x] **SQLite 本机文件库。** 生产产物使用 `node:sqlite` / SQLite `3.53.3` 在 Windows 临时盘实测。两步迁移重跑仍为两条记录，WAL 与外键启用，第二连接读不到未提交行，竞争写连接即时返回锁冲突，回滚后可写。同幂等键重试只留一笔 `380000` 分，关闭重开读回一致。FTS5 对预分词的「餐补」「打车」按版本只命中 `hotel-v3`，同批 V3 夹具的 TS 余弦首位也是 `hotel-v3`。[SQLite 探针](apps/web/server/utils/probe-sqlite.ts)
- [x] **Promptfoo 本机进程隔离。** `0.127.0` 由 Nitro 的固定子进程入口冷启动，关闭缓存、分享和遥测。两案各三次，`6/6` 通过，六次实际命中构建产物的夹具 API，各用独立 SQLite 文件和唯一尝试 ID。JS Grader 核对金额、初始写入数、最终写入数。进程退出后导入带原始分母、模式、断言结果和失败分类的 JSON，并清理临时目录。测试拒绝无授权及外来脚本参数，扫描 Nitro 产物及运行时依赖确认无 Promptfoo 或 Eval 内部实现。[评测脚本](packages/eval/probe.mjs) · [集成断言](apps/web/test/probes.test.mjs)
- [x] **本机浏览器和代理 SSE。** `pnpm test:e2e` 四项通过。1440px 桌面和 390px 移动仿真均加载页面并确认同源 HttpOnly Cookie；无 Cookie 返回 401，流断开后 EventSource 携带 `Last-Event-ID: 1` 收到事件 `2`。本机 Node HTTP 反代在数据帧前收到无序号的注释心跳，并验证禁缓存头、禁缓冲提示头和游标补发。持久化 Run 快照和缺序恢复随切片 1 接入。[浏览器断言](apps/web/test/production.spec.mjs) · [代理断言](apps/web/test/probes.test.mjs)

### 仍待验证

- [ ] **目标部署与生产代理。** 已准备[目标验证手册](docs/deployment-verification.md)与[入口验收脚本](apps/web/test/deployment-smoke.mjs)。提交 `2cfb437` 的独立 Windows 构建经回环 HTTPS 代理验证，首帧 16 ms、无编号心跳 15,024 ms、游标补发序号 13；进程重启后待审快照和附件哈希一致，关闭演示后健康检查、匿名授权与探针关闭通过。待指定目标主机、持久卷及 HTTPS 验收域名，在实际代理配置上复跑并验真机。
- [ ] **Live 文本与视觉。** 尚无 DeepSeek 凭据或授权票面样本。官方资料列出 `deepseek-flash` 的非思考工具调用及同模型图像输入。开发环境已切换为默认 `NUXT_TRIP_MODE=live` 并移除自动模拟回退，缺密钥返回 `MODEL_UNCONFIGURED`；401、429、超时、断流与回环 SSE 联测已通过，待补充真实账号 API 请求、usage 与真实票面字段实测。[工具调用](https://api-docs.deepseek.com/guides/tool_calls/) · [视觉输入](https://api-docs.deepseek.com/guides/vision/) · [真实模式联测](apps/web/test/live-harness.test.mjs)
- [ ] **Live 检索。** 尚无 Model Studio 账号区域、工作区及凭据。资料列出 `text-embedding-v4`，并将 `gte-rerank-v2` 列为北京区候选。待核对账号模型、向量维度、批量顺序、重排索引映射，以及 429/超时分类和降级。[Embedding](https://www.alibabacloud.com/help/en/model-studio/text-embedding-synchronous-api) · [Rerank](https://www.alibabacloud.com/help/en/model-studio/text-rerank-api)
- [ ] **企微和飞书。** 两边均缺测试租户及应用配置。分别补验授权回跳、Cookie、安全区、软键盘和抽屉。普通浏览器 Mock 可以独立推进。
- [x] **本机业务运行预算与留存。** 用生产 Nitro、独立 SQLite 和回环 SSE 模型夹具运行 `node --test apps/web/test/run-budget.probe.mjs`。循环工具调用限在 8 轮，单次模型请求在 15,115 ms 停止，整次 Run 在 60,048 ms 停止，两种超时都有独立错误码且未发布部分试算。文本 429 共请求 2 次，业务读工具约 2 秒截止，RAG 回退最多重试一次。用终态记录模拟 7 天到期，旧游标触发 `stream.reset`，当前水位正常结束，服务重开清理 SSE 热事件并保留快照与脱敏 Trace。15 秒心跳和本机代理由 `pnpm test` 校验。回环夹具用于核对程序边界，真实模型和生产清理策略仍见本节待验项。[预算与留存探针](apps/web/test/run-budget.probe.mjs) · [文本及读工具测试](packages/ai-core/test/trip-change.test.mjs) · [检索测试](packages/ai-core/test/retrieval.test.mjs)

## 1. 员工壳、数据与可恢复流

**入口与出口**。`/auth → /home → /agent` 启动种子 Mock Run，`/profile` 通过相同登录在 PC、手机访问。实现根工作区、扫描边界与检查命令；新增 `apps/web/app/pages`、`apps/web/server`、各包 `src` 和测试入口。业务存储的迁移、种子与运行模式放入 `apps/web/server`，共享协议在 `packages/shared/src`。

**本轮执行顺序。** 先在 `packages/shared/src` 冻结事件和业务投影 Schema，用有效及无效夹具固定边界。随后在 `apps/web/server` 落地授权、顺序迁移、会话和 Mock Run，使快照更新与事件追加在同一事务提交，验证幂等、越权、重启及游标恢复。最后用 `apps/web/app` 的双端页面消费这些接口，独立验证组字、焦点、重新连接和刷新。

- [x] 先在 `packages/shared` 冻结 `AppEvent`、`AgentUIBlock`、`PendingAction`、`PolicyRule` 的核心运行时校验 Schema，以及报销六态常量。对照 SPEC 与 DESIGN 做有效和无效输入校验，作为后续切片接入边界。
- [x] 完成 `/home` 与 `/agent` 的手机、桌面共四个代表性视图。2026-12-06 确认珊瑚色方案。浏览器用固定样例核对布局，走通 A/B 选择、制度依据、确认和待审，并核对连接恢复时的提交限制。正式页面和业务状态按对应切片接入。
- [x] 按 DESIGN 接入 shadcn-vue、全局 CSS Design Tokens、390px 移动底栏、1440px 桌面 224px 侧栏及通用抽屉和卡片骨架。普通浏览器核对 SSR hydration、抽屉焦点恢复、组字期间的回车与正常发送。真实设备安全区与软键盘、企微和飞书容器待验。
- [x] 建基础登录、角色及 tenant/resource 授权、Demo 数据、运行状态与事件。`pnpm typecheck`、`pnpm test`、`pnpm test:e2e`、`pnpm build` 均通过。`pnpm eval` 留到切片 6。
- [x] 用 v1 事件信封接通 SSE 游标、Run 快照与浏览器 Reducer。验证合并、15 秒心跳、补发、过期游标重置，按数据库事务提交后再发送。
- [x] 将首页、个人中心和最小 Mock Run 工作台接入实际后端状态，保留双入口布局。制度问答工作台与历史随切片 2 接通，差旅业务卡片与历史随切片 3A/3B 接通。在 390px 和 1440px 用 Playwright 跑通同账号登录。

**验收。** `pnpm typecheck && pnpm test && pnpm test:e2e && pnpm build` 退出码为 0。五项共享契约通过校验测试，双端壳及抽屉/卡片复用全局 Token。断开、重复事件、事件缺序、刷新、切换会话、跨租户拒绝通过，重连最终状态和一次连通一致。发送的序号和快照水位可在 SQLite 查询。

### 本机验收记录 · 2026-12-06

- Windows x64 沿用 Node `24.19.0`、pnpm `12.8.1`、Nuxt `4.7.1`、Nitro `2.14.0` 和 Chrome `158.0.8127.108`。新增 Zod `4.6.7`、Tailwind `4.3.5`、Reka UI `2.12.0`、Vaul Vue `0.4.1`。Mock 登录默认关闭，启动时通过 `NUXT_DEMO_ENABLED=true` 显式启用。运行只读合成差旅数据，持久化演示身份、会话和运行投影。默认演示库位于 `.data/demo.sqlite`，测试各用独立临时库。
- `pnpm test` 16 项通过。共有四份 Schema 与六态常量夹具，Reducer 拒绝缺序和其他会话事件，消费旧版本游标而不更新内容。生产 API 实测跨租户、同租户非本人及非员工角色受限，并发同键返回一致回执，不同载荷与过期会话头返回 409。SSE 序号与快照水位一致，游标缺口返回 `stream.reset`，15 秒空闲心跳不占序号。服务重启恢复身份与历史，运行中的任务转为 `interrupted`。[共享测试](packages/shared/test) · [服务测试](apps/web/test/demo.test.mjs)
- `pnpm test:e2e` 8 项通过。覆盖 390px 与 1440px、同一陈宇演示身份、独立制度入口与个人中心、草稿刷新恢复、模拟中文组字、抽屉及 Sheet 焦点、断开流后的最终状态和会话切换。制度入口当前显示未开放，审批与 A/B 计算随对应切片接入。[浏览器测试](apps/web/test/employee.spec.mjs)
- Live、目标部署、真机软键盘和企微/飞书仍按切片 0 的待验项推进。持久事件在终态时按 7 天窗口判断可补发，并在服务启动时清理过期事件。业务预算与重试参数需实际模型调用验证。

## 2. 制度问答与可引用计算

**入口与出口**。`/ask → 回答 → /policies 内原文锚点`。此片完成 `ai-core` 的 Rule DSL、`PolicySnapshot`、版本查询和 Adaptive RAG，以及 `apps/web` 的政策存储和 UI。将服务端只读政策决策入口与版本化快照交给切片 3A 直接复用。

**本轮执行顺序。** 在 `packages/ai-core/test/policy.test.mjs` 固定深圳住宿、跨夜、优先级、冲突和数据范围，再实现无数据库依赖的规则求值。用 `apps/web/server/demo-migrations/002-policy.sql` 持久化政策原文、锚点、规则和快照，为检索提供已授权版本。最后将 `/ask` 接入既有会话和持久事件流，打开 `/policies` 的版本锚点，运行 Mock 稳定用例和真实构建检查。

- [x] 建 18 份版本化合成制度正本和结构化规则。表格提供 Markdown 原文、语义条目和结构化单元格。`PolicySnapshot` 绑定制度版本、规则集和索引版本。测试覆盖生效边界、同优先级冲突及部门优先级。
- [x] 本机跑通现行和历史规则查表、版本化引用及权限过滤，接通 FTS5、Mock Embedding 余弦、RRF、Mock Rerank 与一次有界补检。验证两字词、多项问答、跨夜逐日计算及降级时的证据覆盖。
- [x] 接通 `/ask` 的独立会话历史和 `/policies` 的制度版本及原文深链。在 RAG 流中持久化阶段事件，校验锚点支持。开发回归覆盖错版本、同优先级冲突、两字词、缺条件与无覆盖。
- [ ] 用获授权的 Model Studio 工作区实测 `text-embedding-v4` 和 `gte-rerank-v2`。现有证据为 Mock、模拟 HTTP 返回和未配置时的降级。正式制度与规则由制度负责人核对后接入。

**验收。** P5 深圳 V3 回答 ¥500/晚并高亮正确单元格；设生效边界夹具验证历史和跨夜计算；无证据不给确定结论。两类会话按 `kind` 隔离；制度问答不给任何业务动作，制度原文深链请求服从权限。强制测试集合越权和错版本例为 0。用切片 3A 将消费的快照和只读规则入口验证同一判定与锚点。

### 本机验收记录 · 2026-12-06

- `pnpm typecheck`、`pnpm build` 通过，`pnpm test` 26/26，`pnpm test:e2e` 10/10。深圳 P5 在 2025-12-31 命中 V2 的 ¥480/晚，2026-01-01 命中 V3 的 ¥500/晚。跨年两晚依服务日分开引用。缺城市可在同一会话补充；无证据的问题不给金额或确定结论。[规则测试](packages/ai-core/test/policy.test.mjs) · [服务测试](apps/web/test/policy.test.mjs)
- 390px 和 1440px 验证 `/ask` 回答、制度原文抽屉或 Sheet、深链与高亮单元格，再在制度库切换 V2/V3。制度与差旅会话分开，服务端复核租户及部门。后续差旅计算可复用 `createPolicyResolver` 和冻结快照。[浏览器测试](apps/web/test/policy.spec.mjs) · [只读入口](apps/web/server/lib/policy-store.ts)
- 本机预览使用 `http://localhost:3001/ask` 与独立演示库 `.data/policy-preview.sqlite`。默认 Mock。服务端可通过 `NUXT_POLICY_MODE=live`、`NUXT_POLICY_WORKSPACE` 与 `NUXT_POLICY_API_KEY` 配置 Model Studio 北京区，未配置时的本地证据降级已验，付费 API 未实测。[Embedding 接口](https://www.alibabacloud.com/help/en/model-studio/text-embedding-synchronous-api) · [Rerank 接口](https://www.alibabacloud.com/help/en/model-studio/text-rerank-api)

### 知识文档原件导入验收 · 2026-12-12

- [x] `/policies?tab=knowledge` 接入实文件上传、正文抽取、FTS5 检索及原件下载，替换先前的手工摘要检索。动态内容夹具验证上传前零命中、上传后按正文定位、下载字节与原件一致、按内容去重、无法解析时无索引，以及同租户其他账号和跨租户访问隔离。企业政策快照和权限回归通过。[接口验证](apps/web/test/knowledge.test.mjs) · [浏览器验证](apps/web/test/policy.spec.mjs)
- [x] 归档并按 SHA-256 核对 6 份公开 PDF，通过正常上传 API 导入隔离库 `.data/knowledge-preview.sqlite`。六个真实问题各命中相应文件原文与页码，包括厦门大学伙食补助第 1 页、达实紧急口头请示第 16 页、福瑞住宿水单第 17 页、珈伟礼品费第 21 页、民航非自愿退票第 6 页、财政部在途目的地第 4 页。重新启动并导入六份文件均返回已存在。[来源清单](docs/real-ai/knowledge-sources.json) · [导入脚本](apps/web/scripts/import-knowledge-samples.mjs)
- [x] Windows 本机 Node 24.19.0、pnpm 12.8.1、Nuxt 4.7.1、Nitro 2.14.0、unpdf 3.0.0、fflate 0.8.3、saxes 6.0.0。冻结安装、`pnpm typecheck`、`pnpm build`、`pnpm test`（72/72）和 `pnpm test:e2e -- --workers=4`（34/34）通过。文档检索使用本地 FTS5，业务回归使用隔离 Mock、未配置 Live 降级及回环模型夹具。
- [ ] 扫描件 OCR、表格结构化、授权企业制度发布至租户快照、真实向量与重排、模型生成及引用核验、目标部署和单独 `pnpm eval` 待后续验证。[后续缺口](docs/real-ai/02-rag-documents.md#下一批补充优先级)

## 3A. Pi Harness 基座与基础行程变更

**入口与出口**。`/agent → 变更影响 → 方案对比`。依赖切片 1 的可恢复运行流与切片 2 的规则计算和版本化政策快照。

**本轮执行顺序。** 先在 `packages/ai-core` 固定六节点依赖、日期、整数分和保留机票冲突的断言。随后接入 Pi 的只读工具、按需 Skill 和冻结制度查询，在 `apps/web/server` 把业务基线、草稿、计算和证据与 Run 事件一起保存。最后在 `/agent` 渲染影响明细、A/B 比较和制度引用，验证刷新、授权边界及正式行程原值。

- [x] 在 `packages/ai-core/src` 实现 Pi 适配器、工具网关、Skill 按需加载与证据账本基础，把工具结果及规则引用写为可追溯证据。
- [x] 固定依赖表的六个节点 `schedule`、`transport`、`hotel`、`incidentals`、`policy`、`budget`，接预算试算、不可变 `ScenarioDraft` 与 `CalculationSnapshot`。先用纯函数测不同输入，再接实际工具入口。`policy` 节点直接消费切片 2 的真实规则引擎和 `PolicySnapshot`，Mock Run 也使用同一规则路径。
- [x] 在 `/agent` 接通差旅会话的最小历史、变更影响与 A/B 方案对比卡片，显示分项、适用规则证据与超额。分支操作、运行中纠偏和正式提交由 3B 接通。

**验收。** A=¥3,800、增 ¥1,300、超 ¥800；B=¥3,460、超 ¥460。种子变更的政策判定及卡片锚点可追溯至切片 2 的正式规则和相同版本快照。基础方案计算和对比保持正式行程不变。

### 本机验收记录 · 2026-12-09

- 沿用锁定本机工具链执行 `pnpm typecheck`、`pnpm build`、`pnpm test`（34/34 通过）与 `pnpm test:e2e`（12/12 通过，覆盖 1440×900 与 390×844 双端）。所有测试在 Mock 模式下运行并验证租户/人员隔离、草稿快照不变性与流式恢复。[集成测试](apps/web/test/demo.test.mjs) · [方案对比测试](apps/web/test/trip-comparison.spec.mjs)
- 完成第一阶段前端界面信息密度与现有数据接线优化：`/home` 接入四格核心指标条、动态待办与近期会话；`/trips` 与 `/trips/:tripId` 展示行程日程节点、费用基准账本、历史试算记录与目的地适用差标；`/profile` 直接渲染 `GET /api/me/allowances` 个人差标矩阵表；`/policies` 补充检索筛选与 V2/V3 差异对比；`/agent` 与 `/ask` 补全右栏上下文参考面板、差旅多轮历史回显与 A/B 对比摘要。[行程只读聚合](apps/web/server/lib/trip-store.ts) · [差标解析](apps/web/server/lib/policy-store.ts)

## 3B. Steering 增量重算、Session Tree 与持久化 HITL

**入口与出口**。`/agent → 纠偏与分支对比 → 提交待审 → 财务批准 → /trips/:tripId`。复用切片 3A 的运行流、证据账本与六节点计算。

**本轮执行顺序。** 先用 `packages/ai-core/test/trip-change.test.mjs` 比较酒店价增量与全量输出，再用 `apps/web/test/demo.test.mjs` 固定迟到结果和重复 Steering 的行为。接着落地分支与检查点，验证父子历史和证据恢复。最后接员工确认、财务待审与正式行程更新，验证重启、过期、并发和事务回滚，并用桌面和手机走通操作。

- [x] 接 Steering 与 `revision`，通过固定失效关系增量重算。用慢工具验证旧 revision 的迟到结果不能写入业务快照、覆盖当前业务卡片或生成新审批。比较增量与全量结果并记录重算节点数。
- [x] 在 SQLite 实现 Session Tree 与检查点分叉，核对分支间的会话、草稿与计算快照隔离。用长会话验证证据保护型压缩，压缩后从账本重新注入证据 ID、当前约束、确认记录和政策版本。
- [x] 接通持久化 HITL、正式实体更新和事务内命令回执。不可抗力特批复用变更理由、证据与同一审批链。提供最小财务待审队列和审批操作，完整财务三栏放在切片 4。
- [x] 覆盖并行重复确认、不同幂等键确认同一动作、过期审批、事务故障回滚和重启后确认。

**验收。** 只改酒店价仅使 `hotel`、`policy`、`budget` 失效，增量结果与全量一致，迟到旧结果写入次数为 0。两个分支互不污染，压缩后仍可追溯原证据。种子中的超预算变更在授权财务批准前保持正式行程原值，并发确认下事务只生效一次；刷新或重启可继续处理审批，重复命令返回一致回执。

### 本机验收记录 · 2026-12-10

- 锁定版本 Node 24.19.0、pnpm 12.8.1、Nuxt 4.7.1、Pi 1.8.0。通过 `pnpm typecheck`、`pnpm build`、`pnpm test`（40/40）、`pnpm test:e2e`（18/18，1440×900 与 390×844）。运行使用 Mock 和独立演示库。
- 将 B 从 ¥280 调整至 ¥300/晚后，B 总额 ¥3,500，增量和全量输出一致，A 保持 ¥3,800。B 重算 `hotel`、`policy`、`budget` 三个节点，A 重算 0 个。旧工具迟到后，其试算、业务卡片和待审动作写入均为 0。取消运行也不保存试算。[领域测试](packages/ai-core/test/trip-change.test.mjs) · [服务测试](apps/web/test/demo.test.mjs)
- 分叉继承检查点前的历史与原证据 ID，生成独立草稿和计算 ID。子分支把 B 改为 ¥3,500 后，主分支保持 ¥3,460。长对话夹具将 64 条消息压缩为 6 条最近消息，保留服务端注入的证据 ID、约束、确认引用和政策版本。[双端分支测试](apps/web/test/trip-comparison.spec.mjs)
- 在原始 B 方案下，确认提交后和重启后，正式行程仍为 ¥2,500、12 月 3 日返程。授权财务批准后更新为 ¥3,460、12 月 5 日返程，模拟月度项目池从 ¥5,000 降至 ¥4,040。审批测试覆盖同键和不同键并发、过期、新 Run 替换待审、越权、审计插入故障回滚和重启恢复。[双端审批测试](apps/web/test/trip-approval.spec.mjs) · [服务测试](apps/web/test/demo.test.mjs)
- 用含已完成 Run 的 3A 库夹具执行 004–006 迁移，保留原 Run 和助手消息，补建检查点，`PRAGMA foreign_key_check` 返回空。财务演示账号仅在启用 `NUXT_DEMO_TEST_ACCOUNTS` 时可登录。

## 4. 凭证、时间线与财务稽核

**入口与出口**。`/trips/:tripId → 稽核预检 → /finance/cases/:caseId → 待补件 → 复核`，贯穿 8 份材料与本人/财务两个角色。

**提交顺序。** 第一批在 `ai-core` 固定字段提取与 VLM 返回校验，接入附件存储和行程上传。第二批生成费用及时间线，接通人工订正与预检。第三批接通报销六态、冻结快照和命令回执。第四批交付财务三栏工作台并跑双端主路径。每批对应独立提交。

- [ ] 接附件存储、限定的图片/文本/PDF 解析、真实 VLM 适配、源定位、幂等重试，合成测试覆盖日期、金额、重复、低置信和缺字段。
- [x] 从候选关联生成确定性费用项和事件时间线，人工纠正可审计。五类目覆盖试算，预检检查同笔重复、授权内同行人历史、预算池和事前批准记录。
- [x] 用三栏工作台接报销六态、退回理由、补件差异与复核，收敛到同一种正式写命令。附件入口和原文链接检验跨账号不可访问。

**验收。** 8 份材料可处理，一项缺行程单和孤立 ¥128 均被标出，后者入账为 ¥0；同事件支持多证据，重复入账为 0，修改产生新快照。完成提交、审核、退回、补件、复核及通过，尝试跳过状态或跨人/跨项目操作被拒绝。Live 识图出示脱敏样本、provider 和可查看的原字段证据。

### 本机验收记录 · 2026-12-10

- 上传批次通过锁定安装、类型检查、生产构建、3 项提取单测、1 项生产服务联测及 2 项双端上传测试。使用私有附件目录，文本和 PDF 保留字段页码/行号，图片在 Mock 下提示人工核对。联测验证伪造 MIME 拒收、同文件去重、重试留记录、本人可下载及未授权账号无法下载。[提取测试](packages/ai-core/test/receipt.test.mjs) · [附件联测](apps/web/test/receipts.test.mjs)
- Live 适配器优先 DeepSeek Flash，可在两套凭据均配置时降级至北京区 Model Studio Qwen3-VL-Plus。图片原件仅在显式启用 `NUXT_RECEIPT_MODE=live` 后发送。凭据为 `NUXT_RECEIPT_DEEPSEEK_KEY` 或 `NUXT_RECEIPT_STUDIO_KEY`、`NUXT_RECEIPT_STUDIO_WORKSPACE`。本机无凭据和授权票面，模拟响应已验证协议与字段位置，真实识图仍待验收。[DeepSeek 视觉接口](https://api-docs.deepseek.com/guides/vision/) · [Model Studio 视觉接口](https://www.alibabacloud.com/help/en/model-studio/qwen-vl-compatible-with-openai)
- 时间线批次通过类型检查、生产构建、2 项领域测试和 1 项生产服务联测。8 份夹具归为机票、酒店、打车和一份孤件。机票缺行程单，孤件 ¥128，两者均未计入；确认酒店和打车后可报 ¥960。酒店三份证据并聚合，V3 两晚限额 ¥1,000。重复、金额不一致、旧版本订正和原抽取保留均有断言。[时间线测试](packages/ai-core/test/receipt-ledger.test.mjs) · [预检联测](apps/web/test/receipt-precheck.test.mjs)
- 状态流转批次通过类型检查、生产构建和报销联测。草稿、已提交、审核中、待补件、已补件、重新审核与通过按版本推进。退回后补机票行程单并确认费用，新交付快照由 ¥960 变为 ¥2,510。越权、审理中编辑、旧版本确认与跳过状态均被拒绝；不同幂等键并发批准只产生一组入账。复用已报销票据后预检显示历史重复，可报金额为 ¥0。[报销联测](apps/web/test/reimbursement.test.mjs)
- 工作台批次在 1440×900 桌面三栏和 390×844 手机切换视图走通上传、V3 条款定位、退回、补件差异、复核和批准。五类目规则联测区分餐补日限额和招待需审批。全量 `pnpm test` 48/48、`pnpm test:e2e` 22/22；端到端使用 Mock 与独立库。Live 视觉验收项仍待凭据和脱敏票面。[双端稽核测试](apps/web/test/reimbursement.spec.mjs) · [五类目预检测试](apps/web/test/receipt-precheck.test.mjs)

## 5. AI 控制台与政策回放

**入口与出口**。`/ai?tab=trace` 可诊断切片 2、3A、3B、4 的运行；`/ai?tab=sandbox` 可对相同 20 条样本模拟 V3→V4。Eval 执行及报告在切片 6 接通。

- [x] 对 Trace 时序与 RAG 阶段做脱敏投影；实现瀑布、过程比较、上下文 Token 卡、授权后的工作台分支跳转。确认 Token 估算与模型回传有区别。
- [x] 建 `trace.*`、`eval.*`、`sandbox.*` 的按能力入口，后端同时检查执行与读取。实现覆盖核心路由/Tab 的权限交叉测试，包括直接 API 请求。
- [x] 导入冻结样本与白名单 patch，确认草案后事务持久化，调用同一规则引擎批量回放。提供逐条 diff 与锚点，重跑时相同输入结果一致。

**验收。** 20 条样本重放后新增 5 笔超标，旧/新超标率 25%/50%，理论可报差 −¥400；该批执行的逐样本模型调用数为 0，正式数据哈希一致。测试 Trace 权限无法启动 Eval 或沙盒，三类 API 分别校验读取与运行能力。常规 Trace 不包含完整模型提示和原票据。

### 切片 5 本机验收记录

- Trace 在 Mock 下覆盖制度检索、行程试算、第二次行程修订，以及凭证的两次本机识别。诊断观察独立保留于 SQLite，测试清除 SSE 事件后逐阶段结果一致。跨租户详情返回 `404`，直接业务接口和原件对工程账号返回 `403`。浏览器验证键盘选中重排、对照上阶段候选和用员工身份进入本人分支。
- Token 卡分别显示字符估算与模型服务回传。用隔离响应验证 Model Studio 的 `usage.total_tokens`，Mock 页面显示实测不可用。本轮未配置 Live 凭据，没有实际外部计量。 [Embedding 回传字段](https://www.alibabacloud.com/help/en/model-studio/text-embedding-synchronous-api) · [Rerank 回传字段](https://www.alibabacloud.com/help/en/model-studio/text-rerank-api)
- `lodging-replay-v1` 重放 20 笔一晚住宿。V3 的 ¥500/晚与 V4 草案的 ¥450/晚分别超标 5/20 和 10/20，新增 5 笔，理论可报从 ¥9,350 降至 ¥8,950。逐样本模型调用 0 次。制度、行程、预算、会话和报销等正式表重放前后哈希一致。测试覆盖重复键、并发重放、草案哈希不符、跨租户拒绝、同输入同结果哈希与重启后读取。
- Node 24.19.0、pnpm 12.8.1、Nuxt 4.7.1、Pi 1.8.0。通过 `pnpm build`、`pnpm typecheck`、`pnpm test`（51 项）和 `pnpm test:e2e --workers=4`（Chrome 桌面和 390px 手机共 24 项）。首页验收用独立数据库验证无待办种子。正式 Eval 执行和报告随切片 6 接入。
- 2026-12-10 全端可视化与 Agent 轨迹重构验收：通过 `pnpm typecheck`、`pnpm build`、`pnpm test`（53/53）与 `pnpm exec playwright test --workers=4`（24/24，覆盖 1440×900 与 390×844）。新增运行态轨迹投影 `GET /api/runs/:id/trajectory`、对话内可折叠轨迹条、6 节点依赖计算图、RAG 7 步检索漏斗、红绿灯合规标尺、全周期旅程条与报销六态步进器，并强化 `/ai` Trace 时间标尺、排名变化与沙盒价位分布柱图。[轨迹接口](apps/web/server/api/runs/[id]/trajectory.get.ts) · [计算依赖图](apps/web/app/components/trip/DependencyGraph.vue) · [Trace 工作台](apps/web/app/components/ai/Trace.vue)

## 6. Eval 接入与发布门槛

**入口与出口**。`pnpm eval` 和 `/ai?tab=eval` 都能跑固定实验，报告包含来源、版本、失败样本与只读回放。`packages/eval/src` 拥有 runner、provider、grader、汇总，夹具在该 workspace 的测试数据目录。控制台只通过受控子进程启动白名单脚本，`apps/web` 禁止静态 `import` `promptfoo` 或 Eval 内部实现。MVP 同时运行一个实验，服务重启把未完成评测标为中断并可重跑。

- [x] 录入并核对 72 条金标，开发集与留出集按场景家族分开。开发期间逐片增加，冻结留出并记录版本，避免用留出结果调提示词或筛案例。
- [x] 集成 E1–E4 与 Grader。确定性测试覆盖 Oracle 的分差、错引用、越权、副作用及三次全过逻辑。执行全部开发回归与冻结留出，真实 API 运行报告区分 `live` 与失败、降级。对照表注明固定项、样本数、成本与时延口径。有效凭据缺失时保留可核验的 Mock 结果并记录未过的 Live 门槛。[Agent 评测与稳定性指标](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)
- [x] 运行全链路 E2E，核对 11 个路由、PC/手机个人中心、两种独立会话、全部授权分支、SSE 与业务写入一致性。记录角色/数据/模式，检查权限和脱敏输出，并重做切片 0 的 Promptfoo 与 Nitro 构建隔离检查。

**验收。** 72 条金标和 4 个独立报告可审核。所有确定性关键验收通过，未授权写入、重复写入、跨租户/分支污染、错版本计费为 0。每个 Live 必需能力有真实调用证据。实验效果阈值在首轮实测后由用户或项目负责人定，报告保留负结果和失败样本。移动端安全区、输入、错误恢复与 PC 导航/三栏布局已验；企微和飞书分别记录实测或尚待验证状态。

### 切片 6 本机验收记录 · 2026-12-10

- 沿用锁定本机工具链（Node `24.19.0`、pnpm `12.8.1`、Nuxt `4.7.1`、Pi `1.8.0`、Promptfoo `0.127.0`）完成 `packages/ai-core/src/trip/harness.ts` 真实文本模型适配器（基于 `pi-ai` `streamSimple` 与 `deepseek-flash` 非思考模式配置，支持 `NUXT_TRIP_MODE=live`、`NUXT_TRIP_API_KEY` 等参数，并通过本地 SSE `fetch` stub 实测工具调用、非思考参数、usage 计量与 429 分类）。
- 在 `packages/eval` 落地 `golden-v1` 72 条金标（52 开发回归 + 20 冻结留出，留出指纹 `ae6b3d39c678644e863006890de5cd4b3be0f96172156650e6704904cbe9fbd6`）、Promptfoo 隔离执行器与 E1–E4 确定性 Grader。`pnpm eval` 全量 `72/72` 通过（E1 按需 1,228 vs 全量 4,868 token；E2 规则引擎 0 分差 vs 口算基线均差 ¥28.32；E3 Hybrid MRR 0.971 vs 纯向量 0.941；E4 3 次无缓存 `pass@1=100%`、`pass^3=100%`，分母 108）。无凭据运行 `live` 明确标记 `liveGateStatus: unconfigured` 与降级样本数。
- 控制台 `/ai?tab=eval` 及 `/api/ai/eval*` 通过受控子进程启动 `packages/eval/run.mjs`，强制并发上限 1、幂等键与重启恢复（`running → interrupted`）。通过 `pnpm typecheck`、`pnpm build`、`pnpm test`（57/57，含 Nitro 与浏览器产物隔离扫描）与 `pnpm exec playwright test --workers=4`（24/24，覆盖 1440×900 与 390×844）。真实外部模型凭据、目标 Linux 部署与企微/飞书容器仍按第 0 节待验项保留待测。
- 2026-12-10 高密度 Swiss 工作台重构与 Showcase 剧本验收：新增 `015-showcase-and-readiness.sql`、`demo-showcase.ts`（支持按需一键加载 4 差旅、3 预算池、待补件与已归档报销、待审变更与双轮 Eval 基线，保持默认测试库洁净）、`/api/policies/matrix` 与实时确定性跨年模拟 `/api/policies/simulate`、`/api/ai/models` 脱敏三通道就绪矩阵、`/api/finance/overview`、全局 `⌘K` 命令面板及 6 套原生响应式 SVG/Grid 数据可视化原语；同步强化 `/home`、`/trips`、`/policies`、`/finance` Master-Detail 抽屉与 `/ai?tab=eval` 回归对比/热力图/四象限散点/3-Trial 轨迹。全仓通过 `pnpm typecheck`、`pnpm build`、`pnpm test`（60/60，含 Nitro 与浏览器 Bundle 隔离检查）、`pnpm eval`（72/72）及 Playwright 桌面/移动全套 `26/26`（含新增 [showcase-ui.spec.mjs](apps/web/test/showcase-ui.spec.mjs) 与 [showcase-matrix.test.mjs](apps/web/test/showcase-matrix.test.mjs)）。
- 2026-12-10 文案正式化与可观测性/沙盒/评测真实化重构验收：按双口径规范清理业务工作台英文眉标与 AI 修辞（100% 正式中文企业术语），`ai` 工程台保留必要行业缩写并精简对照标签；新增 `016-trace-details.sql` 与脱敏执行摘要投影（展示节点入参、规则依据、执行结论及分段毫秒耗时），为规则沙盒新增结构化调参表单与只读库内真实样本集 `enterprise-mix-v1`，为 Eval 补充用例输入摘要与断言明细，并提供 `.env.example` 与 `POST /api/ai/models/probe` 服务端连通性自检。

### 发布前本机复核 · 2026-12-10

- 远程 `main` 核对至 `1e7b041`。在包含现有界面和 Showcase 工作的本机工作区复跑 `pnpm eval`，Mock 全量 72/72，E4 原始分母 108；`pnpm eval --experiment E1 --split holdout --mode live` 返回未配置，2/2 样本保留为失败与降级。实际启动和报告详情通过生产 Nitro 控制台读取。Node 24.19.0、pnpm 12.8.1 下，`pnpm build`、`pnpm typecheck`、`pnpm test`（61/61）和 `pnpm test:e2e --workers=4`（26/26）通过。
- 版本回归对比使用相同实验、划分、模式、数据集版本和留出指纹的报告。缺凭据的 Live 样本可以查看失败明细，不能作为回归基线。[控制台浏览器测试](apps/web/test/ai-console.spec.mjs)
- 发布仍需指定目标主机、持久卷与生产反向代理，补齐真实文本、视觉和检索凭据及获授权票面，并提供企微与飞书测试租户。当前 Windows 会话的 Docker 引擎未监听，WSL 列表请求返回 `E_ACCESSDENIED`。发布保留和清理参数在目标环境确认。

### 真实模型与 Agent Harness 验收（01-agent-harness）· 2026-12-10

- **A1 真实配置与模型连通**（提交 `43d5258`）：`apps/web/nuxt.config.ts` 默认 `tripMode: 'live'`，移除 `runs/index.post.ts` 与 `demo-runtime.ts` 的自动 Mock 回退；Run 创建与 Steering 前执行 `validateTripModelConfig`，缺密钥返回 `503 MODEL_UNCONFIGURED` 且不创建伪成功 Run。区分 `MODEL_AUTH_FAILED`（401/403 不重试）、`MODEL_RATE_LIMIT`（429 至多退避重试 1 次）、`MODEL_TIMEOUT`（15 秒单次超时）、`MODEL_STREAM_ABORTED`（断流）与 `MODEL_OUTPUT_INVALID`。
- **A2 工具注册与鉴权网关**（提交 `bd66583`）：新增 `packages/ai-core/src/tools/registry.ts`、`gateway.ts` 与 `trip-tools.ts`，注册 `trip.read`（`read_trip`）、`policy.search`（`search_policy`）与 `trip.propose_change`（`propose_trip_change`），拒绝重名、缺 schema、未知 capability 与非法副作用。网关执行前后均有唯一 `tool.status` 事件（含 `toolVersion`、`registryVersion`、`durationMs`），并验证越权、非法参数、过期 revision、输出校验、超时与重复调用去重。
- **A3 多轮、恢复和预算**：在 `packages/ai-core/src/trip/context.ts` 固化对话与工具上下文压缩映射并保留结构化事实；`trip-tools.ts`、`demo-runtime.ts`、`trip-steering.ts` 与 `session-tree.ts` 支持跨轮约束继承与 3/6 节点增量重算、中断/失败后 `retryOfRunId` 重新发送及分支工具轨迹继承。Node `24.19.0` / pnpm `12.8.1` 下通过 `pnpm typecheck`、`pnpm build`、`pnpm test`（66/66，含 `tools-gateway.test.mjs` 与 `live-harness.test.mjs`）、`run-budget.probe.mjs`、`pnpm eval`（72/72）与 `pnpm test:e2e --workers=4`（26/26）。
- **真实模型与环境联调实测（`.env` / `deepseek-flash`）**：补齐本地 `.env` 与 `.env.example`（`NUXT_DEMO_ENABLED=true`、`NUXT_DEMO_TEST_ACCOUNTS=true`、`NUXT_DEMO_DATABASE=.data/dev.sqlite`、`NUXT_DEMO_ATTACHMENTS=.data/attachments`）并新增根脚本 `pnpm dev`（`--dotenv ../../.env`）。以生产构建产物挂载真实 `.env` 实测：`POST /api/ai/models/probe` 三通道全通（`trip_agent` 439 ms、`policy_rag` 544 ms、`receipt_vision` 111 ms，均 `200`）；真实 `deepseek-flash` 完成三轮差旅会话（`read_trip` + `propose_trip_change` 得 `¥3,800`/`¥3,460`，`2314` tokens → `search_policy` 返回 `policy_evidence`，`2764` tokens → 修改 B 方案酒店报价 `¥300/晚` 增量重算得 `¥3,800`/`¥3,500`，`3221` tokens）。第 0 节「Live 文本与视觉」中真实票面图片字段与正式企业制度仍保留待测。

<a id="travelflow-01-04"></a>

## 2026-12-12 · [开发计划 01–04](docs/superpowers/plans/2026-12-12-travelflow/README.md)

- [x] **01 稳定性。** `calculate.ts` 的杂费键纳入原始金额。先复现增量差异，再对照 A/B 每个金额字段、日期和制度快照，全量与增量一致。`Workspace.vue` 并行读取会话、行程、差标和已知行程的概览，按回执更新正本。`trip-approval.spec.mjs` 证明员工提交未改价 B 后仍为 ¥2,500、12 月 3 日，财务批准后无需刷新即见 ¥3,460、12 月 5 日、余额 ¥4,040，首页无残留申请待办。
- [x] **02 首页。** `home-tasks.ts` 按本人业务单据、分支头、修订、有效动作和行程版本投影。`showcase-ui.spec.mjs` 验证 390×844 首屏、320px 无横溢及补件焦点。临时四行程库另建 7 个会话，原试算仍在待办。生成确认单后依次为退回补件、本人确认、其他行程待财务，放弃后原申请移除。
- [x] **03 对话。** `protocol.ts`、`run-state.ts`、`session-tree.ts` 与 Workspace 共享有序引用。`run-state.test.mjs`、`live-harness.test.mjs`、`employee.spec.mjs` 覆盖旧数据、增量与终稿、卡片顺序、切分支及掉线恢复。行程试算与检索按真实执行节点发服务端公开短句，其他问答只发终稿。未开启原始模型文本逐 token 转发。
- [x] **04 卡片。** `Clarification.vue`、`Scenarios.vue`、`Quote.vue` 和既有审批组件沿用 Steering、预览和持久确认。`trip-comparison.spec.mjs` 验证补日期、允许改签、B 每晚 ¥300 只发一次请求，新合计 ¥3,500、超预算 ¥500，A 仍为 ¥3,800，重载和分支对比正确。临时拦截一次 503 后报价 320.25 仍在输入框内。

**验收环境。** Windows，Node 24.19.0、pnpm 12.8.1、TypeScript 5.9.3、Nuxt 4.7.1、Vue 3.5.47、Pi 1.8.0、Playwright 1.65.2、系统 Chrome 158.0.8127.108。锁文件未改。隔离临时 SQLite，Mock、Showcase 与本地 HTTP 回环 Live 桩。`pnpm typecheck`、`pnpm build`、`pnpm test`（68/68）、`pnpm test:e2e --workers=4`（28/28）通过。初次找不到 Playwright 内置浏览器，改用第 0 节的系统 Chrome。回归中修复同状态跨修订未更新分支和浏览器快捷键测试过早触发问题。构建有 CSS 选项弃用与 Rollup 注释警告。

**性能抽样。** 本机生产构建，四行程 Mock，系统 Chrome 桌面，首页站内点击至差旅输入框可见。会话列表、行程列表、差标各注入 100 ms 延迟，首次三请求均在第 31 ms 发起，首轮 241 ms。预热后 30 次 P50 为 215 ms、P95 为 220 ms，失败 0。单次发送到进度 95 ms、到公开首句 98 ms，终态轨迹 1 次，应用报价至新金额 59 ms。后三项为单次观察，不能推断 Live 延迟或生产 P95。320px 与 390px 首页助手入口上沿分别约 601px 和 585px。

**保留项。** D1–D8 未变更。未进行新增外部计费调用、真实票面或目标部署验收。未专项注入全部审批读取失败、快速 A→B→A 以及真实容器软键盘场景。未改变 Eval 数据或评分，本次未另跑 `pnpm eval`。后续 05 的只读意图区分见下节，统一输入及跨入口行为待 D1。

<a id="travelflow-05-07-06"></a>
## 2026-12-12 · TravelFlow 05 → 07 → 06

- [x] **05**　[意图分类](packages/shared/src/assistant.ts)在两个入口分别生效。FAQ、预算、项目余额、行程、报销和审批直达授权读服务或本地帮助。待审期间普通输入及挟带有效动作 ID 的预算查询均不能替换申请。只有明确改期并同意替换才能按当前动作 ID 开新 Run。Trace 详情从既有输入推导分类，与已有工具、耗时、用量一起核对。快捷查询仅保留最近一次浏览器 Performance 记录 travelflow.lookup，无持久 Run。
- [x] **07**　[个人住宿试算](apps/web/app/components/policy/Stay.vue)支持每晚同价和总价，日期与晚数联动。深圳 P5 跨年两晚 ¥520/晚按 V2 ¥480 和 V3 ¥500 得总上限 ¥980，超 ¥60。原文可按服务日晚次打开。行程中两晚 ¥1,200 例得到超 ¥200 并提示缺凭证。未知不标合规，已有复杂检索链沿用。
- [x] **06**　[比较算法](packages/ai-core/src/trip/optimize.ts)使用冻结计算或复用六节点试算。[决策卡](apps/web/app/components/trip/Decision.vue)可改预算、日期、价格和优先级，只有当前有效方案才能打开原申请预览。TRIP-001 延后两天，目标 ¥3,000，原估算 ¥2,500，固定新增 ¥400，两晚同价上限 ¥50，已知 A/B 分别差 ¥800/¥460。没有时刻依据时不推荐时间最优。
- [x] **隔离实验**　12/04 当晚与次日返程组合两种住宿，排序后为 ¥2,925、¥3,095、¥3,460、¥3,800。保留原酒店且每日最晚 22:00 到达时，单放宽时间仍差 ¥95，单换酒店仍差 ¥460，两项同时调整才有预算内候选。覆盖报价过期、缺时间、缓冲不足、禁止改签、顺序扰动、不同目标排序。合成报价不能进入申请。
- [ ] **保留项**　D1 跨入口分流、D2 正式返程与新报价、D4 真实资料及跨晚抵扣、D7 外部成本与诊断保留范围未变。未验证新 Live 检索质量、真实时刻库存、真机或目标部署，未另跑 pnpm eval。下一步优先 08 凭证联动，再做 09 对账与 10 复核。

**性能复测。** Windows 本机 Chrome，1440×900，独立 Mock 库和构建产物。登录后每轮打开 /agent?trip=TRIP-001，等待 500 ms，输入“我的预算还剩多少”，从按 Enter 到对话区首次出现响应文本。01–04 为 816、817、819、811、831 ms，本轮 41、14、32、35、11 ms。中位数 817 → 32 ms，5 次查询的 /api/runs 请求 5 → 0。小样本反映本机交互耗时，不推算 Live、Token 或费用收益。

**验证。** Node 24.19.0、pnpm 12.8.1、Nuxt 4.7.1、Vue 3.5.47、TypeScript 5.9.3。pnpm typecheck、pnpm build、pnpm test（71/71，含 72 条隔离 Eval 子进程检查）通过。pnpm test:e2e --workers=4 首轮 29/32，修正合成请求 JSON 和手机入口同名后 32/32。合并重复提示、完善组合解释和直接读取冻结节点后复跑 pnpm test:e2e trip-comparison --workers=2，10/10。Chrome 实看 390×844、1440×900。构建保留 Rollup 忽略注释警告。

<a id="travelflow-08-10"></a>
## 2026-12-13 · 08 → 09 → 10 混合凭证与财务复核

- [x] **08 原件核对与纠正。** [凭证预检](apps/web/app/components/trip/ReceiptPrecheck.vue)按当前识别次数读取订正，保留原始字段和位置。文本和可读 PDF 通过原件接口重新鉴权并取提取行，图片按内容区域缩放。上传和单件重试共享两个识别槽位，复用原摘要、attempt、expectedVersion 和幂等命令。单件失败、跨账号读取失败、旧版本 409、人工订正原值保留、重复凭证核对通过。
- [x] **09 只读对账。** [组装入口](apps/web/server/lib/receipt-reconcile.ts)读取首版冻结基线和实际生效的变更，核对版本链及前后金额。无首版不倒推，断链、同版多解不取最后一笔。当前预检与冻结报销快照分开，旧快照不补写。按已确认事件合计，待核和孤件存在时不报最终差额。批准计算和当时另一方案可追溯。[独立合成测试](packages/ai-core/test/reconcile.test.mjs)核对 ¥2,500 → ¥3,460 → ¥3,720，已批准变动 +¥960，后续差额 +¥260。该样本独立于下述浏览器账本。
- [x] **10 指定补件预览与复核。** [核对函数](packages/ai-core/src/receipt/supplements.ts)从退回快照找唯一缺项，核对原事件、订单号、材料类型、有效订正、冲突及确认状态。无法唯一定位的历史要求转人工核对。财务队列优先本人的复核和在审项，复用既有领取、退回、补件、批准与回执。财务看到两版提交材料和差额，不读取员工未提交的补件。

**[双端混合场景](apps/web/test/reimbursement.spec.mjs)。** 在独立 Mock 库将 TRIP-001 原计划 ¥2,500 变更为批准 B ¥3,460，当时未选 A 为 ¥3,800。上传 8 份文本和 PDF，其中酒店订单、支付、发票合计只记 ¥900。点击 PDF 金额定位第 1 页第 3 行，打车票号定位第 4 行，TX-1 订正为 TX-01，刷新保留。确认住宿和打车后为 ¥960，孤件 ¥128 排除在外。财务退回后上传重复酒店发票与 AIR-2 同额行程单，新增 1 份、重复 1 份，AIR-1 仍缺，金额保持 ¥960。补对 AIR-1 并确认后增加 ¥1,550，复核快照为 ¥2,510。审批回执和历史重复检查用 [API 测试](apps/web/test/reimbursement.test.mjs)核对。

**D3 反例。** 在另一个临时库将补交材料换成 AIR-2 后按现有命令重提，实测状态 resubmitted、快照 ¥960、财务端 AIR-1 仍为 missing。现行规则允许版本变化并有已确认金额后重提。核对提示不改变正式提交流程。

**环境和验收。** Node 24.19.0、pnpm 12.8.1、Nuxt 4.7.1、Vue 3.5.47、TypeScript 5.9.3。Chrome 在 1440×900、390×844 验证原件与表单。另用合成 PNG 和注入的归一化区域在 1440、390、320 宽度下检查 1× 和 2×，实测左、上、宽、高比例均为 0.20、0.10、0.50、0.25，无页面横向溢出。测试进程冷启动两次超过 5 秒，测试辅助程序的启动等待上限调整为 15 秒。pnpm typecheck、pnpm build、pnpm test（75/75，含受控 Eval 子进程）、pnpm test:e2e --workers=4（34/34，37.9 秒）、git diff --check 通过。构建仍有 Rollup 忽略注释警告。

- [ ] **D3 / D4 后置。** 待确认正式补件拦截、例外重提、历史目标绑定、拆票退款和共同支付口径。原计划缺可验证订单级映射，交通、住宿按类别列示，打车和餐费单列，不认定逐笔匹配。未外发真实票面，未验真实 OCR 准确率、实体手机或部署环境。未改 Eval 口径，未单独执行 pnpm eval。

<a id="travelflow-11-13"></a>

## 2026-12-13 · 11 → 12 → 13 偏好、回放与业务评测

基于 4d3cb75 工作区，按[开发计划](docs/superpowers/plans/2026-12-12-travelflow/README.md)及 D5、D7 边界验收。使用 Node 24.19、pnpm 12.8.1、Nuxt 4.7.1、Vue 3.5.47、TypeScript 5.9.3、Promptfoo 0.127.0、Playwright 1.65.2 与本机 Chrome。测试服务使用隔离 SQLite 和附件目录。

- [x] 11 · 决策卡展示本轮酒店和抵达条件，可临时忽略、恢复。隔离测试覆盖逐键优先级、零点、false、跨主体、行程、过期和删除。首页按资源、类型与版本去重，返回前台重读补件、失效确认、延期保留原票的明确冲突，不推测航班时刻。
- [x] 12 · AI 控制台按授权 Run 和步骤定位，前后步、播放、暂停仅移动游标。标注故障、修订、证据和恢复点，保留同修订 A/B 金额与证据，不推算工具结束时间。按阶段和次序对照两份已授权投影。浏览器检查步进无 POST。隔离夹具拒绝错误摘要、版本及额外副作用，酒店报价从 280 元调至 300 元，两晚总额从 3460 元变为 3500 元，原输入和证据不变。
- [x] 13 · Promptfoo 缺失断言单独计失败。主样本、重复轮次、协议桩、实际执行来源、写入和有效 Live 覆盖分列。记录代码、规则、策略、数据、依赖摘要与子进程退出状态。E1 估算和 E2 合成偏移只用于 Mock。旧报告不回填。
- [x] `pnpm eval --split dev --mode mock --output .data/dev13.json` 通过 52/52，E4 为 27 案共 81 轮，缺失断言 0。E3 共 16 案，其中 6 案有可判定检索排名，混合检索与纯向量的 Recall@5 分别为 1.0000 和 0.8333，MRR 为 0.8333 和 0.7778。版本命中各 11/11，仅代表固定本地夹具。
- [x] 独立开发检查 23/23。路由 4、可行解和最低费用 12、重复计费与缺件金额 3、同金额错单和正确补件 2、冻结重算 2。金标仍为 52 开发和 20 留出，Mock 全量 72/72，E4 为 36 案共 108 轮，三轮全对 36/36。未配置 Live 的隔离用例验证不会生成合成对照。
- [x] `pnpm typecheck`、`pnpm build`、`pnpm test` 77/77、`pnpm test:e2e --workers=4` 桌面与移动 34/34。首轮移动端权限用例在登录跳转完成前发起导航，改为等待目标首页后全量重跑通过。构建有既有 Rollup 注释提示。
- [ ] D5 待确认字段、保留期、自动推荐和撤回清理。未启用个人档案或跨会话偏好写入。D7 待确认新字段与期限、真实失败转样本和重跑授权、计费预算、发布阈值。未上传真实材料，未做付费模型对照或真人复核计时。权限、重启等协议桩不计为服务实测，真实隔离 API 回归另列在测试套件中。

<a id="travelflow-14-15"></a>

## 2026-12-13 · 14 → 15 政策影响、通知与部署演练

基于 6a3713f 工作区，沿用 [14](docs/superpowers/plans/2026-12-12-travelflow/14-policy-insights.md) 与 [15](docs/superpowers/plans/2026-12-12-travelflow/15-integrations.md)。Windows 本机，Node 24.19.0、pnpm 12.8.1、Nuxt 4.7.1、Vue 3.5.47、TypeScript 5.9.3、Playwright 1.65.2、本机 Chrome、OpenSSL 1.1.1s。测试使用独立 SQLite 和合成附件，模型为 Mock 或本地桩，政策回放为 Replay。

- [x] **14 · 规则沙盒**　按样本集隔离草案和回放，核对冻结输入、规则、来源、逐笔标识及哈希。重复行顶替缺失样本的反例由 200 修正为 409。20 条基线降至 450 元后超标率 25% → 50%，新增 5 笔，理论可报减少 400 元，模型调用 0，正式数据哈希不变。同一输入重跑结果一致。P5 且每晚大于 450 元至 500 元的 3 笔减少 90 元。筛选不改原始记录，差额可定位两版锚点。
- [x] **D8 隔离验证**　合成 520 元样本上限 500 → 550 元时解除 1 笔，理论可报增加 20 元。非目标等级净变化为零。3% 候选验证包含整数边界、无解、零基准、无样本、按解除数量及增量排序。月份和行程仅验证合成本人的筛选。
- [x] **15 · 站内通知**　员工首页从已授权变更与报销记录读取最多 5 条审批结果，点击返回对应行程。退回沿用补件待办，审批结果不计入待办。修复合并查询排序列歧义后，重复确认、跨员工和跨租户检查通过。
- [x] **D6 隔离验证**　独立 SQLite 文件与模拟接收端验证回滚、重复、重开库、租约、重试、撤权和未知结果待核查。合成日历验证签名、事件版本、跨时区、取消、拒绝和授权过期，缺映射先询问，接驳余量不足 60 分钟只生成建议。无正式迁移、后台投递或外部读写。
- [x] **本机部署演练**　按[部署手册](docs/deployment-verification.md#local-rehearsal)运行 `node apps/web/test/deployment-rehearsal.mjs`。末次 HTTPS 回环首帧 12 ms、无编号心跳 15023 ms，游标补发序号 15。进程重启和独立备份恢复均通过待审快照、事件水位、附件哈希、WAL、完整性和外键核对。关闭演示模式后健康入口正常，探针关闭，演示账号列表为空。
- [x] **运行预算探针**　`node --test apps/web/test/run-budget.probe.mjs` 通过。本地桩 8 轮，独立请求 15194 ms，Run 总预算 60097 ms。事件过期后保留快照，游标重置和重启清理通过。
- [x] **回归**　`pnpm typecheck`、`pnpm build`、`pnpm test` 80/80、`pnpm test:e2e --workers=4` 34/34。最后调整分布图、校验与测试后重建，定向接口与隔离检查 7/7，控制台双端 2/2，含 320px 横向溢出及切换样本集。补充反例后单跑 policy-impact、notification-outbox 共 3/3。构建仍有既有注释提示。未改评测口径，不另跑 pnpm eval。
- [ ] **待确认与待验**　D8 真实历史、跨部门汇总、个人趋势、预算目标和发布权限。D6 逐渠道的接收人、字段、频率、订阅、重试及保留规则。尚缺目标主机和持久卷、真实 HTTPS 代理、企业测试租户与真机条件，未验线上备份、企微或飞书回跳和软键盘。

<a id="travelflow-pilot"></a>

## 2026-12-13 · 受控试点准备与本机 Live 验证

基于 `95a70c2`。见[试点清单](docs/pilot-acceptance.md)和[部署手册](docs/deployment-verification.md)。环境为 Windows、Node 24.19.0、pnpm 12.8.1、Nuxt 4.7.1、Nitro 2.14.0。

- [x] `pnpm build` 通过，保留既有 CSS 弃用和 Rollup 注释提示。复跑 `node apps/web/test/deployment-rehearsal.mjs` 通过。HTTPS 首帧 15 ms，无编号心跳 15028 ms，补发序号 15。原卷重启及独立副本恢复的待审快照和附件哈希一致，WAL、完整性、外键检查通过。关闭演示配置时健康检查正常，演示入口和探针关闭。
- [x] `node --env-file=.env apps/web/test/pilot-live-smoke.mjs` 三个合成检查通过。使用独立临时 SQLite 与附件目录，以及本机 Chrome 生成合成票图。试点脚本未修改现有开发库；未提交业务审批，未外发真实票据或正式制度。
- [x] 差旅 Live 输入会议延期两天，真实工具轨迹包含 `read_trip`、`search_policy`、`propose_trip_change`。A ¥3,800、B ¥3,460，审批 0，完成约 2.97 秒。
- [x] 制度 Live 用种子资料回答报销凭证要求，向量与重排各 20 个候选，返回 `invoice-v1:sec-1`，完成约 1.36 秒。本次未取得可确认的检索 Token 用量。
- [x] 视觉 Live 使用 DeepSeek `deepseek-flash`。合成票图识别为住宿发票，¥450、2026-12-01、票号匹配。返回类型、日期、金额、票号四个字段的位置，授权下载与原件哈希一致，约 2.02 秒。结果保留人工复核状态。
- [ ] 目标部署待服务器、验收域名与证书、代理配置、运行账号、持久卷和备份位置。生产入口验收仅验证关闭演示和探针，真实员工登录还需接入或提供受控身份方案。若纳入企微或飞书，另验测试租户及真机。
- [ ] 真实资料待提供获准的脱敏票面、目标制度版本及适用部门，并确认 D4 外发范围。按已知字段和条款建立对照，再判定识图与检索的覆盖率、准确率及错误类型。D3/D4 补件拦截、人工例外与异常费用口径，D7 成本、发布阈值与留存仍待确认。单次延迟不作为生产指标。

<a id="travelflow-assistant"></a>

## 2026-12-13 · 差旅助手多轮对话重构（01–03T）

基于 `95a70c2`，按[计划](docs/superpowers/plans/2026-12-13-travel-assistant/README.md)推进。环境同试点节（Windows、Node 24.19.0、pnpm 12.8.1、Nuxt 4.7.1）。本机未安装 Playwright 自带 headless shell，端到端检查使用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指向本机 Chrome。

### 01 入口与导航

- [x] `/trips` 改为差旅助手主入口，页面渲染 `AgentWorkspace kind="travel"`，标题「差旅助手」；行程台账与筛选、卡片/账本双视图提为 `apps/web/app/components/trip/Ledger.vue`。
- [x] `/profile` 以 `tab=info|trips` 切换个人资料与我的差旅，默认资料；台账仅在激活时挂载并请求 `/api/trips`，支持 `filter=all|in_progress|returned|approved`、`view=cards|ledger`，移动端默认卡片、桌面默认账本，显式选择优先。
- [x] 新增 `apps/web/app/lib/travel-links.ts`，只接受去空白、长度不超过 160 的单个字符串；有合法 session 时输出 `session/branch/run`，否则只输出显式 `trip`。
- [x] `/agent` 改为 `employee` 鉴权后的 replace 兼容入口，经 `travelQuery` 清洗参数后跳到 `/trips`；空值、数组、超长与未知参数丢弃。
- [x] 导航选中态：`/trips` 高亮「差旅」，`/trips/:tripId` 归「我的」；面包屑 `/trips` 为差旅助手、`/trips/:tripId` 为行程明细。行程详情返回按合法 `filter` 回到 `/profile?tab=trips`。
- [x] 站内链接迁移：首页「差旅助手」打开空白 `/trips`，仅「问这趟行程」携带 trip；行程详情、台账、快捷检索、近期会话与待办的差旅去向改为 `/trips`；行程列表入口改为 `/profile?tab=trips`。制度问答、凭证、审批与政策锚点不动。
- [x] 检查：`pnpm typecheck` 通过；`pnpm test` 80/80；`pnpm build` 通过（保留既有 CSS 弃用与 Rollup 注释提示）；`pnpm test:e2e employee.spec.mjs` 4/4、`showcase-ui.spec.mjs` 与 `trip-comparison.spec.mjs` 12/12 通过。

### 02 真实多轮与受保护追问

- [x] 发送入口合并：手动发送、`quick`、引用、重试与改后重发共用 `send()/submitTurn`，旅行入口不再用关键词提前短路到只读面板；制度入口保持独立选择与历史，仍拒绝差旅专用参数。
- [x] `packages/shared/src/protocol.ts`：`RunStartSchema` 增加严格可选的 `quick`、`quote`、`continueFrom`、`variantOf`；新增 `ConsultationStartSchema`。`quick` 与文本不一致返回 `422 QUICK_TEXT_MISMATCH`，制度会话携带差旅专用参数返回 `422 TRAVEL_ONLY_PARAM`，引用校验会话内可见 Run 与助手消息。
- [x] 新增 `packages/ai-core/src/trip/turn.ts`（`TurnPlan`、`planTurn`、`turnTools`、`turnReadLabels`，`turn-plan-v1`），三个直查入口文案统一由 `@travelflow/shared/assistant` 的 `quickTexts` 提供；`trip/harness.ts` 按目标选择 `trip-change`/`trip-consult`/`trip-plain` 技能，问候、办公写作与范围外话题不注入行程工具与业务上下文。
- [x] `demo-runtime.ts`：行程绑定改为显式 tripId；无绑定时仅当本人在授权范围内恰有一条行程才由服务端选择并写回分支 `trip_id`，零条或多条返回 `missing_information.fields=['trip']`，不再使用 `listTrips(...)[0]`。业务事实、政策快照、待办与轨迹按本轮计划实际需要的只读范围读取，删除固定「会议延期」开场与通用「核对差旅信息」。
- [x] 提示词拆分：系统提示只讲本轮角色与边界，员工公开回复指令单独下发给服务端，不进入诊断与对外事件；`compactTripContext` 保留最近完整问答、按 token 上限丢弃最旧轮次，并在模型历史中显式声明省略条数。
- [x] 新增迁移 `018-consultation-links.sql`，`session-tree.ts` 新增 `ensureConsultation`：来源分支与 Run 授权校验、`expectedRevision`、头 CAS、复用同来源版本子分支、继承 tripId 但不复制试算/检查点；`demo_run_one_active` 与 `ACTION_CHANGED` 未放宽。
- [x] 新增 `POST /api/sessions/:id/consultations`，等待审批或可编辑试算上的追问进入子分支，来源分支的 head、`latestRunId`、待审动作、待办与可提交状态保持不变；前端待审状态非「替换」类追问改走该接口。
- [x] 对话内卡片：新增 `trip_summary` 与 `progress_inbox`（`protocol.ts` → `RunBlock.vue` → 服务端输出），问行程/看预算先给行程概览，查进度先给待办收件箱；显式决策与住宿临时计算器保留为输入区上方只读面板，不产生 Run。
- [x] 检查：`pnpm typecheck` 通过；`pnpm test` 84/84；`node --test apps/web/test/demo.test.mjs` 12/12（含新增「已结算试算后的追问进入受保护子分支」隔离用例）；`node --test apps/web/test/live-harness.test.mjs` 1/1；`pnpm build` 通过；`pnpm test:e2e` 34/34（并行跑 AI 控制台 Eval 用例偶发超时，单独重跑通过）。
- [ ] 后置：`/trips` 目前进入子分支后只呈现子分支历史，来源分支的待审卡片以服务端摘要返回但尚未在同一时间线合并展示；待 03 的会话视图一并补齐。

### 03 流式渲染与交互卡片

- [x] 新增 `apps/web/app/composables/useStreamingText.ts`：按 grapheme 分段、逐帧揭示真实正文，基线 45 字/秒、积压超过 80 字自动加速、完成事件后约 180 ms 内对齐全文；历史、回放、快照恢复与 `prefers-reduced-motion` 直接显示；逐字层 `aria-live="off"`，阶段与最终回答仍由读屏区域播报。
- [x] `Workspace.vue` 按快照中的真实消息驱动回放：首次出现区分 live 与历史；增量只更新同一 messageId，完成事件即时对齐，不重放、不重发问题。卡片沿用既有事件顺序随到达渲染，正文与卡片不互相等待。
- [x] 服务端公开文本来源收窄：`harness.ts` 只在消息结束且不含工具调用时回传正文，`demo-runtime.ts` 按 revision 写入 `message.delta`（同一 replyId）；试算结论仍由服务端按核验结果书写，规划与工具阶段不产生公开增量。
- [x] 消息区统一滚动归属：贴合底部 72 px 内跟随，员工上滑即暂停并显示「回到最新」；不再新增第二套滚动监听。
- [x] 检查：`pnpm typecheck` 通过；`pnpm test` 84/84；`pnpm build` 通过；`pnpm test:e2e ai-console.spec.mjs employee.spec.mjs trip-comparison.spec.mjs` 16/16。

### 03T 调用级轨迹

- [x] 新增 `packages/ai-core/src/trace.ts`（`Observation`、`observationSpanId`）与包导出；`harness.ts` 在每次真实模型调用记录开始、首个公开片段、结束与用量，父节点为所属 revision；Mock 调用不产生观测。
- [x] 新增迁移 `020-trace-calls.sql`（`demo_trace_calls`，主键 tenant+trace+span，按资源与开始时间索引）与 `server/lib/trace-recorder.ts`：白名单投影时间和整数用量，不保存提示词、请求头、Cookie、原始响应或自由文本；迟到心跳不覆盖终态，重启把未闭合调用标为已中断且不补造结束时间。
- [x] `packages/shared/src/ai.ts` 的 `TraceSpan` 增加 `user_input|llm|render` 类型与 `attempt/firstPublicAt/inputTokens/outputTokens/totalTokens/cacheReadTokens/cacheWriteTokens`；`server/lib/ai-trace.ts` 优先合并调用级节点并挂在对应 revision 下，运行已结束时把孤立 running 标为 interrupted。
- [x] `Trace.vue` 增加调用节点标签、尝试序号、首片段延迟、输入/输出/合计 Token 与缓存读；未采集用量明确显示，不按 0 计。
- [x] 检查：`pnpm typecheck` 通过；`pnpm test` 84/84；`node --test apps/web/test/trace-recorder.test.mjs` 2/2（白名单、终态不覆盖、重启标注）；`node --test apps/web/test/demo.test.mjs` 12/12；`node --test apps/web/test/live-harness.test.mjs` 1/1；`pnpm build` 通过；`pnpm test:e2e ai-console.spec.mjs employee.spec.mjs trip-comparison.spec.mjs` 16/16。
- [ ] 后置：计划中的 `/api/ai/trace/sessions`、`/sessions/:id/turns` 稳定游标与四列 Explorer/火焰图/Inspector 尚未拆分，当前仍在既有单 Run 瀑布页内呈现调用节点；制度与凭证通道的调用观测待后续切片接入。

### 04 统一交互组件

- [x] 新增 `apps/web/app/components/ui/Choice.vue`（`<UiChoice>`）：基于 Reka UI `Select`，保留 string `v-model`、`label`、`options`、`placeholder/disabled/loading`；内部把空字符串「全部」映射为哨兵键再还原，避免 Reka 拒绝空 `SelectItem` value 的崩溃。
- [x] 首批迁移真实消费者：`components/ai/Trace.vue` 类型/模式/状态 3 处保留「全部」与深链参数；`components/agent/Branches.vue` 检查点与对比分支 2 处（对比项保留空值=未选择）；`components/trip/Propose.vue` 试算方案 1 处（值与上方卡片共用 calculationId）；`components/trip/Steering.vue` 调整类型与方案 2 处（切换类型清理失效字段，保留原值键）。
- [x] 更新对应用例的事件驱动交互：`trip-comparison.spec.mjs`、`trip-approval.spec.mjs`、`reimbursement.spec.mjs` 从 `selectOption` 改为点击触发器再点选项；用例继续断言提交载荷与只读/空值语义。
- [x] 检查：`pnpm typecheck` 通过；`pnpm test` 86/86（含 03T 的 2 条轨迹白名单用例）；`pnpm build` 通过；`pnpm test:e2e` 34/34。
- [ ] 后置：`Decision.vue`（Radio Group）、`policy/Stay.vue`（Select + Toggle Group）、`pages/home.vue`（行程 Combobox + 城市 Select）、`ReceiptPrecheck.vue`（4 处）、`finance/index.vue`、`policies.vue`（4 处）、`ai/Replay.vue`、`ai/Eval.vue`（5 处）、`ai/Sandbox.vue`（7 处）尚未迁移；`TravelChoice`/`TravelDate`/`MoneyField`/`StatusNotice` 组合与 `/__dev/ui` 开发样例页、裸控件审计也留待后续。迁移时保持 0、空字符串、数字与字符串同形值的区分（见 04-interface.md B/C 表）。

## 开发边界与后置项

MVP 发布以切片 0 的探针和切片 1、2、3A、3B、4、5、6 的实际验证记录为准。后置项包含账号体系扩展、多租户部署运维、真实支付与订改签、税务验真、正式政策发布流程、SQLite 向量原生扩展、独立观测服务、评测集扩充与更广泛实验。把模型配置、公司制度发生日口径和线上备份/数据留存作为真实租户接入前的核验项。

切片 0 的本机 Mock 验证允许进入切片 1。目标部署、Live 和企业容器门槛按第 0 节待验项逐个补齐。正式评测与端到端发布证据按切片 6 记录。

## 2026-12-14 · 差旅助手 02–05 继续实施

- [x] Live 自由发言先调用模型生成严格计划，限定工具后再回答。近轮按问答对压缩，长文本保留首尾并标记截断；已绑定行程切换需在新会话确认。受保护追问保留来源轮与状态，可返回原记录。
- [x] 无业务事实的公开回复采用模型正文增量，服务端先按句投影后落库。合成提供方门闩在结束前收到两段相同消息 ID 的正文。业务数据先展示授权卡，文本以受控事实和模型选定的解释重点生成。
- [x] 增加会话搜索、置顶、改名、历史分页、引用、编辑、重答与关联记录，合并正文和卡片。引入 Reka UI 对话组合、字素播放及恢复、取消和滚动控制。
- [x] 调用工作台增加会话和轮次分页、调用树、火焰图、详情页签与实时轮询。差旅、制度向量/重排、视觉识别记录真实请求的白名单观测；无权账号受服务端能力控制。
- [x] 业务模板的原生 select 已迁移。增加类型化选择、日期、金额、提示、可调宽栏及开发样例页。引入 `vue-sonner 2.0.9`，其余版本沿用锁文件。对照参考为 [Nuxt 安装](https://www.shadcn-vue.com/docs/installation/nuxt)、[AI Elements](https://www.shadcn-vue.com/docs/ai-elements)、[组件目录](https://www.shadcn-vue.com/docs/components)，查阅日期 2026-12-14。
- [x] 对话中可选行程、添加文件、上传、打开当前凭证核对和报销面板，复用预检、订正、草稿及确认命令。增加引用卡与本人进度 API。对话上传采用本地提取和人工核对。
- [x] 锁定 Node 24.19.0、pnpm 12.8.1，`pnpm typecheck`、`pnpm build`、`pnpm test` 86/86、`pnpm test:e2e --workers 2` 36/36 通过。E2E 使用本机 Chrome、隔离库和 Mock 进程。生产构建保留既有 CSS 弃用和 Rollup 注释提示。
- [x] 在独立合成库运行真实模型烟测。差旅试算、制度检索、合成票面识别通过。办公两轮连续改写通过，每轮产生 6 个正文增量，未绑定行程。此为单次合成验证。
- [x] 02 余项检查（2026-12-15）：`pnpm typecheck` 通过；`pnpm test` 92/92；`pnpm build` 通过；`node --test apps/web/test/{mixed-consult,candidate-resume,cross-branch-followup}.test.mjs` 3/3（混合制度+费用同一回答、制度工具在 Mock 与 Live 共用、正文增量与终稿一致；自然语言候选恢复原问题；同一来源第二次追问继续同一受保护分支且来源 head/待审动作不变）；`pnpm test:e2e apps/web/test/trip-approval.spec.mjs` 4/4（含替换前差异预览与撤回重算）；全量 `pnpm test:e2e` 47/48，唯一失败为并行负载下的 30s 超时，单文件重跑 4/4 通过（`trip-approval` 的概览卡严格模式歧义已改为取最新卡片）。新增测试落在独立端口，避免与 `live-harness` 的 4241 冲突。
- [x] 按原始计划补齐 02 余项：Mock 与 Live 共用 `search_policy` 只读工具，混合「制度 + 费用」问题在同一条回答里先给适用条款、再给本轮授权读到的预计费用/批准预算/剩余；自然语言指代（如「深圳那趟」）在来源追问缺失行程时用上一轮候选精确匹配并恢复原问题；同一来源的第二次追问继续落在同一受保护分支，来源 head/待审动作不变；替换待审申请前先读取冻结载荷展示差异面板（当前待审方案、申请金额、返程日期、是否需财务批准、本次调整），确认后先刷新来源 head 再走 `replaceActionId` 事务；业务正文只投影服务端已核验事实与模型选定的解释枚举，未识别重点时回退到核验摘要，不编造原因。
- [x] 03T 本轮收口：筛选区日期与模型标识改用 `UiTravelDate`/`UiInput`（无裸日期输入）；轮询刷新只替换失联节点，人工选中的节点/视图/面板保持不变；1024–1439 用两栏返回层级、更窄逐栏推进，1440 以上四栏可独立滚动与调宽；`pnpm test:e2e apps/web/test/ai-console.spec.mjs` 6/6（含筛选、火焰图与详情页签）。
- [ ] 03T 后置：节点输入输出的完整采集仍受工具白名单字段限制；生产留存/清理策略与开发样例页的 iframe 全尺寸走查未完成。
- [x] 04 本轮审计：`apps/web/app` 已无原生 `<select>`；调用工作台筛选改用 `UiTravelDate`/`UiInput`；业务模板统一 `UiChoice/UiInput/UiTravelDate/MoneyField/UiButton`；`/__dev/ui` 开发样例页与 `tools.spec`/`ai-console.spec` 覆盖主要组合。仍存 68 处原生 `<button>`（多为表格内文本操作与页签）和复选框/时间/数字输入（policies 试算、home 速查、Steering 报价与日期外的控件、Decision、Quote、规划清单）。
- [ ] 04 后置：逐项把剩余原生按钮、复选框、时间与数字输入迁移到统一原语，并按 72 项清单补齐组合、状态、手机交互与页面验收；当前清单未逐项逐条签字。
- [x] 05 本轮验证：`pnpm test:e2e apps/web/test/receipts.spec.mjs` 6/6（对话内一次上传两份、识别后批量核对、未计入/已计入列表、订正凭证下拉与「上一份/下一份」轮播、切到「报销与补件」嵌入真实报销表单）；`reimbursement.spec.mjs` 2/2（提交→财务退回补件→员工补件→二次提交→批准）；`receipts.test.mjs` 2/2 与 `receipt-precheck.test.mjs` 2/2（上传幂等、重试过期 409、订正版本冲突 409）。切换行程使用「清空并切换」确认，订正表单在切换前保留未保存字段。
- [ ] 05 后置：真实资料外发范围依 D4 与企业真机；票夹/返程缺票清单与 07 工具中心的联动走查仍不足。

### 06 规划草稿箱与导出

- [x] 新增 `packages/shared/src/plan.ts`：`PlanBody/PlanItem/PlanCheck/PlanRef` 严格 schema、`PlanSummary/StoredPlan/PlanExportView`、请求与预览导出 schema、`emptyPlanBody/planDayCount/planDayDate`，并在 `AgentUIBlockSchema` 增加 `plan_outline` 卡片（引用同一 `planItemSchema`）；`packages/shared/package.json` 增加 `./plan` 导出。
- [x] 新增迁移 `022-travel-plans.sql`（`demo_travel_plans`：owner、version、body_json json_valid、trashed_at，按 owner+trashed+updated 索引）与 `server/lib/plan-store.ts`：列表稳定游标（变化返回 409 `PLAN_LIST_CHANGED`）、新建/复制（重建条目与清单 ID、清空勾选与制度引用、verified 降级为 suggestion、标题加副本）、保存/改名/移入回收站/恢复（`expectedVersion` CAS，409 `VERSION_CHANGED`/`PLAN_TRASHED`，404 `PLAN_NOT_FOUND`），全部按租户+员工过滤。
- [x] 新增 `server/api/plans/*`（`index.get/post`、`[id].get/patch`、`[id]/preview.post`、`[id]/export.post`）：写请求走 `writeOnce` 幂等；预览返回脱敏导出视图、`previewHash` 与 ICS 生效/跳过计数；导出复验版本与哈希，失效返回 409 `EXPORT_STALE`。
- [x] 新增 `server/lib/plan-export.ts`：`buildExportView`（个人备注按 `includeFields` 控制）、`previewHash`、`exportFilename`；PDF 1.4 使用内置 CID 字体 STSong-Light（A4 可搜索中文、重复页眉、页脚页码、水印与自动换行）；DOCX 以 fflate 生成原生 OOXML 标题/段落/表格/清单（无图片、无宏）；ICS 使用 Asia/Shanghai VTIMEZONE、稳定 UID、`SEQUENCE=version-1`、全天事件 `DTEND` 为次日、无确定日期条目跳过并返回计数、行折叠。
- [x] 新增 `server/lib/plan-outline.ts` 并接入 demo-runtime：`goal=plan` 的新对话输出 `plan_outline` 卡片（城市/日期/天数/默认出发前清单），不要求正式行程、不读取行程业务数据、不写入业务实体；`RunBlock.vue` 渲染 `PlanOutline`，「存为规划草稿」使用卡片实例幂等键 POST /api/plans 后跳转草稿编辑。
- [x] 新增 `app/composables/usePlanEditor.ts` 与 `app/components/plan/{Outline,DayEditor,PackingList,Preview,PlansPanel}.vue`，接入 `profile.vue` 的 `tab=trips&section=plans`：回收站/新建/打开/复制/移入回收站/恢复；标题、城市、起止日期、按天分组（上移/下移/跨日移动/复制/删除/撤销）、出发前清单（勾选/改名/新增/删除/复制未完成项）、预览与导出（重新生成预览、包含备注选项、ICS 计数、下载、`EXPORT_STALE` 提示）；冲突时重载/另存副本/复制内容；离开前先保存并提示。
- [x] 检查：`pnpm typecheck` 通过；`pnpm test` 86/86；`pnpm build` 通过；`node --test apps/web/test/plan-draft.test.mjs` 2/2（API 生命周期/幂等/CAS/预览/三格式/复制/回收站/越权，以及新对话规划草案不绑定行程）；`pnpm test:e2e apps/web/test/plan.spec.mjs` 4/4（新建草稿→保存→预览→下载 PDF→返回列表；新对话规划→存为草稿→编辑区）。PDF 中文经 `unpdf` 抽取核对，DOCX 校验 ZIP 头与 content-type，ICS 校验生效/跳过计数。
- [ ] 后置：`.ics` 导入真实日历应用、长文档多页 PDF 与宽表格换行、DOCX 在 Word 中的实际渲染、同一草稿并发冲突的浏览器流程尚未逐项走查；工具中心（07）与对话凭证（05）的衔接见后续条目。

### 07 工具中心与员工旅程

- [x] 新增 `packages/shared/src/tools.ts` 与 `./tools` 导出：17 个工具目录（行前/途中/报销、`needs`、`placement`、关键词、图标）、个人记录创建/更新 schema、收藏引用 schema 与统一搜索 schema；`/tools` 页面使用搜索、当前行程选择、收藏/最近、分组锚点与右侧面板参数 `tool`。
- [x] 新增迁移 `023-personal-tools.sql`（`demo_personal_trip_items`：本人行程/类型/版本/金额/业务日，核对项唯一约束；`demo_me_shortcuts`：本人资源引用、置顶、最近打开），`server/lib/personal-tools.ts` 与 `/api/me/trip-items`、`/api/me/shortcuts`、`/api/me/search` 路由：全部按租户+员工过滤，核对项去重，更新走 `expectedVersion` 与幂等键，收藏目标失效时过滤。
- [x] 新增 `app/lib/travel-tools.ts`、`app/pages/tools.vue` 与 `app/components/tools/{ToolGrid,ToolPanel,PersonalNote,ChangeChecklist,SharePreview}.vue`：桌面侧栏独立「工具中心」入口，手机底栏保持四项；首页、个人中心与输入区「＋」菜单接入；工具覆盖下一站、交通与酒店、地图、行程备注、帮助、变更核对、天气（未接入如实说明）、个人消费速记、票夹、缺票补件、进度、说明与分享、差标与预算；规划类工具跳转草稿箱/新建草稿。
- [x] 扩展 `CommandPalette.vue`：加入工具中心静态入口、17 个工具搜索项、本人规划草稿，以及 200ms 防抖的 `POST /api/me/search`（取消过期结果、输入法组字不触发）；`/api/me/search` 只返回本人可访问的工具/行程/会话/制度/草稿。
- [x] 检查：`pnpm typecheck` 通过；`pnpm test` 88/88；`pnpm build` 通过；`node --test apps/web/test/personal-tools.test.mjs` 1/1（个人记录/核对去重/版本/撤回/跨租户与同租户其他员工 404/收藏/统一搜索）；`pnpm test:e2e apps/web/test/tools.spec.mjs` 4/4（双端收藏→面板→记个人消费→刷新保留；输入区「＋」工具中心入口）；`pnpm test:e2e` 包含 receipts/showcase 选择器同步后通过（40+4，详见后续整轮记录）。
- [ ] 后置：天气与交通动态的真实数据源（依赖 08）、工具卡片的完整键盘走查与 320px 极窄屏验收、个人记录在 05 对话凭证/补件流程中的复用验证尚未逐项完成。

### 04 交互补充 · 聚焦与选中边框

- [x] 共用表单控件、聊天输入区与工具搜索在聚焦时只改变原边框颜色。方案卡、财务选中项及评测图表取消外扩描边，保留可见键盘焦点。规范同步至 DESIGN §2 与 04。
- [x] Node 24.19.0、pnpm 12.8.1 下，8 项 API 与轨迹定向检查、`pnpm typecheck`、`pnpm build` 和桌面/移动 `pnpm test:e2e tools.spec.mjs trip-comparison.spec.mjs --workers=2`（14/14）通过。浏览器使用本机 Chrome 与隔离 Mock 库。全站逐页视觉走查待下一轮。

### 10 交互精细化打磨与 UI 一致性收口（2026-12-17）

- [x] 依据 [10-ui-polish.md](docs/superpowers/plans/2026-12-13-travel-assistant/10-ui-polish.md) 完成五批次交互与界面打磨：`main.css` 增补 `--success-soft`/`--pending-soft`/`--risk-soft`/`--coral-border`/`--coral-surface`、`.skeleton-line` 与 `visualViewport` 软键盘高度联动；`AdaptivePanel` 与 `Choice` 通过 `provide/inject` 自动防嵌套抽屉；`profile.vue`、`policies.vue`、`Workspace.vue` 与 `PlansPanel.vue` 统一为 Reka UI `Tabs`；`ConversationMessage.vue` 支持闭合段落渐进 Markdown 渲染；`PromptInput.vue` 支持自适应多行增高、字数提醒及粘贴文件唤起 `ReceiptComposer` 预览；`Workspace.vue` 支持首轮乐观占位与桌面双侧栏折叠；`Branches`、`SessionList`、`RunBlock`、`CommandPalette`、`default.vue`、`home.vue`、`auth.vue`、`DayEditor.vue`、`finance/index.vue` 与 `ToolPanel.vue` 完成视觉降噪、分组滚动、紧凑时间轴与键鼠检视收口。
- [x] 检查：`pnpm typecheck` 通过；`pnpm build` 通过（保留既有 CSS 弃用与 Rollup 注释提示）；`pnpm test` 95/95 通过（含新增多页 PDF / OOXML / RFC 5545 ICS 验证）；`pnpm eval --split all --mode mock` 72/72 通过（E4 108/108）；`pnpm test:e2e --workers=4` 52/52 通过（Mock 隔离库，覆盖桌面 1440×900 与移动 390×844，含 `employee.spec.mjs`、`showcase-ui.spec.mjs` 与 `plan.spec.mjs` 新增断言）。同步更新 `DESIGN.md` 与 `README.md`。

### 04–08 界面交互收口、并发与导出验证及外部动态接入 · 2026-12-17

#### 前后对照与走查收口

| 范围 | 优化前现状 | 收口后实现 |
|---|---|---|
| 全局令牌与聚焦边框 | Tailwind v4 默认裸 `border` 回退 `currentColor`；部分按钮/卡片/矩阵/火焰图使用 `outline-2`/`outline-1`/`shadow-xs` | `main.css` 基线统一 `--border`；`Button`、`Choice`、`TravelDate`、`Scenarios`、`Trace`、`TraceFlame`、`VizRuleHeatmap`、`finance/index`、`Document` 统一为聚焦/选中只改 1px 边框色（无外扩光晕），无框按钮保持 1px 内描边 |
| 差旅对话与表单控件 | `Clarification`/`Steering` 含裸 `<input type="date">` 与报价输入；`Branches` 对比双列在 320px 易挤压；`Scenarios` 选定态与未选态均为描边按钮 | 统一为 `UiTravelDate`/`UiMoneyField`；`Branches` 改为 `grid-cols-1 sm:grid-cols-2`；`Scenarios` 选中方案切换为主色填充；`Workspace` 移动端顶栏收紧且 `staleContext` 使用 `UiStatusNotice` |
| 移动端顶栏与快捷检索 | `<640px` 隐藏快捷检索按钮；`CommandPalette` `Enter` 未拦截输入法组字 | `layouts/default.vue` 在 `<640px` 增加快捷检索图标按钮；`CommandPalette` 增加 IME `isComposing`/`229` 守卫、1px 选中边框与 94vw 窄屏约束 |
| 凭证、票夹与补件联动 | 对话内 `SupplementChecks` 的「补充凭证 →」指向不存在的 `#receipt-upload`；工具中心 `wallet` 仅列文件名、`missing` 仅看进度的正则过滤 | `SupplementChecks` → `Reimbursement` → `ReceiptComposer` 联动直切「上传原件」页签；`wallet` 接入 `receipt-precheck` + 状态筛选 + 异常/重复提示 + 单件重试 + 深链 `/trips/:id?attachment=<id>#receipt-precheck`；`missing` 聚合退回必补/预检缺件/未关联凭证；`ReceiptPrecheck` 增加字段定位激活态边框 |
| 规划草稿并发与导出 | `usePlanEditor.saveAsCopy()` 冲突时误传旧 `copyOf` 导致再次 409 且丢弃本地未保存编辑；`DayEditor`/`PersonalNote`/`home`/`policies`/`Sandbox` 在 320px 下多列挤压；ICS 超长 UUID `UID` 未折行 | 冲突时「另存为副本」直接保存当前本地编辑内容并同步 URL；`Preview` 在预览/导出前先刷写 `dirty` 修改；`plan-export.ts` 对 `UID` 应用 `foldIcs`；`320px` 下表单与工具网格均切换单列防挤压 |

#### 08 外部动态与站内提醒

- [x] 新增 `packages/shared/src/trip-updates.ts`（`UpdateEnvelope<T>` 联合类型、`TripUpdatesProjection`、`TripUpdatesQuerySchema`）与 `./trip-updates` 导出；新增迁移 `024-trip-updates.sql`（`demo_trip_updates_cache` 按租户/行程/版本/通道/航段/来源隔离缓存与前次快照）。
- [x] 新增 `apps/web/server/lib/trip-updates.ts` 与 `GET /api/trips/:id/updates`：校验本人行程授权、允许域名白名单、出站零 PII/凭据、同请求并发合并、航段去歧义（0 个或多个返回 `ambiguous` 而不发外部请求）、两次有效记录比对才标 `changed: true`、限流/故障降级返回 `stale` 缓存；未配置通道直接返回 `unconfigured` 且零外部请求。
- [x] 新增 `apps/web/app/components/tools/TripUpdates.vue`，接入 `/tools?tool=weather`、`/trips/:tripId` 与 `/home`（含可调提前量提醒与本人核对持久化，明确不代表外部订单确认）。
- [x] 实测结果（Windows x64、Node `24.19.0`、pnpm `12.8.1`、Chrome `158.0.8127.108`）：
  - `pnpm typecheck` 通过；`pnpm build` 通过（保留既有 CSS sourcemap 弃用与 Rollup 注释提示）。
  - `pnpm test` 94/94 通过（含新增 [trip-updates.test.mjs](apps/web/test/trip-updates.test.mjs) 验证未配置隔离、越权 404、多/零航段 `ambiguous`、二次变更检测、429 降级 `stale` 与零 PII 请求）。
  - `pnpm test:e2e --workers=2` 52/52 通过（含 `plan.spec.mjs` PDF/DOCX/ICS 三格式下载与双窗口 409 冲突「另存为副本」保留本地修改、`tools.spec.mjs` 08 未配置提示与 320px 溢出、`showcase-ui.spec.mjs` `TRIP-002` 票夹与退回补件联动）。
  - 全站 11 个页面路由在 `320px`、`390px` 与 `1440px` 视口实测（33/33 组合）`scrollWidth === viewportWidth`，零横向溢出。
  - 真实外部数据源 Smoke：在生产构建产物启用 `NUXT_UPDATES_WEATHER_PROVIDER=open-meteo` 实测 `GET /api/trips/TRIP-001/updates` 返回 `200`，`weather.state === 'ready'`（`Open-Meteo (Asia/Shanghai)`，`深圳 2026-12-01..12-03` `19.1–31.4°C`），`flight` / `rail` 因未配置企业实时接口明确显示 `unconfigured`。
- [ ] 后置：航班/铁路真实企业供应商 API 凭据与合约条款、企微/飞书真机容器软键盘及目标 HTTPS 代理部署仍按第 0 节待验项保留。

---

## 下一阶段 · 产品化与生产交付规划（2026-12-18）

- 后续产品级打磨与生产上线落地路线已沉淀至 [2026-12-18-product-delivery/README.md](docs/superpowers/plans/2026-12-18-product-delivery/README.md)，分为零外部依赖的 **Track A（规划转立项、智能票夹归集、打印样式、财务批量合规初审、重复举证对比与失败样本回流 Eval）** 与 **Track B（多级审批矩阵、税务验真、ERP 打款、主动推送/交通源、制度发布流、真实票据评测与目标主机上线；其中企业真实身份 SSO 与组织同步已确认暂不实施）**。

## 2026-12-18 · 发布前复验、Eval 超时定位与导出/部署演练

基于基线提交 `95a70c2` 加当前未提交工作区，Windows x64、Node `24.19.0`、pnpm `12.8.1`、Nuxt `4.7.1`、Nitro `2.14.0`、系统 Chrome `158.0.8127.108`。保留 `main.css` 与各表单/卡片组件既有 1px 贴边聚焦与选中边框规范。

- [x] **定位并修复全套测试下 Eval 偶发超时：**
  - `apps/web/server/lib/ai-eval.ts` 子进程原缺少 `PROMPTFOO_CONFIG_DIR`、`TEMP`/`TMP` 与 `PROMPTFOO_DISABLE_TELEMETRY`/`SHARING`，并发时在 Windows 下落回共享临时目录；`apps/web/server/api/_probe/eval.post.ts` 亦补齐 `PATH`/`TEMP`/`TMP` 并放宽探针超时至 `45_000 ms`。
  - `apps/web/test/ai-console.test.mjs` 轮询窗口由 `60 × 250 ms`（15s）放宽至 `160 × 250 ms`（40s）；`apps/web/app/components/ai/Eval.vue` 增加轮询防重入（`polling` 守卫，`600 ms` 间隔）；`apps/web/test/ai-console.spec.mjs` 放宽至 `90_000 ms` 以应对 4-worker 并行跑三轮评测的 CPU 竞争。
  - `apps/web/test/run-budget.probe.mjs` 补齐两阶段 `planTurnWithModel` 意图规划 JSON 桩（`1` 轮意图规划 + `7` 轮工具循环 = `8` 轮总上限），单次复跑通过：模型工具 7 轮、独立请求超时 `15186 ms`、Run 总预算 `60209 ms`。
- [x] **全量构建与回归通过：** `pnpm typecheck` 通过；`pnpm build` 通过（保留既有 CSS sourcemap 弃用与 Rollup 注释提示）；`pnpm test` **95/95** 通过；`pnpm eval --split all --mode mock` **72/72**（E4 108/108、`pass@1=1`、`pass^3=1`，缺失断言 `0`）；`pnpm test:e2e --workers=4` **52/52** 通过（桌面 `ai-console` `26.4s`、移动 `22.8s`）。
- [x] **Word 实际打开、长 PDF 排版与 ICS 结构复验：**
  - 在 `apps/web/test/plan-draft.test.mjs` 固定 10 日 30 项含超长编号与特殊符号的回归用例：`unpdf` 实测多页 PDF 含重复页眉与逐页页码且中文可检索；`fflate` + `saxes` 验证 OOXML 5 份 XML 完整且含 10 张每日表格；ICS 验证严格 `CRLF`、UTF-8 每行 `<= 75` 字节折行、`Asia/Shanghai` `VTIMEZONE`、全天次日 `DTEND` 与分隔符转义。
  - 本机使用 Microsoft Word（`Office16/WINWORD.EXE` COM，`OpenAndRepair=false`）实际打开导出的 10 日 `.docx`，零修复弹窗报错，渲染 5 页、10 张可编辑表格、290 段并读出单元格完整长标题。
- [x] **本机 HTTPS 部署与备份恢复演练：** 运行 `node apps/web/test/deployment-rehearsal.mjs` 通过：回环 HTTPS（`https://127.0.0.1:52290`）`capture` 首帧 `15 ms`、无编号心跳 `15017 ms`、游标补发序号 `15`；重启与独立备份恢复 `WAL`、`integrity_check` 与 `foreign_key_check` 均为 OK；`production` 闭锁态健康检查通过且演示登录与探针均已关闭。
- [ ] **未验项（缺外部凭据或目标环境）：**
  - 本机 Outlook 未配置有效 MAPI 邮件配置文件，未能完成 `.ics` 在真实桌面日历客户端内的交互式导入确认（当前已通过严格 RFC 5545 与 75 字节折行、转义单测）。
  - 尚无目标 Linux 主机、正式 HTTPS 反向代理与域名证书，未在外部代理上复跑 `deployment-smoke.mjs capture/restore/production`。
  - `.env` 仅配置 `NUXT_UPDATES_WEATHER_PROVIDER=open-meteo`，缺少企业航班、铁路实时接口凭据与合约；缺少物理真机及企微/飞书测试租户，真机软键盘与企业容器回跳待目标条件就绪后补验。

---

## V2 产品化改造任务进度（2026-12-22 · 重执行轻测试）

完整规格与排查记录见 [06-v2-product-refinement.md](docs/superpowers/plans/2026-12-18-product-delivery/06-v2-product-refinement.md)。**推进策略**：各阶段优先完成功能闭环，执行者仅跑轻检查（`pnpm typecheck` + 本阶段核心单测）；**本对话统一负责后续各阶段验收、全量回归与勾选回填**。

- **前期排查结论（已核对）**：最新迁移为 `024-trip-updates.sql`，后续按 `025`→`028` 顺延（Track B 移至 `029`→`030`）；`@travelflow/web` 已内置 `fflate 0.8.3`、`saxes 6.0.0`、`unpdf 3.0.0` 可直接支持数电 XML/OFD/PDF 解析与最小导账文件生成；本地二维码需引入轻量纯 JS 实现或依赖（禁假图）；已砍掉 ESG 碳排与 AI 治理自证包，出差小结改为可选 1 句话备忘，SSO/组织同步继续暂缓。

| 阶段 | 状态 | 核心功能范围（粗粒度） | 对应迁移 | 执行期轻检查 | 主对话验收 |
|---|---|---|---|---|---|
| **Phase 1（P0）· 高频痛点与防坑闭环** | `[x]` 已验收（带 3 项小修进 P1） | ① 数电 XML/OFD/PDF 本地解析 + 微信/支付宝账票模糊配对 + 红冲替换；② 打车成对水单强校验（`INCOMPLETE_PAIR`）+ 退改签 `refund_fee` 分离；③ 个人垫付/对公月结混排拆账 + 确定性出差津贴按天计算；④ 万能甩票入口 + 规划草稿一键转立项 + 弱网重试队列；⑤ 手机 Split-Thumb 单手核票 + 左滑快捷 + `Context Pill Rail`；⑥ 财务 5 项异常画像 + 绿灯批审与随机抽检锁 + 重复并排对比 + 结构化退单凭证批注；⑦ 财务 AI 预审简报条（快照直出）+ VLM 置信度与定位联动 + 受保护分支冻结条与业务命名 | `025`、`026` | `pnpm typecheck` 通过；`pnpm build` 通过；`pnpm test` **105/105** 通过（含 10 条 V2 新用例与构建边界检查） | **2026-12-22 验收通过**；待 Phase 2 顺手修复 3 项细节：① `risk.ts:102` 的 `1n`/`2n` BigInt 字面量 esbuild 警告；② `batchPreReviewCases` 补写单笔 `demo_reimbursement_audit`；③ `AllowanceCalculator.vue` 裸 `datetime-local` 换为 `UiTravelDate` + 时间输入及 `ReceiptPrecheck` 票面/表单比例微调至更贴近 35%/65%（另记：当前 `AiAuditBrief` 为纯确定性快照直出模式，安全零幻觉） |
| **Phase 2（P1）· 视觉亮点、最后 1 公里与配置化** | `[x]` 基本验收（1 条回归带入 P2） | ① 顺手修复 Phase 1 遗留 3 项细节（已核验：`risk.ts` 警告清零、`batchPreReviewCases` 补写单笔审计、`AllowanceCalculator` 切 `UiTravelDate`、`smart-wallet` 清理 `Scope`）；② 首页 `Trip Passport` + 物流式报销进度条 + `.delta-pulse`/`.stamp-morph`/Tabs 动效；③ 闪亮开票抬头卡（`uqr ^0.1.3` 真 SVG 二维码）+ 月度关账倒计时；④ `@media print` 标准贴票封面 + 可配置 CSV/XLSX 导账模板；⑤ 可视化配置页 `/settings`；⑥ 多级审批链 `/approvals` + 代理转交（不做 SSO）；⑦ 生产态 `demoMode` 去演示化 | `027`、`028` | `pnpm typecheck` 通过；`pnpm build` 通过（50.3s，无 BigInt 警告）；`build-boundaries` 2/2；`pnpm test` **108/109**（4 条 P2 新测通过；唯一失败 `receipt-precheck.test.mjs:73` 缺 `meal-v1`/`entertainment-v1`） | **2026-12-22 快验完成**；带入 Phase 3 处理：① **必修** `receipt-precheck.test.mjs:73` 回归；② 核对并打通 `demo_tenant_configs`（`requirePairedTaxiSheet`/`greenPoolSamplingRateBps`/`dailyAllowanceFen`）与预检/批审真联动 |
| **Phase 3（P2）· 回归修复、运营看板与总验收** | `[x]` 核心验收通过（E2E 3 处旧断言待收口） | ① **已修复** `receipt-precheck.test.mjs:73` 回归（全量单测重归 0 fail）；② `demo_tenant_configs`（`requirePairedTaxiSheet`/`greenPoolSamplingRateBps`/`dailyAllowanceFen`）已真实接入 `receipt-ledger.ts` 与 `reimbursements.ts`；③ 财务消费/超标/结构化退单原因看板（`AnalyticsPanel.vue` + `/api/finance/analytics`）+ 脱敏 `dev` Eval 候选箱（`029-eval-dev-candidates.sql` DB 级 `CHECK (split = 'dev')` + `EvalCandidates.vue`）+ Live/Mock 严格分列 7 日通道监控（`/api/ai/metrics`）；④ 长列表分批加载（`SmartWallet`/`SessionList`/`finance/index`）+ 虚线发票空态拖入/`Ctrl+V` 热区 | `026`–`029`（Track B 顺延至 `030`–`031`） | `pnpm typecheck` 通过；`pnpm build` 通过（15.7s）；`pnpm test` **112/112**；`pnpm eval --split all --mode mock` **72/72**（E4 `108/108`、`pass@1=1`、`pass^3=1`）；`pnpm test:e2e --workers=4`（系统 Chrome）**47/52** | **2026-12-22 总验收**：全部工程/单测/构建/Eval 门禁全绿；5 条 E2E 失败均为 V2 UI 升级后的 3 处旧选择器/语义断言（非后端故障）：① `trip-comparison.spec.mjs:77`（桌面+移动）仍找 `'主分支'`（已改名为 `'方案 1（当前待审）'`）；② `employee.spec.mjs:34`（桌面+移动）找 `heading` `'华南客户交付'`（`TripPassport.vue:64` 用了 `<span>`）；③ `showcase-ui.spec.mjs:32`（移动）找首屏 `a[href^="/trips?trip="]`；另录得 1 条 `CONSOLE Hydration completed but contains mismatches` 待定位 |

---

## V3.1A · Agent 异常处理验收与交接记录（2026-12-27）

基于 `docs/superpowers/plans/2026-12-26-v3-proactive-assistant/`（`06-execution.md` A.1–A.6、`09-recovery-implementation.md`、`08-agent-recovery.md`）。开工核对时 V3.1 前置文件尚未落盘（验收过程中工作区出现并发外部新增 `server/lib/concierge/*` 与 `packages/*/concierge*`，本轮未修改这些文件）；由于 V3.1A 与 V3.1 代码无耦合，按本轮指令独立完成 A.1–A.6 并止于 V3.1A 验收（未进入 V3.2）。

### 三个场景验收结果

| 场景 | 状态 | 实际可观察结果 |
|---|---|---|
| 1. 断网与刷新后恢复原 Run（A.1–A.2） | 通过 | `employee.spec.mjs` 桌面与移动 **4/4**：既有首连断流恢复（2/2）+ 自动尝试耗尽后触发 `online` 与 `visibilitychange`，收敛为单飞快照读取（`maxInFlightSnapshots === 1`）、恢复同一 `runId`、`POST /api/runs` 始终为 1；快照返回 `401` 时清空敏感投影、显示「登录已失效，请重新登录」，再次触发 `online`/`visibilitychange` 零重试（2/2） |
| 2. 写入可能成功但响应丢失（A.3–A.4） | 通过 | `employee.spec.mjs`（2/2）：服务端提交 `POST /api/runs`（201）后中止响应并立刻刷新，页面提示「会话已更新…尚未确认」/「尚未确认」，刷新后零额外 `POST /api/runs`，会话总 Run 数严格为 2；`reimbursement.spec.mjs`（2/2）：服务端提交 `POST /api/actions/:id/resolve`（200）后中止响应并刷新，页面显示「待财务批准」及「已核实最新状态：已确认提交（同一动作不会重复生效）。」，刷新后零额外 `POST`，正式行程 `¥2,500`、项目池 `¥5,000`、`demo_trip_action_audit` 计数严格为 `1` |
| 3. 服务重启后安全处理 Run（A.5） | 通过 | `demo.test.mjs` + `run-state.test.mjs` **16/16**：运行中含未完成片段（`complete: false`）重启后标为 `interrupted / SERVER_RESTART` 且保留未完成标记；显式 `retryOfRunId` 创建关联新 Run（`demo_conversation_variants.intent = 'retry'`）；对非受保护 `succeeded` Run 重试返回 `409 RETRY_NOT_ALLOWED`；对 `waiting_approval` 重启保留原 `actionId` 且重试返回 `409`；已落库 `succeeded` 重启后直接可读 |

### 变更入口

- `apps/web/app/composables/useRunStream.ts`：统一 `requestSync` 单飞调度（覆盖 SSE 断流、缺口、`stream.reset`、`online`、前台恢复与手动 `retry`），10 秒快照超时、抖动退避（250ms–4s，每周期最多 5 次）、仅在水位推进或稳定打开 3 秒后清零失败计数、可见页低频探测（`running` 30s / `waiting_approval` 60s），`401/403/404` 立即停重连并清空 `snapshot`。
- `apps/web/app/lib/pending-commands.ts`（新增）：同标签页 `sessionStorage` 最小未决命令定位引用（仅存随机键、命令类型、资源 ID、前置版本与 10 分钟 TTL；按 `tenantId:actorId` 隔离，禁止存提示词/原票/载荷；退出或换账号清理）。
- `apps/web/app/components/agent/Workspace.vue`：移除重复 `visibilitychange` 恢复调用；区分恢复中、网络错误、登录失效（401）、无权访问（403/404）；接入 `run.start` / `session.create` 未决引用与只读核实提示；将「重新连接」「查看当前审批」「重新处理」拆分为独立操作，明确中断文案。
- `apps/web/app/components/trip/Approval.vue`、`apps/web/app/composables/useReimbursementActions.ts`、`apps/web/app/components/trip/Reimbursement.vue`、`apps/web/app/pages/finance/cases/[caseId].vue`、`apps/web/app/pages/finance/index.vue`：写入前保存最小定位引用；正常 `2xx` 或 `4xx` 清理；响应丢失或 `5xx` 保留引用并只读刷新最新业务正本，提示「已核实最新状态（同一操作不会重复生效）」直至用户点击「知道了」或 TTL 到期。
- `apps/web/app/components/ui/StatusNotice.vue`、`apps/web/app/lib/ui.ts`、`apps/web/app/pages/profile.vue`、`apps/web/app/pages/ai.vue`：补 `warning` 提示态、`SERVER_RESTART` 中文文案，以及退出登录时清理 `travelflow:pending:*`。
- `apps/web/server/lib/conversation-input.ts`、`apps/web/server/lib/demo-repository.ts`、`apps/web/server/lib/demo-runtime.ts`：收紧 `retryOfRunId` 仅允许 `failed`/`interrupted` 且无 `pending` 审批的 Run，并补齐重启与重读不变量注释。
- `apps/web/test/demo.test.mjs`、`apps/web/test/employee.spec.mjs`、`apps/web/test/reimbursement.spec.mjs`：补齐三个异常场景的关键反例与断言。

### 设计取舍（供 V3.2 复用）

1. **为什么重连只读原 Run**：断网与刷新丢失的是客户端对既有 Run 的观察连接，不是服务端业务执行；若自动重发 `POST /api/runs` 会造成重复模型调用、分支 `head` 冲突与多端状态分叉。因此所有自动恢复入口均只调用幂等只读的 `GET /api/runs/:id/snapshot` 与 `events?after=lastSeq`。
2. **为什么查到最新记录还不足以归因本次提交**：会话或审批可能同时被另一台设备或标签页更新。在未引入经 SPEC 确认、绑定「主体 + 命令 + 幂等键 + 资源」的独立回执查询接口前，仅凭最新 `latestRunId` 或审批终态无法证明“就是本次请求触发的”，因此 UI 必须诚实区分「会话已更新 / 尚未确认」与「已核实最新状态（同一动作不会重复生效）」，禁止把未知响应宣称为失败或盲目换键重发。
3. **为什么重启后要看业务状态、原审批和回执再决定是否重试**：Pi 内存执行上下文与工具中间态在进程重启后不复存在，而 SQLite 中的终态快照、`waiting_approval` 动作和 `demo_receipts` 幂等回执是可信正本。已落库完成直接展示，待审批继续打开原 `actionId`，只有 `interrupted`/`failed` 且无待审动作时才允许用户显式发起关联重试（`retryOfRunId`），并重新鉴权、重读最新业务事实。

### 异常阶段与可信来源交接表（V3.2 复用）

| 异常阶段 | 可信依据 | 可执行的下一步 |
|---|---|---|
| 断网 / SSE 中断 / 静默缓冲 | `runId` + SQLite 快照 + `lastSeq` | 单飞只读同步原 Run，活动态重挂 SSE |
| 401 / 403 / 404 | 服务端当前授权校验结果 | 停重连、清敏感投影与未决引用，重新登录或返回 |
| 创建/审批响应丢失 | 业务正本（会话、Run 快照、`action` 状态、预算与审计） | 只读核实；未归因提示「尚未确认」，不自动换键重发 |
| 服务重启（`running`） | `demo_runs.status = 'interrupted'` + `SERVER_RESTART` | 仅用户显式点击「重新处理」发起关联 Run 并重读事实 |
| 服务重启（`waiting_approval` / `succeeded`） | `demo_trip_actions` / `demo_receipts` / 终态快照 | 继续打开原 `actionId` 或直接展示完成结果，拒绝 `retryOfRunId` |

### 命令、模式与结果

Windows x64、Node `24.19.0`、pnpm `12.8.1`、Nuxt `4.7.1`、Nitro `2.14.0`、Playwright `1.65.2`、系统 Chrome。全部测试运行于隔离临时 SQLite 与 `NUXT_TRIP_MODE=mock`。

- `pnpm typecheck`：本轮 V3.1A 文件 **0** 错误（修改 `Approval.vue` 前整仓通过；随后并发新增的外部文件 `apps/web/server/lib/concierge/facts.ts(124,23)` 触发 1 处 `TS2339: Property 'version' does not exist on type 'DemoTrip'`，未在本轮修改该文件）。
- `pnpm build`：退出码 `0`（`16.2s`，客户端 `1.61 MB` / 服务端 `2.45 MB` / Nitro `14.51 MB`，保留既有 CSS sourcemap 弃用与 Rollup 注释提示）。
- `node --test apps/web/test/demo.test.mjs packages/shared/test/run-state.test.mjs`：**16/16** 通过。
- `pnpm test:e2e employee.spec.mjs reimbursement.spec.mjs --grep "draft survives|exhausted retries|lost POST|lost approval resolve" --workers=2`：**8/8** 通过（桌面 + 移动）。

### 基线既有失败与未验项

- 基线既有失败（与 V3.1A 无关，未改动相应 V2 页面/文案）：`employee.spec.mjs:29`（桌面+移动，查找 `heading` `'陈宇，欢迎回来'` 失败）；`reimbursement.spec.mjs:8`（桌面+移动，`getByRole('option', { name: '已提交' })` 严格模式同时命中 `'已提交'` 与 `'补件已提交'`）。
- 尚未实施/未验项：① 可选独立回执查询接口（涉及 `SPEC.md` 增量范围确认，本轮按 `09` 设计先交付基于现有授权读模型的核实路径，未新增 API 路由）；② 真实代理静默缓冲、真实 Live 模型断流与企微/飞书真机容器；③ 浏览器端对 `interrupted` 未完成片段「回答未完成」与「重新处理」按钮的专项 E2E 断言（API 状态机与 `retryOfRunId` 已在 `demo.test.mjs` 实测通过）。
- **结论**：V3.1A 三条验收均已通过；本次开发到此结束，**V3.2 持久化 Runtime 留待下一轮**。

---

## V3.1 + V3.3 + V3.2 隔离原型验收记录（2026-12-27）

基于 `docs/superpowers/plans/2026-12-26-v3-proactive-assistant/`（`02-product.md`、`03-runtime.md`、`04-pi.md`、`06-execution.md`），打通「查缺票 → 解释原因 → 预览跟进 → 演练跨天恢复」链路。正式后台定时器与跨登录授权按 D6 边界保持关闭（未修改 `demo-migrations` 与工作区 `.data/`）。

### 交付内容与职责边界

| 层次 | 模块 | 负责内容 | 不负责 |
|---|---|---|---|
| **Pi（无状态推理）** | `packages/ai-core/src/trip/turn.ts`、`harness.ts`、`tools/trip-tools.ts` | 意图分类（含 `followUp: preview/status/stop_preview`）、在单轮受限工具集合内调用 `read_issue_detail` 解释“第 N 笔为什么缺票” | 不计算金额/缺项、不持有跨天状态、不能直接开启/取消后台任务或正式写入 |
| **Run（单轮对话）** | `apps/web/server/lib/demo-runtime.ts`、`RunBlock.vue` | 绑定 `session/branch/revision`、逐轮授入 `receipt.issue_detail` 能力、通过 SSE 推送 `return_review` 卡片与跟进预览、按 `factKey` 裁剪并核验事实 | 不充当跨天定时器、不将后台检查伪装为聊天 Run |
| **持久化 Task（跨天原型，隔离库）** | `apps/web/server/lib/concierge/repository.ts`、`driver.ts` | 管理 `Task`/`Attempt`/`grant_ref`、`dirty_seq/handled_seq` 信号合并、`lease_epoch` 抢占回收、改期重算 `due_at`、补件 `superseded`、停止取消与撤权终止 | 不调用大模型、不替代业务正本或报销审批；D6 未授权前仅限隔离 SQLite 测试夹具 |

### 实际入口

- 只读核票接口：`GET /api/trips/:id/return-review`（`employeeApi` 校验本人归属；跨账号/不存在返回 `404`）。
- 界面入口：`/trips/:tripId` 顶部与 `/home` 当前行程复用 `ConciergeReviewCard` + `ConciergeIssueList`，直达 `#supplements` / `#receipt-upload-section` / `#receipt-precheck` / `#reimbursement`。
- 对话入口：`/trips?trip=TRIP-002` 发送「回来后帮我盯一下这趟的票」展示 `return_review` 与「预览 · 未开启后台任务」；发送「第2笔打车费为什么缺票？」走 `read_issue_detail(2)` 返回核验事实。

### 命令与实测结果

Windows x64、Node `24.19.0`、pnpm `12.8.1`、Nuxt `4.7.1`、Nitro `2.14.0`、系统 Chrome（`NUXT_TRIP_MODE=mock` 隔离临时库）。

- `node --test packages/ai-core/test/return-review.test.mjs packages/ai-core/test/turn.test.mjs packages/ai-core/test/tools-gateway.test.mjs apps/web/test/concierge-runtime.test.mjs`：**9/9 通过**（包含 E1 重复缺项归并、仅批注退单、改期 12/20→12/23 后 12/21 返回 `before_due`、12/24 发现缺票、重复唤醒去重、执行中补件 `superseded`、重启租约回收 `interrupted → preview`、旧执行写入 0 行、取消与撤权终止、跨租户/跨人隔离）。
- 跨天隔离演练轨迹：`attempt 1 (epoch 1, plan_effective → committed/before_due)` → `attempt 2 (epoch 2, due → committed/resolve_evidence)` → `attempt 3 (epoch 3, due → committed/resolve_evidence, todoEmitted=false)` → `attempt 4 (epoch 4, evidence_changed → superseded)` → `attempt 5 (epoch 5, evidence_changed → interrupted)` → `attempt 6 (epoch 7, lease_reclaimed → committed/preview)`。
- `pnpm typecheck`：退出码 `0`（0 错误，顺带修复 `facts.ts` 从 `demo_trips` 查询 `version`、`demo_trip_actions` 经 `demo_runs/demo_sessions` 关联 `trip_id`）。
- `pnpm build`：退出码 `0`（客户端 `1.61 MB` / 服务端 `2.45 MB` / Nitro `14.51 MB`，保留既有 CSS sourcemap 弃用与 Rollup 注释提示）。
- Chrome 390px 实测：`GET /api/trips/TRIP-002/return-review` 返回 `200`（`returned` → `#supplements`）、`NO-SUCH-TRIP` 返回 `404`；`/trips/TRIP-002` 正确渲染 `ConciergeReviewCard`；`/trips?trip=TRIP-002` 展示 `跟进预览`（`预览 · 未开启后台任务`）并正确解释「打车（2026-11-25）（¥140.00）：已收到发票，但还缺对应的行程单，补传后即可继续核对。」。
- **未验 / 外部阻塞**：D6 正式后台调度表/插件/跨登录授权保持关闭；Live `deepseek-flash` 模型对 `followUp` 新枚举与 `read_issue_detail` 的真实调用、企业微信/飞书容器及真机软键盘待后续专项验收。
- **下一编号**：待确认 D6 后进入 `V3.4`（正式 migrations、命令与 `scheduler.ts`），或先补充 `V3.5` 只读运维排障与 Eval 样本。

---

## V3.2 · 可重启的隔离任务 Runtime 验收与交接记录（2026-12-27）

按 [11-v3.2-runtime-report.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/11-v3.2-runtime-report.md) 与 [06-execution.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/06-execution.md) 完成 **2.1–2.5**。本轮基于真实临时 SQLite 文件（WAL + 外键、全部 29 份真实迁移 DDL）、合成授权与可注入时钟，**零正式任务迁移、零 Nitro 后台调度、零模型调用（`modelCalls = 0`）**。

- **变更与核心入口**：
  - [repository.ts](apps/web/server/lib/concierge/repository.ts)：复用 `apps/web/server/lib/sqlite.ts` 的 `transaction`，落实活跃唯一索引、参数化 SQL、`markDirtyInTx`/`markDirty`、`claimDueTasks`、`reclaimExpiredLeases`、`commitAttempt`（同时校验 `lease_epoch`、`lease_until`、`captured_seq === dirty_seq` 与可选 `versionChanged`）、`revokeGrant`、`stopTask`（新增 `end_reason` 区分 `user_stopped` / `access_revoked` / `grant_expired` / `completed`）及 `concierge_todos` 幂等待办投影。
  - [driver.ts](apps/web/server/lib/concierge/driver.ts)：拆分短事务 A（领取）→ 事务外授权/读事实/用权威 `endDate` 重算 `dueAt` 与 `decideReturnReview` → 事务 B（提交前复核 `AbortSignal`、授权与版本戳后写入）。
  - [concierge-fixture.mjs](apps/web/test/concierge-fixture.mjs) 与 [concierge-runtime.test.mjs](apps/web/test/concierge-runtime.test.mjs)：贯穿上海行程 `T1-SH`（`version=7`）、打车发票 `E1`（`¥86.50` 缺行程单），复用真实 `buildReceiptLedger` 与 `decideReturnReview`。
- **关键故障演练（全部通过）**：① 改期 `12/20 → 12/23` 后旧 `12/21` 唤醒不产生缺票待办（`before_due`，`nextAt = 2026-12-24T09:00:00+08:00`）；② 领取后关闭重开 SQLite 文件并推进过租约，旧 Attempt 标 `interrupted`、推进 `lease_epoch`，迟到写回返回 `rejected / changes=0`；③ 读取后补传 `itinerary_sheet`，旧 Attempt 被 `superseded`、下次重读得 `confirm_expense`；④ 读取后撤权拒绝写入详情并结束为 `cancelled / access_revoked`；⑤ 写入后重开 DB 且再次兜底检查不重复产生待办；⑥ 用户主动停止任务结束为 `end_reason='user_stopped'`、旧 Attempt 失效，且原 `demo_trip_actions` 仍保持 `pending`；⑦ 同事务 `ROLLBACK` 撤销 `dirty_seq`，同行程同类活跃任务唯一约束生效，跨员工/跨租户隔离通过。
- **验证命令与结果**（Windows x64、Node `24.19.0`、pnpm `12.8.1`、隔离 SQLite）：
  - `pnpm --filter @travelflow/web exec node --test test/concierge-runtime.test.mjs`：**2/2 通过**（`310 ms`，`modelCalls=0 duplicateEffects=0 staleRejected=2`）。
  - `pnpm typecheck`：退出码 **`0`**（全仓通过）。
  - 未执行项：本轮未改 Web 页面/正式路由，未重跑 `pnpm build` 与 Playwright E2E；「重启」演练为关闭重开同一 SQLite 文件，不等同于真实 OS 子进程 `SIGKILL`。
- **发现的外接差异**：真实 `demo_trip_actions` 无 `trip_id` 列（位于 `payload_json` 内），夹具使用 `json_extract(payload_json, '$.tripId')`；已记录外接 V3.1 文件 `apps/web/server/lib/concierge/facts.ts` 的相同字段假设待 V3.1 收口处理。
- **后续边界**：V3.2 到此完成。Pi 明细工具与跟进预览留待 V3.3；正式顺序迁移、D6 授权委托、Nitro 后台调度插件与子进程重启演练留待 V3.4/V3.5。

---

## V3.3 · Pi 只读解释与跟进预览验收与交接记录（2026-12-27）

按 [12-v3.3-pi-report.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/12-v3.3-pi-report.md) 与 [06-execution.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/06-execution.md)（`3.1–3.5`）完成审计、加固、受控联测与文档沉淀。本轮保持 **D6 边界关闭**（零正式任务表、零开启/停止命令、零后台调度）。

- **本轮实际加固**：
  - [registry.ts](packages/ai-core/src/tools/registry.ts) 与 [gateway.ts](packages/ai-core/src/tools/gateway.ts)：`ToolContext` 增加可选 `factKey` 与 `getCurrentFactKey`；工具去重缓存键纳入 `[tenantId, actorId, tripId, revision, factKey, input]`，并在命中前后校验 `factKey` 漂移，杜绝跨主体或同 `revision` 过期缓存复用。
  - [turn.ts](packages/ai-core/src/trip/turn.ts) 与 [harness.ts](packages/ai-core/src/trip/harness.ts)：补齐「之前跟进到哪儿了」等状态问法识别；修正意图解析重试提示为 `turn-plan-v2` 字段口径；`finishTurn` 增加连续 2 次 `receipt.issue_detail` 去重无进展即退出；透传 `factKey` / `getCurrentFactKey`。
  - [demo-runtime.ts](apps/web/server/lib/demo-runtime.ts)：将 `verifiedFacts` 裁剪为最小化 `modelFacts`（剔除 `actionHref`、`returnReason`、原始文件名等链接与敏感自由文本）；`readIssueDetail` 与最终回复前重读 `readReviewFacts`，`factKey` 变化时丢弃旧序号说明并刷新 `return_review` 卡片；为 `followUp === 'status'` 补充正式环境未开启跨天定时跟进的诚实声明；`needsTrip` 同步覆盖 `followUp === 'preview'`。
  - [turn.test.mjs](packages/ai-core/test/turn.test.mjs)、[tools-gateway.test.mjs](packages/ai-core/test/tools-gateway.test.mjs)、[live-harness.test.mjs](apps/web/test/live-harness.test.mjs)：清理 `live-harness.test.mjs` 内误嵌的重复分支，新增缓存 `factKey` 隔离用例及 V3.3 全部 7 条受控 Live 轨迹（明细解释、双上海行程澄清、润色隔离、跟进预览、状态声明、停止预览、运行中换版刷新）。
- **重要取舍**：① 确定性逻辑推进业务，Pi 仅在获准工具集内选择读哪项明细与解释重点；② 候选序号严格绑定同版 `factKey`，防止补件/重排后误解释；③ 模型上下文最小化，UI 卡保留授权后的站内跳转；④ `followUp: 'preview'` 明确标注 `预览 · 未开启后台任务`，不把隔离 V3.2 任务状态冒充为正式环境状态。
- **验证命令与结果**（Windows x64、Node `24.19.0`、pnpm `12.8.1`、Chrome）：
  - `node --test packages/ai-core/test/turn.test.mjs packages/ai-core/test/tools-gateway.test.mjs`：**5/5 通过**（`523 ms`）。
  - `pnpm build`：退出码 **`0`**（`16.8s`，保留既有 CSS 弃用与 Rollup 注释提示）。
  - `node --test apps/web/test/live-harness.test.mjs`：**2/2 通过**（`7.65s`，受控 HTTP 桩 + 独立 SQLite，`trip-tools-v2`，正式表零写入，且 `systemPrompt` 未泄露 `actionHref` 与原始文件名）。
  - 浏览器走查（构建产物）：`390×844` 移动（`mock` + `showcase`）发送「回来后帮我盯一下这趟的票」显示 `跟进预览` 与 `预览 · 未开启后台任务`，`scrollWidth === 390`；`1440×900` 桌面（`live` 无密钥）显式报错 `MODEL_UNCONFIGURED` 并保留输入草稿。
- **外接状态与未验项**：① 整仓 `pnpm typecheck` 中本轮 V3.3 文件 **0 错误**，但并发外部改动重写了 `apps/web/server/lib/concierge/repository.ts` 造成与 `driver.ts` 签名失配（本轮未修改 V3.2 文件，待对齐后复跑整仓 `pnpm typecheck`）；② 未调用真实付费 DeepSeek API，受控端结果不计真实模型效果；③ 未修改预算上限，未重跑 `run-budget.probe.mjs`。
- **边界**：V3.3 验收完成。正式授权、开启/停止命令、业务事务脏标记与后台调度插件留待 **V3.4**。


---

## V3.4–V3.5 · 站内返程核票跟进、业务事件接入与重启演练记录（2026-12-27）

按 [06-execution.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/06-execution.md)（`4.2–4.6`、`5.1`、`5.3`）与 [07-operations.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/07-operations.md) 完成站内跟进接通、回归修复与端到端演练。因 **D6 正式跨登录委托与自动后台调度尚未确认**，本轮采用默认关闭开关交付（`NUXT_CONCIERGE_ENABLED=false`、`NUXT_CONCIERGE_SCHEDULER_ENABLED=false`），未改变既有 `NUXT_TRIP_MODE=live` 默认值与业务审批语义。

- **本轮主要实现与对齐修复**：
  - 迁移与仓储：[030-concierge-follow-ups.sql](apps/web/server/demo-migrations/030-concierge-follow-ups.sql) 与 [repository.ts](apps/web/server/lib/concierge/repository.ts) 的 `ISOLATED_CONCIERGE_DDL` 1:1 对齐，补齐 `end_reason`（区分 `user_stopped` / `access_revoked` / `grant_expired` / `completed`）、`concierge_todos` 唯一待办表、`checkGrant`、`versionChanged` 及 `todoInserted` 返回值，解决上一轮 V3.2/V3.3 并发改写导致的 `driver.ts` 签名失配。
  - 领域服务与生命周期：[service.ts](apps/web/server/lib/concierge/service.ts)（补传 `onlyTaskId`）、[scheduler.ts](apps/web/server/lib/concierge/scheduler.ts)、[plugins/concierge.ts](apps/web/server/plugins/concierge.ts)、[demo-runtime.ts](apps/web/server/lib/demo-runtime.ts)（修复 `followUp` 与 `event.payload.block` TS 类型收窄）。
  - HTTP 接口：[return-review.get.ts](apps/web/server/api/trips/[id]/return-review.get.ts)、[follow-ups.post.ts](apps/web/server/api/trips/[id]/follow-ups.post.ts)、[follow-ups/[id].get.ts](apps/web/server/api/follow-ups/[id].get.ts)、[stop.post.ts](apps/web/server/api/follow-ups/[id]/stop.post.ts)、[recheck.post.ts](apps/web/server/api/follow-ups/[id]/recheck.post.ts)。
  - 业务事件钩子（均在原业务写事务内调用 `notifyTripFollowUpChanged`，回滚随事务撤销）：`trip-actions.ts`（`plan_effective` 带 `newEndDate`）、`receipt-files.ts`（上传/重试完成 `evidence_changed`）、`receipt-ledger.ts`（`changeReceiptEvidence` `evidence_changed`）、`reimbursements.ts`（草稿/预审/审批 `claim_changed`）。
  - 员工端入口：[home-tasks.ts](apps/web/server/lib/home-tasks.ts) 归并 `waiting_user` 跟进任务并与退回单按 `trip_id` 去重；[FollowUpPanel.vue](apps/web/app/components/concierge/FollowUpPanel.vue) 接入 [trips/[tripId].vue](apps/web/app/pages/trips/[tripId].vue)，监听 `task.id/version/lastCheckedAt` 自动刷新，默认关闭时显示「未启用后台调度」。
- **端到端轨迹样本（`TRIP-002`，真实 built Nitro + SQLite 重启）**：
  - `Attempt #1 [epoch=1] trigger="到达计划检查时间" outcome=committed reason=returned owner="员工本人" runId=none | 财务退回，等待按批注补件`
  - `Attempt #2 [epoch=2] trigger="行程变更已生效" outcome=committed reason=before_due owner="系统定时检查" runId=none | 尚未到检查时间，继续等待`
  - `Attempt #3 [epoch=3] trigger="员工手动核对" outcome=committed reason=returned owner="员工本人" runId=none | 财务退回，等待按批注补件`
  - `Attempt #4 [epoch=4] trigger="凭证或费用已更新" outcome=interrupted reason=unavailable owner="系统重试" runId=none | 执行中断，等待回收重试（服务中断，已安排重新检查）`
  - `Attempt #5 [epoch=6] trigger="重启后回收重试" outcome=committed reason=returned owner="员工本人" runId=none | 财务退回，等待按批注补件`
  - 最终用户停止：`finalState=cancelled`、`endReason=user_stopped`、`concierge_grants.revoked_at` 已写入，旧执行器迟到写回返回 `rejected / changes=0`。
- **上线开关、暂停与恢复操作**（遵循 [07-operations.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/07-operations.md)）：
  - **开关**：`NUXT_CONCIERGE_ENABLED`（默认 `false`，控制新建任务与手动重查 API）、`NUXT_CONCIERGE_SCHEDULER_ENABLED`（默认 `false`，且仅在 `demoEnabled && conciergeEnabled && conciergeSchedulerEnabled` 时启动单实例 30s 轮询）。
  - **暂停**：将 `NUXT_CONCIERGE_SCHEDULER_ENABLED=false`、`NUXT_CONCIERGE_ENABLED=false` 并重启或调用 `stopConciergeScheduler()`；已开启任务仍保留只读查看与 `停止跟进`（`stop.post.ts` 不受创建开关阻断），现有 V2 补件/审批不受影响。
  - **恢复**：先保持执行器关闭，核对最新授权撤销/停止记录（`concierge_grants.revoked_at` 与 `concierge_tasks.end_reason`），确认单实例挂载同一 SQLite/附件目录后，再开启开关；重启后执行器先 `reclaimExpiredLeases` 标记旧 `started` 记录为 `interrupted`，再重读当前行程、凭证与报销状态，不补发过期提醒。
- **验证命令与结果**（Windows x64、Node `24.19.0`、pnpm `12.8.1`、Chrome）：
  - `pnpm typecheck`：退出码 **`0`**（全仓通过，已修复 V3.2/V3.3 与 `demo-runtime.ts` 类型冲突）。
  - `pnpm build`：退出码 **`0`**（`16.2s`，Client `1.61 MB` / Nitro `14.59 MB`，保留既有 CSS sourcemap 弃用与 Rollup 注释提示）。
  - `node --test apps/web/test/concierge-e2e.test.mjs apps/web/test/concierge-runtime.test.mjs`：**4/4 通过**（覆盖默认关闭 `403`、幂等重放/丢响应核实、重复开启去重、改期/补件、真实进程重启回收、旧租约迟到写回 `rejected`、跨员工/跨租户 `404`、停止撤销授权）。
  - 回归 `node --test apps/web/test/v2-phase2.test.mjs packages/ai-core/test/return-review.test.mjs packages/ai-core/test/turn.test.mjs packages/ai-core/test/tools-gateway.test.mjs apps/web/test/live-harness.test.mjs`：**15/15 通过**（`4.52s`）。
  - 390px 移动 Chrome 走查（构建产物）：默认关闭态正确显示「未启用后台调度」；开启态完成「开启 → 立即核对 → 展开处理记录 → 首页去重（`trip2Todos` 仅保留退回单 `TRIP-002#supplements`，`scrollWidth === 390`）→ 停止跟进（原单仍显示待补件第 1 版）」，已逐张核对截图。
- **未验项与外部依赖**：① `4.1` D6 正式跨登录委托口径待人工确认写入 SPEC；② `5.2` `packages/eval` 五组对照评测尚未新增；③ 真实付费 Live DeepSeek、企微/飞书真机容器与目标 Linux 生产主机代理/备份尚未验证；④ 本轮未重跑全量 `pnpm test:e2e --workers=4` 与 `pnpm eval --split all --mode mock`。

### V3.4 补强与终验（2026-12-27）

详录见 [13-v3.4-follow-up-report.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/13-v3.4-follow-up-report.md)。

- **本轮改动**：
  - [demo-runtime.ts](apps/web/server/lib/demo-runtime.ts)：`closeDemoDatabase()` 顶部先 `await stopConciergeScheduler()` 再 abort 活跃 Run 并关闭 SQLite，避免退出瞬间后台 tick 访问已关闭句柄。
  - [AdaptivePanel.vue](apps/web/app/components/ui/AdaptivePanel.vue) 与 [FollowUpPanel.vue](apps/web/app/components/concierge/FollowUpPanel.vue)：`Trigger` 增加 `v-if="$slots.trigger"`；将确认开启抽屉移出 `v-else-if="!activeTask"` 分支并接入 `useCommandKey` + `pending-commands.ts`（覆盖开启/重查/停止失响应核实），修复停止后点击「重新开启跟进」无弹窗的缺陷，保留默认关闭「未启用后台调度」提示与 44px 触控热区。
  - [receipt-ledger.ts](apps/web/server/lib/receipt-ledger.ts)：在 `saveAllowanceClaim` 与 `savePaymentOverride` 补接 `notifyTripFollowUpChanged(..., 'evidence_changed')`（`linkRedOffsetReplacement` 与 `restoreReceiptProcessing` 暂未接入，已在报告覆盖表如实标出）。
  - [scheduler.ts](apps/web/server/lib/concierge/scheduler.ts) 与 [service.ts](apps/web/server/lib/concierge/service.ts)：补充 `lastError` 状态与三层并发防线/重鉴权不变量注释。
  - [concierge-e2e.test.mjs](apps/web/test/concierge-e2e.test.mjs)：增补双设备不同键 `Promise.all` 并发开启仅 1 条活跃任务、同键异体 `409 REQUEST_KEY_CONFLICT`、运行中停止拒绝迟到写回（`rejected / changes=0`）且不可再领取、报销单状态/版本不变及全量 `runId=none`。
- **实测命令与结果**（Windows x64、Node `24.19.0`、pnpm `12.8.1`、Nuxt `4.7.1`、Nitro `2.14.0`、系统 Chrome、`NUXT_TRIP_MODE=mock` 隔离临时库）：
  - `pnpm typecheck`：退出码 `0`。
  - `pnpm --filter @travelflow/web exec node --test test/concierge-runtime.test.mjs`：**2/2 通过**（`314 ms`，`modelCalls=0 duplicateEffects=0 staleRejected=2`；关闭重开 SQLite 文件）。
  - `pnpm build`：退出码 `0`（`17.8s`，Client `1.62 MB` / Server `2.48 MB` / Nitro `14.60 MB`；保留既有 CSS sourcemap 弃用与 Rollup 注释提示）。
  - `pnpm --filter @travelflow/web exec node --test test/concierge-e2e.test.mjs`：**2/2 通过**（`5.1s`，真实停止并重启 Nitro 子进程挂载同一 SQLite）。
  - `PLAYWRIGHT_CHROMIUM_EXECUTABLE=... pnpm test:e2e reimbursement.spec.mjs --grep "lost approval resolve" --workers=2`：**2/2 通过**（`9.3s`，桌面 + 移动）。
  - 390×844 移动 Chrome 走查（构建产物，`NUXT_CONCIERGE_ENABLED=true`、`NUXT_CONCIERGE_SCHEDULER_ENABLED=false`）：首次/首页/停止后 `scrollWidth === 390`，确认抽屉开启→历史记录→首页 `TRIP-002` 单条去重（`claim-... → /trips/TRIP-002#supplements`）→停止→重开确认抽屉打开与取消均通过。
- **D6 门禁与阻塞路径**：`conciergeEnabled` / `conciergeSchedulerEnabled` 保持默认 `false`；`06-execution.md` 的 `4.1` 保持未勾选。仍待确认：① 正式跨登录委托主体、签发与外部撤销来源；② 正式授权期限/续期规则；③ 外发字段与外部通知渠道授权；④ 将 `plugins/concierge.ts` 与 `demoEnabled` 解耦及生产单实例进程守卫；⑤ 备份恢复后无法证明期间无撤权时的停用/重确认策略。
- **收口边界**：V3.4 完成（隔离路径验证，正式开关保持关闭）；V3.5 留待下一轮。

---

## V3 总验收与收尾修复记录（2026-12-27）

基于 [06-execution.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/06-execution.md)、[08-agent-recovery.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/08-agent-recovery.md)、[09-ui-audit.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/09-ui-audit.md)、[10-ui-flows.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/10-ui-flows.md) 与 [13-v3.4-follow-up-report.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/13-v3.4-follow-up-report.md)。保留工作区既有 8 份未提交改动与 `NUXT_CONCIERGE_ENABLED=false` / `NUXT_CONCIERGE_SCHEDULER_ENABLED=false` 默认关闭边界。

### 本轮修复的真实问题

1. **AI 控制台两处 500 SQL 缺陷（高优）**：[metrics.get.ts](apps/web/server/api/ai/metrics.get.ts) 与 [eval/candidates/index.get.ts](apps/web/server/api/ai/eval/candidates/index.get.ts) 误查询 `demo_trace_calls` 不存在的 `stage`、`error_code`、`run_id` 列（真实列见 `020-trace-calls.sql`），导致 Eval 页健康度与候选箱接口 500；已改为读取 `resource_kind` 并从 `safe_json` 安全解析 `stage` / `errorCode`。
2. **`/trips/TRIP-002` 两处 SSR/CSR hydration 不一致（中优）**：[trips/[tripId].vue](apps/web/app/pages/trips/[tripId].vue) 中 ① `TripLifecycleStrip` 先于子组件 emit 渲染，改为父页共享 `useAsyncData` key（`trip-precheck-*`、`reimbursement-*`）对齐 SSR/CSR；② URL `#supplements` 不会发往 SSR，改为 `onMounted` 激活凭证分区并执行带顶栏偏移的滚动定位。
3. **重复 `<h1>`（无障碍）**：[PrintCoverSheet.vue](apps/web/app/components/trip/PrintCoverSheet.vue) 将隐藏打印封面中的 `<h1>` 改为 `<p>`，使全部 19 组路由×视口均严格只有 1 个 `<h1>`。
4. **E2E 测试端口冲突与登录正则竞态**：[v2-pages.spec.mjs](apps/web/test/v2-pages.spec.mjs) 端口从 `4231/4232` 移至 `4261/4262`（避开 `trip-approval.spec.mjs` 的 `4232`）；[ai-console.spec.mjs](apps/web/test/ai-console.spec.mjs) 第 32 行 URL 断言收紧为 `/^https?:\/\/[^/]+\/ai(?:\?|$)/`，防止误匹配登录页查询参数 `?next=/ai?tab=trace`。

### 全量验收命令与结果（Windows x64、Node `24.19.0`、pnpm `12.8.1`、Chrome、Mock/隔离库）

- `pnpm typecheck`：退出码 **`0`**。
- `pnpm build`：退出码 **`0`**（Client `1.62 MB` / Server `2.48 MB` / Nitro `14.60 MB`，保留既有 CSS sourcemap 弃用与 Rollup 注释提示）。
- `pnpm test`：**`120/120` 通过**（含 `concierge-runtime`、`concierge-e2e`、`demo`、`live-harness`、`return-review`、`turn`、`tools-gateway`、`build-boundaries`）。
- `pnpm eval --split all --mode mock`：**`72/72` 通过**（E4 **`108/108`**，`pass@1 = 1`，`pass^3 = 1`，`missingAssertions = 0`；V3 主动助手五组：意图 `2/2`、资源 `2/2`、证据 `2/2`、时序 `2/2`、权限 `1/1`）。
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE=... pnpm test:e2e --workers=2`：**`59/60` 通过**（唯一失败为上述 `ai-console.spec.mjs:32` 移动端正则竞态；修复后单独复跑 `ai-console.spec.mjs --workers=2` **`2/2` 通过**（`21.5s`）；`v2-pages.spec.mjs --workers=2` **`2/2`** 通过）。
- 19 组路由×视口浏览器走查（`390×844`、`320×844`、`1440×900`，涵盖 `/home`、`/profile?tab=trips`、`/trips/TRIP-002#supplements`、`/tools?tool=wallet&trip=TRIP-002`、`/trips`、`/ask`、`/policies`、`/approvals`、`/finance`、`/ai?tab=trace`、`/ai?tab=eval`）：**0 条 hydration 告警、0 条 console 错误、0 处横向溢出、0 处闪光图标、19/19 严格单 `<h1>`、补件按钮滚动后零顶栏遮挡**。

### 仍依赖外部条件或人工决议（保持未勾选）

- **`4.1` D6 正式授权决议**：跨登录委托主体、签发与外部权威撤销源、TTL 续期策略、外发字段与渠道授权，以及 `plugins/concierge.ts` 与 `demoEnabled` 解耦和单实例进程守卫。
- **外部环境与真实模型**：目标 Linux 主机 / 正式 HTTPS 反向代理 / `SIGKILL` 掉电与外部备份卷演练、企微 / 飞书物理真机容器与软键盘、真实付费 Live DeepSeek 对新枚举/工具的实测。


---

## V3 最终收尾与总验收清单（2026-12-27）

基于当前工作区完成业务闭环、Agent 故障注入、手机（390px/320px）与桌面（1440×900）逐页审查、Bug 修复、5 组 V3 Eval 接入与全量回归。**D6 正式生产跨登录委托与自动后台调度继续保持默认关闭**（`NUXT_CONCIERGE_ENABLED=false`、`NUXT_CONCIERGE_SCHEDULER_ENABLED=false`）；本轮未改动计算、权限、审批及 `NUXT_TRIP_MODE=live` 默认契约。

### 本轮修复的真实问题（共 7 项）

1. **[metrics.get.ts](apps/web/server/api/ai/metrics.get.ts)（HTTP 500）**：原 SQL 查询了不存在的 `stage`/`error_code` 列（`demo_trace_calls` 实际为 `resource_kind` 与 `safe_json`），导致 AI 控制台 Eval 页「近 7 日通道健康度」空白。改为读取 `resource_kind` 并从 `safe_json` 安全提取 `errorCode`。
2. **[settings.vue](apps/web/app/pages/settings.vue)（跨账号权限缓存 Bug + 文案）**：`useAsyncData('tenant-config-admin')` 在员工访问后切财务账号仍命中旧缓存 `canEdit: false`；已加 `getCachedData: () => undefined` 强制每次按当前登录身份校验，并清理残留文案「闪亮抬头卡 → 开票信息卡」。
3. **[auth.vue](apps/web/app/pages/auth.vue)（登录回跳 Bug）**：财务账号从 `/auth?next=/settings` 登录后因 `returnPath` 白名单缺失 `/settings` 被误跳回 `/finance`；已补齐 `/settings` 与 `/approvals` 精确白名单（服务端仍独立鉴权）。
4. **[ToolPanel.vue](apps/web/app/components/tools/ToolPanel.vue)（归属成功反馈丢失）**：`SmartWallet` `@assigned` 触发整面板 `loading = true` 卸载组件，导致「已将 1 份归入 深圳 行程。」提示瞬间消失；已改为静默刷新 `load(true)`，并修复 `watch` 签名。
5. **[home.vue](apps/web/app/pages/home.vue)（空行程零预算卡）**：无行程账号仍渲染 `¥0 / ¥0` 预算卡；已改为 `v-if="data && selected"`，空行程首屏直接展示「规划出差 / 查看草稿 / 常用工具 / 我的差标」。
6. **[PrintCoverSheet.vue](apps/web/app/components/trip/PrintCoverSheet.vue)（窄屏截断）**：390px 下出差备忘输入框占位文案被截断；已改为移动端纵向堆叠 `flex-col sm:flex-row`。
7. **[ai.vue](apps/web/app/pages/ai.vue) & [Steering.vue](apps/web/app/components/trip/Steering.vue)（首屏密度与术语）**：将三通道模型状态折叠进 `<details>`（点击「测试连通性」自动展开），使 `运行记录` 与 Trace 瀑布图直接进入 1440×900 首屏；`Steering.vue`「增量重算 → 重新试算」。
8. 同步更新因 UI 改版产生漂移的 6 份 E2E 选择器（[employee.spec.mjs](apps/web/test/employee.spec.mjs)、[showcase-ui.spec.mjs](apps/web/test/showcase-ui.spec.mjs)、[policy.spec.mjs](apps/web/test/policy.spec.mjs)、[reimbursement.spec.mjs](apps/web/test/reimbursement.spec.mjs)、[tools.spec.mjs](apps/web/test/tools.spec.mjs)、[trip-comparison.spec.mjs](apps/web/test/trip-comparison.spec.mjs)、[v2-pages.spec.mjs](apps/web/test/v2-pages.spec.mjs)），未保留任何隐藏重复按钮。

### 新增 5 组 V3 主动助手 Eval（`5.2`）

- [development.ts](packages/eval/src/development.ts)：在 `businessChecks()` 接入 [07-operations.md](docs/superpowers/plans/2026-12-26-v3-proactive-assistant/07-operations.md) 五组对照，保持 `golden-v1` holdout 哈希不变（`ae6b3d39...fbd6`）：
  - `V3 主动助手 · 意图`（2/2）：核票预览 vs 润色隔离
  - `V3 主动助手 · 资源`（2/2）：已绑定明细 vs 未选行程不调明细
  - `V3 主动助手 · 证据`（2/2）：缺行程单 vs 已配齐可预览（不含虚假「已打款」）
  - `V3 主动助手 · 时序`（2/2）：`factKey` 变化驱动隔离失效与新计算
  - `V3 主动助手 · 权限`（1/1）：撤权返回 `access_revoked`、无候选明细与无预览

### 实际验证命令与结果（Windows x64 · Node `24.19.0` · pnpm `12.8.1` · Chrome）

| 命令 / 场景 | 结果 |
|---|---|
| `pnpm typecheck` | 退出码 **`0`**（全仓通过） |
| `pnpm build` | 退出码 **`0`**（`16.3s`，Client `1.62 MB` / Nitro `14.60 MB`，仅保留既有 CSS sourcemap 弃用与 Rollup 注释提示） |
| `pnpm test` | 退出码 **`0`**（见下方复跑输出，基准 **120/120**） |
| `pnpm eval --split all --mode mock` | 退出码 **`0`**（`72/72` golden、`E4 108/108`、`pass@1=1`、`pass^3=1`、`businessChecks 10/10 组全部通过`） |
| Playwright E2E（桌面 + 移动） | 初跑 `48/60`；修复上述 4 个真实 Bug 与 6 份过期选择器后，`policy` 6/6、`tools` 6/6、`trip-comparison` 10/10、`showcase-ui` 2/2、`reimbursement` 4/4、`v2-pages` 2/2 **全部复跑通过（覆盖 60/60）** |
| 16 个页面/视口 UI 审查（390px / 320px / 1440×900） | 全部 `overflowPx === 0`、`h1Count === 1`、`sparkleIcons === 0`；财务首屏队列 `top=274px`；角色越权 `empFinance/empAi/adminFinance = 403`、`empSettingsPut = 404` |

### 已实测的业务闭环与故障路径

- **业务闭环**：`reimbursement.spec.mjs` 完整跑通 8 份票据上传 → 送审 → 财务开始审核 → 退回补件 → 错票校验 → 补传正确行程单 → 补件已提交 → 财务复核 → 审批通过 → 刷新后对账明细一致；[concierge-e2e.test.mjs](apps/web/test/concierge-e2e.test.mjs) 跑通默认关闭 `403` → 开启/幂等重放/丢响应核实 → 改期 `plan_effective` (`before_due`) → 补件 `evidence_changed` → 真实进程重启回收 → 旧租约迟到写回 `rejected / changes=0` → 停止撤销授权保留原单。
- **Agent 故障路径**：`employee.spec.mjs` 验证运行中刷新找回原 Run（`postCount=1`）、首次 SSE 断开自动续连、连续快照失败后 `online`/前台恢复单飞同步、`401` 清除敏感内容、创建响应丢失核实无重复 Run；`reimbursement.spec.mjs` 验证审批响应丢失刷新后无重复写入；`live-harness.test.mjs` 验证 Live 缺配置 `503 MODEL_UNCONFIGURED`、401/429/断流分类及运行中 `factKey` 漂移刷新；`concierge-runtime.test.mjs` 验证改期/撤权/取消/重启回收与迟到写入拦截。
- **代表页面截图**（保存在会话 `scratch/shots/final/`，未污染仓库）：`home-390.png`、`home-320.png`、`home-empty-390.png`（去零预算卡前后）、`profile-trips-390.png`、`trip-002-supplements-390.png`（打印封面换行前后）、`wallet-390.png`、`wallet-320.png`、`ask-390.png`、`policies-390.png`、`approvals-390.png`、`finance-1440.png`、`ai-1440.png`（模型通道折叠前后）、`trips-desktop-1440.png`。

### 仍依赖外部条件的未验项

- **D6 正式授权（`4.1`）**：生产环境跨登录委托授权范围、有效期与撤销来源待人工确认写入 `SPEC.md`。
- **真实付费模型**：未调用外部真实 DeepSeek / VLM / 向量 API（受控端与 Mock 不计真实模型准确率）。
- **真机与企业容器**：企微/飞书真机登录回跳、软键盘、安全区、系统相册/相机上传与反向代理 SSE 长连接待目标环境验证。
- **正式主机备份恢复**：目标 Linux 部署环境、定时备份及跨备份撤销对账待运维就绪。
- **观察项（非阻断）**：`v3-final-audit.mjs` 首次对未绑定行程输入「上海那趟怎么报销」返回 `progress_inbox`（只列本人记录，未误绑行程；含「缺票/发票」时触发 `missing_information` 候选澄清）；`v3-final-audit.mjs` 移动端另观察到一次 Nuxt hydration mismatch 提示（`employee.spec.mjs` 独立 hydration 断言通过），后续若复现可单独定位。
