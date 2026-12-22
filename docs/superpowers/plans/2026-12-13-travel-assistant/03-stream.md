# 03 · 流式输出、业务卡与历史 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一轮回答连续可读、可打断、可追问，卡片在数据到达时就地出现。

**Architecture:** 以已落库的 AppEvent 为唯一顺序，AI Elements 管展示，前端播放不改变真实消息。

**Tech Stack:** Pi 1.8.0、SSE、Vue 3、shadcn-vue。

## Global Constraints

沿用 [总入口的工程约束与版本](README.md#global-constraints)。路径 app/、server/、test/ 均相对 apps/web/。先读本篇列出的契约，完成后在 TASKS 记录命令、结果和未验项。

---

前置 [02](02-conversation.md)。先读 SPEC §3、6、DESIGN §2–4。同步埋点见 [03T 管理员轨迹](03-trace.md)。先给 `test/live-harness.test.mjs` 的本地提供方分三次返回公开句子，在放行末段前验证已收到至少两段同 ID 的有效正文增量。不能把固定 intro 算作首段，也不能为短答硬拆请求。

## A. 从模型到 SSE

- [ ] 在 `packages/ai-core/src/trip/harness.ts` 的 agent.subscribe 接收 message_update → assistantMessageEvent.text_delta。新增仅服务端可用的 `onPublicText?: (chunk: string) => void`。明确隔离工具调用、结构化计划、草稿 JSON、思考和最终公开回复通道。规划和工具阶段的 text_delta 一律不放行。公开写作阶段禁工具，使用专门的最终输出阶段绑定本次调用 ID。
- [ ] 在 `server/lib/assistant-output.ts` 实现公开内容投影。闲聊、办公按短句或安全文本片段增量输出，保留跨片段缓冲处理半个标记、未闭合链接和敏感字段。业务回复采用服务端已核验事实槽位与安全短句组合，金额、身份、制度、日期和申请结果从授权快照填入。自由模型句子涉及不可校验结论时不提前公开，改展示已核实进度和来源。未通过的内容不能先发再撤。
- [ ] 修改 `server/lib/demo-runtime.ts`，按 runId、revision、messageId 建独立缓冲，建议首个安全片段立即发布，后续 40–80 ms 或累计约 80 个字符合并一次。通过 advanceRun 短事务落库，成功后 notifications.emit。每次 flush 检查 abort、状态、身份和修订。取消、换修订、异常、shutdown 均清定时器。状态已改变即丢弃尾包。
- [ ] 增量与 completed 使用同一个 reply ID。最后一次落库把剩余安全正文、完整正文、最终卡片和终态按序提交。完整正文取同一投影结果，不能追加两次。按 shared 现有限制输入 2000，单条输出和 delta 上限 16000，超长按段落分独立消息并保留最后一条助手检查点。失败时已公开部分标“回答未完成”，不写成功检查点。重试创建关联新 Run。
- [ ] 制度页沿用自己的检索和有据结论。只有实际存在公开文本流才播放，确定性结果可一次显示。标注 Live 文本、实际检索来源、Mock 或 Replay。没有 Run 的空态不再用三元表达式兜底为“本地基线”。
- [ ] 试算过程中先 upsert execution_progress 与已核验阶段结果。准备中可以显示骨架，只有 saveTripComparison 和授权计算同事务成功才可出现正式可选项。若希望提前看到细节，先发不含动作的只读影响摘要，完成时同 ID 更新。不能提前下发未持久化 calculationId。

```ts
// 仅在绑定为公开回答的调用中订阅。project 负责跨片段审核，send 只接收公开文本。
export function collectPublicText(
  event: { type: string, assistantMessageEvent?: { type: string, delta?: string } },
  project: (s: string) => string, send: (s: string) => void
) {
  const part = event.assistantMessageEvent
  if (event.type !== 'message_update' || part?.type !== 'text_delta' || !part.delta) return
  const text = project(part.delta)
  if (text) send(text)
}
```

**同一轮的可见顺序示例**　用户提问 → 进度“读取行程” → 回复 m1 增量“已核实…” → m1 完成 → 制度依据卡 p1 → 进度更新至“比较费用” → 影响卡 i1 → A/B 卡 c1 → 回复 m2 的解释和下一步 → m2 完成 → 成功。若只问候则仅有用户、m1 和终态。不要为了凑齐示例伪造调用。

## B. 外壳与组件边界

按官方 [Chat](https://www.shadcn-vue.com/docs/ai-elements/chat)、[Message](https://www.shadcn-vue.com/docs/ai-elements/message)、[输入区](https://www.shadcn-vue.com/docs/ai-elements/prompt-input) 的组合复制源码，底层目录规则见 [04](04-interface.md)。先引入当下用到的原语，再铺全站。下表的文件均在 `app/components/agent/`。

| 文件 | 组合与职责 |
|---|---|
| Workspace.vue | 编排选择、授权视角和提交，保留 useRunStream。删重复滚动监听、硬编码示例和默认技术栏 |
| ConversationThread.vue 新增 | MessageScrollerProvider → MessageScroller → Viewport → Content → Item 与 Button。按 turn.runId 和有序 part 键渲染；每项以真实 message/块 ID 作锚点 |
| ConversationMessage.vue 新增 | Message、MessageContent、用户 Bubble、助手无底色正文，复制/引用/重答菜单。用白名单 Markdown 处理段落、表格、列表和代码，外链协议受限，禁任意 HTML、远程图片与模型动作链接 |
| PromptInput.vue | InputGroup、InputGroupTextarea、附件行、加号菜单、发送/停止按钮。保留 focus 暴露、计数、IME 和多行输入能力 |
| RunBlock.vue | 保留业务组件及 canPropose、canResolve、pending、dirty 校验。注册新块，渲染时只认 shared 的严格校验结果 |
| RunTrajectory.vue | 用 Trace、Collapsible 表达真实步骤，按需读员工 trajectory。完成后“查看分析过程”。纯问候不做假进度 |
| SessionList.vue、Branches.vue | 搜索、置顶、按时间分组，分支用“另试一个方案”和“版本对比”，历史卡只读 |

### 展示契约

| Block 或官方组合 | 展示与操作 |
|---|---|
| execution_progress、Tool、Task | 只有当前正在做的一件事，结束时收起。重试标明次数，失败保留失败步骤 |
| missing_information | 单项显示行程、日期或票务选择。多项使用 [Questionnaire](https://www.shadcn-vue.com/docs/components/questionnaire) 逐步收集，可回退、跳过可选项或继续打字。自然语句一次补齐多项则跳过对应问题 |
| trip_change_impact、scenario_compare | 先显示净变化和超支风险。宽屏并列，窄屏同时保留两项总价，展开一项明细。切换方案更新唯一预览。编辑未应用时禁提交 |
| policy_evidence | Sources + Inline Citation，显示生效日、适用范围和覆盖缺口。点开按 versionId 和 anchorId 定位，保留原滚动位置 |
| approval_action | [Confirmation](https://www.shadcn-vue.com/docs/ai-elements/confirmation) 承载本地 TripApproval，显示效果、对象、有效期和责任方。只有真实授权响应才更新结果 |
| receipt_timeline、error_recovery | 时间线、待补清单与对应入口。错误说明已保留内容及可恢复动作，隐藏裸错误码，见 05 |
| 新增 trip_summary、progress_inbox、plan_outline、receipt_review | 分别承载授权行程摘要、本人进度、规划草案、凭证核对。前两项在 02 输出，后两项在 06、05 接入。未接入前用安全正文和既有入口。不得把模型 JSON 当 Vue 组件 |
| Checkpoint、Plan、Suggestion、Context | 映射业务版本、逐日草稿、下一步、当前行程。员工不显示模型选择器、终端、堆栈、系统提示词或原始推理 |

新增块顺序为 `packages/shared/src/protocol.ts` 中 AgentUIBlockSchema → `run-state.ts` → 历史与快照兼容 → RunBlock → 服务端 emit。基础头为 id/kind/schemaVersion/revision。摘要字段从共享 DTO 拣选，进度条目只含类型、当前状态、目标引用、版本、更新时间和可见动作枚举，URL 由本地白名单生成。先部署兼容读端。未知 kind 保留原位置显示“这部分内容暂时无法展示”，继续消费游标并禁用不安全写入。旧快照走 ensureParts，修订变更不复活旧操作。

## C. 打字机、滚动、恢复

- [ ] 新增 `app/composables/useStreamingText.ts`。真实消息存 reducer，播放只维护可见字素数。按 Intl.Segmenter 的 grapheme 分割，避免拆开 emoji。requestAnimationFrame 每秒约 35–55 个字素，积压超过 80 加速，超过 200 或标签页恢复时追平。completed 对齐最终正文，最多留约 180ms 收尾。短消息无需刻意延迟。卡片完整到达即显示，不能等长正文播完。未闭合 Markdown 先按纯文本，段落完成再解析。
- [ ] 播放键用 sessionId、branchId、runId、revision、messageId。切会话、取消、组件卸载释放帧。历史、刷新恢复、快照补发、减少动态偏好立即显示，不重打旧消息；连接恢复后只播放新到增量。读屏仅按阶段和最终回复播报，逐字层 aria-live=off。
- [ ] [Message Scroller](https://www.shadcn-vue.com/docs/components/message-scroller) 是唯一滚动控制者。底部约 72px 内跟随，手动上滚立刻暂停跟随，显示“回到最新”按钮。加载旧记录保持首个可见锚点，卡片增高不抢阅读位置。键盘弹出时只调整可用高度，不反复聚焦输入框。
- [ ] 复用 `app/composables/useRunStream.ts` 的 generation、sameRun、eventCursor、stream.reset。重复事件忽略，缺序重新获取快照，旧 revision 只消费 seq。刷新和重连不能重发原问题。离线保留草稿，不排队自动提交。恢复中、历史、回放、失效态禁业务操作。正在生成允许准备下一段文字，发送改为停止，停止调 cancel + expectedRevision，等待审批时不显示停止。
- [ ] `test/trip-comparison.spec.mjs` 只补“上滑不跳、切会话不串、刷新后卡片不重复”一条串联验证。测长中文、表格、半个链接、emoji、卡片早于末段、网络断开。提交建议 `feat(chat): render verified text and interactive parts incrementally`。

## D. 历史、操作与草稿

- [ ] 消息悬停或键盘聚焦出现动作，移动端常见动作直达，更多进菜单。复制正文或清单排除隐藏字段和操作按钮，涉及业务敏感项先脱敏预览。引用追问只提交来源引用；移除引用不清输入。编辑历史复制到输入框，保留原文，重答使用 variantOf 并记新版本，绝不改原事件。对话重答从原问题之前的可见历史构造上下文，版本切换只读。保护中走 02 追问机制。
- [ ] `server/api/sessions/index.get.ts` 支持 kind、q、cursor、limit，按本人根会话按置顶、活动时间、ID 稳定分页。查询标题和本人 user 消息，排除工具、附件、其他员工和跨类型记录。查询时按 owner 与分支可见性过滤，再截取高亮片段。敏感搜索词用独立 `POST /api/sessions/search` 请求体传递，URL 不带全文，列表 GET 的 q 仅保留非敏感预置筛选枚举。旧调用无分页参数时保持返回数组兼容。会话详情补 before 游标解决现有 12 轮窗口。
- [ ] 新增顺序迁移 `server/demo-migrations/019-session-display.sql`，单独存根会话 pinned_at、custom_title、version，避免修改原 INSERT 列序。新增 `server/api/sessions/[id]/display.patch.ts`，载荷 `{expectedVersion,title?,pinned?}`。标题去空白、限制 1–60 字，不以 hi 或敏感首句作为长期标题，首个有意义任务用安全短标题。自定义优先。只改展示版本，不能改变业务 head。
- [ ] 原 draftsKey 补登录退出、跨租户、快捷查询迁移与失败恢复逻辑。按本人/类型/会话/分支隔离，未创建会话按入口和行程分开。浏览器受限时退至内存并提示。清理当前用户命名空间，勿整站清存储。文件、原件和待批载荷不进本地草稿。新对话保留上一段草稿，点击历史回到原位置。
- [ ] 员工分析过程示例为“理解为会议顺延两天 → 核对已批准行程 → 检查旧返程是否冲突 → 核对新增住宿对应的条款 → 比较两种费用 → 尚未申请”。每一步可读条件、输出摘要、依赖变化、证据和下一步。仅显示实际完成或失败的步骤，用户手动展开后不强制收起。技术追踪独立按 [03T](03-trace.md) 交付。
