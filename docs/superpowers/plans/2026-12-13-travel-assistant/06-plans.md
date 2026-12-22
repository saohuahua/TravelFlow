# 06 · 从零规划、独立草稿箱和文件导出 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 尚无正式行程的员工也能做计划，保存、调整、复制、恢复并带走一份可用文件。

**Architecture:** 规划草稿为本人独立资源，与 A/B 试算、报销草稿、输入草稿分开。预览与三种导出共用同一冻结视图。

**Tech Stack:** Nuxt、SQLite、shared 校验、服务端 PDF 与 DOCX 渲染。

## Global Constraints

沿用 [总入口的工程约束与版本](README.md#global-constraints)。路径 app/、server/、test/ 均相对 apps/web/。先读本篇列出的契约，完成后在 TASKS 记录命令、结果和未验项。

---

先读 SPEC §1、2、6、8 和 DESIGN §1、3。依赖 02 的 plan 目标、03 的 plan_outline 块和 04 的表单。参考 [Wanderlog 的逐日计划与打包清单](https://wanderlog.com/plan-a-trip) 和 [TripIt 的行程日历](https://help.tripit.com/en/support/solutions/articles/103000063396-tripit-or-tripit-pro-)。本篇只下载文件，不请求日历账号授权。

## A. 起步与日程编辑

- [ ] `app/components/agent/PlanOutline.vue` 显示“规划草案 · 未提交”。首轮从目的地、出发地、日期、活动、住宿和用户明示限制中提取可用信息。目的地和大致行期足够先给轮廓。没日期按“第 1 天”展示，未确定时间标“待定”。没有真实来源的交通住宿为建议，不能显示票号或已预订。无正式批准额时不展示预算通过。
- [ ] 对“下周二”用服务器业务日解析，回显绝对日期。只问决定下一步的缺项。多项用 Questionnaire，允许文字补充。“周三上午改线上”给出修改前后差异，仅应用被用户选中的变化，已手改项目冲突时逐项确认。已有会话里曾明确忽略的偏好不自动复活。
- [ ] 新增 `app/components/plan/DayEditor.vue`、`PackingList.vue`、`PlanPreview.vue`。按天分组交通、会议、住宿、自由事项。每项有来源、时间和可选地点、备注。支持添加、拖动、上下移、跨天移、复制、撤销上一次本地编辑。键盘与手机均可不用拖拽完成。移动确认是否同步日期，不擅改票面时刻。明确时间的事项按时刻排，手动排序用于无时刻或同一时段项目。
- [ ] 用开始和结束时间检查同日和跨日重叠。起点等于上项终点允许相邻，缺时间仅提示待补，酒店入住区间不当成占满所有会议时间。交通与会议冲突显示两项并提供修改入口，不推算无依据的路程。调整日期仅重查受影响的政策服务日与清单。
- [ ] “出发前”将证件、会议材料、交通住宿确认、报销凭证准备分组。可勾选、增删自定义项目、复制未完成项。差标出处显示适用日、城市、版本和条款定位。缺依据留“待核实”。正式行程上的个人核对走 07，不回写正式日期。

```ts
type PlanItem = {
  id: string, day: number, order: number, title: string,
  kind: 'transport' | 'meeting' | 'stay' | 'other',
  startAt?: string, endAt?: string, place?: string, note?: string,
  source: 'user' | 'suggestion' | 'verified'
}
type PlanBody = {
  title: string, city?: string, startDate?: string, endDate?: string,
  items: PlanItem[], checks: { id: string, label: string, done: boolean }[],
  refs: { versionId: string, anchorId: string, appliesOn: string }[], tags: string[]
}
```

在 `packages/shared/src/plan.ts` 用严格 schema 表达并导出。day 从 1 计，日期校验真实日历，结束不早于开始。限制数组、文本和请求体尺寸，条目 ID 唯一。verified 和 refs 由服务端按权限与版本重建，客户端传入只作待核引用。模型提议严格解析，非法结构显示可读说明和重试，不生成空白文件。

## B. 先手动保存，再自动保存

- [ ] 在 `app/pages/profile.vue` 增加 `?tab=trips&section=plans`，正式行程使用 section=records 或省略。助手历史“规划草稿”、工具中心链接到同一视图。用 plan 和可选 trash 参数定位本人草稿，抽屉关闭回到筛选位置。列标题、城市、日期、最后保存时间和未完成数。已移入回收站的计划只在回收站列出，可恢复，不提供永久清除。
- [ ] 新增下一号 `server/demo-migrations/021-travel-plans.sql`、`server/lib/plan-store.ts`、`server/api/plans/`，所有查询带 tenant_id、actor_id。可选来源会话仅作可见引用，移除引用不丢本人已保存计划。第一条反例为登录另一账号访问同一计划和导出均 404。
- [ ] 首次“存为规划草稿”需手动触发，未存内容仍是会话草案。后续在 `app/composables/usePlanEditor.ts` 监听用户编辑，建议 800ms 防抖，单草稿仅一笔保存请求在途。期间编辑排到下一次，按确认后的 version 提交。用“未保存 / 保存中 / 已保存 / 离线待重试 / 有新版本”反馈。退出等待保存或提示保留副本。断网不丢当前内存输入，恢复时先检查版本。
- [ ] 两端并改遇 409 对照变更，员工可重新加载、逐项合并或存为副本。禁止静默覆盖。复制计划重建 ID、清除已勾状态与过期报价、清理预订标识、按新日期重验条款。回收站恢复只改草稿状态，旧对话中的“打开草稿”需重查授权和版本。会话保存规则不变，回收站和生产留存期上线前由企业确认。

```sql
CREATE TABLE demo_travel_plans (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, actor_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version > 0), title TEXT NOT NULL,
  body_json TEXT NOT NULL CHECK(json_valid(body_json)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, trashed_at TEXT,
  FOREIGN KEY(tenant_id,actor_id) REFERENCES demo_people(tenant_id,actor_id)
) STRICT;
CREATE INDEX demo_plans_owner ON demo_travel_plans(tenant_id,actor_id,trashed_at,updated_at DESC);
```

| 拟增接口 | 输入、输出与限制 |
|---|---|
| GET /api/plans、GET /api/plans/:id | 本人列表按是否回收和更新时间游标分页。详情返回 body、version、状态和可用动作 |
| POST /api/plans | 首存 PlanBody 或显式复制 sourceId、expectedVersion 二选一。返回新 id 和 version=1 |
| PATCH /api/plans/:id | expectedVersion 和 save / rename / trash / restore 的严格联合，按 owner、当前状态和版本条件更新。title 与 body 同事务一致 |
| POST /api/plans/:id/preview | expectedVersion、format、includeFields，生成本人授权且脱敏的导出视图和摘要哈希，预览不调模型 |
| POST /api/plans/:id/export | 同样参数加 previewHash。重新授权并核对版本和内容哈希，一致才输出附件；变化要求重新预览 |

写命令统一 Idempotency-Key、Origin 和版本检查。文件读取不生成公开链接，不将二进制写进幂等回执。预览和导出前先等保存成功。禁止内存中旧预览跨账号复用。

## C. PDF、可编辑 Word 和日历

- [ ] 新增 `server/lib/plan-export.ts` 负责构建 ExportView，分三个纯渲染器 `plan-pdf.ts`、`plan-docx.ts`、`plan-ics.ts`。建议在 apps/web 服务端验证 pdfkit + 可嵌入中文字体和 docx 的最小构建，确认字体许可、体积和 Nitro 产物后锁版本。优先使用已有可行依赖。客户端只负责预览授权内容与下载。
- [ ] 预览顶部“规划草稿 · 非正式行程”，含版本和导出时间。分区为日期与城市、每天的安排表、交通与住宿待核项、材料清单、差标依据、尚未确认事项。默认剔除客户、预算、订单号、联系人及自由备注。可选字段本人逐项勾选，重新出预览。人工核对混在标题和正文里的敏感文字，无法安全分离的默认隐藏。原票、机密提示和技术轨迹始终排除。
- [ ] PDF 输出 A4 可检索文字、嵌入中文字体、跨页重复表头、页脚页码、长词换行。DOCX 使用原生标题、段落、可编辑表格和清单，不用整页图片。两者共用同一 ExportView，水印或页眉明示草案，禁止宏与远程资源。文件名建议“出行规划-日期-v版本”，响应 private/no-store，下载失败保留草稿与重试。
- [ ] .ics 仅导出已确认日期的事项，导出前列出有效与跳过数，未定日期不猜，跨天正确处理，时区明确，全天事件 DTEND 为结束日次日。同一计划项重导保持稳定 UID，更新 SEQUENCE，转义换行、逗号和分号，按字节折行。只生成用户主动下载的文件，不加参会人、不发邀请、不创建企业订阅。参照 [iCalendar 规范](https://www.rfc-editor.org/rfc/rfc5545)。
- [ ] 最小交付样本含跨日交通、一个冲突、一个待定事项、长中文与一条政策引用。下载后打开 PDF、修改 Word 单元格、核对日历日期和敏感项缺省隐藏。确认正式行程、批准额、报销和审批表均无变化。建议提交 `feat(plans): save editable itineraries and export reviewed drafts`。
