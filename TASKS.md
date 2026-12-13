# 行智 · TravelFlow · 开发切片与验收

从切片 0 开始。开发环境行程助手已切换为默认 `NUXT_TRIP_MODE=live`，缺失模型配置时明确返回 `MODEL_UNCONFIGURED`（确定性 Mock 桩仅限独立测试进程使用）。历史切片验收记录保留于下表。业务与接口以 [SPEC.md](SPEC.md) 为准，路由/交互以 [DESIGN.md](DESIGN.md) 为准，项目约束见 [AGENTS.md](AGENTS.md)。

## 0. 开工探针与锁版本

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

## 开发边界与后置项

MVP 发布以切片 0 的探针和切片 1、2、3A、3B、4、5、6 的实际验证记录为准。后置项包含账号体系扩展、多租户部署运维、真实支付与订改签、税务验真、正式政策发布流程、SQLite 向量原生扩展、独立观测服务、评测集扩充与更广泛实验。把模型配置、公司制度发生日口径和线上备份/数据留存作为真实租户接入前的核验项。

切片 0 的本机 Mock 验证允许进入切片 1。目标部署、Live 和企业容器门槛按第 0 节待验项逐个补齐。正式评测与端到端发布证据按切片 6 记录。
