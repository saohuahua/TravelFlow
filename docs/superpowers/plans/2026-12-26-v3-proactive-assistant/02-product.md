# 02 ｜第一条完整旅程与业务契约

目标是让员工在一次出差中少翻页面、少重复上传、少问一次财务。第一版只做本人单趟行程的 `return_review`，从计划结束后核票到审批通过或主动停止。关注退回，避免把“提交过”误判为已结束。不扩展订单预订、支付、通用日程、长期偏好、跨人代办。

## 同一组夹具贯穿所有阶段

合成租户 A、员工陈宇、行程 T1 上海客户交付、打车 E1 金额 8650 分、报销单 C1。另一员工和另一租户各放一趟同名行程。同一员工也有第二趟上海行程 T2。示例日期均按 Asia/Shanghai，金额来自夹具。时间策略建议为计划结束日次日 09:00，需确认后启用。使用可注入时钟，不能据系统日期假定员工已实际返程。

| 时点 | 已发生事实 | 员工看到什么 | 系统不能做什么 |
|---|---|---|---|
| 12/18 | “上海回来后帮我看看票”命中 T1、T2 | 只问“哪一趟？”列日期、城市、项目 | 不自行选最近，不创建任务 |
| 12/18 | 选 T1，计划 12/20 结束 | 展示跟进范围、首次检查时间、停止入口，确认后才开启 | 普通查询不能直接订阅 |
| 12/19 | 试算延至 12/23，尚待批 | 仍按已批准计划，标注变更待批 | 不按试算日期覆盖计划 |
| 12/20 | 变更生效，tripVersion 7 → 8 | 首次检查改为 12/24 09:00，详情可看调整原因 | 旧 12/21 唤醒不得生成待办 |
| 12/24 | E1 有发票，配对要求开启，缺行程单 | “12 月 23 日打车 ¥86.50，补一份行程单” | 不建议重传已有发票 |
| 12/24 | 文件上传，识别尚未完成 | “正在核对，稍后查看” | 不把上传成功算补件成功 |
| 12/24 | 核对中重启，识别完成，员工确认费用 | 恢复后重读，展示可查看的预览 | 不代点确认、不生成第二份费用 |
| 12/25 | 员工保存草稿，另行确认送审 | “财务审核中”，归入等待中 | 不把等待计入我的待办 |
| 12/26 | 财务退回 C1，仅有结构化批注 | 一条“按批注补件”，回到原单 | 不创建第二张报销单 |
| 12/27 | 员工更正、重新确认，财务批准 | “审批通过”，结束本次跟进 | 无付款回执不显示到账 |

## 怎样从事实得到唯一主动作

新增 `apps/web/server/lib/concierge/facts.ts` 内的 readReviewFacts 负责鉴权和读取。新增 `packages/ai-core/src/concierge/decide.ts` 的 decideReturnReview 接受不可变 ReviewFacts 和业务时钟，返回 ReviewDecision。输入只含与当前决定相关的字段。应用层保留权限、数据连接和链接生成。顺序从上往下，命中即确定主动作，次要风险留在详情。这里的“停止”仅影响管家。

| 条件 | 决策 reason | 展示与去向 |
|---|---|---|
| 资源无权、已撤销 | access_revoked | 隐去内容，受控终止。请求按原授权语义拒绝，不能泄露资源存在性 |
| 绑定单已 approved | approved | 完成，仅查审批结果。新报销周期须重新明确开启 |
| returned，包括 missingItems 为空但有批注 | returned | 首先读原退回单，调用 previewSupplements。直达 #supplements，列原要求、现状、待核实项 |
| submitted、resubmitted、in_review 或存在有效待确认动作 | awaiting_review 或 confirm_existing | 前三种等待业务变化，后者回到原确认卡。按原授权判定谁能操作 |
| 未到检查时间 | before_due | 显示计划时间，可主动“现在查一次”，不改原时间，不自动发消息 |
| 识别中或必要读取失败 | processing 或 unavailable | 仅展示可证实部分，失败给重试入口。读取失败不得显示“无缺项” |
| 无费用记录 | no_evidence | “还没有可核对的消费”，允许上传或停止跟进，不能生成空单 |
| 未配对、missing、conflicts、blocked、未处理孤件 | resolve_evidence | 定位费用/附件，按已有制度给出补传、更正或人工处理。excluded 不算孤件待办 |
| ready 尚未 confirmed | confirm_expense | “核对这笔费用”，不能当作已确认 |
| 已有 draft | review_draft | 查看原草稿；证据更新时提示重新核对，不静默覆盖 |
| 项目缺失或现有业务校验不满足 | review_required | 说明具体依赖，回行程或人工处理，禁止新增拦截标准 |
| 余下有已确认费用 | preview | “查看报销预览”，保存按钮复用 V2。展示现有 warnings，不承诺一定通过 |

**容易出错的反例**　同一 E1 的 pairStatus=incomplete_pair、missing 中的 INCOMPLETE_PAIR 和 itinerary_sheet 归为一件事；不同费用各自缺一张单不得合并。租户关闭对应强校验后依实际预检重读，禁止通过关键词重新强制拦截。报销退回与同笔缺项共存时只展示退回一条主待办，详情展开缺项。存在新附件不等于满足原批注，证据不唯一时明确请人核对。财务退回的原始自由文本只在原授权页面展示。

## 契约草案

新增 `packages/shared/src/concierge.ts` 并按现有 package exports 暴露。运行时严格校验，类型从 schema 推断。工具内部输入不作为浏览器 DTO。以下均为建议接口，不代表当前可调用。

| 对象 | 必要字段与约束 |
|---|---|
| ReviewFacts（服务端） | tripId、tripVersion、endDate、dueAt、checkedAt、claim 摘要或 null、pendingAction 摘要、evidenceVersion、policySnapshotId、影响决策的租户配置摘要、项目可用性、处理中计数、已裁剪费用与补件状态。时间和主体由应用注入 |
| ReviewDecision（内部） | reason、nextKind、issues、wakeOn、nextAt 或 null、factKey。每个 issue 有稳定业务引用与 code，金额分只读。相同输入得到相同排序与决定 |
| ReviewCard（公开） | schemaVersion=1、tripId、checkedAt、factKey、reason、primaryAction、issueCount、最多三项 issues、可选已授权 task 摘要。primaryAction 为 kind 和资源引用，由服务端白名单投影站内路径，不接受模型 URL |
| TaskSummary（正式阶段） | id、tripId、kind、state、version、lastCheckedAt、nextAt、reason、canStop。前端不接收 lease、授权快照、原始事件或其他员工资料 |
| IssueRef | eventId 或 attachmentId 或 caseId + 规范化问题代码。不可关联时只引导整单复核。时间、金额缺失显示未知，不补 0 |

| API | 语义与并发 |
|---|---|
| GET /api/trips/:id/return-review | employeeApi 本人授权，按需只读。无写入、无模型、无注册任务。V3.1 即可使用 |
| POST /api/trips/:id/follow-ups | V3.4。仅接 kind=return_review、expectedTripVersion、已展示的策略版本和现有幂等键。员工身份、到期时间由服务端重算。已存在返回原任务链接，不能悄悄续期 |
| GET /api/follow-ups/:id | 本人任务详情与有限业务时间线。无权按原项目隐藏策略处理，停止后只在仍有权限时可见 |
| POST /api/follow-ups/:id/stop | expectedVersion + 幂等键。只撤销本任务，清除下次检查、使当前执行失效。重复同键同体取原回执 |
| POST /api/follow-ups/:id/recheck | expectedVersion + 幂等键。显式重新检查，进行中合并；终态不重开。不改变原始跟进授权范围 |

所有 POST 沿用 demo-http 的 input、idempotencyKey 和 writeOnce。未知字段拒绝。旧版 409 返回可重新获取的资源引用，刷新后展示变化，不自动替用户确认。网络超时先同键核回执。不要把审批动作并入跟进命令。

## 报销入口如何接回现有业务

1. 用户点预览，重读行程与预检。以当前授权值展示垫付、对公、补贴和已有风险；没有 settlement 时不自行从总额推算个人应收。
2. 用户主动保存。新建只传 expectedEvidenceVersion，更新原 draft 再传 expectedVersion。旧页面在其他设备已送审时回到现状。首次预览后若另一端已批准，先按当前 caseId/status 和 factKey 复核，不得凭旧卡直接绕入可新建路径。
3. 如果要在新卡直接写入，需先确认新增命令范围，并把任务版本、绑定单、环境摘要和当前授权校验放进同一写事务。首版只跳原页面，没有这个新写入口。
4. submit、resubmit 使用原提案和确认。退回单的 resubmit 需最新 expectedEvidenceVersion，未产生实际证据变更按原 NO_SUPPLEMENT 处理。取消跟进不能撤销已批准的审批。
