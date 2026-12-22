# 行智 · TravelFlow · 工程规格

开发前决议 · 2026-12-05。实现顺序与技术门槛见 [TASKS.md](TASKS.md)，页面契约见 [DESIGN.md](DESIGN.md)，开发规则见 [AGENTS.md](AGENTS.md)。

## 1. 产品范围与角色

TravelFlow 是面向员工和财务的响应式企业差旅工作台，以企业微信、飞书容器内的中立 Web 应用为目标。差旅 Agent 是员工的新对话主入口 `/trips`，处理行动型任务；制度 RAG 在独立入口 `/ask` 解答制度、适用条件与引用。两者使用各自历史和会话类型，禁止跨类型续聊。行程列表和个人资料收在 `/profile?tab=trips`，旧 `/agent` 链接以 replace 方式兼容跳转到 `/trips`，不得再作为独立页面维护第二套对话。Agent 可调用同一只读政策查询服务。员工可在 PC、手机使用同一账号、行程和个人中心。财务与 AI 控制台以 PC 为主。

对话语义。手动发送、建议入口、引用追问、重试与改后重发共用一个提交入口；服务端先做结构化理解，再据此决定只读范围与可用工具，模型不自行声明权限、金额或审批角色。问候、办公写作与范围外话题不携带行程事实，也不强行追问行程；缺少行程时只问阻塞下一步的一个条件。新对话仅提供「问行程」「看预算」「查进度」三个直查入口，三者都走真实模型，先展示已读取的业务卡片，再给出说明。行程或审批仍处于待确认、待审状态时，追问创建受保护的子分支：原分支的头、待审动作、待办和可提交状态保持不变，子分支只读来源上下文，正式替换仍必须回到原分支显式发起。

同一问题同时涉及制度与费用时，回答先给出本轮授权的适用条款与覆盖范围，再用已绑定行程的预计费用、批准预算和剩余额度说明，二者来自同一次授权读取，不由模型补算。自然语言指代未绑定行程（如「深圳那趟」）时，服务端只从上一轮已返回给该员工的候选中精确匹配并恢复原问题，候选序号不当作资源 ID。员工要求替换当前待审申请时，先读取该动作冻结的载荷展示差异预览（当前待审方案、申请金额、返程日期、是否需财务批准、本次调整），确认后才撤回并按最新 head 重新试算；金额一律以重算结果为准。业务正文只投影服务端已核验的事实槽与模型选定的解释枚举，未识别重点时回退到核验摘要。

**规划草稿箱。** 尚未确定的出行规划不绑定正式行程；对话中的 `plan_outline` 需由员工「存为规划草稿」手工保存后才进入个人草稿箱 `/profile?tab=trips&section=plans`。草稿按租户与员工隔离、使用独立业务版本；首次保存为手工，之后 800ms 合并自动保存且同草稿单飞写入，版本冲突返回 409 由员工选择重载、另存副本或复制内容。复制重建条目与清单 ID 并清空勾选、过期制度引用与预订标记；回收站可在原状态恢复。导出先生成授权后的只读预览并记录哈希，再按相同版本与哈希生成 PDF、DOCX 或 ICS；规划草稿与导出不对正式行程、预算、报销或审批产生写入。

**工具中心与个人记录。** `/tools` 是员工独立工具入口：桌面侧栏可进入，手机底栏保持首页、差旅、制度、我的四项，首页、输入区「＋」与个人中心也提供入口。工具按行前、途中、报销分组并支持搜索、当前行程、收藏与最近使用；简单复制、计数与打开工具不调用模型，提问与三个直查入口仍走真实模型。个人核对、消费速记与备注属于本人工具记录，按租户、员工和本人行程隔离，带独立版本与幂等写入；它们绝不进入正式账本、预算、报销预检、审批或共享检索索引。收藏与最近使用只保存本人对工具、行程或草稿的合法引用，目标被撤销授权后从列表过滤；统一搜索在服务端按授权范围检索工具、本人行程、本人会话、制度与本人草稿，查询词不写入日志。

| 角色或能力 | MVP 允许操作 |
|---|---|
| 员工 | 访问本人行程、会话、附件和报销，创建自有草稿，确认提交本人变更或报销，补件。制度问答默认本人职级与部门 |
| 财务稽核员 | 查看授权项目的单据和证据、领取待审单、退单、复核、批准财务权限内的例外。同行人及历史单查重仅返回授权范围内的必要信息 |
| AI 工程管理员 | 角色允许进入控制台，具体操作分配 `trace.read`、`eval.read`、`eval.run`、`sandbox.read`、`sandbox.run`。可组合授权。该角色本身无财务写入权限或原始凭证访问权 |

路由、API、工具、SSE、文件读取和 Trace 产物独立鉴权。授权主体由服务器会话构造，包含 `tenantId`、`actorId`、能力和资源范围。演示账号映射固定在种子，生产环境默认禁用种子身份入口。办公容器授权只接收后端校验的身份映射。容器未通过验证时提供有明确标识的本地演示入口。

**MVP 闭环。** 行前查差标与预算试算；行中延期连锁分析、Steering、方案分支与变更申请；行后上传凭证、时间线重建、预检、提单、三栏稽核、补件复核；政策历史查询与 V3/V4 沙盒；Trace 与四组 Eval。机票、火车、酒店、打车、餐补/招待是五个展示类目，餐补与招待在规则中分子类。金额/预算池、事前批准与事后核销、历史与同行人查重基于小型种子规则，特批走同一个待审机制。真实预订、改签、打款、税务验真、组织 CRUD、多级会签和正式政策发布位于本轮后置范围。

**报销六态。** `draft` 草稿 → `submitted` 已提交 → `in_review` 审核中 → `approved` 已通过；审核中也可到 `returned` 待补件 → `resubmitted` 已补件 → `in_review`。退回须有理由及待补件项。草稿与待补件只允本人编辑；复核读取重提交的新快照及旧记录。财务领取、提交、退回、补件提交、通过均以命令和版本校验落库。即使发票识图成功，审核也依赖证据完整性、规则与财务决策。

## 2. 行程、方案与正式写入

### 2.1 持久化身份与一致性

SQLite 保留业务行程、月度预算池、变更申请、凭证和报销，以及以下运行对象。表名由实现按对象确定，键与约束为契约。

| 对象 | 所有权及关键约束 |
|---|---|
| `Session` / `Branch` / `SessionNode` | `tenantId`、归属用户、`kind: travel \| policy`。分支保存 `parentBranchId`、`forkNodeId`、头节点及当前草稿指针；节点存用户消息、已清洗助手消息、工具结果引用与检查点。分叉继承锚点之前历史及锚点处草稿，后续追加独立。制度会话 MVP 保持线性 |
| `Run` | 固定 session、branch、模式与授权范围；递增 `revision`，每分支最多一个活跃 Run。`running → waiting_approval / succeeded / failed / cancelled / interrupted`。`waiting_approval` 已释放 Pi 实例，结案后经检查点在原 Run 记结果并终止，需要后续推理时显式创建关联 Run |
| `ScenarioDraft` | 不可变 `{id, branchId, parentDraftId?, baseTripVersion, revision, constraints, policySnapshotId, businessSnapshotId}`。在新分支创建自己的草稿副本并保存来处。新增约束生成新草稿，分支头 CAS 指向它 |
| `CalculationSnapshot` | 不可变 `{id, draftId, revision, ruleEngineVersion, inputHash, nodeOutputs, totals, evidenceIds}`。仅可读取本分支当前草稿的最新可用结果用于正式提案。跨分支比较只读。复用未受影响节点时须匹配输入及规则版本，并物化新快照 |
| `PendingAction` / `AuditEntry` | 绑定 `{tenantId, runId?, branchId?, revision?, draftId?, calculationId?, payloadHash, targetId, targetVersion, requiredCapability, expiresAt}` 和不可变命令载荷；审批决策、状态和审计分开保存。人工表单发起的正式业务写入也使用同一命令入口，可在一次请求创建和解决已显式确认的提案 |

每次计算固定业务数据与政策快照。正式业务实体独立拥有 `version`，当前草稿与计算快照不构成正式更新。使用整数分与显式日期；CNY 样例默认 `Asia/Shanghai`，排序保存 UTC 时间，有业务日期语义的值使用 `YYYY-MM-DD` 本地日。数据库开启外键与 WAL，事务内校验版本和唯一键，使用有界锁等待；只有本地持久盘单实例部署形态。

### 2.2 固定依赖与 Steering

行程变更的领域逻辑采用固定依赖表和固定次序的函数调用。`invalidateTripResults(changedFields)` 返回直接受影响节点及传递影响集合。`calculateTripChange(draft, previous?)` 按下表顺序重算失效节点，充分匹配输入摘要的节点可复用。领域函数可脱离模型测试。

| 节点 | 读取输入 |
|---|---|
| `schedule` | 行程基线、会议与起止日期、返程限制 |
| `transport` | `schedule`、原机票/火车订单、保留机票约束、改退费用输入 |
| `hotel` | `schedule`、原住宿、协议酒店价格、入住退房日期 |
| `incidentals` | `schedule`、原行程杂费 `incidentalsFen`、每日新增杂费 `extraIncidentalsDayFen` |
| `policy` | `schedule`、`transport`、`hotel`、`incidentals`、人员与政策快照 |
| `budget` | `transport`、`hotel`、`incidentals`、`policy`、批准预算及项目月度余额 |

只改酒店价时重算 `hotel → policy → budget`。改会议日期时从 `schedule` 传播。先验证新约束并在事务内推进 `revision`、新建草稿、标记旧提案失效，之后触发增量计算。无法解析的自然语言先请求澄清。活跃 Pi 实例可在已验证的安全点接收 Steering；写入结果、推送业务卡片及生成审批前都比对当前版本，延迟到达的旧结果只保留脱敏诊断。取消使用信号与版本保护；长调用的底层中断是尽力而为。比较所有费用分项、政策条件和超预算额，将方案选择与提交确认拆开。

### 2.3 HITL、幂等与恢复

1. Agent 或表单提交提议，服务校验身份、规则、证据、对象版本并持久化 `pending`，返回待审动作与明确的效果摘要。等待阶段释放执行资源。员工确认提交变更时创建申请；超预算变更另需财务批准，批准前保持正式行程，批准事务按绑定提案更新行程和预算占用。
2. 支持 `approve`、`reject`。修改创建新提案，旧提案进入 `stale`。从 `pending` 终止为 `applied`、`rejected`、`stale` 或 `expired`。在事务内重新检查操作者能力、资源归属、审批角色、有效期、固定载荷摘要、各业务版本及待审状态；必要时同步校验预算池可用余额。任一输入失效返回 `409` 或 `410`，给出重新计算入口。
3. 对相同租户、操作者、命令与幂等键，绑定规范化请求摘要并返回原结果。复用键提交不同载荷返回 `409`。同一 `actionId` 通过状态条件更新或唯一效果记录至多生效一次，包括使用不同键的并发确认。状态、正式写入、预算占用、审计、对应的 Run 事件及命令回执在同一 SQLite 事务提交。回滚后可安全重试；在事务外按结果唤醒事件订阅者。MVP 的正式副作用限于本地数据库。待审批时，只读查询不触发替换。员工明确同意重新试算后，新 Run 须同时满足整句改期指令、replaceActionId 匹配本人分支当前待审动作、头版本和修订一致且未过期，校验通过后才可替换，在同一事务使被替换的提案失效并解除旧 Run 的等待状态；已实际生效的审批保留，后续变更从最新业务版本开始。
4. 重启后未完结的 `running` 标为 `interrupted`，用户可用已保存检查点显式重试，新 Run 关联旧 Run。`waiting_approval` 和结果正本从 SQLite 恢复，无需恢复内存 Promise。重试前先读取审批记录和幂等回执，避免提交重复。

D5 确认前仅将用户当轮明示的最晚抵达时间和是否保留酒店用于本次决策。零点和允许换酒店均是有效值。跨行程、跨会话读取只在隔离夹具验证，不从批复、凭证或摘要提取偏好。首页从本人最新状态推导提醒，业务 ID、类型和版本共同去重。

## 3. Pi Harness、证据与运行模式

Pi 只承担模型通道、工具循环及原生事件/运行控制；Coding Agent 的会话管理可作参考。TravelFlow 拥有权限、预算、确定性工具、证据账本、SQLite Session Tree、停机恢复、HITL 和 AppEvent。SDK 接口与 provider 能力以 TASKS-0 的锁定版探针为准。MVP 用默认串行工具和有界模型调用；工具网关设参数校验、授权、超时、退出条件。仅对明确可重试的只读调用有界重试，校验、权限及业务冲突不重试。

Skill Registry 保存 ID、版本、摘要、适用场景和工具说明。差旅 Live 自由发言先用无业务工具的模型调用生成严格的任务计划；格式不符可纠正一次。计划只能缩小工具范围。显式直查入口、结构化 Steering 和已确认的替换命令由服务端选定受限路径。上下文保留近期完整问答和所选引用，超长稿件显式标明中段省略。Skill 不存制度金额。对照组预注入全部已授权 Skill。证据账本追加记录 `{evidenceId, type, sourceId, sourceVersion, anchorOrField, contentHash, accessScope}` 及其与草稿、快照、人工确认的关联。证据 ID、约束、确认与政策版本从业务正本经服务端白名单重新注入。首轮选行程按已绑定对象、本人唯一行程或本人明确指代校验。切换已绑定行程时在用户确认后另建会话。

| 模式 | 含义 |
|---|---|
| `mock` | 仅用于测试进程与离线回归的确定性 stub 与合成数据，不作为开发环境自动回退模式 |
| `replay` | 按只读脱敏记录重新投影持久事件，在回放 UI 禁用用户提交以及外部调用。保留原记录的模式和时间，当前操作仍显示回放 |
| `live` | 开发与运行默认模式，实际调用已验证的文本、VLM、Embedding 或 Rerank API，业务数据仍可为演示种子。UI 单独显示业务环境，运行模式和数据来源不能互相替代 |

同时记录具体 provider、模型标识、配置与失败/降级能力；行程运行前校验配置，缺失凭据返回 `MODEL_UNCONFIGURED` 且不创建伪成功 Run，401、429、超时、断流与输出校验失败分别保留明确错误码。Live 检索缺失某一路可按覆盖规则降级，失败的 VLM 进入人工录入或重试。禁止将 Mock 数据或回放成功计入 Live 指标。

**助手内的只读决策。** 问行程、看预算、查进度走正式会话和 Run，复用员工授权读模型。显式打开的行程决策和住宿计算器为临时工具。POST /api/trips/:id/decision 使用授权行程的费用基线。携带 context 时检查分支最新 Run、revision、行程版本与项目余额，原样比较使用冻结的 A/B，修改日期或单价按原六节点试算。目标预算不更改批准额。每晚同价上限为目标扣除基线、改签和新增杂费后除以新增晚数，向下取整到分。缺少时刻或制度依据不得推定可行。POST /api/demo/decision 只使用合成样本，不接收业务快照或报价，不生成申请标识。候选排序仅作建议。

## 4. 政策 Rule DSL、RAG 和时间版本

**政策正本。** 预置 18 份制度 Markdown 与人工核对的结构化规则，覆盖职级×城市矩阵、新旧版本和部门特则。矩阵同时保存原文、按行或单元格展开的检索文本与可执行规则，稳定锚点按版本标识。`PolicySnapshot` 不可变，绑定 `{docVersionIds, ruleSetId, indexRevision, contentHash}`。版本记录含 `policyFamilyId`、`versionId`、`publishedAt`、有效期 `[effectiveFrom,effectiveTo)`、部门/人员范围及可见性。索引和规则从同一快照读取。

**时间口径。** 无明确日期的现行问答用当前业务日，有明确场景日的按问题日。历史审核按费用发生日解析，住宿按每晚服务日，跨生效点逐晚计算；提前订票的种子默认按运输服务日。需确认的制度例外以规则配置为准。提交冻结每条费用的适用快照、证据与计算结果。复核读取该历史口径，新提交时若事实修订则重新生成快照并留链。沙盒显式为同一冻结样本分别应用基线与候选版本，允许反事实版本指定并显示标识。

**Rule DSL。** 使用结构化 JSON 数据，允许领域字段 `category, subcategory, level, cityTier, departmentId, serviceDate, exceptionCode`，操作符 `eq`、`in`、`dateRange`；效果为 `capFen`、`allow`、`deny`、`requiresApproval`，限定业务类别及计量单位。按适用范围与时效筛选，同一决策槽按显式 `priority` 选取唯一规则，部门特则通过人工分配更高优先级覆盖同槽。并存的不同槽独立计算。同槽同优先级不等价返回冲突，字段缺失返回待补，未找到可执行规则不计算。规则效果与版本化锚点相连。限额、天数、舍入、预算差由代码测试；搜索重排不改变规则优先级。

**Adaptive RAG。** 先解析意图、人员、地点与时点，缺关键条件则澄清。结构化单跳优先按规则查表后返回证据；普通问答走检索。复杂问题至多拆 3 个受约束子问，事实依赖以显式函数顺序处理。先按身份、适用范围及快照过滤，再执行 SQLite FTS5/BM25 与真实 Embedding 余弦候选，取各路 Top 20，以 RRF 合并后最多 20 个候选发真实 Rerank，并取 Top 5 验证覆盖。中文索引用固定分词方案处理两字词，必要时在已过滤集合内做字面补查。模型只收到授权、脱敏的文本；索引写入记录 embedding 模型及维度，变更触发新索引版本。

**证据覆盖。** `supported` 给结论与逐项版本化锚点；`partial` 对缺口执行至多一轮企业语料补检，仍不足时只答已支持部分；`conflicted` 交给规则解析或标记需人工；`unsupported` 拒给确定答案。金额、合规判定和来源必须可追溯为已应用规则或准确的条款文本。引用完整性和支持性分开检查。RAG 无业务写入工具。

**知识文档。** 员工可将有权使用的文本型 PDF、DOCX、UTF-8 Markdown/TXT 导入本人文档库。服务端保留原件和内容指纹，按页、段落或标题与行号切分，在同一个 SQLite 事务写入 FTS5。相同文件在同一账号下按内容幂等。上传、检索和下载均检查租户与员工身份，原件由授权接口提供。检索返回正文片段及定位，未命中显示缺少依据。文档库与企业政策快照的命名空间独立，知识文档的索引写入只有原件和检索索引两类效果。

## 5. 多源凭证与政策沙盒

**只读对账。** 原计划取本人行程首版冻结基线，未留存时为空。批准列仅采用已生效变更的计算引用和载荷，逐版校验版本与总额连续性，待批、断链或歧义不补猜。实际金额按已确认费用事件汇总，文件数不参与计算。预检可报沿用 eligibleFen。未确认、冲突和未处理孤件存在时只显示已核对部分。交通和住宿仅按类别汇总，打车与餐费暂列未分配。财务使用送审快照，不能用最新行程覆盖历史。

**补件提示。** 对原快照中唯一缺失相应类型的事件，按事件、订单号、材料类型、有效识别或订正、冲突与费用确认状态比对。无法唯一确定时提示人工核对。员工预览来自当前授权预检，财务只核对提交版本。该提示不新增命令前置条件，不改变可报金额和复核权限。

**凭证流水线。** 附件上传生成 `Attachment`，每文件有内容摘要及存储引用；兼容图片、PDF 和文本输入，MVP 对 PDF 采用受限的文本抽取，有图无文本可提交图片页。真实 VLM 用于合规的发票图像字段抽取。产出 `ExtractedFact`（来源、页/区域、日期、金额分、类型、订单号、置信标记）；同一文件重试保留审计并避免重复计费项。程序根据订单号、日期、金额、线路和类型产生 `CandidateLink`，按多证据对一事件建候选关系。原始抽取与人工订正保留分别的来源。匹配强证据无歧义时可预选，重复、矛盾、同名同额、缺项和孤件要求人工处理。只有已确认的费用项且关键证据齐备才能进入可提交的快照；同一支付/发票不得重复计入。区分字段抽取、形式校验和模拟验真结果。

**对话凭证。** 上传前确认属于本人的目标行程，批次和重试使用限定对象的幂等命令。对话入口使用本地提取和人工核对，D4 外发范围确认前继续按既有受控通道做合成票面 VLM 验证。员工可在报销面板核对、订正、保存草稿和准备固定确认单。对话可保存凭证引用卡，记录授权后的 ID、证据版本和计数，打开时重新读取。图片、原票文字、文件名和票面编号不进入消息。待审和已通过的报销面板按当前状态限制操作。

**政策沙盒。** 控制台输入有界自然语言修改，Agent 只生成白名单 JSON Patch 提议。MVP 只执行已有住宿限额规则 `capFen` 的替换（按 rule ID 定位），服务端校验范围、冲突与基线版本，显示差异并确认后保存独立草案。V3 与 V4 使用同一批冻结历史样本，由相同 Rule DSL 逐条计算；模型最多参与提议与汇总解释，不参与样本执行。输出新增超标数、新旧超标率、理论可报额度差和逐条证据。统计口径为 `actualFen > capFen` 算超标，`min(actualFen, capFen)` 是理论可报额。沙盒草案、索引与结果按权限隔离，正式规则和历史业务快照保持原值。

**冻结样本对比。** 按租户读取同一草案及其冻结样本，核对样本集版本、来源、输入、规则与结果哈希。逐笔按 sampleId 对齐，不允许用重复行填补缺样。只对当前筛选结果汇总服务端逐笔理论可报额。原来超标且新规则下不超标计为解除，等于上限计为合规。不得将差额外推为年度节省或审批次数。

## 6. API、事件与 Trace

URL 是 MVP 对接面。除上传格式和事件流外使用 JSON。API 错误为 `{code, message, retryable, requestId}`，未登录 `401`，缺能力 `403`，跨租户或不可见对象 `404`，版本或幂等冲突 `409`，过期审批 `410`，不合法业务输入 `422`。所有写命令接受 `Idempotency-Key`，有关联资源时同时提交期望版本。

| 接口 | 输入与结果 |
|---|---|
| `GET /api/auth/demo`；`POST /api/auth/demo`；`POST /api/auth/logout` | 演示开关授权的账号列表，登录接收 `accountId` 并建立服务端 Cookie 会话，退出撤销会话。默认关闭演示登录 |
| `GET /api/me`；`PATCH /api/me/preferences`；`GET /api/me/allowances` | 当前身份和授权的个人差标入口；更新本人非业务偏好；按职级、部门与业务日实时解析个人适用差标矩阵 |
| `GET /api/me/progress` | 按本人聚合报销、补件、待确认与试算。可按 `tripId` 和 `cursor` 读取，返回待我处理、等待处理与近期三组。通过表示审批结果 |
| `GET/POST /api/me/trip-items`；`PATCH /api/me/trip-items/:id` | 本人工具记录（核对项/备注/个人消费）。列表按 `tripId`、`kind` 与游标分页；创建区分核对项去重与幂等键；更新以 `expectedVersion` 校验 `check/correct/withdraw`。个人记录不进入正式账本、报销或审批 |
| `GET/PATCH /api/me/shortcuts` | 读取本人收藏与最近使用，或按 `resourceType,resourceId,action` 幂等置顶、取消与记录打开；目标须在本人授权范围内，失效引用自动过滤 |
| `POST /api/me/search` | 统一搜索：`query` 与 `kinds` 限定工具、本人行程、本人会话、制度与本人规划草稿，返回稳定游标与站内链接，查询词经请求体传递 |
| `GET /api/home` | 授权员工的当前行程、全量差旅摘要、项目预算池分布、动态待办、核心预算指标、个人差标速览与近期会话投影 |
| `GET/POST /api/demo/showcase` | 演示模式下查询、幂等加载或重置全场景演示剧本（4 差旅、3 预算池、待补件与已归档报销、待审变更与双轮 Eval 基线），不影响默认洁净测试库 |
| `POST /api/sessions`；`GET /api/sessions`；`GET /api/sessions/:id` | 创建 `kind` 固定的会话或按类型列出可见会话。差旅会话可指定本人 `tripId`。详情可用 `branch` 选择分支，返回该分支的头、检查点、可见分支列表和近期 Run 历史。制度会话保持线性 |
| `POST /api/sessions/search`；`PATCH /api/sessions/:id/display` | 按自身会话标题和本人消息搜索，搜索词用请求体传递。标题和置顶使用独立展示版本；历史分页用 `before`。编辑、重答与重试新建关联 Run |
| `POST /api/sessions/receipts` | 将同一行程的本人凭证引用添加到授权会话。仅生成只读 `receipt_review`，采用当前证据版本；受保护来源沿用追问分支 |
| `POST /api/sessions/:id/branches` | `sourceBranchId, forkNodeId, expectedHeadId`，从已有检查点生成新分支。切换只改界面视角 |
| `POST /api/sessions/:id/consultations` | 待确认试算或待审变更上的受保护追问：`sourceBranchId, sourceRunId, expectedRevision, expectedHeadId, input, expectedFollowupHeadId`。服务端校验来源分支、Run 与版本，在子分支创建关联 Run，不复制试算或检查点，不改来源分支的头与待审动作；同一来源版本幂等复用子分支 |
| `POST /api/runs` | `sessionId, branchId, input, expectedHeadId`，可选 `quick?`、`quote?`、`continueFrom?`、`variantOf?` 等轮次提示。制度问答提交 `kind: policy`，省略时使用差旅会话；制度入口拒绝差旅专用参数。服务端核对会话类型，确定能力和模式，返回 `{runId, snapshotUrl, eventsUrl}` |
| `GET /api/runs/:id/snapshot`；`GET /api/runs/:id/events`；`GET /api/runs/:id/trajectory` | 返回授权后的消息、卡片、审批投影与 `lastSeq`，按 `Last-Event-ID` 或首次查询 `after` 恢复 SSE；`trajectory` 返回员工可见的脱敏执行轨迹、检索漏斗与重算节点 |
| `GET /api/runs/:id/calculations/:calculationId` | 读取该 Run 内冻结的试算日期、费用分项、预算与制度证据，服从 Run 和行程的访问范围 |
| `POST /api/runs/:id/steering`；`POST /api/runs/:id/cancel` | 两者均需 `expectedRevision`。Steering 提交经过校验的酒店报价、会议日期或返程机票意图，取消作用于当前运行版本。响应当前 revision 和状态 |
| `POST /api/actions`；`POST /api/actions/:id/resolve` | 差旅变更创建请求含 `kind: trip.change, runId, expectedRevision, calculationId, reason, forceMajeure`。报销动作传 `kind, caseId, expectedVersion`；退回附理由和待补件项，补件提交附 `expectedEvidenceVersion`。解决请求传 `decision, payloadHash`，执行固定载荷并返回回执 |
| `GET /api/trips`；`GET /api/trips/:id`；`GET /api/trips/:id/overview`；`GET /api/trips/:id/updates`；`GET /api/finance/overview`；`GET /api/finance/cases`；`GET /api/finance/cases/:id` | 本人列表（含报销与待审状态摘要）及详情（保持正式实体投影）、行程完整账本/差标/试算摘要概览、外部出行动态只读投影（天气/航班/铁路状态隔离、缓存与无配置明确标识），或财务授权范围内的项目池监控、队列和案件证据。筛选与分页参数经共享校验 |
| `GET /api/finance/reimbursements`；`GET /api/finance/cases/:id/attachments/:attachmentId`；`GET /api/finance/cases/:id/policy` | 项目授权内的报销队列（可按 `status` 筛选），以及已提交冻结快照包含的原件和制度条款。条款查询须提供被引用的 `version, anchor` |
| `GET/POST /api/trips/:id/attachments`；`GET /api/trips/:id/attachments/:attachmentId`；`POST /api/trips/:id/attachments/:attachmentId/retry` | 本人列表和 multipart 批量上传（重复文件按内容归并）、授权下载、使用 `expectedAttempt` 重试识别。上传字段为 `files` |
| `GET/POST /api/knowledge`；`GET /api/knowledge/:id` | 本人文档列表、正文检索、multipart 单文件导入及原件下载。上传字段 `file` 和可选 `sourceUrl`。单文件至多 8 MiB，PDF 至多 160 页。无文字 PDF 提示先做 OCR |
| `GET /api/trips/:id/receipt-precheck`；`PATCH /api/trips/:id/evidence-links`；`POST /api/trips/:id/reimbursements` | 预检返回时间线、待处理项、确认金额、规则和版本。草稿或待补件中的确认和订正须带 `expectedVersion`；历史保留原字段和人工值。冻结确认后的凭证集合并创建报销草稿。行程变更与报销/稽核状态命令由上述待审动作提交 |
| `GET/POST /api/plans`；`GET/PATCH /api/plans/:id`；`POST /api/plans/:id/preview`；`POST /api/plans/:id/export` | 本人规划草稿箱：按 `trash,cursor,limit` 分页；新建或按 `copyOf,expectedVersion` 复制；`PATCH` 以 `expectedVersion` 保存 `body`、改名或移入回收站/恢复；`preview` 返回授权后的脱敏 `PlanExportView`、`previewHash` 与 ICS 生效/跳过计数；`export` 复验版本与哈希后返回 PDF、DOCX 或 ICS，哈希失效返回 409 `EXPORT_STALE` |
| `GET /api/policies`；`GET /api/policies/:versionId`；`GET /api/policies/matrix`；`POST /api/policies/simulate` | 按权限读取政策版本、原文、全公司二维差标矩阵及 V2→V3 差额，并支持调用 Rule DSL 对多日跨年住宿及五类目费用执行只读实时试算 |
| `GET /api/ai/access`；`GET /api/ai/models`；`POST /api/ai/models/probe`；`GET /api/ai/trace`；`GET /api/ai/trace/:id` | 读取当前控制台能力、三通道模型就绪状态（绝不泄露凭据或密钥）、服务端通道连通性延迟自检，以及同租户已脱敏的运行列表、执行参数摘要和时序详情。差旅原会话由员工身份和分支资源权限另行校验 |
| `GET /api/ai/trace/sessions`；`GET /api/ai/trace/sessions/:id/turns` | 同租户 `trace.read` 会话和轮次的游标分页。关联追问并入根会话，独立凭证识别按附件分组并标识尝试 |
| `/api/ai/eval` | 分开校验 `eval.read` 和 `eval.run`。固定实验执行、结果和报告按切片 6 接入，用例包含脱敏后的测试输入摘要与判定依据 |
| `GET /api/ai/sandbox`、`GET /api/ai/sandbox/drafts/:id`、`GET /api/ai/sandbox/runs/:id` | 按 `sandbox.read` 读取样本版本（支持 `lodging-replay-v1` 与关联库内只读行程的 `enterprise-mix-v1`）、同租户草案和回放结果 |
| `POST /api/ai/sandbox/proposals`、`POST /api/ai/sandbox/drafts`、`POST /api/ai/sandbox/runs` | 按 `sandbox.run` 校验。预览支持修改说明或结构化参数，返回基线和提案哈希，确认写入独立草案，回放提交草案 ID 与期望草案哈希 |

**首页待办。** 按登录员工和租户读取退回报销、分支最新 Run、有效审批与对应修订的试算。补件以报销单为单位，财务跟踪以变更单为单位。终态申请不重新显示为原试算。近期会话的展示条数不限制待办。每项可携带 `audience`（mine 或 waiting）及 `sourceVersion`。pendingCount 仅计本人待处理项。日期展示按上海业务日选取当天、下一段或最近行程，不扩展业务状态。

**对话顺序。** 快照与两类历史可带 `parts`，每项引用 kind、id、revision。正文和卡片仍分别保存在 messages、blocks。首次出现确定位置，同 ID 完成消息或更新卡片时原位替换。旧快照先按消息再按卡片读取。修订只保留完整消息，分支复制重映射消息引用并剔除未复制块。问候、办公和其他无业务事实且禁用工具的公开回复接收 Pi 的真实正文片段，服务端按安全边界投影后持久化。工具阶段、意图解析和私有推理不进入公开流。业务结论以授权快照和已证明规则组织，卡片可先于回复持久化。旧客户端升级到兼容读端后方可读取新快照。

**SSE。** 事件最小信封 `{ schemaVersion: 1, type, runId, sessionId, branchId, revision, seq, at, payload }`。`seq` 每 Run 单调连续，SSE `id` 直接使用 `seq`。快照读取和 `lastSeq` 取同一事务水位，事件在发送前持久化。订阅端按游标从库继续读取，并用通知唤醒后再次依据游标查询，心跳用注释且不占序号。游标过旧发送无序号 `stream.reset` 并结束连接，客户端取新快照。客户端丢弃重复 seq、缺序时重新同步；对版本陈旧的事件只消费游标，绝不让旧卡片覆盖新 revision。事务内写入运行状态和对应事件。跨会话切换关闭旧订阅并核对身份元组。用短间隔合并文本增量，终态以已持久化的完整消息为准。

| 事件族 | v1 必须支持 |
|---|---|
| Run 与消息 | `run.started`、`run.status`（含终态和等待审批）、`message.delta`、`message.completed` |
| 业务与工具 | `tool.status`、`retrieval.stage`、`ui.block.upsert`、`approval.requested`、`approval.resolved`、`steering.accepted`、`revision.changed` |

**Trace。** 用 runId 贯穿 span 与事件。每个 span 存 `{spanId,parentSpanId?,runId,branchId,revision,kind,startAt,endAt?,status,errorCode?,artifactRefs,usage?}`；调用级节点另带 `attempt,firstPublicAt,inputTokens,outputTokens,totalTokens,cacheReadTokens,cacheWriteTokens`，缺失标为未采集而不是 0。差旅视图按运行推进显示瀑布与重试；RAG 展示过滤、词法/向量、融合、重排、证据检查与补检的候选变化。上下文 Token 卡显示 Skill、聊天压缩前后、证据和工具定义的分项估算及 provider 实测值，缺失标为不可用。会话树放在员工工作台，Trace 只保留分支引用及授权后的导航。工程端详情只读脱敏投影与经过权限校验的产物引用。

**调用级观测。** 意图解析、Pi 回复、实时向量与重排以及视觉识别的外部调用单独成节点。首个提供方响应与首段已公开正文分别计时。工具调用优先挂到发起它的 Pi 节点，按 revision 与 `toolCallId` 去重。白名单投影保留通过 schema 的有限结构化条件、结果和错误类别。提示词、请求头、Cookie、凭证、原始响应、私有推理和自由文本堆栈不得入库。终态不接受迟到的运行更新，重启标记中断。用量按唯一调用取提供方实测，缓存单列。生产新字段、留存和删除范围仍受 D7 约束。

**站内结果通知。** `GET /api/home` 的 notices 仅向当前员工返回本人行程变更批准、拒绝和当前报销单批准结果，按时间倒序最多 5 条，不增加待办计数。退回补件沿用原待办。通知是业务状态的只读投影，不代表外部送达、用户已读或已付款。D6 确认前不创建正式投递表、订阅和后台任务。

## 7. Eval 契约

使用 Promptfoo 执行本地评测，项目维护 JS/TS 自定义 Grader、隔离夹具和结果归一化。首版目标定为 **72 条人工核验金标**，12 行程/纠偏分支、12 凭证与稽核、24 制度 RAG、12 规则/沙盒、12 权限/恢复/业务写入。默认 52 条开发回归、20 条冻结留出，按场景家族分组避免近似样本跨集合。样例均包含 `caseId, datasetVersion, fixtureId, input, expected, requiredEvidenceIds, allowedEffects, forbiddenEffects, graderIds`。20 条沙盒业务样本是单独夹具，与留出集用途不同。

| 实验 | 对照范围与必报指标 |
|---|---|
| E1 Skill 全量 vs 按需 | 同模型、工具权限、案例、计算与预算。报输入 Token、任务成功率、P50/P95 端到端延时、加载失败数 |
| E2 模型口算 vs 规则引擎 | 两组接收相同冻结输入和适用范围，口算组只能在隔离 Eval 执行。报金额精确率、绝对分差、合规判定准确率 |
| E3 纯向量 vs 完整 RAG | 共用强制权限/时间过滤、模型、语料和输入。完整路径开启 Hybrid/RRF、Rerank 和证据补检。对可走检索的成对样本固定路由，报 `Recall@5`、MRR、引用支持正确率、拒答 P/R/F1、延迟。其他路径可单列诊断 |
| E4 重复运行稳定性 | 固定同一已锁定配置，每案独立跑三次、禁复用模型响应缓存，`pass@1 = 首次通过用例数 / 用例数`，`pass^3 = 三次全部通过用例数 / 用例数`。另报每次尝试成功率及失败类别。E4 是重复测量 |

同一实验固定 Git 与依赖锁、数据集及划分、随机种子（如 provider 支持）、模型/温度、预算、Skill/Prompt/策略、制度/索引快照与 Grader 版本。成对记录每案结果和样本数分母。预先固定外部超时的处理，报有效覆盖、外部依赖失败及原始分母；未完成或降级的用例单独入账，禁止选择性删除失败。每案从独立 SQLite/证据副本执行。以确定性 Grader 校验结果状态、金额、返回引用及锚点对事实的支持、关键轨迹约束、副作用、权限和隔离；LLM Judge 仅评表达等主观项，不覆盖确定性失败。保留运行选择、trial 编号、耗时、Token 来源、错误类别、脱敏轨迹和结果，支持失败定位与 Replay。报告不得使用未测量的代码降幅、效果、时延或成本作为承诺。

### 当前评测与回放边界（2026-12-13）

只读回放沿用 trace.read，每个对照 Run 单独授权。回放不启动工具或写入命令。合成复现只接受匹配的夹具、输入摘要、规则版本、期望和副作用白名单。D7 确认前不导入真实失败记录。

主运行和 E4 重复记录分别保留。缺少断言按未通过处理，单独运行 E4 要求同案三轮全对。固定分母与 Live 有效覆盖分列，后者只计未降级、带供应商用量和断言的实际调用。本地协议桩、估算、合成口算偏移均不能证明在线效果。开发夹具不修改金标分母。未建立真实配对时不输出在线对照结论。

## 8. 安全与业务数据

服务端秘密、租户销权与资源授权均走可信配置。前端权限和工具可见性便利操作，执行侧重复校验。模型不获得通用 SQL、Shell、任意网络或文件访问；模型文本、凭证与制度内容只当数据。上传限制 MIME/魔数、数量与体积，仅用服务端随机名称，限制解析页数并校验私有存储路径，访问文件要授权。外部模型调用发送最小必要数据，测试含脱敏凭证，控制台只能看脱敏投影，不保留私有推理。会话 Cookie `HttpOnly`，线上 `Secure`，写请求实施 CSRF/Origin 校验；SSE 保持同源并在重连或权限变化时重新授权。使用参数化 SQL，非可信 FTS 输入走转义/分词。日志、回放与评测避免泄露原始文本和凭证。真实组织接入前确定访问审批、数据保留、删除、备份与提供方数据处理要求。

### 跨端统一种子

| 场景 | 固定叙事与预期值 |
|---|---|
| 企业及人物 | 澜序科技；陈宇，企业解决方案部 P5；`TRIP-001` 华南客户交付，上海 → 深圳，原定 2026-12-01 至 12-03 |
| 行中 | 12-02 会议延期两天，A 方案估算 ¥3,800，对比原 ¥2,500 增 ¥1,300，批准预算 ¥3,000，超 ¥800。可复算明细为原机票 ¥1,200、酒店 ¥900、杂费 ¥400，延期增机票改签 ¥350、酒店 ¥900、杂费 ¥50。B 方案使用 ¥280/晚的协议酒店，仅将新增两晚 ¥900 改为 ¥560，合计 ¥3,460，超 ¥460。若员工要求保留机票但日期冲突，明确不可同时满足，提示澄清或再选 |
| 行后 | 12-08 上传 8 份混合材料：机票订单、机票支付记录、改签回执、酒店订单、酒店发票、酒店支付记录、打车票据、孤立票据。关键机票行程单缺 1 项，孤件 ¥128，不计入报销。重复账凭不能双计。由财务退回并补件复核 |
| 制度与沙盒 | V3 自 2026-01-01 生效，深圳一线城市 P5–P6 住宿 ¥500/晚，示例锚点 `hotel-v3:sec-4.2:p5-tier1`。边界夹具 V2 截至该日（不含），对应 ¥480/晚。V4 候选 ¥450。20 个等权一晚的 P5–P6 一线样本，每价位各 5 条，价格 ¥440/450/480/520，超标率从 25% 到 50%，新增 5 笔，理论可报总额由 ¥9,350 降至 ¥8,950，差额 −¥400 |

## 9. V2 产品化扩展契约（规划中 · 待实施）

以下口径于 2026-12-22 确认，用于指导 [06-v2-product-refinement.md](docs/superpowers/plans/2026-12-18-product-delivery/06-v2-product-refinement.md) 三阶段改造。**未完成验收前不改变上文已验证 MVP 基线**。

- **零新增付费 API 与隐形副驾边界**：本地确定性代码负责数电 `.xml`/`.ofd`（复用 `fflate` + `saxes`）及 PDF 文本/二维码解析、金额配对、出差津贴、成对水单完整性、异常处理与审批路由；AI 仅生成分拣建议、置信度抽取与带锚点简报，绝不直接写入或覆盖业务金额/状态。
- **票据与国内算账扩展（`025`）**：
  - 原生结构化发票标明来源（`native_xml` / `native_ofd` / `native_pdf`），仅图像/扫描件走 VLM；支付账单与发票支持「金额 + 日期 ±1 天」模糊配对提示；红冲/作废旧票关联新票替换，不误报重复；
  - `PairedDocumentRule`：聚合打车电子发票缺少同行程匹配日期/金额的 `itinerary_sheet` 时标记 `INCOMPLETE_PAIR`，阻断进入正式提交快照；铁路/交通退改签手续费独立为 `refund_fee`，不与原客票触发重复告警；
  - 费用与汇总区分 `paymentMethod`（`personal_advance` / `corporate_card` / `company_direct`），必须同时暴露**公司总成本**与**实际应打给员工金额**；
  - 出差津贴/餐补由服务端整数分计算（起止时刻、半天/出发返程口径、客户请客扣减），输出逐日明细；
  - 规划草稿一键转出差立项（`trip.create`）走持久化 `PendingAction` 与幂等事务，原草稿保留只读 `linkedTripId`；智能票夹/万能入口未归属票据按本人隔离且绝不入账。
- **财务异常画像、抽检与批注（`026`）**：
  - `computeAuditRiskSignals` 确定性产出 `OFF_ROUTE_CITY`、`ODD_HOUR_LOCAL_TAXI`、`ROUND_AMOUNT_CLUSTER`、`SERIAL_INVOICE_NUMBER`、`PRE_TRIP_INVOICE`；命中任一标签踢出批量合规绿灯池；纯绿灯单据按租户配置比例执行可审计随机抽检锁定（写入 `samplingSeed`）；
  - 退单命令支持 `itemAnnotations: Array<{ targetType: 'event' | 'attachment', targetId, reasonCode, note? }>`；财务 AI 预审简报仅投影服务端已核验快照 JSON 并强制附跳转锚点；
  - 失败 Trace 与人工订正 Diff 仅在白名单脱敏后进入 Eval `dev` 回归候选，严禁修改冻结 `holdout`。
- **多级审批与可视化配置（`027`、`028`）**：
  - 按金额/超标/项目配置多级审批路由与代理转交，严格禁止自批与越级操作，保留不可变审计记录；
  - 租户可视化配置页维护开票抬头、城市分档、职级差标、津贴口径、超标开关、成对水单开关、抽检率、月度关账日及 Excel/CSV 导账列映射；保存带版本号与审计日志。
- **明确裁剪与暂缓**：砍掉 ESG 碳排看板与 AI 治理自证包；出差成果小结仅保留完全可选的 1 句话备忘；企业 SSO 与组织自动同步、付费税局验真、ERP API 直连、真实付费机酒 API 继续暂缓。
