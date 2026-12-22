# 05 · 对话凭证、补件与进度 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 员工从发票照片开始，在原对话完成核对、补件和确认，随时知道下一步归谁。

**Architecture:** 行程详情和对话共享同一套凭证及报销服务。模型只解释已授权摘要，正式动作由本人操作。

**Tech Stack:** Nuxt、shared/receipt、Attachment、Carousel、Drawer、Stepper。

## Global Constraints

沿用 [总入口的工程约束与版本](README.md#global-constraints)。路径 app/、server/、test/ 均相对 apps/web/。先读本篇列出的契约，完成后在 TASKS 记录命令、结果和未验项。

---

读 SPEC §1、2.3、5、6、8，DESIGN §3、4。依赖 [02](02-conversation.md) 和 [04](04-interface.md)。[SAP Concur 的费用归集](https://help.sap.com/docs/concur-expense/concur-expense-professional-edition-end-user-help/available-expenses-overview)与 [Expensify 的重复处理](https://help.expensify.com/articles/expensify-classic/expenses/How-to-prevent-duplicate-expenses)启发本篇的待整理区和重复对照。行智没有真实企业卡同步依据，不自动合并财务记录。

## A. 拍照到核对

- [ ] 从 `app/components/trip/Attachments.vue` 抽 `app/composables/useTripAttachments.ts`，继续服务原页面。新增 `app/components/agent/ReceiptComposer.vue`、`ReceiptReview.vue`，PromptInput 的「＋」、工具中心和退回卡打开相同选择流程。先用 `test/receipts.spec.mjs` 固定“未选行程不能把图片传给聊天接口”。
- [ ] 确认目标行程。显示城市、日期、报销状态和补件目标。无行程可看凭证说明，不把票放进未绑定会话。多趟必须选，选完再启用上传。切换行程前明确清空或保留本地待选文件的选择，绝不自动改传。审核中或已通过只读，等服务端重新授权。
- [ ] 手机拍照用系统相机能力和普通文件选择两个入口，桌面支持多选、拖放。粘贴图片须显示预览等待确认。保留必要原生文件 input，用 Button 和 Attachment 作可见触发器。单批 1–8 份，单份最多 4 MiB，PNG/JPEG/PDF/UTF-8 文本。超限、空文件、HEIC 等不支持格式逐文件提示如何替换，不静默压缩或改变原件。服务端仍校验魔数和内容。
- [ ] 预览按序显示缩略图、文件名、大小、移除与“上传并识别 N 份”。明确选用的识图通道与授权范围，D4 未获准不外发真实票面。上传为 `POST /api/trips/:id/attachments` 的 multipart files，Idempotency-Key 绑定行程和这一批文件。仅在确有字节进度时给百分比，其他情况显示阶段。原图不经 runs、对话历史或通用日志。
- [ ] 复用 `server/lib/receipt-files.ts`、`server/api/trips/[id]/attachments/`。先处理整批校验失败，服务端整批拒绝时不显示部分成功。已接收的条目才逐项展示“处理中、待核对、已存在、失败”。GET 读取列表，处理中才轮询，页面隐藏暂停。单项重试 POST attachments/:attachmentId/retry 带 expectedAttempt。响应未知时先查列表再用原键重试，刷新不重发。
- [ ] 在 `packages/shared/src/protocol.ts` 增加 receipt_review 块，数据只含 tripId、attachmentIds、evidenceVersion、可选 caseId 和安全状态摘要。需要对话留痕时用户上传成功后用独立的引用型输入创建只读说明轮，校验附件和分支属于本人同一行程。模型只收最小化字段摘要。即使模型失败，附件仍可核对。历史卡打开时重读资源，旧快照只读。
- [ ] 将 `app/components/trip/ReceiptPrecheck.vue`、`ReceiptSource.vue`、`SupplementChecks.vue`、`Reconciliation.vue` 提取出可复用正文。桌面左原件右字段，手机 Drawer 中“原件/核对”切换，多张票 Carousel 带页码、上一张、下一张。点日期、金额、票号定位原件，无法定位诚实标注。切票保留未保存提示，关闭释放对象 URL。

| 状态 | 表达与动作 |
|---|---|
| 识别完成 | “请核对金额、日期和票据类型”，显示来源、低置信、缺项。不能直接标已报销 |
| 文件重复 | 指向本人已存在条目，不新增一份。不同文件疑似同票时对照类型、日期、金额、票号掩码，需人工确认 |
| 无匹配费用 | 进“待关联”，列本人可选费用事件和未匹配原因。不把孤立票计入已核金额 |
| 服务失败 | 保留上传，提示单项重试或允许的人工录入。无授权或过期回到可访问列表 |
| 订正 | 展示原值→新值，保存 PATCH evidence-links 携 expectedVersion 和 change。成功刷新预检和对账。冲突保留输入供比较，不覆盖他端新值 |

## B. 从核对到提交

- [ ] 使用现有 `app/components/trip/Reimbursement.vue`、`ReimbursementStepper.vue`、`app/composables/useReimbursementActions.ts`，增加嵌入模式，避免页面与抽屉复用同一 DOM id。原详情保留 #receipt-upload、#supplements、#reimbursement。聊天入口按业务对象打开实时表单，不让历史消息按钮直接解决旧动作。
- [ ] 预检首行区分预计、已核实际、按规则可报、待核。列费用差额、原因、缺票、疑似重复、政策版本和最新核对时间。按钮“保存报销草稿”走 POST reimbursements 带 expectedEvidenceVersion，更新已有草稿另带 expectedVersion。材料发生变化时标出需要重新冻结的内容。
- [ ] 用户点“预览提交”查看固定范围、金额、依据和后果。“生成确认单”走 POST /api/actions。本人点“确认提交报销”才 POST /api/actions/:id/resolve，携 decision、payloadHash。取消预览只关面板，拒绝已生成动作必须另有明确操作。提交结果固定显示单据、状态和下一步。重复请求同键同摘要，响应未知优先查回执，禁止每次重试盲目 randomUUID。
- [ ] 退回后列退回原因、每项所需材料、上次和本次差异，定位目标费用。补件走 reimbursement.resubmit，同时校验 case.version 与 expectedEvidenceVersion。409/410 刷新并要求重核。待审时继续聊天不替换申请。不得因为新提醒擅自增加硬拦截或财务例外。

```ts
// 与现有 prepare 对齐，实际 case 与 precheck 均从授权 API 取得
const proposal = {
  kind: resubmit ? 'reimbursement.resubmit' : 'reimbursement.submit',
  caseId: claim.id, expectedVersion: claim.version,
  ...(resubmit ? { expectedEvidenceVersion: precheck.version } : {})
}
```

## C. 本人进度、票夹与返程收尾

- [ ] 新增 `server/lib/employee-progress.ts`、`server/api/me/progress.get.ts`，从 home-tasks.ts、授权变更、本人报销与预检读模型聚合。GET 支持可选 tripId、cursor。返回 mine、waiting、recent 三组，按业务 ID、类型和版本消重，待我处理在前。补件绑定 case，变更绑定申请，未生成申请的试算标“仅试算”。合并分页前先授权，避免逐单拉取原件。首页通知保留，通知不能重算待办数。
- [ ] 聊天“查进度”进入同一授权服务并由模型解释。卡片依次显示行程、对象、状态、最近变化、下一步、唯一主动作。点回原单。报销按 draft → submitted → in_review → approved 及 returned → resubmitted → in_review 展示，保留回退历史。时间取实际回执，未记录不补造。“已通过”不能写成“已付款”。
- [ ] 工具中心票夹只展示本人已绑定票据。按行程、类型、日期、状态筛选，支持批选预览、定位未核对、按顺序逐项订正与允许的重试。跨单不能批量确认、改归属或删除原票。返程按已知费用与材料要求列缺票清单，区分必补、建议核对、无从判断，跳回每一项。
- [ ] “复制报销说明”“复制跟进说明”用已验证信息生成可编辑草稿，例如“这笔报销已提交，想确认目前是否还需补充材料，谢谢。”按 [07](07-tools.md) 脱敏预览。无真实接收人信息时不编人名，不自动发送或催办。完整对账保留详情入口。
- [ ] 定向走查同票上传、退回补件、过期重核和双击只生效一次，见 [09](09-delivery.md)。建议提交 `feat(receipts): complete employee review and resubmission in chat`。
