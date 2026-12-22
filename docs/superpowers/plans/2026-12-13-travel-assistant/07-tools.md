# 07 · 员工工具中心与差旅全程 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让员工不必先想好问题，也能一眼找到出行工具。

**Architecture:** 独立 /tools 与助手、首页、详情共用同一工具目录、服务和卡片。个人记录与公司业务事实分开存放。

**Tech Stack:** Nuxt、SQLite、shadcn-vue Command / Item / Card。

## Global Constraints

沿用 [总入口的工程约束与版本](README.md#global-constraints)。路径 app/、server/、test/ 均相对 apps/web/。先读本篇列出的契约，完成后在 TASKS 记录命令、结果和未验项。

---

前置 [05](05-receipts.md)、[06](06-plans.md)。先读 SPEC §1、2、6、8 和 DESIGN §1、3。参考 [TripIt 的行程整合与交通提醒](https://help.tripit.com/en/support/solutions/articles/103000063396-tripit-or-tripit-pro-)、[Wanderlog 的地图与清单](https://wanderlog.com/plan-a-trip)、[携程商旅的行程提醒与应急协助](https://acts.ctripbiz.com/service)。行智优先解决“今天先做什么、接下来去哪、回来还缺什么”。

## A. 一个独立入口，多个使用现场

- [ ] 新建 `app/pages/tools.vue`，employee 中间件。桌面 `app/layouts/default.vue` 独立“工具中心”，移动底栏仍是首页、差旅、制度、我的。不要直接复用新增后的五项桌面数组渲染底栏。首页快捷区、助手＋、个人资料均有可见入口。同步 auth.vue 站内回跳允许列表和 DESIGN 路由总表。
- [ ] 首屏依次放搜索框、当前行程选择、收藏/最近、行前、途中、报销。桌面每组自适应 3–5 列，手机 2 列小卡，极窄单列。每个工具图标、清晰动词名、可选状态，避免每张堆说明。收藏空时不占一屏。分组锚点支持直接到达，全量工具一页可找，不强制先问 AI。
- [ ] 新建 `app/lib/travel-tools.ts`、`app/components/tools/ToolGrid.vue` 与 `ToolPanel.vue`。工具链接 `/tools?group=before|during|expenses&tool=允许的键&trip=可选ID`。先验身份再加载数据。直接打开面板、返回、刷新均保留分组和滚动。共用而非复制 05/06 组件。首个反例为未绑定时点“传凭证”，只能先选择本人行程。
- [ ] “＋”优先展示拍照、传凭证、查差标、规划出差、工具中心。其余通过检索可达。首页保留通知与优先待办。助手回答后最多一条相关下一步，不能用工具推荐遮挡输入。无需文字解释的本地复制、计数和打开工具不产生模型调用。用户手输问题及首屏三个直查入口继续用真实模型解释。

```ts
type ToolEntry = {
  key: string, title: string, group: 'before' | 'during' | 'expenses',
  needs: 'none' | 'trip' | 'plan' | 'case',
  placement: 'panel' | 'page' | 'conversation', keywords: string[]
}
const nextStop: ToolEntry = {
  key: 'next-stop', title: '今天下一站', group: 'during',
  needs: 'trip', placement: 'panel', keywords: ['出发', '地址', '下一站']
}
```

## B. 工具清单与完成条件

| 分组/键 | 功能与最短路径 | 数据不足或操作边界 |
|---|---|---|
| 行前 plan / templates | 开始规划、草稿箱、复制常用计划。选择已有草稿→指定新日期→预览差异 | 使用 06 克隆流程，禁止带入旧订单号或已批准状态 |
| 行前 agenda / calendar | 逐日时间轴、冲突提示、拖动排序、下载 .ics | 仅规划草稿可编辑。正式行程只读；不能从本地日历反向写回 |
| 行前 packing | 证件、设备、会议、票据准备。输出“尚缺 2 项”可展开勾选 | 依据真实勾选计数，个人清单不能代表企业手续完成 |
| 行前 policy / budget | 本人差标、原文、逐晚试算、行程预算空间、跨天差异 | 用正式服务和批准额。没批准额只显示依据与缺口 |
| 途中 next-stop | 今天时间线突出当前或下一项，显示时刻、地点和复制地址 | 按业务时区排序，只有日期就写“时间待定”，无节点显示下一已知日期 |
| 途中 transport / hotel | 交通与住宿信息卡，复制车次、航班、酒店地址、用户可见订单号 | 显示信息来源和更新时间。缺真实字段不拼接假票号，个人补充标“本人记录” |
| 途中 map | 点地址→预览将传给地图的地点→选择授权地图入口或复制地址 | 仅白名单目标，URL 编码，不传姓名、订单、行程 ID、会话或定位。内嵌容器失败保留复制 |
| 途中 notes / help | 按日期记地点与会议小记；查看企业差旅支持或紧急联系人 | 仅本人，默认不入模型与导出。联系人须有可信企业配置，无配置给找行政的提示，不编电话、不自动呼叫 |
| 途中 changes | 原计划、试算、批准记录和本人待办四项对照。费用变化可点回计算和条款 | 个人“已核对”不改变实际票务状态，见下节 |
| 途中 weather / transport-live | 当地天气、车次/航班变化、出发提醒 | 依赖 [08](08-integrations.md)，未接入不显示伪实时值 |
| 报销 quick-note | 随手记一笔，选日期、类目、金额、备注，查看个人合计 | “个人记录，未计入报销”。无正式单据 ID，不参与预算、预检或付款 |
| 报销 wallet / duplicates | 票夹、批量整理、重复并排核对、识别重试 | 同 05，历史他人凭证不展示，不能批量改变审批状态 |
| 报销 missing / supplement | 缺票清单、定位目标费用、拍照补件、看退回原因 | 业务需要补件与个人提醒分开。无要求不创建虚假缺票 |
| 报销 progress / summary | 提单预览、时间轴、变更与报销进度、复制说明或跟进文案 | 仅本人记录，手动复制，不推送；审批通过与到账分开 |

### C. 组合场景优先于零散按钮

1. **出发前一天**　首页当前行程有待核事项时显示一条“出发前还有几项要确认”。点开按行程列交通、住宿、会议材料。点地址复制，点差标看适用日；勾选后跨入口同步。没有明确日期就不显示倒计时。
2. **会议延后两天**　员工在聊天比较 A/B。批准前，变化卡显示“仅试算”。批准后列原计划、批准方案、需本人处理事项及依据。返程票、续住、会议通知分行。员工可勾选“我已核对”，取消可恢复。行程版本变化后只重开受影响项目。无订单回执不能显示“已改签”。没有权威新状态时提示“请向预订渠道确认”。
3. **到店和转场**　“今天下一站”用已知节点匹配酒店和地点。可复制地址、打开地图、记一笔费用或记小记。无网保留当前输入，标出数据最后读取时间，恢复后用户主动重试。未明确启用个人设备离线库，不缓存完整行程、原票与授权响应。
4. **返程**　按结束日和现有费用证据判断是否可提示。只列有依据的缺票与待核对，已完成后消失。涉及同一补件的多个入口指向相同对象，不多算待办。员工可复制缺件列表给自己整理，再从对话补齐。同一版本的提醒只呈现一份。

## D. 个人数据和搜索

- [ ] 新增顺序迁移 `server/demo-migrations/022-personal-tools.sql` 与 `server/lib/personal-tools.ts`。将个人清单、随手记、小记分类型严格校验。主键 id，归属 tenant_id 与 actor_id，约束 trip_id、kind、source_version、version、有效业务日期、body_json 和 updated_at。每次写入核对本人行程，变更核对项按 trip、来源版本和稳定事项键去重。金额为正整数分，个人合计单独计算。个人内容不得流入正式账、财务接口、搜索公共索引或偏好推断。
- [ ] `server/api/me/trip-items/index.get.ts` 按 tripId、kind 和游标取本人条目。POST 同路径新增，PATCH /api/me/trip-items/:id 以 expectedVersion 勾选、订正或撤回个人条目。服务端限定可变字段，拒绝审批状态、真实订单状态和自报 owner。新增 UI 放 `app/components/tools/{NextStop,ChangeChecklist,PersonalNote,ExpenseNote}.vue`，分别消费。
- [ ] 收藏和最近使用仅存 `{tenantId,actorId,resourceType,resourceId,pinned,lastOpenedAt}`，唯一键为本人和资源引用。GET/PATCH /api/me/shortcuts 返回有效引用及最新可见标题，写入须幂等并按版本更新。取消收藏不删除原对象。撤权后查询过滤，重新授权才可再开。最近仅在明确打开时更新，不在渲染或后台轮询中刷新。历史置顶仍用 03 的独立元数据。
- [ ] 扩展 `app/components/ui/CommandPalette.vue`，统一 Ctrl/⌘ K、工具中心搜索和各端可见入口。按工具、本人行程、会话、授权制度、规划草稿分组。前端 200ms 防抖、IME 组字不查询、取消旧请求。按上下键和回车定位，Esc 返回，输入框编辑时不抢普通键。新增 POST /api/me/search 接收 `{query,kinds,cursor?}`，复用 03 本人消息检索，参数化查询先限作用域再匹配，限制页长，用户搜索词不进日志。排除回收站、原票、个人小记和其他用户聊天。
- [ ] 共享 `app/components/tools/SharePreview.vue`。复制行程摘要、费用说明及 06 导出共用字段策略。默认仅日期、必要城市、事项与状态，隐藏预算、客户、联系人、订单号。可选项逐项勾选并预览，原票和技术信息永不带出。手动复制失败保留文字供选中。不新增公开分享链接。
- [ ] 在 390px 上完成“收藏下一站 → 复制地址 → 记个人费用 → 正式余额不变 → 返程找缺票”，再换账号验证个人记录不可见。建议提交 `feat(tools): connect personal travel utilities across the employee journey`。
